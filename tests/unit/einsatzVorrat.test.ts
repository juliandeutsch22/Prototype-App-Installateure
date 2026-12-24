import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * DIE EIGENEN EINSÄTZE AM GERÄT (P-8, Durchsicht 23.11.2026; Maßnahmen K-6).
 *
 * Geprüft wird mit einer echten IndexedDB im Speicher: was darin liegt, wer es
 * liest und wann es geht.
 *
 * Gegenproben (24.12.2026, je einzeln ausgeführt): ohne den Vergleich mit dem
 * Konto liest Konto B; ohne die Tagesgrenze steht gestern noch da; ohne die
 * Frage nach dem Angemeldeten schreibt eine späte Antwort nach dem Abmelden;
 * mit der ganzen Baustelle statt der Feldliste liegt der Preis im Gerät.
 */
const naechster = vi.fn();
const projekte = vi.fn();
const listen = vi.fn();
const abwesend = vi.fn();
vi.mock('@/lib/db/assignments', () => ({ meinNaechsterArbeitstag: () => naechster() }));
vi.mock('@/lib/db/projects', () => ({ listProjectsByNumbers: (...a: unknown[]) => projekte(...a) }));
vi.mock('@/lib/db/einsatzMaterial', () => ({ listEinsatzMaterialForDate: (...a: unknown[]) => listen(...a) }));
vi.mock('@/lib/db/vacations', () => ({ meineAbwesenheit: (...a: unknown[]) => abwesend(...a) }));

import { einsaetzeMerken, gemerkteTage, vorratAufraeumen } from '@/lib/einsatzVorrat';
import { einsatzVorratLoeschen, VORRAT_DATENBANK } from '@/lib/einsatzVorratLaden';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';
import type { Assignment, Role } from '@/types';

const A = { uid: 'm1', companyId: 'perl', role: 'Mitarbeiter' as Role };
const B = { uid: 'm2', companyId: 'perl', role: 'Mitarbeiter' as Role };
const HEUTE = '2026-12-23'; // Mittwoch
const MORGEN = '2026-12-24';
const NETZ = new Error('TypeError: Failed to fetch');

const einsatz = (mehr: Partial<Assignment> = {}): Assignment => ({
  id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: 'P-1', userId: 'm1', userName: 'Max',
  comment: 'Therme tauschen', zeitVon: '08:00', zeitBis: '12:00', ...mehr,
});
/** Eine Baustelle mit allem, was NICHT ans Gerät gehört. */
const baustelle = (nr = 'P-1') => ({
  id: `id-${nr}`, companyId: 'perl', projectNumber: nr, customerId: 'k1', customerName: 'Familie Gruber',
  address: 'Hauptstraße 1, 4020 Linz', contactName: 'Anna Gruber', contactPhone: '+43 660 1234567',
  billingMode: 'Pauschal', status: 'Aktiv', auftragssumme: 98765, budget: 54321, notizen: 'zahlt schleppend',
  assignedEmployees: ['m1', 'm2'],
});
const liste = (nr = 'P-1', date = HEUTE) => ({
  id: 'l1', companyId: 'perl', date, projectNumber: nr, uids: ['m1', 'm2'],
  positionen: [{ id: 'p1', name: 'Kupferrohr 15 mm', menge: 6, einheit: 'm', materialId: 'mat-77', preis: 12.34 }],
  geladen: { p1: { von: 'Tom Kollege', am: 1, gebucht: 6 } },
});

