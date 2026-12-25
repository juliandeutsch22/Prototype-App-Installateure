/**
 * M-9 (Paket 25): DIE BESTELLUNG BEIM GROSSHÄNDLER ALS BELEG
 * (`20261230070000_bestellungen.sql`) — echte Datenbank, samt Versand über die
 * Edge Function `beleg-mail`.
 *
 * GEGENPROBE: ohne die Migration gibt es keinen Beleg — „Als bestellt
 * markieren“ setzt nur ein Datum. Die Fälle „Gleichbleiben“ sind vorher grün.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, ANON, API, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { alsBestelltMarkieren, bestellungStornieren, geliefert, lieferterminSetzen, teillieferung } from '@/lib/db/pg/einkauf';
import {
  bestellNummern, bestellungAnlegen, bestellungenListe, bestellungLaden, bestellungTerminSetzen, letzteLageranschrift,
  type NeueBestellung,
} from '@/lib/db/pg/bestellungen';
import type { EinkaufsZeile } from '@/features/orders/einkauf';

const A = 'p25-bestellung';
const B = 'p25-bestellung-b';
let lager: Konto;
let chef: Konto;
let max: Konto;
let fremd: Konto;
let hahn: string;
let haendler: string;
const JAHR = Number(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna', year: 'numeric' }).format(new Date()));

const als = (k: Konto) => clientEinreichen(k.client);
const muss = <T,>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

async function anforderung(menge: number, projekt = '2026-0147'): Promise<string> {
  const id = randomUUID();
  muss(await admin.from('material_orders').insert({
    id, company_id: A, material_id: hahn, material_name: 'Kugelhahn', quantity: menge, status: 'In Bearbeitung',
    transaction_type: 'order', user_id: max.uid, user_name: 'Max', project_number: projekt, beschaffung: 'einkauf', supplier_id: haendler,
  }).select('id'));
  return id;
}
async function posten(menge: number, name = 'Kugelhahn'): Promise<string> {
  return muss(await admin.from('einkauf_posten').insert({
    company_id: A, supplier_id: haendler, material_id: name === 'Kugelhahn' ? hahn : null, material_name: name, menge,
  }).select('id').single()).id as string;
}
const zeile = (menge: number, anforderungen: string[], p: string[] = [], rest: Partial<EinkaufsZeile> = {}): EinkaufsZeile => ({
  schluessel: 'x', bezeichnung: 'Kugelhahn', artikelnummer: 'KH-15', einheit: 'Stk', menge,
  kommissionen: ['2026-0147'], anforderungen, posten: p, anmerkungen: [], ...rest,
});
const bestelle = (zeilen: EinkaufsZeile[], rest: Partial<NeueBestellung> = {}) =>
  bestellungAnlegen({ vorgang: randomUUID(), supplierId: haendler, zeilen, lieferort: 'lager', ...rest });
async function angelegt(zeilen: EinkaufsZeile[], rest: Partial<NeueBestellung> = {}) {
  const r = await bestelle(zeilen, rest);
  if (r.art !== 'bestellt') throw new Error(`nicht bestellt: ${r.art}`);
  return r;
}
const anf = async (id: string) =>
  muss(await admin.from('material_orders').select('quantity, bestellt_am, geliefert_am, liefertermin, bestellung_id').eq('id', id).single());

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  lager = await konto(A, 'Verwaltung', 'p25blager');
  chef = await konto(A, 'Geschäftsführung', 'p25bchef');
  max = await konto(A, 'Mitarbeiter', 'p25bmax');
  fremd = await konto(B, 'Geschäftsführung', 'p25bfremd');
  hahn = muss(await admin.from('materials').insert({ company_id: A, name: 'Kugelhahn', unit: 'Stk', stock: 0, lagerartikel: true }).select('id').single()).id;
  haendler = muss(await admin.from('suppliers').insert({
    company_id: A, name: 'Frauenthal', customer_number: 'K-4711', contact_line: 'Herr Vertreter', bestell_email: 'bestellung@frauenthal.test',
  }).select('id').single()).id;
  muss(await admin.from('companies').update({ beleg_mail_antwort: 'buero@p25.test' }).eq('id', A).select('id'));
}, 120_000);
afterAll(() => clientEinreichen(null));

describe('Bestellt legt den Beleg an', () => {
  it('Nummer, Großhändler, Lieferort, Termine, Besteller und Zeilen — und die Zeilen hängen daran', async () => {
    als(lager);
    const a = await anforderung(3);
    const p = await posten(10);
    const s = await posten(0.3, 'Rohrschelle');
    const r = await angelegt([
      zeile(13, [a], [p], { kommissionen: ['2026-0147', 'Lager'], anmerkungen: ['bitte einzeln verpackt'] }),
      zeile(0.1 + 0.2, [], [s], { bezeichnung: 'Rohrschelle', artikelnummer: undefined, einheit: 'kg', kommissionen: ['Lager'] }),
    ], { lieferortText: 'Lagerweg 3, 4020 Linz', wunschtermin: '2099-01-05', liefertermin: '2099-01-07' });
    expect(r.nummer).toBe(`BE-${JAHR}-0001`);
    const b = await bestellungLaden(r.id);
    expect(b).toMatchObject({
      nummer: r.nummer, lieferantName: 'Frauenthal', lieferantKundennummer: 'K-4711', lieferantEmail: 'bestellung@frauenthal.test',
      lieferort: 'lager', lieferortText: 'Lagerweg 3, 4020 Linz', wunschtermin: '2099-01-05', bestaetigterTermin: '2099-01-07',
    });
    expect(b.bestellerName).toBeTruthy();
    expect(b.ausstellerStand).toBeTruthy();
    expect(b.zeilen.map((z) => [z.position, z.artikelnummer, z.bezeichnung, z.menge, z.einheit, z.kommissionen, z.anmerkung, z.offen])).toEqual([
      [1, 'KH-15', 'Kugelhahn', 13, 'Stk', ['2026-0147', 'Lager'], 'bitte einzeln verpackt', 13],
      [2, null, 'Rohrschelle', 0.3, 'kg', ['Lager'], null, 0.3],
    ]);
    expect(await anf(a)).toMatchObject({ bestellung_id: r.id, liefertermin: '2099-01-07', geliefert_am: null });
    expect((await anf(a)).bestellt_am).toBeTruthy();
    expect(await bestellNummern(A, [r.id])).toEqual(new Map([[r.id, r.nummer]]));
    expect(await letzteLageranschrift(A)).toBe('Lagerweg 3, 4020 Linz');
  });

  it('der Stand bleibt, wie er hinausging — auch wenn Stamm und Katalog sich ändern', async () => {
    als(lager);
    const r = await angelegt([zeile(2, [await anforderung(2)])]);
    muss(await admin.from('suppliers').update({ name: 'Frauenthal neu', customer_number: 'K-1' }).eq('id', haendler).select('id'));
    muss(await admin.from('materials').update({ name: 'Kugelhahn DN15' }).eq('id', hahn).select('id'));
    const b = await bestellungLaden(r.id);
    expect([b.lieferantName, b.lieferantKundennummer, b.zeilen[0]!.bezeichnung]).toEqual(['Frauenthal', 'K-4711', 'Kugelhahn']);
    muss(await admin.from('suppliers').update({ name: 'Frauenthal', customer_number: 'K-4711' }).eq('id', haendler).select('id'));
    muss(await admin.from('materials').update({ name: 'Kugelhahn' }).eq('id', hahn).select('id'));
    // Von Hand schreibt niemand an einem Beleg — auch die Geschäftsführung nicht.
    for (const k of [lager, chef]) {
      expect((await k.client.from('bestellungen').update({ nummer: 'X' }).eq('id', r.id)).error).not.toBeNull();
      expect((await k.client.from('bestellung_zeilen').delete().eq('bestellung_id', r.id)).error).not.toBeNull();
    }
    const a = await anforderung(1);
    expect((await chef.client.from('material_orders').update({ bestellung_id: r.id }).eq('id', a)).error?.message).toMatch(/setzt nur die Datenbank/);
  });

  it('lückenlos: ein abgewiesener und ein überholter Versuch verbrauchen keine Nummer, zwei zugleich bekommen verschiedene', async () => {
    als(lager);
    const vorher = (await bestellungLaden((await angelegt([zeile(1, [await anforderung(1)])])).id)).nummer;
    const nr = (n: string) => Number(n.split('-')[2]);
    const a = await anforderung(5);
    await expect(bestelle([zeile(5, [a], [], { bezeichnung: ' ' })])).rejects.toThrow();
    expect(await bestelle([zeile(4, [a])])).toEqual({ art: 'veraltet' });
    expect(await bestelle([zeile(10, [a, await anforderung(5, 'X')], [randomUUID()])])).toEqual({ art: 'veraltet' });
    expect((await anf(a)).bestellt_am).toBeNull();
    const [x, y] = await Promise.all([angelegt([zeile(5, [a])]), angelegt([zeile(2, [await anforderung(2)])])]);
    expect([nr(x.nummer), nr(y.nummer)].sort((m, n) => m - n)).toEqual([nr(vorher) + 1, nr(vorher) + 2]);
    // Dieselbe Zeile noch einmal: schon bestellt.
    expect(await bestelle([zeile(5, [a])])).toEqual({ art: 'veraltet' });
  });

  it('jedes Jahr beginnt neu, und ein zweiter Versuch mit derselben Kennung liefert denselben Beleg', async () => {
    als(lager);
    muss(await admin.from('number_counters').upsert({ company_id: A, art: 'bestellungen', jahr: JAHR - 1, stand: 77 }).select());
    const vorgang = randomUUID();
    const a = await anforderung(1);
    const erst = await bestelle([zeile(1, [a])], { vorgang });
    expect(await bestelle([zeile(1, [a])], { vorgang })).toEqual(erst);
    expect(erst).toMatchObject({ nummer: expect.stringMatching(new RegExp(`^BE-${JAHR}-00\\d\\d$`)) });
  });

  it('Baustelle braucht eine Angabe; Monteur und fremder Betrieb kommen nicht heran', async () => {
    als(lager);
    const a = await anforderung(1);
    await expect(bestelle([zeile(1, [a])], { lieferort: 'baustelle' })).rejects.toThrow(/An welche Baustelle/);
    const r = await angelegt([zeile(1, [a])], { lieferort: 'baustelle', lieferortText: 'Hauptstraße 5, 1010 Wien' });
    als(max);
    await expect(bestelle([zeile(1, [await anforderung(1)])])).rejects.toThrow(/Verwaltung oder die Leitung/);
    await expect(bestellungenListe(20)).rejects.toThrow(/Verwaltung und Leitung/);
    await expect(bestellungLaden(r.id)).rejects.toThrow(/gibt es hier nicht/);
    als(fremd);
    await expect(bestellungLaden(r.id)).rejects.toThrow(/gibt es hier nicht/);
    await expect(bestellungTerminSetzen(r.id, '2099-02-02')).rejects.toThrow(/gibt es hier nicht/);
    expect((await bestellungenListe(20)).gesamt).toBe(0);
    await expect(bestelle([zeile(1, [a])])).rejects.toThrow(/Großhändler gibt es im Betrieb nicht/);
  });
});

describe('Lieferung, Storno und Termin je Zeile', () => {
  it('Teillieferung: der Rest bleibt an derselben Bestellung, die Bewegung nennt die Nummer', async () => {
    als(lager);
    const a = await anforderung(10);
    const p = await posten(4);
    const r = await angelegt([zeile(14, [a], [p])]);
    expect(await teillieferung(a, 6, 10, 'LS-1')).toBe(true);
    expect(await teillieferung(p, 1, 4)).toBe(true);
    expect((await bestellungLaden(r.id)).zeilen[0]).toMatchObject({ menge: 14, geliefert: 7, offen: 7, storniert: 0 });
    const b = muss(await admin.from('lagerbewegungen').select('bezug').eq('company_id', A).ilike('bezug', `%${r.nummer}%`));
    expect(b.map((x) => x.bezug).sort()).toEqual([
      `Einkaufsliste · Anforderung Baustelle 2026-0147 · Bestellung ${r.nummer}`, `Einkaufsliste · fürs Lager · Bestellung ${r.nummer}`]);
    expect(await geliefert([a, p])).toBe(2);
    expect((await bestellungLaden(r.id)).zeilen[0]).toMatchObject({ geliefert: 14, offen: 0 });
  });

  it('Storno: am Beleg vermerkt mit Grund; die Zeile geht frei auf die nächste Bestellung', async () => {
    als(lager);
    const a = await anforderung(3);
    const p = await posten(2);
    const r = await angelegt([zeile(5, [a], [p])]);
    expect(await bestellungStornieren([a], 'nicht lieferbar')).toBe(1);
    expect((await bestellungLaden(r.id)).zeilen[0]).toMatchObject({ menge: 5, storniert: 3, offen: 2, stornoGrund: 'nicht lieferbar' });
    expect(await anf(a)).toMatchObject({ bestellt_am: null, bestellung_id: null });
    // Noch einmal dasselbe ändert nichts.
    expect(await bestellungStornieren([a], 'nicht lieferbar')).toBe(0);
    expect(await bestellungStornieren([p], 'zu teuer')).toBe(1);
    const z = (await bestellungLaden(r.id)).zeilen[0]!;
    expect([z.storniert, z.offen, z.stornoGrund]).toEqual([5, 0, 'nicht lieferbar; zu teuer']);
    const neu = await angelegt([zeile(3, [a])]);
    expect(neu.nummer).not.toBe(r.nummer);
    expect((await bestellungLaden(r.id)).zeilen[0]).toMatchObject({ storniert: 5, offen: 0 });
    const liste = await bestellungenListe(100, r.nummer);
    expect(liste).toMatchObject({ gesamt: 1, zeilen: [{ nummer: r.nummer, positionen: 1, offen: 0, storniert: 1 }] });
  });

  it('der bestätigte Termin gilt für alles, was noch kommt; eine Zeile darf abweichen', async () => {
    als(lager);
    const da = await anforderung(1);
    const offen = await anforderung(2);
    const p = await posten(1);
    const r = await angelegt([zeile(4, [da, offen], [p])]);
    await geliefert([da]);
    await bestellungTerminSetzen(r.id, '2099-03-01');
    await lieferterminSetzen([], [p], '2099-03-09');
    expect((await bestellungLaden(r.id)).bestaetigterTermin).toBe('2099-03-01');
    expect([(await anf(da)).liefertermin, (await anf(offen)).liefertermin]).toEqual([null, '2099-03-01']);
    expect(muss(await admin.from('einkauf_posten').select('liefertermin').eq('id', p).single()).liefertermin).toBe('2099-03-09');
  });

  it('die Liste findet nach Nummer, Artikel und Baustelle; Sonderzeichen suchen sich selbst', async () => {
    als(chef);
    const r = await angelegt([zeile(1, [await anforderung(1, 'Hauptstraße 9')], [], { kommissionen: ['Hauptstraße 9'] })]);
    expect((await bestellungenListe(20, 'hauptstraße 9')).zeilen.map((z) => z.nummer)).toEqual([r.nummer]);
    expect((await bestellungenListe(20, 'Rohrschelle')).gesamt).toBe(1);
    expect((await bestellungenListe(20, '%')).gesamt).toBe(0);
    const seite = await bestellungenListe(2);
    expect([seite.zeilen.length, seite.zeilen[0]!.nummer, seite.gesamt > 2]).toEqual([2, r.nummer, true]);
  });

  it('Gleichbleiben: ohne Beleg bestellt (ältere App, Altbestand) läuft es wie bisher bis „Geliefert“', async () => {
    als(lager);
    const a = await anforderung(2);
    expect(await alsBestelltMarkieren([a])).toEqual([a]);
    expect(await teillieferung(a, 1, 2)).toBe(true);
    expect(await bestellungStornieren([a], 'doch nicht')).toBe(1);
    expect(await alsBestelltMarkieren([a])).toEqual([a]);
    expect(await geliefert([a])).toBe(1);
    const b = muss(await admin.from('lagerbewegungen').select('bezug').eq('material_order_id', a));
    expect(b.map((x) => x.bezug)).toEqual(['Einkaufsliste · Anforderung Baustelle 2026-0147']);
  });
});

describe('Versand über „Belege per Mail“', () => {
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');
  const senden = async (k: Konto, beleg: string) => {
    const a = await fetch(`${API}/functions/v1/beleg-mail`, {
      method: 'POST', headers: { Authorization: `Bearer ${k.token}`, apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ art: 'bestellung', beleg, an: ['bestellung@frauenthal.test'], kopie: true, betreff: 'Bestellung', text: 'Anbei.', anhang: PDF }),
    });
    return { status: a.status, daten: await a.json() as { error?: string; versand?: string } };
  };

  it('die Verwaltung sendet, das Protokoll nennt Nummer und Anhang; stornierte und fremde gehen nicht hinaus', async () => {
    als(lager);
    const a = await anforderung(1);
    const r = await angelegt([zeile(1, [a])]);
    expect((await senden(lager, r.id)).status).toBe(200);
    const v = muss(await lager.client.from('beleg_versand').select('art, beleg_nummer, anhang_name, zustand, bestellung_id').eq('bestellung_id', r.id));
    expect(v).toEqual([{ art: 'bestellung', beleg_nummer: r.nummer, anhang_name: `Bestellung_${r.nummer}.pdf`, zustand: 'versendet', bestellung_id: r.id }]);
    expect((await senden(max, r.id)).status).toBe(403);
    expect((await senden(fremd, r.id)).daten.error).toMatch(/Antwortadresse|gibt es hier nicht/);
    await bestellungStornieren([a], 'nicht lieferbar');
    expect(await senden(lager, r.id)).toMatchObject({ status: 409, daten: { error: expect.stringMatching(/ist storniert/) } });
  });

  it('Gleichbleiben: Rechnungen sendet die Verwaltung weiterhin nicht, und sie sieht deren Versand nicht', async () => {
    const r = await lager.client.rpc('beleg_versand_vorbereiten', {
      p_art: 'rechnung', p_beleg: randomUUID(), p_an: ['x@y.at'], p_kopie: false, p_betreff: 'R', p_anhang_bytes: 9, p_anhang_sha256: 'a'.repeat(64),
    });
    expect(r.error?.message).toMatch(/wer Rechnungen schreibt/);
    muss(await admin.from('beleg_versand').insert({
      company_id: A, art: 'rechnung', beleg_nummer: 'R-1', an: ['x@y.at'], betreff: 'R', anhang_name: 'R.pdf', anhang_bytes: 9, anhang_sha256: 'a'.repeat(64),
    }).select('id'));
    expect(muss(await lager.client.from('beleg_versand').select('id').eq('art', 'rechnung'))).toEqual([]);
  });
});

describe('Der Name des Bestellers ist Personenbezug', () => {
  it('steht in der Auskunft und geht mit der Löschung; der Beleg bleibt', async () => {
    const vera = await konto(A, 'Verwaltung', 'p25bvera');
    als(vera);
    const r = await angelegt([zeile(1, [await anforderung(1)])]);
    const auskunft = await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: vera.uid });
    expect(JSON.stringify(muss(auskunft))).toContain('"bestellungen_ausgeloest":1');
    muss(await admin.from('users').update({ active: false }).eq('id', vera.uid).select('id'));
    const weg = await chef.client.rpc('person_loeschen', { p_art: 'mitarbeiter', p_id: vera.uid, p_nur_pruefen: false });
    expect(weg.error).toBeNull();
    als(chef);
    expect(await bestellungLaden(r.id)).toMatchObject({ nummer: r.nummer, bestellerName: null });
  });
});
