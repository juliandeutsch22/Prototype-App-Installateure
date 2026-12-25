/**
 * WEGZEIT ZÄHLT ZUR ARBEITSZEIT (Durchsicht 23.11.2026, Z-14; Recherche K-5).
 *
 * Zwei Eigenschaften tragen das Ganze: ohne Einstellung ändert sich keine
 * Zahl, und mit ihr rechnen App und Datenbank ab dem gewählten Tag dieselbe —
 * auch dort, wo ein gemerkter Monatsstand schon da war.
 *
 * GEGENPROBE (gesehen): ohne den Zusatz an der Arbeit des Tages in
 * `app.zeitkonto_rechnung` sind drei Fälle rot, ohne den am Schultag einer
 * (der Bestandsvergleich); ohne `time_entries_zeitkonto_stand_wegzeit` die
 * beiden mit gemerktem Monat, ohne `app.wegzeit_merkmal` fünf.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { admin, betriebAnlegen, buchung, konto, type Konto, type Rolle } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { getCompany } from '@/lib/db/pg/company';
import { wegzeitUmstellen, zeitkontoSalden } from '@/lib/db/pg/zeitkonto';
import { calcOverallSaldo, todayStr } from '@/lib/time';
import { wegzeitZaehltAm } from '@/lib/wegzeit';
import { zeitkontoBestand, type BestandPerson } from '../fixtures/zeitkontoBestand';
import type { TimeEntry } from '@/types';

const db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const HEUTE = todayStr();
const minusTage = (n: number) => new Date(Date.parse(`${HEUTE}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const bestand = zeitkontoBestand(HEUTE, 414, `wz-${randomUUID().slice(0, 6)}`);
// Jede zweite Buchung trägt eine Wegzeit — auch Abwesenheiten, an denen sie nichts zählt.
bestand.buchungen.forEach((e, i) => { if (i % 2) e.travelTime = 5 + (i % 50); });
const konten = new Map<string, Konto>();
const buero = new Map<string, Konto>();
const B = 'wegzeit';
let chef: Konto; let buch: Konto; let monteur: Konto; let lehrling: Konto;

const erwartet = (p: BestandPerson, ab?: string) => calcOverallSaldo(
  p,
  bestand.buchungen.filter((e) => e.userId === p.uid)
    .map((e) => ({ ...e, wegzeitZaehlt: wegzeitZaehltAm(ab ? [{ ab, zaehlt: true }] : [], e.date) })),
  p.halbeTage,
  [],
);
const zeile = async (id: string) => (await admin.from('time_entries').select('*').eq('id', id).single()).data!;
const saldo = async (k: Konto) => {
  clientEinreichen(chef.client);
  return (await zeitkontoSalden()).get(k.uid)!.saldoH;
};

beforeAll(async () => {
  await db.connect();
  for (const b of bestand.betriebe) {
    await betriebAnlegen(b.id);
    await admin.from('companies').update({ dezember_halbtage: b.halbeTage }).eq('id', b.id);
    buero.set(b.id, await konto(b.id, 'Geschäftsführung', 'wz-buero'));
  }
  for (const p of bestand.personen) {
    const k = await konto(p.companyId, p.role as Rolle, 'wz');
    konten.set(p.uid, k);
    const { error } = await admin.from('users').update({
      weekly_target_hours: p.weeklyTargetHours ?? null, work_days: p.workDays, tagessoll: p.tagessoll ?? null,
      app_start_date: p.appStartDate ?? null, eintritt: null, initial_overtime: p.initialOvertime ?? 0,
      fuehrt_zeitkonto: p.fuehrtZeitkonto === true, austritt: p.austritt ?? null,
    }).eq('id', k.uid);
    if (error) throw new Error(error.message);
    const zeilen = bestand.buchungen.filter((e) => e.userId === p.uid).map((e: TimeEntry) => ({
      id: randomUUID(), company_id: e.companyId, user_id: k.uid, user_name: e.userName, date: e.date, status: e.status,
      start_time: e.startTime ?? null, end_time: e.endTime ?? null, break_duration: e.breakDuration ?? 0,
      hours: e.hours ?? null, unterricht_min: e.unterrichtMin ?? null, travel_time: e.travelTime ?? null,
    }));
    for (let i = 0; i < zeilen.length; i += 500) {
      const { error: f } = await admin.from('time_entries').insert(zeilen.slice(i, i + 500));
      if (f) throw new Error(f.message);
    }
  }
  await betriebAnlegen(B);
  await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', B);
  chef = await konto(B, 'Geschäftsführung', 'wzchef');
  buch = await konto(B, 'Buchhaltung', 'wzbuch');
  monteur = await konto(B, 'Mitarbeiter', 'wzmon');
  lehrling = await konto(B, 'Mitarbeiter', 'wzlehr');
  await admin.from('users').update({ app_start_date: '2026-03-02', eintritt: '2026-03-02' }).in('id', [monteur.uid, lehrling.uid]);
}, 300_000);
afterAll(async () => { clientEinreichen(null); await db.end(); });

const vergleiche = async (ab?: string) => {
  let anders = 0;
  for (const b of bestand.betriebe) {
    clientEinreichen(buero.get(b.id)!.client);
    const salden = await zeitkontoSalden();
    for (const p of bestand.personen.filter((x) => x.companyId === b.id)) {
      expect({ name: p.name, ...salden.get(konten.get(p.uid)!.uid)! }).toEqual({ name: p.name, ...erwartet(p, ab) });
      if (erwartet(p, ab).saldoH !== erwartet(p).saldoH) anders += 1;
    }
  }
  return anders;
};

describe('App = Datenbank auf dem gewachsenen Bestand', () => {
  const ab = minusTage(200);

  it('bleibt gleich: ohne Einstellung zählt keine Wegzeit, auch keine eingetragene', async () => {
    expect(await vergleiche()).toBe(0);
    for (const b of bestand.betriebe) {
      const { count } = await admin.from('time_entries').select('id', { count: 'exact', head: true }).eq('company_id', b.id).eq('wegzeit_zaehlt', true);
      expect(count).toBe(0);
    }
  });

  it('ab dem Tag zählt sie mit, davor nicht — auch über gemerkte Monatsstände hinweg', async () => {
    let gemerkt = 0;
    for (const b of bestand.betriebe) {
      gemerkt += Number((await db.query('select app.zeitkonto_zwischenstand_fuellen($1) as n', [b.id])).rows[0].n);
      clientEinreichen(buero.get(b.id)!.client);
      const vorher = await wegzeitUmstellen({ zaehlt: true, ab, nurPruefen: true });
      expect((await getCompany(b.id))?.wegzeitVerlauf ?? []).toEqual([]);
      expect(await wegzeitUmstellen({ zaehlt: true, ab })).toEqual(vorher);
      const { count } = await admin.from('time_entries').select('id', { count: 'exact', head: true }).eq('company_id', b.id).eq('wegzeit_zaehlt', true);
      expect(count).toBe(vorher.buchungen);
      expect((await getCompany(b.id))?.wegzeitVerlauf).toEqual([{ ab, zaehlt: true }]);
    }
    expect(gemerkt).toBeGreaterThan(20);
    expect(await vergleiche(ab)).toBeGreaterThan(5);
  });

  it('zurückgenommen am selben Tag: jede Zahl wie vorher, der Verlauf ist wieder leer', async () => {
    for (const b of bestand.betriebe) {
      clientEinreichen(buero.get(b.id)!.client);
      await wegzeitUmstellen({ zaehlt: false, ab });
      expect((await getCompany(b.id))?.wegzeitVerlauf ?? []).toEqual([]);
    }
    expect(await vergleiche()).toBe(0);
  });
});

describe('Die einzelne Buchung', () => {
  const b = (datum: string, rest: Record<string, unknown> = {}, k = monteur) => ({ ...buchung(k, datum, { travel_time: 60, ...rest }), id: randomUUID() });
  let maerz: ReturnType<typeof b>; let april: ReturnType<typeof b>; let nacht: ReturnType<typeof b>;

  it('wird beim Umstellen neu bewertet, sonst ändert sich an ihr nichts', async () => {
    maerz = b('2026-03-10'); april = b('2026-04-08');
    nacht = b('2026-04-09', { start_time: '21:00', end_time: '22:00', break_duration: 0 });
    expect((await admin.from('time_entries').insert([maerz, april, nacht])).error).toBeNull();
    // Die Nachtzeit ändert sich danach; die Buchung stammt aus der alten.
    await admin.from('companies').update({ nacht_von: '20:00' }).eq('id', B);
    expect((await admin.from('time_entries').update({ is_billed: true, invoice_number: 'RE-1' }).eq('id', april.id)).error).toBeNull();
    const davor = await zeile(nacht.id);
    expect(davor.is_night_work).toBe(false);
    const vorher = await saldo(monteur);
    expect(await wegzeitUmstellen({ zaehlt: true, ab: '2026-04-01' })).toEqual({ buchungen: 2, personen: 1, verlauf: [{ ab: '2026-04-01', zaehlt: true }] });
    expect((await zeile(maerz.id)).wegzeit_zaehlt).toBe(false);
    expect((await zeile(april.id)).wegzeit_zaehlt).toBe(true);
    const danach = await zeile(nacht.id);
    expect(danach.wegzeit_zaehlt).toBe(true);
    expect(danach).toEqual({ ...davor, wegzeit_zaehlt: true, updated_at: danach.updated_at });
    expect(await saldo(monteur)).toBeCloseTo(vorher + 2, 5);
    // Das Änderungsprotokoll der Buchung meldet das abgeleitete Merkmal nicht.
    const { rows } = await db.query('select aenderungen from public.zeitbuchung_verlauf where eintrag_id = $1', [nacht.id]);
    expect(JSON.stringify(rows)).not.toContain('wegzeit_zaehlt');
  });

  it('bekommt es von der Datenbank — nicht vom Gerät, und passend zu Tag, Stand und Minuten', async () => {
    const neu = b('2026-04-14', { travel_time: 25 });
    const { error } = await monteur.client.from('time_entries').insert({ ...neu, wegzeit_zaehlt: false });
    expect(error).toBeNull();
    expect((await zeile(neu.id)).wegzeit_zaehlt).toBe(true);
    const setze = async (w: Record<string, unknown>) => {
      expect((await monteur.client.from('time_entries').update(w).eq('id', neu.id)).error).toBeNull();
      return (await zeile(neu.id)).wegzeit_zaehlt;
    };
    expect(await setze({ wegzeit_zaehlt: false })).toBe(true);
    expect(await setze({ date: '2026-03-17' })).toBe(false);
    expect(await setze({ wegzeit_zaehlt: true })).toBe(false);
    expect(await setze({ date: '2026-04-14' })).toBe(true);
    expect(await setze({ travel_time: 0 })).toBe(false);
    expect(await setze({ travel_time: 40 })).toBe(true);
  });

  it('andere Wegzeit an einer gezählten Buchung: der gemerkte Monat gilt nicht mehr', async () => {
    await db.query('select app.zeitkonto_zwischenstand_fuellen($1)', [B]);
    const vorher = await saldo(monteur);
    await db.query('update public.time_entries set travel_time = 180 where id = $1', [nacht.id]);
    expect(await saldo(monteur)).toBeCloseTo(vorher + 2, 5);
  });

  it('bleibt gleich: Baustellenstunden zählen die Wegzeit nie', async () => {
    const mit = b('2026-04-20', { project_number: 'PR-WEG', travel_time: 90 });
    expect((await admin.from('time_entries').insert(mit)).error).toBeNull();
    expect((await zeile(mit.id)).wegzeit_zaehlt).toBe(true);
    const { data } = await chef.client.rpc('baustellen_stunden', { p_nummern: ['PR-WEG'] });
    const { data: arbeit } = await db.query('select app.arbeitsminuten(status, start_time, end_time, break_duration, hours, date) as m from public.time_entries where id = $1', [mit.id])
      .then((r) => ({ data: r.rows[0].m }));
    expect(data[0].minuten).toBe(arbeit);
  });

  it('was vom Tagessoll offen ist, rechnet sie mit', async () => {
    const rest = async (tag: string) => Number((await db.query(
      'select app.sollrest_minuten(u, $2, null) as m from public.users u where u.id = $1', [monteur.uid, tag])).rows[0].m);
    // 8 Std. Tagessoll, 5 Std. Arbeit: vor der Umstellung bleiben drei, danach zwei.
    const kurz = { start_time: '07:00', end_time: '12:00', break_duration: 0 };
    expect((await admin.from('time_entries').insert([b('2026-03-24', kurz), b('2026-04-28', kurz)])).error).toBeNull();
    expect([await rest('2026-03-24'), await rest('2026-04-28')]).toEqual([180, 120]);
  });

  it('Lehrling: gegen die acht Stunden zählt sie mit', async () => {
    await admin.from('geburtsdaten').insert({ user_id: lehrling.uid, company_id: B, geburtsdatum: '2010-01-15' });
    const lang = async (datum: string) => {
      const e = b(datum, { start_time: '07:00', end_time: '15:00', break_duration: 30 }, lehrling);
      expect((await chef.client.from('time_entries').insert(e)).error).toBeNull();
      return (await lehrling.client.from('time_entries').update({ comment: 'x' }).eq('id', e.id)).error?.message ?? null;
    };
    expect(await lang('2026-03-18')).toBeNull();
    expect(await lang('2026-04-22')).toMatch(/über der Grenze für Jugendliche/);
  });
});

describe('Wer umstellt und ab wann', () => {
  it('nur Geschäftsführung und Administration; von Hand geht es nicht', async () => {
    for (const k of [buch, monteur]) {
      const { error } = await k.client.rpc('wegzeit_umstellen', { p_zaehlt: false, p_ab: '2026-04-01' });
      expect(error?.message).toMatch(/legt die Geschäftsführung fest/);
    }
    const { error } = await chef.client.from('companies').update({ wegzeit_verlauf: [{ ab: '2026-03-01', zaehlt: true }] }).eq('id', B);
    expect(error?.message).toMatch(/über die Einstellungen umgestellt/);
  });

  it('ohne Tag nicht, zu weit voraus nicht', async () => {
    const rufe = async (ab: string | null) => (await chef.client.rpc('wegzeit_umstellen', { p_zaehlt: false, p_ab: ab })).error?.message;
    expect(await rufe(null)).toMatch(/ab wann/);
    expect(await rufe(minusTage(-400))).toMatch(/höchstens ein Jahr/);
  });

  it('in einen abgeschlossenen Monat reicht sie nicht — danach schon, und der Monat behält seine Zahlen', async () => {
    const vorher = await admin.from('time_entries').select('id, wegzeit_zaehlt').eq('company_id', B).lt('date', '2026-05-01').order('id');
    await db.query(`insert into public.zeit_monatsabschluesse (company_id, monat, aktion) values ($1, '2026-04-01', 'abgeschlossen')`, [B]);
    const rufe = (ab: string) => chef.client.rpc('wegzeit_umstellen', { p_zaehlt: false, p_ab: ab });
    for (const ab of ['2026-03-01', '2026-04-30']) {
      expect((await rufe(ab)).error?.message).toMatch(/04\/2026 ist abgeschlossen — frühestens möglich ist der 01\.05\.2026/);
    }
    expect((await rufe('2026-05-01')).data.verlauf).toEqual([{ ab: '2026-04-01', zaehlt: true }, { ab: '2026-05-01', zaehlt: false }]);
    const nachher = await admin.from('time_entries').select('id, wegzeit_zaehlt').eq('company_id', B).lt('date', '2026-05-01').order('id');
    expect(nachher.data).toEqual(vorher.data);
    const mai = b2('2026-05-05');
    expect((await admin.from('time_entries').insert(mai)).error).toBeNull();
    expect((await zeile(mai.id)).wegzeit_zaehlt).toBe(false);
  });
});
const b2 = (datum: string) => ({ ...buchung(monteur, datum, { travel_time: 60 }), id: randomUUID() });
