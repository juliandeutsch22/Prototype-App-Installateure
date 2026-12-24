import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, Betriebsurlaub, Krankmeldung } from '@/types';

/**
 * Die Büro-Reiter der Urlaubsseite: Krankenstände und Betriebsurlaub.
 *
 * Beide schreiben Tage ins Zeitkonto — Krank, Urlaub. Geprüft wird hier,
 * dass die Oberfläche das Richtige an die Datenbank schickt und nichts ohne
 * Rückfrage löscht; was die Datenbank daraus macht, prüft
 * `tests/supabase/abwesenheiten.test.ts`.
 */

const speichern = vi.fn<(a0: unknown) => Promise<unknown>>(
  async () => ({ id: 'k', angelegt: 2, entfernt: 0, uebersprungen: 0 }),
);
const loeschen = vi.fn<(a0: string) => Promise<number>>(async () => 2);
const buAnlegen = vi.fn<(a0: unknown) => Promise<unknown>>(
  async () => ({ id: 'b', mitarbeiter: 3, tage: 12, uebersprungen: 0 }),
);
const buLoeschen = vi.fn<(a0: string) => Promise<unknown>>(async () => ({ tage: 12, mitarbeiter: 3 }));
let meldungen: (Krankmeldung & { id: string })[] = [];
let urlaube: (Betriebsurlaub & { id: string })[] = [];

vi.mock('@/lib/db/abwesenheiten', () => ({
  krankmeldungSpeichern: (a: unknown) => speichern(a),
  krankmeldungLoeschen: (id: string) => loeschen(id),
  listKrankmeldungenAb: vi.fn(async () => meldungen),
  listBetriebsurlaubeAb: vi.fn(async () => urlaube),
  betriebsurlaubAnlegen: (a: unknown) => buAnlegen(a),
  betriebsurlaubLoeschen: (id: string) => buLoeschen(id),
}));
vi.mock('@/lib/db/users', () => ({
  listUsers: vi.fn(async () => [
    { uid: 'm1', name: 'Max Monteur', active: true },
    { uid: 'm2', name: 'Alt Ausgeschieden', active: false },
  ] as AppUser[]),
}));

const { KrankenstaendeReiter, KrankmeldungListe } = await import('@/features/vacations/Krankmeldungen');
const { ImFenster } = await import('@/components/imFenster');
const { default: BetriebsurlaubReiter } = await import('@/features/vacations/BetriebsurlaubReiter');

function zeige(el: JSX.Element) {
  return render(<ToastProvider>{el}</ToastProvider>);
}

async function datum(label: RegExp | string, wert: string) {
  const feld = screen.getByLabelText(label) as HTMLInputElement;
  await userEvent.clear(feld);
  await userEvent.type(feld, wert);
}

beforeEach(() => {
  for (const f of [speichern, loeschen, buAnlegen, buLoeschen]) f.mockClear();
  meldungen = [];
  urlaube = [];
});

