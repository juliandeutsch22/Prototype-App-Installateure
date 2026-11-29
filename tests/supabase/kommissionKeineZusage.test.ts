/**
 * M-11 (Durchsicht 23.11.2026, Paket 6): GELIEFERTE KOMMISSIONSWARE IST
 * KEINE ZUSAGE GEGEN DEN BESTAND.
 *
 * Kommissionsware (ein Artikel, den das Lager bei der Lieferung nicht
 * führte) geht nie in den Bestand — sie liegt bei ihrer Anforderung
 * (`einkauf_geliefert`, `kommission = true`). Wird der Artikel danach ins
 * Lager genommen, zählten `lager_frei`, `app.lager_zugesagt`, die
 * Bestellvorschläge und `app.deckung_frei_vor` sie trotzdem als zugesagt:
 * 10 im Regal, 5 Kommission abholbereit → „frei 5“, „Aus Lager“ für 8
 * abgewiesen.
 *
 * Gegenprobe: ohne 20261130060000 (und den Textersatz in 20261130070000 für
 * `lager_frei`) frei 5 statt 10, „Aus Lager“ für 8 abgewiesen, Vorschlag 5.
 *
 * Gleich bleibt: eine in den Bestand gebuchte Lieferung reserviert bis zur
 * Abholung; in `materialdeckung` ist abholbereite Kommissionsware „bereit“.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { geliefert } from '@/lib/db/pg/einkauf';
import { lagerEingang } from '@/lib/db/pg/materials';

const A = 'p6-kommission';
let lager: Konto;
let max: Konto;
const sonder = randomUUID();
const rohr = randomUUID();
let kommissionId: string;

async function anforderung(material: string, name: string, menge: number, rest: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const { error } = await admin.from('material_orders').insert({
    id, company_id: A, material_id: material, material_name: name, quantity: menge, status: 'In Bearbeitung',
    transaction_type: 'order', user_id: max.uid, user_name: 'Max', project_number: '2026-611',
    beschaffung: 'einkauf', ...rest,
  });
  if (error) throw new Error(error.message);
  return id;
}

async function frei(id: string): Promise<{ zugesagt: number; frei: number }> {
  const { data, error } = await lager.client.rpc('lager_frei', { p_ids: [id] });
  if (error) throw new Error(error.message);
  const z = (data as Array<{ zugesagt: number; frei: number }>)[0];
  return { zugesagt: Number(z.zugesagt), frei: Number(z.frei) };
}

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'p6kolager');
  max = await konto(A, 'Mitarbeiter', 'p6komax');
  const { error } = await admin.from('materials').insert([
    { id: sonder, company_id: A, name: 'Sonderventil', unit: 'Stk', stock: 0, lagerartikel: false },
    { id: rohr, company_id: A, name: 'Kupferrohr 18', unit: 'm', stock: 0, lagerartikel: true },
  ]);
  if (error) throw new Error(error.message);

  // 5 Sonderventile kommen als Kommission (der Artikel ist nicht geführt).
  kommissionId = await anforderung(sonder, 'Sonderventil', 5);
  clientEinreichen(lager.client);
  expect(await geliefert([kommissionId])).toBe(1);
  const { data: o } = await admin.from('material_orders').select('kommission, status').eq('id', kommissionId).single();
  expect(o).toEqual({ kommission: true, status: 'Abholbereit' });

  // Danach nimmt das Büro den Artikel ins Lager und bucht 10 Stück ein; Mindestmenge 12.
  const m = await lager.client.from('materials').update({ lagerartikel: true, mindestmenge: 12 }).eq('id', sonder);
  if (m.error) throw new Error(m.error.message);
  clientEinreichen(lager.client);
  await lagerEingang({ materialId: sonder, menge: 10, lieferant: 'Frauenthal' });
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('M-11: Kommissionsware zählt nicht als Zusage', () => {
  it('lager_frei: 10 im Regal sind 10 frei', async () => {
    expect(await frei(sonder)).toEqual({ zugesagt: 0, frei: 10 });
  });

  it('„Aus Lager“ für 8 geht durch (app.lager_zugesagt)', async () => {
    const id = await anforderung(sonder, 'Sonderventil', 8, { beschaffung: null, status: 'Offen' });
    const { error } = await lager.client.from('material_orders')
      .update({ beschaffung: 'lager', status: 'Abholbereit' }).eq('id', id);
    expect(error).toBeNull();
    // Und danach sind die 8 zugesagt, die Kommission weiter nicht.
    expect(await frei(sonder)).toEqual({ zugesagt: 8, frei: 2 });
    await admin.from('material_orders').delete().eq('id', id);
  });

  it('der Bestellvorschlag rechnet mit 10 frei (app.bestellvorschlag_stand, app.deckung_frei_vor)', async () => {
    const { data, error } = await lager.client.rpc('bestellvorschlaege');
    expect(error).toBeNull();
    const z = (data as Array<{ material: string; frei: number }>).find((x) => x.material === sonder);
    expect(Number(z?.frei)).toBe(10);
  });

  it('Gleichbleiben: die Kommissionsware bleibt abholbereit, ihre Abholung bucht nichts ab', async () => {
    // „bereit“ in der Materialdeckung prüft `materialbereitschaft.test.ts` (dort unverändert).
    const { data, error } = await admin.from('material_orders').select('status, kommission').eq('id', kommissionId).single();
    expect(error).toBeNull();
    expect(data).toEqual({ status: 'Abholbereit', kommission: true });
    const ab = await max.client.rpc('anforderung_abschliessen', { p_order: kommissionId });
    expect(ab.error).toBeNull();
    expect(Number((await admin.from('materials').select('stock').eq('id', sonder).single()).data?.stock)).toBe(10);
  });

  it('Gleichbleiben: eine in den Bestand gebuchte Lieferung reserviert bis zur Abholung', async () => {
    const id = await anforderung(rohr, 'Kupferrohr 18', 6);
    clientEinreichen(lager.client);
    expect(await geliefert([id])).toBe(1);
    expect(await frei(rohr)).toEqual({ zugesagt: 6, frei: 0 });
    const ab = await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(ab.error).toBeNull();
    expect(await frei(rohr)).toEqual({ zugesagt: 0, frei: 0 });
  });
});
