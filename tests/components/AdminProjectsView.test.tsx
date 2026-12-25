import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, Customer, Project } from '@/types';
import type { BaustellenStunden } from '@/lib/db/timeEntries';
import AdminProjectsView from '@/features/projects/AdminProjectsView';
import { listUsers } from '@/lib/db/users';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';
import { kundeWaehlen } from './kundenAuswahl';

/**
 * Die Baustellenverwaltung — die vierte der bisher ungetesteten Kernansichten.
 *
 * Die Baustelle ist der Anker, an dem Zeiten, Material, Scheine und
 * Rechnungen hängen. Zwei Dinge daran sind mehr als Formularkosmetik: das
 * Stundenbudget (an ihm misst die Ampel der Nachkalkulation) und die
 * Zuordnung von Team und Projektleitung (sie entscheidet, wer die Baustelle
 * überhaupt sieht).
 */

const KUNDE: Customer & { id: string } = {
  id: 'k1', companyId: 'perl', name: 'Familie Huber',
} as Customer & { id: string };

const MONTEUR: AppUser = {
  id: 'u1', companyId: 'perl', uid: 'u1', name: 'Max Mustermann', email: 'max@perl.at',
  role: 'Mitarbeiter', active: true,
} as AppUser;

let baustellen: (Project & { id: string })[] = [];
let ladefehler = false;
/** Womit das Abo der Baustellenliste scheitert — `null` heisst: es liefert. */
let abofehler: string | null = null;

/* Was die Serversuche nach einer Nummer zurückgibt — und womit sie gefragt wurde. */
let serverBaustellen: (Project & { id: string })[] = [];
let serverFehler = false;
const gefragtMit = vi.fn();

const lege = vi.fn();
const aendere = vi.fn();
const loesche = vi.fn();
/** Womit die Datenbank das Löschen abweist — `null` heisst: sie nimmt es an. */
let loeschFehler: string | null = null;
/** Was an der Baustelle hängt (`baustelle_verwendung`, A1) — je Aufruf das nächste, das letzte bleibt. */
const LEER = {
  zeitbuchungen: 0, einsaetze: 0, scheine: 0, rechnungen: 0, anforderungen: 0, ruestlisten: 0,
  dokumente: 0, termine: 0, nachrichten: 0, angebote: [] as { id: string; nummer: string; status: string }[],
};
let verwendungen: (typeof LEER)[] = [LEER];
/** Was vor dem Abschließen offen ist (A11). */
const OFFEN_NICHTS = {
  status: 'Aktiv', kommendeEinsaetze: 0, naechsterEinsatz: null as string | null, scheinEntwuerfe: 0, offeneAnforderungen: 0,
  unverrechneteScheine: 0 as number | null, unverrechneteMinuten: 0 as number | null, unverrechnetesMaterial: 0 as number | null,
  offeneRechnungen: 0 as number | null,
};
let abschlussLage = OFFEN_NICHTS;
const abgeschlossen = vi.fn();

/*
  DIE LISTE KOMMT DRAUSSEN SPÄTER ALS DAS FORMULAR. Der Ersatz lieferte sie
  bisher im selben Zug — deshalb sah keine Prüfung, dass der erste Vorschlag
  aus der leeren Liste stehen blieb (Prüflauf 24.09.2026, F4). Mit `spaet`
  hält er sie zurück, bis `liefern()` sie schickt.
*/
let spaet = false;
let liefern: () => void = () => undefined;
let anlegeFehler: string | null = null;
/** Mit welcher Kennung angelegt wurde — der Reihe nach. */
let kennungen: (string | undefined)[] = [];
const reserviere = vi.fn<(a0: string, a1: unknown) => Promise<string | null>>(async () => null);

/* Mit welcher Grenze zuletzt abonniert wurde — der Nachladeknopf hebt sie an. */

/*
  DIE LAUFENDEN BAUSTELLEN OHNE ALTERSGRENZE (`listActiveProjects`). Ohne
  eigene Vorgabe dieselben wie im Abo, nur „Aktiv“ und „Pausiert“ — so wie
  die Datenbank sie liefert. `laufendeExtra` sind die, die älter sind als
  die geladenen 300.
*/
let laufendeExtra: (Project & { id: string })[] = [];
let laufendFehler = false;

type ListenFrage = { heute: string; status: 'offen' | 'archiv' | 'alle'; filter?: string | null; nummern?: readonly string[] | null; meine?: boolean; begriff?: string; anzahl: Record<string, number>; teilenAb?: number };
/** Was die Ansicht `baustellen_liste` gefragt hat. */
const listenFragen: ListenFrage[] = [];
let baustellenGeaendert: () => void = () => undefined;
/** Die Stunden der Budgetlage (in der Datenbank) — getrennt von denen der gezeigten Zeilen. */
const stundenLagerung = (n: string[]) => stundenDerBaustellenRoh(n);
const alleBaustellen = () => {
  const ids = new Set(baustellen.map((p) => p.id));
  return [...baustellen, ...laufendeExtra.filter((p) => !ids.has(p.id))];
};
/** Der Budgetstand der Datenbank über alle aktiven (`baustellen_budget_lage`), hier mit derselben Regel der App. */
async function budgetAller() {
  const { budgetStand } = await import('@/features/projects/baustellenLage');
  const aktive = alleBaustellen().filter((p) => p.status === 'Aktiv' && (p.estimatedHours ?? 0) > 0);
  return aktive.length ? budgetStand(aktive, await stundenLagerung(aktive.map((p) => p.projectNumber))) : [];
}
async function listeNachgebildet(f: ListenFrage) {
  // Wer den Budgetstand nicht sehen darf, bekommt von der Datenbank eine Gruppe „Aktiv“.
  const eng = f.teilenAb != null && !laufendFehler ? new Set((await budgetAller().catch(() => [])).filter((b) => b.pct >= f.teilenAb!).map((b) => b.projectNumber)) : null;
  const alle = alleBaustellen();
  const ich = authWert.user?.uid;
  const q = (f.begriff ?? '').trim().toLowerCase();
  const treffer = alle.filter((p) => {
    const passt = f.filter === 'aktiv' ? p.status === 'Aktiv'
      : f.filter === 'ohne-leitung' ? p.status === 'Aktiv' && !(p.projectManagers?.length)
        : f.filter === 'ende-ueberschritten' ? p.status === 'Aktiv' && !!p.endDate && p.endDate < f.heute
          : f.filter === 'budget' || f.filter === 'ohne-einsatz' ? (f.nummern ?? []).includes(p.projectNumber)
            : true;
    const meine = !f.meine || (p.projectManagers ?? []).includes(ich ?? '') || (p.assignedEmployees ?? []).includes(ich ?? '');
    const stand = f.status === 'archiv' ? p.status === 'Abgeschlossen' : f.status === 'offen' ? p.status !== 'Abgeschlossen' : true;
    const such = !q || [p.customerName, p.bezeichnung, p.projectNumber, p.address].some((v) => v?.toLowerCase().includes(q));
    return passt && meine && stand && such;
  });
  const reihe = ['Aktiv', 'Pausiert', 'Abgeschlossen'];
  const rang = (st: string) => (reihe.indexOf(st) === -1 ? 3 : reihe.indexOf(st));
  const status = [...new Set(treffer.map((p) => p.status || 'Ohne Status'))]
    .sort((a, b) => rang(a) - rang(b) || a.localeCompare(b, 'de'));
  const ms = (v: unknown) => (typeof v === 'number' ? v : v ? Date.parse(String(v)) : 0);
  return {
    gruppen: status.flatMap((st) => {
      const zeilen = treffer.filter((p) => (p.status || 'Ohne Status') === st).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
      const gruppe = (schluessel: string, z: typeof zeilen, teil?: 'braucht' | 'plan') =>
        (z.length ? [{ status: st, ...(teil ? { teil } : {}), anzahl: z.length, zeilen: z.slice(0, f.anzahl[schluessel] ?? 20) }] : []);
      if (!eng || st !== 'Aktiv') return gruppe(st, zeilen);
      const braucht = (p: Project) => !(p.projectManagers?.length) || (!!p.endDate && p.endDate < f.heute) || eng.has(p.projectNumber);
      return [...gruppe('Aktiv:braucht', zeilen.filter(braucht), 'braucht'), ...gruppe('Aktiv:plan', zeilen.filter((p) => !braucht(p)), 'plan')];
    }),
    aktiv: alle.filter((p) => p.status === 'Aktiv').length,
    ende: alle.filter((p) => p.status === 'Aktiv' && !!p.endDate && p.endDate < f.heute).length,
    gesamt: alle.length,
    neuesteNummern: [...alle].sort((a, b) => ms(b.createdAt) - ms(a.createdAt)).slice(0, 300).map((p) => p.projectNumber),
  };
}

vi.mock('@/lib/db/projects', () => ({
  /*
    Die Liste seit 15.11.2026 aus der Datenbank (`baustellen_liste`; gleiche
    Regeln prüft `tests/supabase/baustellenListe.test.ts`) — hier aus
    `baustellen` und `laufendeExtra` nachgebildet.
  */
  baustellenListe: (f: ListenFrage) => {
    listenFragen.push(f);
    if (abofehler) return Promise.reject(new Error(abofehler));
    if (spaet) return new Promise((ok) => { liefern = () => ok(listeNachgebildet(f)); });
    return listeNachgebildet(f);
  },
  baustellenBeobachten: (_c: string, melde: () => void) => {
    baustellenGeaendert = melde;
    return () => undefined;
  },
  baustellenBudgetLage: async (ab: number) => {
    if (laufendFehler) throw new Error('kein Netz');
    const b = await budgetAller();
    return { ueber: b.filter((x) => x.pct > 100).length, nah: b.filter((x) => x.pct >= ab && x.pct <= 100).length, nummern: b.filter((x) => x.pct >= ab).map((x) => x.projectNumber) };
  },
  createProject: (c: string, data: unknown, kennung?: string) => {
    lege(c, data);
    kennungen.push(kennung);
    return anlegeFehler ? Promise.reject(new Error(anlegeFehler)) : Promise.resolve('neu');
  },
  reserveProjectNumber: (c: string, opts: unknown) => reserviere(c, opts),
  updateProject: (id: string, data: unknown) => {
    aendere(id, data);
    return Promise.resolve();
  },
  deleteProject: (id: string) => {
    loesche(id);
    return loeschFehler ? Promise.reject(new Error(loeschFehler)) : Promise.resolve();
  },
  baustelleVerwendung: () => Promise.resolve(verwendungen.length > 1 ? verwendungen.shift()! : verwendungen[0]),
  // A11: der geführte Abschluss.
  baustelleAbschlussLage: () => Promise.resolve(abschlussLage),
  baustelleAbschliessen: (id: string) => { abgeschlossen(id); return Promise.resolve(abschlussLage); },
  searchProjects: (c: string, begriff: string) => {
    gefragtMit(c, begriff);
    return serverFehler ? Promise.reject(new Error('kein Netz')) : Promise.resolve(serverBaustellen);
  },
}));

/* „Ohne Einsatz“ aus der Datenbank (P8, `baustellen_ohne_einsatz`) — dieselbe Antwort wie der Zähler der Startseite. */
const ohneEinsatz = vi.fn<(heute: string) => Promise<{ projectNumber: string; zuletzt?: string }[]>>(async () => []);
/*
  DIE NÄCHSTE NUMMER VOM SERVER (Befund aus G12). Ohne Angabe scheitert die
  Abfrage — wie ohne Verbindung; dann gilt der bisherige Vorschlag mit dem
  Jahr des Geräts. Einzelne Prüfungen liefern ein abweichendes Serverjahr.
*/
const naechsteNummernImJahr = vi.fn<() => Promise<{ jahr: number; rechnung: number; angebot: number; baustelle: number }>>(
  async () => { throw new Error('offline'); },
);
vi.mock('@/lib/db/company', () => ({ naechsteNummernImJahr: () => naechsteNummernImJahr() }));
vi.mock('@/lib/db/assignments', () => ({ baustellenOhneEinsatz: (heute: string) => ohneEinsatz(heute) }));

vi.mock('@/lib/db/users', () => ({
  listUsers: vi.fn(async () => {
    if (ladefehler) throw new Error('kein Netz');
    return [MONTEUR];
  }),
}));
let kundenBestand: (Customer & { id: string })[] = [KUNDE];
vi.mock('@/lib/db/customers', async () => (await import('./kundenAuswahl')).kundenAttrappe(() => kundenBestand));

