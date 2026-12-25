/**
 * Wiederkehrende Wartungen — nur die Weiche.
 */
import type { Wartung, WartungAusfuehrung } from '@/types';
import type { WithId } from './core';
import * as pg from './pg/wartungen';

export type WartungAenderung = pg.WartungAenderung;
export type NewWartung = Omit<Wartung, 'id' | 'companyId' | 'createdAt' | 'updatedAt'>;

export function listWartungen(companyId: string, max = 500): Promise<WithId<Wartung>[]> {
  return pg.listWartungen(companyId, max);
}

/** Jede Ausführung einer Wartung, die jüngste zuerst (17 G). */
export function listAusfuehrungen(companyId: string, wartungId: string): Promise<WithId<WartungAusfuehrung>[]> {
  return pg.listAusfuehrungen(companyId, wartungId);
}

export function listFaelligeWartungen(
  companyId: string, bis: string, max = 200,
): Promise<WithId<Wartung>[]> {
  return pg.listFaelligeWartungen(companyId, bis, max);
}

export type { WartungenStand } from './pg/wartungen';

/** Fällige Wartungen je Abschnitt: Zahl und die ersten — siehe `pg.wartungenFaelligStand`. */
export function wartungenFaelligStand(
  heute: string, bis: string, anzahl: number, ohne: readonly string[] = [],
): Promise<pg.WartungenStand> {
  return pg.wartungenFaelligStand(heute, bis, anzahl, ohne);
}

export function listWartungenForCustomer(
  companyId: string, customerId: string, max = 100,
): Promise<WithId<Wartung>[]> {
  return pg.listWartungenForCustomer(companyId, customerId, max);
}

/** Die Wartungen, deren Baustelle diese ist — eingeplant oder ausgeführt (Runde 6, M9). */
export type { WartungDerBaustelle } from './pg/wartungen';
export function wartungenDerBaustelle(companyId: string, projectNumber: string): Promise<pg.WartungDerBaustelle[]> {
  return pg.wartungenDerBaustelle(companyId, projectNumber);
}

export function createWartung(companyId: string, w: NewWartung, kennung?: string): Promise<string> {
  return pg.createWartung(companyId, w, kennung);
}

export function updateWartung(id: string, data: pg.WartungAenderung, stand?: number): Promise<void> {
  return pg.updateWartung(id, data, stand);
}

export function deleteWartung(id: string): Promise<void> {
  return pg.deleteWartung(id);
}

export function wartungErledigt(
  id: string,
  args: { erledigtAm: string; intervallMonate: number; projectNumber?: string },
): Promise<void> {
  return pg.wartungErledigt(id, args);
}

/** Den bisherigen Tag der letzten Wartung durch den richtigen ersetzen (Stand 18, G3). */
export function wartungTagBerichtigen(id: string, am: string, stand?: number): Promise<number | undefined> {
  return pg.wartungTagBerichtigen(id, am, stand);
}

export function wartungEingeplant(id: string, projectNumber: string): Promise<void> {
  return pg.wartungEingeplant(id, projectNumber);
}

export type { WithId };

/**
 * Wartungen suchen.
 *
 * DIE SUCHE LÄUFT IN DER DATENBANK, über den ganzen Bestand, und findet auch
 * mitten im Wort. Bis zum Umzug lud die App die ersten `max` Zeilen und
 * filterte im Browser: was dahinter lag, war unauffindbar, und die Ansicht
 * sagte nichts dazu.
 *
 * Der Unterschied ist der Grund für den Umzug und nicht sein Nebenprodukt.
 */
export function searchWartungen(
  companyId: string, begriff: string, max = 500,
): Promise<WithId<Wartung>[]> {
  return pg.searchWartungen(companyId, begriff, max);
}

export const wartungEinplanen = pg.wartungEinplanen;

export type { WartungErledigtVorschlag } from './pg/wartungen';

/** Eine Wartung nach Kennung (A9) — siehe `pg.getWartung`. */
export function getWartung(companyId: string, id: string): Promise<WithId<Wartung> | null> {
  return pg.getWartung(companyId, id);
}

/** Eingeplante Wartungen, die erledigt aussehen (A9) — siehe `pg.wartungErledigtVorschlaege`. */
export function wartungErledigtVorschlaege(): Promise<pg.WartungErledigtVorschlag[]> {
  return pg.wartungErledigtVorschlaege();
}
