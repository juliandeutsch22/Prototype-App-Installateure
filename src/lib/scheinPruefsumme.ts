import { kanonischerInhalt, type HashbarerSchein } from '@shared/scheinHash';

/**
 * DIE PRÜFSUMME DES UNTERSCHRIEBENEN INHALTS, AUF DEM GERÄT (K-7,
 * Kanzlei-Recherche 29.11.2026).
 *
 * Beim Unterschreiben rechnet das Gerät SHA-256 über genau das, was der Kunde
 * gesehen und unterschrieben hat — dieselbe Formel wie die Datenbank
 * (`shared/scheinHash.ts` ↔ `app.schein_hash`), samt beiden
 * Unterschriftsbildern und Gerätezeiten. Kommt der Schein nicht an, lässt er
 * sich damit „unverändert erneut senden“: die Datenbank rechnet nach und
 * nimmt ihn nur an, wenn nichts abweicht. Ohne Web Crypto (sehr alter
 * Browser) gibt es keine Prüfsumme — dann lässt sich auch nicht erneut senden.
 */
export async function geraetePruefsumme(schein: HashbarerSchein): Promise<string | undefined> {
  try {
    const roh = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kanonischerInhalt(schein)));
    return Array.from(new Uint8Array(roh), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}
