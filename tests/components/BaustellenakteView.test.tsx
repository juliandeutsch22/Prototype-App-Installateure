import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { localDateStr } from '@/lib/time';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Project, AppUser, Customer } from '@/types';
import { kundeWaehlen } from './kundenAuswahl';

/**
 * Die Baustellenakte.
 *
 * WAS SIE ABLÖST. Die Baustelle hatte keine eigene Seite: bearbeitet wurde
 * sie in einem Formular über der Liste, ihre Stundenauswertung klappte IN der
 * Listenzeile auf. Wer etwas ändern wollte, sprang nach oben, tippte, und
 * suchte die Baustelle danach in der Liste wieder.
 *
 * Geprüft werden beide Darstellungen — Formular und Nur-Lesen —, weil an der
 * zweiten die grössere Hälfte der Belegschaft hängt.
 */

/** Der Stand, den die Akte beim Speichern mitschickt (A-2, E-F14). */
const STAND = 1_790_000_000_000;

const BAUSTELLE: Project & { id: string } = {
  id: 'b1',
  updatedAt: STAND,
  companyId: 'perl',
  projectNumber: '2026-101',
  customerId: 'k1',
  customerName: 'Hausverwaltung Nord',
  address: 'Ringstraße 3, 2700 Wiener Neustadt',
  status: 'Aktiv',
  billingMode: 'Pauschal',
  estimatedHours: 40,
  description: 'Steigleitung tauschen.\nBad im ersten Stock.',
  startDate: '2026-03-02',
  endDate: '2026-04-30',
  contactName: 'Frau Wagner',
  contactPhone: '0664 1234567',
  assignedEmployees: ['u1', 'u2'],
  projectManagers: ['u9'],
};

const BELEGSCHAFT: AppUser[] = [
  { id: 'u1', uid: 'u1', name: 'Anton Meier', email: 'a@perl.at', role: 'Mitarbeiter', companyId: 'perl', active: true },
  { id: 'u2', uid: 'u2', name: 'Berta Klein', email: 'b@perl.at', role: 'Mitarbeiter', companyId: 'perl', active: true },
  { id: 'u9', uid: 'u9', name: 'Clara Leiter', email: 'c@perl.at', role: 'Projektleiter', companyId: 'perl', active: true },
];

const KUNDEN: (Customer & { id: string })[] = [
  { id: 'k1', companyId: 'perl', name: 'Hausverwaltung Nord' },
  { id: 'k2', companyId: 'perl', name: 'Bäckerei Süd', address: 'Marktplatz 7, 2700 Wiener Neustadt' },
];

let baustellen: (Project & { id: string })[] = [BAUSTELLE];
let belegschaft: AppUser[] = BELEGSCHAFT;
let nebenladenScheitert = false;
/** Hält die Belegschaft zurück, bis die Prüfung sie freigibt (11.10.2026). */
let belegschaftWarten: Promise<void> | null = null;

const listProjectsByIds = vi.fn(async () => baustellen);
const updateProject = vi.fn(async () => undefined);
/** Hinterlässt wie die Datenbank einen neuen Stand. */
const baustelleUmnummern = vi.fn<(a0: string, a1: string, a2?: number) => Promise<number | undefined>>(async () => STAND + 3);

// Termine (Plan 10.4): ohne eigene Prüfung hier leer — geprüft in TermineKarte.test.tsx.
vi.mock('@/lib/db/termine', () => ({
  listTermineImZeitraum: vi.fn(async () => []),
  listTermineDerBaustelle: vi.fn(async () => []),
  listTermineDesKunden: vi.fn(async () => []),
  terminAnlegen: vi.fn(async () => 'neu'),
  terminAendern: vi.fn(async () => undefined),
  terminLoeschen: vi.fn(async () => undefined),
}));
/* Der Materialstand der Baustelle (E84) — gezählt in der Datenbank. */
const MATERIAL = { angefordert: 2, abholbereit: 1, abgeholt: 4, zurueck: 1, zuletzt: '2026-10-05T08:00:00Z', scheineMitMaterial: 2, positionen: 5 };
let materialstand: typeof MATERIAL | null | 'fehler' = MATERIAL;
const baustelleMaterialstand = vi.fn(async () => {
  if (materialstand === 'fehler') throw new Error('nicht geladen');
  return materialstand;
});
vi.mock('@/lib/db/projects', () => ({
  baustelleMaterialstand: () => baustelleMaterialstand(),
  listProjectsByIds: () => listProjectsByIds(),
  // Das Rechnungsfenster schlägt Baustelle und Kunde nach (D3-C13).
  listProjectsByNumbers: async () => [],
  listLeistungsumfang: (ids: string[]) => listLeistungsumfang(ids),
  updateProject: (...a: unknown[]) => updateProject(...(a as [])),
  baustelleVerwendung: async () => verwendung,
  deleteProject: async (id: string) => { geloeschteBaustelle(id); },
  baustelleUmnummern: (id: string, neu: string, stand?: number) => baustelleUmnummern(id, neu, stand),
  // A11: der geführte Abschluss.
  baustelleAbschlussLage: async () => ({
    status: 'Aktiv', kommendeEinsaetze: 0, naechsterEinsatz: null, scheinEntwuerfe: 0, offeneAnforderungen: 0,
    unverrechneteScheine: 0, unverrechneteMinuten: 0, unverrechnetesMaterial: 0, offeneRechnungen: 0,
  }),
  baustelleAbschliessen: async (id: string) => { abgeschlossenAkte(id); return {}; },
}));
const abgeschlossenAkte = vi.fn();
/** Was an der Baustelle hängt (`baustelle_verwendung`, D2-B7) — ab Werk nichts. */
const NICHTS_DARAN = {
  zeitbuchungen: 0, einsaetze: 0, scheine: 0, rechnungen: 0, anforderungen: 0, ruestlisten: 0,
  dokumente: 0, termine: 0, nachrichten: 0, angebote: [] as { id: string; nummer: string; status: string }[],
};
let verwendung = NICHTS_DARAN;
const geloeschteBaustelle = vi.fn();
/** A-10: der vereinbarte Umfang ohne Preise — nur für Rollen, die die Angebote nicht lesen. */
const listLeistungsumfang = vi.fn(async (ids: string[]): Promise<unknown[]> => { void ids; return []; });
vi.mock('@/lib/db/users', () => ({
  listUsers: async () => {
    if (belegschaftWarten) await belegschaftWarten;
    if (nebenladenScheitert) throw new Error('kaputt');
    return belegschaft;
  },
}));
vi.mock('@/lib/db/customers', async () => (await import('./kundenAuswahl')).kundenAttrappe(() => KUNDEN));

/** Pläne an der Baustelle. */
type Plan = { id: string; projectId: string; pfad: string; dateiname: string; mime: string; bytes: number };
let plaene: Plan[] = [];
const hochgeladen: File[] = [];
const geloescht: string[] = [];
vi.mock('@/lib/db/baustellenDokumente', async () => {
  const echt = await vi.importActual<typeof import('@/lib/db/pg/baustellenDokumente')>(
    '@/lib/db/pg/baustellenDokumente',
  );
  return {
    listDokumente: vi.fn(async () => plaene),
    dokumentAdresse: vi.fn(async (d: Plan) => `https://speicher/${d.pfad}`),
    dokumentBild: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
    dokumentHochladen: vi.fn(async (_c: string, projectId: string, datei: File) => {
      hochgeladen.push(datei);
      const neu = { id: `d${hochgeladen.length}`, projectId, pfad: `baustellen/perl/${projectId}/${hochgeladen.length}.pdf`, dateiname: datei.name, mime: 'application/pdf', bytes: datei.size };
      plaene = [neu, ...plaene];
      return neu;
    }),
    dokumentLoeschen: vi.fn(async (d: Plan) => {
      geloescht.push(d.id);
      plaene = plaene.filter((x) => x.id !== d.id);
      return { dateiBlieb: false };
    }),
    // Die Prüfung der Datei ist die echte — sie ist Teil dessen, was hier gilt.
    dateiPruefen: echt.dateiPruefen,
    GUELTIG_SEKUNDEN: 3600,
  };
});

/** Angebote zur Baustelle — gesucht über ihre Kennung. */
let angebote: { id: string; quoteNumber: string; status?: string; totalNetto?: number; quoteDate?: string; nachtrag?: boolean; positions?: unknown[] }[] = [];
let angeboteScheitern = false;
const listQuotesForProject = vi.fn<(a0: string, a1: string) => Promise<typeof angebote>>(async () => {
  if (angeboteScheitern) throw new Error('kaputt');
  return angebote;
});
/*
  DIE HANDWERKSSCHEINE DER BAUSTELLE (09.10.2026): über die bestehende Abfrage
  der Baustelle; „verrechnet“ über die bestehende Abfrage der Rechnungen.
*/
const SCHEIN = (id: string, p: Record<string, unknown> = {}) => ({
  id, companyId: 'perl', projectNumber: '2026-101', customerName: 'Familie Huber', datum: '2026-10-05',
  status: 'Unterschrieben', abrechnung: 'Regie', zeiten: [{ mitarbeiter: 'Max', minuten: 240 }], material: [],
  erstelltVonUid: 'm1', erstelltVonName: 'Max Monteur', unterschriften: { kunde: { name: 'Frau Huber' } }, ...p,
});
let scheine: ReturnType<typeof SCHEIN>[] = [];
let aufRechnung: string[] = [];
const listWorkSheetsForProject = vi.fn(async (_c: string, _p: string, max?: number) => scheine.slice(0, max ?? scheine.length));
const scheineAufRechnung = vi.fn(async (_c: string, ids: string[]) => ids.filter((i) => aufRechnung.includes(i)));
vi.mock('@/lib/db/workSheets', () => ({
  listWorkSheetsForProject: (c: string, p: string, max?: number) => listWorkSheetsForProject(c, p, max),
}));
/* Die Rechnungen der Baustelle (E84). */
const RECHNUNG = (id: string, p: Record<string, unknown> = {}) => ({
  id, companyId: 'perl', invoiceNumber: `RE-2026-${id}`, invoiceDate: '2026-10-10', projectNumber: '2026-101',
  paymentStatus: 'Offen', totalNetto: 1000, totalBrutto: 1200, bezahltBetrag: 0, ...p,
});
let rechnungen: ReturnType<typeof RECHNUNG>[] = [];
const listInvoiceKoepfeForProject = vi.fn(async () => rechnungen);
/** L-3: die ganze Rechnung holt erst das Fenster. */
const listInvoicesByIds = vi.fn<(c: string, ids: string[]) => Promise<unknown[]>>(async (_c, ids) =>
  rechnungen.filter((r) => ids.includes(r.id)).map((r) => ({ ...r, positions: [{ label: 'Therme tauschen', qty: 1, unit: 'Stk', unitPrice: 1000, netto: 1000 }] })));
/** Mahnungen des Rechnungsfensters (Paket 24, G-7/G-8) — ab Werk keine. */
const listMahnungenZurRechnung = vi.fn<() => Promise<unknown[]>>(async () => []);
vi.mock('@/lib/db/invoices', () => ({
  scheineAufRechnung: (c: string, ids: string[]) => scheineAufRechnung(c, ids),
  listInvoiceKoepfeForProject: () => listInvoiceKoepfeForProject(),
  listInvoicesByIds: (c: string, ids: string[]) => listInvoicesByIds(c, ids),
  listMahnungenZurRechnung: () => listMahnungenZurRechnung(),
  rueckgabenNachRechnung: async () => [],
}));

/*
  DIE ANGENOMMENEN VOLLSTÄNDIG (A-4): ohne eigene Liste die angenommenen aus
  `angebote` — wie die Datenbank sie fände; `nurAngenommene` stellt den Fall
  nach, dass das Hauptangebot nicht unter den jüngsten der Karte steht.
*/
let nurAngenommene: typeof angebote | null = null;
const listAngenommeneFuerProjekt = vi.fn<(a0: string, a1: string) => Promise<typeof angebote>>(async () => {
  if (angeboteScheitern) throw new Error('kaputt');
  return nurAngenommene ?? angebote.filter((q) => q.status === 'Angenommen');
});
vi.mock('@/lib/db/quotes', () => ({
  ANGEBOTE_JE_BAUSTELLE: 20,
  listQuotesForProject: (c: string, p: string) => listQuotesForProject(c, p),
  listAngenommeneFuerProjekt: (c: string, p: string) => listAngenommeneFuerProjekt(c, p),
}));

/* Der Auftragseingang, aus dem die Baustelle entstand (M02b) — ab Werk keiner. */
let ausEingang: { id: string; nummer: string } | null = null;
const getEingangZu = vi.fn<(c: string, z: { projectId: string } | { quoteId: string }) => Promise<typeof ausEingang>>(
  async (_c, z) => ('quoteId' in z ? ausEingangUeberAngebot : ausEingang));
