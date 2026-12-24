import { describe, it, expect } from 'vitest';
import { kuerzenFehler, kuerzenTeile, kuerzenVorschau, teileText } from '@/features/vacations/kuerzenVorschau';

/** Die Vorschau beim Kürzen (Z1) — dieselben Fälle, die `urlaub_kuerzen` abweist. */
describe('Kürzen: Vorschau und Prüfung (Z1)', () => {
  const antrag = { von: '2026-08-03', bis: '2026-08-14' };

  it('früher zurück: ein Teil', () => {
    expect(kuerzenTeile('2026-08-03', '2026-08-07', [])).toEqual([{ von: '2026-08-03', bis: '2026-08-07' }]);
  });

  it('ein Tag mitten im Urlaub teilt ihn — auch über den Monatswechsel', () => {
    expect(kuerzenTeile('2026-07-30', '2026-08-03', ['2026-08-01'])).toEqual([
      { von: '2026-07-30', bis: '2026-07-31' }, { von: '2026-08-02', bis: '2026-08-03' },
    ]);
    expect(teileText(kuerzenTeile('2026-08-03', '2026-08-05', ['2026-08-04']))).toBe('03.08.2026 und 05.08.2026');
  });

  it('weist ab, was keine Kürzung ist', () => {
    expect(kuerzenFehler(antrag, '2026-08-03', '2026-08-14', [])).toMatch(/unverändert/);
    expect(kuerzenFehler(antrag, '2026-08-01', '2026-08-07', [])).toMatch(/innerhalb des genehmigten Zeitraums/);
    expect(kuerzenFehler(antrag, '2026-08-07', '2026-08-05', [])).toMatch(/gültigen Zeitraum/);
    expect(kuerzenFehler(antrag, '2026-08-05', '2026-08-05', ['2026-08-05'])).toMatch(/ganz zurücknehmen/);
    expect(kuerzenFehler(antrag, '2026-08-03', '2026-08-07', ['2026-08-10'])).toMatch(/nicht im Zeitraum/);
    expect(kuerzenFehler(antrag, '2026-08-03', '2026-08-14', ['2026-08-05'])).toBeNull();
    expect(kuerzenFehler(antrag, '2026-08-04', '2026-08-14', [])).toBeNull();
  });
});

/*
  Grenze 5 (Paket 21): die Vorschau zählte Kalendertage und kündigte Teile an,
  die `urlaub_kuerzen` fallen lässt. GEGENPROBE: `person: null` ist genau die
  bisherige Vorschau — der letzte Fall hält sie fest.
*/
describe('Kürzen: Vorschau in Arbeitstagen (Grenze 5)', () => {
  const antrag = { von: '2026-08-03', bis: '2026-08-16', art: 'Urlaub' as const };
  const vollzeit = { workDays: [1, 2, 3, 4, 5] };
  const stand = (von: string, bis: string, streichen = '') => ({ von, bis, streichen });

  it('ein Rest aus Wochenende zählt nicht als Teil', () => {
    expect(kuerzenVorschau(antrag, stand('2026-08-03', '2026-08-09', '2026-08-07'), vollzeit, true).text)
      .toBe('Bleibt: 03.08.2026 – 06.08.2026 (4 Arbeitstage).');
  });

  it('zwei echte Teile, je mit Arbeitstagen', () => {
    expect(kuerzenVorschau(antrag, stand('2026-08-03', '2026-08-14', '2026-08-05'), vollzeit, true).text)
      .toBe('Bleibt: 03.08.2026 – 04.08.2026 (2 Arbeitstage) und 06.08.2026 – 14.08.2026 (7 Arbeitstage) — der Antrag wird in zwei Teile geteilt.');
  });

  it('bliebe kein Arbeitstag, sagt sie es wie die Datenbank', () => {
    expect(kuerzenVorschau(antrag, stand('2026-08-08', '2026-08-09'), vollzeit, true).fehler).toMatch(/kein Arbeitstag — dann bitte ganz zurücknehmen/);
  });

  it('mit Verlauf zählt jeder Tag mit der Arbeitszeit, die an ihm gilt', () => {
    const person = {
      workDays: [1, 2], weeklyTargetHours: 16,
      arbeitszeitVerlauf: [
        { ab: '2026-01-01', wochenstunden: 40, arbeitstage: [1, 2, 3, 4, 5], tagessoll: null },
        { ab: '2026-08-10', wochenstunden: 16, arbeitstage: [1, 2], tagessoll: null },
      ],
    } as never;
    expect(kuerzenVorschau(antrag, stand('2026-08-03', '2026-08-14'), person, true).text).toBe('Bleibt: 03.08.2026 – 14.08.2026 (7 Arbeitstage).');
  });

  it('Feiertage zählen nicht, 24. und 31. Dezember halb — bei Zeitausgleich ganz', () => {
    const weihnachten = { von: '2026-12-21', bis: '2027-01-08' };
    expect(kuerzenVorschau({ ...weihnachten, art: 'Urlaub' }, stand('2026-12-23', '2026-12-28'), vollzeit, true).text)
      .toBe('Bleibt: 23.12.2026 – 28.12.2026 (2,5 Arbeitstage).');
    expect(kuerzenVorschau({ ...weihnachten, art: 'Zeitausgleich' }, stand('2026-12-23', '2026-12-28'), vollzeit, true).text)
      .toBe('Bleibt: 23.12.2026 – 28.12.2026 (3 Arbeitstage).');
  });

  it('bleibt gleich: ohne die Arbeitszeit der Person nur die Zeiträume', () => {
    expect(kuerzenVorschau(antrag, stand('2026-08-03', '2026-08-07', '2026-08-05'), null, true).text)
      .toBe('Bleibt: 03.08.2026 – 04.08.2026 und 06.08.2026 – 07.08.2026 — der Antrag wird in zwei Teile geteilt.');
  });
});
