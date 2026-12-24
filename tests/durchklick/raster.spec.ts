import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { admin, BAUSTELLE, BETRIEB, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung } from './helfer';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { routenListe } from '../../tools/vorschau/routen.mjs';

/**
 * RASTER UND BLÄTTER (E33, 01.11.2026): jedes Blatt liegt mit Ober-, Unter-,
 * linker und rechter Kante auf einer Linie des Rasters — auf jeder Seite, am
 * Handy, am Tablet und am Schreibtisch. Gemessen wird im echten Browser, denn
 * die Lage entsteht erst beim Zeichnen; der Taktgeber (`lib/takt.ts`) rundet
 * Abstand und Höhe auf ganze Zellen.
 *
 * Ohne Taktgeber lagen auf Baustellen und Start 10 von 11 Linien neben dem
 * Raster (Messung vom 01.11.2026); diese Prüfung schlägt dann fehl.
 */

/** Dieselbe Auswahl wie `TAKT_SELEKTOR` in `src/lib/takt.ts`. */
const BLAETTER =
  ".inhalt .karte:not(.karte .karte):not(:is(.fenster, .fenster-breit, .blatt, [role='dialog'], .akten-kontext, .beleg-kontext) .karte), .inhalt :is(.ue-liste, .ue-liste-woche, .ue-vergleich, .lot-einrichtung), .inhalt .monatskalender:not(:is(.karte, .fenster, .fenster-breit, .blatt, [role='dialog']) .monatskalender), .inhalt :is(.akten-kontext, .beleg-kontext)";

interface Kante { blatt: string; kante: string; abstand: number }

/** Wie weit liegt jede Kante jedes Blatts neben der nächsten Rasterlinie? */
async function kanten(page: Page): Promise<{ anzahl: number; daneben: Kante[] }> {
  // Der Taktgeber rechnet je Bild nach; zwei Bilder abwarten.
  // Erst wenn die Schriften da sind, steht der Text fest — danach richtet der Taktgeber neu aus (V10).
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => new Promise((fertig) => requestAnimationFrame(() => requestAnimationFrame(fertig))));
  return page.evaluate((auswahl) => {
    const flaeche = document.querySelector<HTMLElement>('.hauptflaeche')!;
    const r = flaeche.getBoundingClientRect();
    const [px, py] = getComputedStyle(flaeche).backgroundPosition.split(' ').map(parseFloat);
    const neben = (wert: number, ursprung: number) => {
      const rest = ((Math.round(wert - ursprung) % 24) + 24) % 24;
      return rest > 12 ? rest - 24 : rest;
    };
    const daneben: { blatt: string; kante: string; abstand: number }[] = [];
    const blaetter = [...document.querySelectorAll<HTMLElement>(auswahl)].filter((b) => b.getBoundingClientRect().height > 0);
    for (const b of blaetter) {
      const q = b.getBoundingClientRect();
      const name = `${b.className.toString().split(' ').slice(0, 3).join('.')} „${(b.textContent ?? '').trim().slice(0, 30)}“`;
      /*
        AM HANDY NUTZT DAS BLATT DIE GANZE SPALTE (14.11.2026, `lib/takt.ts`):
        links und rechts gleich weit vom Rand statt 16/38 px. Die rechte Kante
        liegt dort deshalb bewusst nicht auf einer Linie; dafür prüft der
        eigene Test unten die gleichen Ränder.
      */
      const handy = window.matchMedia('(max-width: 759px)').matches;
      for (const [kante, wert, ursprung] of ([
        ['oben', q.top, r.top + py], ['unten', q.bottom, r.top + py], ['links', q.left, r.left + px], ['rechts', q.right, r.left + px],
      ] as const).filter(([k]) => !(handy && k === 'rechts'))) {
        const abstand = neben(wert, ursprung);
        if (abstand !== 0) daneben.push({ blatt: name, kante, abstand });
      }
    }
    return { anzahl: blaetter.length, daneben };
  }, BLAETTER);
}

