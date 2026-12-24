/**
 * ANGEBOT ANLEGEN, UND DIE ANTWORT KOMMT NICHT AN (Prüfung 24.12.2026,
 * Fund 9) — gegen eine echte Datenbank.
 *
 * Der zweite Versuch legte dasselbe Angebot unter der nächsten Nummer noch
 * einmal an. Jetzt trägt das Formular eine Kennung: der zweite Versuch trifft
 * den ersten — außer jemand hat ihn inzwischen geändert.
 *
 * GEGENPROBE: ohne `20261224020000_angebot_kennung.sql` kennt die Funktion
 * `p_neu` nicht; mit dem Code von vorher scheitert der zweite Versuch an der
 * Nummer oder legt ein zweites Angebot an.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { createQuote, getQuote, updateQuote, type NewQuote } from '@/lib/db/pg/quotes';
import { clientEinreichen } from '@/lib/db/pg/kern';

const A = 'angebot-einmal-a';
const B = 'angebot-einmal-b';
let anna: Konto;
let bernd: Konto;
let fremd: Konto;
let lauf = 0;

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  anna = await konto(A, 'Geschäftsführung', 'einmalanna');
  bernd = await konto(A, 'Geschäftsführung', 'einmalbernd');
  fremd = await konto(B, 'Geschäftsführung', 'einmalfremd');
  // Ein zweiter Lauf auf demselben Stapel beginnt wieder bei der ersten Nummer.
  await admin.from('quotes').delete().in('company_id', [A, B]);
  await admin.from('projects').delete().eq('company_id', A);
  const { error } = await admin.from('projects').insert({ company_id: A, project_number: 'B-EINMAL', customer_name: 'Huber', status: 'Aktiv' });
  if (error) throw new Error(error.message);
}, 120_000);
afterAll(() => clientEinreichen(null));

const angebot = (netto: number, rest: Partial<NewQuote> = {}): NewQuote => ({
  quoteNumber: `AN-2098-${1000 + lauf}`, customerName: 'Familie Huber', address: 'Gartengasse 4, 8200 Gleisdorf',
  quoteDate: '2098-03-01', validUntil: '2098-03-31', status: 'Entwurf', vatRate: 0.2, kalkulierteStunden: 0,
  positions: [{ label: `Boiler ${netto}`, qty: 1, unit: 'Stk', unitPrice: netto, netto }],
  subtotalNetto: netto, totalNetto: netto, totalVat: netto * 0.2, totalBrutto: netto * 1.2, discount: null, ...rest,
});
const als = (k: Konto) => clientEinreichen(k.client);
const nummern = async () => (await admin.from('quotes').select('id').eq('company_id', A).eq('quote_number', `AN-2098-${1000 + lauf}`)).data!.map((z) => z.id);
const neu = () => { lauf += 1; als(anna); return randomUUID(); };

describe('Angebot anlegen mit Kennung', () => {
  it('jeder weitere Versuch trifft dasselbe Angebot — eine Nummer, der Inhalt von jetzt', async () => {
    const id = neu();
    expect(await createQuote(A, angebot(1000), id)).toBe(id);
    // Auch der dritte: der zweite zählt nicht als fremde Änderung.
    expect(await createQuote(A, angebot(1100, { notes: 'mit Pumpe' }), id)).toBe(id);
    expect(await createQuote(A, angebot(1200), id)).toBe(id);
    expect(await nummern()).toEqual([id]);
    const q = (await getQuote(A, id))!;
    expect(q).toMatchObject({ totalNetto: 1200, status: 'Entwurf' });
    // Was im Formular nicht mehr steht, bleibt auch nicht stehen.
    expect(q.notes ?? '').toBe('');
    expect(q.positions.map((p) => p.label)).toEqual(['Boiler 1200']);
  });

  it('zwei Versuche zugleich: ein Angebot, keiner scheitert', async () => {
    const id = neu();
    expect(await Promise.all([createQuote(A, angebot(500), id), createQuote(A, angebot(500), id)])).toEqual([id, id]);
    expect(await nummern()).toEqual([id]);
    expect((await getQuote(A, id))!.positions).toHaveLength(1);
  });

  it('hat inzwischen jemand anderer das Angebot geändert, wird es nicht überschrieben', async () => {
    const id = neu();
    await createQuote(A, angebot(1000), id);
    als(bernd);
    await updateQuote(id, angebot(1500));
    als(anna);
    await expect(createQuote(A, angebot(1000), id)).rejects.toMatchObject({ code: 'SL409', message: expect.stringMatching(/inzwischen anderswo geändert/) });
    expect((await getQuote(A, id))!.positions.map((p) => p.label)).toEqual(['Boiler 1500']);
  });

  it('ebenso ein inzwischen versendetes', async () => {
    const id = neu();
    await createQuote(A, angebot(1000), id);
    await updateQuote(id, { status: 'Versendet' });
    await expect(createQuote(A, angebot(900), id)).rejects.toMatchObject({ code: 'SL409' });
    expect(await getQuote(A, id)).toMatchObject({ status: 'Versendet', totalNetto: 1000 });
  });

  it('neue Fassung und Nachtrag: der Verweis und die Baustelle bleiben, was im zweiten Versuch steht', async () => {
    const vor = neu();
    await createQuote(A, angebot(1000), vor);
    await updateQuote(vor, { status: 'Versendet' });
    const id = neu();
    const fassung = angebot(1300, { vorgaengerId: vor });
    await createQuote(A, { ...fassung, projectNumber: 'B-EINMAL' }, id);
    await createQuote(A, { ...fassung, projectNumber: 'B-EINMAL' }, id);
    expect(await getQuote(A, id)).toMatchObject({ vorgaengerId: vor, projectNumber: 'B-EINMAL' });
    // Der Nachtrag wurde im Formular wieder gelöst.
    await createQuote(A, fassung, id);
    const q = (await getQuote(A, id))!;
    expect(q.vorgaengerId).toBe(vor);
    expect(q.projectNumber ?? null).toBeNull();
    const { data } = await admin.from('quotes').select('id').eq('vorgaenger_id', vor);
    expect(data).toEqual([{ id }]);
  });

  it('ein anderer Betrieb trifft mit derselben Kennung nichts', async () => {
    const id = neu();
    await createQuote(A, angebot(1000), id);
    als(fremd);
    await expect(createQuote(B, angebot(1), id)).rejects.toThrow();
    als(anna);
    expect((await getQuote(A, id))!.totalNetto).toBe(1000);
  });
});

describe('Bleibt gleich', () => {
  it('ohne Kennung (ältere App) legt jeder Aufruf ein eigenes Angebot an, eine vergebene Nummer wird abgelehnt', async () => {
    neu();
    const { data, error } = await anna.client.rpc('angebot_speichern', { p_id: null, p_kopf: { quote_number: `AN-2098-${1000 + lauf}`, customer_name: 'Huber', address: 'Weg 1', quote_date: '2098-03-01', valid_until: '2098-03-31', vat_rate: 0.2 }, p_positionen: [] });
    expect(error).toBeNull();
    expect(await nummern()).toEqual([data]);
    await expect(createQuote(A, angebot(1))).rejects.toThrow(/duplicate key/);
  });

  it('Ändern ändert, ohne „angelegt am“ zu verschieben', async () => {
    neu();
    const id = await createQuote(A, angebot(1000));
    const { data: vorher } = await admin.from('quotes').select('created_at').eq('id', id).single();
    await updateQuote(id, { notes: 'eins' });
    expect((await admin.from('quotes').select('created_at').eq('id', id).single()).data).toEqual(vorher);
  });
});
