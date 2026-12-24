import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import LagerKnappKarte from '@/features/settings/LagerKnappKarte';
import EinstellungenUebersicht from '@/features/settings/EinstellungenUebersicht';

/**
 * „KNAPP OHNE MINDESTMENGE“ JE BETRIEB (M-15, Durchsicht 23.11.2026, Paket 6).
 * Bis hierher galt überall die feste 5. Die Karte zeigt die Vorgabe 5,
 * speichert eine eigene Zahl und „aus“ als leeren Wert — nicht als 0, die
 * etwas anderes hieße. GEGENPROBE: vor M-15 gab es weder Karte noch Stichwort.
 */

const updateCompany = vi.fn<(id: string, d: Record<string, unknown>) => Promise<void>>(async () => undefined);
vi.mock('@/lib/db/company', () => ({ updateCompany: (id: string, d: Record<string, unknown>) => updateCompany(id, d) }));
vi.mock('@/features/settings/einrichtungZusatz', () => ({
  einrichtungZusatzLaden: async () => ({}),
  einrichtungZusatzPunkte: () => [],
}));
const auth = {
  user: { uid: 'g1', companyId: 'perl', name: 'Chefin', role: 'Geschäftsführung' as const },
  company: { id: 'perl', name: 'Perl' } as Record<string, unknown>,
  reloadCompany: vi.fn(async () => undefined),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => auth }));

function zeige() {
  render(
    <ToastProvider>
      <LagerKnappKarte />
    </ToastProvider>,
  );
}

beforeEach(() => {
  updateCompany.mockClear();
  auth.company = { id: 'perl', name: 'Perl', lagerKnappGrenze: 5 };
});

describe('Lager: knapp ohne Mindestmenge', () => {
  it('zeigt die Vorgabe 5 — eingeschaltet', () => {
    zeige();
    expect(screen.getByRole('switch', { name: 'Ohne Mindestmenge warnen' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Knapp ab höchstens … frei')).toHaveValue('5');
  });

  it('speichert eine eigene Zahl — Komma als Dezimalzeichen', async () => {
    zeige();
    await userEvent.clear(screen.getByLabelText('Knapp ab höchstens … frei'));
    await userEvent.type(screen.getByLabelText('Knapp ab höchstens … frei'), '2,5');
    await userEvent.click(screen.getByRole('button', { name: 'Lager-Einstellung speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { lagerKnappGrenze: 2.5 }));
  });

  it('„aus“ speichert leer, nicht 0', async () => {
    zeige();
    await userEvent.click(screen.getByRole('switch', { name: 'Ohne Mindestmenge warnen' }));
    expect(screen.queryByLabelText('Knapp ab höchstens … frei')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Lager-Einstellung speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { lagerKnappGrenze: null }));
  });

  it('ausgeschaltet gespeichert: der Schalter steht aus', () => {
    auth.company = { id: 'perl', name: 'Perl', lagerKnappGrenze: null };
    zeige();
    expect(screen.getByRole('switch', { name: 'Ohne Mindestmenge warnen' })).toHaveAttribute('aria-checked', 'false');
  });

  it('0 ist erlaubt, negativ nicht', async () => {
    zeige();
    await userEvent.clear(screen.getByLabelText('Knapp ab höchstens … frei'));
    await userEvent.type(screen.getByLabelText('Knapp ab höchstens … frei'), '-1');
    await userEvent.click(screen.getByRole('button', { name: 'Lager-Einstellung speichern' }));
    expect(await screen.findByText(/bitte eine Zahl ab 0/)).toBeInTheDocument();
    expect(updateCompany).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText('Knapp ab höchstens … frei'));
    await userEvent.type(screen.getByLabelText('Knapp ab höchstens … frei'), '0');
    await userEvent.click(screen.getByRole('button', { name: 'Lager-Einstellung speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { lagerKnappGrenze: 0 }));
  });

  it('die Übersicht findet sie unter „Sätze“', async () => {
    render(
      <MemoryRouter>
        <EinstellungenUebersicht />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByLabelText('Einstellung suchen'), 'knapp ohne Mindestmenge');
    expect(await screen.findByRole('heading', { name: 'Treffer (1)' })).toBeInTheDocument();
    expect(screen.getByText('Sätze und Kosten')).toBeInTheDocument();
  });
});
