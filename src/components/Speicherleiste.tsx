import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import Aktionsleiste from './Aktionsleiste';
import Button from './Button';

/**
 * WELCHES BLATT ZULETZT GEÄNDERT WURDE (D4-B1). Auf „Personal“ steht je
 * Blatt eine Leiste; am Handy klebten zwei übereinander stehende Blätter
 * beide an, und man las „Nicht gespeicherte Änderungen“ zum falschen. Jetzt
 * klebt nur die Leiste des Blatts, in dem zuletzt etwas geändert wurde; die
 * andere steht am Ende ihres Blatts und wartet dort.
 *
 * Eine Reihenfolge, kein einzelner Wert: ist das letzte gespeichert, klebt
 * wieder die davor. Außerhalb von React, weil die Leisten nichts verbindet —
 * jede Karte hat ihren eigenen Stand.
 */
let geaenderte: readonly symbol[] = [];
const hoerer = new Set<() => void>();
function setzeGeaenderte(neu: readonly symbol[]) {
  geaenderte = neu;
  hoerer.forEach((h) => h());
}
const hoeren = (h: () => void) => { hoerer.add(h); return () => void hoerer.delete(h); };

/** Meldet das Blatt um `anker` als geändert, solange `offen`; `true`, wenn seither ein anderes geändert wurde. */
function useWartetHinten(offen: boolean) {
  const ich = useRef<symbol>();
  ich.current ??= Symbol('blatt');
  const anker = useRef<HTMLSpanElement>(null);
  const hinten = useSyncExternalStore(hoeren, () => geaenderte.length > 0 && geaenderte[geaenderte.length - 1] !== ich.current);
  useEffect(() => {
    const kennung = ich.current;
    if (!offen || !kennung) return;
    const nachVorn = () => { if (geaenderte[geaenderte.length - 1] !== kennung) setzeGeaenderte([...geaenderte.filter((k) => k !== kennung), kennung]); };
    nachVorn();
    // Auch die zweite Änderung in einem Blatt zählt: Tippen meldet `input`, ein Schalter nur seinen Klick.
    const blatt = anker.current?.closest('.karte, form, [role="dialog"]');
    blatt?.addEventListener('input', nachVorn);
    blatt?.addEventListener('click', nachVorn);
    return () => {
      blatt?.removeEventListener('input', nachVorn);
      blatt?.removeEventListener('click', nachVorn);
      setzeGeaenderte(geaenderte.filter((k) => k !== kennung));
    };
  }, [offen]);
  return { anker, hinten };
}

/**
 * DIE SPEICHERLEISTE — Muster 3 der Hauptaktion (U1, Durchsicht 15.11.2026):
 * jedes Formular und jede Einstellung speichert über diese eine Leiste.
 *
 * Vorher stand „Speichern“ an fünf verschiedenen Stellen: im Fluss am Ende
 * einer Karte („Sätze speichern“), als klebende Leiste mit Statuszeile
 * (Firmendaten), als Balken, der erst bei einer Änderung kam (Benutzerakte).
 * Wer eine Einstellung ändert, sucht den Knopf jedes Mal neu — und am Handy
 * lag er oft eine Bildschirmhöhe tiefer.
 *
 * Jetzt überall gleich:
 * - ERST BEI EINER ÄNDERUNG. Ohne Änderung gibt es nichts zu speichern; ein
 *   gesperrter Knopf, der immer dasteht, ist eine Frage ohne Antwort. Die
 *   Leiste bleibt während des Speicherns stehen („Speichert …“) und danach,
 *   wenn die Seite es bestätigt (`gespeichert`, `useSpeicherstand`), mit
 *   „Gespeichert“ — derselbe Knopf in derselben Breite (E72, Premium). Die
 *   nächste Änderung macht daraus wieder „Speichern“.
 * - KLEBEND am Handy und am Tablet, über der unteren Navigation
 *   (`Aktionsleiste`), in einem Blatt oder Fenster in jeder Breite an dessen
 *   unterem Rand — der Daumen erreicht sie, egal wie weit oben geändert
 *   wurde. Auf der Seite am Schreibtisch steht sie still unter dem Formular.
 *   Sind mehrere Blätter geändert, klebt nur die des zuletzt geänderten.
 * - „Verwerfen“ links, „Speichern“ rechts, darüber ein Satz zum Stand.
 *
 * Ohne `onSpeichern` ist „Speichern“ der Absendeknopf des Formulars, in dem
 * die Leiste steht — Enter im Feld speichert wie bisher.
 */
export default function Speicherleiste({
  geaendert,
  speichert = false,
  onVerwerfen,
  onSpeichern,
  speichernText = 'Speichern',
  gesperrt = false,
  speichernGesperrt = false,
  gespeichert = false,
  stand,
}: {
  /** Weicht die Eingabe vom gespeicherten Stand ab? Nur dann steht die Leiste da. */
  geaendert: boolean;
  speichert?: boolean;
  /** Zurück auf den gespeicherten Stand. */
  onVerwerfen: () => void;
  /** Ohne Angabe: Absendeknopf (`type="submit"`) des umgebenden Formulars. */
  onSpeichern?: () => void;
  /** Wenn der Name der Sache dazugehört („Kontenrahmen speichern“). */
  speichernText?: string;
  /** Speichern und Verwerfen gehen gerade nicht (etwa: ein Logo lädt noch hoch); den Grund nennt die Seite. */
  gesperrt?: boolean;
  /** Nur das Speichern wartet, etwa auf „Inzwischen geändert — übernehmen?“ (E-F14); Verwerfen geht. */
  speichernGesperrt?: boolean;
  /** Das Speichern ist bestätigt und seither nichts geändert (`useSpeicherstand`). */
  gespeichert?: boolean;
  /** Ein eigener Satz zum Stand statt „Nicht gespeicherte Änderungen“. */
  stand?: ReactNode;
}) {
  const { anker, hinten } = useWartetHinten(geaendert || speichert);
  if (!geaendert && !speichert && !gespeichert) return null;
  const fertig = gespeichert && !geaendert && !speichert;
  return (
    <Aktionsleiste
      // B4 (Paket 10b): nach dem bestätigten Speichern zieht sich die Leiste zurück — in jedem Formular.
      ruht={fertig}
      steht={hinten}
      summe={{
        name: <span ref={anker} role="status" className="lot-speicherstand">{speichert ? 'Änderungen werden gespeichert …' : stand ?? (fertig ? 'Gespeichert' : 'Nicht gespeicherte Änderungen')}</span>,
        wert: null,
      }}
      // Der Platzhalter hält die Spalte, damit „Gespeichert“ nicht in der Breite springt.
      links={fertig ? <span className="lot-speicherplatz" aria-hidden="true" /> : <Button type="button" variant="ghost" onClick={onVerwerfen} disabled={speichert || gesperrt}>Verwerfen</Button>}
      rechts={
        <Button
          type={onSpeichern ? 'button' : 'submit'}
          onClick={onSpeichern}
          loading={speichert}
          gespeichert={fertig}
          disabled={gesperrt || speichernGesperrt || fertig}
          data-speicherleiste=""
        >
          {speichert ? 'Speichert …' : fertig ? 'Gespeichert' : speichernText}
        </Button>
      }
    />
  );
}
