import type { Invoice, InvoiceRates, RechnungsArt } from '@/types';
import { cent, euroBetrag } from '@/lib/betrag';
import { RUECKLASS_VORGABE } from './assemble';
import { offenerRuecklass, ruecklassFaelligAm } from './zahlstand';

export { RUECKLASS_NAME, RUECKLASS_VORGABE } from './assemble';

/**
 * Haft- und Deckungsrücklass (Stand-Datei 11.1, Punkt 5).
 *
 * HAFTRÜCKLASS: der Kunde behält einen Teil der Rechnung über die ganze
 * Leistung ein, bis die Gewährleistung abläuft — bei Bauleistungen meist drei
 * Jahre. DECKUNGSRÜCKLASS: ein Teil jeder Teilrechnung, bis abgerechnet ist.
 *
 * Beide mindern den ZAHLBETRAG, nicht das Entgelt: Die Umsatzsteuer steht
 * voll auf der Rechnung. Als Rabatt gebucht, wäre die UVA falsch.
 */

export type RuecklassArt = NonNullable<Invoice['ruecklassArt']>;

/** Welcher Rücklass zu welcher Rechnungsart passt — Anzahlungen tragen keinen. */
export function ruecklassArtFuer(art: RechnungsArt): RuecklassArt | null {
  if (art === 'teil') return 'deckung';
  if (art === 'einzel' || art === 'schluss') return 'haft';
  return null;
}

/**
 * Der Betrag, brutto, auf den Cent — dieselbe Formel rechnet die Datenbank
 * in `rechnung_anlegen` nach.
 *
 * DIE GRUNDLAGE IST DIE GANZE LEISTUNG ({@link ruecklassGrundlage}),
 * einbehalten wird aber höchstens, was diese Rechnung noch fordert.
 */
export function ruecklassBetrag(o: { grundlage: number; prozent: number; forderungBrutto: number }): number {
  // Dieselbe Rundung wie dort (G7): 7,5 % auf 8,20 € sind 0,615 → 0,62, nicht 0,61.
  const roh = cent((o.grundlage * o.prozent) / 100);
  return Math.min(roh, o.forderungBrutto);
}

export type RuecklassBasis = NonNullable<Invoice['ruecklassBasis']>;

/** Die Vorgabe des Betriebs für diese Art, sonst die ab Werk. */
export function ruecklassVorgabe(
  rates: Pick<InvoiceRates, 'ruecklassHaft' | 'ruecklassDeckung' | 'ruecklassBasis'> | null | undefined,
  art: RuecklassArt,
): { prozent: number; basis: RuecklassBasis } {
  return {
    prozent: (art === 'haft' ? rates?.ruecklassHaft : rates?.ruecklassDeckung) ?? RUECKLASS_VORGABE[art],
    basis: rates?.ruecklassBasis ?? RUECKLASS_VORGABE.basis,
  };
}

/**
 * WOVON DER RÜCKLASS BEMESSEN IST (G-3). Diese Rechnung vor ihren Abzügen —
 * und beim Haftrücklass der Schlussrechnung dazu, was die Teilrechnungen schon
 * verrechnet haben: 80.000 € in Teilrechnungen und 20.000 € zum Schluss sind
 * 100.000 € Leistung, nicht 20.000. Was eine Rechnungskorrektur an einer
 * Teilrechnung gemindert hat, ist nicht verrechnet und zählt nicht (G-10).
 * Dieselbe Summe rechnet die Datenbank (`app.ruecklass_teile`).
 */
export function ruecklassGrundlage(o: {
  art: RechnungsArt;
  basis: RuecklassBasis;
  summen: Pick<Invoice, 'gesamtNetto' | 'gesamtBrutto'>;
  teile: Pick<Invoice, 'totalNetto' | 'totalBrutto' | 'gesamtNetto' | 'gesamtBrutto' | 'korrekturNetto' | 'korrekturBrutto'>[];
}): number {
  const wert = (netto?: number | null, brutto?: number | null) => (o.basis === 'netto' ? netto : brutto) ?? 0;
  const dazu = o.art === 'schluss' ? o.teile : [];
  return cent(dazu.reduce(
    (s, t) => s + wert(t.gesamtNetto ?? t.totalNetto, t.gesamtBrutto ?? t.totalBrutto) - wert(t.korrekturNetto, t.korrekturBrutto),
    wert(o.summen.gesamtNetto, o.summen.gesamtBrutto),
  ));
}

/**
 * „von 120.000,00 € …“ für Beleg und E-Rechnung — nur, wo der Kunde die
 * Grundlage nicht schon als Rechnungsbetrag vor sich hat. Ohne gespeicherte
 * Grundlage (Belege von davor) leer: ein Nachdruck bleibt, wie er war. Die
 * Oberfläche gibt ihre eigene Schreibweise mit („€ 1,00“).
 */
export function ruecklassGrundlageText(
  inv: Pick<Invoice, 'ruecklassGrundlage' | 'ruecklassBasis' | 'gesamtNetto' | 'gesamtBrutto' | 'totalNetto' | 'totalBrutto'>,
  betrag: (n: number) => string = (n) => `${euroBetrag(n)} €`,
): string {
  const g = inv.ruecklassGrundlage;
  if (g == null) return '';
  const netto = inv.ruecklassBasis === 'netto';
  const eigene = netto ? inv.gesamtNetto ?? inv.totalNetto : inv.gesamtBrutto ?? inv.totalBrutto;
  const mitTeilen = Math.abs(g - eigene) > 0.005;
  if (!netto && !mitTeilen) return '';
  return ` von ${betrag(g)} ${netto ? 'netto' : 'brutto'}${mitTeilen ? ' (ganze Leistung samt Teilrechnungen)' : ''}`;
}

/**
 * Vorschlag für die Fälligkeit eines Haftrücklasses: drei Jahre
 * Gewährleistung ab dem Ende der Leistung und 30 Tage für die Freigabe
 * (ÖNORM B 2110 Pkt. 8.7.3, wenn vereinbart) — frei änderbar.
 */
export function haftruecklassBisVorschlag(leistungsende: string): string {
  const d = new Date(`${leistungsende}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 3);
  d.setUTCDate(d.getUTCDate() + 30);
  return d.toISOString().slice(0, 10);
}

/**
 * Welche Deckungsrücklässe der Baustelle fällig gestellt und noch offen sind
 * (G-3). Wird die Schlussrechnung storniert, ist nicht mehr abgerechnet — der
 * Dialog nennt sie, damit das Büro sie zurücknimmt, wo der Kunde sie wieder
 * einbehalten darf. Von selbst ändert sich nichts.
 */
export function faelligGestellte<T extends Invoice>(rechnungen: T[]): T[] {
  return rechnungen.filter((t) => t.ruecklassArt === 'deckung' && !!t.ruecklassFaelligGestellt && !t.ruecklassGarantieAm
    && t.paymentStatus !== 'Storniert' && offenerRuecklass(t) > 0);
}

/**
 * Welche Deckungsrücklässe die Schlussrechnung fällig macht (G-3): offen,
 * nicht schon durch Bankgarantie abgelöst und bisher erst später fällig. Was
 * laut Beleg früher fällig ist, bleibt dabei.
 */
export function faelligZuStellen<T extends Invoice>(teile: T[], tag: string): T[] {
  return teile.filter((t) => t.ruecklassArt === 'deckung' && !t.ruecklassGarantieAm && t.paymentStatus !== 'Storniert'
    && offenerRuecklass(t) > 0 && (ruecklassFaelligAm(t) ?? '') > tag);
}
