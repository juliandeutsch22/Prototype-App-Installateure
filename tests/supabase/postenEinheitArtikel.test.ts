/**
 * M-4, N-M-1, M-10 (Durchsicht 23.11.2026, Paket 6): DIE EINHEIT EINES
 * POSTENS UND EINER ANFORDERUNG STIMMT MIT DEM BESTAND ÜBEREIN.
 *
 * M-4: Ein eigener Posten der Einkaufsliste durfte eine andere Einheit tragen
 * als sein Katalogartikel („2 Pkg“ an einem Artikel in Stk); „Geliefert“
 * buchte die Zahl roh in den Bestand (+2 statt +20).
 * N-M-1: Derselbe Fehler über den Umweg: ein frei getippter Posten, dessen
 * Name genau einem Artikel entspricht („3 Pkg Pressfitting 15“), buchte +3 Stk.
 * M-10: Beim Teilen einer frei getippten Anforderung („30 m“) verlor der
 * abgespaltene Teil die Einheit.
 *
 * Gegenprobe: ohne 20261130060400 (M-4, N-M-1) bzw. 20261130060100 (M-10)
 * wird „2 Pkg“ gespeichert, „Geliefert“ bucht +2 bzw. +3, und die erledigte
 * Teilzeile trägt keine Einheit.
 *
 * Gleich bleibt: freie Posten ohne Katalogartikel behalten ihre getippte
 * Einheit; „Geliefert“, Teillieferung, Storno und der Wareneingang gegen
 * einen Altposten gehen weiter (der Wareneingang bucht wie bisher die
 * getippte Menge in der Einheit des Artikels); Altposten werden nicht
 * umgeschrieben; eine noch geladene App ruft `einkauf_geliefert` mit drei
 * Angaben.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const A = 'p6-einheit';
let lager: Konto;
let max: Konto;
let db: Client;
const fitting = randomUUID();
const rohr = randomUUID();

const bestand = async (id: string) =>
  Number((await admin.from('materials').select('stock').eq('id', id).single()).data?.stock);
const posten = async (id: string) =>
  (await admin.from('einkauf_posten').select('material_id, menge, einheit, geliefert_am').eq('id', id).single()).data;

/** Ein Altposten, wie ihn die App vor M-4 speichern durfte — an allen Prüfungen vorbei angelegt. */
async function altposten(material: string | null, name: string, menge: number, einheit: string, bestellt = true): Promise<string> {
  const id = randomUUID();
  await db.query('set session_replication_role = replica');
  try {
    await db.query(
      `insert into public.einkauf_posten (id, company_id, material_id, material_name, menge, einheit, bestellt_am)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, A, material, name, menge, einheit, bestellt ? new Date().toISOString() : null]);
  } finally {
    await db.query('set session_replication_role = origin');
  }
  return id;
}

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'p6ehlager');
  max = await konto(A, 'Mitarbeiter', 'p6ehmax');
  const { error } = await admin.from('materials').insert([
    { id: fitting, company_id: A, name: 'Pressfitting 15', unit: 'Stk', stock: 5, lagerartikel: true, verpackungseinheit: 10 },
    { id: rohr, company_id: A, name: 'Kupferrohr 18', unit: 'm', stock: 0, lagerartikel: true },
  ]);
  if (error) throw new Error(error.message);
}, 120_000);

afterAll(async () => {
  await db.end();
});

describe('M-4: ein Posten mit Katalogartikel trägt dessen Einheit', () => {
  it('„2 Pkg“ an einem Artikel in Stk wird abgewiesen — verständlich, mit beiden Einheiten', async () => {
    const { error } = await lager.client.from('einkauf_posten').insert({
      company_id: A, material_id: fitting, material_name: 'Pressfitting 15', menge: 2, einheit: 'Pkg',
    });
    expect(error?.code).toBe('23514');
    expect(error?.message).toMatch(/Stk/);
    expect(error?.message).toMatch(/Pkg/);
  });

  it('ohne Einheit bekommt der Posten die des Artikels; „stk“ ist „Stk“', async () => {
    const ohne = await lager.client.from('einkauf_posten').insert({
      company_id: A, material_id: fitting, material_name: 'Pressfitting 15', menge: 20,
    }).select('id').single();
    expect(ohne.error).toBeNull();
    expect((await posten(ohne.data!.id))?.einheit).toBe('Stk');
    const klein = await lager.client.from('einkauf_posten').insert({
      company_id: A, material_id: fitting, material_name: 'Pressfitting 15', menge: 10, einheit: 'stk',
    }).select('id').single();
    expect(klein.error).toBeNull();
    expect((await posten(klein.data!.id))?.einheit).toBe('Stk');
    await admin.from('einkauf_posten').delete().in('id', [ohne.data!.id, klein.data!.id]);
  });

  it('einen bestehenden Posten auf eine andere Einheit oder einen anderen Artikel ändern: abgewiesen', async () => {
    const neu = await lager.client.from('einkauf_posten').insert({
      company_id: A, material_id: fitting, material_name: 'Pressfitting 15', menge: 2,
    }).select('id').single();
    expect(neu.error).toBeNull();
    const einheit = await lager.client.from('einkauf_posten').update({ einheit: 'Pkg' }).eq('id', neu.data!.id);
    expect(einheit.error?.code).toBe('23514');
    // Ein anderer Artikel mit anderer Einheit: „2 Stk“ wären keine Meter.
    const artikel = await lager.client.from('einkauf_posten').update({ material_id: rohr }).eq('id', neu.data!.id);
    expect(artikel.error?.code).toBe('23514');
    // Mit der Einheit des neuen Artikels geht es.
    const beides = await lager.client.from('einkauf_posten').update({ material_id: rohr, einheit: 'm' }).eq('id', neu.data!.id);
    expect(beides.error).toBeNull();
    expect((await posten(neu.data!.id))?.einheit).toBe('m');
    await admin.from('einkauf_posten').delete().eq('id', neu.data!.id);
  });

  it('Gleichbleiben: ein freier Posten ohne Katalogartikel behält seine getippte Einheit', async () => {
    const frei = await lager.client.from('einkauf_posten').insert({
      company_id: A, material_name: 'Silikon sanitär', menge: 3, einheit: 'Pkg',
    }).select('id').single();
    expect(frei.error).toBeNull();
    expect((await posten(frei.data!.id))?.einheit).toBe('Pkg');
    await admin.from('einkauf_posten').delete().eq('id', frei.data!.id);
  });
});

describe('M-4: Altposten mit abweichender Einheit', () => {
  it('„Geliefert“ ohne Menge in der Einheit des Artikels: abgewiesen, nennt beide Einheiten', async () => {
    const id = await altposten(fitting, 'Pressfitting 15', 2, 'Pkg');
    const vorher = await bestand(fitting);
    const { error } = await lager.client.rpc('einkauf_geliefert', { p_ids: [id] });
    expect(error?.message).toMatch(/Stk/);
    expect(await bestand(fitting)).toBe(vorher);
    expect((await posten(id))?.geliefert_am).toBeNull();
    await admin.from('einkauf_posten').delete().eq('id', id);
  });

  it('„Geliefert“ mit 20 Stk: Bestand +20, der Posten bleibt „2 Pkg“ (nicht umgeschrieben)', async () => {
    const id = await altposten(fitting, 'Pressfitting 15', 2, 'Pkg');
    const vorher = await bestand(fitting);
    const { data, error } = await lager.client.rpc('einkauf_geliefert', { p_ids: [id], p_mengen: { [id]: 20 } });
    expect(error).toBeNull();
    expect(data).toBe(1);
    expect(await bestand(fitting)).toBe(vorher + 20);
    const p = await posten(id);
    expect(p).toMatchObject({ material_id: fitting, einheit: 'Pkg' });
    expect(Number(p?.menge)).toBe(2);
    expect(p?.geliefert_am).not.toBeNull();
  });

  it('die Menge in der Einheit des Artikels wird geprüft: 2,5 Stk gibt es nicht', async () => {
    const id = await altposten(fitting, 'Pressfitting 15', 1, 'Pkg');
    const { error } = await lager.client.rpc('einkauf_geliefert', { p_ids: [id], p_mengen: { [id]: 2.5 } });
    expect(error?.message).toMatch(/ganze/i);
    await admin.from('einkauf_posten').delete().eq('id', id);
  });

  it('Teillieferung: 1 von 4 Pkg kam, das sind 10 Stk — der Rest bleibt bestellt', async () => {
    const id = await altposten(fitting, 'Pressfitting 15', 4, 'Pkg');
    const vorher = await bestand(fitting);
    const ohne = await lager.client.rpc('einkauf_teillieferung', { p_id: id, p_menge: 1 });
    expect(ohne.error?.message).toMatch(/Stk/);
    const { data, error } = await lager.client.rpc('einkauf_teillieferung', { p_id: id, p_menge: 1, p_menge_artikel: 10 });
    expect(error).toBeNull();
    expect((data as { ergebnis: string }).ergebnis).toBe('geliefert');
    expect(await bestand(fitting)).toBe(vorher + 10);
    const rest = await posten(id);
    expect(Number(rest?.menge)).toBe(3);
    expect(rest).toMatchObject({ einheit: 'Pkg', geliefert_am: null });
    const teil = await posten((data as { teil: string }).teil);
    expect(teil).toMatchObject({ material_id: fitting, einheit: 'Pkg' });
    expect(Number(teil?.menge)).toBe(1);
    await admin.from('einkauf_posten').delete().eq('id', id);
  });

  it('Gleichbleiben: der Wareneingang gegen den Altposten bucht die getippte Menge (+20) und erledigt ihn', async () => {
    const id = await altposten(fitting, 'Pressfitting 15', 2, 'Pkg');
    const vorher = await bestand(fitting);
    const { error } = await lager.client.rpc('lager_eingang', {
      p_material: fitting, p_menge: 20, p_lieferant: 'Frauenthal', p_lieferschein: null, p_bezug: null,
      p_bestellungen: [id],
    });
    expect(error).toBeNull();
    expect(await bestand(fitting)).toBe(vorher + 20);
    expect((await posten(id))?.geliefert_am).not.toBeNull();
  });

  it('Gleichbleiben: der Wareneingang mit weniger als bestellt teilt den Altposten', async () => {
    const id = await altposten(fitting, 'Pressfitting 15', 4, 'Pkg');
    const vorher = await bestand(fitting);
    const { error } = await lager.client.rpc('lager_eingang', {
      p_material: fitting, p_menge: 3, p_lieferant: 'Frauenthal', p_lieferschein: null, p_bezug: null,
      p_bestellungen: [id],
    });
    expect(error).toBeNull();
    expect(await bestand(fitting)).toBe(vorher + 3);
    expect(Number((await posten(id))?.menge)).toBe(1);
    await admin.from('einkauf_posten').delete().eq('id', id);
  });

  it('Gleichbleiben: ein Altposten lässt sich stornieren', async () => {
    const id = await altposten(fitting, 'Pressfitting 15', 2, 'Pkg');
    const { data, error } = await lager.client.rpc('einkauf_stornieren', { p_ids: [id], p_grund: 'kommt nicht' });
    expect(error).toBeNull();
    expect(data).toBe(1);
    await admin.from('einkauf_posten').delete().eq('id', id);
  });
});

describe('N-M-1: ein freier Posten, dessen Name einem Artikel entspricht', () => {
  it('„3 Pkg Pressfitting 15“: „Geliefert“ bucht nicht mehr roh +3 Stk', async () => {
    const frei = await lager.client.from('einkauf_posten').insert({
      company_id: A, material_name: 'Pressfitting 15', menge: 3, einheit: 'Pkg',
      bestellt_am: new Date().toISOString(),
    }).select('id').single();
    expect(frei.error).toBeNull();
    const id = frei.data!.id;
    const vorher = await bestand(fitting);
    const ohne = await lager.client.rpc('einkauf_geliefert', { p_ids: [id] });
    expect(ohne.error?.message).toMatch(/Stk/);
    expect(await bestand(fitting)).toBe(vorher);

    const mit = await lager.client.rpc('einkauf_geliefert', { p_ids: [id], p_mengen: { [id]: 30 } });
    expect(mit.error).toBeNull();
    expect(await bestand(fitting)).toBe(vorher + 30);
    // Der Posten bleibt, wie er bestellt war: frei, in Packungen.
    expect(await posten(id)).toMatchObject({ material_id: null, einheit: 'Pkg' });
  });

  it('Gleichbleiben: mit derselben Einheit bucht er wie bisher und bekommt den Artikel', async () => {
    const frei = await lager.client.from('einkauf_posten').insert({
      company_id: A, material_name: 'Pressfitting 15', menge: 4, einheit: 'Stk',
      bestellt_am: new Date().toISOString(),
    }).select('id').single();
    expect(frei.error).toBeNull();
    const vorher = await bestand(fitting);
    // Drei Angaben — so ruft eine noch geladene ältere App.
    const { error } = await lager.client.rpc('einkauf_geliefert', { p_ids: [frei.data!.id], p_ort: null, p_lieferschein: null });
    expect(error).toBeNull();
    expect(await bestand(fitting)).toBe(vorher + 4);
    expect((await posten(frei.data!.id))?.material_id).toBe(fitting);
  });
});

describe('M-10: die Einheit einer frei getippten Anforderung geht beim Teilen mit', () => {
  it('„30 m Kupferrohr“ frei, 10 abgeholt: beide Teile tragen „m“', async () => {
    const id = randomUUID();
    const { error } = await max.client.from('material_orders').insert({
      id, company_id: A, material_name: 'Kupferrohr frei', quantity: 30, einheit: 'm', status: 'Abholbereit',
      transaction_type: 'order', user_id: max.uid, user_name: 'Max', project_number: '2026-612',
    });
    expect(error).toBeNull();
    const ab = await max.client.rpc('anforderung_abschliessen', { p_order: id, p_menge: 10 });
    expect(ab.error).toBeNull();
    const { data } = await admin.from('material_orders').select('quantity, einheit, processed')
      .eq('company_id', A).eq('material_name', 'Kupferrohr frei');
    const zeilen = (data ?? []).map((z) => `${Number(z.quantity)} ${z.einheit ?? '-'}${z.processed ? ' verbucht' : ''}`).sort();
    expect(zeilen).toEqual(['10 m verbucht', '20 m']);
  });

  it('Gleichbleiben: ein Katalogartikel nimmt weiter die Einheit des Artikels', async () => {
    const id = randomUUID();
    const { error } = await max.client.from('material_orders').insert({
      id, company_id: A, material_id: rohr, material_name: 'Kupferrohr 18', quantity: 6, einheit: 'Stk', status: 'Offen',
      transaction_type: 'order', user_id: max.uid, user_name: 'Max', project_number: '2026-612',
    });
    expect(error).toBeNull();
    expect((await admin.from('material_orders').select('einheit').eq('id', id).single()).data?.einheit).toBe('m');
  });
});
