import { test, expect, type Page } from '@playwright/test';
import { mittenImMonat } from './uhr';

/**
 * MITARBEITERÜBERSICHT, BENUTZER UND URLAUB (Durchsicht 23.11.2026, Paket 19)
 * am Bild des Browsers: Lage, Höhen und Umbrüche, die jsdom nicht rechnet.
 * Gegenprobe: am Stand davor ist jeder Fall rot außer „bleibt gleich“; die
 * damals gemessenen Werte stehen im Namen oder daneben.
 */
const oeffnen = async (page: Page, pfad: string, breite: number, { rolle = 'Administrator', extra = '' } = {}) => {
  await page.setViewportSize({ width: breite, height: breite < 760 ? 844 : 1000 });
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=${encodeURIComponent(rolle)}${extra}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
};
const hoehen = (page: Page, waehler: string) => page.locator(waehler).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));

test.describe('Mitarbeiterübersicht', () => {
  /*
    DIE LISTE STEHT HÖHER (D4-C10): gemessen ist die erste Personenzeile. Das
    „obere Drittel“ des Plans (281 px) ist mit Seitentitel, Kennzahlen und vier
    Steuerungen zu je 44 px nicht zu erreichen; U13 hält die Zeile fest.
  */
  for (const [breite, hoechstens, vorher] of [[375, 560, 748], [390, 560, 724], [834, 520, 588], [1440, 505, 552]] as const) {
    test(`die erste Zeile beginnt bei ${breite} px spätestens bei ${hoechstens} px (vorher ${vorher})`, async ({ page }) => {
      await oeffnen(page, '/accounting', breite);
      const y = await page.locator('.ue-vergleich-zeile:not(.ue-summe) .ue-person').first().evaluate((el) => el.closest('.ue-vergleich-zeile')!.getBoundingClientRect().top + window.scrollY);
      expect(y).toBeLessThanOrEqual(hoechstens);
    });
  }

  for (const breite of [375, 390]) {
    test(`bleibt gleich: die Zeile nach U13 — ${breite} px: 79 px hoch, der Gesamtsaldo in einer Zeile, mit Pfeil`, async ({ page }) => {
      await oeffnen(page, '/accounting', breite);
      const zeilen = page.locator('.ue-vergleich-zeile:not(.ue-summe)');
      expect(Math.max(...await hoehen(page, '.ue-vergleich-zeile:not(.ue-summe)'))).toBeLessThanOrEqual(79);
      for (const z of await zeilen.all()) {
        // Eine Zeile Schrift: „+134:15“ bricht neben dem Pfeil nicht um.
        expect(await z.locator('.ue-gesamtsaldo').evaluate((el) => {
          const zahl = el.lastElementChild!;
          return zahl.getBoundingClientRect().height / parseFloat(getComputedStyle(zahl).lineHeight);
        })).toBeLessThan(1.6);
        await expect(z.locator('.zeile-pfeil')).toBeVisible();
      }
    });
  }

  // Die 44 px Tastfläche misst `tastflaeche.spec.ts` auf jeder Route.
  test('bleibt gleich: am Handy steht jede Steuerung über der Liste', async ({ page }) => {
    await oeffnen(page, '/accounting', 390);
    const liste = (await page.locator('.ue-vergleich-zeile').first().boundingBox())!.y;
    for (const k of [
      page.getByRole('button', { name: 'Voriger Monat' }), page.getByRole('button', { name: /^\p{Lu}\p{Ll}+ 20\d\d/u }),
      page.getByRole('searchbox', { name: 'Person suchen' }), page.getByRole('switch', { name: /Nur Tage ohne Buchung/ }),
      page.getByRole('button', { name: 'Alle Tage vergleichen', exact: true }), page.getByText('Woche', { exact: true }),
    ]) {
      await expect(k).toBeVisible();
      expect((await k.boundingBox())!.y).toBeLessThan(liste);
    }
  });

  for (const [breite, vorher] of [[390, 69], [834, 69]] as const) {
    test(`Person im Monat, ${breite} px: ein Tag ohne Buchung ist eine Zeile zu 45 px (vorher ${vorher}), das Soll steht einmal`, async ({ page }) => {
      // Am Monatsersten gibt es noch keinen vergangenen Tag ohne Buchung.
      await mittenImMonat(page);
      await oeffnen(page, '/accounting', breite);
      await page.locator('.ue-vergleich-zeile .ue-person').first().click();
      const schalter = page.locator('.pf-fehltage-schalter');
      if (await schalter.isVisible()) await schalter.click();
      const liste = page.locator('.pf-fehltage-liste');
      await expect(liste).toBeVisible();
      const h = await hoehen(page, '.pf-fehltage-liste > li');
      expect(h.length).toBeGreaterThan(0);
      expect(Math.min(...h)).toBeGreaterThanOrEqual(44);
      expect(Math.max(...h)).toBeLessThanOrEqual(46);
      await expect(page.locator('.pf-fehltage-soll')).toHaveText(/^Soll( je)? \d+:\d\d$/);
      // Auch der Rand der Zeile trifft: rechts am Pfeil getippt, öffnet das Formular.
      const erste = liste.getByRole('button', { name: /^Zeit erfassen für / }).first();
      // `click` mit Lage statt gemessener Seitenkoordinaten: es wartet, bis das hereinfahrende Fenster steht.
      const k = (await erste.boundingBox())!;
      await erste.click({ position: { x: k.width - 4, y: k.height / 2 } });
      await expect(page.getByRole('dialog', { name: 'Zeit erfassen' })).toBeVisible();
    });
  }
});

