/**
 * Der Wareneingang wartet nicht auf ein hängendes Netz (Paket 16): eine
 * Leseanfrage gibt erst nach über einer Minute auf. Gegenprobe: ohne die
 * Obergrenze ist nach drei Sekunden nichts da (die ersten beiden Prüfungen rot).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EINGANG_WARTET_MS, eingangVorbereiten } from '@/features/orders/wareneingang';

const haendler = vi.fn();
const lieferungen = vi.fn();
const nummern = vi.fn();
vi.mock('@/lib/db/einkauf', () => ({
  listGrosshaendler: (...a: unknown[]) => haendler(...a),
  lieferungenFuerArtikel: (...a: unknown[]) => lieferungen(...a),
}));
vi.mock('@/lib/db/bestellungen', () => ({ bestellNummern: (...a: unknown[]) => nummern(...a) }));

const haengt = () => new Promise(() => undefined);
const GH = [{ id: 'g1', name: 'Holter', active: true }];
const BESTELLT = { anforderungen: [], posten: [{ id: 'p1', menge: 5, einheit: 'Stk', supplierId: 'g1', bestelltAm: 1, bestellungId: 'b1' }], geliefert: [] };

beforeEach(() => {
  vi.useFakeTimers();
  haendler.mockReset().mockResolvedValue(GH);
  lieferungen.mockReset().mockResolvedValue(BESTELLT);
  nummern.mockReset().mockResolvedValue(new Map([['b1', 'BE-2026-0003']]));
});
afterEach(() => vi.useRealTimers());

/** Was nach der Obergrenze da ist — `undefined`, wenn noch gewartet wird. */
async function nachDerFrist() {
  let da: Awaited<ReturnType<typeof eingangVorbereiten>> | undefined;
  void eingangVorbereiten('perl', 'm1').then((a) => { da = a; });
  await vi.advanceTimersByTimeAsync(EINGANG_WARTET_MS - 1);
  expect(da).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  return da;
}

describe('Was der Wareneingang vor dem Öffnen holt', () => {
  it('hängen die Bestellungen, öffnet er mit den Großhändlern und sagt, was fehlt', async () => {
    lieferungen.mockImplementation(haengt);
    expect(await nachDerFrist()).toMatchObject({ haendler: GH, bestellungen: [], fehlen: true });
  });

  it('hängen nur die Nummern, stehen die Bestellungen trotzdem da — die Frist gilt für alles zusammen', async () => {
    nummern.mockImplementation(haengt);
    const a = await nachDerFrist();
    expect(a).toMatchObject({ haendler: GH, fehlen: false });
    expect(a!.bestellungen).toHaveLength(1);
    expect(a!.nummern.size).toBe(0);
  });

  it('bleibt gleich: ist alles da, wartet niemand, und kein Wecker bleibt stehen', async () => {
    const a = await eingangVorbereiten('perl', 'm1');
    expect(a.nummern.get('b1')).toBe('BE-2026-0003');
    expect(a.fehlen).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bleibt gleich: ein Fehler hält den Eingang nicht auf', async () => {
    haendler.mockRejectedValue(new Error('weg'));
    lieferungen.mockRejectedValue(new Error('weg'));
    expect(await eingangVorbereiten('perl', 'm1')).toMatchObject({ haendler: [], bestellungen: [], fehlen: true });
  });
});
