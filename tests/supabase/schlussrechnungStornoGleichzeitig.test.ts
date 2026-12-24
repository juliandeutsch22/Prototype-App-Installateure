/**
 * Storno einer Anzahlung und Schlussrechnung im selben Augenblick (Dezember
 * 2026, G4) — gegen eine echte Datenbank, mit zwei offenen Transaktionen.
 *
 * Ohne `20261224018000_storno_sperrt_baustelle.sql` sieht keine die andere:
 * die Schlussrechnung zieht eine Anzahlung ab, die im selben Moment storniert
 * wird, und beide gelten. Der Kunde bekäme die Anzahlung zweimal gutgeschrieben.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Client } from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { cancelInvoice, rechnungErsetzen, type NewInvoice } from '@/lib/db/pg/invoices';
import { rechnungAusgestellt } from './rechnungFuerPruefung';
import { clientEinreichen, type WithId } from '@/lib/db/pg/kern';
import type { Invoice, Vorrechnung } from '@/types';

const VERBINDUNG = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const BETRIEB = 'schluss-storno-g4';
let buch: Konto;
let baustelle = '';
let lauf = 0;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  buch = await konto(BETRIEB, 'Buchhaltung', 'g4buch');
  clientEinreichen(buch.client);
}, 120_000);
afterAll(() => clientEinreichen(null));
beforeEach(() => { lauf += 1; baustelle = `B-G4-${lauf}`; });

function heute(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
}
const vorlage = (extra: Partial<NewInvoice> = {}) => ({
  projectNumber: baustelle, customerName: 'Familie Huber', address: 'Gartengasse 4, 8200 Gleisdorf',
  invoiceDate: heute(), leistungVon: heute(), leistungBis: heute(), dueDate: heute(),
  subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen' as const,
  positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
  ...extra,
});
const schlussMit = (a: { id: string; invoiceNumber: string }) => {
  const abzug: Vorrechnung = { invoiceId: a.id, invoiceNumber: a.invoiceNumber, invoiceDate: heute(), netto: 1000, vat: 200, brutto: 1200 };
  return vorlage({
    art: 'schluss', vorrechnungen: [abzug], subtotalNetto: 2000, gesamtNetto: 2000, gesamtVat: 400, gesamtBrutto: 2400,
    positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 2000, netto: 2000 }],
  });
};
const stornieren = (id: string) => cancelInvoice({ id } as WithId<Invoice>, 'Betrag falsch');
const warten = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
const status = async (id: string) =>
  (await admin.from('invoices').select('payment_status').eq('id', id).single()).data!.payment_status as string;

/**
 * Eine offene Transaktion mit dem Konto der Buchhaltung. `darin` lässt die
 * Datenschicht der App in ihr laufen — dieselben Aufrufe, nur dass das Ende
 * der Transaktion hier bestimmt wird.
 */
async function transaktion() {
  const db = new Client({ connectionString: VERBINDUNG });
  await db.connect();
  const { data } = await admin.auth.admin.getUserById(buch.uid);
  const anspruch = JSON.parse(Buffer.from(buch.token.split('.')[1], 'base64url').toString());
  await db.query('begin');
  await db.query(`select set_config('request.jwt.claims', $1, true), set_config('role', 'authenticated', true)`,
    [JSON.stringify({ ...anspruch, app_metadata: data.user!.app_metadata })]);
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const namen = Object.keys(args);
      try {
        const { rows } = await db.query(
          `select public.${name}(${namen.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as wert`,
          namen.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n])),
        );
        return { data: rows[0].wert, error: null };
      } catch (e) {
        return { data: null, error: e };
      }
    },
  } as unknown as SupabaseClient;
  return {
    darin<T>(tun: () => Promise<T>): Promise<T> {
      clientEinreichen(client);
      try { return tun(); } finally { clientEinreichen(buch.client); }
    },
    async ende(wie: 'commit' | 'rollback') { await db.query(wie); await db.end(); },
  };
}

describe('Storno der Anzahlung und Schlussrechnung gleichzeitig (G4)', () => {
  it('läuft der Storno schon, wartet die Schlussrechnung — und zieht die stornierte Anzahlung nicht ab', async () => {
    const a = await rechnungAusgestellt(BETRIEB, vorlage({ art: 'anzahlung' }));
    const storno = await transaktion();
    await storno.darin(() => stornieren(a.id));
    const schluss = rechnungAusgestellt(BETRIEB, schlussMit(a)).then(() => 'ausgestellt', (e: Error) => e.message);
    await warten(500);
    await storno.ende('commit');
    expect(await schluss).toMatch(/ist storniert/);
    expect(await status(a.id)).toBe('Storniert');
  }, 60_000);

  it('läuft die Schlussrechnung schon, wartet der Storno — und wird abgewiesen', async () => {
    const a = await rechnungAusgestellt(BETRIEB, vorlage({ art: 'anzahlung' }));
    const t = await transaktion();
    await t.darin(() => rechnungAusgestellt(BETRIEB, schlussMit(a)));
    const storno = stornieren(a.id).then(() => 'storniert', (e: Error) => e.message);
    await warten(500);
    await t.ende('commit');
    expect(await storno).toMatch(/auf einer anderen abgezogen/);
    expect(await status(a.id)).toBe('Offen');
  }, 60_000);

  it('„Stornieren und neu ausstellen“ und eine neue Rechnung derselben Baustelle sperren einander nicht aus', async () => {
    const a = await rechnungAusgestellt(BETRIEB, vorlage({ art: 'anzahlung' }));
    // Eine dritte Sitzung hält die Sperre der Baustelle, bis beide Aufrufe anstehen.
    const halt = new Client({ connectionString: VERBINDUNG });
    await halt.connect();
    await halt.query('begin');
    await halt.query('select pg_advisory_xact_lock(hashtext($1))', [`schlussrechnung:${BETRIEB}:${baustelle.toLowerCase()}`]);
    const ersetzen = rechnungErsetzen(BETRIEB, { id: a.id, grund: 'Betrag falsch' }, vorlage({ art: 'anzahlung' }), { praefix: 'RE' })
      .then(() => 'ausgestellt', (e: Error) => e.message);
    await warten(500);
    const neu = rechnungAusgestellt(BETRIEB, vorlage({ art: 'anzahlung' })).then(() => 'ausgestellt', (e: Error) => e.message);
    await warten(500);
    await halt.query('commit');
    await halt.end();
    expect(await Promise.all([ersetzen, neu])).toEqual(['ausgestellt', 'ausgestellt']);
  }, 60_000);

  it('gleich geblieben: nacheinander geht beides wie bisher, die Nummern sind lückenlos', async () => {
    const a = await rechnungAusgestellt(BETRIEB, vorlage({ art: 'anzahlung' }));
    const s = await rechnungAusgestellt(BETRIEB, schlussMit(a));
    await expect(stornieren(a.id)).rejects.toThrow(/auf einer anderen abgezogen/);
    await stornieren(s.id);
    await stornieren(a.id);
    await expect(stornieren(a.id)).rejects.toThrow(/bereits storniert/);
    await expect(stornieren(crypto.randomUUID())).rejects.toThrow(/gibt es nicht/);
    await expect(rechnungAusgestellt(BETRIEB, schlussMit(a))).rejects.toThrow(/ist storniert/);
    const { data } = await admin.from('invoices').select('invoice_number').eq('company_id', BETRIEB).order('invoice_number');
    const lfd = data!.map((r) => Number((r.invoice_number as string).split('-').pop()));
    expect(lfd).toEqual(lfd.map((_, i) => lfd[0] + i));
  }, 60_000);
});
