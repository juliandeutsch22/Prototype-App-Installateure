import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handlung } from './handlung';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Material, Role } from '@/types';
import type { WithId } from '@/lib/db/core';
import MaterialCatalog from '@/features/orders/MaterialCatalog';
import { Stillstand } from '@/lib/netzFrist';

/**
 * Der Einkaufspreis im Materialkatalog.
 *
 * ER IST DIE KOSTENSEITE DER NACHKALKULATION und damit Margendaten. Gepflegt
 * wird der Katalog von der Verwaltung, setzen darf dieses eine Feld aber nur
 * die Geschäftsführung — die Grenze läuft zwischen den FELDERN, nicht zwischen
 * den Ansichten.
 *
 * WARUM DAS FELD NICHT NUR AUSGEBLENDET WIRD, sondern ganz aus den Daten
 * fällt: das Formular der Verwaltung kennt den Wert nicht und trüge beim
 * Speichern eine 0 ein, wo der Chef 3,50 hinterlegt hat. Die Regel in
 * `firestore.rules` weist das zurück — richtig so, aber gescheitert wäre dann
 * ihr GANZES Speichern: der Knopf täte nichts, und niemand wüsste warum.
 * Genau das prüft der letzte Test hier.
 */

let materialien: WithId<Material>[] = [];
const anlegen = vi.fn();
const aendern = vi.fn();

/*
  DIE GRENZE IM TEST KLEIN HALTEN.

  Die echte steht bei tausend. Tausend Zeilen zu rendern, nur um zu prüfen,
  DASS die Ansicht die Grenze weiterreicht, kostete auf dem Läufer über fünf
  Sekunden — der Test lief in die Zeitgrenze. Geprüft wird hier die
  Verdrahtung, nicht der Zahlenwert; der steht in
  `tests/unit/listengrenzen.test.ts`.
*/
vi.mock('@/lib/listengrenzen', () => ({
  KATALOG_GRENZE: 3,
  KUNDEN_GRENZE: 500,
  BAUSTELLEN_AUSWAHL_GRENZE: 500,
  abgeschnitten: (z: readonly unknown[], g: number) => z.length >= g,
  katalogAbgeschnitten: (z: readonly unknown[], g = 3) => z.length >= g,
  baustellenAuswahlAbgeschnitten: (z: readonly unknown[], g = 500) => z.length >= g,
}));


