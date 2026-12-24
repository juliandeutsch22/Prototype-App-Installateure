import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import type { AppUser, Company } from '@/types';

/**
 * Abmelden, während noch Buchungen im Ausgangsfach liegen (Prüflauf
 * 25.09.2026, P1-05).
 *
 * Eine Vormerkung geht nur mit der Sitzung ihres Besitzers hinaus. Wer sich
 * abmeldet, lässt sie auf dem Gerät zurück — auf dem Baustellen-Tablet, auf
 * dem sich gleich der Kollege anmeldet, womöglich für immer. Die Hülle fragt
 * deshalb nach, aber NUR dann: ohne offene Vormerkung meldet der Knopf ab wie
 * bisher, ohne zusätzlichen Klick.
 */

const NUTZER = {
  uid: 'm1', companyId: 'perl', name: 'Max Mustermann',
  role: 'Mitarbeiter', email: 'max@perl.at',
} as AppUser;
const betrieb = { id: 'perl', name: 'Perl Installationen' } as Company;
const signOut = vi.fn(async () => undefined);

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: NUTZER, company: betrieb, signOut }),
}));
vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: NUTZER, company: betrieb, signOut }),
}));
vi.mock('@/lib/db/offenePosten', () => ({
  ladeOffenePosten: async () => undefined,
}));
const offeneVormerkungen = vi.fn<(a0: string | undefined) => Promise<number>>(async () => 0);
vi.mock('@/lib/db/pg/ohneEmpfang', () => ({
  offeneVormerkungen: (uid?: string) => offeneVormerkungen(uid),
}));

/*
  P-1 (Durchsicht 23.11.2026): nicht angekommene Scheine samt Unterschriften
  bleiben nach dem Abmelden auf dem Gerät — dieselbe Nachfrage wie fürs Fach.
*/
const gesichertAnzahl = vi.fn<(a0: string) => Promise<number>>(async () => 0);
vi.mock('@/lib/scheinSicherung', () => ({
  gesichertAnzahl: (uid: string) => gesichertAnzahl(uid),
  // K-6: die Erinnerung der Hülle — hier ohne Fälle.
  aufraeumenUndErinnern: async () => ({ erinnern: [], entfernt: [] }),
  ERINNERN_AB_TAGEN: 7,
  HOECHSTENS_TAGE: 30,
}));

const { default: Layout } = await import('@/app/Layout');

function Ort() {
  return <p data-testid="ort">{useLocation().pathname}</p>;
}

function zeige() {
  return render(
    <MemoryRouter>
      <Layout>
        <p>Inhalt</p>
        <Routes><Route path="*" element={<Ort />} /></Routes>
      </Layout>
    </MemoryRouter>,
  );
}

function seitenleiste() {
  return within(screen.getAllByRole('complementary')[0] ?? document.body);
}

beforeEach(() => {
  signOut.mockClear();
  offeneVormerkungen.mockReset().mockResolvedValue(0);
  gesichertAnzahl.mockReset().mockResolvedValue(0);
});

describe('Abmelden mit ungesendeten Buchungen', () => {
  it('meldet ohne offene Vormerkung sofort ab — keine Nachfrage', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Gezählt wird nur, was dem angemeldeten Konto gehört.
    expect(offeneVormerkungen).toHaveBeenCalledWith('m1');
  });

  it('warnt, solange eigene Buchungen im Fach liegen, und meldet erst auf Wunsch ab', async () => {
    offeneVormerkungen.mockResolvedValue(2);
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('2 Vorgänge liegen noch ungesendet auf diesem Gerät (Zeitbuchung, Anforderung oder Handwerksschein)');
    expect(dialog).toHaveTextContent('Nach dem Abmelden gehen sie erst hinaus, wenn du dich auf diesem Gerät wieder anmeldest.');
    expect(signOut).not.toHaveBeenCalled();

    await nutzer.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(signOut).not.toHaveBeenCalled();

    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    await nutzer.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Trotzdem abmelden' }),
    );
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });
});

