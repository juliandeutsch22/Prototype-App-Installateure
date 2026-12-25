import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';
import type { AppUser, Termin } from '@/types';
import type { TerminVorgabe } from '@/features/termine/TerminFormular';
import { kundeWaehlen } from './kundenAuswahl';
import { handlung, handlungDa } from './handlung';

/**
 * Die Termine an einer Stelle (Plan 10.4): Tagesplanung, Baustellenakte,
 * Kundenakte. Gelesen wird, was der Zeilenschutz zeigt; anlegen, ändern und
 * löschen nur Leitung und Verwaltung. Geprüft wird, was beim Speichern an
 * die Datenbank geht — die Grenzen selbst prüft `tests/supabase/termine.test.ts`.
 */

const ANNA: AppUser = { uid: 'anna', name: 'Anna Monteurin', role: 'Mitarbeiter', companyId: 'perl', active: true } as AppUser;
const BERT: AppUser = { uid: 'bert', name: 'Bert Monteur', role: 'Mitarbeiter', companyId: 'perl', active: true } as AppUser;

const LIEFERUNG: Termin = {
  id: 't1', companyId: 'perl', art: 'Lieferung', datum: '2026-06-02', zeitVon: '08:00', zeitBis: '10:00',
  projectNumber: '2026-042', customerId: null, teilnehmer: ['anna'], notiz: 'Wannen, 2 Paletten', updatedAt: 1000,
  ortName: 'Familie Huber', ortAdresse: 'Hauptstraße 12, 2700 Wiener Neustadt',
};
const ALT: Termin = {
  id: 't0', companyId: 'perl', art: 'Abnahme', datum: '2026-05-20', zeitVon: null, zeitBis: null,
  projectNumber: '2026-042', customerId: null, teilnehmer: [],
};

let termine: Termin[] = [];
const terminAnlegen = vi.fn<(...a: unknown[]) => Promise<string>>(async () => 'neu');
const terminAendern = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
const terminLoeschen = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
const getTermin = vi.fn<() => Promise<Termin | null>>(async () => null);
vi.mock('@/lib/db/termine', () => ({
  getTermin: () => getTermin(),
  listTermineImZeitraum: vi.fn(async () => termine),
  listTermineDerBaustelle: vi.fn(async () => termine),
  listTermineDesKunden: vi.fn(async () => termine),
  terminAnlegen: (...a: unknown[]) => terminAnlegen(...a),
  terminAendern: (...a: unknown[]) => terminAendern(...a),
  terminLoeschen: (...a: unknown[]) => terminLoeschen(...a),
}));
let abwesend: { userId: string; von: string; bis: string; grund: string | null; zeiten: string | null }[] | Error = [];
vi.mock('@/lib/db/vacations', () => ({
  listAbwesendInRange: vi.fn(async (von: string) => {
    if (abwesend instanceof Error) throw abwesend;
    return abwesend.filter((a) => a.von <= von && a.bis >= von);
  }),
}));
const PROJEKT = { id: 'p1', projectNumber: '2026-042', customerName: 'Familie Huber', status: 'Aktiv' };
vi.mock('@/lib/db/projects', () => ({
  listActiveProjects: vi.fn(async () => [PROJEKT]),
  listRecentProjects: vi.fn(async () => [PROJEKT]),
  listProjectsByNumbers: vi.fn(async () => [PROJEKT]),
}));
vi.mock('@/lib/db/users', () => ({ listUsers: vi.fn(async () => [ANNA, BERT]) }));
vi.mock('@/lib/db/customers', async () => (await import('./kundenAuswahl')).kundenAttrappe(() => [{ id: 'k1', name: 'Hausverwaltung Nord', active: true }]));
vi.mock('@/lib/time', async () => {
  const echt = await vi.importActual<typeof import('@/lib/time')>('@/lib/time');
  return { ...echt, todayStr: () => '2026-06-01' };
});

let rolle: AppUser['role'] = 'Verwaltung';
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'verw', name: 'Vera Büro', role: rolle, companyId: 'perl' } }),
}));

const { default: TermineKarte } = await import('@/features/termine/TermineKarte');

