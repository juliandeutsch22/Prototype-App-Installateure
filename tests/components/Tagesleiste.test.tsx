import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HeuteLeitung, { type EinsatzVorschauGrund } from '@/features/dashboard/start/HeuteLeitung';
import type { PlanPerson, TagesBaustelle } from '@/features/dashboard/start/regeln';

/*
  „WER IST WO“ ALS TAG, AB DEM TABLET (V11, zweite Runde). Gegenprobe:
  vorher stand auf jeder Breite dieselbe Liste nach Baustellen, ohne Zeiten.
  Am Handy bleibt sie — das prüft ein eigener Test.
*/
const HEUTE = '2026-11-18';
const PLAN: PlanPerson[] = [
  { uid: 'u1', name: 'Max Monteur', einsaetze: [
    { id: 'a', projectNumber: 'B-1', customerName: 'Familie Huber', von: '07:00', bis: '12:00' },
    { id: 'b', projectNumber: 'B-2', customerName: 'Gemeinde Neudorf', von: '13:00', bis: '17:00' },
  ] },
  { uid: 'u2', name: 'Lena Pichler', einsaetze: [{ id: 'c', projectNumber: 'B-2', customerName: 'Gemeinde Neudorf', von: null, bis: null }] },
];
const TAG: TagesBaustelle[] = [
  { projectNumber: 'B-1', customerName: 'Familie Huber', namen: ['Max Monteur'], fehlen: [], unbesetzt: false },
  { projectNumber: 'B-2', customerName: 'Gemeinde Neudorf', namen: ['Max Monteur', 'Lena Pichler'], fehlen: [{ name: 'Eva Krank', grund: 'Krank' }], unbesetzt: false },
] as TagesBaustelle[];
const VORSCHAU = {
  betrieb: 'c1', projekte: [], namen: [], materialAn: false, baustelleSichtbar: true, darfBearbeiten: true,
  quelle: { tag: vi.fn(() => new Promise(() => {})), projekte: vi.fn(async () => []), ruestlisten: vi.fn(), deckung: vi.fn() },
} as unknown as EinsatzVorschauGrund;

const breit = (ab: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: ab && !query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {} }));
const zeige = (plan = PLAN) => render(
  <MemoryRouter>
    <HeuteLeitung heute={HEUTE} abwesend={[{ uid: 'u3', name: 'Eva Krank', grund: 'Krank', bis: HEUTE, zeiten: null }]} tag={TAG} plan={plan} vorschau={VORSCHAU} />
  </MemoryRouter>,
);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${HEUTE}T10:00:00`));
  breit(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('die Tagesleiste', () => {
  it('je Person eine Zeile, die Balken nach ihrer Uhrzeit; ohne Uhrzeit der ganze Tag', () => {
    zeige();
    const max = within(screen.getByRole('group', { name: 'Max Monteur' })).getAllByRole('button');
    expect(max).toHaveLength(2);
    expect(max[0]).toHaveStyle({ left: '0%', width: '50%' });
    expect(max[0]).toHaveTextContent('07:00–12:00');
    expect(max[1]).toHaveStyle({ left: '60%', width: '40%' });
    const lena = within(screen.getByRole('group', { name: 'Lena Pichler' })).getByRole('button');
    expect(lena).toHaveStyle({ left: '0%', width: '100%' });
    expect(lena).toHaveTextContent('ganztags');
  });

  it('das Lot steht auf jetzt und geht mit', () => {
    const { container } = zeige();
    const lot = () => container.querySelector<HTMLElement>('.tagesleiste-lot')!;
    expect(lot()).toHaveStyle({ left: '30%' });
    expect(lot()).toHaveTextContent('10:00');
    act(() => { vi.advanceTimersByTime(60 * 60_000); });
    expect(lot()).toHaveStyle({ left: '40%' });
  });

  it('am Abend steht kein Lot am Rand', () => {
    vi.setSystemTime(new Date(`${HEUTE}T20:00:00`));
    expect(zeige().container.querySelector('.tagesleiste-lot')).toBeNull();
  });

  it('wer fehlt, steht mit Grund da und führt in die Planung', () => {
    zeige();
    const weg = within(screen.getByRole('region', { name: 'Abwesend' })).getByRole('link', { name: 'Eva Krank, Krank, heute' });
    expect(weg).toHaveAttribute('href', `/assignments/tag?datum=${HEUTE}`);
  });

  it('ein Balken öffnet dieselbe Vorschau wie am Handy (E98)', () => {
    zeige();
    fireEvent.click(within(screen.getByRole('group', { name: 'Lena Pichler' })).getByRole('button'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Gemeinde Neudorf');
  });

  it('acht Personen, der Rest einen Tipp weiter', () => {
    zeige(Array.from({ length: 11 }, (_, i) => ({ ...PLAN[1], uid: `x${i}`, name: `Person ${i}`, einsaetze: [{ ...PLAN[1].einsaetze[0], id: `x${i}` }] })));
    expect(within(screen.getByRole('region', { name: 'Im Einsatz' })).getAllByRole('group')).toHaveLength(8);
    expect(screen.getByRole('link', { name: 'und 3 weitere' })).toHaveAttribute('href', `/assignments/tag?datum=${HEUTE}`);
  });

  it('am Handy bleibt die Liste nach Baustellen: Kürzel im Bild, Namen für die Vorlesehilfe, Fehlende sichtbar', () => {
    breit(false);
    const { container } = zeige();
    expect(container.querySelector('.tagesleiste')).toBeNull();
    const zeile = within(screen.getByRole('region', { name: 'Im Einsatz' })).getByRole('button', { name: /Gemeinde Neudorf.*Max Monteur, Lena Pichler/ });
    expect(zeile).toHaveTextContent('fehlt: Eva Krank (Krank)');
    expect(zeile.querySelector('.start-kreise')).toHaveAttribute('aria-hidden', 'true');
  });
});
