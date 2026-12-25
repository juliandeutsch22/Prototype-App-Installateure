import { describe, it, expect } from 'vitest';
import {
  ANLAESSE,
  anlaesseDesBetriebs,
  arbeitsjahr,
  istTeilung,
  kalendertage,
  laengerAlsEinMonat,
  pflegeStand,
  tageUeberKontingent,
  warnungen,
  type FreistellungFuerRegeln,
} from '@shared/freistellung';
import { kuerzungsVorschlag } from '@shared/urlaubAliquot';
import { bilanzAusEintraegen, monatVon } from '@shared/monatsbilanz';
import {
  empfaengerFreistellung,
  textFreistellungAntrag,
  abwesenheitAusZeile,
  textFreistellungEntscheidung,
  type Belegschaftsmitglied,
} from '@shared/notifyLogic';
import { entschiedenWort, freistellungWas } from '@/features/vacations/freistellungText';
import { buchungKonflikt } from '@/lib/tagesbuchungen';
import { calcOverallSaldo, saldoAusBilanzen, localDateStr } from '@/lib/time';
import { calcMonthStats } from '@/lib/monatsauswertung';
import type { AppUser, TimeEntry } from '@/types';

/**
 * Sonderurlaub (Plan 10.3) — die Regeln, die App und Datenbank teilen, und
 * was der Sonderurlaub im Zeitkonto bewirkt.
 */

const anlaesse = anlaesseDesBetriebs(null);
const tageVon = (f: FreistellungFuerRegeln) => kalendertage(f.von, f.bis);
const f = (rest: Partial<FreistellungFuerRegeln>): FreistellungFuerRegeln => ({
  id: 'x', userId: 'u', art: 'dienstverhinderung', von: '2026-11-02', bis: '2026-11-02', status: 'Beantragt', ...rest,
});

// Runde 3, G17 — wie viele Tage beim Bestätigen eine Wahl brauchen.
describe('Tage über dem Kontingent', () => {
  const fall = { anlass: 'tod_eltern', ereignisDatum: '2026-11-01' };

  it('zählt diesen Antrag und die bestätigten desselben Falls', () => {
    expect(tageUeberKontingent(f({ ...fall, von: '2026-11-02', bis: '2026-11-04' }), [], anlaesse, tageVon)).toBe(1);
    const bestaetigt = f({ id: 'a', ...fall, status: 'Bestätigt', von: '2026-11-02', bis: '2026-11-02' });
    expect(tageUeberKontingent(f({ id: 'b', ...fall, von: '2026-11-03', bis: '2026-11-04' }), [bestaetigt], anlaesse, tageVon)).toBe(1);
  });

  it('höchstens die Tage dieses Antrags', () => {
    const bestaetigt = f({ id: 'a', ...fall, status: 'Bestätigt', von: '2026-11-02', bis: '2026-11-05' });
    expect(tageUeberKontingent(f({ id: 'b', ...fall, von: '2026-11-06', bis: '2026-11-06' }), [bestaetigt], anlaesse, tageVon)).toBe(1);
  });

  it('Gegenprobe: im Kontingent, ein offener zweiter Antrag, ein anderer Fall, die notwendige Zeit — 0', () => {
    expect(tageUeberKontingent(f({ ...fall, von: '2026-11-02', bis: '2026-11-03' }), [], anlaesse, tageVon)).toBe(0);
    const offen = f({ id: 'a', ...fall, status: 'Beantragt', von: '2026-11-02', bis: '2026-11-02' });
    expect(tageUeberKontingent(f({ id: 'b', ...fall, von: '2026-11-03', bis: '2026-11-04' }), [offen], anlaesse, tageVon)).toBe(0);
    const andererFall = f({ id: 'a', anlass: 'tod_eltern', ereignisDatum: '2026-05-01', status: 'Bestätigt', von: '2026-05-04', bis: '2026-05-05' });
    expect(tageUeberKontingent(f({ id: 'b', ...fall, von: '2026-11-03', bis: '2026-11-04' }), [andererFall], anlaesse, tageVon)).toBe(0);
    expect(tageUeberKontingent(f({ anlass: 'vorladung', ereignisDatum: '2026-11-02', von: '2026-11-02', bis: '2026-11-06' }), [], anlaesse, tageVon)).toBe(0);
    expect(tageUeberKontingent(f({ art: 'pflegefreistellung', von: '2026-11-02', bis: '2026-11-09' }), [], anlaesse, tageVon)).toBe(0);
  });

  it('nimmt die Tage, die der Betrieb eingestellt hat', () => {
    const mehr = anlaesseDesBetriebs({ tod_eltern: 3 });
    expect(tageUeberKontingent(f({ ...fall, von: '2026-11-02', bis: '2026-11-04' }), [], mehr, tageVon)).toBe(0);
  });
});

