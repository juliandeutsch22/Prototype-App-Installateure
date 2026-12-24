// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * NACH DEM PASSWORTWECHSEL BEHÄLT DIESES GERÄT SEINE MELDUNGEN (S-2,
 * Durchsicht 23.11.2026) — die anderen nicht.
 *
 * `nachPasswortwechsel` gibt dem Server die Marke DIESES Geräts mit (die
 * gemerkte für das angemeldete Konto); alle übrigen Marken des Kontos gehen
 * (`push_andere_geraete_abmelden`, geprüft in
 * `tests/supabase/pushAndereGeraete.test.ts`). Ohne gemerkte Marke (hier
 * keine Meldungen eingeschaltet) gehen alle.
 *
 * GEGENPROBE (gesehen): ohne die Funktion gibt es den Aufruf nicht — rot.
 */
const abmelden = vi.fn<(behalten: string | null) => Promise<void>>(async () => undefined);
vi.mock('@/lib/db/prefs', () => ({
  addPushToken: vi.fn(), getPrefs: vi.fn(async () => null), removePushToken: vi.fn(),
  pushAndereGeraeteAbmelden: (b: string | null) => abmelden(b),
}));
let sitzung: { user: { id: string; app_metadata: Record<string, unknown> } } | null = null;
vi.mock('@/lib/supabase', () => ({
  supabaseClient: () => ({ auth: { getSession: async () => ({ data: { session: sitzung } }) } }),
}));
vi.mock('@/lib/firebase', () => ({ firebaseApp: () => null, istEingerichtet: () => false }));
vi.mock('firebase/messaging', () => ({ getMessaging: vi.fn(), getToken: vi.fn(), deleteToken: vi.fn(), isSupported: async () => false }));

const { nachPasswortwechsel } = await import('@/lib/push');

beforeEach(() => {
  localStorage.clear();
  abmelden.mockClear();
  sitzung = { user: { id: 'u1', app_metadata: { company_id: 'perl' } } };
});

describe('nachPasswortwechsel', () => {
  it('behält die gemerkte Marke dieses Geräts', async () => {
    localStorage.setItem('senklot.pushZeichen.u1', 'marke-hier');
    await nachPasswortwechsel();
    expect(abmelden).toHaveBeenCalledWith('marke-hier');
  });

  it('ohne gemerkte Marke: alle gehen', async () => {
    await nachPasswortwechsel();
    expect(abmelden).toHaveBeenCalledWith(null);
  });

  it('die Marke eines anderen Kontos auf diesem Gerät zählt nicht', async () => {
    localStorage.setItem('senklot.pushZeichen.u2', 'marke-kollege');
    await nachPasswortwechsel();
    expect(abmelden).toHaveBeenCalledWith(null);
  });

  it('ohne Sitzung: nichts', async () => {
    sitzung = null;
    await nachPasswortwechsel();
    expect(abmelden).not.toHaveBeenCalled();
  });

  it('scheitert der Server, wirft es — die Maske sagt es dann', async () => {
    abmelden.mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(nachPasswortwechsel()).rejects.toThrow('Failed to fetch');
  });
});
