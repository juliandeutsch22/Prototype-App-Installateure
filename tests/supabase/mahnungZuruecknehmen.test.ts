/**
 * EINE MAHNUNG ZURÜCKNEHMEN (Paket 24, G-7) — gegen die Datenbank.
 *
 * Geprüft: die Rechnung geht auf den Stand der vorigen Mahnung, das Schreiben
 * bleibt samt Grund und Person, seine Kosten zählen nirgends mehr mit, und
 * wer es nicht darf oder zu spät kommt, wird abgewiesen. Eigene Fälle für
 * Stufen von vor dem 10.10.2026, zu denen es keine Zeile gibt.
 *
 * Gegenprobe: ohne `20261227020000_mahnung_zuruecknehmen.sql` gibt es die
 * Funktion nicht — alle Fälle außer dem letzten sind rot.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, mahnInhalt, plattformkonto, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { createZahlungAufgeteilt } from '@/lib/db/pg/zahlungen';
import { listObjektVerlauf } from '@/lib/db/pg/objektVerlauf';
import { clientEinreichen } from '@/lib/db/pg/kern';

const BETRIEB = 'mahn-zurueck';
const FREMD = 'mahn-zurueck-fremd';
let buch: Konto;
let chefin: Konto;
let monteur: Konto;
let fremd: Konto;
let kunde: string;
let db: Client;

const heute = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
const JAHR = Number(heute().slice(0, 4));

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  buch = await konto(BETRIEB, 'Buchhaltung', 'mzbuch');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'mzgf');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'mzmo');
  fremd = await konto(FREMD, 'Buchhaltung', 'mzfremd');
  await admin.from('users').update({ name: 'Bettina Buch' }).eq('id', buch.uid);
  kunde = crypto.randomUUID();
  const { error } = await admin.from('customers').insert({
    id: kunde, company_id: BETRIEB, name: 'Familie Huber', address: 'Gartengasse 4, 8200 Gleisdorf', kundenart: 'privat',
  });
  expect(error).toBeNull();
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  clientEinreichen(buch.client);
}, 120_000);

afterAll(async () => {
  clientEinreichen(null);
  await db?.end();
});

async function rechnung(): Promise<string> {
  const r = await rechnungen.rechnungAusstellen(BETRIEB, {
    projectNumber: 'B-MZ', customerName: 'Familie Huber', customerId: kunde, address: 'Gartengasse 4, 8200 Gleisdorf',
    invoiceDate: `${JAHR}-01-15`, leistungVon: `${JAHR}-01-15`, leistungBis: `${JAHR}-01-15`, dueDate: `${JAHR}-01-29`,
    subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen',
    positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
  } as Parameters<typeof rechnungen.rechnungAusstellen>[1], { praefix: 'RE', datumAusdruecklich: true });
  return r.id;
}

const mahnen = (id: string, stufe: 1 | 2 | 3, tag: string, frist: string, kosten: number, forderung: number) =>
  rechnungen.mahnungFesthalten(id, {
    datumAusdruecklich: true, stufe, gemahntAm: tag, frist, spesen: kosten,
    inhalt: { ...mahnInhalt(stufe, tag, frist), kosten, zinsen: 0, forderung },
  });

const stand = async (id: string) =>
  (await admin.from('invoices').select('mahnstufe, gemahnt_am, mahnfrist, mahnspesen, payment_status').eq('id', id).single()).data!;

/** Eine Stufe aus der Zeit vor dem 10.10.2026: an der Rechnung, ohne Zeile in `mahnungen`. */
async function alteStufe(id: string, stufe: number, tag: string, frist: string, spesen: number) {
  await db.query('update public.invoices set mahnstufe = $2, gemahnt_am = $3, mahnfrist = $4, mahnspesen = $5 where id = $1',
    [id, stufe, tag, frist, spesen]);
}

