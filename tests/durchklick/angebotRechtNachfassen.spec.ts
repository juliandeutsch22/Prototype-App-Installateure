import { randomUUID } from 'node:crypto';
import { test, expect } from './grund';
import { admin, BETRIEB, CHEFIN, MONTEUR, PASSWORT } from './aufbau';
import { anmelden, keineFehlermeldung } from './helfer';

/**
 * DIE KETTE RUND UM DAS ANGEBOT (Durchsicht 23.11.2026, Paket 22) — im echten
 * Browser gegen die echte Datenbank:
 *
 * 1. Die Verwaltung mit „Angebote schreiben“ macht aus einem Eingang ein
 *    Angebot, füllt und versendet es — annehmen kann nur die Führung (A-13).
 * 2. Die Startseite der Führung nennt, was nachzufassen ist, und springt zur
 *    Gruppe in der Angebotsliste (A-16).
 * 3. Der Monteur sieht den vereinbarten Umfang ohne Preise (A-10); beim
 *    Abschließen nennt der Dialog den offenen Nachtrag und den Termin (A-6, P-12).
 * 4. Zwei am selben Kunden: Verschiedenes geht zusammen, dasselbe Feld fragt (A-2).
 */

const KUNDE = 'Familie Angebotskette';
const VERWALTUNG = { email: 'angebote@durchklick.test', name: 'Vera Angebot' };
const BAUSTELLE = 'PR-22-01';

function wien(versatz = 0): string {
  return new Date(Date.now() + versatz * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
}

async function aufraeumen() {
  await admin.from('termine').delete().eq('company_id', BETRIEB).eq('notiz', 'Begehung Kettenprobe');
  await admin.from('auftragseingaenge').delete().eq('company_id', BETRIEB).eq('kunde_name', KUNDE);
  await admin.from('quotes').delete().eq('company_id', BETRIEB).eq('customer_name', KUNDE);
  await admin.from('assignments').delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE);
  await admin.from('projects').delete().eq('company_id', BETRIEB).eq('customer_name', KUNDE);
  await admin.from('customers').delete().eq('company_id', BETRIEB).eq('name', KUNDE);
}

async function kontoWeg() {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const alt = data.users.find((u) => u.email === VERWALTUNG.email);
  if (!alt) return;
  await admin.from('users').delete().eq('id', alt.id);
  await admin.auth.admin.deleteUser(alt.id);
}

let kunde = '';

test.beforeEach(async () => {
  await aufraeumen();
  await kontoWeg();
  const { data, error } = await admin.auth.admin.createUser({
    email: VERWALTUNG.email, password: PASSWORT, email_confirm: true,
    app_metadata: { company_id: BETRIEB, role: 'Verwaltung', active: true },
  });
  if (error) throw error;
  expect((await admin.from('users').upsert({
    id: data.user!.id, company_id: BETRIEB, name: VERWALTUNG.name, email: VERWALTUNG.email, role: 'Verwaltung', active: true, angebote_schreiben: true,
  })).error).toBeNull();
  const k = await admin.from('customers').insert({
    company_id: BETRIEB, name: KUNDE, kundenart: 'privat', strasse: 'Kettenweg 7', plz: '1040', ort: 'Wien',
    contact_name: 'Karla Kette', contact_phone: '0664 1122',
  }).select('id').single();
  expect(k.error).toBeNull();
  kunde = k.data!.id as string;
});
test.afterEach(async () => {
  await aufraeumen();
  await kontoWeg();
});

async function angebot(nummer: string, felder: Record<string, unknown>, positionen: Record<string, unknown>[] = []): Promise<string> {
  const { data, error } = await admin.from('quotes').insert({
    company_id: BETRIEB, quote_number: nummer, customer_id: kunde, customer_name: KUNDE, address: 'Kettenweg 7, 1040 Wien',
    quote_date: wien(-40), valid_until: wien(20), status: 'Versendet', vat_rate: 0.2,
    subtotal_netto: 300, total_netto: 300, total_vat: 60, total_brutto: 360, ...felder,
  }).select('id').single();
  expect(error).toBeNull();
  const id = data!.id as string;
  for (const [i, p] of positionen.entries()) {
    expect((await admin.from('quote_lines').insert({ company_id: BETRIEB, quote_id: id, position: i, unit: 'Stk', qty: 1, unit_price: 300, netto: 300, ...p })).error).toBeNull();
  }
  return id;
}

