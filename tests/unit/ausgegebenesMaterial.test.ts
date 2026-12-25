import { describe, it, expect } from 'vitest';
import { alsPosition, ausgabenVerknuepfung, materialAbgleich, type Ausgabe } from '@/features/invoices/ausgegebenesMaterial';
import type { Material } from '@/types';

/**
 * Ausgegebenes Material ohne Schein (23.10.2026): ausgegeben minus zurück
 * minus auf den Scheinen dieser Rechnung — je Artikel, angeglichen am Namen.
 */
const aus = (name: string, menge: number, teil: Partial<Ausgabe> = {}): Ausgabe => ({
  art: menge < 0 ? 'retoure' : 'anforderung', belegId: `${name}-${menge}`, datum: '2026-09-10',
  materialId: null, name, einheit: 'm', menge, ...teil,
});
const KATALOG = [
  { id: 'k1', companyId: 'c', name: 'Kupferrohr 15', stock: 0, unit: 'm', verkaufspreis: 12.5 },
  { id: 'k2', companyId: 'c', name: 'Pressfitting', stock: 0, unit: 'Stk', verkaufspreis: 0 },
] as Material[];
/** Nur die Vorschläge des Abgleichs. */
const offenesMaterial = (...a: Parameters<typeof materialAbgleich>) => materialAbgleich(...a).vorschlaege;

describe('materialAbgleich: die Vorschläge', () => {
  it('rechnet ausgegeben minus zurück minus auf Scheinen, je Artikel', () => {
    const v = offenesMaterial(
      [
        aus('Kupferrohr 15', 10, { materialId: 'k1' }),
        aus('kupferrohr  15', 4, { art: 'ruestliste' }),
        aus('Kupferrohr 15', -2),
      ],
      [{ material: [{ name: 'Kupferrohr 15', menge: 5, einheit: 'm' }] }],
      KATALOG,
    );
    expect(v).toEqual([{
      schluessel: 'kupferrohr 15', name: 'Kupferrohr 15', einheit: 'm', materialId: 'k1',
      ausgegeben: 14, zurueck: 2, aufScheinen: 5, offen: 7, preis: 12.5,
    }]);
  });

  it('schlägt nichts vor, was die Scheine schon tragen oder ganz zurückkam', () => {
    expect(offenesMaterial(
      [aus('Kupferrohr 15', 3), aus('Pressfitting', 2, { einheit: 'Stk' }), aus('Pressfitting', -2, { einheit: 'Stk' })],
      [{ material: [{ name: 'Kupferrohr 15', menge: 3 }] }],
      KATALOG,
    )).toEqual([]);
  });

  it('ohne gepflegten Preis steht 0 — und die Einheit kommt notfalls aus dem Katalog', () => {
    const [v] = offenesMaterial([aus('Pressfitting', 6, { einheit: null })], [], KATALOG);
    expect(v).toMatchObject({ preis: 0, einheit: 'Stk', offen: 6 });
  });

  it('sortiert alphabetisch und macht daraus eine Position mit Katalogbezug', () => {
    const v = offenesMaterial([aus('Pressfitting', 2, { einheit: 'Stk' }), aus('Kupferrohr 15', 1.5, { materialId: 'k1' })], [], KATALOG);
    expect(v.map((x) => x.name)).toEqual(['Kupferrohr 15', 'Pressfitting']);
    expect(alsPosition(v[0])).toEqual({ label: 'Kupferrohr 15', qty: 1.5, unit: 'm', unitPrice: 12.5, netto: 18.75, materialId: 'k1' });
    expect(alsPosition(v[1])).not.toHaveProperty('materialId');
  });

  describe('Abgleich über die Katalogkennung (24.10.2026)', () => {
    it('zieht eine Scheinzeile über die Kennung ab, auch wenn der Name abweicht', () => {
      // Der Katalog wurde zwischen Anforderung und Schein umbenannt.
      expect(offenesMaterial(
        [aus('Kupferrohr 15 mm', 6, { materialId: 'k1' })],
        [{ material: [{ name: 'Kupferrohr 15', menge: 6, einheit: 'm', materialId: 'k1' }] }],
        KATALOG,
      )).toEqual([]);
    });

    it('fasst Ausgaben desselben Artikels unter verschiedenen Namen zusammen', () => {
      const v = offenesMaterial(
        [aus('Kupferrohr 15 mm', 6, { materialId: 'k1' }), aus('Kupferrohr 15', 4, { materialId: 'k1', art: 'ruestliste' })],
        [{ material: [{ name: 'Kupferrohr 15', menge: 3, materialId: 'k1' }] }],
        KATALOG,
      );
      expect(v).toHaveLength(1);
      expect(v[0]).toMatchObject({ materialId: 'k1', ausgegeben: 10, aufScheinen: 3, offen: 7 });
    });

    it('die Kennung schlägt den Namen: gleicher Name, anderer Artikel zieht nichts ab', () => {
      const v = offenesMaterial(
        [aus('Kupferrohr 15', 5, { materialId: 'k1' }), aus('Kupferrohr 18', 2, { materialId: 'k9' })],
        [{ material: [{ name: 'Kupferrohr 15', menge: 2, materialId: 'k9' }] }],
        KATALOG,
      );
      expect(v.map((x) => [x.name, x.offen])).toEqual([['Kupferrohr 15', 5]]);
    });

    it('bleibt gleich: ohne Kennung auf einer Seite gilt der Name wie bisher', () => {
      // Alte Scheinzeile ohne Kennung gegen Ausgabe mit Kennung — und umgekehrt.
      expect(offenesMaterial(
        [aus('Kupferrohr 15', 4, { materialId: 'k1' }), aus('Pressfitting', 2, { einheit: 'Stk' })],
        [{ material: [{ name: 'kupferrohr 15', menge: 4 }, { name: 'Pressfitting', menge: 2, materialId: 'k2' }] }],
        KATALOG,
      )).toEqual([]);
      // Eine Kennung, die unter den Ausgaben nicht vorkommt, fällt auf den Namen zurück.
      expect(offenesMaterial(
        [aus('Pressfitting', 3, { einheit: 'Stk' })],
        [{ material: [{ name: 'Pressfitting', menge: 1, materialId: 'k2' }] }],
        KATALOG,
      )).toMatchObject([{ name: 'Pressfitting', offen: 2 }]);
    });
  });

  it('nimmt den Verkaufspreis über die Kennung, auch wenn die Ausgabe anders heisst (24.10.2026)', () => {
    const [v] = offenesMaterial([aus('Cu-Rohr 15', 2, { materialId: 'k1' })], [], KATALOG);
    expect(v).toMatchObject({ name: 'Cu-Rohr 15', preis: 12.5, offen: 2 });
  });
});

