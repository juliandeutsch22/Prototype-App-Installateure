import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handlung } from './handlung';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';
import type { Customer, Liegenschaft, LiegenschaftBeteiligter, LiegenschaftTop, Project, Wartung } from '@/types';

/**
 * DIE AKTE EINER LIEGENSCHAFT (M02c, A09).
 *
 * - Tops und Beteiligte mit Rolle; wer nicht mehr gilt, steht unter „Früher“, wer erst später gilt, unter „Künftig“;
 * - Baustellen (und Wartungen) der Liegenschaft, je Top gefiltert — das Top
 *   steht in der Adresse und geht an die Abfrage;
 * - „Entfernen“ eines Beteiligten fragt und sagt, dass die Angaben auch aus
 *   dem Verlauf gehen; „Zum Kunden machen“ mit derselben Rückfrage wie die
 *   Kundenliste, wenn es den Namen schon gibt;
 * - wer nicht Kunden pflegen darf, liest nur.
 *
 * Gegenprobe: ohne `LiegenschaftView.tsx` gibt es nichts zu zeigen — rot;
 * ohne den Filter an der Abfrage der Fall „je Top“.
 */

const LID = '00000000-0000-4000-8000-000000000001';
const L: Liegenschaft = { id: LID, companyId: 'perl', bezeichnung: 'WHA Hauptstraße 12', anschrift: 'Hauptstraße 12, 1010 Wien', aktiv: true };
const TOPS: LiegenschaftTop[] = [
  { id: 't1', companyId: 'perl', liegenschaftId: LID, bezeichnung: 'Top 1', lage: 'EG', aktiv: true },
  { id: 't2', companyId: 'perl', liegenschaftId: LID, bezeichnung: 'Top 2', lage: '1. OG', aktiv: true },
];
const HV: Customer & { id: string } = { id: 'hv', companyId: 'perl', name: 'Muster Hausverwaltung', address: 'Ring 1, 1010 Wien' } as Customer & { id: string };
let BETEILIGTE: LiegenschaftBeteiligter[] = [];
const BAUSTELLE = { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Muster Hausverwaltung', status: 'Aktiv', topId: 't2', topBezeichnung: 'Top 2' } as Project & { id: string };

const listBaustellen = vi.fn<(c: string, l: string, top: string | null, max?: number) => Promise<(Project & { id: string })[]>>(async (_c, _l, top) => (top && top !== 't2' ? [] : [BAUSTELLE]));
let baustellenZahl = 1;
const beteiligterEntfernen = vi.fn<(id: string) => Promise<void>>(async () => undefined);
const beteiligterZuKunde = vi.fn<(id: string) => Promise<string>>(async () => 'neuer-kunde');
const beteiligterAendern = vi.fn<(id: string, d: unknown) => Promise<void>>(async () => undefined);
const beteiligterAnlegen = vi.fn<(...a: unknown[]) => Promise<string>>(async () => 'b-neu');
const topAnlegen = vi.fn<(...a: unknown[]) => Promise<string>>(async () => 't-neu');
const topAendern = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
vi.mock('@/lib/db/liegenschaften', () => ({
  AKTE_GRENZE: 100,
  getLiegenschaft: vi.fn(async () => L),
  listTops: vi.fn(async () => TOPS),
  listBeteiligte: vi.fn(async () => BETEILIGTE),
  listBaustellenDerLiegenschaft: (c: string, l: string, t: string | null, max?: number) => listBaustellen(c, l, t, max),
  zaehleBaustellenDerLiegenschaft: async () => baustellenZahl,
  zaehleWartungenDerLiegenschaft: async () => 0,
  listWartungenDerLiegenschaft: vi.fn(async () => [] as Wartung[]),
  beteiligterEntfernen: (id: string) => beteiligterEntfernen(id),
  beteiligterZuKunde: (id: string) => beteiligterZuKunde(id),
  beteiligterAendern: (id: string, d: unknown) => beteiligterAendern(id, d),
  beteiligterAnlegen: (...a: unknown[]) => beteiligterAnlegen(...a),
  liegenschaftLoeschen: vi.fn(async () => undefined),
  liegenschaftAendern: vi.fn(async () => undefined),
  topAnlegen: (...a: unknown[]) => topAnlegen(...a),
  topAendern: (...a: unknown[]) => topAendern(...a),
  topLoeschen: vi.fn(async () => undefined),
}));
let gleichnamige: (Customer & { id: string })[] = [];
vi.mock('@/lib/db/customers', () => ({
  listCustomersByIds: vi.fn(async (_c: string, ids: string[]) => [HV].filter((k) => ids.includes(k.id))),
  searchCustomers: vi.fn(async () => gleichnamige),
  kundenNachNamen: vi.fn(async () => []),
}));
vi.mock('@/lib/db/objektVerlauf', () => ({ listObjektVerlauf: vi.fn(async () => ({ zeilen: [], weiter: null })) }));

let nutzer: Record<string, unknown> = {};
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: nutzer, company: { id: 'perl', name: 'Perl', modules: { 'kunden.liegenschaften': true } }, einblick: null }),
}));

