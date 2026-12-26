import { handlung } from './handlung';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import { RuestlisteFrage } from '@/lib/db/ruestlisteFrage';
import { aktualisierenAusloesen } from '@/lib/aktualisieren';
import type { AppUser, Assignment, Project, Termin, Vacation } from '@/types';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Die Einsatzplanung (Woche und Monat) — die Frage VOR der Tagesplanung:
 * wer ist frei. Seit der Linie „Lot“ wird hier im Seitenfenster eingeteilt,
 * mit DEMSELBEN Formular wie „Tag planen“; seit Runde 4 (Auftrag
 * Abschnitt 4) mit Tageskopf, Seitenfenster „Tag“, Terminen in der Zelle
 * und „Noch einzuplanen“ als Hinweiszeile.
 *
 * ANGEPASST IN RUNDE 4: Tests, die nur das alte Aussehen festhielten (Kasten
 * „frei“, Zeile „Termine“, Tagesliste mit Baustellenkarten, Kopf → „Tag
 * planen“, Ablage rechts), prüfen jetzt dasselbe Verhalten am neuen Ort —
 * was sie schützten (Tag und Person bzw. Baustelle werden übergeben, „frei“
 * wird richtig gezählt, Abwesende mit Grund nach Recht, nichts wird geraten),
 * bleibt geschützt. Die Team-Woche prüft `TeamWoche.test.tsx` gegen ihr DOM
 * von vorher.
 */

const MITTWOCH = '2026-09-02';

const BAUSTELLEN: Project[] = [
  { id: 'p1', companyId: 'perl', projectNumber: '2026-042', customerName: 'Familie Huber', status: 'Aktiv' } as Project,
];

const mk = (uid: string, name: string) =>
  ({
    id: uid, companyId: 'perl', uid, name, email: `${uid}@perl.at`,
    role: 'Mitarbeiter', active: true, weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5],
  }) as AppUser;

let einsaetze: (Assignment & { id: string })[] = [];
let urlaube: (Vacation & { id: string })[] = [];

let termineDerWoche: Termin[] = [];
const termineGeladen = vi.fn();
const terminGeloescht = vi.fn();
vi.mock('@/lib/db/termine', () => ({
  listTermineImZeitraum: vi.fn(async (...a: unknown[]) => {
    termineGeladen(...a);
    return termineDerWoche;
  }),
  listTermineDerBaustelle: vi.fn(async () => []),
  listTermineDesKunden: vi.fn(async () => []),
  terminAnlegen: vi.fn(async () => 'neu'),
  terminAendern: vi.fn(async () => undefined),
  terminLoeschen: vi.fn(async (id: string) => {
    terminGeloescht(id);
  }),
}));
vi.mock('@/lib/db/customers', async () => (await import('./kundenAuswahl')).kundenAttrappe(() => []));
let leute: AppUser[] = [];
vi.mock('@/lib/db/users', () => ({
  listUsers: vi.fn(async () => leute),
}));
/** Abgeschlossene Baustellen: nicht unter den laufenden, nur nach Nummer zu finden. */
let abgeschlossen: Project[] = [];
vi.mock('@/lib/db/projects', () => ({
  // Die laufenden, wie die Datenbank sie kennt: für die Auswahl — und daraus „Noch einzuplanen“.
  listActiveProjects: vi.fn<(c?: string, max?: number) => Promise<Project[]>>(async () => BAUSTELLEN),
  baustellenOhneEinsatzImZeitraum: vi.fn(async (von: string, bis: string, suche: string, anzahl: number) => {
    const { ohneEinsatzAntwort } = await import('../faelle/baustellenStand');
    return ohneEinsatzAntwort(await projekte.listActiveProjects('perl', 1000), einsaetze, von, bis, suche, anzahl);
  }),
  // Für die Baustellenauswahl im Seitenfenster.
  listRecentProjects: vi.fn(async () => BAUSTELLEN),
  listProjectsByNumbers: vi.fn(async (_c: string, nummern: string[] = []) => [
    ...BAUSTELLEN,
    ...abgeschlossen.filter((p) => nummern.includes(p.projectNumber)),
  ]),
}));
/*
  DAS SEITENFENSTER (Linie „Lot“, E2) benutzt dasselbe Formular wie „Tag
  planen“ — mit Materialstamm, Rüstliste und Anforderung. Hier ohne Material.
*/
vi.mock('@/lib/db/materials', () => ({
  lagerFrei: async () => new Map(),
  subscribeMaterials: (_c: string, cb: (r: unknown[]) => void) => {
    cb([]);
    return () => undefined;
  },
  LOW_STOCK_THRESHOLD: 3,
}));
vi.mock('@/lib/db/materialOrders', () => ({ createMaterialOrder: vi.fn(async () => undefined) }));
/*
  DIE MATERIALBEREITSCHAFT (M04b): die Antwort der Datenbank für die Woche.
  Ohne Rüstliste steht nichts da — so bleiben die übrigen Fälle, wie sie waren.
*/
let deckungDerWoche: unknown = { heute: '2026-09-02', listen: [], lagerartikel: new Map(), zulauf: new Map(), fuer: null };
const deckungGefragt = vi.fn();
vi.mock('@/lib/db/materialdeckung', () => ({
  materialdeckung: async (...a: unknown[]) => {
    deckungGefragt(...a);
    if (deckungDerWoche instanceof Error) throw deckungDerWoche;
    return deckungDerWoche;
  },
}));
vi.mock('@/lib/db/einsatzMaterial', () => ({
  subscribeEinsatzMaterialForDate: (_c: string, _d: string, cb: (r: unknown[]) => void) => {
    cb([]);
    return () => undefined;
  },
  saveEinsatzMaterial: vi.fn(async () => undefined),
  // Die Vorschau im Monat lädt die Rüstliste des Tages beim Öffnen (Runde 4, C).
  listEinsatzMaterialForDate: vi.fn(async () => []),
}));
const speichere = vi.fn();
const loesche = vi.fn();
const umplane = vi.fn<(...a: unknown[]) => Promise<{ id: string; anderswo: boolean; ruestliste?: string | null }>>(async () => ({ id: 'kopie', anderswo: false }));
const entferne = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null);
/** Welche Zeiträume geladen wurden — Woche oder Monat. */
const geladen: [string, string][] = [];
/**
 * Was der Wochenplan über Abwesenheiten erfährt. Den Grund liefert die
 * Datenbank nur dem, der ihn sehen darf — der Monteur bekommt `null`.
 */
let abwesend: { userId: string; von: string; bis: string; grund?: string | null; zeiten?: string | null }[] = [];
let betriebsurlaube: { id: string; von: string; bis: string; bezeichnung: string; ausgenommen?: string[] }[] = [];
vi.mock('@/lib/db/abwesenheiten', () => ({
  listBetriebsurlaubeImZeitraum: vi.fn(async () => betriebsurlaube),
}));
const vollerUrlaubGeholt = vi.fn();
vi.mock('@/lib/db/vacations', () => ({
  listApprovedVacationsInRange: vi.fn(async () => {
    vollerUrlaubGeholt();
    return urlaube;
  }),
  listAbwesendInRange: vi.fn(async () => abwesend),
}));
let einsaetzeHalten = false;
let einsaetzeSenden: () => void = () => undefined;
const kalenderAboStand = vi.fn<(...a: unknown[]) => Promise<null>>(async () => null);
vi.mock('@/lib/db/assignments', () => ({
  kalenderAboStand: (...a: unknown[]) => kalenderAboStand(...a),
  kalenderAboAnlegen: vi.fn(async () => 'x'),
  kalenderAboBeenden: vi.fn(async () => undefined),
  subscribeAssignmentsInRange: (
    _c: string,
    v: string,
    b: string,
    cb: (r: (Assignment & { id: string })[]) => void,
  ) => {
    geladen.push([v, b]);
    // Zurückgehalten, bis der Test sie schickt (Laden ohne falsches „frei“).
    if (einsaetzeHalten) einsaetzeSenden = () => cb(einsaetze.filter((a) => a.date >= v && a.date <= b));
    else cb(einsaetze.filter((a) => a.date >= v && a.date <= b));
    return () => undefined;
  },
  saveAssignments: (...a: unknown[]) => {
    speichere(...a);
    return Promise.resolve();
  },
  deleteAssignment: (id: string) => {
    loesche(id);
    return Promise.resolve();
  },
  einsatzUmplanen: (...a: unknown[]) => umplane(...a),
  einsatzEntfernen: (...a: unknown[]) => entferne(...a),
}));

const authWert: {
  user: { uid: string; companyId: string; name: string; role: string; email: string; docId: string };
  company: { id: string; name: string; kalenderAboErlaubt?: boolean };
  [k: string]: unknown;
} = {
  user: { uid: 'pl', companyId: 'perl', name: 'Planer', role: 'Projektleiter', email: 'pl@perl.at', docId: 'pl' },
  company: { id: 'perl', name: 'Perl Installationen' },
  loading: false, error: null,
  signIn: vi.fn(), signOut: vi.fn(), resetPassword: vi.fn(), reloadCompany: vi.fn(),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

/** Wohin die Ansicht navigiert — das ist ihre einzige Wirkung nach außen. */
const gefahren: { zu: string | null; zustand: unknown } = { zu: null, zustand: null };
vi.mock('react-router-dom', async () => {
  const echt = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...echt,
    useNavigate: () => (zu: string, opt?: { state?: unknown }) => {
      gefahren.zu = zu;
      gefahren.zustand = opt?.state ?? null;
    },
  };
});

const { default: WochenplanView } = await import('@/features/assignments/WochenplanView');
const projekte = await import('@/lib/db/projects');
const benutzerDb = await import('@/lib/db/users');
const urlaubDb = await import('@/lib/db/vacations');
const termineDb = await import('@/lib/db/termine');
const abwesenheitenDb = await import('@/lib/db/abwesenheiten');
const { zwischenspeicherFuer } = await import('@/lib/liveSpeicher');
const echt = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');

/** Zeigt die Adresse an und kann „Zurück“ — mit dem echten Router, nicht dem abgefangenen. */
function Adresse() {
  const ort = useLocation();
  const zurueck = echt.useNavigate();
  return (
    <>
      <output aria-label="Adresse">{ort.search}</output>
      <button type="button" onClick={() => zurueck(-1)}>
        Browser zurück
      </button>
    </>
  );
}

function zeige(start = '/assignments/woche') {
  // Mit Toast-Rahmen wie in `main.tsx`: die Karte des Kalender-Abos meldet darüber.
  return render(
    <MemoryRouter initialEntries={[start]}>
      <ToastProvider>
        <WochenplanView />
        <Adresse />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/**
 * Es gibt ZWEI Darstellungen derselben Woche: das Raster am Tablet und
 * Schreibtisch und die Tagesliste am Handy. Im Browser blendet CSS eine
 * davon aus, in jsdom stehen beide im Baum — deshalb wird hier immer die
 * gemeinte eingegrenzt, statt blind im ganzen Bild zu suchen.
 */
const tabelle = () => within(screen.getByRole('table', { name: 'Wochenplan als Tabelle' }));
const liste = () => within(screen.getByRole('region', { name: 'Wochenplan als Liste' }));
const fenster = () => within(screen.getByRole('dialog'));
/** Der Kopf eines Tages — er öffnet das Seitenfenster „Tag“. */
const kopf = (tag: RegExp) => tabelle().getByRole('button', { name: new RegExp(`${tag.source}.*ganzen Tag ansehen`) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Mi, 02.09.2026 — die Woche beginnt also am Mo, 31.08.
  vi.setSystemTime(new Date(2026, 8, 2, 9, 0, 0));
  leute = [mk('u1', 'Max Mustermann'), mk('u2', 'Erna Beispiel')];
  abgeschlossen = [];
  einsaetze = [];
  urlaube = [];
  termineDerWoche = [];
  authWert.company = { id: 'perl', name: 'Perl Installationen' };
  authWert.user.role = 'Projektleiter';
  abwesend = [];
  betriebsurlaube = [];
  gefahren.zu = null;
  gefahren.zustand = null;
  speichere.mockClear();
  loesche.mockClear();
  umplane.mockClear();
  umplane.mockImplementation(async () => ({ id: 'kopie', anderswo: false }));
  entferne.mockClear();
  entferne.mockImplementation(async () => null);
  authWert.einblick = false;
  termineGeladen.mockClear();
  terminGeloescht.mockClear();
  geladen.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

const EINSATZ_MAX = { id: 'a1', companyId: 'perl', date: MITTWOCH, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string };

describe('Einsatzplanung — Seite (Runde 4, Auftrag 4.1)', () => {
  it('heißt „Einsatzplanung“, mit Umschalter „Woche | Monat | Tag“ statt der Reiter', async () => {
    zeige();
    expect(await screen.findByRole('heading', { level: 1, name: 'Einsatzplanung' })).toBeInTheDocument();
    // Gegenprobe: der alte Titel steht nicht mehr da.
    expect(screen.queryByRole('heading', { name: 'Wochenplan' })).toBeNull();
    const wahl = within(screen.getByRole('group', { name: 'Zeitraum' }));
    expect(wahl.getByRole('button', { name: 'Woche' })).toHaveAttribute('aria-pressed', 'true');
    // „Tag“ führt an die bisherige Adresse von „Tag planen“.
    await userEvent.click(wahl.getByRole('button', { name: 'Tag' }));
    expect(gefahren.zu).toBe('/assignments/tag');
  });

  it('nutzt die volle Inhaltsbreite — nur die Einsatzplanung, nicht die Team-Woche', async () => {
    const { container } = zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(container.querySelector('.einsatzplanung')).not.toBeNull();
  });

  it('sagt in der Hilfe, dass der Tageskopf das Seitenfenster „Tag“ öffnet', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(await screen.findByText(/Kopf eines Tages öffnet das Seitenfenster\s+„Tag“/)).toBeInTheDocument();
    // Seit V11 steht auch die Beschreibung der Seite hier statt unter dem Titel.
    expect(screen.getByText('Wer ist wann auf welcher Baustelle?')).toBeInTheDocument();
    expect(screen.getByText(/zeigt Einsätze, nicht gebuchte Zeiten/)).toBeInTheDocument();
  });
});

describe('Wochenplan — wer ist wo', () => {
  it('zeigt eine Zeile je Mitarbeiter und sieben Tage', async () => {
    zeige();
    expect(await screen.findByRole('row', { name: /Max Mustermann/ })).toBeInTheDocument();
    expect(tabelle().getByRole('row', { name: /Erna Beispiel/ })).toBeInTheDocument();
    // Kopfzeile plus zwei Mitarbeiter.
    expect(tabelle().getAllByRole('row')).toHaveLength(3);
  });

  it('teilt die Breite fest auf: Namensspalte fest, Werktage gleich, Sa/So schmal, solange dort nichts steht', async () => {
    /**
     * Prüflauf 25.09.2026, P4-01: im automatischen Tabellenlayout nahm ein
     * Tag mit langem Kundennamen die ganze Breite. jsdom rechnet kein Layout
     * — geprüft wird, was das Layout festlegt: die Spalten aus `<colgroup>`
     * und die Mindestbreite nach der Zahl der breiten Tage (Auftrag 4.2).
     */
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const tab = screen.getByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(tab.className).toBe('wp-raster-5');
    const spalten = Array.from(tab.querySelectorAll('col')).map((c) => c.className);
    expect(spalten).toEqual([
      'wp-spalte-name',
      ...Array(5).fill('wp-spalte-tag'),
      'wp-spalte-schmal',
      'wp-spalte-schmal',
    ]);
  });

  it('… ein Notdienst am Samstag und ein Termin am Sonntag machen die Spalte breit (Abnahme 4.9)', async () => {
    einsaetze = [{ ...EINSATZ_MAX, id: 'not', date: '2026-09-05' }];
    termineDerWoche = [
      { id: 't-so', companyId: 'perl', art: 'Besichtigung', datum: '2026-09-06', projectNumber: null, customerId: 'k', teilnehmer: [], ortName: 'Familie Huber' },
    ];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const tab = screen.getByRole('table', { name: 'Wochenplan als Tabelle' });
    await waitFor(() => expect(tab.className).toBe('wp-raster-7'));
    expect(Array.from(tab.querySelectorAll('col')).every((c, i) => i === 0 || c.className === 'wp-spalte-tag')).toBe(true);
    expect(within(tabelle().getByRole('row', { name: /Max Mustermann/ })).getByText('Familie Huber')).toBeInTheDocument();
  });

  it('setzt die Baustelle in die Zelle des eingeteilten Tages — eine leere Zelle ist leer', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(within(zeile).getByText('Familie Huber')).toBeInTheDocument();
    // Und die Nummer: ein Kunde kann zwei Baustellen haben (Launch-Check 25.09.2026).
    expect(within(zeile).getByText('2026-042')).toBeInTheDocument();
    // Erna ist an dem Tag frei — kein Kasten „frei“ mehr, aber ein Knopf, der es sagt.
    const andere = tabelle().getByRole('row', { name: /Erna Beispiel/ });
    expect(within(andere).queryByText('frei')).toBeNull();
    expect(within(andere).getByRole('button', { name: 'Erna Beispiel, Mittwoch 02.09.: frei – Einsatz planen' })).toBeInTheDocument();
  });

  /*
    ERST MIT DEN EINSÄTZEN (Analyse 10.10.2026): vorher stand beim Laden
    „Keine aktiven Mitarbeiter im Außendienst“, dann „2 frei“ an jedem Tag,
    Augenblicke später die richtige Zahl.
  */
  it('rechnet „frei“ erst, wenn die Einsätze der Woche da sind', async () => {
    einsaetze = [EINSATZ_MAX];
    einsaetzeHalten = true;
    try {
      zeige();
      await waitFor(() => expect(geladen.length).toBeGreaterThan(0));
      expect(screen.queryByText(/\d frei/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Keine aktiven Mitarbeiter/)).not.toBeInTheDocument();
      await act(async () => einsaetzeSenden());
      await screen.findByRole('row', { name: /Max Mustermann/ });
      expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('1 frei');
    } finally {
      einsaetzeHalten = false;
    }
  });

  it('zaehlt, wie viele an einem Tag frei sind', async () => {
    /**
     * DIE ZAHL, WEGEN DER ES DIESES BRETT GIBT. „Wer ist Donnerstag frei"
     * war bisher nur zu beantworten, indem man sich durch sieben Tage
     * klickte und sich die Namen merkte.
     */
    einsaetze = [EINSATZ_MAX];
    zeige();
    // Am Mittwoch ist einer von zweien eingeteilt, am Montag keiner.
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('1 frei');
    expect(kopf(/Montag 31\.08\./)).toHaveTextContent('2 frei');
  });

  it('zaehlt am Wochenende niemanden als frei (Prüflauf 24.09.2026, D15)', async () => {
    // Samstag „2 frei" las sich, als stünden zwei Leute zur Verfügung — es
    // ist aber schlicht niemand im Dienst.
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(kopf(/Samstag 05\.09\./)).not.toHaveTextContent('frei');
  });

  it('zeigt genehmigten Urlaub und zaehlt ihn NICHT als frei', async () => {
    // Wer frei hat, ist nicht verfuegbar, sondern abwesend. Ihn als frei zu
    // zaehlen hiesse, die Planung auf eine Zahl zu stuetzen, die luegt.
    abwesend = [{ userId: 'u2', von: '2026-08-31', bis: '2026-09-04', grund: 'Urlaub', zeiten: null }];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Erna Beispiel/ });
    expect(within(zeile).getAllByText('Urlaub').length).toBeGreaterThan(0);
    // Der graue Block: Wort, Silbentrennung, kein Knopf (die Zelle plant trotzdem).
    expect(within(zeile).getAllByText('Urlaub')[0].className).toBe('eintrag-weg schraffur');
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('1 frei');
  });
});