/*
  Die Stunden der Übersicht. Sie hängen an einer eigenen Abfrage, und diese
  Datei prüft nicht die Übersicht selbst (das tut
  `BaustellenUebersicht.test.tsx`), sondern DASS sie überhaupt geöffnet wird —
  und erst dann lädt.
*/
const stundenDerBaustellen = vi.fn<(n?: string[]) => Promise<BaustellenStunden[]>>(async () => [
  { projectNumber: '2026-001', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 480, zuletzt: '2026-09-01' },
]);
vi.mock('@/lib/db/timeEntries', () => ({
  stundenDerBaustellen: (n: string[]) => stundenDerBaustellen(n),
}));
/** Dieselben Stunden für die nachgebildete Budgetlage — gezählt für sich, nicht als Abfrage der Ansicht. */
const stundenDerBaustellenRoh = vi.fn((n: string[]) => stundenDerBaustellen.getMockImplementation()!(n));

const authWert = {
  user: { uid: 'gf', companyId: 'perl', name: 'Chefin', role: 'Geschäftsführung' as const },
  company: { id: 'perl', name: 'Perl Installationen' },
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

const Ort = () => <output data-testid="ort">{useLocation().pathname}</output>;
function zeige(adresse = '/admin-projects') {
  return render(
    <MemoryRouter initialEntries={[adresse]}>
      <ToastProvider>
        <AdminProjectsView />
        <Ort />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/** Die Zeilen der Liste — jede ist ein Verweis auf ihre Akte. */
function zeilen() {
  return screen.queryAllByRole('link').filter((a) => /^\/admin-projects\/[^/]+$/.test(a.getAttribute('href') ?? ''));
}

/**
 * Das Anlege-Formular aufklappen.
 *
 * SEIT DEM 18.09. STEHT ES NICHT MEHR OFFEN. Gemessen am Telefon begann die
 * Baustellenliste bei 1590 px — knapp drei Bildschirme unter der Kante, und
 * darüber eine leere Maske. Diese Ansicht wird zum NACHSCHLAGEN geöffnet.
 */
async function formOeffnen() {
  await userEvent.click((await screen.findAllByRole('button', { name: 'Neue Baustelle' }))[0]);
}

beforeEach(() => {
  // Der Entwurf von „Neue Baustelle“ liegt im Arbeitsspeicher (D2-B3) — jede Prüfung beginnt ohne.
  zwischenspeicherFuer(null, null);
  zwischenspeicherFuer('chef', 'perl');
  naechsteNummernImJahr.mockReset();
  naechsteNummernImJahr.mockRejectedValue(new Error('offline'));
  loeschFehler = null;
  verwendungen = [LEER];
  abschlussLage = OFFEN_NICHTS;
  abgeschlossen.mockClear();
  spaet = false;
  anlegeFehler = null;
  reserviere.mockReset();
  kennungen = [];
  reserviere.mockResolvedValue(null);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 1, 9, 0, 0));
  baustellen = [];
  laufendeExtra = [];
  laufendFehler = false;
  kundenBestand = [KUNDE];
  ladefehler = false;
  abofehler = null;
  serverBaustellen = [];
  serverFehler = false;
  gefragtMit.mockClear();
  lege.mockClear();
  aendere.mockClear();
  loesche.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Baustellen — anlegen', () => {
  it('zeigt die Liste zuerst, nicht die leere Maske', async () => {
    /*
      GEMESSEN AM TELEFON: „Alle Baustellen" begann bei 1590 px — knapp drei
      Bildschirme Wischen an einer leeren Maske vorbei. Das offene Formular
      sparte beim Anlegen einen Klick und kostete beim Nachschauen jedes Mal
      drei Wischer; geöffnet wird dieser Reiter zum Nachschlagen.

      Fällt diese Prüfung, ist der Weg zurück — und zwar unbemerkt, weil eine
      Ansicht mit offenem Formular für sich weiter vernünftig aussieht.
    */
    zeige();
    (await screen.findAllByRole('button', { name: 'Neue Baustelle' }))[0];
    expect(screen.queryByLabelText('Projektnummer')).not.toBeInTheDocument();
  });

  it('klappt das Formular auf und wieder zu', async () => {
    zeige();
    await formOeffnen();
    expect(screen.getByLabelText('Projektnummer')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByLabelText('Projektnummer')).not.toBeInTheDocument();
  });

  it('übernimmt den Kundennamen aus dem Stammdatensatz', async () => {
    /**
     * Der Kunde ist kein Textfeld mehr. Würde der Name hier frei getippt,
     * stünde auf der Rechnung ein anderer als in der Kundenakte — und die
     * Akte fände ihre eigene Baustelle nicht wieder.
     */
    zeige();
    await formOeffnen();
    /*
      GELEERT, WEIL DAS FELD SEIT DEM 18.09. VORBELEGT IST. Vorher stand es
      leer da und die Nummer wurde getippt; jetzt schlägt der Nummernkreis
      eine vor. Ohne das Leeren hinge das Getippte am Vorschlag —
      „B-2026-00012026-042" —, und genau so ist dieser Test beim Umbau auch
      gefallen.
    */
    const feld = await screen.findByLabelText('Projektnummer');
    await userEvent.clear(feld);
    await userEvent.type(feld, '2026-042');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][1]).toMatchObject({
      projectNumber: '2026-042',
      customerId: 'k1',
      customerName: 'Familie Huber',
    });
  });

  /* Runde 6, Hinweis 11: der Ansprechpartner musste bei jeder Baustelle neu getippt werden. */
  it('schlägt Ansprechpartner und Telefon aus der Kundenakte vor — änderbar (Hinweis 11)', async () => {
    kundenBestand = [{ ...KUNDE, contactName: 'Frau Huber', contactPhone: '0664 1234567' }];
    zeige();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    expect(screen.getByLabelText('Ansprechpartner vor Ort')).toHaveValue('Frau Huber');
    expect(screen.getByLabelText('Telefon vor Ort')).toHaveValue('0664 1234567');
    await userEvent.clear(screen.getByLabelText('Ansprechpartner vor Ort'));
    await userEvent.type(screen.getByLabelText('Ansprechpartner vor Ort'), 'Hausmeister Berger');
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][1]).toMatchObject({ contactName: 'Hausmeister Berger', contactPhone: '0664 1234567' });
  });

  it('Gegenprobe: ein schon getippter Ansprechpartner bleibt stehen (Hinweis 11)', async () => {
    kundenBestand = [{ ...KUNDE, contactName: 'Frau Huber' }];
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Ansprechpartner vor Ort'), 'Polier Gruber');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    expect(screen.getByLabelText('Ansprechpartner vor Ort')).toHaveValue('Polier Gruber');
  });

  it('schlägt die nächste Nummer aus dem Nummernkreis vor', async () => {
    /*
      DER VORSCHLAG IST EIN VORSCHLAG UND KEIN ZWANG — manche Betriebe führen
      die Nummer des Bauträgers oder des Architekten. Deshalb steht er IM
      FELD und nicht nur daneben: ein Wert, den man überschreiben kann, muss
      dort stehen, wo man ihn überschreibt.
    */
    zeige();
    await formOeffnen();
    const feld = await screen.findByLabelText('Projektnummer');
    expect((feld as HTMLInputElement).value).toMatch(/^B-\d{4}-\d{4}$/);
  });

  it('zieht den Vorschlag nach, wenn die Liste erst nach dem Formular kommt', async () => {
    spaet = true;
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Familie Huber',
        customerId: 'k1', status: 'Aktiv' } as Project & { id: string },
    ];
    reserviere.mockResolvedValue('B-2026-0002');
    zeige();
    await formOeffnen();
    const feld = (await screen.findByLabelText('Projektnummer')) as HTMLInputElement;
    expect(feld.value).toBe('B-2026-0001');

    act(() => liefern());
    await waitFor(() => expect(feld.value).toBe('B-2026-0002'));

    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
    // Stehengelassen heisst: der Zähler vergibt, nicht der Vorschlag.
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(reserviere).toHaveBeenCalledTimes(1);
    expect(lege.mock.calls[0][1]).toMatchObject({ projectNumber: 'B-2026-0002' });
  });

  it('lässt eine getippte Nummer stehen, auch wenn die Liste danach kommt', async () => {
    spaet = true;
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Familie Huber',
        customerId: 'k1', status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    await formOeffnen();
    const feld = (await screen.findByLabelText('Projektnummer')) as HTMLInputElement;
    await userEvent.clear(feld);
    await userEvent.type(feld, 'BT-77');
    act(() => liefern());
    expect((await screen.findAllByText(/B-2026-0001/)).length).toBeGreaterThan(0);
    expect(feld.value).toBe('BT-77');

    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(reserviere).not.toHaveBeenCalled();
    expect(lege.mock.calls[0][1]).toMatchObject({ projectNumber: 'BT-77' });
  });

  it('nennt eine vergebene Nummer beim Namen, statt „erneut versuchen“', async () => {
    anlegeFehler = 'duplicate key value violates unique constraint "projects_nummer_je_betrieb"';
    zeige();
    await formOeffnen();
    const feld = await screen.findByLabelText('Projektnummer');
    await userEvent.clear(feld);
    await userEvent.type(feld, 'BT-77');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
    expect(
      await screen.findByText('Die Nummer BT-77 ist schon vergeben — bitte eine andere eintragen.'),
    ).toBeInTheDocument();
  });

  it('lässt ein leeres Stundenbudget UNGESETZT, statt 0 daraus zu machen', async () => {
    /**
     * „Kein Budget" und „Budget null" sind zwei verschiedene Aussagen. Aus
     * einem leeren Feld eine 0 zu machen hieße, dass die Ampel der
     * Nachkalkulation jede Baustelle sofort als überzogen meldet.
     */
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Projektnummer'), '2026-043');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][1].estimatedHours).toBeUndefined();
  });

  it('nimmt ein gesetztes Stundenbudget als Zahl mit', async () => {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Projektnummer'), '2026-044');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.type(screen.getByLabelText(/Stundenbudget/), '40');
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][1].estimatedHours).toBe(40);
  });

  it('legt keine Baustelle mit Ende vor dem Beginn an (Testbericht 30.09.2026, M13)', async () => {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Projektnummer'), '2026-045');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.type(screen.getByLabelText('Beginn'), '2026-10-05');
    await userEvent.type(screen.getByLabelText('Ende (geplant)'), '2026-10-01');
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    expect(await screen.findByText(/Das Ende \(01\.10\.2026\) liegt vor dem Beginn \(05\.10\.2026\)/)).toBeInTheDocument();
    expect(lege).not.toHaveBeenCalled();
  });

  it('Gegenprobe: Ende am selben Tag geht', async () => {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Projektnummer'), '2026-046');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.type(screen.getByLabelText('Beginn'), '2026-10-05');
    await userEvent.type(screen.getByLabelText('Ende (geplant)'), '2026-10-05');
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
  });
});

