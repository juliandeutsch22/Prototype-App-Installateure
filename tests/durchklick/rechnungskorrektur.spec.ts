import { test, expect } from '@playwright/test';
import { admin, BAUSTELLE, BETRIEB, CHEFIN } from './aufbau';
import { anmelden, imMenue, keineFehlermeldung } from './helfer';

/**
 * RECHNUNGSKORREKTUR (G-10 Teil 2, K-10) — der ganze Weg im Browser: aus dem
 * ⋯ der Rechnung ausstellen, das PDF aus der Meldung laden, an der Rechnung
 * sehen, was danach offen ist, und die Korrektur mit einem eigenen Beleg
 * wieder aufheben. Die Beträge der Rechnung selbst bleiben unberührt.
 */
const NUMMER = 'RE-KORR-1';

async function abraeumen() {
  // Korrekturen und ihre Zeilen unter den Eingängen hängen an der Rechnung und gehen mit ihr.
  const { error } = await admin.from('invoices').delete().eq('company_id', BETRIEB).eq('invoice_number', NUMMER);
  expect(error).toBeNull();
}
test.beforeEach(abraeumen);
test.afterEach(abraeumen);

test('Rechnung mindern: Korrektur ausstellen, PDF laden, Rest sehen, wieder aufheben', async ({ page }) => {
  test.setTimeout(150_000);
  const { data: kunde } = await admin.from('customers').select('id').eq('company_id', BETRIEB).eq('name', BAUSTELLE.kunde).single();
  const rechnung = await admin.from('invoices').insert({
    company_id: BETRIEB, invoice_number: NUMMER, project_number: BAUSTELLE.nummer, customer_id: kunde!.id,
    customer_name: BAUSTELLE.kunde, invoice_date: '2026-11-02', due_date: '2027-11-16',
    subtotal_netto: 600, total_netto: 600, total_vat: 120, total_brutto: 720, vat_rate: 0.2, payment_status: 'Offen',
  }).select('id').single();
  expect(rechnung.error).toBeNull();
  const id = rechnung.data!.id as string;
  const zeile = await admin.from('invoice_lines').insert({
    company_id: BETRIEB, invoice_id: id, position: 1, label: 'Therme getauscht', qty: 1, unit: 'Pausch.', unit_price: 600, netto: 600,
  });
  expect(zeile.error).toBeNull();
  const stand = async () => (await admin.from('invoices')
    .select('total_brutto, korrektur_brutto, payment_status').eq('id', id).single()).data!;

  await anmelden(page, CHEFIN.email);
  const fenster = page.getByRole('dialog', { name: `Rechnung ${NUMMER}` });
  const oeffnen = async () => {
    await page.goto(`/invoices?oeffnen=${id}`);
    await expect(fenster.getByText('Therme getauscht')).toBeVisible({ timeout: 20_000 });
  };
  await oeffnen();
  await (await imMenue(page, fenster, 'Rechnungskorrektur ausstellen …')).click();

  const korrektur = page.getByRole('dialog', { name: `Rechnungskorrektur zu ${NUMMER}` });
  await korrektur.getByLabel('Bezeichnung').fill('Nachlass wegen Verzögerung');
  await korrektur.getByLabel(/^Einzelpreis/).fill('100');
  // Ohne Grund geht es nicht: er steht auf dem Beleg.
  await korrektur.getByRole('button', { name: 'Ausstellen' }).click();
  await expect(korrektur.getByText('Bitte einen Grund angeben — er steht auf dem Beleg.')).toBeVisible();
  await korrektur.getByLabel('Grund').fill('Termin um zwei Wochen verschoben');
  const wirkung = korrektur.getByLabel('Wirkung der Korrektur');
  await expect(wirkung).toContainText(/120,00/);
  await expect(wirkung).toContainText(/Danach offen.*600,00/);
  await korrektur.getByRole('button', { name: 'Ausstellen' }).click();
  await expect(korrektur).toHaveCount(0, { timeout: 20_000 });

  // Das PDF kommt aus der Meldung — ohne die Rechnung noch einmal zu suchen.
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByRole('button', { name: 'PDF laden' }).last().click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  expect(await stand()).toEqual({ total_brutto: 720, korrektur_brutto: 120, payment_status: 'Offen' });
  const { data: belege } = await admin.from('rechnungskorrekturen').select('nummer, brutto, hebt_auf').eq('invoice_id', id);
  expect(belege).toHaveLength(1);
  expect(belege![0]).toMatchObject({ brutto: -120, hebt_auf: null });
  const nummer = belege![0].nummer as string;

  // An der Rechnung: der Beleg mit Nummer, gefordert wird nur noch der Rest.
  await oeffnen();
  await expect(fenster.getByText(nummer).first()).toBeVisible();
  await expect(fenster.getByText(/600,00/).first()).toBeVisible();

  await fenster.getByRole('button', { name: `${nummer} aufheben` }).click();
  const frage = page.getByRole('dialog', { name: 'Rechnungskorrektur aufheben?' });
  await frage.getByLabel('Grund').fill('Nachlass doch nicht vereinbart');
  await frage.getByRole('button', { name: 'Aufheben' }).click();
  await expect(frage).toHaveCount(0, { timeout: 20_000 });
  expect(await stand()).toEqual({ total_brutto: 720, korrektur_brutto: 0, payment_status: 'Offen' });

  // Beide Belege bleiben stehen; ein zweites Aufheben gibt es nicht.
  await oeffnen();
  await expect(fenster.getByText(nummer).first()).toBeVisible();
  await expect(fenster.getByRole('button', { name: `${nummer} aufheben` })).toHaveCount(0);
  await keineFehlermeldung(page);
});
