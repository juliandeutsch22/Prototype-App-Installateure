import type { Page } from '@playwright/test';

/*
  DIE ZEITERFASSUNG MITTEN IM MONAT (25.12.2026). Sie zeigt den laufenden
  Monat, und am Monatsersten stehen dort noch keine vier Buchungen: die
  Prüfungen warteten dann vergeblich auf ihre Liste. Verschoben wird nur
  `Date`. Die Uhr von Playwright ersetzte auch `requestAnimationFrame`, und
  `bewegungen.spec.ts` misst Bild für Bild.
*/
export async function mittenImMonat(page: Page) {
  await page.addInitScript((soll) => {
    const Echt = Date;
    const versatz = Echt.parse(soll) - Echt.now();
    window.Date = class extends Echt {
      constructor(...a: unknown[]) {
        if (a.length) super(...(a as [number]));
        else super(Echt.now() + versatz);
      }
      static now() { return Echt.now() + versatz; }
    } as DateConstructor;
  }, '2026-11-25T09:00:00+01:00');
}
