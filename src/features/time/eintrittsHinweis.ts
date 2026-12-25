import type { AppUser } from '@/types';
import { datumAT } from '@/lib/datum';

/**
 * WAS DIE MASKE ZU EINEM TAG VOR DEM EINTRITT ODER VOR DEM SALDO-START SAGT
 * (Testbericht 30.09.2026, M7).
 *
 * Vor dem Eintritt sperrt die Datenbank (`time_entries_nicht_vor_eintritt`) —
 * hier steht es nur früher da, bevor jemand den Tag ausfüllt. Zwischen
 * Eintritt und Saldo-Start wird gebucht, zählt aber nicht ins Zeitkonto:
 * diese Zeit deckt der Anfangssaldo ab. Früher verschwanden solche Stunden
 * still; jetzt sagt die Maske es vorher.
 */
export function eintrittsHinweis(
  person: (Pick<AppUser, 'eintritt' | 'appStartDate' | 'austritt'> & Partial<Pick<AppUser, 'fruehereDienste'>>) | null | undefined,
  datum: string,
): { sperrt: boolean; text: string } | null {
  if (!person || !datum) return null;
  // Ohne eigenen Eintritt gilt der Saldo-Start — so hat ihn die Migration übernommen.
  const eintritt = person.eintritt ?? null;
  const saldoStart = person.appStartDate ?? null;
  /*
    IN EINEM FRÜHEREN DIENSTVERHÄLTNIS (Z-5) wird gebucht wie damals: eine
    Korrektur vor der Endabrechnung zählt in dessen Zeitkonto.
  */
  const frueher = (person.fruehereDienste ?? []).find((d) => datum >= (d.eintritt ?? d.start ?? datum) && datum <= d.austritt);
  if (frueher) return eintrittsHinweis({ eintritt: frueher.eintritt, appStartDate: frueher.start, austritt: frueher.austritt }, datum);
  if (eintritt && datum < eintritt) {
    return {
      sperrt: true,
      text: `Vor dem Eintritt am ${datumAT(eintritt)} lässt sich nicht buchen.`,
    };
  }
  // Nach dem Austritt sperrt die Datenbank ebenso (`time_entries_nicht_nach_austritt`, E87).
  if (person.austritt && datum > person.austritt) {
    return {
      sperrt: true,
      text: `Nach dem Austritt am ${datumAT(person.austritt)} lässt sich nicht buchen.`,
    };
  }
  if (saldoStart && datum < saldoStart) {
    return {
      sperrt: false,
      text:
        `Dieser Tag liegt vor dem Saldo-Start am ${datumAT(saldoStart)}. Die Buchung wird gespeichert, ` +
        'zählt aber nicht ins Zeitkonto — diese Zeit deckt der Anfangssaldo ab.',
    };
  }
  return null;
}