describe('Baustellen — der Weg in die Akte', () => {
  /*
    HIER STANDEN DREI PRÜFUNGEN: „ändert die vorhandene Baustelle, statt eine
    zweite anzulegen", „lädt die Stunden erst beim Aufklappen" und „klappt
    wieder zu". Alle drei galten einer Liste, die zugleich Formular und
    Auswertung war. Beides steht jetzt in der Akte (`/admin-projects/:id`) und wird
    dort geprüft — die Zusicherungen sind nicht weggefallen, sie sind
    umgezogen. Was HIER bleibt, ist die Grenze zwischen den beiden Ansichten.
  */
  beforeEach(() => {
    baustellen = [
      {
        id: 'p1', companyId: 'perl', projectNumber: '2026-042',
        customerName: 'Familie Huber', customerId: 'k1', status: 'Aktiv',
      } as Project & { id: string },
    ];
  });

  it('führt aus der Zeile in die Akte, nicht in das Formular ganz oben', async () => {
    /*
      SEIT DEM UMBAU AUF „LOT“ IST DIE GANZE ZEILE DER WEG (Regel 3): der Titel
      ist der Verweis, seine Fläche spannt sich über die Zeile. Vorher stand
      dafür ein eigener Verweis „Akte“ rechts — geschützt bleibt, wohin er führt.
    */
    zeige();
    const zeile = (await screen.findByText(/2026-042/)).closest('li') as HTMLElement;
    expect(zeile).toHaveClass('zeile-ganz');
    expect(within(zeile).getByRole('link', { name: /Familie Huber/ })).toHaveAttribute(
      'href', '/admin-projects/p1',
    );
  });

  it('legt aus diesem Formular nur an — ändern kann es nicht mehr', async () => {
    /*
      Die Gegenprobe zum Umzug. Bliebe hier ein Weg zum Ändern, gäbe es zwei
      Masken für dieselbe Baustelle, und die eine wüsste nichts von der
      anderen.
    */
    zeige();
    await formOeffnen();
    await screen.findByText(/2026-042/);
    expect(screen.getByText('Neue Baustelle')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^bearbeiten$/i })).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Projektnummer/), '2026-999');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(aendere).not.toHaveBeenCalled();
  });

  it('lädt für die Liste keine Stunden', async () => {
    /*
      Der Punkt, der beim Aufklappen galt und weiterhin gilt: zwanzig
      Baustellen im Voraus auszuwerten hiesse zwanzig Abfragen für die eine,
      die jemanden interessiert. Die Auswertung hängt jetzt an der Akte.
    */
    stundenDerBaustellen.mockClear();
    zeige();
    await screen.findByText(/2026-042/);
    expect(stundenDerBaustellen).not.toHaveBeenCalled();
  });
});

