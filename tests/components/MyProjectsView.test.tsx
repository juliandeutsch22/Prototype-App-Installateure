import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Project } from '@/types';

/**
 * Die Baustellen des Monteurs — die Ansicht, die er im Auto aufmacht.
 *
 * Hier zählen drei Dinge, und alle drei entscheiden sich daran, ob jemand
 * ankommt und jemanden erreicht: die Route, die Telefonnummer, und die
 * ehrliche Meldung, wenn eines davon fehlt. Eine leere Zeile statt eines
 * Ansprechpartners heisst vor Ort: anrufen im Büro, warten, weiterfahren.
 */

let baustellen: Project[] = [];
let faellt = false;
const listProjectsForEmployee = vi.fn(async () => {
  if (faellt) throw new Error('kein Netz');
  return baustellen;
});
/** Baustellen aus der Einteilung — die, die nicht im Team stehen. */
let perNummer: Project[] = [];
let einsaetze: { projectNumber: string; date: string }[] = [];
const listProjectsByNumbers = vi.fn(async (_c: string, n: string[]) =>
  perNummer.filter((p) => n.includes(p.projectNumber)));
vi.mock('@/lib/db/projects', () => ({
  listProjectsForEmployee: () => listProjectsForEmployee(),
  listProjectsByNumbers: (c: string, n: string[]) => listProjectsByNumbers(c, n),
  listLeistungsumfang: (ids: string[]) => listLeistungsumfang(ids),
}));
/** A-10: der vereinbarte Umfang ohne Preise, eine Anfrage für alle Karten. */
let umfang: unknown[] = [];
const listLeistungsumfang = vi.fn(async (ids: string[]) => { void ids; return umfang; });
vi.mock('@/lib/db/assignments', () => ({
  listUpcomingAssignments: vi.fn(async () => einsaetze),
}));
let abwesend: { userId: string; von: string; bis: string; grund: string | null; zeiten: string | null }[] = [];
// Seit P-2 (Durchsicht 23.11.2026) die eigene Abwesenheit — wie die Datenbank nur die Zeilen des Aufrufers.
vi.mock('@/lib/db/vacations', () => ({
  listAbwesendInRange: vi.fn(async () => abwesend),
  meineAbwesenheit: vi.fn(async () => abwesend.filter((a) => a.userId === 'm1')),
}));
vi.mock('@/lib/time', async () => {
  const echt = await vi.importActual<typeof import('@/lib/time')>('@/lib/time');
  return { ...echt, todayStr: () => '2026-09-24' };
});

const plaene: { wert: { id: string; projectId: string; pfad: string; dateiname: string; mime: string; bytes: number }[] } = { wert: [] };
let plaeneScheitern = false;
vi.mock('@/lib/db/baustellenDokumente', () => ({
  listDokumente: vi.fn(async (_c: string, ids: string[]) => {
    if (plaeneScheitern) throw new Error('kein Netz');
    return plaene.wert.filter((d) => ids.includes(d.projectId));
  }),
  dokumentAdresse: vi.fn(async (d: { pfad: string }) => `https://speicher/${d.pfad}`),
  dokumentBild: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  GUELTIG_SEKUNDEN: 3600,
}));

const NUTZER = {
  uid: 'm1',
  email: 'max@perl.at',
  name: 'Max Mustermann',
  role: 'Mitarbeiter' as const,
  companyId: 'perl',
  docId: 'm1',
};
const module: { wert: Record<string, boolean> | undefined } = { wert: undefined };
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: NUTZER, company: { modules: module.wert } }) }));

const { default: MyProjectsView } = await import('@/features/projects/MyProjectsView');

const zeichne = () => render(<MemoryRouter><MyProjectsView /></MemoryRouter>);

const baustelle = (over: Partial<Project> = {}): Project =>
  ({
    id: 'p1',
    companyId: 'perl',
    projectNumber: '2026-001',
    customerName: 'Familie Huber',
    status: 'Aktiv',
    address: 'Hauptstraße 12, 2700 Wiener Neustadt',
    contactName: 'Frau Huber',
    contactPhone: '0664 1234567',
    ...over,
  }) as Project;

