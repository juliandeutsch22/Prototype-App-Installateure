import { zwischenspeicherLeeren } from '@/lib/zwischenspeicher';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useEffect } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, TimeEntry, Role, WorkSheet } from '@/types';
import TimeView from '@/features/time/TimeView';
import { calcOverallSaldo } from '@/lib/time';

/**
 * Der meistbenutzte Bildschirm der App — und bis jetzt ohne eigenen Test.
 *
 * Was hier geprüft wird, ist nicht die Zeitrechnung: die steht in
 * `time.test.ts` und ist dort gründlich abgedeckt. Geprüft wird die
 * VERDRAHTUNG, also genau die Naht, in der die bisher gemeldeten Fehler
 * lagen — welche Zahl in welcher Kachel landet, welcher Weg zum Saldo
 * genommen wird, und was passiert, wenn ein Ladevorgang scheitert.
 *
 * Der Saldo ist dabei der Punkt, an dem es wehtut: er steht am Ende auf einem
 * Lohnzettel.
 */

const MONTEUR: AppUser = {
  id: 'u1',
  companyId: 'perl',
  uid: 'u1',
  name: 'Max Mustermann',
  email: 'max@perl.at',
  role: 'Mitarbeiter',
  active: true,
  weeklyTargetHours: 40,
  yearlyVacationDays: 25,
  workDays: [1, 2, 3, 4, 5],
  appStartDate: '2026-06-01',
  initialOvertime: 0,
} as AppUser;

const eintrag = (over: Partial<TimeEntry> & { id: string }): TimeEntry & { id: string } =>
  ({
    companyId: 'perl',
    userId: 'u1',
    userName: 'Max Mustermann',
    status: 'Anwesend',
    startTime: '07:00',
    endTime: '15:00',
    breakDuration: 0,
    date: '2026-09-01',
    ...over,
  }) as TimeEntry & { id: string };

let eintraege: (TimeEntry & { id: string })[] = [];
let profilFehlerWerfen = false;
let rolle: Role = 'Mitarbeiter';

const abo = vi.fn();
const listeSeit = vi.fn();
const listeBereich = vi.fn();
/** Die alten Wege zum Saldo (Bilanzen, alle Buchungen seit Eintritt) — seit L1 nie mehr. */
const rohdaten = vi.fn();

/** Der Rueckruf des Live-Abos — damit ein Test einen zweiten Schnappschuss
 *  schicken kann, so wie Firestore es nach der Serverbestaetigung tut. */
/** Hält das Fenster der letzten Monate zurück (das Live-Abo meldet sich nicht). */
let fensterHalten = false;
/** Hält den Saldo aus der Datenbank zurück, bis der Test ihn freigibt (aus diesen Buchungen gerechnet). */
let seitHalten: Promise<(TimeEntry & { id: string })[]> | null = null;
let schnappschussSenden: ((rows: (TimeEntry & { id: string })[]) => void) | null = null;
/** Der Fehlerweg des Live-Abos (Z10). */
let fehlerSenden: ((e: Error) => void) | null = null;

vi.mock('@/lib/db/timeEntries', () => ({
  subscribeOwnEntriesInRange: (
    _company: string,
    _uid: string,
    von: string,
    bis: string,
    cb: (rows: (TimeEntry & { id: string })[]) => void,
    onError?: (e: Error) => void,
  ) => {
    abo(von, bis);
    schnappschussSenden = cb;
    fehlerSenden = onError ?? null;
    if (!fensterHalten) cb(eintraege);
    return () => undefined;
  },
  listOwnEntriesSince: (_company: string, _uid: string, ab: string) => {
    rohdaten('seit', ab);
    return Promise.resolve(eintraege);
  },
  listOwnEntriesInRange: (_company: string, _uid: string, von: string, bis: string) => {
    listeBereich(von, bis);
    return Promise.resolve(eintraege.filter((e) => e.date >= von && e.date <= bis));
  },
  deleteTimeEntry: vi.fn(async () => undefined),
}));

/*
  Das eigene Geburtsdatum (Runde 3, M2) — ab Werk keines: dann ändert sich an
  der Ansicht nichts, wie vor der Prüfung.
*/
let geburtsdatum: string | null = null;
vi.mock('@/lib/db/arbeitszeitGrenzen', () => ({
  getGeburtsdatum: vi.fn(async () => geburtsdatum),
}));

vi.mock('@/lib/db/users', () => ({
  getUserByUid: vi.fn(async () => {
    if (profilFehlerWerfen) throw new Error('kein Netz');
    return { ...MONTEUR, role: rolle };
  }),
}));

vi.mock('@/lib/db/monatsbilanzen', () => ({
  monatVon: (d: string) => d.slice(0, 7),
  bilanzMarker: vi.fn(async () => { rohdaten('marker'); return null; }),
  listBilanzen: vi.fn(async () => { rohdaten('bilanzen'); return []; }),
}));

/*
  DER SALDO AUS DER DATENBANK (Durchsicht 15.11.2026, L1): eine Zeile. Die
  Attrappe rechnet ihn wie die Datenbank aus den Buchungen — dass beide
  gleich rechnen, prüft `tests/supabase/zeitkontoSaldo.test.ts`.
*/
/* Der Monatsabschluss (Z6) — ab Werk führt der Betrieb keinen. */
let abschluesse: Array<{ monat: string; aktion: 'abgeschlossen' | 'geoeffnet'; grund: string | null; vonName: string | null; am: string }> = [];
/** Auszahlungen am eigenen Zeitkonto (Z-3). */
let auszahlungen: Array<{ id: string; tag: string; minuten: number; art: string }> = [];
/** Hält die Auszahlungen zurück (oder lässt sie scheitern). */
let auszahlungenHalten: Promise<void> | null = null;
vi.mock('@/lib/db/zeitkonto', async () => {
  const echt = await vi.importActual<typeof import('@/lib/db/zeitkonto')>('@/lib/db/zeitkonto');
  return {
  abgeschlosseneMonate: echt.abgeschlosseneMonate,
  listMonatsabschluesse: async () => abschluesse,
  listZeitkontoBuchungen: async () => { await auszahlungenHalten; return auszahlungen; },
  zeitkontoSaldo: (uid: string) => {
    if (auszahlungen.length) return Promise.resolve({ saldoH: 3, hasConfig: true, daysWithoutEntry: 0 });
    listeSeit(uid);
    return (seitHalten ?? Promise.resolve(eintraege)).then((rows) => calcOverallSaldo({ ...MONTEUR, role: rolle }, rows, true, []));
  },
  };
});

/*
  Das Formular hat seine eigenen Belange (und seine eigenen Tests). Hier geht
  es um die Ansicht drumherum — mit einer Ausnahme: was als VORBELEGUNG
  ankommt, ist genau die Naht, um die es beim Nachtragen geht. Der
  Doppelgänger schreibt sie deshalb sichtbar hin.
*/
/*
  Wie oft das Formular NEU AUFGESETZT wurde. Seine Felder werden mit
  `useState` initialisiert, und ein React-Zustand ändert sich nicht, weil eine
  Eigenschaft sich ändert — ohne neuen Schlüssel bliebe das Formular auf dem
  alten Stand stehen, und der Klick auf „Zeit nachtragen" täte sichtbar
  nichts. Genau das prüft der Zähler.
*/
let formularAufbauten = 0;
vi.mock('@/features/time/TimeForm', () => ({
  default: function Zeitformular({
    vorbelegung,
    entry,
    loeschen,
  }: {
    vorbelegung?: Record<string, unknown> | null;
    entry?: { id: string };
    /** Das Löschen über dem Fuß (U7) — zeichnet die Attrappe mit. */
    loeschen?: import('react').ReactNode;
  }) {
    useEffect(() => {
      formularAufbauten += 1;
    }, []);
    return (
      <div data-testid="zeitformular">
        {/* Welcher Eintrag bearbeitet wird — für die antippbare Zeile (Linie „Lot“). */}
        {entry ? `bearbeitet: ${entry.id}` : vorbelegung ? `vorbelegt: ${JSON.stringify(vorbelegung)}` : 'leer'}
        {loeschen}
      </div>
    );
  },
}));

/*
  Die Krankmeldung zu einem Krank-Tag öffnet sich im Seitenfenster und lädt
  sich dort selbst.
*/
vi.mock('@/lib/db/abwesenheiten', () => ({
  getKrankmeldung: vi.fn(async (_c: string, id: string) => ({
    id, companyId: 'perl', userId: 'u1', userName: 'Max Mustermann', von: '2026-09-01', bis: '2026-09-03',
  })),
  krankmeldungSpeichern: vi.fn(),
  krankmeldungLoeschen: vi.fn(),
  listKrankmeldungenAb: vi.fn(async () => []),
}));

/**
 * „Bearbeiten“ ist seit der Linie „Lot“ die Zeile selbst (Regel 3): ihr
 * Titel ist der Knopf, für die Vorlesehilfe „… bearbeiten“. Geprüft wird
 * deshalb ein Knopf, dessen Name auf „bearbeiten“ endet — was die Tests
 * schützen (gesperrte Einträge lassen sich nicht öffnen, offene schon),
 * bleibt dasselbe.
 */
const BEARBEITEN = /bearbeiten$/;
/** Die Zeile zu einem Datum — jedes Mal neu gesucht, weil sie sich beim Nachladen neu aufbaut. */
const zeileVom = (datum: string) => screen.getByText(datum).closest('li') as HTMLElement;

/*
  Die eigenen Handwerksscheine der letzten zwei Wochen. Daraus entsteht der
  Hinweis „unterschriebener Schein ohne Zeiteintrag" — abgeleitet, nicht
  gespeichert.
*/
let eigeneScheine: (WorkSheet & { id: string })[] = [];
const listOwnWorkSheetsSince = vi.fn(async () => eigeneScheine);
vi.mock('@/lib/db/workSheets', () => ({
  listOwnWorkSheetsSince: () => listOwnWorkSheetsSince(),
}));

/**
 * EIN STABILES Objekt, nicht bei jedem Rendern ein neues.
 *
 * `useEffect([user])` haengt an der Identitaet. Gibt die Attrappe jedes Mal
 * ein frisches Objekt zurueck, laeuft der Effekt nach jedem Rendern erneut,
 * setzt Zustand, rendert wieder — und der Test haengt, ohne dass an der
 * Ansicht etwas falsch waere.
 */
