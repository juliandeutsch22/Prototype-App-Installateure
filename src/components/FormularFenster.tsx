import { useEffect, useState, type ReactNode } from 'react';
import BottomSheet from './BottomSheet';
import ConfirmDialog from './ConfirmDialog';
import Hinweiszeile from './Hinweiszeile';

/**
 * EIN FENSTER MIT FORMULAR SCHLIESST NIE STILL ÜBER EINER EINGABE (D2-B3,
 * E-F11, Durchsicht 23.11.2026).
 *
 * Gemessen: Escape, ✕ oder ein Tipp daneben fragte in den Akten nach, verlor
 * bei „Neuer Eingang“, „Neue Wartung“ und „Termin anlegen“ alles, und bei
 * „Neuer Kunde“ stand die Eingabe beim nächsten Öffnen wortlos wieder da.
 * Jetzt zwei Arten und nicht mehr:
 *
 * - `neu`: Schließen fragt nicht und verliert nichts. Beim nächsten Öffnen
 *   steht der Entwurf da, und die erste Zeile sagt es: „Entwurf von vorhin —
 *   verwerfen“. Den Stand hält `useFormularEntwurf`.
 * - `bearbeiten`: gibt es Änderungen, fragt das Schließen. Ein Entwurf
 *   daneben wäre ein zweiter Stand derselben Sache.
 *
 * Ein unberührtes Fenster schließt immer ohne Frage und ohne Hinweis;
 * während des Speicherns schließt keines.
 *
 * `children` als Funktion bekommt `abbrechen` für den Knopf im Fuß: beim
 * Anlegen verwirft er den Entwurf (er sagt es ja), beim Bearbeiten fragt er
 * wie das ✕. Neuladen und Verweise auf der Seite fängt weiter
 * `useUngespeichertWarnung` ab.
 */
export default function FormularFenster({ open, titel, art, geaendert, speichert = false, onSchliessen, onVerwerfen, breit, stempel, children }: {
  open: boolean;
  titel: string;
  art: 'neu' | 'bearbeiten';
  /** Weicht das Formular vom frischen bzw. gespeicherten Stand ab? */
  geaendert: boolean;
  speichert?: boolean;
  onSchliessen: () => void;
  /** Zurück auf den frischen bzw. gespeicherten Stand; schließt nicht selbst. */
  onVerwerfen: () => void;
  breit?: boolean;
  stempel?: ReactNode;
  children: ReactNode | ((abbrechen: () => void) => ReactNode);
}) {
  const [fragen, setFragen] = useState(false);
  useEffect(() => { if (!open) setFragen(false); }, [open]);

  /*
    „VON VORHIN“ IST NUR, WAS BEIM ÖFFNEN SCHON DA WAR — nicht, was man gerade
    tippt. Entschieden beim Wechsel von zu auf offen, noch im selben Zeichnen.
  */
  const [zuletztOffen, setZuletztOffen] = useState(false);
  const [vonVorhin, setVonVorhin] = useState(false);
  if (open !== zuletztOffen) {
    setZuletztOffen(open);
    setVonVorhin(open && geaendert);
  }

  function schliessen() {
    if (speichert) return;
    if (art === 'bearbeiten' && geaendert) setFragen(true);
    else onSchliessen();
  }
  function abbrechen() {
    if (speichert) return;
    if (art === 'neu') onVerwerfen();
    schliessen();
  }

  return <>
    <BottomSheet open={open} onClose={schliessen} label={titel} titel={titel} auchBreit breit={breit} stempel={stempel}>
      {art === 'neu' && vonVorhin && geaendert && (
        <div className="mb-4">
          <Hinweiszeile>
            Entwurf von vorhin —{' '}
            <button
              type="button"
              className="link -my-3.5 inline-block py-3.5 text-meta"
              aria-label="Entwurf verwerfen"
              disabled={speichert}
              onClick={(e) => {
                // Der Knopf verschwindet mit dem Entwurf: der Fokus geht ans Fenster, nicht verloren.
                e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
                onVerwerfen();
              }}
            >
              verwerfen
            </button>
          </Hinweiszeile>
        </div>
      )}
      {typeof children === 'function' ? children(abbrechen) : children}
    </BottomSheet>
    <ConfirmDialog open={open && fragen} title="Ungespeicherte Änderungen verwerfen?"
      message="Die Änderungen sind noch nicht gespeichert. Beim Verwerfen wird der gespeicherte Stand wiederhergestellt."
      confirmLabel="Verwerfen" onCancel={() => setFragen(false)} onConfirm={() => {
        onVerwerfen();
        setFragen(false);
        onSchliessen();
      }} />
  </>;
}
