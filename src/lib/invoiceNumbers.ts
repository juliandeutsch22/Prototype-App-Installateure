import type { Invoice } from '@/types';
import type { Nummernschema } from '@/types';
import { belegNummer, hoechsteLfdImJahr, lfdNummerVon, nummernTeile, PRAEFIX_VORGABE, schemaIm } from './praefixe';

/**
 * Rechnungsnummern — reine Rechenregeln, ohne Datenbank.
 *
 * Bewusst ein eigenes Modul: die Vergabe ist der Teil des Rechnungswesens,
 * bei dem ein Fehler nicht auffällt und trotzdem teuer wird (zwei Rechnungen
 * mit derselben Nummer, oder Lücken im Kreis, die der Steuerberater erklären
 * lassen will). Getrennt vom Datenbankzugriff ist sie ohne Emulator prüfbar.
 */

/** Was eine Rechnung zum Kreis beiträgt: ihre Nummer, dazu die ihrer Stornorechnung und ihrer Korrekturen (G-10). */
type MitKreis = Pick<Invoice, 'invoiceNumber'> & Partial<Pick<Invoice, 'stornoNummer' | 'korrekturNummern'>>;

/** Die Nummern der Rechnungskorrekturen einer Rechnung. */
const korrekturNummern = (i: MitKreis): string[] => (i.korrekturNummern ? i.korrekturNummern.split(', ') : []);

/**
 * Alle Nummern des Kreises. Eine Stornorechnung (B7) zieht ihre Nummer aus
 * demselben Kreis und steht an der stornierten Rechnung — so zählt auch die
 * Datenbank (`app.hoechste_lfd`). Ohne sie zeigte der Vorschlag eine Nummer,
 * die schon vergeben ist.
 */
export function kreisNummern(existing: MitKreis[]): string[] {
  return existing.flatMap((i) => [i.invoiceNumber, ...(i.stornoNummer ? [i.stornoNummer] : []), ...korrekturNummern(i)]);
}

/** Höchste bereits vergebene laufende Nummer, 0 wenn noch keine existiert. */
export function highestInvoiceSeq(existing: MitKreis[]): number {
  let max = 0;
  for (const nummer of kreisNummern(existing)) {
    const seq = invoiceSeqOf(nummer ?? '');
    if (seq != null) max = Math.max(max, seq);
  }
  return max;
}

/**
 * Laufende Nummer aus 'RE-2026-1042' herauslösen; null, wenn keine da ist.
 *
 * LIEST DIE ZIFFERN AM ENDE, NICHT DEN VORSATZ — und genau das trägt über
 * einen Wechsel hinweg. Wer mitten im Jahr von `RE-` auf `R-` umstellt, hat
 * einen lückenlosen Zahlenkreis in zwei Schreibweisen; würde hier der Vorsatz
 * mitgeprüft, finge die Zählung wieder bei 1001 an und risse eine Lücke, die
 * der Steuerberater erklären lassen will.
 */
export function invoiceSeqOf(number: string): number | null {
  return lfdNummerVon(number);
}

/**
 * `RE-2026-1001` — der Vorsatz kommt vom BETRIEB, nicht aus dieser Datei.
 *
 * Er stand hier fest verdrahtet, und ein zweites Mal beim Ziehen der
 * Nummer (heute `rechnung_ausstellen`). Zwei Quellen für dieselbe
 * Wahrheit: liefen sie auseinander, zeigte der Vorschlag eine andere Nummer
 * an, als die Rechnung danach trug.
 *
 * Die VORGABE steht hier trotzdem als Rückfall — ein Betrieb, der nichts
 * festgelegt hat, zählt weiter wie bisher. Sie in `PRAEFIX_VORGABE` zu holen
 * statt sie hinzuschreiben, hält sie an der einen Stelle.
 */
export function formatInvoiceNumber(
  seq: number,
  year = new Date().getFullYear(),
  praefix = PRAEFIX_VORGABE.rechnung,
): string {
  return belegNummer(praefix, year, seq);
}

