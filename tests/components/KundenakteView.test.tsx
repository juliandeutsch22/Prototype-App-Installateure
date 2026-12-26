import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Customer, Project, Quote, UidPruefung, Wartung } from '@/types';

/**
 * Die Kundenakte.
 *
 * AUS DEM BETRIEB GEMELDET: „Man kann Kunden zwar eine Mail, Notiz, UID und
 * weiteres hinzufügen, diese Daten scheinen jedoch nirgendwo auf."
 *
 * Das Formular nahm sieben Felder entgegen, die Liste zeigte drei. E-Mail,
 * UID-Nummer und Notiz wurden erfasst und danach nie wieder gezeigt — der
 * Betrieb pflegte Daten in ein Loch. Am teuersten war die UID: sie gehört auf
 * jede Rechnung an ein Unternehmen.
 *
 * Drei Zusicherungen dieser Datei stammen aus `CustomersView.test.tsx` und
 * sind mit der Historie hierher gewandert: namensgleiche Baustellen finden,
 * sie auf einen Klick zuordnen, und einen Ladefehler nicht wie „nichts da"
 * aussehen lassen.
 */

/** Der Stand, den die Akte beim Speichern mitschickt (A-2, E-F14). */
const STAND = 1_790_000_000_000;

const KUNDE: Customer & { id: string } = {
  id: 'k1',
  updatedAt: STAND,
  companyId: 'perl',
  name: 'Hausverwaltung Nord',
  address: 'Ringstraße 3, 2700 Wiener Neustadt',
  contactName: 'Frau Wagner',
  contactPhone: '0664 1234567',
  email: 'office@hv-nord.at',
  vatId: 'ATU12345678',
  notes: 'Schlüssel im Büro.\nZufahrt nur vormittags.',
  active: true,
};

let kunden: (Customer & { id: string })[] = [KUNDE];
let zugeordnet: (Project & { id: string })[] = [];
let namensgleich: (Project & { id: string })[] = [];
let angebote: (Quote & { id: string })[] = [];
let wartungen: (Wartung & { id: string })[] = [];

const listCustomersByIds = vi.fn(async () => kunden);
const listProjectsForCustomer = vi.fn(async (max?: number) => zugeordnet.slice(0, max ?? zugeordnet.length));
/** A12: wie viele Baustellen der Kunde wirklich hat, wenn mehr als geladen. */
let baustellenZahl: number | null = null;
const listUnlinkedProjectsByName = vi.fn(async () => namensgleich);
const assignProjectToCustomer = vi.fn(async () => undefined);
const listQuotesForCustomer = vi.fn(async () => angebote);
const listWartungenForCustomer = vi.fn(async () => wartungen);
let rechnungen: unknown[] = [];
let rechnungenWirft = false;
const listInvoiceKoepfeForCustomer = vi.fn<(a0: string, a1: string) => Promise<unknown[]>>(async () => {
  if (rechnungenWirft) throw new Error('weg');
  return rechnungen;
});
/** L-3: die ganze Rechnung kommt erst beim Öffnen; hier ihr Beleg zu dem Kopf aus der Liste. */
const POSITION = { label: 'Heizkörper montieren', qty: 2, unit: 'Stk', unitPrice: 500, netto: 1000 };
const listInvoicesByIds = vi.fn<(b: string, ids: string[]) => Promise<unknown[]>>(async (_b, ids) =>
  ids.map((id) => ({ ...(rechnungen.find((r) => (r as { id: string }).id === id) as object), positions: [POSITION] })));
const zaehleRechnungenDesKunden = vi.fn<(k: string) => Promise<number>>(async () => 0);
const rechnungPdfLaden = vi.fn<(c: unknown, inv: unknown) => Promise<void>>(async () => undefined);
vi.mock('@/features/invoices/belegeLaden', async (echt) => ({
  ...(await echt<typeof import('@/features/invoices/belegeLaden')>()),
  rechnungPdfLaden: (c: unknown, inv: unknown) => rechnungPdfLaden(c, inv),
}));
/** Wie viele Baustellen beim Umbenennen nachgezogen wurden. */
let nachgezogen = 0;
const updateCustomer = vi.fn(async () => nachgezogen);
let pruefungen: UidPruefung[] = [];
const listUidPruefungen = vi.fn(async () => pruefungen);
const uidBeiViesPruefen = vi.fn<(k: string) => Promise<{ pruefung: UidPruefung; hinweis?: string }>>();

// Termine (Plan 10.4): ohne eigene Prüfung hier leer — geprüft in TermineKarte.test.tsx.
vi.mock('@/lib/db/termine', () => ({
  listTermineImZeitraum: vi.fn(async () => []),
  listTermineDerBaustelle: vi.fn(async () => []),
  listTermineDesKunden: vi.fn(async () => []),
  terminAnlegen: vi.fn(async () => 'neu'),
  terminAendern: vi.fn(async () => undefined),
  terminLoeschen: vi.fn(async () => undefined),
}));
vi.mock('@/lib/db/customers', () => ({
  listCustomersByIds: async (_c: string, ids: string[]) => (await listCustomersByIds()).filter((k) => ids.includes(k.id)),
  listProjectsForCustomer: (_b: string, _k: string, max: number) => listProjectsForCustomer(max),
  // A12: gezählt in der Datenbank — sonst die Zahl der geladenen.
  zaehleProjekteDesKunden: async () => baustellenZahl ?? zugeordnet.length,
  listUnlinkedProjectsByName: () => listUnlinkedProjectsByName(),
  assignProjectToCustomer: (...a: unknown[]) => assignProjectToCustomer(...(a as [])),
  updateCustomer: (...a: unknown[]) => updateCustomer(...(a as [])),
  listUidPruefungen: () => listUidPruefungen(),
  uidBeiViesPruefen: (k: string) => uidBeiViesPruefen(k),
}));
vi.mock('@/lib/db/quotes', () => ({
  listQuotesForCustomer: (...a: unknown[]) => listQuotesForCustomer(...(a as [])),
}));
vi.mock('@/lib/db/invoices', () => ({
  listInvoiceKoepfeForCustomer: (b: string, k: string) => listInvoiceKoepfeForCustomer(b, k),
  listInvoicesByIds: (b: string, ids: string[]) => listInvoicesByIds(b, ids),
  zaehleRechnungenDesKunden: (k: string) => zaehleRechnungenDesKunden(k),
  listMahnungenZurRechnung: async () => [],
  rueckgabenNachRechnung: async () => [],
}));
vi.mock('@/lib/db/wartungen', () => ({
  listWartungenForCustomer: () => listWartungenForCustomer(),
}));

let modulAn = true;
vi.mock('@/lib/useModule', () => ({ useModul: () => modulAn }));

/* Die Auftragseingänge des Kunden (M02b) — ab Werk keine. */
let eingaenge: unknown[] = [];
const listEingaengeDesKunden = vi.fn<(c: string, k: string, max?: number) => Promise<unknown[]>>(async () => eingaenge);
vi.mock('@/lib/db/auftragseingaenge', () => ({
  listEingaengeDesKunden: (c: string, k: string, max?: number) => listEingaengeDesKunden(c, k, max),
}));

/* Seine Beteiligungen an Liegenschaften (M02c) — nur mit der Unterfähigkeit gefragt. */
const listBeteiligungenDesKunden = vi.fn(async () => [
  { id: 'b1', companyId: 'perl', liegenschaftId: 'l1', rolle: 'hausverwaltung', customerId: 'k1' },
]);
vi.mock('@/lib/db/liegenschaften', () => ({
  listBeteiligungenDesKunden: () => listBeteiligungenDesKunden(),
  listLiegenschaftenByIds: vi.fn(async () => [{ id: 'l1', companyId: 'perl', bezeichnung: 'WHA Hauptstraße 12', aktiv: true }]),
  listTops: vi.fn(async () => []),
}));

vi.mock('@/lib/time', async () => {
  const echt = await vi.importActual<typeof import('@/lib/time')>('@/lib/time');
  return { ...echt, todayStr: () => '2026-06-01' };
});

let rolle: 'Geschäftsführung' | 'Verwaltung' | 'Buchhaltung' = 'Geschäftsführung';
let freigabe = false;
const NUTZER = () => ({
  uid: 'chef',
  email: 'chefin@perl.at',
  name: 'Julian Deutsch',
  role: rolle,
  companyId: 'perl',
  docId: 'chef',
  kundenPflegen: freigabe,
});
let nutzer = NUTZER();
let einblick: unknown = null;
let firma: { id: string; modules?: Record<string, boolean> } | undefined;
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: nutzer, einblick, company: firma }) }));

const { default: KundenakteView } = await import('@/features/customers/KundenakteView');

