/**
 * Rechnungen gehärtet (Durchsicht 23.11.2026, Paket 3) — gegen die echte
 * Datenbank:
 *
 *   N-G-1  `rechnung_anlegen` nimmt keine frei gewählte Nummer mehr an; der
 *          Merker aus `rechnung_ausstellen` lässt sich über die
 *          Schnittstelle nicht selbst setzen.
 *   N-G-2  eine Rechnung nimmt keinen Kunden eines fremden Betriebs an.
 *   G-16   die Summen gehen auf — aus den übergebenen Werten, mit einem Cent
 *          Spielraum; was die App heute (und mit der alten Rundung) stellt,
 *          geht durch.
 *   G-5    eine nach der Vorschau geänderte Zeitbuchung wird nicht mit der
 *          alten Dauer verrechnet; die Minutenrechnung in SQL ist die der App.
 *   G-6    eine Pauschale wird einmal verrechnet.
 *   G-14   Anzahlung und Schlussrechnung tragen denselben Steuersatz.
 *
 * Gegenprobe: ohne `20261130030000_rechnung_haertung.sql` sind die Fälle
 * „abgewiesen“ rot (die Datenbank nimmt sie an) und die Hilfsfunktionen
 * fehlen; die Fälle „bleibt gleich“ sind mit und ohne grün.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, buchung, konto, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { calcTotals, positionNetto } from '@/features/invoices/totals';
import { centBisher } from '@/features/invoices/rundungBisher';
import { calcWorkMin } from '@shared/arbeitszeit';
import type { Invoice, TimeEntry } from '@/types';
import { GELD_GRENZFAELLE } from '../fixtures/geldGrenzfaelle';

const A = 'haertung-p3';
const FREMD = 'haertung-p3-fremd';
/*
  Die Fälle mit direktem Aufruf in einem eigenen Betrieb: ohne die Migration
  gehen sie durch und blockieren dort den Nummernkreis (Bericht 4, N-1 b) —
  die übrigen Fälle sollen davon nichts merken.
*/
const N = 'haertung-p3-nummer';
const JAHR = new Date().getFullYear();

let db: Client;
let buch: Konto;
let buchN: Konto;
let monteur: Konto;
let kunde: string;
let fremderKunde: string;

function heute(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
}

async function baustelle(nummer: string, billingMode: string | null): Promise<void> {
  const { error } = await admin.from('projects').insert({
    company_id: A, project_number: nummer, customer_name: 'Familie Huber', customer_id: kunde,
    address: 'Hauptplatz 1, 8200 Gleisdorf', status: 'Aktiv', billing_mode: billingMode,
  });
  if (error) throw new Error(error.message);
}

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(FREMD);
  await betriebAnlegen(N);
  buch = await konto(A, 'Buchhaltung', 'p3buch');
  buchN = await konto(N, 'Buchhaltung', 'p3buchn');
  monteur = await konto(A, 'Mitarbeiter', 'p3monteur');
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  const neu = async (betrieb: string, name: string) => {
    const { data, error } = await admin.from('customers').insert({
      company_id: betrieb, name, address: 'Hauptplatz 1', plz: '8200', ort: 'Gleisdorf', kundenart: 'privat',
    }).select('id').single();
    if (error) throw new Error(error.message);
    return (data as { id: string }).id;
  };
  kunde = await neu(A, 'Familie Huber');
  fremderKunde = await neu(FREMD, 'Fremder Kunde');
  await baustelle('P3-REGIE', 'Regie');
  await baustelle('P3-PAUSCHAL', 'Pauschal');
  await baustelle('P3-EINHEIT', 'Einheitspreis');
  await baustelle('P3-ALT', null);
  await baustelle('P3-UMGESTELLT', 'Pauschal');
  await baustelle('P3-SATZ', 'Regie');
  await baustelle('P3-SATZ-ALT', 'Regie');
  await baustelle('P3-STORNO', 'Pauschal');
  await baustelle('P3-ERSATZ', 'Pauschal');
  clientEinreichen(buch.client);
}, 120_000);

afterAll(async () => {
  clientEinreichen(null);
  await db?.end();
});
afterEach(() => clientEinreichen(buch.client));

