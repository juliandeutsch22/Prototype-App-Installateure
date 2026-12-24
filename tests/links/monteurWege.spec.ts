import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * DIE SEITEN DES MONTEURS IM BROWSER (Durchsicht 23.11.2026, Paket 14): was
 * nur ein Browser messen kann — was nach einem Tipp im Bild steht, welche
 * Form je Breite dasteht, welche Kanten fluchten. Die Beispieldaten stehen um
 * den heutigen Tag; keine Prüfung hängt an einem bestimmten Datum.
 */
const HANDY = { width: 375, height: 812 };
const TABLET = { width: 834, height: 1112 };

async function auf(page: Page, pfad: string, groesse = HANDY): Promise<void> {
  await page.setViewportSize(groesse);
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Mitarbeiter`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'));
}

/** Zwischen Kopf- und Fußinsel und von nichts verdeckt. */
const imBild = (el: Locator) => el.evaluate((k) => {
  const r = k.getBoundingClientRect();
  const an = (y: number) => { const e = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), y); return !!e && (k.contains(e) || e.contains(k)); };
  return r.top >= 0 && r.bottom <= window.innerHeight && an(r.top + 2) && an(r.bottom - 2);
});
const karte = (page: Page, titel: RegExp) => page.locator('main section.karte').filter({ has: page.getByRole('heading', { name: titel }) });

test.describe('Einsatzplan', () => {
  /*
    D1-C6. Gegenprobe: ohne das Einklappen liegt der Titel auf 375 px bei
    y = 714 bis 738 — er ragt gerade noch hinter die Fußinsel, die Liste
    darunter ist nicht zu sehen.
  */
  test('am Handy steht nach dem Tipp auf einen Tag seine Liste im Bild — auch aus der letzten Zeile', async ({ page }) => {
    await auf(page, '/my-schedule/mein');
    const tage = page.locator('.monatskalender button[aria-pressed]');
    const monat = await tage.count();
    expect(monat).toBeGreaterThan(27);
    for (const welcher of ['heute', 'letzter'] as const) {
      if (welcher === 'letzter') {
        await page.getByRole('button', { name: 'Ganzer Monat', exact: true }).click();
        await expect(tage).toHaveCount(monat);
        await tage.last().scrollIntoViewIfNeeded();
      }
      await (welcher === 'heute' ? page.locator('.monatskalender button[aria-current="date"]') : tage.last()).click();
      await expect(tage).toHaveCount(7);
      const titel = page.getByRole('heading', { name: /^Einsätze am / });
      await expect.poll(() => imBild(titel)).toBe(true);
      // Nicht nur der Titel: darunter ist Platz für den Anfang der Liste.
      expect(await titel.evaluate((h) => window.innerHeight - h.getBoundingClientRect().bottom)).toBeGreaterThan(200);
      await expect.poll(() => imBild(page.locator('.monatskalender .planung-titel'))).toBe(true);
    }
  });

  test('bleibt gleich: am Tablet bleibt der Monat stehen', async ({ page }) => {
    await auf(page, '/my-schedule/mein', TABLET);
    const tage = page.locator('.monatskalender button[aria-pressed]');
    const monat = await tage.count();
    await tage.last().click();
    await expect(tage.last()).toHaveAttribute('aria-pressed', 'true');
    await expect(tage).toHaveCount(monat);
    await expect(page.getByRole('button', { name: 'Ganzer Monat', exact: true })).toHaveCount(0);
  });

  /* D1-B1: fünf Wege an jedem Einsatz — am Handy drei davon in der Leiste, ab dem Tablet alle im Blatt. */
  for (const [name, groesse] of [['Handy', HANDY], ['Tablet', TABLET]] as const) {
    test(`jeder Einsatz trägt alle fünf Wege je einmal (${name})`, async ({ page }) => {
      await auf(page, '/my-schedule/mein', groesse);
      const einsaetze = karte(page, /^Einsätze am /).locator('.divide-y > div:has(.einsatz-knoepfe)');
      expect(await einsaetze.count()).toBeGreaterThan(1);
      for (const e of await einsaetze.all()) {
        for (const l of [
          e.getByRole('link', { name: 'Zeit erfassen', exact: true }),
          e.getByRole('link', { name: /in Google Maps öffnen/ }),
          e.getByRole('link', { name: 'Material anfordern', exact: true }),
          e.getByRole('button', { name: 'Nachricht zur Baustelle', exact: true }),
          e.getByRole('link', { name: 'Schein schreiben', exact: true }),
        ]) await expect(l.filter({ visible: true })).toHaveCount(1);
        const leiste = e.locator('.einsatz-wegeleiste');
        if (groesse === HANDY) {
          const [a, b] = await Promise.all([leiste.boundingBox(), karte(page, /^Einsätze am /).boundingBox()]);
          // Von Kante zu Kante.
          expect([Math.round(a!.x - b!.x), Math.round(b!.width - a!.width)]).toEqual([0, 0]);
        } else await expect(leiste).toBeHidden();
      }
    });
  }

  test('aus „Meine Baustellen“ führt der nächste Einsatz auf seinen Tag', async ({ page }) => {
    await auf(page, '/my-projects');
    const verweis = page.getByRole('link', { name: /^Nächster Einsatz / }).first();
    const tag = (await verweis.textContent())!.match(/\d\d\.\d\d\./)![0];
    await verweis.click();
    const titel = page.getByRole('heading', { name: new RegExp(`^Einsätze am .*${tag.replace(/\./g, '\\.')}`) });
    await expect(titel).toBeVisible();
    await expect.poll(() => imBild(titel)).toBe(true);
  });
});

test.describe('Material anfordern', () => {
  /*
    D1-C3. Gegenprobe: vorher rollte der Tipp zur Korbkarte, und die Leiste
    lag mit y −25 bis 23 hinter der Kopfinsel.
  */
  const mitTimer = '&module=zeiterfassung.timer,zeiterfassung.korrekturantraege';
  for (const [name, breite, zusatz] of [['Handy', 375, ''], ['Handy mit Timer-Modul', 390, mitTimer], ['Tablet', 834, '']] as const) {
    test(`„Abschicken“ bleibt nach dem Tipp auf den Korb im Bild (${name})`, async ({ page }) => {
      await page.setViewportSize({ width: breite, height: breite === 834 ? 1112 : 812 });
      await page.goto(`./?pfad=%2Fmaterial&rolle=Mitarbeiter${zusatz}`, { waitUntil: 'networkidle' });
      const kreise = page.locator('.korb-kreis:enabled');
      await kreise.first().click();
      await kreise.first().click();
      const abschicken = page.getByRole('button', { name: 'Anforderung (2) abschicken', exact: true });
      await expect.poll(() => imBild(abschicken)).toBe(true);
      await page.locator('.korb-titel').click();
      // Der Korb steht oben, die Notiz ist erreichbar, und abgeschickt wird mit einem Tipp.
      await expect.poll(() => imBild(page.getByLabel(/^Notiz für die Projektleitung/))).toBe(true);
      await expect.poll(() => imBild(abschicken)).toBe(true);
      if (breite < 760) {
        // 8 px Luft zu dem, was darunter schwebt (D1-A6).
        expect(await page.locator('.korb').evaluate((k) => {
          const oben = (s: string) => document.querySelector(s)?.getBoundingClientRect().top ?? Infinity;
          return Math.round(Math.min(oben('.unten'), oben('.timer-leiste-telefon > .timer-leiste')) - k.getBoundingClientRect().bottom);
        })).toBe(8);
      }
      // Am Ende der Seite liegt die Leiste an ihrem Platz und deckt keine Zeile zu.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const [leiste, letzte] = await Promise.all([page.locator('.korb').boundingBox(), page.locator('#meine-anforderungen').boundingBox()]);
      expect(letzte!.y + letzte!.height).toBeLessThanOrEqual(leiste!.y);
    });
  }
});

test.describe('Meine Zeiteinträge', () => {
  /*
    D1-A5: mit „Korrektur anfragen“ in der Zeile standen die Stunden mal
    rechts, mal mitten im Blatt. Gegenprobe: ohne die Regeln am Ende von
    `lot-zeit.css` liegen sie an zwei Kanten.
  */
  test('die Stunden aller Einträge stehen am Handy an einer Kante', async ({ page }) => {
    await page.setViewportSize(HANDY);
    await page.goto('./?pfad=%2Ftime&rolle=Mitarbeiter&module=zeiterfassung.timer,zeiterfassung.korrekturantraege', { waitUntil: 'networkidle' });
    const werte = page.locator('.zeit-liste .zeile-rechts > .zeile-wert');
    await expect.poll(() => werte.count()).toBeGreaterThan(5);
    const kanten = await werte.evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().right)))]);
    expect(kanten).toHaveLength(1);
  });
});