const BREITEN = [
  { name: 'Schreibtisch', width: 1440, height: 900 },
  { name: 'Tablet', width: 834, height: 1112 },
  { name: 'Handy', width: 390, height: 844 },
];

/*
  DREI STELLEN LIEGEN NEBEN DEM RASTER (V-3) und werden von ihrem Seitenpaket
  berichtigt — bis dahin stehen sie hier genau: Breite, Seite, Kante, Pixel.
  Jede andere Kante ist rot; ist eine Stelle berichtigt, ist die Prüfung rot,
  bis ihr Eintrag gestrichen ist.
*/
const OFFEN: Record<string, string> = {
  'Schreibtisch /invoices links -2': 'Paket 15: Abstand der beiden Arbeitskarten 20 statt 24 px (`.rechnungen-arbeit`, E98)',
  'Schreibtisch /invoices rechts +2': 'Paket 15: dieselbe Stelle, linke Karte',
  'Schreibtisch /assignments/tag links +10': 'Paket 17: Fünftel der Spalte sind keine ganzen Zellen (`lg:grid-cols-5 lg:gap-x-9`, E24)',
  'Schreibtisch /assignments/tag rechts -2': 'Paket 17: dieselbe Stelle, der Kalender links',
  'Schreibtisch /worksheet rechts +8': 'Paket 14: `.formular` ist 560 px = 23⅓ Zellen breit',
  'Tablet /worksheet rechts +8': 'Paket 14: dieselbe Stelle',
};

/** Jede Seite der Navigation, die die Geschäftsführung ohne zugeschaltetes Modul sieht, dazu die Akten und Seiten ohne Menüpunkt. */
async function seiten(): Promise<string[]> {
  const { data: kunde } = await admin.from('customers').select('id').eq('company_id', BETRIEB).limit(1).single();
  const { data: baustelle } = await admin.from('projects').select('id').eq('company_id', BETRIEB).limit(1).single();
  const liste = (await routenListe()) as { pfad: string; rollen: string[]; abfrage: Record<string, string>; quelle: string }[];
  const navigation = liste.filter((r) => r.quelle === 'navigation' && r.rollen.includes('Geschäftsführung') && Object.keys(r.abfrage).length === 0).map((r) => r.pfad);
  return [...new Set([...navigation, '/worksheet', '/invoices/kontoauszug', `/admin-projects/${baustelle!.id}`, `/customers/${kunde!.id}`])];
}

/*
  BEIDE ARBEITSKARTEN DER RECHNUNGEN (Bericht 14, Auflage 12 c): „Nicht
  verrechnete Leistung“ und „Mahnlauf“ stehen nur nebeneinander, wenn es beide
  gibt. Der Durchklick hatte keine überfällige Rechnung und keine offene
  Stunde — so blieb V-3 auf dieser Seite unsichtbar.
*/
const RECHNUNG = 'RE-RASTER-0001';
const BUCHUNG = randomUUID();
const gelungen = ({ error }: { error: { message: string } | null }) => { if (error) throw new Error(error.message); };
async function abraeumen() {
  gelungen(await admin.from('invoices').delete().eq('company_id', BETRIEB).eq('invoice_number', RECHNUNG));
  gelungen(await admin.from('time_entries').delete().eq('id', BUCHUNG));
}
test.beforeEach(async () => {
  await abraeumen();
  const { data: person, error } = await admin.from('users').select('id').eq('company_id', BETRIEB).eq('email', MONTEUR.email).single();
  if (error) throw new Error(error.message);
  gelungen(await admin.from('invoices').insert({
    company_id: BETRIEB, invoice_number: RECHNUNG, project_number: BAUSTELLE.nummer, customer_name: BAUSTELLE.kunde,
    invoice_date: '2026-10-01', due_date: '2026-10-15', total_netto: 1000, total_vat: 200, total_brutto: 1200, payment_status: 'Offen',
  }));
  gelungen(await admin.from('time_entries').insert({
    id: BUCHUNG, company_id: BETRIEB, user_id: person!.id, user_name: MONTEUR.name, date: '2026-11-04', status: 'Anwesend',
    start_time: '07:00', end_time: '15:00', break_duration: 30, hours: 7.5, source: 'manual', comment: 'Rasterprobe', project_number: BAUSTELLE.nummer, customer_name: BAUSTELLE.kunde,
  }));
});
test.afterEach(abraeumen);