describe('Baustellen — löschen', () => {
  it('hält die Zeile auf einer Zeile — höchstens vier Elemente rechts', async () => {
    /*
      GEMESSEN AUF 375 px (iPhone XS): mit Budget-Marke, Zustand, „Schein",
      „Akte" und dem ✕ waren es FÜNF Elemente; das letzte rutschte allein in
      eine zweite Zeile, unter einer leeren Lücke. Erst das ✕ zu verschieben
      half nicht — dann rutschte das Menü. Fünf passen schlicht nicht.

      `ListRow` sagt es selbst: „Wo es mehr als zwei Aktionen gibt, gehört
      alles Seltene in ein RowMenu." Diese Prüfung hält die Zahl fest, damit
      die sechste Ergänzung nicht wieder still umbricht.
    */
    baustellen = [
      {
        id: 'p1', companyId: 'perl', projectNumber: '2026-042',
        customerName: 'Familie Huber', status: 'Aktiv', estimatedHours: 54,
      } as Project & { id: string },
    ];
    zeige();

    const zeile = (await screen.findByText(/2026-042/)).closest('li') as HTMLElement;
    const rechts = zeile.lastElementChild as HTMLElement;
    expect(rechts.children.length).toBeLessThanOrEqual(4);

    // „Schein schreiben" ist nicht weg, es steht im Menü.
    await userEvent.click(
      within(zeile).getByRole('button', { name: /Weitere Aktionen für Baustelle 2026-042/ }),
    );
    expect(await screen.findByRole('menuitem', { name: 'Schein schreiben' })).toBeInTheDocument();
  });

  it('fragt vorher nach', async () => {
    // An einer Baustelle haengen Zeiten, Scheine und Rechnungen. Ein Loeschen
    // ohne Rueckfrage waere hier besonders teuer.
    baustellen = [
      {
        id: 'p1', companyId: 'perl', projectNumber: '2026-042',
        customerName: 'Familie Huber', status: 'Aktiv',
      } as Project & { id: string },
    ];
    zeige();

    /*
      LÖSCHEN LIEGT SEIT DEM 18.09. IM ZEILENMENÜ. Als ✕ in der Zeile passte
      es auf 375 px nicht mehr daneben und rutschte allein in eine zweite
      Zeile — die einzige unumkehrbare Aktion stand damit am auffälligsten da.
    */
    const zeile = (await screen.findByText(/2026-042/)).closest('li') as HTMLElement;
    await userEvent.click(
      within(zeile).getByRole('button', { name: /Weitere Aktionen für Baustelle 2026-042/ }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Löschen' }));

    const dialog = await screen.findByRole('dialog');
    expect(loesche).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: /löschen/i }));
    await waitFor(() => expect(loesche).toHaveBeenCalledWith('p1'));
  });

  async function loeschenOeffnen() {
    baustellen = [
      {
        id: 'p1', companyId: 'perl', projectNumber: '2026-042',
        customerName: 'Familie Huber', status: 'Aktiv',
      } as Project & { id: string },
    ];
    zeige();
    const zeile = (await screen.findByText(/2026-042/)).closest('li') as HTMLElement;
    await userEvent.click(
      within(zeile).getByRole('button', { name: /Weitere Aktionen für Baustelle 2026-042/ }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Löschen' }));
    return screen.findByRole('dialog');
  }

  /*
    DER WAHRE GRUND UND DER WEG (Durchsicht 15.11.2026, A1). Vorher hieß es
    bei jeder Ablehnung „an ihr hängen schon Buchungen, Scheine, Rechnungen
    oder Pläne“ — auch bei einer leeren Baustelle, an der nur ihr
    angenommenes Angebot hing (Fremdschlüssel `quotes.project_id`).
  */
  it('nennt das angenommene Angebot als Grund und führt zur Rücknahme dorthin', async () => {
    verwendungen = [{ ...LEER, angebote: [{ id: 'q7', nummer: 'AN-2026-0007', status: 'Angenommen' }] }];
    const dialog = await loeschenOeffnen();
    expect(await within(dialog).findByText(/hängt das angenommene Angebot AN-2026-0007, sonst nichts/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Annahme zurücknehmen/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Buchungen, Scheine, Rechnungen oder Pläne/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Löschen' })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Zum Angebot' }));
    expect(loesche).not.toHaveBeenCalled();
  });

  it('nennt, was wirklich daran hängt, und schickt zum Abschließen statt zu löschen', async () => {
    verwendungen = [{ ...LEER, zeitbuchungen: 3, scheine: 1 }];
    const dialog = await loeschenOeffnen();
    expect(await within(dialog).findByText(/hängen 3 Zeitbuchungen und 1 Handwerksschein/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Löschen' })).toBeNull();
    // Seit A11 führt der Weg in den geführten Abschluss (eine offene Baustelle).
    await userEvent.click(within(dialog).getByRole('button', { name: 'Abschließen …' }));
    expect(await screen.findByRole('dialog', { name: 'Baustelle 2026-042 abschließen?' })).toBeInTheDocument();
    expect(loesche).not.toHaveBeenCalled();
  });

  /*
    GEFÜHRT ABSCHLIESSEN (Durchsicht 15.11.2026, A11 / F1). „Abgeschlossen“
    war nur ein Auswahlfeld in der Akte, das nichts prüfte.
  */
  it('Abschließen aus dem Zeilenmenü: zeigt, was offen ist, und fragt „Trotzdem abschließen“', async () => {
    abschlussLage = { ...OFFEN_NICHTS, scheinEntwuerfe: 1, unverrechneteMinuten: 90 };
    baustellen = [{ id: 'p1', companyId: 'perl', projectNumber: '2026-042', customerName: 'Familie Huber', status: 'Aktiv' } as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText(/2026-042/)).closest('li') as HTMLElement;
    await userEvent.click(within(zeile).getByRole('button', { name: /Weitere Aktionen für Baustelle 2026-042/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Baustelle 2026-042 abschließen?' });
    expect(await within(dialog).findByText('Ein Handwerksschein ist noch Entwurf')).toBeInTheDocument();
    expect(within(dialog).getByText(/01:30 Std Arbeitszeit sind nicht verrechnet/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Rechnung stellen' })).toHaveAttribute('href', '/invoices?neu=2026-042');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Trotzdem abschließen' }));
    await waitFor(() => expect(abgeschlossen).toHaveBeenCalledWith('p1'));
  });

  it('kommende Einsätze halten das Abschließen auf — mit dem Weg in den Plan', async () => {
    abschlussLage = { ...OFFEN_NICHTS, kommendeEinsaetze: 2, naechsterEinsatz: '2026-09-03' };
    baustellen = [{ id: 'p1', companyId: 'perl', projectNumber: '2026-042', customerName: 'Familie Huber', status: 'Aktiv' } as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText(/2026-042/)).closest('li') as HTMLElement;
    await userEvent.click(within(zeile).getByRole('button', { name: /Weitere Aktionen für Baustelle 2026-042/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Abschließen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Baustelle 2026-042 abschließen?' });
    expect(await within(dialog).findByText(/2 Einsätze ab 03\.09\.2026 geplant/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Im Einsatzplan öffnen' })).toHaveAttribute('href', '/assignments/tag?datum=2026-09-03');
    expect(within(dialog).getByRole('button', { name: 'Abschließen' })).toBeDisabled();
  });

  it('bleibt gleich: ohne Spuren wird gelöscht — und es steht da, was mitgeht', async () => {
    verwendungen = [{ ...LEER, termine: 2 }];
    const dialog = await loeschenOeffnen();
    expect(await within(dialog).findByText(/wird entfernt\. Mit ihr gehen 2 Termine\./)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(loesche).toHaveBeenCalledWith('p1'));
    expect(await screen.findByText('Baustelle gelöscht')).toBeInTheDocument();
  });

  it('kommt zwischen Nachsehen und Löschen eine Buchung dazu, bleibt der Dialog offen und sagt es', async () => {
    loeschFehler = 'update or delete on table "projects" violates foreign key constraint';
    verwendungen = [LEER, { ...LEER, zeitbuchungen: 1 }];
    const dialog = await loeschenOeffnen();
    await within(dialog).findByText(/wird entfernt\./);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    expect(await within(dialog).findByText(/lässt sich nicht mehr löschen — inzwischen hängt etwas an ihr/)).toBeInTheDocument();
    expect(within(dialog).getByText(/hängt 1 Zeitbuchung/)).toBeInTheDocument();
  });
});

describe('Baustellen — wenn etwas nicht lädt', () => {
  it('sagt es, statt eine leere Belegschaft zu zeigen', async () => {
    // Sonst liesse sich eine Baustelle ohne Mannschaft anlegen, und niemand
    // wuesste, dass die Liste nur nicht geladen hat.
    ladefehler = true;
    zeige();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die Belegschaft konnte nicht geladen werden.',
    );
  });
});

/**
 * Die Baustellenliste sagt, wie weit sie reicht.
 *
 * Sie holte fest die jüngsten 300 und schwieg dazu. Ab der 301. Baustelle
 * fielen die ÄLTESTEN heraus, ohne dass irgendwo etwas stand — die Baustelle
 * von vor drei Jahren war in der Verwaltung schlicht nicht mehr auffindbar,
 * und nichts unterschied das von „gibt es nicht".
 *
 * Genau diese Fehlerform hat „Sichtbare Grenzen" überall herausgenommen; hier
 * wurde sie übersehen, weil die Ansicht ein Live-Abo verwendet und damit
 * nicht ins Muster der einmal ladenden Listen passte.
 */
describe('Wie weit die Baustellenliste reicht', () => {
  const viele = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      ({
        id: `p${i}`,
        companyId: 'perl',
        projectNumber: `B-${String(i).padStart(4, '0')}`,
        customerName: 'Familie Huber',
        status: 'Aktiv',
      }) as Project & { id: string },
    );

  it('schweigt, solange die Grenze nicht greift', async () => {
    baustellen = viele(12);
    zeige();
    await screen.findByText('B-0000');
    expect(screen.queryByRole('button', { name: /Weitere Baustellen laden/ })).not.toBeInTheDocument();
  });

  /*
    NUR DIE GEZEIGTE SEITE (Durchsicht 15.11.2026, Budget B3): je Gruppe 20
    und die Zahl über alle aus der Datenbank; „und N weitere anzeigen“ fragt
    die nächsten 20. „Weitere Baustellen laden“ (die Grenze der jüngsten 300)
    gibt es nicht mehr. Gegenprobe: mit dem Stand davor wird die Datenbank
    nie nach einer Seite gefragt (rot).
  */
  it('fragt 20 je Gruppe, zählt alle und holt mit „weitere“ die nächsten', async () => {
    baustellen = viele(300);
    const nutzer = userEvent.setup();
    zeige();
    await screen.findByText('B-0000');
    expect(listenFragen[listenFragen.length - 1].anzahl['Aktiv:braucht']).toBe(20);
    // Seit V11 heißt die Gruppe „Braucht dich“ (hier: ohne Projektleitung) — mit der Zahl über alle, nicht der geladenen.
    expect(await screen.findByRole('heading', { name: '300 Braucht dich' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Weitere Baustellen laden/ })).not.toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'und 280 weitere anzeigen' }));
    await waitFor(() => expect(listenFragen[listenFragen.length - 1].anzahl['Aktiv:braucht']).toBe(40));
  });

  it('eine Änderung im Kanal fragt die Liste neu', async () => {
    baustellen = viele(2);
    zeige();
    await screen.findByText('B-0000');
    baustellen = [...baustellen, { id: 'neu', companyId: 'perl', projectNumber: 'B-9999', customerName: 'Neu', status: 'Aktiv', createdAt: Date.now() } as unknown as Project & { id: string }];
    await act(async () => baustellenGeaendert());
    expect(await screen.findByText('B-9999')).toBeInTheDocument();
  });
});

/**
 * Die Suche, die über die geladene Liste hinausreicht.
 *
 * Die Liste zeigt die jüngsten dreihundert. Eine Baustelle von vor vier
 * Jahren steht nicht darin, und im Browser zu filtern kann sie folglich nicht
 * finden — das Feld lieferte einfach kein Ergebnis, und nichts unterschied
 * das von „gibt es nicht". Nach der NUMMER lässt sich dagegen exakt fragen.
 *
 * Warum nur nach der Nummer und nicht nach Kunde und Adresse, steht in
 * `baustellenSuche.ts` und ist in `tests/unit/baustellenSuche.test.ts`
 * geprüft. Hier geht es um die Ansicht: fragt sie den Server, zeigt sie den
 * Treffer, und sagt sie vorher, wie weit sie reicht?
 */
describe('Baustellen — Suche über die Liste hinaus', () => {
  const geladene = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      ({
        id: `p${i}`,
        companyId: 'perl',
        projectNumber: `2026-${String(i).padStart(3, '0')}`,
        customerName: 'Familie Huber',
        status: 'Aktiv',
      }) as Project & { id: string },
    );

  /** Die alte, abgeschlossene Baustelle, die nur der Server kennt. */
  const ALT = {
    id: 'alt',
    companyId: 'perl',
    projectNumber: '2022-007',
    customerName: 'Hausverwaltung Berger',
    status: 'Abgeschlossen',
  } as Project & { id: string };

  it('fragt den Server bei JEDER Eingabe', async () => {
    baustellen = geladene(10);
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeige();
    await nutzer.type(await screen.findByLabelText('Suche'), '2022-007');

    await waitFor(() => expect(gefragtMit).toHaveBeenCalledWith('perl', '2022-007'));
  });

  it('auch bei Kunde oder Adresse — und das ist der Gewinn', async () => {
    /*
      BIS ZUM 19.09. STAND HIER DAS GEGENTEIL: „fragt NICHT bei Kunde oder
      Adresse". Firestore konnte nur Anfänge einer sortierten Spalte
      vergleichen, also ging eine BAUSTELLENNUMMER an den Server und
      „Seestraße" nicht — eine Abfrage danach hätte verlässlich nichts
      gefunden und wäre ein falsches Versprechen über der örtlichen Suche
      gewesen.

      Die Datenbank sucht über Nummer, Kunde und Adresse, auch mitten im
      Wort. Mit der Einschränkung ist auch der Hinweissatz gefallen, der sie
      erklärte.
    */
    baustellen = geladene(10);
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeige();
    await nutzer.type(await screen.findByLabelText('Suche'), 'Berger');

    await waitFor(() => expect(gefragtMit).toHaveBeenCalledWith('perl', 'Berger'));
    expect(screen.queryByText(/nur im geladenen Bestand/)).toBeNull();
  });

  it('zeigt die gefundene Baustelle, obwohl sie nicht geladen ist', async () => {
    baustellen = geladene(10);
    serverBaustellen = [ALT];
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeige();
    await nutzer.type(await screen.findByLabelText('Suche'), '2022-007');

    expect(await screen.findByText(/Hausverwaltung Berger/)).toBeInTheDocument();
    expect(
      screen.getByText(/Eine Baustelle außerhalb dieser Auswahl gefunden/),
    ).toBeInTheDocument();
  });

  it('lässt den Servertreffer am Statusfilter vorbei', async () => {
    /*
      Die Ansicht steht auf „Aktiv & pausiert"; die gesuchte alte Baustelle ist
      abgeschlossen. Sie deshalb zu verschweigen wäre wieder das leere
      Ergebnis, das wie ein Befund aussieht — und wer eine Nummer eintippt,
      meint genau diese Baustelle.
    */
    baustellen = geladene(10);
    serverBaustellen = [ALT];
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeige();
    await nutzer.type(await screen.findByLabelText('Suche'), '2022-007');

    expect(await screen.findByText(/Hausverwaltung Berger/)).toBeInTheDocument();
  });

  it('zählt eine bereits geladene Baustelle nicht als Fund vom Server', async () => {
    // Sonst behauptete die Zeile einen Gewinn, den es nicht gab.
    baustellen = geladene(10);
    serverBaustellen = [baustellen[3]];
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeige();
    await nutzer.type(await screen.findByLabelText('Suche'), '2026-003');

    await waitFor(() => expect(gefragtMit).toHaveBeenCalled());
    /*
      Genau die Zählzeile, nicht der Hinweis darüber: der kündigt die
      Serversuche an und enthält dieselben Worte. Ein zu weiter Ausdruck
      träfe ihn und wäre damit blind für das, was hier geprüft wird.
    */
    expect(screen.queryByText(/Baustellen? außerhalb der geladenen Liste gefunden/))
      .not.toBeInTheDocument();
  });

  it('lässt bei einem Fehlschlag die örtliche Suche stehen', async () => {
    /*
      Was geladen ist, ist wegen eines gescheiterten Serveraufrufs nicht
      falsch. Die Liste zu leeren wäre der schlechtere Zustand: sie behauptete
      dann, es gebe die Baustelle nicht.
    */
    baustellen = geladene(10);
    serverFehler = true;
    const nutzer = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    zeige();
    await nutzer.type(await screen.findByLabelText('Suche'), '2026-003');

    // Die Zeile der Baustelle, nicht der Hinweis über dem Feld: dort steht die
    // Nummer in Klammern hinter dem Kundennamen.
    expect(await screen.findByText('2026-003')).toBeInTheDocument();
    expect(screen.queryByText(/Baustellen? außerhalb der geladenen Liste gefunden/))
      .not.toBeInTheDocument();
  });
});

/**
 * DIE KUNDENAUSWAHL ÜBER DEN GANZEN BESTAND (Ladezeit, 19.10.2026).
 *
 * Bis hierher füllten die ersten 500 Kunden ein Auswahlfeld, und darunter
 * stand „nur die ersten 500 Kunden“. Wer seinen Kunden dahinter nicht fand,
 * legte die Baustelle ohne ihn an oder tippte den Namen von Hand — genau die
 * Dublette, gegen die die Kundenstammdaten eingeführt wurden. Jetzt sucht die
 * Auswahl auf dem Server. Gegenprobe: gegen den Stand davor stand der
 * 600. Kunde nicht im Feld, und eine Suche gab es nicht.
 */
describe('Baustellen — Kundenauswahl über den ganzen Bestand', () => {
  it('findet auch den 600. Kunden und übernimmt ihn', async () => {
    kundenBestand = Array.from({ length: 600 }, (_, i) =>
      ({ id: `k${i}`, companyId: 'perl', name: `Kunde ${String(i).padStart(3, '0')}` }) as Customer & { id: string },
    );
    zeige();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), 'Kunde 599');
    expect(screen.getByText('Kunde 599')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anderen Kunden wählen' })).toBeInTheDocument();
  });

  it('lädt beim Öffnen keine Kundenliste — gesucht wird erst, wenn jemand tippt', async () => {
    const { searchCustomers, listCustomersByIds } = await import('@/lib/db/customers');
    vi.mocked(searchCustomers).mockClear();
    vi.mocked(listCustomersByIds).mockClear();
    zeige();
    await formOeffnen();
    await screen.findByLabelText('Kunde');
    expect(searchCustomers).not.toHaveBeenCalled();
    expect(listCustomersByIds).not.toHaveBeenCalled();
  });

  it('ohne gewählten Kunden lässt sich nicht anlegen — ein getippter Name ist kein Kunde', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await formOeffnen();
    await nutzer.type(await screen.findByLabelText('Projektnummer'), '2026-051');
    await nutzer.type(screen.getByLabelText('Kunde'), 'Irgendwer');
    expect((screen.getByLabelText('Kunde') as HTMLInputElement).validationMessage).toBe('Bitte einen Kunden wählen.');
  });
});

describe('Filter mit Namen (Prüflauf 25.09.2026, P4-07)', () => {
  it('nennt die Auswahl „Baustellen filtern“ — ohne Namen hieß sie für die Vorlesehilfe nur „Auswahl“', async () => {
    // Seit „Lot“ Segmente statt einer Auswahlliste; der Name gilt für die Gruppe.
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Familie Huber', status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    expect(await screen.findByRole('group', { name: 'Baustellen filtern' })).toBeInTheDocument();
  });

  it('Gegenprobe: beim ersten Besuch ohne Baustelle gibt es noch nichts zu filtern', async () => {
    zeige();
    expect(await screen.findByRole('heading', { name: 'Deine erste Baustelle.' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Baustellen filtern' })).toBeNull();
  });
});

/*
  TESTBERICHT 30.09.2026, G3, G4, G5, G7 — Anlegen wie in der Akte, Adresse
  aus dem Kunden als Vorschlag, eine Bezeichnung, und die Suche immer.
*/
describe('Baustelle anlegen wie in der Akte (G3, G4, G5)', () => {
  const MIT_ADRESSE = { ...KUNDE, address: 'Hauptstraße 1, 8010 Graz' } as Customer & { id: string };

  it('schlägt die Anschrift des Kunden vor — und wer tippt, ersetzt sie statt anzuhängen', async () => {
    kundenBestand = [MIT_ADRESSE];
    zeige();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    const adresse = screen.getByLabelText('Baustellenadresse');
    expect(adresse).toHaveValue('Hauptstraße 1, 8010 Graz');
    expect(screen.getByText(/Vom Kunden übernommen/)).toBeInTheDocument();

    await userEvent.type(adresse, 'Baustellenweg 5, 8020 Graz');
    expect(adresse).toHaveValue('Baustellenweg 5, 8020 Graz');
    expect(screen.queryByText(/Vom Kunden übernommen/)).toBeNull();
  });

  /*
    D2-C5: eine Hausverwaltung sitzt woanders als ihre Häuser. Bleibt gleich:
    Privatkunde und Kunde ohne Kundenart belegen vor (Fall darüber).
    GEGENPROBE (gesehen): ohne `adresseVomKunden` steht das Büro im Feld.
  */
  it('Unternehmen: die Anschrift wird angeboten, nicht eingetragen (D2-C5)', async () => {
    kundenBestand = [{ ...MIT_ADRESSE, kundenart: 'unternehmen' }];
    zeige();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    const adresse = screen.getByLabelText('Baustellenadresse');
    expect(adresse).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Anschrift des Kunden übernehmen: Hauptstraße 1, 8010 Graz' }));
    expect(adresse).toHaveValue('Hauptstraße 1, 8010 Graz');
  });

  it('Unternehmen: die früheren Baustellen stehen als Vorschlag da, jede einmal (D2-C5)', async () => {
    kundenBestand = [{ ...MIT_ADRESSE, kundenart: 'unternehmen' }];
    const { listProjectsForCustomer } = await import('@/lib/db/customers');
    vi.mocked(listProjectsForCustomer).mockResolvedValueOnce([
      { address: 'Annenstraße 12, 8020 Graz' }, { address: 'Annenstraße 12, 8020 Graz' }, { address: '' }, { address: MIT_ADRESSE.address }, { address: 'Lendplatz 3, 8020 Graz' },
    ] as never);
    zeige();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    const gruppe = within(await screen.findByRole('group', { name: 'Adressen dieses Kunden' }));
    await gruppe.findByRole('button', { name: 'Lendplatz 3, 8020 Graz' });
    expect(gruppe.getAllByRole('button')).toHaveLength(3);
    await userEvent.click(gruppe.getByRole('button', { name: 'Annenstraße 12, 8020 Graz' }));
    expect(screen.getByLabelText('Baustellenadresse')).toHaveValue('Annenstraße 12, 8020 Graz');
    expect(screen.queryByRole('group', { name: 'Adressen dieses Kunden' })).toBeNull();
  });

  it('Privatkunde: die Anschrift steht weiter gleich da (D2-C5)', async () => {
    kundenBestand = [{ ...MIT_ADRESSE, kundenart: 'privat' }];
    zeige();
    await formOeffnen();
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    expect(screen.getByLabelText('Baustellenadresse')).toHaveValue('Hauptstraße 1, 8010 Graz');
  });

  it('Gegenprobe: eine schon getippte Adresse überschreibt die Kundenwahl nicht', async () => {
    kundenBestand = [MIT_ADRESSE];
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Baustellenadresse'), 'Am Bach 3');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    expect(screen.getByLabelText('Baustellenadresse')).toHaveValue('Am Bach 3');
  });

  it('nimmt Bezeichnung und Abrechnung mit, wie die Akte sie kennt', async () => {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Projektnummer'), '2026-050');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.type(screen.getByLabelText(/Bezeichnung/), 'Bad 2. OG');
    await userEvent.selectOptions(screen.getByLabelText('Abrechnung'), 'Pauschal');
    expect(screen.getByLabelText('Beschreibung / Auftragsumfang').tagName).toBe('TEXTAREA');
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][1]).toMatchObject({ bezeichnung: 'Bad 2. OG', billingMode: 'Pauschal' });
  });

  it('Gegenprobe: ohne Angaben keine leeren Zeichenketten für Bezeichnung und Abrechnung', async () => {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByLabelText('Projektnummer'), '2026-051');
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][1].bezeichnung).toBeUndefined();
    expect(lege.mock.calls[0][1].billingMode).toBeUndefined();
  });

  it('zeigt die Bezeichnung in der Zeile: der Kunde ist der Name, sie steht darunter (G4, V11)', async () => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Familie Huber',
        bezeichnung: 'Bad 2. OG', status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    expect((await screen.findByText('Familie Huber')).closest('.zeile-titel')).not.toBeNull();
    expect(screen.getByText(/Bad 2\. OG/).closest('.zeile-meta')).not.toBeNull();
  });
});

