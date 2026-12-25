import { zwischenspeicherLeeren } from '@/lib/zwischenspeicher';
import { handlung } from './handlung';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import userEvent from '@testing-library/user-event';
import type { AppUser, Project, TimeEntry, ZeitkontoBuchung } from '@/types';
import type { AbschlussAenderung, MonatOffen } from '@/lib/db/zeitkonto';
import AccountingView from '@/features/accounting/AccountingView';
import { saldoMassstab } from '@/features/accounting/saldoMassstab';
import { stundenDerBaustellen } from '@/lib/db/timeEntries';
import { listUsers } from '@/lib/db/users';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * Der Fehler, den dieser Test verhindert, ist wirklich passiert: die
 * Mitarbeiteruebersicht wies einem Mitarbeiter mit Eintritt zur Monatsmitte
 * Sollstunden fuer die Tage davor zu — und fuer alle Vormonate gleich mit. Ein
 * frisch eingestellter Monteur stand damit vom ersten Tag an mit Hunderten
 * Minusstunden da.
 *
 * Die Rechenformel war nie falsch. Falsch war die VERDRAHTUNG: das
 * Eintrittsdatum stand nicht einmal in der Signatur der Funktion, die die
 * Ansicht aufruft. Genau diese Luecke faengt kein Rechen-Test, sondern nur
 * einer, der die Ansicht tatsaechlich rendert.
 */

const monteur: AppUser = {
  id: 'u1',
  companyId: 'perl',
  uid: 'u1',
  name: 'Neu Eingestellt',
  email: 'neu@perl.at',
  role: 'Mitarbeiter',
  active: true,
  weeklyTargetHours: 40,
  yearlyVacationDays: 25,
  workDays: [1, 2, 3, 4, 5],
  // Eintritt zur Monatsmitte: der 17. August 2026 ist ein Montag.
  appStartDate: '2026-08-17',
};

const eintrag = (date: string): TimeEntry & { id: string } => ({
  id: `e-${date}`,
  companyId: 'perl',
  date,
  status: 'Anwesend',
  startTime: '07:00',
  // Mit der halben Stunde Pause, die ab 6 Std. Pflicht ist (§ 11 AZG) — sonst
  // wäre jeder Tag ein Grenzfall.
  endTime: '15:30',
  breakDuration: 30,
  userId: 'u1',
  userName: monteur.name,
});

// Ab Eintritt sauber gebucht: Mo-Fr je 8 Stunden, 17.-21. und 24.-28.
// Der 31. ist "heute" im Test und bleibt offen.
const eintraege = [
  '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21',
  '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28',
].map(eintrag);

/** Wen die Ansicht als Belegschaft vorfindet — je Test setzbar. */
let benutzer: AppUser[] = [monteur];

/** Anpassungen des Urlaubsanspruchs — je Test setzbar. */
let anpassungen: Array<{ id: string; userId: string; urlaubsjahr: number; tage: number; grund: string }> = [];
/** Hinweise vor der Verjährung (Z-12) — ohne einen rechtzeitigen verjährt nichts. */
let urlaubHinweise: Array<{ id: string; userId: string; urlaubsjahr: number; rechtzeitig: boolean }> = [];
vi.mock('@/lib/db/urlaubsanspruch', () => ({
  listAnpassungen: vi.fn(async (_c: string, uid?: string) =>
    anpassungen.filter((a) => !uid || a.userId === uid)),
  listUrlaubHinweise: vi.fn(async () => urlaubHinweise),
}));

vi.mock('@/lib/db/users', () => ({
  listUsers: vi.fn(async () => benutzer),
}));
/** Geburtsdaten und Begründungen der Arbeitszeitgrenzen (05.10.2026) — ab Werk leer. */
vi.mock('@/lib/db/arbeitszeitGrenzen', () => ({
  listGeburtsdaten: vi.fn(async () => new Map()),
  listBegruendungen: vi.fn(async () => []),
  setBegruendung: vi.fn(async () => undefined),
  removeBegruendung: vi.fn(async () => undefined),
}));
vi.mock('@/lib/db/projects', () => ({
  // Die Ansicht laedt nur noch die Baustellen, die in den geladenen
  // Buchungen VORKOMMEN — nicht mehr den gesamten Bestand.
  listProjectsByNumbers: vi.fn(async () => []),
}));
/** Was die Ansicht als Buchungen vorfindet — je Test setzbar. */
let buchungen: (TimeEntry & { id: string })[] = eintraege;
/** Der Rückruf der Live-Verbindung — damit ein Test eine neue Buchung „ankommen“ lassen kann (G12). */
let liveSenden: ((rows: (TimeEntry & { id: string })[]) => void) | null = null;
/** Wie oft die Karte „Arbeitszeitgrenzen“ ihre Buchungen geholt hat. */
let grenzAbfragen = 0;
/** Scheitert die Abfrage der Urlaubstage (Z7)? */
let urlaubScheitert = false;

vi.mock('@/lib/db/timeEntries', () => ({
  // Wie die Datenbank: nur die Buchungen im verlangten Zeitraum (18.10.2026: die Seite lädt nicht mehr das Jahr).
  subscribeEntriesInRange: vi.fn(
    (
      _company: string,
      from: string,
      to: string,
      cb: (rows: (TimeEntry & { id: string })[]) => void,
    ) => {
      liveSenden = (rows) => cb(rows.filter((b) => b.date >= from && b.date <= to));
      liveSenden(buchungen);
      return () => undefined;
    },
  ),
  listEntriesInRange: vi.fn(async () => buchungen),
  // Die Exporte je Person fragen nur deren Buchungen ab (Z8) — wie die Datenbank: Person und Zeitraum.
  listOwnEntriesInRange: vi.fn(async (_c: string, uid: string, from: string, to: string) =>
    buchungen.filter((b) => b.userId === uid && b.date >= from && b.date <= to)),
  /*
    Der Vorlauf für den Durchschnitt der 17 Wochen — hier ohne Buchungen.
    Jede Prüfung der Karte holt ihn einmal; daran wird sie gezählt. Die
    Buchungen um den Monat nimmt sie seit 19.10.2026 von der Seite.
  */
  arbeitszeitVorlauf: vi.fn(async () => {
    grenzAbfragen += 1;
    return [];
  }),
  // Die Summen, wie `baustellen_stunden` sie aus denselben Buchungen bildet.
  stundenDerBaustellen: vi.fn(async () => {
    const { groupProjectHours } = await vi.importActual<typeof import('@/lib/monatsauswertung')>('@/lib/monatsauswertung');
    return groupProjectHours(buchungen).map((g) => ({
      projectNumber: g.projectNumber, art: 'fach', minuten: g.fachMin, userId: null, userName: '', zuletzt: '',
    }));
  }),
  /*
    Der Urlaubsverlauf für den Übertrag — dieselben Buchungen, auf Urlaub
    gefiltert, und wie `urlaubstage_je_person` seit L5 nur Person und Tag:
    sonst rechnete eine Prüfung mit Feldern, die die Seite nicht mehr bekommt.
  */
  beobachteUrlaubstage: vi.fn(
    (
      _company: string,
      from: string,
      to: string,
      cb: (rows: Array<{ id: string; companyId: string; userId: string; date: string; status: 'Urlaub' }>) => void,
      onError: (e: Error) => void,
    ) => {
      // Z7: die Abfrage kann in die Frist laufen — dann meldet sie den Fehler statt Zeilen.
      if (urlaubScheitert) onError(new Error('Zeitüberschreitung'));
      else cb(buchungen.filter((b) => b.status === 'Urlaub' && b.date >= from && b.date <= to)
        .map((b) => ({ id: `urlaub:${b.userId}:${b.date}`, companyId: b.companyId, userId: b.userId, date: b.date, status: 'Urlaub' as const })));
      return () => undefined;
    },
  ),
  deleteTimeEntry: vi.fn(),
}));
/**
 * EIN Objekt, nicht bei jedem Aufruf ein neues.
 *
 * Die Ansicht haengt ihr Abonnement an die Identitaet von `user`. Im echten
 * Context ist das ein State-Wert und damit stabil; ein Mock, der jedes Mal
 * ein frisches Objekt liefert, loest dagegen eine Endlosschleife aus —
 * Effekt laeuft, setzt Zustand, rendert neu, neues user-Objekt, Effekt laeuft.
 */
