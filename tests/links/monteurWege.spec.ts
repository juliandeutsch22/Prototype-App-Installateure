import { test, expect, type Locator, type Page } from '@playwright/test';
import { mittenImMonat } from './uhr';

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

  /* D1-B1: fünf Wege an jedem Einsatz. Seit V11 steht nur der aktuelle voll da, die weiteren klappt ein Tipp auf. */
  for (const [name, groesse] of [['Handy', HANDY], ['Tablet', TABLET]] as const) {
    test(`jeder Einsatz trägt alle fünf Wege je einmal (${name})`, async ({ page }) => {
      await auf(page, '/my-schedule/mein', groesse);
      const einsaetze = karte(page, /^Einsätze am /).locator('.divide-y > div:has(> .start-einsatz, > .einsatz-klappzeile)');
      expect(await einsaetze.count()).toBeGreaterThan(1);
      // Voll steht genau einer da — mit dem einzigen gefüllten Knopf.
      await expect(einsaetze.locator('> .start-einsatz')).toHaveCount(1);
      for (const zeile of await einsaetze.locator('> .einsatz-klappzeile').all()) await zeile.click();
      for (const e of await einsaetze.all()) {
        for (const l of [
          e.getByRole('link', { name: 'Zeit erfassen', exact: true }),
          e.getByRole('link', { name: /in Google Maps öffnen/ }),
          e.getByRole('link', { name: 'Material anfordern', exact: true }),
          e.getByRole('button', { name: 'Nachricht zur Baustelle', exact: true }),
          e.getByRole('link', { name: 'Schein schreiben', exact: true }),
        ]) await expect(l.filter({ visible: true })).toHaveCount(1);
        // Die ruhige Leiste reicht auf jeder Breite von Kante zu Kante.
        const [a, b] = await Promise.all([e.locator('.einsatz-wegeleiste').boundingBox(), karte(page, /^Einsätze am /).boundingBox()]);
        expect(Math.abs(a!.x - b!.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(b!.width - a!.width)).toBeLessThanOrEqual(2);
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
    await mittenImMonat(page);
    await page.goto('./?pfad=%2Ftime&rolle=Mitarbeiter&module=zeiterfassung.timer,zeiterfassung.korrekturantraege', { waitUntil: 'networkidle' });
    const werte = page.locator('.zeit-liste .zeile-rechts > .zeile-wert');
    await expect.poll(() => werte.count()).toBeGreaterThan(5);
    const kanten = await werte.evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().right)))]);
    expect(kanten).toHaveLength(1);
  });
});

test.describe('Handwerksschein', () => {
  async function aufSchritt(page: Page, nr: number, groesse = HANDY): Promise<void> {
    await auf(page, '/worksheet', groesse);
    await page.getByRole('button', { name: /B-2026-0147/ }).click();
    await page.locator('.schritte button').nth(nr - 1).click();
    await expect(page.locator('.schritte button').nth(nr - 1)).toHaveAttribute('aria-current', 'step');
  }

  /*
    D1-C4. Gegenprobe: vorher stand über dem gesperrten Knopf nichts; der Satz
    lag 700 px tiefer am Ende der Karte und führte nirgends hin.
  */
  test('„Es fehlt: …“ steht über dem gesperrten Knopf und holt das Feld ins Bild', async ({ page }) => {
    await aufSchritt(page, 4);
    await expect(page.getByRole('button', { name: 'Unterschreiben und abschließen', exact: true })).toBeDisabled();
    const zeile = page.getByRole('button', { name: /^Es fehlt: / });
    await expect(zeile).toHaveText('Es fehlt: Unterschrift Monteur, Name des Kunden, Unterschrift Kunde');
    await expect.poll(() => imBild(zeile)).toBe(true);
    await zeile.click();
    const feld = page.locator('#schein-monteur canvas');
    await expect(feld).toBeFocused();
    await expect.poll(() => imBild(feld)).toBe(true);
  });

  /* D1-A6. Gegenprobe: vorher 0 px — zwei gerundete Leisten Kante an Kante. */
  test('die Leiste hält 8 px Luft zur Fußinsel und deckt am Ende nichts zu', async ({ page }) => {
    await aufSchritt(page, 1);
    const luft = () => page.locator('.aktionsleiste').evaluate((l) => Math.round(document.querySelector('.unten')!.getBoundingClientRect().top - l.getBoundingClientRect().bottom));
    await expect.poll(luft).toBe(8);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const [leiste, letzte] = await Promise.all([page.locator('.aktionsleiste').boundingBox(), karte(page, /^Zeiten$/).boundingBox()]);
    expect(letzte!.y + letzte!.height).toBeLessThanOrEqual(leiste!.y);
  });

  /* D1-A7. Gegenprobe: vorher stand der Name 8 px unter der Kante des Blatts, der jedes anderen 24 px. */
  test('der lange Name der Baustelle steht im Kartenkopf neben „ändern“, zweizeilig', async ({ page }) => {
    await aufSchritt(page, 1);
    const aendern = page.getByRole('button', { name: 'Baustelle ändern', exact: true });
    const blatt = page.locator('main section.karte').filter({ has: aendern });
    const lage = await blatt.evaluate((k) => {
      const t = k.querySelector('h2')!.getBoundingClientRect();
      const a = k.querySelector('.karte-kopf .link')!.getBoundingClientRect();
      const oben = k.getBoundingClientRect().top;
      return { luft: Math.round(t.top - oben), zeilen: Math.round(t.height / 24), daneben: a.left >= t.right - 0.5 && a.top < t.bottom };
    });
    expect(lage).toEqual({ luft: 12, zeilen: 2, daneben: true });
  });

  /* V-3 und die Leiste. Gegenprobe: vorher ragte „Weiter“ am Tablet 112 px rechts über die Blätter. */
  test('am Tablet endet die Leiste mit den Blättern', async ({ page }) => {
    await aufSchritt(page, 1, TABLET);
    const kanten = await page.evaluate(() => ['.formular .karte', '.aktionsleiste'].map((s) => Math.round(document.querySelector(s)!.getBoundingClientRect().right)));
    expect(kanten[1]).toBe(kanten[0]);
  });
});

