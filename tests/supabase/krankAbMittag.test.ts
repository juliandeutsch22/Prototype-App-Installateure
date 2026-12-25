/**
 * KRANK AB MITTAG (Durchsicht 23.11.2026, Z-8) — in der Datenbank.
 *
 * Am ersten Tag einer Krankmeldung steht „Krank“ neben gearbeiteter Zeit, in
 * beiden Reihenfolgen, und das Zeitkonto schreibt nur gut, was die Arbeit vom
 * Tagessoll offen lässt. Geprüft wird immer App = Datenbank.
 *
 * GEGENPROBE: ohne `20261228040000_krank_ab_mittag.sql` überspringt die
 * Meldung den Tag (Saldo −4), und die umgekehrte Reihenfolge ist gesperrt.
 *
 * GLEICH BLEIBT: der ganze Krank-Tag, spätere Tage der Meldung, der erste Tag
 * einer Meldung, bei der nur das Ende geändert wird, und der Altbestand.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, buchung, konto, type Konto } from './helfer';
import { calcOverallSaldo, localDateStr, urlaubsTage } from '@/lib/time';
import type { AppUser, TimeEntry } from '@/types';

const BETRIEB = `z8-krank-${randomUUID().slice(0, 6)}`;
let buero: Konto;

const vorTagen = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDateStr(d);
};
const START = vorTagen(60);
/** Vergangene Arbeitstage ohne Feiertage; die halben Dezembertage prüft `dezember_halbtage: false` nicht mit. */
const TAGE = urlaubsTage({ workDays: [1, 2, 3, 4, 5] }, START, vorTagen(1));

/** Eine eigene Person je Fall: der Saldo beginnt an `ab` und zählt nur diese Tage. */
async function person(ab: string): Promise<Konto> {
  const k = await konto(BETRIEB, 'Mitarbeiter', 'z8');
  const { error } = await admin.from('users').update({
    weekly_target_hours: 40, work_days: [1, 2, 3, 4, 5], app_start_date: ab, eintritt: null, initial_overtime: 0,
  }).eq('id', k.uid);
  if (error) throw new Error(error.message);
  return k;
}

const arbeit = (wer: Konto, k: Konto, tag: string, von = '07:00', bis = '11:00') =>
  wer.client.from('time_entries').insert(buchung(k, tag, { start_time: von, end_time: bis, break_duration: 0 }));
const krank = (k: Konto, von: string, bis: string, id: string | null = null) =>
  buero.client.rpc('krankmeldung_speichern', { p_id: id, p_user: k.uid, p_von: von, p_bis: bis, p_notiz: null });
const zeilen = async (k: Konto) => {
  const { data, error } = await admin.from('time_entries')
    .select('id, date, status, start_time, end_time, break_duration, hours, krankmeldung_id').eq('user_id', k.uid).order('date').order('status');
  if (error) throw new Error(error.message);
  return data!;
};
const stand = async (k: Konto) => (await zeilen(k)).map((z) => `${TAGE.indexOf(z.date as string)} ${z.status}`);

/** Der Saldo aus der Datenbank — und dass die App dieselbe Zahl rechnet. */
async function saldo(k: Konto, ab: string): Promise<number> {
  const { data, error } = await buero.client.rpc('zeitkonto_salden', { p_user: k.uid });
  expect(error).toBeNull();
  const db = (data as Array<{ saldo_h: number; tage_ohne_buchung: number }>)[0];
  const app = calcOverallSaldo(
    { uid: k.uid, id: k.uid, companyId: BETRIEB, name: 'P', role: 'Mitarbeiter', active: true,
      weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5], appStartDate: ab, initialOvertime: 0 } as unknown as AppUser,
    (await zeilen(k)).map((z) => ({
      id: z.id, companyId: BETRIEB, userId: k.uid, userName: 'P', date: z.date, status: z.status,
      startTime: (z.start_time as string | null)?.slice(0, 5), endTime: (z.end_time as string | null)?.slice(0, 5),
      breakDuration: z.break_duration, hours: z.hours ?? undefined, krankmeldungId: z.krankmeldung_id ?? undefined,
    } as TimeEntry)),
    false, []
  );
  expect({ saldo: Number(db.saldo_h), luecken: db.tage_ohne_buchung }).toEqual({ saldo: app.saldoH, luecken: app.daysWithoutEntry });
  return Number(db.saldo_h);
}
/** Saldo ohne die Lücken nach den geprüften Tagen: jede zählt −8 Std. */
const ohneLuecken = async (k: Konto, ab: string) => {
  const { data } = await buero.client.rpc('zeitkonto_salden', { p_user: k.uid });
  return await saldo(k, ab) + 8 * (data as Array<{ tage_ohne_buchung: number }>)[0].tage_ohne_buchung;
};

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await admin.from('companies').update({ dezember_halbtage: false }).eq('id', BETRIEB);
  buero = await konto(BETRIEB, 'Buchhaltung', 'z8buero');
}, 120_000);

