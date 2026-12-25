/**
 * M-5 (Durchsicht 23.11.2026): Verkaufspreise folgen dem Einkauf — auf
 * Vorschlag, und nur die gerechneten. Ein von Hand gesetzter Preis bleibt.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'vk-folgt';
let lager: Konto;
let chefin: Konto;
let monteur: Konto;
let fremd: Konto;

async function artikel(werte: Record<string, unknown>, betrieb = BETRIEB): Promise<string> {
  const { data, error } = await admin.from('materials')
    .insert({ company_id: betrieb, name: 'Artikel', unit: 'Stk', ...werte }).select('id').single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}
const stand = async (id: string) => {
  const { data } = await admin.from('materials').select('verkaufspreis, verkaufspreis_kalkuliert').eq('id', id).single();
  const d = data as { verkaufspreis: number; verkaufspreis_kalkuliert: boolean };
  return { preis: Number(d.verkaufspreis), kalkuliert: d.verkaufspreis_kalkuliert };
};
const einkauf = (id: string, preis: number) =>
  admin.from('material_einkaufspreise').upsert({ company_id: BETRIEB, material_id: id, einkaufspreis: preis }, { onConflict: 'material_id' });
interface Vorschau {
  gesamt: number; vonProzent: number | null; bisProzent: number | null; stand: string; feste: number; einheitWeicht: number;
  zeilen: { id: string; alt: number; neu: number; prozent: number }[];
}
async function vorschau(feste = false, k = chefin): Promise<Vorschau> {
  const { data, error } = await k.client.rpc('verkaufspreise_abweichend', { p_feste: feste, p_von: 0, p_anzahl: 50 });
  if (error) throw new Error(error.message);
  return data as Vorschau;
}

beforeAll(async () => {
  for (const b of [BETRIEB, 'vk-folgt-b']) {
    await betriebAnlegen(b);
    const { error } = await admin.from('companies')
      .update({ rates: { fach: 70, helper: 48, materialaufschlag: { standard: 25, warengruppen: { '1201': 40 } } } }).eq('id', b);
    if (error) throw new Error(error.message);
  }
  lager = await konto(BETRIEB, 'Verwaltung', 'vklager');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'vkmont');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'vkgf');
  fremd = await konto('vk-folgt-b', 'Geschäftsführung', 'vkfremd');
}, 60_000);

beforeEach(async () => {
  await admin.from('materials').delete().eq('company_id', BETRIEB);
});

/** Ein Artikel, dessen Preis die App gerechnet hat: Einkauf 10 → 12,50. */
async function kalkulierter(werte: Record<string, unknown> = {}): Promise<string> {
  const id = await artikel({ einkaufspreis: 10, ...werte });
  expect((await chefin.client.rpc('verkaufspreise_vorschlagen')).error).toBeNull();
  return id;
}

describe('der Merker', () => {
  it('„Verkaufspreise vorschlagen“ merkt „kalkuliert“, ein Altpreis gilt als fest', async () => {
    const alt = await artikel({ name: 'Alt', verkaufspreis: 19.9, einkaufspreis: 10 });
    const neu = await kalkulierter();
    expect(await stand(neu)).toEqual({ preis: 12.5, kalkuliert: true });
    expect(await stand(alt)).toEqual({ preis: 19.9, kalkuliert: false });
  });

  it('die Katalogbearbeitung macht einen geänderten Preis fest — ein anderes Feld nicht', async () => {
    const id = await kalkulierter();
    await lager.client.from('materials').update({ name: 'Umbenannt', verkaufspreis: 12.5 }).eq('id', id);
    expect((await stand(id)).kalkuliert).toBe(true);
    await lager.client.from('materials').update({ verkaufspreis: 13 }).eq('id', id);
    expect(await stand(id)).toEqual({ preis: 13, kalkuliert: false });
    // Von Hand lässt sich der Merker nicht setzen, ihn setzt nur die Rechnung.
    await lager.client.from('materials').update({ verkaufspreis_kalkuliert: true }).eq('id', id);
    expect((await stand(id)).kalkuliert).toBe(false);
  });

  it('der Rücklauf aus der Sicherung bringt den Merker mit', async () => {
    const id = await artikel({ verkaufspreis: 12.5, verkaufspreis_kalkuliert: true });
    expect((await stand(id)).kalkuliert).toBe(true);
  });
});

