import { describe, it, expect } from 'vitest';
import { baustellenWeg } from '@/features/projects/baustellenWeg';

/*
  DER WEG DES AUFTRAGS (V11): er sagt nur, was aus den geladenen Belegen
  folgt. Das Blei steht genau einmal, am ersten Schritt, der nicht erledigt ist.
*/
type Eingabe = Parameters<typeof baustellenWeg>[0];
const weg = (mehr: Partial<Eingabe> = {}) => baustellenWeg({
  baustelle: { status: 'Aktiv', startDate: '2026-08-03' }, angenommen: [], rechnungen: [], offeneScheine: 0, rechnungenZiel: '/invoices?suche=B-1', ...mehr,
});
const kurz = (mehr?: Partial<Eingabe>) => weg(mehr).map((s) => `${s.name}:${s.stand}`).join(' ');

describe('baustellenWeg', () => {
  it('ohne angenommenes Angebot fehlt der Schritt; ein Nachtrag allein ist keines', () => {
    expect(kurz()).toBe('Baustelle:jetzt Rechnung:offen Bezahlt:offen');
    expect(kurz({ angenommen: [{ id: 'n', nachtrag: true, angenommenAm: 1 }] })).toBe('Baustelle:jetzt Rechnung:offen Bezahlt:offen');
    const mit = weg({ angenommen: [{ id: 'n', nachtrag: true, angenommenAm: 1 }, { id: 'q', nachtrag: false, angenommenAm: null }] });
    expect(mit[0]).toEqual({ name: 'Angebot', stand: 'erledigt', zusatz: 'angenommen', to: '/quotes/q' });
  });

  it('eine Anzahlung ist noch keine Abrechnung — und ihre Zahlung nicht „Bezahlt“', () => {
    expect(kurz({ baustelle: { status: 'Abgeschlossen' }, rechnungen: [{ art: 'anzahlung', paymentStatus: 'Bezahlt' }] }))
      .toBe('Baustelle:erledigt Rechnung:jetzt Bezahlt:offen');
  });

  it('gestellt, dann bezahlt; eine stornierte zählt nicht', () => {
    const fertig = { baustelle: { status: 'Abgeschlossen' as const } };
    expect(kurz({ ...fertig, rechnungen: [{ paymentStatus: 'Storniert' }] })).toBe('Baustelle:erledigt Rechnung:jetzt Bezahlt:offen');
    const ueber = weg({ ...fertig, rechnungen: [{ art: 'schluss', paymentStatus: 'Überfällig' }] });
    expect(ueber.map((s) => s.stand)).toEqual(['erledigt', 'erledigt', 'jetzt']);
    expect(ueber[2]).toMatchObject({ zusatz: 'überfällig', to: '/invoices?suche=B-1' });
    expect(kurz({ ...fertig, rechnungen: [{ art: 'schluss', paymentStatus: 'Bezahlt' }] })).toBe('Baustelle:erledigt Rechnung:erledigt Bezahlt:erledigt');
  });

  it('unterschriebene Scheine ohne Rechnung: abgerechnet ist noch nicht alles', () => {
    const w = weg({ baustelle: { status: 'Abgeschlossen' }, rechnungen: [{ paymentStatus: 'Bezahlt' }], offeneScheine: 2 });
    expect(w.map((s) => s.stand)).toEqual(['erledigt', 'jetzt', 'offen']);
    expect(w[1].zusatz).toBe('2 Scheine offen');
  });

  it('das Blei steht nie zweimal, auch wenn vor dem Abschluss alles bezahlt ist', () => {
    expect(kurz({ rechnungen: [{ paymentStatus: 'Bezahlt' }] })).toBe('Baustelle:jetzt Rechnung:erledigt Bezahlt:erledigt');
    expect(weg({ baustelle: { status: 'Pausiert' } })[0].zusatz).toBe('pausiert');
  });
});
