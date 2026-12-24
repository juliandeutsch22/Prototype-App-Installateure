import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Die Maske fürs eigene Passwort (Launch-Check 25.09.2026, K7): wer nur
 * ändert, gibt das aktuelle an; wer über einen Rücksetzlink oder mit dem
 * Startpasswort kommt, nicht — er kennt keines.
 */
const passwortSetzen = vi.fn<(a0: string, a1: string | undefined) => Promise<void>>(async () => undefined);
vi.mock('@/lib/auth/sitzung', () => ({
  passwortSetzen: (neu: string, aktuell?: string) => passwortSetzen(neu, aktuell),
}));

/*
  S-2 (Durchsicht 23.11.2026): nach dem Wechsel gehen die Push-Anmeldungen
  der anderen Geräte weg (`nachPasswortwechsel`).
*/
const nachPasswortwechsel = vi.fn<() => Promise<void>>(async () => undefined);
vi.mock('@/lib/push', () => ({ nachPasswortwechsel: () => nachPasswortwechsel() }));

const { default: PasswortAendern } = await import('@/features/auth/PasswortAendern');

beforeEach(() => {
  passwortSetzen.mockReset().mockResolvedValue(undefined);
  nachPasswortwechsel.mockReset().mockResolvedValue(undefined);
});

describe('Passwort ändern', () => {
  it('verlangt das aktuelle und reicht es weiter', async () => {
    const nutzer = userEvent.setup();
    render(<PasswortAendern />);
    const knopf = screen.getByRole('button', { name: 'Passwort ändern' });
    await nutzer.type(screen.getByLabelText(/Neues Passwort/), 'neu-und-lang');
    await nutzer.type(screen.getByLabelText(/Noch einmal/), 'neu-und-lang');
    expect(knopf).toBeDisabled();

    await nutzer.type(screen.getByLabelText(/Aktuelles Passwort/), 'alt-und-lang');
    await nutzer.click(knopf);
    expect(passwortSetzen).toHaveBeenCalledWith('neu-und-lang', 'alt-und-lang');
  });

  it('fragt beim ersten Vergeben nicht nach dem aktuellen', async () => {
    const nutzer = userEvent.setup();
    render(<PasswortAendern erstmalig />);
    expect(screen.queryByLabelText(/Aktuelles Passwort/)).not.toBeInTheDocument();
    await nutzer.type(screen.getByLabelText(/Neues Passwort/), 'neu-und-lang');
    await nutzer.type(screen.getByLabelText(/Noch einmal/), 'neu-und-lang');
    await nutzer.click(screen.getByRole('button', { name: 'Passwort vergeben' }));
    expect(passwortSetzen).toHaveBeenCalledWith('neu-und-lang', undefined);
  });
});

/*
  GEGENPROBE (gesehen): ohne den Aufruf in `PasswortAendern` bleibt
  `nachPasswortwechsel` ungerufen — der erste Fall ist rot.
*/
describe('Passwort ändern — Meldungen der anderen Geräte (S-2)', () => {
  async function aendern() {
    const nutzer = userEvent.setup();
    render(<PasswortAendern />);
    await nutzer.type(screen.getByLabelText(/Aktuelles Passwort/), 'alt-und-lang');
    await nutzer.type(screen.getByLabelText(/Neues Passwort/), 'neu-und-lang');
    await nutzer.type(screen.getByLabelText(/Noch einmal/), 'neu-und-lang');
    await nutzer.click(screen.getByRole('button', { name: 'Passwort ändern' }));
  }

  it('meldet nach dem Wechsel die anderen Geräte ab', async () => {
    await aendern();
    expect(await screen.findByText(/Das Passwort ist gesetzt/)).toBeInTheDocument();
    expect(nachPasswortwechsel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/ließen sich nicht abmelden/)).toBeNull();
  });

  it('scheitert das, bleibt das Passwort geändert — und die Maske sagt, was zu tun ist', async () => {
    nachPasswortwechsel.mockRejectedValue(new Error('Failed to fetch'));
    await aendern();
    expect(await screen.findByText(/Das Passwort ist gesetzt\. Meldungen auf anderen Geräten ließen sich nicht abmelden/)).toBeInTheDocument();
  });

  it('bleibt gleich: scheitert schon der Wechsel, wird nichts abgemeldet', async () => {
    passwortSetzen.mockRejectedValue(new Error('Das aktuelle Passwort stimmt nicht.'));
    await aendern();
    expect(await screen.findByText('Das aktuelle Passwort stimmt nicht.')).toBeInTheDocument();
    expect(nachPasswortwechsel).not.toHaveBeenCalled();
  });
});
