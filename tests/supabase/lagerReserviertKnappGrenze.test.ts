/**
 * M-13 und M-15 (Durchsicht 23.11.2026, Paket 6).
 *
 * M-13: Die Kennzahl „Reserviert“ zählte Meter, Stück und Kilo zu einer
 * Zahl zusammen (4 Stk + 12,5 m + 0,5 kg = „17“). `lager_liste` gibt jetzt
 * zusätzlich die Zahl der Artikel mit Reserviertem (`reserviert_artikel`)
 * und kennt den Filter „reserviert“. Die Summe bleibt in der Antwort — eine
 * noch geladene ältere App liest sie.
 * M-15: „Knapp“ ohne Mindestmenge hieß in jedem Betrieb „höchstens 5 frei“.
 * Jetzt eine Einstellung je Betrieb (`companies.lager_knapp_grenze`,
 * Vorgabe 5) mit dem eigenen Wert „aus“ (leer): dann ist ohne Mindestmenge
 * nichts knapp — 0 hieße dagegen „knapp, sobald nichts mehr frei ist“.
 *
 * Gegenprobe: ohne 20261130070000 (Textersatz an `lager_liste`) fehlt
 * `reserviert_artikel`, und der Filter „reserviert“ wird abgewiesen (22023);
 * ohne 20261130060600 gibt es die Spalte der Einstellung nicht.
 *
 * Gleich bleibt: „Im Lager“, „Knapp“, „fehlt“ und die Summe „reserviert“;
 * mit der Vorgabe 5 jede heutige Zahl; die Einstellung schreibt nur die
 * Spitze.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { lagerListe, lagerKnapp } from '@/lib/db/pg/materials';

const A = 'p6-reserviert';
let chef: Konto;
let lager: Konto;
let monteur: Konto;

function artikel(name: string, p: Record<string, unknown> = {}) {
  return {
    id: randomUUID(), company_id: A, name, unit: 'Stk', stock: 10, category: null, article_number: null,
    lagerartikel: true, mindestmenge: null, ausgelaufen: false, ausgelaufen_von_hand: false, warengruppe: null, ...p,
  };
}

beforeAll(async () => {
  await betriebAnlegen(A);
  chef = await konto(A, 'Geschäftsführung', 'p6rschef');
  lager = await konto(A, 'Verwaltung', 'p6rslager');
  monteur = await konto(A, 'Mitarbeiter', 'p6rsmont');
  const fitting = artikel('Fitting', { stock: 10 });
  const rohr = artikel('Rohr', { unit: 'm', stock: 50 });
  const kitt = artikel('Kitt', { unit: 'kg', stock: 3 });
  const leer = artikel('Ohne Mindestmenge leer', { stock: 0 });
  const drei = artikel('Ohne Mindestmenge drei', { stock: 3 });
  const mit = artikel('Mit Mindestmenge', { stock: 8, mindestmenge: 10 });
  const { error } = await admin.from('materials').insert([fitting, rohr, kitt, leer, drei, mit]);
  if (error) throw new Error(error.message);
  const zusage = (m: { id: string; name: string }, menge: number) => ({
    id: randomUUID(), company_id: A, material_id: m.id, material_name: m.name, quantity: menge,
    status: 'Abholbereit', transaction_type: 'order', user_id: monteur.uid, beschaffung: 'lager',
  });
  const o = await admin.from('material_orders').insert([zusage(fitting, 4), zusage(rohr, 12.5), zusage(kitt, 0.5)]);
  if (o.error) throw new Error(o.error.message);
  clientEinreichen(lager.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('M-13: „Reserviert“ zählt Artikel', () => {
  it('drei Artikel mit Reserviertem — die Summe bleibt für ältere Apps in der Antwort', async () => {
    const { data, error } = await lager.client.rpc('lager_liste', { p_anzahl: 0, p_grenze: 5 });
    expect(error).toBeNull();
    const d = data as Record<string, unknown>;
    expect(d.reserviert_artikel).toBe(3);
    expect(Number(d.reserviert)).toBe(17);
  });

  it('der Filter „reserviert“ zeigt genau diese Artikel', async () => {
    const l = await lagerListe({ filter: 'reserviert', reihenfolge: 'name', anzahl: 20, grenze: 5 });
    expect(l.zeilen.map((z) => z.name)).toEqual(['Fitting', 'Kitt', 'Rohr']);
    expect(l.treffer).toBe(3);
    expect(l.reserviertArtikel).toBe(3);
  });

  it('Gleichbleiben: „Im Lager“, „Knapp“, „fehlt“ wie bisher', async () => {
    const l = await lagerListe({ anzahl: 0, grenze: 5 });
    // Knapp mit Vorgabe 5: Kitt (2,5 frei), „leer“ (0), „drei“ (3), Mindestmenge (8 < 10).
    expect({ imLager: l.imLager, knapp: l.knapp, fehlt: l.fehlt }).toEqual({ imLager: 6, knapp: 4, fehlt: 0 });
  });

  it('ein unbekannter Filter wird weiter abgewiesen', async () => {
    const { error } = await lager.client.rpc('lager_liste', { p_filter: 'irgendwas', p_anzahl: 0 });
    expect(error?.code).toBe('22023');
  });
});

describe('M-15: „Knapp ohne Mindestmenge“ je Betrieb', () => {
  it('die Spitze stellt sie ein — Vorgabe 5, „aus“ ist leer, nicht 0; negativ wird abgewiesen', async () => {
    const vorher = await admin.from('companies').select('lager_knapp_grenze').eq('id', A).single();
    expect(vorher.error).toBeNull();
    expect(Number(vorher.data?.lager_knapp_grenze)).toBe(5);
    const aus = await chef.client.from('companies').update({ lager_knapp_grenze: null }).eq('id', A).select('lager_knapp_grenze');
    expect(aus.error).toBeNull();
    expect(aus.data?.[0]?.lager_knapp_grenze).toBeNull();
    const negativ = await chef.client.from('companies').update({ lager_knapp_grenze: -1 }).eq('id', A);
    expect(negativ.error?.code).toBe('23514');
    const zwei = await chef.client.from('companies').update({ lager_knapp_grenze: 2 }).eq('id', A).select('lager_knapp_grenze');
    expect(Number(zwei.data?.[0]?.lager_knapp_grenze)).toBe(2);
  });

  it('die Verwaltung ändert sie nicht', async () => {
    const { data } = await lager.client.from('companies').update({ lager_knapp_grenze: 9 }).eq('id', A).select('id');
    expect(data ?? []).toEqual([]);
  });

  it('mit anderer Grenze andere Zahlen — „aus“ lässt nur die Mindestmenge warnen', async () => {
    const knapp = async (grenze: number | null) => (await lagerListe({ filter: 'knapp', reihenfolge: 'name', anzahl: 20, grenze })).zeilen.map((z) => z.name);
    expect(await knapp(5)).toEqual(['Kitt', 'Mit Mindestmenge', 'Ohne Mindestmenge drei', 'Ohne Mindestmenge leer']);
    expect(await knapp(2)).toEqual(['Mit Mindestmenge', 'Ohne Mindestmenge leer']);
    expect(await knapp(0)).toEqual(['Mit Mindestmenge', 'Ohne Mindestmenge leer']);
    expect(await knapp(null)).toEqual(['Mit Mindestmenge']);
    expect((await lagerListe({ anzahl: 0, grenze: null })).knapp).toBe(1);
    expect((await lagerKnapp(null)).map((z) => z.name)).toEqual(['Mit Mindestmenge']);
    expect((await lagerKnapp(5)).map((z) => z.name)).toEqual(['Kitt', 'Mit Mindestmenge', 'Ohne Mindestmenge drei', 'Ohne Mindestmenge leer']);
  });
});
