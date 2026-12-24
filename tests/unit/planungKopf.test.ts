import { describe, it, expect } from 'vitest';
import { kalenderwoche, kwSchluessel, monatOrt, monatsTage, monatsTitel, montagAusKw, tagOrt, wochenOrt, wochenTitel } from '@/features/assignments/planungKopf';

/*
  Der Kopf der Planung (Linie „Lot“, E2): groß „Diese Woche“ usw., klein
  die Kalenderwoche. Im Betrieb wird in Kalenderwochen gesprochen — eine
  falsche KW schickt den Monteur in die falsche Woche.
*/
describe('Kalenderwoche nach ISO 8601', () => {
  it('rechnet die Wochen des Jahres richtig', () => {
    expect(kalenderwoche('2026-10-12')).toBe(42);
    expect(kalenderwoche('2026-10-18')).toBe(42); // Sonntag gehört ans Ende der Woche
    expect(kalenderwoche('2026-09-02')).toBe(36);
  });

  it('am Jahreswechsel zählt der Donnerstag (Gegenprobe zur einfachen Zählung ab 1. Jänner)', () => {
    // Do, 01.01.2026 → KW 1, und der Montag davor (29.12.2025) gehört schon dazu.
    expect(kalenderwoche('2025-12-29')).toBe(1);
    // 2027 beginnt am Freitag: der 01.01.2027 liegt noch in KW 53 von 2026.
    expect(kalenderwoche('2027-01-01')).toBe(53);
    expect(kalenderwoche('2027-01-04')).toBe(1);
  });
});

describe('Wochentitel', () => {
  const HEUTE = '2026-09-02'; // Mittwoch, KW 36

  it('nennt die nahen Wochen beim Namen, mit KW und Zeitraum darunter', () => {
    expect(wochenTitel('2026-08-31', HEUTE)).toEqual({ titel: 'Diese Woche', klein: 'KW 36 · 31.08. – 06.09.' });
    expect(wochenTitel('2026-09-07', HEUTE).titel).toBe('Nächste Woche');
    expect(wochenTitel('2026-08-24', HEUTE).titel).toBe('Letzte Woche');
  });

  it('sonst den Zeitraum — ohne Jahr im laufenden Jahr', () => {
    expect(wochenTitel('2026-10-12', HEUTE)).toEqual({ titel: '12. Oktober – 18. Oktober', klein: 'KW 42' });
  });

  it('mit Jahr, wenn die Woche nicht im laufenden Jahr liegt', () => {
    expect(wochenTitel('2027-03-01', HEUTE).titel).toBe('1. März – 7. März 2027');
    expect(wochenTitel('2026-12-28', HEUTE).titel).toBe('28. Dezember 2026 – 3. Jänner 2027');
  });
});

describe('Monat', () => {
  it('nennt den Monat, klein das Jahr', () => {
    expect(monatsTitel(2026, 9)).toEqual({ titel: 'Oktober', klein: '2026' });
    expect(monatsTitel(2027, 0).titel).toBe('Jänner');
  });

  it('kennt die Länge des Monats, auch im Schaltjahr', () => {
    expect(monatsTage(2026, 1)).toHaveLength(28);
    expect(monatsTage(2028, 1)).toHaveLength(29);
    expect(monatsTage(2026, 9)[0]).toBe('2026-10-01');
    expect(monatsTage(2026, 9)[30]).toBe('2026-10-31');
  });
});

/*
  DIE WOCHE IN DER ADRESSE (Runde 4): `?woche=2026-W41` aus „Zur Woche“ im
  Monat. Das Jahr ist das der Kalenderwoche — um den Jahreswechsel sonst die
  falsche Woche.
*/
describe('Woche als Adresse', () => {
  it('schreibt und liest „JJJJ-Www“', () => {
    expect(kwSchluessel('2026-10-07')).toBe('2026-W41');
    expect(montagAusKw('2026-W41')).toBe('2026-10-05');
    expect(kwSchluessel('2026-01-01')).toBe('2026-W01');
  });

  it('um den Jahreswechsel gilt das Jahr der Kalenderwoche', () => {
    expect(kwSchluessel('2024-12-31')).toBe('2025-W01');
    expect(montagAusKw('2025-W01')).toBe('2024-12-30');
    expect(kwSchluessel('2027-01-01')).toBe('2026-W53');
    expect(montagAusKw('2026-W53')).toBe('2026-12-28');
  });

  it('Gegenprobe: was keine Woche ist, ergibt nichts', () => {
    expect(montagAusKw(null)).toBeNull();
    expect(montagAusKw('2026-41')).toBeNull();
    expect(montagAusKw('2026-W00')).toBeNull();
    expect(montagAusKw('2025-W53')).toBeNull();
  });
});

/*
  DAS FELD „WOCHE“ IM SCHRIFTFELD (Planlinie, B1): die KW, darunter der
  Zeitraum mit dem Jahr des letzten Tages — auch über den Jahreswechsel.
*/
describe('Feld „Woche“ im Schriftfeld', () => {
  it('nennt KW und Zeitraum mit Jahr', async () => {
    const { wochenFeld } = await import('@/features/assignments/planungKopf');
    expect(wochenFeld('2026-10-26')).toEqual({ kw: 'KW 44', spanne: '26.10. bis 01.11.2026' });
  });

  it('über den Jahreswechsel: das Jahr des Sonntags, die KW des Donnerstags', async () => {
    const { wochenFeld } = await import('@/features/assignments/planungKopf');
    expect(wochenFeld('2026-12-28')).toEqual({ kw: 'KW 53', spanne: '28.12. bis 03.01.2027' });
    expect(wochenFeld('2025-12-29')).toEqual({ kw: 'KW 1', spanne: '29.12. bis 04.01.2026' });
  });
});

/* V11: die Kalenderwoche steht als Ortszeile über dem Titel. */
describe('Ortszeile der Planung', () => {
  it('Woche: KW und Zeitraum, der Monat nur zweimal, wenn er wechselt', () => {
    expect(wochenOrt('2026-12-21')).toEqual(['KW 52', '21. bis 27. Dezember']);
    expect(wochenOrt('2026-08-31')).toEqual(['KW 36', '31. August bis 6. September']);
  });

  it('am Jahreswechsel die Woche nach ISO', () => {
    expect(wochenOrt('2026-12-28')).toEqual(['KW 53', '28. Dezember bis 3. Jänner']);
    expect(tagOrt('2027-01-01')).toEqual(['Freitag, 1. Jänner', 'KW 53']);
  });

  it('Tag und Monat', () => {
    expect(tagOrt('2026-12-24')).toEqual(['Donnerstag, 24. Dezember', 'KW 52']);
    expect(monatOrt(monatsTage(2026, 11))).toEqual(['KW 49 bis 53']);
  });
});