describe('Die Suche in der Baustellenliste (G7)', () => {
  it('steht schon bei einer einzigen Baustelle da', async () => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Familie Huber',
        bezeichnung: 'Heizungstausch', status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    const suche = await screen.findByLabelText('Suche');
    await userEvent.type(suche, 'heizung');
    expect(await screen.findByText(/Heizungstausch/)).toBeInTheDocument();
  });

  it('Gegenprobe: ohne Baustellen keine Suche, sondern der Hinweis', async () => {
    zeige();
    expect(await screen.findByText('Deine erste Baustelle.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Suche')).toBeNull();
  });
});

/*
  TESTBERICHT 30.09.2026, M38 — die Projektleitung sieht alle Baustellen und
  kann auf die eigenen einschränken: Leitung ODER Team.
*/
describe('Nur meine Baustellen (M38)', () => {
  const nutzer = authWert.user as { uid: string; role: string };
  const vorher = { ...nutzer };
  afterEach(() => {
    nutzer.role = vorher.role;
    nutzer.uid = vorher.uid;
  });

  beforeEach(() => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: '2026-101', customerName: 'Leitung Huber', status: 'Aktiv',
        projectManagers: ['pl'] },
      { id: 'p2', companyId: 'perl', projectNumber: '2026-102', customerName: 'Team Gruber', status: 'Aktiv',
        assignedEmployees: ['u1', 'pl'] },
      { id: 'p3', companyId: 'perl', projectNumber: '2026-103', customerName: 'Fremd Berger', status: 'Aktiv',
        projectManagers: ['pl2'], assignedEmployees: ['u1'] },
    ] as (Project & { id: string })[];
  });

  it('schränkt die Liste der Projektleitung auf die eigenen ein — Leitung oder Team', async () => {
    nutzer.role = 'Projektleiter';
    nutzer.uid = 'pl';
    zeige();
    // Gezählt werden die Zeilen; bis „Lot“ stand die Zahl im Kartentitel „Alle Baustellen (n)“.
    await screen.findByText('2026-101');
    expect(zeilen()).toHaveLength(3);
    const haken = screen.getByRole('switch', { name: 'Nur meine Baustellen' });
    // Ab Werk aus: die Projektleitung sieht zuerst alle Baustellen.
    expect(haken).not.toBeChecked();

    await userEvent.click(haken);
    await waitFor(() => expect(zeilen()).toHaveLength(2));
    expect(screen.getByText(/2026-101/)).toBeInTheDocument();
    expect(screen.getByText(/2026-102/)).toBeInTheDocument();
    expect(screen.queryByText(/2026-103/)).toBeNull();

    // Wieder aus: alle drei.
    await userEvent.click(haken);
    await waitFor(() => expect(zeilen()).toHaveLength(3));
    expect(screen.getByText(/2026-103/)).toBeInTheDocument();
  });

  it('Gegenprobe: die Geschäftsführung bekommt den Haken gar nicht', async () => {
    zeige();
    await screen.findByText('2026-101');
    expect(zeilen()).toHaveLength(3);
    expect(screen.queryByRole('switch', { name: 'Nur meine Baustellen' })).toBeNull();
  });
});

/*
  LINIE „LOT“ (Schritt E6): Gruppen nach Status mit höchstens 20 Zeilen, die
  Auswahl in der Adresse, Anlegen im Seitenfenster — und Adresse und Telefon
  bleiben in einer ganz antippbaren Zeile ein eigener Tipp.
*/
describe('Baustellenliste in der Linie „Lot“', () => {
  const reihe = (n: number, status: Project['status'], von = 0) =>
    Array.from({ length: n }, (_, i) =>
      ({
        id: `${status}${i + von}`,
        companyId: 'perl',
        projectNumber: `L-${String(i + von).padStart(3, '0')}`,
        customerName: 'Familie Huber',
        status,
      }) as Project & { id: string },
    );

  it('zeigt je Gruppe höchstens 20 Zeilen und dann „und N weitere anzeigen“', async () => {
    baustellen = reihe(25, 'Aktiv');
    zeige();
    await screen.findByText('L-000');
    expect(zeilen()).toHaveLength(20);
    await userEvent.click(screen.getByRole('button', { name: 'und 5 weitere anzeigen' }));
    expect(zeilen()).toHaveLength(25);
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).toBeNull();
  });

  it('Gegenprobe: bei genau 20 Zeilen kein „weitere“', async () => {
    baustellen = reihe(20, 'Aktiv');
    zeige();
    await screen.findByText('L-000');
    expect(zeilen()).toHaveLength(20);
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).toBeNull();
  });

  it('gruppiert nach Status: Aktiv vor Pausiert, Abgeschlossenes erst auf Wunsch', async () => {
    baustellen = [...reihe(1, 'Pausiert', 1), ...reihe(1, 'Aktiv', 2), ...reihe(1, 'Abgeschlossen', 3)];
    zeige();
    await screen.findByText('L-002');
    const titel = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    // Die Zahl steht als Zahl der Gruppe.
    // V11: die aktiven heißen nach dem, was sie brauchen — hier fehlt die Projektleitung.
    expect(titel).toEqual(['1 Braucht dich', '1 Pausiert']);
    expect(screen.queryByText('L-003')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Erledigt' }));
    expect(await screen.findByText('L-003')).toBeInTheDocument();
    expect(screen.queryByText('L-002')).toBeNull();
    expect(screen.getByRole('button', { name: 'Erledigt' })).toHaveAttribute('aria-pressed', 'true');
    // Die Zahl, die bis zum Umbau hinter „Archiv (n)“ stand, steht über der Gruppe.
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('1 Abgeschlossen');
  });

  it('nimmt die Auswahl aus der Adresse — als Lesezeichen gespeichert bleibt sie', async () => {
    baustellen = [...reihe(1, 'Aktiv', 2), ...reihe(1, 'Abgeschlossen', 3)];
    zeige('/admin-projects?stand=archiv');
    expect(await screen.findByText('L-003')).toBeInTheDocument();
    expect(screen.queryByText('L-002')).toBeNull();
  });

  it('Gegenprobe: ein unbekannter Wert in der Adresse gilt als „Aktiv & pausiert“', async () => {
    baustellen = [...reihe(1, 'Aktiv', 2), ...reihe(1, 'Abgeschlossen', 3)];
    zeige('/admin-projects?stand=quatsch');
    expect(await screen.findByText('L-002')).toBeInTheDocument();
    expect(screen.queryByText('L-003')).toBeNull();
  });

  it('hebt Adresse und Telefon über die Zeilenfläche — anrufen bleibt ein Tipp', async () => {
    // jsdom rechnet kein Layout; geprüft wird die Klasse, die sie anhebt.
    baustellen = [{ ...reihe(1, 'Aktiv')[0], address: 'Hauptstraße 1, 8010 Graz', contactPhone: '0664 1234567' }];
    zeige();
    const tel = await screen.findByRole('link', { name: /0664 1234567/ });
    expect(tel.closest('.zeile-griff')).not.toBeNull();
    expect(screen.getByRole('link', { name: /Hauptstraße 1/ }).closest('.zeile-griff')).not.toBeNull();
    // Gegenprobe: der Titel ist die Zeilenfläche selbst, nicht angehoben.
    expect(screen.getByRole('link', { name: /Familie Huber/ }).closest('.zeile-griff')).toBeNull();
  });

  it('legt im Seitenfenster an; Wegklicken behält die Eingaben, „Abbrechen“ verwirft sie', async () => {
    zeige();
    await formOeffnen();
    const fenster = screen.getByRole('dialog', { name: 'Neue Baustelle' });
    await userEvent.type(within(fenster).getByLabelText(/Bezeichnung/), 'Bad 2. OG');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await formOeffnen();
    expect(screen.getByLabelText(/Bezeichnung/)).toHaveValue('Bad 2. OG');
    // Und das Fenster sagt es (D2-B3, E-F11).
    expect(screen.getByRole('button', { name: 'Entwurf verwerfen' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await formOeffnen();
    expect(screen.getByLabelText(/Bezeichnung/)).toHaveValue('');
  });
});

/*
  TESTBERICHT RUNDE 5, M1 — „über oder nahe Budget“ rechnet mit den Summen
  aller Buchungen (`stundenDerBaustellen`). Vorher las die Liste die Buchungen
  selbst, und die Projektleitung bekam davon nur die eigenen.
*/
describe('Filter „über oder nahe Budget“ (Runde 5, M1)', () => {
  beforeEach(() => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'PR-2026-193', customerName: 'Über Budget', status: 'Aktiv', estimatedHours: 8 },
      { id: 'p2', companyId: 'perl', projectNumber: 'PR-2026-194', customerName: 'Im Rahmen', status: 'Aktiv', estimatedHours: 8 },
      { id: 'p3', companyId: 'perl', projectNumber: 'PR-2026-195', customerName: 'Ohne Budget', status: 'Aktiv' },
    ] as (Project & { id: string })[];
    stundenDerBaustellen.mockClear();
    stundenDerBaustellen.mockImplementation(async () => [
      { projectNumber: '2026-193', userId: 'u1', userName: 'Max', art: 'fach' as const, minuten: 600, zuletzt: '2026-09-01' },
      { projectNumber: '2026-193', userId: 'u2', userName: 'Anton', art: 'fach' as const, minuten: 525, zuletzt: '2026-09-02' },
      { projectNumber: '2026-194', userId: 'u1', userName: 'Max', art: 'fach' as const, minuten: 60, zuletzt: '2026-09-01' },
      // Helferstunden laufen nicht gegen das Budget.
      { projectNumber: '2026-194', userId: 'u3', userName: 'Hans', art: 'helfer' as const, minuten: 900, zuletzt: '2026-09-01' },
    ]);
  });

  it('zeigt nur die Baustelle über 90 % — gefragt wird nur nach Baustellen mit Budget', async () => {
    zeige('/admin-projects?filter=budget');
    await screen.findByText('PR-2026-193');
    await waitFor(() => expect(zeilen()).toHaveLength(1));
    expect(screen.queryByText('PR-2026-194')).toBeNull();
    // Die Lage über alle mit Budget rechnet die Datenbank; die Zeilen fragen nur ihre eigenen Stunden.
    expect(stundenDerBaustellenRoh.mock.calls).toContainEqual([['PR-2026-193', 'PR-2026-194']]);
    await waitFor(() => expect(stundenDerBaustellen.mock.calls).toContainEqual([['PR-2026-193']]));
  });
});

