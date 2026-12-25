import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import { abweichungText } from '@/features/materials/verkaufspreisText';
import { VerkaufspreiseFenster, VerkaufspreiseHinweis } from '@/features/materials/VerkaufspreiseNachziehen';

/** M-5 (Durchsicht 23.11.2026): Verkaufspreise folgen dem Einkauf auf Vorschlag — nie von selbst. */

const abweichend = vi.fn();
const nachziehen = vi.fn();
vi.mock('@/lib/db/materials', () => ({
  verkaufspreiseAbweichend: (...a: unknown[]) => abweichend(...a),
  verkaufspreiseNachziehen: (...a: unknown[]) => nachziehen(...a),
}));

const zeile = (id: string, name: string, alt: number, neu: number, prozent: number) =>
  ({ id, name, artikelnummer: `A-${id}`, einheit: 'Stk', alt, neu, prozent });
const leer = { gesamt: 0, vonProzent: null, bisProzent: null, stand: 'leer', feste: 0, einheitWeicht: 0, zeilen: [] };
const kalkuliert = {
  gesamt: 2, vonProzent: -10, bisProzent: 20, stand: 's1', feste: 1, einheitWeicht: 1,
  zeilen: [zeile('a', 'Bogen', 12.5, 15, 20), zeile('b', 'Fitting', 14, 12.6, -10)],
};
const fest = { ...leer, gesamt: 2, stand: 'f1', zeilen: [zeile('c', 'Ventil', 30, 12.5, -58.3), zeile('d', 'Hahn', 20, 12.5, -37.5)] };

beforeEach(() => {
  vi.clearAllMocks();
  abweichend.mockImplementation(async (feste: boolean) => (feste ? fest : kalkuliert));
  nachziehen.mockResolvedValue(2);
});

const oeffnen = () => render(<ToastProvider><VerkaufspreiseFenster open onClose={() => undefined} /></ToastProvider>);

it('der Satz nennt Zahl und Spanne', () => {
  expect(abweichungText({ gesamt: 12, vonProzent: -3.5, bisProzent: 20 })).toBe('12 kalkulierte Verkaufspreise passen nicht mehr zum Einkauf (−3,5 % bis +20 %).');
  expect(abweichungText({ gesamt: 1, vonProzent: 4, bisProzent: 4 })).toBe('1 kalkulierter Verkaufspreis passt nicht mehr zum Einkauf (+4 %).');
  expect(abweichungText(leer)).toMatch(/passen zu Einkauf und Aufschlag/);
});

describe('das Fenster', () => {
  it('zeigt alt und neu; nachgezogen wird erst mit dem Knopf — mit dem gesehenen Stand', async () => {
    oeffnen();
    const bogen = (await screen.findByText('Bogen')).closest('li')!;
    expect(bogen.textContent).toMatch(/12,50 → €\s15,00 \(\+20 %\)/);
    expect(screen.getByText(/1 Artikel bleibt außen vor/)).toBeTruthy();
    expect(nachziehen).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '2 Preise nachziehen' }));
    expect(nachziehen).toHaveBeenCalledWith({ stand: 's1' });
    expect(await screen.findByText('2 Verkaufspreise nachgezogen')).toBeTruthy();
  });

  it('feste nur einzeln gewählt', async () => {
    oeffnen();
    await screen.findByText('Bogen');
    await userEvent.click(screen.getByRole('button', { name: 'Fest' }));
    await screen.findByText('Ventil');
    expect((screen.getByRole('button', { name: 'Nachziehen' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ventil nachziehen' }));
    await userEvent.click(screen.getByRole('button', { name: '1 Preis nachziehen' }));
    expect(nachziehen).toHaveBeenCalledWith({ ids: ['c'] });
  });

  it('ist die Vorschau überholt, geschieht nichts, und die Liste rechnet neu', async () => {
    nachziehen.mockResolvedValue(null);
    oeffnen();
    await screen.findByText('Bogen');
    const vorher = abweichend.mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: '2 Preise nachziehen' }));
    expect(await screen.findByText(/Inzwischen hat sich ein Preis/)).toBeTruthy();
    await waitFor(() => expect(abweichend.mock.calls.length).toBeGreaterThan(vorher));
    expect(screen.queryByText(/nachgezogen$/)).toBeNull();
  });
});

describe('der Hinweis im Laufbericht', () => {
  it('steht da, wenn etwas nachzuziehen ist, und öffnet das Fenster', async () => {
    render(<ToastProvider><VerkaufspreiseHinweis /></ToastProvider>);
    expect(await screen.findByText(/2 kalkulierte Verkaufspreise passen nicht mehr/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Ansehen und nachziehen …' }));
    expect(await within(screen.getByRole('dialog')).findByText('Bogen')).toBeTruthy();
  });

  it('schweigt, wenn alles passt oder der Vergleich scheitert', async () => {
    abweichend.mockResolvedValue(leer);
    const { container, unmount } = render(<ToastProvider><VerkaufspreiseHinweis /></ToastProvider>);
    await waitFor(() => expect(abweichend).toHaveBeenCalled());
    expect(container.textContent).not.toMatch(/Verkaufspreise/);
    unmount();
    abweichend.mockRejectedValue(new Error('nein'));
    const zwei = render(<ToastProvider><VerkaufspreiseHinweis /></ToastProvider>);
    await waitFor(() => expect(abweichend).toHaveBeenCalledTimes(2));
    expect(zwei.container.textContent).not.toMatch(/Verkaufspreise|nein/);
  });
});
