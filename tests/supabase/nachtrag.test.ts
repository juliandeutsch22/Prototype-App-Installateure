/**
 * NACHTRAG: EIN ANGEBOT AN EINE BESTEHENDE BAUSTELLE (Durchsicht 15.11.2026, A3 / F6).
 *
 * Vorher legte jede Annahme eine neue Baustelle an — auch der Nachtrag zu
 * einer laufenden; das Budget der bestehenden wuchs nicht mit. Ohne die
 * Migration `20261116040500` fehlt `angebot_annehmen_mit_ziel`, und ein
 * zweites Annehmen buchte über das „Anhängen“ nichts — die Prüfungen sind rot.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createHash } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import * as angebote from '@/lib/db/pg/quotes';
import { pauschalAngebot } from '@/features/invoices/pauschale';

const A = 'a3-nachtrag';
let chefin: Konto;
let kunde = '';
let anderer = '';
let lauf = 0;

const BILD = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function angebot(stunden: number, extra: Record<string, unknown> = {}): Promise<string> {
  lauf += 1;
  const { data, error } = await chefin.client.rpc('angebot_speichern', {
    p_id: null,
    p_kopf: {
      quote_number: `AN-A3-${Date.now()}-${lauf}`, customer_id: kunde, customer_name: 'Familie Nach',
      quote_date: '2026-11-10', valid_until: '2099-12-31', vat_rate: 0.2, status: 'Versendet',
      kalkulierte_stunden: stunden, ...extra,
    },
    p_positionen: [{ label: 'Montage', qty: stunden || 1, unit: 'h', unit_price: 70, netto: 70 * (stunden || 1), ist_arbeitszeit: stunden > 0 }],
  });
  if (error) throw new Error(error.message);
  return String(data);
}

const mitZiel = (id: string, baustelle: string | null, abrechnung = 'Pauschal') =>
  chefin.client.rpc('angebot_annehmen_mit_ziel', { p_angebot: id, p_praefix: 'NT', p_abrechnung: abrechnung, p_baustelle: baustelle });

async function hauptauftrag(stunden = 10) {
  const id = await angebot(stunden);
  const { data: nummer, error } = await mitZiel(id, null);
  if (error) throw new Error(error.message);
  const p = (await admin.from('projects').select('*').eq('company_id', A).eq('project_number', nummer).single()).data as
    { id: string; project_number: string; estimated_hours: string | null; status: string };
  return { angebot: id, baustelle: p };
}
const projekt = async (id: string) =>
  (await admin.from('projects').select('*').eq('id', id).single()).data as Record<string, unknown>;
const zeile = async (id: string) =>
  (await admin.from('quotes').select('*').eq('id', id).single()).data as Record<string, unknown>;

beforeAll(async () => {
  await betriebAnlegen(A, 'Nachtrag Installationen');
  chefin = await konto(A, 'Geschäftsführung', 'a3-chefin');
  const k = await admin.from('customers').insert([{ company_id: A, name: 'Familie Nach' }, { company_id: A, name: 'Hausverwaltung Fremd' }]).select('id, name');
  const rows = k.data as { id: string; name: string }[];
  kunde = rows.find((r) => r.name === 'Familie Nach')!.id;
  anderer = rows.find((r) => r.name === 'Hausverwaltung Fremd')!.id;
}, 60_000);

describe('Nachtrag an eine Baustelle', () => {
  it('hängt an, statt eine zweite Baustelle anzulegen — das Budget wächst, das Angebot steht in der Akte', async () => {
    const { baustelle } = await hauptauftrag(10);
    const vorher = (await admin.from('projects').select('id').eq('company_id', A)).data!.length;
    const n = await angebot(4);
    const { data, error } = await mitZiel(n, baustelle.id);
    expect(error).toBeNull();
    expect(data).toBe(baustelle.project_number);
    expect((await admin.from('projects').select('id').eq('company_id', A)).data!.length).toBe(vorher);
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(14);
    expect(await zeile(n)).toMatchObject({ status: 'Angenommen', nachtrag: true, project_id: baustelle.id });
    // Nach verlorener Antwort noch einmal: dieselbe Baustelle, kein zweites Mal Budget.
    expect((await mitZiel(n, baustelle.id)).data).toBe(baustelle.project_number);
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(14);
  });

  it('ein vorher zugeordnetes Angebot hängt auch über den alten Weg und über den Link an', async () => {
    const { baustelle } = await hauptauftrag(8);
    const intern = await angebot(2, { project_number: baustelle.project_number });
    const r = await chefin.client.rpc('angebot_annehmen', { p_angebot: intern, p_praefix: 'NT', p_abrechnung: 'Pauschal' });
    expect(r.data).toBe(baustelle.project_number);
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(10);

    const ueberLink = await angebot(3, { project_number: baustelle.project_number });
    const { data: link } = await chefin.client.rpc('angebot_link_erzeugen', {
      p_angebot: ueberLink, p_abrechnung: 'Regie', p_praefix: 'NT', p_gueltig_bis: null,
    });
    const s = (link as { schluessel: string }).schluessel;
    const a = await admin.rpc('angebot_link_annehmen', { p_hash: sha(s), p_name: 'Nina Nach', p_unterschrift: BILD, p_bestaetigt: true });
    expect(a.error).toBeNull();
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(13);
    expect(await zeile(ueberLink)).toMatchObject({ nachtrag: true, project_id: baustelle.id });
    const { data: journal } = await admin.from('aenderungsjournal').select('aenderungen, von_name')
      .eq('objektart', 'baustelle').eq('objekt_id', baustelle.id).eq('von_name', 'Kunde über Link: Nina Nach');
    expect(journal).toEqual([{ aenderungen: { estimated_hours: { alt: 10, neu: 13 } }, von_name: 'Kunde über Link: Nina Nach' }]);
  });

  it('eine abgeschlossene Baustelle wird mit dem Nachtrag wieder aktiv', async () => {
    const { baustelle } = await hauptauftrag(5);
    await admin.from('projects').update({ status: 'Abgeschlossen' }).eq('id', baustelle.id);
    expect((await mitZiel(await angebot(1), baustelle.id)).error).toBeNull();
    expect(await projekt(baustelle.id)).toMatchObject({ status: 'Aktiv' });
  });

  it('nur an eine Baustelle desselben Kunden', async () => {
    const { baustelle } = await hauptauftrag(5);
    const fremd = await angebot(1, { customer_id: anderer, customer_name: 'Hausverwaltung Fremd' });
    const { error } = await mitZiel(fremd, baustelle.id);
    expect(error?.message).toMatch(/ein Nachtrag geht nur an eine Baustelle desselben Kunden/);
    expect(await zeile(fremd)).toMatchObject({ status: 'Versendet', project_number: null });
  });

  it('„neue Baustelle“ gilt, auch wenn das Angebot vorher einer zugeordnet war', async () => {
    const { baustelle } = await hauptauftrag(5);
    const q = await angebot(2, { project_number: baustelle.project_number });
    const { data } = await mitZiel(q, null, 'Regie');
    expect(data).not.toBe(baustelle.project_number);
    expect(await zeile(q)).toMatchObject({ nachtrag: false, status: 'Angenommen' });
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(5);
  });

  it('die Rücknahme eines Nachtrags zieht seine Stunden ab — die Baustelle bleibt', async () => {
    const { baustelle } = await hauptauftrag(6);
    const n = await angebot(4);
    await mitZiel(n, baustelle.id);
    const r = await chefin.client.rpc('angebot_annahme_zuruecknehmen', { p_angebot: n, p_grund: 'Nachtrag storniert' });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ ergebnis: 'nachtrag_entfernt', baustelle_id: baustelle.id });
    expect(await projekt(baustelle.id)).toMatchObject({ status: 'Aktiv' });
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(6);
    expect(await zeile(n)).toMatchObject({ status: 'Versendet', nachtrag: false, project_id: null });
  });

  it('bleibt gleich: ohne Baustelle entsteht wie bisher eine neue, mit dem Budget des Angebots', async () => {
    const { baustelle } = await hauptauftrag(7);
    expect(baustelle).toMatchObject({ status: 'Aktiv' });
    expect(Number(baustelle.estimated_hours)).toBe(7);
  });
});

/*
  DURCHSICHT 23.11.2026, A-3: über den Annahme-Link und den alten Weg
  `angebot_annehmen` hing ein Angebot an Familie Berger ohne Kundenvergleich
  an der Baustelle der Hausverwaltung an — Budget, Akte und Pauschalrechnung
  eines fremden Kunden. Der Vergleich steht jetzt im Kern der Annahme (für
  jeden Weg), der Link gilt dann nicht mehr (mit Grund in der Akte), und ein
  neuer Link entsteht so nicht. Gegenprobe: ohne
  `20261130031000_angebot_kunde_annahme.sql` hängen beide an.
*/
describe('Nachtrag nur an eine Baustelle desselben Kunden — auf jedem Weg (A-3)', () => {
  const fremdesAngebot = (stunden: number, baustelle: string) =>
    angebot(stunden, { customer_id: anderer, customer_name: 'Hausverwaltung Fremd', project_number: baustelle });

  it('über den alten Weg `angebot_annehmen`: abgewiesen, Budget unverändert', async () => {
    const { baustelle } = await hauptauftrag(5);
    const q = await fremdesAngebot(3, baustelle.project_number);
    const { error } = await chefin.client.rpc('angebot_annehmen', { p_angebot: q, p_praefix: 'NT', p_abrechnung: 'Pauschal' });
    expect(error?.code).toBe('22023');
    expect(error?.message).toMatch(/ein Nachtrag geht nur an eine Baustelle desselben Kunden/);
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(5);
    expect(await zeile(q)).toMatchObject({ status: 'Versendet', nachtrag: false });
  });

  it('über den Link: kein neuer Link; ein bestehender gilt nicht mehr — mit Grund — und nimmt nicht an', async () => {
    const { baustelle } = await hauptauftrag(5);
    const zugeordnet = await fremdesAngebot(3, baustelle.project_number);
    const neu = await chefin.client.rpc('angebot_link_erzeugen', {
      p_angebot: zugeordnet, p_abrechnung: 'Regie', p_praefix: 'NT', p_gueltig_bis: null,
    });
    expect(neu.error?.message).toMatch(/einem anderen Kunden — ein Annahme-Link entsteht so nicht/);

    // Ein Link von vorher: das Angebot wird erst danach der fremden Baustelle zugeordnet.
    const spaeter = await angebot(3, { customer_id: anderer, customer_name: 'Hausverwaltung Fremd' });
    const { data: link, error: le } = await chefin.client.rpc('angebot_link_erzeugen', {
      p_angebot: spaeter, p_abrechnung: 'Regie', p_praefix: 'NT', p_gueltig_bis: null,
    });
    expect(le).toBeNull();
    const umgehaengt = await chefin.client.rpc('angebot_speichern', {
      p_id: spaeter, p_kopf: { project_number: baustelle.project_number }, p_positionen: null,
    });
    expect(umgehaengt.error).toBeNull();
    const { data: stand } = await chefin.client.rpc('angebot_links_stand', { p_angebot: spaeter });
    expect((stand as { zustand: string; fremde_baustelle: unknown }[])[0]).toMatchObject({
      zustand: 'gegenstandslos', fremde_baustelle: { nummer: baustelle.project_number, kunde: 'Familie Nach' },
    });
    const s = (link as { schluessel: string }).schluessel;
    await admin.rpc('angebot_link_annehmen', { p_hash: sha(s), p_name: 'Hanna Haus', p_unterschrift: BILD, p_bestaetigt: true });
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(5);
    expect((await zeile(spaeter)).status).toBe('Versendet');
  });

  it('bleibt gleich: der wiederholte Aufruf eines schon angenommenen Altangebots gibt dieselbe Baustelle zurück', async () => {
    const { baustelle } = await hauptauftrag(5);
    const alt = await fremdesAngebot(2, baustelle.project_number);
    // Altdaten: angenommen, bevor der Kunde verglichen wurde (Dienstschlüssel).
    await admin.from('quotes').update({ status: 'Angenommen' }).eq('id', alt);
    const { data, error } = await chefin.client.rpc('angebot_annehmen', { p_angebot: alt, p_praefix: 'NT', p_abrechnung: 'Pauschal' });
    expect(error).toBeNull();
    expect(data).toBe(baustelle.project_number);
  });

  it('bleibt gleich: ohne Kundenkennung am Angebot (Altdaten) hängt es weiter an', async () => {
    const { baustelle } = await hauptauftrag(5);
    const ohne = await angebot(2, { customer_id: null, customer_name: 'Laufkunde', project_number: baustelle.project_number });
    const { data, error } = await chefin.client.rpc('angebot_annehmen', { p_angebot: ohne, p_praefix: 'NT', p_abrechnung: 'Pauschal' });
    expect(error).toBeNull();
    expect(data).toBe(baustelle.project_number);
    expect(Number((await projekt(baustelle.id)).estimated_hours)).toBe(7);
  });
});