describe('Warnungen für die Bestätigenden', () => {
  it('mehr Tage als vorgesehen — über alle Anträge desselben Falls', () => {
    const erster = f({ id: 'a', anlass: 'tod_eltern', ereignisDatum: '2026-11-01', von: '2026-11-02', bis: '2026-11-02' });
    const zweiter = f({ id: 'b', anlass: 'tod_eltern', ereignisDatum: '2026-11-01', von: '2026-11-03', bis: '2026-11-04' });
    expect(warnungen(zweiter, [erster], anlaesse, tageVon).join(' ')).toMatch(/zusammen 3 Arbeitstage, vorgesehen sind 2/);
    // Gegenprobe: im Rahmen keine Warnung.
    expect(warnungen(f({ anlass: 'tod_eltern', ereignisDatum: '2026-11-01', von: '2026-11-02', bis: '2026-11-03' }), [], anlaesse, tageVon)).toEqual([]);
  });

  it('zweiter Wohnungswechsel im selben Kalenderjahr', () => {
    const maerz = f({ id: 'a', anlass: 'wohnungswechsel', ereignisDatum: '2026-03-02', von: '2026-03-02', bis: '2026-03-03' });
    const august = f({ id: 'b', anlass: 'wohnungswechsel', ereignisDatum: '2026-08-03', von: '2026-08-03', bis: '2026-08-03' });
    expect(warnungen(august, [maerz], anlaesse, tageVon).join(' ')).toMatch(/Zweiter Wohnungswechsel/);
    const naechstesJahr = f({ id: 'c', anlass: 'wohnungswechsel', ereignisDatum: '2027-01-11', von: '2027-01-11', bis: '2027-01-11' });
    expect(warnungen(naechstesJahr, [maerz], anlaesse, tageVon)).toEqual([]);
  });

  it('Beginn mehr als 14 Tage nach dem Ereignis — außer der späte Begräbnistag beim Todesfall', () => {
    const spaet = f({ anlass: 'geburt', ereignisDatum: '2026-11-01', von: '2026-11-20', bis: '2026-11-20' });
    expect(warnungen(spaet, [], anlaesse, tageVon).join(' ')).toMatch(/mehr als 14 Tage nach dem Ereignis/);
    const tod = f({ id: 'a', anlass: 'tod_partner', ereignisDatum: '2026-11-01', von: '2026-11-02', bis: '2026-11-03' });
    const beisetzung = f({ id: 'b', anlass: 'tod_partner', ereignisDatum: '2026-11-01', von: '2026-11-25', bis: '2026-11-25' });
    expect(warnungen(beisetzung, [tod], anlaesse, tageVon)).toEqual([]);
    // Gegenprobe: ohne den ersten Teil ist auch beim Todesfall ein später Beginn eine Warnung.
    expect(warnungen(beisetzung, [], anlaesse, tageVon).join(' ')).toMatch(/mehr als 14 Tage/);
  });

  it('geteilt außer beim Todesfall: Hinweis auf die Freigabe der Spitze', () => {
    const a = f({ id: 'a', anlass: 'hochzeit', ereignisDatum: '2026-11-13', von: '2026-11-12', bis: '2026-11-12' });
    const b = f({ id: 'b', anlass: 'hochzeit', ereignisDatum: '2026-11-13', von: '2026-11-16', bis: '2026-11-16' });
    expect(istTeilung(b, [a])).toBe(true);
    expect(warnungen(b, [a], anlaesse, tageVon).join(' ')).toMatch(/Geteilt/);
    // Ein abgelehnter Antrag zählt nicht.
    expect(istTeilung(b, [{ ...a, status: 'Abgelehnt' }])).toBe(false);
  });

  it('die Tage des Betriebs gelten statt der Vorbelegung', () => {
    const eigen = anlaesseDesBetriebs({ wohnungswechsel: 3 });
    expect(eigen.find((a) => a.schluessel === 'wohnungswechsel')?.tage).toBe(3);
    expect(eigen.find((a) => a.schluessel === 'vorladung')?.tage).toBeNull();
  });
});