const authWert = {
  user: { uid: 'u1', companyId: 'perl', name: 'Max Mustermann', role: 'Mitarbeiter' as Role },
  company: { id: 'perl', name: 'Perl Installationen' },
};

vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

/* Die freien Zeitfelder (M06b) — ohne Felder wie bisher; der eigene Block unten setzt sie. */
const zeitfelder: { fassung: unknown; definitionen: unknown[]; werte: unknown[] } = { fassung: null, definitionen: [], werte: [] };
vi.mock('@/lib/db/zeitfelder', () => ({
  feldsatzLaden: vi.fn(async () => ({ fassung: zeitfelder.fassung, definitionen: zeitfelder.definitionen })),
  gemerkterFeldsatz: vi.fn(() => null),
  listFeldwerte: vi.fn(async () => zeitfelder.werte),
  listZeitfeldFassungen: vi.fn(async () => (zeitfelder.fassung ? [zeitfelder.fassung] : [])),
}));

function zeige() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <TimeView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  // Der Feldsatz liegt im Zwischenspeicher der App (M06b) — je Fall frisch.
  zwischenspeicherLeeren();
  zeitfelder.fassung = null;
  zeitfelder.definitionen = [];
  zeitfelder.werte = [];
  eigeneScheine = [];
  formularAufbauten = 0;
  listOwnWorkSheetsSince.mockClear();
  // Fest auf Dienstag, den 1. September 2026 — sonst verschiebt „diese Woche"
  // den Test mit der Zeit. NUR `Date` faelschen: ein vollstaendig
  // eingefrorener Zeitgeber laesst `waitFor` und userEvent haengen (siehe die
  // Falle in docs/UEBERGABE.md §4).
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 1, 9, 0, 0));
  eintraege = [];
  geburtsdatum = null;
  profilFehlerWerfen = false;
  rolle = 'Mitarbeiter';
  authWert.user.role = 'Mitarbeiter';
  abschluesse = [];
  authWert.company = { id: 'perl', name: 'Perl Installationen' };
  schnappschussSenden = null;
  fehlerSenden = null;
  seitHalten = null;
  fensterHalten = false;
  abo.mockClear();
  listeSeit.mockClear();
  listeBereich.mockClear();
  rohdaten.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Zeiterfassung — verrechnete Einträge', () => {
  it('sperrt einen verrechneten Eintrag gegen Bearbeiten und Löschen', async () => {
    /**
     * DER GEFÄHRLICHSTE FALL DIESER ANSICHT. Ein verrechneter Eintrag ist die
     * Grundlage einer verschickten Rechnung. Ließe er sich nachträglich
     * ändern, stünde auf der Rechnung des Kunden etwas anderes als im System
     * — und niemand könnte den Unterschied erklären.
     */
    eintraege = [
      eintrag({ id: 'verrechnet', date: '2026-09-01', isBilled: true }),
      eintrag({ id: 'offen', date: '2026-08-31' }),
    ];
    zeige();

    const gesperrt = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(within(gesperrt).getByText('Verrechnet')).toBeInTheDocument();
    expect(within(gesperrt).queryByRole('button', { name: BEARBEITEN })).toBeNull();
    expect(within(gesperrt).queryByRole('button', { name: / löschen$/ })).toBeNull();

    // Der offene daneben bleibt bearbeitbar — sonst prüfte der Test nur, dass
    // es überhaupt keine Knöpfe gibt.
    const offen = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(within(offen).getByRole('button', { name: BEARBEITEN })).toBeInTheDocument();
  });

  it('trägt „verrechnet“ mit dem Zeichen „erledigt“ (Planlinie B3)', async () => {
    eintraege = [
      eintrag({ id: 'verrechnet', date: '2026-09-01', isBilled: true }),
      eintrag({ id: 'offen', date: '2026-08-31' }),
    ];
    zeige();
    const gesperrt = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(within(gesperrt).getByText('Verrechnet')).toHaveClass('stand', 'stand-erledigt');
    // Gegenprobe in derselben Liste: der offene Eintrag trägt kein Zeichen.
    const offen = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(offen.querySelector('.stand-erledigt')).toBeNull();
  });
});

describe('Zeiterfassung — Abwesenheit schraffiert (Planlinie B11)', () => {
  it('ein Urlaubstag trägt das schraffierte Feld vor dem Wort, ein Arbeitstag nicht', async () => {
    eintraege = [
      eintrag({ id: 'u', date: '2026-09-01', status: 'Urlaub', startTime: undefined, endTime: undefined }),
      eintrag({ id: 'a', date: '2026-08-31' }),
    ];
    zeige();
    const urlaub = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(urlaub.querySelector('.zeit-schraffur.schraffur')).not.toBeNull();
    expect(urlaub).toHaveTextContent('Urlaub');
    const arbeit = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(arbeit.querySelector('.zeit-schraffur')).toBeNull();
  });
});

describe('Zeiterfassung — Wegzeit, die zur Arbeitszeit zählt (Z-14)', () => {
  it('steht an der Zeile und in ihrer Zahl; ohne das Merkmal bleibt beides, wie es war', async () => {
    eintraege = [
      eintrag({ id: 'mit', date: '2026-09-01', travelTime: 45, wegzeitZaehlt: true }),
      eintrag({ id: 'ohne', date: '2026-08-31', travelTime: 45 }),
    ];
    zeige();
    const mit = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(mit).toHaveTextContent('mit 00:45 Wegzeit');
    expect(mit).toHaveTextContent('08:45');
    const ohne = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(ohne).not.toHaveTextContent('Wegzeit');
    expect(ohne).toHaveTextContent('08:00');
  });
});

/*
  LADEN OHNE FALSCHEN SALDO (Analyse 10.10.2026): solange die Buchungen seit
  Eintritt luden, rechnete der Saldo jeden Werktag als fehlend — ein Monteur
  sah kurz −9.663 Std. und „1.258 Tage ohne Buchung“.
*/
describe('Zeiterfassung — der Saldo erst mit seinen Buchungen', () => {
  const kachel = () => screen.getAllByText('Saldo').find((e) => e.classList.contains('lage-name'))!.parentElement!;

  it('steht als Platzhalter da, bis der Saldo aus der Datenbank da ist', async () => {
    let freigeben: (r: (TimeEntry & { id: string })[]) => void = () => undefined;
    seitHalten = new Promise((ok) => { freigeben = ok; });
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await waitFor(() => expect(listeSeit).toHaveBeenCalled());
    // Wert und Zusatz stehen beide als Platzhalter da.
    expect(within(kachel()).getAllByRole('status').length).toBeGreaterThan(0);
    // Auch der Mustertext des Platzhalters ist kein Text der Seite.
    expect(kachel()).not.toHaveTextContent(/ohne Buchung/);
    // Am Telefon bricht der längste Zusatz auf zwei Zeilen; der Platzhalter hat seine Form (Messung 11.10.2026).
    expect(kachel().querySelector('.lage-zusatz .skeleton-text')?.getAttribute('data-muster')).toBe('000 Tage ohne Buchung — unvollständig');

    await act(async () => freigeben(eintraege));
    await waitFor(() => expect(within(kachel()).queryAllByRole('status')).toHaveLength(0));
    expect(kachel()).toHaveTextContent(/[+-]?\d+:\d{2}/);
  });

  it('steht im Seitenkopf (E24) — der Vorbehalt „ohne Buchung“ bleibt sichtbar', async () => {
    /*
      Ein Zusatz, der sich ändert, bleibt am Wert: fehlen Buchungen, sagt er
      es (und sonst „seit Eintritt“, was diesen Saldo vom Monatssaldo der
      Mitarbeiterübersicht unterscheidet, R3). Was „Über-/Unterstunden“
      heißt, steht in der Hilfe.
    */
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await waitFor(() => expect(within(kachel()).queryAllByRole('status')).toHaveLength(0));
    // Seit der Planlinie steht der Stand als Schriftfeld im Plankopf, unter der Titelzeile.
    expect(kachel().closest('.plankopf')).not.toBeNull();
    expect(kachel()).toHaveTextContent(/Tage ohne Buchung — unvollständig/);
    expect(kachel()).not.toHaveTextContent('Über-/Unterstunden');
  });

  /*
    DER ZWEITE BESUCH (Stufe 3, `lib/zwischenspeicher.ts`): Saldo und
    Stammdatenblatt stehen sofort da, die Buchungen seit Eintritt werden im
    Hintergrund frisch geholt.
  */
  it('beim zweiten Besuch steht der Saldo sofort da — frisch geholt wird im Hintergrund', async () => {
    eintraege = [eintrag({ id: 'e1' })];
    const erster = zeige();
    await waitFor(() => expect(within(kachel()).queryAllByRole('status')).toHaveLength(0));
    expect(kachel()).toHaveTextContent(/[+-]?\d+:\d{2}/);
    erster.unmount();

    const vorher = listeSeit.mock.calls.length;
    seitHalten = new Promise(() => undefined);
    zeige();
    expect(within(kachel()).queryAllByRole('status')).toHaveLength(0);
    expect(kachel()).toHaveTextContent(/[+-]?\d+:\d{2}/);
    await waitFor(() => expect(listeSeit.mock.calls.length).toBeGreaterThan(vorher));
  });

  // Gleichbleiben: nach einer Buchung stand bisher der alte Saldo, bis der neue gerechnet war — kein Platzhalter.
  it('nach einer neuen Buchung bleibt der Saldo stehen, bis der neue gerechnet ist', async () => {
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await waitFor(() => expect(within(kachel()).queryAllByRole('status')).toHaveLength(0));

    seitHalten = new Promise(() => undefined);
    const vorher = listeSeit.mock.calls.length;
    await act(async () => schnappschussSenden?.([eintrag({ id: 'e1' }), eintrag({ id: 'e2', date: '2026-09-02' })]));
    await waitFor(() => expect(listeSeit.mock.calls.length).toBeGreaterThan(vorher));
    expect(within(kachel()).queryAllByRole('status')).toHaveLength(0);
    expect(kachel()).toHaveTextContent(/[+-]?\d+:\d{2}/);
  });

  // Vorher holte „Erneut versuchen“ nur das Stammdatenblatt; der Saldo blieb aus.
  it('kam die Grundlage des Saldos nicht, holt „Erneut versuchen“ auch sie', async () => {
    eintraege = [eintrag({ id: 'e1' })];
    seitHalten = Promise.reject(new Error('kein Netz'));
    seitHalten.catch(() => undefined);
    const nutzer = userEvent.setup();
    zeige();
    expect(await screen.findByText(/Dein Stammdatenblatt konnte nicht geladen werden/)).toBeInTheDocument();

    seitHalten = null;
    const vorher = listeSeit.mock.calls.length;
    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(listeSeit.mock.calls.length).toBeGreaterThan(vorher));
    await waitFor(() => expect(screen.queryByText(/Dein Stammdatenblatt konnte nicht geladen werden/)).not.toBeInTheDocument());
    expect(kachel()).toHaveTextContent(/[+-]?\d+:\d{2}/);
  });

  it('wartet auch auf das Fenster der letzten Monate — daraus rechnen laufender Monat und fehlende Tage', async () => {
    fensterHalten = true;
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await waitFor(() => expect(schnappschussSenden).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(within(kachel()).getAllByRole('status').length).toBeGreaterThan(0);
    // Die Grundlage des Saldos erst mit dem Fenster — aus der leeren Liste rechnete er umsonst (Stufe 3).
    expect(listeSeit).not.toHaveBeenCalled();
    await act(async () => schnappschussSenden?.(eintraege));
    await waitFor(() => expect(listeSeit).toHaveBeenCalled());
    await waitFor(() => expect(within(kachel()).queryAllByRole('status')).toHaveLength(0));
  });

  it('Gegenprobe: ohne Startdatum steht gleich „Zeitkonto noch nicht eingerichtet“, kein Platzhalter', async () => {
    rolle = 'Mitarbeiter';
    const { getUserByUid } = await import('@/lib/db/users');
    vi.mocked(getUserByUid).mockResolvedValueOnce({ ...MONTEUR, appStartDate: undefined } as never);
    zeige();
    expect(await screen.findByText('Zeitkonto noch nicht eingerichtet')).toBeInTheDocument();
    expect(within(kachel()).queryAllByRole('status')).toHaveLength(0);
  });
});

