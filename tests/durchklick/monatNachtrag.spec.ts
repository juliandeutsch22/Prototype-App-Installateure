import { test, expect } from '@playwright/test';
import { admin, BAUSTELLE, BETRIEB, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, imMenue, keineFehlermeldung, zeitFormularOeffnen } from './helfer';

/**
 * DER ABGESCHLOSSENE MONAT VON ANFANG BIS ENDE (Paket 21: Z-6, Z-7, Z-3):
 *
 *   Die Chefin schließt den Oktober ab. Der Monteur hat einen Tag vergessen
 *   und beantragt ihn in derselben Maske, mit der er sonst bucht. Die Chefin
 *   bucht den Nachtrag auf ihn, der Monat bleibt dabei zu. Zum Schluss trägt
 *   sie ausbezahlte Stunden ein, und das Zeitkonto sinkt.
 *
 * Gegenprobe: vor Paket 21 endete die Maske im abgeschlossenen Monat mit
 * einer Abweisung, und eine Auszahlung ließ sich nirgends eintragen.
 */
const TAG = '2026-10-13';
let monteur: { id: string; eintritt: string | null; app_start_date: string | null };

async function aufraeumen() {
  for (const t of ['zeitkorrekturen', 'zeitkonto_buchungen', 'time_entries', 'zeit_monatsabschluesse']) {
    const { error } = await admin.from(t).delete().eq('company_id', BETRIEB);
    expect(error, t).toBeNull();
  }
}
test.beforeEach(async ({ page }) => {
  await admin.from('companies').update({ zeit_monatsabschluss: false }).eq('id', BETRIEB);
  await aufraeumen();
  const { data, error } = await admin.from('users').select('id, eintritt, app_start_date')
    .eq('company_id', BETRIEB).eq('email', MONTEUR.email).single();
  if (error) throw error;
  monteur = data;
  const person = await admin.from('users').update({ eintritt: '2026-01-01', app_start_date: '2026-10-01' }).eq('id', monteur.id);
  expect(person.error).toBeNull();
  const firma = await admin.from('companies')
    .update({ zeit_monatsabschluss: true, modules: { 'zeiterfassung.korrekturantraege': true } }).eq('id', BETRIEB);
  expect(firma.error).toBeNull();
  await page.clock.setFixedTime(new Date('2026-11-05T07:00:00+01:00'));
});
test.afterEach(async () => {
  await aufraeumen();
  await admin.from('companies').update({ zeit_monatsabschluss: false, modules: {} }).eq('id', BETRIEB);
  await admin.from('users').update({ eintritt: monteur.eintritt, app_start_date: monteur.app_start_date }).eq('id', monteur.id);
});

test('Monat abschließen, vergessenen Tag beantragen, buchen, Stunden auszahlen', async ({ page, context }) => {
  test.setTimeout(150_000);
  const wechseln = async (email: string) => {
    await context.clearCookies();
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await anmelden(page, email);
  };

  await anmelden(page, CHEFIN.email);
  await page.goto('/accounting?monat=2026-10');
  await page.getByRole('button', { name: 'Weitere Aktionen für Mitarbeiterübersicht' }).click();
  await page.getByRole('menuitem', { name: 'Monat abschließen' }).click();
  const frage = page.getByRole('dialog', { name: 'Oktober 2026 abschließen?' });
  // Vor dem Abschluss steht da, was fehlt.
  await expect(frage.getByText(/Tage? ohne Buchung/)).toBeVisible({ timeout: 15_000 });
  await frage.getByRole('button', { name: 'Abschließen', exact: true }).click();
  await expect(page.getByText('Oktober 2026 abgeschlossen').first()).toBeVisible({ timeout: 15_000 });

  await wechseln(MONTEUR.email);
  await page.goto('/time');
  await zeitFormularOeffnen(page);
  await page.locator('#date').fill(TAG);
  await expect(page.getByText(/Der Monat 10\/2026 ist abgeschlossen/)).toBeVisible();
  await page.getByLabel('Baustelle').selectOption(BAUSTELLE.nummer);
  await page.getByLabel(/^Von/).fill('07:00');
  await page.getByLabel(/^Bis/).fill('16:00');
  await page.getByLabel(/Pause/).fill('30');
  await page.getByLabel(/Warum wird nachgetragen/).fill('Handy war leer');
  await page.getByRole('button', { name: 'Nachtrag beantragen' }).click();
  await expect(page.getByText('Nachtrag beim Büro angefragt')).toBeVisible({ timeout: 15_000 });
  const { data: antrag } = await admin.from('zeitkorrekturen').select('id, art, stand').eq('company_id', BETRIEB).single();
  expect(antrag).toMatchObject({ art: 'nachtrag', stand: 'offen' });
  // Gebucht ist noch nichts: der Antrag ist keine Buchung.
  expect((await admin.from('time_entries').select('id').eq('company_id', BETRIEB)).data).toEqual([]);

  await wechseln(CHEFIN.email);
  await page.goto(`/time?korrektur=${antrag!.id}`);
  const fenster = page.getByRole('dialog', { name: 'Korrekturantrag', exact: true });
  await fenster.getByLabel('Begründung der Entscheidung').fill('Mit dem Einsatzplan verglichen');
  await expect(fenster.locator('#startTime')).toHaveValue('07:00');
  await fenster.getByRole('button', { name: 'Nachtrag buchen' }).click();
  await expect(fenster).not.toBeVisible({ timeout: 15_000 });
  const { data: gebucht } = await admin.from('time_entries')
    .select('user_id, date, start_time, end_time, break_duration, project_number').eq('company_id', BETRIEB);
  expect(gebucht).toEqual([{
    user_id: monteur.id, date: TAG, start_time: '07:00:00', end_time: '16:00:00', break_duration: 30, project_number: BAUSTELLE.nummer,
  }]);
  const { data: abschluss } = await admin.from('zeit_monatsabschluesse').select('aktion').eq('company_id', BETRIEB);
  expect(abschluss).toEqual([{ aktion: 'abgeschlossen' }]);

  await page.goto('/accounting');
  await page.getByRole('button', { name: new RegExp(MONTEUR.name) }).first().click();
  const person = page.getByRole('dialog', { name: new RegExp(MONTEUR.name) });
  await (await imMenue(page, person, 'Auszahlung eintragen')).click();
  const zahlen = page.getByRole('dialog', { name: `Zeitkonto von ${MONTEUR.name}` });
  await zahlen.getByLabel('Ausbezahlte Stunden').fill('2,5');
  await zahlen.getByRole('button', { name: 'Eintragen' }).click();
  await expect(zahlen).toHaveCount(0, { timeout: 15_000 });
  const { data: konto } = await admin.from('zeitkonto_buchungen').select('user_id, art, minuten').eq('company_id', BETRIEB);
  expect(konto).toEqual([{ user_id: monteur.id, art: 'ausbezahlt', minuten: -150 }]);
  await expect(person.getByText(/Ausbezahlt am/).first()).toBeVisible();
  await keineFehlermeldung(page);
});