describe('Pflegefreistellung', () => {
  it('das Arbeitsjahr beginnt am Jahrestag des Eintritts', () => {
    expect(arbeitsjahr('2020-01-15', '2027-01-14')).toEqual({ von: '2026-01-15', bis: '2027-01-14' });
    expect(arbeitsjahr('2020-01-15', '2027-01-15')).toEqual({ von: '2027-01-15', bis: '2028-01-14' });
    expect(arbeitsjahr(null, '2027-03-01')).toEqual({ von: '2027-01-01', bis: '2027-12-31' });
  });

  it('die zweite Woche erst, wenn die erste verbraucht ist — gezählt wird Bestätigtes', () => {
    const woche = f({ art: 'pflegefreistellung', status: 'Bestätigt', von: '2027-03-08', bis: '2027-03-12', minuten: 2400 });
    expect(pflegeStand([woche], 40, '2020-01-15', '2027-04-01')).toMatchObject({ ersteWocheRestMin: 0, zusatzwocheMoeglich: true });
    expect(pflegeStand([{ ...woche, status: 'Beantragt' }], 40, '2020-01-15', '2027-04-01')).toMatchObject({ ersteWocheRestMin: 2400, zusatzwocheMoeglich: false });
    // Im nächsten Arbeitsjahr beginnt es neu.
    expect(pflegeStand([woche], 40, '2020-01-15', '2028-02-01').zusatzwocheMoeglich).toBe(false);
  });
});

describe('Kürzung des Urlaubsanspruchs', () => {
  it('25 Tage, März bis Mai unbezahlt: rund 6,3 Tage', () => {
    expect(kuerzungsVorschlag(25, '2027-03-01', '2027-05-31')).toEqual([
      { urlaubsjahr: 2027, kalendertage: 92, jahresTage: 365, tage: 6.3 },
    ]);
  });

  it('über den Jahreswechsel des Urlaubsjahres je Jahr eine Zeile', () => {
    const teile = kuerzungsVorschlag(25, '2026-12-01', '2027-01-31');
    expect(teile.map((t) => [t.urlaubsjahr, t.kalendertage])).toEqual([[2026, 31], [2027, 31]]);
    // Urlaubsjahr ab 1. Juli: Dezember und Jänner liegen im selben.
    expect(kuerzungsVorschlag(25, '2026-12-01', '2027-01-31', '07-01').map((t) => t.urlaubsjahr)).toEqual([2026]);
  });

  it('mehr als ein Monat (Sozialversicherung)', () => {
    expect(laengerAlsEinMonat('2027-03-01', '2027-03-31')).toBe(false);
    expect(laengerAlsEinMonat('2027-03-01', '2027-04-01')).toBe(true);
  });
});

