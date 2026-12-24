import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Kommentare durch Leerzeichen ersetzt — Zeilennummern bleiben. Für Wächter, die Quelltext lesen. */
export const ohneKommentare = (t: string) => t
  .replace(/\/\*[\s\S]*?\*\//g, (k) => k.replace(/[^\n]/g, ' '))
  .replace(/(^|[\s;{}(,])\/\/[^\n]*/g, (k, vor: string) => vor + ' '.repeat(k.length - vor.length));

/** Jede `.tsx` unter `src/`, ohne Kommentare. */
export function quelldateien(): { pfad: string; text: string }[] {
  const aus: { pfad: string; text: string }[] = [];
  const gehe = (ordner: string) => {
    for (const e of readdirSync(ordner, { withFileTypes: true })) {
      const p = join(ordner, e.name);
      if (e.isDirectory()) gehe(p);
      else if (e.name.endsWith('.tsx')) aus.push({ pfad: p, text: ohneKommentare(readFileSync(p, 'utf8')) });
    }
  };
  gehe('src');
  return aus.sort((a, b) => a.pfad.localeCompare(b.pfad));
}
