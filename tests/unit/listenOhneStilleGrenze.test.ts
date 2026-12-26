/**
 * Drei Stellen der Einkaufsliste, an denen eine feste Zahl still abschnitt
 * oder in eine Sackgasse führte (Plan 4.10 Nr. 45, Paket 28).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc, bereiche, bestand } = vi.hoisted(() => ({
  rpc: vi.fn(),
  bereiche: [] as [string, number, number][],
  bestand: { suppliers: 0, einkauf_posten: 0 } as Record<string, number>,
}));

vi.mock('@/lib/supabase', () => {
  const client = {
    rpc,
    from: (tabelle: string) => {
      const bauer: Record<string, unknown> = {
        range: (von: number, bis: number) => {
          bereiche.push([tabelle, von, bis]);
          const gesamt = bestand[tabelle] ?? 0;
          const zeilen = Array.from({ length: Math.max(0, Math.min(bis + 1, gesamt) - von) }, (_, i) => ({ id: `z${von + i}`, name: `Nr. ${von + i}` }));
          return Promise.resolve({ data: zeilen, error: null, count: gesamt });
        },
      };
      for (const m of ['select', 'eq', 'is', 'not', 'order', 'limit', 'filter']) bauer[m] = () => bauer;
      return bauer;
    },
  };
  return { supabaseClient: () => client };
});

import { listGrosshaendler, listLagerPosten } from '@/lib/db/pg/einkauf';
import { bestellvorschlaegeUebernehmen } from '@/lib/db/pg/materialdeckung';

beforeEach(() => {
  rpc.mockReset();
  bereiche.length = 0;
});

describe('Listen kommen ganz', () => {
  it('auch der 1.201. Großhändler und Posten ist dabei', async () => {
    bestand.suppliers = 1201;
    bestand.einkauf_posten = 1201;
    expect(await listGrosshaendler('b1')).toHaveLength(1201);
    expect(await listLagerPosten('b1')).toHaveLength(1201);
  });

  it('eine kleine Liste kostet weiter eine Abfrage', async () => {
    bestand.suppliers = 12;
    expect(await listGrosshaendler('b1')).toHaveLength(12);
    expect(bereiche).toHaveLength(1);
  });
});

describe('Bestellvorschläge übernehmen', () => {
  const posten = (n: number) => Array.from({ length: n }, (_, i) => ({ materialId: `m${i}`, menge: 1, lieferantId: null, erwartet: 1 }));
  type Befehl = { p_befehl: { vorgang: string; posten: { artikel: string }[] } };

  it('mehr als 500 gehen in mehreren Befehlen, jeder mit eigener Kennung; das Ergebnis ist die Summe', async () => {
    rpc.mockImplementation((_n: string, a: Befehl) => Promise.resolve({
      data: { angelegt: a.p_befehl.posten.slice(1).map((p) => p.artikel), uebersprungen: [{ name: a.p_befehl.posten[0].artikel }], veraltet: [] },
      error: null,
    }));
    const r = await bestellvorschlaegeUebernehmen('v1', posten(1100));
    const befehle = rpc.mock.calls.map((c) => (c[1] as Befehl).p_befehl);
    expect(befehle.map((b) => b.posten.length)).toEqual([500, 500, 100]);
    expect(new Set(befehle.map((b) => b.vorgang)).size).toBe(3);
    expect(befehle.flatMap((b) => b.posten.map((p) => p.artikel))).toEqual(posten(1100).map((p) => p.materialId));
    expect(r).toEqual({ angelegt: 1097, uebersprungen: ['m0', 'm500', 'm1000'], veraltet: [] });
  });

  it('bis 500 bleibt es ein Befehl mit der Kennung der Ansicht', async () => {
    rpc.mockResolvedValue({ data: { angelegt: ['a'], uebersprungen: [], veraltet: [] }, error: null });
    await bestellvorschlaegeUebernehmen('v1', posten(500));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect((rpc.mock.calls[0][1] as Befehl).p_befehl.vorgang).toBe('v1');
  });

  it('scheitert ein Befehl, geht kein weiterer hinaus und der Grund kommt an', async () => {
    rpc.mockResolvedValueOnce({ data: { angelegt: [] }, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'kein Netz' } });
    await expect(bestellvorschlaegeUebernehmen('v1', posten(1400))).rejects.toThrow('kein Netz');
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
