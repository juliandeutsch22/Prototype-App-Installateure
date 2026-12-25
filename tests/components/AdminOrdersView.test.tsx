import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handlung, handlungDa } from './handlung';
import { MemoryRouter } from 'react-router-dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import type { MaterialOrder } from '@/types';
import type { WithId } from '@/lib/db/core';
import AdminOrdersView from '@/features/orders/AdminOrdersView';

/**
 * Anforderungen — der zweite Schritt des Materialablaufs, die Seite der
 * Projektleitung.
 *
 * Hier liegt die einzige Stelle, an der ein Klick den LAGERBESTAND
 * VERÄNDERT: der Übergang auf „Erledigt". Deshalb hängt der wichtigste Test
 * daran, dass dieser eine Übergang durch die Rückfrage geht und jeder andere
 * nicht — eine Rückfrage bei jedem Statuswechsel wäre nach dem dritten Mal
 * weggeklickt, und dann wirkt auch die vierte nicht mehr.
 */

function anforderung(p: Partial<MaterialOrder> & { id: string }): WithId<MaterialOrder> {
  return {
    companyId: 'perl',
    materialName: 'Kupferrohr 15mm',
    quantity: 2,
    status: 'Offen',
    transactionType: 'order',
    userId: 'u1',
    userName: 'Max Mustermann',
    createdAt: { toDate: () => new Date('2026-09-01T08:00:00Z') },
    ...p,
  } as unknown as WithId<MaterialOrder>;
}

let anforderungen: WithId<MaterialOrder>[] = [];
let ladefehler: string | null = null;

const statusSetzen = vi.fn();
/* Löschen über `anforderung_loeschen` (10.11.2026): erst geprüft, dann ausgeführt. */
const loeschenPruefen = vi.fn();
const loeschen = vi.fn();
const eiligSetzen = vi.fn();
/* Wie oft der Arbeitsstand (alles noch nicht Abgeholte, ohne Altersgrenze) abonniert wurde. */
let offeneAbos = 0;

/* Mit welcher ABFRAGE-Grenze zuletzt abonniert wurde. */
let letzteHolgrenze = 0;
/* Wie oft abonniert wurde — ein veralteter Stand holt neu (R7-M3). */
let abos = 0;

/** Ältere Anforderungen, die nur die Suche auf dem Server kennt (17 I). */
let nurAufDemServer: WithId<MaterialOrder>[] = [];
/** Wie der Server: dieselben Felder, über alle Anforderungen. */
const sucheAnforderungen = vi.fn(async (_c: string, begriff: string) =>
  [...anforderungen, ...nurAufDemServer].filter((o) =>
    [o.materialName, o.userName, o.projectNumber, o.note].some((v) => v?.toLowerCase().includes(begriff.toLowerCase()))));

/** Wie oft „Laufend“ gefragt wurde, und mit welchen Angaben. */
const laufendFragen: Array<{ filter?: string | null; projekt?: string | null; anzahl: Record<string, number> }> = [];
let laufendGeaendert: () => void = () => undefined;
async function laufendNachgebildet(f: { heute: string; jetzt: number; filter?: string | null; projekt?: string | null; anzahl: Record<string, number> }) {
  laufendFragen.push(f);
  if (ladefehler) throw new Error(ladefehler);
  const { istAbholbereitAlt, istLieferungHeute, istLieferungUeberfaellig } = await import('@/features/orders/anforderungStand');
  const offen = anforderungen.filter((o) => o.transactionType === 'order' && ['Offen', 'In Bearbeitung', 'Abholbereit'].includes(o.status));
  const passt = (o: WithId<MaterialOrder>) => {
    switch (f.filter) {
      case 'offen': return o.status === 'Offen';
      case 'eil': return !!o.isUrgent && (o.status === 'Offen' || o.status === 'In Bearbeitung');
      case 'abholbereit-alt': return istAbholbereitAlt(o, f.jetzt);
      case 'bestellt-ueberfaellig': return istLieferungUeberfaellig(o, f.heute);
      case 'lieferung-heute': return istLieferungHeute(o, f.heute);
      default: return true;
    }
  };
  const gefiltert = offen.filter((o) => (!f.projekt || o.projectNumber === f.projekt) && passt(o));
  return {
    gruppen: (['Offen', 'In Bearbeitung', 'Abholbereit'] as const).map((status) => {
      const alle = gefiltert.filter((o) => o.status === status)
        .sort((a, b) => Number(!!b.isUrgent) - Number(!!a.isUrgent) || (a.createdAt ?? 0) - (b.createdAt ?? 0));
      return { status, anzahl: alle.length, zeilen: alle.slice(0, f.anzahl[status] ?? 20) };
    }),
    projekte: [...new Set(offen.map((o) => o.projectNumber).filter((p): p is string => !!p))].sort(),
    zuBestellen: offen.filter((o) => o.beschaffung === 'einkauf' && !o.geliefertAm && !o.bestelltAm).length,
  };
}

vi.mock('@/lib/db/materialOrders', () => ({
  ORDER_STATUS_FLOW: ['Offen', 'In Bearbeitung', 'Abholbereit', 'Erledigt'],
  ANFORDERUNG_TREFFER: 100,
  sucheAnforderungen: (c: string, b: string) => sucheAnforderungen(c, b),
  /* Wie der Server: die jüngsten bis zur Grenze — `anforderungen` steht jüngste zuerst. */
  subscribeAllOrders: (
    _c: string,
    max: number,
    cb: (rows: WithId<MaterialOrder>[]) => void,
    onError: (e: Error) => void,
  ) => {
    letzteHolgrenze = max;
    abos += 1;
    if (ladefehler) onError(new Error(ladefehler));
    else cb(anforderungen.slice(0, max));
    return () => undefined;
  },
  /* Wie der Server: jede Anforderung (keine Retoure), die noch nicht abgeholt ist — ohne Grenze. */
  subscribeOffeneAnforderungen: (
    _c: string,
    cb: (rows: WithId<MaterialOrder>[]) => void,
    onError: (e: Error) => void,
  ) => {
    offeneAbos += 1;
    if (ladefehler) onError(new Error(ladefehler));
    else {
      cb(anforderungen.filter((o) => o.transactionType === 'order'
        && ['Offen', 'In Bearbeitung', 'Abholbereit'].includes(o.status)));
    }
    return () => undefined;
  },
  /*
    „Laufend“ seit 15.11.2026 aus der Datenbank (`anforderungen_laufend`;
    gleiche Regeln prüft `tests/supabase/anforderungenLaufend.test.ts`) — hier
    aus `anforderungen` nachgebildet: je Gruppe Zahl und erste Zeilen.
  */
  anforderungenLaufend: (f: { heute: string; jetzt: number; filter?: string | null; projekt?: string | null; anzahl: Record<string, number> }) =>
    laufendNachgebildet(f),
  anforderungenBeobachten: (_c: string, melde: () => void) => {
    laufendGeaendert = melde;
    return () => undefined;
  },
  updateOrderStatus: (...a: unknown[]) => statusSetzen(...a),
  abholenFragen: (ids: string[]) => abholFragen(ids),
  anforderungLoeschenPruefen: (...a: unknown[]) => loeschenPruefen(...a),
  anforderungLoeschen: (...a: unknown[]) => loeschen(...a),
  anforderungEiligSetzen: (...a: unknown[]) => eiligSetzen(...a),
  createReturn: (...a: unknown[]) => retoureAnlegen(...a),
  // M7: wartende Retouren, ihre Annahme und der Rahmen im Formular.
  subscribeWartendeRetouren: (_c: string, cb: (rows: WithId<MaterialOrder>[]) => void) => {
    cb(wartendeRetouren);
    return () => undefined;
  },
  retoureAnnehmen: (...a: unknown[]) => annehmen(...a),
  retoureRahmen: async () => null,
}));
let wartendeRetouren: WithId<MaterialOrder>[] = [];
/** Paket 25: welche Anforderung beim Abholen die Menge des Artikels braucht. */
const abholFragen = vi.fn<(ids: string[]) => Promise<Map<string, unknown>>>(async () => new Map());
const annehmen = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);

const retoureAnlegen = vi.fn<(...a: unknown[]) => Promise<string>>(async () => 'r1');
/** Was im Hauptlager frei ist (D3-C7) — und ein Versprechen, das die Antwort aufhält. */
let freiImLager: Map<string, unknown> = new Map();
let freiWarten: Promise<void> | null = null;
vi.mock('@/lib/db/materials', async (echt) => ({
  ...(await echt<typeof import('@/lib/db/materials')>()),
  lagerFrei: async () => { await freiWarten; return freiImLager; },
  sucheKatalog: async () => [{ id: 'm1', companyId: 'perl', name: 'Kupferrohr 15mm', unit: 'm', stock: 3 }],
  // V11: der vorbelegte Artikel kommt als ganzer Datensatz nach.
  katalogNachIds: async (_c: string, ids: readonly string[]) =>
    ids.includes('m1') ? [{ id: 'm1', companyId: 'perl', name: 'Kupferrohr 15mm', unit: 'm', stock: 3, sollbestand: 20 }] : [],
}));
vi.mock('@/lib/db/projects', async (echt) => ({
  ...(await echt<typeof import('@/lib/db/projects')>()),
  listActiveProjects: async () => [],
  listRecentProjects: async () => [],
  listProjectsByNumbers: async () => [],
}));

const ausLager = vi.fn();
/** M5: ein Teil aus dem Lager, der Rest offen oder zum Großhändler. */
const ausLagerTeil = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);
const aufEinkaufsliste = vi.fn();
let vorschlag: string | null = null;
let lagerPosten: unknown[] = [];
let lagerFehler = false;
/** Hält die eigenen Posten zurück, bis der Test sie schickt (V10: Laden ≠ leer). */
let lagerHalten = false;
let lagerSenden: () => void = () => undefined;
const grosshaendler = [
  { id: 'gh1', companyId: 'perl', name: 'Holter', active: true, bestellEmail: 'vertreter@holter.test' },
  { id: 'gh2', companyId: 'perl', name: 'Frauenthal', active: true },
];
vi.mock('@/lib/db/einkauf', () => ({
  listGrosshaendler: () => Promise.resolve(grosshaendler),
  ausLager: (...a: unknown[]) => ausLager(...a),
  ausLagerTeil: (...a: unknown[]) => ausLagerTeil(...a),
  aufEinkaufsliste: (...a: unknown[]) => aufEinkaufsliste(...a),
  lieferantVorschlag: () => Promise.resolve(vorschlag),
  katalogFuer: () => Promise.resolve(new Map()),
  alsBestelltMarkieren: vi.fn(),
  geliefert: vi.fn(),
  grosshaendlerSpeichern: vi.fn(),
  grosshaendlerZuordnen: vi.fn(),
  vonEinkaufslisteNehmen: vi.fn(),
  listLagerPosten: () =>
    lagerFehler ? Promise.reject(new Error('weg'))
      : lagerHalten ? new Promise((ok) => { lagerSenden = () => ok(lagerPosten); })
        : Promise.resolve(lagerPosten),
  lagerPostenAnlegen: vi.fn(),
  lagerPostenBestellt: vi.fn(),
  lagerPostenLoeschen: vi.fn(),
  lagerPostenZuordnen: vi.fn(),
  artikelSuchen: () => Promise.resolve([]),
  // M03a: die Nummern der Großhändler für die Bestellung und der Grund des Vorschlags.
  lieferantenNummern: () => Promise.resolve(new Map()),
  lieferantVorschlagGrund: () => Promise.resolve(null),
}));

/** Bestellvorschläge (M04b): ab Werk keine — das Blatt fällt dann weg (D3-T16). */
const vorschlaege = vi.fn<() => Promise<unknown[]>>(async () => []);
vi.mock('@/lib/db/materialdeckung', () => ({ bestellvorschlaege: () => vorschlaege(), bestellvorschlaegeUebernehmen: vi.fn() }));

const authWert = {
  user: { uid: 'pl', companyId: 'perl', name: 'Planer', role: 'Projektleiter' as const },
  company: { id: 'perl', name: 'Perl Installationen' },
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

/* Die Belegschaft für „Zurückgebracht von“ (A4, 24.10.2026). */
let belegschaft: Promise<unknown[]> | null = null;
const belegschaftLaden = vi.fn(() => belegschaft ?? Promise.resolve([
  { uid: 'pl', name: 'Planer', active: true },
  { uid: 'm7', name: 'Max Monteur', active: true },
  { uid: 'alt', name: 'Ausgeschieden', active: false },
]));
vi.mock('@/lib/db/users', () => ({ listUsers: () => belegschaftLaden() }));

function zeige() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <AdminOrdersView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 2, 9, 0, 0));
  anforderungen = [];
  wartendeRetouren = [];
  nurAufDemServer = [];
  sucheAnforderungen.mockClear();
  ladefehler = null;
  statusSetzen.mockReset();
  statusSetzen.mockResolvedValue({ art: 'geaendert' });
  loeschenPruefen.mockReset();
  loeschenPruefen.mockResolvedValue({ art: 'moeglich', gegenbuchung: [], erwartet: [] });
  loeschen.mockReset();
  loeschen.mockResolvedValue({ art: 'geloescht', gegenbuchung: [] });
  offeneAbos = 0;
  laufendFragen.length = 0;
  eiligSetzen.mockReset();
  eiligSetzen.mockResolvedValue(undefined);
  ausLager.mockReset();
  ausLager.mockResolvedValue(true);
  aufEinkaufsliste.mockReset();
  aufEinkaufsliste.mockResolvedValue(true);
  abos = 0;
  vorschlag = null;
  lagerPosten = [];
  lagerFehler = false;
  lagerHalten = false;
  belegschaft = null;
  freiImLager = new Map();
  freiWarten = null;
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Die Anforderung im Seitenfenster öffnen — die Zeile selbst ist antippbar
 * (Linie „Lot“, E4). Bis zum Umbau lagen Status und Löschen im „⋯“ der Zeile.
 */
