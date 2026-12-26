import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Customer, Quote } from '@/types';
import { calcTotals } from '@/features/invoices/totals';
import { kundeWaehlen } from './kundenAuswahl';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * Das Angebot schließt die Kette nach vorne — und genau eine Zahl daraus
 * entscheidet später über die Budget-Ampel der Baustelle: die kalkulierte
 * Arbeitszeit.
 *
 * Der Fehler, den dieser Test verhindert, ist der naheliegende: alle Zeilen
 * mit der Einheit „h" zu summieren. Eine Anfahrtspauschale wird oft in
 * Stunden angesetzt und ist trotzdem keine Arbeitszeit. Zählte sie mit,
 * bekäme die Baustelle ein zu hohes Budget, und die Ampel bliebe grün,
 * während der Auftrag längst gerissen ist — ein Fehler, der Geld kostet und
 * erst bei der Nachkalkulation auffällt.
 */

const kunden: (Customer & { id: string })[] = [
  { id: 'k1', companyId: 'perl', name: 'Gemeinde Neudorf', address: 'Rathausplatz 1' },
];

/**
 * Mit Parametern TYPISIERT, nicht benannt: sonst leitet TypeScript ein leeres
 * Tupel ab und der Zugriff auf `mock.calls[0][1]` scheitert im Build. Die
 * Signatur steht deshalb als Typ da, ohne unbenutzte Bezeichner.
 */
const createQuote = vi.fn<(a0: string, a1: unknown, a2?: string) => Promise<string>>(async () => 'q1');
const reserveQuoteNumber = vi.fn(async () => 'AN-2026-0001');
const annahmeRpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: string | null; error: { message: string } | null }>>(async () => ({ data: 'B-2026-0012', error: null }));
vi.mock('@/lib/db/pg/kern', () => ({ derClient: () => ({ rpc: annahmeRpc }) }));
const createProject = vi.fn<(a0: string, a1: unknown) => Promise<string>>(async () => 'p1');
const updateQuote = vi.fn<(a0: string, a1: unknown) => Promise<void>>(async () => undefined);
const angebote: (Quote & { id: string })[] = [];

/** A6: ältere offene Angebote — die jüngsten hundert kennen sie nicht, „Offen“ über die Datenbank schon. */
const aeltereOffene: (Quote & { id: string })[] = [];
/** Ältere Angebote, die nur die Suche auf dem Server kennt (17 I) — nicht in der geladenen Liste. */
const nurAufDemServer: (Quote & { id: string })[] = [];
/** Wie der Server: dieselben Felder, über alle Angebote. */
const sucheAngebote = vi.fn(async (_c: string, begriff: string) =>
  [...angebote, ...nurAufDemServer].filter((q) =>
    [q.quoteNumber, q.customerName, q.address, q.projectNumber].some((x) => x?.toLowerCase().includes(begriff.toLowerCase()))));

/** Ein einzelnes Angebot — wie der Server, über alle, nicht nur die geladenen. */
const getQuote = vi.fn(async (_c: string, id: string) =>
  [...angebote, ...nurAufDemServer].find((q) => q.id === id) ?? null);

vi.mock('@/lib/db/quotes', async () => ({
  ...await vi.importActual<typeof import('@/lib/db/quotes')>('@/lib/db/quotes'),
  ANGEBOT_TREFFER: 100,
  sucheAngebote: (c: string, b: string) => sucheAngebote(c, b),
  listRecentQuotes: vi.fn(async () => angebote),
  // A6: „Offen“ fragt wie der Server nach dem Zustand, älteste Bindefrist zuerst — und zählt dasselbe.
  listOffeneQuotes: vi.fn(async (_c: string, max: number) => [...angebote, ...aeltereOffene]
    .filter((q) => q.status === 'Entwurf' || q.status === 'Versendet')
    .sort((x, y) => x.validUntil.localeCompare(y.validUntil))
    .slice(0, max)),
  zaehleOffeneQuotes: vi.fn(async () => [...angebote, ...aeltereOffene]
    .filter((q) => q.status === 'Entwurf' || q.status === 'Versendet').length),
  zaehleQuotes: vi.fn(async () => angebote.length + aeltereOffene.length),
  listFassungsNachbarn: vi.fn(async (_c: string, ids: string[], vorgaenger: string[]) =>
    angebote.filter((q) => vorgaenger.includes(q.id) || (q.vorgaengerId && ids.includes(q.vorgaengerId)))),
  createQuote: (c: string, q: unknown, k?: string) => createQuote(c, q, k),
  updateQuote: (id: string, d: unknown) => updateQuote(id, d),
  deleteQuote: vi.fn(async () => undefined),
  reserveQuoteNumber: () => reserveQuoteNumber(),
  getQuote: (c: string, id: string) => getQuote(c, id),
}));
vi.mock('@/lib/db/customers', async () => (await import('./kundenAuswahl')).kundenAttrappe(() => kunden));
/* Der Auftragseingang eines Angebots — für die Rückfrage vor dem Verwerfen (Befund 09.11.2026). */
let ausEingang: { id: string; nummer: string } | null = null;
const getEingangZu = vi.fn<(c: string, z: { quoteId: string }) => Promise<typeof ausEingang>>(async () => ausEingang);
vi.mock('@/lib/db/auftragseingaenge', () => ({
  getEingangZu: (c: string, z: { quoteId: string }) => getEingangZu(c, z),
}));
/* Liegenschaften (M02c) — nur gefragt, wenn die Unterfähigkeit an ist. */
const LIEGENSCHAFT = { id: 'l1', companyId: 'perl', bezeichnung: 'WHA Neudorf 3', anschrift: 'Dorfplatz 3, 2000 Neudorf', aktiv: true };
vi.mock('@/lib/db/liegenschaften', () => ({
  listLiegenschaften: vi.fn(async () => ({ zeilen: [LIEGENSCHAFT], weiter: null })),
  getLiegenschaft: vi.fn(async () => LIEGENSCHAFT),
  listTops: vi.fn(async () => [{ id: 't2', companyId: 'perl', liegenschaftId: 'l1', bezeichnung: 'Top 2', aktiv: true }]),
  listBeteiligte: vi.fn(async () => [
    { id: 'b1', liegenschaftId: 'l1', rolle: 'rechnungsempfaenger', customerId: 'k1' },
    { id: 'b2', liegenschaftId: 'l1', topId: 't2', rolle: 'nutzer', name: 'Max Mieter', telefon: '0664 1' },
  ]),
}));
/** Der Katalog für „Aus dem Katalog …“ (M18) — gesucht wird auf dem Server. */
const sucheKatalog = vi.fn<(c: string, b: string) => Promise<unknown[]>>(async () => [
  { id: 'm1', companyId: 'perl', name: 'Gastherme 24 kW', articleNumber: 'GT-24', unit: 'Stk', verkaufspreis: 2500, stock: 0 },
  { id: 'm2', companyId: 'perl', name: 'Gastherme alt', unit: 'Stk', verkaufspreis: 1, stock: 0, ausgelaufen: true },
]);
vi.mock('@/lib/db/materials', () => ({ sucheKatalog: (c: string, b: string) => sucheKatalog(c, b) }));
let aktiveBaustellen: { projectNumber: string }[] = [];
const reserveProjectNumber = vi.fn<(a0: string, a1: unknown) => Promise<string | null>>(
  async () => 'B-2026-0012',
);
/** Baustellen, die es zu einer Nummer schon gibt — für das zweite Annehmen. */
let bestehende: { projectNumber: string }[] = [];
vi.mock('@/lib/db/projects', () => ({
  createProject: (c: string, p: unknown) => createProject(c, p),
  listActiveProjects: vi.fn(async () => aktiveBaustellen),
  listProjectsByNumbers: vi.fn(async (_c: string, nummern: string[]) =>
    bestehende.filter((b) => nummern.includes(b.projectNumber))),
  reserveProjectNumber: (c: string, o: unknown) => reserveProjectNumber(c, o),
  // A3: die Baustellen des Nachtrags — über die Suche, ohne Begriff die laufenden des Kunden.
  listProjectsByIds: vi.fn(async (_c: string, ids: string[]) => laufendeDesKunden.filter((p) => ids.includes(p.id))),
  listLaufendeDesKunden: vi.fn(async () => laufendeDesKunden),
  searchProjects: vi.fn(async () => laufendeDesKunden),
}));
/** Laufende Baustellen des Kunden (A3) — für den Nachtrag. */
const laufendeDesKunden = [{
  id: 'p9', companyId: 'perl', projectNumber: 'PR-2026-0009', customerId: 'k1', customerName: 'Gemeinde Neudorf',
  address: 'Schulgasse 2', status: 'Aktiv' as const, liegenschaftId: null, topId: null,
}];

const authWert = {
  user: {
    uid: 'chef',
    email: 'chefin@perl.at',
    name: 'Julian Deutsch',
    role: 'Geschäftsführung' as string,
    angeboteSchreiben: false,
    companyId: 'perl',
    docId: 'chef',
  },
  company: { id: 'perl', name: 'Perl Installationen' } as { id: string; name: string; angebotBedingungen?: string },
  loading: false,
  error: null,
  signIn: vi.fn(),
  signOut: vi.fn(),
  resetPassword: vi.fn(),
  reloadCompany: vi.fn(),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

const { default: QuotesView } = await import('@/features/quotes/QuotesView');
const { listProjectsByIds } = await import('@/lib/db/projects');

function zeichne() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <QuotesView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/**
 * Das Kalkulationsformular aufklappen.
 *
 * SEIT DEM 18.09. STEHT ES NICHT MEHR OFFEN. Gemessen am Telefon begann die
 * Angebotsliste bei 1332 px — gut zwei Bildschirme unter der Kante, und
 * darüber das längste Formular der App.
 */
async function formOeffnen() {
  await userEvent.click((await screen.findAllByRole('button', { name: 'Neues Angebot' }))[0]);
}

/** Die Kopfzeile von „Weitere Angaben“ als Ganzes: Titel und, was zugeklappt daneben steht. */
const kopfzeile = (muster: RegExp) => (_: string, el: Element | null) =>
  !!el?.matches('.weiteres-kopf') && muster.test(el.textContent ?? '');

beforeEach(() => {
  // Ein angefangenes Angebot überlebt die Seite (D2-B3) — hier beginnt jede Prüfung ohne.
  zwischenspeicherFuer(null, null);
  zwischenspeicherFuer('chef', 'perl');
  annahmeRpc.mockReset().mockResolvedValue({ data: 'B-2026-0012', error: null });
  createQuote.mockClear();
  reserveQuoteNumber.mockClear();
  createProject.mockClear();
  updateQuote.mockClear();
  reserveProjectNumber.mockClear();
  createProject.mockReset().mockResolvedValue('p1');
  aktiveBaustellen = [];
  bestehende = [];
  angebote.length = 0;
  nurAufDemServer.length = 0;
  sucheAngebote.mockClear();
  getQuote.mockClear();
  // Bearbeiten scrollt zum Formular hinauf; jsdom kennt das nicht.
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

/** Ein versendetes Angebot AN-2026-0007 über 20 kalkulierte Stunden. */
/**
 * Annehmen, wie es jemand tut: Knopf, dann die Rückfrage bestätigen
 * (Launch-Check, M8 — vorher legte ein Klick die Baustelle ohne Rückfrage an).
 */
async function annehmenBestaetigt(nutzer: ReturnType<typeof userEvent.setup>) {
  await nutzer.click(screen.getByRole('button', { name: 'Annehmen → Baustelle' }));
  await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annehmen' }));
}

function versendetesAngebot() {
  angebote.push({
    id: 'q1',
    companyId: 'perl',
    quoteNumber: 'AN-2026-0007',
    customerId: 'k1',
    customerName: 'Gemeinde Neudorf',
    address: 'Rathausplatz 1',
    quoteDate: '2026-09-01',
    validUntil: '2026-10-01',
    status: 'Versendet',
    // Mit Position: ein leeres Angebot wird nicht angenommen (A14).
    positions: [{ label: 'Sanierung', qty: 1, unit: 'Pauschale', unitPrice: 1300, netto: 1300 }],
    subtotalNetto: 1300,
    totalNetto: 1300,
    totalVat: 260,
    totalBrutto: 1560,
    vatRate: 0.2,
    kalkulierteStunden: 20,
  });
}

describe('Angebot kalkulieren', () => {
  it('zeigt die Liste zuerst, nicht die leere Kalkulation', async () => {
    // Gemessen: 1332 px bis zur ersten Zeile. Das Kalkulationsformular ist
    // das längste der vier Ansichten und der seltenste Vorgang.
    zeichne();
    (await screen.findAllByRole('button', { name: 'Neues Angebot' }))[0];
    expect(screen.queryByLabelText('Kunde')).not.toBeInTheDocument();
  });

  it('klappt die Kalkulation auf und wieder zu', async () => {
    zeichne();
    await formOeffnen();
    expect(screen.getByLabelText('Kunde')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByLabelText('Kunde')).not.toBeInTheDocument();
  });

  it('zählt nur echte Arbeitszeit ins Stundenbudget', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();

    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');

    // Zeile 1: 20 Stunden Montage — echte Arbeitszeit.
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Montage Heizung');
    await nutzer.type(screen.getByLabelText('Menge'), '20');
    await nutzer.type(screen.getByLabelText('Einheit'), 'h');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '65');

    // Zeile 2: Anfahrtspauschale, ebenfalls in „h" — aber KEINE Arbeitszeit.
    await nutzer.click(screen.getByRole('button', { name: 'Position hinzufügen' }));
    const bezeichnungen = screen.getAllByLabelText('Bezeichnung');
    const mengen = screen.getAllByLabelText('Menge');
    const preise = screen.getAllByLabelText('Einzelpreis netto');
    await nutzer.type(bezeichnungen[1], 'Anfahrtspauschale');
    await nutzer.type(mengen[1], '2');
    await nutzer.type(screen.getAllByLabelText('Einheit')[1], 'h');
    await nutzer.type(preise[1], '45');
    await nutzer.click(screen.getAllByRole('switch')[1]);

    // 20 h, nicht 22 — die Pauschale zählt nicht mit.
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('20 h');

    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));

    const uebergeben = createQuote.mock.calls[0]?.[1] as unknown as Quote;
    expect(uebergeben.kalkulierteStunden).toBe(20);
    // Der Preis enthält beide Zeilen: 20×65 + 2×45 = 1390 netto.
    expect(uebergeben.totalNetto).toBe(1390);
    expect(uebergeben.positions).toHaveLength(2);
  });

  /*
    PRÜFLAUF 25.09.2026, P2-22. Gezählt wurden auch Zeilen, die beim Speichern
    wegfallen (ohne Bezeichnung), und Helferstunden — die Budget-Ampel misst
    aber nur die Facharbeiterzeit.
  */
  it('zählt eine Zeile ohne Bezeichnung nicht ins Budget', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Montage');
    await nutzer.type(screen.getByLabelText('Menge'), '8');
    await nutzer.type(screen.getByLabelText('Einheit'), 'h');
    await nutzer.click(screen.getByRole('button', { name: 'Position hinzufügen' }));
    await nutzer.type(screen.getAllByLabelText('Menge')[1], '5');
    await nutzer.type(screen.getAllByLabelText('Einheit')[1], 'h');

    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('8 h');
  });

  it('zählt Helferstunden nicht von selbst ins Budget — von Hand angehakt schon', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Facharbeiterstunden');
    await nutzer.type(screen.getByLabelText('Menge'), '10');
    await nutzer.type(screen.getByLabelText('Einheit'), 'h');
    await nutzer.click(screen.getByRole('button', { name: 'Position hinzufügen' }));
    await nutzer.type(screen.getAllByLabelText('Bezeichnung')[1], 'Helferstunden');
    await nutzer.type(screen.getAllByLabelText('Menge')[1], '6');
    await nutzer.type(screen.getAllByLabelText('Einheit')[1], 'h');

    expect(screen.getAllByRole('switch')[1]).not.toBeChecked();
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('10 h');

    // Wer es anders will, entscheidet selbst.
    await nutzer.click(screen.getAllByRole('switch')[1]);
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('16 h');
  });

  it('rechnet Netto, USt und Brutto mit derselben Funktion wie die Rechnung', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Pauschale');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '1000');

    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    const q = createQuote.mock.calls[0]?.[1] as unknown as Quote;
    expect(q.totalNetto).toBe(1000);
    expect(q.totalVat).toBe(200); // 20 % Standard
    expect(q.totalBrutto).toBe(1200);
  });

  it('ersetzt die vorgeschlagene Kundenanschrift beim Tippen, statt anzuhängen (G3)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    const ort = screen.getByLabelText('Ort der Leistung');
    expect(ort).toHaveValue('Rathausplatz 1');
    await nutzer.type(ort, 'Schulgasse 4');
    expect(ort).toHaveValue('Schulgasse 4');
  });

  it('Gegenprobe: wer die Anschrift ergänzt statt ersetzt, kann das — nach dem ersten Tippen hängt es an', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    const ort = screen.getByLabelText('Ort der Leistung');
    await nutzer.type(ort, 'Schulgasse 4');
    await nutzer.type(ort, ', Turnsaal');
    expect(ort).toHaveValue('Schulgasse 4, Turnsaal');
  });

  it('liest „7.500,50“ als 7.500,50 € — nicht als 0 (Testbericht 30.09.2026, M15)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Heizung');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '7.500,50');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    const q = createQuote.mock.calls[0]?.[1] as unknown as Quote;
    expect(q.totalNetto).toBe(7500.5);
  });

  it('Gegenprobe: „7.500“ ist uneindeutig — gemeldet, und nichts wird angelegt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Heizung');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '7.500');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    expect((await screen.findAllByText(/nicht eindeutig/)).length).toBeGreaterThan(0);
    expect(createQuote).not.toHaveBeenCalled();
  });

  it('nimmt das gespeicherte Angebot in einer Transaktion an', async () => {
    angebote.push({
      id: 'q1',
      companyId: 'perl',
      quoteNumber: 'AN-2026-0007',
      customerId: 'k1',
      customerName: 'Gemeinde Neudorf',
      address: 'Rathausplatz 1',
      quoteDate: '2026-09-01',
      validUntil: '2026-10-01',
      status: 'Versendet',
      // Mit Position: ein leeres Angebot wird nicht angenommen (A14).
      positions: [{ label: 'Sanierung', qty: 1, unit: 'Pauschale', unitPrice: 1300, netto: 1300 }],
      subtotalNetto: 1300,
      totalNetto: 1300,
      totalVat: 260,
      totalBrutto: 1560,
      vatRate: 0.2,
      kalkulierteStunden: 20,
    });
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);

    await annehmenBestaetigt(nutzer);

    // Seit A3 mit Ziel: ohne Baustelle des Angebots ausdrücklich eine neue (`p_baustelle: null`).
    expect(annahmeRpc).toHaveBeenCalledWith('angebot_annehmen_mit_ziel', {
      p_angebot: 'q1', p_praefix: 'B', p_abrechnung: 'Pauschal', p_baustelle: null,
    });
    expect(createProject).not.toHaveBeenCalled();
    expect(updateQuote).not.toHaveBeenCalled();
  });

  /*
    GEFUNDEN BEIM PROBELAUF. Jede neue Position beginnt mit „h" und dem Haken
    „Arbeitszeit". Wer auf „Stk" umstellte, behielt ihn — 16 Stunden Montage
    und eine Armatur ergaben 17 h Budget.
  */
  it('zählt eine Position in Stück nicht als Arbeitszeit', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Montage');
    await nutzer.type(screen.getByLabelText('Menge'), '16');
    await nutzer.type(screen.getByLabelText('Einheit'), 'h');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '68');

    await nutzer.click(screen.getByRole('button', { name: 'Position hinzufügen' }));
    await nutzer.type(screen.getAllByLabelText('Bezeichnung')[1], 'Rohrschelle');
    await nutzer.type(screen.getAllByLabelText('Menge')[1], '20');
    await nutzer.clear(screen.getAllByLabelText('Einheit')[1]);
    await nutzer.type(screen.getAllByLabelText('Einheit')[1], 'Stk');
    await nutzer.type(screen.getAllByLabelText('Einzelpreis netto')[1], '3');

    // Ohne Stunden-Einheit gibt es den Haken gar nicht (Runde 6, G24) — nur Montage hat einen.
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('16 h');
  });

  it('eine neue Position zählt erst als Arbeitszeit, wenn „h“ eingetragen ist (Launch-Check, M7)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Heizkörper');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    expect(screen.getByLabelText('Einheit')).toHaveValue('');
    expect(screen.queryByRole('switch')).toBeNull();
    await nutzer.type(screen.getByLabelText('Einheit'), 'h');
    expect(screen.getByRole('switch')).toBeChecked();
  });

  /*
    RUNDE 6, G24: „1 Pauschale à 6.000 €“ mit dem Haken ergab „Kalkulierte
    Arbeitszeit: 1 h“ — der Haken nahm die Menge als Stunden, egal welche
    Einheit dastand. Bis dahin galt: ein von Hand gesetzter Haken bleibt auch
    bei „Pauschale“. Jetzt gibt es ihn nur bei einer Stunden-Einheit.
  */
  it('bietet den Haken bei einer Pauschale nicht an — und ein gesetzter fällt beim Wechsel weg (G24)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Heizungstausch');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einheit'), 'Pauschale');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('0 h');

    // Erst in Stunden mit Haken — dann auf Pauschale umgestellt.
    await nutzer.clear(screen.getByLabelText('Einheit'));
    await nutzer.type(screen.getByLabelText('Einheit'), 'h');
    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('1 h');
    await nutzer.clear(screen.getByLabelText('Einheit'));
    await nutzer.type(screen.getByLabelText('Einheit'), 'Pauschale');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('0 h');
  });

  it('lässt einen von Hand entfernten Haken bei Stunden stehen, solange die Einheit Stunden bleibt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Anfahrt');
    await nutzer.type(screen.getByLabelText('Menge'), '2');
    await nutzer.type(screen.getByLabelText('Einheit'), 'h');
    await nutzer.click(screen.getByRole('switch'));
    await nutzer.clear(screen.getByLabelText('Einheit'));
    await nutzer.type(screen.getByLabelText('Einheit'), 'Std');
    expect(screen.getByRole('switch')).not.toBeChecked();
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('0 h');
  });

  /*
    LAUNCH-CHECK 25.09.2026, K6: drei Logiken für eine Nummer. Aus
    AN-2026-0007 wurde B-2026-0007 abgeleitet, während der Zähler der
    Baustellen davon nichts wusste. Jetzt vergibt ihn der Zähler — derselbe
    Weg wie bei jeder anderen Baustelle.
  */
  it('nimmt die Nummer aus dem Zähler der Baustellen', async () => {
    aktiveBaustellen = [{ projectNumber: 'B-2026-0007' }, { projectNumber: 'B-2026-0011' }];
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await annehmenBestaetigt(nutzer);

    await screen.findByText('Baustelle B-2026-0012 angelegt');
    expect(annahmeRpc).toHaveBeenCalledWith('angebot_annehmen_mit_ziel', { p_angebot: 'q1', p_praefix: 'B', p_abrechnung: 'Pauschal', p_baustelle: null });
    expect(createProject).not.toHaveBeenCalled();
  });

  it('fragt vorher — wer abbricht, legt nichts an (Launch-Check, M8)', async () => {
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await nutzer.click(screen.getByRole('button', { name: 'Annehmen → Baustelle' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/AN-2026-0007 wird angenommen/);
    await nutzer.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(reserveProjectNumber).not.toHaveBeenCalled();
    expect(createProject).not.toHaveBeenCalled();
    expect(updateQuote).not.toHaveBeenCalled();
  });

  it('meldet einen Fehler beim Anlegen, und das Angebot bleibt offen', async () => {
    annahmeRpc.mockResolvedValueOnce({ data: null, error: { message: 'Die Baustelle konnte nicht angelegt werden.' } });
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await annehmenBestaetigt(nutzer);

    await screen.findByText(/Die Baustelle konnte nicht angelegt werden/);
    expect(updateQuote).not.toHaveBeenCalled();
  });

  /*
    PRÜFLAUF 25.09.2026, P2-19. Brach es nach dem Anlegen der Baustelle ab,
    stand das Angebot weiter als „Versendet" da, und das nächste Annehmen
    legte eine ZWEITE Baustelle an.
  */
  it('legt beim zweiten Annehmen keine zweite Baustelle an', async () => {
    versendetesAngebot();
    angebote[0].projectNumber = 'B-2026-0012';
    bestehende = [{ projectNumber: 'B-2026-0012' }];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await annehmenBestaetigt(nutzer);

    await screen.findByText(/Baustelle B-2026-0012 angelegt/);
    expect(createProject).not.toHaveBeenCalled();
    expect(reserveProjectNumber).not.toHaveBeenCalled();
    expect(annahmeRpc).toHaveBeenCalledTimes(1);
    expect(updateQuote).not.toHaveBeenCalled();
  });

  it('ohne Zähler keine geratene Nummer', async () => {
    annahmeRpc.mockResolvedValueOnce({ data: null, error: { message: 'Die Baustellennummer konnte nicht vergeben werden.' } });
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await annehmenBestaetigt(nutzer);

    await screen.findByText(/Baustellennummer konnte nicht vergeben werden/);
    expect(createProject).not.toHaveBeenCalled();
  });
});

