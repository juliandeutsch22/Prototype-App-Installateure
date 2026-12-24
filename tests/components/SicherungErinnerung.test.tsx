import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';

/**
 * DIE ERINNERUNG AN NICHT ANGEKOMMENE SCHEINE AUF DEM GERÄT (K-6,
 * Kanzlei-Recherche 29.11.2026): ab Tag 7 einmal am Tag eine Meldung, die
 * stehen bleibt; geht nach 30 Tagen eine Kopie mit PDF, sagt die App es.
 * Die Fristen selbst prüft `scheinKlaerfachGeraet.test.ts`.
 *
 * GEGENPROBE (gesehen): ohne `<SicherungErinnerung>` gibt es keine Meldung —
 * die ersten beiden Fälle rot.
 */

let ergebnis: { erinnern: { kennung: string }[]; entfernt: { kennung: string }[] } = { erinnern: [], entfernt: [] };
vi.mock('@/lib/scheinSicherung', () => ({
  aufraeumenUndErinnern: async () => ergebnis,
  ERINNERN_AB_TAGEN: 7,
  HOECHSTENS_TAGE: 30,
}));
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'm1' } }) }));

const { default: SicherungErinnerung } = await import('@/components/SicherungErinnerung');

function Ort() {
  return <p data-testid="ort">{useLocation().pathname}</p>;
}

const zeige = () => render(
  <MemoryRouter initialEntries={['/']}>
    <ToastProvider>
      <SicherungErinnerung />
      <Routes><Route path="*" element={<Ort />} /></Routes>
    </ToastProvider>
  </MemoryRouter>,
);

beforeEach(() => {
  localStorage.clear();
  ergebnis = { erinnern: [], entfernt: [] };
});

describe('Erinnerung an nicht angekommene Scheine (K-6)', () => {
  it('ab Tag 7: eine Meldung mit dem Weg zu den Scheinen — und am selben Tag nur einmal', async () => {
    ergebnis = { erinnern: [{ kennung: 's1' }], entfernt: [] };
    const nutzer = userEvent.setup();
    const erste = zeige();
    expect(await screen.findByText(/seit über 7 Tagen nur auf diesem Gerät/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Ansehen' }));
    expect(screen.getByTestId('ort')).toHaveTextContent('/worksheets');
    erste.unmount();
    zeige();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(/seit über 7 Tagen/)).toBeNull();
  });

  it('nach 30 Tagen mit PDF entfernt: die App sagt es', async () => {
    ergebnis = { erinnern: [], entfernt: [{ kennung: 's1' }] };
    zeige();
    expect(await screen.findByText(/länger als 30 Tage nur auf diesem Gerät und ist jetzt entfernt — als PDF war er ausgegeben/)).toBeInTheDocument();
  });

  it('bleibt gleich: ohne solche Scheine keine Meldung', async () => {
    zeige();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(/nur auf diesem Gerät/)).toBeNull();
  });
});