/** Eine Rechnung, wie die App sie stellt: Zeilen über `positionNetto`, Summen über `calcTotals`. */
function rechnung(
  zeilen: { qty: number; unitPrice: number; rabattProzent?: number }[],
  extra: Partial<Invoice> = {},
  vatRate = 0.2,
): Omit<Invoice, 'id' | 'companyId' | 'createdAt' | 'invoiceNumber'> {
  const positions = zeilen.map((z, i) => ({
    label: `Position ${i + 1}`, qty: z.qty, unit: 'h', unitPrice: z.unitPrice,
    netto: positionNetto(z.qty, z.unitPrice, z.rabattProzent),
    ...(z.rabattProzent ? { rabattProzent: z.rabattProzent } : {}),
  }));
  const summen = calcTotals(positions, extra.reverseCharge ? 0 : vatRate, extra.discount ?? null);
  return {
    projectNumber: 'P3-REGIE', customerName: 'Familie Huber', customerId: kunde, address: 'Hauptplatz 1, 8200 Gleisdorf',
    invoiceDate: heute(), leistungVon: heute(), leistungBis: heute(), dueDate: heute(),
    vatRate: extra.reverseCharge ? 0 : vatRate, paymentStatus: 'Offen', positions, ...summen, ...extra,
  } as Omit<Invoice, 'id' | 'companyId' | 'createdAt' | 'invoiceNumber'>;
}

const ausstellen = (inv: ReturnType<typeof rechnung>, zeitStand?: Record<string, number>) =>
  rechnungen.rechnungAusstellen(A, inv, { praefix: 'RE' }, zeitStand);

async function anzahl(betrieb = A): Promise<number> {
  const { count } = await admin.from('invoices').select('id', { count: 'exact', head: true }).eq('company_id', betrieb);
  return count ?? 0;
}

/** Ausstellen im Betrieb der Nummernfälle — ohne Kunden im Stamm. */
async function ausstellenN() {
  clientEinreichen(buchN.client);
  return rechnungen.rechnungAusstellen(N, { ...rechnung([{ qty: 1, unitPrice: 100 }]), customerId: undefined } as ReturnType<typeof rechnung>, { praefix: 'RE' });
}

/** Der direkte Aufruf an der App vorbei — wie Bericht 4, N-1. */
function direkt(nummer: string) {
  return buchN.client.rpc('rechnung_anlegen', {
    p_kopf: {
      invoice_number: nummer, project_number: 'P3-REGIE', customer_name: 'Familie Huber',
      address: 'Hauptplatz 1, 8200 Gleisdorf', invoice_date: heute(), leistung_von: heute(), leistung_bis: heute(),
      due_date: heute(), subtotal_netto: 100, total_netto: 100, total_vat: 20, total_brutto: 120, vat_rate: 0.2,
      payment_status: 'Offen',
    },
    p_positionen: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unit_price: 100, netto: 100 }],
    p_belege: {},
  });
}

