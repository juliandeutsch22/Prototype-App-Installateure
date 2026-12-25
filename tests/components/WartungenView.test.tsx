import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { handlung } from './handlung';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Customer, Role, Wartung } from '@/types';
import { kundeWaehlen } from './kundenAuswahl';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * Die Wartungsansicht — geprüft wird der ABLAUF, nicht die Liste.
 *
 * Der Wert dieses Bereichs hängt an einem einzigen Schritt: dem Eintragen der
 * erledigten Wartung, mit dem der nächste Termin nachrückt. Ohne ihn wäre das
 * hier nach einem Jahr eine Sammlung roter Zeilen, die niemand mehr ansieht —
 * dieselbe Karteileiche wie vorher im Kalender, nur auf einem Bildschirm.
 *
 * Deshalb prüft dieser Test genau das: was die Ansicht als anstehend zeigt,
 * und was beim Eintragen tatsächlich in die Datenschicht geht.
 */

/**
 * „Heute" im Test. Fest verdrahtet, weil die Ansicht `todayStr()` benutzt —
 * ein Test, der mit dem echten Datum rechnet, hätte an genau einem Tag im
 * Jahr ein anderes Ergebnis.
 */
const HEUTE = '2026-06-01';
vi.mock('@/lib/time', async () => {
  const echt = await vi.importActual<typeof import('@/lib/time')>('@/lib/time');
  return { ...echt, todayStr: () => HEUTE };
});

const wartung = (
  id: string,
  customerName: string,
  faelligAm: string,
  extra: Partial<Wartung> = {},
): Wartung & { id: string } => ({
  id,
  companyId: 'perl',
  customerId: `k-${id}`,
  customerName,
  anlage: 'Therme Vaillant ecoTEC',
  intervallMonate: 12,
  faelligAm,
  aktiv: true,
  ...extra,
});

/*
  Vier Vereinbarungen, die zusammen die ganze Skala abdecken: längst
  überfällig, in zwei Wochen fällig, erst im Herbst, und eine ruhende, die
  trotz weit zurückliegendem Termin NICHT anstehen darf.
*/
let bestand: (Wartung & { id: string })[] = [];

const listWartungen = vi.fn(async () => bestand);
const getWartung = vi.fn(async (_c: string, id: string): Promise<(Wartung & { id: string }) | null> => bestand.find((w) => w.id === id) ?? null);
const wartungErledigt = vi.fn(async () => undefined);
const createWartung = vi.fn(async () => 'neu');
const updateWartung = vi.fn(async () => undefined);

const wartungEingeplant = vi.fn(async () => undefined);
const wartungEinplanen = vi.fn(async (_id: string, nummer: string | null) => nummer ?? 'B-2026-0015');
const suchen = vi.fn(async (_c: string, begriff: string) =>
  bestand.filter((w) => `${w.customerName} ${w.anlage} ${w.address ?? ''}`.toLowerCase().includes(begriff.toLowerCase())));
/** Hinterlässt wie die Datenbank einen neuen Stand. */
const wartungTagBerichtigen = vi.fn(async () => 4711);
/* Die festgehaltenen Ausführungen (17 G) — leer wie bei einer Anlage von vor dem 12.10.2026. */
const listAusfuehrungen = vi.fn(async (): Promise<{ id: string; companyId: string; wartungId: string; am: string; baustelle?: string }[]> => []);

vi.mock('@/lib/db/wartungen', () => ({
  listWartungen: () => listWartungen(),
  createWartung: (...a: unknown[]) => createWartung(...(a as [])),
  updateWartung: (...a: unknown[]) => updateWartung(...(a as [])),
  deleteWartung: vi.fn(async () => undefined),
  wartungErledigt: (...a: unknown[]) => wartungErledigt(...(a as [])),
  wartungEinplanen: (...a: Parameters<typeof wartungEinplanen>) => wartungEinplanen(...a),
  wartungEingeplant: (...a: unknown[]) => wartungEingeplant(...(a as [])),
  wartungTagBerichtigen: (...a: unknown[]) => wartungTagBerichtigen(...(a as [])),
  listAusfuehrungen: () => listAusfuehrungen(),
  // A9: der Sprung von der Startseite holt die Wartung einzeln.
  getWartung: (c: string, id: string) => getWartung(c, id),
  /* Die Suche des Servers: hier über den Bestand, wie die Datenbank mitten im Wort. */
  searchWartungen: (c: string, b: string) => suchen(c, b),
}));

/*
  Die Baustellen kommen nur wegen der Projektnummern herein: daraus entsteht
  der Vorschlag, und gegen sie wird geprüft, ob die Nummer noch frei ist.
*/
let baustellen: { projectNumber: string }[] = [];
const createProject = vi.fn<(a0: string, a1: Record<string, unknown>) => Promise<string>>(
  async () => 'p-neu',
);
/** D2-B11: die laufenden Baustellen des Kunden im Dialog „Erledigt“. */
const laufende = vi.fn<(c: string, kunde: string) => Promise<unknown[]>>(async () => []);
const listRecentProjects = vi.fn(async () => baustellen);
const reserveProjectNumber = vi.fn<(a0: string, a1: unknown) => Promise<string | null>>(
  async () => 'B-2026-0015',
);
/*
  DIE NÄCHSTE NUMMER VOM SERVER (Befund aus G12). Ohne Angabe scheitert die
  Abfrage — wie ohne Verbindung; dann gilt der bisherige Vorschlag mit dem
  Jahr des Geräts. Einzelne Prüfungen liefern ein abweichendes Serverjahr.
*/
const naechsteNummernImJahr = vi.fn<() => Promise<{ jahr: number; rechnung: number; angebot: number; baustelle: number }>>(
  async () => { throw new Error('offline'); },
);
vi.mock('@/lib/db/company', () => ({ naechsteNummernImJahr: () => naechsteNummernImJahr() }));
vi.mock('@/lib/db/projects', () => ({
  listRecentProjects: () => listRecentProjects(),
  createProject: (c: string, p: Record<string, unknown>) => createProject(c, p),
  reserveProjectNumber: (c: string, o: unknown) => reserveProjectNumber(c, o),
  // A11: nach „Erledigt“ die eingeplante Baustelle — offen bietet die Meldung das Abschließen an.
  listLaufendeDesKunden: (c: string, k: string) => laufende(c, k),
  searchProjects: vi.fn(async () => []),
  listProjectsByIds: vi.fn(async () => []),
  listProjectsByNumbers: async (_c: string, nummern: string[]) =>
    nummern.map((n) => ({ id: `p-${n}`, companyId: 'perl', projectNumber: n, customerName: 'X', status: 'Aktiv' })),
}));

const kunden: (Customer & { id: string })[] = [
  { id: 'k1', companyId: 'perl', name: 'Hausverwaltung Nord' },
];
vi.mock('@/lib/db/customers', async () => (await import('./kundenAuswahl')).kundenAttrappe(() => kunden));

let rolle: Role = 'Geschäftsführung';
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({
    user: {
      uid: 'chef',
      email: 'chefin@perl.at',
      name: 'Julian Deutsch',
      role: rolle,
      companyId: 'perl',
      docId: 'chef',
    },
    company: { id: 'perl', name: 'Perl Installationen' },
    loading: false,
    error: null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    resetPassword: vi.fn(),
    reloadCompany: vi.fn(),
  }),
}));

const { default: WartungenView } = await import('@/features/maintenance/WartungenView');

function zeichne() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <WartungenView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/*
  EIN FESTER TAG. Die neue Baustelle trägt das laufende Jahr in ihrer Nummer
  („B-2026-…“). Ab dem 1.1.2027 hieße sie anders, ohne dass sich etwas
  geändert hätte.
*/
beforeEach(() => {
  naechsteNummernImJahr.mockReset();
  naechsteNummernImJahr.mockRejectedValue(new Error('offline'));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T10:00:00+02:00'));
});

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  // Der Entwurf eines „Neu“-Fensters lebt über das Schließen hinaus — nicht in die nächste Prüfung.
  zwischenspeicherFuer(null, null);
  zwischenspeicherFuer('chef', 'perl');
  rolle = 'Geschäftsführung';
  bestand = [
    wartung('w1', 'Bäckerei Stein', '2026-04-10', { zuletztAm: '2025-04-10' }),
    wartung('w2', 'Hausverwaltung Nord', '2026-06-14'),
    wartung('w3', 'Familie Huber', '2026-11-02'),
    wartung('w4', 'Gasthaus Alt', '2025-01-01', { aktiv: false }),
  ];
  baustellen = [{ projectNumber: '2026-014' }, { projectNumber: '2025-087' }];
  listWartungen.mockClear();
  wartungErledigt.mockClear();
  createWartung.mockClear();
  updateWartung.mockReset();
  updateWartung.mockResolvedValue(undefined);
  getWartung.mockReset();
  getWartung.mockImplementation(async (_c, id) => bestand.find((w) => w.id === id) ?? null);
  wartungEingeplant.mockClear();
  wartungEinplanen.mockClear();
  suchen.mockClear();
  wartungTagBerichtigen.mockClear();
  listAusfuehrungen.mockReset();
  listAusfuehrungen.mockResolvedValue([]);
  createProject.mockClear();
  listRecentProjects.mockClear();
  listRecentProjects.mockResolvedValue(baustellen);
});