const authWert = {
  user: {
    uid: 'chefin',
    email: 'chefin@perl.at',
    name: 'Petra Perl',
    role: 'Geschäftsführung' as const,
    companyId: 'perl',
    docId: 'chefin',
  },
  company: { id: 'perl', name: 'Perl Installationen GmbH' },
  loading: false,
  error: null,
  signIn: vi.fn(),
  signOut: vi.fn(),
  resetPassword: vi.fn(),
  reloadCompany: vi.fn(),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

/* Der Monatsabschluss (Z6) — die Funktionen der Datenbank als Attrappe, die Rechnung echt. */
const abschliessen = vi.fn(async (monat: string) => { void monat; });
const oeffnen = vi.fn(async (monat: string, grund: string) => { void monat; void grund; });
/** Was die Datenbank vor dem Abschluss als offen meldet (Z-7). */
const standLaden = vi.fn(async (monat: string): Promise<MonatOffen[]> => { void monat; return []; });
const danachLaden = vi.fn(async (monat: string): Promise<AbschlussAenderung[]> => { void monat; return []; });
/* Auszahlungen und Berichtigungen am Zeitkonto (Z-3), der Stand am Monatsende (Z-13). */
let kontoBuchungen: ZeitkontoBuchung[] = [];
let kontoBuchungenScheitern = false;
const buchenAmKonto = vi.fn(async (b: Omit<ZeitkontoBuchung, 'companyId'>) => { kontoBuchungen = [{ ...b, companyId: 'perl', vonName: 'Petra Perl' }, ...kontoBuchungen]; });
const entfernenAmKonto = vi.fn(async (id: string, grund: string) => { void grund; kontoBuchungen = kontoBuchungen.filter((b) => b.id !== id); });
const monatsendeLaden = vi.fn(async (monat: string) => { void monat; return new Map([['u1', { saldoH: 41.5, ausbezahltMin: 90 }]]); });
let abschlussVerlauf: Array<{ monat: string; aktion: 'abgeschlossen' | 'geoeffnet'; grund: string | null; vonName: string | null; am: string }> = [];
vi.mock('@/lib/db/zeitkonto', async () => {
  const echt = await vi.importActual<typeof import('@/lib/db/zeitkonto')>('@/lib/db/zeitkonto');
  return {
    ...echt,
    listMonatsabschluesse: async () => abschlussVerlauf,
    monatStand: (m: string) => standLaden(m),
    abschlussAenderungen: (m: string) => danachLaden(m),
    monatAbschliessen: (m: string) => abschliessen(m),
    monatOeffnen: (m: string, g: string) => oeffnen(m, g),
    listZeitkontoBuchungen: async (_c: string, nur: { uid?: string; von?: string; bis?: string } = {}) => kontoBuchungenScheitern ? Promise.reject(new Error('keine Verbindung')) : kontoBuchungen
      .filter((b) => (!nur.uid || b.userId === nur.uid) && (!nur.von || b.tag >= nur.von) && (!nur.bis || b.tag <= nur.bis)),
    zeitkontoBuchungEintragen: (b: Omit<ZeitkontoBuchung, 'companyId'>) => buchenAmKonto(b),
    zeitkontoBuchungEntfernen: (id: string, g: string) => entfernenAmKonto(id, g),
    zeitkontoMonatsende: (m: string) => monatsendeLaden(m),
  };
});

/*
  DIE FREIEN ZEITFELDER (M06b) — ohne Felder wie bisher; der eigene Block
  unten setzt einen Feldsatz und Werte.
*/
const zeitfelder: { fassung: unknown; definitionen: unknown[]; werte: unknown[] } = { fassung: null, definitionen: [], werte: [] };
vi.mock('@/lib/db/zeitfelder', () => ({
  feldsatzLaden: vi.fn(async () => ({ fassung: zeitfelder.fassung, definitionen: zeitfelder.definitionen })),
  gemerkterFeldsatz: vi.fn(() => null),
  listFeldwerte: vi.fn(async () => zeitfelder.werte),
  listZeitfeldFassungen: vi.fn(async () => (zeitfelder.fassung ? [zeitfelder.fassung] : [])),
}));

/** Die heruntergeladene CSV — nur ihr Inhalt; die Datei selbst legt der Browser an. */
const csvGeladen = vi.fn();
vi.mock('@/features/accounting/export', async (original) => ({
  ...(await original<typeof import('@/features/accounting/export')>()),
  downloadCsv: (inhalt: string, datei: string) => csvGeladen(inhalt, datei),
}));

/** Der Gesamtsaldo seit Eintritt — dieselbe Ladefunktion wie in der Zeiterfassung. */
const zeitguthabenLaden = vi.fn(async () => ({ saldoH: 12.5, hasConfig: true, daysWithoutEntry: 0 }));
/** Der Gesamtsaldo aller Konten für die Liste (19.10.2026) — dieselbe Rechnung, gebündelt geholt. */
const gesamtsaldenLaden = vi.fn(async (_betrieb: string, personen: AppUser[]) =>
  new Map(personen.filter((p) => p.appStartDate).map((p) => [p.uid, -3.25])));
vi.mock('@/features/vacations/zeitguthaben', () => ({
  zeitguthabenLaden: (...a: unknown[]) => zeitguthabenLaden(...(a as [])),
  gesamtsaldenLaden: (...a: unknown[]) => gesamtsaldenLaden(...(a as [string, AppUser[]])),
}));

/*
  DAS ZEITFORMULAR ALS ATTRAPPE. Geprüft wird hier, WO es erscheint (im
  Seitenfenster) und für WEN — das Formular selbst prüfen die Tests der
  Zeiterfassung. Es lädt Baustellen und Geburtsdaten, die diese Datei nicht
  nachbildet.
*/
vi.mock('@/features/time/TimeForm', () => ({
  default: ({
    entry,
    onCancel,
    vorbelegung,
  }: {
    entry?: { id: string };
    onCancel?: () => void;
    vorbelegung?: { userId?: string; date?: string } | null;
  }) => (
    <div>
      <p>Formular für {entry ? entry.id : 'neu'}</p>
      {/* Runde 4: „Zeit erfassen“ am Tag gibt Person und Tag mit. */}
      {vorbelegung && <p>Vorbelegt: {vorbelegung.userId ?? '–'} am {vorbelegung.date ?? '–'}</p>}
      <button type="button" onClick={onCancel}>Abbrechen</button>
    </div>
  ),
}));


beforeEach(() => {
  // Der Feldsatz liegt im Zwischenspeicher der App (M06b) — je Fall frisch.
  zwischenspeicherLeeren();
  zeitfelder.fassung = null;
  zeitfelder.definitionen = [];
  zeitfelder.werte = [];
  anpassungen = [];
  urlaubHinweise = [];
  kontoBuchungen = [];
  buchenAmKonto.mockClear();
  entfernenAmKonto.mockClear();
  benutzer = [monteur];
  buchungen = eintraege;
  liveSenden = null;
  grenzAbfragen = 0;
  urlaubScheitert = false;
  zeitguthabenLaden.mockClear();
  gesamtsaldenLaden.mockClear();
  // Fest auf den 31.08.2026, damit "heute" den Test nicht mit der Zeit
  // verschiebt. shouldAdvanceTime, weil userEvent intern Zeitgeber braucht.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 7, 31, 10, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

/*
  SEIT RUNDE 4 (Auftrag 3.5) steht der Tagesnachweis im Seitenfenster der
  Person, als Liste statt als Tabelle (das Fenster ist 440 px breit). Geprüft
  wird weiter der Tagesnachweis — beim Namen gesucht.
*/
const tagesnachweis = () => screen.getByRole('list', { name: /Tagesnachweis/ });

/*
  DER NAME DER PERSON IN DER LISTE. Seit Runde 4 trägt auch jeder Tag im
  Streifen den Namen im `aria-label` („Neu Eingestellt, Mo 17.08. · …“) —
  gesucht wird deshalb der Knopf mit dem Namen (`.ue-person`), der das
  Seitenfenster öffnet wie bisher der Kopf der Karte.
*/
async function personKnopf(name: string): Promise<HTMLElement> {
  const knoepfe = await screen.findAllByRole('button', { name: new RegExp(`^${name}`) });
  const k = knoepfe.find((b) => b.classList.contains('ue-person'));
  if (!k) throw new Error(`Kein Namensknopf für ${name}`);
  return k;
}

/** Das Seitenfenster der Person („Person im Monat“). */
const fenster = () => screen.getByRole('dialog', { name: /Neu Eingestellt, August 2026/ });

async function oeffneMitarbeiter() {
  // userEvent wartet intern ueber Zeitgeber. Ohne advanceTimers dreht es sich
  // gegen die eingefrorene Uhr fest und der Test laeuft nie zu Ende.
  const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  // Der ToastProvider gehoert dazu: die Ansicht meldet Erfolge darueber.
  render(
    <MemoryRouter>
      <ToastProvider>
        <AccountingView />
      </ToastProvider>
    </MemoryRouter>,
  );
  const kopf = await personKnopf('Neu Eingestellt');
  await nutzer.click(kopf);
  return kopf;
}

describe('Mitarbeiteruebersicht — Eintritt zur Monatsmitte', () => {
  it('rechnet die Tage VOR dem Eintritt nicht ins Soll', async () => {
    await oeffneMitarbeiter();

    /**
     * Vom 17. bis GESTERN (30.8., ein Sonntag) liegen 10 Werktage, also 80
     * Stunden Soll — nicht die 168 des ganzen Monats, und auch nicht die 88
     * inklusive des heutigen 31.
     *
     * Der heutige Tag zaehlt nicht mit: er ist noch nicht vorbei. Diese
     * Erwartung stand hier vorher auf 88:00 und hielt damit denselben Fehler
     * im Kleinen fest, der im Betrieb als „00:00 von 176:00 · −176:00" am
     * Monatsanfang auffiel.
     */
    /*
      Das Soll steht seit dem Umbau nicht mehr als eigene Kennzahl da, sondern
      als Herleitung unter dem Saldo: „80:00 von 80:00 Soll bisher". Geprueft
      wird unveraendert die ZAHL — nur eben dort, wo sie jetzt steht. Seit
      Runde 4 im Seitenfenster; auf der Seite steht dieselbe Zahl in der
      Zeile („Soll bisher“) und in der Kennzahl „Gebucht bisher“.
    */
    expect(within(fenster()).getByText(/von 80:00 Soll/)).toHaveTextContent('80:00 von 80:00 Soll bisher');
  });

  it('zeigt keinen Minus-Saldo, wenn ab Eintritt vollstaendig gebucht wurde', async () => {
    await oeffneMitarbeiter();

    // 10 gebuchte Tage a 8 Stunden = 80 Stunden Ist, und genau 80 Stunden
    // Soll bis gestern. Der Saldo ist damit ausgeglichen — und eben nicht
    // -168:00 und auch nicht -08:00 fuer den laufenden Tag.
    // `nextElementSibling` und nicht `previous`: die Beschriftung steht jetzt
    // ueber der Zahl, nicht darunter.
    const saldo = screen.getByText('Saldo im Monat').nextElementSibling;
    expect(saldo).toHaveTextContent('00:00');
  });

  it('setzt den Saldo ruhig — Tinte, halbfett, kein Rot (Rückmeldung 24.09.2026)', async () => {
    // „Der Saldo zu fett und gross, und das Rot mit dem Rot direkt darunter."
    // Die Farbe trägt der Punkt in der Kopfzeile, nicht die grosse Zahl.
    await oeffneMitarbeiter();
    const saldo = screen.getByText('Saldo im Monat').nextElementSibling as HTMLElement;
    expect(saldo.className).toMatch(/text-ink/);
    expect(saldo.className).not.toMatch(/text-(danger|success)|font-bold|text-\[2rem\]/);
  });

  it('fuehrt keinen Tag vor dem Eintritt als fehlende Buchung', async () => {
    await oeffneMitarbeiter();

    // Der 3. bis 14. August liegen vor dem Eintritt und duerfen nirgends als
    // Versaeumnis auftauchen.
    const luecken = screen.queryByText(/Arbeitstage ohne Buchung/);
    expect(luecken?.textContent ?? '').not.toMatch(/1[0-9] Arbeitstage/);
    expect(screen.queryByText(/03\.08\./)).not.toBeInTheDocument();
  });

  it('fuehrt auch keinen FEIERTAG vor dem Eintritt', async () => {
    /*
      Der Nachweis beginnt beim Eintritt — dafuer gibt es das Datum. Ein Tag
      ohne Buchung kam trotzdem herein, wenn er ein Feiertag war: bei einem
      Eintritt am 17. August stand dort „Sa 15.08. Mariä Himmelfahrt", ein
      Tag, an dem die Person noch gar nicht im Betrieb war.
    */
    await oeffneMitarbeiter();

    const tabelle = tagesnachweis();
    expect(within(tabelle).queryByText('Sa 15.08.')).not.toBeInTheDocument();
    expect(within(tabelle).queryByText(/Mariä Himmelfahrt/)).not.toBeInTheDocument();
  });

  it('zeigt eine BUCHUNG vor dem Eintritt trotzdem', async () => {
    /*
      Der Feiertagsfilter darf nicht zum Buchungsfilter werden. Eine Zeit vor
      dem Eintritt ist eine Merkwuerdigkeit in den Daten — falsches
      Eintrittsdatum, falscher Mitarbeiter, vertippter Tag. Die soll man
      SEHEN. Sie wegzufiltern hiesse zudem, sie aus der Liste zu nehmen,
      waehrend der Fuss sie weiterzaehlt: genau der Widerspruch, der in
      dieser Ansicht gerade behoben wurde.
    */
    buchungen = [...eintraege, eintrag('2026-08-10')];
    await oeffneMitarbeiter();

    const tabelle = tagesnachweis();
    expect(within(tabelle).getByText('Mo 10.08.')).toBeInTheDocument();
  });

  it('listet im Tagesnachweis nur Tage ab dem Eintritt', async () => {
    await oeffneMitarbeiter();

    const tabelle = tagesnachweis();
    expect(within(tabelle).getByText('Mo 17.08.')).toBeInTheDocument();
    expect(within(tabelle).queryByText('Mo 03.08.')).not.toBeInTheDocument();
  });
});

/**
 * Was dasteht, wenn die Liste leer ist.
 *
 * AUS DEM BETRIEB GEMELDET: die Geschäftsführung bucht eine Zeit und liest
 * danach, es gebe keine Mitarbeiter. Die Aussage war richtig — ohne
 * eingeschaltetes Zeitkonto erscheint die Geschäftsführung hier nicht —, aber
 * sie klang nach einem Fehler, wo eine Erklärung hingehört.
 */
/**
 * MEHRERE BUCHUNGEN AN EINEM TAG — und was die Übersicht davon zeigt.
 *
 * AUS DEM BETRIEB GEMELDET: „die zweite Zeitbuchung an einem Tag erscheint
 * zwar in der Projektauswertung, aber wird in der Mitarbeiterübersicht nicht
 * angezeigt."
 *
 * Der Tagesnachweis nahm mit `find` die ERSTE Buchung des Tages. Das war
 * richtig, solange je Tag nur eine möglich war; seit ein Monteur mehrere
 * Baustellen an einem Tag buchen kann, ist es falsch — und besonders
 * unangenehm, weil der Fuß trotzdem ALLE zählte: „4 Einträge · 31:00" über
 * drei sichtbaren Zeilen. Die vierte Buchung war weder zu sehen noch zu
 * bearbeiten oder zu löschen.
 */
describe('Mitarbeiteruebersicht — mehrere Buchungen an einem Tag', () => {
  const zweiterEinsatz: TimeEntry & { id: string } = {
    id: 'e-zweiter',
    companyId: 'perl',
    date: '2026-08-17',
    status: 'Anwesend',
    startTime: '16:00',
    endTime: '19:00',
    breakDuration: 0,
    userId: 'u1',
    userName: monteur.name,
    projectNumber: 'B-2026-0002',
    customerName: 'Zweite Baustelle',
    isEmergency: true,
  };

  beforeEach(() => {
    buchungen = [...eintraege, zweiterEinsatz];
  });

  it('holt die Gesamtstunden der Baustellen als Summen, nicht alle Buchungen aller Jahre', async () => {
    // Analyse 09.10.2026: dieselbe Abfrage hatte das Budget der Startseite 60 s gekostet.
    vi.mocked(stundenDerBaustellen).mockClear();
    await oeffneMitarbeiter();
    await waitFor(() => expect(stundenDerBaustellen).toHaveBeenCalled());
    expect(vi.mocked(stundenDerBaustellen).mock.calls[0][0]).toContain('B-2026-0002');
  });

  it('zeigt BEIDE Buchungen des Tages, nicht nur die erste', async () => {
    await oeffneMitarbeiter();

    const tabelle = tagesnachweis();
    // Zweimal derselbe Tag — einmal je Buchung.
    expect(within(tabelle).getAllByText('Mo 17.08.')).toHaveLength(2);
    expect(within(tabelle).getByText('Zweite Baustelle')).toBeInTheDocument();
  });

  it('zählt im Fuß nicht mehr, als es zeigt', async () => {
    /*
      DER WIDERSPRUCH, DER GEMELDET WURDE. Der Fuß zählte alle Einträge, die
      Liste zeigte weniger. Eine Ansicht, die sich selbst widerspricht,
      kostet mehr Vertrauen als eine, die etwas gar nicht kann.
    */
    await oeffneMitarbeiter();

    const tabelle = tagesnachweis();
    expect(within(tabelle).getByText('11 Einträge')).toBeInTheDocument();
    // 10 Tage à 08:00 plus der zweite Einsatz mit 03:00.
    /*
      Gezählt werden die Zeilen mit „Bearbeiten" — das sind genau die
      Buchungen. Eine feste Zeilenzahl wäre brittle: der Nachweis führt auch
      Feiertage ohne Buchung (im August 2026 der 15.).
    */
    expect(within(tabelle).getAllByRole('button', { name: / bearbeiten$/ })).toHaveLength(11);
  });

  it('zeigt den Notdienst-Haken — er hängt an einem Zuschlag', async () => {
    /*
      GEMELDET: „Notdienst wurde angehakt, aber das scheint nicht auf."
      Gespeichert war er; gezeigt wurde er nur in der eigenen Zeitübersicht.
      Wer ihn hier nicht sieht, schreibt die Stunde ohne den Zuschlag von
      +100 % in die Rechnung — und das fällt niemandem auf, weil die Zahl
      plausibel aussieht.
    */
    await oeffneMitarbeiter();

    const tabelle = tagesnachweis();
    expect(within(tabelle).getByText('Notdienst')).toBeInTheDocument();
  });
});

describe('Mitarbeiteruebersicht — die leere Liste erklaert sich', () => {
  const gf: AppUser = {
    ...monteur,
    id: 'gf', uid: 'gf', name: 'Julian Deutsch', role: 'Geschäftsführung',
  } as AppUser;

  it('sagt, WARUM niemand dasteht, wenn es nur Leitung gibt', async () => {
    benutzer = [gf];
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Kein Konto erscheint in dieser Auswertung/)).toBeInTheDocument();
    expect(screen.getByText(/Geschäftsführung und Administrator nur, wenn es in ihrer Benutzerakte eingeschaltet ist/)).toBeInTheDocument();
  });

  /*
    DIE PROJEKTLEITUNG FÜHRT EIN ZEITKONTO — entschieden am 24.09.2026.

    Vorher stand sie hier als „führt kein Zeitkonto“ und bekam trotzdem
    „17 Tage fehlen“ (Prüflauf F12). Jetzt hat sie ein Soll und einen Saldo
    wie alle, die Zeit buchen.
  */
  it('zeigt die Projektleitung mit Saldo, wie jedes Zeitkonto', async () => {
    const pl: AppUser = {
      ...monteur,
      id: 'pl', uid: 'pl', name: 'Paula Leiter', role: 'Projektleiter',
    } as AppUser;
    benutzer = [gf, pl];
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await personKnopf('Paula Leiter')).toBeInTheDocument();
    expect(screen.queryByText('führt kein Zeitkonto')).not.toBeInTheDocument();
    // Seit Runde 4 Teil der Zeile („Projektleiter · …“) — deshalb als Ausschnitt gesucht.
    expect(screen.queryByText(/kein Eintritt hinterlegt/)).not.toBeInTheDocument();
    expect(screen.queryByText('Julian Deutsch')).not.toBeInTheDocument();
  });

  it('zeigt die Geschäftsführung, wenn ihr Zeitkonto eingeschaltet ist', async () => {
    benutzer = [{ ...gf, fuehrtZeitkonto: true }];
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await personKnopf('Julian Deutsch')).toBeInTheDocument();
  });

  it('die Administration nur, wenn ihr Zeitkonto eingeschaltet ist (Grenze 11)', async () => {
    const ada: AppUser = { ...gf, id: 'ad', uid: 'ad', name: 'Ada Admin', role: 'Administrator' };
    benutzer = [{ ...ada, fuehrtZeitkonto: true }];
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await personKnopf('Ada Admin')).toBeInTheDocument();
    cleanup();
    zwischenspeicherLeeren();
    benutzer = [{ ...ada, fuehrtZeitkonto: false }];
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );

    await screen.findByText(/Kein Konto erscheint in dieser Auswertung/);
    expect(screen.queryByText('Ada Admin')).not.toBeInTheDocument();
  });

  it('und die Geschäftsführung ohne Zeitkonto weiterhin nicht', async () => {
    benutzer = [gf];
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );

    await screen.findByText(/Kein Konto erscheint in dieser Auswertung/);
    expect(screen.queryByText('Julian Deutsch')).not.toBeInTheDocument();
  });

  it('sagt etwas anderes, wenn wirklich niemand angelegt ist', async () => {
    // „Noch keine Benutzer" und „keiner davon führt ein Zeitkonto" sind zwei
    // verschiedene Lagen mit zwei verschiedenen naechsten Schritten.
    benutzer = [];
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Noch keine Benutzer angelegt.')).toBeInTheDocument();
  });
});

/**
 * Soll bisher mit Abwesenheiten — und ein Tag aus einem Antrag.
 *
 * Gefunden im Prüflauf vom 24.09.2026: vom Soll bis gestern wurden die
 * Krank- und Urlaubstage des GANZEN Monats abgezogen, auch die, die noch
 * kommen. Hier: Urlaub am 28. (im Soll), krank heute am 31. (noch nicht im
 * Soll). Richtig sind 9 Solltage, also 72:00 — vorher standen 64:00 da.
 */
describe('Mitarbeiteruebersicht — Abwesenheiten im Soll', () => {
  it('zieht nur ab, was im Soll steckt, und führt beim Antragstag zum Antrag', async () => {
    buchungen = [
      ...eintraege.slice(0, 9),
      { ...eintrag('2026-08-28'), id: 'u-28', status: 'Urlaub', startTime: undefined, endTime: undefined, vacationId: 'v1' },
      { ...eintrag('2026-08-31'), id: 'k-31', status: 'Krank', startTime: undefined, endTime: undefined, krankmeldungId: 'k1' },
    ];
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );
    await nutzer.click(await personKnopf('Neu Eingestellt'));

    expect(within(fenster()).getByText(/von 72:00 Soll/)).toBeInTheDocument();
    const tabelle = tagesnachweis();
    expect(handlung({ name: 'Urlaubsantrag' }, tabelle)).toBeInTheDocument();
    expect(within(tabelle).getAllByRole('button', { name: / bearbeiten$/ })).toHaveLength(9);
  });
});

