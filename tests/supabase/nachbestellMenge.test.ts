/**
 * „NACHBESTELLEN“ RECHNET WIE DER BESTELLVORSCHLAG (Paket 16): Soll weniger
 * dem, was frei und was unterwegs ist, mit derselben Rundung. Die App rechnet
 * selbst (`nachbestellMenge`), weil sie auch ohne Vorschlag etwas sagen muss —
 * hier stehen beide Zahlen nebeneinander, über die echte Funktion.
 *
 * Gegenprobe: mit Soll − frei ohne Zulauf weicht „teils bestellt“ ab, ohne die
 * Rundung auf ganze Stück „halbe Stück“ (rot).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { nachbestellMenge } from '@/features/orders/lagerartikel';

const A = 'p16-nachbestellen';
let lager: Konto;

interface Fall { name: string; unit: string; stock: number; mindestmenge?: number; sollbestand?: number; verpackungseinheit?: number; offen?: number[]; bestellt?: number[]; geliefert?: number[]; zugesagt?: number }
const FAELLE: Fall[] = [
  { name: 'ganz bestellt', unit: 'Stk', stock: 5, mindestmenge: 10, sollbestand: 20, bestellt: [15] },
  { name: 'teils bestellt', unit: 'Stk', stock: 2, mindestmenge: 10, sollbestand: 20, offen: [3], bestellt: [2] },
  { name: 'geliefert zählt nicht', unit: 'Stk', stock: 2, mindestmenge: 10, geliefert: [8] },
  { name: 'nur Mindestmenge', unit: 'Stk', stock: 4, mindestmenge: 10 },
  { name: 'halbe Stück', unit: 'Stk', stock: 5.5, mindestmenge: 10 },
  { name: 'Meter', unit: 'm', stock: 5.5, mindestmenge: 10 },
  { name: 'Verpackung', unit: 'Stk', stock: 4, mindestmenge: 10, sollbestand: 60, verpackungseinheit: 25, offen: [1] },
  { name: 'kleine Verpackung', unit: 'm', stock: 0, mindestmenge: 0.3, verpackungseinheit: 0.1 },
  { name: 'krumme Verpackung in Stück', unit: 'Stk', stock: 0, mindestmenge: 3, verpackungseinheit: 2.5 },
  { name: 'mehr zugesagt als da', unit: 'Stk', stock: 2, zugesagt: 6 },
  { name: 'mehr zugesagt, teils bestellt', unit: 'Stk', stock: 2, mindestmenge: 5, zugesagt: 6, bestellt: [3] },
  { name: 'unbekannte Einheit', unit: 'Kübel', stock: 1.25, mindestmenge: 4 },
];
const kennung = new Map(FAELLE.map((f) => [f.name, randomUUID()]));

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'p16nachlager');
  const { error } = await admin.from('materials').insert(FAELLE.map((f) => ({
    id: kennung.get(f.name), company_id: A, name: f.name, unit: f.unit, stock: f.stock, lagerartikel: true,
    mindestmenge: f.mindestmenge ?? null, sollbestand: f.sollbestand ?? null, verpackungseinheit: f.verpackungseinheit ?? null,
  })));
  if (error) throw new Error(error.message);
  const am = new Date().toISOString();
  const posten = FAELLE.flatMap((f) => [
    ...(f.offen ?? []).map((menge) => ({ f, menge, rest: {} })),
    ...(f.bestellt ?? []).map((menge) => ({ f, menge, rest: { bestellt_am: am } })),
    ...(f.geliefert ?? []).map((menge) => ({ f, menge, rest: { bestellt_am: am, geliefert_am: am } })),
  ]);
  for (const { f, menge, rest } of posten) {
    const r = await admin.from('einkauf_posten').insert({ company_id: A, material_id: kennung.get(f.name), material_name: f.name, menge, einheit: f.unit, ...rest });
    if (r.error) throw new Error(`${f.name}: ${r.error.message}`);
  }
  for (const f of FAELLE.filter((x) => x.zugesagt)) {
    const r = await admin.from('material_orders').insert({
      id: randomUUID(), company_id: A, material_id: kennung.get(f.name), material_name: f.name, quantity: f.zugesagt, status: 'Abholbereit',
      transaction_type: 'order', user_id: lager.uid, user_name: 'Lager', beschaffung: 'lager',
    });
    if (r.error) throw new Error(`${f.name}: ${r.error.message}`);
  }
}, 120_000);

describe('Nachbestellen und Bestellvorschlag nennen dieselbe Menge', () => {
  it('für jeden Fall, Zahl gegen Zahl', async () => {
    const { data, error } = await lager.client.rpc('bestellvorschlaege');
    expect(error).toBeNull();
    const zeilen = new Map((data as Array<Record<string, unknown>>).map((z) => [z.material, z]));
    const { data: frei, error: f2 } = await lager.client.rpc('lager_frei', { p_ids: [...kennung.values()] });
    expect(f2).toBeNull();
    // `lager_frei` ist die Zahl, die das Lager zeigt und mitgibt.
    const freiJe = new Map((frei as Array<{ material_id: string; frei: number }>).map((z) => [z.material_id, Number(z.frei)]));
    const vergleich = FAELLE.map((f) => {
      const id = kennung.get(f.name)!;
      const zulauf = [...(f.offen ?? []), ...(f.bestellt ?? [])].reduce((s, x) => s + x, 0);
      const z = zeilen.get(id);
      return { fall: f.name, datenbank: z ? Number(z.menge) : null, app: nachbestellMenge(freiJe.get(id) ?? NaN, zulauf, f) };
    });
    expect(vergleich.map((v) => ({ fall: v.fall, menge: v.app }))).toEqual(vergleich.map((v) => ({ fall: v.fall, menge: v.datenbank })));
    // Misst die Prüfung etwas? Alle bis auf den ganz bestellten haben einen Vorschlag.
    expect(vergleich.filter((v) => v.datenbank === null).map((v) => v.fall)).toEqual(['ganz bestellt']);
  });
});