// Testbericht Runde 5, G8: die Seite hatte keine „Hilfe zu dieser Seite“.
describe('Hilfe zu dieser Seite (Runde 5, G8)', () => {
  it('erklärt, was die Zeile öffnet und wonach gesucht wird', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(await screen.findByText(/Gesucht wird nach\s+Nummer, Bezeichnung, Adresse und Kunde/)).toBeInTheDocument();
  });
});

/*
  ERST MIT DER BELEGSCHAFT (11.10.2026). Beim zweiten Besuch kamen die
  Baustellen als Live-Liste sofort, die Namen erst danach — dazwischen stand
  „Keine Projektleitung zugeteilt“ an einer Baustelle mit Projektleitung.
  Gegenprobe: gegen den Stand davor rot.
*/
describe('Baustellen — Zeilen erst mit der Belegschaft', () => {
  const geleitet = {
    id: 'p-l', companyId: 'perl', projectNumber: '2026-050', customerName: 'Familie Leitner', status: 'Aktiv',
    assignedEmployees: [], projectManagers: ['u1'],
  } as unknown as Project & { id: string };
  afterEach(() => {
    vi.mocked(listUsers).mockImplementation(async () => {
      if (ladefehler) throw new Error('kein Netz');
      return [MONTEUR];
    });
  });

  it('sagt nie „Ohne Projektleitung“, solange die Namen laden', async () => {
    baustellen = [geleitet];
    let freigeben: () => void = () => undefined;
    vi.mocked(listUsers).mockImplementation(() => new Promise((fertig) => { freigeben = () => fertig([MONTEUR]); }));
    zeige();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    // Seit dem Design-Entwurf (Punkt 3) steht das als Zustand „Ohne Projektleitung“ rechts in der Zeile.
    expect(screen.queryByText('Ohne Projektleitung')).not.toBeInTheDocument();
    await act(async () => { freigeben(); });
    expect(await screen.findByText(/Projektleitung: Max Mustermann/)).toBeInTheDocument();
  });

  it('beim zweiten Besuch stehen die Namen sofort da', async () => {
    zwischenspeicherFuer('gf', 'perl');
    baustellen = [geleitet];
    const erst = zeige();
    expect(await screen.findByText(/Projektleitung: Max Mustermann/)).toBeInTheDocument();
    erst.unmount();
    vi.mocked(listUsers).mockImplementation(() => new Promise(() => undefined));
    zeige();
    expect(await screen.findByText(/Projektleitung: Max Mustermann/)).toBeInTheDocument();
  });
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
  ZEILEN GLEICH GEBAUT (Design-Entwurf vom 25.10.2026, Punkt 3): Name fett,
  Nummer grau daneben ohne Klammer, eine Detailzeile, Zustand und Wert in
  festen Spalten rechts — und nie „⋯“ und „›“ nebeneinander.
*/
describe('Baustellen — die Zeile', () => {
  it('Name und Nummer ohne Klammer, Budget als Zahl, ohne Pfeil neben dem ⋯', async () => {
    baustellen = [{
      id: 'p-z', companyId: 'perl', projectNumber: '2026-077', customerName: 'Familie Zeiler', status: 'Aktiv',
      assignedEmployees: ['u1'], projectManagers: ['u1'], estimatedHours: 40,
    } as unknown as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText('2026-077')).closest('li')!;
    expect(within(zeile).getByText('2026-077')).toHaveClass('zeile-nr');
    expect(zeile.textContent).not.toContain('(2026-077)');
    // Nichts gebucht: die Zahl sagt es, keine leere Messlatte (14.11.2026).
    await waitFor(() => expect(within(zeile).getByText('nichts gebucht')).toBeInTheDocument());
    expect(within(zeile).getByText('nichts gebucht').closest('.zeile-wert')).toHaveTextContent('0 / 40 h');
    expect(zeile.querySelector('.baustelle-messlatte')).toBeNull();
    expect(zeile.querySelector('.zeile-pfeil')).toBeNull();
    expect(within(zeile).getByRole('button', { name: /Weitere Aktionen/ })).toBeInTheDocument();
    // Eine Detailzeile: Leitung und Team stehen in derselben wie die Adresse.
    expect(zeile.querySelectorAll('.zeile-meta')).toHaveLength(1);
    expect(within(zeile).getByText(/Projektleitung: Max Mustermann/).closest('.zeile-meta')).not.toBeNull();
    expect(within(zeile).getByText(/Team: Max Mustermann/).closest('.zeile-meta')).not.toBeNull();
  });

  /*
    GEBUCHT VON BUDGET ALS ZAHL, AUFFÄLLIGES ALS ZUSTAND (14.11.2026, statt der
    schmalen Maßlinie): die Liste beantwortet „wo wird es eng?“. Gleiche
    Schwellen wie die Kennzahlen „Über Budget“ und „Ab 90 %“.
  */
  it('gebucht von Budget in Mono mit Anteil; im Rahmen ohne Zustand', async () => {
    stundenDerBaustellen.mockImplementation(async () => [
      { projectNumber: '2026-002', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 750, zuletzt: '2026-09-01' },
    ]);
    baustellen = [{
      id: 'p-m', companyId: 'perl', projectNumber: '2026-002', customerName: 'Familie Mitte', status: 'Aktiv',
      assignedEmployees: ['u1'], projectManagers: ['u1'], estimatedHours: 40,
    } as unknown as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText('2026-002')).closest('li')!;
    const wert = await waitFor(() => {
      const w = zeile.querySelector('.zeile-wert');
      expect(w).toHaveTextContent('12,5 / 40 hgebucht · 31 %');
      return w!;
    });
    expect(wert.querySelector('small')).toHaveTextContent('gebucht · 31 %');
    expect(zeile.querySelector('.zeile-zustand')).toBeNull();
    // Gegenprobe zur leeren Zeile oben: ab der ersten Stunde steht die Messlatte (V11).
    expect(zeile.querySelector('.baustelle-messlatte')).not.toBeNull();
  });

  it('ab 90 % „Nahe am Budget“, darüber die Überschreitung in Stunden — als Zustand', async () => {
    stundenDerBaustellen.mockImplementation(async () => [
      { projectNumber: '2026-001', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 480, zuletzt: '2026-09-01' },
      { projectNumber: '2026-003', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 570, zuletzt: '2026-09-01' },
    ]);
    baustellen = [
      { id: 'p-u', companyId: 'perl', projectNumber: '2026-001', customerName: 'Familie Über', status: 'Aktiv',
        assignedEmployees: ['u1'], projectManagers: ['u1'], estimatedHours: 6 },
      { id: 'p-n', companyId: 'perl', projectNumber: '2026-003', customerName: 'Familie Nah', status: 'Aktiv',
        assignedEmployees: ['u1'], projectManagers: ['u1'], estimatedHours: 10 },
    ] as unknown as (Project & { id: string })[];
    zeige();
    // Mit dem Budgetstand zieht die Zeile nach „Braucht dich“ (V11) — deshalb erst danach greifen.
    const ueber = (await screen.findByText('+2,0 h über Budget')).closest('li')!;
    expect(within(ueber).getByText('2026-001')).toBeInTheDocument();
    expect(within(ueber).getByText('+2,0 h über Budget').closest('.zeile-zustand')).not.toBeNull();
    expect(ueber.querySelector('.zeile-wert')).toHaveTextContent('8 / 6 hgebucht · 133 %');
    const nah = screen.getByText('2026-003').closest('li')!;
    expect(within(nah).getByText('Nahe am Budget').closest('.zeile-zustand')).not.toBeNull();
    // Gleich geblieben: „Ohne Projektleitung“ steht weiter in derselben Spalte.
  });

  it('gleich geblieben: ohne Projektleitung steht der Zustand — neben einem Budgetzustand', async () => {
    stundenDerBaustellen.mockImplementation(async () => [
      { projectNumber: '2026-004', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 480, zuletzt: '2026-09-01' },
    ]);
    baustellen = [{
      id: 'p-o', companyId: 'perl', projectNumber: '2026-004', customerName: 'Familie Ohne', status: 'Aktiv',
      assignedEmployees: ['u1'], projectManagers: [], estimatedHours: 6,
    } as unknown as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText('2026-004')).closest('li')!;
    await waitFor(() => expect(within(zeile).getByText('+2,0 h über Budget')).toBeInTheDocument());
    expect(within(zeile).getByText('Ohne Projektleitung').closest('.zeile-zustand')).not.toBeNull();
  });

  it('Gegenprobe: kommt der Budgetstand nicht, steht das Budget allein als Zahl — kein Zustand geraten', async () => {
    stundenDerBaustellen.mockRejectedValueOnce(new Error('weg'));
    baustellen = [{
      id: 'p-z', companyId: 'perl', projectNumber: '2026-077', customerName: 'Familie Zeiler', status: 'Aktiv',
      assignedEmployees: ['u1'], projectManagers: ['u1'], estimatedHours: 40,
    } as unknown as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText('2026-077')).closest('li')!;
    await waitFor(() => expect(stundenDerBaustellen).toHaveBeenCalled());
    expect(within(zeile).getByText('Budget').closest('.zeile-wert')).toHaveTextContent('40 h');
    expect(within(zeile).queryByRole('img', { name: /gebucht/ })).toBeNull();
    // Ohne Stand fehlen die Budgetfelder im Schriftfeld, statt eine Null zu raten.
    expect(screen.queryByText('Über Budget')).toBeNull();
  });

  /*
    ZWEI ZEILEN STATT EINER, DIE UMBRICHT (Auftrag 04.11.2026: „eng, viel
    Text, wenig Abstände“): wo und wen anrufen, darunter wer dran ist; das
    Team gekürzt, die übrigen Namen für den Vorleser.
  */
  it('Adresse und Telefon in einer Zeile, Leitung und Team in der nächsten — das Team ab drei gekürzt', async () => {
    vi.mocked(listUsers).mockImplementation(async () => [
      MONTEUR,
      { ...MONTEUR, id: 'u2', uid: 'u2', name: 'Lena Lehner' },
      { ...MONTEUR, id: 'u3', uid: 'u3', name: 'Otto Obermair' },
      { ...MONTEUR, id: 'u4', uid: 'u4', name: 'Paul Pichler' },
    ] as AppUser[]);
    baustellen = [{
      id: 'p-t', companyId: 'perl', projectNumber: '2026-090', customerName: 'Familie Team', status: 'Aktiv',
      address: 'Hauptstraße 1, 8200 Gleisdorf', contactPhone: '0664 1234567',
      assignedEmployees: ['u1', 'u2', 'u3', 'u4'], projectManagers: ['u1'], estimatedHours: 40,
    } as unknown as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText('2026-090')).closest('li')!;
    await within(zeile).findByText(/Projektleitung: Max Mustermann/);
    const zeilen = zeile.querySelectorAll('.zeile-meta .baustelle-zeile');
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0]).toHaveTextContent('Hauptstraße 1, 8200 Gleisdorf');
    expect(zeilen[0]).toHaveTextContent('0664');
    expect(zeilen[0]).not.toHaveTextContent('Projektleitung');
    expect(zeilen[1]).toHaveTextContent('Projektleitung: Max Mustermann');
    const team = within(zeile).getByText(/Team: Max Mustermann, Lena Lehner/);
    expect(team).toHaveTextContent('Team: Max Mustermann, Lena Lehner +2');
    expect(within(team).getByText(', Otto Obermair, Paul Pichler')).toHaveClass('sr-only');
    // Gestapelt: Zustand und Wert in eigener Spalte, das „⋯“ für sich.
    expect(zeile).toHaveClass('zeile-gestapelt');
    // Seit 14.11.2026 das Budget als Zahl statt Maßlinie — in derselben Spalte.
    await waitFor(() => expect(zeile.querySelector('.zeile-stand .zeile-wert')).toHaveTextContent('40 h'));
    expect(within(zeile.querySelector('.zeile-aktionen') as HTMLElement).getByRole('button', { name: /Weitere Aktionen/ })).toBeInTheDocument();
  });

  it('Gegenprobe: bis zwei Leute steht das Team ganz da, ohne „+“; ohne Adresse und Telefon keine leere Zeile', async () => {
    vi.mocked(listUsers).mockImplementation(async () => [MONTEUR, { ...MONTEUR, id: 'u2', uid: 'u2', name: 'Lena Lehner' }] as AppUser[]);
    baustellen = [{
      id: 'p-z', companyId: 'perl', projectNumber: '2026-091', customerName: 'Familie Zwei', status: 'Aktiv',
      assignedEmployees: ['u1', 'u2'], projectManagers: [],
    } as unknown as Project & { id: string }];
    zeige();
    const zeile = (await screen.findByText('2026-091')).closest('li')!;
    const team = await within(zeile).findByText(/Team: Max Mustermann, Lena Lehner/);
    expect(team.textContent).toBe('Team: Max Mustermann, Lena Lehner');
    expect(zeile.querySelectorAll('.baustelle-zeile')).toHaveLength(1);
  });

  /*
    AM HANDY EINE ZEILE UNTER DEM NAMEN (V11, zweite Runde): Bezeichnung oder
    Ort. Adresse und Telefon liegen im ⋯ einen Tipp entfernt, Leitung und Team
    in der Akte. Gegenprobe ist die Prüfung darüber: breit steht alles da.
  */
  it('Handy: Name, Bezeichnung und Stunden — Route und Anrufen im ⋯, Leitung und Team nicht in der Zeile', async () => {
    stundenDerBaustellen.mockImplementation(async () => [
      { projectNumber: '2026-092', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 750, zuletzt: '2026-09-01' },
    ]);
    const grund = {
      id: 'p-h', companyId: 'perl', projectNumber: '2026-092', customerName: 'Familie Handy', bezeichnung: 'Bad 2. OG', status: 'Aktiv',
      address: 'Hauptstraße 1, 8200 Gleisdorf', contactPhone: '0664 1234567',
      assignedEmployees: ['u1'], projectManagers: ['u1'], estimatedHours: 40,
    } as unknown as Project & { id: string };
    await amHandy(async () => {
      baustellen = [grund];
      const v = zeige();
      let zeile = (await screen.findByText('2026-092')).closest('li')!;
      expect(zeile.querySelector('.zeile-titel')).toHaveTextContent('Familie Handy');
      expect(zeile.querySelector('.zeile-meta')).toHaveTextContent(/^Bad 2\. OG$/);
      await waitFor(() => expect(zeile.querySelector('.baustelle-stunden')).toHaveTextContent('12,5 / 40 h'));
      expect(zeile).not.toHaveTextContent('Projektleitung');
      expect(zeile.querySelector('a[href^="tel:"]')).toBeNull();
      await userEvent.click(within(zeile).getByRole('button', { name: /Weitere Aktionen/ }));
      expect(screen.getByRole('menuitem', { name: 'Route' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Anrufen' })).toHaveAttribute('href', expect.stringMatching(/^tel:/));
      v.unmount();
      // Ohne Bezeichnung steht dort der Ort; ohne Telefon bietet das Menü keines an.
      baustellen = [{ ...grund, bezeichnung: undefined, contactPhone: undefined }];
      zeige();
      zeile = (await screen.findByText('2026-092')).closest('li')!;
      expect(zeile.querySelector('.zeile-meta')).toHaveTextContent(/^Hauptstraße 1, 8200 Gleisdorf$/);
      await userEvent.click(within(zeile).getByRole('button', { name: /Weitere Aktionen/ }));
      expect(screen.queryByRole('menuitem', { name: 'Anrufen' })).toBeNull();
    });
  });

  it('ohne Leitung steht „Ohne Projektleitung“ als Achtung in der Zustandsspalte', async () => {
    baustellen = [{
      id: 'p-o', companyId: 'perl', projectNumber: '2026-078', customerName: 'Familie Ohne', status: 'Aktiv',
      assignedEmployees: [], projectManagers: [],
    } as unknown as Project & { id: string }];
    zeige();
    const zustand = await screen.findByText('Ohne Projektleitung');
    expect(zustand).toHaveClass('stand', 'stand-warn');
    expect(zustand.closest('.zeile-zustand')).not.toBeNull();
  });
});


/*
  LEERZUSTÄNDE MIT NÄCHSTEM SCHRITT (29.10.2026): nicht geladen ist nicht
  „noch keine“; die erste Baustelle bekommt Zeichnung, Überschrift und
  „Neue Baustelle“; eine Suche ohne Treffer ihr Zurücksetzen.
*/
describe('Baustellen — leer', () => {
  it('nicht geladen: der Fehler steht an der Liste — nicht „Noch keine Baustellen angelegt.“', async () => {
    abofehler = 'Die Baustellen konnten nicht geladen werden.';
    zeige();
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Baustellen konnten nicht geladen werden.');
    expect(screen.queryByText(/Noch keine Baustellen/)).toBeNull();
    expect(document.querySelector('.lot-erstnutzung')).toBeNull();
  });

  it('Erstnutzung: Zeichnung „bau“, Überschrift — und „Neue Baustelle“ öffnet das Formular', async () => {
    zeige();
    const ueberschrift = await screen.findByRole('heading', { level: 2, name: 'Deine erste Baustelle.' });
    const leer = ueberschrift.parentElement!;
    expect(leer.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'bau');
    expect(within(leer).getByText(/Auftrag, Einsätze, Pläne und Belege/)).toBeInTheDocument();
    const knopf = within(leer).getByRole('button', { name: 'Neue Baustelle' });
    // Am Handy steht derselbe Knopf schon im Daumenbereich des Seitenkopfs.
    expect(knopf.parentElement).toHaveClass('lot-naechster-schritt-breit');
    await userEvent.click(knopf);
    expect(screen.getByRole('dialog', { name: 'Neue Baustelle' })).toBeInTheDocument();
  });

  it('Suche ohne Treffer: Zeichnung „suche“ — „Suche zurücksetzen“ leert das Feld', async () => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Familie Huber',
        bezeichnung: 'Heizungstausch', status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    const suche = await screen.findByLabelText('Suche');
    await userEvent.type(suche, 'Zzzz');
    const leer = (await screen.findByRole('heading', { level: 2, name: 'Keine passenden Baustellen.' })).parentElement!;
    expect(within(leer).getByText('Gesucht wurde „Zzzz“ in Kunde, Nummer und Adresse.')).toBeInTheDocument();
    expect(leer.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'suche');
    expect(within(leer).queryByRole('button', { name: 'Neue Baustelle' })).toBeNull();
    await userEvent.click(within(leer).getByRole('button', { name: 'Suche zurücksetzen' }));
    expect(screen.getByLabelText('Suche')).toHaveValue('');
    expect(await screen.findByText(/Heizungstausch/)).toBeInTheDocument();
  });
});

/*
  DIE FILTER DER STARTSEITE ÜBER ALLE LAUFENDEN BAUSTELLEN (Prüfbericht
  09.11.2026). Die Liste hält die zuletzt angelegten 300; die Startseite
  zählt „Ende überschritten“ und „ohne Projektleiter“ über alle laufenden.
  Eine ältere aktive Baustelle fehlte dann genau auf der Seite, auf die die
  Startseite führt. Gegenprobe: gegen den Stand davor fehlt sie (rot).
*/
describe('Filter von der Startseite — über alle laufenden Baustellen', () => {
  const neu = {
    id: 'p-neu', companyId: 'perl', projectNumber: '2026-300', customerName: 'Neu GmbH', status: 'Aktiv',
    projectManagers: ['u1'], createdAt: Date.parse('2026-08-30T08:00:00Z'),
  } as unknown as Project & { id: string };
  // Älter als die geladenen 300: nur `listActiveProjects` kennt sie.
  const alt = {
    id: 'p-alt', companyId: 'perl', projectNumber: '2023-007', customerName: 'Altbau Gruber', status: 'Aktiv',
    endDate: '2026-06-30', projectManagers: [], createdAt: Date.parse('2023-02-01T08:00:00Z'),
  } as unknown as Project & { id: string };
  const hrefs = () => zeilen().map((a) => a.getAttribute('href'));

  beforeEach(() => {
    baustellen = [neu];
    laufendeExtra = [alt];
  });

  it.each(['ende-ueberschritten', 'ohne-leitung'])('?filter=%s findet auch die ältere aktive Baustelle', async (f) => {
    zeige(`/admin-projects?filter=${f}`);
    await waitFor(() => expect(hrefs()).toEqual(['/admin-projects/p-alt']));
  });

  it('das Schriftfeld zählt wie die Startseite über alle laufenden', async () => {
    zeige();
    const ende = await screen.findByRole('link', { name: /Ende überschritten/ });
    await waitFor(() => expect(ende).toHaveTextContent('Ende überschritten 1'));
    expect(screen.getByRole('link', { name: /Aktiv 2/ })).toHaveAttribute('href', '/admin-projects?filter=aktiv');
  });

  // Seit 15.11.2026 rechnet die Liste über alle: ohne Filter fehlt die ältere aktive nicht mehr hinter den jüngsten 300.
  // V11: sie steht jetzt unter „Braucht dich“ (Ende vorbei, ohne Leitung) und damit vor der neuen, die nach Plan läuft.
  it('ohne Filter steht auch die ältere aktive Baustelle da — unter „Braucht dich“ zuoberst', async () => {
    zeige();
    await waitFor(() => expect(hrefs()).toEqual(['/admin-projects/p-alt', '/admin-projects/p-neu']));
  });

  /*
    Bis 15.11.2026 auch „kommen die laufenden nicht, sagt es die Seite“: die
    laufenden kamen eigens. Jetzt kommt alles in einer Antwort der Datenbank;
    scheitert sie, steht der Ladefehler an der Liste (oben).
  */
});

/*
  „BRAUCHT DICH“ UND „LÄUFT NACH PLAN“ (V11). Geteilt wird nur, was die App
  weiß. Gegenprobe: ohne die Teilung heißt die Gruppe immer „Aktiv“ und
  „Ende … vorbei“ steht an keiner Zeile.
*/
describe('Aktive Baustellen: braucht dich / läuft nach Plan (V11)', () => {
  const bau = (nr: string, mehr: Partial<Project> = {}) => ({
    id: `p-${nr}`, companyId: 'perl', projectNumber: nr, customerName: 'Familie Huber', status: 'Aktiv',
    projectManagers: ['u1'], ...mehr,
  }) as unknown as Project & { id: string };
  const titel = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

  it('überschrittenes Ende und Budget brauchen dich; was im Rahmen ist, läuft nach Plan — mit Messlatte nur, wo gebucht ist', async () => {
    stundenDerBaustellen.mockImplementation(async () => [
      { projectNumber: 'N-1', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 570, zuletzt: '2026-09-01' },
      { projectNumber: 'N-3', userId: 'u1', userName: 'Max Mustermann', art: 'fach' as const, minuten: 60, zuletzt: '2026-09-01' },
    ]);
    baustellen = [bau('N-1', { estimatedHours: 10 }), bau('N-2', { endDate: '2020-01-31' }), bau('N-3', { estimatedHours: 10 }), bau('N-4', { estimatedHours: 10 }), bau('N-5')];
    zeige();
    await screen.findByText('Nahe am Budget');
    expect(titel()).toEqual(['2 Braucht dich', '3 Läuft nach Plan']);
    const zeile = (nr: string) => screen.getByText(nr).closest('li') as HTMLElement;
    expect(within(zeile('N-2')).getByText(/^Ende .*31\.01\..* vorbei$/)).toBeInTheDocument();
    expect(zeile('N-1').querySelector('.messlatte')).not.toBeNull();
    expect(zeile('N-3').querySelector('.messlatte')).not.toBeNull();
    expect(zeile('N-4').querySelector('.messlatte')).toBeNull();
    expect(zeile('N-5').querySelector('.messlatte')).toBeNull();
  });

  it('wer den Budgetstand nicht sehen darf, liest keine Behauptung: eine Gruppe „Aktiv“', async () => {
    laufendFehler = true;
    baustellen = [bau('N-1', { estimatedHours: 10 }), bau('N-2')];
    zeige();
    await screen.findByText('N-1');
    expect(titel()).toEqual(['2 Aktiv']);
  });

  /* Über ALLE geteilt: vorher teilte der Browser nur die geladenen 20 — die 25. Baustelle über Budget fehlte unter „Braucht dich“ (rot). */
  it('eine Baustelle über Budget steht unter „Braucht dich“, auch wenn 25 jüngere nach Plan laufen', async () => {
    stundenDerBaustellen.mockImplementation(async () => []);
    baustellen = [
      ...Array.from({ length: 25 }, (_, i) => bau(`J-${i}`, { createdAt: Date.parse('2026-08-01') + i } as Partial<Project>)),
      bau('ALT', { endDate: '2020-01-31', createdAt: Date.parse('2024-01-01') } as Partial<Project>),
    ];
    zeige();
    expect(await screen.findByText('ALT')).toBeInTheDocument();
    expect(titel()).toEqual(['1 Braucht dich', '25 Läuft nach Plan']);
    expect(screen.getByRole('button', { name: 'und 5 weitere anzeigen' })).toBeInTheDocument();
  });

  it('beim Suchen bleibt es bei einer Gruppe — Treffer außerhalb der Liste haben keinen Budgetstand', async () => {
    stundenDerBaustellen.mockImplementation(async () => []);
    baustellen = [bau('N-1'), bau('N-2', { projectManagers: [] })];
    zeige();
    await screen.findByRole('heading', { name: '1 Läuft nach Plan' });
    await userEvent.type(screen.getByLabelText('Suche'), 'N-');
    await waitFor(() => expect(titel()).toEqual(['2 Aktiv']));
  });
});

/*
  P8 (Durchsicht 15.11.2026): der Filter „ohne Einsatz“ nimmt die Antwort der
  Datenbank — wie der Zähler der Startseite. Gegenprobe: vorher rechnete er
  über alle Einsätze mit Grenze 3.000 und zeigte ab dort fast jede aktive
  Baustelle.
*/
describe('Filter „ohne Einsatz“ (P8)', () => {
  it('zeigt genau die Baustellen, die die Datenbank nennt', async () => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: '2026-001', customerName: 'Familie Huber', status: 'Aktiv' } as Project & { id: string },
      { id: 'p2', companyId: 'perl', projectNumber: '2026-002', customerName: 'Firma Gruber', status: 'Aktiv' } as Project & { id: string },
    ];
    ohneEinsatz.mockResolvedValue([{ projectNumber: '2026-002' }]);
    zeige('/admin-projects?filter=ohne-einsatz');
    await waitFor(() => expect(zeilen().map((a) => a.getAttribute('href'))).toEqual(['/admin-projects/p2']));
    expect(ohneEinsatz).toHaveBeenCalledWith('2026-09-01');
    ohneEinsatz.mockResolvedValue([]);
  });
});

