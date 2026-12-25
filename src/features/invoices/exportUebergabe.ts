/**
 * Das Gedächtnis der Exporte (Durchsicht 23.11.2026, G-9) — reine Rechnung
 * über Vermerke und Nachträge, ohne Datenbank und ohne Anzeige.
 */
import type { Buchhaltungsart, BuchhaltungsStufe, ExportNachtrag, ExportUebergabe, Invoice } from '@/types';
import { csvZelle } from '@/lib/csvZelle';
import { datumAT } from '@/lib/datum';
import { stornoBelegTag, wienerTag } from './stornoBelegTag';

export type ExportArt = ExportUebergabe['art'];

export const DATEI_NAME: Record<ExportArt, string> = {
  ausgangsbuch: 'Rechnungsausgangsbuch',
  buchungen: 'Buchungsstapel für BMD',
  zahlungen: 'Zahlungen und Skonto für BMD',
};

/** Wie der Betrieb in diesem Jahr seine Bücher führt. Ohne Eintrag die doppelte Buchhaltung, wie seit jeher. */
export const buchhaltungsartIm = (stufen: readonly BuchhaltungsStufe[] | undefined, jahr: number): Buchhaltungsart =>
  (stufen ?? []).filter((s) => s.ab <= jahr).sort((a, b) => b.ab - a.ab)[0]?.art ?? 'soll';

export const jahrVon = (tag: string) => Number(tag.slice(0, 4));

/**
 * Die Art der Buchhaltung für einen Zeitraum — `null`, wenn er über einen
 * Wechsel zur oder von der Einnahmen-Ausgaben-Rechnung reicht: dieselbe
 * Zahlung bucht davor und danach anders, eine Datei kann nicht beides sein.
 */
export function buchhaltungsartVon(stufen: readonly BuchhaltungsStufe[] | undefined, von: string, bis: string): Buchhaltungsart | null {
  const art = buchhaltungsartIm(stufen, jahrVon(von));
  for (let j = jahrVon(von) + 1; j <= jahrVon(bis); j += 1) {
    if ((buchhaltungsartIm(stufen, j) === 'einnahmen') !== (art === 'einnahmen')) return null;
  }
  return art;
}

/**
 * Wie eine Datei in diesem Zeitraum heißt. Bei der Einnahmen-Ausgaben-Rechnung
 * (G-13) gehen die Zahlungen als Einnahmen hinaus, als Liste oder als Stapel —
 * dieselben Zahlungen, also derselbe Vermerk und dieselben Nachträge.
 */
export const dateiName = (art: ExportArt, stufen: readonly BuchhaltungsStufe[] | undefined, von: string, bis: string): string =>
  (art === 'zahlungen' && buchhaltungsartVon(stufen, von, bis) === 'einnahmen' ? 'Einnahmen nach Zahlungstag' : DATEI_NAME[art]);

/** Die Vermerke, deren Zeitraum sich mit diesem überschneidet. */
export const uebergabenIm = <U extends ExportUebergabe>(uebergaben: readonly U[], von: string, bis: string): U[] =>
  uebergaben.filter((u) => u.von <= bis && u.bis >= von);

/**
 * Die Rechnungen, deren Gegenbuchung die Kanzlei in dieser Datei schon hat —
 * am Tag des Stornos, weil es die Stornorechnung noch nicht gab.
 */
export const stornoSchonUebergeben = (uebergaben: readonly ExportUebergabe[], art: ExportArt): ReadonlySet<string> =>
  new Set(uebergaben.filter((u) => u.art === art).flatMap((u) => u.stornoOhneBeleg));

/**
 * An welchem Tag die Gegenbuchung im Export steht. Üblich ist der Tag der
 * Stornorechnung. Hat die Kanzlei die Buchung schon vom Tag des Stornos,
 * bleibt sie DORT: so steht sie einmal, und der übergebene Zeitraum sieht beim
 * zweiten Zusammenstellen gleich aus.
 */
export function stornoTagImExport(i: Invoice, schon?: ReadonlySet<string>): string | null {
  return schon?.has(i.id) && i.cancelledAt != null ? wienerTag(i.cancelledAt) : stornoBelegTag(i);
}

/** Die Rechnung, wie sie in ihrer Gegenbuchung steht: schon übergeben ohne Stornorechnung, dann bleibt es dabei. */
export const stornoNummerImExport = (i: Invoice, schon?: ReadonlySet<string>): string | undefined =>
  (schon?.has(i.id) ? undefined : (i.stornoNummer ?? undefined));