test.describe('Benutzerakte', () => {
  test('Bearbeiten am Schreibtisch: Felder nebeneinander stehen auf einer Linie (D4-A7)', async ({ page }) => {
    await oeffnen(page, '/user-mgmt/u1', 1440);
    await page.locator('main').getByRole('button', { name: 'Bearbeiten', exact: true }).first().click();
    const fenster = page.getByRole('dialog');
    await expect(fenster).toBeVisible();
    const oben = await fenster.locator('input:not([type=checkbox]):not([role=switch]):visible, select:visible').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(oben.length).toBeGreaterThan(4);
    // Was näher als eine Feldhöhe beieinander liegt, ist dieselbe Reihe — und dort gleich hoch.
    for (const y of oben) for (const z of oben) if (Math.abs(y - z) < 44) expect(Math.abs(y - z)).toBeLessThanOrEqual(1);
  });
});

test.describe('Urlaub', () => {
  const FALL = { extra: '&fall=abwesenheiten' };
  const rechts = (page: Page, waehler: string) => page.locator(waehler).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().right)));

  for (const breite of [375, 390, 834, 1440]) {
    test(`${breite} px: die Zahlen aller Anträge stehen am selben rechten Rand, ein langer Name in einer Zeile`, async ({ page }) => {
      await oeffnen(page, '/vacations', breite, FALL);
      const offene = await rechts(page, '#offene-antraege .antrag-mass-wert');
      expect(offene).toHaveLength(3);
      expect(new Set(offene).size).toBe(1);
      const eigene = await rechts(page, '.antrag-stand > .nummer');
      expect(eigene.length).toBeGreaterThanOrEqual(5);
      const karte = page.locator('section, .karte').filter({ has: page.getByRole('heading', { name: 'Meine Anträge', exact: true }) }).last();
      const inKarte = await karte.locator('.antrag-stand > .nummer').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().right)));
      expect(inKarte).toHaveLength(5);
      expect(new Set(inKarte).size).toBe(1);
      const name = page.locator('#offene-antraege .zeile-titel', { hasText: 'Hinterholzer' });
      expect((await name.boundingBox())!.height).toBeLessThan(30);
    });
  }

  test('am Handy: Urlaub, Sonderurlaub, Kalender, Genehmigtes, Eigenes — in dieser Reihenfolge', async ({ page }) => {
    await oeffnen(page, '/vacations', 390, FALL);
    const y = [];
    for (const titel of [/^Offene Anträge/, 'Sonderurlaub und Arztbesuche bestätigen', 'Urlaub im Monat', /^Genehmigt, noch nicht vorbei/, 'Meine Anträge']) {
      y.push((await page.getByRole('heading', { name: titel }).first().boundingBox())!.y);
    }
    expect(y).toEqual([...y].sort((a, b) => a - b));
  });

  test('ein einzelner wartender Antrag steht in einem Blatt von seiner Höhe, nicht in Leere', async ({ page }) => {
    await oeffnen(page, '/vacations', 1440);
    const k = await page.locator('#offene-antraege').evaluate((el) => {
      const zeilen = [...el.querySelectorAll('li.zeile')];
      return { zeilen: zeilen.length, unter: el.getBoundingClientRect().bottom - zeilen[zeilen.length - 1].getBoundingClientRect().bottom };
    });
    expect(k.zeilen).toBe(1);
    expect(k.unter).toBeLessThan(32);
  });

  test('am Handy treffen die Knöpfe unter dem eigenen Antrag — die Zeile öffnet sich daneben', async ({ page }) => {
    await oeffnen(page, '/vacations', 390, { ...FALL, rolle: 'Mitarbeiter' });
    const knopf = page.getByRole('button', { name: 'Zurückziehen', exact: true }).last();
    await knopf.scrollIntoViewIfNeeded();
    expect((await knopf.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await knopf.click();
    await expect(page.getByRole('dialog', { name: 'Antrag zurückziehen?' })).toBeVisible();
  });
});
