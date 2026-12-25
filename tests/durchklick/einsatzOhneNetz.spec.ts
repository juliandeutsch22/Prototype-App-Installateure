import { test, expect, type Page } from '@playwright/test';
import { admin, BAUSTELLE, BETRIEB, MONTEUR } from './aufbau';
import { anmelden, menue, unterschreiben } from './helfer';

/**
 * DER EIGENE EINSATZ OHNE NETZ (P-8, Durchsicht 23.11.2026) — der ganze Weg:
 * morgens mit Netz geöffnet, im Keller neu geöffnet, Einsatz und Rüstliste
 * stehen da, der Schein wird begonnen, unterschrieben und vorgemerkt; mit dem
 * Netz kommt er an, mit allem, was die Datenbank verlangt.
 *
 * SO IST DAS NETZ HIER WEG. Der Entwicklungsserver hat keinen Service Worker,
 * mit `setOffline` käme beim Neuladen also gar keine App. Deshalb ist nur der
 * Server der Daten nicht erreichbar, und das Gerät meldet „ohne Netz“
 * (`navigator.onLine`) — wie im Flugmodus mit installierter App. Dass die
 * App-Hülle ohne Netz aus dem Service Worker kommt, prüft dieser Weg NICHT.
 *
 * DAS TOKEN IST DABEI ABGELAUFEN: eine Stunde nach dem letzten Öffnen. Ohne
 * `ablaufAufschieben` (`src/lib/supabase.ts`) steht hier die Anmeldemaske.
 */
const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVER = (url: URL) => url.href.startsWith(`${API}/`);
const FUNKLOCH = 'pruefung.funkloch';

async function netzWeg(page: Page) {
  await page.route(SERVER, (r) => r.abort('internetdisconnected'));
  await page.evaluate((merker) => {
    localStorage.setItem(merker, '1');
    const k = Object.keys(localStorage).find((x) => x.startsWith('sb-') && x.endsWith('-auth-token'))!;
    localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), expires_at: Math.floor(Date.now() / 1000) - 60 }));
  }, FUNKLOCH);
}
async function netzDa(page: Page) {
  await page.unroute(SERVER);
  await page.evaluate((merker) => { localStorage.removeItem(merker); window.dispatchEvent(new Event('online')); }, FUNKLOCH);
}

