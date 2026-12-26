import { test, expect, type Page } from '@playwright/test';

/**
 * ZEILE UND FLUCHT AM BAUSTEIN (Durchsicht 23.11.2026, Paket 9 Schritt 4).
 *
 * Je Befund eine Messung im echten Browser gegen die Vorschau — jsdom rechnet
 * kein Layout. Gegenprobe: am Stand davor ist jeder Fall rot, mit dem Wert im
 * Namen der Prüfung; „bleibt gleich“ steht je Befund daneben.
 */
const G = 'Geschäftsführung';
const oeffnen = async (page: Page, pfad: string, breite: number, { rolle = 'Administrator', extra = '' } = {}) => {
  await page.setViewportSize({ width: breite, height: breite < 760 ? 844 : 1000 });
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=${encodeURIComponent(rolle)}${extra}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
};
/** Den Reiter wählen und seinen Inhalt abwarten: davor gilt noch der Inhalt des vorigen Reiters. */
const reiter = async (page: Page, name: string) => {
  await page.getByRole('tab', { name }).click();
  await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
};
/** Abstand der ersten Textkante eines Elements von der linken Kante seines Blatts. */
const einzug = (page: Page, waehler: string) => page.locator(waehler).locator('visible=true').first().evaluate((el) => {
  const r = document.createRange();
  r.selectNodeContents(el);
  return Math.round(r.getClientRects()[0].left - el.closest('.karte')!.getBoundingClientRect().left);
});

for (const [breite, soll] of [[390, 16], [834, 24], [1440, 24]] as const) {
  test(`V-1: der knappe Satz einer Gruppe steht auf der Flucht — ${breite} px (vorher ab dem Tablet 16)`, async ({ page }) => {
    await oeffnen(page, '/worksheets', breite);
    expect(await einzug(page, 'p.leer')).toBe(soll);
  });

  test(`D2-A5: „Weitere Kunden laden“ beginnt auf der Flucht — ${breite} px (vorher ab dem Tablet 16)`, async ({ page }) => {
    await oeffnen(page, '/customers', breite, { extra: '&bestand=gewachsen' });
    // Seit D2-B11 ein Weg am Listenende: erst das Geladene aufklappen, dann nachladen.
    await page.getByRole('button', { name: /^und \d+ weitere anzeigen$/ }).click();
    const abstand = await page.getByRole('button', { name: 'Weitere Kunden laden' }).evaluate((k) => Math.round(k.getBoundingClientRect().left - k.closest('.karte')!.getBoundingClientRect().left));
    expect(abstand).toBe(soll);
  });
}

test('das Zeichen vor einer zweizeiligen Anschrift bleibt so groß wie das vor der Telefonnummer (vorher 13 px)', async ({ page }) => {
  await oeffnen(page, '/customers/k1', 1440);
  const breiten = await page.locator('.akten-kontext .link-kontakt').evaluateAll((l) => l.map((a) => ({
    zeichen: Math.round(a.querySelector('svg')!.getBoundingClientRect().width),
  })));
  expect(breiten.length).toBeGreaterThan(2);
  expect(breiten.map((b) => b.zeichen)).toEqual(breiten.map(() => 16));
});

test('D2-A5: die Auswahl „Top“ der Liegenschaft steht über ihren Zeilen (vorher 8 px davor)', async ({ page }) => {
  await oeffnen(page, '/liegenschaften/l1', 1440, { rolle: G, extra: '&module=kunden.liegenschaften' });
  await reiter(page, 'Baustellen und Wartungen');
  const feld = page.locator('#l-top-filter');
  await expect(feld).toBeVisible();
  expect(await feld.evaluate((f) => Math.round(f.getBoundingClientRect().left - f.closest('.karte')!.getBoundingClientRect().left))).toBe(24);
});

test('V-1: auch „Deine erste Wartung.“ mit Zeichnung hält am Handy den Rand des Blatts (vorher 8 px)', async ({ page }) => {
  const rand = () => page.locator('.karte .lot-erstnutzung').first().evaluate((el) => Math.round(el.getBoundingClientRect().left - el.closest('.karte')!.getBoundingClientRect().left - el.closest('.karte')!.clientLeft + parseFloat(getComputedStyle(el).paddingLeft)));
  await oeffnen(page, '/wartungen', 390, { extra: '&bestand=leer' });
  expect(await rand()).toBe(16);
  // Bleibt gleich: bei den Rechnungen stand er schon richtig (E98) — einmal gerechnet, nicht doppelt.
  await oeffnen(page, '/invoices', 390, { extra: '&bestand=leer' });
  expect(await rand()).toBe(16);
});