describe('Im Zeitkonto', () => {
  const anna: AppUser = {
    id: 'u', uid: 'u', companyId: 'c', name: 'Anna', email: 'a@b.at', role: 'Mitarbeiter',
    weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5], appStartDate: '2026-06-01', initialOvertime: 0,
  } as AppUser;
  const e = (date: string, status: TimeEntry['status'], von?: string, bis?: string): TimeEntry & { id: string } => ({
    id: `${date}-${status}-${von ?? ''}`, companyId: 'c', userId: 'u', userName: 'Anna', date, status,
    startTime: von, endTime: bis, breakDuration: status === 'Anwesend' ? 0 : undefined,
  } as TimeEntry & { id: string });

  /** Jeder Werktag im Juni 2026 gebucht: 8 Stunden Arbeit, ausser den genannten. */
  function juni(sonder: Record<string, Array<TimeEntry & { id: string }>>) {
    const raus: Array<TimeEntry & { id: string }> = [];
    for (let t = 1; t <= 30; t += 1) {
      const d = new Date(2026, 5, t);
      if (d.getDay() === 0 || d.getDay() === 6) continue;
      const iso = localDateStr(d);
      raus.push(...(sonder[iso] ?? [e(iso, 'Anwesend', '07:00', '15:00')]));
    }
    return raus;
  }

  it('ein ganzer Sonderurlaubstag, ein ganzer Pflegetag und ein unbezahlter Tag erfüllen das Soll wie ein Urlaubstag', () => {
    const mitUrlaub = calcOverallSaldo(anna, juni({ '2026-06-10': [e('2026-06-10', 'Urlaub')] }), true, []).saldoH;
    for (const status of ['Dienstverhinderung', 'Pflegefreistellung', 'Unbezahlt'] as const) {
      expect(calcOverallSaldo(anna, juni({ '2026-06-10': [e('2026-06-10', status)] }), true, []).saldoH).toBe(mitUrlaub);
    }
  });

  it('stundenweise: die Minuten zählen als Soll, nicht als Arbeit', () => {
    // 4 Stunden gearbeitet, 4 Stunden Pflege: ausgeglichen wie ein voller Tag.
    const voll = calcOverallSaldo(anna, juni({}), true, []).saldoH;
    const geteilt = calcOverallSaldo(anna, juni({
      '2026-06-10': [e('2026-06-10', 'Anwesend', '07:00', '11:00'), e('2026-06-10', 'Pflegefreistellung', '12:00', '16:00')],
    }), true, []).saldoH;
    expect(geteilt).toBe(voll);
    // Gegenprobe: ohne die Pflege fehlen genau die 4 Stunden.
    const ohne = calcOverallSaldo(anna, juni({ '2026-06-10': [e('2026-06-10', 'Anwesend', '07:00', '11:00')] }), true, []).saldoH;
    expect(ohne).toBe(voll - 4);
  });

  it('Monatsbilanz und Einzelbuchungen kommen auf denselben Saldo', () => {
    // Der unbezahlte Tag am 5.6., nicht am 4.6.: Fronleichnam hat kein Soll, also auch keine Gutschrift (Z12).
    const eintraege = juni({
      '2026-06-03': [e('2026-06-03', 'Dienstverhinderung')],
      '2026-06-05': [e('2026-06-05', 'Unbezahlt')],
      '2026-06-10': [e('2026-06-10', 'Anwesend', '07:00', '11:00'), e('2026-06-10', 'Pflegefreistellung', '12:00', '16:00')],
      '2026-06-17': [e('2026-06-17', 'Anwesend', '07:00', '13:00'), e('2026-06-17', 'Dienstverhinderung', '13:30', '15:30')],
    });
    const bilanz = bilanzAusEintraegen('2026-06', eintraege.map((x) => ({ ...x })));
    expect(bilanz.freistellungTage).toBe(2);
    expect(bilanz.freigestelltMin).toBe(360);
    const direkt = calcOverallSaldo(anna, eintraege, true, []);
    const verdichtet = saldoAusBilanzen(anna, [bilanz], [], true);
    expect(monatVon('2026-06-30')).toBe('2026-06');
    expect(verdichtet.saldoH).toBeCloseTo(direkt.saldoH, 2);
  });

  it('die Monatsauswertung nennt Tage je Art und die freigestellten Stunden', () => {
    const eintraege = juni({
      '2026-06-03': [e('2026-06-03', 'Dienstverhinderung')],
      '2026-06-04': [e('2026-06-04', 'Unbezahlt')],
      '2026-06-05': [e('2026-06-05', 'Pflegefreistellung')],
      '2026-06-10': [e('2026-06-10', 'Anwesend', '07:00', '11:00'), e('2026-06-10', 'Pflegefreistellung', '12:00', '16:00')],
    });
    const s = calcMonthStats(anna, eintraege, eintraege, 2026, 5, true);
    expect(s).toMatchObject({ sonderurlaubDays: 1, pflegeDays: 1, unbezahltDays: 1, freigestelltMin: 240 });
    // Ein vergangener Monat, voll gebucht: der Saldo ist ausgeglichen.
    expect(s.saldoMin).toBe(0);
  });

  it('der angerechnete Arztbesuch zählt wie Sonderurlaub und steht in Lohn-CSV und Monatsblatt eigens (E35)', async () => {
    const { buildMonthCsv, buildUserCsv } = await import('@/features/accounting/export');
    const arzt = { ...e('2026-06-17', 'Dienstverhinderung', '13:00', '14:30'), comment: 'Arztbesuch' };
    const eintraege = juni({
      '2026-06-10': [e('2026-06-10', 'Anwesend', '07:00', '11:00'), e('2026-06-10', 'Dienstverhinderung', '11:00', '15:00')],
      '2026-06-17': [e('2026-06-17', 'Anwesend', '07:00', '13:00'), arzt, e('2026-06-17', 'Anwesend', '14:30', '15:00')],
    });
    const s = calcMonthStats(anna, eintraege, eintraege, 2026, 5, true);
    // 4 h Sonderurlaub und 1:30 Arztbesuch; der Arztbesuch steckt in den freigestellten Stunden.
    expect(s).toMatchObject({ freigestelltMin: 330, arztbesuchMin: 90, sonderurlaubDays: 0 });
    // Der Saldo ist derselbe wie mit zwei voll gearbeiteten Tagen.
    const voll = juni({});
    expect(s.saldoMin).toBe(calcMonthStats(anna, voll, voll, 2026, 5, true).saldoMin);
    const zeilen = buildMonthCsv([{ user: anna, monthEntries: eintraege, stats: s }], 2026, 5, true).split('\n');
    const ab = zeilen.indexOf('Mitarbeiter-Zusammenfassung');
    expect(zeilen[ab + 1].endsWith(';Freigestellt stundenweise(Std);Unbezahlt-Tage;davon Arztbesuch(Std);davon verplant(Tage)')).toBe(true);
    expect(zeilen[ab + 2].endsWith(';5,50;0;1,50;0')).toBe(true);
    const einzeln = buildUserCsv(anna, eintraege, s, 2026, 5, true);
    expect(einzeln).toContain('Stundenweise freigestellt;5,50 h');
    expect(einzeln).toContain('davon Arztbesuch;1,50 h');
    // Gegenprobe: ohne den Vermerk ist es übriger Sonderurlaub — keine Arztbesuchsstunden.
    const ohneVermerk = eintraege.map((x) => (x === arzt ? { ...x, comment: undefined } : x));
    const s2 = calcMonthStats(anna, ohneVermerk, ohneVermerk, 2026, 5, true);
    expect(s2).toMatchObject({ freigestelltMin: 330, arztbesuchMin: 0 });
    expect(buildUserCsv(anna, ohneVermerk, s2, 2026, 5, true)).not.toContain('Arztbesuch');
  });
});

