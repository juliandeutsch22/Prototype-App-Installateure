import { test, expect, type Page } from '@playwright/test';

/**
 * DIE HÜLLE (Paket 13 der Durchsicht vom 23.11.2026): Seitenleiste, Suche,
 * Kopfinsel, „Neue Fassung“, Ziehen in Fenstern, „Mein Konto“.
 *
 * Gegenprobe: am Stand davor ist jeder Fall rot außer denen, die „bleibt
 * gleich“ heißen.
 */
const ROLLEN = ['Mitarbeiter', 'Verwaltung', 'Buchhaltung', 'Projektleiter', 'Geschäftsführung', 'Administrator'];
const oeffnen = async (page: Page, breite: number, hoehe: number, rolle: string, ziel = '/', mehr = '') => {
  await page.setViewportSize({ width: breite, height: hoehe });
  await page.goto(`./?pfad=${encodeURIComponent(ziel)}&rolle=${encodeURIComponent(rolle)}${mehr}`);
  await expect(page.locator('h1').first()).toBeVisible();
  // Hier wird gemessen: vor der Hausschrift steht die breitere Ersatzschrift da, und Zeilen brechen anders um.
  await page.evaluate(() => document.fonts.ready.then(() => true));
};

test.describe('Seitenleiste (D1-A19, D1-B13)', () => {
  test('bei 1.440 × 900 stehen Betrieb, Suche, alle Bereiche und die Person im Bild, im Profil der Rest — in jeder Rolle', async ({ page }) => {
    for (const rolle of ROLLEN) {
      await oeffnen(page, 1440, 900, rolle);
      const leiste = page.locator('aside.navi');
      for (const ziel of [
        leiste.getByText('Perl Installationen'),
        leiste.getByRole('button', { name: 'Suchen' }),
        leiste.getByRole('link', { name: /^(Einstellungen|Mein Konto)$/ }),
        leiste.getByRole('button', { name: /Profil öffnen/ }),
      ]) await expect(ziel, rolle).toBeInViewport({ ratio: 1 });
      // V11: keine Rolle muss am Schreibtisch in der Leiste rollen, um einen Bereich zu finden.
      expect(await page.locator('.navi-rollt').evaluate((n) => n.scrollHeight - n.clientHeight), rolle).toBeLessThanOrEqual(0);
      expect(await leiste.evaluate((n) => n.scrollHeight - n.clientHeight), rolle).toBe(0);
      await leiste.getByRole('button', { name: /Profil öffnen/ }).click();
      const profil = page.getByRole('dialog', { name: 'Profil' });
      for (const ziel of [
        profil.getByRole('button', { name: 'Problem melden', exact: true }),
        profil.getByRole('switch', { name: 'Dunkle Darstellung' }),
        profil.getByRole('button', { name: 'Abmelden', exact: true }),
        profil.getByRole('link', { name: 'Impressum' }),
      ]) await expect(ziel, rolle).toBeInViewport({ ratio: 1 });
    }
  });

  test('die Navigation rollt in sich, das Lot rollt mit, und wo es weitergeht, läuft die Kante aus', async ({ page }) => {
    // Bei 900 px passen seit V11 alle Bereiche; in einem niedrigen Fenster rollt die Navigation weiter.
    await oeffnen(page, 1440, 520, 'Administrator');
    const rollt = page.locator('.navi-rollt');
    await expect(rollt).toHaveAttribute('data-mehr-unten', '');
    await expect(rollt).not.toHaveAttribute('data-mehr-oben', '');
    const abstand = () => page.evaluate(() => {
      const mitte = (w: string) => { const q = document.querySelector(w)!.getBoundingClientRect(); return q.top + q.height / 2; };
      return Math.abs(mitte('.navi-blei') - mitte('aside .navi-punkt-aktiv'));
    });
    expect(await abstand()).toBeLessThanOrEqual(1);
    await rollt.evaluate((n) => { n.scrollTop = n.scrollHeight; });
    await expect(rollt).toHaveAttribute('data-mehr-oben', '');
    await expect(rollt).not.toHaveAttribute('data-mehr-unten', '');
    expect(await abstand()).toBeLessThanOrEqual(1);
    await expect(page.locator('aside').getByRole('link', { name: 'Einstellungen', exact: true })).toBeInViewport({ ratio: 1 });
  });

  test('wer unten in der Liste ankommt, sieht den aktiven Punkt; ein Klick auf einen sichtbaren verschiebt nichts', async ({ page }) => {
    await oeffnen(page, 1440, 520, 'Administrator', '/lager');
    await expect(page.locator('aside .navi-punkt-aktiv')).toBeInViewport({ ratio: 1 });
    await oeffnen(page, 1440, 900, 'Administrator');
    const stand = () => page.locator('.navi-rollt').evaluate((n) => n.scrollTop);
    await page.locator('aside').getByRole('link', { name: /^Aufträge/ }).click();
    await expect(page.locator('aside .navi-punkt-aktiv')).toHaveText(/Aufträge/);
    expect(await stand()).toBe(0);
  });

  test('ein Klick auf das Wort schaltet mit', async ({ page }) => {
    await oeffnen(page, 1440, 900, 'Mitarbeiter');
    await page.locator('aside').getByRole('button', { name: /Profil öffnen/ }).click();
    const profil = page.getByRole('dialog', { name: 'Profil' });
    const schalter = profil.getByRole('switch', { name: 'Dunkle Darstellung' });
    await expect(schalter).not.toBeChecked();
    await profil.getByText('Dunkle Darstellung', { exact: true }).click();
    await expect(schalter).toBeChecked();
  });

  test('bleibt gleich: auf einem sehr niedrigen Fenster bleibt alles erreichbar, die ganze Leiste rollt', async ({ page }) => {
    await oeffnen(page, 1440, 480, 'Administrator');
    for (const ziel of [
      page.locator('aside').getByRole('link', { name: 'Einstellungen', exact: true }),
      page.locator('aside').getByRole('button', { name: /Profil öffnen/ }),
    ]) {
      await ziel.scrollIntoViewIfNeeded();
      await expect(ziel).toBeInViewport({ ratio: 1 });
    }
  });
});

