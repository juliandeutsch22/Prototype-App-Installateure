/**
 * M-14 (Durchsicht 23.11.2026, Paket 6): EINE VERBUCHTE, VON HAND
 * ZURÜCKGESETZTE ANFORDERUNG KOMMT NICHT AUF DIE EINKAUFSLISTE.
 *
 * Nachgestellt im Prüfbericht: direkt abgeholt (Bestand 20 → 16), „Auf
 * Offen“ gesetzt (der Bestand bleibt abgezogen — mit Absicht), dann „Nicht
 * auf Lager“: die Zeile stand auf der Einkaufsliste, wurde bestellt, und
 * „Geliefert“ wie „Stornieren“ übersprangen sie — sie hing.
 *
 * Gegenprobe: ohne 20261130060200 und ohne die geänderte Datenschicht geht
 * das Update auf `beschaffung = 'einkauf'` durch.
 *
 * Gleich bleibt: das Zurücksetzen selbst, und „Abgeholt“ danach bucht
 * nicht ein zweites Mal ab; eine unverbuchte Anforderung kommt wie bisher
 * auf die Liste.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { aufEinkaufsliste } from '@/lib/db/pg/einkauf';

const A = 'p6-verbucht';
let lager: Konto;
let max: Konto;
const fitting = randomUUID();

const bestand = async () => Number((await admin.from('materials').select('stock').eq('id', fitting).single()).data?.stock);

async function anforderung(menge: number): Promise<string> {
  const id = randomUUID();
  const { error } = await max.client.from('material_orders').insert({
    id, company_id: A, material_id: fitting, material_name: 'Pressfitting 22', quantity: menge, status: 'Offen',
    transaction_type: 'order', user_id: max.uid, user_name: 'Max', project_number: '2026-614',
  });
  if (error) throw new Error(error.message);
  return id;
}

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'p6vblager');
  max = await konto(A, 'Mitarbeiter', 'p6vbmax');
  const { error } = await admin.from('materials').insert(
    { id: fitting, company_id: A, name: 'Pressfitting 22', unit: 'Stk', stock: 20, lagerartikel: true });
  if (error) throw new Error(error.message);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('M-14: verbucht heißt: nicht noch einmal bestellen', () => {
  let id: string;

  it('direkt abgeholt, auf „Offen“ zurückgesetzt — das Zurücksetzen geht wie bisher', async () => {
    id = await anforderung(4);
    const ab = await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(ab.error).toBeNull();
    expect(await bestand()).toBe(16);
    const { data, error } = await lager.client.rpc('anforderung_status_setzen', { p_id: id, p_von: 'Erledigt', p_nach: 'Offen' });
    expect(error).toBeNull();
    expect((data as { ergebnis: string }).ergebnis).toBe('geaendert');
    const { data: o } = await admin.from('material_orders').select('status, processed').eq('id', id).single();
    expect(o).toEqual({ status: 'Offen', processed: true });
  });

  it('„Nicht auf Lager“ über die Datenschicht trifft die verbuchte Zeile nicht', async () => {
    clientEinreichen(lager.client);
    expect(await aufEinkaufsliste(id, null, 'Offen')).toBe(false);
    const { data: o } = await admin.from('material_orders').select('beschaffung').eq('id', id).single();
    expect(o?.beschaffung).toBeNull();
  });

  it('auch ein direktes Update einer älteren App wird abgewiesen', async () => {
    const { error } = await lager.client.from('material_orders')
      .update({ beschaffung: 'einkauf', status: 'In Bearbeitung' }).eq('id', id);
    expect(error?.code).toBe('23514');
    expect(error?.message).toMatch(/abgeholt/i);
  });

  it('Gleichbleiben: „Abgeholt“ danach bucht nicht ein zweites Mal ab', async () => {
    const ab = await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(ab.error).toBeNull();
    expect(await bestand()).toBe(16);
  });

  it('Gleichbleiben: eine unverbuchte Anforderung kommt auf die Einkaufsliste', async () => {
    const neu = await anforderung(3);
    clientEinreichen(lager.client);
    expect(await aufEinkaufsliste(neu, null, 'Offen')).toBe(true);
    const { data: o } = await admin.from('material_orders').select('beschaffung, status').eq('id', neu).single();
    expect(o).toEqual({ beschaffung: 'einkauf', status: 'In Bearbeitung' });
  });
});