test('V-2, D3-11: Kästchen und Schritt der Arbeitszeile auf der Flucht (vorher 20 und 16), 44 px Tastfläche', async ({ page }) => {
  await oeffnen(page, '/anforderungen', 1440);
  const messen = () => page.locator('.arbeitszeile:has(> .arbeitszeile-wahl):has(> .arbeitszeile-schritt)').first().evaluate((z) => {
    const b = z.closest('.karte')!.getBoundingClientRect();
    const q = (s: string) => z.querySelector(s)!.getBoundingClientRect();
    const wahl = q('.arbeitszeile-wahl');
    return {
      kaestchen: Math.round(q('.checkbox').left - b.left), schritt: Math.round(b.right - q('.arbeitszeile-schritt').right),
      wahl: [wahl.width, wahl.height], text: Math.round(q('.arbeitszeile-inhalt').left - q('.arbeitszeile-wahl').right),
    };
  });
  // Der Text behält seinen Abstand zum Kästchen: 12 px.
  expect(await messen()).toEqual({ kaestchen: 24, schritt: 24, wahl: [44, 44], text: 12 });
  // Bleibt gleich: am Handy eigene Regel — der Text über die volle Breite auf 16 px, die Zeichen darunter.
  await oeffnen(page, '/anforderungen', 390);
  const handy = await page.locator('.arbeitszeile:has(> .arbeitszeile-wahl)').first().evaluate((z) => {
    const b = z.closest('.karte')!.getBoundingClientRect();
    return { text: Math.round(z.querySelector('.arbeitszeile-inhalt')!.getBoundingClientRect().left - b.left), kaestchen: Math.round(z.querySelector('.checkbox')!.getBoundingClientRect().left - b.left) };
  });
  expect(handy).toEqual({ text: 16, kaestchen: 17 });
});

for (const breite of [390, 834]) {
  test(`D2-A1: ein Knopf im Kartenkopf liegt nie auf dem Titel — ${breite} px (vorher 10 px darüber)`, async ({ page }) => {
    await oeffnen(page, '/admin-projects/p1', breite, { rolle: G });
    await reiter(page, 'Scheine');
    const knopf = page.locator('.karte-kopf').getByRole('link', { name: 'Schein schreiben' });
    await expect(knopf).toBeVisible();
    const lage = await knopf.evaluate((k) => {
      const t = k.closest('.karte-kopf')!.querySelector('.titel-karte')!.getBoundingClientRect();
      const q = k.getBoundingClientRect();
      const kopf = k.closest('.karte-kopf')!.getBoundingClientRect();
      return { ueberdeckt: Math.max(0, Math.round(t.bottom - q.top)) * (q.left < t.right && q.top < t.bottom ? 1 : 0), ragtRaus: q.bottom > kopf.bottom + 0.5 };
    });
    expect(lage).toEqual({ ueberdeckt: 0, ragtRaus: false });
  });
}

test('D2-A1 bleibt gleich: ein Textverweis im Kartenkopf macht ihn nicht höher als einen Kopf ohne (72 px, E103)', async ({ page }) => {
  await oeffnen(page, '/customers/k1', 1440);
  const kopf = page.locator('.karte-kopf:has(a:not(.lot-knopf))').locator('visible=true').first();
  const masse = await kopf.evaluate((k) => ({ kopf: k.getBoundingClientRect().height, verweis: k.querySelector('a')!.getBoundingClientRect().height }));
  // Mit der Blattgröße 22 px (E103) ist jeder Kopf wieder drei Rasterzellen hoch, wie vor V11.
  expect(masse.kopf).toBe(72);
  expect(masse.verweis).toBeGreaterThanOrEqual(44);
});

for (const breite of [390, 1440]) {
  test(`D2-A6: ein Verweis als Wert macht die Angabe nicht höher — ${breite} px (vorher 48 statt 22), Tastfläche bleibt`, async ({ page }) => {
    await oeffnen(page, '/liegenschaften/l1', breite, { rolle: G, extra: '&module=kunden.liegenschaften' });
    await reiter(page, 'Stammdaten');
    const wert = page.locator('.akten-angaben dd:has(a)').locator('visible=true').first();
    await expect(wert).toBeVisible();
    const masse = await wert.evaluate((dd) => {
      const a = dd.querySelector('a')!;
      const hoehe = parseFloat(getComputedStyle(dd).lineHeight);
      const lauf = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
      const kanten: number[] = [];
      for (let n = lauf.nextNode(); n; n = lauf.nextNode()) { const r = document.createRange(); r.selectNodeContents(n); for (const q of r.getClientRects()) if (q.width > 4) kanten.push(q.top); }
      const zeilen = Math.round((Math.max(...kanten) - Math.min(...kanten)) / hoehe) + 1;
      return { wert: Math.round(dd.getBoundingClientRect().height), soll: zeilen * hoehe, verweis: a.getBoundingClientRect().height };
    });
    // So hoch wie derselbe Text ohne Verweis.
    expect(masse.wert).toBe(masse.soll);
    expect(masse.verweis).toBeGreaterThanOrEqual(44);
  });
}

