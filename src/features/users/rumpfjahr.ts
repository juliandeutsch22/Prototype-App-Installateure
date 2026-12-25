import type { AppUser, Company, UrlaubsanspruchAnpassung } from '@/types';
import { urlaubsanspruchIm, urlaubsjahrBeginn, urlaubsJahrVon } from '@/lib/time';
import { aliquot, tageZwischen } from '@shared/urlaubAliquot';
import { anspruchstage } from '@shared/urlaubsjahr';

/** So beginnt der Grund der Anpassung — daran erkennt die Akte, dass sie schon eingetragen ist. */
export const RUMPFJAHR_GRUND = 'Umstellung des Urlaubsjahres';

export interface RumpfjahrVorschlag {
  urlaubsjahr: number;
  /** Negativ: um so viele Tage weniger. */
  tage: number;
  /** Beginn des verkürzten Arbeitsjahres und des neuen Urlaubsjahres. */
  von: string;
  neuerBeginn: string;
}

/**
 * VOM ARBEITSJAHR AUF EINEN FESTEN TAG (Z-11, § 2 Abs 4 UrlG): neben dem
 * vollen Anspruch des neuen Urlaubsjahres gebührt für die Zeit vom Beginn des
 * letzten Arbeitsjahres bis dahin nur der aliquote Teil. Senklot hat zu
 * Beginn dieses Arbeitsjahres den vollen gutgeschrieben — der Vorschlag ist
 * der Unterschied. Er wird nie von selbst eingetragen.
 *
 * NICHT BEI EINZELVEREINBARUNG: dort lässt das Gesetz keine Aliquotierung im
 * Rumpfjahr zu (Kanzlei-Recherche K-9) — der volle Anspruch bleibt, also
 * gibt es nichts vorzuschlagen.
 */
export function rumpfjahrVorschlag(
  company: Pick<Company, 'urlaubsjahrVerlauf' | 'urlaubJahresbeginn' | 'urlaubsjahrGrundlage'> | null | undefined,
  person: AppUser,
  anpassungen: readonly UrlaubsanspruchAnpassung[],
): RumpfjahrVorschlag | null {
  const verlauf = company?.urlaubsjahrVerlauf ?? [];
  const letzte = verlauf[verlauf.length - 1];
  if (!company || verlauf.length < 2 || letzte.art !== 'fest' || !letzte.ab || !person.eintritt) return null;
  if (company.urlaubsjahrGrundlage !== 'kollektivvertrag' && company.urlaubsjahrGrundlage !== 'betriebsvereinbarung') return null;

  const tag = company.urlaubJahresbeginn || '01-01';
  const jahrDerUmstellung = Number(letzte.ab.slice(0, 4));
  const neuerBeginn = `${jahrDerUmstellung}-${tag}` >= letzte.ab ? `${jahrDerUmstellung}-${tag}` : `${jahrDerUmstellung + 1}-${tag}`;
  const beginn = urlaubsjahrBeginn(company, person);
  const jahr = Number(neuerBeginn.slice(0, 4));
  const von = [...anspruchstage(jahr - 1, beginn), ...anspruchstage(jahr, beginn)].filter((t) => t < neuerBeginn).pop();
  // Wer erst danach eintritt, hat kein verkürztes Jahr; wer mittendrin in die App kam, brachte seinen Rest mit.
  if (!von || von < person.eintritt || (person.initialVacationDays != null && (person.appStartDate ?? '') > von)) return null;

  const urlaubsjahr = urlaubsJahrVon(von, beginn);
  if (anpassungen.some((a) => a.urlaubsjahr === urlaubsjahr && a.grund.startsWith(RUMPFJAHR_GRUND))) return null;
  const voll = urlaubsanspruchIm(person, urlaubsjahr);
  const jahresTage = tageZwischen(von, `${Number(von.slice(0, 4)) + 1}${von.slice(4)}`);
  const tage = Math.round((aliquot(voll, tageZwischen(von, neuerBeginn), jahresTage) - voll) * 100) / 100;
  return tage < 0 ? { urlaubsjahr, tage, von, neuerBeginn } : null;
}
