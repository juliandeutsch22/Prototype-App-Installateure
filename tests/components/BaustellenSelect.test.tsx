import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Project } from '@/types';

/**
 * Diese Komponente ist die Antwort auf einen konkreten Fehler: das
 * Auswahlfeld für die Baustelle stand leer da, mit nichts darin außer
 * „— wählen —", und der Benutzer hatte keinen Anhaltspunkt, warum.
 *
 * Die Ursache war jedes Mal ein `catch(() => undefined)` um die Abfrage.
 * Damit sahen vier verschiedene Lagen identisch aus: es lädt noch, es ist
 * schiefgegangen, es gibt keine laufende Baustelle, es gibt gar keine. Die
 * Tests halten fest, dass sie sich jetzt unterscheiden.
 */

const aktiv: (Project & { id: string })[] = [
  { id: 'p1', companyId: 'perl', projectNumber: 'B-001', customerName: 'Familie Huber', status: 'Aktiv' },
];
const alle: (Project & { id: string })[] = [
  {
    id: 'p2',
    companyId: 'perl',
    projectNumber: 'B-900',
    customerName: 'Gemeinde Neudorf',
    status: 'Abgeschlossen',
  },
];

const listActiveProjects = vi.fn<(companyId: string, max?: number, fuer?: string) => Promise<(Project & { id: string })[]>>(async () => aktiv);
const listRecentProjects = vi.fn(async () => alle);
const listProjectsByNumbers = vi.fn(async () => alle);

vi.mock('@/lib/db/projects', () => ({
  listActiveProjects: (c: string, max?: number, fuer?: string) => listActiveProjects(c, max, fuer),
  listRecentProjects: () => listRecentProjects(),
  listProjectsByNumbers: () => listProjectsByNumbers(),
  // A11: die Suche über die Grenze hinaus.
  searchProjects: (_c: string, b: string) => Promise.resolve(gesucht.filter((p) => p.projectNumber.includes(b))),
  listProjectsByIds: () => Promise.resolve([]),
  listLaufendeDesKunden: () => Promise.resolve([]),
}));
/** Was die Suche des Servers kennt, die Liste aber nicht (A11). */
let gesucht: (Project & { id: string })[] = [];

const { default: BaustellenSelect } = await import('@/components/BaustellenSelect');

beforeEach(() => {
  listActiveProjects.mockClear().mockResolvedValue(aktiv);
  listRecentProjects.mockClear().mockResolvedValue(alle);
  listProjectsByNumbers.mockClear().mockResolvedValue(alle);
});

