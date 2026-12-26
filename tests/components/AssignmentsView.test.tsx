import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, Assignment, EinsatzMaterial, Material, Project, RuestPosition, Vacation } from '@/types';
import AssignmentsView from '@/features/assignments/AssignmentsView';
import { listTermineImZeitraum } from '@/lib/db/termine';
import { listUsers } from '@/lib/db/users';
import { listAbwesendInRange } from '@/lib/db/vacations';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { aktualisierenAusloesen } from '@/lib/aktualisieren';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * Die Einsatzplanung — die Ansicht, die als einzige Daten LÖSCHT, und bis
 * jetzt ohne eigenen Test.
 *
 * Das Speichern ist ein „alles weg, dann alles neu" für das Paar aus Tag und
 * Baustelle. Das ist richtig so — aber es heißt, dass ein Speichern mit
 * leerer Auswahl die Planung eines Tages spurlos entfernen würde. Genau
 * daran hängt hier der wichtigste Test.
 */

const PROJEKT: Project & { id: string } = {
  id: 'p1',
  companyId: 'perl',
  projectNumber: '2026-042',
  customerName: 'Familie Huber',
  status: 'Aktiv',
} as Project & { id: string };

const MONTEUR: AppUser = {
  id: 'u1', companyId: 'perl', uid: 'u1', name: 'Max Mustermann', email: 'max@perl.at',
  role: 'Mitarbeiter', active: true, weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5],
} as AppUser;
const KOLLEGE: AppUser = { ...MONTEUR, id: 'u2', uid: 'u2', name: 'Erna Beispiel' } as AppUser;

const HEUTE = '2026-09-01';

let einsaetze: (Assignment & { id: string })[] = [];
let urlaube: (Vacation & { id: string })[] = [];
let ladefehler = false;
let loeschenScheitert = false;

const speichere = vi.fn();
const loesche = vi.fn();

// Termine (Plan 10.4): ohne eigene Prüfung hier leer — geprüft in TermineKarte.test.tsx.
vi.mock('@/lib/db/termine', () => ({
  listTermineImZeitraum: vi.fn(async () => []),
  listTermineDerBaustelle: vi.fn(async () => []),
  listTermineDesKunden: vi.fn(async () => []),
  terminAnlegen: vi.fn(async () => 'neu'),
  terminAendern: vi.fn(async () => undefined),
  terminLoeschen: vi.fn(async () => undefined),
}));
vi.mock('@/lib/db/projects', () => ({
  listActiveProjects: vi.fn(async () => [PROJEKT]),
  listProjectsByNumbers: vi.fn(async () => {
    if (ladefehler) throw new Error('kein Netz');
    return [PROJEKT];
  }),
}));
let personen: AppUser[] = [MONTEUR, KOLLEGE];
vi.mock('@/lib/db/users', () => ({ listUsers: vi.fn(async () => personen) }));
/*
  DIE ABWESENHEITEN kommen aus `wochenplan_abwesend`: Urlaub, Zeitausgleich,
  Krankmeldung — mit Grund, wo er gesehen werden darf. Die Testdaten bleiben
  Urlaubsanträge; umgerechnet wird hier wie in der Datenbank.
*/
let betriebsurlaube: { id: string; von: string; bis: string; bezeichnung: string }[] = [];
let weitereAbwesend: { userId: string; von: string; bis: string; grund: string | null; zeiten: string | null }[] = [];
vi.mock('@/lib/db/vacations', () => ({
  listAbwesendInRange: vi.fn(async () => [
    ...urlaube.map((v) => ({ userId: v.userId, von: v.von, bis: v.bis, grund: 'Urlaub', zeiten: null })),
    ...weitereAbwesend,
  ]),
}));
vi.mock('@/lib/db/abwesenheiten', () => ({
  listBetriebsurlaubeImZeitraum: vi.fn(async () => betriebsurlaube),
}));
/*
  DAS ABO LIEFERT JE WOCHE (seit L9 die Woche des gewählten Tages), wie die
  Datenbank. Zurückgehalten (`abo.halten`) kommt die Antwort erst mit
  `liefern()` — so lässt sich die Zeit prüfen, in der die Woche noch lädt
  (Befund 09.11.2026). `abo.bereiche` hält fest, welche Zeiträume geholt
  wurden.
*/
const abo: { halten: boolean; offen: { woche: string; liefern: () => void }[]; bereiche: string[] } = { halten: false, offen: [], bereiche: [] };
/**
 * Jedes Abo, das je aufgemacht wurde — für eine spätere Live-Meldung (P1).
 * Abgelöste rufen ins Leere: die Ansicht verwirft Meldungen eines alten Abos selbst.
 */
const live: { einsaetze: (() => void)[]; listen: (() => void)[] } = { einsaetze: [], listen: [] };
function liveMelden() {
  for (const f of live.einsaetze) f();
  for (const f of live.listen) f();
}
/** Die Zählung je Tag, wie `einsatz_tage` sie liefert: Baustellen, nicht Personen. */
const zaehlungen: string[] = [];
vi.mock('@/lib/db/assignments', () => ({
  subscribeAssignmentsInRange: (
    _c: string,
    von: string,
    bis: string,
    cb: (rows: (Assignment & { id: string })[]) => void,
  ) => {
    abo.bereiche.push(`${von}…${bis}`);
    const liefern = () => cb(einsaetze.filter((a) => a.date >= von && a.date <= bis));
    live.einsaetze.push(liefern);
    if (abo.halten) abo.offen.push({ woche: von, liefern });
    else liefern();
    return () => undefined;
  },
  beobachteEinsatzTage: (_c: string, von: string, bis: string, cb: (tage: Map<string, number>) => void) => {
    zaehlungen.push(`${von}…${bis}`);
    const tage = new Map<string, Set<string>>();
    for (const a of einsaetze.filter((x) => x.date >= von && x.date <= bis)) {
      tage.set(a.date, (tage.get(a.date) ?? new Set()).add(a.projectNumber));
    }
    cb(new Map([...tage].map(([d, b]) => [d, b.size])));
    return () => undefined;
  },
  saveAssignments: (...a: unknown[]) => {
    speichere(...a);
    return Promise.resolve();
  },
  deleteAssignment: (id: string) => {
    loesche(id);
    return loeschenScheitert ? Promise.reject(new Error('kein Netz')) : Promise.resolve();
  },
  einsatzFolgetageEntfernen: (...a: unknown[]) => folgeEntfernen(...a),
  einsatzUmplanen: (...a: unknown[]) => umplane(...a),
  einsatzFolgetage: (...a: unknown[]) => {
    folgetage(...a);
    return folgeFehler ? Promise.reject(new Error('kein Netz')) : Promise.resolve(folgeAntwort);
  },
}));
const umplane = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ id: 'e1', anderswo: false, ruestliste: null }));
/* Entfernen über mehrere Tage (V13) — geprüft wird die Datenbank in einsatzFolgetageAendern.test.ts. */
const folgeEntfernen = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => [
  { datum: '2026-09-02', entfernt: 1, ruestliste: null, inArbeit: 0 },
]);
/* Was `einsatz_folgetage` antwortet (B4, E85) — geprüft wird die Datenbank in einsatzFolgetage.test.ts. */
const folgetage = vi.fn();
let folgeFehler = false;
let folgeAntwort: { datum: string; ergebnis: string; eingeteilt: string[]; abwesend: string[]; anderswo: string[] }[] = [];

const MATERIAL: (Material & { id: string })[] = [
  { id: 'm1', companyId: 'perl', name: 'Eckventil 1/2', category: 'Armaturen', stock: 10, unit: 'Stk' } as Material & { id: string },
  { id: 'm2', companyId: 'perl', name: 'Mischbatterie', category: 'Armaturen', stock: 1, unit: 'Stk' } as Material & { id: string },
];

let ruestlisten: (EinsatzMaterial & { id: string })[] = [];
const ruestSpeichern = vi.fn();
const anforderungAnlegen = vi.fn();

let lagerStand: Map<string, unknown> | null = null;
/** Was für das Lager auf der Einkaufsliste steht oder bestellt ist (M04b). */
let zulaufMock = new Map<string, { menge: number; bestellt: boolean; termin: string | null }[]>();
vi.mock('@/lib/db/materials', () => ({
  /*
    Die Katalogsuche fragt nach einer kurzen Pause den Server. Fehlte sie
    hier, warf der Zeitgeber unter Last nach dem Ende einer Prüfung („No
    sucheKatalog export“) — ein Fehler, der den ganzen Lauf rot macht.
  */
  sucheKatalog: async (_c: string, q: string) =>
    MATERIAL.filter((m) => m.name.toLowerCase().includes(q.toLowerCase())),
  lagerFrei: async () => {
    if (!lagerStand) throw new Error('nicht geladen');
    return lagerStand;
  },
  subscribeMaterials: (_c: string, cb: (r: (Material & { id: string })[]) => void) => {
    katalogAbonniert.anzahl += 1;
    cb(MATERIAL);
    return () => undefined;
  },
  LOW_STOCK_THRESHOLD: 3,
}));
/*
  DIE DECKUNG DER LISTE (M04b) statt `lager_frei`: aus demselben Lagerstand
  wie bisher — das Freie vor der Liste ist das Freie plus der eigene Rest
  aus dem Regal, wie das Formular es vorher selbst rechnete.
*/
vi.mock('@/lib/db/materialdeckung', () => ({
  materialdeckung: async (von: string, _bis: string, formular?: { baustelle: string }) => {
    if (!lagerStand) throw new Error('nicht geladen');
    const liste = ruestlisten.find((l) => l.date === von && l.projectNumber === formular?.baustelle);
    const eigene = (id: string) => (liste?.positionen ?? [])
      .filter((p) => p.materialId === id)
      .reduce((s, p) => s + Math.max(0, p.menge - (p.angefordert ?? 0)), 0);
    const freiVor = new Map([...lagerStand].map(([id, st]) => [id, (st as { frei: number }).frei + eigene(id)]));
    return {
      heute: von,
      listen: liste
        ? [{ id: liste.id, datum: von, baustelle: liste.projectNumber, freiVor,
             positionen: liste.positionen.map((p) => ({ id: p.id, materialId: p.materialId, menge: p.menge, gebucht: false })) }]
        : [],
      lagerartikel: new Map(),
      zulauf: zulaufMock,
      fuer: { liste: liste?.id ?? null, freiVor },
    };
  },
}));
/** Wie oft der Materialstamm abonniert wurde — erst mit der Rüstliste (Analyse 09.10.2026, Maßnahme 9). */
const katalogAbonniert = vi.hoisted(() => ({ anzahl: 0 }));
vi.mock('@/lib/db/materialOrders', () => ({
  createMaterialOrder: (...a: unknown[]) => {
    anforderungAnlegen(...a);
    return Promise.resolve();
  },
}));
/** Wie beim Abo der Einsätze: je Tag, auf Wunsch zurückgehalten (Befund 09.11.2026). */
const listenAbo: { halten: boolean; offen: { tag: string; liefern: () => void }[] } = { halten: false, offen: [] };
vi.mock('@/lib/db/einsatzMaterial', () => ({
  subscribeEinsatzMaterialForDate: (
    _c: string,
    tag: string,
    cb: (r: (EinsatzMaterial & { id: string })[]) => void,
  ) => {
    const liefern = () => cb(ruestlisten.filter((l) => l.date === tag));
    live.listen.push(liefern);
    if (listenAbo.halten) listenAbo.offen.push({ tag, liefern });
    else liefern();
    return () => undefined;
  },
  saveEinsatzMaterial: (...a: unknown[]) => {
    ruestSpeichern(...a);
    return Promise.resolve();
  },
}));

