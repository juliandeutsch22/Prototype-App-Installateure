import type { VorgemerkterSchein } from '@/features/worksheets/vorgemerkt';
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { forwardRef, useEffect, useImperativeHandle } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Assignment, Material, Project, WorkSheet, WorkSheetZeit } from '@/types';
import { todayStr } from '@/lib/time';
import type { NewWorkSheet } from '@/lib/db/workSheets';
import { kanonischerInhalt } from '@shared/scheinHash';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * Der Handwerksschein war ein Formular ohne Anschluss: er stand in einem
 * eigenen Bereich, und die erste Frage darin war „welche Baustelle?" — an
 * einen Monteur gestellt, der gerade von genau dieser Baustelle kommt.
 *
 * Diese Tests halten den Anschluss fest: die Einsätze des Tages stehen oben,
 * bei einem einzigen wird vorausgewählt, und der Abschluss-Knopf ist gesperrt,
 * solange die Stammdaten fehlen — statt anklickbar zu sein und nichts zu tun.
 */

const heute = todayStr();

const projekte: (Project & { id: string })[] = [
  {
    id: 'p1',
    companyId: 'perl',
    projectNumber: 'B-001',
    customerName: 'Familie Huber',
    address: 'Hauptstraße 12',
    contactPhone: '0664 1234567',
    status: 'Aktiv',
    billingMode: 'Regie',
  },
];

const einsaetze: (Assignment & { id: string })[] = [
  {
    id: 'a1',
    companyId: 'perl',
    userId: 'm1',
    userName: 'Max Mustermann',
    projectNumber: 'B-001',
    date: heute,
  } as Assignment & { id: string },
];

const materialien: (Material & { id: string })[] = [
  {
    id: 'mat1',
    companyId: 'perl',
    name: 'Eckventil 1/2 Zoll',
    category: 'Armaturen',
    articleNumber: 'EV-12',
    unit: 'Stk',
    stock: 40,
  } as Material & { id: string },
];

const listAssignmentsForUserInRange = vi.fn(async () => einsaetze);
const listProjectsByNumbers = vi.fn(async () => projekte);

// V5: die Rüstliste des Scheintags (MaterialErfassen) — hier keine.
vi.mock('@/lib/db/vacations', () => ({ meineAbwesenheit: async () => [] }));
vi.mock('@/lib/db/einsatzMaterial', () => ({ listEinsatzMaterialForDate: async () => [] }));
vi.mock('@/lib/db/assignments', () => ({
  listAssignmentsForUserInRange: () => listAssignmentsForUserInRange(),
  meinNaechsterArbeitstag: async () => null,
}));
const listActiveProjects = vi.fn(async () => projekte);
vi.mock('@/lib/db/projects', () => ({
  listActiveProjects: () => listActiveProjects(),
  listRecentProjects: () => listActiveProjects(),
  listProjectsByNumbers: () => listProjectsByNumbers(),
  listLeistungsumfang: (ids: string[]) => listLeistungsumfang(ids),
}));
/** A-10: der vereinbarte Umfang der gewählten Baustelle. */
const listLeistungsumfang = vi.fn(async (ids: string[]): Promise<unknown[]> => { void ids; return []; });
const listMaterials = vi.fn(async () => materialien);
vi.mock('@/lib/db/materials', () => ({
  listMaterials: () => listMaterials(),
}));
const createWorkSheet = vi.fn<(a0: string, a1: NewWorkSheet) => Promise<string>>(async () => 's1');
const updateWorkSheetDraft = vi.fn<(a0: string, a1: Partial<NewWorkSheet>) => Promise<void>>(
  async () => undefined,
);
type Unterschrift = { name: string; bild: string; geraetZeit: number };
const signWorkSheet = vi.fn<(a0: string, a1: Unterschrift, a2: Unterschrift, a3?: string) => Promise<void>>(
  async () => undefined,
);
let entwurf: (WorkSheet & { id: string }) | undefined;
const getWorkSheet = vi.fn(async () => entwurf);
let bestehendeScheine: (WorkSheet & { id: string })[] = [];
const listWorkSheetsForProject = vi.fn(async () => bestehendeScheine);
/*
  Die Fotoliste wird SOFORT nach jedem Upload ans Dokument geschrieben, nicht
  erst beim Speichern — sonst bliebe ein Bild im Storage zurück, auf das kein
  Dokument zeigt, wenn der Monteur das Fenster schliesst.
*/
const fotosFestgeschrieben = vi.fn(async () => undefined);
/** Was von einem Schein noch im Gerät wartet (E49) — im Normalfall nichts: alles ist angekommen. */
const scheinWartet = vi.fn<(id: string) => Promise<VorgemerkterSchein | undefined>>(async () => undefined);

vi.mock('@/lib/db/workSheets', () => ({
  createWorkSheet: (companyId: string, e: NewWorkSheet) => createWorkSheet(companyId, e),
  updateWorkSheetDraft: (id: string, data: Partial<NewWorkSheet>) =>
    updateWorkSheetDraft(id, data),
  getWorkSheet: () => getWorkSheet(),
  signWorkSheet: (id: string, m: Unterschrift, k: Unterschrift, p?: string) => signWorkSheet(id, m, k, p),
  listWorkSheetsForProject: () => listWorkSheetsForProject(),
  fotosAmEntwurf: (...a: unknown[]) => fotosFestgeschrieben(...(a as [])),
  vorbereiten: () => callScheinVorbereiten(),
  scheinWartet: (id: string) => scheinWartet(id),
}));
/*
  Die Foto-Schicht. Sie kapselt Canvas und Firebase Storage — beides gibt es
  in jsdom nicht, und beides ist nicht das, was hier geprüft wird. Geprüft
  wird, was die Ansicht damit MACHT: dass sie den Entwurf anlegt, das Bild
  anhängt, einen gescheiterten Upload stehen lässt statt ihn zu verschlucken,
  und vor dem Unterschreiben warnt.
*/
const komprimiere = vi.fn(async (b: Blob) => b);
const fotoHochladen = vi.fn<(a0: string, a1: string, a2: Blob, a3: number) => Promise<unknown>>(async () => ({
  pfad: 'scheine/perl/s1/aaa.jpg',
  hash: 'aaa',
  bytes: 340_000,
  geraetZeit: 1,
}));
const fotoEntfernen = vi.fn<(a0: string) => Promise<void>>(async () => undefined);
const fotoAdresse = vi.fn<(a0: string) => Promise<string>>(async (p: string) => `https://signiert/${p}`);
vi.mock('@/lib/db/scheinFotos', () => ({
  komprimiere: (b: Blob) => komprimiere(b),
  fotoHochladen: (c: string, s: string, b: Blob, z: number) => fotoHochladen(c, s, b, z),
  fotoEntfernen: (p: string) => fotoEntfernen(p),
  fotoAdresse: (p: string) => fotoAdresse(p),
}));

/*
  Das Unterschriftsfeld zeichnet auf ein Canvas — in jsdom gibt es keins. Der
  Doppelgänger bietet stattdessen einen Knopf je Feld an und liefert ein
  festes Bild zurück. Geprüft wird hier ohnehin nicht das Zeichnen (dafür gibt
  es `SignaturePad.test.tsx`), sondern was die Ansicht mit dem Ergebnis tut.
*/
/*
  Wie oft ein Unterschriftsfeld EINGEHÄNGT wurde. Das echte Feld hält seine
  Striche nur im Speicher; würde es beim Wechsel der Schritte ausgehängt,
  wären sie weg — während der Schein sich weiter „unterschrieben" merkt.
*/
let felderEingehaengt = 0;

vi.mock('@/components/SignaturePad', () => ({
  default: forwardRef<
    { bildLesen: () => string | null; leeren: () => void },
    { titel: string; onChange?: (gesetzt: boolean) => void }
  >(function Feld({ titel, onChange }, ref) {
    useEffect(() => {
      felderEingehaengt += 1;
    }, []);
    useImperativeHandle(ref, () => ({
      bildLesen: () => 'data:image/png;base64,AAAA',
      leeren: () => undefined,
    }));
    return (
      <button type="button" onClick={() => onChange?.(true)}>
        {titel} zeichnen
      </button>
    );
  }),
}));

const callScheinVorbereiten = vi.fn<() => Promise<{ zeiten: WorkSheetZeit[]; gebuchtAm?: number[]; aufSchein?: WorkSheetZeit[] }>>(
  async () => ({ zeiten: [] }),
);


