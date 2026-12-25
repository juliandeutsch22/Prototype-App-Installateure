import { useEffect, useState } from 'react';
import type { ZeitkontoBuchung } from '@/types';
import { listZeitkontoBuchungen } from '@/lib/db/zeitkonto';
import { fmtMin } from '@/lib/time';

export const ART_NAME: Record<ZeitkontoBuchung['art'], string> = { ausbezahlt: 'Ausbezahlt', berichtigt: 'Berichtigt' };
export const mitVorzeichen = (min: number) => `${min > 0 ? '+' : ''}${fmtMin(min)}`;

/** „darin ausbezahlt −40:00, berichtigt +2:00“ — nur, was es gibt. */
export function summenText(buchungen: readonly ZeitkontoBuchung[]): string | null {
  const summe = (art: ZeitkontoBuchung['art']) => buchungen.filter((b) => b.art === art).reduce((n, b) => n + b.minuten, 0);
  const teile = (['ausbezahlt', 'berichtigt'] as const)
    .map((art) => [art, summe(art)] as const).filter(([, min]) => min !== 0)
    .map(([art, min]) => `${art} ${mitVorzeichen(min)}`);
  return teile.length ? `darin ${teile.join(', ')}` : null;
}

/** Die Buchungen einer Person; `null`, solange sie laden, `'fehler'`, wenn es nicht ging. */
export function useZeitkontoBuchungen(companyId: string, uid: string, ab: string | null | undefined, bis: string | undefined, stand: number) {
  const [liste, setListe] = useState<ZeitkontoBuchung[] | null | 'fehler'>(null);
  useEffect(() => {
    if (!ab) return;
    let weg = false;
    listZeitkontoBuchungen(companyId, { uid, von: ab, bis })
      .then((z) => { if (!weg) setListe(z); })
      .catch(() => { if (!weg) setListe('fehler'); });
    return () => { weg = true; };
  }, [companyId, uid, ab, bis, stand]);
  return liste;
}

/** Der Tag vor einem Tag — bis dahin reicht ein früheres Dienstverhältnis (Z-5). */
export function tagDavor(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