beforeEach(() => {
  // Das Jahr steht nur da, wenn es nicht das laufende ist — die Uhr gehört deshalb zur Prüfung.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 24, 8));
  baustellen = [];
  perNummer = [];
  einsaetze = [];
  abwesend = [];
  listProjectsByNumbers.mockClear();
  faellt = false;
  module.wert = undefined;
  plaene.wert = [];
  plaeneScheitern = false;
  umfang = [];
  listLeistungsumfang.mockClear();
  listProjectsForEmployee.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Meine Baustellen', () => {
  it('führt zur Route und zur Telefonnummer', async () => {
    /*
      Beide sind der Grund, warum diese Ansicht existiert. Als toter Text
      müsste der Monteur die Adresse abtippen — mit dem Telefon in der Hand,
      im Auto.
    */
    baustellen = [baustelle()];
    zeichne();

    const route = await screen.findByRole('link', { name: /in Google Maps öffnen/ });
    expect(route.getAttribute('href')).toContain('Hauptstra');
    expect(screen.getByRole('link', { name: /0664/ }).getAttribute('href')).toBe(
      'tel:+436641234567',
    );
  });

  it('mahnt einen fehlenden Ansprechpartner an, statt eine leere Zeile zu zeigen', async () => {
    baustellen = [baustelle({ contactName: undefined, contactPhone: undefined })];
    zeichne();
    expect(await screen.findByText('Kein Ansprechpartner hinterlegt.')).toBeInTheDocument();
  });

  it('lässt abgeschlossene Baustellen weg', async () => {
    // Eine Arbeitsliste zeigt Arbeit. Was fertig ist, steht im Weg.
    baustellen = [
      baustelle({ id: 'p1', projectNumber: '2026-001', status: 'Aktiv' }),
      baustelle({
        id: 'p2',
        projectNumber: '2026-002',
        customerName: 'Bäckerei Stein',
        status: 'Abgeschlossen',
      }),
    ];
    zeichne();

    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
    expect(screen.queryByText('Bäckerei Stein')).not.toBeInTheDocument();
  });

  it('zeigt eine pausierte Baustelle sehr wohl', async () => {
    // Pausiert heisst „kommt wieder", nicht „vorbei".
    baustellen = [baustelle({ status: 'Pausiert' })];
    zeichne();
    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
  });

  it('sagt bei leerer Liste auch, wer einteilt', async () => {
    zeichne();
    expect(
      await screen.findByText(/Die Einteilung macht die Projektleitung/),
    ).toBeInTheDocument();
  });

  it('unterscheidet einen Ladefehler von „keine Baustellen“', async () => {
    /*
      Beide sehen im Code gleich aus und heissen das Gegenteil. Wer die
      Störung als Aussage liest, fährt nirgendwo hin.
    */
    faellt = true;
    zeichne();
    expect(await screen.findByText(/kein Netz/)).toBeInTheDocument();
    expect(screen.queryByText(/keinem laufenden Baustelle|auf keiner laufenden Baustelle/)).not.toBeInTheDocument();
  });

  it('nennt Nummer, Zeitraum und kalkulierte Stunden', async () => {
    baustellen = [
      baustelle({ startDate: '2026-08-03', endDate: '2026-08-21', estimatedHours: 40 }),
    ];
    zeichne();
    const karte = (await screen.findByText('Familie Huber')).closest('section');
    const bereich = within(karte as HTMLElement);
    expect(bereich.getByText('2026-001')).toHaveClass('zeile-nr');
    // Mit Beschriftung (D1-T9): „03.08.2026 · 40 h kalkuliert“ sagte nicht, was an dem Tag ist.
    expect(bereich.getByText('Zeitraum')).toHaveTextContent('Zeitraum 03.08. – 21.08.');
    expect(bereich.getByText('Kalkuliert')).toHaveTextContent('Kalkuliert 40 Std');
  });

  it('nur der Beginn heißt „Beginn“, ohne beides steht nichts da', async () => {
    baustellen = [baustelle({ startDate: '2026-08-03' }), baustelle({ id: 'p2', projectNumber: '2026-002', customerName: 'Gemeinde' })];
    zeichne();
    expect(await screen.findByText('Beginn')).toHaveTextContent('Beginn 03.08.');
    expect(within(screen.getByText('Gemeinde').closest('section')!).queryByText(/Beginn|Zeitraum|Kalkuliert/)).toBeNull();
  });
});