describe('Baustellenauswahl', () => {
  it('kennzeichnet eine Pflichtauswahl und sagt selbst, was fehlt', async () => {
    /*
      Prüflauf 24.09.2026, F6: die Zeitmaske liess sich ohne Baustelle nicht
      speichern, aber das Feld trug keinen Stern, und der Browser meldete
      nur „ein Element auswählen" — in seiner Sprache, nicht in der der App.
    */
    function Maske() {
      const [nr, setNr] = useState('');
      return (
        <form>
          <BaustellenSelect companyId="perl" value={nr} onChange={setNr} required />
        </form>
      );
    }
    const { container } = render(<Maske />);
    const feld = (await screen.findByLabelText('Baustelle')) as HTMLSelectElement;
    await screen.findByRole('option', { name: /Familie Huber/ });
    expect(feld).toHaveAttribute('aria-required', 'true');
    expect(container.querySelector('span[aria-hidden="true"]')?.textContent).toBe('*');

    expect(feld.checkValidity()).toBe(false);
    expect(feld.validationMessage).toBe('Bitte eine Baustelle wählen.');

    // Wer wählt, ist die Meldung los — sonst bliebe das Feld für immer ungültig.
    await userEvent.selectOptions(feld, 'B-001');
    expect(feld.validationMessage).toBe('');
    expect(feld.checkValidity()).toBe(true);
  });

  it('ohne Pflicht kein Stern', async () => {
    const { container } = render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: /Familie Huber/ });
    expect(container.querySelector('span[aria-hidden="true"]')).toBeNull();
  });

  it('zeigt die laufenden Baustellen', async () => {
    render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);
    expect(await screen.findByRole('option', { name: /Familie Huber/ })).toBeInTheDocument();
    expect(listRecentProjects).not.toHaveBeenCalled();
  });

  it('weicht auf den Gesamtbestand aus, wenn nichts laeuft', async () => {
    listActiveProjects.mockResolvedValue([]);
    render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);

    /**
     * Ein Betrieb, dessen Baustellen alle auf „Abgeschlossen" stehen, bekam
     * vorher ein leeres Feld. Ein Schein wird aber auch für eine gerade
     * abgeschlossene Baustelle nachgereicht — und wer eine wählt, soll sehen,
     * dass er das gerade tut.
     */
    expect(await screen.findByRole('option', { name: /Gemeinde Neudorf/ })).toBeInTheDocument();
    expect(screen.getByText(/Keine laufende Baustelle/)).toBeInTheDocument();
  });

  it('sagt es, wenn ueberhaupt keine Baustelle angelegt ist', async () => {
    listActiveProjects.mockResolvedValue([]);
    listRecentProjects.mockResolvedValue([]);
    render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);
    expect(await screen.findByText(/noch keine Baustelle angelegt/)).toBeInTheDocument();
  });

  it('meldet einen Fehler als Fehler und bietet einen zweiten Versuch', async () => {
    const nutzer = userEvent.setup();
    listActiveProjects.mockRejectedValueOnce(new Error('offline'));
    render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);

    expect(await screen.findByText(/konnten nicht geladen werden/)).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByRole('option', { name: /Familie Huber/ })).toBeInTheDocument();
  });

  it('laedt eine vorgegebene Baustelle nach, die nicht in der Liste steht', async () => {
    const gemeldet = vi.fn();
    // B-900 ist abgeschlossen, steht also nicht in der Liste der laufenden.
    render(<BaustellenSelect companyId="perl" value="B-900" onChange={gemeldet} />);

    /**
     * Ohne das Nachladen bliebe die Nummer gesetzt, der Datensatz aber
     * unbekannt — und die aufrufende Ansicht hätte einen Knopf, der
     * anklickbar aussieht und beim Drücken kommentarlos nichts tut. Genau
     * dieser Fall entsteht bei jedem Link aus der Baustellenliste auf einen
     * abgeschlossenen Auftrag.
     */
    await screen.findByRole('option', { name: /Gemeinde Neudorf/ });
    expect(gemeldet).toHaveBeenCalledWith(
      'B-900',
      expect.objectContaining({ projectNumber: 'B-900' }),
    );
  });
});

/**
 * WENN DIE AUSWAHL AN IHRER GRENZE ENDET.
 *
 * `listActiveProjects` galt lange als begrenzt, weil sie auf „Aktiv" und
 * „Pausiert" filtert — abgeschlossene fallen weg, und die machen mit der Zeit
 * den Grossteil aus. Das stimmt, und es ist trotzdem keine Grenze: die Zahl
 * der OFFENEN Baustellen wächst nicht mit der Zeit, wohl aber mit dem
 * Betrieb, und sie wird nie wieder kleiner.
 *
 * Ein Auswahlfeld ist dabei der unangenehmste Ort für eine Grenze: es sieht
 * vollständig aus, egal wie viel fehlt. Wer seine Baustelle nicht findet,
 * bucht auf eine andere.
 */
