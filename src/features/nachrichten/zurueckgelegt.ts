/**
 * EINE ABGELEHNTE, VORGEMERKTE NACHRICHT KOMMT ZURÜCK INS EINGABEFELD
 * (Durchsicht 23.11.2026, S-5).
 *
 * Lehnte der Server eine ohne Netz vorgemerkte Nachricht ab (das Gespräch
 * ist inzwischen geschlossen, das Konto aus der Runde genommen), war ihr Text
 * weg; die Meldung sagte nur „bitte neu schreiben“. Das Gespräch hielt den
 * Text bisher nur im Zustand der Ansicht. Jetzt legt die Meldung
 * (`VerloreneBuchung`) ihn hier ab — ein kleiner Merker je Konto und Gespräch
 * —, und das Gespräch holt ihn beim Öffnen ins Eingabefeld. Kein Entwurf wie
 * beim Schein (P-1): nur der Text, einmal.
 *
 * Beim Abmelden geht der Merker mit (`lib/speicher.ts`): eine Nachricht
 * gehört ihrem Konto.
 */

export const NACHRICHT_MERKER = 'senklot.nachrichtZurueck.';
/** Ereignis, wenn ein Text zurückgelegt wurde — ein offenes Gespräch holt ihn sofort. */
export const NACHRICHT_ZURUECKGELEGT = 'senklot:nachrichtzurueck';

const schluessel = (uid: string, kanal: string) => `${NACHRICHT_MERKER}${uid}.${kanal}`;

/** Den Text eines abgelehnten Sendens zurücklegen. Mehrere hängen sich aneinander. */
export function nachrichtZuruecklegen(uid: string, kanal: string, text: string): boolean {
  if (!text.trim()) return false;
  try {
    const bisher = localStorage.getItem(schluessel(uid, kanal));
    localStorage.setItem(schluessel(uid, kanal), bisher ? `${bisher}\n\n${text}` : text);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(NACHRICHT_ZURUECKGELEGT));
    return true;
  } catch {
    return false;
  }
}

/** Den zurückgelegten Text holen — und den Merker dabei räumen. */
export function zurueckgelegteNachricht(uid: string, kanal: string): string | null {
  try {
    const text = localStorage.getItem(schluessel(uid, kanal));
    if (text !== null) localStorage.removeItem(schluessel(uid, kanal));
    return text;
  } catch {
    return null;
  }
}
