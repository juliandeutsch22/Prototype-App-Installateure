import type { AppUser } from '@/types';
import { datumAT } from '@/lib/datum';
import { urlaubsanspruchIm } from '@/lib/time';
import { plusTage } from '@shared/freistellungGrund';

export interface ArbeitstageWechsel { alt: number; neu: number }

/**
 * Ändert sich an diesem Tag die Zahl der Arbeitstage je Woche (Z-10)? Nur
 * zwischen zwei Zeilen des Verlaufs und erst nach dem Beginn des laufenden
 * Zeitkontos: der Anfang und ein Wiedereintritt sind kein Wechsel, dort gibt
 * es noch keinen Urlaub, der umzurechnen wäre.
 */
export function wechselAm(person: AppUser, ab: string): ArbeitstageWechsel | null {
  const verlauf = person.arbeitszeitVerlauf ?? [];
  const i = verlauf.findIndex((e) => e.ab === ab);
  if (i <= 0 || (person.appStartDate && ab <= person.appStartDate)) return null;
  const zahl = (tage: number[] | null | undefined) => (tage?.length ? tage.length : 5);
  const alt = zahl(verlauf[i - 1].arbeitstage);
  const neu = zahl(verlauf[i].arbeitstage);
  return alt === neu ? null : { alt, neu };
}

/** Der Grund an der Anpassung — an seinem Anfang erkennt der Vorschlag, dass schon umgerechnet ist. */
export const umrechnungsAnfang = (ab: string) => `Umrechnung ab ${datumAT(ab)}`;
export const umrechnungsGrund = (ab: string, w: ArbeitstageWechsel) => `${umrechnungsAnfang(ab)}: ${w.neu} statt ${w.alt} Arbeitstage`;

/** Ein Jahr lang nach dem Wechsel lässt sich der Vorschlag wieder aufrufen; danach ist das Jahr abgerechnet. */
export const umrechnenAnbieten = (person: AppUser, ab: string, heute: string): boolean =>
  !!wechselAm(person, ab) && ab > plusTage(heute, -365);

/**
 * Die Urlaubstage pro Jahr eines Urlaubsjahres ZU DEN ALTEN Arbeitstagen, und
 * ob dort schon die umgerechnete Zahl steht. Ohne diese Unterscheidung
 * rechnete ein zweiter Aufruf 25 → 15 noch einmal um, auf 9.
 */
export function anspruchVorWechsel(person: AppUser, jahr: number, w: ArbeitstageWechsel): { tage: number; schonNeu: boolean } {
  const bisher = urlaubsanspruchIm(person, jahr);
  const davor = urlaubsanspruchIm(person, jahr - 1);
  const schonNeu = bisher !== davor && bisher === Math.round((davor * w.neu) / w.alt);
  return { tage: schonNeu ? davor : bisher, schonNeu };
}
