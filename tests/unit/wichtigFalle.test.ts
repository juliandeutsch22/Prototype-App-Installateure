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

/** Die ganzen Stile der App, wie der Bau sie erzeugt. */
const ganzeStile = async (blocklist: string[]) => {
  const css = ['src/index.css', ...readdirSync('src/styles').filter((d) => d.endsWith('.css')).map((d) => `src/styles/${d}`)]
    .map((d) => readFileSync(d, 'utf8').replace(/@import [^;]+;/g, '')).join('\n');
  return (await postcss([tailwind({ ...konfig, blocklist } as never)]).process(css, { from: undefined })).css;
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

  it('gesperrt ist jede Klasse aus unseren Stilen, nicht aber die von Tailwind', async () => {
    const sperre = new Set(konfig.blocklist ?? []);
    for (const k of ['zeile', 'inhalt', 'link', 'schalter', 'huelle', 'arbeitstag']) expect(sperre.has(`!${k}`), k).toBe(true);
    const css = postcss.parse(await ganzeStile([...sperre]));
    const eigene: string[] = [];
    css.walkRules((r) => { for (const t of r.selector.matchAll(/\\!([a-z][\w-]*)/g)) if (sperre.has(`!${t[1]}`)) eigene.push(t[1]); });
    expect(eigene).toEqual([]);
    // Bleibt gleich: was im Quelltext mit Absicht wichtig ist, gibt es weiter.
    const r = await postcss([tailwind({ ...konfig, content: [{ raw: "className='!p-0 !hidden'" }] } as never)]).process('@tailwind utilities;', { from: undefined });
    expect(r.css).toMatch(/\.\\!p-0/);
    expect(r.css).toMatch(/\.\\!hidden/);
  }, 60_000);

  it('Gegenprobe: ohne die Sperre entstehen sie wirklich', async () => {
    expect(await ganzeStile([])).toMatch(/\.\\!(zeile|inhalt|link)\b/);
  }, 60_000);

  it('niemand setzt eine eigene Klasse mit Ausrufezeichen — sie fehlte dann', () => {
    const sperre = new Set(konfig.blocklist ?? []);
    const quellen = (readdirSync('src', { recursive: true }) as string[]).filter((d) => /\.tsx?$/.test(d));
    const gesetzt = quellen.flatMap((d) => [...readFileSync(`src/${d}`, 'utf8').matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)]
      .flatMap((t) => (t[1] ?? t[2].replace(/\$\{[^}]*\}/g, ' ')).split(/\s+/)).filter((k) => sperre.has(k)).map((k) => `${d}: ${k}`));
    expect(gesetzt).toEqual([]);
  });
});
