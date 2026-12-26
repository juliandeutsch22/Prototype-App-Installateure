import type { ReactNode } from 'react';
import Button from './Button';
import Hinweiszeile from './Hinweiszeile';
import LotZeichnung, { type LotMotiv } from './LotZeichnung';
import ProduktMarke from './ProduktMarke';
import { LotZeichen } from './Planlinie';

/**
 * Ladezustand — sichtbar, kein stiller Abbruch. Erst nach 200 ms
 * (`laden-verzoegert`): ein schnelles Laden blitzt sonst nur kurz auf.
 */
export function LoadingState({ label = 'Wird geladen …' }: { label?: string }) {
  return (
    <div className="laden-verzoegert flex items-center justify-center gap-3 p-6 text-ink-muted" role="status">
      {/* Das Lot pendelt zweimal aus und steht dann (Planlinie B4) — statt eines Kreisels ohne Ende. */}
      <LotZeichen pendelt />
      <span>{label}</span>
    </div>
  );
}

/**
 * DER ERSTE BILDSCHIRM BEIM APP-START („Anmeldung wird geprüft …“).
 *
 * Er erscheint SOFORT, ohne die 200 ms der übrigen Ladeanzeigen: er ist das
 * Erste, was überhaupt erscheint. Verzögert zählte der Browser ihn nicht als
 * erste Anzeige, und die Seite blieb eine halbe Sekunde länger weiß (Messung
 * 17.10.2026, `docs/ui-umbau/messung-nachher.md`).
 *
 * In der Linie „Lot“ (09.11.2026): bisher stand eine kleine Zeile oben auf
 * weißem Grund. Jetzt der Zeichentisch der App (`hauptflaeche`, dasselbe
 * Raster wie danach unter dem Inhalt), mittig die Marke und darunter das
 * pendelnde Lot mit dem Text — kein Kasten, keine Karte.
 */
