import { test, expect, type Page } from '@playwright/test';
import { admin, BAUSTELLE, BETRIEB, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung } from './helfer';

/**
 * HANDY: INHALT ZUERST (Paket 6, E86) — im echten Browser bei 390 × 844:
 *
 *   1. Baustellenliste: kein Schriftfeld aus Nullen, die erste Baustelle
 *      steht im ersten Drittel; am Tablet bleibt das Schriftfeld.
 *   2. Baustellenakte: die Angaben als Blatt in der Übersicht, der Stand
 *      neben der Nummer, vier Reiter gleich breit; ab dem Tablet nicht.
 *   3. Beim Rollen steht der Titel in der Kopfzeile, die Suche ist eine Lupe.
 *   4. Der Titel endet auf einer Rasterlinie.
 *   5. Einstellungen: die Reiterleiste blendet am ersten angeschnittenen
 *      Reiter aus, nicht mitten im Wort.
 *   6. Läuft der Arbeitstag, rückt die Hauptaktion in den Seitenkopf: unten
 *      steht nur eine Leiste über der Navigation.
 */
const HANDY = { width: 390, height: 844 };

async function seite(page: Page, pfad: string) {
  await page.goto(pfad);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
}

test('Baustellenliste am Handy: keine Nullen im Kopf, die Liste beginnt oben', async ({ page }) => {
  await page.setViewportSize(HANDY);
  await anmelden(page, CHEFIN.email);
  await seite(page, '/admin-projects');
  const zeile = page.getByRole('link', { name: new RegExp(BAUSTELLE.kunde) }).first();
  await expect(zeile).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.seitenkopf-stand')).toBeHidden();
  await expect(page.locator('.lineal')).toBeHidden();
  // Der beschreibende Untertitel steht in der Hilfe, nicht auf der Seite.
  await expect(page.getByText('Anlegen und suchen — geändert wird in der Akte')).toBeHidden();
  expect((await zeile.boundingBox())!.y).toBeLessThan(844 / 2);
  await keineFehlermeldung(page);
});

test('Gegenprobe: am Tablet steht das Schriftfeld wie bisher', async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1112 });
  await anmelden(page, CHEFIN.email);
  await seite(page, '/admin-projects');
  await expect(page.locator('.seitenkopf-stand')).toBeVisible({ timeout: 15_000 });
  // Die Beschreibung steht seit V11 auf keiner Breite offen da (E101).
  await expect(page.getByText('Anlegen und suchen — geändert wird in der Akte')).toBeHidden();
});