describe('Vorschau und Nachziehen', () => {
  it('kalkuliert folgt, fest bleibt; die Vorschau ändert nichts', async () => {
    const a = await kalkulierter({ name: 'Bogen' });
    const b = await kalkulierter({ name: 'Fitting', warengruppe: '1201' });
    const fest = await artikel({ name: 'Ventil', einkaufspreis: 10, verkaufspreis: 30 });
    await einkauf(a, 12);
    await einkauf(b, 9);
    const v = await vorschau();
    expect(v).toMatchObject({ gesamt: 2, vonProzent: -10, bisProzent: 20, feste: 1, einheitWeicht: 0 });
    expect(v.zeilen.map((z) => [z.id, z.alt, z.neu])).toEqual([[a, 12.5, 15], [b, 14, 12.6]]);
    expect((await stand(a)).preis).toBe(12.5);

    const { data, error } = await chefin.client.rpc('verkaufspreise_nachziehen', { p_stand: v.stand });
    expect(error).toBeNull();
    expect(data).toEqual({ ergebnis: 'gesetzt', gesetzt: 2 });
    expect(await stand(a)).toEqual({ preis: 15, kalkuliert: true });
    expect(await stand(b)).toEqual({ preis: 12.6, kalkuliert: true });
    expect(await stand(fest)).toEqual({ preis: 30, kalkuliert: false });
    expect((await vorschau()).gesamt).toBe(0);
  });

  it('ein fester Preis folgt nur, wenn er ausdrücklich gewählt ist — danach gilt er als kalkuliert', async () => {
    const fest = await artikel({ name: 'Ventil', einkaufspreis: 10, verkaufspreis: 30 });
    const anderer = await artikel({ name: 'Hahn', einkaufspreis: 10, verkaufspreis: 20 });
    expect((await vorschau(true)).zeilen.map((z) => z.id)).toEqual([fest, anderer]);
    await chefin.client.rpc('verkaufspreise_nachziehen', { p_ids: [fest] });
    expect(await stand(fest)).toEqual({ preis: 12.5, kalkuliert: true });
    expect(await stand(anderer)).toEqual({ preis: 20, kalkuliert: false });
  });

  it('ändert sich dazwischen ein Preis, geschieht nichts', async () => {
    const a = await kalkulierter();
    await einkauf(a, 12);
    const v = await vorschau();
    await einkauf(a, 14);
    const { data } = await chefin.client.rpc('verkaufspreise_nachziehen', { p_stand: v.stand });
    expect(data).toEqual({ ergebnis: 'veraltet', gesetzt: 0 });
    expect((await stand(a)).preis).toBe(12.5);
    // Ohne Stand und ohne Auswahl ebenso: bestätigt wird nur, was jemand gesehen hat.
    expect((await chefin.client.rpc('verkaufspreise_nachziehen', {})).data).toMatchObject({ ergebnis: 'veraltet' });
  });

  it('liefert der Großhändler in anderer Einheit, wird der Artikel genannt, nicht nachgezogen', async () => {
    const a = await kalkulierter({ unit: 'Stg' });
    await einkauf(a, 12);
    const { data: s } = await admin.from('suppliers').insert({ company_id: BETRIEB, name: `Holter ${Date.now()}` }).select('id').single();
    const { error } = await admin.from('lieferantenartikel').insert({
      company_id: BETRIEB, supplier_id: (s as { id: string }).id, lieferanten_nr: 'H1', bezeichnung: 'Rohr', einheit: 'm',
      material_id: a, zuordnung: 'automatisch',
    });
    expect(error).toBeNull();
    const v = await vorschau();
    expect(v).toMatchObject({ gesamt: 0, einheitWeicht: 1 });
    await chefin.client.rpc('verkaufspreise_nachziehen', { p_ids: [a] });
    expect((await stand(a)).preis).toBe(12.5);
  });

  it('ohne Aufschlag oder Einkaufspreis und bei ausgelaufenen Artikeln: nichts', async () => {
    const a = await kalkulierter();
    await einkauf(a, 12);
    await admin.from('materials').update({ ausgelaufen: true }).eq('id', a);
    expect((await vorschau()).gesamt).toBe(0);
  });
});

describe('Rechte', () => {
  it('nur, wer die Einkaufspreise sieht — und nur im eigenen Betrieb', async () => {
    for (const k of [lager, monteur]) {
      expect((await k.client.rpc('verkaufspreise_abweichend')).error?.message).toMatch(/Einkaufspreise sieht/);
      expect((await k.client.rpc('verkaufspreise_nachziehen', { p_ids: [] })).error?.message).toMatch(/Einkaufspreise sieht/);
    }
    const a = await kalkulierter();
    await einkauf(a, 12);
    expect((await vorschau(false, fremd)).gesamt).toBe(0);
    await fremd.client.rpc('verkaufspreise_nachziehen', { p_ids: [a] });
    expect((await stand(a)).preis).toBe(12.5);
  });

  it('bleibt gleich: „vorschlagen“ setzt nur, wo keiner steht', async () => {
    const a = await kalkulierter();
    await einkauf(a, 12);
    const { data } = await chefin.client.rpc('verkaufspreise_vorschlagen');
    expect((data as { gesetzt: number }).gesetzt).toBe(0);
    expect((await stand(a)).preis).toBe(12.5);
  });
});
