import { test, expect, type Locator, type Page } from '@playwright/test';
import { fensterSteht } from '../durchklick/helfer';

/**
 * MATERIAL IM BÜRO (Durchsicht 23.11.2026, Paket 16): Anforderungen, Lager,
 * Katalog einspielen — was sich nur im echten Browser messen lässt, gegen die
 * Vorschau mit `?fall=material` (jeder Stand einmal, ein Großhändler mit 46
 * Zeichen). Je Prüfung steht der Wert davor im Namen oder als Gegenprobe.
 */
const NAME_46 = 'Sanitär- und Heizungsgroßhandel Ostregion GmbH';
const ROHR = 'Kupferrohr 22 mm, Stange 5 m, hart';

const oeffnen = async (page: Page, pfad: string, breite: number) => {
  await page.setViewportSize({ width: breite, height: breite < 760 ? 844 : 1000 });
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Administrator&fall=material`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
};
/** Kein Element im Blatt steht rechts darüber hinaus (1 px Rundung) — die Wischaktionen liegen mit Absicht daneben. */
const ragtHinaus = (page: Page) => page.locator('main').evaluate((m) => [...m.querySelectorAll<HTMLElement>('.karte *')]
  .filter((e) => e.offsetParent && !e.closest('.sr-only, .wisch-aktionen') && getComputedStyle(e).position !== 'fixed')
  .filter((e) => e.getBoundingClientRect().right > e.closest('.karte')!.getBoundingClientRect().right + 1)
  .map((e) => `${e.className} „${e.textContent?.trim().slice(0, 60)}“`));

for (const breite of [390, 834, 1440]) {
  test(`D3-10: ein Großhändler mit 46 Zeichen bleibt im Blatt, im Fenster steht er ganz — ${breite} px`, async ({ page }) => {
    await oeffnen(page, '/anforderungen', breite);
    const zustand = page.locator('.arbeitszeile').getByText(NAME_46).locator('visible=true').first();
    await expect(zustand).toBeVisible();
    expect(await ragtHinaus(page)).toEqual([]);
    // Er passt, oder er endet mit Auslassung an der Flucht des Blatts — vorher lief er bei 390 px bis an die Kante und war dort abgeschnitten.
    const stand = await zustand.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      const zeile = el.closest('.arbeitszeile')!;
      const blatt = el.closest('.karte')!.getBoundingClientRect();
      let rechts = text.getBoundingClientRect().right;
      let auslassung = false;
      for (let e: Element | null = el; e && e !== zeile; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.overflowX !== 'visible' && e.getBoundingClientRect().right < rechts) { rechts = e.getBoundingClientRect().right; auslassung = s.textOverflow === 'ellipsis'; }
      }
      return { luft: blatt.right - rechts >= 15, ganz: auslassung || rechts === text.getBoundingClientRect().right };
    });
    expect(stand).toEqual({ luft: true, ganz: true });
    await page.locator('.arbeitszeile', { hasText: NAME_46 }).first().locator('.arbeitszeile-inhalt').click();
    const fenster = page.getByRole('dialog', { name: 'Anforderung' });
    await fensterSteht(fenster);
    const voll = fenster.getByText(NAME_46).first();
    await voll.scrollIntoViewIfNeeded();
    expect(await voll.evaluate((e) => ({ breite: e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline', auslassung: getComputedStyle(e).textOverflow }))).toEqual({ breite: true, auslassung: 'clip' });
  });
}

test('D3-P6: die Artikelnummer steht als Stempel am Namen — ganz, einzeilig und im Blatt, auch bei 375 px', async ({ page }) => {
  for (const pfad of ['/lager', '/lager?reiter=katalog']) {
    await oeffnen(page, pfad, 375);
    const stempel = page.locator('.zeile .zeile-nr');
    await expect(stempel.first()).toBeVisible();
    const masse = await stempel.evaluateAll((alle) => alle.map((s) => ({ zeilen: s.getClientRects().length, hoch: s.getBoundingClientRect().height < 26, ganz: s.scrollWidth <= s.clientWidth + 1 })));
    expect(masse.length).toBeGreaterThan(4);
    for (const m of masse) expect(m).toEqual({ zeilen: 1, hoch: true, ganz: true });
    expect(await ragtHinaus(page), pfad).toEqual([]);
  }
});

test('Artikelwahl am Handy: „Noch nicht im Lager“ nimmt dem Namen nicht die Breite (vorher brach er Buchstabe für Buchstabe)', async ({ page }) => {
  await oeffnen(page, '/lager', 390);
  await page.locator('.seitenkopf-aktion').getByRole('button', { name: 'Wareneingang' }).click();
  const wahl = page.getByRole('dialog', { name: 'Artikel wählen' });
  await fensterSteht(wahl);
  const zeile = wahl.getByRole('button', { name: /noch nicht im Lager/i });
  await expect(zeile).toBeVisible();
  const anteil = await zeile.evaluate((z) => z.querySelector('span')!.getBoundingClientRect().width / z.getBoundingClientRect().width);
  expect(anteil).toBeGreaterThan(0.7);
});

/** Lage des Fensters in jedem Bild, bis es ruht. */
const hoehenBisRuhe = (fenster: Locator) => fenster.evaluate(async (f) => {
  const hoehen: number[] = [];
  let ruhig = 0;
  while (ruhig < 30) {
    await new Promise<void>((los) => { requestAnimationFrame(() => los()); });
    const h = (f as HTMLElement).offsetHeight;
    ruhig = hoehen[hoehen.length - 1] === h && f.getAnimations({ subtree: true }).every((a) => a.playState !== 'running') ? ruhig + 1 : 0;
    hoehen.push(h);
  }
  return [...new Set(hoehen)];
});

test('Wareneingang: das Fenster kommt mit seinem Inhalt und wächst danach nicht mehr', async ({ page }) => {
  // Gegenprobe: am Stand davor öffnet es leer und wächst, sobald die offenen Bestellungen da sind.
  await page.route(/vorschau\/db\/(pg\/)?einkauf\.ts/, async (r) => {
    const a = await r.fetch();
    const quelle = await a.text();
    const spaeter = quelle.replace(/A\((D|[\w$]+)\.lieferungenFuer\(materialId\)\)/, (m) => `new Promise((f) => setTimeout(() => f(${m}), 900))`);
    expect(spaeter).not.toBe(quelle);
    await r.fulfill({ response: a, body: spaeter });
  });
  await oeffnen(page, '/lager', 390);
  await page.getByRole('button', { name: ROHR }).click();
  const artikel = page.getByRole('dialog', { name: 'Artikel' });
  await fensterSteht(artikel);
  const knopf = artikel.getByRole('button', { name: 'Wareneingang' });
  await knopf.click();
  await expect(knopf).toBeDisabled();
  const eingang = page.getByRole('dialog', { name: `Wareneingang: ${ROHR}` });
  await expect(eingang).toBeAttached();
  expect(await hoehenBisRuhe(eingang)).toHaveLength(1);
  await expect(eingang.getByRole('checkbox', { name: /^6 Stk für / })).toBeVisible();
});

for (const breite of [390, 834, 1440]) {
  test(`Katalog einspielen: Weg, Vorschau und Abschluss in jedem Schritt an ihrer Stelle — ${breite} px (D3-12, D3-C8)`, async ({ page }) => {
    await oeffnen(page, '/lager?reiter=import', breite);
    const weg = page.getByRole('list', { name: 'Katalog einspielen' });
    const lage = async () => {
      await expect(weg).toBeVisible();
      return weg.evaluate((w) => { const a = w.getBoundingClientRect(); const b = w.closest('.karte')!.getBoundingClientRect(); return [Math.round(a.left - b.left), Math.round(a.top - b.top), Math.round(a.width)]; });
    };
    const vorher = await lage();
    await expect(page.locator('nav.bereichs-reiter').getByRole('link', { name: 'Katalog' })).toHaveAttribute('aria-current', 'page');

    await page.getByLabel('Lieferant', { exact: true }).selectOption({ index: 2 });
    await page.locator('input[type=file]').setInputFiles('tools/vorschau/beispiele/katalog.001');
    await expect(page.getByRole('heading', { name: 'Probelauf' })).toBeVisible();
    expect(await lage()).toEqual(vorher);
    expect(await ragtHinaus(page)).toEqual([]);
    // Ab dem Tablet eine Tabelle, am Handy die Zeilen der übrigen Listen.
    await expect(page.locator('.import-vorschau')).toHaveCount(breite < 760 ? 0 : 1);
    await expect(page.getByText('Einheit weicht ab, bisher m')).toBeVisible();

    // Eine Zeile je Wert: bei 834 px brach „€ 40,00“ mitten in der Zahl. Nur die Bezeichnung darf umbrechen.
    if (breite >= 760) {
      const zeilen = await page.locator('.import-vorschau tbody td:not(:nth-child(2))').evaluateAll((alle) => alle.map((t) => { const r = document.createRange(); r.selectNodeContents(t.firstChild!); return new Set([...r.getClientRects()].map((q) => Math.round(q.top))).size; }));
      expect(Math.max(...zeilen)).toBe(1);
      // Und alle Spalten stehen im Blatt, auch am schmalsten Tablet: sonst fehlte rechts gerade der Preis.
      if (breite === 834) {
        await page.setViewportSize({ width: 760, height: 1000 });
        expect(await ragtHinaus(page)).toEqual([]);
        await page.setViewportSize({ width: breite, height: 1000 });
      }
    }

    // Der Abschluss: im Blatt, beide in einer Zeile, die Hauptaktion rechts an der Kante des Inhalts.
    const knopf = page.getByRole('button', { name: '6 Artikel übernehmen' });
    const abschluss = await knopf.evaluate((k) => {
      const v = [...k.parentElement!.children].find((c) => c.textContent === 'Verwerfen')!.getBoundingClientRect();
      const a = k.getBoundingClientRect();
      return { zeile: Math.abs(a.top - v.top) < 1, rechts: v.right < a.left, rand: Math.round(k.closest('.karte')!.getBoundingClientRect().right - a.right) };
    });
    expect(abschluss).toEqual({ zeile: true, rechts: true, rand: breite < 760 ? 16 : 24 });

    await knopf.click();
    await expect(page.getByRole('heading', { name: 'Übernommen', exact: true })).toBeVisible();
    expect(await lage()).toEqual(vorher);
    const [weiter, zuordnen] = await Promise.all(['Weiterer Katalog', 'Offene zuordnen'].map((name) => page.getByRole('button', { name }).boundingBox()));
    expect(Math.abs(weiter!.y - zuordnen!.y)).toBeLessThan(1);
  });
}

/*
  ZWEI GRÖSSEN JE ZEILE, IM GANZEN BEREICH (Rückmeldung am iPhone, 25.12.2026).
  `rangfolge.spec.ts` hält das für die Bestandszeile; hier dieselbe Regel für
  Katalog, Zählliste, Einspielen und Anforderungen — samt Stempel am Namen.
*/
for (const breite of [390, 1440]) {
  for (const [pfad, zeilen] of [
    ['/lager', '.zeile:has(.zeile-ziel)'],
    ['/lager?reiter=katalog', '.zeile:has(.zeile-ziel)'],
    ['/lager?reiter=zuordnen', '.zeile'],
    ['/lager/inventur/i1', '.zaehl-zeile'],
    ['/anforderungen', '.arbeitszeile'],
    ['/anforderungen?reiter=einkauf', '.zeile'],
    ['/anforderungen?reiter=retouren', '.zeile'],
    ['/anforderungen?reiter=erledigt', '.zeile'],
    ['/lager?reiter=inventur', '.zeile'],
  ] as const) {
    test(`Zeilen bei ${breite} px: 15 und 13 px in einer Schrift, nichts Drittes › ${pfad}`, async ({ page }) => {
      await oeffnen(page, pfad, breite);
      const zeile = page.locator('main').locator(zeilen);
      await expect(zeile.first()).toBeVisible();
      const arten = await zeile.evaluateAll((alle) => {
        const g = new Set<string>();
        for (const z of alle) {
          const lauf = document.createTreeWalker(z, NodeFilter.SHOW_TEXT);
          for (let t = lauf.nextNode(); t; t = lauf.nextNode()) {
            const e = t.parentElement!;
            const k = e.getBoundingClientRect();
            const s = getComputedStyle(e);
            if (t.textContent!.trim() && k.width > 2 && k.height > 2 && !e.closest('.sr-only')) g.add(`${s.fontFamily.split(',')[0].replace(/"/g, '')} ${s.fontSize}`);
          }
        }
        return [...g].sort().reverse();
      });
      expect(arten).toEqual(['DM Sans 15px', 'DM Sans 13px']);
    });
  }
}
