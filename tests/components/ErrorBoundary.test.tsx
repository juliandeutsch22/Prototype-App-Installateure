import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const erfasst = vi.fn();
const gemeldet = vi.fn();
vi.mock('@/lib/fehlerprotokoll', () => ({
  fehlerErfassen: (...a: unknown[]) => erfasst(...a),
  problemMelden: (...a: unknown[]) => gemeldet(...a),
  meldendeOhneMail: async () => false,
}));

import ErrorBoundary, { istNachladeFehler } from '@/app/ErrorBoundary';

/**
 * Die Fehlergrenze nach einem Deploy.
 *
 * Seit dem Code-Splitting lädt jede Ansicht erst beim Öffnen nach. Kommt
 * dazwischen ein Deploy, zeigt die laufende Seite auf Dateinamen, die es auf
 * dem Server nicht mehr gibt — Hosting kennt nach einem Deploy nur die neuen.
 * Dann landet der Monteur hier, und „Erneut versuchen" kann ihm per
 * Konstruktion nicht helfen: React merkt sich das abgelehnte Versprechen
 * eines `lazy`-Imports und scheitert sofort wieder, ohne das Netz zu fragen.
 */

function Wirft({ fehler }: { fehler: Error }): JSX.Element {
  throw fehler;
}

/**
 * Was die Browser tatsächlich melden, wenn ein Nachladen scheitert.
 *
 * Die erste Zeile ist die aus dem Betrieb gemeldete — Safari auf dem iPhone,
 * am 02.09.2026. Sie hat die ursprüngliche Liste nicht getroffen, und genau
 * deshalb lief die Selbstheilung nicht an: der Monteur bekam die Tafel mit
 * „Erneut versuchen", dem Knopf, der hier nichts ausrichten kann.
 */
const NACHLADE_MELDUNGEN = [
  "'text/html' is not a valid JavaScript MIME type.",
  'Failed to fetch dynamically imported module: https://app.test/assets/TimeView-a1b2.js',
  "Importing a module script failed.",
  'error loading dynamically imported module',
  'Loading chunk 42 failed.',
  // Chrome und Firefox sagen dasselbe mit anderen Worten.
  'Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of "text/html".',
  'Loading module from "https://app.test/assets/x.js" was blocked because of a disallowed MIME type ("text/html").',
];

let reload: ReturnType<typeof vi.fn>;
let echteLocation: Location;

beforeEach(() => {
  // Ohne Stille auf stderr steht die Fehlermeldung von React über der
  // gesamten Ausgabe — und in einer unlesbaren Ausgabe übersieht man echte
  // Fehler (siehe tests/components/setup.ts).
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  reload = vi.fn();
  echteLocation = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...echteLocation, reload },
  });
  sessionStorage.clear();
  erfasst.mockReset();
  gemeldet.mockReset();
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: echteLocation });
  vi.restoreAllMocks();
});

describe('Nachladefehler erkennen', () => {
  it.each(NACHLADE_MELDUNGEN)('erkennt: %s', (meldung) => {
    expect(istNachladeFehler({ name: 'TypeError', message: meldung })).toBe(true);
  });

  it('haelt einen gewoehnlichen Fehler NICHT dafuer', () => {
    // Sonst lüde die App bei jedem Programmierfehler endlos neu.
    expect(
      istNachladeFehler({ name: 'TypeError', message: "Cannot read properties of undefined" }),
    ).toBe(false);
  });
});

