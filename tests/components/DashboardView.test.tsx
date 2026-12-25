import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handlung } from './handlung';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Assignment, MaterialOrder, Project, Termin, TimeEntry } from '@/types';
import type { BaustellenStunden } from '@/lib/db/timeEntries';
import { zurueckhalten } from './zurueckhalten';
import { IDBFactory } from 'fake-indexeddb';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * Die Startseite hatte bis hierher KEINEN Test.
 *
 * Das ist genau die Sorte Lücke, die man erst bemerkt, wenn sie zuschlägt:
 * die Testzahl war grün, während die Ansicht komplett umgebaut wurde. Zwei
 * der Fehler, die dieser Test festhält, waren im Browser tatsächlich zu
 * sehen.
 *
 * 1. Nur der ERSTE Einsatz des Tages wurde gezeigt (`assignments.find(...)`).
 *    Wer vormittags auf der einen und nachmittags auf der anderen Baustelle
 *    ist, sah nur eine — und fuhr im Zweifel die falsche an.
 * 2. Der Team-Block zeigte einen Saldo, der am Monatsersten „-176 h" lautete,
 *    weil er das Soll des ganzen Monats ansetzte.
 */

const HEUTE = '2026-09-15'; // ein Dienstag

const baustellen: Project[] = [
  {
    id: 'p1',
    companyId: 'perl',
    projectNumber: 'B-001',
    customerName: 'Familie Huber',
    address: 'Hauptstraße 12, 2700 Wiener Neustadt',
    contactName: 'Herr Huber',
    contactPhone: '0664 1234567',
    status: 'Aktiv',
  },
  {
    id: 'p2',
    companyId: 'perl',
    projectNumber: 'B-002',
    customerName: 'Gemeinde Neudorf',
    address: 'Rathausplatz 1, 2620 Neunkirchen',
    contactPhone: '+43 2635 12345',
    status: 'Aktiv',
  },
  {
    id: 'p3',
    companyId: 'perl',
    projectNumber: 'B-000',
    customerName: 'Altbau Meier',
    address: 'Ringstraße 3',
    status: 'Abgeschlossen',
  },
];

/** Zwei Einsätze am selben Tag — der Kern von Fehler 1. */
const einsaetze: Assignment[] = [
  {
    id: 'a1',
    companyId: 'perl',
    date: HEUTE,
    projectNumber: 'B-001',
    userId: 'm1',
    userName: 'Anton Berger',
    comment: 'Bad, Vormittag',
  },
  {
    id: 'a2',
    companyId: 'perl',
    date: HEUTE,
    projectNumber: 'B-002',
    userId: 'm1',
    userName: 'Anton Berger',
    asHelper: true,
    comment: 'Heizung, Nachmittag',
  },
];

const monteur = {
  id: 'm1',
  companyId: 'perl',
  uid: 'm1',
  name: 'Anton Berger',
  email: 'm1@perl.at',
  role: 'Mitarbeiter' as const,
  active: true,
  weeklyTargetHours: 40,
  yearlyVacationDays: 25,
  workDays: [1, 2, 3, 4, 5],
  appStartDate: '2026-09-01',
};

/** Gebucht wurde nur der 1. September — der Rest des Monats fehlt. */
const buchungen: (TimeEntry & { id: string })[] = [
  {
    id: 'e1',
    companyId: 'perl',
    userId: 'm1',
    userName: 'Anton Berger',
    date: '2026-09-01',
    status: 'Anwesend',
    startTime: '07:00',
    endTime: '16:00',
    breakDuration: 30,
  } as TimeEntry & { id: string },
];

const rolle = { wert: 'Mitarbeiter' as string };

/** Stunden je Baustelle als Summen — nur der Budget-Radar liest sie (Runde 5, M1). */
let zeitenJeBaustelle: BaustellenStunden[] = [];

/** Die Termine von heute, wie die Datenbank sie herausgibt (Plan 10.4). */
const termine: { wert: Termin[] } = { wert: [] };
vi.mock('@/lib/db/termine', () => ({
  listTermineImZeitraum: vi.fn(async () => termine.wert),
  listTermineDerBaustelle: vi.fn(async () => []),
  listTermineDesKunden: vi.fn(async () => []),
  terminAnlegen: vi.fn(async () => 'neu'),
  terminAendern: vi.fn(async () => undefined),
  terminLoeschen: vi.fn(async () => undefined),
}));
/** Das eigene Geburtsdatum (Runde 3, M2) — ab Werk keines, wie vorher. */
const geburt: { wert: string | null } = { wert: null };
vi.mock('@/lib/db/arbeitszeitGrenzen', () => ({ getGeburtsdatum: vi.fn(async () => geburt.wert) }));
vi.mock('@/lib/db/users', () => ({
  // Die eigene Zeile trägt die Rolle der Anmeldung — die Startseite fragt sie
  // nach dem Zeitkonto.
  getUserByUid: vi.fn(async () => ({ ...monteur, role: rolle.wert })),
  listUsers: vi.fn(async () => [monteur]),
}));
/*
  Ein Bestand, den ein einzelner Test vorgeben kann. `null` heisst: der
  gewoehnliche Bestand oben. Der Zugriff steht IM Rueckruf, nicht in der
  Fabrik: die laeuft vor dem Modulrumpf.
*/
let baustellenUeberschreibung: Project[] | null = null;

vi.mock('@/lib/db/projects', () => ({
  // Zahlen und die ersten je Abschnitt, wie die Datenbank sie gibt (P-3).
  startseiteBaustellen: vi.fn(async (heute: string, je: number) => {
    const { baustellenStand } = await import('../faelle/baustellenStand');
    return baustellenStand(baustellenUeberschreibung ?? baustellen, heute, je);
  }),
  startseiteBudget: vi.fn(async (_ab: number, je: number) => {
    const { budgetAntwort } = await import('../faelle/baustellenStand');
    return budgetAntwort((baustellenUeberschreibung ?? baustellen).filter((p) => p.status !== 'Abgeschlossen'), zeitenJeBaustelle, je);
  }),
  listProjectsByNumbers: vi.fn(async (_c: string, nummern: string[]) =>
    baustellen.filter((p) => nummern.includes(p.projectNumber)),
  ),
  // Die Baustellen der Karte „Arbeitstag“ (mit Timer, D7).
  listProjectsForEmployee: vi.fn(async () => baustellen),
}));
/** Wer heute ganztags weg ist (M33). */
const abwesend: { wert: { userId: string; von: string; bis: string; grund: string | null; zeiten: string | null }[] } = { wert: [] };
let urlaubHinweise: Array<Record<string, unknown>> = [];
vi.mock('@/lib/db/urlaubsanspruch', () => ({
  listAnpassungen: vi.fn(async () => []),
  listUrlaubHinweise: vi.fn(async (_c: string, uid?: string) => urlaubHinweise.filter((h) => !uid || h.userId === uid)),
  urlaubHinweiseGelesen: vi.fn(async () => undefined),
}));
vi.mock('@/lib/db/freistellungen', () => ({ listOffeneFreistellungen: vi.fn(async () => []) }));
// Die Korrekturanträge (M06c): ab Werk ist ihr Schalter aus — eigene Fälle unten.
vi.mock('@/lib/db/zeitkorrekturen', () => ({ zeitkorrekturenLaden: vi.fn(async () => []) }));
vi.mock('@/lib/db/vacations', () => ({
  listAbwesendInRange: vi.fn(async () => abwesend.wert),
  // Seit P-2 (Durchsicht 23.11.2026) fragt der Monteur seine eigene Abwesenheit — wie die Datenbank nur seine Zeilen.
  meineAbwesenheit: vi.fn(async () => abwesend.wert.filter((a) => a.userId === 'm1')),
  listOpenVacations: vi.fn(async () => []),
  listZaehlendeVacations: vi.fn(async () => []),
  mitGebuchtenTeilen: vi.fn(async (liste: unknown[]) => liste),
}));
vi.mock('@/lib/db/assignments', () => ({
  listUpcomingAssignments: vi.fn(async () => einsaetze),
  meinNaechsterArbeitstag: vi.fn(async () => null),
  listAssignmentsForDate: vi.fn(async () => einsaetze),
  listAssignmentsForUserInRange: vi.fn(async () => []),
  listAssignmentsInRange: vi.fn(async () => einsaetze),
  listEinsatztageInRange: vi.fn(async () => einsaetze),
  // „Ohne Einsatz“ entscheidet seit P8 die Datenbank (`baustellen_ohne_einsatz`); hier: keine.
  baustellenOhneEinsatzStand: vi.fn(async () => ({ anzahl: 0, zeilen: [] })),
  // Wie `baustellen_einsatzlage`: je Baustelle der letzte Einsatz vor heute und der nächste ab heute.
  baustellenEinsatzlage: vi.fn(async (_c: string, von: string, heute: string, bis: string) => {
    const lage = new Map<string, { projectNumber: string; zuletzt: string | null; naechster: string | null }>();
    for (const e of einsaetze.filter((x) => x.date >= von && x.date <= bis)) {
      const l = lage.get(e.projectNumber) ?? { projectNumber: e.projectNumber, zuletzt: null, naechster: null };
      if (e.date < heute) l.zuletzt = !l.zuletzt || e.date > l.zuletzt ? e.date : l.zuletzt;
      else l.naechster = !l.naechster || e.date < l.naechster ? e.date : l.naechster;
      lage.set(e.projectNumber, l);
    }
    return [...lage.values()];
  }),
}));
/*
  Welche Abfrage scheitern soll. Die Startseite lädt in Blöcken; jeder muss
  für sich stolpern können, ohne die anderen mitzureissen.
*/
const scheitert = { persoenlich: false, betrieblich: false };

vi.mock('@/lib/db/timeEntries', () => ({
  listOwnEntriesSince: vi.fn(async () => {
    if (scheitert.persoenlich) throw new Error('kein Netz');
    return buchungen;
  }),
  listOwnEntriesInRange: vi.fn(async () => buchungen),
  listEntriesInRange: vi.fn(async () => buchungen),
  buchungstage: vi.fn(async () => buchungen.map((b) => ({ userId: b.userId, date: b.date }))),
}));
/** Offene Anforderungen, wie `listOpenOrders` sie liefert. */
const anforderungen: { wert: MaterialOrder[] } = { wert: [] };
vi.mock('@/lib/db/materialOrders', () => ({
  listOpenOrders: vi.fn(async () => {
    if (scheitert.betrieblich) throw new Error('kein Netz');
    return anforderungen.wert;
  }),
  listOwnOpenOrders: vi.fn(async () => anforderungen.wert.filter((o) => o.userId === 'm1')),
}));
vi.mock('@/lib/db/einkauf', () => ({ listLagerPosten: vi.fn(async () => []) }));
vi.mock('@/lib/db/materials', () => ({
  LOW_STOCK_THRESHOLD: 5,
  listLagerartikel: vi.fn(async () => []),
  lagerKnapp: vi.fn(async () => []),
  // Seit 15.11.2026 fragt die Startseite die knappen über die Lagerliste — hier keine.
  lagerListe: vi.fn(async () => ({ zeilen: [], treffer: 0, imLager: 0, knapp: 0, knappBestand: 0, fehlt: 0, reserviert: 0, warengruppen: [] })),
  lagerFrei: vi.fn(async () => new Map()),
}));
/*
  Seit 15.11.2026 (B3) wertet die Edge Function `startseite-forderungen` die
  offenen Forderungen aus — hier mit derselben Regel (`forderungsStand`) aus
  den Köpfen, die `listUnpaidInvoiceKoepfe` der Nachbildung liefert.
*/
vi.mock('@/lib/db/forderungen', () => ({
  startseiteForderungen: async (heute: string) => {
    const { listUnpaidInvoiceKoepfe } = await import('@/lib/db/invoices');
    const { forderungsStand } = await import('@shared/forderungen');
    return forderungsStand(await listUnpaidInvoiceKoepfe('perl'), heute, undefined, 3);
  },
}));
/** Die offenen Forderungen, wie `listUnpaidInvoiceKoepfe` sie liefert. */
const offeneRechnungen: { wert: unknown[] } = { wert: [] };
vi.mock('@/lib/db/invoices', () => ({
  listUnpaidInvoiceKoepfe: vi.fn(async () => offeneRechnungen.wert),
  listInvoicesByIds: vi.fn(async () => []),
  rueckgabenNachRechnung: vi.fn(async () => []),
  scheineUnverrechnetStand: vi.fn(async () => ({ anzahl: 0, alt: 0, aeltester: null })),
}));
vi.mock('@/lib/db/zahlungen', () => ({ listZahlungenImZeitraum: vi.fn(async () => []) }));
/** Scheine mit Stunden ohne Buchung (P-9) — im Normalfall keiner. */
const ohneBuchungGefragt = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ anzahl: 0, minuten: 0, zuJung: 0, seite: [] }));
vi.mock('@/lib/db/workSheets', () => ({
  listRecentWorkSheets: vi.fn(async () => []),
  listRecentWorkSheetKoepfe: vi.fn(async () => []),
  listOwnWorkSheetsSince: vi.fn(async () => []),
  scheineNeu: vi.fn(async () => []),
  scheineGesehen: vi.fn(async () => undefined),
  scheineOhneBuchung: (...a: unknown[]) => ohneBuchungGefragt(...a),
}));
vi.mock('@/lib/db/wartungen', () => ({ listFaelligeWartungen: vi.fn(async () => []) }));
vi.mock('@/lib/db/konten', () => ({ buchungskonten: vi.fn(async () => [{ zweck: 'erloes', konto: '4000' }]) }));
/*
  Der Saldo kommt aus der Datenbank (Durchsicht 15.11.2026, L1) — hier aus
  denselben Buchungen gerechnet; scheitert der persönliche Block, scheitert er mit.
*/
vi.mock('@/lib/db/zeitkonto', async () => {
  const { calcOverallSaldo } = await import('@/lib/time');
  const { getUserByUid } = await import('@/lib/db/users');
  return {
    zeitkontoSaldo: vi.fn(async (uid: string) => {
      if (scheitert.persoenlich) throw new Error('kein Netz');
      const profil = await getUserByUid('perl', uid);
      return calcOverallSaldo(profil!, buchungen, true, []);
    }),
  };
});
vi.mock('@/lib/db/monatsbilanzen', () => ({
  bilanzMarker: vi.fn(async () => null),
  listBilanzen: vi.fn(async () => []),
  monatVon: (d: string) => d.slice(0, 7),
}));