/**
 * VORSCHLAG für die nächste Rechnungsnummer — nur zur Anzeige.
 *
 * Startet beim Beginn, den der Betrieb eingestellt hat (ab Werk 1001), sofern
 * noch nichts existiert — läuft aber NICHT auf 1000
 * hoch, wenn ein Betrieb bereits einen niedrigeren Nummernkreis nutzt: sonst
 * entstünden Lücken in der fortlaufenden Nummerierung, die steuerlich
 * begründet werden müssten.
 *
 * Verbindlich wird die Nummer erst beim Ausstellen (`rechnung_ausstellen`,
 * seit G11 der einzige Weg zu einer Rechnungsnummer). Dieser
 * Vorschlag darf und wird veralten, sobald jemand anderes gleichzeitig
 * abrechnet.
 */
export function nextInvoiceNumber(
  existing: MitKreis[],
  praefix = PRAEFIX_VORGABE.rechnung,
  schemata?: readonly Nummernschema[],
): string {
  /*
    NUR DIE NUMMERN DIESES JAHRES — so zählt auch die Datenbank
    (`app.hoechste_lfd`): jedes Jahr beginnt einen eigenen Kreis. Zählte der
    Vorschlag über das Jahr hinaus, stünde im Jänner eine andere Nummer im
    Feld, als die Rechnung danach trägt.
  */
  const jahr = new Date().getFullYear();
  const { beginn, durchlaufend } = schemaIm(schemata, jahr);
  const max = durchlaufend
    ? Math.max(0, ...kreisNummern(existing).map((n) => {
      const teile = nummernTeile(n, schemata);
      return teile && teile.jahr === null ? teile.lfd : 0;
    }))
    : hoechsteLfdImJahr(kreisNummern(existing), jahr);
  return belegNummer(praefix, durchlaufend ? null : jahr, max > 0 ? max + 1 : beginn);
}

/** Prüft, ob eine Nummer bereits vergeben ist (Stornos und Stornorechnungen zählen mit). */
export function isInvoiceNumberTaken(
  existing: MitKreis[] & { id?: string }[],
  number: string,
  exceptId?: string,
) {
  const n = number.trim().toLowerCase();
  return existing.some(
    (i) =>
      (i.invoiceNumber?.toLowerCase() === n || i.stornoNummer?.toLowerCase() === n
        || korrekturNummern(i).some((k) => k.toLowerCase() === n)) &&
      (i as { id?: string }).id !== exceptId,
  );
}

/**
 * Welche Nummer folgt auf `last`? Reine Entscheidung, damit sie prüfbar ist —
 * die Transaktion drumherum trägt nur Lesen und Schreiben bei.
 *
 * Wirft, wenn die gewünschte Nummer schon verbraucht ist. Der Fehlertext
 * nennt die nächste freie: wer eine Nummer von Hand setzt, will wissen,
 * welche stattdessen geht, und nicht bloß, dass es nicht ging.
 */
export function decideInvoiceSeq(
  last: number,
  desired?: number,
  year = new Date().getFullYear(),
  praefix = PRAEFIX_VORGABE.rechnung,
): number {
  if (desired == null) return last > 0 ? last + 1 : 1001;
  if (!Number.isInteger(desired) || desired < 1) {
    throw new Error('Eine Rechnungsnummer braucht eine ganze laufende Nummer.');
  }
  if (desired <= last) {
    throw new Error(
      `Die Nummer ${formatInvoiceNumber(desired, year, praefix)} ist bereits vergeben. ` +
        `Die nächste freie ist ${formatInvoiceNumber(last + 1, year, praefix)}.`,
    );
  }
  // Lückenlos: ein Sprung nur, solange noch nichts vergeben ist — dieselbe
  // Grenze wie in `naechste_nummer` (Launch-Check, K8).
  if (last > 0 && desired !== last + 1) {
    throw new Error(
      `Rechnungsnummern laufen lückenlos — die nächste ist ${formatInvoiceNumber(last + 1, year, praefix)}.`,
    );
  }
  return desired;
}