/*
  PLANEN IM SEITENFENSTER (Linie „Lot“, E2). Ein Tipp öffnet das Fenster mit
  demselben Formular wie „Tag planen“ — Tag und Baustelle bzw. Person schon
  gewählt. Geschützt bleibt, was die alten Tests schützten: die Übergabe von
  Tag und Baustelle, und dass eine freie Zelle KEINE Baustelle rät.
*/
describe('Wochenplan — planen im Seitenfenster', () => {
  it('ein Einsatz öffnet sich mit Tag UND Baustelle — zum Bearbeiten', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ }));
    expect(screen.getByRole('dialog', { name: 'Einsatz bearbeiten' })).toBeInTheDocument();
    // „Tag ansehen“: das Feld zeigt einen anderen Tag, es verschiebt nicht (D4-A10).
    expect(fenster().getByRole('combobox', { name: 'Tag ansehen' })).toHaveValue(MITTWOCH);
    await waitFor(() => expect(fenster().getByRole('combobox', { name: /Baustelle/ })).toHaveValue('2026-042'));
    await waitFor(() => expect(fenster().getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    // Im Fenster, nicht mehr woanders hin.
    expect(gefahren.zu).toBeNull();
  });

  it('eine leere Zelle öffnet sich mit Tag und Person — ohne eine Baustelle zu raten', async () => {
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(within(zeile).getByRole('button', { name: /Mittwoch 02\.09\.: frei – Einsatz planen/ }));
    expect(screen.getByRole('dialog', { name: 'Einsatz planen' })).toBeInTheDocument();
    expect(fenster().getByRole('combobox', { name: 'Tag' })).toHaveValue(MITTWOCH);
    expect(fenster().getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked();
    expect(fenster().getByRole('checkbox', { name: /^Erna Beispiel/ })).not.toBeChecked();
    expect(await fenster().findByRole('combobox', { name: /Baustelle/ })).toHaveValue('');
  });

  it('auch eine Zelle mit grauem Block plant — das Fenster warnt wie bisher', async () => {
    abwesend = [{ userId: 'u2', von: MITTWOCH, bis: MITTWOCH, grund: 'Urlaub', zeiten: null }];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Erna Beispiel/ });
    await userEvent.click(within(zeile).getByRole('button', { name: 'Erna Beispiel, Mittwoch 02.09.: Urlaub – Einsatz planen' }));
    expect(fenster().getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();
    expect(fenster().getByText(/an diesem Tag abwesend/)).toBeInTheDocument();
  });

  it('speichert über dieselbe Funktion wie „Tag planen“ — mit der vorgewählten Person', async () => {
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(within(zeile).getByRole('button', { name: /Mittwoch 02\.09\.: frei – Einsatz planen/ }));
    await userEvent.selectOptions(await fenster().findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(fenster().getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    const [, datum, baustelle, zeilen] = speichere.mock.calls[0];
    expect(datum).toBe(MITTWOCH);
    expect(baustelle).toBe('2026-042');
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]).toMatchObject({ userId: 'u1', projectNumber: '2026-042' });
    // Gespeichert — das Fenster geht zu, der Plan steht dahinter.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('übernimmt eine vorhandene Planung, bevor gespeichert werden kann (kein stilles Überschreiben)', async () => {
    einsaetze = [
      { id: 'a1', companyId: 'perl', date: MITTWOCH, projectNumber: '2026-042', userId: 'u2', userName: 'Erna Beispiel', comment: 'Bad' },
    ] as (Assignment & { id: string })[];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(within(zeile).getByRole('button', { name: /Mittwoch 02\.09\.: frei – Einsatz planen/ }));
    await userEvent.selectOptions(await fenster().findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    // Erna stand schon dort — sie bleibt, Max kommt dazu.
    await waitFor(() => expect(fenster().getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked());
    expect(fenster().getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked();
    expect(fenster().getByLabelText('Kommentar / Aufgabe')).toHaveValue('Bad');
  });

  it('löscht einen Einsatz im Fenster erst nach der Rückfrage', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ }));
    await userEvent.click(fenster().getByRole('button', { name: 'Einsatz von Max Mustermann löschen' }));
    // Gegenprobe: Abbrechen löscht nichts.
    const frage = fenster().getByRole('alertdialog', { name: 'Einsatz löschen?' });
    expect(frage).toHaveTextContent('Der Einsatz von Max Mustermann am Mi., 02.09.2026 wird entfernt.');
    await userEvent.click(within(frage).getByRole('button', { name: 'Abbrechen' }));
    expect(loesche).not.toHaveBeenCalled();
    await userEvent.click(fenster().getByRole('button', { name: 'Einsatz von Max Mustermann löschen' }));
    await userEvent.click(within(fenster().getByRole('alertdialog')).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(loesche).toHaveBeenCalledWith('a1'));
  });

  it('der Termin-Hinweis steht im Fenster direkt unter der Baustelle (Auftrag 4.6)', async () => {
    // Samstag: Hinweis „Wochenende“ und eine Lieferung auf derselben Baustelle.
    einsaetze = [{ ...EINSATZ_MAX, date: '2026-09-05' }];
    termineDerWoche = [{ id: 't1', companyId: 'perl', art: 'Lieferung', datum: '2026-09-05', zeitVon: '08:00', zeitBis: '10:00', projectNumber: '2026-042', teilnehmer: [], ortName: 'Familie Huber' }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(await tabelle().findByRole('button', { name: /Familie Huber \(2026-042\) am 05\.09/ }));
    const termin = await fenster().findByText(/Am selben Tag auf dieser Baustelle:/);
    const wochenende = fenster().getByText(/Wochenende\. Einsatz ist/);
    // Vor dem Hinweis „Wochenende“ — in „Tag planen“ bleibt die Reihenfolge (AssignmentsView.test).
    expect(termin.compareDocumentPosition(wochenende) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('„Einsatz planen“ im Kopf öffnet das Fenster für heute', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getAllByRole('button', { name: 'Einsatz planen' })[0]);
    expect(fenster().getByRole('combobox', { name: 'Tag' })).toHaveValue(MITTWOCH);
  });

  it('die Team-Woche hat kein „Einsatz planen“', async () => {
    render(<MemoryRouter><WochenplanView nurLesen /></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Team-Woche' });
    expect(screen.queryByRole('button', { name: 'Einsatz planen' })).toBeNull();
  });
});

/*
  DER TAGESKOPF UND DAS SEITENFENSTER „TAG“ (Runde 4, Auftrag 4.3;
  Entscheidung R4-0, Frage 1): der Kopf öffnet den ganzen Tag im Fenster,
  „Tag planen“ ist von dort einen Tipp entfernt — mit Tag und, aus einem
  Einsatz heraus, Baustelle, wie vorher.
*/
describe('Einsatzplanung — Seitenfenster „Tag“', () => {
  it('der Kopf öffnet das Seitenfenster „Tag“; „In ‚Tag‘ öffnen“ führt nach „Tag planen“ mit dem Tag', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(kopf(/Mittwoch 02\.09\./));
    expect(gefahren.zu).toBeNull();
    const tag = within(screen.getByRole('dialog', { name: 'Mittwoch, 02.09.' }));
    expect(tag.getByText('KW 36')).toBeInTheDocument();
    await userEvent.click(tag.getByRole('button', { name: 'In „Tag“ öffnen' }));
    expect(gefahren.zu).toBe('/assignments/tag');
    expect(gefahren.zustand).toEqual({ datum: MITTWOCH, projectNumber: undefined });
  });

  it('… und aus dem Einsatz heraus über „Ganzen Tag ansehen“, mit Tag und Baustelle', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ }));
    await userEvent.click(fenster().getByRole('button', { name: 'Ganzen Tag ansehen' }));
    const tag = within(screen.getByRole('dialog', { name: 'Mittwoch, 02.09.' }));
    await userEvent.click(tag.getByRole('button', { name: 'In „Tag“ öffnen' }));
    expect(gefahren.zu).toBe('/assignments/tag');
    expect(gefahren.zustand).toEqual({ datum: MITTWOCH, projectNumber: '2026-042' });
  });

  it('zeigt Termine, Einsätze je Baustelle, wer frei ist und wer fehlt — und plant von dort', async () => {
    leute = [mk('u1', 'Max Mustermann'), mk('u2', 'Erna Beispiel'), mk('u3', 'Otto Beispiel')];
    einsaetze = [EINSATZ_MAX];
    abwesend = [{ userId: 'u3', von: MITTWOCH, bis: MITTWOCH, grund: 'Urlaub', zeiten: null }];
    termineDerWoche = [
      { id: 't1', companyId: 'perl', art: 'Lieferung', datum: MITTWOCH, zeitVon: '08:00', zeitBis: '10:00', projectNumber: '2026-042', teilnehmer: [], ortName: 'Familie Huber' },
    ];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(kopf(/Mittwoch 02\.09\./));
    const tag = within(screen.getByRole('dialog', { name: 'Mittwoch, 02.09.' }));
    const termine = within(tag.getByRole('region', { name: 'Termine am Mi 02.09.' }));
    expect(termine.getByRole('button', { name: '08:00–10:00 Lieferung (Aviso)' })).toBeInTheDocument();
    // Die Lieferung hat jemanden auf der Baustelle — kein „niemand dort“.
    expect(termine.queryByText('niemand dort')).toBeNull();
    const einsaetzeAmTag = within(tag.getByRole('region', { name: 'Einsätze' }));
    expect(einsaetzeAmTag.getByText('Max Mustermann')).toBeInTheDocument();
    expect(einsaetzeAmTag.getByText('2026-042')).toBeInTheDocument();
    // Ohne Uhrzeit steht keine da — „ganztags“ an jeder Zeile sagte nichts (D4-P9).
    expect(einsaetzeAmTag.queryByText(/ganztags/)).toBeNull();
    expect(einsaetzeAmTag.getByText('Am selben Tag: Lieferung (Aviso) · 08:00–10:00')).toBeInTheDocument();
    const frei = within(tag.getByRole('region', { name: 'Frei' }));
    expect(frei.getByText('Erna Beispiel')).toBeInTheDocument();
    expect(frei.getByText('abwesend: Urlaub')).toBeInTheDocument();
    // „Einsatz planen“ an der freien Person: Fenster mit Tag und Person.
    await userEvent.click(frei.getByRole('button', { name: 'Erna Beispiel am Mi 02.09. einteilen' }));
    expect(screen.getByRole('dialog', { name: 'Einsatz planen' })).toBeInTheDocument();
    expect(fenster().getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();
  });

  it('die Zeile der Baustelle öffnet dasselbe Fenster wie der Block im Raster', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(kopf(/Mittwoch 02\.09\./));
    await userEvent.click(fenster().getByRole('button', { name: 'Familie Huber 2026-042' }));
    expect(screen.getByRole('dialog', { name: 'Einsatz bearbeiten' })).toBeInTheDocument();
    await waitFor(() => expect(fenster().getByRole('combobox', { name: /Baustelle/ })).toHaveValue('2026-042'));
  });

  it('am Wochenende heißt es „Ohne Einsatz“, nicht „Frei“', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(kopf(/Samstag 05\.09\./));
    expect(fenster().getByRole('heading', { name: 'Ohne Einsatz' })).toBeInTheDocument();
    expect(fenster().getByText('Keine Termine an diesem Tag.')).toBeInTheDocument();
    expect(fenster().getByText('Noch kein Einsatz an diesem Tag.')).toBeInTheDocument();
  });
});

describe('Materialbereitschaft je Einsatz (M04b, E13)', () => {
  /* Eine Liste am Mittwoch: 5 geplant, 2 frei vor ihr — es fehlen 3. */
  const LISTE = {
    heute: MITTWOCH,
    listen: [{
      id: 'l1', datum: MITTWOCH, baustelle: '2026-042', freiVor: new Map([['m1', 2]]),
      positionen: [{ id: 'p1', materialId: 'm1', menge: 5, gebucht: false }],
    }],
    lagerartikel: new Map([['m1', true]]),
    zulauf: new Map(),
    fuer: null,
  };
  afterEach(() => {
    deckungDerWoche = { heute: MITTWOCH, listen: [], lagerartikel: new Map(), zulauf: new Map(), fuer: null };
    authWert.company = { id: 'perl', name: 'Perl Installationen' };
  });

  it('fragt einmal für die Woche und zeigt den Zustand am Einsatz und im Seitenfenster „Tag“ — mit Text', async () => {
    einsaetze = [EINSATZ_MAX];
    deckungDerWoche = LISTE;
    deckungGefragt.mockClear();
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(deckungGefragt).toHaveBeenCalledWith('2026-08-31', '2026-09-06');
    const block = await tabelle().findByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09.*Material fehlt: 1 Position/ });
    expect(block).toHaveTextContent('Material fehlt: 1 Position');
    await userEvent.click(kopf(/Mittwoch 02\.09\./));
    const tag = within(screen.getByRole('dialog', { name: 'Mittwoch, 02.09.' }));
    expect(tag.getByText('Material fehlt bei 1 Einsatz')).toBeInTheDocument();
    expect(within(tag.getByRole('region', { name: 'Einsätze' })).getByText('Material fehlt: 1 Position')).toBeInTheDocument();
  });

  it('Gegenprobe: mit abgeschalteter Materialbereitschaft wird nicht gefragt und steht nichts da', async () => {
    einsaetze = [EINSATZ_MAX];
    deckungDerWoche = LISTE;
    deckungGefragt.mockClear();
    authWert.company = { id: 'perl', name: 'Perl Installationen', modules: { 'material.materialbereitschaft': false } } as typeof authWert.company;
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await tabelle().findByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ });
    expect(deckungGefragt).not.toHaveBeenCalled();
    expect(screen.queryByText(/Material fehlt/)).toBeNull();
  });

  it('kommt die Antwort nicht, sagt die Seite es — statt „bereit“ zu raten', async () => {
    einsaetze = [EINSATZ_MAX];
    deckungDerWoche = new Error('kein Netz');
    zeige();
    expect(await screen.findByText(/Die Materialbereitschaft konnte nicht geladen werden/)).toBeInTheDocument();
    expect(screen.queryByText(/Material bereit/)).toBeNull();
  });
});