/** Die Rüstliste zur ersten Baustelle — Material, das mitkommen soll. */
const ruestlisten: { wert: unknown[] } = { wert: [] };
const umschalten = vi.fn();
vi.mock('@/lib/db/einsatzMaterial', () => ({
  listEinsatzMaterialForDate: vi.fn(async () => ruestlisten.wert),
  ladenUmschalten: (...a: unknown[]) => {
    umschalten(...a);
    return Promise.resolve();
  },
}));

/* Über den Annahme-Link angenommen (M02a) — eigener Fall unten; sonst keine. */
const ueberLink: { wert: unknown[] } = { wert: [] };
/* Widerrufe über den Link (K-4) — eigener Fall unten; sonst keine. */
const widerrufe: { wert: unknown[] } = { wert: [] };
/* Offene Angebote zum Nachfassen (A-16) — eigener Fall unten; sonst keine. */
const angeboteOffen: { wert: unknown } = { wert: undefined };
vi.mock('@/lib/db/angebotLinks', () => ({
  angeboteOffenStand: vi.fn(async () => angeboteOffen.wert),
  listUeberLinkAngenommen: vi.fn(async () => ueberLink.wert),
  listOffeneWiderrufe: vi.fn(async () => widerrufe.wert),
}));

/* Offene Auftragseingänge (M02b) — eigener Fall unten; sonst keine. */
const eingaenge = { wert: { offen: 0, dringend: 0, notfall: 0 } };
vi.mock('@/lib/db/auftragseingaenge', () => ({ zaehleOffeneEingaenge: vi.fn(async () => eingaenge.wert) }));
// Die Nachrichten (M10/B09): ohne ungelesene und ohne Meldungen — eigene Fälle in `tests/unit/nachrichten.test.ts`.
vi.mock('@/lib/db/nachrichten', () => ({ ungeleseneZahl: vi.fn(async () => 0), meldungenOffen: vi.fn(async () => 0) }));
// Die eigene Einrichtung der Startseite (E68); ohne Wahl die Vorgabe der Rolle.
const startWahl: { wert: { kennzahlen?: string[]; aus?: string[] } | null } = { wert: null };
const wahlGespeichert = vi.fn(async (w: unknown) => { void w; });
// Der Timer (D7, E90): ohne Sitzung — gezeigt wird nur, was die Startseite mit ihm anders macht.
vi.mock('@/lib/db/zeitsitzungen', () => ({
  zeitsitzungenLaden: vi.fn(async () => []), timerSenden: vi.fn(), timerMerken: vi.fn(),
  timerBuchen: vi.fn(), timerAbschnittVerwerfen: vi.fn(), letzterTimerEntwurf: vi.fn(), timerEntwurfVerwerfen: vi.fn(),
}));
vi.mock('@/lib/db/startseiteWahl', () => ({
  ladeStartseiteWahl: vi.fn(async () => startWahl.wert),
  startseiteWahlSpeichern: (w: unknown) => wahlGespeichert(w),
}));

