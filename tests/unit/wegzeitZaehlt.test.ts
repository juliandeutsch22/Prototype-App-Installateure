// @vitest-environment jsdom
/**
 * ZÄHLT DIE WEGZEIT ZUR ARBEITSZEIT? (Durchsicht 23.11.2026, Z-14, K-5)
 *
 * Zuerst, was gleich bleibt: ohne das Merkmal an der Buchung ist jede Zahl und
 * jede Datei zeichengleich — auch mit eingetragener Wegzeit. Dann, wo sie
 * zählt (Zeitkonto, Überstunden, Lohn-Datei, Nachweis, Jugendschutz) und wo
 * nie (Baustelle, Einstufung, Nacht, Höchstgrenzen Erwachsener).
 */
import { describe, expect, it, vi } from 'vitest';

let zeilen: string[][] = [];
vi.mock('jspdf-autotable', () => ({
  default: (doc: { lastAutoTable?: { finalY: number } }, opts: { startY?: number; body?: string[][] }) => {
    zeilen = opts.body ?? [];
    doc.lastAutoTable = { finalY: (opts.startY ?? 60) + 40 };
  },
}));

import { calcWorkMin, zeitkontoMin } from '@shared/arbeitszeit';
import { bilanzAusEintraegen } from '@shared/monatsbilanz';
import { calcOverallSaldo } from '@/lib/time';
import { calcMonthStats, groupProjectHours } from '@/lib/monatsauswertung';
import { nachtArbeitMin, ueberstundenRegelVon } from '@/lib/lohnregeln';
import { wegzeitZaehltAm } from '@/lib/wegzeit';
import { buildMonthCsv, buildUserCsv, buildUserProjectCsv, minutenJeEinstufung, type UserWithEntries } from '@/features/accounting/export';
import { buerobuchungGesperrt, grenzfaelle, grenzText } from '@/features/accounting/arbeitszeitGrenzen';
import { generateHoursPdf } from '@/features/accounting/hoursPdf';
import { tagesauswertung } from '@/features/accounting/tagesauswertung';
import { ueberstundenNachTagesgrenze } from '@/features/accounting/ueberstunden';
import type { AppUser, Company, TimeEntry } from '@/types';

const person = (over: Partial<AppUser> = {}) => ({
  id: 'u1', uid: 'u1', companyId: 'c', name: 'Max Mustermann', role: 'Mitarbeiter', active: true, weeklyTargetHours: 40,
  yearlyVacationDays: 25, workDays: [1, 2, 3, 4, 5], appStartDate: '2025-06-01', initialOvertime: 0, ...over,
}) as AppUser;
const e = (datum: string, over: Partial<TimeEntry> = {}) => ({
  id: `${datum}-${over.startTime ?? ''}`, companyId: 'c', userId: 'u1', userName: 'Max Mustermann', date: datum, status: 'Anwesend',
  startTime: '07:00', endTime: '15:30', breakDuration: 30, projectNumber: 'PR-1', customerName: 'Huber', travelTime: 45, ...over,
}) as TimeEntry;
const zaehlt = (x: TimeEntry): TimeEntry => ({ ...x, wegzeitZaehlt: true });
const JUNI = ['2025-06-02', '2025-06-03', '2025-06-04', '2025-06-05'].map((d) => e(d));
const reihe = (eintraege: TimeEntry[], u = person()): UserWithEntries => ({ user: u, monthEntries: eintraege, stats: calcMonthStats(u, eintraege, eintraege, 2025, 5, true) });
const tage = (l: TimeEntry[]) => tagesauswertung({
  user: person(), eintraege: l, tage: JUNI.map((x) => x.date), fehlend: [], halbeTage: true, heute: '2025-07-01',
});
const ohneWeg = (l: TimeEntry[]) => l.map((x) => ({ ...x, travelTime: undefined }));

describe('Bleibt gleich: ohne das Merkmal zählt die Wegzeit nirgends', () => {
  it('Zeitkonto, Monat, Bilanz, Überstunden und Grenzen', () => {
    const lang = JUNI.map((x) => ({ ...x, endTime: '19:30', travelTime: 120 }));
    const regel = ueberstundenRegelVon({ ueberstundenModell: 'tagesgrenze' } as Company);
    const alles = (l: TimeEntry[]) => [
      calcOverallSaldo(person(), l, true, []), calcMonthStats(person(), l, l, 2025, 5, true), bilanzAusEintraegen('2025-06', l),
      ueberstundenNachTagesgrenze(person(), l, regel, true), tage(l).map((t) => t.istMin),
      grenzfaelle(l, { von: '2025-06-01', bis: '2025-06-30' }, {}),
    ];
    expect(alles(lang)).toEqual(alles(ohneWeg(lang)));
  });

  it('die Lohn-Datei hat keine neue Spalte und keine neue Zeile', () => {
    expect(buildMonthCsv([reihe(JUNI)], 2025, 5, true)).not.toMatch(/Wegzeit zählt|davon Wegzeit/);
    const r = reihe(JUNI);
    expect(buildUserCsv(person(), JUNI, r.stats, 2025, 5, true)).not.toMatch(/davon Wegzeit/);
  });
});

