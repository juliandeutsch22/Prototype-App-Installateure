import { describe, it, expect } from 'vitest';
import { lageBerechnen } from '@/features/assignments/spaltenrast';

/*
  HEUTE STEHT GANZ DA (V11, zweite Runde). Gegenprobe: vorher rollte das
  Raster nur bis zu seinem Ende — bei 834 px und Donnerstag blieb es 64 px
  zu früh mitten im Mittwoch stehen (`scrollLeft` 368 statt einer Kante).
*/
const breit = { breite: 144, fest: false };
const schmal = { breite: 44, fest: true };
const woche = [...Array.from({ length: 6 }, () => breit), schmal];
const NAME = 132;

/** Liegt der Anfang der Ansicht auf einer Spaltenkante? Liefert die Stelle des ersten Tags. */
function ersterTag(sicht: number, spalten: typeof woche, ziel: number, hoechstens: number) {
  const l = lageBerechnen(sicht, NAME, spalten, ziel, hoechstens);
  const fest = spalten.filter((s) => s.fest).reduce((s, x) => s + x.breite, 0);
  const alle = spalten.reduce((s, x) => s + x.breite, 0);
  const tag = l.breite === null ? null : (l.breite - NAME - fest) / spalten.filter((s) => !s.fest).length;
  let x = 0;
  for (let i = 0; i < spalten.length; i++) {
    if (Math.abs(x - l.scrollLeft) < 0.01) return { i, tag, ende: (l.breite ?? NAME + alle) - NAME - l.scrollLeft };
    x += spalten[i].fest ? spalten[i].breite : (tag ?? spalten[i].breite);
  }
  return null;
}

describe('wo das Planraster beim Öffnen steht', () => {
  it('Donnerstag bei 834 px: heute steht vorne, die Tage werden dafür etwas breiter', () => {
    const r = ersterTag(540, woche, 3, 240);
    expect(r?.i).toBe(3);
    expect(r?.tag).toBeCloseTo((540 - 44) / 3, 2);
    // Das Ende des Rasters liegt am rechten Rand — kein leerer Streifen.
    expect(r?.ende).toBeCloseTo(540, 2);
  });

  it('an jedem Wochentag und jeder Tabletbreite beginnt die Ansicht auf einer Kante, heute ist ganz da', () => {
    for (const sicht of [468, 540, 732, 900, 906]) {
      for (let heute = 0; heute < 7; heute++) {
        const r = ersterTag(sicht, woche, heute, 240);
        expect(r, `${sicht} px, Tag ${heute}`).not.toBeNull();
        expect(r!.i, `${sicht} px, Tag ${heute}`).toBeLessThanOrEqual(heute);
        const tag = r!.tag ?? 144;
        expect(tag).toBeLessThanOrEqual(240);
        const bisHeute = woche.slice(r!.i, heute + 1).reduce((s, x) => s + (x.fest ? x.breite : tag), 0);
        expect(bisHeute, `${sicht} px, Tag ${heute}`).toBeLessThanOrEqual(sicht + 0.01);
      }
    }
  });

  it('gleich geblieben: reicht der Rollweg, bleiben die Spalten, wie der Stil sie vorgibt', () => {
    expect(lageBerechnen(540, NAME, woche, 1, 240)).toEqual({ breite: null, scrollLeft: 144 });
    expect(lageBerechnen(540, NAME, woche, 0, 240)).toEqual({ breite: null, scrollLeft: 0 });
  });

  it('gleich geblieben: passt alles, oder liegt heute nicht in der Woche, rollt nichts', () => {
    expect(lageBerechnen(1200, NAME, woche, 3, 240)).toEqual({ breite: null, scrollLeft: 0 });
    expect(lageBerechnen(540, NAME, woche, -1, 240)).toEqual({ breite: null, scrollLeft: 0 });
  });

  it('acht Pixel zu wenig: die Woche rückt zusammen, statt um acht Pixel zu rollen', () => {
    expect(lageBerechnen(900, NAME, woche, 3, 240)).toEqual({ breite: NAME + 900, scrollLeft: 0 });
  });

  it('am Monatsende stehen die Tage davor mit da', () => {
    const monat = Array.from({ length: 31 }, () => ({ breite: 44, fest: false }));
    const l = lageBerechnen(552, 120, monat, 29, 52);
    const tag = (l.breite! - 120) / 31;
    expect(tag).toBeGreaterThanOrEqual(44);
    expect(tag).toBeLessThanOrEqual(52);
    expect((l.scrollLeft / tag) % 1).toBeCloseTo(0, 5);
  });
});
