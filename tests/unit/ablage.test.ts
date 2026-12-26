// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ABLAGE_SUCHE_AB, ablageZuLesen, ablageZuMerken } from '@/features/assignments/ablage';

describe('Noch einzuplanen: Suche (E96)', () => {
  // Gesucht und gezählt wird seit Paket 29 in der Datenbank — `grosseBetriebe.test.ts`.
  it('das Suchfeld kommt ab neun Baustellen', () => {
    expect(ABLAGE_SUCHE_AB).toBe(9);
  });
});

describe('Noch einzuplanen: eingeklappt bleibt eingeklappt, je Person', () => {
  afterEach(() => window.localStorage.clear());

  it('gemerkt für die Person, nicht für die nächste am selben Gerät', () => {
    expect(ablageZuLesen('u1')).toBe(false);
    ablageZuMerken('u1', true);
    expect(ablageZuLesen('u1')).toBe(true);
    expect(ablageZuLesen('u2')).toBe(false);
    ablageZuMerken('u1', false);
    expect(ablageZuLesen('u1')).toBe(false);
  });
});
