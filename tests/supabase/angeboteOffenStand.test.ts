/**
 * ANGEBOTE NACHFASSEN AUF DER STARTSEITE (`angebote_offen_stand`,
 * Durchsicht 23.11.2026, Befund A-16).
 *
 * Geprüft: dieselben Angebote wie die Angebotsliste (`listOffeneQuotes`) und
 * dieselbe Grenze wie ihre Frist-Zeile (`fristZustand`) — je Gruppe die Zahl
 * über alle und die ältesten; dazu Rechte und Betriebsgrenze.
 *
 * Gegenprobe: ohne 20261229070000 gibt es die Funktion nicht (rot).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { admin, API, ANON, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { listOffeneQuotes } from '@/lib/db/pg/quotes';
import { angeboteOffenStand } from '@/lib/db/pg/angebotLinks';
import { fristZustand } from '@/features/quotes/angebotFrist';

const A = 'offenstand-a';
const B = 'offenstand-b';
const HEUTE = '2026-11-16';
let chef: Konto;
let leitung: Konto;
let buch: Konto;
let monteur: Konto;
let fremd: Konto;

function tag(versatz: number): string {
  return new Date(Date.parse(`${HEUTE}T00:00:00Z`) + versatz * 86_400_000).toISOString().slice(0, 10);
}

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  [chef, leitung, buch, monteur, fremd] = await Promise.all([
    konto(A, 'Geschäftsführung', 'os-chef'), konto(A, 'Projektleiter', 'os-leitung'), konto(A, 'Buchhaltung', 'os-buch'),
    konto(A, 'Mitarbeiter', 'os-monteur'), konto(B, 'Geschäftsführung', 'os-fremd'),
  ]);
  let n = 0;
  const q = (status: string, bis: string, angelegt = tag(-60), betrieb = A) => ({
    company_id: betrieb, quote_number: `AN-OS-${String(++n).padStart(3, '0')}`, customer_name: `Kunde ${n}`,
    quote_date: tag(-60), valid_until: bis, status, vat_rate: 20,
    created_at: /T/.test(angelegt) ? angelegt : `${angelegt}T12:00:00Z`,
  });
  const zeilen = [
    // Versendet: fünf abgelaufen, gestern ist die jüngste davon.
    q('Versendet', tag(-1)), q('Versendet', tag(-40)), q('Versendet', tag(-3)), q('Versendet', tag(-20)), q('Versendet', tag(-2)),
    // Heute und in sieben Tagen laufen „bald“ ab, in acht nicht.
    q('Versendet', tag(7)), q('Versendet', HEUTE), q('Versendet', tag(8)), q('Versendet', tag(90)),
    // Entwürfe: acht Tage alt ja, sieben nein; ein alter mit abgelaufener Frist zählt nur hier.
    q('Entwurf', tag(20), tag(-8)), q('Entwurf', tag(20), tag(-7)), q('Entwurf', tag(-5), tag(-30)), q('Entwurf', tag(20), tag(0)),
    // 23:30 Uhr Weltzeit am 8. ist in Wien schon der 9. November: genau sieben Tage, also noch nicht.
    q('Entwurf', tag(20), '2026-11-08T23:30:00Z'),
    // Erledigt: nirgends.
    q('Angenommen', tag(-9)), q('Abgelehnt', tag(-9)), q('Verworfen', tag(-9)), q('Ersetzt', tag(-9)),
    // Ein fremder Betrieb.
    q('Versendet', tag(-100), tag(-100), B),
  ];
  const { error } = await admin.from('quotes').insert(zeilen);
  if (error) throw new Error(error.message);
  clientEinreichen(chef.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('offene Angebote zum Nachfassen', () => {
  it('zählt je Gruppe über alle und gibt die drei ältesten, das älteste zuerst', async () => {
    const s = (await angeboteOffenStand(HEUTE, 3))!;
    expect(s.abgelaufen.anzahl).toBe(5);
    expect(s.abgelaufen.zeilen.map((z) => z.seit)).toEqual([tag(-40), tag(-20), tag(-3)]);
    expect(s.bald).toMatchObject({ anzahl: 2 });
    expect(s.bald.zeilen.map((z) => z.seit)).toEqual([HEUTE, tag(7)]);
    expect(s.entwurf).toMatchObject({ anzahl: 2 });
    expect(s.entwurf.zeilen.map((z) => z.seit)).toEqual([tag(-30), tag(-8)]);
    // Nur, was die Zeile zeigt — kein Betrag, keine Anschrift.
    expect(Object.keys(s.abgelaufen.zeilen[0]).sort()).toEqual(['id', 'kunde', 'nummer', 'seit']);
  });

  it('bleibt gleich: dieselbe Bedingung für „offen“ wie die Angebotsliste und dieselbe Frist wie ihre Zeile', async () => {
    const liste = await listOffeneQuotes(A, 100);
    const s = (await angeboteOffenStand(HEUTE, 100))!;
    const versendet = liste.filter((q) => q.status === 'Versendet');
    const ids = (z: { id: string }[]) => z.map((x) => x.id).sort();
    expect(ids(s.abgelaufen.zeilen)).toEqual(ids(versendet.filter((q) => /abgelaufen/.test(fristZustand(q, HEUTE)!.text))));
    expect(ids(s.bald.zeilen)).toEqual(ids(versendet.filter((q) => /^Nur noch/.test(fristZustand(q, HEUTE)!.text))));
    const offen = new Set(liste.map((q) => q.id));
    expect([...s.abgelaufen.zeilen, ...s.bald.zeilen, ...s.entwurf.zeilen].every((z) => offen.has(z.id))).toBe(true);
    expect(liste).toHaveLength(14);
  });

  it('die Führung liest es, sonst niemand — und jeder nur seinen Betrieb', async () => {
    expect((await leitung.client.rpc('angebote_offen_stand', { p_heute: HEUTE })).data).toMatchObject({ abgelaufen: { anzahl: 5 } });
    expect((await fremd.client.rpc('angebote_offen_stand', { p_heute: HEUTE })).data).toEqual({ abgelaufen: { anzahl: 1, zeilen: [expect.objectContaining({ seit: tag(-100) })] } });
    for (const wer of [buch, monteur]) {
      expect((await wer.client.rpc('angebote_offen_stand', { p_heute: HEUTE })).error?.code).toBe('42501');
    }
    const ohne = createClient(API, ANON, { auth: { persistSession: false } });
    expect((await ohne.rpc('angebote_offen_stand', { p_heute: HEUTE })).error).not.toBeNull();
    expect((await chef.client.rpc('angebote_offen_stand', { p_heute: null })).error?.code).toBe('22023');
  });
});