/*
  DURCHSICHT 23.11.2026, A-4: Pauschalrechnung und Akte lasen höchstens 20
  Angebote je Baustelle — die mit der kleinsten Kennung. An einer Baustelle
  mit vielen Nachträgen und Fassungen fehlte ein angenommenes still in der
  Rechnung. Nachgestellt: 25 Angebote, das angenommene ist das älteste und
  hat die größte Kennung. Gegenprobe: über die Liste der Akte (höchstens 20)
  fehlt es — über die vollständige Liste der angenommenen nicht.
*/
describe('Die angenommenen Angebote einer Baustelle, vollständig (A-4)', () => {
  it('25 Angebote, das angenommene ist das älteste: die Pauschale enthält es', async () => {
    const { baustelle } = await hauptauftrag(1);
    // Das Hauptangebot der Baustelle zählt mit — es soll für diesen Fall nicht stören.
    await admin.from('quotes').update({ status: 'Abgelehnt' }).eq('company_id', A).eq('project_number', baustelle.project_number);
    const angenommen = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
    const zeilen = Array.from({ length: 25 }, (_, i) => ({
      // Alle mit Kennung (eine Sammeleinfügung braucht dieselben Spalten); das angenommene hat die größte.
      id: i === 0 ? angenommen : `0${crypto.randomUUID().slice(1)}`,
      company_id: A, quote_number: `AN-A4-${i}`, customer_id: kunde, customer_name: 'Familie Nach',
      quote_date: '2026-11-10', valid_until: '2099-12-31', vat_rate: 0.2,
      status: i === 0 ? 'Angenommen' : 'Abgelehnt', project_number: baustelle.project_number,
      created_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
    }));
    const { error } = await admin.from('quotes').insert(zeilen);
    expect(error).toBeNull();
    const { error: le } = await admin.from('quote_lines').insert({
      company_id: A, quote_id: angenommen, position: 0, label: 'Nachtrag Heizkörper', qty: 1, unit: 'Pauschale',
      unit_price: 1840, netto: 1840,
    });
    expect(le).toBeNull();

    clientEinreichen(chefin.client);
    const vollstaendig = await angebote.listAngenommeneFuerProjekt(A, baustelle.id);
    expect(vollstaendig.map((q) => q.id)).toEqual([angenommen]);
    expect(pauschalAngebot(vollstaendig)?.positions.map((p) => p.label)).toEqual(['Nachtrag Heizkörper']);

    // Gegenprobe: die Liste der Akte trägt höchstens 20 — das älteste fehlt darin.
    const liste = await angebote.listQuotesForProject(A, baustelle.id);
    expect(liste).toHaveLength(angebote.ANGEBOTE_JE_BAUSTELLE);
    expect(liste.map((q) => q.id)).not.toContain(angenommen);
    expect(pauschalAngebot(liste)).toBeNull();
  });
});