const authWert = {
  user: {
    uid: 'm1',
    email: 'max@perl.at',
    name: 'Max Mustermann',
    role: 'Mitarbeiter' as const,
    companyId: 'perl',
    docId: 'm1',
  },
  company: { id: 'perl', name: 'Perl Installationen' },
  loading: false,
  error: null,
  signIn: vi.fn(),
  signOut: vi.fn(),
  resetPassword: vi.fn(),
  reloadCompany: vi.fn(),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

/* Der laufende Arbeitstag (E83) — ab Werk keiner. */
let laufenderTag: { stand: string; segmente: { art: string; baustelle?: string; von: string }[] } | undefined;
vi.mock('@/features/time/zeitsitzungStand', () => ({
  useZeitsitzung: () => ({ laeuft: laufenderTag }),
}));

/*
  P-1 (Durchsicht 23.11.2026): ein Schein aus „Nicht angekommen“, gesichert
  auf dem Gerät. Ab Werk keiner — dann ändert sich an den übrigen Fällen nichts.
*/
let gesichertWert: import('@/lib/scheinSicherung').GesicherterSchein | undefined;
const gesichertEntfernen = vi.fn(async () => undefined);
/*
  K-6: liegt der Stand schon im Klärfach des Betriebs (die Kopie ging vom
  Gerät dorthin), holt ihn das Wiederaufnehmen von dort.
*/
let klaerfallWert: import('@/lib/scheinSicherung').GesicherterSchein | undefined;
const klaerfallErledigen = vi.fn(async (...a: unknown[]) => { void a; });
vi.mock('@/lib/db/pg/scheinKlaerfach', () => ({
  eigenerKlaerfall: async (_uid: string, _kennung: string, passt: (g: unknown) => boolean = () => true) =>
    (klaerfallWert && passt(klaerfallWert) ? klaerfallWert : undefined),
  klaerfachRuht: async () => undefined,
  klaerfallErledigen: (...a: unknown[]) => klaerfallErledigen(...a),
}));
vi.mock('@/lib/scheinSicherung', async (original) => ({
  ...(await original<typeof import('@/lib/scheinSicherung')>()),
  gesicherterSchein: async (uid: string, kennung: string) =>
    (gesichertWert && gesichertWert.uid === uid && gesichertWert.kennung === kennung ? gesichertWert : undefined),
  gesichertEntfernen: () => gesichertEntfernen(),
}));

const { default: WorkSheetView } = await import('@/features/worksheets/WorkSheetView');

/** Beide Unterschriften setzen — der Doppelgänger oben macht daraus einen Klick. */
function unterschreiben() {
  for (const knopf of screen.getAllByRole('button', { name: /zeichnen$/ })) {
    knopf.click();
  }
}

function zeichne(adresse = '/worksheet') {
  return render(
    <MemoryRouter initialEntries={[adresse]}>
      <ToastProvider>
        <WorkSheetView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  laufenderTag = undefined;
  // Fund 4: ein begonnener Schein überdauert mit Absicht — hier nicht von Fall zu Fall.
  for (const k of Object.keys(localStorage)) if (k.startsWith('senklot.scheinBegonnen.')) localStorage.removeItem(k);
  listAssignmentsForUserInRange.mockClear().mockResolvedValue(einsaetze);
  listProjectsByNumbers.mockClear().mockResolvedValue(projekte);
  listActiveProjects.mockClear().mockResolvedValue(projekte);
  callScheinVorbereiten.mockClear().mockResolvedValue({ zeiten: [] });
  listMaterials.mockClear().mockResolvedValue(materialien);
  createWorkSheet.mockClear().mockResolvedValue('s1');
  updateWorkSheetDraft.mockClear();
  fotosFestgeschrieben.mockClear();
  signWorkSheet.mockClear();
  komprimiere.mockClear().mockImplementation(async (b: Blob) => b);
  fotoHochladen.mockClear().mockResolvedValue({
    pfad: 'scheine/perl/s1/aaa.jpg',
    hash: 'aaa',
    bytes: 340_000,
    geraetZeit: 1,
  });
  fotoEntfernen.mockClear();
  fotoAdresse.mockReset().mockImplementation(async (p: string) => `https://signiert/${p}`);
  /*
    `mockClear` allein raeumt die IMPLEMENTIERUNG nicht weg.

    Ein Test stellt hier die Ablehnung nach (`mockRejectedValue`); ohne das
    Zuruecksetzen liefen alle folgenden Tests weiter in diese Ablehnung. Der
    Test „behandelt ein leeres Ergebnis genauso" war deshalb aus dem falschen
    Grund gruen: er prueft den leeren Zweig und bekam die Ablehnung.
  */
  getWorkSheet.mockReset().mockImplementation(async () => entwurf);
  scheinWartet.mockReset().mockResolvedValue(undefined);
  entwurf = undefined;
  gesichertWert = undefined;
  gesichertEntfernen.mockClear();
  klaerfallWert = undefined;
  klaerfallErledigen.mockClear();
  bestehendeScheine = [];
  listWorkSheetsForProject.mockClear();
  felderEingehaengt = 0;
});

describe('Handwerksschein', () => {
  it('waehlt die Baustelle vor, wenn der Tag eindeutig ist', async () => {
    zeichne();
    /**
     * Ein Einsatz an diesem Tag heißt: die Frage, die das Auswahlfeld stellt,
     * ist bereits beantwortet. Sie trotzdem zu stellen ist der Unterschied
     * zwischen einem Formular und einem Werkzeug.
     */
    expect(await screen.findByText(/Deine Einsätze an diesem Tag/)).toBeInTheDocument();
    const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
    expect(feld.value).toBe('B-001');
  });

  it('fragt den vereinbarten Umfang der gewählten Baustelle an und bietet ihn beim Material an (A-10)', async () => {
    listLeistungsumfang.mockResolvedValue([{ projekt: 'x', angebot: 'q1', nummer: 'AN-2026-0102', nachtrag: false,
      positionen: [{ art: 'position', label: 'Waschtisch', menge: 2, einheit: 'Stk', arbeitszeit: false }] }]);
    zeichne();
    expect(await screen.findByText('Laut Angebot vereinbart')).toBeInTheDocument();
    expect(listLeistungsumfang.mock.calls.every(([ids]) => ids.length === 1 && !!ids[0])).toBe(true);
    listLeistungsumfang.mockResolvedValue([]);
  });

  it('waehlt NICHT vor, wenn der Monteur auf zwei Baustellen war', async () => {
    listAssignmentsForUserInRange.mockResolvedValue([
      ...einsaetze,
      { ...einsaetze[0], id: 'a2', projectNumber: 'B-002' },
    ]);
    zeichne();
    await screen.findByText(/Deine Einsätze an diesem Tag/);
    // Eine falsche Vorauswahl wäre schlimmer als gar keine: der Schein liefe
    // auf die falsche Baustelle und würde dort unterschrieben.
    const feld = screen.getByLabelText<HTMLSelectElement>('Baustelle');
    expect(feld.value).toBe('');
  });

  /*
    DIE EINE REGEL (B3, E83): laufender Arbeitstag, sonst Einsatz — bei
    mehreren der zuletzt benutzte unter ihnen —, sonst zuletzt benutzt.
  */
  const ZWEITE = { ...projekte[0], id: 'p2', projectNumber: 'B-002', customerName: 'Gemeinde Neudorf' };

  it('bei zwei Einsätzen der zuletzt benutzte unter ihnen', async () => {
    localStorage.setItem('senklot:zuletzt-baustelle:perl:m1', 'B-002');
    listAssignmentsForUserInRange.mockResolvedValue([...einsaetze, { ...einsaetze[0], id: 'a2', projectNumber: 'B-002' }]);
    listProjectsByNumbers.mockResolvedValue([...projekte, ZWEITE]);
    listActiveProjects.mockResolvedValue([...projekte, ZWEITE]);
    try {
      zeichne();
      const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
      await waitFor(() => expect(feld.value).toBe('B-002'));
      expect(screen.getByText('Vorbelegt nach deinem Einsatz.')).toBeInTheDocument();
    } finally {
      listActiveProjects.mockResolvedValue(projekte);
    }
  });

  it('ohne Einsatz an dem Tag die zuletzt benutzte Baustelle', async () => {
    localStorage.setItem('senklot:zuletzt-baustelle:perl:m1', 'B-001');
    listAssignmentsForUserInRange.mockResolvedValue([]);
    zeichne();
    const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
    await waitFor(() => expect(feld.value).toBe('B-001'));
    expect(screen.getByText('Vorbelegt: zuletzt benutzt.')).toBeInTheDocument();
  });

  it('Gegenprobe: eine inzwischen abgeschlossene zuletzt benutzte wird nicht vorbelegt', async () => {
    localStorage.setItem('senklot:zuletzt-baustelle:perl:m1', 'B-001');
    listAssignmentsForUserInRange.mockResolvedValue([]);
    listProjectsByNumbers.mockResolvedValue([{ ...projekte[0], status: 'Abgeschlossen' }]);
    zeichne();
    const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
    await waitFor(() => expect(listProjectsByNumbers).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(feld.value).toBe('');
    expect(screen.queryByText(/^Vorbelegt/)).toBeNull();
  });

  it('der laufende Arbeitstag geht vor dem Einsatz', async () => {
    laufenderTag = { stand: 'laeuft', segmente: [{ art: 'arbeit', baustelle: 'B-002', von: `${heute}T07:00:00Z` }] };
    listProjectsByNumbers.mockResolvedValue([...projekte, ZWEITE]);
    listActiveProjects.mockResolvedValue([...projekte, ZWEITE]);
    try {
      zeichne();
      const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
      await waitFor(() => expect(feld.value).toBe('B-002'));
      expect(screen.getByText('Vorbelegt vom laufenden Arbeitstag.')).toBeInTheDocument();
    } finally {
      listActiveProjects.mockResolvedValue(projekte);
    }
  });

  it('Gegenprobe: für einen anderen Tag zählt der laufende Arbeitstag nicht', async () => {
    laufenderTag = { stand: 'laeuft', segmente: [{ art: 'arbeit', baustelle: 'B-002', von: `${heute}T07:00:00Z` }] };
    listAssignmentsForUserInRange.mockResolvedValue([]);
    zeichne('/worksheet?datum=2026-01-05');
    const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
    await waitFor(() => expect(listAssignmentsForUserInRange).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(feld.value).toBe('');
  });

  it('zeigt Adresse und Telefon der Baustelle als Handgriff', async () => {
    zeichne();
    expect(
      await screen.findByRole('link', { name: /Hauptstraße 12/ }),
    ).toHaveAttribute('href', expect.stringContaining('google.com/maps'));
    expect(screen.getByRole('link', { name: /0664 1234567/ })).toHaveAttribute(
      'href',
      'tel:+436641234567',
    );
  });

  /**
   * Aus dem Betrieb gemeldet: „es lädt ewig."
   *
   * Die Vorausfüllung läuft über eine Cloud Function. Scheitert sie — oder
   * kommt sie im Keller mit einem Balken LTE nicht durch —, stand vorher ein
   * Kreisel über dem ganzen Formular, ohne Ende und ohne Ausweg. Auch über den
   * Unterschriften, die mit der Vorausfüllung nichts zu tun haben.
   */
  it('haelt das Unterschreiben nicht auf, wenn die Vorausfuellung scheitert', async () => {
    callScheinVorbereiten.mockRejectedValue(new Error('deadline-exceeded'));
    zeichne();

    expect(
      await screen.findByText(/Der Schein lässt sich trotzdem schreiben/),
    ).toBeInTheDocument();
    // Der Kern: der Beleg ist über Arbeit, die geleistet wurde, und der Kunde
    // steht daneben. Unterschreiben muss gehen.
    expect(
      screen.getByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    // Und es steht dabei, dass der Schein dann ohne Stunden eingefroren wird.
    expect(screen.getByText(/Ohne Stunden\./)).toBeInTheDocument();
    /*
      Das MATERIAL haengt nicht daran, und das muss dastehen. Es wird von Hand
      eingetragen; wer hier „ohne Stunden und Material" liest, glaubt, auch
      seine getippten Zeilen seien verloren, und tippt sie nach dem zweiten
      Versuch ein zweites Mal.
    */
    expect(screen.getByText(/ohnehin von Hand eingetragen/)).toBeInTheDocument();
  });

  it('laedt die Vorausfuellung auf Wunsch erneut', async () => {
    const nutzer = userEvent.setup();
    callScheinVorbereiten.mockRejectedValueOnce(new Error('deadline-exceeded'));
    zeichne();
    await screen.findByText(/Der Schein lässt sich trotzdem schreiben/);

    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByText(/Noch keine Zeit\./)).toBeInTheDocument();
    expect(callScheinVorbereiten).toHaveBeenCalledTimes(2);
  });

  /**
   * DAS MATERIAL WIRD VON HAND EINGETRAGEN — gemeldet aus dem Betrieb:
   *
   *   „beim Schein sollte man Materialien nur selbst hinzufügen können bei
   *   der Erstellung, um flexibler zu bleiben. Der Schein ist größtenteils
   *   für private Kunden mit kleineren Aufträgen und Reparaturen, da ist es
   *   schwierig, das schon im Voraus zu sagen."
   *
   * Vorausgefüllt wurde bis hierher aus den MaterialANFORDERUNGEN der
   * Baustelle, also aus dem vorab Bestellten. Bei einer Reparatur bestellt
   * niemand vorab; was verbaut wird, entscheidet sich vor Ort. Und was auf
   * dem Schein steht, unterschreibt der Kunde: eine Liste aus einer
   * Vorabbestellung führt genau den Streit herbei, den der Beleg verhindern
   * soll.
   */
  describe('Material', () => {
    it('faengt leer an und sagt, dass es von Hand dazukommt', async () => {
      zeichne();
      expect(await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ })).toBeInTheDocument();
      expect(screen.getByText(/Noch kein Material\./)).toBeInTheDocument();
    });

    it('nimmt eine freie Zeile auf — fuer alles, was nicht im Lager steht', async () => {
      // Das beim Händler geholte Ersatzteil. Ohne diesen Weg müsste der
      // Monteur auf der Baustelle den Katalog pflegen, um eine Zeile
      // loszuwerden.
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });

      await nutzer.type(
        screen.getByLabelText(/Freie Zeile/),
        'Dichtungssatz Mischbatterie',
      );
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));

      expect(await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ })).toBeInTheDocument();
      expect(screen.getByText('Dichtungssatz Mischbatterie')).toBeInTheDocument();
    });

    it('nimmt einen Artikel aus dem Lager samt Einheit auf', async () => {
      // Der Regelfall. Bezeichnung und Einheit kommen richtig mit, statt
      // abgetippt zu werden.
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });

      await nutzer.type(screen.getByLabelText('Artikel aus dem Lager'), 'eckventil');
      await nutzer.click(
        await screen.findByRole('button', { name: /Eckventil 1\/2 Zoll auf den Schein/ }),
      );

      expect(await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ })).toBeInTheDocument();
      expect(screen.getByText('Stk')).toBeInTheDocument();
    });

    it('nimmt eine Zeile wieder heraus', async () => {
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });
      await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Falsch eingetragen');
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
      await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ });

      await nutzer.click(
        screen.getByRole('button', { name: 'Falsch eingetragen vom Schein nehmen' }),
      );

      expect(await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ })).toBeInTheDocument();
    });

    it('speichert die eingetragenen Zeilen OHNE Anzeigekennung', async () => {
      /*
        Der Schein wird eingefroren und mit einer Prüfsumme versehen. Was
        hier hineingeht, steht danach unveränderlich auf einem Beleg.
      */
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });
      await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Dichtungen');
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
      await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ });

      await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));

      expect(createWorkSheet.mock.calls[0][1].material).toEqual([
        { name: 'Dichtungen', menge: 1 },
      ]);
    });

    it('speichert bei einem Artikel aus dem Lager die Katalogkennung mit (24.10.2026)', async () => {
      // Damit die Rechnung Schein und Ausgabe über den Artikel abgleicht,
      // nicht nur über den Namen. Die freie Zeile bleibt ohne.
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });
      await nutzer.type(screen.getByLabelText('Artikel aus dem Lager'), 'eckventil');
      await nutzer.click(
        await screen.findByRole('button', { name: /Eckventil 1\/2 Zoll auf den Schein/ }),
      );
      await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Dichtungen');
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
      await screen.findByRole('heading', { name: /Verbautes Material \(2\)/ });

      await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));

      expect(createWorkSheet.mock.calls[0][1].material).toEqual([
        { name: 'Eckventil 1/2 Zoll', menge: 1, einheit: 'Stk', materialId: 'mat1' },
        { name: 'Dichtungen', menge: 1 },
      ]);
    });

    it('behaelt die getippten Zeilen, wenn die Vorausfuellung scheitert', async () => {
      /*
        DER FALL, DER SONST EINGABE VERNICHTET. Die Frist läuft zwölf
        Sekunden; im Keller mit einem Balken LTE tippt der Monteur in dieser
        Zeit längst seine Zeilen. Sie wegen einer FREMDEN fehlgeschlagenen
        Abfrage zu löschen wäre auf der Baustelle nicht zu erklären.
      */
      const nutzer = userEvent.setup();
      let scheitern: (f: Error) => void = () => undefined;
      callScheinVorbereiten.mockReturnValue(
        new Promise((_, ab) => {
          scheitern = ab;
        }) as ReturnType<typeof callScheinVorbereiten>,
      );
      zeichne();
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });
      await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Kupferrohr 18mm');
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
      await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ });

      scheitern(new Error('deadline-exceeded'));

      expect(
        await screen.findByText(/Die Zeiten konnten nicht geladen werden/),
      ).toBeInTheDocument();
      expect(screen.getByText('Kupferrohr 18mm')).toBeInTheDocument();
    });

    it('raeumt die Zeilen weg, wenn die Baustelle wechselt', async () => {
      /*
        Eine andere Baustelle ist ein ANDERER Schein. Material, das dort nicht
        verbaut wurde, auf dem Beleg stehen zu lassen, wäre schlimmer als ein
        verlorener Tipp — der Kunde unterschreibt es.
      */
      const nutzer = userEvent.setup();
      listAssignmentsForUserInRange.mockResolvedValue([
        ...einsaetze,
        { ...einsaetze[0], id: 'a2', projectNumber: 'B-002' },
      ]);
      const zweitesProjekt = { ...projekte[0], id: 'p2', projectNumber: 'B-002' };
      listProjectsByNumbers.mockResolvedValue([...projekte, zweitesProjekt]);
      listActiveProjects.mockResolvedValue([...projekte, zweitesProjekt]);
      zeichne();
      // Zwei Einsätze an diesem Tag: dann wählt das Formular bewusst NICHT
      // vor, und die Karte erscheint erst mit der Auswahl.
      const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
      await nutzer.selectOptions(feld, 'B-001');
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });

      await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Gehört zu B-001');
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
      await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ });

      await nutzer.selectOptions(feld, 'B-002');

      expect(await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ })).toBeInTheDocument();
      expect(screen.queryByText('Gehört zu B-001')).not.toBeInTheDocument();
    });
  });

  /**
   * EIN ENTWURF WAR EINE SACKGASSE.
   *
   * „Als Entwurf speichern" legte den Schein an, und in der Liste gab es
   * danach nur Aufklappen, PDF und Storno. Wer ihn anlegte, um ihn später
   * unterschreiben zu lassen — der Regelfall für diesen Knopf: vormittags
   * vorbereiten, nachmittags unterschreiben lassen —, kam nie wieder hinein.
   * Er tippte alles neu und legte damit einen ZWEITEN Beleg über dieselbe
   * Arbeit an.
   */
  describe('Entwurf weiterbearbeiten', () => {
    const gespeichert: WorkSheet & { id: string } = {
      id: 'e1',
      companyId: 'perl',
      projectNumber: 'B-001',
      customerId: 'k1',
      customerName: 'Familie Huber',
      address: 'Hauptstraße 12',
      datum: heute,
      status: 'Entwurf',
      abrechnung: 'Regie',
      zeiten: [{ datum: heute, mitarbeiter: 'Max Mustermann', minuten: 300 }],
      material: [{ name: 'Eckventil 1/2 Zoll', menge: 2, einheit: 'Stk' }],
      notizen: 'Absperrventil klemmt',
      erstelltVonUid: 'm9',
      erstelltVonName: 'Erna Beispiel',
    } as WorkSheet & { id: string };

    it('holt Material und Notizen unverändert aus dem Entwurf', async () => {
      // Von Hand Erfasstes gibt es nirgends sonst. Ginge es beim Öffnen
      // verloren, wäre der Entwurf schlimmer als nutzlos.
      entwurf = gespeichert;
      zeichne('/worksheet?entwurf=e1');

      expect(await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ })).toBeInTheDocument();
      expect(screen.getByText('Eckventil 1/2 Zoll')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Absperrventil klemmt')).toBeInTheDocument();
    });

    it('öffnet auch einen Entwurf mit einer Zeile ohne Namen (Altdaten, C7)', async () => {
      // Vorher stürzte die ganze Ansicht an `mitarbeiter.trim()` ab.
      entwurf = {
        ...gespeichert,
        zeiten: [
          { datum: heute, mitarbeiter: 'Max Mustermann', minuten: 300 },
          { datum: heute, minuten: 60 } as unknown as WorkSheet['zeiten'][number],
        ],
      };
      zeichne('/worksheet?entwurf=e1');
      expect(await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ })).toBeInTheDocument();
      expect(screen.queryByText(/Das hat nicht geklappt/)).toBeNull();
    });

    it('ändert den bestehenden Schein, statt einen zweiten anzulegen', async () => {
      /*
        DER TEURE FEHLER, den das verhindert: zwei Belege über dieselbe
        Arbeit. Einer davon wandert in die Rechnung, der andere bleibt als
        Entwurf liegen — und niemand kann sagen, welcher gilt.
      */
      entwurf = gespeichert;
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ });

      await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));

      await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
      expect(createWorkSheet).not.toHaveBeenCalled();
      expect(updateWorkSheetDraft.mock.calls[0][0]).toBe('e1');
    });

    it('lässt den Urheber stehen, auch wenn ein Kollege weitermacht', async () => {
      /*
        Angemeldet ist Max, angelegt hat Erna. „Wer hat den Beleg
        aufgesetzt" ist eine Tatsache über die Vergangenheit — sie mit dem
        gerade Angemeldeten zu überschreiben verfälscht den einzigen
        Hinweis darauf.
      */
      entwurf = gespeichert;
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ });

      await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));

      await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
      const geschrieben = updateWorkSheetDraft.mock.calls[0][1];
      expect(geschrieben).not.toHaveProperty('erstelltVonUid');
      expect(geschrieben).not.toHaveProperty('erstelltVonName');
    });

    it('behält die Zeiten des Entwurfs, wenn das Auffrischen scheitert', async () => {
      /*
        Die Zeiten werden beim Öffnen NEU geholt — wer den Entwurf
        vormittags anlegt und erst danach bucht, fände sonst nachmittags
        einen Schein ohne Stunden. Kommt der Server nicht durch, dürfen sie
        aber nicht auf null fallen: sie stehen sauber im Entwurf, und der
        Kunde steht daneben und will unterschreiben.
      */
      entwurf = gespeichert;
      callScheinVorbereiten.mockRejectedValue(new Error('deadline-exceeded'));
      zeichne('/worksheet?entwurf=e1');

      expect(await screen.findByText(/nicht aufgefrischt/)).toBeInTheDocument();
      // Die Summe steht in der Kartenüberschrift: 300 Minuten aus dem
      // Entwurf, nicht 0 aus einer fehlgeschlagenen Abfrage.
      expect(screen.getByRole('heading', { name: 'Zeiten' }).closest('.karte-kopf')).toHaveTextContent('05:00 Std');
    });

    it('öffnet KEINEN unterschriebenen Schein', async () => {
      /*
        Er ist eingefroren; die Rules lehnen jede Änderung ab. Ein Formular
        dafür wäre ein Knopf, der nichts tut — und beim Kunden ein
        Versprechen, das die Datenbank nicht hält.
      */
      entwurf = { ...gespeichert, status: 'Unterschrieben' };
      zeichne('/worksheet?entwurf=e1');

      expect(await screen.findByText(/unterschrieben und lässt sich nicht mehr ändern/))
        .toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Unterschreiben und abschließen' }),
      ).not.toBeInTheDocument();
    });

    it('sagt es, wenn sich der Entwurf nicht öffnen lässt', async () => {
      /*
        DER REALE AUSGANG, gegen den Emulator nachgemessen: eine Kennung, die
        es nicht gibt, kommt als ABGEWIESENER ZUGRIFF zurück, nicht als
        „nicht gefunden" — die Regel liest `resource.data.companyId`, und
        `resource` ist bei einem fehlenden Dokument null.

        Deshalb wird hier die Ablehnung nachgestellt und nicht ein leeres
        Ergebnis. Ein Test, der nur den leeren Fall prüft, prüfte einen Zweig,
        den es im Betrieb gar nicht gibt.
      */
      getWorkSheet.mockRejectedValue(new Error('permission-denied'));
      zeichne('/worksheet?entwurf=gibtesnicht');

      expect(await screen.findByText(/lässt sich nicht öffnen/)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Unterschreiben und abschließen' }),
      ).not.toBeInTheDocument();
    });

    it('behandelt ein leeres Ergebnis genauso', async () => {
      // Der Zweig bleibt stehen, falls die Regel je gelockert wird. Dann
      // darf er nicht plötzlich eine andere Geschichte erzählen.
      entwurf = undefined;
      zeichne('/worksheet?entwurf=gibtesnicht');

      expect(await screen.findByText(/lässt sich nicht öffnen/)).toBeInTheDocument();
    });

    it('warnt NICHT vor einem verworfenen Entwurf als „schon vorhanden“', async () => {
      /*
        Die Warnung soll vor DOPPELT bestätigten Stunden schützen. Ein
        aufgegebener Entwurf bestätigt nichts — er zählte sonst als Warnung
        gegen genau den Schein, der ihn ersetzen soll.
      */
      bestehendeScheine = [
        { ...gespeichert, id: 'v1', status: 'Verworfen' },
        { ...gespeichert, id: 'e2' },
      ];
      zeichne();

      expect(await screen.findByText(/Für diesen Tag gibt es bereits/)).toBeInTheDocument();
      // EINER, nicht zwei: der verworfene zählt nicht mit.
      expect(screen.getByText(/gibt es bereits/).textContent).toContain('1 Schein');
    });

    it('sagt beim VERWORFENEN Entwurf, wo er wieder herkommt', async () => {
      /*
        „Lässt sich nicht mehr ändern" wäre bei ihm falsch — er lässt sich
        sehr wohl wieder aufnehmen, nur nicht von hier aus. Eine Meldung, die
        eine Sackgasse behauptet, wo ein Weg ist, kostet den ganzen getippten
        Schein.
      */
      entwurf = { ...gespeichert, status: 'Verworfen' };
      zeichne('/worksheet?entwurf=e1');

      expect(await screen.findByText(/wieder aufnehmen/)).toBeInTheDocument();
      expect(screen.queryByText(/lässt sich nicht mehr ändern/)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Unterschreiben und abschließen' }),
      ).not.toBeInTheDocument();
    });
  });

  it('sperrt den Abschluss, solange Unterschriften fehlen', async () => {
    zeichne();
    /**
     * Auf die STAMMDATEN warten, nicht nur auf das Auswahlfeld.
     *
     * Das Feld steht sofort da; der Datensatz der Baustelle kommt eine Runde
     * später. Dazwischen sagt das Formular zu Recht „Die Stammdaten der
     * Baustelle werden noch geladen" — auf einem langsamen Läufer wurde genau
     * dieser Zwischenstand geprüft.
     */
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    expect(
      screen.getByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).toBeDisabled();
    // Und sagt, was genau fehlt — statt den Knopf kommentarlos zu sperren.
    expect(await screen.findByRole('button', { name: /^Es fehlt:/ })).toHaveTextContent(
      'Es fehlt: Unterschrift Monteur, Name des Kunden, Unterschrift Kunde',
    );
  });
});

/**
 * Fotos am Schein — freiwillig, und das ist keine Sparsamkeit.
 *
 * Der Schein muss im Keller ohne Netz unterschreibbar bleiben: Firestore hält
 * einen Schreibvorgang offline vor, Firebase Storage tut das NICHT. Wäre auch
 * nur ein Foto Bedingung, hinge der ganze Beleg an einem Balken Empfang — und
 * der Monteur stünde mit einem Kunden vor sich da, der unterschreiben will.
 */