describe('N-G-1: keine frei gewählte Nummer', () => {
  it('N-1 a: RE-JJJJ-5000, bevor es im Jahr einen Zähler gibt — abgewiesen mit 42501, nichts angelegt', async () => {
    const vorher = await anzahl(N);
    const { error } = await direkt(`RE-${JAHR}-5000`);
    expect(error?.code).toBe('42501');
    expect(error?.message).toMatch(/nur über „Rechnung ausstellen“/);
    expect(await anzahl(N)).toBe(vorher);
    // Der Nummernkreis bleibt lückenlos: die nächste gezogene ist die erste.
    const erste = await ausstellenN();
    expect(erste.invoiceNumber).toBe(`RE-${JAHR}-1001`);
  });

  it('N-1 b: RE-JJJJ-1003 direkt beim Zählerstand 1001 — abgewiesen; danach geht das Ausstellen weiter', async () => {
    const { error } = await direkt(`RE-${JAHR}-1003`);
    expect(error?.code).toBe('42501');
    const zweite = await ausstellenN();
    const dritte = await ausstellenN();
    expect([zweite.invoiceNumber, dritte.invoiceNumber]).toEqual([`RE-${JAHR}-1002`, `RE-${JAHR}-1003`]);
  });

  it('über die Schnittstelle lässt sich der Merker nicht setzen: `set_config` ist dort keine Funktion', async () => {
    const { error } = await buchN.client.rpc('set_config', {
      setting_name: 'app.rechnungsnummer_gezogen', new_value: `RE-${JAHR}-7777`, is_local: false,
    });
    expect(error?.code).toBe('PGRST202');
    const { error: danach } = await direkt(`RE-${JAHR}-7777`);
    expect(danach?.code).toBe('42501');
  });

  it('keine von außen erreichbare Funktion setzt den Merker außer `rechnung_ausstellen`; jede setzt nur feste Namen', async () => {
    const { rows } = await db.query<{ name: string; quelle: string }>(`
      select n.nspname || '.' || p.proname as name, p.prosrc as quelle
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'graphql_public') and p.prosrc ilike '%set_config%'`);
    const freieNamen = rows.filter((r) => /set_config\s*\(\s*[^'\s]/i.test(r.quelle)).map((r) => r.name);
    expect(freieNamen).toEqual([]);
    const setzen = rows.filter((r) => /set_config\(\s*'app\.rechnungsnummer_gezogen'/.test(r.quelle)).map((r) => r.name);
    expect(setzen).toEqual(['public.rechnung_ausstellen']);
    // Transaktionslokal gesetzt: er reicht in keinen anderen Aufruf hinüber.
    const quelle = rows.find((r) => r.name === 'public.rechnung_ausstellen')!.quelle;
    expect(quelle).toMatch(/set_config\('app\.rechnungsnummer_gezogen', nummer, true\)/);
  });

  it('nach einem Ausstellen gilt der Merker nicht weiter — dieselbe Nummer direkt wird abgewiesen', async () => {
    const r = await ausstellenN();
    const naechste = `RE-${JAHR}-${Number(r.invoiceNumber.slice(-4)) + 1}`;
    const { error } = await direkt(naechste);
    expect(error?.code).toBe('42501');
  });

  it('bleibt gleich: Ausstellen, Ersetzen und Storno gehen', async () => {
    const alt = await ausstellen(rechnung([{ qty: 2, unitPrice: 68 }]));
    const neu = await rechnungen.rechnungErsetzen(A, { id: alt.id, grund: 'Preis' }, rechnung([{ qty: 2, unitPrice: 70 }]), { praefix: 'RE' });
    expect(neu.invoiceNumber).toMatch(new RegExp(`^RE-${JAHR}-\\d{4}$`));
    const { data } = await admin.from('invoices').select('payment_status').eq('id', alt.id).single();
    expect((data as { payment_status: string }).payment_status).toBe('Storniert');
  });
});

describe('N-G-2: der Kunde gehört zum Betrieb', () => {
  it('ausstellen und ersetzen mit dem Kunden eines fremden Betriebs: abgewiesen', async () => {
    await expect(ausstellen(rechnung([{ qty: 1, unitPrice: 100 }], { customerId: fremderKunde } as Partial<Invoice>)))
      .rejects.toThrow(/gehört nicht zu diesem Betrieb/);
    const alt = await ausstellen(rechnung([{ qty: 1, unitPrice: 100 }]));
    await expect(rechnungen.rechnungErsetzen(A, { id: alt.id, grund: 'Kunde' },
      rechnung([{ qty: 1, unitPrice: 100 }], { customerId: fremderKunde } as Partial<Invoice>), { praefix: 'RE' }))
      .rejects.toThrow(/gehört nicht zu diesem Betrieb/);
    const { data } = await admin.from('invoices').select('payment_status').eq('id', alt.id).single();
    expect((data as { payment_status: string }).payment_status).toBe('Offen');
  });

  it('bleibt gleich: der eigene Kunde und eine Rechnung ohne Kundenkennung', async () => {
    await expect(ausstellen(rechnung([{ qty: 1, unitPrice: 100 }]))).resolves.toBeTruthy();
    await expect(ausstellen(rechnung([{ qty: 1, unitPrice: 100 }], { customerId: undefined } as Partial<Invoice>))).resolves.toBeTruthy();
  });
});

describe('G-16: die Summen gehen auf', () => {
  const gut = () => rechnung([{ qty: 2, unitPrice: 68 }]);
  const falsch: [string, (r: ReturnType<typeof gut>) => ReturnType<typeof gut>][] = [
    ['Betrag einer Zeile (2 × 68 = 500)', (r) => ({ ...r, positions: [{ ...r.positions![0], netto: 500 }] })],
    ['Zwischensumme', (r) => ({ ...r, subtotalNetto: 1000 })],
    ['Netto', (r) => ({ ...r, totalNetto: 1000, totalVat: 200, totalBrutto: 1200 })],
    ['Umsatzsteuer', (r) => ({ ...r, totalVat: 5, totalBrutto: 141 })],
    ['Brutto', (r) => ({ ...r, totalBrutto: 999.99 })],
    ['Rabatt 10 % mit 50 €', (r) => ({ ...r, discount: { mode: 'percent', value: 10, label: '' }, discountAmount: 50, totalNetto: 86, totalVat: 17.2, totalBrutto: 103.2 })],
  ];
  it.each(falsch)('verfälscht: %s — abgewiesen, keine Nummer verbraucht', async (_n, verfaelschen) => {
    const vorher = await anzahl();
    await expect(ausstellen(verfaelschen(gut()))).rejects.toThrow(/Die Summen passen nicht zu den Positionen/);
    expect(await anzahl()).toBe(vorher);
    // Keine Nummer verbraucht: die nächste schließt lückenlos an die letzte an.
    const { data } = await admin.from('invoices').select('invoice_number').eq('company_id', A).order('invoice_number', { ascending: false }).limit(1);
    const letzte = Number((data as { invoice_number: string }[])[0].invoice_number.slice(-4));
    const neu = await ausstellen(gut());
    expect(Number(neu.invoiceNumber.slice(-4))).toBe(letzte + 1);
  });

  it('bleibt gleich: Rabatt je Zeile und über alles, Übergang der Steuerschuld, negative Zeile, leere Zwischensumme', async () => {
    await expect(ausstellen(rechnung([{ qty: 3, unitPrice: 45.5, rabattProzent: 7.5 }, { qty: 1, unitPrice: 120 }],
      { discount: { mode: 'percent', value: 3, label: 'Stammkunde' } }))).resolves.toBeTruthy();
    await expect(ausstellen(rechnung([{ qty: 1, unitPrice: 300 }], { discount: { mode: 'amount', value: 25.5, label: '' } })))
      .resolves.toBeTruthy();
    await expect(ausstellen(rechnung([{ qty: 8, unitPrice: 72.3 }], { reverseCharge: true, customerVatId: 'ATU12345678' })))
      .resolves.toBeTruthy();
    // „Rabatt laut AN-…“ bei mehreren angenommenen Angeboten (`pauschale.ts`).
    await expect(ausstellen(rechnung([{ qty: 1, unitPrice: 1000 }, { qty: 1, unitPrice: -100 }]))).resolves.toBeTruthy();
    const ohne = rechnung([{ qty: 1, unitPrice: 100 }]);
    await expect(ausstellen({ ...ohne, subtotalNetto: undefined })).resolves.toBeTruthy();
  });

  it('bleibt gleich: die Halbcent-Grenzfälle der Geldrundung — mit der Rundung von heute und der von vor G7', async () => {
    const zeilen = GELD_GRENZFAELLE.produkte
      .filter(([a]) => Number(a) > 0)
      .map(([a, b]) => ({ qty: Number(a), unitPrice: Number(b) }));
    await expect(ausstellen(rechnung(zeilen))).resolves.toBeTruthy();
    // Ein Gerät, das noch die alte Rundung lädt: Zeilen und Summen höchstens einen Cent daneben.
    const positions = zeilen.map((z, i) => ({ label: `P${i}`, qty: z.qty, unit: 'h', unitPrice: z.unitPrice, netto: centBisher(z.qty * z.unitPrice) }));
    const sub = centBisher(positions.reduce((s, p) => s + p.netto, 0));
    const vat = centBisher(sub * 0.2);
    await expect(ausstellen({ ...rechnung(zeilen), positions, subtotalNetto: sub, totalNetto: sub, totalVat: vat, totalBrutto: centBisher(sub + vat) }))
      .resolves.toBeTruthy();
  });

  it('bleibt gleich: 300 zufällige Rechnungen der App gehen durch', async () => {
    const abgewiesen: string[] = [];
    for (let i = 0; i < 300; i++) {
      const zeilen = Array.from({ length: 1 + (i % 4) }, () => ({
        qty: Math.floor(Math.random() * 40_000) / 1000 + 0.001,
        unitPrice: Math.floor(Math.random() * 2_000_000) / 10_000 + 0.01,
        ...(Math.random() < 0.3 ? { rabattProzent: Math.floor(Math.random() * 990) / 10 + 0.1 } : {}),
      }));
      const r = rechnung(zeilen, Math.random() < 0.3 ? { discount: { mode: 'percent', value: Math.floor(Math.random() * 200) / 10 + 0.1, label: '' } } : {},
        [0.2, 0.1, 0.13][i % 3]);
      const { rows } = await db.query<{ r: string | null }>(
        'select app.rechnung_summen_abweichung($1::jsonb, $2::jsonb) as r', wieRechnungAnlegen(r));
      if (rows[0].r) abgewiesen.push(`${JSON.stringify(zeilen)} → ${rows[0].r}`);
    }
    expect(abgewiesen).toEqual([]);
  });
});

/** Kopf und Zeilen so, wie `rechnung_anlegen` sie bekommt — für die Prüfung der Summen allein. */
function wieRechnungAnlegen(r: ReturnType<typeof rechnung>): [string, string] {
  return [
    JSON.stringify({
      subtotal_netto: r.subtotalNetto, discount_mode: r.discount?.mode ?? null, discount_value: r.discount?.value ?? null,
      discount_amount: r.discountAmount, total_netto: r.totalNetto, total_vat: r.totalVat, total_brutto: r.totalBrutto,
      vat_rate: r.vatRate, reverse_charge: !!r.reverseCharge,
    }),
    JSON.stringify((r.positions ?? []).map((p) => ({
      qty: p.qty, unit_price: p.unitPrice, netto: p.netto, rabatt_prozent: p.rabattProzent ?? null, art: p.art ?? 'position',
    }))),
  ];
}

describe('G-5: eine nach der Vorschau geänderte Zeitbuchung', () => {
  async function eintrag(rest: Record<string, unknown> = {}): Promise<string> {
    const z = buchung(monteur, heute(), { project_number: 'P3-REGIE', start_time: '07:00', end_time: '15:00', break_duration: 0, ...rest });
    const { error } = await admin.from('time_entries').insert(z);
    if (error) throw new Error(error.message);
    return z.id;
  }
  const mitStunden = (id: string, stunden: number) => rechnung([{ qty: stunden, unitPrice: 68 }], { linkedEntries: [id] });

  it('vorher mit 8 h zusammengestellt, inzwischen 10 h: abgewiesen, nichts gesperrt', async () => {
    const id = await eintrag();
    const stand = { [id]: 480 };
    const { error } = await admin.from('time_entries').update({ end_time: '17:00' }).eq('id', id);
    expect(error).toBeNull();
    await expect(ausstellen(mitStunden(id, 8), stand)).rejects.toThrow(/Zeitbuchung wurde nach dem Zusammenstellen geändert/);
    const { data } = await admin.from('time_entries').select('is_billed, invoice_number').eq('id', id).single();
    expect(data).toEqual({ is_billed: false, invoice_number: null });
  });

  it('bleibt gleich: unverändert geht durch; ohne Angabe (ältere App) wird nicht verglichen', async () => {
    const a = await eintrag();
    await expect(ausstellen(mitStunden(a, 8), { [a]: 480 })).resolves.toBeTruthy();
    const b = await eintrag();
    await admin.from('time_entries').update({ end_time: '17:00' }).eq('id', b);
    await expect(ausstellen(mitStunden(b, 8))).resolves.toBeTruthy();
    // Eine Änderung, die die Minuten nicht berührt, weist nicht ab (deshalb nicht über `updated_at`).
    const c = await eintrag();
    await admin.from('time_entries').update({ comment: 'Notiz' }).eq('id', c);
    await expect(ausstellen(mitStunden(c, 8), { [c]: 480 })).resolves.toBeTruthy();
  });

  it('die Minuten in SQL sind die der App — über Mitternacht, Pause, Zeitumstellung, nur Stunden, andere Arten', async () => {
    const faelle: Partial<TimeEntry>[] = [
      { status: 'Anwesend', date: '2026-06-10', startTime: '07:00', endTime: '16:00', breakDuration: 30 },
      { status: 'Anwesend', date: '2026-06-10', startTime: '22:00', endTime: '06:00', breakDuration: 15 },
      { status: 'Anwesend', date: '2026-03-28', startTime: '22:00', endTime: '06:00', breakDuration: 0 },
      { status: 'Anwesend', date: '2026-03-29', startTime: '01:00', endTime: '04:00', breakDuration: 0 },
      { status: 'Anwesend', date: '2026-10-24', startTime: '22:00', endTime: '06:00', breakDuration: 0 },
      { status: 'Anwesend', date: '2026-10-25', startTime: '01:00', endTime: '03:00', breakDuration: 0 },
      { status: 'Anwesend', date: '2026-10-25', startTime: '01:30', endTime: '02:30', breakDuration: 0 },
      { status: 'Anwesend', date: '2026-12-31', startTime: '20:00', endTime: '02:00', breakDuration: 0 },
      { status: 'Anwesend', date: '2026-06-10', startTime: '08:00:30', endTime: '12:00', breakDuration: 0 },
      { status: 'Anwesend', date: '2026-06-10', startTime: '08:00', endTime: '09:00', breakDuration: 90 },
      { status: 'Anwesend', date: '2026-06-10', hours: 7.5 },
      { status: 'Anwesend', date: '2026-06-10', hours: 0.0083 },
      { status: 'Krank', date: '2026-06-10', startTime: '07:00', endTime: '16:00' },
      { status: 'Anwesend', date: '2026-06-10' },
    ];
    for (const f of faelle) {
      const { rows } = await db.query<{ m: string }>(
        'select app.zeitbuchung_minuten($1, $2::date, $3::time, $4::time, $5::integer, $6::numeric) as m',
        [f.status, f.date, f.startTime ?? null, f.endTime ?? null, f.breakDuration ?? null, f.hours ?? null],
      );
      expect([f, Number(rows[0].m)]).toEqual([f, calcWorkMin(f as TimeEntry)]);
    }
  });
});

describe('G-6: eine Pauschale wird einmal verrechnet', () => {
  const auf = (nummer: string, art: Invoice['art'] = 'einzel') => rechnung([{ qty: 1, unitPrice: 1000 }], { projectNumber: nummer, art });

  it('zwei Rechnungen nacheinander aus derselben Vorschau: die zweite wird abgewiesen', async () => {
    const erste = await ausstellen(auf('P3-PAUSCHAL'));
    await expect(ausstellen(auf('P3-PAUSCHAL'))).rejects.toThrow(new RegExp(`Pauschalbaustelle: die Leistung ist mit ${erste.invoiceNumber} bereits verrechnet`));
    await expect(ausstellen(auf('P3-PAUSCHAL', 'schluss'))).rejects.toThrow(/bereits verrechnet/);
    // Einheitspreis ebenso.
    await ausstellen(auf('P3-EINHEIT'));
    await expect(ausstellen(auf('P3-EINHEIT'))).rejects.toThrow(/Einheitspreisbaustelle/);
  });

  it('auch nicht über das Aufheben eines Stornos', async () => {
    const eins = await ausstellen(auf('P3-STORNO'));
    await rechnungen.cancelInvoice({ id: eins.id } as never, 'Irrtum');
    await ausstellen(auf('P3-STORNO'));
    const { error } = await buch.client.rpc('rechnung_storno_aufheben', { p_id: eins.id });
    expect(error?.message).toMatch(/bereits verrechnet/);
  });

  it('bleibt gleich: Regie, ohne Abrechnungsart, nach „Regie“ umgestellt, Anzahlung und Teilrechnung, Stornieren und neu ausstellen', async () => {
    await ausstellen(auf('P3-REGIE'));
    await expect(ausstellen(auf('P3-REGIE'))).resolves.toBeTruthy();
    await ausstellen(auf('P3-ALT'));
    await expect(ausstellen(auf('P3-ALT'))).resolves.toBeTruthy();
    await ausstellen(auf('P3-UMGESTELLT'));
    await admin.from('projects').update({ billing_mode: 'Regie' }).eq('company_id', A).eq('project_number', 'P3-UMGESTELLT');
    await expect(ausstellen(auf('P3-UMGESTELLT'))).resolves.toBeTruthy();
    const ersatzAlt = await ausstellen(auf('P3-ERSATZ'));
    await expect(rechnungen.rechnungErsetzen(A, { id: ersatzAlt.id, grund: 'Betrag' }, auf('P3-ERSATZ'), { praefix: 'RE' }))
      .resolves.toBeTruthy();
  });
});

describe('G-14: derselbe Steuersatz beim Abzug einer Anzahlung', () => {
  async function anzahlung(nummer: string, vatRate: number | null) {
    const r = rechnung([{ qty: 1, unitPrice: 3000 }], {
      projectNumber: nummer, art: 'anzahlung',
      ...(vatRate === 0 ? { steuerbefreiung: 'Kleinunternehmer, § 6 Abs 1 Z 27 UStG' } : {}),
    }, vatRate ?? 0.2);
    const a = await ausstellen(r);
    if (vatRate === null) {
      // Altdaten: eine Anzahlung ohne gespeicherten Satz (vor der Spalte).
      await db.query('set session_replication_role = replica');
      try {
        await db.query('update public.invoices set vat_rate = null where id = $1', [a.id]);
      } finally {
        await db.query('set session_replication_role = default');
      }
    }
    const { data } = await admin.from('invoices').select('id, invoice_number, invoice_date, total_netto, total_vat, total_brutto').eq('id', a.id).single();
    return data as { id: string; invoice_number: string; invoice_date: string; total_netto: number; total_vat: number; total_brutto: number };
  }
  function schluss(nummer: string, a: Awaited<ReturnType<typeof anzahlung>> | null) {
    const voll = rechnung([{ qty: 1, unitPrice: 10000 }], { projectNumber: nummer, art: 'schluss' });
    if (!a) return voll;
    return {
      ...voll,
      vorrechnungen: [{ invoiceId: a.id, invoiceNumber: a.invoice_number, invoiceDate: a.invoice_date, netto: Number(a.total_netto), vat: Number(a.total_vat), brutto: Number(a.total_brutto) }],
      gesamtNetto: voll.totalNetto, gesamtVat: voll.totalVat, gesamtBrutto: voll.totalBrutto,
      totalNetto: voll.totalNetto - Number(a.total_netto), totalVat: voll.totalVat - Number(a.total_vat),
      totalBrutto: voll.totalBrutto - Number(a.total_brutto),
    };
  }

  it('Anzahlung mit 0 %, Schlussrechnung mit 20 % zieht sie ab: abgewiesen — ohne Abzug geht sie (keine Pflicht)', async () => {
    const a = await anzahlung('P3-SATZ', 0);
    await expect(ausstellen(schluss('P3-SATZ', a))).rejects.toThrow(/mit 0 % Umsatzsteuer ausgestellt, diese mit 20 %/);
    await expect(ausstellen(schluss('P3-SATZ', null))).resolves.toBeTruthy();
  });

  it('bleibt gleich: derselbe Satz wird abgezogen; ohne gespeicherten Satz gilt der des Betriebs', async () => {
    const a = await anzahlung('P3-SATZ-ALT', null);
    await expect(ausstellen(schluss('P3-SATZ-ALT', null))).rejects.toThrow(/muss abziehen/);
    await expect(ausstellen(schluss('P3-SATZ-ALT', a))).resolves.toBeTruthy();
  });
});