test('D2-A6: auch im Auftragseingang (`beleg-angaben`): die Angabe neben dem Kunden steht auf derselben Höhe', async ({ page }) => {
  await oeffnen(page, '/eingaenge/e1', 1440, { rolle: G });
  const oben = await page.evaluate(() => {
    const dd = [...document.querySelectorAll('.beleg-inhalt .beleg-angaben dd')].slice(0, 2);
    return dd.map((d) => { const r = document.createRange(); r.selectNodeContents(d); return Math.round(Math.min(...[...r.getClientRects()].filter((q) => q.height < 30).map((q) => q.top))); });
  });
  expect(Math.abs(oben[0] - oben[1])).toBeLessThanOrEqual(1);
});

test('D2-A14: unter der letzten Zeile einer Akte keine Linie; dazwischen bleibt sie, die Höhe auch', async ({ page }) => {
  await oeffnen(page, '/admin-projects/p1', 1440);
  // Die Rechnungen der Baustelle: unter ihnen steht nichts mehr (in der Kundenakte folgen auf „Offen“ die Wartungen).
  const liste = page.locator('#b-rechnungen .akten-belege');
  const linien = await liste.evaluate((ul) => [...ul.querySelectorAll('.akten-belegzeile')].map((z) => {
    const s = getComputedStyle(z);
    return { farbe: s.borderBottomColor, breite: s.borderBottomWidth };
  }));
  expect(linien.length).toBeGreaterThan(1);
  expect(linien[linien.length - 1]).toEqual({ farbe: 'rgba(0, 0, 0, 0)', breite: '1px' });
  for (const l of linien.slice(0, -1)) expect(l.farbe).not.toBe('rgba(0, 0, 0, 0)');
  // Folgt etwas unter der Liste („Weitere … laden“), trennt die Linie.
  const mitFolge = await liste.evaluate((ul) => { ul.after(document.createElement('p')); return getComputedStyle(ul.querySelector('li:last-child > .akten-belegzeile')!).borderBottomColor; });
  expect(mitFolge).not.toBe('rgba(0, 0, 0, 0)');
});

for (const breite of [390, 834, 1440]) {
  test(`V-15: der Kopf der vier Akten endet auf einer Rasterlinie — ${breite} px (vorher 4 bis 12 px daneben)`, async ({ page }) => {
    const rest: Record<string, number> = {};
    for (const pfad of ['/user-mgmt/u1', '/customers/k1', '/quotes/q1', '/admin-projects/p1']) {
      await oeffnen(page, pfad, breite);
      rest[pfad] = await page.locator('.seitenkopf').evaluate((k) => Math.round(k.getBoundingClientRect().height * 10) / 10 % 24);
    }
    expect(rest).toEqual({ '/user-mgmt/u1': 0, '/customers/k1': 0, '/quotes/q1': 0, '/admin-projects/p1': 0 });
  });
}

test('D1-A1: das Wort der Wischaktion steht in einer Zeile (vorher „Lösche|n“), die Aktion bleibt 88 px breit', async ({ page }) => {
  await oeffnen(page, '/time', 390, { rolle: 'Mitarbeiter' });
  const m = await page.locator('.wisch-knopf').first().evaluate((k) => {
    const r = document.createRange();
    r.selectNodeContents(k);
    const q = r.getBoundingClientRect();
    const b = k.getBoundingClientRect();
    return { zeilen: r.getClientRects().length, breite: b.width, drin: q.left >= b.left && q.right <= b.right };
  });
  expect(m).toEqual({ zeilen: 1, breite: 88, drin: true });
});