/*
  GEGENPROBE (gesehen): ohne `gesichertAnzahl` in `Layout.abmelden` meldet
  der Knopf sofort ab — der erste Fall unten ist dann rot.
*/
describe('Abmelden mit nicht angekommenen Scheinen (P-1)', () => {
  it('fragt nach, solange ein gesicherter Schein dieses Kontos auf dem Gerät liegt', async () => {
    gesichertAnzahl.mockResolvedValue(1);
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Ein Handwerksschein, den der Server nicht angenommen hat, liegt samt Unterschriften nur auf diesem Gerät. Nach dem Abmelden siehst du ihn erst wieder, wenn du dich hier anmeldest.');
    expect(dialog).not.toHaveTextContent('ungesendet');
    expect(signOut).not.toHaveBeenCalled();
    expect(gesichertAnzahl).toHaveBeenCalledWith('m1');
    await nutzer.click(within(dialog).getByRole('button', { name: 'Trotzdem abmelden' }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it('nennt beides, wenn auch Vorgänge im Fach liegen', async () => {
    offeneVormerkungen.mockResolvedValue(1);
    gesichertAnzahl.mockResolvedValue(2);
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Ein Vorgang liegt noch ungesendet');
    expect(dialog).toHaveTextContent('2 Handwerksscheine, die der Server nicht angenommen hat, liegen');
  });
});

/*
  K-6 (29.11.2026): der sichere Weg zuerst — „Zuerst als PDF ausgeben“ führt
  zu „Nicht angekommen“, statt abzumelden. GEGENPROBE (gesehen): ohne den
  Knopf im Dialog von `Layout` ist der erste Fall rot.
*/
describe('Abmelden: zuerst als PDF ausgeben (K-6)', () => {
  it('liegt ein gesicherter Schein auf dem Gerät, führt der Knopf zu den Scheinen und meldet nicht ab', async () => {
    gesichertAnzahl.mockResolvedValue(1);
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    const dialog = await screen.findByRole('dialog');
    await nutzer.click(within(dialog).getByRole('button', { name: 'Zuerst als PDF ausgeben' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('ort')).toHaveTextContent('/worksheets');
    expect(signOut).not.toHaveBeenCalled();
  });

  it('bleibt gleich: liegen nur Vorgänge im Fach, gibt es den Knopf nicht', async () => {
    offeneVormerkungen.mockResolvedValue(1);
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Zuerst als PDF ausgeben' })).toBeNull();
  });
});

/*
  Durchsicht Dezember 2026, Fund 4: der begonnene Schein liegt auf dem Gerät
  und geht beim Abmelden — das steht vorher da. GEGENPROBE (gesehen): ohne die
  Zählung in `Layout.abmelden` meldet der Knopf sofort ab.
*/
describe('Abmelden mit einem begonnenen Handwerksschein', () => {
  const schein = {
    id: 'b1', zeit: 1, scheinId: null, fall: null, ersetzt: null, projectNumber: 'B-001', datum: '2026-12-24',
    notizen: 'Ventil klemmt', material: [], zeiten: [], selbst: [], weg: [], abgeglichen: true,
  };
  afterEach(() => localStorage.clear());

  it('sagt, dass das Abmelden die Eingaben löscht', async () => {
    localStorage.setItem('senklot.scheinBegonnen.perl.m1', JSON.stringify([schein]));
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Ein begonnener Handwerksschein ist noch nicht gespeichert. Diese Eingaben löscht das Abmelden.');
    expect(dialog).not.toHaveTextContent('Noch nicht gesendet');
    expect(signOut).not.toHaveBeenCalled();
  });

  it('bleibt gleich: der begonnene Schein eines anderen Kontos hält niemanden auf', async () => {
    localStorage.setItem('senklot.scheinBegonnen.perl.m2', JSON.stringify([schein]));
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(seitenleiste().getAllByRole('button', { name: 'Abmelden' })[0]);
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });
});