const authWert: { user: { uid: string; companyId: string; name: string; role: 'Projektleiter' }; company: { id: string; name: string; modules?: Record<string, boolean> }; einblick?: object | null } = {
  user: { uid: 'pl', companyId: 'perl', name: 'Planer', role: 'Projektleiter' as const },
  company: { id: 'perl', name: 'Perl Installationen' },
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

function zeige(zustand?: { datum?: string; projectNumber?: string }) {
  // Die Ansicht liest Tag und Baustelle aus dem Router-Zustand — so kommt
  // man vom Wochenplan hierher, ohne den Tag noch einmal zu suchen.
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/assignments/tag', state: zustand ?? null }]}>
      <ToastProvider>
        <AssignmentsView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 1, 9, 0, 0));
  einsaetze = [];
  abo.halten = false;
  abo.offen = [];
  abo.bereiche = [];
  zaehlungen.length = 0;
  listenAbo.halten = false;
  listenAbo.offen = [];
  live.einsaetze = [];
  live.listen = [];
  personen = [MONTEUR, KOLLEGE];
  urlaube = [];
  betriebsurlaube = [];
  weitereAbwesend = [];
  ruestlisten = [];
  ladefehler = false;
  loeschenScheitert = false;
  speichere.mockClear();
  loesche.mockClear();
  folgetage.mockClear();
  folgeFehler = false;
  folgeAntwort = [];
  ruestSpeichern.mockClear();
  anforderungAnlegen.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Einsatzplanung — speichern', () => {
  it('abonniert den Materialstamm erst, wenn eine Baustelle gewählt ist', async () => {
    katalogAbonniert.anzahl = 0;
    zeige();
    const auswahl = await screen.findByRole('combobox', { name: /Baustelle/ });
    expect(katalogAbonniert.anzahl).toBe(0);
    await userEvent.selectOptions(auswahl, '2026-042');
    await waitFor(() => expect(katalogAbonniert.anzahl).toBe(1));
  });

  it('schickt genau die gewählten Leute an den Tag und die Baustelle', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(speichere).toHaveBeenCalled());
    const [, datum, baustelle, zeilen] = speichere.mock.calls[0];
    expect(datum).toBe(HEUTE);
    expect(baustelle).toBe('2026-042');
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]).toMatchObject({ userId: 'u1', asHelper: false, projectNumber: '2026-042' });
  });

  /* Testbericht 30.09.2026, M34 — eine Uhrzeit je Einsatz, freiwillig. */
  it('nimmt eine Uhrzeit mit, wenn eine eingetragen ist (M34)', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.type(screen.getByLabelText('Beginn (freiwillig)'), '07:30');
    await userEvent.type(screen.getByLabelText('Ende (freiwillig)'), '12:00');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(speichere).toHaveBeenCalled());
    expect(speichere.mock.calls[0][3][0]).toMatchObject({ zeitVon: '07:30', zeitBis: '12:00' });
  });

  it('Gegenprobe: ohne Uhrzeit bleibt es der ganze Tag', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    expect(speichere.mock.calls[0][3][0]).toMatchObject({ zeitVon: null, zeitBis: null });
  });

  it('eine eingetragene Uhrzeit lässt sich wieder entfernen — dann gilt der ganze Tag (03.10.2026)', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    expect(screen.queryByRole('button', { name: 'Uhrzeit entfernen' })).toBeNull();
    await userEvent.type(screen.getByLabelText('Beginn (freiwillig)'), '07:30');
    await userEvent.type(screen.getByLabelText('Ende (freiwillig)'), '12:00');
    await userEvent.click(screen.getByRole('button', { name: 'Uhrzeit entfernen' }));
    expect(screen.getByLabelText('Beginn (freiwillig)')).toHaveValue('');
    expect(screen.getByLabelText('Ende (freiwillig)')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Uhrzeit entfernen' })).toBeNull();
    expect(speichere).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    expect(speichere.mock.calls[0][3][0]).toMatchObject({ zeitVon: null, zeitBis: null });
  });

  it('sagt ein Ende vor dem Beginn gleich unter den Feldern (05.10.2026)', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    const satz = /Das Ende liegt nicht nach dem Beginn/;
    await userEvent.type(screen.getByLabelText('Beginn (freiwillig)'), '12:01');
    await userEvent.type(screen.getByLabelText('Ende (freiwillig)'), '12:00');
    expect(screen.getByText(satz)).toBeInTheDocument();
    // Gegenprobe: in der richtigen Folge steht nichts da.
    await userEvent.clear(screen.getByLabelText('Ende (freiwillig)'));
    await userEvent.type(screen.getByLabelText('Ende (freiwillig)'), '16:00');
    expect(screen.queryByText(satz)).not.toBeInTheDocument();
  });

  it('weist ein Ende vor dem Beginn ab (M34)', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.type(screen.getByLabelText('Beginn (freiwillig)'), '12:00');
    await userEvent.type(screen.getByLabelText('Ende (freiwillig)'), '07:30');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/Ende des Einsatzes liegt vor dem Beginn/)).toBeInTheDocument();
    expect(speichere).not.toHaveBeenCalled();
  });

  it('nimmt den Helfer-Haken mit — er kostet bare Münze', async () => {
    // Ein Helfer wird mit einem anderen Satz verrechnet. Geht der Haken beim
    // Speichern verloren, steht am Monatsende der falsche Betrag auf der
    // Rechnung, und niemand sucht ihn in der Einsatzplanung.
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.click(await screen.findByRole('switch', { name: 'als Helfer' }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(speichere).toHaveBeenCalled());
    expect(speichere.mock.calls[0][3][0].asHelper).toBe(true);
  });

  it('übernimmt eine vorhandene Planung ins Formular', async () => {
    /**
     * DER GEFÄHRLICHSTE FALL DIESER ANSICHT — und er ist bereits abgesichert.
     * Speichern heißt „alle Einsätze dieses Tages auf dieser Baustelle
     * löschen, dann die ausgewählten neu anlegen". Startete das Formular
     * leer, hätte eine Änderung am Kommentar die ganze Mannschaft entfernt.
     * Deshalb kommt die bestehende Planung mit, sobald Tag und Baustelle
     * stehen.
     */
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann', asHelper: true,
      } as Assignment & { id: string },
    ];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');

    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    // Auch der Helfer-Haken kommt mit — sonst wäre er nach dem nächsten
    // Speichern weg, und die Stunden gingen zum vollen Satz auf die Rechnung.
    expect(screen.getByRole('switch', { name: 'als Helfer' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Erna Beispiel/ })).not.toBeChecked();
  });

  it('verweigert das Speichern, wenn die Auswahl leer gemacht wird', async () => {
    /**
     * Wer alle Haken entfernt und speichert, meint fast nie „lösche den Tag".
     * Weil das Speichern aber genau das täte, sagt die Ansicht, wo das
     * Löschen wirklich steht — statt es stillschweigend auszuführen.
     */
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());

    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText(/Kein Mitarbeiter ausgewählt/)).toBeInTheDocument();
    expect(speichere).not.toHaveBeenCalled();
  });
});

describe('Einsatzplanung — Urlaub', () => {
  it('warnt, bevor jemand im genehmigten Urlaub eingeteilt wird', async () => {
    /**
     * Verboten wird es nicht — bei einem Notdienst holt man auch mal jemanden
     * aus dem Urlaub. Aber es muss dabeistehen, BEVOR der Haken sitzt: ein
     * Urlaub, der erst am Einsatztag auffällt, ist doppelte Arbeit für alle.
     */
    urlaube = [
      {
        id: 'v1', companyId: 'perl', userId: 'u1', userName: 'Max Mustermann',
        von: '2026-08-30', bis: '2026-09-05', status: 'Genehmigt', tage: 5,
      } as Vacation & { id: string },
    ];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));

    expect(await screen.findByText(/an diesem Tag abwesend/)).toBeInTheDocument();
    expect(screen.getByText('Max Mustermann (Urlaub)', { selector: 'strong' })).toBeInTheDocument();
  });

  it('warnt NICHT bei jemandem, der nicht im Urlaub ist', async () => {
    urlaube = [
      {
        id: 'v1', companyId: 'perl', userId: 'u1', userName: 'Max Mustermann',
        von: '2026-08-30', bis: '2026-09-05', status: 'Genehmigt', tage: 5,
      } as Vacation & { id: string },
    ];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Erna Beispiel/ }));

    expect(screen.queryByText(/an diesem Tag abwesend/)).toBeNull();
  });
});

describe('Einsatzplanung — Krankenstand, Zeitausgleich, Betriebsurlaub', () => {
  it('nennt einen Krankenstand als „abwesend“ — ohne Grund, wie die Datenbank ihn liefert', async () => {
    weitereAbwesend = [{ userId: 'u2', von: HEUTE, bis: HEUTE, grund: null, zeiten: null }];
    zeige();
    expect((await screen.findByText(/Abwesend an diesem Tag:/)).parentElement).toHaveTextContent('Erna Beispiel (abwesend)');
  });

  it('stundenweiser ZA: Hinweis am Namen, aber keine Abwesenheitswarnung', async () => {
    weitereAbwesend = [{ userId: 'u2', von: HEUTE, bis: HEUTE, grund: 'ZA', zeiten: '13:00–17:00' }];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    expect(screen.getByText(/ZA 13:00–17:00/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Erna Beispiel/ }));
    expect(screen.queryByText(/an diesem Tag abwesend/)).toBeNull();
    expect(screen.queryByText(/Abwesend an diesem Tag:/)).toBeNull();
  });

  it('warnt am Betriebsurlaub — und lässt einteilen', async () => {
    betriebsurlaube = [{ id: 'b1', von: '2026-08-31', bis: '2026-09-04', bezeichnung: 'Sommersperre' }];
    zeige();
    expect(await screen.findByText(/Der Betrieb hat an diesem Tag/)).toHaveTextContent('Sommersperre');
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeEnabled();
  });
});

describe('Einsatzplanung — löschen', () => {
  it('fragt vor dem Löschen nach und löscht erst nach der Bestätigung', async () => {
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    zeige();

    const zeile = (await screen.findAllByText('Max Mustermann'))[0].closest('li') as HTMLElement;
    await userEvent.click(within(zeile).getByRole('button', { name: /löschen|entfernen/i }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Einsatz löschen?');
    expect(loesche).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(loesche).toHaveBeenCalledWith('a1'));
  });
});

describe('Einsatzplanung — wenn etwas nicht lädt', () => {
  it('sagt es, statt eine leere Baustellenliste zu zeigen', async () => {
    ladefehler = true;
    // Geholt werden die Baustellen der Einsätze dieses Tages (Paket 29).
    einsaetze = [{ id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string }];
    zeige();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die Baustellen konnten nicht geladen werden.',
    );
  });
});

describe('Einsatzplanung — wen habe ich vergessen', () => {
  /**
   * BEI ZWANZIG MITARBEITERN BEHAELT DAS NIEMAND IM KOPF. Die Ansicht
   * beantwortete bisher nur „wer ist auf DIESER Baustelle". Die andere
   * Haelfte der Planung — wer hat an diesem Tag ueberhaupt keinen Einsatz —
   * musste man sich aus den einzelnen Baustellen zusammensuchen.
   */
  it('nennt die Mitarbeiter ohne Einsatz an diesem Tag', async () => {
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    zeige();

    const zeile = await screen.findByText(/Noch nicht eingeteilt/);
    expect(zeile.parentElement).toHaveTextContent('Erna Beispiel');
    // Max steht auf einer Baustelle — er darf hier gerade NICHT stehen.
    expect(zeile.parentElement).not.toHaveTextContent('Max Mustermann');
  });

  it('laesst wen im Urlaub heraus', async () => {
    // Wer frei hat, ist nicht vergessen, sondern abwesend. Stuende er in der
    // Zeile, waere sie an jedem Urlaubstag voller Namen, die niemand
    // einteilen will — und damit wertlos.
    urlaube = [
      {
        id: 'v1', companyId: 'perl', userId: 'u2', userName: 'Erna Beispiel',
        von: '2026-08-30', bis: '2026-09-05', status: 'Genehmigt', tage: 5,
      } as Vacation & { id: string },
    ];
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    zeige();
    // Erst warten, bis die Belegschaft da ist. Ohne das griff die Zusicherung
    // im Leerlauf: mit leerer Liste ist die Luecke leer, und die Zeile sagte
    // „alle sind eingeteilt", ohne einen einzigen Namen zu kennen.
    await screen.findByRole('checkbox', { name: /^Erna Beispiel/ });

    expect(await screen.findByText(/Alle verfügbaren Mitarbeiter sind/)).toBeInTheDocument();
  });

  it('behauptet nichts, solange die Belegschaft noch nicht geladen ist', async () => {
    /**
     * DER FEHLER, DEN DIE GEGENPROBE ANS LICHT GEBRACHT HAT. Beim ersten
     * Bild ist die Mitarbeiterliste leer — und eine leere Luecke las sich
     * als „Alle verfügbaren Mitarbeiter sind an diesem Tag eingeteilt".
     * Das ist keine Aussage, sondern eine Behauptung ueber Daten, die noch
     * gar nicht da sind.
     */
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    const { container } = zeige();
    expect(container.textContent).not.toContain('Alle verfügbaren Mitarbeiter');
    expect(container.textContent).not.toContain('Noch nicht eingeteilt');
  });

  it('schweigt, solange an dem Tag ueberhaupt nichts geplant ist', async () => {
    // Sonst listete die Zeile die ganze Belegschaft und saegte an ihrem
    // eigenen Wert: eine Luecke ist nur dort eine, wo schon geplant wurde.
    zeige();
    await screen.findByText('Keine Einsätze an diesem Tag.');
    expect(screen.queryByText(/Noch nicht eingeteilt/)).toBeNull();
  });
});