test('Verwaltung mit „Angebote schreiben“: vom Eingang zum versendeten Angebot — annehmen darf nur die Führung', async ({ page }) => {
  test.setTimeout(180_000);
  const e = await admin.from('auftragseingaenge').insert({
    company_id: BETRIEB, quelle: 'telefon', customer_id: kunde, anliegen: 'Therme tauschen, Angebot erbeten',
  }).select('id').single();
  expect(e.error).toBeNull();

  await anmelden(page, VERWALTUNG.email);
  await page.goto(`/eingaenge/${e.data!.id}`);
  await expect(page.getByRole('button', { name: 'Angebot anlegen' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Baustelle anlegen' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Angebot anlegen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Angebot anlegen' }).click();
  // A-12: gleich ins Formular des Entwurfs; „Abbrechen“ führt auf seine Seite.
  await expect(page.locator('#anqlabel0')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page).toHaveURL(/\/quotes\/[0-9a-f-]{36}/, { timeout: 20_000 });
  const id = /quotes\/([0-9a-f-]{36})/.exec(page.url())![1];
  const stand = async () => (await admin.from('quotes').select('status, quote_number').eq('id', id).single()).data!;
  expect((await stand()).status).toBe('Entwurf');

  // Den Entwurf füllen — dasselbe Formular wie bei der Führung.
  await page.getByRole('link', { name: 'Bearbeiten' }).first().click();
  await page.locator('#anqlabel0').fill('Gastherme liefern und montieren', { timeout: 20_000 });
  await page.getByLabel(/^Menge/).first().fill('1');
  await page.getByLabel(/^Einzelpreis/).first().fill('2400');
  await page.getByRole('button', { name: /^(Speichern|Angebot speichern|Änderungen speichern)$/ }).click();
  await expect.poll(async () => (await admin.from('quote_lines').select('label').eq('quote_id', id)).data?.map((x) => x.label), { timeout: 20_000 })
    .toEqual(['Gastherme liefern und montieren']);
  await keineFehlermeldung(page);

  // Versenden darf sie; danach steht kein Weg zum Annehmen da.
  await page.goto(`/quotes/${id}`);
  await page.getByRole('button', { name: 'Als versendet markieren' }).click({ timeout: 20_000 });
  const frage = page.getByRole('dialog');
  await frage.getByRole('button', { name: /versendet/i }).click();
  await expect.poll(async () => (await stand()).status, { timeout: 20_000 }).toBe('Versendet');
  await expect(page.getByRole('link', { name: 'Neue Fassung' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Annehmen → Baustelle' })).toHaveCount(0);
  await keineFehlermeldung(page);
});

test('Startseite der Führung: „Angebote nachfassen“ nennt die Zahlen und springt zur Gruppe', async ({ page }) => {
  test.setTimeout(120_000);
  await angebot('AN-NF-01', { valid_until: wien(-12) });
  await angebot('AN-NF-02', { valid_until: wien(-3) });
  await angebot('AN-NF-03', { status: 'Entwurf', created_at: `${wien(-20)}T10:00:00Z` });

  await anmelden(page, CHEFIN.email);
  const warten = page.getByRole('button', { name: /warten k/ });
  const zeile = page.getByRole('link', { name: /Angebote nachfassen/ });
  await expect(zeile.or(warten).first()).toBeVisible({ timeout: 20_000 });
  if (!await zeile.count()) await warten.click();
  await expect(zeile).toContainText('2 abgelaufen, 1 alter Entwurf');
  await zeile.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Angebote' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#gruppe-nachfassen')).toContainText('AN-NF-01');
  await expect(page.locator('#gruppe-arbeit')).toContainText('AN-NF-03');
  // Von der Startseite kommt der Sprung mit der Adresse; danach ist sie wieder sauber.
  await page.goto('/quotes?gruppe=arbeit');
  await expect(page.locator('#gruppe-arbeit')).toContainText('AN-NF-03', { timeout: 20_000 });
  await expect(page).toHaveURL(/\/quotes$/);
  await keineFehlermeldung(page);
});

test('Der Monteur sieht den vereinbarten Umfang ohne Preis; beim Abschließen stehen Nachtrag und Termin da', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { data: m } = await admin.from('users').select('id').eq('email', MONTEUR.email).single();
  const b = await admin.from('projects').insert({
    company_id: BETRIEB, project_number: BAUSTELLE, description: 'Bad Angebotskette', customer_id: kunde, customer_name: KUNDE,
    address: 'Kettenweg 7, 1040 Wien', status: 'Aktiv', billing_mode: 'Pauschal', assigned_employees: [m!.id],
  }).select('id').single();
  expect(b.error).toBeNull();
  const projekt = b.data!.id as string;
  await angebot('AN-UM-01', { status: 'Angenommen', project_id: projekt, project_number: BAUSTELLE }, [{ label: 'Waschtisch setzen' }]);
  await angebot('AN-UM-02', { project_id: projekt, project_number: BAUSTELLE, nachtrag: true }, [{ label: 'Handtuchheizkörper' }]);
  expect((await admin.from('assignments').insert({
    company_id: BETRIEB, project_number: BAUSTELLE, user_id: m!.id, user_name: MONTEUR.name, date: wien(),
  })).error).toBeNull();
  expect((await admin.from('termine').insert({
    id: randomUUID(), company_id: BETRIEB, art: 'Besichtigung', notiz: 'Begehung Kettenprobe', datum: wien(3), project_id: projekt, project_number: BAUSTELLE,
  })).error).toBeNull();

  const handy = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await anmelden(handy, MONTEUR.email);
  await handy.goto('/my-projects');
  const umfang = handy.getByText('Vereinbarter Umfang').first();
  await expect(umfang).toBeVisible({ timeout: 20_000 });
  await expect(handy.getByText('1 Position laut Angebot').first()).toBeVisible();
  await umfang.click();
  await expect(handy.getByText('Waschtisch setzen').first()).toBeVisible();
  // Nur das Angenommene, und kein Betrag.
  await expect(handy.getByText('Handtuchheizkörper')).toHaveCount(0);
  await expect(handy.getByText(/300,00/)).toHaveCount(0);
  await keineFehlermeldung(handy);
  await handy.context().close();

  // Den Einsatz von heute gibt es nicht mehr — er hielte das Abschließen auf.
  await admin.from('assignments').delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE);
  await anmelden(page, CHEFIN.email);
  await page.goto(`/admin-projects/${projekt}`);
  await page.getByRole('button', { name: `Weitere Aktionen für Baustelle ${BAUSTELLE}` }).click({ timeout: 20_000 });
  await page.getByRole('menuitem', { name: 'Abschließen' }).click();
  const dialog = page.getByRole('dialog', { name: `Baustelle ${BAUSTELLE} abschließen?` });
  await expect(dialog.getByText(/Ein Angebot liegt beim Kunden.*Nimmt er an, ist die Baustelle wieder aktiv/)).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText(/Ein Termin am .* bleibt im Plan/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Trotzdem abschließen' }).click();
  await expect.poll(async () => (await admin.from('projects').select('status').eq('id', projekt).single()).data?.status, { timeout: 20_000 }).toBe('Abgeschlossen');
  await keineFehlermeldung(page);
});

test('Zwei am selben Kunden: Verschiedenes geht zusammen, dasselbe Feld fragt nach', async ({ page }) => {
  test.setTimeout(120_000);
  await anmelden(page, CHEFIN.email);
  const kundeStand = async () => (await admin.from('customers').select('contact_name, notes').eq('id', kunde).single()).data;
  const bearbeiten = async () => {
    await page.goto(`/customers/${kunde}`);
    await page.getByRole('button', { name: 'Bearbeiten' }).first().click({ timeout: 20_000 });
    return page.getByRole('dialog', { name: 'Kunde bearbeiten' });
  };

  // Anderswo wird die Notiz berichtigt, hier der Name: beides bleibt, ohne Frage.
  let fenster = await bearbeiten();
  await fenster.getByLabel('Ansprechpartner').fill('Karl Kette');
  await admin.from('customers').update({ notes: 'Schlüssel beim Nachbarn' }).eq('id', kunde);
  await fenster.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(kundeStand, { timeout: 20_000 }).toEqual({ contact_name: 'Karl Kette', notes: 'Schlüssel beim Nachbarn' });

  // Dasselbe Feld: gespeichert wird erst nach der Entscheidung.
  fenster = await bearbeiten();
  await fenster.getByLabel('Ansprechpartner').fill('Klaus Kette');
  await admin.from('customers').update({ contact_name: 'Kurt Kette' }).eq('id', kunde);
  await fenster.getByRole('button', { name: 'Speichern' }).click();
  // Im Bild, nicht nur im Dokument: das Formular ist länger als das Fenster, die Speicherleiste klebt unten.
  await expect(fenster.getByText('Inzwischen geändert — übernehmen?')).toBeInViewport({ timeout: 20_000 });
  expect((await kundeStand())!.contact_name).toBe('Kurt Kette');
  await fenster.getByRole('button', { name: 'Meine Eingabe behalten' }).click();
  await fenster.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(async () => (await kundeStand())!.contact_name, { timeout: 20_000 }).toBe('Klaus Kette');
});