test('Baustellenakte am Handy: Angaben als Blatt, Stand neben der Nummer, Titel in der Kopfzeile', async ({ page }) => {
  await page.setViewportSize(HANDY);
  await anmelden(page, CHEFIN.email);
  await seite(page, '/admin-projects');
  await page.getByRole('link', { name: new RegExp(BAUSTELLE.kunde) }).first().click();
  const titel = page.getByRole('heading', { level: 1, name: BAUSTELLE.kunde });
  await expect(titel).toBeVisible({ timeout: 15_000 });

  await expect(page.locator('.akten-kopf .schriftfeld')).toBeHidden();
  await expect(page.locator('.plankopf-zusatz')).toHaveText('Aktiv');
  const angaben = page.locator('.akten-angaben-handy');
  await expect(angaben).toBeVisible();
  await expect(angaben.getByText('Abrechnung')).toBeVisible();
  // Zeilen von 48 px, Bezeichnung links, Wert rechts.
  const zeile = (await angaben.locator('.lage-eintrag').first().boundingBox())!;
  expect(zeile.height).toBeGreaterThanOrEqual(48);

  /*
    Vier Reiter, gleich breit in einer Zeile. Verglichen wird der Unterschied,
    nicht der gerundete Wert: jeder ist 89,5 px breit, und während die Seite
    hereingleitet, misst der Browser auch 89,49999. Gerundet waren das 89 und
    90 — rot in der CI (26.12.2026), obwohl die Reiter gleich breit standen.
  */
  const reiter = page.getByRole('tab');
  await expect(reiter).toHaveCount(4);
  const kaesten = await reiter.evaluateAll((r) => r.map((e) => { const k = e.getBoundingClientRect(); return { breite: k.width, oben: k.top }; }));
  const unterschied = (werte: number[]) => Math.max(...werte) - Math.min(...werte);
  expect(unterschied(kaesten.map((k) => k.breite))).toBeLessThan(0.1);
  expect(unterschied(kaesten.map((k) => k.oben))).toBeLessThan(0.1);

  // Der Titel endet auf einer Rasterlinie (24 px): einzeilig 48 px.
  const h = (await titel.boundingBox())!.height;
  expect(Math.round(h) % 24).toBe(0);

  // Beim Rollen steht der Name in der Kopfzeile; vorher der Betrieb.
  const kopf = page.locator('header.kopfzeile');
  await expect(kopf.locator('.kopfzeile-titel')).toHaveCount(0);
  await page.mouse.wheel(0, 600);
  await expect(kopf.locator('.kopfzeile-titel')).toHaveText(BAUSTELLE.kunde, { timeout: 5_000 });
  // V10: die Kopfzeile ist eine Insel, sie klebt 8 px unter der Oberkante (ohne Safe Area im Test).
  expect((await kopf.boundingBox())!.y).toBe(8);
  await page.mouse.wheel(0, -2000);
  await expect(kopf.locator('.kopfzeile-titel')).toHaveCount(0, { timeout: 5_000 });

  // Die Suche ist eine Lupe und öffnet die Suche.
  await kopf.getByRole('button', { name: 'Suchen' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await keineFehlermeldung(page);
});

test('Gegenprobe: ab dem Tablet trägt der Kopf der Akte die Eckdaten, kein Blatt „Angaben“', async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1112 });
  await anmelden(page, CHEFIN.email);
  await seite(page, '/admin-projects');
  await page.getByRole('link', { name: new RegExp(BAUSTELLE.kunde) }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: BAUSTELLE.kunde })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.akten-kopf .schriftfeld')).toBeVisible();
  await expect(page.locator('.akten-angaben-handy')).toBeHidden();
  await expect(page.locator('.plankopf-zusatz')).toBeHidden();
});

test('Einstellungen am Handy: die Kante beginnt am ersten angeschnittenen Reiter', async ({ page }) => {
  // 375 px (iPhone mini): dort ist „Zeitfelder“ wirklich angeschnitten. Bei 390 px endet er genau am Rand, und die Kante beginnt spätestens bei 88 %.
  await page.setViewportSize({ width: 375, height: 812 });
  await anmelden(page, CHEFIN.email);
  // Die längste Gruppe: nur dort passen nicht alle Reiter ins Bild (V11, `gruppen.ts`).
  await seite(page, '/settings/firma');
  const leiste = page.locator('.reiterleiste').first();
  await expect(leiste).toHaveAttribute('data-mehr-rechts', '', { timeout: 15_000 });
  const lage = await leiste.evaluate((el) => {
    const l = el.getBoundingClientRect();
    const ab = parseFloat(getComputedStyle(el).getPropertyValue('--mehr-ab')) / 100 * l.width + l.left;
    const angeschnitten = [...el.querySelectorAll('a')].find((a) => a.getBoundingClientRect().right > l.right + 1)!;
    const davor = [...el.querySelectorAll('a')].filter((a) => a.getBoundingClientRect().right <= l.right + 1);
    return { ab, start: angeschnitten.getBoundingClientRect().left, ganzEnde: Math.max(...davor.map((a) => a.getBoundingClientRect().right)) };
  });
  // Was satt steht, steht ganz da: die Kante beginnt am angeschnittenen, nach dem letzten ganzen Reiter.
  expect(Math.abs(lage.ab - lage.start)).toBeLessThanOrEqual(4);
  expect(lage.ab).toBeGreaterThanOrEqual(lage.ganzEnde - 1);
});