async function oeffnen(name: RegExp | string = /^Kupferrohr 15mm/) {
  const muster = typeof name === 'string' ? new RegExp(`^${name}`) : name;
  await userEvent.click(await waitFor(() => handlung({ name: muster })));
  return screen.findByRole('dialog', { name: 'Anforderung' });
}

/** Den Status von Hand setzen — im Seitenfenster, wie vorher im „⋯“ (D11). */
async function statusWaehlen(status: string) {
  const fenster = await oeffnen();
  await userEvent.click(handlung({ name: `Auf „${status}“ setzen` }, fenster));
}

/** Ein Bereich der Seite — seit dem Umbau Segmente statt Reiter. */
const bereich = (name: RegExp | string) => waitFor(() => handlung({ name }));

describe('Nachträglich eilig (17 F)', () => {
  it('im Seitenfenster: „Als eilig markieren“ — und bei einer eiligen „Nicht mehr eilig“', async () => {
    anforderungen = [anforderung({ id: 'o1', projectNumber: '2026-042' })];
    zeige();
    let fenster = await oeffnen();
    await userEvent.click(handlung({ name: 'Als eilig markieren' }, fenster));
    await waitFor(() => expect(eiligSetzen).toHaveBeenCalledWith('o1', true));

    anforderungen = [anforderung({ id: 'o2', projectNumber: '2026-042', isUrgent: true, materialName: 'Dichtung' })];
    eiligSetzen.mockClear();
    zeige();
    fenster = await oeffnen('Dichtung');
    await userEvent.click(handlung({ name: 'Nicht mehr eilig' }, fenster));
    await waitFor(() => expect(eiligSetzen).toHaveBeenCalledWith('o2', false));
  });

  it('ohne Baustelle kein Knopf — die übrigen Grenzen prüft `eiligMoeglich` (Einheit)', async () => {
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();
    const fenster = await oeffnen();
    expect(within(fenster).queryByRole('button', { name: /eilig/i })).toBeNull();
  });
});

describe('Anforderungen — der Abschluss zieht vom Lager ab', () => {
  it('fragt vor „Erledigt“ nach und bucht erst nach der Bestätigung', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Abholbereit' })];
    zeige();

    await statusWaehlen('Erledigt');

    expect(await screen.findByText(/vom Lagerbestand abgezogen/)).toBeInTheDocument();
    expect(statusSetzen).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog');
    await userEvent.click(handlung({ name: 'Abschließen' }, dialog));
    // Mit dem Stand, den die Ansicht gesehen hat (R7-M3).
    await waitFor(() => expect(statusSetzen).toHaveBeenCalledWith(
      'o1', 'Erledigt', { von: 'Abholbereit', trotzFehlbestand: false }));
  });

  it('bucht nichts, wenn die Rückfrage abgebrochen wird', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Abholbereit' })];
    zeige();

    await statusWaehlen('Erledigt');
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(handlung({ name: 'Abbrechen' }, dialog));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(statusSetzen).not.toHaveBeenCalled();
  });

  it('schaltet jeden ANDEREN Status ohne Rückfrage durch', async () => {
    /**
     * Eine Rückfrage bei jedem Schritt wäre nach dem dritten Mal reflexhaft
     * weggeklickt — und dann schützt auch die vierte nicht mehr. Nur der
     * Schritt, der Bestand bewegt, fragt nach.
     */
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();

    await statusWaehlen('In Bearbeitung');
    await waitFor(() => expect(statusSetzen).toHaveBeenCalledWith(
      'o1', 'In Bearbeitung', { von: 'Offen', trotzFehlbestand: false }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Status: In Bearbeitung')).toBeInTheDocument();
  });

  it('meldet einen gescheiterten Statuswechsel, statt ihn zu verschlucken', async () => {
    // Ohne Meldung sprang der Status nicht um und der Nutzer sah nichts —
    // er hielt die Anforderung für erledigt.
    statusSetzen.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();

    await statusWaehlen('In Bearbeitung');
    expect(await screen.findByText(/konnte nicht geändert werden/)).toBeInTheDocument();
  });
});

/*
  RUNDE 7, R7-M2: „Abholbereit“ von Hand ging an der Lagerprüfung vorbei.
  Jetzt antwortet die Datenbank mit den Zahlen; übersteuert wird nur nach
  einer Rückfrage, die sie nennt.
*/
describe('Anforderungen — „Abholbereit“ von Hand nur mit freiem Bestand (R7-M2)', () => {
  const FEHLT = { art: 'fehlbestand', bestand: 10, zugesagt: 10, frei: 0, angefordert: 2, einheit: 'Stk' };

  it('fragt mit den Zahlen nach, statt abholbereit zu melden — und übersteuert erst nach der Bestätigung', async () => {
    statusSetzen.mockResolvedValueOnce(FEHLT);
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();
    await statusWaehlen('Abholbereit');

    const dialog = await screen.findByRole('dialog', { name: 'Trotz Fehlbestand abholbereit?' });
    const zahl = (wort: string) => within(dialog).getByText(wort).nextElementSibling?.textContent;
    expect(zahl('Im Regal')).toBe('10 Stk');
    expect(zahl('Schon zugesagt')).toBe('10 Stk');
    expect(zahl('Frei')).toBe('0 Stk');
    expect(zahl('Angefordert')).toBe('2 Stk');
    expect(statusSetzen).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Status: Abholbereit')).not.toBeInTheDocument();

    await userEvent.click(handlung({ name: 'Trotzdem abholbereit' }, dialog));
    await waitFor(() => expect(statusSetzen).toHaveBeenLastCalledWith(
      'o1', 'Abholbereit', { von: 'Offen', trotzFehlbestand: true }));
    expect(await screen.findByText(/trotz Fehlbestand, im Verlauf vermerkt/)).toBeInTheDocument();
  });

  it('Gegenprobe: abgebrochen bleibt es beim einen, abgewiesenen Versuch', async () => {
    statusSetzen.mockResolvedValueOnce(FEHLT);
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();
    await statusWaehlen('Abholbereit');
    const dialog = await screen.findByRole('dialog', { name: 'Trotz Fehlbestand abholbereit?' });
    await userEvent.click(handlung({ name: 'Abbrechen' }, dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(statusSetzen).toHaveBeenCalledTimes(1);
    expect(statusSetzen.mock.calls[0][2]).toEqual({ von: 'Offen', trotzFehlbestand: false });
  });

  it('zeigt die Übersteuerung im Verlauf — wer, wann, mit den Zahlen', async () => {
    anforderungen = [anforderung({
      id: 'o1', status: 'Abholbereit',
      lagerUebersteuert: [{
        am: '2026-09-02T07:30:00+00:00', von: 'u9', name: 'Vera Verwaltung',
        bestand: 10, zugesagt: 10, frei: 0, angefordert: 2, einheit: 'Stk',
      }],
    })];
    zeige();
    const fenster = await oeffnen();
    const verlauf = within(fenster).getByRole('list', { name: 'Verlauf der Anforderung' });
    expect(within(verlauf).getByText('Abholbereit trotz Fehlbestand')).toBeInTheDocument();
    expect(within(verlauf).getByText('Vera Verwaltung · im Regal 10, zugesagt 10, frei 0, angefordert 2 Stk')).toBeInTheDocument();
  });
});

/*
  RUNDE 7, R7-M3 (Altbefund F14, T080/T081): traf ein Statuswechsel nichts
  mehr, weil jemand anderes schneller war, meldete die Ansicht trotzdem
  Erfolg. Jetzt: ein Hinweis und der neue Stand.
*/
describe('Anforderungen — kein Erfolg für einen veralteten Stand (R7-M3)', () => {
  it('Status von Hand: Hinweis statt „Status: …“, und die Liste wird neu geholt', async () => {
    statusSetzen.mockResolvedValueOnce({ art: 'veraltet' });
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();
    await statusWaehlen('In Bearbeitung');
    expect(await screen.findByText(/Inzwischen von jemand anderem geändert/)).toBeInTheDocument();
    expect(screen.queryByText('Status: In Bearbeitung')).not.toBeInTheDocument();
    // „Laufend“ fragt die Datenbank neu.
    await waitFor(() => expect(laufendFragen.length).toBeGreaterThan(1));
  });

  it('„Aus Lager“, das nichts mehr traf: Hinweis statt „abholbereit“', async () => {
    ausLager.mockResolvedValueOnce(false);
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /^Aus Lager: Kupferrohr 15mm/ })));
    expect(await screen.findByText(/Inzwischen von jemand anderem geändert/)).toBeInTheDocument();
    expect(screen.queryByText(/aus dem Lager — abholbereit/)).not.toBeInTheDocument();
  });

  it('„Abgeholt“, das schon gebucht war: Hinweis statt Erfolg', async () => {
    statusSetzen.mockResolvedValueOnce({ art: 'veraltet' });
    anforderungen = [anforderung({ id: 'o1', status: 'Abholbereit' })];
    zeige();
    await statusWaehlen('Erledigt');
    await userEvent.click(handlung({ name: 'Abschließen' }, await screen.findByRole('dialog')));
    expect(await screen.findByText(/Inzwischen von jemand anderem geändert/)).toBeInTheDocument();
    expect(screen.queryByText('Status: Erledigt')).not.toBeInTheDocument();
  });

  it('gleich geblieben: was traf, meldet weiter Erfolg', async () => {
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /^Aus Lager: Kupferrohr 15mm/ })));
    expect(await screen.findByText('Kupferrohr 15mm: aus dem Lager — abholbereit')).toBeInTheDocument();
    expect(laufendFragen).toHaveLength(1);
  });
});

/*
  NUR, WAS DER REITER ZEIGT (Durchsicht 15.11.2026, Budget B3): die jüngsten
  200 Anforderungen brauchen nur „Erledigt“ und „Retouren“; „Laufend“ und die
  Einkaufsliste kommen aus dem Arbeitsstand. Gegenprobe: mit dem Stand davor
  holt „Laufend“ sie mit (rot).
*/
/*
  „LAUFEND“ NUR MIT DER GEZEIGTEN SEITE (Durchsicht 15.11.2026, Budget B3):
  je Gruppe 20 und die Zahl über alle aus der Datenbank; „und N weitere“
  fragt mehr. Der ganze Arbeitsstand nur für die Einkaufsliste. Gegenprobe:
  mit dem Stand davor wird der Arbeitsstand schon für „Laufend“ abonniert
  und die Datenbank nie gefragt (rot).
*/
describe('Anforderungen — „Laufend“ seitenweise aus der Datenbank', () => {
  const viele = () => Array.from({ length: 25 }, (_, i) =>
    anforderung({ id: `o${i}`, materialName: `Fitting ${String(i).padStart(2, '0')}`, createdAt: 1_000 + i }));

  it('zeigt 20 je Gruppe, zählt alle und holt mit „weitere“ mehr — ohne den Arbeitsstand zu abonnieren', async () => {
    anforderungen = viele();
    zeige();
    expect(await screen.findByText('Fitting 00')).toBeInTheDocument();
    expect(screen.queryByText('Fitting 20')).not.toBeInTheDocument();
    expect(offeneAbos).toBe(0);
    expect(laufendFragen[0].anzahl).toEqual({ Offen: 20, 'In Bearbeitung': 20, Abholbereit: 20 });
    await userEvent.click(await waitFor(() => handlung({ name: 'und 5 weitere anzeigen' })));
    expect(await screen.findByText('Fitting 24')).toBeInTheDocument();
    expect(laufendFragen[laufendFragen.length - 1].anzahl.Offen).toBe(40);
  });

  it('eine Änderung im Kanal fragt „Laufend“ neu', async () => {
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();
    expect(await screen.findByText(/Kupferrohr 15mm/)).toBeInTheDocument();
    anforderungen = [...anforderungen, anforderung({ id: 'o2', materialName: 'Neues Eckventil' })];
    await act(async () => laufendGeaendert());
    expect(await screen.findByText(/Neues Eckventil/)).toBeInTheDocument();
  });

  it('bleibt gleich: der Arbeitsstand kommt für die Einkaufsliste', async () => {
    anforderungen = [anforderung({ id: 'e1', status: 'In Bearbeitung', beschaffung: 'einkauf', supplierId: 'gh1', materialName: 'Bestellfitting' })];
    zeige();
    await userEvent.click(await bereich(/^Einkauf/));
    expect(await screen.findByText(/Bestellfitting/)).toBeInTheDocument();
    expect(offeneAbos).toBe(1);
  });
});