describe('Zeiterfassung — welcher Weg zum Saldo', () => {
  // Z-3. GEGENPROBE: ohne den Zusatz steht nur „seit Eintritt“ da.
  it('nennt die letzte Auszahlung — sonst sähe es aus, als fehlten Stunden', async () => {
    auszahlungen = [
      { id: 'b', tag: '2026-05-31', minuten: 60, art: 'berichtigt' },
      { id: 'a', tag: '2026-04-30', minuten: -2400, art: 'ausbezahlt' },
    ];
    try {
      zeige();
      expect(await screen.findByText('seit Eintritt · ausbezahlt 40:00 am 30.04.2026')).toBeInTheDocument();
    } finally {
      auszahlungen = [];
    }
  });

  /*
    Zahl und Zusatz zugleich: ein Zusatz, der nachkommt, bricht am Handy um und
    schiebt die Liste. GEGENPROBE: ohne das Warten steht „seit Eintritt“ schon da.
  */
  it('zeigt den Saldo erst mit der Auszahlung — nicht erst „seit Eintritt“ und dann einen längeren Satz', async () => {
    let frei!: () => void;
    auszahlungenHalten = new Promise((r) => { frei = r; });
    auszahlungen = [{ id: 'a', tag: '2026-04-30', minuten: -2400, art: 'ausbezahlt' }];
    try {
      zeige();
      await screen.findByText('Saldo');
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      expect(screen.queryByText('seit Eintritt')).toBeNull();
      await act(async () => { frei(); });
      expect(await screen.findByText('seit Eintritt · ausbezahlt 40:00 am 30.04.2026')).toBeInTheDocument();
    } finally {
      auszahlungenHalten = null;
      auszahlungen = [];
    }
  });

  it('kommen die Auszahlungen nicht, steht der Saldo allein da', async () => {
    auszahlungenHalten = Promise.reject(new Error('kein Netz'));
    auszahlungenHalten.catch(() => undefined);
    auszahlungen = [{ id: 'a', tag: '2026-04-30', minuten: -2400, art: 'ausbezahlt' }];
    try {
      zeige();
      expect(await screen.findByText('seit Eintritt')).toBeInTheDocument();
    } finally {
      auszahlungenHalten = null;
      auszahlungen = [];
    }
  });

  it('holt eine Zeile aus der Datenbank — keine Bilanzen, keine Buchungen seit Eintritt (L1)', async () => {
    eintraege = [eintrag({ id: 'e1' })];
    zeige();

    await waitFor(() => expect(listeSeit).toHaveBeenCalledWith('u1'));
    expect(rohdaten).not.toHaveBeenCalled();
  });

  it('auch mit eigenem Tagessoll je Wochentag — vorher alle Buchungen seit dem Eintritt', async () => {
    const { getUserByUid } = await import('@/lib/db/users');
    vi.mocked(getUserByUid).mockResolvedValue({ ...MONTEUR, tagessoll: { 1: 8.5, 2: 8.5, 3: 8.5, 4: 8.5, 5: 4.5 } } as never);
    eintraege = [eintrag({ id: 'e1' })];
    zeige();

    await waitFor(() => expect(listeSeit).toHaveBeenCalledWith('u1'));
    expect(rohdaten).not.toHaveBeenCalled();
    vi.mocked(getUserByUid).mockImplementation(async () => {
      if (profilFehlerWerfen) throw new Error('kein Netz');
      return { ...MONTEUR, role: rolle } as never;
    });
  });

  it('zeigt der Geschäftsführung gar keine Saldo-Kachel', async () => {
    // Sie führt kein Zeitkonto; dort stand dauerhaft „— Kein Startdatum
    // konfiguriert", was wie ein Einrichtungsfehler aussieht.
    rolle = 'Geschäftsführung';
    authWert.user.role = 'Geschäftsführung';
    eintraege = [eintrag({ id: 'e1' })];
    zeige();

    await screen.findByText('Diese Woche');
    expect(screen.queryByText('Saldo')).toBeNull();
  });
});

describe('Zeiterfassung — wenn etwas nicht lädt', () => {
  it('sagt es, wenn das Stammdatenblatt nicht kommt', async () => {
    /**
     * Vorher stand hier `catch(() => undefined)`: der Saldo rechnete nicht,
     * und die Kachel behauptete „Kein Startdatum konfiguriert" — ein
     * Einrichtungsfehler, den niemand beheben kann, angezeigt für ein
     * Netzproblem.
     */
    profilFehlerWerfen = true;
    eintraege = [eintrag({ id: 'e1' })];
    zeige();

    const hinweis = await screen.findByRole('alert');
    expect(hinweis).toHaveTextContent('Dein Stammdatenblatt konnte nicht geladen werden.');
    // Ob das Zeitkonto eingerichtet ist, weiß die Seite dann nicht — sie behauptet es auch nicht (D1-T4, N-D1-1).
    expect(await screen.findByText('Saldo')).toBeInTheDocument();
    expect(screen.queryByText(/nicht eingerichtet|konfiguriert/)).toBeNull();
  });
});

describe('Zeiterfassung — die Kachel „Diese Woche“', () => {
  it('steht ohne die Kachel „Einträge“ da (Analyse 03.10.2026, Paket 1)', async () => {
    // Die Zahl der Buchungen sagte nichts und schob das Formular nach unten.
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await screen.findByText('Diese Woche');
    expect(screen.queryByText('Einträge')).toBeNull();
    // Gegenprobe: die Liste der eigenen Einträge bleibt.
    expect(screen.getByText('Meine Einträge')).toBeInTheDocument();
  });

  it('summiert die TATSÄCHLICHE Kalenderwoche, nicht die letzte mit Buchungen', async () => {
    /**
     * Ein gemeldeter Fehler von früher: genommen wurde die neueste Woche MIT
     * Einträgen. Nach einer buchungsfreien Woche zeigte die Kachel deshalb
     * fremde Zahlen unter dem Label „Diese Woche".
     */
    eintraege = [
      eintrag({ id: 'diese', date: '2026-09-01', startTime: '07:00', endTime: '15:00' }),
      // Zwei Wochen vorher, acht Stunden — dürfen NICHT mitzählen.
      eintrag({ id: 'alte', date: '2026-08-18', startTime: '07:00', endTime: '15:00' }),
    ];
    zeige();

    const kachel = (await screen.findByText('Diese Woche')).closest('div') as HTMLElement;
    expect(within(kachel).getByText('08:00')).toBeInTheDocument();
  });
});

describe('Zeiterfassung — ältere Einträge', () => {
  it('weitet die ABFRAGE aus, statt nur mehr vom Geladenen zu zeigen', async () => {
    /**
     * Der Unterschied ist nicht kosmetisch: vorher lud die Ansicht ohnehin
     * alles und gab nur einen Ausschnitt frei — die Datenmenge blieb
     * dieselbe. Der Knopf muss den Zeitraum der Abfrage verschieben.
     */
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await screen.findByText('Meine Einträge');

    const letzterAufruf = () => abo.mock.calls[abo.mock.calls.length - 1] as [string, string];
    const ersterZeitraum = letzterAufruf()[0];
    await userEvent.click(screen.getByRole('button', { name: 'Ältere Einträge laden' }));

    await waitFor(() => {
      expect(letzterAufruf()[0] < ersterZeitraum).toBe(true);
    });
  });
});

/**
 * Was eine Buchung KOSTET.
 *
 * Aus dem Betrieb gemeldet: „das Erfassen einer Zeitbuchung hat lange
 * gedauert, das muss schnell gehen." Die Ansicht holte danach zweimal den
 * ganzen Saldo — einmal auf den lokalen Schnappschuss, einmal auf die
 * Bestätigung des Servers — und dabei jedes Mal auch den laufenden Monat, der
 * längst geladen war.
 */