describe('Wochenplan — zwei Baustellen desselben Kunden (Design-Überarbeitung, Punkt 7)', () => {
  /**
   * Ein Kunde kann mehrere Baustellen haben. Stünde auf der Karte nur der
   * Name, sähen zwei Einsätze bei „Familie Huber" gleich aus — welcher ins
   * Haus und welcher in die Wohnung geht, wüsste niemand.
   */
  beforeEach(() => {
    BAUSTELLEN.push({
      id: 'p2', companyId: 'perl', projectNumber: 'PR-187', customerName: 'Familie Huber', status: 'Aktiv',
    } as Project);
    einsaetze = [
      { id: 'a1', companyId: 'perl', date: MITTWOCH, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' },
      { id: 'a2', companyId: 'perl', date: MITTWOCH, projectNumber: 'PR-187', userId: 'u1', userName: 'Max Mustermann' },
    ] as (Assignment & { id: string })[];
  });
  afterEach(() => {
    BAUSTELLEN.splice(1);
  });

  it('nennt im Raster an jedem Block Kunde UND Nummer', async () => {
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    const karten = within(zeile).getAllByRole('button', { name: /Familie Huber .* am 02\.09/ });
    expect(karten).toHaveLength(2);
    // Ab 1.200 px trägt der Fuß die Nummer; darunter blendet er sich aus, und die Zeile davor sagt es (N-D4-2) — jsdom sieht beide.
    expect(karten.map((k) => k.querySelector('.e-nr')?.textContent).sort()).toEqual(['2026-042', 'PR-187']);
    expect(karten.map((k) => k.querySelector('.e-zeile')?.textContent).sort()).toEqual(['2026-042', 'PR-187']);
    expect(karten.every((k) => k.querySelector('.e-zeile')?.classList.contains('lg:hidden'))).toBe(true);
  });

  /*
    AUCH FÜR DIE VORLESEHILFE ZWEI VERSCHIEDENE BLÖCKE — mit Nummer, seit
    Runde 4 auch mit der Person (Auftrag Abschnitt 8: Person, Tag, Zustand).
  */
  it('gibt beiden Blöcken verschiedene zugängliche Namen — mit der Nummer und der Person', async () => {
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(
      within(zeile).getByRole('button', { name: /^Familie Huber \(2026-042\) am 02\.09\.? bearbeiten – Max Mustermann$/ }),
    ).toBeInTheDocument();
    expect(
      within(zeile).getByRole('button', { name: /^Familie Huber \(PR-187\) am 02\.09\.? bearbeiten – Max Mustermann$/ }),
    ).toBeInTheDocument();
    expect(liste().getByRole('button', { name: /^Familie Huber \(2026-042\) am/ })).toBeInTheDocument();
    expect(liste().getByRole('button', { name: /^Familie Huber \(PR-187\) am/ })).toBeInTheDocument();
  });

  it('nennt in der Tagesliste am Handy an jedem Block Kunde UND Nummer', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const karten = liste().getAllByRole('button', { name: /Familie Huber .* am 02\.09/ });
    expect(karten).toHaveLength(2);
    expect(karten.some((k) => k.textContent?.includes('2026-042'))).toBe(true);
    expect(karten.some((k) => k.textContent?.includes('PR-187'))).toBe(true);
  });
});

describe('Wochenplan — Woche wechseln', () => {
  it('hat Blätterpfeile mit vollem Ziel, ohne Rahmen, als Zeichen wie die Navigation (E74)', async () => {
    /**
     * 48 × 48 px wie die Monatspfeile im Kalender — `min-h-touch` bringt
     * `IconButton` mit. jsdom misst nicht; geprüft wird, dass die Klassen da
     * sind. Gegenprobe: der gerahmte Zweitknopf mit „‹“ (E72) ist rot.
     */
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    for (const name of ['Woche zurück', 'Woche vor']) {
      const pfeil = screen.getByRole('button', { name });
      expect(pfeil.className).toMatch(/(^|\s)min-h-touch(\s|$)/);
      expect(pfeil.className).toMatch(/(^|\s)min-w-touch(\s|$)/);
      expect(pfeil.className).not.toMatch(/(^|\s)border(\s|$)/);
      expect(pfeil).toHaveAttribute('title', name);
      expect(pfeil.querySelector('svg')).not.toBeNull();
      expect(pfeil).toHaveTextContent(/^$/);
    }
  });

  it('geht eine Woche vor und wieder zurueck', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });

    await userEvent.click(screen.getByRole('button', { name: 'Woche vor' }));
    await waitFor(() => expect(kopf(/Montag 07\.09\./)).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: 'Zurück zu dieser Woche' }));
    await waitFor(() => expect(kopf(/Montag 31\.08\./)).toBeInTheDocument());
  });
});

/*
  DIE ADRESSE (Runde 4): `?woche=2026-W38&tag=2026-09-16` zeigt diese Woche
  mit markiertem Tag; ohne die Angaben ist alles wie vorher.
*/
describe('Einsatzplanung — Woche und Tag aus der Adresse', () => {
  it('öffnet die Woche aus `?woche=` und markiert den Tag aus `?tag=`', async () => {
    zeige('/assignments/woche?woche=2026-W38&tag=2026-09-16');
    await screen.findByRole('row', { name: /Max Mustermann/ });
    // Die Woche nennt der Kopf der Planung — das Schriftfeld gibt es seit E88 nicht mehr.
    expect(screen.getAllByText(/^KW 38/)).toHaveLength(1);
    expect(kopf(/Mittwoch 16\.09\./).closest('th')!.className).toBe('wp-kopf-markiert');
    // Gegenprobe: die übrigen Tage sind nicht markiert.
    expect(kopf(/Dienstag 15\.09\./).closest('th')!.className).toBe('wp-kopf');
  });

  it('blättern nimmt Woche und Markierung aus der Adresse', async () => {
    zeige('/assignments/woche?woche=2026-W38&tag=2026-09-16');
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getByRole('button', { name: 'Woche vor' }));
    await waitFor(() => expect(screen.getByLabelText('Adresse')).toHaveTextContent(/^$/));
    // Die Woche nennt der Kopf der Planung — das Schriftfeld gibt es seit E88 nicht mehr.
    expect(screen.getAllByText(/^KW 39/)).toHaveLength(1);
  });

  it('eine kaputte Woche in der Adresse zeigt die laufende', async () => {
    zeige('/assignments/woche?woche=2026-W99');
    await screen.findByRole('row', { name: /Max Mustermann/ });
    // Die Woche nennt der Kopf der Planung — das Schriftfeld gibt es seit E88 nicht mehr.
    expect(screen.getAllByText(/^KW 36/)).toHaveLength(1);
  });
});

describe('Wochenplan — die Tagesliste am Handy (Auftrag 4.7)', () => {
  /**
   * SIEBEN SPALTEN AUF 390 px SIND KEINE TABELLE, sondern ein Guckloch. Am
   * Handy stehen die Tage als Leiste, darunter der gewählte Tag: Termine,
   * dann je Einstufung die Personen mit ihren Blöcken.
   */
  it('zeigt den heutigen Tag mit den Personen und ihren Einsätzen', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(liste().getByRole('button', { name: /^Mittwoch 02\.09\./ })).toHaveAttribute('aria-pressed', 'true');
    expect(liste().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09\. bearbeiten – Max Mustermann/ })).toBeInTheDocument();
  });

  it('wer frei ist, trägt „frei“ und „Einplanen“ — mit dem Tag gewählt', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    // Max ist eingeteilt, Erna frei.
    expect(liste().queryByRole('button', { name: 'Max Mustermann am 02.09. einteilen' })).toBeNull();
    await userEvent.click(liste().getByRole('button', { name: 'Erna Beispiel am 02.09. einteilen' }));
    expect(within(screen.getByRole('dialog', { name: 'Einsatz planen' })).getByRole('combobox', { name: 'Tag' })).toHaveValue(MITTWOCH);
    expect(fenster().getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();
    expect(gefahren.zu).toBeNull();
  });

  it('nennt die Abwesenheit beim Namen', async () => {
    abwesend = [{ userId: 'u2', von: '2026-08-31', bis: '2026-09-04', grund: 'Urlaub', zeiten: null }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(liste().getByText('Urlaub')).toBeInTheDocument();
    expect(liste().queryByRole('button', { name: 'Erna Beispiel am 02.09. einteilen' })).toBeNull();
  });

  it('wechselt den Tag über die Leiste; die Punkte sagen Termine und Lieferung ohne Annahme', async () => {
    termineDerWoche = [
      { id: 't1', companyId: 'perl', art: 'Lieferung', datum: '2026-09-03', zeitVon: '08:00', zeitBis: '10:00', projectNumber: '2026-042', teilnehmer: [], ortName: 'Familie Huber' },
    ];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const donnerstag = await liste().findByRole('button', { name: 'Donnerstag 03.09., 1 Termin, Lieferung ohne Annahme' });
    await userEvent.click(donnerstag);
    expect(donnerstag).toHaveAttribute('aria-pressed', 'true');
    expect(liste().getByText('niemand dort')).toBeInTheDocument();
    await userEvent.click(liste().getByRole('button', { name: /08:00–10:00 Lieferung/ }));
    expect(screen.getByRole('dialog', { name: 'Termin ändern' })).toBeInTheDocument();
  });

  it('„Ganzen Tag ansehen“ öffnet das Seitenfenster „Tag“ — dort die Baustellen mit ihren Leuten', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(liste().getByRole('button', { name: 'Ganzen Tag ansehen' }));
    expect(within(screen.getByRole('dialog', { name: 'Mittwoch, 02.09.' })).getByText(/Max Mustermann/)).toBeInTheDocument();
  });
});

/**
 * ZEITAUSGLEICH, KRANKENSTAND, BETRIEBSURLAUB im Wochenplan.
 *
 * Gewünscht: der Betriebsurlaub sperrt den Plan für alle als grauer Block;
 * die Planung sieht den Grund („ZA – 4 Std.", „Urlaub"), Kollegen nur
 * „abwesend". Wer den Grund bekommt, entscheidet die Datenbank — hier wird
 * geprüft, dass die Ansicht zeigt, was sie bekommt, und richtig zählt.
 */
describe('Wochenplan — Abwesenheiten mit Grund', () => {
  it('stundenweiser ZA: steht in der Zelle, der Mitarbeiter bleibt einplanbar', async () => {
    abwesend = [{ userId: 'u2', von: MITTWOCH, bis: MITTWOCH, grund: 'ZA', zeiten: '13:00–17:00' }];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Erna Beispiel/ });
    expect(within(zeile).getByText('ZA 13:00–17:00')).toBeInTheDocument();
    // Beide frei: vormittags ist Erna da.
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('2 frei');
  });

  it('ganztägig abwesend ohne Grund heißt „abwesend“ — und zählt nicht als frei', async () => {
    // So sieht die Projektleitung einen Krankenstand.
    abwesend = [{ userId: 'u2', von: MITTWOCH, bis: MITTWOCH, grund: null, zeiten: null }];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Erna Beispiel/ });
    expect(within(zeile).getByText('abwesend')).toBeInTheDocument();
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('1 frei');
  });

  it('Betriebsurlaub: grauer Block für alle, niemand frei — außer wer eingeteilt ist', async () => {
    betriebsurlaube = [{ id: 'b1', von: MITTWOCH, bis: MITTWOCH, bezeichnung: 'Betriebsurlaub' }];
    einsaetze = [EINSATZ_MAX];
    zeige();
    const erna = await screen.findByRole('row', { name: /Erna Beispiel/ });
    expect(within(erna).getByText('Betriebsurlaub')).toBeInTheDocument();
    const max = screen.getByRole('row', { name: /Max Mustermann/ });
    expect(within(max).getAllByText('Familie Huber').length).toBeGreaterThan(0);
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('Betriebsurlaub');
    expect(kopf(/Mittwoch 02\.09\./)).not.toHaveTextContent('frei');
    expect(liste().queryByRole('button', { name: 'Erna Beispiel am 02.09. einteilen' })).toBeNull();
  });

  /*
    AUSGENOMMEN (gewünscht am 24.09.2026): wer beim Betriebsurlaub
    ausgenommen ist, arbeitet — er ist frei und einteilbar, die anderen
    haben weiter den grauen Block.
  */
  it('Betriebsurlaub mit Ausnahme: der Ausgenommene ist frei und einteilbar', async () => {
    betriebsurlaube = [{ id: 'b1', von: MITTWOCH, bis: MITTWOCH, bezeichnung: 'Betriebsurlaub', ausgenommen: ['u2'] }];
    zeige();
    const erna = await screen.findByRole('row', { name: /Erna Beispiel/ });
    expect(within(erna).queryByText('Betriebsurlaub')).not.toBeInTheDocument();
    const max = screen.getByRole('row', { name: /Max Mustermann/ });
    expect(within(max).getByText('Betriebsurlaub')).toBeInTheDocument();
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('Betriebsurlaub · 1 frei');
    expect(liste().getByRole('button', { name: 'Erna Beispiel am 02.09. einteilen' })).toBeInTheDocument();
    expect(liste().queryByRole('button', { name: 'Max Mustermann am 02.09. einteilen' })).toBeNull();
  });
});

/*
  TESTBERICHT 30.09.2026, M33 — eine Krankmeldung verdrängt den Einsatz
  nicht mehr: er steht mit „fehlt“ da, und ist niemand mehr dort,
  „Unbesetzt“.
*/
describe('Wochenplan — eingeteilt und krank (M33)', () => {
  const MI = '2026-09-02';

  it('der Einsatz bleibt sichtbar: im Raster „fehlt: Krank“, im Fenster „Unbesetzt — fehlt: Erna (Krank)“', async () => {
    einsaetze = [{ id: 'e1', companyId: 'perl', date: MI, projectNumber: BAUSTELLEN[0].projectNumber, userId: 'u2', userName: 'Erna Beispiel' }];
    abwesend = [{ userId: 'u2', von: MI, bis: MI, grund: 'Krank', zeiten: null }];
    zeige();
    const erna = await screen.findByRole('row', { name: /Erna Beispiel/ });
    const block = within(erna).getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09\. bearbeiten – Erna Beispiel, eingeteilt, fehlt: Krank/ });
    expect(block).toHaveTextContent('Familie Huberfehlt: Krank');
    await userEvent.click(kopf(/Mittwoch 02\.09\./));
    expect(fenster().getByText(/Unbesetzt — fehlt: Erna Beispiel \(Krank\)/)).toBeInTheDocument();
  });

  it('mit einem Zweiten vor Ort ist sie besetzt — es fehlt nur einer', async () => {
    einsaetze = [
      { id: 'e1', companyId: 'perl', date: MI, projectNumber: BAUSTELLEN[0].projectNumber, userId: 'u2', userName: 'Erna Beispiel' },
      { id: 'e2', companyId: 'perl', date: MI, projectNumber: BAUSTELLEN[0].projectNumber, userId: 'u1', userName: 'Max Mustermann' },
    ];
    abwesend = [{ userId: 'u2', von: MI, bis: MI, grund: 'Krank', zeiten: null }];
    zeige();
    await screen.findByRole('row', { name: /Erna Beispiel/ });
    await userEvent.click(kopf(/Mittwoch 02\.09\./));
    expect(fenster().getByText(/^fehlt: Erna Beispiel \(Krank\)/)).toBeInTheDocument();
    expect(fenster().queryByText(/Unbesetzt/)).toBeNull();
  });
});