/*
  TESTBERICHT RUNDE 6, M4 — Rüstliste am 19.10. (6 Pressfittings, 4
  Kugelhähne), verbaut und auf dem Schein vom 22.10. eingetragen. Die
  Teilrechnung „bis 20.10.“ schlug beides als „ausgegeben, nicht auf einem
  Schein“ vor; die Schlussrechnung brachte es mit dem Schein ein zweites Mal.
*/
describe('Spätere Scheine bei Stichtag (M4)', () => {
  const ruest = (name: string, menge: number, datum = '2026-10-19') =>
    aus(name, menge, { art: menge < 0 ? 'retoure' : 'ruestliste', datum, einheit: 'Stk' });
  const spaeterSchein = (material: Array<[string, number]>, datum = '2026-10-22') =>
    ({ datum, material: material.map(([name, menge]) => ({ name, menge, einheit: 'Stk' })) });

  it('zieht ab, was ein späterer Schein trägt, und nennt Tag und Menge', () => {
    const { vorschlaege, spaeterGetragen } = materialAbgleich(
      [ruest('Pressfitting', 6), ruest('Kugelhahn', 4)],
      [],
      KATALOG,
      { ausgaben: [ruest('Pressfitting', 2, '2026-10-21'), ruest('Pressfitting', -1, '2026-10-23')],
        scheine: [spaeterSchein([['Kugelhahn', 4], ['Pressfitting', 5], ['Therme', 1]])] },
    );
    // Pressfitting: 6 bis zum Stichtag; der Schein trägt 5, danach kamen 2 − 1 = 1 → 4 stammen von davor.
    expect(vorschlaege.map((v) => [v.name, v.offen])).toEqual([['Pressfitting', 2]]);
    expect(spaeterGetragen.map((v) => [v.name, v.spaeterAbgezogen, v.spaetereScheine])).toEqual([
      ['Kugelhahn', 4, [{ datum: '2026-10-22', menge: 4 }]],
      ['Pressfitting', 4, [{ datum: '2026-10-22', menge: 5 }]],
    ]);
  });

  it('was nach dem Stichtag ausgegeben wurde, bringt sein Schein selbst mit', () => {
    // 4 am 19.10. und 4 am 21.10.; der spätere Schein trägt 4 — die vom 21.10.
    expect(offenesMaterial(
      [ruest('Kugelhahn', 4)], [], KATALOG,
      { ausgaben: [ruest('Kugelhahn', 4, '2026-10-21')], scheine: [spaeterSchein([['Kugelhahn', 4]])] },
    ).map((v) => [v.name, v.offen])).toEqual([['Kugelhahn', 4]]);
  });

  it('zieht höchstens ab, was bis zum Stichtag offen war', () => {
    const { spaeterGetragen } = materialAbgleich(
      [ruest('Kugelhahn', 4)], [{ material: [{ name: 'Kugelhahn', menge: 3 }] }], KATALOG,
      { ausgaben: [], scheine: [spaeterSchein([['Kugelhahn', 9]])] },
    );
    expect(spaeterGetragen[0]).toMatchObject({ spaeterAbgezogen: 1, offen: 0 });
  });

  it('Gleichbleiben: ohne Stichtag (ohne `spaeter`) rechnet es wie bisher', () => {
    expect(offenesMaterial([ruest('Pressfitting', 6)], [], KATALOG)).toEqual([{
      schluessel: 'pressfitting', name: 'Pressfitting', einheit: 'Stk', materialId: null,
      ausgegeben: 6, zurueck: 0, aufScheinen: 0, offen: 6, preis: 0,
    }]);
    expect(materialAbgleich([ruest('Pressfitting', 6)], [], KATALOG).spaeterGetragen).toEqual([]);
  });
});