describe('Baustellenauswahl — Reihenfolge (Launch-Check 25.09.2026, R2)', () => {
  const drei: (Project & { id: string })[] = [
    // Die Nummern laufen absichtlich GEGEN die Kunden — sonst bewiese die
    // Reihenfolge nichts.
    { id: 'a', companyId: 'perl', projectNumber: 'B-1', customerName: 'Zach GmbH', status: 'Aktiv' },
    { id: 'b', companyId: 'perl', projectNumber: 'B-3', customerName: 'Aigner', status: 'Aktiv', assignedEmployees: ['max'] },
    { id: 'c', companyId: 'perl', projectNumber: 'B-2', customerName: 'Müller', status: 'Aktiv' },
  ];
  const beschriftungen = () =>
    screen.getAllByRole('option').map((o) => o.textContent).filter((t) => t !== '— wählen —');

  it('sortiert nach dem Kunden, statt die Reihenfolge der Datenbank zu zeigen', async () => {
    listActiveProjects.mockResolvedValue(drei);
    render(<BaustellenSelect companyId="perl" value="" onChange={() => undefined} />);
    await screen.findByText('Aigner (B-3)');
    expect(beschriftungen()).toEqual(['Aigner (B-3)', 'Müller (B-2)', 'Zach GmbH (B-1)']);
  });

  it('stellt die eigenen Baustellen in einer Gruppe nach oben — die übrigen bleiben wählbar', async () => {
    listActiveProjects.mockResolvedValue(drei);
    const { container } = render(
      <BaustellenSelect companyId="perl" value="" onChange={() => undefined} meineUid="max" />,
    );
    await screen.findByText('Aigner (B-3)');
    const gruppen = [...container.querySelectorAll('optgroup')].map((g) => g.label);
    expect(gruppen).toEqual(['Meine Baustellen', 'Weitere laufende Baustellen']);
    expect(beschriftungen()).toEqual(['Aigner (B-3)', 'Müller (B-2)', 'Zach GmbH (B-1)']);
  });

  /* B7, E85: in der Planung stehen pausierte Baustellen für sich — wählbar, nicht zwischen den laufenden. */
  it('in der Planung kommen pausierte Baustellen in eine eigene Gruppe vor die abgeschlossenen', async () => {
    listActiveProjects.mockResolvedValue([
      ...drei,
      { id: 'd', companyId: 'perl', projectNumber: 'B-4', customerName: 'Berger', status: 'Pausiert', assignedEmployees: ['max'] },
    ]);
    const onChange = vi.fn();
    const { container } = render(
      <BaustellenSelect companyId="perl" value="" onChange={onChange} meineUid="max" pausiertGetrennt />,
    );
    await screen.findByText('Berger (B-4)');
    const gruppen = [...container.querySelectorAll('optgroup')].map((g) => [g.label, [...g.querySelectorAll('option')].map((o) => o.textContent)]);
    expect(gruppen).toEqual([
      ['Meine Baustellen', ['Aigner (B-3)']],
      ['Weitere laufende Baustellen', ['Müller (B-2)', 'Zach GmbH (B-1)']],
      ['Pausiert', ['Berger (B-4)']],
    ]);
    await userEvent.selectOptions(screen.getByLabelText('Baustelle'), 'B-4');
    expect(onChange).toHaveBeenCalledWith('B-4', expect.objectContaining({ status: 'Pausiert' }));
  });

  it('Gegenprobe: ohne die Wahl bleibt die pausierte zwischen den laufenden', async () => {
    listActiveProjects.mockResolvedValue([
      ...drei,
      { id: 'd', companyId: 'perl', projectNumber: 'B-4', customerName: 'Berger', status: 'Pausiert' },
    ]);
    const { container } = render(<BaustellenSelect companyId="perl" value="" onChange={() => undefined} />);
    await screen.findByText('Berger (B-4)');
    expect([...container.querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['Laufende Baustellen']);
  });

  // Paket 29, K1. Gegenprobe (gesehen): am Stand davor verschwindet das Feld, und es steht nur noch der Ladefehler da.
  it('scheitert das Nachladen für eine andere Person, bleibt die brauchbare Liste stehen', async () => {
    listActiveProjects.mockResolvedValueOnce(drei).mockRejectedValueOnce(new Error('weg'));
    const bild = (uid: string) => <BaustellenSelect companyId="perl" value="" onChange={() => undefined} meineUid={uid} />;
    const { rerender } = render(bild('max'));
    await screen.findByText('Aigner (B-3)');
    rerender(bild('eva'));
    await waitFor(() => expect(listActiveProjects).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(beschriftungen()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('gleich geblieben: scheitert schon das erste Laden, steht der Fehler da', async () => {
    listActiveProjects.mockRejectedValueOnce(new Error('weg'));
    render(<BaustellenSelect companyId="perl" value="" onChange={() => undefined} meineUid="max" />);
    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
  });

  it('ohne eigene Baustelle bleibt es bei einer Gruppe', async () => {
    listActiveProjects.mockResolvedValue(drei);
    const { container } = render(
      <BaustellenSelect companyId="perl" value="" onChange={() => undefined} meineUid="niemand" />,
    );
    await screen.findByText('Aigner (B-3)');
    expect([...container.querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['Laufende Baustellen']);
  });
});

describe('Baustellenauswahl — wenn die Grenze greift', () => {
  const viele = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      ({
        id: `v${i}`,
        companyId: 'perl',
        projectNumber: `2026-${String(i).padStart(3, '0')}`,
        customerName: `Kunde ${i}`,
        status: 'Aktiv',
      }) as Project & { id: string },
    );

  it('sagt es, sobald die Grenze erreicht ist', async () => {
    listActiveProjects.mockResolvedValue(viele(50));
    render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);

    expect(await screen.findByText(/zeigt 50 laufende Baustellen: die zugeteilten, die zuletzt gebuchten und die jüngsten\. Jede andere findet die Suche/)).toBeInTheDocument();
  });

  /*
    A11 (Durchsicht 15.11.2026): über die Grenze hinaus half nur der Umweg
    über „Baustellen“. Jetzt sucht die Datenbank über alle.
  */
  it('findet über die Suche eine Baustelle jenseits der Grenze und wählt sie', async () => {
    listActiveProjects.mockResolvedValue(viele(50));
    gesucht = [{ id: 'weit', companyId: 'perl', projectNumber: '2026-777', customerName: 'Kunde Weit', status: 'Aktiv' } as Project & { id: string }];
    const gewaehlt = vi.fn();
    render(<BaustellenSelect companyId="perl" value="" onChange={gewaehlt} />);
    await userEvent.type(await screen.findByLabelText('Andere Baustelle suchen'), '777');
    await userEvent.click(await screen.findByText('Kunde Weit (2026-777)'));
    expect(gewaehlt).toHaveBeenCalledWith('2026-777', expect.objectContaining({ id: 'weit' }));
    gesucht = [];
  });

  /*
    WER VORNE STEHT, HÄNGT AN DER PERSON (L-6): die Datenbank bekommt gesagt,
    für wen gewählt wird. Gegenprobe (gesehen): vorher wurde ohne Grenze und
    ohne Person gefragt.
  */
  it('fragt fünfzig, für die Person, für die gebucht wird — und beim Wechsel neu, ohne die Wahl zu verlieren', async () => {
    const gewaehlt = { id: 'w', companyId: 'perl', projectNumber: 'B-77', customerName: 'Nur bei Max', status: 'Aktiv' } as Project & { id: string };
    listActiveProjects.mockImplementation(async (_c, _m, fuer) => (fuer === 'max' ? [gewaehlt, ...aktiv] : aktiv));
    listProjectsByNumbers.mockResolvedValue([]);
    const { rerender } = render(<BaustellenSelect companyId="perl" value="B-77" onChange={vi.fn()} meineUid="max" />);
    await screen.findByText('Nur bei Max (B-77)');
    expect(listActiveProjects).toHaveBeenLastCalledWith('perl', 50, 'max');
    rerender(<BaustellenSelect companyId="perl" value="B-77" onChange={vi.fn()} meineUid="eva" />);
    await waitFor(() => expect(listActiveProjects).toHaveBeenLastCalledWith('perl', 50, 'eva'));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('combobox')).toHaveValue('B-77');
    expect(screen.getByRole('combobox')).toBeEnabled();
  });

  it('schweigt bei einem gewöhnlichen Betrieb', async () => {
    // Unter der Grenze steht alles im Feld. Ein Hinweis, der dort erschiene,
    // wäre täglicher Lärm über dem Feld, das der Monteur bei jeder Buchung
    // bedient.
    listActiveProjects.mockResolvedValue(viele(40));
    render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);

    await screen.findByText(/Kunde 0/);
    expect(screen.queryByText(/zeigt \d+ laufende/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Andere Baustelle suchen')).toBeNull();
  });

  it('verwechselt den Ausweichweg nicht mit der Grenze', async () => {
    /*
      Gibt es keine laufende Baustelle, weicht die Komponente auf die zuletzt
      angelegten aus — und die bringen ihre EIGENE Grenze mit. Dort „50 laufende
      Baustellen" zu behaupten wäre schlicht falsch: laufend ist
      keine davon.
    */
    listActiveProjects.mockResolvedValue([]);
    listRecentProjects.mockResolvedValue(viele(50));
    render(<BaustellenSelect companyId="perl" value="" onChange={vi.fn()} />);

    expect(await screen.findByText(/Keine laufende Baustelle/)).toBeInTheDocument();
    expect(screen.queryByText(/zeigt \d+ laufende/)).not.toBeInTheDocument();
  });
});

/*
  TESTBERICHT RUNDE 6, G3: im Aufteilen-Dialog stand zweimal „CT Bau GmbH
  (Claude-Test) (PR-2026-0…“ — die unterscheidende Nummer war abgeschnitten.
  In der Zeiterfassung steht sie jetzt vorn; im Büro bleibt der Kunde vorn.
*/
describe('Baustellenauswahl — Nummer vorn (Runde 6, G3)', () => {
  const zwei: (Project & { id: string })[] = [
    { id: 'a', companyId: 'perl', projectNumber: 'PR-2026-0193', customerName: 'CT Bau GmbH (Claude-Test)', status: 'Aktiv' },
    { id: 'b', companyId: 'perl', projectNumber: 'PR-2026-0189', customerName: 'CT Bau GmbH (Claude-Test)', status: 'Aktiv' },
  ];
  const beschriftungen = () =>
    screen.getAllByRole('option').map((o) => o.textContent).filter((t) => t !== '— wählen —');

  it('mit `nummerVorn`: „PR-2026-0189 · CT Bau GmbH …“', async () => {
    listActiveProjects.mockResolvedValue(zwei);
    render(<BaustellenSelect companyId="perl" value="" onChange={() => undefined} nummerVorn />);
    await screen.findByText('PR-2026-0189 · CT Bau GmbH (Claude-Test)');
    expect(beschriftungen()).toEqual(['PR-2026-0189 · CT Bau GmbH (Claude-Test)', 'PR-2026-0193 · CT Bau GmbH (Claude-Test)']);
  });

  it('Gegenprobe: ohne bleibt es „Kunde (Nummer)“ — für Einsatz, Rechnung, Bestellung, Schein', async () => {
    listActiveProjects.mockResolvedValue(zwei);
    render(<BaustellenSelect companyId="perl" value="" onChange={() => undefined} />);
    await screen.findByText('CT Bau GmbH (Claude-Test) (PR-2026-0189)');
  });
});

/*
  C3 (E91): ZWEI BAUSTELLEN EINES KUNDEN. „Familie Huber (B-0147)“ und
  „Familie Huber (B-0152)“ unterschied nur die Nummer; die Kurzbezeichnung
  steht jetzt dabei — im Büro hinter dem Kunden, in der Zeiterfassung
  hinter der Nummer.
*/
describe('Baustellenauswahl — mit Kurzbezeichnung (C3, E91)', () => {
  const huber: (Project & { id: string })[] = [
    { id: 'a', companyId: 'perl', projectNumber: 'B-0147', customerName: 'Familie Huber', bezeichnung: 'Bad', status: 'Aktiv' },
    { id: 'b', companyId: 'perl', projectNumber: 'B-0152', customerName: 'Familie Huber', bezeichnung: 'Heizung', status: 'Aktiv' },
  ];
  const beschriftungen = () =>
    screen.getAllByRole('option').map((o) => o.textContent).filter((t) => t !== '— wählen —');

  it('im Büro: „Familie Huber · Bad (B-0147)“', async () => {
    listActiveProjects.mockResolvedValue(huber);
    render(<BaustellenSelect companyId="perl" value="" onChange={() => undefined} />);
    await screen.findByText('Familie Huber · Bad (B-0147)');
    expect(beschriftungen()).toEqual(['Familie Huber · Bad (B-0147)', 'Familie Huber · Heizung (B-0152)']);
  });

  it('in der Zeiterfassung: „B-0147 · Familie Huber · Bad“', async () => {
    listActiveProjects.mockResolvedValue(huber);
    render(<BaustellenSelect companyId="perl" value="" onChange={() => undefined} nummerVorn />);
    await screen.findByText('B-0147 · Familie Huber · Bad');
  });
});

it('behält eine bereits aufgezeichnete Timer-Baustelle bei fehlender Verbindung prüfbar', async () => {
  listActiveProjects.mockRejectedValue(new TypeError('Failed to fetch'));
  const onChange = vi.fn();
  render(<BaustellenSelect companyId="perl" value="B-001" bekannteNummer="B-001" onChange={onChange} />);
  await screen.findByRole('option', { name: 'B-001 · aufgezeichnete Baustelle' });
  expect(screen.getByLabelText('Baustelle')).toHaveValue('B-001');
  expect(screen.getByLabelText('Baustelle')).toBeEnabled();
  expect(screen.queryByRole('option', { name: /Familie Huber/ })).not.toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText('Baustelle'), '');
  expect(onChange).toHaveBeenCalledWith('');
});
