import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import { MUSTER_BELEHRUNG } from '@shared/annahmeRecht';

/**
 * DIE RECHTSTEXTE DER ANNAHME PER LINK IN DEN EINSTELLUNGEN (K-4, A-9).
 *
 * Geprüft wird: die Belehrung ist mit dem Muster vorbelegt, gespeichert wird
 * nur eine Abweichung; „Auf Muster zurücksetzen“; AGB als Text und als PDF
 * (Base64 an die Datenbank); ohne Antwortadresse die Warnung; wer nicht zur
 * Spitze gehört, liest nur.
 *
 * Gegenprobe (gesehen): vor dem Paket gab es die Karte nicht — rot.
 */

const updateCompany = vi.fn<(id: string, d: object) => Promise<void>>(async () => undefined);
const reloadCompany = vi.fn(async () => undefined);
const agbSpeichern = vi.fn<(name: string, b: string) => Promise<{ sha256: string; name: string; bytes: number }>>(async (name) => ({ sha256: 'a'.repeat(64), name, bytes: 9 }));
let company: Record<string, unknown> = {};

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'gf', companyId: 'perl', role: 'Geschäftsführung' }, company, reloadCompany }),
}));
vi.mock('@/lib/db/company', () => ({ updateCompany: (id: string, d: object) => updateCompany(id, d) }));
vi.mock('@/lib/db/angebotLinks', () => ({
  annahmeAgbSpeichern: (n: string, b: string) => agbSpeichern(n, b),
  annahmeAgbKopf: vi.fn(async () => ({ name: 'AGB 2026.pdf', bytes: 20480 })),
}));

const { default: AnnahmeRechtstexte } = await import('@/features/settings/AnnahmeRechtstexte');

function zeige(bearbeiten = true) {
  return render(<ToastProvider><AnnahmeRechtstexte bearbeiten={bearbeiten} /></ToastProvider>);
}

beforeEach(() => {
  company = { id: 'perl', name: 'Perl Installationen GmbH', addressLine: 'Werkstraße 1, 1100 Wien', belegMailAntwort: 'office@perl.at' };
  updateCompany.mockClear();
  agbSpeichern.mockClear();
});

describe('Annahme per Link: Rechtstexte', () => {
  it('die Belehrung ist das Muster — gespeichert wird es nicht, nur eine Ergänzung; zurücksetzen stellt es wieder her', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const feld = screen.getByLabelText('Rücktrittsbelehrung für Verbraucher') as HTMLTextAreaElement;
    expect(feld.value).toBe(MUSTER_BELEHRUNG);
    expect(screen.queryByRole('button', { name: 'Auf Muster zurücksetzen' })).toBeNull();
    expect(screen.getByText(/\{unternehmer\} wird zu: Perl Installationen GmbH, Werkstraße 1, 1100 Wien, E-Mail: office@perl\.at/)).toBeInTheDocument();
    expect(screen.getByText(/Wortlaut gegen die RIS-Fassung ab 1\.10\.2026 abgleichen/)).toBeInTheDocument();

    await nutzer.type(screen.getByLabelText('Geschäftsbedingungen (Text)'), 'Es gelten unsere AGB.');
    await nutzer.click(screen.getByRole('button', { name: 'Rechtstexte speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { annahmeAgbText: 'Es gelten unsere AGB.', annahmeBelehrung: null }));

    await nutzer.type(feld, ' Ergänzung.');
    await nutzer.click(screen.getByRole('button', { name: 'Rechtstexte speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenLastCalledWith('perl', expect.objectContaining({ annahmeBelehrung: `${MUSTER_BELEHRUNG} Ergänzung.` })));
    await nutzer.click(screen.getByRole('button', { name: 'Auf Muster zurücksetzen' }));
    expect(feld.value).toBe(MUSTER_BELEHRUNG);
  });

  it('das PDF geht als Base64 an die Datenbank; ohne Antwortadresse die Warnung', async () => {
    const nutzer = userEvent.setup();
    company = { ...company, belegMailAntwort: null };
    zeige();
    expect(screen.getByText(/Ohne Antwortadresse unter „Belege per Mail“ geht die Bestätigung an Verbraucher nicht hinaus/)).toBeInTheDocument();
    const datei = new File(['%PDF-1.4'], 'AGB.pdf', { type: 'application/pdf' });
    await nutzer.upload(screen.getByLabelText('Geschäftsbedingungen als PDF auswählen'), datei);
    await waitFor(() => expect(agbSpeichern).toHaveBeenCalledWith('AGB.pdf', btoa('%PDF-1.4')));
    expect(await screen.findByText(/^AGB\.pdf/)).toBeInTheDocument();
  });

  it('wer nicht zur Spitze gehört, liest nur', () => {
    company = { ...company, annahmeAgbText: 'AGB.' };
    zeige(false);
    expect(screen.getByText(/Geschäftsbedingungen hinterlegt\. Rücktrittsbelehrung nach dem Muster\./)).toBeInTheDocument();
    expect(screen.queryByLabelText('Rücktrittsbelehrung für Verbraucher')).toBeNull();
  });
});