function zeige(id = 'k1') {
  return render(
    <MemoryRouter initialEntries={[`/customers/${id}`]}>
      <ToastProvider>
        <Routes>
          <Route path="/customers/:id" element={<KundenakteView />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

async function bearbeite() {
  await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
}

/** Der Wert zu einer Beschriftung in den Stammdaten. */
function angabe(wort: string) {
  const dt = screen.getAllByText(wort).find((e) => e.tagName === 'DT')!;
  return dt.nextElementSibling as HTMLElement;
}

beforeEach(() => {
  kunden = [KUNDE];
  zugeordnet = [];
  namensgleich = [];
  angebote = [];
  wartungen = [];
  rechnungen = [];
  rechnungenWirft = false;
  listInvoiceKoepfeForCustomer.mockClear();
  listInvoicesByIds.mockClear();
  zaehleRechnungenDesKunden.mockClear();
  rechnungPdfLaden.mockClear();
  modulAn = true;
  rolle = 'Geschäftsführung';
  freigabe = false;
  nutzer = NUTZER();
  nachgezogen = 0;
  listCustomersByIds.mockClear();
  updateCustomer.mockClear();
  assignProjectToCustomer.mockClear();
  listUnlinkedProjectsByName.mockClear();
  listWartungenForCustomer.mockClear();
  listQuotesForCustomer.mockClear();
  pruefungen = [];
  einblick = null;
  listUidPruefungen.mockClear();
  uidBeiViesPruefen.mockReset();
  eingaenge = [];
  firma = undefined;
  listEingaengeDesKunden.mockClear();
  listBeteiligungenDesKunden.mockClear();
});

/* SEINE AUFTRAGSEINGÄNGE (M02b) — bei den Baustellen, mit Weg zu jedem und zur Liste. */
describe('Die Eingänge des Kunden (M02b)', () => {
  it('stehen unter „Baustellen“: Nummer, Anliegen, wann, Stand — und führen zum Eingang', async () => {
    eingaenge = [{
      id: 'e1', companyId: 'perl', nummer: 'EG-2026-0003', stand: 'offen', quelle: 'telefon', anliegen: 'Heizung kalt\nseit gestern',
      dringlichkeit: 'notfall', eingegangenAm: new Date(2026, 10, 7, 9, 14).getTime(), customerId: 'k1', kundeName: 'Familie Huber',
    }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    const karte = (await screen.findByText('Auftragseingänge')).closest('section') as HTMLElement;
    expect(within(karte).getByRole('link', { name: /^Heizung kalt EG-2026-0003 / })).toHaveAttribute('href', '/eingaenge/e1');
    // D2-P9: die Nummer als Stempel — vorher „EG-… · Anliegen“ in einem Verweis.
    expect(within(karte).getByText('EG-2026-0003')).toHaveClass('stempel');
    expect(within(karte).getByText('Notfall')).toBeInTheDocument();
    expect(within(karte).getByRole('link', { name: 'Im Auftragseingang' })).toHaveAttribute('href', expect.stringMatching(/^\/eingaenge\?suche=/));
    expect(listEingaengeDesKunden).toHaveBeenCalledWith('perl', 'k1', 20);
  });

  it('Gegenprobe: mit abgeschaltetem Auftragseingang keine Karte und keine Abfrage', async () => {
    firma = { id: 'perl', modules: { 'baustellen.auftragseingang': false } };
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    expect(screen.queryByText('Auftragseingänge')).toBeNull();
    expect(listEingaengeDesKunden).not.toHaveBeenCalled();
  });
});

/**
 * ZWEI DARSTELLUNGEN DERSELBEN STAMMDATEN — und beide werden geprüft.
 *
 * Wer ändern darf, bekommt Felder; alle anderen bekommen Text. Nur eine von
 * beiden zu prüfen hiesse, die Hälfte der Belegschaft ungeprüft zu lassen —
 * und zwar die grössere.
 */
it('Aktenkontext 04 · hält den Bereichsnamen bei verzögert geladenen Baustellen stabil und wartet mit der Terminabfrage', async () => {
  let laden!: (p: (Project & { id: string })[]) => void;
  listProjectsForCustomer.mockImplementationOnce(() => new Promise((resolve) => { laden = resolve; }));
  zeige();
  await userEvent.click(await screen.findByRole('tab', { name: 'Termine und Wartungen' }));
  expect(screen.queryByRole('button', { name: 'Termin anlegen' })).toBeNull();
  await act(async () => { laden([]); });
  expect(await screen.findByRole('button', { name: 'Termin anlegen' })).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Termine und Wartungen' })).toHaveAttribute('aria-selected', 'true');
});

// C3 (E91): zwei Baustellen eines Kunden unterschied in der Terminauswahl nur die Nummer.
it('der Termin aus der Kundenakte nennt bei jeder Baustelle die Kurzbezeichnung', async () => {
  zugeordnet = [
    { id: 'p1', projectNumber: '2026-001', customerName: 'Familie Huber', customerId: 'k1', bezeichnung: 'Bad', address: 'Ringstraße 3' } as Project & { id: string },
    { id: 'p2', projectNumber: '2026-002', customerName: 'Familie Huber', customerId: 'k1', bezeichnung: 'Heizung', address: 'Ringstraße 3' } as Project & { id: string },
  ];
  zeige();
  await userEvent.click(await screen.findByRole('tab', { name: 'Termine und Wartungen' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Termin anlegen' }));
  const auswahl = await screen.findByRole('combobox', { name: 'Baustelle' });
  expect(within(auswahl).getAllByRole('option').map((o) => o.textContent)).toEqual([
    '2026-001 · Bad, Ringstraße 3',
    '2026-002 · Heizung, Ringstraße 3',
  ]);
});

it('Aktenkontext 04 · ordnet die jüngsten Belege nach Datum und erhält Netto-/Bruttokennzeichnung und alle älteren Belege', async () => {
  rechnungen = [
    // Erledigtes: was noch offen ist, steht seit V11 oben unter „Offen“ (eigene Prüfung darunter).
    { id: 'r1', invoiceNumber: 'RE-neu', invoiceDate: '2026-09-12', projectNumber: '2026-001', totalBrutto: 1200, paymentStatus: 'Bezahlt', bezahltBetrag: 1200 },
    { id: 'r2', invoiceNumber: 'RE-alt', invoiceDate: '2026-09-01', projectNumber: '2026-001', totalBrutto: 600, paymentStatus: 'Bezahlt' },
  ];
  angebote = [
    { id: 'a1', quoteNumber: 'AN-neu', quoteDate: '2026-09-13', totalNetto: 100, status: 'Abgelehnt' },
    { id: 'a2', quoteNumber: 'AN-mitte', quoteDate: '2026-09-10', totalNetto: 200, status: 'Angenommen' },
  ] as unknown as (Quote & { id: string })[];
  zeige();
  const titel = await screen.findByRole('heading', { name: 'Jüngste Belege' });
  const vorschau = within(titel.closest('section')!);
  await waitFor(() => expect(vorschau.getAllByRole('listitem')).toHaveLength(3));
  expect(vorschau.getAllByRole('listitem').map((z) => z.querySelector('.stempel')?.textContent))
    .toEqual(['AN-neu', 'RE-neu', 'AN-mitte']);
  // Planlinie (E30): Nummer als Stempel, Stand mit Statuszeichen — vorher stand der Stand als blankes Wort.
  expect(vorschau.getByText('Angenommen')).toHaveClass('stand', 'stand-erledigt');
  expect(vorschau.getByText('Bezahlt')).toHaveClass('stand', 'stand-leise');
  expect(vorschau.getByRole('link', { name: /AN-neu/ })).toHaveTextContent('netto');
  // Eine Rechnung öffnet sich im Fenster der Akte (Knopf), ein Angebot in seiner Akte (Verweis).
  expect(vorschau.getByRole('button', { name: /RE-neu/ })).toHaveTextContent('brutto');
  // E99: jede Belegzeile öffnet etwas und trägt deshalb den Pfeil — wie in der Baustellenakte.
  expect(vorschau.getAllByRole('listitem').every((z) => z.querySelector('.zeile-pfeil'))).toBe(true);
  expect(vorschau.queryByText('RE-alt')).toBeNull();
  await userEvent.click(screen.getByRole('tab', { name: 'Belege' }));
  expect(screen.getByRole('button', { name: /RE-alt/ })).toBeVisible();
});

it('Aktenkontext 04 · hält Kontakt und Notiz neben den Belegen und nutzt nur die vorhandene Rechnungsabfrage', async () => {
  rechnungen = [{ id: 'r1', invoiceNumber: 'RE-2026-1001', invoiceDate: '2026-09-10', projectNumber: '2026-001', totalBrutto: 1200, paymentStatus: 'Offen' }];
  zeige();
  const kontext = await screen.findByRole('complementary', { name: 'Kontext der Akte' });
  expect(within(kontext).getByText(/Schlüssel im Büro/).textContent).toBe(KUNDE.notes);
  const vorschau = await screen.findByRole('heading', { name: /^Offen/ });
  // Die Rechnung öffnet sich im Fenster der Akte, statt zur Rechnungsseite zu wechseln (Auftrag 03.11.2026).
  await userEvent.click(await within(vorschau.closest('section')!).findByRole('button', { name: /RE-2026-1001/ }));
  const fenster = await screen.findByRole('dialog', { name: 'Rechnung RE-2026-1001' });
  expect(within(fenster).getByRole('button', { name: 'In Rechnungen bearbeiten' })).toBeInTheDocument();
  await userEvent.click(within(fenster).getByRole('button', { name: 'Schließen' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rechnung RE-2026-1001' })).toBeNull());
  await userEvent.click(screen.getByRole('tab', { name: 'Belege' }));
  expect(kontext).toBeVisible();
  expect(listInvoiceKoepfeForCustomer).toHaveBeenCalledTimes(1);
});

/*
  V11 (E101): DIE AKTE BEGINNT MIT DEM, WAS OFFEN IST.
  Gegenprobe: auf dem Stand davor gibt es die Karte „Offen“ nicht, und eine
  überfällige Rechnung hinter drei jüngeren Belegen fehlte in der Übersicht.
*/
describe('V11: „Offen“ zuoberst in der Übersicht', () => {
  const karte = async () => (await screen.findByRole('heading', { name: /^Offen/ })).closest('section')!;
  const nummern = (k: Element) => [...k.querySelectorAll('.stempel')].map((s) => s.textContent);

  it('das Überfällige zuerst, dann was läuft, dann Angebote — Erledigtes nur unter „Jüngste Belege“', async () => {
    rechnungen = [
      { id: 'r1', invoiceNumber: 'RE-laeuft', invoiceDate: '2026-09-12', dueDate: '2099-12-31', projectNumber: '2026-001', totalBrutto: 1200, paymentStatus: 'Offen' },
      { id: 'r2', invoiceNumber: 'RE-bezahlt', invoiceDate: '2026-09-11', dueDate: '2026-09-20', projectNumber: '2026-001', totalBrutto: 50, bezahltBetrag: 50, paymentStatus: 'Bezahlt' },
      { id: 'r3', invoiceNumber: 'RE-alt', invoiceDate: '2020-01-01', dueDate: '2020-02-01', projectNumber: '2026-001', totalBrutto: 600, bezahltBetrag: 200, paymentStatus: 'Teilbezahlt' },
    ];
    angebote = [
      { id: 'a1', quoteNumber: 'AN-entwurf', quoteDate: '2026-09-01', totalNetto: 100, status: 'Entwurf' },
      { id: 'a2', quoteNumber: 'AN-versendet', quoteDate: '2026-09-13', totalNetto: 200, status: 'Versendet' },
      { id: 'a3', quoteNumber: 'AN-weg', quoteDate: '2026-09-14', totalNetto: 300, status: 'Abgelehnt' },
    ] as unknown as (Quote & { id: string })[];
    zeige();
    const offen = await karte();
    await waitFor(() => expect(nummern(offen)).toEqual(['RE-alt', 'RE-laeuft', 'AN-versendet', 'AN-entwurf']));
    expect(within(offen).getByRole('heading', { level: 2, name: /^Offen \(4\)/ })).toBeInTheDocument();
    // Die Summe aus dem Rest, nicht aus dem Rechnungsbetrag.
    expect(offen).toHaveTextContent(/€\s1.600,00 offen, davon €\s400,00 überfällig/);
    expect(within(offen).getByRole('button', { name: /RE-alt/ })).toHaveTextContent(/Rest von €\s600,00/);
    // Zuoberst — und kein Beleg zweimal auf der Seite.
    const uebersicht = offen.parentElement!;
    expect(uebersicht.firstElementChild).toBe(offen);
    const juengste = screen.getByRole('heading', { name: 'Jüngste Belege' }).closest('section')!;
    expect(nummern(juengste)).toEqual(['AN-weg', 'RE-bezahlt']);
  });

  it('ein Entwurf ohne Positionen sagt das, statt „€ 0,00“ — ein gespeicherter Betrag bleibt stehen', async () => {
    angebote = [
      { id: 'a1', quoteNumber: 'AN-leer', quoteDate: '2026-09-01', totalNetto: 0, totalBrutto: 0, positions: [], status: 'Entwurf' },
      { id: 'a2', quoteNumber: 'AN-voll', quoteDate: '2026-09-02', totalNetto: 200, totalBrutto: 240, positions: [], status: 'Entwurf' },
    ] as unknown as (Quote & { id: string })[];
    zeige();
    const offen = await karte();
    await waitFor(() => expect(within(offen).getByRole('link', { name: /AN-leer/ })).toHaveTextContent('noch ohne Positionen'));
    expect(within(offen).getByRole('link', { name: /AN-leer/ })).not.toHaveTextContent('0,00');
    expect(within(offen).getByRole('link', { name: /AN-voll/ })).toHaveTextContent(/€\s200,00 netto/);
  });

  it('mehr als fünf: die Karte sagt, wie viele noch kommen', async () => {
    rechnungen = Array.from({ length: 7 }, (_, i) => ({
      id: `r${i}`, invoiceNumber: `RE-${i}`, invoiceDate: '2026-09-12', dueDate: '2099-12-31', projectNumber: '2026-001', totalBrutto: 100, paymentStatus: 'Offen',
    }));
    zeige();
    const offen = await karte();
    await waitFor(() => expect(nummern(offen)).toHaveLength(5));
    expect(offen).toHaveTextContent('und 2 weitere unter „Belege“');
  });

  it('ist nichts offen, steht das da — ein Ladefehler sieht nicht so aus', async () => {
    const { unmount } = zeige();
    expect(await within(await karte()).findByText('Nichts offen.')).toBeInTheDocument();
    unmount();
    localStorage.clear();
    rechnungenWirft = true;
    zeige();
    const offen = await karte();
    expect(await within(offen).findByText(/^Die Rechnungen konnten/)).toBeInTheDocument();
    expect(within(offen).queryByText('Nichts offen.')).toBeNull();
  });
});

describe('Die Stammdaten für alle, die nur lesen', () => {
  beforeEach(() => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
  });

  it('zeigt E-Mail, UID und Notiz, die vorher nirgends standen', async () => {
    zeige();
    await screen.findByText('Kundendaten');

    expect(within(screen.getByRole('complementary')).getByRole('link', { name: /office@hv-nord\.at/ }))
      .toHaveAttribute('href', 'mailto:office@hv-nord.at');
    expect(angabe('UID-Nummer').textContent).toBe('ATU12345678');
    expect(screen.getByText(/Schlüssel im Büro/)).toBeInTheDocument();
  });

  it('behält die Zeilen einer Notiz — sie ist oft eine Liste', async () => {
    zeige();
    const notiz = await screen.findByText(/Schlüssel im Büro/);
    expect(notiz.className).toContain('whitespace-pre-line');
  });

  it('sagt „nicht hinterlegt“, statt die Zeile wegzulassen', async () => {
    /*
      Eine Akte ohne UID sähe sonst genauso aus wie eine, in der das Feld gar
      nicht vorgesehen ist — und niemand käme auf die Idee, sie nachzutragen.
    */
    kunden = [{ ...KUNDE, vatId: undefined, email: undefined }];
    zeige();
    await screen.findByText('Kundendaten');
    expect(angabe('UID-Nummer').textContent).toBe('nicht hinterlegt');
    expect(angabe('E-Mail').textContent).toBe('nicht hinterlegt');
  });

  it('Runde 6, G19: die Rechnungsanschrift trägt eine Beschriftung, nicht zwei', async () => {
    zeige();
    await screen.findByText('Kundendaten');
    expect(screen.getByRole('heading', { name: 'Rechnungsanschrift' })).toBeInTheDocument();
    expect(screen.queryByText('Rechnungsadresse')).toBeNull();
  });

  it('Runde 6, G19: ohne Anschrift steht „nicht hinterlegt“ unter der Überschrift', async () => {
    kunden = [{ ...KUNDE, address: '' }];
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Rechnungsanschrift' })).closest('section')!;
    expect(within(karte).getByText('nicht hinterlegt')).toBeInTheDocument();
  });

  it('macht Adresse und Telefon zum Handgriff', async () => {
    zeige();
    await screen.findByText('Kundendaten');
    expect(within(screen.getByRole('complementary')).getByRole('link', { name: /in Google Maps öffnen/ })).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps'),
    );
    expect(within(screen.getByRole('complementary')).getByRole('link', { name: /anrufen/ })).toHaveAttribute(
      'href',
      'tel:+436641234567',
    );
  });

  it('weist einen stillgelegten Kunden aus', async () => {
    kunden = [{ ...KUNDE, active: false }];
    zeige();
    expect(await screen.findByText('Inaktiv')).toBeInTheDocument();
  });

  it('bietet kein einziges Eingabefeld an', async () => {
    /*
      DIE GEGENPROBE. Die Grenze steht ohnehin im Zeilenschutz — eine
      Verwaltung, die speichert, bekommt einen Fehler. Ein Formular
      anzubieten, das beim Absenden abgewiesen wird, ist trotzdem eine
      Zumutung: man tippt, drückt, und erfährt erst dann, dass man es nicht
      darf.
    */
    zeige();
    await screen.findByText('Kundendaten');
    expect(screen.queryByLabelText('UID-Nummer')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
  });
});

describe('Baustellen', () => {
  it('findet Baustellen, die nur über den Namen zusammenhängen', async () => {
    // Umgezogen aus CustomersView.test.tsx — der Fall, für den es die Akte gibt.
    namensgleich = [
      { id: 'p9', companyId: 'perl', projectNumber: 'B-042', customerName: KUNDE.name, status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    expect(await screen.findByText(/keinem Kunden zugeordnet/)).toBeInTheDocument();
    expect(screen.getByText(/B-042/)).toBeInTheDocument();
  });

  it('stellt die Verbindung auf einen Klick her', async () => {
    const bediener = userEvent.setup();
    namensgleich = [
      { id: 'p9', companyId: 'perl', projectNumber: 'B-042', customerName: KUNDE.name, status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    await screen.findByText(/keinem Kunden zugeordnet/);
    await bediener.click(screen.getByRole('button', { name: 'Zuordnen' }));

    // Der Name wandert als Kopie mit — die Baustellenlisten zeigen ihn, ohne
    // die Kunden zu laden.
    expect(assignProjectToCustomer).toHaveBeenCalledWith('p9', 'k1', 'Hausverwaltung Nord');
  });

  it('bietet der Verwaltung das Zuordnen nicht an', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    namensgleich = [
      { id: 'p9', companyId: 'perl', projectNumber: 'B-042', customerName: KUNDE.name, status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    await screen.findByText(/keinem Kunden zugeordnet/);
    expect(screen.queryByRole('button', { name: 'Zuordnen' })).toBeNull();
  });

  it('unterscheidet einen Ladefehler von „keine Baustelle“', async () => {
    // Umgezogen. „Konnte nicht geladen werden" und „es gibt keine" sind
    // verschiedene Aussagen; sie gleich aussehen zu lassen war der Grund,
    // warum der Fehler so lange unbemerkt blieb.
    listUnlinkedProjectsByName.mockRejectedValueOnce(new Error('offline'));
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    expect((await screen.findAllByText(/nicht geladen werden/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Noch keine Baustelle zugeordnet.')).not.toBeInTheDocument();
  });

  it('sagt bei leerer Akte, dass exakt gesucht wurde', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    expect(await screen.findByText(/Gesucht wurde nach exakt/)).toBeInTheDocument();
  });
});

describe('Wartungen in der Akte', () => {
  it('zeigt sie mit Fälligkeit', async () => {
    wartungen = [
      {
        id: 'w1',
        companyId: 'perl',
        customerId: 'k1',
        customerName: KUNDE.name,
        anlage: 'Therme Vaillant ecoTEC',
        intervallMonate: 12,
        faelligAm: '2026-04-10',
        aktiv: true,
      } as Wartung & { id: string },
    ];
    zeige();
    expect(await screen.findByText('Therme Vaillant ecoTEC')).toBeInTheDocument();
    expect(screen.getByText('Seit 52 Tagen überfällig')).toBeInTheDocument();
  });

  it('bleibt weg, solange das Modul aus ist', async () => {
    modulAn = false;
    zeige();
    await screen.findByText('Kundendaten');
    expect(screen.queryByText('Wartungen')).toBeNull();
    expect(listWartungenForCustomer).not.toHaveBeenCalled();
  });
});

describe('Wenn es den Kunden nicht gibt', () => {
  it('sagt das — statt einen Ladefehler vorzutäuschen', async () => {
    /*
      Wer einem alten Lesezeichen folgt, soll erfahren, dass der Datensatz weg
      ist. „Konnte nicht geladen werden" schickte ihn stattdessen auf die
      Suche nach einem Netzproblem.
    */
    kunden = [];
    zeige('gibtsnicht');
    expect(await screen.findByText(/Diesen Kunden gibt es nicht/)).toBeInTheDocument();
  });
});

describe('Zahlungsziel, Skonto und Nachlass in der Akte (G-11)', () => {
  it('stehen in den Kundendaten; ohne Angaben fehlt die Zeile', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    kunden = [{ ...KUNDE, zahlungszielTage: 30, skontoProzent: 0, nachlassProzent: 5 }];
    const { unmount } = zeige();
    await screen.findByText('Kundendaten');
    expect(angabe('Konditionen').textContent).toBe('Zahlungsziel 30 Tage, kein Skonto, Nachlass 5 %');
    unmount();
    kunden = [KUNDE];
    zeige();
    await screen.findByText('Kundendaten');
    expect(screen.queryByText('Konditionen')).toBeNull();
  });

  it('lassen sich setzen und wieder leeren; ein halber Skonto wird abgewiesen', async () => {
    kunden = [{ ...KUNDE, zahlungszielTage: 30 }];
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    await bediener.clear(await screen.findByLabelText('Zahlungsziel'));
    await bediener.type(screen.getByLabelText('Skonto'), '3');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Zum Skonto gehört die Frist in Tagen.')).toBeInTheDocument();
    expect(updateCustomer).not.toHaveBeenCalled();
    await bediener.type(screen.getByLabelText('Skontofrist'), '10');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(() => expect(updateCustomer).toHaveBeenCalledWith('perl', 'k1', expect.objectContaining({
      zahlungszielTage: null, skontoProzent: 3, skontoTage: 10,
    }), STAND));
  });
});

describe('Die Stammdaten bearbeiten — in der Akte statt woanders', () => {
  /*
    WAS VORHER PASSIERTE. Der Knopf „Bearbeiten" führte in das Formular der
    Kundenliste — also aus der Akte heraus, um etwas zu ändern, das in der
    Akte steht. Wer zurückkam, stand wieder in der Liste und musste den
    Kunden erneut suchen.
  */
  it('öffnet die bestehenden Werte über Bearbeiten', async () => {
    zeige();
    await bearbeite();
    expect(await screen.findByLabelText('UID-Nummer')).toHaveValue('ATU12345678');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Hausverwaltung Nord');
  });

  it('hält den Speichern-Balken zurück, solange nichts geändert wurde', async () => {
    /*
      DER GANZE PUNKT DES ENTWURFS. Ein Balken, der von Anfang an dasteht,
      behauptet eine Änderung, die es nicht gibt — und wer ihn einmal
      ignoriert hat, ignoriert ihn auch beim nächsten Mal.
    */
    zeige();
    await bearbeite();
    await screen.findByLabelText('UID-Nummer');
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
  });

  it('lässt ihn erscheinen, sobald sich etwas ändert', async () => {
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    await bediener.type(await screen.findByLabelText('UID-Nummer'), '9');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeInTheDocument();
  });

  it('nimmt ihn wieder weg, wenn die Änderung zurückgetippt wird', async () => {
    // Die Gegenprobe: ein Balken, der nur auf „es wurde getippt" hört, bliebe
    // stehen, obwohl wieder dasselbe dasteht wie vorher.
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText('UID-Nummer');
    await bediener.type(feld, '9');
    await bediener.type(feld, '{backspace}');
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
  });

  it('speichert und sagt, wie viele Baustellen mitgewandert sind', async () => {
    /*
      Der Kundenname steht als Kopie auf jeder Baustelle. Ein Umbenennen zieht
      sie nach — das lautlos zu tun hiesse, eine Änderung an fremden
      Datensätzen zu verschweigen.
    */
    nachgezogen = 3;
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/^Name/);
    await bediener.clear(feld);
    await bediener.type(feld, 'Hausverwaltung Süd');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));

    await screen.findByText('Kunde gespeichert. Der neue Name steht jetzt auch auf 3 Baustellen.');
    expect(updateCustomer).toHaveBeenCalledWith(
      'perl', 'k1', { name: 'Hausverwaltung Süd' }, STAND,
    );
  });

  it('schickt nur das geänderte Feld — und immer den Namen, damit der Schreibweg bleibt (A-2)', async () => {
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    await bediener.type(await screen.findByLabelText('E-Mail'), 'x');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCustomer).toHaveBeenCalledWith(
      'perl', 'k1', { name: 'Hausverwaltung Nord', email: 'office@hv-nord.atx' }, STAND,
    ));
  });

  it('inzwischen anderswo dieselbe Angabe geändert: fragt nach; eine andere fragt nicht (A-2, E-F14)', async () => {
    const bediener = userEvent.setup();
    // GEGENPROBE: ohne das Rollen bleibt die Frage unter der Speicherleiste, und der Knopf ist nur grau.
    const gerollt: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { gerollt.push(this.textContent ?? ''); };
    zeige();
    await bearbeite();
    await bediener.type(await screen.findByLabelText('E-Mail'), 'x');
    updateCustomer.mockImplementationOnce(async () => {
      kunden = [{ ...KUNDE, name: 'HV Nord GmbH', email: 'neu@hv-nord.at', updatedAt: STAND + 5 }];
      throw Object.assign(new Error('Der Kunde wurde inzwischen anderswo geändert.'), { code: 'SL409' });
    });
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/während hier bearbeitet wurde: E-Mail\./)).toBeInTheDocument();
    expect(updateCustomer).toHaveBeenCalledTimes(1);
    expect(gerollt.some((t) => t.startsWith('Inzwischen geändert — übernehmen?'))).toBe(true);
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    await bediener.click(screen.getByRole('button', { name: 'Meine Eingabe behalten' }));
    // Der neue Name des anderen geht mit, nicht der alte vom Öffnen — sonst wäre er zurückgesetzt.
    updateCustomer.mockImplementationOnce(async () => {
      kunden = [{ ...KUNDE, name: 'HV Nord GmbH', email: 'neu@hv-nord.at', notes: 'neu', updatedAt: STAND + 9 }];
      throw Object.assign(new Error('Der Kunde wurde inzwischen anderswo geändert.'), { code: 'SL409' });
    });
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCustomer).toHaveBeenLastCalledWith(
      'perl', 'k1', { name: 'HV Nord GmbH', email: 'office@hv-nord.atx' }, STAND + 9,
    ));
    expect(screen.queryByText('Inzwischen geändert — übernehmen?')).toBeNull();
  });

  it('Runde 6, M6: fragt bei einer geänderten PLZ, die nicht passt, nach — und speichert auf Bestätigung', async () => {
    kunden = [{ ...KUNDE, strasse: 'Ringstraße 3', plz: '2700', ort: 'Wiener Neustadt', land: 'AT' }];
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    const plz = await screen.findByLabelText('PLZ');
    await bediener.clear(plz);
    await bediener.type(plz, '82');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    const dialog = await screen.findByRole('dialog', { name: /Angaben prüfen/ });
    expect(within(dialog).getByText(/PLZ „82“/)).toBeInTheDocument();
    expect(updateCustomer).not.toHaveBeenCalled();
    await bediener.click(within(dialog).getByRole('button', { name: 'Trotzdem speichern' }));
    await waitFor(() => expect(updateCustomer).toHaveBeenCalledWith('perl', 'k1', expect.objectContaining({ plz: '82' }), STAND));
  });

  it('Runde 6, M6: eine E-Mail ohne Endung wird schon im Feld gemeldet; ein unveränderter Altbestand fragt nicht', async () => {
    kunden = [{ ...KUNDE, email: 'office@hv-nord' }];
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    expect(await screen.findByText(/E-Mail-Adresse ist unvollständig/)).toBeInTheDocument();
    await bediener.type(screen.getByLabelText('UID-Nummer'), '9');
    await bediener.clear(screen.getByLabelText('UID-Nummer'));
    await bediener.type(screen.getByLabelText('UID-Nummer'), 'ATU12345678');
    await bediener.type(screen.getByLabelText(/^Name/), 'x');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCustomer).toHaveBeenCalled());
    expect(screen.queryByRole('dialog', { name: /Angaben prüfen/ })).toBeNull();
  });

  it('weist einen leeren Namen ab, statt ihn zu speichern', async () => {
    /*
      Am Namen hängen Baustellen und Rechnungen. Ein leerer Name käme in der
      Datenbank durch — die Spalte ist `not null`, aber eine leere
      Zeichenkette ist nicht null — und hinterliesse eine Akte ohne
      Überschrift.
    */
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    await bediener.clear(await screen.findByLabelText(/^Name/));
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Ohne Namen/);
    expect(updateCustomer).not.toHaveBeenCalled();
  });

  it('stellt mit „Verwerfen“ den gespeicherten Stand wieder her', async () => {
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText('UID-Nummer');
    await bediener.clear(feld);
    await bediener.type(feld, 'ATU99999999');
    await bediener.click(screen.getByRole('button', { name: 'Verwerfen' }));

    expect(feld).toHaveValue('ATU12345678');
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
  });

  it('behält Anrufen und Karte — dafür macht das Büro die Akte auf', async () => {
    /*
      Ein Eingabefeld allein nähme der Akte genau das. Die Verweise folgen
      dem, was IM FELD steht: wer eine Nummer korrigiert, kann sie sofort
      wählen, ohne vorher zu speichern.
    */
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText('Telefon');
    await bediener.clear(feld);
    await bediener.type(feld, '0664 9999999');

    expect(screen.getByRole('link', { name: /0664 9999999/ }))
      .toHaveAttribute('href', 'tel:+436649999999');
  });
});

describe('Die Angebote der Akte', () => {
  it('sucht nach der KENNUNG des Kunden, nicht nach seinem Namen', async () => {
    /*
      DER FEHLER, DER NIE AUFFIEL. Hier stand der Name; die Abfrage filtert
      aber auf `customerId`, und `quotes.customer_id` ist eine `uuid`. Unter
      Postgres scheitert sie damit an JEDEM Kunden — die Akte meldete „die
      Angebote konnte nicht geladen werden". Unter Firestore kam einfach
      nichts zurück, was wie „noch kein Angebot" aussah; der Abschnitt hat
      also nie funktioniert.
    */
    zeige();
    await screen.findByText('Kundendaten');
    // Die Obergrenze geht ausdrücklich mit: die Akte sagt, wenn sie erreicht ist.
    expect(listQuotesForCustomer).toHaveBeenCalledWith('perl', 'k1', 100);
  });

  /*
    DIE GRENZE STEHT DA, WIE BEI DEN EINGÄNGEN. Vorher hörte die Liste bei
    hundert still auf, und nichts unterschied das von „mehr gibt es nicht“.
  */
  const viele = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: `q${i}`, companyId: 'perl', quoteNumber: `AN-2026-${String(i).padStart(4, '0')}`, customerId: 'k1',
    totalNetto: 100, status: 'Versendet',
  }) as unknown as Quote & { id: string });

  it('bei hundert Angeboten sagt die Akte, dass ältere die Suche findet', async () => {
    angebote = viele(100);
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    await screen.findByRole('link', { name: /AN-2026-0000/ });
    expect(document.getElementById('k-angebote')).toHaveTextContent('Die jüngsten 100 — ältere findet die Suche in den Angeboten.');
  });

  it('Erhaltung: darunter keine Grenzzeile', async () => {
    angebote = viele(99);
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    await screen.findByRole('link', { name: /AN-2026-0000/ });
    expect(document.getElementById('k-angebote')).not.toHaveTextContent('Die jüngsten');
  });
});