describe('Anforderungen — die jüngsten erst, wenn ein Reiter sie zeigt', () => {
  it('„Laufend“ holt sie nicht; „Erledigt“ holt sie einmal, und zurück bleibt es dabei', async () => {
    anforderungen = [anforderung({ id: 'o1' }), anforderung({ id: 'e1', status: 'Erledigt', materialName: 'Fitting erledigt' })];
    zeige();
    expect(await screen.findByText(/Kupferrohr 15mm/)).toBeInTheDocument();
    expect(abos).toBe(0);
    await userEvent.click(await waitFor(() => handlung({ name: 'Erledigt' })));
    expect(await screen.findByText(/Fitting erledigt/)).toBeInTheDocument();
    expect(abos).toBe(1);
    await userEvent.click(handlung({ name: 'Laufend' }));
    expect(await screen.findByText(/Kupferrohr 15mm/)).toBeInTheDocument();
    expect(abos).toBe(1);
  });

  it('bleibt gleich: unter „Retouren“ stehen die erfassten Retouren da', async () => {
    anforderungen = [anforderung({ id: 'r1', transactionType: 'return', status: 'Erledigt', materialName: 'Retoure Bogen' })];
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /^Retouren/ })));
    expect(await screen.findByText(/Retoure Bogen/)).toBeInTheDocument();
    expect(abos).toBe(1);
  });
});

describe('Anforderungen — Reiter und Abzeichen widersprechen sich nicht', () => {
  it('nennt den Reiter „Laufend“, weil er mehr zählt als das „offen“ im Menü', async () => {
    // Prüflauf 24.09.2026, F13: Menü „1 offene", Reiter „Offen 3".
    anforderungen = [
      anforderung({ id: 'a', status: 'Offen' }),
      anforderung({ id: 'b', status: 'In Bearbeitung' }),
      anforderung({ id: 'c', status: 'Abholbereit' }),
    ];
    zeige();
    // Geschützt bleibt der Name. Seit Runde 6 (G6) ohne Zahl: „Laufend“ ist Bestand (E26).
    expect(await bereich(/^Laufend$/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^Offen\s*\d/ })).not.toBeInTheDocument();
  });
});

/*
  DIE LISTENLEISTE WIE ÜBER JEDER LISTE (Testbericht Runde 6, G6; E26), seit
  Paket 16 IM BLATT (D3-B14): die Bereiche zuerst, Suche und Baustelle in der
  Karte, die sie filtern. Gegenprobe: mit der Leiste über der Karte liegt das
  Feld in keiner Karte und die Bereiche folgen ihm — rot.
*/
describe('Anforderungen — eine Listenleiste (Runde 6, G6)', () => {
  it('die Bereiche stehen über dem Blatt, Suche und Baustelle in einer Leiste darin (D3-B14)', async () => {
    anforderungen = [anforderung({ id: 'o1', projectNumber: '2026-042' })];
    const { container } = zeige();
    const feld = await screen.findByRole('combobox', { name: 'Anforderungen nach Baustelle filtern' });
    const leiste = feld.closest('.listenleiste')!;
    expect(leiste).not.toBeNull();
    const blatt = leiste.closest('.karte');
    expect(blatt).not.toBeNull();
    const bereiche = screen.getByRole('group', { name: 'Bereich' });
    expect(blatt!.contains(bereiche)).toBe(false);
    expect(bereiche.compareDocumentPosition(leiste) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(leiste as HTMLElement).getByRole('searchbox', { name: 'Suche' })).toBeInTheDocument();
    expect(feld.closest('.listenleiste-zusatz')).not.toBeNull();
    expect(container.querySelectorAll('.listenleiste')).toHaveLength(1);
  });

  it('sucht auch bei wenigen Anforderungen — und findet', async () => {
    anforderungen = [
      anforderung({ id: 'o1', materialName: 'Kugelhahn' }),
      anforderung({ id: 'o2', materialName: 'Muffe', userName: 'Erna Beispiel' }),
    ];
    zeige();
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Suche' }), 'Erna');
    await waitFor(() => expect(screen.queryByText('Kugelhahn')).toBeNull());
    expect(screen.getByText('Muffe')).toBeInTheDocument();
  });

  it('„Laufend“ und „Retouren“ ohne Zahl — sie zählen Bestand', async () => {
    anforderungen = [
      anforderung({ id: 'a', status: 'Offen' }),
      anforderung({ id: 'r', status: 'Erledigt', transactionType: 'return', condition: 'neu' }),
    ];
    zeige();
    expect(await bereich('Laufend')).toBeInTheDocument();
    expect(handlung({ name: 'Retouren' })).toBeInTheDocument();
    expect(handlung({ name: 'Erledigt' })).toBeInTheDocument();
  });

  it('gleich geblieben: „Einkauf“ zählt weiter, was zu bestellen ist; dort keine Suche und keine Baustelle', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'In Bearbeitung', beschaffung: 'einkauf', supplierId: 'gh1', projectNumber: '2026-042' })];
    zeige();
    await userEvent.click(await bereich(/^Einkauf 1$/));
    expect(await screen.findByText('Zu bestellen')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Bereich' })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Anforderungen nach Baustelle filtern' })).toBeNull();
  });

  it('gleich geblieben: bei den Retouren keine Auswahl der Baustelle', async () => {
    anforderungen = [
      anforderung({ id: 'o1', projectNumber: '2026-042' }),
      anforderung({ id: 'r', status: 'Erledigt', transactionType: 'return', condition: 'neu', projectNumber: '2026-042' }),
    ];
    zeige();
    await userEvent.click(await bereich('Retouren'));
    expect(await screen.findByRole('searchbox', { name: 'Suche' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Anforderungen nach Baustelle filtern' })).toBeNull();
  });
});

/*
  DIE ZEILE UNTER „ERLEDIGT“ (E27; Runde 6, G6; seit Paket 16 D3-P7): vor dem
  Pfeil steht in jeder Zeile dasselbe, die Menge — Eil und Herkunft darunter
  schieben nichts hin und her. Der Name steht allein: mit Marken im Titel war
  er gekürzt. Gegenprobe: mit den Marken im Namen ist der erste Vergleich rot.
*/
describe('Anforderungen — „Erledigt“ mit Name, Menge und Herkunft an fester Stelle', () => {
  it('der Name steht allein, rechts die Menge vor dem Pfeil, Eil und Herkunft darunter', async () => {
    anforderungen = [
      anforderung({ id: 'a', materialName: 'Kugelhahn', status: 'Erledigt', isUrgent: true, beschaffung: 'lager' }),
      anforderung({ id: 'b', materialName: 'Muffe', status: 'Erledigt' }),
    ];
    render(
      <MemoryRouter initialEntries={['/anforderungen?reiter=erledigt']}>
        <ToastProvider>
          <AdminOrdersView />
        </ToastProvider>
      </MemoryRouter>,
    );
    const knopf = await waitFor(() => handlung({ name: 'Kugelhahn' }));
    expect(knopf.closest('li')!.querySelector('.zeile-meta')).toHaveTextContent(/Eil\s· Aus Lager$/);
    const zeilen = document.querySelectorAll('li.zeile');
    expect(zeilen).toHaveLength(2);
    for (const zeile of zeilen) {
      const menge = zeile.querySelector('.zeile-wert')!;
      expect(menge).toHaveTextContent('2');
      expect(menge.nextElementSibling).toHaveClass('zeile-pfeil');
    }
  });
});

/*
  PAKET 16 — DIE ARBEITSZEILE UND IHR FENSTER.
  Gegenproben (gesehen): mit dem Stand davor stehen „×12 Stk“ hinter dem
  Namen, „Liefertermin … überschritten“ ohne Zeichen im grauen Text, kein
  „frei“ und „Teilweise aus Lager …“ als Zweitknopf — jede Prüfung rot.
*/
describe('Anforderungen — Paket 16', () => {
  const A = '11111111-1111-4111-8111-111111111111';

  it('D3-P7: Material, Menge mit Einheit, Person und Baustelle als Stempel; der Pfeil zeigt, dass sie öffnet (D3-B16)', async () => {
    anforderungen = [anforderung({ id: 'o1', quantity: 2.5, einheit: 'm', userName: 'Max Mustermann', projectNumber: 'B-2026-0147' })];
    zeige();
    const zeile = (await screen.findByText('Kupferrohr 15mm')).closest('li')!;
    expect(zeile.querySelector('.anf-menge')).toHaveTextContent(/^2,5 m$/);
    expect(within(zeile).getByText('B-2026-0147')).toHaveClass('zeile-nr');
    expect(zeile.querySelector('.arbeitszeile-inhalt > .zeile-pfeil')).not.toBeNull();
    expect(zeile).not.toHaveTextContent('×');
  });

  it('D3-16: ein überfälliger Liefertermin trägt das Zeichen, ein künftiger nicht', async () => {
    const bestellt = { status: 'In Bearbeitung' as const, beschaffung: 'einkauf' as const, supplierId: 'gh1', bestelltAm: new Date(2026, 7, 20).getTime() as never };
    anforderungen = [
      anforderung({ id: 'o1', materialName: 'Spät', ...bestellt, liefertermin: '2026-09-01' }),
      anforderung({ id: 'o2', materialName: 'Rechtzeitig', ...bestellt, liefertermin: '2026-09-02' }),
    ];
    zeige();
    expect(await screen.findByText('Lieferung überfällig seit Di 01.09.')).toHaveClass('stand-fehl');
    expect(screen.getByText('Liefertermin Mi 02.09.').className).not.toMatch(/stand/);
  });

  it('D3-10, D3-T17: im Fenster der ganze Name des Großhändlers, die Person einmal mit dem Tag, der Weg zum Einkauf', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'In Bearbeitung', beschaffung: 'einkauf', supplierId: 'gh1',
      bestelltAm: new Date(2026, 7, 20).getTime() as never, userName: 'Max Mustermann', createdAt: new Date(2026, 7, 19, 8).getTime() as never })];
    zeige();
    const fenster = await oeffnen();
    expect(within(fenster).getByText('Beschaffung').nextSibling).toHaveTextContent(/^Bestellt bei Holter$/);
    expect(within(fenster).getAllByText(/Max Mustermann/)).toHaveLength(1);
    expect(within(fenster).getByText('Angefordert von').nextSibling).toHaveTextContent('Max Mustermann am Mi 19.08.');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Zum Einkauf' }));
    await waitFor(() => expect(handlung({ name: /^Einkauf/ })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('D3-C7: zeigt, was im Lager frei ist — und bietet die Einkaufsliste an, wenn es nicht reicht', async () => {
    freiImLager = new Map([[A, { bestand: 5, zugesagt: 1, geplant: 0, frei: 4 }]]);
    anforderungen = [
      anforderung({ id: 'o1', materialName: 'Reicht', materialId: A, quantity: 4, einheit: 'Stk' }),
      anforderung({ id: 'o2', materialName: 'Fehlt', materialId: A, quantity: 5, einheit: 'Stk' }),
    ];
    zeige();
    expect(await screen.findByText('4 Stk frei')).not.toHaveClass('stand-warn');
    expect(screen.getByText('Nur 4 Stk frei')).toHaveClass('stand-warn');

    let fenster = await oeffnen('Fehlt');
    let fuss = fenster.querySelector('.fensteraktionen') as HTMLElement;
    // Der Zweitknopf; ein Teil aus dem Lager bleibt erreichbar, im ⋯.
    expect(within(fuss).getByRole('button', { name: 'Aus Lager' })).toBeInTheDocument();
    expect(handlung({ name: 'Teilweise aus Lager …' }, fenster)).toHaveAttribute('role', 'menuitem');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(fuss).getByRole('button', { name: 'Auf die Einkaufsliste' }));
    const dialog = await screen.findByRole('dialog', { name: 'Auf die Einkaufsliste?' });
    await userEvent.click(handlung({ name: 'Auf die Liste' }, dialog));
    await waitFor(() => expect(aufEinkaufsliste).toHaveBeenCalledWith('o2', null, 'Offen'));

    // Bleibt gleich, wo es reicht: „Teilweise“ als Zweitknopf, die Einkaufsliste im ⋯.
    fenster = await oeffnen('Reicht');
    fuss = fenster.querySelector('.fensteraktionen') as HTMLElement;
    expect(within(fuss).getByRole('button', { name: 'Teilweise aus Lager …' })).toBeInTheDocument();
    expect(handlung({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, fenster)).toHaveAttribute('role', 'menuitem');
  });

  it('D3-C7: bis die Antwort da ist, hält ein Platzhalter die Stelle; scheitert sie, steht nichts Falsches da', async () => {
    let antworten: (() => void) | undefined;
    freiWarten = new Promise<void>((_, nein) => { antworten = () => nein(new Error('kein Netz')); });
    anforderungen = [anforderung({ id: 'o1', materialId: A })];
    zeige();
    const zeile = (await screen.findByText('Kupferrohr 15mm')).closest('li')!;
    expect(zeile.querySelector('.anf-stand .skeleton')).not.toBeNull();
    await act(async () => antworten!());
    await waitFor(() => expect(zeile.querySelector('.skeleton')).toBeNull());
    expect(zeile).not.toHaveTextContent(/frei/i);
  });

  it('D3-C13: „Material anfordern“ steht im Kopf der Seite', async () => {
    zeige();
    expect(await screen.findByRole('link', { name: 'Material anfordern' })).toHaveAttribute('href', '/material');
  });

  it('ein technischer Ladefehler steht nie im Klartext da (E-T)', async () => {
    ladefehler = 'relation "public.material_orders" does not exist';
    zeige();
    expect(await screen.findByText('Die Anforderungen konnten nicht geladen werden.')).toBeInTheDocument();
    expect(screen.queryByText(/relation/)).toBeNull();
  });
});

describe('Anforderungen — die Reihenfolge der Arbeit', () => {
  it('stellt Eilzustellungen an den Anfang ihrer Gruppe', async () => {
    /**
     * Eine Eilzustellung ging zwischen zwanzig gewöhnlichen Zeilen unter,
     * obwohl genau sie den Anlass zum Handeln gibt.
     */
    anforderungen = [
      anforderung({ id: 'a', materialName: 'Gewöhnlich', status: 'Offen',
        createdAt: { toDate: () => new Date('2026-09-01T07:00:00Z') } as never }),
      anforderung({ id: 'b', materialName: 'Eilig', status: 'Offen', isUrgent: true,
        createdAt: { toDate: () => new Date('2026-09-01T09:00:00Z') } as never }),
    ];
    zeige();

    const zeilen = await screen.findAllByRole('listitem');
    expect(within(zeilen[0]).getByText('Eilig')).toBeInTheDocument();
  });

  it('trennt die Arbeitsschritte in eigene Gruppen', async () => {
    // Vorher lagen Offen, In Bearbeitung und Abholbereit in einer Liste — man
    // musste jede Zeile lesen, um zu wissen, was als Nächstes zu tun ist.
    anforderungen = [
      anforderung({ id: 'a', status: 'Offen' }),
      anforderung({ id: 'b', status: 'Abholbereit' }),
    ];
    zeige();

    // Nur die Gruppenüberschriften (h3), nicht der Kartentitel darüber.
    const gruppen = await screen.findAllByRole('heading', { level: 3 });
    // Seit der Planlinie (E30) steht die Anzahl im Dokument VOR dem Titel;
    // geprüft werden weiter Reihenfolge, Name und Anzahl der Gruppen.
    const titel = gruppen.map((h) => (h.textContent ?? '').replace(/[·\s]/g, ''));
    expect(titel).toEqual(['1Offen', '1Abholbereit']);
  });

  it('hält Erledigtes und Retouren aus dem offenen Reiter heraus', async () => {
    anforderungen = [
      anforderung({ id: 'a', status: 'Erledigt' }),
      anforderung({ id: 'b', status: 'Offen', transactionType: 'return', condition: 'neu' }),
    ];
    zeige();

    expect(await screen.findByText('Aktuell keine offenen Anforderungen.')).toBeInTheDocument();
  });

  it('führt eine Retoure unter Retouren, auch wenn ihr Status „Offen“ lautet', async () => {
    // Die Zuordnung hängt am transactionType, nicht am Status. Liefe sie über
    // den Status, verschwände eine Retoure aus beiden Reitern.
    anforderungen = [
      anforderung({ id: 'b', status: 'Offen', transactionType: 'return', condition: 'neu' }),
    ];
    zeige();

    await userEvent.click(await bereich(/^Retouren/));
    expect(await screen.findByText('Neu / OVP', { exact: false })).toBeInTheDocument();
  });

  it('bietet einer Retoure keine Statusauswahl an', async () => {
    // Sie ist bei der Erfassung bereits abgeschlossen und gebucht. Ein
    // zweites „Erledigt" darüber wäre ein zweiter Lagerzugriff.
    anforderungen = [
      anforderung({ id: 'b', status: 'Erledigt', transactionType: 'return', condition: 'neu' }),
    ];
    zeige();

    await userEvent.click(await bereich(/^Retouren/));
    await screen.findByText('Neu / OVP', { exact: false });
    // Im Seitenfenster steht kein Status zur Wahl — nur das Löschen.
    const fenster = await oeffnen();
    expect(within(fenster).queryByRole('button', { name: /setzen$/ })).toBeNull();
    // E72: eine Retoure heißt beim Löschen auch Retoure — im Knopf und in der Rückfrage.
    await userEvent.click(handlung({ name: 'Retoure löschen …' }, fenster));
    expect(await screen.findByRole('dialog', { name: 'Retoure löschen?' })).toBeInTheDocument();
  });
});

describe('Anforderungen — die Notiz des Monteurs', () => {
  it('steht in einer eigenen Zeile — vorgelesen mit „Notiz:“ davor, zu sehen ohne (D3-T17)', async () => {
    /*
      GEMELDET: „die Notiz wird nirgends angezeigt". Sie hing im selben Grau
      an Name und Baustelle und ging darin unter.
    */
    anforderungen = [anforderung({ id: 'o1', note: 'Bitte bis Donnerstag', projectNumber: 'B-2026-0001' })];
    zeige();

    const notiz = await screen.findByText('Bitte bis Donnerstag', { exact: false });
    expect(notiz.tagName).toBe('SPAN');
    expect(notiz).toHaveTextContent(/^Notiz: Bitte bis Donnerstag$/);
    // Die eigene Zeile gibt `anf-zusatz` (lot-material.css), der Vorsatz ist nur für die Vorlesehilfe.
    expect(notiz).toHaveClass('anf-zusatz');
    expect(within(notiz).getByText('Notiz:')).toHaveClass('sr-only');
  });

  // D1-C3. GEGENPROBE (gesehen): ohne die Zeile sieht das Lager das Datum nirgends.
  it('zeigt „Gebraucht bis“ in der Zeile und im Fenster — und ohne Angabe nichts', async () => {
    anforderungen = [
      anforderung({ id: 'o1', gebrauchtBis: '2026-12-25', projectNumber: 'B-2026-0001' }),
      anforderung({ id: 'o2', materialName: 'Dichtung', projectNumber: 'B-2026-0001' }),
    ];
    zeige();
    expect(await screen.findAllByText('Gebraucht bis Fr 25.12.')).toHaveLength(1);
    await userEvent.click(await screen.findByText(/Kupferrohr 15mm/));
    const fenster = await screen.findByRole('dialog');
    expect(within(fenster).getByText('Gebraucht bis')).toBeInTheDocument();
    expect(within(fenster).getByText('Fr 25.12.')).toBeInTheDocument();
  });

  it('lässt die Zeile weg, wenn es keine Notiz gibt', async () => {
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();
    await screen.findByText('Kupferrohr 15mm');
    expect(screen.queryByText(/Notiz:/)).toBeNull();
  });
});

describe('Anforderungen — suchen und filtern', () => {
  it('durchsucht Material, Besteller, Baustelle und Notiz', async () => {
    anforderungen = Array.from({ length: 10 }, (_, i) =>
      anforderung({ id: `o${i}`, materialName: `Ding ${i}`, userName: i === 3 ? 'Erna Beispiel' : 'Max' }),
    );
    zeige();

    await userEvent.type(await screen.findByRole('searchbox', { name: /Suche/ }), 'Erna');
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByText('Ding 3')).toBeInTheDocument();
  });

  it('sagt bei einer erfolglosen Suche, wonach gesucht wurde', async () => {
    anforderungen = Array.from({ length: 10 }, (_, i) => anforderung({ id: `o${i}` }));
    zeige();

    await userEvent.type(await screen.findByRole('searchbox', { name: /Suche/ }), 'Wasserhahn');
    expect(await screen.findByText(/Gesucht wurde „.+“ in Material, Person und Baustelle\./)).toBeInTheDocument();
  });

  /*
    SUCHE ÜBER ALLE ANFORDERUNGEN (17 I). Gegenprobe: mit der alten Suche im
    Geladenen schlagen beide fehl; die beiden Prüfungen darüber bleiben, wie
    sie waren.
  */
  it('findet im Archiv auch eine Anforderung jenseits der geladenen — und öffnet sie im Seitenfenster', async () => {
    anforderungen = Array.from({ length: 10 }, (_, i) => anforderung({ id: `o${i}`, materialName: `Ding ${i}`, status: 'Erledigt' }));
    nurAufDemServer = [anforderung({ id: 'alt', materialName: 'Uralt-Ventil', status: 'Erledigt', userName: 'Erna Beispiel' })];
    render(
      <MemoryRouter initialEntries={['/anforderungen?reiter=erledigt']}>
        <ToastProvider>
          <AdminOrdersView />
        </ToastProvider>
      </MemoryRouter>,
    );
    await userEvent.type(await screen.findByRole('searchbox', { name: /Suche/ }), 'Uralt');
    expect(await screen.findByText('Uralt-Ventil')).toBeInTheDocument();
    expect(sucheAnforderungen).toHaveBeenLastCalledWith('perl', 'Uralt');
    const fenster = await oeffnen(/^Uralt-Ventil/);
    expect(within(fenster).getAllByText(/Erna Beispiel/).length).toBeGreaterThan(0);
    // Während gesucht wird, geht es über alle — kein „Weitere laden“.
    expect(screen.queryByRole('button', { name: /Weitere Anforderungen laden/ })).toBeNull();
  });

  // E84: aus der Baustellenakte kommt die Nummer in der Adresse — gesucht wird über alle Anforderungen.
  it('übernimmt die Suche aus der Adresse (Baustellenakte → „Alle Anforderungen“)', async () => {
    anforderungen = [anforderung({ id: 'a', materialName: 'Rohr', projectNumber: '2026-101' }), anforderung({ id: 'b', materialName: 'Fremdes Ventil', projectNumber: '2026-999' })];
    render(
      <MemoryRouter initialEntries={['/anforderungen?suche=2026-101']}>
        <ToastProvider>
          <AdminOrdersView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('searchbox', { name: /Suche/ })).toHaveValue('2026-101');
    await waitFor(() => expect(sucheAnforderungen).toHaveBeenLastCalledWith('perl', '2026-101'));
    expect(await screen.findByText('Rohr')).toBeInTheDocument();
    expect(screen.queryByText('Fremdes Ventil')).toBeNull();
  });

  it('ist die Suche über alle nicht erreichbar, sagt sie es — und sucht im Geladenen', async () => {
    sucheAnforderungen.mockRejectedValueOnce(new Error('offline'));
    anforderungen = Array.from({ length: 10 }, (_, i) =>
      anforderung({ id: `o${i}`, materialName: `Ding ${i}`, userName: i === 3 ? 'Erna Beispiel' : 'Max' }));
    zeige();
    await userEvent.type(await screen.findByRole('searchbox', { name: /Suche/ }), 'E');
    expect(await screen.findByText(/Die Suche über alle Anforderungen ist gerade nicht erreichbar/)).toBeInTheDocument();
    expect(screen.getByText('Ding 3')).toBeInTheDocument();
  });

});

