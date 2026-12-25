/**
 * M-7 (Durchsicht 23.11.2026, Paket 25): MEHRERE PERSONEN JE FAHRZEUG
 * (`20261230030000_fahrzeug_weitere_fahrer.sql`) — echte Datenbank.
 *
 *  - Ein weiterer Fahrer liest, lagert zurück, bringt zurück, hakt ab und
 *    bucht den Verbrauch am Schein wie der Standardfahrer; ein Dritter nicht.
 *  - Gepflegt wird die Liste nur über `fahrzeug_speichern`; ohne den Schlüssel
 *    (ältere App) bleibt sie stehen.
 *  - Gleich bleibt: der Standardfahrer, das Poolfahrzeug, die Pflegerechte.
 *
 * GEGENPROBE: vor der Migration sind die Fälle mit Lena rot (abgewiesen, keine
 * Tabelle); „Standardfahrer und Poolfahrzeug“ ist vorher wie nachher grün.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { fahrzeugSpeichern, listFahrzeuge } from '@/lib/db/pg/lagerorte';
import { scheinVerbrauchBuchen, scheinVerbrauchVorschlag } from '@/lib/db/pg/workSheets';

const A = 'fahrer-a';
const B = 'fahrer-b';
const heute = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date());
let lager: Konto;
let chef: Konto;
/** Standardfahrer. */
let max: Konto;
/** Fährt mit. */
let lena: Konto;
/** Fährt es nicht. */
let tom: Konto;
let fremd: Konto;
let fz = '';
let bus = '';
let pool = '';
let artikel = '';

async function ortVon(id: string): Promise<string> {
  return String((await admin.from('lagerorte').select('id').eq('fahrzeug_id', id).single()).data!.id);
}
const fahrer = async (id: string) =>
  ((await admin.from('fahrzeug_fahrer').select('user_id').eq('fahrzeug_id', id)).data ?? []).map((z) => String(z.user_id)).sort();
const imBus = async () => Number((await admin.from('lagerbestaende').select('menge').eq('lagerort_id', bus).eq('material_id', artikel).single()).data?.menge);
const zuruecklagern = (k: Konto, erwartet: number) => k.client.rpc('umlagern', { p_befehl: {
  vorgang: randomUUID(), aktion: 'umlagerung', ziel: { artikel, von: bus, nach: null },
  erwartet: { bestand_von: erwartet }, menge: 1, einheit: 'Stk',
} });
const retoure = (k: Konto) => k.client.rpc('retoure_anlegen', { p_beleg: {
  id: randomUUID(), company_id: A, material_id: artikel, material_name: 'Fitting', quantity: 1,
  condition: 'neu', user_id: k.uid, user_name: 'X', project_number: '', lagerort_id: bus,
} });
async function ruestliste(nr: string, ...uids: string[]): Promise<void> {
  const { error } = await chef.client.rpc('ruestliste_speichern', {
    p_datum: heute, p_baustelle: nr, p_uids: uids, p_von: 'Chef',
    p_positionen: [{ id: 'p1', position: 0, material_id: artikel, name: 'Fitting', menge: 1, einheit: 'Stk' }],
  });
  if (error) throw new Error(error.message);
}
const abhaken = (k: Konto, nr: string, ort: string) => k.client.rpc('laden_umschalten', {
  p_datum: heute, p_baustelle: nr, p_position: 'p1', p_an: true, p_von: 'X', p_ort: ort,
});

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  lager = await konto(A, 'Verwaltung', 'fflager');
  chef = await konto(A, 'Geschäftsführung', 'ffchef');
  max = await konto(A, 'Mitarbeiter', 'ffmax');
  lena = await konto(A, 'Mitarbeiter', 'fflena');
  tom = await konto(A, 'Mitarbeiter', 'fftom');
  fremd = await konto(B, 'Verwaltung', 'fffremd');
  await admin.from('companies').update({ lager_rueckgabe_fahrer: true }).eq('id', A);
  const m = await admin.from('materials').insert({ company_id: A, name: 'Fitting', unit: 'Stk', stock: 10, lagerartikel: true }).select('id').single();
  artikel = m.data!.id;
  clientEinreichen(lager.client);
  fz = await fahrzeugSpeichern({ kennzeichen: 'W-1FF', standardfahrerUid: max.uid, weitereFahrer: [lena.uid], aktiv: true });
  bus = await ortVon(fz);
  pool = await ortVon(await fahrzeugSpeichern({ kennzeichen: 'W-2FF', aktiv: true }));
  const b = await admin.from('lagerbestaende').insert([
    { company_id: A, lagerort_id: bus, material_id: artikel, menge: 20 },
    { company_id: A, lagerort_id: pool, material_id: artikel, menge: 5 },
  ]);
  if (b.error) throw new Error(b.error.message);
}, 120_000);
afterAll(() => clientEinreichen(null));

