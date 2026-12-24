import type { Stand } from '@/components/Badge';
import type { Quote } from '@/types';

/** Ab so vielen Tagen vor dem Ende der Bindefrist fällt die Zeile auf: Zeit für einen Anruf, bevor das Angebot verfällt. */
const KNAPP_AB_TAGEN = 7;

const tage = (n: number) => (n === 1 ? '1 Tag' : `${n} Tage`);

/**
 * WIE LANGE EIN OFFENES ANGEBOT NOCH GILT, in Worten (V11): das Datum steht
 * in der Zeile, wie viele Tage das sind, musste bisher jeder selbst zählen.
 * Ein Entwurf ist noch bei niemandem — bei ihm zählt erst die abgelaufene
 * Frist, weil er so nicht mehr hinausgehen sollte.
 */
export function fristZustand(q: Pick<Quote, 'status' | 'validUntil'>, heute: string): { stand: Stand; text: string } | null {
  if (q.status !== 'Entwurf' && q.status !== 'Versendet') return null;
  // Kalendertage: beide Seiten Mitternacht in UTC, damit keine Zeitumstellung einen Tag verschluckt.
  const rest = Math.round((Date.parse(q.validUntil) - Date.parse(heute)) / 86_400_000);
  if (Number.isNaN(rest)) return null;
  if (rest < 0) return { stand: 'achtung', text: `seit ${rest === -1 ? '1 Tag' : `${-rest} Tagen`} abgelaufen` };
  if (q.status === 'Entwurf') return null;
  if (rest === 0) return { stand: 'achtung', text: 'nur noch heute gültig' };
  return rest <= KNAPP_AB_TAGEN
    ? { stand: 'achtung', text: `nur noch ${tage(rest)} gültig` }
    : { stand: 'laeuft', text: `noch ${tage(rest)} gültig` };
}
