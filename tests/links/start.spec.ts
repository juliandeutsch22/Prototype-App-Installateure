import { test, expect, type Page } from '@playwright/test';

/**
 * DIE STARTSEITE (Paket 13 der Durchsicht vom 23.11.2026) — was erst der
 * Browser weiß: Form der Aufgabe, der Pfeile, des laufenden Arbeitstags.
 *
 * Gegenprobe: am Stand davor ist jeder Fall rot außer denen mit „bleibt gleich“.
 */
const oeffnen = async (page: Page, breite: number, rolle: string, mehr = '') => {
  await page.setViewportSize({ width: breite, height: 900 });
  await page.goto(`./?pfad=%2F&rolle=${encodeURIComponent(rolle)}${mehr}`);
  await expect(page.locator('[data-geladen="ja"]')).toBeAttached();
};
/** Die Aufgabe am ersten Einsatz und dieselbe unter „Danach“ (aufgeklappt) — dort steht in den Beispieldaten keine Notiz. */
const aufgaben = async (page: Page) => {
  await page.getByRole('region', { name: 'Danach' }).locator('.einsatz-klappzeile').first().click();
  return page.evaluate(() => {
    const erste = document.querySelector('.start-einsatz-erster .start-einsatz-aufgabe')!;
    const danach = erste.cloneNode(true) as HTMLElement;
    document.querySelector('.start-einsatz:not(.start-einsatz-erster)')!.append(danach);
    return [erste, danach].map((e) => {
      const s = getComputedStyle(e);
      return `${s.borderLeftWidth} ${s.paddingLeft} ${s.lineHeight} ${getComputedStyle(e.querySelector('b')!).fontWeight}`;
    });
  });
};

test('„Aufgabe“ unter „Danach“ steht am Handy wie am ersten Einsatz: ohne Strich (D1-B11)', async ({ page }) => {
  await oeffnen(page, 375, 'Mitarbeiter');
  expect(await aufgaben(page)).toEqual(['0px 0px 24px 400', '0px 0px 24px 400']);
});

test('bleibt gleich: ab dem Tablet trägt jede Aufgabe den Strich', async ({ page }) => {
  await oeffnen(page, 834, 'Mitarbeiter');
  expect(await aufgaben(page)).toEqual(['2px 16px 28px 500', '2px 16px 28px 500']);
});

/*
  Gegenprobe: mit V11 trugen Karte und Gruppe dieselbe Zeile (12 px, Versalien,
  Kreis, Linie) — der Kartentitel war nicht größer als sein Abschnitt (rot).
*/
test('Seite, Karte, Gruppe: jede Stufe ist deutlich, die Gruppe leise, ihre Zahl steht hinter dem Namen', async ({ page }) => {
  await oeffnen(page, 390, 'Administrator');
  const m = await page.evaluate(() => {
    const px = (w: string) => { const e = document.querySelector(w)!; return parseFloat(getComputedStyle(e).fontSize); };
    const stil = (w: string) => getComputedStyle(document.querySelector(w)!);
    return {
      stufen: [px('.seitenkopf h1'), px('.start-karte .titel-karte'), px('.start-abschnitt'), px('.start-abschnitt + ul li')],
      zahlAmTitel: document.querySelectorAll('.titel-karte .gruppe-zahl').length,
      versal: [...document.querySelectorAll('.titel-karte, .start-abschnitt')].filter((e) => getComputedStyle(e).textTransform !== 'none').length,
      schrift: [stil('.start-karte .titel-karte').fontFamily.includes('Serif'), stil('.start-abschnitt').fontFamily.includes('Serif')],
      ton: [stil('.start-karte .titel-karte').color, stil('.start-abschnitt').color],
      dahinter: [...document.querySelectorAll('.start-abschnitt')].map((h) => {
        const z = h.querySelector('.gruppe-zahl')!; const n = [...h.children].find((e) => e !== z)!;
        return z.getBoundingClientRect().left - n.getBoundingClientRect().right;
      }),
    };
  });
  expect(m.stufen).toEqual([28, 22, 15, 15]);
  expect(m.zahlAmTitel).toBe(0);
  expect(m.versal).toBe(0);
  expect(m.schrift).toEqual([true, false]);
  expect(m.ton[0]).not.toBe(m.ton[1]);
  expect(m.dahinter.length).toBeGreaterThan(1);
  for (const abstand of m.dahinter) { expect(abstand).toBeGreaterThanOrEqual(4); expect(abstand).toBeLessThanOrEqual(10); }
});