/*
  G-11 (Durchsicht 23.11.2026): das Angebot nimmt den Nachlass des Kunden.
  Gegenprobe: ohne die Vorbelegung trägt das Angebot keinen Rabatt.
*/
describe('Nachlass laut Kunde (G-11)', () => {
  let vorher: typeof kunden;
  beforeEach(() => {
    vorher = [...kunden];
    kunden.splice(0, kunden.length,
      { ...vorher[0], id: 'k1', name: 'Gemeinde Neudorf', nachlassProzent: 5, nachlassBezeichnung: 'Rahmenvertrag' } as (typeof kunden)[number],
      { ...vorher[0], id: 'k2', name: 'Familie Berger' } as (typeof kunden)[number]);
  });
  afterEach(() => { kunden.splice(0, kunden.length, ...vorher); });
  async function mitPosition(nutzer: ReturnType<typeof userEvent.setup>) {
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Therme');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '1000');
  }

  it('wird abgezogen, steht im Formular und lässt sich weglassen', async () => {
    const nutzer = userEvent.setup();
    await mitPosition(nutzer);
    expect(await screen.findByText(/Rahmenvertrag 5 % laut Kunde: − €\s50,00/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Rabatt weglassen' }));
    expect(screen.queryByText(/laut Kunde:/)).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: /Nachlass laut Kunde abziehen/ }));
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await vi.waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect(createQuote.mock.calls[0][1]).toMatchObject({
      discount: { mode: 'percent', value: 5, label: 'Rahmenvertrag' }, discountAmount: 50, totalNetto: 950,
    });
  });

  it('wechselt mit dem Kunden', async () => {
    const nutzer = userEvent.setup();
    await mitPosition(nutzer);
    await screen.findByText(/laut Kunde:/);
    await nutzer.click(screen.getByRole('button', { name: 'Anderen Kunden wählen' }));
    await kundeWaehlen(nutzer, 'Familie Berger');
    await vi.waitFor(() => expect(screen.queryByText(/laut Kunde/)).toBeNull());
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await vi.waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect(createQuote.mock.calls[0][1]).toMatchObject({ discount: null, totalNetto: 1000 });
  });

  it('bleibt gleich: ein geöffneter Entwurf ohne Rabatt bekommt keinen untergeschoben', async () => {
    angebote.push({
      id: 'q2', companyId: 'perl', quoteNumber: 'AN-2026-0008', customerId: 'k1', customerName: 'Gemeinde Neudorf',
      address: 'Rathausplatz 1', quoteDate: '2026-09-01', validUntil: '2026-10-01', status: 'Entwurf',
      positions: [{ label: 'Therme', qty: 1, unit: 'Stk', unitPrice: 1000, netto: 1000 }],
      subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, kalkulierteStunden: 0, notes: '',
    } as (typeof angebote)[number]);
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    expect(await screen.findByRole('button', { name: /Nachlass laut Kunde abziehen/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(() => expect(updateQuote).toHaveBeenCalled());
    expect((updateQuote.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({ discount: null, totalNetto: 1000 });
  });
});

describe('Die Liste führt zum Angebot', () => {
  it('verlinkt jedes Angebot auf seine eigene Seite', async () => {
    versendetesAngebot();
    zeichne();
    const link = await screen.findByRole('link', { name: /AN-2026-0007/ });
    expect(link).toHaveAttribute('href', '/quotes/q1');
    /*
      DIE GANZE ZEILE IST DAS ZIEL (Linie „Lot“, Regel 3) — und damit auch die
      Tastfläche: vorher war es nur die Nummer, gemessen 24 px hoch (Prüflauf
      25.09.2026). Die Fläche des Links spannt sich über die Zeile.
    */
    expect(link).toHaveClass('zeile-ziel');
    expect(link.closest('li')).toHaveClass('zeile-ganz');
  });

  it('meldet, wenn ein Status nicht gespeichert werden kann', async () => {
    // Vorher: kein Fang, keine Meldung — der Klick tat für den Betrachter nichts.
    versendetesAngebot();
    updateQuote.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    // Seit Paket 2 (03.10.2026) im „⋯“-Menü, mit sprechendem Namen.
    await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
    await nutzer.click(screen.getByRole('menuitem', { name: 'Als abgelehnt markieren' }));
    // Seit A5 nach der Rückfrage; scheitert es, bleibt sie offen und sagt den Grund.
    const dialog = await screen.findByRole('dialog', { name: 'Als abgelehnt markieren?' });
    await nutzer.click(within(dialog).getByRole('button', { name: 'Als abgelehnt markieren' }));
    expect(await within(dialog).findByText(/Keine Verbindung zum Server/)).toBeInTheDocument();
  });

  // Analyse 03.10.2026, Paket 2 — höchstens zwei Knöpfe, der Rest im Menü.
  it('zeigt beim versendeten Angebot „Neue Fassung“ und „Annehmen“, den Rest im Menü', async () => {
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    expect(screen.getByRole('button', { name: 'Neue Fassung' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Annehmen → Baustelle' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Abgelehnt' })).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
    // Versendet: kein „Als versendet markieren“ und kein Löschen.
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Als abgelehnt markieren']);
  });

  /*
    BEWUSST ANGEPASST (M01d): hier stand „im Menü auch Löschen — mit
    Rückfrage“. Aus dem harten Löschen ist das Verwerfen in den Papierkorb
    geworden; die Rückfrage bleibt, und sie sagt jetzt, wie man zurückkommt.
  */
  it('beim Entwurf: „Bearbeiten“ und „Annehmen“, im Menü auch Verwerfen — mit Rückfrage, in den Papierkorb', async () => {
    versendetesAngebot();
    angebote[angebote.length - 1].status = 'Entwurf';
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    expect(screen.getByRole('button', { name: /^Angebot \S+ bearbeiten$/ })).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Als versendet markieren', 'Als abgelehnt markieren', 'Verwerfen',
    ]);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Verwerfen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Entwurf verwerfen?' });
    expect(dialog).toHaveTextContent(/kommt in den Papierkorb und verschwindet aus allen Angebotslisten/);
    expect(dialog).toHaveTextContent(/lässt es sich wiederherstellen/);
    expect(updateQuote).not.toHaveBeenCalled();
    await nutzer.click(within(dialog).getByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(updateQuote).toHaveBeenCalledWith(angebote[angebote.length - 1].id, { status: 'Verworfen' }));
    // Ohne Eingang kein Satz dazu.
    expect(dialog).not.toHaveTextContent(/Eingang/);
  });

  /*
    RÜCKGÄNGIG IN DER MELDUNG (F15, 15.11.2026): nach dem Verwerfen steht
    „Rückgängig“ in der Meldung — derselbe Weg wie „Wiederherstellen“ im
    Papierkorb (Status wieder „Entwurf“). Gegenprobe: ohne die Änderung
    hat die Meldung keinen Knopf.
  */
  it('nach dem Verwerfen holt „Rückgängig“ den Entwurf zurück', async () => {
    versendetesAngebot();
    angebote[angebote.length - 1].status = 'Entwurf';
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
    await nutzer.click(screen.getByRole('menuitem', { name: 'Verwerfen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Entwurf verwerfen?' });
    await nutzer.click(within(dialog).getByRole('button', { name: 'Verwerfen' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(updateQuote).toHaveBeenLastCalledWith(angebote[angebote.length - 1].id, { status: 'Entwurf' }));
    expect(await screen.findByText('Wiederhergestellt — wieder ein Entwurf')).toBeInTheDocument();
  });

  /*
    Befund 09.11.2026: ein verworfener Entwurf ließ seinen Eingang
    „übernommen“ zurück. Die Rückfrage nennt ihn jetzt — er lässt sich dort
    wieder öffnen. Gegenprobe: ohne die Änderung fehlt der Satz.
  */
  it('stammt der Entwurf aus einem Eingang, nennt die Rückfrage ihn', async () => {
    versendetesAngebot();
    angebote[angebote.length - 1].status = 'Entwurf';
    ausEingang = { id: 'e1', nummer: 'EG-2026-0005' };
    try {
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/AN-2026-0007/);
      await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
      await nutzer.click(screen.getByRole('menuitem', { name: 'Verwerfen' }));
      const dialog = await screen.findByRole('dialog', { name: 'Entwurf verwerfen?' });
      await waitFor(() => expect(dialog).toHaveTextContent(/aus dem Eingang EG-2026-0005: Er bleibt übernommen und lässt sich dort wieder öffnen/));
      expect(getEingangZu).toHaveBeenCalledWith('perl', { quoteId: angebote[angebote.length - 1].id });
    } finally {
      ausEingang = null;
    }
  });
});

describe('Einen Entwurf bearbeiten', () => {
  /** Ein Entwurf mit Montage (Arbeitszeit) und Anfahrt in „h" (keine). */
  function entwurf(mitHaken: boolean) {
    angebote.push({
      id: 'q2',
      companyId: 'perl',
      quoteNumber: 'AN-2026-0008',
      customerId: 'k1',
      customerName: 'Gemeinde Neudorf',
      address: 'Rathausplatz 1',
      quoteDate: '2026-09-01',
      validUntil: '2026-10-01',
      status: 'Entwurf',
      positions: [
        { label: 'Montage', qty: 16, unit: 'h', unitPrice: 70, netto: 1120, ...(mitHaken ? { istArbeitszeit: true } : {}) },
        { label: 'Anfahrt', qty: 1, unit: 'h', unitPrice: 45, netto: 45, ...(mitHaken ? { istArbeitszeit: false } : {}) },
      ],
      subtotalNetto: 1165,
      totalNetto: 1165,
      totalVat: 233,
      totalBrutto: 1398,
      vatRate: 20,
      kalkulierteStunden: 16,
      notes: 'Steigleitung',
    });
  }

  it('holt den Entwurf ins Formular und speichert Änderungen am selben Angebot', async () => {
    entwurf(true);
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));

    expect(screen.getByText('Angebot AN-2026-0008 bearbeiten')).toBeInTheDocument();
    expect(screen.getByLabelText('Anmerkungen')).toHaveValue('Steigleitung');
    // Der gespeicherte Haken kommt mit — die Anfahrt bleibt KEINE Arbeitszeit.
    expect(screen.getByText('16 h')).toBeInTheDocument();

    const menge = screen.getByLabelText('Menge', { selector: '#anqqty0' });
    await userEvent.clear(menge);
    await userEvent.type(menge, '20');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await vi.waitFor(() => expect(updateQuote).toHaveBeenCalled());
    expect(createQuote).not.toHaveBeenCalled();
    const [id, daten] = updateQuote.mock.calls[0] as [string, Record<string, unknown>];
    expect(id).toBe('q2');
    expect(daten).toMatchObject({ kalkulierteStunden: 20, vatRate: 20 });
    expect((daten.positions as { istArbeitszeit?: boolean }[]).map((p) => p.istArbeitszeit))
      .toEqual([true, false]);
  });

  /*
    DEZEMBER 2026, G3: zwei bearbeiten denselben Entwurf. Die Datenbank lehnt
    das Speichern auf überholtem Stand ab (`angebotStand.test.ts`); hier geht
    es darum, dass die Maske fragt und nichts verliert.
  */
  describe('G3: der Entwurf wurde inzwischen anderswo geändert', () => {
    async function konflikt() {
      entwurf(true);
      const q = angebote.find((a) => a.id === 'q2') as { updatedAt?: number };
      q.updatedAt = 111;
      zeichne();
      await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
      await userEvent.type(screen.getByLabelText('Anmerkungen'), ' neu');
      updateQuote.mockRejectedValueOnce(Object.assign(new Error('Angebot AN-2026-0008 wurde inzwischen anderswo geändert.'), { code: 'SL409' }));
      getQuote.mockResolvedValueOnce({ ...q, notes: 'Fremde Anmerkung', updatedAt: 222 } as never);
      await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(await screen.findByText(/wurde anderswo geändert, während es hier offen war/)).toBeInTheDocument();
      expect(updateQuote.mock.calls[0][1]).toMatchObject({ stand: 111 });
      expect(screen.getByLabelText('Anmerkungen')).toHaveValue('Steigleitung neu');
      expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    }

    it('„Übernehmen“ holt den gespeicherten Stand ins Formular', async () => {
      await konflikt();
      await userEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
      await vi.waitFor(() => expect(screen.getByLabelText('Anmerkungen')).toHaveValue('Fremde Anmerkung'));
      expect(screen.queryByText(/wurde anderswo geändert/)).toBeNull();
      expect(updateQuote).toHaveBeenCalledTimes(1);
    });

    it('„Meine Eingabe behalten“ lässt das Formular stehen und speichert erst auf den nächsten Klick — auf dem neuen Stand', async () => {
      await konflikt();
      await userEvent.click(screen.getByRole('button', { name: 'Meine Eingabe behalten' }));
      await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled());
      expect(updateQuote).toHaveBeenCalledTimes(1);
      await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      await vi.waitFor(() => expect(updateQuote).toHaveBeenCalledTimes(2));
      expect(updateQuote.mock.calls[1][1]).toMatchObject({ notes: 'Steigleitung neu', stand: 222 });
    });
  });

  it('zählt einen angehakten Entwurf von früher bei einer Pauschale nicht und speichert ihn ohne Haken (G24)', async () => {
    angebote.push({
      id: 'q3', companyId: 'perl', quoteNumber: 'AN-2026-0009', customerId: 'k1', customerName: 'Gemeinde Neudorf',
      address: 'Rathausplatz 1', quoteDate: '2026-09-01', validUntil: '2026-10-01', status: 'Entwurf',
      positions: [
        { label: 'Heizungstausch', qty: 1, unit: 'Pauschale', unitPrice: 6000, netto: 6000, istArbeitszeit: true },
        { label: 'Montage', qty: 16, unit: 'h', unitPrice: 70, netto: 1120, istArbeitszeit: true },
      ],
      subtotalNetto: 7120, totalNetto: 7120, totalVat: 1424, totalBrutto: 8544, vatRate: 20, kalkulierteStunden: 17,
    });
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    expect(screen.getByText(/Kalkulierte Arbeitszeit/)).toHaveTextContent('16 h');
    await userEvent.type(screen.getByLabelText('Anmerkungen'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(() => expect(updateQuote).toHaveBeenCalled());
    const daten = updateQuote.mock.calls[0][1] as { kalkulierteStunden: number; positions: { istArbeitszeit?: boolean }[] };
    expect(daten.kalkulierteStunden).toBe(16);
    expect(daten.positions.map((p) => p.istArbeitszeit)).toEqual([false, true]);
  });

  // Runde 3, G8: ein Preis steht mit zwei Nachkommastellen im Feld.
  it('zeigt Preise mit zwei Nachkommastellen — beim Öffnen und nach dem Tippen', async () => {
    entwurf(true);
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    expect(screen.getByLabelText('Einzelpreis netto', { selector: '#anqprice0' })).toHaveValue('70,00');
    const preis = screen.getByLabelText('Einzelpreis netto', { selector: '#anqprice1' });
    await userEvent.clear(preis);
    await userEvent.type(preis, '4,2');
    expect(preis).toHaveValue('4,2');
    await userEvent.tab();
    expect(preis).toHaveValue('4,20');
  });

  it('Gegenprobe: eine unlesbare Eingabe bleibt stehen, wie getippt', async () => {
    entwurf(true);
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    const preis = screen.getByLabelText('Einzelpreis netto', { selector: '#anqprice1' });
    await userEvent.clear(preis);
    await userEvent.type(preis, '4,2x');
    await userEvent.tab();
    expect(preis).toHaveValue('4,2x');
  });

  it('sagt es, wenn der Haken bei einem alten Angebot aus der Einheit abgeleitet wurde', async () => {
    entwurf(false);
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    // U9: der Satz sagt, was zu tun ist; warum und die bisherige Zahl stehen auf „Anzeigen“.
    const satz = screen.getByText(/Welche Positionen als Arbeitszeit zählen, bitte prüfen/);
    await userEvent.click(within(satz.closest('.hinweiszeile') as HTMLElement).getByRole('button', { name: 'Anzeigen' }));
    expect(screen.getByText(/die\s+Haken sind aus der Einheit abgeleitet/)).toBeVisible();
    // Abgeleitet zählt auch die Anfahrt — genau deshalb der Hinweis.
    expect(screen.getByText('17 h')).toBeVisible();
  });

  it('bietet Bearbeiten nur beim Entwurf an', async () => {
    versendetesAngebot();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    expect(screen.queryByRole('button', { name: /^Angebot \S+ bearbeiten$/ })).not.toBeInTheDocument();
  });

  it('speichert jedes neue Angebot mit dem Haken an der Position', async () => {
    zeichne();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), 'Gemeinde Neudorf');
    await userEvent.type(screen.getByLabelText('Bezeichnung'), 'Montage');
    await userEvent.type(screen.getByLabelText('Menge'), '8');
    await userEvent.type(screen.getByLabelText('Einheit'), 'h');
    await userEvent.type(screen.getByLabelText('Einzelpreis netto'), '70');
    await userEvent.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await vi.waitFor(() => expect(createQuote).toHaveBeenCalled());
    const daten = createQuote.mock.calls[0][1] as { positions: { istArbeitszeit?: boolean }[] };
    expect(daten.positions[0].istArbeitszeit).toBe(true);
  });
});

/*
  PRÜFUNG 24.12.2026: kam nur die Antwort nicht an, legte der zweite Versuch
  dasselbe Angebot unter der nächsten Nummer noch einmal an. Was die Datenbank
  daraus macht, prüft `angebotEinmal.test.ts`.
*/
describe('Anlegen, und die Antwort kommt nicht an', () => {
  const anlegen = () => userEvent.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
  async function ausfuellen() {
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), 'Gemeinde Neudorf');
    await userEvent.type(screen.getByLabelText('Bezeichnung'), 'Pauschale');
    await userEvent.type(screen.getByLabelText('Menge'), '1');
    await userEvent.type(screen.getByLabelText('Einzelpreis netto'), '100');
  }
  const kennungen = () => createQuote.mock.calls.map((c) => c[2]);
  const nummern = () => createQuote.mock.calls.map((c) => (c[1] as Quote).quoteNumber);

  it('der zweite Versuch trägt dieselbe Kennung und Nummer, das nächste Angebot neue', async () => {
    reserveQuoteNumber.mockResolvedValueOnce('AN-2026-0001').mockResolvedValueOnce('AN-2026-0002');
    createQuote.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeichne();
    await ausfuellen();
    await anlegen();
    expect(await screen.findByText(/Keine Verbindung zum Server/)).toBeInTheDocument();
    await anlegen();
    await waitFor(() => expect(screen.queryByLabelText('Kunde')).not.toBeInTheDocument());
    await ausfuellen();
    await anlegen();
    await waitFor(() => expect(createQuote).toHaveBeenCalledTimes(3));
    expect(nummern()).toEqual(['AN-2026-0001', 'AN-2026-0001', 'AN-2026-0002']);
    const [eins, zwei, drei] = kennungen();
    expect(eins).toMatch(/^[0-9a-f-]{36}$/);
    expect(zwei).toBe(eins);
    expect(drei).not.toBe(eins);
  });

  it('ebenso die neue Fassung', async () => {
    createQuote.mockRejectedValueOnce(new Error('Failed to fetch'));
    versendetesAngebot();
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: 'Neue Fassung' }));
    await screen.findByText('Neue Fassung von AN-2026-0007');
    await anlegen();
    await screen.findByText(/Keine Verbindung zum Server/);
    await anlegen();
    await waitFor(() => expect(createQuote).toHaveBeenCalledTimes(2));
    expect(reserveQuoteNumber).toHaveBeenCalledTimes(1);
    expect(kennungen()[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(kennungen()[1]).toBe(kennungen()[0]);
    expect(createQuote.mock.calls.map((c) => (c[1] as Quote).vorgaengerId)).toEqual(['q1', 'q1']);
  });

  it('eine schon vergebene Nummer wird nicht noch einmal versucht', async () => {
    reserveQuoteNumber.mockResolvedValueOnce('AN-2026-0001').mockResolvedValueOnce('AN-2026-0002');
    createQuote.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint "quotes_nummer_je_betrieb"'));
    zeichne();
    await ausfuellen();
    await anlegen();
    expect(await screen.findByText(/Die Nummer AN-2026-0001 ist schon vergeben/)).toBeInTheDocument();
    await anlegen();
    await waitFor(() => expect(nummern()).toEqual(['AN-2026-0001', 'AN-2026-0002']));
  });

  it('hat inzwischen jemand anderer das Angebot geändert, fragt die Seite wie beim Bearbeiten', async () => {
    createQuote.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeichne();
    await ausfuellen();
    await anlegen();
    await screen.findByText(/Keine Verbindung zum Server/);
    createQuote.mockRejectedValueOnce(Object.assign(new Error('Angebot AN-2026-0001 wurde inzwischen anderswo geändert.'), { code: 'SL409' }));
    versendetesAngebot();
    Object.assign(angebote[0], { id: kennungen()[0], quoteNumber: 'AN-2026-0001', status: 'Entwurf', notes: 'Fremde Anmerkung', updatedAt: 222 });
    await anlegen();
    expect(await screen.findByText(/wurde anderswo geändert, während es hier offen war/)).toBeInTheDocument();
    expect(screen.getByText('Angebot AN-2026-0001 bearbeiten')).toBeInTheDocument();
    // Das Getippte steht noch da.
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('Pauschale');
    await userEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await waitFor(() => expect(screen.getByLabelText('Anmerkungen')).toHaveValue('Fremde Anmerkung'));
    expect(createQuote).toHaveBeenCalledTimes(2);
    expect(updateQuote).not.toHaveBeenCalled();
  });
});

