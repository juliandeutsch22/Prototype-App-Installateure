import { expect, test, type Page } from '@playwright/test';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { adresse, hauptrolle, routenListe } from '../../tools/vorschau/routen.mjs';

/*
  DIE RANGFOLGE DER ÜBERSCHRIFTEN AUF JEDER SEITE (25.12.2026). „Die Hierarchie
  ist unklar und alles sieht gleich aus“: Blatt und Gruppe trugen seit V11
  dieselbe Zeile in 12 px, kleiner als der Inhalt darunter. Hier zählt, was der
  Browser zeichnet — auch auf Seiten, die später dazukommen (`routenListe`):

  1. Blatt 22 px in der Serife, Gruppe und Teil 15 px; keine Überschrift ist kleiner.
  2. Keine Versalien (E103).
  3. Die Zahl der Gruppe steht nie am Titel eines Blatts, und die Gruppe ist
     leiser als das Blatt: Unterschied aus Schrift, Größe und Ton.
  4. Keine Überschrift ist kleiner als der Text, der auf sie folgt.
  5. Die Beschriftung einer Feldgruppe (`.feld-legende`) ist keine Überschrift:
     sie sieht aus wie jede Feldbeschriftung und steht über Feldern.

  Gegenprobe: mit dem Stand davor ist jede Seite mit einer Karte rot (1 bis 3).
*/
type Route = { pfad: string; rollen: string[]; abfrage: Record<string, string> };

async function befunde(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const aus = new Set<string>();
    const px = (e: Element) => parseFloat(getComputedStyle(e).fontSize);
    const zeichnet = (e: Element) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && !e.closest('.sr-only, [aria-hidden="true"]') && getComputedStyle(e).visibility !== 'hidden';
    };
    /** Der Text einer Überschrift steht oft in einem Kind (Knopf, `span`): gemessen wird die größte Schrift darin. */
    const groesse = (h: Element) => {
      const lauf = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
      let g = 0;
      for (let t = lauf.nextNode(); t; t = lauf.nextNode()) if (t.textContent!.trim() && zeichnet(t.parentElement!)) g = Math.max(g, px(t.parentElement!));
      return g;
    };
    // Der Ton, den eine Feldbeschriftung trägt (`Field.tsx`), so wie ihn der Browser rechnet.
    const probe = document.body.appendChild(document.createElement('label'));
    probe.className = 'text-meta font-normal text-ink-muted';
    const beschriftung = getComputedStyle(probe).color;
    probe.remove();
    for (const h of document.querySelectorAll<HTMLElement>('.inhalt :is(h2, h3, h4, legend), [role="dialog"] :is(h2, h3, h4, legend)')) {
      // Rechtstexte und Belegvorschau sind Dokumente mit eigener Schrift.
      if (!zeichnet(h) || h.closest('.beleg, [data-beleg]')) continue;
      const g = groesse(h);
      if (!g) continue;
      if (h.matches('legend.feld-legende')) {
        const s = getComputedStyle(h);
        if (g !== 13 || s.fontWeight !== '400' || s.color !== beschriftung) aus.add(`Feldgruppe „${h.textContent!.trim().slice(0, 40)}“: ${g} px, ${s.fontWeight}, ${s.color} — nicht wie eine Feldbeschriftung`);
        continue;
      }
      const name = `${h.tagName.toLowerCase()} „${h.textContent!.trim().slice(0, 40)}“`;
      if (g < 15) aus.add(`${name}: ${g} px — kleiner als der Inhalt`);
      if (getComputedStyle(h).textTransform === 'uppercase') aus.add(`${name}: Versalien`);
      const imRand = h.closest('.akten-kontext, .beleg-kontext, .plattform-kontext, .schein-baustelle, .rechnungen-arbeit-zwei, [role="dialog"]');
      if (h.matches('.titel-karte')) {
        if (!imRand && (g !== 22 || !getComputedStyle(h).fontFamily.includes('Serif'))) aus.add(`${name}: Blatt in ${g} px ${getComputedStyle(h).fontFamily.split(',')[0]} statt 22 px Serife`);
        if (h.querySelector('.gruppe-zahl')) aus.add(`${name}: Blatt trägt das Zeichen der Gruppe`);
      } else if (h.closest('.abschnitt') || h.matches('.start-abschnitt')) {
        if (g !== 15) aus.add(`${name}: Gruppe in ${g} px statt 15`);
      }
      const danach = h.nextElementSibling;
      if (danach && !danach.matches('h1, h2, h3, h4') && zeichnet(danach) && !danach.querySelector('input, select, textarea, .lage-wert, .fenster-zahl')) {
        const t = groesse(danach);
        if (t > g) aus.add(`${name}: ${g} px, der Text danach ${t} px`);
      }
    }
    return [...aus];
  });
}

