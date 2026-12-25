import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';

/**
 * Sonderurlaub in den Einstellungen (Plan 10.3): gespeichert wird nur, was
 * von der Vorbelegung abweicht, und die Schwelle für den Kürzungsvorschlag.
 */
const updateCompany = vi.fn<(id: string, daten: Record<string, unknown>) => Promise<void>>(async () => undefined);
let firma: Record<string, unknown> = { id: 'perl' };
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'gf', companyId: 'perl', role: 'Geschäftsführung' }, company: firma, reloadCompany: vi.fn(async () => undefined) }),
}));
vi.mock('@/lib/db/company', () => ({ updateCompany: (id: string, d: Record<string, unknown>) => updateCompany(id, d) }));

const { default: SonderurlaubKarte } = await import('@/features/settings/SonderurlaubKarte');

const zeige = () => render(<ToastProvider><SonderurlaubKarte /></ToastProvider>);

beforeEach(() => {
  updateCompany.mockClear();
  firma = { id: 'perl' };
});

describe('Sonderurlaub in den Einstellungen', () => {
  it('ab Werk stehen die Tage des Kollektivvertrags da, und unverändert wird nichts abweichend gespeichert', async () => {
    const nutzer = userEvent.setup();
    zeige();
    expect(screen.getByRole('textbox', { name: /Eheschließung/ })).toHaveValue('3');
    const schwelle = screen.getByRole('textbox', { name: /Kürzung vorschlagen ab/ });
    expect(schwelle).toHaveValue('14');
    // Seit U1 (15.11.2026) die Speicherleiste: ohne Änderung gibt es nichts zu speichern.
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    // Nur die Schwelle geändert — die Tage bleiben ab Werk und werden nicht als Abweichung gespeichert.
    await nutzer.clear(schwelle);
    await nutzer.type(schwelle, '15');
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { freistellungAnlaesse: null, kuerzungAbTagen: 15, arztbesuchNachweis: true }));
  });

  it('eine geänderte Tageszahl wird als Abweichung gespeichert', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const feld = screen.getByRole('textbox', { name: /Wohnungswechsel/ });
    await nutzer.clear(feld);
    await nutzer.type(feld, '3');
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { freistellungAnlaesse: { wohnungswechsel: 3 }, kuerzungAbTagen: 14, arztbesuchNachweis: true }));
  });

  it('der Betrieb verzichtet auf die Arztbestätigung — ab Werk verlangt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const haken = screen.getByRole('switch', { name: /Für Arztbesuche eine Bestätigung verlangen/ });
    expect(haken).toBeChecked();
    await nutzer.click(haken);
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { freistellungAnlaesse: null, kuerzungAbTagen: 14, arztbesuchNachweis: false }));
  });

  it('Unsinn wird nicht gespeichert', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const feld = screen.getByRole('textbox', { name: /Kürzung vorschlagen ab/ });
    await nutzer.clear(feld);
    await nutzer.type(feld, '0');
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/ganze Kalendertage zwischen 1 und 366/)).toBeInTheDocument();
    expect(updateCompany).not.toHaveBeenCalled();
  });

  // Z-9. GEGENPROBE: ohne die eigenen Anlässe gibt es den Knopf nicht.
  it('ein eigener Anlass: mit Tagen und ohne, gespeichert neben den Abweichungen', async () => {
    firma = { id: 'perl', freistellungAnlaesse: { geburt: 3, eigen_ab12: { name: 'Hochzeit eines Kindes', tage: 1 } } };
    const nutzer = userEvent.setup();
    zeige();
    expect(screen.getByRole('textbox', { name: 'Eigener Anlass' })).toHaveValue('Hochzeit eines Kindes');
    await nutzer.click(screen.getByRole('button', { name: 'Eigenen Anlass hinzufügen' }));
    const speichern = screen.getByRole('button', { name: 'Speichern' });
    await nutzer.click(speichern);
    expect(await screen.findByText(/Bezeichnung mit 3 bis 80 Zeichen/)).toBeInTheDocument();
    const neu = screen.getAllByRole('textbox', { name: 'Eigener Anlass' })[1];
    await nutzer.type(neu, 'hochzeit eines kindes');
    await nutzer.click(speichern);
    expect(await screen.findByText('„hochzeit eines kindes“ gibt es schon.')).toBeInTheDocument();
    expect(updateCompany).not.toHaveBeenCalled();
    await nutzer.clear(neu);
    await nutzer.type(neu, 'Blutspende');
    await nutzer.click(speichern);
    await waitFor(() => expect(updateCompany).toHaveBeenCalledTimes(1));
    const anlaesse = updateCompany.mock.calls[0][1].freistellungAnlaesse as Record<string, unknown>;
    const schluessel = Object.keys(anlaesse).find((k) => k.startsWith('eigen_') && k !== 'eigen_ab12')!;
    expect(schluessel).toMatch(/^eigen_[a-z0-9]{4,32}$/);
    expect(anlaesse).toEqual({
      geburt: 3, eigen_ab12: { name: 'Hochzeit eines Kindes', tage: 1 }, [schluessel]: { name: 'Blutspende' },
    });
  });

  it('entfernt einen eigenen Anlass wieder', async () => {
    firma = { id: 'perl', freistellungAnlaesse: { eigen_ab12: { name: 'Blutspende' } } };
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Blutspende entfernen' }));
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledWith('perl', { freistellungAnlaesse: null, kuerzungAbTagen: 14, arztbesuchNachweis: true }));
  });

  it('zeigt die gespeicherten Abweichungen des Betriebs', () => {
    firma = { id: 'perl', freistellungAnlaesse: { geburt: 3 }, kuerzungAbTagen: 21 };
    zeige();
    expect(screen.getByRole('textbox', { name: /Geburt/ })).toHaveValue('3');
    expect(screen.getByRole('textbox', { name: /Kürzung vorschlagen ab/ })).toHaveValue('21');
  });
});
