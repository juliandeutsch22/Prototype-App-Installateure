import { defineConfig, devices } from '@playwright/test';

/**
 * Die Linkprüfung (offene Punkte C1): jede Rolle, jeder Link, gegen die
 * Vorschau mit Beispieldaten — ohne Datenbank. Siehe `tests/links/links.spec.ts`.
 *
 * GETRENNT VOM DURCHKLICK, weil der gegen den örtlichen Stapel läuft und
 * drei Konten kennt; hier braucht es alle sechs Rollen und Daten in jeder
 * Ansicht, und beides hat die Vorschau.
 */
const ORT = 'http://localhost:5199/tools/vorschau/';

export default defineConfig({
  testDir: './tests/links',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: ORT,
    viewport: { width: 1440, height: 1000 },
    locale: 'de-AT',
    timezoneId: 'Europe/Vienna',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 1000 },
        launchOptions: {
          /*
            BUCHSTABEN AUF GANZE PIXEL, ÜBERALL (24.12.2026): so rechnet die
            CI, so rechnen auch manche Rechner. Ohne die Angabe entschied die
            Schrifteinstellung der Maschine — hier passte „Dunkle Darstellung“
            in eine Zeile, in der CI brach es um, und niemand sah es vorher.
            Mit Rundung sind Wörter bis zu 2 px breiter: der strengere Fall.
          */
          args: ['--font-render-hinting=full'],
          // Wie im Durchklick: ein fertiger Browser, wenn einer angegeben ist.
          ...(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {}),
        },
      },
    },
    {
      name: 'webkit-premium',
      testMatch: ['premium.spec.ts', 'interaktionen.spec.ts', 'bewegungen.spec.ts', 'marke.spec.ts', 'fokusForm.spec.ts', 'material.spec.ts'],
      use: { ...devices['iPhone 13'] },
    },
  ],
  webServer: {
    command: 'npm run vorschau',
    url: ORT,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Ohne Zwischenspeicher im Browser (`vite.testlauf.ts`).
    env: { ZWISCHENSPEICHER_AUS: '1' },
  },
});
