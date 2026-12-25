import { test, expect, type Locator } from '@playwright/test';
import { MONTEUR } from './aufbau';
import { anmelden, fensterSteht } from './helfer';

/**
 * ZEITERFASSUNG AM HANDY: DER KNOPF LIEGT BEIM ÖFFNEN ÜBER KEINEM FELD
 * (Testbericht Runde 3, G22).
 *
 * Gesehen bei 390 px: der klebende Knopf „Zeit buchen“ lag beim Öffnen über
 * dem Datumsfeld. Jetzt steht die Leiste beim Öffnen unter dem Formular und
 * klebt erst, wenn man ins Formular gerollt ist — dann bleibt sie, wie
 * gewollt, im Blick.
 *
 * Läuft bei 390 px (Chromium mit eigener Breite, WebKit als iPhone 13 —
 * `MONTEUR_WEGE` in playwright.config.ts) und auf dem Tablet bei 834 px.
 *
 * SEIT C6 (E90) STEHT DAS FORMULAR AM HANDY IM BLATT VON UNTEN. Dort beginnt
 * es am Anfang des Blatts — über dem Datumsfeld steht nichts, das Warten auf
 * das Rollen hatte keinen Grund mehr, und weil im Blatt nicht die Seite
 * rollt, klebte die Leiste nie: „Zeit buchen“ lag unter dem Rand
 * (Durchsicht 23.11.2026, D1-B15, D1-C1). Geprüft wird jetzt: der Knopf ist
 * beim Öffnen im Bild, die Felder am Anfang sind frei, und wer in ein Feld
 * weiter unten springt, findet es über der Leiste.
 */
test.use({ viewport: { width: 390, height: 664 }, hasTouch: true });

type Kasten = { x: number; y: number; width: number; height: number };

function ueberlappt(a: Kasten, b: Kasten): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function kasten(l: Locator): Promise<Kasten> {
  const k = await l.boundingBox();
  expect(k, 'nicht auf dem Bildschirm').not.toBeNull();
  return k!;
}

test('Zeit buchen: beim Öffnen im Bild, Datum und Status frei, kein Feld hinter der Leiste', async ({ page }) => {
  await anmelden(page, MONTEUR.email);
  await page.goto('/time');
  await page.getByRole('button', { name: 'Neuer Eintrag' }).click();
  const formular = page.getByRole('dialog', { name: 'Neuer Eintrag' });
  const datum = formular.getByLabel('Datum', { exact: true });
  await expect(datum).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState('networkidle');
  await fensterSteht(formular);

  const leiste = formular.locator('.aktionsleiste');
  const hoehe = page.viewportSize()!.height;

  // 1. Beim Öffnen: der Knopf steht im Bild, das Feld aus dem Bericht (Datum) und das nächste sind frei.
  const beimOeffnen = await kasten(formular.getByRole('button', { name: 'Zeit buchen' }));
  expect(beimOeffnen.y).toBeGreaterThan(0);
  expect(beimOeffnen.y + beimOeffnen.height).toBeLessThanOrEqual(hoehe + 1);
  expect(ueberlappt(await kasten(datum), await kasten(leiste))).toBe(false);
  expect(ueberlappt(await kasten(formular.locator('#status')), await kasten(leiste))).toBe(false);

  // Der Kommentar steht weiter unten: der Browser rollt ihn über die Leiste, nicht dahinter.
  const kommentar = formular.locator('#comment');
  await kommentar.focus();
  await expect(async () => {
    expect(ueberlappt(await kasten(kommentar), await kasten(leiste))).toBe(false);
  }).toPass({ timeout: 5_000 });

  // 2. Bis ans Ende des Blatts gerollt: der Knopf bleibt im Blick.
  await formular.getByRole('button', { name: 'Zeit buchen' }).scrollIntoViewIfNeeded();
  const knopf = formular.getByRole('button', { name: 'Zeit buchen' });
  await expect(async () => {
    const k = await kasten(knopf);
    expect(k.y + k.height).toBeLessThanOrEqual(hoehe + 1);
    expect(k.y).toBeGreaterThanOrEqual(0);
  }).toPass({ timeout: 5_000 });
});
