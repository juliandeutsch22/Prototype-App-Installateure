/**
 * DAS AUSTRITTSBLATT (Durchsicht 23.11.2026, E-B13): nur Tatsachen — und
 * jede davon auf den Austrittstag bezogen, nicht auf heute.
 */
import { describe, expect, it } from 'vitest';
import { austrittsblattInhalt } from '@/features/users/austrittsblatt';
import type { AustrittFolgen } from '@/lib/db/zeitkonto';
import { dienstAm } from '@/lib/dienstAm';
import type { AppUser, Company, ZeitkontoBuchung } from '@/types';

const AUSTRITT = '2026-07-03';
const person = (over: Partial<AppUser> = {}) => ({
  id: 'u1', uid: 'u1', companyId: 'c', name: 'Max Mustermann', role: 'Mitarbeiter', active: true, weeklyTargetHours: 38.5, personalnummer: '4711',
  yearlyVacationDays: 25, workDays: [1, 2, 3, 4, 5], eintritt: '2024-01-01', appStartDate: '2024-01-01', austritt: AUSTRITT, ...over,
}) as AppUser & { austritt: string };
const antrag = (von: string, bis: string, tage: number) => ({ von, bis, tage });
const buchung = (tag: string, minuten: number, art: ZeitkontoBuchung['art'] = 'ausbezahlt') => ({ id: tag, companyId: 'c', userId: 'u1', tag, minuten, art }) as ZeitkontoBuchung;
const NICHTS: AustrittFolgen = { buchungen: [], urlaub: [], krank: [], freistellungen: [], korrekturen: 0, einsaetze: { anzahl: 0, von: null, bis: null }, sitzung: null };

type Eingabe = Parameters<typeof austrittsblattInhalt>[0];
const blatt = (over: Partial<Eingabe> = {}) => austrittsblattInhalt({
  person: person(), company: { id: 'c', name: 'Firma' } as Company, heute: '2026-07-20',
  saldo: { saldoH: 12.5, hasConfig: true, daysWithoutEntry: 0 }, buchungen: [], anpassungen: [], regel: { jahresbeginn: '01-01' } as Eingabe['regel'], folgen: NICHTS,
  // 2025 zwanzig Tage; 2026 eine Woche, und zwei Wochen, von denen nur die erste vor dem Austritt liegt.
  antraege: [antrag('2025-08-04', '2025-08-29', 20), antrag('2026-03-02', '2026-03-06', 5), antrag('2026-06-29', '2026-07-10', 10)],
  ...over,
});
const teil = (b: ReturnType<typeof blatt>, titel: string) => b.find((a) => a.titel === titel)!;

describe('Urlaub auf dem Austrittsblatt', () => {
  it('zählt nur bis zum Austritt und nennt, was aus Vorjahren kam und offen ist', () => {
    const u = teil(blatt(), 'Urlaub');
    expect(u.zeilen).toEqual([
      ['Laufendes Urlaubsjahr', '01.01.2026 – 31.12.2026'],
      ['Voller Jahresanspruch', '25 Tage'],
      ['Arbeitstage je Woche', '5'],
      ['Genommen 01.01.2026 – 03.07.2026', '10 Tage, davon 10 Tage aus Vorjahren'],
      ['Offen aus 2025', '20 Tage'],
    ]);
  });

  it('rechnet keine Ersatzleistung und keinen anteiligen Anspruch — und sagt es', () => {
    const b = blatt();
    expect(teil(b, 'Urlaub').hinweis).toBe('Nicht gerechnet: der anteilige Anspruch des laufenden Urlaubsjahres und die Urlaubsersatzleistung (§ 10 UrlG).');
    expect(JSON.stringify(b)).not.toMatch(/€|EUR/);
  });

  it('ein Urlaub über Jahreswechsel und Austritt hinaus zählt in jedem Jahr bis zum letzten Tag', () => {
    // Im Jänner neun Tage (der 6. ist Feiertag), davon vier vor dem Austritt.
    const v = { ...antrag('2026-12-28', '2027-01-15', 13), gebucht: [{ von: '2026-12-28', tage: 4 }, { von: '2027-01-04', tage: 9 }] };
    const u = teil(blatt({ person: person({ austritt: '2027-01-08' }), antraege: [v], heute: '2027-02-01' }), 'Urlaub');
    expect(u.zeilen.find(([a]) => a.startsWith('Genommen'))![1]).toBe('4 Tage, davon 4 Tage aus Vorjahren');
  });

  it('mit mitgebrachtem Urlaub gilt der, gezählt ab dem Saldo-Start', () => {
    const u = teil(blatt({ person: person({ appStartDate: '2026-03-01', initialVacationDays: 7 }) }), 'Urlaub');
    expect(u.zeilen.slice(1)).toEqual([
      ['Offener Urlaub beim Saldo-Start 01.03.2026', '7 Tage'],
      ['Arbeitstage je Woche', '5'],
      ['Genommen 01.03.2026 – 03.07.2026', '10 Tage'],
      ['Offen aus Vorjahren', 'nichts'],
    ]);
  });

  it('beim Arbeitsjahr steht das Urlaubsjahr der Person da', () => {
    const u = teil(blatt({ person: person({ eintritt: '2024-05-01' }), regel: { jahresbeginn: '05-01' } as Eingabe['regel'], antraege: [] }), 'Urlaub');
    expect(u.zeilen[0][1]).toBe('01.05.2026 – 30.04.2027');
  });
});

