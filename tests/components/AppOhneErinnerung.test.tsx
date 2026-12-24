import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

/**
 * WEISSE SEITE BEIM START (Prüfung 24.12.2026). Die Erinnerung an gesicherte
 * Scheine wird nachgeladen und steht neben der Hülle, außerhalb jeder
 * Fehlergrenze. Kam ihr Baustein nicht an — erster Start ohne Netz nach einer
 * Auslieferung —, verschwand die ganze App samt Navigation.
 *
 * Geprüft an der echten `App`; ersetzt sind nur Anmeldung, Hülle und Seite.
 * Gegenprobe (gesehen): mit `lazy(() => import(…))` ohne `nebenbei` ist der
 * Bildschirm leer — rot.
 */
vi.mock('@/components/SicherungErinnerung', () => { throw new Error('Failed to fetch dynamically imported module'); });
vi.mock('@/app/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({
    user: { uid: 'u1', companyId: 'perl', role: 'Mitarbeiter', name: 'Max' }, company: { id: 'perl' }, loading: false,
    zweiterFaktor: 'keiner', plattformAdmin: false, einblick: null, signOut: vi.fn(),
  }),
}));
vi.mock('@/app/guards', () => {
  const Durch = ({ children }: { children: ReactNode }) => children;
  return { RequireAuth: Durch, RequireRole: Durch, RequireModul: Durch, RequireNav: Durch };
});
vi.mock('@/app/Layout', () => ({ default: ({ children }: { children: ReactNode }) => <><nav>Navigation</nav>{children}</> }));
vi.mock('@/components/EinblickProtokoll', () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/features/dashboard/DashboardView', () => ({ default: () => <p>Startseite</p> }));
vi.mock('@/lib/auth/sitzung', async (echt) => ({
  ...(await echt<typeof import('@/lib/auth/sitzung')>()),
  beiPasswortRuecksetzung: () => () => undefined,
  startpasswortOffen: async () => false,
}));

const { default: App } = await import('@/app/App');

describe('App ohne den Baustein der Erinnerung', () => {
  it('Navigation und Seite stehen trotzdem', async () => {
    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
    expect(await screen.findByText('Startseite', undefined, { timeout: 10_000 })).toBeInTheDocument();
    // Der gescheiterte Import kommt einen Augenblick nach der Seite an.
    await new Promise((r) => setTimeout(r, 50));
    await waitFor(() => expect(screen.getByText('Navigation')).toBeInTheDocument());
  });
});
