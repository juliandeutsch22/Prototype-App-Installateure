import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { calcOverallSaldo, isAustrianHoliday, localDateStr, monatsLetzter, pflichtTage, urlaubsStand } from '@/lib/time';
import { calcMonthStats } from '@/lib/monatsauswertung';
import { zwischenDiensten } from '@/lib/dienst';
import { dienstAm } from '@/lib/dienstAm';
import { istDeaktiviert, personenImMonat } from '@/features/accounting/personenImMonat';
import { buildMonthCsv, buildUserCsv } from '@/features/accounting/export';
import { eintrittsHinweis } from '@/features/time/eintrittsHinweis';
import { tagesauswertung, tageDesMonats } from '@/features/accounting/tagesauswertung';
import type { AppUser, TimeEntry } from '@/types';

/**
 * WIEDEREINTRITT ALS ZWEITES DIENSTVERHÄLTNIS (Durchsicht 23.11.2026, Z-5).
 *
 * Die eine Eigenschaft, auf die es ankommt: Lohn-Datei und Übersicht eines
 * Monats vor dem Austritt sind nach der Rückkehr Zeichen für Zeichen, was
 * sie vorher waren. GEGENPROBE (gesehen): ohne `dienstAm` in
 * `personenImMonat` sind die ersten zwei Fälle rot, ohne die Abschnitte in
 * `pflichtTage` der gemischte Monat, ohne den Schnitt in `urlaubsStand` der
 * Resturlaub nach der Rückkehr.
 */
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 16, 10, 0, 0));
});
afterAll(() => vi.useRealTimers());

const basis = {
  id: 'a', uid: 'a', companyId: 'perl', name: 'Anton', email: 'a@perl.at', role: 'Mitarbeiter',
  weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5], yearlyVacationDays: 25,
} as unknown as AppUser;

/** Ausgetreten am 30.06., Startwerte 12 Std und 7 Tage. */
const ausgetreten: AppUser = {
  ...basis, active: false, eintritt: '2025-03-03', appStartDate: '2026-02-02', austritt: '2026-06-30',
  initialOvertime: 12, initialVacationDays: 7,
};
/** Dieselbe Person, am 01.10. wieder eingetreten — so liefert es die Datenbank. */
const zurueck: AppUser = {
  ...basis, active: true, eintritt: '2026-10-01', appStartDate: '2026-10-01', austritt: null,
  initialOvertime: 0, initialVacationDays: 6.25,
  fruehereDienste: [{
    eintritt: '2025-03-03', start: '2026-02-02', austritt: '2026-06-30', startSaldo: 12, startUrlaub: 7, am: '2026-10-01T08:00:00Z',
  }],
};

const tag = (date: string, status: TimeEntry['status'], extra: Partial<TimeEntry> = {}) =>
  ({ id: `${date}-${status}`, companyId: 'perl', userId: 'a', userName: 'Anton', date, status, breakDuration: 0, ...extra }) as TimeEntry;

/** Jeden Arbeitstag 8:30; im Mai drei Tage Urlaub, im Oktober zwei. */
const URLAUB = ['2026-05-18', '2026-05-19', '2026-05-20', '2026-10-05', '2026-10-06'];
const buchungen: TimeEntry[] = [];
for (const d = new Date(2026, 1, 2); d <= new Date(2026, 10, 13); d.setDate(d.getDate() + 1)) {
  const iso = localDateStr(d);
  if (d.getDay() === 0 || d.getDay() === 6 || isAustrianHoliday(d) || (iso > '2026-06-30' && iso < '2026-10-01')) continue;
  buchungen.push(URLAUB.includes(iso) ? tag(iso, 'Urlaub')
    : tag(iso, 'Anwesend', { startTime: '07:00', endTime: '16:00', breakDuration: 30 }));
}

/** So baut die Mitarbeiterübersicht die Zeilen eines Monats. */
function monat(person: AppUser, m: number, eintraege = buchungen) {
  const praefix = `2026-${String(m + 1).padStart(2, '0')}`;
  const imMonat = eintraege.filter((e) => e.date.startsWith(praefix));
  return personenImMonat([person], new Set(imMonat.map((e) => e.userId)), praefix).map((user) => ({
    user, monthEntries: imMonat, deaktiviert: istDeaktiviert(user),
    stats: calcMonthStats(user, imMonat, eintraege.filter((e) => e.status === 'Urlaub'), 2026, m, true, {
      verlauf: eintraege.filter((e) => e.status === 'Urlaub').map((e) => ({ von: e.date, tage: 1 })),
    }),
  }));
}
const csv = (person: AppUser, m: number) => buildMonthCsv(monat(person, m), 2026, m, true);