/** Was wirklich im Gerät liegt, roh. */
async function roh(): Promise<{ tag: string }[]> {
  const db = await new Promise<IDBDatabase>((ok, nein) => {
    const a = indexedDB.open(VORRAT_DATENBANK, 1);
    a.onupgradeneeded = () => a.result.createObjectStore('tage', { keyPath: 'schluessel' });
    a.onsuccess = () => ok(a.result);
    a.onerror = () => nein(a.error);
  });
  const alle = await new Promise<{ tag: string }[]>((ok) => {
    const a = db.transaction('tage').objectStore('tage').getAll();
    a.onsuccess = () => ok(a.result as { tag: string }[]);
  });
  db.close();
  return alle;
}
const am = (tag: string, zeit = '06:42') => vi.setSystemTime(new Date(`${tag}T${zeit}:00`));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  am(HEUTE);
  globalThis.indexedDB = new IDBFactory();
  zwischenspeicherFuer('m1', 'perl');
  naechster.mockReset().mockResolvedValue(MORGEN);
  projekte.mockReset().mockImplementation(async (_c: string, nr: string[]) => nr.map((n) => baustelle(n)));
  listen.mockReset().mockImplementation(async (_c: string, tag: string) => [liste('P-1', tag)]);
  abwesend.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe('ablegen und lesen', () => {
  it('heute und der nächste Arbeitstag — mit dem Stand, wann es geladen wurde', async () => {
    await einsaetzeMerken(A, [einsatz(), einsatz({ id: 'a2', date: MORGEN, projectNumber: 'P-2' }), einsatz({ id: 'a3', date: '2026-12-28' })], true);
    am(HEUTE, '14:00');
    const tage = await gemerkteTage(A, NETZ);
    expect(tage.map((t) => t.tag)).toEqual([HEUTE, MORGEN]);
    expect(tage[0].text).toBe('Stand von 06:42 — ohne Verbindung');
    expect(tage[0].einsaetze[0]).toMatchObject({ projectNumber: 'P-1', comment: 'Therme tauschen', zeitVon: '08:00', userId: 'm1' });
    expect(tage[0].projekte[0]).toMatchObject({
      projectNumber: 'P-1', customerId: 'k1', customerName: 'Familie Gruber', address: 'Hauptstraße 1, 4020 Linz',
      contactName: 'Anna Gruber', contactPhone: '+43 660 1234567', billingMode: 'Pauschal',
    });
    expect(tage[0].listen[0].positionen).toEqual([{ id: 'p1', name: 'Kupferrohr 15 mm', menge: 6, einheit: 'm' }]);
    expect(Object.keys(tage[0].listen[0].geladen!)).toEqual(['p1']);
  });

  it('ein Stand von gestern Abend nennt seinen Tag', async () => {
    await einsaetzeMerken(A, [einsatz({ date: MORGEN })], false);
    am(MORGEN, '05:30');
    expect((await gemerkteTage(A, NETZ))[0].text).toBe('Stand von Mi 23.12., 06:42 — ohne Verbindung');
  });

  it('fehlt die Rechnung des nächsten Arbeitstags, bleibt es bei heute', async () => {
    naechster.mockRejectedValue(new Error('function public.mein_naechster_arbeitstag() does not exist'));
    await einsaetzeMerken(A, [einsatz(), einsatz({ date: MORGEN })], true);
    expect((await gemerkteTage(A, NETZ)).map((t) => t.tag)).toEqual([HEUTE]);
  });

  it('ganztags weg: an dem Tag kein Einsatz', async () => {
    abwesend.mockResolvedValue([{ userId: 'm1', von: HEUTE, bis: HEUTE }]);
    await einsaetzeMerken(A, [einsatz()], true);
    expect((await gemerkteTage(A, NETZ))[0].einsaetze).toEqual([]);
  });

  it('scheitert das Nachholen, bleibt der vorige Stand liegen', async () => {
    await einsaetzeMerken(A, [einsatz()], true);
    projekte.mockRejectedValue(NETZ);
    am(HEUTE, '09:00');
    await einsaetzeMerken(A, [einsatz()], true);
    expect((await gemerkteTage(A, NETZ))[0].text).toContain('06:42');
  });

  it('jedes Laden ersetzt den Bestand: ein abgesagter Einsatz ist weg', async () => {
    await einsaetzeMerken(A, [einsatz()], true);
    await einsaetzeMerken(A, [], true);
    expect((await gemerkteTage(A, NETZ)).flatMap((t) => t.einsaetze)).toEqual([]);
  });
});