/*
  Der Katalog wie auf dem Server (19.10.2026): nach Namen geordnet, gesucht in
  Name, Kategorie und Artikelnummer, die ersten `anzahl` samt Zahl aller Treffer.
*/
const katalogSeite = vi.fn(async (_c: string, begriff: string, anzahl: number) => {
  const q = begriff.trim().toLowerCase();
  const treffer = materialien
    .filter((m) => !q || [m.name, m.category, m.articleNumber].some((v) => v?.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return { zeilen: treffer.slice(0, anzahl), gesamt: treffer.length };
});
vi.mock('@/lib/db/materials', () => ({
  LOW_STOCK_THRESHOLD: 5,
  katalogSeite: (...a: [string, string, number]) => katalogSeite(...a),
  katalogAnzahl: async () => materialien.length,
  katalogBeobachten: () => () => undefined,
  createMaterial: (...a: unknown[]) => anlegen(...a),
  updateMaterial: (...a: unknown[]) => aendern(...a),
  deleteMaterial: vi.fn(),
  artikelVerwendung: (...a: unknown[]) => verwendung(...a),
  artikelAuslaufen: (...a: unknown[]) => auslaufen(...a),
  artikelEinheitAendern: (...a: unknown[]) => einheitAendern(...a),
}));

/** M-3: die Einheit ändert die Datenbank mit Rückfrage. */
const einheitAendern = vi.fn();

/*
  WAS AM ARTIKEL HÄNGT (M1) fragt die Ansicht die Datenbank; die Sätze kommen
  von dort. Vorgabe: nichts — dann ist Löschen wie bisher.
*/
const verwendung = vi.fn();
const auslaufen = vi.fn();

/*
  Der Einkaufspreis kommt seit dem 29.09.2026 NICHT mit dem Artikel, sondern
  aus einer eigenen Tabelle, die nur die Spitze liest (offene Punkte B1).
*/
let preisLaden: () => Promise<Map<string, number>> = async () => new Map();
vi.mock('@/lib/db/kosten', () => ({ einkaufspreise: () => preisLaden() }));
/*
  Der Abschnitt „Lieferanten“ (M03a) fragt den Vergleich eigens; hier nur so
  weit, dass er erscheint — was er zeigt, prüft `Lieferantenvergleich.test.tsx`.
*/
const vergleichLaden = vi.fn<(m: string) => Promise<unknown>>(async () => ({ heute: '2026-11-07', fristTage: 180, basisGrund: null, zeilen: [] }));
vi.mock('@/lib/db/lieferantenartikel', () => ({
  artikelVergleich: (m: string) => vergleichLaden(m),
  preisverlauf: vi.fn(),
  zuordnen: vi.fn(),
  loesen: vi.fn(),
}));
/*
  STABILE OBJEKTE, KEINE FRISCHEN LITERALE. Gäbe der Mock bei jedem Aufruf ein
  neues Objekt zurück, liefe der Effekt, der an `user` hängt, endlos — der
  Testlauf hängt dann ohne Fehlermeldung.
*/
const alsRolle = (uid: string, name: string, role: Role) => ({
  user: { uid, companyId: 'perl', name, role },
});
const VERWALTUNG = alsRolle('v1', 'Verwaltung', 'Verwaltung');
const CHEF = alsRolle('g1', 'Chef', 'Geschäftsführung');
let angemeldet = VERWALTUNG;
vi.mock('@/app/AuthContext', () => ({ useAuth: () => angemeldet }));

function zeige() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <MaterialCatalog />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/*
  SEIT DEM UMBAU (Linie „Lot“, Regel 8) steht das Formular im Seitenfenster:
  „Neues Material“ öffnet es leer, die Zeile eines Artikels öffnet ihn zum
  Bearbeiten. Geprüft wird weiter dasselbe Formular.
*/
async function neuesMaterial(nutzer: ReturnType<typeof userEvent.setup> = userEvent.setup()) {
  await nutzer.click(await waitFor(() => handlung({ name: 'Neues Material' })));
}

async function ersterArtikel(nutzer: ReturnType<typeof userEvent.setup>) {
  const zeile = (await screen.findAllByRole('listitem'))[0];
  await nutzer.click(within(zeile).getAllByRole('button')[0]);
}

beforeEach(() => {
  materialien = [];
  angemeldet = VERWALTUNG;
  anlegen.mockReset();
  anlegen.mockResolvedValue('m1');
  aendern.mockReset();
  aendern.mockResolvedValue(undefined);
  verwendung.mockReset();
  verwendung.mockResolvedValue({ imWeg: [], ausgelaufen: false, vonHand: false });
  auslaufen.mockReset();
  auslaufen.mockResolvedValue(undefined);
  einheitAendern.mockReset();
  einheitAendern.mockResolvedValue({ ergebnis: 'geaendert', einheit: 'm' });
  preisLaden = async () => new Map();
});

describe('Der Einkaufspreis', () => {
  it('steht der Geschäftsführung offen', async () => {
    angemeldet = CHEF;
    zeige();
    await neuesMaterial();
    expect(await screen.findByLabelText(/Einkaufspreis/)).toBeInTheDocument();
  });

  it('wird der Verwaltung gar nicht angeboten', async () => {
    zeige();
    await neuesMaterial();
    // Der Verkaufspreis ist da — es fehlt nicht das Formular, sondern das Feld.
    expect(await screen.findByLabelText(/Verkaufspreis/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Einkaufspreis/)).not.toBeInTheDocument();
  });

  it('geht mit, wenn die Geschäftsführung ihn einträgt', async () => {
    angemeldet = CHEF;
    const nutzer = userEvent.setup();
    zeige();

    await neuesMaterial(nutzer);
    await nutzer.type(await screen.findByLabelText(/Bezeichnung/), 'Eckventil');
    await nutzer.type(screen.getByLabelText(/Einkaufspreis/), '3.5');
    await nutzer.click(handlung({ name: 'Material anlegen' }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({ name: 'Eckventil', einkaufspreis: 3.5 });
  });

  it('fehlt im Datensatz der Verwaltung ganz — nicht als 0', async () => {
    const nutzer = userEvent.setup();
    zeige();

    await neuesMaterial(nutzer);
    await nutzer.type(await screen.findByLabelText(/Bezeichnung/), 'Eckventil');
    await nutzer.click(handlung({ name: 'Material anlegen' }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    const daten = anlegen.mock.calls[0][1] as Record<string, unknown>;
    // `toMatchObject` würde ein mitgeschicktes Feld übersehen: der Schlüssel
    // selbst ist hier der Fehler, nicht sein Wert.
    expect(Object.keys(daten)).not.toContain('einkaufspreis');
  });

  it('überschreibt beim Bearbeiten durch die Verwaltung keinen bestehenden Preis', async () => {
    // Der gefährlichste Fall: der Chef hat 3,50 hinterlegt, die Verwaltung
    // ändert die Kategorie. Ginge das Feld mit, wiese die Regel das Speichern
    // zurück — und ohne Regel stünde dort still eine 0.
    materialien = [
      { id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 4, einkaufspreis: 3.5 } as WithId<Material>,
    ];
    const nutzer = userEvent.setup();
    zeige();

    await ersterArtikel(nutzer);
    await nutzer.type(screen.getByLabelText(/Kategorie/), 'Sanitär');
    await nutzer.click(handlung({ name: 'Speichern' }));

    await waitFor(() => expect(aendern).toHaveBeenCalled());
    const daten = aendern.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(daten)).not.toContain('einkaufspreis');
  });
});

describe('Der Einkaufspreis beim Bearbeiten durch die Geschäftsführung (B1)', () => {
  /*
    DIE FALLE NACH DEM UMZUG. Der Artikel trägt den Preis nicht mehr; das
    Formular stünde leer da, und Speichern schriebe 0 über 3,50.
  */
  const artikel = () => [{ id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 4 } as WithId<Material>];

  it('holt den hinterlegten Preis und schreibt ihn unverändert zurück', async () => {
    angemeldet = CHEF;
    materialien = artikel();
    preisLaden = async () => new Map([['m1', 3.5]]);
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    await waitFor(() => expect((screen.getByLabelText(/Einkaufspreis/) as HTMLInputElement).value).toBe('3,50'));
    await nutzer.click(handlung({ name: 'Speichern' }));
    await waitFor(() => expect(aendern).toHaveBeenCalled());
    expect(aendern.mock.calls[0][1]).toMatchObject({ einkaufspreis: 3.5 });
  });

  it('schickt ihn nicht mit, solange er noch lädt', async () => {
    angemeldet = CHEF;
    materialien = artikel();
    preisLaden = () => new Promise(() => undefined);
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(screen.getByLabelText(/Einkaufspreis/)).toBeDisabled();
    await nutzer.click(handlung({ name: 'Speichern' }));
    await waitFor(() => expect(aendern).toHaveBeenCalled());
    expect(Object.keys(aendern.mock.calls[0][1] as Record<string, unknown>)).not.toContain('einkaufspreis');
  });

  it('sagt es, wenn er nicht geladen werden konnte — und lässt ihn beim Speichern stehen', async () => {
    angemeldet = CHEF;
    materialien = artikel();
    preisLaden = async () => { throw new Error('Keine Verbindung.'); };
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(await screen.findByText(/konnte nicht geladen werden/)).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Speichern' }));
    await waitFor(() => expect(aendern).toHaveBeenCalled());
    expect(Object.keys(aendern.mock.calls[0][1] as Record<string, unknown>)).not.toContain('einkaufspreis');
  });
});

describe('Der Bestand beim Bearbeiten', () => {
  /*
    PRÜFLAUF 25.09.2026 (P3-18). Das Formular schrieb den Bestand bei jedem
    Speichern absolut zurück. Wer nur die Kategorie änderte, während ein
    Monteur zwei Stück abholte, setzte den Bestand auf den Stand beim Öffnen
    zurück — die Abholung war aus dem Lager verschwunden.
  */
  it('geht nicht mit, wenn ihn niemand angefasst hat', async () => {
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 4 } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();

    await ersterArtikel(nutzer);
    await nutzer.type(screen.getByLabelText(/Kategorie/), 'Sanitär');
    await nutzer.click(handlung({ name: 'Speichern' }));

    await waitFor(() => expect(aendern).toHaveBeenCalled());
    const daten = aendern.mock.calls[0][1] as Record<string, unknown>;
    expect(daten).toMatchObject({ category: 'Sanitär' });
    expect(Object.keys(daten)).not.toContain('stock');
  });

  /*
    TESTBERICHT 30.09.2026, M28: beim Bearbeiten ist der Bestand kein Feld
    mehr — er ändert sich über Wareneingang oder Inventur, mit Grund.
  */
  it('lässt sich beim Bearbeiten nicht mehr überschreiben', async () => {
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 4 } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();

    await ersterArtikel(nutzer);
    expect(screen.queryByRole('textbox', { name: /Lagerbestand|Anfangsbestand/ })).toBeNull();
    // Womit er sich ändert, steht hinter dem „i“ am Etikett.
    await nutzer.click(screen.getByRole('button', { name: /der Lagerbestand/ }));
    expect(await screen.findByText(/„Wareneingang“ oder „Bestand berichtigen“/)).toBeInTheDocument();
  });

  it('steht beim Anlegen immer drin — als Anfangsbestand', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await neuesMaterial(nutzer);
    await nutzer.type(await screen.findByLabelText(/Bezeichnung/), 'Neu');
    await nutzer.click(handlung({ name: 'Material anlegen' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({ name: 'Neu', stock: 0 });
  });
});

/**
 * WIE WEIT DER KATALOG REICHT.
 *
 * Er wurde bis zum 09.09.2026 ohne jede Grenze geladen — in sechs Ansichten,
 * vier davon als Live-Abo. Bei ein paar hundert Artikeln harmlos; er wächst
 * nur ohne jedes Signal, und bemerkt würde es an dem Tag, an dem die
 * Anwendung stehen bleibt.
 */
describe('Materialkatalog — seitenweise vom Server (19.10.2026)', () => {
  const viele = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      ({
        id: `m${i}`,
        companyId: 'perl',
        name: `Artikel ${String(i).padStart(2, '0')}`,
        stock: 10,
      }) as WithId<Material>,
    );
  beforeEach(() => {
    katalogSeite.mockClear();
  });

  it('zeigt die ersten zwanzig nach Namen; „und N weitere“ holt mehr vom Server', async () => {
    materialien = viele(25);
    const nutzer = userEvent.setup();
    zeige();
    await screen.findByText('Artikel 00');
    expect(screen.queryByText('Artikel 20')).not.toBeInTheDocument();
    expect(katalogSeite).toHaveBeenLastCalledWith('perl', '', 20);
    await nutzer.click(handlung({ name: 'und 5 weitere anzeigen' }));
    expect(await screen.findByText('Artikel 24')).toBeInTheDocument();
    expect(katalogSeite).toHaveBeenLastCalledWith('perl', '', 40);
  });

  it('sucht über den ganzen Katalog auf dem Server — der Titel nennt weiter den ganzen Katalog', async () => {
    materialien = viele(25);
    const nutzer = userEvent.setup();
    zeige();
    await screen.findByText('Artikel 00');
    expect(screen.getByRole('heading', { name: 'Katalog (25)' })).toBeInTheDocument();
    await nutzer.type(screen.getByLabelText('Suche'), 'Artikel 24');
    expect(await screen.findByText('Artikel 24')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Artikel 00')).not.toBeInTheDocument());
    expect(katalogSeite).toHaveBeenLastCalledWith('perl', 'Artikel 24', 20);
    expect(screen.getByRole('heading', { name: 'Katalog (25)' })).toBeInTheDocument();
  });

  it('Gegenprobe: ohne Treffer kein „weitere“ und die Auskunft, dass nichts passt', async () => {
    materialien = viele(3);
    const nutzer = userEvent.setup();
    zeige();
    await screen.findByText('Artikel 00');
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).not.toBeInTheDocument();
    await nutzer.type(screen.getByLabelText('Suche'), 'Heizkessel');
    expect(await screen.findByText(/Kein Material passt zu „Heizkessel“/)).toBeInTheDocument();
  });

  /*
    AUS „SUCHEN ODER SPRINGEN“ (C3, E91): das Lager reicht den Begriff aus
    der Adresse herein — er steht im Feld und geht gleich an den Server, auch
    wenn der Katalog schon offen war.
  */
  it('nimmt einen Suchbegriff von aussen — beim Öffnen und bei offenem Katalog', async () => {
    materialien = viele(25);
    const { rerender } = render(
      <ToastProvider>
        <MaterialCatalog suche="Artikel 24" />
      </ToastProvider>,
    );
    expect(screen.getByLabelText('Suche')).toHaveValue('Artikel 24');
    expect(await screen.findByText('Artikel 24')).toBeInTheDocument();
    expect(katalogSeite).toHaveBeenCalledWith('perl', 'Artikel 24', 20);
    expect(screen.queryByText('Artikel 00')).not.toBeInTheDocument();
    rerender(
      <ToastProvider>
        <MaterialCatalog suche="Artikel 03" />
      </ToastProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText('Suche')).toHaveValue('Artikel 03'));
    expect(await screen.findByText('Artikel 03')).toBeInTheDocument();
  });

  it('Gegenprobe: eigenes Tippen bleibt stehen, solange von aussen nichts Neues kommt', async () => {
    materialien = viele(25);
    const nutzer = userEvent.setup();
    const { rerender } = render(
      <ToastProvider>
        <MaterialCatalog suche="Artikel 24" />
      </ToastProvider>,
    );
    await screen.findByText('Artikel 24');
    await nutzer.clear(screen.getByLabelText('Suche'));
    await nutzer.type(screen.getByLabelText('Suche'), 'Artikel 1');
    rerender(
      <ToastProvider>
        <MaterialCatalog suche="Artikel 24" knappImLager={0} />
      </ToastProvider>,
    );
    expect(screen.getByLabelText('Suche')).toHaveValue('Artikel 1');
  });

  // Seit 15.11.2026 zählt die Datenbank die knappen Lagerartikel (`lager_liste`, `knapp_bestand`); das Lager reicht die Zahl durch.
  it('„knapp“ im Kopf kommt aus der Zählung über alle Lagerartikel, nicht aus der gezeigten Seite', async () => {
    materialien = viele(25);
    render(
      <MemoryRouter><ToastProvider>
        <MaterialCatalog knappImLager={1} />
      </ToastProvider></MemoryRouter>,
    );
    await screen.findByText('Artikel 00');
    expect(screen.getByText('1 knapp')).toBeInTheDocument();
    /*
      E72 (09.11.2026): der Zustand gehört zum Titel. Als drittes Element
      zwischen Titel und Knopf verteilt, schwebte er mitten in der Kopfzeile;
      `mr-auto` rückt ihn an den Titel. Gegenprobe: mit dem Stand davor rot.
    */
    const kopfzeile = screen.getByRole('heading', { name: /^Katalog/ }).parentElement!;
    const zustand = screen.getByText('1 knapp').closest('.mr-auto');
    expect(zustand).not.toBeNull();
    expect(zustand!.parentElement).toBe(kopfzeile);
    expect(zustand!.previousElementSibling).toBe(screen.getByRole('heading', { name: /^Katalog/ }));
  });

  it('löscht auch einen hereingereichten Artikel, der nicht auf der gezeigten Seite steht', async () => {
    materialien = viele(25);
    const fern = { id: 'fern', companyId: 'perl', name: 'Zylinder fern', stock: 0, lagerartikel: false } as WithId<Material>;
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter><ToastProvider>
        <MaterialCatalog zuBearbeiten={fern} />
      </ToastProvider></MemoryRouter>,
    );
    await nutzer.click(await waitFor(() => handlung({ name: 'Material löschen …' })));
    expect(await screen.findByText(/Zylinder fern/)).toBeInTheDocument();
  });
});

describe('Ausgelaufene Artikel im Katalog', () => {
  it('kennzeichnet sie, statt sie zu verstecken', async () => {
    /*
      Sie BLEIBEN im Katalog — sie stehen auf alten Scheinen und Rechnungen.
      Dass sie in der Materialerfassung nicht mehr auftauchen, braucht hier
      eine Erklärung, sonst sucht jemand einen Artikel, den er sieht.
    */
    materialien = [
      { id: 'm1', companyId: 'perl', name: 'Eckventil alt', stock: 3, ausgelaufen: true },
      { id: 'm2', companyId: 'perl', name: 'Eckventil neu', stock: 30 },
    ] as WithId<Material>[];
    zeige();

    const alt = (await screen.findByText('Eckventil alt')).closest('li') as HTMLElement;
    expect(within(alt).getByText('Ausgelaufen')).toBeInTheDocument();

    const neu = screen.getByText('Eckventil neu').closest('li') as HTMLElement;
    expect(within(neu).queryByText('Ausgelaufen')).toBeNull();
  });
});

/**
 * KATALOG UND LAGER GETRENNT (Testbericht 30.09.2026, M30) und der
 * Materialaufschlag (M31).
 */
describe('Im Lager führen', () => {
  it('ohne Haken nur Katalog: kein Anfangsbestand, keine Mindestmenge', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await neuesMaterial(nutzer);
    await nutzer.type(await screen.findByLabelText(/Bezeichnung/), 'Kugelhahn');
    await nutzer.click(screen.getByLabelText('Im Lager führen'));
    expect(screen.queryByLabelText(/Anfangsbestand/)).toBeNull();
    expect(screen.queryByLabelText(/Mindestmenge/)).toBeNull();
    await nutzer.click(handlung({ name: 'Material anlegen' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({ name: 'Kugelhahn', stock: 0, lagerartikel: false, mindestmenge: null });
  });

  it('mit Haken samt Mindestmenge und Warengruppe', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await neuesMaterial(nutzer);
    await nutzer.type(await screen.findByLabelText(/Bezeichnung/), 'Fitting');
    await nutzer.clear(screen.getByLabelText(/Anfangsbestand/));
    await nutzer.type(screen.getByLabelText(/Anfangsbestand/), '40');
    await nutzer.type(screen.getByLabelText(/Mindestmenge/), '10');
    await nutzer.type(screen.getByLabelText(/Warengruppe/), '1201');
    await nutzer.click(handlung({ name: 'Material anlegen' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({
      stock: 40, lagerartikel: true, mindestmenge: 10, warengruppe: '1201',
    });
  });

  it('lässt sich mit Bestand nicht abschalten', async () => {
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 4, lagerartikel: true } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(screen.getByLabelText('Im Lager führen')).toBeDisabled();
    expect(screen.getByText(/abschalten geht erst, wenn der Bestand auf null berichtigt ist/)).toBeInTheDocument();
  });

  it('zeigt einen Katalogartikel als „nur Katalog“, nicht mit Bestand', async () => {
    materialien = [{ id: 'k1', companyId: 'perl', name: 'Pressfitting', stock: 0, lagerartikel: false } as WithId<Material>];
    zeige();
    expect(await screen.findByText('Nur Katalog')).toBeInTheDocument();
  });
});

describe('Verkaufspreis aus Einkauf plus Aufschlag (M31)', () => {
  const MIT_AUFSCHLAG = {
    ...CHEF,
    company: { id: 'perl', name: 'Perl', rates: { materialaufschlag: { standard: 25, warengruppen: { '1201': 40 } } } },
  };

  it('schlägt vor — Warengruppe vor Standard — und übernimmt erst auf Klick', async () => {
    angemeldet = MIT_AUFSCHLAG as unknown as typeof VERWALTUNG;
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Fitting', stock: 0, warengruppe: '1201' } as WithId<Material>];
    preisLaden = async () => new Map([['m1', 10]]);
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(await screen.findByText(/Vorschlag: € 14,00 \(Einkauf \+ 40 %\)/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Verkaufspreis/)).toHaveValue('');
    await nutzer.click(handlung({ name: 'Übernehmen' }));
    expect(screen.getByLabelText(/Verkaufspreis/)).toHaveValue('14,00');
  });

  it('M-5: sagt am Preis, ob ihn die App gerechnet hat', async () => {
    angemeldet = CHEF;
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Fitting', stock: 0, verkaufspreis: 14, verkaufspreisKalkuliert: true } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(screen.getByText(/Aus Einkauf und Aufschlag gerechnet/)).toBeInTheDocument();
  });

  it('M-5: an einem von Hand gesetzten Preis steht nichts dazu', async () => {
    angemeldet = CHEF;
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Fitting', stock: 0, verkaufspreis: 14 } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(screen.queryByText(/Aus Einkauf und Aufschlag gerechnet/)).toBeNull();
  });

  it('ohne Aufschlag kein Vorschlag', async () => {
    angemeldet = CHEF;
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Fitting', stock: 0 } as WithId<Material>];
    preisLaden = async () => new Map([['m1', 10]]);
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    await waitFor(() => expect(screen.getByLabelText(/Einkaufspreis/)).toHaveValue('10,00'));
    expect(screen.queryByText(/Vorschlag:/)).toBeNull();
  });
});

describe('Das Formular im Seitenfenster (Linie „Lot“, Regel 8)', () => {
  it('steht erst nach „Neues Material“ da — und schliesst nach dem Anlegen', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await waitFor(() => handlung({ name: 'Neues Material' }));
    // Gegenprobe: ohne Klick kein Formular auf der Seite.
    expect(screen.queryByLabelText(/Bezeichnung/)).toBeNull();
    await neuesMaterial(nutzer);
    const fenster = screen.getByRole('dialog', { name: 'Neues Material' });
    await nutzer.type(within(fenster).getByLabelText(/Bezeichnung/), 'Muffe');
    await nutzer.click(handlung({ name: 'Material anlegen' }, fenster));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Neues Material' })).toBeNull());
  });

  it('löscht aus dem Fenster erst nach der Rückfrage', async () => {
    const loeschen = vi.mocked((await import('@/lib/db/materials')).deleteMaterial);
    loeschen.mockClear();
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 0 } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    await nutzer.click(handlung({ name: /Material löschen/ }, screen.getByRole('dialog', { name: 'Material bearbeiten' })));
    const frage = await screen.findByRole('dialog', { name: 'Material löschen?' });
    expect(loeschen).not.toHaveBeenCalled();
    // Bleibt gleich (M1): hängt nichts daran, ist es dieselbe Rückfrage mit „Löschen“ wie bisher.
    await waitFor(() => expect(handlung({ name: 'Löschen' }, frage)).toBeEnabled());
    await nutzer.click(handlung({ name: 'Löschen' }, frage));
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('m1'));
  });
});

/*
  LÖSCHEN ODER AUSLAUFEN LASSEN (Durchsicht 15.11.2026, M1). Bis hierher
  sagte die Rückfrage nur „wird aus dem Katalog entfernt. Bereits erfasste
  Bestellungen bleiben erhalten“ — und dann nahm das Löschen Bestand und
  Bewegungsprotokoll still mit oder scheiterte mit einem nichtssagenden Satz.
  Jetzt nennt sie, was im Weg steht (die Sätze kommen aus der Datenbank), und
  bietet stattdessen „Auslaufen lassen“ an. GEGENPROBE: ohne die Änderung
  steht in jedem dieser Fälle die alte Rückfrage mit „Löschen“ da.
*/
describe('Löschen oder auslaufen lassen (M1)', () => {
  const rohr = () => [{ id: 'm1', companyId: 'perl', name: 'Kupferrohr 15 mm', stock: 50, unit: 'm' } as WithId<Material>];

  async function loeschenAntippen(nutzer: ReturnType<typeof userEvent.setup>) {
    await ersterArtikel(nutzer);
    await nutzer.click(handlung({ name: /Material löschen/ }, screen.getByRole('dialog', { name: 'Material bearbeiten' })));
  }

  it('nennt, was im Weg steht, und bietet „Auslaufen lassen“ statt „Löschen“', async () => {
    const loeschen = vi.mocked((await import('@/lib/db/materials')).deleteMaterial);
    loeschen.mockClear();
    verwendung.mockResolvedValue({
      imWeg: ['50 m im Lager', '3 Buchungen im Bewegungsprotokoll', '2 Anforderungen'],
      ausgelaufen: false,
      vonHand: false,
    });
    materialien = rohr();
    const nutzer = userEvent.setup();
    zeige();
    await loeschenAntippen(nutzer);

    const frage = await screen.findByRole('dialog', { name: 'Auslaufen lassen statt löschen?' });
    expect(within(frage).getByText(/„Kupferrohr 15 mm“ lässt sich nicht löschen/)).toBeInTheDocument();
    for (const grund of ['50 m im Lager', '3 Buchungen im Bewegungsprotokoll', '2 Anforderungen']) {
      expect(within(frage).getByText(grund)).toBeInTheDocument();
    }
    // Das alte Versprechen ist weg, und gelöscht werden kann von hier aus nicht.
    expect(within(frage).queryByText(/Bereits erfasste Bestellungen bleiben erhalten/)).toBeNull();
    expect(within(frage).queryByRole('button', { name: 'Löschen' })).toBeNull();

    await nutzer.click(handlung({ name: 'Auslaufen lassen' }, frage));
    await waitFor(() => expect(auslaufen).toHaveBeenCalledWith('m1', true));
    expect(loeschen).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Auslaufen lassen statt löschen?' })).toBeNull());
  });

  it('hängt nichts daran, sagt die Rückfrage das — und löscht', async () => {
    const loeschen = vi.mocked((await import('@/lib/db/materials')).deleteMaterial);
    loeschen.mockClear();
    materialien = [{ ...rohr()[0], stock: 0 }];
    const nutzer = userEvent.setup();
    zeige();
    await loeschenAntippen(nutzer);
    const frage = await screen.findByRole('dialog', { name: 'Material löschen?' });
    expect(await within(frage).findByText(/Daran hängt nichts/)).toBeInTheDocument();
    expect(verwendung).toHaveBeenCalledWith('m1');
    await nutzer.click(handlung({ name: 'Löschen' }, frage));
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('m1'));
    expect(auslaufen).not.toHaveBeenCalled();
  });

  it('schon ausgelaufen: sagt, was noch daran hängt, und bietet nur „Schließen“', async () => {
    const loeschen = vi.mocked((await import('@/lib/db/materials')).deleteMaterial);
    loeschen.mockClear();
    verwendung.mockResolvedValue({ imWeg: ['1 Rüstliste'], ausgelaufen: true, vonHand: true });
    materialien = [{ ...rohr()[0], stock: 0, ausgelaufen: true, ausgelaufenVonHand: true }];
    const nutzer = userEvent.setup();
    zeige();
    await loeschenAntippen(nutzer);

    const frage = await screen.findByRole('dialog', { name: 'Löschen geht nicht' });
    expect(within(frage).getByText('1 Rüstliste')).toBeInTheDocument();
    expect(within(frage).getByText(/ist schon ausgelaufen/)).toBeInTheDocument();
    expect(within(frage).queryByRole('button', { name: 'Löschen' })).toBeNull();
    expect(within(frage).queryByRole('button', { name: 'Auslaufen lassen' })).toBeNull();
    await nutzer.click(handlung({ name: 'Schließen' }, frage));
    expect(loeschen).not.toHaveBeenCalled();
    expect(auslaufen).not.toHaveBeenCalled();
  });

  it('solange gefragt wird, ist „Löschen“ gesperrt', async () => {
    let antworten: (v: unknown) => void = () => undefined;
    verwendung.mockReturnValue(new Promise((r) => { antworten = r; }));
    materialien = rohr();
    const nutzer = userEvent.setup();
    zeige();
    await loeschenAntippen(nutzer);
    const frage = await screen.findByRole('dialog', { name: 'Material löschen?' });
    expect(handlung({ name: 'Löschen' }, frage)).toBeDisabled();
    expect(within(frage).getByText(/wird geprüft/)).toBeInTheDocument();
    antworten({ imWeg: [], ausgelaufen: false, vonHand: false });
    await waitFor(() => expect(handlung({ name: 'Löschen' }, frage)).toBeEnabled());
  });

  it('ließ sich nichts prüfen: Löschen bleibt möglich, die Datenbank prüft selbst', async () => {
    const loeschen = vi.mocked((await import('@/lib/db/materials')).deleteMaterial);
    loeschen.mockClear();
    /*
      Wie die Frage auf einer toten Verbindung endet: `artikel_verwendung`
      steht in `LESENDE_FUNKTIONEN`, die Stillstandsfrist bricht sie als
      Netzfehler ab. Die Rückfrage bleibt nicht auf „wird geprüft“ stehen.
    */
    verwendung.mockRejectedValue(new Stillstand(15));
    materialien = rohr();
    const nutzer = userEvent.setup();
    zeige();
    await loeschenAntippen(nutzer);
    const frage = await screen.findByRole('dialog', { name: 'Material löschen?' });
    expect(await within(frage).findByText(/ließ sich nicht prüfen: .*Keine Verbindung zum Server/)).toBeInTheDocument();
    expect(handlung({ name: 'Löschen' }, frage)).toBeEnabled();
    await nutzer.click(handlung({ name: 'Löschen' }, frage));
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('m1'));
  });

  it('ein ausgelaufener Artikel lässt sich im Artikel wieder aufnehmen', async () => {
    materialien = [{ ...rohr()[0], ausgelaufen: true, ausgelaufenVonHand: true }];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    const fenster = screen.getByRole('dialog', { name: 'Material bearbeiten' });
    expect(within(fenster).getByText(/Vom Betrieb auslaufen gelassen/)).toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Wieder aufnehmen' }, fenster));
    await waitFor(() => expect(auslaufen).toHaveBeenCalledWith('m1', false));
    // Danach steht der Hinweis nicht mehr da — der Artikel wird wieder angeboten.
    await waitFor(() => expect(within(fenster).queryByRole('button', { name: 'Wieder aufnehmen' })).toBeNull());
  });

  it('Gegenprobe: ein nicht ausgelaufener Artikel hat kein „Wieder aufnehmen“', async () => {
    materialien = rohr();
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    const fenster = screen.getByRole('dialog', { name: 'Material bearbeiten' });
    expect(within(fenster).queryByRole('button', { name: 'Wieder aufnehmen' })).toBeNull();
  });
});

