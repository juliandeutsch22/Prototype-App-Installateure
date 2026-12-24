import { describe, it, expect } from 'vitest';
import { OFFEN_AB_TAGEN } from '@/features/worksheets/fehlendeZeitbuchung';
import { FAELLE, HEUTE, ohneBuchungAntwort, scheineOhneBuchung, nochNichtGeprueft, minutenOhneBuchung, schein } from '../faelle/ohneBuchung';

/**
 * Die Kollegenzeile, an die niemand erinnert wird.
 *
 * Der Nachtrag in der Zeiterfassung deckt nur die EIGENEN Zeilen ab — ein
 * Monteur darf fremde Zeiteinträge weder lesen noch schreiben, weil in
 * derselben Sammlung Kranken- und Urlaubstage stehen (Art. 9 DSGVO). Trägt
 * er auf dem Schein „Kollege Huber, 07:00–15:30" ein, sieht das niemand
 * wieder: der Monteur nicht, weil ihm fremde Buchungen verborgen sind, und
 * Huber nicht, weil ihm der Schein eines anderen verborgen ist.
 *
 * Die Stunde steht dann unterschrieben beim Kunden und wird nie verrechnet —
 * die Rechnung nimmt ihre Stunden aus den Zeiteinträgen, nicht vom Schein.
 *
 * SEIT P-9 RECHNET DIE DATENBANK. Hier wird die Vergleichsrechnung an den
 * Ergebnissen gehalten, die `scheineOhneBuchung.test.ts` (Supabase) mit
 * denselben Fällen von `scheine_ohne_buchung` verlangt.
 */
describe('Scheinstunden ohne Buchung — die Fälle', () => {
  it.each(FAELLE.map((f) => [f.was, f] as const))('%s', (_, f) => {
    const befunde = scheineOhneBuchung(f.scheine, f.buchungen, HEUTE);
    expect(befunde.map((b) => [b.schein.id, b.zeilen])).toEqual(f.erwartet);
    expect(minutenOhneBuchung(befunde)).toBe(f.minuten);
    expect(nochNichtGeprueft(f.scheine, HEUTE)).toBe(f.zuJung ?? 0);
  });

  it('prüft ab zwei Tagen und nennt das Alter in Tagen', () => {
    expect(OFFEN_AB_TAGEN).toBe(2);
    expect(scheineOhneBuchung([schein('s1', '2026-05-04')], [], HEUTE)[0].tage).toBe(127);
  });

  it('antwortet blätternd wie die Datenbank: Zahl und Minuten über alle, die Seite nur ihr Stück', () => {
    const drei = ['2026-08-01', '2026-08-02', '2026-08-03'].map((tag, i) => schein(`s${i}`, tag));
    const zweite = ohneBuchungAntwort(drei, [], HEUTE, 1, 1);
    expect(zweite).toMatchObject({ anzahl: 3, minuten: 540, zuJung: 0 });
    expect(zweite.seite.map((z) => z.id)).toEqual(['s1']);
  });
});