describe('Anforderungen — löschen', () => {
  /*
    ANGEPASST (10.11.2026): gelöscht wird über `anforderung_loeschen` mit dem
    geprüften Stand, nicht mehr an der Tabelle — die Rückfrage nennt so die
    Folge im Bestand. Was der Test sichert, bleibt: erst nach der Rückfrage.
  */
  it('löscht erst nach der Rückfrage', async () => {
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();

    const fenster = await oeffnen();
    await userEvent.click(handlung({ name: /Anforderung löschen/ }, fenster));
    expect(loeschen).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog', { name: 'Anforderung löschen?' });
    // Gleich geblieben: ohne Gegenbuchung derselbe Satz wie bisher.
    expect(await within(dialog).findByText('„Kupferrohr 15mm“ (2) wird entfernt.')).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Löschen' }, dialog));
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('o1', []));
    expect(await screen.findByText('Anforderung gelöscht')).toBeInTheDocument();
  });

  it('nennt bei einer verbuchten Anforderung, um wie viel der Bestand korrigiert wird', async () => {
    const erwartet = [{ material_id: 'm1', menge: 2 }];
    loeschenPruefen.mockResolvedValue({
      art: 'moeglich',
      erwartet,
      gegenbuchung: [{ materialId: 'm1', name: 'Kupferrohr 15mm', einheit: 'm', ortId: null, ort: 'Hauptlager', menge: 2 }],
    });
    loeschen.mockResolvedValue({ art: 'geloescht', gegenbuchung: [{ menge: 2 }] });
    anforderungen = [anforderung({ id: 'o1', status: 'Erledigt', processed: true })];
    zeige();
    await userEvent.click(await bereich(/^Erledigt/));
    await userEvent.click(handlung({ name: /Anforderung löschen/ }, await oeffnen()));
    const dialog = await screen.findByRole('dialog', { name: 'Anforderung löschen?' });
    expect(await within(dialog).findByText(/Der Bestand wird um \+2 m Kupferrohr 15mm \(Hauptlager\) korrigiert/)).toBeInTheDocument();
    expect(loeschenPruefen).toHaveBeenCalledWith('o1');
    await userEvent.click(handlung({ name: 'Löschen' }, dialog));
    // Mit genau dem geprüften Stand.
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('o1', erwartet));
    expect(await screen.findByText('Anforderung gelöscht — der Bestand ist zurückgebucht')).toBeInTheDocument();
  });

  it('nennt den Grund, wenn Löschen nicht sauber geht — und löscht nicht', async () => {
    loeschenPruefen.mockResolvedValue({ art: 'abgewiesen', grund: 'Schon abgerechnet — die Rechnung reicht bis 30.09.2026.' });
    anforderungen = [anforderung({ id: 'o1', status: 'Erledigt', processed: true })];
    zeige();
    await userEvent.click(await bereich(/^Erledigt/));
    await userEvent.click(handlung({ name: /Anforderung löschen/ }, await oeffnen()));
    const dialog = await screen.findByRole('dialog', { name: 'Anforderung löschen?' });
    expect(await within(dialog).findByText(/Löschen geht hier nicht: Schon abgerechnet/)).toBeInTheDocument();
    expect(handlung({ name: 'Löschen' }, dialog)).toBeDisabled();
    expect(loeschen).not.toHaveBeenCalled();
  });
});