/*
  M2 (16.11.2026): die Rechnung hält fest, welche Ausgaben sie gesehen hat —
  Anforderungen und Retouren als Anforderung, Rüstlistenpositionen über ihre
  feste Kennung. Doppelte Zeilen derselben Ausgabe zählen einmal.
*/
describe('ausgabenVerknuepfung (M2)', () => {
  it('teilt nach Belegart und nennt jede Ausgabe einmal', () => {
    const a = (art: Ausgabe['art'], belegId: string): Ausgabe =>
      ({ art, belegId, datum: '2026-11-10', materialId: null, name: 'Rohr', einheit: 'm', menge: 1 });
    expect(ausgabenVerknuepfung([a('anforderung', 'o1'), a('retoure', 'o2'), a('ruestliste', 'p1'), a('anforderung', 'o1')]))
      .toEqual({ linkedOrders: ['o1', 'o2'], linkedRuestPositionen: ['p1'] });
  });

  it('ohne Ausgaben verknüpft sie nichts', () => {
    expect(ausgabenVerknuepfung([])).toEqual({ linkedOrders: [], linkedRuestPositionen: [] });
  });
});

/*
  M7 (16.11.2026): eine Retoure nach der Rechnung, die die Ware enthielt —
  bisher fiel sie still aus der Vorschau (nur Offenes über null).
*/
describe('zurück, aber schon verrechnet (M7)', () => {
  const a = (menge: number, art: Ausgabe['art'] = 'anforderung'): Ausgabe =>
    ({ art, belegId: `${art}${menge}`, datum: '2026-11-12', materialId: 'k1', name: 'Muffe', einheit: 'Stk', menge });
  const katalog = [{ id: 'k1', name: 'Muffe', unit: 'Stk', verkaufspreis: 2 } as unknown as Material];

  it('die Retoure ohne Gegenstück wird als Gutschrift angeboten — höchstens was zurückkam', () => {
    const r = materialAbgleich([a(-3, 'retoure')], [], katalog);
    expect(r.vorschlaege).toEqual([]);
    expect(r.zurueckVerrechnet.map((v) => [v.name, v.offen])).toEqual([['Muffe', 3]]);
    expect(r.zurueckVerrechnet[0].preis).toBe(2);
  });

  it('Gleichbleiben: wird die Retoure durch neu Ausgegebenes aufgewogen, gibt es keine Gutschrift', () => {
    const r = materialAbgleich([a(5), a(-3, 'retoure')], [], katalog);
    expect(r.zurueckVerrechnet).toEqual([]);
    expect(r.vorschlaege.map((v) => v.offen)).toEqual([2]);
  });

  it('ein Überhang aus Scheinen (Material von woanders) ist keine Gutschrift', () => {
    const r = materialAbgleich([a(2)], [{ material: [{ name: 'Muffe', menge: 5, materialId: 'k1' }] }], katalog);
    expect(r.zurueckVerrechnet).toEqual([]);
  });
});
