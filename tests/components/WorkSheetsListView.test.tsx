import type { VorgemerkterSchein } from '@/features/worksheets/vorgemerkt';
import { handlung } from './handlung';
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Role, WorkSheet } from '@/types';
import { todayStr } from '@/lib/time';
import { buildWorkSheetPdf } from '@/features/worksheets/worksheetPdf';
import { zurueckhalten } from './zurueckhalten';
import { FACH_GELEERT } from '@/lib/sync/ausgangsfach';
import { aktualisierenAusloesen } from '@/lib/aktualisieren';
import type { OhneBuchungStand, VerbrauchOffenSchein } from '@/lib/db/workSheets';
import { listRecentWorkSheets } from '@/lib/db/workSheets';
import { ohneBuchungAntwort, type Buchung } from '../faelle/ohneBuchung';

/**
 * Der Weg zurück in einen Entwurf.
 *
 * „Als Entwurf speichern" war eine Sackgasse: der Schein landete in dieser
 * Liste, und dort gab es nur Aufklappen, PDF und Storno. Wer ihn anlegte, um
 * ihn später unterschreiben zu lassen — der Regelfall für diesen Knopf:
 * vormittags vorbereiten, nachmittags unterschreiben lassen —, kam nie
 * wieder hinein. Er tippte alles neu und legte damit einen ZWEITEN Beleg
 * über dieselbe Arbeit an.
 */

const scheine: (WorkSheet & { id: string })[] = [
  {
    id: 'e1',
    companyId: 'perl',
    projectNumber: 'B-001',
    customerId: 'k1',
    customerName: 'Familie Huber',
    address: 'Hauptstraße 12',
    datum: '2026-09-04',
    status: 'Entwurf',
    abrechnung: 'Regie',
    zeiten: [],
    material: [],
    erstelltVonUid: 'm1',
    erstelltVonName: 'Max Mustermann',
  } as WorkSheet & { id: string },
  {
    id: 'u1',
    companyId: 'perl',
    projectNumber: 'B-002',
    customerId: 'k2',
    customerName: 'Familie Berger',
    address: 'Nebenweg 3',
    datum: '2026-09-03',
    status: 'Unterschrieben',
    abrechnung: 'Regie',
    zeiten: [],
    material: [],
    erstelltVonUid: 'm1',
    erstelltVonName: 'Max Mustermann',
  } as WorkSheet & { id: string },
];

/**
 * Der verworfene Entwurf — aufgegeben, nicht geloescht.
 *
 * `allow delete` steht fuer diese Sammlung auf `false` und soll dort bleiben:
 * die Regel schuetzt den unterschriebenen Kundenbeleg. Ein versehentlich
 * angelegter Entwurf blieb damit aber fuer immer in der Arbeitsliste stehen.
 */
const verworfener: WorkSheet & { id: string } = {
  id: 'v1',
  companyId: 'perl',
  projectNumber: 'B-003',
  customerId: 'k3',
  customerName: 'Familie Gruber',
  address: 'Feldgasse 7',
  datum: '2026-09-02',
  status: 'Verworfen',
  verworfenVonName: 'Max Mustermann',
  abrechnung: 'Regie',
  zeiten: [],
  material: [],
  erstelltVonUid: 'm1',
  erstelltVonName: 'Max Mustermann',
} as WorkSheet & { id: string };

/** Was die Liste laedt — je Test setzbar. */
let geladen: (WorkSheet & { id: string })[] = scheine;

const verwerfen = vi.fn(async () => undefined);
const stornieren = vi.fn(async () => undefined);
const zurueckholen = vi.fn(async () => undefined);
const loeschen = vi.fn<(c: string, id: string, pfade: readonly string[]) => Promise<void>>(async () => undefined);

/*
  „STUNDEN OHNE BUCHUNG“ RECHNET DIE DATENBANK (P-9), über alle Scheine. Hier
  antwortet die Vergleichsrechnung aus `tests/faelle/ohneBuchung.ts` — dieselbe,
  gegen die `scheineOhneBuchung.test.ts` die Datenbank prüft.
*/
let buchungen: Buchung[] = [];
const ohneBuchungDB = async (heute: string, ab: number, anzahl: number): Promise<OhneBuchungStand> =>
  ohneBuchungAntwort([...geladen, ...nurInDerDatenbank], buchungen, heute, ab, anzahl);
const ohneBuchungGefragt = vi.fn(ohneBuchungDB);

/* Die serverseitige Suche — je Weg eine eigene Abfrage. */
let serverTreffer: (WorkSheet & { id: string })[] = [];
const zeitraumSuche = vi.fn(async () => serverTreffer);
const baustellenSuche = vi.fn(async () => serverTreffer);
const textSuche = vi.fn(async () => serverTreffer);

/** Was auf dem Gerät noch auf Verbindung wartet (E49) — im Normalfall nichts. */
const wartendeScheine = vi.fn<() => Promise<VorgemerkterSchein[]>>(async () => []);

/** Ob der Schein vor dem Storno schon verrechnet ist (P4) — ab Werk nicht. */
type Lage = { verrechnet: boolean; grund: string | null; rechnungen: { nummer: string; zahlung: string }[] | null };
const verrechnungLage = vi.fn<(id: string) => Promise<Lage>>(async () => ({ verrechnet: false, grund: null, rechnungen: null }));

/** Ein einzelner Schein nach Kennung — für `?markiert=` aus der Baustellenakte. */
const einzeln = vi.fn<(id: string) => Promise<(WorkSheet & { id: string }) | undefined>>(async () => undefined);
/** „Neu eingegangen“ (V9): die Köpfe, wie `scheine_neu` sie gibt — und das Merken danach. */
const neuGeholt = vi.fn<() => Promise<{ id: string }[]>>(async () => []);
const gesehen = vi.fn(async () => undefined);
vi.mock('@/lib/db/workSheets', () => ({
  scheineNeu: () => neuGeholt(),
  scheineGesehen: () => gesehen(),
  listRecentWorkSheets: vi.fn(async () => geladen),
  listWorkSheetsByIds: vi.fn(async (_c: string, ids: readonly string[]) =>
    [...geladen, ...nurInDerDatenbank].filter((x) => ids.includes(x.id))),
  scheineOhneBuchung: (heute: string, ab: number, anzahl: number) => ohneBuchungGefragt(heute, ab, anzahl),
  listWorkSheetsInRange: (...a: unknown[]) => zeitraumSuche(...(a as [])),
  listWorkSheetsForProject: (...a: unknown[]) => baustellenSuche(...(a as [])),
  searchWorkSheets: (...a: unknown[]) => textSuche(...(a as [])),
  cancelWorkSheet: (...a: unknown[]) => stornieren(...(a as [])),
  discardWorkSheetDraft: (...a: unknown[]) => verwerfen(...(a as [])),
  deleteWorkSheetDraft: (c: string, id: string, p: readonly string[]) => loeschen(c, id, p),
  restoreWorkSheetDraft: (...a: unknown[]) => zurueckholen(...(a as [])),
  getWorkSheet: (id: string) => einzeln(id),
  wartendeScheine: () => wartendeScheine(),
  scheinVerrechnung: (id: string) => verrechnungLage(id),
  scheinVerbrauchVorschlag: (...a: unknown[]) => verbrauchVorschlag(...a),
  scheinVerbrauchBuchen: (...a: unknown[]) => verbrauchBuchen(...a),
  scheinVerbrauchOffen: (ab: number, anzahl: number) => verbrauchOffen(ab, anzahl),
  scheinVerbrauchZuruecknehmen: (id: string) => verbrauchZurueck(id),
}));
/** M3: was der Schein über das Ausgegebene hinaus trägt — ohne Vorgabe nichts. */
const verbrauchVorschlag = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null);
const verbrauchBuchen = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);
/** M-6: die Scheine, deren Verbrauch noch niemand entschieden hat — ab Werk keiner. */
let verbrauchOffenListe: VerbrauchOffenSchein[] = [];
const verbrauchOffen = vi.fn(async (ab: number, anzahl: number) =>
  ({ anzahl: verbrauchOffenListe.length, seite: verbrauchOffenListe.slice(ab, ab + anzahl) }));
const verbrauchZurueck = vi.fn<(id: string) => Promise<boolean>>(async () => true);
/*
  Die Adressen der Bilder kommen aus Firebase Storage. Geprüft wird hier
  nicht das Laden, sondern was die Ansicht damit tut — und was sie sagt, wenn
  ein Bild NICHT mehr dort liegt, wo der Schein es verzeichnet.
*/
const fotoAdresse = vi.fn<(a0: string) => Promise<string>>(async (p) => `https://x/${p}`);
vi.mock('@/lib/db/scheinFotos', () => ({
  fotoAdresse: (p: string) => fotoAdresse(p),
}));

/*
  Welche Scheine auf einer Rechnung stehen — nur für Rollen, die Rechnungen
  schreiben (Gruppe „Nicht verrechnet“ in der offenen Ansicht).
*/
let aufRechnung: string[] = [];
/** Ältere Scheine, die die Liste nicht geladen hat — nur die Datenbank kennt sie (P3). */
let nurInDerDatenbank: (WorkSheet & { id: string })[] = [];
const verrechnungGeholt = vi.fn(async () => aufRechnung);
/*
  Seit P3 fragt die Liste `scheine_unverrechnet` (über alle Scheine) — hier
  aus dem geladenen Bestand und `aufRechnung` nachgebildet, älteste zuerst,
  wie die Datenbank antwortet; die Zeilen dazu holt `listWorkSheetsByIds`.
  Seit L22 zählt die Datenbank (`scheine_unverrechnet_stand`) und die Liste
  blättert (`range`); beides hier aus derselben Nachbildung.
*/
const alleUnverrechnet = async () => {
  const verrechnet = await verrechnungGeholt();
  return [...geladen, ...nurInDerDatenbank]
    .filter((x) => x.status === 'Unterschrieben' && !verrechnet.includes(x.id))
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.id.localeCompare(b.id))
    .map((x) => ({ id: x.id, projectNumber: x.projectNumber, customerName: x.customerName, datum: x.datum, abrechnung: x.abrechnung }));
};
const seiteGeholt = vi.fn(async (ab: number, anzahl: number) => (await alleUnverrechnet()).slice(ab, ab + anzahl));
const standGeholt = vi.fn(async (altBis: string) => {
  const alle = await alleUnverrechnet();
  return { anzahl: alle.length, alt: alle.filter((x) => x.datum <= altBis).length, aeltester: alle[0]?.datum ?? null };
});
vi.mock('@/lib/db/invoices', () => ({
  scheineUnverrechnetSeite: (ab: number, anzahl: number) => seiteGeholt(ab, anzahl),
  scheineUnverrechnetStand: (altBis: string) => standGeholt(altBis),
  scheineAufRechnung: async (_c: string, ids: string[]) => (await verrechnungGeholt()).filter((id) => ids.includes(id)),
}));

/** Die Firmendaten der Ausstellung (seit 24.10.2026): mit Stand die von damals. */
const belegFirma = vi.fn(async (f: Record<string, unknown>, stand?: string | null) =>
  stand ? { ...f, addressLine: 'Hauptplatz 1 · 2700 Wiener Neustadt', bankName: 'Alte Bank' } : f);
vi.mock('@/lib/db/aussteller', () => ({
  belegFirma: (f: Record<string, unknown>, stand?: string | null) => belegFirma(f, stand),
}));
vi.mock('@/features/worksheets/worksheetPdf', () => ({
  buildWorkSheetPdf: vi.fn(),
  shareOrDownloadPdf: vi.fn(),
}));

