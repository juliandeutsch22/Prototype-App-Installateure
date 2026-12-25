/**
 * Testbericht 30.09.2026, H10 — die Buchhaltung pflegt die Rechnungsvorgaben
 * (Zahlungsziel, Skonto, Mahnspesen, Basiszinssatz), und nur diese.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'rechte-h10';
let monteur: Konto;
let buero: Konto;
let verwaltung: Konto;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'h10mont');
  buero = await konto(BETRIEB, 'Buchhaltung', 'h10buch');
  verwaltung = await konto(BETRIEB, 'Verwaltung', 'h10verw');
}, 60_000);

describe('H10 — Rechnungsvorgaben', () => {
  const rates = async () =>
    ((await admin.from('companies').select('rates').eq('id', BETRIEB).single()).data!.rates ?? {}) as Record<string, unknown>;

  beforeAll(async () => {
    await admin.from('companies').update({ rates: { fach: 70, helper: 50, vatRate: 0.2, dueDays: 14 } }).eq('id', BETRIEB);
  });

  it('die Buchhaltung setzt Zahlungsziel, Skonto, Mahnspesen und Basiszinssatz', async () => {
    const { error } = await buero.client.rpc('rechnungsvorgaben_speichern', {
      p_vorgaben: { dueDays: 21, skontoProzent: 2, skontoTage: 10, mahnspesen: [0, 10, 20],
        basiszinssatz: 1.53, basiszinssatzAb: '2026-07-01' },
    });
    expect(error).toBeNull();
    expect(await rates()).toMatchObject({ fach: 70, helper: 50, dueDays: 21, skontoProzent: 2, basiszinssatz: 1.53 });
  });

  it('und die Vorgaben für den Rücklass (K-2)', async () => {
    const { error } = await buero.client.rpc('rechnungsvorgaben_speichern', {
      p_vorgaben: { ruecklassHaft: 3, ruecklassDeckung: 7.5, ruecklassBasis: 'netto' },
    });
    expect(error).toBeNull();
    expect(await rates()).toMatchObject({ fach: 70, ruecklassHaft: 3, ruecklassDeckung: 7.5, ruecklassBasis: 'netto' });
  });

  it('kommt aber nicht an Stundensätze und Steuersatz', async () => {
    const fremd = await buero.client.rpc('rechnungsvorgaben_speichern', { p_vorgaben: { fach: 1 } });
    expect(fremd.error?.message).toMatch(/keine Rechnungsvorgabe/);
    const ganz = await buero.client.from('companies').update({ rates: { fach: 1 } }).eq('id', BETRIEB).select('id');
    expect(ganz.data ?? []).toEqual([]);
    expect((await rates()).fach).toBe(70);
  });

  it('null nimmt einen Wert heraus — „kein Skonto“', async () => {
    await buero.client.rpc('rechnungsvorgaben_speichern', { p_vorgaben: { skontoProzent: null, skontoTage: null } });
    const r = await rates();
    expect(r).not.toHaveProperty('skontoProzent');
    expect(r).not.toHaveProperty('skontoTage');
  });

  it('weist Unsinn ab', async () => {
    const falsch = [
      { skontoProzent: 150 }, { dueDays: 2.5 }, { mahnspesen: [-5] }, { basiszinssatzAb: '2026-03-01' },
      { ruecklassHaft: 0 }, { ruecklassDeckung: 25 }, { ruecklassHaft: '2' }, { ruecklassBasis: 'irgendwas' },
    ];
    for (const p_vorgaben of falsch) {
      const { error } = await buero.client.rpc('rechnungsvorgaben_speichern', { p_vorgaben });
      expect(error, JSON.stringify(p_vorgaben)).not.toBeNull();
    }
  });

  it('Verwaltung und Monteur dürfen es nicht', async () => {
    for (const k of [verwaltung, monteur]) {
      const { error } = await k.client.rpc('rechnungsvorgaben_speichern', { p_vorgaben: { dueDays: 1 } });
      expect(error?.message).toMatch(/pflegen Buchhaltung/);
    }
  });
});

// Testbericht 30.09.2026, G30 — die Basiszinssätze als Verlauf je Halbjahr.
describe('G30 — Basiszinssätze je Halbjahr', () => {
  const rates = async () =>
    ((await admin.from('companies').select('rates').eq('id', BETRIEB).single()).data!.rates ?? {}) as Record<string, unknown>;

  it('die Buchhaltung speichert einen Verlauf und nimmt den Einzelsatz heraus', async () => {
    const { error } = await buero.client.rpc('rechnungsvorgaben_speichern', {
      p_vorgaben: {
        basiszinssaetze: [{ ab: '2025-07-01', satz: 2.08 }, { ab: '2026-01-01', satz: 1.53 }, { ab: '2026-07-01', satz: -0.2 }],
        basiszinssatz: null, basiszinssatzAb: null,
      },
    });
    expect(error).toBeNull();
    const r = await rates();
    expect(r.basiszinssaetze).toEqual([
      { ab: '2025-07-01', satz: 2.08 }, { ab: '2026-01-01', satz: 1.53 }, { ab: '2026-07-01', satz: -0.2 },
    ]);
    expect(r).not.toHaveProperty('basiszinssatz');
  });

  it('weist ein falsches Halbjahr, einen doppelten Eintrag und Unsinn ab', async () => {
    const falsch = [
      { basiszinssaetze: [{ ab: '2026-03-01', satz: 1 }] },
      { basiszinssaetze: [{ ab: '2026-07-01', satz: 1 }, { ab: '2026-07-01', satz: 2 }] },
      { basiszinssaetze: [{ ab: '2026-07-01', satz: 'viel' }] },
      { basiszinssaetze: [{ ab: '2026-07-01', satz: 25 }] },
      { basiszinssaetze: [{ ab: '2026-07-01', satz: 1, extra: true }] },
      { basiszinssaetze: 'nein' },
    ];
    for (const p_vorgaben of falsch) {
      const { error } = await buero.client.rpc('rechnungsvorgaben_speichern', { p_vorgaben });
      expect(error, JSON.stringify(p_vorgaben)).not.toBeNull();
    }
  });
});

/*
  Durchsicht 23.11.2026, G-13: wie der Betrieb seine Bücher führt, je Jahr.
*/
describe('G-13 — Art der Buchhaltung', () => {
  const setzen = (k: Konto, buchhaltung: unknown) =>
    k.client.rpc('rechnungsvorgaben_speichern', { p_vorgaben: { buchhaltung } });
  const rates = async () =>
    ((await admin.from('companies').select('rates').eq('id', BETRIEB).single()).data!.rates ?? {}) as Record<string, unknown>;

  it('die Buchhaltung setzt sie; die übrigen Vorgaben bleiben', async () => {
    const vorher = await rates();
    expect(vorher).not.toHaveProperty('buchhaltung');
    const stufen = [{ ab: 2026, art: 'einnahmen' }, { ab: 2028, art: 'ist' }];
    expect((await setzen(buero, stufen)).error).toBeNull();
    expect(await rates()).toEqual({ ...vorher, buchhaltung: stufen });
  });

  it('weist ab: unbekannte Art, kein Jahr, zweimal dasselbe Jahr, Zusätze', async () => {
    const vorher = await rates();
    for (const falsch of [
      'einnahmen', [{ ab: 2027, art: 'cash' }], [{ ab: '2027', art: 'ist' }], [{ ab: 2027.5, art: 'ist' }], [{ ab: 1999, art: 'ist' }],
      [{ ab: 2027 }], [{ ab: 2027, art: 'ist' }, { ab: 2027, art: 'soll' }], [{ ab: 2027, art: 'ist', x: 1 }],
    ]) {
      expect((await setzen(buero, falsch)).error, JSON.stringify(falsch)).not.toBeNull();
    }
    expect(await rates()).toEqual(vorher);
  });

  it('Verwaltung und Monteur dürfen es nicht', async () => {
    for (const k of [verwaltung, monteur]) {
      expect((await setzen(k, [{ ab: 2027, art: 'ist' }])).error?.message).toMatch(/pflegen Buchhaltung/);
    }
  });
});
