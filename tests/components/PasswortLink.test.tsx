import { beforeEach, describe, expect, it, vi } from 'vitest';
import { benutzerSpurenLoeschen } from '@/lib/speicher';

/**
 * DIE OFFENE PASSWORTVERGABE ÜBERLEBT EIN NEULADEN (24.12.2026). Supabase meldet
 * `PASSWORD_RECOVERY` genau einmal. Lud die Seite vor der Vergabe neu, war die
 * Person angemeldet und kannte nie ein Passwort.
 *
 * Gegenprobe (gesehen): ohne den Merker fragt nach dem Neuladen niemand — rot.
 */
type Hoerer = (ereignis: string, sitzung: { user: { id: string } } | null) => void;
let hoerer: Hoerer = () => undefined;
vi.mock('@/lib/supabase', async (echt) => ({
  ...(await echt<typeof import('@/lib/supabase')>()),
  supabaseClient: () => ({ auth: { onAuthStateChange: (h: Hoerer) => { hoerer = h; return { data: { subscription: { unsubscribe: () => undefined } } }; } } }),
}));
const { beiPasswortRuecksetzung, passwortRuecksetzungErledigt } = await import('@/lib/auth/sitzung');

const als = (id: string) => ({ user: { id } });
/** Neu geladen: ein frischer Zuhörer, dann meldet Supabase die vorhandene Sitzung. */
function neuGeladen(id: string) {
  const ruf = vi.fn();
  beiPasswortRuecksetzung(ruf);
  hoerer('INITIAL_SESSION', als(id));
  return ruf;
}

describe('Passwort nach dem Link', () => {
  beforeEach(() => {
    sessionStorage.clear();
    const ruf = vi.fn();
    beiPasswortRuecksetzung(ruf);
    hoerer('PASSWORD_RECOVERY', als('u1'));
    expect(ruf).toHaveBeenCalledTimes(1);
  });

  it('wird nach dem Neuladen wieder verlangt', () => {
    expect(neuGeladen('u1')).toHaveBeenCalledTimes(1);
  });

  it('nicht mehr, sobald es vergeben ist', () => {
    passwortRuecksetzungErledigt();
    expect(neuGeladen('u1')).not.toHaveBeenCalled();
  });

  it('nicht von einer anderen Person in diesem Tab, und nicht nach dem Abmelden', () => {
    expect(neuGeladen('u2')).not.toHaveBeenCalled();
    benutzerSpurenLoeschen();
    expect(neuGeladen('u1')).not.toHaveBeenCalled();
  });

  it('bleibt gleich: eine gewöhnliche Anmeldung fragt nach keinem', () => {
    sessionStorage.clear();
    const ruf = neuGeladen('u1');
    hoerer('SIGNED_IN', als('u1'));
    expect(ruf).not.toHaveBeenCalled();
  });
});