const TEILE = 6;
for (const breite of [390, 1440]) for (let teil = 0; teil < TEILE; teil++) {
  test(`Rangfolge der Überschriften bei ${breite} px, Teil ${teil + 1} von ${TEILE}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: breite, height: 900 });
    const routen = ((await routenListe()) as Route[]).filter((_, i) => i % TEILE === teil);
    expect(routen.length).toBeGreaterThan(3);
    const fehler: string[] = [];
    let ueberschriften = 0;
    for (const r of routen) {
      await page.goto(adresse(baseURL!, r, hauptrolle(r.rollen)), { waitUntil: 'networkidle' });
      await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 8000 }).catch(() => undefined);
      ueberschriften += await page.locator('.inhalt :is(h2, h3)').count();
      fehler.push(...(await befunde(page)).map((f) => `${r.pfad}: ${f}`));
    }
    expect(ueberschriften, 'misst die Prüfung überhaupt etwas?').toBeGreaterThan(5);
    expect(fehler).toEqual([]);
  });
}

/*
  DIE ZEILE IM LAGER (Rückmeldung am iPhone, 25.12.2026: „die Schriftgrößen
  sehen uneinheitlich und willkürlich aus“). Eine Zeile trägt zwei Größen: 15 px
  für Name und Menge, 13 px für alles, was sie begleitet — in EINER Schrift.
  Gegenprobe: vorher standen Menge und Artikelnummer in der breiteren
  IBM Plex Mono neben dem Namen, und die Auswahl des Orts war 48 px hoch.
*/
for (const breite of [390, 834, 1280]) test(`Lager bei ${breite} px: eine Schrift und zwei Größen je Zeile, Ort, Suche und Reiter gleich hoch`, async ({ page, baseURL }) => {
  await page.setViewportSize({ width: breite, height: 900 });
  await page.goto(adresse(baseURL!, { pfad: '/lager', abfrage: {} }, 'Administrator'));
  const name = page.getByRole('button', { name: 'Kupferrohr 22 mm, Stange 5 m, hart' });
  await expect(name).toBeVisible();
  const groessen = await page.locator('.zeile:has(.zeile-ziel)').evaluateAll((zeilen) => zeilen.map((z) => {
    const g = new Set<string>();
    const lauf = document.createTreeWalker(z, NodeFilter.SHOW_TEXT);
    for (let t = lauf.nextNode(); t; t = lauf.nextNode()) {
      const e = t.parentElement!;
      const k = e.getBoundingClientRect();
      if (t.textContent!.trim() && k.width > 2 && k.height > 2 && !e.closest('.sr-only')) g.add(`${getComputedStyle(e).fontFamily.split(',')[0].replace(/"/g, '')} ${getComputedStyle(e).fontSize}`);
    }
    return [...g].sort().reverse();
  }));
  expect(groessen.length).toBeGreaterThan(1);
  for (const g of groessen) expect(g).toEqual(['DM Sans 15px', 'DM Sans 13px']);
  const hoehen = await page.locator('.listenleiste').first().locator('select, .listenleiste-suche, .segment').evaluateAll((e) => e.map((x) => x.getBoundingClientRect().height));
  expect(hoehen).toEqual([44, 44, 44]);
});
