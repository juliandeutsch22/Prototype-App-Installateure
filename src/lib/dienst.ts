import type { AppUser, FruehererDienst } from '@/types';

/**
 * MEHRERE DIENSTVERHÄLTNISSE EINER PERSON (Durchsicht 23.11.2026, Z-5).
 *
 * Wer austritt und wiederkommt, beginnt neu: eigener Eintritt, eigenes
 * Zeitkonto, eigener Urlaub. Das frühere Dienstverhältnis bleibt als Abschnitt
 * (`fruehereDienste`). Eine Ansicht, die einen vergangenen Monat zeigt, nimmt
 * die Person, wie sie an dessen Ende beschäftigt war (`dienstAm`) — für einen
 * Monat vor der Rückkehr also genau die Ausgetretene von damals. So rechnet
 * keine Rechnung zwei Regeln, und die alten Monate bleiben Zeichen für
 * Zeichen, wie sie bei der Abrechnung waren.
 */

type MitDiensten = Partial<Pick<AppUser, 'fruehereDienste' | 'wiedereintritt'>> & Pick<AppUser, 'appStartDate'>;

const beginnVon = (d: Pick<FruehererDienst, 'start' | 'eintritt'>) => d.start ?? d.eintritt ?? '';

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

/** Die Abschnitte mit Soll: jedes Dienstverhältnis mit Saldo-Start, das laufende zuletzt. */
export function sollAbschnitte(
  person: Pick<AppUser, 'appStartDate' | 'austritt'> & Partial<Pick<AppUser, 'fruehereDienste'>>,
): Array<{ start: string; austritt: string | null }> {
  const liste = (person.fruehereDienste ?? [])
    .filter((d) => !!d.start)
    .map((d): { start: string; austritt: string | null } => ({ start: d.start!, austritt: d.austritt }));
  if (person.appStartDate) liste.push({ start: person.appStartDate, austritt: person.austritt ?? null });
  return liste;
}

/** Liegt der Tag zwischen einem Austritt und der Rückkehr? Dann zählt nichts. */
export function zwischenDiensten(
  person: Pick<AppUser, 'appStartDate' | 'eintritt'> & Partial<Pick<AppUser, 'fruehereDienste'>>,
  iso: string,
): boolean {
  const fruehere = person.fruehereDienste ?? [];
  return fruehere.some((d, i) => {
    const danach = fruehere[i + 1];
    const rueckkehr = danach ? danach.eintritt ?? beginnVon(danach) : person.eintritt ?? person.appStartDate ?? '';
    return iso > d.austritt && iso < rueckkehr;
  });
}

/** Der letzte Tag des vorigen Dienstverhältnisses — bis dahin gehört Urlaub nicht zum laufenden. */
export function vorigerAustritt(person: Partial<Pick<AppUser, 'fruehereDienste'>>): string | null {
  return person.fruehereDienste?.slice(-1)[0]?.austritt ?? null;
}

/**
 * Gehört eine Anpassung des Urlaubsanspruchs zu diesem Dienstverhältnis?
 *
 * Sie nennt nur ein Urlaubsjahr, und in dem der Rückkehr gibt es zwei
 * Ansprüche. Dann entscheidet, ob sie vor oder nach dem Wiedereintritt
 * eingetragen wurde.
 */
export function anpassungGehoertDazu(person: MitDiensten, a: { createdAt?: number }): boolean {
  if (a.createdAt === undefined) return true;
  const beginn = person.fruehereDienste?.slice(-1)[0]?.am;
  if (beginn && a.createdAt < Date.parse(beginn)) return false;
  const ende = person.wiedereintritt?.erfasst;
  return !(ende && a.createdAt >= Date.parse(ende));
}

/** Der früheste Saldo-Start über alle Dienstverhältnisse — „von Anfang an“ in den Verläufen. */
export function ersterStart(person: Pick<AppUser, 'appStartDate'> & Partial<Pick<AppUser, 'fruehereDienste'>>): string | null {
  return sollAbschnitte(person)[0]?.start ?? null;
}