/*
  TESTBERICHT 30.09.2026, M17 — ein versendetes Angebot überarbeiten: als
  neue Fassung mit eigener Nummer, die auf das alte verweist. Das alte bleibt.
*/
describe('Neue Fassung eines versendeten Angebots (M17)', () => {
  function mitPositionen() {
    versendetesAngebot();
    angebote[0].positions = [{ label: 'Facharbeiterstunden', qty: 20, unit: 'h', unitPrice: 65, netto: 1300 }];
    angebote[0].discount = { mode: 'percent', value: 5 };
    angebote[0].notes = 'Nur in den Ferien.';
  }

  it('holt Kunde, Positionen, Rabatt und Anmerkungen in einen neuen Entwurf mit Verweis', async () => {
    const nutzer = userEvent.setup();
    mitPositionen();
    zeichne();
    await nutzer.click(await screen.findByRole('button', { name: 'Neue Fassung' }));
    expect(await screen.findByText('Neue Fassung von AN-2026-0007')).toBeInTheDocument();
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('Facharbeiterstunden');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));

    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    const neu = createQuote.mock.calls[0][1] as Quote;
    expect(neu).toMatchObject({
      vorgaengerId: 'q1',
      status: 'Entwurf',
      customerId: 'k1',
      notes: 'Nur in den Ferien.',
      discount: { mode: 'percent', value: 5 },
    });
    expect(neu.quoteNumber).toBe('AN-2026-0001');
    // Das versendete bleibt, wie es ist.
    expect(updateQuote).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ein neues Angebot trägt keinen Verweis und keinen Rabatt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Pauschale');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '100');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    const neu = createQuote.mock.calls[0][1] as Quote;
    expect(neu.vorgaengerId).toBeUndefined();
    expect(neu.discount).toBeNull();
  });

  it('bietet die neue Fassung nicht für einen Entwurf an — der wird bearbeitet', async () => {
    mitPositionen();
    angebote[0].status = 'Entwurf';
    zeichne();
    expect(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Neue Fassung' })).toBeNull();
  });
});

/*
  TESTBERICHT 30.09.2026, M16 — die Abrechnungsart wird beim Annehmen
  gewählt: Pauschal (wie bisher, Vorgabe), Regie oder Einheitspreis.
*/
describe('Abrechnungsart beim Annehmen (M16)', () => {
  it('legt die Baustelle mit der gewählten Abrechnung an', async () => {
    const nutzer = userEvent.setup();
    versendetesAngebot();
    zeichne();
    await nutzer.click(await screen.findByRole('button', { name: 'Annehmen → Baustelle' }));
    const dialog = await screen.findByRole('dialog');
    await nutzer.selectOptions(within(dialog).getByLabelText('Abrechnung der Baustelle'), 'Einheitspreis');
    expect(within(dialog).getByText(/Mengen kommen aus dem Aufmaß/)).toBeInTheDocument();
    await nutzer.click(within(dialog).getByRole('button', { name: 'Annehmen' }));
    await waitFor(() => expect(annahmeRpc).toHaveBeenCalled());
    expect(annahmeRpc).toHaveBeenCalledWith('angebot_annehmen_mit_ziel', expect.objectContaining({ p_abrechnung: 'Einheitspreis' }));
  });

  it('Gegenprobe: ohne Wahl bleibt es Pauschal, wie bisher', async () => {
    const nutzer = userEvent.setup();
    versendetesAngebot();
    zeichne();
    await screen.findByRole('button', { name: 'Annehmen → Baustelle' });
    await annehmenBestaetigt(nutzer);
    await waitFor(() => expect(annahmeRpc).toHaveBeenCalled());
    expect(annahmeRpc).toHaveBeenCalledWith('angebot_annehmen_mit_ziel', expect.objectContaining({ p_abrechnung: 'Pauschal' }));
  });
});

/**
 * Titel, Text, Positionsrabatt und Katalogartikel (Testbericht 30.09.2026,
 * M18). Die Rechnung dahinter prüft `tests/unit/angebotPositionen.test.ts`;
 * hier, was die Maske tut und was sie speichert.
 */
