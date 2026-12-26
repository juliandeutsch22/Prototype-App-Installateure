import type { AppUser, UrlaubHinweis, UrlaubsanspruchAnpassung, Vacation } from '@/types';
import { listAnpassungen, listUrlaubHinweise } from '@/lib/db/urlaubsanspruch';
import { listZaehlendeVacations, mitGebuchtenTeilen } from '@/lib/db/vacations';
import type { UebertragRegel } from '@/lib/time';
import { mitHinweisen } from '@/lib/urlaubsregeln';

/**
 * WORAUS DER RESTURLAUB EINER PERSON ENTSTEHT: ihre genehmigten Urlaube (ohne
 * Zeitausgleich, der geht vom Zeitguthaben ab), ihre Anpassungen und ihre
 * Hinweise vor der Verjährung (in der Regel schon berücksichtigt). Gerechnet
 * wird daraus mit `antragNachUrlaubsjahr` und `urlaubsStand`.
 */
export async function urlaubsGrundlage(person: AppUser, regel: UebertragRegel): Promise<{
  genehmigt: Vacation[];
  anpassungen: UrlaubsanspruchAnpassung[];
  hinweise: UrlaubHinweis[];
  regel: UebertragRegel;
}> {
  const [urlaube, anpassungen, hinweise] = await Promise.all([
    listZaehlendeVacations(person.companyId, person.uid).then((l) => mitGebuchtenTeilen(l, person.uid, regel)),
    listAnpassungen(person.companyId, person.uid),
    listUrlaubHinweise(person.companyId, person.uid),
  ]);
  return { genehmigt: urlaube.filter((v) => v.status === 'Genehmigt' && v.art !== 'Zeitausgleich'), anpassungen, hinweise, regel: mitHinweisen(regel, hinweise) };
}