/*
  DER ABSCHNITT „LIEFERANTEN“ IM ARTIKELBLATT (M03a, E02): nur wer
  Einkaufspreise sieht, nur mit dem Modul „Preisvergleich“ — und erst beim
  Bearbeiten eines vorhandenen Artikels. GEGENPROBE: ohne die Änderung steht
  er für niemanden da.
*/
describe('Lieferanten im Artikelblatt (M03a)', () => {
  const artikel = () => [{ id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 4, unit: 'Stk' } as WithId<Material>];

  it('die Geschäftsführung sieht ihn beim Bearbeiten', async () => {
    angemeldet = CHEF;
    materialien = artikel();
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(await screen.findByRole('region', { name: 'Lieferanten' })).toBeInTheDocument();
    expect(vergleichLaden).toHaveBeenCalledWith('m1');
  });

  it('die Verwaltung ohne Freigabe sieht ihn nicht, und es wird nichts gefragt', async () => {
    materialien = artikel();
    vergleichLaden.mockClear();
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(await screen.findByLabelText(/Verkaufspreis/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Lieferanten' })).toBeNull();
    expect(vergleichLaden).not.toHaveBeenCalled();
  });

  it('ist der Preisvergleich ausgeschaltet, verschwindet er', async () => {
    angemeldet = { ...CHEF, company: { id: 'perl', name: 'Perl', modules: { 'material.lieferantenvergleich': false } } } as typeof CHEF;
    materialien = artikel();
    vergleichLaden.mockClear();
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(await screen.findByLabelText(/Einkaufspreis/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Lieferanten' })).toBeNull();
    expect(vergleichLaden).not.toHaveBeenCalled();
  });

  it('beim neuen Material gibt es ihn nicht — es hat noch keinen Lieferanten', async () => {
    angemeldet = CHEF;
    zeige();
    await neuesMaterial();
    expect(await screen.findByLabelText(/Einkaufspreis/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Lieferanten' })).toBeNull();
  });
});

/*
  M03a: ÜBER DIE NUMMER EINES GROSSHÄNDLERS GEFUNDEN — die Trefferzeile sagt,
  worüber. GEGENPROBE: ohne die Änderung steht nur die eigene Artikelnummer da.
*/
describe('Treffer über die Nummer eines Großhändlers (M03a)', () => {
  it('nennt Nummer und Großhändler in der Zeile', async () => {
    materialien = [{
      id: 'm1', companyId: 'perl', name: 'Eckventil', stock: 4, articleNumber: 'A-1',
      gefundenUeber: { nummer: 'B-7788', art: 'lieferant', lieferant: 'Beta' },
    } as WithId<Material>];
    zeige();
    expect((await screen.findByText(/Nr\. B-7788 bei Beta/)).closest('li')).toHaveTextContent(/A-1\s*Nr\. B-7788 bei Beta/);
  });
});

/*
  E72 (09.11.2026), Leitfaden Regel 9: bis zu 13 Felder standen offen. Was
  selten ist — Warengruppe, Sollbestand, Verpackungseinheit, Preise — steht
  unter „Weitere Angaben“, zugeklappt, ausser es steht schon etwas darin.
  Gegenprobe: mit dem Stand davor rot (die Felder standen in keinem Aufklapper).
*/
describe('Seltenes unter „Weitere Angaben“ (E72)', () => {
  const aufklapper = (feld: HTMLElement) => feld.closest('details');

  it('ein neues Material: zugeklappt, und Bezeichnung, Einheit, Bestand stehen offen', async () => {
    angemeldet = CHEF;
    const nutzer = userEvent.setup();
    zeige();
    await neuesMaterial(nutzer);
    for (const name of [/Warengruppe/, /Verkaufspreis/, /Einkaufspreis/]) {
      const d = aufklapper(screen.getByLabelText(name));
      expect(d, String(name)).not.toBeNull();
      expect(d).not.toHaveAttribute('open');
    }
    for (const name of [/Bezeichnung/, /Anfangsbestand/, /Mindestmenge/]) {
      expect(aufklapper(screen.getByLabelText(name)), String(name)).toBeNull();
    }
    expect(screen.getByText('Weitere Angaben')).toBeInTheDocument();
  });

  it('ein Artikel mit Warengruppe: offen', async () => {
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Fitting', stock: 0, warengruppe: '1201' } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(aufklapper(await screen.findByLabelText(/Warengruppe/))).toHaveAttribute('open');
  });

  it('ein Artikel ohne seltene Angaben: zugeklappt; ein eingetroffener Einkaufspreis öffnet', async () => {
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Fitting', stock: 0, verkaufspreis: 0 } as WithId<Material>];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    expect(aufklapper(await screen.findByLabelText(/Warengruppe/))).not.toHaveAttribute('open');
    cleanup();
    angemeldet = CHEF;
    preisLaden = async () => new Map([['m1', 4]]);
    zeige();
    await ersterArtikel(nutzer);
    await waitFor(() => expect(aufklapper(screen.getByLabelText(/Einkaufspreis/))).toHaveAttribute('open'));
  });

  it('was im Aufklapper steht, wird mit gespeichert', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await neuesMaterial(nutzer);
    await nutzer.type(await screen.findByLabelText(/Bezeichnung/), 'Fitting');
    await nutzer.click(screen.getByText('Weitere Angaben'));
    await nutzer.type(screen.getByLabelText(/Warengruppe/), '1201');
    await nutzer.click(handlung({ name: 'Material anlegen' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({ name: 'Fitting', warengruppe: '1201' });
  });
});

/*
  V10 MATERIAL (13.11.2026): scheiterte schon das erste Holen, stand unter der
  Fehlermeldung „Noch kein Material im Katalog“ mit „Erstes Material anlegen“.
  Gegenprobe: mit dem Stand davor ist die erste Prüfung rot.
*/
describe('V10 Katalog — Fehler ist nicht leer', () => {
  it('nach einem Ladefehler: der Fehler mit „Erneut versuchen“, keine Leere', async () => {
    materialien = [{ id: 'm1', companyId: 'perl', name: 'Kupferrohr 15mm', unit: 'm', stock: 4 } as WithId<Material>];
    katalogSeite.mockRejectedValueOnce(new Error('Keine Verbindung.'));
    zeige();
    expect(await screen.findByText(/Keine Verbindung\./)).toBeInTheDocument();
    expect(screen.queryByText('Noch kein Material im Katalog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erstes Material anlegen' })).toBeNull();
    await userEvent.click(handlung({ name: /Erneut versuchen/ }));
    expect(await screen.findByText('Kupferrohr 15mm')).toBeInTheDocument();
  });

  it('gleich geblieben: ein leerer Katalog bietet das erste Material an', async () => {
    zeige();
    expect(await screen.findByText('Noch kein Material im Katalog')).toBeInTheDocument();
    expect(handlung({ name: 'Erstes Material anlegen' })).toBeInTheDocument();
  });
});

/*
  M-3 (Durchsicht 23.11.2026, Paket 6; E-F15): die Einheit eines Artikels,
  in deren alter Einheit noch etwas steht, ändert sich nur nach einer
  Rückfrage mit den Zahlen. Gegenprobe: am Stand davor schrieb „Speichern“
  die neue Einheit direkt (rot: keine Rückfrage, `artikelEinheitAendern`
  nie gerufen).
*/
describe('Die Einheit ändern (M-3)', () => {
  const ROHR = { id: 'm1', companyId: 'perl', name: 'Kupferrohr 22', unit: 'Stk', stock: 20, lagerartikel: true } as WithId<Material>;
  const FRAGE = {
    ergebnis: 'rueckfrage', alt: 'Stk', neu: 'm', stand: 'abc',
    gruende: ['20 Stk im Lager', '1 offene Anforderung über 2 Stk'], hinweise: ['Mindestmenge 5 Stk'],
  };

  it('nennt die Zahlen, ändert erst nach „Einheit ändern“ — mit dem Stand der Rückfrage', async () => {
    materialien = [ROHR];
    einheitAendern.mockResolvedValueOnce(FRAGE).mockResolvedValueOnce({ ergebnis: 'geaendert', einheit: 'm' });
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    await nutzer.selectOptions(screen.getByLabelText('Einheit'), 'm');
    await nutzer.click(handlung({ name: 'Speichern' }));
    const d = within(await screen.findByRole('dialog', { name: 'Einheit von „Stk“ auf „m“ ändern?' }));
    expect(d.getByText('20 Stk im Lager')).toBeInTheDocument();
    expect(d.getByText('Mindestmenge 5 Stk')).toBeInTheDocument();
    expect(einheitAendern).toHaveBeenCalledWith('m1', 'm');
    expect(aendern).not.toHaveBeenCalled();
    await nutzer.click(d.getByRole('button', { name: 'Einheit ändern' }));
    await waitFor(() => expect(einheitAendern).toHaveBeenLastCalledWith('m1', 'm', 'abc'));
    await waitFor(() => expect(aendern).toHaveBeenCalledWith('m1', expect.objectContaining({ unit: 'm' })));
  });

  it('abgebrochen: nichts geändert', async () => {
    materialien = [ROHR];
    einheitAendern.mockResolvedValueOnce(FRAGE);
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    await nutzer.selectOptions(screen.getByLabelText('Einheit'), 'm');
    await nutzer.click(handlung({ name: 'Speichern' }));
    const d = within(await screen.findByRole('dialog', { name: /Einheit von/ }));
    await nutzer.click(d.getByRole('button', { name: 'Abbrechen' }));
    expect(aendern).not.toHaveBeenCalled();
    expect(einheitAendern).toHaveBeenCalledTimes(1);
  });

  it('Gleichbleiben: ohne Einheitswechsel speichert das Formular wie bisher, ohne Rückfrage', async () => {
    materialien = [ROHR];
    const nutzer = userEvent.setup();
    zeige();
    await ersterArtikel(nutzer);
    await nutzer.type(screen.getByLabelText(/Kategorie/), 'Rohre');
    await nutzer.click(handlung({ name: 'Speichern' }));
    await waitFor(() => expect(aendern).toHaveBeenCalledWith('m1', expect.objectContaining({ unit: 'Stk', category: 'Rohre' })));
    expect(einheitAendern).not.toHaveBeenCalled();
  });
});
