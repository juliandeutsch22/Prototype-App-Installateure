import { test, expect } from '@playwright/test';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { tastflaechenMessen } from '../../tools/vorschau/messungen.mjs';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { adresse, hauptrolle, routenListe } from '../../tools/vorschau/routen.mjs';

/**
 * TASTFLÄCHE 44 PX AUF JEDER SEITE (Durchsicht 23.11.2026, Paket 9 Schritt 9;
 * V-5, E-V5). Bei 390 px, mit dem Finger, jede Route der Vorschau in ihrer
 * Hauptrolle und als Mitarbeiter, alles Aufklappbare offen. Gemessen wird, was
 * ein Tipp trifft (`messungen.mjs`, geprüft in `messskripte.spec.ts`): `label`
 * und Zeile zählen mit, Verdecktes und Abgeschnittenes nicht.
 *
 * Gegenprobe: ohne die Liste rot an „alle ausblenden“, „Im Plan ansehen“ und
 * den Kontaktzeilen; am Stand davor zusätzlich am Suchfeld der Listenleiste
 * (40 px, 13 Routen) und am Rückweg der Akten (38 px).
 */
type Meldung = { el: string; wb: number; wh: number; durch: string[]; ausnahme: string | null };
type Route = { pfad: string; rollen: string[]; abfrage: Record<string, string> };

/** Gewollt — bleibt. Knopf „klein“ und Monatsraster am Tablet nennt schon die Messung. */
const GEWOLLT: [RegExp, string][] = [
  [/^button\.kal-tag/, 'Kalendertag am Handy 41 × 68 px: sieben Spalten bei 390 px (E-V5)'],
  [/^button\.reaktion/, 'Reaktion an einer Nachricht 43 × 44 px'],
];
/** Offen — das Paket der Seite berichtigt sie und streicht den Eintrag. */
const OFFEN: { pfad: string; el: RegExp; paket: string }[] = [ // `pfad` samt Zustand der Vorschau (`?fall=…`)
  { pfad: '/time', el: /^button\.link "alle ausblenden"/, paket: '14 (V-5): 20 px hoch' },
  { pfad: '/vacations', el: /^a\.link "Im Plan ansehen"/, paket: '19 (V-5): Muster -my-3 py-3, keine Ausnahme „Fließtext“' },
  { pfad: '/customers', el: /^a\.inline-flex\.min-h-touch/, paket: '18: Kontaktdaten der Zeile, von der Zeilenkürzung abgeschnitten (25 bis 37 px)' },
  { pfad: '/admin-projects', el: /^a\.inline-flex\.min-h-touch/, paket: '18: dieselbe Stelle' },
  { pfad: '/my-schedule/mein', el: /^a\.inline-flex\.min-h-touch/, paket: '14: Adresse über Telefon, die Flächen überlappen (36 px)' },
  { pfad: '/?fall=faktor-einrichten', el: /^button\.-mx-2\.-my-3.*Authenticator/, paket: '20: „i“ bei der Zwei-Faktor-Einrichtung' },
  { pfad: '/?fall=supportband', el: /^button\.min-h-touch\.-my-2\.underline "Details"/, paket: '13: Supportband, 42 px breit' },
];

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const TEILE = 8;
for (let teil = 0; teil < TEILE; teil++) {
  test(`Jedes Ziel trifft der Finger auf 44 px — Seiten, Teil ${teil + 1} von ${TEILE}`, async ({ page, baseURL }) => {
    const routen = (await routenListe()) as Route[];
    expect(routen.length).toBeGreaterThan(70);
    const fehler: string[] = [];
    const gefunden = new Set<number>();
    const besucht = new Set<string>();
    for (const [i, r] of routen.entries()) {
      if (i % TEILE !== teil) continue;
      const abfrage = new URLSearchParams(r.abfrage).toString();
      const seite = abfrage ? `${r.pfad}?${abfrage}` : r.pfad;
      besucht.add(seite);
      for (const rolle of new Set([hauptrolle(r.rollen) as string, ...(r.rollen.includes('Mitarbeiter') ? ['Mitarbeiter'] : [])])) {
        await page.goto(adresse(baseURL, r, rolle), { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts.ready.then(() => true));
        await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 8000 }).catch(() => undefined);
        await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('main details').forEach((d) => { d.open = true; }));
        await page.waitForTimeout(250);
        for (const m of (await page.evaluate(tastflaechenMessen, {})) as Meldung[]) {
          const offen = OFFEN.findIndex((o) => o.pfad === seite && o.el.test(m.el));
          if (offen >= 0) { gefunden.add(offen); continue; }
          if (m.ausnahme || GEWOLLT.some(([el]) => el.test(m.el))) continue;
          fehler.push(`${seite} als ${rolle}: ${m.wb} × ${m.wh} ${m.el}`);
        }
      }
    }
    expect([...new Set(fehler)]).toEqual([]);
    // Eine berichtigte Stelle bleibt nicht als Ausnahme stehen.
    const nichtMehr = OFFEN.filter((o, i) => besucht.has(o.pfad) && !gefunden.has(i)).map((o) => `${o.pfad}: ${o.paket}`);
    expect(nichtMehr, 'berichtigte Stellen aus OFFEN streichen').toEqual([]);
  });
}
