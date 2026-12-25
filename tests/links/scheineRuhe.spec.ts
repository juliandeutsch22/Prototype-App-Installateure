import { test, expect } from '@playwright/test';

/**
 * DIE SCHEINLISTE SPRINGT BEIM LADEN NICHT — egal, welche Antwort zuerst da ist.
 *
 * `ruhe.spec.ts` (Durchklick) meldete die Seite schwankend: kamen die Scheine
 * vor der Prüfung „Stunden ohne Buchung“ und gab es noch keinen, verschwand
 * deren Karte und die Ladeliste rutschte 240 px nach oben (0,529). Dort
 * entscheidet der Zufall über die Reihenfolge; hier legt sie jeder Fall fest.
 * Gemessen wird in Chromium; Safari kennt „layout-shift“ nicht.
 * Gegenprobe: am Stand vor 81d28c7 ist „Scheine zuerst“ rot.
 */
for (const bestand of ['', 'leer']) {
  for (const [ordnung, scheine, pruefung] of [['Scheine zuerst', 300, 1500], ['Prüfung zuerst', 1500, 300]] as const) {
    test(`Handwerksscheine laden ohne Sprung — ${bestand ? 'leerer Betrieb' : 'mit Scheinen'}, ${ordnung}`, async ({ page }) => {
      await page.route('**/tools/vorschau/db/workSheets.ts*', async (weg) => {
        const antwort = await weg.fetch();
        const spaeter = (text: string, name: string, ms: number) =>
          text.replace(new RegExp(`export const ${name} = \\(\\) => (.*);`), `export const ${name} = () => new Promise((r) => setTimeout(r, ${ms})).then(() => $1);`);
        const text = spaeter(spaeter(await antwort.text(), 'listRecentWorkSheets', scheine), 'scheineOhneBuchung', pruefung);
        expect(text).toContain(`setTimeout(r, ${scheine})`);
        expect(text).toContain(`setTimeout(r, ${pruefung})`);
        await weg.fulfill({ response: antwort, body: text });
      });
      await page.addInitScript(() => {
        const w = window as unknown as { __rucke: string[] };
        w.__rucke = [];
        // Erst ab dem Seitentitel: davor baut sich die Vorschau selbst auf.
        new PerformanceObserver((l) => {
          for (const e of l.getEntries() as unknown as { value: number }[]) if (document.querySelector('main h1') && e.value >= 0.05) w.__rucke.push(e.value.toFixed(3));
        }).observe({ type: 'layout-shift' });
      });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(`./?pfad=/worksheets&rolle=${encodeURIComponent('Geschäftsführung')}&module=zeiterfassung${bestand && `&bestand=${bestand}`}`);
      await expect(page.locator('main [aria-busy="true"]').first()).toBeVisible();
      await expect(page.getByText(bestand ? 'Dein erster Handwerksschein.' : 'Nicht verrechnet').first()).toBeVisible();
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { __rucke: string[] }).__rucke)).toEqual([]);
    });
  }
}
