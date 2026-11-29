/**
 * NEUER BEFUND ZU PAKET 6 (N-M-1 bei Anforderungen, 29.11.2026): eine frei
 * getippte Anforderung „3 Pkg Pressfitting 15“ — ohne Katalogartikel, deren
 * Name genau einem Lagerartikel in Stk entspricht — wurde über die
 * Einkaufsliste roh gebucht (`einkauf_geliefert` → `app.katalogeintrag_passend`:
 * +3 Stk) und mit dem Artikel verknüpft; `app.anforderung_einheit` schrieb die
 * Zeile danach auf „3 Stk“ um.
 *
 * Gebaut (Fassung „nicht verknüpfen“): über die Einkaufsliste bestellt und in
 * anderer Einheit getippt, bleibt die Anforderung frei — wie ein freier
 * eigener Posten (N-M-1). Sie kommt als Kommissionsware (liegt bei der
 * Anforderung, nicht im Bestand), die Abholung bucht nichts und verknüpft
 * nichts; „3 Pkg“ bleibt „3 Pkg“. Im Bestand ändert sich danach nichts — wie
 * heute nach Lieferung und Abholung (+3, −3), nur ohne falsche Zwischenzahl.
 *
 * Gegenprobe: ohne 20261130075000 Bestand +3 nach „Geliefert“, die Zeile
 * „3 Stk“ mit Artikel.
 *
 * Gleich bleibt: dieselbe freie Anforderung in der Einheit des Artikels wird
 * wie heute verknüpft und gebucht; eine freie Anforderung, die direkt aus dem
 * Regal abgeholt wird, bucht wie heute.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { geliefert } from '@/lib/db/pg/einkauf';

const A = 'p6-anf-einheit';
let lager: Konto;
let max: Konto;
const fitting = randomUUID();

const bestand = async () => Number((await admin.from('materials').select('stock').eq('id', fitting).single()).data?.stock);
const zeile = async (id: string) =>
  (await admin.from('material_orders').select('material_id, quantity, einheit, kommission, status').eq('id', id).single()).data;

async function anforderung(menge: number, einheit: string | null, beschaffung: string | null = 'einkauf'): Promise<string> {
  const id = randomUUID();
  const { error } = await admin.from('material_orders').insert({
    id, company_id: A, material_name: 'Pressfitting 15', quantity: menge, einheit,
    status: beschaffung === 'einkauf' ? 'In Bearbeitung' : 'Abholbereit', transaction_type: 'order',
    user_id: max.uid, user_name: 'Max', project_number: '2026-615', beschaffung,
  });
  if (error) throw new Error(error.message);
  return id;
}

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'p6aelager');
  max = await konto(A, 'Mitarbeiter', 'p6aemax');
  const { error } = await admin.from('materials').insert(
    { id: fitting, company_id: A, name: 'Pressfitting 15', unit: 'Stk', stock: 20, lagerartikel: true });
  if (error) throw new Error(error.message);
  clientEinreichen(lager.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('freie Anforderung in anderer Einheit über die Einkaufsliste', () => {
  it('„3 Pkg“: „Geliefert“ bucht nicht roh und schreibt nicht um — sie kommt als Kommissionsware', async () => {
    const vorher = await bestand();
    const id = await anforderung(3, 'Pkg');
    expect(await geliefert([id])).toBe(1);
    expect(await bestand()).toBe(vorher);
    const z = await zeile(id);
    expect(z).toMatchObject({ material_id: null, einheit: 'Pkg', kommission: true, status: 'Abholbereit' });
    expect(Number(z?.quantity)).toBe(3);
  });

  it('die Abholung bucht nichts und verknüpft nichts', async () => {
    const vorher = await bestand();
    const id = await anforderung(2, 'Pkg');
    await geliefert([id]);
    const { error } = await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(error).toBeNull();
    expect(await bestand()).toBe(vorher);
    expect(await zeile(id)).toMatchObject({ material_id: null, einheit: 'Pkg', status: 'Erledigt' });
  });

  it('auch „beim Händler abgeholt“ ohne „Geliefert“: nichts gebucht, nichts umgeschrieben', async () => {
    const vorher = await bestand();
    const id = await anforderung(4, 'Pkg');
    await admin.from('material_orders').update({ bestellt_am: new Date().toISOString() }).eq('id', id);
    const { error } = await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(error).toBeNull();
    expect(await bestand()).toBe(vorher);
    expect(await zeile(id)).toMatchObject({ material_id: null, einheit: 'Pkg' });
  });

  it('Gleichbleiben: in der Einheit des Artikels verknüpft und gebucht wie bisher', async () => {
    const vorher = await bestand();
    const id = await anforderung(5, 'Stk');
    await geliefert([id]);
    expect(await bestand()).toBe(vorher + 5);
    expect(await zeile(id)).toMatchObject({ material_id: fitting, einheit: 'Stk', kommission: false });
    await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(await bestand()).toBe(vorher);
  });

  it('Gleichbleiben: ohne Einheit verknüpft wie bisher', async () => {
    const vorher = await bestand();
    const id = await anforderung(1, null);
    await geliefert([id]);
    expect(await zeile(id)).toMatchObject({ material_id: fitting, einheit: 'Stk' });
    await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(await bestand()).toBe(vorher);
  });

  it('Gleichbleiben: direkt aus dem Regal abgeholt bucht wie bisher', async () => {
    const vorher = await bestand();
    const id = await anforderung(2, 'Pkg', 'lager');
    const { error } = await max.client.rpc('anforderung_abschliessen', { p_order: id });
    expect(error).toBeNull();
    expect(await bestand()).toBe(vorher - 2);
  });
});