describe('Einsatzplanung — Rüstliste', () => {
  /**
   * Die Liste sagt „nimm das mit", nicht „das muss besorgt werden". Sie darf
   * deshalb weder den Lagerstand bewegen noch von selbst eine Anforderung
   * auslösen: die Verwaltung bekäme eine Arbeitsliste voller Dinge, die im
   * Regal stehen, und der Bestand würde zweimal abgezogen.
   */
  async function baustelleWaehlen() {
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /Baustelle/ }),
      '2026-042',
    );
  }

  it('nimmt einen Artikel aus dem Lager auf und speichert ihn', async () => {
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    zeige();
    await baustelleWaehlen();

    await userEvent.type(
      await screen.findByRole('searchbox', { name: /Artikel aus dem Lager/ }),
      'Eckventil',
    );
    await userEvent.click(await screen.findByRole('button', { name: /Eckventil 1\/2 auf die Rüstliste/ }));
    /*
      EIN Knopf fuer beides. Gemeldet: „das ist ein zusätzlicher Knopfdruck,
      auf den man potenziell vergessen kann." Und vergessen faellt nicht auf
      — die ausgefuellte Liste steht ja da; auffallen wuerde es erst dem
      Monteur am naechsten Morgen, wenn er ohne Material losfaehrt.
    */
    await userEvent.click(
      screen.getByRole('button', { name: 'Speichern' }),
    );

    await waitFor(() => expect(ruestSpeichern).toHaveBeenCalled());
    expect(speichere).toHaveBeenCalled();
    const [, datum, baustelle, positionen, uids] = ruestSpeichern.mock.calls[0];
    expect(datum).toBe(HEUTE);
    expect(baustelle).toBe('2026-042');
    expect(positionen).toHaveLength(1);
    expect(positionen[0]).toMatchObject({ materialId: 'm1', name: 'Eckventil 1/2', menge: 1 });
    // `uids` kommt aus der Mannschaft, die GERADE geschrieben wurde — an ihm
    // haengt die Regel, die entscheidet, wer abhaken darf.
    expect(uids).toEqual(['u1']);
  });

  it('übernimmt eine vorhandene Liste ins Formular', async () => {
    /**
     * DERSELBE GEFÄHRLICHE FALL WIE BEI DER MANNSCHAFT. Startete das Formular
     * leer, hätte ein Speichern die geplante Liste gelöscht — und der Monteur
     * führe am nächsten Morgen ohne Material los.
     */
    ruestlisten = [
      {
        id: 'perl_2026-09-01_2026-042', companyId: 'perl', date: HEUTE,
        projectNumber: '2026-042', uids: ['u1'],
        positionen: [{ id: 'p1', materialId: 'm1', name: 'Eckventil 1/2', menge: 4 }],
      } as EinsatzMaterial & { id: string },
    ];
    zeige();
    await baustelleWaehlen();

    expect(await screen.findByDisplayValue('4')).toBeInTheDocument();
    expect(screen.getByText('Eckventil 1/2')).toBeInTheDocument();
  });

  it('meldet eine Unterdeckung und fordert NUR auf Tipp an — angelegt mit dem Speichern (M5)', async () => {
    /**
     * Nie von selbst: der Planer weiß vielleicht, dass morgen eine Lieferung
     * kommt oder das Teil schon im Bus liegt. Seit Runde 6 (M5) entsteht die
     * Anforderung nicht mehr auf den Tipp, noch bevor es den Einsatz gibt,
     * sondern beim Speichern — im selben Zug wie die Liste, mit der Position
     * verknüpft.
     */
    zeige();
    await baustelleWaehlen();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.type(
      await screen.findByRole('searchbox', { name: /Artikel aus dem Lager/ }),
      'Mischbatterie',
    );
    await userEvent.click(await screen.findByRole('button', { name: /Mischbatterie auf die Rüstliste/ }));

    // Lager hat 1 — bei Menge 3 fehlen 2.
    const menge = screen.getByRole('textbox', { name: 'Menge' });
    await userEvent.clear(menge);
    await userEvent.type(menge, '3');

    expect(await screen.findByText('fehlt 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Anforderung über 2 anlegen/ }));
    expect(screen.getByText(/Anforderung über 2 wird mit dem Einsatz gespeichert/)).toBeInTheDocument();
    // Noch nichts geschrieben — weder Anforderung noch Liste.
    expect(anforderungAnlegen).not.toHaveBeenCalled();
    expect(ruestSpeichern).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(ruestSpeichern).toHaveBeenCalled());
    const positionen = ruestSpeichern.mock.calls[0][3] as RuestPosition[];
    expect(positionen[0]).toMatchObject({ name: 'Mischbatterie', menge: 3, anfordern: { menge: 2 } });
    expect(anforderungAnlegen).not.toHaveBeenCalled();
  });

  it('Gegenprobe: zurückgenommen oder nie getippt — keine Anforderung beim Speichern (M5)', async () => {
    zeige();
    await baustelleWaehlen();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.type(await screen.findByRole('searchbox', { name: /Artikel aus dem Lager/ }), 'Mischbatterie');
    await userEvent.click(await screen.findByRole('button', { name: /Mischbatterie auf die Rüstliste/ }));
    const menge = screen.getByRole('textbox', { name: 'Menge' });
    await userEvent.clear(menge);
    await userEvent.type(menge, '3');
    await userEvent.click(screen.getByRole('button', { name: /Anforderung über 2 anlegen/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Doch nicht' }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(ruestSpeichern).toHaveBeenCalled());
    expect((ruestSpeichern.mock.calls[0][3] as RuestPosition[])[0].anfordern).toBeUndefined();
  });

  /* Testbericht 30.09.2026, G31 — wer abholt, steht auf der Anforderung. */
  async function unterdeckungAnfordern() {
    await userEvent.type(
      await screen.findByRole('searchbox', { name: /Artikel aus dem Lager/ }),
      'Mischbatterie',
    );
    await userEvent.click(await screen.findByRole('button', { name: /Mischbatterie auf die Rüstliste/ }));
    const menge = screen.getByRole('textbox', { name: 'Menge' });
    await userEvent.clear(menge);
    await userEvent.type(menge, '3');
    await userEvent.click(await screen.findByRole('button', { name: /Anforderung über 2 anlegen/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(ruestSpeichern).toHaveBeenCalled());
    return (ruestSpeichern.mock.calls[0][3] as RuestPosition[])[0].anfordern!;
  }

  it('legt die Anforderung auf den eingeteilten Monteur an, nicht auf den Planer (G31)', async () => {
    zeige();
    await baustelleWaehlen();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    const a = await unterdeckungAnfordern();
    expect(a).toMatchObject({ userId: 'u1', userName: 'Max Mustermann' });
    expect(a.note).toMatch(/angelegt von Planer/);
  });

  it('Gegenprobe: mit zwei Eingeteilten der erste Facharbeiter — und der Vermerk, wer angelegt hat (G31)', async () => {
    zeige();
    await baustelleWaehlen();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Erna Beispiel/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    const a = await unterdeckungAnfordern();
    expect(['u1', 'u2']).toContain(a.userId);
    expect(a.note).toMatch(/Für den Einsatz am .* · angelegt von Planer/);
  });

  it('meldet KEINE Unterdeckung bei einer freien Zeile', async () => {
    // Eine freie Zeile („Leihgerät Kernbohrer") hat keinen Lagerstand.
    // „0 von 1 vorhanden" wäre dort eine Falschaussage statt einer Warnung.
    zeige();
    await baustelleWaehlen();
    await userEvent.type(
      await screen.findByRole('textbox', { name: /Freie Zeile/ }),
      'Leihgerät Kernbohrer',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));

    expect(await screen.findByText('Leihgerät Kernbohrer')).toBeInTheDocument();
    expect(screen.queryByText(/Im Lager fehlen|^fehlt/)).toBeNull();
  });

  it('speichert nicht, solange eine freie Zeile nur eingetippt ist', async () => {
    /*
      Dieselbe Naht wie am Handwerksschein, gefunden beim Probelauf: die
      freie Zeile kommt erst mit „Hinzufügen" auf die Liste. Wer sie eintippt
      und gleich speichert, verlor sie still — und der Monteur stand ohne das
      Leihgerät auf der Baustelle.
    */
    zeige();
    await baustelleWaehlen();
    const feld = await screen.findByRole('textbox', { name: /Freie Zeile/ });
    await userEvent.type(feld, 'Leihgerät Kernbohrer');

    const knopf = screen.getByRole('button', { name: 'Speichern' });
    expect(knopf).toBeDisabled();
    expect(screen.getByText(/Noch nicht auf der Rüstliste/).parentElement).toHaveTextContent(
      /„Leihgerät Kernbohrer“/,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    expect(screen.queryByText(/Noch nicht auf der Rüstliste/)).toBeNull();
    expect(knopf).toBeEnabled();
  });

  it('gibt der Liste die Mannschaft aus DEMSELBEN Speichern mit', async () => {
    /*
      DIE REIHENFOLGE, DIE ES VORHER GAB, IST DAMIT WEG.

      An der Kennungsliste haengt die Regel, die entscheidet, wer abhaken
      darf. Solange die Ruestliste getrennt gespeichert wurde, konnte sie nur
      die BEREITS gespeicherte Einteilung mitbekommen — wer beides in einem
      Zug plante, speicherte eine Liste, die noch niemanden kannte, und der
      Monteur kam am naechsten Morgen beim Antippen nicht durch. Die Ansicht
      musste diese Reihenfolge eigens erklaeren.

      Jetzt kommen die Kennungen aus der Mannschaft, die im selben Vorgang
      geschrieben wird. Hier ist vorher NICHTS eingeteilt.
    */
    zeige();
    await baustelleWaehlen();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.type(
      await screen.findByRole('textbox', { name: /Freie Zeile/ }),
      'Dichtungen',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));

    await userEvent.click(
      screen.getByRole('button', { name: 'Speichern' }),
    );

    await waitFor(() => expect(ruestSpeichern).toHaveBeenCalled());
    expect(ruestSpeichern.mock.calls[0][4]).toEqual(['u1']);
  });

  it('speichert auch eine LEERE Liste, wenn vorher eine da war', async () => {
    /*
      Der Gegenfall zum Nicht-Anlegen. Wer die letzte Zeile herausnimmt, will
      die Liste loswerden — wuerde dann gar nicht geschrieben, staende am
      naechsten Morgen die alte Liste im Bus des Monteurs, und er laedt
      Material ein, das niemand mehr braucht.
    */
    ruestlisten = [
      {
        id: 'perl_2026-09-01_2026-042', companyId: 'perl', date: HEUTE,
        projectNumber: '2026-042', uids: ['u1'],
        positionen: [{ id: 'p1', materialId: 'm1', name: 'Eckventil 1/2', menge: 4 }],
      } as EinsatzMaterial & { id: string },
    ];
    zeige();
    await baustelleWaehlen();
    await screen.findByDisplayValue('4');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));

    await userEvent.click(
      screen.getByRole('button', { name: /Eckventil 1\/2 von der Rüstliste nehmen/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Speichern' }),
    );

    await waitFor(() => expect(ruestSpeichern).toHaveBeenCalled());
    expect(ruestSpeichern.mock.calls[0][3]).toEqual([]);
  });

  it('legt KEINE leere Liste an, wenn nie Material erfasst wurde', async () => {
    // Sonst entstuende fuer jeden Einsatz ein leeres Materialdokument —
    // Ballast in der Datenbank, in der Ausleitung und in der Sicherung.
    zeige();
    await baustelleWaehlen();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));

    await userEvent.click(
      screen.getByRole('button', { name: 'Speichern' }),
    );

    await waitFor(() => expect(speichere).toHaveBeenCalled());
    expect(ruestSpeichern).not.toHaveBeenCalled();
  });

  it('zeigt ohne gewählte Baustelle gar keine Rüstliste', async () => {
    // Eine Rüstliste ohne Baustelle gehört zu nichts.
    zeige();
    await screen.findByRole('combobox', { name: /Baustelle/ });
    expect(screen.queryByText('Material für diesen Einsatz')).toBeNull();
  });
});

describe('Einsatzplanung — Übergabe vom Wochenplan', () => {
  /**
   * Im Wochenplan steht, WER wann frei ist; eingetragen wird hier. Ohne die
   * Übergabe müsste man nach jedem Tipp im Brett den Tag noch einmal im
   * Kalender suchen — und genau dieser Umweg macht aus zwei Ansichten zwei
   * getrennte Werkzeuge statt eines Ablaufs.
   */
  it('übernimmt Tag und Baustelle', async () => {
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: '2026-09-04', projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    zeige({ datum: '2026-09-04', projectNumber: '2026-042' });

    // Der Kalender steht auf dem übergebenen Tag …
    expect(await screen.findByRole('heading', { name: 'Freitag 04.09.' })).toBeInTheDocument();
    // … und die Baustelle ist gewählt, also kommt die vorhandene Planung mit.
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked(),
    );
  });

  it('nimmt ohne Übergabe den heutigen Tag', async () => {
    zeige();
    expect(await screen.findByRole('heading', { name: 'Dienstag 01.09.' })).toBeInTheDocument();
  });
});

