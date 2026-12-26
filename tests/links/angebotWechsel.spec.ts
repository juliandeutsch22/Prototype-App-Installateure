import { test, expect, type Page } from '@playwright/test';

/**
 * EIN ANGEBOTSFORMULAR, VIELE WEGE HINEIN (Paket 18, Gegenlesung F1, F2, L1).
 * Das Formular steht auf der Seite, nicht in einem Fenster: „Suchen oder
 * springen“ und die Liste sind erreichbar, während es offen ist. Der Wechsel
 * darf weder ein gespeichertes Angebot mit fremdem Inhalt füllen noch einen
 * angefangenen Eintrag verlieren. Was jsdom nicht sieht: ob nach der
 * Rückfrage das neue Formular bedienbar im Bild steht.
 *
 * Gegenprobe (gesehen, Stand 5d8c4a6): sechs rot, je Breite die Suche, das
 * angefangene Angebot und der Kunde aus der Liste (F2). „Neues Angebot aus
 * der Kundenakte, gleich wieder zurück“ bleibt gleich: beide Male grün.
 */
const BREITEN = [390, 1440];
const oeffnen = async (page: Page, pfad: string, breite: number) => {
  await page.setViewportSize({ width: breite, height: 900 });
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Administrator`, { waitUntil: 'networkidle' });
};
const springe = async (page: Page, wort: string) => {
  await page.keyboard.press('Control+k');
  const feld = page.getByRole('dialog').getByRole('combobox').or(page.getByRole('dialog').getByRole('searchbox')).first();
  await feld.fill(wort);
  await page.getByRole('option', { name: new RegExp(`^${wort}`) }).first().click();
};
const bezeichnung = (page: Page) => page.getByLabel('Bezeichnung', { exact: true }).first();
const neues = (page: Page) => page.locator('.seitenkopf .daumen button').click();
const bearbeiten = (page: Page, nummer: string) => page.getByRole('button', { name: `Angebot ${nummer} bearbeiten` }).click();

for (const breite of BREITEN) {
  test(`bei ${breite} px: aus „Angebot bearbeiten“ über die Suche ins neue Angebot`, async ({ page }) => {
    await oeffnen(page, '/quotes', breite);
    await bearbeiten(page, 'A-2026-0089');
    const titel = page.getByRole('heading', { name: /A-2026-0089 bearbeiten/ });
    await expect(titel).toBeVisible();
    await bezeichnung(page).fill('Geänderte Bezeichnung');
    await springe(page, 'Neues Angebot');
    const frage = page.getByRole('dialog', { name: 'Ungespeicherte Änderungen verwerfen?' });
    await expect(frage).toBeVisible();
    await frage.getByRole('button', { name: 'Abbrechen' }).click();
    // Solange sie hinausfährt, öffnet Strg+K nichts darüber.
    await expect(frage).toBeHidden();
    await expect(titel).toBeVisible();
    await expect(bezeichnung(page)).toHaveValue('Geänderte Bezeichnung');

    await springe(page, 'Neues Angebot');
    await frage.getByRole('button', { name: 'Verwerfen' }).click();
    await expect(frage).toBeHidden();
    await expect(titel).toBeHidden();
    await expect(bezeichnung(page)).toHaveValue('');
    await expect(page.getByLabel(/^Kunde/).first()).toBeInViewport();
  });

  test(`bei ${breite} px: ein angefangenes Angebot überlebt „Bearbeiten“ eines anderen`, async ({ page }) => {
    await oeffnen(page, '/quotes', breite);
    await neues(page);
    await bezeichnung(page).fill('Bad im Dachgeschoss');
    await bearbeiten(page, 'A-2026-0089');
    await expect(page.getByRole('heading', { name: /A-2026-0089 bearbeiten/ })).toBeVisible();
    await expect(bezeichnung(page)).not.toHaveValue('Bad im Dachgeschoss');
    await page.getByRole('button', { name: 'Abbrechen' }).locator('visible=true').first().click();
    await neues(page);
    await expect(page.getByText('Entwurf von vorhin')).toBeVisible();
    await expect(bezeichnung(page)).toHaveValue('Bad im Dachgeschoss');
    await expect(page.getByLabel(/^Kunde/).first()).toBeInViewport();
  });

  test(`bei ${breite} px: „Neues Angebot“ aus der Kundenakte, gleich wieder zurück, hinterlässt nichts`, async ({ page }) => {
    await oeffnen(page, '/customers/k1', breite);
    const weg = async () => {
      await page.getByRole('button', { name: /^Weitere Aktionen/ }).locator('visible=true').first().click();
      await page.getByRole('menuitem', { name: /Angebot/ }).click();
      await expect(page.getByRole('heading', { name: 'Neues Angebot' })).toBeVisible();
    };
    await weg();
    await page.getByRole('button', { name: 'Abbrechen' }).locator('visible=true').first().click();
    await expect(page.getByRole('heading', { name: 'Neues Angebot' })).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: /Wohnungseigentümergemeinschaft/ })).toBeVisible();
    await weg();
    await expect(page.getByText('Entwurf von vorhin')).toHaveCount(0);
  });

  test(`bei ${breite} px: nach dem Speichern eines Kunden aus der Liste fragt nichts mehr`, async ({ page }) => {
    await oeffnen(page, '/customers', breite);
    await page.locator('main .zeile button[aria-haspopup="menu"]').first().click();
    await page.getByRole('menuitem', { name: 'Bearbeiten', exact: true }).click();
    const fenster = page.getByRole('dialog', { name: 'Kunde bearbeiten' });
    await fenster.getByLabel(/^Telefon/).first().fill('+43 1 234567');
    await fenster.getByRole('button', { name: 'Speichern' }).click();
    await expect(fenster).toBeHidden();
    await page.locator('main a[href*="/customers/"]').locator('visible=true').first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Kunden' })).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}
