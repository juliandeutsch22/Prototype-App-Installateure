/**
 * M-6 und Grenze 37 (Paket 25): OFFENE VERBRAUCHSENTSCHEIDUNGEN UND
 * „BUCHUNG ZURÜCKNEHMEN“.
 *
 * Gegenprobe: ohne 20261230020000 gibt es `schein_verbrauch_offen` und
 * `schein_verbrauch_zuruecknehmen` nicht — jede Prüfung hier ist rot. Was
 * gleich bleibt (Vorschlag, einmal buchen, Rechte), hält `scheinVerbrauch.test.ts`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { ANON, API, admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import {
  scheinVerbrauchBuchen, scheinVerbrauchOffen, scheinVerbrauchVorschlag, scheinVerbrauchZuruecknehmen,
} from '@/lib/db/pg/workSheets';

const A = 'p25-verbrauch';
const FREMD = 'p25-verbrauch-fremd';
let lager: Konto;
let max: Konto;
let tom: Konto;
let buch: Konto;
let fremd: Konto;
let fitting = '';
let rohr = '';
let bus = '';

async function pruefen<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

async function schein(von: Konto, nr: string, posten: [string, number][], unterschreiben = true): Promise<string> {
  const id = randomUUID();
  await pruefen(admin.from('work_sheets').insert({
    id, company_id: A, project_number: nr, customer_name: 'Familie Huber', datum: '2026-11-30', status: 'Entwurf',
    abrechnung: 'Regie', erstellt_von_uid: von.uid, erstellt_von_name: 'Max',
  }));
  await pruefen(admin.from('work_sheet_material').insert(posten.map(([material_id, menge], position) => ({
    company_id: A, work_sheet_id: id, position, name: 'Artikel', menge, einheit: 'Stk', material_id,
  }))));
  if (unterschreiben) await pruefen(admin.from('work_sheets').update({ status: 'Unterschrieben', unterschrieben_am: new Date().toISOString() }).eq('id', id));
  return id;
}

const offen = async (k: Konto) => {
  clientEinreichen(k.client);
  return scheinVerbrauchOffen(0, 50);
};
const imBus = async (artikel = fitting) => Number((await admin.from('lagerbestaende').select('menge')
  .eq('lagerort_id', bus).eq('material_id', artikel).maybeSingle()).data?.menge ?? 0);
const imLager = async (artikel = fitting) =>
  Number((await admin.from('materials').select('stock').eq('id', artikel).single()).data?.stock);

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(FREMD);
  lager = await konto(A, 'Verwaltung', 'p25vlager');
  max = await konto(A, 'Mitarbeiter', 'p25vmax');
  tom = await konto(A, 'Mitarbeiter', 'p25vtom');
  buch = await konto(A, 'Buchhaltung', 'p25vbuch');
  fremd = await konto(FREMD, 'Geschäftsführung', 'p25vfremd');
  const artikel = async (name: string) => (await pruefen(admin.from('materials')
    .insert({ company_id: A, name, unit: 'Stk', stock: 50, lagerartikel: true }).select('id').single()))!.id as string;
  fitting = await artikel('Pressfitting 15');
  rohr = await artikel('Rohr 22');
  const fz = await pruefen(lager.client.rpc('fahrzeug_speichern', {
    p_fahrzeug: { kennzeichen: 'W-25VB', standardfahrer_uid: max.uid, aktiv: true },
  }));
  bus = (await pruefen(admin.from('lagerorte').select('id').eq('fahrzeug_id', fz as string).single()))!.id;
  await pruefen(admin.from('lagerbestaende').insert({ company_id: A, lagerort_id: bus, material_id: fitting, menge: 20 }));
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('M-6: offene Verbrauchsentscheidungen', () => {
  let erster = '';
  let zweiter = '';

  it('nennt dem Ersteller seine eigenen, dem Lager alle — mit Artikel und Menge', async () => {
    erster = await schein(max, '2026-301', [[fitting, 6], [rohr, 2]]);
    zweiter = await schein(tom, '2026-302', [[fitting, 1]]);
    const eigene = await offen(max);
    expect(eigene.anzahl).toBe(1);
    expect(eigene.seite.map((s) => [s.id, s.kunde, s.baustelle, s.artikel.map((a) => [a.name, a.menge, a.einheit])])).toEqual([
      [erster, 'Familie Huber', '2026-301', [['Pressfitting 15', 6, 'Stk'], ['Rohr 22', 2, 'Stk']]],
    ]);
    expect((await offen(lager)).seite.map((s) => s.id)).toEqual([erster, zweiter]);
  });

  it('die Buchhaltung bekommt keine fremden genannt, ein anderer Betrieb nichts, ohne Anmeldung nichts', async () => {
    expect((await offen(buch)).anzahl).toBe(0);
    expect((await offen(fremd)).anzahl).toBe(0);
    const { error } = await createClient(API, ANON, { auth: { persistSession: false } }).rpc('schein_verbrauch_offen');
    expect(error).not.toBeNull();
  });

  it('die Seite zählt über alle, nicht nur die geholten', async () => {
    clientEinreichen(lager.client);
    const s = await scheinVerbrauchOffen(1, 1);
    expect([s.anzahl, s.seite.map((x) => x.id)]).toEqual([2, [zweiter]]);
  });

  it('die Zahl sinkt nach dem Buchen und nach „nicht abbuchen“', async () => {
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(erster, [
      { materialId: fitting, menge: 6, ortId: bus }, { materialId: rohr, menge: 2, ortId: null },
    ]);
    expect((await offen(max)).anzahl).toBe(0);
    expect((await offen(lager)).anzahl).toBe(1);
    clientEinreichen(tom.client);
    await scheinVerbrauchBuchen(zweiter, []);
    expect((await offen(lager)).anzahl).toBe(0);
  });

  it('nennt weder Entwürfe noch Scheine aus der Zeit vor der Frage', async () => {
    const alt = await schein(max, '2026-303', [[fitting, 1]]);
    await pruefen(admin.from('work_sheets').update({ unterschrieben_am: '2026-11-10T10:00:00Z' }).eq('id', alt));
    const { data } = await admin.from('work_sheets').select('unterschrieben_am').eq('id', alt).single();
    // Der Dienst darf das Datum setzen; sonst prüfte der Test nichts.
    expect(String(data?.unterschrieben_am)).toContain('2026-11-10');
    const entwurf = await schein(max, '2026-304', [[fitting, 1]], false);
    const ids = (await offen(max)).seite.map((s) => s.id);
    expect(ids).not.toContain(alt);
    expect(ids).not.toContain(entwurf);
  });

  /*
    DIE SAMMELRECHNUNG GEGEN DIE EINZELNE. Zwei Fassungen derselben Regel
    laufen sonst auseinander: dann erinnerte die Startseite an einen Schein,
    dessen Fenster nichts fragt — oder schwiege über einen, der fragt.
  */
  it('rechnet dasselbe wie der einzelne Schein — mit Abholung, Retoure, Rüstliste und weiteren Scheinen', async () => {
    const NR = '2026-310';
    const order = (menge: number, art: 'order' | 'return', status = 'Erledigt', nr = NR) => ({
      id: randomUUID(), company_id: A, material_id: fitting, material_name: 'Pressfitting 15', quantity: menge,
      status, transaction_type: art, user_id: max.uid, user_name: 'Max', project_number: nr,
      condition: art === 'return' ? 'neu' : null, processed: true,
    });
    await pruefen(admin.from('material_orders').insert([
      order(5, 'order'), order(2, 'return'), order(9, 'order', 'Offen'), order(1, 'order', 'Erledigt', `PR-${NR}`),
    ]));
    const liste = await pruefen(admin.from('einsatz_material').insert({
      company_id: A, date: '2026-11-30', project_number: NR, geladen: { p1: { am: 1, von: 'x' } },
    }).select('id').single());
    await pruefen(admin.from('einsatz_material_positionen').insert([
      { company_id: A, einsatz_material_id: liste!.id, id: 'p1', position: 0, name: 'Pressfitting 15', menge: 3, einheit: 'Stk', material_id: fitting },
      { company_id: A, einsatz_material_id: liste!.id, id: 'p2', position: 1, name: 'Pressfitting 15', menge: 30, einheit: 'Stk', material_id: fitting },
    ]));
    const ids = [
      await schein(max, NR, [[fitting, 4], [rohr, 1]]),
      await schein(tom, `PR-${NR}`, [[fitting, 5], [fitting, 1]]),
      await schein(max, NR, [[fitting, 2]]),
    ];
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(ids[2], [{ materialId: fitting, menge: 1, ortId: null }]);
    const alle = await offen(lager);
    for (const id of ids) {
      const einzeln = await scheinVerbrauchVorschlag(id);
      const gesammelt = alle.seite.find((s) => s.id === id);
      expect(gesammelt?.artikel.map((a) => [a.name, a.menge]) ?? [], id)
        .toEqual((einzeln?.zeilen ?? []).map((z) => [z.name, z.vorschlag]));
    }
    // Damit der Vergleich nicht über lauter Leerem grün wird.
    expect(alle.seite.filter((s) => ids.includes(s.id)).length).toBeGreaterThan(0);
  });
});