const { default: LiegenschaftView } = await import('@/features/liegenschaften/LiegenschaftView');

function Adresse() {
  const loc = useLocation();
  return <output data-testid="adresse">{loc.pathname}{loc.search}</output>;
}
const zeige = (start = `/liegenschaften/${LID}`) => render(
  <MemoryRouter initialEntries={[start]}>
    <ToastProvider>
      <Routes>
        <Route path="/liegenschaften/:id" element={<><LiegenschaftView /><Adresse /></>} />
      </Routes>
    </ToastProvider>
  </MemoryRouter>,
);

beforeEach(() => {
  zwischenspeicherFuer(null, null);
  zwischenspeicherFuer('gf', 'perl');
  nutzer = { uid: 'gf', companyId: 'perl', role: 'Geschäftsführung', name: 'Carla' };
  gleichnamige = [];
  BETEILIGTE = [
    { id: 'b1', companyId: 'perl', liegenschaftId: LID, rolle: 'hausverwaltung', customerId: 'hv' },
    { id: 'b2', companyId: 'perl', liegenschaftId: LID, topId: 't2', rolle: 'nutzer', name: 'Max Mieter', telefon: '0664 1' },
    { id: 'b3', companyId: 'perl', liegenschaftId: LID, topId: 't1', rolle: 'nutzer', name: 'Alt Mieter', gueltigBis: '2020-01-31' },
  ];
  baustellenZahl = 1;
  listBaustellen.mockClear();
  beteiligterEntfernen.mockClear();
  beteiligterZuKunde.mockClear();
  beteiligterAendern.mockClear();
});