describe('Zeiterfassung — was eine Buchung an Abfragen kostet', () => {
  it('rechnet den Saldo NICHT neu, wenn sich inhaltlich nichts geaendert hat', async () => {
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await waitFor(() => expect(listeSeit).toHaveBeenCalled());
    const vorher = listeSeit.mock.calls.length;

    // Zweiter Schnappschuss, derselbe Inhalt, neues Array — genau das schickt
    // Firestore, wenn der Server eine Buchung bestaetigt, die lokal schon galt.
    await act(async () => {
      schnappschussSenden?.([eintrag({ id: 'e1' })]);
    });

    expect(listeSeit.mock.calls.length).toBe(vorher);
  });

  it('rechnet den Saldo SEHR WOHL neu, wenn eine Buchung dazukommt', async () => {
    // Sonst prueft der Test daneben nur, dass ueberhaupt nichts mehr passiert.
    eintraege = [eintrag({ id: 'e1' })];
    zeige();
    await waitFor(() => expect(listeSeit).toHaveBeenCalled());
    const vorher = listeSeit.mock.calls.length;

    await act(async () => {
      schnappschussSenden?.([eintrag({ id: 'e1' }), eintrag({ id: 'e2', date: '2026-08-31' })]);
    });

    await waitFor(() => expect(listeSeit.mock.calls.length).toBeGreaterThan(vorher));
  });

  it('holt den laufenden Monat nicht ein zweites Mal vom Server', async () => {
    /**
     * Er liegt im Fenster des Live-Abos — das reicht drei Monate zurueck.
     * Wird er trotzdem geholt, ist das eine Netzrunde je Buchung, auf die der
     * Monteur wartet.
     */
    eintraege = [eintrag({ id: 'e1' })];
    zeige();

    await waitFor(() => expect(listeSeit).toHaveBeenCalled());
    expect(listeBereich).not.toHaveBeenCalled();
    expect(rohdaten).not.toHaveBeenCalled();
  });
});

/**
 * Offene Nachtragungen — unterschriebene Scheine ohne Zeiteintrag.
 *
 * DIE RECHNUNG RECHNET IHRE STUNDEN AUS DEN ZEITEINTRÄGEN, nicht vom Schein;
 * der Schein liefert nur das Material. Eine nie gebuchte Stunde wird also nie
 * verrechnet — nicht „später korrigiert", sondern nie. Und zugleich fehlt die
 * Arbeitszeitaufzeichnung nach § 26 AZG.
 */
