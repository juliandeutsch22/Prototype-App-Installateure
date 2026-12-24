/**
 * Prüfung 24.12.2026, Material, Fund 2: EINE TEILMENGE BUCHT NICHT ZWEIMAL.
 *
 * Geprüft über die Datenschicht der App (`teillieferung`, `ausLagerTeil`,
 * `updateOrderStatus`) — also auch, dass die App die gesehene Menge nennt.
 *
 * GEGENPROBE (gesehen, ohne 20261224014000 und mit den Aufrufen von davor):
 * alle fünf ersten Fälle rot — jede Wiederholung wurde angenommen und buchte
 * noch einmal, gleichzeitig ebenso, bis der Rest nicht mehr reichte.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { ANON, API, admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { ausLagerTeil, teillieferung } from '@/lib/db/pg/einkauf';
import { updateOrderStatus } from '@/lib/db/pg/materialOrders';

const A = 'teilmenge-erwartet';
let lager: Konto;
let max: Konto;

async function artikel(stock = 100): Promise<string> {
  const { data, error } = await admin.from('materials')
    .insert({ company_id: A, name: `Rohr ${randomUUID()}`, unit: 'm', stock, lagerartikel: true }).select('id').single();
  if (error) throw new Error(error.message);
  return data!.id as string;
}

async function anforderung(material: string, rest: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const { error } = await admin.from('material_orders').insert({
    id, company_id: A, material_id: material, material_name: 'Rohr', quantity: 10, status: 'Offen',
    transaction_type: 'order', user_id: max.uid, user_name: 'Max', ...rest,
  });
  if (error) throw new Error(error.message);
  return id;
}

const bestellt = { beschaffung: 'einkauf', status: 'In Bearbeitung', bestellt_am: '2026-12-01T08:00:00Z' };
const bestand = async (m: string) => Number((await admin.from('materials').select('stock').eq('id', m).single()).data?.stock);
/** Summe der Bewegungen — muss immer zum Bestand passen. */
const bewegt = async (m: string) =>
  ((await admin.from('lagerbewegungen').select('menge').eq('material_id', m)).data ?? []).map((z) => Number(z.menge)).sort((a, b) => a - b);
const zeilen = async (m: string) =>
  ((await admin.from('material_orders').select('quantity, status, processed, geliefert_am').eq('material_id', m)).data ?? [])
    .map((z) => `${Number(z.quantity)} ${z.status}${z.processed ? ' verbucht' : ''}${z.geliefert_am ? ' geliefert' : ''}`).sort();

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'telager');
  max = await konto(A, 'Mitarbeiter', 'temax');
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('Teilmenge zweimal geschickt (Antwort verloren) oder von zwei Geräten', () => {
  it('Teillieferung einer Anforderung: 100 → 104, der zweite Tipp ist veraltet', async () => {
    clientEinreichen(lager.client);
    const m = await artikel();
    const id = await anforderung(m, bestellt);
    expect(await teillieferung(id, 4, 10)).toBe(true);
    expect(await teillieferung(id, 4, 10)).toBe(false);
    expect(await bestand(m)).toBe(104);
    expect(await bewegt(m)).toEqual([4]);
    expect(await zeilen(m)).toEqual(['4 Abholbereit geliefert', '6 In Bearbeitung']);
    // Der nächste Lieferschein, auf dem neuen Stand, geht wie immer.
    expect(await teillieferung(id, 4, 6)).toBe(true);
    expect(await bestand(m)).toBe(108);
  });

  it('Teillieferung eines Postens „fürs Lager“', async () => {
    clientEinreichen(lager.client);
    const m = await artikel();
    const id = randomUUID();
    const { error } = await admin.from('einkauf_posten').insert({
      id, company_id: A, material_id: m, material_name: 'Rohr', menge: 10, einheit: 'm',
      angelegt_von_uid: lager.uid, bestellt_am: '2026-12-01T08:00:00Z',
    });
    expect(error).toBeNull();
    expect(await teillieferung(id, 4, 10)).toBe(true);
    expect(await teillieferung(id, 4, 10)).toBe(false);
    expect(await bestand(m)).toBe(104);
  });

  it('teilweise abgeholt: 100 → 96', async () => {
    clientEinreichen(max.client);
    const m = await artikel();
    const id = await anforderung(m);
    const wie = { von: 'Offen' as const, menge: 4, erwartet: 10 };
    expect(await updateOrderStatus(id, 'Erledigt', wie)).toEqual({ art: 'geaendert' });
    expect(await updateOrderStatus(id, 'Erledigt', wie)).toEqual({ art: 'veraltet' });
    expect(await bestand(m)).toBe(96);
    expect(await bewegt(m)).toEqual([-4]);
    expect(await zeilen(m)).toEqual(['4 Erledigt verbucht', '6 Offen']);
  });

  it('teilweise aus dem Lager: einmal 4 zugesagt, Rest 6', async () => {
    clientEinreichen(lager.client);
    const m = await artikel();
    const id = await anforderung(m);
    expect(await ausLagerTeil(id, 'Offen', 4, 'offen', null, 10)).toBe(true);
    expect(await ausLagerTeil(id, 'Offen', 4, 'offen', null, 10)).toBe(false);
    expect(await zeilen(m)).toEqual(['4 Abholbereit', '6 Offen']);
  });

  it('zwei Geräte im selben Augenblick: genau eine Buchung', async () => {
    clientEinreichen(lager.client);
    const m = await artikel();
    const id = await anforderung(m, bestellt);
    const antworten = await Promise.all([1, 2, 3, 4].map(() => teillieferung(id, 4, 10)));
    expect(antworten.filter(Boolean)).toHaveLength(1);
    expect(await bestand(m)).toBe(104);
  });
});

describe('Bleibt gleich', () => {
  it('eine ältere App-Fassung nennt den Stand nicht und bucht wie bisher', async () => {
    const m = await artikel();
    const id = await anforderung(m, bestellt);
    const teil = await lager.client.rpc('einkauf_teillieferung', { p_id: id, p_menge: 4 });
    expect(teil.error).toBeNull();
    expect(teil.data).toMatchObject({ ergebnis: 'geliefert' });
    const n = await artikel();
    const zweite = await anforderung(n);
    const aus = await lager.client.rpc('anforderung_aus_lager', {
      p_id: zweite, p_status: 'Offen', p_menge: 4, p_rest: 'offen', p_supplier: null,
    });
    expect(aus.data).toMatchObject({ ergebnis: 'geaendert' });
    const ab = await max.client.rpc('anforderung_abschliessen', { p_order: zweite, p_status: 'Offen', p_menge: 2 });
    expect(ab.error).toBeNull();
    expect(Number(ab.data)).toBe(1);
    expect(await bestand(n)).toBe(98);
  });

  it('anonym kommt an keine der drei heran', async () => {
    const anonym = createClient(API, ANON, { auth: { persistSession: false } });
    const id = randomUUID();
    for (const [f, p] of [
      ['einkauf_teillieferung', { p_id: id, p_menge: 1 }],
      ['anforderung_aus_lager', { p_id: id, p_status: 'Offen' }],
      ['anforderung_abschliessen', { p_order: id }],
    ] as const) expect((await anonym.rpc(f, p)).error?.code, f).toBe('42501');
  });
});
