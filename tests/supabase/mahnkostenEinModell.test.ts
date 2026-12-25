/**
 * Mahnspesen und Zinsen nach einem Modell (Durchsicht 15.11.2026, G3) —
 * gegen die Datenbank.
 *
 * Das Schreiben nennt die ganze Mahnforderung der Rechnung (`forderung`);
 * die Verbuchung lässt genau sie zu. Vorher galt „letzte Mahnung minus alle
 * bisherigen Mahnkosten“: nach einer Teilzahlung ließ sich nicht verbuchen,
 * was Mahnung 3 verlangte — der Rest wurde Guthaben. Ohne
 * `20261116050600_mahnkosten_ein_modell.sql` ist die erste Prüfung rot.
 *
 * Seit Paket 24 (G-8) auch: was offen bleibt, wenn der Kunde nur die Rechnung
 * bezahlt, und der Verzicht darauf. Ohne `20261227030000_mahnkosten_offen.sql`
 * gibt es die Funktionen nicht — die Fälle unten sind rot.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, mahnInhalt, plattformkonto, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { createZahlungAufgeteilt } from '@/lib/db/pg/zahlungen';
import { clientEinreichen } from '@/lib/db/pg/kern';

const BETRIEB = 'mahnkosten-g3';
let buch: Konto;
let kunde: string;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  buch = await konto(BETRIEB, 'Buchhaltung', 'g3buch');
  kunde = crypto.randomUUID();
  await admin.from('customers').insert({
    id: kunde, company_id: BETRIEB, name: 'Familie Huber', address: 'Gartengasse 4, 8200 Gleisdorf', kundenart: 'privat',
  });
  clientEinreichen(buch.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

function heute(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
}
const JAHR = Number(heute().slice(0, 4));

async function ueberfaellig(): Promise<string> {
  const r = await rechnungen.rechnungAusstellen(BETRIEB, {
    projectNumber: 'B-G3', customerName: 'Familie Huber', customerId: kunde, address: 'Gartengasse 4, 8200 Gleisdorf',
    invoiceDate: `${JAHR}-01-15`, leistungVon: `${JAHR}-01-15`, leistungBis: `${JAHR}-01-15`, dueDate: `${JAHR}-01-29`,
    subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen',
    positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
  } as Parameters<typeof rechnungen.rechnungAusstellen>[1], { praefix: 'RE', datumAusdruecklich: true });
  return r.id;
}

const mahnen = (id: string, stufe: 1 | 2 | 3, kosten: number, zinsen: number, forderung: number) =>
  rechnungen.mahnungFesthalten(id, {
    stufe, gemahntAm: heute(), frist: heute(), spesen: kosten,
    inhalt: { ...mahnInhalt(stufe, heute(), heute()), kosten, zinsen, forderung },
  });

describe('Mahnforderung nach einem Modell (G3)', () => {
  it('was Mahnung 3 nach einer Teilzahlung verlangt, lässt sich ganz verbuchen — kein Guthaben', async () => {
    const id = await ueberfaellig();
    await mahnen(id, 1, 5, 0, 5);
    await mahnen(id, 2, 10, 3.4, 18.4);
    await createZahlungAufgeteilt(BETRIEB, {
      invoiceId: id, datum: heute(), betrag: 600, art: 'Überweisung', erfasstVonName: 'Buchhaltung',
    }, { mahnkosten: 18.4 });
    // Mahnung 3: frühere Kosten 15, eigene 15, Zinsen bis heute 5,48 — davon bezahlt 18,40.
    await mahnen(id, 3, 15, 5.48, 35.48);
    await createZahlungAufgeteilt(BETRIEB, {
      invoiceId: id, datum: heute(), betrag: 600, art: 'Überweisung', erfasstVonName: 'Buchhaltung',
    }, { mahnkosten: 17.08 });
    const { data } = await admin.from('invoices')
      .select('payment_status, bezahlt_betrag, mahnkosten_betrag').eq('id', id).single();
    expect(data).toMatchObject({ payment_status: 'Bezahlt' });
    expect(Number(data!.bezahlt_betrag)).toBe(1200);
    expect(Number(data!.mahnkosten_betrag)).toBe(35.48);
  });

  it('eine Forderung, die nicht zu den früheren Mahnungen passt, wird nicht festgehalten', async () => {
    const id = await ueberfaellig();
    await mahnen(id, 1, 5, 0, 5);
    await expect(mahnen(id, 2, 10, 3.4, 13.4)).rejects.toThrow(/passen nicht zu den früheren Mahnungen/);
  });

  // Bleibt gleich: ein Schreiben ohne `forderung` (alte App) rechnet wie bisher.
  it('ohne Forderung im Inhalt: letzte Mahnung, Kosten und Zinsen — wie bisher', async () => {
    const id = await ueberfaellig();
    await rechnungen.mahnungFesthalten(id, {
      stufe: 1, gemahntAm: heute(), frist: heute(), spesen: 10,
      inhalt: { ...mahnInhalt(1, heute(), heute()), kosten: 10 },
    });
    await expect(createZahlungAufgeteilt(BETRIEB, {
      invoiceId: id, datum: heute(), betrag: 0, art: 'Überweisung', erfasstVonName: 'Buchhaltung',
    }, { mahnkosten: 10.01 })).rejects.toThrow(/fordert 10,00 €/);
  });
});

describe('Offene Mahnkosten nach der Zahlung (Paket 24, G-8)', () => {
  const zahlen = (id: string, betrag: number, mahnkosten: number) => createZahlungAufgeteilt(BETRIEB, {
    invoiceId: id, datum: heute(), betrag, art: 'Überweisung', erfasstVonName: 'Buchhaltung',
  }, { mahnkosten });
  const offene = async (id: string) => (await rechnungen.mahnkostenOffen(BETRIEB)).find((z) => z.rechnung.id === id);
  const kopf = async (id: string) => (await admin.from('invoices')
    .select('payment_status, bezahlt_betrag, mahnkosten_betrag, mahnstufe').eq('id', id).single()).data!;

  it('der Kunde zahlt nur die Rechnung: sie ist bezahlt, die Mahnkosten bleiben stehen, bis auch sie da sind', async () => {
    const id = await ueberfaellig();
    await mahnen(id, 1, 5, 0, 5);
    // Solange die Rechnung offen ist, gehört sie in den Mahnlauf und nicht hierher.
    expect(await offene(id)).toBeUndefined();
    await zahlen(id, 1200, 0);
    expect(await kopf(id)).toMatchObject({ payment_status: 'Bezahlt' });
    expect(await offene(id)).toMatchObject({ gefordert: 5, offen: 5, rechnung: { id, paymentStatus: 'Bezahlt' } });
    await zahlen(id, 0, 2);
    expect((await offene(id))!.offen).toBe(3);
    await zahlen(id, 0, 3);
    expect(await offene(id)).toBeUndefined();
  });

  it('verzichten: mit Grund aus der Liste, ohne Zahlungseingang — aufheben bringt sie zurück', async () => {
    const id = await ueberfaellig();
    await mahnen(id, 1, 5, 0, 5);
    await zahlen(id, 1200, 0);
    await expect(rechnungen.mahnkostenVerzichten(id, ' ')).rejects.toThrow(/Grund/);
    const vorher = await kopf(id);
    await rechnungen.mahnkostenVerzichten(id, 'Stammkunde');
    expect(await offene(id)).toBeUndefined();
    expect(await kopf(id)).toEqual(vorher);
    const { count } = await admin.from('zahlungseingaenge').select('id', { count: 'exact', head: true }).eq('invoice_id', id);
    expect(count).toBe(1);
    const { data } = await admin.from('invoices').select('mahnkosten_verzicht_am, mahnkosten_verzicht_grund').eq('id', id).single();
    expect(data!.mahnkosten_verzicht_grund).toBe('Stammkunde');
    // Wer verzichtet hat, steht im Verlauf der Rechnung.
    const { data: verlauf } = await admin.from('objekt_verlauf').select('von_name, aenderungen').eq('objekt_id', id);
    expect(JSON.stringify(verlauf)).toContain('mahnkosten_verzicht_grund');
    await expect(rechnungen.mahnkostenVerzichten(id, 'noch einmal')).rejects.toThrow(/keine Mahnkosten mehr offen/);

    // Zahlt der Kunde doch, lässt sich das Geld weiter richtig verbuchen.
    await zahlen(id, 0, 1);
    await rechnungen.mahnkostenVerzichtAufheben(id);
    expect((await offene(id))!.offen).toBe(4);
    await expect(rechnungen.mahnkostenVerzichtAufheben(id)).rejects.toThrow(/kein Verzicht/);
  });

  it('eine neue Mahnung nach dem Verzicht fordert wieder', async () => {
    const id = await ueberfaellig();
    await mahnen(id, 1, 5, 0, 5);
    await zahlen(id, 1200, 0);
    await rechnungen.mahnkostenVerzichten(id, 'Stammkunde');
    // Die Lastschrift platzt: die Rechnung ist wieder offen und wird weiter gemahnt.
    await zahlen(id, -1200, 0);
    await mahnen(id, 2, 10, 0, 15);
    await zahlen(id, 1200, 0);
    expect((await offene(id))!.offen).toBe(15);
  });

  it('eine zurückgenommene Mahnung fordert nichts mehr', async () => {
    const id = await ueberfaellig();
    const m = await mahnen(id, 1, 5, 0, 5);
    await zahlen(id, 1200, 0);
    await rechnungen.mahnungZuruecknehmen(m, 'War schon bezahlt');
    expect(await offene(id)).toBeUndefined();
  });

  it('alte Stufe ohne gespeichertes Schreiben: es gelten die Spesen an der Rechnung', async () => {
    const id = await ueberfaellig();
    const db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
    await db.connect();
    await db.query('update public.invoices set mahnstufe = 1, gemahnt_am = $2, mahnfrist = $2, mahnspesen = 7 where id = $1', [id, heute()]);
    await db.end();
    await zahlen(id, 1200, 0);
    expect((await offene(id))!.offen).toBe(7);
  });

  it('verzichten geht erst, wenn die Rechnung selbst bezahlt ist — und nie an der Datenbankfunktion vorbei', async () => {
    const id = await ueberfaellig();
    await mahnen(id, 1, 5, 0, 5);
    await expect(rechnungen.mahnkostenVerzichten(id, 'Kulanz')).rejects.toThrow(/erst, wenn Rechnung .* bezahlt ist/);
    const { error } = await buch.client.from('invoices')
      .update({ mahnkosten_verzicht_am: new Date().toISOString(), mahnkosten_verzicht_grund: 'x' }).eq('id', id);
    expect(error).not.toBeNull();
  });

  it('Monteur, fremder Betrieb und Plattformkonto sehen und ändern nichts', async () => {
    const id = await ueberfaellig();
    await mahnen(id, 1, 5, 0, 5);
    await zahlen(id, 1200, 0);
    await betriebAnlegen('mahnkosten-g3-fremd');
    const monteur = await konto(BETRIEB, 'Mitarbeiter', 'g3mo');
    const fremd = await konto('mahnkosten-g3-fremd', 'Buchhaltung', 'g3fremd');
    const plattform = await plattformkonto('g3support');
    expect((await fremd.client.rpc('mahnkosten_offen')).data).toEqual([]);
    for (const k of [monteur, plattform]) expect((await k.client.rpc('mahnkosten_offen')).error).not.toBeNull();
    for (const k of [monteur, fremd, plattform]) {
      expect((await k.client.rpc('mahnkosten_verzichten', { p_invoice: id, p_grund: 'x' })).error).not.toBeNull();
    }
    expect((await offene(id))!.offen).toBe(5);
  });
});