describe('Die Monate vor dem Austritt', () => {
  // Vor der Rückkehr gab es die Buchungen ab Oktober noch nicht; der Vergleich ist deshalb derselbe Bestand.
  it.each([1, 2, 3, 4, 5])('Lohn-Datei Monat %i: nach der Rückkehr Zeichen für Zeichen wie davor', (m) => {
    expect(monat(zurueck, m)[0].stats.sollMin).toBeGreaterThan(0);
    expect(csv(zurueck, m)).toBe(csv(ausgetreten, m));
    const [a, b] = [monat(ausgetreten, m)[0], monat(zurueck, m)[0]];
    expect(b.stats).toEqual(a.stats);
    expect(buildUserCsv(b.user, b.monthEntries, b.stats, 2026, m, true, {}, [], undefined, b.deaktiviert))
      .toBe(buildUserCsv(a.user, a.monthEntries, a.stats, 2026, m, true, {}, [], undefined, a.deaktiviert));
  });

  it('der Streifen des Monats zeigt dieselben Tage mit demselben Soll', () => {
    const tage = tageDesMonats(2026, 5);
    const werte = (p: AppUser) => tagesauswertung({
      user: dienstAm(p, '2026-06-30'), eintraege: buchungen, tage, fehlend: [], halbeTage: true, heute: '2026-11-16',
    });
    expect(werte(zurueck)).toEqual(werte(ausgetreten));
  });

  it('in der Zeit dazwischen steht niemand da, und kein Tag hat ein Soll', () => {
    expect(monat(zurueck, 7)).toEqual([]);
    expect(pflichtTage(zurueck, new Date(2026, 6, 1), new Date(2026, 8, 30))).toEqual([]);
    expect(zwischenDiensten(zurueck, '2026-08-03')).toBe(true);
    expect(zwischenDiensten(zurueck, '2026-06-30')).toBe(false);
    expect(zwischenDiensten(zurueck, '2026-10-01')).toBe(false);
  });
});

describe('Das neue Dienstverhältnis', () => {
  it('beginnt mit eigenem Zeitkonto — der frühere Stand zählt nicht hinein', () => {
    const neu = calcOverallSaldo(zurueck, buchungen, true, []);
    expect(neu).toEqual(calcOverallSaldo({ ...zurueck, fruehereDienste: undefined }, buchungen, true, []));
    // 9 Std Anwesenheit, 30 min Pause: je gearbeitetem Tag +0:30.
    const tage = buchungen.filter((e) => e.date >= '2026-10-01' && e.status === 'Anwesend').length;
    expect(neu.saldoH).toBe(tage * 0.5);
  });

  it('hat eigenen Urlaub: die drei Tage im Mai gehen ihm nicht ab, auch ohne Anfangsbestand', () => {
    const posten = URLAUB.map((von) => ({ von, tage: 1 }));
    expect(urlaubsStand(zurueck, 2026, posten).rest).toBe(4.25);
    expect(urlaubsStand({ ...zurueck, initialVacationDays: null }, 2026, posten).rest).toBe(23);
    expect(monat(zurueck, 9)[0].stats.urlaubRest).toBe(4.25);
  });

  it('eine Anpassung gehört dem Dienstverhältnis, in dem sie eingetragen wurde', () => {
    const davor = { urlaubsjahr: 2026, tage: -2, createdAt: Date.parse('2026-04-01T08:00:00Z') };
    const danach = { urlaubsjahr: 2026, tage: 1, createdAt: Date.parse('2026-10-20T08:00:00Z') };
    expect(urlaubsStand(zurueck, 2026, [], undefined, [davor, danach]).angepasst).toBe(1);
    expect(urlaubsStand(dienstAm(zurueck, '2026-05-31'), 2026, [], undefined, [davor, danach]).angepasst).toBe(-2);
  });

  it('in einem früheren Dienstverhältnis lässt sich buchen, dazwischen nicht', () => {
    expect(eintrittsHinweis(zurueck, '2026-06-15')).toBeNull();
    expect(eintrittsHinweis(zurueck, '2026-08-03')).toMatchObject({ sperrt: true });
    expect(eintrittsHinweis(zurueck, '2026-10-02')).toBeNull();
  });
});

describe('Austritt und Rückkehr im selben Monat', () => {
  const kurz: AppUser = {
    ...zurueck, eintritt: '2026-06-22', appStartDate: '2026-06-22',
    fruehereDienste: [{ ...zurueck.fruehereDienste![0], austritt: '2026-06-10' }],
  };
  it('eine Zeile mit dem Soll beider Teile, ohne die Tage dazwischen', () => {
    const tage = pflichtTage(kurz, new Date(2026, 5, 1), new Date(2026, 5, 30));
    expect(tage).toContain('2026-06-10');
    expect(tage).not.toContain('2026-06-11');
    expect(tage).not.toContain('2026-06-19');
    expect(tage).toContain('2026-06-22');
    const [zeile] = monat(kurz, 5);
    expect(zeile.stats.sollMin).toBe(tage.length * 480);
    // Zeit zwischen Austritt und Rückkehr zählt nicht, wie sonst nach dem Austritt.
    expect(zeile.stats.istMin).toBe(tage.length * 510);
    expect(csv(kurz, 5)).toContain('Austritt 10.06.2026, Wiedereintritt 22.06.2026');
  });
});

describe('bleibt gleich', () => {
  it('ohne Wiedereintritt gibt `dienstAm` dieselbe Person zurück — jede Rechnung nimmt ihren bisherigen Weg', () => {
    for (const p of [ausgetreten, { ...basis, active: true, appStartDate: '2026-02-02' } as AppUser, basis]) {
      expect(dienstAm(p, '2025-01-31')).toBe(p);
      expect(dienstAm(p, monatsLetzter('2026-06-01'))).toBe(p);
    }
  });
});
