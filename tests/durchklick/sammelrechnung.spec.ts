import { test, expect } from './grund';
import { admin, BAUSTELLE, BETRIEB, BUERO, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung, ohneFehler } from './helfer';

/**
 * EINE RECHNUNG AN DIE HAUSVERWALTUNG ÜBER MEHRERE BAUSTELLEN (E-F5,
 * 26.12.2026) — der ganze Weg: zusammenstellen, ausstellen, in jeder Akte
 * finden, ohne eine der Baustellen neu ausstellen, danach ist deren Stunde
 * wieder frei.
 *
 * Gegenprobe: vor der Änderung gibt es „Weitere Baustellen auf dieselbe
 * Rechnung“ nicht — der Weg bricht beim zweiten Schritt ab.
 */
const VERWALTUNG = 'Muster Sammelverwaltung';
const ZWEITE = 'D-2026-SAMMEL';
let zweite: string;

async function abraeumen() {
  await admin.from('invoices').delete().eq('company_id', BETRIEB);
  await admin.from('time_entries').delete().eq('company_id', BETRIEB);
  await admin.from('projects').delete().eq('company_id', BETRIEB).eq('project_number', ZWEITE);
  await admin.from('projects').update({ rechnung_an: null }).eq('company_id', BETRIEB);
  await admin.from('customers').delete().eq('company_id', BETRIEB).eq('name', VERWALTUNG);
}

test.beforeEach(async () => {
  await abraeumen();
  for (const tabelle of ['material_orders', 'einsatz_material', 'work_sheets']) {
    await admin.from(tabelle).delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  }
  const pflicht = async <T,>(p: PromiseLike<{ data: T; error: { message: string } | null }>) => {
    const { data, error } = await p;
    if (error) throw new Error(error.message);
    return data;
  };
  const hv = (await pflicht(admin.from('customers').insert({
    company_id: BETRIEB, name: VERWALTUNG, strasse: 'Ring 1', plz: '1010', ort: 'Wien', kundenart: 'unternehmen',
  }).select('id').single()))!.id as string;
  await pflicht(admin.from('projects').update({ rechnung_an: hv }).eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer).select('id'));
  zweite = (await pflicht(admin.from('projects').insert({
    company_id: BETRIEB, project_number: ZWEITE, customer_name: 'Familie Sommer', bezeichnung: 'Top 7', address: 'Ring 5, 1010 Wien', status: 'Aktiv', rechnung_an: hv,
  }).select('id').single()))!.id as string;
  const { id: monteur } = (await pflicht(admin.from('users').select('id').eq('email', MONTEUR.email).single()))!;
  await pflicht(admin.from('time_entries').insert([[BAUSTELLE.nummer, '2026-09-01'], [ZWEITE, '2026-09-03']].map(([nummer, tag]) => ({
    id: crypto.randomUUID(), company_id: BETRIEB, user_id: monteur, user_name: MONTEUR.name, date: tag, status: 'Anwesend',
    start_time: '07:00', end_time: '16:00', break_duration: 30, project_number: nummer, source: 'manual',
  }))).select('id'));
});
test.afterEach(abraeumen);

const rechnungen = async () => (await admin.from('invoices').select('*').eq('company_id', BETRIEB).order('created_at')).data!;
const verrechnetMit = async (nummer: string) => (await admin.from('time_entries').select('is_billed, invoice_number').eq('company_id', BETRIEB).eq('project_number', nummer).single()).data!;