/**
 * Der Abschnitt „Steht an" als eigener Bereich, ohne den Bestand darunter.
 *
 * GEWARTET WIRD AUF DIE DATEN, NICHT AUF DIE ÜBERSCHRIFT. Die Karte trägt
 * ihren Titel schon während des Ladens — „Steht an (0)" neben einem
 * Skelettblock. Ein `findByText(/^Steht an/)` ist damit sofort erfüllt, und
 * die Zusicherung danach läuft gegen den Ladezustand.
 *
 * Genau daran ist der Testlauf auf `main` gescheitert, nachdem er im
 * Zweig zweimal grün war: der Fehler hing an der Laufzeit der Maschine, nicht
 * am Code. Ein Test, der von der Tagesform abhängt, ist schlimmer als keiner
 * — er blockiert den Deploy und man sucht die Ursache im Falschen.
 */
async function anstehendeZeilen() {
  /*
    Irgendeine echte Zeile: sie erscheint erst, wenn die Abfrage zurück ist.
    `findAll`, weil der Test auch dann tragen soll, wenn dieselbe Vereinbarung
    an zwei Stellen steht (etwa im Seitenfenster).
  */
  await screen.findAllByText(/Bäckerei Stein/);
  /*
    SEIT DER LINIE „LOT“ sind „Steht an“ und „Alle“ zwei Ansichten derselben
    Liste (Segmente), keine zwei Karten. Die Liste ist die Karte, in der die
    Auswahl steht; „Steht an“ ist die Vorgabe.
  */
  const wahl = screen.getByRole('group', { name: 'Wartungen zeigen' });
  expect(handlung({ name: /^Steht an( \d+)?$/ }, wahl)).toHaveAttribute('aria-pressed', 'true');
  const karte = wahl.closest('section');
  if (!karte) throw new Error('Liste „Steht an“ nicht gefunden');
  return within(karte as HTMLElement);
}

/**
 * Wartet, bis die Ansicht fertig geladen hat — für Tests ohne Zeilenbezug.
 * Auf eine anstehende Zeile: „Familie Huber“ (erst im Herbst) steht seit der
 * Linie „Lot“ nur unter „Alle“.
 */
async function geladen() {
  await screen.findAllByText(/Bäckerei Stein/);
}

/** Zur Ansicht „Alle“ wechseln — der ganze Bestand. */
async function alleZeigen(nutzer: ReturnType<typeof userEvent.setup>) {
  await nutzer.click(handlung({ name: 'Alle' }));
}

describe('Wartungen', () => {
  it('zeigt oben nur, was wirklich ansteht', async () => {
    zeichne();
    const an = await anstehendeZeilen();

    // Überfällig und binnen Vorlauf fällig: ja.
    expect(an.getByText(/Bäckerei Stein/)).toBeTruthy();
    expect(an.getByText(/Hausverwaltung Nord/)).toBeTruthy();
    // Im November: nein.
    expect(an.queryByText(/Familie Huber/)).toBeNull();
    /*
      Die ruhende Vereinbarung ist der Fall, der ohne eigene Prüfung
      durchrutscht: ihr Termin liegt über ein Jahr zurück, sie wäre unter
      jeder reinen Datumsbetrachtung die dringendste Zeile der Seite.
    */
    expect(an.queryByText(/Gasthaus Alt/)).toBeNull();
  });

  it('nennt die Überfälligkeit in Tagen, nicht nur als Farbe', async () => {
    zeichne();
    const an = await anstehendeZeilen();
    // 10. April bis 1. Juni sind 52 Tage.
    expect(an.getByText('Seit 52 Tagen überfällig')).toBeTruthy();
  });

  it('trägt eine erledigte Wartung ein und rückt den Termin nach', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const an = await anstehendeZeilen();

    const zeile = an.getByText(/Bäckerei Stein/).closest('li');
    await nutzer.click(handlung({ name: 'Erledigt' }, zeile as HTMLElement));

    /*
      Der Dialog nennt den künftigen Termin, BEVOR jemand bestätigt. Wer eine
      Wartung einträgt, verschiebt damit eine Zusage um ein Jahr; das soll
      nicht erst hinterher in der Liste auffallen.
    */
    expect(screen.getByText(/Nächster Termin: 01\.06\.2027/)).toBeTruthy();

    await nutzer.click(handlung({ name: 'Eintragen' }));

    expect(wartungErledigt).toHaveBeenCalledWith('w1', {
      erledigtAm: HEUTE,
      intervallMonate: 12,
      projectNumber: undefined,
    });
  });

  it('trägt keinen Tag aus der Zukunft als erledigt ein (G23)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const an = await anstehendeZeilen();
    const zeile = an.getByText(/Bäckerei Stein/).closest('li');
    await nutzer.click(handlung({ name: 'Erledigt' }, zeile as HTMLElement));
    const tag = screen.getByLabelText('Gewartet am');
    expect(tag).toHaveAttribute('max', HEUTE);
    await nutzer.clear(tag);
    await nutzer.type(tag, '2026-06-02');
    expect(screen.getByText(/Der Tag liegt in der Zukunft/)).toBeTruthy();
    await nutzer.click(handlung({ name: 'Eintragen' }));
    expect(wartungErledigt).not.toHaveBeenCalled();
  });

  it('rechnet den neuen Termin mit dem im Dialog geänderten Intervall', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const an = await anstehendeZeilen();

    const zeile = an.getByText(/Bäckerei Stein/).closest('li');
    await nutzer.click(handlung({ name: 'Erledigt' }, zeile as HTMLElement));

    await nutzer.selectOptions(screen.getByLabelText('Intervall ab jetzt'), '24');
    // Zwei Jahre, nicht eines — und die Vorschau sagt es vor dem Bestätigen.
    expect(screen.getByText(/Nächster Termin: 01\.06\.2028/)).toBeTruthy();

    await nutzer.click(handlung({ name: 'Eintragen' }));
    expect(wartungErledigt).toHaveBeenCalledWith(
      'w1',
      expect.objectContaining({ intervallMonate: 24 }),
    );
  });

  it('lädt die Liste nach dem Eintragen neu, damit der Termin nicht alt stehenbleibt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const an = await anstehendeZeilen();
    expect(listWartungen).toHaveBeenCalledTimes(1);

    const zeile = an.getByText(/Bäckerei Stein/).closest('li');
    await nutzer.click(handlung({ name: 'Erledigt' }, zeile as HTMLElement));
    await nutzer.click(handlung({ name: 'Eintragen' }));

    expect(listWartungen).toHaveBeenCalledTimes(2);
  });

  /*
    PRÜFLAUF 24.09.2026, D14: jede fällige Wartung stand zweimal mit denselben
    Knöpfen auf der Seite — oben unter „Steht an", unten im Bestand —, und wer
    unten „Erledigt" drückte, suchte oben, warum sie noch dasteht. Seit der
    Linie „Lot“ sind beides Ansichten derselben Liste; geschützt bleibt, dass
    eine Vereinbarung nur EINMAL mit ihren Knöpfen dasteht — in jeder Ansicht.
  */
  it('trägt eine fällige Wartung nur einmal mit ihren Knöpfen (Prüflauf 24.09.2026, D14)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await anstehendeZeilen();
    expect(screen.getAllByText(/Bäckerei Stein/)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Erledigt' })).toHaveLength(2); // Bäckerei Stein und Hausverwaltung Nord

    await alleZeigen(nutzer);
    expect(screen.getAllByText(/Bäckerei Stein/)).toHaveLength(1);
    const zeile = screen.getByText(/Bäckerei Stein/).closest('li') as HTMLElement;
    expect(within(zeile).getAllByRole('button', { name: 'Erledigt' })).toHaveLength(1);
  });

  it('bietet der Verwaltung kein Eintragen an — sie darf es serverseitig nicht', async () => {
    rolle = 'Verwaltung';
    zeichne();
    const an = await anstehendeZeilen();
    expect(an.getByText(/Bäckerei Stein/)).toBeTruthy();
    expect(an.queryByRole('button', { name: 'Erledigt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Neue Wartung' })).toBeNull();
  });

  it('legt keine Wartung ohne Termin an', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();

    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', await screen.findByRole('dialog', { name: 'Neue Wartung' }));
    await nutzer.type(screen.getByLabelText('Anlage'), 'Therme im Stiegenhaus');
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));

    expect(createWartung).not.toHaveBeenCalled();
    expect(await screen.findByText(/Ohne Termin wüsste niemand/)).toBeTruthy();
  });

  it('schlägt aus der letzten Wartung den nächsten Termin vor', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();

    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    const zuletzt = screen.getByLabelText('Zuletzt gewartet') as HTMLInputElement;
    await nutzer.type(zuletzt, '2026-03-15');
    await nutzer.tab();

    expect((screen.getByLabelText('Nächster Termin') as HTMLInputElement).value).toBe('2027-03-15');
  });

  it('rechnet den Termin neu, sobald sich das Intervall ändert (M39)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();

    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    await nutzer.type(screen.getByLabelText('Zuletzt gewartet'), '2026-01-31');
    await nutzer.selectOptions(screen.getByLabelText('Intervall'), '6');
    // Monatsende bleibt Monatsende — wie in der Datenbank.
    expect((screen.getByLabelText('Nächster Termin') as HTMLInputElement).value).toBe('2026-07-31');
    expect(screen.getByText(/plus Intervall berechnet/)).toBeTruthy();
  });

  it('speichert Anlagendaten und Preis (M39)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();

    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', await screen.findByRole('dialog', { name: 'Neue Wartung' }));
    await nutzer.type(screen.getByLabelText('Anlage'), 'Therme');
    await nutzer.type(screen.getByLabelText('Zuletzt gewartet'), '2026-03-15');
    await nutzer.type(screen.getByLabelText('Hersteller'), 'Vaillant');
    await nutzer.type(screen.getByLabelText('Typ'), 'ecoTEC plus');
    await nutzer.type(screen.getByLabelText('Seriennummer'), '21184500');
    await nutzer.type(screen.getByLabelText('Baujahr'), '2018');
    await nutzer.type(screen.getByLabelText(/Preis je Wartung/), '149');
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));

    await waitFor(() => expect(createWartung).toHaveBeenCalled());
    expect((createWartung.mock.calls[0] as unknown[])[1]).toMatchObject({
      hersteller: 'Vaillant', typ: 'ecoTEC plus', seriennummer: '21184500', baujahr: 2018, preis: 149,
      faelligAm: '2027-03-15',
    });
  });

  /*
    RUNDE 6, G23: „Zuletzt gewartet 01.12.2026“ (am 27.10.) und „Bj. 2030“
    wurden ohne Rückfrage gespeichert, die Erledigt-Maske begrenzte das Datum nicht.
  */
  it('speichert keinen Wartungstag aus der Zukunft (G23)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', await screen.findByRole('dialog', { name: 'Neue Wartung' }));
    await nutzer.type(screen.getByLabelText('Anlage'), 'Therme');
    await nutzer.type(screen.getByLabelText('Zuletzt gewartet'), '2026-12-01');
    expect(screen.getByLabelText('Zuletzt gewartet')).toHaveAttribute('max', HEUTE);
    expect(screen.getByText(/Der Tag liegt in der Zukunft/)).toBeTruthy();
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    expect(createWartung).not.toHaveBeenCalled();
  });

  it('speichert kein Baujahr aus der Zukunft — das laufende Jahr geht (G23)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', await screen.findByRole('dialog', { name: 'Neue Wartung' }));
    await nutzer.type(screen.getByLabelText('Anlage'), 'Therme');
    await nutzer.type(screen.getByLabelText('Zuletzt gewartet'), '2026-03-15');
    await nutzer.type(screen.getByLabelText('Baujahr'), '2030');
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    expect(createWartung).not.toHaveBeenCalled();
    expect(screen.getAllByText(/Das Baujahr liegt in der Zukunft — höchstens 2026/).length).toBeGreaterThan(0);

    await nutzer.clear(screen.getByLabelText('Baujahr'));
    await nutzer.type(screen.getByLabelText('Baujahr'), '2026');
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    await waitFor(() => expect(createWartung).toHaveBeenCalled());
  });
});

