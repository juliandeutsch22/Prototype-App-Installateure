import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/**
 * WANN DIE EINSÄTZE AM GERÄT GEHEN (P-8, Maßnahmen K-6): beim Abmelden, beim
 * Wechsel des Kontos und mit dem Ende der Rolle Monteur alles; beim Start eines
 * Monteurs, was alt oder fremd ist.
 *
 * Gegenprobe (24.12.2026): ohne den Effekt in `AuthContext` sind die ersten
 * vier Fälle rot. Gleich bleibt: solange die Anmeldung noch lädt, wird nichts
 * gelöscht.
 */
type Wer = { uid: string; email: string; sitzung?: string } | null;
let ruf: ((w: Wer) => void) | null = null;
let profil: Record<string, unknown>;
const loeschen = vi.fn();
const aufraeumen = vi.fn();
vi.mock('@/lib/einsatzVorratLaden', () => ({
  einsatzVorratLoeschen: () => loeschen(),
  einsatzVorrat: () => Promise.resolve({ vorratAufraeumen: aufraeumen }),
}));
vi.mock('@/lib/auth/sitzung', async () => {
  const kern = await import('@/lib/auth/kern');
  return {
    zweiterFaktorBedarf: () => Promise.resolve('keiner'),
    InactiveUserError: kern.InactiveUserError,
    beiAenderung: (r: typeof ruf) => { ruf = r; return () => undefined; },
    istPlattformAdmin: () => Promise.resolve(false),
    abmelden: vi.fn(),
    anmelden: vi.fn(),
    passwortZuruecksetzen: vi.fn(),
    profilSchnell: () => Promise.resolve(null),
    profilVomServer: () => Promise.resolve(profil),
    firmaSchnell: () => Promise.resolve(null),
    profilMerken: vi.fn(),
  };
});
vi.mock('@/lib/db/company', () => ({ getCompany: () => Promise.resolve({ id: 'perl', name: 'Perl Installationen' }) }));
vi.mock('@/lib/tenant', () => ({ applyBranding: vi.fn() }));
vi.mock('@/lib/db/support', () => ({ offeneFreigaben: vi.fn(), zugriffMelden: vi.fn() }));
vi.mock('@/lib/db/pg/ohneEmpfang', () => ({ ausgangsfachKonto: vi.fn() }));

const { AuthProvider, useAuth } = await import('@/app/AuthContext');
const { benutzerSpurenLoeschen } = await import('@/lib/speicher');

function Anzeige() {
  const { user, loading } = useAuth();
  return <p>{loading ? 'lädt' : user ? `${user.uid} ${user.role}` : 'abgemeldet'}</p>;
}
const zeige = () => render(<MemoryRouter><AuthProvider><Anzeige /></AuthProvider></MemoryRouter>);
const anmelden = async (uid: string, role: string, sitzung = `${uid}-${role}`) => {
  profil = { uid, docId: uid, email: `${uid}@perl.at`, name: uid, role, companyId: 'perl' };
  await act(async () => { ruf!({ uid, email: `${uid}@perl.at`, sitzung }); });
  await screen.findByText(`${uid} ${role}`);
};

beforeEach(() => { loeschen.mockClear(); aufraeumen.mockClear(); });

describe('der Vorrat am Gerät und die Anmeldung', () => {
  it('Start als Monteur: nur Altes und Fremdes geht', async () => {
    zeige();
    await anmelden('m1', 'Mitarbeiter');
    await waitFor(() => expect(aufraeumen).toHaveBeenCalledWith({ uid: 'm1', companyId: 'perl' }));
    expect(loeschen).not.toHaveBeenCalled();
  });

  it('Entzug der Rolle Monteur: alles weg', async () => {
    zeige();
    await anmelden('m1', 'Mitarbeiter');
    await anmelden('m1', 'Projektleiter');
    await waitFor(() => expect(loeschen).toHaveBeenCalled());
  });

  it('ein anderes Konto: dessen Aufräumen nimmt den Stand des Vorgängers mit', async () => {
    zeige();
    await anmelden('m1', 'Mitarbeiter');
    await anmelden('m2', 'Mitarbeiter');
    await waitFor(() => expect(aufraeumen).toHaveBeenLastCalledWith({ uid: 'm2', companyId: 'perl' }));
  });

  it('niemand angemeldet: alles weg', async () => {
    zeige();
    await act(async () => { ruf!(null); });
    await screen.findByText('abgemeldet');
    expect(loeschen).toHaveBeenCalled();
  });

  it('Abmelden löscht ihn mit den übrigen Spuren', () => {
    benutzerSpurenLoeschen();
    expect(loeschen).toHaveBeenCalled();
  });

  it('bleibt gleich: solange die Anmeldung lädt, wird nichts gelöscht', async () => {
    zeige();
    expect(screen.getByText('lädt')).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(loeschen).not.toHaveBeenCalled();
    expect(aufraeumen).not.toHaveBeenCalled();
  });
});
