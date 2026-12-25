import type { PreisAbweichungen } from '@/lib/db/materials';
import { prozent } from '@/lib/menge';

export const mitVorzeichen = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${prozent(Math.abs(n), 1)}`;

/** „12 kalkulierte Verkaufspreise passen nicht mehr zum Einkauf (−10 % bis +20 %).“ */
export function abweichungText(a: Pick<PreisAbweichungen, 'gesamt' | 'vonProzent' | 'bisProzent'>): string {
  if (a.gesamt === 0) return 'Alle kalkulierten Verkaufspreise passen zu Einkauf und Aufschlag.';
  const spanne = a.vonProzent == null || a.bisProzent == null ? ''
    : a.vonProzent === a.bisProzent ? ` (${mitVorzeichen(a.vonProzent)})`
      : ` (${mitVorzeichen(a.vonProzent)} bis ${mitVorzeichen(a.bisProzent)})`;
  return a.gesamt === 1
    ? `1 kalkulierter Verkaufspreis passt nicht mehr zum Einkauf${spanne}.`
    : `${a.gesamt} kalkulierte Verkaufspreise passen nicht mehr zum Einkauf${spanne}.`;
}
