import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig';

const konfig = loadConfig(resolve('tailwind.config.js'));

/**
 * DIE FALLE MIT DEM AUSRUFEZEICHEN (Paket 17). Tailwind liest `!eintrag` in
 * einem Quelltext (`!eintrag && …`) als seine Schreibweise für „wichtig“ und
 * baut die Klasse `.eintrag` ein zweites Mal, mit `!important` an jeder
 * Angabe. Hängt die Klasse in einer Liste (`:is(.eintrag, .zelle-frei)`),
 * gilt die wichtige Fassung für alle darin — so malte eine Verneinung in
 * JavaScript die Kacheln der Planung um. `blocklist` nimmt sie heraus.
 */
const bauen = async (blocklist: string[]) => {
  const css = '@layer components { .eintrag { color: red; } :is(.eintrag, .zelle-frei):hover { color: blue; } }\n@tailwind components;';
  const r = await postcss([tailwind({ ...konfig, blocklist, content: [{ raw: "if (!eintrag) return; className='eintrag zelle-frei'" }] } as never)]).process(css, { from: undefined });
  return r.css;
};

describe('`!eintrag` im Quelltext baut keine wichtige Klasse', () => {
  it('mit der Sperre der App nicht — ohne sie schon (Gegenprobe)', async () => {
    const sperre = konfig.blocklist ?? [];
    expect(sperre).toContain('!eintrag');
    expect(await bauen(sperre)).not.toContain('!important');
    expect(await bauen([])).toContain('!important');
    // Bleibt gleich: die Klasse selbst ist da.
    expect(await bauen(sperre)).toContain('.eintrag');
  });

  it('der Anlass steht noch im Quelltext — sonst kann die Sperre weg', () => {
    const quellen = (readdirSync('src', { recursive: true }) as string[]).filter((d) => /\.tsx?$/.test(d));
    expect(quellen.some((d) => /!eintrag\b/.test(readFileSync(`src/${d}`, 'utf8')))).toBe(true);
    expect(readFileSync('src/styles/lot-planung.css', 'utf8')).toMatch(/:is\(\.eintrag\b/);
  });
});
