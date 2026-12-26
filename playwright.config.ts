import { defineConfig, devices } from '@playwright/test';

/**
 * Der Durchklick: die App im echten Browser, gegen den örtlichen Stapel.
 *
 * WAS DIESE PRÜFUNGEN KÖNNEN, WAS DIE ANDEREN NICHT KÖNNEN. `npm test` prüft
 * Bausteine mit nachgebauter Umgebung, `npm run supabase:test` die
 * Datenschicht gegen die echte Datenbank. Beide sind blind für die Naht
 * dazwischen: eine Ansicht, die eine Funktion ruft, die es nicht mehr gibt;
 * ein Knopf, der nach dem Umbau ins Leere zeigt; ein Weg, der in der Mitte
 * abbricht. Genau diese Sorte hat der Rauchtest des Betriebs gefunden — drei
 * Stück an einem Nachmittag, keinen davon hat eine Prüfung vorher gesehen.
 *
 * WARUM NUR SIEBEN WEGE. Ein Durchklick durch jede Ansicht kostet Stunden
 * Rechenzeit und flattert: eine Prüfung, die mal fällt und mal nicht, wird
 * nach zwei Wochen ignoriert, und dann ist sie schlimmer als keine. Hier
 * stehen die Wege, bei denen ein Fehler Geld oder Arbeitszeit kostet:
 * Zeit buchen, Material anfordern, Schein unterschreiben, Rechnung stellen.
 * Die Anmeldung steht nicht daneben — jeder beginnt damit.
 *
 * DER FÜNFTE IST DER KATALOGIMPORT, und er steht hier aus demselben Grund
 * wie die anderen vier, nicht aus Gewohnheit: ein verrutschtes Feld in einer
 * DATANORM-Datei setzt zehntausend falsche Einkaufspreise auf einmal, und
 * ab da rechnet jede Baustelle falsch. Gefunden hat dieser Weg schon bei
 * seinem ersten Lauf etwas, das keine der anderen Prüfungen sah.
 *
 * DER SECHSTE IST DER ALLERERSTE BESUCH — Link, Passwort vergeben, am
 * nächsten Tag wieder herein. Er kam am 20.09.2026 dazu, weil der
 * Probelauf eines echten Betriebs zeigte, dass es diese Stelle gar nicht
 * gab: der Rücksetzlink meldete den Empfänger an und liess ihn ohne
 * Passwort stehen. Alle anderen Wege melden sich mit einem Passwort an,
 * das der Aufbau gesetzt hat, und keiner meldet sich ZWEIMAL an — deshalb
 * hat keiner es gesehen.
 *
 * DER SIEBTE IST DIE ANMELDUNG MIT BENUTZERNAMEN (23.09.2026): anlegen,
 * erstes Anmelden mit dem Startpasswort, eigenes vergeben, am nächsten Tag
 * ohne Rückfrage wieder herein, und ein neues Startpasswort aus der Akte.
 * Jedes Stück ist einzeln geprüft; die Naht — derselbe Name beim Anlegen
 * und beim Anmelden, die Frage nach dem eigenen Passwort genau einmal — nur
 * hier.
 *
 * KEIN ZWEITER LAUF NACH EINEM FEHLSCHLAG (`retries: 0`), auch nicht in der
 * CI. Ein Wiederholungslauf versteckt genau das Flattern, das man sehen will;
 * lieber steht eine unzuverlässige Prüfung rot da, bis sie zuverlässig ist.
 */
const ORT = 'http://127.0.0.1:5173';

/*
  DIE WEGE DES MONTEURS LAUFEN VIERMAL (Nachtest 01.10.2026, Paket E: „Handy
  zuerst“): in Chromium am Schreibtisch wie alle anderen, in WebKit — der
  Maschine von Safari auf jedem iPhone — bei 390 px, und auf dem Tablet bei
  834 px hochkant und seit N3 (24.10.2026) bei 1194 px quer. Zeit buchen, Material anfordern, Schein mit Unterschrift und Foto,
  und jede seiner Seiten einmal; seit der Durchsicht 23.11.2026 alle sieben Wege (`monteurWege.spec.ts`). Seit Runde 3: die Leiste der Zeiterfassung
  am Handy (G22) und der Nachweis zum Sonderurlaub (G26).
*/
// Die Plattformabläufe und die Nachrichten (M10/B09) laufen ebenfalls auf Telefon und Tablet.
// Ebenso die Kontur unter freien Leisten (S1, 15.11.2026): gemeldet am iPhone, also auch in WebKit geprüft.
const MONTEUR_WEGE = /(startseiteEinrichten|monteurWege|arbeitstag|handyPaket7|m06Zeit|zeitBuchen|materialAnfordern|scheinUnterschreiben|einsatzOhneNetz|monteurSeiten|fokusRahmen|aktionsleisteTelefon|sonderurlaubNachweis|akten|plattform|nachrichten|blattKontur|monatNachtrag)\.spec\.ts$/;
/*
  DIE GELDWEGE DES BÜROS AUCH IN SAFARI (L-11, Durchsicht 23.11.2026). Bis
  hierher liefen die Wege des Büros nur in Chromium am Schreibtisch — ein
  PDF, das Safari anders öffnet oder speichert, oder ein Ziehen, das am iPad
  nicht greift, fiele erst im Betrieb auf. Büros mit Mac oder iPad gibt es.
  Ausgewählt sind die Wege mit Geld, Belegen und Planung; alle laufen weiter
  auch in Chromium (keiner wird dort herausgenommen).
*/
const BUERO_GELDWEGE = /(rechnungStellen|eRechnung|pdfAblaeufe|kontoauszug|belegMail|einsatzplanUmplanen|zweiFaktor|angebotLink|kundenRechnung|rechnungskorrektur|sammelrechnung|angebotRechtNachfassen)\.spec\.ts$/;
// Buchstabenbreiten auf ganze Pixel wie in der CI (Begründung in `playwright.links.config.ts`).
const CHROMIUM_START = { args: ['--font-render-hinting=full'], ...(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {}) };