describe('Push-Meldungen', () => {
  const leute: Belegschaftsmitglied[] = [
    { uid: 'm', role: 'Mitarbeiter', active: true, buero: false },
    { uid: 'b', role: 'Buchhaltung', active: true, buero: true },
    { uid: 'g', role: 'Geschäftsführung', active: true, buero: true },
    { uid: 'a', role: 'Administrator', active: false, buero: true },
  ];

  it('neuer Sonderurlaub ans Büro, unbezahlter nur an die Spitze — nie an die Person selbst', () => {
    expect(empfaengerFreistellung(leute, { userId: 'm', art: 'dienstverhinderung' })).toEqual(['b', 'g']);
    expect(empfaengerFreistellung(leute, { userId: 'm', art: 'unbezahlt' })).toEqual(['g']);
    expect(empfaengerFreistellung(leute, { userId: 'b', art: 'pflegefreistellung' })).toEqual(['g']);
  });

  it('der Anlass steht nie in der Meldung', () => {
    const antrag = textFreistellungAntrag({ userName: 'Max', von: '2026-11-11', bis: '2026-11-13', art: 'dienstverhinderung' }, 'f1');
    expect(antrag.title).toBe('Neuer Antrag auf Sonderurlaub');
    expect(antrag.body).toBe('Max: 11.11.–13.11.');
    const entscheidung = textFreistellungEntscheidung({ von: '2026-11-11', bis: '2026-11-11', art: 'pflegefreistellung', status: 'Bestätigt' }, 'f1');
    expect(entscheidung.title).toBe('Pflegefreistellung bestätigt');
  });
});

