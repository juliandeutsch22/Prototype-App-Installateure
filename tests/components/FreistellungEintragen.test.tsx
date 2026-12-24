import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, Company, Freistellung } from '@/types';

/**
 * SONDERURLAUB FÜR JEMANDEN EINTRAGEN (Z-9): der Handgriff in der Karte
 * „Sonderurlaub und Arztbesuche bestätigen“.
 *
 * GEGENPROBE: ohne den Handgriff gibt es den Knopf nicht, und ein Eintrag
 * für vergangene Tage steht nirgends zum Zurücknehmen.
 */
let bestaetigt: Freistellung[] = [];
let frueher: Freistellung[] = [];
const eintragen = vi.fn<(d: Record<string, unknown>) => Promise<Record<string, unknown>>>(async () => ({ id: 'n1', status: 'Bestätigt', angelegt: 2, uebersprungen: 0, entfernt: 0, nachweis: null }));
vi.mock('@/lib/db/freistellungen', () => ({
  listOffeneFreistellungen: vi.fn(async () => []),
  listBestaetigteFreistellungenAb: vi.fn(async () => bestaetigt),
  listFreistellungenVon: vi.fn(async (_b: string, ids: string[]) => (ids.length ? frueher : [])),
  freistellungEintragen: (d: Record<string, unknown>) => eintragen(d),
  freistellungEntscheiden: vi.fn(),
  nachweisAdresse: vi.fn(),
  nachweiseAufraeumen: vi.fn(async () => 0),
  arztbesuchVorschlag: vi.fn(),
}));
const person = (uid: string, name: string, rest: Partial<AppUser> = {}): AppUser => ({
  id: uid, companyId: 'perl', uid, name, email: `${uid}@perl.at`, role: 'Mitarbeiter',
  workDays: [1, 2, 3, 4, 5], weeklyTargetHours: 40, ...rest,
});
const leute = [
  person('b1', 'Petra Perl', { role: 'Buchhaltung' }), person('m1', 'Max Mustermann'),
  person('m2', 'Alt Abgemeldet', { active: false }),
];
vi.mock('@/lib/db/users', () => ({ listUsers: vi.fn(async () => leute) }));
vi.mock('@/lib/db/timeEntries', () => ({ eintraegeUmDenTag: vi.fn(async () => []) }));

const { default: FreistellungenBestaetigen } = await import('@/features/vacations/FreistellungenBestaetigen');
const firma: Company = { id: 'perl', name: 'Perl', freistellungAnlaesse: { eigen_ab12: { name: 'Hochzeit eines Kindes', tage: 1 } } };
const zeige = (role: AppUser['role'] = 'Buchhaltung') => render(
  <MemoryRouter><ToastProvider>
    <FreistellungenBestaetigen user={{ uid: 'b1', companyId: 'perl', role }} company={firma} />
  </ToastProvider></MemoryRouter>,
);
const oeffnen = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Für jemanden eintragen' }));
  return screen.findByRole('dialog', { name: 'Für jemanden eintragen' });
};
const waehle = async (d: HTMLElement, feld: RegExp | string, wert: string) =>
  userEvent.selectOptions(within(d).getByLabelText(feld), wert);
const datum = (d: HTMLElement, feld: RegExp | string, wert: string) =>
  fireEvent.change(within(d).getByLabelText(feld), { target: { value: wert } });

beforeEach(() => { bestaetigt = []; frueher = []; eintragen.mockClear(); });
afterEach(async () => {
  // Der Entwurf überlebt das Fenster — jeder Fall beginnt leer.
  const ab = screen.queryByRole('button', { name: 'Abbrechen' });
  if (ab) await userEvent.click(ab);
});