describe('Fotos', () => {
  const bild = () => new File([new Uint8Array([1, 2, 3])], 'foto.jpg', { type: 'image/jpeg' });

  async function fotoWaehlen(nutzer: ReturnType<typeof userEvent.setup>) {
    // Erst wenn die Baustelle steht, gibt es den Abschnitt: ein Foto ohne
    // Schein hat keinen Ort, an den es gehört.
    await screen.findByText(/^Fotos \(/);
    // Beschriftung des versteckten Dateifelds ist der Knopftext, und der
    // wechselt mit dem Zustand: erstes Bild, weiteres, Fach voll.
    const feld = screen.getByLabelText(/Foto aufnehmen|Weiteres Foto|Höchstens/);
    await nutzer.upload(feld, bild());
  }

  /*
    DER ENTWURF ENTSTEHT MIT DEM ERSTEN FOTO. Ein Bild braucht einen Ort im
    Storage, und der hängt an der Kennung des Scheins; ohne sie landete es in
    einem Ordner, den später nichts mehr zuordnet.
  */
  it('legt den Entwurf an und hängt das Bild daran', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);

    await waitFor(() => expect(fotoHochladen).toHaveBeenCalled());
    expect(createWorkSheet).toHaveBeenCalled();
    // Mandant und Schein-Kennung — in dieser Reihenfolge, sonst greift die
    // Storage-Regel an der falschen Stelle.
    expect(fotoHochladen.mock.calls[0][0]).toBe('perl');
    expect(fotoHochladen.mock.calls[0][1]).toBe('s1');
  });

  /*
    DER FOTOBLOCK STEHT NICHT MEHR IM KOPF DER UNTERSCHRIFTEN.

    Dort sass er unmittelbar über „Monteur (Name in Druckbuchstaben)": ein
    unterstrichener Link in Akzentfarbe und darunter drei Zeilen graues
    Kleingedrucktes — beides las sich wie eine Fehlermeldung zu genau diesem
    Feld. Der Test hält die Trennung fest, weil sie sonst beim nächsten
    Umbau still zurückfällt: das Dateifeld darf im Abschnitt der
    Unterschriften nicht vorkommen.
  */
  it('steht in einer eigenen Karte, nicht bei den Unterschriften', async () => {
    zeichne();
    await screen.findByText(/^Fotos \(/);

    const namensfeld = screen.getByLabelText(/Monteur \(Name in Druckbuchstaben\)/);
    const unterschriften = namensfeld.closest('section');
    expect(unterschriften).not.toBeNull();
    expect(
      unterschriften!.querySelector('input[type="file"]'),
      'Das Dateifeld gehört in die Fotokarte, nicht zu den Unterschriften.',
    ).toBeNull();
  });

  /*
    Der Knopf sagt, was er tut — und was er nicht mehr tut. „Foto aufnehmen"
    beim leeren Fach, „Weiteres Foto", sobald eines da ist. Ohne diesen
    Wechsel stünde nach acht Bildern derselbe Text wie am Anfang, nur ohne
    Wirkung: ein Knopf, der nichts tut, ist schlimmer als keiner.
  */
  it('beschriftet den Knopf nach dem Stand und zählt im Kartentitel mit', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Fotos (0/8)');
    expect(screen.getByLabelText('Foto aufnehmen')).toBeInTheDocument();

    await fotoWaehlen(nutzer);
    await waitFor(() => expect(fotoHochladen).toHaveBeenCalled());

    expect(await screen.findByText('Fotos (1/8)')).toBeInTheDocument();
    expect(screen.getByLabelText('Weiteres Foto')).toBeInTheDocument();
  });

  it('verkleinert vor dem Hochladen', async () => {
    // Ein Handyfoto ist drei bis fünf Megabyte. Auf einer Baustelle mit
    // halbem Balken ist das keine Übertragung, sondern ein Abbruch.
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await waitFor(() => expect(komprimiere).toHaveBeenCalled());
  });

  it('schreibt das Foto in den Schein', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await waitFor(() => expect(fotoHochladen).toHaveBeenCalled());

    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
    expect(updateWorkSheetDraft.mock.calls[updateWorkSheetDraft.mock.calls.length - 1][1].fotos).toEqual([
      { pfad: 'scheine/perl/s1/aaa.jpg', hash: 'aaa', bytes: 340_000, geraetZeit: 1 },
    ]);
  });

  /*
    EIN GESCHEITERTER UPLOAD VERSCHWINDET NICHT. Im Keller ohne Netz ist er
    der Normalfall. Das Bild bleibt im Formular stehen, mit einer Meldung und
    einem Knopf — ein Bild, das dabei still verschwindet, wäre die
    schlechteste aller Antworten.
  */
  it('lässt ein Bild ohne Netz stehen und bietet es erneut an', async () => {
    fotoHochladen.mockRejectedValueOnce(new Error('offline'));
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);

    expect(await screen.findByText(/Nicht hochgeladen/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nochmal versuchen' })).toBeInTheDocument();
  });

  it('reicht es nach, wenn wieder Netz da ist', async () => {
    fotoHochladen.mockRejectedValueOnce(new Error('offline'));
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);

    await nutzer.click(await screen.findByRole('button', { name: 'Nochmal versuchen' }));
    await waitFor(() =>
      expect(screen.queryByText(/Nicht hochgeladen/)).not.toBeInTheDocument(),
    );
    // Auch das nachgereichte Bild geht sofort ans Dokument, sonst wäre genau
    // der zweite Anlauf der Weg, auf dem doch noch eine Waise entsteht.
    await waitFor(() =>
      expect(fotosFestgeschrieben).toHaveBeenCalledWith('s1', [
        { pfad: 'scheine/perl/s1/aaa.jpg', hash: 'aaa', bytes: 340_000, geraetZeit: 1 },
      ]),
    );
  });

  /*
    UND ER WIRD BEIM UNTERSCHREIBEN GENANNT. Das nicht hochgeladene Bild kommt
    nicht in den Schein — ein Verweis auf eine Datei, die es nicht gibt, wäre
    schlimmer als kein Verweis. Aber der Monteur erfährt es VORHER und
    entscheidet.
  */
  it('warnt vor dem Unterschreiben, wenn ein Bild noch nicht oben ist', async () => {
    fotoHochladen.mockRejectedValue(new Error('offline'));
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await screen.findByText(/Nicht hochgeladen/);

    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));

    expect(await screen.findByText(/noch nicht.*hochgeladen/i)).toBeInTheDocument();
    expect(signWorkSheet).not.toHaveBeenCalled();
  });

  it('unterschreibt beim zweiten Tippen trotzdem — ohne das Bild', async () => {
    // Die Entscheidung liegt beim Monteur, nicht bei der App. Ein Schein, der
    // sich ohne Netz nicht abschliessen lässt, ist unbrauchbar.
    fotoHochladen.mockRejectedValue(new Error('offline'));
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await screen.findByText(/Nicht hochgeladen/);

    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();
    const knopf = screen.getByRole('button', { name: 'Unterschreiben und abschließen' });
    await nutzer.click(knopf);
    await screen.findByText(/noch nicht.*hochgeladen/i);
    await nutzer.click(knopf);

    await waitFor(() => expect(signWorkSheet).toHaveBeenCalled());
    expect(updateWorkSheetDraft.mock.calls[updateWorkSheetDraft.mock.calls.length - 1][1].fotos).toEqual([]);
  });

  /*
    KEINE WAISEN IM STORAGE.

    Der Entwurf entsteht mit dem ersten Foto, das Bild geht sofort hoch — der
    VERWEIS darauf entstand bisher aber erst, wenn der Monteur den Entwurf
    speicherte. Wer fotografierte und dann das Fenster schloss, hinterliess
    eine Datei, auf die kein Dokument zeigt: sie kostet dauerhaft, und es ist
    ein Bild aus einer fremden Wohnung ohne Beleg, der seine Aufbewahrung
    rechtfertigt.
  */
  it('schreibt das Bild sofort ans Dokument, nicht erst beim Speichern', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await waitFor(() => expect(fotosFestgeschrieben).toHaveBeenCalled());

    // Kein Knopf wurde gedrückt: der Entwurf ist nicht gespeichert worden.
    expect(updateWorkSheetDraft).not.toHaveBeenCalled();
    expect(fotosFestgeschrieben).toHaveBeenCalledWith('s1', [
      { pfad: 'scheine/perl/s1/aaa.jpg', hash: 'aaa', bytes: 340_000, geraetZeit: 1 },
    ]);
  });

  /*
    ERST AUS DEM DOKUMENT, DANN AUS DEM STORAGE. Andersherum stünde
    zwischendurch ein Eintrag da, der auf eine gelöschte Datei zeigt — und
    genau der ginge beim Unterschreiben in die Prüfsumme ein.
  */
  it('nimmt das Bild auch aus dem Dokument, wenn es entfernt wird', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await waitFor(() => expect(fotosFestgeschrieben).toHaveBeenCalled());
    fotosFestgeschrieben.mockClear();

    await nutzer.click(screen.getByRole('button', { name: 'Foto entfernen' }));
    await waitFor(() => expect(fotosFestgeschrieben).toHaveBeenCalledWith('s1', []));
  });

  /*
    EIN GESCHEITERTER UPLOAD DARF NICHT IN DAS DOKUMENT. Der Eintrag zeigte
    auf eine Datei, die es im Storage nicht gibt — und er ginge in die
    Prüfsumme ein, die damit einen Beleg zusichert, den niemand ansehen kann.
  */
  it('schreibt ein nicht hochgeladenes Bild nicht fest', async () => {
    fotoHochladen.mockRejectedValueOnce(new Error('kein Netz'));
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await screen.findByText(/Nicht hochgeladen/);
    expect(fotosFestgeschrieben).not.toHaveBeenCalled();
  });

  it('nimmt ein Bild wieder weg — auch aus dem Storage', async () => {
    // Sonst sammelte der Bucket über die Jahre alles, was jemand versehentlich
    // aufgenommen und gleich wieder verworfen hat.
    const nutzer = userEvent.setup();
    zeichne();
    await fotoWaehlen(nutzer);
    await waitFor(() => expect(fotoHochladen).toHaveBeenCalled());

    await nutzer.click(screen.getByRole('button', { name: 'Foto entfernen' }));
    await waitFor(() => expect(fotoEntfernen).toHaveBeenCalledWith('scheine/perl/s1/aaa.jpg'));
  });

  it('unterschreibt ganz ohne Fotos ohne jede Nachfrage', async () => {
    // Der Regelfall. Ein Schein ohne Fotos ist vollständig.
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Verbautes Material/);
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));

    await waitFor(() => expect(signWorkSheet).toHaveBeenCalled());
  });
});

/**
 * Leistungszeit vor Ort erfassen.
 *
 * Der Monteur stellt den Schein beim Kunden aus, oft bevor er die Zeit
 * gebucht hat. Bis zum 08.09.2026 konnte er auf dem Schein nichts eintragen:
 * die Zeilen kamen ausschliesslich aus der Zeiterfassung, und war dort nichts
 * gebucht, unterschrieb der Kunde einen Zettel, der nur Material
 * dokumentierte.
 */
describe('Zeit beim Kunden eintragen', () => {
  async function zeileEintragen(
    nutzer: ReturnType<typeof userEvent.setup>,
    von = '08:00',
    bis = '11:00',
  ) {
    await screen.findByText(/Zeit beim Kunden eintragen/);
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), von);
    await nutzer.clear(screen.getByLabelText('Bis'));
    await nutzer.type(screen.getByLabelText('Bis'), bis);
    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));
  }

  it('rechnet die Minuten mit derselben Formel wie die Zeiterfassung', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await zeileEintragen(nutzer);

    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    const zeilen = createWorkSheet.mock.calls[0][1].zeiten;
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0].minuten).toBe(180);
    expect(zeilen[0].mitarbeiter).toBe('Max Mustermann');
  });

  it('zieht die Pause ab', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Zeit beim Kunden eintragen/);
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '08:00');
    await nutzer.type(screen.getByLabelText('Bis'), '12:00');
    await nutzer.type(screen.getByLabelText(/Pause/), '30');
    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));

    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    expect(createWorkSheet.mock.calls[0][1].zeiten[0].minuten).toBe(210);
  });

  /*
    GEFUNDEN BEIM PROBELAUF. Von und Bis eingetippt, dann nach unten zum
    Unterschreiben — die naheliegende Reihenfolge. Die Zeit kam nie auf den
    Schein, weil „Zeile hinzufügen" fehlte, und der Kunde unterschrieb einen
    Beleg, auf dem nur das Material stand.
  */
  it('lässt nicht unterschreiben, solange eine eingetippte Zeit nicht übernommen ist', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Zeit beim Kunden eintragen/);
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '07:00');
    await nutzer.type(screen.getByLabelText('Bis'), '15:30');
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();

    const knopf = screen.getByRole('button', { name: 'Unterschreiben und abschließen' });
    expect(knopf).toBeDisabled();
    expect(screen.getByText(/Noch nicht auf dem Schein/).parentElement).toHaveTextContent(
      /die Zeit 07:00–15:30/,
    );

    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));
    expect(screen.queryByText(/Noch nicht auf dem Schein/)).not.toBeInTheDocument();
    await nutzer.click(knopf);
    await waitFor(() => expect(signWorkSheet).toHaveBeenCalled());
    // Unterschrieben wird der Stand, der zuletzt geschrieben wurde — beim
    // ersten Mal ist das die Anlage, danach die Aktualisierung.
    const letzte = [...createWorkSheet.mock.calls, ...updateWorkSheetDraft.mock.calls].pop();
    const zeiten = letzte?.[1].zeiten ?? [];
    expect(zeiten).toHaveLength(1);
    expect(zeiten[0].minuten).toBe(510);
  });

  it('lässt nicht unterschreiben, solange eine freie Materialzeile nur eingetippt ist', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Verbautes Material/);
    await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Silikon sanitär');
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();

    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeDisabled();
    expect(screen.getByText(/Noch nicht auf dem Schein/).parentElement).toHaveTextContent(
      /das Material „Silikon sanitär“/,
    );

    // Leeren reicht auch — wer es sich anders überlegt hat, muss nichts übernehmen.
    await nutzer.clear(screen.getByLabelText(/Freie Zeile/));
    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeEnabled();
  });

  /*
    „BIS" VOR „VON" IST HIER KEIN FEHLER, SONDERN EINE NACHT.

    `calcWorkMin` behandelt eine Endzeit vor der Startzeit als Einsatz über
    Mitternacht — Bereitschaft und Notdienst gibt es in diesem Gewerbe, und
    22:00–06:00 muss acht Stunden ergeben, nicht null. Das ist beim Schreiben
    dieses Tests aufgefallen: meine erste Fassung hielt es für einen
    Vertipper und hätte die Notdienstnacht unbezahlt gelassen.

    Der Preis der richtigen Formel: aus dem Vertipper „11:00 bis 08:00"
    werden stillschweigend einundzwanzig Stunden — auf einem Zettel, den der
    Kunde gleich unterschreibt. Deshalb wird nachgefragt statt gesperrt.
  */
  it('rechnet eine Nachtschicht richtig und fragt bei langer Spanne nach', async () => {
    /*
      Ein fester Tag: der Schein steht auf heute, und in der Nacht der
      Zeitumstellung hat 11:00–08:00 eine Stunde mehr (`calcWorkMin`, B6).
      Am 24.10.2026 wäre die Prüfung sonst rot gewesen, ohne dass sich etwas
      geändert hatte.
    */
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-14T08:00:00+02:00'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Zeit beim Kunden eintragen/);
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '11:00');
    await nutzer.type(screen.getByLabelText('Bis'), '08:00');

    /*
      Die Nachfrage steht WÄHREND des Tippens da, nicht erst nach dem
      Hinzufügen — nachher ist die Zeile schon auf dem Beleg, und genau davor
      soll sie warnen.
    */
    expect(await screen.findByText(/über Mitternacht gerechnet/)).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    // 21 Stunden — die Zeile geht durch, aber der Monteur hat es gelesen.
    expect(createWorkSheet.mock.calls[0][1].zeiten[0].minuten).toBe(21 * 60);
  });

  it('warnt am Notizfeld vor Angaben zur Gesundheit', async () => {
    /*
      DAS NOTIZFELD IST DIE EINE STELLE, AN DER DIE TRENNUNG VON HAND ZU
      UMGEHEN IST.

      Fremde Zeiteinträge darf ein Monteur weder lesen noch schreiben — dort
      stehen Kranken- und Urlaubstage, also Gesundheitsdaten nach Art. 9
      DSGVO. Den Schein dagegen sieht jeder im Betrieb, und das ist Absicht.
      Wer hier „Kollege war krank" hineinschreibt, hebt die Trennung auf,
      ohne dass ihn etwas daran hindert. Sperren liesse sich das nicht — kein
      Filter unterscheidet eine Krankmeldung von einer Mängelbeschreibung.
      Sagen lässt es sich, und zwar dort, wo getippt wird.
    */
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(await screen.findByRole('button', { name: /Was bedeutet Ergänzungen/ }));

    /*
      Der Text ist über mehrere `strong` verteilt; ein schlichtes `getByText`
      trifft nur das innerste davon. Gesucht wird deshalb der Absatz, der ihn
      GANZ enthält — sonst prüfte die Zusicherung ein Bruchstück.
    */
    const feld = await screen.findByText(
      (_t, el) => el?.tagName === 'SPAN' && /Was hier steht, sieht jeder im Betrieb/.test(el.textContent ?? ''),
    );
    const text = feld.textContent ?? '';
    expect(text).toMatch(/Gesundheit/);
    expect(text).toMatch(/Art\. 9 DSGVO/);
    // Und es sagt auch, was hier SEHR WOHL hingehört — sonst bleibt das Feld
    // aus Unsicherheit leer, und der Mangel steht nirgends.
    expect(text).toMatch(/Mängel/);
  });

  it('nennt bei einem langen Tag OHNE Mitternacht nicht die Mitternacht', async () => {
    /*
      05:00–19:00 sind vierzehn Stunden und lösen dieselbe Nachfrage aus —
      „Bis" liegt dabei aber gar nicht vor „Von". Die Meldung nannte trotzdem
      die Mitternacht als Grund und schickte den Monteur damit an die falsche
      Stelle. Wer einmal gemerkt hat, dass eine Warnung danebenliegt, liest
      sie beim nächsten Mal nicht mehr.
    */
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Zeit beim Kunden eintragen/);
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '05:00');
    await nutzer.type(screen.getByLabelText('Bis'), '19:00');

    const meldung = await screen.findByText(/ungewöhnlich langer Einsatz/);
    expect(meldung.textContent).toMatch(/14:00/);
    expect(meldung.textContent).not.toMatch(/Mitternacht/);
  });

  it('weist eine Spanne zurück, die gar keine Zeit ergibt', async () => {
    // Pause so lang wie der Einsatz: null Minuten auf einem Beleg wäre eine
    // Zeile, die nichts aussagt.
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Zeit beim Kunden eintragen/);
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '08:00');
    await nutzer.type(screen.getByLabelText('Bis'), '10:00');
    await nutzer.type(screen.getByLabelText(/Pause/), '120');
    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));

    expect(await screen.findByText(/ergibt keine Zeit/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    expect(createWorkSheet.mock.calls[0][1].zeiten).toEqual([]);
  });

  it('nimmt eine getippte Zeile wieder weg', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await zeileEintragen(nutzer);
    await screen.findByRole('button', { name: /Zeile Max Mustermann entfernen/ });

    await nutzer.click(screen.getByRole('button', { name: /Zeile Max Mustermann entfernen/ }));
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    expect(createWorkSheet.mock.calls[0][1].zeiten).toEqual([]);
  });

  /*
    DER GEFÄHRLICHSTE FALL. Die Vorausfüllung hat eine Frist von zwölf
    Sekunden; im Keller mit einem Balken LTE tippt der Monteur in dieser Zeit
    längst. Käme die Antwort danach und ersetzte die Liste, wäre seine Eingabe
    weg — kommentarlos, während der Kunde danebensteht.
  */
  it('behält die getippte Zeile, wenn die Vorausfüllung scheitert', async () => {
    callScheinVorbereiten.mockRejectedValue(new Error('deadline-exceeded'));
    const nutzer = userEvent.setup();
    zeichne();
    await zeileEintragen(nutzer);

    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    expect(createWorkSheet.mock.calls[0][1].zeiten).toHaveLength(1);
  });

  it('behält sie auch, wenn die Vorausfüllung danach doch noch antwortet', async () => {
    /*
      Der Ablauf, wie er im Keller wirklich aussieht: die Vorausfüllung läuft
      in die Frist, der Monteur tippt in der Wartezeit, dann versucht er es
      erneut — und diesmal kommen die gebuchten Zeiten. Sie gehören dazu, aber
      nicht ANSTELLE seiner Eingabe.
    */
    callScheinVorbereiten.mockRejectedValueOnce(new Error('deadline-exceeded'));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    await zeileEintragen(nutzer);

    callScheinVorbereiten.mockResolvedValue({
      zeiten: [
        { datum: '2026-09-04', mitarbeiter: 'Kollege', von: '07:00', bis: '09:00', minuten: 120 },
      ],
    });
    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    await nutzer.click(await screen.findByRole('button', { name: 'Als Entwurf speichern' }));
    const zeilen = createWorkSheet.mock.calls[0][1].zeiten;
    expect(zeilen.map((z) => z.mitarbeiter)).toEqual(['Kollege', 'Max Mustermann']);
  });
});