test('zwei Baustellen auf einer Rechnung, in jeder Akte ihr Anteil, eine davon wieder herunter', async ({ page }) => {
  test.setTimeout(150_000);
  const fehler = ohneFehler(page);

  // 1. Zusammenstellen.
  await anmelden(page, BUERO.email);
  await page.goto('/invoices');
  await page.getByRole('button', { name: 'Neue Rechnung' }).first().click();
  await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
  await page.getByRole('button', { name: 'Weitere Baustellen auf dieselbe Rechnung' }).click();
  const wahl = page.getByRole('dialog', { name: 'Weitere Baustellen' });
  await wahl.getByRole('checkbox', { name: new RegExp(ZWEITE) }).click();
  await wahl.getByRole('button', { name: 'Übernehmen (1)' }).click();
  await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();
  await expect(page.getByLabel(`Baustelle ${ZWEITE}: Bezeichnung`)).toHaveValue(/Familie Sommer · Top 7 · Ring 5/);
  await expect(page.locator(`#leistung-von-${ZWEITE}`)).toHaveValue('2026-09-03');
  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

  // 2. EINE Rechnung, je Baustelle ihr Betrag und ihre Stunde.
  let nummer = '';
  await expect(async () => {
    const [r, ...mehr] = await rechnungen();
    expect(mehr).toEqual([]);
    expect(r).toMatchObject({ customer_name: VERWALTUNG, project_number: BAUSTELLE.nummer, weitere_baustellen: ZWEITE, leistung_von: '2026-09-01', leistung_bis: '2026-09-03' });
    expect(r.baustellen).toHaveLength(2);
    nummer = r.invoice_number as string;
  }).toPass({ timeout: 25_000 });
  expect(await verrechnetMit(ZWEITE)).toEqual({ is_billed: true, invoice_number: nummer });
  await keineFehlermeldung(page);

  // 3. Das Fenster der Rechnung nennt beide; von dort neu ausstellen, ohne die zweite.
  await page.goto('/invoices');
  await page.getByRole('button', { name: new RegExp(nummer) }).first().click();
  const fenster = page.getByRole('dialog', { name: `Rechnung ${nummer}` });
  await expect(fenster.getByText(ZWEITE, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await fenster.getByRole('button', { name: `Weitere Aktionen für Rechnung ${nummer}` }).click();
  await page.getByRole('menuitem', { name: 'Stornieren und neu ausstellen …' }).click();
  const grund = page.getByRole('dialog', { name: /Stornieren und neu ausstellen/ });
  await grund.getByLabel(/Grund/).fill('Top 7 bekommt eine eigene Rechnung');
  await grund.getByRole('button', { name: 'Neue Rechnung vorbereiten' }).click();
  await page.getByRole('button', { name: `Baustelle ${ZWEITE} von der Rechnung nehmen` }).click();
  await expect(page.getByLabel(`Baustelle ${ZWEITE}: Bezeichnung`)).toHaveCount(0);
  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();
  await expect(async () => {
    const [alt, neu] = await rechnungen();
    expect(alt.payment_status).toBe('Storniert');
    expect(neu).toMatchObject({ project_number: BAUSTELLE.nummer, baustellen: null, leistung_bis: '2026-09-01' });
    expect(neu.total_netto).toBe(alt.baustellen[0].netto);
    expect(await verrechnetMit(BAUSTELLE.nummer)).toEqual({ is_billed: true, invoice_number: neu.invoice_number });
    expect((await verrechnetMit(ZWEITE)).is_billed).toBe(false);
  }).toPass({ timeout: 25_000 });
  await keineFehlermeldung(page);
  expect(fehler).toEqual([]);
});

test('jede Akte findet die Sammelrechnung und nennt ihren eigenen Anteil', async ({ page }) => {
  test.setTimeout(90_000);
  const fehler = ohneFehler(page);
  const zeile = (nummer: string, netto: number, tag: string) => ({ projectNumber: nummer, netto, nachlass: 0, leistungVon: tag, leistungBis: tag, nachAufwand: true });
  const { error } = await admin.from('invoices').insert({
    id: crypto.randomUUID(), company_id: BETRIEB, invoice_number: 'RE-2026-0777', project_number: BAUSTELLE.nummer, customer_name: VERWALTUNG,
    invoice_date: '2026-09-10', due_date: '2026-09-24', leistung_von: '2026-09-01', leistung_bis: '2026-09-03', art: 'einzel', vat_rate: 0.2,
    total_netto: 1500, total_vat: 300, total_brutto: 1800, payment_status: 'Offen', weitere_baustellen: ZWEITE, material_je_ausgabe: true,
    baustellen: [zeile(BAUSTELLE.nummer, 1000, '2026-09-01'), { ...zeile(ZWEITE, 500, '2026-09-03'), projectId: zweite }],
  });
  if (error) throw new Error(error.message);
  await anmelden(page, CHEFIN.email);
  await page.goto(`/admin-projects/${zweite}`);
  const rechnung = page.getByText('RE-2026-0777').first();
  await expect(rechnung).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Anteil an 2 Baustellen/).first()).toBeVisible();
  await expect(page.getByText(/€\s600,00/).first()).toBeVisible();
  // Ihr Fenster zeigt den ganzen Beleg, wie ihn die Hausverwaltung hat.
  await rechnung.click();
  const fenster = page.getByRole('dialog', { name: 'Rechnung RE-2026-0777' });
  await expect(fenster.getByText(/€\s1\s800,00/).first()).toBeVisible();
  await expect(fenster.getByText('01.09.2026 – 03.09.2026')).toBeVisible();
  await keineFehlermeldung(page);
  expect(fehler).toEqual([]);
});
