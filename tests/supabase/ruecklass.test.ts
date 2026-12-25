/**
 * Haft- und Deckungsrücklass in der Datenbank (Stand-Datei 11.1, Punkt 5):
 * angelegt nur vollständig und richtig gerechnet, eingefroren wie der Beleg,
 * und die Zahl am Menüpunkt zählt ihn erst, wenn er fällig ist.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { rechnungAnlegen } from './rechnungFuerPruefung';
import { createZahlung } from '@/lib/db/pg/zahlungen';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { ruecklassGrundlage } from '@/features/invoices/ruecklass';
import { offenerRuecklass } from '@shared/forderungen';

const BETRIEB = 'ruecklass-a';
let buch: Konto;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  buch = await konto(BETRIEB, 'Buchhaltung', 'rlbuch');
  clientEinreichen(buch.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

/** 12.000 € brutto, Zahlungsziel am 31.08.2026 — lange vorbei. */
async function anlegen(extra: Partial<rechnungen.NewInvoice> = {}): Promise<string> {
  // Seit N-G-1 über `rechnung_ausstellen` — die Nummer zieht die Datenbank.
  return rechnungAnlegen(BETRIEB, {
    projectNumber: 'B-RL',
    customerName: 'Bauträger Nord',
    address: 'Hauptstraße 1, 2700 Wiener Neustadt',
    invoiceDate: '2026-08-01', leistungVon: '2026-08-01', leistungBis: '2026-08-01',
    dueDate: '2026-08-31',
    subtotalNetto: 10000,
    totalNetto: 10000,
    totalVat: 2000,
    totalBrutto: 12000,
    vatRate: 0.2,
    paymentStatus: 'Offen',
    positions: [{ label: 'Installation', qty: 1, unit: 'Pauschale', unitPrice: 10000, netto: 10000 }],
    ...extra,
  });
}

const haft = (bis = '2029-08-01') => ({
  ruecklassArt: 'haft' as const, ruecklassProzent: 5, ruecklassBetrag: 600, ruecklassBis: bis,
});

const lies = async (id: string) =>
  (await buch.client.from('invoices').select('total_vat, ruecklass_art, ruecklass_prozent, ruecklass_betrag, ruecklass_bis').eq('id', id).single()).data;

const zaehler = async (heute: string) =>
  ((await buch.client.rpc('offene_posten', { p_heute: heute })).data as Array<{ mahnungen: number }>)[0].mahnungen;

describe('Rücklass anlegen', () => {
  it('ein Haftrücklass wird gespeichert — die Umsatzsteuer bleibt voll', async () => {
    const id = await anlegen(haft());
    expect(await lies(id)).toEqual({
      total_vat: 2000, ruecklass_art: 'haft', ruecklass_prozent: 5, ruecklass_betrag: 600, ruecklass_bis: '2029-08-01',
    });
  });

  it('ein falsch gerechneter Betrag wird abgewiesen, einer innerhalb eines Cents nicht', async () => {
    await expect(anlegen({ ...haft(), ruecklassBetrag: 599 })).rejects.toThrow(/falsch gerechnet/);
    await expect(anlegen({ ...haft(), ruecklassBetrag: 600.01 })).resolves.toBeTruthy();
  });

  it('nur vollständig, nur zur passenden Rechnungsart, fällig nach dem Rechnungsdatum — mit Skonto seit 10.10.2026', async () => {
    await expect(anlegen({ ruecklassArt: 'haft', ruecklassProzent: 5 })).rejects.toThrow(/Art, Prozentsatz und Fälligkeit/);
    await expect(anlegen({ ...haft(), ruecklassArt: 'deckung' })).rejects.toThrow(/Teilrechnung/);
    await expect(anlegen({ ...haft(), skontoProzent: 2, skontoBis: '2026-08-10' })).resolves.toBeTruthy();
    await expect(anlegen({ ...haft('2026-07-01') })).rejects.toThrow(/nach dem Rechnungsdatum/);
    await expect(anlegen({ ...haft(), ruecklassProzent: 25, ruecklassBetrag: 3000 })).rejects.toThrow(/zwischen 0 und 20/);
  });

  it('Gegenprobe: ohne Rücklass bleibt alles leer', async () => {
    const id = await anlegen();
    expect(await lies(id)).toMatchObject({ ruecklass_art: null, ruecklass_betrag: null, ruecklass_bis: null });
  });

  it('ist eingefroren wie der Rest des Belegs', async () => {
    const id = await anlegen(haft());
    const { error } = await buch.client.from('invoices').update({ ruecklass_bis: '2027-01-01' }).eq('id', id);
    expect(error?.code).toBe('42501');
  });
});

