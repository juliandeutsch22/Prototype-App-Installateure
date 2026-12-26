import { stornoBelegTag } from './stornoBelegTag';
import {
  belegFestlegen,
  briefkopf,
  eigeneAnschrift,
  empfaenger,
  fusszeilen,
  GRAU,
  kopfdaten,
  nachTabelle,
  platzFuer,
  positionsTabelle,
  RAND,
  RECHTS,
  TABELLE_AB,
  TINTE,
  titel,
} from '@/lib/belegLayout';
import { zustellungVon } from './empfaenger';
import { RC_HINWEIS } from './reverseCharge';
import { alleBaustellen, korrekturPositionen } from './sammelrechnung';
import { zahlstand } from './zahlstand';
import type { Company, Invoice, RechnungsArt, Rechnungskorrektur } from '@/types';
import { euroBetrag } from '@/lib/betrag';

/**
 * Die Stornorechnung als Beleg (offene Punkte B7).
 *
 * EIN EIGENES BLATT, KEINE NEGATIVE KOPIE DER RECHNUNG. Die Rechnung liegt
 * beim Kunden; was er braucht, ist ein zweiter Beleg mit eigener Nummer, der
 * sagt, welche Rechnung in welcher Höhe aufgehoben ist. Die Positionen noch
 * einmal mit Minus davor nachzudrucken, sagte dasselbe länger — und die
 * Rabattzeilen stünden mit doppeltem Vorzeichen da.
 *
 * DIE BETRÄGE SIND DIE DER RECHNUNG, mit umgekehrtem Vorzeichen: was sie
 * gefordert hat (bei einer Schlussrechnung also nach Abzug der
 * Vorrechnungen). Dieselben Zahlen bucht der BMD-Export als Storno.
 *
 * DAS DATUM IST DER TAG DES STORNOS — derselbe, an dem Ausgangsbuch und
 * BMD-Export den Storno führen.
 */

const ART: Record<RechnungsArt, string> = {
  einzel: 'Rechnung',
  anzahlung: 'Anzahlungsrechnung',
  teil: 'Teilrechnung',
  schluss: 'Schlussrechnung',
};

function fmtDatum(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso ?? '–';
  const [j, m, t] = iso.split('-');
  return `${t}.${m}.${j}`;
}

/** Der Kalendertag eines Zeitpunkts in Wien — so, wie der Storno gebucht wird. */
export function stornoTag(ms: number): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date(ms));
}

export interface StornoOptionen {
  company: Company;
  invoice: Invoice;
  /** Die Nummer der Stornorechnung. */
  nummer: string;
}

