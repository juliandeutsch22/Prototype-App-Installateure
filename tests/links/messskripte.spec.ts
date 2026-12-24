/**
 * Die Tastflächen-Messung der Vorschau misst, was ein Finger trifft
 * (Durchsicht 23.11.2026, Paket 8 Schritt 3, Bericht 8).
 *
 * Die Vermessung meldete zwei Stellen unter 44 px, die keine sind: das
 * Suchfeld der Nachrichten (42 px, aber das umgebende `label` nimmt den Tipp:
 * wirksam 358 × 44) und die Person im Vergleich der Mitarbeiterübersicht
 * (32 px, aber die Zeile trägt `onClick`). Eine Messung, die so meldet, taugt
 * nicht als Vorlage für einen Wächter. `tools/vorschau/messungen.mjs` zählt
 * beides mit und prüft jeden Punkt mit `elementFromPoint` nach.
 */
import { test, expect } from '@playwright/test';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { tastflaechenMessen } from '../../tools/vorschau/messungen.mjs';

type Meldung = { el: string; wb: number; wh: number; durch: string[]; ausnahme: string | null };

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const ruhig = async (page: import('@playwright/test').Page) => {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
};

for (const [pfad, waehler, durch] of [
  ['/nachrichten', '.listenleiste-suche input', 'label'],
  ['/accounting', 'button.ue-person', 'zeile'],
] as const) {
  test(`Tastfläche: ${waehler} auf ${pfad} gilt als gedeckt (${durch})`, async ({ page }) => {
    await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Administrator`, { waitUntil: 'networkidle' });
    await expect(page.locator(waehler).first()).toBeVisible();
    await ruhig(page);

    const mit: Meldung[] = await page.evaluate(tastflaechenMessen, { nur: waehler });
    expect(mit).toEqual([]);

    // Gegenprobe: ohne die beiden Berichtigungen meldete die Messung die Stelle — wie die Vermessung.
    const ohne: Meldung[] = await page.evaluate(tastflaechenMessen, { nur: waehler, labelZaehlt: false, zeileZaehlt: false });
    expect(ohne.length).toBeGreaterThan(0);
    expect(Math.min(...ohne.map((m) => m.wh))).toBeLessThan(44);
  });
}

test('Gegenprobe: ein zu kleiner Knopf wird gemeldet, ein weggeschnittener nicht', async ({ page }) => {
  await page.goto('./?pfad=%2Fnachrichten&rolle=Administrator', { waitUntil: 'networkidle' });
  await ruhig(page);
  await page.evaluate(() => {
    const main = document.querySelector('main')!;
    const klein = document.createElement('button');
    klein.className = 'probe-klein';
    klein.textContent = 'x';
    klein.style.cssText = 'display:block;width:30px;height:20px;padding:0;margin:8px';
    main.prepend(klein);
    // Wie geparkte Wischaktionen: rechts außerhalb einer Zeile, die abschneidet.
    const huelle = document.createElement('div');
    huelle.style.cssText = 'position:relative;overflow:hidden;width:200px;height:60px';
    const weg = document.createElement('button');
    weg.className = 'probe-weg';
    weg.textContent = 'weg';
    weg.style.cssText = 'position:absolute;left:240px;top:10px;width:30px;height:20px';
    huelle.append(weg);
    main.prepend(huelle);
  });
  const klein: Meldung[] = await page.evaluate(tastflaechenMessen, { nur: '.probe-klein' });
  expect(klein).toEqual([expect.objectContaining({ wb: expect.any(Number), wh: expect.any(Number) })]);
  expect(klein[0].wh).toBeLessThan(44);
  expect(await page.evaluate(tastflaechenMessen, { nur: '.probe-weg' })).toEqual([]);
});