/*
  EIN STABILES Objekt, nicht bei jedem Aufruf ein neues.

  Die Ansicht haengt ihr Laden an `user`. Gaebe der Mock jedes Mal ein frisch
  gebautes Objekt zurueck, aenderte sich die Identitaet bei jedem Zeichnen,
  das Laden liefe endlos neu an und die Liste bliebe fuer immer bei „Wird
  geladen …". Genau das ist hier zuerst passiert — ein Fehler im TEST, nicht
  in der Ansicht: `AuthContext` liefert im Betrieb einen stabilen Wert.
*/
const authWert = {
  user: {
    uid: 'm1',
    email: 'max@perl.at',
    name: 'Max Mustermann',
    role: 'Mitarbeiter' as Role,
    companyId: 'perl',
    docId: 'm1',
  },
  company: { id: 'perl', name: 'Perl Installationen' } as { id: string; name: string; modules?: Record<string, boolean> },
  einblick: undefined as unknown,
  loading: false,
  error: null,
  signIn: vi.fn(),
  signOut: vi.fn(),
  resetPassword: vi.fn(),
  reloadCompany: vi.fn(),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

const { default: WorkSheetsListView } = await import(
  '@/features/worksheets/WorkSheetsListView'
);

function zeichne(adresse = '/worksheets') {
  return render(
    <MemoryRouter initialEntries={[adresse]}>
      <ToastProvider>
        <WorkSheetsListView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/*
  SEIT DEM UMBAU AUF „LOT“ steht die Liste zuerst in „Offen“ (Entwürfe, fürs
  Büro die unverrechneten), und Einzelheiten samt Aktionen stehen im
  Seitenfenster einer Zeile. Die beiden Helfer sind der neue Klickweg zu
  denselben Knöpfen — was die Tests darunter schützen, bleibt dasselbe.
*/
async function alle() {
  await userEvent.click(await waitFor(() => handlung({ name: 'Alle' })));
}
async function oeffne(kunde: RegExp) {
  await userEvent.click(await waitFor(() => handlung({ name: kunde })));
  return screen.findByRole('dialog', { name: 'Handwerksschein' });
}

beforeEach(() => {
  wartendeScheine.mockReset().mockResolvedValue([]);
  authWert.user.role = 'Mitarbeiter';
  aufRechnung = [];
  nurInDerDatenbank = [];
  verbrauchOffenListe = [];
  verbrauchOffen.mockClear();
  verbrauchZurueck.mockClear();
  verrechnungGeholt.mockClear();
  stornieren.mockClear();
  geladen = scheine;
  buchungen = [];
  serverTreffer = [];
  zeitraumSuche.mockClear();
  baustellenSuche.mockClear();
  textSuche.mockClear();
  verwerfen.mockClear();
  zurueckholen.mockClear();
  loeschen.mockClear();
  // Zurücksetzen statt nur leeren: ein nicht verbrauchtes „Once“ liefe sonst in den nächsten Test.
  ohneBuchungGefragt.mockReset().mockImplementation(ohneBuchungDB);
  authWert.einblick = undefined;
  authWert.company = { id: 'perl', name: 'Perl Installationen' };
});

describe('Liste der Handwerksscheine', () => {
  it('nennt in der Beschreibung auch die Entwürfe (Analyse 03.10.2026, Paket 1)', async () => {
    zeichne();
    await userEvent.click(await screen.findByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(await screen.findByText('Leistungsnachweise der Baustellen, auch Entwürfe')).toBeInTheDocument();
    expect(screen.queryByText('Unterschriebene Leistungsnachweise der Baustellen')).toBeNull();
  });

  it('hat den Knopf für einen neuen Schein im Kopf — wie die anderen Listen', async () => {
    /*
      Gemeldet: „der Tab sieht ganz anders aus — der Button erstreckt sich
      über die ganze Zeile". Er stand als einzige Anlage-Aktion der App in
      einer eigenen Karte.
    */
    zeichne();
    const neu = await screen.findByRole('link', { name: 'Neuer Schein' });
    expect(neu).toHaveAttribute('href', '/worksheet');
    // Er steht neben der Überschrift, nicht in einer Karte darunter.
    expect(neu.closest('section')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Handwerksscheine' }).closest('.plankopf'))
      .toContainElement(neu);
  });

  it('führt aus einem Entwurf zurück ins Formular — mit seiner Kennung', async () => {
    /*
      Die Kennung ist der Punkt. Ohne sie öffnete der Knopf ein LEERES
      Formular, und der Monteur legte einen zweiten Beleg über dieselbe
      Arbeit an, statt den vorhandenen zu Ende zu bringen.
    */
    zeichne();
    const knopf = await screen.findByRole('link', { name: /Weiterbearbeiten/ });
    expect(knopf).toHaveAttribute('href', '/worksheet?entwurf=e1');
  });

  it('bietet das bei einem unterschriebenen Schein NICHT an', async () => {
    // Er ist eingefroren; die Rules lehnen jede Änderung ab. Ein Knopf
    // dafür wäre ein Versprechen, das die Datenbank nicht hält.
    zeichne();
    await alle();
    await screen.findByText('Unterschrieben');
    expect(screen.getAllByRole('link', { name: /Weiterbearbeiten/ })).toHaveLength(1);
  });

  it('zeigt den Knopf der Buchhaltung gar nicht erst', async () => {
    /*
      Sie steht in diesem Reiter, darf den Schein aber nicht schreiben. Ein
      sichtbarer Knopf führte sie auf eine Seite mit „Kein Zugriff" — die
      unangenehmste Art, eine Berechtigung zu erklären.
    */
    authWert.user.role = 'Buchhaltung';
    zeichne();
    await screen.findByText(/Familie Huber/);
    expect(screen.queryByRole('link', { name: /Weiterbearbeiten/ })).not.toBeInTheDocument();
  });

  it.each(['Buchhaltung', 'Verwaltung'] as const)(
    'zeigt „Neuer Schein“ für %s nicht — die Seite dahinter sperrt (P4-04)',
    async (rolle) => {
      // Prüflauf 25.09.2026, P4-04: der Knopf im Kopf hatte keine Prüfung
      // und führte beide Rollen auf „Kein Zugriff".
      authWert.user.role = rolle;
      zeichne();
      await screen.findByText(/Familie Huber/);
      expect(screen.queryByRole('link', { name: 'Neuer Schein' })).not.toBeInTheDocument();
    },
  );

  it('ist EIN Link, kein Knopf im Link — ein Tab-Stopp (P4-12)', async () => {
    // Prüflauf 25.09.2026, P4-12: <Link><Button/></Link> waren zwei
    // Tab-Stopps für dieselbe Aktion.
    zeichne();
    const link = await screen.findByRole('link', { name: /Weiterbearbeiten/ });
    expect(link.querySelector('button')).toBeNull();
    expect(link.closest('button')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Weiterbearbeiten' })).not.toBeInTheDocument();
    // Sieht aus wie der Zweitknopf: in der Größe der anderen Knöpfe einer Zeile (D2-A19), mit deren 44 px Tasthöhe.
    expect(link.className).toMatch(/\btext-meta\b/);
    expect(link.className).toMatch(/\bschein-weiter\b/);
    expect(readFileSync('src/styles/ansicht-scheinliste.css', 'utf8')).toContain('.lot-knopf.schein-weiter { min-height: 2.75rem; }');
    expect(link.className).toMatch(/\bborder-line\b/);
  });
});

describe('Der Entwurf eines Kollegen', () => {
  /*
    PRÜFLAUF 25.09.2026 (P3-10). Die Datenbank lässt einen fremden Entwurf
    jetzt nur noch die Führung bearbeiten, verwerfen oder zurückholen — der
    Monteur seinen eigenen. Die Liste bietet es genauso an; ein Knopf, den die
    Datenbank abweist, täuschte Ordnung nur vor.
  */
  const fremder = { ...scheine[0], id: 'e2', erstelltVonUid: 'k9', erstelltVonName: 'Karl Kollege' };
  const fremderVerworfen = { ...verworfener, id: 'v2', erstelltVonUid: 'k9' };

  it('bietet dem Monteur weder Weiterbearbeiten noch Verwerfen an', async () => {
    geladen = [fremder];
    zeichne();
    await screen.findByText(/Familie Huber/);
    expect(screen.queryByRole('link', { name: /Weiterbearbeiten/ })).not.toBeInTheDocument();
    const fenster = await oeffne(/Familie Huber/);
    expect(within(fenster).queryByRole('link', { name: /Weiterbearbeiten/ })).not.toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'Verwerfen' })).not.toBeInTheDocument();
  });

  it('der Projektleitung schon', async () => {
    authWert.user.role = 'Projektleiter';
    geladen = [fremder];
    zeichne();
    expect(await screen.findByRole('link', { name: /Weiterbearbeiten/ })).toHaveAttribute('href', '/worksheet?entwurf=e2');
    const fenster = await oeffne(/Familie Huber/);
    expect(handlung({ name: 'Verwerfen' }, fenster)).toBeInTheDocument();
  });

  it('und den verworfenen eines Kollegen holt der Monteur nicht zurück', async () => {
    geladen = [fremderVerworfen];
    zeichne();
    await userEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByText('Familie Gruber')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wieder aufnehmen' })).not.toBeInTheDocument();
  });
});

describe('Einen Entwurf aufgeben', () => {
  it('fragt zurueck und nennt dabei den Schein', async () => {
    /*
      Der Fehlgriff in einer Liste gleichaussehender Zeilen ist die falsche
      ZEILE, nicht der falsche Knopf. „Wollen Sie wirklich?" allein faengt
      das nicht ab — der Kunde und der Tag muessen dastehen.
    */
    zeichne();
    await userEvent.click(handlung({ name: 'Verwerfen' }, await oeffne(/Familie Huber/)));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Entwurf verwerfen');
    expect(dialog).toHaveTextContent('Familie Huber, 04.09.2026');
    expect(verwerfen).not.toHaveBeenCalled();
  });

  it('verwirft erst nach der Bestaetigung, und mit dem Namen', async () => {
    zeichne();
    await userEvent.click(handlung({ name: 'Verwerfen' }, await oeffne(/Familie Huber/)));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(handlung({ name: 'Verwerfen' }, dialog));
    await waitFor(() => expect(verwerfen).toHaveBeenCalledWith('e1', 'Max Mustermann'));
  });

  /*
    RÜCKGÄNGIG IN DER MELDUNG (F15, 15.11.2026): derselbe Weg wie
    „Wiederherstellen“ im Papierkorb. Gegenprobe: ohne die Änderung hat die
    Meldung keinen Knopf.
  */
  it('holt den verworfenen Entwurf mit „Rückgängig“ zurück', async () => {
    zeichne();
    // „Verwerfen“ steht seit U4 im ⋯ des Fensters; `handlung` findet es dort.
    await userEvent.click(handlung({ name: 'Verwerfen' }, await oeffne(/Familie Huber/)));
    await userEvent.click(handlung({ name: 'Verwerfen' }, await screen.findByRole('dialog')));
    await userEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(zurueckholen).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText('Schein wiederhergestellt — wieder ein Entwurf')).toBeInTheDocument();
  });

  it('bricht ab, ohne etwas zu tun', async () => {
    zeichne();
    await userEvent.click(handlung({ name: 'Verwerfen' }, await oeffne(/Familie Huber/)));
    await userEvent.click(await waitFor(() => handlung({ name: 'Abbrechen' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(verwerfen).not.toHaveBeenCalled();
  });

  it('bietet das Verwerfen bei einem unterschriebenen Schein NICHT an', async () => {
    // Der ist eingefroren; die Rules lehnen jede Aenderung ab.
    geladen = [scheine[1]];
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    expect(within(fenster).getByText('Unterschrieben')).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'Verwerfen' })).not.toBeInTheDocument();
  });

  it('zeigt der Buchhaltung den Knopf gar nicht erst', async () => {
    authWert.user.role = 'Buchhaltung';
    zeichne();
    await screen.findByText(/Familie Huber/);
    const fenster = await oeffne(/Familie Huber/);
    expect(handlung({ name: 'PDF laden' }, fenster)).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'Verwerfen' })).not.toBeInTheDocument();
  });
});

