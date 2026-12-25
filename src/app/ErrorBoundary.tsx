import { Component, type ErrorInfo, type ReactNode } from 'react';
import { darfNeuLaden, istNachladeFehler, nachladefehlerHeilen } from '@/lib/nachladen';
import { huelleErneuernUndNeuLaden } from '@/lib/sw';
import { FASSUNG } from '@/lib/fassung';
import { fehlerErfassen } from '@/lib/fehlerprotokoll';
import Auskunft from '@/components/Auskunft';
import Button from '@/components/Button';
import ProblemMelden from '@/components/ProblemMelden';

interface Props {
  children: ReactNode;
  /**
   * Vor der Anmeldung: „Problem melden" geht an den Support des Betriebs und
   * braucht deshalb eine Anmeldung — dort stünde ein Knopf, der nur scheitert.
   */
  ohneMelden?: boolean;
  /**
   * Ändert sich dieser Wert (die Adresse), beginnt die Grenze von vorn.
   * Vorher blieb die Fehlertafel nach EINEM Fehler auf jedem weiteren
   * Menüpunkt stehen, bis jemand „Erneut versuchen“ fand — für den Benutzer
   * hieß das „es geht gar nichts mehr“ (01.11.2026). Ein Neuladen, das schon
   * läuft, bleibt davon unberührt.
   */
  zuruecksetzenBei?: string;
}
interface State {
  error: Error | null;
  /** Ein Neuladen ist bereits ausgelöst — dann keine Fehlertafel zeigen. */
  laedtNeu: boolean;
}

/**
 * Erkennung und Schleifenschutz liegen in `lib/nachladen.ts` — dieselbe
 * Antwort braucht auch `vite:preloadError`, das schon VOR React zuschlägt.
 * Hier weiterhin ausgeführt, weil die Tests der Fehlergrenze sie prüfen.
 */
export { istNachladeFehler } from '@/lib/nachladen';

/**
 * Fängt Render-Fehler ab. Ohne das führt ein einziger Fehler in einer
 * Komponente zur weißen Seite — auf der Baustelle wäre die App damit
 * schlicht kaputt, ohne Hinweis, was zu tun ist.
 *
 * Bewusst eine Klassenkomponente: React bietet für Fehlergrenzen bis heute
 * keinen Hook.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, laedtNeu: false };

  static getDerivedStateFromError(error: Error): State {
    // Ein Nachladefehler heilt gleich durch ein Neuladen. Bis dahin gehört
    // hier KEINE Alarmtafel hin — sie wäre eine Sekunde später ohnehin weg.
    return { error, laedtNeu: istNachladeFehler(error) };
  }

  componentDidUpdate(vorher: Props) {
    if (
      vorher.zuruecksetzenBei !== this.props.zuruecksetzenBei &&
      this.state.error &&
      !this.state.laedtNeu
    ) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unerwarteter Fehler:', error, info.componentStack);
    /*
      INS EIGENE PROTOKOLL, NICHT ZU EINEM FREMDEN DIENST — geputzt, ohne
      Inhaltsdaten (lib/fehlerprotokoll.ts). Ein Nachladefehler geht nicht
      hinein: er heilt durch Neuladen und ist nach jedem Deploy zu erwarten.
    */
    fehlerErfassen('absturz', error, info.componentStack ?? undefined);

    /**
     * EIN NACHLADEFEHLER HEILT NUR DURCH NEULADEN.
     *
     * „Erneut versuchen" hilft hier nicht, und das ist keine Meinung: React
     * merkt sich das abgelehnte Versprechen eines `lazy`-Imports. Derselbe
     * Versuch scheitert danach sofort wieder, ohne das Netz auch nur zu
     * fragen. Der Monteur tippte also auf einen Knopf, der nichts tun KANN.
     *
     * Beim Neuladen greift die neue `index.html`, die der Service Worker beim
     * Erkennen des Deploys bereits abgelegt hat — sie zeigt auf die Namen,
     * die es auf dem Server noch gibt.
     */
    if (!istNachladeFehler(error)) return;
    // Wird die Seite gerade verlassen, ist es der Abbruch durch den Browser (lib/nachladen.ts).
    nachladefehlerHeilen(() => this.nachladefehlerBehandeln());
  }

  private nachladefehlerBehandeln() {
    if (darfNeuLaden()) {
      /*
        ERST DIE HUELLE ERNEUERN, DANN LADEN. Ein sofortiges Neuladen holte
        dieselbe alte `index.html` aus dem Speicher des Workers, fand
        denselben fehlenden Baustein — und beim zweiten Versuch griff der
        Schleifenschutz. Genau so entstand die Fehlertafel, die aus dem
        Betrieb gemeldet wurde, obwohl die neue Fassung längst da war.
      */
      void huelleErneuernUndNeuLaden();
      return;
    }
    /**
     * Der Schleifenschutz hat gegriffen — es wurde eben schon einmal neu
     * geladen und es hat nicht geholfen. JETZT gehört die Tafel hin: sonst
     * stünde „wird neu geladen" für immer da, und niemand käme weiter.
     */
    this.setState({ laedtNeu: false });
  }

  render() {
    const { error, laedtNeu } = this.state;
    if (!error) return this.props.children;

    /**
     * WÄHREND DES NEULADENS EIN RUHIGES BILD, KEIN ALARM.
     *
     * Aus dem Betrieb gemeldet: „die Meldung, dass etwas nicht geladen werden
     * konnte, erscheint immer noch, wenn auch nur ganz kurz." Genau das war
     * es — die volle Fehlertafel mit „Da ist etwas schiefgelaufen" blitzte
     * auf, bevor das ausgelöste Neuladen griff. Der Vorgang ist harmlos, das
     * Bild war es nicht.
     */
    if (laedtNeu) {
      return (
        <div className="flex min-h-full items-center justify-center p-6">
          <p className="text-fliess text-ink-muted">Neue Fassung wird geladen …</p>
        </div>
      );
    }

    return (
      <Auskunft
        titel="Da ist etwas schiefgelaufen"
        text={istNachladeFehler(error)
          ? 'Die Ansicht konnte nicht nachgeladen werden — meist, weil es gerade eine neue Fassung gibt. „Zur Startseite“ holt sie. Deine gespeicherten Daten sind davon nicht betroffen.'
          : 'Die Ansicht konnte nicht geladen werden. Deine gespeicherten Daten sind davon nicht betroffen.'}
        wege={(
          <>
            {/* Neu laden statt springen: nur so holt der Browser eine neue Fassung. */}
            <Button variant="secondary" onClick={() => { window.location.href = '/'; }}>Zur Startseite</Button>
            <Button onClick={() => this.setState({ error: null })}>Erneut versuchen</Button>
          </>
        )}
      >
        {/* Hier entsteht die Frage „wem sage ich das?" — die Antwort steht daneben. */}
        {!this.props.ohneMelden && (
          <ProblemMelden
            ausloeser={(oeffnen) => (
              <button
                type="button"
                onClick={oeffnen}
                className="link min-h-touch self-start text-fliess"
              >
                Problem melden
              </button>
            )}
          />
        )}
        <details className="text-xs text-ink-muted">
          <summary className="weiteres-kopf">Technische Details</summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words">
            {error.message}
          </pre>
          {/*
            Die Fassung gehoert in JEDE Fehlermeldung. Ein Bildschirmfoto
            der Tafel sagt sonst nur, DASS etwas schiefging — nicht, auf
            welchem Stand. Genau daran ist die letzte Suche haengengeblieben.
          */}
          <p className="mt-2">Fassung {FASSUNG}</p>
        </details>
      </Auskunft>
    );
  }
}
