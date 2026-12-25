/**
 * TEXTE UND BEDINGUNGEN DES ANGEBOTS (Durchsicht 23.11.2026, A-8, Paket 18).
 *
 * Bedingungen stehen am Angebot: im Entwurf änderbar, mit dem Versand fest,
 * unabhängig von der Einstellung des Betriebs, und Teil des Schnappschusses
 * im Annahme-Link. Einleitung und Schlusstext hält der Stand der Firmendaten
 * fest. „Bleibt gleich“: ohne Texte derselbe Schnappschuss und derselbe Stand
 * wie vorher, und ein offener Link meldet nicht „geändert“.
 *
 * Gegenprobe: ohne `20270101020000_angebotstexte.sql` fehlen die Spalten —
 * rot sind alle Fälle außer „bleibt gleich“.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'angebotstexte';
const ANZAHLUNG = '30 % Anzahlung bei Auftrag, Rest bei Fertigstellung.';
let db: Client;
let chefin: Konto;
let kunde = '';
let lauf = 0;

const kopf = (mehr: Record<string, unknown> = {}) => {
  lauf += 1;
  return {
    quote_number: `AN-A8-${Date.now()}-${lauf}`, customer_id: kunde, customer_name: 'Familie Text', address: 'Textgasse 1',
    quote_date: '2026-12-01', valid_until: '2099-01-01', vat_rate: 0.2, status: 'Entwurf', kalkulierte_stunden: 1,
    subtotal_netto: 70, total_netto: 70, total_vat: 14, total_brutto: 84, ...mehr,
  };
};
const POSITIONEN = [{ label: 'Montage', qty: 1, unit: 'h', unit_price: 70, netto: 70, ist_arbeitszeit: true }];
async function angebot(mehr: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await chefin.client.rpc('angebot_speichern', { p_id: null, p_kopf: kopf(mehr), p_positionen: POSITIONEN });
  if (error) throw new Error(error.message);
  return String(data);
}
const aendern = (id: string, p_kopf: Record<string, unknown>) =>
  chefin.client.rpc('angebot_speichern', { p_id: id, p_kopf, p_positionen: null });
const lies = async (id: string) => (await admin.from('quotes').select('*').eq('id', id).single()).data as Record<string, unknown>;
const inhalt = async (id: string) =>
  (await db.query<{ i: Record<string, unknown> }>('select app.angebot_link_inhalt(q) as i from public.quotes q where q.id = $1', [id])).rows[0].i;
const linkZustand = async (id: string) =>
  (await db.query<{ z: string }>('select app.angebot_link_zustand(l, q) as z from public.angebot_links l join public.quotes q on q.id = l.quote_id where l.quote_id = $1', [id])).rows[0].z;
const angaben = async (stand: unknown) =>
  (await admin.from('aussteller_staende').select('angaben').eq('id', String(stand)).single()).data!.angaben as Record<string, unknown>;

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  await betriebAnlegen(BETRIEB, 'Text Installationen');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'a8chef');
  kunde = (await admin.from('customers').insert({ company_id: BETRIEB, name: 'Familie Text' }).select('id').single()).data!.id as string;
}, 60_000);
afterAll(async () => { await db?.end(); });

const einstellen = (werte: Record<string, string | null>) => chefin.client.from('companies').update(werte).eq('id', BETRIEB);

describe('Bedingungen am Angebot (A-8)', () => {
  beforeEach(async () => {
    expect((await einstellen({ angebot_einleitung: null, angebot_schluss: null, angebot_bedingungen: ANZAHLUNG })).error).toBeNull();
  });

  it('im Entwurf änderbar, leer heißt keine; nach dem Versand fest — auch gegen die Einstellung', async () => {
    const id = await angebot({ bedingungen: ANZAHLUNG });
    expect((await lies(id)).bedingungen).toBe(ANZAHLUNG);
    expect((await aendern(id, { bedingungen: '   ' })).error).toBeNull();
    expect((await lies(id)).bedingungen).toBeNull();
    expect((await aendern(id, { bedingungen: '50 % Anzahlung.' })).error).toBeNull();
    expect((await aendern(id, { status: 'Versendet' })).error).toBeNull();

    await einstellen({ angebot_bedingungen: 'Zahlbar sofort.' });
    expect((await lies(id)).bedingungen).toBe('50 % Anzahlung.');
    const { error } = await aendern(id, { bedingungen: 'Zahlbar sofort.' });
    expect(error?.code).toBe('55000');
    expect((await lies(id)).bedingungen).toBe('50 % Anzahlung.');
  });

  it('der Annahme-Link trägt sie; geändert meldet er sich nur bei einer echten Änderung', async () => {
    const id = await angebot({ bedingungen: ANZAHLUNG, status: 'Versendet' });
    const { error } = await chefin.client.rpc('angebot_link_erzeugen', { p_angebot: id, p_abrechnung: 'Pauschal', p_praefix: 'TX' });
    expect(error).toBeNull();
    const { data } = await admin.from('angebot_links').select('schnappschuss').eq('quote_id', id).single();
    expect((data!.schnappschuss as { angebot: Record<string, unknown> }).angebot.bedingungen).toBe(ANZAHLUNG);
    expect(await linkZustand(id)).toBe('offen');
    await einstellen({ angebot_bedingungen: 'Zahlbar sofort.' });
    expect(await linkZustand(id)).toBe('offen');
    await admin.from('quotes').update({ bedingungen: 'Zahlbar sofort.' }).eq('id', id);
    expect(await linkZustand(id)).toBe('geaendert');
  });

  it('ein Angebot aus einem Eingang bekommt die Vorgabe des Betriebs', async () => {
    const { data: eingang, error } = await admin.from('auftragseingaenge').insert({
      company_id: BETRIEB, nummer: `EG-A8-${Date.now()}`, customer_id: kunde, anliegen: 'Therme tropft', quelle: 'telefon', eingegangen_am: '2026-12-01',
    }).select('id').single();
    expect(error).toBeNull();
    const r = await chefin.client.rpc('eingang_zu_angebot', { p_eingang: eingang!.id });
    expect(r.error).toBeNull();
    const { data } = await admin.from('auftragseingaenge').select('quote_id').eq('id', eingang!.id).single();
    expect((await lies(String(data!.quote_id))).bedingungen).toBe(ANZAHLUNG);
  });
});

describe('Einleitung und Schlusstext im Stand der Firmendaten (A-8)', () => {
  it('der Versand hält die Texte des Augenblicks fest', async () => {
    await einstellen({ angebot_einleitung: 'Danke für den Besuch.', angebot_schluss: 'Gültig bis {gueltig_bis}.' });
    const id = await angebot({ status: 'Versendet' });
    await einstellen({ angebot_einleitung: 'Neu.', angebot_schluss: null });
    expect(await angaben((await lies(id)).aussteller_stand)).toMatchObject({ angebotEinleitung: 'Danke für den Besuch.', angebotSchluss: 'Gültig bis {gueltig_bis}.' });
  });

  it('zu lange oder leere Texte weist die Datenbank ab', async () => {
    expect((await einstellen({ angebot_einleitung: 'x'.repeat(2001) })).error).not.toBeNull();
    expect((await einstellen({ angebot_bedingungen: '  ' })).error).not.toBeNull();
  });
});

describe('Bleibt gleich', () => {
  it('ohne Texte und Bedingungen: derselbe Schnappschuss, derselbe Firmenstand, ein Link bleibt offen', async () => {
    const id = await angebot({ status: 'Versendet' });
    expect(Object.keys(await inhalt(id)).sort()).toEqual([
      'address', 'customerName', 'discount', 'discountAmount', 'notes', 'positions', 'quoteDate', 'quoteNumber',
      'subtotalNetto', 'totalBrutto', 'totalNetto', 'totalVat', 'validUntil', 'vatRate',
    ]);
    // Leer gestellt über den Dienst: so läuft der Fall auch am Stand vor der Migration (Gegenprobe).
    await db.query(`do $$ begin
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'companies' and column_name = 'angebot_schluss') then
        execute 'update public.companies set angebot_einleitung = null, angebot_schluss = null where id = ''${BETRIEB}''';
      end if; end $$`);
    const zweites = await angebot({ status: 'Versendet' });
    expect(Object.keys(await angaben((await lies(zweites)).aussteller_stand)).sort()).toEqual([
      'addressLine', 'bankName', 'bic', 'companyRegister', 'contactLine', 'firmenbuchgericht', 'iban', 'land',
      'logoUrl', 'name', 'ort', 'plz', 'strasse', 'vatId',
    ]);
    const { error } = await chefin.client.rpc('angebot_link_erzeugen', { p_angebot: zweites, p_abrechnung: 'Pauschal', p_praefix: 'TX' });
    expect(error).toBeNull();
    expect(await linkZustand(zweites)).toBe('offen');
  });
});
