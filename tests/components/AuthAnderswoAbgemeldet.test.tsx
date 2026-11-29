import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Testbericht Runde 6, 8.4 (27.10.2026): „Abmelden“ meldet nur dieses Gerät
 * ab, „Auf allen Geräten abmelden“ jedes. Ein Gerät, dessen Anmeldung
 * anderswo beendet wurde, fragt beim Zurückkommen in den Vordergrund nach und
 * zeigt dann die Anmeldemaske mit dem Grund — statt bis zum nächsten
 * Erneuern des Tokens leere Listen.
 */

const abmelden = vi.fn<(ueberall?: boolean) => Promise<void>>(async () => undefined);
const sitzungAnderswoBeendet = vi.fn(async () => false);
/** S-6: ein vorgegebener Grund (`deaktiviert`), sonst folgt der Grund `sitzungAnderswoBeendet`. */
let grundVorgabe: 'deaktiviert' | 'beendet' | null | undefined;
let wechsel: (w: unknown) => void = () => undefined;

const PROFIL = {
  uid: 'm1',
  email: 'max@perl.at',
  name: 'Max Mustermann',
  role: 'Mitarbeiter',
  companyId: 'perl',
  docId: 'm1',
};

vi.mock('@/lib/auth/sitzung', async () => {
  const kern = await import('@/lib/auth/kern');
  return {
    zweiterFaktorBedarf: () => Promise.resolve('keiner'),
    InactiveUserError: kern.InactiveUserError,
    beiAenderung: (ruf: (w: unknown) => void) => {
      wechsel = ruf;
      ruf({ uid: 'm1', email: 'max@perl.at' });
      return () => undefined;
    },
    istPlattformAdmin: () => Promise.resolve(false),
    abmelden: (ueberall?: boolean) => abmelden(ueberall),
    sitzungAnderswoBeendet: () => sitzungAnderswoBeendet(),
    // Seit S-6 fragt die Anmeldung auch nach dem Grund; ohne eigene Vorgabe „beendet“ (wie bisher).
    sitzungBeendetGrund: async () => {
      if (grundVorgabe) {
        // Wie supabase-js: das örtliche Abmelden meldet die Änderung.
        wechsel(null);
        return grundVorgabe;
      }
      return (await sitzungAnderswoBeendet()) ? 'beendet' : null;
    },
    anmelden: vi.fn(),
    passwortZuruecksetzen: vi.fn(),
    profilSchnell: () => Promise.resolve(PROFIL),
    profilVomServer: () => Promise.resolve(PROFIL),
    firmaSchnell: () => Promise.resolve(null),
    profilMerken: vi.fn(),
  };
});
vi.mock('@/lib/db/company', () => ({ getCompany: () => Promise.resolve(null) }));
vi.mock('@/lib/tenant', () => ({ applyBranding: vi.fn() }));
vi.mock('@/lib/db/support', () => ({
  offeneFreigaben: () => Promise.resolve([]),
  zugriffMelden: vi.fn(),
}));
vi.mock('@/lib/push', () => ({ disablePush: vi.fn(async () => undefined) }));

const { AuthProvider, useAuth } = await import('@/app/AuthContext');
const { AUFRUF_ABGEWIESEN } = await import('@/lib/abweisung');

function Ansicht() {
  const { user, error, signOut } = useAuth();
  if (!user) return <p>{error ?? 'abgemeldet'}</p>;
  return (
    <>
      <button type="button" onClick={() => void signOut()}>Abmelden</button>
      <button type="button" onClick={() => void signOut(true)}>Überall</button>
    </>
  );
}

function zeige() {
  return render(<AuthProvider><Ansicht /></AuthProvider>);
}

async function vordergrund() {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
}

beforeEach(() => {
  abmelden.mockClear();
  sitzungAnderswoBeendet.mockReset().mockResolvedValue(false);
  grundVorgabe = undefined;
});