/*
  ENTWÜRFE LÖSCHEN (Auftrag 04.11.2026): ein Entwurf und ein verworfener
  Entwurf lassen sich endgültig löschen — samt Fotos. Wer darf, ist dieselbe
  Grenze wie beim Verwerfen; ein unterschriebener Schein nie.
*/
describe('Einen Entwurf löschen', () => {
  // Das Fenster zeigt das Foto des Entwurfs; spätere Prüfungen zählen die Aufrufe von vorn.
  afterEach(() => fotoAdresse.mockClear());
  const mitFoto = {
    ...scheine[0],
    zeiten: [{ datum: '2026-09-04', mitarbeiter: 'Max', von: '07:00', bis: '09:00', pauseMin: 0, minuten: 120 }],
    material: [{ name: 'Dichtung', menge: 2 }],
    fotos: [{ pfad: 'scheine/perl/e1/a.jpg', hash: 'a', bytes: 1, geraetZeit: 1 }],
  } as unknown as WorkSheet & { id: string };

  it('fragt rot zurück, nennt Umfang und Fotos — und löscht erst nach der Bestätigung, mit den Pfaden', async () => {
    geladen = [mitFoto];
    zeichne();
    await userEvent.click(handlung({ name: 'Löschen' }, await oeffne(/Familie Huber/)));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Entwurf löschen');
    expect(dialog).toHaveTextContent(/Familie Huber, 04\.09\.2026, 02:00 Std, 1 Materialposten, 1 Foto\./);
    expect(dialog).toHaveTextContent('endgültig gelöscht und lässt sich nicht zurückholen');
    expect(loeschen).not.toHaveBeenCalled();
    await userEvent.click(handlung({ name: 'Endgültig löschen' }, dialog));
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('perl', 'e1', ['scheine/perl/e1/a.jpg']));
  });

  it('auch einen verworfenen Entwurf', async () => {
    geladen = [verworfener];
    zeichne();
    await userEvent.click(await screen.findByRole('switch'));
    await userEvent.click(handlung({ name: 'Löschen' }, await oeffne(/Familie Gruber/)));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Verworfenen Entwurf löschen');
    await userEvent.click(handlung({ name: 'Endgültig löschen' }, dialog));
    await waitFor(() => expect(loeschen).toHaveBeenCalledWith('perl', 'v1', []));
  });

  it('sagt, wenn die Datenbank nein sagt — und meldet nichts als gelöscht', async () => {
    loeschen.mockRejectedValueOnce(new Error('Der Schein ließ sich nicht löschen — er ist kein Entwurf mehr, oder das Löschen steht dir nicht zu.'));
    zeichne();
    await userEvent.click(handlung({ name: 'Löschen' }, await oeffne(/Familie Huber/)));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(handlung({ name: 'Endgültig löschen' }, dialog));
    expect(await within(dialog).findByText(/ließ sich nicht löschen/)).toBeInTheDocument();
    expect(screen.queryByText('Entwurf gelöscht')).not.toBeInTheDocument();
  });

  it('Gegenprobe: nicht beim unterschriebenen Schein, nicht beim Entwurf eines Kollegen, nicht für die Buchhaltung', async () => {
    geladen = [scheine[1]];
    const erst = zeichne();
    await alle();
    expect(within(await oeffne(/Familie Berger/)).queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument();
    erst.unmount();

    geladen = [{ ...scheine[0], id: 'e2', erstelltVonUid: 'k9' }];
    const zweit = zeichne();
    expect(within(await oeffne(/Familie Huber/)).queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument();
    zweit.unmount();

    authWert.user.role = 'Buchhaltung';
    geladen = [scheine[0]];
    zeichne();
    expect(within(await oeffne(/Familie Huber/)).queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument();
  });
});

/*
  ZEITEN OHNE UHRZEIT (Anzeigefehler 14.11.2026): eine nur als Dauer erfasste
  Zeit stand als „Max · — · 08:30 Std“ im Fenster. Jetzt fällt der Teil weg.
  Seit V11 steht Gemessenes ohne Punkt (`Angaben`).
*/
describe('Zeiten im Fenster', () => {
  it('ohne Von/Bis steht nur die Dauer hinter dem Namen — kein „· — ·“', async () => {
    geladen = [{ ...scheine[0], zeiten: [{ datum: '2026-09-04', mitarbeiter: 'Max', pauseMin: 0, minuten: 510 }] } as unknown as WorkSheet & { id: string }];
    zeichne();
    const fenster = await oeffne(/Familie Huber/);
    const zeile = within(fenster).getByText(/^Max/, { selector: 'li' });
    expect(zeile.textContent).toBe('Max 08:30 Std');
  });

  it('mit Von/Bis steht die Spanne vor der Dauer', async () => {
    geladen = [{ ...scheine[0], zeiten: [{ datum: '2026-09-04', mitarbeiter: 'Max', von: '07:00', bis: '09:00', pauseMin: 0, minuten: 120 }] } as unknown as WorkSheet & { id: string }];
    zeichne();
    const fenster = await oeffne(/Familie Huber/);
    const zeile = within(fenster).getByText(/^Max/, { selector: 'li' });
    expect(zeile.textContent).toBe('Max 07:00–09:00 02:00 Std');
  });
});

describe('PDF aus der Liste (Scheinlisten ohne Unterschriftsbilder, 10.10.2026)', () => {
  const ohneBild = {
    ...scheine[1],
    unterschriften: { kunde: { name: 'Berger', geraetZeit: 1 }, monteur: { name: 'Max', geraetZeit: 1 } },
  } as WorkSheet & { id: string };
  const mitBild = {
    ...ohneBild,
    unterschriften: {
      kunde: { name: 'Berger', geraetZeit: 1, bild: 'data:image/png;base64,AAA' },
      monteur: { name: 'Max', geraetZeit: 1, bild: 'data:image/png;base64,BBB' },
    },
  } as WorkSheet & { id: string };

  it('holt vor dem Druck den ganzen Schein — die Liste kennt die Unterschrift ohne Bild', async () => {
    geladen = [ohneBild];
    einzeln.mockClear();
    einzeln.mockResolvedValue(mitBild);
    vi.mocked(buildWorkSheetPdf).mockClear();
    vi.mocked(buildWorkSheetPdf).mockResolvedValue(new Blob());
    try {
      zeichne();
      await alle();
      const fenster = await oeffne(/Familie Berger/);
      expect(within(fenster).getByText('Unterschrieben von Berger')).toBeInTheDocument();
      await userEvent.click(handlung({ name: 'PDF laden' }, fenster));
      await waitFor(() => expect(buildWorkSheetPdf).toHaveBeenCalled());
      expect(einzeln).toHaveBeenCalledWith('u1');
      expect(vi.mocked(buildWorkSheetPdf).mock.calls[0][0].unterschriften?.kunde?.bild).toBe('data:image/png;base64,AAA');
    } finally {
      einzeln.mockReset();
      einzeln.mockResolvedValue(undefined);
    }
  });

  it('mit den Firmendaten seiner Unterschrift (24.10.2026)', async () => {
    geladen = [{ ...mitBild, ausstellerStand: 'st-1' }];
    vi.mocked(buildWorkSheetPdf).mockClear();
    vi.mocked(buildWorkSheetPdf).mockResolvedValue(new Blob());
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    await userEvent.click(handlung({ name: 'PDF laden' }, fenster));
    await waitFor(() => expect(buildWorkSheetPdf).toHaveBeenCalled());
    expect(vi.mocked(buildWorkSheetPdf).mock.calls[0][1].addressLine).toBe('Hauptplatz 1 · 2700 Wiener Neustadt');
  });

  it('ein Schein, der sein Bild schon trägt, wird nicht ein zweites Mal geholt', async () => {
    geladen = [mitBild];
    einzeln.mockClear();
    vi.mocked(buildWorkSheetPdf).mockClear();
    vi.mocked(buildWorkSheetPdf).mockResolvedValue(new Blob());
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    await userEvent.click(handlung({ name: 'PDF laden' }, fenster));
    await waitFor(() => expect(buildWorkSheetPdf).toHaveBeenCalled());
    expect(einzeln).not.toHaveBeenCalledWith('u1');
  });
});

describe('Der verworfene Entwurf in der Liste', () => {
  it('steht nicht mehr im Weg — die Liste zeigt ihn nicht', async () => {
    geladen = [...scheine, verworfener];
    zeichne();
    await screen.findByText('Familie Huber');
    expect(screen.queryByText('Familie Gruber')).not.toBeInTheDocument();
  });

  it('ist aber nicht verschwunden: der Schalter nennt seine Zahl', async () => {
    /*
      Ihn auch aus der ANSICHT zu nehmen waere das Loeschen durch die
      Hintertuer. Was niemand mehr sehen kann, ist weg — und genau das
      verbieten die Rules aus gutem Grund.
    */
    geladen = [...scheine, verworfener];
    zeichne();
    const schalter = await screen.findByRole('switch', {
      name: /1 verworfener Entwurf anzeigen/,
    });
    await userEvent.click(schalter);
    expect(await screen.findByText('Familie Gruber')).toBeInTheDocument();
  });

  it('zaehlt nicht in der Ueberschrift mit', async () => {
    geladen = [...scheine, verworfener];
    zeichne();
    await alle();
    expect(await screen.findByRole('heading', { name: 'Scheine (2)' })).toBeInTheDocument();
  });

  it('nennt den, der ihn aufgegeben hat', async () => {
    geladen = [verworfener];
    zeichne();
    await userEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByText(/Verworfen von Max Mustermann/)).toBeInTheDocument();
  });

  it('laesst sich wieder aufnehmen', async () => {
    /*
      Der Rueckweg ist der Punkt. „Verwerfen" ist der Knopf fuer den
      Fehlgriff; ohne Rueckweg kostete sein eigener Fehlgriff den ganzen
      getippten Schein — der Fehler waere nur verschoben.
    */
    geladen = [verworfener];
    zeichne();
    await userEvent.click(await screen.findByRole('switch'));
    await userEvent.click(await waitFor(() => handlung({ name: 'Wieder aufnehmen' })));
    await waitFor(() => expect(zurueckholen).toHaveBeenCalledWith('v1'));
  });

  it('bietet am verworfenen Entwurf kein Weiterbearbeiten an', async () => {
    // Das Speichern lehnten die Rules ab: aus „Verworfen" fuehrt nur der
    // eine Weg zurueck in den Entwurf, und der aendert den Inhalt nicht.
    geladen = [verworfener];
    zeichne();
    await userEvent.click(await screen.findByRole('switch'));
    expect(screen.queryByRole('link', { name: /Weiterbearbeiten/ })).not.toBeInTheDocument();
  });
});

/**
 * Die Fotos im Büro.
 *
 * Sie liegen in Firebase Storage, ihre Adressen müssen einzeln geholt werden.
 * Deshalb geschieht das erst beim AUFKLAPPEN eines Scheins — eine Liste, die
 * beim Öffnen zwanzig Bilder nachlädt, ist auf einer Baustelle keine Liste
 * mehr.
 */
describe('Fotos am Schein', () => {
  const mitFotos = () => {
    scheine[1] = {
      ...scheine[1],
      fotos: [
        { pfad: 'scheine/perl/u1/aaa.jpg', hash: 'a'.repeat(64), bytes: 340_000, geraetZeit: 1 },
      ],
    } as WorkSheet & { id: string };
  };

  it('holt die Bilder erst beim Aufklappen', async () => {
    mitFotos();
    const nutzer = userEvent.setup();
    zeichne();
    await alle();
    await screen.findByText(/Familie Berger/);
    expect(fotoAdresse).not.toHaveBeenCalled();

    await nutzer.click(handlung({ name: /Familie Berger/ }));
    await waitFor(() => expect(fotoAdresse).toHaveBeenCalledWith('scheine/perl/u1/aaa.jpg'));
  });

  it('zeigt die Prüfsumme neben dem Bild', async () => {
    /*
      Sie ist der Grund, warum ein Foto überhaupt etwas beweist: die
      Storage-Datei allein sagt nichts darüber, ob sie noch die ist, die
      unterschrieben wurde.
    */
    mitFotos();
    const nutzer = userEvent.setup();
    zeichne();
    await alle();
    await nutzer.click(await waitFor(() => handlung({ name: /Familie Berger/ })));
    expect(await screen.findByText(/^aaaaaaaaaaaa…/)).toBeInTheDocument();
  });

  /*
    EIN FEHLENDES BILD IST EINE AUSSAGE, KEINE PANNE. Die Datei liegt nicht
    mehr dort, wo der Schein sie verzeichnet — das ist der Unterschied
    zwischen „lädt noch" und „der Beleg hat ein Loch".
  */
  it('sagt es, wenn ein Bild nicht mehr da ist', async () => {
    mitFotos();
    fotoAdresse.mockRejectedValueOnce(new Error('weg'));
    const nutzer = userEvent.setup();
    zeichne();
    await alle();
    await nutzer.click(await waitFor(() => handlung({ name: /Familie Berger/ })));
    expect(await screen.findByText(/nicht mehr vollständig belegbar/)).toBeInTheDocument();
  });

  it('zeigt gar keinen Fotobereich, wenn es keine gibt', async () => {
    zeichne();
    const fenster = await oeffne(/Familie Huber/);
    expect(within(fenster).getByText('Abrechnung')).toBeInTheDocument();
    expect(screen.queryByText(/^Fotos/)).not.toBeInTheDocument();
  });
});

/**
 * Stunden ohne Buchung — die Kollegenzeile, an die niemand erinnert wird.
 *
 * Der Nachtrag in der Zeiterfassung deckt nur die EIGENEN Zeilen des
 * Monteurs ab, und das muss so bleiben: in derselben Ablage stehen Kranken-
 * und Urlaubstage der Kollegen. Trägt er auf dem Schein die Zeile eines
 * Kollegen ein, sieht die niemand wieder — er nicht, weil ihm fremde
 * Buchungen verborgen sind, der Kollege nicht, weil ihm dieser Schein
 * verborgen ist. Die Stunde wird nie verrechnet und nie aufgezeichnet.
 */
/*
  DER ERSTE BESUCH (Designprüfung 29.10.2026): ohne einen einzigen Schein gibt
  es nichts zu filtern, zu suchen oder zu prüfen. Vorher standen Reiter, Suche
  und die leere Karte „Stunden ohne Buchung (0)“ vor dem Leerzustand, und sein
  nächster Schritt rutschte am Schreibtisch unter die Falz.
*/
describe('Handwerksscheine — der erste Besuch', () => {
  it('ohne Schein: Zeichnung „schein“, Überschrift — keine Leiste, keine Prüfkarte', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [];
    zeichne();
    const ueberschrift = await screen.findByRole('heading', { level: 2, name: 'Noch kein Handwerksschein erstellt.' });
    expect(ueberschrift.parentElement!.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'schein');
    expect(screen.queryByLabelText('Scheine durchsuchen')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Ansicht' })).toBeNull();
    expect(screen.queryByText(/Stunden ohne Buchung/)).toBeNull();
  });

  it('Gegenprobe: mit einem Schein stehen Suche und Prüfkarte da', async () => {
    authWert.user.role = 'Buchhaltung';
    zeichne();
    expect(await screen.findByLabelText('Scheine durchsuchen')).toBeInTheDocument();
    expect(screen.getByText(/Stunden ohne Buchung/)).toBeInTheDocument();
  });
});

describe('Stunden ohne Buchung', () => {
  /* Tage relativ zu HEUTE — der Befund hängt am Alter des Scheins, und ein
     festes Datum im Testtext wäre nächstes Jahr ein anderer Fall.

     GERECHNET WIRD AB DEM ÖRTLICHEN HEUTE, genau wie in der Ansicht: die
     nimmt `todayStr()` und zieht davon ab. Wer hier stattdessen von der
     UTC-Uhr ausgeht, bekommt zwischen 22 und 24 Uhr UTC einen Tag Versatz —
     in Wien ist dann schon der nächste Tag. Der Test fiele zwei Stunden am
     Tag und liefe die übrigen zweiundzwanzig durch; wer ihn rot sieht, sucht
     den Fehler in seiner Änderung. Aufgefallen um 22:29 UTC. */
  const vorTagen = (n: number) =>
    new Date(Date.parse(`${todayStr()}T00:00:00Z`) - n * 86_400_000)
      .toISOString()
      .slice(0, 10);

  /* Die Zeile ist aus mehreren Elementen gesetzt — gesucht wird deshalb im
     zusammengesetzten Text, nicht in einem einzelnen Knoten. */
  const zeile = (text: string) =>
    screen.getByText((_t, el) => el?.textContent?.replace(/\s+/g, ' ').trim() === text, {
      selector: 'span.text-meta',
    });

  const offenerSchein = (p: Partial<WorkSheet> = {}): WorkSheet & { id: string } =>
    ({
      id: 'o1',
      companyId: 'perl',
      projectNumber: 'B-009',
      customerName: 'Familie Wagner',
      datum: vorTagen(10),
      status: 'Unterschrieben',
      abrechnung: 'Regie',
      zeiten: [
        {
          datum: vorTagen(10),
          mitarbeiter: 'Franz Huber',
          von: '07:00',
          bis: '15:30',
          pauseMin: 30,
          minuten: 480,
        },
      ],
      material: [],
      erstelltVonUid: 'm1',
      erstelltVonName: 'Max Mustermann',
      ...p,
    }) as WorkSheet & { id: string };

  /*
    ERST MIT DER ANTWORT (Analyse 10.10.2026): vorher prüfte die Karte gegen
    die noch leere Liste der Buchungen — „49 Scheine ohne Buchung“, Sekunden
    später 31 —, und scheiterte die Abfrage, blieb der falsche Vorwurf stehen.
  */
  it('wirft niemandem etwas vor, solange die Prüfung noch lädt', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    const pruefung = zurueckhalten<OhneBuchungStand>();
    ohneBuchungGefragt.mockImplementationOnce(pruefung.antwort);
    zeichne();
    await waitFor(() => expect(pruefung.gefragt).toBe(true));
    // Die Karte kommt erst mit der Antwort (25.12.2026); bis dahin steht ein Platzhalter für die ganze Seite.
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
    expect(screen.queryByText(/keine Buchung gefunden/)).not.toBeInTheDocument();
    expect(screen.queryByText(/stehen unterschrieben beim Kunden/)).not.toBeInTheDocument();

    // Alles gebucht — dann gibt es auch keinen Befund.
    await act(async () => pruefung.liefern({ anzahl: 0, minuten: 0, zuJung: 0, seite: [] }));
    expect(await screen.findByRole('heading', { name: 'Stunden ohne Buchung (0)' })).toBeInTheDocument();
    expect(screen.queryByText(/keine Buchung gefunden/)).not.toBeInTheDocument();
  });

  /*
    ALLES AUF EINMAL (25.12.2026). Gegenprobe: vorher standen Prüfkarte und
    Stand schon da, bevor die zweite Antwort kam — ohne einen Schein verschwand
    die Karte dann wieder, und die Seite rutschte um 240 px nach oben.
  */
  it.each([['Scheine zuerst', true], ['Prüfung zuerst', false]])('Stand, Prüfung und Liste kommen gemeinsam, gleich welche Antwort die erste ist: %s', async (_wie, scheineZuerst) => {
    authWert.user.role = 'Buchhaltung';
    const pruefung = zurueckhalten<OhneBuchungStand>();
    const liste = zurueckhalten<(WorkSheet & { id: string })[]>();
    ohneBuchungGefragt.mockImplementationOnce(pruefung.antwort);
    vi.mocked((await import('@/lib/db/workSheets')).listRecentWorkSheets).mockImplementationOnce(liste.antwort as never);
    zeichne();
    await waitFor(() => expect(pruefung.gefragt && liste.gefragt).toBe(true));
    const teile = () => [screen.queryByText('Stunden ohne Buchung'), screen.queryByRole('list', { name: 'Stand der Handwerksscheine' }), screen.queryByLabelText('Scheine durchsuchen')]
      .map((x) => x !== null);
    const antworten = [
      () => liste.liefern([offenerSchein()]),
      () => pruefung.liefern({ anzahl: 0, minuten: 0, zuJung: 0, seite: [] }),
    ];
    if (!scheineZuerst) antworten.reverse();
    expect(teile()).toEqual([false, false, false]);
    await act(async () => antworten[0]());
    expect(teile()).toEqual([false, false, false]);
    await act(async () => antworten[1]());
    await screen.findByLabelText('Scheine durchsuchen');
    expect(teile()).toEqual([true, true, true]);
  });

  it('die Liste darunter wartet beim ersten Öffnen auf die Prüfung — und bleibt danach stehen', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    const pruefung = zurueckhalten<OhneBuchungStand>();
    ohneBuchungGefragt.mockImplementationOnce(pruefung.antwort);
    zeichne();
    await waitFor(() => expect(pruefung.gefragt).toBe(true));
    expect(screen.queryByLabelText('Scheine durchsuchen')).not.toBeInTheDocument();
    await act(async () => pruefung.liefern(await ohneBuchungDB(todayStr(), 0, 20)));
    expect(await screen.findByLabelText('Scheine durchsuchen')).toBeInTheDocument();
    // Beim Neuladen bleiben Karte und Liste stehen, bis die nächste Antwort da ist.
    ohneBuchungGefragt.mockImplementationOnce(() => new Promise(() => undefined));
    await act(async () => { aktualisierenAusloesen(); await Promise.resolve(); });
    await waitFor(() => expect(ohneBuchungGefragt).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('heading', { name: 'Stunden ohne Buchung (1)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Scheine durchsuchen')).toBeInTheDocument();
  });

  /*
    V11: „nichts offen“ steht unter den Scheinen, ein Befund darüber — und
    der Platz bleibt, wenn das Neuladen etwas findet (sonst spränge die Karte
    unter dem Finger weg). Gegenprobe: mit dem Stand davor rot.
  */
  it('steht mit Befund über der Liste, ohne Befund darunter — und springt nicht', async () => {
    authWert.user.role = 'Buchhaltung';
    const darueber = () => !!(screen.getByRole('heading', { name: /Stunden ohne Buchung/ })
      .compareDocumentPosition(screen.getByLabelText('Scheine durchsuchen')) & Node.DOCUMENT_POSITION_FOLLOWING);
    geladen = [offenerSchein()];
    const mitBefund = zeichne();
    await screen.findByRole('heading', { name: 'Stunden ohne Buchung (1)' });
    expect(darueber()).toBe(true);
    mitBefund.unmount();

    buchungen = [{ date: vorTagen(10), status: 'Anwesend', projectNumber: 'B-009', userName: 'Franz Huber' }];
    zeichne();
    await screen.findByRole('heading', { name: 'Stunden ohne Buchung (0)' });
    expect(darueber()).toBe(false);
    nurInDerDatenbank = [offenerSchein({ id: 'alt', datum: vorTagen(80) })];
    await act(async () => { aktualisierenAusloesen(); await Promise.resolve(); });
    await screen.findByRole('heading', { name: 'Stunden ohne Buchung (1)' });
    expect(darueber()).toBe(false);
  });

  /*
    DER ZWEITE BESUCH (Stufe 3, `useGemerkt`): Liste und Prüfung stehen
    sofort da; frisch geholt wird im Hintergrund.
  */
  it('beim zweiten Besuch stehen Liste und Prüfung sofort da', async () => {
    authWert.user.role = 'Buchhaltung';
    zwischenspeicherFuer('m1', 'perl');
    geladen = [offenerSchein()];
    const erster = zeichne();
    expect(await screen.findByRole('heading', { name: /Stunden ohne Buchung \(1\)/ })).toBeInTheDocument();
    erster.unmount();

    const { listRecentWorkSheets } = await import('@/lib/db/workSheets');
    const vorher = vi.mocked(listRecentWorkSheets).mock.calls.length;
    vi.mocked(listRecentWorkSheets).mockImplementationOnce(() => new Promise(() => undefined) as never);
    ohneBuchungGefragt.mockImplementationOnce(() => new Promise(() => undefined));
    zeichne();
    expect(screen.getByRole('heading', { name: /Stunden ohne Buchung \(1\)/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Scheine durchsuchen')).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(listRecentWorkSheets).mock.calls.length).toBeGreaterThan(vorher));
  });

  // Gleichbleiben: nur der Aufbau beginnt mit dem gemerkten Stand — „Weitere Scheine laden“ lädt sichtbar wie bisher.
  it('„Weitere Scheine laden“ lädt die Liste weiter sichtbar', async () => {
    authWert.user.role = 'Mitarbeiter';
    zwischenspeicherFuer('m1', 'perl');
    geladen = Array.from({ length: 50 }, (_, i) => offenerSchein({ id: `s${i}`, status: 'Entwurf' }));
    zeichne();
    await alle();
    const knopf = await waitFor(() => handlung({ name: 'Weitere Scheine laden' }));
    const { listRecentWorkSheets } = await import('@/lib/db/workSheets');
    vi.mocked(listRecentWorkSheets).mockImplementationOnce(() => new Promise(() => undefined) as never);
    expect(screen.getAllByText(/Familie Wagner/).length).toBeGreaterThan(0);
    await userEvent.click(knopf);
    // Wie bisher: statt der Liste der Platzhalter, bis die längere Liste da ist.
    await waitFor(() => expect(screen.queryAllByText(/Familie Wagner/)).toHaveLength(0));
  });

  it('sagt es, wenn nicht geprüft werden konnte — statt „alle Stunden gebucht“', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    ohneBuchungGefragt.mockRejectedValueOnce(new Error('kein Netz'));
    zeichne();
    expect(await screen.findByText('Die Stunden ohne Buchung konnten nicht geprüft werden.')).toBeInTheDocument();
    expect(screen.queryByText(/keine Buchung gefunden/)).not.toBeInTheDocument();
    expect(screen.queryByText('Alle Stunden gebucht.')).not.toBeInTheDocument();
    // Die Scheine darunter stehen trotzdem da.
    expect(screen.getByLabelText('Scheine durchsuchen')).toBeInTheDocument();
  });

  it('nennt dem Büro die Zeile, die niemand gebucht hat', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    zeichne();

    expect(await screen.findByRole('heading', { name: /Stunden ohne Buchung \(1\)/ })).toBeInTheDocument();
    expect(zeile('Franz Huber 08:00 Std keine Buchung gefunden')).toBeInTheDocument();
    // Die Summe ist die eigentliche Aussage: so viel Zeit steht
    // unterschrieben beim Kunden und in keiner Aufzeichnung.
    expect(screen.getByText(/stehen unterschrieben beim Kunden/)).toBeInTheDocument();
  });

  /*
    WER FREMDE ZEITEN NICHT BEARBEITEN DARF, bekommt die Karte nicht — und
    fragt auch nicht: die Datenbank wiese ihn ab, übrig bliebe ein Fehler in
    einer Ansicht, die er sonst benutzen kann. Dasselbe gilt ohne die
    Zeiterfassung (jeder Schein stünde als ungebucht da) und im Einblick des
    Supports (Zeitbuchungen sind ihm verschlossen).
  */
  it.each([
    ['für den Monteur', () => { authWert.user.role = 'Mitarbeiter'; }],
    ['für die Projektleitung', () => { authWert.user.role = 'Projektleiter'; }],
    ['für die Verwaltung', () => { authWert.user.role = 'Verwaltung'; }],
    ['ohne die Zeiterfassung', () => { authWert.company = { id: 'perl', name: 'Perl', modules: { zeiterfassung: false } }; }],
    ['im Einblick des Supports', () => { authWert.user.role = 'Administrator'; authWert.einblick = { betrieb: 'perl' }; }],
  ])('%s keine Karte und keine Frage — auch nicht über den Filter', async (_, einrichten) => {
    authWert.user.role = 'Buchhaltung';
    einrichten();
    geladen = [offenerSchein()];
    zeichne('/worksheets?filter=ohne-buchung&ansicht=alle');
    // Der Filter gilt dann nicht: die gewöhnliche Liste steht da.
    await screen.findByText(/Familie Wagner/);
    expect(screen.getByLabelText('Scheine durchsuchen')).toBeInTheDocument();
    expect(screen.queryByText(/Gefiltert:/)).not.toBeInTheDocument();
    expect(ohneBuchungGefragt).not.toHaveBeenCalled();
    expect(screen.queryByText(/[Oo]hne Buchung/)).not.toBeInTheDocument();
  });

  it('meldet nichts mehr, sobald die Zeit gebucht ist', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    buchungen = [
      { date: vorTagen(10), userName: 'Franz Huber', projectNumber: 'B-009', status: 'Anwesend' },
    ];
    zeichne();

    await screen.findByText(/Familie Wagner/);
    expect(await screen.findByRole('heading', { name: 'Stunden ohne Buchung (0)' })).toBeInTheDocument();
    expect(screen.getByText('Alle Stunden gebucht.')).toBeInTheDocument();
  });

  /*
    Gebucht, aber auf die Hauptbaustelle: die Arbeitszeit IST aufgezeichnet,
    falsch ist nur die Zuordnung — und die entscheidet, wem die Stunde
    verrechnet wird. Beides in einen Topf zu werfen machte die Summe
    unbrauchbar.
  */
  it('unterscheidet die falsch zugeordnete Stunde von der fehlenden', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    buchungen = [
      { date: vorTagen(10), userName: 'Franz Huber', projectNumber: 'B-001', status: 'Anwesend' },
    ];
    zeichne();

    await screen.findByText(/Stunden ohne Buchung/);
    expect(zeile('Franz Huber 08:00 Std gebucht auf B-001')).toBeInTheDocument();
    expect(screen.queryByText(/stehen unterschrieben beim Kunden/)).not.toBeInTheDocument();
  });

  /*
    KNAPP, WENN NICHTS OFFEN IST (Auftrag 04.11.2026: „das Fenster erscheint
    so unnötig groß“): das Ergebnis und worauf es sich stützt — kein
    Leerzustand und seit P-9 auch kein „Weiter zurück prüfen“.
  */
  it('ohne Befund: ein Satz und die Prüfbasis, kein Leerzustand, kein Knopf', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    buchungen = [{ date: vorTagen(10), userName: 'Franz Huber', projectNumber: 'B-009', status: 'Anwesend' }];
    zeichne();
    const satz = await screen.findByText('Alle Stunden gebucht.');
    const kopf = satz.closest('.ohne-buchung-kopf') as HTMLElement;
    expect(kopf).toHaveTextContent('Geprüft über alle unterschriebenen Scheine.');
    const karte = kopf.closest('section') as HTMLElement;
    expect(within(kopf).queryAllByRole('button')).toEqual([]);
    expect(screen.queryByText(/Weiter zurück prüfen/)).not.toBeInTheDocument();
    expect(karte.querySelector('.leer, [data-leer]')).toBeNull();
    expect(karte.querySelectorAll('li')).toHaveLength(0);
  });

  it('sagt dazu, was noch zu jung für die Prüfung ist (H2)', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein({ datum: vorTagen(1) })];
    zeichne();
    expect(await screen.findByText(/Ein Schein der letzten 2 Tage ist noch nicht dabei/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Stunden ohne Buchung (0)' })).toBeInTheDocument();
  });

  /*
    DER ALTE SCHEIN IST DER TEURE (P-9). Geladen sind fünfzig; was vor
    Monaten liegt, stand außerhalb und bucht niemand mehr von selbst nach.
    Jetzt steht er ohne Zutun da. Gegenprobe: mit dem Stand davor rot — die
    Karte prüfte nur die geladenen und meldete „Alle Stunden gebucht“.
  */
  it('nennt den alten Schein, den die Liste nicht geladen hat — und fragt einmal, mit dem Tag von heute', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = scheine;
    nurInDerDatenbank = [offenerSchein({ id: 'alt', customerName: 'Familie Alt', datum: vorTagen(200) })];
    zeichne();
    expect(await screen.findByRole('heading', { name: 'Stunden ohne Buchung (1)' })).toBeInTheDocument();
    expect(screen.getAllByText('Familie Alt').length).toBeGreaterThan(0);
    expect(screen.getByText('200 Tage')).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(ohneBuchungGefragt.mock.calls).toEqual([[todayStr(), 0, 20]]);
  });

  /* Ältester zuerst: F00 … F24. */
  const fuenfundzwanzig = () => Array.from({ length: 25 }, (_, i) =>
    offenerSchein({ id: `f${i}`, customerName: `Familie F${String(i).padStart(2, '0')}`, datum: vorTagen(60 - i) }));

  it('zeigt die ältesten zwanzig, nennt die Zahl über alle, und „weitere“ holt nach', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [scheine[0]];
    nurInDerDatenbank = fuenfundzwanzig();
    aufRechnung = nurInDerDatenbank.map((x) => x.id); // Sonst stünden sie ein zweites Mal unter „Nicht verrechnet“.
    zeichne();
    expect(await screen.findByRole('heading', { name: 'Stunden ohne Buchung (25)' })).toBeInTheDocument();
    // Die Summe gilt für alle, nicht für die zwanzig: 25 × 8 Stunden.
    expect(screen.getByText('200:00 Std')).toBeInTheDocument();
    expect(screen.getByText('Familie F19')).toBeInTheDocument();
    expect(screen.queryByText('Familie F20')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'und 5 weitere anzeigen' }));
    expect(await screen.findByText('Familie F24')).toBeInTheDocument();
    expect(ohneBuchungGefragt.mock.calls.map((c) => c.slice(1))).toEqual([[0, 20], [20, 50]]);
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).not.toBeInTheDocument();
  });

  it('kommen die weiteren nicht, bleibt die Karte stehen und der Grund steht da', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [scheine[0]];
    nurInDerDatenbank = fuenfundzwanzig();
    zeichne('/worksheets?filter=ohne-buchung');
    const knopf = await screen.findByRole('button', { name: 'und 5 weitere anzeigen' });
    ohneBuchungGefragt.mockRejectedValueOnce(new Error('Netz weg'));
    await userEvent.click(knopf);
    expect(await screen.findByText('Netz weg')).toBeInTheDocument();
    expect(screen.getByText('Familie F19')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'und 5 weitere anzeigen' })).toBeEnabled();
  });

  it('nach dem Storno wird neu gefragt, so weit wie schon geholt — der stornierte Schein fällt heraus', async () => {
    authWert.user.role = 'Geschäftsführung';
    geladen = [scheine[0], ...fuenfundzwanzig()];
    zeichne('/worksheets?filter=ohne-buchung');
    await userEvent.click(await screen.findByRole('button', { name: 'und 5 weitere anzeigen' }));
    await screen.findByText('Familie F24');
    ohneBuchungGefragt.mockClear();
    stornieren.mockImplementationOnce(async () => {
      geladen = geladen.map((x) => (x.id === 'f3' ? ({ ...x, status: 'Storniert' } as typeof x) : x));
    });
    const fenster = await oeffne(/Familie F03/);
    await userEvent.click(handlung({ name: 'Stornieren' }, fenster));
    await userEvent.type(within(fenster).getByLabelText(/Grund/), 'Falscher Tag');
    await userEvent.click(handlung({ name: 'Storno bestätigen' }, fenster));
    expect(await screen.findByRole('heading', { name: 'Stunden ohne Buchung (24)' })).toBeInTheDocument();
    expect(ohneBuchungGefragt.mock.calls).toEqual([[todayStr(), 0, 25]]);
    expect(screen.getByText('Familie F24')).toBeInTheDocument();
  });

  /*
    VON DER STARTSEITE (P-9): `?filter=ohne-buchung` zeigt nur diese Karte.
    Gegenprobe: ohne den Wert in `SCHEIN_FILTER` fiel die Adresse auf die
    gewöhnliche Liste zurück.
  */
  it('mit dem Filter aus der Adresse steht nur die Prüfung da — „Alle zeigen“ führt zur Liste', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [scheine[0], offenerSchein()];
    zeichne('/worksheets?filter=ohne-buchung');
    expect(await screen.findByRole('heading', { name: 'Stunden ohne Buchung (1)' })).toBeInTheDocument();
    expect(screen.getByText('Gefiltert:').parentElement).toHaveTextContent('Gefiltert: Stunden ohne Buchung');
    expect(screen.queryByLabelText('Scheine durchsuchen')).not.toBeInTheDocument();
    expect(screen.queryByText('Familie Huber')).not.toBeInTheDocument();
    // Einmal, nicht noch einmal unter den Scheinen.
    expect(screen.getAllByRole('heading', { name: /Stunden ohne Buchung/ })).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Alle zeigen' }));
    expect(await screen.findByLabelText('Scheine durchsuchen')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Stunden ohne Buchung (1)' })).toBeInTheDocument();
    expect(screen.queryByText('Gefiltert:')).not.toBeInTheDocument();
  });

  it('mit dem Filter und ohne Befund: „Alle Stunden gebucht.“', async () => {
    authWert.user.role = 'Buchhaltung';
    zeichne('/worksheets?filter=ohne-buchung');
    expect(await screen.findByText('Alle Stunden gebucht.')).toBeInTheDocument();
  });

  /*
    Die Zeile führt zum Schein. Bis zum Umbau klappte „Schein ansehen“ ihn
    unten in der Liste auf, und ein Suchbegriff musste dafür erst weg. Jetzt
    öffnet die Zeile das Seitenfenster — unabhängig von Suche und Ansicht.
  */
  it('öffnet den Schein aus der Zeile, auch wenn die Suche ihn ausblendet', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [offenerSchein()];
    const nutzer = userEvent.setup();
    zeichne();

    await screen.findByRole('heading', { name: /Stunden ohne Buchung \(1\)/ });
    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'zzz');
    expect(screen.getByText(/Gesucht wurde „.+“ in Kunde, Baustelle und Monat\./)).toBeInTheDocument();

    await nutzer.click(handlung({ name: /Familie Wagner/ }));
    const fenster = await screen.findByRole('dialog', { name: 'Handwerksschein' });
    expect(within(fenster).getByText(/^Franz Huber/, { selector: 'li' })).toHaveTextContent('Franz Huber 07:00–15:30 08:00 Std');
  });

  /* Und auch den ALTEN Schein, der nicht unter den geladenen steht: er wird nachgeschlagen. */
  it('öffnet auch den alten Schein, den die Liste nicht geladen hat', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = scheine;
    const alt = offenerSchein({ id: 'alt', customerName: 'Familie Alt', datum: vorTagen(200) });
    nurInDerDatenbank = [alt];
    aufRechnung = ['alt'];
    einzeln.mockResolvedValueOnce(alt);
    zeichne();

    await userEvent.click(await waitFor(() => handlung({ name: /Familie Alt/ })));
    const fenster = await screen.findByRole('dialog', { name: 'Handwerksschein' });
    expect(within(fenster).getByRole('heading', { name: 'Familie Alt' })).toBeInTheDocument();
    expect(einzeln).toHaveBeenCalledWith('alt');
  });
});

