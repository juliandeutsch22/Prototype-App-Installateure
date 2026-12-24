/**
 * EINE SCHREIBWEISE FÜR MENGEN (Durchsicht 23.11.2026, D3-B4): Zahl und
 * Einheit, „12 Stk“ — statt „×12“, „40 × Rohr“ und „Menge 12“.
 */
import { describe, it, expect } from 'vitest';
import { menge } from '@/lib/menge';
import { fmtMenge } from '@/lib/belegLayout';

describe('menge', () => {
  it('schreibt Zahl und Einheit, durch ein geschütztes Leerzeichen verbunden', () => {
    expect(menge(12, 'Stk')).toBe('12\u00a0Stk');
    expect(menge(7.5, 'm')).toBe('7,5\u00a0m');
    expect(menge(0.125, ' kg ')).toBe('0,125\u00a0kg');
  });

  it('rät keine Einheit: ohne Angabe steht die Zahl allein', () => {
    for (const e of [undefined, null, '', '  ']) expect(menge(12, e)).toBe('12');
  });

  it('bleibt gleich: der Beleg schreibt seine Menge selbst', () => {
    expect(fmtMenge(8.5)).toBe('8,5');
  });
});