describe('Abmelden: dieses Gerät oder alle', () => {
  it('„Abmelden“ meldet nur dieses Gerät ab', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Abmelden' }));
    await waitFor(() => expect(abmelden).toHaveBeenCalledWith(false));
  });

  it('„Auf allen Geräten“ meldet überall ab', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Überall' }));
    await waitFor(() => expect(abmelden).toHaveBeenCalledWith(true));
  });
});

describe('Anderswo abgemeldet', () => {
  it('fragt beim Zurückkommen nach — lebt die Anmeldung, bleibt alles', async () => {
    zeige();
    await screen.findByRole('button', { name: 'Abmelden' });
    await vordergrund();
    await waitFor(() => expect(sitzungAnderswoBeendet).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Abmelden' })).toBeInTheDocument();
  });

  it('ist sie anderswo beendet, steht die Anmeldemaske mit dem Grund da', async () => {
    sitzungAnderswoBeendet.mockImplementation(async () => {
      // Wie supabase-js: das lokale Abmelden meldet die Änderung.
      wechsel(null);
      return true;
    });
    zeige();
    await screen.findByRole('button', { name: 'Abmelden' });
    await vordergrund();
    expect(await screen.findByText(/auf einem anderen Gerät beendet/)).toBeInTheDocument();
  });

  it('fragt höchstens einmal je Minute', async () => {
    zeige();
    await screen.findByRole('button', { name: 'Abmelden' });
    await vordergrund();
    await vordergrund();
    await vordergrund();
    await waitFor(() => expect(sitzungAnderswoBeendet).toHaveBeenCalledTimes(1));
  });
});

/*
  S-6 (Durchsicht 23.11.2026): eine Sitzung, die anderswo endet, merkte ein
  sichtbares Fenster erst beim Zurückkommen — und nannte immer „anderes
  Gerät“. GEGENPROBE (gesehen): mit dem Stand davor fragt weder der
  Minutentakt noch ein abgewiesener Aufruf nach (rot), und „deaktiviert“
  steht nirgends.
*/
describe('Beendete Sitzung bei sichtbarem Fenster (S-6)', () => {
  it('spätestens nach einer Minute steht die Anmeldemaske da', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      zeige();
      await screen.findByRole('button', { name: 'Abmelden' });
      sitzungAnderswoBeendet.mockImplementation(async () => { wechsel(null); return true; });
      expect(sitzungAnderswoBeendet).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(61_000); });
      expect(await screen.findByText(/auf einem anderen Gerät beendet — oder deine Rolle wurde geändert/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('nach einem abgewiesenen Aufruf sofort — auch gleich nach dem Zurückkommen', async () => {
    zeige();
    await screen.findByRole('button', { name: 'Abmelden' });
    await vordergrund();
    await waitFor(() => expect(sitzungAnderswoBeendet).toHaveBeenCalledTimes(1));
    sitzungAnderswoBeendet.mockImplementation(async () => { wechsel(null); return true; });
    await act(async () => { window.dispatchEvent(new Event(AUFRUF_ABGEWIESEN)); });
    expect(await screen.findByText(/Bitte neu anmelden/)).toBeInTheDocument();
  });

  it('ein abgewiesener Aufruf bei lebender Sitzung meldet nicht ab', async () => {
    zeige();
    await screen.findByRole('button', { name: 'Abmelden' });
    await act(async () => { window.dispatchEvent(new Event(AUFRUF_ABGEWIESEN)); });
    await waitFor(() => expect(sitzungAnderswoBeendet).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Abmelden' })).toBeInTheDocument();
    expect(abmelden).not.toHaveBeenCalled();
  });

  it('ein deaktiviertes Konto bekommt den richtigen Grund', async () => {
    zeige();
    await screen.findByRole('button', { name: 'Abmelden' });
    grundVorgabe = 'deaktiviert';
    await act(async () => { window.dispatchEvent(new Event(AUFRUF_ABGEWIESEN)); });
    expect(await screen.findByText('Dieses Konto ist deaktiviert. Die Anmeldung wurde beendet.')).toBeInTheDocument();
  });
});