/**
 * Der Schein als Schrittfolge am Telefon und Tablet — Zeiten, Material,
 * Fotos, Unterschrift.
 *
 * NUR DIE ANORDNUNG IST NEU. Was hier geprüft wird: dass man vor, zurück und
 * aus der Zusammenfassung in jeden Schritt kommt; dass ein wieder geöffneter
 * Entwurf vorne beginnt; dass kein Teil beim Wechsel ausgehängt wird; dass
 * die Sperre „Noch nicht auf dem Schein" auch aus einem anderen Schritt
 * greift; und vor allem, dass der Schein, der am Ende unterschrieben wird,
 * Zeichen für Zeichen derselbe ist wie auf der einen Seite am Schreibtisch.
 *
 * jsdom kennt keine Medienabfrage — ohne sie steht der Schein als die eine
 * Seite da, und alle Tests oben laufen so. Hier wird die Abfrage gezielt
 * gesetzt: schmal (unter 1200 px) für die Schritte, breit für den
 * Schreibtisch. Abfragen nach Rolle finden nur, was sichtbar ist — ein Test,
 * der einen Knopf aus einem anderen Schritt drückt, fällt also auf, statt
 * durch ausgeblendete Teile hindurchzugreifen.
 */
describe('Schrittfolge', () => {
  const matchMediaVorher = window.matchMedia;
  function breite(breit: boolean) {
    window.matchMedia = ((q: string) => ({
      matches: breit,
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  }
  /** Das Telefon nachstellen: die Medienabfrage für 1200 px trifft nicht zu. */
  beforeEach(() => breite(false));
  /** Den Schreibtisch nachstellen: sie trifft zu. */
  const schreibtisch = () => breite(true);
  afterEach(() => {
    window.matchMedia = matchMediaVorher;
  });

  /** In einen Schritt springen — über die Leiste oben, wie am Telefon. */
  async function zuSchritt(
    nutzer: ReturnType<typeof userEvent.setup>,
    name: 'Zeiten' | 'Material' | 'Fotos' | 'Unterschrift',
  ) {
    const nr = { Zeiten: 1, Material: 2, Fotos: 3, Unterschrift: 4 }[name];
    await nutzer.click(await screen.findByRole('button', { name: `${nr} ${name}` }));
  }

  const aktuell = () =>
    screen
      .getByRole('navigation', { name: 'Schritte des Scheins' })
      .querySelector('[aria-current="step"]')?.textContent;

  it('geht mit „Weiter“ vor und mit „Zurück“ wieder zurück', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    expect(aktuell()).toBe('1 Zeiten');
    // Im ersten Schritt gibt es nichts, wohin man zurück könnte.
    expect(screen.queryByRole('button', { name: /^Zurück/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zeile hinzufügen' })).toBeInTheDocument();
    // Die Unterschriften sind eingehängt, aber noch nicht zu sehen.
    expect(
      screen.queryByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).not.toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Weiter: Material' }));
    expect(aktuell()).toBe('2 Material');
    // Der vorige Schritt ist ausgeblendet, der neue zu sehen.
    expect(screen.queryByRole('button', { name: 'Zeile hinzufügen' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Freie Zeile/ })).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Weiter: Fotos' }));
    expect(aktuell()).toBe('3 Fotos');
    expect(screen.getByRole('heading', { name: /^Fotos \(/ })).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: 'Notizen, Regiearbeiten, Mängel' }),
    ).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Weiter: Unterschrift' }));
    expect(aktuell()).toBe('4 Unterschrift');
    // Im letzten Schritt steht der Abschluss an der Stelle von „Weiter".
    expect(screen.queryByRole('button', { name: /^Weiter/ })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).toBeInTheDocument();

    // „Zurück“ ist ein Pfeil (E82); sein Name sagt, wohin es geht.
    const zurueck = screen.getByRole('button', { name: 'Zurück: Fotos' });
    expect(zurueck).toHaveTextContent('');
    await nutzer.click(zurueck);
    expect(aktuell()).toBe('3 Fotos');
    expect(
      screen.queryByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).not.toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Zurück: Material' }));
    await nutzer.click(screen.getByRole('button', { name: 'Zurück: Zeiten' }));
    expect(aktuell()).toBe('1 Zeiten');
  });

  it('zeigt die Leiste erst mit einer Baustelle', async () => {
    // Ohne Baustelle gibt es die übrigen Schritte nicht — drei tote Ziele
    // wären schlimmer als keine Leiste.
    listAssignmentsForUserInRange.mockResolvedValue([]);
    zeichne();
    expect(await screen.findByText('Zuerst eine Baustelle wählen.')).toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Schritte des Scheins' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Weiter/ })).not.toBeInTheDocument();
  });

  it('sperrt „Weiter“ nicht — geprüft wird beim Unterschreiben', async () => {
    // Keiner der Schritte hat eine Pflichtangabe: ein Schein ohne Stunden,
    // Material oder Fotos ist gültig. Die Sperre sitzt am Abschluss.
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    for (const name of ['Weiter: Material', 'Weiter: Fotos', 'Weiter: Unterschrift']) {
      const knopf = screen.getByRole('button', { name });
      expect(knopf).toBeEnabled();
      await nutzer.click(knopf);
    }
    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeDisabled();
  });

  /*
    DER GESPERRTE KNOPF NENNT, WAS FEHLT, UND FÜHRT HIN (D1-C4). Welche der
    acht Sperren wie heißt, prüft `abschlussSperre.test.ts`; hier der Weg.
    GEGENPROBE (gesehen): ohne die Zeile gibt es keinen Knopf „Es fehlt: …“.
  */
  it('„Es fehlt: …“ steht über dem Abschluss in der Leiste und führt zum Feld', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    // Vor dem letzten Schritt steht nichts davon da: „Weiter“ sperrt nie.
    expect(screen.queryByRole('button', { name: /^Es fehlt:/ })).toBeNull();
    await zuSchritt(nutzer, 'Unterschrift');
    unterschreiben();
    const zeile = await screen.findByRole('button', { name: 'Es fehlt: Name des Kunden' });
    expect(zeile.closest('.aktionsleiste')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toHaveAccessibleDescription('Es fehlt: Name des Kunden');
    await nutzer.click(zeile);
    expect(screen.getByLabelText(/Kunde \(Name/)).toHaveFocus();
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    expect(screen.queryByRole('button', { name: /^Es fehlt:/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeEnabled();
  });

  it('„Es fehlt: Zeit … übernehmen“ springt in den Schritt der Zeiten', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await nutzer.type(screen.getByLabelText('Bis'), '15:30');
    await zuSchritt(nutzer, 'Unterschrift');
    await nutzer.click(screen.getByRole('button', { name: /^Es fehlt: Zeit 08:00–15:30 übernehmen/ }));
    expect(aktuell()).toBe('1 Zeiten');
    expect(screen.getByRole('button', { name: 'Zeile hinzufügen' })).toHaveFocus();
  });

  it('springt aus der Zusammenfassung mit „Ändern“ in den Schritt — die ganze Zeile ist das Ziel', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await zuSchritt(nutzer, 'Material');
    await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Dichtungen');
    await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    await zuSchritt(nutzer, 'Unterschrift');

    // Die Zusammenfassung zählt, was in den Schritten steht.
    expect(screen.getByText('1 Position')).toBeInTheDocument();
    expect(screen.getByText('Ohne Zeiten')).toBeInTheDocument();
    expect(screen.getByText(/0 Fotos · ohne Notiz/)).toBeInTheDocument();

    // V11: je Angabe eine Zeile, das Kurze rechts — sonst rutscht die Unterschrift am Handy aus dem Bild.
    expect(screen.getByText('1 Position').closest('.zeile-zustand')).not.toBeNull();
    expect(screen.getByText('Ohne Zeiten').closest('.schein-zusammenfassung')).not.toBeNull();

    // D1-A14. GEGENPROBE (gesehen): vorher reagierte nur der Stift, die Zeile trug kein Ziel.
    expect(screen.getByRole('button', { name: 'Material ändern' })).toHaveClass('zeile-ziel');
    await nutzer.click(screen.getByRole('button', { name: 'Material ändern' }));
    expect(aktuell()).toBe('2 Material');
    expect(
      screen.getByRole('button', { name: 'Dichtungen vom Schein nehmen' }),
    ).toBeInTheDocument();

    await zuSchritt(nutzer, 'Unterschrift');
    await nutzer.click(screen.getByRole('button', { name: 'Zeiten ändern' }));
    expect(aktuell()).toBe('1 Zeiten');
    await zuSchritt(nutzer, 'Unterschrift');
    await nutzer.click(screen.getByRole('button', { name: 'Fotos und Notizen ändern' }));
    expect(aktuell()).toBe('3 Fotos');
    await zuSchritt(nutzer, 'Unterschrift');
    await nutzer.click(screen.getByRole('button', { name: 'Baustelle und Tag ändern' }));
    expect(aktuell()).toBe('1 Zeiten');
    expect(screen.getByRole('combobox', { name: 'Baustelle' })).toBeInTheDocument();
  });

  it('hängt beim Wechsel nichts aus — die Unterschriften bleiben stehen', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    // Beide Felder sind von Anfang an eingehängt, auch wenn sie noch nicht zu sehen sind.
    expect(felderEingehaengt).toBe(2);

    await zuSchritt(nutzer, 'Unterschrift');
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();
    await nutzer.click(screen.getByRole('button', { name: 'Zeiten ändern' }));
    await nutzer.click(screen.getByRole('button', { name: 'Weiter: Material' }));
    await zuSchritt(nutzer, 'Unterschrift');

    expect(felderEingehaengt).toBe(2);
    // Name und Unterschriften sind noch da: der Abschluss ist frei.
    expect(screen.getByLabelText<HTMLInputElement>(/Kunde \(Name/).value).toBe('Frau Huber');
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));
    await waitFor(() => expect(signWorkSheet).toHaveBeenCalled());
  });

  it('sperrt den Abschluss auch, wenn die offene Zeit in einem anderen Schritt steht', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '07:00');
    await nutzer.type(screen.getByLabelText('Bis'), '15:30');
    /*
      Das Feld steht bei den Zeiten, der Knopf bei der Unterschrift. Ausgehängt
      hätte das Feld beim Weitergehen „nichts offen" gemeldet — und die Sperre
      wäre weg gewesen.
    */
    await zuSchritt(nutzer, 'Unterschrift');
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();

    expect(
      screen.getByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).toBeDisabled();
    expect(screen.getByText(/Noch nicht auf dem Schein/).parentElement).toHaveTextContent(
      /die Zeit 07:00–15:30/,
    );
    // Die Zusammenfassung nennt es auch.
    expect(
      screen.getByText(/Eingetippt, aber nicht übernommen: 07:00–15:30/),
    ).toBeInTheDocument();

    // Der Weg zurück steht an der Meldung.
    await nutzer.click(screen.getByRole('button', { name: 'Zu den Zeiten' }));
    expect(aktuell()).toBe('1 Zeiten');
    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));
    await zuSchritt(nutzer, 'Unterschrift');
    expect(screen.queryByText(/Noch nicht auf dem Schein/)).not.toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));
    await waitFor(() => expect(signWorkSheet).toHaveBeenCalled());
  });

  it('sperrt ihn ebenso für eine nur eingetippte Materialzeile', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await zuSchritt(nutzer, 'Material');
    await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Silikon sanitär');
    await zuSchritt(nutzer, 'Unterschrift');
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();

    expect(
      screen.getByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).toBeDisabled();
    expect(
      screen.getByText(/Eingetippt, aber nicht hinzugefügt: „Silikon sanitär“/),
    ).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Zum Material' }));
    expect(aktuell()).toBe('2 Material');
    await nutzer.clear(screen.getByLabelText(/Freie Zeile/));
    await zuSchritt(nutzer, 'Unterschrift');
    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeEnabled();
  });

  it('bietet „Als Entwurf speichern“ in jedem Schritt an', async () => {
    // Vormittags vorbereiten, nachmittags unterschreiben: wer nach den Zeiten
    // aufhört, soll nicht erst bis zur Unterschrift weiterklicken müssen.
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    for (const name of ['Zeiten', 'Material', 'Fotos', 'Unterschrift'] as const) {
      await zuSchritt(nutzer, name);
      expect(screen.getByRole('button', { name: 'Als Entwurf speichern' })).toBeInTheDocument();
    }
    await zuSchritt(nutzer, 'Zeiten');
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalledTimes(1));
  });

  it('zeigt einen Speicherfehler auch außerhalb des letzten Schritts', async () => {
    // Die Fehlermeldung steht am Schreibtisch in der Karte der Unterschriften.
    // Dort wäre sie ausgeblendet, wenn der Entwurf aus Schritt 1 gespeichert wird.
    createWorkSheet.mockRejectedValue(new Error('offline'));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Das hat nicht geklappt/);
  });

  it('hält das Unterschreiben nicht auf, wenn die Vorausfüllung scheitert', async () => {
    callScheinVorbereiten.mockRejectedValue(new Error('deadline-exceeded'));
    const nutzer = userEvent.setup();
    zeichne();
    expect(
      await screen.findByText(/Der Schein lässt sich trotzdem schreiben/),
    ).toBeInTheDocument();
    // „Erneut versuchen" steht bei den Zeiten ...
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    // ... und der Hinweis „Ohne Stunden" bei der Unterschrift, mit dem Abschluss.
    await zuSchritt(nutzer, 'Unterschrift');
    expect(screen.getByText(/Ohne Stunden\./)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Unterschreiben und abschließen' }),
    ).toBeInTheDocument();
  });

  describe('ein wieder geöffneter Entwurf', () => {
    const gespeichert: WorkSheet & { id: string } = {
      id: 'e1',
      companyId: 'perl',
      projectNumber: 'B-001',
      customerId: 'k1',
      customerName: 'Familie Huber',
      address: 'Hauptstraße 12',
      datum: heute,
      status: 'Entwurf',
      abrechnung: 'Regie',
      zeiten: [{ datum: heute, mitarbeiter: 'Max Mustermann', minuten: 300 }],
      material: [{ name: 'Eckventil 1/2 Zoll', menge: 2, einheit: 'Stk' }],
      notizen: 'Absperrventil klemmt',
      erstelltVonUid: 'm9',
      erstelltVonName: 'Erna Beispiel',
    } as WorkSheet & { id: string };

    it('beginnt bei Schritt 1 — die Zeiten sind frisch geholt', async () => {
      entwurf = gespeichert;
      callScheinVorbereiten.mockResolvedValue({ zeiten: gespeichert.zeiten });
      zeichne('/worksheet?entwurf=e1');
      await screen.findByText((_, el) => el?.tagName === 'H2' && /Verbautes Material.* \(1\)$/.test(el.textContent ?? ''));
      await screen.findByRole('link', { name: /Hauptstraße 12/ });
      expect(aktuell()).toBe('1 Zeiten');
    });

    it('fasst den Entwurf zusammen und unterschreibt ihn, ohne einen zweiten anzulegen', async () => {
      entwurf = gespeichert;
      callScheinVorbereiten.mockResolvedValue({ zeiten: gespeichert.zeiten });
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      await screen.findByText((_, el) => el?.tagName === 'H2' && /Verbautes Material.* \(1\)$/.test(el.textContent ?? ''));
      await screen.findByRole('link', { name: /Hauptstraße 12/ });

      // Ein Tipp auf die Leiste genügt, um vom Vormittag in die Unterschrift zu kommen.
      await zuSchritt(nutzer, 'Unterschrift');
      expect(screen.getByText('1 Position')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Zeiten ändern' }).closest('li')).toHaveTextContent('05:00 Std');
      expect(screen.getByText('1 Person')).toBeInTheDocument();
      expect(screen.getByText(/0 Fotos · mit Notiz/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Entwurf aktualisieren' })).toBeInTheDocument();

      await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
      unterschreiben();
      await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));

      await waitFor(() => expect(signWorkSheet).toHaveBeenCalled());
      expect(createWorkSheet).not.toHaveBeenCalled();
      const letzte = updateWorkSheetDraft.mock.calls[updateWorkSheetDraft.mock.calls.length - 1];
      expect(letzte[0]).toBe('e1');
      expect(signWorkSheet.mock.calls[0][0]).toBe('e1');
      expect(letzte[1].material).toEqual(gespeichert.material);
      expect(letzte[1].notizen).toBe('Absperrventil klemmt');
    });
  });

  /*
    DER KERN: DERSELBE BELEG, EGAL WIE ER AUSGEFÜLLT WURDE.

    Dieselben Eingaben einmal durch die Schritte (Telefon) und einmal auf der
    einen Seite (Schreibtisch). Was geschrieben und unterschrieben wird, muss
    gleich sein — und damit die kanonische Zeichenkette, aus der die
    Prüfsumme entsteht. Die Uhr steht still, sonst unterschieden sich die
    beiden Läufe allein in der Gerätezeit der Unterschrift.
  */
  describe('Absenden', () => {
    const JETZT = Date.parse('2026-09-25T14:04:00Z');

    async function ausfuellenUndUnterschreiben(schritte: boolean): Promise<string> {
      const nutzer = userEvent.setup();
      const ansicht = zeichne();
      await screen.findByRole('link', { name: /Hauptstraße 12/ });
      // Mit Leiste am Telefon, ohne sie am Schreibtisch.
      expect(!!screen.queryByRole('navigation', { name: 'Schritte des Scheins' })).toBe(
        schritte,
      );

      await nutzer.clear(screen.getByLabelText('Von'));
      await nutzer.type(screen.getByLabelText('Von'), '07:00');
      await nutzer.type(screen.getByLabelText('Bis'), '15:30');
      await nutzer.type(screen.getByLabelText(/Pause/), '30');
      await nutzer.type(screen.getByLabelText(/Tätigkeit/), 'Eckventil getauscht');
      await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));

      if (schritte) await nutzer.click(screen.getByRole('button', { name: 'Weiter: Material' }));
      await nutzer.type(screen.getByLabelText('Artikel aus dem Lager'), 'eckventil');
      await nutzer.click(
        await screen.findByRole('button', { name: /Eckventil 1\/2 Zoll auf den Schein/ }),
      );
      await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Dichtungen');
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));

      if (schritte) await nutzer.click(screen.getByRole('button', { name: 'Weiter: Fotos' }));
      await nutzer.type(
        screen.getByRole('textbox', { name: 'Notizen, Regiearbeiten, Mängel' }),
        'Kunde informiert',
      );

      if (schritte) {
        await nutzer.click(screen.getByRole('button', { name: 'Weiter: Unterschrift' }));
      }
      await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
      unterschreiben();
      await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));
      await waitFor(() => expect(signWorkSheet).toHaveBeenCalledTimes(1));

      const inhalt = [...createWorkSheet.mock.calls, ...updateWorkSheetDraft.mock.calls].pop()![1];
      const [id, monteur, kunde, pruefsumme] = signWorkSheet.mock.calls[0];
      expect(id).toBe('s1');
      ansicht.unmount();
      const kanonisch = kanonischerInhalt({
        ...(inhalt as NewWorkSheet),
        unterschriften: { monteur, kunde },
      });
      /*
        K-7: das Gerät rechnet beim Unterschreiben die Prüfsumme über genau
        diesen Inhalt samt beiden Unterschriften — dieselbe Formel wie die
        Datenbank (SHA-256 über den kanonischen Text). GEGENPROBE (gesehen):
        ohne die Prüfsumme in `WorkSheetView` ist das vierte Argument leer — rot.
      */
      expect(pruefsumme).toBe(createHash('sha256').update(kanonisch, 'utf8').digest('hex'));
      return kanonisch;
    }

    it('ergibt in Schritten und auf einer Seite denselben Beleg', async () => {
      const uhr = vi.spyOn(Date, 'now').mockReturnValue(JETZT);
      let inSchritten: string;
      let aufEinerSeite: string;
      try {
        inSchritten = await ausfuellenUndUnterschreiben(true);

        createWorkSheet.mockClear();
        updateWorkSheetDraft.mockClear();
        signWorkSheet.mockClear();
        schreibtisch();
        aufEinerSeite = await ausfuellenUndUnterschreiben(false);
      } finally {
        uhr.mockRestore();
      }

      expect(inSchritten).toBe(aufEinerSeite);
      // Und der Beleg enthält, was eingegeben wurde — nicht bloß zweimal dasselbe Leere.
      const F = '\u001f';
      expect(inSchritten).toBe(
        [
          ['SCHEIN', 'B-001', 'Familie Huber', 'Hauptstraße 12', heute, 'Regie'].join(F),
          ['ZEIT', heute, 'Max Mustermann', '07:00', '15:30', '30', '480', 'Eckventil getauscht', '0'].join(F),
          ['MATERIAL', 'Eckventil 1/2 Zoll', '1', 'Stk'].join(F),
          ['MATERIAL', 'Dichtungen', '1', ''].join(F),
          ['NOTIZ', 'Kunde informiert'].join(F),
          ['MONTEUR', 'Max Mustermann', String(JETZT), 'data:image/png;base64,AAAA'].join(F),
          ['KUNDE', 'Frau Huber', String(JETZT), 'data:image/png;base64,AAAA'].join(F),
        ].join('\n'),
      );
    }, 30_000); // Der ganze Schein, zweimal ausgefüllt: auf einem vollen Rechner mehr als 5 s.
  });

  it('steht am Schreibtisch als eine Seite da — ohne Leiste und ohne „Weiter“', async () => {
    schreibtisch();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });

    expect(
      screen.queryByRole('navigation', { name: 'Schritte des Scheins' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Weiter/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Zurück/ })).not.toBeInTheDocument();
    // Die Zusammenfassung braucht es dort nicht: alles steht darüber.
    expect(screen.queryByText('Zusammenfassung')).not.toBeInTheDocument();
    // Alles zugleich zu sehen, in der Reihenfolge wie immer.
    const titel = [
      'Baustelle und Tag',
      'Zeiten',
      /^Verbautes Material/,
      'Ergänzungen',
      /^Fotos \(/,
      'Unterschriften',
    ].map((t) => screen.getByRole('heading', { name: t }));
    for (let i = 1; i < titel.length; i += 1) {
      expect(
        titel[i - 1].compareDocumentPosition(titel[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Zeile hinzufügen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hinzufügen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Als Entwurf speichern' })).toBeInTheDocument();
  });

  it('stellt im Schritt Fotos die Fotos vor die Ergänzungen', async () => {
    // Der Schritt heisst „Fotos" — also steht vorne, wonach er heisst. Am
    // Schreibtisch bleibt die alte Reihenfolge (Test darüber).
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await zuSchritt(nutzer, 'Fotos');
    const fotos = screen.getByRole('heading', { name: /^Fotos \(/ }).closest('section');
    expect(fotos).toHaveClass('order-first');
  });
});

/**
 * Prüflauf 25.09.2026 — ein wieder geöffneter Entwurf verlor Fotos und vor
 * Ort getippte Zeiten, eine späte Einsatzabfrage schob den Schein auf eine
 * andere Baustelle, und mehrere Fotos auf einmal legten zwei Entwürfe an.
 */
describe('Prüflauf 25.09.2026', () => {
  const foto = { pfad: 'scheine/perl/e1/alt.jpg', hash: 'alt', bytes: 120_000, geraetZeit: 5 };
  const basis: WorkSheet & { id: string } = {
    id: 'e1',
    companyId: 'perl',
    projectNumber: 'B-001',
    customerId: 'k1',
    customerName: 'Familie Huber',
    address: 'Hauptstraße 12',
    datum: heute,
    status: 'Entwurf',
    abrechnung: 'Regie',
    zeiten: [],
    material: [{ name: 'Eckventil 1/2 Zoll', menge: 2, einheit: 'Stk' }],
    notizen: '',
    erstelltVonUid: 'm1',
    erstelltVonName: 'Max Mustermann',
  } as WorkSheet & { id: string };

  const bild = () => new File([new Uint8Array([1, 2, 3])], 'foto.jpg', { type: 'image/jpeg' });

  /** Ein Versprechen, das der Test selbst einlöst. */
  function aufschub<T>() {
    let einloesen: (w: T) => void = () => undefined;
    const versprechen = new Promise<T>((gut) => {
      einloesen = gut;
    });
    return { versprechen, einloesen };
  }

  describe('P1-01: Fotos des Entwurfs', () => {
    it('holt sie ins Formular und schickt sie beim Aktualisieren wieder mit', async () => {
      entwurf = { ...basis, fotos: [foto] };
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      expect(await screen.findByText('Fotos (1/8)')).toBeInTheDocument();
      // Die Vorschau kommt über eine signierte Adresse.
      await waitFor(() => expect(fotoAdresse).toHaveBeenCalledWith(foto.pfad));
      await waitFor(() =>
        expect(screen.getByRole('img', { name: 'Aufnahme vom Einsatz' })).toHaveAttribute(
          'src',
          `https://signiert/${foto.pfad}`,
        ),
      );

      await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
      await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
      // Eine leere Liste hiesse für die Datenbank: alle Fotos weg.
      expect(updateWorkSheetDraft.mock.calls[0][1].fotos).toEqual([foto]);
    });

    it('hängt ein neues Foto an die alten, statt sie zu ersetzen', async () => {
      entwurf = { ...basis, fotos: [foto] };
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      await screen.findByText('Fotos (1/8)');
      await nutzer.upload(screen.getByLabelText('Weiteres Foto'), bild());

      await waitFor(() => expect(fotosFestgeschrieben).toHaveBeenCalled());
      expect(createWorkSheet).not.toHaveBeenCalled();
      expect(fotoHochladen.mock.calls[0][1]).toBe('e1');
      expect(fotosFestgeschrieben).toHaveBeenLastCalledWith('e1', [
        foto,
        { pfad: 'scheine/perl/s1/aaa.jpg', hash: 'aaa', bytes: 340_000, geraetZeit: 1 },
      ]);
    });

    it('zeigt einen Platzhalter, wenn die Adresse ausbleibt — und behält das Foto', async () => {
      fotoAdresse.mockRejectedValueOnce(new Error('offline'));
      entwurf = { ...basis, fotos: [foto] };
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      await screen.findByText('Fotos (1/8)');
      expect(screen.getByRole('img', { name: 'Aufnahme vom Einsatz' }).tagName).toBe('SPAN');

      await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
      await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
      expect(updateWorkSheetDraft.mock.calls[0][1].fotos).toEqual([foto]);
    });
  });

  describe('P1-02: vor Ort getippte Zeiten eines Entwurfs', () => {
    const getippt = {
      datum: heute,
      mitarbeiter: 'Max Mustermann',
      von: '08:00',
      bis: '10:00',
      minuten: 120,
    };
    const gebucht = {
      datum: heute,
      mitarbeiter: 'Kollege',
      von: '07:00',
      bis: '09:00',
      minuten: 120,
    };

    it('überleben die Vorausfüllung — und bleiben wegnehmbar', async () => {
      entwurf = { ...basis, zeiten: [getippt] };
      callScheinVorbereiten.mockResolvedValue({ zeiten: [gebucht] });
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      // Seit P5 ist auch die gebuchte Zeile wegnehmbar (sie bliebe dann unter „Gebucht, nicht auf diesem Schein“).
      expect(await screen.findByRole('button', { name: 'Zeile Kollege entfernen' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Zeile Max Mustermann entfernen' })).toBeInTheDocument();

      await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
      await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
      expect(updateWorkSheetDraft.mock.calls[0][1].zeiten).toEqual([gebucht, getippt]);
    });

    it('verdoppelt keine Zeile, die auch gebucht ist', async () => {
      entwurf = { ...basis, zeiten: [gebucht, getippt] };
      callScheinVorbereiten.mockResolvedValue({ zeiten: [gebucht] });
      const nutzer = userEvent.setup();
      zeichne('/worksheet?entwurf=e1');
      await screen.findByRole('button', { name: 'Zeile Max Mustermann entfernen' });

      await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
      await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
      expect(updateWorkSheetDraft.mock.calls[0][1].zeiten).toEqual([gebucht, getippt]);
    });
  });

  describe('P1-03: Vorauswahl nur ins leere Feld', () => {
    const zweites = {
      ...projekte[0],
      id: 'p2',
      projectNumber: 'B-002',
      customerName: 'Familie Berger',
    };

    it('schiebt einen Entwurf nicht auf den einzigen Einsatz des Tages', async () => {
      listActiveProjects.mockResolvedValue([...projekte, zweites]);
      listProjectsByNumbers.mockResolvedValue(projekte);
      const spaet = aufschub<typeof einsaetze>();
      listAssignmentsForUserInRange.mockReturnValue(spaet.versprechen);
      entwurf = { ...basis, projectNumber: 'B-002', customerName: 'Familie Berger' };
      zeichne('/worksheet?entwurf=e1');
      await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ });

      spaet.einloesen(einsaetze);
      await screen.findByText(/Deine Einsätze an diesem Tag/);
      expect(screen.getByLabelText<HTMLSelectElement>('Baustelle').value).toBe('B-002');
      // Und das Material des Entwurfs ist noch da.
      expect(screen.getByRole('heading', { name: /Verbautes Material \(1\)/ })).toBeInTheDocument();
    });

    it('überschreibt keine Wahl, die vor der Antwort getroffen wurde', async () => {
      listActiveProjects.mockResolvedValue([...projekte, zweites]);
      const spaet = aufschub<typeof einsaetze>();
      listAssignmentsForUserInRange.mockReturnValue(spaet.versprechen);
      const nutzer = userEvent.setup();
      zeichne();
      const feld = await screen.findByLabelText<HTMLSelectElement>('Baustelle');
      await screen.findByRole('option', { name: /B-002/ });
      await nutzer.selectOptions(feld, 'B-002');

      spaet.einloesen(einsaetze);
      await screen.findByText(/Deine Einsätze an diesem Tag/);
      expect(feld.value).toBe('B-002');
    });
  });

  describe('P1-04: ein Entwurf, nicht zwei', () => {
    it('legt bei mehreren Fotos auf einmal genau einen Entwurf an', async () => {
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/^Fotos \(/);
      await nutzer.upload(screen.getByLabelText('Foto aufnehmen'), [bild(), bild()]);

      await waitFor(() => expect(fotoHochladen).toHaveBeenCalledTimes(2));
      expect(createWorkSheet).toHaveBeenCalledTimes(1);
      expect(fotoHochladen.mock.calls.map((c) => c[1])).toEqual(['s1', 's1']);
    });

    it('sperrt Speichern und Unterschreiben, solange ein Foto hochgeht', async () => {
      const hoch = aufschub<unknown>();
      fotoHochladen.mockReturnValueOnce(hoch.versprechen);
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/^Fotos \(/);
      await nutzer.upload(screen.getByLabelText('Foto aufnehmen'), bild());
      await waitFor(() => expect(fotoHochladen).toHaveBeenCalled());

      expect(
        screen.getByRole('button', { name: /Als Entwurf speichern|Entwurf aktualisieren/ }),
      ).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeDisabled();

      hoch.einloesen({ pfad: 'scheine/perl/s1/aaa.jpg', hash: 'aaa', bytes: 1, geraetZeit: 1 });
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Entwurf aktualisieren' })).toBeEnabled(),
      );
      expect(createWorkSheet).toHaveBeenCalledTimes(1);
    });
  });

  describe('P1-20: getippte Zeiten folgen dem Tag', () => {
    it('trägt nach einem Wechsel des Datums den neuen Tag', async () => {
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/Zeit beim Kunden eintragen/);
      await nutzer.clear(screen.getByLabelText('Von'));
      await nutzer.type(screen.getByLabelText('Von'), '08:00');
      await nutzer.type(screen.getByLabelText('Bis'), '10:00');
      await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));

      fireEvent.change(screen.getByLabelText('Leistungsdatum'), {
        target: { value: '2026-01-15' },
      });
      // Der Tag steht im Feld; der Kartentitel nennt ihn nicht noch einmal (D1-T12).
      expect(screen.getByLabelText('Leistungsdatum')).toHaveValue('2026-01-15');
      await screen.findByRole('button', { name: 'Zeile Max Mustermann entfernen' });

      await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
      await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
      const zeiten = createWorkSheet.mock.calls[0][1].zeiten;
      expect(zeiten).toHaveLength(1);
      expect(zeiten[0].datum).toBe('2026-01-15');
    });
  });

  describe('P1-21: Menge und Pause', () => {
    it('lässt Material ohne Menge nicht unterschreiben', async () => {
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });
      await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Dichtung');
      await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
      await nutzer.clear(await screen.findByLabelText('Menge'));
      await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
      unterschreiben();

      expect(
        await screen.findByText(/Bitte eine Menge größer als 0 eintragen/),
      ).toBeInTheDocument();
      expect(screen.getByText(/Es fehlt: Menge bei „Dichtung“/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeDisabled();

      await nutzer.clear(screen.getByLabelText('Menge'));
      await nutzer.type(screen.getByLabelText('Menge'), '2');
      expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeEnabled();
    });

    it('rechnet die Pause in ganzen Minuten', async () => {
      const nutzer = userEvent.setup();
      zeichne();
      await screen.findByText(/Zeit beim Kunden eintragen/);
      await nutzer.clear(screen.getByLabelText('Von'));
      await nutzer.type(screen.getByLabelText('Von'), '08:00');
      await nutzer.type(screen.getByLabelText('Bis'), '12:00');
      await nutzer.type(screen.getByLabelText(/Pause/), '12.5');
      await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));

      await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
      await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
      const zeile = createWorkSheet.mock.calls[0][1].zeiten[0];
      expect(zeile.pauseMin).toBe(13);
      expect(zeile.minuten).toBe(227);
      expect(Number.isInteger(zeile.minuten)).toBe(true);
    });
  });

  /*
    P1-14 sagte: der Hinweis darf kein Unterschreiben ohne Netz versprechen,
    das es nicht gibt. Seit E49 gibt es es — über das Ausgangsfach. Der
    Hinweis sagt jetzt, was gilt: vorgemerkt und von selbst gesendet, die
    Baustellen kommen aber vom Server, und im privaten Fenster geht es nur
    mit Netz.
  */
  it('P1-14/E49: der Hinweis sagt, was ohne Netz gilt — vorgemerkt, mit seinen Grenzen', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(await screen.findByRole('button', { name: /Was bedeutet Fotos/ }));
    await screen.findByText(/Ohne Netz geht alles trotzdem/);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/Ohne Netz geht weder das Hochladen noch das Unterschreiben/);
    expect(text).toMatch(/vorgemerkt und gehen von selbst hinaus/);
    expect(text).toMatch(/Öffnen muss man den Schein\s+einmal mit Netz/);
    expect(text).toMatch(/privaten Fenster/);
  });
});