/** Die Rechnungen, deren Gegenbuchung in diesem Zeitraum ohne Stornorechnung steht — das hält der Vermerk fest. */
export function stornoOhneBeleg(invoices: readonly Invoice[], von: string, bis: string, schon?: ReadonlySet<string>): string[] {
  return invoices
    .filter((i) => {
      const tag = i.paymentStatus === 'Storniert' ? stornoTagImExport(i, schon) : null;
      return tag != null && tag >= von && tag <= bis && !stornoNummerImExport(i, schon);
    })
    .map((i) => i.id);
}

/** Storni, deren Stornorechnung in diesen Zeitraum fällt, deren Gegenbuchung aber schon in einem früheren stand. */
export function stornoNurHinweis(invoices: readonly Invoice[], von: string, bis: string, schon?: ReadonlySet<string>): string[] {
  const drin = (tag: string | null) => tag != null && tag >= von && tag <= bis;
  return invoices
    .filter((i) => schon?.has(i.id) && i.paymentStatus === 'Storniert' && drin(stornoBelegTag(i)) && !drin(stornoTagImExport(i, schon)))
    .map((i) => (i.stornoNummer ? `${i.stornoNummer} zu ${i.invoiceNumber}` : i.invoiceNumber));
}

/**
 * Die Nachträge, die zu diesem Export gehören: alle, die noch mit keiner
 * Übergabe mitgingen, und die, die mit einer Übergabe dieses Zeitraums gingen.
 *
 * Ein Nachtrag zählt nur, solange die Übergabe gilt, der er nachgereicht wird
 * — nimmt der Betrieb sie zurück, übergibt er den ganzen Stapel neu.
 */
export function nachtraegeZu<N extends ExportNachtrag>(
  nachtraege: readonly N[], uebergaben: readonly ExportUebergabe[], von: string, bis: string,
): N[] {
  const stapel = uebergaben.filter((u) => u.art === 'zahlungen');
  const mitDiesem = new Set(stapel.filter((u) => u.von === von && u.bis === bis).map((u) => u.id));
  return nachtraege.filter((n) => {
    if (n.uebergabeId) return mitDiesem.has(n.uebergabeId);
    return stapel.some((u) => u.uebergebenAm <= n.erfasstAm
      && [n.alt, n.neu].some((z) => z != null && z.datum >= u.von && z.datum <= u.bis));
  });
}

const VORGANG: Record<ExportNachtrag['vorgang'], string> = {
  erfasst: 'nachträglich erfasst', geaendert: 'geändert', geloescht: 'gelöscht',
};
export const nachtragVorgang = (n: Pick<ExportNachtrag, 'vorgang'>): string => VORGANG[n.vorgang];

const zahl = (n: number | undefined) => (n == null ? '' : n.toFixed(2).replace('.', ','));

/**
 * Die Nachträge als Liste für die Kanzlei. KEINE BUCHUNGSZEILEN im Stapel: ob
 * ein schon verbuchter Monat berichtigt oder die Korrektur im laufenden
 * gebucht wird, entscheidet die Kanzlei.
 */
export function buildNachtraegeCsv(nachtraege: readonly ExportNachtrag[], nummerVon: (invoiceId: string) => string): string {
  const kopf = ['Rechnung', 'Vorgang', 'Datum bisher', 'Art bisher', 'Betrag bisher', 'Datum neu', 'Art neu', 'Betrag neu', 'Grund', 'Erfasst am', 'Erfasst von'];
  const zeilen = nachtraege.map((n) => [
    nummerVon(n.invoiceId), nachtragVorgang(n),
    n.alt ? datumAT(n.alt.datum) : '', n.alt?.art ?? '', zahl(n.alt?.betrag),
    n.neu ? datumAT(n.neu.datum) : '', n.neu?.art ?? '', zahl(n.neu?.betrag),
    n.grund ?? '', datumAT(wienerTag(n.erfasstAm)), n.erfasstVonName ?? '',
  ]);
  return `${[kopf, ...zeilen].map((z) => z.map(csvZelle).join(';')).join('\r\n')}\r\n`;
}

export const nachtraegeFilename = (von: string, bis: string) => `Nachtraege_Zahlungen_${von}_bis_${bis}.csv`;
