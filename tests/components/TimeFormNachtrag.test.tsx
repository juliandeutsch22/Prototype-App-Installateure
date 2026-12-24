import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';

/**
 * NACHTRAGEN IM ABGESCHLOSSENEN MONAT (Z-6, Durchsicht 23.11.2026).
 *
 * Wer einen vergessenen Oktobertag buchte, bekam eine Abweisung, die auf den
 * Korrekturantrag verwies — den es für eine fehlende Buchung nicht gab, und
 * die Eingabe war verloren. Jetzt geht dieselbe Maske als Nachtrag ans Büro.
 */
const anlegen = vi.fn<(...a: unknown[]) => Promise<string>>(async () => 'confirmed');
const beantragen = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
let amTag: unknown[] = [];
vi.mock('@/lib/db/timeEntries', () => ({
  createTimeEntryOhneEmpfang: (...a: unknown[]) => anlegen(...a),
  updateTimeEntryOhneEmpfang: vi.fn(async () => 'confirmed'),
  eintraegeUmDenTag: async () => amTag,
  listOwnEntriesInRange: async () => [],
  zeitEinfuegen: vi.fn(),
  DuplicateEntryError: class extends Error {},
}));
vi.mock('@/lib/db/zeitkorrekturen', () => ({ zeitNachtragBeantragen: (...a: unknown[]) => beantragen(...a) }));
vi.mock('@/components/BaustellenSelect', () => ({ default: () => null }));

const authWert = {
  user: { uid: 'u1', email: 'x@y.at', name: 'Max Muster', role: 'Mitarbeiter' as const, companyId: 'perl', docId: 'u1' },
  company: { id: 'perl', name: 'Perl', modules: {} as Record<string, boolean> },
  loading: false, error: null,
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));
const { default: TimeForm } = await import('@/features/time/TimeForm');

const ZU = new Set(['2026-10']);
function zeichne(p: Partial<Parameters<typeof TimeForm>[0]> = {}) {
  render(<MemoryRouter><ToastProvider>
    <TimeForm baustelleFrei abgeschlossen={ZU} vorbelegung={{ date: '2026-10-15', startTime: '07:00', endTime: '15:30' }} onSaved={vi.fn()} {...p} />
  </ToastProvider></MemoryRouter>);
}
beforeEach(() => { vi.clearAllMocks(); amTag = []; authWert.company.modules = { zeiterfassung: true, 'zeiterfassung.korrekturantraege': true }; });

describe('Maske im abgeschlossenen Monat', () => {
  it('beantragt den Nachtrag mit den eingegebenen Zeiten statt zu buchen', async () => {
    zeichne();
    expect(await screen.findByText(/Der Monat 10\/2026 ist abgeschlossen/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Warum wird nachgetragen/), 'Tag vergessen');
    await userEvent.click(screen.getByRole('button', { name: 'Nachtrag beantragen' }));
    await waitFor(() => expect(beantragen).toHaveBeenCalledTimes(1));
    const [antrag, buchung, werte, grund] = beantragen.mock.calls[0] as unknown as [string, string, Record<string, unknown>, string];
    expect(antrag).not.toBe(buchung);
    expect(werte).toMatchObject({ date: '2026-10-15', status: 'Anwesend', startTime: '07:00', endTime: '15:30', breakDuration: 30 });
    expect(grund).toBe('Tag vergessen');
    expect(anlegen).not.toHaveBeenCalled();
    expect(await screen.findByText('Nachtrag beim Büro angefragt')).toBeInTheDocument();
  });

  it('kam die Antwort nicht an, geht beim zweiten Mal derselbe Antrag hinaus', async () => {
    beantragen.mockRejectedValueOnce(new Error('Keine Verbindung'));
    zeichne();
    await userEvent.type(await screen.findByLabelText(/Warum wird nachgetragen/), 'Tag vergessen');
    await userEvent.click(screen.getByRole('button', { name: 'Nachtrag beantragen' }));
    await waitFor(() => expect(beantragen).toHaveBeenCalledTimes(1));
    await userEvent.click(await screen.findByRole('button', { name: 'Nachtrag beantragen' }));
    await waitFor(() => expect(beantragen).toHaveBeenCalledTimes(2));
    expect(beantragen.mock.calls[1].slice(0, 2)).toEqual(beantragen.mock.calls[0].slice(0, 2));
  });

  it('ohne das Modul Korrekturanträge steht nur, dass das Büro den Monat öffnet', async () => {
    authWert.company.modules = { zeiterfassung: true, 'zeiterfassung.korrekturantraege': false };
    zeichne();
    expect(await screen.findByText(/Das Büro kann ihn wieder öffnen/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Warum wird nachgetragen/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Zeit buchen' })).toBeInTheDocument();
  });

  it('bleibt gleich: im offenen Monat wird gebucht', async () => {
    zeichne({ vorbelegung: { date: '2026-11-03', startTime: '07:00', endTime: '15:30' } });
    expect(screen.queryByText(/ist abgeschlossen/)).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Zeit buchen' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalledTimes(1));
    expect(beantragen).not.toHaveBeenCalled();
  });
});

describe('Das Büro bucht den Nachtrag mit derselben Maske', () => {
  it('auf die Person des Antrags, mit deren Angaben', async () => {
    const speichernMit = vi.fn<(w: Record<string, unknown>) => Promise<void>>(async () => undefined);
    const person = { uid: 'ma', name: 'Moni', role: 'Mitarbeiter', companyId: 'perl', docId: 'ma', email: '' } as never;
    zeichne({
      staff: [person], besitzerProfil: person, abgeschlossen: undefined, knopf: 'Nachtrag buchen', speichernMit: speichernMit as never,
      vorbelegung: { date: '2026-10-15', startTime: '08:00', endTime: '12:00', breakDuration: 0, userId: 'ma' },
    });
    expect((screen.getByLabelText(/^Mitarbeiter/) as HTMLSelectElement).value).toBe('ma');
    await userEvent.click(await screen.findByRole('button', { name: 'Nachtrag buchen' }));
    await waitFor(() => expect(speichernMit).toHaveBeenCalledTimes(1));
    expect(speichernMit.mock.calls[0][0]).toMatchObject({ date: '2026-10-15', startTime: '08:00', endTime: '12:00' });
  });
});
