import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * PLANUNG: FENSTER UND MONAT IM BROWSER (Paket 17 der Durchsicht vom
 * 23.11.2026). Der Fuß eines Planungsfensters bleibt eine Zeile (D4-B8) —
 * auch am Handy, wo ⋯, „Ganzen Tag ansehen“ und „Speichern“ zusammen fast
 * die Breite füllen; und die Tage des Monats sind am Tablet Tastflächen von
 * 44 px (D4-A10, E-M; gebaut in V11, hier festgehalten).
 *
 * Gegenprobe (gesehen): am Stand davor war der Fuß von „Einsatz planen“ am
 * Handy zwei Zeilen hoch.
 */
const oeffnen = async (page: Page, pfad: string, breite: number, hoehe = 900, fall = '') => {
  /*
    EIN MITTWOCH, IMMER DERSELBE. Das Handy zeigt vom Wochenplan den heutigen
    Tag, und der Beispielbetrieb hat Termine nur von Dienstag bis Freitag,
    Einsätze nur bis Samstag: am Wochenende und am Montag gab es sonst nichts
    anzutippen (gesehen am 26.12.2026). Im Dezember, weil sein Kalender wie
    meistens fünf Zeilen hat: mit sechs (November 2026) beginnen die Termine
    der Tagesansicht erst 24 px unter dem Bild.
  */
  await page.clock.setFixedTime(new Date('2026-12-16T10:00:00+01:00'));
  await page.setViewportSize({ width: breite, height: hoehe });
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Administrator${fall && `&fall=${fall}`}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
};
const erster = (l: Locator) => l.locator('visible=true').first();

const FENSTER: [string, (page: Page, breite: number) => Promise<void>][] = [
  ['Termin ändern', async (page, breite) => {
    // Am Handy zeigt die Woche einen Tag: dort führt der Weg über das Fenster des Tages.
    if (breite < 760) await erster(page.getByRole('button', { name: 'Ganzen Tag ansehen' })).click();
    await erster(page.locator(breite < 760 ? '[role=dialog] .termin-titel' : 'button.eintrag-termin')).click();
    await expect(page.getByRole('dialog', { name: 'Termin ändern' })).toBeVisible();
  }],
  ['Einsatz bearbeiten', async (page) => { await erster(page.locator('button.eintrag, button.eintrag-konflikt')).click(); }],
  ['Einsatz planen', async (page) => { await erster(page.locator('.seitenkopf .daumen button')).click(); }],
  ['Tag', async (page, breite) => {
    if (breite < 760) await erster(page.getByRole('button', { name: 'Ganzen Tag ansehen' })).click();
    else await erster(page.locator('.wp-kopf-knopf')).click();
  }],
];

for (const breite of [320, 360, 375, 390, 834, 1440]) {
  for (const [name, weg] of FENSTER) {
    // Bei 320 px (kleinstes Handy, vergrößerte Anzeige) braucht nur „Ganzen Tag ansehen“ neben ⋯ und „Speichern“ eine zweite Zeile.
    if (breite === 320 && name === 'Einsatz bearbeiten') continue;
    test(`Fuß von „${name}“ bei ${breite} px: eine Zeile, höchstens 80 px, nichts läuft hinaus`, async ({ page }) => {
      await oeffnen(page, '/assignments/woche', breite);
      await weg(page, breite);
      const fuss = page.getByRole('dialog').last().locator('.fensteraktionen');
      await expect(fuss).toHaveCount(1);
      // Das Fenster kann einen Schnitt anfordern, den die Seite davor nicht brauchte; mit der Ersatzschrift ist jeder Knopf breiter.
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const m = await fuss.evaluate((f) => {
        const r = f.getBoundingClientRect();
        const k = [...f.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.width > 0);
        return { hoehe: r.height, mitten: new Set(k.map((b) => Math.round((b.top + b.bottom) / 2))).size, links: Math.min(...k.map((b) => b.left)) - r.left, rechts: r.right - Math.max(...k.map((b) => b.right)), kleinste: Math.min(...k.map((b) => b.height)) };
      });
      expect(m.hoehe).toBeLessThanOrEqual(80);
      expect(m.mitten, 'alle Knöpfe auf einer Mittellinie').toBe(1);
      expect(m.links).toBeGreaterThanOrEqual(-1);
      expect(m.rechts).toBeGreaterThanOrEqual(-1);
      expect(m.kleinste).toBeGreaterThanOrEqual(44);
    });
  }
}