test('D1-A3: im Blatt mit Titel 16 px Luft unter der Linie (vorher 0); „Mehr“ ohne Titel bleibt ohne', async ({ page }) => {
  await oeffnen(page, '/time', 390, { rolle: 'Mitarbeiter' });
  await page.locator('.daumen button').click();
  // Beide Formen des Blatts: ein Formular, das beim Drehen stehen bleibt, ist auch am Handy das Fenster (`auchBreit`).
  await expect(page.locator('.fenster-kopf + :is(.blatt-inhalt, .fenster-inhalt)')).toHaveCSS('padding-top', '16px');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.unten').getByRole('button', { name: /Mehr/ }).click();
  await expect(page.locator('.blatt-inhalt')).toHaveCSS('padding-top', '0px');
});

test('D3-9: eine Auswahl mit langem Namen bleibt im Blatt (vorher 234 px links hinaus)', async ({ page }) => {
  await oeffnen(page, '/anforderungen?reiter=einkauf', 390);
  const auswahl = page.locator('.zeile select');
  await expect(auswahl.first()).toBeVisible();
  for (const a of await auswahl.all()) {
    const lage = await a.evaluate((s) => { const q = s.getBoundingClientRect(); const b = s.closest('.karte')!.getBoundingClientRect(); return q.left >= b.left + 16 && q.right <= b.right - 15; });
    expect(lage).toBe(true);
  }
  // Bleibt gleich: ab dem Tablet rechts in der Zeile, in ihrer Breite.
  await oeffnen(page, '/anforderungen?reiter=einkauf', 834);
  expect(await auswahl.first().evaluate((s) => Math.round(s.closest('.karte')!.getBoundingClientRect().right - s.getBoundingClientRect().right))).toBeGreaterThan(24);
});

test('D3-15: ein Kennwert im Fenster hat eine Form — Lager wie Rechnung (vorher 22 px DM Sans neben 17 px Mono)', async ({ page }) => {
  const form = (waehler: string) => page.locator(waehler).first().evaluate((e) => { const s = getComputedStyle(e); return [s.fontSize, s.lineHeight, s.fontWeight, s.fontFamily.split(',')[0]]; });
  await oeffnen(page, '/lager', 1440);
  await page.locator('main .zeile .zeile-ziel').first().click();
  const lager = await form('.fenster-zahl dd');
  await oeffnen(page, '/invoices', 1440);
  await page.locator('main .zeile .zeile-ziel').first().click();
  expect(lager).toEqual(await form('.rechnung-stand-betrag'));
  // Bleibt gleich: der eine große Deckungsbeitrag der Nachkalkulation ist die Auskunft seines Fensters.
  await oeffnen(page, '/costing', 1440);
  await page.locator('main .zeile .zeile-ziel').first().click();
  expect((await form('.nachkalk-db'))[0]).toBe('24px');
});

for (const [breite, rand] of [[390, 16], [1440, 24]] as const) {
  test(`V-B10: die erste Spalte einer Tabelle im Blatt beginnt auf der Flucht, die letzte endet dort — ${breite} px (vorher 16 px dahinter)`, async ({ page }) => {
    await oeffnen(page, '/quotes/q1', breite);
    const m = await page.locator('.karte-koerper .tabelle').first().evaluate((t) => {
      const b = t.closest('.karte')!.getBoundingClientRect();
      const kante = (el: Element) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
      const kopf = [...t.querySelectorAll('thead th')];
      const summe = [...t.querySelectorAll('tfoot td.r')];
      return { links: Math.round(kante(kopf[0]).left - b.left), rechts: summe.map((s) => Math.round(b.right - kante(s).right)) };
    });
    expect(m.links).toBe(rand);
    // Rechtsbündig bleiben die Beträge untereinander — alle auf derselben Kante.
    for (const r of m.rechts) expect(Math.abs(r - rand)).toBeLessThanOrEqual(1);
  });
}

test('D1-I5: am Telefon bleibt die zuletzt getippte Zeile nicht getönt; mit der Maus tönt sie sich wie bisher', async ({ browser }) => {
  for (const [name, optionen, getoent] of [['Telefon', { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } }, false], ['Maus', { viewport: { width: 1440, height: 1000 } }, true]] as const) {
    const kontext = await browser.newContext(optionen);
    const page = await kontext.newPage();
    await page.goto(`${test.info().project.use.baseURL}?pfad=${encodeURIComponent('/customers')}&rolle=Administrator`, { waitUntil: 'networkidle' });
    const zeile = page.locator('.zeile-ganz').first();
    const vorher = await zeile.evaluate((z) => getComputedStyle(z).backgroundColor);
    await zeile.hover();
    await page.waitForTimeout(250);
    expect((await zeile.evaluate((z) => getComputedStyle(z).backgroundColor)) !== vorher, name).toBe(getoent);
    await kontext.close();
  }
});
