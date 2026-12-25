/** Das Austrittsblatt aus der Akte (E-B13): es sammelt alle Angaben — oder entsteht gar nicht. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, Company } from '@/types';

const db = {
  zeitkontoSaldo: vi.fn(async () => ({ saldoH: 12.5, hasConfig: true, daysWithoutEntry: 0 })),
  zeitkontoFrueher: vi.fn(async () => [{ userId: 'u1', austritt: '2026-06-30', saldoH: 8.5 }]),
  listZeitkontoBuchungen: vi.fn(async () => [
    { id: 'b1', tag: '2026-07-15', minuten: -600, art: 'ausbezahlt' }, { id: 'b2', tag: '2026-11-15', minuten: -60, art: 'ausbezahlt' },
  ]),
  austrittFolgen: vi.fn(async () => ({ buchungen: [], urlaub: [], krank: [], freistellungen: [], korrekturen: 0, einsaetze: { anzahl: 0, von: null, bis: null }, sitzung: null })),
};
vi.mock('@/lib/db/zeitkonto', () => ({
  zeitkontoSaldo: () => db.zeitkontoSaldo(), zeitkontoFrueher: () => db.zeitkontoFrueher(),
  listZeitkontoBuchungen: () => db.listZeitkontoBuchungen(), austrittFolgen: () => db.austrittFolgen(),
}));
vi.mock('@/features/vacations/urlaubsGrundlage', () => ({
  urlaubsGrundlage: async (_: unknown, regel: unknown) => ({ genehmigt: [], anpassungen: [], hinweise: [], regel }),
}));
const speichern = vi.fn<(name: string) => void>();
let inhalt: Array<{ titel: string; zeilen: string[][] }> = [];
vi.mock('@/features/users/austrittsblattPdf', async () => ({
  ...(await vi.importActual<object>('@/features/users/austrittsblatt')),
  austrittsblattPdf: (_: unknown, a: typeof inhalt) => { inhalt = a; return { save: speichern }; },
}));
const { default: AustrittsblattKnopf } = await import('@/features/users/AustrittsblattKnopf');

const person = {
  id: 'u1', uid: 'u1', companyId: 'c', name: 'Anna Berger', role: 'Mitarbeiter', active: false, yearlyVacationDays: 25, workDays: [1, 2, 3, 4, 5],
  appStartDate: '2025-01-01', eintritt: '2025-01-01', austritt: '2026-06-30',
} as AppUser & { austritt: string };
const zeige = (naechsterStart?: string) => render(
  <ToastProvider><AustrittsblattKnopf person={person} company={{ id: 'c', name: 'Firma' } as Company} naechsterStart={naechsterStart} /></ToastProvider>,
);
const klick = () => userEvent.click(screen.getByRole('button', { name: 'Austrittsblatt (PDF)' }));
const zeitkonto = () => inhalt.find((a) => a.titel === 'Zeitkonto')!.zeilen;
beforeEach(() => { inhalt = []; speichern.mockClear(); Object.values(db).forEach((f) => f.mockClear()); });

describe('Austrittsblatt erzeugen', () => {
  it('mit Zeitkonto, Auszahlungen, Urlaub und dem, was offen ist', async () => {
    zeige();
    await klick();
    await waitFor(() => expect(speichern).toHaveBeenCalledWith('Austrittsblatt_Anna_Berger_2026-06-30.pdf'));
    expect(inhalt.map((a) => a.titel)).toEqual(['Dienstverhältnis', 'Zeitkonto', 'Urlaub', 'Nach dem Austritt noch offen']);
    expect(zeitkonto().map(([a, b]) => [a, b])).toEqual([
      ['Stand am 30.06.2026', '23:30 Std.'], ['Auszahlung am 15.07.2026', '-10:00 Std.'], ['Auszahlung am 15.11.2026', '-01:00 Std.'], ['Verbleibt', '12:30 Std.'],
    ]);
  });

  it('kommt eine Angabe nicht, gibt es kein Blatt', async () => {
    db.listZeitkontoBuchungen.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige();
    await klick();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Austrittsblatt (PDF)' })).toBeEnabled());
    expect(speichern).not.toHaveBeenCalled();
    expect(screen.queryByText('Austrittsblatt erstellt')).toBeNull();
  });

  it('eines früheren Dienstverhältnisses nimmt dessen Stand und nur dessen Auszahlungen', async () => {
    zeige('2026-10-01');
    await klick();
    await waitFor(() => expect(speichern).toHaveBeenCalled());
    expect(zeitkonto()).toEqual([['Stand am 30.06.2026', '18:30 Std.'], ['Auszahlung am 15.07.2026', '-10:00 Std.'], ['Verbleibt', '08:30 Std.']]);
    expect(db.austrittFolgen).not.toHaveBeenCalled();
    expect(db.zeitkontoSaldo).not.toHaveBeenCalled();
  });
});