describe('Mit dem Merkmal', () => {
  it('Zeitkonto, Monat und Bilanz zählen sie; die Arbeitszeit der Buchung selbst nicht', () => {
    const vorher = JUNI;
    const nachher = [...JUNI.slice(0, 2), ...JUNI.slice(2).map(zaehlt)];
    expect(calcWorkMin(nachher[3])).toBe(480);
    expect(zeitkontoMin(nachher[3])).toBe(525);
    expect(calcOverallSaldo(person(), nachher, true, []).saldoH - calcOverallSaldo(person(), vorher, true, []).saldoH).toBeCloseTo(1.5, 5);
    expect(calcMonthStats(person(), nachher, nachher, 2025, 5, true).istMin - calcMonthStats(person(), vorher, vorher, 2025, 5, true).istMin).toBe(90);
    expect(bilanzAusEintraegen('2025-06', nachher).anwesendMin).toBe(4 * 480 + 90);
    expect(tage(nachher).map((t) => t.istMin)).toEqual([480, 480, 525, 525]);
  });

  it('Überstunden nach der Tagesgrenze', () => {
    const regel = { ...ueberstundenRegelVon({ ueberstundenModell: 'tagesgrenze' } as Company), kvMetall: false };
    expect(ueberstundenNachTagesgrenze(person(), JUNI, regel, true).fuenfzigMin).toBe(0);
    expect(ueberstundenNachTagesgrenze(person(), JUNI.map(zaehlt), regel, true).fuenfzigMin).toBe(4 * 45);
  });

  it('nur an Arbeit: an einem Urlaubstag bleibt sie ohne Wirkung', () => {
    expect(zeitkontoMin(zaehlt(e('2025-06-02', { status: 'Urlaub' })))).toBe(0);
  });

  it('Baustelle, Einstufung und Nacht bleiben bei Von–Bis', () => {
    const mit = JUNI.map(zaehlt);
    const minuten = (l: TimeEntry[]) => groupProjectHours(l).map((g) => ({ ...g, entries: g.entries.length }));
    expect(minuten(mit)).toEqual(minuten(JUNI));
    expect(minutenJeEinstufung(mit)).toEqual(minutenJeEinstufung(JUNI));
    expect(buildUserProjectCsv(person(), mit, '2025-06-01', '2025-06-30')).toBe(buildUserProjectCsv(person(), JUNI, '2025-06-01', '2025-06-30'));
    const nachts = e('2025-06-02', { startTime: '21:00', endTime: '23:00', breakDuration: 0 });
    expect(nachtArbeitMin(zaehlt(nachts))).toBe(nachtArbeitMin(nachts));
  });

  it('Lohn-Datei: Arbeitszeit samt Weg, Gesamtzeit unverändert, ganz hinten ja oder nein', () => {
    const u = person({ personalnummer: '4711' });
    const nachher = [JUNI[0], { ...JUNI[1], travelTime: 0 }, zaehlt(JUNI[2])];
    const [kopf, ...rest] = buildMonthCsv([reihe(nachher, u)], 2025, 5, true).split('\n');
    const spalten = kopf.split(';');
    expect(spalten.slice(-2)).toEqual(['Personalnummer', 'Wegzeit zählt zur Arbeitszeit']);
    const wert = (i: number, name: string) => rest[i].split(';')[spalten.indexOf(name)];
    expect([0, 1, 2].map((i) => wert(i, 'Wegzeit zählt zur Arbeitszeit'))).toEqual(['nein', '', 'ja']);
    expect([0, 1, 2].map((i) => wert(i, 'Arbeitszeit(Std)'))).toEqual(['8,00', '8,00', '8,75']);
    // Zeichengleich bis auf die Arbeitszeit der gezählten Zeile und die neue Spalte.
    const [alterKopf, ...alt] = buildMonthCsv([reihe([JUNI[0], { ...JUNI[1], travelTime: 0 }, JUNI[2]], u)], 2025, 5, true).split('\n');
    expect(kopf).toBe(`${alterKopf};Wegzeit zählt zur Arbeitszeit`);
    expect(rest[0]).toBe(`${alt[0]};nein`);
    expect(rest[2]).toBe(`${alt[2].replace(';8,00;8,75;', ';8,75;8,75;')};ja`);
  });

  it('Datei und Nachweis je Person nennen, wie viel davon Weg ist', () => {
    const nachher = JUNI.map(zaehlt);
    const csv = buildUserCsv(person(), nachher, calcMonthStats(person(), nachher, nachher, 2025, 5, true), 2025, 5, true).split('\n');
    const ist = csv.findIndex((z) => z.startsWith('Ist;'));
    expect(csv.slice(ist, ist + 2)).toEqual(['Ist;35,00 h', 'davon Wegzeit;3,00 h']);
    const pdf = (l: TimeEntry[]) => {
      const doc = generateHoursPdf({ company: { id: 'c', name: 'Firma' } as Company, user: person(), entries: l, from: '2025-06-01', to: '2025-06-30' });
      return (doc as unknown as { internal: { pages: string[][] } }).internal.pages.filter(Boolean).map((s) => s.join('\n')).join('\n');
    };
    expect(pdf(nachher)).toContain('Gesamtstunden: 35,00 h, davon Wegzeit: 3,00 h');
    expect(zeilen.map((z) => z[5])).toEqual(Array(4).fill('8,75 h'));
    expect(pdf(JUNI)).not.toContain('davon Wegzeit');
  });
});

