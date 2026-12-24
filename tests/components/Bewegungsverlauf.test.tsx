import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Lagerbewegung, Material } from '@/types';
import type { WithId } from '@/lib/db/core';

/**
 * M-12 (Durchsicht 23.11.2026, Paket 6): DAS BEWEGUNGSPROTOKOLL ENDET NICHT
 * MEHR STILL BEI 200.
 *
 * Mit 450 Bewegungen: zuerst stehen 20, „und N weitere“ blättert im
 * Geladenen; sind die ersten 200 gezeigt, holt „Weitere anzeigen“ die
 * nächsten vom Server — bis zur ältesten. „Protokoll als CSV“ liest alle.
 * Gegenprobe: am Stand davor enden sie bei 200, und eine CSV gibt es nicht
 * (rot). Gleich bleibt: die ersten Zeilen und ihre Reihenfolge.
 */

const ALLE: Lagerbewegung[] = Array.from({ length: 450 }, (_, i) => ({
  id: `b${String(i).padStart(3, '0')}`,
  companyId: 'perl',
  materialId: 'm1',
  art: i % 2 ? 'entnahme' : 'eingang',
  menge: i % 2 ? -1 : 2,
  bestandNachher: 1000 - i,
  // Jüngste zuerst: b000 ist die jüngste.
  createdAt: Date.parse('2026-11-29T10:00:00Z') - i * 3_600_000,
  erfasstVonName: 'Vera',
} as unknown as Lagerbewegung));

const laden = vi.fn(async (_id: string, max = 200, ab = 0) => ALLE.slice(ab, ab + max));
const alleLaden = vi.fn(async () => ALLE);
vi.mock('@/lib/db/materials', () => ({
  listLagerbewegungen: (id: string, max?: number, ab?: number) => laden(id, max, ab),
  alleLagerbewegungen: () => alleLaden(),
  lagerEingang: vi.fn(),
  lagerInventur: vi.fn(),
}));
vi.mock('@/lib/db/lagerorte', () => ({ umlagern: vi.fn() }));
vi.mock('@/lib/db/einkauf', () => ({
  GELIEFERT_ZURUECK_TAGE: 14,
  listGrosshaendler: vi.fn(async () => []),
  lieferungenFuerArtikel: vi.fn(async () => ({ anforderungen: [], posten: [], geliefert: [] })),
}));
const csv = vi.fn();
vi.mock('@/features/accounting/export', () => ({ downloadCsv: (...a: unknown[]) => csv(...a) }));

const { Bewegungsverlauf } = await import('@/features/orders/LagerDialoge');
const ARTIKEL = { id: 'm1', companyId: 'perl', name: 'Pressfitting 15', unit: 'Stk', stock: 550 } as WithId<Material>;

/** Die Einträge des Verlaufs — der Titel jeder Bewegung. */
const eintraege = () => screen.getAllByText(/^(Wareneingang|Entnahme) [+-]?\d/);

/**
 * Blättern im Geladenen. Gesucht wird über den Text: die Suche nach der Rolle
 * rechnet für jede Zeile die Bedienbarkeit aus — 23-mal über bis zu 450
 * Zeilen riss das unter Last die Frist von 5 s (24.12.2026).
 */
const MEHR = /^und \d+ weitere anzeigen$/;

beforeEach(() => {
  laden.mockClear();
  alleLaden.mockClear();
  csv.mockClear();
});

// Hunderte Zeilen in jsdom: auf einem vollen Rechner mehr als die üblichen 5 s.
vi.setConfig({ testTimeout: 30_000 });

describe('Bewegungsprotokoll — ältere Bewegungen (M-12)', () => {
  it('Gleichbleiben: zuerst die 20 jüngsten, in derselben Reihenfolge, aus einer Anfrage', async () => {
    render(<Bewegungsverlauf artikel={ARTIKEL} />);
    await screen.findByText('und 180 weitere anzeigen');
    expect(eintraege()).toHaveLength(20);
    expect(eintraege()[0]).toHaveTextContent('Wareneingang +2 Stk');
    expect(eintraege()[1]).toHaveTextContent('Entnahme -1 Stk');
    expect(laden).toHaveBeenCalledTimes(1);
  });

  it('nach den ersten 200 holt „Weitere anzeigen“ die älteren — bis zur ältesten', async () => {
    const nutzer = userEvent.setup({ delay: null });
    render(<Bewegungsverlauf artikel={ARTIKEL} />);
    await screen.findByText(MEHR);
    // Der Knopf hat seine Rolle — danach genügt sein Text (warum: bei `MEHR`).
    expect(screen.getByRole('button', { name: MEHR })).toBe(screen.getByText(MEHR).closest('button'));
    for (let i = 0; i < 9; i += 1) await nutzer.click(screen.getByText(MEHR));
    expect(eintraege()).toHaveLength(200);
    expect(laden).toHaveBeenCalledWith('m1', 200, undefined);
    await nutzer.click(screen.getByText('Weitere anzeigen'));
    await waitFor(() => expect(laden).toHaveBeenLastCalledWith('m1', 200, 200));
    await waitFor(() => expect(eintraege()).toHaveLength(220));
    for (let i = 0; i < 9; i += 1) await nutzer.click(screen.getByText(MEHR));
    await nutzer.click(screen.getByText('Weitere anzeigen'));
    await waitFor(() => expect(laden).toHaveBeenLastCalledWith('m1', 200, 400));
    await waitFor(() => expect(eintraege()).toHaveLength(420));
    for (let i = 0; i < 2; i += 1) await nutzer.click(screen.getByText(MEHR));
    await waitFor(() => expect(eintraege()).toHaveLength(450));
    // Die älteste steht da, und ein weiterer Knopf nicht mehr.
    expect(screen.queryByRole('button', { name: /weitere anzeigen/i })).toBeNull();
  });

  it('„Protokoll als CSV“ liest alle 450 und schreibt je Bewegung eine Zeile', async () => {
    render(<Bewegungsverlauf artikel={ARTIKEL} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Protokoll als CSV' }));
    await waitFor(() => expect(csv).toHaveBeenCalled());
    const [inhalt, name] = csv.mock.calls[0] as [string, string];
    const zeilen = inhalt.split('\r\n');
    expect(zeilen).toHaveLength(451);
    expect(zeilen[0]).toBe('Datum;Uhrzeit;Art;Menge;Einheit;Bestand danach;Erfasst von;Lieferant;Lieferschein;Bezug;Grund');
    expect(zeilen[1]).toMatch(/^29\.11\.2026;11:00;Wareneingang;2;Stk;1000;Vera;;;;$/);
    expect(zeilen[2]).toContain(';Entnahme;-1;Stk;999;');
    expect(name).toBe('Bewegungen Pressfitting 15.csv');
  });
});
