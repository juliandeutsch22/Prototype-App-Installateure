import Button from './Button';
import Hinweiszeile from './Hinweiszeile';
import type { StandFrage } from '@/lib/standabgleich';

/**
 * „INZWISCHEN GEÄNDERT — ÜBERNEHMEN?“ (E-F14): dieselbe Rückfrage wie im
 * Einsatzformular, direkt am Speichern. Sie nennt, worum es geht; bis zur
 * Entscheidung ist „Speichern“ gesperrt.
 */
export default function StandRueckfrage<E>({ frage, namen, onEntscheiden }: {
  frage: StandFrage<E> | null;
  /** Wie die Angaben auf dem Formular heißen. Was fehlt oder `null` ist, geht mit einer benannten einher. */
  namen: Partial<Record<keyof E, string | null>>;
  onEntscheiden: (uebernehmen: boolean) => void;
}) {
  if (!frage) return null;
  const was = [...new Set(frage.strittig.map((f) => namen[f]).filter(Boolean))];
  return (
    <Hinweiszeile stufe="warn" role="alert">
      <p>
        <strong>Inzwischen geändert — übernehmen?</strong> Anderswo geändert, während hier bearbeitet wurde:{' '}
        {was.join(', ') || 'eine dieser Angaben'}. Wer die eigene Eingabe behält, überschreibt das beim Speichern.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => onEntscheiden(true)}>Übernehmen</Button>
        <Button type="button" variant="ghost" onClick={() => onEntscheiden(false)}>Meine Eingabe behalten</Button>
      </div>
    </Hinweiszeile>
  );
}