describe('Fehlergrenze', () => {
  it('laedt bei einem Nachladefehler von selbst neu', async () => {
    /**
     * Das Laden ist seit dem Befund aus dem Betrieb ASYNCHRON: erst laesst
     * die App den Service Worker die Huelle erneuern, dann laedt sie. Ohne
     * das holte das Neuladen dieselbe alte `index.html` mit demselben
     * fehlenden Baustein — und beim zweiten Versuch griff der
     * Schleifenschutz, uebrig blieb die Fehlertafel.
     */
    render(
      <ErrorBoundary>
        <Wirft fehler={new TypeError(NACHLADE_MELDUNGEN[0])} />
      </ErrorBoundary>,
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('laedt kein zweites Mal gleich hinterher', async () => {
    /**
     * Der Schutz gegen die Schleife. Scheitert das Nachladen aus einem
     * anderen Grund — kein Netz —, brächte ein sofortiges zweites Neuladen
     * eine Seite, die sich unentwegt selbst neu startet.
     */
    render(
      <ErrorBoundary>
        <Wirft fehler={new TypeError(NACHLADE_MELDUNGEN[0])} />
      </ErrorBoundary>,
    );
    render(
      <ErrorBoundary>
        <Wirft fehler={new TypeError(NACHLADE_MELDUNGEN[0])} />
      </ErrorBoundary>,
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('laedt bei einem gewoehnlichen Fehler NICHT neu und bietet den Weg an', () => {
    render(
      <ErrorBoundary>
        <Wirft fehler={new TypeError('irgendwas anderes')} />
      </ErrorBoundary>,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('heading')).toHaveTextContent('Da ist etwas schiefgelaufen');
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
  });

  it('sagt beim Nachladefehler, was tatsaechlich hilft', () => {
    // Zweiter Versuch nach der Sperre: die Grenze zeigt ihre Tafel, und dort
    // darf nicht „Erneut versuchen" als Ausweg dastehen — der kann nicht
    // wirken.
    sessionStorage.setItem('senklot:nachladefehler', String(Date.now()));
    render(
      <ErrorBoundary>
        <Wirft fehler={new TypeError(NACHLADE_MELDUNGEN[0])} />
      </ErrorBoundary>,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText(/neue Fassung/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zur Startseite' })).toBeInTheDocument();
  });
});

/*
  WER DIE SEITE VERLÄSST, BEKOMMT KEIN NEULADEN HINTERHER (30.11.2026). Safari
  bricht beim Verlassen den laufenden Import einer Ansicht ab („Importing a
  module script failed“); das Neuladen der alten Seite schnitt dann dem
  gewollten Wechsel den Weg ab (in WebKit nachgestellt). GEGENPROBE (gesehen):
  ohne `nachladefehlerHeilen` lädt die Fehlergrenze sofort neu — der erste
  und der dritte Fall rot.
*/
describe('Ladefehler, während die Seite verlassen wird', () => {
  afterEach(() => {
    vi.useRealTimers();
    // Die Seite „kommt zurück“: der Merker des Verlassens gilt nicht für die nächsten Fälle.
    window.dispatchEvent(new Event('pageshow'));
  });

  it('die Fehlergrenze lädt nicht sofort neu — erst, wenn die Seite nach der Frist noch da ist', async () => {
    vi.useFakeTimers();
    window.dispatchEvent(new Event('beforeunload'));
    render(
      <ErrorBoundary>
        <Wirft fehler={new TypeError('Importing a module script failed.')} />
      </ErrorBoundary>,
    );
    await vi.advanceTimersByTimeAsync(2_900);
    expect(reload).not.toHaveBeenCalled();
    // Ruhiges Bild statt Alarmtafel, auch während gewartet wird.
    expect(screen.queryByText(/schiefgelaufen/i)).not.toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(200);
    vi.useRealTimers();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('bleibt gleich: ohne Verlassen lädt sie sofort neu', async () => {
    render(
      <ErrorBoundary>
        <Wirft fehler={new TypeError('Importing a module script failed.')} />
      </ErrorBoundary>,
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('auch Vites eigene Meldung (vite:preloadError) wartet, solange die Seite geht', async () => {
    const { nachladefehlerBeobachten } = await import('@/lib/nachladen');
    nachladefehlerBeobachten();
    vi.useFakeTimers();
    window.dispatchEvent(new Event('beforeunload'));
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
    await vi.advanceTimersByTimeAsync(2_900);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    vi.useRealTimers();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});

describe('Welche Fassung laeuft', () => {
  it('nennt die Fassung in den technischen Details', async () => {
    /**
     * AUS DEM BETRIEB GEMELDET: „keine deiner Aenderungen ist in der App
     * vorhanden." Der Deploy meldete Erfolg, das Telefon zeigte etwas
     * anderes — und niemand konnte nachsehen, welcher Stand dort lief.
     *
     * Ein Bildschirmfoto der Fehlertafel sagte damit nur, DASS etwas
     * schiefging, nicht auf welchem Stand. Genau daran ist die Suche
     * haengengeblieben.
     */
    render(
      <ErrorBoundary>
        <Wirft fehler={new Error('irgendein Fehler')} />
      </ErrorBoundary>,
    );
    expect(await screen.findByText(/^Fassung /)).toBeInTheDocument();
  });
});

describe('Ins Fehlerprotokoll', () => {
  it('hält einen Absturz samt Komponentenstapel fest', () => {
    const fehler = new Error('x is undefined');
    render(
      <ErrorBoundary>
        <Wirft fehler={fehler} />
      </ErrorBoundary>,
    );
    expect(erfasst).toHaveBeenCalledWith('absturz', fehler, expect.stringContaining('Wirft'));
  });

  it('bietet auf der Tafel „Problem melden“ an — und die Meldung geht ab', async () => {
    gemeldet.mockResolvedValue(undefined);
    const nutzer = userEvent.setup();
    render(
      <ErrorBoundary>
        <Wirft fehler={new Error('irgendein Fehler')} />
      </ErrorBoundary>,
    );
    await nutzer.click(screen.getByRole('button', { name: 'Problem melden' }));
    await nutzer.type(screen.getByLabelText('Was ist passiert?'), 'Beim Öffnen der Zeiterfassung');
    await nutzer.click(screen.getByRole('button', { name: 'Senden' }));
    await waitFor(() => expect(gemeldet).toHaveBeenCalledWith('Beim Öffnen der Zeiterfassung'));
  });

  it('vor der Anmeldung: festgehalten wird trotzdem, aber ohne „Problem melden“', () => {
    // Die Meldung geht an den Support des Betriebs und braucht eine
    // Anmeldung — auf der Anmeldeseite wäre es ein Knopf, der nur scheitert.
    const fehler = new Error('Anmeldeseite kaputt');
    render(
      <ErrorBoundary ohneMelden>
        <Wirft fehler={fehler} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Da ist etwas schiefgelaufen')).toBeInTheDocument();
    expect(erfasst).toHaveBeenCalledWith('absturz', fehler, expect.any(String));
    expect(screen.queryByRole('button', { name: 'Problem melden' })).toBeNull();
  });
});

describe('Ein anderer Menüpunkt beginnt ohne die Tafel (01.11.2026)', () => {
  function Seite({ pfad, kaputt }: { pfad: string; kaputt: boolean }) {
    return (
      <ErrorBoundary zuruecksetzenBei={pfad}>
        {kaputt ? <Wirft fehler={new TypeError('irgendwas anderes')} /> : <p>Seite {pfad}</p>}
      </ErrorBoundary>
    );
  }

  it('nach einem Fehler zeigt der nächste Menüpunkt seine Seite, nicht die Tafel', () => {
    const { rerender } = render(<Seite pfad="/time" kaputt />);
    expect(screen.getByRole('heading')).toHaveTextContent('Da ist etwas schiefgelaufen');
    rerender(<Seite pfad="/invoices" kaputt={false} />);
    expect(screen.getByText('Seite /invoices')).toBeInTheDocument();
  });

  it('gleich geblieben: auf derselben Adresse bleibt die Tafel stehen', () => {
    const { rerender } = render(<Seite pfad="/time" kaputt />);
    rerender(<Seite pfad="/time" kaputt={false} />);
    expect(screen.getByRole('heading')).toHaveTextContent('Da ist etwas schiefgelaufen');
  });

  it('gleich geblieben: ein laufendes Neuladen wird nicht durch den Wechsel abgebrochen', async () => {
    const { rerender } = render(
      <ErrorBoundary zuruecksetzenBei="/time">
        <Wirft fehler={new Error('Failed to fetch dynamically imported module')} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Neue Fassung wird geladen …')).toBeInTheDocument();
    rerender(
      <ErrorBoundary zuruecksetzenBei="/invoices">
        <p>Seite /invoices</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('Neue Fassung wird geladen …')).toBeInTheDocument();
  });

  it('die App reicht die Adresse an die Fehlergrenze der Seiten', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/app/App.tsx', 'utf8')).toContain('<ErrorBoundary zuruecksetzenBei={ort.pathname}>');
  });
});
