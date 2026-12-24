/**
 * AUSGEGEBENES MATERIAL ÜBER DIE GANZE LAUFZEIT — für die Nachkalkulation
 * (Befund 09.11.2026), gegen die echte Datenbank.
 *
 * `ausgegebenes_material` zeigt der Rechnung nur, was seit der letzten
 * Rechnung ausgegeben ist. Die Nachkalkulation braucht alles, was das Lager
 * je für die Baustelle ausgegeben hat — auch vor der Schlussrechnung —, für
 * mehrere Baustellen in einem Zug: `ausgegebenes_material_gesamt`.
 *
 * Gegenprobe: ohne `20261110170000_wartung_abo_eingang_lager.sql` gibt es die
 * Funktion nicht — jede Prüfung hier ist rot, außer der zur Erhaltung von
 * `ausgegebenes_material`, die mit und ohne grün ist.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import * as anforderungen from '@/lib/db/pg/materialOrders';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { scheinEinkaufspreise } from '@/lib/db/pg/workSheets';

const DB = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const A = 'ausg-ges-a';
const B = 'ausg-ges-b';

let gf: Konto;
let buch: Konto;
let pl: Konto;
let max: Konto;
let fremd: Konto;

async function anforderung(betrieb: string, k: Konto, teil: Record<string, unknown>) {
  const { error } = await admin.from('material_orders').insert({
    id: crypto.randomUUID(), company_id: betrieb, material_name: 'Kupferrohr 15', quantity: 10, status: 'Erledigt',
    transaction_type: 'order', user_id: k.uid, user_name: 'Max', project_number: '2026-170', ...teil,
  });
  if (error) throw new Error(error.message);
}

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  gf = await konto(A, 'Geschäftsführung', 'ausgges-gf');
  buch = await konto(A, 'Buchhaltung', 'ausgges-buch');
  pl = await konto(A, 'Projektleiter', 'ausgges-pl');
  max = await konto(A, 'Mitarbeiter', 'ausgges-max');
  fremd = await konto(B, 'Geschäftsführung', 'ausgges-fremd');

  await anforderung(A, max, {});                                                       // 2026-170: 10
  await anforderung(A, max, { project_number: 'PR-2026-170', quantity: 3 });           // andere Schreibweise
  await anforderung(A, max, { transaction_type: 'return', quantity: 2, condition: 'neu' }); // −2
  await anforderung(A, max, { status: 'Abholbereit', quantity: 99 });                  // nicht abgeholt
  await anforderung(A, max, { project_number: '2026-171', quantity: 5 });              // zweite Baustelle
  await anforderung(A, max, { project_number: '2026-172', quantity: 99 });             // nicht gefragt
  await anforderung(B, fremd, { quantity: 99 });                                        // fremder Betrieb
  // Eine Schlussrechnung über 2026-170: für die Rechnung ist das Material damit abgerechnet.
  const { error } = await admin.from('invoices').insert({
    id: crypto.randomUUID(), company_id: A, invoice_number: 'RE-2026-9170', project_number: '2026-170',
    customer_name: 'Familie Huber', invoice_date: '2099-12-30', leistung_bis: '2099-12-30', due_date: '2099-12-31',
    total_netto: 100, total_vat: 20, total_brutto: 120, payment_status: 'Offen',
  });
  if (error) throw new Error(error.message);
}, 120_000);

afterAll(() => clientEinreichen(null));

const summe = (zeilen: Array<{ menge: number }> | undefined) =>
  Math.round((zeilen ?? []).reduce((s, z) => s + z.menge, 0) * 1000) / 1000;

describe('ausgegebenes_material_gesamt', () => {
  it('alles, was das Lager je ausgab — auch vor der letzten Rechnung, je Baustelle, in beiden Schreibweisen', async () => {
    clientEinreichen(gf.client);
    const je = await anforderungen.ausgegebenesMaterialGesamt(['PR-2026-170', '2026-171']);
    expect([...je.keys()].sort()).toEqual(['2026-170', '2026-171']);
    expect(summe(je.get('2026-170'))).toBe(11);
    expect(je.get('2026-170')!.map((z) => z.art).sort()).toEqual(['anforderung', 'anforderung', 'retoure']);
    expect(summe(je.get('2026-171'))).toBe(5);
  });

  it('Erhaltung: `ausgegebenes_material` zeigt der Rechnung weiter nur, was nach ihr kam', async () => {
    clientEinreichen(buch.client);
    expect(await anforderungen.ausgegebenesMaterial('2026-170')).toEqual([]);
  });

  it('nur wer Rechnungen schreibt — nicht Projektleitung, nicht Monteur; ein fremder Betrieb sieht nichts', async () => {
    clientEinreichen(buch.client);
    expect(summe((await anforderungen.ausgegebenesMaterialGesamt(['2026-170'])).get('2026-170'))).toBe(11);
    for (const k of [pl, max]) {
      clientEinreichen(k.client);
      await expect(anforderungen.ausgegebenesMaterialGesamt(['2026-170']), k.rolle).rejects.toThrow(/wer Rechnungen schreibt/);
    }
    clientEinreichen(fremd.client);
    const fremdes = await anforderungen.ausgegebenesMaterialGesamt(['2026-170']);
    // Der fremde Betrieb sieht nur seine eigene Ausgabe unter dieser Nummer — nicht die von A.
    expect(summe(fremdes.get('2026-170'))).toBe(99);
  });

  it('ohne Baustelle keine Abfrage und kein Fehler', async () => {
    clientEinreichen(gf.client);
    expect((await anforderungen.ausgegebenesMaterialGesamt([])).size).toBe(0);
    expect((await anforderungen.ausgegebenesMaterialGesamt(['  '])).size).toBe(0);
  });
});

/*
  ÜBER 1.000 ZEILEN (L-1, M-2, N-L-1 — Durchsicht 23.11.2026).

  PostgREST gibt je Antwort höchstens `db-max-rows` Zeilen zurück, auch für
  eine Funktion — ohne Fehler. Die Nachkalkulation fragte bis zu 25 Baustellen
  in EINER Anfrage (`ausgegebenes_material_gesamt`) und die festgehaltenen
  Einkaufspreise aller Scheine (`schein_einkaufspreise`); die Rechnungsvorschau
  das Material einer Baustelle (`ausgegebenes_material`). Darüber fehlten
  Kosten bzw. Ausgaben still.

  GEGENPROBE: der rohe Aufruf (so, wie die App bis 20261130 rief) liefert hier
  genau 1.000 — die Prüfungen über die Datenschicht sind mit dem alten Aufruf
  rot (1.000 statt 1.200 bzw. 1.100), mit `rpcAlle` grün.
*/
describe('Mehr als 1.000 Zeilen (L-1, M-2, N-L-1)', () => {
  const C = `ausg-ges-gross-${crypto.randomUUID().slice(0, 6)}`;
  let chef: Konto;
  let monteur: Konto;
  const schein = crypto.randomUUID();
  const artikel = crypto.randomUUID();

  /*
    IN PORTIONEN, UND JEDE ERST AUSKLINGEN LASSEN (30.11.2026). Jede neue
    Anforderung stößt über `material_orders_push` die Edge Function
    `push-melden` an. 1.200 Zeilen auf einmal waren rund 1.200 Aufrufe in
    Sekunden — mehr Verbindungen, als Kong im Prüfstapel hält (512): er warf
    dann Verbindungen hinaus, und die Dateien danach scheiterten in der CI
    („fetch failed“ in `ruecklass`, verlorener Betrieb in `zeitAufteilen`).
    In der App entstehen Anforderungen einzeln. Hier deshalb 100 je Portion,
    und weiter erst, wenn deren Meldungen beantwortet sind — die Auslöser
    laufen alle, wie in der App; nur nicht 1.200 auf einmal.
  */
  async function inPortionen(tabelle: string, zeilen: Record<string, unknown>[]) {
    const db = new Client({ connectionString: DB });
    await db.connect();
    try {
      for (let i = 0; i < zeilen.length; i += 100) {
        const { rows: [{ bis }] } = await db.query<{ bis: string }>('select coalesce(max(anfrage), 0) as bis from app.anstoss_wache');
        const { error } = await admin.from(tabelle).insert(zeilen.slice(i, i + 100));
        if (error) throw new Error(error.message);
        await meldungenAbwarten(db, Number(bis));
      }
    } finally {
      await db.end();
    }
  }

  /** Warten, bis jede seit `bis` angestoßene Meldung eine Antwort hat (pg_net). */
  async function meldungenAbwarten(db: Client, bis: number) {
    const ende = Date.now() + 60_000;
    for (;;) {
      const { rows: [{ offen }] } = await db.query<{ offen: number }>(
        `select count(*)::int as offen from app.anstoss_wache w
          where w.anfrage > $1 and not exists (select 1 from net._http_response r where r.id = w.anfrage)`,
        [bis],
      );
      if (offen === 0) return;
      if (Date.now() > ende) throw new Error(`Nach 60 s noch ${offen} Meldungen ohne Antwort`);
      await new Promise((weiter) => setTimeout(weiter, 200));
    }
  }

  beforeAll(async () => {
    await betriebAnlegen(C);
    chef = await konto(C, 'Geschäftsführung', 'ausgges-gross-gf');
    monteur = await konto(C, 'Mitarbeiter', 'ausgges-gross-max');
    const ausgabe = (nr: string, i: number) => ({
      id: crypto.randomUUID(), company_id: C, material_name: `Fitting ${String(i).padStart(4, '0')}`, quantity: 1,
      status: 'Erledigt', transaction_type: 'order', user_id: monteur.uid, user_name: 'Max', project_number: nr,
      // Viele gleiche Tage und Namen: erst die Kennung macht die Reihenfolge eindeutig.
      erledigt_am: `2026-10-${String(1 + (i % 3)).padStart(2, '0')}T08:00:00Z`,
    });
    await inPortionen('material_orders', [
      ...Array.from({ length: 1100 }, (_, i) => ausgabe('L1-A', i % 50)),
      ...Array.from({ length: 100 }, (_, i) => ausgabe('L1-B', i % 10)),
    ]);
    const { error: e1 } = await admin.from('materials').insert({ id: artikel, company_id: C, name: 'Pressfitting' });
    if (e1) throw new Error(e1.message);
    const { error: e2 } = await admin.from('work_sheets').insert({
      id: schein, company_id: C, project_number: 'L1-A', customer_name: 'Wohnanlage', datum: '2026-10-02',
      status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: monteur.uid, erstellt_von_name: 'Max',
    });
    if (e2) throw new Error(e2.message);
    const zeilen = Array.from({ length: 1100 }, (_, i) => ({
      id: crypto.randomUUID(), company_id: C, work_sheet_id: schein, position: i, name: 'Pressfitting', menge: 1,
      material_id: artikel,
    }));
    await inPortionen('work_sheet_material', zeilen);
    await inPortionen('einkaufspreis_festgehalten', zeilen.map((z, i) => ({
      company_id: C, beleg_art: 'schein', beleg_id: z.id, material_id: artikel, einkaufspreis: i < 1000 ? 2 : 4,
    })));
    clientEinreichen(chef.client);
  }, 240_000);

  it('Gegenprobe: der rohe Aufruf endet bei 1.000 Zeilen', async () => {
    const { data } = await chef.client.rpc('ausgegebenes_material_gesamt', { p_baustellen: ['L1-A', 'L1-B'] });
    expect(data).toHaveLength(1000);
  });

  it('die Nachkalkulation bekommt alle 1.200 Ausgaben — je Baustelle vollständig, keine doppelt', async () => {
    const je = await anforderungen.ausgegebenesMaterialGesamt(['L1-A', 'L1-B']);
    expect(je.get('l1-a')?.length ?? je.get('L1-A')?.length).toBe(1100);
    expect(je.get('l1-b')?.length ?? je.get('L1-B')?.length).toBe(100);
  });

  it('die Rechnungsvorschau bekommt alle 1.100 Ausgaben der großen Baustelle', async () => {
    const liste = await anforderungen.ausgegebenesMaterial('L1-A');
    expect(liste).toHaveLength(1100);
    expect(new Set(liste.map((a) => a.belegId)).size).toBe(1100);
  });

  it('die festgehaltenen Einkaufspreise aller 1.100 Zeilen eines Scheins zählen', async () => {
    const preise = await scheinEinkaufspreise([schein]);
    // Gewichtet: 1.000 Zeilen zu 2 €, 100 zu 4 € — mit nur 1.000 Zeilen stünde hier 2.
    expect(preise.get(`${schein}|${artikel}`)).toBeCloseTo((1000 * 2 + 100 * 4) / 1100, 6);
  });
});
