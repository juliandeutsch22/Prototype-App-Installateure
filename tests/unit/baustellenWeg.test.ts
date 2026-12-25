import { describe, it, expect } from 'vitest';
import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { baustellenWeg } from '@/features/projects/baustellenWeg';

/*
  DER WEG DES AUFTRAGS (V11): er sagt nur, was aus den geladenen Belegen
  folgt. Das Blei steht genau einmal, am ersten Schritt, der nicht erledigt ist.
*/
type Eingabe = Parameters<typeof baustellenWeg>[0];
type Rechnung = Partial<Eingabe['rechnungen'][number]>;
const HEUTE = '2026-12-24';
/** Ohne eigene Angabe fällig am 30.12. — also noch nicht überfällig. */
const rechnung = (r: Rechnung): Eingabe['rechnungen'][number] => ({ paymentStatus: 'Offen', totalBrutto: 1200, dueDate: '2026-12-30', ...r });
const weg = ({ rechnungen = [], ...mehr }: Partial<Omit<Eingabe, 'rechnungen'>> & { rechnungen?: Rechnung[] } = {}) => baustellenWeg({
  baustelle: { status: 'Aktiv', startDate: '2026-08-03' }, angenommen: [], offeneScheine: 0, rechnungenZiel: '/invoices?suche=B-1', heute: HEUTE,
  ...mehr, rechnungen: rechnungen.map(rechnung),
});
/** Was unter dem Schritt steht, als Text. */
const gezeichnet = (s: { zusatz?: ReactNode }) => renderToStaticMarkup(createElement(Fragment, null, s.zusatz));
const unter = (s: { zusatz?: ReactNode }) => gezeichnet(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const kurz = (mehr?: Parameters<typeof weg>[0]) => weg(mehr).map((s) => `${s.name}:${s.stand}`).join(' ');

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
    expect(kurz({ ...fertig, rechnungen: [{ art: 'schluss', paymentStatus: 'Bezahlt' }] })).toBe('Baustelle:erledigt Rechnung:erledigt Bezahlt:erledigt');
  });

  /*
    ÜBERFÄLLIG IST DIE RECHNUNG, NICHT „BEZAHLT“ (V11, zweite Runde). Vorher
    stand das Wort unter „Bezahlt“ — ein Widerspruch in zwei Zeilen — und nur,
    wenn der gespeicherte Stand schon nachgezogen war.
  */
  it('„überfällig“ steht bei „Rechnung“, mit Warnzeichen und Weg — „Bezahlt“ sagt nur, was bezahlt ist', () => {
    for (const r of [{ paymentStatus: 'Überfällig' as const, dueDate: '2026-10-01' }, { paymentStatus: 'Offen' as const, dueDate: '2026-10-01' }, { paymentStatus: 'Teilbezahlt' as const, dueDate: '2026-10-01', bezahltBetrag: 200 }]) {
      const w = weg({ rechnungen: [r] });
      expect(unter(w[1])).toBe('überfällig');
      expect(gezeichnet(w[1])).toContain('stand-fehl');
      expect(w[1].to).toBe('/invoices?suche=B-1');
      expect(w[2].zusatz).toBeUndefined();
      expect(w[2].to).toBeUndefined();
    }
    // Offene Scheine und Verzug sind zwei Auskünfte — keine verdrängt die andere.
    expect(unter(weg({ rechnungen: [{ paymentStatus: 'Überfällig', dueDate: '2026-10-01' }], offeneScheine: 1 })[1])).toBe('1 Schein offen überfällig');
  });

  it('Gegenprobe: vor dem Zahlungsziel, bezahlt oder storniert ist nichts überfällig', () => {
    expect(unter(weg({ rechnungen: [{}] })[1])).toBe('1 gestellt');
    expect(unter(weg({ rechnungen: [{ paymentStatus: 'Bezahlt', dueDate: '2026-10-01' }] })[1])).toBe('1 gestellt');
    expect(weg({ rechnungen: [{ paymentStatus: 'Storniert', dueDate: '2026-10-01' }] })[1].zusatz).toBeUndefined();
  });

  it('„Bezahlt“ zählt, solange erst ein Teil bezahlt ist', () => {
    expect(weg({ rechnungen: [{ art: 'anzahlung', paymentStatus: 'Bezahlt' }, {}] })[2].zusatz).toBe('1 von 2');
    expect(weg({ rechnungen: [{ paymentStatus: 'Bezahlt' }] })[2].zusatz).toBeUndefined();
    expect(weg({ rechnungen: [{}] })[2].zusatz).toBeUndefined();
  });

  it('unterschriebene Scheine ohne Rechnung: abgerechnet ist noch nicht alles', () => {
    const w = weg({ baustelle: { status: 'Abgeschlossen' }, rechnungen: [{ paymentStatus: 'Bezahlt' }], offeneScheine: 2 });
    expect(w.map((s) => s.stand)).toEqual(['erledigt', 'jetzt', 'offen']);
    expect(w[1].zusatz).toBe('2 Scheine offen');
  });

  // Am Handy ist die Spalte 74 bis 81 px breit, das Wort 82: ohne Fuge brach es mitten in der Silbe.
  it('„abgeschlossen“ bricht an der Fuge', () => {
    const schritt = weg({ baustelle: { status: 'Abgeschlossen' } }).find((s) => s.name === 'Baustelle')!;
    expect(schritt.zusatz).toBe('abge\u00adschlossen');
  });

  it('das Blei steht nie zweimal, auch wenn vor dem Abschluss alles bezahlt ist', () => {
    expect(kurz({ rechnungen: [{ paymentStatus: 'Bezahlt' }] })).toBe('Baustelle:jetzt Rechnung:erledigt Bezahlt:erledigt');
    expect(weg({ baustelle: { status: 'Pausiert' } })[0].zusatz).toBe('pausiert');
  });
});