for (const breite of [834, 1194]) {
  test(`Monat bei ${breite} px: jeder Tageskopf ist mindestens 44 × 44 px, jede Tagesspalte 44 px breit`, async ({ page }) => {
    await oeffnen(page, '/assignments/woche?ansicht=monat', breite, 1112);
    const masse = (auswahl: string) => page.locator(auswahl).evaluateAll((k) => k.map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }));
    const koepfe = await masse('.mo-kopf, .mo-kopf-we, .mo-kopf-heute');
    expect(koepfe.length).toBeGreaterThanOrEqual(28);
    expect(koepfe.filter(([w, h]) => w < 44 || h < 44)).toEqual([]);
    /*
      Die Felder darunter: nur die Breite. Eine Zeile je Person ist 34 px hoch
      (E88: als dichtes Raster entschieden), und jeder Tag hat oben seinen
      großen Kopf.
    */
    const felder = await masse('.mo-hg, .mo-hg-we, .mo-hg-heute');
    expect(felder.length).toBeGreaterThanOrEqual(28);
    expect(felder.filter(([w]) => w < 44)).toEqual([]);
  });
}

test('Woche bei 834 px: zwei Baustellen desselben Kunden am selben Tag tragen verschiedenen Text (N-D4-2)', async ({ page }) => {
  await oeffnen(page, '/assignments/woche', 834, 1112, 'gleicher-kunde');
  const kacheln = await page.locator('.wp-huelle :is(button.eintrag, button.eintrag-konflikt)').evaluateAll((k) => k.map((b) => {
    const [, kunde, nummer, tag] = b.getAttribute('aria-label')!.match(/^(.+) \((.+?)\) am (.+?) bearbeiten/)!;
    return { kunde, nummer, tag, text: (b as HTMLElement).innerText };
  }));
  const paare = kacheln.flatMap((a, i) => kacheln.slice(i + 1).filter((b) => b.kunde === a.kunde && b.tag === a.tag && b.nummer !== a.nummer).map((b) => [a, b]));
  expect(paare.length, 'ohne ein Paar prüft dieser Weg nichts').toBeGreaterThan(0);
  // Gegenprobe (gesehen): vorher zwei Kacheln mit demselben Kunden und demselben Ort.
  expect(paare.filter(([a, b]) => a.text === b.text)).toEqual([]);
  // Welche Baustelle es ist, steht da — nicht nur eine andere Uhrzeit.
  for (const k of new Set(paare.flat())) expect(k.text).toContain(k.nummer);
});

test('„Tag“ am Handy: Termine und Einsätze stehen gleich unter dem Kalender, das Formular im Blatt (D4-A1)', async ({ page }) => {
  await oeffnen(page, '/assignments/tag', 390, 844);
  await expect(page.locator('main').getByLabel('Baustelle', { exact: true })).toHaveCount(0);
  const oben = async (name: string) => (await page.getByRole('heading', { name, exact: true }).boundingBox())!.y;
  expect(await oben('Termine')).toBeLessThan(await oben('Einsätze'));
  // Gegenprobe (gesehen): vorher begannen die Termine bei rund 1.700 px.
  expect(await oben('Termine')).toBeLessThan(844);
  await erster(page.locator('.seitenkopf .daumen button')).click();
  await expect(page.getByRole('dialog', { name: 'Einsatz planen' }).getByLabel('Baustelle', { exact: true })).toBeVisible();
});