function zeige(vorgabe: TerminVorgabe, titel = 'Termine') {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <TermineKarte titel={titel} vorgabe={vorgabe} />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/** Die ganze Zeile öffnet den Termin (Paket 17, D4-B13) — vorher Stift und Papierkorb. */
const ZEILE = /^08:00–10:00 Lieferung \(Aviso\)$/;
const karte = () => screen.getByRole('heading', { name: /Termine/ }).closest('section') as HTMLElement;
/*
  Seit der Linie „Lot“ steht das Formular im Seitenfenster (Regel 8), nicht
  mehr aufgeklappt in der Karte. Was die Tests schützen, bleibt gleich.
*/
const fenster = () => screen.getByRole('dialog');

beforeEach(() => {
  // Ein Entwurf bleibt nach dem Schließen stehen (D2-B3) — jeder Test beginnt ohne.
  zwischenspeicherFuer(null, null);
  zwischenspeicherFuer('verw', 'perl');
  termine = [];
  abwesend = [];
  rolle = 'Verwaltung';
  terminAnlegen.mockClear();
  terminAendern.mockClear();
  terminLoeschen.mockClear();
});

describe('Die Liste', () => {
  it('zeigt Art, Zeitfenster, Baustelle, Teilnehmer und Notiz', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' }, 'Termine am Di, 02.06.');
    expect(await screen.findByText((_, el) => !!el?.classList.contains('termin-titel') && el.textContent === '08:00–10:00 Lieferung (Aviso)')).toBeInTheDocument();
    // Die Nummer steht seit E76 in einem eigenen Span, damit sie nicht umbricht.
    const bezug = await screen.findByText((_, el) => el?.tagName === 'SPAN' && el.classList.contains('block') && el.textContent === 'Familie Huber 2026-042');
    expect(bezug.querySelector('.zeile-nr')).toHaveTextContent('2026-042');
    expect(await screen.findByText('Teilnehmer: Anna Monteurin')).toBeInTheDocument();
    expect(screen.getByText('Wannen, 2 Paletten')).toBeInTheDocument();
  });

  it('in der Akte stehen die kommenden oben, die früheren klappen auf', async () => {
    termine = [ALT, LIEFERUNG];
    zeige({ bezug: 'baustelle', projectNumber: '2026-042' });
    expect(await screen.findByText(/Lieferung \(Aviso\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Abnahme/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Frühere zeigen (1)' }));
    expect(screen.getByText(/Abnahme/)).toBeInTheDocument();
  });

  it('ohne Termine sagt sie es', async () => {
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    expect(await screen.findByText('Keine Termine an diesem Tag.')).toBeInTheDocument();
  });

  it('wer nicht schreiben darf, sieht weder Anlegen noch Ändern noch Löschen — die Zeile öffnet ihn zum Lesen', async () => {
    rolle = 'Mitarbeiter';
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    expect(await screen.findByText(/Lieferung \(Aviso\)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Termin anlegen' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ändern$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /löschen$/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: ZEILE }));
    const f = screen.getByRole('dialog', { name: 'Termin' });
    expect(within(f).queryByRole('textbox')).toBeNull();
    expect(handlungDa({ name: /löschen|speichern/ }, f)).toBe(false);
  });

  it('die Verwaltung darf — Gegenprobe zum Monteur', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    expect(await screen.findByRole('button', { name: 'Termin anlegen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ZEILE })).toBeInTheDocument();
  });
});

/* P-6 (Durchsicht 23.11.2026): beim Einsatz wurde längst gewarnt, beim Termin nie. */
describe('Teilnehmer, die an dem Tag fehlen (P-6)', () => {
  const oeffnen = async () => {
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /Anna Monteurin/ }));
  };

  it('ganztags weg: der Hinweis steht da, ohne Grund, und folgt dem Tag', async () => {
    abwesend = [{ userId: 'anna', von: '2026-06-02', bis: '2026-06-02', grund: 'Krank', zeiten: null }];
    await oeffnen();
    expect(await within(fenster()).findByText(/ist an diesem Tag abwesend\./)).toHaveTextContent('Anna Monteurin ist an diesem Tag abwesend.');
    expect(fenster()).not.toHaveTextContent('Krank');
    fireEvent.change(screen.getByLabelText(/^Tag/), { target: { value: '2026-06-03' } });
    await waitFor(() => expect(within(fenster()).queryByText(/abwesend/)).toBeNull());
  });

  it('stundenweise weg: nur, wenn sich die Zeiten überschneiden', async () => {
    abwesend = [{ userId: 'anna', von: '2026-06-02', bis: '2026-06-02', grund: null, zeiten: '13:00–17:00' }];
    await oeffnen();
    fireEvent.change(screen.getByLabelText('Von'), { target: { value: '08:00' } });
    await act(async () => { await Promise.resolve(); });
    expect(within(fenster()).queryByText(/abwesend/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Von'), { target: { value: '14:00' } });
    expect(await within(fenster()).findByText(/ist zu dieser Zeit abwesend\./)).toBeInTheDocument();
  });

  it('bleibt gleich: ohne Antwort oder ohne Betroffene steht nichts da', async () => {
    abwesend = new Error('Failed to fetch');
    await oeffnen();
    await act(async () => { await Promise.resolve(); });
    expect(within(fenster()).queryByText(/abwesend/)).toBeNull();
  });
});

describe('Anlegen', () => {
  it('in der Tagesplanung: Lieferung auf der Baustelle mit Zeitfenster und Teilnehmer', async () => {
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    await userEvent.selectOptions(screen.getByLabelText('Art'), 'Lieferung');
    await userEvent.type(screen.getByLabelText('Zeitfenster von'), '08:00');
    await userEvent.type(screen.getByLabelText('Zeitfenster bis'), '10:00');
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(await screen.findByRole('checkbox', { name: /Anna Monteurin/ }));
    await userEvent.type(screen.getByLabelText('Notiz'), 'Wannen');
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(terminAnlegen).toHaveBeenCalledTimes(1));
    expect(terminAnlegen).toHaveBeenCalledWith('perl', {
      art: 'Lieferung', datum: '2026-06-02', zeitVon: '08:00', zeitBis: '10:00',
      projectNumber: '2026-042', customerId: null, teilnehmer: ['anna'], notiz: 'Wannen',
    }, expect.any(String));
  });

  it('ohne Baustelle wird nicht gespeichert — und es steht da, warum', async () => {
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    expect(await screen.findByText('Bitte eine Baustelle wählen.')).toBeInTheDocument();
    expect(terminAnlegen).not.toHaveBeenCalled();
  });

  it('„bis" vor „von" wird nicht gespeichert', async () => {
    zeige({ bezug: 'baustelle', projectNumber: '2026-042' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    await userEvent.type(screen.getByLabelText('Von'), '10:00');
    await userEvent.type(screen.getByLabelText('Bis'), '08:00');
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    expect(await screen.findByText('„Bis“ muss nach „Von“ liegen.')).toBeInTheDocument();
    expect(terminAnlegen).not.toHaveBeenCalled();
  });

  it('sagt verdrehte Zeiten gleich unter den Feldern, nicht erst beim Speichern (05.10.2026)', async () => {
    zeige({ bezug: 'baustelle', projectNumber: '2026-042' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    const satz = /liegt nicht nach „Von“ — so lässt sich der Termin nicht speichern/;
    await userEvent.type(screen.getByLabelText('Von'), '12:22');
    await userEvent.type(screen.getByLabelText('Bis'), '12:12');
    expect(screen.getByText(satz)).toBeInTheDocument();
    // Gegenprobe: in der richtigen Folge steht nichts da.
    await userEvent.clear(screen.getByLabelText('Bis'));
    await userEvent.type(screen.getByLabelText('Bis'), '13:00');
    expect(screen.queryByText(satz)).not.toBeInTheDocument();
  });

  it('die Uhrzeit lässt sich wieder entfernen — dann gilt der ganze Tag (05.10.2026)', async () => {
    zeige({ bezug: 'baustelle', projectNumber: '2026-042' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    // Ohne Uhrzeit gibt es nichts zu entfernen.
    expect(screen.queryByRole('button', { name: 'Uhrzeit entfernen' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Von'), '10:00');
    await userEvent.type(screen.getByLabelText('Bis'), '08:00');
    await userEvent.click(screen.getByRole('button', { name: 'Uhrzeit entfernen' }));
    expect((screen.getByLabelText('Von') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Bis') as HTMLInputElement).value).toBe('');
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(terminAnlegen).toHaveBeenCalledTimes(1));
    expect(terminAnlegen.mock.calls[0][1]).toMatchObject({ zeitVon: '', zeitBis: '' });
  });

  it('in der Baustellenakte steht die Baustelle fest', async () => {
    zeige({ bezug: 'baustelle', projectNumber: '2026-042' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    expect(screen.queryByRole('combobox', { name: /Baustelle/ })).not.toBeInTheDocument();
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(terminAnlegen).toHaveBeenCalledTimes(1));
    expect(terminAnlegen.mock.calls[0][1]).toMatchObject({ projectNumber: '2026-042', customerId: null, datum: '2026-06-01' });
  });

  it('in der Kundenakte ohne Baustelle: die Besichtigung hängt am Kunden', async () => {
    zeige({ bezug: 'kunde', customerId: 'k1', baustellen: [] });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    expect(screen.getByRole('radio', { name: 'Beim Kunden, ohne Baustelle' })).toBeChecked();
    await userEvent.selectOptions(screen.getByLabelText('Art'), 'Besichtigung');
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(terminAnlegen).toHaveBeenCalledTimes(1));
    expect(terminAnlegen.mock.calls[0][1]).toMatchObject({ art: 'Besichtigung', projectNumber: null, customerId: 'k1' });
  });

  it('in der Kundenakte steht am Termin die Baustelle, nicht noch einmal der Kunde (D2-T12)', async () => {
    termine = [LIEFERUNG, { ...LIEFERUNG, id: 't9', art: 'Besichtigung', projectNumber: null, customerId: 'k1' }];
    zeige({ bezug: 'kunde', customerId: 'k1', baustellen: [{ projectNumber: '2026-042', label: '2026-042' }] });
    expect(await screen.findByText('2026-042')).toBeInTheDocument();
    // Ohne Baustelle bleibt der Satz, der genau das sagt.
    expect(screen.getAllByText(/Familie Huber/).map((x) => x.textContent)).toEqual(['Familie Huber (ohne Baustelle)']);
  });

  it('in der Kundenakte mit Baustelle: vorgewählt ist seine erste', async () => {
    zeige({ bezug: 'kunde', customerId: 'k1', baustellen: [{ projectNumber: '2026-042', label: '2026-042 · Ringstraße 3' }] });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    expect(screen.getByRole('combobox', { name: 'Baustelle' })).toHaveValue('2026-042');
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(terminAnlegen).toHaveBeenCalledTimes(1));
    expect(terminAnlegen.mock.calls[0][1]).toMatchObject({ projectNumber: '2026-042', customerId: null });
  });

  it('in der Tagesplanung beim Kunden: aus der Kundenliste gewählt', async () => {
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Beim Kunden, ohne Baustelle' }));
    await kundeWaehlen(userEvent.setup(), 'Hausverwaltung Nord');
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(terminAnlegen).toHaveBeenCalledTimes(1));
    expect(terminAnlegen.mock.calls[0][1]).toMatchObject({ projectNumber: null, customerId: 'k1' });
  });
});

describe('Im Seitenfenster (Linie „Lot“, Regel 8)', () => {
  it('öffnet das Formular im Fenster — die Liste bleibt stehen, Abbrechen schließt', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    const dialog = screen.getByRole('dialog', { name: 'Termin anlegen' });
    expect(within(dialog).getByLabelText('Art')).toBeInTheDocument();
    // Die Liste bleibt stehen — sie steht ausserhalb des Fensters.
    expect(within(karte()).getByText('08:00–10:00').closest('[role="dialog"]')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Ändern öffnet das Fenster „Termin ändern“', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: ZEILE }));
    expect(within(screen.getByRole('dialog', { name: 'Termin ändern' })).getByLabelText('Zeitfenster von')).toHaveValue('08:00');
  });
});

describe('Ändern und Löschen', () => {
  it('ändert mit den bisherigen Werten im Formular', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: ZEILE }));
    expect(screen.getByLabelText('Zeitfenster von')).toHaveValue('08:00');
    const bis = screen.getByLabelText('Zeitfenster bis');
    await userEvent.clear(bis);
    await userEvent.type(bis, '11:00');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(terminAendern).toHaveBeenCalledTimes(1));
    // Tag und Uhrzeit gehören zusammen; die Teilnehmer gehen seit N-P-6 nicht mehr ungeändert mit.
    expect(terminAendern).toHaveBeenCalledWith('t1', { datum: '2026-06-02', zeitVon: '08:00', zeitBis: '11:00' }, 1000);
  });

  /*
    DER LETZTE GEWANN STILL (N-P-6): wer nur die Notiz ergänzte, setzte Tag,
    Uhrzeit und Teilnehmer auf den Stand vom Öffnen zurück.
  */
  async function notizErgaenzen(fremd: Partial<Termin>) {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: ZEILE }));
    await userEvent.type(screen.getByLabelText('Notiz'), '!');
    terminAendern.mockImplementationOnce(async () => { throw Object.assign(new Error('Inzwischen anderswo geändert.'), { code: 'SL409' }); });
    getTermin.mockResolvedValue({ ...LIEFERUNG, ...fremd, updatedAt: 2000 });
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  }

  it('hat inzwischen jemand den Termin verschoben, bleibt das stehen', async () => {
    await notizErgaenzen({ datum: '2026-06-03', teilnehmer: ['anna', 'bert'] });
    await waitFor(() => expect(terminAendern).toHaveBeenCalledTimes(2));
    expect(terminAendern).toHaveBeenLastCalledWith('t1', { notiz: 'Wannen, 2 Paletten!' }, 2000);
  });

  it('hat jemand dieselbe Notiz geändert, wird gefragt', async () => {
    await notizErgaenzen({ notiz: 'Wannen, 3 Paletten' });
    expect(await screen.findByText(/während hier bearbeitet wurde: Notiz\./)).toBeInTheDocument();
    expect(terminAendern).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(screen.getByLabelText('Notiz')).toHaveValue('Wannen, 3 Paletten');
  });

  it('gibt es ihn nicht mehr, sagt es das', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: ZEILE }));
    await userEvent.type(screen.getByLabelText('Notiz'), '!');
    terminAendern.mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { code: 'SL409' }); });
    getTermin.mockResolvedValue(null);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Inzwischen gelöscht — es gibt nichts mehr zu ändern.')).toBeInTheDocument();
  });

  it('löscht erst nach der Rückfrage', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: ZEILE }));
    await userEvent.click(handlung({ name: 'Termin löschen' }, fenster()));
    expect(terminLoeschen).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: /löschen\?/ });
    await userEvent.click(within(dialog).getByRole('button', { name: /Löschen|Bestätigen|OK/ }));
    await waitFor(() => expect(terminLoeschen).toHaveBeenCalledWith('t1'));
  });
});