describe('Titel, Text, Rabatt und Katalog (M18)', () => {
  async function erstePosition(nutzer: ReturnType<typeof userEvent.setup>, label: string, menge: string, preis: string) {
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), label);
    await nutzer.type(screen.getByLabelText('Menge'), menge);
    await nutzer.type(screen.getByLabelText('Einheit'), 'Stk');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), preis);
  }

  it('ein Positionsrabatt mindert das Netto der Zeile und wird mitgespeichert', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await erstePosition(nutzer, 'Waschtisch', '2', '100');
    await nutzer.type(screen.getByLabelText('Rabatt %'), '10');
    // In der Zeile und in der Summe darunter.
    expect(screen.getAllByText(/180,00/).length).toBeGreaterThanOrEqual(2);

    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    const q = createQuote.mock.calls[0][1] as Quote;
    expect(q.positions).toEqual([expect.objectContaining({ label: 'Waschtisch', unitPrice: 100, rabattProzent: 10, netto: 180 })]);
    expect(q.totalNetto).toBe(180);
  });

  it('Gegenprobe: ein Rabatt von 100 % wird nicht gespeichert', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await erstePosition(nutzer, 'Waschtisch', '1', '100');
    await nutzer.type(screen.getByLabelText('Rabatt %'), '100');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    expect(await screen.findByText(/zwischen 0 und 100 %/)).toBeInTheDocument();
    expect(createQuote).not.toHaveBeenCalled();
  });

  it('Titel und Text: ohne Preis, in der gewählten Reihenfolge, der Titel nennt seine Summe', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await erstePosition(nutzer, 'WC', '1', '300');
    await nutzer.click(screen.getByRole('button', { name: 'Titel hinzufügen' }));
    await nutzer.type(screen.getByLabelText('Titel'), 'Bad');
    // Der Titel gehört vor seine Position.
    await nutzer.click(screen.getByRole('button', { name: 'Titel nach oben' }));
    await nutzer.click(screen.getByRole('button', { name: 'Text hinzufügen' }));
    await nutzer.type(screen.getByLabelText('Text'), 'Fliesen bauseits');
    expect(screen.getByText('Summe € 300,00')).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    const q = createQuote.mock.calls[0][1] as Quote;
    expect(q.positions.map((p) => [p.art ?? 'position', p.label, p.netto])).toEqual([
      ['titel', 'Bad', 0], ['position', 'WC', 300], ['text', 'Fliesen bauseits', 0],
    ]);
    expect(q.totalNetto).toBe(300);
  });

  it('Gegenprobe: nur Titel und Text bieten nichts an — anlegen geht nicht', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.click(screen.getByRole('button', { name: 'Titel hinzufügen' }));
    await nutzer.type(screen.getByLabelText('Titel'), 'Bad');
    // Die leere Position weg: es bleibt nur der Titel.
    await nutzer.click(screen.getByRole('button', { name: 'Position entfernen' }));
    expect(screen.queryByLabelText('Bezeichnung')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Angebot anlegen' })).toBeDisabled();
  });

  it('übernimmt einen Artikel aus dem Katalog — mit Preis und Einheit, ohne ausgelaufene', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.click(screen.getByRole('button', { name: 'Aus dem Katalog …' }));
    await nutzer.type(screen.getByLabelText('Artikel aus dem Katalog'), 'therme');
    await nutzer.click(await screen.findByRole('button', { name: 'Gastherme 24 kW übernehmen' }));
    expect(screen.queryByRole('button', { name: 'Gastherme alt übernehmen' })).not.toBeInTheDocument();
    expect(sucheKatalog).toHaveBeenCalledWith('perl', 'therme');

    // Die leere erste Zeile ist dem Artikel gewichen.
    expect(screen.getAllByLabelText('Bezeichnung')).toHaveLength(1);
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('Gastherme 24 kW');
    expect(screen.getByText(/aus dem Katalog$/, { selector: 'li span' })).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    const q = createQuote.mock.calls[0][1] as Quote;
    expect(q.positions).toEqual([expect.objectContaining({ label: 'Gastherme 24 kW', qty: 1, unit: 'Stk', unitPrice: 2500, materialId: 'm1' })]);
  });

  it('ein Entwurf mit Titel und Rabatt kommt so ins Formular, wie er gespeichert ist', async () => {
    angebote.push({
      id: 'q9', companyId: 'perl', quoteNumber: 'AN-2026-0009', customerId: 'k1', customerName: 'Gemeinde Neudorf',
      address: 'Rathausplatz 1', quoteDate: '2026-09-01', validUntil: '2026-10-01', status: 'Entwurf',
      positions: [
        { art: 'titel', label: 'Bad', qty: 0, unit: '', unitPrice: 0, netto: 0 },
        { label: 'Waschtisch', qty: 2, unit: 'Stk', unitPrice: 100, netto: 180, rabattProzent: 10, istArbeitszeit: false },
      ],
      subtotalNetto: 180, totalNetto: 180, totalVat: 36, totalBrutto: 216, vatRate: 0.2, kalkulierteStunden: 0,
    } as Quote & { id: string });
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    expect(screen.getByLabelText('Titel')).toHaveValue('Bad');
    expect(screen.getByLabelText('Rabatt %')).toHaveValue('10');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateQuote).toHaveBeenCalled());
    const d = updateQuote.mock.calls[0][1] as Quote;
    expect(d.positions.map((p) => [p.art ?? 'position', p.rabattProzent ?? null, p.netto])).toEqual([['titel', null, 0], ['position', 10, 180]]);
  });
});