describe('Gesamtsaldo neben dem Monatssaldo (Testbericht 30.09.2026, M8)', () => {
  it('zeigt den Stand seit Eintritt und den Start-Saldo darin — dieselbe Zahl wie die Spalte der Liste', async () => {
    benutzer = [{ ...monteur, initialOvertime: 5 }];
    await oeffneMitarbeiter();
    // Runde 5, G6: der Wert, darunter klein „seit …“ — das Wort „Gesamtsaldo“ steht nur in der Beschriftung.
    // Runde 6, G7: der Wert kommt aus der Liste (`gesamtsaldenLaden`), nicht aus einer eigenen Abfrage.
    await waitFor(() =>
      expect(screen.getByTestId('gesamtsaldo')).toHaveTextContent('-03:15seit 17.08.2026 · darin Start-Saldo +05:00'));
    expect(screen.getByTestId('gesamtsaldo').closest('.pf-kennzahl')?.textContent?.match(/Gesamtsaldo/g)).toHaveLength(1);
    expect(zeitguthabenLaden).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ohne Zahl der Liste lädt das Fenster selbst, wie bisher', async () => {
    gesamtsaldenLaden.mockRejectedValue(new Error('weg'));
    try {
      benutzer = [{ ...monteur, initialOvertime: 5 }];
      await oeffneMitarbeiter();
      await waitFor(() =>
        expect(screen.getByTestId('gesamtsaldo')).toHaveTextContent('+12:30seit 17.08.2026 · darin Start-Saldo +05:00'));
      expect(zeitguthabenLaden).toHaveBeenCalledWith(expect.objectContaining({ uid: 'u1' }), expect.any(Boolean));
    } finally {
      gesamtsaldenLaden.mockReset();
      gesamtsaldenLaden.mockImplementation(async (_betrieb: string, personen: AppUser[]) =>
        new Map(personen.filter((p) => p.appStartDate).map((p) => [p.uid, -3.25])));
    }
  });

  /*
    TESTBERICHT RUNDE 6, G7: im offenen Fenster einen Eintrag gelöscht — „Saldo
    im Monat“ sprang, „Gesamtsaldo“ blieb, die Spalte der Liste daneben
    rechnete nach. Jetzt rechnen beide mit.
  */
  it('rechnet nach einer Änderung im offenen Fenster mit der Liste nach', async () => {
    await oeffneMitarbeiter();
    await waitFor(() => expect(screen.getByTestId('gesamtsaldo')).toHaveTextContent('-03:15'));
    gesamtsaldenLaden.mockImplementation(async (_betrieb: string, personen: AppUser[]) =>
      new Map(personen.filter((p) => p.appStartDate).map((p) => [p.uid, -11.25])));
    try {
      // Der Eintrag vom 28.08. ist weg — so meldet es die Live-Verbindung.
      act(() => liveSenden!(buchungen.filter((b) => b.date !== '2026-08-28')));
      await act(async () => { vi.advanceTimersByTime(1600); });
      await waitFor(() => expect(within(fenster()).getByTestId('gesamtsaldo')).toHaveTextContent('-11:15'));
    } finally {
      gesamtsaldenLaden.mockImplementation(async (_betrieb: string, personen: AppUser[]) =>
        new Map(personen.filter((p) => p.appStartDate).map((p) => [p.uid, -3.25])));
    }
  });


  const zeigeListe = () => render(<MemoryRouter><ToastProvider><AccountingView /></ToastProvider></MemoryRouter>);

  /*
    AUSZAHLUNG UND BERICHTIGUNG (Durchsicht 23.11.2026, Z-3).
    GEGENPROBE: ohne den Zähler `saldoStand` holt die Liste ihre Salden nach
    der Buchung nicht neu — der erste Fall ist rot.
  */
  it('eine Auszahlung geht vom Gesamtsaldo ab: eintragen, sehen, entfernen', async () => {
    await oeffneMitarbeiter();
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await waitFor(() => expect(screen.getByTestId('gesamtsaldo')).toHaveTextContent('-03:15'));
    expect(within(fenster()).queryByText('Auszahlungen und Berichtigungen')).toBeNull();
    await nutzer.click(within(fenster()).getByRole('button', { name: /Weitere Aktionen/ }));
    await nutzer.click(await screen.findByRole('menuitem', { name: 'Auszahlung eintragen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Zeitkonto von Neu Eingestellt' });
    expect(within(dialog).getByRole('button', { name: 'Eintragen' })).toBeDisabled();
    await nutzer.type(within(dialog).getByLabelText(/Ausbezahlte Stunden/), '1,5');
    expect(within(dialog).getByTestId('zkb-danach')).toHaveTextContent('Gesamtsaldo -03:15, danach -04:45');
    const vorher = gesamtsaldenLaden.mock.calls.length;
    await nutzer.click(within(dialog).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(buchenAmKonto).toHaveBeenCalledTimes(1));
    expect(buchenAmKonto.mock.calls[0][0]).toMatchObject({ userId: 'u1', tag: '2026-08-31', minuten: -90, art: 'ausbezahlt' });
    expect(await within(fenster()).findByText('Ausbezahlt am 31.08.2026')).toBeInTheDocument();
    expect(screen.getByTestId('gesamtsaldo')).toHaveTextContent('darin ausbezahlt -01:30');
    await act(async () => { vi.advanceTimersByTime(1600); });
    await waitFor(() => expect(gesamtsaldenLaden.mock.calls.length).toBeGreaterThan(vorher));

    await nutzer.click(within(fenster()).getByRole('button', { name: 'Buchung vom 31.08.2026 entfernen' }));
    const frage = await screen.findByRole('dialog', { name: 'Buchung entfernen?' });
    expect(within(frage).getByRole('button', { name: 'Entfernen' })).toBeDisabled();
    await nutzer.type(within(frage).getByLabelText(/Grund/), 'Doppelt eingetragen');
    await nutzer.click(within(frage).getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => expect(entfernenAmKonto).toHaveBeenCalledWith(expect.any(String), 'Doppelt eingetragen'));
    await waitFor(() => expect(within(fenster()).queryByText('Ausbezahlt am 31.08.2026')).toBeNull());
  });

  it('eine Berichtigung braucht einen Grund und darf ins Plus', async () => {
    await oeffneMitarbeiter();
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await nutzer.click(within(fenster()).getByRole('button', { name: /Weitere Aktionen/ }));
    await nutzer.click(await screen.findByRole('menuitem', { name: 'Auszahlung eintragen' }));
    const dialog = await screen.findByRole('dialog', { name: /^Zeitkonto von/ });
    await nutzer.selectOptions(within(dialog).getByLabelText('Was'), 'berichtigt');
    await nutzer.type(within(dialog).getByLabelText(/^Stunden/), '2');
    expect(within(dialog).getByRole('button', { name: 'Eintragen' })).toBeDisabled();
    await nutzer.type(within(dialog).getByLabelText(/Grund/), 'Mit der Kanzlei abgestimmt');
    await nutzer.click(within(dialog).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(buchenAmKonto).toHaveBeenCalledTimes(1));
    expect(buchenAmKonto.mock.calls[0][0]).toMatchObject({ minuten: 120, art: 'berichtigt', vermerk: 'Mit der Kanzlei abgestimmt' });
  });

  it('steht im Personenvergleich als eigene Spalte — für alle Personen auf einmal geholt', async () => {
    benutzer = [monteur];
    zeigeListe();
    const zeile = await screen.findByText('Gesamtsaldo', { selector: '.ue-zahl-name' });
    await waitFor(() => expect(zeile.parentElement).toHaveTextContent('Gesamtsaldo-03:15'));
    // Mit weicher Trennstelle (Runde 6, G8) — der Text bleibt „Gesamtsaldo“.
    expect(screen.getByText('Gesamt\u00ADsaldo', { selector: '.ue-kopf-zahl' })).toBeInTheDocument();
    expect(gesamtsaldenLaden).toHaveBeenCalledWith('perl', [expect.objectContaining({ uid: 'u1' })], expect.any(Boolean));
    // Die Liste holt nicht je Person einzeln.
    expect(zeitguthabenLaden).not.toHaveBeenCalled();
  });

  it('ohne Eintrittsdatum steht ein Strich, kein Saldo von null', async () => {
    benutzer = [{ ...monteur, appStartDate: undefined }];
    zeigeListe();
    const zeile = await screen.findByText('Gesamtsaldo', { selector: '.ue-zahl-name' });
    await waitFor(() => expect(gesamtsaldenLaden).toHaveBeenCalled());
    await waitFor(() => expect(zeile.parentElement).toHaveTextContent('Gesamtsaldo—'));
  });

  it('kommt der Gesamtsaldo nicht, sagt es die Seite, und die Liste bleibt', async () => {
    gesamtsaldenLaden.mockRejectedValueOnce(new Error('weg'));
    zeigeListe();
    expect(await screen.findByText(/Der Gesamtsaldo/)).toBeInTheDocument();
    expect(screen.getByText('Gesamtsaldo', { selector: '.ue-zahl-name' }).parentElement).toHaveTextContent('Gesamtsaldo—');
    expect(screen.getByText('Saldo Monat', { selector: '.ue-zahl-name' })).toBeInTheDocument();
  });

  it('bleibt gleich: im Tagesstreifen und in der Woche keine vierte Zahl', async () => {
    zeigeListe();
    await screen.findByText('Gesamtsaldo', { selector: '.ue-zahl-name' });
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(handlung({ name: 'Alle Tage vergleichen' }));
    await waitFor(() => expect(screen.queryByText('Gesamtsaldo', { selector: '.ue-zahl-name' })).toBeNull());
    expect(screen.getByText('Saldo Monat', { selector: '.ue-zahl-name' })).toBeInTheDocument();
  });

  // Testbericht Runde 5, G6: „Tagessoll 08:00“ war der Durchschnitt eines eigenen Solls je Wochentag.
  it('nennt ein eigenes Tagessoll je Wochentag, nicht den Durchschnitt', async () => {
    benutzer = [{ ...monteur, weeklyTargetHours: 40, tagessoll: { '1': 8.5, '2': 8.5, '3': 8.5, '4': 8.5, '5': 6 } }];
    await oeffneMitarbeiter();
    expect(await screen.findByText(/Tagessoll Mo 08:30, Di 08:30, Mi 08:30, Do 08:30, Fr 06:00 Std/)).toBeInTheDocument();
    expect(screen.queryByText(/Tagessoll 08:00 Std/)).toBeNull();
  });

  it('Gegenprobe: ohne eigenes Tagessoll bleibt die Zeile, wie sie war', async () => {
    benutzer = [{ ...monteur, weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5] }];
    await oeffneMitarbeiter();
    const zeile = (await screen.findByText('Abwesenheiten und Zeitkonto')).closest('details')!;
    expect(zeile).toHaveTextContent(/Tagessoll 08:00 Std · Wochenstunden 40:00 Std \d+ Solltage?/);
  });

  it('lädt erst beim Öffnen des Seitenfensters', async () => {
    zeitguthabenLaden.mockClear();
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );
    await personKnopf('Neu Eingestellt');
    expect(zeitguthabenLaden).not.toHaveBeenCalled();
  });
});

describe('Im Supportzugang (Testbericht 30.09.2026, M40)', () => {
  it('steht „nicht einsehbar“ statt fehlender Tage und eines Saldos', async () => {
    // Zeitbuchungen liest der Support nicht — die Liste kommt leer an.
    buchungen = [];
    (authWert as { einblick?: unknown }).einblick = { company_id: 'perl', stufe: 'ansehen' };
    try {
      const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(
        <MemoryRouter>
          <ToastProvider>
            <AccountingView />
          </ToastProvider>
        </MemoryRouter>,
      );
      const kopf = await personKnopf('Neu Eingestellt');
      expect(kopf).toHaveTextContent('nicht einsehbar');
      expect(kopf).not.toHaveTextContent(/fehlen|ohne Buchung|−|-\d/);
      expect(screen.getByText(/Im Supportzugang sind Zeitbuchungen/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Monats-CSV' })).not.toBeInTheDocument();
      // Keine Kennzahlen, keine Woche (Auftrag 3.2): alles käme aus verschlossenen Buchungen.
      expect(screen.queryByText('Tage ohne Buchung')).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Ansicht' })).not.toBeInTheDocument();
      await nutzer.click(kopf);
      expect(screen.getByRole('dialog')).toHaveTextContent('Zeitbuchungen, Urlaube und Krankenstände sind im Supportzugang nicht einsehbar.');
      expect(screen.queryByText('Saldo im Monat')).not.toBeInTheDocument();
      // Ohne Zeitbuchungen keine Prüfung der Grenzen — sie entwarnte fälschlich.
      expect(screen.queryByText(/Arbeitszeitgrenzen/)).not.toBeInTheDocument();
      expect(grenzAbfragen).toBe(0);
    } finally {
      delete (authWert as { einblick?: unknown }).einblick;
    }
  });
});

/*
  NUR DER GEZEIGTE ZEITRAUM (Mengengerüst, 18.10.2026). Die Seite lud jede
  Buchung des Jahres — im Testbestand 35.100 Zeilen, 22 MB. Gebraucht wurde
  das Jahr nur für die Urlaubstage; die kommen aus der eigenen Abfrage.
*/
describe('Mitarbeiterübersicht: was sie lädt', () => {
  it('holt die Buchungen des Monats mit einer Woche davor und danach — nicht das Jahr', async () => {
    const abo = vi.mocked((await import('@/lib/db/timeEntries')).subscribeEntriesInRange);
    abo.mockClear();
    await oeffneMitarbeiter();
    expect(abo).toHaveBeenCalledWith('perl', '2026-07-25', '2026-09-07', expect.any(Function), expect.any(Function));
    expect(abo).not.toHaveBeenCalledWith('perl', '2026-01-01', '2026-12-31', expect.any(Function), expect.any(Function));
  });

  it('in der Woche auch deren Tage, wenn sie vor dem Monat liegt', async () => {
    const nutzer = zeichneSeite('/accounting?ansicht=woche');
    await personKnopf('Neu Eingestellt');
    const abo = vi.mocked((await import('@/lib/db/timeEntries')).subscribeEntriesInRange);
    // Sechs Wochen zurück: Mo 20.07. — vor dem 25.07., bis wohin der August sonst lädt.
    for (let i = 0; i < 6; i++) await nutzer.click(handlung({ name: 'Vorige Woche' }));
    const [, von] = abo.mock.calls[abo.mock.calls.length - 1];
    expect(von <= '2026-07-20').toBe(true);
  });

  it('Gegenprobe: Urlaub im Jahr zählt auch die Urlaubstage außerhalb des Monats; der Rest am Monatsende nur bis zum Monatsende (Z5)', async () => {
    const urlaub = (date: string) => ({ ...eintrag(date), id: `u-${date}`, status: 'Urlaub' as const, startTime: undefined, endTime: undefined });
    await oeffneMitarbeiter();
    const zahl = () => Number((screen.getByTestId('resturlaub').textContent ?? '').match(/Rest am Monatsende(-?[\d,]+)/)![1].replace(',', '.'));
    const ohne = zahl();
    cleanup();

    // März (vor dem Eintritt am 17.08.) und Oktober — beide nicht im geladenen August.
    buchungen = [...eintraege, urlaub('2026-03-10'), urlaub('2026-10-05')];
    await oeffneMitarbeiter();
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    // Der Verlauf beginnt mit dem Eintritt: der März zählt nicht. Der Oktober liegt nach dem
    // August — er ist am Monatsende noch nicht genommen, sondern verplant (Z5; vorher: ohne − 1).
    expect(zahl()).toBeCloseTo(ohne, 2);
    expect(screen.getByTestId('resturlaub')).toHaveTextContent('davon verplant: 1 Tag');
    csvGeladen.mockClear();
    await nutzer.click(handlung({ name: 'Monat als CSV' }, fenster()));
    expect(csvGeladen).toHaveBeenCalledTimes(1);
    // „Urlaub im Jahr“ zählt jeden Urlaubstag des Jahres — wie bisher aus dem Jahresbestand.
    expect(csvGeladen.mock.calls[0][0]).toMatch(/Urlaub 2026 gesamt;2 Tage/);
  });
});

describe('Mitarbeiteruebersicht — angepasster Urlaubsanspruch (Plan 10.3)', () => {
  it('rechnet die Anpassung in den Resturlaub und nennt sie', async () => {
    await oeffneMitarbeiter();
    const ohne = screen.getByTestId('resturlaub').textContent ?? '';
    expect(ohne).not.toMatch(/Anspruch angepasst/);
    // Runde 5, G6: die Beschriftung nur einmal, nicht noch einmal im Wert.
    expect(ohne.match(/Rest am Monatsende/g)).toHaveLength(1);
    cleanup();

    anpassungen = [{ id: 'a1', userId: 'u1', urlaubsjahr: 2026, tage: -6.25, grund: 'Unbezahlter Urlaub' }];
    await oeffneMitarbeiter();
    const mit = screen.getByTestId('resturlaub').textContent ?? '';
    expect(mit).toMatch(/Anspruch angepasst: −6,25 Tage/);
    const zahl = (t: string) => Number(t.match(/Rest am Monatsende(-?[\d,]+)\s*Tage?/)![1].replace(',', '.'));
    expect(zahl(mit)).toBeCloseTo(zahl(ohne) - 6.25, 2);
  });
});

describe('Mitarbeiteruebersicht — Verjährung nur mit Hinweis (Z-12)', () => {
  it('ein alter Jahrgang zählt, bis ein rechtzeitiger Hinweis festgehalten ist', async () => {
    benutzer = [{ ...monteur, appStartDate: '2023-01-01' }];
    const zahl = () => Number((screen.getByTestId('resturlaub').textContent ?? '').match(/Rest am Monatsende(-?[\d,]+)/)![1].replace(',', '.'));
    await oeffneMitarbeiter();
    const ohne = zahl();
    cleanup();
    urlaubHinweise = [{ id: 'h', userId: 'u1', urlaubsjahr: 2023, rechtzeitig: false }];
    await oeffneMitarbeiter();
    expect(zahl()).toBe(ohne);
    cleanup();
    urlaubHinweise = [{ id: 'h', userId: 'u1', urlaubsjahr: 2023, rechtzeitig: true }];
    await oeffneMitarbeiter();
    expect(zahl()).toBe(ohne - 25);
  });
});

describe('Mitarbeiteruebersicht — Arbeitszeitgrenzen nach dem Buchen (Runde 3, G12)', () => {
  it('eine neue Buchung auf derselben Seite prüft die Karte neu, ohne Neuladen', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Im August 2026 wurde keine Grenze überschritten.')).toBeInTheDocument();
    const vorher = grenzAbfragen;

    // Das Büro bucht 13 Stunden — die Live-Verbindung meldet den neuen Stand.
    buchungen = [...eintraege, { ...eintrag('2026-08-31'), id: 'neu', startTime: '05:00', endTime: '18:30' }];
    act(() => liveSenden!(buchungen));

    expect(await screen.findByText(/13:00 Std\. am 31\.08\. — höchstens 12 Std\./)).toBeInTheDocument();
    expect(grenzAbfragen).toBe(vorher + 1);
  });

  it('holt die Buchungen um den Monat nicht noch einmal — sie kommen von der Seite (Ladezeit, 19.10.2026)', async () => {
    const { listEntriesInRange } = await import('@/lib/db/timeEntries');
    vi.mocked(listEntriesInRange).mockClear();
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Im August 2026 wurde keine Grenze überschritten.')).toBeInTheDocument();
    expect(grenzAbfragen).toBe(1);
    expect(listEntriesInRange).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ein Schnappschuss ohne Änderung prüft nicht neu', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountingView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Im August 2026 wurde keine Grenze überschritten.')).toBeInTheDocument();
    const vorher = grenzAbfragen;
    act(() => liveSenden!([...buchungen]));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(grenzAbfragen).toBe(vorher);
  });
});

