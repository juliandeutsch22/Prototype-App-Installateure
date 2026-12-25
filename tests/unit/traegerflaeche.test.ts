import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { kontrast, AA_NORMAL } from '@/lib/kontrast';

/**
 * DIE FLÄCHE DER NAVIGATION — Seitenleiste am Tablet und Schreibtisch.
 *
 * Seit E103 (25.12.2026) ist sie im hellen Satz hell (`--navi`), eine Spur
 * dunkler als der Grund; im dunklen Satz bleibt sie dunkel.
 *
 * WARUM DAS EINE PRÜFUNG BRAUCHT UND KEIN KOMMENTAR. Auf dieser Fläche steht
 * die gesamte Navigation. Verschiebt jemand den Ton der Leiste oder ihrer
 * Schrift, verliert jeder Eintrag zugleich Lesbarkeit — auffallen würde es
 * nicht am Schreibtisch, sondern draußen bei Sonne.
 */

/** Der Wert, wie er wirklich in den Tokens steht — nicht abgeschrieben. */
function token(name: string): string {
  const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
  const treffer = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})\\s*;`));
  if (!treffer) throw new Error(`${name} steht nicht mehr in src/index.css`);
  return treffer[1];
}

describe('Die Fläche der Navigation', () => {
  it('trägt ihre Schrift über AA, der gewählte Eintrag weit darüber', () => {
    const flaeche = token('--navi');
    for (const text of ['--navi-text', '--navi-gruppe']) expect(kontrast(flaeche, token(text))!, text).toBeGreaterThanOrEqual(AA_NORMAL);
    // AAA für Fließtext ist 7:1. Der gewählte Eintrag steht auf der tieferen Fläche.
    expect(kontrast(token('--navi-tief'), token('--navi-stark'))!).toBeGreaterThanOrEqual(7);
    // Gegenprobe: mit der alten hellen Schrift auf der hellen Leiste stünde nichts Lesbares da.
    expect(kontrast(flaeche, '#c6dce0')!).toBeLessThan(AA_NORMAL);
  });

  it('hebt sich vom Grund ab, ohne ihn zu beschweren', () => {
    expect(token('--navi')).not.toBe(token('--bg'));
    expect(kontrast(token('--navi'), token('--bg'))!).toBeLessThan(1.2);
  });

  it('der Statusbalken des Telefons trägt den Grund', () => {
    /*
      Sie stehen aneinander: der Balken oben, direkt darunter die Kopfleiste.
      Zwei Werte, die dasselbe meinen, laufen beim ersten Nachbessern
      auseinander — und dann sitzt ein dunkler Riegel über einer helleren
      Leiste. Genau das war vor der flachen Fläche der Fall.
    */
    /*
      V10 (13.11.2026): am Telefon liegt unter dem Balken der Grund mit
      der hellen Kopfinsel darauf — der Balken trägt das Papier (`--bg`), nicht
      mehr die dunkle Navigation. `darstellung.ts` setzt ihn je Satz neu.
    */
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const balken = html.match(/name="theme-color" content="(#[0-9a-fA-F]{6})"/);
    expect(balken?.[1]?.toLowerCase()).toBe(token('--bg').toLowerCase());
    expect(readFileSync(resolve(process.cwd(), 'src/lib/darstellung.ts'), 'utf8')).toContain(`hell: '${token('--bg').toLowerCase()}'`);
  });

  it('steht auch im Manifest, damit die Startbildschirm-App nicht abweicht', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf8'),
    ) as { theme_color: string };
    expect(manifest.theme_color.toLowerCase()).toBe(token('--bg').toLowerCase());
  });
});