/*
  GEMELDET: „Die geplanten Einsätze lassen sich nur über den Wochenplan
  bearbeiten, und man sieht nirgends ausser in der Bearbeitung, welche
  Materialien und welche Notiz eingegeben wurden."
*/
describe('Einsätze am Tag — ansehen und bearbeiten', () => {
  const geplant = () => {
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann', comment: 'WC tauschen, Wasser abdrehen',
      } as Assignment & { id: string },
      {
        id: 'a2', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u2', userName: 'Erna Beispiel', asHelper: true, comment: 'WC tauschen, Wasser abdrehen',
      } as Assignment & { id: string },
    ];
    ruestlisten = [
      {
        id: 'perl_2026-09-01_2026-042', companyId: 'perl', date: HEUTE,
        projectNumber: '2026-042', uids: ['u1', 'u2'],
        positionen: [
          { id: 'r1', materialId: 'm1', name: 'Eckventil 1/2', menge: 4, einheit: 'Stk' },
          { id: 'r2', name: 'Leihgerät Rohrkamera', menge: 1 },
        ],
        geladen: { r1: { uid: 'u1', name: 'Max Mustermann', am: 1 } },
      } as unknown as EinsatzMaterial & { id: string },
    ];
  };

  it('zeigt Aufgabe und Material an der Baustelle — nicht erst in der Bearbeitung', async () => {
    geplant();
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Einsätze' })).closest('section')!;
    expect(within(karte).getByText(/WC tauschen, Wasser abdrehen/)).toBeInTheDocument();
    // Die gemeinsame Aufgabe steht EINMAL da, nicht an jeder Person.
    expect(within(karte).getAllByText(/WC tauschen/)).toHaveLength(1);
    expect(within(karte).getByText('Eckventil 1/2')).toBeInTheDocument();
    expect(within(karte).getByText('4 Stk')).toBeInTheDocument();
    expect(within(karte).getByText('Leihgerät Rohrkamera')).toBeInTheDocument();
    expect(within(karte).getByText(/eingeladen/)).toBeInTheDocument();
  });

  it('öffnet die Planung zum Bearbeiten — mit Mannschaft und Rüstliste', async () => {
    geplant();
    const nutzer = userEvent.setup();
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Einsätze' })).closest('section')!;
    await nutzer.click(within(karte).getByRole('button', { name: / bearbeiten$/ }));

    // Das Formular übernimmt die vorhandene Planung — sonst löschte das
    // nächste Speichern die Mannschaft.
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    expect(screen.getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();
    expect(screen.getByLabelText('Kommentar / Aufgabe')).toHaveValue('WC tauschen, Wasser abdrehen');
    // Das Eckventil ist schon eingeladen und steht fest; die Rohrkamera lässt sich ändern.
    expect(await screen.findByText('Schon eingeladen, steht fest')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Menge' })).toHaveValue('1');
    expect(within(karte).getByText('wird oben bearbeitet')).toBeInTheDocument();
  });

  it('zeigt eine abweichende Notiz an der Person weiter an', async () => {
    geplant();
    einsaetze[1] = { ...einsaetze[1], comment: 'Nur vormittags' };
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Einsätze' })).closest('section')!;
    expect(within(karte).getByText('Nur vormittags')).toBeInTheDocument();
  });
});

/*
  P-5 (Durchsicht 23.11.2026): scheitert die Abfrage der Abwesenheiten,
  hieß es still „niemand fehlt“ — „Noch nicht eingeteilt“ nannte die
  Urlauber mit, ohne ein Wort dazu. GEGENPROBE (gesehen): mit dem Stand
  davor fehlen Hinweis, „Erneut versuchen“ und der Zusatz in der Zeile.
*/
describe('Abwesenheiten nicht geladen (P-5)', () => {
  it('sagt es mit „Erneut versuchen“, und „Noch nicht eingeteilt“ sagt, dass Freie mit darin stehen', async () => {
    const { listAbwesendInRange } = await import('@/lib/db/vacations');
    vi.mocked(listAbwesendInRange).mockRejectedValueOnce(new Error('Failed to fetch'));
    urlaube = [
      {
        id: 'v1', companyId: 'perl', userId: 'u2', userName: 'Erna Beispiel',
        von: '2026-08-30', bis: '2026-09-05', status: 'Genehmigt', tage: 5,
      } as Vacation & { id: string },
    ];
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    const nutzer = userEvent.setup();
    zeige();
    expect(await screen.findByText(/Die Abwesenheiten konnten nicht geladen werden/)).toBeInTheDocument();
    const zeile = await screen.findByText(/Noch nicht eingeteilt/);
    expect(zeile.parentElement).toHaveTextContent('Abwesenheiten nicht geladen, wer frei hat, steht mit darin');
    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(screen.queryByText(/Die Abwesenheiten konnten nicht geladen werden/)).toBeNull());
    // Jetzt ist bekannt, dass Erna frei hat — sie steht nicht mehr in der Zeile.
    await waitFor(() => expect(screen.queryByText(/Noch nicht eingeteilt/)).toBeNull());
  });

  it('bleibt gleich: mit geladenen Abwesenheiten kein Hinweis', async () => {
    zeige();
    await screen.findByText(/Einsatz planen/);
    expect(screen.queryByText(/konnte nicht geladen werden/)).toBeNull();
  });
});

/* P-4 (Durchsicht 23.11.2026): auch der offene Tag bleibt aktuell. */
describe('Der offene Tag bleibt aktuell (P-4)', () => {
  const plane = async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
  };
  const krank = { userId: 'u1', von: HEUTE, bis: HEUTE, grund: null, zeiten: null };

  it('„Jetzt aktualisieren“ holt Abwesenheiten und Termine neu; die Eingabe bleibt', async () => {
    await plane();
    const termineVorher = vi.mocked(listTermineImZeitraum).mock.calls.length;
    weitereAbwesend = [krank];
    act(() => aktualisierenAusloesen());
    expect((await screen.findAllByText(/abwesend/)).length).toBeGreaterThan(0);
    expect(vi.mocked(listTermineImZeitraum).mock.calls.length).toBe(termineVorher + 1);
    expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked();
  });

  it('meldet sich jemand krank, während geplant wird, sagt es die Meldung nach dem Speichern', async () => {
    await plane();
    weitereAbwesend = [krank];
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/Einsatz gespeichert — Max Mustermann ist am .* inzwischen abwesend\./)).toBeInTheDocument();
    expect(speichere).toHaveBeenCalledTimes(1);
  });

  it('bleibt gleich: wer schon als abwesend dastand, wird nicht noch einmal gemeldet; ohne Antwort zählt das Gespeicherte', async () => {
    weitereAbwesend = [krank];
    await plane();
    await screen.findAllByText(/abwesend/);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Einsatz gespeichert')).toBeInTheDocument();
    expect(screen.queryByText(/inzwischen abwesend/)).toBeNull();
    vi.mocked(listAbwesendInRange).mockRejectedValueOnce(new Error('Failed to fetch'));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });
});