describe('Die Zahl am Menüpunkt Rechnungen', () => {
  it('ist nur noch der Rücklass offen, zählt sie ihn erst ab seiner Fälligkeit', async () => {
    const vorher = await zaehler('2026-10-05');
    const id = await anlegen(haft('2026-12-01'));
    // Ohne Zahlung ist der übrige Betrag überfällig — die Rechnung zählt.
    expect(await zaehler('2026-10-05')).toBe(vorher + 1);
    await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-09-01', betrag: 11400, art: 'Überweisung' });
    // Offen ist nur der Rücklass, fällig erst im Dezember — sie zählt nicht.
    expect(await zaehler('2026-10-05')).toBe(vorher);
    // Nach seiner Fälligkeit zählt sie wieder.
    expect(await zaehler('2026-12-02')).toBe(vorher + 1);
  });
});

describe('Skonto auf den Zahlbetrag (10.10.2026)', () => {
  /*
    12.000 € mit 600 € Haftrücklass und 2 % Skonto: der Kunde zahlt in der
    Frist 11.400 € abzüglich 2 % — zugesagt sind 228 €, nicht 240 € auf den
    ganzen Rechnungsbetrag. Der Rücklass wird später ohne Skonto ausgezahlt.
  */
  it('der Skonto ist höchstens 2 % des Zahlbetrags — auf den ganzen Betrag wäre er zu hoch', async () => {
    const id = await anlegen({ ...haft(), skontoProzent: 2, skontoBis: '2026-08-10' });
    await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-08-09', betrag: 11172, art: 'Überweisung' });
    await expect(createZahlung(BETRIEB, { invoiceId: id, datum: '2026-08-09', betrag: 240, art: 'Skonto' }))
      .rejects.toThrow(/höchstens 228,00/);
    await expect(createZahlung(BETRIEB, { invoiceId: id, datum: '2026-08-09', betrag: 228, art: 'Skonto' })).resolves.toBeTruthy();
    // Offen ist danach genau der Rücklass.
    const { data } = await buch.client.from('invoices').select('total_brutto, bezahlt_betrag').eq('id', id).single();
    expect(Number(data!.total_brutto) - Number(data!.bezahlt_betrag)).toBe(600);
  });

  it('Gegenprobe: ohne Rücklass bleibt es der ganze Rechnungsbetrag', async () => {
    const id = await anlegen({ skontoProzent: 2, skontoBis: '2026-08-10' });
    await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-08-09', betrag: 11760, art: 'Überweisung' });
    await expect(createZahlung(BETRIEB, { invoiceId: id, datum: '2026-08-09', betrag: 240, art: 'Skonto' })).resolves.toBeTruthy();
  });
});

describe('Rücklass durch Bankgarantie abgelöst (10.10.2026)', () => {
  const garantie = (id: string, felder: Record<string, unknown>) =>
    buch.client.from('invoices').update(felder).eq('id', id);

  it('lässt sich nach der Ausstellung erfassen — und macht den Rücklass ab der Ablöse fällig', async () => {
    const vorher = await zaehler('2026-10-05');
    const id = await anlegen(haft('2029-08-01'));
    await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-09-01', betrag: 11400, art: 'Überweisung' });
    expect(await zaehler('2026-10-05')).toBe(vorher);
    // Abgelöst am 01.11.: am 05.10. noch nicht fällig.
    expect((await garantie(id, { ruecklass_garantie_am: '2026-11-01', ruecklass_garantie_bank: 'Raiffeisen', ruecklass_garantie_nr: 'G-1', ruecklass_garantie_bis: '2029-08-01' })).error).toBeNull();
    expect(await zaehler('2026-10-05')).toBe(vorher);
    // Abgelöst am 01.10.: seither fällig.
    expect((await garantie(id, { ruecklass_garantie_am: '2026-10-01' })).error).toBeNull();
    expect(await zaehler('2026-10-05')).toBe(vorher + 1);
    // Zurückgenommen: wieder der vereinbarte Tag.
    expect((await garantie(id, { ruecklass_garantie_am: null, ruecklass_garantie_bank: null, ruecklass_garantie_nr: null, ruecklass_garantie_bis: null })).error).toBeNull();
    expect(await zaehler('2026-10-05')).toBe(vorher);
  });

  it('nur an einer Rechnung mit Rücklass, und nie ohne Tag der Ablöse', async () => {
    const ohne = await anlegen();
    expect((await garantie(ohne, { ruecklass_garantie_am: '2026-10-01' })).error?.code).toBe('23514');
    const mit = await anlegen(haft());
    expect((await garantie(mit, { ruecklass_garantie_bank: 'Raiffeisen' })).error?.code).toBe('23514');
  });

  it('die Startseite findet Garantien nach ihrem Ende — auch an einer bezahlten Rechnung', async () => {
    const id = await anlegen(haft('2029-08-01'));
    await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-09-01', betrag: 12000, art: 'Überweisung' });
    expect((await garantie(id, {
      ruecklass_garantie_am: '2026-09-01', ruecklass_garantie_bank: 'Erste', ruecklass_garantie_nr: 'G-77', ruecklass_garantie_bis: '2031-03-15',
    })).error).toBeNull();
    const treffer = await rechnungen.listGarantienEndenIn(BETRIEB, '2031-03-01', '2031-03-31');
    expect(treffer.filter((r) => r.id === id).map((r) => [r.ruecklassGarantieBank, r.ruecklassGarantieNr, r.ruecklassGarantieBis]))
      .toEqual([['Erste', 'G-77', '2031-03-15']]);
    // Gegenprobe: ausserhalb des Zeitraums nicht.
    expect((await rechnungen.listGarantienEndenIn(BETRIEB, '2031-04-01', '2031-04-30')).some((r) => r.id === id)).toBe(false);
  });

  it('der vereinbarte Rücklass selbst bleibt eingefroren', async () => {
    const id = await anlegen(haft());
    expect((await garantie(id, { ruecklass_garantie_am: '2026-10-01', ruecklass_bis: '2027-01-01' })).error?.code).toBe('42501');
  });
});