/*
  LINIE „LOT“ (Protokoll E6/E8): die Liste zeigt den Arbeitsstand nach
  Dringlichkeit, mit Suche und „Alle“; das Formular bleibt vollständig, die
  Katalogsuche steht im Seitenfenster.
*/
describe('Angebote auf der Linie „Lot“', () => {
  function angebot(id: string, nr: string, kunde: string, status: Quote['status'], validUntil: string) {
    angebote.push({
      id, companyId: 'perl', quoteNumber: nr, customerId: 'k1', customerName: kunde, address: 'Rathausplatz 1',
      quoteDate: '2026-09-01', validUntil, status, positions: [], subtotalNetto: 100, totalNetto: 100,
      totalVat: 20, totalBrutto: 120, vatRate: 0.2, kalkulierteStunden: 0,
    });
  }
  function zeichneMit(pfad: string) {
    return render(
      <MemoryRouter initialEntries={[pfad]}>
        <ToastProvider>
          <QuotesView />
        </ToastProvider>
      </MemoryRouter>,
    );
  }

  it('zeigt zuerst die offenen — angenommene und abgelehnte unter „Erledigt“ und „Alle“', async () => {
    const nutzer = userEvent.setup();
    angebot('a', 'AN-2026-0010', 'Familie Huber', 'Versendet', '2099-01-01');
    angebot('b', 'AN-2026-0011', 'Gasthof Post', 'Angenommen', '2099-01-01');
    angebot('c', 'AN-2026-0012', 'Bäckerei Pichler', 'Abgelehnt', '2099-01-01');
    zeichne();
    await screen.findByText('AN-2026-0010');
    expect(screen.queryByText('AN-2026-0011')).toBeNull();
    expect(screen.queryByText('AN-2026-0012')).toBeNull();

    await nutzer.click(screen.getByRole('button', { name: 'Erledigt' }));
    expect(screen.queryByText('AN-2026-0010')).toBeNull();
    expect(screen.getByText('AN-2026-0011')).toBeInTheDocument();
    expect(screen.getByText('AN-2026-0012')).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Alle' }));
    expect(within(screen.getByRole('list')).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Familie Huber AN-2026-0010', 'Gasthof Post AN-2026-0011', 'Bäckerei Pichler AN-2026-0012',
    ]);
    expect(screen.getByRole('heading', { name: /Alle Angebote/ })).toHaveTextContent(/^3\s*Alle Angebote$/);
  });

  /* V11, zweite Runde: „€ 0,00 brutto“ und „0 h kalkuliert“ lasen sich wie ein Ergebnis. */
  it('ein leerer Entwurf sagt „noch ohne Positionen“; einer mit Betrag nennt ihn', async () => {
    angebot('a', 'AN-2026-0010', 'Familie Huber', 'Entwurf', '2099-01-01');
    Object.assign(angebote[angebote.length - 1], { subtotalNetto: 0, totalNetto: 0, totalVat: 0, totalBrutto: 0 });
    angebot('b', 'AN-2026-0011', 'Gasthof Post', 'Entwurf', '2099-01-01');
    zeichne();
    const leer = (await screen.findByText('AN-2026-0010')).closest('li')!;
    expect(leer).toHaveTextContent('noch ohne Positionen');
    expect(leer.textContent).not.toMatch(/brutto|h kalkuliert/);
    // Gegenprobe: was einen Betrag hat, zeigt ihn weiter.
    const mitBetrag = screen.getByText('AN-2026-0011').closest('li')!;
    expect(mitBetrag.textContent).toMatch(/€\s120,00 brutto/);
    expect(mitBetrag).not.toHaveTextContent('noch ohne Positionen');
  });

  /*
    RUNDE 6, G15: AN-0008 blieb nach dem Annehmen der neuen Fassung AN-0009
    „Versendet“ mit „Annehmen → Baustelle“.
  */
  it('bietet eine Fassung neben einer angenommenen nicht zum Annehmen an (G15)', async () => {
    angebot('alt', 'AN-2026-0008', 'Familie Deutsch', 'Versendet', '2099-01-01');
    angebot('neu', 'AN-2026-0009', 'Familie Deutsch', 'Angenommen', '2099-01-01');
    angebote[1].vorgaengerId = 'alt';
    zeichne();
    const zeile = (await screen.findByText('AN-2026-0008')).closest('li') as HTMLElement;
    expect(within(zeile).queryByRole('button', { name: 'Annehmen → Baustelle' })).toBeNull();
    expect(within(zeile).getByText('Fassung AN-2026-0009 angenommen')).toBeInTheDocument();
  });

  it('sagt im Dialog, welche Fassung danach als ersetzt gilt (G15)', async () => {
    const nutzer = userEvent.setup();
    angebot('alt', 'AN-2026-0008', 'Familie Deutsch', 'Versendet', '2099-01-01');
    angebot('neu', 'AN-2026-0009', 'Familie Deutsch', 'Versendet', '2099-01-01');
    angebote[1].vorgaengerId = 'alt';
    zeichne();
    const zeile = (await screen.findByText('AN-2026-0009')).closest('li') as HTMLElement;
    await nutzer.click(within(zeile).getByRole('button', { name: 'Annehmen → Baustelle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Damit gilt AN-2026-0008 als\s+ersetzt/)).toBeInTheDocument();
  });

  it('Gegenprobe: ohne andere Fassung kein Satz über Ersetzte (G15)', async () => {
    const nutzer = userEvent.setup();
    angebot('a', 'AN-2026-0010', 'Familie Huber', 'Versendet', '2099-01-01');
    zeichne();
    await screen.findByText('AN-2026-0010');
    await nutzer.click(screen.getByRole('button', { name: 'Annehmen → Baustelle' }));
    expect(within(await screen.findByRole('dialog')).queryByText(/als\s+ersetzt/)).toBeNull();
  });

  it('führt ersetzte Fassungen unter „Erledigt“ (G15)', async () => {
    angebot('alt', 'AN-2026-0008', 'Familie Deutsch', 'Ersetzt', '2099-01-01');
    zeichneMit('/quotes?ansicht=erledigt');
    expect(await screen.findByText('AN-2026-0008')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Ersetzt durch eine andere Fassung/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Annehmen → Baustelle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Neue Fassung' })).toBeNull();
  });

  it('nimmt die Ansicht aus der Adresse — als Lesezeichen', async () => {
    angebot('b', 'AN-2026-0011', 'Gasthof Post', 'Angenommen', '2099-01-01');
    zeichneMit('/quotes?ansicht=erledigt');
    expect(await screen.findByText('AN-2026-0011')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erledigt' })).toHaveAttribute('aria-pressed', 'true');
  });

  /*
    V11: die Gruppen heißen nach dem, was zu tun ist. Ein abgelaufener ENTWURF
    ist kein Fall zum Nachfassen — beim Kunden war er nie; er steht unter „In
    Arbeit“ zuoberst. Vorher stand er zwischen den versendeten.
  */
  it('ein abgelaufener Entwurf steht zuoberst unter „In Arbeit“, nicht unter „Nachfassen“', async () => {
    angebot('neu', 'AN-2026-0030', 'Frisch GmbH', 'Entwurf', '2099-01-01');
    angebot('alt', 'AN-2026-0031', 'Liegen geblieben', 'Entwurf', '2020-01-01');
    zeichne();
    await screen.findByText('AN-2026-0030');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['2 In Arbeit']);
    expect(screen.getAllByRole('link').map((a) => a.querySelector('.zeile-nr')?.textContent)).toEqual(['AN-2026-0031', 'AN-2026-0030']);
    expect(within(screen.getByText('AN-2026-0031').closest('li') as HTMLElement).getByText('Entwurf')).toBeInTheDocument();
  });

  it('nennt je Gruppe die Bruttosumme — aber nicht zu einer Suche oder wenn noch nicht alle offenen geladen sind', async () => {
    angebot('v1', 'AN-2026-0021', 'Später KG', 'Versendet', '2099-06-01');
    angebot('v2', 'AN-2026-0022', 'Bald OG', 'Versendet', '2099-01-01');
    angebote[0].totalBrutto = 1200.4;
    angebote[1].totalBrutto = 800.2;
    const { zaehleOffeneQuotes } = await import('@/lib/db/quotes');
    const erste = zeichne();
    await screen.findByText('AN-2026-0021');
    const kopf = () => (screen.getByRole('heading', { name: /Wartet auf Antwort/ }).closest('.abschnitt') as HTMLElement).textContent!.replace(/\u00a0/g, ' ');
    expect(kopf()).toContain('zusammen € 2 001');
    erste.unmount();
    vi.mocked(zaehleOffeneQuotes).mockResolvedValueOnce(3);
    zeichne();
    await screen.findByText('AN-2026-0021');
    expect(kopf()).not.toContain('€');
  });

  it('stellt abgelaufene Bindefristen nach oben, dann versendete nach Frist, dann Entwürfe', async () => {
    angebot('e', 'AN-2026-0020', 'Entwurf GmbH', 'Entwurf', '2099-01-01');
    angebot('v2', 'AN-2026-0021', 'Später KG', 'Versendet', '2099-06-01');
    angebot('v1', 'AN-2026-0022', 'Bald OG', 'Versendet', '2099-01-01');
    angebot('x', 'AN-2026-0023', 'Abgelaufen eU', 'Versendet', '2020-01-01');
    zeichne();
    await screen.findByText('AN-2026-0020');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      '1 Nachfassen', '2 Wartet auf Antwort', '1 In Arbeit',
    ]);
    // Die Nummer steht seit dem Design-Entwurf (Punkt 3) grau hinter dem Namen: die Reihenfolge an ihr ablesen.
    expect(screen.getAllByRole('link').map((a) => a.querySelector('.zeile-nr')?.textContent)).toEqual([
      'AN-2026-0023', 'AN-2026-0022', 'AN-2026-0021', 'AN-2026-0020',
    ]);
    // Die Zeile sagt es auch selbst — in „Alle“ steht keine Gruppe darüber.
    const zeile = screen.getByText('AN-2026-0023').closest('li') as HTMLElement;
    expect(within(zeile).getByText(/^Seit \d+ Tagen abgelaufen$/)).toBeInTheDocument();
  });

  it('sucht über Nummer, Kunde und Ort', async () => {
    const nutzer = userEvent.setup();
    angebot('a', 'AN-2026-0010', 'Familie Huber', 'Versendet', '2099-01-01');
    angebot('b', 'AN-2026-0011', 'Gasthof Post', 'Entwurf', '2099-01-01');
    zeichne();
    await screen.findByText('AN-2026-0010');
    await nutzer.type(screen.getByLabelText('Suche'), 'post');
    expect(screen.queryByText('AN-2026-0010')).toBeNull();
    expect(screen.getByText('AN-2026-0011')).toBeInTheDocument();
    await nutzer.clear(screen.getByLabelText('Suche'));
    await nutzer.type(screen.getByLabelText('Suche'), 'gibt es nicht');
    expect(screen.getByText(/^Gesucht wurde „.+“ in Nummer, Kunde, Ort und Baustelle\.$/)).toBeInTheDocument();
  });

  /*
    SUCHE ÜBER ALLE ANGEBOTE (17 I). Gegenprobe: mit der alten Suche im
    Geladenen schlagen die ersten beiden fehl; die Prüfung darüber („sucht
    über Nummer, Kunde und Ort“) bleibt, wie sie war.
  */
  it('findet auf dem Server auch ein Angebot, das die Liste nicht geladen hat — und stellt dafür auf „Alle“', async () => {
    const nutzer = userEvent.setup();
    angebot('a', 'AN-2026-0010', 'Familie Huber', 'Versendet', '2099-01-01');
    nurAufDemServer.push({
      id: 'alt', companyId: 'perl', quoteNumber: 'AN-2023-0042', customerId: 'k9', customerName: 'Hotel Sonne', address: 'Seeweg 2',
      quoteDate: '2023-05-01', validUntil: '2023-06-01', status: 'Angenommen', positions: [], subtotalNetto: 100, totalNetto: 100,
      totalVat: 20, totalBrutto: 120, vatRate: 0.2, kalkulierteStunden: 0,
    });
    zeichne();
    await screen.findByText('AN-2026-0010');
    await nutzer.type(screen.getByLabelText('Suche'), 'Sonne');
    expect(await screen.findByText('AN-2023-0042')).toBeInTheDocument();
    expect(sucheAngebote).toHaveBeenLastCalledWith('perl', 'Sonne');
    expect(screen.getByRole('button', { name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
    // Leer gesucht: zurück zu „Offen“, das alte steht nicht mehr da.
    await nutzer.clear(screen.getByLabelText('Suche'));
    expect(screen.getByRole('button', { name: /^Offen/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('AN-2023-0042')).toBeNull();
  });

  it('ist die Suche über alle nicht erreichbar, sagt sie es — und sucht im Geladenen', async () => {
    const nutzer = userEvent.setup();
    sucheAngebote.mockRejectedValueOnce(new Error('offline'));
    angebot('b', 'AN-2026-0011', 'Gasthof Post', 'Entwurf', '2099-01-01');
    zeichne();
    await screen.findByText('AN-2026-0011');
    await nutzer.type(screen.getByLabelText('Suche'), 'p');
    expect(await screen.findByText(/Die Suche über alle Angebote ist gerade nicht erreichbar/)).toBeInTheDocument();
    expect(screen.getByText('AN-2026-0011')).toBeInTheDocument();
  });

  it('zeigt je Gruppe höchstens 20 Zeilen, dann „und N weitere anzeigen“', async () => {
    const nutzer = userEvent.setup();
    for (let i = 0; i < 23; i++) angebot(`e${i}`, `AN-2026-${String(100 + i)}`, `Kunde ${i}`, 'Entwurf', '2099-01-01');
    zeichne();
    await screen.findByText('AN-2026-100');
    expect(screen.getAllByRole('link')).toHaveLength(20);
    await nutzer.click(screen.getByRole('button', { name: 'und 3 weitere anzeigen' }));
    expect(screen.getAllByRole('link')).toHaveLength(23);
  });

  it('lässt die Bindefrist unter „Weitere Angaben“ ändern — und speichert sie', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    // Zugeklappt nennt die Zeile das Datum schon.
    expect(screen.getByText(kopfzeile(/^Weitere Angaben ?gültig bis \d\d\.\d\d\.\d{4}$/))).toBeInTheDocument();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Pauschale');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '100');
    const frist = screen.getByLabelText('Gültig bis');
    await nutzer.clear(frist);
    await nutzer.type(frist, '2026-12-31');
    expect(screen.getByText(kopfzeile(/^Weitere Angaben ?gültig bis 31\.12\.2026$/))).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect((createQuote.mock.calls[0][1] as Quote).validUntil).toBe('2026-12-31');
  });

  it('öffnet die Katalogsuche im Seitenfenster, das Formular bleibt dahinter stehen', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await nutzer.click(screen.getByRole('button', { name: 'Aus dem Katalog …' }));
    const fenster = screen.getByRole('dialog', { name: 'Katalog' });
    await nutzer.type(within(fenster).getByLabelText('Artikel aus dem Katalog'), 'therme');
    await nutzer.click(await within(fenster).findByRole('button', { name: 'Gastherme 24 kW übernehmen' }));
    // Die Rückmeldung im Fenster — am Handy liegt das Formular ganz dahinter.
    expect(within(fenster).getByText('„Gastherme 24 kW“ übernommen.')).toHaveAttribute('role', 'status');
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('Gastherme 24 kW');
    await nutzer.click(within(fenster).getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByRole('dialog', { name: 'Katalog' })).toBeNull();
  });

  it('lässt die gewählte Ansicht stehen, wenn die Angebotsseite zum Bearbeiten herführt', async () => {
    angebot('q2', 'AN-2026-0008', 'Gemeinde Neudorf', 'Entwurf', '2099-01-01');
    zeichneMit('/quotes?ansicht=alle&bearbeiten=q2');
    expect(await screen.findByText('Angebot AN-2026-0008 bearbeiten')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
  });

  /*
    ÄLTER ALS DIE GELADENE LISTE: die Angebotsseite öffnet jedes Angebot, die
    Liste hält nur die jüngsten hundert. „Bearbeiten“, „Neue Fassung“ und
    „Als Kopie anlegen“ taten bei einem älteren nichts — der Parameter ging
    weg, das Formular blieb zu.
  */
  function nurServer(id: string, nr: string, status: Quote['status']) {
    nurAufDemServer.push({
      id, companyId: 'perl', quoteNumber: nr, customerId: 'k1', customerName: 'Gemeinde Neudorf', address: 'Rathausplatz 1',
      quoteDate: '2024-03-01', validUntil: '2024-04-01', status,
      positions: [{ label: 'Montage', qty: 2, unit: 'Stk', unitPrice: 50, netto: 100 }],
      subtotalNetto: 100, totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2, kalkulierteStunden: 0,
    });
  }

  it('ein älterer Entwurf außerhalb der Liste: wird nachgeladen und öffnet zum Bearbeiten', async () => {
    angebot('jung', 'AN-2026-0100', 'Familie Huber', 'Entwurf', '2099-01-01');
    nurServer('alt', 'AN-2024-0003', 'Entwurf');
    zeichneMit('/quotes?bearbeiten=alt');
    expect(await screen.findByText('Angebot AN-2024-0003 bearbeiten')).toBeInTheDocument();
    expect(getQuote).toHaveBeenCalledWith('perl', 'alt');
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('Montage');
  });

  it('ein älteres versendetes außerhalb der Liste: „Neue Fassung“ legt sie mit Verweis an', async () => {
    const nutzer = userEvent.setup();
    nurServer('alt', 'AN-2024-0003', 'Versendet');
    zeichneMit('/quotes?neueFassung=alt');
    expect(await screen.findByLabelText('Bezeichnung')).toHaveValue('Montage');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect(createQuote.mock.calls[0][1]).toMatchObject({ vorgaengerId: 'alt', customerId: 'k1' });
  });

  it('ein älteres außerhalb der Liste: „Als Kopie anlegen“ übernimmt es ohne Verweis', async () => {
    const nutzer = userEvent.setup();
    nurServer('alt', 'AN-2024-0003', 'Angenommen');
    zeichneMit('/quotes?kopie=alt');
    expect(await screen.findByLabelText('Bezeichnung')).toHaveValue('Montage');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect((createQuote.mock.calls[0][1] as Quote).vorgaengerId).toBeUndefined();
  });

  it('gibt es das Angebot nicht (mehr): die Seite sagt es, statt still nichts zu tun', async () => {
    zeichneMit('/quotes?bearbeiten=weg');
    expect(await screen.findByRole('alert')).toHaveTextContent('Dieses Angebot gibt es nicht (mehr)');
    expect(screen.queryByLabelText('Bezeichnung')).toBeNull();
  });

  it('scheitert das Nachladen: eine verständliche Meldung, kein technischer Text', async () => {
    getQuote.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeichneMit('/quotes?kopie=alt');
    expect(await screen.findByRole('alert')).toHaveTextContent('Das Angebot konnte nicht geladen werden. Keine Verbindung zum Server');
  });

  it('Erhaltung: ein geladenes Angebot wird nicht noch einmal geholt', async () => {
    angebot('q2', 'AN-2026-0008', 'Gemeinde Neudorf', 'Entwurf', '2099-01-01');
    zeichneMit('/quotes?bearbeiten=q2');
    expect(await screen.findByText('Angebot AN-2026-0008 bearbeiten')).toBeInTheDocument();
    expect(getQuote).not.toHaveBeenCalled();
  });

  it('Erhaltung: ein nachgeladenes versendetes öffnet NICHT zum Bearbeiten', async () => {
    nurServer('alt', 'AN-2024-0003', 'Versendet');
    zeichneMit('/quotes?bearbeiten=alt');
    await waitFor(() => expect(getQuote).toHaveBeenCalled());
    await screen.findAllByRole('button', { name: 'Neues Angebot' });
    expect(screen.queryByText(/bearbeiten$/)).toBeNull();
    expect(screen.queryByLabelText('Bezeichnung')).toBeNull();
  });
});

// Testbericht Runde 5, G8: die Hilfe kam erst mit dem offenen Formular.
describe('Hilfe zu dieser Seite (Runde 5, G8)', () => {
  it('steht schon ohne offenes Formular und erklärt die Liste', async () => {
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(await screen.findByText(/„Erledigt“ die angenommenen, abgelehnten und\s+ersetzten/)).toBeInTheDocument();
  });
});

/*
  LEERZUSTÄNDE MIT NÄCHSTEM SCHRITT (29.10.2026): nicht geladen ist nicht
  „noch keines“; das erste Angebot bekommt Zeichnung, Überschrift und
  „Neues Angebot“; eine Suche ohne Treffer ihr Zurücksetzen.
*/
describe('Angebote — leer', () => {
  it('nicht geladen: der Fehler steht oben — nicht „Noch kein Angebot erstellt.“', async () => {
    // Seit A6 lädt „Offen“ (die Vorgabe) über die Abfrage nach dem Zustand.
    const { listOffeneQuotes } = await import('@/lib/db/quotes');
    vi.mocked(listOffeneQuotes).mockRejectedValueOnce(new Error('Die Angebote konnten nicht geladen werden.'));
    zeichne();
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Angebote konnten nicht geladen werden.');
    expect(screen.queryByText(/Noch kein Angebot/)).toBeNull();
    expect(document.querySelector('.lot-erstnutzung')).toBeNull();
  });

  it('Erstnutzung: Zeichnung „beleg“, Überschrift — und „Neues Angebot“ öffnet die Kalkulation', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const ueberschrift = await screen.findByRole('heading', { level: 2, name: 'Dein erstes Angebot.' });
    const leer = ueberschrift.parentElement!;
    expect(leer.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'beleg');
    const knopf = within(leer).getByRole('button', { name: 'Neues Angebot' });
    expect(knopf.parentElement).toHaveClass('lot-naechster-schritt-breit');
    await nutzer.click(knopf);
    expect(await screen.findByLabelText('Kunde')).toBeInTheDocument();
  });

  it('Suche ohne Treffer: Zeichnung „suche“ — „Suche zurücksetzen“ leert das Feld', async () => {
    const nutzer = userEvent.setup();
    versendetesAngebot();
    zeichne();
    await screen.findByText('AN-2026-0007');
    await nutzer.type(screen.getByLabelText('Suche'), 'gibt es nicht');
    const leer = (await screen.findByRole('heading', { level: 2, name: 'Keine passenden Angebote.' })).parentElement!;
    expect(within(leer).getByText('Gesucht wurde „gibt es nicht“ in Nummer, Kunde, Ort und Baustelle.')).toBeInTheDocument();
    expect(leer.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'suche');
    expect(within(leer).queryByRole('button', { name: 'Neues Angebot' })).toBeNull();
    await nutzer.click(within(leer).getByRole('button', { name: 'Suche zurücksetzen' }));
    expect(screen.getByLabelText('Suche')).toHaveValue('');
    expect(await screen.findByText('AN-2026-0007')).toBeInTheDocument();
  });
});

/*
  DAS ANGEBOT TRÄGT LIEGENSCHAFT UND TOP (M02c): nur mit der Unterfähigkeit
  wählbar; eine neue Fassung übernimmt sie (wie Kunde und Positionen), damit
  die Annahme sie an die Baustelle weitergibt. Ohne die Unterfähigkeit
  entsteht das Angebot wie bisher — auch die neue Fassung eines schon
  zugeordneten.
*/
describe('Liegenschaft am Angebot (M02c)', () => {
  const an = () => Object.assign(authWert.company, { modules: { 'kunden.liegenschaften': true } });
  const aus = () => Object.assign(authWert.company, { modules: {} });

  it('wählen: die Anschrift der Liegenschaft wird zum Ort der Leistung, beide Kennungen gehen mit', async () => {
    an();
    try {
      const nutzer = userEvent.setup();
      zeichne();
      await formOeffnen();
      await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
      await nutzer.clear(screen.getByLabelText('Ort der Leistung'));
      await nutzer.type(screen.getByRole('searchbox', { name: 'Liegenschaft (freiwillig)' }), 'Neudorf');
      await nutzer.click(await screen.findByRole('button', { name: 'WHA Neudorf 3' }));
      expect(screen.getByLabelText('Ort der Leistung')).toHaveValue('Dorfplatz 3, 2000 Neudorf');
      await nutzer.selectOptions(await screen.findByLabelText('Top'), 'Top 2');
      await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Pauschale');
      await nutzer.type(screen.getByLabelText('Menge'), '1');
      await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '100');
      await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
      await waitFor(() => expect(createQuote).toHaveBeenCalled());
      expect(createQuote.mock.calls[0][1]).toMatchObject({ liegenschaftId: 'l1', topId: 't2', address: 'Dorfplatz 3, 2000 Neudorf' });
    } finally {
      aus();
    }
  });

  /*
    A-11 / E-B9 klein (Durchsicht 23.11.2026). Gegenprobe: ohne
    `LiegenschaftVorschlaege` im Formular rot.
  */
  it('Kunde und Ansprechpartner aus der Liegenschaft übernehmen; „Weitere Angaben“ gehen dafür auf (A-11)', async () => {
    an();
    try {
      const nutzer = userEvent.setup();
      render(
        <MemoryRouter initialEntries={['/quotes?neu=fuer&liegenschaft=l1&top=t2']}>
          <ToastProvider>
            <QuotesView />
          </ToastProvider>
        </MemoryRouter>,
      );
      const region = await screen.findByRole('region', { name: 'Vorschläge aus der Liegenschaft' });
      expect(within(region).getByText(/Kunde: Gemeinde Neudorf/)).toHaveTextContent('Rechnungsempfänger');
      // Die Anschrift steht schon im Feld — kein Vorschlag, der nichts änderte.
      expect(region).not.toHaveTextContent('Ort der Leistung');
      const weitere = screen.getByText(/^Weitere Angaben/).closest('details')!;
      expect(weitere).not.toHaveAttribute('open');
      await nutzer.click(within(region).getByRole('button', { name: 'Nutzer des Tops als Ansprechpartner übernehmen' }));
      expect(weitere).toHaveAttribute('open');
      expect(screen.getByLabelText('Ansprechpartner vor Ort')).toHaveValue('Max Mieter');
      await nutzer.click(screen.getByRole('button', { name: 'Gemeinde Neudorf als Kunde übernehmen' }));
      expect(await screen.findByRole('button', { name: 'Anderen Kunden wählen' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Vorschläge aus der Liegenschaft' })).toBeNull();
      expect(screen.getByLabelText('Ort der Leistung')).toHaveValue('Dorfplatz 3, 2000 Neudorf');
      await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Pauschale');
      await nutzer.type(screen.getByLabelText('Menge'), '1');
      await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '100');
      await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
      await waitFor(() => expect(createQuote).toHaveBeenCalled());
      expect(createQuote.mock.calls[createQuote.mock.calls.length - 1][1]).toMatchObject({
        customerId: 'k1', customerName: 'Gemeinde Neudorf', liegenschaftId: 'l1', topId: 't2',
        address: 'Dorfplatz 3, 2000 Neudorf', ansprechpartnerName: 'Max Mieter', ansprechpartnerTelefon: '0664 1',
      });
    } finally {
      aus();
    }
  });

  it('eine neue Fassung übernimmt Liegenschaft und Top', async () => {
    an();
    try {
      const nutzer = userEvent.setup();
      versendetesAngebot();
      Object.assign(angebote[0], { liegenschaftId: 'l1', topId: 't2', positions: [{ label: 'Montage', qty: 1, unit: 'Stk', unitPrice: 100, netto: 100 }] });
      zeichne();
      await nutzer.click(await screen.findByRole('button', { name: 'Neue Fassung' }));
      expect(await screen.findByText('WHA Neudorf 3')).toBeInTheDocument();
      await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
      await waitFor(() => expect(createQuote).toHaveBeenCalled());
      expect(createQuote.mock.calls[0][1]).toMatchObject({ vorgaengerId: 'q1', liegenschaftId: 'l1', topId: 't2' });
    } finally {
      aus();
    }
  });

  it('Erhaltung: ohne Unterfähigkeit kein Feld — auch die neue Fassung eines zugeordneten entsteht wie bisher', async () => {
    const nutzer = userEvent.setup();
    versendetesAngebot();
    Object.assign(angebote[0], { liegenschaftId: 'l1', topId: 't2', positions: [{ label: 'Montage', qty: 1, unit: 'Stk', unitPrice: 100, netto: 100 }] });
    zeichne();
    await nutzer.click(await screen.findByRole('button', { name: 'Neue Fassung' }));
    expect(screen.queryByRole('searchbox', { name: 'Liegenschaft (freiwillig)' })).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    const neu = createQuote.mock.calls[0][1] as Quote;
    expect(neu.liegenschaftId).toBeUndefined();
    expect(neu.topId).toBeUndefined();
  });
});

/*
  E72 (09.11.2026), A3: am Handy brach eine Angebotszeile mit zwei Knöpfen
  und „⋯“ in drei Reihen (280 px). Dort bleibt ein Knopf sichtbar, der
  zweite Schritt steht zuoberst im Menü — keine Handlung geht verloren.
  Gegenprobe: ohne die Handy-Abfrage stehen beide Knöpfe in der Zeile, und
  „Neue Fassung“ fehlt im Menü. Ab dem Tablet (und ohne `matchMedia`) bleibt
  alles wie bisher — das prüft der Test „zeigt beim versendeten Angebot …“.
*/
/*
  A-13: mit „Angebote schreiben“ die Liste samt Formular, ohne Annehmen.
  GEGENPROBE: hängt beides an derselben Bedingung, ist der erste Test rot.
*/
describe('Mit „Angebote schreiben“ (A-13)', () => {
  const als = async (role: string, angeboteSchreiben: boolean, lauf: () => Promise<void>) => {
    Object.assign(authWert.user, { role, angeboteSchreiben });
    try { await lauf(); } finally { Object.assign(authWert.user, { role: 'Geschäftsführung', angeboteSchreiben: false }); }
  };

  it('Verwaltung: neues Angebot, bearbeiten, versenden, verwerfen — kein „Annehmen → Baustelle“', () => als('Verwaltung', true, async () => {
    versendetesAngebot();
    angebote.push({ ...angebote[0], id: 'q2', quoteNumber: 'AN-2026-0008', status: 'Entwurf' });
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0008/);
    expect(screen.queryByText('Annehmen → Baustelle')).toBeNull();
    expect(screen.getByRole('button', { name: 'Neue Fassung' })).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0008/ }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Als versendet markieren', 'Als abgelehnt markieren', 'Verwerfen']);
    await nutzer.keyboard('{Escape}');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot AN-2026-0008 bearbeiten' }));
    expect(await screen.findByText('Angebot AN-2026-0008 bearbeiten')).toBeInTheDocument();
  }));

  it('gleich geblieben: ohne die Freigabe sieht die Buchhaltung die Liste und ändert nichts', () => als('Buchhaltung', false, async () => {
    versendetesAngebot();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    for (const name of ['Neues Angebot', 'Neue Fassung', 'Annehmen → Baustelle', /^Weitere Aktionen/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  }));
});

/*
  A-16: die Startseite führt zu einer Gruppe der offenen Angebote.
  GEGENPROBE: ohne den Sprung rollt nichts, und die Gruppen haben kein Ziel.
*/
describe('Von der Startseite zu einer Gruppe (A-16)', () => {
  const ort = { suche: '' };
  function Adresse() { ort.suche = useLocation().search; return null; }
  const mit = (pfad: string) => render(
    <MemoryRouter initialEntries={[pfad]}><ToastProvider><QuotesView /><Adresse /></ToastProvider></MemoryRouter>,
  );

  it.each([['am Handy', true], ['am Schreibtisch', false]])('%s: rollt zu den Entwürfen — einmal, der Rest der Adresse bleibt', async (_wo, klein) => {
    const vorher = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: klein ? !q.includes('min-width') : true, media: q, addEventListener() {}, removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    versendetesAngebot();
    angebote.push({ ...angebote[0], id: 'q2', quoteNumber: 'AN-2026-0008', status: 'Entwurf' });
    const gerollt: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { gerollt.push(this.id); };
    try {
      mit('/quotes?gruppe=arbeit&ansicht=offen');
      await screen.findByText(/AN-2026-0008/);
      await waitFor(() => expect(gerollt).toEqual(['gruppe-arbeit']));
      expect(within(document.getElementById('gruppe-arbeit')!).getByText(/AN-2026-0008/)).toBeInTheDocument();
      // Die Adresse folgt eine Runde nach dem Rollen; gerollt wird trotzdem nur das eine Mal.
      await waitFor(() => expect(ort.suche).toBe('?ansicht=offen'));
      expect(gerollt).toEqual(['gruppe-arbeit']);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      window.matchMedia = vorher;
    }
  });
});

describe('Angebotszeile am Handy (E72)', () => {
  const vorher = window.matchMedia;
  const handy = () => {
    window.matchMedia = ((q: string) => ({
      matches: !q.includes('min-width: 760px'), media: q,
      addEventListener() {}, removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
  };

  it('versendet: „Annehmen → Baustelle“ in der Zeile, „Neue Fassung“ zuoberst im Menü', async () => {
    handy();
    try {
      versendetesAngebot();
      // Gilt noch: ist die Frist vorbei, steht seit V11 „Neue Fassung“ in der Zeile (nächster Test).
      angebote[angebote.length - 1].validUntil = '2099-01-01';
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/AN-2026-0007/);
      expect(screen.getByRole('button', { name: 'Annehmen → Baustelle' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Neue Fassung' })).toBeNull();
      await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
      expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Neue Fassung', 'Als abgelehnt markieren']);
      await nutzer.click(screen.getByRole('menuitem', { name: 'Neue Fassung' }));
      expect(await screen.findByText('Neue Fassung von AN-2026-0007')).toBeInTheDocument();
    } finally {
      window.matchMedia = vorher;
    }
  });

  it('versendet und abgelaufen (V11): „Neue Fassung“ in der Zeile, „Annehmen → Baustelle“ zuoberst im Menü', async () => {
    handy();
    try {
      versendetesAngebot();
      angebote[angebote.length - 1].validUntil = '2020-01-01';
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/AN-2026-0007/);
      expect(screen.getByRole('button', { name: 'Neue Fassung' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Annehmen → Baustelle' })).toBeNull();
      await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
      expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Annehmen → Baustelle', 'Als abgelehnt markieren']);
    } finally {
      window.matchMedia = vorher;
    }
  });

  it('Entwurf: „Bearbeiten“ in der Zeile, „Annehmen → Baustelle“ zuoberst im Menü', async () => {
    handy();
    try {
      versendetesAngebot();
      angebote[angebote.length - 1].status = 'Entwurf';
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/AN-2026-0007/);
      expect(screen.getByRole('button', { name: /^Angebot \S+ bearbeiten$/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Annehmen → Baustelle' })).toBeNull();
      await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
      expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
        'Annehmen → Baustelle', 'Als versendet markieren', 'Als abgelehnt markieren', 'Verwerfen',
      ]);
      await nutzer.click(screen.getByRole('menuitem', { name: 'Annehmen → Baustelle' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    } finally {
      window.matchMedia = vorher;
    }
  });
});

/*
  DREI SPALTEN AM SCHREIBTISCH (V11): In Arbeit, Wartet auf Antwort,
  Nachfassen — auch eine leere bleibt stehen. „Erledigt“, „Alle“ und die
  Suche zeigen die Liste wie bisher. Gegenprobe: ohne die Tafel stehen die
  Gruppen untereinander und eine leere fehlt.
*/
describe('Angebote am Schreibtisch (V11)', () => {
  const vorher = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: /min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => { window.matchMedia = vorher; });

  it('die offenen in drei Spalten, die leere mit einem Satz; jede Handlung bleibt erreichbar', async () => {
    versendetesAngebot();
    angebote[angebote.length - 1].validUntil = '2099-01-01';
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['0 In Arbeit', '1 Wartet auf Antwort', '0 Nachfassen']);
    expect(screen.getByText('Kein Entwurf.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Annehmen → Baustelle' })).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: /^Weitere Aktionen für Angebot AN-2026-0007/ }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Neue Fassung', 'Als abgelehnt markieren']);
  });

  it('bleibt gleich: „Alle“ ist eine Liste mit beiden Knöpfen; das Suchfeld behält beim Wechsel den Fokus', async () => {
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await nutzer.type(screen.getByLabelText('Suche'), 'AN');
    expect(screen.getByLabelText('Suche')).toHaveFocus();
    expect(screen.getByLabelText('Suche')).toHaveValue('AN');
    await screen.findByText(/AN-2026-0007/);
    expect(document.querySelector('.angebote-tafel')).toBeNull();
    expect(screen.getByRole('button', { name: 'Neue Fassung' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Annehmen → Baustelle' })).toBeInTheDocument();
  });
});

/*
  NACHTRAG AN EINE BESTEHENDE BAUSTELLE (Durchsicht 15.11.2026, A3 / F6).
  Vorher legte jedes Annehmen eine neue Baustelle an — auch der Nachtrag zu
  einer laufenden, und auch der Weg, zu dem die Baustellenakte selbst riet.
*/
/*
  EIN LEERES ANGEBOT WIRD NICHT ANGENOMMEN (Durchsicht 15.11.2026, A14). Die
  Datenbank weist es ab; die Rückfrage sagt es vorher und lässt nicht
  bestätigen. Gegenprobe: vorher stand dort „… wird angenommen“, und
  „Annehmen“ rief die Datenbank.
*/
describe('Leeres Angebot annehmen (A14)', () => {
  it('die Rückfrage nennt den Grund, und „Annehmen“ ist gesperrt', async () => {
    versendetesAngebot();
    angebote[angebote.length - 1].positions = [];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await nutzer.click(screen.getByRole('button', { name: 'Annehmen → Baustelle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/hat noch keine Position — ein leeres Angebot wird nicht angenommen/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Annehmen' })).toBeDisabled();
    expect(within(dialog).queryByRole('radio', { name: 'Neue Baustelle' })).toBeNull();
    await nutzer.click(within(dialog).getByRole('button', { name: 'Annehmen' }));
    expect(annahmeRpc).not.toHaveBeenCalledWith('angebot_annehmen_mit_ziel', expect.anything());
  });

  it('bleibt gleich: mit Position fragt sie wie bisher', async () => {
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await nutzer.click(screen.getByRole('button', { name: 'Annehmen → Baustelle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/AN-2026-0007 wird angenommen/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Annehmen' })).toBeEnabled();
  });
});

describe('Nachtrag an eine Baustelle (A3)', () => {
  it('beim Annehmen „an Baustelle …“ wählen — die Datenbank bekommt die Baustelle mit', async () => {
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await nutzer.click(screen.getByRole('button', { name: 'Annehmen → Baustelle' }));
    const dialog = await screen.findByRole('dialog');
    // Bleibt gleich: vorgewählt ist eine neue Baustelle samt Abrechnung.
    expect(within(dialog).getByRole('radio', { name: 'Neue Baustelle' })).toBeChecked();
    expect(within(dialog).getByLabelText('Abrechnung der Baustelle')).toBeInTheDocument();

    await nutzer.click(within(dialog).getByRole('radio', { name: 'An eine bestehende Baustelle (Nachtrag)' }));
    expect(within(dialog).queryByLabelText('Abrechnung der Baustelle')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Annehmen' })).toBeDisabled();
    await nutzer.click(await within(dialog).findByText('Gemeinde Neudorf (PR-2026-0009)'));
    expect(within(dialog).getByText(/Stundenbudget der Baustelle wächst um 20 h/)).toBeInTheDocument();
    await nutzer.click(within(dialog).getByRole('button', { name: 'Annehmen' }));

    await waitFor(() => expect(annahmeRpc).toHaveBeenCalledWith('angebot_annehmen_mit_ziel', {
      p_angebot: 'q1', p_praefix: 'B', p_abrechnung: 'Pauschal', p_baustelle: 'p9',
    }));
    expect(await screen.findByText('AN-2026-0007 als Nachtrag an Baustelle B-2026-0012 angehängt')).toBeInTheDocument();
  });

  it('aus der Baustellenakte: das neue Angebot gehört von Anfang an zur Baustelle', async () => {
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/quotes?baustelle=p9']}>
        <ToastProvider>
          <QuotesView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeInTheDocument();
    expect(screen.getByLabelText('Ort der Leistung')).toHaveValue('Schulgasse 2');
    await nutzer.type(screen.getAllByLabelText('Bezeichnung')[0], 'Zusätzlicher Heizkörper');
    await nutzer.type(screen.getAllByLabelText('Menge')[0], '1');
    await nutzer.type(screen.getAllByLabelText('Einzelpreis netto')[0], '480');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect(createQuote.mock.calls[createQuote.mock.calls.length - 1]?.[1]).toMatchObject({ projectNumber: 'PR-2026-0009', customerId: 'k1' });
  });
});

/*
  „OFFEN“ AUS DER DATENBANK (Durchsicht 15.11.2026, A6). Vorher filterte
  „Offen“ nur die hundert zuletzt angelegten; ein altes versendetes Angebot
  mit abgelaufener Bindefrist fiel still heraus.
*/
describe('Offene Angebote über alle (A6)', () => {
  it('ein altes versendetes Angebot außerhalb der jüngsten steht unter „Nachfassen“ — mit der Zahl aus derselben Abfrage', async () => {
    aeltereOffene.push({
      id: 'jaenner', companyId: 'perl', quoteNumber: 'AN-2026-0020', customerName: 'Familie Jänner',
      quoteDate: '2026-01-10', validUntil: '2026-02-10', status: 'Versendet', positions: [],
      subtotalNetto: 0, totalNetto: 0, totalVat: 0, totalBrutto: 0, vatRate: 0.2, kalkulierteStunden: 0,
    });
    try {
      const { listRecentQuotes, listOffeneQuotes } = await import('@/lib/db/quotes');
      vi.mocked(listRecentQuotes).mockClear();
      zeichne();
      expect(await screen.findByText('Familie Jänner')).toBeInTheDocument();
      expect(screen.getByText('Nachfassen')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Offen/ })).toHaveTextContent(/1$/);
      expect(listOffeneQuotes).toHaveBeenCalled();
      expect(listRecentQuotes).not.toHaveBeenCalled();
    } finally {
      aeltereOffene.length = 0;
    }
  });
});

/* A8: Arbeitsangaben aus dem Eingang — im Formular sichtbar, änderbar und gespeichert. */
describe('Ansprechpartner, Dringlichkeit und Wunschtermin (A8)', () => {
  it('ein Entwurf aus dem Eingang zeigt sie beim Bearbeiten und speichert sie mit', async () => {
    angebote.push({
      id: 'e8', companyId: 'perl', quoteNumber: 'AN-2026-0088', customerId: 'k1', customerName: 'Gemeinde Neudorf',
      quoteDate: '2026-11-01', validUntil: '2099-12-01', status: 'Entwurf',
      positions: [{ label: 'Montage', qty: 1, unit: 'h', unitPrice: 70, netto: 70, istArbeitszeit: true }],
      subtotalNetto: 70, totalNetto: 70, totalVat: 14, totalBrutto: 84, vatRate: 0.2, kalkulierteStunden: 1,
      ansprechpartnerName: 'Frau Huber', ansprechpartnerTelefon: '0664 555', dringlichkeit: 'dringend', wunschtermin: '2026-11-20',
    });
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(await screen.findByRole('button', { name: 'Angebot AN-2026-0088 bearbeiten' }));
    expect(screen.getByLabelText('Ansprechpartner vor Ort')).toHaveValue('Frau Huber');
    expect(screen.getByLabelText('Dringlichkeit')).toHaveValue('dringend');
    await nutzer.clear(screen.getByLabelText('Telefon vor Ort'));
    await nutzer.type(screen.getByLabelText('Telefon vor Ort'), '0664 777');
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateQuote).toHaveBeenCalled());
    expect(updateQuote.mock.calls[updateQuote.mock.calls.length - 1][1]).toMatchObject({
      ansprechpartnerName: 'Frau Huber', ansprechpartnerTelefon: '0664 777', dringlichkeit: 'dringend', wunschtermin: '2026-11-20',
    });
  });
});

/* V3 (Durchsicht 15.11.2026): aus der Kundenakte ein neues Angebot — ohne zweite Kundensuche. */
describe('Neu für diesen Kunden (V3)', () => {
  it('öffnet das Formular mit Kunde und Ort vorbelegt', async () => {
    render(
      <MemoryRouter initialEntries={[`/quotes?neu=fuer&kunde=${kunden[0].id}`]}>
        <ToastProvider>
          <QuotesView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'Anderen Kunden wählen' })).toBeInTheDocument();
    expect(screen.getByText(kunden[0].name)).toBeInTheDocument();
    expect(screen.getByLabelText('Ort der Leistung')).toHaveValue(kunden[0].address ?? '');
  });
});

/* V4 (Durchsicht 15.11.2026): nach der Annahme kein nächster Schritt — jetzt trägt die Meldung ihn. */
describe('Der nächste Schritt nach der Annahme (V4)', () => {
  it('die Meldung „Baustelle … angelegt“ bietet „Einsatz planen“ an', async () => {
    versendetesAngebot();
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/AN-2026-0007/);
    await annehmenBestaetigt(nutzer);
    expect(await screen.findByText('Baustelle B-2026-0012 angelegt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Einsatz planen' })).toBeInTheDocument();
  });
});

/*
  DURCHSICHT 23.11.2026, A-3: ein Nachtrag behielt seine Baustelle, wenn im
  Formular der Kunde gewechselt wurde, und die Suche bot Baustellen jedes
  Kunden an. Über den Annahme-Link landete das Angebot dann an der Baustelle
  eines anderen Kunden. Jetzt löst der Kundenwechsel den Nachtrag (mit einem
  Satz), und eine fremde Baustelle lässt sich nicht wählen.
*/
describe('Nachtrag nur an eine Baustelle desselben Kunden (A-3)', () => {
  function zeichneMitBaustelle(ort = '/quotes?baustelle=p9') {
    return render(
      <MemoryRouter initialEntries={[ort]}>
        <ToastProvider>
          <QuotesView />
        </ToastProvider>
      </MemoryRouter>,
    );
  }
  beforeEach(() => {
    kunden.push({ id: 'k2', companyId: 'perl', name: 'Familie Berger', address: 'Lindenweg 4' });
  });
  afterEach(() => {
    kunden.splice(1);
  });

  it('Kundenwechsel löst den Nachtrag — mit einem Satz — und gespeichert wird ohne Baustelle', async () => {
    const nutzer = userEvent.setup();
    zeichneMitBaustelle();
    expect(await screen.findByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeInTheDocument();
    await kundeWaehlen(nutzer, 'Familie Berger');
    expect(await screen.findByText('Nachtrag gelöst — PR-2026-0009 gehört zu Gemeinde Neudorf.')).toBeInTheDocument();
    expect(screen.queryByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeNull();
    await nutzer.type(screen.getAllByLabelText('Bezeichnung')[0], 'Heizkörper');
    await nutzer.type(screen.getAllByLabelText('Menge')[0], '1');
    await nutzer.type(screen.getAllByLabelText('Einzelpreis netto')[0], '480');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    const gespeichert = createQuote.mock.calls[createQuote.mock.calls.length - 1]?.[1] as Record<string, unknown>;
    expect(gespeichert).toMatchObject({ customerId: 'k2' });
    expect(gespeichert.projectNumber ?? null).toBeNull();
  });

  it('eine Baustelle eines anderen Kunden lässt sich nicht als Nachtrag wählen', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Familie Berger');
    await nutzer.click(screen.getByText(/^Weitere Angaben/));
    await nutzer.type(screen.getByRole('searchbox', { name: 'Nachtrag zu Baustelle (freiwillig)' }), 'PR-2026');
    await nutzer.click(await screen.findByText('Gemeinde Neudorf (PR-2026-0009)'));
    expect(await screen.findByText('PR-2026-0009 gehört zu Gemeinde Neudorf — ein Nachtrag geht nur an eine Baustelle desselben Kunden.'))
      .toBeInTheDocument();
    expect(screen.queryByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeNull();
  });

  /*
    GESCHEITERTES NACHLADEN (Paket 24). Beim Bearbeiten kennt das Formular den
    Kunden der Baustelle noch nicht. Gegenprobe: vorher blieb die Zuordnung
    ohne ein Wort stehen.
  */
  const NICHT_GEPRUEFT = 'Ob PR-2026-0009 zu diesem Kunden gehört, ließ sich nicht prüfen. Der Nachtrag bleibt; die Annahme prüft es.';
  async function entwurfMitNachtrag() {
    const vorher = vi.mocked(listProjectsByIds).mock.calls.length;
    angebote.push({
      id: 'q7', companyId: 'perl', quoteNumber: 'AN-2026-0070', customerId: 'k1', customerName: 'Gemeinde Neudorf',
      address: 'Rathausplatz 1', quoteDate: '2026-09-01', validUntil: '2099-01-01', status: 'Entwurf',
      projectId: 'p9', projectNumber: 'PR-2026-0009', positions: [{ label: 'Therme', qty: 1, unit: 'Stk', unitPrice: 1000, netto: 1000 }],
      subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, kalkulierteStunden: 0, notes: '',
    } as (typeof angebote)[number]);
    zeichneMitBaustelle('/quotes?bearbeiten=q7');
    expect(await screen.findByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeInTheDocument();
    /*
      ERST, WENN DAS FELD „NACHTRAG ZU BAUSTELLE“ SEINEN NAMEN GEHOLT HAT: es
      ruft dieselbe Abfrage. Kam sein Aufruf unter Last nach dem Einspielen des
      Fehlers, verbrauchte er ihn, und der Kundenwechsel gelang (25.12.2026).
    */
    await waitFor(() => expect(vi.mocked(listProjectsByIds).mock.calls.length).toBeGreaterThan(vorher));
  }

  it('lässt sich die Baustelle nicht nachladen, bleibt der Nachtrag — mit einem Satz; „Kein Nachtrag“ nimmt ihn weg', async () => {
    const nutzer = userEvent.setup();
    await entwurfMitNachtrag();
    vi.mocked(listProjectsByIds).mockRejectedValueOnce(new Error('kein Netz'));
    await kundeWaehlen(nutzer, 'Familie Berger');
    expect(await screen.findByText(NICHT_GEPRUEFT)).toBeInTheDocument();
    expect(screen.getByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeInTheDocument();
    await nutzer.click(screen.getByText(/^Weitere Angaben/));
    await nutzer.click(screen.getByRole('button', { name: /^Kein Nachtrag/ }));
    expect(screen.queryByText(NICHT_GEPRUEFT)).toBeNull();
  });

  it('scheitert es erst, nachdem der Nachtrag weggenommen ist, steht nichts mehr da', async () => {
    const nutzer = userEvent.setup();
    await entwurfMitNachtrag();
    let scheitern: (e: Error) => void = () => undefined;
    vi.mocked(listProjectsByIds).mockImplementationOnce(() => new Promise((_ok, nein) => { scheitern = nein; }));
    await kundeWaehlen(nutzer, 'Familie Berger');
    await nutzer.click(screen.getByText(/^Weitere Angaben/));
    await nutzer.click(screen.getByRole('button', { name: /^Kein Nachtrag/ }));
    await act(async () => scheitern(new Error('kein Netz')));
    expect(screen.queryByText(NICHT_GEPRUEFT)).toBeNull();
  });

  it('gelingt das Nachladen beim nächsten Kundenwechsel, verschwindet der Satz', async () => {
    const nutzer = userEvent.setup();
    await entwurfMitNachtrag();
    vi.mocked(listProjectsByIds).mockRejectedValueOnce(new Error('kein Netz'));
    await kundeWaehlen(nutzer, 'Familie Berger');
    expect(await screen.findByText(NICHT_GEPRUEFT)).toBeInTheDocument();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await waitFor(() => expect(screen.queryByText(NICHT_GEPRUEFT)).toBeNull());
    expect(screen.getByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeInTheDocument();
  });

  it('bleibt gleich: gelingt es, löst der andere Kunde den Nachtrag', async () => {
    const nutzer = userEvent.setup();
    await entwurfMitNachtrag();
    await kundeWaehlen(nutzer, 'Familie Berger');
    expect(await screen.findByText('Nachtrag gelöst — PR-2026-0009 gehört zu Gemeinde Neudorf.')).toBeInTheDocument();
    expect(screen.queryByText(NICHT_GEPRUEFT)).toBeNull();
  });

  it('bleibt gleich: derselbe Kunde behält den Nachtrag', async () => {
    const nutzer = userEvent.setup();
    zeichneMitBaustelle();
    expect(await screen.findByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeInTheDocument();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    expect(screen.getByText(kopfzeile(/Nachtrag zu PR-2026-0009/))).toBeInTheDocument();
    expect(screen.queryByText(/Nachtrag gelöst/)).toBeNull();
  });
});

/*
  NACHLASS AUF DIE ANGEBOTSSUMME (Durchsicht 23.11.2026, A-7). Vorher kam er
  nur aus der Kundenakte oder einem Vorbild und ließ sich nur weglassen.
*/
describe('Nachlass auf die Summe (A-7)', () => {
  const entwurf = (mehr: Partial<Quote> = {}) => angebote.push({
    id: 'q2', companyId: 'perl', quoteNumber: 'AN-2026-0008', customerId: 'k1', customerName: 'Gemeinde Neudorf',
    address: 'Rathausplatz 1', quoteDate: '2026-09-01', validUntil: '2026-10-01', status: 'Entwurf',
    positions: [{ label: 'Therme', qty: 1, unit: 'Stk', unitPrice: 1000, netto: 1000, istArbeitszeit: false }],
    subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, kalkulierteStunden: 0, notes: '', ...mehr,
  } as (typeof angebote)[number]);
  const oeffnen = async () => {
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    await screen.findByText('Gemeinde Neudorf', { selector: '.angebot-formular *' });
  };
  const speichern = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateQuote).toHaveBeenCalled());
    return (updateQuote.mock.calls[0] as [string, Quote])[1];
  };

  it('3 % Nachlass: Summen wie `calcTotals`, gespeichert mit Bezeichnung', async () => {
    entwurf();
    await oeffnen();
    await userEvent.click(screen.getByRole('button', { name: 'Nachlass hinzufügen' }));
    await waitFor(() => expect(screen.getByLabelText('Nachlass')).toHaveFocus());
    await userEvent.type(screen.getByLabelText('Nachlass'), '3');
    await userEvent.type(screen.getByLabelText('Bezeichnung auf dem Angebot'), 'Nachlass bis Freitag');
    expect(screen.getByText(/^Nachlass bis Freitag 3 %: − €\s30,00$/)).toBeInTheDocument();
    const discount = { mode: 'percent' as const, value: 3, label: 'Nachlass bis Freitag' };
    expect(await speichern()).toMatchObject({ discount, ...calcTotals([{ netto: 1000 }], 0.2, discount) });
  });

  it('als Betrag: € 150 von der Summe', async () => {
    entwurf();
    await oeffnen();
    await userEvent.click(screen.getByRole('button', { name: 'Nachlass hinzufügen' }));
    await userEvent.selectOptions(screen.getByLabelText('Nachlass in'), 'amount');
    await userEvent.type(screen.getByLabelText('Nachlass'), '150');
    expect(await speichern()).toMatchObject({ discount: { mode: 'amount', value: 150 }, discountAmount: 150, totalNetto: 850, totalBrutto: 1020 });
  });

  it('Nachlass einer Vorlage lässt sich ändern und entfernen', async () => {
    entwurf({ discount: { mode: 'percent', value: 5, label: 'Rahmenvertrag' }, discountAmount: 50, totalNetto: 950 });
    await oeffnen();
    expect(screen.getByLabelText('Nachlass')).toHaveValue('5');
    await userEvent.clear(screen.getByLabelText('Nachlass'));
    await userEvent.type(screen.getByLabelText('Nachlass'), '7,5');
    expect(screen.getByText(/^Rahmenvertrag 7,5 %: − €\s75,00$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rabatt weglassen' }));
    expect(screen.queryByLabelText('Nachlass')).toBeNull();
    expect(await speichern()).toMatchObject({ discount: null, totalNetto: 1000 });
  });

  it.each([['percent', '100', /zwischen 0 und 100 %/], ['amount', '1200', /kleiner sein als die Summe/]])(
    'ein Nachlass, der alles wegnähme (%s), wird gemeldet und nicht gespeichert', async (art, wert, satz) => {
      entwurf();
      await oeffnen();
      await userEvent.click(screen.getByRole('button', { name: 'Nachlass hinzufügen' }));
      await userEvent.selectOptions(screen.getByLabelText('Nachlass in'), art);
      await userEvent.type(screen.getByLabelText('Nachlass'), wert);
      await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(await screen.findByText(satz)).toBeInTheDocument();
      expect(updateQuote).not.toHaveBeenCalled();
    });

  it('bleibt gleich: ohne Nachlass dieselben Summen und kein Rabatt', async () => {
    entwurf();
    await oeffnen();
    expect(await speichern()).toMatchObject({ discount: null, subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200 });
  });
});

/* DIE TASTATUR (D2-C2, D2-I5): öffnen, tippen, Enter, tippen, Strg + Enter. */
describe('Angebot schreiben ohne Maus (D2-I5)', () => {
  it('der Fokus steht nach dem Öffnen im Kundenfeld', async () => {
    zeichne();
    await formOeffnen();
    expect(screen.getByLabelText('Kunde')).toHaveFocus();
  });

  it('Enter im letzten Feld legt die nächste Position an, Strg + Enter legt das Angebot an', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Therme{Enter}');
    // In der Bezeichnung tut Enter nichts: der Zeile fehlt noch alles andere.
    expect(screen.getAllByLabelText('Bezeichnung')).toHaveLength(1);
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '900{Enter}');
    expect(screen.getAllByLabelText('Bezeichnung')).toHaveLength(2);
    expect(screen.getAllByLabelText('Bezeichnung')[1]).toHaveFocus();
    await nutzer.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(createQuote).toHaveBeenCalledTimes(1));
    // Die leere letzte Zeile geht nicht mit.
    expect((createQuote.mock.calls[0][1] as Quote).positions).toHaveLength(1);
  });

  it('hinter einer leeren Zeile legt Enter keine zweite an; ohne Kunde drückt Strg + Enter nichts', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await nutzer.click(screen.getByLabelText('Menge'));
    await nutzer.keyboard('{Enter}{Control>}{Enter}{/Control}');
    expect(screen.getAllByLabelText('Bezeichnung')).toHaveLength(1);
    expect(createQuote).not.toHaveBeenCalled();
  });
});

describe('Ein angefangenes Angebot (D2-B3)', () => {
  it('bleibt über „Abbrechen“ und den Seitenwechsel — und das Formular sagt es', async () => {
    const nutzer = userEvent.setup();
    const erste = zeichne();
    await formOeffnen();
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Badsanierung');
    await nutzer.click(screen.getByRole('button', { name: 'Abbrechen' }));
    erste.unmount();
    zeichne();
    await formOeffnen();
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('Badsanierung');
    expect(screen.getByText(/Entwurf von vorhin/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('');
    expect(screen.queryByText(/Entwurf von vorhin/)).toBeNull();
  });

  it('auch ohne „Abbrechen“: wer die Seite verlässt, findet es wieder', async () => {
    const erste = zeichne();
    await formOeffnen();
    await userEvent.type(screen.getByLabelText('Bezeichnung'), 'Heizraum');
    erste.unmount();
    zeichne();
    await formOeffnen();
    expect(screen.getByLabelText('Bezeichnung')).toHaveValue('Heizraum');
  });

  it('bleibt gleich: ein unberührtes Formular schließt ohne Spur', async () => {
    zeichne();
    await formOeffnen();
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await formOeffnen();
    expect(screen.queryByText(/Entwurf von vorhin/)).toBeNull();
  });
});

const entwurfNr8 = (mehr: Partial<Quote> = {}) => angebote.push({
  id: 'q8', companyId: 'perl', quoteNumber: 'AN-2026-0008', customerId: 'k1', customerName: 'Gemeinde Neudorf',
  address: 'Rathausplatz 1', quoteDate: '2026-09-01', validUntil: '2026-10-01', status: 'Entwurf',
  positions: [{ label: 'Therme', qty: 1, unit: 'Stk', unitPrice: 1000, netto: 1000, istArbeitszeit: false }],
  subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, kalkulierteStunden: 0, notes: '', ...mehr,
} as (typeof angebote)[number]);

describe('Einen Entwurf verlassen (D2-B3, D2-I3)', () => {
  const Ort = () => <output data-testid="ort">{useLocation().pathname}</output>;
  const mitOrt = (adresse: string) => render(
    <MemoryRouter initialEntries={[adresse]}><ToastProvider><QuotesView /><Ort /></ToastProvider></MemoryRouter>,
  );

  it('„Abbrechen“ fragt, wenn etwas geändert ist — und verwirft erst dann', async () => {
    entwurfNr8();
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    await userEvent.type(screen.getByLabelText('Anmerkungen'), 'Zufahrt über den Hof');
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    const frage = await screen.findByRole('dialog', { name: 'Ungespeicherte Änderungen verwerfen?' });
    await userEvent.click(within(frage).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByLabelText('Anmerkungen')).toHaveValue('Zufahrt über den Hof');
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(screen.queryByLabelText('Anmerkungen')).toBeNull());
    expect(updateQuote).not.toHaveBeenCalled();
  });

  it('das nächste neue Angebot trägt nicht die Bindefrist des bearbeiteten', async () => {
    entwurfNr8();
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    expect(screen.getByLabelText('Gültig bis')).toHaveValue('2026-10-01');
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await formOeffnen();
    expect(screen.getByLabelText('Gültig bis')).not.toHaveValue('2026-10-01');
  });

  it('aus der Angebotsseite geöffnet, führt „Abbrechen“ dorthin zurück', async () => {
    entwurfNr8();
    mitOrt('/quotes?bearbeiten=q8');
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.getByTestId('ort')).toHaveTextContent('/quotes/q8'));
  });

  it('nach dem Speichern bleibt man in der Liste; die Meldung bietet das Angebot an', async () => {
    entwurfNr8();
    mitOrt('/quotes?bearbeiten=q8');
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    const oeffnen = await screen.findByRole('button', { name: 'Angebot öffnen' });
    expect(screen.getByTestId('ort')).toHaveTextContent(/^\/quotes$/);
    await userEvent.click(oeffnen);
    expect(screen.getByTestId('ort')).toHaveTextContent('/quotes/q8');
  });
});

/*
  GEGENLESUNG (26.12.2026): das Formular steht auf der Seite, nicht in einem
  Fenster — „Suchen oder springen“ und jede Adresse erreichen es auch, während
  es offen ist. Der abgelegte Entwurf kam so in das Angebot, das gerade
  bearbeitet wurde, und „Speichern“ überschrieb es.
  GEGENPROBE (gesehen, an der Ansicht von vorher): alle bis auf „bleibt gleich“ rot.
*/
describe('Ein offenes Formular und der nächste Weg hinein', () => {
  const ZIELE = {
    Palette: '/quotes?neu', Berger: '/quotes?neu=fuer&kunde=k2', Moser: '/quotes?neu=fuer&kunde=k3',
    Nachtrag: '/quotes?baustelle=p9', Nr8: '/quotes?bearbeiten=q8', Fassung: '/quotes?neueFassung=q7', Kopie: '/quotes?kopie=q7',
  };
  function Wege() {
    const n = useNavigate();
    return (
      <>
        {Object.entries(ZIELE).map(([name, zu]) => <button key={name} type="button" onClick={() => n(zu)}>{`Weg ${name}`}</button>)}
        <output data-testid="ort">{useLocation().pathname + useLocation().search}</output>
      </>
    );
  }
  const seite = () => render(<MemoryRouter initialEntries={['/quotes']}><ToastProvider><QuotesView /></ToastProvider><Wege /></MemoryRouter>);
  const weg = (name: keyof typeof ZIELE) => userEvent.click(screen.getByRole('button', { name: `Weg ${name}` }));
  const feld = () => screen.getAllByLabelText('Bezeichnung')[0];
  const zu = () => waitFor(() => expect(screen.queryByLabelText('Bezeichnung')).toBeNull());
  const abbrechen = () => userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
  const kundeDa = async (name: string) => expect(await within(await screen.findByRole('group', { name: 'Kunde' })).findByText(name)).toBeInTheDocument();
  const FRAGE = { name: 'Ungespeicherte Änderungen verwerfen?' };

  beforeEach(() => {
    kunden.push(
      { id: 'k2', companyId: 'perl', name: 'Familie Berger', address: 'Lindenweg 4', nachlassProzent: 5 } as (typeof kunden)[number],
      { id: 'k3', companyId: 'perl', name: 'Familie Moser', address: 'Am Anger 9' },
    );
    entwurfNr8();
    versendetesAngebot();
    angebote[1].id = 'q7';
  });
  afterEach(() => { kunden.splice(1); });

  it('F1: „Neues Angebot“ beim Bearbeiten beginnt ein neues — der Entwurf überschreibt das bearbeitete nicht', async () => {
    seite();
    await formOeffnen();
    await userEvent.type(feld(), 'Badsanierung');
    await abbrechen();
    await weg('Nr8');
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    expect(feld()).toHaveValue('Therme');
    await weg('Palette');
    await waitFor(() => expect(feld()).toHaveValue('Badsanierung'));
    expect(screen.queryByText('Angebot AN-2026-0008 bearbeiten')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Angebot anlegen' })).toBeInTheDocument();
  });

  it.each(['Palette', 'Berger', 'Nachtrag', 'Fassung', 'Kopie'] as const)('F1: ist am bearbeiteten etwas geändert, fragt es erst (%s)', async (ziel) => {
    seite();
    await weg('Nr8');
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    await userEvent.type(screen.getByLabelText('Anmerkungen'), 'Zufahrt');
    await weg(ziel);
    const frage = await screen.findByRole('dialog', FRAGE);
    await userEvent.click(within(frage).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByLabelText('Anmerkungen')).toHaveValue('Zufahrt');
    expect(screen.getByText('Angebot AN-2026-0008 bearbeiten')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', FRAGE)).toBeNull());
    await weg(ziel);
    await userEvent.click(within(await screen.findByRole('dialog', FRAGE)).getByRole('button', { name: 'Verwerfen' }));
    expect(await screen.findByRole('button', { name: 'Angebot anlegen' })).toBeInTheDocument();
    expect(screen.getByLabelText('Anmerkungen')).toHaveValue('');
    expect(updateQuote).not.toHaveBeenCalled();
  });

  it('F1: ein offenes neues Angebot bleibt stehen, wie es ist — samt allem seit dem letzten Ablegen', async () => {
    seite();
    await formOeffnen();
    await userEvent.type(feld(), 'Bad');
    await abbrechen();
    await formOeffnen();
    await userEvent.type(feld(), 'sanierung');
    await weg('Palette');
    expect(feld()).toHaveValue('Badsanierung');
  });

  it('F1: „Bearbeiten“ nimmt dem angefangenen neuen nichts weg, und dasselbe Angebot öffnet sich nicht noch einmal', async () => {
    seite();
    await formOeffnen();
    await userEvent.type(feld(), 'Badsanierung');
    await weg('Nr8');
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    await userEvent.type(screen.getByLabelText('Anmerkungen'), 'Zufahrt');
    vi.mocked(window.scrollTo).mockClear();
    await weg('Nr8');
    await waitFor(() => expect(screen.getByTestId('ort')).toHaveTextContent(/^\/quotes$/));
    // Hinauf zum Formular führt der Weg trotzdem.
    expect(window.scrollTo).toHaveBeenCalled();
    expect(screen.getByLabelText('Anmerkungen')).toHaveValue('Zufahrt');
    expect(screen.queryByRole('dialog', FRAGE)).toBeNull();
    await weg('Palette');
    await userEvent.click(within(await screen.findByRole('dialog', FRAGE)).getByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(feld()).toHaveValue('Badsanierung'));
  });

  it('L1: jede Herkunft hat ihren Entwurf — ein angelegtes Angebot verwirft nur den eigenen', async () => {
    seite();
    await weg('Berger');
    await kundeDa('Familie Berger');
    await userEvent.type(feld(), 'Für Berger');
    await abbrechen();
    await zu();
    await weg('Moser');
    await kundeDa('Familie Moser');
    expect(feld()).toHaveValue('');
    expect(screen.queryByText(/Entwurf von vorhin/)).toBeNull();
    await userEvent.type(feld(), 'Für Moser');
    await userEvent.type(screen.getByLabelText('Menge'), '1');
    await userEvent.type(screen.getByLabelText('Einzelpreis netto'), '100');
    await userEvent.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await zu();
    expect(createQuote.mock.calls[0][1]).toMatchObject({ customerId: 'k3' });
    await weg('Berger');
    await waitFor(() => expect(feld()).toHaveValue('Für Berger'));
    expect(screen.getByText(/Entwurf von vorhin/)).toBeInTheDocument();
    // „Entwurf verwerfen“ geht auf das zurück, was die Akte mitgab — nicht auf ein leeres.
    await userEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(feld()).toHaveValue('');
    await kundeDa('Familie Berger');
    expect(screen.getByLabelText('Ort der Leistung')).toHaveValue('Lindenweg 4');
    await abbrechen();
    await zu();
    await weg('Moser');
    await kundeDa('Familie Moser');
    expect(feld()).toHaveValue('');
  });

  it('L2: gibt es das Angebot schon, bleibt kein Entwurf mit seiner Kennung liegen', async () => {
    seite();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), 'Gemeinde Neudorf');
    await userEvent.type(feld(), 'Pauschale');
    await userEvent.type(screen.getByLabelText('Menge'), '1');
    await userEvent.type(screen.getByLabelText('Einzelpreis netto'), '100');
    createQuote.mockRejectedValueOnce(new Error('Failed to fetch'));
    const anlegen = () => userEvent.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await anlegen();
    await screen.findByText(/Keine Verbindung zum Server/);
    // Beiseitegelegt und wieder geholt: jetzt liegt ein Entwurf im Speicher.
    await abbrechen();
    await zu();
    await formOeffnen();
    angebote[0].id = createQuote.mock.calls[0][2]!;
    createQuote.mockRejectedValueOnce(Object.assign(new Error('Angebot wurde inzwischen anderswo geändert.'), { code: 'SL409' }));
    await anlegen();
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    // Das Getippte weicht vom gespeicherten ab — also fragt „Abbrechen“.
    await abbrechen();
    await userEvent.click(within(await screen.findByRole('dialog', FRAGE)).getByRole('button', { name: 'Verwerfen' }));
    await zu();
    await formOeffnen();
    expect(feld()).toHaveValue('');
    expect(screen.queryByText(/Entwurf von vorhin/)).toBeNull();
  });

  it('L3: „Kein Nachtrag“ und der Ort aus dem Vorschlag sind Eingaben', async () => {
    Object.assign(angebote[0], { projectId: 'p9', projectNumber: 'PR-2026-0009', address: '' });
    seite();
    await weg('Nr8');
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    const kopf = [...document.querySelectorAll<HTMLElement>('.weiteres-kopf')].find((k) => /Nachtrag/.test(k.textContent ?? ''))!;
    await userEvent.click(kopf);
    await userEvent.click(await screen.findByRole('button', { name: /^Kein Nachtrag/ }));
    await abbrechen();
    await userEvent.click(within(await screen.findByRole('dialog', FRAGE)).getByRole('button', { name: 'Verwerfen' }));
    await zu();
    await weg('Nr8');
    await screen.findByText('Angebot AN-2026-0008 bearbeiten');
    await userEvent.click(await screen.findByRole('button', { name: /Rathausplatz 1/ }));
    expect(screen.getByLabelText('Ort der Leistung')).toHaveValue('Rathausplatz 1');
    await abbrechen();
    expect(await screen.findByRole('dialog', FRAGE)).toBeInTheDocument();
  });

  it('bleibt gleich: was die Akte mitgibt, ist keine Eingabe — auch der Nachlass nicht, der nachlädt', async () => {
    laufendeDesKunden[0].customerId = 'k2';
    try {
      seite();
      for (const ziel of ['Nachtrag', 'Berger'] as const) {
        await weg(ziel);
        await kundeDa('Familie Berger');
        await abbrechen();
        await zu();
        await weg(ziel);
        await kundeDa('Familie Berger');
        expect(screen.queryByText(/Entwurf von vorhin/)).toBeNull();
        await abbrechen();
        await zu();
      }
    } finally {
      laufendeDesKunden[0].customerId = 'k1';
    }
  });

  it('nach „Entwurf verwerfen“ bringt der Kunde der Akte seinen Nachlass wieder mit', async () => {
    laufendeDesKunden[0].customerId = 'k2';
    try {
      seite();
      await weg('Nachtrag');
      await kundeDa('Familie Berger');
      const position = async () => {
        await userEvent.type(feld(), 'Therme');
        await userEvent.type(screen.getByLabelText('Menge'), '1');
        await userEvent.type(screen.getByLabelText('Einzelpreis netto'), '1000');
        expect(await screen.findByText(/5 % laut Kunde: − €\s50,00/)).toBeInTheDocument();
      };
      await position();
      await abbrechen();
      await zu();
      await weg('Nachtrag');
      await userEvent.click(await screen.findByRole('button', { name: 'Entwurf verwerfen' }));
      expect(feld()).toHaveValue('');
      await position();
    } finally {
      laufendeDesKunden[0].customerId = 'k1';
    }
  });

  it('K2: geht das Formular nicht auf, führt „Abbrechen“ auch nirgendwohin zurück', async () => {
    seite();
    await formOeffnen();
    // Versendet: bearbeiten geht nicht, das offene Formular bleibt.
    Object.assign(angebote[0], { status: 'Versendet' });
    await weg('Nr8');
    await waitFor(() => expect(screen.getByTestId('ort')).toHaveTextContent(/^\/quotes$/));
    await abbrechen();
    await zu();
    expect(screen.getByTestId('ort')).toHaveTextContent(/^\/quotes$/);
  });

  it('K4: baut jemand den Entwurf für einen anderen Kunden um, entsteht ein eigenes Angebot', async () => {
    reserveQuoteNumber.mockResolvedValueOnce('AN-2026-0001').mockResolvedValueOnce('AN-2026-0002');
    createQuote.mockRejectedValueOnce(new Error('Failed to fetch'));
    seite();
    await weg('Moser');
    await kundeDa('Familie Moser');
    await userEvent.type(feld(), 'Pauschale');
    await userEvent.type(screen.getByLabelText('Menge'), '1');
    await userEvent.type(screen.getByLabelText('Einzelpreis netto'), '100');
    await userEvent.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await screen.findByText(/Keine Verbindung zum Server/);
    await kundeWaehlen(userEvent.setup(), 'Gemeinde Neudorf');
    await userEvent.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalledTimes(2));
    const [eins, zwei] = createQuote.mock.calls;
    expect(eins[1]).toMatchObject({ customerId: 'k3', quoteNumber: 'AN-2026-0001' });
    expect(zwei[1]).toMatchObject({ customerId: 'k1', quoteNumber: 'AN-2026-0002' });
    expect(zwei[2]).not.toBe(eins[2]);
  });
});

/* BESONDERE BEDINGUNGEN (A-8): die Vorgabe des Betriebs, je Angebot änderbar. */
describe('Bedingungen am Angebot (A-8)', () => {
  afterEach(() => { delete authWert.company.angebotBedingungen; });

  it('ein neues Angebot beginnt mit der Vorgabe des Betriebs', async () => {
    authWert.company.angebotBedingungen = 'Stemmarbeiten bauseits.';
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    expect(screen.getByLabelText('Bedingungen')).toHaveValue('Stemmarbeiten bauseits.');
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Therme');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect(createQuote.mock.calls[0][1]).toMatchObject({ bedingungen: 'Stemmarbeiten bauseits.' });
  });

  it('ein Entwurf zeigt seine eigenen; geleert wird gelöscht', async () => {
    authWert.company.angebotBedingungen = 'Stemmarbeiten bauseits.';
    entwurfNr8({ bedingungen: 'Gerüst bauseits.' });
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: /^Angebot \S+ bearbeiten$/ }));
    const feld = screen.getByLabelText('Bedingungen');
    expect(feld).toHaveValue('Gerüst bauseits.');
    await userEvent.click(screen.getByRole('button', { name: 'Aus den Einstellungen übernehmen' }));
    expect(feld).toHaveValue('Stemmarbeiten bauseits.');
    await userEvent.clear(feld);
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateQuote).toHaveBeenCalled());
    expect((updateQuote.mock.calls[0] as [string, Quote])[1].bedingungen).toBeNull();
  });

  it('bleibt gleich: ohne Vorgabe und ohne Eingabe trägt das neue Angebot keine', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    await kundeWaehlen(nutzer, 'Gemeinde Neudorf');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Therme');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.click(screen.getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(createQuote).toHaveBeenCalled());
    expect(createQuote.mock.calls[0][1]).not.toHaveProperty('bedingungen');
  });
});

