import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buchungKonflikt, tageMitEchterDoppelung } from '@/lib/tagesbuchungen';
import { calcOverallSaldo, todayStr } from '@/lib/time';
import { calcMonthStats } from '@/lib/monatsauswertung';
import { tagesgutschriftMin } from '@shared/arbeitszeit';
import { summeDerTage, tagesauswertung } from '@/features/accounting/tagesauswertung';
import { grenzfaelle } from '@/features/accounting/arbeitszeitGrenzen';
import { buildMonthCsv, buildUserCsv } from '@/features/accounting/export';
import { zeitraumFrage } from '@/features/time/zeitraumFrage';
import { zeitkontoBestand } from '../fixtures/zeitkontoBestand';
import type { AppUser, TimeEntry } from '@/types';

/**
 * KRANK AB MITTAG (Durchsicht 23.11.2026, Z-8) — die Rechnung der App.
 *
 * Wer von 7 bis 11 Uhr arbeitet und krank heimgeht, hat keinen Rückstand: am
 * ersten Tag der Krankmeldung schreibt „Krank“ gut, was die Arbeit vom
 * Tagessoll offen lässt. GEGENPROBE: ohne die Regel zählte der Tag
 * Soll PLUS Arbeit (Saldo +4). Gleich bleibt alles andere — dafür der letzte
 * Abschnitt über den gewachsenen Bestand.
 */
const MAX: AppUser = {
  id: 'u1', uid: 'u1', companyId: 'perl', name: 'Max Muster', email: 'm@perl.at', active: true,
  role: 'Mitarbeiter', weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5], appStartDate: '2026-10-19',
};

let n = 0;
function e(teil: Partial<TimeEntry>): TimeEntry & { id: string } {
  n += 1;
  return {
    id: `e${n}`, companyId: 'perl', userId: 'u1', userName: 'Max Muster',
    date: '2026-10-20', status: 'Anwesend', startTime: '07:00', endTime: '15:30', breakDuration: 30, ...teil,
  } as TimeEntry & { id: string };
}
const krank = (date: string, krankmeldungId: string | undefined = 'k1') =>
  e({ date, status: 'Krank', startTime: undefined, endTime: undefined, breakDuration: 0, krankmeldungId });
const vormittag = (date: string, bis = '11:00') => e({ date, endTime: bis, breakDuration: 0, projectNumber: 'PR-1' });

/** Mo gearbeitet, Di bis 11 Uhr gearbeitet und krank heim, Mi und Do krank. */
const woche = (bis = '11:00', meldung: string | undefined = 'k1') => [
  e({ date: '2026-10-19' }), vormittag('2026-10-20', bis), krank('2026-10-20', meldung), krank('2026-10-21', meldung), krank('2026-10-22', meldung),
];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 9, 23, 10, 0, 0)); // Fr, das Soll reicht bis Do.
});
afterEach(() => vi.useRealTimers());

const monat = (eintraege: TimeEntry[]) => calcMonthStats(MAX, eintraege, eintraege, 2026, 9, true);
const TAGE = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22'];
const wochensumme = (eintraege: TimeEntry[]) => summeDerTage(tagesauswertung({
  user: MAX, eintraege, tage: TAGE, fehlend: [], halbeTage: true, heute: todayStr(),
}));

