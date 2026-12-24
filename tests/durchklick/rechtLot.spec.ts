import { test, expect, type Page } from '@playwright/test';

/**
 * IMPRESSUM UND DATENSCHUTZ IN DER LINIE „LOT“ (Auftrag 04.11.2026: „die
 * Seiten für die Rechtstexte sind noch nicht in der neuen Designlinie“).
 *
 * Im echten Browser, ohne Anmeldung — so, wie jemand ohne Konto sie öffnet:
 * - das Raster der App liegt unter der Seite, der Text auf EINEM Blatt, und
 *   jede Kante des Blatts auf einer Rasterlinie; am Handy, am Tablet und am
 *   Schreibtisch, ohne seitliches Rollen;
 * - kein dunkles Band mehr, keine gerundete Ecke, Überschriften in 400/500;
 * - „Entwurf“, „Zur App“ und die Wege zur anderen Seite bleiben da.
 *
 * Gegenprobe: mit dem Rahmen davor (dunkles Band, kein Raster, kein Blatt)
 * schlägt jede dieser Prüfungen fehl.
 */

const BREITEN = [
  { name: 'Handy', width: 390, height: 844 },
  // iPad 10,2 Zoll: dort sprang der Taktgeber ohne Ende hin und her (24.12.2026) — bei 834 px fiel es nicht auf.
  { name: 'Tablet 810', width: 810, height: 1080 },
  { name: 'Tablet', width: 834, height: 1112 },
  { name: 'Schreibtisch', width: 1440, height: 900 },
];

/** Wie weit liegt jede Kante des Blatts neben der nächsten Rasterlinie (in px)? */
async function blattKanten(page: Page) {
  // Erst wenn die Schriften da sind, steht der Text fest — danach richtet der Taktgeber neu aus (V10).
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => new Promise((fertig) => requestAnimationFrame(() => requestAnimationFrame(fertig))));
  return page.evaluate(() => {
    const flaeche = document.querySelector<HTMLElement>('.hauptflaeche');
    const blaetter = [...document.querySelectorAll<HTMLElement>('.inhalt .karte')];
    if (!flaeche || blaetter.length !== 1) return { blaetter: blaetter.length, raster: !!flaeche, daneben: [] as string[] };
    const r = flaeche.getBoundingClientRect();
    const [px, py] = getComputedStyle(flaeche).backgroundPosition.split(' ').map(parseFloat);
    const q = blaetter[0].getBoundingClientRect();
    const rest = (wert: number, ursprung: number) => ((Math.round(wert - ursprung) % 24) + 24) % 24;
    // Am Handy nutzt das Blatt die ganze Spalte (14.11.2026, `lib/takt.ts`): gleiche Ränder statt einer
    // rechten Kante auf der Linie — sie zählt dort nicht, die linke prüft die Flucht.
    const handy = window.matchMedia('(max-width: 759px)').matches;
    const daneben = (
      [['oben', q.top, r.top + py], ['unten', q.bottom, r.top + py], ['links', q.left, r.left + px], ['rechts', q.right, r.left + px]] as const
    ).filter(([kante]) => !(handy && kante === 'rechts'))
      .filter(([, wert, ursprung]) => rest(wert, ursprung) !== 0).map(([kante]) => kante);
    return { blaetter: 1, raster: getComputedStyle(flaeche).backgroundImage.includes('linear-gradient'), daneben };
  });
}

for (const seite of [
  { pfad: '/impressum', titel: 'Impressum', andere: 'Datenschutz' },
  { pfad: '/datenschutz', titel: 'Datenschutzerklärung', andere: 'Impressum' },
]) {
  test(`${seite.titel}: Raster, ein Blatt auf den Linien, Linie „Lot“ — in vier Breiten`, async ({ page }) => {
    for (const breite of BREITEN) {
      await page.setViewportSize(breite);
      await page.goto(seite.pfad);
      await expect(page.getByRole('heading', { level: 1, name: seite.titel })).toBeVisible();
      /*
        Der Seitenkopf steht schon, während der Text noch aus der Datenbank
        kommt (`RechtSeite`: Ladesatz statt Blatt). Gemessen wird das
        geladene Blatt — bei langsamer Antwort zählte die Prüfung sonst 0
        Blätter (lokal mit zwei Läufen nebeneinander, 17.11.2026).
      */
      await expect(page.locator('.inhalt .karte'), `${breite.name}: der Text ist geladen`).toHaveCount(1);

      const kanten = await blattKanten(page);
      expect(kanten, `${breite.name}: Raster und genau ein Blatt`).toMatchObject({ blaetter: 1, raster: true });
      // Der Endstand zählt: lädt eine Schrift nach dem ersten Zeichnen, richtet der Taktgeber neu aus.
      await expect.poll(async () => (await blattKanten(page)).daneben, { message: `${breite.name}: Kanten neben dem Raster`, timeout: 5_000 }).toEqual([]);
      // Und es bleibt dabei: über dreißig Bilder steht das Blatt still.
      const lagen = await page.evaluate(async () => {
        const gesehen = new Set<string>();
        for (let i = 0; i < 30; i += 1) {
          await new Promise((fertig) => requestAnimationFrame(fertig));
          const r = document.querySelector('.inhalt .karte')!.getBoundingClientRect();
          gesehen.add(`${r.left} ${r.width}`);
        }
        return [...gesehen];
      });
      expect(lagen, `${breite.name}: das Blatt steht still`).toHaveLength(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${breite.name}: seitlich`).toBe(0);

      const stil = await page.evaluate(() => ({
        dunklesBand: !!document.querySelector('.panel-dark'),
        ecke: getComputedStyle(document.querySelector('.inhalt .karte')!).borderTopLeftRadius,
        gewichte: [...document.querySelectorAll('h1, h2')].map((h) => getComputedStyle(h).fontWeight),
      }));
      expect(stil.dunklesBand, `${breite.name}: dunkles Band`).toBe(false);
      // V10 (13.11.2026): das Blatt hat 16 px Radius statt der eckigen Linie „Lot“.
      expect(stil.ecke, `${breite.name}: Ecke des Blatts`).toBe('16px');
      expect(stil.gewichte.every((g) => g === '400' || g === '500'), `${breite.name}: ${stil.gewichte.join(', ')}`).toBe(true);
    }

    await expect(page.getByRole('note')).toContainText('Entwurf');
    await expect(page.getByRole('link', { name: 'Zur App' })).toHaveAttribute('href', '/');
    await page.getByRole('link', { name: seite.andere, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(seite.titel);
  });
}
