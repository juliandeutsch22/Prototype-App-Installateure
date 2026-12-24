/**
 * V11, zweite Runde: EIN ZUSTAND, EIN WORT. Rechnungsliste, Fenster und
 * Kundenakte fragen dieselbe Funktion — vorher zeigte jede den gespeicherten
 * Stand und half sich mit einer eigenen Warnung daneben.
 */
import { describe, it, expect } from 'vitest';
import { offeneSumme, rechnungenWort, tageUeberfaellig, zahlstandWort } from '@/features/invoices/zahlstand';
import { kundenOrt } from '@/features/customers/kundenOrt';
import type { Invoice } from '@/types';

const HEUTE = '2026-09-01';
const r = (p: Partial<Invoice>) => ({ totalBrutto: 1200, dueDate: '2026-08-01', paymentStatus: 'Offen', ...p }) as Invoice;

describe('zahlstandWort und tageUeberfaellig', () => {
  it('nach dem Ziel heißt es „Überfällig“ — gleich, welcher Stand gespeichert ist', () => {
    for (const p of [{}, { paymentStatus: 'Überfällig' }, { paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 }] as Partial<Invoice>[]) {
      expect(zahlstandWort(r(p), HEUTE)).toBe('Überfällig');
      expect(tageUeberfaellig(r(p), HEUTE)).toBe(31);
    }
  });

  it('Gegenprobe: im Ziel, bezahlt und storniert bleibt der gespeicherte Stand', () => {
    expect(zahlstandWort(r({ dueDate: '2026-09-15' }), HEUTE)).toBe('Offen');
    expect(zahlstandWort(r({ dueDate: '2026-09-15', paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 }), HEUTE)).toBe('Teilbezahlt');
    expect(zahlstandWort(r({ paymentStatus: 'Bezahlt', bezahltBetrag: 1200 }), HEUTE)).toBe('Bezahlt');
    expect(zahlstandWort(r({ paymentStatus: 'Storniert' }), HEUTE)).toBe('Storniert');
    expect(tageUeberfaellig(r({ dueDate: '2026-09-15' }), HEUTE)).toBeNull();
  });

  // Gegenprobe: ohne die Ausnahme standen in der Akte 1.200 € offen, die längst bezahlt sind.
  it('offen ist, was der Kunde noch schuldet — eine alte „Bezahlt“ ohne erfassten Betrag nicht', () => {
    expect(offeneSumme([r({ paymentStatus: 'Bezahlt' })])).toBe(0);
    expect(offeneSumme([r({ paymentStatus: 'Bezahlt' }), r({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 }), r({})])).toBe(2000);
  });

  it('die Anzahl steht im richtigen Wort', () => {
    expect([0, 1, 2].map(rechnungenWort)).toEqual(['0 Rechnungen', '1 Rechnung', '2 Rechnungen']);
  });
});

describe('kundenOrt', () => {
  it('nimmt das Feld „Ort“, sonst das Stück nach der Postleitzahl, sonst die Anschrift', () => {
    expect(kundenOrt({ ort: 'Wien', address: 'Prüfgasse 2, 1010 Wien' })).toBe('Wien');
    expect(kundenOrt({ address: 'Hauptstraße 112–118, 2700 Wiener Neustadt' })).toBe('Wiener Neustadt');
    expect(kundenOrt({ address: 'Ringstraße 3' })).toBe('Ringstraße 3');
    expect(kundenOrt({ address: '' })).toBe('');
  });
});