// EIN Objekt, nicht bei jedem Aufruf ein neues: die Ansicht hängt ihre
// Effekte an die Identität von `user`, ein frisches Objekt je Aufruf löst
// eine Endlosschleife aus.
const authWert = {
  user: {
    uid: 'm1',
    email: 'm1@perl.at',
    name: 'Anton Berger',
    get role() {
      return rolle.wert as 'Mitarbeiter';
    },
    companyId: 'perl',
    docId: 'm1',
  },
  company: { id: 'perl', name: 'Perl Installationen' } as { id: string; name: string; modules?: Record<string, boolean> },
  loading: false,
  error: null,
  signIn: vi.fn(),
  signOut: vi.fn(),
  resetPassword: vi.fn(),
  reloadCompany: vi.fn(),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

const { default: DashboardView } = await import('@/features/dashboard/DashboardView');

function zeichne() {
  return render(
    <MemoryRouter>
      <DashboardView />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  scheitert.persoenlich = false;
  scheitert.betrieblich = false;
  baustellenUeberschreibung = null;
  // Feste Uhr: sonst verschiebt sich „heute" und der Test wird mit der Zeit
  // falsch statt rot.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 8, 15, 10, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
  abwesend.wert = [];
  offeneRechnungen.wert = [];
  anforderungen.wert = [];
  termine.wert = [];
  geburt.wert = null;
  ueberLink.wert = [];
  angeboteOffen.wert = undefined;
  eingaenge.wert = { offen: 0, dringend: 0, notfall: 0 };
  authWert.company = { id: 'perl', name: 'Perl Installationen' };
  rolle.wert = 'Mitarbeiter';
  startWahl.wert = null;
  wahlGespeichert.mockClear();
});

/** Die Karte, in der ein Text steht — Braucht dich heute, Wer ist wo, … */
const karteMit = async (text: RegExp | string) => (await screen.findByText(text)).closest('section.karte') as HTMLElement;

/** Eine Anforderung für die Lager- und Leitungssicht. */
const anforderung = (teil: Partial<MaterialOrder> & { id: string }): MaterialOrder => ({
  companyId: 'perl',
  materialId: null,
  materialName: 'Kupferrohr 15',
  quantity: 4,
  status: 'Offen',
  transactionType: 'order',
  userId: 'm2',
  userName: 'Max Muster',
  projectNumber: 'B-001',
  createdAt: Date.parse('2026-09-10T08:00:00Z'),
  ...teil,
});

describe('Startseite — Monteur', () => {
  /*
    E82 (A5): Direkt unter „Dein Einsatz heute“ stand „Heute liegt nichts
    an.“ — und widersprach dem Einsatz darüber.
  */
  it('mit Einsatz und sonst nichts offen: „Sonst ist nichts offen.“ unter dem Einsatz', async () => {
    const eintritt = monteur.appStartDate;
    (monteur as { appStartDate?: string }).appStartDate = undefined;
    try {
      zeichne();
      const leer = await screen.findByRole('region', { name: 'Sonst ist nichts offen' });
      expect(within(leer).getByRole('heading', { name: 'Sonst ist nichts offen.' })).toBeInTheDocument();
      expect(screen.queryByText('Heute liegt nichts an.')).toBeNull();
      // Der Einsatz steht darüber, in derselben Spalte.
      const einsatz = await karteMit(/Einsatz heute/);
      expect(einsatz.compareDocumentPosition(leer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally {
      (monteur as { appStartDate?: string }).appStartDate = eintritt;
    }
  });

  it('Gegenprobe: ohne Einsatz heute bleibt es bei „Heute liegt nichts an.“', async () => {
    const eintritt = monteur.appStartDate;
    (monteur as { appStartDate?: string }).appStartDate = undefined;
    abwesend.wert = [{ userId: 'm1', von: HEUTE, bis: HEUTE, grund: 'Urlaub', zeiten: null }];
    try {
      zeichne();
      expect(await screen.findByRole('heading', { name: 'Heute liegt nichts an.' })).toBeInTheDocument();
      expect(screen.queryByText('Sonst ist nichts offen.')).toBeNull();
    } finally {
      (monteur as { appStartDate?: string }).appStartDate = eintritt;
    }
  });

  it('wer heute krank ist, hat heute keinen Einsatz auf der Startseite (M33)', async () => {
    abwesend.wert = [{ userId: 'm1', von: HEUTE, bis: HEUTE, grund: 'Krank', zeiten: null }];
    zeichne();
    // Dieselbe Ladung bringt die fehlenden Tage — sind sie da, ist auch „Heute“ entschieden.
    await screen.findByText('Tage ohne Buchung');
    expect(screen.queryByText(/Einsatz heute/)).toBeNull();
    expect(screen.queryByText('Bad, Vormittag')).toBeNull();
  });

  it('Gegenprobe: stundenweise weg — die Einsätze bleiben', async () => {
    abwesend.wert = [{ userId: 'm1', von: HEUTE, bis: HEUTE, grund: 'ZA', zeiten: '13:00–17:00' }];
    zeichne();
    expect(await screen.findByText(/Einsatz heute/)).toBeInTheDocument();
  });

  it('zeigt ALLE Einsätze von heute: den ersten ausführlich, den zweiten unter „Danach“', async () => {
    zeichne();
    const karte = await karteMit(/Einsatz heute/);
    expect(within(karte).getByText('Familie Huber')).toBeInTheDocument();
    expect(within(karte).getByText('Gemeinde Neudorf')).toBeInTheDocument();
    // Die Aufgaben unterscheiden die beiden Einsätze.
    expect(within(karte).getByText('Bad, Vormittag')).toBeInTheDocument();
    expect(within(karte).getByRole('heading', { name: /Danach/ })).toBeInTheDocument();
    // Der zweite ist eine Zeile und öffnet auf einen Tipp (V11).
    expect(within(karte).queryByText('Heizung, Nachmittag')).toBeNull();
    await weitereOeffnen(karte);
    expect(within(karte).getByText('Heizung, Nachmittag')).toBeInTheDocument();
  });

  it('macht Adresse und Telefonnummer zu Handgriffen', async () => {
    zeichne();
    await weitereOeffnen(await karteMit(/Einsatz heute/));
    const route = screen.getByRole('link', { name: /Hauptstraße 12/ });
    expect(route).toHaveAttribute('href', expect.stringContaining('google.com/maps/search/?api=1&query='));
    expect(route).toHaveAttribute('target', '_blank');
    // Leerzeichen müssen aus der Nummer heraus — `tel:` verträgt sie nicht.
    expect(screen.getByRole('link', { name: /0664 1234567/ })).toHaveAttribute('href', 'tel:+436641234567');
    // Ein FÜHRENDES Plus bleibt erhalten.
    expect(screen.getByRole('link', { name: /02635 12345/ })).toHaveAttribute('href', 'tel:+43263512345');
  });

  it('„Wie zuletzt buchen“ trägt die Zeiten der letzten Buchung — gebucht wird erst in der Zeiterfassung', async () => {
    zeichne();
    const knopf = await screen.findByRole('link', { name: /Wie zuletzt buchen/ });
    expect(knopf).toHaveAttribute('href', '/time');
    expect(knopf).toHaveTextContent('07:00–16:00 30 min Pause 08:30 Std');
  });

  /*
    STATT ZWEIER KACHELN EINE ZEILE (E22). Die halbbreiten Kacheln standen am
    Handy als verlorene Kästen da; jetzt sind Saldo und Resturlaub zwei
    Einträge der Stand-Zeile, jeder ein Verweis.
  */
  it('stellt Saldo und Resturlaub als Einträge der Stand-Zeile dar, nicht als Kacheln', async () => {
    zeichne();
    const zeile = await screen.findByRole('list', { name: 'Stand' });
    expect(within(zeile).getByRole('link', { name: /^Saldo/ })).toHaveAttribute('href', '/time');
    expect(within(zeile).getByRole('link', { name: /^Resturlaub/ })).toHaveAttribute('href', '/vacations');
    expect(document.querySelector('.kennzahl')).toBeNull();
  });

  it('nennt die fehlenden Tage einzeln, höchstens drei, mit dem Weg zum Nachtragen', async () => {
    zeichne();
    // Gebucht ist nur der 1.9. — vom 2.9. bis gestern (14.9.) fehlen neun Werktage.
    const karte = await karteMit('Tage ohne Buchung');
    const abschnitt = within(karte).getByRole('region', { name: 'Tage ohne Buchung' });
    expect(within(abschnitt).getAllByRole('listitem')).toHaveLength(3);
    // Das Älteste zuerst, mit Wochentag und Datum.
    expect(within(abschnitt).getByText('Mittwoch, 02.09.2026')).toBeInTheDocument();
    expect(within(abschnitt).getByRole('link', { name: /Mittwoch, 02\.09\.2026/ })).toHaveAttribute('href', '/time?datum=2026-09-02');
    expect(within(abschnitt).getByRole('link', { name: 'und 6 weitere' })).toHaveAttribute('href', '/time?filter=fehlend');
  });

  it('zeigt abholbereites Material mit dem Weg zu „Meine Anforderungen“', async () => {
    anforderungen.wert = [anforderung({ id: 'o1', userId: 'm1', status: 'Abholbereit', abholbereitSeit: Date.parse('2026-09-12T08:00:00Z') })];
    zeichne();
    const abschnitt = await screen.findByRole('region', { name: 'Material abholbereit' });
    expect(within(abschnitt).getByText('4 Kupferrohr 15')).toBeInTheDocument();
    expect(within(abschnitt).getAllByText('seit 12.09.').length).toBeGreaterThan(0);
    expect(within(abschnitt).getByRole('link', { name: /Kupferrohr/ })).toHaveAttribute('href', '/material?reiter=meine&status=Abholbereit');
  });
});

/**
 * Wer wegen fehlender Tage gemahnt wird (Prüflauf F17): nur, wer ein
 * Zeitkonto führt.
 */
describe('Startseite — fehlende Tage nur mit Zeitkonto', () => {
  it('der Administrator sieht seine Einsätze, aber keine fehlenden Tage', async () => {
    rolle.wert = 'Administrator';
    zeichne();
    await screen.findByText('Dein Einsatz heute');
    expect(screen.queryByText(/Tage ohne Buchung/)).not.toBeInTheDocument();
  });

  it('der Projektleiter führt ein Zeitkonto und wird gemahnt', async () => {
    rolle.wert = 'Projektleiter';
    zeichne();
    expect(await screen.findByText('Deine Tage ohne Buchung')).toBeInTheDocument();
  });
});

/*
  DER SEITENKOPF (D1-T2, D4-T2, D1-P9, D4-P1; Paket 13): das Datum, an einem
  Feiertag sein Name — die Rolle nur im Einblick des Supports (G21).
*/
describe('Startseite — Meta-Zeile im Seitenkopf', () => {
  const meta = async () => {
    await screen.findByRole('heading', { level: 1 });
    return document.querySelector('.seitenkopf-meta')!.textContent;
  };

  /* V11: Tag und Woche stehen über dem Titel „Heute“, nicht ein zweites Mal darunter. */
  it('nennt Tag und Woche über dem Titel — und darunter nichts, die Rolle auch nicht', async () => {
    rolle.wert = 'Geschäftsführung';
    zeichne();
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/^Heute$/);
    expect(document.querySelector('.seitenkopf-ort')!.textContent!.replace(/\u00a0/g, ' ')).toBe('Dienstag, 15. September · KW 38');
    expect(document.querySelector('.seitenkopf-meta')).toBeNull();
    expect(document.querySelector('.seitenkopf')).not.toHaveTextContent('Geschäftsführung');
  });

  it('nennt an einem Feiertag dessen Namen — ein Punkt', async () => {
    vi.setSystemTime(new Date(2026, 9, 26, 10, 0, 0));
    zeichne();
    expect(await meta()).toBe('Nationalfeiertag');
  });

  it.each([['ansehen', 'Support (lesend)'], ['mitarbeiten', 'Support (mitarbeiten)']])('im Einblick (%s) steht „%s“ da', async (stufe, wort) => {
    const wert = authWert as { einblick?: unknown };
    wert.einblick = { stufe };
    try {
      zeichne();
      expect(await meta()).toBe(wort);
    } finally {
      delete wert.einblick;
    }
  });
});

describe('Startseite — Geschäftsführung', () => {
  beforeEach(() => {
    rolle.wert = 'Geschäftsführung';
  });

  it('zählt die aktiven Baustellen, ohne die abgeschlossene, und führt in die gefilterte Liste', async () => {
    zeichne();
    const zahl = await screen.findByRole('link', { name: /Aktive Baustellen/ });
    expect(zahl).toHaveTextContent(/Aktive Baustellen.*2/);
    expect(zahl).toHaveAttribute('href', '/admin-projects?filter=aktiv');
  });

  /* V11 (vorher E1: Zahlen ganz oben): zuerst, was jemanden braucht, dann der Stand, dann wer wo ist. */
  it('stellt die Kennzahlen nach „Braucht dich heute“ und vor „Wer ist wo“', async () => {
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    const zahl = await screen.findByRole('link', { name: /Aktive Baustellen/ });
    const titel = await screen.findByRole('heading', { name: /Braucht dich/ });
    const heute = await karteMit(/im Einsatz/);
    expect(titel.compareDocumentPosition(zahl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(zahl.compareDocumentPosition(heute) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Am Schreibtisch steht sie damit in der rechten Spalte neben der Arbeit.
    expect(zahl.closest('.start-kontext')).not.toBeNull();
  });

  it('zeigt unter „Heute“, wer wo ist, mit dem Weg in die Tagesplanung', async () => {
    zeichne();
    const karte = await karteMit(/im Einsatz/);
    const da = within(karte).getByRole('region', { name: 'Im Einsatz' });
    expect(within(da).getByText(/Familie Huber/)).toBeInTheDocument();
    expect(within(da).getByText(/Gemeinde Neudorf/)).toBeInTheDocument();
    expect(within(karte).getByRole('link', { name: 'Einsatzplanung' })).toHaveAttribute('href', `/assignments/tag?datum=${HEUTE}`);
  });

  // Gegenprobe (gesehen): ohne `jePerson` stand „2 Personen“ und der Name doppelt da.
  it('zählt eine Person mit zwei Einsätzen auf derselben Baustelle einmal', async () => {
    const eigene = einsaetze.find((e) => e.projectNumber === 'B-001' && e.date === HEUTE)!;
    einsaetze.push({ ...eigene, id: 'zweiter', zeitVon: '13:00', zeitBis: '16:00' } as Assignment);
    try {
      zeichne();
      const da = within(await karteMit(/im Einsatz/)).getByRole('region', { name: 'Im Einsatz' });
      const zeile = within(da).getByText(/Familie Huber/).closest('li')!;
      expect(zeile.querySelectorAll('.start-kreise .lot-avatar')).toHaveLength(1);
      expect(zeile.textContent!.match(new RegExp(eigene.userName!, 'g'))).toHaveLength(1);
    } finally {
      einsaetze.pop();
    }
  });

  // Seit Runde 6 (G11) in Std:Min wie überall; vorher „8,5 von 9 Std“ (mit Komma statt Punkt).
  it('schreibt die Baustellenstunden in Std:Min — und nennt die Baustelle erst ab 90 %', async () => {
    // 8,5 von 9 h = 94 %.
    baustellen[0].estimatedHours = 9;
    zeitenJeBaustelle = [
      { projectNumber: 'B-001', userId: 'm1', userName: 'Anton Berger', art: 'fach', minuten: 510, zuletzt: '2026-06-01' },
    ];
    rolle.wert = 'Projektleiter';
    try {
      zeichne();
      const abschnitt = await screen.findByRole('region', { name: 'Baustellen über oder nahe Budget' });
      expect(within(abschnitt).getByText(/08:30 Std von 09:00 Std/)).toBeInTheDocument();
      // Einmal vorn (schmal), einmal rechts (breit) — die Breite entscheidet per CSS.
      expect(within(abschnitt).getAllByText('94 %').length).toBeGreaterThan(0);
    } finally {
      delete baustellen[0].estimatedHours;
      zeitenJeBaustelle = [];
    }
  });

  /*
    TESTBERICHT 30.09.2026, M33 — eine Krankmeldung verdrängt den Einsatz
    nicht mehr still: „unbesetzt“ steht unter Handlungsbedarf, wer fehlt
    unter Heute.
  */
  it('meldet unbesetzte Einsätze, wenn der Eingeteilte krank ist (M33)', async () => {
    abwesend.wert = [{ userId: 'm1', von: HEUTE, bis: HEUTE, grund: 'Krank', zeiten: null }];
    zeichne();
    const thema = await screen.findByRole('link', { name: /2 Einsätze unbesetzt/ });
    expect(thema).toHaveAttribute('href', `/assignments/tag?datum=${HEUTE}&filter=unbesetzt`);
    expect(thema).toHaveTextContent(/Anton Berger \(Krank\)/);
    const weg = await screen.findByRole('region', { name: 'Abwesend' });
    expect(within(weg).getByText('Anton Berger')).toBeInTheDocument();
  });

  /*
    P-5 (Durchsicht 23.11.2026): kommen die Abwesenheiten nicht, steht in
    „Wer ist wo“ der Satz mit „Erneut versuchen“ statt still
    „niemand fehlt“; „unbesetzt“ wird nicht behauptet. GEGENPROBE (gesehen):
    ohne `abwesenheitUnklar` fehlt der Satz.
  */
  it('sagt es, wenn die Abwesenheiten nicht geladen wurden — und lädt auf Wunsch neu', async () => {
    const { listAbwesendInRange } = await import('@/lib/db/vacations');
    vi.mocked(listAbwesendInRange).mockRejectedValueOnce(new Error('Failed to fetch'));
    abwesend.wert = [{ userId: 'm1', von: HEUTE, bis: HEUTE, grund: 'Krank', zeiten: null }];
    zeichne();
    const karte = (await screen.findByText('Die Abwesenheiten konnte nicht geladen werden.', { exact: false })).closest('section')!;
    expect(karte).toHaveTextContent('Wer ist wo');
    expect(screen.queryByRole('link', { name: /Einsätze unbesetzt/ })).toBeNull();
    await userEvent.click(within(karte).getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByRole('link', { name: /2 Einsätze unbesetzt/ })).toBeInTheDocument();
  });

  /*
    02.10.2026 — die Konten der Belegschaft: eine Lehrzeit, die endet, und
    ein Betrieb, der nur eine Leitung ohne E-Mail hat.
  */
  it('erinnert an das Ende der Lehrzeit und an die einzige Leitung ohne E-Mail', async () => {
    const { listUsers } = await import('@/lib/db/users');
    vi.mocked(listUsers).mockImplementation(async () => [
      monteur,
      { ...monteur, uid: 'l1', id: 'l1', name: 'Lena Lehrling', einstufung: 'lehrling', lehrbeginn: '2023-10-01', lehrzeitMonate: 36 },
      { ...monteur, uid: 'gf', id: 'gf', name: 'Gerda Chefin', role: 'Geschäftsführung', email: 'gerda@benutzer.senklot.invalid' },
    ]);
    try {
      zeichne();
      // Was warten kann, steht einen Tipp entfernt — dann gleich alles (V11).
      await userEvent.click(await screen.findByRole('button', { name: /warten k/ }));
      const lehrzeit = await screen.findByRole('link', { name: /Lehrzeit von Lena Lehrling endet am 30\.09\./ });
      expect(lehrzeit).toHaveAttribute('href', '/user-mgmt/l1');
      const woche = screen.getByRole('region', { name: 'Diese Woche' });
      expect(within(woche).getByRole('link', { name: /Nur ein Leitungskonto, ohne E-Mail/ })).toHaveAttribute('href', '/user-mgmt');
    } finally {
      vi.mocked(listUsers).mockImplementation(async () => [monteur]);
    }
  });

  it('holt die Belegschaft einmal für alle Blöcke (Analyse 09.10.2026, Maßnahme 7)', async () => {
    // Mannschaft, Baustellen und Einstellungen brauchen sie; bisher holte jeder Block sie selbst.
    const { listUsers } = await import('@/lib/db/users');
    vi.mocked(listUsers).mockClear();
    zeichne();
    await screen.findByRole('link', { name: /Aktive Baustellen/ });
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(listUsers).toHaveBeenCalledTimes(1);
  });

  it('Gegenprobe: ohne Lehrling und mit Leitung mit E-Mail — keine solche Zeile', async () => {
    const { listUsers } = await import('@/lib/db/users');
    vi.mocked(listUsers).mockImplementation(async () => [
      monteur,
      { ...monteur, uid: 'gf', id: 'gf', name: 'Gerda Chefin', role: 'Geschäftsführung', email: 'gerda@perl.at' },
    ]);
    try {
      zeichne();
      await screen.findByRole('link', { name: /Aktive Baustellen/ });
      await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
      expect(screen.queryByText(/Lehrzeit/)).toBeNull();
      expect(screen.queryByText(/Leitungskonto/)).toBeNull();
    } finally {
      vi.mocked(listUsers).mockImplementation(async () => [monteur]);
    }
  });

  /*
    ALLES AUF EINMAL (Analyse 10.10.2026): vorher wuchs „Braucht dich heute“ Block
    für Block, und die Kennzahlen kamen nachträglich darüber.
  */
  it('zeigt „Braucht dich heute“ und Kennzahlen erst, wenn alle Blöcke da sind', async () => {
    rolle.wert = 'Geschäftsführung';
    anforderungen.wert = [anforderung({ id: 'e1', isUrgent: true })];
    const { listUnpaidInvoiceKoepfe } = await import('@/lib/db/invoices');
    const offene = zurueckhalten<unknown[]>();
    vi.mocked(listUnpaidInvoiceKoepfe).mockImplementationOnce(offene.antwort as never);
    zeichne();
    await waitFor(() => expect(offene.gefragt).toBe(true));
    // Die Anforderungen sind längst da — gezeigt wird trotzdem noch nichts davon.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Braucht dich/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Eilanforderung/)).not.toBeInTheDocument();
    expect(document.querySelector('[data-geladen="nein"]')).not.toBeNull();

    await act(async () => offene.liefern([]));
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(await karteMit(/Braucht dich heute/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /1 Eilanforderung offen/ })).toBeInTheDocument();
  });

  /*
    DER ZWEITE BESUCH (Stufe 3, `lib/zwischenspeicher.ts`): sofort der letzte
    Stand statt der Platzhalter — und im Hintergrund frisch geholt, der dann
    als Ganzes an seine Stelle tritt.
  */
  it('beim zweiten Besuch steht sofort der letzte Stand da, der frische ersetzt ihn', async () => {
    rolle.wert = 'Geschäftsführung';
    anforderungen.wert = [anforderung({ id: 'e1', isUrgent: true })];
    const erster = zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(await screen.findByRole('link', { name: /1 Eilanforderung offen/ })).toBeInTheDocument();
    erster.unmount();

    // Inzwischen kam eine zweite dazu; die Rechnungen antworten diesmal erst später.
    anforderungen.wert = [anforderung({ id: 'e1', isUrgent: true }), anforderung({ id: 'e2', isUrgent: true })];
    const { listUnpaidInvoiceKoepfe } = await import('@/lib/db/invoices');
    const offene = zurueckhalten<unknown[]>();
    vi.mocked(listUnpaidInvoiceKoepfe).mockImplementationOnce(offene.antwort as never);
    zeichne();
    // Kein Platzhalter: der letzte Stand ist gleich da.
    expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull();
    expect(screen.getByRole('link', { name: /1 Eilanforderung offen/ })).toBeInTheDocument();
    await waitFor(() => expect(offene.gefragt).toBe(true));

    await act(async () => offene.liefern([]));
    expect(await screen.findByRole('link', { name: /2 Eilanforderungen offen/ })).toBeInTheDocument();
  });

  it('fasst nach Themen zusammen und klappt „und N weitere“ an Ort und Stelle auf', async () => {
    rolle.wert = 'Geschäftsführung';
    anforderungen.wert = [
      anforderung({ id: 'e1', isUrgent: true }),
    ];
    baustellenUeberschreibung = Array.from({ length: 3 }, (_, i) => ({
      id: `x${i}`, companyId: 'perl', projectNumber: `X-${i}`, customerName: `Kunde ${i}`, status: 'Aktiv',
      endDate: '2026-09-01',
    })) as Project[];
    zeichne();
    /*
      Erst wenn alle Blöcke da sind: die Karte steht schon vorher und wechselt
      mit den Kennzahlen von einer Spalte in zwei — eine früh gegriffene Karte
      ist dann nicht mehr im Dokument.
    */
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    // Seit V11 heißt die Karte „Braucht dich heute“; geprüft wird dasselbe.
    const karte = await karteMit(/Braucht dich heute/);
    // Die Zahl in Klammern wie in jedem Kartentitel (D12, E86).
    expect(within(karte).getByRole('heading', { name: /^Braucht dich heute \(\d+\)$/ })).toBeInTheDocument();
    expect(within(karte).getByRole('region', { name: 'Dringend' })).toBeInTheDocument();
    expect(within(karte).getByRole('link', { name: /1 Eilanforderung offen/ })).toHaveAttribute('href', '/anforderungen?filter=eil');
  });
});

describe('Startseite — Verwaltung', () => {
  beforeEach(() => {
    rolle.wert = 'Verwaltung';
  });

  it('Eil zuerst, dann die älteste — höchstens drei, der Rest auf der gefilterten Liste', async () => {
    anforderungen.wert = [
      anforderung({ id: 'a', materialName: 'Alt', createdAt: Date.parse('2026-09-01T08:00:00Z') }),
      anforderung({ id: 'b', materialName: 'Neu', createdAt: Date.parse('2026-09-14T08:00:00Z') }),
      anforderung({ id: 'c', materialName: 'Eilig', isUrgent: true, createdAt: Date.parse('2026-09-14T09:00:00Z') }),
      anforderung({ id: 'd', materialName: 'Mittel', createdAt: Date.parse('2026-09-05T08:00:00Z') }),
    ];
    zeichne();
    const abschnitt = await screen.findByRole('region', { name: 'Offene Anforderungen' });
    const titel = within(abschnitt).getAllByRole('listitem').map((li) => li.textContent);
    expect(titel[0]).toMatch(/Eilig/);
    expect(titel[1]).toMatch(/Alt/);
    expect(titel[2]).toMatch(/Mittel/);
    expect(within(abschnitt).getByRole('link', { name: 'und 1 weitere' })).toHaveAttribute('href', '/anforderungen?filter=offen');
  });

  it('bestellt und überfällig: nach dem Liefertermin, rot', async () => {
    anforderungen.wert = [
      anforderung({ id: 'l', status: 'In Bearbeitung', beschaffung: 'einkauf', bestelltAm: Date.parse('2026-09-08T08:00:00Z'), liefertermin: '2026-09-11' }),
    ];
    zeichne();
    const abschnitt = await screen.findByRole('region', { name: 'Bestellt und überfällig' });
    expect(within(abschnitt).getAllByText('4 Tage')[0]).toHaveClass('stand-fehl');
    expect(within(abschnitt).getByText(/Liefertermin 11\.09\./)).toBeInTheDocument();
  });

  it('seit über drei Tagen abholbereit — nach dem Zeitstempel der Datenbank', async () => {
    anforderungen.wert = [
      anforderung({ id: 'x', status: 'Abholbereit', abholbereitSeit: Date.parse('2026-09-10T08:00:00Z') }),
      anforderung({ id: 'y', status: 'Abholbereit', materialName: 'Frisch', abholbereitSeit: Date.parse('2026-09-14T08:00:00Z') }),
    ];
    zeichne();
    const abschnitt = await screen.findByRole('region', { name: 'Seit über 3 Tagen abholbereit' });
    expect(within(abschnitt).getAllByRole('listitem')).toHaveLength(1);
    expect(within(abschnitt).queryByText(/Frisch/)).not.toBeInTheDocument();
  });

  it('nichts zu tun: Leermeldung und Kennzahlen, eigener Tageskontext bleibt erreichbar', async () => {
    // Ohne Eintritt keine fehlenden Tage — sonst stünde „Deine Tage ohne Buchung“ da.
    const eintritt = monteur.appStartDate;
    (monteur as { appStartDate?: string }).appStartDate = undefined;
    try {
      zeichne();
      expect(await screen.findByText('Heute liegt nichts an.')).toBeInTheDocument();
      /*
        NULL ANFORDERUNGEN STEHEN NICHT MEHR DA (E22): „Anforderungen 0“ sagt
        nichts, was „Heute liegt nichts an“ nicht schon sagt. Ohne einen
        Eintrag fällt die ganze Stand-Zeile weg.
      */
      expect(screen.queryByRole('link', { name: /^Anforderungen/ })).toBeNull();
      expect(screen.queryByRole('list', { name: 'Stand' })).toBeNull();
      expect(within(screen.getByRole('complementary', { name: 'Dein Tagesüberblick' })).getByRole('heading', { name: /Dein Einsatz heute/ })).toBeInTheDocument();
    } finally {
      (monteur as { appStartDate?: string }).appStartDate = eintritt;
    }
  });
});

/*
  DIE ABSCHLUSSZEICHNUNG NUR, WENN ALLES DA IST (Illustrationsentwurf
  29.10.2026, Regel 5: kein Erfolgsmotiv bei Ladefehlern). Vorher stand
  „Heute liegt nichts an“ auch dann, wenn ein Block nicht kam — und die
  Warnung darunter widersprach der Überschrift. Ein fehlender Block ist
  keine leere Arbeit.
*/
describe('Startseite — „Heute liegt nichts an“ nur mit allem geladen', () => {
  let eintritt: string | undefined;
  beforeEach(() => {
    rolle.wert = 'Verwaltung';
    // Ohne Eintritt keine fehlenden Tage — sonst stünde „Deine Tage ohne Buchung“ unter „Braucht dich heute“.
    eintritt = monteur.appStartDate;
    (monteur as { appStartDate?: string }).appStartDate = undefined;
  });
  afterEach(() => {
    (monteur as { appStartDate?: string }).appStartDate = eintritt;
  });

  const fertigZeichnung = () => document.querySelector('svg[data-motiv="fertig"]');

  it('nichts zu tun und alles geladen: Überschrift mit Abschlusszeichnung', async () => {
    zeichne();
    const leer = await screen.findByRole('region', { name: 'Heute liegt nichts an' });
    expect(within(leer).getByRole('heading', { name: 'Heute liegt nichts an.' })).toBeInTheDocument();
    expect(leer.querySelector('svg[data-motiv="fertig"]')).not.toBeNull();
    expect(screen.queryByText(/Nicht geladen/)).toBeNull();
  });

  /*
    Gegenprobe (29.10.2026 ausgeführt): mit DashboardView.tsx aus dem Stand
    vor f8efd2c3 steht hier „Heute liegt nichts an“ über der Warnung — rot.
  */
  it('nichts zu tun, aber ein Block fehlt: keine Entwarnung, keine Abschlusszeichnung', async () => {
    scheitert.betrieblich = true;
    zeichne();
    expect(await screen.findByText(/Nicht geladen: Anforderungen und Lager/)).toBeInTheDocument();
    const teil = screen.getByRole('region', { name: 'Nicht vollständig geladen' });
    expect(within(teil).getByRole('heading', { name: 'Aus den geladenen Bereichen steht nichts an.' })).toBeInTheDocument();
    expect(screen.queryByText('Heute liegt nichts an.')).toBeNull();
    expect(fertigZeichnung()).toBeNull();
  });

  it('Gegenprobe: mit Arbeit keine Abschlusszeichnung', async () => {
    anforderungen.wert = [anforderung({ id: 'a' })];
    zeichne();
    await screen.findByRole('region', { name: 'Offene Anforderungen' });
    expect(screen.queryByText('Heute liegt nichts an.')).toBeNull();
    expect(screen.queryByText('Aus den geladenen Bereichen steht nichts an.')).toBeNull();
    expect(fertigZeichnung()).toBeNull();
  });
});

describe('Startseite — was der Monteur heute mitnehmen soll', () => {
  /**
   * Die Rüstliste am Einsatztag. DER HAKEN GILT FÜR DIE MANNSCHAFT, nicht
   * für die Person — deshalb steht der Name dabei.
   */
  beforeEach(() => {
    rolle.wert = 'Mitarbeiter';
    umschalten.mockClear();
    ruestlisten.wert = [
      {
        id: 'perl_2026-09-15_B-001',
        companyId: 'perl',
        date: HEUTE,
        projectNumber: 'B-001',
        uids: ['m1'],
        positionen: [
          { id: 'p1', name: 'Eckventil 1/2', menge: 3, einheit: 'Stk' },
          { id: 'p2', name: 'Mischbatterie', menge: 1 },
        ],
        geladen: { p2: { von: 'Erna Beispiel', am: 1750000000000 } },
      },
    ];
  });

  afterEach(() => {
    ruestlisten.wert = [];
  });

  it('zeigt die Liste am Einsatz, mit Menge und Einheit', async () => {
    zeichne();
    const material = (await screen.findByText('Material')).closest('details')!;
    // Zu, mit dem Stand in der Zeile (V11).
    expect(material.open).toBe(false);
    expect(within(material).getByText(/Eckventil 1\/2/)).toBeInTheDocument();
    expect(within(material).getByText(/3/)).toBeInTheDocument();
    expect(material.querySelector('.ruestliste-stand')).toHaveTextContent('1 von 2 eingeladen');
  });

  it('nennt, WER etwas schon eingeladen hat', async () => {
    zeichne();
    expect(await screen.findByText(/eingeladen von Erna Beispiel/)).toBeInTheDocument();
  });

  it('hakt ab und schreibt genau diese eine Position', async () => {
    zeichne();
    const kaestchen = await screen.findByRole('checkbox', { name: /Eckventil/ });
    expect(kaestchen).not.toBeChecked();
    await userEvent.click(kaestchen);
    expect(kaestchen).toBeChecked();
    await waitFor(() => expect(umschalten).toHaveBeenCalled());
    const [, datum, baustelle, positionId, an] = umschalten.mock.calls[0];
    expect(datum).toBe(HEUTE);
    expect(baustelle).toBe('B-001');
    expect(positionId).toBe('p1');
    expect(an).toBe(true);
  });

  it('eine Zeile mit dem Stand; aufgeklappt steht alles da, ohne zweites „und N weitere“', async () => {
    (ruestlisten.wert[0] as { positionen: unknown[] }).positionen = Array.from({ length: 5 }, (_, i) => ({
      id: `q${i}`, name: `Teil ${i}`, menge: 1,
    }));
    zeichne();
    await screen.findByText('Teil 0');
    expect(document.querySelector('.ruestliste-stand')).toHaveTextContent('0 von 5 eingeladen');
    expect(screen.getByText('Teil 0')).not.toBeVisible();
    await userEvent.click(screen.getByText('Material'));
    for (let i = 0; i < 5; i += 1) expect(screen.getByText(`Teil ${i}`)).toBeVisible();
    expect(screen.queryByRole('button', { name: /weitere/ })).toBeNull();
  });

  it('zeigt an der Baustelle OHNE Liste auch keine', async () => {
    zeichne();
    await screen.findByText('Material');
    expect(screen.getAllByText('Material')).toHaveLength(1);
  });
});

/**
 * Wenn ein Teil der Startseite nicht kommt: kein ewiger Kreisel, und die
 * Seite sagt, welcher Teil fehlt — eine Startseite, die weniger zeigt, sähe
 * sonst aus wie ein ruhiger Tag.
 */
describe('Wenn ein Teil der Startseite nicht kommt', () => {
  it('hört auf zu laden, statt ewig zu kreiseln', async () => {
    scheitert.persoenlich = true;
    zeichne();
    await waitFor(() => expect(screen.queryByText(/Wird geladen/)).not.toBeInTheDocument());
  });

  it('sagt, welcher Teil fehlt', async () => {
    scheitert.persoenlich = true;
    zeichne();
    expect(await screen.findByText(/Nicht geladen: Deine Tage und Einsätze/)).toBeInTheDocument();
  });

  it('lässt nicht den Schluss zu, es stünde nichts an', async () => {
    scheitert.persoenlich = true;
    zeichne();
    await screen.findByText(/Nicht geladen/);
    expect(screen.getByText(/Dort kann trotzdem etwas anstehen/)).toBeInTheDocument();
  });

  it('holt es auf „Erneut versuchen“ an Ort und Stelle nach (D4-T3)', async () => {
    scheitert.persoenlich = true;
    zeichne();
    await screen.findByText(/Nicht geladen/);
    scheitert.persoenlich = false;
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByRole('heading', { name: 'Dein Einsatz heute (2)' })).toBeInTheDocument();
    expect(screen.queryByText(/Nicht geladen/)).not.toBeInTheDocument();
  });

  it('reisst die anderen Blöcke nicht mit', async () => {
    rolle.wert = 'Geschäftsführung';
    scheitert.betrieblich = true;
    zeichne();
    await screen.findByText(/Nicht geladen: Anforderungen und Lager/);
    expect(screen.queryByText(/Baustellen und Einsätze/)).not.toBeInTheDocument();
    // Die Leitungssicht ist trotzdem da.
    expect(await screen.findByRole('link', { name: /Aktive Baustellen/ })).toBeInTheDocument();
  });

  it('räumt die Meldung weg, sobald neu geladen wird', async () => {
    scheitert.persoenlich = true;
    const { rerender } = zeichne();
    await screen.findByText(/Nicht geladen/);
    scheitert.persoenlich = false;
    rolle.wert = 'Geschäftsführung';
    rerender(
      <MemoryRouter>
        <DashboardView />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.queryByText(/Nicht geladen/)).not.toBeInTheDocument());
  });

  it('behauptet beim ersten Zeichnen nicht, es läge nichts an', () => {
    // Bis die Ladeblöcke gezählt sind, lädt die Seite — vorher stand dort kurz „Heute liegt nichts an“.
    zeichne();
    expect(screen.queryByText('Heute liegt nichts an.')).not.toBeInTheDocument();
    expect(document.querySelector('[data-geladen="nein"]')).not.toBeNull();
  });

  it('schweigt, solange alles durchkommt', async () => {
    zeichne();
    await waitFor(() => expect(screen.queryByText(/Wird geladen/)).not.toBeInTheDocument());
    expect(screen.queryByText(/Nicht geladen/)).not.toBeInTheDocument();
  });
});

/*
  GEMELDET: „im Dashboard steht nur der Betrag der offenen Rechnungen ohne
  irgendwelche Quick Links". Jede Summe führt in die passend gefilterte Liste.
*/
describe('Startseite — offene Rechnungen', () => {
  beforeEach(() => {
    rolle.wert = 'Geschäftsführung';
    offeneRechnungen.wert = [
      // Angezahlt und seit Juli fällig: der Rest ist ÜBERFÄLLIG, obwohl der
      // Stand „Teilbezahlt" heisst.
      { id: 'r1', invoiceNumber: 'RE-1', customerName: 'Huber', paymentStatus: 'Teilbezahlt', dueDate: '2026-07-15', totalBrutto: 1200, bezahltBetrag: 400 },
      // Ziel läuft noch.
      { id: 'r2', invoiceNumber: 'RE-2', customerName: 'Meier', paymentStatus: 'Offen', dueDate: '2026-10-01', totalBrutto: 300 },
    ];
  });

  it('zählt den Rest einer angezahlten, fälligen Rechnung als überfällig', async () => {
    zeichne();
    expect(await screen.findByRole('link', { name: /^Überfällig/ })).toHaveTextContent(/€\s800,00/);
    expect(screen.getByRole('link', { name: /^Offen/ })).toHaveTextContent(/€\s300,00/);
  });

  it('führt von jeder Summe in die passend gefilterte Rechnungsliste', async () => {
    zeichne();
    expect(await screen.findByRole('link', { name: /^Überfällig/ })).toHaveAttribute('href', '/invoices?status=%C3%9Cberf%C3%A4llig');
    expect(screen.getByRole('link', { name: /^Offen/ })).toHaveAttribute('href', '/invoices');
  });

  it('nennt die überfälligen Rechnungen als Thema unter „Überfällig“', async () => {
    zeichne();
    const thema = await screen.findByRole('link', { name: /1 Rechnung überfällig/ });
    expect(thema).toHaveTextContent(/62 Tage/);
  });
});

/*
  Prüflauf 25.09.2026, P4-15: eingeteilt werden nicht nur Monteure. „Mein
  Einsatzplan" (/my-schedule, nur Monteure) und „Schein schreiben" (nur wer
  Scheine schreibt) stehen nur da, wo sie hinführen dürfen.
*/
/** Einsätze, die als Zeile dastehen, aufklappen (V11). */
async function weitereOeffnen(wo: HTMLElement) {
  for (const zeile of wo.querySelectorAll('.einsatz-klappzeile[aria-expanded="false"]')) await userEvent.click(zeile);
}

/** Wie viele „Schein schreiben“ da stehen, und wie viele davon gefüllt — eine Stelle für jede Breite (V11). */
async function scheinKnoepfe(wo: HTMLElement) {
  await weitereOeffnen(wo);
  const alle = within(wo).getAllByRole('link', { name: 'Schein schreiben' });
  return { alle: alle.length, gefuellt: alle.filter((l) => /(^| )bg-brand( |$)/.test(l.className)).length };
}

describe('Startseite — Verweise nur, wohin man darf (P4-15)', () => {
  it('zeigt dem Monteur Einsatzplan und Schein', async () => {
    zeichne();
    const karte = await karteMit(/Einsatz heute/);
    expect(within(karte).getByRole('link', { name: 'Mein Plan' })).toHaveAttribute('href', '/my-schedule');
    expect(await scheinKnoepfe(karte)).toEqual({ alle: 2, gefuellt: 1 });
  });

  it.each(['Verwaltung', 'Buchhaltung'])('zeigt %s beides nicht', async (r) => {
    rolle.wert = r;
    zeichne();
    const karte = await karteMit('Dein Einsatz heute');
    expect(within(karte).queryByRole('link', { name: 'Mein Plan' })).not.toBeInTheDocument();
    expect(within(karte).queryByRole('link', { name: 'Schein schreiben' })).not.toBeInTheDocument();
    await weitereOeffnen(karte);
    expect(within(karte).queryByRole('link', { name: 'Schein schreiben' })).not.toBeInTheDocument();
    // Zeit buchen darf jede Rolle.
    expect(within(karte).getByRole('link', { name: /Wie zuletzt buchen/ })).toBeInTheDocument();
    expect(within(karte).getByRole('link', { name: 'Zeit erfassen' })).toBeInTheDocument();
  });

  it('zeigt dem Projektleiter den Schein, aber nicht den Einsatzplan der Monteure', async () => {
    rolle.wert = 'Projektleiter';
    zeichne();
    const karte = await karteMit('Dein Einsatz heute');
    expect(within(karte).queryByRole('link', { name: 'Mein Plan' })).not.toBeInTheDocument();
    // Seine eigenen Einsätze stehen nur als Zeilen neben der Arbeit.
    expect(await scheinKnoepfe(karte)).toEqual({ alle: 2, gefuellt: 0 });
  });
});

describe('Startseite — Termine heute (Plan 10.4)', () => {
  const termin = (id: string, teilnehmer: string[]): Termin => ({
    id, companyId: 'perl', art: 'Besichtigung', datum: HEUTE, zeitVon: '14:00', zeitBis: '15:00',
    projectNumber: 'B-001', customerId: null, teilnehmer, notiz: 'Schlüssel beim Nachbarn',
    ortName: 'Familie Huber', ortAdresse: 'Hauptstraße 12, 2700 Wiener Neustadt',
  });

  it('wer teilnimmt, sieht seinen Termin unter Heute', async () => {
    termine.wert = [termin('t1', ['m1'])];
    zeichne();
    // Erst wenn alles geladen ist: davor ordnet die Seite ihre Spalten noch um.
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    const karte = await karteMit('Deine Termine heute');
    expect(within(karte).getByText('Besichtigung · 14:00–15:00')).toBeInTheDocument();
    expect(within(karte).getByText('Familie Huber · B-001')).toBeInTheDocument();
    expect(within(karte).getByRole('link', { name: /Hauptstraße 12/ })).toBeInTheDocument();
    expect(within(karte).getByText('Schlüssel beim Nachbarn')).toBeInTheDocument();
  });

  it('Gegenprobe: ein Termin ohne mich steht nicht da — auch wenn die Datenbank ihn der Leitung gibt', async () => {
    rolle.wert = 'Projektleiter';
    termine.wert = [termin('t2', ['m2'])];
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByText('Deine Termine heute')).toBeNull();
  });
});

describe('Startseite — Lehrling unter 18 (Runde 3, M2)', () => {
  it('nennt die eigenen Überschreitungen leise unter „Braucht dich heute“', async () => {
    // Am 01.09. 07:00–16:00 mit 30 Min. Pause: 8:30 Std. — für Jugendliche zu viel.
    geburt.wert = '2010-03-15';
    zeichne();
    const karte = await karteMit('Grenzen für Jugendliche');
    expect(within(karte).getByText(/8:30 Std\. am 01\.09\. — höchstens 8 Std\./)).toBeInTheDocument();
    expect(within(karte).getAllByText('über der Grenze').length).toBeGreaterThan(0);
  });

  it('Gegenprobe: erwachsen — kein Abschnitt', async () => {
    geburt.wert = '1990-01-01';
    zeichne();
    await screen.findByText('Tage ohne Buchung');
    expect(screen.queryByText('Grenzen für Jugendliche')).not.toBeInTheDocument();
  });
});

/*
  NACH DEM ALTER, NICHT NACH DER ROLLE (A8, 24.10.2026): ein Lehrling im Büro
  sieht seine Überschreitungen ebenso wie ein Monteur.
*/
describe('Startseite — Bürolehrling unter 18', () => {
  it('in der Verwaltung: derselbe leise Abschnitt', async () => {
    rolle.wert = 'Verwaltung';
    geburt.wert = '2010-03-15';
    zeichne();
    const karte = await karteMit('Grenzen für Jugendliche');
    expect(within(karte).getByText(/8:30 Std\. am 01\.09\. — höchstens 8 Std\./)).toBeInTheDocument();
  });

  it('Gegenprobe: erwachsen in der Verwaltung — kein Abschnitt', async () => {
    rolle.wert = 'Verwaltung';
    geburt.wert = '1990-01-01';
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByText('Grenzen für Jugendliche')).not.toBeInTheDocument();
  });
});

function BuchungsZiel() {
  return <output data-testid="buchungsziel">{JSON.stringify(useLocation().state)}</output>;
}

/** Die neue Ordnung darf dieselben Aufgaben und Einstiege nicht duplizieren oder verbergen. */
describe('Startseite — Lot mit Tageskontext', () => {
  it('Termine stehen neben der Arbeit, die Mannschaft über die volle Breite darunter (V11)', async () => {
    rolle.wert = 'Geschäftsführung';
    termine.wert = [{
      id: 't-kontext', companyId: 'perl', art: 'Besichtigung', datum: HEUTE,
      zeitVon: '14:00', zeitBis: '15:00', projectNumber: 'B-001', customerId: null,
      teilnehmer: ['m1'], notiz: 'Schlüssel beim Nachbarn',
      ortName: 'Familie Huber', ortAdresse: 'Hauptstraße 12, 2700 Wiener Neustadt',
    }];
    zeichne();
    const kontext = await screen.findByRole('complementary', { name: 'Dein Tagesüberblick' });
    expect(within(kontext).getByRole('heading', { name: /Deine Termine heute/ })).toBeInTheDocument();
    const mannschaft = screen.getByRole('region', { name: 'Im Einsatz' });
    expect(kontext).not.toContainElement(mannschaft);
    expect(mannschaft.closest('.start-rahmen')).toBeNull();
    expect(kontext.compareDocumentPosition(mannschaft) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(kontext).queryByRole('heading', { name: /Braucht dich/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Heute$/);
    expect(screen.getByText(/Dienstag, 15. September/)).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: 'Im Einsatz' })).toHaveLength(1);
  });

  it('stellt beim Monteur den eigenen Einsatz vor die Nachträge und die Kennzahlen danach', async () => {
    zeichne();
    const einsatz = await karteMit(/Einsatz heute/);
    const nachtragen = await screen.findByRole('heading', { name: /Braucht dich/ });
    const saldo = screen.getByRole('link', { name: /Saldo/ });
    expect(einsatz.compareDocumentPosition(nachtragen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nachtragen.compareDocumentPosition(saldo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(einsatz.closest('aside')).toBeNull();
    // Daneben steht nur der Stand, kein zweites Mal der Einsatz.
    const kontext = screen.getByRole('complementary', { name: 'Dein Tagesüberblick' });
    expect(kontext).toContainElement(saldo);
    expect(within(kontext).queryByRole('heading', { name: /Einsatz heute/ })).toBeNull();
    expect(within(einsatz).getByRole('link', { name: /Wie zuletzt buchen/ })).toHaveAttribute('href', '/time');
    expect(await scheinKnoepfe(einsatz)).toEqual({ alle: 2, gefuellt: 1 });
  });

  /*
    U3 (Durchsicht 15.11.2026): der Weg zur Zeit steht am Einsatz, nicht
    zusätzlich schwebend im Seitenkopf. Gegenprobe: mit dem alten Kopf stand
    „Zeit erfassen“ dort (rot).
  */
  it('U3: kein „Zeit erfassen“ im Seitenkopf, wo „Dein Einsatz heute“ den Weg trägt — je Einsatz genau einer', async () => {
    const klick = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<MemoryRouter><DashboardView /><BuchungsZiel /></MemoryRouter>);
    await screen.findByText(/Einsatz heute/);
    const kopf = document.querySelector('.seitenkopf') as HTMLElement;
    expect(within(kopf).queryByRole('link', { name: 'Zeit erfassen' })).toBeNull();
    // Der zweite Einsatz behält seinen eigenen Zeit-Einstieg; „Wie zuletzt“ bleibt am ersten.
    const danach = screen.getByRole('region', { name: 'Danach' });
    await weitereOeffnen(danach);
    expect(within(danach).getAllByRole('link', { name: /Zeit erfassen|Wie zuletzt/ })).toHaveLength(1);
    await klick.click(within(danach).getByRole('link', { name: 'Zeit erfassen' }));
    const ziel = JSON.parse(screen.getByTestId('buchungsziel').textContent!);
    expect(ziel.startTime).toBeUndefined();
    expect(ziel.endTime).toBeUndefined();
  });
});

/*
  ÜBER DEN ANNAHME-LINK ANGENOMMEN (M02a): die Führung sieht es auf der
  Startseite, bis jemand das Angebot öffnet (höchstens sieben Tage — das
  filtert der Server). Geschäftsführung: ein Thema unter „Heute“;
  Projektleitung: eine Zeile je Angebot. Andere Rollen laden es gar nicht.
*/
describe('Startseite — über den Annahme-Link angenommen (M02a)', () => {
  const EINS = {
    link: 'l1', angebot: 'q1', nummer: 'AN-2026-0042', kunde: 'Familie Huber', baustelle: 'B-2026-0007',
    baustelleId: 'p7', angenommenAm: new Date(2026, 8, 14, 9, 30).getTime(), name: 'Maria Huber',
  };
  const ZWEI = { ...EINS, link: 'l2', angebot: 'q2', nummer: 'AN-2026-0043', kunde: 'Gemeinde Neudorf', angenommenAm: new Date(2026, 8, 12, 9, 30).getTime() };

  it('Geschäftsführung: ein Thema „Über Link angenommen“ — eines führt zum Angebot', async () => {
    rolle.wert = 'Geschäftsführung';
    ueberLink.wert = [EINS];
    zeichne();
    const zeile = await screen.findByRole('link', { name: /Über Link angenommen: 1 Angebot/ });
    expect(zeile).toHaveAttribute('href', '/quotes/q1');
    expect(zeile).toHaveTextContent('AN-2026-0042 · von Maria Huber am 14.09. · Baustelle B-2026-0007');
    expect(within(await screen.findByRole('region', { name: 'Heute' })).getByText(/Über Link angenommen/)).toBeInTheDocument();
  });

  it('mehrere: seit wann und für wen — zur Angebotsliste', async () => {
    rolle.wert = 'Geschäftsführung';
    ueberLink.wert = [EINS, ZWEI];
    zeichne();
    const zeile = await screen.findByRole('link', { name: /Über Link angenommen: 2 Angebote/ });
    expect(zeile).toHaveAttribute('href', '/quotes');
    expect(zeile).toHaveTextContent('seit 12.09. · Familie Huber, Gemeinde Neudorf');
  });

  it('Projektleitung: eine Zeile je Angebot, mit Baustelle', async () => {
    rolle.wert = 'Projektleiter';
    ueberLink.wert = [EINS, ZWEI];
    zeichne();
    const abschnitt = await screen.findByRole('region', { name: 'Über Link angenommen' });
    const zeilen = within(abschnitt).getAllByRole('link');
    expect(zeilen.map((z) => z.getAttribute('href'))).toEqual(['/quotes/q1', '/quotes/q2']);
    expect(zeilen[0]).toHaveTextContent('AN-2026-0042 · Familie Huber');
  });

  it('Gegenprobe: ohne Annahme kein Hinweis — und Buchhaltung und Monteur fragen gar nicht', async () => {
    const { listUeberLinkAngenommen } = await import('@/lib/db/angebotLinks');
    rolle.wert = 'Geschäftsführung';
    const r = zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByText(/Über Link angenommen/)).toBeNull();
    r.unmount();
    vi.mocked(listUeberLinkAngenommen).mockClear();
    for (const andere of ['Buchhaltung', 'Mitarbeiter']) {
      rolle.wert = andere;
      ueberLink.wert = [EINS];
      const z = zeichne();
      await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
      expect(screen.queryByText(/Über Link angenommen/)).toBeNull();
      z.unmount();
    }
    expect(listUeberLinkAngenommen).not.toHaveBeenCalled();
  });
});

/*
  VOM KUNDEN WIDERRUFEN (§ 13a FAGG, K-4): bis die Führung die Annahme
  zurücknimmt — Geschäftsführung als Thema unter „Heute“, Projektleitung und
  Buchhaltung als Abschnitt. Gegenprobe (gesehen): vor dem Paket lud die
  Startseite keine Widerrufe — die Fälle hier waren rot.
*/
describe('Startseite — vom Kunden widerrufen (K-4)', () => {
  const W = {
    link: 'l9', angebot: 'q9', nummer: 'AN-2026-0050', kunde: 'Familie Berger', baustelle: 'B-2026-0011', baustelleId: 'p11',
    widerrufenAm: new Date(2026, 10, 8, 10, 30).getTime(), name: 'Eva Berger',
  };

  it('Geschäftsführung: ein Thema unter „Heute“, zum Angebot', async () => {
    rolle.wert = 'Geschäftsführung';
    widerrufe.wert = [W];
    zeichne();
    const zeile = await screen.findByRole('link', { name: /Vom Kunden widerrufen: 1 Angebot/ });
    expect(zeile).toHaveAttribute('href', '/quotes/q9');
    expect(zeile).toHaveTextContent('AN-2026-0050 · von Eva Berger am 08.11. · Baustelle B-2026-0011 steht noch');
    widerrufe.wert = [];
  });

  it('Projektleitung und Buchhaltung: eine Zeile je Angebot — „Annahme zurücknehmen“', async () => {
    for (const r of ['Projektleiter', 'Buchhaltung']) {
      rolle.wert = r;
      widerrufe.wert = [W];
      const z = zeichne();
      const abschnitt = await screen.findByRole('region', { name: 'Vom Kunden widerrufen' });
      const [zeile] = within(abschnitt).getAllByRole('link');
      expect(zeile).toHaveAttribute('href', '/quotes/q9');
      expect(zeile).toHaveTextContent('Annahme zurücknehmen');
      z.unmount();
    }
    widerrufe.wert = [];
  });
});

/*
  ANGEBOTE NACHFASSEN (A-16): abgelaufene und bald ablaufende Bindefristen,
  liegen gebliebene Entwürfe. Heute ist der 15.09.2026.
  Gegenprobe (gesehen): ohne das Thema fragt die Startseite nicht — rot.
*/
describe('Startseite — Angebote nachfassen (A-16)', () => {
  const leer = { anzahl: 0, zeilen: [] };
  const z = (id: string, kunde: string, seit: string) => ({ id, nummer: `AN-2026-00${id.slice(1)}`, kunde, seit });
  const ALLES = {
    abgelaufen: { anzahl: 5, zeilen: [z('q11', 'Familie Huber', '2026-09-03'), z('q12', 'Gemeinde Neudorf', '2026-09-10'), z('q13', 'Familie Berger', '2026-09-14')] },
    bald: { anzahl: 1, zeilen: [z('q21', 'Gasthof Post', '2026-09-15')] },
    entwurf: { anzahl: 2, zeilen: [z('q31', 'Familie Wolf', '2026-08-30'), z('q32', 'Bäckerei Stein', '2026-09-01')] },
  };

  it('Projektleitung: je Gruppe eine Zeile mit der Zahl und den ältesten drei — eines öffnet sich gleich, mehrere führen zu ihrer Gruppe', async () => {
    rolle.wert = 'Projektleiter';
    angeboteOffen.wert = ALLES;
    zeichne();
    const zeilen = within(await screen.findByRole('region', { name: 'Angebote nachfassen' })).getAllByRole('link');
    expect(zeilen.map((x) => x.getAttribute('href'))).toEqual(['/quotes?gruppe=nachfassen', '/quotes/q21', '/quotes?gruppe=arbeit']);
    expect(zeilen[0]).toHaveTextContent('5 Angebote abgelaufen');
    expect(zeilen[0]).toHaveTextContent('Familie Huber, Gemeinde Neudorf, Familie Berger und 2 weitere');
    expect(zeilen[0]).toHaveTextContent('seit 12 Tagen');
    expect(zeilen[1]).toHaveTextContent('1 Angebot läuft bald ab');
    expect(zeilen[1]).toHaveTextContent('AN-2026-0021 · Gasthof Post');
    expect(zeilen[1]).toHaveTextContent('nur noch heute');
    expect(zeilen[2]).toHaveTextContent('2 Entwürfe liegen seit über 7 Tagen');
    const { angeboteOffenStand } = await import('@/lib/db/angebotLinks');
    expect(angeboteOffenStand).toHaveBeenCalledWith('2026-09-15', 3);
  });

  it.each(['Geschäftsführung', 'Administrator'])('%s: ein Thema unter „Diese Woche“ — mit den Zahlen, oder genau, wenn es nur eine Gruppe ist', async (r) => {
    rolle.wert = r;
    angeboteOffen.wert = ALLES;
    const eins = zeichne();
    // Was warten kann, steht einen Tipp entfernt, solange etwas dringend ist (V11).
    const aufklappen = async () => fireEvent.click(await screen.findByRole('button', { name: /warten k/ }));
    await aufklappen();
    const zeile = await screen.findByRole('link', { name: /8 Angebote nachfassen/ });
    expect(zeile).toHaveAttribute('href', '/quotes');
    expect(zeile).toHaveTextContent('5 abgelaufen, 1 läuft bald ab, 2 alte Entwürfe');
    eins.unmount();
    angeboteOffen.wert = { abgelaufen: leer, bald: leer, entwurf: ALLES.entwurf };
    zeichne();
    await aufklappen();
    expect(await screen.findByRole('link', { name: /2 Entwürfe liegen seit über 7 Tagen/ })).toHaveAttribute('href', '/quotes?gruppe=arbeit');
  });

  it('gleich geblieben: ohne offenes Angebot steht nichts da; Büro, Monteur und Support fragen nicht, ohne das Modul fragt niemand', async () => {
    const { angeboteOffenStand } = await import('@/lib/db/angebotLinks');
    const fertig = () => waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    rolle.wert = 'Projektleiter';
    angeboteOffen.wert = { abgelaufen: leer, bald: leer, entwurf: leer };
    const ohne = zeichne();
    await fertig();
    expect(screen.queryByText('Angebote nachfassen')).toBeNull();
    ohne.unmount();
    vi.mocked(angeboteOffenStand).mockClear();
    angeboteOffen.wert = ALLES;
    const fragtNicht = async () => {
      const s = zeichne();
      await fertig();
      expect(screen.queryByText(/Angebote nachfassen/)).toBeNull();
      s.unmount();
    };
    for (const r of ['Verwaltung', 'Buchhaltung', 'Mitarbeiter']) {
      rolle.wert = r;
      await fragtNicht();
    }
    rolle.wert = 'Geschäftsführung';
    const betrieb = authWert.company;
    const wert = authWert as { einblick?: unknown };
    try {
      authWert.company = { ...betrieb, modules: { angebote: false } };
      await fragtNicht();
      authWert.company = betrieb;
      wert.einblick = { stufe: 'mitarbeiten' };
      await fragtNicht();
    } finally {
      authWert.company = betrieb;
      delete wert.einblick;
    }
    expect(angeboteOffenStand).not.toHaveBeenCalled();
  });
});

/*
  OFFENE AUFTRAGSEINGÄNGE (M02b): das Büro sieht, wie viele offen sind und
  wie viele davon dringend oder ein Notfall — Verwaltung, Buchhaltung und
  Projektleitung als Abschnitt, Geschäftsführung und Administration als
  Thema. Der Monteur fragt gar nicht; mit abgeschalteter Unterfähigkeit
  niemand.
*/
describe('Startseite — offene Auftragseingänge (M02b)', () => {
  it.each(['Verwaltung', 'Buchhaltung', 'Projektleiter'])('%s: ein Abschnitt mit Anzahl und Dringlichkeit, zum Auftragseingang', async (r) => {
    rolle.wert = r;
    eingaenge.wert = { offen: 4, dringend: 2, notfall: 1 };
    zeichne();
    const abschnitt = await screen.findByRole('region', { name: 'Auftragseingang' });
    const zeile = within(abschnitt).getByRole('link', { name: /4 offene Eingänge/ });
    expect(zeile).toHaveAttribute('href', '/eingaenge');
    expect(zeile).toHaveTextContent('1 Notfall');
    expect(zeile).toHaveTextContent('2 dringend');
    expect(zeile.textContent).not.toContain('davon');
  });

  it('Geschäftsführung: ein Thema unter „Heute“, wenn etwas dringend ist — sonst „Diese Woche“', async () => {
    rolle.wert = 'Geschäftsführung';
    eingaenge.wert = { offen: 1, dringend: 1, notfall: 0 };
    const r = zeichne();
    const heute = await screen.findByRole('region', { name: 'Heute' });
    expect(within(heute).getByRole('link', { name: /1 offener Eingang/ })).toHaveAttribute('href', '/eingaenge');
    r.unmount();
    eingaenge.wert = { offen: 3, dringend: 0, notfall: 0 };
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    const warten = screen.queryByRole('button', { name: /warten k/ });
    if (warten) await userEvent.click(warten);
    const woche = await screen.findByRole('region', { name: 'Diese Woche' });
    expect(within(woche).getByRole('link', { name: /3 offene Eingänge/ })).toHaveTextContent('keiner dringend');
  });

  it('Gegenprobe: ohne offene kein Hinweis; der Monteur und ein Betrieb ohne Auftragseingang fragen gar nicht', async () => {
    const { zaehleOffeneEingaenge } = await import('@/lib/db/auftragseingaenge');
    rolle.wert = 'Verwaltung';
    const r = zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByRole('region', { name: 'Auftragseingang' })).toBeNull();
    r.unmount();
    vi.mocked(zaehleOffeneEingaenge).mockClear();
    eingaenge.wert = { offen: 5, dringend: 5, notfall: 0 };
    rolle.wert = 'Mitarbeiter';
    const m = zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    m.unmount();
    rolle.wert = 'Verwaltung';
    authWert.company = { id: 'perl', name: 'Perl Installationen', modules: { 'baustellen.auftragseingang': false } };
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByText(/offene Eingänge/)).toBeNull();
    expect(zaehleOffeneEingaenge).not.toHaveBeenCalled();
  });
});

