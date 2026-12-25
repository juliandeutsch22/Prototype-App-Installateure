import { Children, isValidElement, type ReactNode } from 'react';

/** Der sichtbare Text eines Bausteins (Knopf mit Beschriftung) — ohne ihn zu zeichnen. */
function textVon(knoten: ReactNode): string {
  if (typeof knoten === 'string' || typeof knoten === 'number') return String(knoten);
  if (Array.isArray(knoten)) return knoten.map(textVon).join('');
  if (isValidElement<{ children?: ReactNode }>(knoten)) return Children.toArray(knoten.props.children).map(textVon).join('');
  return '';
}

/**
 * Welches Symbol für die Hauptaktion stehen kann, aus ihrer Beschriftung:
 * alles, was etwas Neues anlegt, ist das Plus — „Neu …“ (Neue Rechnung,
 * Neuer Kunde), seit E95 auch „… planen“, „… anlegen“, „… erfassen“ und
 * „Antrag stellen“ („Einsatz planen“ zog sich in der Einsatzplanung nicht
 * zusammen), seit Paket 16 „Material anfordern“. Andere Aktionen („Wareneingang“, „Abweichungen buchen“,
 * „Bearbeiten“) haben kein Zeichen, das sie ohne Wort trüge — sie stehen am
 * Handy mit ihrem Wort unter dem Titel.
 */
export function aktionSymbol(aktion: ReactNode): 'plus' | null {
  const text = textVon(aktion).trim();
  return /^Neu(e|er|es)\s\S/.test(text) || /^\S.*\s(planen|anlegen|erfassen|anfordern)$/.test(text) || text === 'Antrag stellen' ? 'plus' : null;
}