/* V3 (Durchsicht 15.11.2026): „Neue Baustelle“ aus der Kundenakte — Kunde vorbelegt. */
describe('Neu für diesen Kunden (V3)', () => {
  it('öffnet „Neue Baustelle“ mit dem Kunden der Akte', async () => {
    zeige('/admin-projects?neu=fuer&kunde=k1');
    expect(await screen.findByRole('button', { name: 'Anderen Kunden wählen' })).toBeInTheDocument();
    expect(screen.getAllByText('Familie Huber').length).toBeGreaterThan(0);
  });

  /* D2-I3. GEGENPROBE (gesehen): vorher blieb man in der Baustellenliste stehen. */
  it('Abbrechen führt zurück in die Akte, aus der „Neue Baustelle“ kam', async () => {
    zeige('/admin-projects?neu=fuer&kunde=k1');
    await screen.findByRole('button', { name: 'Anderen Kunden wählen' });
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.getByTestId('ort')).toHaveTextContent('/customers/k1'));
  });

  it('bleibt gleich: aus der Liste geöffnet bleibt Abbrechen in der Liste', async () => {
    zeige();
    await formOeffnen();
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByTestId('ort')).toHaveTextContent('/admin-projects');
  });

  it('der halbe Auftrag aus der Liste mischt sich nicht in die Vorbelegung der Akte', async () => {
    const { unmount } = zeige();
    await formOeffnen();
    await userEvent.type(screen.getByLabelText(/Bezeichnung/), 'Bad 2. OG');
    unmount();
    zeige('/admin-projects?neu=fuer&kunde=k1');
    await screen.findByRole('button', { name: 'Anderen Kunden wählen' });
    expect(screen.getByLabelText(/Bezeichnung/)).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Entwurf verwerfen' })).toBeNull();
  });
});

