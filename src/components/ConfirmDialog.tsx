import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Button from './Button';
import Hinweiszeile from './Hinweiszeile';
import { istOben, useFokusFalle } from './fokusFalle';
import { useHintergrundSperre } from './hintergrundSperre';
import { ImFenster } from './imFenster';
import { grundAus } from '@/lib/fehlerGrund';
import { useBeimSchliessen, useOverlayAnwesenheit } from '@/lib/useOverlayAnwesenheit';

/**
 * Modaler Bestätigungsdialog für nicht-triviale/destruktive Aktionen
 * (z. B. Löschen). Schließt mit Escape, Fokus liegt auf der Abbrechen-Aktion.
 *
 * `onConfirm` darf asynchron sein: der Dialog wartet darauf, zeigt solange
 * einen Ladezustand und BLEIBT bei einem Fehler offen samt Meldung. Vorher
 * war der Rückgabewert `void` — eine fehlgeschlagene Löschung oder ein
 * misslungener Storno verschwand kommentarlos, und der Nutzer klickte erneut.
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Löschen',
  /**
   * Rot ist die Ausnahme, nicht die Regel. Eine Bestellung abzuschließen ist
   * ein normaler Arbeitsschritt — steht dort ein roter Knopf, gewöhnt sich
   * der Nutzer an Rot und übersieht es beim echten Löschen.
   */
  confirmTone = 'danger',
  onConfirm,
  onCancel,
  nurSchliessen = false,
  gesperrt = false,
  mitEnter = false,
  children,
}: {
  open: boolean;
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  confirmTone?: 'danger' | 'primary';
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  /**
   * Ein Dialog, der nur etwas zeigt (etwa das Bewegungsprotokoll): ein
   * einziger Knopf „Schließen“. Mit „Abbrechen“ daneben fragte man sich, was
   * es abzubrechen gäbe (Runde 3, G20). Er ruft `onCancel`.
   */
  nurSchliessen?: boolean;
  /**
   * Die Aktion geht gerade nicht (Testbericht Runde 7, R7-G2: eine
   * Teilrechnung, die eine Schlussrechnung abzieht, lässt sich nicht
   * stornieren). Der Knopf steht gesperrt da; den Grund nennt der Dialog.
   */
  gesperrt?: boolean;
  /**
   * Enter in einem Eingabefeld bestätigt (D3-C11, Durchsicht 23.11.2026) —
   * nur für Dialoge, deren Felder genau diese eine Aktion füllen.
   */
  mitEnter?: boolean;
  /** Zusätzliche Eingaben, z. B. ein Grund für die Aktion. */
  children?: ReactNode;
}) {
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const bestaetigtLaeuft = useRef(false);
  const { sichtbar, phase } = useOverlayAnwesenheit(open);
  // Der Satz des Aufrufers, kein Fehlertext — deshalb unter eigenem Namen.
  const { message: satz, ...gezeigt } = useBeimSchliessen(open, { title, message, children, confirmLabel, nurSchliessen });
  // Tab bleibt im Dialog (Prüflauf 25.09.2026, P4-05). Den Fokus setzt
  // weiterhin `autoFocus` auf „Abbrechen".
  useFokusFalle(dialog, sichtbar);
  // Die Seite dahinter steht still, solange die Rückfrage offen ist.
  useHintergrundSperre(sichtbar);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  /*
    WÄHREND DIE AKTION LÄUFT, SCHLIESST NICHTS. Escape und ein Tipp daneben
    riefen `onCancel` auch mitten im Löschen — der Dialog war weg, die Aktion
    lief weiter, und ihre Fehlermeldung hatte keinen Ort mehr (P4-05).
    „Abbrechen" ist in der Zeit ohnehin gesperrt.
  */
  useEffect(() => {
    if (!open || busy) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && istOben(dialog) && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!sichtbar) return null;

  async function handleConfirm() {
    if (!open || gesperrt || bestaetigtLaeuft.current) return;
    bestaetigtLaeuft.current = true;
    setError(null);
    setBusy(true);
    try {
      await onConfirm();
    } catch (e) {
      setError(
        grundAus(e, 'Die Aktion konnte nicht ausgeführt werden.'),
      );
    } finally {
      bestaetigtLaeuft.current = false;
      setBusy(false);
    }
  }

  return (
    <div
      ref={dialog}
      className="schleier-dialog lot-overlay"
      data-phase={phase}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={busy || !open ? undefined : onCancel}
      onClickCapture={(e) => { if (!open) { e.preventDefault(); e.stopPropagation(); } }}
      onSubmitCapture={(e) => { if (!open) { e.preventDefault(); e.stopPropagation(); } }}
    >
      <div
        className="dialog"
        data-lot-inhalt=""
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="titel-karte">
          {gezeigt.title}
        </h2>
        {satz && <p className="mt-2 text-meta text-ink-muted">{satz}</p>}
        {gezeigt.children && (
          <div
            className="mt-4"
            onKeyDown={mitEnter ? (e) => {
              // Gehalten gilt Enter einmal; Auswahl und Schalter behalten ihre eigene Taste.
              if (e.key !== 'Enter' || e.repeat || e.nativeEvent.isComposing) return;
              if (!(e.target instanceof HTMLInputElement) || e.target.type === 'checkbox') return;
              e.preventDefault();
              void handleConfirm();
            } : undefined}
          >
            <ImFenster key={gezeigt.runde}>{gezeigt.children}</ImFenster>
          </div>
        )}
        {error && (
          <div className="mt-3">
            <Hinweiszeile stufe="fehl" role="alert">
              <p>{error}</p>
            </Hinweiszeile>
          </div>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {gezeigt.nurSchliessen ? (
            <Button variant="primary" onClick={onCancel} autoFocus>
              Schließen
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onCancel} disabled={busy} autoFocus>
                Abbrechen
              </Button>
              <Button variant={confirmTone} onClick={handleConfirm} loading={busy} disabled={gesperrt}>
                {gezeigt.confirmLabel}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