/** Zeigt die Adresse, damit ein Test sieht, was in ihr steht (Lesezeichen, „Zurück“). */
function Adresse() {
  const ort = useLocation();
  return <p data-testid="adresse">{ort.search}</p>;
}

function zeichneSeite(start = '/accounting?tage=alle') {
  const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(
    <MemoryRouter initialEntries={[start]}>
      <ToastProvider>
        <AccountingView />
        <Adresse />
      </ToastProvider>
    </MemoryRouter>,
  );
  return nutzer;
}

/** Ein Feld des Streifens bzw. eine Zelle der Woche — beim `aria-label` gesucht (Person, Tag, Zustand). */
const tagKnopf = (muster: RegExp) => handlung({ name: muster });
/** Ein Feld des Schriftfelds im Plankopf, nach seiner Beschriftung. */
const schriftfeld = (name: string) =>
  [...document.querySelectorAll('.schriftfeld .lage-name')].find((n) => n.textContent === name)!.closest('.lage-punkt') as HTMLElement;

/*
  DIE ZEILE FÜHRT WEITER (D4-A11), die Angaben stehen in zwei Tinten (D4-P7),
  und über der Liste gibt es weiter jede Steuerung (D4-C10).
*/
describe('Mitarbeiterübersicht: Zeile und Steuerung (Paket 19)', () => {
  it('jede Personenzeile trägt den Pfeil, die Summe nicht — in Vergleich, Streifen und Woche', async () => {
    for (const adresse of ['/accounting', '/accounting?tage=alle', '/accounting?ansicht=woche']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[adresse]}><ToastProvider><AccountingView /></ToastProvider></MemoryRouter>,
      );
      const zeile = (await personKnopf('Neu Eingestellt')).closest('li, [role="row"], .ue-vergleich-zeile, .ue-zeile, .mw-zeile')!;
      expect(zeile.querySelectorAll('.zeile-pfeil'), adresse).toHaveLength(1);
      expect(document.querySelectorAll('.ue-summe .zeile-pfeil, .mw-summe .zeile-pfeil'), adresse).toHaveLength(0);
      unmount();
    }
  });

  it('bleibt gleich: Enter auf dem Namen öffnet die Person', async () => {
    const nutzer = zeichneSeite('/accounting');
    (await personKnopf('Neu Eingestellt')).focus();
    await nutzer.keyboard('{Enter}');
    expect(within(fenster()).getByText('Saldo im Monat')).toBeInTheDocument();
  });

  it('bleibt gleich: Monat, Darstellung, Suche, Schalter und Tagesvergleich sind alle da', async () => {
    zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    expect(handlung({ name: /August 2026/ })).toBeInTheDocument();
    expect(screen.getByText('Woche')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Person suchen' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Nur Tage ohne Buchung/ })).toBeInTheDocument();
    expect(handlung({ name: 'Alle Tage vergleichen' })).toBeInTheDocument();
  });

  it('der Stand steht einmal über der Liste (D4-T11)', async () => {
    zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    // Die Kennzahl „Monat“ (nur Schreibtisch) und der Umschalter am Handy — nie beide im selben Bild.
    const stand = screen.getAllByText(/^Stand Mo 31\.08\.$/);
    expect(stand.length).toBeLessThanOrEqual(2);
    expect(document.body.textContent).not.toContain('Dieser Monat · Stand');
  });
});

describe('Mitarbeiterübersicht: mobile Tage ohne Buchung', () => {
  it('beginnt eingeklappt und behält den offenen Zustand beim Rückweg aus der Zeiterfassung', async () => {
    buchungen = eintraege.filter((e) => e.date !== '2026-08-20');
    const nutzer = zeichneSeite('/accounting');
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    let schalter = handlung({ name: /1 Arbeitstag ohne Buchung/ }, fenster());
    expect(schalter).toHaveAttribute('aria-expanded', 'false');
    await nutzer.click(schalter);
    expect(schalter).toHaveAttribute('aria-expanded', 'true');
    await nutzer.click(handlung({ name: 'Zeit erfassen für Do 20.08.' }, fenster()));
    const formular = screen.getByRole('dialog', { name: 'Zeit erfassen' });
    expect(within(formular).getByText('Vorbelegt: u1 am 2026-08-20')).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Abbrechen' }, formular));
    schalter = handlung({ name: /1 Arbeitstag ohne Buchung/ }, fenster());
    expect(schalter).toHaveAttribute('aria-expanded', 'true');
    await nutzer.click(schalter);
    expect(schalter).toHaveAttribute('aria-expanded', 'false');
  });

  it('öffnet die fehlenden Tage bei gezielter Auswahl im Monatsstreifen', async () => {
    buchungen = eintraege.filter((e) => e.date !== '2026-08-20');
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    await nutzer.click(tagKnopf(/Do 20\.08\. · keine Buchung/));
    expect(handlung({ name: /1 Arbeitstag ohne Buchung/ }, fenster())).toHaveAttribute('aria-expanded', 'true');
    expect(fenster().querySelector('[data-markiert="ja"]')).toHaveTextContent('Do 20.08.');
  });
});

describe('Mitarbeiterübersicht: der Monat als Streifen (Runde 4, Auftrag 3.3)', () => {
  /*
    BIS RUNDE 4 STAND HIER DAS RASTER (Linie „Lot“, E9) mit Stunden in jeder
    Zelle und Bernstein-Rand am fehlenden Tag. Geschützt bleibt dasselbe:
    der fehlende Tag ist erkennbar, Ist und Soll stehen am Tag (jetzt im
    Tooltip und `aria-label`), Wochenende und die Zeit vor dem Eintritt sind
    frei, nicht fehlend. Die Stunden selbst stehen in der Woche (unten).
  */
  it('der fehlende Tag ist Bernstein, der gebuchte nennt Zeit, Stunden und Soll', async () => {
    // Am 20.08. fehlt die Buchung.
    buchungen = eintraege.filter((e) => e.date !== '2026-08-20');
    zeichneSeite();
    await personKnopf('Neu Eingestellt');
    expect(tagKnopf(/^Neu Eingestellt, Do 20\.08\. · keine Buchung · Soll 8:00$/)).toHaveClass('st-fehlt');
    expect(tagKnopf(/^Neu Eingestellt, Mi 19\.08\. · 07:00–15:30 · 8:00 Std · Soll 8:00$/)).toHaveClass('st-ok');
    // Vor dem Eintritt und am Wochenende: frei, kein Knopf — nichts zu tun.
    expect(screen.queryByRole('button', { name: /Mo 10\.08\./ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sa 22\.08\./ })).not.toBeInTheDocument();
    // Heute (31.08.) ist offen, nicht fehlend.
    expect(tagKnopf(/^Neu Eingestellt, Mo 31\.08\. · noch nichts gebucht$/)).toHaveClass('st-zukunft');
    // Die Zeile: Stand und die Summen daneben.
    expect(await personKnopf('Neu Eingestellt')).toHaveTextContent('1 Tag ohne Buchung');
  });

  it('Gegenprobe: alles gebucht — kein Feld in Bernstein, die Person „vollständig“', async () => {
    zeichneSeite();
    const knopf = await personKnopf('Neu Eingestellt');
    // Zwei Angaben, zwei Tinten (D4-P7): die Einstufung leise, der Zustand mit Zeichen und Wort — kein Punkt dazwischen.
    expect(knopf.querySelector('.ue-einstufung')).toHaveTextContent('Mitarbeiter');
    expect(knopf.querySelector('.stand-offen')).toHaveTextContent('Heute offen');
    expect(knopf).not.toHaveTextContent('·');
    expect(document.querySelector('.st-fehlt')).toBeNull();
  });

  it('die Gruppen: mit Tagen ohne Buchung zuerst, absteigend; dann vollständig', async () => {
    const zweite = { ...monteur, id: 'u2', uid: 'u2', name: 'Anna Zweite' } as AppUser;
    const dritte = { ...monteur, id: 'u3', uid: 'u3', name: 'Bert Dritter' } as AppUser;
    benutzer = [monteur, zweite, dritte];
    buchungen = [
      ...eintraege, // Neu Eingestellt: vollständig
      ...eintraege.filter((e) => e.date !== '2026-08-20').map((e) => ({ ...e, id: `${e.id}-2`, userId: 'u2' })), // 1 Tag
      ...eintraege.filter((e) => e.date < '2026-08-25').map((e) => ({ ...e, id: `${e.id}-3`, userId: 'u3' })), // 4 Tage
    ];
    zeichneSeite();
    await personKnopf('Neu Eingestellt');
    const gruppen = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    // Die Anzahl steht im Achskreis vor dem Titel (Planlinie B5).
    expect(gruppen).toEqual(['2 Mit Tagen ohne Buchung', '1 Vollständig']);
    const namen = Array.from(document.querySelectorAll('.ue-name')).map((n) => n.textContent);
    expect(namen).toEqual(['Bert Dritter', 'Anna Zweite', 'Neu Eingestellt']);
  });

  it('die Zeile öffnet das Seitenfenster, ein Feld öffnet es mit dem Tag markiert', async () => {
    buchungen = eintraege.filter((e) => e.date !== '2026-08-20');
    const nutzer = zeichneSeite();
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    expect(within(fenster()).getByText('Saldo im Monat')).toBeInTheDocument();
    expect(fenster().querySelector('[data-markiert="ja"]')).toBeNull();
    await nutzer.click(handlung({ name: 'Schließen' }, fenster()));

    await nutzer.click(tagKnopf(/Do 20\.08\. · keine Buchung/));
    const markiert = fenster().querySelector('[data-markiert="ja"]');
    expect(markiert).toHaveClass('pf-zeile-markiert');
    expect(markiert).toHaveTextContent('Do 20.08.');
    // Das Soll steht einmal im Kopf des Abschnitts (D4-T10), nicht an der Zeile.
    expect(document.querySelector('.pf-fehltage-soll')).toHaveTextContent(/^Soll 8:00$/);
    expect(markiert).not.toHaveTextContent('Soll');
  });

  /*
    ARBEITSTAGE OHNE BUCHUNG (Durchsicht 23.11.2026, D4-I6 und D4-T10): vorher
    fünfzehn Knöpfe „Zeit erfassen“ und fünfzehnmal „Soll 7:42“. Die Zeile
    selbst öffnet das Formular, mit einem Tipp wie bisher.
  */
  it('die ganze Zeile ist die Tastfläche; der Knopf darin ist weg, der Weg derselbe', async () => {
    buchungen = [];
    const nutzer = zeichneSeite();
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    const zeilen = [...document.querySelectorAll('.pf-fehltage-liste > li')];
    expect(zeilen).toHaveLength(10);
    for (const li of zeilen) {
      expect(li.querySelectorAll('button')).toHaveLength(1);
      expect(li.querySelector('button.pf-fehltag > .zeile-pfeil')).not.toBeNull();
      expect(li).not.toHaveTextContent('Zeit erfassen');
    }
    expect(document.querySelector('.pf-fehltage-soll')).toHaveTextContent(/^Soll je 8:00$/);
    expect(document.querySelector('.pf-fehltage-liste')).not.toHaveTextContent('Soll');
    await nutzer.click(screen.getByText('Mi 19.08.', { selector: '.pf-fehltage-liste *' }));
    expect(within(screen.getByRole('dialog', { name: 'Zeit erfassen' })).getByText('Vorbelegt: u1 am 2026-08-19')).toBeInTheDocument();
  });

  it('weicht das Soll eines Tages ab, nennt er es selbst (kurzer Freitag)', async () => {
    benutzer = [{ ...monteur, tagessoll: { '1': 8.5, '2': 8.5, '3': 8.5, '4': 8.5, '5': 6 } }];
    buchungen = [];
    const nutzer = zeichneSeite();
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    expect(document.querySelector('.pf-fehltage-soll')).toHaveTextContent(/^Soll je 8:30$/);
    const mitSoll = [...document.querySelectorAll('.pf-fehltage-liste > li')].filter((li) => li.textContent?.includes('Soll'));
    expect(mitSoll.map((li) => li.textContent)).toEqual(['Fr 21.08.Soll 6:00', 'Fr 28.08.Soll 6:00']);
  });

  it('bleibt gleich: an Tagen mit Buchung stehen Bearbeiten und Löschen, die Zeile selbst öffnet nichts', async () => {
    const nutzer = zeichneSeite();
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    const zeile = within(within(fenster()).getByRole('list', { name: /Tagesnachweis/ })).getByText('Mi 19.08.').closest('li')!;
    expect(within(zeile).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Mi 19.08. bearbeiten', 'Mi 19.08. löschen']);
  });

  it('die Unterzeile nennt Einstufung und Monat, ohne Punkt dazwischen (D4-P7)', async () => {
    const nutzer = zeichneSeite();
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    const ueber = document.querySelector('.pf-ueber')!;
    expect(ueber).toHaveTextContent(/^Mitarbeiter August 2026$/);
    expect(ueber.querySelector('.nummer')).toHaveTextContent('August 2026');
  });

  /*
    „ZEIT ERFASSEN“ AM TAG OHNE BUCHUNG (Entscheidung R4-0, Frage 3): das
    bisherige Formular, mit Person und Tag vorbelegt — im SELBEN Fenster;
    danach steht wieder die Person da.
  */
  it('„Zeit erfassen“ am fehlenden Tag öffnet das Formular vorbelegt und führt zur Person zurück', async () => {
    buchungen = eintraege.filter((e) => e.date !== '2026-08-20');
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    await nutzer.click(tagKnopf(/Do 20\.08\. · keine Buchung/));
    await nutzer.click(handlung({ name: 'Zeit erfassen für Do 20.08.' }, fenster()));
    const formular = screen.getByRole('dialog', { name: 'Zeit erfassen' });
    expect(within(formular).getByRole('heading', { name: 'Zeit für Neu Eingestellt erfassen' })).toBeInTheDocument();
    expect(within(formular).getByText('Vorbelegt: u1 am 2026-08-20')).toBeInTheDocument();
    // Dasselbe Fenster, kein zweites darüber.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await nutzer.click(handlung({ name: 'Abbrechen' }, formular));
    expect(within(fenster()).getByText('Saldo im Monat')).toBeInTheDocument();
  });

  it('Gegenprobe: die Hauptaktion der Seite erfasst ohne Vorbelegung', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    await nutzer.click(handlung({ name: 'Zeit erfassen' }));
    expect(screen.queryByText(/Vorbelegt:/)).not.toBeInTheDocument();
  });

  it('die Legende nennt die Zustände in Wörtern, ohne Kürzel', async () => {
    zeichneSeite();
    await personKnopf('Neu Eingestellt');
    // Eine Zeile mit kurzen Wörtern (Wunsch des Betriebs, 09.10.2026) — die Erklärung steht in der Seitenhilfe.
    const legende = screen.getByRole('list', { name: 'Legende' });
    // Runde 6, G13: der 31.08. (heute) kommt noch — dafür steht „kommt noch“ in der Legende.
    expect(within(legende).getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'gebucht', 'ohne Buchung', 'abwesend', 'frei', 'kommt noch', 'Grenze überschritten',
    ]);
    expect(within(legende).getByText('kommt noch').querySelector('.leg-zukunft')).not.toBeNull();
    expect(screen.queryByText(/Darüberfahren zeigt Stunden und Soll/)).not.toBeInTheDocument();
    expect(screen.queryByText(/K Krank|ZA Zeitausgleich/)).not.toBeInTheDocument();
  });

  it('Gegenprobe: ein vergangener Monat ohne kommende Tage nennt „kommt noch“ nicht', async () => {
    zeichneSeite('/accounting?tage=alle&monat=2026-07');
    await personKnopf('Neu Eingestellt');
    const legende = screen.getByRole('list', { name: 'Legende' });
    expect(within(legende).getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'gebucht', 'ohne Buchung', 'abwesend', 'frei', 'Grenze überschritten',
    ]);
  });

  it('erklärt die Felder in „Hilfe zu dieser Seite“', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    await nutzer.click(handlung({ name: 'Hilfe zu dieser Seite' }));
    expect(await screen.findByText(/„abwesend“ heißt Urlaub, Krankenstand, Berufsschule/)).toBeInTheDocument();
    expect(screen.getByText(/Darüberfahren zeigt\s+Stunden und Soll des Tages, ein Tipp öffnet ihn/)).toBeInTheDocument();
  });

  it('der Tooltip ist ein eigenes Element, kein `title`', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    const feld = tagKnopf(/Mi 19\.08\./);
    expect(feld).not.toHaveAttribute('title');
    await nutzer.hover(feld);
    // Sichtbar ohne Punktkette: Gemessenes in Mono mit Abstand (der Name des Feldes trägt weiter die Punkte, siehe oben).
    const tipp = document.querySelector('.tipp')!;
    expect(tipp).toHaveTextContent('Mi 19.08. 07:00–15:30 8:00 Std Soll 8:00');
    expect([...tipp.querySelectorAll('.nummer')].map((n) => n.textContent)).toEqual(['07:00–15:30', '8:00 Std']);
    await nutzer.unhover(feld);
    expect(document.querySelector('.tipp')).toBeNull();
  });
});

