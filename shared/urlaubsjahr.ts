/**
 * WANN EIN URLAUBSJAHR BEGINNT (Z-11) — an einer Stelle.
 *
 * Entweder für alle am selben Tag ('MM-DD', Umstellung nach § 2 Abs 4 UrlG)
 * oder je Person am Jahrestag ihres Eintritts (Arbeitsjahr, § 2 Abs 2 UrlG).
 * Ein Betrieb kann wechseln; dann gilt jede Regel ab ihrem ersten eigenen
 * Beginntag, und bis dahin läuft die alte weiter. So bleibt jedes schon
 * begonnene Urlaubsjahr, wie es war, und niemandem fehlt ein Anspruch.
 *
 * EIN URLAUBSJAHR HEISST NACH DEM KALENDERJAHR SEINES BEGINNS. Beim Wechsel
 * können zwei Ansprüche im selben Kalenderjahr entstehen (1. Jänner nach der
 * alten, 1. Juli nach der neuen Regel). Sie bilden EIN Umstellungsjahr mit
 * zwei Anspruchstagen, das erst mit dem zweiten endet — so verjährt keiner
 * der beiden zu früh, und jedes Jahr hat weiter genau eine Zahl.
 *
 * Dieselbe Regel steht in der Datenbank: `app.urlaubsjahr_beginne`.
 */

export interface UrlaubsjahrAbschnitt {
  /** Ab wann die Regel gilt; `null` = von Anfang an. */
  ab: string | null;
  art: 'fest' | 'arbeitsjahr';
  /** Nur bei `fest`: 'MM-DD'. */
  tag?: string;
}

/** Der Beginn je Person: ihr Eintritt und die Regeln des Betriebs der Reihe nach. */
export interface BeginnJePerson {
  eintritt: string;
  /** 'MM-DD' — der feste Tag, der heute gilt. */
  tag: string;
  verlauf: readonly UrlaubsjahrAbschnitt[];
}

/** 'MM-DD' für alle oder je Person. */
export type Jahresbeginn = string | BeginnJePerson;

/** Der Jahrestag des Eintritts; ein 29. Februar gilt als 28. — er kommt jedes Jahr vor. */
const jahrestag = (eintritt: string) => (eintritt.slice(5, 10) === '02-29' ? '02-28' : eintritt.slice(5, 10));

/** Alle Tage im Kalenderjahr `jahr`, an denen Urlaubsanspruch entsteht — meist genau einer. */
export function anspruchstage(jahr: number, beginn: Jahresbeginn): string[] {
  if (typeof beginn === 'string') return [`${jahr}-${beginn}`];
  const regeln = beginn.verlauf.map((r, i) => {
    const mmdd = r.art === 'arbeitsjahr'
      ? jahrestag(beginn.eintritt)
      : i === beginn.verlauf.length - 1 ? beginn.tag : r.tag ?? beginn.tag;
    const imJahr = r.ab === null ? null : `${r.ab.slice(0, 4)}-${mmdd}`;
    return { mmdd, ab: r.ab, erster: r.ab === null || imJahr! >= r.ab ? imJahr : `${Number(r.ab.slice(0, 4)) + 1}-${mmdd}` };
  });
  const tage = regeln.flatMap((r, i) => {
    const tag = `${jahr}-${r.mmdd}`;
    const giltSchon = r.ab === null || tag >= r.ab;
    const giltNoch = regeln.slice(i + 1).every((spaeter) => spaeter.erster === null || tag < spaeter.erster);
    return giltSchon && giltNoch ? [tag] : [];
  });
  return tage.sort();
}

/** In welchem Urlaubsjahr ein Tag liegt, benannt nach dem Kalenderjahr seines Beginns. */
export function urlaubsjahrVon(iso: string, beginn: Jahresbeginn): number {
  const jahr = Number(iso.slice(0, 4));
  if (typeof beginn === 'string') return iso.slice(5, 10) >= beginn ? jahr : jahr - 1;
  return iso >= (anspruchstage(jahr, beginn)[0] ?? `${jahr}-01-01`) ? jahr : jahr - 1;
}

/**
 * Der Anspruchstag, unter den ein Tag fällt, und genau ein Jahr danach
 * (ausschließlich) — die Grundlage jeder anteiligen Rechnung. Außer im
 * Umstellungsjahr ist das das Urlaubsjahr selbst.
 */
export function anspruchszeitraum(iso: string, beginn: Jahresbeginn): { von: string; bis: string } {
  const jahr = urlaubsjahrVon(iso, beginn);
  const tage = anspruchstage(jahr, beginn).filter((t) => t <= iso);
  const von = tage[tage.length - 1] ?? ersterTag(jahr, beginn);
  return { von, bis: `${Number(von.slice(0, 4)) + 1}${von.slice(4)}` };
}

/** Der erste Tag eines Urlaubsjahres. */
export function ersterTag(jahr: number, beginn: Jahresbeginn): string {
  return anspruchstage(jahr, beginn)[0] ?? `${jahr}-01-01`;
}
