/**
 * E-B11 (Durchsicht 23.11.2026, Paket 25): DER FAHRER ZÄHLT SEIN FAHRZEUG
 * VOR, GEBUCHT WIRD IM LAGER (`20261230040000_fahrer_zaehlt_vor.sql`) —
 * echte Datenbank.
 *
 * GEGENPROBE: vor der Migration sind alle Fälle rot außer „ab Werk aus“
 * beim Zählen und Laden — dort weist die Datenbank vorher wie nachher ab.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { fahrzeugSpeichern } from '@/lib/db/pg/lagerorte';
import {
  fahrzeugZaehlen, fahrzeugZaehllisten, inventurAbgeben, inventurAnlegen, inventurArtikelHinzufuegen, inventurBuchen,
  inventurLaden, inventurListen, inventurVerwerfen, inventurVorschau, inventurZaehlen,
} from '@/lib/db/pg/inventur';

const A = 'zaehltvor-a';
let lager: Konto;
let chef: Konto;
let max: Konto;
let lena: Konto;
let tom: Konto;
let bus = '';
let zweiter = '';
let rohr = '';
let bogen = '';
let liste = '';

const als = (k: Konto) => clientEinreichen(k.client);
const erlauben = async (an: boolean) => {
  const { error } = await chef.client.from('companies').update({ lager_fahrer_zaehlt: an }).eq('id', A);
  if (error) throw new Error(error.message);
};
const imBus = async (m: string) => Number((await admin.from('lagerbestaende').select('menge')
  .eq('lagerort_id', bus).eq('material_id', m).maybeSingle()).data?.menge ?? 0);

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'zvlager');
  chef = await konto(A, 'Geschäftsführung', 'zvchef');
  max = await konto(A, 'Mitarbeiter', 'zvmax');
  lena = await konto(A, 'Mitarbeiter', 'zvlena');
  tom = await konto(A, 'Mitarbeiter', 'zvtom');
  const m = await admin.from('materials').insert([
    { company_id: A, name: 'Bogen', unit: 'Stk', stock: 5, lagerartikel: true },
    { company_id: A, name: 'Rohr', unit: 'm', stock: 5, lagerartikel: true },
  ]).select('id, name');
  if (m.error) throw new Error(m.error.message);
  bogen = m.data.find((x) => x.name === 'Bogen')!.id;
  rohr = m.data.find((x) => x.name === 'Rohr')!.id;
  als(lager);
  const ortVon = async (id: string) => String((await admin.from('lagerorte').select('id').eq('fahrzeug_id', id).single()).data!.id);
  bus = await ortVon(await fahrzeugSpeichern({ kennzeichen: 'W-1ZV', standardfahrerUid: max.uid, weitereFahrer: [lena.uid], aktiv: true }));
  zweiter = await ortVon(await fahrzeugSpeichern({ kennzeichen: 'W-2ZV', standardfahrerUid: tom.uid, aktiv: true }));
  const b = await admin.from('lagerbestaende').insert({ company_id: A, lagerort_id: bus, material_id: rohr, menge: 12 });
  if (b.error) throw new Error(b.error.message);
}, 120_000);
afterAll(() => clientEinreichen(null));

describe('E-B11: der Fahrer zählt vor', () => {
  it('ab Werk aus: der Fahrer beginnt nichts und zählt auf keiner Liste mit', async () => {
    als(max);
    await expect(fahrzeugZaehlen(bus)).rejects.toThrow(/wenn der Betrieb es erlaubt/);
    await expect(fahrzeugZaehllisten(bus)).rejects.toThrow(/wenn der Betrieb es erlaubt/);
    als(lager);
    const l = await inventurAnlegen({ ort: bus, umfang: 'bestand' });
    const zeile = (await inventurLaden(l.id)).zeilen[0].id;
    als(max);
    await expect(inventurLaden(l.id)).rejects.toThrow(/gibt es in diesem Betrieb nicht/);
    await expect(inventurZaehlen(zeile, 3)).rejects.toThrow(/Verwaltung oder die Leitung/);
    als(lager);
    await inventurVerwerfen(l.id);
    // Die Erlaubnis setzt die Spitze, nicht die Verwaltung.
    const v = await lager.client.from('companies').update({ lager_fahrer_zaehlt: true }).eq('id', A).select('id');
    expect(v.data ?? []).toEqual([]);
  });

  it('er zählt sein Fahrzeug, ergänzt, was fehlt, und gibt ab — der Bestand bleibt bis dahin, wie er ist', async () => {
    await erlauben(true);
    als(max);
    liste = await fahrzeugZaehlen(bus);
    const l = await inventurLaden(liste);
    expect([l.ortName, l.zeilen.map((z) => [z.name, z.gezaehlt, z.soll])]).toEqual(['Fahrzeug W-1ZV', [['Rohr', null, null]]]);
    await expect(inventurAbgeben(liste)).rejects.toThrow(/noch nichts gezählt/);
    await inventurZaehlen(l.zeilen[0].id, 10);
    const neu = await inventurArtikelHinzufuegen(liste, bogen);
    // Der weitere Fahrer zählt auf derselben Liste weiter — auch wenn er „beginnen“ drückt.
    als(lena);
    expect(await fahrzeugZaehlen(bus)).toBe(liste);
    expect((await inventurZaehlen(neu, 3)).gezaehlt).toBe(3);
    expect((await fahrzeugZaehllisten(bus)).map((x) => [x.id, x.artikel, x.gezaehlt, x.vorgezaehltAm])).toEqual([[liste, 2, 2, null]]);
    expect(await inventurAbgeben(liste)).toBeGreaterThan(Date.now() - 60_000);
    expect([await imBus(rohr), await imBus(bogen)]).toEqual([12, 0]);
  });

  it('prüfen, buchen und verwerfen kann er nicht; ein Dritter sieht nichts', async () => {
    als(max);
    await expect(inventurVorschau(liste)).rejects.toThrow();
    await expect(inventurBuchen(liste, 'x', {}, 'x')).rejects.toThrow(/Verwaltung oder die Leitung/);
    await expect(inventurVerwerfen(liste)).rejects.toThrow(/Verwaltung oder die Leitung/);
    await expect(inventurListen()).rejects.toThrow();
    await expect(fahrzeugZaehlen(zweiter)).rejects.toThrow(/wer es fährt/);
    als(tom);
    await expect(fahrzeugZaehlen(bus)).rejects.toThrow(/wer es fährt/);
    await expect(inventurLaden(liste)).rejects.toThrow(/gibt es in diesem Betrieb nicht/);
    await expect(inventurAbgeben(liste)).rejects.toThrow(/Verwaltung oder die Leitung/);
  });

  it('das Lager sieht die abgegebene Zählung und bucht sie — mit dem Namen dessen, der zählte', async () => {
    als(lager);
    const uebersicht = (await inventurListen()).find((l) => l.id === liste)!;
    expect(uebersicht.vorgezaehltAm).toBeGreaterThan(0);
    const v = await inventurVorschau(liste);
    expect(v.zeilen.map((z) => [z.name, z.abweichung])).toEqual([['Bogen', 3], ['Rohr', -2]]);
    const r = await inventurBuchen(liste, 'Fahrzeug gezählt', {}, v.stand);
    expect(r).toMatchObject({ art: 'gebucht', gebucht: 2, abweichend: 2 });
    expect([await imBus(rohr), await imBus(bogen)]).toEqual([10, 3]);
    const protokoll = await inventurLaden(liste);
    expect(protokoll.zeilen.every((z) => !!z.gezaehltVonName)).toBe(true);
    // Gebucht ist gebucht: der Fahrer sieht das Protokoll, ändert es aber nicht mehr.
    als(max);
    expect((await inventurLaden(liste)).zustand).toBe('gebucht');
    await expect(inventurZaehlen(protokoll.zeilen[0].id, 1)).rejects.toThrow(/schon gebucht/);
    await expect(inventurAbgeben(liste)).rejects.toThrow(/schon gebucht/);
    expect(await fahrzeugZaehllisten(bus)).toEqual([]);
  });

  it('zwei Fahrer beginnen zugleich: eine Liste', async () => {
    const [a, b] = await Promise.all([max, lena].map((k) => k.client.rpc('fahrzeug_zaehlen', { p_ort: bus })));
    expect([a.error, b.error]).toEqual([null, null]);
    expect(a.data).toBe(b.data);
    als(lager);
    await inventurVerwerfen(String(a.data));
  });
});