/**
 * Der Schein auf der Linie „Lot“ (Protokoll E8, Regel 9): eine Spalte,
 * Hinweise höchstens eine Zeile, der Rest in der Hilfe — und die Warnung zur
 * Gesundheit bleibt dort, wo getippt wird.
 */
describe('Linie „Lot“', () => {
  it('steht in einer Spalte — Baustelle bis Unterschriften', async () => {
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    for (const titel of ['Baustelle und Tag', 'Zeiten', /^Verbautes Material/, 'Unterschriften']) {
      expect(screen.getByRole('heading', { name: titel }).closest('.formular')).not.toBeNull();
    }
  });

  it('sagt am Notizfeld in einer Zeile, dass Gesundheitsangaben nicht hingehören', async () => {
    // Die lange Erklärung wandert in „Hilfe zu dieser Seite“; die Warnung
    // selbst muss ohne Tipp am Feld stehen.
    zeichne();
    const feld = await screen.findByRole('textbox', { name: 'Notizen, Regiearbeiten, Mängel' });
    expect(feld).toHaveAccessibleDescription(/Keine Angaben zur Gesundheit/);
  });

  it('zeigt den gewählten Einsatz als gewählt', async () => {
    listAssignmentsForUserInRange.mockResolvedValue([
      ...einsaetze,
      { ...einsaetze[0], id: 'a2', projectNumber: 'B-002' },
    ]);
    const nutzer = userEvent.setup();
    zeichne();
    const knopf = await screen.findByRole('button', { name: /Familie Huber/ });
    expect(knopf).toHaveAttribute('aria-pressed', 'false');
    await nutzer.click(knopf);
    expect(knopf).toHaveAttribute('aria-pressed', 'true');
  });

  it('hält den Hinweis auf einen zweiten Schein in einer Zeile — der Rest hinter dem „i“', async () => {
    bestehendeScheine = [
      { id: 'x', projectNumber: 'B-001', datum: heute, status: 'Entwurf', zeiten: [], material: [] } as unknown as WorkSheet & { id: string },
    ];
    const nutzer = userEvent.setup();
    zeichne();
    const satz = await screen.findByText(/Für diesen Tag gibt es bereits/);
    expect(satz.textContent).not.toMatch(/nicht noch einmal vorgeschlagen/);
    await nutzer.click(screen.getByRole('button', { name: /ein zweiter Schein am selben Tag/ }));
    // Seit P5 sagt der Hinweis, was das Formular tut, statt nur zu mahnen.
    expect(screen.getByText(/nicht noch einmal\s+vorgeschlagen/)).toBeInTheDocument();
  });
});