/*
 * DIE STARTSEITE SELBST EINRICHTEN (E68, 09.11.2026): die Zahlen oben wählen
 * und ordnen, Bereiche und Themen ausblenden — Ausgeblendetes steht nicht
 * still weg. Ohne Wahl gilt die Vorgabe der Rolle (alle Prüfungen oben).
 * Gegenprobe: ohne die Wahl im Aufbau, ohne „Ausgeblendet“ oder ohne den
 * Bereichsschalter ist je eine Prüfung rot.
 */
describe('Startseite — selbst eingerichtet', () => {
  beforeEach(async () => {
    const { abfrageSpeicher } = await import('@/lib/zwischenspeicher');
    abfrageSpeicher.removeQueries({ queryKey: ['startseite-wahl'] });
  });

  it('die gewählten Zahlen in ihrer Folge — Resturlaub vor Saldo', async () => {
    startWahl.wert = { kennzahlen: ['urlaub', 'saldo'] };
    zeichne();
    const urlaub = await screen.findByRole('link', { name: /^Resturlaub/ });
    const saldo = screen.getByRole('link', { name: /^Saldo/ });
    expect(urlaub.compareDocumentPosition(saldo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('mit eigener Wahl wird nur einmal geladen — nicht erst für die Vorgabe und dann noch einmal', async () => {
    const { listOwnOpenOrders } = await import('@/lib/db/materialOrders');
    vi.mocked(listOwnOpenOrders).mockClear();
    startWahl.wert = { kennzahlen: ['urlaub'] };
    zeichne();
    await screen.findByRole('link', { name: /^Resturlaub/ });
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(vi.mocked(listOwnOpenOrders)).toHaveBeenCalledTimes(1);
  });

  it('nur die gewählte Zahl — die andere der Vorgabe fehlt', async () => {
    startWahl.wert = { kennzahlen: ['urlaub'] };
    zeichne();
    await screen.findByRole('link', { name: /^Resturlaub/ });
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByRole('link', { name: /^Saldo/ })).not.toBeInTheDocument();
  });

  it('eine Zahl, die die Rolle nicht sehen darf, erscheint nie — auch wenn sie gewählt ist', async () => {
    startWahl.wert = { kennzahlen: ['offen', 'baustellen'] };
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    await screen.findByText('Tage ohne Buchung');
    expect(screen.queryByRole('link', { name: /Aktive Baustellen|^Offen/ })).not.toBeInTheDocument();
  });

  it('ein ausgeblendetes Thema steht nicht still weg: die Zahl steht da, ein Tipp zeigt es', async () => {
    rolle.wert = 'Geschäftsführung';
    anforderungen.wert = [anforderung({ id: 'e1', isUrgent: true })];
    startWahl.wert = { aus: ['eil'] };
    const klick = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeichne();
    const knopf = await screen.findByRole('button', { name: /Ausgeblendet: 1 Thema · anzeigen/ });
    expect(screen.queryByRole('link', { name: /1 Eilanforderung offen/ })).not.toBeInTheDocument();
    await klick.click(knopf);
    expect(await screen.findByRole('link', { name: /1 Eilanforderung offen/ })).toBeInTheDocument();
    expect(knopf).toHaveAttribute('aria-expanded', 'true');
  });

  it('der Tagesüberblick lässt sich ausblenden — „Zeit erfassen“ im Kopf bleibt', async () => {
    startWahl.wert = { aus: ['bereich-tag'] };
    zeichne();
    await screen.findByText('Tage ohne Buchung');
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByText(/Einsatz heute/)).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Dein Tagesüberblick' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zeit erfassen' })).toBeInTheDocument();
  });

  it('„Startseite anpassen“: Zahl abwählen, speichern — und die Vorgabe wiederherstellen', async () => {
    const klick = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeichne();
    await screen.findByRole('link', { name: /^Saldo/ });
    await klick.click(handlung({ name: 'Weitere Aktionen für Startseite' }));
    await klick.click(await screen.findByRole('menuitem', { name: 'Startseite anpassen …' }));
    const bogen = await screen.findByRole('dialog', { name: 'Startseite anpassen' });
    // Angeboten wird nur, was der Monteur sehen darf.
    expect(within(bogen).queryByLabelText('Offene Rechnungen')).not.toBeInTheDocument();
    await klick.click(within(bogen).getByLabelText('Saldo'));
    await klick.click(within(bogen).getByLabelText('Material abholbereit'));
    await klick.click(handlung({ name: 'Speichern' }, bogen));
    await waitFor(() => expect(wahlGespeichert).toHaveBeenCalledWith({ kennzahlen: ['urlaub'], aus: ['abholbereit'] }));

    await klick.click(handlung({ name: 'Weitere Aktionen für Startseite' }));
    await klick.click(await screen.findByRole('menuitem', { name: 'Startseite anpassen …' }));
    await klick.click(handlung({ name: 'Vorgabe wiederherstellen' }, await screen.findByRole('dialog', { name: 'Startseite anpassen' })));
    await waitFor(() => expect(wahlGespeichert).toHaveBeenLastCalledWith({}));
  });

  it('gleich geblieben: wer nichts ändert, speichert die Vorgabe nicht fest', async () => {
    const klick = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeichne();
    await screen.findByRole('link', { name: /^Saldo/ });
    await klick.click(handlung({ name: 'Weitere Aktionen für Startseite' }));
    await klick.click(await screen.findByRole('menuitem', { name: 'Startseite anpassen …' }));
    await klick.click(handlung({ name: 'Speichern' }, await screen.findByRole('dialog', { name: 'Startseite anpassen' })));
    await waitFor(() => expect(wahlGespeichert).toHaveBeenCalledWith({}));
  });

  it('höchstens vier Zahlen: ist die Wahl voll, lässt sich keine fünfte ankreuzen', async () => {
    rolle.wert = 'Geschäftsführung';
    const klick = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    await klick.click(handlung({ name: 'Weitere Aktionen für Startseite' }));
    await klick.click(await screen.findByRole('menuitem', { name: 'Startseite anpassen …' }));
    const bogen = await screen.findByRole('dialog', { name: 'Startseite anpassen' });
    // Vorgabe der Leitung: Offen, Überfällig, Aktive Baustellen — eine vierte geht noch.
    await klick.click(within(bogen).getByLabelText('Bezahlt im Monat'));
    expect(within(bogen).getByLabelText('Auslastung der Woche')).toBeDisabled();
    // Die Folge: „Bezahlt im Monat“ nach vorn.
    await klick.click(handlung({ name: 'Bezahlt im Monat nach vorn' }, bogen));
    await klick.click(handlung({ name: 'Speichern' }, bogen));
    await waitFor(() => expect(wahlGespeichert).toHaveBeenCalledWith({ kennzahlen: ['offen', 'ueberfaellig', 'bezahlt', 'baustellen'] }));
  });
});


