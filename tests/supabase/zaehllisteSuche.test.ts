/**
 * N-M-2 (Durchsicht 23.11.2026, Paket 6): DIE SUCHE DER ZÄHLLISTE NIMMT
 * `%`, `_` UND `\` WÖRTLICH — WIE DIE LAGERLISTE.
 *
 * `inventur_anlegen` suchte mit `ilike '%' || suche || '%'`: „%“ traf jeden
 * Artikel, „_“ jedes Zeichen. `lager_liste` sucht ohne Muster
 * (`strpos(lower(…), begriff) > 0`); dieselbe Suche jetzt hier.
 *
 * Gegenprobe: ohne 20261130060300 bekommt die Liste für „%“ und für „_“
 * mehr Artikel als die, die das Zeichen tragen.
 *
 * Gleich bleibt: eine Suche ohne diese Zeichen trifft dieselben Artikel wie
 * bisher (ohne Rücksicht auf Groß- und Kleinschreibung, auch über die
 * Artikelnummer). Die Lagerliste bleibt unberührt.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { inventurAnlegen, inventurVerwerfen } from '@/lib/db/pg/inventur';
import { clientEinreichen } from '@/lib/db/pg/kern';

const A = 'p6-zaehlsuche';
let verwaltung: Konto;

async function namenFuer(suche: string): Promise<string[]> {
  const r = await inventurAnlegen({ ort: '', umfang: 'bestand', suche });
  const { data } = await admin.from('inventur_zeilen').select('material_id').eq('inventur_id', r.id);
  const ids = (data ?? []).map((z) => z.material_id as string);
  const { data: m } = await admin.from('materials').select('name').in('id', ids);
  await inventurVerwerfen(r.id);
  return (m ?? []).map((x) => x.name as string).sort();
}

beforeAll(async () => {
  await betriebAnlegen(A);
  verwaltung = await konto(A, 'Verwaltung', 'p6zsverw');
  const { error } = await admin.from('materials').insert([
    { company_id: A, name: 'Silikon 100% weiß', unit: 'Stk', stock: 3, lagerartikel: true },
    { company_id: A, name: 'Rohr_22', unit: 'm', stock: 6, lagerartikel: true },
    { company_id: A, name: 'Bogen\\90', unit: 'Stk', stock: 2, lagerartikel: true },
    { company_id: A, name: 'Kugelhahn', article_number: 'KH%12', unit: 'Stk', stock: 1, lagerartikel: true },
  ]);
  if (error) throw new Error(error.message);
  clientEinreichen(verwaltung.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('N-M-2: die Zählliste sucht wörtlich', () => {
  it('„%“ trifft nur, was das Zeichen im Namen oder in der Artikelnummer trägt', async () => {
    expect(await namenFuer('%')).toEqual(['Kugelhahn', 'Silikon 100% weiß']);
  });

  it('„_“ trifft nur „Rohr_22“', async () => {
    expect(await namenFuer('_')).toEqual(['Rohr_22']);
  });

  it('„\\“ trifft nur „Bogen\\90“', async () => {
    expect(await namenFuer('\\')).toEqual(['Bogen\\90']);
  });

  it('Gleichbleiben: ohne diese Zeichen wie bisher — Groß-/Kleinschreibung egal, auch über die Artikelnummer', async () => {
    expect(await namenFuer('ROHR')).toEqual(['Rohr_22']);
    expect(await namenFuer('kh')).toEqual(['Kugelhahn']);
    expect(await namenFuer('WEISS'.toLowerCase().replace('ss', 'ß'))).toEqual(['Silikon 100% weiß']);
  });
});
