/**
 * E-B16 (Durchsicht 23.11.2026, Paket 25): FAHRZEUG AUFFÜLLEN
 * (`20261230050000_fahrzeug_bestueckung.sql`) — echte Datenbank.
 *
 * GEGENPROBE: vor der Migration sind alle Fälle rot (keine Tabelle, keine
 * Funktion). Der Sollbestand am Artikel bleibt außen vor: eigener Fall.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { bestueckungLage, bestueckungSetzen, bestueckungUebernehmen, fahrzeugSpeichern, umlagern } from '@/lib/db/pg/lagerorte';

const A = 'auffuellen-a';
const B = 'auffuellen-b';
let lager: Konto;
let max: Konto;
let fremd: Konto;
let bus = '';
let zweiter = '';
let rohr = '';
let bogen = '';
let fremdArtikel = '';
const als = (k: Konto) => clientEinreichen(k.client);
const ortVon = async (id: string) => String((await admin.from('lagerorte').select('id').eq('fahrzeug_id', id).single()).data!.id);

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  lager = await konto(A, 'Verwaltung', 'aflager');
  max = await konto(A, 'Mitarbeiter', 'afmax');
  fremd = await konto(B, 'Verwaltung', 'affremd');
  const m = await admin.from('materials').insert([
    { company_id: A, name: 'Bogen', unit: 'Stk', stock: 5, lagerartikel: true, sollbestand: 50, mindestmenge: 1 },
    { company_id: A, name: 'Rohr', unit: 'm', stock: 20, lagerartikel: true, sollbestand: null, mindestmenge: null },
    { company_id: B, name: 'Fremd', unit: 'Stk', stock: 1, lagerartikel: true, sollbestand: null, mindestmenge: null },
  ]).select('id, name');
  if (m.error) throw new Error(m.error.message);
  const von = (n: string) => m.data.find((x) => x.name === n)!.id as string;
  [bogen, rohr, fremdArtikel] = [von('Bogen'), von('Rohr'), von('Fremd')];
  als(lager);
  bus = await ortVon(await fahrzeugSpeichern({ kennzeichen: 'W-1AF', standardfahrerUid: max.uid, aktiv: true }));
  zweiter = await ortVon(await fahrzeugSpeichern({ kennzeichen: 'W-2AF', aktiv: true }));
  const b = await admin.from('lagerbestaende').insert({ company_id: A, lagerort_id: bus, material_id: rohr, menge: 4.5 });
  if (b.error) throw new Error(b.error.message);
  // Von den 5 Bogen sind 3 einer Anforderung zugesagt.
  const o = await admin.from('material_orders').insert({
    id: randomUUID(), company_id: A, material_id: bogen, material_name: 'Bogen', quantity: 3, status: 'Abholbereit',
    transaction_type: 'order', user_id: max.uid, user_name: 'Max', project_number: 'PR-1',
  });
  if (o.error) throw new Error(o.error.message);
}, 120_000);
afterAll(() => clientEinreichen(null));

describe('E-B16: Fahrzeug auffüllen', () => {
  it('übernimmt, was gerade im Fahrzeug liegt, und ergänzt einzeln', async () => {
    als(lager);
    expect(await bestueckungLage(bus)).toEqual([]);
    expect(await bestueckungUebernehmen(bus, bus)).toBe(1);
    await bestueckungSetzen(bus, bogen, 8);
    await bestueckungSetzen(bus, rohr, 10);
    // Ein zweites Übernehmen ändert Festgelegtes nicht.
    expect(await bestueckungUebernehmen(bus, bus)).toBe(0);
    expect((await bestueckungLage(bus)).map((z) => [z.name, z.einheit, z.soll, z.ist, z.bestand, z.frei]))
      .toEqual([['Bogen', 'Stk', 8, 0, 5, 2], ['Rohr', 'm', 10, 4.5, 20, 20]]);
  });

  it('aufgefüllt wird mit der Umlagerung: danach fehlt der Artikel nicht mehr, Zugesagtes fragt nach', async () => {
    als(lager);
    const [b, r] = await bestueckungLage(bus);
    const auftrag = (z: typeof r, menge: number) => ({
      artikelId: z.materialId, vonId: null, nachId: bus, menge, einheit: z.einheit, erwartetVon: z.bestand,
    });
    expect((await umlagern(auftrag(r, r.soll - r.ist))).art).toBe('ausgefuehrt');
    expect((await umlagern(auftrag(b, 5))).art).toBe('reserviert');
    expect((await umlagern(auftrag(b, b.frei))).art).toBe('ausgefuehrt');
    expect((await bestueckungLage(bus)).map((z) => [z.name, z.ist, z.bestand, z.frei]))
      .toEqual([['Bogen', 2, 3, 0], ['Rohr', 10, 14.5, 14.5]]);
  });

  it('ein zweites Fahrzeug übernimmt die Bestückung des ersten', async () => {
    als(lager);
    expect(await bestueckungUebernehmen(zweiter, bus)).toBe(2);
    expect((await bestueckungLage(zweiter)).map((z) => [z.name, z.soll, z.ist])).toEqual([['Bogen', 8, 0], ['Rohr', 10, 0]]);
    await bestueckungSetzen(zweiter, rohr, null);
    expect((await bestueckungLage(zweiter)).map((z) => z.name)).toEqual(['Bogen']);
  });

  it('festlegen nur Verwaltung und Leitung, nur am Fahrzeug, nur eigene Artikel, in der Einheit des Artikels', async () => {
    als(lager);
    await expect(bestueckungSetzen(bus, bogen, 1.5)).rejects.toThrow(/ganz/i);
    await expect(bestueckungSetzen(bus, bogen, -1)).rejects.toThrow();
    await expect(bestueckungSetzen(bus, fremdArtikel, 1)).rejects.toThrow(/gibt es nicht/);
    const { data: haupt } = await admin.from('lagerorte').insert({ company_id: A, art: 'haupt', bezeichnung: 'Lager' }).select('id').single();
    await expect(bestueckungSetzen(String(haupt!.id), bogen, 1)).rejects.toThrow(/nur ein Fahrzeug/);
    // Der Fahrer liest, was fehlt, und legt nichts fest — auch nicht an den Funktionen vorbei.
    als(max);
    expect(await bestueckungLage(bus)).toHaveLength(2);
    await expect(bestueckungSetzen(bus, bogen, 1)).rejects.toThrow(/Verwaltung oder die Leitung/);
    await expect(bestueckungUebernehmen(bus, zweiter)).rejects.toThrow(/Verwaltung oder die Leitung/);
    expect((await lager.client.from('fahrzeug_bestueckung').update({ soll: 1 }).eq('company_id', A)).error?.code).toBe('42501');
    als(fremd);
    expect(await bestueckungLage(bus)).toEqual([]);
    await expect(bestueckungSetzen(bus, bogen, 1)).rejects.toThrow(/gibt es in diesem Betrieb nicht/);
    expect((await fremd.client.from('fahrzeug_bestueckung').select('id')).data).toEqual([]);
  });

  it('Gleichbleiben: der Sollbestand am Artikel und die Bestellvorschläge kennen die Bestückung nicht', async () => {
    const { data } = await admin.from('materials').select('sollbestand, mindestmenge').eq('id', bogen).single();
    expect(data).toEqual({ sollbestand: 50, mindestmenge: 1 });
  });
});