export function StartLaden({ label }: { label: string }) {
  return (
    <div className="hauptflaeche start-laden">
      <div className="start-laden-mitte">
        <ProduktMarke hoehe={40} className="text-accent-deep" />
        <div className="start-laden-status" role="status">
          <LotZeichen pendelt />
          <span>{label}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Ladeplatzhalter in Listenform.
 *
 * Gegenüber dem Spinner hat er zwei Vorteile: die Fläche behält die Höhe,
 * die der Inhalt gleich einnehmen wird — nichts springt beim Eintreffen —
 * und die App wirkt schneller, weil schon eine Struktur dasteht.
 *
 * Für Screenreader bleibt es EINE Statusmeldung; die grauen Balken selbst
 * sind bedeutungslos und deshalb versteckt.
 */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-busy="true" className="lade-liste">
      <span className="sr-only">Wird geladen …</span>
      <div className="divide-y divide-line" aria-hidden="true">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-4 py-3">
            <div className="min-w-0 flex-1 space-y-2">
              {/* Zwei unterschiedlich lange Balken: eine Zeile Titel, eine
                  Zeile Untertitel — so sieht jede Liste der App aus. */}
              <div className="skeleton h-4" style={{ width: `${55 + ((i * 13) % 30)}%` }} />
              <div className="skeleton h-3" style={{ width: `${30 + ((i * 17) % 25)}%` }} />
            </div>
            <div className="skeleton h-6 w-16 shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Platzhalter in der Form einer Seite: Überschrift und eine Liste.
 *
 * Steht, solange eine Ansicht beim allerersten Öffnen noch nicht da ist
 * (`Suspense` in `App.tsx`). Vorher stand dort ein Kreisel mitten auf der
 * Fläche, und beim Eintreffen sprang die ganze Seite an ihren Platz.
 */
export function SeitenPlatzhalter() {
  return (
    <div role="status" aria-busy="true" className="lade-liste">
      <span className="sr-only">Wird geladen …</span>
      <div aria-hidden="true" className="mb-6 space-y-2">
        <div className="skeleton h-3 w-16" />
        <div className="skeleton h-7 w-48" />
        <div className="skeleton h-3 w-64 max-w-full" />
      </div>
      <SkeletonList rows={6} />
    </div>
  );
}

/** Ladeplatzhalter für den Stand im Seitenkopf (`MetricRow`). */
export function SkeletonMetrics({ count = 3, zusatz = true }: { count?: number; zusatz?: boolean }) {
  return (
    // Dieselben Bausteine wie der Stand selbst — Zeile, Eintrag, Beschriftung,
    // Wert —, damit er beim Eintreffen in jeder Breite dieselbe Höhe findet.
    // Ein Platzhalter, der anders gebaut ist als sein Inhalt, lässt die Seite
    // springen — genau das, was er verhindern soll.
    <div role="status" aria-busy="true" className="lade-liste">
      <span className="sr-only">Wird geladen …</span>
      <div className="lage-zeile" aria-hidden="true">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="lage-punkt">
            <div className="lage-eintrag">
              <span className="lage-name"><span className="skeleton skeleton-text" data-muster="Beschriftung" /></span>
              <span className="lage-wert"><span className="skeleton skeleton-text" data-muster="€ 00 000,00" /></span>
              {/* Am Handy steht der Zusatz in einer eigenen Zeile — der Platzhalter hält sie frei. */}
              {zusatz && <span className="lage-zusatz"><span className="skeleton skeleton-text" data-muster="00 von 00 Tagen" /></span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Fehlerzustand: erklärt, was war und was zu tun ist. */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  // Als Hinweiszeile, nicht als roter Kasten (Designlinie „Fassung 3"): das
  // rote Symbol sagt „Fehler", der Satz sagt, was war.
  return (
    <Hinweiszeile stufe="fehl" role="alert">
      <p>
        <b>Das hat nicht geklappt</b>
      </p>
      <p className="mt-0.5">{message}</p>
      {onRetry && (
        <Button variant="secondary" groesse="klein" className="mt-2" onClick={onRetry}>
          Erneut versuchen
        </Button>
      )}
    </Hinweiszeile>
  );
}

/**
 * „Die Baustellen konnten“, aber „Die Belegschaft konnte“. Viele Ansichten
 * merken sich nur den Text; an der Aufrufstelle wurde die Mehrzahl dann
 * vergessen („Die Abwesenheiten konnte nicht …“). Die weiblichen Einzahlen sind
 * wenige und stehen hier; `teilFehlerTexte.test.ts` kennt jeden Text der App.
 */
export function inMehrzahl(was: string): boolean {
  return /^(die|deine|weitere|offene) /i.test(was) && !/^die (belegschaft|liste|anschrift|materialbereitschaft)\b/i.test(was);
}

/**
 * Ein NEBENSCHAUPLATZ ist ausgefallen — die Ansicht selbst steht noch.
 *
 * WOFÜR DAS DA IST. Viele Ansichten laden neben ihrem Hauptinhalt noch eine
 * kleine Liste: die Baustellen für ein Auswahlfeld, die Kunden, die
 * Belegschaft. Schlägt so ein Nebenladevorgang fehl, war die bisherige
 * Antwort `catch(() => undefined)` — das Auswahlfeld blieb dann einfach leer.
 * „Es gibt keine Baustellen" und „die Baustellen konnten nicht geladen
 * werden" sahen identisch aus, und genau dieser Unterschied hat schon einmal
 * als Fehler aus dem Betrieb zurückgemeldet werden müssen („leeres
 * Auswahlfeld beim Schein").
 *
 * WARUM NICHT `ErrorState`. Der ersetzt den ganzen Inhalt. Wenn die
 * Kundenliste fehlt, ist die Rechnungsliste deswegen nicht weg — sie
 * unsichtbar zu machen wäre eine größere Störung als die, die gemeldet wird.
 */
export function TeilFehler({ was, onRetry }: { was: string; onRetry?: () => void }) {
  return (
    <Hinweiszeile stufe="warn" role="alert">
      <p>
        {was[0].toUpperCase() + was.slice(1)} {inMehrzahl(was) ? 'konnten' : 'konnte'} nicht geladen werden.{' '}
        {onRetry && (
          /*
            Das Ziel bleibt 44 px hoch, nimmt der Zeile aber keine Höhe: als
            Zeilenteil zog es den Satz nach unten, das Warnzeichen stand allein
            darüber (gesehen auf /_muster, V10, 13.11.2026).
          */
          <button onClick={onRetry} className="link-hinweis -my-3 inline-flex min-h-touch items-center">
            Erneut versuchen
          </button>
        )}
      </p>
    </Hinweiszeile>
  );
}

/**
 * Leerzustand — eine Einladung zu handeln, keine leere weiße Fläche.
 *
 * OHNE KASTEN (Designlinie „Fassung 3"): ein getönter Rahmen um „Noch nichts
 * da" stand in einer Karte wie eine zweite Karte und war damit lauter als
 * der Inhalt, der sonst dort steht. Ein ruhiger, zentrierter Satz genügt.
 */
export function EmptyState({
  children,
  action,
  nebenAktion,
  titel,
  zeichnung,
  aktionImDaumen = false,
}: {
  children: ReactNode;
  /** Der nächste Schritt („Kunde anlegen“, „Suche zurücksetzen“). */
  action?: ReactNode;
  /** Ein zweiter, leiserer Weg daneben („Bestehende Baustellen übernehmen“) — auch am Handy sichtbar. */
  nebenAktion?: ReactNode;
  titel?: string;
  zeichnung?: LotMotiv;
  /**
   * Die Aktion ist die Hauptaktion der Seite und steht am Handy schon im
   * Daumenbereich (`PageHeader`). Dort zeigt der Leerzustand sie nicht noch
   * einmal; ab Tablet steht sie als nächster Schritt unter der Erklärung
   * (Konzept „Kleine Bilder. Klare nächste Schritte.“, 29.10.2026).
   */
  aktionImDaumen?: boolean;
}) {
  const schritte = action || nebenAktion;
  /*
    OHNE ZEICHNUNG EIN RUHIGER SATZ AUF DER FLUCHT DES BLATTS (V10,
    13.11.2026). Zentriert mit 24 px Luft darüber und darunter stand „Noch
    kein Einsatz geplant.“ in der Akte doppelt so hoch wie „Kein kommender
    Termin geplant.“ zwei Blätter tiefer — zwei Gestalten für dasselbe.
  */
  return (
    <div className={zeichnung ? 'lot-erstnutzung' : 'leer-satz flex flex-col items-start gap-3 py-3 text-ink-muted'}>
      {zeichnung && <LotZeichnung motiv={zeichnung} art="leer" />}
      {titel && <h2>{titel}</h2>}
      <p>{children}</p>
      {schritte && (
        <div className={aktionImDaumen && !nebenAktion ? 'lot-naechster-schritt lot-naechster-schritt-breit' : 'lot-naechster-schritt'}>
          {action && aktionImDaumen && nebenAktion ? <span className="lot-naechster-schritt-breit">{action}</span> : action}
          {nebenAktion}
        </div>
      )}
    </div>
  );
}
