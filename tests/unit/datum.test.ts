/**
 * Ein Datumsformat für die ganze App (Prüflauf 24.09.2026, D1).
 */
import { describe, it, expect } from 'vitest';
import { datumAT, datumAusMs, datumKurz, tagKurz, tagLang, tagVorlesen } from '@/lib/datum';
import { dayHeading } from '@/lib/timestamps';

describe('datumAT', () => {
  it('schreibt ein ISO-Datum als TT.MM.JJJJ, mit führender Null', () => {
    expect(datumAT('2026-09-24')).toBe('24.09.2026');
    expect(datumAT('2027-01-05')).toBe('05.01.2027');
  });

  it('nimmt den Kalendertag aus einem Zeitstempel, ohne ihn zu verschieben', () => {
    expect(datumAT('2026-09-24T23:30:00+00:00')).toBe('24.09.2026');
  });

  it('zeigt nichts für nichts, und Fremdes unverändert', () => {
    expect(datumAT('')).toBe('');
    expect(datumAT(null)).toBe('');
    expect(datumAT(undefined)).toBe('');
    expect(datumAT('demnächst')).toBe('demnächst');
  });
});

describe('datumAusMs', () => {
  it('füllt Tag und Monat auf', () => {
    expect(datumAusMs(new Date(2027, 8, 4, 12).getTime())).toBe('04.09.2027');
    expect(datumAusMs(null)).toBe('');
  });
});

/*
  EIN TAG IN ZWEI LÄNGEN (Durchsicht 23.11.2026, D1-B6). Gegenprobe: mit der
  früheren `dayHeading` („Mo., 31.08.2026“) ist der letzte Fall rot; mit dem
  Jahr des Geräts statt dem in Wien der Fall zu Silvester.
*/
describe('Kalendertag kurz und lang', () => {
  const NOVEMBER = Date.parse('2026-11-23T10:00:00Z');

  it('kurz in Zeilen, lang in Titeln — Wochentag ohne Punkt, das laufende Jahr entfällt', () => {
    expect(datumKurz('2026-11-23', NOVEMBER)).toBe('23.11.');
    expect(tagKurz('2026-11-23', NOVEMBER)).toBe('Mo 23.11.');
    expect(tagLang('2026-11-23', NOVEMBER)).toBe('Montag, 23.11.');
    const woche = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];
    expect(woche.map((t) => tagKurz(t, NOVEMBER).slice(0, 3))).toEqual(['Mo ', 'Di ', 'Mi ', 'Do ', 'Fr ', 'Sa ', 'So ']);
  });

  it('ein anderes Jahr steht da — in der Zeitliste wie am Einsatz im Jänner', () => {
    expect(datumKurz('2025-11-23', NOVEMBER)).toBe('23.11.2025');
    expect(tagKurz('2025-12-31', NOVEMBER)).toBe('Mi 31.12.2025');
    expect(tagLang('2027-01-04', NOVEMBER)).toBe('Montag, 04.01.2027');
  });

  it('um den Jahreswechsel zählt das Jahr in Wien', () => {
    // 23:30 Uhr UTC am 31.12. ist in Wien schon 00:30 Uhr am 1. Jänner.
    const vorher = Date.parse('2026-12-31T22:30:00Z');
    const nachher = Date.parse('2026-12-31T23:30:00Z');
    expect(tagKurz('2026-12-30', vorher)).toBe('Mi 30.12.');
    expect(tagKurz('2027-01-04', vorher)).toBe('Mo 04.01.2027');
    expect(tagKurz('2026-12-30', nachher)).toBe('Mi 30.12.2026');
    expect(tagKurz('2027-01-04', nachher)).toBe('Mo 04.01.');
  });

  it('vorgelesen wird immer der ganze Tag', () => {
    expect(tagVorlesen('2026-11-23')).toBe('Montag, 23.11.2026');
    expect(tagVorlesen('2025-01-05')).toBe('Sonntag, 05.01.2025');
  });

  it('der Tag eines Zeitstempels verschiebt sich nicht; nichts bleibt nichts, Fremdes bleibt stehen', () => {
    expect(tagKurz('2026-11-23T23:30:00+00:00', NOVEMBER)).toBe('Mo 23.11.');
    for (const f of [datumKurz, tagKurz, tagLang, tagVorlesen]) {
      expect(f('')).toBe('');
      expect(f(null)).toBe('');
      expect(f('demnächst')).toBe('demnächst');
    }
  });

  it('bleibt gleich: `datumAT` nennt immer das Jahr — Belege, Exporte und Eingabefelder hängen daran', () => {
    expect(datumAT('2026-11-23')).toBe('23.11.2026');
  });

  it('die Überschrift einer Tagesgruppe nimmt dieselbe Form', () => {
    expect(dayHeading('2020-08-31')).toBe('Mo 31.08.2020');
    expect(dayHeading('')).toBe('Ohne Datum');
  });
});