describe('Krank ab Mittag: gutgeschrieben wird der Rest des Tages', () => {
  it('Gesamtsaldo, Monat und Tagesansicht gehen bei 4 Std. Arbeit auf null auf', () => {
    expect(calcOverallSaldo(MAX, woche(), true, [])).toMatchObject({ saldoH: 0, daysWithoutEntry: 0 });
    const m = monat(woche());
    expect({ ist: m.istMin, soll: m.sollMin, saldo: m.saldoMin }).toEqual({ ist: 720, soll: 720, saldo: 0 });
    expect(wochensumme(woche())).toEqual({ istMin: 720, sollMin: 720, saldoMin: 0 });
  });

  it('kein Plus durch „Krank“, wenn die Arbeit das Soll übersteigt', () => {
    // 9 Std. gearbeitet, dann krank gemeldet: die eine Stunde ist Arbeit, sonst nichts.
    expect(calcOverallSaldo(MAX, woche('16:00'), true, []).saldoH).toBe(1);
    expect(monat(woche('16:00')).saldoMin).toBe(60);
    expect(wochensumme(woche('16:00')).saldoMin).toBe(60);
    expect(tagesgutschriftMin(480, { status: 'Krank', krankmeldungId: 'k1' }, 540)).toBe(0);
  });

  it('die Arbeitszeitgrenzen zählen nur die Arbeit', () => {
    // 6 Std. Arbeit sind ohne Pause erlaubt; mit den Stunden aus „Krank“ wären Pause und Tag überschritten.
    const oktober = { von: '2026-10-01', bis: '2026-10-31' };
    expect(grenzfaelle([vormittag('2026-10-20', '13:00'), krank('2026-10-20')], oktober, { arbeitstageJeWoche: 5 })).toEqual([]);
    expect(grenzfaelle([vormittag('2026-10-20', '13:30'), krank('2026-10-20')], oktober, { arbeitstageJeWoche: 5 }).map((f) => f.art)).toEqual(['pause']);
  });
});

