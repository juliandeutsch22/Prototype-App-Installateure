import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DAUER, EASE } from '@/lib/bewegung';

/*
  EINE UHR FÜR STIL UND CODE (25.12.2026). Dieselbe Bewegung läuft teils aus
  dem Stil (`--motion-*`), teils aus dem Code (`DAUER`): die Unterlinie fährt
  im Code, die Kante des Reiters blendet im Stil nach. Laufen die Stufen
  auseinander, sieht man den Bruch; bisher hielt sie nur ein Kommentar gleich.

  Gegenprobe: mit den Stufen bis 25.12.2026 (160 ms, cubic-bezier(.22, 1, .36, 1))
  sind die Prüfungen zur Weichheit rot.
*/
const FEIN = readFileSync('src/styles/lot-feinschliff.css', 'utf8');
const stufe = (name: string) => Number(new RegExp(`--motion-${name}: (\\d+)ms;`).exec(FEIN)?.[1]);

/** Wie weit eine Kurve nach dem Zeitanteil `x` ist. */
function weg(kurve: string, x: number): number {
  const [x1, y1, x2, y2] = kurve.match(/-?[\d.]+/g)!.map(Number);
  const b = (t: number, p: number, q: number) => 3 * (1 - t) ** 2 * t * p + 3 * (1 - t) * t * t * q + t ** 3;
  let [a, z] = [0, 1];
  for (let i = 0; i < 40; i++) { const t = (a + z) / 2; if (b(t, x1, x2) < x) a = t; else z = t; }
  return b(a, y1, y2);
}

describe('Die Stufen der Bewegung', () => {
  it('sind im Stil und im Code dieselben', () => {
    expect({
      druck: stufe('press'), zustand: stufe('state'), bestaetigt: stufe('bestaetigt'),
      fenster: stufe('overlay'), weg: stufe('exit'), meldung: stufe('meldung'),
    }).toEqual(DAUER);
    expect(stufe('route')).toBe(DAUER.zustand);
    expect(FEIN).toContain(`--ease-response: ${EASE};`);
  });

  it('die Speicherleiste ist erst nach ihrem ganzen Weg verborgen (B4)', () => {
    expect(readFileSync('src/styles/lot-bewegung.css', 'utf8')).toContain(`visibility 0s linear ${(1200 + DAUER.fenster) / 1000}s;`);
  });

  it('auch mit 30 Bildern je Sekunde (Stromsparmodus) ist kein Schritt ein Sprung: höchstens 40 % des Wegs je Bild', () => {
    for (const dauer of [DAUER.zustand, DAUER.bestaetigt, DAUER.fenster, DAUER.meldung]) {
      const bilder = Array.from({ length: Math.ceil(dauer / (1000 / 30)) + 1 }, (_, i) => weg(EASE, Math.min(1, (i * 1000) / 30 / dauer)));
      const schritte = bilder.slice(1).map((b, i) => b - bilder[i]);
      expect(Math.max(...schritte)).toBeLessThan(0.4);
      // Und sie schwingt nicht über: jeder Schritt führt zum Ziel hin.
      expect(Math.min(...schritte)).toBeGreaterThanOrEqual(0);
    }
  });

  it('schnell genug, um nie im Weg zu stehen: nichts dauert länger als 350 ms', () => {
    expect(Math.max(...Object.values(DAUER))).toBeLessThanOrEqual(350);
  });
});

describe('Der Druckpunkt', () => {
  const DRUCK = readFileSync('src/styles/lot-druckpunkt.css', 'utf8');
  it('gilt für jeden Knopf und Link, auch für künftige — so schwach, dass ein Baustein seine eigene Antwort geben kann', () => {
    expect(DRUCK).toMatch(/@layer base \{[\s\S]*:where\(button, summary, a\[href\], \[role=button\], \[role=option\]\):active:where\([^{]*\{ opacity: 0\.6;/);
    expect(readFileSync('src/index.css', 'utf8')).toContain("@import './styles/lot-druckpunkt.css';");
  });
  it('Reiter und Segment werden nie kleiner: der Strich misst sie im Augenblick des Tipps', () => {
    for (const m of DRUCK.matchAll(/([^{}]+)\{[^}]*scale: 0[^}]*\}/g)) expect(m[1]).not.toMatch(/segment|reiter|tagwahl|role=tab/);
  });
  it('mit reduzierter Bewegung antwortet nur die Deckkraft', () => {
    expect(DRUCK).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^}]*scale: none !important;/);
  });
});