/** Ein Tag relativ zu heute (lokal), als JJJJ-MM-TT. */
function tagAb(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/*
  Z-4 (Durchsicht 23.11.2026): die Person selbst ändert das Ende nur für
  Tage ab „heute − 14“ — wie die Datenbank. GEGENPROBE (gesehen): vorher
  stand an jeder eigenen Meldung „Ende ändern“, das Feld nur mit `min` des
  Beginns.
*/
describe('Ende ändern an der eigenen Meldung (Z-4)', () => {
  it('eine Meldung, deren Ende älter als 14 Tage ist, bietet „Ende ändern“ nicht an', () => {
    const alt = { id: 'k9', companyId: 'perl', userId: 'm1', userName: 'Max Monteur', von: tagAb(-40), bis: tagAb(-35), gemeldetVonUid: 'm1' };
    zeige(<KrankmeldungListe meldungen={[alt]} mitNamen={false} buero={false} meinName="Max" onGeaendert={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Ende ändern' })).toBeNull();
    expect(screen.getByText('Älter als 14 Tage — das Ende ändert das Büro')).toBeInTheDocument();
  });

  it('an der laufenden Meldung: früheste Wahl ist der Tag vor der Grenze, der Satz nennt sie', async () => {
    const laufend = { id: 'k8', companyId: 'perl', userId: 'm1', userName: 'Max Monteur', von: tagAb(-30), bis: tagAb(2), gemeldetVonUid: 'm1' };
    zeige(
      <ImFenster>
        <KrankmeldungListe meldungen={[laufend]} mitNamen={false} buero={false} meinName="Max" onGeaendert={() => undefined} />
      </ImFenster>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ende ändern' }));
    expect(screen.getByLabelText('Krank bis')).toHaveAttribute('min', tagAb(-15));
    expect(screen.getByText(/Selbst ändern geht für Tage ab .* — davor ändert das Büro/)).toBeInTheDocument();
  });

  it('bleibt gleich: das Büro ändert ohne Grenze', async () => {
    const alt = { id: 'k9', companyId: 'perl', userId: 'm1', userName: 'Max Monteur', von: tagAb(-40), bis: tagAb(-35), gemeldetVonUid: 'm1' };
    zeige(
      <ImFenster>
        <KrankmeldungListe meldungen={[alt]} mitNamen buero meinName="Brigitte" onGeaendert={() => undefined} />
      </ImFenster>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ende ändern' }));
    expect(screen.getByLabelText('Krank bis')).toHaveAttribute('min', tagAb(-40));
    expect(screen.queryByText(/davor ändert das Büro/)).toBeNull();
  });
});

describe('Krankenstände', () => {
  it('erfasst eine Krankmeldung für jemanden — nur aktive stehen zur Wahl', async () => {
    zeige(<KrankenstaendeReiter companyId="perl" meinName="Brigitte" />);
    const wahl = await screen.findByLabelText(/Mitarbeiter/);
    await waitFor(() => expect(within(wahl).getAllByRole('option')).toHaveLength(2));
    expect(within(wahl).queryByText('Alt Ausgeschieden')).not.toBeInTheDocument();

    await userEvent.selectOptions(wahl, 'm1');
    await datum('Krank ab', '2026-10-27');
    await datum('Voraussichtlich bis', '2026-10-28');
    await userEvent.click(screen.getByRole('button', { name: 'Krankmeldung erfassen' }));
    await waitFor(() =>
      expect(speichern).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'm1', von: '2026-10-27', bis: '2026-10-28', melderName: 'Brigitte',
      })),
    );
  });

  it('ändert das Ende über dieselbe Meldung', async () => {
    meldungen = [{ id: 'k1', companyId: 'perl', userId: 'm1', userName: 'Max Monteur', von: '2026-10-27', bis: '2026-10-30' }];
    zeige(<KrankenstaendeReiter companyId="perl" meinName="Brigitte" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ende ändern' }));
    await datum('Krank bis', '2026-10-28');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(speichern).toHaveBeenCalledWith(expect.objectContaining({ id: 'k1', von: '2026-10-27', bis: '2026-10-28' })),
    );
  });

  /*
    „ENDE ÄNDERN“ IM SEITENFENSTER (17 J). Gegenprobe: vorher klappte das
    Feld in der Zeile auf, ein Fenster gab es nicht (rot). Gleich bleibt:
    steht die Liste schon in einem Fenster, bleibt es dort in der Zeile.
  */
  it('öffnet „Ende ändern“ im Seitenfenster — mit Zeitraum, Prüfung und Speichern', async () => {
    meldungen = [{ id: 'k1', companyId: 'perl', userId: 'm1', userName: 'Max Monteur', von: '2026-10-27', bis: '2026-10-30' }];
    zeige(<KrankenstaendeReiter companyId="perl" meinName="Brigitte" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ende ändern' }));
    const fenster = await screen.findByRole('dialog', { name: 'Ende der Krankmeldung ändern' });
    expect(within(fenster).getByText('Max Monteur, krank seit 27.10.2026, bisher bis 30.10.2026.')).toBeInTheDocument();
    await datum('Krank bis', '2026-10-20');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Speichern' }));
    expect(within(fenster).getByText('Das Ende liegt vor dem Beginn.')).toBeInTheDocument();
    expect(speichern).not.toHaveBeenCalled();
    await datum('Krank bis', '2026-10-29');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichern).toHaveBeenCalledWith(expect.objectContaining({ id: 'k1', bis: '2026-10-29' })));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ende der Krankmeldung ändern' })).toBeNull());
  });

  it('gleich geblieben: in einem Fenster klappt „Ende ändern“ in der Zeile auf', async () => {
    const meldung = { id: 'k1', companyId: 'perl', userId: 'm1', userName: 'Max Monteur', von: '2026-10-27', bis: '2026-10-30' };
    zeige(
      <ImFenster>
        <KrankmeldungListe meldungen={[meldung]} mitNamen buero meinName="Brigitte" onGeaendert={() => undefined} />
      </ImFenster>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ende ändern' }));
    expect(screen.getByLabelText('Krank bis')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('löscht erst nach der Rückfrage', async () => {
    meldungen = [{ id: 'k1', companyId: 'perl', userId: 'm1', userName: 'Max Monteur', von: '2026-10-27', bis: '2026-10-30' }];
    zeige(<KrankenstaendeReiter companyId="perl" meinName="Brigitte" />);
    await userEvent.click(await screen.findByRole('button', { name: / löschen$/ }));
    expect(loeschen).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('k1'));
  });

  it('zeigt die Meldung der Datenbank, statt sie zu verschlucken', async () => {
    speichern.mockRejectedValueOnce(new Error('Überschneidet sich mit der Krankmeldung vom 27.10.2026'));
    zeige(<KrankenstaendeReiter companyId="perl" meinName="Brigitte" />);
    const wahl = await screen.findByLabelText(/Mitarbeiter/);
    await waitFor(() => expect(within(wahl).getAllByRole('option')).toHaveLength(2));
    await userEvent.selectOptions(wahl, 'm1');
    await userEvent.click(screen.getByRole('button', { name: 'Krankmeldung erfassen' }));
    expect(await screen.findByText(/Überschneidet sich/)).toBeInTheDocument();
  });
});

/*
  KRANK IM URLAUB (§ 5 UrlG, 09.11.2026): liegen genehmigte Urlaubstage im
  Krankenstand und darf der Angemeldete umwandeln, fragt die App nach dem
  Speichern — umgewandelt wird erst auf die Bestätigung.
*/
describe('Krank im Urlaub', () => {
  async function erfassen() {
    zeige(<KrankenstaendeReiter companyId="perl" meinName="Brigitte" />);
    const wahl = await screen.findByLabelText(/Mitarbeiter/);
    await waitFor(() => expect(within(wahl).getAllByRole('option')).toHaveLength(2));
    await userEvent.selectOptions(wahl, 'm1');
    await datum('Krank ab', '2026-10-26');
    await datum('Voraussichtlich bis', '2026-10-30');
    await userEvent.click(screen.getByRole('button', { name: 'Krankmeldung erfassen' }));
  }

  it('bietet die Urlaubstage an und wandelt erst nach der Bestätigung um', async () => {
    speichern.mockImplementation(async (a) => ((a as { urlaubAnrechnen?: boolean }).urlaubAnrechnen
      ? { id: 'k9', angelegt: 0, entfernt: 0, uebersprungen: 0, urlaubAngerechnet: 3, urlaubImZeitraum: 0, darfAnrechnen: true, kalendertage: 5 }
      : { id: 'k9', angelegt: 2, entfernt: 0, uebersprungen: 3, urlaubImZeitraum: 3, darfAnrechnen: true, kalendertage: 5 }));
    try {
      await erfassen();
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Max Monteur: Im Krankenstand \(5 Kalendertage\) liegen 3 genehmigte Urlaubstage/)).toBeInTheDocument();
      expect(speichern).toHaveBeenCalledTimes(1);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Als Krankenstand buchen' }));
      await waitFor(() => expect(speichern).toHaveBeenLastCalledWith(expect.objectContaining({
        id: 'k9', von: '2026-10-26', bis: '2026-10-30', urlaubAnrechnen: true,
      })));
      expect(await screen.findByText(/3 Urlaubstage als Krankenstand gebucht/)).toBeInTheDocument();
    } finally {
      speichern.mockReset();
      speichern.mockImplementation(async () => ({ id: 'k', angelegt: 2, entfernt: 0, uebersprungen: 0 }));
    }
  });

  it('Gegenprobe: ohne Urlaub im Zeitraum oder ohne Recht fragt nichts', async () => {
    speichern.mockImplementation(async () => ({ id: 'k9', angelegt: 2, entfernt: 0, uebersprungen: 3, urlaubImZeitraum: 3, darfAnrechnen: false, kalendertage: 5 }));
    try {
      await erfassen();
      await waitFor(() => expect(speichern).toHaveBeenCalledTimes(1));
      await act(async () => { await Promise.resolve(); });
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      speichern.mockReset();
      speichern.mockImplementation(async () => ({ id: 'k', angelegt: 2, entfernt: 0, uebersprungen: 0 }));
    }
  });
});

describe('Betriebsurlaub', () => {
  it('fragt nach und legt mit Häkchen „Urlaub abbuchen“ an', async () => {
    zeige(<BetriebsurlaubReiter companyId="perl" meinName="Brigitte" />);
    await datum('Von', '2026-12-28');
    await datum('Bis (einschließlich)', '2026-12-31');
    await userEvent.clear(screen.getByLabelText(/Bezeichnung/));
    await userEvent.type(screen.getByLabelText(/Bezeichnung/), 'Weihnachten');
    await userEvent.click(screen.getByRole('button', { name: 'Betriebsurlaub anlegen' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Allen aktiven Mitarbeitern werden die Arbeitstage als Urlaub gebucht/);
    expect(buAnlegen).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Betriebsurlaub anlegen' }));
    await waitFor(() =>
      expect(buAnlegen).toHaveBeenCalledWith(expect.objectContaining({
        von: '2026-12-28', bis: '2026-12-31', bezeichnung: 'Weihnachten', abbuchen: true,
      })),
    );
  });

  it('was beim Anlegen schiefgeht, steht im Formular beim Knopf (Paket 19)', async () => {
    zeige(<BetriebsurlaubReiter companyId="perl" meinName="Brigitte" />);
    await datum('Von', '2026-12-28');
    await datum('Bis (einschließlich)', '2026-12-31');
    buAnlegen.mockRejectedValueOnce(new Error('kein Netz'));
    const knopf = screen.getByRole('button', { name: 'Betriebsurlaub anlegen' });
    const form = knopf.closest('form');
    await userEvent.click(knopf);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Betriebsurlaub anlegen' }));
    expect(form).toContainElement(await screen.findByRole('alert'));
  });

  // Testbericht 30.09.2026, G2 — vorbelegte Felder: Tippen ersetzt, statt anzuhängen.
  it('markiert die vorbelegte Bezeichnung beim Hineingehen, damit Tippen sie ersetzt (G2)', async () => {
    zeige(<BetriebsurlaubReiter companyId="perl" meinName="Brigitte" />);
    const feld = screen.getByLabelText(/Bezeichnung/) as HTMLInputElement;
    expect(feld.value).toBe('Betriebsurlaub');

    act(() => feld.focus());
    expect(feld.selectionStart).toBe(0);
    expect(feld.selectionEnd).toBe('Betriebsurlaub'.length);

    // Kein „BetriebsurlaubWeihnachten“ — wie früher „StkStk“.
    await userEvent.keyboard('Weihnachten');
    expect(feld.value).toBe('Weihnachten');
  });

  it('ohne Häkchen wird nichts abgebucht — und die Rückfrage sagt das', async () => {
    zeige(<BetriebsurlaubReiter companyId="perl" meinName="Brigitte" />);
    await userEvent.click(screen.getByLabelText(/Urlaubskonto aller aktiven Mitarbeiter belasten/));
    await userEvent.click(screen.getByRole('button', { name: 'Betriebsurlaub anlegen' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/nur die Planung ist gesperrt/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Betriebsurlaub anlegen' }));
    await waitFor(() => expect(buAnlegen).toHaveBeenCalledWith(expect.objectContaining({ abbuchen: false })));
  });

  it('nimmt einzelne Mitarbeiter aus — Rückfrage und Aufruf nennen sie', async () => {
    zeige(<BetriebsurlaubReiter companyId="perl" meinName="Brigitte" />);
    // Zugeklappt: meistens hat der ganze Betrieb zu. Seit der Linie „Lot“ ein
    // <details> („Weitere Angaben“) — die Namen stehen darin, aber unsichtbar.
    expect(await screen.findByLabelText('Max Monteur')).not.toBeVisible();
    const kopf = () => screen.getByText(/^Mitarbeiter ausnehmen/, { selector: 'summary' });
    await userEvent.click(kopf());
    // Nur aktive stehen zur Wahl.
    expect(screen.queryByLabelText('Alt Ausgeschieden')).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Max Monteur'));
    // Wieder zugeklappt steht in der Zeile, wer arbeitet — keine Ausnahme geht unbemerkt mit.
    await userEvent.click(kopf());
    expect(screen.getByLabelText('Max Monteur')).not.toBeVisible();
    expect(kopf()).toHaveTextContent('Mitarbeiter ausnehmen (1) – arbeiten in dieser Zeit: Max Monteur');
    await userEvent.click(screen.getByRole('button', { name: 'Betriebsurlaub anlegen' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/außer den Ausgenommenen/);
    expect(dialog).toHaveTextContent(/Arbeiten in dieser Zeit: Max Monteur/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Betriebsurlaub anlegen' }));
    await waitFor(() =>
      expect(buAnlegen).toHaveBeenCalledWith(expect.objectContaining({ ausgenommen: ['m1'] })),
    );
  });

  it('zeigt in der Liste, wer arbeitet', async () => {
    urlaube = [{ id: 'b1', companyId: 'perl', von: '2026-12-28', bis: '2026-12-31', bezeichnung: 'Weihnachten', urlaubAbbuchen: true, ausgenommen: ['m1'] }];
    zeige(<BetriebsurlaubReiter companyId="perl" meinName="Brigitte" />);
    expect(await screen.findByText(/arbeiten: Max Monteur/)).toBeInTheDocument();
  });

  it('löscht erst nach der Rückfrage, die sagt, was zurückgenommen wird', async () => {
    urlaube = [{ id: 'b1', companyId: 'perl', von: '2026-12-28', bis: '2026-12-31', bezeichnung: 'Weihnachten', urlaubAbbuchen: true }];
    zeige(<BetriebsurlaubReiter companyId="perl" meinName="Brigitte" />);
    await userEvent.click(await screen.findByRole('button', { name: / löschen$/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/werden bei allen wieder entfernt/);
    expect(buLoeschen).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(buLoeschen).toHaveBeenCalledWith('b1'));
  });
});