/**
 * Aus der fälligen Wartung wird eine Baustelle.
 *
 * DIE SACKGASSE WAR DER PUNKT. Die Liste sagte, was fällig ist, und hörte
 * dort auf: Baustelle von Hand anlegen, Kunden abtippen, Adresse abtippen,
 * einplanen, und nach getaner Arbeit die Projektnummer in den
 * Erledigt-Dialog zurücktippen.
 *
 * Schlimmer als die Tipparbeit war, dass die Liste den Fortschritt nicht
 * kannte: „fällig" hiess sowohl „noch nichts passiert" als auch „steht
 * längst im Einsatzplan".
 */
describe('Baustelle aus einer Wartung', () => {
  it('schlägt die Nummer mit dem Jahr und der Zahl des Servers vor (Befund aus G12)', async () => {
    naechsteNummernImJahr.mockResolvedValue({ jahr: 2031, rechnung: 1001, angebot: 1, baustelle: 3 });
    listRecentProjects.mockResolvedValue([{ projectNumber: 'B-2026-0014' }]);
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10')];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findAllByText(/Bäckerei Stein/);
    await vi.waitFor(() => expect(naechsteNummernImJahr).toHaveBeenCalled());
    await nutzer.click((await screen.findAllByRole('button', { name: 'Einplanen' }))[0]);
    expect(await screen.findByLabelText(/Projektnummer/)).toHaveValue('B-2031-0003');
    expect(screen.getByText('Vorgeschlagen nach dem Schema des Betriebs — änderbar.')).toBeInTheDocument();
  });

  it('bleibt gleich ohne Verbindung: Jahr des Geräts — der Vorschlag heißt Beispiel', async () => {
    listRecentProjects.mockResolvedValue([{ projectNumber: 'B-2026-0014' }]);
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10')];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findAllByText(/Bäckerei Stein/);
    await nutzer.click((await screen.findAllByRole('button', { name: 'Einplanen' }))[0]);
    expect(await screen.findByLabelText(/Projektnummer/)).toHaveValue('B-2026-0015');
    expect(screen.getByText(/Beispiel nach dem Schema des Betriebs, ohne Verbindung zum Server/)).toBeInTheDocument();
  });

  it('legt sie mit Kunde, Standort und Anlage an und merkt sie vor', async () => {
    // Der Bestand nach dem Schema des Betriebs — Vorsatz B, wie ab Werk.
    listRecentProjects.mockResolvedValue([{ projectNumber: 'B-2026-0014' }]);
    reserveProjectNumber.mockClear();
    bestand = [
      wartung('w1', 'Bäckerei Stein', '2026-04-10', {
        address: 'Lindengasse 4/12',
        hinweis: 'Schlüssel bei Frau Berger',
      }),
    ];
    const nutzer = userEvent.setup();
    zeichne();

    await screen.findAllByText(/Bäckerei Stein/);
    await nutzer.click((await screen.findAllByRole('button', { name: 'Einplanen' }))[0]);

    /*
      VORGESCHLAGEN NACH DEM SCHEMA DES BETRIEBS, vergeben aus dem Zähler —
      derselbe Weg wie bei „Neue Baustelle". Bis zum 23.09.2026 stand hier
      „2026-015": ohne den Vorsatz, den der Betrieb eingestellt hat.
    */
    const feld = await screen.findByLabelText(/Projektnummer/);
    expect(feld).toHaveValue('B-2026-0015');

    await nutzer.click(handlung({ name: 'Baustelle anlegen' }));

    await vi.waitFor(() => expect(wartungEinplanen).toHaveBeenCalledWith('w1', null, 'B', '2026-04-10'));
    expect(createProject).not.toHaveBeenCalled();
    expect(wartungEingeplant).not.toHaveBeenCalled();
  });

  it('lässt eine eigene Nummer stehen und fasst den Zähler nicht an', async () => {
    // Manche Betriebe führen die Nummer des Auftraggebers.
    reserveProjectNumber.mockClear();
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10')];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findAllByText(/Bäckerei Stein/);
    await nutzer.click((await screen.findAllByRole('button', { name: 'Einplanen' }))[0]);
    const feld = await screen.findByLabelText(/Projektnummer/);
    await nutzer.clear(feld);
    await nutzer.type(feld, 'HV-Nord-7');
    await nutzer.click(handlung({ name: 'Baustelle anlegen' }));

    await vi.waitFor(() => expect(wartungEinplanen).toHaveBeenCalledWith('w1', 'HV-Nord-7', 'B', '2026-04-10'));
    expect(reserveProjectNumber).not.toHaveBeenCalled();
    expect(createProject).not.toHaveBeenCalled();
  });

  /*
    ZWEI BAUSTELLEN MIT DERSELBEN NUMMER wären der teuerste Fehler dieser
    Kette: Zeiten, Scheine und Rechnungen hängen an der Nummer, nicht an der
    Dokument-ID. Wer die Nummer von Hand überschreibt, geht am Zähler vorbei
    — deshalb wird beim Speichern noch einmal geprüft.
  */
  it('legt keine Baustelle auf eine schon vergebene Nummer', async () => {
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10')];
    const nutzer = userEvent.setup();
    zeichne();

    await screen.findAllByText(/Bäckerei Stein/);
    await nutzer.click((await screen.findAllByRole('button', { name: 'Einplanen' }))[0]);

    const feld = await screen.findByLabelText(/Projektnummer/);
    await nutzer.clear(feld);
    await nutzer.type(feld, '2026-014');
    await nutzer.click(handlung({ name: 'Baustelle anlegen' }));

    expect(await screen.findByText(/schon vergeben/)).toBeInTheDocument();
    expect(createProject).not.toHaveBeenCalled();
  });

  it('zeigt eine eingeplante Wartung als eingeplant und bietet sie nicht erneut an', async () => {
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10', { offeneBaustelle: '2026-014' })];
    zeichne();

    await screen.findAllByText(/Bäckerei Stein/);
    expect(screen.getAllByText(/Eingeplant auf Baustelle/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Einplanen' })).not.toBeInTheDocument();
  });

  it('füllt den Erledigt-Dialog mit der eingeplanten Baustelle', async () => {
    // Die Nummer kennt die App — niemand soll sie abtippen und sich dabei
    // vertippen. Genau daran hing vorher die Verbindung in die Historie.
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10', { offeneBaustelle: '2026-014' })];
    const nutzer = userEvent.setup();
    zeichne();

    await screen.findAllByText(/Bäckerei Stein/);
    await nutzer.click((await screen.findAllByRole('button', { name: 'Erledigt' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Wartung erledigt eintragen' });
    expect(within(dialog).getByText('Bäckerei Stein (2026-014)')).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Eintragen' }, dialog));
    expect(wartungErledigt).toHaveBeenCalledWith('w1', expect.objectContaining({ projectNumber: '2026-014' }));
  });

  it('bietet an einer erst im Herbst fälligen Wartung nichts zum Anlegen', async () => {
    // Sonst legte jemand Baustellen auf Vorrat an, und der Einsatzplan füllte
    // sich mit Arbeit, die noch ein halbes Jahr Zeit hat.
    bestand = [wartung('w3', 'Familie Huber', '2026-11-02')];
    const nutzer = userEvent.setup();
    zeichne();

    // Unter „Steht an" steht sie gar nicht; unter „Alle" ohne den Knopf.
    expect(await screen.findByText(/steht keine Wartung an/)).toBeInTheDocument();
    await alleZeigen(nutzer);
    await screen.findAllByText(/Familie Huber/);
    expect(screen.queryByRole('button', { name: 'Einplanen' })).not.toBeInTheDocument();
    // Auch nicht im Seitenfenster der Anlage, wo alle Schritte stehen.
    await nutzer.click(handlung({ name: /^Familie Huber/ }));
    const fenster = await screen.findByRole('dialog', { name: 'Wartung' });
    expect(handlung({ name: 'Erledigt' }, fenster)).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'Einplanen' })).toBeNull();
  });
});

/*
  LINIE „LOT“ (Protokoll E6/E7): die Liste zeigt den Arbeitsstand, nach
  Dringlichkeit gruppiert, mit Suche und „Alle“; die ganze Zeile öffnet die
  Anlage im Seitenfenster, mit den Wartungen als Lot.
*/
describe('Wartungen auf der Linie „Lot“', () => {
  function zeichneMit(pfad: string) {
    return render(
      <MemoryRouter initialEntries={[pfad]}>
        <ToastProvider>
          <WartungenView />
        </ToastProvider>
      </MemoryRouter>,
    );
  }

  it('zeigt unter „Alle“ den ganzen Bestand — auch die späte und die ruhende', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    // Gegenprobe zum Arbeitsstand: dort fehlen beide.
    expect(screen.queryByText(/Familie Huber/)).toBeNull();
    expect(screen.queryByText(/Gasthaus Alt/)).toBeNull();
    await alleZeigen(nutzer);
    expect(screen.getByText(/Familie Huber/)).toBeInTheDocument();
    expect(screen.getByText(/Gasthaus Alt/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Alle Vereinbarungen/ })).toHaveTextContent(/^4\s*Alle Vereinbarungen$/);
  });

  it('nimmt die Ansicht aus der Adresse — als Lesezeichen', async () => {
    zeichneMit('/wartungen?ansicht=alle');
    expect(await screen.findByText(/Familie Huber/)).toBeInTheDocument();
    expect(handlung({ name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('gruppiert nach Dringlichkeit: überfällig vor fällig', async () => {
    zeichne();
    await geladen();
    const koepfe = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(koepfe).toEqual(['1 Überfällig', '1 Fällig in den nächsten 30 Tagen']);
  });

  it('zeigt je Gruppe höchstens 20 Zeilen, dann „und N weitere anzeigen“', async () => {
    const nutzer = userEvent.setup();
    bestand = Array.from({ length: 25 }, (_, i) =>
      wartung(`u${i}`, `Kunde ${String(i).padStart(2, '0')}`, `2026-05-${String(i + 1).padStart(2, '0')}`));
    zeichne();
    await screen.findByText('Kunde 00');
    expect(screen.getAllByRole('button', { name: 'Erledigt' })).toHaveLength(20);
    await nutzer.click(handlung({ name: 'und 5 weitere anzeigen' }));
    expect(screen.getAllByRole('button', { name: 'Erledigt' })).toHaveLength(25);
  });

  it('ein Weg am Listenende: erst die Gruppe ganz, dann nachladen — der Satz bleibt (D2-B11)', async () => {
    const nutzer = userEvent.setup();
    bestand = Array.from({ length: 200 }, (_, i) => wartung(`u${i}`, `Kunde ${i}`, i < 25 ? '2026-05-01' : '2027-01-01'));
    zeichne();
    const satz = '200 von möglicherweise mehr geladen. Die Suche geht nur über diese.';
    expect(await screen.findByText(satz)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Weitere Vereinbarungen laden' })).toBeNull();
    await nutzer.click(handlung({ name: 'und 5 weitere anzeigen' }));
    expect(handlung({ name: 'Weitere Vereinbarungen laden' })).toBeInTheDocument();
    expect(screen.getByText(satz)).toBeInTheDocument();
  });

  it('zeigt einen Suchfehler mit Wiederholen und verwechselt ihn nicht mit fehlenden Treffern', async () => {
    suchen.mockRejectedValueOnce(new Error('Netz fehlt'));
    zeichne(); await geladen();
    fireEvent.change(screen.getByLabelText('Suche'), { target: { value: 'Nord' } });
    expect(await screen.findByText('Die Wartungssuche konnte nicht geladen werden.')).toBeInTheDocument();
    expect(screen.queryByText(/Kein Treffer/)).not.toBeInTheDocument();
    await userEvent.click(handlung({ name: /Erneut versuchen/ }));
    expect(await screen.findByText(/Hausverwaltung Nord/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Suche'), { target: { value: '' } });
    expect(await screen.findAllByText(/Bäckerei Stein/)).not.toHaveLength(0);
  });

  it('sucht auch im Arbeitsstand — und nur dort, wo die Wartung ansteht', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    await nutzer.type(screen.getByLabelText('Suche'), 'Nord');
    // Auf die Antwort warten: dazwischen steht das Gerüst, nicht die alte Liste.
    expect(await screen.findByText(/Hausverwaltung Nord/, {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.queryByText(/Bäckerei Stein/)).toBeNull();
  });

  it('öffnet mit der ganzen Zeile die Anlage — mit den Wartungen als Lot und allen Schritten', async () => {
    const nutzer = userEvent.setup();
    bestand = [
      wartung('w1', 'Bäckerei Stein', '2026-04-10', {
        zuletztAm: '2025-04-10', letzteBaustelle: 'B-2025-0031', hersteller: 'Vaillant', typ: 'ecoTEC', preis: 149,
      }),
    ];
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: /Bäckerei Stein/ })));
    const fenster = await screen.findByRole('dialog', { name: 'Wartung' });
    expect(within(fenster).getByText('Vaillant ecoTEC')).toBeInTheDocument();
    expect(within(fenster).getByText('€ 149,00 netto')).toBeInTheDocument();
    const lot = within(fenster).getByRole('list', { name: 'Wartungen dieser Anlage' });
    const punkte = within(lot).getAllByRole('listitem');
    expect(punkte.map((p) => p.querySelector('.lot-titel')?.textContent)).toEqual(['Zuletzt gewartet', 'Nächste Wartung']);
    expect(within(punkte[0]).getByText('Baustelle B-2025-0031')).toBeInTheDocument();
    expect(punkte[1]).toHaveAttribute('aria-current', 'step');
    expect(within(punkte[0]).getByText('10.04.2025')).toBeInTheDocument();

    // Gegenprobe zur Herbst-Wartung: die überfällige ohne Baustelle bietet das Anlegen an.
    expect(handlung({ name: 'Einplanen' }, fenster)).toBeInTheDocument();
    // „Bearbeiten“ steht unter „Steht an“ hier, nicht in der Zeile.
    expect(screen.getAllByRole('button', { name: 'Bearbeiten' })).toHaveLength(1);
    await nutzer.click(handlung({ name: 'Bearbeiten' }, fenster));
    expect(await screen.findByRole('dialog', { name: 'Wartung bearbeiten' })).toBeInTheDocument();
    expect(screen.getByLabelText('Anlage')).toHaveValue('Therme Vaillant ecoTEC');
  });

  it('zeigt jede festgehaltene Ausführung — die älteste zuerst, die letzte als „Zuletzt gewartet“', async () => {
    const nutzer = userEvent.setup();
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10', { zuletztAm: '2025-04-10', letzteBaustelle: 'B-2025-0031' })];
    listAusfuehrungen.mockResolvedValue([
      { id: 'a2', companyId: 'perl', wartungId: 'w1', am: '2025-04-10', baustelle: 'B-2025-0031' },
      { id: 'a1', companyId: 'perl', wartungId: 'w1', am: '2024-04-02', baustelle: 'B-2024-0012' },
    ]);
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: /Bäckerei Stein/ })));
    const fenster = await screen.findByRole('dialog', { name: 'Wartung' });
    const lot = await within(fenster).findByRole('list', { name: 'Wartungen dieser Anlage' });
    const punkte = within(lot).getAllByRole('listitem');
    expect(punkte.map((p) => p.querySelector('.lot-titel')?.textContent)).toEqual(['Gewartet', 'Zuletzt gewartet', 'Nächste Wartung']);
    expect(within(punkte[0]).getByText('02.04.2024')).toBeInTheDocument();
    expect(within(punkte[0]).getByText('Baustelle B-2024-0012')).toBeInTheDocument();
    expect(within(punkte[1]).getByText('10.04.2025')).toBeInTheDocument();
  });

  it('scheitert das Holen der Ausführungen, bleibt die letzte — und es steht da, was fehlt', async () => {
    const nutzer = userEvent.setup();
    listAusfuehrungen.mockRejectedValueOnce(new Error('offline'));
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: /Bäckerei Stein/ })));
    const fenster = await screen.findByRole('dialog', { name: 'Wartung' });
    const lot = await within(fenster).findByRole('list', { name: 'Wartungen dieser Anlage' });
    expect(within(lot).getAllByRole('listitem').map((p) => p.querySelector('.lot-titel')?.textContent))
      .toEqual(['Zuletzt gewartet', 'Nächste Wartung']);
    expect(within(fenster).getByText(/Die Liste der früheren Ausführungen konnte nicht geladen werden/)).toBeInTheDocument();

    listAusfuehrungen.mockResolvedValueOnce([
      { id: 'a1', companyId: 'perl', wartungId: 'w1', am: '2024-04-02' },
      { id: 'a2', companyId: 'perl', wartungId: 'w1', am: '2025-04-10' },
    ]);
    await nutzer.click(handlung({ name: /erneut/i }, fenster));
    await waitFor(() => expect(within(fenster).queryByText(/Die Liste der früheren Ausführungen konnte nicht geladen werden/)).toBeNull());
    expect(within(fenster).getAllByText('Gewartet')).toHaveLength(1);
  });

  it('trägt je Ansicht ihren zweiten Schritt: „Einplanen“ unter „Steht an“, „Bearbeiten“ unter „Alle“', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const an = await anstehendeZeilen();
    const zeile = () => screen.getByText(/Bäckerei Stein/).closest('li') as HTMLElement;
    expect(handlung({ name: 'Einplanen' }, zeile())).toBeInTheDocument();
    expect(an.queryByRole('button', { name: /^Wartung .* bearbeiten$/ })).toBeNull();

    await alleZeigen(nutzer);
    expect(handlung({ name: /^Wartung .* bearbeiten$/ }, zeile())).toBeInTheDocument();
    expect(within(zeile()).queryByRole('button', { name: 'Einplanen' })).toBeNull();
    // Ohne Seitenfenster direkt ins Formular — wie vor dem Umbau aus der Karte „Alle Vereinbarungen“.
    await nutzer.click(handlung({ name: /^Wartung .* bearbeiten$/ }, zeile()));
    expect(await screen.findByRole('dialog', { name: 'Wartung bearbeiten' })).toBeInTheDocument();
  });

  it('Gegenprobe: eine ruhende Vereinbarung hat keinen „jetzt“-Punkt', async () => {
    const nutzer = userEvent.setup();
    zeichneMit('/wartungen?ansicht=alle');
    await nutzer.click(await waitFor(() => handlung({ name: /^Gasthaus Alt/ })));
    const lot = within(await screen.findByRole('dialog', { name: 'Wartung' })).getByRole('list', { name: 'Wartungen dieser Anlage' });
    expect(within(lot).getByText('Ruht')).toBeInTheDocument();
    expect(lot.querySelector('[aria-current]')).toBeNull();
  });

  it('lässt die Verwaltung die Anlage ansehen, aber nichts darin ändern', async () => {
    rolle = 'Verwaltung';
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: /Bäckerei Stein/ })));
    const fenster = await screen.findByRole('dialog', { name: 'Wartung' });
    expect(within(fenster).getByRole('list', { name: 'Wartungen dieser Anlage' })).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: /Bearbeiten|Erledigt|Einplanen/ })).toBeNull();
  });
});