/*
  TERMINE (Runde 4, Auftrag 4.4): keine eigene Zeile mehr. Ein Termin steht
  in der Zelle jedes Teilnehmers im Raster, als Zusatzzeile am Einsatz seiner
  Baustelle (nicht bei dem, der selbst teilnimmt), „N Termine“ im Kopf zählt
  alle; jeder ist anklickbar und öffnet „Termin ändern“.
*/
describe('Termine in der Einsatzplanung (Runde 4)', () => {
  const LIEFERUNG: Termin = {
    id: 't1', companyId: 'perl', art: 'Lieferung', datum: MITTWOCH, zeitVon: '08:00', zeitBis: '10:00',
    projectNumber: '2026-042', customerId: null, teilnehmer: ['u2'], ortName: 'Familie Huber',
  };

  it('stehen nicht mehr als eigene Zeile — sondern in der Zelle des Teilnehmers und am Einsatz der Baustelle', async () => {
    einsaetze = [EINSATZ_MAX, { ...EINSATZ_MAX, id: 'a2', userId: 'u2', userName: 'Erna Beispiel' }];
    termineDerWoche = [LIEFERUNG];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(tabelle().queryByRole('rowheader', { name: 'Termine' })).toBeNull();
    // Erna nimmt teil: der Termin-Eintrag in ihrer Zelle, keine Zusatzzeile in ihrem Block.
    const erna = tabelle().getByRole('row', { name: /Erna Beispiel/ });
    expect(await within(erna).findByRole('button', { name: /^Lieferung \(Aviso\) am 02\.09\., 08:00–10:00, Familie Huber – Erna Beispiel – Termin ändern$/ })).toBeInTheDocument();
    expect(within(erna).getByRole('button', { name: /bearbeiten – Erna Beispiel/ })).not.toHaveTextContent('Lieferung');
    // Max nimmt nicht teil, steht aber auf der Baustelle: die Zusatzzeile.
    const max = tabelle().getByRole('row', { name: /Max Mustermann/ });
    expect(within(max).getByRole('button', { name: /bearbeiten – Max Mustermann/ })).toHaveTextContent('Lieferung 08:00–10:00');
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('1 Termin');
  });

  it('ein Klick öffnet „Termin ändern“ mit demselben Formular — Löschen erst nach der Rückfrage', async () => {
    termineDerWoche = [LIEFERUNG];
    zeige();
    const erna = await screen.findByRole('row', { name: /Erna Beispiel/ });
    await userEvent.click(await within(erna).findByRole('button', { name: /Termin ändern$/ }));
    const fenster = screen.getByRole('dialog', { name: 'Termin ändern' });
    const dialog = within(fenster);
    expect(dialog.getByRole('combobox', { name: 'Art' })).toHaveValue('Lieferung');
    expect(dialog.getByLabelText('Zeitfenster von')).toHaveValue('08:00');
    // Seit U4 (15.11.2026) steht das Löschen im ⋯ des Fensters; die Rückfrage bleibt.
    await userEvent.click(handlung({ name: 'Termin löschen' }, fenster));
    const frage = screen.getByRole('dialog', { name: 'Termin löschen?' });
    // Gegenprobe: Abbrechen löscht nichts.
    await userEvent.click(within(frage).getByRole('button', { name: 'Abbrechen' }));
    expect(terminGeloescht).not.toHaveBeenCalled();
    await userEvent.click(handlung({ name: 'Termin löschen' }, fenster));
    termineGeladen.mockClear();
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Termin löschen?' })).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(terminGeloescht).toHaveBeenCalledWith('t1'));
    // Danach lädt die Seite die Termine mit derselben Abfrage neu.
    await waitFor(() => expect(termineGeladen).toHaveBeenCalled());
  });

  it('„Lieferung ohne Annahme“ im Kopf, wenn auf der Baustelle niemand eingeteilt ist — Gegenprobe mit Einsatz', async () => {
    termineDerWoche = [{ ...LIEFERUNG, teilnehmer: [] }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await waitFor(() => expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('Lieferung ohne Annahme'));
    expect(kopf(/Mittwoch 02\.09\./).querySelector('.kopf-warnung')).not.toBeNull();
  });

  it('Gegenprobe: mit einem Einsatz auf der Baustelle kein Hinweis', async () => {
    einsaetze = [EINSATZ_MAX];
    termineDerWoche = [{ ...LIEFERUNG, teilnehmer: [] }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await waitFor(() => expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('1 Termin'));
    expect(kopf(/Mittwoch 02\.09\./)).not.toHaveTextContent('ohne Annahme');
  });

  it('JEDER TERMIN DER WOCHE IST ERREICHBAR (Abnahme 4.9) — auch ohne Baustelle und mit Teilnehmern außerhalb des Rasters', async () => {
    einsaetze = [EINSATZ_MAX];
    termineDerWoche = [
      { ...LIEFERUNG, id: 'mit-teilnehmer', teilnehmer: ['u2'] },
      { ...LIEFERUNG, id: 'nur-baustelle', datum: '2026-09-01', teilnehmer: [], art: 'Abnahme', zeitVon: null, zeitBis: null },
      { id: 'ohne-baustelle', companyId: 'perl', art: 'Besichtigung', datum: '2026-09-03', zeitVon: '14:00', zeitBis: '15:00', customerId: 'k1', projectNumber: null, teilnehmer: [], ortName: 'Familie Ortner' },
      { id: 'buero', companyId: 'perl', art: 'Behörde', datum: '2026-09-04', projectNumber: null, customerId: 'k2', teilnehmer: ['buero-uid'], ortName: 'Magistrat' },
    ] as Termin[];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await waitFor(() => expect(kopf(/Freitag 04\.09\./)).toHaveTextContent('1 Termin'));
    for (const t of termineDerWoche) {
      const tag = new Date(`${t.datum}T00:00:00`);
      const wochentag = tag.toLocaleDateString('de-AT', { weekday: 'long' });
      const datum = tag.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' });
      // Über den Kopf: „N Termine“ zählt ihn, das Seitenfenster „Tag“ führt ihn auf.
      expect(kopf(new RegExp(`${wochentag} ${datum.replace(/\./g, '\\.')}`)), t.id).toHaveTextContent(/\d Termine?/);
      await userEvent.click(kopf(new RegExp(`${wochentag} ${datum.replace(/\./g, '\\.')}`)));
      const zeile = within(screen.getByRole('region', { name: /^Termine am / }))
        .getAllByRole('button')
        .find((b) => b.getAttribute('aria-label') !== 'Termin anlegen')!;
      await userEvent.click(zeile);
      expect(within(screen.getByRole('dialog', { name: 'Termin ändern' })).getByRole('combobox', { name: 'Art' }), t.id).toHaveValue(t.art);
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Termin ändern' })).getByRole('button', { name: 'Abbrechen' }));
    }
  });

  it('in der Sicht nach Baustellen stehen die Termine der Baustelle am Tag', async () => {
    einsaetze = [EINSATZ_MAX];
    termineDerWoche = [{ ...LIEFERUNG, teilnehmer: [] }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getByRole('button', { name: 'Baustellen' }));
    const raster = within(screen.getByRole('table', { name: 'Wochenplan nach Baustellen' }));
    const kachel = await raster.findByRole('button', { name: /^Lieferung \(Aviso\) am 02\.09\..*Familie Huber – Termin ändern$/ });
    // Die Zeile heißt schon „Familie Huber“ — die Kachel nennt sie nicht noch einmal, Vorlesetext und `title` schon (D4-T12).
    expect(kachel).not.toHaveTextContent('Familie Huber');
    expect(kachel.title).toContain('Familie Huber');
  });

  it('… in der Sicht nach Personen nennt die Kachel die Baustelle weiter', async () => {
    einsaetze = [EINSATZ_MAX];
    termineDerWoche = [{ ...LIEFERUNG, teilnehmer: ['u1'] }];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(await within(zeile).findByRole('button', { name: /^Lieferung \(Aviso\) am 02\.09\./ })).toHaveTextContent('Familie Huber');
  });
});

/*
  TERMIN ANLEGEN IM SEITENKOPF (20.10.2026). Vorher fand man den Weg am
  Schreibtisch nur über den Kopf eines Tages, im Monat gar nicht. Jetzt
  steht „Termin anlegen“ im ⋯ des Seitenkopfs — mit dem Tag vorbelegt wie
  „Einsatz planen“, mit demselben Fenster und Formular wie „Termin ändern“.
*/
describe('Termin anlegen aus dem Seitenkopf (20.10.2026)', () => {
  const termine = termineDb;
  const menue = () => screen.getByRole('button', { name: 'Weitere Aktionen für Einsatzplanung' });

  beforeEach(() => vi.mocked(termine.terminAnlegen).mockClear());

  it('Woche: ⋯ → „Termin anlegen“ mit heute vorbelegt, Tag änderbar, gespeichert und neu geladen', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(menue());
    await userEvent.click(screen.getByRole('menuitem', { name: 'Termin anlegen' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Termin anlegen' }));
    expect(dialog.getByLabelText('Tag')).toHaveValue(MITTWOCH);
    await userEvent.clear(dialog.getByLabelText('Tag'));
    await userEvent.type(dialog.getByLabelText('Tag'), '2026-09-04');
    await userEvent.selectOptions(await dialog.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    termineGeladen.mockClear();
    await userEvent.click(dialog.getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(termine.terminAnlegen).toHaveBeenCalledTimes(1));
    expect(vi.mocked(termine.terminAnlegen).mock.calls[0][1]).toEqual(expect.objectContaining({ datum: '2026-09-04', projectNumber: '2026-042' }));
    // Danach lädt die Seite die Termine mit derselben Abfrage neu — und das Fenster ist zu.
    await waitFor(() => expect(termineGeladen).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Termin anlegen' })).toBeNull());
  });

  it('Woche: in einer anderen Woche ist der markierte Tag vorbelegt — wie bei „Einsatz planen“', async () => {
    zeige('/assignments/woche?woche=2026-W38&tag=2026-09-16');
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    await userEvent.click(menue());
    await userEvent.click(screen.getByRole('menuitem', { name: 'Termin anlegen' }));
    expect(within(screen.getByRole('dialog', { name: 'Termin anlegen' })).getByLabelText('Tag')).toHaveValue('2026-09-16');
  });

  it('Monat: ⋯ → „Termin anlegen“ mit heute; die Vorschau eines Tages legt für genau diesen Tag an', async () => {
    zeige('/assignments/woche?ansicht=monat');
    const monat = within(await screen.findByRole('region', { name: 'Monatsplan nach Personen' }));
    await userEvent.click(menue());
    await userEvent.click(screen.getByRole('menuitem', { name: 'Termin anlegen' }));
    expect(within(screen.getByRole('dialog', { name: 'Termin anlegen' })).getByLabelText('Tag')).toHaveValue(MITTWOCH);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Termin anlegen' })).getByRole('button', { name: 'Abbrechen' }));

    const erna = within(monat.getByRole('group', { name: 'Erna Beispiel' }));
    await userEvent.click(erna.getByRole('button', { name: /^Erna Beispiel, Mo\.? 14\.09\.: / }));
    // Seit U4 (15.11.2026) im ⋯ der Vorschau.
    await userEvent.click(handlung({ name: 'Termin anlegen' }, screen.getByRole('dialog')));
    // Die Vorschau ist zu, das Fenster „Termin anlegen“ steht mit dem Tag der Vorschau da.
    const dialog = within(screen.getByRole('dialog', { name: 'Termin anlegen' }));
    expect(dialog.getByLabelText('Tag')).toHaveValue('2026-09-14');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('Gleichbleiben: die Hauptaktion bleibt „Einsatz planen“, der Weg über den Tageskopf bleibt', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getByRole('button', { name: 'Einsatz planen' }));
    expect(screen.getByRole('dialog', { name: 'Einsatz planen' })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Einsatz planen' })).getByRole('button', { name: 'Schließen' }));
    await userEvent.click(kopf(/Mittwoch 02\.09\./));
    await userEvent.click(within(screen.getByRole('region', { name: /^Termine am / })).getByRole('button', { name: 'Termin anlegen' }));
    expect(within(screen.getByRole('dialog', { name: 'Termin anlegen' })).getByLabelText('Tag')).toHaveValue(MITTWOCH);
  });

  it('Gegenprobe: wer Termine nicht schreiben darf, hat dort keinen Eintrag — die Buchhaltung nur die Krankmeldung (D4-C1)', async () => {
    authWert.user.role = 'Buchhaltung';
    zeige('/assignments/woche?ansicht=monat');
    const monat = within(await screen.findByRole('region', { name: 'Monatsplan nach Personen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen für Einsatzplanung' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Krankmeldung erfassen']);
    await userEvent.keyboard('{Escape}');
    const erna = within(monat.getByRole('group', { name: 'Erna Beispiel' }));
    await userEvent.click(erna.getByRole('button', { name: /^Erna Beispiel, Mo\.? 14\.09\.: / }));
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Termin anlegen' })).toBeNull();
  });
});

describe('Der ganze Plan im eigenen Kalender (Plan 10.4, PR B)', () => {
  /*
    SEIT 25.10.2026 IM „⋯“ (Auftrag: Einsatzplanung mobil): als Karte stand
    das Abo am Handy mitten in der Planung. Eingerichtet wird es einmal.
  */
  it('steht im ⋯ der Seite, wenn der Betrieb das Abo erlaubt — und öffnet mit der Art „gesamt“', async () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen', kalenderAboErlaubt: true };
    zeige();
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(screen.queryByRole('heading', { name: /Im eigenen Kalender/ })).not.toBeInTheDocument();
    expect(kalenderAboStand).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen für Einsatzplanung' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Im eigenen Kalender …' }));
    expect(await screen.findByRole('dialog', { name: 'Im eigenen Kalender' })).toBeInTheDocument();
    await waitFor(() => expect(kalenderAboStand).toHaveBeenCalledWith('pl', 'gesamt'));
  });

  it('nicht ohne Erlaubnis des Betriebs', async () => {
    zeige();
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    await userEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen für Einsatzplanung' }));
    expect(await screen.findByRole('menuitem', { name: 'Termin anlegen' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Im eigenen Kalender …' })).toBeNull();
  });

  it('nicht in der Team-Woche der Monteure', async () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen', kalenderAboErlaubt: true };
    render(<MemoryRouter><ToastProvider><WochenplanView nurLesen /></ToastProvider></MemoryRouter>);
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(screen.queryByRole('heading', { name: /Im eigenen Kalender/ })).not.toBeInTheDocument();
  });
});

/*
  DER KOPF DER PLANUNG (Linie „Lot“, E2): groß „Diese Woche“, klein die KW.
*/
describe('Planung — Kopf', () => {
  it('nennt die Woche beim Namen und die Kalenderwoche als Ortszeile — nur einmal', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(screen.getByRole('heading', { name: 'Diese Woche' })).toBeInTheDocument();
    const ort = () => document.querySelector('.seitenkopf-ort')!.textContent!.replace(/\u00a0/g, ' ');
    expect(ort()).toBe('KW 36 · 31. August bis 6. September');
    expect(document.querySelector('.planung-kw')).toBeNull();
    // Auf der laufenden Woche gibt es nichts zurückzuspringen.
    expect(screen.queryByRole('button', { name: 'Zurück zu dieser Woche' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Woche vor' }));
    expect(screen.getByRole('heading', { name: 'Nächste Woche' })).toBeInTheDocument();
    expect(ort()).toMatch(/^KW 37 /);
    // Zurück zu heute ist der kleine Petrol-Kreis mit dem Kalender (E74), kein Wort.
    const heute = screen.getByRole('button', { name: 'Zurück zu dieser Woche' });
    expect(heute).toHaveClass('symbol-rund', 'planung-heute');
    expect(heute).toHaveTextContent(/^$/);
  });
});

/*
  KONFLIKTE IN BERNSTEIN (Linie „Lot“, E2): eingeteilt und abwesend ist
  kein Fehler, sondern ein Konflikt — Bernstein, nicht Rot.
*/
describe('Planung — Konflikte', () => {
  it('ein eingeteilter Abwesender steht als Konflikt da, ein normaler Einsatz nicht (Gegenprobe)', async () => {
    einsaetze = [
      { id: 'e1', companyId: 'perl', date: MITTWOCH, projectNumber: '2026-042', userId: 'u2', userName: 'Erna Beispiel' },
      { id: 'e2', companyId: 'perl', date: MITTWOCH, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' },
    ] as (Assignment & { id: string })[];
    abwesend = [{ userId: 'u2', von: MITTWOCH, bis: MITTWOCH, grund: 'Krank', zeiten: null }];
    zeige();
    const erna = await screen.findByRole('row', { name: /Erna Beispiel/ });
    expect(within(erna).getByRole('button', { name: /bearbeiten – Erna Beispiel, eingeteilt, fehlt: Krank/ }).className).toBe('eintrag-konflikt');
    const max = tabelle().getByRole('row', { name: /Max Mustermann/ });
    expect(within(max).getByRole('button', { name: /Familie Huber \(2026-042\)/ }).className).toBe('eintrag');
  });

  it('„als Helfer“ steht im Block, wo es von der Einstufung abweicht — beim Helfer nicht (Gegenprobe)', async () => {
    leute = [mk('u1', 'Max Mustermann'), { ...mk('u2', 'Erna Beispiel'), einstufung: 'helfer' } as AppUser];
    einsaetze = [
      { ...EINSATZ_MAX, asHelper: true },
      { ...EINSATZ_MAX, id: 'a2', userId: 'u2', userName: 'Erna Beispiel', asHelper: true },
    ];
    zeige();
    const max = await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(within(max).getByRole('button', { name: /Familie Huber/ })).toHaveTextContent('als Helfer');
    const erna = tabelle().getByRole('row', { name: /Erna Beispiel/ });
    expect(within(erna).getByRole('button', { name: /Familie Huber/ })).not.toHaveTextContent('als Helfer');
    // Der volle Text — mit den Helfern — steht im `title`.
    expect(within(erna).getByRole('button', { name: /Familie Huber/ }).title).toMatch(/Erna Beispiel \(Helfer\)/);
  });
});

/*
  VIELE DATEN (Linie „Lot“, E2): Personen nach Einstufung gruppiert und
  einklappbar. Bei einer einzigen Gruppe kein Kopf — das wäre Zierrat.
*/
describe('Planung — Personen nach Einstufung', () => {
  it('gruppiert nach Einstufung — eine Gruppe lässt sich einklappen', async () => {
    leute = [mk('u1', 'Max Mustermann'), { ...mk('u2', 'Erna Beispiel'), einstufung: 'helfer' } as AppUser];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const helfer = tabelle().getByRole('button', { name: 'Helfer · 1' });
    expect(tabelle().getByRole('button', { name: 'Facharbeiter · 1' })).toHaveAttribute('aria-expanded', 'true');
    expect(tabelle().getByRole('row', { name: /Erna Beispiel/ })).toBeInTheDocument();
    await userEvent.click(helfer);
    expect(helfer).toHaveAttribute('aria-expanded', 'false');
    expect(tabelle().queryByRole('row', { name: /Erna Beispiel/ })).toBeNull();
    expect(tabelle().getByRole('row', { name: /Max Mustermann/ })).toBeInTheDocument();
  });

  it('ohne verschiedene Einstufungen keine Gruppenköpfe', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(tabelle().queryByRole('button', { name: /Facharbeiter · / })).toBeNull();
  });
});

/*
  DIE SICHT NACH BAUSTELLEN (Auftrag 4.5): Baustellen mit Einsatz oder Termin
  in der Woche; die Eingeteilten in Kurzform, die vollen Namen im `title`;
  ein leerer Tag plant genau diese Baustelle ein.
*/
describe('Planung — Sicht nach Baustellen', () => {
  it('zeigt die eingeplanten Baustellen mit ihren Leuten und plant von dort ein', async () => {
    einsaetze = [{ ...EINSATZ_MAX, asHelper: true }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getByRole('button', { name: 'Baustellen' }));
    const raster = within(screen.getByRole('table', { name: 'Wochenplan nach Baustellen' }));
    const block = raster.getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09\. bearbeiten/ });
    expect(block).toHaveTextContent('Max M.');
    expect(block.title).toBe('Max Mustermann (Helfer)');
    await userEvent.click(raster.getByRole('button', { name: /Familie Huber \(2026-042\) am 03\.09\. einplanen/ }));
    const dialog = within(screen.getByRole('dialog', { name: 'Einsatz planen' }));
    expect(dialog.getByRole('combobox', { name: 'Tag' })).toHaveValue('2026-09-03');
    await waitFor(() => expect(dialog.getByRole('combobox', { name: /Baustelle/ })).toHaveValue('2026-042'));
  });

  it('wer fehlt, steht in Bernstein mit „… fehlt“', async () => {
    einsaetze = [{ ...EINSATZ_MAX, userId: 'u2', userName: 'Erna Beispiel' }];
    abwesend = [{ userId: 'u2', von: MITTWOCH, bis: MITTWOCH, grund: 'Krank', zeiten: null }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getByRole('button', { name: 'Baustellen' }));
    const raster = within(screen.getByRole('table', { name: 'Wochenplan nach Baustellen' }));
    const block = raster.getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09\. bearbeiten/ });
    expect(block.className).toBe('eintrag-konflikt');
    expect(block).toHaveTextContent('Erna B. fehlt');
  });
});

/*
  NOCH EINZUPLANEN (Auftrag 4.1): laufende Baustellen ohne Einsatz in der
  Woche — dieselbe Menge wie vorher, jetzt als Hinweiszeile über dem Raster
  und die Liste im Seitenfenster.
*/
/** Die Hinweiszeile als Ganzes — die Namen stehen seit 25.10.2026 in einem eigenen Teil, der am Handy fehlt. */
const hinweiszeile = (muster: RegExp) =>
  screen.getByText((_, el) => !!el?.classList.contains('hinweis-text') && muster.test(el.textContent?.replace(/\s+/g, ' ') ?? ''));

describe('Planung — Noch einzuplanen', () => {
  afterEach(() => {
    BAUSTELLEN.splice(1);
  });

  it('nennt eine laufende Baustelle ohne Einsatz und plant sie auf Tipp ein — am nächsten Arbeitstag ab heute', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(hinweiszeile(/1 laufende Baustelle ohne Einsatz in dieser Woche: Familie Huber/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Noch einzuplanen …' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Noch einzuplanen' })).getByRole('button', { name: 'Familie Huber 2026-042' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Einsatz planen' }));
    await waitFor(() => expect(dialog.getByRole('combobox', { name: /Baustelle/ })).toHaveValue('2026-042'));
    expect(dialog.getByRole('combobox', { name: 'Tag' })).toHaveValue(MITTWOCH);
  });

  it('Gegenprobe: mit einem Einsatz in der Woche steht sie nicht dort — und die Zeile entfällt', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(screen.queryByText(/laufende Baustelle/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Noch einzuplanen …' })).toBeNull();
  });

  /* B7, E85: pausiert heißt „wird gerade nicht bedient“ — dort fehlt kein Einsatz. */
  it('eine pausierte Baustelle ohne Einsatz steht nicht unter „Noch einzuplanen“', async () => {
    BAUSTELLEN.push({ id: 'pz', companyId: 'perl', projectNumber: 'P-01', customerName: 'Pause GmbH', status: 'Pausiert' } as Project);
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(hinweiszeile(/1 laufende Baustelle ohne Einsatz in dieser Woche: Familie Huber/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Noch einzuplanen …' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Noch einzuplanen' }));
    expect(dialog.queryByRole('button', { name: /Pause GmbH/ })).toBeNull();
    expect(dialog.getAllByRole('listitem')).toHaveLength(1);
  });

  it('dieselbe Menge wie vorher: alle laufenden Baustellen ohne Einsatz in dieser Woche, 20 und „und N weitere“', async () => {
    for (let i = 1; i <= 23; i++) {
      BAUSTELLEN.push({ id: `x${i}`, companyId: 'perl', projectNumber: `X-${String(i).padStart(2, '0')}`, customerName: `Kunde ${String(i).padStart(2, '0')}`, status: 'Aktiv' } as Project);
    }
    // Eine mit Einsatz in der Woche, eine mit Einsatz nur in der Woche davor.
    einsaetze = [
      { ...EINSATZ_MAX, projectNumber: 'X-01' },
      { ...EINSATZ_MAX, id: 'alt', date: '2026-08-28', projectNumber: 'X-02' },
    ];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    // Mit Nummer: zwei Baustellen desselben Kunden stünden sonst gleich da (Runde 5, G3).
    expect(hinweiszeile(/23 laufende Baustellen ohne Einsatz in dieser Woche: Familie Huber \(2026-042\), Kunde 02 \(X-02\), Kunde 03 \(X-03\) und 20 weitere/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Noch einzuplanen …' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Noch einzuplanen' }));
    expect(dialog.queryByRole('button', { name: /^Kunde 01/ })).toBeNull();
    expect(dialog.getAllByRole('listitem')).toHaveLength(20);
    await userEvent.click(dialog.getByRole('button', { name: 'und 3 weitere anzeigen' }));
    const alle = dialog.getAllByRole('listitem').map((li) => li.textContent);
    expect(alle).toHaveLength(23);
    expect(alle[0]).toContain('Familie Huber');
    expect(alle).toEqual(expect.arrayContaining([expect.stringContaining('Kunde 02'), expect.stringContaining('Kunde 23')]));
  });
});

/*
  DER MONAT (Linie „Lot“, E2): dieselben Abfragen über den Monat, je Person
  und Tag eingeplant, abwesend, frei; ein Tag springt in die Woche — seit
  Runde 4 als neuer Eintrag im Verlauf mit `?woche=&tag=`, der Tag markiert.
*/
describe('Planung — Monat', () => {
  it('lädt den Monat, zeigt je Person und Tag den Stand und springt von einem Tag in die Woche', async () => {
    einsaetze = [EINSATZ_MAX];
    abwesend = [{ userId: 'u2', von: '2026-09-14', bis: '2026-09-18', grund: 'Urlaub', zeiten: null }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getByRole('button', { name: 'Monat' }));
    /*
      RUNDE 4 (C): Balken statt Tabelle, ein Tag öffnet die Vorschau, „Zur
      Woche“ springt. Geschützt bleibt dasselbe: der Monat wird geladen, je
      Person steht eingeplant und abwesend, und der Sprung führt in die
      richtige Woche, markiert, mit „Zurück“ in den Monat.
    */
    const monat = within(await screen.findByRole('region', { name: 'Monatsplan nach Personen' }));
    expect(screen.getByRole('heading', { name: 'September' })).toBeInTheDocument();
    expect(geladen).toContainEqual(['2026-09-01', '2026-09-30']);
    const max = within(monat.getByRole('group', { name: 'Max Mustermann' }));
    expect(max.getByRole('button', { name: /^Max Mustermann, Mi\.? 02\.09\.: eingeplant, Familie Huber \(2026-042\)/ })).toBeInTheDocument();
    const erna = within(monat.getByRole('group', { name: 'Erna Beispiel' }));
    expect(erna.getByRole('button', { name: /14\.09\. – .*18\.09\.: abwesend, Urlaub/ })).toBeInTheDocument();
    // Baustellen des Monats als Zeile mit Zeitraum (am Handy).
    expect(screen.getByText('02.09. · 1 Einsatztag')).toBeInTheDocument();
    // Ein Tag öffnet die Vorschau, „Zur Woche“ springt in seine Woche — markiert, mit der Woche in der Adresse.
    await userEvent.click(erna.getByRole('button', { name: /^Erna Beispiel, Mo\.? 14\.09\.: / }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zur Woche' }));
    expect(await screen.findByRole('table', { name: 'Wochenplan als Tabelle' })).toBeInTheDocument();
    // Die Woche nennt der Kopf der Planung — das Schriftfeld gibt es seit E88 nicht mehr.
    expect(screen.getAllByText(/^KW 38/)).toHaveLength(1);
    expect(screen.getByLabelText('Adresse')).toHaveTextContent('?woche=2026-W38&tag=2026-09-14');
    expect(kopf(/Montag 14\.09\./).closest('th')!.className).toBe('wp-kopf-markiert');
    // „Zurück“ führt in den Monat: der Sprung war ein neuer Eintrag im Verlauf.
    await userEvent.click(screen.getByRole('button', { name: 'Browser zurück' }));
    expect(await screen.findByRole('region', { name: 'Monatsplan nach Personen' })).toBeInTheDocument();
  });

  /*
    „ZURÜCK“ BEI OFFENEM SEITENFENSTER (Prüfung Runde 4). Seit „Zur Woche“
    einen Eintrag im Verlauf anlegt, bleibt die Seite bei „Zurück“ stehen und
    wechselt nur den Zeitraum — am Handy ist das die Zurück-Geste, mit der
    man ein Blatt schließen will. Ein offenes „Einsatz bearbeiten“ für einen
    Tag ausserhalb des neuen Zeitraums stünde dann ohne dessen Einsätze da,
    und Speichern überschriebe die vorhandene Planung („alles weg, dann alles
    neu“). Das Fenster gehört zum Zeitraum, aus dem es kam.
  */
  it('„Zurück“ in den Monat schließt ein offenes Seitenfenster der Woche — keine leere Planung für einen Tag außerhalb', async () => {
    einsaetze = [{ ...EINSATZ_MAX, date: '2026-10-01' }];
    zeige('/assignments/woche?ansicht=monat');
    const monat = within(await screen.findByRole('region', { name: 'Monatsplan nach Personen' }));
    const max = within(monat.getByRole('group', { name: 'Max Mustermann' }));
    await userEvent.click(max.getByRole('button', { name: /^Max Mustermann, Mi\.? 30\.09\.: / }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zur Woche' }));
    // Die Woche 28.09.–04.10. reicht in den Oktober; dort steht Max auf der Baustelle.
    await userEvent.click(await tabelle().findByRole('button', { name: /^Familie Huber \(2026-042\) am 01\.10\. bearbeiten/ }));
    expect(screen.getByRole('dialog', { name: 'Einsatz bearbeiten' })).toBeInTheDocument();
    expect(fenster().getByRole('checkbox', { name: /Max Mustermann/ })).toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'Browser zurück' }));
    expect(await screen.findByRole('region', { name: 'Monatsplan nach Personen' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(speichere).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ohne Wechsel des Zeitraums bleibt das Fenster offen, mit der übernommenen Planung', async () => {
    einsaetze = [{ ...EINSATZ_MAX, date: '2026-10-01' }];
    zeige('/assignments/woche?woche=2026-W40&tag=2026-09-30');
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    await userEvent.click(await tabelle().findByRole('button', { name: /^Familie Huber \(2026-042\) am 01\.10\. bearbeiten/ }));
    await userEvent.click(fenster().getByRole('button', { name: 'Ganzen Tag ansehen' }));
    expect(screen.getByRole('dialog', { name: /Donnerstag, 01\.10\./ })).toBeInTheDocument();
  });

  it('Gegenprobe: die Team-Woche der Monteure hat keinen Monat', async () => {
    render(<MemoryRouter><WochenplanView nurLesen /></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Team-Woche' });
    expect(screen.queryByRole('group', { name: 'Zeitraum' })).toBeNull();
  });
});

/*
  EINGETEILT, ABER NICHT (MEHR) EINPLANBAR (10.10.2026). Deaktiviert, oder
  Projektleitung bei ausgeschaltetem Schalter: ihre geplanten Einsätze fielen
  aus Raster, Team-Woche und Tag — und das Einsatzformular nahm sie beim
  Speichern still heraus.
*/
describe('Wochenplan — eingeteilt, aber nicht mehr einplanbar', () => {
  const OTTO = { ...mk('u3', 'Otto Alt'), active: false } as AppUser;
  const EINSATZ_OTTO = { id: 'a3', companyId: 'perl', date: MITTWOCH, projectNumber: '2026-042', userId: 'u3', userName: 'Otto Alt' } as Assignment & { id: string };

  it('steht in einer eigenen Gruppe mit seinem Einsatz — nie „frei“, eine leere Zelle plant ihn nicht ein', async () => {
    leute = [...leute, OTTO];
    einsaetze = [EINSATZ_OTTO];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Otto Alt/ });
    expect(tabelle().getByRole('button', { name: /Nicht mehr einplanbar · 1/ })).toBeInTheDocument();
    expect(within(zeile).getByRole('button', { name: /^Familie Huber \(2026-042\) am 02\.09\.? bearbeiten – Otto Alt$/ })).toBeInTheDocument();
    expect(within(zeile).queryByRole('button', { name: /Einsatz planen/ })).toBeNull();
    // Gezählt werden die Einplanbaren: Max und Erna sind Mittwoch frei, Otto nicht.
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('2 frei');
  });

  it('auch wer nicht in der Belegschaft steht, mit dem Namen aus dem Einsatz', async () => {
    einsaetze = [{ ...EINSATZ_OTTO, userId: 'u9', userName: 'Gerhard Weg' }];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Gerhard Weg/ });
    expect(within(zeile).getByText('Familie Huber')).toBeInTheDocument();
  });

  it('Gegenprobe: ohne solche Einsätze keine zusätzliche Gruppe', async () => {
    leute = [...leute, OTTO];
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(screen.queryByText(/Nicht mehr einplanbar/)).toBeNull();
    expect(screen.queryByRole('row', { name: /Otto Alt/ })).toBeNull();
  });

  it('das Formular behält ihn beim Speichern — bis man ihn ausdrücklich herausnimmt', async () => {
    leute = [...leute, OTTO];
    einsaetze = [EINSATZ_MAX, EINSATZ_OTTO];
    zeige();
    await screen.findByRole('row', { name: /Otto Alt/ });
    await userEvent.click(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09\.? bearbeiten – Max Mustermann/ }));
    expect(await fenster().findByText(/Außerdem eingeteilt, aber nicht mehr einplanbar: Otto Alt/)).toBeInTheDocument();
    await userEvent.click(fenster().getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    const zeilen = speichere.mock.calls[0][3] as Array<{ userId: string }>;
    expect(zeilen.map((z) => z.userId).sort()).toEqual(['u1', 'u3']);
  });

  it('… und lässt ihn weg, wenn er herausgenommen wurde', async () => {
    leute = [...leute, OTTO];
    einsaetze = [EINSATZ_MAX, EINSATZ_OTTO];
    zeige();
    await screen.findByRole('row', { name: /Otto Alt/ });
    await userEvent.click(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09\.? bearbeiten – Max Mustermann/ }));
    await userEvent.click(await fenster().findByRole('button', { name: 'Otto Alt aus dem Einsatz nehmen' }));
    expect(fenster().queryByText(/Außerdem eingeteilt/)).toBeNull();
    await userEvent.click(fenster().getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    const zeilen = speichere.mock.calls[0][3] as Array<{ userId: string }>;
    expect(zeilen.map((z) => z.userId)).toEqual(['u1']);
  });
});

describe('Wochenplan — Einsatz auf einer abgeschlossenen Baustelle', () => {
  it('nennt den Kunden, nicht nur die Nummer (die Baustelle wird nachgeladen)', async () => {
    abgeschlossen = [{ id: 'p9', companyId: 'perl', projectNumber: '2025-900', customerName: 'Altbau Gruber', status: 'Abgeschlossen' } as Project];
    einsaetze = [{ ...EINSATZ_MAX, projectNumber: '2025-900' }];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(await within(zeile).findByText('Altbau Gruber')).toBeInTheDocument();
  });
});

/*
  N-P-5 (Durchsicht 23.11.2026): auf einer abgeschlossenen Baustelle lässt
  sich weiter einplanen (E-F19, Nacharbeit) — aber es steht da.
*/
describe('Abgeschlossene Baustelle wird benannt (N-P-5)', () => {
  beforeEach(() => {
    abgeschlossen = [{ id: 'p9', companyId: 'perl', projectNumber: '2025-900', customerName: 'Altbau Gruber', status: 'Abgeschlossen' } as Project];
    einsaetze = [{ ...EINSATZ_MAX, projectNumber: '2025-900' }];
  });

  it('im Einsatzfenster; unter „Noch einzuplanen“ steht sie nicht', async () => {
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(await within(zeile).findByRole('button', { name: /Altbau Gruber/ }));
    expect(await fenster().findByText(/Baustelle ist abgeschlossen\. Einplanen geht trotzdem/)).toBeInTheDocument();
    expect(screen.queryByText(/laufende Baustelle.*Altbau Gruber/)).toBeNull();
  });

  it('bleibt gleich: an einer laufenden Baustelle steht nichts davon', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(await within(zeile).findByRole('button', { name: /Familie Huber/ }));
    await waitFor(() => expect(fenster().getByRole('combobox', { name: /Baustelle/ })).toHaveValue('2026-042'));
    expect(screen.queryByText(/Baustelle ist abgeschlossen/)).toBeNull();
  });
});

/*
  P-4 (Durchsicht 23.11.2026): live waren nur die Einsätze. Abwesenheiten,
  Termine und Baustellen standen so da, wie sie beim Öffnen waren.
*/
describe('Der offene Plan bleibt aktuell (P-4)', () => {
  beforeEach(() => {
    zwischenspeicherFuer('pl', 'perl');
    einsaetze = [EINSATZ_MAX];
  });
  afterEach(() => {
    vi.mocked(projekte.listActiveProjects).mockImplementation(async () => BAUSTELLEN);
    vi.mocked(urlaubDb.listAbwesendInRange).mockImplementation(async () => abwesend as never);
  });
  const krank = [{ userId: 'u1', von: MITTWOCH, bis: MITTWOCH, grund: null, zeiten: null }];

  it('„Jetzt aktualisieren“ holt Abwesenheiten und Termine neu, das Raster bleibt stehen', async () => {
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(within(zeile).queryByText(/abwesend/)).toBeNull();
    abwesend = krank;
    const vorher = termineGeladen.mock.calls.length;
    act(() => aktualisierenAusloesen());
    expect(screen.getByRole('table', { name: 'Wochenplan als Tabelle' })).toBeInTheDocument();
    expect((await within(screen.getByRole('row', { name: /Max Mustermann/ })).findAllByText(/abwesend|fehlt/)).length).toBeGreaterThan(0);
    expect(termineGeladen.mock.calls.length).toBe(vorher + 1);
  });

  it('das Einsatzfenster fragt beim Öffnen nach; Eingaben darin überstehen das Nachsehen', async () => {
    zeige();
    const zeile = await screen.findByRole('row', { name: /Max Mustermann/ });
    const vorher = vi.mocked(urlaubDb.listAbwesendInRange).mock.calls.length;
    await userEvent.click(await within(zeile).findByRole('button', { name: /Familie Huber/ }));
    await waitFor(() => expect(vi.mocked(urlaubDb.listAbwesendInRange).mock.calls.length).toBe(vorher + 1));
    const erna = await fenster().findByRole('checkbox', { name: /^Erna Beispiel/ });
    await userEvent.click(erna);
    act(() => aktualisierenAusloesen());
    await act(async () => { await Promise.resolve(); });
    expect(fenster().getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();
  });

  it('scheitert nur das Nachsehen, bleibt der Stand stehen — ohne Hinweis und ohne „frei unklar“', async () => {
    abwesend = krank;
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect((await within(screen.getByRole('row', { name: /Max Mustermann/ })).findAllByText(/abwesend|fehlt/)).length).toBeGreaterThan(0);
    vi.mocked(urlaubDb.listAbwesendInRange).mockRejectedValue(new Error('Failed to fetch'));
    vi.mocked(projekte.listActiveProjects).mockRejectedValue(new Error('Failed to fetch'));
    vi.mocked(projekte.listProjectsByNumbers).mockRejectedValueOnce(new Error('Failed to fetch'));
    act(() => aktualisierenAusloesen());
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(within(screen.getByRole('row', { name: /Max Mustermann/ })).getAllByText(/abwesend|fehlt/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/konnte nicht geladen werden|konnten nicht geladen werden/)).toBeNull();
  });

  it('scheiterte schon das Öffnen, holt das Nachsehen den Teil und nimmt den Hinweis weg', async () => {
    vi.mocked(projekte.listProjectsByNumbers).mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige();
    expect(await screen.findByText(/Die Baustellen konnte.? nicht geladen werden/)).toBeInTheDocument();
    act(() => aktualisierenAusloesen());
    await waitFor(() => expect(screen.queryByText(/nicht geladen werden/)).toBeNull());
  });

  it('eine inzwischen abgeschlossene Baustelle verlässt „Noch einzuplanen“, ihr geplanter Einsatz behält den Kunden', async () => {
    BAUSTELLEN.push({ id: 'pz', companyId: 'perl', projectNumber: 'P-01', customerName: 'Fertig GmbH', status: 'Aktiv' } as Project);
    try {
      zeige();
      await screen.findByRole('row', { name: /Max Mustermann/ });
      expect(hinweiszeile(/1 laufende Baustelle ohne Einsatz in dieser Woche: Fertig GmbH/)).toBeInTheDocument();
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => []);
      act(() => aktualisierenAusloesen());
      await waitFor(() => expect(screen.queryByText(/laufende Baustelle/)).toBeNull());
      expect(tabelle().getAllByText('Familie Huber').length).toBeGreaterThan(0);
    } finally {
      BAUSTELLEN.splice(1);
    }
  });

  it('ohne Abwesenheiten wird nichts gemerkt: der zweite Besuch behauptet nicht „niemand fehlt“ (Grenze 24)', async () => {
    vi.mocked(urlaubDb.listAbwesendInRange).mockRejectedValue(new Error('Failed to fetch'));
    const erst = zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await screen.findByText(/Die Abwesenheiten konnte.? nicht geladen werden/);
    erst.unmount();
    vi.mocked(urlaubDb.listAbwesendInRange).mockImplementation(() => new Promise<never>(() => undefined));
    zeige();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('table', { name: 'Wochenplan als Tabelle' })).toBeNull();
  });
});

/*
  KUNDEN ERST MIT DEN BAUSTELLEN (11.10.2026). Bereit war die Woche, sobald
  Belegschaft, Einsätze, Abwesenheiten, Betriebsurlaub und Termine da waren —
  die Baustellen zählten nicht. Beim ersten Besuch kamen sie zufällig vor
  den Einsätzen; beim zweiten (Einsätze aus dem Zwischenspeicher) nicht:
  gemessen 100 Wechsel von Nummer auf Kunde. Gegenprobe: gegen den Stand
  davor rot.
*/
describe('Einsatzplanung — Kunden erst mit den Baustellen', () => {
  const nachNummern = vi.mocked(projekte.listProjectsByNumbers).getMockImplementation()!;
  const nie = () => new Promise<never>(() => undefined);
  beforeEach(() => {
    zwischenspeicherFuer('pl', 'perl');
    einsaetze = [EINSATZ_MAX];
  });
  afterEach(() => {
    vi.mocked(projekte.listActiveProjects).mockImplementation(async () => BAUSTELLEN);
    vi.mocked(projekte.listProjectsByNumbers).mockImplementation(nachNummern);
    vi.mocked(benutzerDb.listUsers).mockImplementation(async () => leute);
    vi.mocked(urlaubDb.listAbwesendInRange).mockImplementation(async () => abwesend as never);
    vi.mocked(termineDb.listTermineImZeitraum).mockImplementation(async () => termineDerWoche);
    vi.mocked(abwesenheitenDb.listBetriebsurlaubeImZeitraum).mockImplementation(async () => betriebsurlaube as never);
    einsaetzeHalten = false;
  });

  it('kommen die Baustellen nach den Einsätzen, steht nie die Nummer statt des Kunden', async () => {
    let freigeben: () => void = () => undefined;
    vi.mocked(projekte.listProjectsByNumbers).mockImplementation(
      () => new Promise((fertig) => { freigeben = () => fertig(BAUSTELLEN); }),
    );
    zeige();
    await waitFor(() => expect(geladen.length).toBeGreaterThan(0));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('table', { name: 'Wochenplan als Tabelle' })).not.toBeInTheDocument();
    await act(async () => { freigeben(); });
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(await tabelle().findAllByText('Familie Huber')).not.toHaveLength(0);
  });

  it('beim zweiten Besuch steht die Woche sofort da — mit Kunden', async () => {
    const erst = zeige();
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(await tabelle().findAllByText('Familie Huber')).not.toHaveLength(0);
    erst.unmount();

    // Jetzt antwortet keine Abfrage mehr: was dasteht, kommt aus dem gemerkten Stand.
    vi.mocked(projekte.listActiveProjects).mockImplementation(nie);
    vi.mocked(projekte.listProjectsByNumbers).mockImplementation(nie);
    vi.mocked(benutzerDb.listUsers).mockImplementation(nie);
    vi.mocked(urlaubDb.listAbwesendInRange).mockImplementation(nie);
    vi.mocked(termineDb.listTermineImZeitraum).mockImplementation(nie);
    vi.mocked(abwesenheitenDb.listBetriebsurlaubeImZeitraum).mockImplementation(nie);
    zeige();
    expect(await screen.findByRole('row', { name: /Max Mustermann/ })).toBeInTheDocument();
    expect(tabelle().getAllByText('Familie Huber')).not.toHaveLength(0);
  });

  it('Gleichbleiben: ein live dazugekommener Einsatz auf einer abgeschlossenen Baustelle macht das Raster nicht wieder zum Platzhalter', async () => {
    einsaetzeHalten = true;
    zeige();
    await waitFor(() => expect(geladen.length).toBeGreaterThan(0));
    await act(async () => einsaetzeSenden());
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(await tabelle().findAllByText('Familie Huber')).not.toHaveLength(0);

    vi.mocked(projekte.listProjectsByNumbers).mockImplementation(nie);
    einsaetze = [
      EINSATZ_MAX,
      { ...EINSATZ_MAX, id: 'a-alt', userId: 'u2', userName: 'Erna Beispiel', projectNumber: '2025-007' },
    ];
    await act(async () => einsaetzeSenden());
    expect(screen.getByRole('table', { name: 'Wochenplan als Tabelle' })).toBeInTheDocument();
    expect(tabelle().getAllByText('Familie Huber')).not.toHaveLength(0);
  });

  it('Gleichbleiben: eine andere Woche wartet auf ihre Einsätze — die alten stehen nicht unter den neuen Tagen', async () => {
    einsaetzeHalten = true;
    zeige();
    await waitFor(() => expect(geladen.length).toBeGreaterThan(0));
    await act(async () => einsaetzeSenden());
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(await tabelle().findAllByText('Familie Huber')).not.toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Woche vor' }));
    await waitFor(() => expect(geladen.length).toBeGreaterThan(1));
    expect(screen.queryByRole('table', { name: 'Wochenplan als Tabelle' })).not.toBeInTheDocument();
    await act(async () => einsaetzeSenden());
    expect(await screen.findByRole('table', { name: 'Wochenplan als Tabelle' })).toBeInTheDocument();
  });
});

describe('Einsatzplanung — „Im eigenen Kalender“ nicht mehr unter dem Plan (25.10.2026)', () => {
  it('auch nach dem Laden steht keine Karte unter dem Plan — sie kann ihn nicht mehr verschieben', async () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen', kalenderAboErlaubt: true };
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('table', { name: 'Wochenplan als Tabelle' });
    expect(screen.queryByRole('heading', { name: /Im eigenen Kalender/ })).not.toBeInTheDocument();
  });
});

