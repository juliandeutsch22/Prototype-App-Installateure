import { test, expect, type Page } from '@playwright/test';

/**
 * WER DAS HANDY DREHT, VERLIERT NICHTS (25.12.2026). Quer ist ein Handy so
 * breit wie ein Tablet; die Seite wechselt dann ihre Fassung. Was schon
 * eingetippt ist, muss in beide Richtungen stehen bleiben.
 *
 * Gegenprobe: am Stand davor waren 10 dieser 12 rot — in jedem Formular und im
 * Gespräch war das Feld nach dem Drehen leer oder nicht mehr da. Grün blieben
 * „ohne Eingabe“ und der Benutzer, quer begonnen.
 */
const HOCH = { width: 390, height: 844 };
const QUER = { width: 844, height: 390 };
const pfad = (route: string, rolle: string) => `./?pfad=${encodeURIComponent(route)}&rolle=${rolle}`;

const FORMULARE: { was: string; route: string; rolle: string; plus: string; feld: (p: Page) => ReturnType<Page['locator']>; vorher?: (p: Page) => Promise<unknown> }[] = [
  { was: 'Zeiterfassung', route: '/time', rolle: 'Mitarbeiter', plus: 'Neuer Eintrag', feld: (p) => p.getByLabel('Kommentar').first() },
  { was: 'Sonderurlaub', route: '/sonderurlaub', rolle: 'Mitarbeiter', plus: 'Antrag stellen', feld: (p) => p.getByLabel(/Anmerkung|Kommentar/).first() },
  { was: 'Arztbesuch', route: '/sonderurlaub', rolle: 'Mitarbeiter', plus: 'Antrag stellen', feld: (p) => p.getByLabel(/Anmerkung|Kommentar/).first(), vorher: (p) => p.getByLabel('Art', { exact: true }).selectOption('arztbesuch') },
  { was: 'Urlaub', route: '/vacations', rolle: 'Mitarbeiter', plus: 'Antrag stellen', feld: (p) => p.getByLabel(/Anmerkung/).first() },
  { was: 'Benutzer', route: '/user-mgmt', rolle: 'Administrator', plus: 'Benutzer anlegen', feld: (p) => p.getByLabel('Name', { exact: true }).first() },
];

for (const f of FORMULARE) {
  test(`${f.was}: hochkant begonnen, quer gedreht und zurück — das Blatt und der Text bleiben`, async ({ page }) => {
    await page.setViewportSize(HOCH);
    await page.goto(pfad(f.route, f.rolle));
    await page.getByRole('button', { name: f.plus }).first().click();
    await f.vorher?.(page);
    await f.feld(page).fill('halb getippt');
    await page.setViewportSize(QUER);
    await expect(f.feld(page)).toBeVisible();
    await expect(f.feld(page)).toHaveValue('halb getippt');
    // Es steht weiter genau einmal da.
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.setViewportSize(HOCH);
    await expect(f.feld(page)).toHaveValue('halb getippt');
  });

  test(`${f.was}: quer begonnen, hochkant gedreht — der Text bleibt, das Plus führt hin`, async ({ page }) => {
    await page.setViewportSize(QUER);
    await page.goto(pfad(f.route, f.rolle));
    if (f.was === 'Benutzer') await page.getByRole('button', { name: f.plus }).first().click();
    await f.vorher?.(page);
    await f.feld(page).fill('halb getippt');
    await page.setViewportSize(HOCH);
    await expect(f.feld(page)).toBeVisible();
    await expect(f.feld(page)).toHaveValue('halb getippt');
    if (f.was !== 'Benutzer') {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.getByRole('button', { name: f.plus }).first().click();
      await expect(f.feld(page)).toHaveValue('halb getippt');
      await expect(f.feld(page)).toBeInViewport();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  });
}

test('ohne Eingabe wechselt das Formular wie bisher seinen Platz', async ({ page }) => {
  await page.setViewportSize(QUER);
  await page.goto(pfad('/time', 'Mitarbeiter'));
  await expect(page.locator('#zeit-formular')).toBeVisible();
  await page.setViewportSize(HOCH);
  await expect(page.locator('#zeit-formular')).toHaveCount(0);
  await page.setViewportSize(QUER);
  await expect(page.locator('#zeit-formular')).toBeVisible();
});

test('Gespräch: die angefangene Nachricht bleibt beim Drehen', async ({ page }) => {
  await page.setViewportSize(HOCH);
  await page.goto(pfad('/nachrichten', 'Administrator'));
  await page.locator('.postfach a[href*="/nachrichten/"]').first().click();
  const feld = page.locator('#nachricht-text');
  await feld.fill('Bin in zehn Minuten');
  await page.setViewportSize(QUER);
  await expect(page.locator('.nachrichten-raster .postfach')).toBeVisible();
  await expect(feld).toHaveValue('Bin in zehn Minuten');
  await page.setViewportSize(HOCH);
  await expect(page.locator('.postfach')).toHaveCount(0);
  await expect(feld).toHaveValue('Bin in zehn Minuten');
});