describe('Nur, was die Rolle öffnen darf (Prüflauf 25.09.2026, P4-03)', () => {
  const BAUSTELLE = {
    id: 'p1', companyId: 'perl', projectNumber: '2026-042', address: 'Ringstraße 3',
    status: 'Aktiv', customerId: 'k1', customerName: 'Hausverwaltung Nord',
  } as Project & { id: string };
  const ANGEBOT = {
    id: 'q1', companyId: 'perl', quoteNumber: 'A-2026-0007', customerId: 'k1',
    totalNetto: 100, status: 'Versendet',
  } as unknown as Quote & { id: string };

  beforeEach(() => {
    zugeordnet = [BAUSTELLE];
    angebote = [ANGEBOT];
  });

  it('verlinkt Baustelle und Angebot für die Leitung — mit 48 px Tastfläche (P4-09)', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    const baustelle = await screen.findByRole('link', { name: /2026-042.*Ringstraße 3/ });
    expect(baustelle).toHaveAttribute('href', '/admin-projects/p1');
    expect(baustelle.className).toMatch(/\bmin-h-touch\b/);
    // E99: der Pfeil ist das Zeichen jeder Liste (`ListRow pfeil`), kein Textzeichen „→“ mehr.
    expect(baustelle.querySelector('.zeile-pfeil')).not.toBeNull();
    expect(baustelle).not.toHaveTextContent('→');
    await userEvent.click(screen.getByRole('tab', { name: 'Belege' }));
    const angebot = await screen.findByRole('link', { name: /A-2026-0007/ });
    // D2-A7: dieselbe Belegzeile wie überall — 72 px hoch (`.akten-belegzeile`), mit Pfeil.
    expect(angebot).toHaveClass('akten-belegzeile');
    expect(angebot.querySelector('.zeile-pfeil')).not.toBeNull();
  });

  it('zeigt der Verwaltung die Baustelle als Text und keine Angebotskarte', async () => {
    /*
      Die Verwaltung darf die Baustellenliste nicht öffnen — der Link führte
      auf „Kein Zugriff". Angebote liest sie per Zeilenschutz nicht: die
      Karte sagte „Noch kein Angebot.", obwohl es eines gab.
    */
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    expect(document.getElementById('k-baustellen')).toHaveTextContent('2026-042');
    expect(document.getElementById('k-baustellen')).toHaveTextContent('Ringstraße 3');
    expect(screen.queryByRole('link', { name: /2026-042/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Angebote' })).not.toBeInTheDocument();
    expect(screen.queryByText('Noch kein Angebot.')).not.toBeInTheDocument();
    expect(listQuotesForCustomer).not.toHaveBeenCalled();
  });

  it('zeigt der Buchhaltung die Angebote, die Baustelle aber als Text', async () => {
    rolle = 'Buchhaltung';
    nutzer = NUTZER();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    expect(await screen.findByRole('link', { name: /A-2026-0007/ })).toHaveAttribute('href', '/quotes/q1');
    expect(document.getElementById('k-baustellen')).toHaveTextContent('2026-042');
    expect(document.getElementById('k-baustellen')).toHaveTextContent('Ringstraße 3');
    expect(screen.queryByRole('link', { name: /2026-042/ })).not.toBeInTheDocument();
  });
});

describe('Die Rechnungen der Akte', () => {
  it('zeigt sie — gesucht über die Baustellen des Kunden, geöffnet im Fenster der Akte', async () => {
    zugeordnet = [{ id: 'p1', projectNumber: '2026-001', customerName: 'Familie Huber', customerId: 'k1' } as Project & { id: string }];
    rechnungen = [{
      id: 'r1', invoiceNumber: 'RE-2026-1001', invoiceDate: '2026-09-10', projectNumber: '2026-001',
      totalBrutto: 1200, paymentStatus: 'Teilbezahlt',
    }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    const zeile = await screen.findByRole('button', { name: /RE-2026-1001/ });
    expect(zeile).toHaveTextContent(/^10\.09\.2026 RE-2026-1001 2026-001Teilbezahlt€\s1.200,00 brutto$/);
    // V11: der Stand mit seinem Zeichen, wie in jeder Belegzeile — vorher ein Wort im grauen Text.
    expect(within(zeile).getByText('Teilbezahlt')).toHaveClass('stand');
    // Gegenprobe zum alten Weg: kein Verweis mehr, der die Seite wechselt.
    expect(screen.queryByRole('link', { name: /RE-2026-1001/ })).toBeNull();
    await userEvent.click(zeile);
    const fenster = await screen.findByRole('dialog', { name: 'Rechnung RE-2026-1001' });
    expect(within(fenster).getByText('Rechnungsdatum')).toBeInTheDocument();
    // V10 (13.11.2026): der Stand steht oben am Beleg und weiter beim Zahlstand — zweimal im Fenster.
    expect(within(fenster).getAllByText('Teilbezahlt').length).toBeGreaterThanOrEqual(1);
    // A10: ohne Liste der Baustellen — die Datenbank sucht über den Kunden.
    expect(listInvoiceKoepfeForCustomer).toHaveBeenCalledWith('perl', 'k1');
  });

  /*
    L-3: die Akte trägt Köpfe. GEGENPROBE (gesehen, mit dem Fenster von
    vorher): `listInvoicesByIds` wird nie gerufen, das PDF bekommt eine
    Rechnung ohne Positionen.
  */
  it('holt nur Köpfe; das Fenster holt die eine Rechnung, und das PDF wartet auf sie', async () => {
    firma = { id: 'perl' };
    rechnungen = ['r1', 'r2'].map((id, i) => ({
      id, invoiceNumber: `RE-2026-100${i + 1}`, invoiceDate: '2026-09-10', projectNumber: '2026-001', totalBrutto: 1200, paymentStatus: 'Offen',
    }));
    let da: (z: unknown[]) => void = () => undefined;
    listInvoicesByIds.mockImplementationOnce(() => new Promise((f) => { da = f; }));
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    await screen.findByRole('button', { name: /RE-2026-1002/ });
    expect(listInvoicesByIds).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /RE-2026-1002/ }));
    const fenster = within(await screen.findByRole('dialog', { name: 'Rechnung RE-2026-1002' }));
    expect(listInvoicesByIds.mock.calls).toEqual([['perl', ['r2']]]);
    // Bevor der Beleg da ist: Kopf und Knöpfe stehen schon, die Leistungen sagen, dass sie kommen.
    expect(fenster.getByText('Rechnungsdatum')).toBeInTheDocument();
    expect(fenster.getByText('Leistungen werden geladen …')).toBeInTheDocument();
    await userEvent.click(fenster.getByRole('button', { name: 'PDF laden' }));
    expect(rechnungPdfLaden).not.toHaveBeenCalled();
    da([{ ...(rechnungen[1] as object), paymentStatus: 'Bezahlt', positions: [POSITION] }]);
    expect(await fenster.findByText('Heizkörper montieren')).toBeInTheDocument();
    expect(fenster.queryByText('Leistungen werden geladen …')).toBeNull();
    // Der Stand bleibt der aus der Akte; vom Beleg kommen nur seine Teile (`mitBeleg`).
    await waitFor(() => expect(rechnungPdfLaden).toHaveBeenCalledTimes(1));
    expect(rechnungPdfLaden.mock.calls[0][1]).toMatchObject({ id: 'r2', paymentStatus: 'Offen', positions: [POSITION] });
  });

  it('lässt sich der Beleg nicht laden, sagt es das Fenster — ohne PDF, mit neuem Versuch', async () => {
    firma = { id: 'perl' };
    rechnungen = [{ id: 'r1', invoiceNumber: 'RE-2026-1001', invoiceDate: '2026-09-10', projectNumber: '2026-001', totalBrutto: 1200, paymentStatus: 'Offen' }];
    listInvoicesByIds.mockRejectedValueOnce(new Error('weg'));
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    await userEvent.click(await screen.findByRole('button', { name: /RE-2026-1001/ }));
    const fenster = within(await screen.findByRole('dialog', { name: 'Rechnung RE-2026-1001' }));
    expect(await fenster.findByText(/konnten nicht geladen werden — ohne sie gibt es hier kein PDF\./)).toBeInTheDocument();
    expect(fenster.queryByRole('button', { name: 'PDF laden' })).toBeNull();
    expect(fenster.getByRole('button', { name: 'In Rechnungen bearbeiten' })).toBeInTheDocument();
    await userEvent.click(fenster.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await fenster.findByText('Heizkörper montieren')).toBeInTheDocument();
    expect(fenster.getByRole('button', { name: 'PDF laden' })).toBeInTheDocument();
  });

  /* GEGENPROBE (gesehen, ohne die Zählung): der Kopf der Karte trägt keine Zahl, der Satz nennt keine. */
  it('an der Grenze von 500 nennt die Akte, wie viele es insgesamt sind; darunter fragt sie nicht', async () => {
    const viele = (n: number) => Array.from({ length: n }, (_, i) => ({
      id: `r${i}`, invoiceNumber: `RE-${1000 + i}`, invoiceDate: '2026-09-10', projectNumber: '2026-001', totalBrutto: 100, paymentStatus: 'Bezahlt',
    }));
    rechnungen = viele(499);
    const { unmount } = zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    await screen.findByRole('button', { name: 'Alle 499 zeigen' });
    expect(zaehleRechnungenDesKunden).not.toHaveBeenCalled();
    unmount();
    rechnungen = viele(500);
    zaehleRechnungenDesKunden.mockResolvedValueOnce(1812);
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mehr zeigen' }));
    expect(zaehleRechnungenDesKunden).toHaveBeenCalledWith('k1');
    expect(await screen.findByText(/^Die jüngsten 500 und alle offenen von insgesamt 1\D812 — ältere findet die Suche in den Rechnungen\.$/)).toBeInTheDocument();
    expect(document.getElementById('k-rechnungen')).toHaveTextContent('1812');
  });

  it('trennt Nummer und Datum durch ein echtes Leerzeichen (Runde 3, G4)', async () => {
    // Nur per Abstand getrennt, las sich die Zeile beim Kopieren „RE-2026-100110.09.2026“.
    rechnungen = [{
      id: 'r1', invoiceNumber: 'RE-2026-1001', invoiceDate: '2026-09-10', projectNumber: '2026-001',
      totalBrutto: 1200, paymentStatus: 'Offen',
    }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    const nummer = await within(document.getElementById('k-rechnungen')!).findByText('RE-2026-1001');
    // Die Baustelle steht weiter bei jeder Rechnung (D2-A7).
    expect(nummer.closest('.akten-zeile-inhalt')!.textContent).toMatch(/^10\.09\.2026 RE-2026-1001 2026-001$/);
  });

  it('zeigt die jüngsten fünf — alle erst auf Wunsch', async () => {
    rechnungen = Array.from({ length: 7 }, (_, i) => ({
      id: `r${i}`, invoiceNumber: `RE-2026-10${i}`, invoiceDate: '2026-09-10', projectNumber: '2026-001',
      totalBrutto: 100, paymentStatus: 'Bezahlt',
    }));
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    await screen.findByRole('button', { name: /RE-2026-100/ });
    expect(screen.getAllByRole('button', { name: /RE-2026-10/ })).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: 'Alle 7 zeigen' }));
    expect(screen.getAllByRole('button', { name: /RE-2026-10/ })).toHaveLength(7);
  });

  it('sagt, wenn es noch keine gibt — und wenn sie nicht geladen werden konnten', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    expect(await screen.findByText('Noch keine Rechnung.')).toBeInTheDocument();
  });

  it('meldet einen Ladefehler, statt eine leere Liste vorzutäuschen', async () => {
    rechnungenWirft = true;
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Belege' }));
    expect(await within(await screen.findByRole('tabpanel')).findByText(/^Die Rechnungen konnten/)).toBeInTheDocument();
  });

  it('zeigt sie nur, wer Rechnungen stellt — die Verwaltung nicht', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    // Gewartet wird auf die Stammdaten, nicht mehr auf die Karte „Angebote":
    // die sieht die Verwaltung seit P4-03 (Prüflauf 25.09.2026) nicht mehr —
    // sie liest per Zeilenschutz keine Angebote.
    await screen.findByText('Kundendaten');
    expect(screen.queryByRole('heading', { name: 'Rechnungen' })).not.toBeInTheDocument();
    expect(listInvoiceKoepfeForCustomer).not.toHaveBeenCalled();
  });
});

