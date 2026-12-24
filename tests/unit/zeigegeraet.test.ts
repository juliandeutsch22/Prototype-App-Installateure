import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import postcss, { type AtRule, type Rule } from 'postcss';
// @ts-expect-error — reines ESM-Skript ohne Typen
import zeigegeraet, { ABFRAGE } from '../../postcss.zeigegeraet.js';

/*
  `:hover` NUR FÜR ZEIGEGERÄTE (Paket 9, D1-I5). Am Telefon bleibt `:hover`
  nach dem Tipp an der Zeile stehen. Die Abfrage setzt der Bau
  (`postcss.zeigegeraet.js`), nicht der Stil — geprüft wird deshalb, was
  herauskommt.

  Gegenprobe: ohne den Baustein stehen rund 90 Regeln ungeschützt da (letzter
  Fall), und `(hover: hover)` statt `any-hover` nähme dem Tablet mit Maus das
  Petrol beim Darüberfahren (E96).
*/
const bauen = (css: string) => postcss([zeigegeraet()]).process(css, { from: undefined }).root;
const inAbfrage = (r: Rule) => {
  for (let e = r.parent as AtRule | undefined; e; e = e.parent as AtRule | undefined) if (e.type === 'atrule' && e.name === 'media' && /hover/.test(e.params)) return true;
  return false;
};
const ungeschuetzt = (wurzel: postcss.Root) => {
  const raus: string[] = [];
  wurzel.walkRules(/:hover/, (r) => { if (!inAbfrage(r)) raus.push(r.selector); });
  return raus;
};
const STILE = ['src/index.css', ...readdirSync('src/styles').filter((d) => d.endsWith('.css')).map((d) => `src/styles/${d}`)];

describe('`:hover` gilt nur, wo man darüberfahren kann', () => {
  it('jede Regel im Stil steht nach dem Bau in der Abfrage — an derselben Stelle', () => {
    for (const datei of STILE) expect(ungeschuetzt(bauen(readFileSync(datei, 'utf8'))), datei).toEqual([]);
  });

  it('der Bau verwendet den Baustein, als letzten Schritt', () => {
    const konfig = readFileSync('postcss.config.js', 'utf8');
    expect(konfig).toMatch(/plugins: \[tailwindcss\(\), autoprefixer\(\), zeigegeraet\(\)\]/);
  });

  it('ein Tablet mit Maus zählt als Zeigegerät (E96): `any-hover`, nicht `hover`', () => {
    expect(ABFRAGE).toBe('(any-hover: hover)');
  });

  it('die Reihenfolge der Regeln bleibt', () => {
    expect(bauen('.a:hover { color: red } .a { color: blue }').toString()).toMatch(/@media[^{]*\{\s*\.a:hover[\s\S]*\}[\s\S]*\.a \{ color: blue \}$/);
  });

  it('bleibt gleich: Tastatur und Fokus gelten an jedem Gerät', () => {
    const frei: string[] = [];
    bauen('.z:is(:hover, :focus-visible) .p { a: b } .h:hover, .h:focus { a: b } .i:has(.x:is(:hover, :focus-within, [data-offen])) { z: 1 }')
      .walkRules((r) => { if (!inAbfrage(r)) frei.push(r.selector); });
    expect(frei).toEqual(['.z:is(:focus-visible) .p', '.h:focus', '.i:has(.x:is(:focus-within, [data-offen]))']);
  });

  it('bleibt gleich: was Tailwind schon schützt, wird nicht doppelt verpackt', () => {
    const css = '@media (hover: hover) and (pointer: fine) { .hover\\:a:hover { a: b } }';
    expect(bauen(css).toString()).toBe(css);
  });

  it('Gegenprobe: ohne den Baustein stehen die Regeln ungeschützt da', () => {
    const alle = STILE.flatMap((d) => ungeschuetzt(postcss.parse(readFileSync(d, 'utf8'))));
    expect(alle.length).toBeGreaterThan(80);
  });
});

describe('Rückmeldung beim Antippen (D1-I4)', () => {
  const FEIN = readFileSync('src/styles/lot-feinschliff.css', 'utf8');
  const regel = /:is\(([^)]*)\):active:where\(:not\(([^)]*)\)\),\s*a\.akten-baustellenzeile:active \{ background: ([^;]+); \}/.exec(FEIN)!;

  it('jede ganz antippbare Zeile gibt nach — in der Fläche des Zeigens, nicht der Auswahl (E92)', () => {
    expect(regel).not.toBeNull();
    for (const k of ['.zeile-ganz', '.mehr-laden', '.start-weiter', '.mehr-punkt', '.akten-belegzeile', '.postfach-zeile', '.ue-zeile', '.arbeitszeile-schritt']) expect(regel[1]).toContain(k);
    expect(regel[3]).toBe('var(--hover-flaeche)');
  });

  it('bleibt gleich: was ausgewählt ist, behält beim Drücken seine Fläche; nichts bewegt sich dauernd', () => {
    for (const k of ["[aria-current='true']", "[aria-pressed='true']", '[data-aktiv]', '[data-gezaehlt]', ':disabled']) expect(regel[2]).toContain(k);
    expect(FEIN).not.toMatch(/:active[^{]*\{[^}]*(infinite|scale\()/);
  });
});