describe('nur, was in K-6 steht', () => {
  it('keine Preise, keine Kennung des Artikels, keine Namen von Kollegen, nichts über den Kunden', async () => {
    await einsaetzeMerken(A, [einsatz()], true);
    const text = JSON.stringify(await roh());
    for (const verboten of ['12.34', '98765', '54321', 'mat-77', 'Tom Kollege', 'schleppend', 'm2', 'Max']) {
      expect(text).not.toContain(verboten);
    }
    const [{ einsaetze }] = await roh() as unknown as { einsaetze: object[] }[];
    expect(Object.keys(einsaetze[0]).sort()).toEqual([
      'abrechnung', 'adresse', 'bis', 'eingeladen', 'helfer', 'kontakt', 'kunde', 'kundeId', 'notiz', 'nummer', 'ruestliste', 'telefon', 'von',
    ]);
  });

  it('keine fremden Einsätze', async () => {
    await einsaetzeMerken(A, [einsatz(), einsatz({ id: 'x', userId: 'm2', projectNumber: 'P-9' })], true);
    const text = JSON.stringify(await roh());
    expect(text).toContain('P-1');
    expect(text).not.toContain('P-9');
  });

  it('nur für die Rolle Monteur', async () => {
    await einsaetzeMerken({ ...A, role: 'Projektleiter' }, [einsatz()], true);
    expect(await roh()).toEqual([]);
  });
});

describe('wer es liest und wann es geht', () => {
  it('Konto A legt ab, Konto B liest nichts — auch nicht im anderen Betrieb', async () => {
    await einsaetzeMerken(A, [einsatz()], true);
    expect(await gemerkteTage(B, NETZ)).toEqual([]);
    expect(await gemerkteTage({ ...A, companyId: 'anderer' }, NETZ)).toEqual([]);
    expect(await gemerkteTage({ ...A, role: 'Projektleiter' }, NETZ)).toEqual([]);
  });

  it('beim Start geht, was älter als heute ist, und jedes fremde Konto', async () => {
    await einsaetzeMerken(A, [einsatz(), einsatz({ date: MORGEN })], true);
    am(MORGEN);
    expect((await gemerkteTage(A, NETZ)).map((t) => t.tag)).toEqual([MORGEN]);
    await vorratAufraeumen(A);
    expect((await roh()).map((e) => e.tag)).toEqual([MORGEN]);
    await vorratAufraeumen(B);
    expect(await roh()).toEqual([]);
  });

  it('Abmelden: alles leer', async () => {
    await einsaetzeMerken(A, [einsatz()], true);
    einsatzVorratLoeschen();
    expect(await roh()).toEqual([]);
  });

  it('eine Antwort nach dem Abmelden schreibt nichts mehr', async () => {
    let fertig!: (v: unknown) => void;
    projekte.mockReturnValue(new Promise((r) => { fertig = r; }));
    const lauf = einsaetzeMerken(A, [einsatz()], true);
    zwischenspeicherFuer(null, null);
    einsatzVorratLoeschen();
    fertig([baustelle()]);
    await lauf;
    expect(await roh()).toEqual([]);
  });

  it('bleibt gleich: ist es kein Netzfehler, gibt es keinen gemerkten Stand', async () => {
    await einsaetzeMerken(A, [einsatz()], true);
    expect(await gemerkteTage(A, new Error('permission denied for table assignments'))).toEqual([]);
    expect(await gemerkteTage(A, new Error('JWT expired'))).toEqual([]);
  });

  it('privates Fenster ohne IndexedDB: still wie bisher', async () => {
    // @ts-expect-error — so sieht es dort aus
    globalThis.indexedDB = undefined;
    await expect(einsaetzeMerken(A, [einsatz()], true)).resolves.toBeUndefined();
    await expect(vorratAufraeumen(A)).resolves.toBeUndefined();
    expect(await gemerkteTage(A, NETZ)).toEqual([]);
    expect(() => einsatzVorratLoeschen()).not.toThrow();
    expect(projekte).not.toHaveBeenCalled();
  });
});