describe('Die Verwaltung mit der Freigabe „Kunden pflegen“', () => {
  beforeEach(() => {
    rolle = 'Verwaltung';
    freigabe = true;
    nutzer = NUTZER();
  });

  it('bearbeitet die Stammdaten in der Akte', async () => {
    zeige();
    await bearbeite();
    expect(await screen.findByLabelText('UID-Nummer')).toHaveValue('ATU12345678');
  });

  it('ordnet aber keine Baustelle zu — das ändert die Baustelle', async () => {
    namensgleich = [
      { id: 'p9', companyId: 'perl', projectNumber: 'B-042', customerName: KUNDE.name, status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    await screen.findByText(/keinem Kunden zugeordnet/);
    expect(screen.queryByRole('button', { name: 'Zuordnen' })).toBeNull();
  });

  it('und bekommt den Hinweis auf die Übernahme in der Kundenliste nicht, die sie nicht hat', async () => {
    zeige();
    await bearbeite();
    await screen.findByLabelText('UID-Nummer');
    expect(screen.queryByText(/Gesucht wurde nach exakt/)).not.toBeInTheDocument();
  });

  it('ohne Freigabe liest sie nur', async () => {
    freigabe = false;
    nutzer = NUTZER();
    zeige();
    await screen.findByText('Hausverwaltung Nord');
    expect(screen.queryByLabelText('UID-Nummer')).not.toBeInTheDocument();
  });
});

// Testbericht 30.09.2026, M10 — Kundenart und die Form der UID in der Akte.
describe('Kundenart und UID in der Akte', () => {
  it('eine geänderte UID in falscher Form wird nicht gespeichert', async () => {
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText('UID-Nummer');
    await bediener.clear(feld);
    await bediener.type(feld, 'ATU1');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/acht Ziffern/);
    expect(updateCustomer).not.toHaveBeenCalled();
  });

  it('die Kundenart lässt sich wählen und wird gespeichert', async () => {
    const bediener = userEvent.setup();
    zeige();
    await bearbeite();
    await bediener.selectOptions(await screen.findByLabelText('Kundenart'), 'unternehmen');
    await bediener.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateCustomer).toHaveBeenCalled());
    expect(updateCustomer).toHaveBeenCalledWith('perl', 'k1', expect.objectContaining({ kundenart: 'unternehmen' }), STAND);
  });
});