test.describe('„Mein Konto“ überall mit Person (D1-B14, D1-I18)', () => {
  const ZEICHEN = '[data-symbol="/settings/meldungen"]';
  test('wer nur sein Konto hat: Seitenleiste, Blatt „Mehr“, Profil und Suche nennen es gleich', async ({ page }) => {
    await oeffnen(page, 1440, 900, 'Mitarbeiter');
    await expect(page.locator('aside').getByRole('link', { name: 'Mein Konto', exact: true }).locator(ZEICHEN)).toBeVisible();
    await expect(page.locator('aside').getByRole('link', { name: 'Einstellungen', exact: true })).toHaveCount(0);
    await page.keyboard.press('Control+k');
    const suche = page.getByRole('dialog', { name: 'Suchen oder springen' });
    await expect(suche.getByRole('option', { name: 'Mein Konto' })).toHaveCount(1);
    // Wer noch nach dem alten Namen sucht, findet es weiter.
    await suche.getByRole('combobox').fill('Einstell');
    await expect(suche.getByRole('option', { name: 'Mein Konto' })).toHaveCount(1);

    await oeffnen(page, 390, 844, 'Mitarbeiter');
    await page.locator('.unten').getByRole('button', { name: /^Mehr/ }).click();
    await expect(page.getByRole('dialog', { name: 'Weitere Bereiche' }).getByRole('link', { name: 'Mein Konto' }).locator(ZEICHEN)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Profil öffnen/ }).first().click();
    const profil = page.getByRole('dialog', { name: 'Profil' });
    await expect(profil.getByRole('link', { name: 'Mein Konto' }).locator(ZEICHEN)).toBeVisible();
    for (const n of ['App erneuern']) await expect(profil.getByRole('button', { name: n })).toBeVisible();
    await expect(profil.getByText(/^Fassung /)).toBeVisible();
    await expect(profil.getByRole('link', { name: 'Datenschutz' })).toBeVisible();
  });

  test('bleibt gleich: Leitung und Buchhaltung sehen „Einstellungen“', async ({ page }) => {
    for (const rolle of ['Buchhaltung', 'Geschäftsführung']) {
      await oeffnen(page, 1440, 900, rolle);
      await expect(page.locator('aside').getByRole('link', { name: 'Einstellungen', exact: true })).toHaveCount(1);
    }
  });
});