test('Ohne Netz neu geöffnet: Einsatz da, Schein begonnen, unterschrieben — mit dem Netz angekommen', async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript((merker) => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !localStorage.getItem(merker) });
  }, FUNKLOCH);

  const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
  const { data: person } = await admin.from('users').select('id').eq('email', MONTEUR.email).single();
  const { data: kunde } = await admin.from('customers').select('id').eq('company_id', BETRIEB).eq('name', BAUSTELLE.kunde).single();
  const { data: vorher } = await admin.from('projects')
    .select('id, customer_id, billing_mode, contact_name, contact_phone').eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer).single();
  const { data: scheineVorher } = await admin.from('work_sheets').select('id').eq('company_id', BETRIEB);
  const alteIds = new Set((scheineVorher ?? []).map((z) => z.id as string));
  const neue = async () => {
    const { data } = await admin.from('work_sheets').select('*').eq('company_id', BETRIEB);
    return (data ?? []).filter((z) => !alteIds.has(z.id as string));
  };
  const muss = <T extends { error: { message: string } | null }>(a: T) => { expect(a.error?.message).toBeUndefined(); return a; };

  muss(await admin.from('projects').update({
    customer_id: kunde!.id, billing_mode: 'Pauschal', contact_name: 'Anna Huber', contact_phone: '+43 660 1234567',
  }).eq('id', vorher!.id));
  await admin.from('assignments').delete().eq('company_id', BETRIEB).eq('date', heute);
  await admin.from('einsatz_material').delete().eq('company_id', BETRIEB).eq('date', heute);
  muss(await admin.from('assignments').insert({
    company_id: BETRIEB, date: heute, project_number: BAUSTELLE.nummer, project_id: vorher!.id,
    user_id: person!.id, user_name: MONTEUR.name, comment: 'Therme im Keller tauschen',
  }));
  const { data: liste } = muss(await admin.from('einsatz_material').insert({
    company_id: BETRIEB, date: heute, project_number: BAUSTELLE.nummer, project_id: vorher!.id, uids: [person!.id],
  }).select('id').single());
  muss(await admin.from('einsatz_material_positionen').insert({
    company_id: BETRIEB, einsatz_material_id: liste!.id, position: 0, name: 'Dichtung 3/4', menge: 4, einheit: 'Stk',
  }));

  try {
    // Morgens mit Netz: die Startseite zeigt den Einsatz — und legt ihn ans Gerät.
    await anmelden(page, MONTEUR.email);
    await expect(page.getByText('Therme im Keller tauschen')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/ohne Verbindung/)).toHaveCount(0);
    const amGeraet = () => page.evaluate(async () => {
      if (!(await indexedDB.databases()).some((d) => d.name === 'senklot-einsatz-vorrat')) return 0;
      const db = await new Promise<IDBDatabase>((ok, nein) => {
        const a = indexedDB.open('senklot-einsatz-vorrat');
        a.onsuccess = () => ok(a.result);
        a.onerror = () => nein(a.error);
      });
      try {
        return await new Promise<number>((ok) => {
          const a = db.transaction('tage').objectStore('tage').count();
          a.onsuccess = () => ok(a.result);
        });
      } finally { db.close(); }
    });
    await expect.poll(amGeraet, { timeout: 20_000 }).toBeGreaterThan(0);

    // Im Keller: neu geöffnet, das Token ist abgelaufen.
    await netzWeg(page);
    const beginn = Date.now();
    await page.reload();
    await expect(page.getByText(/^Stand von \d\d:\d\d — ohne Verbindung/)).toBeVisible({ timeout: 40_000 });
    console.log(`Einsatz ohne Netz nach ${Date.now() - beginn} ms`);
    await expect(page.getByText('Therme im Keller tauschen')).toBeVisible();
    await expect(page.getByRole('link', { name: /Hauptstrasse 1/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Anna Huber/ })).toHaveAttribute('href', /^tel:/);
    await page.locator('.ruestliste-kopf').click();
    await expect(page.getByRole('checkbox', { name: /Dichtung 3\/4/ })).toBeDisabled();
    await expect(page.getByText('Abhaken geht erst wieder mit Verbindung.')).toBeVisible();

    // Auch „Mein Einsatzplan“.
    await menue(page, 'Mein Einsatzplan');
    await expect(page.getByText(/^Stand von \d\d:\d\d — ohne Verbindung/)).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText('Therme im Keller tauschen')).toBeVisible();

    // Der Schein: die Baustelle steht aus dem Vorrat da.
    await page.getByRole('link', { name: 'Schein schreiben' }).first().click();
    await expect(page).toHaveURL(/\/worksheet\?/);
    await expect(page.getByText(BAUSTELLE.kunde).filter({ visible: true }).first()).toBeVisible({ timeout: 40_000 });
    await page.getByLabel(/^Von/).fill('08:00');
    await page.getByLabel(/^Bis/).fill('10:30');
    await page.getByRole('button', { name: 'Zeile hinzufügen' }).click();
    // Am Handy in Schritten, am Tablet und Schreibtisch auf einer Seite.
    const weiter = page.getByRole('button', { name: /^Weiter: / });
    while (await weiter.isVisible()) await weiter.click();
    await page.getByLabel('Kunde (Name in Druckbuchstaben)').fill(BAUSTELLE.kunde);
    const felder = page.locator('canvas');
    await unterschreiben(felder.nth(0), 12);
    await unterschreiben(felder.nth(1), 28);
    await page.getByRole('button', { name: 'Unterschreiben und abschließen' }).click();
    await expect(page.getByText(/Handwerksschein unterschrieben — ohne Verbindung gespeichert/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Noch nicht gesendet (1)' })).toBeVisible();
    expect(await neue()).toHaveLength(0);

    // Wieder Empfang: der Schein geht von selbst hinaus.
    await netzDa(page);
    await expect(async () => {
      const angekommen = await neue();
      expect(angekommen).toHaveLength(1);
      expect(angekommen[0].status).toBe('Unterschrieben');
    }).toPass({ timeout: 100_000 });
    const [schein] = await neue();
    expect(schein).toMatchObject({
      project_number: BAUSTELLE.nummer, project_id: vorher!.id, customer_id: kunde!.id, customer_name: BAUSTELLE.kunde,
      address: 'Hauptstrasse 1, 1010 Wien', abrechnung: 'Pauschal', datum: heute,
    });
    expect(schein.inhalt_hash).toMatch(/^[0-9a-f]{64}$/);
    const { data: stunden } = await admin.from('work_sheet_hours').select('minuten').eq('work_sheet_id', schein.id);
    expect((stunden ?? []).map((z) => z.minuten)).toEqual([150]);
    await expect(page.getByRole('heading', { name: /Noch nicht gesendet/ })).toHaveCount(0, { timeout: 30_000 });

    // Mit Netz zählt nur der frische Stand.
    await page.goto('/');
    await expect(page.getByText('Therme im Keller tauschen')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/ohne Verbindung/)).toHaveCount(0);
  } finally {
    // Die übrigen Wege rechnen mit einem Monteur ohne Einsatz.
    await admin.from('assignments').delete().eq('company_id', BETRIEB).eq('date', heute);
    await admin.from('einsatz_material').delete().eq('company_id', BETRIEB).eq('date', heute);
    const { id, ...rest } = vorher!;
    await admin.from('projects').update(rest).eq('id', id);
  }
});