test.describe('Läuft der Arbeitstag', () => {
  test.beforeEach(async () => {
    await admin.from('zeitsitzungen').delete().eq('company_id', BETRIEB);
    await admin.from('companies').update({ modules: { 'zeiterfassung.timer': true } }).eq('id', BETRIEB);
  });
  test.afterEach(async () => {
    await admin.from('zeitsitzungen').delete().eq('company_id', BETRIEB);
    await admin.from('companies').update({ modules: {} }).eq('id', BETRIEB);
  });

  /*
    E102 (25.12.2026): die Hauptaktion ist am Handy immer der runde Knopf unten
    rechts. Gegenprobe: davor stand das Plus bei laufender Zeit im Seitenkopf.
  */
  test('schwebt der runde Knopf über der Leiste des Timers, ohne sie zu berühren', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(HANDY);
    await anmelden(page, MONTEUR.email);
    await seite(page, '/worksheets');
    // Ohne laufenden Arbeitstag: der Kreis über der Fußinsel, und am Seitenende ist Platz für ihn.
    const luftUnten = () => page.locator('.inhalt').evaluate((e) => parseFloat(getComputedStyle(e).paddingBottom));
    const knopf = page.getByRole('link', { name: 'Neuer Schein' }).first();
    await expect(knopf).toBeVisible({ timeout: 15_000 });
    // Der Kreis wächst beim Erscheinen auf seine Größe; gemessen wird er, wenn er steht.
    const groesse = async () => {
      const k = (await knopf.boundingBox())!;
      return [Math.round(k.width), Math.round(k.height)];
    };
    await expect.poll(groesse).toEqual([48, 48]);
    const ohne = (await knopf.boundingBox())!;
    expect(ohne.y).toBeGreaterThan(844 / 2);
    expect(await luftUnten()).toBeGreaterThanOrEqual(80);

    await seite(page, '/');
    const karte = page.getByRole('region', { name: 'Arbeitstag' });
    await karte.getByRole('button', { name: 'Arbeitstag starten', exact: true }).click();
    await expect(karte.getByText(/^Läuft seit \d\d:\d\d$/)).toBeVisible({ timeout: 15_000 });

    await seite(page, '/worksheets');
    const leiste = page.getByRole('region', { name: 'Laufender Arbeitstag' }).locator('visible=true');
    await expect(leiste).toBeVisible({ timeout: 15_000 });
    // Der Kreis wandert über die Leiste: gleiche Größe, gleicher Rand rechts, nichts überdeckt.
    await expect.poll(async () => {
      const k = (await page.getByRole('link', { name: 'Neuer Schein' }).first().boundingBox())!;
      const l = (await leiste.first().boundingBox())!;
      return Math.round(l.y - (k.y + k.height));
    }).toBeGreaterThanOrEqual(4);
    await expect.poll(groesse).toEqual([48, 48]);
    const mit = (await page.getByRole('link', { name: 'Neuer Schein' }).first().boundingBox())!;
    expect([Math.round(mit.width), Math.round(mit.height), Math.round(mit.x)]).toEqual([48, 48, Math.round(ohne.x)]);
    expect(await luftUnten()).toBeGreaterThanOrEqual(80);
    // Der Titel bricht nicht für den Knopf: er steht ganz in einer Zeile.
    const titel = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    expect(Math.round(titel.height)).toBe(48);
    await keineFehlermeldung(page);
  });
});

/*
  „MEINE EINTRÄGE“ NEBEN DEM FORMULAR (D12): ab dem Schreibtisch (1.200 px)
  nebeneinander; am Tablet eine Spalte wie bisher.
*/
for (const [breite, nebeneinander] of [[1200, true], [834, false]] as const) {
  test(`Zeiterfassung bei ${breite} px: „Meine Einträge“ ${nebeneinander ? 'neben' : 'unter'} dem Formular`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: 900 });
    await anmelden(page, MONTEUR.email);
    await seite(page, '/time');
    const formular = page.locator('.zeit-formularkarte');
    const liste = page.locator('#meine-eintraege');
    await expect(liste).toBeVisible({ timeout: 15_000 });
    // Der Endstand zählt: Schriften und Taktgeber setzen die Blätter nach dem ersten Zeichnen noch (V10).
    await expect.poll(async () => {
      const f = (await formular.boundingBox())!;
      const l = (await liste.boundingBox())!;
      // Rechts daneben, auf gleicher Höhe — der Taktgeber setzt jedes Blatt auf seine Rasterlinie, auf eine Zelle genau.
      if (nebeneinander) return l.x > f.x + f.width && Math.abs(l.y - f.y) <= 24;
      return l.y > f.y + f.height - 1;
    }, { timeout: 5_000 }).toBe(true);
  });
}