describe('Der Auftragsumfang', () => {
  it('behält seine Zeilen — aus dem Angebot kommt oft eine Liste', async () => {
    baustellen = [baustelle({ description: 'Bad erneuern:\n- WC tauschen\n\nAus Angebot AN-2026-0001' })];
    zeichne();
    const text = await screen.findByText(/Bad erneuern:/);
    expect(text.textContent).toBe('Bad erneuern:\n- WC tauschen\n\nAus Angebot AN-2026-0001');
    // Ohne diese Klasse fasst der Browser die Umbrüche zu Leerzeichen zusammen.
    expect(text).toHaveClass('whitespace-pre-line');
  });
});

describe('Die Pläne der Baustelle', () => {
  it('stehen an der Karte ihrer Baustelle — und nur dort', async () => {
    baustellen = [baustelle(), baustelle({ id: 'p2', projectNumber: '2026-002', customerName: 'Gemeinde Neudorf' })];
    plaene.wert = [
      { id: 'd1', projectId: 'p1', pfad: 'baustellen/perl/p1/a.pdf', dateiname: 'Grundriss EG.pdf', mime: 'application/pdf', bytes: 2_500_000 },
      { id: 'd2', projectId: 'p1', pfad: 'baustellen/perl/p1/b.jpg', dateiname: 'Foto Schacht.jpg', mime: 'image/jpeg', bytes: 300_000 },
    ];
    zeichne();
    const link = await screen.findByRole('button', { name: 'Grundriss EG.pdf' });
    const karte = link.closest('section')!;
    expect(within(karte).getByText(/Familie Huber/)).toBeInTheDocument();
    expect(within(karte).getByRole('button', { name: 'Foto Schacht.jpg' })).toBeInTheDocument();
    expect(within(karte).getByText(/2,4 MB/)).toBeInTheDocument();
    // Die zweite Baustelle hat keine Pläne — und damit auch keine Rubrik.
    expect(screen.getAllByText('Pläne und Dokumente')).toHaveLength(1);
  });

  it('sagt es, wenn die Pläne nicht geladen werden konnten', async () => {
    baustellen = [baustelle()];
    plaeneScheitern = true;
    zeichne();
    expect(await screen.findByText(/Die Pläne konnten nicht geladen werden/)).toBeInTheDocument();
  });
});

/**
 * Prüflauf L2 (24.09.2026): eingeteilt heisst für den Monteur zugeordnet.
 * Die Baustelle stand unter „Mein Einsatzplan“, hier aber nicht.
 */