/** A8: der Eingang hängt am Angebot, aus dem die Baustelle entstand. */
let ausEingangUeberAngebot: { id: string; nummer: string } | null = null;
vi.mock('@/lib/db/auftragseingaenge', () => ({
  getEingangZu: (c: string, z: { projectId: string } | { quoteId: string }) => getEingangZu(c, z),
}));

/*
  DIE EINSÄTZE DER BAUSTELLE (E83). Ab Werk war schon jemand dort — sonst
  hieße die Hauptaktion „Einsatz planen“, und jeder Test, der „Schein
  schreiben“ erwartet, prüfte etwas anderes.
*/
const EINSATZ = { id: 'a1', companyId: 'perl', projectNumber: '2026-101', userId: 'm1', date: '2026-10-05' };
let einsaetze: { kommend: typeof EINSATZ[]; vorher: typeof EINSATZ[] } | 'fehler' = { kommend: [], vorher: [EINSATZ] };
vi.mock('@/lib/db/assignments', () => ({
  einsaetzeDerBaustelle: vi.fn(async () => {
    if (einsaetze === 'fehler') throw new Error('nicht geladen');
    return einsaetze;
  }),
}));

/* Der Thread der Baustelle (M10/B09): noch keine Nachricht. */
vi.mock('@/lib/db/nachrichten', () => ({
  baustelleStand: vi.fn(async () => ({ kanal: null, anzahl: 0, zuletzt: null, ungelesen: 0, folgt: false })),
  kanalBaustelle: vi.fn(async () => 'k1'),
}));

/*
  Die Stundenauswertung hat einen eigenen Ansichtstest. Hier steht sie als
  Platzhalter: geprüft wird, DASS die Akte sie zeigt, nicht was sie rechnet.
*/
vi.mock('@/features/projects/BaustellenUebersicht', () => ({
  default: () => <p>Stundenauswertung</p>,
}));

let modulAn = true;
vi.mock('@/lib/useModule', () => ({ useModul: () => modulAn }));

let rolle: 'Geschäftsführung' | 'Verwaltung' = 'Geschäftsführung';
const NUTZER = () => ({
  uid: 'chef',
  email: 'chefin@perl.at',
  name: 'Julian Deutsch',
  role: rolle,
  companyId: 'perl',
  docId: 'chef',
});
let nutzer = NUTZER();
let firma: { id: string; modules?: Record<string, boolean> } | undefined;
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: nutzer, company: firma }) }));

const { default: BaustellenakteView } = await import('@/features/projects/BaustellenakteView');
const { listTermineDerBaustelle } = await import('@/lib/db/termine');
const { zwischenspeicherFuer } = await import('@/lib/liveSpeicher');

function zeige(id = 'b1') {
  return render(
    <MemoryRouter initialEntries={[`/admin-projects/${id}`]}>
      <ToastProvider>
        <Routes>
          <Route path="/admin-projects/:id" element={<BaustellenakteView />} />
          <Route path="/admin-projects" element={<p>Liste der Baustellen</p>} />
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
  baustellen = [BAUSTELLE];
  verwendung = NICHTS_DARAN;
  geloeschteBaustelle.mockClear();
  einsaetze = { kommend: [], vorher: [EINSATZ] };
  materialstand = MATERIAL;
  baustelleMaterialstand.mockClear();
  rechnungen = [];
  listInvoiceKoepfeForProject.mockClear();
  belegschaft = BELEGSCHAFT;
  nebenladenScheitert = false;
  belegschaftWarten = null;
  scheine = [];
  aufRechnung = [];
  listWorkSheetsForProject.mockClear();
  scheineAufRechnung.mockClear();
  modulAn = true;
  rolle = 'Geschäftsführung';
  nutzer = NUTZER();
  listProjectsByIds.mockClear();
  updateProject.mockClear();
  baustelleUmnummern.mockClear();
  angebote = [];
  angeboteScheitern = false;
  plaene = [];
  hochgeladen.length = 0;
  geloescht.length = 0;
  listQuotesForProject.mockClear();
  listAngenommeneFuerProjekt.mockClear();
  nurAngenommene = null;
  ausEingang = null;
  ausEingangUeberAngebot = null;
  firma = undefined;
  getEingangZu.mockClear();
});

/** Handy-Breite für `useAmHandy` — jsdom kennt ohne Hilfe nur die breite Ansicht. */
async function amHandy(pruefung: () => Promise<void>) {
  const vorher = window.matchMedia;
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  try { await pruefung(); } finally { window.matchMedia = vorher; }
}

