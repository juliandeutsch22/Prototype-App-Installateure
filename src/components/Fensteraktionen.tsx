import type { ReactElement, ReactNode } from 'react';
import RowMenu, { type RowMenuItem } from './RowMenu';

/**
 * DIE KNÖPFE EINES FENSTERS (U4, Durchsicht 15.11.2026): eine gefüllte
 * Hauptaktion, höchstens eine zweite, alles Weitere im ⋯.
 *
 * Vorher standen in Fenstern bis zu fünf Knöpfe gleich laut in drei Zeilen
 * (Rechnung: Zahlung, Mahnen, PDF, Per Mail, Stornieren) oder drei gleich
 * gerahmte nebeneinander (Schein-Entwurf: PDF · Verwerfen · Weiterbearbeiten)
 * mit „Löschen“ darunter. Was der nächste Schritt ist, sagte keiner.
 *
 * - `haupt`: der eine gefüllte Knopf, rechts — am Handy dort, wo der Daumen ist.
 * - `zweit`: höchstens eine Nebenhandlung, gerahmt, links daneben.
 * - `weitere`: alles Übrige im ⋯ ganz links. UNUMKEHRBARES STEHT IMMER DORT
 *   (`danger`), nie als Knopf neben dem nächsten Schritt — ein Fehlgriff auf
 *   „Löschen“ statt „Weiterbearbeiten“ kostet einen Beleg.
 *
 * `fest`: DER FUSS EINES FENSTERS (D1-B3, D4-B8, Durchsicht 23.11.2026).
 * Fenster hatten vier Formen von Füßen — gestreckt, kompakt, mit und ohne
 * „Abbrechen“, klebend oder unter dem Rand. Mit `fest` klebt die Reihe am
 * unteren Rand des Fensters: der Nebenweg („Abbrechen“, „Ganzen Tag
 * ansehen“) ist `zweit` und steht links, die Hauptaktion kompakt rechts; über
 * die ganze Breite geht am Handy nur ein Abschluss, der allein steht. Als
 * Letztes im Fenster setzen. Ohne `fest` steht die Reihe an ihrer Stelle im
 * Inhalt (Rechnung: direkt am Beleg).
 *
 * Kein Ersatz für die `Speicherleiste` (U1, Muster 3): die erscheint erst bei
 * einer Änderung und sagt den Stand.
 *
 * Die Wächter in `tests/unit/bedienregeln.test.ts` halten die Regel auch an
 * Stellen, die diesen Baustein (noch) nicht nehmen: keine Knopfreihe mit mehr
 * als zwei Knöpfen, mehr als einer Hauptaktion oder einem Gefahrknopf.
 */
export default function Fensteraktionen({ haupt, zweit, weitere = [], about, fest = false, hinweis }: {
  haupt?: ReactElement | false | null;
  zweit?: ReactElement | false | null;
  weitere?: RowMenuItem[];
  /** Wessen Aktionen — für die Vorlesehilfe des ⋯ („Rechnung RE-2026-0012“). */
  about: string;
  /** Klebt als Fuß am unteren Rand des Fensters. */
  fest?: boolean;
  /**
   * Was vor dem Abschluss zu lesen ist (warum der Knopf gesperrt ist, was
   * beim Speichern schiefging) — steht über den Knöpfen und klebt mit ihnen.
   */
  hinweis?: ReactNode;
}) {
  if (!haupt && !zweit && weitere.length === 0) return null;
  const allein = !!haupt && !zweit && weitere.length === 0;
  return (
    <div className={`fuss-aktionen fensteraktionen${fest ? ` fensterfuss${allein ? ' fensterfuss-allein' : ''}` : ''}`}>
      {hinweis && <div className="fensteraktionen-hinweis">{hinweis}</div>}
      {weitere.length > 0 && <span className="fensteraktionen-mehr"><RowMenu about={about} items={weitere} /></span>}
      {zweit || null}
      {haupt || null}
    </div>
  );
}
