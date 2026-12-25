/**
 * Was der Server ablehnt, in Worten für den Betrieb.
 *
 * VORHER stand an fast jeder Maske ein fester Satz: „… konnte nicht
 * gespeichert werden. Bitte erneut versuchen." Das klingt nach einer Störung,
 * die beim zweiten Versuch vorbei ist. Eine doppelte Nummer, ein fehlendes
 * Recht oder ein Supportzugang, der nur lesen darf, sind aber keine Störung —
 * der zweite Versuch scheitert genauso, und niemand erfährt warum. Gefunden
 * im Prüflauf vom 24.09.2026 (Befunde F4, F8, F18).
 *
 * WAS DURCHGEHT UND WAS NICHT. Die Gründe, die unsere Datenbank selbst nennt
 * („Urlaub wird beantragt und genehmigt, nicht direkt gebucht"), sind für
 * Menschen geschrieben und gehen unverändert durch. Die Meldungen von
 * Postgres und PostgREST sind Englisch und für Entwickler; die bekannten
 * werden übersetzt, alle anderen weichen dem festen Satz der Maske — ein
 * „violates foreign key constraint" hilft im Büro niemandem.
 */

/*
  EIN MERKER STATT EINES PARAMETERS AN JEDER MASKE. Ob gerade ein Einblick
  der Stufe „ansehen" läuft, weiss nur die Anmeldung; die vierzig Masken, die
  eine Ablehnung anzeigen, müssten es sonst alle durchreichen. Gesetzt wird er
  in `AuthContext`, sobald ein Einblick beginnt oder endet.
*/
let nurLesend = false;

export function einblickNurLesend(ja: boolean): void {
  nurLesend = ja;
}

const EINBLICK = 'Im Einblick wird nur gelesen — ändern kann das der Betrieb selbst.';

// Wörter, die in unseren deutschen Gründen nicht vorkommen, in den
// technischen Meldungen von Postgres, PostgREST und dem Browser aber fast
// immer. „is not“, „iterable“ und „properties“ kommen aus Programmfehlern
// („genannt is not iterable“, „Cannot read properties of …“; D3-17).
const TECHNISCH =
  /\b(the|of|for|violates|does not|is not|iterable|properties|failed|error|invalid|column|relation|function|constraint|null value|row|policy|request|fetch|timeout|unexpected|undefined|cannot)\b/i;

export interface Zusatz {
  /** Was bei einem doppelten Wert gesagt wird — die Maske weiss, welcher es war. */
  doppelt?: string;
}

export function grundAus(fehler: unknown, ersatz: string, zusatz: Zusatz = {}): string {
  const text =
    fehler instanceof Error ? fehler.message : typeof fehler === 'string' ? fehler : '';
  if (!text.trim()) return ersatz;

  if (/duplicate key value/i.test(text)) {
    return zusatz.doppelt ?? 'Das gibt es schon — ein Wert, der nur einmal vorkommen darf, ist bereits vergeben.';
  }
  if (/row-level security|permission denied/i.test(text)) {
    return nurLesend ? EINBLICK : 'Dafür fehlt die Berechtigung — das darf diese Rolle nicht.';
  }
  // Im Einblick trifft ein Ändern keine Zeile — die Datenschicht meldet das
  // als „kein Datensatz geändert", und das wäre hier irreführend.
  if (nurLesend && /^Kein Datensatz in /.test(text)) return EINBLICK;
  // „Failed to send a request …“ sagt die Bibliothek, wenn eine Edge Function gar nicht erreicht wurde.
  if (/failed to fetch|networkerror|load failed|network request failed|failed to send a request/i.test(text)) {
    return `${ersatz} Keine Verbindung zum Server — bitte noch einmal, sobald das Netz wieder da ist.`;
  }
  if (/rate limit|for security purposes/i.test(text)) {
    return 'Zu viele Versuche in kurzer Zeit — bitte ein paar Minuten warten.';
  }
  if (/jwt expired|invalid jwt|refresh token/i.test(text)) {
    return 'Die Anmeldung ist abgelaufen — bitte neu anmelden.';
  }
  if (/not-null constraint|check constraint|invalid input syntax|value too long/i.test(text)) {
    return `${ersatz} Eine Angabe fehlt oder hat die falsche Form.`;
  }
  /*
    DER DATEISPEICHER SAGT „Object not found“, wenn eine Datei fehlt — und
    ebenso, wenn sie für diese Rolle nicht mehr freigegeben ist (Plan auf
    „Nur fürs Büro“ gestellt, Testbericht Runde 7, R7-G1). Den Grund kennt
    nur die Stelle, die die Datei öffnet; ihr Satz steht im Ersatz.
  */
  if (/\bnot found\b/i.test(text)) return ersatz;
  if (TECHNISCH.test(text)) return eigenerAnfang(text) ?? ersatz;
  return text;
}

/**
 * UNSER SATZ VORN, MASCHINENTEXT HINTEN: „Das Passwort wurde gesetzt, der
 * Protokolleintrag aber abgewiesen: permission …“. Den ganzen Text gegen den
 * Ersatz der Maske zu tauschen, kehrte die Aussage um — dort stünde „Das
 * Passwort wurde nicht gesetzt“. Gezeigt wird, was vor dem Maschinentext steht.
 */
function eigenerAnfang(text: string): string | null {
  let anfang = '';
  for (const stueck of text.match(/[^.:;]+[.:;]*\s*/g) ?? []) {
    if (TECHNISCH.test(stueck) || /^\w*Error\b/.test(stueck)) break;
    anfang += stueck;
  }
  anfang = anfang.trim().replace(/[:;,]+$/, '');
  if (!/\b(der|das|wurden?|nicht|liegt|sind)\b/i.test(anfang)) return null;
  return /[.!?]$/.test(anfang) ? anfang : `${anfang}.`;
}
