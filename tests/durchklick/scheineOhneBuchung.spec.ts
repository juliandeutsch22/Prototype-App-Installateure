import { test, expect } from '@playwright/test';
import { admin, BAUSTELLE, BETRIEB, BUERO, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung } from './helfer';

/**
 * SCHEINE MIT STUNDEN OHNE BUCHUNG (P-9, Durchsicht 23.11.2026).
 *
 * Ein unterschriebener Schein von vor zweihundert Tagen, auf dem die Stunden
 * des Kollegen stehen, und keine Buchung dazu. Bis P-9 fand ihn nur, wer in
 * der Scheinliste „1 Jahr“ drückte — und auch dann nur unter den jüngsten
 * 150. Jetzt nennt ihn die Startseite der Buchhaltung, die Zeile führt auf
 * die gefilterte Scheinliste, und sobald die Zeit gebucht ist, ist er dort weg.
 */
const KUNDE = 'Familie Vergessenprobe';
const KOLLEGE = 'Franz Vergessen';
const TAG = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);

async function pflicht(p: PromiseLike<{ error: unknown }>) {
  expect((await p).error).toBeNull();
}
async function aufraeumen() {
  await pflicht(admin.from('work_sheets').delete().eq('company_id', BETRIEB).eq('customer_name', KUNDE));
  await pflicht(admin.from('time_entries').delete().eq('company_id', BETRIEB).eq('user_name', KOLLEGE));
}
test.beforeEach(aufraeumen);
test.afterEach(aufraeumen);

test('von der Startseite der Buchhaltung zum alten Schein — gebucht ist er weg', async ({ page }) => {
  test.setTimeout(90_000);
  const { data: monteur } = await admin.from('users').select('id').eq('company_id', BETRIEB).eq('email', MONTEUR.email).single();
  const id = crypto.randomUUID();
  await pflicht(admin.from('work_sheets').insert({
    id, company_id: BETRIEB, project_number: BAUSTELLE.nummer, customer_name: KUNDE, datum: TAG,
    status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: monteur!.id, erstellt_von_name: MONTEUR.name,
  }));
  await pflicht(admin.from('work_sheet_hours').insert({
    company_id: BETRIEB, work_sheet_id: id, position: 0, datum: TAG, mitarbeiter: KOLLEGE, von: '07:00', bis: '11:00', minuten: 240,
  }));
  const u = { name: 'Unterschrift', bild: 'data:image/png;base64,AAA', geraetZeit: 1776000000000 };
  await pflicht(admin.from('work_sheets').update({
    status: 'Unterschrieben', unterschrieben_am: new Date().toISOString(), unterschrift_monteur: u, unterschrift_kunde: u,
  }).eq('id', id));

  await anmelden(page, BUERO.email);
  await page.getByRole('link', { name: /Scheine? mit Stunden ohne Buchung/ }).click();
  await expect(page).toHaveURL(/\/worksheets\?filter=ohne-buchung$/);
  await expect(page.getByText('Gefiltert:')).toBeVisible();
  // Nur die Prüfung, nicht noch einmal die Liste.
  await expect(page.getByLabel('Scheine durchsuchen')).toHaveCount(0);
  const zeile = page.locator('.zeile-ziel', { hasText: KUNDE });
  await expect(zeile).toHaveCount(1);
  await expect(page.getByText(new RegExp(`${KOLLEGE}.*keine Buchung gefunden`))).toBeVisible();

  // Der Schein liegt weit außerhalb der geladenen fünfzig und öffnet sich trotzdem.
  await zeile.click();
  await expect(page.getByRole('dialog')).toContainText(KUNDE);
  await expect(page.getByRole('dialog')).toContainText(KOLLEGE);
  await page.keyboard.press('Escape');

  await pflicht(admin.from('time_entries').insert({
    id: crypto.randomUUID(), company_id: BETRIEB, user_id: monteur!.id, user_name: KOLLEGE, date: TAG, status: 'Anwesend',
    start_time: '07:00', end_time: '11:00', break_duration: 0, project_number: BAUSTELLE.nummer,
  }));
  await page.reload();
  await expect(page.getByRole('heading', { name: /Stunden ohne Buchung/ })).toBeVisible({ timeout: 15_000 });
  await expect(zeile).toHaveCount(0);
  await page.getByRole('button', { name: 'Alle zeigen' }).click();
  await expect(page.getByLabel('Scheine durchsuchen')).toBeVisible();
  await keineFehlermeldung(page);
});