describe('Tops und Beteiligte', () => {
  /*
    PRÜFUNG 24.12.2026: kam nur die Antwort nicht an, entstand der Beteiligte
    ein zweites Mal, und beim Top hieß es „gibt es schon“. Der zweite Versuch
    trägt dieselbe Kennung, das nächste Fenster eine neue.
  */
  it.each([
    ['Top anlegen', topAnlegen, async (ev: ReturnType<typeof userEvent.setup>, f: HTMLElement) => {
      await ev.type(within(f).getByLabelText(/^Bezeichnung/), 'Top 9');
    }],
    ['Beteiligten eintragen', beteiligterAnlegen, async (ev: ReturnType<typeof userEvent.setup>, f: HTMLElement) => {
      await ev.selectOptions(within(f).getByLabelText(/^Rolle/), 'nutzer');
      await ev.click(within(f).getByRole('button', { name: 'Freie Angaben' }));
      await ev.type(within(f).getByLabelText(/^Name/), 'Neu Mieter');
    }],
  ] as const)('%s: ein zweiter Versuch trägt dieselbe Kennung, das nächste Fenster eine neue', async (name, anlegen, ausfuellen) => {
    const ev = userEvent.setup();
    anlegen.mockClear();
    anlegen.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige();
    for (const versuche of [2, 1]) {
      await ev.click(await waitFor(() => handlung({ name })));
      const form = await screen.findByRole('form', { name });
      await ausfuellen(ev, form);
      for (let i = 0; i < versuche; i += 1) {
        const bisher = anlegen.mock.calls.length;
        await ev.click(form.querySelector<HTMLButtonElement>('button[type="submit"]')!);
        await waitFor(() => expect(anlegen).toHaveBeenCalledTimes(bisher + 1));
        if (i < versuche - 1) expect(await within(form).findByRole('alert')).toHaveTextContent(/Keine Verbindung/);
      }
      await waitFor(() => expect(screen.queryByRole('form', { name })).toBeNull());
    }
    const [eins, zwei, drei] = anlegen.mock.calls.map((c) => c[3]);
    expect(eins).toMatch(/^[0-9a-f-]{36}$/);
    expect(zwei).toBe(eins);
    expect(drei).not.toBe(eins);
  });

  // GEGENPROBE (gesehen): vorher dieselbe Kennung — der erste Eintrag wäre überschrieben.
  it.each([
    ['Top anlegen', topAnlegen, /^Bezeichnung/, false],
    ['Beteiligten eintragen', beteiligterAnlegen, /^Name/, true],
  ] as const)('%s: ein anderer Name ist ein anderer Eintrag (K4)', async (name, anlegen, feld, frei) => {
    const ev = userEvent.setup();
    anlegen.mockClear();
    anlegen.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige();
    await ev.click(await waitFor(() => handlung({ name })));
    const form = await screen.findByRole('form', { name });
    if (frei) {
      await ev.selectOptions(within(form).getByLabelText(/^Rolle/), 'nutzer');
      await ev.click(within(form).getByRole('button', { name: 'Freie Angaben' }));
    }
    await ev.type(within(form).getByLabelText(feld), 'Neu 1');
    const senden = () => ev.click(form.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await senden();
    expect(await within(form).findByRole('alert')).toHaveTextContent(/Keine Verbindung/);
    await ev.type(within(form).getByLabelText(feld), '2');
    await senden();
    await waitFor(() => expect(anlegen).toHaveBeenCalledTimes(2));
    const [eins, zwei] = anlegen.mock.calls.map((c) => c[3]);
    expect(zwei).toMatch(/^[0-9a-f-]{36}$/);
    expect(zwei).not.toBe(eins);
  });

  it('zeigt Tops mit Lage und Beteiligte mit Rolle; wer nicht mehr gilt, steht unter „Früher“', async () => {
    zeige();
    expect(await screen.findByRole('heading', { name: 'WHA Hauptstraße 12' })).toBeInTheDocument();
    expect(await waitFor(() => handlung({ name: /Top 2/ }))).toBeInTheDocument();
    expect(await waitFor(() => handlung({ name: /Muster Hausverwaltung/ }))).toBeInTheDocument();
    // V11: höchstens ein Punkt je Zeile, die dritte Angabe beginnt eine neue — gefallen ist keine.
    const angaben = [...document.querySelectorAll('#l-beteiligte .zeile-meta')].map((e) => e.textContent?.replace(/\s+/g, ' '));
    expect(angaben).toContainEqual(expect.stringMatching(/^Hausverwaltung · ganze Liegenschaft Kunde/));
    expect(angaben).toContainEqual(expect.stringMatching(/^Nutzer bzw\. Mieter · Top 2 0664 1/));
    const frueher = screen.getByRole('region', { name: 'Früher' });
    expect(handlung({ name: /Alt Mieter/ }, frueher)).toBeInTheDocument();
  });

  /*
    KÜNFTIG IST NICHT FRÜHER. Wer erst ab einem späteren Tag gilt (der neue
    Mieter ab nächstem Monat), stand unter „Früher“ — als wäre er schon weg.
    Gegenprobe: mit der alten Zweiteilung gibt es keinen Bereich „Künftig“,
    und „Neu Mieter“ steht unter „Früher“.
  */
  it('wer erst später gilt, steht unter „Künftig“ — nicht unter „Früher“', async () => {
    BETEILIGTE.push(
      { id: 'b4', companyId: 'perl', liegenschaftId: LID, topId: 't1', rolle: 'nutzer', name: 'Neu Mieter', gueltigAb: '2099-02-01' },
      { id: 'b5', companyId: 'perl', liegenschaftId: LID, topId: 't1', rolle: 'eigentuemer', name: 'Jetzt Eigentümer', gueltigAb: '2020-02-01', gueltigBis: '2099-12-31' },
    );
    zeige();
    const kuenftig = await screen.findByRole('region', { name: 'Künftig' });
    expect(handlung({ name: /Neu Mieter/ }, kuenftig)).toBeInTheDocument();
    expect(within(kuenftig).queryByRole('button', { name: /Alt Mieter/ })).toBeNull();
    const frueher = screen.getByRole('region', { name: 'Früher' });
    expect(handlung({ name: /Alt Mieter/ }, frueher)).toBeInTheDocument();
    expect(within(frueher).queryByRole('button', { name: /Neu Mieter/ })).toBeNull();
    // Wer heute gilt, steht oben, in keiner der beiden Gruppen.
    const jetzt = handlung({ name: /Jetzt Eigentümer/ });
    expect(kuenftig.contains(jetzt) || frueher.contains(jetzt)).toBe(false);
    // Die Reihenfolge: heute, künftig, früher.
    expect(jetzt.compareDocumentPosition(kuenftig) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(kuenftig.compareDocumentPosition(frueher) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Erhaltung: ohne künftige Beteiligte kein leerer Bereich „Künftig“', async () => {
    zeige();
    await screen.findByRole('region', { name: 'Früher' });
    expect(screen.queryByRole('region', { name: 'Künftig' })).toBeNull();
  });

  it('Entfernen fragt und sagt, dass Name, Telefon und E-Mail auch aus dem Verlauf gehen', async () => {
    const ev = userEvent.setup();
    zeige();
    await ev.click(await waitFor(() => handlung({ name: /Max Mieter/ })));
    // Das Unumkehrbare im ⋯ des Fensters (U4), die Rückfrage folgt.
    await ev.click(await waitFor(() => handlung({ name: 'Entfernen …' })));
    const frage = await screen.findByRole('dialog', { name: 'Beteiligten entfernen?' });
    expect(frage).toHaveTextContent(/auch aus dem Änderungsverlauf/);
    await ev.click(handlung({ name: 'Entfernen' }, frage));
    await waitFor(() => expect(beteiligterEntfernen).toHaveBeenCalledWith('b2'));
  });

  it('„Zum Kunden machen“ — ohne Namensgleichen gleich, mit ihnen erst die Rückfrage wie in der Kundenliste', async () => {
    const ev = userEvent.setup();
    zeige();
    await ev.click(await waitFor(() => handlung({ name: /Max Mieter/ })));
    await ev.click(await waitFor(() => handlung({ name: 'Zum Kunden machen' })));
    await waitFor(() => expect(beteiligterZuKunde).toHaveBeenCalledWith('b2'));

    beteiligterZuKunde.mockClear();
    gleichnamige = [{ id: 'k9', companyId: 'perl', name: 'Max Mieter', address: 'Hof 3, 1020 Wien' } as Customer & { id: string }];
    await ev.click(await waitFor(() => handlung({ name: /Max Mieter/ })));
    await ev.click(await waitFor(() => handlung({ name: 'Zum Kunden machen' })));
    const frage = await screen.findByRole('dialog', { name: 'Gleicher Name — trotzdem anlegen?' });
    expect(frage).toHaveTextContent(/Es gibt schon „Max Mieter“ \(Hof 3, 1020 Wien\)/);
    expect(beteiligterZuKunde).not.toHaveBeenCalled();
    await ev.click(handlung({ name: 'Max Mieter (Hof 3, 1020 Wien) übernehmen' }, frage));
    await waitFor(() => expect(beteiligterAendern).toHaveBeenCalledWith('b2', { customerId: 'k9', name: null, telefon: null, email: null }));
    expect(beteiligterZuKunde).not.toHaveBeenCalled();
  });

  it('der nächste Schritt ist die Hauptaktion, „Bearbeiten“ steht ruhig daneben (V11)', async () => {
    // Gegenprobe: vorher war „Bearbeiten“ gefüllt und „Neue Baustelle“ lag im ⋯.
    const ev = userEvent.setup();
    zeige();
    const neu = await screen.findByRole('button', { name: 'Neue Baustelle' });
    expect(neu).toHaveClass('bg-brand');
    expect(within(neu.closest('.seitenkopf') as HTMLElement).getByRole('button', { name: 'Bearbeiten' })).not.toHaveClass('bg-brand');
    await ev.click(screen.getByRole('button', { name: /^Weitere Aktionen für Liegenschaft/ }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Neuer Eingang', 'Neues Angebot', 'Neue Wartung', 'Liegenschaft löschen']);
  });

  it('wer nicht Kunden pflegen darf, liest nur — keine Knöpfe zum Anlegen, Entfernen oder Bearbeiten', async () => {
    nutzer = { uid: 'b', companyId: 'perl', role: 'Buchhaltung', name: 'Berta', kundenPflegen: false };
    zeige();
    expect(await screen.findByText('Max Mieter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Top anlegen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Beteiligten eintragen' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Max Mieter/ })).toBeNull();
    // Der Kunde unter den Beteiligten führt in seine Akte.
    expect(screen.getByRole('link', { name: /Muster Hausverwaltung/ })).toHaveAttribute('href', '/customers/hv');
  });
});

describe('Baustellen je Top', () => {
  it('ohne Wartung trägt der Leersatz den ersten Schritt (D2-I9)', async () => {
    zeige(`/liegenschaften/${LID}?bereich=arbeiten`);
    const satz = await screen.findByText(/^Keine Wartung in dieser Liegenschaft\./);
    expect(within(satz).getByRole('button', { name: 'Neue Wartung' })).toBeInTheDocument();
  });

  it('zeigt die Baustellen der Liegenschaft mit ihrem Top; der Filter geht an die Abfrage und in die Adresse', async () => {
    const ev = userEvent.setup();
    zeige(`/liegenschaften/${LID}?bereich=arbeiten`);
    expect(await screen.findByRole('link', { name: /Muster Hausverwaltung/ })).toHaveAttribute('href', '/admin-projects/p1');
    const zeile = screen.getByRole('link', { name: /Muster Hausverwaltung/ }).closest('li')!;
    expect(zeile.querySelector('.zeile-meta')).toHaveTextContent('Top 2');
    // V11: der Stand mit seinem Zeichen in der Zustandsspalte statt als Wort im grauen Text.
    expect(within(zeile).getByText('Aktiv')).toHaveClass('stand');
    expect(listBaustellen).toHaveBeenLastCalledWith('perl', LID, null, 100);
    await ev.selectOptions(screen.getByLabelText('Top'), 'Top 1 (EG)');
    await waitFor(() => expect(listBaustellen).toHaveBeenLastCalledWith('perl', LID, 't1', 100));
    expect(await screen.findByText('Für dieses Top noch keine Baustelle.')).toBeInTheDocument();
    expect(screen.getByTestId('adresse')).toHaveTextContent('top=t1');
  });
});

/*
  GRENZE 16 (4.10). Nach hundert Baustellen endete die Akte mit „ältere in der
  Baustellenliste“ — die aber nicht nach der Liegenschaft filtert.
  GEGENPROBE (gesehen, Akte von vorher): kein Knopf, die 101. fehlt.
*/
describe('Baustellen vollständig (Grenze 16)', () => {
  const viele = (n: number) => Array.from({ length: n }, (_, i) => ({ ...BAUSTELLE, id: `p${i}`, projectNumber: `B-${i}` }));

  it('sagt, wie viele es sind, und lädt nach, bis alle da sind — was schon dasteht, bleibt', async () => {
    baustellenZahl = 143;
    const ev = userEvent.setup();
    listBaustellen.mockImplementation(async (_c, _l, _t, max) => viele(143).slice(0, max));
    zeige(`/liegenschaften/${LID}?bereich=arbeiten`);
    const karte = (await screen.findByText('100 von 143 geladen.')).closest('section') as HTMLElement;
    expect(within(karte).getByRole('heading', { name: 'Baustellen (143)' })).toBeInTheDocument();
    expect(within(karte).getAllByRole('listitem')).toHaveLength(100);

    // Scheitert das Nachladen, bleiben die hundert stehen, und derselbe Knopf versucht es noch einmal.
    listBaustellen.mockRejectedValueOnce(new Error('Failed to fetch'));
    await ev.click(within(karte).getByRole('button', { name: 'Weitere Baustellen laden' }));
    expect(await within(karte).findByText(/konnten nicht geladen werden/)).toBeInTheDocument();
    expect(within(karte).getAllByRole('listitem')).toHaveLength(100);

    await ev.click(within(karte).getByRole('button', { name: 'Weitere Baustellen laden' }));
    await waitFor(() => expect(within(karte).getAllByRole('listitem')).toHaveLength(143));
    expect(listBaustellen).toHaveBeenLastCalledWith('perl', LID, null, 200);
    expect(within(karte).queryByRole('button', { name: 'Weitere Baustellen laden' })).toBeNull();
  });

  it('Erhaltung: bis hundert kein Hinweis und kein Knopf', async () => {
    baustellenZahl = 3;
    listBaustellen.mockImplementation(async () => viele(3));
    zeige(`/liegenschaften/${LID}?bereich=arbeiten`);
    expect(await screen.findByRole('heading', { name: 'Baustellen (3)' })).toBeInTheDocument();
    expect(screen.queryByText(/geladen\./)).toBeNull();
  });
});

/* D2-B1, D2-A18 (a): dieselbe Form wie Kunden- und Baustellenakte. Gegenprobe: vorher keine Kontextspalte. */
describe('Kontext der Akte', () => {
  it('nennt Anschrift und wen man anruft — nicht jeden Mieter', async () => {
    BETEILIGTE.push({ id: 'b6', companyId: 'perl', liegenschaftId: LID, rolle: 'betreiber', name: 'Haus Technik', telefon: '01 555' });
    zeige();
    const kontext = await screen.findByRole('complementary', { name: 'Kontext der Akte' });
    expect(within(kontext).getByRole('link', { name: /Hauptstraße 12, 1010 Wien/ })).toBeInTheDocument();
    expect(await within(kontext).findByText('Haus Technik')).toBeInTheDocument();
    expect(within(kontext).queryByText('Max Mieter')).toBeNull();
  });

  it('mit gewähltem Top steht sein Mieter dabei', async () => {
    zeige(`/liegenschaften/${LID}?bereich=arbeiten&top=t2`);
    const kontext = await screen.findByRole('complementary', { name: 'Kontext der Akte' });
    expect(await within(kontext).findByText('Max Mieter')).toBeInTheDocument();
  });
});

/* E-F11: kein Fenster dieser Akte schließt still über einer Eingabe. Gegenprobe: vorher war alles weg, ohne Frage. */
describe('Fenster der Akte', () => {
  it('Ändern: Schließen mit Änderungen fragt; die Zeile bleibt markiert, solange das Fenster offen ist (D2-I7)', async () => {
    const ev = userEvent.setup();
    zeige();
    const zeile = (await waitFor(() => handlung({ name: /Top 2/ }))).closest('li')!;
    await ev.click(handlung({ name: /Top 2/ }));
    expect(zeile).toHaveAttribute('aria-current', 'true');
    const fenster = await screen.findByRole('dialog', { name: 'Top 2 ändern' });
    await ev.type(within(fenster).getByLabelText('Notiz'), 'Gang links');
    await ev.click(within(fenster).getByRole('button', { name: 'Schließen' }));
    const frage = await screen.findByRole('dialog', { name: 'Ungespeicherte Änderungen verwerfen?' });
    await ev.click(within(frage).getByRole('button', { name: 'Abbrechen' }));
    await ev.click(within(fenster).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(topAendern).toHaveBeenCalledWith('t2', { bezeichnung: 'Top 2', lage: '1. OG', notiz: 'Gang links', aktiv: true }));
    await waitFor(() => expect(zeile.isConnected && zeile.hasAttribute('aria-current')).toBe(false));
  });

  it('Anlegen: der Entwurf bleibt, und das Fenster sagt es', async () => {
    const ev = userEvent.setup();
    zeige();
    await ev.click(await waitFor(() => handlung({ name: 'Top anlegen' })));
    await ev.type(await screen.findByLabelText(/^Bezeichnung/), 'Top 7');
    await ev.click(screen.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await ev.click(handlung({ name: 'Top anlegen' }));
    expect(await screen.findByLabelText(/^Bezeichnung/)).toHaveValue('Top 7');
    expect(screen.getByRole('button', { name: 'Entwurf verwerfen' })).toBeInTheDocument();
  });
});