/*
  DIE AKTE AM HANDY (V11, zweite Runde): Weg und Stunden, dann je Bereich eine
  Zeile mit Zahl. Gegenprobe ist die letzte Prüfung: breit bleiben die Blätter.
*/
describe('Die Bereiche der Akte am Handy', () => {
  const bereiche = async () => {
    await waitFor(() => expect(document.querySelector('.akte-sprung')).not.toBeNull());
    return document.querySelector('.akte-sprung') as HTMLElement;
  };
  const zeileVon = (karte: HTMLElement, name: string) => within(karte).getByText(name).closest('li')!;

  it('Weg und Stunden zuerst, dann die Bereiche mit Zahl, dann die Angaben', async () => amHandy(async () => {
    scheine = [SCHEIN('s1'), SCHEIN('s2')];
    aufRechnung = ['s2'];
    rechnungen = [RECHNUNG('1', { dueDate: '2020-01-01' })];
    zeige();
    const karte = await bereiche();
    await waitFor(() => expect(zeileVon(karte, 'Scheine')).toHaveTextContent('1 noch zu verrechnen2'));
    expect(within(karte).getByRole('link', { name: /Scheine/ })).toHaveAttribute('href', expect.stringContaining('bereich=dokumente'));
    await waitFor(() => expect(zeileVon(karte, 'Rechnungen')).toHaveTextContent(/€\s1\s200,00 überfällig1/));
    await waitFor(() => expect(zeileVon(karte, 'Material')).toHaveTextContent('2 offen'));
    const reihe = [screen.getByRole('list', { name: 'Weg des Auftrags' }), karte, document.querySelector('.akten-angaben-handy')!];
    for (let i = 1; i < reihe.length; i++) expect(reihe[i - 1].compareDocumentPosition(reihe[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Umfang und Verlauf sind umgezogen, nicht verschwunden.
    expect(within(document.querySelector('.akten-angaben-handy') as HTMLElement).getByText(/Steigleitung tauschen/)).toBeInTheDocument();
    // Was in einem Reiter liegt, steht nicht noch einmal als Blatt darunter.
    expect(screen.queryByRole('heading', { name: 'Jüngste Handwerksscheine' })).toBeNull();
  }));

  it('die Nachrichten stehen am Handy zuletzt, ihr Knopf im Kopf der Karte (D2-I10, D2-A19)', async () => amHandy(async () => {
    rechnungen = [RECHNUNG('1', { dueDate: '2020-01-01' })];
    zeige();
    await bereiche();
    const danach = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const nachrichten = screen.getByRole('heading', { name: 'Nachrichten' });
    expect(danach(await screen.findByRole('heading', { name: 'Rechnungen' }), nachrichten)).toBe(true);
    expect(danach(await screen.findByRole('heading', { name: 'Material' }), nachrichten)).toBe(true);
    const knopf = await screen.findByRole('button', { name: 'Nachricht schreiben' });
    expect(knopf.closest('.karte-kopf')).toBe(nachrichten.closest('.karte-kopf'));
    expect(knopf.closest('.karte-kopf')).not.toBeNull();
  }));

  it('ein leerer Bereich ist eine Zeile mit seiner Aktion — ohne Null und ohne eigenes Blatt', async () => amHandy(async () => {
    einsaetze = { kommend: [], vorher: [] };
    zeige();
    const karte = await bereiche();
    await waitFor(() => expect(zeileVon(karte, 'Scheine')).toHaveTextContent('noch keinerSchreiben'));
    expect(within(karte).getByRole('link', { name: /Scheine/ })).toHaveAttribute('href', '/worksheet?projekt=2026-101');
    await waitFor(() => expect(zeileVon(karte, 'Angebote')).toHaveTextContent('keinesNachtrag anlegen'));
    await waitFor(() => expect(zeileVon(karte, 'Einsätze und Termine')).toHaveTextContent('noch nichts geplantPlanen'));
    await waitFor(() => expect(zeileVon(karte, 'Pläne und Dokumente')).toHaveTextContent('noch keineHinzufügen'));
    expect(screen.queryByRole('heading', { name: 'Angebote' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Rechnungen' })).toBeNull();
  }));

  it('kam ein Bereich nicht, steht „nicht geladen“ da — nie „keiner“', async () => amHandy(async () => {
    einsaetze = 'fehler';
    angeboteScheitern = true;
    listInvoiceKoepfeForProject.mockRejectedValueOnce(new Error('weg'));
    zeige();
    const karte = await bereiche();
    for (const name of ['Einsätze und Termine', 'Angebote', 'Rechnungen']) {
      await waitFor(() => expect(zeileVon(karte, name)).toHaveTextContent('nicht geladen'));
    }
  }));

  it('die Verwaltung sieht nur ihre Bereiche: keine Rechnungen, keine Angebote', async () => amHandy(async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    zeige();
    const karte = await bereiche();
    expect(within(karte).queryByText('Rechnungen')).toBeNull();
    expect(within(karte).queryByText('Angebote')).toBeNull();
    expect(within(karte).queryByText('Hinzufügen')).toBeNull();
  }));

  it('Gegenprobe: ab dem Tablet keine Sprungzeilen, die Blätter bleiben', async () => {
    zeige();
    expect(await screen.findByRole('heading', { name: 'Jüngste Handwerksscheine' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Angebote' })).toBeInTheDocument();
    expect(document.querySelector('.akte-sprung')).toBeNull();
  });
});

describe('Die Stammdaten für alle, die nur lesen', () => {
  beforeEach(() => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
  });

  it('zeigt die Angaben, ohne ein einziges Eingabefeld', async () => {
    zeige();
    expect(await screen.findByText('2026-101')).toBeInTheDocument();
    // Die Abrechnung steht seit der Planlinie im Schriftfeld des Kopfes (B1), nicht mehr in den Angaben.
    const kopf = document.querySelector('.akten-kopf') as HTMLElement;
    expect(within(kopf).getByText('Abrechnung').closest('.schriftfeld')).toHaveTextContent('Pauschal');
    // E99: das Stundenbudget steht nur noch in seiner Maßlinie (Stundenauswertung), nicht zusätzlich als Angabe.
    expect(await screen.findByText('Stundenauswertung')).toBeInTheDocument();
    expect(screen.queryAllByText('Stundenbudget').filter((e) => e.tagName === 'DT')).toHaveLength(0);
    expect(screen.queryByLabelText(/Projektnummer/)).not.toBeInTheDocument();
  });

  it('beim Einheitspreis steht „nach Aufmaß“ in der Zeile darunter, nicht im Wert (Auftrag 03.11.2026)', async () => {
    // Im Wert lief „Einheitspreis nach Aufmaß“ in jeder Breite über die Feldlinie ins Nachbarfeld.
    baustellen = [{ ...BAUSTELLE, billingMode: 'Einheitspreis' }];
    zeige();
    expect(await screen.findByText('2026-101')).toBeInTheDocument();
    const feld = within(document.querySelector('.akten-kopf') as HTMLElement).getByText('Abrechnung').closest('.lage-punkt') as HTMLElement;
    expect(feld.querySelector('.lage-wert')).toHaveTextContent(/^Einheitspreis$/);
    expect(feld.querySelector('.lage-zusatz')).toHaveTextContent(/^nach Aufmaß$/);
  });
  it('sagt bei einer leeren Angabe, dass sie nicht hinterlegt ist', async () => {
    /*
      Die Zeile wegzulassen wäre bequemer und falsch: eine Akte ohne
      Ansprechpartner sähe dann genauso aus wie eine, in der das Feld gar
      nicht vorgesehen ist — und niemand käme auf die Idee, ihn nachzutragen.
    */
    baustellen = [{ ...BAUSTELLE, contactName: undefined }];
    zeige();
    expect(await screen.findByText('Ansprechpartner vor Ort')).toBeInTheDocument();
    expect(angabe('Ansprechpartner vor Ort')).toHaveTextContent('nicht hinterlegt');
  });

  it('zeigt die Beschreibung mit ihren Zeilenumbrüchen', async () => {
    zeige();
    const text = await screen.findByText(/Steigleitung tauschen/);
    expect(text).toHaveClass('whitespace-pre-line');
  });

  it('nennt das Team beim Namen und nicht bei der Kennung', async () => {
    /*
      DER FEHLER, DEN DIESE PRÜFUNG GEFUNDEN HAT. Die Belegschaft wurde
      zuerst nur für die Auswahlfelder geladen — also nur für die, die
      ändern dürfen. Im Nur-Lesen-Fall stand im Team deshalb `u1, u2`. An
      der Baustelle steht, WER dort arbeitet; eine Kennung beantwortet das
      nicht.
    */
    zeige();
    expect(await screen.findByRole('heading', { name: 'Team und Leitung' })).toBeInTheDocument();
    expect(angabe('Team')).toHaveTextContent('Anton Meier, Berta Klein');
    expect(angabe('Projektleitung')).toHaveTextContent('Clara Leiter');
  });

  it('sagt es, wenn die Belegschaft nicht lädt', async () => {
    nebenladenScheitert = true;
    zeige();
    expect(await screen.findByText(/Belegschaft/)).toBeInTheDocument();
  });
});

describe('Die Stammdaten für alle, die ändern dürfen', () => {
  it('zeigt dieselben Angaben als Felder', async () => {
    zeige();
    await bearbeite();
    expect(await screen.findByLabelText(/Projektnummer/)).toHaveValue('2026-101');
    expect(screen.getByLabelText(/Baustellenadresse/)).toHaveValue(
      'Ringstraße 3, 2700 Wiener Neustadt',
    );
    expect(screen.getByLabelText(/Abrechnung/)).toHaveValue('Pauschal');
    expect(screen.getByLabelText(/Stundenbudget/)).toHaveValue('40');
  });

  it('zeigt die Speicherleiste erst, wenn sich wirklich etwas geändert hat', async () => {
    /*
      Ein dauerhaft sichtbarer Speichern-Knopf lädt zum Speichern ohne
      Änderung ein. Jeder dieser Schreibvorgänge geht auf die Baustelle —
      und die Einsatzplanung hängt daran.
    */
    zeige();
    await bearbeite();
    await screen.findByLabelText(/Projektnummer/);
    expect(screen.queryByText('Nicht gespeicherte Änderungen')).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Baustellenadresse/), '!');
    expect(await screen.findByText('Nicht gespeicherte Änderungen')).toBeInTheDocument();
  });

  it('nimmt die Änderung mit, nicht nur die Anzeige', async () => {
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Ansprechpartner vor Ort/);
    await userEvent.clear(feld);
    await userEvent.type(feld, 'Herr Huber');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(updateProject).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ contactName: 'Herr Huber' }),
      STAND,
    );
  });

  it('macht aus einem geleerten Stundenbudget kein Budget von null — und leert es wirklich', async () => {
    /*
      `Number('')` ist `0`, und `0` hiesse „null Stunden kalkuliert" — die
      Ampel der Projektauswertung stünde ab da auf Rot. „Kein Budget" ist
      etwas anderes.

      Bis 09.11.2026 erwartete diese Prüfung `undefined` — und schrieb damit
      den Fehler fest: `undefined` heißt beim Ändern „nicht mitgeschickt“,
      die Datenbank behielt die 40 h, und die Akte meldete trotzdem
      „gespeichert“. `null` heißt „leeren“ (`tests/unit/baustelleAendern.test.ts`).
    */
    zeige();
    await bearbeite();
    await userEvent.clear(await screen.findByLabelText(/Stundenbudget/));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(updateProject).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ estimatedHours: null }),
      STAND,
    );
  });

  it('stellt die Abrechnung wirklich auf „nicht festgelegt“ zurück (09.11.2026)', async () => {
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText(/Abrechnung/), '');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(updateProject).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ billingMode: null }),
      STAND,
    );
  });

  it('schickt nur das geänderte Feld — Budget und Abrechnung bleiben, wie sie sind (A-2)', async () => {
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByLabelText(/Baustellenadresse/), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(updateProject).toHaveBeenCalledWith(
      'b1',
      { address: 'Ringstraße 3, 2700 Wiener Neustadt!' },
      STAND,
    );
  });

  it('speichert die Bezeichnung (G4)', async () => {
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByLabelText(/Bezeichnung/), 'Bad 2. OG');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(updateProject).toHaveBeenCalledWith('b1', { bezeichnung: 'Bad 2. OG' }, STAND),
    );
  });

  it('schlägt beim Kundenwechsel dessen Anschrift nur vor, wenn das Feld leer ist (G5)', async () => {
    zeige();
    await bearbeite();
    const adresse = await screen.findByLabelText(/Baustellenadresse/);
    // Gegenprobe zuerst: eine eigene Baustellenadresse bleibt stehen.
    await kundeWaehlen(userEvent.setup(), KUNDEN.find((k) => k.id === 'k2')!.name);
    expect(adresse).toHaveValue('Ringstraße 3, 2700 Wiener Neustadt');
    // Geleert und neu gewählt: jetzt kommt der Vorschlag.
    await userEvent.clear(adresse);
    await kundeWaehlen(userEvent.setup(), KUNDEN.find((k) => k.id === 'k1')!.name);
    await kundeWaehlen(userEvent.setup(), KUNDEN.find((k) => k.id === 'k2')!.name);
    expect(adresse).toHaveValue('Marktplatz 7, 2700 Wiener Neustadt');
    expect(screen.getByText(/Vom Kunden übernommen/)).toBeInTheDocument();
  });

  it('speichert kein Ende vor dem Beginn (Testbericht 30.09.2026, M13)', async () => {
    zeige();
    await bearbeite();
    const beginn = await screen.findByLabelText('Beginn');
    await userEvent.clear(beginn);
    await userEvent.type(beginn, '2026-10-05');
    const ende = screen.getByLabelText('Ende (geplant)');
    await userEvent.clear(ende);
    await userEvent.type(ende, '2026-10-01');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText(/liegt vor dem Beginn/)).toBeInTheDocument();
    expect(updateProject).not.toHaveBeenCalled();
  });

  it('schreibt die Abrechnungsart, die vorher nirgends änderbar war', async () => {
    /*
      Der Handwerksschein LIEST `billingMode` — auf einer Regiebaustelle sind
      die bestätigten Stunden die Rechnungsgrundlage, auf einer
      Pauschalbaustelle belegt derselbe Schein nur, DASS gearbeitet wurde.
      Geschrieben wurde die Angabe bisher nur beim Umwandeln eines Angebots;
      wer sie korrigieren musste, konnte es nicht.
    */
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText(/Abrechnung/), 'Regie');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(updateProject).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ billingMode: 'Regie' }),
      STAND,
    );
  });

  it('nimmt beim Kundenwechsel den Namen mit', async () => {
    // Der Name steht als Kopie auf der Baustelle, damit die Listen ihn zeigen
    // können, ohne den Kundenstamm zu laden. Bliebe er stehen, zeigte die
    // Liste den alten Kunden zu einer Baustelle, die einem anderen gehört.
    zeige();
    await bearbeite();
    await kundeWaehlen(userEvent.setup(), KUNDEN.find((k) => k.id === 'k2')!.name);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(updateProject).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ customerId: 'k2', customerName: 'Bäckerei Süd' }),
      STAND,
    );
  });

  it('speichert nicht ohne Projektnummer', async () => {
    zeige();
    await bearbeite();
    await userEvent.clear(await screen.findByLabelText(/Projektnummer/));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(updateProject).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Ohne Projektnummer/);
  });

  it('ändert die Nummer über den eigenen Weg — erst nach Rückfrage', async () => {
    /*
      An der Nummer hängen Buchungen, Scheine und Einsätze als Text. Über
      `updateProject` gewechselt, blieben sie auf der alten stehen — die
      Baustelle zeigte danach null Stunden. So war es bis zum 23.09.
    */
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Projektnummer/);
    await userEvent.clear(feld);
    await userEvent.type(feld, '2026-110');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText(/Aus 2026-101 wird 2026-110/)).toBeInTheDocument();
    expect(baustelleUmnummern).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Nummer ändern' }));

    await vi.waitFor(() => expect(baustelleUmnummern).toHaveBeenCalledWith('b1', '2026-110', STAND));
    await vi.waitFor(() => expect(updateProject).toHaveBeenCalled());
    // Die Nummer geht NICHT noch einmal über den gewöhnlichen Weg.
    expect((updateProject.mock.calls[0] as unknown[])[1]).not.toHaveProperty('projectNumber');
  });

  it('nennt den Grund, wenn die Nummer schon auf Belegen steht — und speichert dann nichts', async () => {
    baustelleUmnummern.mockRejectedValueOnce(
      new Error('Die Nummer steht schon auf Belegen und bleibt: 1 Rechnung(en)'),
    );
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Projektnummer/);
    await userEvent.clear(feld);
    await userEvent.type(feld, '2026-110');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Nummer ändern' }));

    expect(await screen.findByText(/steht schon auf Belegen und bleibt: 1 Rechnung/)).toBeInTheDocument();
    expect(updateProject).not.toHaveBeenCalled();
  });

  it('fragt bei unveränderter Nummer nicht nach', async () => {
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByLabelText(/Baustellenadresse/), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(() => expect(updateProject).toHaveBeenCalled());
    expect(baustelleUmnummern).not.toHaveBeenCalled();
    expect(screen.queryByText(/Projektnummer ändern\?/)).not.toBeInTheDocument();
  });

  it('Nummer und ein anderes Feld: erst die Nummer, dann nur das Feld (A-2)', async () => {
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Projektnummer/);
    await userEvent.clear(feld);
    await userEvent.type(feld, '2026-110');
    await userEvent.type(screen.getByLabelText(/Bezeichnung/), 'Bad');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Nummer ändern' }));
    await vi.waitFor(() => expect(updateProject).toHaveBeenCalledWith('b1', { bezeichnung: 'Bad' }, STAND + 3));
    expect(baustelleUmnummern).toHaveBeenCalledWith('b1', '2026-110', STAND);
    expect(baustelleUmnummern.mock.invocationCallOrder[0]).toBeLessThan(updateProject.mock.invocationCallOrder[0]);
  });

  it('beim Umnummern überholt: die fremde Änderung bleibt, die Nummer geht auf dem neuen Stand (A-2)', async () => {
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Projektnummer/);
    await userEvent.clear(feld);
    await userEvent.type(feld, '2026-110');
    await userEvent.type(screen.getByLabelText(/Bezeichnung/), 'Bad');
    baustelleUmnummern.mockImplementationOnce(async () => {
      baustellen = [{ ...BAUSTELLE, description: 'neu vom Büro', updatedAt: STAND + 5 }];
      throw Object.assign(new Error('Inzwischen anderswo geändert.'), { code: 'SL409' });
    });
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Nummer ändern' }));
    await vi.waitFor(() => expect(updateProject).toHaveBeenCalledWith('b1', { bezeichnung: 'Bad' }, STAND + 3));
    expect(baustelleUmnummern).toHaveBeenLastCalledWith('b1', '2026-110', STAND + 5);
    expect(updateProject).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Baustelle gespeichert — jetzt 2026-110')).toBeInTheDocument();
  });

  /** Einmal „überholt“, und beim neuerlichen Laden steht die Änderung des anderen da. */
  const inzwischenGeaendert = (fremd: Partial<Project>) => {
    updateProject.mockImplementationOnce(async () => {
      baustellen = [{ ...BAUSTELLE, ...fremd, updatedAt: STAND + 5 }];
      throw Object.assign(new Error('Inzwischen anderswo geändert.'), { code: 'SL409' });
    });
  };

  it('inzwischen anderswo dasselbe Feld geändert: fragt nach, statt still zu überschreiben (A-2, E-F14)', async () => {
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Bezeichnung/);
    await userEvent.type(feld, 'Bad');
    inzwischenGeaendert({ bezeichnung: 'Küche', description: 'neu vom Büro' });
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText('Inzwischen geändert — übernehmen?')).toBeInTheDocument();
    expect(screen.getByText(/während hier bearbeitet wurde: Bezeichnung\./)).toBeInTheDocument();
    // Bis zur Entscheidung geht nichts hinaus; die eigene Eingabe steht noch da, die andere Änderung ist geholt.
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    expect(updateProject).toHaveBeenCalledTimes(1);
    expect(feld).toHaveValue('Bad');
    expect(screen.getByLabelText(/Beschreibung/)).toHaveValue('neu vom Büro');

    await userEvent.click(screen.getByRole('button', { name: 'Meine Eingabe behalten' }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(() => expect(updateProject).toHaveBeenLastCalledWith('b1', { bezeichnung: 'Bad' }, STAND + 5));
  });

  it('„Übernehmen“ holt den anderen Stand; was sonst getippt ist, bleibt', async () => {
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByLabelText(/Bezeichnung/), 'Bad');
    await userEvent.type(screen.getByLabelText(/Baustellenadresse/), '!');
    inzwischenGeaendert({ bezeichnung: 'Küche' });
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Übernehmen' }));
    expect(screen.getByLabelText(/Bezeichnung/)).toHaveValue('Küche');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(() => expect(updateProject).toHaveBeenLastCalledWith(
      'b1', { address: 'Ringstraße 3, 2700 Wiener Neustadt!' }, STAND + 5,
    ));
  });

  it('gleich geblieben: verschiedene Felder fragen nicht — beide Änderungen bleiben stehen', async () => {
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByLabelText(/Bezeichnung/), 'Bad');
    inzwischenGeaendert({ status: 'Pausiert', estimatedHours: 60 });
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await vi.waitFor(() => expect(updateProject).toHaveBeenLastCalledWith('b1', { bezeichnung: 'Bad' }, STAND + 5));
    expect(screen.queryByText('Inzwischen geändert — übernehmen?')).toBeNull();
    expect(await screen.findByText('Baustelle gespeichert')).toBeInTheDocument();
  });

  it('verwirft die Änderung auf Wunsch wieder', async () => {
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Baustellenadresse/);
    await userEvent.type(feld, '!');
    await userEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));

    expect(feld).toHaveValue('Ringstraße 3, 2700 Wiener Neustadt');
    expect(screen.queryByText('Nicht gespeicherte Änderungen')).not.toBeInTheDocument();
  });

  it('warnt, solange keine Projektleitung zugeteilt ist', async () => {
    // Ohne Zuständige erreicht eine Eilzustellung niemanden. Das gehört
    // gesagt, nicht erst, wenn ein Monteur im Keller wartet.
    baustellen = [{ ...BAUSTELLE, projectManagers: [] }];
    zeige();
    expect(await screen.findByText(/Eilzustellung für diese Baustelle/)).toBeInTheDocument();
  });

  it('sagt es, wenn die Belegschaft nicht lädt', async () => {
    // Sonst bliebe das Team leer, und es sähe aus, als hätte der Betrieb
    // keine Monteure. Den Kundenstamm lädt die Akte seit 19.10.2026 nicht
    // mehr — die Auswahl sucht auf dem Server.
    nebenladenScheitert = true;
    zeige();
    expect(await screen.findByText(/Belegschaft/)).toBeInTheDocument();
    expect(screen.queryByText(/Kundenstamm/)).toBeNull();
  });
});

