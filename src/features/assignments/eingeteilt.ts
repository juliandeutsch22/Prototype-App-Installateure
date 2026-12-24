import type { Termin } from '@/types';
import { artName, terminZeit } from '@/features/termine/terminText';
import { kwSchluessel } from './planungKopf';

/** „Mi 02.09.“ — kurz, für eine Aufzählung. */
function tagKurz(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  const wt = d.toLocaleDateString('de-AT', { weekday: 'short' }).replace('.', '');
  return `${wt} ${d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' })}`;
}

/**
 * „An 3 Tagen eingeteilt: Mi 02.09., Do 03.09., Fr 04.09.“ — ab fünf Tagen
 * die ersten drei und „…“ (V1).
 */
export function eingeteiltText(tage: readonly string[]): string {
  const n = tage.length;
  const liste = n > 4 ? `${tage.slice(0, 3).map(tagKurz).join(', ')}\u00a0…` : tage.map(tagKurz).join(', ');
  return `${n === 1 ? 'An einem Tag' : `An ${n} Tagen`} eingeteilt: ${liste}`;
}

/**
 * „1 Termin (Do 03.09. 08:00–10:00 Besichtigung)“ — ab drei Terminen die
 * ersten zwei und „…“ (P-6).
 */
export function termineDerPersonText(termine: readonly Pick<Termin, 'art' | 'datum' | 'zeitVon' | 'zeitBis'>[]): string {
  const n = termine.length;
  const einer = (t: (typeof termine)[number]) => [tagKurz(t.datum), terminZeit(t), artName(t.art)].filter(Boolean).join(' ');
  return `${n === 1 ? '1 Termin' : `${n} Termine`} (${termine.slice(0, 2).map(einer).join(', ')}${n > 2 ? '\u00a0…' : ''})`;
}

/** Die Woche dieses Tages im Einsatzplan, der Tag markiert. */
export function planAdresse(tag: string): string {
  return `/assignments/woche?woche=${kwSchluessel(tag)}&tag=${tag}`;
}
