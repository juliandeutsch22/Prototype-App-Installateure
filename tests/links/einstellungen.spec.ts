import { test, expect } from '@playwright/test';

/*
  Paket 20 (25.12.2026): Einstellungen, Anmeldung und Rechtsseiten, wie der
  Browser sie zeichnet — was erst mit Breite und Schrift entscheidbar ist.
*/
const A = 'Administrator';
const pfad = (route: string, rolle: string, zusatz = '') => `./?pfad=${encodeURIComponent(route)}&rolle=${encodeURIComponent(rolle)}${zusatz}`;

/*
  Die Liste neben dem Inhalt (D4-I2): ab 1.200 px jede erlaubte Seite einen
  Klick weit, darunter die Reiter der eigenen Gruppe. Gegenprobe: davor stand
  auch am Schreibtisch die Reiterzeile, „Nachrichten“ war von „Firmendaten“
  aus nicht da.
*/
test('Einstellungen: am Schreibtisch die Liste nach Gruppen, darunter die Reiter — nie beides, kein Überlauf', async ({ page }) => {
  for (const breite of [390, 834, 1199, 1200, 1440]) {
    await page.setViewportSize({ width: breite, height: 900 });
    await page.goto(pfad('/settings/firma', A));
    await expect(page.getByRole('heading', { level: 1, name: 'Firmendaten' })).toBeVisible({ timeout: 30_000 });
    const breit = breite >= 1200;
    await expect(page.locator('.bereich-liste')).toHaveCount(breit ? 1 : 0);
    await expect(page.locator('main').getByRole('link', { name: 'Nachrichten', exact: true })).toHaveCount(breit ? 1 : 0);
    await expect(page.locator('main').getByRole('link', { name: 'Personal', exact: true })).toHaveCount(1);
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth), `${breite} px`).toBeLessThanOrEqual(0);
  }
});

/*
  D4-B14: Name und Schalter stehen so nah beieinander wie ein Feld und seine
  Beschriftung. Gegenprobe: in den Zeitkorrekturen und Zeitfeldern lag der
  Schalter am Rand des Blatts, über 1.000 px vom Namen entfernt. Die Module
  sind Zeilen einer Liste (`.schalter-allein`), dort steht er am Zeilenende.
*/
test('Schalterzeilen sind höchstens so breit wie ein Formular', async ({ page }) => {
  let gezaehlt = 0;
  for (const seite of ['personal', 'zeitfelder', 'fahrzeuge', 'saetze', 'rechnung', 'nummern', 'konten', 'meldungen', 'sicherung', 'nachrichten', 'papierkorb', 'firma']) {
    await page.goto(pfad(`/settings/${seite}`, A), { waitUntil: 'networkidle' });
    await expect(page.locator('main h1')).toBeVisible({ timeout: 30_000 });
    const breiten = await page.locator('main .schalter-zeile:not(.schalter-allein)').evaluateAll((es) => es.map((e) => Math.round(e.getBoundingClientRect().width)));
    gezaehlt += breiten.length;
    expect(breiten.filter((b) => b > 560), seite).toEqual([]);
  }
  expect(gezaehlt).toBeGreaterThan(15);
});

/* V-10: die Blatttitel der Rechtsseiten tragen dieselbe Größe wie jedes Blatt der App. */
test('Datenschutz und Impressum: Blatttitel in der Größe der App', async ({ page }) => {
  const groessen = async (was: string) => {
    await expect(page.locator(was).first()).toBeVisible({ timeout: 30_000 });
    return page.locator(was).evaluateAll((es) => [...new Set(es.map((e) => getComputedStyle(e).fontSize))]);
  };
  await page.goto(pfad('/settings/nummern', A), { waitUntil: 'networkidle' });
  const app = await groessen('main .karte h2');
  expect(app).toHaveLength(1);
  for (const seite of ['/datenschutz', '/impressum']) {
    await page.goto(pfad(seite, A), { waitUntil: 'networkidle' });
    expect(await groessen('.titel-karte'), seite).toEqual(app);
  }
});

/*
  Neben der Liste der Einstellungen (D4-I2) ist das Blatt „Darstellung“ halb so
  breit. Gegenprobe: am Stand davor bei 1.200 px, mit der Liste bei 1.440 px stand
  „Einstellun-g dieses Geräts“ — kein Überlauf, deshalb merkte es kein Lauf.
*/
for (const breite of [390, 834, 1200, 1440, 1920]) {
  test(`Mein Konto: Hell, Dunkel und System brechen kein Wort bei ${breite} px`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: 900 });
    await page.goto(pfad('/settings/meldungen', A));
    const saetze = page.locator('main .wahl-zusatz');
    await expect(saetze).toHaveCount(3, { timeout: 30_000 });
    const zuEng = await saetze.evaluateAll((es) => (es as HTMLElement[]).filter((e) => {
      const platz = e.getBoundingClientRect().width;
      e.style.cssText = 'display:block;width:min-content;overflow-wrap:normal;word-break:normal;hyphens:none';
      const braucht = e.getBoundingClientRect().width;
      e.style.cssText = '';
      return braucht > platz + 0.5;
    }).map((e) => e.textContent));
    expect(zuEng).toEqual([]);
  });
}