/*
  PRÜFBERICHT 09.11.2026: eingetragene Urlaubsgenehmiger außerhalb von
  Büro und Spitze sahen offene Anträge nie, und offene Korrekturanträge
  standen gar nicht auf der Startseite. Gegenprobe: gegen den Stand davor rot.
*/
describe('Startseite — wer entscheidet, sieht es', () => {
  const offenerAntrag = {
    id: 'v1', companyId: 'perl', userId: 'm2', userName: 'Max Muster', von: '2026-10-05', bis: '2026-10-09', tage: 5, status: 'Beantragt',
  };

  it('ein Monteur, der Urlaub genehmigt, sieht die offenen Anträge', async () => {
    const vacations = await import('@/lib/db/vacations');
    vi.mocked(vacations.listOpenVacations).mockResolvedValue([offenerAntrag] as never);
    authWert.company = { id: 'perl', name: 'Perl Installationen', vacationApprovers: ['m1'] } as typeof authWert.company;
    zeichne();
    const karte = await karteMit('Urlaubsanträge');
    expect(within(karte).getByText('Max Muster')).toBeInTheDocument();
    vi.mocked(vacations.listOpenVacations).mockResolvedValue([]);
  });

  it('Gegenprobe: ohne Eintrag als Genehmiger keine Anträge — und nicht einmal gefragt', async () => {
    const vacations = await import('@/lib/db/vacations');
    vi.mocked(vacations.listOpenVacations).mockClear();
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(screen.queryByText('Urlaubsanträge')).toBeNull();
    expect(vacations.listOpenVacations).not.toHaveBeenCalled();
  });

  it('die Buchhaltung sieht offene Korrekturanträge, wenn der Schalter an ist — der Antrag öffnet sich direkt', async () => {
    const korrekturen = await import('@/lib/db/zeitkorrekturen');
    vi.mocked(korrekturen.zeitkorrekturenLaden).mockResolvedValue([{
      id: 'k1', companyId: 'perl', userId: 'm1', eintragId: 'e1', datum: '2026-09-01', stand: 'offen',
      wunsch: 'Ende 16 Uhr', vorher: { user_name: 'Anton Berger' }, angelegtAm: Date.parse('2026-09-14T08:00:00Z'),
    }]);
    rolle.wert = 'Buchhaltung';
    authWert.company = { id: 'perl', name: 'Perl Installationen', modules: { 'zeiterfassung.korrekturantraege': true } };
    zeichne();
    const karte = await karteMit('Korrekturanträge');
    expect(within(karte).getByRole('link', { name: /Anton Berger/ })).toHaveAttribute('href', '/time?korrektur=k1');
    vi.mocked(korrekturen.zeitkorrekturenLaden).mockResolvedValue([]);
  });

  it('Gegenprobe: mit ausgeschaltetem Schalter wird nicht gefragt', async () => {
    const korrekturen = await import('@/lib/db/zeitkorrekturen');
    vi.mocked(korrekturen.zeitkorrekturenLaden).mockClear();
    rolle.wert = 'Buchhaltung';
    zeichne();
    await waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());
    expect(korrekturen.zeitkorrekturenLaden).not.toHaveBeenCalled();
    expect(screen.queryByText('Korrekturanträge')).toBeNull();
  });
});

