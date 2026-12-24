import { describe, it, expect } from 'vitest';
import { fmtDauer, fmtStd, fmtStunden, tageWort } from '@/lib/time';

/**
 * Dezimalstunden in einer deutschsprachigen Oberfläche.
 *
 * AUFGEFALLEN AUF DER STARTSEITE: dort stand „39.5 von 40 h" — mit PUNKT.
 * Das Dashboard rechnete selbst und gab die Zahl roh aus; JavaScript schreibt
 * sie so. In der Projektauswertung stand dieselbe Zahl als „39,5 h".
 *
 * Kein Rechenfehler, aber zwei Schreibweisen für dieselbe Größe in derselben
 * App. Beide Ansichten rufen jetzt diese eine Funktion.
 */

describe('Dezimalstunden', () => {
  it('schreibt mit Komma, nicht mit Punkt', () => {
    expect(fmtStd(150)).toBe('2,5');
    expect(fmtStd(2370)).toBe('39,5');
  });

  it('zeigt auch bei glatten Werten eine Nachkommastelle', () => {
    // „40" neben „39,5" liest sich als Bruch in der Darstellung, „40,0"
    // als Reihe.
    expect(fmtStd(2400)).toBe('40,0');
    expect(fmtStd(0)).toBe('0,0');
  });

  it('rundet auf eine Stelle', () => {
    // 8:20 h = 8,333… → 8,3
    expect(fmtStd(500)).toBe('8,3');
  });
});

describe('Die Zahl und das Wort daneben', () => {
  it('sagt bei eins „1 Tag“ und sonst „n Tage“', () => {
    /*
      „1 Tage fehlen" stand in der Mitarbeiterübersicht. Es ist die Sorte
      Fehler, die einen Beleg billig aussehen lässt: wer eine Zahl anzeigt,
      die mit dem Wort daneben nicht zusammenpasst, hat offensichtlich nicht
      hingesehen — und der Leser fragt sich, wo sonst noch nicht.
    */
    expect(tageWort(1)).toBe('1 Tag');
    expect(tageWort(2)).toBe('2 Tage');
    expect(tageWort(0)).toBe('0 Tage');
    expect(tageWort(21)).toBe('21 Tage');
  });
});

/*
  GEBUCHTE ZEIT UND KALKULIERTE STUNDEN (D1-B5, E-F3): gebucht „HH:MM Std“,
  kalkuliert und Budget in Dezimalstunden. Die Uhr des Arbeitstags läuft in
  H:MM:SS und ist keine Dauerangabe in diesem Sinn.
*/
describe('Dauer', () => {
  it('gebuchte Zeit steht als „HH:MM Std“, mit führender Null', () => {
    expect(fmtDauer(510)).toBe('08:30 Std');
    expect(fmtDauer(0)).toBe('00:00 Std');
    expect(fmtDauer(20250)).toBe('337:30 Std');
  });

  it('bleibt gleich: Kalkulation und Budget in Dezimalstunden, ohne erzwungene Nachkommastelle', () => {
    expect(fmtStunden(240)).toBe('240');
    expect(fmtStunden(3.5)).toBe('3,5');
  });
});