for (const breite of BREITEN) test(`Jedes Blatt liegt auf dem Raster — auf allen Seiten der Geschäftsführung, ${breite.name}`, async ({ page }) => {
  test.setTimeout(300_000);
  const SEITEN = await seiten();
  // Die Liste kommt aus der Navigation; ohne diese drei bliebe V-3 unsichtbar.
  for (const p of ['/invoices', '/worksheet', '/assignments/tag', '/settings/firma']) expect(SEITEN).toContain(p);
  /*
    OHNE VORLADEN, wie die Vorschau der Linkprüfung (`vorladenAbschalten`).
    Diese Prüfung lädt die App je Breite rund vierzigmal ganz neu, und jedes
    Mal holte das Vorladen im Leerlauf alle Ansichten der Navigation — im
    Entwicklungsserver Hunderte einzelne Module (gemessen 761 statt 318
    Anfragen je Seite). Im langen Lauf verweigerte der Browser dann Anfragen
    (net::ERR_INSUFFICIENT_RESOURCES, zuerst an vorgeladenen Modulen des
    Urlaubs auf /user-mgmt, dann die nächste Seite). Mit der Lage der Blätter
    hat das Vorladen nichts zu tun; abgeschaltet wird es über den
    Datensparmodus des Geräts, den die App ohnehin befolgt.
  */
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true }));
  await page.setViewportSize({ width: breite.width, height: breite.height });
  await anmelden(page, CHEFIN.email);
  const fehler: string[] = [];
  const offen = new Set<string>();
  let gemessen = 0;
  for (const pfad of SEITEN) {
    await page.goto(pfad);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
    if (pfad === '/invoices') await expect(page.locator('.rechnungen-arbeit-zwei')).toBeVisible({ timeout: 15_000 });
    const { anzahl, daneben } = await kanten(page);
    gemessen += anzahl;
    for (const d of daneben) {
      const stelle = `${breite.name} ${pfad} ${d.kante} ${d.abstand > 0 ? '+' : ''}${d.abstand}`;
      if (OFFEN[stelle]) offen.add(stelle); else fehler.push(`${stelle} px: ${d.blatt}`);
    }
  }
  expect(gemessen).toBeGreaterThan(30);
  expect(fehler).toEqual([]);
  expect([...offen].sort(), 'berichtigte Stellen aus OFFEN streichen').toEqual(Object.keys(OFFEN).filter((s) => s.startsWith(`${breite.name} `)).sort());
  await keineFehlermeldung(page);
});

test('Am Handy stehen die Blätter links und rechts gleich weit vom Rand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await anmelden(page, CHEFIN.email);
  for (const pfad of ['/admin-projects', '/customers', '/settings/firma']) {
    await page.goto(pfad);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.evaluate(() => new Promise((fertig) => requestAnimationFrame(() => requestAnimationFrame(fertig))));
    const raender = await page.evaluate((auswahl) => {
      const b = [...document.querySelectorAll<HTMLElement>(auswahl)].find((x) => x.getBoundingClientRect().height > 0)!;
      const q = b.getBoundingClientRect();
      return { links: Math.round(q.left), rechts: Math.round(document.documentElement.clientWidth - q.right) };
    }, BLAETTER);
    expect(raender, pfad).toEqual({ links: 16, rechts: 16 });
  }
});

test('Die Blätter folgen, wenn sich der Inhalt ändert — ein Filter macht die Liste kürzer', async ({ page }) => {
  await anmelden(page, CHEFIN.email);
  await page.goto('/admin-projects');
  await page.waitForLoadState('networkidle');
  expect((await kanten(page)).daneben).toEqual([]);
  await page.getByPlaceholder(/Kunde, Nummer oder Adresse/).fill('gibt es nicht 4711');
  await page.waitForTimeout(400);
  expect((await kanten(page)).daneben).toEqual([]);
});