/*
  DURCHSICHT 23.11.2026, G-3 mit K-2: der Haftrücklass der Schlussrechnung
  rechnet samt den Teilrechnungen, die ihre Belege selbst verbraucht haben;
  mit ihr lassen sich die Deckungsrücklässe fällig stellen.
*/
describe('Haftrücklass von der ganzen Leistung (G-3)', () => {
  let nr = 0;
  /** Eine Teilrechnung mit eigener Zeitbuchung: 48.000 € brutto. */
  async function teilMitBeleg(projekt: string, extra: Partial<rechnungen.NewInvoice> = {}): Promise<string> {
    nr += 1;
    const { data, error } = await admin.from('time_entries').insert({
      id: crypto.randomUUID(), company_id: BETRIEB, user_id: buch.uid, date: `2026-06-${String(nr).padStart(2, '0')}`,
      status: 'Anwesend', start_time: '07:00', end_time: '08:00', break_duration: 0, project_number: projekt,
    }).select('id').single();
    if (error) throw new Error(error.message);
    return anlegen({
      projectNumber: projekt, art: 'teil', totalNetto: 40000, subtotalNetto: 40000, totalVat: 8000, totalBrutto: 48000,
      positions: [{ label: 'Teil', qty: 1, unit: 'Pauschale', unitPrice: 40000, netto: 40000 }],
      linkedEntries: [data.id as string], ...extra,
    });
  }
  const schluss = (projekt: string, extra: Partial<rechnungen.NewInvoice> = {}) => anlegen({
    projectNumber: projekt, art: 'schluss',
    ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBis: '2029-08-01', ruecklassBasis: 'brutto', ...extra,
  });

  it('rechnet Teil- und Schlussrechnung zusammen, brutto oder netto; eine falsche Grundlage wird abgewiesen', async () => {
    await teilMitBeleg('B-G3');
    // Storniert zählt nicht, eine andere Baustelle auch nicht.
    await rechnungen.cancelInvoice({ id: await teilMitBeleg('B-G3') } as Parameters<typeof rechnungen.cancelInvoice>[0], 'Probe');
    await teilMitBeleg('B-G3-ANDERE');
    await expect(schluss('B-G3', { ruecklassGrundlage: 12000, ruecklassBetrag: 600 })).rejects.toThrow(/ganzen Leistung/);
    await expect(schluss('B-G3', { ruecklassGrundlage: 60000, ruecklassBetrag: 600 })).rejects.toThrow(/falsch gerechnet/);
    await expect(schluss('B-G3', { ruecklassGrundlage: 60000, ruecklassBasis: 'netto', ruecklassBetrag: 3000 })).rejects.toThrow(/ganzen Leistung/);
    const id = await schluss('B-G3', { ruecklassGrundlage: 60000, ruecklassBetrag: 3000 });
    const { data } = await buch.client.from('invoices').select('ruecklass_grundlage, ruecklass_basis, ruecklass_betrag').eq('id', id).single();
    expect(data).toEqual({ ruecklass_grundlage: 60000, ruecklass_basis: 'brutto', ruecklass_betrag: 3000 });
    // Eingefroren wie der Rest des Belegs.
    expect((await buch.client.from('invoices').update({ ruecklass_grundlage: 1 }).eq('id', id)).error?.code).toBe('42501');
  });

  it('vom Netto bemessen, wenn der Vertrag es so sagt', async () => {
    await teilMitBeleg('B-G3-N');
    await expect(schluss('B-G3-N', { ruecklassGrundlage: 50000, ruecklassBasis: 'netto', ruecklassBetrag: 2500 })).resolves.toBeTruthy();
  });

  /*
    G-10: eine Rechnungskorrektur mindert, was verrechnet ist — die Grundlage
    ebenso, und „noch offen“ beim Fälligstellen. App und Datenbank rechnen
    dieselbe Zahl (`ruecklassGrundlage`, `offenerRuecklass`).
  */
  it('eine berichtigte Teilrechnung zählt nur mit dem, was von ihr übrig ist', async () => {
    const id = await teilMitBeleg('B-G3-K', { ruecklassArt: 'deckung', ruecklassProzent: 5, ruecklassBetrag: 2400, ruecklassBis: '2027-06-30' });
    const mindern = (netto: number) => rechnungen.rechnungskorrekturAusstellen({
      rechnungId: id, grund: 'Nachlass', praefix: 'RE', versuch: crypto.randomUUID(),
      positionen: [{ label: 'Nachlass', qty: 1, unit: 'Pauschale', unitPrice: netto }],
    });
    await mindern(10000);
    const [teil] = (await rechnungen.listInvoicesByIds(BETRIEB, [id]));
    const summen = { gesamtNetto: 10000, gesamtBrutto: 12000 };
    const brutto = ruecklassGrundlage({ art: 'schluss', basis: 'brutto', summen, teile: [teil] });
    expect(brutto).toBe(48000);
    expect(ruecklassGrundlage({ art: 'schluss', basis: 'netto', summen, teile: [teil] })).toBe(40000);
    await expect(schluss('B-G3-K', { ruecklassGrundlage: 60000, ruecklassBetrag: 3000 })).rejects.toThrow(/ganzen Leistung/);
    await expect(schluss('B-G3-K', { ruecklassGrundlage: brutto, ruecklassBetrag: 2400 })).resolves.toBeTruthy();

    // 36.000 € sind noch geschuldet; bezahlt bis auf 100 € ist genau das der offene Rücklass …
    await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-09-01', betrag: 35900, art: 'Überweisung' });
    expect(offenerRuecklass((await rechnungen.listInvoicesByIds(BETRIEB, [id]))[0])).toBe(100);
    await expect(rechnungen.ruecklassFaelligStellen([id], '2026-09-30')).resolves.toBeUndefined();
    // … und ohne Rest ist nichts mehr fällig zu stellen, obwohl nur 36.000 von 48.000 € geflossen sind.
    await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-09-02', betrag: 100, art: 'Überweisung' });
    expect(offenerRuecklass((await rechnungen.listInvoicesByIds(BETRIEB, [id]))[0])).toBe(0);
    await expect(rechnungen.ruecklassFaelligStellen([id], '2026-10-01')).rejects.toThrow(/kein Rücklass mehr offen/);
  });

  it('eine ältere Fassung ohne Grundlage geht bis zum Stichtag durch, danach nicht; ohne Teilrechnungen immer', async () => {
    await teilMitBeleg('B-G3-ALT');
    await expect(schluss('B-G3-ALT', { ruecklassBasis: undefined, ruecklassBetrag: 600 })).resolves.toBeTruthy();
    /*
      Nach dem Stichtag: in einer eigenen Transaktion mit vorgezogenem Tag,
      danach zurückgerollt — der gemeinsame Bestand behält seinen.
    */
    await teilMitBeleg('B-G3-SPAET');
    const nachStichtag = async (extra: Partial<rechnungen.NewInvoice>): Promise<string | null> => {
      let ruf: Record<string, unknown> = {};
      clientEinreichen({
        rpc: async (_: string, a: Record<string, unknown>) => { ruf = a; return { data: null, error: new Error('nur abgefangen') }; },
      } as never);
      await schluss('B-G3-SPAET', extra).catch(() => undefined);
      clientEinreichen(buch.client);
      const db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
      await db.connect();
      try {
        await db.query('begin');
        await db.query(`create or replace function app.ruecklass_alte_grundlage_bis() returns date
          language sql immutable set search_path = '' as 'select date ''2020-01-01'''`);
        await db.query(`select set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify({ sub: buch.uid, role: 'authenticated', app_metadata: { company_id: BETRIEB } }),
        ]);
        await db.query('set local role authenticated');
        const namen = Object.keys(ruf);
        await db.query(
          `select public.rechnung_ausstellen(${namen.map((n, i) => `${n} => $${i + 1}`).join(', ')})`,
          namen.map((n) => (ruf[n] !== null && typeof ruf[n] === 'object' ? JSON.stringify(ruf[n]) : ruf[n])),
        );
        return null;
      } catch (e) {
        return (e as Error).message;
      } finally {
        await db.query('rollback');
        await db.end();
      }
    };
    expect(await nachStichtag({ ruecklassBasis: undefined, ruecklassBetrag: 600 })).toMatch(/App neu laden/);
    expect(await nachStichtag({ ruecklassGrundlage: 60000, ruecklassBetrag: 3000 })).toBeNull();
    // Keine Teilrechnung: die eigene Leistung, wie bisher.
    await expect(schluss('B-G3-OHNE', { ruecklassBasis: undefined, ruecklassBetrag: 600 })).resolves.toBeTruthy();
  });

  describe('Deckungsrücklass fällig stellen', () => {
    const deckung = { ruecklassArt: 'deckung' as const, ruecklassProzent: 5, ruecklassBetrag: 2400, ruecklassBis: '2027-06-30' };
    const gestellt = async (id: string) =>
      (await buch.client.from('invoices').select('ruecklass_faellig_gestellt, ruecklass_bis').eq('id', id).single()).data;

    it('zieht die Fälligkeit vor — für die Zahl am Menüpunkt und wieder zurück; der Tag auf dem Beleg bleibt', async () => {
      const id = await teilMitBeleg('B-D1', deckung);
      await createZahlung(BETRIEB, { invoiceId: id, datum: '2026-08-05', betrag: 45600, art: 'Überweisung' });
      const vorher = await zaehler('2026-10-05');
      await rechnungen.ruecklassFaelligStellen([id], '2026-09-30');
      expect(await gestellt(id)).toEqual({ ruecklass_faellig_gestellt: '2026-09-30', ruecklass_bis: '2027-06-30' });
      expect(await zaehler('2026-10-05')).toBe(vorher + 1);
      await rechnungen.ruecklassFaelligStellen([id], null);
      expect(await zaehler('2026-10-05')).toBe(vorher);
    });

    it('nur nach vorn, nur offen, nur Deckung, nicht nach einer Bankgarantie — und alle oder keinen', async () => {
      const gut = await teilMitBeleg('B-D2', deckung);
      await expect(rechnungen.ruecklassFaelligStellen([gut], '2027-07-01')).rejects.toThrow(/nur vorziehen/);
      await expect(rechnungen.ruecklassFaelligStellen([gut], '2026-07-01')).rejects.toThrow(/nur vorziehen/);
      const abgeloest = await teilMitBeleg('B-D2', deckung);
      expect((await buch.client.from('invoices').update({ ruecklass_garantie_am: '2026-10-01' }).eq('id', abgeloest)).error).toBeNull();
      await expect(rechnungen.ruecklassFaelligStellen([gut, abgeloest], '2026-09-30')).rejects.toThrow(/Bankgarantie/);
      expect((await gestellt(gut))?.ruecklass_faellig_gestellt).toBeNull();
      const bezahlt = await teilMitBeleg('B-D2', deckung);
      await createZahlung(BETRIEB, { invoiceId: bezahlt, datum: '2026-08-05', betrag: 48000, art: 'Überweisung' });
      await expect(rechnungen.ruecklassFaelligStellen([bezahlt], '2026-09-30')).rejects.toThrow(/kein Rücklass mehr offen/);
      await expect(rechnungen.ruecklassFaelligStellen([await anlegen(haft())], '2026-09-30')).rejects.toThrow(/keinen Deckungsrücklass/);
      await expect(rechnungen.ruecklassFaelligStellen([crypto.randomUUID()], '2026-09-30')).rejects.toThrow(/gibt es hier nicht/);
    });

    it('nur über diesen Weg und nicht für Mitarbeiter', async () => {
      const id = await teilMitBeleg('B-D3', deckung);
      expect((await buch.client.from('invoices').update({ ruecklass_faellig_gestellt: '2026-09-30' }).eq('id', id)).error?.code).toBe('42501');
      const monteur = await konto(BETRIEB, 'Mitarbeiter', 'rlmont');
      expect((await monteur.client.rpc('ruecklass_faellig_stellen', { p_rechnungen: [id], p_tag: '2026-09-30' })).error?.code).toBe('42501');
    });
  });
});
