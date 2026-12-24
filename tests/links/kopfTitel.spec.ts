import { test, expect, type Page } from '@playwright/test';

/**
 * DER TITEL STEHT IN DER KOPFINSEL, WENN DIE SEITE GEROLLT ÖFFNET (D1-A17,
 * Durchsicht 23.11.2026).
 *
 * Ein Gespräch springt beim Öffnen ans Ende. In den meisten Läufen lieferte
 * der Browser dem Beobachter „Titel zu sehen“ und „Titel weg“ in einem Zug;
 * gelesen wurde der erste Eintrag, und in der Insel blieb der Betrieb stehen.
 * Ob beide zusammen kommen, hängt von der Last des Geräts ab — hier werden
 * die Meldungen deshalb absichtlich gesammelt und zusammen übergeben, damit
 * die Prüfung jedes Mal denselben Fall sieht.
 */
const meldungenSammeln = (page: Page) => page.addInitScript(() => {
  const Echt = window.IntersectionObserver;
  window.IntersectionObserver = class extends Echt {
    constructor(rueckruf: IntersectionObserverCallback, optionen?: IntersectionObserverInit) {
      let stapel: IntersectionObserverEntry[] = [];
      super((staende, beobachter) => {
        if (stapel.length === 0) window.setTimeout(() => { const alle = stapel; stapel = []; rueckruf(alle, beobachter); }, 600);
        stapel.push(...staende);
      }, optionen);
    }
  };
});

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('ein Gespräch, das am Ende öffnet, zeigt in der Kopfinsel, mit wem man schreibt', async ({ page }) => {
  await meldungenSammeln(page);
  await page.goto('./?pfad=%2Fnachrichten%2Fk-direkt&rolle=Mitarbeiter', { waitUntil: 'networkidle' });
  const titel = await page.locator('h1').innerText();
  // Voraussetzung: die Seite steht wirklich gerollt, der große Titel über dem Bild.
  await expect.poll(() => page.locator('h1').evaluate((h) => h.getBoundingClientRect().bottom)).toBeLessThan(0);
  await expect(page.locator('.kopfzeile-titel')).toHaveText(titel);
  // Zurück nach oben: dort steht wieder der Betrieb.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('.kopfzeile-titel')).toHaveCount(0);
  await expect(page.locator('.kopfzeile')).toContainText('Perl Installationen');
});

test('bleibt gleich: eine Seite, die oben beginnt, zeigt den Betrieb', async ({ page }) => {
  await meldungenSammeln(page);
  await page.goto('./?pfad=%2Ftime&rolle=Mitarbeiter', { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  await expect(page.locator('.kopfzeile-titel')).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect(page.locator('.kopfzeile-titel')).toHaveText('Zeiterfassung');
});