/*
  „TERMIN ANLEGEN“ VON AUSSEN (20.10.2026): das ⋯ im Seitenkopf der
  Tagesplanung zählt hoch, die Karte öffnet ihr eigenes Fenster.
*/
describe('Anlegen über den Zähler `anlegen`', () => {
  function mitZaehler(anlegen: number) {
    return (
      <MemoryRouter>
        <ToastProvider>
          <TermineKarte titel="Termine" vorgabe={{ bezug: 'frei', datum: '2026-06-02' }} anlegen={anlegen} />
        </ToastProvider>
      </MemoryRouter>
    );
  }

  it('öffnet beim Hochzählen „Termin anlegen“ mit dem Tag der Karte — nicht schon beim ersten Zeichnen', async () => {
    const { rerender } = render(mitZaehler(0));
    await screen.findByText('Keine Termine an diesem Tag.');
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(mitZaehler(1));
    expect(await screen.findByRole('dialog', { name: 'Termin anlegen' })).toBeInTheDocument();
    expect(screen.getByLabelText('Tag')).toHaveValue('2026-06-02');
  });

  it('Gegenprobe: wer nur liest, bekommt kein Fenster', async () => {
    rolle = 'Mitarbeiter';
    const { rerender } = render(mitZaehler(0));
    await screen.findByText('Keine Termine an diesem Tag.');
    rerender(mitZaehler(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/*
  E72 (09.11.2026), A4/C5/E5: die Terminliste ist eine Liste aus `ListRow`
  wie im Tagesfenster — Zeilen im Takt der Blätter, „Löschen“ rot wie jedes
  Unumkehrbare. Gegenprobe: die alte eigene `<ul className="divide-y">` mit
  `ghost`-Knöpfen hat weder `.zeile` noch `text-danger`.
*/
describe('Die Liste wie im Tagesfenster (E72)', () => {
  /*
    EIN TERMIN ÖFFNET ÜBERALL GLEICH (Paket 17, D4-B13): die ganze Zeile mit
    Pfeil, ohne Stift und Papierkorb. Löschen steht im Fenster — geprüft oben.
    Gegenprobe (gesehen): am Stand davor gibt es drei Knöpfe je Zeile.
  */
  it('jeder Termin ist eine Listenzeile, die ihn öffnet', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    const zeile = (await screen.findByRole('button', { name: ZEILE })).closest('li') as HTMLElement;
    expect(zeile).toHaveClass('zeile');
    expect(within(zeile).getAllByRole('button')).toHaveLength(1);
    expect(zeile.querySelector('.zeile-pfeil')).not.toBeNull();
  });

  /* D4-P4: untereinander vergleichbar — die Uhrzeit in ihrer Spalte, ohne Uhrzeit „ganztags“. */
  it('die Uhrzeit steht vorne in ihrer Spalte, in der Akte wie bisher hinter der Art', async () => {
    termine = [LIEFERUNG, { ...LIEFERUNG, id: 't2', art: 'Abnahme', zeitVon: null, zeitBis: null }];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await screen.findByRole('button', { name: ZEILE });
    expect([...karte().querySelectorAll('.termin-spalte')].map((e) => e.textContent)).toEqual(['08:00–10:00', 'ganztags']);
  });

  it('bleibt gleich: hat keiner eine Uhrzeit, gibt es keine Spalte', async () => {
    termine = [{ ...LIEFERUNG, zeitVon: null, zeitBis: null }];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    expect(await screen.findByRole('button', { name: 'Lieferung (Aviso)' })).toBeInTheDocument();
    expect(karte().querySelector('.termin-spalte')).toBeNull();
  });
});

/*
  UNGESPEICHERTES (Paket 9, nachgezogen in Paket 17; D2-B3, E-F11): Neues
  bleibt als Entwurf stehen, beim Ändern fragt das Schließen. Gegenprobe
  (gesehen): am Stand davor war nach dem Schließen beides weg.
*/
describe('Ungespeichertes', () => {
  it('ein neuer Termin steht nach dem Schließen noch da', async () => {
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    fireEvent.change(screen.getByLabelText('Notiz'), { target: { value: 'Schlüssel beim Nachbarn' } });
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    expect(screen.getByLabelText('Notiz')).toHaveValue('Schlüssel beim Nachbarn');
  });

  it('… und „Abbrechen“ verwirft ihn', async () => {
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    fireEvent.change(screen.getByLabelText('Notiz'), { target: { value: 'Schlüssel' } });
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
    expect(screen.getByLabelText('Notiz')).toHaveValue('');
  });

  it('beim Ändern fragt das Schließen — ohne Änderung nicht', async () => {
    termine = [LIEFERUNG];
    zeige({ bezug: 'frei', datum: '2026-06-02' });
    await userEvent.click(await screen.findByRole('button', { name: ZEILE }));
    await userEvent.type(screen.getByLabelText('Notiz'), '!');
    await userEvent.click(within(fenster()).getByRole('button', { name: 'Schließen' }));
    expect(screen.getByRole('dialog', { name: 'Termin ändern' })).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
  });
});
