import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import { ANGEBOT_EINLEITUNG, ANGEBOT_SCHLUSS } from '@/features/quotes/angebotTexte';

/**
 * TEXTE DES ANGEBOTS IN DEN EINSTELLUNGEN (A-8): vorbelegt mit den Sätzen von
 * Senklot, gespeichert wird nur eine Abweichung; ein Platzhalter, den es nicht
 * gibt, wird nicht gespeichert; wer nicht zur Spitze gehört, liest nur.
 *
 * Gegenprobe: vor dem Paket gab es die Karte nicht — rot.
 */
const updateCompany = vi.fn<(id: string, d: object) => Promise<void>>(async () => undefined);
let company: Record<string, unknown> = {};
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'gf', companyId: 'perl', role: 'Geschäftsführung' }, company, reloadCompany: async () => undefined }),
}));
vi.mock('@/lib/db/company', () => ({ updateCompany: (id: string, d: object) => updateCompany(id, d) }));

const { default: AngebotTexte } = await import('@/features/settings/AngebotTexte');
const zeige = (bearbeiten = true) => render(<ToastProvider><AngebotTexte bearbeiten={bearbeiten} /></ToastProvider>);
const speichern = () => screen.getByRole('button', { name: 'Texte des Angebots speichern' });

beforeEach(() => {
  company = { id: 'perl', name: 'Perl Installationen GmbH' };
  updateCompany.mockClear();
});

describe('Texte des Angebots', () => {
  it('vorbelegt mit den festen Sätzen; gespeichert wird nur, was abweicht', async () => {
    const nutzer = userEvent.setup();
    zeige();
    expect(screen.getByLabelText('Einleitung')).toHaveValue(ANGEBOT_EINLEITUNG);
    expect(screen.getByLabelText('Schlusstext')).toHaveValue(ANGEBOT_SCHLUSS);
    await nutzer.type(screen.getByLabelText('Bedingungen für neue Angebote'), '30 % Anzahlung.');
    await nutzer.click(speichern());
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { angebotEinleitung: null, angebotSchluss: null, angebotBedingungen: '30 % Anzahlung.' }));
  });

  it('ein eigener Satz wird gespeichert, ein geleerter ist wieder der von Senklot', async () => {
    const nutzer = userEvent.setup();
    company = { ...company, angebotEinleitung: 'Danke für den Termin.' };
    zeige();
    expect(screen.getByLabelText('Einleitung')).toHaveValue('Danke für den Termin.');
    await nutzer.clear(screen.getByLabelText('Einleitung'));
    await nutzer.click(speichern());
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', expect.objectContaining({ angebotEinleitung: null })));
  });

  it('ein unbekannter Platzhalter hält das Speichern auf und nennt den richtigen', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.type(screen.getByLabelText('Schlusstext'), ' {{frist}');
    expect(screen.getByText('Unbekannter Platzhalter {frist} — es gibt nur {gueltig_bis}.')).toBeInTheDocument();
    expect(speichern()).toBeDisabled();
  });

  it('nur lesend: der Stand, keine Felder', () => {
    company = { ...company, angebotBedingungen: 'AGB' };
    zeige(false);
    expect(screen.getByText('Bedingungen für neue Angebote hinterlegt.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