describe('Meine Baustellen — auch aus der Einteilung', () => {
  it('zeigt eine Baustelle, auf die er nur eingeteilt ist, mit dem nächsten Einsatz', async () => {
    perNummer = [baustelle({ id: 'p2', projectNumber: '2026-042', customerName: 'Gemeinde Neudorf' })];
    einsaetze = [
      { projectNumber: '2026-042', date: '2026-10-02' },
      { projectNumber: '2026-042', date: '2026-09-28' },
    ];
    zeichne();
    expect(await screen.findByText('Gemeinde Neudorf')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nächster Einsatz Mo 28.09.' })).toHaveAttribute('href', '/my-schedule/mein?tag=2026-09-28');
  });

  it('zeigt eine Baustelle aus Team UND Einteilung nur einmal — und fragt sie nicht doppelt ab', async () => {
    baustellen = [baustelle()];
    einsaetze = [{ projectNumber: '2026-001', date: '2026-09-25' }];
    zeichne();
    expect(await screen.findAllByText('Familie Huber')).toHaveLength(1);
    expect(listProjectsByNumbers).not.toHaveBeenCalled();
  });

  it('sagt ehrlich, wenn es weder noch gibt', async () => {
    zeichne();
    expect(await screen.findByText(/auf keiner laufenden Baustelle und hast keinen kommenden Einsatz/)).toBeInTheDocument();
  });
});

/**
 * Nachtest 01.10.2026, N6: Der Einsatzplan blendet einen Einsatz am Tag einer
 * Krankmeldung aus („das Büro plant ihn neu“) — hier stand er weiter als
 * „nächster Einsatz“.
 */
describe('Meine Baustellen bei Abwesenheit', () => {
  it('nennt den Einsatz an einem abwesenden Tag nicht als nächsten', async () => {
    perNummer = [baustelle({ id: 'p9', projectNumber: 'PR-2026-0189', customerName: 'Familie Gruber' })];
    einsaetze = [
      { projectNumber: 'PR-2026-0189', date: '2026-10-01' },
      { projectNumber: 'PR-2026-0189', date: '2026-10-08' },
    ];
    abwesend = [{ userId: 'm1', von: '2026-09-30', bis: '2026-10-02', grund: null, zeiten: null }];
    zeichne();
    expect(await screen.findByText('Familie Gruber')).toBeInTheDocument();
    expect(screen.queryByText('nächster Einsatz 01.10.2026')).toBeNull();
    expect(screen.getByText('Nächster Einsatz Do 08.10.')).toBeInTheDocument();
    expect(screen.getByText(/am Do 01\.10\. liegt an einem Tag, an dem du\s+abwesend bist — das Büro plant ihn neu/)).toBeInTheDocument();
  });

  it('die Abwesenheit eines Kollegen ändert nichts', async () => {
    perNummer = [baustelle({ id: 'p9', projectNumber: 'PR-2026-0189', customerName: 'Familie Gruber' })];
    einsaetze = [{ projectNumber: 'PR-2026-0189', date: '2026-10-01' }];
    abwesend = [{ userId: 'jemand', von: '2026-10-01', bis: '2026-10-01', grund: null, zeiten: null }];
    zeichne();
    expect(await screen.findByText('Nächster Einsatz Do 01.10.')).toBeInTheDocument();
  });
});

/*
  LINIE „LOT“: höchstens 20 Karten, dann „und N weitere“ — und die Route als
  Hauptaktion der Karte, bevor Auftragsumfang und Pläne kommen.
*/
describe('Meine Baustellen in der Linie „Lot“', () => {
  const viele = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      baustelle({ id: `p${i}`, projectNumber: `2026-${String(i).padStart(3, '0')}`, customerName: `Kunde ${i}` }));

  it('zeigt höchstens 20 Baustellen und dann „und N weitere anzeigen“', async () => {
    baustellen = viele(22);
    zeichne();
    expect(await screen.findByText('Kunde 0')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /in Google Maps öffnen/ })).toHaveLength(20);
    (await screen.findByRole('button', { name: 'und 2 weitere anzeigen' })).click();
    expect(await screen.findByText('Kunde 21')).toBeInTheDocument();
  });

  it('Gegenprobe: bei 20 Baustellen kein „weitere“', async () => {
    baustellen = viele(20);
    zeichne();
    expect(await screen.findByText('Kunde 19')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).toBeNull();
  });

  it('stellt die Route vor den Auftragsumfang', async () => {
    baustellen = [baustelle({ description: 'Bad erneuern' })];
    zeichne();
    const route = await screen.findByRole('link', { name: /in Google Maps öffnen/ });
    const umfang = screen.getByText('Bad erneuern');
    expect(route.compareDocumentPosition(umfang) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

/*
  E72 (09.11.2026): die Adresse als Kontakt mit Symbol statt gefülltem Balken
  „Route: …“ je Karte, der Zustand an fester Stelle unter dem Titel statt
  rechts im Kopf — dort sprang er unter lange Namen.
*/
describe('Meine Baustellen — Adresse und Zustand (E72)', () => {
  it('die Adresse ist ein `.link-kontakt` mit Symbol, kein gefüllter Knopf', async () => {
    baustellen = [baustelle()];
    zeichne();
    const adresse = await screen.findByRole('link', { name: /in Google Maps öffnen/ });
    expect(adresse.className).toContain('link-kontakt');
    expect(adresse.className).not.toContain('mb-route');
    expect(adresse.querySelector('svg')).not.toBeNull();
    expect(adresse).toHaveTextContent('Hauptstraße 12, 2700 Wiener Neustadt');
  });

  it('der Zustand steht im Körper der Karte, nicht im Kopf', async () => {
    baustellen = [baustelle({ customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118' })];
    zeichne();
    const stand = await screen.findByText('Aktiv');
    expect(stand.closest('.karte-kopf')).toBeNull();
    expect(stand.closest('.karte')).not.toBeNull();
  });
});

/*
  DIE WEGE AN DER BAUSTELLE (D1-C5): Material, Nachricht und Schein gab es nur
  am Einsatz — von der Karte aus führte keiner weiter. jsdom kennt die Breiten
  nicht, darum stehen beide Formen da: die Leiste (Handy) und Knopf und Links.
*/
describe('Die Wege an der Baustelle', () => {
  it('Leiste am Fuß jeder Karte: Anfordern, Nachricht, Schein — mit dieser Baustelle', async () => {
    baustellen = [baustelle()];
    zeichne();
    const karte = (await screen.findByText('Familie Huber')).closest('section')!;
    const leiste = within(karte.querySelector<HTMLElement>('.einsatz-wegeleiste')!);
    expect(leiste.getByRole('link', { name: 'Material anfordern' })).toHaveAttribute('href', '/material?projekt=2026-001');
    expect(leiste.getByRole('button', { name: 'Nachricht zur Baustelle' })).toBeInTheDocument();
    expect(leiste.getByRole('link', { name: 'Schein schreiben' })).toHaveAttribute('href', '/worksheet?projekt=2026-001');
  });

  it('was der Betrieb ausgeschaltet hat, wird nicht angeboten (Gegenprobe: oben)', async () => {
    baustellen = [baustelle()];
    module.wert = { material: false, scheine: false, nachrichten: false };
    zeichne();
    await screen.findByText('Familie Huber');
    expect(screen.queryByRole('link', { name: /Material anfordern|Schein schreiben/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Nachricht zur Baustelle' })).toBeNull();
  });

  it('ohne Einsatzplan ist der nächste Einsatz Text, kein Verweis ins Leere', async () => {
    perNummer = [baustelle()];
    einsaetze = [{ projectNumber: '2026-001', date: '2026-09-28' }];
    module.wert = { einsatzplanung: false };
    zeichne();
    expect(await screen.findByText('Nächster Einsatz Mo 28.09.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Nächster Einsatz/ })).toBeNull();
  });
});

/*
  A-10 (Durchsicht 23.11.2026): was laut Angebot vereinbart ist. Gegenprobe:
  ohne `VereinbarterUmfang` auf der Karte ist die erste Prüfung rot.
*/
describe('Vereinbarter Umfang (A-10)', () => {
  const zeile = (label: string, menge: number, einheit: string) => ({ art: 'position', label, menge, einheit, arbeitszeit: false });
  it('steht an der richtigen Baustelle, zugeklappt mit Zahl, Angebot vor Nachtrag — eine Anfrage für alle', async () => {
    baustellen = [baustelle(), baustelle({ id: 'p2', projectNumber: '2026-002', customerName: 'Pension Alpenblick' })];
    umfang = [
      { projekt: 'p1', angebot: 'q1', nummer: 'AN-2026-0102', nachtrag: false, positionen: [{ art: 'titel', label: 'Bad', menge: 0, einheit: '', arbeitszeit: false }, zeile('Waschtisch', 2, 'Stk'), zeile('Rohr', 7.5, 'm')] },
      { projekt: 'p1', angebot: 'q2', nummer: 'AN-2026-0110', nachtrag: true, positionen: [zeile('Duschwand', 1, 'Stk')] },
    ];
    zeichne();
    const abschnitt = (await screen.findByText('Vereinbarter Umfang')).closest('details')!;
    expect(abschnitt).not.toHaveAttribute('open');
    expect(within(abschnitt).getByText('3 Positionen laut Angebot')).toBeInTheDocument();
    expect(within(abschnitt).getAllByRole('listitem', { hidden: true }).map((z) => z.textContent)).toEqual([
      'Bad', 'Waschtisch2\u00a0Stk', 'Rohr7,5\u00a0m', 'Duschwand1\u00a0Stk',
    ]);
    // Der Monteur öffnet das Angebot nicht — also kein Verweis darauf.
    expect(within(abschnitt).queryByRole('link', { hidden: true })).toBeNull();
    expect(abschnitt.closest('section')).toHaveTextContent('Familie Huber');
    expect(listLeistungsumfang).toHaveBeenCalledTimes(1);
    expect([...listLeistungsumfang.mock.calls[0][0]].sort()).toEqual(['p1', 'p2']);
  });

  it('gleich geblieben: ohne Angebot steht nichts da; mit abgeschaltetem Modul wird nicht gefragt', async () => {
    baustellen = [baustelle()];
    const { unmount } = zeichne();
    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
    expect(screen.queryByText('Vereinbarter Umfang')).toBeNull();
    unmount();
    listLeistungsumfang.mockClear();
    module.wert = { angebote: false };
    zeichne();
    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
    expect(listLeistungsumfang).not.toHaveBeenCalled();
  });

  it('kommt er nicht, sagt es die Seite — die Baustellen stehen trotzdem da', async () => {
    baustellen = [baustelle()];
    listLeistungsumfang.mockRejectedValueOnce(new Error('kein Netz'));
    zeichne();
    expect(await screen.findByText(/Der vereinbarte Umfang/)).toBeInTheDocument();
    expect(screen.getByText('Familie Huber')).toBeInTheDocument();
  });
});