describe('Grenze 37: Buchung zurücknehmen', () => {
  it('bucht genau dorthin zurück, woher es kam, und der Schein fragt wieder', async () => {
    const id = await schein(max, '2026-320', [[fitting, 3], [rohr, 2]]);
    const [busVorher, rohrVorher] = [await imBus(), await imLager(rohr)];
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(id, [
      { materialId: fitting, menge: 3, ortId: bus }, { materialId: rohr, menge: 2, ortId: null },
    ]);
    expect([await imBus(), await imLager(rohr)]).toEqual([busVorher - 3, rohrVorher - 2]);
    expect((await scheinVerbrauchVorschlag(id))?.gesperrt).toBeNull();

    expect(await scheinVerbrauchZuruecknehmen(id)).toBe(true);
    expect([await imBus(), await imLager(rohr)]).toEqual([busVorher, rohrVorher]);
    const v = await scheinVerbrauchVorschlag(id);
    expect([v?.entschieden, v?.zeilen.map((z) => z.vorschlag)]).toEqual([false, [3, 2]]);
    // Ein zweites Mal (Doppeltipp, zweites Gerät) bucht nichts.
    expect(await scheinVerbrauchZuruecknehmen(id)).toBe(false);
    expect(await imBus()).toBe(busVorher);

    // Beide Bewegungen stehen im Protokoll.
    const { data } = await admin.from('lagerbewegungen').select('art, menge, grund')
      .eq('material_id', fitting).eq('lagerort_id', bus).eq('bezug', 'Baustelle 2026-320').order('created_at');
    expect(data?.map((b) => [b.art, Number(b.menge), b.grund])).toEqual([
      ['entnahme', -3, 'Schein 30.11.2026 · Verbrauch ohne Anforderung'],
      ['zugang', 3, 'Schein 30.11.2026 · Verbrauch zurückgenommen'],
    ]);
  });

  it('auch „nichts abbuchen“ lässt sich zurücknehmen', async () => {
    const id = await schein(max, '2026-321', [[fitting, 1]]);
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(id, []);
    expect(await scheinVerbrauchZuruecknehmen(id)).toBe(true);
    expect((await scheinVerbrauchVorschlag(id))?.entschieden).toBe(false);
  });

  it('nur der Ersteller und das Lager', async () => {
    const id = await schein(max, '2026-322', [[fitting, 1]]);
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(id, [{ materialId: fitting, menge: 1, ortId: null }]);
    for (const k of [tom, buch, fremd]) {
      clientEinreichen(k.client);
      await expect(scheinVerbrauchZuruecknehmen(id)).rejects.toThrow(/angelegt hat, oder das Lager/);
    }
    clientEinreichen(lager.client);
    expect(await scheinVerbrauchZuruecknehmen(id)).toBe(true);
  });

  it('nicht mehr, sobald der Schein verrechnet ist', async () => {
    const id = await schein(max, '2026-323', [[fitting, 1]]);
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(id, [{ materialId: fitting, menge: 1, ortId: null }]);
    const vorher = await imLager();
    const rechnung = randomUUID();
    await pruefen(admin.from('invoices').insert({
      id: rechnung, company_id: A, invoice_number: 'RE-P25-1', project_number: '2026-323', customer_name: 'Familie Huber',
      invoice_date: '2026-12-01', due_date: '2026-12-15', payment_status: 'Offen', art: 'einzel',
      total_netto: 100, total_vat: 20, total_brutto: 120,
    }));
    await pruefen(admin.from('invoice_coverage').insert({
      company_id: A, invoice_id: rechnung, art: 'work_sheet', ziel_id: id,
    }));
    expect((await scheinVerbrauchVorschlag(id))?.gesperrt).toMatch(/schon verrechnet/);
    await expect(scheinVerbrauchZuruecknehmen(id)).rejects.toThrow(/schon verrechnet/);
    expect(await imLager()).toBe(vorher);
  });

  it('nicht, wenn seither gezählt wurde — die Inventur hat schon berichtigt', async () => {
    const id = await schein(max, '2026-324', [[rohr, 1]]);
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(id, [{ materialId: rohr, menge: 1, ortId: null }]);
    await pruefen(lager.client.rpc('lager_inventur', { p_material: rohr, p_bestand: 40, p_grund: 'Zählung', p_ort: null }));
    clientEinreichen(max.client);
    expect((await scheinVerbrauchVorschlag(id))?.gesperrt).toMatch(/Rohr 22 gezählt \(Hauptlager\)/);
    await expect(scheinVerbrauchZuruecknehmen(id)).rejects.toThrow(/gezählt/);
    expect(await imLager(rohr)).toBe(40);
  });

  it('nicht, wenn die Ware als Retoure schon zurückkam — sonst läge sie zweimal im Lager', async () => {
    const id = await schein(max, '2026-325', [[fitting, 4]]);
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(id, [{ materialId: fitting, menge: 4, ortId: null }]);
    await pruefen(lager.client.rpc('retoure_anlegen', { p_beleg: {
      id: randomUUID(), company_id: A, material_id: fitting, material_name: 'Pressfitting 15', quantity: 1,
      project_number: '2026-325', condition: 'neu', user_id: lager.uid, user_name: 'Lager', source: 'manual',
    } }));
    const vorher = await imLager();
    await expect(scheinVerbrauchZuruecknehmen(id)).rejects.toThrow(/zurückgekommen/);
    expect(await imLager()).toBe(vorher);
  });

  it('nicht an ein stillgelegtes Fahrzeug', async () => {
    const id = await schein(max, '2026-326', [[fitting, 1]]);
    clientEinreichen(max.client);
    await scheinVerbrauchBuchen(id, [{ materialId: fitting, menge: 1, ortId: bus }]);
    await pruefen(admin.from('lagerorte').update({ aktiv: false }).eq('id', bus));
    try {
      await expect(scheinVerbrauchZuruecknehmen(id)).rejects.toThrow(/stillgelegt/);
    } finally {
      await pruefen(admin.from('lagerorte').update({ aktiv: true }).eq('id', bus));
    }
    expect(await scheinVerbrauchZuruecknehmen(id)).toBe(true);
  });
});