/*
  SCHEINE MIT STUNDEN OHNE BUCHUNG (P-9, Durchsicht 23.11.2026). Gegenprobe:
  mit dem Stand davor fragt die Startseite nicht danach, und die Zeile fehlt.
*/
describe('Startseite — Scheine mit Stunden ohne Buchung (P-9)', () => {
  beforeEach(() => {
    ohneBuchungGefragt.mockReset().mockResolvedValue({ anzahl: 3, minuten: 750, zuJung: 0, seite: [] });
  });
  afterEach(() => {
    ohneBuchungGefragt.mockReset().mockResolvedValue({ anzahl: 0, minuten: 0, zuJung: 0, seite: [] });
  });
  const fertig = () => waitFor(() => expect(document.querySelector('[data-geladen="ja"]')).not.toBeNull());

  it.each(['Buchhaltung', 'Geschäftsführung', 'Administrator'] as const)('%s: eine Zeile, die auf die gefilterte Scheinliste führt', async (r) => {
    rolle.wert = r;
    zeichne();
    await fertig();
    // Bei der Leitung stehen Themen dieser Woche hinter „2 weitere, die warten können“, solange etwas dringend ist.
    for (const mehr of screen.queryAllByRole('button', { name: /\d+ weitere/ })) await userEvent.click(mehr);
    expect(await screen.findByRole('link', { name: /3 Scheine mit Stunden ohne Buchung/ })).toHaveAttribute('href', '/worksheets?filter=ohne-buchung');
    expect(ohneBuchungGefragt.mock.calls).toEqual([[HEUTE, 0, 0]]);
  });

  it.each(['Mitarbeiter', 'Projektleiter', 'Verwaltung'] as const)('Gegenprobe: %s wird nicht gefragt — die Datenbank wiese ab', async (r) => {
    rolle.wert = r;
    zeichne();
    await fertig();
    expect(ohneBuchungGefragt).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ohne Scheine, ohne Zeiterfassung und im Einblick des Supports keine Frage', async () => {
    rolle.wert = 'Geschäftsführung';
    for (const modules of [{ scheine: false }, { zeiterfassung: false }] as Record<string, boolean>[]) {
      authWert.company = { id: 'perl', name: 'Perl Installationen', modules };
      const { unmount } = zeichne();
      await fertig();
      unmount();
    }
    authWert.company = { id: 'perl', name: 'Perl Installationen' };
    const wert = authWert as { einblick?: unknown };
    wert.einblick = { stufe: 'mitarbeiten' };
    try {
      zeichne();
      await fertig();
    } finally {
      delete wert.einblick;
    }
    expect(ohneBuchungGefragt).not.toHaveBeenCalled();
  });
});

