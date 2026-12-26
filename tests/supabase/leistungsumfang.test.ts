/**
 * DER VEREINBARTE UMFANG OHNE PREISE (Durchsicht 23.11.2026, A-10).
 *
 * `baustelle_leistungsumfang` gibt die Positionen der angenommenen Angebote:
 * dem Büro für jede Baustelle, dem Monteur für seine (Team oder Einteilung) —
 * dieselbe Regel wie bei den Plänen. Kein Preis, keine Textzeile, kein
 * Entwurf, keine abgelehnte oder ersetzte Fassung. `quotes` und `quote_lines`
 * bleiben dem Monteur verschlossen.
 *
 * Gegenprobe: ohne `20261229050000_leistungsumfang.sql` fehlt die Funktion —
 * jede Prüfung außer der letzten ist rot.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { admin, ANON, API, betriebAnlegen, konto, ohneKennungen, type Konto } from './helfer';

const BETRIEB = 'leistungsumfang';
const FREMD = 'leistungsumfang-fremd';
let chefin: Konto; let imTeam: Konto; let eingeteilt: Konto; let nirgends: Konto; let buero: Konto; let fremd: Konto;
let projekt: string; let anderes: string;
let lauf = 0;

const POSITIONEN = [
  { art: 'titel', label: 'Bad', qty: 0, unit: '', unit_price: 0, netto: 0, ist_arbeitszeit: false },
  { art: 'position', label: 'Waschtisch', qty: 2, unit: 'Stk', unit_price: 312.55, netto: 625.1, ist_arbeitszeit: false },
  { art: 'text', label: 'Fixpreis 4.500 € wie besprochen', qty: 0, unit: '', unit_price: 0, netto: 0, ist_arbeitszeit: false },
  { art: 'position', label: 'Montage', qty: 6, unit: 'h', unit_price: 78, netto: 468, ist_arbeitszeit: true },
];

async function angebot(status: string, project_id: string, nummer: string, mehr: Record<string, unknown> = {}, positionen: Record<string, unknown>[] = POSITIONEN) {
  lauf += 1;
  const { data, error } = await admin.from('quotes').insert({
    company_id: BETRIEB, quote_number: `${nummer}-${lauf}`, customer_name: 'Familie Huber', quote_date: '2026-12-01', valid_until: '2027-01-01',
    vat_rate: 0.2, status, kalkulierte_stunden: 6, subtotal_netto: 1093.1, total_netto: 1093.1, total_vat: 218.62, total_brutto: 1311.72,
    project_number: project_id === projekt ? 'B-A10-1' : 'B-A10-2', ...mehr,
  }).select('id, project_id').single();
  if (error) throw new Error(error.message);
  const id = (data as { id: string; project_id: string }).id;
  expect((data as { project_id: string }).project_id).toBe(project_id);
  const { error: e } = await admin.from('quote_lines').insert(positionen.map((p, i) => ({ company_id: BETRIEB, quote_id: id, position: i, ...p })));
  if (e) throw new Error(e.message);
}

type Umfang = { projekt: string; nummer: string; nachtrag: boolean; positionen: Record<string, unknown>[] }[];
const lesen = async (wer: Konto, ids: string[] = [projekt, anderes]) => {
  const { data, error } = await wer.client.rpc('baustelle_leistungsumfang', { p_projekte: ids });
  expect(error).toBeNull();
  return data as Umfang;
};

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'a10chef');
  buero = await konto(BETRIEB, 'Verwaltung', 'a10buero');
  imTeam = await konto(BETRIEB, 'Mitarbeiter', 'a10team');
  eingeteilt = await konto(BETRIEB, 'Mitarbeiter', 'a10einsatz');
  nirgends = await konto(BETRIEB, 'Mitarbeiter', 'a10nirgends');
  fremd = await konto(FREMD, 'Geschäftsführung', 'a10fremd');
  const { data, error } = await admin.from('projects').insert([
    { company_id: BETRIEB, project_number: 'B-A10-1', customer_name: 'Familie Huber', status: 'Aktiv', billing_mode: 'Pauschal', assigned_employees: [imTeam.uid] },
    { company_id: BETRIEB, project_number: 'B-A10-2', customer_name: 'Familie Huber', status: 'Aktiv', billing_mode: 'Pauschal', assigned_employees: [] },
  ]).select('id, project_number');
  if (error) throw new Error(error.message);
  projekt = data!.find((p) => p.project_number === 'B-A10-1')!.id;
  anderes = data!.find((p) => p.project_number === 'B-A10-2')!.id;
  const { error: e } = await admin.from('assignments').insert({
    company_id: BETRIEB, project_number: 'B-A10-1', user_id: eingeteilt.uid, date: '2026-12-28', user_name: 'Eingeteilt',
  });
  if (e) throw new Error(e.message);
  await angebot('Angenommen', projekt, 'AN-NACH', { nachtrag: true, angenommen_am: '2026-12-10T08:00:00Z' }, [POSITIONEN[1]]);
  await angebot('Angenommen', projekt, 'AN-HAUPT', { angenommen_am: '2026-12-02T08:00:00Z' });
  await angebot('Entwurf', projekt, 'AN-ENTWURF');
  await angebot('Abgelehnt', projekt, 'AN-ABGELEHNT');
  await angebot('Ersetzt', projekt, 'AN-ERSETZT');
  await angebot('Angenommen', anderes, 'AN-ANDERE');
}, 60_000);

describe('Vereinbarter Umfang (A-10)', () => {
  it('Team und Einteilung: Hauptangebot, dann Nachtrag — Art, Bezeichnung, Menge, Einheit, kein Preis, keine Textzeile', async () => {
    for (const wer of [imTeam, eingeteilt]) {
      const u = await lesen(wer);
      expect(u.map((x) => [x.projekt, x.nummer.replace(/-\d+$/, ''), x.nachtrag])).toEqual([[projekt, 'AN-HAUPT', false], [projekt, 'AN-NACH', true]]);
      expect(u[0].positionen).toEqual([
        { art: 'titel', label: 'Bad', menge: 0, einheit: '', arbeitszeit: false, materialId: null },
        { art: 'position', label: 'Waschtisch', menge: 2, einheit: 'Stk', arbeitszeit: false, materialId: null },
        { art: 'position', label: 'Montage', menge: 6, einheit: 'h', arbeitszeit: true, materialId: null },
      ]);
      expect(ohneKennungen(u)).not.toMatch(/312|625|468|1093|1311|4\.500|preis|netto|rabatt/i);
    }
  });

  it('das Büro liest jede Baustelle; ein Monteur ohne Bezug und ein fremder Betrieb nichts', async () => {
    for (const wer of [chefin, buero]) expect((await lesen(wer)).map((x) => x.projekt)).toHaveLength(3);
    expect(await lesen(nirgends)).toEqual([]);
    expect(await lesen(fremd)).toEqual([]);
    expect(await lesen(chefin, [])).toEqual([]);
  });

  it('ohne Anmeldung und in Massen nichts', async () => {
    expect((await createClient(API, ANON, { auth: { persistSession: false } }).rpc('baustelle_leistungsumfang', { p_projekte: [projekt] })).error).not.toBeNull();
    const viele = Array.from({ length: 501 }, () => projekt);
    expect((await chefin.client.rpc('baustelle_leistungsumfang', { p_projekte: viele })).error?.code).toBe('22023');
  });

  it('gleich geblieben: Angebote und ihre Zeilen liest der Monteur nicht', async () => {
    expect((await imTeam.client.from('quotes').select('id')).data).toEqual([]);
    expect((await imTeam.client.from('quote_lines').select('id')).data).toEqual([]);
  });
});
