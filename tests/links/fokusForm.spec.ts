import { test, expect, type Page } from '@playwright/test';

/**
 * DIE FORM BLEIBT UNTER DEM FOKUS (V-13, Durchsicht 23.11.2026).
 *
 * `:focus-visible` setzte jedem Element 8 px Radius. Gemessen in der
 * Gegenprüfung: 158 Knöpfe und Navigationspunkte 12 → 8 px, zehn runde
 * Warenkorb-Knöpfe 999 → 8, ein mit Enter geöffnetes Fenster 24 → 8 — und am
 * schwersten: jedes Feld bei JEDEM Fokus, auch nach einem Fingertipp, weil der
 * Browser den Fokus eines Felds immer als sichtbar zählt.
 *
 * Gewollt und deshalb hier festgehalten: ein Element OHNE eigene Rundung (ein
 * Verweis im Text) bekommt mit dem Ring 8 px, und der Ring selbst bleibt.
 *
 * Steht neben `fokusRahmen.spec.ts` (Ring und Rand gegen den echten Stapel):
 * hier laufen die Seiten der Vorschau, weil es um jedes Element geht, das
 * dort steht, nicht um einen Ablauf.
 */
const oeffnen = async (page: Page, pfad: string, rolle = 'Administrator') => {
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=${encodeURIComponent(rolle)}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
};

type Fokus = { el: string; vorher: string; mit: string; ring: string; breite: string; versatz: string; huelle: boolean; kaestchen: boolean; vomBrowser: boolean };

/** Merkt die Rundung jedes Elements ohne Fokus — als Eigenschaft am Element. */
const rundungenMerken = (page: Page) => page.evaluate(() => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  for (const el of document.querySelectorAll('*')) (el as unknown as { __rundung: string }).__rundung = getComputedStyle(el).borderRadius;
});

const fokusLesen = (page: Page): Promise<Fokus | null> => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  const vorher = (el as unknown as { __rundung?: string } | null)?.__rundung;
  if (!el || el === document.body || vorher === undefined || !el.matches(':focus-visible')) return null;
  const s = getComputedStyle(el);
  return {
    el: `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 3).join('.')} „${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}“`,
    vorher, mit: s.borderRadius, ring: s.outlineStyle, breite: s.outlineWidth, versatz: s.outlineOffset,
    huelle: el.id === 'inhalt',
    kaestchen: el.matches('input[type="checkbox"], input[type="radio"]'),
    // Einen Auswahlpunkt ohne eigenes `appearance` zeichnet der Browser und übergeht jeden Radius aus dem Stil:
    // Chrome 153 meldet dort 0 px, Chrome 159 die Hälfte, gleich was im Stil steht.
    vomBrowser: el.matches('input[type="radio"], input[type="checkbox"]') && s.appearance !== 'none',
  };
});

for (const [pfad, rolle] of [
  ['/time', 'Mitarbeiter'],
  ['/material', 'Mitarbeiter'],
  ['/invoices', 'Administrator'],
  ['/settings/personal', 'Administrator'],
] as const) {
  test(`Mit der Tastatur behält jedes Element seine Rundung: ${pfad}`, async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari springt mit Tab ab Werk nur zwischen Feldern — die prüft der Test darunter');
    await oeffnen(page, pfad, rolle);
    await rundungenMerken(page);
    const ziele: Fokus[] = [];
    for (let i = 0; i < 70; i += 1) {
      await page.keyboard.press('Tab');
      const f = await fokusLesen(page);
      if (f && !f.huelle) ziele.push(f);
    }
    expect(ziele.length).toBeGreaterThan(20);
    // Eigene Rundung bleibt; ohne eigene bekommt der Ring 8 px (Verweise, Gruppenköpfe).
    expect(ziele.filter((z) => !z.vomBrowser && z.mit !== (z.vorher === '0px' ? '8px' : z.vorher)).map((z) => `${z.el}: ${z.vorher} → ${z.mit}`)).toEqual([]);
    // Kästchen und Auswahlpunkte haben den Ring: ihr Rand ist gewählt ohnehin petrol und zeigt keinen Fokus.
    expect(ziele.filter((z) => z.kaestchen && z.ring !== 'solid').map((z) => z.el)).toEqual([]);
    if (pfad === '/settings/personal') expect(ziele.filter((z) => z.kaestchen).length, 'Punkte und Kästchen auf der Seite').toBeGreaterThan(1);
    // Ein Textfeld bleibt bei seiner Linie, ohne Ring darum (E75).
    expect(ziele.filter((z) => !z.kaestchen && z.el.startsWith('input') && z.ring !== 'none').map((z) => z.el)).toEqual([]);
    // Es gibt beides — sonst prüfte der Vergleich nur eine Hälfte.
    expect(ziele.some((z) => z.vorher === '12px')).toBe(true);
  });
}

test('Ein Verweis ohne eigene Rundung bekommt weiter 8 px und den Ring, 3 px stark mit 2 px Abstand', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'mit Tab ab Werk nicht erreichbar');
  await oeffnen(page, '/time', 'Mitarbeiter');
  await page.evaluate(() => {
    const a = document.createElement('a');
    a.href = '#probe'; a.id = 'probe'; a.textContent = 'Probe';
    document.querySelector('main')!.prepend(a);
  });
  await rundungenMerken(page);
  await page.evaluate(() => document.querySelector<HTMLElement>('main#inhalt')!.focus());
  await page.keyboard.press('Tab');
  await expect(page.locator('#probe')).toBeFocused();
  expect(await fokusLesen(page)).toMatchObject({ vorher: '0px', mit: '8px', ring: 'solid', breite: '3px', versatz: '2px' });
});

test.describe('am Handy', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('ein Feld behält nach dem Antippen seine Form', async ({ page }) => {
    await oeffnen(page, '/time', 'Mitarbeiter');
    await page.getByRole('button', { name: 'Neuer Eintrag', exact: true }).click();
    const blatt = page.getByRole('dialog', { name: 'Neuer Eintrag' });
    await expect(blatt.locator('#comment')).toBeVisible();
    await rundungenMerken(page);
    for (const id of ['#status', '#comment']) {
      await blatt.locator(id).focus();
      const f = await fokusLesen(page);
      // Das ist die Voraussetzung des Fehlers: der Fokus eines Felds zählt immer als sichtbar.
      expect(f, `${id} zählt als sichtbarer Fokus`).not.toBeNull();
      expect(f!.mit).toBe(f!.vorher);
      expect(f!.vorher).toBe('12px');
    }
  });
});

test('ein mit Enter geöffnetes Fenster behält seine 24 px', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'mit Tab ab Werk nicht erreichbar');
  await oeffnen(page, '/wartungen');
  await page.locator('main .zeile .zeile-ziel').first().focus();
  await page.keyboard.press('Enter');
  const fenster = page.getByRole('dialog', { name: 'Wartung', exact: true });
  await expect(fenster).toBeFocused();
  expect(await fenster.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  expect(await fenster.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('24px');
});
