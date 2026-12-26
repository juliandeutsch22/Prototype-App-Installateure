import { test, expect } from './grund';
import { admin, BAUSTELLE, BETRIEB, BUERO, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung, ohneFehler, seitenAktion } from './helfer';

/**
 * DER MIETER BESTELLT, DER VERMIETER ZAHLT, DIE HAUSVERWALTUNG BEKOMMT DIE
 * POST (E-B9, 26.12.2026) — der ganze Weg: die Baustelle sagt, an wen die
 * Rechnung geht; die Rechnung nimmt Empfänger, Konditionen und Zustellung
 * von dort; sie steht danach in allen drei Akten, offen nur beim Vermieter.
 *
 * Gegenprobe: vor der Änderung gibt es an der Baustelle kein Feld „Rechnung
 * geht an“ — der Weg bricht beim ersten Schritt ab.
 */
const VERMIETER = 'Vera Vermieterin';
const VERWALTUNG = 'Muster Hausverwaltung';
let mieter: string;
let vermieter: string;
let verwaltung: string;
let baustelle: string;

async function abraeumen() {
  await admin.from('invoices').delete().eq('company_id', BETRIEB);
  await admin.from('time_entries').delete().eq('company_id', BETRIEB);
  await admin.from('projects').update({ rechnung_an: null, customer_id: null }).eq('company_id', BETRIEB);
  await admin.from('customers').delete().eq('company_id', BETRIEB).in('name', [VERMIETER, VERWALTUNG]);
}

test.beforeEach(async () => {
  await abraeumen();
  await admin.from('material_orders').delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  await admin.from('einsatz_material').delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  await admin.from('work_sheets').delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  const kunde = async (zeile: Record<string, unknown>) => {
    const { data, error } = await admin.from('customers').insert({ company_id: BETRIEB, ...zeile }).select('id').single();
    if (error) throw new Error(error.message);
    return data.id as string;
  };
  verwaltung = await kunde({ name: VERWALTUNG, strasse: 'Ring 1', plz: '1010', ort: 'Wien', kundenart: 'unternehmen' });
  vermieter = await kunde({ name: VERMIETER, strasse: 'Gartengasse 4', plz: '8200', ort: 'Gleisdorf', kundenart: 'privat', zahlungsziel_tage: 30, zustellung_an: verwaltung });
  mieter = (await admin.from('customers').select('id').eq('company_id', BETRIEB).eq('name', BAUSTELLE.kunde).single()).data!.id as string;
  baustelle = (await admin.from('projects').select('id').eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer).single()).data!.id as string;
  // Der Aufbau führt die Baustelle nur mit dem Namen; hier ist sie mit dem Mieter verknüpft (danach wieder nicht).
  await admin.from('projects').update({ customer_id: mieter }).eq('id', baustelle);
  const { data: leute } = await admin.from('users').select('id').eq('email', MONTEUR.email).single();
  const { error } = await admin.from('time_entries').insert({
    id: crypto.randomUUID(), company_id: BETRIEB, user_id: leute!.id, user_name: MONTEUR.name, date: '2026-09-01', status: 'Anwesend',
    start_time: '07:00', end_time: '16:00', break_duration: 30, project_number: BAUSTELLE.nummer, source: 'manual',
  });
  if (error) throw new Error(error.message);
});
test.afterEach(abraeumen);

test('von der Baustelle bis in die Akten: Empfänger und Zustellung', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const fehler = ohneFehler(page);

  // 1. Die Baustelle: Rechnung geht an die Vermieterin.
  await anmelden(page, CHEFIN.email);
  await page.goto(`/admin-projects/${baustelle}`);
  await (await seitenAktion(page, 'Bearbeiten')).click();
  await page.getByRole('button', { name: 'Rechnung geht an: ändern' }).click();
  await page.getByRole('searchbox', { name: 'Rechnung geht an' }).fill('Vera');
  await page.getByRole('button', { name: VERMIETER }).click();
  await expect(page.getByRole('group', { name: 'Rechnung geht an' })).toContainText('8200 Gleisdorf');
  await page.getByRole('group', { name: 'Rechnung geht an' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(async () => {
    const { data } = await admin.from('projects').select('rechnung_an').eq('id', baustelle).single();
    expect(data!.rechnung_an).toBe(vermieter);
  }).toPass({ timeout: 15_000 });

  // 2. Das Büro stellt die Rechnung: alles schon richtig vorbelegt.
  const buero = await (await browser.newContext({ locale: 'de-AT', timezoneId: 'Europe/Vienna', viewport: page.viewportSize() ?? undefined })).newPage();
  await anmelden(buero, BUERO.email);
  await buero.goto('/invoices');
  await buero.getByRole('button', { name: 'Neue Rechnung' }).first().click();
  await buero.locator('#invproj').selectOption(BAUSTELLE.nummer);
  await buero.getByRole('button', { name: 'Positionen zusammenstellen' }).click();
  await expect(buero.getByRole('group', { name: 'Rechnung geht an' })).toContainText(VERMIETER);
  await expect(buero.getByRole('group', { name: 'Rechnung geht an' })).toContainText(`Leistung für ${BAUSTELLE.kunde}`);
  await expect(buero.getByRole('group', { name: 'Zustellen an (p. A.)' })).toContainText(VERWALTUNG);
  await buero.getByRole('group', { name: 'Rechnung geht an' }).scrollIntoViewIfNeeded();
  await buero.getByRole('button', { name: /Rechnung erstellen/ }).click();
  let nummer = '';
  await expect(async () => {
    const { data } = await admin.from('invoices').select('*').eq('company_id', BETRIEB);
    expect(data).toHaveLength(1);
    expect(data![0]).toMatchObject({
      customer_id: vermieter, customer_name: VERMIETER, address: 'Gartengasse 4, 8200 Gleisdorf',
      zustellung_customer_id: verwaltung, zustellung_name: VERWALTUNG, zustellung_anschrift: 'Ring 1, 1010 Wien', project_number: BAUSTELLE.nummer,
    });
    nummer = data![0].invoice_number as string;
  }).toPass({ timeout: 25_000 });
  await keineFehlermeldung(buero);
  await buero.context().close();

  // 3. Die Akten: beim Mieter mit „an …“ und nicht offen, bei der Vermieterin offen.
  await page.goto(`/customers/${mieter}`);
  await expect(page.getByRole('heading', { name: /^Offen/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('section', { has: page.getByRole('heading', { name: /^Offen/ }) })).not.toContainText(nummer);
  await page.getByRole('tab', { name: 'Belege' }).click();
  await expect(page.locator('#k-rechnungen').getByRole('button', { name: new RegExp(nummer) })).toContainText(`an ${VERMIETER}`);
  await page.goto(`/customers/${vermieter}`);
  await expect(page.locator('section', { has: page.getByRole('heading', { name: /^Offen \(1\)/ }) })).toContainText(nummer, { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Stammdaten' }).click();
  await expect(page.getByRole('link', { name: VERWALTUNG })).toBeVisible();
  // Das Fenster der Rechnung nennt, wohin sie zugestellt wurde.
  await page.getByRole('tab', { name: 'Belege' }).click();
  await page.locator('#k-rechnungen').getByRole('button', { name: new RegExp(nummer) }).click();
  await expect(page.getByRole('dialog', { name: `Rechnung ${nummer}` })).toContainText(VERWALTUNG, { timeout: 15_000 });
  await keineFehlermeldung(page);
  expect(fehler).toEqual([]);
});