/*
  START AM HANDY (D7, E90). Mit Start/Stopp ist der Timer der Weg zur Zeit:
  „Zeit erfassen“ trägt die Klasse, die ihn am Handy ausblendet, die Karte
  „Arbeitstag“ dafür „Zeit von Hand eintragen“, und der erste Einsatz zeigt
  seinen Zeitknopf nur ab dem Tablet. Die drei Wege stehen am Handy als
  Leiste unter dem ersten Einsatz.
*/
describe('Startseite am Handy (D7, E90)', () => {
  /*
    Seit U3 (Durchsicht 15.11.2026) steht „Zeit erfassen“ nicht mehr im
    Seitenkopf, wo „Dein Einsatz heute“ dasteht — jeder Einsatz trägt seinen
    Zeitknopf. Mit Start/Stopp ist am Handy die Karte „Arbeitstag“ der Weg
    zur Zeit; der Zeitknopf am Einsatz steht dann erst ab dem Tablet.
  */
  const zeitImKopf = () => document.querySelector('.seitenkopf a[href="/time"]');
  const mitTimer = () => {
    authWert.company = { id: 'perl', name: 'Perl Installationen', modules: { 'zeiterfassung.timer': true } };
  };

  it('mit Timer: der Zeitknopf am Einsatz nur ab dem Tablet, „Zeit von Hand eintragen“ in der Karte mit der Baustelle des Einsatzes', async () => {
    mitTimer();
    zeichne();
    const einsatz = await karteMit(/Einsatz heute/);
    expect(zeitImKopf()).toBeNull();
    const hand = await screen.findByRole('link', { name: /Zeit von Hand eintragen/ });
    expect(hand).toHaveAttribute('href', '/time');
    expect(hand).toHaveClass('arbeitstag-hand');
    expect(within(einsatz).getByRole('link', { name: /Wie zuletzt buchen/ })).toHaveClass('max-md:hidden');
    // Auch der zweite Einsatz: mit Timer am Handy kein zweiter Weg neben dem Arbeitstag.
    const danach = screen.getByRole('region', { name: 'Danach' });
    await weitereOeffnen(danach);
    expect(within(danach).getByRole('link', { name: 'Zeit erfassen' })).toHaveClass('max-md:hidden');
  });

  it('Gegenprobe ohne Timer: keine Zeile in einer Karte, der Zeitknopf am Einsatz steht auch am Handy', async () => {
    zeichne();
    const einsatz = await karteMit(/Einsatz heute/);
    expect(zeitImKopf()).toBeNull();
    expect(screen.queryByRole('link', { name: /Zeit von Hand eintragen/ })).toBeNull();
    expect(within(einsatz).getByRole('link', { name: /Wie zuletzt buchen/ })).not.toHaveClass('max-md:hidden');
  });

  it('ist die Karte „Arbeitstag“ ausgeblendet (E68), steht der Zeitknopf am Einsatz auch mit Timer am Handy', async () => {
    mitTimer();
    startWahl.wert = { aus: ['bereich-arbeitstag'] };
    zeichne();
    const einsatz = await karteMit(/Einsatz heute/);
    expect(zeitImKopf()).toBeNull();
    expect(within(einsatz).getByRole('link', { name: /Wie zuletzt buchen/ })).not.toHaveClass('max-md:hidden');
  });

  it('jeder Einsatz trägt dieselbe ruhige Leiste, auf jeder Breite dieselbe Stelle', async () => {
    zeichne();
    const einsatz = await karteMit(/Einsatz heute/);
    await weitereOeffnen(einsatz);
    const leisten = einsatz.querySelectorAll('.einsatz-wegeleiste');
    expect(leisten).toHaveLength(2);
    for (const leiste of leisten) {
      expect(leiste).not.toHaveClass('md:hidden');
      expect(within(leiste as HTMLElement).queryByRole('link', { name: 'Schein schreiben' })).toBeNull();
    }
  });
});

