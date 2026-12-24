/**
 * Gemeinsames für Bildwerkzeug und Messskripte der Vorschau (Paket 8):
 * Browser, Breiten, hell/dunkel und das Warten auf Ruhe.
 *
 * DAS WARTEN AUF RUHE KÜRZT KEINE ÜBERGÄNGE. Der erste Lauf der Vermessung
 * vom 23.11.2026 hatte alle Übergänge auf 1 ms gesetzt; der Taktgeber
 * (`src/lib/takt.ts`) las darauf seinen eigenen Ausgleich falsch zurück, und
 * in den Daten standen Abstände und Farben, die es in der App nicht gibt. Hier
 * wird stattdessen gewartet, bis Lage und Höhe aller Blätter zweimal
 * hintereinander gleich sind (so hat die Gegenprüfung gemessen, Bericht 8).
 */
import { chromium } from 'playwright';

export const BASIS = process.env.VORSCHAU_URL ?? 'http://localhost:5199/tools/vorschau/';

/*
  DIE VIER BREITEN (Plan, Regel 5): 375 (kleines iPhone, für Zeilenformen),
  390 (Handy), 834 (Tablet hochkant — dort ist der Platz am knappsten) und
  1440 (Schreibtisch). Handy und Tablet mit Finger, wie im Durchklick.
*/
export const BREITEN = {
  375: { width: 375, height: 812, touch: true },
  390: { width: 390, height: 844, touch: true },
  834: { width: 834, height: 1112, touch: true },
  1440: { width: 1440, height: 900, touch: false },
};

export async function browserStarten() {
  return chromium.launch({ executablePath: process.env.CHROMIUM_PFAD || undefined });
}

/** Liest `--name wert` und `--schalter` aus den Argumenten; der Rest bleibt in `frei`. */
export function argumente(argv) {
  const o = { frei: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o.frei.push(a); continue; }
    const name = a.slice(2);
    const naechstes = argv[i + 1];
    if (naechstes === undefined || naechstes.startsWith('--')) o[name] = true;
    else { o[name] = naechstes; i++; }
  }
  return o;
}

/**
 * Eine Seite der Vorschau in eigenem Kontext öffnen — ein frischer Kontext je
 * Aufnahme: kein Zustand der vorigen Seite, und der Speicher des Browsers
 * läuft auf langen Läufen nicht voll (`vite.testlauf.ts`).
 */
export async function seiteOeffnen(browser, url, { breite = 1440, satz = 'hell' } = {}) {
  const b = BREITEN[breite] ?? { width: Number(breite), height: 900, touch: false };
  const kontext = await browser.newContext({
    viewport: { width: b.width, height: b.height },
    hasTouch: b.touch,
    locale: 'de-AT',
    timezoneId: 'Europe/Vienna',
  });
  // Dunkel wie in der App gewählt (Mein Konto → Darstellung): `darstellungAnwenden()` liest es beim Start.
  if (satz === 'dunkel') await kontext.addInitScript(() => { try { localStorage.setItem('senklot.darstellung', 'dunkel'); } catch { /* ohne Speicher hell */ } });
  const seite = await kontext.newPage();
  const fehler = [];
  seite.on('pageerror', (e) => fehler.push(String(e).slice(0, 200)));
  await seite.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
  await aufRuheWarten(seite);
  return { seite, kontext, fehler, schliessen: () => kontext.close() };
}

/** Schriften geladen, nichts lädt mehr, Lage und Höhe der Blätter zweimal gleich. */
export async function aufRuheWarten(seite, { hoechstens = 6000 } = {}) {
  await seite.evaluate(() => document.fonts.ready.then(() => true));
  await seite.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 8000 }).catch(() => {});
  const ende = Date.now() + hoechstens;
  let vorher = '';
  while (Date.now() < ende) {
    const jetzt = await seite.evaluate(() => {
      const teile = [document.documentElement.scrollHeight];
      for (const el of document.querySelectorAll('.karte, .blatt, [role="dialog"], [role="menu"], .seitenkopf, main')) {
        const r = el.getBoundingClientRect();
        teile.push(Math.round(r.top * 4), Math.round(r.left * 4), Math.round(r.height * 4), Math.round(r.width * 4));
      }
      return teile.join(',');
    });
    if (jetzt === vorher) return true;
    vorher = jetzt;
    await seite.waitForTimeout(200);
  }
  return false;
}