/*
  NACHARBEIT L8 (17.11.2026): die Suche der Baustellen steht in der Adresse
  wie bei Kunden, Angeboten und Wartungen; der Rückweg aus der Akte nimmt sie
  mit. GEGENPROBE (Erwartung): vorher sind die ersten beiden Fälle rot.
*/
describe('Baustellen: Suche in der Adresse', () => {
  function MitAdresse({ adresse }: { adresse: string }) {
    return (
      <MemoryRouter initialEntries={[adresse]}>
        <ToastProvider>
          <AdminProjectsView />
          <AdresseZeigen />
        </ToastProvider>
      </MemoryRouter>
    );
  }
  function AdresseZeigen() {
    const ort = useLocation();
    return <output data-testid="adresse">{ort.search}</output>;
  }
  beforeEach(() => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0001', customerName: 'Familie Huber', status: 'Aktiv' } as Project & { id: string },
    ];
  });

  it('getippt steht sie in der Adresse', async () => {
    render(<MitAdresse adresse="/admin-projects" />);
    await userEvent.type(await screen.findByLabelText('Suche'), 'Hub');
    expect(screen.getByTestId('adresse').textContent).toBe('?suche=Hub');
  });

  it('aus der Adresse steht sie im Feld', async () => {
    render(<MitAdresse adresse="/admin-projects?suche=Huber" />);
    expect(await screen.findByLabelText('Suche')).toHaveValue('Huber');
  });

  it('bleibt gleich: ein Tiefenlink sucht und zeigt „Alle“ — weitertippen behält „Alle“', async () => {
    render(<MitAdresse adresse="/admin-projects?baustelle=B-2026-0001" />);
    const feld = await screen.findByLabelText('Suche');
    expect(feld).toHaveValue('B-2026-0001');
    await userEvent.type(feld, '1');
    const p = new URLSearchParams(screen.getByTestId('adresse').textContent!);
    expect(p.get('stand')).toBe('alle');
    expect(p.get('suche')).toBe('B-2026-00011');
    expect(p.has('baustelle')).toBe(false);
  });
});

/* Befund aus G12 (Durchsicht 15.11.2026): der Vorschlag nimmt das Jahr, in dem der Server vergibt. */
describe('Nummernvorschlag mit dem Jahr vom Server', () => {
  it('schlägt Jahr und nächste Zahl des Servers vor — nicht das Jahr des Geräts', async () => {
    // Gerät: 2026 (fester Tag oben). Server: 2031, der Zähler stünde bei 7.
    naechsteNummernImJahr.mockResolvedValue({ jahr: 2031, rechnung: 1001, angebot: 1, baustelle: 7 });
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0004', customerName: 'Familie Huber', customerId: 'k1', status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    await formOeffnen();
    const feld = (await screen.findByLabelText('Projektnummer')) as HTMLInputElement;
    await waitFor(() => expect(feld.value).toBe('B-2031-0007'));
    expect(screen.queryByText(/Beispiel ohne Verbindung/)).toBeNull();
  });

  it('bleibt gleich ohne Verbindung: Jahr des Geräts, Nummer aus der Liste — als Beispiel gekennzeichnet', async () => {
    baustellen = [
      { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0004', customerName: 'Familie Huber', customerId: 'k1', status: 'Aktiv' } as Project & { id: string },
    ];
    zeige();
    await formOeffnen();
    const feld = (await screen.findByLabelText('Projektnummer')) as HTMLInputElement;
    await waitFor(() => expect(feld.value).toBe('B-2026-0005'));
    expect(screen.getByText(/Beispiel ohne Verbindung zum Server \(Jahr vom Gerät\)/)).toBeInTheDocument();
  });
});

/*
  ZWEITER VERSUCH NACH VERLORENER ANTWORT (Prüfung 24.12.2026, Material, Fund 9):
  dieselbe Kennung, bis der Eintrag angekommen oder das Formular verworfen ist.
  GEGENPROBE (gesehen, am Code von vorher): keine Kennung, also zwei Einträge.
*/
describe('Neue Baustelle — die Kennung', () => {
  const ausfuellen = async (nummer?: string) => {
    await formOeffnen();
    if (nummer) {
      // Der Vorschlag steht auch bei der zweiten Baustelle da — vorher blieb das Feld nach dem Anlegen leer.
      await userEvent.clear(screen.getByLabelText('Projektnummer'));
      await userEvent.type(screen.getByLabelText('Projektnummer'), nummer);
    }
    await kundeWaehlen(userEvent.setup(), KUNDE.name);
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
  };

  it('zweiter Versuch: dieselbe Kennung und dieselbe Nummer, der Zähler vergibt keine zweite', async () => {
    reserviere.mockResolvedValueOnce('B-2026-0007').mockResolvedValue('B-2026-0008');
    anlegeFehler = 'Failed to fetch';
    zeige();
    await ausfuellen();
    await screen.findByText(/Keine Verbindung/);
    anlegeFehler = null;
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(2));
    expect(lege.mock.calls.map((c) => (c[1] as { projectNumber: string }).projectNumber)).toEqual(['B-2026-0007', 'B-2026-0007']);
    expect(kennungen[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(kennungen[1]).toBe(kennungen[0]);

    // Die nächste Baustelle ist eine neue.
    await waitFor(() => expect(screen.queryByLabelText('Projektnummer')).toBeNull());
    await ausfuellen('BT-78');
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(3));
    expect((lege.mock.calls[2][1] as { projectNumber: string }).projectNumber).toBe('BT-78');
    expect(kennungen[2]).not.toBe(kennungen[0]);
  });

  it('bleibt gleich: war die Nummer schon vergeben, holt der nächste Versuch eine neue', async () => {
    reserviere.mockResolvedValueOnce('B-2026-0007').mockResolvedValue('B-2026-0008');
    anlegeFehler = 'duplicate key value violates unique constraint "projects_nummer_je_betrieb"';
    zeige();
    await ausfuellen();
    await screen.findByText(/B-2026-0007 ist schon vergeben/);
    anlegeFehler = null;
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(2));
    expect((lege.mock.calls[1][1] as { projectNumber: string }).projectNumber).toBe('B-2026-0008');
  });

  // GEGENPROBE (gesehen): vorher dieselbe Kennung und Nummer — die Baustelle des ersten Kunden wäre überschrieben.
  it('mit einem anderen Kunden ist es eine andere Baustelle (K4)', async () => {
    kundenBestand = [KUNDE, { ...KUNDE, id: 'k9', name: 'Familie Moser' }];
    reserviere.mockResolvedValueOnce('B-2026-0007').mockResolvedValue('B-2026-0008');
    anlegeFehler = 'Failed to fetch';
    zeige();
    await ausfuellen();
    await screen.findByText(/Keine Verbindung/);
    anlegeFehler = null;
    await kundeWaehlen(userEvent.setup(), 'Familie Moser');
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle anlegen' }));
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(2));
    expect(lege.mock.calls[1][1]).toMatchObject({ customerId: 'k9', projectNumber: 'B-2026-0008' });
    expect(kennungen[1]).not.toBe(kennungen[0]);
  });

  it('nach „Abbrechen“ überschreibt die nächste Baustelle die vorige nicht', async () => {
    reserviere.mockResolvedValueOnce('B-2026-0007').mockResolvedValue('B-2026-0008');
    anlegeFehler = 'Failed to fetch';
    zeige();
    await ausfuellen();
    await screen.findByText(/Keine Verbindung/);
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    anlegeFehler = null;
    await ausfuellen('BT-78');
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(2));
    expect(kennungen[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(kennungen[1]).not.toBe(kennungen[0]);
  });
});
