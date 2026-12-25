/**
 * RESTPUNKT AUS PAKET 6 (Paket 25): eine frei getippte Anforderung in anderer
 * Einheit als der Lagerartikel gleichen Namens, direkt aus dem Regal abgeholt
 * (`20261230060000_abholen_andere_einheit.sql`) — echte Datenbank.
 *
 * GEGENPROBE: vor der Migration gibt es weder die Frage noch die Angabe
 * `p_menge_artikel`; die beiden Fälle „Gleichbleiben“ sind vorher grün.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { abholenFragen, updateOrderStatus } from '@/lib/db/pg/materialOrders';

const A = 'p25-abholen';
let lager: Konto;
let max: Konto;
let tom: Konto;
const fitting = randomUUID();
const als = (k: Konto) => clientEinreichen(k.client);
const bestand = async () => Number((await admin.from('materials').select('stock').eq('id', fitting).single()).data?.stock);
const zeile = async (id: string) =>
  (await admin.from('material_orders').select('material_id, quantity, einheit, status, note, processed').eq('id', id).single()).data;

async function anforderung(menge: number, einheit: string | null, rest: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const { error } = await admin.from('material_orders').insert({
    id, company_id: A, material_name: 'Pressfitting 15', quantity: menge, einheit, status: 'Offen', transaction_type: 'order',
    user_id: max.uid, user_name: 'Max', project_number: '2026-615', ...rest,
  });
  if (error) throw new Error(error.message);
  return id;
}

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'p25alager');
  max = await konto(A, 'Mitarbeiter', 'p25amax');
  tom = await konto(A, 'Mitarbeiter', 'p25atom');
  const { error } = await admin.from('materials').insert(
    { id: fitting, company_id: A, name: 'Pressfitting 15', unit: 'Stk', stock: 100, lagerartikel: true, verpackungseinheit: 10 });
  if (error) throw new Error(error.message);
}, 120_000);
afterAll(() => clientEinreichen(null));

describe('frei getippte Anforderung in anderer Einheit direkt aus dem Regal', () => {
  it('die Datenbank sagt, wo zu fragen ist — nur dort und nur, wen es angeht', async () => {
    const pkg = await anforderung(3, 'Pkg');
    const stk = await anforderung(3, 'stk');
    const ohne = await anforderung(3, null);
    const einkauf = await anforderung(3, 'Pkg', { beschaffung: 'einkauf' });
    const fremd = await anforderung(3, 'Pkg', { material_name: 'Kennt niemand' });
    als(max);
    expect(await abholenFragen([pkg, stk, ohne, einkauf, fremd])).toEqual(new Map([[pkg, { artikel: 'Pressfitting 15', einheit: 'Stk', packung: 10 }]]));
    als(lager);
    expect((await abholenFragen([pkg])).size).toBe(1);
    als(tom);
    expect((await abholenFragen([pkg])).size).toBe(0);
  });

  it('abgebucht wird die Menge des Artikels; die Zeile trägt sie, was angefordert war steht in der Notiz', async () => {
    const vorher = await bestand();
    const id = await anforderung(3, 'Pkg', { note: 'Kiste im Keller' });
    als(max);
    expect(await updateOrderStatus(id, 'Erledigt', { von: 'Offen', herkunft: 'lager', mengeArtikel: 28 })).toEqual({ art: 'geaendert' });
    expect(await bestand()).toBe(vorher - 28);
    expect(await zeile(id)).toEqual({ material_id: fitting, quantity: 28, einheit: 'Stk', status: 'Erledigt', processed: true,
      note: 'Kiste im Keller — angefordert: 3 Pkg' });
    // Ein zweiter Versuch bucht nicht noch einmal.
    expect(await updateOrderStatus(id, 'Erledigt', { von: 'Offen', mengeArtikel: 28 })).toEqual({ art: 'veraltet' });
    expect(await bestand()).toBe(vorher - 28);
  });

  it('ein Teil: 1 von 3 Pkg sind 10 Stk, der Rest bleibt „2 Pkg“ liegen — auch wenn das System weniger im Regal glaubt', async () => {
    const vorher = await bestand();
    const id = await anforderung(3, 'Pkg', { status: 'Abholbereit', beschaffung: 'lager' });
    als(lager);
    expect(await updateOrderStatus(id, 'Erledigt', { von: 'Abholbereit', menge: 1, erwartet: 3, mengeArtikel: vorher + 5 })).toEqual({ art: 'geaendert' });
    // Unter null fällt der Bestand nicht — wie bei jeder Entnahme.
    expect(await bestand()).toBe(0);
    expect(await zeile(id)).toMatchObject({ material_id: null, quantity: 2, einheit: 'Pkg', status: 'Abholbereit' });
    await admin.from('materials').update({ stock: 100 }).eq('id', fitting);
  });

  it('weist ab, was nicht geht, und ändert dann nichts', async () => {
    const vorher = await bestand();
    const id = await anforderung(3, 'Pkg');
    als(max);
    await expect(updateOrderStatus(id, 'Erledigt', { mengeArtikel: 2.5 })).rejects.toThrow(/ganz/i);
    await expect(updateOrderStatus(id, 'Erledigt', { mengeArtikel: 0 })).rejects.toThrow(/größer als null/);
    await expect(updateOrderStatus(id, 'Erledigt', { herkunft: 'haendler', mengeArtikel: 10 })).rejects.toThrow(/nichts abgebucht/);
    // Die Frage galt einem alten Stand: inzwischen ist es dieselbe Einheit — auch die Teilung bleibt aus.
    await admin.from('material_orders').update({ einheit: 'Stk' }).eq('id', id);
    expect(await updateOrderStatus(id, 'Erledigt', { menge: 1, erwartet: 3, mengeArtikel: 10 })).toEqual({ art: 'veraltet' });
    expect(await zeile(id)).toMatchObject({ quantity: 3, processed: false });
    als(tom);
    expect(await updateOrderStatus(id, 'Erledigt', { mengeArtikel: 10 })).toEqual({ art: 'veraltet' });
    expect(await bestand()).toBe(vorher);
  });

  it('Gleichbleiben: eine ältere App ohne die Angabe bucht wie bisher', async () => {
    const vorher = await bestand();
    const id = await anforderung(2, 'Pkg', { beschaffung: 'lager', status: 'Abholbereit' });
    expect((await max.client.rpc('anforderung_abschliessen', { p_order: id })).error).toBeNull();
    expect(await bestand()).toBe(vorher - 2);
  });

  it('Gleichbleiben: vom Händler mitgenommen bucht nichts und lässt die Zeile, wie sie ist', async () => {
    const vorher = await bestand();
    const id = await anforderung(2, 'Pkg');
    expect((await max.client.rpc('anforderung_abschliessen', { p_order: id, p_herkunft: 'haendler' })).error).toBeNull();
    expect(await bestand()).toBe(vorher);
    expect(await zeile(id)).toMatchObject({ quantity: 2, note: null });
  });
});