describe('Buchen neben stundenweiser Freistellung', () => {
  it('Arbeit daneben ja, darüber nein — wie beim Zeitausgleich', () => {
    const pflege = { status: 'Pflegefreistellung' as const, startTime: '12:00', endTime: '16:00' };
    expect(buchungKonflikt({ status: 'Anwesend', startTime: '07:00', endTime: '11:30', projectNumber: 'B1' }, [pflege])).toBeNull();
    expect(buchungKonflikt({ status: 'Anwesend', startTime: '11:00', endTime: '13:00', projectNumber: 'B1' }, [pflege]))
      .toMatch(/überschneiden sich mit der Freistellung/);
  });

  it('ein ganzer Sonderurlaubstag lässt keine Arbeit daneben', () => {
    expect(buchungKonflikt({ status: 'Anwesend', startTime: '07:00', endTime: '11:00' }, [{ status: 'Dienstverhinderung' }]))
      .toMatch(/gilt für den ganzen Tag/);
  });
});

/*
  Z-9 (Durchsicht 23.11.2026): eigene Anlässe je Betrieb und Einträge des
  Büros. GEGENPROBE: vor Z-9 kannte `anlaesseDesBetriebs` nur die neun festen.
*/
describe('Eigene Anlässe und Einträge des Büros (Z-9)', () => {
  const einstellung = {
    geburt: 3, eigen_ab12: { name: 'Hochzeit eines Kindes', tage: 1 }, eigen_cd34: { name: 'Blutspende' }, 'eigen_!': { name: 'Unsinn' },
  };

  it('stehen nach den festen, mit ihren Tagen oder der notwendigen Zeit', () => {
    const alle = anlaesseDesBetriebs(einstellung);
    expect(alle.slice(0, ANLAESSE.length).map((a) => a.schluessel)).toEqual(ANLAESSE.map((a) => a.schluessel));
    expect(alle.slice(ANLAESSE.length)).toEqual([
      { schluessel: 'eigen_cd34', name: 'Blutspende', tage: null, regel: 'notwendigeZeit' },
      { schluessel: 'eigen_ab12', name: 'Hochzeit eines Kindes', tage: 1, regel: 'proFall' },
    ]);
  });

  it('gleich geblieben: ohne eigene Anlässe steht genau die bisherige Liste da — auch keine bezahlte Freistellung', () => {
    expect(anlaesseDesBetriebs(null)).toEqual([...ANLAESSE]);
    expect(anlaesseDesBetriebs({ geburt: 3 })).toHaveLength(ANLAESSE.length);
  });

  it('der Name am Antrag gilt, auch wenn der Betrieb den Anlass entfernt hat', () => {
    const f = { art: 'dienstverhinderung' as const, anlass: 'eigen_ab12' };
    expect(freistellungWas({ ...f, anlassName: 'Hochzeit eines Kindes' }, null)).toBe('Sonderurlaub — Hochzeit eines Kindes');
    expect(freistellungWas(f, null)).toBe('Sonderurlaub');
    expect(freistellungWas({ ...f, anlass: 'bezahlte_freistellung' }, null)).toBe('Sonderurlaub — Bezahlte Freistellung');
  });

  it('die Person liest „eingetragen“, nicht „bestätigt“ — beantragt hat sie nichts', () => {
    const zeile = { von: '2026-03-02', bis: '2026-03-03', art: 'dienstverhinderung', status: 'Bestätigt' };
    expect(textFreistellungEntscheidung(abwesenheitAusZeile({ ...zeile, vom_buero: true })!, 'f1').title).toBe('Sonderurlaub eingetragen');
    expect(textFreistellungEntscheidung(abwesenheitAusZeile({ ...zeile, vom_buero: false })!, 'f1').title).toBe('Sonderurlaub bestätigt');
    expect(textFreistellungEntscheidung(abwesenheitAusZeile(zeile)!, 'f1').title).toBe('Sonderurlaub bestätigt');
    expect([entschiedenWort({ status: 'Bestätigt', vomBuero: true }), entschiedenWort({ status: 'Bestätigt' }), entschiedenWort({ status: 'Storniert', vomBuero: true })])
      .toEqual(['Eingetragen', 'Bestätigt', 'Storniert']);
  });
});
