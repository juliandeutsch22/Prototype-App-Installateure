/**
 * Termine, die kein Einsatz sind — auf Postgres (Plan 10.4).
 *
 * Gelesen und geschrieben wird direkt; wer was sieht und darf, entscheidet
 * der Zeilenschutz (`termine_lesen`, `termine_schreiben`). Die Leitung und
 * die Verwaltung bekommen damit alle Termine des Betriebs, ein Monteur nur
 * die, an denen er teilnimmt oder an deren Tag er auf der Baustelle steht.
 */
import type { Termin } from '@/types';
import { abfragen, aendern, anlegen, derClient, loeschen } from './kern';
import { zeileAlsObjekt } from './felder';

const TERMINE = 'termine';

export type TerminEingabe = Pick<
  Termin,
  'art' | 'datum' | 'zeitVon' | 'zeitBis' | 'projectNumber' | 'customerId' | 'teilnehmer' | 'notiz'
>;

/** Die Termine eines Zeitraums, nach Tag und Uhrzeit. */
export async function listTermineImZeitraum(companyId: string, von: string, bis: string) {
  const zeilen = await abfragen<Termin>(TERMINE, companyId, {
    wo: [
      { art: 'ab', feld: 'datum', wert: von },
      { art: 'bis', feld: 'datum', wert: bis },
    ],
    sortiere: { feld: 'datum' },
    grenze: 2000,
  });
  return zeilen.sort(nachZeit);
}

/** Die Termine einer Baustelle — für die Baustellenakte. */
export async function listTermineDerBaustelle(companyId: string, projectNumber: string) {
  const zeilen = await abfragen<Termin>(TERMINE, companyId, {
    wo: [{ art: 'gleich', feld: 'projectNumber', wert: projectNumber }],
    sortiere: { feld: 'datum' },
    grenze: 500,
  });
  return zeilen.sort(nachZeit);
}

/**
 * Die Termine eines Kunden — beim Kunden selbst und auf seinen Baustellen.
 * Zwei Abfragen statt einer mit „oder": die Bedingungen der Datenschicht
 * kennen nur „und", und ein Termin hängt nie an beidem.
 */
export async function listTermineDesKunden(companyId: string, customerId: string, baustellen: string[]) {
  const [beimKunden, aufBaustellen] = await Promise.all([
    abfragen<Termin>(TERMINE, companyId, {
      wo: [{ art: 'gleich', feld: 'customerId', wert: customerId }],
      grenze: 500,
    }),
    baustellen.length > 0
      ? abfragen<Termin>(TERMINE, companyId, {
          wo: [{ art: 'in', feld: 'projectNumber', werte: baustellen }],
          grenze: 500,
        })
      : Promise.resolve([] as Termin[]),
  ]);
  return [...beimKunden, ...aufBaustellen].sort(nachZeit);
}

/**
 * Die Termine, an denen eine Person teilnimmt (P-6): beim Genehmigen eines
 * Urlaubs und beim Erfassen einer Krankmeldung. Die Buchhaltung liest keine
 * Termine (`termine_lesen`) und bekommt hier nichts.
 */
export async function listTermineDerPerson(companyId: string, uid: string, von: string, bis: string) {
  const zeilen = await abfragen<Termin>(TERMINE, companyId, {
    wo: [
      { art: 'enthaelt', feld: 'teilnehmer', wert: uid },
      { art: 'ab', feld: 'datum', wert: von },
      { art: 'bis', feld: 'datum', wert: bis },
    ],
    sortiere: { feld: 'datum' },
    grenze: 500,
  });
  return zeilen.sort(nachZeit);
}

/**
 * Ein Termin — etwa die Besichtigung eines Auftragseingangs (M02b). `null`,
 * wenn es ihn nicht gibt oder diese Rolle ihn nicht sieht (die Buchhaltung
 * liest keine Termine, `termine_lesen`).
 */
export async function getTermin(companyId: string, id: string): Promise<Termin | null> {
  const { data, error } = await derClient().from(TERMINE).select('*')
    .eq('company_id', companyId).eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? zeileAlsObjekt<Termin>(TERMINE, data as Record<string, unknown>) : null;
}

/** `kennung`: eine je geöffnetem Formular (siehe `anlegen`). */
export function terminAnlegen(companyId: string, t: TerminEingabe, kennung?: string): Promise<string> {
  return anlegen(TERMINE, companyId, bereinigt(t), undefined, kennung);
}

/**
 * Nur, was in `t` steht, wird geändert (N-P-6). `stand`: das `updatedAt`, auf
 * dem die Eingabe beruht — ist es überholt, `SL409` (siehe `aendern`).
 */
export function terminAendern(id: string, t: Partial<TerminEingabe>, stand?: number): Promise<void> {
  const zeile = bereinigt(t as TerminEingabe);
  return aendern(TERMINE, id, Object.fromEntries(Object.keys(t).map((f) => [f, zeile[f]])), undefined, stand);
}

export function terminLoeschen(id: string): Promise<void> {
  return loeschen(TERMINE, id);
}

/**
 * Leere Felder als `null`, nicht als Leertext: die Datenbank verlangt GENAU
 * eines von Baustelle und Kunde, und eine leere Uhrzeit ist keine.
 */
function bereinigt(t: TerminEingabe): Record<string, unknown> {
  const leer = (w: string | null | undefined) => (w && w.trim() ? w.trim() : null);
  return {
    art: t.art,
    datum: t.datum,
    zeitVon: leer(t.zeitVon),
    zeitBis: leer(t.zeitBis),
    projectNumber: leer(t.projectNumber),
    customerId: leer(t.customerId),
    teilnehmer: [...new Set(t.teilnehmer ?? [])],
    notiz: leer(t.notiz),
  };
}

/** Tag, dann Uhrzeit; ohne Uhrzeit zuerst — „irgendwann am Tag" steht oben. */
export function nachZeit(a: Termin, b: Termin): number {
  return a.datum.localeCompare(b.datum) || (a.zeitVon ?? '').localeCompare(b.zeitVon ?? '');
}