describe('M-7: weitere Fahrer', () => {
  it('stehen am Fahrzeug — für jeden im Betrieb zu lesen, für einen fremden Betrieb nicht', async () => {
    clientEinreichen(tom.client);
    expect((await listFahrzeuge(A)).map((f) => [f.kennzeichen, f.standardfahrerUid ?? null, f.weitereFahrer]))
      .toEqual([['W-1FF', max.uid, [lena.uid]], ['W-2FF', null, []]]);
    expect((await fremd.client.from('fahrzeug_fahrer').select('id')).data).toEqual([]);
  });

  it('ein weiterer Fahrer lagert zurück und bringt dorthin zurück — ein Dritter nicht', async () => {
    expect((await zuruecklagern(lena, 20)).data?.ergebnis).toBe('ausgefuehrt');
    expect((await zuruecklagern(tom, 19)).error?.code).toBe('42501');
    expect((await retoure(lena)).error).toBeNull();
    expect((await retoure(tom)).error?.code).toBe('42501');
    expect(await imBus()).toBe(20);
  });

  it('hakt aus dem Fahrzeug ab — auch ein Dritter, wenn der weitere Fahrer eingeteilt ist', async () => {
    await ruestliste('PR-FF1', lena.uid);
    expect((await abhaken(lena, 'PR-FF1', bus)).error).toBeNull();
    await ruestliste('PR-FF2', lena.uid, tom.uid);
    expect((await abhaken(tom, 'PR-FF2', bus)).error).toBeNull();
    await ruestliste('PR-FF3', tom.uid);
    expect((await abhaken(tom, 'PR-FF3', bus)).error?.code).toBe('42501');
    expect(await imBus()).toBe(18);
  });

  it('bucht am eigenen Schein aus dem Fahrzeug; einem Dritten steht es nicht zur Wahl', async () => {
    const schein = async (k: Konto) => {
      const id = randomUUID();
      const s = await admin.from('work_sheets').insert({
        id, company_id: A, project_number: `PR-${id.slice(0, 6)}`, customer_name: 'Huber', datum: '2026-11-20', status: 'Entwurf',
        abrechnung: 'Regie', erstellt_von_uid: k.uid, erstellt_von_name: 'X',
      });
      if (s.error) throw new Error(s.error.message);
      await admin.from('work_sheet_material').insert({ company_id: A, work_sheet_id: id, position: 0, name: 'Fitting', menge: 2, einheit: 'Stk', material_id: artikel });
      await admin.from('work_sheets').update({ status: 'Unterschrieben' }).eq('id', id);
      return id;
    };
    const vonLena = await schein(lena);
    clientEinreichen(lena.client);
    expect((await scheinVerbrauchVorschlag(vonLena))?.orte.map((o) => o.id)).toEqual([bus]);
    expect(await scheinVerbrauchBuchen(vonLena, [{ materialId: artikel, menge: 2, ortId: bus }])).toBe(true);
    expect(await imBus()).toBe(16);
    const vonTom = await schein(tom);
    clientEinreichen(tom.client);
    expect((await scheinVerbrauchVorschlag(vonTom))?.orte).toEqual([]);
    await expect(scheinVerbrauchBuchen(vonTom, [{ materialId: artikel, menge: 1, ortId: bus }])).rejects.toThrow(/Fahrzeug/);
  });

  it('Datenauskunft: unter eigenem Namen, nicht als Standardfahrer', async () => {
    const daten = async (uid: string) => ((await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: uid })).data as {
      daten: Record<string, { kennzeichen: string }[]>;
    }).daten;
    const l = await daten(lena.uid);
    expect([l.fahrzeuge_als_standardfahrer, l.fahrzeuge_als_weiterer_fahrer.map((f) => f.kennzeichen)]).toEqual([[], ['W-1FF']]);
    expect((await daten(max.uid)).fahrzeuge_als_weiterer_fahrer).toEqual([]);
  });

  it('Gleichbleiben: Standardfahrer und Poolfahrzeug wie bisher', async () => {
    expect((await zuruecklagern(max, await imBus())).data?.ergebnis).toBe('ausgefuehrt');
    expect((await abhaken(tom, 'PR-FF3', pool)).error).toBeNull();
    expect((await retoure(max)).error).toBeNull();
  });

  it('gepflegt wird sie nur vom Lager über das Fahrzeug; ohne den Schlüssel bleibt sie stehen', async () => {
    const speichern = (k: Konto, rest: Record<string, unknown>) => k.client.rpc('fahrzeug_speichern', {
      p_fahrzeug: { id: fz, kennzeichen: 'W-1FF', standardfahrer_uid: max.uid, aktiv: true, ...rest },
    });
    expect((await speichern(max, { weitere_fahrer: [] })).error?.code).toBe('42501');
    for (const k of [max, lager, chef]) {
      expect((await k.client.from('fahrzeug_fahrer').insert({ company_id: A, fahrzeug_id: fz, user_id: tom.uid })).error?.code).toBe('42501');
    }
    // Eine ältere App kennt den Schlüssel nicht.
    expect((await speichern(lager, {})).error).toBeNull();
    expect(await fahrer(fz)).toEqual([lena.uid]);
    expect((await speichern(lager, { weitere_fahrer: [fremd.uid] })).error?.code).toBe('23503');
    expect((await speichern(lager, { weitere_fahrer: 'alle' })).error?.code).toBe('22023');
    expect(await fahrer(fz)).toEqual([lena.uid]);
    // Wer Standardfahrer ist oder wird, steht nicht noch einmal da.
    expect((await speichern(lager, { weitere_fahrer: [max.uid, lena.uid, tom.uid, tom.uid] })).error).toBeNull();
    expect(await fahrer(fz)).toEqual([lena.uid, tom.uid].sort());
    expect((await speichern(lager, { standardfahrer_uid: lena.uid })).error).toBeNull();
    expect(await fahrer(fz)).toEqual([tom.uid]);
    expect((await speichern(lager, { weitere_fahrer: [] })).error).toBeNull();
    expect(await fahrer(fz)).toEqual([]);
  });
});
