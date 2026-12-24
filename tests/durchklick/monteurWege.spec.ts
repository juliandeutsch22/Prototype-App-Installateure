import { test, expect } from './grund';
import { admin, ARTIKEL, BAUSTELLE, BETRIEB, BUERO, CHEFIN, MONTEUR } from './aufbau';
import { amHandy, anmelden, keineFehlermeldung, menue, werktageVoraus } from './helfer';

/**
 * DIE SIEBEN WEGE DES MONTEURS (Durchsicht 23.11.2026, Bericht 9, 2.1). Drei
 * haben ihre Prüfung schon, vier stehen hier:
 *
 *   1. ankommen und die Zeit starten      → `arbeitstag.spec.ts`
 *   2. nachträglich auf zwei Baustellen   → `zeitBuchen.spec.ts`
 *   3. drei Artikel für morgen            → hier
 *   4. Schein schreiben und unterschreiben → `scheinUnterschreiben.spec.ts`
 *   5. nächsten Freitag frei              → hier
 *   6. wohin morgen, wen rufe ich an      → hier
 *   7. dem Büro ein Foto schreiben        → hier
 *
 * Alle laufen auf Telefon, Tablet und Schreibtisch (`MONTEUR_WEGE`).
 */
const TELEFON = '0664 1234567';
const iso = (plus: number) => {
  const d = new Date(`${new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' })}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + plus);
  return d.toISOString().slice(0, 10);
};
const uid = async (email: string) => {
  const { data } = await admin.from('users').select('id').eq('company_id', BETRIEB).eq('email', email).single();
  return (data as { id: string }).id;
};
const BILD = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function abraeumen() {
  await admin.from('material_orders').delete().eq('company_id', BETRIEB);
  await admin.from('assignments').delete().eq('company_id', BETRIEB);
  await admin.from('time_entries').delete().eq('company_id', BETRIEB).not('vacation_id', 'is', null);
  await admin.from('vacations').delete().eq('company_id', BETRIEB).is('betriebsurlaub_id', null);
  const { data: anhaenge } = await admin.from('nachricht_anhaenge').select('eimer, pfad').eq('company_id', BETRIEB);
  for (const a of (anhaenge ?? []) as { eimer: string; pfad: string }[]) await admin.storage.from(a.eimer).remove([a.pfad]);
  await admin.from('nachrichten_kanaele').delete().eq('company_id', BETRIEB);
  await admin.from('projects').update({ contact_phone: null }).eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
}
test.beforeEach(abraeumen);
test.afterEach(abraeumen);

test('Weg 3: „Ich brauche Material für morgen“ — der Tag steht an der Anforderung und in der Liste der Führung', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await anmelden(page, MONTEUR.email);
  await menue(page, 'Material anfordern', 'Material');
  await page.getByRole('combobox', { name: /Für welche Baustelle/ }).selectOption(BAUSTELLE.nummer);
  await page.getByRole('button', { name: `${ARTIKEL.name} in die Liste`, exact: true }).click();
  // Der Tipp auf den Korb holt Tag und Notiz ins Bild, „Abschicken“ bleibt darunter stehen.
  await page.locator('.korb-titel').click();
  const abschicken = page.getByRole('button', { name: 'Anforderung (1) abschicken', exact: true });
  await expect(page.getByLabel('Bis wann? (freiwillig)')).toBeInViewport({ ratio: 1 });
  // Nicht genau 1: WebKit rundet halbe Punkte zu 0,9999.
  await expect(abschicken).toBeInViewport({ ratio: 0.99 });
  await page.getByLabel('Bis wann? (freiwillig)').fill(iso(1));
  await abschicken.click();
  await expect(async () => {
    const { data } = await admin.from('material_orders').select('material_name, gebraucht_bis').eq('company_id', BETRIEB);
    expect(data ?? []).toEqual([{ material_name: ARTIKEL.name, gebraucht_bis: iso(1) }]);
  }).toPass({ timeout: 15_000 });
  await keineFehlermeldung(page);

  const chefin = await (await browser.newContext()).newPage();
  await anmelden(chefin, CHEFIN.email);
  await chefin.goto('/anforderungen');
  const [, m, t] = iso(1).split('-');
  await expect(chefin.getByText(new RegExp(`Gebraucht bis .. ${t}\\.${m}\\.`)).locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
  await keineFehlermeldung(chefin);
});

test('Weg 5: „Ich will den Freitag frei“ — ein Antrag über einen Tag', async ({ page }) => {
  const { fr } = werktageVoraus(8);
  await anmelden(page, MONTEUR.email);
  if (amHandy(page)) {
    // Nicht `menue`: auch die Startseite dahinter führt zum Urlaub, und deren Zeile läge unter dem Blatt.
    await page.getByRole('button', { name: /^Mehr/ }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'Urlaub' }).click();
    await page.getByRole('button', { name: 'Antrag stellen', exact: true }).click();
  } else {
    await menue(page, 'Urlaub');
  }
  await expect(page).toHaveURL(/\/vacations/);
  await page.getByRole('combobox', { name: 'Art' }).selectOption('Urlaub');
  await page.locator('#uvon').fill(fr);
  // „Bis“ zieht mit.
  await expect(page.getByLabel('Bis (einschließlich)')).toHaveValue(fr);
  await page.getByRole('button', { name: 'Antrag einreichen' }).click();
  await expect(async () => {
    const { data } = await admin.from('vacations').select('von, bis').eq('company_id', BETRIEB).is('betriebsurlaub_id', null);
    expect(data ?? []).toEqual([{ von: fr, bis: fr }]);
  }).toPass({ timeout: 15_000 });
  await keineFehlermeldung(page);
});

test('Weg 6: „Wo muss ich morgen hin und wen rufe ich an?“ — Plan, morgen, die Nummer steht im Bild', async ({ page }) => {
  const morgen = iso(1);
  await admin.from('projects').update({ contact_phone: TELEFON }).eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  expect((await admin.from('assignments').insert({
    company_id: BETRIEB, date: morgen, project_number: BAUSTELLE.nummer, user_id: await uid(MONTEUR.email), user_name: MONTEUR.name,
    zeit_von: '07:00', zeit_bis: '15:30',
  })).error).toBeNull();

  await anmelden(page, MONTEUR.email);
  await menue(page, 'Mein Einsatzplan', 'Plan');
  const kalender = page.locator('.monatskalender');
  await expect(kalender).toBeVisible({ timeout: 15_000 });
  // Am Monatsletzten liegt morgen im nächsten Monat.
  if (morgen.slice(0, 7) !== iso(0).slice(0, 7)) await page.getByRole('button', { name: 'Nächster Monat', exact: true }).click();
  await kalender.getByRole('button', { name: /, 1 Einsatz/ }).click();
  const [, m, t] = morgen.split('-');
  const titel = page.getByRole('heading', { name: new RegExp(`^Einsätze am .*${t}\\.${m}\\.`) });
  await expect(titel).toBeInViewport({ ratio: 1 });
  const liste = page.locator('section.karte').filter({ has: titel });
  await expect(liste.getByText(BAUSTELLE.kunde).first()).toBeVisible();
  await expect(liste.getByRole('link', { name: /in Google Maps öffnen/ }).locator('visible=true')).toHaveCount(1);
  await expect(liste.locator('a[href^="tel:"]').locator('visible=true')).toHaveAttribute('href', 'tel:+436641234567');
  await keineFehlermeldung(page);
});

test('Weg 7: „Ich schreibe dem Büro ein Foto“ — sechs Tipps, danach steht es im Postfach des Büros', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await anmelden(page, MONTEUR.email);
  await menue(page, 'Nachrichten');
  await page.getByRole('button', { name: 'Neue Nachricht' }).click();
  await page.getByRole('button', { name: new RegExp(BUERO.name) }).click();
  await expect(page).toHaveURL(/\/nachrichten\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  // Am Handy die Kamera (`capture`), ab dem Tablet der Anhang — hier wählt der Browser die Datei.
  await page.locator(amHandy(page) ? '#nachricht-kamera' : '#nachricht-dateien').setInputFiles({ name: 'therme.png', mimeType: 'image/png', buffer: BILD });
  await expect(page.getByText('therme.png')).toBeVisible();
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByRole('list', { name: 'Verlauf' }).getByRole('img', { name: 'therme.png' })).toBeVisible({ timeout: 15_000 });
  await keineFehlermeldung(page);

  const buero = await (await browser.newContext()).newPage();
  await anmelden(buero, BUERO.email);
  await menue(buero, 'Nachrichten');
  // Heute: in der Zeile steht nur die Uhrzeit (D1-I14).
  const zeile = buero.locator('.postfach-zeile').filter({ hasText: MONTEUR.name });
  await expect(zeile.locator('.postfach-zeit > [aria-hidden]')).toHaveText(/^\d\d:\d\d$/, { timeout: 15_000 });
  await zeile.getByRole('link').click();
  await expect(buero.getByRole('img', { name: 'therme.png' })).toBeVisible({ timeout: 15_000 });
  await keineFehlermeldung(buero);
});