test.describe('Suche am Handy als Blatt von oben (D1-C8)', () => {
  test.use({ hasTouch: true });
  test('sie liegt an der Stelle der Kopfinsel, das Feld hat im selben Zug den Fokus, „Abbrechen“ schließt', async ({ page }) => {
    await oeffnen(page, 390, 844, 'Mitarbeiter');
    const insel = await page.locator('.kopfzeile').boundingBox();
    // Das Suchfenster kommt nach dem ersten Bild; danach zählt der eine Tipp.
    await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => /\/Suchfenster\b/.test(r.name) && (r as PerformanceResourceTiming).responseEnd > 0));
    await expect(async () => {
      const imZug = await page.evaluate(async () => {
        document.querySelector<HTMLButtonElement>('.kopfzeile-suche')!.click();
        await Promise.resolve();
        return document.activeElement?.getAttribute('role');
      });
      expect(imZug).toBe('combobox');
    }).toPass({ timeout: 10_000 });
    const fenster = page.getByRole('dialog', { name: 'Suchen oder springen' });
    await expect.poll(async () => { const b = (await fenster.boundingBox())!; return [b.x, b.y, b.width].map(Math.round); })
      .toEqual([insel!.x, insel!.y, insel!.width].map(Math.round));
    expect(await fenster.evaluate((f) => getComputedStyle(f).borderTopLeftRadius)).toBe('24px');
    await expect(fenster.locator('.such-lupe')).toBeVisible();
    // Neben „Abbrechen“ steht der Platzhalter ganz da, auch auf dem schmalsten Handy.
    await page.setViewportSize({ width: 360, height: 780 });
    const platz = await fenster.locator('.suchfeld').evaluate((f: HTMLInputElement) => {
      const st = getComputedStyle(f);
      const stift = document.createElement('canvas').getContext('2d')!;
      stift.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
      return f.clientWidth - stift.measureText(f.placeholder).width;
    });
    expect(platz).toBeGreaterThanOrEqual(0);
    await page.setViewportSize({ width: 390, height: 844 });
    // Die Liste endet über dem unteren Rand; mit offener Tastatur (`--sicht-hoehe`) über ihr.
    // Erst ihr eigenes Messen nach dem Umstellen abwarten, sonst überschreibt es den Wert der Prüfung.
    await expect.poll(() => fenster.evaluate((f) => f.style.getPropertyValue('--sicht-hoehe'))).toBe('844px');
    await fenster.evaluate((f) => f.style.setProperty('--sicht-hoehe', '430px'));
    const unten = await fenster.evaluate((f) => f.getBoundingClientRect().bottom);
    expect(unten).toBeLessThanOrEqual(430);
    expect(unten).toBeGreaterThan(400);
    await fenster.getByRole('button', { name: 'Abbrechen', exact: true }).tap();
    await expect(fenster).toHaveCount(0);
  });

  test('bleibt gleich: am Schreibtisch das Fenster in der Mitte ohne „Abbrechen“, Strg+K, Gruppen, Pfeiltasten und Esc', async ({ page }) => {
    await oeffnen(page, 1440, 900, 'Administrator');
    await page.keyboard.press('Control+k');
    const fenster = page.getByRole('dialog', { name: 'Suchen oder springen' });
    await expect(fenster.getByRole('combobox')).toBeFocused();
    const b = (await fenster.boundingBox())!;
    expect([Math.round(b.x + b.width / 2), Math.round(b.width)]).toEqual([720, 560]);
    await expect(fenster.getByRole('button', { name: 'Abbrechen' })).toBeHidden();
    await expect(fenster.getByRole('group', { name: 'Aktionen' })).toBeVisible();
    await expect(fenster.getByRole('group', { name: 'Seiten' })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(fenster.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(fenster).toHaveCount(0);
  });
});

