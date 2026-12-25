/**
 * WIEDEREINTRITT ALS ZWEITES DIENSTVERHÄLTNIS, gegen die Datenbank
 * (Durchsicht 23.11.2026, Z-5).
 *
 * Geprüft wird, was `dienstverhaeltnis_fuehren` festhält und dass die
 * Monatsbilanzen vor dem Austritt nach der Rückkehr dieselben sind. Die
 * Rückkehr schreibt hier dieselben Felder wie die App vor diesem Umbau —
 * auch wer noch mit ihr arbeitet, verliert nichts.
 *
 * GEGENPROBE (gesehen): ohne den Auslöser `users_dienstverhaeltnis` sind acht
 * von zehn rot; grün bleiben „das neue Zeitkonto beginnt …“ und „bleibt gleich“.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, buchung, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { getUserByUid, updateUserProfile } from '@/lib/db/pg/users';
import { arbeitszeitAendern, fruehererDienstBerichtigen, zeitkontoFrueher, zeitkontoMonate, zeitkontoSaldo } from '@/lib/db/pg/zeitkonto';
import { calcOverallSaldo } from '@/lib/time';
import { dienstAm } from '@/lib/dienstAm';
import type { TimeEntry } from '@/types';

const BETRIEB = 'zk-wieder';
let chef: Konto;
let buch: Konto;
let monteur: Konto;
let kollege: Konto;

const START = { eintritt: '2025-03-03', app_start_date: '2026-01-07', austritt: '2026-03-13', initial_overtime: 12.5, initial_vacation_days: 7 };
const RUECKKEHR = { active: true, austritt: null, eintritt: '2026-06-01', appStartDate: '2026-06-01', initialOvertime: 1, initialVacationDays: 14.5 };

const fruehere = async (uid: string) =>
  ((await admin.from('zeitkonto_anfang').select('fruehere').eq('user_id', uid).single()).data as { fruehere: Array<Record<string, unknown>> }).fruehere;

async function ausgetreten(praefix: string): Promise<Konto> {
  const k = await konto(BETRIEB, 'Mitarbeiter', praefix);
  await admin.from('users').update({ ...START, weekly_target_hours: 40, work_days: [1, 2, 3, 4, 5] }).eq('id', k.uid);
  const zeilen = ['2026-01-08', '2026-01-09', '2026-02-02', '2026-02-03', '2026-03-12', '2026-03-13'].map((t) => buchung(k, t));
  const { error } = await admin.from('time_entries').insert([...zeilen, buchung(k, '2026-02-04', { status: 'Urlaub', start_time: null, end_time: null, break_duration: 0 })]);
  if (error) throw new Error(error.message);
  return k;
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  chef = await konto(BETRIEB, 'Geschäftsführung', 'wdchef');
  buch = await konto(BETRIEB, 'Buchhaltung', 'wdbuch');
  kollege = await konto(BETRIEB, 'Mitarbeiter', 'wdkol');
  monteur = await ausgetreten('wdmon');
}, 180_000);
afterAll(() => clientEinreichen(null));

describe('Der Wiedereintritt', () => {
  it('hält das frühere Dienstverhältnis fest; seine Monate und sein Saldo bleiben auf die Minute gleich', async () => {
    clientEinreichen(buch.client);
    const vorher = await zeitkontoMonate('2026-01-01', '2026-03-31', monteur.uid);
    const saldo = (await zeitkontoSaldo(monteur.uid)).saldoH;
    expect(vorher.map((m) => m.monat)).toEqual(['2026-01', '2026-02', '2026-03']);

    clientEinreichen(chef.client);
    await updateUserProfile(monteur.uid, RUECKKEHR);

    clientEinreichen(buch.client);
    expect(await zeitkontoMonate('2026-01-01', '2026-03-31', monteur.uid)).toEqual(vorher);
    // Auch ein Zeitraum über beide Dienstverhältnisse nennt sie.
    expect((await zeitkontoMonate('2026-01-01', '2026-06-30', monteur.uid)).filter((m) => m.monat < '2026-06')).toEqual(vorher);
    expect(await zeitkontoFrueher(monteur.uid)).toEqual([{ userId: monteur.uid, austritt: '2026-03-13', saldoH: saldo }]);

    const person = (await getUserByUid(BETRIEB, monteur.uid))!;
    expect(person).toMatchObject({ appStartDate: '2026-06-01', initialOvertime: 1, initialVacationDays: 14.5 });
    expect(person.austritt ?? null).toBeNull();
    expect(person.fruehereDienste).toEqual([{
      eintritt: '2025-03-03', start: '2026-01-07', austritt: '2026-03-13', startSaldo: 12.5, startUrlaub: 7, am: expect.any(String),
    }]);
    // Die Sicht des früheren rechnet in der App dieselbe Zahl.
    const { data } = await admin.from('time_entries').select('*').eq('user_id', monteur.uid);
    const eintraege = (data as Array<Record<string, unknown>>).map((e) => ({
      id: e.id, userId: monteur.uid, date: e.date, status: e.status,
      startTime: (e.start_time as string | null)?.slice(0, 5), endTime: (e.end_time as string | null)?.slice(0, 5), breakDuration: e.break_duration,
    }) as TimeEntry);
    expect(calcOverallSaldo(dienstAm(person, '2026-03-31'), eintraege, true, []).saldoH).toBe(saldo);
  });

  it('das neue Zeitkonto beginnt mit seinem Startwert und dem neuen Tag', async () => {
    clientEinreichen(buch.client);
    const person = (await getUserByUid(BETRIEB, monteur.uid))!;
    expect((await zeitkontoSaldo(monteur.uid)).saldoH).toBe(calcOverallSaldo(person, [], true, []).saldoH);
  });

  it('mit anderer Arbeitszeit ab der Rückkehr bleiben die Monate davor bei der alten', async () => {
    clientEinreichen(buch.client);
    const vorher = await zeitkontoMonate('2026-01-01', '2026-03-31', monteur.uid);
    expect(vorher).toHaveLength(3);
    clientEinreichen(chef.client);
    await arbeitszeitAendern({ userId: monteur.uid, ab: '2026-06-01', wochenstunden: 24, arbeitstage: [1, 2, 3], tagessoll: null });
    clientEinreichen(buch.client);
    expect(await zeitkontoMonate('2026-01-01', '2026-03-31', monteur.uid)).toEqual(vorher);
    const [juni] = await zeitkontoMonate('2026-06-01', '2026-06-30', monteur.uid);
    expect(juni.sollMin / juni.pflichttage).toBe(480);
    expect(juni.pflichttage).toBeLessThan(16);
  });

  it('im früheren Dienstverhältnis lässt sich nachbuchen, dazwischen nicht', async () => {
    const buchen = (datum: string) => buch.client.from('time_entries').insert(buchung(monteur, datum, { user_name: 'Monteur' }));
    expect((await buchen('2026-03-11')).error).toBeNull();
    expect((await buchen('2026-04-15')).error?.message).toMatch(/Vor dem Eintritt am 01\.06\.2026/);
    expect((await buchen('2025-02-10')).error?.message).toMatch(/Vor dem Eintritt/);
  });

  it('lesen es nur, wer die Startwerte liest — und schreiben kann es niemand von Hand', async () => {
    const { data } = await kollege.client.from('zeitkonto_anfang').select('fruehere').eq('user_id', monteur.uid);
    expect(data).toEqual([]);
    expect((await kollege.client.rpc('zeitkonto_frueher', {})).data).toEqual([]);
    expect((await monteur.client.rpc('zeitkonto_frueher', {})).data).toHaveLength(1);
    const { error } = await chef.client.from('zeitkonto_anfang').update({ fruehere: [] }).eq('user_id', monteur.uid);
    expect(error?.code).toBe('42501');
  });

  it('steht in der Datenauskunft', async () => {
    const { data, error } = await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: monteur.uid });
    expect(error).toBeNull();
    expect(JSON.stringify(data)).toContain('"austritt": "2026-03-13"'.replace(': ', ':'));
  });

  it('Austritt und Startwerte lassen sich berichtigen — nur von der Spitze und nur vor den nächsten Eintritt', async () => {
    const daten = { userId: monteur.uid, austritt: '2026-03-13', neuerAustritt: '2026-03-20', startSaldo: 10, startUrlaub: null };
    clientEinreichen(buch.client);
    const [vorher] = await zeitkontoFrueher(monteur.uid);
    await expect(fruehererDienstBerichtigen(daten)).rejects.toThrow(/Geschäftsführung und Administration/);
    clientEinreichen(chef.client);
    await expect(fruehererDienstBerichtigen({ ...daten, neuerAustritt: '2026-06-01' })).rejects.toThrow(/vor dem nächsten Eintritt am 01\.06\.2026/);
    await fruehererDienstBerichtigen(daten);
    const [danach] = await zeitkontoFrueher(monteur.uid);
    // Fünf Arbeitstage mehr Soll, 2,5 Std weniger Startwert.
    expect(danach).toMatchObject({ austritt: '2026-03-20', saldoH: vorher.saldoH - 40 - 2.5 });
  });

  it('zurück auf den früheren Beginn gestellt, läuft das frühere weiter; mitten hinein geht nicht', async () => {
    clientEinreichen(chef.client);
    await expect(updateUserProfile(monteur.uid, { eintritt: '2026-02-10', appStartDate: '2026-02-10' }))
      .rejects.toThrow(/dauerte bis 20\.03\.2026/);
    await updateUserProfile(monteur.uid, { eintritt: '2025-03-03', appStartDate: '2026-01-07' });
    expect(await fruehere(monteur.uid)).toEqual([]);
  });

  it('ein abgeschlossener Monat vor dem Austritt meldet durch die Rückkehr keine Änderung', async () => {
    const k = await ausgetreten('wdabs');
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', BETRIEB);
    for (const m of ['2026-02-01', '2026-06-01']) {
      expect((await buch.client.rpc('zeit_monat_abschliessen', { p_monat: m })).error).toBeNull();
    }
    clientEinreichen(chef.client);
    await updateUserProfile(k.uid, RUECKKEHR);
    const melden = async (m: string) => ((await buch.client.rpc('zeit_abschluss_aenderungen', { p_monat: m })).data as Array<{ userId: string; feld: string }>)
      .filter((x) => x.userId === k.uid && x.feld !== 'angelegt').map((x) => x.feld);
    expect(await melden('2026-02-01')).toEqual([]);
    // Den Monat der Rückkehr trifft sie: dort steht jetzt jemand mehr.
    expect(await melden('2026-06-01')).toEqual(['austritt']);
    await admin.from('companies').update({ zeit_monatsabschluss: false }).eq('id', BETRIEB);
  });
});

describe('bleibt gleich', () => {
  it('ein berichtigter Beginn oder ein entfernter Austritt ist kein Wiedereintritt', async () => {
    const k = await ausgetreten('wdgl');
    clientEinreichen(chef.client);
    await updateUserProfile(k.uid, { active: true, austritt: null });
    await updateUserProfile(k.uid, { appStartDate: '2026-01-12' });
    await updateUserProfile(k.uid, { austritt: '2026-12-31', initialOvertime: 3 });
    expect(await fruehere(k.uid)).toEqual([]);
    expect((await getUserByUid(BETRIEB, k.uid))!.fruehereDienste).toBeUndefined();
  });
});
