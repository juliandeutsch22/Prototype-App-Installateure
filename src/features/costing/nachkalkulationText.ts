import type { Stand } from '@/components/Badge';
import { prozent } from '@/lib/menge';
import type { Nachkalkulation } from './nachkalkulation';

/** Was Zeile und Seitenfenster der Nachkalkulation gleich sagen — an einer Stelle. */

/*
  DAS ZEICHEN ZUM TON (Planlinie B3). `margenTon` ist Geschäftslogik und
  bleibt, wie sie ist; nur „ruht“ — kein Erlös hinterlegt — bekäme als
  Zeichen den Kreis mit Haken, und der hieße „erledigt“. Ohne Erlös ist noch
  nichts beurteilt: der leere Kreis sagt das.
*/
export const zeichenVon = (ton: Stand): Stand => (ton === 'ruht' ? 'offen' : ton);

/** Die Marge mit höchstens einer Nachkommastelle, in der Zeile wie im Fenster. */
export const marge = (n: number) => prozent(n, 1);

/**
 * Woher der Erlös kommt — in der Zeile nur, wenn er NICHT aus Rechnungen
 * kommt (D3-T19, Durchsicht 23.11.2026): der Normalfall stand an jeder
 * Zeile, und die Ausnahme ging darin unter. Das Fenster nennt die Herkunft
 * immer, mit der Zahl der Rechnungen.
 */
export function erloesHerkunft(k: Nachkalkulation): string | null {
  if (k.erloesQuelle === 'Rechnungen') return null;
  if (k.erloesQuelle === 'Angebot') return 'Erlös aus dem Angebot — noch nicht verrechnet';
  return 'Kein Erlös hinterlegt';
}

/** „3 Artikel ohne Einkaufspreis“ — was die Zeile statt der ganzen Liste sagt. */
export function lueckenKurz(anzahl: number): string {
  return anzahl === 1 ? '1 Artikel ohne Einkaufspreis' : `${anzahl} Artikel ohne Einkaufspreis`;
}

