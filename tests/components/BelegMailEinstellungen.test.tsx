import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';

/**
 * BELEGE PER MAIL, EINSTELLUNG — UNGESPEICHERTES BLEIBT STEHEN (Prüfung
 * 24.12.2026). Die Karte steht neben den Rechtstexten der Annahme; speichert
 * dort jemand oder lädt das PDF hoch, kommt der Betrieb als neues Objekt an.
 * Gegenprobe (gesehen): mit `useEffect(uebernehmen, [company])` sprang die
 * getippte Adresse auf den gespeicherten Stand zurück — rot.
 */
let company: Record<string, unknown> = {};
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'gf', companyId: 'perl', role: 'Geschäftsführung' }, company, reloadCompany: vi.fn() }),
}));
vi.mock('@/lib/db/company', () => ({ updateCompany: vi.fn(async () => undefined) }));

const { default: BelegMailEinstellungen } = await import('@/features/settings/BelegMailEinstellungen');
const karte = () => <ToastProvider><BelegMailEinstellungen bearbeiten /></ToastProvider>;

beforeEach(() => { company = { id: 'perl', name: 'Perl', belegMailAntwort: 'alt@perl.at' }; });

describe('Belege per Mail: Einstellung', () => {
  it('ein neu geladener Betrieb mit derselben Adresse wirft die getippte nicht weg', async () => {
    const nutzer = userEvent.setup();
    const { rerender } = render(karte());
    const feld = screen.getByLabelText(/Antwortadresse/);
    await nutzer.clear(feld);
    await nutzer.type(feld, 'neu@perl.at');
    company = { ...company, annahmeAgbText: 'AGB.' };
    rerender(karte());
    expect(screen.getByLabelText(/Antwortadresse/)).toHaveValue('neu@perl.at');
  });

  it('bleibt gleich: eine anderswo geänderte Adresse kommt an', async () => {
    const { rerender } = render(karte());
    expect(screen.getByLabelText(/Antwortadresse/)).toHaveValue('alt@perl.at');
    company = { ...company, belegMailAntwort: 'kollegin@perl.at' };
    rerender(karte());
    await waitFor(() => expect(screen.getByLabelText(/Antwortadresse/)).toHaveValue('kollegin@perl.at'));
  });
});