describe('Anforderungen — wenn das Laden scheitert', () => {
  it('zeigt den Fehler, statt „nichts angefordert“ zu behaupten', async () => {
    ladefehler = 'Fehlende Berechtigung';
    zeige();
    expect(await screen.findByText(/Fehlende Berechtigung/)).toBeInTheDocument();
    expect(screen.queryByText('Aktuell keine offenen Anforderungen.')).not.toBeInTheDocument();
  });
});

/**
 * ZWEI GRENZEN, DIE LEICHT ZU VERWECHSELN SIND.
 *
 * „Weitere anzeigen" im Archiv hebt die ANZEIGE-Grenze an: es zeigt mehr von
 * dem, was schon geladen ist. Die ABFRAGE-Grenze stand fest bei zweihundert
 * und liess sich gar nicht anheben.
 *
 * Aufgefallen ist das erst beim Archiv: es wächst mit jeder erledigten
 * Anforderung, und ab der zweihundertsten fehlten die ältesten. Die Suche
 * fand sie nicht, und nichts unterschied das von „gibt es nicht" — derselbe
 * Fehler wie bei den Baustellen im September, nur eine Ansicht weiter.
 */
describe('Anforderungen — wie weit die Abfrage reicht', () => {
  const viele = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      ({
        id: `o${i}`,
        companyId: 'perl',
        materialName: `Artikel ${i}`,
        quantity: 1,
        // Der Reiter „aktiv“ ist die Vorgabe und zeigt nur Offene.
        status: 'Offen',
        transactionType: 'order',
        userId: 'u1',
        userName: 'Max Mustermann',
        projectNumber: '2026-001',
      }) as unknown as WithId<MaterialOrder>,
    );

  it('holt mit der Grenze, nicht unbegrenzt', async () => {
    anforderungen = viele(3);
    zeige();
    await screen.findByText(/Artikel 0/);
    expect(letzteHolgrenze).toBe(200);
  });

  it('schweigt, solange die Grenze nicht greift', async () => {
    anforderungen = viele(3);
    zeige();
    await screen.findByText(/Artikel 0/);
    expect(
      screen.queryByRole('button', { name: /Weitere Anforderungen laden/ }),
    ).not.toBeInTheDocument();
  });

  /*
    ANGEPASST (10.11.2026): die Abfrage-Grenze gilt nur noch für „Erledigt“
    und „Retouren“. „Laufend“ kommt aus dem Arbeitsstand ohne Grenze —
    dort gäbe es nichts nachzuladen.
  */
  it('sagt es, sobald die Grenze erreicht ist, und holt dann mehr', async () => {
    anforderungen = viele(200).map((o) => ({ ...o, status: 'Erledigt' as const }));
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await bereich(/^Erledigt/));
    await screen.findByText(/Artikel 0/);

    // Seit 12.10.2026 (17 I) sucht die Suche über alle — der frühere Satz „nur in diesen gesucht“ wäre falsch.
    expect(screen.getByText(/200 von möglicherweise mehr geladen\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/nur in diesen gesucht/)).toBeNull();
    await nutzer.click(handlung({ name: /Weitere Anforderungen laden/ }));
    expect(letzteHolgrenze).toBe(400);
  });
});

/**
 * DER LAGERIST HAKT AB. „Aus Lager" macht die Anforderung abholbereit (der
 * Monteur bekommt seine Meldung), „Nicht auf Lager" schickt sie auf die
 * Einkaufsliste. Beides nur, solange noch niemand nachgesehen hat.
 */
/*
  DER ARBEITSSTAND OHNE ALTERSGRENZE (Prüfbericht 10.11.2026): „Laufend“ und
  die Einkaufsliste zeigten nur, was unter den 200 jüngsten Anforderungen
  stand. Startseite und Menü zählten alle offenen — ihr Verweis führte ins
  Leere, und „Geliefert“ ließ sich nicht buchen.
*/
describe('Anforderungen — der Arbeitsstand reicht hinter die jüngsten 200', () => {
  const erledigte = Array.from({ length: 200 }, (_, i) =>
    anforderung({ id: `e${i}`, materialName: `Erledigt ${i}`, status: 'Erledigt', processed: true }));

  it('eine offene Anforderung hinter 200 erledigten steht unter „Laufend“', async () => {
    anforderungen = [...erledigte, anforderung({ id: 'alt', materialName: 'Altes Eckventil' })];
    zeige();
    expect(await screen.findByText('Altes Eckventil')).toBeInTheDocument();
    // Seit 15.11.2026 aus der Datenbank, über alle offenen — nicht aus den jüngsten.
    expect(laufendFragen.length).toBeGreaterThan(0);
  });

  it('… und auf der Einkaufsliste, samt Zahl am Reiter', async () => {
    anforderungen = [
      ...erledigte,
      anforderung({ id: 'alt', materialName: 'Altes Eckventil', status: 'In Bearbeitung', beschaffung: 'einkauf', supplierId: 'gh1' }),
    ];
    zeige();
    expect(await bereich(/^Einkauf 1$/)).toBeInTheDocument();
    await userEvent.click(await bereich(/^Einkauf/));
    expect(await screen.findByText(/Altes Eckventil/)).toBeInTheDocument();
  });

  it('der Filter von der Startseite findet die überfällige Lieferung', async () => {
    anforderungen = [
      ...erledigte,
      anforderung({ id: 'alt', materialName: 'Altes Eckventil', status: 'In Bearbeitung', beschaffung: 'einkauf',
        supplierId: 'gh1', bestelltAm: Date.now() as never, liefertermin: '2026-08-20' }),
    ];
    render(
      <MemoryRouter initialEntries={['/anforderungen?filter=bestellt-ueberfaellig']}>
        <ToastProvider>
          <AdminOrdersView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Altes Eckventil')).toBeInTheDocument();
  });

  it('gleich geblieben: „Erledigt“ zeigt die geladenen, mit „Weitere laden“ an der Grenze', async () => {
    anforderungen = [...erledigte, anforderung({ id: 'alt', materialName: 'Altes Eckventil' })];
    zeige();
    await userEvent.click(await bereich(/^Erledigt/));
    expect(await screen.findByText('Erledigt 0')).toBeInTheDocument();
    expect(handlung({ name: /Weitere Anforderungen laden/ })).toBeInTheDocument();
    expect(screen.queryByText('Altes Eckventil')).not.toBeInTheDocument();
  });
});

/*
  M5/F5 (16.11.2026): TEILMENGEN. „Aus Lager“ war alles oder nichts, und
  „Abgeholt“ kannte nur die ganze Menge.
*/
describe('Teilmengen (M5)', () => {
  it('„Aus Lager“ weist mangels Freiem ab: gleich die Frage nach dem Teil — 6 aus dem Lager, 4 zum Großhändler', async () => {
    ausLager.mockRejectedValueOnce(new Error('Im Lager sind nur 6 Stk frei (6 im Regal, 0 schon zugesagt) — angefordert sind 10.'));
    ausLagerTeil.mockClear();
    anforderungen = [anforderung({ id: 'o1', materialId: 'm1', quantity: 10 })];
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /^Aus Lager: Kupferrohr 15mm/ })));
    const dialog = await screen.findByRole('dialog', { name: 'Teilweise aus dem Lager?' });
    expect(within(dialog).getByText(/Im Lager sind nur 6 Stk frei/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Aus dem Lager'), '6');
    expect(within(dialog).getByText(/Der Rest — 4 — geht auf die Einkaufsliste/)).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText('Großhändler'), 'gh1');
    await userEvent.click(handlung({ name: 'Aus dem Lager' }, dialog));
    await waitFor(() => expect(ausLagerTeil).toHaveBeenCalledWith('o1', 'Offen', 6, 'einkauf', 'gh1', 10));
  });

  it('auch ohne Abweisung aus dem Fenster der Anforderung — der Rest bleibt offen, wenn gewählt', async () => {
    ausLagerTeil.mockClear();
    anforderungen = [anforderung({ id: 'o1', quantity: 10 })];
    zeige();
    await userEvent.click(handlung({ name: 'Teilweise aus Lager …' }, await oeffnen()));
    const dialog = await screen.findByRole('dialog', { name: 'Teilweise aus dem Lager?' });
    // Mehr als angefordert gibt es nicht — der Knopf bleibt gesperrt.
    await userEvent.type(within(dialog).getByLabelText('Aus dem Lager'), '11');
    expect(handlung({ name: 'Aus dem Lager' }, dialog)).toBeDisabled();
    await userEvent.clear(within(dialog).getByLabelText('Aus dem Lager'));
    await userEvent.type(within(dialog).getByLabelText('Aus dem Lager'), '3');
    await userEvent.selectOptions(within(dialog).getByLabelText('Der Rest'), 'offen');
    await userEvent.click(handlung({ name: 'Aus dem Lager' }, dialog));
    await waitFor(() => expect(ausLagerTeil).toHaveBeenCalledWith('o1', 'Offen', 3, 'offen', null, 10));
  });

  it('„Abgeholt“ mit weniger: nur dieser Teil wird gebucht', async () => {
    statusSetzen.mockReset();
    statusSetzen.mockResolvedValue({ art: 'geaendert' });
    anforderungen = [anforderung({ id: 'o1', quantity: 10, status: 'Abholbereit', beschaffung: 'lager' })];
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /^Abgeholt: Kupferrohr 15mm/ })));
    const dialog = await screen.findByRole('dialog', { name: 'Anforderung abschließen?' });
    const feld = within(dialog).getByLabelText('Abgeholt');
    expect(feld).toHaveValue('10');
    await userEvent.clear(feld);
    await userEvent.type(feld, '6');
    expect(within(dialog).getByText(/\(6\) wird als erledigt gebucht/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Abschließen' }, dialog));
    await waitFor(() => expect(statusSetzen).toHaveBeenCalledWith('o1', 'Erledigt', expect.objectContaining({ von: 'Abholbereit', menge: 6, erwartet: 10 })));
  });

  it('Gleichbleiben: die ganze Menge abgeholt — der Aufruf wie bisher, ohne Menge', async () => {
    statusSetzen.mockReset();
    statusSetzen.mockResolvedValue({ art: 'geaendert' });
    anforderungen = [anforderung({ id: 'o1', quantity: 10, status: 'Abholbereit', beschaffung: 'lager' })];
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /^Abgeholt: Kupferrohr 15mm/ })));
    const dialog = await screen.findByRole('dialog', { name: 'Anforderung abschließen?' });
    await userEvent.click(handlung({ name: 'Abschließen' }, dialog));
    await waitFor(() => expect(statusSetzen).toHaveBeenCalled());
    expect(statusSetzen.mock.calls[0][2]).not.toHaveProperty('menge');
  });
});

