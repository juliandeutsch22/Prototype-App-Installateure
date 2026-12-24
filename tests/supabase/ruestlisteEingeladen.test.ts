/**
 * EINGELADENES BLEIBT AN DER RÜSTLISTE (Prüfung 24.12.2026, Material, Fund 3) —
 * `supabase/migrations/20261224015000_ruestliste_eingeladen_bleibt.sql`.
 *
 * GEGENPROBE (gesehen, ohne die Migration): 10 m Rohr abgehakt, Bestand 90.
 * Danach nahm die Leitung die Zeile heraus, änderte die Menge oder löste die
 * Liste auf — alles ging durch, der Bestand blieb 90, der Rechnungsvorschlag
 * war leer (oder nannte die neue Menge). Was gleich bleiben muss, prüfen die
 * Fälle „bleibt gleich“.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'ruest-eingeladen';
const heute = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date());
let chefin: Konto;
let monteur: Konto;
let bau = '';
let rohr = '';
let ventil = '';
let nr = 0;

async function artikel(name: string, stock: number): Promise<string> {
  const { data, error } = await admin.from('materials')
    .insert({ company_id: BETRIEB, name, unit: 'Stk', stock, lagerartikel: true }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id as string;
}
const bestand = async (id: string) =>
  Number((await admin.from('materials').select('stock').eq('id', id).single()).data!.stock);

type Zeile = { id: string; material_id: string | null; name: string; menge: number; einheit: string | null; anfordern?: unknown };
const zeile = (id: string, material: string | null, name: string, menge: number): Zeile =>
  ({ id, material_id: material, name, menge, einheit: 'Stk' });

const speichern = (zeilen: Zeile[]) => chefin.client.rpc('ruestliste_speichern', {
  p_datum: heute, p_baustelle: bau, p_positionen: zeilen.map((z, i) => ({ ...z, position: i })),
  p_uids: [monteur.uid], p_von: 'Chefin',
});
const einladen = (position: string, an = true) => monteur.client.rpc('laden_umschalten', {
  p_datum: heute, p_baustelle: bau, p_position: position, p_an: an, p_von: 'Max',
});
async function vorschlag() {
  const { data, error } = await chefin.client.rpc('ausgegebenes_material', { p_baustelle: bau });
  if (error) throw new Error(error.message);
  return (data as { name: string; menge: number }[]).map((z) => [z.name, Number(z.menge)]).sort();
}
async function gespeichert() {
  const { data } = await admin.from('einsatz_material')
    .select('uids, geladen, einsatz_material_positionen(id, menge, position)').eq('company_id', BETRIEB).eq('project_number', bau);
  return (data ?? []).map((k) => ({
    uids: k.uids as string[],
    geladen: Object.keys(k.geladen as object),
    zeilen: (k.einsatz_material_positionen as { id: string; menge: number; position: number }[])
      .sort((a, b) => a.position - b.position).map((p) => [p.id, Number(p.menge)]),
  }));
}
async function einsatz(): Promise<string> {
  const { data, error } = await admin.from('assignments').insert({
    company_id: BETRIEB, date: heute, project_number: bau, user_id: monteur.uid, user_name: 'Max', created_by: chefin.uid,
  }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id as string;
}
const entfernen = (id: string, wahl: string) => chefin.client.rpc('einsatz_entfernen', { p_id: id, p_ruestliste: wahl });

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'reichef');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'reimax');
}, 60_000);

beforeEach(async () => {
  nr += 1;
  bau = `REI-${Date.now().toString(36)}-${nr}`;
  rohr = await artikel(`Rohr ${nr}`, 100);
  ventil = await artikel(`Ventil ${nr}`, 100);
  const { error } = await speichern([zeile('p-rohr', rohr, `Rohr ${nr}`, 10), zeile('p-ventil', ventil, `Ventil ${nr}`, 2)]);
  if (error) throw new Error(error.message);
});

describe('eine eingeladene Position ändern', () => {
  beforeEach(async () => {
    expect((await einladen('p-rohr')).error).toBeNull();
    expect(await bestand(rohr)).toBe(90);
  });

  it.each([
    ['herausnehmen', () => [zeile('p-ventil', ventil, `Ventil ${nr}`, 2)]],
    ['die Menge ändern', () => [zeile('p-rohr', rohr, `Rohr ${nr}`, 4), zeile('p-ventil', ventil, `Ventil ${nr}`, 2)]],
    ['die ganze Liste leeren', () => []],
  ])('%s wird abgewiesen — nichts ist geschrieben, der Rechnungsvorschlag bleibt', async (_was, zeilen) => {
    const { error } = await speichern(zeilen());
    expect(error?.message).toMatch(/„Rohr \d+“ ist schon eingeladen/);
    expect(await gespeichert()).toEqual([
      { uids: [monteur.uid], geladen: ['p-rohr'], zeilen: [['p-rohr', 10], ['p-ventil', 2]] },
    ]);
    expect(await bestand(rohr)).toBe(90);
    expect(await vorschlag()).toEqual([[`Rohr ${nr}`, 10]]);
  });

  it('bleibt gleich: alles andere an der Liste lässt sich ändern — auch mehr davon als eigene Zeile', async () => {
    const { error } = await speichern([
      zeile('p-mehr', rohr, `Rohr ${nr}`, 3), zeile('p-rohr', rohr, `Rohr ${nr}`, 10),
    ]);
    expect(error).toBeNull();
    expect(await gespeichert()).toEqual([
      { uids: [monteur.uid], geladen: ['p-rohr'], zeilen: [['p-mehr', 3], ['p-rohr', 10]] },
    ]);
  });

  it('bleibt gleich: nach dem Zurücknehmen lässt sich die Zeile wieder herausnehmen, der Bestand ist ganz', async () => {
    expect((await einladen('p-rohr', false)).error).toBeNull();
    expect((await speichern([zeile('p-ventil', ventil, `Ventil ${nr}`, 2)])).error).toBeNull();
    expect((await gespeichert())[0].zeilen).toEqual([['p-ventil', 2]]);
    expect(await bestand(rohr)).toBe(100);
    expect(await vorschlag()).toEqual([]);
  });
});

it('ein Haken an einer herausgenommenen Zeile wird abgewiesen — kommt sie zurück, ist sie nicht eingeladen', async () => {
  const ohne = [zeile('p-ventil', ventil, `Ventil ${nr}`, 2)];
  await speichern(ohne);
  const { error } = await einladen('p-rohr');
  expect(error?.message).toContain('steht nicht mehr auf der Rüstliste');
  await speichern([zeile('p-rohr', rohr, `Rohr ${nr}`, 10), ...ohne]);
  expect((await gespeichert())[0].geladen).toEqual([]);
  expect(await bestand(rohr)).toBe(100);
  // Bleibt gleich: jetzt lässt sie sich einladen und bucht.
  expect((await einladen('p-rohr')).error).toBeNull();
  expect(await bestand(rohr)).toBe(90);
});

it('Haken und Änderung gleichzeitig: entweder bleibt die Zeile oder es ist nichts gebucht', async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.all([
      einladen('p-rohr'),
      speichern([zeile('p-ventil', ventil, `Ventil ${nr}`, 2)]),
    ]);
    const [l] = await gespeichert();
    const da = l.zeilen.some(([id]) => id === 'p-rohr');
    expect([da, await bestand(rohr), await vorschlag()]).toEqual(da ? [true, 90, [[`Rohr ${nr}`, 10]]] : [false, 100, []]);
    if (da) await einladen('p-rohr', false);
    await speichern([zeile('p-rohr', rohr, `Rohr ${nr}`, 10), zeile('p-ventil', ventil, `Ventil ${nr}`, 2)]);
  }
}, 60_000);

describe('auflösen, wenn schon etwas eingeladen ist', () => {
  it('die Frage nennt es; Auflösen nimmt nur den Rest weg, das Eingeladene bleibt verrechenbar', async () => {
    const id = await einsatz();
    expect((await einladen('p-rohr')).error).toBeNull();

    const frage = await entfernen(id, 'fragen');
    expect(frage.error?.code).toBe('SL428');
    expect(JSON.parse(frage.error?.details ?? '{}')).toEqual({ positionen: 2, anforderungen: 0, in_arbeit: 0, eingeladen: 1 });

    const { data, error } = await entfernen(id, 'aufloesen');
    expect(error).toBeNull();
    expect(data).toEqual({ ruestliste: 'aufgeloest', anforderungen: 0, in_arbeit: 0, eingeladen: 1 });
    expect(await gespeichert()).toEqual([{ uids: [], geladen: ['p-rohr'], zeilen: [['p-rohr', 10]] }]);
    expect(await bestand(rohr)).toBe(90);
    expect(await vorschlag()).toEqual([[`Rohr ${nr}`, 10]]);
    // Die Reservierung des Restes ist frei.
    const { data: frei } = await chefin.client.rpc('lager_frei', { p_ids: [ventil] });
    expect(Number((frei as { frei: number }[])[0].frei)).toBe(100);
  });

  it('hängt am Eingeladenen eine offene Anforderung, bleibt sie — sonst zählte die Position wieder ganz', async () => {
    const id = await einsatz();
    const fuer = { user_id: monteur.uid, user_name: 'Max', note: '' };
    expect((await speichern([
      { ...zeile('p-rohr', rohr, `Rohr ${nr}`, 10), anfordern: { menge: 3, ...fuer } },
      { ...zeile('p-ventil', ventil, `Ventil ${nr}`, 2), anfordern: { menge: 1, ...fuer } },
    ])).error).toBeNull();
    expect((await einladen('p-rohr')).error).toBeNull();
    const { data, error } = await entfernen(id, 'aufloesen');
    expect(error).toBeNull();
    expect(data).toEqual({ ruestliste: 'aufgeloest', anforderungen: 1, in_arbeit: 0, eingeladen: 1 });
    const { data: uebrig } = await admin.from('material_orders').select('ruest_position').eq('company_id', BETRIEB).eq('project_number', bau);
    expect(uebrig).toEqual([{ ruest_position: 'p-rohr' }]);
    expect(await vorschlag()).toEqual([[`Rohr ${nr}`, 7]]);
  });

  it('bleibt gleich: ist nichts eingeladen, verschwindet die ganze Liste', async () => {
    const id = await einsatz();
    const { data } = await entfernen(id, 'aufloesen');
    expect(data).toEqual({ ruestliste: 'aufgeloest', anforderungen: 0, in_arbeit: 0 });
    expect(await gespeichert()).toEqual([]);
  });

  it('bleibt gleich: behalten geht auch mit Eingeladenem', async () => {
    const id = await einsatz();
    await einladen('p-rohr');
    const { data } = await entfernen(id, 'behalten');
    expect(data).toEqual({ ruestliste: 'behalten', in_arbeit: 0 });
    expect((await gespeichert())[0].zeilen).toHaveLength(2);
  });
});