describe('Mitarbeiterübersicht: kompakter Prüfbereich', () => {
  const luecke = () => {
    const zweite = { ...monteur, id: 'u2', uid: 'u2', name: 'Anna Zweite' } as AppUser;
    benutzer = [monteur, zweite];
    buchungen = [
      ...eintraege,
      ...eintraege.filter((e) => e.date !== '2026-08-20' && e.date !== '2026-08-21').map((e) => ({ ...e, id: `${e.id}-2`, userId: 'u2' })),
    ];
  };

  it('„Tage ohne Buchung“ zählt und filtert mit einem Klick, ein zweiter hebt den Filter auf (?nur=offen)', async () => {
    luecke();
    const nutzer = zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    const kennzahl = screen.getByRole('switch', { name: /Nur Tage ohne Buchung/ });
    // Die Zahl steht im Schriftfeld des Kopfs (Planlinie B1), nicht mehr als Satz über der Liste.
    const feld = schriftfeld('Tage ohne Buchung');
    expect(feld.querySelector('.lage-wert')).toHaveTextContent(/^2$/);
    expect(feld).toHaveTextContent('bei 1 von 2 Personen');
    expect(screen.queryByText(/Tage ohne Buchung bei/)).toBeNull();
    expect(kennzahl).not.toBeChecked();

    await nutzer.click(kennzahl);
    expect(kennzahl).toBeChecked();
    expect(screen.getByTestId('adresse')).toHaveTextContent('?nur=offen');
    expect(document.querySelectorAll('.ue-name')).toHaveLength(1);

    await nutzer.click(kennzahl);
    expect(screen.getByTestId('adresse')).toHaveTextContent(/^$/);
    expect(document.querySelectorAll('.ue-name')).toHaveLength(2);
  });

  it('die Startseite filtert weiter über ?filter=luecken&monat=JJJJ-MM', async () => {
    luecke();
    zeichneSeite('/accounting?filter=luecken&monat=2026-08');
    await personKnopf('Anna Zweite');
    expect(screen.getByRole('switch', { name: /Nur Tage ohne Buchung/ })).toBeChecked();
    expect(Array.from(document.querySelectorAll('.ue-name')).map((n) => n.textContent)).toEqual(['Anna Zweite']);
    expect(handlung({ name: /August 2026/ })).toBeInTheDocument();
  });

  it('„Gebucht“ ist die Summe der Zeilen — im Schriftfeld und in der Summenzeile', async () => {
    luecke();
    zeichneSeite();
    await personKnopf('Neu Eingestellt');
    // 80:00 + 64:00 gebucht; Soll je 80:00.
    const feld = schriftfeld('Gebucht');
    expect(feld.querySelector('.lage-wert')).toHaveTextContent('144:00');
    expect(feld).toHaveTextContent('von 160:00 Soll');
    const summe = screen.getByRole('region', { name: 'Gesamt aller Personen' });
    expect(summe).toHaveTextContent('Alle Personen');
    expect(summe).toHaveTextContent('144:00');
    expect(summe).toHaveTextContent('160:00');
  });

  it('die ruhige Gesamtsumme steht hinter der Liste und bleibt beim Filtern unverändert', async () => {
    luecke();
    const nutzer = zeichneSeite('/accounting');
    const person = await personKnopf('Neu Eingestellt');
    const summe = screen.getByRole('region', { name: 'Gesamt aller Personen' });
    expect(person.compareDocumentPosition(summe) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(summe).toHaveTextContent('144:00');
    await nutzer.click(screen.getByRole('switch', { name: /Nur Tage ohne Buchung/ }));
    expect(document.querySelectorAll('.ue-name')).toHaveLength(1);
    expect(summe).toHaveTextContent('144:00');
    expect(summe).toHaveTextContent('160:00');
    // Die Summenzeile steht unter den Zeilen, gebucht und Soll über der Doppellinie (Stückliste).
    expect(summe).toHaveClass('ue-summe');
    expect(summe.querySelectorAll('.ue-zahl')).toHaveLength(2);
  });

  it('der Fall steht in der Karte und als Tag im Streifen — mit EINER Prüfung, ohne eigene Kennzahl', async () => {
    buchungen = [...eintraege.filter((e) => e.date !== '2026-08-25'), { ...eintrag('2026-08-25'), startTime: '05:00', endTime: '18:30' }];
    zeichneSeite();
    expect(await screen.findByText(/13:00 Std\. am 25\.08\. — höchstens 12 Std\./)).toBeInTheDocument();
    // Die Liste steht erst mit ihrer ganzen Grundlage (seit 18.10. auch den Urlaubstagen) — auf sie warten, nicht nur auf die Karte.
    await personKnopf('Neu Eingestellt');
    // Die Kennzahl „Arbeitszeitgrenzen“ ist weg (Wunsch des Betriebs, 09.10.2026); Karte und Streifen bleiben.
    expect(screen.queryByRole('button', { name: /^Arbeitszeitgrenzen/ })).toBeNull();
    expect(tagKnopf(/Di 25\.08\. · 05:00–18:30 · 13:00 Std .*höchstens 12 Std\./)).toHaveClass('st-grenze');
    // Karte und Streifen lesen dieselbe Prüfung: eine Abfrage, nicht zwei.
    expect(grenzAbfragen).toBe(1);
  });

  it('Gegenprobe: ohne Fall ist der Tag nur gebucht', async () => {
    zeichneSeite();
    expect(await screen.findByText('Im August 2026 wurde keine Grenze überschritten.')).toBeInTheDocument();
    await personKnopf('Neu Eingestellt');
    expect(tagKnopf(/Di 25\.08\./)).toHaveClass('st-ok');
  });
});

describe('Mitarbeiterübersicht: Monat und Jahr (Runde 4, Auftrag 3.2)', () => {
  it('ein Klick auf den Titel öffnet die bisherige Auswahl — auch 2022', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    const titel = handlung({ name: /August 2026/ });
    expect(titel).toHaveTextContent('Stand Mo 31.08.');
    // „Dieser Monat“ sagte dasselbe wie der Name des Monats darüber (D4-T11).
    expect(titel).not.toHaveTextContent('Dieser Monat');
    expect(titel).toHaveAttribute('title', 'Monat und Jahr wählen');
    expect(screen.queryByLabelText('Jahr')).not.toBeInTheDocument();
    await nutzer.click(titel);
    const jahr = screen.getByLabelText('Jahr');
    expect(Array.from((jahr as HTMLSelectElement).options).map((o) => o.value)).toEqual(['2026', '2025', '2024', '2023', '2022']);
    expect(Array.from((screen.getByLabelText('Monat') as HTMLSelectElement).options).map((o) => o.textContent)).toEqual([
      'Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
    ]);
    await nutzer.selectOptions(jahr, '2022');
    await nutzer.selectOptions(screen.getByLabelText('Monat'), '2');
    expect(handlung({ name: /März 2022/ })).toBeInTheDocument();
  });

  it('‹ › blättern monatsweise über den Jahreswechsel und laden das neue Jahr', async () => {
    const nutzer = zeichneSeite('/accounting?monat=2026-01');
    await personKnopf('Neu Eingestellt');
    const abo = vi.mocked((await import('@/lib/db/timeEntries')).subscribeEntriesInRange);
    abo.mockClear();
    await nutzer.click(handlung({ name: 'Voriger Monat' }));
    expect(handlung({ name: /Dezember 2025/ })).toHaveTextContent('Dezember 2025');
    // Der Dezember mit einer Woche davor und danach — nicht mehr das ganze Jahr.
    expect(abo).toHaveBeenCalledWith('perl', '2025-11-24', '2026-01-07', expect.any(Function), expect.any(Function));
    await nutzer.click(handlung({ name: 'Nächster Monat' }));
    expect(handlung({ name: /Jänner 2026/ })).toBeInTheDocument();
  });

  it('Gegenprobe: nicht über die Auswahl hinaus — Jänner 2022 hat kein ‹, Dezember des laufenden Jahres kein ›', async () => {
    zeichneSeite('/accounting?monat=2022-01');
    await waitFor(() => handlung({ name: /Jänner 2022/ }));
    expect(handlung({ name: 'Voriger Monat' })).toBeDisabled();
    cleanup();
    zeichneSeite('/accounting?monat=2026-12');
    await waitFor(() => handlung({ name: /Dezember 2026/ }));
    expect(handlung({ name: 'Nächster Monat' })).toBeDisabled();
    expect(handlung({ name: 'Voriger Monat' })).toBeEnabled();
  });
});

describe('Mitarbeiterübersicht: die Woche (Runde 4, Auftrag 3.4)', () => {
  it('summiert im Fuß die gewählte Woche statt weiterhin den ganzen Monat', async () => {
    buchungen = eintraege.filter((e) => e.date !== '2026-08-26');
    const nutzer = zeichneSeite('/accounting?ansicht=woche');
    await personKnopf('Neu Eingestellt');
    await nutzer.click(handlung({ name: 'Vorige Woche' }));
    const summe = screen.getByRole('region', { name: 'Gesamt aller Personen' });
    expect(summe).toHaveTextContent('Alle Personen');
    expect(summe).toHaveTextContent('32:00');
    expect(summe).toHaveTextContent('40:00');
  });

  it('?ansicht=woche zeigt die laufende Woche mit Stunden, Von–Bis und „fehlt“, darunter die Summen', async () => {
    // Heute ist Mo 31.08.; die Woche davor (24.–30.08.) über ‹.
    buchungen = eintraege.filter((e) => e.date !== '2026-08-26');
    const nutzer = zeichneSeite('/accounting?ansicht=woche');
    await personKnopf('Neu Eingestellt');
    expect(handlung({ name: /Diese Woche/ })).toHaveTextContent('KW 36');
    await nutzer.click(handlung({ name: 'Vorige Woche' }));
    expect(handlung({ name: /Letzte Woche/ })).toBeInTheDocument();
    const gebucht = tagKnopf(/^Neu Eingestellt, Di 25\.08\./);
    expect(gebucht).toHaveClass('mw-zelle');
    expect(gebucht).toHaveTextContent('8:00');
    expect(gebucht).toHaveTextContent('07:00–15:30');
    expect(tagKnopf(/^Neu Eingestellt, Mi 26\.08\. · keine Buchung/)).toHaveTextContent('fehlt');
    // Gruppe und Stand der Woche, Summen der Woche: 4 × 8 gebucht, 5 × 8 Soll.
    expect(screen.getByRole('heading', { name: '1 Mit Tagen ohne Buchung in dieser Woche' })).toBeInTheDocument();
    const zeile = (await personKnopf('Neu Eingestellt')).parentElement!;
    expect(zeile).toHaveTextContent('1 Tag fehlt');
    expect(zeile).toHaveTextContent('32:00');
    expect(zeile).toHaveTextContent('40:00');
    expect(zeile).toHaveTextContent('-08:00');
  });

  it('die Abwesenheit steht als Wort; der Umschalter setzt ?ansicht=woche und zurück', async () => {
    buchungen = [...eintraege.filter((e) => e.date !== '2026-08-27'), { ...eintrag('2026-08-27'), status: 'Zeitausgleich', startTime: undefined, endTime: undefined }];
    const nutzer = zeichneSeite('/accounting?monat=2026-08');
    await personKnopf('Neu Eingestellt');
    await nutzer.click(handlung({ name: 'Woche' }));
    expect(screen.getByTestId('adresse')).toHaveTextContent('ansicht=woche');
    await nutzer.click(handlung({ name: 'Vorige Woche' }));
    expect(tagKnopf(/^Neu Eingestellt, Do 27\.08\./)).toHaveTextContent('Zeitausgleich');
    expect(tagKnopf(/^Neu Eingestellt, Do 27\.08\./)).toHaveClass('mw-zelle-weg');
    await nutzer.click(handlung({ name: 'Monat' }));
    expect(screen.getByTestId('adresse')).not.toHaveTextContent('ansicht');
    expect(document.querySelector('.streifen')).toBeNull();
    await nutzer.click(handlung({ name: 'Alle Tage vergleichen' }));
    expect(document.querySelector('.streifen')).not.toBeNull();
  });
});

/*
  EIN TABULATORSCHRITT JE REIHE (Auftrag 8): die Reihe merkt sich den Tag,
  auf dem man zuletzt stand. Nach ‹ › steht dieser Tag nicht mehr in der
  Reihe — dann muss sie wieder auf heute bzw. den ersten Tag zeigen, sonst
  ist sie mit der Tastatur nicht mehr zu erreichen (Prüfung Runde 4).
*/
describe('Mitarbeiterübersicht: Tastatur nach dem Blättern', () => {
  const tabStopps = (reihe: string) =>
    within(screen.getByRole('group', { name: reihe }))
      .getAllByRole('button')
      .filter((b) => b.tabIndex === 0);

  it('der Streifen bleibt nach ‹ › mit Tab erreichbar', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    tagKnopf(/^Neu Eingestellt, Mi 19\.08\./).focus();
    await nutzer.keyboard('{ArrowRight}');
    expect(tabStopps('Neu Eingestellt, Tage des Monats').map((b) => b.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/Do 20\.08\./),
    ]);
    await nutzer.click(handlung({ name: 'Nächster Monat' }));
    expect(tabStopps('Neu Eingestellt, Tage des Monats')).toHaveLength(1);
  });

  it('die Woche bleibt nach ‹ › mit Tab erreichbar', async () => {
    const nutzer = zeichneSeite('/accounting?ansicht=woche');
    await personKnopf('Neu Eingestellt');
    tagKnopf(/^Neu Eingestellt, Mo 31\.08\./).focus();
    await nutzer.keyboard('{ArrowRight}');
    await nutzer.click(handlung({ name: 'Vorige Woche' }));
    expect(tabStopps('Neu Eingestellt, Tage der Woche')).toHaveLength(1);
  });

  it('Gegenprobe: ohne Blättern bleibt der zuletzt fokussierte Tag der Tabulatorschritt', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    tagKnopf(/^Neu Eingestellt, Mi 19\.08\./).focus();
    await nutzer.keyboard('{ArrowLeft}');
    expect(tabStopps('Neu Eingestellt, Tage des Monats').map((b) => b.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/Di 18\.08\./),
    ]);
  });
});