describe('Lohn-CSV: ein Krank-Tag, die Stunden eigens', () => {
  const csv = (eintraege: TimeEntry[]) =>
    buildMonthCsv([{ user: MAX, monthEntries: eintraege, stats: monat(eintraege) }] as never, 2026, 9, true);

  it('der Tag zählt als Krank-Tag; hinten steht, wie viele Stunden „Krank“ an ihm gutschreibt', () => {
    const zeilen = csv(woche()).split('\n');
    const kopf = zeilen.find((z) => z.includes('Krank-Tage'))!.split(';');
    const max = zeilen.slice(zeilen.findIndex((z) => z.includes('Krank-Tage')) + 1)[0].split(';');
    const wert = (spalte: string) => max[kopf.findIndex((k) => k.includes(spalte))].replace(/"/g, '');
    expect(kopf[kopf.length - 1]).toContain('Krank neben Arbeit(Std)');
    expect({ ist: wert('Ist(Std)'), saldo: wert('Saldo(Std)'), krank: wert('Krank-Tage'), rest: wert('Krank neben Arbeit') })
      .toEqual({ ist: '12,00', saldo: '0,00', krank: '3', rest: '4,00' });
  });

  it('bleibt gleich: ohne einen solchen Tag gibt es weder Spalte noch Zeile', () => {
    const ohne = [e({ date: '2026-10-19' }), krank('2026-10-20'), krank('2026-10-21')];
    expect(csv(ohne)).not.toContain('neben Arbeit');
    const alt = ohne.map((x) => ({ ...x, krankmeldungId: undefined }));
    expect(csv(ohne)).toBe(csv(alt));
  });

  it('in der Datei der Person steht darunter „davon neben Arbeit“', () => {
    expect(buildUserCsv(MAX, woche(), monat(woche()), 2026, 9, true)).toMatch(/davon neben Arbeit.*1 Tage \(4,00 h\)/);
  });
});

describe('Die Maske', () => {
  const neu = { status: 'Anwesend' as const, startTime: '07:00', endTime: '11:00', projectNumber: 'PR-1' };

  it('lässt beide Reihenfolgen zu und meldet keine Doppelbuchung', () => {
    expect(buchungKonflikt(neu, [krank('2026-10-20')])).toBeNull();
    expect(buchungKonflikt({ status: 'Krank', krankmeldungId: 'neu' }, [vormittag('2026-10-20')])).toBeNull();
    expect(tageMitEchterDoppelung([vormittag('2026-10-20'), krank('2026-10-20')]).size).toBe(0);
  });

  it('bleibt gesperrt: „Krank“ ohne Meldung, zweimal „Krank“, „Krank“ neben Urlaub oder stundenweiser Freizeit', () => {
    expect(buchungKonflikt(neu, [krank('2026-10-20', undefined)].map((x) => ({ ...x, krankmeldungId: undefined })))).toMatch(/„Krank“ eingetragen/);
    expect(buchungKonflikt({ status: 'Krank', krankmeldungId: 'neu' }, [krank('2026-10-20')])).toMatch(/„Krank“ eingetragen/);
    expect(buchungKonflikt({ status: 'Krank', krankmeldungId: 'neu' }, [e({ status: 'Urlaub', startTime: undefined, endTime: undefined })])).not.toBeNull();
    expect(buchungKonflikt({ status: 'Krank', krankmeldungId: 'neu' }, [vormittag('2026-10-20'), e({ status: 'Zeitausgleich', startTime: '12:00', endTime: '14:00' })])).not.toBeNull();
  });

  it('die Rückfrage sagt, dass die Arbeit am ersten Tag bleibt; spätere gebuchte Tage bleiben wie bisher', () => {
    const { text } = zeitraumFrage('Krank', '2026-10-20', '2026-10-22', [1, 2, 3, 4, 5], [
      { date: '2026-10-20', status: 'Anwesend' }, { date: '2026-10-22', status: 'Anwesend' },
    ]);
    expect(text).toContain('davon 2 Arbeitstage als „Krank“');
    expect(text).toContain('22.10. ist schon gebucht und bleibt.');
    expect(text).toContain('Am 20.10. ist schon Arbeit gebucht — sie bleibt, „Krank“ zählt für den Rest des Tages.');
  });
});

/*
  DER ALTBESTAND AUF DIE MINUTE GLEICH. Bis Z-8 stand „Krank“ nie neben
  Arbeit, außer in alten Zeilen ohne Meldung. Die Zahlen des gewachsenen
  Bestands dürfen sich nicht ändern, ob die Krank-Tage eine Meldung tragen
  oder nicht; und eine alte Zeile ohne Meldung neben Arbeit zählt weiter ganz.
*/
describe('Bleibt gleich', () => {
  it('der gewachsene Bestand: Saldo und jeder Monat, mit und ohne Meldung an den Krank-Tagen', () => {
    vi.useRealTimers();
    const bestand = zeitkontoBestand(todayStr(), 2121, 'z8');
    let krankTage = 0;
    for (const p of bestand.personen) {
      const alt = bestand.buchungen.filter((x) => x.userId === p.uid);
      const mit = alt.map((x) => (x.status === 'Krank' ? { ...x, krankmeldungId: 'k' } : x));
      krankTage += mit.filter((x) => x.krankmeldungId).length;
      expect(calcOverallSaldo(p, mit, p.halbeTage, [])).toEqual(calcOverallSaldo(p, alt, p.halbeTage, []));
      for (const m of new Set(alt.map((x) => x.date.slice(0, 7)))) {
        const im = (liste: TimeEntry[]) => liste.filter((x) => x.date.startsWith(m));
        const rechne = (liste: TimeEntry[]) => calcMonthStats(p, im(liste), im(liste), +m.slice(0, 4), +m.slice(5) - 1, p.halbeTage);
        expect(rechne(mit)).toEqual(rechne(alt));
      }
    }
    expect(krankTage).toBeGreaterThan(50);
  });

  it('eine alte Zeile „Krank“ ohne Meldung neben Arbeit schreibt weiter das ganze Tagessoll gut', () => {
    const alt = woche().map((x) => ({ ...x, krankmeldungId: undefined }));
    expect(calcOverallSaldo(MAX, alt, true, []).saldoH).toBe(4);
    expect(monat(alt).saldoMin).toBe(240);
  });
});