describe('Arbeitszeitgrenzen', () => {
  const juni = { von: '2025-06-01', bis: '2025-06-30' };
  const tag = (l: TimeEntry[], geburtsdatum?: string) => grenzfaelle(l, juni, { geburtsdatum }).filter((f) => f.art === 'tag');

  it('Erwachsene: 11 Std. Arbeit und 2 Std. Weg sind kein Fall (§ 20b AZG)', () => {
    expect(tag([zaehlt(e('2025-06-02', { endTime: '18:30', travelTime: 120 }))])).toEqual([]);
  });

  it('Erwachsene: über 12 Std. steht die Reisezeit eigens dabei, nicht in der Zahl', () => {
    const [f] = tag([zaehlt(e('2025-06-02', { endTime: '20:00', travelTime: 60 }))]);
    expect(f).toMatchObject({ ist: 750, reiseMin: 60 });
    expect(grenzText(f)).toEqual({ titel: '12:30 Std. am 02.06. ohne 1:00 Std. Reisezeit — höchstens 12 Std.', gesetz: '§§ 9, 20b AZG' });
  });

  it('Jugendliche: die Ausnahme gilt nicht, sie zählt an Tag und Woche mit', () => {
    const woche = ['2025-06-02', '2025-06-03', '2025-06-04', '2025-06-05', '2025-06-06'].map((d) => zaehlt(e(d)));
    const faelle = grenzfaelle(woche, juni, { geburtsdatum: '2009-01-01' });
    const amMontag = faelle.find((f) => f.art === 'tag' && f.bezug === '2025-06-02')!;
    expect(grenzText(amMontag)).toEqual({ titel: '8:45 Std. am 02.06. samt 0:45 Std. Wegzeit — höchstens 8 Std.', gesetz: '§ 11 KJBG' });
    expect(faelle.find((f) => f.art === 'woche')).toMatchObject({ ist: 5 * 525, reiseMin: 225 });
    expect(grenzfaelle(woche.map((x) => ({ ...x, wegzeitZaehlt: false })), juni, { geburtsdatum: '2009-01-01' }).filter((f) => f.art === 'tag' || f.art === 'woche')).toEqual([]);
  });

  it('Jugendliche: die Sperre einer Bürobuchung rechnet wie die Datenbank', () => {
    const buero = { ...e('2025-06-02'), angelegtVon: 'chef' };
    expect(buerobuchungGesperrt(buero, [buero], '2009-01-01')).toBeNull();
    expect(buerobuchungGesperrt(zaehlt(buero), [zaehlt(buero)], '2009-01-01')).toBe('tag');
  });
});

describe('Ab wann sie zählt', () => {
  it('es gilt der letzte Eintrag, der bis zu diesem Tag begonnen hat', () => {
    const v = [{ ab: '2026-07-01', zaehlt: false }, { ab: '2026-01-01', zaehlt: true }];
    expect(['2025-12-31', '2026-01-01', '2026-06-30', '2026-07-01'].map((t) => wegzeitZaehltAm(v, t))).toEqual([false, true, true, false]);
    expect(wegzeitZaehltAm(undefined, '2026-01-01')).toBe(false);
  });
});
