/*
  Rundung auf Stellen und auf Cent stehen in `shared/forderungen.ts`: die
  Regeln der offenen Forderungen rechnen mit ihnen, in der App wie in der Edge
  Function (Durchsicht 15.11.2026) — eine Fassung.
*/
import { aufStellen, cent } from '@shared/forderungen';

export { aufStellen, cent };
/**
 * Geldbeträge, wie die App sie schreibt — an EINER Stelle (offene Punkte B9).
 *
 * VIER NAMEN FÜR VIER FORMEN, und das ist der Kern. Vorher hiess alles
 * `fmtEUR`, in elf Dateien, mal mit vorangestelltem Zeichen und mal ohne.
 * Wer aus der Nachbardatei abschrieb, erwischte die falsche Hälfte, und auf
 * der Mahnlauf-Karte stand „€ 22 104,60 € offen". Jetzt sagt der Name, was
 * herauskommt — `tests/unit/eurozeichen.test.ts` hält die Aufrufer daran.
 */



const ZWEI_STELLEN = new Intl.NumberFormat('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const BIS_VIER = new Intl.NumberFormat('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/*
  ZEICHEN UND ZAHL BLEIBEN ZUSAMMEN (09.11.2026, E72): zwischen „€“ und
  Betrag steht ein geschütztes Leerzeichen. Mit dem gewöhnlichen brach der
  Zahlungsdialog bei 834 px zu „offen €“ am Zeilenende und „22 104,60“ in
  der nächsten Zeile. Nur die Ansichten nutzen diese Formen; Belege und
  Exporte schreiben `euroBetrag`.
*/
const ZEICHEN = '€\u00a0';

/**
 * „€ 1 234,56“ — Betrag mit Zeichen davor, für die Ansichten. Die Tausender
 * trennt ein geschütztes Leerzeichen: so schreibt `Intl` für Österreich
 * (D3-B3); die Prüfungen halten es fest.
 */
export function euro(n: number): string {
  return `${ZEICHEN}${ZWEI_STELLEN.format(n)}`;
}

/**
 * „1 234,56“ — nur die Zahl. Für Belege und Tabellen, in denen das Zeichen
 * in der Spaltenüberschrift oder dahinter steht („60,00 €/h").
 */
export function euroBetrag(n: number): string {
  return ZWEI_STELLEN.format(n);
}

/**
 * „€ 0,4375" — Einzelpreis mit bis zu vier Nachkommastellen. Großhändler
 * rechnen Kleinteile auf Zehntelcent; auf zwei Stellen gerundet sähe der
 * Probelauf eines Katalogs anders aus als die Datei.
 */
export function euroPreis(n: number): string {
  return `${ZEICHEN}${BIS_VIER.format(n)}`;
}