describe('Anforderungen — Lager oder Einkauf', () => {
  it('„Aus Lager“ bucht die Zeile als Lagerware', async () => {
    anforderungen = [anforderung({ id: 'o1', materialId: 'm1' })];
    zeige();
    // Der Knopf in der Zeile nennt für die Vorlesehilfe auch die Anforderung.
    await userEvent.click(await waitFor(() => handlung({ name: /^Aus Lager: Kupferrohr 15mm/ })));
    await waitFor(() => expect(ausLager).toHaveBeenCalledWith('o1', 'Offen'));
    expect(aufEinkaufsliste).not.toHaveBeenCalled();
  });

  it('„Nicht auf Lager“ fragt nach dem Großhändler — mit Vorschlag aus dem Katalog', async () => {
    vorschlag = 'gh2';
    anforderungen = [anforderung({ id: 'o1', materialId: 'm1' })];
    zeige();
    // Seit dem Umbau im Seitenfenster der Anforderung.
    await userEvent.click(handlung({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, await oeffnen()));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Großhändler')).toHaveValue('gh2');
    await userEvent.selectOptions(within(dialog).getByLabelText('Großhändler'), 'gh1');
    await userEvent.click(handlung({ name: 'Auf die Liste' }, dialog));
    await waitFor(() => expect(aufEinkaufsliste).toHaveBeenCalledWith('o1', 'gh1', 'Offen'));
  });

  it('lässt den Großhändler offen, wenn „später zuordnen“ gewählt ist', async () => {
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();
    await userEvent.click(handlung({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, await oeffnen()));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Großhändler')).toHaveValue('');
    await userEvent.click(handlung({ name: 'Auf die Liste' }, dialog));
    await waitFor(() => expect(aufEinkaufsliste).toHaveBeenCalledWith('o1', null, 'Offen'));
  });

  it('bietet beides nicht mehr an, sobald entschieden ist — und zeigt, wie', async () => {
    anforderungen = [
      anforderung({ id: 'o1', materialName: 'Aus dem Regal', status: 'Abholbereit', beschaffung: 'lager' }),
      anforderung({ id: 'o2', materialName: 'Beim Händler', status: 'In Bearbeitung',
        beschaffung: 'einkauf', supplierId: 'gh1', bestelltAm: Date.now() as never }),
    ];
    zeige();
    await screen.findByText('Aus dem Regal');
    expect(screen.queryByRole('button', { name: /^Aus Lager/ })).not.toBeInTheDocument();
    expect(screen.getByText('Aus Lager')).toBeInTheDocument();
    expect(await screen.findByText('Bestellt bei Holter')).toBeInTheDocument();
  });

  /*
    NACH „AUS LAGER“ DOCH NICHT DA (Prüfbericht 10.11.2026): bisher blieb die
    Anforderung zugesagt, ohne Weg auf die Einkaufsliste.
  */
  it('„Nicht auf Lager“ auch nach „Aus Lager“ — mit dem erwarteten Stand „lager“', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Abholbereit', beschaffung: 'lager', processed: false })];
    zeige();
    await userEvent.click(handlung({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, await oeffnen()));
    const dialog = await screen.findByRole('dialog', { name: 'Auf die Einkaufsliste?' });
    expect(within(dialog).getByText(/Die Zusage aus dem Lager fällt weg/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Auf die Liste' }, dialog));
    await waitFor(() => expect(aufEinkaufsliste).toHaveBeenCalledWith('o1', null, 'Abholbereit', 'lager'));
  });

  it('Gegenprobe: abgeholt und verbucht bietet es nicht an', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Abholbereit', beschaffung: 'lager', processed: true })];
    zeige();
    const fenster = await oeffnen();
    expect(handlungDa({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, fenster)).toBe(false);
  });

  /*
    M-14 (Durchsicht 23.11.2026, Paket 6): direkt abgeholt, danach von Hand
    auf „Offen“ zurückgesetzt — der Bestand ist abgezogen. „Nicht auf Lager“
    bestellte sie ein zweites Mal, und sie hing danach unter „bestellt“.
    Gegenprobe: am Stand davor bot das Fenster es an (rot).
  */
  it('M-14: eine verbuchte, zurückgesetzte Anforderung bietet „Nicht auf Lager“ nicht an', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Offen', beschaffung: null, processed: true })];
    zeige();
    const fenster = await oeffnen();
    expect(handlungDa({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, fenster)).toBe(false);
  });

  it('Gleichbleiben: eine unverbuchte offene Anforderung bietet es an', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Offen', beschaffung: null, processed: false })];
    zeige();
    const fenster = await oeffnen();
    expect(handlungDa({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, fenster)).toBe(true);
  });

  it('zählt im Reiter „Einkauf“, was noch zu bestellen ist', async () => {
    anforderungen = [
      anforderung({ id: 'o1', status: 'In Bearbeitung', beschaffung: 'einkauf', supplierId: 'gh1' }),
      anforderung({ id: 'o2', status: 'In Bearbeitung', beschaffung: 'einkauf', supplierId: 'gh1',
        bestelltAm: Date.now() as never }),
    ];
    zeige();
    expect(await bereich(/^Einkauf 1$/)).toBeInTheDocument();
    await userEvent.click(await bereich(/^Einkauf/));
    expect(await screen.findByText('Zu bestellen')).toBeInTheDocument();
    expect(screen.getByText('Bestellt — noch nicht da')).toBeInTheDocument();
  });
  it('zählt eigenes Material des Büros im Reiter mit und zeigt es auf der Liste', async () => {
    lagerPosten = [
      { id: 'p1', companyId: 'perl', materialName: 'Kupferrohr 15', menge: 25, einheit: 'm', supplierId: 'gh1' },
      { id: 'p2', companyId: 'perl', materialName: 'Muffe', menge: 5, supplierId: 'gh1', bestelltAm: Date.now() },
    ];
    zeige();
    expect(await bereich(/^Einkauf 1$/)).toBeInTheDocument();
    await userEvent.click(await bereich(/^Einkauf/));
    expect((await screen.findByText('Kupferrohr 15')).closest('li')).toHaveTextContent('25 m');
    expect(screen.getByText(/fürs Lager/)).toBeInTheDocument();
  });

  it('sagt, wenn das eigene Material nicht geladen werden konnte', async () => {
    lagerFehler = true;
    zeige();
    await userEvent.click(await bereich(/^Einkauf/));
    expect(await screen.findByText(/eigene Material auf der Einkaufsliste konnte nicht geladen werden/)).toBeInTheDocument();
  });
});

describe('Anforderungen — eine ruhige Zeile (Prüflauf 24.09.2026, D11; Linie „Lot“, E4)', () => {
  it('trägt genau einen Knopf für den nächsten Schritt und legt alles andere ins Seitenfenster', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();
    const zeile = (await waitFor(() => handlung({ name: /^Aus Lager: Kupferrohr/ }))).closest('li')!;
    // In der Zeile: das Kästchen, der Inhalt, EIN Schritt — kein „⋯“, kein Löschen.
    expect(within(zeile).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? 'Inhalt'))
      .toEqual(['Inhalt', 'Aus Lager: Kupferrohr 15mm, 2']);
    expect(within(zeile).queryByRole('button', { name: /Weitere Aktionen/ })).toBeNull();

    const fenster = await oeffnen();
    // U4: im Fenster der nächste Schritt als Knopf, das Übrige im ⋯ — Status von Hand und Löschen dort.
    await userEvent.click(handlung({ name: /^Weitere Aktionen für Anforderung/ }, fenster));
    const eintraege = screen.getAllByRole('menuitem').map((b) => b.textContent);
    // Der aktuelle Status steht nicht zur Wahl, alle anderen schon; Löschen zuletzt.
    expect(eintraege).not.toContain('Auf „Offen“ setzen');
    expect(eintraege).toContain('Auf „Erledigt“ setzen');
    expect(eintraege).toContain('Nicht auf Lager – auf die Einkaufsliste');
    expect(eintraege[eintraege.length - 1]).toBe('Anforderung löschen …');
  });

  /*
    RUNDE 6, HINWEIS 7: „Abholbereit“ stand ohne Zeitpunkt im Verlauf, und
    welche Zeile „seit über 3 Tagen“ zählt, war nicht nachzuprüfen.
  */
  it('nennt an der Zeile, seit wann abholbereit — der Tag, nach dem gezählt wird (Hinweis 7)', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Abholbereit', abholbereitSeit: new Date(2026, 7, 28, 15, 0).getTime() as never })];
    zeige();
    const zeile = (await screen.findByText('Kupferrohr 15mm', { exact: false })).closest('li') as HTMLElement;
    expect(within(zeile).getByText('Abholbereit seit Fr 28.08.')).toBeInTheDocument();
  });

  it('zeigt im Verlauf einer erledigten Anforderung, wann sie abholbereit und wann erledigt wurde (Hinweis 7)', async () => {
    anforderungen = [anforderung({
      id: 'o1', status: 'Erledigt',
      abholbereitSeit: new Date(2026, 7, 28, 15, 0).getTime() as never,
      erledigtAm: new Date(2026, 8, 1, 7, 30).getTime() as never,
    })];
    render(
      <MemoryRouter initialEntries={['/anforderungen?reiter=erledigt']}>
        <ToastProvider>
          <AdminOrdersView />
        </ToastProvider>
      </MemoryRouter>,
    );
    const fenster = await oeffnen();
    const verlauf = within(fenster).getByRole('list', { name: 'Verlauf der Anforderung' });
    const punkte = within(verlauf).getAllByRole('listitem').map((l) => [
      l.querySelector('.lot-titel')?.textContent, l.querySelector('.lot-zeit')?.textContent ?? '',
    ]);
    expect(punkte.slice(-2)).toEqual([['Abholbereit', '28.08.2026, 15:00'], ['Erledigt', '01.09.2026, 07:30']]);
  });

  it('zeigt im Seitenfenster Notiz und Verlauf aus den Zeitstempeln', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'In Bearbeitung', note: 'Kiste im Keller',
      beschaffung: 'einkauf', supplierId: 'gh1', bestelltAm: new Date(2026, 8, 1, 10, 0).getTime() as never })];
    zeige();
    const fenster = await oeffnen();
    expect(within(fenster).getByText('Kiste im Keller')).toBeInTheDocument();
    const verlauf = within(fenster).getByRole('list', { name: 'Verlauf der Anforderung' });
    const punkte = within(verlauf).getAllByRole('listitem').map((l) => l.querySelector('.lot-titel')?.textContent);
    expect(punkte).toEqual(['Angefordert', 'Auf der Einkaufsliste', 'Beim Großhändler bestellt']);
    // Der jetzige Stand ist der letzte Punkt.
    expect(within(verlauf).getAllByRole('listitem')[2]).toHaveAttribute('aria-current', 'step');
  });
});