/**
 * DER SCHEIN OHNE NETZ (E49, 05.11.2026).
 *
 * Speichern, Fotos und Unterschrift gehen über das Ausgangsfach; die
 * Datenschicht meldet zurück, ob etwas im Gerät wartet (`scheinWartet`). Die
 * Maske sagt dann „wird gesendet“ statt „gespeichert“, zeigt wartende Bilder
 * als solche und öffnet einen im Keller gespeicherten Entwurf auch ohne
 * Server. Gegenprobe: mit der Maske von `main` meldet sie „unterschrieben und
 * eingefroren“ und springt zu einem markierten Schein, den die Liste nicht
 * kennt, und ein Entwurf ohne Netz „lässt sich nicht öffnen“.
 */
describe('Ohne Netz (E49)', () => {
  function Ziel() {
    const ort = useLocation();
    return <p>Ziel: {ort.pathname}{ort.search}</p>;
  }
  function zeichneMitZiel(adresse = '/worksheet') {
    return render(
      <MemoryRouter initialEntries={[adresse]}>
        <ToastProvider>
          <Routes>
            <Route path="/worksheet" element={<WorkSheetView />} />
            <Route path="/worksheets" element={<Ziel />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
  }
  const wartet = (teil: Partial<VorgemerkterSchein> = {}): VorgemerkterSchein => ({
    id: 's1', dateien: {}, unterschrieben: false, seit: 1, ...teil,
  });

  it('unterschrieben, aber noch im Gerät: sagt „wird gesendet“ und führt zur Liste ohne Markierung', async () => {
    scheinWartet.mockResolvedValue(wartet({ unterschrieben: true }));
    const nutzer = userEvent.setup();
    zeichneMitZiel();
    await screen.findByText(/Verbautes Material/);
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));

    expect(await screen.findByText('Ziel: /worksheets')).toBeInTheDocument();
    expect(screen.getByText(/Handwerksschein unterschrieben — ohne Verbindung gespeichert, wird automatisch gesendet/)).toBeInTheDocument();
    expect(screen.queryByText(/unterschrieben und eingefroren/)).not.toBeInTheDocument();
  });

  it('gleich geblieben: mit Netz „unterschrieben und eingefroren“ und der markierte Schein', async () => {
    const nutzer = userEvent.setup();
    zeichneMitZiel();
    await screen.findByText(/Verbautes Material/);
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));

    expect(await screen.findByText('Ziel: /worksheets?markiert=s1')).toBeInTheDocument();
    expect(screen.getByText('Handwerksschein unterschrieben und eingefroren')).toBeInTheDocument();
  });

  it('als Entwurf ohne Netz: sagt „wird gesendet“', async () => {
    scheinWartet.mockResolvedValue(wartet());
    const nutzer = userEvent.setup();
    zeichneMitZiel();
    await screen.findByText(/Verbautes Material/);
    await nutzer.click(screen.getAllByRole('button', { name: 'Als Entwurf speichern' })[0]);

    expect(await screen.findByText('Ziel: /worksheets')).toBeInTheDocument();
    expect(screen.getByText(/Als Entwurf gespeichert — ohne Verbindung gespeichert, wird automatisch gesendet/)).toBeInTheDocument();
  });

  it('ein Foto, das noch im Gerät wartet, steht als „Wartet auf Netz“ da — nicht als Fehler', async () => {
    scheinWartet.mockResolvedValue(wartet({ dateien: { 'scheine/perl/s1/aaa.jpg': new Blob(['x']) } }));
    const nutzer = userEvent.setup();
    zeichneMitZiel();
    await screen.findByText(/^Fotos \(/);
    await nutzer.upload(
      screen.getByLabelText(/Foto aufnehmen|Weiteres Foto|Höchstens/),
      new File([new Uint8Array([1, 2, 3])], 'foto.jpg', { type: 'image/jpeg' }),
    );

    expect(await screen.findByText('Wartet auf Netz')).toBeInTheDocument();
    expect(screen.queryByText(/Nicht hochgeladen/)).not.toBeInTheDocument();
    // Das Bild steht im Schein: ein Unterschreiben fragt nicht nach fehlenden Fotos.
    expect(fotosFestgeschrieben).toHaveBeenCalled();
  });

  it('öffnet einen im Keller gespeicherten Entwurf aus dem Gerät — und unterschreibt ihn', async () => {
    getWorkSheet.mockRejectedValue(new Error('TypeError: Failed to fetch'));
    listProjectsByNumbers.mockRejectedValue(new Error('Failed to fetch'));
    listActiveProjects.mockRejectedValue(new Error('Failed to fetch'));
    scheinWartet.mockResolvedValue(wartet({
      id: 'k1',
      kopf: {
        projectNumber: 'B-001', customerId: 'c1', customerName: 'Familie Keller',
        address: 'Kellergasse 1', datum: heute, abrechnung: 'Regie', notizen: 'Im Keller notiert',
        companyId: 'perl',
      },
      zeiten: [{ datum: heute, mitarbeiter: 'Max Mustermann', von: '07:00', bis: '09:00', pauseMin: 0, minuten: 120 }],
      material: [{ name: 'Dichtung', menge: 2, einheit: 'Stk' }],
      fotos: [],
    }));
    const nutzer = userEvent.setup();
    zeichneMitZiel('/worksheet?entwurf=k1');

    expect(await screen.findByDisplayValue('Im Keller notiert')).toBeInTheDocument();
    expect(screen.getByText('Dichtung')).toBeInTheDocument();
    expect(screen.queryByText(/lässt sich nicht öffnen/)).not.toBeInTheDocument();

    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Keller');
    unterschreiben();
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));

    await waitFor(() => expect(signWorkSheet).toHaveBeenCalled());
    // Geändert, nicht neu angelegt — unter derselben Kennung, mit Kunde und Adresse aus dem Entwurf.
    expect(createWorkSheet).not.toHaveBeenCalled();
    expect(updateWorkSheetDraft.mock.calls[0][0]).toBe('k1');
    expect(updateWorkSheetDraft.mock.calls[0][1]).toMatchObject({
      customerName: 'Familie Keller', address: 'Kellergasse 1', notizen: 'Im Keller notiert',
      material: [{ name: 'Dichtung', menge: 2, einheit: 'Stk' }],
    });
    expect(signWorkSheet.mock.calls[0][0]).toBe('k1');
  });

  it('ohne Netz und ohne wartenden Stand: sagt, dass der Entwurf auf dem Server liegt', async () => {
    getWorkSheet.mockRejectedValue(new Error('TypeError: Failed to fetch'));
    zeichneMitZiel('/worksheet?entwurf=e9');
    expect(await screen.findByText(/Ohne Verbindung lässt sich dieser Entwurf nicht laden/)).toBeInTheDocument();
    expect(screen.queryByText(/die Kennung stimmt nicht/)).not.toBeInTheDocument();
  });

  it('ein unterschriebener, wartender Schein öffnet nicht als Entwurf', async () => {
    getWorkSheet.mockRejectedValue(new Error('Failed to fetch'));
    scheinWartet.mockResolvedValue(wartet({ id: 'u1', unterschrieben: true, kopf: { customerName: 'X' }, zeiten: [], material: [] }));
    zeichneMitZiel('/worksheet?entwurf=u1');
    expect(await screen.findByText(/unterschrieben und wartet auf diesem Gerät auf Verbindung/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unterschreiben und abschließen' })).not.toBeInTheDocument();
  });
});

