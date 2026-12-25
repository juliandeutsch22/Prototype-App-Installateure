/**
 * Nichts läuft aus seinem Behälter, auf jeder Seite und jeder Breite
 * (Plan der Durchsicht, Abschnitt 4.10; Paket 28).
 *
 * Die Messung gab es als Skript, das niemand rief: Zwischen zwei Läufen waren
 * 36 Ansichten mit Meldungen dazugekommen, darunter eine echte — in der
 * Baustellenakte am Tablet stieß die Belegnummer an den Stand daneben.
 * Routen, Breiten und die Liste des Gewollten stehen in `ueberlauf.mjs`.
 */
import { test, expect } from '@playwright/test';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { aufklappen, BREITEN, echteBefunde, ROUTEN, ueberlaufMessen } from '../../tools/vorschau/ueberlauf.mjs';

type Befund = { art: string; px: number; el: string };
type Messung = { raus: Befund[]; seitenUeberlauf: boolean };

const adresse = (pfad: string, rolle: string) => `./?pfad=${encodeURIComponent(pfad)}&rolle=${rolle}`;

for (const [pfad, rolle] of ROUTEN as [string, string][]) {
  test(`nichts läuft über: ${pfad} als ${rolle}`, async ({ page }) => {
    const fehler: string[] = [];
    page.on('pageerror', (e) => fehler.push(String(e)));
    // Eine feste Uhr: sonst entschiede die Tageszeit des Laufs, wo das Lot steht und welche Frist abgelaufen ist.
    await page.clock.setFixedTime(new Date('2026-11-11T10:00:00+01:00'));
    for (const [name, breite] of BREITEN as [string, number][]) {
      await page.setViewportSize({ width: breite, height: 1000 });
      // Je Breite neu geladen: Was die Seite beim ersten Bild aus der Breite ableitet, soll dazu passen.
      await page.goto(adresse(pfad, rolle), { waitUntil: 'networkidle' });
      await expect(page.locator('main')).toBeVisible();
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      await aufklappen(page);
      const m: Messung = await page.evaluate(ueberlaufMessen);
      expect(echteBefunde(m.raus).map((b: Befund) => `${b.art} +${b.px} px: ${b.el}`), `${name}, ${breite} px`).toEqual([]);
      expect(m.seitenUeberlauf, `${name}: die Seite rollt waagrecht`).toBe(false);
    }
    expect(fehler).toEqual([]);
  });
}

test('Gegenprobe: ein zu breiter Text wird gemeldet, ein gewollt gekürzter nicht', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.goto(adresse('/customers', 'Administrator'), { waitUntil: 'networkidle' });
  await expect(page.locator('main')).toBeVisible();
  await page.evaluate(() => {
    const zeile = (klasse: string, stil: string) => {
      const d = document.createElement('span');
      d.className = klasse;
      d.textContent = 'Wohnungseigentümergemeinschaft Hauptstraße 112–118';
      d.style.cssText = `display:block;width:80px;white-space:nowrap;${stil}`;
      document.querySelector('main')!.prepend(d);
    };
    zeile('probe-breit', '');
    zeile('truncate', 'overflow:hidden;text-overflow:ellipsis');
  });
  const m: Messung = await page.evaluate(ueberlaufMessen);
  const gemeldet = echteBefunde(m.raus).map((b: Befund) => b.el);
  expect(gemeldet.some((e: string) => e.startsWith('span.probe-breit'))).toBe(true);
  expect(gemeldet.some((e: string) => e.startsWith('span.truncate'))).toBe(false);
});