describe('Mitarbeiterübersicht in der Linie „Lot“ (E9)', () => {
  it('im Supportzugang gibt es keinen Streifen — ohne Buchungen stünde jeder Tag als fehlend da', async () => {
    buchungen = [];
    (authWert as { einblick?: unknown }).einblick = { company_id: 'perl', stufe: 'ansehen' };
    try {
      zeichneSeite();
      await personKnopf('Neu Eingestellt');
      expect(document.querySelector('.streifen')).toBeNull();
      // Und die Monats-CSV auch nicht im ⋯ der Seite: es gibt das ⋯ gar nicht.
      expect(screen.queryByRole('button', { name: /Weitere Aktionen für Mitarbeiterübersicht/ })).not.toBeInTheDocument();
    } finally {
      delete (authWert as { einblick?: unknown }).einblick;
    }
  });

  it('Gegenprobe: ausserhalb des Supportzugangs gibt es den Streifen', async () => {
    zeichneSeite();
    await personKnopf('Neu Eingestellt');
    expect(document.querySelector('.streifen')).not.toBeNull();
  });

  it('die Monats-CSV steht im ⋯ der Seite', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    await nutzer.click(handlung({ name: /Weitere Aktionen für Mitarbeiterübersicht/ }));
    expect(screen.getByRole('menuitem', { name: 'Monats-CSV' })).toBeInTheDocument();
  });

  it('„Zeit erfassen“ öffnet das Seitenfenster, die Liste bleibt stehen', async () => {
    const nutzer = zeichneSeite();
    await personKnopf('Neu Eingestellt');
    await nutzer.click(handlung({ name: 'Zeit erfassen' }));
    const formular = screen.getByRole('dialog', { name: 'Zeit erfassen' });
    expect(within(formular).getByRole('heading', { name: 'Zeit für einen Mitarbeiter erfassen' })).toBeInTheDocument();
    expect(within(formular).getByText('Formular für neu')).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Abbrechen' }, formular));
    expect(screen.queryByRole('dialog', { name: 'Zeit erfassen' })).not.toBeInTheDocument();
  });

  /*
    BEARBEITEN IM SELBEN FENSTER (Auftrag 3.5): vorher öffnete „Bearbeiten“
    das Seitenfenster neben der aufgeklappten Zeile; jetzt steht das
    Formular im Fenster der Person, danach wieder die Person.
  */
  it('„Bearbeiten“ im Tagesnachweis öffnet den Eintrag im selben Fenster, danach wieder die Person', async () => {
    await oeffneMitarbeiter();
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await nutzer.click(within(tagesnachweis()).getAllByRole('button', { name: / bearbeiten$/ })[0]);
    const formular = screen.getByRole('dialog', { name: 'Eintrag korrigieren' });
    expect(within(formular).getByRole('heading', { name: 'Eintrag von Neu Eingestellt korrigieren' })).toBeInTheDocument();
    expect(within(formular).getByText(/Formular für e-2026-08-/)).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await nutzer.click(handlung({ name: 'Abbrechen' }, formular));
    expect(within(fenster()).getByText('Saldo im Monat')).toBeInTheDocument();
  });

  it('„Löschen“ fragt nach wie bisher', async () => {
    await oeffneMitarbeiter();
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await nutzer.click(within(tagesnachweis()).getAllByRole('button', { name: / löschen$/ })[0]);
    expect(screen.getByText('Eintrag löschen?')).toBeInTheDocument();
    expect(screen.getByText('Der Eintrag von Neu Eingestellt vom 17.08.2026 wird endgültig entfernt.')).toBeInTheDocument();
  });

  it('Fussleiste: „Monat als CSV“, „Bericht für Zeitraum“ und „Zeit erfassen“ für die Person', async () => {
    await oeffneMitarbeiter();
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    expect(handlung({ name: 'Monat als CSV' }, fenster())).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Bericht für Zeitraum' }, fenster()));
    expect(screen.getByRole('dialog', { name: 'Bericht exportieren' })).toBeInTheDocument();
  });
});

