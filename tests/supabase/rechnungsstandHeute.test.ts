/**
 * „ÜBERFÄLLIG“ ENTSTEHT BEIM LESEN (N-G-6, E-B7) — App und Datenbank gleich.
 *
 * Die Regel steht zweimal: `standHeute` (shared/forderungen.ts) für alles, was
 * die App lädt, und `app.rechnungsstand_heute` für die zwei Funktionen, die
 * den Stand als Wort hinausgeben. Hier rechnen beide über dieselben
 * Rechnungen, mit jedem gespeicherten Stand, Fälligkeit davor, heute und
 * danach, Teilzahlung und Rücklass.
 *
 * Gegenprobe: ohne `20261227010000_rechnungsstand_heute.sql` nennt die
 * Datenauskunft das gespeicherte Wort — rot.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { listInvoiceKoepfeForCustomer, listInvoicesInRange, listUnpaidInvoiceKoepfe } from '@/lib/db/pg/invoices';
import { standWieAlteApp } from './rechnungFuerPruefung';
import { standHeute } from '@shared/forderungen';

const BETRIEB = 'stand-heute';
const wien = (tage: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date(Date.now() + tage * 86_400_000));
const HEUTE = wien(0);
let chef: Konto;
let kunde: string;

type Zeile = Record<string, unknown> & { invoice_number: string; payment_status: string };
const zeilen: Zeile[] = [];

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  chef = await konto(BETRIEB, 'Geschäftsführung', 'stand-chef');
  kunde = crypto.randomUUID();
  const k = await admin.from('customers').insert({ id: kunde, company_id: BETRIEB, name: 'Familie Huber', kundenart: 'privat' });
  if (k.error) throw new Error(k.error.message);
  let nr = 0;
  const r = (p: Record<string, unknown>) => zeilen.push({
    company_id: BETRIEB, invoice_number: `RE-S-${++nr}`, project_number: 'B-S', customer_id: kunde, customer_name: 'Familie Huber',
    invoice_date: wien(-40), total_netto: 1000, total_vat: 200, total_brutto: 1200, vat_rate: 20, payment_status: 'Offen', bezahlt_betrag: 0,
    due_date: wien(-1), ruecklass_art: null, ruecklass_prozent: null, ruecklass_betrag: null, ruecklass_bis: null, ruecklass_garantie_am: null, ...p,
  });
  for (const tage of [-30, -1, 0, 1]) {
    for (const payment_status of ['Offen', 'Überfällig']) r({ payment_status, due_date: wien(tage) });
    r({ payment_status: 'Teilbezahlt', bezahlt_betrag: 400, due_date: wien(tage) });
  }
  r({ payment_status: 'Bezahlt', bezahlt_betrag: 1200 });
  r({ payment_status: 'Überzahlt', bezahlt_betrag: 1300 });
  r({ payment_status: 'Storniert', cancelled_at: new Date().toISOString(), cancellation_note: 'Test' });
  // Rücklass: ganz einbehalten oder in Teilen, noch nicht fällig, fällig, durch Garantie abgelöst.
  for (const betrag of [120, 1200]) {
    const ruecklass = { ruecklass_art: 'haft', ruecklass_prozent: 10, ruecklass_betrag: betrag };
    r({ ...ruecklass, ruecklass_bis: wien(300) });
    r({ ...ruecklass, ruecklass_bis: wien(-1) });
    r({ ...ruecklass, ruecklass_bis: wien(300), due_date: wien(3) });
    r({ ...ruecklass, ruecklass_bis: wien(300), ruecklass_garantie_am: wien(-2) });
  }
  const { error } = await admin.from('invoices').insert(zeilen);
  if (error) throw new Error(error.message);
  clientEinreichen(chef.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

const alsApp = (z: Zeile) => standHeute({
  paymentStatus: z.payment_status as 'Offen', dueDate: String(z.due_date), totalBrutto: Number(z.total_brutto), bezahltBetrag: Number(z.bezahlt_betrag),
  ruecklassBetrag: z.ruecklass_betrag as number | null, ruecklassBis: z.ruecklass_bis as string | null, ruecklassGarantieAm: z.ruecklass_garantie_am as string | null,
}, HEUTE);
const soll = () => Object.fromEntries(zeilen.map((z) => [z.invoice_number, alsApp(z)]));
const gelesen = (rs: { invoiceNumber: string; paymentStatus: string }[]) => Object.fromEntries(rs.map((r) => [r.invoiceNumber, r.paymentStatus]));

describe('Der Stand einer Rechnung, wie er heute gilt', () => {
  it('die Prüfdaten treffen beide Richtungen', () => {
    const paare = new Set(zeilen.map((z) => `${z.payment_status}→${alsApp(z)}`));
    for (const p of ['Offen→Überfällig', 'Offen→Offen', 'Überfällig→Überfällig', 'Überfällig→Offen', 'Teilbezahlt→Teilbezahlt']) expect(paare).toContain(p);
  });

  it('Datenauskunft der Datenbank und App nennen dasselbe', async () => {
    const { data, error } = await chef.client.rpc('person_auskunft', { p_art: 'kunde', p_id: kunde });
    expect(error).toBeNull();
    const rechnungen = (data as { daten: { rechnungen: Zeile[] } }).daten.rechnungen;
    expect(Object.fromEntries(rechnungen.map((r) => [r.invoice_number, r.payment_status]))).toEqual(soll());
  });

  it('jeder Weg der App nennt ihn — Kundenakte, Export, offene Rechnungen', async () => {
    expect(gelesen(await listInvoiceKoepfeForCustomer(BETRIEB, kunde))).toEqual(soll());
    expect(gelesen(await listInvoicesInRange(BETRIEB, wien(-60), HEUTE))).toEqual(soll());
    expect(soll()).toMatchObject(gelesen(await listUnpaidInvoiceKoepfe(BETRIEB)));
  });

  it('Lesen schreibt nichts: der gespeicherte Stand bleibt', async () => {
    const { data } = await admin.from('invoices').select('invoice_number, payment_status').eq('company_id', BETRIEB);
    expect(Object.fromEntries(data!.map((z) => [z.invoice_number, z.payment_status])))
      .toEqual(Object.fromEntries(zeilen.map((z) => [z.invoice_number, z.payment_status])));
  });

  it('eine ältere App-Fassung darf das Wort weiter schreiben — nach dem Ziel, nicht davor', async () => {
    const { data } = await admin.from('invoices').select('id, invoice_number').eq('company_id', BETRIEB).eq('payment_status', 'Offen').is('ruecklass_art', null);
    const id = (tage: number) => data!.find((d) => d.invoice_number === zeilen.find((z) => z.payment_status === 'Offen' && z.due_date === wien(tage))!.invoice_number)!.id;
    await standWieAlteApp(id(-30), 'Überfällig');
    await expect(standWieAlteApp(id(1), 'Überfällig')).rejects.toThrow(/Zahlungsziel/);
  });
});