describe('Mahnung zurücknehmen (G-7)', () => {
  it('von Stufe 2 zurück auf Stufe 1 mit deren Tag, Frist und Spesen — das Schreiben bleibt samt Grund und Person', async () => {
    const id = await rechnung();
    await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    const zweite = await mahnen(id, 2, `${JAHR}-02-12`, `${JAHR}-02-19`, 10, 15);
    await rechnungen.mahnungZuruecknehmen(zweite, '  Zahlung war schon da  ');
    expect(await stand(id)).toMatchObject({ mahnstufe: 1, gemahnt_am: `${JAHR}-02-02`, mahnfrist: `${JAHR}-02-09`, mahnspesen: 5 });

    const liste = await rechnungen.listMahnungenZurRechnung(BETRIEB, id);
    expect(liste.map((m) => [m.stufe, !!m.zurueckgenommenAm])).toEqual([[1, false], [2, true]]);
    expect(liste[1]).toMatchObject({
      zurueckgenommenGrund: 'Zahlung war schon da', zurueckgenommenVon: buch.uid, zurueckgenommenVonName: 'Bettina Buch',
    });
    expect(typeof liste[1].zurueckgenommenAm).toBe('number');
  });

  it('die erste Mahnung: danach ist die Rechnung nicht gemahnt, die nächste ist wieder Stufe 1', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    await rechnungen.mahnungZuruecknehmen(erste, 'Falsche Rechnung');
    expect(await stand(id)).toMatchObject({ mahnstufe: 0, gemahnt_am: null, mahnfrist: null, mahnspesen: null });
    await mahnen(id, 1, `${JAHR}-02-03`, `${JAHR}-02-10`, 5, 5);
    expect(await stand(id)).toMatchObject({ mahnstufe: 1, gemahnt_am: `${JAHR}-02-03` });
  });

  it('ihre Kosten zählen nicht mehr: weder im nächsten Schreiben noch beim Verbuchen', async () => {
    const id = await rechnung();
    await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    const zweite = await mahnen(id, 2, `${JAHR}-02-12`, `${JAHR}-02-19`, 10, 15);
    await rechnungen.mahnungZuruecknehmen(zweite, 'Irrtum');
    // Mehr als die 5 € der gültigen Mahnung lässt sich nicht verbuchen …
    await expect(createZahlungAufgeteilt(BETRIEB, {
      invoiceId: id, datum: heute(), betrag: 0, art: 'Überweisung', erfasstVonName: 'Buch',
    }, { mahnkosten: 5.01 })).rejects.toThrow(/fordert 5,00 €/);
    // … und die neue Mahnung 2 fordert 5 + 10, nicht 5 + 10 + 10.
    await expect(mahnen(id, 2, `${JAHR}-02-13`, `${JAHR}-02-20`, 10, 25)).rejects.toThrow(/passen nicht zu den früheren Mahnungen/);
    await mahnen(id, 2, `${JAHR}-02-13`, `${JAHR}-02-20`, 10, 15);
    expect((await stand(id)).mahnstufe).toBe(2);
  });

  it('nur die jüngste, nur einmal, und nur mit Grund', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    const zweite = await mahnen(id, 2, `${JAHR}-02-12`, `${JAHR}-02-19`, 10, 15);
    await expect(rechnungen.mahnungZuruecknehmen(erste, 'Irrtum')).rejects.toThrow(/nur die jüngste/);
    await expect(rechnungen.mahnungZuruecknehmen(zweite, '   ')).rejects.toThrow(/Grund/);
    await rechnungen.mahnungZuruecknehmen(zweite, 'Irrtum');
    await expect(rechnungen.mahnungZuruecknehmen(zweite, 'Irrtum')).rejects.toThrow(/schon zurückgenommen/);
    // Jetzt ist die erste die jüngste gültige.
    await rechnungen.mahnungZuruecknehmen(erste, 'Irrtum');
    expect((await stand(id)).mahnstufe).toBe(0);
  });

  it('nicht nach einem Eingang auf die Mahnkosten — nach dessen Löschen schon', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    await createZahlungAufgeteilt(BETRIEB, {
      invoiceId: id, datum: heute(), betrag: 0, art: 'Überweisung', erfasstVonName: 'Buch',
    }, { mahnkosten: 5 });
    await expect(rechnungen.mahnungZuruecknehmen(erste, 'Irrtum')).rejects.toThrow(/5,00 € an Mahnspesen und Zinsen eingegangen/);
    expect((await stand(id)).mahnstufe).toBe(1);
    const { error } = await buch.client.from('zahlungseingaenge').delete().eq('invoice_id', id);
    expect(error).toBeNull();
    await rechnungen.mahnungZuruecknehmen(erste, 'Irrtum');
    expect((await stand(id)).mahnstufe).toBe(0);
  });

  it('eine Zahlung auf die Rechnung selbst hindert nicht — das ist der häufigste Anlass', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    await createZahlungAufgeteilt(BETRIEB, {
      invoiceId: id, datum: heute(), betrag: 1200, art: 'Überweisung', erfasstVonName: 'Buch',
    }, { mahnkosten: 0 });
    await rechnungen.mahnungZuruecknehmen(erste, 'War schon bezahlt');
    expect(await stand(id)).toMatchObject({ mahnstufe: 0, payment_status: 'Bezahlt' });
  });

  it('nicht an einer stornierten Rechnung', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    await rechnungen.cancelInvoice({ id } as Parameters<typeof rechnungen.cancelInvoice>[0], 'Falscher Kunde');
    await expect(rechnungen.mahnungZuruecknehmen(erste, 'Irrtum')).rejects.toThrow(/storniert/);
  });
});

