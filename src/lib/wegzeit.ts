/**
 * Ab wann die Wegzeit zur Arbeitszeit zählt (Z-14, K-5) — ein Eintrag im
 * Verlauf des Betriebs. Leer heißt: sie zählt nicht.
 */
export interface WegzeitAbschnitt {
  /** 'JJJJ-MM-TT' */
  ab: string;
  zaehlt: boolean;
}

/**
 * Zählt sie an diesem Tag? Dieselbe Regel wie `app.wegzeit_zaehlt_am`. Nur für
 * Buchungen, die noch nicht gespeichert sind — an gespeicherten steht das
 * Ergebnis (`wegzeitZaehlt`).
 */
export function wegzeitZaehltAm(verlauf: readonly WegzeitAbschnitt[] | null | undefined, tag: string): boolean {
  return [...(verlauf ?? [])].sort((a, b) => a.ab.localeCompare(b.ab)).filter((x) => x.ab <= tag).pop()?.zaehlt ?? false;
}

/** Der Hilfetext am Feld — die Grenze zwischen Von–Bis und Wegzeit ist die häufigste Verwechslung. */
export const WEGZEIT_HILFE =
  'Wegzeit sind Minuten außerhalb von Von–Bis, etwa die Fahrt von zu Hause zur Baustelle. Beginnt die Arbeit im Betrieb, gehört die Fahrt zur Baustelle in Von–Bis — sie ist Arbeitszeit.';
