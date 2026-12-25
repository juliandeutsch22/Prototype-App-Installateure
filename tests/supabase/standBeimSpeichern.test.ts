/**
 * Zwei bearbeiten dieselbe Baustelle, denselben Kunden, dieselbe Wartung,
 * denselben Termin (Durchsicht 23.11.2026, A-2, N-P-4, N-P-6; E-F14) — gegen
 * eine echte Datenbank: der überholte Stand wird abgewiesen, nichts
 * überschrieben. Für den Kunden braucht es `20261229020000_kunde_stand.sql`,
 * für Nummer und Wartungstag `20261229080000_stand_umnummern_berichtigen.sql`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { baustelleUmnummern, listProjectsByIds, updateProject } from '@/lib/db/pg/projects';
import { listCustomersByIds, updateCustomer } from '@/lib/db/pg/customers';
import { getWartung, updateWartung, wartungErledigt, wartungTagBerichtigen } from '@/lib/db/pg/wartungen';
import { getTermin, terminAendern, terminAnlegen } from '@/lib/db/pg/termine';

const BETRIEB = 'stand-a2';
let chefin: Konto;
let kundeId = '';
let projektId = '';

async function neu(tabelle: string, zeile: Record<string, unknown>): Promise<string> {
  const { data, error } = await admin.from(tabelle).insert({ company_id: BETRIEB, ...zeile }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'a2stand');
  clientEinreichen(chefin.client);
  kundeId = await neu('customers', { name: 'Familie Huber', contact_phone: '01 111', email: 'alt@example.at' });
  projektId = await neu('projects', { project_number: 'A2-1', customer_id: kundeId, customer_name: 'Familie Huber', status: 'Aktiv' });
}, 120_000);
afterAll(() => clientEinreichen(null));

const projekt = async () => (await listProjectsByIds(BETRIEB, [projektId]))[0];
const kunde = async () => (await listCustomersByIds(BETRIEB, [kundeId]))[0];

describe('Wer auf überholtem Stand speichert, überschreibt nichts', () => {
  it('Baustelle', async () => {
    const vorher = await projekt();
    await updateProject(projektId, { bezeichnung: 'Bad' }, vorher.updatedAt);
    await expect(updateProject(projektId, { bezeichnung: 'Küche' }, vorher.updatedAt)).rejects.toMatchObject({ code: 'SL409' });
    expect((await projekt()).bezeichnung).toBe('Bad');
    await updateProject(projektId, { bezeichnung: 'Küche' }, (await projekt()).updatedAt);
    expect((await projekt()).bezeichnung).toBe('Küche');
  });

  it('Kunde — über das Umbenennen, das den Namen auf die Baustellen zieht', async () => {
    const vorher = await kunde();
    await updateCustomer(BETRIEB, kundeId, { name: 'Familie Huber', contactPhone: '01 222' }, vorher.updatedAt);
    await expect(updateCustomer(BETRIEB, kundeId, { name: 'Huber GmbH', contactPhone: '01 333' }, vorher.updatedAt))
      .rejects.toMatchObject({ code: 'SL409', message: expect.stringMatching(/inzwischen anderswo geändert/) });
    // Weder Kunde noch Baustelle haben etwas vom abgewiesenen Speichern.
    expect(await kunde()).toMatchObject({ name: 'Familie Huber', contactPhone: '01 222' });
    expect((await projekt()).customerName).toBe('Familie Huber');
    expect(await updateCustomer(BETRIEB, kundeId, { name: 'Huber GmbH' }, (await kunde()).updatedAt)).toBe(1);
    expect((await projekt()).customerName).toBe('Huber GmbH');
  });

  it('im selben Augenblick: genau einer kommt durch', async () => {
    const stand = new Date((await kunde()).updatedAt!).toISOString();
    const speichern = (notes: string) => chefin.client.rpc('kunde_umbenennen', { p_kunde: kundeId, p_name: 'Huber GmbH', p_rest: { notes, updated_at: stand } });
    const antworten = await Promise.all([speichern('A'), speichern('B')]);
    expect(antworten.map((a) => a.error?.code ?? 'ok').sort()).toEqual(['SL409', 'ok']);
  });

  it('Wartung: der vor dem „Erledigt“ geöffnete Stand setzt die Fälligkeit nicht zurück (N-P-4)', async () => {
    const id = await neu('wartungen', {
      customer_id: kundeId, customer_name: 'Huber GmbH', anlage: 'Therme', intervall_monate: 12, zuletzt_am: '2025-01-20', faellig_am: '2026-01-20',
    });
    const offen = (await getWartung(BETRIEB, id))!;
    await wartungErledigt(id, { erledigtAm: '2026-01-15', intervallMonate: 12 });
    // So schrieb das Formular bis Paket 22: die ganze Zeile vom Öffnen.
    await expect(updateWartung(id, { hinweis: 'x', zuletztAm: offen.zuletztAm, faelligAm: offen.faelligAm }, offen.updatedAt))
      .rejects.toMatchObject({ code: 'SL409' });
    const jetzt = (await getWartung(BETRIEB, id))!;
    await updateWartung(id, { hinweis: 'Schlüssel', address: null }, jetzt.updatedAt);
    expect(await getWartung(BETRIEB, id)).toMatchObject({ zuletztAm: '2026-01-15', faelligAm: '2027-01-15', hinweis: 'Schlüssel' });
  });

  it('Nummer der Baustelle: auf überholtem Stand bleibt sie; danach geht es auf dem gemeldeten Stand weiter', async () => {
    const id = await neu('projects', { project_number: 'A2-N1', customer_id: kundeId, customer_name: 'Huber GmbH', status: 'Aktiv' });
    const lies = async () => (await listProjectsByIds(BETRIEB, [id]))[0];
    const offen = await lies();
    await updateProject(id, { description: 'vom Büro' }, offen.updatedAt);
    await expect(baustelleUmnummern(id, 'A2-N2', offen.updatedAt)).rejects.toMatchObject({ code: 'SL409' });
    expect((await lies()).projectNumber).toBe('A2-N1');
    const danach = await baustelleUmnummern(id, 'A2-N2', (await lies()).updatedAt);
    expect(danach).toBe((await lies()).updatedAt);
    await updateProject(id, { bezeichnung: 'Bad' }, danach);
    expect(await lies()).toMatchObject({ projectNumber: 'A2-N2', bezeichnung: 'Bad', description: 'vom Büro' });
  });

  it('Tag der Wartung berichtigen: auf überholtem Stand bleibt der Verlauf, wie er ist', async () => {
    const id = await neu('wartungen', {
      customer_id: kundeId, customer_name: 'Huber GmbH', anlage: 'Kessel', intervall_monate: 12, zuletzt_am: '2025-02-20', faellig_am: '2026-02-20',
    });
    const offen = (await getWartung(BETRIEB, id))!;
    await updateWartung(id, { hinweis: 'vom Büro' }, offen.updatedAt);
    await expect(wartungTagBerichtigen(id, '2025-02-10', offen.updatedAt)).rejects.toMatchObject({ code: 'SL409' });
    expect((await getWartung(BETRIEB, id))!.zuletztAm).toBe('2025-02-20');
    const danach = await wartungTagBerichtigen(id, '2025-02-10', (await getWartung(BETRIEB, id))!.updatedAt);
    expect(await getWartung(BETRIEB, id)).toMatchObject({ zuletztAm: '2025-02-10', hinweis: 'vom Büro', updatedAt: danach });
  });

  it('Termin: nur das Geänderte, und nur auf dem gesehenen Stand (N-P-6)', async () => {
    const id = await terminAnlegen(BETRIEB, { art: 'Kundentermin', datum: '2026-06-02', zeitVon: '08:00', projectNumber: 'A2-1', teilnehmer: [chefin.uid], notiz: 'alt' });
    const offen = (await getTermin(BETRIEB, id))!;
    await terminAendern(id, { datum: '2026-06-03', zeitVon: '', zeitBis: '' }, offen.updatedAt);
    await expect(terminAendern(id, { notiz: 'neu' }, offen.updatedAt)).rejects.toMatchObject({ code: 'SL409' });
    await terminAendern(id, { notiz: 'neu' }, (await getTermin(BETRIEB, id))!.updatedAt);
    const jetzt = (await getTermin(BETRIEB, id))!;
    expect(jetzt).toMatchObject({ datum: '2026-06-03', notiz: 'neu', projectNumber: 'A2-1', teilnehmer: [chefin.uid] });
    expect(jetzt.zeitVon ?? null).toBeNull();
  });
});

describe('Gleich geblieben', () => {
  it('ohne Stand (ältere App) wird nicht verglichen', async () => {
    await updateProject(projektId, { description: 'eins' });
    await updateProject(projektId, { description: 'zwei' });
    await updateCustomer(BETRIEB, kundeId, { name: 'Huber GmbH', notes: 'eins' });
    const { error } = await chefin.client.rpc('kunde_umbenennen', { p_kunde: kundeId, p_name: 'Huber GmbH', p_rest: { notes: 'zwei' } });
    expect(error).toBeNull();
    expect((await projekt()).description).toBe('zwei');
    expect((await kunde()).notes).toBe('zwei');
    const umnummert = await chefin.client.rpc('baustelle_umnummern', { p_projekt: projektId, p_neu: 'A2-1' });
    expect(umnummert).toMatchObject({ error: null, data: { geaendert: false } });
  });

  it('wer Kunden nicht ändern darf, bekommt auch mit Stand den wahren Grund', async () => {
    const monteur = await konto(BETRIEB, 'Mitarbeiter', 'a2monteur');
    const { error } = await monteur.client.rpc('kunde_umbenennen', {
      p_kunde: kundeId, p_name: 'X', p_rest: { updated_at: new Date(1000).toISOString() },
    });
    expect(error?.code).toBe('42501');
  });
});