/*
  DIE SAMMELAKTION (Linie „Lot“, E4): mehrere Anforderungen auf einmal einen
  Schritt weiter — über DIESELBE Funktion der Datenschicht wie der Knopf in der
  Zeile, je Anforderung einzeln, Teilfehler je Zeile.
*/
describe('Anforderungen — mehrere auf einmal', () => {
  it('schaltet jede gewählte über dieselbe Funktion wie die Einzelaktion', async () => {
    anforderungen = [
      anforderung({ id: 'a', materialName: 'Rohr A', status: 'Offen' }),
      anforderung({ id: 'b', materialName: 'Rohr B', status: 'Offen' }),
      anforderung({ id: 'c', materialName: 'Rohr C', status: 'Offen' }),
    ];
    zeige();
    // Gegenprobe: ohne Auswahl keine Sammelleiste.
    await screen.findByText('Rohr A');
    expect(screen.queryByRole('button', { name: 'Alle: nächster Schritt' })).toBeNull();

    await userEvent.click(screen.getByRole('checkbox', { name: /Rohr A, .* auswählen/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Rohr C, .* auswählen/ }));
    expect(screen.getByText('2 ausgewählt')).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Alle: nächster Schritt' }));

    await waitFor(() => expect(ausLager).toHaveBeenCalledTimes(2));
    expect(ausLager.mock.calls.map((c) => c[0])).toEqual(['a', 'c']);
    expect(statusSetzen).not.toHaveBeenCalled();
  });

  it('meldet einen Teilfehler an der Zeile und lässt nur sie gewählt', async () => {
    ausLager.mockImplementation(async (id: string) => {
      if (id === 'b') throw new Error('Nur 3 Stk frei.');
    });
    anforderungen = [
      anforderung({ id: 'a', materialName: 'Rohr A', status: 'Offen' }),
      anforderung({ id: 'b', materialName: 'Rohr B', status: 'Offen' }),
    ];
    zeige();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Rohr A, .* auswählen/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Rohr B, .* auswählen/ }));
    await userEvent.click(handlung({ name: 'Alle: nächster Schritt' }));

    const fehler = await screen.findByText('Nur 3 Stk frei.', { selector: '[role="alert"]' });
    expect(fehler.closest('li')).toHaveTextContent('Rohr B');
    expect(screen.getByText('1 ausgewählt')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Rohr B, .* auswählen/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Rohr A, .* auswählen/ })).not.toBeChecked();
  });

  /*
    REST AUS PAKET 6 (Paket 25). GEGENPROBE: am Stand davor bucht die
    Sammelaktion auch „3 Pkg“ roh als drei Stück, und die Einzelaktion fragt nicht.
  */
  it('bucht eine frei getippte in anderer Einheit nicht gesammelt, einzeln fragt sie die Menge des Artikels', async () => {
    abholFragen.mockResolvedValue(new Map([['a', { artikel: 'Pressfitting 15', einheit: 'Stk', packung: null }]]));
    anforderungen = [
      anforderung({ id: 'a', materialName: 'Pressfitting 15', quantity: 3, materialId: undefined, einheit: 'Pkg', status: 'Abholbereit' }),
      anforderung({ id: 'b', materialName: 'Rohr B', status: 'Abholbereit' }),
    ];
    zeige();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Pressfitting 15, .* auswählen/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Rohr B, .* auswählen/ }));
    await userEvent.click(handlung({ name: 'Alle: nächster Schritt' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button').slice(-1)[0]!);
    const grund = await screen.findByText(/Angefordert in Pkg, im Lager zählt „Pressfitting 15“ in Stk/, { selector: '[role="alert"]' });
    expect(statusSetzen.mock.calls.map((c) => c[0])).toEqual(['b']);

    await userEvent.click(within(grund.closest('li')!).getByRole('button', { name: /^Abgeholt/ }));
    const d = within(await screen.findByRole('dialog', { name: 'Anforderung abschließen?' }));
    const feld = await d.findByLabelText('Aus dem Lager in Stk');
    expect(feld).toHaveValue('');
    expect(d.getByRole('button', { name: 'Abschließen' })).toBeDisabled();
    await userEvent.type(feld, '28');
    await userEvent.click(d.getByRole('button', { name: 'Abschließen' }));
    await waitFor(() => expect(statusSetzen).toHaveBeenLastCalledWith('a', 'Erledigt', expect.objectContaining({ mengeArtikel: 28 })));
    abholFragen.mockResolvedValue(new Map());
  });

  it('fragt vor gesammelten Abholungen nach, wie die Einzelaktion — und bucht erst danach', async () => {
    anforderungen = [
      anforderung({ id: 'a', materialName: 'Rohr A', status: 'Abholbereit' }),
      anforderung({ id: 'b', materialName: 'Rohr B', status: 'Offen' }),
    ];
    zeige();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Rohr A, .* auswählen/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Rohr B, .* auswählen/ }));
    await userEvent.click(handlung({ name: 'Alle: nächster Schritt' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/„Rohr A“ \(2\) wird als erledigt gebucht und vom Lagerbestand abgezogen/)).toBeInTheDocument();
    expect(statusSetzen).not.toHaveBeenCalled();
    expect(ausLager).not.toHaveBeenCalled();

    await userEvent.click(handlung({ name: 'Weiterschalten' }, dialog));
    await waitFor(() => expect(statusSetzen).toHaveBeenCalledWith('a', 'Erledigt', { von: 'Abholbereit' }));
    expect(ausLager).toHaveBeenCalledWith('b', 'Offen');
  });

  it('nennt, was inzwischen jemand anderes weitergeschaltet hat — nicht als Erfolg (R7-M3)', async () => {
    anforderungen = [
      anforderung({ id: 'a', materialName: 'Rohr A', status: 'Offen' }),
      anforderung({ id: 'b', materialName: 'Rohr B', status: 'Offen' }),
    ];
    ausLager.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    zeige();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Rohr A, .* auswählen/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Rohr B, .* auswählen/ }));
    await userEvent.click(handlung({ name: 'Alle: nächster Schritt' }));
    expect(await screen.findByText('1 Anforderung einen Schritt weiter — 1 hatte inzwischen jemand anderes geändert.')).toBeInTheDocument();
  });

  it('Gegenprobe: abgebrochen wird nichts gebucht', async () => {
    anforderungen = [anforderung({ id: 'a', materialName: 'Rohr A', status: 'Abholbereit' })];
    zeige();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Rohr A, .* auswählen/ }));
    await userEvent.click(handlung({ name: 'Alle: nächster Schritt' }));
    await userEvent.click(handlung({ name: 'Abbrechen' }, await screen.findByRole('dialog')));
    expect(statusSetzen).not.toHaveBeenCalled();
  });

  it('bietet Zeilen ohne nächsten Schritt kein Kästchen an', async () => {
    // Was über die Einkaufsliste läuft, wird im Reiter „Einkauf“ weitergeschaltet.
    anforderungen = [anforderung({ id: 'a', materialName: 'Beim Händler', status: 'In Bearbeitung',
      beschaffung: 'einkauf', supplierId: 'gh1' })];
    zeige();
    await screen.findByText('Beim Händler');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('Anforderungen — der Bereich steht in der Adresse', () => {
  function zeigeAn(adresse: string) {
    return render(
      <MemoryRouter initialEntries={[adresse]}>
        <ToastProvider>
          <AdminOrdersView />
        </ToastProvider>
      </MemoryRouter>,
    );
  }

  it('öffnet „Retouren“ aus der Adresse', async () => {
    zeigeAn('/anforderungen?reiter=retouren');
    expect(await bereich(/^Retouren/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('Gegenprobe: Unbekanntes landet bei „Laufend“', async () => {
    zeigeAn('/anforderungen?reiter=irgendwas');
    expect(await bereich(/^Laufend/)).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Filter mit Namen (Prüflauf 25.09.2026, P4-07)', () => {
  it('nennt die Auswahl „Anforderungen nach Baustelle filtern“ — ohne Namen hieß sie für die Vorlesehilfe nur „Auswahl“', async () => {
    // Die Auswahl steht nur, wenn es Baustellen zum Filtern gibt.
    anforderungen = [anforderung({ id: 'o1', projectNumber: '2026-042' })];
    zeige();
    expect(await screen.findByRole('combobox', { name: 'Anforderungen nach Baustelle filtern' })).toBeInTheDocument();
  });
});

/*
  DAS LAGER ERFASST, WAS IHM JEMAND HEREINBRINGT (20.10.2026) — im Reiter
  „Retouren“, mit demselben Formular wie unter „Material anfordern“.
*/
describe('Anforderungen — Retoure erfassen im Lager', () => {
  /** Das Fenster öffnen und das Material wählen — bis vor „Zurückgebracht von“. */
  async function retoureBisPerson() {
    zeige();
    await userEvent.click(await bereich(/^Retouren/));
    await userEvent.click(handlung({ name: 'Retoure erfassen' }));
    const fenster = await screen.findByRole('dialog', { name: 'Material zurückgeben' });
    await userEvent.type(within(fenster).getByRole('searchbox', { name: /^Material/ }), 'Kupfer');
    await userEvent.click(await waitFor(() => handlung({ name: /Kupferrohr 15mm zurückgeben/ }, fenster)));
    await userEvent.selectOptions(within(fenster).getByRole('combobox', { name: /Zustand/ }), 'gebraucht');
    return fenster;
  }

  it('erfasst auf die Person, die zurückgebracht hat — gewählt aus der aktiven Belegschaft (A4)', async () => {
    retoureAnlegen.mockClear();
    const fenster = await retoureBisPerson();
    const wer = within(fenster).getByRole('combobox', { name: 'Zurückgebracht von' });
    await waitFor(() => expect(within(wer).getByRole('option', { name: 'Max Monteur' })).toBeInTheDocument());
    // Wer ausgeschieden ist, steht nicht zur Wahl.
    expect(within(wer).queryByRole('option', { name: 'Ausgeschieden' })).toBeNull();
    await userEvent.selectOptions(wer, 'm7');
    await userEvent.click(handlung({ name: 'Retoure erfassen' }, fenster));
    await waitFor(() => expect(retoureAnlegen).toHaveBeenCalledTimes(1));
    expect(retoureAnlegen.mock.calls[0]).toEqual(['perl', expect.objectContaining({
      materialId: 'm1', quantity: 1, condition: 'gebraucht', userId: 'm7', userName: 'Max Monteur',
    }), expect.stringMatching(/^[0-9a-f-]{36}$/)]);
  });

  /*
    EINE KENNUNG JE GEÖFFNETEM FORMULAR (Prüfbericht 10.11.2026): riss das
    Netz nach dem Senden ab, legte ein zweiter Tipp einen zweiten Beleg mit
    zweiter Gutschrift an. Die Datenbank erkennt dieselbe Kennung — dafür
    muss die Ansicht sie beim Wiederholen auch schicken.
  */
  it('ein erneuter Versuch nach einem Fehler schickt dieselbe Kennung, eine neue Retoure eine neue', async () => {
    retoureAnlegen.mockReset();
    retoureAnlegen.mockRejectedValueOnce(new Error('Netzwerkfehler'));
    retoureAnlegen.mockResolvedValue('r1');
    const fenster = await retoureBisPerson();
    const wer = within(fenster).getByRole('combobox', { name: 'Zurückgebracht von' });
    await waitFor(() => expect(within(wer).getByRole('option', { name: 'Max Monteur' })).toBeInTheDocument());
    await userEvent.selectOptions(wer, 'm7');
    await userEvent.click(handlung({ name: 'Retoure erfassen' }, fenster));
    expect(await within(fenster).findByText(/Netzwerkfehler/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Retoure erfassen' }, fenster));
    await waitFor(() => expect(retoureAnlegen).toHaveBeenCalledTimes(2));
    const [erst, zweit] = retoureAnlegen.mock.calls.map((c) => c[2]);
    expect(zweit).toBe(erst);

    // Die nächste Retoure ist ein neuer Beleg.
    await userEvent.click(handlung({ name: 'Retoure erfassen' }));
    const neu = await screen.findByRole('dialog', { name: 'Material zurückgeben' });
    await userEvent.type(within(neu).getByRole('searchbox', { name: /^Material/ }), 'Kupfer');
    await userEvent.click(await waitFor(() => handlung({ name: /Kupferrohr 15mm zurückgeben/ }, neu)));
    await userEvent.selectOptions(within(neu).getByRole('combobox', { name: 'Zurückgebracht von' }), 'm7');
    await userEvent.click(handlung({ name: 'Retoure erfassen' }, neu));
    await waitFor(() => expect(retoureAnlegen).toHaveBeenCalledTimes(3));
    expect(retoureAnlegen.mock.calls[2][2]).not.toBe(erst);
  });

  it('Gegenprobe: ohne Wahl erfasst das Lager nicht still auf den eigenen Namen', async () => {
    retoureAnlegen.mockClear();
    const fenster = await retoureBisPerson();
    await within(fenster).findByRole('option', { name: 'Max Monteur' });
    expect(handlung({ name: 'Retoure erfassen' }, fenster)).toBeDisabled();
    // Bringt das Lager selbst zurück, wählt es sich.
    await userEvent.selectOptions(within(fenster).getByRole('combobox', { name: 'Zurückgebracht von' }), 'pl');
    await userEvent.click(handlung({ name: 'Retoure erfassen' }, fenster));
    await waitFor(() => expect(retoureAnlegen).toHaveBeenCalledTimes(1));
    expect(retoureAnlegen.mock.calls[0][1]).toMatchObject({ userId: 'pl', userName: 'Planer' });
  });

  it('kommt die Belegschaft nicht, sagt es das Fenster und erfasst nichts', async () => {
    retoureAnlegen.mockClear();
    belegschaft = Promise.reject(new Error('Netz weg'));
    belegschaft.catch(() => undefined);
    const fenster = await retoureBisPerson();
    expect(await within(fenster).findByText(/Belegschaft konnte nicht geladen werden/)).toBeInTheDocument();
    expect(handlung({ name: 'Retoure erfassen' }, fenster)).toBeDisabled();
  });

  it('nennt an der Retoure, wer zurückgebracht und wer erfasst hat', async () => {
    anforderungen = [
      anforderung({
        id: 'b', status: 'Erledigt', transactionType: 'return', condition: 'neu',
        userId: 'm7', userName: 'Max Monteur', erfasstVon: 'pl', erfasstVonName: 'Planer',
      }),
    ];
    zeige();
    await userEvent.click(await bereich(/^Retouren/));
    const fenster = await oeffnen();
    expect(within(fenster).getByText('Zurückgebracht von').nextSibling).toHaveTextContent('Max Monteur');
    expect(within(fenster).getByText('Erfasst von').nextSibling).toHaveTextContent('Planer');
    // Der Verlauf wiederholt die Namen nicht mehr (D3-T17).
    expect(within(fenster).getAllByText(/Max Monteur|Planer/)).toHaveLength(2);
  });

  it('Gleichbleiben: die eigene Rückgabe und Anforderungen nennen keinen eigenen Erfasser', async () => {
    anforderungen = [
      anforderung({ id: 'a', userId: 'u1', erfasstVon: 'u1', erfasstVonName: 'Max Mustermann' }),
    ];
    zeige();
    const fenster = await oeffnen();
    expect(within(fenster).getByText('Angefordert von').nextSibling).toHaveTextContent('Max Mustermann');
    expect(within(fenster).queryByText('Erfasst von')).toBeNull();
  });

  it('Gleichbleiben: in den übrigen Reitern steht kein „Retoure erfassen“', async () => {
    zeige();
    await screen.findByText('Aktuell keine offenen Anforderungen.');
    expect(screen.queryByRole('button', { name: 'Retoure erfassen' })).toBeNull();
  });
});

/*
  E72 (09.11.2026) — gemessen in der Vorschau: über der Liste eingeschoben,
  rückte die Sammelleiste beim ersten Haken ab dem Tablet die Zeilen um 96 px
  nach unten; im Seitenfenster stand „Status von Hand“ in Textbreite unter
  Knöpfen voller Breite. Gegenprobe: mit dem Stand davor rot.
*/
describe('Anforderungen — nichts verschiebt sich, eine Knopfgestalt (E72)', () => {
  it('die Sammelleiste steht hinter der Liste, als Kind der Seite (dort klebt sie unten)', async () => {
    anforderungen = [anforderung({ id: 'a', materialName: 'Rohr A', status: 'Offen' })];
    zeige();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Rohr A, .* auswählen/ }));
    const leiste = screen.getByRole('region', { name: 'Auswahl' });
    const liste = screen.getByRole('heading', { name: 'Offene Anforderungen' }).closest('section')!;
    expect(liste.compareDocumentPosition(leiste) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(leiste.parentElement).toHaveClass('anf-seite');
    // Gleich geblieben: die Sammelaktion selbst.
    expect(handlung({ name: 'Alle: nächster Schritt' }, leiste)).toHaveClass('sammel-knopf');
    expect(handlung({ name: 'Auswahl aufheben' }, leiste)).toHaveClass('sammel-text');
  });

  // Die Spalte selbst prüft planlinieStil.test.ts (E72); hier, dass die Knöpfe in ihr stehen.
  it('U4: im Fenster höchstens zwei Knöpfe, die Statuswahl und das Übrige im ⋯ — nichts geht verloren', async () => {
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();
    const fenster = await oeffnen();
    const fuss = fenster.querySelector('.fensteraktionen') as HTMLElement;
    const knoepfe = within(fuss).getAllByRole('button').filter((b) => !b.getAttribute('aria-haspopup'));
    expect(knoepfe.length).toBeLessThanOrEqual(2);
    expect(knoepfe.filter((b) => b.className.includes('bg-brand'))).toHaveLength(1);
    expect(handlung({ name: 'Auf „Erledigt“ setzen' }, fenster)).toHaveAttribute('role', 'menuitem');
    expect(handlung({ name: 'Nicht auf Lager – auf die Einkaufsliste' }, fenster)).toHaveAttribute('role', 'menuitem');
  });
});

/*
  V10 MATERIAL (13.11.2026): Filterleere ist keine Leere, Laden ist keine
  Leere. Gegenprobe: mit dem Stand davor stand „Noch nichts erledigt.“ unter
  einem Baustellenfilter und „Nichts auf der Einkaufsliste“, solange die
  Posten noch luden — beide Prüfungen rot.
*/
describe('V10 Anforderungen — Filterleere und Laden', () => {
  it('mit gewählter Baustelle nennt die Leere die Baustelle und hebt den Filter auf', async () => {
    anforderungen = [anforderung({ id: 'o1', projectNumber: '2026-042' })];
    zeige();
    const feld = await screen.findByRole('combobox', { name: 'Anforderungen nach Baustelle filtern' });
    await userEvent.selectOptions(feld, '2026-042');
    await userEvent.click(await bereich(/^Erledigt/));
    expect(await screen.findByText('Für 2026-042 steht hier nichts.')).toBeInTheDocument();
    expect(screen.queryByText('Noch nichts erledigt.')).toBeNull();
    await userEvent.click(handlung({ name: 'Alle Baustellen' }));
    expect(await screen.findByText('Noch nichts erledigt.')).toBeInTheDocument();
  });

  it('die Einkaufsliste ist nicht leer, solange die eigenen Posten laden', async () => {
    lagerHalten = true;
    zeige();
    await userEvent.click(await bereich(/^Einkauf/));
    await screen.findByText('Einkaufsliste');
    expect(screen.queryByText(/Nichts auf der Einkaufsliste/)).toBeNull();
    await act(async () => lagerSenden());
    expect(await screen.findByText(/Nichts auf der Einkaufsliste/)).toBeInTheDocument();
  });

  it('fehlen Anforderungen und eigene Posten, steht keine Leere unter den Fehlern', async () => {
    ladefehler = 'kein Netz';
    lagerFehler = true;
    zeige();
    await userEvent.click(await bereich(/^Einkauf/));
    expect(await screen.findByText(/Die Anforderungen konnten nicht geladen werden/)).toBeInTheDocument();
    expect(screen.queryByText(/Nichts auf der Einkaufsliste/)).toBeNull();
  });
});

/*
  M7 (16.11.2026): EINE RETOURE „NEU“ DES MONTEURS WARTET AUF DIE ANNAHME.
  Vorher schrieb sie sofort gut, und der Reiter „Retouren“ war nur Bestand.
*/
describe('Retoure annehmen (M7)', () => {
  const wartend = () => anforderung({
    id: 'r9', transactionType: 'return', condition: 'neu', quantity: 3, processed: false,
    status: 'Erledigt', materialName: 'Muffe', userName: 'Max Monteur', projectNumber: '2026-042',
  });

  it('der Reiter zählt die wartenden; das Fenster nimmt an — mit der Menge, die ankam', async () => {
    annehmen.mockClear();
    wartendeRetouren = [wartend()];
    zeige();
    expect(await bereich(/^Retouren/)).toHaveTextContent('1');
    await userEvent.click(await bereich(/^Retouren/));
    expect(await screen.findByRole('heading', { name: /Wartet auf Annahme/ })).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Annehmen …' }, await oeffnen(/^Muffe/)));
    const d = within(await screen.findByRole('dialog', { name: 'Retoure annehmen?' }));
    await userEvent.clear(d.getByLabelText('Angekommen'));
    await userEvent.type(d.getByLabelText('Angekommen'), '2');
    await userEvent.click(d.getByRole('button', { name: 'Annehmen' }));
    await waitFor(() => expect(annehmen).toHaveBeenCalledWith('r9', 2, 'neu'));
  });

  /*
    V11: was eine Entscheidung braucht, steht zuerst — mit dem Knopf in der
    Zeile. Gegenprobe: mit dem Stand davor stand die jüngere, schon
    gutgeschriebene Retoure darüber, und „Annehmen“ gab es nur im Fenster.
  */
  it('die wartende steht über den erledigten, und die Zeile selbst nimmt an', async () => {
    annehmen.mockClear();
    wartendeRetouren = [wartend()];
    anforderungen = [{ ...wartend(), id: 'r1', materialName: 'Bogen', processed: true }];
    zeige();
    await userEvent.click(await bereich(/^Retouren/));
    const zeilen = await screen.findAllByRole('button', { name: /^(Muffe|Bogen)/ });
    expect(zeilen.map((z) => z.textContent!.slice(0, 5))).toEqual(['Muffe', 'Bogen']);
    expect(screen.getAllByRole('button', { name: /^Annehmen …/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Annehmen …: Muffe, 3' }));
    const d = within(await screen.findByRole('dialog', { name: 'Retoure annehmen?' }));
    await userEvent.click(d.getByRole('button', { name: 'Annehmen' }));
    // Unveränderte Menge: wie aus dem Fenster geht keine mit.
    await waitFor(() => expect(annehmen).toHaveBeenCalledWith('r9', undefined, 'neu'));
  });

  it('Gleichbleiben: eine schon gutgeschriebene Retoure hat kein „Annehmen“, und der Reiter keine Zahl', async () => {
    anforderungen = [{ ...wartend(), processed: true }];
    zeige();
    expect(await bereich(/^Retouren/)).not.toHaveTextContent(/\d/);
    await userEvent.click(await bereich(/^Retouren/));
    expect(within(await oeffnen(/^Muffe/)).queryByRole('button', { name: 'Annehmen …' })).toBeNull();
  });
});

/*
  V11 (16.11.2026): AUS DER ANFORDERUNG ZURÜCK. Vorher führte von einer
  abgeholten Anforderung kein Weg zur Retoure — Artikel, Baustelle und Menge
  mussten neu gesucht werden; frei getippte Ware ging gar nicht.
*/
describe('Zurückgeben an der Anforderung (V11)', () => {
  it('öffnet das Formular vorbelegt — Artikel, Baustelle, Menge und der Besteller', async () => {
    retoureAnlegen.mockClear();
    anforderungen = [anforderung({ id: 'e1', status: 'Erledigt', processed: true, quantity: 2.5, materialId: 'm1', userId: 'm7', userName: 'Max Monteur', projectNumber: '2026-042' })];
    zeige();
    await userEvent.click(await bereich(/^Erledigt/));
    await userEvent.click(handlung({ name: 'Zurückgeben …' }, await oeffnen()));
    const fenster = await screen.findByRole('dialog', { name: 'Material zurückgeben' });
    expect(within(fenster).getByText('Kupferrohr 15mm')).toBeInTheDocument();
    expect(within(fenster).getByRole('textbox', { name: /Menge/ })).toHaveValue('2,5');
    const wer = within(fenster).getByRole('combobox', { name: 'Zurückgebracht von' });
    await waitFor(() => expect(wer).toHaveValue('m7'));
    await userEvent.click(handlung({ name: 'Retoure erfassen' }, fenster));
    await waitFor(() => expect(retoureAnlegen).toHaveBeenCalledTimes(1));
    expect(retoureAnlegen.mock.calls[0][1]).toMatchObject({ materialId: 'm1', quantity: 2.5, projectNumber: '2026-042', userId: 'm7' });
  });

  it('frei getippte Ware ohne Katalogartikel lässt sich zurückgeben', async () => {
    retoureAnlegen.mockClear();
    anforderungen = [anforderung({ id: 'e2', status: 'Erledigt', processed: true, quantity: 3, materialId: undefined, materialName: 'Sonderdichtung', userId: 'm7', userName: 'Max Monteur' })];
    zeige();
    await userEvent.click(await bereich(/^Erledigt/));
    await userEvent.click(handlung({ name: 'Zurückgeben …' }, await oeffnen(/^Sonderdichtung/)));
    const fenster = await screen.findByRole('dialog', { name: 'Material zurückgeben' });
    expect(within(fenster).getByText(/Nicht im Katalog/)).toBeInTheDocument();
    const wer = within(fenster).getByRole('combobox', { name: 'Zurückgebracht von' });
    await waitFor(() => expect(wer).toHaveValue('m7'));
    await userEvent.click(handlung({ name: 'Retoure erfassen' }, fenster));
    await waitFor(() => expect(retoureAnlegen).toHaveBeenCalledTimes(1));
    expect(retoureAnlegen.mock.calls[0][1]).toMatchObject({ materialId: null, materialName: 'Sonderdichtung', quantity: 3 });
  });

  it('Gleichbleiben: an einer laufenden Anforderung kein „Zurückgeben“', async () => {
    anforderungen = [anforderung({ id: 'o1' })];
    zeige();
    expect(within(await oeffnen()).queryByRole('button', { name: 'Zurückgeben …' })).toBeNull();
  });
});

/*
  M8 (16.11.2026): das Lager wählt beim Abschließen „Beim Händler
  mitgenommen“ — bisher gab es das nur beim Monteur, und das Lager zog
  vom Bestand ab, was nie im Regal lag.
*/
describe('Herkunft beim Abschließen im Lager (M8)', () => {
  it('„Offen“: das Lager kann „beim Händler“ wählen — dann geht die Herkunft mit', async () => {
    statusSetzen.mockReset();
    statusSetzen.mockResolvedValue({ art: 'geaendert' });
    anforderungen = [anforderung({ id: 'o1', status: 'Offen' })];
    zeige();
    await statusWaehlen('Erledigt');
    const dialog = await screen.findByRole('dialog', { name: 'Anforderung abschließen?' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Woher kam das Material?'), 'haendler');
    expect(within(dialog).getByText(/Vom Lagerbestand wird nichts abgezogen/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Abschließen' }, dialog));
    await waitFor(() => expect(statusSetzen).toHaveBeenCalledWith('o1', 'Erledigt', expect.objectContaining({ herkunft: 'haendler' })));
  });

  it('Gleichbleiben: abholbereit aus dem Lager — keine Frage, keine Herkunft', async () => {
    statusSetzen.mockReset();
    statusSetzen.mockResolvedValue({ art: 'geaendert' });
    anforderungen = [anforderung({ id: 'o1', status: 'Abholbereit', beschaffung: 'lager' })];
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /^Abgeholt: Kupferrohr 15mm/ })));
    const dialog = await screen.findByRole('dialog', { name: 'Anforderung abschließen?' });
    expect(within(dialog).queryByLabelText('Woher kam das Material?')).toBeNull();
    await userEvent.click(handlung({ name: 'Abschließen' }, dialog));
    await waitFor(() => expect(statusSetzen).toHaveBeenCalled());
    expect(statusSetzen.mock.calls[0][2]).not.toHaveProperty('herkunft');
  });
});

/* D3-T16 (Paket 25). Gegenprobe: vorher stand vor der Einkaufsliste ein Blatt „Bestellvorschläge“ ohne Vorschläge. */
describe('Einkauf — Bestellvorschläge nur, wenn es welche gibt', () => {
  const einkauf = () => render(
    <MemoryRouter initialEntries={['/anforderungen?reiter=einkauf']}><ToastProvider><AdminOrdersView /></ToastProvider></MemoryRouter>,
  );

  it('keine: kein Blatt vorweg, ein leiser Satz am Ende', async () => {
    einkauf();
    const satz = await screen.findByText(/^Keine Bestellvorschläge/);
    expect(screen.queryByRole('heading', { name: /^Bestellvorschläge/ })).toBeNull();
    const liste = await screen.findByText(/Nichts auf der Einkaufsliste/);
    expect(liste.compareDocumentPosition(satz) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /* Gegenprobe: ohne das Warten rechnet das Formular, bevor es die offenen Posten kennt, und schlägt die ganze Menge vor (rot). */
  it('„Nachbestellen“ rechnet erst, wenn die offenen Posten da sind', async () => {
    lagerPosten = [{ id: 'p1', materialId: 'm1', materialName: 'Kupferrohr 15mm', menge: 15, einheit: 'm' }];
    lagerHalten = true;
    render(
      <MemoryRouter initialEntries={['/anforderungen?reiter=einkauf&nachbestellen=m1&frei=5']}><ToastProvider><AdminOrdersView /></ToastProvider></MemoryRouter>,
    );
    // Die Großhändler sind da, die eigenen Posten noch nicht: das Formular wartet.
    expect(await screen.findByText('Holter')).toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByLabelText(/^Menge/)).toBeNull();
    await act(async () => lagerSenden());
    expect(await screen.findByText(/^15\s+m stehen schon auf der Liste/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Menge/)).toHaveValue('');
  });

  it('bleibt gleich: gibt es welche, stehen sie vor der Liste', async () => {
    vorschlaege.mockResolvedValueOnce([{
      materialId: 'm1', name: 'Kupferrohr 15mm', einheit: 'm', bestand: 2, frei: 2, reserviert: 0, unterwegs: 0,
      mindestmenge: 5, sollbestand: 12, menge: 10, gruende: ['mindestmenge'],
    }]);
    einkauf();
    expect(await screen.findByRole('heading', { name: /^Bestellvorschläge/ })).toBeInTheDocument();
    expect(screen.queryByText(/^Keine Bestellvorschläge/)).toBeNull();
  });
});