describe('Prüfung bei VIES (offene Punkte E2)', () => {
  const PRUEFUNG: UidPruefung = {
    id: '1', customerId: 'k1', uid: 'ATU12345678', gueltig: true, name: 'HAUSVERWALTUNG NORD GMBH',
    adresse: 'Ringstraße 3\nAT-2700 Wiener Neustadt', abfrageId: 'WAPIAAAAZ1', eigeneUid: 'ATU99999999',
    abgefragtAm: Date.parse('2026-10-02T08:15:00Z'), durch: 'buch', durchName: 'Erna Buch', am: Date.parse('2026-10-02T08:15:01Z'),
  };

  it('Aktenlinie 03 · behält eine laufende UID-Prüfung beim Öffnen und Schließen des Editors', async () => {
    let beenden!: (r: { pruefung: UidPruefung }) => void;
    uidBeiViesPruefen.mockImplementation(() => new Promise((resolve) => { beenden = resolve; }));
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    await screen.findByText('Noch nicht bei VIES geprüft.');
    await userEvent.click(screen.getByRole('button', { name: 'Bei VIES prüfen' }));
    await bearbeite();
    expect(within(screen.getByRole('dialog', { name: 'Kunde bearbeiten' })).getByRole('button', { name: 'Bei VIES prüfen' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await act(async () => { beenden({ pruefung: PRUEFUNG }); });
    expect(await screen.findByText(/Abfrage-ID/)).toHaveTextContent('WAPIAAAAZ1');
    expect(uidBeiViesPruefen).toHaveBeenCalledTimes(1);
    expect(listUidPruefungen).toHaveBeenCalledTimes(1);
  });

  it('fragt die gespeicherte UID ab und zeigt Ergebnis, Zeitpunkt und Abfrage-ID', async () => {
    uidBeiViesPruefen.mockResolvedValue({ pruefung: PRUEFUNG });
    const u = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText('Noch nicht bei VIES geprüft.')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Bei VIES prüfen' }));
    expect(uidBeiViesPruefen).toHaveBeenCalledWith('k1');
    expect(await screen.findByText('Gültig')).toBeInTheDocument();
    expect(screen.getByText(/laut VIES am 02\.10\.2026, 10:15/)).toBeInTheDocument();
    expect(screen.getByText('WAPIAAAAZ1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erneut bei VIES prüfen' })).toBeInTheDocument();
  });

  it('sagt, wenn VIES nicht antwortet — und hält nichts fest', async () => {
    uidBeiViesPruefen.mockRejectedValue(new Error('Der Dienst dieses Landes antwortet gerade nicht. Bitte später noch einmal prüfen.'));
    const u = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    await u.click(await screen.findByRole('button', { name: 'Bei VIES prüfen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/antwortet gerade nicht/);
    expect(screen.getByText('Noch nicht bei VIES geprüft.')).toBeInTheDocument();
  });

  it('eine Abfrage zu einer früheren UID gilt nicht für die heutige (Gegenprobe: zur heutigen)', async () => {
    pruefungen = [{ ...PRUEFUNG, uid: 'ATU11111111' }];
    const { unmount } = zeige();
    expect(await screen.findByText('Noch nicht bei VIES geprüft.')).toBeInTheDocument();
    unmount();
    pruefungen = [PRUEFUNG, { ...PRUEFUNG, id: '0', gueltig: false, abfrageId: null }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText('Gültig')).toBeInTheDocument();
    expect(screen.getByText('Frühere Abfragen (1)')).toBeInTheDocument();
  });

  it('eine geänderte, noch nicht gespeicherte UID wird nicht geprüft', async () => {
    const u = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    await bearbeite();
    const feld = await screen.findByLabelText('UID-Nummer');
    await u.clear(feld);
    await u.type(feld, 'ATU87654321');
    expect(screen.getByText(/Erst speichern/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bei VIES prüfen' })).toBeNull();
  });

  it('eine Schweizer UID: VIES kennt sie nicht, kein Knopf', async () => {
    kunden = [{ ...KUNDE, vatId: 'CHE123456789' }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText(/außerhalb der EU lässt sich bei VIES nicht prüfen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /VIES prüfen/ })).toBeNull();
  });

  // Runde 3, G21: „ohne Abfrage-ID“ sagt, warum.
  it('nennt den Grund für eine Abfrage ohne Abfrage-ID', async () => {
    pruefungen = [{ ...PRUEFUNG, abfrageId: null, eigeneUid: null,
      ohneIdGrund: 'VIES erkennt die eigene UID-Nummer aus den Firmendaten nicht an.' }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText(
      /^ohne Abfrage-ID: VIES erkennt die eigene UID-Nummer aus den Firmendaten nicht an\./,
    )).toBeInTheDocument();
  });

  it('bei einer älteren Abfrage ohne gespeicherten Grund: aus der fehlenden eigenen UID', async () => {
    pruefungen = [{ ...PRUEFUNG, abfrageId: null, eigeneUid: null }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText(/ohne Abfrage-ID: Die eigene UID-Nummer ging nicht mit/)).toBeInTheDocument();
  });

  it('ein Unternehmen ohne UID: der Abschnitt sagt, wann geprüft werden kann', async () => {
    kunden = [{ ...KUNDE, vatId: '', kundenart: 'unternehmen' }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText('Mit einer gespeicherten UID-Nummer lässt sie sich hier bei VIES prüfen.')).toBeInTheDocument();
  });

  it('eine gespeicherte UID in falscher Form: der Abschnitt nennt den Fehler', async () => {
    kunden = [{ ...KUNDE, vatId: 'ATU1234' }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText(/hat nicht die richtige Form: Eine österreichische UID-Nummer/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /VIES prüfen/ })).toBeNull();
  });

  it('ohne UID kein Abschnitt, und der Supportzugang liest nur mit', async () => {
    kunden = [{ ...KUNDE, vatId: '' }];
    const { unmount } = zeige();
    await screen.findByText('Kundendaten');
    expect(screen.queryByText('Prüfung bei VIES')).toBeNull();
    unmount();
    kunden = [KUNDE];
    einblick = { betrieb: 'perl' };
    pruefungen = [PRUEFUNG];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Stammdaten' }));
    expect(await screen.findByText('Gültig')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /VIES prüfen/ })).toBeNull();
  });
});

describe('Termine in der Kundenakte (Plan 10.4)', () => {
  it('die Verwaltung sieht die Karte und kann anlegen — hier entsteht die Besichtigung', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Termine und Wartungen' }));
    const titel = await screen.findByRole('heading', { name: 'Termine' });
    expect(within(titel.closest('section')!).getByRole('button', { name: 'Termin anlegen' })).toBeInTheDocument();
  });

  it('nicht die Buchhaltung — sie liest keine Termine, die Karte sagte sonst „Keine Termine"', async () => {
    rolle = 'Buchhaltung';
    nutzer = NUTZER();
    zeige();
    await screen.findByRole('tab', { name: 'Stammdaten' });
    expect(screen.queryByRole('heading', { name: 'Termine' })).not.toBeInTheDocument();
  });

  it('nicht ohne das Modul Einsatzplanung', async () => {
    modulAn = false;
    zeige();
    await screen.findByRole('tab', { name: 'Stammdaten' });
    expect(screen.queryByRole('heading', { name: 'Termine' })).not.toBeInTheDocument();
  });
});

/*
  LINIE „LOT“ (Schritt E7): Sprungleiste zu den Teilen, die es für die Rolle
  gibt; Stammdaten als Kurzzeilen; Notiz und Handgriffe ohne Aufklappen.
*/
describe('Die Kundenakte in der Linie „Lot“', () => {
  it('ordnet alle zulässigen Teile den Bereichen zu', async () => {
    zeige();
    const leiste = await screen.findByRole('tablist');
    expect(within(leiste).getAllByRole('tab').map((a) => a.textContent)).toEqual(['Übersicht', 'Baustellen', 'Belege', 'Termine und Wartungen', 'Stammdaten']);
    await waitFor(() => { for (const id of ['k-daten', 'k-termine', 'k-baustellen', 'k-wartungen', 'k-rechnungen', 'k-angebote', 'k-auskunft']) expect(document.getElementById(id)).not.toBeNull(); });
  });
  it('Gegenprobe: die Verwaltung springt nicht zu Rechnungen und Angeboten, die sie nicht sieht', async () => {
    rolle = 'Verwaltung'; nutzer = NUTZER();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    expect(document.getElementById('k-rechnungen')).toBeNull();
    expect(document.getElementById('k-angebote')).toBeNull();
  });
  it('zeigt Notiz und UID offen in der Leseansicht', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    zeige();
    expect((await screen.findByText(/Schlüssel im Büro/)).closest('details')).toBeNull();
    const uid = angabe('UID-Nummer');
    expect(uid.closest('details')).toBeNull();
    expect(uid).toHaveTextContent('ATU12345678');
  });

  it('nennt eine fehlende Kundenart bereits in der Leseansicht', async () => {
    kunden = [{ ...KUNDE, kundenart: null }];
    zeige();
    expect(await screen.findByText('Kundenart prüfen')).toBeInTheDocument();
  });
  it('Gegenprobe: mit Kundenart zeigt die Leseansicht keine Mahnung', async () => {
    kunden = [{ ...KUNDE, kundenart: 'unternehmen' }];
    zeige();
    expect(await screen.findByText('Unternehmen')).toBeInTheDocument();
    expect(screen.queryByText('Kundenart prüfen')).toBeNull();
  });});


describe('Aktenlinie 03 · Kunde', () => {
  it('zeigt UID und Notiz lesbar und öffnet das vorhandene Formular im Fenster', async () => {
    zeige();
    await screen.findByRole('heading', { name: KUNDE.name });
    expect(screen.queryByLabelText('UID-Nummer')).toBeNull();
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Übersicht', 'Baustellen', 'Belege', 'Termine und Wartungen', 'Stammdaten']);
    expect(screen.getByText(/Schlüssel im Büro/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    expect(await screen.findByRole('dialog', { name: 'Kunde bearbeiten' })).toBeInTheDocument();
    expect(screen.getByLabelText('UID-Nummer')).toHaveValue('ATU12345678');
  });
  it('Runde 7, R7-G4: auch im Formular heißt sie „Rechnungsanschrift“, nicht „Rechnungsadresse“', async () => {
    zeige();
    await screen.findByRole('heading', { name: KUNDE.name });
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    await screen.findByRole('dialog', { name: 'Kunde bearbeiten' });
    expect(screen.getByRole('group', { name: 'Rechnungsanschrift' })).toBeInTheDocument();
    expect(screen.queryByText('Rechnungsadresse')).toBeNull();
    // Der Abschnitt nennt die Anschrift nicht ein zweites Mal für sich.
    expect(screen.getByRole('heading', { name: 'Name und Anschrift' })).toBeInTheDocument();
  });

  it('hält Belege für die Verwaltung fern und lässt ihre Kundenfreigabe bestehen', async () => {
    rolle = 'Verwaltung'; freigabe = true; nutzer = NUTZER();
    zeige();
    await screen.findByRole('heading', { name: KUNDE.name });
    expect(screen.queryByRole('tab', { name: 'Belege' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Rechnungen' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Angebote' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue(KUNDE.name);
  });
});

it('Aktenlinie 03 · behält bei benannten Baustellen die vollständige Baustellenadresse sichtbar', async () => {
  zugeordnet = [{ id: 'p-ort', companyId: 'perl', projectNumber: 'B-ORT', customerId: 'k1', customerName: KUNDE.name,
    bezeichnung: 'Wärmepumpe Werkstatt', address: 'Industriestraße 17, 8200 Gleisdorf', status: 'Aktiv' }];
  zeige();
  expect(await screen.findByRole('link', { name: /B-ORT.*Wärmepumpe Werkstatt.*Industriestraße 17, 8200 Gleisdorf/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: 'Baustellen' }));
  expect(within(document.getElementById('k-baustellen')!).getByRole('link', { name: /B-ORT.*Wärmepumpe Werkstatt.*Industriestraße 17, 8200 Gleisdorf/ })).toBeInTheDocument();
});

/*
  PLANLINIE B10 (E30): die Kundennummer steht als Stempel neben dem Namen
  im Plankopf, nicht mehr in der Zeile darunter.
*/
describe('Kundenakte — Nummernstempel', () => {
  it('die Kundennummer als Stempel im Plankopf', async () => {
    kunden = [{ ...KUNDE, kundennummer: '10042' }];
    zeige();
    const stempel = await screen.findByText('Nr. 10042', { selector: '.stempel' });
    expect(stempel.closest('.plankopf-titel')).not.toBeNull();
    expect(document.querySelector('.akten-identitaet')?.textContent ?? '').not.toContain('10042');
  });

  it('Gegenprobe: ohne Kundennummer kein leerer Stempel', async () => {
    zeige();
    await screen.findByRole('heading', { level: 1, name: /Hausverwaltung Nord/ });
    expect(document.querySelector('.plankopf-titel .stempel')).toBeNull();
  });
});

/*
  „LIEGENSCHAFTEN“ IN DER KUNDENAKTE (M02c): bei den Baustellen, nur mit der
  Unterfähigkeit `kunden.liegenschaften` (ab Werk aus) — ohne sie wird nicht
  einmal gefragt.
*/
describe('Liegenschaften des Kunden (M02c)', () => {
  it('ab Werk keine Karte und keine Abfrage', async () => {
    zeige();
    expect(await screen.findByRole('heading', { name: 'Hausverwaltung Nord' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Liegenschaften' })).toBeNull();
    expect(listBeteiligungenDesKunden).not.toHaveBeenCalled();
  });

  it('eingeschaltet: die Karte mit seinen Beteiligungen und dem Weg zur Liegenschaft', async () => {
    firma = { id: 'perl', modules: { 'kunden.liegenschaften': true } };
    zeige('k1#k-liegenschaften');
    expect(await screen.findByRole('link', { name: 'WHA Hauptstraße 12' })).toHaveAttribute('href', '/liegenschaften/l1');
    expect(listBeteiligungenDesKunden).toHaveBeenCalled();
  });
});

/*
  A12 (Durchsicht 15.11.2026): die Baustellen der Kundenakte endeten still bei
  300, in beliebiger Reihenfolge, und der Titel nannte die Grenze als Zahl.
*/
describe('Viele Baustellen eines Kunden (A12)', () => {
  it('nennt die gezählte Zahl und lädt nach, statt still abzuschneiden', async () => {
    const vorher = zugeordnet;
    zugeordnet = Array.from({ length: 150 }, (_, i) => ({ ...vorher[0], id: `px${i}`, projectNumber: `2026-${String(i).padStart(3, '0')}` }));
    baustellenZahl = 150;
    try {
      zeige();
      await userEvent.click(await screen.findByRole('tab', { name: 'Baustellen' }));
      expect(await screen.findByRole('heading', { name: 'Baustellen (150)' })).toBeInTheDocument();
      expect(screen.getByText('100 von 150 geladen.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Weitere Baustellen laden' }));
      await waitFor(() => expect(listProjectsForCustomer).toHaveBeenLastCalledWith(200));
    } finally {
      zugeordnet = vorher;
      baustellenZahl = null;
    }
  });
});

/* V3 (Durchsicht 15.11.2026): Neues für diesen Kunden beginnt in seiner Akte. */
describe('Neu für diesen Kunden (V3)', () => {
  const akte = () => render(
      <MemoryRouter initialEntries={['/customers/k1']}>
        <ToastProvider>
          <Routes>
            <Route path="/customers/:id" element={<KundenakteView />} />
            <Route path="/quotes" element={<Ziel />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
  );

  it('die Akte bietet Baustelle als Hauptaktion, Eingang, Angebot und Wartung im ⋯ an — mit dem Kunden in der Adresse', async () => {
    const nutzer = userEvent.setup();
    akte();
    // V11: der nächste Schritt ist der eine gefüllte Knopf. Gegenprobe: vorher war „Bearbeiten“ gefüllt.
    const kopf = (await screen.findByRole('button', { name: 'Neue Baustelle' })).closest('.seitenkopf')!;
    expect(screen.getByRole('button', { name: 'Neue Baustelle' })).toHaveClass('bg-brand');
    expect(within(kopf as HTMLElement).getByRole('button', { name: 'Bearbeiten' })).not.toHaveClass('bg-brand');
    await nutzer.click(await screen.findByRole('button', { name: /^Weitere Aktionen für Kunde/ }));
    const menue = screen.getAllByRole('menuitem').map((m) => m.textContent);
    expect(menue).toEqual(expect.arrayContaining(['Neuer Eingang', 'Neues Angebot', 'Neue Wartung']));
    expect(menue).not.toContain('Neue Baustelle');
    await nutzer.click(screen.getByRole('menuitem', { name: 'Neues Angebot' }));
    expect(await screen.findByText('Angebote ?neu=fuer&kunde=k1')).toBeInTheDocument();
  });

  it('ein leeres Blatt trägt seinen ersten Schritt — mit dem Kunden in der Adresse, die Hauptaktion nicht noch einmal (D2-I9)', async () => {
    const nutzer = userEvent.setup();
    akte();
    await nutzer.click(await screen.findByRole('tab', { name: 'Baustellen' }));
    expect(within(await screen.findByText(/^Noch kein Eingang\./)).getByRole('button', { name: 'Neuer Eingang' })).toBeInTheDocument();
    await nutzer.click(screen.getByRole('tab', { name: 'Belege' }));
    const satz = await screen.findByText(/^Noch kein Angebot\./);
    expect(screen.getAllByRole('button', { name: 'Neue Baustelle' })).toHaveLength(1);
    await nutzer.click(within(satz).getByRole('button', { name: 'Neues Angebot' }));
    expect(await screen.findByText('Angebote ?neu=fuer&kunde=k1')).toBeInTheDocument();
  });

  describe('am Handy (V11)', () => {
    const vorher = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    });
    afterEach(() => { window.matchMedia = vorher; });

    it('„Anrufen“ ist der eine gefüllte Knopf, Mail und Route stehen daneben, alles Übrige im ⋯', async () => {
      const nutzer = userEvent.setup();
      kunden = [{ ...KUNDE, email: 'huber@example.at' }];
      akte();
      const anruf = await screen.findByRole('link', { name: /^Anrufen/ });
      expect(anruf).toHaveAttribute('href', 'tel:+436641234567');
      expect(anruf).toHaveClass('bg-brand');
      const reihe = anruf.closest('.akten-handgriffe') as HTMLElement;
      expect(within(reihe).getAllByRole('link').map((l) => l.textContent!.split(/[: ]/)[0])).toEqual(['Anrufen', 'Mail', 'Route']);
      expect(document.querySelectorAll('.akten-kopf .bg-brand')).toHaveLength(1);
      await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Kunde/ }));
      expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(
        expect.arrayContaining(['Neue Baustelle', 'Neues Angebot', 'Bearbeiten', 'Kontaktdaten']));
    });

    it('fehlt die Angabe, fehlt der Knopf — ohne Telefon ist wieder „Neue Baustelle“ die Hauptaktion', async () => {
      kunden = [{ ...KUNDE, contactPhone: '', email: '' }];
      akte();
      expect(await screen.findByRole('button', { name: 'Neue Baustelle' })).toHaveClass('bg-brand');
      expect(screen.queryByRole('link', { name: /^Anrufen/ })).toBeNull();
      const reihe = document.querySelector('.akten-handgriffe') as HTMLElement;
      expect(within(reihe).getAllByRole('link').map((l) => l.textContent!.split(/[: ]/)[0])).toEqual(['Route']);
    });
  });
});

function Ziel() {
  const { search } = useLocation();
  return <p>Angebote {search}</p>;
}

/*
  L8 (17.11.2026): beim zweiten Besuch steht die Akte sofort da — Kopf und
  Bereiche aus dem gemerkten Stand; frisch geholt wird im Hintergrund. Die
  Rechnungen nicht (mit ihnen wird Geld bewegt, Regel aus Stand 16.3).
  GEGENPROBE (Erwartung): vor L8 ist „zweiter Besuch sofort“ rot,
  „Rechnungen laden jedes Mal“ in beiden Fassungen grün.
*/
describe('Gemerkter Stand der Akte (L8)', () => {
  beforeEach(async () => {
    const { zwischenspeicherLeeren } = await import('@/lib/zwischenspeicher');
    const { zwischenspeicherFuer } = await import('@/lib/liveSpeicher');
    zwischenspeicherLeeren();
    zwischenspeicherFuer('chef', 'perl');
  });

  it('der zweite Besuch zeigt den Kunden sofort, ohne Platzhalter', async () => {
    const erst = zeige();
    expect(await screen.findByRole('heading', { name: /Hausverwaltung Nord/ })).toBeInTheDocument();
    erst.unmount();
    let freigeben: () => void = () => undefined;
    listCustomersByIds.mockImplementationOnce(() => new Promise((f) => { freigeben = () => f(kunden); }));
    zeige();
    expect(screen.getByRole('heading', { name: /Hausverwaltung Nord/ })).toBeInTheDocument();
    await act(async () => { freigeben(); });
  });

  it('bleibt gleich: die Rechnungen laden bei jedem Besuch neu', async () => {
    const erst = zeige();
    await screen.findByRole('heading', { name: /Hausverwaltung Nord/ });
    await waitFor(() => expect(listInvoiceKoepfeForCustomer).toHaveBeenCalledTimes(1));
    erst.unmount();
    zeige();
    await waitFor(() => expect(listInvoiceKoepfeForCustomer).toHaveBeenCalledTimes(2));
  });
});

/* F9 (Durchsicht 15.11.2026): eine Dublette wird aus der Akte zusammengeführt. */
describe('Kunden zusammenführen aus der Akte (F9)', () => {
  it('wer Kunden pflegt, findet „Mit anderem Kunden zusammenführen …“ im ⋯ — es öffnet das Fenster', async () => {
    const nutzerEvent = userEvent.setup();
    zeige();
    await nutzerEvent.click(await screen.findByRole('button', { name: /^Weitere Aktionen für Kunde/ }));
    await nutzerEvent.click(screen.getByRole('menuitem', { name: 'Mit anderem Kunden zusammenführen …' }));
    expect(await screen.findByRole('dialog', { name: 'Kunden zusammenführen' })).toBeInTheDocument();
  });

  it('bleibt gleich: die Buchhaltung ohne Kundenrecht bekommt den Eintrag nicht', async () => {
    rolle = 'Buchhaltung';
    nutzer = NUTZER();
    const nutzerEvent = userEvent.setup();
    zeige();
    await screen.findByRole('heading', { level: 1 });
    const mehr = screen.queryByRole('button', { name: /^Weitere Aktionen für Kunde/ });
    if (mehr) {
      await nutzerEvent.click(mehr);
      expect(screen.queryByRole('menuitem', { name: 'Mit anderem Kunden zusammenführen …' })).toBeNull();
    }
  });
});

/* E-B9 — Gegenprobe: ohne den Abgleich zählte die Schuld des Vermieters beim Mieter. */
describe('Rechnungen mit anderem Empfänger', () => {
  it('stehen in der Akte mit „an …“, zählen aber nicht als offen', async () => {
    rechnungen = [
      { id: 'r1', invoiceNumber: 'RE-fremd', invoiceDate: '2026-05-12', dueDate: '2099-12-31', projectNumber: '2026-001', customerId: 'v', customerName: 'Vermieter Maier', totalBrutto: 1200, paymentStatus: 'Offen' },
      { id: 'r2', invoiceNumber: 'RE-eigen', invoiceDate: '2026-05-11', dueDate: '2099-12-31', projectNumber: '2026-001', customerId: 'k1', customerName: 'Hausverwaltung Nord', totalBrutto: 50, paymentStatus: 'Offen' },
    ];
    angebote = [];
    zeige();
    const offen = (await screen.findByRole('heading', { name: /^Offen \(1\)/ })).closest('section')!;
    expect(offen).toHaveTextContent('RE-eigen');
    expect(offen).not.toHaveTextContent('RE-fremd');
    await userEvent.click(screen.getByRole('tab', { name: 'Belege' }));
    expect(screen.getByRole('button', { name: /RE-fremd/ })).toHaveTextContent('an Vermieter Maier');
    expect(screen.getByRole('button', { name: /RE-eigen/ })).not.toHaveTextContent('an Hausverwaltung');
  });

  it('die Zustellung steht in den Stammdaten und lässt sich entfernen', async () => {
    kunden = [{ ...KUNDE, zustellungAn: 'hv' }, { ...KUNDE, id: 'hv', name: 'Kanzlei Recht' }];
    try {
      const nutzer = userEvent.setup();
      zeige();
      expect(await screen.findByRole('link', { name: 'Kanzlei Recht', hidden: true })).toHaveAttribute('href', '/customers/hv');
      await bearbeite();
      await nutzer.click(await screen.findByRole('button', { name: 'Rechnungen zustellen an (p. A.): An ihn selbst' }));
      await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
      await waitFor(() => expect(updateCustomer).toHaveBeenCalledWith('perl', 'k1', { name: 'Hausverwaltung Nord', zustellungAn: null }, STAND));
    } finally { kunden = [KUNDE]; }
  });
});