/*
  DER SCHEIN AM HANDY (D8, E90): die Baustelle einmal mit „ändern“, der
  Entwurf als stiller Knopf in der Leiste, der Hinweis im leeren
  Unterschriftsfeld. Am Tablet (Schritte, aber nicht Handy) wie bisher.
*/
describe('Schein am Handy (D8, E90)', () => {
  const vorher = window.matchMedia;
  /** `handy`: unter 760 px; sonst Tablet — Schritte, aber ab 760 px. */
  function breite(handy: boolean) {
    window.matchMedia = ((q: string) => ({
      matches: !handy && q.includes('760px'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  }
  afterEach(() => { window.matchMedia = vorher; });

  it('vorbelegt: die Baustelle einmal — Name, Nummer, Abrechnung, Adresse; erst „ändern“ zeigt Einsätze und Auswahl', async () => {
    breite(true);
    const nutzer = userEvent.setup();
    zeichne();
    const aendern = await screen.findByRole('button', { name: 'Baustelle ändern' });
    expect(screen.getByRole('link', { name: /Hauptstraße 12/ })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Baustelle' })).toBeNull();
    expect(screen.queryByText('Deine Einsätze an diesem Tag')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Baustelle und Tag' })).toBeNull();
    // D1-A7: der Name ist der Kartentitel, „ändern“ steht in seinem Kopf. GEGENPROBE (gesehen): vorher im Körper.
    expect(screen.getByRole('heading', { name: 'Familie Huber' }).closest('.karte-kopf')).toContainElement(aendern);
    expect(within(aendern.closest<HTMLElement>('.karte')!).getAllByText('Familie Huber')).toHaveLength(1);
    await nutzer.click(aendern);
    expect(screen.getByRole('combobox', { name: 'Baustelle' })).toBeInTheDocument();
    expect(screen.getByText('Deine Einsätze an diesem Tag')).toBeInTheDocument();
  });

  it('der Entwurf ist ein stiller Knopf in der Leiste, kein eigener Kasten darüber', async () => {
    breite(true);
    zeichne();
    await screen.findByRole('button', { name: 'Baustelle ändern' });
    const entwurf = screen.getByRole('button', { name: 'Als Entwurf speichern' });
    expect(entwurf).toHaveTextContent(/^Entwurf$/);
    expect(entwurf.closest('.aktionsleiste')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: /Entwurf/ })).toHaveLength(1);
  });

  it('Gegenprobe Tablet: Auswahl, Einsätze und der Entwurf-Knopf über der Leiste wie bisher', async () => {
    breite(false);
    zeichne();
    expect(await screen.findByRole('combobox', { name: 'Baustelle' })).toBeInTheDocument();
    // Der Entwurf-Knopf kommt erst mit der übernommenen Baustelle — nach dem Auswahlfeld, auf der CI spürbar später.
    const entwurf = await screen.findByRole('button', { name: 'Als Entwurf speichern' });
    expect(screen.queryByRole('button', { name: 'Baustelle ändern' })).toBeNull();
    expect(entwurf.closest('.aktionsleiste')).toBeNull();
  });
});

/*
  ERSATZSCHEIN NACH DEM STORNO (Durchsicht 15.11.2026, P4). Aus „Ersatzschein
  anlegen“: Material und Notizen des stornierten Scheins als Vorlage, und der
  Verweis geht beim Anlegen mit — damit erbt der Ersatz die Verrechnung.
  Gegenprobe: vorher kannte das Formular `ersetzt` nicht; der neue Schein
  entstand ohne Bezug und kam erneut auf die Rechnung.
*/
describe('Ersatzschein (P4)', () => {
  const storniert = {
    id: 'alt', companyId: 'perl', projectNumber: 'B-001', customerName: 'Familie Huber', datum: heute,
    status: 'Storniert', abrechnung: 'Regie', zeiten: [], erstelltVonUid: 'u1', erstelltVonName: 'Max',
    material: [{ name: 'Therme', menge: 2, einheit: 'Stk' }], notizen: 'Therme getauscht',
  } as WorkSheet & { id: string };

  it('übernimmt Material und Notizen und legt mit Verweis an', async () => {
    entwurf = storniert;
    const nutzer = userEvent.setup();
    zeichne('/worksheet?projekt=B-001&ersetzt=alt');
    expect(await screen.findByText(/Ersatz für den stornierten Schein vom/)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /Verbautes Material \(1\)/ })).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
    expect(createWorkSheet.mock.calls[0][1]).toMatchObject({
      ersetzt: 'alt', notizen: 'Therme getauscht', material: [{ name: 'Therme', menge: 2, einheit: 'Stk' }],
    });
  });

  it('Gegenprobe: ein nicht stornierter Schein wird nicht ersetzt — es steht da, der Verweis fehlt', async () => {
    entwurf = { ...storniert, status: 'Unterschrieben' };
    const nutzer = userEvent.setup();
    zeichne('/worksheet?projekt=B-001&ersetzt=alt');
    expect(await screen.findByText(/ist nicht storniert — dieser Schein entsteht ohne Bezug/)).toBeInTheDocument();
    await screen.findByRole('heading', { name: /Verbautes Material \(0\)/ });
    await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Dichtungen');
    await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
    expect(createWorkSheet.mock.calls[0][1]).not.toHaveProperty('ersetzt');
  });
});

/*
  DER ZWEITE SCHEIN AM SELBEN TAG (Durchsicht 15.11.2026, P5). Was schon auf
  einem unterschriebenen Schein steht, schlägt die Datenbank nicht noch
  einmal vor (`auf_schein`); gebuchte Zeilen lassen sich wegnehmen und bleiben
  dann sichtbar. Gegenprobe: vorher stand die Vormittagszeile auf Schein 2,
  ohne Kreuz — der Kunde unterschrieb sie ein zweites Mal.
*/
describe('Zweiter Schein am selben Tag (P5)', () => {
  const vormittag = { datum: heute, mitarbeiter: 'Max Mustermann', von: '07:00', bis: '12:00', minuten: 300 };
  const nachmittag = { datum: heute, mitarbeiter: 'Max Mustermann', von: '13:00', bis: '16:00', minuten: 180 };

  it('schlägt die schon unterschriebenen Stunden nicht vor — sie stehen mit Grund daneben', async () => {
    callScheinVorbereiten.mockResolvedValue({ zeiten: [nachmittag], gebuchtAm: [1], aufSchein: [vormittag] });
    const nutzer = userEvent.setup();
    zeichne();
    const liste = await screen.findByRole('region', { name: 'Nicht auf diesem Schein' });
    expect(liste).toHaveTextContent(/07:00–12:00 steht schon auf einem unterschriebenen Schein dieses Tages/);
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
    expect(createWorkSheet.mock.calls[0][1].zeiten).toEqual([nachmittag]);
  });

  it('„Übernehmen“ nimmt sie bewusst doch auf', async () => {
    callScheinVorbereiten.mockResolvedValue({ zeiten: [nachmittag], gebuchtAm: [1], aufSchein: [vormittag] });
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByRole('region', { name: 'Nicht auf diesem Schein' });
    await nutzer.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(screen.queryByRole('region', { name: 'Nicht auf diesem Schein' })).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
    expect(createWorkSheet.mock.calls[0][1].zeiten).toEqual([nachmittag, vormittag]);
  });

  it('eine gebuchte Zeile lässt sich wegnehmen — sie bleibt sichtbar „hier weggenommen“', async () => {
    callScheinVorbereiten.mockResolvedValue({ zeiten: [vormittag, nachmittag], gebuchtAm: [1, 1], aufSchein: [] });
    const nutzer = userEvent.setup();
    zeichne();
    const kreuze = await screen.findAllByRole('button', { name: 'Zeile Max Mustermann entfernen' });
    await nutzer.click(kreuze[0]);
    expect(await screen.findByRole('region', { name: 'Nicht auf diesem Schein' })).toHaveTextContent(/07:00–12:00 hier weggenommen/);
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
    expect(createWorkSheet.mock.calls[0][1].zeiten).toEqual([nachmittag]);
  });

  it('beim Wiederöffnen bleibt weggenommen, was vor dem letzten Speichern gebucht war — Neueres kommt dazu', async () => {
    entwurf = {
      id: 'e1', companyId: 'perl', projectNumber: 'B-001', customerName: 'Familie Huber', datum: heute,
      status: 'Entwurf', abrechnung: 'Regie', zeiten: [nachmittag], material: [], erstelltVonUid: 'u1',
      erstelltVonName: 'Max', updatedAt: 1000,
    } as WorkSheet & { id: string; updatedAt: number };
    const spaeter = { datum: heute, mitarbeiter: 'Max Mustermann', von: '17:00', bis: '18:00', minuten: 60 };
    callScheinVorbereiten.mockResolvedValue({ zeiten: [vormittag, nachmittag, spaeter], gebuchtAm: [500, 600, 2000], aufSchein: [] });
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=e1');
    expect(await screen.findByRole('region', { name: 'Nicht auf diesem Schein' })).toHaveTextContent(/07:00–12:00 hier weggenommen/);
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
    expect(updateWorkSheetDraft.mock.calls[0][1].zeiten).toEqual([nachmittag, spaeter]);
  });
});

/*
  P-1 (Durchsicht 23.11.2026): „Entwurf wieder aufnehmen“ aus „Nicht
  angekommen“ öffnet den Schein unter der alten Kennung mit dem Inhalt vom
  Gerät; die Unterschriften gehen nicht mit — es wird neu unterschrieben.
  Die Sicherung geht erst vom Gerät, wenn wieder gespeichert ist.
  GEGENPROBE (gesehen): ohne das Laden der Sicherung in `WorkSheetView`
  stehen Material und Notiz des Servers da, kein Hinweis, und die Sicherung
  bleibt — alle drei Fälle rot.
*/
describe('Aus „Nicht angekommen“ wieder aufgenommen (P-1)', () => {
  const amServer = {
    id: 'g1', companyId: 'perl', projectNumber: 'B-001', customerId: 'k1', customerName: 'Familie Huber',
    address: 'Hauptstraße 12', datum: heute, status: 'Entwurf', abrechnung: 'Regie',
    zeiten: [{ datum: heute, mitarbeiter: 'Max Mustermann', minuten: 300 }],
    material: [], notizen: 'alt vom Server', erstelltVonUid: 'm1', erstelltVonName: 'Max Mustermann',
  } as unknown as WorkSheet & { id: string };
  const sicherung = () => ({
    schluessel: 'm1|g1', kennung: 'g1', uid: 'm1', grund: 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern',
    gesichertAm: Date.now(),
    vorgaenge: [
      {
        folge: 1, zeile: 'g1', tabelle: 'work_sheets', art: 'aufruf' as const, versuche: 0, angelegt: 1, uid: 'm1',
        daten: { funktion: 'schein_speichern', parameter: {
          p_id: 'g1', p_kopf: { project_number: 'B-001', customer_name: 'Familie Huber', datum: heute, notizen: 'im Keller nachgetragen' },
          p_zeiten: [{ datum: heute, mitarbeiter: 'Max Mustermann', minuten: 300 }],
          p_material: [{ name: 'Eckventil 1/2 Zoll', menge: 3, einheit: 'Stk' }], p_fotos: null,
        } },
      },
      {
        folge: 2, zeile: 'g1', tabelle: 'work_sheets', art: 'aufruf' as const, versuche: 0, angelegt: 2, uid: 'm1',
        daten: { funktion: 'schein_unterschreiben', parameter: {
          p_id: 'g1', p_monteur: { name: 'Max', bild: 'data:x', geraetZeit: 1 }, p_kunde: { name: 'Frau Huber', bild: 'data:y', geraetZeit: 1 },
        } },
      },
    ],
  });

  it('trägt den Inhalt vom Gerät und sagt, dass neu unterschrieben wird', async () => {
    entwurf = amServer;
    gesichertWert = sicherung();
    zeichne('/worksheet?entwurf=g1&gesichert=1');
    expect(await screen.findByDisplayValue('im Keller nachgetragen')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Verbautes Material \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Aus „Nicht angekommen“ wieder aufgenommen — bitte neu unterschreiben lassen/)).toBeInTheDocument();
    // Die Unterschriften vom Gerät gehen nicht mit: der Abschluss braucht neue.
    expect(screen.getByRole('button', { name: 'Unterschreiben und abschließen' })).toBeDisabled();
  });

  it('nach dem Speichern unter der alten Kennung geht die Sicherung vom Gerät', async () => {
    entwurf = amServer;
    gesichertWert = sicherung();
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1&gesichert=1');
    await screen.findByDisplayValue('im Keller nachgetragen');
    expect(gesichertEntfernen).not.toHaveBeenCalled();
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(gesichertEntfernen).toHaveBeenCalledTimes(1));
    expect(updateWorkSheetDraft.mock.calls[0][0]).toBe('g1');
    expect(createWorkSheet).not.toHaveBeenCalled();
  });

  /*
    K-6: die Kopie ging schon ins Klärfach. GEGENPROBE (gesehen): ohne den
    Rückgriff auf `eigenerKlaerfall` stehen die Notiz des Servers und kein
    Hinweis da; ohne `klaerfallErledigen` bleibt der Fall offen — rot.
  */
  it('liegt der Stand im Klärfach, kommt er von dort — nach dem Speichern wird der Fall abgelegt, nicht gelöscht', async () => {
    entwurf = amServer;
    klaerfallWert = { ...sicherung(), schluessel: 'klaerfach|f1', klaerfallId: 'f1' };
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1&gesichert=1');
    expect(await screen.findByDisplayValue('im Keller nachgetragen')).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(klaerfallErledigen).toHaveBeenCalledWith('f1', 'wieder_aufgenommen'));
    expect(gesichertEntfernen).not.toHaveBeenCalled();
  });

  /*
    Durchsicht Dezember 2026, Verdachtsfall 2: geöffnet wurde die Kopie vom
    Gerät, während der Hintergrundlauf sie ins Klärfach hochlud. Der Schein kam
    an, der Fall blieb offen — das Büro sucht dann einen Schein, der da ist.
    GEGENPROBE (gesehen): am alten Stand wird der Fall nicht abgelegt — rot.
  */
  it('ging die geöffnete Kopie inzwischen ins Klärfach, wird auch dieser Fall abgelegt', async () => {
    entwurf = amServer;
    gesichertWert = sicherung();
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1&gesichert=1');
    await screen.findByDisplayValue('im Keller nachgetragen');
    klaerfallWert = { ...sicherung(), schluessel: 'klaerfach|f1', klaerfallId: 'f1' };
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(klaerfallErledigen).toHaveBeenCalledWith('f1', 'wieder_aufgenommen'));
  });

  it('ein Fall mit einer Unterschrift, die die geöffnete Kopie nicht kennt, bleibt offen', async () => {
    entwurf = amServer;
    gesichertWert = { ...sicherung(), vorgaenge: sicherung().vorgaenge.slice(0, 1) };
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1&gesichert=1');
    await screen.findByDisplayValue('im Keller nachgetragen');
    klaerfallWert = { ...sicherung(), schluessel: 'klaerfach|f1', klaerfallId: 'f1' };
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(gesichertEntfernen).toHaveBeenCalledTimes(1));
    expect(klaerfallErledigen).not.toHaveBeenCalled();
  });

  it('aus der Liste geöffnet gilt der angetippte Fall, auch wenn auf dem Gerät noch eine andere Kopie liegt', async () => {
    entwurf = amServer;
    gesichertWert = sicherung();
    const anderer = sicherung();
    (anderer.vorgaenge[0].daten.parameter as { p_kopf: { notizen: string } }).p_kopf.notizen = 'vom Tablet';
    klaerfallWert = { ...anderer, schluessel: 'klaerfach|f2', klaerfallId: 'f2' };
    zeichne('/worksheet?entwurf=g1&gesichert=1&fall=f2');
    expect(await screen.findByDisplayValue('vom Tablet')).toBeInTheDocument();
  });

  it('bleibt gleich: ohne „gesichert=1“ fragt das Öffnen eines Entwurfs nicht beim Klärfach', async () => {
    entwurf = amServer;
    klaerfallWert = { ...sicherung(), schluessel: 'klaerfach|f1', klaerfallId: 'f1' };
    zeichne('/worksheet?entwurf=g1');
    expect(await screen.findByDisplayValue('alt vom Server')).toBeInTheDocument();
    expect(screen.queryByText(/Aus „Nicht angekommen“ wieder aufgenommen/)).toBeNull();
  });

  it('scheitert das Speichern, bleibt die Sicherung', async () => {
    entwurf = amServer;
    gesichertWert = sicherung();
    updateWorkSheetDraft.mockRejectedValueOnce(new Error('Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern'));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1&gesichert=1');
    await screen.findByDisplayValue('im Keller nachgetragen');
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    // Der Grund steht einmal im Hinweis, einmal als Fehler des Speicherns.
    await waitFor(() => expect(screen.getAllByText(/Verworfen lässt sich nicht mehr ändern/).length).toBeGreaterThan(1));
    expect(gesichertEntfernen).not.toHaveBeenCalled();
  });
});

