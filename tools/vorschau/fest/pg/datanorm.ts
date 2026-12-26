/* Vorschau: Katalogimport ohne Datenbank. */
import * as D from '../../daten';
export type Lauf = Record<string, unknown>;
export type Lieferant = { id: string; name: string };
export type UebernahmeBericht = Record<string, unknown>;
/* Mit `?fall=material`: Rabattsätze, ein offener Lauf im Protokoll und ein Bericht mit allem, was er melden kann. */
const L = D.katalogLauf;
export const laeufe = async () => L?.laeufe ?? [];
export const laufAnlegen = async () => 'lauf-1';
export const lieferantAnlegen = async () => 'l-1';
export const lieferanten = async () => (L ? D.grosshaendler : [{ id: 'l-1', name: 'Großhandel Muster' }]);
export const rabattsaetze = async () => L?.saetze ?? [];
export const rabattsatzSetzen = async () => undefined;
export const uebernehmen = async () => (L
  ? { angelegt: 4, geaendert: 1, ausgelaufen: 1, loeschungOhneArtikel: 0, preise: 5, ohneRabattsatz: 1, offenZuzuordnen: 2, preisspruenge: 2, schwelle: 20, einheitNichtUebernommen: 1, einheitNichtUebernommenArtikel: ['Dichtungsmaterial Sortiment'] }
  : { neu: 0, geaendert: 0 });
export const zeilenSchicken = async () => undefined;
export const BLOCK = 500;
export const UEBERNAHME_BLOCK = 100;
export const laufVerwerfen = async () => undefined;
export const preisspruenge = async () => L?.spruenge ?? { gesamt: 0, schwelle: 0, zeilen: [] };
/* Zwei Artikel kennt der Katalog schon: einer teurer als bisher, einer bisher in einer anderen Einheit. */
export type BisherigerArtikel = { einheit: string | null; listenpreis: number | null; einkaufspreis: number | null };
export const bisherigeArtikel = async (): Promise<Map<string, BisherigerArtikel>> => new Map(L
  ? [
    ['0022-5000', { einheit: 'm', listenpreis: 8, einkaufspreis: 4.82 }],
    ['0093-22', { einheit: 'Stk', listenpreis: 9.2, einkaufspreis: 5.54 }],
    ['4048482753621', { einheit: 'Stk', listenpreis: null, einkaufspreis: 191 }],
  ]
  : []);
