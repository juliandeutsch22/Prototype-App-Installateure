/**
 * DIE EIGENE ABWESENHEIT, UNABHÄNGIG VOM WOCHENPLAN FÜR ALLE (Durchsicht
 * 23.11.2026, P-2) — gegen die echte Datenbank.
 *
 * „Mein Einsatzplan“ fragte die eigenen Urlaubs- und Krankentage über
 * `wochenplan_abwesend`. Die Funktion gibt einem Monteur nichts, wenn der
 * Betrieb „Wochenplan für alle“ ausgeschaltet hat — auch nicht die eigene
 * Abwesenheit —, und über 62 Tage eine leere Menge, die aussieht wie
 * „niemand fehlt“. Lag ein Einsatz mehr als 62 Tage voraus, zeigte die Liste
 * jeden Einsatz auch an genehmigten Urlaubstagen (nachgestellt im Prüfbericht
 * 3, `p2.sql`).
 *
 * `meine_abwesenheit` gibt nur die Zeilen des Aufrufers, mit Grund, ohne
 * Schalter und bis 400 Tage; darüber einen Fehler. `wochenplan_abwesend`
 * meldet über 62 Tage jetzt ebenfalls einen Fehler statt einer leeren Menge
 * (bewusst geändert in `wochenplanFuerAlle.test.ts`).
 *
 * GEGENPROBE: ohne `20261130051000_meine_abwesenheit.sql` gibt es die
 * Funktion nicht (rot), und `wochenplan_abwesend` antwortet in beiden Fällen
 * ohne Zeile (der Fall „Gegenprobe“ unten ist in beiden Fassungen grün).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { admin, ANON, API, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'meine-abw';
let monteur: Konto;
let kollegin: Konto;
let chefin: Konto;

function tag(abstand: number): string {
  const heute = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Vienna' }));
  heute.setDate(heute.getDate() + abstand);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${heute.getFullYear()}-${z(heute.getMonth() + 1)}-${z(heute.getDate())}`;
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await admin.from('companies').update({ wochenplan_fuer_alle: false }).eq('id', BETRIEB);
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'maMon');
  kollegin = await konto(BETRIEB, 'Mitarbeiter', 'maKol');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'maChef');
  const urlaub = (uid: string, von: string, bis: string) => ({
    company_id: BETRIEB, user_id: uid, user_name: 'x', von, bis, tage: 3, status: 'Genehmigt',
  });
  const { error } = await admin.from('vacations').insert([
    urlaub(monteur.uid, tag(90), tag(92)),
    urlaub(kollegin.uid, tag(90), tag(92)),
  ]);
  if (error) throw new Error(error.message);
}, 120_000);

afterAll(async () => {
  await admin.from('vacations').delete().eq('company_id', BETRIEB);
});

describe('meine_abwesenheit', () => {
  it('Monteur, Schalter aus, Urlaub in 90 Tagen: genau seine Zeile — mit Grund', async () => {
    const { data, error } = await monteur.client.rpc('meine_abwesenheit', { p_von: tag(0), p_bis: tag(100) });
    expect(error).toBeNull();
    expect(data).toEqual([{ user_id: monteur.uid, von: tag(90), bis: tag(92), grund: 'Urlaub', zeiten: null }]);
  });

  it('die Kollegin taucht darin nicht auf — auch nicht für die Geschäftsführung', async () => {
    const { data } = await chefin.client.rpc('meine_abwesenheit', { p_von: tag(0), p_bis: tag(100) });
    expect(data).toEqual([]);
  });

  it('über 400 Tage: ein Fehler statt einer leeren Antwort', async () => {
    const { data, error } = await monteur.client.rpc('meine_abwesenheit', { p_von: tag(0), p_bis: tag(401) });
    expect(data).toBeNull();
    expect(error?.code).toBe('22023');
  });

  it('ohne Anmeldung: nichts', async () => {
    const anonym = createClient(API, ANON, { auth: { persistSession: false } });
    const { data, error } = await anonym.rpc('meine_abwesenheit', { p_von: tag(0), p_bis: tag(100) });
    expect(error).not.toBeNull();
    expect(data).toBeNull();
  });

  it('Gegenprobe: `wochenplan_abwesend` gibt dem Monteur mit Schalter aus nichts — auch für einen Tag nicht', async () => {
    const { data } = await monteur.client.rpc('wochenplan_abwesend', { p_von: tag(90), p_bis: tag(90) });
    expect(data).toEqual([]);
  });

  it('`wochenplan_abwesend` über 62 Tage: ein Fehler statt „niemand fehlt“', async () => {
    const { data, error } = await chefin.client.rpc('wochenplan_abwesend', { p_von: tag(0), p_bis: tag(70) });
    expect(data).toBeNull();
    expect(error?.code).toBe('22023');
  });

  it('bleibt gleich: bis 62 Tage antwortet `wochenplan_abwesend` der Leitung wie bisher', async () => {
    const { data, error } = await chefin.client.rpc('wochenplan_abwesend', { p_von: tag(40), p_bis: tag(102) });
    expect(error).toBeNull();
    expect((data as { user_id: string }[]).map((z) => z.user_id).sort()).toEqual([monteur.uid, kollegin.uid].sort());
  });
});