describe('Angebot schreiben am Schreibtisch (D2-I4)', () => {
  const vorher = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: /min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => { window.matchMedia = vorher; });

  it('rechts stehen die Positionen und Summen, wie der Kunde sie sieht — und laufen mit', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    const rechts = screen.getByRole('complementary', { name: 'So sieht es der Kunde' });
    expect(within(rechts).queryByRole('table')).toBeNull();
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Therme');
    await nutzer.type(screen.getByLabelText('Menge'), '2');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '500');
    const summe = within(rechts).getByText('Brutto').closest('tr')!;
    expect(summe).toHaveTextContent(/€\s1\s200,00/);
    // Die Summen stehen einmal da, nicht zusätzlich links.
    expect(screen.getAllByText('Brutto')).toHaveLength(1);
  });
});

describe('Bis zur Schreibtischbreite', () => {
  it('Summen als Tabelle, die Bruttozeile erst mit einem Betrag klebend (D2-P7)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await formOeffnen();
    const brutto = screen.getByText('Brutto').parentElement!;
    expect(brutto).not.toHaveAttribute('data-klebt');
    await nutzer.type(screen.getByLabelText('Bezeichnung'), 'Therme');
    await nutzer.type(screen.getByLabelText('Menge'), '1');
    await nutzer.type(screen.getByLabelText('Einzelpreis netto'), '1000');
    expect(brutto).toHaveAttribute('data-klebt');
    expect(brutto).toHaveTextContent(/€\s1\s200,00/);
    expect(screen.getByText('USt. 20%').nextElementSibling).toHaveTextContent(/€\s200,00/);
  });
});