/*
  ERST MIT DER GANZEN GRUNDLAGE (11.10.2026). Die Seite galt als fertig,
  sobald die Buchungen da waren. Beim ersten Besuch kamen Belegschaft und
  Baustellen zufällig früher; beim zweiten kamen die Buchungen aus dem
  Zwischenspeicher sofort — gemessen: „Noch keine Benutzer angelegt.“,
  „Keine Projektstunden …“ und 25 Baustellennummern, die Sekunden später zu
  Kundennamen wurden. Die Attrappe der Buchungen antwortet hier sofort, wie
  der Zwischenspeicher. Gegenprobe: gegen den Stand davor rot.
*/
describe('Mitarbeiterübersicht — erst mit der ganzen Grundlage', () => {
  const baustelle = {
    id: 'p2', companyId: 'perl', projectNumber: 'B-2026-0002', customerName: 'Familie Huber', estimatedHours: 40,
  } as unknown as Project & { id: string };
  const aufBaustelle = (id: string, nummer: string): TimeEntry & { id: string } => ({
    ...eintrag('2026-08-17'), id, startTime: '16:00', endTime: '18:00', breakDuration: 0, projectNumber: nummer,
  });
  const echteStunden = vi.mocked(stundenDerBaustellen).getMockImplementation()!;
  const nie = () => new Promise<never>(() => undefined);

  beforeEach(() => {
    buchungen = [...eintraege, aufBaustelle('e-b2', 'B-2026-0002')];
    vi.mocked(listProjectsByNumbers).mockImplementation(async () => [baustelle]);
    zwischenspeicherFuer('chefin', 'perl');
  });
  afterEach(() => {
    vi.mocked(listUsers).mockImplementation(async () => benutzer);
    vi.mocked(listProjectsByNumbers).mockImplementation(async () => []);
    vi.mocked(stundenDerBaustellen).mockImplementation(echteStunden);
  });

  const zeige = () => render(
    <MemoryRouter>
      <ToastProvider>
        <AccountingView />
      </ToastProvider>
    </MemoryRouter>,
  );

  it('kommt die Belegschaft nach den Buchungen, steht nie „Noch keine Benutzer angelegt.“', async () => {
    let freigeben: () => void = () => undefined;
    vi.mocked(listUsers).mockImplementation(() => new Promise((fertig) => { freigeben = () => fertig(benutzer); }));
    zeige();
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(screen.queryByText('Noch keine Benutzer angelegt.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Keine Projektstunden/)).not.toBeInTheDocument();
    await act(async () => { freigeben(); });
    expect(await personKnopf('Neu Eingestellt')).toBeInTheDocument();
  });

  it('kommen die Baustellen nach den Buchungen, steht nie die Nummer statt des Kunden', async () => {
    let freigeben: () => void = () => undefined;
    vi.mocked(listProjectsByNumbers).mockImplementation(() => new Promise((fertig) => { freigeben = () => fertig([baustelle]); }));
    zeige();
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(screen.queryByText('B-2026-0002')).not.toBeInTheDocument();
    await act(async () => { freigeben(); });
    expect((await screen.findAllByText('Familie Huber')).length).toBeGreaterThan(0);
  });

  it('beim zweiten Besuch stehen Belegschaft und Kunde sofort da', async () => {
    zeige();
    await screen.findAllByText('Familie Huber');
    await personKnopf('Neu Eingestellt');
    cleanup();

    // Jetzt antwortet keine der Abfragen mehr: was dasteht, kommt aus dem gemerkten Stand.
    vi.mocked(listUsers).mockImplementation(nie);
    vi.mocked(listProjectsByNumbers).mockImplementation(nie);
    vi.mocked(stundenDerBaustellen).mockImplementation(nie);
    zeige();
    expect(await personKnopf('Neu Eingestellt')).toBeInTheDocument();
    expect(screen.getAllByText('Familie Huber').length).toBeGreaterThan(0);
  });

  it('Gleichbleiben: eine neue Buchung auf einer neuen Baustelle macht die Liste nicht wieder zum Platzhalter', async () => {
    zeige();
    await screen.findAllByText('Familie Huber');
    vi.mocked(listProjectsByNumbers).mockImplementation(nie);
    await act(async () => {
      liveSenden?.([...buchungen, aufBaustelle('e-b3', 'B-2026-0003')]);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(await personKnopf('Neu Eingestellt')).toBeInTheDocument();
    expect(screen.getAllByText('Familie Huber').length).toBeGreaterThan(0);
  });
});

/** Der Personenvergleich darf den Tagesvergleich nicht mehr erzwingen. */
describe('Lot v2: Vergleich zuerst, Tagesraster auf Wunsch', () => {
  it('zeigt ohne Tagesraster alle Personenwerte und öffnet direkt den Tagesnachweis', async () => {
    const nutzer = zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    expect(screen.queryByRole('group', { name: 'Neu Eingestellt, Tage des Monats' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Neu Eingestellt, Mo 17\.08\./ })).not.toBeInTheDocument();
    expect(handlung({ name: 'Alle Tage vergleichen' })).toHaveAttribute('aria-pressed', 'false');
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    expect(tagesnachweis()).toBeInTheDocument();
    expect(within(tagesnachweis()).getAllByRole('listitem')).toHaveLength(11);
    expect(handlung({ name: 'Monat als CSV' }, fenster())).toBeInTheDocument();
  });

  it('behält den Tagesvergleich samt Fremderfassung, Datum und Rückweg', async () => {
    buchungen = eintraege.filter((e) => e.date !== '2026-08-20');
    const nutzer = zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    await nutzer.click(handlung({ name: 'Alle Tage vergleichen' }));
    expect(screen.getByTestId('adresse')).toHaveTextContent('tage=alle');
    await nutzer.click(tagKnopf(/Do 20\.08\. · keine Buchung/));
    await nutzer.click(handlung({ name: 'Zeit erfassen für Do 20.08.' }, fenster()));
    const formular = screen.getByRole('dialog', { name: 'Zeit erfassen' });
    expect(within(formular).getByText('Vorbelegt: u1 am 2026-08-20')).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Abbrechen' }, formular));
    await nutzer.click(handlung({ name: 'Schließen' }, fenster()));
    await nutzer.click(handlung({ name: 'Personen vergleichen' }));
    expect(screen.getByTestId('adresse')).not.toHaveTextContent('tage=alle');
    expect(screen.queryByRole('button', { name: /Neu Eingestellt, Do 20\.08\./ })).not.toBeInTheDocument();
  });
});

describe('Lot v2: optionaler Kalender im Tagesnachweis', () => {
  it('öffnet den Kalender zusätzlich zur vollständigen Tagesliste und markiert den gewählten Tag', async () => {
    const nutzer = zeichneSeite('/accounting');
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    expect(within(fenster()).queryByRole('group', { name: /Monatskalender/ })).not.toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Kalender anzeigen' }, fenster()));
    const kalender = within(fenster()).getByRole('group', { name: 'Neu Eingestellt, Monatskalender' });
    expect(within(kalender).getAllByRole('button')).toHaveLength(31);
    await nutzer.click(handlung({ name: /Do 20\.08\./ }, kalender));
    await nutzer.keyboard('{ArrowRight}');
    expect(handlung({ name: /Fr 21\.08\./ }, kalender)).toHaveFocus();
    expect(within(tagesnachweis()).getByText('Do 20.08.').closest('li')).toHaveAttribute('data-markiert', 'ja');
    expect(within(tagesnachweis()).getAllByRole('listitem')).toHaveLength(11);
    await nutzer.click(handlung({ name: 'Kalender ausblenden' }, fenster()));
    expect(within(fenster()).queryByRole('group', { name: /Monatskalender/ })).not.toBeInTheDocument();
    expect(tagesnachweis()).toBeInTheDocument();
  });
});

it('zeigt im Personenvergleich auch bei vollständigen Buchungen den vorhandenen Arbeitszeit-Grenzfall', async () => {
  buchungen = [...eintraege.filter((e) => e.date !== '2026-08-25'), { ...eintrag('2026-08-25'), startTime: '05:00', endTime: '18:30' }];
  zeichneSeite('/accounting');
  expect(await screen.findByText(/13:00 Std\. am 25\.08\. — höchstens 12 Std\./)).toBeInTheDocument();
  // Der Hinweis steht in der Liste, und die kommt mit ihrer ganzen Grundlage (auch den
  // Urlaubstagen) — darauf warten, nicht nur auf die Karte. Unter Last kam er in der CI
  // einen Takt nach der Karte (24.10.2026).
  expect(await screen.findByText('Arbeitszeitgrenze prüfen')).toBeInTheDocument();
  expect(grenzAbfragen).toBe(1);
});

describe('Überstunden nach dem KV: die Woche vor dem Monatsersten zählt mit (18.10.2026)', () => {
  it('der Samstag 01.08. liegt nach 60 Std. in der Vorwoche: seine vier Überstunden tragen 100 %', async () => {
    const vorher = authWert.company;
    authWert.company = { ...vorher, ueberstundenModell: 'tagesgrenze' } as typeof vorher;
    try {
      benutzer = [{ ...monteur, einstufung: 'facharbeiter' }];
      const lang = (date: string) => ({ ...eintrag(date), id: `l-${date}`, startTime: '06:00', endTime: '18:30' });
      buchungen = [
        ...['2026-07-27', '2026-07-28', '2026-07-29', '2026-07-30', '2026-07-31'].map(lang),
        { ...eintrag('2026-08-01'), id: 'sa', startTime: '08:00', endTime: '12:00', breakDuration: 0 },
        ...eintraege,
      ];
      await oeffneMitarbeiter();
      const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      csvGeladen.mockClear();
      await nutzer.click(handlung({ name: 'Monat als CSV' }, fenster()));
      expect(csvGeladen).toHaveBeenCalledTimes(1);
      expect(csvGeladen.mock.calls[0][0]).toMatch(/Überstunden 50 %;0,00 h/);
      expect(csvGeladen.mock.calls[0][0]).toMatch(/Überstunden 100 %;4,00 h/);
    } finally {
      authWert.company = vorher;
    }
  });
});

/*
  DIE PLANLINIE IN DER MITARBEITERÜBERSICHT (Auftrag 30.10.2026, E30):
  Saldolinie mit genanntem Maßstab, Statuszeichen „Achtung“ bei Tagen ohne
  Buchung, die Zeichnung `fertig` nur beim echten „alles gebucht“.
*/
describe('Mitarbeiterübersicht: Planlinie', () => {
  it('zeichnet den Gesamtsaldo als Saldolinie und nennt den Maßstab unter der Liste', async () => {
    zeichneSeite('/accounting');
    const zeile = (await personKnopf('Neu Eingestellt')).parentElement!;
    const linie = await within(zeile).findByRole('img', { name: /^Gesamtsaldo -03:15 Stunden, Maßstab halbe Breite 8 Stunden$/ });
    expect(linie).toHaveClass('saldolinie');
    // −3:15 Std. wächst nach links (Minus), nicht nach rechts.
    expect(linie.querySelector('.saldolinie-minus')).not.toBeNull();
    expect(linie.querySelector('.saldolinie-plus')).toBeNull();
    expect(zeile.querySelector('.ue-gesamtsaldo-zahl')).toHaveTextContent('-03:15');
    expect(screen.getByText(/Maßstab: halbe Breite = 8 Std\./)).toBeInTheDocument();
  });

  it('Gegenprobe: ohne Gesamtsaldo keine Linie und kein Maßstab — die Zahl bleibt „—“', async () => {
    gesamtsaldenLaden.mockRejectedValue(new Error('weg'));
    try {
      zeichneSeite('/accounting');
      const zeile = (await personKnopf('Neu Eingestellt')).parentElement!;
      await waitFor(() => expect(zeile.querySelector('.ue-gesamtsaldo-zahl')).toHaveTextContent('—'));
      expect(zeile.querySelector('.saldolinie')).toBeNull();
      expect(screen.queryByText(/Maßstab: halbe Breite/)).toBeNull();
    } finally {
      gesamtsaldenLaden.mockReset();
      gesamtsaldenLaden.mockImplementation(async (_betrieb: string, personen: AppUser[]) =>
        new Map(personen.filter((p) => p.appStartDate).map((p) => [p.uid, -3.25])));
    }
  });

  it('der Maßstab ist die kleinste runde Stufe, in die der größte Saldo passt', () => {
    expect(saldoMassstab([-195, 60])).toBe(8);
    expect(saldoMassstab([8 * 60])).toBe(8);
    expect(saldoMassstab([8 * 60 + 1])).toBe(16);
    expect(saldoMassstab([-239 * 60, null])).toBe(240);
    expect(saldoMassstab([5000 * 60])).toBe(800);
    expect(saldoMassstab([])).toBe(8);
  });

  it('Tage ohne Buchung tragen das Zeichen „Achtung“, eine vollständige Person keines', async () => {
    const zweite = { ...monteur, id: 'u2', uid: 'u2', name: 'Anna Zweite' } as AppUser;
    benutzer = [monteur, zweite];
    buchungen = [...eintraege, ...eintraege.filter((e) => e.date !== '2026-08-20').map((e) => ({ ...e, id: `${e.id}-2`, userId: 'u2' }))];
    zeichneSeite('/accounting');
    const anna = (await personKnopf('Anna Zweite')).parentElement!;
    expect(within(anna).getByText('1 Tag ohne Buchung')).toHaveClass('stand', 'stand-warn');
    const neu = (await personKnopf('Neu Eingestellt')).parentElement!;
    expect(neu.querySelector('.stand-warn')).toBeNull();
  });

  it('„alle gebucht“ unter dem Filter zeigt die Zeichnung `fertig`', async () => {
    zeichneSeite('/accounting?nur=offen');
    expect(await screen.findByText('Alle Zeitkonten sind vollständig.')).toBeInTheDocument();
    expect(document.querySelector('svg[data-motiv="fertig"]')).not.toBeNull();
  });

  it('Gegenprobe: keine Treffer der Suche bleiben Text ohne Zeichnung', async () => {
    const nutzer = zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    await nutzer.type(screen.getByRole('searchbox', { name: 'Person suchen' }), 'Niemand');
    expect(await screen.findByText('Kein Mitarbeiter passt zu „Niemand“.')).toBeInTheDocument();
    expect(document.querySelector('svg[data-motiv]')).toBeNull();
  });
});

/*
  TESTBERICHT RUNDE 7, R7-G3: im Seitenfenster der Person stand der Schultag
  als „Berufsschule — · —“. Die Zeiterfassung des Lehrlings zeigte richtig
  „Unterricht 06:00 Std · Weg 01:00 Std“.
*/
describe('Mitarbeiterübersicht — der Schultag im Tagesnachweis (R7-G3)', () => {
  const schultag: TimeEntry & { id: string } = {
    id: 'e-schule', companyId: 'perl', date: '2026-08-18', status: 'Berufsschule', breakDuration: 0,
    userId: 'u1', userName: monteur.name, unterrichtMin: 360, wegzeitMin: 60, comment: 'Berufsschule',
  };

  beforeEach(() => {
    buchungen = [...eintraege, schultag];
  });

  it('nennt Unterricht und Weg statt zweier Striche', async () => {
    await oeffneMitarbeiter();
    const zeile = within(tagesnachweis()).getAllByText('Di 18.08.').map((t) => t.closest('li')!)
      .find((li) => li.textContent?.includes('Berufsschule'))!;
    expect(zeile.querySelector('.pf-zeile-info')).toHaveTextContent('Unterricht 06:00 Std · Weg 01:00 Std');
    expect(zeile.querySelector('.pf-zeile-info')?.textContent).not.toContain('—');
  });

  it('Gegenprobe: eine Arbeitszeit behält Zeit und Kunde', async () => {
    await oeffneMitarbeiter();
    const zeile = within(tagesnachweis()).getAllByText('Mo 17.08.')[0].closest('li')!;
    // Die Zeit ist Gemessenes: Mono und Abstand statt des Punkts; ohne Kunde bleibt der Strich.
    expect(zeile.querySelector('.pf-zeile-info .nummer')?.textContent).toMatch(/^\d\d:\d\d–\d\d:\d\d$/);
    expect(zeile.querySelector('.pf-zeile-info')?.textContent).toMatch(/ —$/);
  });
});

/*
  DIE FREIEN ZEITFELDER IN DER MONATSAUSWERTUNG (M06b, N01): die Zahl der
  offenen Angaben über der Liste und im Fenster der Person, an der Buchung
  der Wert als Text und „fehlt“, in der CSV eine Spalte je Feld.
  Gegenprobe: ohne die Verdrahtung in `AccountingView`/`PersonFenster` ist
  jeder Fall hier rot.
*/
describe('Mitarbeiteruebersicht — freie Zeitfelder (M06b)', () => {
  const HV = '00000000-0000-4000-8000-0000000000c1';
  beforeEach(() => {
    zeitfelder.definitionen = [{
      id: HV, companyId: 'perl', name: 'Auftragsnummer HV', typ: 'text', regeln: {}, giltStaende: ['Anwesend'],
      giltRollen: ['Mitarbeiter'], pflicht: 'nur_buero', reihenfolge: 1, aktiv: true,
    }];
    zeitfelder.fassung = { id: 'f2', companyId: 'perl', nummer: 2, felder: {
      [HV]: { typ: 'text', regeln: {}, staende: ['Anwesend'], rollen: ['Mitarbeiter'], pflicht: 'nur_buero' },
    } };
    // Zwei Buchungen unter Fassung 2: eine mit Angabe, eine ohne (fehlt); die übrigen stammen von vor den Feldern.
    buchungen = eintraege.map((e) => (e.date === '2026-08-17' || e.date === '2026-08-18' ? { ...e, zeitfeldFassung: 2 } : e));
    zeitfelder.werte = [{ id: 'w1', eintragId: 'e-2026-08-17', feldId: HV, wert: 'HV-4711', datum: '2026-08-17' }];
  });

  it('nennt die offenen Angaben des Monats, im Fenster je Buchung, und exportiert die Spalte', async () => {
    await oeffneMitarbeiter();
    expect(await screen.findByText(/Freie Angaben im August 2026: 1 fehlt/)).toBeInTheDocument();
    const f = fenster();
    expect(within(f).getByTestId('zeitfelder-offen')).toHaveTextContent('Freie Angaben: 1 fehlt');
    expect(within(f).getByText('Auftragsnummer HV: HV-4711')).toBeInTheDocument();
    expect(within(f).getByText('Fehlt: Auftragsnummer HV')).toBeInTheDocument();
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    csvGeladen.mockClear();
    await nutzer.click(handlung({ name: 'Monat als CSV' }, f));
    const csv = csvGeladen.mock.calls[0][0] as string;
    expect(csv).toMatch(/Kommentar;Auftragsnummer HV\n/);
    expect(csv).toMatch(/;HV-4711\n/);
  });

  it('ist die Unterfähigkeit aus, steht nichts davon da', async () => {
    const vorher = authWert.company;
    authWert.company = { ...vorher, modules: { 'zeiterfassung.freie_zeitfelder': false } } as typeof vorher;
    try {
      await oeffneMitarbeiter();
      expect(screen.queryByText(/Freie Angaben im/)).toBeNull();
      expect(within(fenster()).queryByText(/Auftragsnummer HV/)).toBeNull();
    } finally {
      authWert.company = vorher;
    }
  });
});

/*
  AUSGESCHIEDENE IM MONAT IHRER LETZTEN BUCHUNGEN (Befund 09.11.2026). Wer
  ausscheidet, wird deaktiviert — und fehlte damit in Übersicht, Monats-CSV
  und Personenfenster, auch für den Monat, den die Lohnverrechnung noch
  abrechnet. Jetzt steht er da, sobald er im Monat gebucht hat, als
  „deaktiviert“ und ohne Soll und Saldo (ein Austrittsdatum führt die App nicht).
*/
describe('Mitarbeiterübersicht — deaktivierte Konten mit Buchungen im Monat', () => {
  const weg: AppUser = { ...monteur, id: 'u2', uid: 'u2', name: 'Ausgeschieden Anton', email: 'a@perl.at', active: false };
  const seine = ['2026-08-17', '2026-08-18'].map((d) => ({ ...eintrag(d), id: `w-${d}`, userId: 'u2', userName: weg.name }));

  it('steht mit seinen Stunden in Liste, Fenster und Monats-CSV — als deaktiviert, ohne Soll und Saldo', async () => {
    benutzer = [monteur, weg];
    buchungen = [...eintraege, ...seine];
    const nutzer = zeichneSeite('/accounting');
    const knopf = await personKnopf('Ausgeschieden Anton');
    expect(screen.getByText('Deaktiviert').closest('.stand-storniert')).not.toBeNull();
    await nutzer.click(knopf);
    const f = screen.getByRole('dialog', { name: /Ausgeschieden Anton, August 2026/ });
    expect(within(f).getByText(/Das Konto ist deaktiviert/)).toBeInTheDocument();
    expect(within(f).getByText('Gebucht im Monat')).toBeInTheDocument();
    expect(within(f).queryByTestId('resturlaub')).toBeNull();
    expect(within(f).queryByRole('button', { name: /Zeit erfassen/ })).toBeNull();
    csvGeladen.mockClear();
    await nutzer.click(handlung({ name: 'Monat als CSV' }, f));
    const eigene = csvGeladen.mock.calls[0][0] as string;
    expect(eigene).toMatch(/Zeiterfassung: Ausgeschieden Anton \(Konto deaktiviert\)/);
    expect(eigene).toMatch(/\nIst;16,00 h\nSoll;—\nSaldo;—\n/);
    expect(eigene).toMatch(/\nRest am Monatsende;—\n/);
    await nutzer.click(handlung({ name: 'Schließen' }, f));

    await nutzer.click(handlung({ name: /Weitere Aktionen für Mitarbeiterübersicht/ }));
    csvGeladen.mockClear();
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monats-CSV' }));
    const csv = csvGeladen.mock.calls[0][0] as string;
    expect(csv).toMatch(/davon Arztbesuch\(Std\);davon verplant\(Tage\);Konto;Ausbezahlt\(Std\);Zeitkonto am Monatsende\(Std\)\n/);
    // Ist 16 Stunden, Soll, Saldo und Resturlaub leer, „deaktiviert“; danach das Zeitkonto am Monatsende (Z-13), für dieses Konto leer.
    expect(csv).toMatch(/\nAusgeschieden Anton;16,00;;;0;0;;.*;deaktiviert;;(\n|$)/);
    expect(csv).toMatch(/\nNeu Eingestellt;80,00;8[0-9],00;.*;;1,50;41,50(\n|$)/);
  });

  /*
    MIT AUSTRITTSDATUM (E87): Soll und Saldo rechnen bis zum letzten Tag und
    stehen wieder da — in Liste, Fenster und CSV; den Resturlaub beim
    Austritt rechnet weiter die Lohnverrechnung.
  */
  it('mit Austrittsdatum: Soll und Saldo bis zum letzten Tag, „ausgetreten am …“, Resturlaub leer', async () => {
    const aus: AppUser = { ...weg, austritt: '2026-08-18' };
    benutzer = [monteur, aus];
    buchungen = [...eintraege, ...seine];
    const nutzer = zeichneSeite('/accounting');
    const knopf = await personKnopf('Ausgeschieden Anton');
    expect(screen.getByText('Ausgetreten am 18.08.2026').closest('.stand-storniert')).not.toBeNull();
    await nutzer.click(knopf);
    const f = screen.getByRole('dialog', { name: /Ausgeschieden Anton, August 2026/ });
    expect(within(f).getByText(/Ausgetreten am 18\.08\.2026/)).toBeInTheDocument();
    expect(within(f).getByText('Saldo im Monat')).toBeInTheDocument();
    expect(within(f).queryByTestId('resturlaub')).toBeNull();
    csvGeladen.mockClear();
    await nutzer.click(handlung({ name: 'Monat als CSV' }, f));
    const eigene = csvGeladen.mock.calls[0][0] as string;
    expect(eigene).toMatch(/Zeiterfassung: Ausgeschieden Anton \(ausgetreten am 18\.08\.2026\)/);
    // 17. und 18.08. sind die Pflichttage bis zum Austritt: 16 Stunden Soll.
    expect(eigene).toMatch(/\nIst;16,00 h\nSoll;16,00 h\nSaldo;0,00 h\n/);
    expect(eigene).toMatch(/\nRest am Monatsende;—\n/);
  });

  it('Gegenprobe: ohne Buchung im Monat bleibt das deaktivierte Konto weg, und die Datei wie bisher', async () => {
    benutzer = [monteur, weg];
    buchungen = eintraege;
    const nutzer = zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    expect(screen.queryByText('Ausgeschieden Anton')).toBeNull();
    await nutzer.click(handlung({ name: /Weitere Aktionen für Mitarbeiterübersicht/ }));
    csvGeladen.mockClear();
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monats-CSV' }));
    const csv = csvGeladen.mock.calls[0][0] as string;
    expect(csv).not.toMatch(/Ausgeschieden Anton|;Konto|deaktiviert/);
    expect(csv).toMatch(/davon verplant\(Tage\);Ausbezahlt\(Std\);Zeitkonto am Monatsende\(Std\)\n/);
  });
});

/*
  Z7 (Durchsicht 15.11.2026): scheiterte das Laden der Urlaubstage, rechneten
  Übersicht und Lohn-CSV still mit null genommenen Tagen — jeder Resturlaub
  auf vollem Anspruch, und die Monats-CSV ging so hinaus.
*/
describe('Urlaubstage nicht geladen (Z7)', () => {
  const urlaubstag = (d: string) => ({ ...eintrag(d), id: `u-${d}`, status: 'Urlaub' as const, startTime: '', endTime: '', breakDuration: 0 });

  it('sagt es, nennt den Resturlaub unbekannt und sperrt beide CSV — nach „Erneut versuchen“ geht alles wieder', async () => {
    buchungen = [...eintraege, urlaubstag('2026-08-31')];
    urlaubScheitert = true;
    const nutzer = zeichneSeite('/accounting');
    const knopf = await personKnopf('Neu Eingestellt');
    expect(await screen.findByText(/Der genommene Urlaub konnte nicht geladen werden/)).toBeInTheDocument();

    await nutzer.click(knopf);
    const f = fenster();
    expect(within(f).getByTestId('resturlaub')).toHaveTextContent(/unbekannt/);
    expect(within(f).getByTestId('resturlaub')).not.toHaveTextContent(/\d/);
    csvGeladen.mockClear();
    await nutzer.click(handlung({ name: 'Monat als CSV' }, f));
    expect(csvGeladen).not.toHaveBeenCalled();
    expect(await screen.findByText(/Urlaub.*nicht geladen.*CSV/)).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Schließen' }, f));

    await nutzer.click(handlung({ name: /Weitere Aktionen für Mitarbeiterübersicht/ }));
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monats-CSV' }));
    expect(csvGeladen).not.toHaveBeenCalled();

    // Gegenprobe: geladen, geht die Datei hinaus — mit dem Resturlaub, der den Urlaubstag zählt.
    urlaubScheitert = false;
    await nutzer.click(handlung({ name: 'Erneut versuchen' }));
    await waitFor(() => expect(screen.queryByText(/Der genommene Urlaub konnte nicht geladen werden/)).toBeNull());
    await nutzer.click(handlung({ name: /Weitere Aktionen für Mitarbeiterübersicht/ }));
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monats-CSV' }));
    expect(csvGeladen).toHaveBeenCalledTimes(1);
    const csv = csvGeladen.mock.calls[0][0] as string;
    // 25 Tage Anspruch, aliquot ab 17.08. — gleich welche Zahl: einer ist genommen, also nicht der volle Stand ohne ihn.
    expect(csv).toMatch(/\nNeu Eingestellt;/);
  });

  it('bleibt gleich: geladen steht der Resturlaub als Zahl, und die CSV geht ohne Umweg hinaus', async () => {
    const nutzer = zeichneSeite('/accounting');
    const knopf = await personKnopf('Neu Eingestellt');
    expect(screen.queryByText(/Der genommene Urlaub konnte nicht geladen werden/)).toBeNull();
    await nutzer.click(knopf);
    expect(within(fenster()).getByTestId('resturlaub')).toHaveTextContent(/\d/);
    csvGeladen.mockClear();
    await nutzer.click(handlung({ name: 'Monat als CSV' }, fenster()));
    expect(csvGeladen).toHaveBeenCalledTimes(1);
  });
});

/*
  Z8: DIE ZEITRAUM-EXPORTE JE PERSON holten die Buchungen ALLER Personen
  (`listEntriesInRange`) und filterten erst im Browser — ein Jahresnachweis in
  einem 30-Personen-Betrieb rund 10.000 Zeilen. Jetzt nur die der Person.
*/
describe('Exporte je Person fragen nur die Person ab (Z8)', () => {
  it('Projektauswertung: Abfrage nach Person und Zeitraum, nicht nach dem ganzen Betrieb', async () => {
    const { listEntriesInRange, listOwnEntriesInRange } = await import('@/lib/db/timeEntries');
    const anderer = { ...eintrag('2026-08-18'), id: 'x1', userId: 'u9', userName: 'Andere', projectNumber: 'PR-7' };
    buchungen = [...eintraege.map((e) => ({ ...e, projectNumber: 'PR-1' })), anderer];
    const nutzer = zeichneSeite('/accounting');
    await nutzer.click(await personKnopf('Neu Eingestellt'));
    await nutzer.click(handlung({ name: 'Bericht für Zeitraum' }, fenster()));
    vi.mocked(listEntriesInRange).mockClear();
    csvGeladen.mockClear();
    await nutzer.click(handlung({ name: 'Projektauswertung (CSV)' }));
    await waitFor(() => expect(csvGeladen).toHaveBeenCalledTimes(1));
    expect(listOwnEntriesInRange).toHaveBeenCalledWith('perl', 'u1', '2026-08-01', '2026-08-31');
    expect(listEntriesInRange).not.toHaveBeenCalled();
    // Bleibt gleich: der Inhalt — nur die eigene Baustelle, zehn Tage zu acht Stunden.
    const csv = csvGeladen.mock.calls[0][0] as string;
    expect(csv).toMatch(/\nPR-1;;10;80,00\n/);
    expect(csv).not.toMatch(/PR-7/);
  });
});

describe('Monatsabschluss in der Mitarbeiterübersicht (Durchsicht 15.11.2026, Z6)', () => {
  const menue = async (nutzer: ReturnType<typeof zeichneSeite>) => {
    await nutzer.click(await waitFor(() => handlung({ name: /Weitere Aktionen für Mitarbeiterübersicht/ })));
  };
  afterEach(() => {
    authWert.company = { id: 'perl', name: 'Perl Installationen GmbH' };
    abschlussVerlauf = [];
    abschliessen.mockClear();
    oeffnen.mockClear();
  });

  it('schließt einen vergangenen Monat ab — und zeigt den Stand', async () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen GmbH', zeitMonatsabschluss: true } as never;
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    expect(await screen.findByText('noch nicht abgeschlossen')).toBeInTheDocument();
    await menue(nutzer);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monat abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: /abschließen/ });
    await nutzer.click(handlung({ name: 'Abschließen' }, dialog));
    await waitFor(() => expect(abschliessen).toHaveBeenCalledWith('2026-07'));
  });

  it('wieder öffnen verlangt einen Grund', async () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen GmbH', zeitMonatsabschluss: true } as never;
    abschlussVerlauf = [{ monat: '2026-07', aktion: 'abgeschlossen', grund: null, vonName: 'Petra Perl', am: '2026-08-03T08:00:00Z' }];
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    expect(await screen.findByText(/abgeschlossen am 03\.08\.2026 von Petra Perl/)).toBeInTheDocument();
    await menue(nutzer);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monat wieder öffnen' }));
    const dialog = await screen.findByRole('dialog', { name: /wieder öffnen/ });
    expect(handlung({ name: 'Wieder öffnen' }, dialog)).toBeDisabled();
    await nutzer.type(within(dialog).getByLabelText(/Grund/), 'Nachtrag Krankenstand');
    await nutzer.click(handlung({ name: 'Wieder öffnen' }, dialog));
    await waitFor(() => expect(oeffnen).toHaveBeenCalledWith('2026-07', 'Nachtrag Krankenstand'));
  });

  /*
    MONAT FERTIG MACHEN (Z-7, D4-C4). GEGENPROBE: mit der alten Rückfrage
    (fester Text, Kennzahl ohne Weg, CSV ohne Vermerk) sind die nächsten
    fünf Fälle rot.
  */
  const mitAbschluss = () => { authWert.company = { id: 'perl', name: 'Perl Installationen GmbH', zeitMonatsabschluss: true } as never; };

  it('der offene Monat sagt es und führt hin — ebenso die Kennzahl', async () => {
    mitAbschluss();
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await nutzer.click(await screen.findByRole('button', { name: 'Monat abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Juli 2026 abschließen?' });
    await nutzer.click(handlung({ name: 'Abbrechen' }, dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await nutzer.click(handlung({ name: /^Abschluss offen/ }));
    expect(await screen.findByRole('dialog', { name: 'Juli 2026 abschließen?' })).toBeInTheDocument();
  });

  it('die Rückfrage nennt, was offen ist, je Zeile mit dem Weg dorthin', async () => {
    mitAbschluss();
    // Ab Mo 27.07. angestellt und im Juli nichts gebucht: fünf Tage.
    benutzer = [{ ...monteur, appStartDate: '2026-07-27' }];
    standLaden.mockResolvedValueOnce([
      { art: 'zeitausgleich', userId: 'a', name: 'Anna Huber', anzahl: 2 },
      { art: 'zeitausgleich', userId: 'b', name: 'Max Moser', anzahl: 1 },
      { art: 'korrektur', userId: 'b', name: 'Max Moser', anzahl: 1 },
      { art: 'freistellung', userId: 'a', name: 'Anna Huber', anzahl: 1 },
      { art: 'arbeitstag', userId: 'b', name: 'Max Moser', anzahl: 1 },
    ]);
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await personKnopf('Neu Eingestellt');
    await nutzer.click(await screen.findByRole('button', { name: 'Monat abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: /abschließen/ });
    expect(standLaden).toHaveBeenCalledWith('2026-07');
    const za = await within(dialog).findByRole('link', { name: '3 Anträge auf Zeitausgleich offen' });
    expect(za).toHaveAttribute('href', '/vacations?reiter=antraege');
    expect(within(dialog).getByText('Anna Huber (2), Max Moser')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: '1 Korrekturantrag offen' })).toHaveAttribute('href', '/time');
    expect(within(dialog).getByRole('link', { name: '1 Antrag auf Sonderurlaub offen' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '1 Arbeitstag nicht gebucht' })).toBeInTheDocument();
    // Die Tage ohne Buchung kommen aus der Seite — dieselbe Zahl wie in der Kennzahl; der Weg ist ihr Filter.
    await nutzer.click(within(dialog).getByRole('button', { name: '5 Tage ohne Buchung' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('switch', { name: /Nur Tage ohne Buchung/ })).toBeChecked();
    expect(abschliessen).not.toHaveBeenCalled();
  });

  it('abschließen geht trotz Offenem — auch wenn die Liste nicht lädt', async () => {
    mitAbschluss();
    standLaden.mockRejectedValueOnce(new Error('weg'));
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await nutzer.click(await screen.findByRole('button', { name: 'Monat abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: /abschließen/ });
    expect(await within(dialog).findByText(/Offene Anträge und Arbeitstage/)).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Abschließen' }, dialog));
    await waitFor(() => expect(abschliessen).toHaveBeenCalledWith('2026-07'));
  });

  it('nach dem Abschluss gleich die Monats-CSV — mit dem Vermerk in der ersten Zeile', async () => {
    mitAbschluss();
    csvGeladen.mockClear();
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await personKnopf('Neu Eingestellt');
    await nutzer.click(await screen.findByRole('button', { name: 'Monat abschließen' }));
    await nutzer.click(handlung({ name: 'Abschließen' }, await screen.findByRole('dialog', { name: /abschließen/ })));
    await nutzer.click(await screen.findByRole('button', { name: 'Monats-CSV herunterladen' }));
    await waitFor(() => expect(csvGeladen).toHaveBeenCalled());
    const zeilen = String(csvGeladen.mock.calls[0][0]).split('\n');
    expect(zeilen[0]).toMatch(/^"?abgeschlossen am \d{2}\.\d{2}\.\d{4} von /);
    expect(zeilen[1]).toMatch(/Mitarbeiter/);
  });

  it('die CSV des abgeschlossenen Monats trägt den Vermerk — der Rest ist zeichengleich mit der offenen', async () => {
    mitAbschluss();
    csvGeladen.mockClear();
    const laden = async () => {
      const nutzer = zeichneSeite('/accounting?monat=2026-07');
      await personKnopf('Neu Eingestellt');
      await screen.findByText(/abgeschlossen am|noch nicht abgeschlossen/);
      await waitFor(() => expect(screen.queryByText('wird geladen')).toBeNull());
      await menue(nutzer);
      await nutzer.click(screen.getByRole('menuitem', { name: 'Monats-CSV' }));
      await waitFor(() => expect(csvGeladen).toHaveBeenCalled());
      const inhalt = String(csvGeladen.mock.calls[0][0]);
      csvGeladen.mockClear();
      cleanup();
      return inhalt;
    };
    const offen = await laden();
    abschlussVerlauf = [{ monat: '2026-07', aktion: 'abgeschlossen', grund: null, vonName: 'Petra Perl', am: '2026-08-03T08:00:00Z' }];
    const zu = await laden();
    expect(offen).not.toMatch(/abgeschlossen/);
    expect(zu.slice(zu.indexOf('\n') + 1)).toBe(offen);
    expect(zu.split('\n')[0]).toContain('abgeschlossen am 03.08.2026 von Petra Perl');
  });

  /*
    Z-3 UND Z-13 TEIL 2. GEGENPROBE: ohne die Schleife über `zuBuchen` ist
    „bucht erst …“ rot; ohne `catch` im CSV-Weg ginge die Datei ohne die
    Spalten hinaus.
  */
  const mitTagesgrenze = () => { authWert.company = { id: 'perl', name: 'Perl Installationen GmbH', zeitMonatsabschluss: true, ueberstundenModell: 'tagesgrenze' } as never; };
  const langerJuli = () => {
    benutzer = [{ ...monteur, appStartDate: '2026-07-01' }];
    buchungen = [{ ...eintraege[0], id: 'lang', date: '2026-07-06', status: 'Anwesend', startTime: '07:00', endTime: '18:00', breakDuration: 30 } as never];
  };

  it('Tagesgrenze: der Vorschlag im Fenster zieht ab, was schon ausbezahlt ist — ohne die Liste gibt es keinen', async () => {
    const vorschlag = async () => {
      const nutzer = zeichneSeite('/accounting?monat=2026-07');
      await nutzer.click(await personKnopf('Neu Eingestellt'));
      const f = await screen.findByRole('dialog', { name: /Neu Eingestellt, Juli 2026/ });
      if (kontoBuchungenScheitern) await within(f).findByText(/Die Liste der Auszahlungen/);
      else await within(f).findByText('Ausbezahlt am 15.07.2026');
      await nutzer.click(within(f).getByRole('button', { name: /Weitere Aktionen/ }));
      await nutzer.click(await screen.findByRole('menuitem', { name: 'Auszahlung eintragen' }));
      const dialog = await screen.findByRole('dialog', { name: /^Zeitkonto von/ });
      const text = within(dialog).queryByRole('button', { name: /Überstunden des Monats/ })?.textContent ?? null;
      cleanup();
      return text;
    };
    mitTagesgrenze(); langerJuli();
    kontoBuchungen = [{ id: 'b1', companyId: 'perl', userId: 'u1', tag: '2026-07-15', minuten: -60, art: 'ausbezahlt', vonName: 'Petra Perl' } as ZeitkontoBuchung];
    // 02:30 Überstunden, eine Stunde ist schon ausbezahlt.
    expect(await vorschlag()).toBe('Überstunden des Monats: 01:30 übernehmen');
    kontoBuchungenScheitern = true;
    try { expect(await vorschlag()).toBeNull(); } finally { kontoBuchungenScheitern = false; kontoBuchungen = []; }
  });

  it('Tagesgrenze: bucht erst die Überstunden je Person als ausbezahlt, dann schließt es ab', async () => {
    mitTagesgrenze(); langerJuli();
    const reihe: string[] = [];
    abschliessen.mockImplementationOnce(async () => { reihe.push('zu'); });
    buchenAmKonto.mockImplementationOnce(async () => { reihe.push('gebucht'); });
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await personKnopf('Neu Eingestellt');
    await nutzer.click(await screen.findByRole('button', { name: 'Monat abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: /abschließen/ });
    const schalter = within(dialog).getByRole('switch', { name: 'Überstunden des Monats als ausbezahlt buchen' });
    expect(schalter).not.toBeChecked();
    await nutzer.click(schalter);
    const feld = await within(dialog).findByLabelText('Neu Eingestellt');
    expect(Number((feld as HTMLInputElement).value.replace(',', '.'))).toBeGreaterThan(0);
    await nutzer.clear(feld);
    await nutzer.type(feld, '2,25');
    await nutzer.click(handlung({ name: 'Abschließen' }, dialog));
    await waitFor(() => expect(reihe).toEqual(['gebucht', 'zu']));
    expect(buchenAmKonto.mock.calls[0][0]).toMatchObject({ userId: 'u1', tag: '2026-07-31', minuten: -135, art: 'ausbezahlt', vermerk: 'Überstunden Juli 2026' });
  });

  it('scheitert eine Buchung, bleibt der Monat offen, und der Dialog sagt es', async () => {
    mitTagesgrenze(); langerJuli();
    abschliessen.mockClear();
    buchenAmKonto.mockRejectedValueOnce(new Error('weg'));
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await personKnopf('Neu Eingestellt');
    await nutzer.click(await screen.findByRole('button', { name: 'Monat abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: /abschließen/ });
    await nutzer.click(within(dialog).getByRole('switch', { name: /als ausbezahlt buchen/ }));
    await within(dialog).findByLabelText('Neu Eingestellt');
    await nutzer.click(handlung({ name: 'Abschließen' }, dialog));
    expect(await within(dialog).findByText(/Der Monat ist noch offen/)).toBeInTheDocument();
    expect(abschliessen).not.toHaveBeenCalled();
  });

  it('bleibt gleich: ohne Tagesgrenze und mit ausgeschaltetem Schalter wird nichts gebucht', async () => {
    langerJuli();
    for (const mit of [mitAbschluss, mitTagesgrenze]) {
      mit();
      abschliessen.mockClear();
      const nutzer = zeichneSeite('/accounting?monat=2026-07');
      await personKnopf('Neu Eingestellt');
      await nutzer.click(await screen.findByRole('button', { name: 'Monat abschließen' }));
      const dialog = await screen.findByRole('dialog', { name: /abschließen/ });
      expect(!!within(dialog).queryByRole('switch', { name: /als ausbezahlt buchen/ })).toBe(mit === mitTagesgrenze);
      await nutzer.click(handlung({ name: 'Abschließen' }, dialog));
      await waitFor(() => expect(abschliessen).toHaveBeenCalledTimes(1));
      expect(buchenAmKonto).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('die Monats-CSV trägt das Zeitkonto am Monatsende — ohne ihn geht keine hinaus', async () => {
    mitAbschluss();
    csvGeladen.mockClear();
    monatsendeLaden.mockRejectedValueOnce(new Error('weg'));
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    benutzer = [{ ...monteur, appStartDate: '2026-07-01' }];
    await personKnopf('Neu Eingestellt');
    await menue(nutzer);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monats-CSV' }));
    expect(await screen.findByText(/Zeitkonto am Monatsende konnte nicht geladen werden/)).toBeInTheDocument();
    expect(csvGeladen).not.toHaveBeenCalled();
    await menue(nutzer);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Monats-CSV' }));
    await waitFor(() => expect(csvGeladen).toHaveBeenCalledTimes(1));
    expect(monatsendeLaden).toHaveBeenLastCalledWith('2026-07');
    const zeilen = String(csvGeladen.mock.calls[0][0]).split('\n');
    const kopf = zeilen.find((z) => z.startsWith('Name;Ist(Std)'))!;
    expect(kopf).toMatch(/;Ausbezahlt\(Std\);Zeitkonto am Monatsende\(Std\)$/);
    expect(zeilen[zeilen.indexOf(kopf) + 1]).toMatch(/;1,50;41,50$/);
  });

  // N-Z-3. GEGENPROBE: ohne die Hinweiszeile rot.
  it('nennt am abgeschlossenen Monat, was sich danach geändert hat — am offenen fragt sie nicht', async () => {
    mitAbschluss();
    danachLaden.mockClear();
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await screen.findByText('noch nicht abgeschlossen');
    expect(danachLaden).not.toHaveBeenCalled();
    cleanup();
    abschlussVerlauf = [{ monat: '2026-07', aktion: 'abgeschlossen', grund: null, vonName: 'Petra Perl', am: '2026-08-03T08:00:00Z' }];
    danachLaden.mockResolvedValue([{ userId: 'a', name: 'Anna Huber', feld: 'austritt', alt: null, neu: '2026-07-16', am: '2026-08-20T08:00:00Z', von: 'Petra Perl' }]);
    zeichneSeite('/accounting?monat=2026-07');
    expect(await screen.findByText(/Seit dem Abschluss hat sich eine Angabe geändert/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Anzeigen' }));
    expect(screen.getByText('Austritt von Anna Huber: bisher ohne, jetzt 16.07.2026 (20.08.2026, Petra Perl)')).toBeVisible();
    danachLaden.mockResolvedValue([]);
  });

  it('bleibt gleich: ohne Monatsabschluss des Betriebs weder Stand noch Menüpunkt', async () => {
    const nutzer = zeichneSeite('/accounting?monat=2026-07');
    await personKnopf('Neu Eingestellt').catch(() => undefined);
    await menue(nutzer);
    expect(screen.queryByRole('menuitem', { name: /Monat abschließen/ })).toBeNull();
    expect(screen.queryByText('noch nicht abgeschlossen')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Monat abschließen' })).toBeNull();
  });

  it('der laufende Monat lässt sich nicht abschließen', async () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen GmbH', zeitMonatsabschluss: true } as never;
    const nutzer = zeichneSeite('/accounting');
    await personKnopf('Neu Eingestellt');
    await menue(nutzer);
    expect(screen.queryByRole('menuitem', { name: /Monat abschließen/ })).toBeNull();
  });
});
