import type { AppUser } from '@/types';
import { beginnVon, sollAbschnitte } from './dienst';

/*
 * Was von den Dienstverhältnissen (`dienst.ts`) nur einzelne Ansichten
 * brauchen. Eine eigene Datei, weil `dienst.ts` mit der Rechnung des
 * Zeitkontos beim Start geladen wird und dort jede Zeile zählt.
 */

/** Die Person im Dienstverhältnis, das an diesem Tag galt; ohne Wiedereintritt sie selbst. */
export function dienstAm<T extends AppUser>(person: T, iso: string): T {
  const fruehere = person.fruehereDienste ?? [];
  if (fruehere.length === 0 || (person.appStartDate ?? person.eintritt ?? '') <= iso) return person;
  // Das jüngste, das bis dahin begonnen hatte; vor dem ersten das erste.
  let stelle = 0;
  fruehere.forEach((d, i) => { if (beginnVon(d) <= iso) stelle = i; });
  const d = fruehere[stelle];
  const danach = fruehere[stelle + 1];
  return {
    ...person,
    // Wie nach dem Austritt: ohne Resturlaub, mit dem Austrittstag in der Lohn-Datei.
    active: false,
    eintritt: d.eintritt,
    appStartDate: d.start,
    austritt: d.austritt,
    initialOvertime: d.startSaldo ?? undefined,
    initialVacationDays: d.startUrlaub,
    fruehereDienste: fruehere.slice(0, stelle),
    wiedereintritt: { ab: danach ? danach.eintritt ?? beginnVon(danach) : person.eintritt ?? person.appStartDate ?? '', erfasst: d.am },
  };
}

/** Der früheste Saldo-Start über alle Dienstverhältnisse — „von Anfang an“ in den Verläufen. */
export function ersterStart(person: Pick<AppUser, 'appStartDate'> & Partial<Pick<AppUser, 'fruehereDienste'>>): string | null {
  return sollAbschnitte(person)[0]?.start ?? null;
}
