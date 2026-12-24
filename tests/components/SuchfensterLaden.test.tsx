import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AppUser, Company } from '@/types';

/**
 * DAS SUCHFENSTER KOMMT NACH DEM START (24.12.2026) — und wenn es nicht
 * kommt, sagt die App das, statt auf „Suchen“ still nichts zu tun. Danach
 * geht es wieder: jeder Tipp versucht es neu.
 */
const NUTZER = { uid: 'gf1', companyId: 'perl', name: 'Eva Buch', role: 'Geschäftsführung', email: 'eva@perl.at' } as AppUser;
const BETRIEB = { id: 'perl', name: 'Perl Installationen' } as Company;
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: NUTZER, company: BETRIEB, signOut: vi.fn() }) }));
vi.mock('@/lib/db/offenePosten', () => ({ ladeOffenePosten: async () => undefined }));
vi.mock('@/lib/ansichten', async (original) => ({
  ...(await original<typeof import('@/lib/ansichten')>()),
  vorladen: async () => undefined,
}));
const holen = vi.fn(() => { throw new Error('Failed to fetch dynamically imported module'); });
vi.mock('@/app/Suchfenster', () => holen());

const { default: Layout } = await import('@/app/Layout');
const { ToastProvider } = await import('@/components/Toast');

describe('Suchfenster lässt sich nicht laden', () => {
  it('sagt es, und der nächste Tipp versucht es wieder', async () => {
    render(<ToastProvider><MemoryRouter><Layout><p>Inhalt</p></Layout></MemoryRouter></ToastProvider>);
    await screen.findAllByText('Perl Installationen');
    const knopf = () => screen.getAllByRole('button', { name: /^Suchen/ })[1];
    fireEvent.click(knopf());
    expect(await screen.findByText(/Die Suche ließ sich nicht laden/)).toBeInTheDocument();
    fireEvent.click(knopf());
    await vi.waitFor(() => expect(screen.getAllByText(/Die Suche ließ sich nicht laden/)).toHaveLength(2));
  });
});
