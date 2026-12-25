import type { AppUser, Company, UrlaubHinweis } from '@/types';
import { datumAT } from '@/lib/datum';
import { tageWort } from '@/lib/time';
import { erinnerungstag } from '@/lib/urlaubsregeln';
import { tageZwischen } from '@shared/urlaubAliquot';

/** Ab wie vielen Tagen vor dem Erinnerungstag die App bittet, alten Urlaub zu verbrauchen: sechs Wochen. */
const ERINNERUNG_AB_TAGEN = 42;

/** Ein offener Jahrgang mit dem jüngsten Hinweis darauf. */
export interface OffenerJahrgang {
  hinweis: UrlaubHinweis;
  /** Verjährt er am genannten Tag? Nur, wenn einer seiner Hinweise rechtzeitig war. */
  verjaehrt: boolean;
}

/**
 * JE URLAUBSJAHR EINMAL, mit dem jüngsten Hinweis: der zu Beginn des Jahres
 * und der drei Monate vor der Verjährung sagen dasselbe, nur mit anderer
 * Frist. Was verbraucht oder vorbei ist, steht nicht mehr da.
 */
export function offeneJahrgaenge(hinweise: readonly UrlaubHinweis[], heute: string): OffenerJahrgang[] {
  const je = new Map<number, OffenerJahrgang>();
  for (const h of [...hinweise].sort((a, b) => a.erteiltAm.localeCompare(b.erteiltAm) || (a.am ?? 0) - (b.am ?? 0))) {
    // Ein Nachtrag trägt den Stand seines Tages; er belegt, dass hingewiesen wurde, fragt aber nicht nach „Gelesen“.
    const bisher = je.get(h.urlaubsjahr);
    je.set(h.urlaubsjahr, {
      hinweis: h.anlass === 'ausserhalb' && bisher ? bisher.hinweis : h,
      verjaehrt: h.rechtzeitig || !!bisher?.verjaehrt,
    });
  }
  return [...je.values()]
    .filter((j) => j.hinweis.offen > 0 && j.hinweis.verjaehrtAm >= heute)
    .sort((a, b) => a.hinweis.urlaubsjahr - b.hinweis.urlaubsjahr);
}

/** Was die Person noch nicht bestätigt hat. */
export function ungelesen(hinweise: readonly UrlaubHinweis[], heute: string): OffenerJahrgang[] {
  return offeneJahrgaenge(hinweise, heute).filter((j) => !j.hinweis.gelesenAm && j.hinweis.anlass !== 'ausserhalb');
}

/**
 * DER HINWEIS IM WORTLAUT. Er muss auffordern UND sagen, was sonst geschieht
 * und wann — nur dann verjährt der Urlaub (EuGH C-120/21, OGH 8 ObA 23/23z).
 * Kam er zu spät, verjährt nichts; dann steht auch nichts davon da.
 */
export function hinweisText({ hinweis: h, verjaehrt }: OffenerJahrgang, firma: string | undefined): string {
  return `Du hast noch ${tageWort(h.offen)} Urlaub aus dem Urlaubsjahr ${h.urlaubsjahr} offen. Bitte vereinbare den Verbrauch rechtzeitig mit ${firma?.trim() || 'deinem Betrieb'}.`
    + (verjaehrt ? ` Nicht verbrauchter Urlaub verjährt nach § 4 Abs 5 Urlaubsgesetz mit Ablauf des ${datumAT(h.verjaehrtAm)}.` : '');
}

/** „Bitte Resturlaub bis {Tag} verbrauchen“ — der Wunsch des Betriebs, ab sechs Wochen davor. Es verfällt an dem Tag nichts. */
export function erinnerung(
  hinweise: readonly UrlaubHinweis[],
  company: Pick<Company, 'urlaubUebertrag' | 'urlaubStichtag' | 'urlaubJahresbeginn' | 'urlaubsjahrVerlauf'> | null | undefined,
  heute: string,
): { bis: string; tage: number } | null {
  const bis = erinnerungstag(company, heute);
  if (!bis || tageZwischen(heute, bis) > ERINNERUNG_AB_TAGEN) return null;
  const tage = offeneJahrgaenge(hinweise, heute).reduce((n, j) => n + j.hinweis.offen, 0);
  return tage > 0 ? { bis, tage } : null;
}

/** Eine Person mit Urlaub, der bald verjährt — für alle, die über Urlaub entscheiden. */
export interface BaldVerjaehrt {
  id: string;
  name: string;
  urlaubsjahr: number;
  offen: number;
  verjaehrtAm: string;
  gelesen: boolean;
}

/** Nur, was schon in der Frist vor der Verjährung liegt (`vorlauf`) — jeden offenen Urlaub zu melden, hieße jeden immer zu melden. */
export function baldVerjaehrt(
  hinweise: readonly UrlaubHinweis[],
  belegschaft: ReadonlyArray<Pick<AppUser, 'uid' | 'name'>>,
  heute: string,
): BaldVerjaehrt[] {
  const name = new Map(belegschaft.map((u) => [u.uid, u.name]));
  const je = new Map<string, UrlaubHinweis[]>();
  for (const h of hinweise) je.set(h.userId, [...(je.get(h.userId) ?? []), h]);
  return [...je.entries()].flatMap(([uid, eigene]) => {
    const n = name.get(uid);
    if (!n) return [];
    return offeneJahrgaenge(eigene, heute)
      .filter((j) => j.verjaehrt && eigene.some((h) => h.anlass === 'vorlauf' && h.urlaubsjahr === j.hinweis.urlaubsjahr))
      .map(({ hinweis: h }) => ({
        id: h.id, name: n, urlaubsjahr: h.urlaubsjahr, offen: h.offen, verjaehrtAm: h.verjaehrtAm, gelesen: !!h.gelesenAm,
      }));
  }).sort((a, b) => a.verjaehrtAm.localeCompare(b.verjaehrtAm) || a.name.localeCompare(b.name, 'de'));
}
