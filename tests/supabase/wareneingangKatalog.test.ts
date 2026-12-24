/**
 * M-8 (Durchsicht 23.11.2026, Paket 6): DER WARENEINGANG FINDET JEDEN
 * KATALOGARTIKEL.
 *
 * Die Artikelwahl des Wareneingangs sucht im ganzen Katalog
 * (`katalog_suchen`, Filter „eingang“) — auch über die Nummer eines
 * Großhändlers. Ausgenommen sind nur ausgelaufene Artikel, die das Lager
 * nicht führt; ausgelaufene Lagerartikel bleiben wählbar (Restlieferung).
 * Ein Eingang auf einen Katalogartikel führt ihn danach im Lager.
 *
 * Gegenprobe: ohne 20261130060700 weist `katalog_suchen` den Filter
 * „eingang“ ab (22023); die Lagerliste kennt den Katalogartikel nicht.
 *
 * Gleich bleibt: die übrigen Filter von `katalog_suchen`; die Lagerliste
 * (Inventur und Umlagern wählen dort) zeigt nur Lagerartikel.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { katalogSeite, lagerEingang, lagerListe } from '@/lib/db/pg/materials';

const A = 'p6-eingang';
let lager: Konto;
const neu = randomUUID();
const altLager = randomUUID();
const altKatalog = randomUUID();
const gefuehrt = randomUUID();

const art = (id: string, name: string, p: Record<string, unknown>) => ({
  id, company_id: A, name, unit: 'Stk', stock: 0, lagerartikel: false, ausgelaufen: false, ausgelaufen_von_hand: false, ...p,
});

beforeAll(async () => {
  await betriebAnlegen(A);
  lager = await konto(A, 'Verwaltung', 'p6eglager');
  const { error } = await admin.from('materials').insert([
    art(neu, 'Absperrventil 25', { article_number: 'AV25' }),
    art(altLager, 'Absperrventil alt im Lager', { lagerartikel: true, ausgelaufen: true, ausgelaufen_von_hand: true }),
    art(altKatalog, 'Absperrventil alt nur Katalog', { ausgelaufen: true, ausgelaufen_von_hand: true }),
    art(gefuehrt, 'Absperrventil geführt', { lagerartikel: true, stock: 4 }),
  ]);
  if (error) throw new Error(error.message);
  clientEinreichen(lager.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('M-8: die Wahl des Wareneingangs', () => {
  it('findet Katalogartikel und ausgelaufene Lagerartikel — nicht ausgelaufene reine Katalogartikel', async () => {
    const { zeilen, gesamt } = await katalogSeite(A, 'Absperrventil', 20, { fuerEingang: true });
    expect(zeilen.map((m) => m.name)).toEqual(['Absperrventil 25', 'Absperrventil alt im Lager', 'Absperrventil geführt']);
    expect(gesamt).toBe(3);
  });

  it('Gleichbleiben: die Lagerliste zeigt nur Lagerartikel', async () => {
    const l = await lagerListe({ begriff: 'Absperrventil', reihenfolge: 'name', anzahl: 20, grenze: 5 });
    expect(l.zeilen.map((m) => m.name)).toEqual(['Absperrventil alt im Lager', 'Absperrventil geführt']);
  });

  it('Gleichbleiben: die übrigen Filter von katalog_suchen', async () => {
    const aktiv = await lager.client.rpc('katalog_suchen', { p_begriff: 'Absperrventil', p_anzahl: 20, p_filter: 'aktiv' });
    expect(((aktiv.data as { zeilen: Array<{ name: string }> }).zeilen).map((z) => z.name))
      .toEqual(['Absperrventil 25', 'Absperrventil geführt']);
    const alle = await lager.client.rpc('katalog_suchen', { p_begriff: 'Absperrventil', p_anzahl: 20, p_filter: 'alle' });
    expect(((alle.data as { zeilen: unknown[] }).zeilen)).toHaveLength(4);
  });

  it('ein Eingang auf den Katalogartikel führt ihn im Lager', async () => {
    expect(await lagerEingang({ materialId: neu, menge: 50, lieferant: 'Frauenthal' })).toBe(50);
    const { data } = await admin.from('materials').select('lagerartikel, stock').eq('id', neu).single();
    expect(data).toEqual({ lagerartikel: true, stock: 50 });
    const l = await lagerListe({ begriff: 'AV25', reihenfolge: 'name', anzahl: 20, grenze: 5 });
    expect(l.zeilen.map((m) => m.name)).toEqual(['Absperrventil 25']);
  });
});