describe('Scheine suchen', () => {
  const alterSchein = (over: Partial<WorkSheet> = {}): WorkSheet & { id: string } =>
    ({
      id: 'alt1',
      companyId: 'perl',
      projectNumber: 'B-042',
      customerName: 'Familie Steiner',
      datum: '2026-03-14',
      status: 'Unterschrieben',
      abrechnung: 'Regie',
      zeiten: [],
      material: [],
      erstelltVonUid: 'm1',
      erstelltVonName: 'Max Mustermann',
      ...over,
    }) as WorkSheet & { id: string };

  /*
    OHNE DIESE ZEILE hiesse „kein Treffer" mal „gibt es nicht" und mal „ist
    nicht geladen", ohne dass es jemand unterscheiden könnte.
  */
  it('sagt, dass die Suche nur die geladenen Scheine sieht', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'B-042');
    expect(screen.getByText(/von 2 geladenen Scheinen passen/)).toBeInTheDocument();
    expect(screen.getByText(/Ältere sind nicht geladen/)).toBeInTheDocument();
  });

  it('holt eine Baustellennummer vom Server', async () => {
    serverTreffer = [alterSchein()];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'B-042');
    await nutzer.click(handlung({ name: 'Auf dem Server suchen' }));

    expect(await screen.findByText(/Familie Steiner/)).toBeInTheDocument();
    expect(baustellenSuche.mock.calls[0]).toEqual(['perl', 'B-042', 150]);
    expect(zeitraumSuche).not.toHaveBeenCalled();
  });

  it('holt einen Monat als Zeitraum', async () => {
    serverTreffer = [alterSchein()];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), '03.2026');
    await nutzer.click(handlung({ name: 'Auf dem Server suchen' }));

    await screen.findByText(/Familie Steiner/);
    expect(zeitraumSuche.mock.calls[0]).toEqual(['perl', '2026-03-01', '2026-03-31', 150]);
    expect(baustellenSuche).not.toHaveBeenCalled();
  });

  /*
    Seit 30.09.2026 auch der Kundenname und die Notiz — vorher ging das nur
    im geladenen Bestand, und ein Schein vom März blieb unauffindbar. Der
    Grund dagegen war Firestore; unter Postgres gilt er nicht mehr.
  */
  it('holt einen Kundennamen vom Server', async () => {
    serverTreffer = [alterSchein()];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'Steiner');
    expect(screen.queryByText(/nur im geladenen Bestand/)).not.toBeInTheDocument();
    await nutzer.click(handlung({ name: 'Auf dem Server suchen' }));

    expect(await screen.findByText(/Familie Steiner/)).toBeInTheDocument();
    expect(textSuche.mock.calls[0]).toEqual(['perl', 'Steiner', 150]);
    expect(baustellenSuche).not.toHaveBeenCalled();
    expect(zeitraumSuche).not.toHaveBeenCalled();
  });

  /*
    Das Ergebnis gilt für GENAU den Begriff, mit dem es geholt wurde. Tippt
    jemand weiter, ist es veraltet — stehen zu bleiben hiesse, Scheine unter
    einem Suchbegriff zu zeigen, zu dem sie nicht passen.
  */
  it('verwirft das Serverergebnis, sobald der Begriff sich ändert', async () => {
    serverTreffer = [alterSchein()];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    const feld = screen.getByLabelText('Scheine durchsuchen');
    await nutzer.type(feld, 'B-042');
    await nutzer.click(handlung({ name: 'Auf dem Server suchen' }));
    await screen.findByText(/Familie Steiner/);

    await nutzer.type(feld, '9');
    expect(screen.queryByText(/Familie Steiner/)).not.toBeInTheDocument();
    expect(screen.getByText(/Ältere sind nicht geladen/)).toBeInTheDocument();
  });

  it('nennt die erreichte Obergrenze auch bei der Suche', async () => {
    serverTreffer = Array.from({ length: 150 }, (_, i) => alterSchein({ id: `t${i}` }));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'B-042');
    await nutzer.click(handlung({ name: 'Auf dem Server suchen' }));

    expect(await screen.findByText(/Grenze von 150 ist erreicht/)).toBeInTheDocument();
  });

  /*
    Wer sucht, wartet auf eine Antwort. „Nichts gefunden" wäre bei einem
    Fehler die falsche — es wurde gar nicht gesucht.
  */
  it('meldet einen Fehler, statt ein leeres Ergebnis vorzutäuschen', async () => {
    baustellenSuche.mockRejectedValueOnce(new Error('Netz weg'));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'B-042');
    await nutzer.click(handlung({ name: 'Auf dem Server suchen' }));

    expect(await screen.findByText(/Netz weg/)).toBeInTheDocument();
  });

  it('führt aus dem Serverergebnis zurück in die Liste', async () => {
    serverTreffer = [alterSchein()];
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);

    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'B-042');
    await nutzer.click(handlung({ name: 'Auf dem Server suchen' }));
    await screen.findByText(/Familie Steiner/);

    await nutzer.click(handlung({ name: 'Zurück zur Liste' }));
    expect(screen.queryByText(/Familie Steiner/)).not.toBeInTheDocument();
  });
});

