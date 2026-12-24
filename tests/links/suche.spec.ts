import { test, expect, type Page } from '@playwright/test';

/**
 * EIN SUCHFELD ÜBERALL (Durchsicht 23.11.2026, Paket 9 Schritt 5: V-5, V-6,
 * V-B4, D4-B5, D2-A13). Gegenprobe: am Stand davor ist jeder Fall rot außer
 * denen, die „bleibt gleich“ heißen.
 */
const oeffnen = async (page: Page, pfad: string, breite: number, dunkel = false) => {
  await page.setViewportSize({ width: breite, height: breite < 760 ? 844 : 1000 });
  if (dunkel) await page.addInitScript(() => localStorage.setItem('senklot.darstellung', 'dunkel'));
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Administrator`, { waitUntil: 'networkidle' });
  await expect(page.locator('main input[type="search"]').first()).toBeVisible();
};
const lage = (page: Page, waehler: string) => page.locator(waehler).first().evaluate((e) => {
  const q = e.getBoundingClientRect();
  const b = (e.closest('.karte') ?? e.closest('.inhalt'))!.getBoundingClientRect();
  return { links: Math.round(q.left - b.left), rechts: Math.round(b.right - q.right), breite: Math.round(q.width), hoehe: Math.round(q.height), oben: Math.round(q.top) };
});

for (const pfad of ['/customers', '/accounting', '/nachrichten', '/settings/uebersicht']) {
  test(`${pfad}: am Handy trifft der Tipp auf die Lupe das Feld (V-5), dieselbe Gestalt überall (V-B4)`, async ({ page }) => {
    await oeffnen(page, pfad, 390);
    const rahmen = page.locator('main label:has(> input[type="search"])').first();
    await expect(rahmen).toBeVisible();
    await rahmen.locator('svg').click();
    await expect(rahmen.locator('input')).toBeFocused();
    expect(await rahmen.evaluate((r) => { const s = getComputedStyle(r); return [Math.round(r.getBoundingClientRect().height), s.borderTopWidth, s.borderTopLeftRadius]; })).toEqual([44, '1px', '12px']);
  });
}

for (const dunkel of [false, true]) {
  test(`der Platzhalter hat überall mindestens 4,5 : 1 (V-6; vorher 2,54 in der Mitarbeiterübersicht) — ${dunkel ? 'dunkel' : 'hell'}`, async ({ page }) => {
    for (const pfad of ['/accounting', '/customers', '/nachrichten']) {
      await oeffnen(page, pfad, 1440, dunkel);
      const kontrast = await page.locator('main input[type="search"]').first().evaluate((feld) => {
        const hell = (farbe: string) => { const k = farbe.match(/[\d.]+/g)!.slice(0, 3).map((x) => { const v = Number(x) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; };
        let grund = feld as Element;
        while (getComputedStyle(grund).backgroundColor === 'rgba(0, 0, 0, 0)') grund = grund.parentElement!;
        const [a, b] = [hell(getComputedStyle(feld, '::placeholder').color), hell(getComputedStyle(grund).backgroundColor)].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      });
      expect(kontrast, pfad).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test('D2-A13: am Tablet nimmt die Suche ihre ganze Zeile, wenn die Leiste umbricht (vorher 144 px Loch links)', async ({ page }) => {
  for (const pfad of ['/customers', '/quotes', '/user-mgmt']) {
    await oeffnen(page, pfad, 834);
    const reiter = await lage(page, '.listenleiste-reiter');
    const suche = await lage(page, '.listenleiste-suche');
    expect(suche.oben, pfad).toBeGreaterThan(reiter.oben + 40);
    expect([suche.links, suche.rechts], pfad).toEqual([24, 24]);
  }
});

test('bleibt gleich: am Schreibtisch Reiter links und Suche rechts in einer Zeile, 30 rem breit; ohne Reiter ebenso rechts', async ({ page }) => {
  await oeffnen(page, '/customers', 1440);
  expect(await lage(page, '.listenleiste-suche')).toMatchObject({ rechts: 24, breite: 480 });
  // Die Unterlinie der Reiter endet mit dem letzten Reiter, nicht vor der Suche.
  expect((await lage(page, '.listenleiste-reiter .segment')).breite).toBeLessThan(300);
  await oeffnen(page, '/material', 1440);
  expect(await lage(page, '.listenleiste-suche')).toMatchObject({ rechts: 24, breite: 480 });
});

test('bleibt gleich: am Handy steht die Suche über den Reitern (E26), `?suche=` kommt an (E91)', async ({ page }) => {
  await oeffnen(page, '/customers', 390);
  expect((await lage(page, '.listenleiste-suche')).oben).toBeLessThan((await lage(page, '.listenleiste-reiter')).oben);
  await oeffnen(page, '/admin-projects?suche=B-2026', 1440);
  await expect(page.locator('main input[type="search"]').first()).toHaveValue('B-2026');
});