describe('Stufen von vor dem 10.10.2026 ohne eigene Zeile', () => {
  it('ab jetzt weitergemahnt: zurück auf Tag, Frist und Spesen, die an der Rechnung standen', async () => {
    const id = await rechnung();
    await alteStufe(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 4);
    const zweite = await mahnen(id, 2, `${JAHR}-02-12`, `${JAHR}-02-19`, 10, 10);
    await rechnungen.mahnungZuruecknehmen(zweite, 'Irrtum');
    expect(await stand(id)).toMatchObject({ mahnstufe: 1, gemahnt_am: `${JAHR}-02-02`, mahnfrist: `${JAHR}-02-09`, mahnspesen: 4 });
  });

  it('vor Paket 24 weitergemahnt: eine Stufe tiefer, Tag und Frist bleiben leer statt erfunden — und es lässt sich weitermahnen', async () => {
    const id = await rechnung();
    await alteStufe(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 4);
    const zweite = await mahnen(id, 2, `${JAHR}-02-12`, `${JAHR}-02-19`, 10, 10);
    await db.query('update public.mahnungen set stand_vorher = null where id = $1', [zweite]);
    await rechnungen.mahnungZuruecknehmen(zweite, 'Irrtum');
    expect(await stand(id)).toMatchObject({ mahnstufe: 1, gemahnt_am: null, mahnfrist: null, mahnspesen: null });
    await mahnen(id, 2, `${JAHR}-02-13`, `${JAHR}-02-20`, 10, 10);
    expect((await stand(id)).mahnstufe).toBe(2);
  });
});

describe('Wer darf', () => {
  it('Monteur, fremder Betrieb und direkter Schreibzugriff werden abgewiesen; die Leitung darf', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    for (const k of [monteur, fremd]) {
      const { error } = await k.client.rpc('mahnung_zuruecknehmen', { p_mahnung: erste, p_grund: 'Test' });
      expect(error, k.rolle).not.toBeNull();
    }
    const direkt = await buch.client.from('mahnungen').update({ zurueckgenommen_am: new Date().toISOString(), zurueckgenommen_grund: 'x' }).eq('id', erste).select();
    expect(direkt.error ?? direkt.data).not.toEqual([expect.anything()]);
    expect((await stand(id)).mahnstufe).toBe(1);
    const { error } = await chefin.client.rpc('mahnung_zuruecknehmen', { p_mahnung: erste, p_grund: 'Test' });
    expect(error).toBeNull();
    expect((await stand(id)).mahnstufe).toBe(0);
  });

  it('der Support nicht, auch nicht mit offener Sitzung', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    const support = await plattformkonto('mzsupport');
    const { error } = await support.client.rpc('mahnung_zuruecknehmen', { p_mahnung: erste, p_grund: 'Test' });
    expect(error).not.toBeNull();
    expect((await stand(id)).mahnstufe).toBe(1);
  });
});