describe('Krank ab Mittag: beide Reihenfolgen', () => {
  it('erst gebucht, dann krank: der erste Tag kommt dazu, der Tag geht auf null auf', async () => {
    const k = await person(TAGE[0]);
    expect((await arbeit(k, k, TAGE[0])).error).toBeNull();
    const { data, error } = await krank(k, TAGE[0], TAGE[2]);
    expect(error).toBeNull();
    expect(data).toMatchObject({ angelegt: 3, uebersprungen: 0 });
    expect(await stand(k)).toEqual(['0 Anwesend', '0 Krank', '1 Krank', '2 Krank']);
    expect(await ohneLuecken(k, TAGE[0])).toBe(0);
  });

  it('erst krank gemeldet, dann der Vormittag: dieselbe Zahl', async () => {
    const k = await person(TAGE[0]);
    expect((await krank(k, TAGE[0], TAGE[1])).error).toBeNull();
    expect((await arbeit(k, k, TAGE[0])).error).toBeNull();
    expect(await ohneLuecken(k, TAGE[0])).toBe(0);
  });

  it('auch über den Timer', async () => {
    const k = await person(TAGE[0]);
    const tag = TAGE[0];
    expect((await krank(k, tag, TAGE[1])).error).toBeNull();
    // Der Timer schreibt über `zeit_timer_buchen`; dort greift dieselbe Sperre.
    const id = randomUUID();
    const segment = randomUUID();
    const { error: anlegen } = await admin.from('zeitsitzungen').insert({
      id, company_id: BETRIEB, user_id: k.uid, stand: 'beendet',
      segmente: [{ id: segment, art: 'arbeit', von: `${tag}T06:00:00Z`, bis: `${tag}T10:00:00Z` }],
    });
    expect(anlegen).toBeNull();
    const { data, error } = await k.client.rpc('zeit_timer_buchen', {
      p_id: id, p_segment: 0, p_eintrag: { ...buchung(k, tag), start_time: '07:00', end_time: '11:00', break_duration: 0 },
    });
    expect(error).toBeNull();
    expect(data).toBe(segment);
    expect(await ohneLuecken(k, tag)).toBe(0);
  });

  it('kein Plus durch „Krank“, wenn die Arbeit das Tagessoll übersteigt — nur die Arbeit selbst zählt', async () => {
    const k = await person(TAGE[0]);
    expect((await arbeit(k, k, TAGE[0], '07:00', '16:00')).error).toBeNull(); // 9 Std.
    expect((await krank(k, TAGE[0], TAGE[1])).error).toBeNull();
    expect(await ohneLuecken(k, TAGE[0])).toBe(1);
  });

  it('wird die Arbeit gelöscht, ist es wieder ein ganzer Krank-Tag', async () => {
    const k = await person(TAGE[0]);
    expect((await arbeit(k, k, TAGE[0])).error).toBeNull();
    expect((await krank(k, TAGE[0], TAGE[0])).error).toBeNull();
    expect((await buero.client.from('time_entries').delete().eq('user_id', k.uid).eq('status', 'Anwesend')).error).toBeNull();
    expect(await ohneLuecken(k, TAGE[0])).toBe(0);
    expect(await stand(k)).toEqual(['0 Krank']);
  });
});

