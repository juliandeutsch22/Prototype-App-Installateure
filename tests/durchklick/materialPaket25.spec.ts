import { test, expect } from './grund';
import { admin, ARTIKEL, BAUSTELLE, BETRIEB, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung } from './helfer';

/**
 * MATERIAL, PAKET 25 (Durchsicht 23.11.2026) — drei ganze Wege im Browser
 * gegen die echte Datenbank:
 *
 *  1. Bestellen als Beleg (M-9): Einkaufsliste → „Bestellen …“ → Beleg mit
 *     Nummer → per Mail an den Großhändler (mit PDF im Mailfänger) → ein Teil
 *     geliefert → der Beleg sagt, was noch offen ist.
 *  2. Der Fahrer zählt vor (E-B11), das Lager bucht, danach wird das Fahrzeug
 *     nach seiner Bestückung aufgefüllt (E-B16).
 *  3. Verbrauch offen (M-6) → abbuchen → „Buchung zurücknehmen“ (Grenze 37).
 *
 * Gegenprobe: am Stand vor dem Paket gibt es keinen der drei Einstiege.
 */
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324';
const HAENDLER = 'Holter Probe 25';
const KENNZEICHEN = 'W-DK25';
const KUNDE = 'Familie Verbrauchprobe';

async function pflicht<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  expect(error).toBeNull();
  return data;
}

async function aufraeumen() {
  await pflicht(admin.from('work_sheets').delete().eq('company_id', BETRIEB).eq('customer_name', KUNDE));
  const { data: gh } = await admin.from('suppliers').select('id').eq('company_id', BETRIEB).eq('name', HAENDLER);
  for (const { id } of gh ?? []) {
    await pflicht(admin.from('einkauf_posten').delete().eq('supplier_id', id));
    await pflicht(admin.from('material_orders').delete().eq('supplier_id', id));
    await pflicht(admin.from('beleg_versand').delete().eq('company_id', BETRIEB).like('beleg_nummer', 'BE-%'));
    await pflicht(admin.from('bestellungen').delete().eq('supplier_id', id));
    await pflicht(admin.from('suppliers').delete().eq('id', id));
  }
  const { data: f } = await admin.from('fahrzeuge').select('id').eq('company_id', BETRIEB).eq('kennzeichen', KENNZEICHEN);
  for (const { id } of f ?? []) {
    const { data: o } = await admin.from('lagerorte').select('id').eq('fahrzeug_id', id);
    for (const { id: ort } of o ?? []) {
      await pflicht(admin.from('inventuren').delete().eq('lagerort_id', ort));
      await pflicht(admin.from('lagerbewegungen').delete().or(`lagerort_id.eq.${ort},gegenort_id.eq.${ort}`));
      await pflicht(admin.from('lagerbestaende').delete().eq('lagerort_id', ort));
      await pflicht(admin.from('lagerorte').delete().eq('id', ort));
    }
    await pflicht(admin.from('fahrzeuge').delete().eq('id', id));
  }
  await pflicht(admin.from('companies').update({ lager_fahrer_zaehlt: false, beleg_mail_antwort: null }).eq('id', BETRIEB));
}
test.beforeEach(aufraeumen);
test.afterEach(aufraeumen);

const artikel = async () =>
  (await pflicht(admin.from('materials').select('id, stock').eq('company_id', BETRIEB).eq('name', ARTIKEL.name).single()))!;
const kennung = async (email: string) =>
  (await pflicht(admin.from('users').select('id').eq('company_id', BETRIEB).eq('email', email).single()))!.id as string;
const bild = (name: string, ganz = false) => ({ path: test.info().outputPath(`${name}.png`), fullPage: ganz });

/** Ein Fahrzeug des Monteurs mit seinem Lagerort. */
async function fahrzeug(): Promise<string> {
  const f = await pflicht(admin.from('fahrzeuge').insert({
    company_id: BETRIEB, kennzeichen: KENNZEICHEN, standardfahrer_uid: await kennung(MONTEUR.email), aktiv: true,
  }).select('id').single());
  const da = await admin.from('lagerorte').select('id').eq('fahrzeug_id', f!.id).maybeSingle();
  if (da.data) return da.data.id as string;
  return (await pflicht(admin.from('lagerorte').insert({
    company_id: BETRIEB, art: 'fahrzeug', bezeichnung: KENNZEICHEN, fahrzeug_id: f!.id, aktiv: true,
  }).select('id').single()))!.id as string;
}