/*
  GEFUNDEN BEIM UMBAU (Paket angebote, 07.10.2026): „Bearbeiten“ holte die
  Anlagendaten nicht ins Formular. Die Felder standen leer da, und beim
  Speichern schrieb die Ansicht Hersteller, Typ und Seriennummer als leer
  zurück — wer nur den Hinweis änderte, löschte die Anlagendaten.
*/
describe('Eine Wartung mit Anlagendaten bearbeiten', () => {
  it('zeigt die gespeicherten Anlagendaten und behält sie beim Speichern', async () => {
    const nutzer = userEvent.setup();
    bestand = [
      wartung('w1', 'Bäckerei Stein', '2026-04-10', {
        customerId: 'k1', hersteller: 'Vaillant', typ: 'ecoTEC plus', seriennummer: '21184500', baujahr: 2018, preis: 149,
      }),
    ];
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: /Bäckerei Stein/ })));
    await nutzer.click(handlung({ name: 'Bearbeiten' }, await screen.findByRole('dialog', { name: 'Wartung' })));

    expect(screen.getByLabelText('Hersteller')).toHaveValue('Vaillant');
    expect(screen.getByLabelText('Seriennummer')).toHaveValue('21184500');
    await nutzer.clear(screen.getByLabelText('Hinweis'));
    await nutzer.type(screen.getByLabelText('Hinweis'), 'Schlüssel beim Nachbarn');
    await nutzer.click(handlung({ name: 'Speichern' }));

    await waitFor(() => expect(updateWartung).toHaveBeenCalled());
    // Seit N-P-4 geht nur mit, was geändert wurde — die Anlagendaten bleiben dadurch, wie sie sind.
    expect((updateWartung.mock.calls[0] as unknown[])[1]).toEqual({ hinweis: 'Schlüssel beim Nachbarn' });
  });
});

