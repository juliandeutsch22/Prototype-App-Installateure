import type { ReactNode } from 'react';
import type { RowMenuItem } from '@/components/RowMenu';
import { EmptyState } from '@/components/States';

/**
 * LEER, MIT DEM ERSTEN SCHRITT IM SATZ (D2-I9): „Noch kein Eingang. Neuer
 * Eingang ›“ — derselbe Weg wie im ⋯ der Akte, mit denselben Rechten. Was
 * schon als Hauptaktion im Kopf steht, steht hier nicht ein zweites Mal.
 */
export default function LeerMitSchritt({ schritte, schritt, children }: {
  /** Die Einträge im ⋯ der Akte, ohne die Hauptaktion. */
  schritte: RowMenuItem[];
  schritt: 'Neuer Eingang' | 'Neues Angebot' | 'Neue Wartung';
  children: ReactNode;
}) {
  const weg = schritte.find((s) => s.label === schritt);
  return (
    <EmptyState>
      {children}
      {weg && <>{' '}<button type="button" className="link-weiter -my-3 inline-flex min-h-touch items-center" onClick={weg.onSelect}>{schritt}</button></>}
    </EmptyState>
  );
}
