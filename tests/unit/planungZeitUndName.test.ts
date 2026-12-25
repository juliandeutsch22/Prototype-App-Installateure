import { describe, expect, it } from 'vitest';
import { zeitJePerson } from '@/features/assignments/einsatzZeit';
import { gleicherKunde } from '@/features/assignments/gleicherKunde';
import type { Brett, Zelle } from '@/features/assignments/planTypen';

/**
 * Was eine Kachel verschweigen darf und was nicht (Paket 17): die Uhrzeit
 * steht einmal, solange sie für alle gilt (P-11); der Kundenname genügt,
 * solange er nur eine Baustelle meint (N-D4-2).
 */
describe('Die Uhrzeit je Person (P-11)', () => {
  it('verschiedene Zeiten: jede Person mit ihrer eigenen, auch wer ganztags da ist', () => {
    const leute = [{ name: 'Lena', zeit: '07:00–12:00' }, { name: 'Max', zeit: null }];
    // Gegenprobe: vorher galt die Zeit der Ersten für beide — „07:00–12:00“.
    expect(zeitJePerson(leute)).toEqual(leute);
  });

  it('bleibt gleich: dieselbe Zeit oder für alle ganztags steht einmal', () => {
    expect(zeitJePerson([{ name: 'Lena', zeit: '07:00–12:00' }, { name: 'Max', zeit: '07:00–12:00' }])).toBeNull();
    expect(zeitJePerson([{ name: 'Lena', zeit: null }, { name: 'Max', zeit: null }])).toBeNull();
    expect(zeitJePerson([{ name: 'Lena', zeit: 'ab 07:00' }])).toBeNull();
    expect(zeitJePerson([])).toBeNull();
  });
});

describe('Zwei Baustellen desselben Kunden (N-D4-2)', () => {
  const [MO, DI] = ['2026-09-07', '2026-09-08'];
  const zelle = (...b: [string, string][]) => ({ baustellen: b.map(([nummer, name]) => ({ nummer, name })) } as unknown as Zelle);
  const brett = (plan: Record<string, Record<string, Zelle>>): Brett =>
    new Map(Object.entries(plan).map(([uid, tage]) => [uid, new Map(Object.entries(tage))])) as Brett;
  const HUBER_A = { nummer: 'B-1', name: 'Familie Huber' };
  const HUBER_B = { nummer: 'B-2', name: 'Familie Huber' };

  it('am selben Tag bei zwei Leuten: beide Kacheln sagen, welche', () => {
    const w = gleicherKunde(brett({ u1: { [MO]: zelle(['B-1', 'Familie Huber']) }, u2: { [MO]: zelle(['B-2', 'Familie Huber']) } }), [MO, DI],
      (n) => ({ 'B-1': 'Bad', 'B-2': 'Heizung' })[n]);
    expect(w('u1', MO, HUBER_A)).toBe('Bad');
    expect(w('u2', MO, HUBER_B)).toBe('Heizung');
  });

  it('in derselben Zeile an zwei Tagen ebenso; ohne oder mit gleicher Bezeichnung die Nummer', () => {
    const b = brett({ u1: { [MO]: zelle(['B-1', 'Familie Huber']), [DI]: zelle(['B-2', 'Familie Huber']) } });
    expect(gleicherKunde(b, [MO, DI], () => undefined)('u1', DI, HUBER_B)).toBe('B-2');
    expect(gleicherKunde(b, [MO, DI], () => 'Bad')('u1', MO, HUBER_A)).toBe('B-1');
  });

  it('bleibt gleich: eine Baustelle über mehrere Tage und Leute, und zwei in verschiedener Zeile an verschiedenem Tag', () => {
    const eine = brett({ u1: { [MO]: zelle(['B-1', 'Familie Huber']), [DI]: zelle(['B-1', 'Familie Huber']) }, u2: { [MO]: zelle(['B-1', 'Familie Huber']) } });
    expect(gleicherKunde(eine, [MO, DI], () => 'Bad')('u1', MO, HUBER_A)).toBeNull();
    const fern = brett({ u1: { [MO]: zelle(['B-1', 'Familie Huber']) }, u2: { [DI]: zelle(['B-2', 'Familie Huber']) } });
    expect(gleicherKunde(fern, [MO, DI], () => 'Bad')('u1', MO, HUBER_A)).toBeNull();
  });

  it('zählt nur die gezeigten Tage', () => {
    const b = brett({ u1: { [MO]: zelle(['B-1', 'Familie Huber']), [DI]: zelle(['B-2', 'Familie Huber']) } });
    expect(gleicherKunde(b, [MO], () => 'Bad')('u1', MO, HUBER_A)).toBeNull();
  });
});