describe('Zeitkonto auf dem Austrittsblatt', () => {
  it('nennt den Stand am Austrittstag und was danach ausbezahlt wurde', () => {
    const z = teil(blatt({ saldo: { saldoH: 2.5, hasConfig: true, daysWithoutEntry: 2 }, buchungen: [buchung('2026-07-15', -600), buchung('2026-05-31', -120)] }), 'Zeitkonto');
    expect(z.zeilen).toEqual([
      ['Stand am 03.07.2026', '12:30 Std'],
      ['Auszahlung am 15.07.2026', '-10:00 Std'],
      ['Verbleibt', '02:30 Std'],
      ['Darin schon abgezogen', 'zuletzt ausbezahlt 02:00 Std am 31.05.2026'],
      ['Ohne Buchung', '2 Tage, als Minusstunden gezählt'],
    ]);
  });

  it('vor dem Austritt gilt der Stand von heute, und das Blatt sagt es', () => {
    const b = blatt({ heute: '2026-06-15' });
    expect(teil(b, 'Zeitkonto')).toMatchObject({
      zeilen: [['Stand am 15.06.2026', '12:30 Std']], hinweis: 'Der Austritt liegt noch vor uns — bis zum 03.07.2026 ändert sich der Stand.',
    });
    expect(teil(b, 'Urlaub').zeilen[3][0]).toBe('Genommen und genehmigt 01.01.2026 – 03.07.2026');
  });

  it('ohne Saldo-Start steht keine Null da', () => {
    expect(teil(blatt({ saldo: { saldoH: 0, hasConfig: false, daysWithoutEntry: 0 } }), 'Zeitkonto').zeilen).toEqual([['Zeitkonto', 'nicht eingerichtet, der Saldo-Start fehlt']]);
  });
});

describe('Was nach dem Austritt noch offen ist', () => {
  it('steht mit Zeitraum da, Einsätze nicht — die betreffen die Lohnverrechnung nicht', () => {
    const f: AustrittFolgen = {
      ...NICHTS, korrekturen: 1, einsaetze: { anzahl: 3, von: '2026-07-06', bis: '2026-07-08' },
      buchungen: [{ status: 'Urlaub', anzahl: 5, von: '2026-07-06', bis: '2026-07-10' }],
      urlaub: [{ id: 'v', art: 'Urlaub', status: 'Beantragt', von: '2026-08-03', bis: '2026-08-07' }],
      krank: [{ id: 'k', von: '2026-07-01', bis: '2026-07-12' }],
    };
    expect(teil(blatt({ folgen: f }), 'Nach dem Austritt noch offen').zeilen).toEqual([
      ['Urlaub gebucht', '06.07.2026 – 10.07.2026, 5 Buchungen zählen nicht mehr'],
      ['Urlaub beantragt, nicht entschieden', '03.08.2026 – 07.08.2026'],
      ['Krankmeldung über den Austritt hinaus', '01.07.2026 – 12.07.2026'],
      ['Offene Korrekturanträge', '1'],
    ]);
    expect(teil(blatt(), 'Nach dem Austritt noch offen').zeilen).toEqual([['Nach dem 03.07.2026', 'nichts mehr gebucht oder beantragt']]);
  });
});

describe('Ein früheres Dienstverhältnis (Z-5)', () => {
  it('zählt nur, was zu ihm gehört', () => {
    const heute = person({
      eintritt: '2026-10-01', appStartDate: '2026-10-01', austritt: undefined, initialVacationDays: null,
      fruehereDienste: [{ eintritt: '2024-01-01', start: '2024-01-01', austritt: AUSTRITT, startSaldo: 0, startUrlaub: null, am: '2026-09-28T08:00:00Z' }],
    });
    const antraege = [antrag('2025-08-04', '2025-08-29', 20), antrag('2026-03-02', '2026-03-06', 5), antrag('2026-10-12', '2026-10-16', 5)];
    const b = blatt({ person: { ...dienstAm(heute, AUSTRITT), austritt: AUSTRITT }, antraege, folgen: undefined, heute: '2026-11-01' });
    expect(b.map((a) => a.titel)).toEqual(['Dienstverhältnis', 'Zeitkonto', 'Urlaub']);
    expect(teil(b, 'Dienstverhältnis').zeilen).toEqual([
      ['Name', 'Max Mustermann'], ['Personalnummer', '4711'], ['Eintritt', '01.01.2024'], ['Letzter Arbeitstag', '03.07.2026'], ['Wochenstunden', '38:30 Std'],
    ]);
    expect(teil(b, 'Urlaub').zeilen.slice(3)).toEqual([['Genommen 01.01.2026 – 03.07.2026', '5 Tage, davon 5 Tage aus Vorjahren'], ['Offen aus 2025', '25 Tage']]);
  });
});