test.describe('Nachrichten', () => {
  /* D1-I14, D1-P13. Gegenprobe: vorher „B-2026-0147 · Ha…“ und „Notdienst Woche…“, abgeschnitten vom vollen Datum. */
  test('im Postfach ist am Handy kein Name abgeschnitten', async ({ page }) => {
    await auf(page, '/nachrichten');
    const titel = page.locator('.postfach-titel');
    await expect(titel).toHaveCount(3);
    expect(await titel.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent))).toEqual([]);
  });

  /*
    D1-I15. Eine Bildschirmtastatur gibt es hier nicht; nachgestellt wird, was
    sie dem Browser meldet. Gegenprobe: ohne die Regel bleibt die Insel stehen.
  */
  test('mit offener Tastatur weicht die Fußinsel, die Eingabe rückt an den Rand — danach steht sie wieder', async ({ page }) => {
    await auf(page, '/nachrichten/k1');
    const tastatur = (hoehe: number) => page.evaluate((h) => {
      Object.defineProperty(window.visualViewport!, 'height', { value: window.innerHeight - h, configurable: true });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    }, hoehe);
    const luft = () => page.locator('.eingabe').evaluate((e) => Math.round(window.innerHeight - e.getBoundingClientRect().bottom));
    const insel = page.locator('.unten');
    await expect(insel).toBeVisible();
    const vorher = await luft();
    expect(vorher).toBeGreaterThan(50);
    await page.getByRole('textbox', { name: 'Nachricht', exact: true }).focus();
    await tastatur(320);
    await expect(insel).toBeHidden();
    await expect.poll(luft).toBe(0);
    await tastatur(0);
    await expect(insel).toBeVisible();
    await expect.poll(luft).toBe(vorher);
  });
});

/*
  LEERE SEITEN (zweite Durchsicht): im leeren Postfach klebten die Sätze an
  der linken Kante des Blatts. Gemessen wird der Text selbst. Gegenprobe: am
  Stand davor steht „Noch kein Gespräch“ 1 px neben der Kante.
*/
test.describe('Ohne Einträge', () => {
  for (const pfad of ['/time', '/my-schedule/mein', '/my-projects', '/material', '/worksheet', '/nachrichten']) {
    test(`kein Satz klebt an der Kante seines Blatts: ${pfad}`, async ({ page }) => {
      for (const groesse of [HANDY, TABLET]) {
        await page.setViewportSize(groesse);
        await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Mitarbeiter&bestand=leer`, { waitUntil: 'networkidle' });
        await expect(page.locator('main p').first()).toBeVisible();
        const eng = await page.evaluate(() => [...document.querySelectorAll('main .karte p, main .postfach-blatt p, main .postfach-blatt h2')].filter((p) => p.checkVisibility()).flatMap((p) => {
          const blatt = p.closest('.karte, .postfach-blatt')!.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(p);
          const r = text.getBoundingClientRect();
          return r.width > 1 && r.left - blatt.left < 12 ? [`${p.textContent} (${Math.round(r.left - blatt.left)} px)`] : [];
        }));
        expect(eng, `${groesse.width} px`).toEqual([]);
      }
    });
  }
});
