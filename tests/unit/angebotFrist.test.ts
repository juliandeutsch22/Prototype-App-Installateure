import { describe, it, expect } from 'vitest';
import { fristZustand } from '@/features/quotes/angebotFrist';

/*
  WIE LANGE EIN ANGEBOT NOCH GILT (V11). Die Grenzen sind die Aussage: am
  letzten Tag gilt es noch, am Tag danach nicht mehr — wie beim Annehmen.
*/
const HEUTE = '2026-12-24';
const frist = (validUntil: string, status: 'Versendet' | 'Entwurf' | 'Angenommen' = 'Versendet') => fristZustand({ status, validUntil }, HEUTE);

describe('fristZustand', () => {
  it('zählt die Tage und wird in der letzten Woche zur Warnung', () => {
    expect(frist('2027-01-11')).toEqual({ stand: 'laeuft', text: 'Noch 18 Tage gültig' });
    expect(frist('2027-01-01')).toEqual({ stand: 'laeuft', text: 'Noch 8 Tage gültig' });
    expect(frist('2026-12-31')).toEqual({ stand: 'achtung', text: 'Nur noch 7 Tage gültig' });
    expect(frist('2026-12-25')).toEqual({ stand: 'achtung', text: 'Nur noch 1 Tag gültig' });
    expect(frist('2026-12-24')).toEqual({ stand: 'achtung', text: 'Nur noch heute gültig' });
    expect(frist('2026-12-23')).toEqual({ stand: 'achtung', text: 'Seit 1 Tag abgelaufen' });
    expect(frist('2026-12-13')).toEqual({ stand: 'achtung', text: 'Seit 11 Tagen abgelaufen' });
  });

  it('verliert über die Zeitumstellung keinen Tag', () => {
    expect(fristZustand({ status: 'Versendet', validUntil: '2026-10-26' }, '2026-10-24')?.text).toBe('Nur noch 2 Tage gültig');
  });

  it('ein Entwurf nennt nur die abgelaufene Frist, ein erledigtes Angebot keine', () => {
    expect(frist('2027-01-11', 'Entwurf')).toBeNull();
    expect(frist('2026-12-13', 'Entwurf')?.text).toBe('Seit 11 Tagen abgelaufen');
    expect(frist('2026-12-13', 'Angenommen')).toBeNull();
  });
});
