import { derClient } from './kern';

/**
 * Eine Datenbankfunktion rufen, die den gesehenen Stand vergleicht (E-F14):
 * ist er überholt, meldet sie `SL409` und schreibt nichts.
 *
 * Kennt die Datenbank `p_stand` noch nicht (die App kann einen Augenblick
 * früher draußen sein als die Migration), geht derselbe Ruf ohne ihn.
 */
export async function rufMitStand(name: string, angaben: Record<string, unknown>, stand?: number): Promise<unknown> {
  const client = derClient();
  let antwort = await client.rpc(name, stand ? { ...angaben, p_stand: new Date(stand).toISOString() } : angaben);
  if (stand && antwort.error?.code === 'PGRST202') antwort = await client.rpc(name, angaben);
  if (antwort.error) throw Object.assign(new Error(antwort.error.message), { code: antwort.error.code });
  return antwort.data;
}

/** Der Stand, den die Funktion hinterlässt — auf ihm geht das übrige Speichern weiter. */
export const standAus = (wert: unknown): number | undefined => (typeof wert === 'string' ? new Date(wert).getTime() : undefined);