/*
  „ERLEDIGT“ EINES KOLLEGEN BLEIBT (Durchsicht 23.11.2026, N-P-4). Das
  Formular schrieb alles zurück, was beim Öffnen dastand: ein geänderter
  Hinweis setzte die Fälligkeit wieder auf den alten Tag, und die gewartete
  Anlage stand wieder als überfällig da.
*/
describe('Gleichzeitig bearbeitet und erledigt (N-P-4)', () => {
  const VORHER = { customerId: 'k1', zuletztAm: '2025-04-10', address: 'Hauptplatz 1', updatedAt: 1000 };
  const NACHHER = { ...VORHER, zuletztAm: '2026-10-19', updatedAt: 2000 };
  async function oeffnen(nutzer: ReturnType<typeof userEvent.setup>) {
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10', VORHER)];
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: /Bäckerei Stein/ })));
    await nutzer.click(handlung({ name: 'Bearbeiten' }, await screen.findByRole('dialog', { name: 'Wartung' })));
    updateWartung.mockImplementationOnce(async () => { throw Object.assign(new Error('Inzwischen anderswo geändert.'), { code: 'SL409' }); });
    getWartung.mockResolvedValue(wartung('w1', 'Bäckerei Stein', '2027-10-19', NACHHER));
  }

  it('ein geänderter Hinweis lässt die Fälligkeit in Ruhe und fragt nicht', async () => {
    const nutzer = userEvent.setup();
    await oeffnen(nutzer);
    await nutzer.type(screen.getByLabelText('Hinweis'), 'Schlüssel');
    await nutzer.click(handlung({ name: 'Speichern' }));
    await waitFor(() => expect(updateWartung).toHaveBeenCalledTimes(2));
    expect(updateWartung).toHaveBeenLastCalledWith('w1', { hinweis: 'Schlüssel' }, 2000);
    expect(screen.queryByText('Inzwischen geändert — übernehmen?')).toBeNull();
  });

  it('wer selbst am Termin geändert hat, wird gefragt', async () => {
    const nutzer = userEvent.setup();
    await oeffnen(nutzer);
    fireEvent.change(screen.getByLabelText('Nächster Termin'), { target: { value: '2026-11-20' } });
    await nutzer.click(handlung({ name: 'Speichern' }));
    expect(await screen.findByText(/während hier bearbeitet wurde: Zuletzt gewartet, Nächster Termin\./)).toBeInTheDocument();
    expect(updateWartung).toHaveBeenCalledTimes(1);
    await nutzer.click(handlung({ name: 'Übernehmen' }));
    expect(screen.getByLabelText('Nächster Termin')).toHaveValue('2027-10-19');
    expect(screen.getByLabelText('Zuletzt gewartet')).toHaveValue('2026-10-19');
  });

  it('ein geleerter Standort wird wirklich leer', async () => {
    const nutzer = userEvent.setup();
    await oeffnen(nutzer);
    updateWartung.mockReset();
    updateWartung.mockResolvedValue(undefined);
    await nutzer.clear(screen.getByLabelText(/^Standort/));
    await nutzer.click(handlung({ name: 'Speichern' }));
    await waitFor(() => expect(updateWartung).toHaveBeenCalledTimes(1));
    // Weggelassen hieße „nicht ändern“ — die Akte meldete „geändert“, und die Adresse stand weiter da.
    expect((updateWartung.mock.calls[0] as unknown[])[1]).toMatchObject({ address: null });
  });
});

