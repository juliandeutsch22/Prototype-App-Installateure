/**
 * Urlaubsanträge — nur die Weiche.
 *
 * Der Ablauf hat drei Beteiligte und muss für alle drei ehrlich sein:
 *
 *  - Der Monteur stellt den Antrag und will jederzeit wissen, woran er ist.
 *    „Beantragt" ist kein Urlaub; danach zu planen wäre ein Missverständnis
 *    mit Folgen.
 *  - Geschäftsführung, Administration und Buchhaltung entscheiden. Eine
 *    Ablehnung trägt einen Grund, sonst ist sie von Willkür nicht zu
 *    unterscheiden.
 *  - Wer Einsätze plant, muss den genehmigten Urlaub SEHEN, bevor er jemanden
 *    einteilt. Ein Urlaub, der erst am Einsatztag auffällt, ist doppelte
 *    Arbeit für alle.
 *
 * Entschieden wird SERVERSEITIG — siehe `lib/functions.ts:callUrlaubEntscheiden`.
 * Der Genehmigende bekommt dabei nichts zu sehen, was er nicht ohnehin sehen
 * darf: Zeiteinträge tragen Kranken- und Urlaubstage und damit
 * Gesundheitsdaten nach Art. 9 DSGVO.
 */
import type { Vacation } from '@/types';
import type { UebertragRegel } from '@/lib/time';
import type { WithId } from './core';
import * as pg from './pg/vacations';

export type NewVacation = Omit<Vacation, 'id' | 'companyId' | 'createdAt'>;

export function listOwnVacations(
  companyId: string, uid: string, max = 60,
): Promise<WithId<Vacation>[]> {
  return pg.listOwnVacations(companyId, uid, max);
}

/** Alle genehmigten und offenen Anträge einer Person — woraus Resturlaub und Überschneidung entstehen, siehe `pg.listZaehlendeVacations`. */
export function listZaehlendeVacations(companyId: string, uid: string, max?: number): Promise<WithId<Vacation>[]> {
  return pg.listZaehlendeVacations(companyId, uid, max);
}

/** Mit den gebuchten Tagen je Abschnitt, wo ein Urlaub über den Jahreswechsel reicht — siehe `pg.mitGebuchtenTeilen`. */
export function mitGebuchtenTeilen(
  urlaube: WithId<Vacation>[], uid: string, regel: UebertragRegel,
): Promise<WithId<Vacation>[]> {
  return pg.mitGebuchtenTeilen(urlaube, uid, regel);
}

export function getVacation(companyId: string, id: string): Promise<WithId<Vacation> | null> {
  return pg.getVacation(companyId, id);
}

export function listOpenVacations(companyId: string): Promise<WithId<Vacation>[]> {
  return pg.listOpenVacations(companyId);
}

export function listApprovedVacationsInRange(
  companyId: string, vonIso: string, bisIso: string, max = 200,
): Promise<WithId<Vacation>[]> {
  return pg.listApprovedVacationsInRange(companyId, vonIso, bisIso, max);
}

/** Genehmigt, noch nicht vorbei — siehe `pg.listGenehmigtNochNichtVorbei` (Z1). */
export function listGenehmigtNochNichtVorbei(
  companyId: string, heute: string, max = 100,
): Promise<WithId<Vacation>[]> {
  return pg.listGenehmigtNochNichtVorbei(companyId, heute, max);
}

/** Einen genehmigten Urlaub kürzen — siehe `pg.kuerzen` (Z1). */
export function kuerzen(daten: Parameters<typeof pg.kuerzen>[0]): Promise<pg.UrlaubsKuerzung> {
  return pg.kuerzen(daten);
}

export type { UrlaubsKuerzung } from './pg/vacations';

/** Wer in diesem Zeitraum abwesend ist — ohne Grund; für den Wochenplan. */
export function listAbwesendInRange(vonIso: string, bisIso: string): Promise<pg.Abwesenheit[]> {
  return pg.listAbwesendInRange(vonIso, bisIso);
}

/** Die eigene Abwesenheit, ohne den Schalter und über den ganzen Zeitraum (P-2) — siehe `pg.meineAbwesenheit`. */
export function meineAbwesenheit(vonIso: string, bisIso: string): Promise<pg.Abwesenheit[]> {
  return pg.meineAbwesenheit(vonIso, bisIso);
}

export type { Abwesenheit } from './pg/vacations';

export function createVacation(companyId: string, v: NewVacation, kennung?: string): Promise<string> {
  return pg.createVacation(companyId, v, kennung);
}

export function deleteVacation(id: string): Promise<void> {
  return pg.deleteVacation(id);
}

export type { UrlaubsEntscheidung } from './pg/vacations';
import type { UrlaubsEntscheidung } from './pg/vacations';

/**
 * Über einen Antrag entscheiden.
 *
 * Eine Datenbankfunktion, und das war schon vor dem Umzug so (dort eine Cloud
 * Function) — aus demselben Grund: die Genehmigung muss fremde Zeiteinträge
 * lesen und schreiben, und das darf der Genehmigende nicht.
 *
 * DAS IST KEINE FUNCTION, SONDERN EIN AUFRUF AN DIE DATENBANK — in EINER
 * Transaktion statt in einem Stapel, den ein Abbruch halb stehen liesse.
 * `lib/functions.ts` reicht ihn nur durch, damit die Ansicht nichts merkt.
 */
export function entscheiden(daten: {
  vacationId: string;
  entscheidung: 'Genehmigt' | 'Abgelehnt' | 'Storniert';
  grund?: string;
  entscheiderName?: string;
}): Promise<UrlaubsEntscheidung> {
  return pg.entscheiden(daten);
}

export type { WithId };