test('„und N weitere“: der Verweis trägt das „›“, der Knopf zum Aufklappen kein Zeichen (D1-A15)', async ({ page }) => {
  await oeffnen(page, 390, 'Geschäftsführung');
  const enden = await page.locator('.start-weiter').evaluateAll((alle) => alle.map((e) => ({ art: e.tagName, text: e.textContent, zeichen: getComputedStyle(e, '::after').content })));
  expect(enden.map((e) => e.art)).toContain('BUTTON');
  for (const e of enden) {
    expect(e.text).toMatch(/^(und \d+ weitere|\d+ weitere, die warten können)$/);
    expect(e.zeichen, e.art).toBe(e.art === 'A' ? '"\u00a0›"' : 'none');
  }
  await oeffnen(page, 390, 'Mitarbeiter');
  const link = page.locator('a.start-weiter').first();
  expect(await link.evaluate((e) => getComputedStyle(e, '::after').content)).toBe('"\u00a0›"');
});

test('„Startseite anpassen“: die Pfeile für die Folge haben den Radius der Knöpfe (D1-A11)', async ({ page }) => {
  await oeffnen(page, 390, 'Mitarbeiter');
  await page.locator('.start-kopf button[aria-haspopup="menu"]').click();
  await page.getByRole('menuitem', { name: /Startseite anpassen/ }).click();
  const pfeil = page.locator('.anpassen-pfeil').first();
  await expect(pfeil).toBeVisible();
  expect(await pfeil.evaluate((e) => { const s = getComputedStyle(e); return [s.borderTopLeftRadius, s.width, s.height]; })).toEqual(['12px', '44px', '44px']);
});

test('der laufende Arbeitstag hat im dunklen Satz eine helle Kontur; hell und Fläche bleiben gleich (D1-I9)', async ({ page }) => {
  await oeffnen(page, 390, 'Mitarbeiter', '&module=zeiterfassung.timer');
  await page.getByRole('button', { name: 'Arbeitstag starten' }).click();
  const karte = page.locator('.arbeitstag[data-stand="laeuft"]');
  await expect(karte).toBeVisible();
  const farben = async (satz: 'hell' | 'dunkel') => {
    await page.evaluate((s) => { if (s === 'dunkel') document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme; }, satz);
    return karte.evaluate((e) => {
      (e as HTMLElement).style.transition = 'none';
      const s = getComputedStyle(e);
      return [s.outlineColor, s.backgroundColor];
    });
  };
  expect(await farben('dunkel')).toEqual(['rgb(47, 90, 100)', 'rgb(10, 47, 56)']);
  expect(await farben('hell')).toEqual(['rgb(15, 60, 71)', 'rgb(15, 60, 71)']);
});

test('die Meta-Zeile zeigt im Supporteinblick am Handy, dass nur gelesen wird (G21)', async ({ page }) => {
  // Ein gewöhnlicher Werktag: an einem Feiertag steht sein Name in derselben Zeile (Fall darunter).
  await page.clock.setFixedTime(new Date('2026-11-25T09:00:00+01:00'));
  await oeffnen(page, 390, 'Administrator', '&fall=einblick');
  await expect(page.locator('.seitenkopf-meta')).toBeVisible();
  await expect(page.locator('.seitenkopf-meta')).toHaveText(/^Support \((lesend|mitarbeiten)\)$/);
  await oeffnen(page, 390, 'Administrator');
  // Ohne Einblick gibt es nichts zu sagen: Tag und Woche stehen über dem Titel (V11).
  await expect(page.locator('.seitenkopf-ort')).toHaveText(/KW \d+$/);
  await expect(page.locator('.seitenkopf-meta')).toHaveCount(0);
});

test('bleibt gleich: am Feiertag steht sein Name in der Meta-Zeile, im Supporteinblick dahinter', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-25T09:00:00+01:00'));
  await oeffnen(page, 390, 'Administrator', '&fall=einblick');
  await expect(page.locator('.seitenkopf-meta')).toHaveText(/^Support \((lesend|mitarbeiten)\)\s·\sChristtag$/);
  await oeffnen(page, 390, 'Administrator');
  await expect(page.locator('.seitenkopf-meta')).toHaveText('Christtag');
});