/*
  EINSATZPLANUNG AM HANDY (Auftrag 25.10.2026): ruhiger und ohne
  Silbentrennung in Namen. Gegenprobe: gegen den Stand davor rot — dort
  standen „· heute“ ohne Schutz, ein umrandeter Knopf „frei – Einsatz
  planen“, die Baustellennamen auch am Handy und die Regeln ohne `hyphens:
  manual`.
*/
describe('Einsatzplanung am Handy (25.10.2026)', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/lot-planung.css'), 'utf8');
  /** Der Rumpf einer Regel, deren Auswahl genau `auswahl` ist (die erste). */
  const regel = (auswahl: string) => {
    const m = css.match(new RegExp(`(?:^|[\\s}])${auswahl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
    if (!m) throw new Error(`Regel ${auswahl} fehlt`);
    return m[1];
  };

  it('„heute“ zeigt das Lot im Tagesstreifen, der Kopf darunter wiederholt es nur für die Vorlesehilfe (D1-P16)', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const tag = screen.getByRole('region', { name: 'Wochenplan als Liste' }).querySelector('.tl-tag') as HTMLElement;
    expect(tag).toHaveTextContent('Mittwoch 02.09., heute');
    expect(within(tag).getByText(', heute').className).toBe('sr-only');
  });

  it('gleich geblieben: an einem anderen Tag kein „heute“', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(liste().getByRole('button', { name: /^Donnerstag 03\.09\./ }));
    const tag = screen.getByRole('region', { name: 'Wochenplan als Liste' }).querySelector('.tl-tag') as HTMLElement;
    expect(tag).toHaveTextContent(/^Donnerstag 03\.09\.$/);
  });

  it('wer frei ist: der Zustand „frei“ und dahinter „Einplanen“, die ganze Zeile ein Knopf', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const knopf = liste().getByRole('button', { name: 'Erna Beispiel am 02.09. einteilen' });
    expect(within(knopf).getByText('frei').className).toBe('stand stand-offen');
    expect(within(knopf).getByText('Einplanen')).toBeInTheDocument();
    expect(knopf).not.toHaveTextContent('Einsatz planen');
  });

  it('„Noch einzuplanen“: die Zahl überall, die Namen erst ab dem Tablet', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const zeile = hinweiszeile(/^1 laufende Baustelle ohne Einsatz in dieser Woche/);
    const namen = within(zeile).getByText(/Familie Huber/);
    expect(namen).not.toBe(zeile);
    expect(namen.classList).toContain('hidden');
    expect(namen.classList).toContain('md:inline');
    // Ohne die Namen bleibt der ganze Satz bis „Woche“ stehen.
    expect(zeile.textContent?.replace(namen.textContent ?? '', '').replace(/\s+/g, ' ').trim()).toBe('1 laufende Baustelle ohne Einsatz in dieser Woche');
  });

  it('die Lesart des Monats steht in der Hilfe der Seite', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(screen.getByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(await screen.findByText(/Im Monat am Handy steht je Tag eine Zahl/)).toBeInTheDocument();
    expect(screen.getByText(/ein Balken heißt eingeplant, grau\s+abwesend/)).toBeInTheDocument();
  });

  it('Namen und der Tag werden nie automatisch getrennt', () => {
    for (const auswahl of ['.tl-tag', '.tl-name', '.wp-name', '.wp-name-titel']) {
      expect(regel(auswahl), auswahl).toMatch(/(^|;)\s*hyphens:\s*manual/);
    }
  });

  it('ohne Rahmen: die Hinweiszeile und „frei“', () => {
    expect(regel('.planung-hinweiszeile')).not.toMatch(/border/);
    expect(regel('.tl-frei')).toMatch(/border:\s*0/);
  });

  it('„Woche · Monat · Tag“ am Handy über die volle Breite, ab dem Tablet rechts', () => {
    expect(css).toMatch(/@media \(max-width: 759px\) \{\s*\.planung-wahl \{ order: -1; width: 100%; \}\s*\.planung-zeit \{ flex: 1; \}/);
    expect(css).toMatch(/@media \(min-width: 760px\) \{\s*\.planung-wahl \{ margin-left: auto; \}/);
  });

  // Gegenprobe: die Zeitspanne trug daneben eine zweite Gestalt (randvoll, Trennstriche, 2 px höher).
  it('Sicht und Zeitspanne sind dasselbe Segment, jedes mit eigenem Rahmen (V11)', () => {
    expect(css).not.toMatch(/\.planung-zeit > \.segment/);
    const grund = readFileSync('src/index.css', 'utf8');
    expect(grund).toMatch(/\n {2}\.segment \{[^}]*outline: 1px solid var\(--border-strong\)/);
    const kopf = readFileSync('src/features/assignments/PlanungsKopf.tsx', 'utf8');
    expect(kopf).toMatch(/className="planung-zeit">\s*<Segmente\s*name="Zeitraum"/);
  });

  it('das Plus für den Termin ist am Handy nur Kontur, solange „Einsatz planen“ gefüllt ist (V11)', () => {
    expect(regel('.tl-gruppe > .symbol-rund')).toMatch(/background-color: transparent/);
    expect(regel('.tl-gruppe > .symbol-rund::after')).toMatch(/border: 1px solid var\(--border-strong\)/);
  });
});

/*
  DIE PLANLINIE (Auftrag 30.10.2026): der Plankopf mit Schriftfeld, das Lot
  für heute, die Einstufung als Achse und die Leerzustände. Was die Seite
  rechnet, bleibt dasselbe — geprüft wird, dass es an der neuen Stelle
  steht und nur dort, wo es hingehört (Gegenprobe je Test).
*/
describe('Einsatzplanung — Planlinie', () => {
  /*
    SEIT E88 KEIN SCHRIFTFELD MEHR: die Woche steht in der Steuerzeile,
    „Noch einzuplanen“ am Schreibtisch als Ablage neben dem Raster (zum
    Ziehen), darunter weiter die Hinweiszeile. Abgelöst sind die drei
    Prüfungen des Schriftfelds aus der Planlinie (30.10.2026).
  */
  const ablage = () => screen.queryByRole('complementary', { name: 'Noch einzuplanen' });

  it('kein Schriftfeld; „Noch einzuplanen“ steht als Ablage mit Zahl und Baustelle', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(screen.queryByRole('list', { name: 'Stand der Planung' })).toBeNull();
    const a = within(ablage()!);
    // E96: die Zahl steht unter dem Titel, nicht mehr in Klammern dahinter.
    expect(a.getByRole('heading', { name: 'Noch einzuplanen' })).toBeInTheDocument();
    expect(a.getByText(/Baustelle · auf Person und Tag ziehen/)).toHaveTextContent('1 Baustelle · auf Person und Tag ziehen');
    expect(a.getByRole('button', { name: /Familie Huber \(2026-042\) einplanen/ })).toBeInTheDocument();
  });

  // C3 (E91): die Kurzbezeichnung als zweite Zeile — „Bad“ und „Heizung“ desselben Kunden.
  it('die Ablage nennt die Kurzbezeichnung einer Baustelle', async () => {
    // Für jeden Aufruf, nicht nur den ersten: lädt die Seite zweimal, fehlte die Bezeichnung sonst beim zweiten Mal.
    vi.mocked(projekte.listActiveProjects).mockImplementation(async () => [{ ...BAUSTELLEN[0], bezeichnung: 'Bad' } as Project]);
    try {
      zeige();
      const knopf = await screen.findByRole('button', { name: 'Familie Huber · Bad (2026-042) einplanen' });
      expect(within(knopf).getByText('Bad')).toHaveClass('e-zeile');
      expect(knopf.closest('[aria-label="Noch einzuplanen"]')).not.toBeNull();
    } finally {
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => BAUSTELLEN);
    }
  });

  /*
    E96 (17.11.2026): DIE ABLAGE ALS SCHUBLADE — zwei Zeilen je Baustelle,
    ab neun Baustellen ein Suchfeld, einklappbar und je Person gemerkt. Die
    Höhe (so hoch wie das Raster) prüft der Browser (`bewegungen.spec.ts`).
    Gegenprobe: am Stand davor gab es weder Suchfeld noch Einklappen, und die
    Nummer stand in einer eigenen dritten Zeile unter der Kurzbezeichnung.
  */
  describe('E96 Schublade', () => {
    const viele = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `v${i}`, companyId: 'perl', projectNumber: `2026-1${String(i).padStart(2, '0')}`,
        customerName: i === 3 ? 'Bäckerei Hofer' : `Familie ${String.fromCharCode(65 + i)}`, bezeichnung: i === 3 ? 'Heizung' : undefined, status: 'Aktiv',
      }) as Project);
    afterEach(() => {
      window.localStorage.clear();
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => BAUSTELLEN);
    });

    it('zwei Zeilen: Kunde und Kurzbezeichnung oben, die Nummer darunter', async () => {
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => [{ ...BAUSTELLEN[0], bezeichnung: 'Bad' } as Project]);
      zeige();
      const knopf = await screen.findByRole('button', { name: 'Familie Huber · Bad (2026-042) einplanen' });
      const [oben, unten] = [...knopf.children] as HTMLElement[];
      expect(oben).toHaveClass('ablage-zeile');
      expect(oben).toHaveTextContent('Familie HuberBad');
      expect(unten).toHaveTextContent('2026-042');
      expect(knopf.children).toHaveLength(2);
      // Abgeschnitten steht der ganze Name beim Darüberfahren.
      expect(knopf).toHaveAttribute('title', 'Familie Huber · Bad (2026-042)');
    });

    it('gleich geblieben: bis acht Baustellen kein Suchfeld; ein Klick plant wie bisher', async () => {
      zeige();
      const a = within((await screen.findAllByRole('complementary', { name: 'Noch einzuplanen' }))[0]);
      expect(a.queryByRole('searchbox')).toBeNull();
      await userEvent.click(a.getByRole('button', { name: /Familie Huber \(2026-042\) einplanen/ }));
      const dialog = within(screen.getByRole('dialog', { name: 'Einsatz planen' }));
      await waitFor(() => expect(dialog.getByRole('combobox', { name: /Baustelle/ })).toHaveValue('2026-042'));
    });

    it('ab neun Baustellen ein Suchfeld: Kunde, Nummer, Kurzbezeichnung', async () => {
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => viele(9));
      zeige();
      const ablage = await screen.findByRole('complementary', { name: 'Noch einzuplanen' });
      const a = within(ablage);
      expect(a.getByText(/Baustellen · auf Person und Tag ziehen/)).toHaveTextContent('9 Baustellen · auf Person und Tag ziehen');
      const feld = a.getByRole('searchbox', { name: 'Noch einzuplanen durchsuchen' });
      await userEvent.type(feld, 'heiz');
      // Gesucht wird in der Datenbank, kurz nach dem letzten Tastendruck (Paket 29).
      await waitFor(() => expect(a.getAllByRole('button', { name: /einplanen$/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Bäckerei Hofer · Heizung (2026-103) einplanen']));
      await userEvent.clear(feld);
      await userEvent.type(feld, '2026-105');
      await waitFor(() => expect(a.getAllByRole('button', { name: /einplanen$/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Familie F (2026-105) einplanen']));
      await userEvent.clear(feld);
      await userEvent.type(feld, 'gibt es nicht');
      await waitFor(() => expect(a.queryAllByRole('button', { name: /einplanen$/ })).toHaveLength(0));
      expect(a.getByText('Keine Baustelle passt zu „gibt es nicht“.')).toBeInTheDocument();
      // Die Zahl bleibt die aller Baustellen — die Suche grenzt nur die Liste ein.
      expect(a.getByText(/Baustellen · auf Person und Tag ziehen/)).toHaveTextContent('9 Baustellen');
    });

    /*
      P-3 (Durchsicht 23.11.2026): gerechnet wurde mit den geladenen
      Baustellen, höchstens 500. Gegenprobe (gesehen): am Stand davor
      steht dort „500 Baustellen“.
    */
    it('520 laufende: die Zahl aller, geholt nur zwanzig; „weitere“ holt die nächsten, die Suche findet die 519.', async () => {
      const alle = Array.from({ length: 520 }, (_, i) => ({
        id: `g${i}`, companyId: 'perl', projectNumber: `G-${String(i).padStart(3, '0')}`, customerName: `Kunde ${String(i).padStart(3, '0')}`, status: 'Aktiv',
      }) as Project);
      vi.mocked(projekte.listActiveProjects).mockImplementation(async (_c, max = 500) => alle.slice(0, max));
      const geholt = vi.mocked(projekte.baustellenOhneEinsatzImZeitraum);
      geholt.mockClear();
      zeige();
      const a = within(await screen.findByRole('complementary', { name: 'Noch einzuplanen' }));
      expect(a.getByText(/Baustellen · auf Person und Tag ziehen/)).toHaveTextContent('520 Baustellen');
      expect(hinweiszeile(/520 laufende Baustellen ohne Einsatz in dieser Woche: Kunde 000 \(G-000\), Kunde 001 \(G-001\), Kunde 002 \(G-002\) und 517 weitere/)).toBeInTheDocument();
      expect(a.getAllByRole('button', { name: /einplanen$/ })).toHaveLength(20);
      expect(geholt.mock.calls.every((c) => c[3] === 20)).toBe(true);
      await userEvent.click(a.getByRole('button', { name: 'und 500 weitere anzeigen' }));
      await waitFor(() => expect(a.getAllByRole('button', { name: /einplanen$/ })).toHaveLength(40));
      await userEvent.type(a.getByRole('searchbox', { name: 'Noch einzuplanen durchsuchen' }), '518');
      expect(await a.findByRole('button', { name: 'Kunde 518 (G-518) einplanen' })).toBeInTheDocument();
      // Während gesucht wird, nennt die Zeile darüber weiter die ersten aller.
      expect(hinweiszeile(/520 laufende Baustellen ohne Einsatz in dieser Woche: Kunde 000/)).toBeInTheDocument();
    });

    /*
      Paket 29, K5. Gegenprobe (gesehen): am Stand davor nennt die Zeile in der
      neuen Woche den Treffer der Suche zur Zahl aller.
    */
    it('gesucht und die Woche gewechselt: Zahl und Namen der Hinweiszeile meinen dieselben Baustellen', async () => {
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => viele(9));
      zeige();
      const a = within(await screen.findByRole('complementary', { name: 'Noch einzuplanen' }));
      await userEvent.type(a.getByRole('searchbox', { name: 'Noch einzuplanen durchsuchen' }), '2026-105');
      await waitFor(() => expect(a.getAllByRole('button', { name: /einplanen$/ })).toHaveLength(1));
      const vorher = hinweiszeile(/9 laufende Baustellen/).textContent;
      expect(vorher).toMatch(/ und 6 weitere/);
      await userEvent.click(screen.getByRole('button', { name: 'Woche vor' }));
      await waitFor(() => expect(hinweiszeile(/9 laufende Baustellen/).textContent).toBe(vorher));
      // Die Suche selbst bleibt, wie sie war.
      expect(within(screen.getByRole('complementary', { name: 'Noch einzuplanen' })).getAllByRole('button', { name: /einplanen$/ })).toHaveLength(1);
    });

    /*
      Paket 29, K6. Gegenprobe (gesehen): am Stand davor bleibt das Raster der
      neuen Woche weg, bis diese Antwort da ist.
    */
    it('eine andere Woche: das Raster wartet nicht auf „Noch einzuplanen“, und die Ablage behält ihren Platz ohne falsche Zahl', async () => {
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => viele(9));
      zeige();
      await screen.findByRole('complementary', { name: 'Noch einzuplanen' });
      let fertig: () => void = () => undefined;
      vi.mocked(projekte.baustellenOhneEinsatzImZeitraum).mockImplementationOnce(() => new Promise((r) => {
        fertig = () => r({ gesamt: 2, treffer: 2, zeilen: viele(2) as never });
      }));
      await userEvent.click(screen.getByRole('button', { name: 'Woche vor' }));
      expect(await screen.findByRole('row', { name: /Max Mustermann/ })).toBeInTheDocument();
      const ablage = screen.getByRole('complementary', { name: 'Noch einzuplanen' });
      expect(within(ablage).getByText(/auf Person und Tag ziehen/)).toHaveTextContent('… Baustellen');
      expect(within(ablage).getByRole('searchbox')).toBeInTheDocument();
      expect(within(ablage).queryByRole('button', { name: /einplanen$/ })).toBeNull();
      expect(within(ablage).queryByText(/Keine Baustelle passt/)).toBeNull();
      fertig();
      await waitFor(() => expect(within(ablage).getByText(/auf Person und Tag ziehen/)).toHaveTextContent('2 Baustellen'));
      expect(within(ablage).getAllByRole('button', { name: /einplanen$/ })).toHaveLength(2);
    });

    it('einklappen: schmale Leiste mit Zahl, und es bleibt eingeklappt — für diese Person', async () => {
      const { unmount } = zeige();
      const ablage = await screen.findByRole('complementary', { name: 'Noch einzuplanen' });
      await userEvent.click(within(ablage).getByRole('button', { name: 'Noch einzuplanen einklappen' }));
      const zu = screen.getByRole('complementary', { name: 'Noch einzuplanen' });
      expect(zu).toHaveAttribute('data-zu');
      expect(within(zu).queryByRole('button', { name: /einplanen$/ })).toBeNull();
      expect(within(zu).getByRole('button', { name: 'Noch einzuplanen (1) aufklappen' })).toHaveAttribute('aria-expanded', 'false');
      unmount();
      // Wieder geöffnet: eingeklappt.
      zeige();
      const wieder = await screen.findByRole('complementary', { name: 'Noch einzuplanen' });
      expect(wieder).toHaveAttribute('data-zu');
      await userEvent.click(within(wieder).getByRole('button', { name: 'Noch einzuplanen (1) aufklappen' }));
      expect(screen.getByRole('complementary', { name: 'Noch einzuplanen' })).not.toHaveAttribute('data-zu');
      expect(window.localStorage.getItem('senklot.planung.ablageZu.pl')).toBeNull();
    });
  });

  it('Gegenprobe: ist jede Baustelle eingeplant, gibt es keine Ablage — und im Monat auch nicht', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(ablage()).toBeNull();
    await userEvent.click(within(screen.getByRole('group', { name: 'Zeitraum' })).getByRole('button', { name: 'Monat' }));
    await screen.findByRole('region', { name: 'Monatsplan nach Personen' });
    expect(ablage()).toBeNull();
  });

  it('kommen die Baustellen nicht, gibt es keine Ablage — „nichts einzuplanen“ wäre keine Auskunft', async () => {
    vi.mocked(projekte.listActiveProjects).mockRejectedValueOnce(new Error('weg'));
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(ablage()).toBeNull();
  });

  it('heute trägt das Lot: das Senkblei nur im Kopf von heute, die Linie in genau seinen Zellen', async () => {
    zeige();
    const max = await screen.findByRole('row', { name: /Max Mustermann/ });
    const lote = screen.getByRole('table', { name: 'Wochenplan als Tabelle' }).querySelectorAll('.spalten-lot');
    expect(lote).toHaveLength(1);
    expect(lote[0].closest('th')).toHaveAttribute('aria-current', 'date');
    expect(lote[0].closest('th')!.className).toBe('wp-kopf-heute');
    // Gegenprobe: in der Zeile trägt genau eine Zelle die Linie — die von Mittwoch.
    const heute = [...max.querySelectorAll('td')].filter((td) => td.className.endsWith('-heute'));
    expect(heute).toHaveLength(1);
    expect(within(heute[0]).getByRole('button')).toHaveAccessibleName(/Mittwoch 02\.09\./);
  });

  it('am Handy hängt das Lot über heute — auch, wenn ein anderer Tag gewählt ist', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    const leiste = liste().getByRole('group', { name: 'Tag wählen' });
    const lotAn = () => [...leiste.querySelectorAll('.tag-lot')].map((l) => l.closest('button')!);
    expect(lotAn()).toHaveLength(1);
    expect(lotAn()[0]).toHaveAttribute('aria-current', 'date');
    expect(lotAn()[0]).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(leiste).getByRole('button', { name: /^Donnerstag 03\.09\./ }));
    // Gegenprobe: gewählt ist jetzt Donnerstag, das Lot bleibt bei heute.
    expect(within(leiste).getByRole('button', { name: /^Donnerstag 03\.09\./ })).toHaveAttribute('aria-pressed', 'true');
    expect(lotAn()).toHaveLength(1);
    expect(lotAn()[0]).toHaveAccessibleName(/^Mittwoch 02\.09\./);
    expect(lotAn()[0]).toHaveAttribute('aria-pressed', 'false');
  });

  it('die Einstufung: die Zahl der Gruppe, im Raster wie am Handy', async () => {
    leute = [
      mk('u1', 'Max Mustermann'),
      { ...mk('u2', 'Erna Beispiel'), einstufung: 'helfer' } as AppUser,
      { ...mk('u3', 'Hans Hilf'), einstufung: 'helfer' } as AppUser,
    ];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(tabelle().getByRole('button', { name: 'Helfer · 2' }).querySelector('.gruppe-zahl')).toHaveTextContent('2');
    expect(tabelle().getByRole('button', { name: 'Facharbeiter · 1' }).querySelector('.gruppe-zahl')).toHaveTextContent('1');
    const achsen = [...screen.getByRole('region', { name: 'Wochenplan als Liste' }).querySelectorAll('.tl-achse')];
    expect(achsen.map((a) => a.textContent)).toEqual(['1 Facharbeiter', '2 Helfer']);
  });

  it('niemand im Außendienst: die kleine Einrichtungszeichnung neben dem Satz', async () => {
    leute = [{ ...mk('b1', 'Berta Büro'), role: 'Buchhaltung' } as AppUser];
    const { container } = zeige();
    await screen.findByText(/Keine aktiven Mitarbeiter im Außendienst/);
    expect(screen.getByRole('note')).toHaveTextContent('Keine aktiven Mitarbeiter im Außendienst');
    expect(container.querySelector('svg[data-motiv="einrichtung"]')).not.toBeNull();
  });

  it('Gegenprobe: kommt die Belegschaft nicht, ist das ein Ladefehler — ohne Zeichnung', async () => {
    vi.mocked(benutzerDb.listUsers).mockRejectedValueOnce(new Error('weg'));
    const { container } = zeige();
    await screen.findByText(/Keine aktiven Mitarbeiter im Außendienst/);
    expect(container.querySelector('svg[data-motiv="einrichtung"]')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('Baustellen ohne Einsatz in der Woche: die Zeichnung „plan“ unter der Tabelle, nicht in ihr', async () => {
    const { container } = zeige('/assignments/woche?sicht=baustellen');
    const tabelleB = await screen.findByRole('table', { name: 'Wochenplan nach Baustellen' });
    await screen.findByText('In dieser Woche ist keine Baustelle eingeplant.');
    const zeichnung = container.querySelector('svg[data-motiv="plan"]');
    expect(zeichnung).not.toBeNull();
    expect(tabelleB.contains(zeichnung)).toBe(false);
  });

  it('Gegenprobe: mit einem Einsatz steht die Baustelle als Zeile da, ohne Zeichnung', async () => {
    einsaetze = [EINSATZ_MAX];
    const { container } = zeige('/assignments/woche?sicht=baustellen');
    await screen.findByRole('rowheader', { name: /Familie Huber/ });
    expect(container.querySelector('svg[data-motiv="plan"]')).toBeNull();
    expect(screen.queryByText('In dieser Woche ist keine Baustelle eingeplant.')).toBeNull();
  });
});

/*
  UMPLANEN IM WOCHENPLAN (E88): die Leiste am Einsatz mit Bearbeiten,
  Verschieben, Auf nächsten Werktag kopieren und Entfernen; „Rückgängig“ in
  der Meldung; das Fenster „Verschieben“ zeigt den Grund, wenn der Server
  ablehnt. Gezogen wird im Browser (`einsatzplanUmplanen.spec.ts`).
*/
describe('Einsatzplanung — Umplanen (E88)', () => {
  const leiste = () => within(tabelle().getByRole('toolbar', { name: /Einsatz Familie Huber, Max Mustermann/ }));

  it('die Leiste am Einsatz: vier Handlungen, „kopieren“ nennt den nächsten Werktag', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(leiste().getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Bearbeiten', 'Verschieben …', 'Auf Do 03.09. kopieren', 'Entfernen …',
    ]);
  });

  it('Gegenprobe: im Einblick des Supports und ohne Führungsrolle keine Leiste und kein Ablegen', async () => {
    einsaetze = [EINSATZ_MAX];
    authWert.einblick = true;
    const { unmount } = zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(tabelle().queryByRole('toolbar')).toBeNull();
    expect(screen.getByRole('table', { name: 'Wochenplan als Tabelle' }).querySelector('[data-ziel-tag]')).toBeNull();
    unmount();
    authWert.einblick = false;
    authWert.user.role = 'Verwaltung';
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(tabelle().queryByRole('toolbar')).toBeNull();
  });

  it('kopieren: auf den nächsten Werktag, dieselbe Person — „Rückgängig“ entfernt die Kopie', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Auf Do 03.09. kopieren' }));
    expect(umplane).toHaveBeenCalledWith('a1', '2026-09-03', 'u1', true);
    expect(await screen.findByText(/Familie Huber kopiert: Donnerstag 03\.09\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    // Die Kopie brachte keine Rüstliste mit — eine Liste am Zieltag bleibt, wie sie war (P2).
    await waitFor(() => expect(entferne).toHaveBeenCalledWith('kopie', 'behalten'));
  });

  it('verschieben: Tag und Person wählen — „Rückgängig“ setzt ihn zurück, wo er war', async () => {
    einsaetze = [EINSATZ_MAX];
    umplane.mockImplementation(async () => ({ id: 'a1', anderswo: true }));
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Verschieben …' }));
    const f = within(screen.getByRole('dialog', { name: 'Einsatz verschieben' }));
    fireEvent.change(f.getByLabelText('Tag'), { target: { value: '2026-09-04' } });
    await userEvent.selectOptions(f.getByLabelText('Person'), 'u2');
    await userEvent.click(f.getByRole('button', { name: 'Verschieben' }));
    expect(umplane).toHaveBeenCalledWith('a1', '2026-09-04', 'u2', false);
    expect(await screen.findByText(/verschoben: Erna Beispiel, Freitag 04\.09\. — steht dort auch auf einer anderen Baustelle/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Einsatz verschieben' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(umplane).toHaveBeenLastCalledWith('a1', MITTWOCH, 'u1', false));
  });

  it('lehnt der Server ab, bleibt das Fenster offen und nennt den Grund', async () => {
    einsaetze = [EINSATZ_MAX];
    umplane.mockImplementation(async () => { throw new Error('Erna Beispiel ist am 04.09.2026 abwesend (Urlaub)'); });
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Verschieben …' }));
    const f = within(screen.getByRole('dialog', { name: 'Einsatz verschieben' }));
    fireEvent.change(f.getByLabelText('Tag'), { target: { value: '2026-09-04' } });
    await userEvent.click(f.getByRole('button', { name: 'Verschieben' }));
    expect(await f.findByRole('alert')).toHaveTextContent('Erna Beispiel ist am 04.09.2026 abwesend (Urlaub)');
    expect(screen.getByRole('dialog', { name: 'Einsatz verschieben' })).toBeInTheDocument();
  });

  it('Gegenprobe: auf dieselbe Stelle ohne Kopieren lässt sich nicht absenden', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Verschieben …' }));
    const f = within(screen.getByRole('dialog', { name: 'Einsatz verschieben' }));
    expect(f.getByRole('button', { name: 'Verschieben' })).toBeDisabled();
    await userEvent.click(f.getByLabelText('Kopieren statt verschieben'));
    expect(f.getByRole('button', { name: 'Kopieren' })).toBeEnabled();
  });

  it('entfernen fragt nach und entfernt dann genau diesen Einsatz', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Entfernen …' }));
    const d = within(screen.getByRole('dialog', { name: 'Einsatz entfernen?' }));
    // Drei Angaben, drei Zeilen (D4-P9) — nicht eine Kette mit Punkten.
    expect(['Familie Huber', 'Max Mustermann', 'Mittwoch 02.09.'].map((t) => d.getByText(t).textContent)).toHaveLength(3);
    expect(entferne).not.toHaveBeenCalled();
    await userEvent.click(d.getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => expect(entferne).toHaveBeenCalledWith('a1', 'fragen'));
  });

  /*
    DIESELBEN SCHRITTE IM FENSTER (D4-A2, Paket 17): die Leiste am Einsatz
    findet nur, wer mit der Maus darüberfährt oder lange drückt. Gegenprobe
    (gesehen): am Stand davor hat das Fenster kein ⋯.
  */
  it('im Fenster „Einsatz bearbeiten“ stehen Verschieben, Kopieren und Entfernen im ⋯', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ }));
    const f = screen.getByRole('dialog', { name: 'Einsatz bearbeiten' });
    await userEvent.click(within(f).getByRole('button', { name: /^Weitere Aktionen für/ }));
    expect(screen.getAllByRole('menuitem').map((e) => e.textContent)).toEqual(['Verschieben …', 'Auf Do 03.09. kopieren', 'Entfernen …']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Entfernen …' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Einsatz entfernen?' })).getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => expect(entferne).toHaveBeenCalledWith('a1', 'fragen'));
  });

  it('… und nicht mit Ungespeichertem: erst speichern oder verwerfen', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ }));
    const f = within(screen.getByRole('dialog', { name: 'Einsatz bearbeiten' }));
    await waitFor(() => expect(f.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    await userEvent.type(f.getByRole('textbox', { name: 'Kommentar / Aufgabe' }), 'x');
    await userEvent.click(f.getByRole('button', { name: /^Weitere Aktionen für/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Verschieben …' }));
    expect(await screen.findByText(/steht noch Ungespeichertes/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /verschieben/ })).toBeNull();
  });

  it('sind zwei eingeteilt, fragt „Entfernen …“ im Fenster, wen — beim Entfernen fällt genau diese Person', async () => {
    einsaetze = [EINSATZ_MAX, { ...EINSATZ_MAX, id: 'a2', userId: 'u2', userName: 'Erna Beispiel' }];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(tabelle().getAllByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ })[0]);
    await userEvent.click(handlung({ name: 'Entfernen …' }, screen.getByRole('dialog', { name: 'Einsatz bearbeiten' })));
    const d = within(await screen.findByRole('dialog', { name: 'Einsatz entfernen?' }));
    await userEvent.selectOptions(d.getByRole('combobox', { name: 'Einsatz von' }), 'Erna Beispiel');
    await userEvent.click(d.getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => expect(entferne).toHaveBeenCalledWith('a2', 'fragen'));
  });

  it('P2: beim Letzten mit Rüstliste fragt der Dialog „Rüstliste auflösen?“ und entfernt erst mit der Wahl', async () => {
    einsaetze = [EINSATZ_MAX];
    entferne.mockImplementation(async (_id: unknown, wahl: unknown) => {
      if (wahl === 'fragen') throw new RuestlisteFrage('verwaist', 2, 0, 1);
      return { ruestliste: 'behalten', in_arbeit: 1 };
    });
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Entfernen …' }));
    const d = within(screen.getByRole('dialog', { name: 'Einsatz entfernen?' }));
    await userEvent.click(d.getByRole('button', { name: 'Entfernen' }));
    expect(await d.findByText('Rüstliste auflösen?')).toBeInTheDocument();
    expect(d.getByText(/Eine Anforderung hat das Lager schon in Arbeit/)).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Entfernen' })).toBeDisabled();
    await userEvent.click(d.getByRole('radio', { name: /^Behalten/ }));
    await userEvent.click(d.getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => expect(entferne).toHaveBeenLastCalledWith('a1', 'behalten'));
    expect(await screen.findByText(/entfernt: Max Mustermann, Mittwoch 02\.09\. · die Rüstliste bleibt/)).toBeInTheDocument();
  });

  it('P2: zog die Rüstliste beim Verschieben mit, sagt es die Meldung', async () => {
    einsaetze = [EINSATZ_MAX];
    umplane.mockImplementation(async () => ({ id: 'a1', anderswo: false, ruestliste: 'mitgezogen' }));
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Verschieben …' }));
    const f = within(screen.getByRole('dialog', { name: 'Einsatz verschieben' }));
    fireEvent.change(f.getByLabelText('Tag'), { target: { value: '2026-09-04' } });
    await userEvent.click(f.getByRole('button', { name: 'Verschieben' }));
    expect(await screen.findByText(/verschoben: Freitag 04\.09\. · die Rüstliste zog mit/)).toBeInTheDocument();
  });

  it('die Zellen einplanbarer Personen nehmen Abgelegtes an; der Einsatz lässt sich ziehen', async () => {
    einsaetze = [EINSATZ_MAX];
    zeige();
    const max = await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(max.querySelectorAll('td[data-ziel-tag][data-ziel-person="u1"]')).toHaveLength(7);
    expect(tabelle().getByRole('button', { name: /Familie Huber \(2026-042\) am 02\.09/ })).toHaveAttribute('data-ziehbar');
  });
});

/*
  V10 PLANUNG (13.11.2026, Auftrag 9.6 und 11.2): „Abwesenheiten konnten
  nicht geladen werden · Erneut versuchen“ statt scheinbar freier
  Kapazität. Kamen Urlaub oder Betriebsurlaub nicht an, ist „N frei“ keine
  Auskunft: der Kopf sagt „frei unklar“, die Tagesliste am Handy ebenso, und
  der Hinweis bietet einen zweiten Versuch mit denselben Abfragen an.
  Gegenprobe: ohne die Änderung stand „2 frei“ und der Hinweis ohne Knopf.
*/
describe('V10 Planung: nicht geladene Abwesenheiten sehen nicht wie freie Kapazität aus', () => {
  it('statt „2 frei“ steht „frei unklar“ mit „Erneut versuchen“ — der zweite Versuch bringt die Zahl', async () => {
    let fehlschlag = true;
    vi.mocked(urlaubDb.listAbwesendInRange).mockImplementation(async () => {
      if (fehlschlag) throw new Error('weg');
      return abwesend as never;
    });
    try {
      zeige();
      expect(await screen.findByText(/Die Abwesenheiten konnten nicht geladen werden/)).toBeInTheDocument();
      await screen.findByRole('row', { name: /Max Mustermann/ });
      const mittwoch = kopf(/Mittwoch 02\.09\./);
      expect(mittwoch).toHaveTextContent('frei unklar');
      expect(mittwoch).not.toHaveTextContent(/\d frei/);
      expect(mittwoch).toHaveAccessibleName(/frei unklar, Abwesenheiten nicht geladen/);
      // Am Handy: kein „2 frei“ unter dem Tag, und wer sonst „frei“ trüge, steht als „unklar“ da.
      expect(liste().getByText('frei unklar')).toBeInTheDocument();
      expect(liste().queryByText('2 frei')).toBeNull();
      expect(liste().getAllByText('unklar').length).toBeGreaterThan(0);

      fehlschlag = false;
      await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
      await waitFor(() => expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('2 frei'));
      expect(kopf(/Mittwoch 02\.09\./)).not.toHaveTextContent('frei unklar');
      expect(screen.queryByText(/Die Abwesenheiten konnten nicht geladen werden/)).toBeNull();
    } finally {
      vi.mocked(urlaubDb.listAbwesendInRange).mockImplementation(async () => abwesend as never);
    }
  });

  it('auch der Betriebsurlaub: ohne ihn ist „frei“ unklar, mit Hinweis und zweitem Versuch', async () => {
    vi.mocked(abwesenheitenDb.listBetriebsurlaubeImZeitraum).mockImplementation(async () => {
      throw new Error('weg');
    });
    try {
      zeige();
      expect(await screen.findByText(/Der Betriebsurlaub konnte nicht geladen werden/)).toBeInTheDocument();
      await screen.findByRole('row', { name: /Max Mustermann/ });
      expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('frei unklar');
      expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    } finally {
      vi.mocked(abwesenheitenDb.listBetriebsurlaubeImZeitraum).mockImplementation(async () => betriebsurlaube as never);
    }
  });

  it('gleich geblieben: mit geladenen Abwesenheiten steht die Zahl, kein „frei unklar“ und kein Hinweis', async () => {
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(kopf(/Mittwoch 02\.09\./)).toHaveTextContent('2 frei');
    expect(screen.queryByText('frei unklar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});

/*
  EINER FÄLLT AUS (D4-C1, Durchsicht 23.11.2026): vom Einsatz zur
  Krankmeldung und vom „fehlt“ zum Ersatz. Getauscht wird über
  `einsatz_umplanen`, nicht über Löschen und Anlegen.
*/
describe('Einsatzplanung — Krank melden und Ersetzen (D4-C1)', () => {
  const krank = (bis = MITTWOCH) => { abwesend = [{ userId: 'u1', von: MITTWOCH, bis, grund: 'Krank' }]; };
  const leiste = () => within(tabelle().getByRole('toolbar', { name: /Einsatz Familie Huber, Max Mustermann, 02\.09\./ }));
  const namen = () => leiste().getAllByRole('button').map((b) => b.getAttribute('aria-label'));
  const ersatz = () => within(screen.getByRole('dialog', { name: 'Einsatz ersetzen' }));

  it('fehlt jemand, steht „Ersetzen“ in der Leiste; „Einteilen“ beim Freien tauscht — ohne „Rückgängig“', async () => {
    einsaetze = [EINSATZ_MAX];
    krank();
    umplane.mockImplementation(async () => ({ id: 'a1', anderswo: false }));
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(namen()).toEqual(['Bearbeiten', 'Ersetzen …', 'Verschieben …', 'Auf Do 03.09. kopieren', 'Entfernen …']);
    await userEvent.click(leiste().getByRole('button', { name: 'Ersetzen …' }));
    expect(ersatz().getByText(/fehlt an diesem Tag \(Krank\)/)).toBeInTheDocument();
    await userEvent.click(ersatz().getByRole('button', { name: 'Erna Beispiel einteilen' }));
    expect(umplane.mock.calls).toEqual([['a1', MITTWOCH, 'u2', false]]);
    expect(entferne).not.toHaveBeenCalled();
    expect(speichere).not.toHaveBeenCalled();
    expect(await screen.findByText('Erna Beispiel statt Max Mustermann: Familie Huber, Mittwoch 02.09.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Einsatz ersetzen' })).toBeNull();
  });

  it('nur wer frei ist, steht zur Wahl; dieselbe Einstufung zuerst, stundenweise Abwesenheit daneben', async () => {
    leute = [
      mk('u1', 'Max Mustermann'), mk('u2', 'Erna Beispiel'), mk('u4', 'Vera Verplant'), mk('u5', 'Udo Urlaub'),
      { ...mk('u3', 'Anton Helfer'), einstufung: 'helfer' } as AppUser,
    ];
    einsaetze = [EINSATZ_MAX, { ...EINSATZ_MAX, id: 'a4', userId: 'u4', userName: 'Vera Verplant' }];
    abwesend = [
      { userId: 'u1', von: MITTWOCH, bis: MITTWOCH, grund: 'Krank' },
      { userId: 'u5', von: MITTWOCH, bis: MITTWOCH, grund: 'Urlaub' },
      { userId: 'u2', von: MITTWOCH, bis: MITTWOCH, grund: 'ZA', zeiten: '13:00–17:00' },
    ];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Ersetzen …' }));
    expect(ersatz().getAllByRole('listitem').map((z) => z.textContent)).toEqual([
      'Erna BeispielFacharbeiter\u00a0· ZA 13:00–17:00Einteilen',
      'Anton HelferHelferEinteilen',
    ]);
  });

  it('fehlt die Person länger, gehen die weiteren Tage mit — was nicht geht, steht in der Meldung', async () => {
    einsaetze = [
      EINSATZ_MAX,
      { ...EINSATZ_MAX, id: 'a2', date: '2026-09-03' },
      { ...EINSATZ_MAX, id: 'a3', date: '2026-09-04' },
      // Am Freitag steht Erna schon anderswo.
      { ...EINSATZ_MAX, id: 'b1', date: '2026-09-04', userId: 'u2', userName: 'Erna Beispiel', projectNumber: '2026-099' },
    ];
    krank('2026-09-04');
    umplane.mockImplementation(async (id: unknown) => ({ id: String(id), anderswo: false }));
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Ersetzen …' }));
    await userEvent.click(ersatz().getByRole('switch', { name: /Auch am .*03\.09\..*04\.09\./ }));
    await userEvent.click(ersatz().getByRole('button', { name: 'Erna Beispiel einteilen' }));
    await screen.findByText(/Nicht ersetzt: .*04\.09\. \(Erna Beispiel ist da nicht frei\)/);
    expect(umplane.mock.calls).toEqual([['a1', MITTWOCH, 'u2', false], ['a2', '2026-09-03', 'u2', false]]);
  });

  it('Gegenprobe: ohne den Schalter bleibt es bei dem einen Tag', async () => {
    einsaetze = [EINSATZ_MAX, { ...EINSATZ_MAX, id: 'a2', date: '2026-09-03' }];
    krank('2026-09-04');
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Ersetzen …' }));
    await userEvent.click(ersatz().getByRole('button', { name: 'Erna Beispiel einteilen' }));
    await waitFor(() => expect(umplane.mock.calls).toEqual([['a1', MITTWOCH, 'u2', false]]));
  });

  it('weist die Datenbank ab, bleibt das Fenster offen und nennt den Grund', async () => {
    einsaetze = [EINSATZ_MAX];
    krank();
    umplane.mockImplementation(async () => { throw new Error('Erna Beispiel ist am 02.09.2026 abwesend (Urlaub)'); });
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Ersetzen …' }));
    await userEvent.click(ersatz().getByRole('button', { name: 'Erna Beispiel einteilen' }));
    expect(await ersatz().findByRole('alert')).toHaveTextContent('Erna Beispiel ist am 02.09.2026 abwesend (Urlaub)');
  });

  it('auch in „Einsatz bearbeiten“ ganz oben: wer fehlt, mit „ersetzen …“', async () => {
    einsaetze = [EINSATZ_MAX];
    krank();
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    await userEvent.click(leiste().getByRole('button', { name: 'Bearbeiten' }));
    const f = within(screen.getByRole('dialog', { name: 'Einsatz bearbeiten' }));
    expect(await f.findByText(/Eingeteilt, fehlt an diesem Tag/)).toBeInTheDocument();
    await userEvent.click(f.getByRole('button', { name: 'Max Mustermann ersetzen …' }));
    expect(ersatz().getByRole('button', { name: 'Erna Beispiel einteilen' })).toBeInTheDocument();
  });

  it('das Büro meldet vom Einsatz aus krank: die Urlaubsseite bekommt Person und Tag', async () => {
    authWert.user.role = 'Geschäftsführung';
    einsaetze = [EINSATZ_MAX];
    zeige();
    await screen.findByRole('row', { name: /Max Mustermann/ });
    expect(namen()).toEqual(['Bearbeiten', 'Verschieben …', 'Auf Do 03.09. kopieren', 'Krank melden …', 'Entfernen …']);
    await userEvent.click(leiste().getByRole('button', { name: 'Krank melden …' }));
    expect(gefahren).toEqual({ zu: '/vacations?reiter=krank', zustand: { person: 'u1', tag: MITTWOCH } });
    await userEvent.click(screen.getByRole('button', { name: /Einsatzplanung/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Krankmeldung erfassen' }));
    expect(gefahren).toEqual({ zu: '/vacations?reiter=krank', zustand: { tag: MITTWOCH } });
  });

  it('Gegenprobe: die Projektleitung, ein Betrieb ohne Urlaubsmodul und der Einblick bekommen den Weg nicht', async () => {
    einsaetze = [EINSATZ_MAX];
    const ohne = async () => {
      const { unmount } = zeige();
      await screen.findByRole('row', { name: /Max Mustermann/ });
      expect(screen.queryAllByRole('button', { name: 'Krank melden …' })).toEqual([]);
      unmount();
    };
    await ohne();
    authWert.user.role = 'Geschäftsführung';
    authWert.company = { id: 'perl', name: 'Perl Installationen', modules: { urlaub: false } } as typeof authWert.company;
    await ohne();
    authWert.company = { id: 'perl', name: 'Perl Installationen' };
    authWert.einblick = true;
    await ohne();
  });
});