/*
  DEN TAG DER LETZTEN WARTUNG BERICHTIGEN (Stand 18, G3). Ein falscher Tag in
  „Zuletzt gewartet“ stand nach dem Ändern als zweite Wartung im Verlauf. Mit
  dem Haken ersetzt der neue Tag den alten; ohne ihn bleibt es wie bisher.
  Gegenprobe: ohne die Änderung gibt es den Haken nicht (rot).
*/
describe('Den Tag der letzten Wartung berichtigen', () => {
  async function bearbeiten(nutzer: ReturnType<typeof userEvent.setup>) {
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: /Bäckerei Stein/ })));
    await nutzer.click(handlung({ name: 'Bearbeiten' }, await screen.findByRole('dialog', { name: 'Wartung' })));
  }
  const haken = () => screen.queryByRole('switch', { name: 'Der 10.04.2025 war falsch — berichtigen' });

  it('mit Haken: erst berichtigen, dann speichern', async () => {
    bestand = bestand.map((w) => ({ ...w, updatedAt: 1000 }));
    const nutzer = userEvent.setup();
    await bearbeiten(nutzer);
    expect(haken()).toBeNull();
    fireEvent.change(screen.getByLabelText('Zuletzt gewartet'), { target: { value: '2025-04-01' } });
    expect(haken()).not.toBeNull();
    await nutzer.click(haken()!);
    await nutzer.click(handlung({ name: 'Speichern' }));

    await waitFor(() => expect(updateWartung).toHaveBeenCalledTimes(1));
    expect(wartungTagBerichtigen).toHaveBeenCalledWith('w1', '2025-04-01', 1000);
    // Weiter geht es auf dem Stand, den das Berichtigen hinterlässt — nicht auf einem neu geladenen.
    expect((updateWartung.mock.calls[0] as unknown[])[2]).toBe(4711);
    expect(wartungTagBerichtigen.mock.invocationCallOrder[0]).toBeLessThan(updateWartung.mock.invocationCallOrder[0]);
  });

  it('gleich geblieben: ohne Haken wird nur gespeichert — eine weitere Wartung', async () => {
    const nutzer = userEvent.setup();
    await bearbeiten(nutzer);
    fireEvent.change(screen.getByLabelText('Zuletzt gewartet'), { target: { value: '2026-04-01' } });
    await nutzer.click(handlung({ name: 'Speichern' }));

    await waitFor(() => expect(updateWartung).toHaveBeenCalledTimes(1));
    expect((updateWartung.mock.calls[0] as unknown[])[1]).toMatchObject({ zuletztAm: '2026-04-01' });
    expect(wartungTagBerichtigen).not.toHaveBeenCalled();
  });

  it('wer den Tag zurückstellt, berichtigt nichts — auch mit Haken', async () => {
    const nutzer = userEvent.setup();
    await bearbeiten(nutzer);
    fireEvent.change(screen.getByLabelText('Zuletzt gewartet'), { target: { value: '2025-04-01' } });
    expect(haken()).not.toBeNull();
    await nutzer.click(haken()!);
    fireEvent.change(screen.getByLabelText('Zuletzt gewartet'), { target: { value: '2025-04-10' } });
    expect(haken()).toBeNull();
    await nutzer.click(handlung({ name: 'Speichern' }));
    await waitFor(() => expect(updateWartung).toHaveBeenCalledTimes(1));
    expect(wartungTagBerichtigen).not.toHaveBeenCalled();
  });
});

// Testbericht Runde 5, G8: die Seite hatte keine „Hilfe zu dieser Seite“.
describe('Hilfe zu dieser Seite (Runde 5, G8)', () => {
  it('erklärt „Steht an“ und die Handgriffe', async () => {
    zeichne();
    await userEvent.click(await waitFor(() => handlung({ name: 'Hilfe zu dieser Seite' })));
    expect(await screen.findByText(/„Erledigt“ rückt den nächsten Termin nach/)).toBeInTheDocument();
  });
});

