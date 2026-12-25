/** Was der gesehene Stand dem Ruf hinzufügt. */
type MitStand = { p_stand?: string };
type Antwort = { data: unknown; error: { message: string; code?: string } | null };

/**
 * Eine Datenbankfunktion rufen, die den gesehenen Stand vergleicht (E-F14):
 * ist er überholt, meldet sie `SL409` und schreibt nichts.
 *
 * Kennt die Datenbank `p_stand` noch nicht (die App kann einen Augenblick
 * früher draußen sein als die Migration), geht derselbe Ruf ohne ihn. Der
 * Name der Funktion steht beim Aufrufer: die Wächter lesen ihn dort.
 */
export async function rufMitStand(stand: number | undefined, ruf: (mit: MitStand) => PromiseLike<Antwort>): Promise<unknown> {
  let antwort = await ruf(stand ? { p_stand: new Date(stand).toISOString() } : {});
  if (stand && antwort.error?.code === 'PGRST202') antwort = await ruf({});
  if (antwort.error) throw Object.assign(new Error(antwort.error.message), { code: antwort.error.code });
  return antwort.data;
}

/** Der Stand, den die Funktion hinterlässt — auf ihm geht das übrige Speichern weiter. */
export const standAus = (wert: unknown): number | undefined => (typeof wert === 'string' ? new Date(wert).getTime() : undefined);
