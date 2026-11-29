import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
}));

const { default: Layout } = await import('@/app/Layout');

function zeige() {
  return render(
    <MemoryRouter>
      <Layout>
        <p>Inhalt</p>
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
    expect(dialog).toHaveTextContent('Ein Handwerksschein, den der Server nicht angenommen hat, liegt samt Unterschriften auf diesem Gerät');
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