describe('Offene Nachtragungen', () => {
  const schein = (
    id: string,
    datum: string,
    p: Partial<WorkSheet> = {},
  ): WorkSheet & { id: string } =>
    ({
      id,
      companyId: 'perl',
      projectNumber: '2026-042',
      customerName: 'Familie Huber',
      datum,
      status: 'Unterschrieben',
      abrechnung: 'Regie',
      zeiten: [
        { datum, mitarbeiter: 'Max Mustermann', von: '08:00', bis: '11:00', pauseMin: 0, minuten: 180 },
      ],
      material: [],
      erstelltVonUid: 'u1',
      erstelltVonName: 'Max Mustermann',
      ...p,
    }) as WorkSheet & { id: string };

  it('setzt das Formular neu auf, sonst täte der Knopf sichtbar nichts', async () => {
    /*
      Die Felder des Formulars werden mit `useState` INITIALISIERT. Ein
      React-Zustand ändert sich nicht, weil eine Eigenschaft sich ändert —
      ohne neuen Schlüssel bliebe „07:00 bis 16:00" stehen, obwohl auf dem
      Schein „08:00 bis 11:00" steht. Der Monteur tippte auf den Knopf, sähe
      keine Änderung und trüge die Zeit von Hand ein.
    */
    eintraege = [];
    eigeneScheine = [schein('s1', '2026-08-31')];
    const nutzer = userEvent.setup();
    zeige();

    await nutzer.click(await screen.findByRole('button', { name: 'Anzeigen' }));
    await screen.findByRole('button', { name: 'Zeit nachtragen' });
    const vorher = formularAufbauten;
    await nutzer.click(screen.getByRole('button', { name: 'Zeit nachtragen' }));
    await waitFor(() => expect(formularAufbauten).toBeGreaterThan(vorher));
  });

  it('meldet einen Schein, für den keine Zeit gebucht ist', async () => {
    eintraege = [];
    eigeneScheine = [schein('s1', '2026-08-31')];
    const nutzer = userEvent.setup();
    zeige();

    expect(
      await screen.findByText(/wartet noch auf deine Zeitbuchung/),
    ).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Anzeigen' }));
    expect(screen.getByText(/Familie Huber/)).toBeInTheDocument();
    expect(screen.getByText(/beim Kunden/).closest('li')).toHaveTextContent('03:00 Std beim Kunden');
  });

  it('schweigt, sobald die Zeit gebucht ist', async () => {
    eintraege = [
      {
        id: 'e1',
        companyId: 'perl',
        userId: 'u1',
        date: '2026-08-31',
        status: 'Anwesend',
        projectNumber: '2026-042',
        startTime: '07:00',
        endTime: '16:00',
        breakDuration: 30,
      } as TimeEntry & { id: string },
    ];
    eigeneScheine = [schein('s1', '2026-08-31')];
    zeige();

    await screen.findByTestId('zeitformular');
    expect(screen.queryByText(/wartet noch auf deine Zeitbuchung/)).not.toBeInTheDocument();
  });

  /*
    DIE MINUTEN WERDEN NICHT VERGLICHEN. Der Arbeitstag ist regelmässig länger
    als die Zeit beim Kunden — Anfahrt, andere Baustellen, Rüstzeit. Ein
    Wächter, der jede Abweichung meldet, schlüge ständig zu Recht an und würde
    nach einer Woche weggeklickt.
  */
  it('meckert nicht, wenn der Eintrag länger ist als der Schein', async () => {
    eintraege = [
      {
        id: 'e1',
        companyId: 'perl',
        userId: 'u1',
        date: '2026-08-31',
        status: 'Anwesend',
        projectNumber: '2026-042',
        startTime: '07:00',
        endTime: '17:00',
        breakDuration: 30,
      } as TimeEntry & { id: string },
    ];
    eigeneScheine = [schein('s1', '2026-08-31')];
    zeige();

    await screen.findByTestId('zeitformular');
    expect(screen.queryByText(/wartet noch auf deine Zeitbuchung/)).not.toBeInTheDocument();
  });

  /*
    EINE ZEILE, DIE LISTE AUF TIPP (Messung 11.10.2026): mit drei Scheinen
    samt Knöpfen schob der Hinweis, der erst mit den Daten erscheinen kann,
    Saldo und Formular um ein halbes Telefon nach unten.
  */
  it('steht als eine Zeile da — die Scheine erst auf Tipp, und wieder zu', async () => {
    eintraege = [];
    eigeneScheine = [schein('s1', '2026-08-31'), schein('s2', '2026-09-01', { customerName: 'Familie Gruber' })];
    const nutzer = userEvent.setup();
    zeige();

    expect(await screen.findByText(/2 unterschriebene Scheine warten noch auf deine Zeitbuchung/)).toBeInTheDocument();
    const knopf = screen.getByRole('button', { name: 'Alle anzeigen' });
    expect(knopf).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Familie Gruber/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zeit nachtragen' })).not.toBeInTheDocument();

    await nutzer.click(knopf);
    expect(screen.getByRole('button', { name: 'Ausblenden' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Familie Gruber/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Zeit nachtragen' })).toHaveLength(2);

    await nutzer.click(screen.getByRole('button', { name: 'Ausblenden' }));
    expect(screen.queryByText(/Familie Gruber/)).not.toBeInTheDocument();
  });

  it('übernimmt Datum, Baustelle und Zeitspanne ins Formular', async () => {
    // Abtippen ist genau die Reibung, an der das Nachtragen scheitert.
    eintraege = [];
    eigeneScheine = [schein('s1', '2026-08-31')];
    const nutzer = userEvent.setup();
    zeige();

    await nutzer.click(await screen.findByRole('button', { name: 'Anzeigen' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Zeit nachtragen' }));
    const formular = await screen.findByTestId('zeitformular');
    expect(formular.textContent).toContain('"date":"2026-08-31"');
    expect(formular.textContent).toContain('"projectNumber":"2026-042"');
    expect(formular.textContent).toContain('"startTime":"08:00"');
    expect(formular.textContent).toContain('"endTime":"11:00"');
  });

  it('sagt im „i“, was noch zu ergänzen ist', async () => {
    /*
      Anfahrt und Fahrzeug (Kennzeichen) kennt der Schein nicht — und genau
      deshalb wird der Eintrag NICHT automatisch erzeugt. Stünde das nirgends,
      wäre der Hinweis eine Aufforderung ohne Anleitung.
    */
    eintraege = [];
    eigeneScheine = [schein('s1', '2026-08-31')];
    const nutzer = userEvent.setup();
    zeige();

    await nutzer.click(
      await screen.findByRole('button', { name: /offene Nachtragungen/i }),
    );
    /*
      Der ganze Hinweiskasten, nicht ein einzelner Treffer: „Fahrzeug
      (Kennzeichen)" steht bewusst zweimal darin — einmal in der Begründung,
      warum NICHT automatisch gebucht wird, und einmal in der Aufzählung
      dessen, was zu ergänzen ist.
    */
    const kasten = (await screen.findByRole('alert')).textContent ?? '';
    expect(kasten).toMatch(/Fahrzeug \(Kennzeichen\)/);
    expect(kasten).toMatch(/Anfahrt/);
    expect(kasten).toMatch(/§ 26 AZG/);
  });

  it('führt einen reinen Materialschein nicht als Nachtrag', async () => {
    // Dafür war niemand stundenlang dort — es gibt nichts nachzutragen.
    eintraege = [];
    eigeneScheine = [schein('s1', '2026-08-31', { zeiten: [] })];
    zeige();

    await screen.findByTestId('zeitformular');
    expect(screen.queryByText(/wartet noch auf deine Zeitbuchung/)).not.toBeInTheDocument();
  });

  it('bleibt still, wenn die Scheine nicht geladen werden können', async () => {
    // Der Hinweis ist eine Zusatzangabe. Gebucht werden muss auch dann.
    listOwnWorkSheetsSince.mockRejectedValueOnce(new Error('offline'));
    eintraege = [];
    eigeneScheine = [schein('s1', '2026-08-31')];
    zeige();

    await screen.findByTestId('zeitformular');
    expect(screen.queryByText(/wartet noch auf deine Zeitbuchung/)).not.toBeInTheDocument();
  });
});

/**
 * Zuschlagsstunden im eigenen Zeitkonto.
 *
 * Nacht und Notdienst gehen seit dem 08.09.2026 in die Lohnausleitung ein —
 * der Zuschlag ist ein Anspruch nach Kollektivvertrag. Sichtbar war er damit
 * aber nur, wenn das Büro eine CSV zog: der Mann selbst konnte nicht prüfen,
 * ob überhaupt gezählt wird, was er gearbeitet hat.
 */
describe('Zuschlagsstunden', () => {
  it('zeigt sie als eigene Kachel, aufgeschlüsselt im Beipacktext', async () => {
    eintraege = [
      eintrag({ id: 'n1', isNightWork: true, startTime: '22:00', endTime: '06:00' }),
      eintrag({ id: 'n2', date: '2026-09-02', isEmergency: true }),
    ];
    zeige();

    expect(await screen.findByText('Zuschlag, 3 Monate')).toBeInTheDocument();
    expect((await screen.findByText('Zuschlag, 3 Monate')).parentElement).toHaveTextContent('Nacht 08:00 · Notdienst 08:00');
  });

  it('nennt nur Arten mit Stunden — keine „Nacht 00:00“ (D1-T5, D4-A13)', async () => {
    eintraege = [eintrag({ id: 'n2', date: '2026-09-02', isEmergency: true })];
    zeige();
    const kachel = (await screen.findByText('Zuschlag, 3 Monate')).parentElement;
    expect(kachel).toHaveTextContent('Notdienst 08:00');
    expect(kachel).not.toHaveTextContent(/Nacht|beides|24\./);
  });

  /*
    DER WERT IST DIE VEREINIGUNG, NICHT DIE SUMME. Der Rohrbruch um zwei Uhr
    früh trägt beide Kennzeichen; addiert stünde er doppelt da, und niemand
    sähe der Kachel an, warum sie mehr zeigt, als der Mann gearbeitet hat.
  */
  it('zählt die Stunde mit beiden Kennzeichen nur einmal', async () => {
    // Ganz in der Nachtzeit — seit M35 zählt nur die (Testbericht 30.09.2026).
    eintraege = [eintrag({ id: 'n1', isNightWork: true, isEmergency: true, startTime: '22:00', endTime: '06:00' })];
    zeige();

    const kachel = (await screen.findByText('Zuschlag, 3 Monate')).parentElement;
    // 8 h, nicht 16 h — die Stunde trägt beide Kennzeichen, ist aber eine.
    expect(kachel).toHaveTextContent('08:00');
    expect(kachel).not.toHaveTextContent('16:00');
    expect(kachel).toHaveTextContent('davon beides 08:00');
  });

  /*
    Eine Kachel, die bei den allermeisten dauerhaft „0:00" zeigt, nimmt auf
    dem Telefon die Breite weg, die Saldo und Wochensumme brauchen — und sagt
    nichts.
  */
  it('bleibt weg, wenn keine anfielen', async () => {
    eintraege = [eintrag({ id: 'e1' })];
    zeige();

    await screen.findByText('Diese Woche');
    expect(screen.queryByText(/^Zuschlag/)).not.toBeInTheDocument();
  });

  it('zählt Urlaub und Krankenstand nicht mit', async () => {
    // Ein Abwesenheitstag trägt kein Kennzeichen — stünde er drin, wäre die
    // Zuschlagszeit höher als die Arbeitszeit.
    eintraege = [eintrag({ id: 'k1', status: 'Krank', isNightWork: true })];
    zeige();

    await screen.findByText('Diese Woche');
    expect(screen.queryByText(/^Zuschlag/)).not.toBeInTheDocument();
  });
});

/**
 * Was kommt, steht in der Liste — und ein Tag aus einem Antrag führt zum Antrag.
 *
 * Gefunden im Prüflauf vom 24.09.2026: die Liste lud nur bis heute. Eine
 * Krankmeldung bis Freitag oder ein Urlaub im nächsten Monat standen im
 * Zeitkonto, aber nirgends zu sehen — und der Hinweis in der Maske, in der
 * Liste auf „Krankmeldung" zu tippen, lief ins Leere.
 */
describe('Zeiterfassung — Abwesenheiten, die noch kommen', () => {
  function zeigeMitRouter() {
    return render(
      <MemoryRouter>
        <ToastProvider>
          <TimeView />
        </ToastProvider>
      </MemoryRouter>,
    );
  }

  it('lädt ein Jahr voraus', async () => {
    zeigeMitRouter();
    await screen.findByText('Meine Einträge');
    const [, bis] = abo.mock.calls[abo.mock.calls.length - 1] as [string, string];
    const inElfMonaten = new Date();
    inElfMonaten.setMonth(inElfMonaten.getMonth() + 11);
    expect(bis > inElfMonaten.toISOString().slice(0, 10)).toBe(true);
  });

  it('bietet bei einem Tag aus einem genehmigten Antrag den Antrag an — nicht Bearbeiten und Löschen', async () => {
    eintraege = [eintrag({ id: 'u1', status: 'Urlaub', startTime: undefined, endTime: undefined, vacationId: 'v1' })];
    zeigeMitRouter();
    expect(await screen.findByRole('button', { name: 'Urlaubsantrag' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: BEARBEITEN })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: / löschen$/ })).not.toBeInTheDocument();
  });
});

describe('Zeiterfassung — vom Büro gebuchter Zeitausgleich (Prüflauf 25.09.2026, P1-26)', () => {
  /*
    Einen gebuchten Zeitausgleich ändert nur das Büro; die Datenbank lehnt
    Bearbeiten und Löschen durch den Monteur ab. Vorher standen die Knöpfe
    trotzdem da und brachten nur eine Fehlermeldung.
  */
  it('zeigt dem Monteur keine Knöpfe, die die Datenbank ablehnt', async () => {
    eintraege = [
      eintrag({
        id: 'za',
        date: '2026-09-01',
        status: 'Zeitausgleich',
        startTime: '',
        endTime: '',
      }),
      eintrag({ id: 'offen', date: '2026-08-31' }),
    ];
    zeige();

    const za = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(within(za).getByText('vom Büro gebucht')).toBeInTheDocument();
    expect(within(za).queryByRole('button', { name: BEARBEITEN })).toBeNull();
    expect(within(za).queryByRole('button', { name: / löschen$/ })).toBeNull();

    const offen = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(within(offen).getByRole('button', { name: BEARBEITEN })).toBeInTheDocument();
  });

  it('lässt sie der Buchhaltung', async () => {
    rolle = 'Buchhaltung';
    authWert.user.role = 'Buchhaltung';
    eintraege = [
      eintrag({ id: 'za', date: '2026-09-01', status: 'Zeitausgleich', startTime: '', endTime: '' }),
    ];
    zeige();

    const za = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(within(za).getByRole('button', { name: BEARBEITEN })).toBeInTheDocument();
    expect(within(za).getByRole('button', { name: / löschen$/ })).toBeInTheDocument();
  });
});

/*
  DIE GANZE ZEILE ÖFFNET DEN EINTRAG (Linie „Lot“, Regel 3). Vorher trug jede
  Zeile „Bearbeiten“ und „Löschen“ nebeneinander — am Handy zwei kleine
  Textknöpfe unter den Stunden. Jetzt ist die Zeile das Ziel; Löschen bleibt
  ein eigener Knopf mit Rückfrage.
*/
describe('Zeiterfassung — die Zeile öffnet den Eintrag (Linie „Lot“)', () => {
  it('ein Tipp auf die Zeile setzt das Formular auf den Eintrag und holt es ins Bild', async () => {
    const rollen = vi.fn();
    const vorher = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = rollen;
    try {
      eintraege = [eintrag({ id: 'offen', date: '2026-08-31' })];
      const { container } = zeige();
      await screen.findByText('Mo 31.08.');
      expect(screen.getByTestId('zeitformular')).toHaveTextContent('leer');

      await userEvent.click(within(zeileVom('Mo 31.08.')).getByRole('button', { name: BEARBEITEN }));

      expect(screen.getByTestId('zeitformular')).toHaveTextContent('bearbeitet: offen');
      expect(screen.getByRole('heading', { name: 'Eintrag bearbeiten' })).toBeInTheDocument();
      // Am Handy steht das Formular über der Liste: ohne Sprung täte der Tipp sichtbar nichts.
      expect(rollen).toHaveBeenCalled();
      expect(container.querySelector('#zeit-formular')).toHaveFocus();
    } finally {
      Element.prototype.scrollIntoView = vorher;
    }
  });

  it('Gegenprobe: Löschen bleibt ein eigenes Ziel — mit Rückfrage, ohne das Formular zu öffnen', async () => {
    eintraege = [eintrag({ id: 'offen', date: '2026-08-31' })];
    zeige();
    await screen.findByText('Mo 31.08.');
    await userEvent.click(within(zeileVom('Mo 31.08.')).getByRole('button', { name: / löschen$/ }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Eintrag löschen?');
    expect(screen.getByTestId('zeitformular')).toHaveTextContent('leer');
  });

  it('die Krankmeldung eines Krank-Tags öffnet sich im Seitenfenster, mit ihren Handgriffen', async () => {
    eintraege = [
      eintrag({ id: 'k1', date: '2026-09-01', status: 'Krank', startTime: undefined, endTime: undefined, krankmeldungId: 'm1' }),
    ];
    zeige();
    // Gegenprobe: zu, solange niemand tippt.
    expect(screen.queryByRole('dialog', { name: 'Krankmeldung' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Krankmeldung' }));
    const fenster = await screen.findByRole('dialog', { name: 'Krankmeldung' });
    expect(await within(fenster).findByText('01.09.2026 – 03.09.2026')).toBeInTheDocument();
    expect(within(fenster).getByRole('button', { name: 'Ende ändern' })).toBeInTheDocument();

    await userEvent.click(within(fenster).getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByRole('dialog', { name: 'Krankmeldung' })).toBeNull();
  });
});

describe('Zeiterfassung — „Zu meinen Einträgen“ (Prüflauf 25.09.2026, P4-16)', () => {
  it('rollt nicht nur hin, sondern nimmt den Fokus mit', async () => {
    /*
      Vorher rollte nur das Bild. Tastatur und Vorlesehilfe blieben oben am
      Knopf, und der nächste Tab ging durch die ganze Maske, über die man
      gerade gesprungen war.
    */
    const rollen = vi.fn();
    const vorher = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = rollen;
    try {
      const { container } = zeige();
      await userEvent.click(await screen.findByRole('button', { name: /Zu meinen Einträgen/ }));
      const ziel = container.querySelector('#meine-eintraege') as HTMLElement;
      expect(rollen).toHaveBeenCalled();
      expect(ziel).toHaveFocus();
      // Fokussierbar per Programm, aber kein eigener Tab-Stopp.
      expect(ziel).toHaveAttribute('tabindex', '-1');
    } finally {
      Element.prototype.scrollIntoView = vorher;
    }
  });
});


/*
  DIE WOCHEN KLAPPEN AUF UND ZU (Rückmeldung vom 28.09.2026: „sonst ist es
  immer eine einzige lange Wurst an Daten"). Offen ist die neueste Woche und
  jede Woche mit einer doppelten Buchung — der Hinweis oben schickt dorthin.
*/
describe('Zeiterfassung — Wochen zum Aufklappen', () => {
  it('zeigt die neueste Woche offen und ältere zugeklappt mit Summe und Anzahl', async () => {
    eintraege = [
      eintrag({ id: 'diese', date: '2026-09-01', startTime: '07:00', endTime: '15:00' }),
      eintrag({ id: 'alte', date: '2026-08-18', startTime: '07:00', endTime: '15:00' }),
    ];
    zeige();

    expect(await screen.findByText('Di 01.09.')).toBeInTheDocument();
    expect(screen.queryByText('Di 18.08.')).toBeNull();

    const knoepfe = screen.getAllByRole('button', { expanded: false });
    // Die Zahl der Einträge steht im Achskreis vor der Woche (Planlinie B5).
    const alteWoche = knoepfe.find((k) => /KW 34 \/ 2026/.test(k.textContent ?? ''))!;
    expect(alteWoche.querySelector('.achskreis')).toHaveTextContent(/^1$/);
    expect(alteWoche).toHaveTextContent('08:00');

    await userEvent.click(alteWoche);
    expect(alteWoche).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Di 18.08.')).toBeInTheDocument();

    // Und wieder zu — die eigene Wahl gilt vor der Voreinstellung.
    await userEvent.click(alteWoche);
    expect(screen.queryByText('Di 18.08.')).toBeNull();
  });

  it('öffnet eine ältere Woche von selbst, wenn darin doppelt gebucht ist', async () => {
    eintraege = [
      eintrag({ id: 'diese', date: '2026-09-01', startTime: '07:00', endTime: '15:00' }),
      eintrag({ id: 'd1', date: '2026-08-18', startTime: '07:00', endTime: '15:00' }),
      eintrag({ id: 'd2', date: '2026-08-18', startTime: '07:00', endTime: '15:00' }),
    ];
    zeige();

    expect(await screen.findAllByText('Di 18.08.')).toHaveLength(2);
  });
});

/*
  KOMMENDES STEHT FÜR SICH (Rückmeldung vom 29.09.2026). Die Liste lädt ein
  Jahr voraus; eingetragener Urlaub im Jänner stand deshalb ganz oben, und
  die laufende Woche kam erst darunter. Die Uhr steht auf Dienstag, den
  01.09.2026 — die laufende Woche reicht bis Sonntag, den 06.09.
*/
describe('Zeiterfassung — kommende Wochen', () => {
  const urlaub = (id: string, date: string) =>
    eintrag({ id, date, status: 'Urlaub', startTime: undefined, endTime: undefined });

  it('bündelt alles nach dieser Woche zugeklappt — die laufende Woche bleibt offen', async () => {
    eintraege = [
      urlaub('jaenner', '2027-01-04'),
      urlaub('okt', '2026-10-05'),
      eintrag({ id: 'heute', date: '2026-09-01', startTime: '07:00', endTime: '15:00' }),
      // Freitag dieser Woche: noch nicht da, gehört aber zur laufenden Woche.
      urlaub('freitag', '2026-09-04'),
    ];
    zeige();

    expect(await screen.findByText('Di 01.09.')).toBeInTheDocument();
    expect(screen.getByText('Fr 04.09.')).toBeInTheDocument();
    expect(screen.queryByText('Mo 05.10.')).toBeNull();
    expect(screen.queryByText('Mo 04.01.2027')).toBeNull();

    const kopf = screen.getByRole('button', { name: /Kommende Wochen/ });
    expect(kopf).toHaveAttribute('aria-expanded', 'false');
    expect(kopf.querySelector('.achskreis')).toHaveTextContent(/^2$/);
    expect(kopf).toHaveTextContent('bis 04.01.2027');

    // Der Abschnitt steht über der laufenden Woche.
    const knoepfe = screen.getAllByRole('button', { expanded: true }).concat(kopf);
    const woche = knoepfe.find((k) => /KW 36 \/ 2026/.test(k.textContent ?? ''))!;
    expect(woche).toHaveAttribute('aria-expanded', 'true');
    expect(kopf.compareDocumentPosition(woche) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Aufgeklappt: der nächste Tag zuerst.
    await userEvent.click(kopf);
    const oktober = screen.getByText('Mo 05.10.');
    const jaenner = screen.getByText('Mo 04.01.2027');
    expect(oktober.compareDocumentPosition(jaenner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ohne Kommendes gibt es den Abschnitt nicht', async () => {
    eintraege = [eintrag({ id: 'heute', date: '2026-09-01', startTime: '07:00', endTime: '15:00' })];
    zeige();
    expect(await screen.findByText('Di 01.09.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Kommende Wochen/ })).toBeNull();
  });

  it('steht nur Kommendes da, ist es offen', async () => {
    eintraege = [urlaub('okt', '2026-10-05')];
    zeige();
    expect(await screen.findByText('Mo 05.10.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Kommende Wochen/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('öffnet sich von selbst, wenn darin doppelt gebucht ist', async () => {
    eintraege = [
      eintrag({ id: 'heute', date: '2026-09-01', startTime: '07:00', endTime: '15:00' }),
      urlaub('d1', '2026-10-05'),
      eintrag({ id: 'd2', date: '2026-10-05', startTime: '07:00', endTime: '15:00' }),
    ];
    zeige();
    expect(await screen.findAllByText('Mo 05.10.')).toHaveLength(2);
  });
});

describe('Zeiterfassung — vom Büro gebucht, über der Grenze für Jugendliche (Runde 3, M2)', () => {
  /*
    „Der Lehrling selbst ... kann die vom Büro gebuchte Zeit bearbeiten oder
    löschen.“ Gesperrt wird in der Datenbank; hier stehen die Knöpfe gar
    nicht erst da, und der Grund steht hinter dem „i“.
  */
  const buero = (over: Partial<TimeEntry> & { id: string }) => eintrag({ angelegtVon: 'buero', ...over });

  it('ohne Bearbeiten und Löschen, mit dem Grund', async () => {
    geburtsdatum = '2010-03-15';
    eintraege = [
      buero({ id: 'lang', date: '2026-09-01', startTime: '07:00', endTime: '17:00', breakDuration: 30 }),
      buero({ id: 'frueh', date: '2026-08-31', startTime: '05:00', endTime: '10:00' }),
    ];
    zeige();
    await screen.findByText('Di 01.09.');
    // Neu gesucht: kommt das Geburtsdatum, baut die Zeile sich ohne Knopf neu auf.
    await waitFor(() => expect(within(zeileVom('Di 01.09.')).getByText('vom Büro gebucht')).toBeInTheDocument());
    const lang = zeileVom('Di 01.09.');
    expect(within(lang).queryByRole('button', { name: BEARBEITEN })).toBeNull();
    expect(within(lang).queryByRole('button', { name: / löschen$/ })).toBeNull();
    const frueh = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(within(frueh).getByText('vom Büro gebucht')).toBeInTheDocument();

    await userEvent.setup({ advanceTimers: () => undefined }).click(
      within(lang).getByRole('button', { name: /vom Büro gebucht/ }),
    );
    expect(await screen.findByText(/nur das Büro/)).toBeInTheDocument();
  });

  it('Gegenprobe: selbst gebucht, innerhalb der Grenze oder erwachsen — die Knöpfe bleiben', async () => {
    geburtsdatum = '2010-03-15';
    eintraege = [
      eintrag({ id: 'selbst', date: '2026-09-01', startTime: '07:00', endTime: '17:00', angelegtVon: 'u1' }),
      buero({ id: 'kurz', date: '2026-08-31', startTime: '07:00', endTime: '15:00' }),
    ];
    zeige();
    await screen.findByText('Di 01.09.');
    // Erst wenn das Geburtsdatum da ist, könnte etwas verschwinden — also darauf warten.
    await act(async () => { await Promise.resolve(); });
    const selbst = zeileVom('Di 01.09.');
    expect(within(selbst).getByRole('button', { name: BEARBEITEN })).toBeInTheDocument();
    const kurz = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(within(kurz).getByRole('button', { name: / löschen$/ })).toBeInTheDocument();
  });

  it('Gegenprobe: erwachsen — die vom Büro gebuchte lange Zeit bleibt bearbeitbar', async () => {
    geburtsdatum = '1990-01-01';
    eintraege = [buero({ id: 'lang', date: '2026-09-01', startTime: '07:00', endTime: '17:00' })];
    zeige();
    await screen.findByText('Di 01.09.');
    await act(async () => { await Promise.resolve(); });
    const lang = zeileVom('Di 01.09.');
    expect(within(lang).getByRole('button', { name: BEARBEITEN })).toBeInTheDocument();
    expect(within(lang).queryByText('vom Büro gebucht')).toBeNull();
  });

  it('der Berufsschultag nennt seine Unterrichtszeit (M1)', async () => {
    eintraege = [eintrag({ id: 's1', date: '2026-09-01', status: 'Berufsschule', startTime: undefined, endTime: undefined, unterrichtMin: 450 })];
    zeige();
    expect((await screen.findByText('Di 01.09.')).closest('li')).toHaveTextContent('Berufsschule · Unterricht 07:30 Std');
  });

  it('der Berufsschultag nennt seine Wegzeit (A9) — mit und ohne Unterrichtszeit', async () => {
    eintraege = [
      eintrag({ id: 's1', date: '2026-09-01', status: 'Berufsschule', startTime: undefined, endTime: undefined, unterrichtMin: 450, wegzeitMin: 45 }),
      eintrag({ id: 's2', date: '2026-09-02', status: 'Berufsschule', startTime: undefined, endTime: undefined, wegzeitMin: 30 }),
    ];
    zeige();
    expect((await screen.findByText('Di 01.09.')).closest('li')).toHaveTextContent('Berufsschule · Unterricht 07:30 Std Weg 00:45 Std');
    expect(screen.getByText('Mi 02.09.').closest('li')).toHaveTextContent('Berufsschule · Weg 00:30 Std');
  });
});

/*
  TESTBERICHT RUNDE 6, G3 und G12. „Meine Einträge“: drei Buchungen „CT Bau
  GmbH“ an einem Tag waren nicht zu unterscheiden — die Baustellennummer
  fehlte. Und der Schultag lautete ohne Notiz „Berufsschule · Unterricht … ·
  Berufsschule“.
*/
describe('Zeiterfassung — Testbericht Runde 6 (G3, G12)', () => {
  it('nennt neben dem Kunden die Baustellennummer, grau und ungetrennt', async () => {
    eintraege = [
      eintrag({ id: 'a', date: '2026-09-01', startTime: '07:00', endTime: '10:00', customerName: 'CT Bau GmbH', projectNumber: 'PR-2026-0189' }),
      eintrag({ id: 'b', date: '2026-09-01', startTime: '10:00', endTime: '12:00', customerName: 'CT Bau GmbH', projectNumber: 'PR-2026-0193' }),
    ];
    zeige();
    const nummern = await screen.findAllByText(/^PR-2026-019[03]$|^PR-2026-0189$/);
    expect(nummern.map((n) => n.textContent).sort()).toEqual(['PR-2026-0189', 'PR-2026-0193']);
    for (const n of nummern) expect(n).toHaveClass('zeile-nr');
    // Die Zeile öffnet weiter den Eintrag, und die Vorlesehilfe endet auf „bearbeiten“.
    expect(screen.getAllByRole('button', { name: /CT Bau GmbH PR-2026-0189 bearbeiten$/ })).toHaveLength(1);
  });

  it('Gegenprobe: ohne Baustelle keine leere Nummer', async () => {
    eintraege = [eintrag({ id: 'a', date: '2026-09-01', customerName: undefined, projectNumber: undefined })];
    const { container } = zeige();
    await screen.findByText('Di 01.09.');
    expect(container.querySelector('.zeile-nr')).toBeNull();
  });

  it('der Schultag ohne Notiz nennt „Berufsschule“ nur einmal', async () => {
    eintraege = [eintrag({
      id: 's1', date: '2026-09-01', status: 'Berufsschule', startTime: undefined, endTime: undefined,
      unterrichtMin: 360, wegzeitMin: 60, comment: 'Berufsschule',
    })];
    zeige();
    const zeile = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(zeile).toHaveTextContent('Berufsschule · Unterricht 06:00 Std Weg 01:00 Std');
    expect(zeile.querySelector('.zeile-meta')?.textContent?.match(/Berufsschule/g)).toHaveLength(1);
  });

  it('Gegenprobe: eine eigene Notiz steht weiter da', async () => {
    eintraege = [eintrag({
      id: 's1', date: '2026-09-01', status: 'Berufsschule', startTime: undefined, endTime: undefined,
      unterrichtMin: 360, comment: 'Blocklehrgang Wien',
    })];
    zeige();
    expect((await screen.findByText('Di 01.09.')).closest('li')).toHaveTextContent(/Berufsschule · Unterricht 06:00 Std Blocklehrgang Wien/);
  });
});

/*
  DIE FREIEN ANGABEN IN „MEINE EINTRÄGE“ (M06b): der Wert als Text an der
  Buchung und, was nachzupflegen ist. Gegenprobe: ohne die Verdrahtung in
  `TimeView` steht keine der Zeilen da.
*/
describe('Zeiterfassung — freie Zeitfelder (M06b)', () => {
  const K = '00000000-0000-4000-8000-0000000000d1';
  const WIEN = '11111111-1111-4111-8111-111111111111';
  it('zeigt die Angabe als Text und „Nachpflege“ an einer Buchung, der die Pflichtangabe fehlt', async () => {
    zeitfelder.definitionen = [{
      id: K, companyId: 'perl', name: 'Kostenstelle', typ: 'auswahl', giltStaende: ['Anwesend'], giltRollen: ['Mitarbeiter'],
      pflicht: 'beim_buchen', reihenfolge: 1, aktiv: true, regeln: { optionen: [{ id: WIEN, text: 'Wien', aktiv: true }] },
    }];
    zeitfelder.fassung = { id: 'f', companyId: 'perl', nummer: 5, felder: {
      [K]: { typ: 'auswahl', regeln: { optionen: [{ id: WIEN, text: 'Wien', aktiv: true }] }, staende: ['Anwesend'], rollen: ['Mitarbeiter'], pflicht: 'beim_buchen' },
    } };
    zeitfelder.werte = [{ id: 'w', eintragId: 'mit', feldId: K, wert: WIEN, datum: '2026-09-01' }];
    eintraege = [
      eintrag({ id: 'mit', date: '2026-09-01', zeitfeldFassung: 5 }),
      eintrag({ id: 'ohne', date: '2026-08-31', zeitfeldFassung: 5 }),
    ];
    zeige();
    const mit = (await screen.findByText('Di 01.09.')).closest('li') as HTMLElement;
    expect(await within(mit).findByText('Kostenstelle: Wien')).toBeInTheDocument();
    const ohne = screen.getByText('Mo 31.08.').closest('li') as HTMLElement;
    expect(within(ohne).getByText('Nachpflege: Kostenstelle')).toBeInTheDocument();
  });
});

/*
  AM HANDY DAS FORMULAR ALS BLATT (C6, E90). Die Seite zeigt Saldo,
  Arbeitstag und Einträge; „Neuer Eintrag“, ein Tipp auf eine Zeile und
  „Nachtragen“ öffnen dasselbe Formular als Blatt von unten. Ab dem Tablet
  (und ohne Medienabfrage) bleibt es auf der Seite.
*/
describe('Zeiterfassung am Handy (C6, E90)', () => {
  const vorher = window.matchMedia;
  const alsHandy = () => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  };
  afterEach(() => { window.matchMedia = vorher; });

  it('kein Formular auf der Seite und kein „Zu meinen Einträgen“; „Neuer Eintrag“ öffnet es als Blatt, Abbrechen schließt', async () => {
    alsHandy();
    eintraege = [eintrag({ id: 'offen', date: '2026-08-31' })];
    const { container } = zeige();
    // Am Handy kompakt (U7): „Mo., 31.08. · …“ statt des ganzen Datums.
    await screen.findByText(/31\.08\./);
    expect(screen.queryByTestId('zeitformular')).toBeNull();
    expect(container.querySelector('#zeit-formular')).toBeNull();
    expect(screen.queryByRole('button', { name: /Zu meinen Einträgen/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Neuer Eintrag' }));
    const blatt = await screen.findByRole('dialog', { name: 'Neuer Eintrag' });
    expect(within(blatt).getByTestId('zeitformular')).toHaveTextContent('leer');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('ein Tipp auf eine Zeile öffnet dasselbe Blatt mit dem Eintrag', async () => {
    alsHandy();
    eintraege = [eintrag({ id: 'offen', date: '2026-08-31' })];
    zeige();
    // Am Handy kompakt (U7): „Mo., 31.08. · …“ statt des ganzen Datums.
    await screen.findByText(/31\.08\./);
    await userEvent.click(within(screen.getByText(/31\.08\./).closest('li') as HTMLElement).getByRole('button', { name: BEARBEITEN }));
    const blatt = await screen.findByRole('dialog', { name: 'Eintrag bearbeiten' });
    expect(within(blatt).getByTestId('zeitformular')).toHaveTextContent('bearbeitet: offen');
  });

  it('kommt man mit einer Baustelle her („Zeit von Hand eintragen“), ist das Blatt gleich offen', async () => {
    alsHandy();
    render(
      <MemoryRouter initialEntries={[{ pathname: '/time', state: { projectNumber: 'B-1' } }]}>
        <ToastProvider>
          <TimeView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('dialog', { name: 'Neuer Eintrag' })).toBeInTheDocument();
  });

  it('auch ohne Baustelle: „Zeit von Hand eintragen“ ohne Einsatz öffnet das Blatt', async () => {
    alsHandy();
    render(
      <MemoryRouter initialEntries={[{ pathname: '/time', state: { vonHand: true } }]}>
        <ToastProvider>
          <TimeView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('dialog', { name: 'Neuer Eintrag' })).toBeInTheDocument();
  });

  /*
    V11: „Zeit nachtragen“ hinter dem Plus der Fußinsel, während man schon auf
    „Zeit“ steht. Dieselbe Adresse, ein neuer Aufruf — ohne den Hörer auf den
    Aufruf bliebe der Tipp ohne Wirkung (Gegenprobe: ohne ihn rot).
  */
  it('V11: der Weg hinter dem Plus öffnet das Blatt auch, wenn man schon hier ist', async () => {
    alsHandy();
    render(
      <MemoryRouter initialEntries={['/time']}>
        <ToastProvider>
          <Link to="/time" state={{ vonHand: true }}>Zeit nachtragen</Link>
          <Link to="/time">Nur Zeit</Link>
          <TimeView />
        </ToastProvider>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Nur Zeit' }));
    expect(screen.queryByRole('dialog', { name: 'Neuer Eintrag' })).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: 'Zeit nachtragen' }));
    expect(await screen.findByRole('dialog', { name: 'Neuer Eintrag' })).toBeInTheDocument();
  });

  /*
    DIE WOCHE AUF EINEN BLICK (V11): sieben Tage, der fehlende mit Wort, die
    Summe steht nur noch dort. „Heute“ ist Dienstag, der 01.09.2026.
    Gegenprobe: ohne die Karte fehlt die Liste (rot).
  */
  it('V11: sieben Tage mit Stunden, Abwesenheit und dem Tag, der fehlt — die Summe steht einmal', async () => {
    alsHandy();
    eintraege = [
      eintrag({ id: 'heute', date: '2026-09-01' }),
      eintrag({ id: 'schule', date: '2026-09-02', status: 'Berufsschule', startTime: undefined, endTime: undefined }),
      eintrag({ id: 'alt', date: '2026-08-28' }),
    ];
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Diese Woche' })).closest('section') as HTMLElement;
    await waitFor(() => expect(within(karte).getByText('fehlt')).toBeInTheDocument());
    const tage = within(karte).getAllByRole('img');
    expect(tage).toHaveLength(7);
    expect(tage[0]).toHaveAccessibleName(/^Mo 31\.08\. · keine Buchung · Soll 8:00$/);
    expect(tage[1]).toHaveAccessibleName(/^Di 01\.09\. · 07:00–15:00 · 8:00 Std/);
    expect(tage[2]).toHaveAccessibleName(/Berufsschule/);
    expect(tage[5]).toHaveAccessibleName(/frei/);
    // Nur diese Woche: der Freitag davor zählt nicht mit; Soll bis gestern.
    expect(karte).toHaveTextContent('08:00 von 08:00 Soll bisher');
    expect(screen.getAllByText('Diese Woche')).toHaveLength(1);
    // Kein Tag gibt vor, ein Knopf zu sein.
    expect(within(within(karte).getByRole('list')).queryByRole('button')).toBeNull();
  });

  it('V11: ohne Stammdatenblatt steht kein Soll und kein „fehlt“ da — nur, was gebucht ist', async () => {
    alsHandy();
    profilFehlerWerfen = true;
    eintraege = [eintrag({ id: 'heute', date: '2026-09-01' })];
    zeige();
    await screen.findByRole('alert');
    const karte = screen.getByRole('heading', { name: 'Diese Woche' }).closest('section') as HTMLElement;
    expect(karte).toHaveTextContent('08:00');
    expect(within(karte).queryByText('fehlt')).toBeNull();
    expect(karte.textContent).not.toContain('Soll');
  });

  it('bleibt gleich: ab dem Tablet steht die Summe im Stand, ohne die Karte', async () => {
    eintraege = [eintrag({ id: 'heute', date: '2026-09-01' })];
    zeige();
    await screen.findByText('Diese Woche');
    expect(screen.queryByRole('heading', { name: 'Diese Woche' })).toBeNull();
  });

  /*
    U7 (15.11.2026): am Handy trägt die Zeile keinen Papierkorb mehr; Löschen
    steht im Blatt der Buchung — mit derselben Rückfrage. Ab dem Tablet
    bleibt der Papierkorb an der Zeile (Prüfung „löscht …“ oben).
  */
  it('U7: kompakte Zeile ohne Papierkorb; „Eintrag löschen“ im Blatt fragt wie bisher nach', async () => {
    alsHandy();
    eintraege = [eintrag({ id: 'offen', date: '2026-08-31' })];
    zeige();
    const zeile = (await screen.findByText(/31\.08\./)).closest('li') as HTMLElement;
    expect(within(zeile).queryByRole('button', { name: / löschen$/ })).toBeNull();
    await userEvent.click(within(zeile).getByRole('button', { name: BEARBEITEN }));
    const blatt = await screen.findByRole('dialog', { name: 'Eintrag bearbeiten' });
    await userEvent.click(within(blatt).getByRole('button', { name: 'Eintrag löschen' }));
    expect(await screen.findByRole('dialog', { name: 'Eintrag löschen?' })).toBeInTheDocument();
  });

  /*
    DASSELBE AM HANDY (16.11.2026): die kompakte Zeile (U7) trug Kunde und
    Baustelle nur sichtbar unter dem Knopf — die Vorlesehilfe hörte „Di, 01.09.
    · 07:00–10:00 bearbeiten“ zweimal. Gegenprobe: ohne die verborgene Angabe
    im Knopf findet die Prüfung keinen der beiden (rot).
  */
  it('am Handy: Kunde und Baustelle im Namen der Zeile, die sichtbare Angabe darunter stumm', async () => {
    alsHandy();
    eintraege = [
      eintrag({ id: 'a', date: '2026-09-01', startTime: '07:00', endTime: '10:00', customerName: 'CT Bau GmbH', projectNumber: 'PR-2026-0189' }),
      eintrag({ id: 'b', date: '2026-09-01', startTime: '10:00', endTime: '12:00', customerName: 'CT Bau GmbH', projectNumber: 'PR-2026-0193' }),
    ];
    zeige();
    expect(await screen.findAllByRole('button', { name: /CT Bau GmbH PR-2026-0189 bearbeiten$/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /CT Bau GmbH PR-2026-0193 bearbeiten$/ })).toHaveLength(1);
    // Sichtbar bleibt die Nummer grau unter dem Zeitraum (G3), für die Vorlesehilfe nicht doppelt.
    for (const n of screen.getAllByText(/^PR-2026-01(89|93)$/)) {
      expect(n).toHaveClass('zeile-nr');
      expect(n.closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it('ist die Zeiterfassung ausgeschaltet, sagt es die Seite — ohne „Neuer Eintrag“', async () => {
    alsHandy();
    const vorher = authWert.company;
    authWert.company = { ...vorher, modules: { zeiterfassung: false } } as typeof vorher;
    try {
      eintraege = [eintrag({ id: 'alt', date: '2026-08-31' })];
      zeige();
      expect(await screen.findByText(/Die Zeiterfassung ist ausgeschaltet/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Neuer Eintrag' })).toBeNull();
      // Vorhandenes bleibt lesbar — am Handy in der kompakten Zeile (U7).
      expect(await screen.findByText(/31\.08\./)).toBeInTheDocument();
    } finally {
      authWert.company = vorher;
    }
  });

  it('Gegenprobe: ohne Handy-Breite steht das Formular auf der Seite, ohne „Neuer Eintrag“', async () => {
    zeige();
    expect(await screen.findByTestId('zeitformular')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Neuer Eintrag' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/*
  Z4 (Durchsicht 15.11.2026): eine abgelehnte vorgemerkte Buchung war weg.
  Jetzt liegt sie als Entwurf oben in „Meine Einträge“ — mit Tag und Grund —
  und die Zeile öffnet sie im Formular.
*/
describe('Abgelehnte Buchung als Entwurf (Z4)', () => {
  const entwurf = {
    kennung: 'z9', uid: 'u1', companyId: 'perl', art: 'anlegen', quelle: 'abgelehnt', angelegtAm: 1,
    grund: 'Überschneidet sich mit 07:00–12:00',
    daten: { company_id: 'perl', user_id: 'u1', date: '2026-09-02', status: 'Anwesend', start_time: '11:00', end_time: '16:00', break_duration: 0, project_number: 'PR-2' },
  };
  afterEach(() => localStorage.clear());

  it('steht mit Tag und Grund da und öffnet sich im Formular', async () => {
    localStorage.setItem('senklot.zeitentwurf.u1.z9', JSON.stringify(entwurf));
    zeige();
    expect(await screen.findByText('Nicht angenommen: Überschneidet sich mit 07:00–12:00')).toBeInTheDocument();
    expect(screen.getByText('Noch nicht beim Server')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Mi 02\.09\. 11:00–16:00 – Entwurf öffnen/ }));
    const formular = await screen.findByTestId('zeitformular');
    expect(formular).toHaveTextContent('"date":"2026-09-02"');
    expect(formular).toHaveTextContent('"startTime":"11:00"');
    expect(formular).toHaveTextContent('"projectNumber":"PR-2"');
  });

  it('bleibt gleich: ohne Wartendes und ohne Entwurf steht der Abschnitt nicht da', async () => {
    zeige();
    await screen.findAllByTestId('zeitformular');
    expect(screen.queryByText('Noch nicht beim Server')).toBeNull();
  });
});

describe('Zeiterfassung — abgeschlossener Monat (Durchsicht 15.11.2026, Z6)', () => {
  const august = () => {
    eintraege = [eintrag({ id: 'alt', date: '2026-08-31' }), eintrag({ id: 'neu', date: '2026-09-01' })];
    abschluesse = [{ monat: '2026-08', aktion: 'abgeschlossen', grund: null, vonName: 'Büro', am: '2026-09-01T07:00:00Z' }];
  };
  const zeile = (datum: string) => screen.getByText(datum).closest('li') as HTMLElement;

  it('eine Zeile im abgeschlossenen Monat ist gesperrt — statt Löschen der Korrekturantrag', async () => {
    authWert.company = {
      id: 'perl', name: 'Perl Installationen', zeitMonatsabschluss: true,
      modules: { 'zeiterfassung.korrekturantraege': true },
    } as never;
    august();
    zeige();
    await waitFor(() => expect(within(zeile('Mo 31.08.')).getByText('Monat abgeschlossen')).toBeInTheDocument());
    expect(within(zeile('Mo 31.08.')).queryByRole('button', { name: /löschen/ })).toBeNull();
    expect(within(zeile('Mo 31.08.')).getByRole('button', { name: /Korrektur/ })).toBeInTheDocument();
    // Der laufende Monat bleibt, wie er ist (dieselbe Woche, ein anderer Monat).
    expect(within(zeile('Di 01.09.')).getByRole('button', { name: /löschen/ })).toBeInTheDocument();
  });

  it('bleibt gleich: ohne Monatsabschluss des Betriebs zählt ein Eintrag im Verlauf nicht', async () => {
    august();
    zeige();
    await waitFor(() => expect(within(zeile('Mo 31.08.')).getByRole('button', { name: /löschen/ })).toBeInTheDocument());
    expect(within(zeile('Mo 31.08.')).queryByText('Monat abgeschlossen')).toBeNull();
  });

  it('wieder geöffnet: der jüngste Eintrag gilt', async () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen', zeitMonatsabschluss: true } as never;
    august();
    abschluesse = [...abschluesse, { monat: '2026-08', aktion: 'geoeffnet', grund: 'Nachtrag', vonName: 'Büro', am: '2026-09-01T08:00:00Z' }];
    zeige();
    await waitFor(() => expect(within(zeile('Mo 31.08.')).getByRole('button', { name: /löschen/ })).toBeInTheDocument());
  });
});

/*
  Z10 (Prüflauf 15.11.2026): „Meine Einträge“ blieb nach einem Ladefehler
  ohne Netz bei „Das hat nicht geklappt“, auch als die Liste wieder kam.
  GEGENPROBE (Erwartung): ohne das Zurücknehmen im Rückruf rot.
*/
describe('Zeiterfassung — nach einem Ladefehler (Z10)', () => {
  it('kommt die Liste wieder, verschwindet der Fehler', async () => {
    fensterHalten = true;
    eintraege = [eintrag({ id: 'a', date: '2026-08-31' })];
    zeige();
    await waitFor(() => expect(fehlerSenden).not.toBeNull());
    act(() => fehlerSenden!(new Error('Failed to fetch')));
    expect(await screen.findByText('Das hat nicht geklappt')).toBeInTheDocument();
    act(() => schnappschussSenden!(eintraege));
    await waitFor(() => expect(screen.queryByText('Das hat nicht geklappt')).toBeNull());
    expect(await screen.findByText('Mo 31.08.')).toBeInTheDocument();
  });
});