describe('Was gleich bleibt', () => {
  it('an späteren Tagen der Meldung bleibt „Krank“ allein — in beiden Reihenfolgen', async () => {
    const k = await person(TAGE[0]);
    expect((await arbeit(k, k, TAGE[1])).error).toBeNull();
    const { data } = await krank(k, TAGE[0], TAGE[2]);
    expect(data).toMatchObject({ angelegt: 2, uebersprungen: 1 });
    expect(await stand(k)).toEqual(['0 Krank', '1 Anwesend', '2 Krank']);
    expect((await arbeit(k, k, TAGE[2])).error?.message).toMatch(/„Krank" eingetragen/);
  });

  it('neben Urlaub, Zeitausgleich und stundenweiser Freizeit bleibt der erste Tag übersprungen', async () => {
    const k = await person(TAGE[0]);
    expect((await buero.client.rpc('urlaub_eintragen', { p_user: k.uid, p_von: TAGE[0], p_bis: TAGE[0], p_notiz: null, p_name: 'Büro' })).error).toBeNull();
    expect((await krank(k, TAGE[0], TAGE[1])).data).toMatchObject({ angelegt: 1, uebersprungen: 1 });
    const m = await person(TAGE[0]);
    expect((await arbeit(m, m, TAGE[0])).error).toBeNull();
    expect((await buero.client.from('time_entries').insert(buchung(m, TAGE[0], {
      status: 'Zeitausgleich', start_time: '13:00', end_time: '15:00', break_duration: 0,
    }))).error).toBeNull();
    expect((await krank(m, TAGE[0], TAGE[1])).data).toMatchObject({ angelegt: 1, uebersprungen: 1 });
  });

  it('eine Verlängerung rührt den übersprungenen ersten Tag einer alten Meldung nicht an', async () => {
    const k = await person(TAGE[0]);
    const r = await krank(k, TAGE[0], TAGE[1]);
    const meldung = (r.data as { id: string }).id;
    // So stand es bisher: der erste Tag nur mit Arbeit, ohne „Krank“.
    await admin.from('time_entries').delete().eq('user_id', k.uid).eq('date', TAGE[0]);
    expect((await arbeit(k, k, TAGE[0])).error).toBeNull();
    const nachher = await krank(k, TAGE[0], TAGE[3], meldung);
    expect(nachher.error).toBeNull();
    expect(nachher.data).toMatchObject({ angelegt: 2, uebersprungen: 1 });
    expect(await stand(k)).toEqual(['0 Anwesend', '1 Krank', '2 Krank', '3 Krank']);
  });

  it('rückt der Beginn nach vorne, steht am alten ersten Tag wieder nur die Arbeit', async () => {
    const k = await person(TAGE[0]);
    expect((await arbeit(k, k, TAGE[2])).error).toBeNull();
    const r = await krank(k, TAGE[2], TAGE[3]);
    expect(await stand(k)).toEqual(['2 Anwesend', '2 Krank', '3 Krank']);
    const nachher = await krank(k, TAGE[1], TAGE[3], (r.data as { id: string }).id);
    expect(nachher.error).toBeNull();
    expect(nachher.data).toMatchObject({ uebersprungen: 1 });
    expect(await stand(k)).toEqual(['1 Krank', '2 Anwesend', '3 Krank']);
  });

  it('ist der Monat des ersten Tages abgeschlossen, bleibt er wie bisher übersprungen, statt die Meldung abzuweisen', async () => {
    const eigener = `${BETRIEB}-ab`;
    await betriebAnlegen(eigener);
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', eigener);
    const chefin = await konto(eigener, 'Geschäftsführung', 'z8chefin');
    const k = await konto(eigener, 'Mitarbeiter', 'z8ab');
    // Der letzte Arbeitstag des Vormonats, danach geht es im laufenden Monat weiter.
    const heute = new Date();
    const letzter = localDateStr(new Date(heute.getFullYear(), heute.getMonth(), 0));
    const erster = localDateStr(new Date(heute.getFullYear(), heute.getMonth(), 1));
    const vor = urlaubsTage({ workDays: [1, 2, 3, 4, 5] }, vorTagen(62), letzter).slice(-1)[0];
    const danach = localDateStr(new Date(heute.getFullYear(), heute.getMonth(), 8));
    expect((await arbeit(k, k, vor)).error).toBeNull();
    const { error: zu } = await chefin.client.rpc('zeit_monat_abschliessen', { p_monat: `${letzter.slice(0, 7)}-01` });
    expect(zu).toBeNull();
    const { data, error } = await chefin.client.rpc('krankmeldung_speichern', {
      p_id: null, p_user: k.uid, p_von: vor, p_bis: danach, p_notiz: null,
    });
    expect(error).toBeNull();
    expect((data as { uebersprungen: number }).uebersprungen).toBe(1);
    const { data: z } = await admin.from('time_entries').select('date').eq('user_id', k.uid).eq('status', 'Krank');
    expect(z!.length).toBeGreaterThan(0);
    expect(z!.every((x) => (x.date as string) >= erster)).toBe(true);
  });

  it('ein alter Krank-Tag OHNE Meldung neben Arbeit zählt wie bisher — die Zahl der Vergangenheit bleibt', async () => {
    const k = await person(TAGE[0]);
    const { error } = await admin.from('time_entries').insert([
      buchung(k, TAGE[0], { id: randomUUID(), start_time: '07:00', end_time: '11:00', break_duration: 0 }),
      buchung(k, TAGE[0], { id: randomUUID(), status: 'Krank', start_time: null, end_time: null, break_duration: 0 }),
    ]);
    expect(error).toBeNull();
    expect(await ohneLuecken(k, TAGE[0])).toBe(4);
  });
});