/* N-P-5: die Baustelle eines geplanten Einsatzes kann inzwischen abgeschlossen sein. */
describe('Abgeschlossene Baustelle wird benannt (N-P-5)', () => {
  it('im Formular und in der Meldung nach dem Kopieren', async () => {
    vi.mocked(listProjectsByNumbers).mockResolvedValueOnce([{ ...PROJEKT, id: 'p9', projectNumber: '2025-900', customerName: 'Altbau Gruber', status: 'Abgeschlossen' } as Project & { id: string }]);
    einsaetze = [{ id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2025-900', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string }];
    folgeAntwort = [{ datum: '2026-09-02', ergebnis: 'geplant', eingeteilt: ['Max Mustermann'], abwesend: [], anderswo: [] }];
    zeige({ datum: HEUTE, projectNumber: '2025-900' });
    expect(await screen.findByText(/Baustelle ist abgeschlossen\. Einplanen geht trotzdem/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /^Altbau Gruber \(2025-900\) auf .* kopieren$/ }));
    expect(await screen.findByText(/kopiert · Baustelle ist abgeschlossen/)).toBeInTheDocument();
  });
});

describe('Einsatz löschen', () => {
  it('sagt es, wenn das Löschen scheitert', async () => {
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u1', userName: 'Max Mustermann',
      } as Assignment & { id: string },
    ];
    loeschenScheitert = true;
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Einsatz von Max Mustermann löschen' }));
    const dialog = await screen.findByRole('dialog');
    await nutzer.click(within(dialog).getByRole('button', { name: /löschen/i }));
    expect(await screen.findByText(/konnte nicht gelöscht werden/)).toBeInTheDocument();
    // P-5: mit dem Grund, nicht nur „konnte nicht“.
    expect(screen.getByText(/konnte nicht gelöscht werden: Keine Verbindung|konnte nicht gelöscht werden: kein Netz/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/*
  V13 (Durchsicht 15.11.2026): mehrtägig entfernen und ändern. Gegenprobe:
  vorher gab es im Löschdialog keine Folgetage, und „Auch an den folgenden
  Tagen“ ergänzte nur — an einem geplanten Paar blieb, wer herausgenommen war.
*/
describe('Mehrtägig entfernen und ändern (V13)', () => {
  const MAX_HEUTE = {
    id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann',
  } as Assignment & { id: string };

  it('löscht auf Wunsch auch an den folgenden Tagen — dieselbe Person, dieselbe Baustelle', async () => {
    einsaetze = [MAX_HEUTE];
    folgeEntfernen.mockClear();
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Einsatz von Max Mustermann löschen' }));
    const dialog = await screen.findByRole('dialog');
    await nutzer.click(within(dialog).getByRole('switch', { name: 'Auch an den folgenden Tagen entfernen' }));
    const bis = within(dialog).getByLabelText('bis einschließlich');
    fireEvent.change(bis, { target: { value: '2026-09-04' } });
    await nutzer.click(within(dialog).getByRole('button', { name: /löschen/i }));
    await waitFor(() => expect(folgeEntfernen).toHaveBeenCalledWith('2026-09-02', '2026-09-04', '2026-042', 'u1', 'behalten'));
    expect(await screen.findByText(/Einsatz gelöscht · dazu an einem weiteren Tag/)).toBeInTheDocument();
  });

  it('bleibt gleich: ohne Haken nur dieser Tag', async () => {
    einsaetze = [MAX_HEUTE];
    folgeEntfernen.mockClear();
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Einsatz von Max Mustermann löschen' }));
    const dialog = await screen.findByRole('dialog');
    await nutzer.click(within(dialog).getByRole('button', { name: /löschen/i }));
    await waitFor(() => expect(loesche).toHaveBeenCalled());
    expect(folgeEntfernen).not.toHaveBeenCalled();
  });

  it('am geplanten Paar gleicht „Auch an den folgenden Tagen“ an; beim Anlegen ergänzt es nur', async () => {
    einsaetze = [MAX_HEUTE];
    folgetage.mockClear();
    folgeAntwort = [];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    expect(await screen.findByText(/Für diese Baustelle ist der Tag bereits geplant/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Auch an den folgenden Tagen' }));
    expect(screen.getByText(/Die folgenden Tage werden angeglichen/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('bis einschließlich'), '2026-09-04');
    await userEvent.click(screen.getByRole('button', { name: /speichern/i }));
    await waitFor(() => expect(folgetage).toHaveBeenCalled());
    expect(folgetage.mock.calls[0][6]).toBe(true);
  });
});

// Testbericht 30.09.2026, G14 und M32 — Rüstliste und Lager.
describe('Rüstliste: Zustand je Position (M04b, E13)', () => {
  async function mischbatterie(menge: string) {
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.type(await screen.findByRole('searchbox', { name: /Artikel aus dem Lager/ }), 'Mischbatterie');
    await userEvent.click(await screen.findByRole('button', { name: /Mischbatterie auf die Rüstliste/ }));
    const feld = screen.getByRole('textbox', { name: 'Menge' });
    await userEvent.clear(feld);
    await userEvent.type(feld, menge);
  }
  const id = () => MATERIAL.find((m) => m.name === 'Mischbatterie')!.id;

  it('was das Regal nicht hat, deckt die Bestellung für das Lager — kein Angebot einer zweiten Anforderung', async () => {
    lagerStand = new Map([[id(), { bestand: 1, zugesagt: 0, geplant: 0, frei: 1 }]]);
    zulaufMock = new Map([[id(), [{ menge: 5, bestellt: true, termin: '2026-09-01' }]]]);
    zeige();
    await mischbatterie('3');
    expect(await screen.findByText('wird geliefert bis 01.09.')).toBeInTheDocument();
    // Der Zustand sagt es schon: kein zweiter Satz daneben (D4-T7). Gegenprobe (gesehen): vorher stand „Im Lager fehlen 2.“ darunter.
    expect(screen.queryByText(/Im Lager fehlen/)).toBeNull();
    expect(screen.getByText('Kommt mit der Bestellung für das Lager')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Anforderung über/ })).toBeNull();
    lagerStand = null;
    zulaufMock = new Map();
  });

  it('Gegenprobe: ohne Zulauf fehlt es und wird angeboten; der Zustand sagt „fehlt“', async () => {
    lagerStand = new Map([[id(), { bestand: 1, zugesagt: 0, geplant: 0, frei: 1 }]]);
    zeige();
    await mischbatterie('3');
    expect(await screen.findByText('fehlt 2')).toBeInTheDocument();
    expect(screen.queryByText(/Im Lager fehlen/)).toBeNull();
    expect(screen.getByRole('button', { name: /Anforderung über 2 anlegen/ })).toBeInTheDocument();
    lagerStand = null;
  });

  it('mit abgeschalteter Materialbereitschaft bleibt die Fehlmenge, nur der Zustand fällt weg', async () => {
    lagerStand = new Map([[id(), { bestand: 1, zugesagt: 0, geplant: 0, frei: 1 }]]);
    authWert.company = { id: 'perl', name: 'Perl Installationen', modules: { 'material.materialbereitschaft': false } };
    try {
      zeige();
      await mischbatterie('3');
      expect(await screen.findByRole('button', { name: /Anforderung über 2 anlegen/ })).toBeInTheDocument();
      expect(screen.queryByText('fehlt 2')).toBeNull();
      // Ohne den Zustand trägt der Satz die Auskunft — einer von beiden steht immer da.
      expect(screen.getByText(/Im Lager fehlen/)).toHaveTextContent('Im Lager fehlen 2');
    } finally {
      authWert.company = { id: 'perl', name: 'Perl Installationen' };
      lagerStand = null;
    }
  });
});

describe('Rüstliste: Nachbestellung und Reservierung', () => {
  async function baustelleWaehlen() {
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
  }

  it('nach dem Anlegen ist der Knopf erledigt — keine doppelte Anforderung (G14, M5)', async () => {
    // Gespeichert: 3 Mischbatterien, davon 2 über eine verknüpfte Anforderung; im Regal 1.
    const id = MATERIAL.find((m) => m.name === 'Mischbatterie')!.id;
    lagerStand = new Map([[id, { bestand: 1, zugesagt: 0, geplant: 1, frei: 0 }]]);
    ruestlisten = [{
      id: 'l1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', uids: ['u1'],
      positionen: [{ id: 'p1', materialId: id, name: 'Mischbatterie', menge: 3, angefordert: 2 }],
    } as EinsatzMaterial & { id: string }];
    zeige();
    await baustelleWaehlen();
    expect(await screen.findByText('Anforderung angelegt')).toBeInTheDocument();
    expect(screen.getByText(/Davon 2 über eine Anforderung/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Anforderung über/ })).toBeNull();
    lagerStand = null;
  });

  it('fordert nur den Rest an, wenn die Menge über das Angeforderte wächst (M5)', async () => {
    const id = MATERIAL.find((m) => m.name === 'Mischbatterie')!.id;
    lagerStand = new Map([[id, { bestand: 1, zugesagt: 0, geplant: 1, frei: 0 }]]);
    ruestlisten = [{
      id: 'l1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', uids: ['u1'],
      positionen: [{ id: 'p1', materialId: id, name: 'Mischbatterie', menge: 3, angefordert: 2 }],
    } as EinsatzMaterial & { id: string }];
    zeige();
    await baustelleWaehlen();
    const menge = await screen.findByRole('textbox', { name: 'Menge' });
    await userEvent.clear(menge);
    await userEvent.type(menge, '5');
    // Für diese Liste frei ist 1 (ihr eigener Teil aus dem Regal); es fehlen 4, davon 2 schon angefordert.
    expect(await screen.findByRole('button', { name: /Anforderung über 2 anlegen/ })).toBeInTheDocument();
    lagerStand = null;
  });

  it('rechnet mit dem, was nach anderen Zusagen und Rüstlisten frei ist (M32)', async () => {
    const id = MATERIAL.find((m) => m.name === 'Mischbatterie')!.id;
    // Im Regal 1, aber schon für einen anderen Einsatz geplant: für diese Liste nichts frei.
    lagerStand = new Map([[id, { bestand: 1, zugesagt: 0, geplant: 1, frei: 0 }]]);
    zeige();
    await baustelleWaehlen();
    await userEvent.type(await screen.findByRole('searchbox', { name: /Artikel aus dem Lager/ }), 'Mischbatterie');
    await userEvent.click(await screen.findByRole('button', { name: /Mischbatterie auf die Rüstliste/ }));
    expect(await screen.findByRole('button', { name: /Anforderung über 1 anlegen/ })).toBeInTheDocument();
    expect(screen.getByText(/für diese Liste frei/)).toBeInTheDocument();
    lagerStand = null;
  });
});

/*
  EINSTUFUNG UND HELFER-KENNZEICHEN (Entscheidung 03.10.2026). Die Einstufung
  an der Person bestimmt den Satz; der Haken am Einsatz bleibt nur für die
  Ausnahme bei Fachkräften. Ein Haken beim Lehrling verdrängte seinen
  Lehrlingssatz — falscher Betrag auf der Rechnung.
*/
describe('Einsatzplanung — Einstufung', () => {
  const HELFERIN: AppUser = { ...MONTEUR, id: 'u3', uid: 'u3', name: 'Hanna Helfer', einstufung: 'helfer' } as AppUser;
  const LEHRLING: AppUser = {
    ...MONTEUR, id: 'u4', uid: 'u4', name: 'Leo Lehrling',
    einstufung: 'lehrling', lehrbeginn: '2025-09-01', lehrzeitMonate: 36,
  } as AppUser;
  const OBERMONTEUR: AppUser = { ...MONTEUR, id: 'u5', uid: 'u5', name: 'Otto Ober', einstufung: 'obermonteur' } as AppUser;

  async function einplanenUndSpeichern(...namen: RegExp[]) {
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    for (const n of namen) await userEvent.click(screen.getByRole('checkbox', { name: n }));
  }
  const speichern = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    return speichere.mock.calls[0][3] as { userId: string; asHelper: boolean }[];
  };

  it('plant den eingestuften Helfer als Helfer ein — ohne Haken zur Wahl', async () => {
    personen = [MONTEUR, HELFERIN];
    zeige();
    await einplanenUndSpeichern(/^Hanna Helfer/);
    expect(screen.queryByRole('switch', { name: 'als Helfer' })).toBeNull();
    const zeilen = await speichern();
    expect(zeilen).toEqual([expect.objectContaining({ userId: 'u3', asHelper: true })]);
  });

  it('bietet dem Lehrling keinen Helfer-Haken an und speichert ihn ohne', async () => {
    personen = [MONTEUR, LEHRLING];
    // Eine ältere Einteilung mit Haken wird beim nächsten Speichern richtig.
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042',
        userId: 'u4', userName: 'Leo Lehrling', asHelper: true,
      } as Assignment & { id: string },
    ];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Leo Lehrling/ })).toBeChecked());
    expect(screen.queryByRole('switch', { name: 'als Helfer' })).toBeNull();
    const zeilen = await speichern();
    expect(zeilen).toEqual([expect.objectContaining({ userId: 'u4', asHelper: false })]);
  });

  it('Gegenprobe: Facharbeiter und Obermonteur behalten den Haken für die Ausnahme', async () => {
    personen = [MONTEUR, OBERMONTEUR];
    zeige();
    await einplanenUndSpeichern(/^Max Mustermann/, /^Otto Ober/);
    const haken = screen.getAllByRole('switch', { name: 'als Helfer' });
    expect(haken).toHaveLength(2);
    haken.forEach((h) => expect(h).not.toBeChecked());
    await userEvent.click(haken[1]);
    const zeilen = await speichern();
    expect(zeilen.find((z) => z.userId === 'u1')?.asHelper).toBe(false);
    expect(zeilen.find((z) => z.userId === 'u5')?.asHelper).toBe(true);
  });

  it('zählt am Einsatz die tatsächliche Stufe statt „Facharbeiter“ für alle', async () => {
    personen = [MONTEUR, KOLLEGE, LEHRLING, OBERMONTEUR];
    einsaetze = [
      { id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' },
      { id: 'a2', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u2', userName: 'Erna Beispiel', asHelper: true },
      { id: 'a3', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u4', userName: 'Leo Lehrling' },
      { id: 'a4', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u5', userName: 'Otto Ober' },
    ] as (Assignment & { id: string })[];
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Einsätze' })).closest('section')!;
    for (const t of ['1 Facharbeiter', '1 Obermonteur', '1 Helfer', '1 Lehrling']) {
      expect(within(karte).getByText(t)).toBeInTheDocument();
    }
    // An der Person steht die Stufe, wo sie vom Facharbeiter abweicht.
    const zeile = (name: string) => within(karte).getByText(name).closest('li')!;
    expect(within(zeile('Leo Lehrling')).getByText('Lehrling')).toBeInTheDocument();
    expect(within(zeile('Otto Ober')).getByText('Obermonteur')).toBeInTheDocument();
    expect(within(zeile('Max Mustermann')).queryByText('Facharbeiter')).toBeNull();
  });

  it('zeigt keine „0 Facharbeiter“, wenn nur ein Lehrling eingeteilt ist', async () => {
    personen = [MONTEUR, LEHRLING, HELFERIN];
    einsaetze = [
      { id: 'a3', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u4', userName: 'Leo Lehrling' },
      { id: 'a5', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u3', userName: 'Hanna Helfer' },
      { id: 'a6', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann', asHelper: true },
    ] as (Assignment & { id: string })[];
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Einsätze' })).closest('section')!;
    expect(await within(karte).findByText('1 Lehrling')).toBeInTheDocument();
    expect(within(karte).getByText('2 Helfer')).toBeInTheDocument();
    expect(within(karte).queryByText(/Facharbeiter/)).toBeNull();
  });
});

describe('Termine in der Tagesplanung (Plan 10.4)', () => {
  it('stehen beim gewählten Tag über den Einsätzen — mit „Termin anlegen" für die Planung', async () => {
    zeige({ datum: '2026-09-03' });
    const titel = await screen.findByRole('heading', { name: 'Termine' });
    expect(within(titel.closest('section')!).getByRole('button', { name: 'Termin anlegen' })).toBeInTheDocument();
    await waitFor(() => expect(listTermineImZeitraum).toHaveBeenCalledWith('perl', '2026-09-03', '2026-09-03'));
  });

  /*
    DASSELBE ⋯ WIE IN WOCHE UND MONAT (20.10.2026): hier öffnet es das
    Fenster der Karte „Termine“ — ein Fenster, ein Schreibweg, und die Liste
    lädt nach dem Speichern neu.
  */
  it('„Termin anlegen“ im ⋯ des Seitenkopfs öffnet das Fenster der Karte mit dem gewählten Tag', async () => {
    zeige({ datum: '2026-09-03' });
    await screen.findByRole('heading', { name: 'Termine' });
    await userEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen für Einsatzplanung' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Termin anlegen' }));
    expect(within(screen.getByRole('dialog', { name: 'Termin anlegen' })).getByLabelText('Tag')).toHaveValue('2026-09-03');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('Gegenprobe: wer Termine nicht schreiben darf, hat kein ⋯', async () => {
    const vorher = authWert.user.role;
    (authWert.user as { role: string }).role = 'Buchhaltung';
    try {
      zeige({ datum: '2026-09-03' });
      await screen.findByRole('heading', { name: 'Termine' });
      expect(screen.queryByRole('button', { name: 'Weitere Aktionen für Einsatzplanung' })).toBeNull();
    } finally {
      (authWert.user as { role: string }).role = vorher;
    }
  });
});

/*
  RUNDE 3, G23: Einsatz und Lieferung am selben Tag auf derselben Baustelle
  standen getrennt — ohne Hinweis am Einsatz.
*/
describe('Termine am Einsatz (Runde 3, G23)', () => {
  const termin = (rest: Record<string, unknown>) => ({
    id: 't1', companyId: 'perl', art: 'Lieferung', datum: HEUTE, zeitVon: '08:00', zeitBis: '10:00',
    projectNumber: '2026-042', teilnehmer: [], ...rest,
  });

  it('nennt beim Planen die Lieferung auf dieser Baustelle am selben Tag', async () => {
    vi.mocked(listTermineImZeitraum).mockResolvedValue([termin({})] as never);
    try {
      zeige();
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
      const satz = (await screen.findByText(/Am selben Tag auf dieser Baustelle:/)).closest('p');
      expect(satz).toHaveTextContent(/Lieferung.*08:00–10:00/);
    } finally {
      vi.mocked(listTermineImZeitraum).mockResolvedValue([]);
    }
  });

  it('… und an der Baustelle in der Liste der Einsätze', async () => {
    einsaetze = [{
      id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann',
    } as Assignment & { id: string }];
    vi.mocked(listTermineImZeitraum).mockResolvedValue([termin({})] as never);
    try {
      zeige();
      const karte = (await screen.findByRole('heading', { name: 'Einsätze' })).closest('section')!;
      expect(await within(karte).findByText(/Am selben Tag:/)).toBeInTheDocument();
      expect(within(karte).getByText(/Am selben Tag:/).closest('p')).toHaveTextContent(/Lieferung.*08:00–10:00/);
    } finally {
      vi.mocked(listTermineImZeitraum).mockResolvedValue([]);
    }
  });

  it('Gegenprobe: ein Termin auf einer anderen Baustelle steht nicht am Einsatz', async () => {
    einsaetze = [{
      id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann',
    } as Assignment & { id: string }];
    vi.mocked(listTermineImZeitraum).mockResolvedValue([termin({ projectNumber: '2026-099' })] as never);
    try {
      zeige();
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
      await screen.findByRole('heading', { name: 'Termine' });
      await waitFor(() => expect(listTermineImZeitraum).toHaveBeenCalled());
      expect(screen.queryByText(/Am selben Tag/)).not.toBeInTheDocument();
    } finally {
      vi.mocked(listTermineImZeitraum).mockResolvedValue([]);
    }
  });
});

/*
  RUNDE 4 (Auftrag 4.1): „Tag planen“ ist die Ansicht „Tag“ der
  Einsatzplanung — derselbe Seitenkopf, der Umschalter statt der Reiter, der
  Inhalt unverändert.
*/
describe('„Tag“ in der Einsatzplanung (Runde 4)', () => {
  it('trägt den Kopf der Einsatzplanung und den Umschalter — „Tag“ gewählt, kein zweiter Titel', async () => {
    zeige();
    expect(await screen.findByRole('heading', { level: 1, name: 'Einsatzplanung' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Tag planen' })).toBeNull();
    const wahl = within(screen.getByRole('group', { name: 'Zeitraum' }));
    expect(wahl.getByRole('button', { name: 'Tag' })).toHaveAttribute('aria-pressed', 'true');
    expect(wahl.getByRole('button', { name: 'Woche' })).toHaveAttribute('aria-pressed', 'false');
    // Der Inhalt bleibt: Formular, Termine, Einsätze.
    expect(screen.getByRole('heading', { name: 'Einsatz planen' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Termine' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Einsätze' })).toBeInTheDocument();
  });

  it('der Termin-Hinweis bleibt hier, wo er war — nach dem Hinweis „Wochenende“ (im Seitenfenster steht er davor)', async () => {
    vi.mocked(listTermineImZeitraum).mockResolvedValue([
      { id: 't1', companyId: 'perl', art: 'Lieferung', datum: '2026-09-05', zeitVon: '08:00', zeitBis: '10:00', projectNumber: '2026-042', teilnehmer: [] },
    ] as never);
    try {
      zeige({ datum: '2026-09-05', projectNumber: '2026-042' });
      const termin = await screen.findByText(/Am selben Tag auf dieser Baustelle:/);
      const wochenende = screen.getByText(/Wochenende\. Einsatz ist/);
      expect(wochenende.compareDocumentPosition(termin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally {
      vi.mocked(listTermineImZeitraum).mockResolvedValue([]);
    }
  });
});

/*
  ERST MIT DER BELEGSCHAFT (11.10.2026). Bis sie kam, stand in der Auswahl
  „Keine aktiven Mitarbeiter vorhanden.“ — bei jedem Besuch, gemessen am
  Bestand „fünf Jahre“; dann schob sich die Liste darunter (0,07).
  Gegenprobe: gegen den Stand davor rot.
*/
describe('Tag planen — Auswahl erst mit der Belegschaft', () => {
  afterEach(() => {
    vi.mocked(listUsers).mockImplementation(async () => personen);
  });

  it('sagt nie „Keine aktiven Mitarbeiter vorhanden.“, solange die Belegschaft lädt', async () => {
    let freigeben: () => void = () => undefined;
    vi.mocked(listUsers).mockImplementation(() => new Promise((fertig) => { freigeben = () => fertig(personen); }));
    zeige();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByText('Keine aktiven Mitarbeiter vorhanden.')).not.toBeInTheDocument();
    await act(async () => { freigeben(); });
    expect(await screen.findAllByText(MONTEUR.name)).not.toHaveLength(0);
  });

  it('beim zweiten Besuch steht die Auswahl sofort da', async () => {
    zwischenspeicherFuer('pl', 'perl');
    const erst = zeige();
    expect(await screen.findAllByText(MONTEUR.name)).not.toHaveLength(0);
    erst.unmount();
    vi.mocked(listUsers).mockImplementation(() => new Promise(() => undefined));
    zeige();
    expect(await screen.findAllByText(MONTEUR.name)).not.toHaveLength(0);
  });
});

/*
  KEIN SCHRIFTFELD IN „TAG“ (E88), wie in Woche und Monat — der Umschalter
  steht in allen drei Ansichten an derselben Stelle (Runde 5, G9). Was das
  Schriftfeld nannte, steht weiter auf der Seite: der Tag im Kalender, wer
  verfügbar noch keinen Einsatz hat in der Zeile unter den Einsätzen.
  Abgelöst sind die zwei Prüfungen des Schriftfelds (Planlinie, B1).
*/
describe('Einsatzplanung „Tag“ — ohne Schriftfeld (E88)', () => {
  it('kein Schriftfeld; „Noch nicht eingeteilt“ nennt weiter, wer verfügbar ist', async () => {
    einsaetze = [
      { id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string },
    ];
    zeige();
    expect(await screen.findByText(/Noch nicht eingeteilt \(1\)/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Stand der Planung' })).toBeNull();
  });
});

/*
  BEFUND 09.11.2026 (HOCH): nach dem Blättern im Kalender blieb der gewählte
  Tag im alten Monat stehen, dessen Einsätze nicht mehr geladen waren. Das
  Formular zeigte niemanden angehakt; wer dann jemanden anhakte und
  speicherte, löschte die bestehende Einteilung des Tages — Speichern
  ersetzt alle Einsätze des Paares aus Tag und Baustelle.
*/
describe('Tag planen — Blättern im Monat löscht nichts', () => {
  const PAUL: AppUser = { ...MONTEUR, id: 'u3', uid: 'u3', name: 'Paul Neu' } as AppUser;
  const einsatz = (id: string, date: string, wer: AppUser) =>
    ({ id, companyId: 'perl', date, projectNumber: '2026-042', userId: wer.uid, userName: wer.name }) as Assignment & { id: string };
  const speichernKnopf = () => screen.getByRole('button', { name: 'Speichern' });

  beforeEach(() => {
    personen = [MONTEUR, KOLLEGE, PAUL];
    einsaetze = [einsatz('a1', '2026-09-20', MONTEUR), einsatz('a2', '2026-09-20', KOLLEGE)];
  });

  it('der gewählte Tag wandert mit — gespeichert wird nie der alte Tag mit gekürzter Liste', async () => {
    zeige({ datum: '2026-09-20', projectNumber: '2026-042' });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    expect(screen.getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'Nächster Monat' }));
    // Genau der gemeldete Ablauf: niemand steht angehakt da, Paul kommt dazu, gespeichert wird.
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).not.toBeChecked());
    await userEvent.click(screen.getByRole('checkbox', { name: /^Paul Neu/ }));
    await userEvent.click(speichernKnopf());

    await waitFor(() => expect(speichere).toHaveBeenCalled());
    const [, datum, , zeilen] = speichere.mock.calls[0];
    // Der 20.09. wurde nicht angerührt — gespeichert ist der 20.10., auf den das Formular jetzt zeigt.
    expect(speichere.mock.calls.some((c) => c[1] === '2026-09-20')).toBe(false);
    expect(datum).toBe('2026-10-20');
    expect(zeilen.map((z: { userId: string }) => z.userId)).toEqual(['u3']);
    expect(screen.getByRole('heading', { name: 'Dienstag 20.10.' })).toBeInTheDocument();
  });

  it('zurückgeblättert stehen die Einsätze des Tages wieder angehakt da', async () => {
    zeige({ datum: '2026-09-20', projectNumber: '2026-042' });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    await userEvent.click(screen.getByRole('button', { name: 'Nächster Monat' }));
    await screen.findByRole('heading', { name: 'Dienstag 20.10.' });
    await userEvent.click(screen.getByRole('button', { name: 'Vorheriger Monat' }));
    await screen.findByRole('heading', { name: 'Sonntag 20.09.' });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    expect(screen.getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Paul Neu/ })).not.toBeChecked();
  });

  it('gibt es den Tag im neuen Monat nicht, gilt dessen letzter (31.10. → 30.11.)', async () => {
    zeige({ datum: '2026-10-31' });
    await screen.findByRole('heading', { name: 'Samstag 31.10.' });
    await userEvent.click(screen.getByRole('button', { name: 'Nächster Monat' }));
    expect(await screen.findByRole('heading', { name: 'Montag 30.11.' })).toBeInTheDocument();
  });

  it('speichert nicht, solange die Einsätze der Woche noch nicht da sind — auch nicht beim Einstieg', async () => {
    abo.halten = true;
    zeige({ datum: '2026-09-20', projectNumber: '2026-042' });
    await screen.findByRole('heading', { name: 'Sonntag 20.09.' });
    // Keine leere Auswahl, die wie „niemand eingeteilt“ aussieht — und kein Speichern.
    expect(screen.queryByRole('checkbox', { name: /^Paul Neu/ })).toBeNull();
    expect(speichernKnopf()).toBeDisabled();
    expect(screen.getByText(/Die Planung dieses Tages wird noch geladen/)).toBeInTheDocument();

    await act(async () => abo.offen.find((o) => o.woche === '2026-09-14')!.liefern());
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    expect(speichernKnopf()).toBeEnabled();
    expect(screen.queryByText(/Die Planung dieses Tages wird noch geladen/)).toBeNull();
  });

  it('… und nach dem Blättern, bis die neue Woche geliefert hat', async () => {
    zeige({ datum: '2026-09-20', projectNumber: '2026-042' });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    abo.halten = true;
    await userEvent.click(screen.getByRole('button', { name: 'Nächster Monat' }));
    await screen.findByRole('heading', { name: 'Dienstag 20.10.' });
    expect(speichernKnopf()).toBeDisabled();
    // Die Tagesliste behauptet kein „Keine Einsätze“, solange sie nichts weiß.
    expect(screen.queryByText('Keine Einsätze an diesem Tag.')).toBeNull();

    await act(async () => abo.offen.find((o) => o.woche === '2026-10-19')!.liefern());
    await waitFor(() => expect(speichernKnopf()).toBeEnabled());
    expect(screen.getByText('Keine Einsätze an diesem Tag.')).toBeInTheDocument();
  });
});

/*
  DIESELBE LÜCKE BEI DER RÜSTLISTE: nach einem Wechsel des Tages stand bis
  zur ersten Antwort die Liste des vorigen Tages im Formular — und ein
  Speichern schrieb sie über die Liste des neuen Tages.
*/
describe('Tag planen — die Rüstliste gehört zum gewählten Tag', () => {
  it('übernimmt beim Tageswechsel nicht die Liste des Vortags und speichert erst mit der eigenen', async () => {
    ruestlisten = [
      {
        id: 'perl_2026-09-01_2026-042', companyId: 'perl', date: HEUTE,
        projectNumber: '2026-042', uids: ['u1'],
        positionen: [{ id: 'p1', materialId: 'm1', name: 'Eckventil 1/2', menge: 4 }],
      } as EinsatzMaterial & { id: string },
    ];
    zeige({ datum: HEUTE, projectNumber: '2026-042' });
    expect(await screen.findByDisplayValue('4')).toBeInTheDocument();

    listenAbo.halten = true;
    await userEvent.click(screen.getByRole('button', { name: /^Mittwoch, 2\. September/ }));
    await screen.findByRole('heading', { name: 'Mittwoch 02.09.' });
    expect(screen.queryByDisplayValue('4')).toBeNull();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();

    await act(async () => listenAbo.offen.find((o) => o.tag === '2026-09-02')!.liefern());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled());
    expect(screen.queryByText('Eckventil 1/2')).toBeNull();
  });
});

/*
  FREMDE ÄNDERUNGEN IM BETRIEB (Durchsicht 15.11.2026, P1) — durch die ganze
  Kette: Live-Abo des Monats, Filter auf den Tag, Abo der Rüstlisten. Jede
  Meldung bringt neue Listen; das Formular darf davon nur übernehmen, was
  genau sein Paar aus Tag und Baustelle betrifft. Im Einzelnen geprüft in
  EinsatzFormularLive.test.tsx.
*/
describe('Tag planen — fremde Änderungen im Betrieb (P1)', () => {
  const LISTE = {
    id: 'perl_2026-09-01_2026-042', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', uids: ['u1'],
    positionen: [{ id: 'p1', materialId: 'm1', name: 'Eckventil 1/2', menge: 4 }],
  } as EinsatzMaterial & { id: string };
  const kommentar = () => screen.getByRole('textbox', { name: 'Kommentar / Aufgabe' }) as HTMLInputElement;

  async function eingeben() {
    einsaetze = [{ id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann', comment: 'Rohinstallation' } as Assignment & { id: string }];
    ruestlisten = [LISTE];
    zeige({ datum: HEUTE, projectNumber: '2026-042' });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    await userEvent.click(screen.getByRole('checkbox', { name: /^Erna Beispiel/ }));
    await userEvent.clear(kommentar());
    await userEvent.type(kommentar(), 'Vorwand setzen');
    const menge = await screen.findByRole('textbox', { name: 'Menge' });
    await userEvent.clear(menge);
    await userEvent.type(menge, '6');
  }

  it('eine Meldung zu einer anderen Baustelle und ein Abhaken lassen die Eingabe stehen — nur die eingeladene Zeile steht fest', async () => {
    await eingeben();
    einsaetze = [
      ...einsaetze,
      { id: 'b1', companyId: 'perl', date: HEUTE, projectNumber: '2026-099', userId: 'u2', userName: 'Erna Beispiel' } as Assignment & { id: string },
    ];
    ruestlisten = [{ ...LISTE, geladen: { p1: { von: 'Max Mustermann', am: Date.UTC(2026, 8, 1, 4, 12) } } }];
    await act(async () => liveMelden());

    expect(screen.getByRole('checkbox', { name: /^Erna Beispiel/ })).toBeChecked();
    expect(kommentar().value).toBe('Vorwand setzen');
    // Seit dem 24.12.2026: vier Stück liegen im Bus, also gilt für diese Zeile die gespeicherte Menge.
    expect(screen.getByText('Schon eingeladen, steht fest')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Menge' })).toBeNull();
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
  });

  it('eine Meldung zu DIESER Baustelle: die Eingabe bleibt, ein Hinweis fragt, Speichern wartet', async () => {
    await eingeben();
    einsaetze = [{ ...einsaetze[0], id: 'a2', comment: 'Silikon' }];
    await act(async () => liveMelden());

    expect(kommentar().value).toBe('Vorwand setzen');
    expect(screen.getByText(/Inzwischen geändert — übernehmen\?/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(kommentar().value).toBe('Silikon');
    // Übernommen wird nur der geänderte Teil: die Rüstliste war nicht betroffen.
    expect(screen.getByRole('textbox', { name: 'Menge' })).toHaveValue('6');
  });
});

/*
  ÜBER MEHRERE TAGE UND AUF DEN NÄCHSTEN WERKTAG (B4, F2, E85). Der erste
  Tag läuft wie bisher über `saveAssignments` (samt Rüstliste); die Folgetage
  übernimmt die Datenbank in einem Aufruf und sagt, was anders lief.
*/
describe('Einsatzplanung — mehrere Tage', () => {
  async function waehleMax() {
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(screen.getByRole('checkbox', { name: /^Max Mustermann/ }));
  }
  const geplant = (datum: string) => ({ datum, ergebnis: 'geplant', eingeteilt: ['Max Mustermann'], abwesend: [], anderswo: [] });

  it('Gegenprobe: ohne den Haken bleibt es ein Tag, die Folgetage werden nicht angefasst', async () => {
    await waehleMax();
    expect(screen.queryByLabelText('bis einschließlich')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    expect(folgetage).not.toHaveBeenCalled();
  });

  it('plant den ersten Tag wie bisher und übergibt die Folgetage bis einschließlich, nur Werktage', async () => {
    folgeAntwort = [geplant('2026-09-02'), geplant('2026-09-03'), geplant('2026-09-04')];
    await waehleMax();
    await userEvent.click(screen.getByRole('switch', { name: 'Auch an den folgenden Tagen' }));
    expect(screen.getByRole('switch', { name: 'nur Werktage' })).toBeChecked();
    await userEvent.type(screen.getByLabelText('bis einschließlich'), '2026-09-04');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(folgetage).toHaveBeenCalled());
    expect(speichere.mock.calls[0][1]).toBe(HEUTE);
    const [betrieb, von, bis, baustelle, zeilen, nurWerktage] = folgetage.mock.calls[0];
    expect([betrieb, von, bis, baustelle, nurWerktage]).toEqual(['perl', '2026-09-02', '2026-09-04', '2026-042', true]);
    expect(zeilen[0]).toMatchObject({ userId: 'u1', projectNumber: '2026-042' });
    expect(await screen.findByText(/dazu 3 weitere Tage/)).toBeInTheDocument();
    // Lief alles wie gewählt, schließt das Formular wie nach einem Tag.
    expect(screen.queryByText(/Nicht an jedem Tag wie gewählt/)).toBeNull();
  });

  it('nennt die Tage, an denen etwas anders lief, und bleibt bis „Fertig“ stehen', async () => {
    folgeAntwort = [
      { datum: '2026-09-02', ergebnis: 'geplant', eingeteilt: [], abwesend: ['Max Mustermann'], anderswo: [] },
      { datum: '2026-09-03', ergebnis: 'ergaenzt', eingeteilt: ['Max Mustermann'], abwesend: [], anderswo: [] },
    ];
    await waehleMax();
    await userEvent.click(screen.getByRole('switch', { name: 'Auch an den folgenden Tagen' }));
    await userEvent.click(screen.getByRole('switch', { name: 'nur Werktage' }));
    await userEvent.type(screen.getByLabelText('bis einschließlich'), '2026-09-03');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText(/Nicht an jedem Tag wie gewählt/)).toBeInTheDocument();
    expect(folgetage.mock.calls[0][5]).toBe(false);
    // Bleibt gleich (V13): ein neues Paar wird nur ergänzt, nicht angeglichen.
    expect(folgetage.mock.calls[0][6]).toBe(false);
    expect(screen.getByText(/Max Mustermann abwesend, nicht eingeteilt/)).toBeInTheDocument();
    expect(screen.getByText(/war schon geplant — ergänzt/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByText(/Nicht an jedem Tag wie gewählt/)).toBeNull();
  });

  it('verlangt ein Ende nach dem ersten Tag und höchstens ein Jahr', async () => {
    await waehleMax();
    await userEvent.click(screen.getByRole('switch', { name: 'Auch an den folgenden Tagen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/„bis einschließlich“ nach dem ersten Tag/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('bis einschließlich'), '2027-09-02');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/höchstens 366 Tage/)).toBeInTheDocument();
    expect(speichere).not.toHaveBeenCalled();
    expect(folgetage).not.toHaveBeenCalled();
  });

  it('scheitern die Folgetage, steht da, dass der erste Tag gespeichert ist', async () => {
    folgeFehler = true;
    await waehleMax();
    await userEvent.click(screen.getByRole('switch', { name: 'Auch an den folgenden Tagen' }));
    await userEvent.type(screen.getByLabelText('bis einschließlich'), '2026-09-04');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/Die weiteren Tage sind nicht gespeichert/)).toBeInTheDocument();
    expect(speichere).toHaveBeenCalledTimes(1);
  });
});

describe('Einsatzplanung — auf den nächsten Werktag kopieren', () => {
  it('kopiert die Mannschaft einer Baustelle mit Zeit und Aufgabe auf den nächsten Werktag', async () => {
    einsaetze = [
      {
        id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann',
        asHelper: true, comment: 'Steigleitung', zeitVon: '07:00', zeitBis: '12:00',
      } as Assignment & { id: string },
    ];
    folgeAntwort = [{ datum: '2026-09-02', ergebnis: 'geplant', eingeteilt: ['Max Mustermann'], abwesend: [], anderswo: [] }];
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Familie Huber (2026-042) auf Mi., 02.09.2026 kopieren' }));
    await waitFor(() => expect(folgetage).toHaveBeenCalled());
    const [, von, bis, baustelle, zeilen, nurWerktage] = folgetage.mock.calls[0];
    expect([von, bis, baustelle, nurWerktage]).toEqual(['2026-09-02', '2026-09-02', '2026-042', true]);
    expect(zeilen[0]).toMatchObject({ userId: 'u1', asHelper: true, comment: 'Steigleitung', zeitVon: '07:00', zeitBis: '12:00', date: '2026-09-02' });
    expect(await screen.findByText(/kopiert/)).toBeInTheDocument();
    // Gegenprobe: der heutige Tag bleibt, wie er ist.
    expect(speichere).not.toHaveBeenCalled();
    expect(loesche).not.toHaveBeenCalled();
  });

  it('war am Ziel schon alles so geplant, sagt es das', async () => {
    einsaetze = [
      { id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string },
    ];
    folgeAntwort = [{ datum: '2026-09-02', ergebnis: 'unveraendert', eingeteilt: [], abwesend: [], anderswo: [] }];
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: /kopieren/ }));
    expect(await screen.findByText(/war schon alles so geplant/)).toBeInTheDocument();
  });
});

/* Im Einblick des Supports liefert die Abwesenheit nichts — mehrere Tage und Kopieren wären dort blind (E85). */
describe('Einsatzplanung — im Einblick des Supports', () => {
  afterEach(() => { authWert.einblick = null; });

  it('weder „Auch an den folgenden Tagen“ noch Kopieren; der einzelne Tag bleibt', async () => {
    authWert.einblick = { stufe: 'mitarbeiten' };
    einsaetze = [
      { id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string },
    ];
    zeige();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
    expect(screen.queryByRole('switch', { name: 'Auch an den folgenden Tagen' })).toBeNull();
    expect(screen.queryByRole('button', { name: /kopieren$/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
  });

  it('Gegenprobe: ohne Einblick sind beide da', async () => {
    einsaetze = [
      { id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string },
    ];
    zeige();
    expect(await screen.findByRole('button', { name: /kopieren$/ })).toBeInTheDocument();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    expect(screen.getByRole('switch', { name: 'Auch an den folgenden Tagen' })).toBeInTheDocument();
  });
});

/*
  L9 (Durchsicht 15.11.2026): die Tagesplanung lud für einen Tag den ganzen
  Monat aller Personen. Jetzt die Woche des Tages, und die Markierungen im
  Kalender als Zählung je Tag aus der Datenbank (`einsatz_tage`).
*/
describe('Tag planen — lädt die Woche, zählt den Monat', () => {
  const einsatz = (id: string, date: string, wer: AppUser, projectNumber = '2026-042') =>
    ({ id, companyId: 'perl', date, projectNumber, userId: wer.uid, userName: wer.name }) as Assignment & { id: string };

  beforeEach(() => {
    einsaetze = [
      einsatz('a1', '2026-09-16', MONTEUR),
      einsatz('a2', '2026-09-16', KOLLEGE),
      einsatz('a3', '2026-09-16', KOLLEGE, '2026-043'),
      einsatz('a4', '2026-09-03', MONTEUR),
    ];
  });

  it('holt die Einsätze der Woche des Tages, nicht des Monats — Gegenprobe: ein Tag in derselben Woche holt nichts nach', async () => {
    zeige({ datum: '2026-09-16' });
    await screen.findByRole('heading', { name: 'Mittwoch 16.09.' });
    expect(abo.bereiche).toEqual(['2026-09-14…2026-09-20']);
    await userEvent.click(screen.getByRole('button', { name: /^Freitag, 18\. September/ }));
    await screen.findByRole('heading', { name: 'Freitag 18.09.' });
    expect(abo.bereiche).toEqual(['2026-09-14…2026-09-20']);
    await userEvent.click(screen.getByRole('button', { name: /^Donnerstag, 3\. September/ }));
    await screen.findByRole('heading', { name: 'Donnerstag 03.09.' });
    expect(abo.bereiche).toEqual(['2026-09-14…2026-09-20', '2026-08-31…2026-09-06']);
  });

  it('die Markierungen kommen als Zählung der Baustellen je Tag, für den ganzen Monat', async () => {
    zeige({ datum: '2026-09-16' });
    expect(await screen.findByRole('button', { name: /^Mittwoch, 16\. September, 2 Baustellen geplant$/ })).toBeInTheDocument();
    // Auch außerhalb der geladenen Woche.
    expect(screen.getByRole('button', { name: /^Donnerstag, 3\. September, 1 Baustelle geplant$/ })).toBeInTheDocument();
    expect(zaehlungen).toEqual(['2026-09-01…2026-09-30']);
  });
});

describe('Einer fällt aus — Ersetzen (D4-C1)', () => {
  const MAX_HEUTE = { id: 'e1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string };

  it('in der Liste des Tages steht, wer fehlt, mit „Ersetzen“ — der Freie übernimmt denselben Einsatz', async () => {
    umplane.mockClear();
    einsaetze = [MAX_HEUTE];
    weitereAbwesend = [{ userId: 'u1', von: HEUTE, bis: HEUTE, grund: null, zeiten: null }];
    zeige();
    expect(await screen.findByText('fehlt an diesem Tag (abwesend)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Max Mustermann ersetzen' }));
    const f = within(screen.getByRole('dialog', { name: 'Einsatz ersetzen' }));
    await userEvent.click(f.getByRole('button', { name: 'Erna Beispiel einteilen' }));
    expect(umplane.mock.calls).toEqual([['e1', HEUTE, 'u2', false]]);
    expect(loesche).not.toHaveBeenCalled();
    expect(speichere).not.toHaveBeenCalled();
  });

  it('Gegenprobe: wer da ist oder nur stundenweise weg, wird nicht als fehlend gezeigt', async () => {
    einsaetze = [MAX_HEUTE];
    weitereAbwesend = [{ userId: 'u1', von: HEUTE, bis: HEUTE, grund: 'ZA', zeiten: '13:00–17:00' }];
    zeige();
    await screen.findByRole('button', { name: 'Einsatz von Max Mustermann löschen' });
    expect(screen.queryByText(/fehlt an diesem Tag/)).toBeNull();
    expect(screen.queryByRole('button', { name: /ersetzen/i })).toBeNull();
  });

  it('nicht, solange im Formular eine ungespeicherte Einteilung steht — dort führt die Auswahl zum Ziel', async () => {
    einsaetze = [MAX_HEUTE];
    weitereAbwesend = [{ userId: 'u1', von: HEUTE, bis: HEUTE, grund: 'Urlaub', zeiten: null }];
    zeige({ datum: HEUTE, projectNumber: '2026-042' });
    expect(await screen.findByRole('button', { name: 'Max Mustermann ersetzen …' })).toBeInTheDocument();
    // Steht oben schon, wer fehlt, nennt ihn der zweite Hinweis nicht noch einmal.
    expect(screen.queryByText(/Abwesend an diesem Tag:|Ebenfalls abwesend:/)).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: /^Erna Beispiel/ }));
    expect(screen.queryByRole('button', { name: 'Max Mustermann ersetzen …' })).toBeNull();
    expect(screen.getByText(/Eingeteilt, fehlt an diesem Tag/)).toBeInTheDocument();
  });
});

/*
  AM HANDY ZUERST DER TAG (D4-A1, Paket 17): das Formular stand leer über
  Terminen und Einsätzen. GEGENPROBE (gesehen, am Stand davor): dort lag das
  Feld „Baustelle“ schon beim Öffnen auf der Seite, „Einsatz planen“ gab es
  als Knopf nicht.
*/
describe('Tag am Handy: der Bestand zuerst, planen im Blatt (D4-A1)', () => {
  const MAX_HEUTE = { id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId: 'u1', userName: 'Max Mustermann' } as Assignment & { id: string };
  const vorher = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => { window.matchMedia = vorher; });
  const blatt = () => within(screen.getByRole('dialog'));

  it('kein Formular auf der Seite; „Einsatz planen“ öffnet es leer im Blatt, gespeichert schließt es', async () => {
    zeige();
    expect(await screen.findByRole('heading', { name: 'Termine' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('combobox', { name: /Baustelle/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Einsatz planen' }));
    expect(screen.getByRole('dialog', { name: 'Einsatz planen' })).toBeInTheDocument();
    expect(blatt().getByRole('combobox', { name: /Baustelle/ })).toHaveValue('');
    await userEvent.selectOptions(blatt().getByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(await blatt().findByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.click(blatt().getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(speichere).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('kommt man mit einer Baustelle, steht das Blatt schon offen; „Bearbeiten“ in der Liste öffnet es ebenso', async () => {
    einsaetze = [MAX_HEUTE];
    zeige({ datum: HEUTE, projectNumber: '2026-042' });
    expect(await screen.findByRole('dialog', { name: 'Einsatz bearbeiten' })).toBeInTheDocument();
    await userEvent.click(blatt().getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: /^Einsatz Familie Huber.*bearbeiten$/ }));
    expect(screen.getByRole('dialog', { name: 'Einsatz bearbeiten' })).toBeInTheDocument();
    await waitFor(() => expect(blatt().getByRole('checkbox', { name: /^Max Mustermann/ })).toBeChecked());
  });

  it('mit Eingaben fragt das Schließen', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Einsatz planen' }));
    await userEvent.selectOptions(await blatt().findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.type(blatt().getByRole('textbox', { name: 'Kommentar / Aufgabe' }), 'Vorwand');
    await userEvent.click(blatt().getByRole('button', { name: 'Schließen' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
  });

  /*
    DREHEN VERLIERT NICHTS: quer ist ein Handy breiter als 760 px. GEGENPROBE
    (gesehen): ohne `imBlatt` verschwand das Blatt beim Drehen mitsamt der
    Eingabe, und auf der Seite stand ein leeres Formular.
  */
  it('wer das Handy mit offenem Blatt dreht, behält Blatt und Eingabe — danach steht das Formular auf der Seite', async () => {
    let breit = false;
    const melden = new Set<() => void>();
    window.matchMedia = ((q: string) => ({
      get matches() { return q.includes('760') && breit; }, media: q,
      addEventListener: (_: string, f: () => void) => melden.add(f), removeEventListener: (_: string, f: () => void) => melden.delete(f),
    })) as unknown as typeof window.matchMedia;
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Einsatz planen' }));
    await userEvent.selectOptions(await blatt().findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.type(blatt().getByRole('textbox', { name: 'Kommentar / Aufgabe' }), 'Vorwand');
    act(() => { breit = true; melden.forEach((f) => f()); });
    expect(blatt().getByRole('textbox', { name: 'Kommentar / Aufgabe' })).toHaveValue('Vorwand');
    // Gespeichert oder verworfen, gilt wieder die Breite.
    await userEvent.click(await blatt().findByRole('checkbox', { name: /^Max Mustermann/ }));
    await userEvent.click(blatt().getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('combobox', { name: /Baustelle/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Einsatz planen' })).toBeNull();
  });
});

describe('Tag ab dem Tablet', () => {
  it('bleibt gleich: das Formular steht auf der Seite, ohne zweiten Knopf „Einsatz planen“', async () => {
    zeige();
    expect(await screen.findByRole('combobox', { name: /Baustelle/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Einsatz planen' })).toBeNull();
    // Der Tag steht einmal über den Blättern, nicht in jedem Titel (D4-T14).
    expect(screen.getAllByText(/01\.09\./).filter((e) => e.closest('h2'))).toHaveLength(1);
  });

  it('verschiedene Zeiten stehen bei der Person, dieselbe Zeit einmal an der Baustelle (P-11)', async () => {
    const zeile = (id: string, userId: string, userName: string, mehr: Partial<Assignment>) =>
      ({ id, companyId: 'perl', date: HEUTE, projectNumber: '2026-042', userId, userName, ...mehr }) as Assignment & { id: string };
    einsaetze = [zeile('a1', 'u1', 'Max Mustermann', { zeitVon: '07:00', zeitBis: '12:00' }), zeile('a2', 'u2', 'Erna Beispiel', {})];
    const { unmount } = zeige();
    const karte = async () => within((await screen.findByRole('heading', { name: 'Einsätze' })).closest('section')!);
    await (await karte()).findByText('Erna Beispiel');
    // Gegenprobe (gesehen): vorher stand „07:00–12:00“ einmal für beide.
    expect((await karte()).getByText('Max Mustermann').closest('li')).toHaveTextContent('07:00–12:00');
    expect((await karte()).getByText('Erna Beispiel').closest('li')).toHaveTextContent('ganztags');
    unmount();
    einsaetze = einsaetze.map((a) => ({ ...a, zeitVon: '07:00', zeitBis: '12:00' }));
    zeige();
    await (await karte()).findByText('Erna Beispiel');
    expect((await karte()).getAllByText('07:00–12:00')).toHaveLength(1);
  });
});
