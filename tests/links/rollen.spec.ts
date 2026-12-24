import { test, expect, type Page } from '@playwright/test';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { adresse, hauptrolle, routenListe } from '../../tools/vorschau/routen.mjs';

/**
 * DIE ROLLE STIMMT, NICHT NUR DIE STUFE (Durchsicht 23.11.2026, Paket 9
 * Schritt 9; V-8, V-9, V-10). `schriftskala.spec.ts` prüft, dass jede Schrift
 * auf einer Stufe steht — ein Tabellenkopf mit 15 px bestand sie, denn 15 ist
 * eine Stufe, nur nicht seine. Hier je Rolle EIN Wert, auf jeder Route und in
 * den Fenstern der ersten Zeile und der Hauptaktion:
 *
 *   Tabellenkopf `th`          12 px
 *   Beschriftung `dt`          13 px
 *   Blatttitel `.titel-karte`  18 px
 *
 * Gegenprobe: ohne die Liste rot an genau den Stellen, die sie nennt (Lauf
 * vom 24.12.2026: sechs von acht Teilen).
 */
type Route = { pfad: string; rollen: string[]; abfrage: Record<string, string> };
type Fund = { rolle: string; px: number; wo: string };

/** Gewollt — bleibt. */
const GEWOLLT: { rolle: string; wo: RegExp; grund: string }[] = [
  { rolle: 'th', wo: /wochenplan/, grund: 'Köpfe der Wochenraster 13 px (E97: dichte Raster)' },
  { rolle: 'titel-karte', wo: /kontext/, grund: 'Kontextspalten: 12 px versal (E31, E92)' },
  { rolle: 'titel-karte', wo: /rückfrage/, grund: 'Titel einer Rückfrage: Gruppenstufe 16 px (Titelskala E-V2)' },
  { rolle: 'titel-karte', wo: /„Runde 4: Monat/, grund: 'Musterseite: Überschrift einer Gruppe von Beispielen, kein Blatt' },
  { rolle: 'dt', wo: /postenname/, grund: 'Name einer Zeile mit Betrag oder Menge daneben (Nachkalkulation, „Bestand je Ort“), keine Beschriftung über einem Wert' },
];
/** Offen — das Paket der Seite berichtigt sie und streicht den Eintrag. */
const OFFEN: { pfad: string; rolle: string; paket: string }[] = [
  ...['/accounting', '/accounting?ansicht=woche', '/accounting?firma=zeitMonatsabschluss'].map((pfad) => ({ pfad, rolle: 'th', paket: '19 (V-8): Tabelle der Projektauswertung' })),
  ...['/invoices', '/invoices?firma=rechnungsarten'].map((pfad) => ({ pfad, rolle: 'dt', paket: '15 (V-9): Rechnungsfenster' })),
  { pfad: '/assignments/woche?ansicht=monat', rolle: 'dt', paket: '17 (V-9): Einsatz-Vorschau des Monats' },
  { pfad: '/impressum', rolle: 'titel-karte', paket: '20 (V-10)' },
  { pfad: '/datenschutz', rolle: 'titel-karte', paket: '20 (V-10)' },
  { pfad: '/?fall=startpasswort', rolle: 'titel-karte', paket: '20: „Passwort vergeben“ auf der Willkommensseite' },
];

async function funde(page: Page): Promise<Fund[]> {
  return page.evaluate(() => {
    const aus: { rolle: string; px: number; wo: string }[] = [];
    const SOLL: [string, string, number][] = [['th', 'th', 12], ['dt', 'dt', 13], ['titel-karte', '.titel-karte', 18]];
    for (const [rolle, waehler, soll] of SOLL) for (const el of document.querySelectorAll<HTMLElement>(waehler)) {
      if (!el.textContent?.trim() || el.closest('.sr-only') || el.getBoundingClientRect().width < 2) continue;
      // Gemessen wird, was gezeichnet ist: die Schrift des Texts, nicht des leeren Kastens darum.
      const lauf = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let t = lauf.nextNode();
      while (t && !t.textContent!.trim()) t = lauf.nextNode();
      const px = parseFloat(getComputedStyle(t!.parentElement!).fontSize);
      if (px === soll) continue;
      const wo = [el.closest('table.wochenplan, .wp-huelle, table[aria-label^="Wochenplan"]') && 'wochenplan', el.closest('.akten-kontext, .beleg-kontext, .plattform-kontext') && 'kontext', el.closest('[role="dialog"]') && 'fenster',
        el.closest('.dialog, [role="alertdialog"]') && 'rückfrage', rolle === 'dt' && (el.closest('.nachkalk-posten') || el.parentElement?.querySelector('dd.zeile-wert')) && 'postenname'].filter(Boolean).join(' ');
      aus.push({ rolle, px, wo: `${wo} ${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/)[0]} „${el.textContent.trim().slice(0, 25)}“`.trim() });
    }
    return aus;
  });
}

const ruhig = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(250);
};

const TEILE = 8;
for (let teil = 0; teil < TEILE; teil++) {
  test(`Tabellenkopf 12, Beschriftung 13, Blatttitel 18 — Seiten und ihre Fenster, Teil ${teil + 1} von ${TEILE}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const routen = (await routenListe()) as Route[];
    const fehler = new Set<string>();
    const gefunden = new Set<number>();
    const besucht = new Set<string>();
    for (const [i, r] of routen.entries()) {
      if (i % TEILE !== teil) continue;
      const url = adresse(baseURL, r, hauptrolle(r.rollen));
      const abfrage = new URLSearchParams(r.abfrage).toString();
      const seite = abfrage ? `${r.pfad}?${abfrage}` : r.pfad;
      besucht.add(seite);
      for (const zustand of ['seite', 'zeile', 'haupt'] as const) {
        await page.goto(url, { waitUntil: 'networkidle' });
        await ruhig(page);
        if (zustand === 'seite') {
          await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('main details').forEach((d) => { d.open = true; }));
          for (const k of (await page.locator('main .ue-projekte button[aria-expanded="false"], main .karte button[aria-expanded="false"]:not([aria-haspopup])').all()).slice(0, 8)) await k.click({ timeout: 1500 }).catch(() => undefined);
        } else {
          const ziel = page.locator(zustand === 'zeile' ? 'main .zeile .zeile-ziel, main .mo-balken' : '.seitenkopf-rechts .daumen :is(button, a)').locator('visible=true').first();
          if (!(await ziel.count())) continue;
          await ziel.click({ timeout: 5000 }).catch(() => undefined);
        }
        await ruhig(page);
        for (const f of await funde(page)) {
          if (GEWOLLT.some((g) => g.rolle === f.rolle && g.wo.test(f.wo))) continue;
          const offen = OFFEN.findIndex((o) => o.pfad === seite && o.rolle === f.rolle);
          if (offen >= 0) gefunden.add(offen);
          else fehler.add(`${seite} (${zustand}): ${f.rolle} ${f.px} px — ${f.wo}`);
        }
      }
    }
    expect([...fehler]).toEqual([]);
    const nichtMehr = OFFEN.filter((o, i) => besucht.has(o.pfad) && !gefunden.has(i)).map((o) => `${o.pfad} ${o.rolle}: ${o.paket}`);
    expect(nichtMehr, 'berichtigte Stellen aus OFFEN streichen').toEqual([]);
  });
}