const STAPEL = {
  VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
  VITE_SUPABASE_ANON_KEY:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
  /*
    KEINE FIREBASE-WERTE. Die App braucht sie nur für Push, und `lib/firebase.ts`
    lädt seit Stufe 9 erst dann, wenn sie da sind. Ohne sie meldet sich das
    Gerät nicht für Meldungen an — alles andere läuft. Genau das ist hier der
    gewollte Zustand: der Durchklick prüft die App, nicht die Push-Zustellung.
  */
};

export default defineConfig({
  testDir: './tests/durchklick',
  globalSetup: './tests/durchklick/aufbau.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: ORT,
    // Bei einem Fehlschlag das Bild und die Spur behalten: ein „Knopf nicht
    // gefunden" ohne Bild ist eine halbe Stunde Raten.
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    locale: 'de-AT',
    timezoneId: 'Europe/Vienna',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        /*
          EIN FERTIGER BROWSER STATT EINES HERUNTERGELADENEN, wenn
          `CHROMIUM_PFAD` gesetzt ist. In der Entwicklungsumgebung liegt
          Chromium schon da, aber unter einer anderen Baunummer, als dieses
          Playwright erwartet — ohne diese Zeile lädt jeder Lauf ein paar
          hundert Megabyte nach, oder er bricht ab. In der CI ist die Variable
          nicht gesetzt, dort installiert der Auftrag den passenden selbst.
        */
        launchOptions: CHROMIUM_START,
      },
    },
    {
      name: 'webkit-telefon',
      testMatch: MONTEUR_WEGE,
      use: { ...devices['iPhone 13'] },
    },
    /*
      DAS TELEFON OHNE WEBKIT (16.11.2026). In der Entwicklungsumgebung gibt
      es nur Chromium; das Projekt `webkit-telefon` lief dort nie, und die
      Handy-Ansicht (390 px, Finger, mobiler Seitenkopf) sah erst die CI —
      PR #464 wurde so mit sechs Wegen rot, die lokal alle grün waren. Dieses
      Projekt zeigt dieselbe Ansicht in Chromium: dieselbe Breite, derselbe
      Finger, dieselben Wege. Es ersetzt WebKit nicht (Eigenheiten von Safari
      prüft weiter nur die CI) und läuft nur, wo `CHROMIUM_PFAD` gesetzt ist —
      in der CI steht dort das echte WebKit.
    */
    ...(process.env.CHROMIUM_PFAD ? [{
      name: 'telefon-chromium',
      testMatch: MONTEUR_WEGE,
      use: { ...devices['iPhone 13'], browserName: 'chromium' as const, launchOptions: CHROMIUM_START },
    }] : []),
    {
      name: 'tablet-834',
      testMatch: MONTEUR_WEGE,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 834, height: 1112 },
        hasTouch: true,
        launchOptions: CHROMIUM_START,
      },
    },
    /*
      DAS TABLET QUER (N3, 24.10.2026): 1194 × 834 liegt knapp unter der
      Schreibtischbreite (1.200 px) und zeigt damit die Tabletansicht in ihrer
      breitesten Form — die Leiste, die Spalten und Dialoge stehen dort anders
      als hochkant. Bis hierher prüfte das eine einzige Karte (K3); jetzt
      laufen dieselben Wege des Monteurs auch quer.
    */
    {
      name: 'tablet-quer-1194',
      testMatch: MONTEUR_WEGE,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1194, height: 834 },
        hasTouch: true,
        launchOptions: CHROMIUM_START,
      },
    },
    /*
      SAFARI AM SCHREIBTISCH UND AM TABLET (L-11). `webkit-buero`: die
      Geldwege bei 1.440 px wie in `chromium`. `webkit-tablet`: das iPad
      hochkant (834 × 1194, Finger) — die Wege des Monteurs wie in
      `tablet-834` und die Geldwege des Büros. Bis hierher waren beide
      Tablet-Projekte `Desktop Chrome` mit anderer Breite.
    */
    {
      name: 'webkit-buero',
      testMatch: BUERO_GELDWEGE,
      use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'webkit-tablet',
      testMatch: [MONTEUR_WEGE, BUERO_GELDWEGE],
      use: { ...devices['iPad Pro 11'] },
    },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5173',
    url: ORT,
    // Einen schon laufenden Entwicklungsserver mitbenutzen: sonst scheitert
    // jeder Lauf auf einem Rechner, an dem gerade entwickelt wird.
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Ohne Zwischenspeicher im Browser (`vite.testlauf.ts`): sonst brechen lange Wege mit ERR_INSUFFICIENT_RESOURCES ab.
    env: { ...STAPEL, ZWISCHENSPEICHER_AUS: '1' },
  },
});