describe('Was die Akte sonst noch zeigt', () => {
  it('trägt die Stundenauswertung, die vorher in der Listenzeile aufklappte', async () => {
    zeige();
    expect(await screen.findByText('Stundenauswertung')).toBeInTheDocument();
  });

  it('verweist auf die Kundenakte: der Name als Verweis wie in der Angebotsakte (E99)', async () => {
    zeige();
    const kontext = await screen.findByRole('complementary', { name: 'Kontext der Akte' });
    expect(within(kontext).queryByText(/Zur Kundenakte/)).toBeNull();
    expect(within(kontext).getByRole('link', { name: BAUSTELLE.customerName })).toHaveAttribute(
      'href',
      '/customers/k1',
    );
  });

  it('gibt den Links unter „Weiter“ die volle Tastfläche (Prüflauf 25.09.2026, P4-09)', async () => {
    // Alleinstehende Links waren nur so hoch wie ihre Zeile (24 px).
    zeige();
    expect((await screen.findByRole('link', { name: BAUSTELLE.customerName })).className)
      .toMatch(/\bmin-h-touch\b/);
    expect((await screen.findByRole('link', { name: 'Schein schreiben' })).className).toMatch(/\bmin-h-touch\b/);
  });

  it('sagt es, wenn kein Kunde verknüpft ist, statt den Verweis wegzulassen', async () => {
    // Altbestand: die Baustelle trägt einen Kundennamen, aber keine
    // Verknüpfung. Ein fehlender Verweis sähe aus wie „gibt es nicht".
    baustellen = [{ ...BAUSTELLE, customerId: undefined }];
    zeige();
    expect(await screen.findByText(/Kein Kunde verknüpft/)).toBeInTheDocument();
  });

  it('führt zum Handwerksschein dieser Baustelle', async () => {
    zeige();
    expect(await screen.findByRole('link', { name: 'Schein schreiben' })).toHaveAttribute(
      'href',
      '/worksheet?projekt=2026-101',
    );
  });

  /*
    DIE HAUPTAKTION FOLGT DEM STAND (B5, E83): ohne Einsatz „Einsatz
    planen“, mit unterschriebenen Scheinen ohne Rechnung „Rechnung stellen“,
    sonst „Schein schreiben“ wie bisher.
  */
  it('ohne Einsatz heißt die Hauptaktion „Einsatz planen“', async () => {
    einsaetze = { kommend: [], vorher: [] };
    zeige();
    expect(await screen.findByRole('link', { name: 'Einsatz planen' })).toHaveAttribute('href', '/assignments/tag');
    expect(screen.queryByRole('link', { name: 'Schein schreiben' })).not.toBeInTheDocument();
  });

  it('mit unterschriebenem Schein ohne Rechnung heißt sie „Rechnung stellen“', async () => {
    scheine = [SCHEIN('s1')];
    zeige();
    expect(await screen.findByRole('link', { name: 'Rechnung stellen' })).toHaveAttribute('href', '/invoices?neu=2026-101');
    expect(screen.queryByRole('link', { name: 'Schein schreiben' })).not.toBeInTheDocument();
  });

  it('Gegenprobe: alles verrechnet, Einsatz da — wieder „Schein schreiben“', async () => {
    scheine = [SCHEIN('s1')];
    aufRechnung = ['s1'];
    zeige();
    expect(await screen.findByRole('link', { name: 'Schein schreiben' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Rechnung stellen|Einsatz planen/ })).not.toBeInTheDocument();
  });

  it('Gegenprobe: kamen die Einsätze nicht, ruft die Akte nicht „Einsatz planen“', async () => {
    einsaetze = 'fehler';
    zeige();
    expect(await screen.findByRole('link', { name: 'Schein schreiben' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Einsatz planen' })).not.toBeInTheDocument();
  });

  it('Gegenprobe: wer nicht abrechnen darf, bekommt „Rechnung stellen“ nicht', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    scheine = [SCHEIN('s1')];
    zeige();
    await screen.findByRole('heading', { name: 'Hausverwaltung Nord' });
    await waitFor(() => expect(listWorkSheetsForProject).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: 'Rechnung stellen' })).not.toBeInTheDocument();
  });

  it('zeigt den Schein-Verweis nicht, wenn das Modul aus ist', async () => {
    modulAn = false;
    zeige();
    await screen.findByRole('heading', { name: 'Hausverwaltung Nord' });
    expect(screen.queryByRole('link', { name: 'Schein schreiben' })).not.toBeInTheDocument();
  });

  it('unterscheidet „gibt es nicht“ von „konnte nicht laden“', async () => {
    // Wer einem alten Lesezeichen folgt, soll das erfahren und nicht auf
    // einen Ladefehler schliessen.
    baustellen = [];
    zeige();
    expect(await screen.findByText(/gibt es nicht/)).toBeInTheDocument();
  });
});

/*
  GEMELDET: in der Baustelle stand nur „Aus Angebot AN-2026-0001", und das
  Angebot war von hier aus nirgends zu erreichen.
*/
describe('Das Angebot hinter der Baustelle', () => {
  it('ist von der Akte aus verlinkt', async () => {
    angebote = [{ id: 'q7', quoteNumber: 'AN-2026-0007', quoteDate: '2026-09-01', status: 'Angenommen', totalNetto: 18400 }];
    zeige();
    // E99: als Belegzeile in der Karte „Angebote“ — Datum, Nummer, Stand, Betrag netto, Pfeil.
    const zeile = await screen.findByRole('link', { name: /^Angebot\s· 01\.09\.2026\s*AN-2026-0007/ });
    expect(zeile).toHaveAttribute('href', '/quotes/q7');
    expect(zeile).toHaveTextContent(/Angenommen€\s18\s400,00 netto/);
    expect(zeile.querySelector('.zeile-pfeil')).not.toBeNull();
    expect(zeile.closest('section.karte')).toHaveTextContent(/^Angebote/);
    // Über die Kennung gesucht, nicht über die änderbare Nummer.
    expect(listQuotesForProject).toHaveBeenCalledWith('perl', BAUSTELLE.id);
  });

  /* A3, F6: Nachträge stehen beim Auftrag — und es gibt den Weg, einen anzulegen. */
  it('nennt Nachträge und offene Angebote der Baustelle und führt zum Nachtrag', async () => {
    angebote = [
      { id: 'q7', quoteNumber: 'AN-2026-0007', status: 'Angenommen', positions: [] },
      { id: 'q9', quoteNumber: 'AN-2026-0009', status: 'Angenommen', nachtrag: true, positions: [] },
      { id: 'q11', quoteNumber: 'AN-2026-0011', status: 'Entwurf', positions: [] },
    ];
    zeige();
    expect(await screen.findByRole('link', { name: /^Nachtrag\s*AN-2026-0009/ })).toHaveAttribute('href', '/quotes/q9');
    expect(screen.getByRole('link', { name: /^Angebot\s*AN-2026-0011\s*Entwurf/ })).toBeInTheDocument();
    // „Nachtrag anlegen“ steht im Kopf der Karte, wie „Handwerksschein schreiben“ bei den Scheinen.
    const anlegen = screen.getByRole('link', { name: 'Nachtrag anlegen' });
    expect(anlegen).toHaveAttribute('href', `/quotes?baustelle=${BAUSTELLE.id}`);
    expect(anlegen.closest('.karte-kopf')).not.toBeNull();
  });

  it('wird für jemanden ohne Zugang zu Angeboten gar nicht erst gesucht', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    angebote = [{ id: 'q7', quoteNumber: 'AN-2026-0007' }];
    zeige();
    await screen.findByText('Stundenauswertung');
    expect(listQuotesForProject).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: /Angebot/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Angebote' })).toBeNull();
  });

  /*
    A-10 (Durchsicht 23.11.2026). Gegenprobe: ohne `VereinbarterUmfang` in den
    Einzelheiten sind beide Prüfungen rot.
  */
  it('zeigt den vereinbarten Umfang aus den angenommenen Angeboten mit Verweis — ohne zweite Anfrage (A-10)', async () => {
    listLeistungsumfang.mockClear();
    const position = { label: 'Waschtisch', qty: 2, unit: 'Stk', unitPrice: 312.55, netto: 625.1 };
    angebote = [
      { id: 'q7', quoteNumber: 'AN-2026-0007', status: 'Angenommen', quoteDate: '2026-09-01', totalNetto: 625.1, positions: [position, { ...position, art: 'text', label: 'wie besprochen' }] },
      { id: 'q8', quoteNumber: 'AN-2026-0008', status: 'Entwurf', quoteDate: '2026-09-02', totalNetto: 1, positions: [{ ...position, label: 'Entwurfsposition' }] },
    ] as unknown as typeof angebote;
    zeige();
    const abschnitt = (await screen.findByText('Vereinbarter Umfang')).closest('details')!;
    expect(within(abschnitt).getAllByRole('listitem', { hidden: true }).map((z) => z.textContent)).toEqual(['Waschtisch2\u00a0Stk']);
    expect(abschnitt).not.toHaveTextContent('312');
    expect(within(abschnitt).getByRole('link', { name: 'AN-2026-0007', hidden: true })).toHaveAttribute('href', '/quotes/q7');
    expect(listLeistungsumfang).not.toHaveBeenCalled();
  });

  it('ohne Zugang zu Angeboten kommt der Umfang ohne Preise aus der Datenbank, ohne Verweis (A-10)', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    listLeistungsumfang.mockResolvedValueOnce([{ projekt: BAUSTELLE.id, angebot: 'q7', nummer: 'AN-2026-0007', nachtrag: false,
      positionen: [{ art: 'position', label: 'Waschtisch', menge: 2, einheit: 'Stk', arbeitszeit: false }] }]);
    zeige();
    const abschnitt = (await screen.findByText('Vereinbarter Umfang')).closest('details')!;
    expect(abschnitt).toHaveTextContent('Waschtisch');
    expect(within(abschnitt).queryByRole('link', { hidden: true })).toBeNull();
    expect(listLeistungsumfang).toHaveBeenCalledWith([BAUSTELLE.id]);
  });

  it('ohne Angebot sagt die Karte es — und erst, wenn geladen ist (E99)', async () => {
    angebote = [];
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Angebote' })).closest('section.karte') as HTMLElement;
    expect(karte).toHaveTextContent('Zu dieser Baustelle gibt es kein Angebot.');
    expect(listQuotesForProject).toHaveBeenCalled();
  });

  it('sagt bei Pauschal, woher der Preis kommt: aus dem angenommenen Angebot (M14)', async () => {
    angebote = [{ id: 'q7', quoteNumber: 'AN-2026-0007', status: 'Angenommen', totalNetto: 7500.5, quoteDate: '2026-09-01' }];
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText(/Abrechnung/), 'Pauschal');
    expect(await within(screen.getByRole('dialog', { name: 'Baustelle bearbeiten' })).findByText(/legt das angenommene Angebot AN-2026-0007 fest/)).toBeInTheDocument();
  });

  /*
    DURCHSICHT 23.11.2026, A-4: die Liste der Karte zeigt die jüngsten 20;
    das Hauptangebot (das älteste) steht dann nicht darin. Pauschalhinweis
    und Herkunft rechnen trotzdem mit ihm — aus der vollständigen Liste der
    angenommenen —, und die Karte sagt, wo die älteren stehen.
  */
  it('Pauschalhinweis aus allen angenommenen, auch wenn das Hauptangebot nicht unter den jüngsten 20 steht (A-4)', async () => {
    angebote = Array.from({ length: 20 }, (_, i) => ({
      id: `n${i}`, quoteNumber: `AN-2026-${String(100 + i).padStart(4, '0')}`, status: 'Abgelehnt', totalNetto: 10, quoteDate: '2026-10-01',
    }));
    nurAngenommene = [{ id: 'q1', quoteNumber: 'AN-2026-0001', status: 'Angenommen', totalNetto: 7500, quoteDate: '2026-01-10' }];
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Angebote' })).closest('section.karte') as HTMLElement;
    expect(await within(karte).findByText(/Die jüngsten 20 — ältere findet die Suche in den Angeboten\./)).toBeInTheDocument();
    expect(within(karte).queryByText(/AN-2026-0001/)).toBeNull();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText(/Abrechnung/), 'Pauschal');
    expect(await within(screen.getByRole('dialog', { name: 'Baustelle bearbeiten' })).findByText(/legt das angenommene Angebot AN-2026-0001 fest/)).toBeInTheDocument();
    expect(listAngenommeneFuerProjekt).toHaveBeenCalledWith('perl', BAUSTELLE.id);
  });

  it('Gegenprobe: unter 20 Angeboten kein Satz zur Grenze', async () => {
    angebote = [{ id: 'q7', quoteNumber: 'AN-2026-0007', status: 'Angenommen', totalNetto: 100 }];
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Angebote' })).closest('section.karte') as HTMLElement;
    await within(karte).findByText(/AN-2026-0007/);
    expect(within(karte).queryByText(/Die jüngsten/)).toBeNull();
  });

  it('ohne angenommenes Angebot: sagt, dass der Preis in der Rechnung eingetragen wird (M14)', async () => {
    angebote = [{ id: 'q7', quoteNumber: 'AN-2026-0007', status: 'Versendet', totalNetto: 100 }];
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText(/Abrechnung/), 'Pauschal');
    expect(await within(screen.getByRole('dialog', { name: 'Baustelle bearbeiten' })).findByText(/Pauschal ohne angenommenes Angebot/)).toBeInTheDocument();
  });

  it('Gegenprobe: bei Regie kein Hinweis zum Pauschalpreis', async () => {
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText(/Abrechnung/), 'Regie');
    expect(within(screen.getByRole('dialog', { name: 'Baustelle bearbeiten' })).queryByText(/Pauschalpreis|Pauschal ohne/)).toBeNull();
  });

  it('sagt es, wenn das Angebot nicht geladen werden konnte', async () => {
    angeboteScheitern = true;
    zeige();
    const satz = await screen.findByText(/Das Angebot zu dieser Baustelle konnte nicht geladen werden/);
    // E99: in der Karte „Angebote“, einmal; „Nachtrag anlegen“ bleibt erreichbar wie vorher der Verweis.
    expect(satz.closest('section.karte')).toHaveTextContent(/^Angebote/);
    expect(screen.getAllByText(/Das Angebot zu dieser Baustelle konnte nicht geladen werden/)).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Nachtrag anlegen' })).toHaveAttribute('href', `/quotes?baustelle=${BAUSTELLE.id}`);
    expect(screen.queryByText('Zu dieser Baustelle gibt es kein Angebot.')).toBeNull();
  });
});