test('Bestellen als Beleg: Nummer, Lieferort, Mail an den Großhändler, Teillieferung', async ({ page }) => {
  test.setTimeout(180_000);
  await pflicht(admin.from('companies').update({ beleg_mail_antwort: 'buero@durchklick.test' }).eq('id', BETRIEB));
  const gh = (await pflicht(admin.from('suppliers').insert({
    company_id: BETRIEB, name: HAENDLER, customer_number: '4711', bestell_email: 'vertreter@holter.test',
  }).select('id').single()))!.id as string;
  const a = await artikel();
  await pflicht(admin.from('einkauf_posten').insert({
    id: crypto.randomUUID(), company_id: BETRIEB, material_id: a.id, material_name: ARTIKEL.name, menge: 10, einheit: ARTIKEL.einheit,
    supplier_id: gh, angelegt_von_uid: await kennung(CHEFIN.email), angelegt_von_name: CHEFIN.name,
  }));

  await anmelden(page, CHEFIN.email);
  await page.goto('/anforderungen?reiter=einkauf');
  await expect(page.getByRole('button', { name: 'Bestellen …' })).toBeVisible({ timeout: 20_000 });
  await page.screenshot(bild('einkauf-vorher', true));
  await page.getByRole('button', { name: 'Bestellen …' }).click();
  const f = page.getByRole('dialog', { name: 'Bestellen' });
  await expect(f.getByLabel('Anschrift des Lagers')).toHaveValue('Prüfgasse 1, 1010 Wien');
  await f.getByLabel('Anschrift des Lagers').fill('Lagerweg 3, 1230 Wien');
  await page.screenshot(bild('bestellen'));
  await f.getByRole('button', { name: 'Bestellt', exact: true }).click();

  // Der Beleg steht da, mit Nummer; die Zeile ist bestellt.
  const beleg = page.getByRole('dialog', { name: /^Bestellung BE-\d{4}-\d{4}$/ });
  await expect(beleg).toBeVisible({ timeout: 20_000 });
  await expect(beleg).toContainText('Lager, Lagerweg 3, 1230 Wien');
  await expect(beleg.getByRole('listitem').filter({ hasText: ARTIKEL.name })).toContainText('10');
  await page.screenshot(bild('beleg'));
  const b = (await pflicht(admin.from('bestellungen').select('id, nummer').eq('supplier_id', gh).single()))!;
  const posten = (await pflicht(admin.from('einkauf_posten').select('bestellung_id, bestellt_am').eq('supplier_id', gh).single()))!;
  expect(posten.bestellung_id).toBe(b.id);
  expect(posten.bestellt_am).not.toBeNull();

  // Per Mail an den Großhändler, das PDF hängt daran.
  await beleg.getByRole('button', { name: 'Per Mail senden …' }).click();
  const mail = page.getByRole('dialog', { name: 'Bestellung per Mail' });
  await expect(mail.getByLabel(/^An/)).toHaveValue('vertreter@holter.test');
  const betreff = `Bestellung ${b.nummer} Probe ${Date.now()}`;
  await mail.getByLabel(/^Betreff/).fill(betreff);
  await page.screenshot(bild('mail'));
  await mail.getByRole('button', { name: 'Senden' }).click();
  await expect(mail).toBeHidden({ timeout: 30_000 });
  await expect(beleg.locator('dl')).toContainText('an vertreter@holter.test', { timeout: 15_000 });
  const suche = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`subject:"${betreff}"`)}`)).json() as { messages: { ID: string }[] };
  expect(suche.messages).toHaveLength(1);
  const m = await (await fetch(`${MAILPIT}/api/v1/message/${suche.messages[0].ID}`)).json() as {
    To: { Address: string }[]; Text: string; Attachments: { FileName: string }[];
  };
  expect(m.To.map((x) => x.Address)).toEqual(['vertreter@holter.test']);
  expect(m.Text).toContain('Lagerweg 3');
  expect(m.Attachments.map((x) => x.FileName)).toEqual([`Bestellung_${b.nummer}.pdf`]);
  await page.keyboard.press('Escape');
  await expect(beleg).toBeHidden();

  // Ein Teil kommt: der Rest bleibt unter derselben Bestellung.
  await expect(page.getByRole('button', { name: `Bestellung ${b.nummer}` })).toBeVisible();
  await page.screenshot(bild('einkauf-bestellt', true));
  await page.getByRole('button', { name: 'Geliefert …' }).click();
  const da = page.getByRole('dialog', { name: 'Lieferung buchen' });
  await da.getByLabel('Geliefert', { exact: true }).fill('4');
  await da.getByRole('button', { name: /buchen|Geliefert/i }).click();
  await expect.poll(async () => Number((await artikel()).stock), { timeout: 15_000 }).toBe(Number(a.stock) + 4);
  await page.getByRole('button', { name: `Bestellung ${b.nummer}` }).click();
  await expect(beleg).toContainText(/6\sm noch offen/, { timeout: 15_000 });
  await page.keyboard.press('Escape');

  // Und in der Liste der Bestellungen.
  await expect(page.getByRole('heading', { name: 'Bestellungen', exact: true })).toBeVisible();
  await expect(page.locator('li', { hasText: b.nummer as string }).filter({ hasText: HAENDLER })).toContainText('1 von 1 offen');
  await keineFehlermeldung(page);
  await pflicht(admin.from('materials').update({ stock: a.stock }).eq('id', a.id));
});

test('Der Fahrer zählt vor, das Lager bucht — danach das Fahrzeug nach Bestückung auffüllen', async ({ browser }) => {
  test.setTimeout(180_000);
  const ort = await fahrzeug();
  const a = await artikel();
  await pflicht(admin.from('lagerbestaende').insert({ company_id: BETRIEB, lagerort_id: ort, material_id: a.id, menge: 5 }));
  await pflicht(admin.from('companies').update({ lager_fahrer_zaehlt: true }).eq('id', BETRIEB));
  const imBus = async () => Number((await pflicht(admin.from('lagerbestaende').select('menge')
    .eq('lagerort_id', ort).eq('material_id', a.id).single()))!.menge);
  const groesse = test.info().project.use.viewport ?? { width: 1280, height: 800 };

  // Der Fahrer: „Mein Fahrzeug“ → zählen → abgeben. Der Bestand bleibt.
  const fahrer = await (await browser.newContext({ viewport: groesse })).newPage();
  await anmelden(fahrer, MONTEUR.email);
  await fahrer.goto('/material');
  await fahrer.getByRole('button', { name: 'Fahrzeug zählen' }).click();
  await expect(fahrer).toHaveURL(/\/material\/zaehlen\//, { timeout: 20_000 });
  await fahrer.getByRole('textbox', { name: `${ARTIKEL.name}: gezählt in m` }).fill('3');
  await fahrer.keyboard.press('Enter');
  await fahrer.screenshot(bild('vorzaehlen'));
  await fahrer.getByRole('button', { name: 'Zählung abgeben' }).click();
  await fahrer.getByRole('dialog', { name: 'Zählung abgeben?' }).getByRole('button', { name: 'Abgeben' }).click();
  await expect(fahrer.getByText(/Das Lager prüft und bucht/).first()).toBeVisible();
  expect(await imBus()).toBe(5);

  // Das Lager: die Startseite nennt die Abgabe, gebucht wird dort.
  const lager = await (await browser.newContext({ viewport: groesse })).newPage();
  await anmelden(lager, CHEFIN.email);
  await lager.goto('/lager?reiter=inventur');
  await lager.getByRole('button', { name: new RegExp(KENNZEICHEN) }).or(lager.getByRole('link', { name: new RegExp(KENNZEICHEN) })).first().click();
  await lager.getByRole('button', { name: 'Abweichungen buchen' }).click();
  await lager.getByRole('dialog', { name: 'Abweichungen buchen' }).getByRole('button', { name: 'Buchen', exact: true }).click();
  await expect(lager.getByText(/Zählliste gebucht/)).toBeVisible({ timeout: 20_000 });
  expect(await imBus()).toBe(3);

  // Bestückung festlegen und auffüllen.
  await lager.goto(`/lager?ort=${ort}`);
  await lager.getByRole('button', { name: 'Bestückung festlegen …' }).click();
  const fenster = lager.getByRole('dialog', { name: new RegExp(`${KENNZEICHEN} auffüllen`) });
  await fenster.getByLabel('Übernehmen von').selectOption({ label: 'Was gerade im Fahrzeug liegt' });
  await fenster.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  const soll = fenster.getByRole('textbox', { name: `${ARTIKEL.name}: soll im Fahrzeug liegen, in m` });
  await expect(soll).toHaveValue('3', { timeout: 15_000 });
  await soll.fill('8');
  await soll.press('Tab');
  await expect.poll(async () => Number((await pflicht(admin.from('fahrzeug_bestueckung').select('soll').eq('lagerort_id', ort).single()))!.soll)).toBe(8);
  await fenster.getByRole('button', { name: /^Fehlt/ }).click();
  await expect(fenster.getByRole('textbox', { name: `${ARTIKEL.name}: umlagern in m` })).toHaveValue('5');
  await lager.screenshot(bild('auffuellen'));
  await fenster.getByRole('button', { name: 'Umlagern', exact: true }).click();
  await expect(fenster).toBeHidden({ timeout: 15_000 });
  await expect(lager.getByText('Vollständig bestückt.')).toBeVisible();
  expect(await imBus()).toBe(8);
  expect(Number((await artikel()).stock)).toBe(Number(a.stock) - 5);
  await keineFehlermeldung(fahrer);
  await keineFehlermeldung(lager);
  await pflicht(admin.from('materials').update({ stock: a.stock }).eq('id', a.id));
});

test('Verbrauch offen: vom Schein abbuchen und die Buchung wieder zurücknehmen', async ({ page }) => {
  test.setTimeout(120_000);
  const a = await artikel();
  const id = crypto.randomUUID();
  await pflicht(admin.from('work_sheets').insert({
    id, company_id: BETRIEB, project_number: BAUSTELLE.nummer, customer_name: KUNDE, datum: new Date().toISOString().slice(0, 10),
    status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: await kennung(MONTEUR.email), erstellt_von_name: MONTEUR.name,
  }));
  await pflicht(admin.from('work_sheet_material').insert({
    company_id: BETRIEB, work_sheet_id: id, position: 0, name: ARTIKEL.name, menge: 6, einheit: ARTIKEL.einheit, material_id: a.id,
  }));
  const u = { name: 'Unterschrift', bild: 'data:image/png;base64,AAA', geraetZeit: Date.now() };
  await pflicht(admin.from('work_sheets').update({
    status: 'Unterschrieben', unterschrieben_am: new Date().toISOString(), unterschrift_monteur: u, unterschrift_kunde: u,
  }).eq('id', id));

  await anmelden(page, CHEFIN.email);
  // Der Weg dorthin: die Kennzahl im Lager (am Handy steht sie nur, wenn etwas offen ist).
  await page.goto('/lager');
  const kennzahl = page.getByRole('link', { name: /Verbrauch offen/ });
  await expect(kennzahl).toBeVisible({ timeout: 20_000 });
  await page.screenshot(bild('lager'));
  await kennzahl.click();
  await expect(page).toHaveURL(/filter=verbrauch-offen/);
  const zeile = page.locator('.zeile-ziel', { hasText: KUNDE });
  await expect(zeile).toBeVisible({ timeout: 20_000 });
  // Nur diese Prüfung, nicht noch die der Zeiten daneben.
  await expect(page.getByRole('heading', { name: /Stunden ohne Buchung/ })).toHaveCount(0);
  await page.screenshot(bild('verbrauch-offen'));
  await zeile.click();
  const schein = page.getByRole('dialog').first();
  await schein.getByRole('button', { name: 'Abbuchen', exact: true }).click();
  await expect(schein.getByRole('region', { name: 'Vom Lager abgebucht' })).toBeVisible({ timeout: 15_000 });
  expect(Number((await artikel()).stock)).toBe(Number(a.stock) - 6);

  await schein.getByRole('button', { name: 'Buchung zurücknehmen …' }).click();
  const frage = page.getByRole('dialog', { name: 'Buchung zurücknehmen?' });
  await expect(frage).toBeInViewport({ ratio: 0.9 });
  await page.screenshot(bild('zuruecknehmen'));
  await frage.getByRole('button', { name: 'Zurücknehmen' }).click();
  await expect(schein.getByRole('button', { name: 'Abbuchen', exact: true })).toBeVisible({ timeout: 15_000 });
  expect(Number((await artikel()).stock)).toBe(Number(a.stock));
  await keineFehlermeldung(page);
});
