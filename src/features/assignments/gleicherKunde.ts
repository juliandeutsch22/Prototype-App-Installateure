import type { Brett } from './planTypen';

/**
 * ZWEI BAUSTELLEN DESSELBEN KUNDEN (N-D4-2, Durchsicht 23.11.2026). Unter
 * 1.200 px trägt die Kachel nur den Kunden; hat er in derselben Zeile oder am
 * selben Tag zwei Baustellen, standen dort zwei gleiche Kacheln. Nur dann sagt
 * eine Zeile mehr, welche gemeint ist: die Kurzbezeichnung — und wo sie fehlt
 * oder selbst doppelt ist, die Nummer. Überall sonst bleibt die Kachel, wie
 * sie ist (E-R8).
 *
 * Gerechnet wird einmal je gezeigtem Plan, nicht je Kachel: am großen Raster
 * wären es sonst Personen × Tage Durchläufe.
 */
export function gleicherKunde(
  brett: Brett,
  tage: string[],
  bezeichnung: (nummer: string) => string | undefined,
): (uid: string, tag: string, b: { nummer: string; name: string }) => string | null {
  const jeTag = new Map<string, Set<string>>();
  const jePerson = new Map<string, Set<string>>();
  const merken = (m: Map<string, Set<string>>, schluessel: string, nummer: string) => {
    const s = m.get(schluessel) ?? new Set<string>();
    s.add(nummer);
    m.set(schluessel, s);
  };
  for (const [uid, zellen] of brett) {
    for (const tag of tage) {
      for (const b of zellen.get(tag)?.baustellen ?? []) {
        merken(jeTag, `${tag}|${b.name}`, b.nummer);
        merken(jePerson, `${uid}|${b.name}`, b.nummer);
      }
    }
  }
  return (uid, tag, b) => {
    const andere = new Set([...(jeTag.get(`${tag}|${b.name}`) ?? []), ...(jePerson.get(`${uid}|${b.name}`) ?? [])]);
    andere.delete(b.nummer);
    if (andere.size === 0) return null;
    const kurz = bezeichnung(b.nummer)?.trim();
    return kurz && ![...andere].some((n) => bezeichnung(n)?.trim() === kurz) ? kurz : b.nummer;
  };
}
