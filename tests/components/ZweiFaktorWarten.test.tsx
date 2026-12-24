import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

/**
 * EIN AUSGANG AUCH BEIM WARTEN (24.12.2026). Die Seite des zweiten Faktors
 * kommt erst bei Bedarf übers Netz. Hing der Abruf, stand dort nur „Wird
 * geladen …“ — der Knopf zum Abmelden kam erst mit der Seite.
 *
 * Gegenprobe (gesehen): ohne den Knopf im Wartezustand rot.
 */
const signOut = vi.fn(async () => undefined);
vi.mock('@/lib/ansichten', async (echt) => ({
  ...(await echt<typeof import('@/lib/ansichten')>()),
  // Der Baustein kommt nie an.
  vollstaendig: () => new Promise(() => undefined),
}));
vi.mock('@/app/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({
    user: null, company: null, loading: false, zweiterFaktor: 'code', plattformAdmin: false, einblick: null, signOut,
  }),
}));
vi.mock('@/lib/auth/sitzung', async (echt) => ({
  ...(await echt<typeof import('@/lib/auth/sitzung')>()),
  beiPasswortRuecksetzung: () => () => undefined,
  startpasswortOffen: async () => false,
}));
const { default: App } = await import('@/app/App');

describe('Zweiter Faktor, solange seine Seite lädt', () => {
  it('lässt sich abmelden', async () => {
    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Abmelden' }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
