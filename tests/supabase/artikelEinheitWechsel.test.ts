/**
 * M-3 (Durchsicht 23.11.2026, Paket 6; entschieden E-F15): DIE EINHEIT
 * EINES ARTIKELS ÄNDERT SICH NICHT STILL, WÄHREND BESTAND UND BEZÜGE IN DER
 * ALTEN STEHEN.
 *
 * Nachgestellt im Prüfbericht: als Verwaltung `update materials set unit`
 * bei Bestand 20, Mindestmenge 5, Verkaufspreis 42,50 → „20 Stg“ wird
 * „20 m“; der Katalogimport ebenso, und der Laufbericht sagt nichts.
 *
 * E-F15: VON HAND eine Rückfrage mit den Zahlen (eigene Funktion
 * `artikel_einheit_aendern`, zweiter Aufruf mit dem Stand der Rückfrage);
 * HART ABGEWIESEN nur der stille Weg — ein direktes Update (eine ältere
 * App) und der Import. Der Import lässt die Einheit stehen, meldet es im
 * Laufbericht und hält den Einkaufspreis dieser Zeile zurück (sonst stünde
 * der Preis je Meter an einem Artikel, der in Stangen zählt).
 *
 * Gegenprobe: ohne 20261130060500 geht das direkte Update durch, die
 * Funktion fehlt, und der Import ändert Einheit und Preis.
 *
 * Gleich bleibt: ohne Bestand und Bezug ändert sich die Einheit wie bisher
 * (direkt und über den Import); neue Artikel bekommen ihre Einheit aus der
 * Datei; „stk“ wird „Stk“; ein Importlauf mit abweichender Einheit läuft
 * durch; andere Felder eines Artikels mit Bestand lassen sich weiter ändern.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import * as dn from '@/lib/db/pg/datanorm';
import { clientEinreichen } from '@/lib/db/pg/kern';

const A = 'p6-einheitwechsel';
let chefin: Konto;
let verwaltung: Konto;
let monteur: Konto;
const rohr = randomUUID();
const muffe = randomUUID();
const isolierung = randomUUID();

const unit = async (id: string) => (await admin.from('materials').select('unit').eq('id', id).single()).data?.unit;

type Antwort = { ergebnis: string; gruende?: string[]; hinweise?: string[]; stand?: string; alt?: string; neu?: string };
async function aendern(k: Konto, id: string, einheit: string, stand?: string): Promise<Antwort> {
  const { data, error } = await k.client.rpc('artikel_einheit_aendern', {
    p_material: id, p_einheit: einheit, ...(stand ? { p_stand: stand } : {}),
  });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data as Antwort;
}

let lfd = 0;
const zeile = (extra: Partial<dn.DatanormZeile> = {}): dn.DatanormZeile => ({
  zeile: ++lfd, artikelnummer: `EW-${lfd}`, name: 'Artikel', einheit: 'Stk', preis: 10, preisArt: 'netto',
  verarbeitung: 'neu', ...extra,
});
async function einspielen(lieferant: string, zeilen: dn.DatanormZeile[]) {
  const lauf = await dn.laufAnlegen(A, lieferant, 'katalog.001', 'cp850', { artikel: zeilen.length }, chefin.client);
  await dn.zeilenSchicken(A, lauf, zeilen, undefined, chefin.client);
  return dn.uebernehmen(lauf, chefin.client);
}
async function stamm(nummer: string) {
  const { data } = await admin.from('materials').select('id, unit, stock').eq('company_id', A).eq('article_number', nummer).single();
  const { data: ek } = await admin.from('material_einkaufspreise').select('einkaufspreis').eq('material_id', data!.id).maybeSingle();
  return { unit: data!.unit as string, stock: Number(data!.stock), ek: ek ? Number(ek.einkaufspreis) : null };
}

beforeAll(async () => {
  await betriebAnlegen(A);
  chefin = await konto(A, 'Geschäftsführung', 'p6ewchef');
  verwaltung = await konto(A, 'Verwaltung', 'p6ewverw');
  monteur = await konto(A, 'Mitarbeiter', 'p6ewmont');
  const { error } = await admin.from('materials').insert([
    { id: rohr, company_id: A, name: 'Kupferrohr 22', unit: 'Stg', stock: 20, lagerartikel: true, mindestmenge: 5, verkaufspreis: 42.5 },
    { id: muffe, company_id: A, name: 'Muffe 22', unit: 'Stk', stock: 0, lagerartikel: false },
    // Mit falschem Wort angelegt: 12 sind Meter, nicht Stück.
    { id: isolierung, company_id: A, name: 'Isolierung 22', unit: 'Stk', stock: 12, lagerartikel: true },
  ]);
  if (error) throw new Error(error.message);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('M-3: der stille Weg wird abgewiesen', () => {
  it('ein direktes Update der Einheit bei Bestand: abgewiesen, mit den Zahlen', async () => {
    const { error } = await verwaltung.client.from('materials').update({ unit: 'm' }).eq('id', rohr);
    expect(error?.code).toBe('23514');
    expect(error?.message).toMatch(/20 Stg im Lager/);
    expect(await unit(rohr)).toBe('Stg');
  });

  it('Gleichbleiben: andere Felder eines Artikels mit Bestand ändern sich wie bisher (die Einheit unverändert mitgeschickt)', async () => {
    const { error } = await verwaltung.client.from('materials').update({ name: 'Kupferrohr 22 mm', unit: 'Stg' }).eq('id', rohr);
    expect(error).toBeNull();
  });

  it('Gleichbleiben: ohne Bestand und Bezug ändert sich die Einheit direkt; „stk“ wird „Stk“', async () => {
    const set = await verwaltung.client.from('materials').update({ unit: 'Set' }).eq('id', muffe);
    expect(set.error).toBeNull();
    expect(await unit(muffe)).toBe('Set');
    const klein = await verwaltung.client.from('materials').update({ unit: 'stk' }).eq('id', muffe);
    expect(klein.error).toBeNull();
    expect(await unit(muffe)).toBe('Stk');
  });
});

describe('M-3: von Hand mit Rückfrage (E-F15)', () => {
  let stand: string;

  it('der erste Aufruf ändert nichts und nennt die Zahlen', async () => {
    const r = await aendern(verwaltung, rohr, 'm');
    expect(r.ergebnis).toBe('rueckfrage');
    expect(r).toMatchObject({ alt: 'Stg', neu: 'm' });
    expect(r.gruende).toContain('20 Stg im Lager');
    expect(r.hinweise?.join(' | ')).toMatch(/Mindestmenge 5 Stg/);
    expect(r.hinweise?.join(' | ')).toMatch(/Verkaufspreis 42,50 € je Stg/);
    expect(await unit(rohr)).toBe('Stg');
    stand = r.stand!;
  });

  it('hat sich inzwischen etwas geändert, fragt er neu — mit den neuen Zahlen', async () => {
    await admin.from('materials').update({ stock: 21 }).eq('id', rohr);
    const r = await aendern(verwaltung, rohr, 'm', stand);
    expect(r.ergebnis).toBe('rueckfrage');
    expect(r.gruende).toContain('21 Stg im Lager');
    expect(await unit(rohr)).toBe('Stg');
    stand = r.stand!;
  });

  it('mit dem Stand der Rückfrage ändert er die Einheit; der Bestand bleibt als Zahl', async () => {
    const r = await aendern(verwaltung, rohr, 'm', stand);
    expect(r.ergebnis).toBe('geaendert');
    const { data } = await admin.from('materials').select('unit, stock').eq('id', rohr).single();
    expect(data).toEqual({ unit: 'm', stock: 21 });
  });

  it('ein falsches Wort lässt sich so berichtigen, ohne den Bestand auf null zu setzen', async () => {
    const r = await aendern(verwaltung, isolierung, 'm');
    expect(r.gruende).toContain('12 Stk im Lager');
    expect((await aendern(verwaltung, isolierung, 'm', r.stand)).ergebnis).toBe('geaendert');
    expect(await unit(isolierung)).toBe('m');
  });

  it('ohne Bestand und Bezug ändert die Funktion ohne Rückfrage; dieselbe Einheit ändert nichts', async () => {
    expect((await aendern(verwaltung, muffe, 'Paar')).ergebnis).toBe('geaendert');
    expect(await unit(muffe)).toBe('Paar');
    expect((await aendern(verwaltung, muffe, 'pa')).ergebnis).toBe('unveraendert');
  });

  it('der Monteur darf das nicht', async () => {
    await expect(aendern(monteur, muffe, 'Stk')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('M-3: der Import lässt die Einheit stehen, wenn etwas in der alten steht', () => {
  it('meldet es, hält den Einkaufspreis zurück — und der Lauf läuft durch', async () => {
    const lieferant = await (async () => { clientEinreichen(chefin.client); return dn.lieferantAnlegen(A, 'Alpha'); })();
    await einspielen(lieferant, [
      zeile({ artikelnummer: 'EW-ROHR', name: 'Rohr 28', einheit: 'Stg', preis: 40 }),
      zeile({ artikelnummer: 'EW-LEER', name: 'Bogen 28', einheit: 'Stk', preis: 3 }),
    ]);
    // Rohr 28 kommt ins Lager; Bogen 28 hat nichts.
    const rohr28 = (await admin.from('materials').select('id').eq('company_id', A).eq('article_number', 'EW-ROHR').single()).data!.id;
    await admin.from('materials').update({ stock: 15, lagerartikel: true }).eq('id', rohr28);

    const bericht = await einspielen(lieferant, [
      zeile({ artikelnummer: 'EW-ROHR', name: 'Rohr 28', einheit: 'm', preis: 8.5 }),
      zeile({ artikelnummer: 'EW-LEER', name: 'Bogen 28', einheit: 'Set', preis: 5 }),
      zeile({ artikelnummer: 'EW-NEU', name: 'T-Stück 28', einheit: 'stk', preis: 4 }),
    ]);
    expect(bericht).toMatchObject({ angelegt: 1, einheitNichtUebernommen: 1, einheitNichtUebernommenArtikel: ['Rohr 28'] });
    // Mit Bestand: Einheit und Einkaufspreis bleiben; der Lieferantenartikel kennt die neue Einheit.
    expect(await stamm('EW-ROHR')).toEqual({ unit: 'Stg', stock: 15, ek: 40 });
    const { data: la } = await admin.from('lieferantenartikel').select('einheit').eq('company_id', A).eq('lieferanten_nr', 'EW-ROHR').single();
    expect(la?.einheit).toBe('m');
    // Ohne Bestand und Bezug: wie bisher — Einheit und Preis wechseln zusammen.
    expect(await stamm('EW-LEER')).toEqual({ unit: 'Set', stock: 0, ek: 5 });
    // Neue Artikel bekommen ihre Einheit aus der Datei, geglättet.
    expect(await stamm('EW-NEU')).toMatchObject({ unit: 'Stk', ek: 4 });
  });
});