/**
 * Die Liste auf der Linie „Lot“ (Protokoll E6, Regeln 3, 4 und 8).
 *
 * Arbeitsstand zuerst, „Alle“ einen Tipp entfernt, Gruppen höchstens zwanzig
 * Zeilen, die ganze Zeile öffnet den Schein im Seitenfenster — und dort
 * stehen alle Aktionen, die bis zum Umbau an und unter der Zeile standen.
 */
describe('Ansicht und Seitenfenster', () => {
  const unterschrieben = (id: string, datum: string, kunde: string): WorkSheet & { id: string } =>
    ({ ...scheine[1], id, datum, customerName: kunde, fotos: undefined }) as WorkSheet & { id: string };

  it('zeigt zuerst die offenen Entwürfe — die unterschriebenen erst unter „Alle“', async () => {
    zeichne();
    expect(await screen.findByText(/Familie Huber/)).toBeInTheDocument();
    expect(screen.queryByText(/Familie Berger/)).not.toBeInTheDocument();
    expect(handlung({ name: 'Offen' })).toHaveAttribute('aria-pressed', 'true');

    await alle();
    expect(await screen.findByText(/Familie Berger/)).toBeInTheDocument();
    expect(screen.getByText(/Familie Huber/)).toBeInTheDocument();
  });

  it('liest die Ansicht aus der Adresse', async () => {
    zeichne('/worksheets?ansicht=alle');
    expect(await screen.findByText(/Familie Berger/)).toBeInTheDocument();
    expect(handlung({ name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('öffnet den markierten Schein im Fenster und steht dafür in „Alle“', async () => {
    // Nach dem Unterschreiben und von der Startseite kommt man mit `markiert`.
    zeichne('/worksheets?markiert=u1');
    const fenster = await screen.findByRole('dialog', { name: 'Handwerksschein' });
    expect(within(fenster).getByRole('heading', { name: 'Familie Berger' })).toBeInTheDocument();
    expect(handlung({ name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
  });

  /*
    AUS DER BAUSTELLENAKTE (09.10.2026) kommt `markiert` auch für einen alten
    Schein, der nicht unter den jüngsten fünfzig ist. Dann wird genau dieser
    eine nachgeschlagen; geladene werden nicht noch einmal geholt.
  */
  it('öffnet einen markierten Schein, der nicht geladen ist, über die Einzelabfrage', async () => {
    einzeln.mockClear();
    einzeln.mockImplementation(async (id: string) => ({ ...unterschrieben('alt1', '2025-03-04', 'Familie Vorjahr'), id }));
    zeichne('/worksheets?markiert=alt1');
    const fenster = await screen.findByRole('dialog', { name: 'Handwerksschein' });
    expect(within(fenster).getByRole('heading', { name: 'Familie Vorjahr' })).toBeInTheDocument();
    expect(einzeln).toHaveBeenCalledWith('alt1');
  });

  it('Gegenprobe: ein geladener markierter Schein braucht keine Einzelabfrage', async () => {
    einzeln.mockClear();
    zeichne('/worksheets?markiert=u1');
    await screen.findByRole('dialog', { name: 'Handwerksschein' });
    expect(einzeln).not.toHaveBeenCalled();
  });

  it('fragt beim Monteur nicht nach Rechnungen — die Gruppe gibt es nur fürs Büro', async () => {
    zeichne();
    await screen.findByText(/Familie Huber/);
    expect(screen.queryByRole('heading', { name: /Nicht verrechnet/ })).not.toBeInTheDocument();
    expect(verrechnungGeholt).not.toHaveBeenCalled();
  });

  it('zeigt dem Büro unter „Offen“ die unverrechneten Scheine, älteste zuerst', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [
      scheine[0],
      unterschrieben('n1', '2026-09-20', 'Familie Neu'),
      unterschrieben('a1', '2026-08-01', 'Familie Alt'),
      unterschrieben('r1', '2026-08-15', 'Familie Verrechnet'),
    ];
    aufRechnung = ['r1'];
    zeichne();

    expect(await screen.findByRole('heading', { name: /Nicht verrechnet/ })).toHaveTextContent('2 Nicht verrechnet');
    expect(verrechnungGeholt).toHaveBeenCalled();
    const alt = screen.getByText('Familie Alt');
    const neu = screen.getByText('Familie Neu');
    expect(alt.compareDocumentPosition(neu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Was auf einer gültigen Rechnung steht, ist erledigt.
    expect(screen.queryByText('Familie Verrechnet')).not.toBeInTheDocument();
    // Die Entwürfe bleiben dabei.
    expect(screen.getByText(/Familie Huber/)).toBeInTheDocument();
  });

  /*
    P3 (Durchsicht 15.11.2026): „Nicht verrechnet“ über ALLE Scheine. Vorher
    nur unter den geladenen (60 jüngsten) — ein älterer Schein stand nirgends.
    Gegenprobe: mit der alten Suche unter `geladen` fehlt „Familie Vergessen“
    und die Zahl ist 1.
  */
  it('P3: der ältere Schein, den die Liste nicht geladen hat, steht unter „Nicht verrechnet“ — vorne', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [scheine[0], unterschrieben('n1', '2026-09-20', 'Familie Neu')];
    nurInDerDatenbank = [unterschrieben('v1', '2026-05-04', 'Familie Vergessen')];
    zeichne();
    expect(await screen.findByRole('heading', { name: /Nicht verrechnet/ })).toHaveTextContent('2 Nicht verrechnet');
    const alt = screen.getByText('Familie Vergessen');
    expect(alt.compareDocumentPosition(screen.getByText('Familie Neu')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /*
    L22 (Messung gegen den gewachsenen Bestand): die Liste holte zu ALLEN
    unverrechneten Kennungen jeden ganzen Schein — bei 9.888 Scheinen 511
    Anfragen und 51 s. Jetzt zählt die Datenbank, geholt werden die
    ältesten, die die Gruppe zeigt, und „weitere anzeigen“ holt nach.
    Gegenprobe: mit dem Stand davor stehen alle 25 sofort da, und
    `scheineUnverrechnetSeite` wird nie gefragt.
  */
  const fuenfundzwanzig = () => Array.from({ length: 25 }, (_, i) =>
    unterschrieben(`k${String(i).padStart(2, '0')}`, `2026-09-${String(i + 1).padStart(2, '0')}`, `Familie K${String(i).padStart(2, '0')}`));

  it('L22: holt nur die ältesten, die die Gruppe zeigt — die Zahl über alle, „weitere“ holt nach', async () => {
    authWert.user.role = 'Buchhaltung';
    seiteGeholt.mockClear();
    geladen = [scheine[0]];
    nurInDerDatenbank = fuenfundzwanzig();
    const nutzer = userEvent.setup();
    zeichne();
    expect(await screen.findByRole('heading', { name: /Nicht verrechnet/ })).toHaveTextContent('25 Nicht verrechnet');
    expect(await screen.findByText('Familie K19')).toBeInTheDocument();
    expect(screen.queryByText('Familie K20')).not.toBeInTheDocument();
    // Die erste Seite, einmal.
    expect(seiteGeholt.mock.calls).toEqual([[0, 20]]);

    seiteGeholt.mockClear();
    await nutzer.click(screen.getByRole('button', { name: 'und 5 weitere anzeigen' }));
    expect(await screen.findByText('Familie K24')).toBeInTheDocument();
    expect(seiteGeholt.mock.calls).toEqual([[20, 50]]);
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).not.toBeInTheDocument();
  });

  /*
    EINMAL BEIM ÖFFNEN (Durchsicht 15.11.2026): die Abfrage hing an den
    Kennungen der jüngsten Scheine und lief noch einmal, sobald die geladen
    waren — Zahl und erste Seite zweimal. Gegenprobe: mit dem Stand davor je
    zwei Aufrufe (rot).
  */
  it('fragt „nicht verrechnet“ beim Öffnen genau einmal — Zahl und erste Seite', async () => {
    authWert.user.role = 'Buchhaltung';
    seiteGeholt.mockClear();
    standGeholt.mockClear();
    geladen = [scheine[0], unterschrieben('n1', '2026-09-20', 'Familie Neu')];
    zeichne();
    expect(await screen.findByRole('heading', { name: /Nicht verrechnet/ })).toHaveTextContent('1 Nicht verrechnet');
    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(standGeholt).toHaveBeenCalledTimes(1);
    expect(seiteGeholt.mock.calls).toEqual([[0, 20]]);
  });

  it('bleibt gleich: nach dem Storno fragt sie neu, so weit wie schon geholt', async () => {
    authWert.user.role = 'Geschäftsführung';
    geladen = [scheine[0], ...fuenfundzwanzig()];
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click(await waitFor(() => handlung({ name: 'und 5 weitere anzeigen' })));
    expect(await screen.findByText('Familie K24')).toBeInTheDocument();
    seiteGeholt.mockClear();
    standGeholt.mockClear();

    // Storniert wird K03; der Schein ist danach in der Datenbank storniert.
    stornieren.mockImplementationOnce(async () => {
      geladen = geladen.map((x) => (x.id === 'k03' ? ({ ...x, status: 'Storniert' } as typeof x) : x));
    });
    const fenster = await oeffne(/Familie K03/);
    await nutzer.click(handlung({ name: 'Stornieren' }, fenster));
    await nutzer.type(within(fenster).getByLabelText(/Grund/), 'Falscher Tag');
    await nutzer.click(handlung({ name: 'Storno bestätigen' }, fenster));
    await waitFor(() => expect(standGeholt).toHaveBeenCalledTimes(1));
    expect(seiteGeholt.mock.calls).toEqual([[0, 25]]);
    expect(await screen.findByRole('heading', { name: /Nicht verrechnet/ })).toHaveTextContent('24 Nicht verrechnet');
  });

  /*
    „Ziehen zum Aktualisieren“ fragt auch „nicht verrechnet“ neu — etwa nach
    einer Rechnung, die jemand anderes geschrieben hat. Vorher nur, wenn sich
    dabei die jüngsten Scheine änderten. Gegenprobe: mit dem Stand davor bleibt
    die Zahl bei 2 (rot).
  */
  it('Ziehen zum Aktualisieren fragt neu — der eben verrechnete Schein fällt heraus', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [scheine[0], unterschrieben('n1', '2026-09-20', 'Familie Neu'), unterschrieben('n2', '2026-09-21', 'Familie Zwei')];
    zeichne();
    expect(await screen.findByRole('heading', { name: /Nicht verrechnet/ })).toHaveTextContent('2 Nicht verrechnet');
    standGeholt.mockClear();

    aufRechnung = ['n1'];
    await act(async () => { aktualisierenAusloesen(); await Promise.resolve(); });
    await waitFor(() => expect(screen.getByRole('heading', { name: /Nicht verrechnet/ })).toHaveTextContent('1 Nicht verrechnet'));
    expect(standGeholt).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Familie Neu')).not.toBeInTheDocument();
  });

  it('L22, bleibt gleich: unter dem Filter aus der Adresse dieselbe Zahl, und ein Treffer vom Server zählt, auch wenn er noch nicht geholt ist', async () => {
    authWert.user.role = 'Buchhaltung';
    geladen = [scheine[0]];
    nurInDerDatenbank = fuenfundzwanzig();
    const verrechnet = unterschrieben('r1', '2026-09-30', 'Familie Verrechnet');
    nurInDerDatenbank.push(verrechnet);
    aufRechnung = ['r1'];
    const nutzer = userEvent.setup();
    zeichne('/worksheets?filter=nicht-verrechnet');
    expect(await screen.findByRole('heading', { name: 'Nicht verrechnet (25)' })).toBeInTheDocument();
    expect(await screen.findByText('Familie K00')).toBeInTheDocument();
    expect(screen.queryByText('Familie K24')).not.toBeInTheDocument();

    // K24 ist der jüngste — nicht auf der ersten Seite; der verrechnete fällt heraus.
    serverTreffer = [nurInDerDatenbank[24], verrechnet];
    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'Familie');
    await nutzer.click(screen.getByRole('button', { name: 'Auf dem Server suchen' }));
    expect(await screen.findByText('Familie K24')).toBeInTheDocument();
    expect(screen.queryByText('Familie Verrechnet')).not.toBeInTheDocument();
  });

  /*
    PLANLINIE B1: das Schriftfeld nennt Entwürfe und Unverrechnetes mit
    Zahl — es ersetzt keinen Satz, sondern trägt, was die Gruppen schon
    zählen. Die Zahl der alten Scheine kommt aus derselben Liste.
  */
  it('zeigt dem Büro im Schriftfeld Entwürfe und Nicht verrechnet, die alten in Ocker', async () => {
    authWert.user.role = 'Buchhaltung';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 30, 9, 0, 0));
    try {
      geladen = [
        scheine[0],
        unterschrieben('n1', '2026-10-25', 'Familie Neu'),
        unterschrieben('a1', '2026-08-01', 'Familie Alt'),
      ];
      zeichne();
      const feld = await screen.findByRole('list', { name: 'Stand der Handwerksscheine' });
      expect(feld.closest('.schriftfeld')).not.toBeNull();
      await waitFor(() => expect(feld).toHaveTextContent('Nicht verrechnet 2 davon 1 über 4 Wochen'));
      expect(feld).toHaveTextContent('Entwürfe 1');
    } finally {
      vi.useRealTimers();
    }
  });

  /*
    V11: mit nur einer Zahl wiederholte das Schriftfeld den Abschnitt darunter
    („Entwürfe 1“). Gegenprobe: mit dem Stand davor rot.
  */
  it('der Monteur sieht kein Schriftfeld — die Zahl steht am Abschnitt „Entwürfe“', async () => {
    zeichne();
    expect(await screen.findByRole('heading', { name: /Entwürfe/ })).toHaveTextContent('1');
    expect(screen.queryByRole('list', { name: 'Stand der Handwerksscheine' })).toBeNull();
    expect(screen.queryByText('Nicht verrechnet')).toBeNull();
  });

  // V11, Punktregel 4: was der Gruppenkopf sagt, wiederholt die Zeile nicht; unter „Alle“ sagt es keiner.
  it('unter „Offen“ trägt die Zeile ihren Stand nicht noch einmal, unter „Alle“ schon', async () => {
    zeichne();
    await screen.findByText(/Familie Huber/);
    expect(screen.queryByText('Entwurf')).toBeNull();
    await alle();
    expect((await screen.findAllByText('Entwurf')).length).toBeGreaterThan(0);
  });

  it('sucht über alle Scheine, auch in „Offen“ — und blendet die Segmente dabei aus', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText(/Familie Huber/);
    await nutzer.type(screen.getByLabelText('Scheine durchsuchen'), 'Berger');
    expect(await screen.findByText(/Familie Berger/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Ansicht' })).not.toBeInTheDocument();

    await nutzer.clear(screen.getByLabelText('Scheine durchsuchen'));
    expect(screen.getByRole('group', { name: 'Ansicht' })).toBeInTheDocument();
  });

  it('zeigt höchstens zwanzig Zeilen und sagt, wie viele noch kommen', async () => {
    geladen = Array.from({ length: 23 }, (_, i) =>
      ({ ...scheine[0], id: `e${i}`, customerName: `Kunde ${i + 1}` }) as WorkSheet & { id: string },
    );
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Kunde 20');
    expect(screen.queryByText('Kunde 21')).not.toBeInTheDocument();
    await nutzer.click(handlung({ name: 'und 3 weitere anzeigen' }));
    expect(screen.getByText('Kunde 23')).toBeInTheDocument();
  });

  it('hat im Fenster alle Aktionen eines Entwurfs', async () => {
    zeichne();
    const fenster = await oeffne(/Familie Huber/);
    expect(handlung({ name: 'PDF laden' }, fenster)).toBeInTheDocument();
    expect(handlung({ name: 'Verwerfen' }, fenster)).toBeInTheDocument();
    expect(within(fenster).getByRole('link', { name: 'Weiterbearbeiten' })).toHaveAttribute(
      'href',
      '/worksheet?entwurf=e1',
    );
  });

  it('storniert aus dem Fenster — erst mit einem Grund', async () => {
    authWert.user.role = 'Geschäftsführung';
    const nutzer = userEvent.setup();
    zeichne('/worksheets?ansicht=alle');
    const fenster = await oeffne(/Familie Berger/);
    await nutzer.click(handlung({ name: 'Stornieren' }, fenster));
    const bestaetigen = handlung({ name: 'Storno bestätigen' }, fenster);
    expect(bestaetigen).toBeDisabled();
    await nutzer.type(within(fenster).getByLabelText(/Grund/), 'Falscher Tag');
    await nutzer.click(bestaetigen);
    await waitFor(() => expect(stornieren).toHaveBeenCalledWith('u1', 'Falscher Tag', 'Max Mustermann'));
  });

  /*
    P4 (Durchsicht 15.11.2026): steht der Schein auf einer Rechnung, sagt es
    der Storno — mit Nummer für die, die Rechnungen lesen; sonst nur, dass.
    Danach führt „Ersatzschein anlegen“ zum neuen Schein mit Verweis.
    Gegenprobe: vorher stand im Dialog nichts davon.
  */
  it('P4: der Storno nennt die Rechnung, auf der der Schein steht', async () => {
    authWert.user.role = 'Geschäftsführung';
    verrechnungLage.mockResolvedValueOnce({ verrechnet: true, grund: 'rechnung', rechnungen: [{ nummer: 'RE-2026-0042', zahlung: 'Offen' }] });
    const nutzer = userEvent.setup();
    zeichne('/worksheets?ansicht=alle');
    const fenster = await oeffne(/Familie Berger/);
    await nutzer.click(handlung({ name: 'Stornieren' }, fenster));
    expect(await within(fenster).findByText(/Dieser Schein ist schon verrechnet/)).toBeInTheDocument();
    expect(within(fenster).getByText(/auf der Rechnung RE-2026-0042 \(Offen\)/)).toBeInTheDocument();
    expect(verrechnungLage).toHaveBeenCalledWith('u1');
    await nutzer.type(within(fenster).getByLabelText(/Grund/), 'Falsche Menge');
    await nutzer.click(handlung({ name: 'Storno bestätigen' }, fenster));
    expect(await waitFor(() => handlung({ name: 'Ersatzschein anlegen' }))).toBeInTheDocument();
  });

  it('P4: die Projektleitung ohne Freigabe erfährt, DASS verrechnet ist — ohne Nummer', async () => {
    authWert.user.role = 'Projektleiter';
    verrechnungLage.mockResolvedValueOnce({ verrechnet: true, grund: 'rechnung', rechnungen: null });
    const nutzer = userEvent.setup();
    zeichne();
    const fenster = await oeffne(/Familie Berger/);
    await nutzer.click(handlung({ name: 'Stornieren' }, fenster));
    expect(await within(fenster).findByText(/steht auf einer gültigen Rechnung/)).toBeInTheDocument();
  });

  it('P4, bleibt gleich: ein nicht verrechneter Schein bekommt keinen Hinweis', async () => {
    authWert.user.role = 'Geschäftsführung';
    const nutzer = userEvent.setup();
    zeichne('/worksheets?ansicht=alle');
    const fenster = await oeffne(/Familie Berger/);
    await nutzer.click(handlung({ name: 'Stornieren' }, fenster));
    await waitFor(() => expect(within(fenster).queryByText(/Verrechnung wird geprüft/)).toBeNull());
    expect(within(fenster).queryByText(/schon verrechnet/)).toBeNull();
  });

  /*
    K4, ENTSCHEIDUNG 18.10.2026: Die Projektleitung darf stornieren, sieht
    aber keine Rechnungen — ihr „Offen“ hat nur Entwürfe. Sie beginnt
    deshalb bei „Alle“: Zeile → „Stornieren“, ein Schritt wie vor dem Umbau.
  */
  it('lässt die Projektleitung bei „Alle“ beginnen — Stornieren ist eine Zeile entfernt', async () => {
    authWert.user.role = 'Projektleiter';
    const nutzer = userEvent.setup();
    zeichne();
    expect(await waitFor(() => handlung({ name: 'Alle' }))).toHaveAttribute('aria-pressed', 'true');
    const fenster = await oeffne(/Familie Berger/);
    await nutzer.click(handlung({ name: 'Stornieren' }, fenster));
    expect(handlung({ name: 'Storno bestätigen' }, fenster)).toBeInTheDocument();
    // Die Entwürfe stehen in „Alle“ mit dabei.
    expect(screen.getByText(/Familie Huber/)).toBeInTheDocument();
    // Ohne Rechnungsrecht fragt die Liste auch hier nicht nach der Verrechnung.
    expect(verrechnungGeholt).not.toHaveBeenCalled();
  });

  it.each([
    ['Geschäftsführung', 'darf stornieren, hat aber „Nicht verrechnet“ unter „Offen“'],
    ['Buchhaltung', 'hat „Nicht verrechnet“ unter „Offen“'],
    ['Verwaltung', 'darf nicht stornieren'],
    ['Mitarbeiter', 'darf nicht stornieren'],
  ] as [Role, string][])('Gegenprobe: %s beginnt weiter bei „Offen“ (%s)', async (rolle) => {
    authWert.user.role = rolle;
    zeichne();
    expect(await waitFor(() => handlung({ name: 'Offen' }))).toHaveAttribute('aria-pressed', 'true');
  });

  it('Gegenprobe: eine Ansicht in der Adresse gilt auch für die Projektleitung', async () => {
    authWert.user.role = 'Projektleiter';
    zeichne('/worksheets?ansicht=offen');
    expect(await waitFor(() => handlung({ name: 'Offen' }))).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/Familie Berger/)).not.toBeInTheDocument();
  });

  it('bietet den Storno dem Monteur nicht an', async () => {
    zeichne('/worksheets?ansicht=alle');
    const fenster = await oeffne(/Familie Berger/);
    expect(handlung({ name: 'PDF laden' }, fenster)).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'Stornieren' })).not.toBeInTheDocument();
  });
});

/**
 * NOCH NICHT GESENDET (E49, 05.11.2026). Ohne Empfang gespeicherte oder
 * unterschriebene Scheine kennt der Server noch nicht. Stünden sie nirgends,
 * legte der Monteur denselben Schein ein zweites Mal an. Gegenprobe: mit der
 * Liste von `main` fehlt der Abschnitt.
 */
describe('Noch nicht gesendet (E49)', () => {
  it('zeigt wartende Scheine; der Entwurf öffnet, der unterschriebene wartet nur', async () => {
    wartendeScheine.mockResolvedValue([
      {
        id: 'w1', dateien: {}, unterschrieben: false, seit: 2,
        kopf: { customerName: 'Familie Keller', projectNumber: 'B-7', datum: '2026-11-05' },
      },
      {
        id: 'w2', dateien: {}, unterschrieben: true, seit: 1,
        kopf: { customerName: 'Familie Tief', projectNumber: 'B-8', datum: '2026-11-04' },
      },
    ]);
    zeichne();

    const karte = (await screen.findByRole('heading', { name: 'Noch nicht gesendet (2)' })).closest('section')!;
    const entwurfZeile = within(karte).getByRole('link', { name: /Familie Keller/ });
    expect(entwurfZeile).toHaveAttribute('href', '/worksheet?entwurf=w1');
    expect(within(karte).getByText('Familie Tief')).toBeInTheDocument();
    expect(within(karte).queryByRole('link', { name: /Familie Tief/ })).not.toBeInTheDocument();
    expect(within(karte).getAllByText(/wartet auf Netz/)).toHaveLength(2);
  });

  it('gleich geblieben: ohne Wartendes gibt es den Abschnitt nicht', async () => {
    zeichne();
    await screen.findAllByText(/Familie|Huber|Entwürfe/);
    expect(screen.queryByText(/Noch nicht gesendet/)).not.toBeInTheDocument();
  });

  it('ist ein Schein angekommen, holt die Liste den neuen Stand', async () => {
    const { listRecentWorkSheets } = await import('@/lib/db/workSheets');
    wartendeScheine.mockResolvedValueOnce([{ id: 'w1', dateien: {}, unterschrieben: true, seit: 1, kopf: { customerName: 'Familie Keller' } }]);
    zeichne();
    await screen.findByRole('heading', { name: 'Noch nicht gesendet (1)' });
    const vorher = vi.mocked(listRecentWorkSheets).mock.calls.length;

    wartendeScheine.mockResolvedValue([]);
    window.dispatchEvent(new Event('senklot:ausgangsfach'));

    await waitFor(() => expect(screen.queryByText(/Noch nicht gesendet/)).not.toBeInTheDocument());
    expect(vi.mocked(listRecentWorkSheets).mock.calls.length).toBeGreaterThan(vorher);
  });
});

/*
  NEU EINGEGANGEN (Durchsicht 15.11.2026, V9): die Startseite führt
  Projektleitung und Verwaltung mit `?filter=neu-eingegangen` hierher. Die
  Liste zeigt genau die Scheine aus `scheine_neu` — auch ältere, die nicht
  unter den geladenen stehen —, neueste zuerst, und merkt sie erst danach als
  gesehen. Gegenprobe: ohne den Filter kannte die Liste „neu eingegangen“
  nicht; die Adresse fiel auf die offene Ansicht zurück.
*/
describe('Neu eingegangen (V9)', () => {
  const neu = (id: string, kunde: string): WorkSheet & { id: string } =>
    ({ ...scheine[1], id, customerName: kunde, erstelltVonName: 'Anna Lehrling', erstelltVonUid: 'm2' }) as WorkSheet & { id: string };

  beforeEach(() => {
    authWert.user.role = 'Projektleiter';
    neuGeholt.mockReset().mockResolvedValue([]);
    gesehen.mockClear();
  });

  it('zeigt genau die neuen Scheine in der Reihenfolge der Datenbank und merkt sie danach als gesehen', async () => {
    nurInDerDatenbank = [neu('n1', 'Familie Neuhold'), neu('n2', 'Familie Frisch')];
    neuGeholt.mockResolvedValue([{ id: 'n2' }, { id: 'n1' }]);
    zeichne('/worksheets?filter=neu-eingegangen');

    expect(await screen.findByText('neu eingegangen')).toBeInTheDocument();
    const frisch = await waitFor(() => handlung({ name: /Familie Frisch/ }));
    const neuhold = handlung({ name: /Familie Neuhold/ });
    expect(frisch.compareDocumentPosition(neuhold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Der eigene Entwurf und der geladene, nicht neue Schein stehen nicht darin.
    expect(screen.queryByText(/Familie Huber/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Familie Berger/)).not.toBeInTheDocument();
    // Keine Reiter: der Filter aus der Adresse gilt allein.
    expect(screen.queryByRole('button', { name: 'Offen' })).not.toBeInTheDocument();
    await waitFor(() => expect(gesehen).toHaveBeenCalledTimes(1));
  });

  it('nichts Neues: sagt das — und merkt trotzdem', async () => {
    zeichne('/worksheets?filter=neu-eingegangen');
    expect(await screen.findByText('Seit dem letzten Ansehen ist kein Schein neu eingegangen.')).toBeInTheDocument();
    await waitFor(() => expect(gesehen).toHaveBeenCalledTimes(1));
  });

  it('nicht gekommen ist nicht „nichts Neues“ — und nichts wird als gesehen gemerkt', async () => {
    neuGeholt.mockRejectedValue(new Error('Netz weg'));
    zeichne('/worksheets?filter=neu-eingegangen');
    expect(await screen.findByText('Die neu eingegangenen Scheine konnten nicht geladen werden. Bitte die Seite neu laden.'))
      .toBeInTheDocument();
    expect(screen.queryByText(/kein Schein neu eingegangen/)).not.toBeInTheDocument();
    expect(gesehen).not.toHaveBeenCalled();
  });

  it('bleibt gleich: ohne den Filter fragt die Liste nicht nach Neuem und merkt nichts', async () => {
    zeichne();
    await screen.findByText(/Familie Huber/);
    expect(neuGeholt).not.toHaveBeenCalled();
    expect(gesehen).not.toHaveBeenCalled();
  });
});

/*
  M3/F10 (16.11.2026): VERBRAUCH AM SCHEIN BUCHT DAS LAGER. Nach dem
  Unterschreiben öffnet sich das Fenster des Scheins; dort steht, was er über
  das Ausgegebene hinaus trägt, mit der Wahl, woher es kam.
*/
describe('Verbrauch am Schein (M3)', () => {
  const VORSCHLAG = {
    entschieden: false,
    gebucht: [],
    zeilen: [{ materialId: 'k1', name: 'Pressfitting 15', einheit: 'Stk', aufSchein: 6, vorschlag: 2 }],
    orte: [{ id: 'bus', name: 'W-123 (Max)' }],
  };

  it('bietet die Differenz an — der Monteur bucht aus seinem Fahrzeug, vorgewählt', async () => {
    verbrauchVorschlag.mockResolvedValue(VORSCHLAG);
    verbrauchBuchen.mockClear();
    geladen = [scheine[1]];
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    expect(await within(fenster).findByText(/auf dem Schein 6 Stk · nicht ausgegeben 2 Stk/)).toBeInTheDocument();
    expect(within(fenster).getByRole('combobox', { name: 'Woher kam Pressfitting 15?' })).toHaveValue('bus');
    await userEvent.click(handlung({ name: 'Abbuchen' }, fenster));
    await waitFor(() => expect(verbrauchBuchen).toHaveBeenCalledWith(scheine[1].id, [{ materialId: 'k1', menge: 2, ortId: 'bus' }]));
    verbrauchVorschlag.mockResolvedValue(null);
  });

  it('„Nichts abbuchen“ entscheidet ohne Buchung; „nicht abbuchen“ je Zeile lässt die Zeile weg', async () => {
    verbrauchVorschlag.mockResolvedValue(VORSCHLAG);
    verbrauchBuchen.mockClear();
    geladen = [scheine[1]];
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    await within(fenster).findByText(/nicht ausgegeben 2 Stk/);
    await userEvent.selectOptions(within(fenster).getByRole('combobox', { name: 'Woher kam Pressfitting 15?' }), 'nicht');
    await userEvent.click(handlung({ name: 'Abbuchen' }, fenster));
    await waitFor(() => expect(verbrauchBuchen).toHaveBeenCalledWith(scheine[1].id, []));
    verbrauchVorschlag.mockResolvedValue(null);
  });

  it('nach der Entscheidung steht, was abgebucht wurde', async () => {
    verbrauchVorschlag.mockResolvedValue({ ...VORSCHLAG, entschieden: true, zeilen: [], gebucht: [{ materialId: 'k1', name: 'Pressfitting 15', einheit: 'Stk', ort: 'Hauptlager', menge: 2 }] });
    geladen = [scheine[1]];
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    expect(await within(fenster).findByText('Vom Lager abgebucht')).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'Abbuchen' })).toBeNull();
    verbrauchVorschlag.mockResolvedValue(null);
  });

  it('Gleichbleiben: nichts über das Ausgegebene hinaus — kein Abschnitt, kein Knopf', async () => {
    verbrauchVorschlag.mockResolvedValue({ ...VORSCHLAG, zeilen: [] });
    geladen = [scheine[1]];
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    await waitFor(() => expect(verbrauchVorschlag).toHaveBeenCalled());
    expect(within(fenster).queryByText(/Nicht über eine Anforderung gekommen/)).toBeNull();
    verbrauchVorschlag.mockResolvedValue(null);
  });
});

/*
  M-6 UND GRENZE 37 (Paket 25). Wer das Fenster nach dem Unterschreiben schloss
  oder ohne Netz unterschrieb, wurde an die Frage nach dem Verbrauch nie mehr
  erinnert; war der Ort falsch gewählt, blieb nur die Inventur. Gegenprobe: ohne
  `VerbrauchOffen.tsx` fällt `?filter=verbrauch-offen` auf die ganze Liste
  zurück, und das Fenster kennt kein „Buchung zurücknehmen“.
*/
describe('Verbrauch offen (M-6)', () => {
  const offenerVerbrauch = (id: string, kunde: string): VerbrauchOffenSchein => ({
    id, kunde, baustelle: 'B-002', datum: '2026-11-30', ersteller: 'Max Mustermann',
    artikel: [{ name: 'Pressfitting 15', einheit: 'Stk', menge: 2 }],
  });

  it('erinnert den Monteur über der Liste und führt zu den offenen', async () => {
    verbrauchOffenListe = [offenerVerbrauch('u1', 'Familie Berger'), offenerVerbrauch('u9', 'Familie Steiner')];
    zeichne();
    expect(await screen.findByText('Bei 2 Scheinen')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Klären' }));
    expect(await screen.findByRole('button', { name: /Familie Steiner/ })).toBeInTheDocument();
    expect(screen.getAllByText('Pressfitting 15')).toHaveLength(2);
    // Die ganze Liste ist nicht mit dabei.
    expect(screen.queryByText(/Familie Huber/)).toBeNull();
  });

  it('ein Tipp öffnet den Schein mit der Frage; nach der Entscheidung ist er weg', async () => {
    verbrauchOffenListe = [offenerVerbrauch('u1', 'Familie Berger')];
    verbrauchVorschlag.mockResolvedValue({
      entschieden: false, gebucht: [], orte: [],
      zeilen: [{ materialId: 'k1', name: 'Pressfitting 15', einheit: 'Stk', aufSchein: 2, vorschlag: 2 }],
    });
    zeichne('/worksheets?filter=verbrauch-offen');
    const fenster = await oeffne(/Familie Berger/);
    await within(fenster).findByText(/nicht ausgegeben 2 Stk/);
    verbrauchOffenListe = [];
    await userEvent.click(handlung({ name: 'Nichts abbuchen' }, fenster));
    expect(await screen.findByText('Bei allen Scheinen ist der Verbrauch entschieden.')).toBeInTheDocument();
    verbrauchVorschlag.mockResolvedValue(null);
  });

  it('ohne Netz unterschrieben: sobald der Schein angekommen ist, wird neu gefragt', async () => {
    wartendeScheine.mockResolvedValue([{ id: 'u1', unterschrieben: true } as VorgemerkterSchein]);
    zeichne();
    await screen.findByText(/Noch nicht gesendet/);
    expect(screen.queryByText('Klären')).toBeNull();
    verbrauchOffenListe = [offenerVerbrauch('u1', 'Familie Berger')];
    wartendeScheine.mockResolvedValue([]);
    act(() => { window.dispatchEvent(new Event(FACH_GELEERT)); });
    expect(await screen.findByText('Bei einem Schein')).toBeInTheDocument();
  });

  it('bleibt gleich: nichts offen, keine Zeile — und ohne das Material-Modul keine Frage', async () => {
    zeichne();
    await screen.findByText(/Familie Huber/);
    await waitFor(() => expect(verbrauchOffen).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Klären')).toBeNull();
    verbrauchOffen.mockClear();
    authWert.company = { id: 'perl', name: 'Perl Installationen', modules: { material: false } };
    zeichne('/worksheets?filter=verbrauch-offen');
    await screen.findAllByText(/Familie Huber/);
    expect(verbrauchOffen).not.toHaveBeenCalled();
  });

  it('kommt keine Antwort, steht die Liste trotzdem', async () => {
    verbrauchOffen.mockRejectedValueOnce(new Error('Could not find the function'));
    zeichne();
    await screen.findByText(/Familie Huber/);
    expect(screen.queryByText(/Could not find/)).toBeNull();
  });
});

describe('Buchung am Schein zurücknehmen (Grenze 37)', () => {
  const GEBUCHT = {
    entschieden: true, zeilen: [], orte: [], gesperrt: null as string | null | undefined,
    gebucht: [{ materialId: 'k1', name: 'Pressfitting 15', einheit: 'Stk', ort: 'Fahrzeug W-1', menge: 2 }],
  };
  async function fensterMit(stand: unknown) {
    verbrauchVorschlag.mockResolvedValue(stand);
    geladen = [scheine[1]];
    zeichne();
    await alle();
    return oeffne(/Familie Berger/);
  }
  afterEach(() => { verbrauchVorschlag.mockResolvedValue(null); });

  it('nennt vor der Bestätigung, was wohin zurückkommt', async () => {
    const fenster = await fensterMit(GEBUCHT);
    await userEvent.click(await within(fenster).findByRole('button', { name: 'Buchung zurücknehmen …' }));
    const frage = await screen.findByRole('dialog', { name: 'Buchung zurücknehmen?' }).catch(() => screen.findByRole('alertdialog'));
    expect(within(frage).getByText('Fahrzeug W-1')).toBeInTheDocument();
    expect(verbrauchZurueck).not.toHaveBeenCalled();
    await userEvent.click(within(frage).getByRole('button', { name: 'Zurücknehmen' }));
    await waitFor(() => expect(verbrauchZurueck).toHaveBeenCalledWith('u1'));
  });

  it('auch „nichts abgebucht“ lässt sich neu entscheiden', async () => {
    const fenster = await fensterMit({ ...GEBUCHT, gebucht: [] });
    expect(await within(fenster).findByText('Nichts vom Lager abgebucht')).toBeInTheDocument();
    expect(within(fenster).getByRole('button', { name: 'Doch abbuchen …' })).toBeInTheDocument();
  });

  it('bleibt gleich: gesperrt oder von einer älteren Datenbank — nur, was abgebucht wurde', async () => {
    const fenster = await fensterMit({ ...GEBUCHT, gesperrt: 'Der Schein ist schon verrechnet — den Bestand berichtigt die Inventur' });
    expect(await within(fenster).findByText('Pressfitting 15')).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: /zurücknehmen/ })).toBeNull();
  });

  it('bleibt gleich: „nichts abgebucht“ ohne Zurücknehmen zeigt keinen Abschnitt', async () => {
    const fenster = await fensterMit({ ...GEBUCHT, gebucht: [], gesperrt: undefined });
    await waitFor(() => expect(verbrauchVorschlag).toHaveBeenCalled());
    expect(within(fenster).queryByText('Nichts vom Lager abgebucht')).toBeNull();
  });
});

/* Paket 18 der Durchsicht vom 23.11.2026 (25.12.2026). */
describe('Zeile und Fenster des Scheins', () => {
  const breite = (schreibtisch: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({
    matches: schreibtisch && q.includes('min-width'), media: q, addEventListener: () => {}, removeEventListener: () => {},
  }));
  afterEach(() => vi.unstubAllGlobals());

  it('nennt im Fenster jeden Wert beim Namen statt als Kette (D1-P14)', async () => {
    zeichne();
    const fenster = await oeffne(/Familie Huber/);
    const wert = (wort: string) => within(fenster).getByText(wort, { selector: 'dt' }).nextElementSibling?.textContent;
    expect([wert('Datum'), wert('Abrechnung'), wert('Baustelle'), wert('Stunden')]).toEqual(['04.09.2026', 'Regie', 'B-001', '00:00 Std']);
  });

  it('am Entwurf steht keine Prüfsumme — er hat keine (D1-T15)', async () => {
    zeichne();
    const fenster = await oeffne(/Familie Huber/);
    expect(within(fenster).getByText('Entwurf')).toBeInTheDocument();
    expect(within(fenster).queryByText('Prüfsumme')).toBeNull();
    expect(within(fenster).queryByText('Entsteht mit der Unterschrift.')).toBeNull();
  });

  it('bleibt gleich: am unterschriebenen Schein sagt sie, dass sie noch berechnet wird', async () => {
    zeichne();
    await alle();
    const fenster = await oeffne(/Familie Berger/);
    expect(within(fenster).getByText('Prüfsumme')).toBeInTheDocument();
    expect(within(fenster).getByText(/Wird berechnet/)).toBeInTheDocument();
  });

  it('jede Zeile trägt den Pfeil, der Schritt bleibt daneben — ein Tipp wie bisher (D2-A8)', async () => {
    zeichne();
    const zeile = (await screen.findByRole('button', { name: /Familie Huber/ })).closest('li') as HTMLElement;
    expect(zeile.querySelector('.zeile-pfeil')).not.toBeNull();
    expect(within(zeile).getByRole('link', { name: 'Weiterbearbeiten' })).toHaveAttribute('href', '/worksheet?entwurf=e1');
  });

  it('am Schreibtisch steht das Datum als Spalte vor der Dauer (D2-P4)', async () => {
    breite(true);
    zeichne();
    const zeile = (await screen.findByRole('button', { name: /Familie Huber/ })).closest('li') as HTMLElement;
    expect(zeile.querySelector('.zeile-wert')).toHaveTextContent('04.09.2026 00:00 Std');
    expect(zeile.querySelector('.zeile-meta')).toHaveTextContent(/^Regie$/);
  });

  it('bleibt gleich: am Handy steht es vorn in der Begleitzeile', async () => {
    breite(false);
    zeichne();
    const zeile = (await screen.findByRole('button', { name: /Familie Huber/ })).closest('li') as HTMLElement;
    expect(zeile.querySelector('.zeile-meta')).toHaveTextContent('04.09.2026 · Regie');
    expect(zeile.querySelector('.zeile-wert')).toHaveTextContent(/^00:00 Std$/);
  });

  it('unter „Alle“ führt ein Verweis zum Papierkorb — wer ihn öffnen darf (D2-C14)', async () => {
    authWert.user.role = 'Projektleiter';
    zeichne();
    await alle();
    expect(await screen.findByRole('link', { name: 'Papierkorb' })).toHaveAttribute('href', '/settings/papierkorb');
  });

  it('bleibt gleich: der Monteur sieht keinen Verweis auf eine Seite, die ihm verschlossen ist', async () => {
    zeichne();
    await alle();
    await screen.findByText(/Familie Berger/);
    expect(screen.queryByRole('link', { name: 'Papierkorb' })).toBeNull();
  });

  it('lädt die Liste nicht, steht der Satz der Stelle da und nicht die Meldung der Datenbank', async () => {
    vi.mocked(listRecentWorkSheets).mockRejectedValueOnce(new Error('canceling statement due to statement timeout'));
    zeichne();
    expect(await screen.findByText(/Die Handwerksscheine konnten nicht geladen werden/)).toBeInTheDocument();
    expect(screen.queryByText(/statement timeout/)).toBeNull();
  });
});
