/** „Wegzeit zählt zur Arbeitszeit“ in den Einstellungen (Z-14): Beginn ist Pflicht, die Folge steht da, bevor jemand bestätigt. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import type { Company } from '@/types';

const umstellen = vi.fn<(d: { zaehlt: boolean; ab: string; nurPruefen?: boolean }) => Promise<{ buchungen: number; personen: number }>>(async () => ({ buchungen: 3, personen: 2 }));
vi.mock('@/lib/db/zeitkonto', () => ({ wegzeitUmstellen: (d: { zaehlt: boolean; ab: string }) => umstellen(d) }));
let company: Partial<Company>;
const reloadCompany = vi.fn(async () => {});
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: { companyId: 'c' }, company, reloadCompany }) }));
const { default: WegzeitKarte } = await import('@/features/settings/WegzeitKarte');

const zeige = () => render(<ToastProvider><WegzeitKarte /></ToastProvider>);
const schalter = () => screen.getByRole('switch', { name: /^Wegzeit zählt zur Arbeitszeit/ });
const speichern = (n: ReturnType<typeof userEvent.setup>) => n.click(screen.getByRole('button', { name: 'Speichern' }));
beforeEach(() => { umstellen.mockClear(); reloadCompany.mockClear(); company = { id: 'c' }; });

describe('Einstellung Wegzeit', () => {
  it('ist ab Werk aus und fragt nach nichts', () => {
    zeige();
    expect(schalter()).not.toBeChecked();
    expect(screen.queryByLabelText('Gilt ab')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
  });

  it('ohne „Gilt ab“ wird nichts gespeichert; mit Tag nennt die Rückfrage, was sich ändert', async () => {
    const n = userEvent.setup();
    zeige();
    await n.click(schalter());
    await speichern(n);
    expect(await screen.findByText('Bitte angeben, ab wann es gilt.')).toBeInTheDocument();
    expect(umstellen).not.toHaveBeenCalled();
    await n.type(screen.getByLabelText('Gilt ab'), '2027-01-01');
    await speichern(n);
    const dialog = await screen.findByRole('dialog', { name: 'Wegzeit ab 01.01.2027 als Arbeitszeit zählen?' });
    expect(dialog).toHaveTextContent('3 schon eingetragene Zeiten von 2 Personen zählen danach mehr. Zeiten davor bleiben, wie sie sind.');
    expect(umstellen.mock.calls).toEqual([[{ zaehlt: true, ab: '2027-01-01', nurPruefen: true }]]);
    await n.click(within(dialog).getByRole('button', { name: 'Umstellen' }));
    await waitFor(() => expect(reloadCompany).toHaveBeenCalled());
    expect(umstellen).toHaveBeenLastCalledWith({ zaehlt: true, ab: '2027-01-01' });
  });

  it('sagt den Grund, wenn der Monat schon abgeschlossen ist', async () => {
    umstellen.mockRejectedValueOnce(new Error('Der Monat 11/2026 ist abgeschlossen — frühestens möglich ist der 01.12.2026'));
    const n = userEvent.setup();
    zeige();
    await n.click(schalter());
    await n.type(screen.getByLabelText('Gilt ab'), '2026-11-15');
    await speichern(n);
    expect(await screen.findByText(/frühestens möglich ist der 01\.12\.2026/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('eine bevorstehende Umstellung nimmt man am selben Tag zurück', async () => {
    company = { id: 'c', wegzeitVerlauf: [{ ab: '2999-01-01', zaehlt: true }] };
    const n = userEvent.setup();
    zeige();
    expect(screen.getByText('Ab 01.01.2999 zählt sie zur Arbeitszeit.')).toBeInTheDocument();
    await n.click(schalter());
    expect(screen.getByLabelText('Gilt ab')).toHaveValue('2999-01-01');
  });
});