/*
  AUS EINGANG (M02b): ist die Baustelle aus einem Auftragseingang
  entstanden, steht der Verweis neben dem Angebot. Ohne die Unterfähigkeit
  wird gar nicht erst gesucht.
*/
describe('Der Eingang hinter der Baustelle (M02b)', () => {
  it('„Aus Eingang EG-…“ führt zum Eingang — gesucht über die Kennung der Baustelle', async () => {
    ausEingang = { id: 'e1', nummer: 'EG-2026-0003' };
    zeige();
    expect(await screen.findByRole('link', { name: 'Aus Eingang EG-2026-0003' })).toHaveAttribute('href', '/eingaenge/e1');
    // E99: als Angabe „Herkunft“ wie in der Angebotsakte, kein loser Verweis.
    expect(angabe('Herkunft')).toHaveTextContent('Aus Eingang EG-2026-0003');
    expect(getEingangZu).toHaveBeenCalledWith('perl', { projectId: BAUSTELLE.id });
  });

  /*
    E82 (A5): Die Datenbank hängt „Aus Eingang EG-…“ an die Beschreibung;
    in der Akte stand es dadurch zweimal untereinander.
  */
  it('nennt den Eingang einmal — als Verweis, nicht noch im Auftragsumfang', async () => {
    ausEingang = { id: 'e1', nummer: 'EG-2026-0003' };
    baustellen = [{ ...BAUSTELLE, description: 'Therme tropft\n\nAus Eingang EG-2026-0003' }];
    try {
      zeige();
      await screen.findByRole('link', { name: 'Aus Eingang EG-2026-0003' });
      expect(screen.getByText('Therme tropft')).toBeInTheDocument();
      expect(screen.getAllByText(/Aus Eingang EG-2026-0003/)).toHaveLength(1);
    } finally {
      baustellen = [BAUSTELLE];
    }
  });

  it('Gegenprobe: ohne gefundenen Eingang bleibt der Satz im Auftragsumfang stehen', async () => {
    baustellen = [{ ...BAUSTELLE, description: 'Therme tropft\n\nAus Eingang EG-2026-0003' }];
    try {
      zeige();
      await waitFor(() => expect(getEingangZu).toHaveBeenCalled());
      expect(await screen.findByText(/Therme tropft\s+Aus Eingang EG-2026-0003/)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Aus Eingang/ })).toBeNull();
    } finally {
      baustellen = [BAUSTELLE];
    }
  });

  it('Gegenprobe: ohne Eingang kein Verweis; mit abgeschaltetem Auftragseingang keine Suche', async () => {
    const v = zeige();
    await screen.findByText('Stundenauswertung');
    await waitFor(() => expect(getEingangZu).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: /Aus Eingang/ })).toBeNull();
    v.unmount();
    getEingangZu.mockClear();
    ausEingang = { id: 'e1', nummer: 'EG-2026-0003' };
    firma = { id: 'perl', modules: { 'baustellen.auftragseingang': false } };
    zeige();
    await screen.findByText('Stundenauswertung');
    expect(getEingangZu).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: /Aus Eingang/ })).toBeNull();
  });
});

/*
  GEMELDET: „Baustellen sollte man Dokumente oder Bilder hinzufügen können,
  für Baupläne oder ähnliches, damit der Monteur Zugriff darauf hat."
*/
describe('Pläne und Dokumente', () => {
  const pdf = (name: string, groesse = 1000) =>
    new File([new Uint8Array(groesse)], name, { type: 'application/pdf' });

  it('lädt hoch und zeigt den Plan sofort', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Pläne' }));
    await bearbeite();
    await screen.findByText('Noch keine Pläne oder Dokumente.');
    await nutzer.click(screen.getByRole('button', { name: 'Dokumente hinzufügen' }));
    await nutzer.upload(screen.getByLabelText('Dokumente auswählen'), pdf('Grundriss EG.pdf'));
    // Erst sammeln, dann hochladen: die Wahl allein schreibt nichts.
    expect(hochgeladen).toEqual([]);
    expect(screen.getByText('Bereit zum Hochladen', { exact: false })).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Hochladen' }));
    expect(hochgeladen.map((d) => d.name)).toEqual(['Grundriss EG.pdf']);
    expect(await screen.findByRole('button', { name: 'Grundriss EG.pdf' })).toBeInTheDocument();
  });

  it('lädt von mehreren Dateien die guten hoch und nennt die schlechte', async () => {
    const nutzer = userEvent.setup({ applyAccept: false });
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Pläne' }));
    await bearbeite();
    await screen.findByText('Noch keine Pläne oder Dokumente.');
    await nutzer.click(screen.getByRole('button', { name: 'Dokumente hinzufügen' }));
    await nutzer.upload(screen.getByLabelText('Dokumente auswählen'), [
      pdf('Plan 1.pdf'),
      new File([new Uint8Array(10)], 'Zeichnung.dwg', { type: '' }),
      pdf('Plan 2.pdf'),
    ]);
    // Die schlechte steht schon in der Auswahl als nicht hochladbar — gezählt werden nur die guten.
    await nutzer.click(screen.getByRole('button', { name: '2 Dateien hochladen' }));
    expect(hochgeladen.map((d) => d.name)).toEqual(['Plan 1.pdf', 'Plan 2.pdf']);
    expect(await screen.findByText(/Zeichnung.dwg.*nur PDF, Bilder/)).toBeInTheDocument();
  });

  it('löscht erst nach Rückfrage', async () => {
    plaene = [{ id: 'd9', projectId: 'b1', pfad: 'baustellen/perl/b1/x.pdf', dateiname: 'Alt.pdf', mime: 'application/pdf', bytes: 500 }];
    const nutzer = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Pläne' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Alt.pdf löschen' }));
    expect(geloescht).toEqual([]);
    const dialog = await screen.findByRole('dialog');
    await nutzer.click(within(dialog).getByRole('button', { name: /Löschen|Bestätigen|Ja/ }));
    expect(geloescht).toEqual(['d9']);
    expect(await screen.findByText('Noch keine Pläne oder Dokumente.')).toBeInTheDocument();
  });

  it('lässt wer nur liest die Pläne sehen, aber nichts hochladen oder löschen', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    plaene = [{ id: 'd9', projectId: 'b1', pfad: 'baustellen/perl/b1/x.pdf', dateiname: 'Alt.pdf', mime: 'application/pdf', bytes: 500 }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Pläne' }));
    expect(await screen.findByRole('button', { name: 'Alt.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Dokumente hinzufügen/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Alt.pdf löschen' })).toBeNull();
  });
});

describe('Termine in der Baustellenakte (Plan 10.4)', () => {
  it('zeigt die Termine dieser Baustelle, mit „Termin anlegen" für die Leitung', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Termine' }));
    const titel = await screen.findByRole('heading', { name: 'Termine' });
    expect(within(titel.closest('section')!).getByRole('button', { name: 'Termin anlegen' })).toBeInTheDocument();
    await waitFor(() => expect(listTermineDerBaustelle).toHaveBeenCalledWith('perl', '2026-101'));
  });

  it('nicht ohne das Modul Einsatzplanung', async () => {
    modulAn = false;
    zeige();
    await screen.findByRole('heading', { name: 'Hausverwaltung Nord' });
    expect(screen.queryByRole('heading', { name: 'Termine' })).not.toBeInTheDocument();
  });
});