describe('Was die Angebotszeile sagt (Paket 18)', () => {
  it('„vom Kunden widerrufen“, solange die Annahme noch steht (§ 13a FAGG)', async () => {
    entwurfNr8({ status: 'Angenommen' });
    entwurfNr8({ id: 'q9', quoteNumber: 'AN-2026-0009', status: 'Angenommen' });
    annahmeRpc.mockResolvedValue({ data: [{ link: 'l1', angebot: 'q8', nummer: 'AN-2026-0008', kunde: 'x', widerrufen_am: '2026-12-01T10:00:00Z' }] as unknown as string, error: null });
    render(<MemoryRouter initialEntries={['/quotes?ansicht=erledigt']}><ToastProvider><QuotesView /></ToastProvider></MemoryRouter>);
    const wort = await screen.findByText('Vom Kunden widerrufen');
    expect(wort.closest('li')).toHaveTextContent('AN-2026-0008');
    expect(screen.getAllByText('Vom Kunden widerrufen')).toHaveLength(1);
  });

  it('keine „0 h kalkuliert“; mit Stunden steht es da', async () => {
    entwurfNr8();
    entwurfNr8({ id: 'q9', quoteNumber: 'AN-2026-0009', kalkulierteStunden: 6 });
    zeichne();
    await screen.findByText('AN-2026-0009');
    expect(screen.queryByText(/\b0 h kalkuliert/)).toBeNull();
    expect(screen.getByText(/6 h kalkuliert/)).toBeInTheDocument();
  });

  it('unter „Erledigt“ führt ein Verweis zum Papierkorb, unter „Offen“ nicht (D2-C14)', async () => {
    entwurfNr8({ status: 'Angenommen' });
    render(<MemoryRouter initialEntries={['/quotes?ansicht=erledigt']}><ToastProvider><QuotesView /></ToastProvider></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Papierkorb' })).toHaveAttribute('href', '/settings/papierkorb');
    await userEvent.click(screen.getByRole('button', { name: /^Offen/ }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Papierkorb' })).toBeNull());
  });
});