export async function buildStornoPdf(o: StornoOptionen): Promise<Blob> {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const inv = o.invoice;
  const art = ART[inv.art ?? 'einzel'];
  /*
    DAS DATUM IST DER TAG DER AUSSTELLUNG (Testbericht 30.09.2026, H6). Bis
    hierher trug der Beleg den Tag des Stornos — wurde er später ausgestellt,
    stand eine höhere Nummer mit älterem Datum im Kreis (RE-2026-1503 vom
    25.09. hinter RE-2026-1502 vom 30.09.). Der Tag des Stornos steht jetzt im
    Text. Ohne `stornoAm` wird der Beleg gerade ausgestellt: dann ist es heute.
  */
  // Runde 3, M7: dieselbe Quelle wie Liste, Ausgangsbuch, BMD-Stapel und Archiv.
  const datum = stornoBelegTag({ stornoAm: inv.stornoAm ?? Date.now(), cancelledAt: inv.cancelledAt })!;
  belegFestlegen(doc, { betrieb: o.company.id, art: 'storno', nummer: o.nummer, datum });
  const storniertAm = inv.cancelledAt != null ? stornoTag(inv.cancelledAt) : undefined;

  briefkopf(doc, o.company);
  const an = { name: inv.customerName, adresse: inv.address, uid: inv.customerVatId, zustellung: zustellungVon(inv) };
  empfaenger(doc, o.company, an);
  const kopf: [string, string][] = [
    ['Stornorechnung', o.nummer],
    ['Datum', fmtDatum(datum)],
    [`Zu ${art}`, inv.invoiceNumber],
    [`${art} vom`, fmtDatum(inv.invoiceDate)],
    ...(inv.baustellen?.length ? [] : [['Baustelle', inv.projectNumber] as [string, string]]),
  ];
  if (inv.leistungVon && inv.leistungBis) {
    kopf.push(
      inv.leistungVon === inv.leistungBis
        ? ['Leistungsdatum', fmtDatum(inv.leistungVon)]
        : ['Leistungszeitraum', `${fmtDatum(inv.leistungVon)} – ${fmtDatum(inv.leistungBis)}`],
    );
  }
  kopfdaten(doc, kopf);
  titel(doc, 'Stornorechnung');

  const breite = RECHTS - RAND;
  const absatz = (inhalt: string, y: number, zeilenhoehe = 5): number => {
    const zeilen = doc.splitTextToSize(inhalt, breite) as string[];
    doc.text(zeilen, RAND, y);
    return y + zeilen.length * zeilenhoehe;
  };

  // Ohne Zustellung bleibt es bei der bisherigen Höhe.
  let y = Math.max(TABELLE_AB + 4, eigeneAnschrift(doc, an) + 2);
  doc.setFontSize(10).setTextColor(...TINTE);
  y = absatz(
    `Hiermit stornieren wir die ${art} ${inv.invoiceNumber} vom ${fmtDatum(inv.invoiceDate)} in voller Höhe.`
      + (storniertAm && storniertAm !== datum ? ` Der Storno wurde am ${fmtDatum(storniertAm)} erfasst.` : ''),
    y,
  );
  if (inv.baustellen?.length) y = absatz(`Baustellen: ${alleBaustellen(inv)}`, y + 1);
  // Die Bestellnummer der Rechnung, damit der Kunde den Storno derselben Bestellung zuordnet.
  if (inv.bestellnummer?.trim()) {
    y = absatz(`Ihre Bestellnummer: ${inv.bestellnummer.trim()}`, y + 1);
  }
  if (inv.cancellationNote?.trim()) {
    y = absatz(`Grund: ${inv.cancellationNote.trim()}`, y + 1);
  }
  y += 6;

  /*
    DIE BETRÄGE ALS BLOCK, rechtsbündig. Ein ASCII-Minus: das typografische
    „−" fehlt in der Standardschrift des PDFs (siehe `mahnungPdf.ts`).
  */
  const minus = (n: number) => `- ${euroBetrag(Math.abs(n))} €`;
  const rc = !!inv.reverseCharge;
  const zeilen: [string, string][] = [
    ['Netto', minus(inv.totalNetto)],
    rc
      ? ['Umsatzsteuer', 'Übergang der Steuerschuld']
      : [`USt. ${Math.round((inv.vatRate ?? 0.2) * 100)}%`, minus(inv.totalVat)],
  ];
  const betragX = RAND + 110;
  for (const [k, v] of zeilen) {
    doc.setFont('helvetica', 'normal').setTextColor(...GRAU).text(k, RAND, y);
    doc.setTextColor(...TINTE).text(v, betragX, y, { align: 'right' });
    y += 6;
  }
  doc.setDrawColor(...TINTE).setLineWidth(0.35).line(RAND, y - 3.5, betragX, y - 3.5);
  doc.setFont('helvetica', 'bold');
  doc.text('Stornobetrag', RAND, y + 1);
  doc.text(minus(inv.totalBrutto), betragX, y + 1, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  y += 12;

  if (inv.vorrechnungen?.length) {
    y = absatz(
      `Die auf dieser ${art} verrechneten Vorrechnungen (${inv.vorrechnungen
        .map((v) => v.invoiceNumber)
        .join(', ')}) bleiben bestehen und werden wieder als nicht verrechnet geführt.`,
      y,
    ) + 3;
  }

  /*
    WAS BEIM AUSSTELLEN BEZAHLT WAR (G8), nicht was heute bezahlt ist: sonst
    sagte der Nachdruck nach der Rückzahlung „entfällt“ statt „erstatten
    wir“ — ein anderer Beleg unter derselben Nummer. Stornorechnungen davor
    tragen den Betrag nicht; für sie gilt der Stand wie bisher.
  */
  const bezahlt = inv.stornoBezahlt ?? zahlstand(inv).bezahlt;
  y = absatz(
    bezahlt > 0
      ? `Bereits bezahlte ${euroBetrag(bezahlt)} € erstatten wir Ihnen oder verrechnen sie mit einer neuen Rechnung.`
      : `Die Forderung aus der ${art} ${inv.invoiceNumber} entfällt.`,
    y,
  );

  // Derselbe Steuerhinweis wie auf der Rechnung — der Storno berichtigt sie.
  const hinweis = rc ? RC_HINWEIS : (inv.steuerbefreiung ?? '').trim();
  if (hinweis) {
    doc.setFont('helvetica', 'bold');
    y = absatz(hinweis, y + 6);
    doc.setFont('helvetica', 'normal');
  }

  fusszeilen(doc, o.company);
  return doc.output('blob');
}

/** Ein sprechender Dateiname. */
export function stornoDateiname(nummer: string): string {
  return `Stornorechnung_${nummer}.pdf`;
}

export interface KorrekturOptionen {
  company: Company;
  invoice: Invoice;
  korrektur: Rechnungskorrektur;
  /** Die Korrektur, die dieser Beleg aufhebt. */
  aufgehoben?: Rechnungskorrektur | null;
}

/**
 * DIE RECHNUNGSKORREKTUR ALS BELEG (G-10, Kanzleirecherche K-10).
 *
 * „RECHNUNGSKORREKTUR“, NICHT „GUTSCHRIFT“: eine Gutschrift ist im
 * Umsatzsteuergesetz die Abrechnung durch den Kunden (§ 11 Abs 7 UStG). Hier
 * berichtigt der Betrieb seine eigene Rechnung — mit eigener Nummer, Bezug
 * auf die Rechnung, den geminderten Positionen und ihrem Steuersatz.
 *
 * ANDERS ALS DIE STORNORECHNUNG MIT POSITIONEN: dort ist die ganze Rechnung
 * aufgehoben, hier muss der Kunde sehen, was genau weniger wird.
 */
export async function buildKorrekturPdf(o: KorrekturOptionen): Promise<Blob> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { invoice: inv, korrektur: k } = o;
  const art = ART[inv.art ?? 'einzel'];
  belegFestlegen(doc, { betrieb: o.company.id, art: 'korrektur', nummer: k.nummer, datum: k.datum });

  briefkopf(doc, o.company);
  const an = { name: inv.customerName, adresse: inv.address, uid: inv.customerVatId, zustellung: zustellungVon(inv) };
  empfaenger(doc, o.company, an);
  const kopf: [string, string][] = [
    ['Rechnungskorrektur', k.nummer],
    ['Datum', fmtDatum(k.datum)],
    [`Zu ${art}`, inv.invoiceNumber],
    [`${art} vom`, fmtDatum(inv.invoiceDate)],
    ...(inv.baustellen?.length ? [] : [['Baustelle', inv.projectNumber] as [string, string]]),
  ];
  if (inv.leistungVon && inv.leistungBis) {
    kopf.push(
      inv.leistungVon === inv.leistungBis
        ? ['Leistungsdatum', fmtDatum(inv.leistungVon)]
        : ['Leistungszeitraum', `${fmtDatum(inv.leistungVon)} – ${fmtDatum(inv.leistungBis)}`],
    );
  }
  kopfdaten(doc, kopf);
  titel(doc, k.hebtAuf ? 'Aufhebung einer Rechnungskorrektur' : 'Rechnungskorrektur');

  const absatz = (inhalt: string, ab: number): number => {
    const zeilen = doc.splitTextToSize(inhalt, RECHTS - RAND) as string[];
    const y = platzFuer(doc, ab, zeilen.length * 5);
    doc.text(zeilen, RAND, y);
    return y + zeilen.length * 5;
  };

  // Ohne Zustellung bleibt es bei der bisherigen Höhe.
  let y = Math.max(TABELLE_AB + 4, eigeneAnschrift(doc, an) + 2);
  doc.setFontSize(10).setTextColor(...TINTE);
  y = absatz(
    k.hebtAuf
      ? `Hiermit heben wir unsere Rechnungskorrektur${o.aufgehoben ? ` ${o.aufgehoben.nummer} vom ${fmtDatum(o.aufgehoben.datum)}` : ''} zur ${art} ${inv.invoiceNumber} vom ${fmtDatum(inv.invoiceDate)} auf. Es gilt wieder der Betrag davor.`
      : `Hiermit berichtigen wir die ${art} ${inv.invoiceNumber} vom ${fmtDatum(inv.invoiceDate)}. Das Entgelt mindert sich wie folgt.`,
    y,
  );
  if (inv.baustellen?.length) y = absatz(`Baustellen der Rechnung: ${alleBaustellen(inv)}`, y + 1);
  if (inv.bestellnummer?.trim()) y = absatz(`Ihre Bestellnummer: ${inv.bestellnummer.trim()}`, y + 1);
  y = absatz(`Grund: ${k.grund}`, y + 1);

  const rc = !!inv.reverseCharge;
  positionsTabelle(doc, autoTable, {
    positions: korrekturPositionen(k.positionen),
    fuss: [
      ['', '', '', 'Netto', euroBetrag(k.netto)],
      ['', '', '', rc ? 'Umsatzsteuer: Übergang der Steuerschuld' : `USt. ${Math.round(k.vatRate * 100)}%`, rc ? '' : euroBetrag(k.vat)],
      ['', '', '', k.hebtAuf ? 'Rechnungsbetrag erhöht sich um €' : 'Rechnungsbetrag mindert sich um €', euroBetrag(k.brutto)],
    ],
    startY: y + 4,
  });
  y = nachTabelle(doc, 10);
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(...TINTE);

  if (!k.hebtAuf) {
    y = absatz(
      'Ergibt sich daraus ein Guthaben, erstatten wir es Ihnen oder verrechnen es mit einer offenen Rechnung.'
        + (!rc && k.vat !== 0 ? ' Haben Sie die Umsatzsteuer als Vorsteuer abgezogen, ist der Abzug um den hier ausgewiesenen Betrag zu berichtigen.' : ''),
      y,
    );
  }
  // Derselbe Steuerhinweis wie auf der Rechnung — der Beleg berichtigt sie.
  const hinweis = rc ? RC_HINWEIS : (inv.steuerbefreiung ?? '').trim();
  if (hinweis) {
    doc.setFont('helvetica', 'bold');
    absatz(hinweis, y + 4);
    doc.setFont('helvetica', 'normal');
  }

  fusszeilen(doc, o.company);
  return doc.output('blob');
}

export function korrekturDateiname(nummer: string): string {
  return `Rechnungskorrektur_${nummer}.pdf`;
}
