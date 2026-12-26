/**
 * Rechnungen suchen und in der Kundenakte — gegen die echte Datenbank.
 *
 * Die Liste lädt nur die jüngsten Rechnungen; die Suche geht über alle. Und
 * die Kundenakte findet die Rechnungen eines Kunden über seine Baustellen —
 * eine Rechnung trägt den Namen als Text, nicht die Kundenkennung.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { admin, ANON, API, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import {
  listInvoiceKoepfeForCustomer, listInvoiceKoepfeForProject, listInvoicesForProject, sucheRechnungen, zaehleRechnungenDesKunden,
} from '@/lib/db/pg/invoices';
import { imArbeitsstand, offeneSumme } from '@/features/invoices/zahlstand';

const BETRIEB = 'rechnungen-suche';
const FREMD = 'rechnungen-suche-fremd';

let buch: Konto;
let huber: string;
let baustelleHuber: string;
let baustelleMaier: string;

async function rechnung(betrieb: string, nummer: string, felder: Record<string, unknown>) {
  const { error } = await admin.from('invoices').insert({
    company_id: betrieb, invoice_number: nummer, invoice_date: '2025-03-10', due_date: '2025-03-24',
    total_netto: 100, total_vat: 20, total_brutto: 120, payment_status: 'Offen', ...felder,
  });
  if (error) throw new Error(error.message);
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  buch = await konto(BETRIEB, 'Buchhaltung', 'rsbuch');
  clientEinreichen(buch.client);

  const k = await admin.from('customers').insert({ company_id: BETRIEB, name: 'Familie Huber' })
    .select('id').single();
  huber = k.data!.id;
  const p1 = await admin.from('projects').insert({
    company_id: BETRIEB, project_number: '2025-007', customer_name: 'Familie Huber', customer_id: huber, status: 'Aktiv',
  }).select('id').single();
  baustelleHuber = p1.data!.id;
  const p2 = await admin.from('projects').insert({
    company_id: BETRIEB, project_number: '2025-008', customer_name: 'Maier', status: 'Aktiv',
  }).select('id').single();
  baustelleMaier = p2.data!.id;

  await rechnung(BETRIEB, 'RE-2025-1001', { project_number: '2025-007', customer_name: 'Familie Huber' });
  // Unter dem ALTEN Namen, vor einer Umbenennung — gehört trotzdem dazu.
  await rechnung(BETRIEB, 'RE-2025-1002', { project_number: '2025-007', customer_name: 'Huber Franz' });
  await rechnung(BETRIEB, 'RE-2025-1003', { project_number: '2025-008', customer_name: 'Maier' });
  // Gleicher Name, fremder Betrieb.
  await rechnung(FREMD, 'RE-2025-1001', { project_number: '2025-007', customer_name: 'Familie Huber' });
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('Rechnungen suchen', () => {
  it('findet nach Nummer, Kunde und Baustelle — auch mitten im Wort', async () => {
    expect((await sucheRechnungen(BETRIEB, '1003')).map((r) => r.invoiceNumber)).toEqual(['RE-2025-1003']);
    expect((await sucheRechnungen(BETRIEB, 'uber')).map((r) => r.invoiceNumber).sort())
      .toEqual(['RE-2025-1001', 'RE-2025-1002']);
    expect((await sucheRechnungen(BETRIEB, '2025-008')).map((r) => r.customerName)).toEqual(['Maier']);
  });

  it('nur im eigenen Betrieb, und ein leerer Begriff sucht nichts', async () => {
    expect(await sucheRechnungen(BETRIEB, 'RE-2025-1001')).toHaveLength(1);
    expect(await sucheRechnungen(BETRIEB, '  ')).toEqual([]);
  });

  it('übersteht Satzzeichen im Begriff', async () => {
    await expect(sucheRechnungen(BETRIEB, 'Huber, Franz (alt)')).resolves.toEqual([]);
  });
});

describe('Die Rechnungen eines Kunden', () => {
  it('über seine Baustellen — auch unter einem alten Namen', async () => {
    const r = await listInvoiceKoepfeForCustomer(BETRIEB, huber);
    expect(r.map((x) => x.invoiceNumber).sort()).toEqual(['RE-2025-1001', 'RE-2025-1002']);
  });

  it('und über die Kundenkennung, wo sie auf der Rechnung steht', async () => {
    await rechnung(BETRIEB, 'RE-2025-1004', {
      project_number: '2025-008', customer_name: 'Familie Huber', customer_id: huber,
    });
    const r = await listInvoiceKoepfeForCustomer(BETRIEB, huber);
    expect(r.map((x) => x.invoiceNumber)).toContain('RE-2025-1004');
    expect(r.map((x) => x.invoiceNumber)).not.toContain('RE-2025-1003');
  });

  /*
    BEWUSST ANGEPASST (A10, Durchsicht 15.11.2026): hier stand „ohne
    Baustellen findet sie nur die über die Kennung“ — die Liste der
    Baustellen gab der Aufrufer mit. Jetzt sucht die Datenbank die Baustellen
    selbst; geschützt bleibt, dass nichts Fremdes dazukommt.
  */
  it('mit einer ungültigen Kennung findet sie nichts Falsches — und keine Rechnung eines anderen Kunden', async () => {
    expect(await listInvoiceKoepfeForCustomer(BETRIEB, 'kein-uuid,or(1.eq.1)')).toEqual([]);
    expect((await listInvoiceKoepfeForCustomer(BETRIEB, huber)).map((x) => x.invoiceNumber)).not.toContain('RE-2025-1003');
    const maier = (await admin.from('invoices').select('project_id').eq('company_id', BETRIEB).eq('invoice_number', 'RE-2025-1003').single()).data;
    expect(maier).toEqual({ project_id: baustelleMaier });
  });

  /*
    L-3: der Kopf sagt in jedem Feld dasselbe wie die ganze Rechnung — nur
    Positionen, Abdeckung und Leistungsnachweis fehlen. Sonst zeigte die Akte
    einen anderen Stand oder Rabatt als bisher.
  */
  it('die Köpfe der Akten gleichen der ganzen Rechnung bis auf den Beleg — Baustelle und Kunde', async () => {
    const nr = 'RE-2025-1010';
    await rechnung(BETRIEB, nr, {
      project_number: 'PR-2025-007', customer_name: 'Familie Huber', customer_id: huber, due_date: '2025-03-24',
      discount_mode: 'percent', discount_value: 5, discount_label: 'Treue', discount_amount: 5,
      leistungsnachweis: [{ datum: '2025-03-01', minuten: 60 }],
    });
    const { data } = await admin.from('invoices').select('id').eq('company_id', BETRIEB).eq('invoice_number', nr).single();
    const { error } = await admin.from('invoice_lines').insert({
      company_id: BETRIEB, invoice_id: data!.id, position: 0, label: 'Therme', qty: 1, unit: 'Stk', unit_price: 100, netto: 100,
    });
    expect(error).toBeNull();
    const [ganz, baustelle, kunde] = await Promise.all([
      listInvoicesForProject(BETRIEB, '2025-007'), listInvoiceKoepfeForProject(BETRIEB, '2025-007'), listInvoiceKoepfeForCustomer(BETRIEB, huber),
    ]);
    const nachId = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => a.id.localeCompare(b.id));
    const voll = ganz.find((x) => x.invoiceNumber === nr)!;
    expect(voll.positions).toHaveLength(1);
    expect(voll.leistungsnachweis).toBeTruthy();
    expect(voll.discount).toEqual({ mode: 'percent', value: 5, label: 'Treue' });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- genau diese Teile fehlen am Kopf
    const erwartet = nachId(ganz.map(({ positions, leistungsnachweis, ...kopf }) => kopf));
    expect(erwartet.length).toBeGreaterThanOrEqual(3);
    expect(nachId(baustelle)).toEqual(erwartet);
    // Beim Kunden kommen Rechnungen anderer Baustellen dazu; die dieser hier sind dieselben.
    expect(nachId(kunde.filter((x) => erwartet.some((e) => e.id === x.id)))).toEqual(erwartet);
  });

  /*
    A10 (Durchsicht 15.11.2026): ab gut 220 Baustellen eines Kunden lud die
    Akte keine Rechnungen mehr — die Kennungen gingen als Liste in die Adresse.
  */
  it('auch bei 230 Baustellen des Kunden: die Rechnung auf der letzten wird gefunden', async () => {
    const { data: k } = await admin.from('customers').insert({ company_id: BETRIEB, name: 'Hausverwaltung Viele' }).select('id').single();
    const viele = (k as { id: string }).id;
    const zeilen = Array.from({ length: 230 }, (_, i) => ({
      company_id: BETRIEB, project_number: `HV-${String(i).padStart(4, '0')}`, customer_name: 'Hausverwaltung Viele',
      customer_id: viele, status: 'Abgeschlossen',
    }));
    const { error } = await admin.from('projects').insert(zeilen);
    expect(error).toBeNull();
    await rechnung(BETRIEB, 'RE-2025-2229', { project_number: 'HV-0229', customer_name: 'Hausverwaltung Viele' });
    const r = await listInvoiceKoepfeForCustomer(BETRIEB, viele);
    expect(r.map((x) => x.invoiceNumber)).toEqual(['RE-2025-2229']);
    // Die Baustelle der Huber-Rechnungen gehört nicht dazu.
    expect(r.every((x) => x.projectNumber !== '2025-007')).toBe(true);
    expect(baustelleHuber).toBeTruthy();
  });

  /*
    D2-C4: über 500 Rechnungen fehlte eine alte unbezahlte still in „Offen“.
    GEGENPROBE: ohne `rechnungen_des_kunden_offen` (20270101010000) weist die
    Datenbank den Aufruf ab; ohne den zweiten Aufruf fehlen `RE-2019-…`.
  */
  it('bei mehr als 500 Rechnungen kommen alle offenen dazu — mit derselben Regel wie `imArbeitsstand`', async () => {
    const { data: k } = await admin.from('customers').insert({ company_id: BETRIEB, name: 'Hausverwaltung Groß' }).select('id').single();
    const gross = (k as { id: string }).id;
    const basis = {
      company_id: BETRIEB, customer_id: gross, customer_name: 'Hausverwaltung Groß', project_number: '',
      total_netto: 100, total_vat: 20, total_brutto: 120,
    };
    const { error } = await admin.from('invoices').insert(Array.from({ length: 505 }, (_, i) => ({
      ...basis, invoice_number: `RG-2025-${String(i).padStart(4, '0')}`, invoice_date: '2025-05-02', due_date: '2025-05-16',
      payment_status: 'Bezahlt', bezahlt_betrag: 120,
    })));
    expect(error).toBeNull();
    const alt = (nr: string, x: Record<string, unknown>) => rechnung(BETRIEB, nr, {
      ...basis, invoice_date: '2019-02-01', due_date: '2019-02-15', ...x,
    });
    await alt('RE-2019-1', { payment_status: 'Offen' });
    await alt('RE-2019-2', { payment_status: 'Teilbezahlt', bezahlt_betrag: 20 });
    await alt('RE-2019-3', { payment_status: 'Überzahlt', bezahlt_betrag: 130 });
    await alt('RE-2019-4', { payment_status: 'Bezahlt', bezahlt_betrag: 120 });
    await alt('RE-2019-5', { payment_status: 'Storniert' });

    const r = await listInvoiceKoepfeForCustomer(BETRIEB, gross);
    const alte = r.filter((x) => x.invoiceDate.startsWith('2019'));
    expect(alte.map((x) => x.invoiceNumber).sort()).toEqual(['RE-2019-1', 'RE-2019-2', 'RE-2019-3']);
    expect(alte.every(imArbeitsstand)).toBe(true);
    // 120 + 100; die Überzahlung ist keine Forderung.
    expect(offeneSumme(alte)).toBe(220);
    // Nichts doppelt.
    expect(new Set(r.map((x) => x.id)).size).toBe(r.length);
    /*
      L-3: die Zahl zählt alle, auch die beiden erledigten von 2019, die die
      Liste nicht trägt. GEGENPROBE: `count` über `rechnungen_des_kunden`
      nennt 500, das `limit` der Funktion deckelt auch die Zählung.
    */
    expect(r).toHaveLength(503);
    expect(await zaehleRechnungenDesKunden(gross)).toBe(510);
    const gedeckelt = await admin.rpc('rechnungen_des_kunden', { p_kunde: gross, p_grenze: 500 }, { count: 'exact', head: true });
    expect(gedeckelt.count).toBe(500);
  });

  it('wer keine Rechnungen lesen darf, bekommt auch über die neue Funktion keine; ohne Anmeldung geht sie nicht', async () => {
    const monteur = await konto(BETRIEB, 'Mitarbeiter', 'rsmont');
    const m = await monteur.client.rpc('rechnungen_des_kunden_offen', { p_kunde: huber });
    expect(m.error).toBeNull();
    expect(m.data).toEqual([]);
    expect((await monteur.client.rpc('rechnungen_des_kunden_zahl', { p_kunde: huber })).data).toBe(0);
    const fremd = await konto(FREMD, 'Buchhaltung', 'rsfremd');
    expect((await fremd.client.rpc('rechnungen_des_kunden_zahl', { p_kunde: huber })).data).toBe(0);
    expect((await createClient(API, ANON, { auth: { persistSession: false } }).rpc('rechnungen_des_kunden_zahl', { p_kunde: huber })).error).not.toBeNull();
    expect((await fremd.client.rpc('rechnungen_des_kunden_offen', { p_kunde: huber })).data).toEqual([]);
    expect((await createClient(API, ANON, { auth: { persistSession: false } }).rpc('rechnungen_des_kunden_offen', { p_kunde: huber })).error).not.toBeNull();
  });
});