/*
  DIE ZAHL AM REITER „STEHT AN“ (Design-Entwurf, Punkt 2): sie zählt
  Handlungsbedarf (Protokoll 7.7) — aber nur, wenn der ganze Bestand geladen
  ist. Eine Zahl aus einer Liste an ihrer Grenze wäre zu klein, ohne es zu
  sagen.
*/
describe('Die Zahl am Reiter „Steht an“', () => {
  it('zählt Überfälliges und bald Fälliges, nicht das Spätere und nicht das Ruhende', async () => {
    zeichne();
    await geladen();
    expect(handlung({ name: 'Steht an 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(handlung({ name: 'Alle' }).textContent).toBe('Alle');
  });

  it('die Suche ändert sie nicht — sie sagt, was ansteht, nicht was passt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    await nutzer.type(screen.getByRole('searchbox', { name: 'Suche' }), 'Stein');
    expect(handlung({ name: 'Steht an 2' })).toBeInTheDocument();
  });

  it('Gegenprobe: steht die Liste an ihrer Grenze (200), bleibt der Reiter ohne Zahl', async () => {
    bestand = Array.from({ length: 200 }, (_, i) =>
      wartung(`v${i}`, i === 0 ? 'Bäckerei Stein' : `Kunde ${i}`, i < 3 ? '2026-04-10' : '2027-03-01'),
    );
    zeichne();
    await geladen();
    const reiter = handlung({ name: 'Steht an' });
    expect(reiter.querySelector('.segment-anzahl')).toBeNull();
  });
});

/*
  ERST DER BESTAND, DANN DIE FRIST (29.10.2026). Ohne eine einzige
  Vereinbarung stand unter „Steht an“ „In den nächsten 30 Tagen steht keine
  Wartung an“ — das klang nach einem ruhigen Monat, nicht nach einem Bereich,
  der noch eingerichtet werden will.
*/
describe('Wartungen — der erste Bestand', () => {
  it('ohne Vereinbarung: „Deine erste Wartung.“ mit Zeichnung und „Neue Wartung“ — nicht die Frist', async () => {
    bestand = [];
    const nutzer = userEvent.setup();
    zeichne();
    const satz = await screen.findByRole('heading', { level: 2, name: 'Deine erste Wartung.' });
    expect(screen.queryByText(/steht keine Wartung an/)).toBeNull();
    // Beim ersten Besuch gibt es noch nichts zu filtern: keine Reiter, keine Suche.
    expect(screen.queryByRole('button', { name: /^Steht an/ })).toBeNull();
    const leer = satz.parentElement!;
    expect(leer.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'wartung');
    const knopf = handlung({ name: 'Neue Wartung' }, leer);
    // Am Handy steht „Neue Wartung“ schon im Daumenbereich des Seitenkopfs.
    expect(knopf.parentElement).toHaveClass('lot-naechster-schritt-breit');
    await nutzer.click(knopf);
    expect(await screen.findByLabelText('Anlage')).toBeInTheDocument();
  });

  it('ohne Recht zum Anlegen: derselbe Satz, aber kein Knopf', async () => {
    bestand = [];
    rolle = 'Verwaltung';
    zeichne();
    const leer = (await screen.findByRole('heading', { level: 2, name: 'Noch keine Wartung erfasst.' })).parentElement!;
    expect(within(leer).queryByRole('button')).toBeNull();
  });

  it('gleich geblieben: mit Vereinbarungen, aber nichts fällig — die Frist, ohne Zeichnung und ohne Knopf', async () => {
    bestand = [wartung('w3', 'Familie Huber', '2026-11-02')];
    zeichne();
    const satz = await screen.findByText('In den nächsten 30 Tagen steht keine Wartung an.');
    const leer = satz.parentElement!;
    expect(leer.querySelector('svg')).toBeNull();
    expect(within(leer).queryByRole('button')).toBeNull();
    expect(screen.queryByText('Noch keine Wartung erfasst.')).toBeNull();
    expect(screen.queryByText('Deine erste Wartung.')).toBeNull();
    // Mit Bestand stehen Reiter und Suche da.
    expect(handlung({ name: /^Steht an/ })).toHaveAttribute('aria-pressed', 'true');
  });
});

/*
  A9 (Durchsicht 15.11.2026): die Startseite schlägt „erledigt am …?“ vor —
  der Sprung öffnet den Dialog mit diesem Tag; eingetragen wird erst mit
  „Eintragen“.
*/
describe('Erledigt aus dem Vorschlag der Startseite (A9)', () => {
  it('öffnet „Erledigt“ mit dem vorgeschlagenen Tag und der eingeplanten Baustelle', async () => {
    bestand = [wartung('w5', 'Familie Koller', '2026-04-10', { offeneBaustelle: 'PR-2026-0042' })];
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/wartungen?erledigt=w5&am=2026-05-20']}>
        <ToastProvider>
          <WartungenView />
        </ToastProvider>
      </MemoryRouter>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Wartung erledigt eintragen' });
    expect(within(dialog).getByLabelText('Gewartet am')).toHaveValue('2026-05-20');
    expect(wartungErledigt).not.toHaveBeenCalled();
    await nutzer.click(handlung({ name: 'Eintragen' }, dialog));
    await waitFor(() => expect(wartungErledigt).toHaveBeenCalledWith('w5', expect.objectContaining({
      erledigtAm: '2026-05-20', projectNumber: 'PR-2026-0042',
    })));
  });
});

/* A11, V2: nach „Wartung erledigt“ der Weg zum Abschließen der Baustelle. */
describe('Abschließen nach „Erledigt“ (A11)', () => {
  it('die Meldung bietet an, die eingeplante Baustelle abzuschließen', async () => {
    bestand = [wartung('w6', 'Familie Koller', '2026-04-10', { offeneBaustelle: 'PR-2026-0042' })];
    const nutzer = userEvent.setup();
    zeichne();
    const zeile = (await screen.findAllByText(/Familie Koller/))[0].closest('li') as HTMLElement;
    await nutzer.click(handlung({ name: 'Erledigt' }, zeile));
    await nutzer.click(handlung({ name: 'Eintragen' }));
    expect(await waitFor(() => handlung({ name: 'PR-2026-0042 abschließen' }))).toBeInTheDocument();
  });
});

/* V3 (Durchsicht 15.11.2026): „Neue Wartung“ aus der Kundenakte — Kunde vorbelegt. */
describe('Neu für diesen Kunden (V3)', () => {
  it('öffnet „Neue Wartung“ mit dem Kunden der Akte', async () => {
    render(
      <MemoryRouter initialEntries={['/wartungen?neu=fuer&kunde=k1']}>
        <ToastProvider>
          <WartungenView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await waitFor(() => handlung({ name: 'Anderen Kunden wählen' }))).toBeInTheDocument();
    expect(screen.getAllByText('Hausverwaltung Nord').length).toBeGreaterThan(0);
  });
});

/* V4 (Durchsicht 15.11.2026): „Jetzt im Einsatzplan einteilen“ führte nicht hin — die Meldung trägt den Sprung. */
describe('Der nächste Schritt nach „Einplanen“ (V4)', () => {
  it('die Meldung bietet „Einsatz planen“ an', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findAllByText(/Bäckerei Stein/);
    await nutzer.click((await screen.findAllByRole('button', { name: 'Einplanen' }))[0]);
    await nutzer.click(await waitFor(() => handlung({ name: 'Baustelle anlegen' })));
    expect(await waitFor(() => handlung({ name: 'Einsatz planen' }))).toBeInTheDocument();
  });
});

/*
  ZWEITER VERSUCH NACH VERLORENER ANTWORT (Prüfung 24.12.2026, Material, Fund 9):
  dieselbe Kennung, bis der Eintrag angekommen oder das Formular verworfen ist.
  GEGENPROBE (gesehen, am Code von vorher): keine Kennung, also zwei Einträge.
*/
describe('Neue Wartung — die Kennung', () => {
  it('bleibt beim zweiten Versuch und ist nach „Abbrechen“ oder Erfolg eine neue', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    const ausfuellen = async (anlage: string) => {
      await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
      await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', await screen.findByRole('dialog', { name: 'Neue Wartung' }));
      await nutzer.type(screen.getByLabelText('Anlage'), anlage);
      await nutzer.type(screen.getByLabelText('Zuletzt gewartet'), '2026-03-15');
      await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    };
    createWartung.mockRejectedValueOnce(new Error('Failed to fetch'));
    await ausfuellen('Therme');
    await waitFor(() => expect(createWartung).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(handlung({ name: 'Wartung anlegen' })).toBeEnabled());
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    await waitFor(() => expect(createWartung).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByLabelText('Anlage')).toBeNull());
    await ausfuellen('Boiler');
    await waitFor(() => expect(createWartung).toHaveBeenCalledTimes(3));
    const [a, b, c] = createWartung.mock.calls.map((x) => (x as unknown[])[2] as string);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  // GEGENPROBE (gesehen): vorher dieselbe Kennung — die Wartung des ersten Kunden wäre überschrieben.
  it('mit einem anderen Kunden ist es eine andere Wartung (K4)', async () => {
    kunden.push({ id: 'k2', companyId: 'perl', name: 'Familie Berger' });
    onTestFinished(() => { kunden.pop(); });
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    createWartung.mockRejectedValueOnce(new Error('Failed to fetch'));
    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    const fenster = await screen.findByRole('dialog', { name: 'Neue Wartung' });
    await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', fenster);
    await nutzer.type(screen.getByLabelText('Anlage'), 'Therme');
    await nutzer.type(screen.getByLabelText('Zuletzt gewartet'), '2026-03-15');
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    await waitFor(() => expect(createWartung).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(handlung({ name: 'Wartung anlegen' })).toBeEnabled());
    await kundeWaehlen(nutzer, 'Familie Berger', 'Kunde', fenster);
    await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    await waitFor(() => expect(createWartung).toHaveBeenCalledTimes(2));
    const [a, b] = createWartung.mock.calls.map((x) => (x as unknown[])[2] as string);
    expect(b).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).not.toBe(a);
  });
});

