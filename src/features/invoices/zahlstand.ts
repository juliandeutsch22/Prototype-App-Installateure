/**
 * Was von einer Rechnung noch aussteht, ab wann es fällig ist und was davon
 * Rücklass ist. Die Regeln stehen seit der Durchsicht vom 15.11.2026 in
 * `shared/forderungen.ts` — dieselbe Fassung rechnet die Edge Function der
 * Startseite (`startseite-forderungen`). Hier nur weitergereicht.
 */
import { cent, istUeberfaellig, mahnbar, offenerRest, zahlstand, type RechnungsKopf } from '@shared/forderungen';
import { tageZwischen } from '@shared/urlaubAliquot';

export {
  zahlstand,
  offenerRest,
  ruecklassFaelligAm,
  offenerRuecklass,
  mahnbar,
  istUeberfaellig,
  type Zahlstand,
} from '@shared/forderungen';

/**
 * Gehört die Rechnung zum Arbeitsstand? Ja, solange der Kunde noch etwas
 * schuldet oder der Betrieb ihm etwas zurückzahlen muss — ein Guthaben auf
 * einer stornierten Rechnung ist Arbeit, auch wenn der Stand „Storniert“ heisst.
 */
export function imArbeitsstand(inv: Parameters<typeof zahlstand>[0]): boolean {
  if (zahlstand(inv).guthaben > 0) return true;
  return inv.paymentStatus === 'Offen' || inv.paymentStatus === 'Überfällig' || inv.paymentStatus === 'Teilbezahlt';
}

/** Was von mehreren Rechnungen offen ist. Eine alte „Bezahlt“ ohne erfassten Betrag ist bezahlt und zählt nicht. */
export const offeneSumme = (rechnungen: readonly Parameters<typeof offenerRest>[0][]): number =>
  cent(rechnungen.reduce((s, r) => s + (r.paymentStatus === 'Bezahlt' ? 0 : offenerRest(r)), 0));

/**
 * WIE DER ZUSTAND EINER RECHNUNG HEISST — in Liste, Fenster und Kundenakte
 * derselbe (V11). Der gespeicherte Stand kennt „Überfällig“ nur bei ganz
 * offenen Rechnungen, und das erst, wenn ihn jemand nachgezogen hat; eine
 * angezahlte bleibt „Teilbezahlt“, auch lang nach dem Ziel. Entscheidend ist
 * das Ziel (`istUeberfaellig`), wie bei Kennzahl und Gruppe.
 */
export const zahlstandWort = (inv: RechnungsKopf, heute: string): RechnungsKopf['paymentStatus'] =>
  istUeberfaellig(inv, heute) ? 'Überfällig' : inv.paymentStatus;

/** Seit wie vielen Tagen überfällig — `null`, wenn sie es nicht ist. */
export function tageUeberfaellig(inv: RechnungsKopf, heute: string): number | null {
  if (!istUeberfaellig(inv, heute)) return null;
  const { faellig } = mahnbar(inv, heute);
  return faellig ? tageZwischen(faellig, heute) : 0;
}

/** „1 Rechnung“, „7 Rechnungen“. */
export const rechnungenWort = (n: number): string => `${n} ${n === 1 ? 'Rechnung' : 'Rechnungen'}`;