describe('Verlauf, Auskunft und Versand', () => {
  it('der Verlauf der Rechnung nennt Mahnen und Zurücknehmen, mit Person und Grund', async () => {
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    await rechnungen.mahnungZuruecknehmen(erste, 'Falsche Rechnung');
    const { zeilen } = await listObjektVerlauf(BETRIEB, 'rechnung', id);
    const arten = zeilen.map((z) => z.art);
    expect(arten).toContain('gemahnt');
    const zurueck = zeilen.find((z) => z.art === 'mahnung_zurueckgenommen')!;
    expect(zurueck.vonName).toBe('Bettina Buch');
    expect(zurueck.aenderungen).toEqual({ stufe: 1, datum: `${JAHR}-02-02`, grund: 'Falsche Rechnung' });
  });

  it('die Auskunft: beim Kunden der Vermerk ohne Person, bei der Person die Zahl', async () => {
    const vom = await chefin.client.rpc('person_auskunft', { p_art: 'kunde', p_id: kunde });
    expect(vom.error).toBeNull();
    expect(JSON.stringify(vom.data)).toContain('"zurueckgenommen_grund": "Falsche Rechnung"'.replace(': ', ':'));
    expect(JSON.stringify(vom.data)).not.toContain('zurueckgenommen_von');
    const person = await chefin.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: buch.uid });
    const zahl = (person.data as { als_bearbeiter: Record<string, number> }).als_bearbeiter.mahnungen_zurueckgenommen;
    const { count } = await admin.from('mahnungen').select('id', { count: 'exact', head: true }).eq('zurueckgenommen_von', buch.uid);
    expect(count).toBeGreaterThan(0);
    expect(zahl).toBe(count);
  });

  it('per Mail geht die zurückgenommene nicht mehr hinaus, die vorige schon', async () => {
    await admin.from('companies').update({ beleg_mail_antwort: 'office@example.com' }).eq('id', BETRIEB);
    const id = await rechnung();
    const erste = await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    const zweite = await mahnen(id, 2, `${JAHR}-02-12`, `${JAHR}-02-19`, 10, 15);
    const pruefen = async (mahnung: string) => {
      await db.query('begin');
      try {
        await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: buch.uid, role: 'authenticated', app_metadata: { company_id: BETRIEB, role: 'Buchhaltung', active: true } })]);
        await db.query(`select public.beleg_versand_vorbereiten('mahnung', $1, array['kunde@example.com'], false, 'Betreff', 100, repeat('a', 64), false)`, [mahnung]);
        return 'geht';
      } catch (e) {
        return (e as Error).message;
      } finally {
        await db.query('rollback');
      }
    };
    expect(await pruefen(zweite)).toBe('geht');
    expect(await pruefen(erste)).toMatch(/gibt es eine neuere Mahnung/);
    await rechnungen.mahnungZuruecknehmen(zweite, 'Irrtum');
    expect(await pruefen(zweite)).toMatch(/zurückgenommen/);
    expect(await pruefen(erste)).toBe('geht');
  });
});

describe('Gleich bleibt', () => {
  it('ohne Rücknahme: Mahnstand, Forderung und nächste Stufe wie bisher', async () => {
    const id = await rechnung();
    await mahnen(id, 1, `${JAHR}-02-02`, `${JAHR}-02-09`, 5, 5);
    await mahnen(id, 2, `${JAHR}-02-12`, `${JAHR}-02-19`, 10, 15);
    expect(await stand(id)).toMatchObject({ mahnstufe: 2, gemahnt_am: `${JAHR}-02-12`, mahnfrist: `${JAHR}-02-19`, mahnspesen: 10 });
    await expect(mahnen(id, 3, `${JAHR}-02-22`, `${JAHR}-03-01`, 10, 10)).rejects.toThrow(/passen nicht zu den früheren Mahnungen/);
    await mahnen(id, 3, `${JAHR}-02-22`, `${JAHR}-03-01`, 10, 25);
  });
});