/* Paket 18 der Durchsicht vom 23.11.2026 (25.12.2026). */
describe('Wartungen: Zeile, Einplanen, Erledigt, Entwurf', () => {
  const zeileVon = async (name: RegExp) => (await screen.findByRole('button', { name })).closest('li') as HTMLElement;
  const breite = (schreibtisch: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({
    matches: schreibtisch && q.includes('min-width'), media: q, addEventListener: () => {}, removeEventListener: () => {},
  }));
  afterEach(() => vi.unstubAllGlobals());
  const ganz = { zuletztAm: '2025-04-10', address: 'Hauptplatz 1', hinweis: 'Schlüssel beim Nachbarn', hersteller: 'Vaillant', preis: 149 };

  it('die Zeile trägt Kunde, Anlage, Ort und Stand — der Rest steht im Fenster (D2-T2)', async () => {
    bestand = [wartung('w1', 'Bäckerei Stein', '2026-04-10', ganz)];
    const nutzer = userEvent.setup();
    zeichne();
    const zeile = await zeileVon(/Bäckerei Stein/);
    expect(zeile.querySelector('.zeile-titel')).toHaveTextContent(/^Bäckerei Stein$/);
    expect(zeile.querySelector('.zeile-meta')).toHaveTextContent(/^Therme Vaillant ecoTEC Hauptplatz 1$/);
    expect(zeile.querySelector('.zeile-zustand')).toHaveTextContent(/^Seit 52 Tagen überfällig$/);
    expect(zeile.querySelector('.zeile-pfeil')).not.toBeNull();
    expect(zeile).not.toHaveTextContent(/alle 12 Monate|Schlüssel|149/);
    await nutzer.click(handlung({ name: /Bäckerei Stein/ }, zeile));
    const fenster = await screen.findByRole('dialog', { name: 'Wartung' });
    for (const x of ['alle 12 Monate', 'Schlüssel beim Nachbarn', 'Vaillant', '€ 149,00 netto', '10.04.2025', '10.04.2026']) {
      expect(within(fenster).getAllByText(x).length, x).toBeGreaterThan(0);
    }
    expect(within(fenster).getByRole('heading', { name: 'Wartung Therme Vaillant ecoTEC' })).toBeInTheDocument();
  });

  it('am Schreibtisch steht der Termin als Spalte, bei einer ruhenden keiner (D2-P1)', async () => {
    breite(true);
    const nutzer = userEvent.setup();
    zeichne();
    expect((await zeileVon(/Bäckerei Stein/)).querySelector('.zeile-wert')).toHaveTextContent('10.04.2026');
    await alleZeigen(nutzer);
    const ruht = await zeileVon(/^Gasthaus Alt/);
    expect(ruht.querySelector('.zeile-wert')).toHaveTextContent(/^$/);
    expect(ruht.querySelector('.zeile-zustand')).toHaveTextContent(/^Ruht$/);
  });

  it('bleibt gleich: „Erledigt“ und der zweite Schritt sind mit einem Tipp erreichbar (D2-A8)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(within(await zeileVon(/Bäckerei Stein/)).getAllByRole('button')[1]);
    expect(await screen.findByRole('dialog', { name: 'Wartung erledigt eintragen' })).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Abbrechen' }));
    await nutzer.click(within(await zeileVon(/Bäckerei Stein/)).getAllByRole('button')[2]);
    expect(await screen.findByLabelText(/Projektnummer/)).toBeInTheDocument();
  });

  it('„Einplanen“ sagt vorher, dass dafür eine Baustelle entsteht (D2-C6)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(handlung({ name: 'Einplanen' }, await zeileVon(/Bäckerei Stein/)));
    const dialog = await screen.findByRole('dialog', { name: 'Wartung einplanen' });
    expect(within(dialog).getByText(/Dafür entsteht eine Baustelle/)).toBeInTheDocument();
    expect(handlung({ name: 'Baustelle anlegen' }, dialog)).toBeInTheDocument();
  });

  it('„Eintragen“ ist petrol, „Löschen“ bleibt rot (D2-A4)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(handlung({ name: 'Erledigt' }, await zeileVon(/Bäckerei Stein/)));
    expect(handlung({ name: 'Eintragen' }).className).not.toMatch(/danger/);
    await nutzer.click(handlung({ name: 'Abbrechen' }));

    await nutzer.click(handlung({ name: /Bäckerei Stein/ }));
    await nutzer.click(handlung({ name: 'Bearbeiten' }, await screen.findByRole('dialog', { name: 'Wartung' })));
    const fenster = await screen.findByRole('dialog', { name: /^Wartung (bearbeiten|ändern)$/ });
    await nutzer.click(within(fenster).getByRole('button', { name: /^Weitere Aktionen/ }));
    await nutzer.click(await screen.findByRole('menuitem', { name: 'Löschen …' }));
    const frage = await screen.findByRole('dialog', { name: 'Wartung löschen?' });
    expect(handlung({ name: 'Löschen' }, frage).className).toMatch(/danger/);
  });

  it('die Baustelle zu „Erledigt“ wird aus denen des Kunden gewählt und lässt sich wieder weglassen (D2-B11)', async () => {
    laufende.mockClear();
    laufende.mockResolvedValue([{ id: 'p9', companyId: 'perl', projectNumber: 'B-2026-0009', customerName: 'Bäckerei Stein', status: 'Aktiv' }]);
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(handlung({ name: 'Erledigt' }, await zeileVon(/Bäckerei Stein/)));
    const dialog = await screen.findByRole('dialog', { name: 'Wartung erledigt eintragen' });
    // Ungefragt sucht der Dialog nichts: er stünde kurz da und wüchse dann.
    expect(laufende).not.toHaveBeenCalled();
    await nutzer.click(handlung({ name: 'Baustelle zuordnen' }, dialog));
    expect(within(dialog).getByLabelText('Baustelle (freiwillig)')).toBeInTheDocument();
    await nutzer.click(await within(dialog).findByRole('button', { name: /B-2026-0009/ }));
    await nutzer.click(handlung({ name: 'Ohne Baustelle eintragen' }, dialog));
    await nutzer.click(handlung({ name: 'Baustelle zuordnen' }, dialog));
    await nutzer.click(await within(dialog).findByRole('button', { name: /B-2026-0009/ }));
    await nutzer.click(handlung({ name: 'Eintragen' }, dialog));
    await waitFor(() => expect(wartungErledigt).toHaveBeenCalledWith('w1', expect.objectContaining({ projectNumber: 'B-2026-0009' })));
  });

  it('eine angefangene Wartung bleibt beim Schließen stehen, und das Fenster sagt es (D2-B3)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    await nutzer.type(screen.getByLabelText('Anlage'), 'Therme im Keller');
    await nutzer.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByLabelText('Anlage')).toBeNull());
    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    expect(screen.getByLabelText('Anlage')).toHaveValue('Therme im Keller');
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(screen.getByLabelText('Anlage')).toHaveValue('');
  });

  it('beim Bearbeiten fragt das Schließen — ohne Änderung nicht (D2-B3)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const bearbeiten = async () => {
      await nutzer.click(handlung({ name: /Bäckerei Stein/ }, await zeileVon(/Bäckerei Stein/)));
      await nutzer.click(handlung({ name: 'Bearbeiten' }, await screen.findByRole('dialog', { name: 'Wartung' })));
      await screen.findByLabelText('Hinweis');
    };
    await bearbeiten();
    await nutzer.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByLabelText('Hinweis')).toBeNull());
    await bearbeiten();
    await nutzer.type(screen.getByLabelText('Hinweis'), 'x');
    await nutzer.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: 'Ungespeicherte Änderungen verwerfen?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Hinweis')).toHaveValue('x');
  });

  it('nach dem Anlegen bietet die Meldung die Wartung an — aus der Akte den Weg zurück (D2-I3)', async () => {
    const nutzer = userEvent.setup();
    const { unmount } = zeichne();
    await geladen();
    const anlegen = async () => {
      await nutzer.type(await screen.findByLabelText('Anlage'), 'Therme');
      fireEvent.change(screen.getByLabelText('Nächster Termin'), { target: { value: '2027-03-01' } });
      bestand = [...bestand, wartung('neu', 'Hausverwaltung Nord', '2027-03-01', { hinweis: 'gerade angelegt' })];
      await nutzer.click(handlung({ name: 'Wartung anlegen' }));
    };
    await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
    await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', await screen.findByRole('dialog', { name: 'Neue Wartung' }));
    await anlegen();
    await nutzer.click(await waitFor(() => handlung({ name: 'Wartung öffnen' })));
    expect(within(await screen.findByRole('dialog', { name: 'Wartung' })).getByText('gerade angelegt')).toBeInTheDocument();
    unmount();

    render(<MemoryRouter initialEntries={['/wartungen?neu=fuer&kunde=k1']}><ToastProvider><WartungenView /></ToastProvider></MemoryRouter>);
    await anlegen();
    expect(await waitFor(() => handlung({ name: 'Zum Kunden' }))).toBeInTheDocument();
  });

  /*
    K1 der Gegenlesung: steht die neue Wartung nicht unter den geladenen,
    geschah auf „Wartung öffnen“ nichts. GEGENPROBE (gesehen): kein Fenster.
  */
  it('„Wartung öffnen“ holt eine, die nicht geladen ist — und sagt es, wenn es sie nicht gibt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await geladen();
    for (const da of [true, false]) {
      await nutzer.click(screen.getAllByRole('button', { name: 'Neue Wartung' })[0]);
      await kundeWaehlen(nutzer, 'Hausverwaltung Nord', 'Kunde', await screen.findByRole('dialog', { name: 'Neue Wartung' }));
      await nutzer.type(await screen.findByLabelText('Anlage'), 'Therme');
      fireEvent.change(screen.getByLabelText('Nächster Termin'), { target: { value: '2027-03-01' } });
      getWartung.mockResolvedValue(da ? wartung('neu', 'Hausverwaltung Nord', '2027-03-01', { hinweis: 'weit hinten' }) : null);
      await nutzer.click(handlung({ name: 'Wartung anlegen' }));
      await waitFor(() => expect(screen.queryByLabelText('Anlage')).toBeNull());
      await nutzer.click(await waitFor(() => handlung({ name: 'Wartung öffnen' })));
      if (da) {
        const fenster = await screen.findByRole('dialog', { name: 'Wartung' });
        expect(await within(fenster).findByText('weit hinten')).toBeInTheDocument();
        await nutzer.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Wartung' })).toBeNull());
      } else expect(await screen.findByText('Diese Wartung gibt es nicht (mehr).')).toBeInTheDocument();
    }
  });

  it('scheitert das Eintragen, steht der Satz der Stelle da und nicht die Meldung der Datenbank', async () => {
    wartungErledigt.mockRejectedValueOnce(new Error('violates check constraint "x"'));
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(handlung({ name: 'Erledigt' }, await zeileVon(/Bäckerei Stein/)));
    await nutzer.click(handlung({ name: 'Eintragen' }));
    expect(await screen.findByText(/Die Wartung konnte nicht eingetragen werden/)).toBeInTheDocument();
    expect(screen.queryByText(/violates check/)).toBeNull();
  });
});
