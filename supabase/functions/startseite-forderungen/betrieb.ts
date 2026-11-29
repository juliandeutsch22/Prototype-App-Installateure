/**
 * WELCHER BETRIEB GEFRAGT IST (S-1, Durchsicht 23.11.2026).
 *
 * Bis dahin kam der Betrieb nur aus dem Token (`app_metadata.company_id`).
 * Ein Plattformkonto im Supportzugang trägt keinen — die Startseite verlor
 * im Einblick den ganzen Block „Rechnungen und Scheine“ an ein 401.
 *
 * Jetzt nennt die Startseite den Betrieb im Rumpf; ohne Angabe gilt wie
 * bisher der des Tokens. Die Angabe ENTSCHEIDET NICHTS: gelesen wird weiter
 * mit dem Token der Person, der Zeilenschutz lässt nur durch, was sie sehen
 * darf. Ein fremder Betrieb im Rumpf liefert leere Zahlen, keinen Zugang.
 *
 * Eigene Datei, damit die Regel ohne Deno geprüft werden kann
 * (`tests/unit/startseiteForderungenBetrieb.test.ts`).
 */

/** Der Inhalt des Tokens — ohne Prüfung der Unterschrift; die prüft die Datenbank bei jedem Lesen. */
function inhaltAus(token: string): Record<string, unknown> | null {
  try {
    const teil = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const inhalt = JSON.parse(atob(teil.padEnd(teil.length + ((4 - (teil.length % 4)) % 4), '=')));
    return inhalt && typeof inhalt === 'object' ? inhalt as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Der Betrieb aus dem Token — wie `app.betrieb()` in der Datenbank. */
export function betriebAus(token: string): string | null {
  const meta = inhaltAus(token)?.app_metadata as { company_id?: unknown } | undefined;
  const id = meta?.company_id;
  return typeof id === 'string' && id ? id : null;
}

/**
 * Der gefragte Betrieb — oder `null` (dann antwortet die Function 401).
 *
 * Ohne angemeldete Person (kein Token, oder ein Token ohne `sub` wie der
 * öffentliche Schlüssel) gibt es keinen, auch nicht mit einer Angabe im Rumpf:
 * „ohne Anmeldung nichts“ bleibt.
 */
export function betriebFuer(token: string, rumpf: unknown): string | null {
  if (!token) return null;
  const inhalt = inhaltAus(token);
  if (!inhalt || typeof inhalt.sub !== 'string' || !inhalt.sub) return null;
  const angabe = (rumpf as { betrieb?: unknown } | null)?.betrieb;
  if (typeof angabe === 'string') {
    const b = angabe.trim();
    if (b && b.length <= 200) return b;
  }
  return betriebAus(token);
}
