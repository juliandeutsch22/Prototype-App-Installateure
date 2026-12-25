import { describe, it, expect } from 'vitest';
import { umrechnungsVorschlag } from '@shared/urlaubAliquot';

/**
 * URLAUB BEIM WECHSEL DER ARBEITSTAGE (Durchsicht 23.11.2026, Z-10;
 * Kanzlei-Recherche K-3: OGH 9 ObA 20/14b, EuGH C-486/08, C-415/12).
 */
const basis = { ab: '2026-07-01', beginn: '01-01', jahresanspruch: 25, folgeanspruch: 25, offen: [] as Array<{ jahr: number; offen: number }> };

describe('Umrechnung beim Wechsel der Arbeitstage', () => {
  it('5 → 3 am 1.7.: Alturlaub bleibt 10 Tage, das zweite Halbjahr zählt mit 15 statt 25', () => {
    expect(umrechnungsVorschlag({ ...basis, tageAlt: 5, tageNeu: 3, offen: [{ jahr: 2025, offen: 10 }, { jahr: 2026, offen: 25 }] }))
      .toEqual({ anpassungen: [{ urlaubsjahr: 2026, tage: -5 }], jahresanspruch: { ab: 2027, tage: 15 } });
  });

  it('3 → 5: 6 offene Tage werden 10 — aus dem Vorjahr wie aus dem laufenden', () => {
    const drei = { ...basis, tageAlt: 3, tageNeu: 5, jahresanspruch: 15, folgeanspruch: 15 };
    expect(umrechnungsVorschlag({ ...drei, offen: [{ jahr: 2025, offen: 6 }, { jahr: 2026, offen: 0 }] }))
      .toEqual({ anpassungen: [{ urlaubsjahr: 2025, tage: 4 }], jahresanspruch: { ab: 2027, tage: 25 } });
    expect(umrechnungsVorschlag({ ...drei, offen: [{ jahr: 2026, offen: 6 }] })!.anpassungen).toEqual([{ urlaubsjahr: 2026, tage: 4 }]);
  });

  it('3 → 5 mitten im Jahr sind dieselben Wochen: zwei von fünf verbraucht, drei bleiben', () => {
    const v = umrechnungsVorschlag({ ...basis, tageAlt: 3, tageNeu: 5, jahresanspruch: 15, folgeanspruch: 15, offen: [{ jahr: 2026, offen: 9 }] })!;
    expect(9 + v.anpassungen[0].tage).toBe(15);
  });

  it('mit Beginn des Urlaubsjahres trägt schon dessen Jahresanspruch den Unterschied', () => {
    expect(umrechnungsVorschlag({ ...basis, ab: '2027-01-01', tageAlt: 5, tageNeu: 4, offen: [{ jahr: 2026, offen: 3 }, { jahr: 2027, offen: 25 }] }))
      .toEqual({ anpassungen: [], jahresanspruch: { ab: 2027, tage: 20 } });
    expect(umrechnungsVorschlag({ ...basis, ab: '2026-07-01', beginn: '07-01', tageAlt: 5, tageNeu: 4 })!.jahresanspruch).toEqual({ ab: 2026, tage: 20 });
  });

  it('ein schon eingetragener höherer Folgeanspruch wird umgerechnet, nicht verworfen', () => {
    expect(umrechnungsVorschlag({ ...basis, folgeanspruch: 30, tageAlt: 5, tageNeu: 3 })!.jahresanspruch).toEqual({ ab: 2027, tage: 18 });
  });

  it('eine Schuld wird nicht größer, und gleich viele Tage ergeben keinen Vorschlag', () => {
    expect(umrechnungsVorschlag({ ...basis, tageAlt: 3, tageNeu: 5, offen: [{ jahr: 2026, offen: -2 }] })!.anpassungen).toEqual([]);
    expect(umrechnungsVorschlag({ ...basis, tageAlt: 5, tageNeu: 5 })).toBeNull();
  });
});