/*
  LINIE „LOT“ (Schritt E7): Zusammenfassung zuerst, Sprungleiste, Verlauf als
  Lot, Stammdaten als Kurzzeilen — und Warnungen bleiben sichtbar.
*/
describe('Die Baustellenakte in der Linie „Lot“', () => {
  it('ordnet alle bisherigen Teile den drei Bereichen zu', async () => {
    zeige();
    const leiste = await screen.findByRole('tablist');
    expect(within(leiste).getAllByRole('tab').map((a) => a.textContent)).toEqual(['Übersicht', 'Scheine', 'Termine', 'Pläne']);
    for (const id of ['b-ueberblick', 'b-termine', 'b-scheine', 'b-daten', 'b-plaene']) expect(document.getElementById(id)).not.toBeNull();
  });
  it('Gegenprobe: ohne Einsatzplanung kein Sprung zu den Terminen', async () => {
    modulAn = false;
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Termine' }));
    expect(document.getElementById('b-termine')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Termin anlegen' })).toBeNull();
  });
  /*
    E99 (Auftrag: „was könnte man weglassen“): der „Verlauf der Baustelle“
    entfällt — jeder seiner Punkte steht schon woanders. Geprüft wird, dass
    es dort steht: Beginn, Ende mit „überschritten“ und Stand im Schriftfeld,
    das Angebot mit Datum und Stand in seiner Karte. Gegenprobe: vor E99 gab
    es den aufklappbaren Verlauf (rot).
  */
  it('kein „Verlauf der Baustelle“ mehr — seine Punkte stehen im Schriftfeld und bei den Angeboten (E99)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 15, 9, 0, 0));
    angebote = [{ id: 'q7', quoteNumber: 'AN-2026-0007', quoteDate: '2026-02-20', status: 'Angenommen', totalNetto: 100 }];
    try {
      zeige();
      await screen.findByText('2026-101', { selector: '.stempel' });
      const feld = within(document.querySelector('.akten-kopf') as HTMLElement).getByRole('list', { name: 'Eckdaten der Baustelle' });
      expect(feld).toHaveTextContent('Beginn 02.03.2026');
      expect(feld).toHaveTextContent(/Ende geplant\s*30\.04\.2026\s*überschritten/);
      expect(feld).toHaveTextContent('Aktiv');
      expect(await screen.findByRole('link', { name: /^Angebot\s· 20\.02\.2026\s*AN-2026-0007\s*Angenommen/ })).toBeInTheDocument();
      expect(screen.queryByText('Verlauf der Baustelle')).toBeNull();
      expect(screen.queryByRole('list', { name: 'Verlauf der Baustelle' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('zeigt die bisherigen Formularfelder im Bearbeitungsfenster offen', async () => {
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/Projektnummer/);
    expect(feld.closest('details')).toBeNull();
    expect(within(feld.closest('section')!).getByRole('heading', { name: 'Auftrag' })).toBeInTheDocument();
    expect(feld).toHaveValue('2026-101');
  });
  it('zeigt die Warnung zur fehlenden Projektleitung bereits beim Lesen', async () => {
    baustellen = [{ ...BAUSTELLE, projectManagers: [] }];
    zeige();
    const warnung = await screen.findByText(/Eilzustellung für diese Baustelle/);
    expect(warnung.closest('details')).toBeNull();
    // Gegenprobe: die Auswahl der Projektleitung selbst steht in der Kurzzeile.
    await bearbeite();
    expect(screen.getByText('Verantwortliche Projektleitung').closest('section')).not.toBeNull();
  });
});

/*
  DIE HANDWERKSSCHEINE IN DER AKTE (Rückmeldung des Betreibers, 09.10.2026):
  vorher stand dort nur „Handwerksschein schreiben“.
*/
/** Die Karte „Handwerksscheine“ (Card trägt keinen Vorlesenamen; gefunden über ihre Überschrift). */
async function scheinKarte() {
  await userEvent.click(await screen.findByRole('tab', { name: 'Scheine' }));
  await screen.findByRole('heading', { name: 'Handwerksscheine' });
  return document.getElementById('b-scheine')!;
}

it('Aktenkontext 04 · behält Kunde und Team neben den Plänen und teilt die Scheinabfrage mit der Vorschau', async () => {
  scheine = [SCHEIN('s1')];
  zeige();
  const kontext = await screen.findByRole('complementary', { name: 'Kontext der Akte' });
  expect(within(kontext).getByRole('link', { name: /Hausverwaltung Nord/ })).toHaveAttribute('href', '/customers/k1');
  const vorschau = await screen.findByRole('heading', { name: 'Jüngste Handwerksscheine' });
  expect(await within(vorschau.closest('section')!).findByRole('button', { name: /05\.10\.2026/ })).toBeVisible();
  await userEvent.click(screen.getByRole('tab', { name: 'Pläne' }));
  expect(kontext).toBeVisible();
  expect(within(kontext).getByText('Anton Meier, Berta Klein')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Pläne und Dokumente' })).toBeVisible();
  expect(listWorkSheetsForProject).toHaveBeenCalledTimes(1);
});

describe('Die Handwerksscheine der Baustelle', () => {
  it('stehen in der Akte, neueste zuerst, mit Stand und Dauer', async () => {
    scheine = [
      SCHEIN('s2', { datum: '2026-10-07', status: 'Entwurf', unterschriften: undefined }),
      SCHEIN('s1'),
    ];
    zeige();
    const karte = within(await scheinKarte());
    const zeilen = await karte.findAllByRole('button', { name: /07\.10\.2026|05\.10\.2026/ });
    expect(zeilen.map((z) => z.textContent)).toEqual([expect.stringContaining('07.10.2026'), expect.stringContaining('05.10.2026')]);
    expect(karte.getByText('Entwurf')).toBeInTheDocument();
    expect(karte.getByText('Unterschrieben')).toBeInTheDocument();
    expect(karte.getByText(/unterschrieben von Frau Huber/)).toBeInTheDocument();
    expect(karte.getAllByText('04:00 Std').length).toBe(2);
    expect(listWorkSheetsForProject).toHaveBeenCalledWith('perl', '2026-101', 20);
  });

  /*
    D2-B9: lesen, ohne die Akte zu verlassen; was den Schein ändert, bleibt in
    der Scheinliste und ist von hier zu erreichen. D2-I7: die Zeile bleibt
    markiert, solange das Fenster offen ist.
    GEGENPROBE (gesehen, mit der Zeile von vorher): sie war ein Verweis in die Scheinliste.
  */
  it('öffnet den Schein im Fenster der Akte, mit PDF und dem Weg in die Scheine', async () => {
    scheine = [SCHEIN('s1')];
    zeige();
    const karte = await scheinKarte();
    await userEvent.click(await within(karte).findByRole('button', { name: /05\.10\.2026/ }));
    const fenster = within(await screen.findByRole('dialog', { name: 'Handwerksschein' }));
    expect(fenster.getByText(/05\.10\.2026/)).toBeInTheDocument();
    expect(fenster.getByRole('button', { name: 'PDF laden' })).toBeInTheDocument();
    expect(fenster.getByRole('link', { name: 'In den Scheinen öffnen' })).toHaveAttribute('href', '/worksheets?markiert=s1');
    expect(fenster.queryByRole('button', { name: /Storn|Verwerfen/ })).toBeNull();
    expect(karte.querySelector('[aria-current]')).not.toBeNull();
    await userEvent.click(fenster.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(karte.querySelector('[aria-current]')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Scheine' })).toHaveAttribute('aria-selected', 'true');
  });

  /*
    E99: jede Zeile trägt den Pfeil, und die Spalte der Stunden steht auch
    beim Schein ohne Zeiten — sonst rückte sein Stand eine Spalte nach rechts.
    Gegenprobe: vor E99 fehlten Pfeil und leere Spalte.
  */
  it('Pfeil am Ende und die Spalte der Stunden auch ohne Zeiten (E99)', async () => {
    scheine = [SCHEIN('s2', { datum: '2026-10-07', abrechnung: 'Pauschal', zeiten: [] }), SCHEIN('s1')];
    zeige();
    const karte = await scheinKarte();
    await within(karte).findAllByRole('button', { name: /07\.10\.2026|05\.10\.2026/ });
    const zeilen = [...karte.querySelectorAll('li.zeile')];
    expect(zeilen).toHaveLength(2);
    for (const z of zeilen) {
      expect(z.querySelector('.zeile-pfeil')).not.toBeNull();
      expect(z.querySelector('.zeile-wert .schein-dauer')).not.toBeNull();
    }
    expect(zeilen[0].querySelector('.schein-dauer')).toHaveTextContent(/^$/);
    expect(zeilen[1].querySelector('.schein-dauer')).toHaveTextContent('04:00 Std');
  });

  it('nennt „verrechnet“, wer Rechnungen sieht — und fragt sonst gar nicht', async () => {
    scheine = [SCHEIN('s1')];
    aufRechnung = ['s1'];
    zeige();
    const karte = within(await scheinKarte());
    expect(await karte.findByText('Verrechnet')).toBeInTheDocument();
    cleanup();
    // Gegenprobe: die Verwaltung liest keine Rechnungen — kein „verrechnet“, keine Abfrage.
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    scheineAufRechnung.mockClear();
    zeige();
    const zweite = within(await scheinKarte());
    expect(await zweite.findByText('Unterschrieben')).toBeInTheDocument();
    expect(zweite.queryByText('Verrechnet')).toBeNull();
    expect(scheineAufRechnung).not.toHaveBeenCalled();
  });

  it('sagt, wenn es noch keinen gibt, und bietet „Schein schreiben“', async () => {
    zeige();
    const karte = within(await scheinKarte());
    expect(await karte.findByText(/noch keinen Handwerksschein/)).toBeInTheDocument();
    expect(karte.getByRole('link', { name: 'Schein schreiben' })).toHaveAttribute('href', '/worksheet?projekt=2026-101');
  });

  it('lädt zwanzig auf einmal und auf Wunsch weitere', async () => {
    scheine = Array.from({ length: 25 }, (_, i) => SCHEIN(`s${i}`, { datum: `2026-09-${String(30 - i).padStart(2, '0')}` }));
    zeige();
    const karte = within(await scheinKarte());
    expect(await karte.findAllByRole('button', { name: /\.09\.2026/ })).toHaveLength(20);
    await userEvent.click(karte.getByRole('button', { name: /Weitere/ }));
    await waitFor(() => expect(karte.getAllByRole('button', { name: /\.09\.2026/ })).toHaveLength(25));
    expect(listWorkSheetsForProject).toHaveBeenLastCalledWith('perl', '2026-101', 40);
  });

  it('Gegenprobe: ohne das Modul „Handwerksscheine“ kein Abschnitt und keine Abfrage', async () => {
    modulAn = false;
    zeige();
    await screen.findByRole('heading', { name: 'Hausverwaltung Nord' });
    expect(document.getElementById('b-scheine')).toBeNull();
    expect(listWorkSheetsForProject).not.toHaveBeenCalled();
  });
});

/*
  TEAM UND LEITUNG ERST MIT DER BELEGSCHAFT (11.10.2026). Bis sie kam,
  standen in der Zeile „Mannschaft“ anderthalb Sekunden lang die internen
  Kennungen — gemessen am Bestand „fünf Jahre“, bei jedem Besuch.
  Gegenprobe: gegen den Stand davor rot.
*/
describe('Baustellenakte — Team erst mit der Belegschaft', () => {
  it('zeigt nie die Kennungen, solange die Belegschaft lädt', async () => {
    let freigeben: () => void = () => undefined;
    belegschaftWarten = new Promise((fertig) => { freigeben = fertig; });
    zeige();
    // Erst die Leseansicht, dann (Geschäftsführung) die Felder — beide sollen keine Kennung zeigen.
    await waitFor(() => expect(screen.getAllByText('Team').length).toBeGreaterThan(0));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByText(/u1, u2/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Leitung: u9/)).not.toBeInTheDocument();
    await act(async () => { freigeben(); });
    expect(await within(await screen.findByRole('complementary')).findByText(/Anton Meier, Berta Klein/)).toBeInTheDocument();
  });

  it('beim zweiten Besuch stehen die Namen sofort da', async () => {
    zwischenspeicherFuer('chef', 'perl');
    const erst = zeige();
    expect(await within(await screen.findByRole('complementary')).findByText(/Anton Meier, Berta Klein/)).toBeInTheDocument();
    erst.unmount();

    // Jetzt antwortet die Belegschaft nicht mehr: die Namen kommen aus dem gemerkten Stand.
    belegschaftWarten = new Promise(() => undefined);
    zeige();
    expect(await within(await screen.findByRole('complementary')).findByText(/Anton Meier, Berta Klein/)).toBeInTheDocument();
  });
});


describe('Aktenlinie 03 · Baustelle', () => {
  it('beginnt lesbar, ordnet die bestehenden Teile ein und bearbeitet erst auf Wunsch', async () => {
    zeige();
    await screen.findByRole('heading', { name: 'Hausverwaltung Nord' });
    expect(screen.queryByLabelText(/Projektnummer/)).toBeNull();
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Übersicht', 'Scheine', 'Termine', 'Pläne']);
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    expect(await screen.findByRole('dialog', { name: 'Baustelle bearbeiten' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Projektnummer/)).toHaveValue('2026-101');
  });
  it('verliert eine Änderung beim Schließen nicht stillschweigend', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
    await userEvent.type(screen.getByLabelText(/Baustellenadresse/), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Ungespeicherte Änderungen verwerfen?' })).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByLabelText(/Baustellenadresse/)).toHaveValue(BAUSTELLE.address+'!');
    expect(updateProject).not.toHaveBeenCalled();
  });
});

/*
  PLANLINIE (E30): der Aktenkopf als Plankopf — Nummer als Stempel, die
  Eckdaten im Schriftfeld, der Leistungszeitraum als Maßlinie mit dem
  überschrittenen Ende als roter Überhang.
*/
describe('Baustellenakte als Plankopf (Planlinie)', () => {
  it('Nummer als Stempel, Eckdaten im Schriftfeld, das überschrittene Ende in Ocker', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 15, 9, 0, 0));
    try {
      zeige();
      const stempel = await screen.findByText('2026-101', { selector: '.stempel' });
      expect(stempel.closest('.plankopf')).not.toBeNull();
      const feld = within(document.querySelector('.akten-kopf') as HTMLElement).getByRole('list', { name: 'Eckdaten der Baustelle' });
      expect(feld.closest('.schriftfeld')).not.toBeNull();
      expect(feld).toHaveTextContent('Beginn 02.03.2026 Montag');
      expect(within(feld).getByText('überschritten')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('der Leistungszeitraum als Maßlinie: die Tage bis heute, das Ende als Marke, der Überhang rot', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 15, 9, 0, 0));
    try {
      zeige();
      const linie = await screen.findByRole('img', { name: /^Leistungszeitraum 02\.03\.2026 bis 30\.04\.2026, 60 Tage, Ende seit 15 Tagen überschritten$/ });
      expect(linie.querySelector('.masslinie-marke-rot')).not.toBeNull();
      expect(within(linie).getByText('+15 Tage')).toBeInTheDocument();
      // E99: die Daten stehen im Schriftfeld; an der Linie Dauer und Ende, das Ende nur einmal.
      expect(within(linie).getByText('60 Tage geplant')).toBeInTheDocument();
      expect(within(linie).getByText('Ende 30.04.')).toBeInTheDocument();
      expect(linie).not.toHaveTextContent('02.03.');
    } finally {
      vi.useRealTimers();
    }
  });

  /*
    E99: eine abgeschlossene Baustelle zählt nicht weiter — dieselbe Regel
    wie „Ende überschritten“. Gegenprobe: vor E99 wuchs ihr roter Überhang
    jeden Tag (hier +15 Tage).
  */
  it('abgeschlossen: kein Überhang, auch lange nach dem Ende (E99)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 15, 9, 0, 0));
    baustellen = [{ ...BAUSTELLE, status: 'Abgeschlossen' }];
    try {
      zeige();
      const linie = await screen.findByRole('img', { name: /^Leistungszeitraum 02\.03\.2026 bis 30\.04\.2026, 60 Tage$/ });
      expect(linie.querySelector('.masslinie-ueber')).toBeNull();
      expect(linie).not.toHaveTextContent('+');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Gegenprobe: vor dem Ende kein Überhang, ohne Ende keine Linie', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 16, 9, 0, 0));
    try {
      const { unmount } = zeige();
      const linie = await screen.findByRole('img', { name: /^Leistungszeitraum 02\.03\.2026 bis 30\.04\.2026, 60 Tage$/ });
      expect(linie.querySelector('.masslinie-ueber')).toBeNull();
      expect(within(linie).getByText('Tag 15 von 60')).toBeInTheDocument();
      unmount();
      baustellen = [{ ...BAUSTELLE, endDate: undefined }];
      zeige();
      await screen.findByText('2026-101', { selector: '.stempel' });
      expect(screen.queryByRole('img', { name: /^Leistungszeitraum/ })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});


/*
  DIE AKTE ALS DREHSCHEIBE (B1, E84): Einsätze, Material und Rechnungen als
  kurze Blöcke in der Übersicht — mit dem Weg zu „Alle …“ und den Rechten
  der Seiten, zu denen sie führen.
*/
describe('Übersicht: Einsätze, Material, Rechnungen (E84)', () => {
  const block = async (titel: string) => (await screen.findByRole('heading', { name: titel })).closest('section.karte') as HTMLElement;

  it('Einsätze: der nächste und der letzte Tag mit den Leuten', async () => {
    einsaetze = {
      kommend: [{ ...EINSATZ, id: 'k1', date: '2099-01-05', userId: 'u2' }, { ...EINSATZ, id: 'k2', date: '2099-01-05', userId: 'u1' }],
      vorher: [{ ...EINSATZ, id: 'v1', date: '2026-10-05', userId: 'u1' }],
    };
    zeige();
    const karte = await block('Einsätze');
    await waitFor(() => expect(within(karte).getByText(/05\.01\.2099/)).toBeInTheDocument());
    expect(karte).toHaveTextContent('Mo 05.01.2099 Anton Meier, Berta Klein');
    // Das laufende Jahr steht nicht dabei (`tagKurz`), wie in Planung und Kalender.
    expect(karte).toHaveTextContent(/Mo 05\.10\.(2026)? Anton Meier/);
    expect(within(karte).getByRole('link', { name: 'Alle Einsätze' })).toHaveAttribute('href', expect.stringContaining('bereich=planung'));
  });

  it('Einsätze: ohne jeden steht es da; kamen sie nicht, steht das da — nicht „keiner“', async () => {
    einsaetze = { kommend: [], vorher: [] };
    const v = zeige();
    expect(within(await block('Einsätze')).getByText('Noch kein Einsatz geplant.')).toBeInTheDocument();
    v.unmount();
    einsaetze = 'fehler';
    zeige();
    const karte = await block('Einsätze');
    await waitFor(() => expect(within(karte).getByText(/Einsätze konnten nicht geladen werden|die Einsätze/)).toBeInTheDocument());
    expect(within(karte).queryByText('Noch kein Einsatz geplant.')).toBeNull();
  });

  it('Material: gezählt nach Stand, laut Scheinen verbaut, mit dem Weg zu allen Anforderungen', async () => {
    zeige();
    const karte = await block('Material');
    await waitFor(() => expect(within(karte).getByText('Laut Scheinen verbaut')).toBeInTheDocument());
    expect(karte).toHaveTextContent('Angefordert, offen2');
    expect(karte).toHaveTextContent('Abgeholt4');
    expect(karte).toHaveTextContent('5 Positionen auf 2 Scheinen');
    expect(within(karte).getByRole('link', { name: 'Alle Anforderungen' })).toHaveAttribute('href', '/anforderungen?suche=2026-101');
  });

  it('Rechnungen: gestellt, offen und die jüngsten — Stornos zählen nicht', async () => {
    rechnungen = [
      RECHNUNG('1', { invoiceDate: '2026-09-01', paymentStatus: 'Bezahlt', bezahltBetrag: 1200 }),
      RECHNUNG('2', { invoiceDate: '2026-10-10' }),
      RECHNUNG('3', { invoiceDate: '2026-10-11', paymentStatus: 'Storniert' }),
    ];
    zeige();
    const karte = await block('Rechnungen');
    await waitFor(() => expect(within(karte).getByText('RE-2026-2')).toBeInTheDocument());
    // Österreichisch: „€ 2 400,00“ (Zeichen vorn, schmaler Abstand als Tausenderpunkt).
    expect(karte).toHaveTextContent(/Gestellt€\s2\s400,00 brutto · 2 Rechnungen/);
    expect(karte).toHaveTextContent(/Offen€\s1\s200,00/);
    expect(within(karte).queryByText('RE-2026-3')).toBeNull();
    expect(within(karte).getByRole('link', { name: 'Alle Rechnungen' })).toHaveAttribute('href', '/invoices?suche=2026-101');
  });

  it('Rechnungen: „gestellt“ ohne, was eine Rechnungskorrektur gemindert hat (G-10)', async () => {
    rechnungen = [RECHNUNG('1', { invoiceDate: '2026-10-10', korrekturBrutto: 120, bezahltBetrag: 120 })];
    zeige();
    const karte = await block('Rechnungen');
    await waitFor(() => expect(karte).toHaveTextContent(/Gestellt€\s1\s080,00 brutto · 1 Rechnung/));
    expect(karte).toHaveTextContent(/Offen€\s1\s080,00/);
  });

  /*
    DERSELBE STAND WIE IN DER RECHNUNGSLISTE (V11, zweite Runde): gespeichert
    ist „Offen“, bis jemand die Rechnungen öffnet. Die Akte sagte „Offen“,
    die Liste „Überfällig“ — zur selben Rechnung.
  */
  it('Rechnungen: nach dem Zahlungsziel „Überfällig“ mit den Tagen, davor „Offen“', async () => {
    const vor = (tage: number) => localDateStr(new Date(Date.now() - tage * 86_400_000));
    rechnungen = [
      RECHNUNG('1', { invoiceDate: '2026-09-01', dueDate: vor(12) }),
      RECHNUNG('2', { invoiceDate: '2026-09-02', dueDate: vor(-12) }),
      RECHNUNG('3', { invoiceDate: '2026-09-03', dueDate: vor(1), paymentStatus: 'Teilbezahlt', bezahltBetrag: 200 }),
    ];
    zeige();
    const karte = await block('Rechnungen');
    const stand = async (nr: string) => (await within(karte).findByRole('button', { name: new RegExp(nr) })).querySelector('.akten-belegstand')!;
    expect(await stand('RE-2026-1')).toHaveTextContent('Überfälligseit 12 Tagen');
    // Gegenprobe: vor dem Ziel bleibt es „Offen“, ohne Tage.
    expect(await stand('RE-2026-2')).toHaveTextContent(/^Offen$/);
    expect(await stand('RE-2026-3')).toHaveTextContent(/^Überfälligseit 1 Tag€ [\d ]+,\d\d offen$/);
    // Der Weg sagt es am Schritt „Rechnung“, nicht unter „Bezahlt“.
    const schritte = within(screen.getByRole('list', { name: 'Weg des Auftrags' })).getAllByRole('listitem');
    expect(schritte[1]).toHaveTextContent('überfällig');
    expect(schritte[2]).not.toHaveTextContent('überfällig');
  });

  /* L-3. GEGENPROBE (gesehen, mit dem Fenster von vorher): `listInvoicesByIds` wird nie gerufen. */
  it('holt nur Köpfe; das Fenster holt die eine Rechnung', async () => {
    rechnungen = [RECHNUNG('2'), RECHNUNG('3', { invoiceDate: '2026-10-12' })];
    listInvoicesByIds.mockClear();
    zeige();
    const karte = await block('Rechnungen');
    const zeile = await within(karte).findByRole('button', { name: /RE-2026-2/ });
    expect(listInvoicesByIds).not.toHaveBeenCalled();
    await userEvent.click(zeile);
    expect(await within(await screen.findByRole('dialog')).findByText('Therme tauschen')).toBeInTheDocument();
    expect(listInvoicesByIds.mock.calls).toEqual([['perl', ['2']]]);
  });

  /*
    E99, gemeldet: die Rechnungen der Baustellenakte waren „verlinkt ohne
    sichtbaren Button“ und sprangen auf die Rechnungsseite. Jetzt wie in der
    Kundenakte: ein Knopf mit Pfeil, die Rechnung öffnet sich im Fenster.
    Gegenprobe: vor E99 war die Zeile ein Verweis auf `/invoices?oeffnen=…`.
  */
  it('eine Rechnung öffnet sich im Fenster der Akte, die Zeile trägt den Pfeil (E99)', async () => {
    rechnungen = [RECHNUNG('2', { invoiceDate: '2026-10-10' })];
    zeige();
    const karte = await block('Rechnungen');
    const zeile = await within(karte).findByRole('button', { name: /RE-2026-2/ });
    expect(within(karte).queryByRole('link', { name: /RE-2026-2/ })).toBeNull();
    expect(zeile.querySelector('.zeile-pfeil')).not.toBeNull();
    await userEvent.click(zeile);
    const fenster = await screen.findByRole('dialog');
    expect(within(fenster).getByText('RE-2026-2')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  /*
    Paket 24 (G-7, G-8): dasselbe Fenster nennt offene Mahnkosten; eine
    zurückgenommene Mahnung zählt nicht mit. Gegenprobe: vorher fehlte die Zeile.
  */
  it('das Fenster der Akte nennt offene Mahnkosten — ohne die zurückgenommene Mahnung', async () => {
    const m = (p: object) => ({ invoiceId: '2', stufe: 1, datum: '2026-10-20', frist: '2026-10-27', spesen: 5, angelegtAm: 1,
      inhalt: { titel: 'x', stufe: 1, rechnung: { nummer: 'RE-2026-2' }, offen: 105, kosten: 5, zinsen: 0, forderung: 5, zeilen: [] }, ...p });
    listMahnungenZurRechnung.mockResolvedValueOnce([
      m({ id: 'm1' }),
      m({ id: 'm2', stufe: 2, datum: '2026-10-30', angelegtAm: 2, zurueckgenommenAm: 3, zurueckgenommenGrund: 'Irrtum',
        inhalt: { titel: 'x', stufe: 2, rechnung: { nummer: 'RE-2026-2' }, offen: 115, kosten: 10, zinsen: 0, forderung: 15, zeilen: [] } }),
    ]);
    rechnungen = [RECHNUNG('2', { invoiceDate: '2026-10-10', paymentStatus: 'Bezahlt', mahnstufe: 1, mahnspesen: 5, gemahntAm: '2026-10-20' })];
    zeige();
    await userEvent.click(await within(await block('Rechnungen')).findByRole('button', { name: /RE-2026-2/ }));
    const fenster = await screen.findByRole('dialog');
    expect((await within(fenster).findByText('Mahnkosten offen')).parentElement).toHaveTextContent(/€\s5,00/);
  });

  /*
    DER WEG DES AUFTRAGS (V11): aus den Belegen, die die Akte schon geladen
    hat. Die Regeln selbst prüft `tests/unit/baustellenWeg.test.ts`.
  */
  it('Weg des Auftrags: Baustelle ist dran, die Rechnung offen — ohne angenommenes Angebot kein Schritt dafür', async () => {
    angebote = [];
    zeige();
    const weg = await screen.findByRole('list', { name: 'Weg des Auftrags' });
    const schritte = within(weg).getAllByRole('listitem');
    expect(schritte.map((s) => s.querySelector('.weg-name')?.textContent)).toEqual(['Baustelle', 'Rechnung', 'Bezahlt']);
    expect(weg.querySelectorAll('[data-stand="jetzt"]')).toHaveLength(1);
    expect(schritte[0]).toHaveAttribute('aria-current', 'step');
  });

  it('Weg des Auftrags: kamen die Rechnungen nicht, rät die Akte keinen', async () => {
    listInvoiceKoepfeForProject.mockRejectedValueOnce(new Error('weg'));
    zeige();
    const karte = await block('Rechnungen');
    await waitFor(() => expect(within(karte).getByText(/Rechnungen/, { selector: 'p, p *' })).toBeInTheDocument());
    expect(screen.queryByRole('list', { name: 'Weg des Auftrags' })).toBeNull();
    expect(document.querySelector('.akten-weg')).toBeNull();
  });

  it('Gegenprobe: die Verwaltung sieht das Material, aber keine Rechnungen — und lädt sie nicht', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    zeige();
    await block('Material');
    expect(screen.queryByRole('heading', { name: 'Rechnungen' })).toBeNull();
    // Ohne Rechnungen auch kein Weg des Auftrags (V11) — und kein leerer Platz dafür.
    expect(document.querySelector('.akten-weg')).toBeNull();
    expect(listInvoiceKoepfeForProject).not.toHaveBeenCalled();
  });

  it('Termine: die Einsatztage der Baustelle, kommend und zuletzt', async () => {
    einsaetze = {
      kommend: [{ ...EINSATZ, id: 'k1', date: '2099-01-05', userId: 'u2' }],
      vorher: [{ ...EINSATZ, id: 'v1', date: '2026-10-05', userId: 'u1' }],
    };
    render(
      <MemoryRouter initialEntries={['/admin-projects/b1?bereich=planung']}>
        <ToastProvider>
          <Routes>
            <Route path="/admin-projects/:id" element={<BaustellenakteView />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
    const kommend = await screen.findByRole('region', { name: 'Kommend' });
    await waitFor(() => expect(kommend).toHaveTextContent('05.01.2099 Berta Klein'));
    expect(screen.getByRole('region', { name: 'Zuletzt' })).toHaveTextContent(/05\.10\.(2026)? Anton Meier/);
  });
});

/*
  F12: DER STUNDENNACHWEIS FÜR DEN KUNDEN im ⋯ der Akte — für die, die
  fremde Zeiten lesen (Buchhaltung, Geschäftsführung, Administration).
*/
const nachweisSpeichern = vi.fn();
const nachweisErzeugen = vi.fn((opts: unknown) => { void opts; return { save: nachweisSpeichern }; });
vi.mock('@/features/accounting/baustellenNachweisPdf', () => ({
  generateBaustellenNachweisPdf: (opts: unknown) => nachweisErzeugen(opts),
}));
const nachweisBuchungen = vi.fn(async (companyId: string, nummern: string[]) => { void companyId; void nummern; return [
  { id: 't1', companyId: 'perl', date: '2026-11-03', status: 'Anwesend', userId: 'u1', userName: 'Anton Meier', startTime: '07:00', endTime: '15:30', breakDuration: 30, projectNumber: '2026-101' },
  { id: 't2', companyId: 'perl', date: '2026-11-04', status: 'Krank', userId: 'u1', userName: 'Anton Meier', projectNumber: '' },
]; });
vi.mock('@/lib/db/timeEntries', async (original) => ({
  ...(await original<typeof import('@/lib/db/timeEntries')>()),
  listEntriesForProjectsInRange: (companyId: string, nummern: string[]) => nachweisBuchungen(companyId, nummern),
}));

describe('Stundennachweis der Baustelle (F12)', () => {
  it('steht im ⋯ und erzeugt das Blatt nur mit der Arbeitszeit dieser Baustelle', async () => {
    firma = { id: 'perl' };
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: /Weitere Aktionen für Baustelle 2026-101/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Stundennachweis' }));
    const dialog = screen.getByRole('dialog', { name: 'Stundennachweis' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'PDF erstellen' }));
    await waitFor(() => expect(nachweisSpeichern).toHaveBeenCalledTimes(1));
    expect(nachweisBuchungen.mock.calls[0][1]).toEqual(['2026-101']);
    const { zeilen, bezug } = nachweisErzeugen.mock.calls[0][0] as { zeilen: { eintrag: { id: string } }[]; bezug: string[] };
    expect(zeilen.map((z) => z.eintrag.id)).toEqual(['t1']);
    expect(bezug[1]).toMatch(/^2026-101/);
  });

  it('bleibt gleich: wer fremde Zeiten nicht liest, hat kein ⋯ dafür', async () => {
    rolle = 'Verwaltung';
    nutzer = NUTZER();
    zeige();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('menuitem', { name: 'Stundennachweis' })).toBeNull();
    const knopf = screen.queryByRole('button', { name: /Weitere Aktionen für Baustelle/ });
    if (knopf) {
      await userEvent.click(knopf);
      expect(screen.queryByRole('menuitem', { name: 'Stundennachweis' })).toBeNull();
    }
  });
});

/* A8: Eingang → Angebot → Baustelle — Dringlichkeit, Wunschtermin und der Eingang stehen in der Akte. */
describe('Aus dem Eingang über das Angebot (A8)', () => {
  it('zeigt Dringlichkeit und Wunschtermin und findet den Eingang über das Angebot', async () => {
    baustellen = [{ ...BAUSTELLE, dringlichkeit: 'dringend', wunschtermin: '2026-11-20' }];
    angebote = [{ id: 'q7', quoteNumber: 'AN-2026-0007', status: 'Angenommen', positions: [] }];
    ausEingangUeberAngebot = { id: 'e9', nummer: 'EG-2026-0009' };
    zeige();
    expect(await screen.findByRole('link', { name: 'Aus Eingang EG-2026-0009' })).toHaveAttribute('href', '/eingaenge/e9');
    expect(getEingangZu).toHaveBeenCalledWith('perl', { quoteId: 'q7' });
    expect(screen.getByText('Dringend')).toBeInTheDocument();
    expect(screen.getByText('20.11.2026')).toBeInTheDocument();
  });
});

/*
  GEFÜHRT ABSCHLIESSEN (Durchsicht 15.11.2026, A11 / F1 / V2): kein
  Auswahlfeld mehr, das nichts prüft — und ein Anstoß nach der bezahlten
  Schlussrechnung.
*/
describe('Baustelle abschließen (A11)', () => {
  it('im „⋯“ des Seitenkopfs; der Dialog sagt, dass nichts mehr offen ist', async () => {
    abgeschlossenAkte.mockClear();
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: /^Weitere Aktionen für Baustelle/ }));
    await nutzer.click(screen.getByRole('menuitem', { name: 'Abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: /abschließen\?$/ });
    expect(await within(dialog).findByText(/Nichts ist mehr offen/)).toBeInTheDocument();
    await nutzer.click(within(dialog).getByRole('button', { name: 'Abschließen' }));
    await waitFor(() => expect(abgeschlossenAkte).toHaveBeenCalledWith(BAUSTELLE.id));
  });

  it('nach bezahlter Schlussrechnung ist „Abschließen“ die Hauptaktion', async () => {
    rechnungen = [RECHNUNG('1', { art: 'schluss', paymentStatus: 'Bezahlt', bezahltBetrag: 1200 })];
    zeige();
    expect(await screen.findByRole('button', { name: 'Abschließen' })).toBeInTheDocument();
  });

  it('das Auswahlfeld „Stand“ bietet „Abgeschlossen“ nur zum Wiederöffnen an', async () => {
    const nutzer = userEvent.setup();
    const r = zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
    const stand = await screen.findByLabelText('Status');
    expect(within(stand).queryByRole('option', { name: 'Abgeschlossen' })).toBeNull();
    r.unmount();
    baustellen = [{ ...BAUSTELLE, status: 'Abgeschlossen' }];
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
    expect(within(await screen.findByLabelText('Status')).getByRole('option', { name: 'Abgeschlossen' })).toBeInTheDocument();
  });
});

/*
  D2-B7: löschen aus der Akte, mit derselben Prüfung wie in der Liste.
  GEGENPROBE (gesehen, mit der Akte von vorher): kein „Löschen“ im ⋯.
*/
describe('Baustelle aus der Akte löschen (D2-B7)', () => {
  const loeschen = async () => {
    await userEvent.click(await screen.findByRole('button', { name: /^Weitere Aktionen für Baustelle/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Löschen' }));
    return within(await screen.findByRole('dialog', { name: 'Baustelle löschen?' }));
  };

  it('leer: fragt nach, löscht und führt zur Liste', async () => {
    zeige();
    const dialog = await loeschen();
    expect(geloeschteBaustelle).not.toHaveBeenCalled();
    await userEvent.click(await dialog.findByRole('button', { name: 'Löschen' }));
    expect(await screen.findByText('Liste der Baustellen')).toBeInTheDocument();
    expect(geloeschteBaustelle).toHaveBeenCalledWith('b1');
  });

  it('hängt etwas daran, nennt der Dialog es und führt zum Abschließen — gelöscht wird nichts', async () => {
    verwendung = { ...NICHTS_DARAN, scheine: 2 };
    zeige();
    const dialog = await loeschen();
    expect(await dialog.findByText(/hängen? 2 Handwerksscheine/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Abschließen …' }));
    expect(await screen.findByRole('dialog', { name: /abschließen/i })).toBeInTheDocument();
    expect(geloeschteBaustelle).not.toHaveBeenCalled();
  });

  // K3 der Gegenlesung. GEGENPROBE (gesehen): Rat zum Abschließen, und „Zur Baustelle“ führte auf dieselbe Seite.
  it('ist sie schon abgeschlossen, rät der Dialog nicht dazu und bietet nur „Schließen“', async () => {
    verwendung = { ...NICHTS_DARAN, scheine: 2 };
    baustellen = [{ ...BAUSTELLE, status: 'Abgeschlossen' }];
    zeige();
    const dialog = await loeschen();
    expect(await dialog.findByText(/Deshalb bleibt sie stehen/)).toBeInTheDocument();
    expect(dialog.queryByText(/schließt man sie ab/)).toBeNull();
    expect(dialog.getAllByRole('button').map((b) => b.textContent)).toEqual(['Schließen']);
    await userEvent.click(dialog.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(geloeschteBaustelle).not.toHaveBeenCalled();
  });
});

/*
  D2-C3, D2-I11: das Team ändert man, wo es steht. Derselbe Abschnitt wie in
  „Baustelle bearbeiten“, samt der Warnung ohne Projektleitung.
  GEGENPROBE (gesehen): vorher gab es in der Karte kein „Ändern“.
*/
describe('Team und Leitung an der Akte ändern (D2-C3)', () => {
  it('öffnet nur Mannschaft und speichert nur, was sich geändert hat', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Ändern' }));
    const fenster = within(await screen.findByRole('dialog', { name: 'Team und Leitung ändern' }));
    expect(fenster.queryByLabelText('Baustellenadresse')).toBeNull();
    await userEvent.click(fenster.getByRole('checkbox', { name: /Clara Leiter/ }));
    expect(fenster.getByText(/Ohne zugeteilte Projektleitung/)).toBeInTheDocument();
    await userEvent.click(fenster.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateProject).toHaveBeenCalled());
    expect((updateProject.mock.calls[0] as unknown[])[1]).toEqual({ projectManagers: [] });
  });
});

/* D2-I13. GEGENPROBE (gesehen): vorher keine Leiste. */
it('„Baustelle bearbeiten“ springt zu seinen Abschnitten, ohne die Adresse zu ändern (D2-I13)', async () => {
  zeige();
  await bearbeite();
  const leiste = within(screen.getByRole('navigation', { name: 'Abschnitte' }));
  const namen = leiste.getAllByRole('button').map((k) => k.textContent);
  expect(namen).toEqual(['Kunde und Ort', 'Auftrag', 'Zeitraum', 'Mannschaft']);
  const gerollt: string[] = [];
  const vorher = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element) { gerollt.push(this.querySelector('h3')?.textContent ?? '?'); };
  try {
    for (const n of namen) await userEvent.click(leiste.getByRole('button', { name: n! }));
  } finally { Element.prototype.scrollIntoView = vorher; }
  expect(gerollt).toEqual(namen);
});

/* D2-T10. GEGENPROBE (gesehen): vorher ein Strich ohne Weg. */
it('ohne geplantes Ende führt das Schriftfeld ins Bearbeiten (D2-T10)', async () => {
  baustellen = [{ ...BAUSTELLE, endDate: undefined }];
  zeige();
  await screen.findByText('2026-101', { selector: '.stempel' });
  const kopf = within(document.querySelector('.akten-kopf') as HTMLElement);
  await userEvent.click(kopf.getByRole('button', { name: /Ende geplant\s+festlegen/ }));
  expect(await screen.findByRole('dialog', { name: 'Baustelle bearbeiten' })).toBeInTheDocument();
});

/* E-B9 — Gegenprobe: vor dem Feld gibt es weder Anzeige noch Eingabe. */
describe('Rechnung geht an', () => {
  it('steht in den Stammdaten und lässt sich auf den Kunden zurückstellen — gespeichert als null', async () => {
    const wer = KUNDEN.find((k) => k.id !== BAUSTELLE.customerId)!;
    baustellen = [{ ...BAUSTELLE, rechnungAn: wer.id }];
    zeige();
    expect(await screen.findByText('Rechnung geht an')).toBeInTheDocument();
    await waitFor(() => expect(angabe('Rechnung geht an')).toHaveTextContent(wer.name));
    await bearbeite();
    await userEvent.click(await screen.findByRole('button', { name: /^Rechnung geht an: (?!ändern)/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateProject).toHaveBeenCalledWith('b1', { rechnungAn: null }, STAND));
  });
});