/*
  OHNE NETZ (P-8, Durchsicht 23.11.2026): der eigene Einsatz kommt aus dem
  Vorrat am Gerät. Mit dem echten Speicher: einmal mit Netz geladen, App neu
  geöffnet, kein Netz.
  Gegenprobe (24.12.2026): ohne `einsaetzeOhneNetz` fehlt der Einsatz (rot).
*/
describe('Startseite — Monteur ohne Netz', () => {
  const neuGeoeffnet = () => { zwischenspeicherFuer(null, null); zwischenspeicherFuer('m1', 'perl'); };
  const laden = async () => vi.mocked((await import('@/lib/db/assignments')).listUpcomingAssignments);
  const NETZ = new Error('TypeError: Failed to fetch');
  const einmalMitNetz = async () => {
    const { gemerkteTage } = await import('@/lib/einsatzVorrat');
    const { unmount } = zeichne();
    await waitFor(async () => expect(await gemerkteTage(authWert.user, NETZ)).toHaveLength(1));
    unmount();
    neuGeoeffnet();
  };
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory(); // nur hier — sonst gäbe es in jsdom keine
    neuGeoeffnet();
    ruestlisten.wert = [{
      id: 'r1', companyId: 'perl', date: HEUTE, projectNumber: 'B-001', uids: ['m1'],
      positionen: [{ id: 'x1', name: 'Siphon', menge: 2, einheit: 'Stk' }],
    }];
  });
  afterEach(async () => {
    (await laden()).mockImplementation(async () => einsaetze);
    ruestlisten.wert = [];
    zwischenspeicherFuer(null, null);
    // @ts-expect-error — wie in den übrigen Fällen
    delete globalThis.indexedDB;
  });

  it('der Einsatz steht da: Stand, Adresse, Nummer, Rüstliste ohne Haken, Schein', async () => {
    await einmalMitNetz();
    (await laden()).mockRejectedValue(NETZ);
    vi.setSystemTime(new Date(2026, 8, 15, 11, 30, 0));
    zeichne();
    const karte = await karteMit(/Einsatz heute/);
    expect(within(karte).getByText(/Stand von 10:00 — ohne Verbindung/)).toBeInTheDocument();
    expect(within(karte).getByRole('link', { name: /Hauptstraße 12/ })).toBeInTheDocument();
    expect(within(karte).getByRole('link', { name: /Anrufen/ })).toHaveAttribute('href', expect.stringContaining('tel:'));
    expect(within(karte).getByRole('checkbox', { name: /Siphon/ })).toBeDisabled();
    expect(within(karte).getByText('Abhaken geht erst wieder mit Verbindung.')).toBeInTheDocument();
    expect(within(karte).getAllByRole('link', { name: 'Schein schreiben' })[0]).toHaveAttribute('href', `/worksheet?projekt=B-001&datum=${HEUTE}`);
    // Was wirklich fehlt, steht weiter da — ohne die Einsätze, die es gibt.
    expect(screen.getByText(/Nicht geladen: Deine Tage\./)).toBeInTheDocument();
  });

  it('kommt das Netz zurück, zählt nur der frische Stand', async () => {
    await einmalMitNetz();
    (await laden()).mockRejectedValue(NETZ);
    zeichne();
    await screen.findByText(/Stand von/);
    (await laden()).mockImplementation(async () => einsaetze);
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screen.queryByText(/Stand von/)).toBeNull());
    expect(screen.getByRole('checkbox', { name: /Siphon/ })).toBeEnabled();
  });

  it('bleibt gleich: mit Netz und bei jedem anderen Fehler kein gemerkter Stand', async () => {
    await einmalMitNetz();
    const { unmount } = zeichne();
    await karteMit(/Einsatz heute/);
    expect(screen.queryByText(/Stand von/)).toBeNull();
    unmount();
    neuGeoeffnet();
    (await laden()).mockRejectedValue(new Error('permission denied for table assignments'));
    zeichne();
    expect(await screen.findByText(/Nicht geladen: Deine Tage und Einsätze\./)).toBeInTheDocument();
    expect(screen.queryByText(/Einsatz heute/)).toBeNull();
  });

  it('ohne Netz wartet der Einsatz nicht auf die eigene Einrichtung der Startseite', async () => {
    await einmalMitNetz();
    (await laden()).mockRejectedValue(NETZ);
    const { ladeStartseiteWahl } = await import('@/lib/db/startseiteWahl');
    vi.mocked(ladeStartseiteWahl).mockImplementationOnce(() => new Promise(() => undefined));
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      zeichne();
      expect(await screen.findByText(/Stand von 10:00 — ohne Verbindung/)).toBeInTheDocument();
    } finally { online.mockRestore(); }
  });

  it('andere Rollen legen nichts ab', async () => {
    rolle.wert = 'Projektleiter';
    const { unmount } = zeichne();
    await screen.findByText(/Einsatz heute/);
    unmount();
    rolle.wert = 'Mitarbeiter';
    const { gemerkteTage } = await import('@/lib/einsatzVorrat');
    expect(await gemerkteTage(authWert.user, NETZ)).toEqual([]);
  });
});

/* Z-12 (Durchsicht 23.11.2026). GEGENPROBE: ohne `urlaubHinweise` im Laden der Startseite fehlt beides. */
describe('Hinweis vor der Verjährung von Urlaub', () => {
  const hinweis = (teil: Record<string, unknown> = {}) => ({
    id: 'h1', userId: 'm1', urlaubsjahr: 2024, anlass: 'vorlauf', tage: 5, offen: 5,
    verjaehrtAm: '2026-12-31', erteiltAm: '2026-09-01', rechtzeitig: true, ...teil,
  });
  afterEach(() => { urlaubHinweise = []; rolle.wert = 'Mitarbeiter'; });
  const start = () => render(<MemoryRouter><ToastProvider><DashboardView /></ToastProvider></MemoryRouter>);

  it('die Person sieht den Wortlaut und bestätigt ihn', async () => {
    urlaubHinweise = [hinweis()];
    start();
    expect(await screen.findByText(/Du hast noch 5 Tage Urlaub aus dem Urlaubsjahr 2024 offen/)).toBeInTheDocument();
    const { urlaubHinweiseGelesen } = await import('@/lib/db/urlaubsanspruch');
    fireEvent.click(screen.getByRole('button', { name: 'Gelesen' }));
    await waitFor(() => expect(urlaubHinweiseGelesen).toHaveBeenCalledWith(['h1']));
  });

  it('wer entscheidet, sieht wessen Urlaub bald verjährt', async () => {
    const { listUsers } = await import('@/lib/db/users');
    vi.mocked(listUsers).mockImplementation(async () => [{ ...monteur, uid: 'm2', id: 'm2', name: 'Max Muster' }] as never);
    try {
      rolle.wert = 'Geschäftsführung';
      urlaubHinweise = [hinweis({ userId: 'm2' })];
      start();
      fireEvent.click(await screen.findByRole('button', { name: /weitere, die warten können/ }));
      const zeile = await screen.findByRole('link', { name: /Urlaub von 1 Person verjährt bald/ });
      expect(zeile).toHaveTextContent('Max Muster, ab 31.12.2026');
      expect(zeile).toHaveAttribute('href', '/vacations?reiter=verjaehrt');
      expect(screen.queryByRole('button', { name: 'Gelesen' })).toBeNull();
    } finally {
      vi.mocked(listUsers).mockImplementation(async () => [monteur]);
    }
  });
});

