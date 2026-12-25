/**
 * AUSZAHLUNG UND BERICHTIGUNG AM ZEITKONTO (Durchsicht 23.11.2026, Z-3) und
 * das Zeitkonto am Monatsende für die Lohn-Datei (Z-13 Teil 2).
 *
 * Die Eigenschaft, auf die es ankommt: mit Buchungen rechnet die Datenbank
 * auf dem gewachsenen Bestand dieselbe Zahl wie `calcOverallSaldo` — und
 * ohne Buchungen die von vorher. Der Saldo geht auf den Lohnzettel.
 *
 * GEGENPROBE (gesehen): mit `zeitkonto_salden` ohne den Zusatz sind
 * „mit Auszahlungen …“ und „entfernt …“ rot, die „bleibt gleich“-Fälle grün.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, buchung, konto, type Konto, type Rolle } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import {
  listZeitkontoBuchungen, zeitkontoBuchungEintragen, zeitkontoBuchungEntfernen, zeitkontoFrueher, zeitkontoMonatsende,
  zeitkontoSalden, zeitkontoSaldo,
} from '@/lib/db/pg/zeitkonto';
import { updateUserProfile } from '@/lib/db/pg/users';
import { calcOverallSaldo, todayStr } from '@/lib/time';
import { zeitkontoBestand, type BestandPerson } from '../fixtures/zeitkontoBestand';
import type { AppUser, TimeEntry } from '@/types';

const HEUTE = todayStr();
const bestand = zeitkontoBestand(HEUTE, 815, `zkb-${randomUUID().slice(0, 6)}`);
const konten = new Map<string, Konto>();
const buero = new Map<string, Konto>();
const buchungen = new Map<string, Array<{ tag: string; minuten: number }>>();
const B = 'zk-buchen';
let chef: Konto; let buch: Konto; let monteur: Konto; let kollege: Konto;

const minusTage = (n: number) => new Date(Date.parse(`${HEUTE}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const erwartet = (p: BestandPerson, over: Partial<AppUser> = {}, b = buchungen.get(p.uid) ?? []) =>
  calcOverallSaldo({ ...p, ...over }, bestand.buchungen.filter((e) => e.userId === p.uid), p.halbeTage, b);
const fuehrt = (p: BestandPerson) => !!p.appStartDate && erwartet(p, {}, []).hasConfig;

beforeAll(async () => {
  for (const b of bestand.betriebe) {
    await betriebAnlegen(b.id);
    await admin.from('companies').update({ dezember_halbtage: b.halbeTage }).eq('id', b.id);
    buero.set(b.id, await konto(b.id, 'Geschäftsführung', 'zkb-buero'));
  }
  for (const p of bestand.personen) {
    const k = await konto(p.companyId, p.role as Rolle, 'zkb');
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
      hours: e.hours ?? null, unterricht_min: e.unterrichtMin ?? null,
    }));
    for (let i = 0; i < zeilen.length; i += 500) {
      const { error: f } = await admin.from('time_entries').insert(zeilen.slice(i, i + 500));
      if (f) throw new Error(f.message);
    }
  }
  await betriebAnlegen(B);
  await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', B);
  chef = await konto(B, 'Geschäftsführung', 'zkbchef');
  buch = await konto(B, 'Buchhaltung', 'zkbbuch');
  monteur = await konto(B, 'Mitarbeiter', 'zkbmon');
  kollege = await konto(B, 'Mitarbeiter', 'zkbkol');
  await admin.from('users').update({ app_start_date: '2026-03-02', eintritt: '2026-03-02', initial_overtime: 50 }).in('id', [monteur.uid, buch.uid]);
  await admin.from('time_entries').insert(['2026-03-02', '2026-03-03', '2026-04-01'].map((t) => buchung(monteur, t)));
}, 300_000);
afterAll(() => clientEinreichen(null));

const neu = (over: Partial<Parameters<typeof zeitkontoBuchungEintragen>[0]> = {}) => ({
  id: randomUUID(), userId: monteur.uid, tag: '2026-03-31', minuten: -2400, art: 'ausbezahlt' as const, ...over,
});

describe('App = Datenbank auf dem gewachsenen Bestand', () => {
  it('bleibt gleich: ohne Buchung rechnet jede Person wie bisher', async () => {
    for (const b of bestand.betriebe) {
      clientEinreichen(buero.get(b.id)!.client);
      const salden = await zeitkontoSalden();
      for (const p of bestand.personen.filter((x) => x.companyId === b.id)) {
        expect({ name: p.name, ...salden.get(konten.get(p.uid)!.uid)! }).toEqual({ name: p.name, ...erwartet(p, {}, []) });
      }
    }
  });

  it('mit Auszahlungen und Berichtigungen: je Person dieselbe Zahl', async () => {
    for (const [i, p] of bestand.personen.filter(fuehrt).entries()) {
      clientEinreichen(buero.get(p.companyId)!.client);
      const liste = [
        { tag: p.appStartDate!, minuten: -(61 + i * 7) },
        { tag: HEUTE, minuten: -(599 + i) },
        { tag: minusTage(1) >= p.appStartDate! ? minusTage(1) : HEUTE, minuten: 35 + i },
      ];
      for (const b of liste) {
        await zeitkontoBuchungEintragen({
          id: randomUUID(), userId: konten.get(p.uid)!.uid, ...b, art: b.minuten < 0 ? 'ausbezahlt' : 'berichtigt', vermerk: 'Prüfung',
        });
      }
      buchungen.set(p.uid, liste);
    }
    let geprueft = 0;
    for (const b of bestand.betriebe) {
      clientEinreichen(buero.get(b.id)!.client);
      const salden = await zeitkontoSalden();
      for (const p of bestand.personen.filter((x) => x.companyId === b.id)) {
        expect({ name: p.name, ...salden.get(konten.get(p.uid)!.uid)! }).toEqual({ name: p.name, ...erwartet(p) });
        if (fuehrt(p)) { geprueft += 1; expect(erwartet(p).saldoH).not.toBe(erwartet(p, {}, []).saldoH); }
      }
    }
    expect(geprueft).toBeGreaterThan(5);
  });

  it('Zeitkonto am Monatsende: der Stand, als endete die Rechnung an diesem Tag', async () => {
    const vormonat = minusTage(Number(HEUTE.slice(8))).slice(0, 7);
    for (const monat of [vormonat, HEUTE.slice(0, 7)]) {
      const letzter = monat === vormonat ? minusTage(Number(HEUTE.slice(8))) : HEUTE;
      for (const b of bestand.betriebe) {
        clientEinreichen(buero.get(b.id)!.client);
        const ende = await zeitkontoMonatsende(monat);
        for (const p of bestand.personen.filter((x) => x.companyId === b.id)) {
          const uid = konten.get(p.uid)!.uid;
          if (!fuehrt(p) || p.appStartDate! > letzter) { expect(ende.has(uid)).toBe(false); continue; }
          const bisDann = (buchungen.get(p.uid) ?? []).filter((x) => x.tag <= letzter);
          const e = erwartet(p, { austritt: p.austritt && p.austritt < letzter ? p.austritt : letzter }, bisDann);
          expect({ monat, name: p.name, saldoH: ende.get(uid)!.saldoH }).toEqual({ monat, name: p.name, saldoH: e.saldoH });
          expect(ende.get(uid)!.ausbezahltMin).toBe(
            bisDann.filter((x) => x.minuten < 0 && x.tag.startsWith(monat)).reduce((n, x) => n - x.minuten, 0));
        }
      }
    }
  });
});

describe('Wer bucht, und was abgewiesen wird', () => {
  it('Buchhaltung und Spitze; die Person selbst und Kollegen nicht, die Buchhaltung nicht für sich', async () => {
    for (const k of [monteur, kollege]) {
      clientEinreichen(k.client);
      await expect(zeitkontoBuchungEintragen(neu())).rejects.toThrow(/Buchhaltung, Geschäftsführung oder Administration/);
    }
    expect((await chef.client.from('zeitkonto_buchungen').insert({ company_id: B, user_id: monteur.uid, tag: '2026-03-31', minuten: -60, art: 'ausbezahlt' })).error?.code).toBe('42501');
    clientEinreichen(buch.client);
    await expect(zeitkontoBuchungEintragen(neu({ userId: buch.uid }))).rejects.toThrow(/jemand anderer/);
    await zeitkontoBuchungEintragen(neu());
  });

  it('sehen kann sie die Person selbst und das Büro, sonst niemand', async () => {
    for (const [k, anzahl] of [[monteur, 1], [buch, 1], [chef, 1], [kollege, 0]] as const) {
      clientEinreichen(k.client);
      expect(await listZeitkontoBuchungen(B, { uid: monteur.uid })).toHaveLength(anzahl);
    }
    clientEinreichen(kollege.client);
    expect((await zeitkontoMonatsende('2026-03')).has(monteur.uid)).toBe(false);
  });

  it('nicht vor dem Beginn, nicht in der Zukunft, nicht ohne Zeitkonto, eine Berichtigung nicht ohne Grund', async () => {
    clientEinreichen(chef.client);
    await expect(zeitkontoBuchungEintragen(neu({ tag: '2026-03-01' }))).rejects.toThrow(/beginnt am 02\.03\.2026/);
    await expect(zeitkontoBuchungEintragen(neu({ tag: minusTage(-1) }))).rejects.toThrow(/Zukunft/);
    await expect(zeitkontoBuchungEintragen(neu({ userId: chef.uid }))).rejects.toThrow(/kein Zeitkonto/);
    await expect(zeitkontoBuchungEintragen(neu({ minuten: 60 }))).rejects.toThrow(/Stunden/);
    await expect(zeitkontoBuchungEintragen(neu({ art: 'berichtigt', minuten: 60 }))).rejects.toThrow(/Grund/);
  });

  it('dieselbe Kennung bucht nur einmal, auch gleichzeitig; mit anderen Angaben gar nicht', async () => {
    clientEinreichen(chef.client);
    const eine = neu({ minuten: -61, vermerk: 'doppelt' });
    await Promise.all([zeitkontoBuchungEintragen(eine), zeitkontoBuchungEintragen(eine), zeitkontoBuchungEintragen(eine)]);
    expect((await listZeitkontoBuchungen(B, { uid: monteur.uid })).filter((b) => b.id === eine.id)).toHaveLength(1);
    await expect(zeitkontoBuchungEintragen({ ...eine, minuten: -62 })).rejects.toThrow(/anderen Angaben/);
    await zeitkontoBuchungEntfernen(eine.id, 'Prüfung');
  });

  it('entfernt mit Grund — der Saldo ist wieder der alte, die Zeile bleibt für die Nachfrage', async () => {
    clientEinreichen(chef.client);
    const vorher = await zeitkontoSaldo(monteur.uid);
    const eine = neu({ minuten: -90, tag: '2026-04-30' });
    await zeitkontoBuchungEintragen(eine);
    expect((await zeitkontoSaldo(monteur.uid)).saldoH).toBe(vorher.saldoH - 1.5);
    await expect(zeitkontoBuchungEntfernen(eine.id, ' ')).rejects.toThrow(/Grund/);
    await zeitkontoBuchungEntfernen(eine.id, 'Falsche Person');
    expect(await zeitkontoSaldo(monteur.uid)).toEqual(vorher);
    const { data } = await admin.from('zeitkonto_buchungen').select('entfernt_grund, entfernt_von_uid').eq('id', eine.id).single();
    expect(data).toEqual({ entfernt_grund: 'Falsche Person', entfernt_von_uid: chef.uid });
  });

  it('ein abgeschlossener Monat nimmt keine Buchung an und gibt keine her', async () => {
    clientEinreichen(chef.client);
    const eine = neu({ tag: '2026-05-29', minuten: -30 });
    await zeitkontoBuchungEintragen(eine);
    expect((await buch.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-05-01' })).error).toBeNull();
    await expect(zeitkontoBuchungEintragen(neu({ tag: '2026-05-31' }))).rejects.toThrow(/05\/2026 ist abgeschlossen/);
    await expect(zeitkontoBuchungEntfernen(eine.id, 'Prüfung')).rejects.toThrow(/05\/2026 ist abgeschlossen/);
    await zeitkontoBuchungEintragen(neu({ tag: '2026-06-01', minuten: -15 }));
  });

  it('steht in der Datenauskunft', async () => {
    const { data, error } = await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: monteur.uid });
    expect(error).toBeNull();
    const d = (data as { daten: { zeitkonto_buchungen: Array<{ minuten: number }> } }).daten;
    expect(d.zeitkonto_buchungen.map((b) => b.minuten)).toContain(-2400);
  });
});

describe('Mit einem früheren Dienstverhältnis (Z-5)', () => {
  it('eine Auszahlung nach dem Austritt zählt zu dem, das sie abrechnet — nicht zum neuen', async () => {
    clientEinreichen(chef.client);
    await updateUserProfile(monteur.uid, { active: false, austritt: '2026-06-30' });
    await updateUserProfile(monteur.uid, { active: true, austritt: null, eintritt: '2026-09-01', appStartDate: '2026-09-01', initialOvertime: 0 });
    const [vorher] = await zeitkontoFrueher(monteur.uid);
    const neuVorher = await zeitkontoSaldo(monteur.uid);
    await zeitkontoBuchungEintragen(neu({ tag: '2026-07-15', minuten: -120 }));
    expect((await zeitkontoFrueher(monteur.uid))[0].saldoH).toBe(Math.round((vorher.saldoH - 2) * 100) / 100);
    expect(await zeitkontoSaldo(monteur.uid)).toEqual(neuVorher);
    expect((await zeitkontoMonatsende('2026-07')).get(monteur.uid)).toEqual({ saldoH: Math.round((vorher.saldoH - 2) * 100) / 100, ausbezahltMin: 120 });
    expect((await zeitkontoMonatsende('2026-06')).get(monteur.uid)!.saldoH).toBe(vorher.saldoH);
    expect((await zeitkontoMonatsende(HEUTE.slice(0, 7))).get(monteur.uid)!.saldoH).toBe(neuVorher.saldoH);
  });
});