test.describe('Der Titel schrumpft in die Kopfinsel (D1-I3)', () => {
  const einmal = (page: Page) => page.evaluate(() => {
    const satz = document.querySelector('.kopfzeile-titel-satz');
    const a = satz?.getAnimations()[0];
    const bilder = (a?.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
    return { dauer: a?.effect?.getTiming().duration ?? null, von: String(bilder[0]?.transform ?? ''), eigenschaften: [...new Set(bilder.flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)).sort() };
  });
  const rollen = async (page: Page) => {
    await oeffnen(page, 390, 844, 'Mitarbeiter', '/time');
    await expect(page.locator('#meine-eintraege li.zeile').first()).toBeVisible();
    // Angehalten im ersten Bild: sonst wäre die Bewegung unter Last schon vorbei, bis die Prüfung hinsieht.
    await page.addStyleTag({ content: '.kopfzeile-titel-satz, .marke-kopf { animation-play-state: paused !important; }' });
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect(page.locator('.kopfzeile-titel')).toHaveText('Zeiterfassung');
  };

  test('aus der Größe über dem Inhalt, 160 ms, nur Lage, Größe und Deckkraft — und vorgelesen wird er nicht noch einmal', async ({ page }) => {
    await rollen(page);
    expect(await einmal(page)).toEqual({ dauer: 160, von: 'translateY(12px) scale(1.75)', eigenschaften: ['opacity', 'transform'] });
    await expect(page.locator('.kopfzeile-titel')).toHaveAttribute('aria-hidden', 'true');
    // Zurückgerollt blendet der Betrieb ein; beim Laden stand er ohne Bewegung da.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator('.kopfzeile .marke-kopf')).toBeVisible();
    expect(await page.locator('.kopfzeile .marke-kopf').evaluate((e) => getComputedStyle(e).animationName)).toBe('kopf-marke-ein');
  });

  test('mit „Bewegung reduzieren“ steht er sofort da', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await rollen(page);
    expect((await einmal(page)).dauer).toBeNull();
    expect(await page.locator('.kopfzeile-titel-satz').evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
  });
});

test.describe('„Neue Fassung“ deckt die Fußinsel nicht (D1-A20)', () => {
  /** Dieselbe Klasse wie `NeueFassung.tsx`; auslösen lässt sie sich in der Vorschau nicht (kein Service Worker). */
  const lage = (page: Page) => page.evaluate(() => {
    const leiste = document.createElement('div');
    leiste.className = 'neue-fassung';
    leiste.textContent = 'Eine neue Fassung der App steht bereit.';
    document.body.append(leiste);
    const q = leiste.getBoundingClientRect();
    const insel = document.querySelector('.unten')!.getBoundingClientRect();
    const s = getComputedStyle(leiste);
    return { links: Math.round(q.left), rechts: Math.round(innerWidth - q.right), luft: Math.round((insel.height ? insel.top : innerHeight) - q.bottom), rund: s.borderTopLeftRadius, ebene: Number(s.zIndex) };
  });
  test('am Handy steht sie 8 px über der Insel, mit derselben Luft und Rundung', async ({ page }) => {
    await oeffnen(page, 390, 844, 'Mitarbeiter');
    expect(await lage(page)).toEqual({ links: 8, rechts: 8, luft: 8, rund: '24px', ebene: 30 });
  });
  test('zwischen 640 und 759 px gibt es die Insel noch — auch dort darüber', async ({ page }) => {
    await oeffnen(page, 700, 900, 'Mitarbeiter');
    expect((await lage(page)).luft).toBe(8);
  });
  test('ab dem Tablet bleibt sie rechts unten, unter Fenstern und Rückfragen (Ebene 40 und 50)', async ({ page }) => {
    await oeffnen(page, 834, 1112, 'Mitarbeiter');
    expect(await lage(page)).toMatchObject({ rechts: 16, luft: 16, rund: '16px', ebene: 30 });
  });
});

test.describe('Ziehen zum Aktualisieren im Fenster (D1-I11)', () => {
  test.use({ hasTouch: true });
  const alsApp = (page: Page) => page.addInitScript(() => {
    const echt = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q.includes('display-mode: standalone') ? { ...echt(q), matches: true, media: q } as MediaQueryList : echt(q));
    const w = window as unknown as { aktualisiert: number };
    w.aktualisiert = 0;
    window.addEventListener('senklot:aktualisieren', () => { w.aktualisiert += 1; });
  });
  const anzahl = (page: Page) => page.evaluate(() => (window as unknown as { aktualisiert: number }).aktualisiert);
  const ziehen = (page: Page, waehler: string) => page.evaluate((w) => {
    const el = document.querySelector(w)!;
    const q = el.getBoundingClientRect();
    const x = q.left + q.width / 2;
    const senden = (art: string, y: number) => {
      const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent(art, { bubbles: true, cancelable: true, touches: art === 'touchend' ? [] : [t], changedTouches: [t] }));
    };
    senden('touchstart', q.top + 5);
    for (let i = 1; i <= 6; i += 1) senden('touchmove', q.top + 5 + i * 30);
    senden('touchend', q.top + 185);
  }, waehler);

  test('ein Seitenfenster mit Liste holt nach — das Zeichen steht über dem Fenster', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Touch-Ereignisse aus dem Skript gibt es nur in Chromium.');
    await alsApp(page);
    await oeffnen(page, 834, 1112, 'Mitarbeiter');
    await page.evaluate(() => {
      // Ein Fenster, wie `BottomSheet` es zeichnet: Zeilen, kein Feld.
      const f = document.createElement('div');
      f.innerHTML = '<div class="schleier"><div class="fenster" role="dialog" aria-modal="true" aria-label="Probe"><ul><li class="zeile" id="probe-zeile">Zeile</li></ul></div></div>';
      document.body.append(f);
    });
    await ziehen(page, '#probe-zeile');
    expect(await anzahl(page)).toBe(1);
    const zeichen = page.getByRole('status', { name: 'Wird aktualisiert' });
    await expect(zeichen).toBeVisible();
    const [z, f] = await page.evaluate(() => ['.ziehen-aktualisieren', '.fenster'].map((w) => { const q = document.querySelector(w)!.getBoundingClientRect(); return q.left + q.width / 2; }));
    expect(Math.abs(z - f)).toBeLessThanOrEqual(1);
  });

  test('bleibt gleich: nie in einem Fenster mit Eingabefeld und nie am Handy, wo der Zug das Blatt schließt', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Touch-Ereignisse aus dem Skript gibt es nur in Chromium.');
    await alsApp(page);
    await oeffnen(page, 834, 1112, 'Mitarbeiter', '/nachrichten');
    await page.getByRole('button', { name: 'Neue Nachricht' }).first().click();
    const neu = page.getByRole('dialog', { name: 'Neue Nachricht' });
    await expect(neu.locator('input').first()).toBeVisible();
    await ziehen(page, '[aria-modal="true"] input');
    expect(await anzahl(page)).toBe(0);
    await oeffnen(page, 390, 844, 'Mitarbeiter');
    await page.evaluate(() => {
      const f = document.createElement('div');
      f.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Probe"><ul><li class="zeile" id="probe-zeile">Zeile</li></ul></div>';
      document.body.prepend(f);
    });
    await ziehen(page, '#probe-zeile');
    expect(await anzahl(page)).toBe(0);
  });
});

for (const [name, fall, satz] of [['Keine Verbindung', 'offline', 'Keine Verbindung'], ['Einblick', 'einblick', 'nur lesend']] as const) {
  test(`Band „${name}“: das Zeichen steht neben dem Satz, nicht allein darüber (D1-T22)`, async ({ page }) => {
    await oeffnen(page, 375, 812, 'Mitarbeiter', '/', `&fall=${fall}`);
    const lage = await page.getByRole('status').filter({ hasText: satz }).evaluate((band) => {
      const z = band.querySelector('svg')!.getBoundingClientRect();
      const text = document.createTreeWalker(band, NodeFilter.SHOW_TEXT).nextNode()!;
      const s = text.parentElement!.getBoundingClientRect();
      return { daneben: z.right <= s.left, aufDerHoehe: z.top >= s.top - 1 && z.bottom <= s.bottom + 1 };
    });
    expect(lage).toEqual({ daneben: true, aufDerHoehe: true });
  });
}