describe('Für jemanden eintragen', () => {
  it('der Todesfall: zwei Tage, in einem Schritt', async () => {
    zeige();
    const d = await oeffnen();
    // Nie für sich selbst; ein deaktiviertes Konto steht zuletzt.
    expect(within(within(d).getByLabelText(/^Mitarbeiter/)).getAllByRole('option').map((o) => o.textContent))
      .toEqual(['— wählen —', 'Max Mustermann', 'Alt Abgemeldet (deaktiviert)']);
    await waehle(d, /^Mitarbeiter/, 'm1');
    await waehle(d, /^Anlass/, 'tod_eltern');
    datum(d, /^Tag des Ereignisses/, '2026-03-01');
    datum(d, /^Von/, '2026-03-02');
    datum(d, /^Bis/, '2026-03-03');
    await userEvent.click(within(d).getByRole('checkbox', { name: 'Nachweis geprüft' }));
    await userEvent.click(within(d).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(eintragen).toHaveBeenCalledTimes(1));
    expect(eintragen.mock.calls[0][0]).toMatchObject({
      userId: 'm1', art: 'dienstverhinderung', anlass: 'tod_eltern', ereignisDatum: '2026-03-01',
      von: '2026-03-02', bis: '2026-03-03', zeitVon: null, nachweisGeprueft: true, ueberKontingent: null, kuerzung: [],
    });
    expect(await screen.findByText('Max Mustermann: 2 Tage eingetragen')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Für jemanden eintragen' })).toBeNull();
  });

  it('über dem Kontingent erst nach der Wahl — auch beim eigenen Anlass des Betriebs', async () => {
    zeige();
    const d = await oeffnen();
    await waehle(d, /^Mitarbeiter/, 'm1');
    await waehle(d, /^Anlass/, 'eigen_ab12');
    datum(d, /^Tag des Ereignisses/, '2026-03-02');
    datum(d, /^Von/, '2026-03-02');
    datum(d, /^Bis/, '2026-03-03');
    await userEvent.click(within(d).getByRole('button', { name: 'Eintragen' }));
    expect(await within(d).findByText('Bitte wählen, wie die Tage über dem Kontingent gebucht werden.')).toBeInTheDocument();
    expect(eintragen).not.toHaveBeenCalled();
    await userEvent.click(within(d).getByRole('radio', { name: /Als Sonderurlaub bestätigen/ }));
    await userEvent.type(within(d).getByLabelText(/Grund für die Tage darüber/), 'Anreise');
    await userEvent.click(within(d).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(eintragen).toHaveBeenCalledTimes(1));
    expect(eintragen.mock.calls[0][0]).toMatchObject({ anlass: 'eigen_ab12', ueberKontingent: 'sonderurlaub', ueberGrund: 'Anreise' });
  });

  it('die bezahlte Freistellung: kein Ereignis, kein Kontingent, kein Nachweis', async () => {
    zeige();
    const d = await oeffnen();
    await waehle(d, /^Mitarbeiter/, 'm2');
    await waehle(d, /^Anlass/, 'bezahlte_freistellung');
    expect(within(d).queryByLabelText(/^Tag des Ereignisses/)).toBeNull();
    expect(within(d).queryByRole('checkbox', { name: 'Nachweis geprüft' })).toBeNull();
    datum(d, /^Von/, '2026-03-02');
    datum(d, /^Bis/, '2026-03-27');
    await userEvent.click(within(d).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(eintragen).toHaveBeenCalledTimes(1));
    expect(eintragen.mock.calls[0][0]).toMatchObject({ userId: 'm2', anlass: 'bezahlte_freistellung', ereignisDatum: '2026-03-02', ueberKontingent: null });
  });

  it('ein Arztbesuch braucht die Arztbestätigung; ohne eigene Zeit rechnet die Datenbank', async () => {
    zeige();
    const d = await oeffnen();
    await waehle(d, /^Mitarbeiter/, 'm1');
    await waehle(d, /^Art/, 'arztbesuch');
    datum(d, /^Tag/, '2026-03-04');
    await userEvent.click(within(d).getByRole('button', { name: 'Eintragen' }));
    expect(await within(d).findByText(/verlangt für Arztbesuche eine Bestätigung/)).toBeInTheDocument();
    await userEvent.click(within(d).getByRole('checkbox', { name: 'Arztbestätigung geprüft' }));
    await userEvent.click(within(d).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(eintragen).toHaveBeenCalledTimes(1));
    expect(eintragen.mock.calls[0][0]).toMatchObject({
      art: 'dienstverhinderung', anlass: 'arztbesuch', von: '2026-03-04', bis: '2026-03-04', zeitVon: '08:00', zeitBis: '10:00', angerechnetMin: null,
    });
  });

  it('unbezahlten Urlaub trägt nur die Spitze ein — mit dem Vorschlag zur Kürzung', async () => {
    const { unmount } = zeige();
    let d = await oeffnen();
    expect(within(d).queryByRole('option', { name: 'Unbezahlter Urlaub' })).toBeNull();
    unmount();
    zeige('Geschäftsführung');
    d = await oeffnen();
    await waehle(d, /^Mitarbeiter/, 'm1');
    await waehle(d, /^Art/, 'unbezahlt');
    datum(d, /^Von/, '2026-05-01');
    datum(d, /^Bis/, '2026-05-31');
    expect(within(d).getByText(/Wegen des unbezahlten Urlaubs von 31 Tagen/)).toBeInTheDocument();
    const tage = within(d).getByLabelText('um Tage');
    await userEvent.clear(tage);
    await userEvent.type(tage, '2');
    await userEvent.click(within(d).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(eintragen).toHaveBeenCalledTimes(1));
    expect(eintragen.mock.calls[0][0]).toMatchObject({ art: 'unbezahlt', anlass: null, kuerzung: [{ urlaubsjahr: 2026, tage: 2 }] });
  });
});

describe('Ein Irrtum lässt sich zurücknehmen', () => {
  const f = (id: string, rest: Partial<Freistellung>): Freistellung => ({
    id, companyId: 'perl', userId: 'm1', userName: 'Max Mustermann', art: 'dienstverhinderung', anlass: 'tod_eltern',
    von: '2020-03-02', bis: '2020-03-03', status: 'Bestätigt', bestaetigtVonName: 'Petra Perl', ...rest,
  });

  it('Eintrag des Büros für vergangene Tage steht da, ein vergangener Antrag wie bisher nicht', async () => {
    bestaetigt = [f('a', { vomBuero: true }), f('b', { userName: 'Bert Berger' })];
    zeige();
    expect(await screen.findByText('Vom Büro eingetragen, schon vorbei')).toBeInTheDocument();
    expect(screen.getByText('Eingetragen von Petra Perl')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Zurücknehmen' })).toHaveLength(1);
    expect(screen.queryByText(/Bert Berger/)).toBeNull();
    expect(screen.queryByText('Bestätigt, noch nicht vorbei')).toBeNull();
  });
});

describe('Was die Person sieht', () => {
  it('„Eingetragen von“ in der Zeile, „Vom Büro eingetragen“ im Verlauf — ein eigener Antrag wie bisher', async () => {
    const { default: FreistellungListe } = await import('@/features/vacations/FreistellungListe');
    const basis: Freistellung = {
      id: 'a', companyId: 'perl', userId: 'm1', userName: 'Max Mustermann', art: 'dienstverhinderung', anlass: 'tod_eltern',
      von: '2026-03-02', bis: '2026-03-03', status: 'Bestätigt', entschiedenVonName: 'Petra Perl', bestaetigtVonName: 'Petra Perl',
    };
    render(<MemoryRouter><ToastProvider>
      <FreistellungListe
        companyId="perl" uid="m1" onGeaendert={() => undefined}
        antraege={[{ ...basis, vomBuero: true }, { ...basis, id: 'b', von: '2026-05-04', bis: '2026-05-04' }]}
      />
    </ToastProvider></MemoryRouter>);
    expect(screen.getByText('Eingetragen von Petra Perl')).toBeInTheDocument();
    expect(screen.getByText('Bestätigt von Petra Perl')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /02\.03\.2026.*Verlauf anzeigen/ }));
    const d = await screen.findByRole('dialog');
    expect(within(d).getByText('Vom Büro eingetragen')).toBeInTheDocument();
    expect(within(d).queryByText('Beantragt')).toBeNull();
  });
});