/*
  Durchsicht Dezember 2026, Fund 4: der begonnene Schein war beim Verlassen
  weg — Wechsel zur Zeiterfassung, Neuladen, oder iOS verwirft die App,
  während der Kunde geholt wird. Jetzt liegt er je Betrieb und Konto auf dem
  Gerät, bis er gespeichert, unterschrieben oder verworfen ist.
  GEGENPROBE (gesehen): am alten Stand sind die Fälle „ist noch da“ rot.
*/
describe('Der begonnene Schein bleibt auf dem Gerät', () => {
  const NOTIZ = 'Notizen, Regiearbeiten, Mängel';
  const abgelegt = () => Object.keys(localStorage).filter((k) => k.startsWith('senklot.scheinBegonnen.'));
  const amServer = {
    id: 'g1', companyId: 'perl', projectNumber: 'B-001', customerId: 'k1', customerName: 'Familie Huber',
    address: 'Hauptstraße 12', datum: heute, status: 'Entwurf', abrechnung: 'Regie', zeiten: [], fotos: [],
    material: [], notizen: 'vom Server', erstelltVonUid: 'm1', erstelltVonName: 'Max Mustermann',
  } as unknown as WorkSheet & { id: string };

  async function begonnen(nutzer: ReturnType<typeof userEvent.setup>, adresse = '/worksheet') {
    const ansicht = zeichne(adresse);
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '07:00');
    await nutzer.clear(screen.getByLabelText('Bis'));
    await nutzer.type(screen.getByLabelText('Bis'), '09:00');
    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));
    await nutzer.type(screen.getByLabelText(/Freie Zeile/), 'Dichtungssatz');
    await nutzer.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    await nutzer.type(screen.getByRole('textbox', { name: NOTIZ }), 'Ventil klemmt');
    return ansicht;
  }

  it('Notiz, Material und eigene Zeit: ist noch da, wenn man zurückkommt', async () => {
    const nutzer = userEvent.setup();
    const ansicht = await begonnen(nutzer);
    ansicht.unmount();

    zeichne();
    expect(await screen.findByDisplayValue('Ventil klemmt')).toBeInTheDocument();
    expect(screen.getByText('Dichtungssatz')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Max Mustermann.*(entfernen|wegnehmen)/i })).toBeInTheDocument());
    expect(screen.getByText(/Nicht gespeicherte Eingaben/)).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalledTimes(1));
    const inhalt = createWorkSheet.mock.calls[0][1];
    expect(inhalt).toMatchObject({ projectNumber: 'B-001', datum: heute, notizen: 'Ventil klemmt' });
    expect(inhalt.material).toEqual([{ name: 'Dichtungssatz', menge: 1 }]);
    expect(inhalt.zeiten).toHaveLength(1);
    expect(inhalt.zeiten[0].minuten).toBe(120);
    // Gespeichert: auf dem Gerät liegt nichts mehr.
    await waitFor(() => expect(abgelegt()).toEqual([]));
  });

  it('eine bewusst weggenommene gebuchte Zeit bleibt weg, eine neue Buchung kommt dazu', async () => {
    const gebucht: WorkSheetZeit = { datum: heute, mitarbeiter: 'Anna Berger', von: '08:00', bis: '10:00', minuten: 120 };
    callScheinVorbereiten.mockResolvedValue({ zeiten: [gebucht] });
    const nutzer = userEvent.setup();
    const ansicht = zeichne();
    const weg = await screen.findByRole('button', { name: /Anna Berger.*(entfernen|wegnehmen)/i });
    await nutzer.click(weg);
    await screen.findByText('Gebucht, nicht auf diesem Schein');
    ansicht.unmount();

    callScheinVorbereiten.mockResolvedValue({ zeiten: [gebucht, { ...gebucht, mitarbeiter: 'Paul Neu' }] });
    zeichne();
    await screen.findByText('Paul Neu');
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalledTimes(1));
    expect(createWorkSheet.mock.calls[0][1].zeiten.map((z) => z.mitarbeiter)).toEqual(['Paul Neu']);
  });

  it('ohne Netz stehen die abgelegten Zeiten da — aber nicht auf dem Schein eines anderen Tages', async () => {
    callScheinVorbereiten.mockResolvedValue({ zeiten: [{ datum: heute, mitarbeiter: 'Anna Berger', von: '08:00', bis: '10:00', minuten: 120 }] });
    const nutzer = userEvent.setup();
    const ansicht = zeichne();
    await screen.findByText('Anna Berger');
    await nutzer.type(screen.getByRole('textbox', { name: NOTIZ }), 'Ventil klemmt');
    ansicht.unmount();

    callScheinVorbereiten.mockRejectedValue(new Error('kein Netz'));
    zeichne();
    await screen.findByText(/Die Zeiten konnten nicht/);
    // Bei einem Ladefehler steht statt der Liste der Grund; dass die Zeit da ist, sagt die Summe.
    await waitFor(() => expect(screen.getAllByText(/02:00/).length).toBeGreaterThan(0));
    fireEvent.change(screen.getByLabelText('Leistungsdatum'), { target: { value: '2026-01-05' } });
    await waitFor(() => expect(callScheinVorbereiten).toHaveBeenCalledTimes(3));
    await screen.findByText(/Die Zeiten konnten nicht/);
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalledTimes(1));
    expect(createWorkSheet.mock.calls[0][1]).toMatchObject({ datum: '2026-01-05', zeiten: [], notizen: 'Ventil klemmt' });
  });

  it('ein geöffneter Entwurf: die Eingaben liegen über dem gespeicherten Stand', async () => {
    entwurf = amServer;
    const nutzer = userEvent.setup();
    const ansicht = zeichne('/worksheet?entwurf=g1');
    const feld = await screen.findByDisplayValue('vom Server');
    await nutzer.type(feld, ', ergänzt');
    ansicht.unmount();

    zeichne('/worksheet?entwurf=g1');
    expect(await screen.findByDisplayValue('vom Server, ergänzt')).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalled());
    expect(createWorkSheet).not.toHaveBeenCalled();
    await waitFor(() => expect(abgelegt()).toEqual([]));
  });

  it('wurde der Entwurf inzwischen neuer gespeichert, steht das dabei', async () => {
    entwurf = amServer;
    const nutzer = userEvent.setup();
    const ansicht = zeichne('/worksheet?entwurf=g1');
    await nutzer.type(await screen.findByDisplayValue('vom Server'), ', ergänzt');
    ansicht.unmount();

    entwurf = { ...amServer, notizen: 'vom Kollegen', updatedAt: Date.now() + 60_000 } as typeof amServer;
    zeichne('/worksheet?entwurf=g1');
    expect(await screen.findByDisplayValue('vom Server, ergänzt')).toBeInTheDocument();
    expect(screen.getByText(/seither neu gespeichert/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Eingaben verwerfen' }));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Verwerfen' }));
    expect(await screen.findByDisplayValue('vom Kollegen')).toBeInTheDocument();
    expect(abgelegt()).toEqual([]);
  });

  it('hat ein Foto den Entwurf angelegt, führt der Hinweis zu ihm — kein zweiter Schein', async () => {
    const nutzer = userEvent.setup();
    const ansicht = zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await nutzer.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(['x'], 'a.jpg', { type: 'image/jpeg' }));
    await waitFor(() => expect(fotosFestgeschrieben).toHaveBeenCalled());
    await nutzer.type(screen.getByRole('textbox', { name: NOTIZ }), 'nach dem Foto');
    ansicht.unmount();

    entwurf = { ...amServer, id: 's1', notizen: '' };
    zeichne();
    await nutzer.click(await screen.findByRole('link', { name: 'Weiterschreiben' }));
    expect(await screen.findByDisplayValue('nach dem Foto')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entwurf aktualisieren' })).toBeInTheDocument();
  });

  it('nach dem Unterschreiben liegt nichts mehr da, und Unterschriften lagen nie da', async () => {
    const nutzer = userEvent.setup();
    await begonnen(nutzer);
    await nutzer.type(screen.getByLabelText(/Kunde \(Name/), 'Frau Huber');
    unterschreiben();
    expect(abgelegt()).toHaveLength(1);
    expect(localStorage.getItem(abgelegt()[0])).not.toMatch(/base64|Frau Huber/);
    await nutzer.click(screen.getByRole('button', { name: 'Unterschreiben und abschließen' }));
    await waitFor(() => expect(signWorkSheet).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(abgelegt()).toEqual([]));
  });

  it('scheitert das Speichern, bleibt der begonnene Schein liegen', async () => {
    createWorkSheet.mockRejectedValue(new Error('geht nicht'));
    const nutzer = userEvent.setup();
    await begonnen(nutzer);
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await screen.findByText(/geht nicht/);
    expect(abgelegt()).toHaveLength(1);
  });

  it('der Ersatzschein bleibt Ersatz, auch wenn man ihn ohne den Verweis in der Adresse wieder öffnet', async () => {
    entwurf = { ...amServer, id: 'alt', status: 'Storniert', material: [{ name: 'Therme', menge: 1 }], notizen: 'Therme getauscht' };
    const nutzer = userEvent.setup();
    const ansicht = zeichne('/worksheet?projekt=B-001&ersetzt=alt');
    await nutzer.type(await screen.findByDisplayValue('Therme getauscht'), ' am Dachboden');
    await nutzer.click(screen.getByRole('button', { name: 'Therme vom Schein nehmen' }));
    ansicht.unmount();

    zeichne();
    await screen.findByDisplayValue('Therme getauscht am Dachboden');
    await screen.findByText(/Ersatz für den stornierten Schein/);
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalledTimes(1));
    // Was bewusst gelöscht war, holt die Vorlage nicht zurück.
    expect(createWorkSheet.mock.calls[0][1]).toMatchObject({ ersetzt: 'alt', material: [] });
  });

  it('Unterschriften liegen nicht in der Ablage — wer damit weggeht, wird gefragt; sonst nicht', async () => {
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/worksheet']}>
        <ToastProvider>
          <Link to="/time">Zur Zeit</Link>
          <Routes>
            <Route path="/worksheet" element={<WorkSheetView />} />
            <Route path="*" element={<p>woanders</p>} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    unterschreiben();
    await nutzer.click(screen.getByRole('link', { name: 'Zur Zeit' }));
    const dialog = await screen.findByRole('dialog');
    expect(screen.queryByText('woanders')).toBeNull();
    await nutzer.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    // Gespeichert geht es ohne Rückfrage weiter.
    await nutzer.click(screen.getByRole('button', { name: 'Als Entwurf speichern' }));
    expect(await screen.findByText('woanders')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('bleibt gleich: was in der Ablage liegt, hält niemanden mit einer Rückfrage auf', async () => {
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/worksheet']}>
        <ToastProvider>
          <Link to="/time">Zur Zeit</Link>
          <Routes>
            <Route path="/worksheet" element={<WorkSheetView />} />
            <Route path="*" element={<p>woanders</p>} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    await nutzer.type(screen.getByRole('textbox', { name: NOTIZ }), 'Ventil klemmt');
    await nutzer.click(screen.getByRole('link', { name: 'Zur Zeit' }));
    expect(await screen.findByText('woanders')).toBeInTheDocument();
  });

  it('ein anderes Konto auf demselben Gerät sieht ihn nicht', async () => {
    const nutzer = userEvent.setup();
    const ansicht = await begonnen(nutzer);
    ansicht.unmount();
    const vorher = authWert.user;
    authWert.user = { ...vorher, uid: 'm2', docId: 'm2', name: 'Anna Berger' };
    onTestFinished(() => { authWert.user = vorher; });
    zeichne();
    await screen.findByRole('link', { name: /Hauptstraße 12/ });
    expect(screen.queryByDisplayValue('Ventil klemmt')).toBeNull();
    expect(screen.queryByText(/Nicht gespeicherte Eingaben/)).toBeNull();
  });

  it('eine andere Baustelle aus der Adresse gilt — der begonnene bleibt liegen', async () => {
    const nutzer = userEvent.setup();
    const ansicht = await begonnen(nutzer);
    ansicht.unmount();
    const andere = zeichne('/worksheet?projekt=B-002');
    await waitFor(() => expect(callScheinVorbereiten).toHaveBeenCalled());
    expect(screen.queryByDisplayValue('Ventil klemmt')).toBeNull();
    andere.unmount();
    zeichne('/worksheet?projekt=B-001');
    expect(await screen.findByDisplayValue('Ventil klemmt')).toBeInTheDocument();
  });

  it('bleibt gleich: wer nichts eingibt, hinterlässt nichts — Vorbelegung und gebuchte Zeiten zählen nicht', async () => {
    callScheinVorbereiten.mockResolvedValue({ zeiten: [{ datum: heute, mitarbeiter: 'Anna Berger', minuten: 60 }] });
    const ansicht = zeichne();
    await screen.findByText('Anna Berger');
    expect(abgelegt()).toEqual([]);
    ansicht.unmount();
    entwurf = amServer;
    zeichne('/worksheet?entwurf=g1');
    await screen.findByDisplayValue('vom Server');
    expect(abgelegt()).toEqual([]);
    expect(screen.queryByText(/Nicht gespeicherte Eingaben/)).toBeNull();
  });
});

/*
  Durchsicht Dezember 2026, Nachschlag: Baustelle oder Tag eines gespeicherten
  Entwurfs gewechselt, und die Zeiten des neuen laden nicht (oder noch nicht).
  GEGENPROBE (gesehen): am alten Stand sind alle Fälle außer „bleibt gleich“ rot.
*/
describe('Entwurf auf einen anderen Tag gestellt: keine Stunden vom alten', () => {
  const ANDERER_TAG = '2026-01-05';
  const zeile: WorkSheetZeit = { datum: heute, mitarbeiter: 'Anna Berger', von: '08:00', bis: '10:00', minuten: 120 };
  const imEntwurf = {
    id: 'g1', companyId: 'perl', projectNumber: 'B-001', customerId: 'k1', customerName: 'Familie Huber',
    address: 'Hauptstraße 12', datum: heute, status: 'Entwurf', abrechnung: 'Regie', zeiten: [zeile], fotos: [],
    material: [], notizen: 'vom Server', erstelltVonUid: 'm1', erstelltVonName: 'Max Mustermann',
  } as unknown as WorkSheet & { id: string };
  const tagStellen = (tag: string) => fireEvent.change(screen.getByLabelText('Leistungsdatum'), { target: { value: tag } });
  const speichern = async (nutzer: ReturnType<typeof userEvent.setup>) => {
    await nutzer.click(screen.getByRole('button', { name: 'Entwurf aktualisieren' }));
    await waitFor(() => expect(updateWorkSheetDraft).toHaveBeenCalledTimes(1));
    return updateWorkSheetDraft.mock.calls[0][1];
  };
  const aufrufe = (n: number) => waitFor(() => expect(callScheinVorbereiten).toHaveBeenCalledTimes(n));

  it('gebuchte Zeiten des alten Tages gehen nicht mit, und die Seite sagt, dass die neuen fehlen', async () => {
    entwurf = imEntwurf;
    callScheinVorbereiten.mockResolvedValueOnce({ zeiten: [zeile] }).mockRejectedValue(new Error('kein Netz'));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1');
    await screen.findByText('Anna Berger');
    tagStellen(ANDERER_TAG);
    expect(await screen.findByText(/Die Zeiten konnten nicht geladen werden/)).toBeInTheDocument();
    expect(screen.getByText(/Ohne Stunden\./)).toBeInTheDocument();
    expect(await speichern(nutzer)).toMatchObject({ datum: ANDERER_TAG, zeiten: [], notizen: 'vom Server' });
  });

  it('auch solange die neuen noch laden, stehen die alten nicht auf dem Schein', async () => {
    entwurf = imEntwurf;
    callScheinVorbereiten.mockResolvedValueOnce({ zeiten: [zeile] }).mockReturnValue(new Promise(() => undefined));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1');
    await screen.findByText('Anna Berger');
    tagStellen(ANDERER_TAG);
    await aufrufe(2);
    expect((await speichern(nutzer)).zeiten).toEqual([]);
  });

  it('war noch nicht klar, ob eine Zeile gebucht oder getippt ist, steht sie daneben — und kommt nur bewusst mit', async () => {
    entwurf = imEntwurf;
    callScheinVorbereiten.mockRejectedValue(new Error('kein Netz'));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1');
    await screen.findByText(/nicht aufgefrischt/);
    tagStellen(ANDERER_TAG);
    await screen.findByText(/Die Zeiten konnten nicht geladen werden/);
    const daneben = within(screen.getByRole('region', { name: 'Nicht auf diesem Schein' }));
    expect(daneben.getByText('Anna Berger')).toBeInTheDocument();
    expect(daneben.getByText(/vor dem Wechsel/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Zeiten' }).closest('.karte-kopf')).not.toHaveTextContent('02:00');
    await nutzer.click(daneben.getByRole('button', { name: 'Übernehmen' }));
    // Bewusst übernommen heißt wie selbst getippt: auch ein neuer Anlauf nimmt sie nicht wieder weg.
    callScheinVorbereiten.mockResolvedValue({ zeiten: [] });
    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText('Anna Berger')).toBeInTheDocument();
    expect((await speichern(nutzer)).zeiten).toEqual([{ ...zeile, datum: ANDERER_TAG }]);
  });

  it('dasselbe, wenn die neuen Zeiten laden: eine getippte Zeile des Entwurfs verschwindet nicht still', async () => {
    entwurf = imEntwurf;
    callScheinVorbereiten.mockRejectedValueOnce(new Error('kein Netz'))
      .mockResolvedValue({ zeiten: [{ ...zeile, datum: ANDERER_TAG, mitarbeiter: 'Paul Neu' }] });
    const nutzer = userEvent.setup();
    const ansicht = zeichne('/worksheet?entwurf=g1');
    await screen.findByText(/nicht aufgefrischt/);
    tagStellen(ANDERER_TAG);
    await screen.findByText('Paul Neu');
    expect(within(screen.getByRole('region', { name: 'Nicht auf diesem Schein' })).getByText('Anna Berger')).toBeInTheDocument();
    // Auch nicht, wenn man die Seite zwischendurch verlässt.
    ansicht.unmount();
    zeichne('/worksheet?entwurf=g1');
    await screen.findByText('Paul Neu');
    expect(within(screen.getByRole('region', { name: 'Nicht auf diesem Schein' })).getByText('Anna Berger')).toBeInTheDocument();
    expect((await speichern(nutzer)).zeiten!.map((z) => z.mitarbeiter)).toEqual(['Paul Neu']);
  });

  it('auch nach dem Abgleich: eine Entwurfszeile ohne Buchung kann eine korrigierte sein und geht nicht von selbst mit', async () => {
    entwurf = imEntwurf;
    const korrigiert = { ...zeile, bis: '11:00', minuten: 180 };
    callScheinVorbereiten.mockResolvedValueOnce({ zeiten: [korrigiert] }).mockRejectedValue(new Error('kein Netz'));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1');
    await waitFor(() => expect(screen.getAllByText('Anna Berger')).toHaveLength(2));
    tagStellen(ANDERER_TAG);
    await screen.findByText(/Die Zeiten konnten nicht geladen werden/);
    const daneben = within(screen.getByRole('region', { name: 'Nicht auf diesem Schein' }));
    expect(daneben.getAllByText('Anna Berger')).toHaveLength(1);
    expect(daneben.getByText('08:00–10:00')).toBeInTheDocument();
    expect((await speichern(nutzer)).zeiten).toEqual([]);
  });

  it('verlassen und ohne Netz wieder geöffnet: die Zeile steht noch daneben', async () => {
    entwurf = imEntwurf;
    callScheinVorbereiten.mockRejectedValue(new Error('kein Netz'));
    const ansicht = zeichne('/worksheet?entwurf=g1');
    await screen.findByText(/nicht aufgefrischt/);
    tagStellen(ANDERER_TAG);
    await screen.findByText(/Die Zeiten konnten nicht geladen werden/);
    ansicht.unmount();
    zeichne('/worksheet?entwurf=g1');
    const daneben = await screen.findByRole('region', { name: 'Nicht auf diesem Schein' });
    expect(within(daneben).getByText('Anna Berger')).toBeInTheDocument();
  });

  it('zurück auf den alten Tag stehen seine Zeiten wieder da, einmal', async () => {
    entwurf = imEntwurf;
    callScheinVorbereiten.mockRejectedValue(new Error('kein Netz'));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1');
    await screen.findByText(/nicht aufgefrischt/);
    tagStellen(ANDERER_TAG);
    await screen.findByText(/nicht geladen werden/);
    await nutzer.click(screen.getByRole('button', { name: 'Übernehmen' }));
    tagStellen(heute);
    await screen.findByText(/nicht aufgefrischt/);
    expect(screen.queryByRole('region', { name: 'Nicht auf diesem Schein' })).toBeNull();
    expect((await speichern(nutzer)).zeiten).toEqual([zeile]);
  });

  /*
    24.12.2026: die Karte zeigte nach einem Ladefehler nur die Summe, und vor
    der Unterschrift stand „Ohne Stunden“, obwohl Stunden mitgingen.
  */
  it('Ladefehler: die Zeilen des Entwurfs stehen da, lassen sich wegnehmen, und die Unterschrift nennt sie', async () => {
    entwurf = imEntwurf;
    callScheinVorbereiten.mockRejectedValue(new Error('kein Netz'));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1');
    await screen.findByText(/nicht aufgefrischt/);
    expect(screen.getByText('Anna Berger')).toBeInTheDocument();
    expect(screen.queryByText(/Ohne Stunden/)).toBeNull();
    expect(screen.getByText(/Zeiten nicht abgeglichen\./)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: /Anna Berger/ }));
    // Ohne eine einzige Zeile gilt wieder der bisherige Satz.
    expect(await screen.findByText(/Ohne Stunden\./)).toBeInTheDocument();
    expect((await speichern(nutzer)).zeiten).toEqual([]);
  });

  it('bleibt gleich: eine hier getippte Zeile geht mit und trägt den neuen Tag', async () => {
    entwurf = { ...imEntwurf, zeiten: [] };
    callScheinVorbereiten.mockResolvedValueOnce({ zeiten: [] }).mockRejectedValue(new Error('kein Netz'));
    const nutzer = userEvent.setup();
    zeichne('/worksheet?entwurf=g1');
    await screen.findByText(/Noch keine Zeit/);
    await nutzer.clear(screen.getByLabelText('Von'));
    await nutzer.type(screen.getByLabelText('Von'), '07:00');
    await nutzer.clear(screen.getByLabelText('Bis'));
    await nutzer.type(screen.getByLabelText('Bis'), '09:00');
    await nutzer.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }));
    tagStellen(ANDERER_TAG);
    await screen.findByText(/Die Zeiten konnten nicht/);
    const { zeiten } = await speichern(nutzer);
    expect(zeiten).toHaveLength(1);
    expect(zeiten![0]).toMatchObject({ datum: ANDERER_TAG, minuten: 120, mitarbeiter: 'Max Mustermann' });
  });
});

/*
  OHNE NETZ (P-8, Durchsicht 23.11.2026): die Baustelle des gemerkten
  Einsatzes steht zur Wahl, der Kopf des Scheins kommt aus dem Vorrat. Bis
  dahin ließ sich ein Schein ohne Netz gar nicht beginnen.
  Gegenprobe (24.12.2026): ohne den Vorrat gibt es keine Baustelle (rot); ohne
  die Kundenkennung im Vorrat fehlt sie am Schein (rot).
*/
describe('Schein ohne Netz beginnen', () => {
  const NETZ = new Error('TypeError: Failed to fetch');
  const STAMM = { ...projekte[0], customerId: 'k1', billingMode: 'Pauschal' as const, contactName: 'Herr Huber' };
  const merken = async (liste = einsaetze, stamm = [STAMM]) => {
    listProjectsByNumbers.mockResolvedValue(stamm);
    const { einsaetzeMerken } = await import('@/lib/einsatzVorrat');
    await einsaetzeMerken(authWert.user, liste, true);
  };
  const netzWeg = (fehler: Error = NETZ) => {
    listAssignmentsForUserInRange.mockRejectedValue(fehler);
    listProjectsByNumbers.mockRejectedValue(fehler);
    listActiveProjects.mockRejectedValue(fehler);
    callScheinVorbereiten.mockRejectedValue(fehler);
    listMaterials.mockRejectedValue(fehler);
  };
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory(); // nur hier — sonst gäbe es in jsdom keine
    localStorage.removeItem('senklot:zuletzt-baustelle:perl:m1');
    zwischenspeicherFuer('m1', 'perl');
  });
  afterEach(() => {
    zwischenspeicherFuer(null, null);
    // @ts-expect-error — wie in den übrigen Fällen
    delete globalThis.indexedDB;
  });

  it('die Baustelle ist vorbelegt, und alles, was der Schein braucht, geht mit', async () => {
    await merken();
    netzWeg();
    const nutzer = userEvent.setup();
    zeichne();
    expect(await screen.findByText(/Stand von .* — ohne Verbindung/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Familie Huber/, pressed: true })).toBeInTheDocument();
    expect(screen.getByText('Vorbelegt nach deinem Einsatz.')).toBeInTheDocument();
    expect(screen.getByText('Weitere Baustellen gibt es erst wieder mit Verbindung.')).toBeInTheDocument();
    expect(screen.queryByText(/lässt sich hier nichts auswählen/)).toBeNull();
    await nutzer.click(await screen.findByRole('button', { name: 'Als Entwurf speichern' }));
    await waitFor(() => expect(createWorkSheet).toHaveBeenCalled());
    expect(createWorkSheet.mock.calls[0][1]).toMatchObject({
      projectNumber: 'B-001', customerId: 'k1', customerName: 'Familie Huber', address: 'Hauptstraße 12', abrechnung: 'Pauschal', datum: heute,
    });
  });

  it('mehrere Einsätze: keiner ist vorbelegt, jeder lässt sich wählen', async () => {
    const zweiter = { ...einsaetze[0], id: 'a2', projectNumber: 'B-002' };
    await merken([...einsaetze, zweiter], [STAMM, { ...STAMM, id: 'p2', projectNumber: 'B-002', customerName: 'Gemeinde Neudorf' }]);
    netzWeg();
    const nutzer = userEvent.setup();
    zeichne();
    const knopf = await screen.findByRole('button', { name: /Gemeinde Neudorf/, pressed: false });
    expect(screen.getByRole('button', { name: /Familie Huber/, pressed: false })).toBeInTheDocument();
    await nutzer.click(knopf);
    expect(await screen.findByRole('button', { name: /Gemeinde Neudorf/, pressed: true })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /0664 1234567/ })).toBeInTheDocument();
  });

  it('kommt das Netz zurück, zählt nur der frische Stand', async () => {
    await merken();
    netzWeg();
    zeichne();
    await screen.findByText(/Stand von/);
    listAssignmentsForUserInRange.mockResolvedValue(einsaetze);
    listProjectsByNumbers.mockResolvedValue([{ ...STAMM, address: 'Neue Gasse 7' }]);
    listActiveProjects.mockResolvedValue([{ ...STAMM, address: 'Neue Gasse 7' }]);
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(screen.queryByText(/Stand von/)).toBeNull());
    expect((await screen.findByLabelText<HTMLSelectElement>('Baustelle')).value).toBe('B-001');
    expect(await screen.findByText(/Neue Gasse 7/)).toBeInTheDocument();
  });

  it('bleibt gleich: mit Netz kein gemerkter Stand; ohne Vorrat und bei anderem Fehler wie bisher', async () => {
    await merken();
    const { unmount } = zeichne();
    await screen.findByText(/Deine Einsätze an diesem Tag/);
    expect(screen.queryByText(/Stand von/)).toBeNull();
    unmount();
    netzWeg(new Error('permission denied for table assignments'));
    zeichne();
    expect(await screen.findByText(/lässt sich hier nichts auswählen/)).toBeInTheDocument();
    expect(screen.queryByText(/Stand von/)).toBeNull();
  });
});
