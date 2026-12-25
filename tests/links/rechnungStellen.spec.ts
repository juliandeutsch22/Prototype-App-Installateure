import { test, expect, type Page } from '@playwright/test';
import { mittenImMonat } from './uhr';

/*
  RECHNUNG STELLEN UND KONTOAUSZUG AM BILD (Paket 15 der Durchsicht vom
  23.11.2026; D3-3, D3-2, D3-B19, D3-C4). Bis dahin stand am Tablet der Betrag
  einer Position rechts außerhalb des Blatts, und Zeilen, Summen und Zahlbetrag
  endeten an drei verschiedenen Kanten. Ob das stimmt, weiß nur der Browser:
  jsdom kennt keine Breiten.

  Gegenprobe: gegen den Stand vor dem Umbau rot — am Handy und am Tablet am
  Überlauf, am Schreibtisch an der Flucht, überall an der Schrift der Felder.
*/
const BREITEN = [375, 834, 1200, 1440];

async function oeffnen(page: Page, pfad: string, breite: number) {
  await page.setViewportSize({ width: breite, height: 1000 });
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=Administrator`);
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

/** Rechte Kante jedes Betrags, der allein in seinem Element steht — gemessen am gezeichneten Text, nicht am Kasten darum. */
const kanten = (page: Page, waehler: string) => page.locator(waehler).evaluateAll((alle) => alle.flatMap((el) => [el, ...el.querySelectorAll('*')])
  .filter((el) => el.childNodes.length > 0 && [...el.childNodes].every((k) => k.nodeType === 3) && /^−?€\s?[\d.\s]+,\d\d$/.test(el.textContent!.trim()) && el.getClientRects().length > 0)
  .map((el) => { const r = document.createRange(); r.selectNodeContents(el); return Math.round(r.getBoundingClientRect().right); }));

for (const breite of BREITEN) {
  test(`Rechnung stellen bei ${breite} px: nichts ragt hinaus, alle Beträge enden an einer Kante, Felder in 16 px`, async ({ page }) => {
    // Verrechnet wird, was im laufenden Monat gebucht ist: am Monatsersten wäre das eine Position.
    await mittenImMonat(page);
    await oeffnen(page, '/invoices', breite);
    await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).first().click();
    await page.locator('#invproj').selectOption('B-2026-0147');
    await page.getByRole('button', { name: 'Positionen zusammenstellen', exact: true }).click();
    const felder = page.locator('textarea.position-bezeichnung');
    await expect(felder.first()).toBeVisible();
    expect(await felder.count()).toBeGreaterThan(1);

    const tabelle = page.locator('table').filter({ has: felder }).first();
    const m = await tabelle.evaluate((t) => {
      const kasten = t.parentElement!.getBoundingClientRect();
      const drin = [...t.querySelectorAll<HTMLElement>('input, textarea, button, td')].filter((e) => e.getClientRects().length)
        .filter((e) => { const r = e.getBoundingClientRect(); return r.right > kasten.right + 1 || r.left < kasten.left - 14; })
        .map((e) => `${e.tagName} ${e.className}`);
      return {
        drin, seite: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        schrift: [...new Set([...t.querySelectorAll('input, textarea')].map((e) => getComputedStyle(e).fontSize))],
        abgeschnitten: [...t.querySelectorAll<HTMLInputElement>('input')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.value),
      };
    });
    expect.soft(m).toEqual({ drin: [], seite: 0, schrift: ['16px'], abgeschnitten: [] });

    const betraege = await kanten(page, 'main table td, main section[aria-label="Zahlung"] dd');
    expect(betraege.length).toBeGreaterThan(4);
    expect(Math.max(...betraege) - Math.min(...betraege), `Kanten ${betraege.join(', ')}`).toBeLessThanOrEqual(1);
  });

  test(`Kontoauszug bei ${breite} px: Beträge aller Gruppen enden an einer Kante, nichts ragt hinaus`, async ({ page }) => {
    await oeffnen(page, '/invoices/kontoauszug', breite);
    await page.locator('input[type=file]').first().setInputFiles('tools/vorschau/beispiele/kontoauszug.csv');
    await expect(page.getByRole('heading', { name: /^Zugeordnet/ })).toBeVisible();
    // Zugeklapptes hat keine Kante; die fremden Bewegungen zählen mit.
    await page.locator('main details').evaluateAll((alle) => { for (const d of alle as HTMLDetailsElement[]) d.open = true; });
    const kante = await kanten(page, 'main .zeile');
    expect(kante.length).toBeGreaterThan(3);
    expect(Math.max(...kante) - Math.min(...kante), `Kanten ${kante.join(', ')}`).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

/*
  TEILZAHLUNG AM SCHMALSTEN SCHREIBTISCH: die Maßlinie braucht den Platz, den
  die Spalte „fällig“ nähme — mit beiden wurde die Rechnungsnummer mitten in
  der Zahl abgeschnitten. Die Beispieldaten haben keine Teilzahlung; hier
  bekommt die erste Rechnung eine.
*/
test('Rechnungsliste bei 1200 px: neben der Maßlinie einer Teilzahlung bleibt die Nummer ganz, die Fälligkeit steht einmal da', async ({ page }) => {
  await page.route(/\/vorschau\/daten\.ts/, async (r) => {
    const antwort = await r.fetch();
    await r.fulfill({ response: antwort, body: `${await antwort.text()}\n;Object.assign(rechnungen[0], { paymentStatus: 'Teilbezahlt', bezahltBetrag: 7000, invoiceNumber: 'RE-2026-0231' });` });
  });
  await oeffnen(page, '/invoices', 1200);
  const zeile = page.locator('main .zeile', { hasText: 'RE-2026-0231' }).filter({ hasText: 'bezahlt' });
  await expect(zeile).toHaveCount(1);
  const ganz = await zeile.getByText('RE-2026-0231', { exact: true }).evaluate((el) => {
    const stempel = el.getBoundingClientRect();
    const kasten = el.closest('.zeile-text, .zeile-inhalt')?.getBoundingClientRect() ?? el.parentElement!.getBoundingClientRect();
    return { breite: el.scrollWidth <= el.clientWidth + 1, drin: stempel.right <= kasten.right + 1 };
  });
  expect(ganz).toEqual({ breite: true, drin: true });
  expect(await zeile.getByText(/^fällig /).evaluateAll((alle) => alle.filter((e) => e.getClientRects().length > 0).length)).toBe(1);
});
