/**
 * EIN ABGEWIESENER AUFRUF STÖSST DIE FRAGE AN, OB DIE SITZUNG NOCH LEBT
 * (Durchsicht 23.11.2026, S-6).
 *
 * Wird eine Sitzung anderswo beendet — Rollenwechsel, Deaktivieren, „Auf
 * allen Geräten abmelden“ —, nimmt die Datenbank ihr Token sofort nicht mehr
 * an: Listen kommen leer, Speichern wird mit 42501 (Stand 403) abgewiesen.
 * Die App merkte es bisher erst beim Zurückkommen in den Vordergrund. Jetzt
 * meldet jede Antwort der Datenbank mit 401 oder 403 ein Ereignis; die
 * Anmeldung (`AuthContext`) fragt daraufhin beim Anmeldedienst nach.
 *
 * NUR EINE FRAGE, KEIN ABMELDEN: 42501 ist auch jede gewöhnliche fachliche
 * Abweisung („Zurückziehen kann, wer angefordert hat“). Abgemeldet wird nur,
 * wenn `sitzungAnderswoBeendet` es bestätigt — ohne Netz bleibt man
 * angemeldet. Die Frage selbst ist gedrosselt (`AuthContext`).
 */

export const AUFRUF_ABGEWIESEN = 'senklot:abgewiesen';

/** `fetch`, das abgewiesene Antworten der Datenbank meldet — sonst unverändert. */
export function abweisungMelden(basis: typeof fetch): typeof fetch {
  return async (eingabe, init) => {
    const antwort = await basis(eingabe, init);
    if (antwort.status === 401 || antwort.status === 403) {
      const adresse = typeof eingabe === 'string' ? eingabe : eingabe instanceof URL ? eingabe.href : eingabe.url;
      if (adresse.includes('/rest/v1/') && typeof window !== 'undefined') {
        window.dispatchEvent(new Event(AUFRUF_ABGEWIESEN));
      }
    }
    return antwort;
  };
}
