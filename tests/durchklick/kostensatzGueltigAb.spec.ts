import { test, expect, type Page } from '@playwright/test';
import { admin, BETRIEB, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung, ohneFehler } from './helfer';

/**
 * KOSTENSÄTZE „GÜLTIG AB“ (Paket 29, G-15): die Chefin trägt eine
 * Lohnerhöhung mit ihrem Tag ein, die Nachkalkulation rechnet die Stunden
 * davor mit dem alten und die danach mit dem neuen Satz; zurückgenommen
 * rechnet alles wie vorher. Die Baustelle wird über die Suche gefunden.
 */
const NUMMER = 'B-2026-0929';
const KUNDE = 'Familie Lohnerhöhung';

async function aufraeumen() {
  await admin.from('time_entries').delete().eq('company_id', BETRIEB).eq('project_number', NUMMER);
  await admin.from('projects').delete().eq('company_id', BETRIEB).eq('project_number', NUMMER);
}
let vorher: { fach: number; helper: number; stufen: unknown; aenderungen: unknown } | null = null;

test.beforeAll(async () => {
  await aufraeumen();
  vorher = (await admin.from('betrieb_kostensaetze').select('fach, helper, stufen, aenderungen').eq('company_id', BETRIEB).maybeSingle()).data;
  const { error } = await admin.from('companies').update({ cost_rates: { fach: 40, helper: 25, stufen: {}, aenderungen: [] } }).eq('id', BETRIEB);
  expect(error).toBeNull();
  const { error: e2 } = await admin.from('projects').insert({ company_id: BETRIEB, project_number: NUMMER, customer_name: KUNDE, status: 'Abgeschlossen' });
  expect(e2).toBeNull();
  const { data: person } = await admin.from('users').select('id').eq('email', MONTEUR.email).single();
  const { error: e3 } = await admin.from('time_entries').insert(['2026-06-10', '2026-06-11'].map((date) => ({
    id: crypto.randomUUID(), company_id: BETRIEB, user_id: person!.id, date, status: 'Anwesend',
    start_time: '07:00', end_time: '15:30', break_duration: 30, project_number: NUMMER,
  })));
  expect(e3).toBeNull();
});
test.afterAll(async () => {
  await aufraeumen();
  if (vorher) await admin.from('companies').update({ cost_rates: vorher }).eq('id', BETRIEB);
  else await admin.from('betrieb_kostensaetze').delete().eq('company_id', BETRIEB);
});

async function personalkosten(page: Page, betrag: RegExp) {
  await page.goto('/costing');
  await page.getByRole('searchbox', { name: 'Baustelle suchen' }).fill('Lohnerhöhung');
  await page.getByRole('button', { name: new RegExp(NUMMER) }).or(page.getByRole('button', { name: new RegExp(KUNDE) })).first().click({ timeout: 20_000 });
  await expect(page.getByRole('dialog')).toContainText(betrag, { timeout: 20_000 });
}

test('Lohnerhöhung ab einem Tag: davor der alte Satz, danach der neue — und zurück', async ({ page }) => {
  const fehler = ohneFehler(page);
  await anmelden(page, CHEFIN.email);
  // Zweimal acht Stunden zu 40 €.
  await personalkosten(page, /640,00/);

  await page.goto('/settings/saetze');
  const feld = page.getByLabel('Kosten Facharbeiterstunde');
  await expect(feld).toHaveValue('40', { timeout: 20_000 });
  await expect(page.getByLabel(/^Gilt ab/)).toHaveCount(0);
  await feld.fill('50');
  await page.getByLabel(/^Gilt ab/).fill('2026-06-11');
  await expect(page.getByText('Stunden bis 10.06.2026 rechnen wie bisher.')).toBeVisible();
  await page.getByRole('button', { name: 'Sätze speichern' }).click();
  await expect(page.getByText('ab 11.06.2026')).toBeVisible({ timeout: 20_000 });
  await personalkosten(page, /720,00/);

  await page.goto('/settings/saetze');
  await page.getByRole('button', { name: 'Kostensätze ab 11.06.2026 zurücknehmen' }).click();
  await page.getByRole('dialog', { name: 'Änderung zurücknehmen?' }).getByRole('button', { name: 'Zurücknehmen' }).click();
  await expect(page.getByText('ab 11.06.2026')).toHaveCount(0, { timeout: 20_000 });
  await personalkosten(page, /640,00/);
  await keineFehlermeldung(page);
  expect(fehler).toEqual([]);
});
