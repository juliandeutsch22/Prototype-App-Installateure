/**
 * Rechnungsdatum, Nummernjahr und Mahntag kommen vom Server
 * (Durchsicht 15.11.2026, G5).
 *
 * Vorher nahm `rechnung_ausstellen` Datum und Jahr ungeprüft vom Gerät: ein
 * Tablet mit leerer Pufferbatterie stellte „RE-2020-1001“ vom 01.01.2020
 * aus, eingefroren. Ohne `20261116050200_rechnungsdatum_vom_server.sql`
 * sind die erste und die letzte Prüfung rot.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, mahnInhalt, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { objektAlsZeile } from '@/lib/db/pg/felder';

const BETRIEB = 'datum-g5';
const DB = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

let buch: Konto;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  buch = await konto(BETRIEB, 'Buchhaltung', 'g5buch');
  clientEinreichen(buch.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

function heute(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
}
const JAHR = Number(heute().slice(0, 4));

const entwurf = (tag: string, faellig = tag) => ({
  projectNumber: 'B-G5', customerName: 'Familie Huber', address: 'Gartengasse 4, 8200 Gleisdorf',
  invoiceDate: tag, leistungVon: tag, leistungBis: tag, dueDate: faellig,
  subtotalNetto: 100, totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2,
  paymentStatus: 'Offen' as const,
  positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 100, netto: 100 }],
});

async function anzahl(): Promise<number> {
  const { count } = await admin.from('invoices').select('id', { count: 'exact', head: true }).eq('company_id', BETRIEB);
  return count ?? 0;
}

describe('Rechnungsdatum vom Server (G5)', () => {
  it('ein Gerät mit falscher Uhr bekommt eine Absage — kein Beleg, keine Nummer verbraucht', async () => {
    const vorher = await anzahl();
    await expect(rechnungen.rechnungAusstellen(BETRIEB, entwurf('2020-01-01'), { praefix: 'RE' }))
      .rejects.toThrow(/nicht der heutige Tag/);
    expect(await anzahl()).toBe(vorher);
    const { data: zaehler } = await admin.from('number_counters')
      .select('*').eq('company_id', BETRIEB).eq('jahr', 2020);
    expect(zaehler ?? []).toEqual([]);
  });

  it('mit dem heutigen Tag: Datum und Jahr der Nummer vom Server', async () => {
    const r = await rechnungen.rechnungAusstellen(BETRIEB, entwurf(heute()), { praefix: 'RE' });
    expect(r.invoiceDate).toBe(heute());
    expect(r.invoiceNumber).toMatch(new RegExp(`^RE-${JAHR}-\\d{4,}$`));
  });

  it('die alte App schickt ihr Jahr mit — es zählt nicht mehr, das Datum entscheidet', async () => {
    const roh = entwurf(heute());
    const { positions, ...kopf } = roh;
    const { data, error } = await buch.client.rpc('rechnung_ausstellen', {
      p_kopf: objektAlsZeile('invoices', kopf),
      p_positionen: positions.map((p) => objektAlsZeile('invoice_lines', p)),
      p_belege: {},
      p_praefix: 'RE',
      p_jahr: 2019,
      p_wunsch: null,
    });
    expect(error).toBeNull();
    expect((data as { invoice_number: string }).invoice_number).toMatch(new RegExp(`^RE-${JAHR}-`));
  });

  it('ausdrücklich (Übernahme, Prüfung) bleibt ein anderes Datum möglich — das Jahr folgt ihm', async () => {
    const r = await rechnungen.rechnungAusstellen(
      BETRIEB, entwurf(`${JAHR - 1}-12-30`, `${JAHR}-01-13`), { praefix: 'RE', datumAusdruecklich: true },
    );
    expect(r.invoiceDate).toBe(`${JAHR - 1}-12-30`);
    expect(r.invoiceNumber).toMatch(new RegExp(`^RE-${JAHR - 1}-`));
  });

  it('der Mahntag: nur heute, sonst keine Mahnung', async () => {
    const tag = heute();
    const r = await rechnungen.rechnungAusstellen(
      BETRIEB, entwurf(`${JAHR - 1}-01-10`, `${JAHR - 1}-01-24`), { praefix: 'RE', datumAusdruecklich: true },
    );
    await expect(rechnungen.mahnungFesthalten(r.id, {
      stufe: 1, gemahntAm: '2020-01-01', frist: '2020-01-08', spesen: 0, inhalt: mahnInhalt(1, '2020-01-01', '2020-01-08'),
    })).rejects.toThrow(/nicht der heutige Tag/);
    await expect(rechnungen.mahnungFesthalten(r.id, {
      stufe: 1, gemahntAm: tag, frist: tag, spesen: 0, inhalt: mahnInhalt(1, tag, tag),
    })).resolves.toBeTruthy();
  });
});

/*
  GRENZE 30 (Durchsicht 23.11.2026): die App schickt Tage statt Daten. Ohne
  `20261227070000_rechnung_fristen_und_zahlstand.sql` hätte die Rechnung kein
  Zahlungsziel und die Antwort keine Fristen.
*/
describe('Zahlungsziel und Skontofrist aus der Datenbank (Grenze 30)', () => {
  const plus = (n: number) => new Date(Date.parse(`${heute()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const inTagen = (mehr: Partial<rechnungen.Rechnungsentwurf> = {}) => {
    const { invoiceDate: _tag, dueDate: _ziel, ...rest } = entwurf(heute());
    void _tag; void _ziel;
    return { ...rest, zahlungszielTage: 30, skontoProzent: 3, skontoTage: 10, ...mehr };
  };
  const gespeichert = async (id: string) =>
    (await admin.from('invoices').select('invoice_date, due_date, skonto_prozent, skonto_bis').eq('id', id).single().throwOnError()).data;

  it('rechnet ab dem heutigen Tag, speichert und antwortet dasselbe', async () => {
    const r = await rechnungen.rechnungAusstellen(BETRIEB, inTagen(), { praefix: 'RE' });
    expect(r).toMatchObject({ invoiceDate: heute(), dueDate: plus(30), skontoBis: plus(10) });
    expect(await gespeichert(r.id)).toEqual({ invoice_date: heute(), due_date: plus(30), skonto_prozent: 3, skonto_bis: plus(10) });
  });

  it('die Skontofrist endet spätestens mit dem Zahlungsziel; ohne Skonto gibt es keine', async () => {
    const lang = await rechnungen.rechnungAusstellen(BETRIEB, inTagen({ zahlungszielTage: 7 }), { praefix: 'RE' });
    expect(lang.skontoBis).toBe(plus(7));
    const ohne = await rechnungen.rechnungAusstellen(BETRIEB, inTagen({ skontoProzent: null, skontoTage: null }), { praefix: 'RE' });
    expect(ohne.skontoBis).toBeUndefined();
    expect((await gespeichert(ohne.id))?.skonto_bis).toBeNull();
  });

  it('derselbe Versuch noch einmal nennt dieselben Fristen, auch beim Ersetzen', async () => {
    const versuch = crypto.randomUUID();
    const eins = await rechnungen.rechnungAusstellen(BETRIEB, inTagen(), { praefix: 'RE', versuch });
    expect(await rechnungen.rechnungAusstellen(BETRIEB, inTagen(), { praefix: 'RE', versuch })).toEqual({ ...eins, bereits: true });
    const zweiter = crypto.randomUUID();
    const neu = await rechnungen.rechnungErsetzen(BETRIEB, { id: eins.id, grund: 'Anschrift' }, inTagen(), { praefix: 'RE', versuch: zweiter });
    expect(neu).toMatchObject({ invoiceDate: heute(), dueDate: plus(30), skontoBis: plus(10) });
    expect(await rechnungen.rechnungErsetzen(BETRIEB, { id: eins.id, grund: 'Anschrift' }, inTagen(), { praefix: 'RE', versuch: zweiter }))
      .toMatchObject({ id: neu.id, dueDate: plus(30), skontoBis: plus(10), bereits: true });
  });

  it('Unsinn wird abgewiesen, ohne Nummer', async () => {
    const vorher = await anzahl();
    await expect(rechnungen.rechnungAusstellen(BETRIEB, inTagen({ zahlungszielTage: -1 }), { praefix: 'RE' })).rejects.toThrow(/Konditionen prüfen/);
    await expect(rechnungen.rechnungAusstellen(BETRIEB, inTagen({ skontoTage: null }), { praefix: 'RE' })).rejects.toThrow(/Konditionen prüfen/);
    expect(await anzahl()).toBe(vorher);
  });

  it('bleibt gleich: eine ältere App-Fassung schickt Tage — sie gelten unverändert', async () => {
    const r = await rechnungen.rechnungAusstellen(
      BETRIEB, { ...entwurf(heute(), plus(21)), skontoProzent: 2, skontoBis: plus(5) }, { praefix: 'RE' },
    );
    expect(await gespeichert(r.id)).toEqual({ invoice_date: heute(), due_date: plus(21), skonto_prozent: 2, skonto_bis: plus(5) });
    expect(r).toMatchObject({ dueDate: plus(21), skontoBis: plus(5) });
  });
});

/*
  GRENZE 29: eine Schlussrechnung mit Rest null aus der Zeit vor G4 steht
  „Offen“. Der Bestand wird nicht umgeschrieben; der Betrieb rechnet eine
  einzelne nach.
*/
describe('Zahlstand neu rechnen (Grenze 29)', () => {
  const stand = async (id: string) =>
    (await admin.from('invoices').select('payment_status, bezahlt_betrag').eq('id', id).single().throwOnError()).data;

  /**
   * Der Stand aus der Zeit vor G4. Über die Schnittstelle nicht mehr
   * herstellbar — die Auslöser weisen „Bezahlt → Offen“ ab, auch für den Dienst.
   */
  async function alsOffen(id: string) {
    const db = new Client({ connectionString: DB });
    await db.connect();
    try {
      await db.query('begin');
      await db.query("set local session_replication_role = 'replica'");
      await db.query("update public.invoices set payment_status = 'Offen' where id = $1", [id]);
      await db.query('commit');
    } finally {
      await db.end();
    }
  }

  /** Schlussrechnung über 120 €, von der die ganze Teilrechnung abgeht — zurück auf den alten Stand „Offen“. */
  async function alteSchlussrechnung(nr: string) {
    const kopf = { ...entwurf(heute()), projectNumber: nr };
    const teil = await rechnungen.rechnungAusstellen(BETRIEB, { ...kopf, art: 'teil' as const }, { praefix: 'RE' });
    const schluss = await rechnungen.rechnungAusstellen(BETRIEB, {
      ...kopf, art: 'schluss' as const,
      totalNetto: 0, totalVat: 0, totalBrutto: 0, gesamtNetto: 100, gesamtVat: 20, gesamtBrutto: 120,
      vorrechnungen: [{ invoiceId: teil.id, invoiceNumber: teil.invoiceNumber, invoiceDate: heute(), netto: 100, vat: 20, brutto: 120 }],
    }, { praefix: 'RE' });
    return schluss.id;
  }

  it('Rest null wird „Bezahlt“, eine offene Forderung bleibt offen', async () => {
    const id = await alteSchlussrechnung('B-G29');
    await alsOffen(id);
    expect((await stand(id))?.payment_status).toBe('Offen');
    expect(await rechnungen.zahlstandNeuRechnen(id)).toBe('Bezahlt');
    expect(await stand(id)).toEqual({ payment_status: 'Bezahlt', bezahlt_betrag: 0 });
    const offen = await rechnungen.rechnungAusstellen(BETRIEB, entwurf(heute()), { praefix: 'RE' });
    expect(await rechnungen.zahlstandNeuRechnen(offen.id)).toBe('Offen');
  });

  it('nicht für den Monteur und nicht für einen fremden Betrieb', async () => {
    const { id } = await rechnungen.rechnungAusstellen(BETRIEB, entwurf(heute()), { praefix: 'RE' });
    const monteur = await konto(BETRIEB, 'Mitarbeiter', 'g29mont');
    expect((await monteur.client.rpc('zahlstand_neu_rechnen', { p_invoice: id })).error?.code).toBe('42501');
    await betriebAnlegen('datum-fremd');
    const fremd = await konto('datum-fremd', 'Geschäftsführung', 'g29fremd');
    expect((await fremd.client.rpc('zahlstand_neu_rechnen', { p_invoice: id })).error?.code).toBe('P0002');
  }, 60_000);
});
