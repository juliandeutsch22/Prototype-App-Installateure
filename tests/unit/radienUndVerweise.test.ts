import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { quelldateien, ohneKommentare } from './quelltext';

/*
  RADIEN NUR AUS TOKENS (Paket 9, Schritte 7 und 9; V-B7). Neben den Rollen
  8/12/16/24 standen 2, 3, 4, 5 und 6 px an 35 Stellen. Jetzt gibt es zwei
  benannte kleine Werte: `--radius-zeichen` (4 px) und `--radius-strich`
  (2 px, Tagesstriche der Mitarbeiterübersicht).

  Gegenprobe: am Stand davor meldet die Prüfung 33 Regeln in vier Dateien und
  zwei Klassen in `MonthCalendar.tsx`.
*/
const STILE = ['src/index.css', ...readdirSync('src/styles').filter((d) => d.endsWith('.css')).map((d) => `src/styles/${d}`)];
const css = (d: string) => ohneKommentare(readFileSync(d, 'utf8'));

/** Gewollt fest — je mit Grund. */
const FEST: Record<string, string> = {
  '.unten-punkt-aktiv::before': '18 px: Rundung der Fußinsel (24) nach innen versetzt um 6 px (`v10Stil.test.ts`)',
  '.unten-gleiter::before': '18 px: gleitet unter derselben Fläche',
};
const ERLAUBT = /^(var\(--radius(-[a-z]+)?\)|0|50%|999px|inherit)$/;

function feste(quellen: { datei: string; text: string }[]) {
  const aus: string[] = [];
  for (const { datei, text } of quellen) for (const r of text.matchAll(/([^{};]*)\{([^{}]*)\}/g)) for (const d of r[2].matchAll(/border(?:-[a-z]+){0,2}-radius:\s*([^;}]+)/g)) {
    const selektor = r[1].replace(/\s+/g, ' ').trim();
    if (!d[1].trim().split(/\s+/).every((w) => ERLAUBT.test(w)) && !FEST[selektor]) aus.push(`${datei}: ${selektor} → ${d[1].trim()}`);
  }
  return aus;
}

describe('Radien nach Rolle', () => {
  it('jeder Radius im Stil nimmt einen Token — feste Werte nur mit Grund', () => {
    expect(feste(STILE.map((d) => ({ datei: d, text: css(d) })))).toEqual([]);
  });

  it('keine freien Radien in Klassen (`rounded-[…]`)', () => {
    expect(quelldateien().filter((d) => /\brounded(-[a-z]+)?-\[/.test(d.text)).map((d) => d.pfad)).toEqual([]);
  });

  it('zwei kleine Werte neben den vier Rollen', () => {
    const i = css('src/index.css');
    expect(i).toMatch(/--radius-zeichen: 0\.25rem;/);
    expect(i).toMatch(/--radius-strich: 2px;/);
    expect(readFileSync('tailwind.config.js', 'utf8')).toContain("zeichen: 'var(--radius-zeichen)'");
  });

  it('bleibt gleich: der kleine Knopf hat 8 px (E-V4), der Monatsbalken 4 px (8 machten ihn zur Kapsel)', () => {
    expect(readFileSync('src/components/knopf.ts', 'utf8')).toMatch(/klein: 'min-h-\[2\.25rem\] rounded-sm /);
    expect(css('src/styles/lot-monat.css')).toMatch(/\.mo-balken-weg-gewaehlt \{[^}]*border-radius: var\(--radius-zeichen\)/);
  });

  it('Gegenprobe: ein freier Wert fällt auf, auch in einer Medienabfrage', () => {
    expect(feste([{ datei: 'x.css', text: '@media (min-width: 760px) { .neu { border-radius: 6px; } }' }])).toEqual(['x.css: .neu → 6px']);
  });
});

/*
  GEWICHT DER VERWEISE (V-B6): 500, wer weiterführt oder etwas tut, 400, was
  Kontaktdaten sind (Adresse, Telefon, E-Mail). Die Wege „Anfordern“ und
  „Nachricht“ am Einsatz stehen in der Kontaktzeile und tragen deren Gestalt
  (E72, `Einsatzaktionen.test.tsx`).
*/
describe('Gewicht der Verweise', () => {
  const i = css('src/index.css');
  it('weiterführend und Handlung 500, Kontaktdaten 400', () => {
    expect(i).toMatch(/\.link,\s*\.link-weiter,\s*\.link-hinweis,\s*\.link-hinweis-weiter \{\s*font-weight: var\(--gewicht-titel\);/);
    expect(i).toMatch(/\.link-still \{[^}]*font-weight: var\(--gewicht-titel\);/);
    expect(i).toMatch(/\.link-kontakt \{[^}]*font-weight: 400;/);
    // „und 5 weitere →“ der Startseite: weiterführend wie überall — vorher hob die Seite das Gewicht auf 400 auf.
    expect(i).toMatch(/\.start-weiter \{[^}]*font-weight: var\(--gewicht-titel\);/);
    expect(css('src/styles/lot-start.css')).not.toMatch(/\.start-weiter \{[^}]*font-weight/);
  });
  it('keine Stelle setzt das Gewicht eines Verweises selbst', () => {
    const treffer = quelldateien().flatMap((d) => [...d.text.matchAll(/className="([^"]*)"/g)].map((m) => m[1]).filter((k) => /(^|\s)link(-weiter|-still|-kontakt|-hinweis)?(\s|$)/.test(k) && /\bfont-(normal|medium|semibold|bold)\b/.test(k)).map((k) => `${d.pfad}: ${k}`));
    expect(treffer).toEqual([]);
  });
});
