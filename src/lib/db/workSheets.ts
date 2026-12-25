/**
 * Handwerksscheine — nur die Weiche.
 *
 * Der Beleg, den der Kunde auf der Baustelle unterschreibt. Zustände, und der
 * Übergang zur Unterschrift ist endgültig:
 *
 *   ENTWURF          — änderbar, noch nichts unterschrieben
 *   UNTERSCHRIEBEN   — eingefroren. Weder Inhalt noch Unterschriften lassen
 *                      sich danach ändern; das verbietet die Datenbank, nicht
 *                      nur die Oberfläche.
 *   STORNIERT        — der widerrufene Beleg. Nur die Führung, nur mit Grund.
 *   VERWORFEN        — der aufgegebene Entwurf. Aus der Arbeitsliste heraus,
 *                      aber nicht aus der Datenbank; als einziger Zustand
 *                      wieder aufnehmbar.
 *
 * Korrekturen laufen ausschließlich über einen Storno und einen neuen Schein
 * — dasselbe Muster wie bei den Rechnungen. Ein nachträglich geänderter Beleg
 * wäre wertlos: der Kunde hat etwas anderes unterschrieben, als im System
 * steht, und niemand könnte den Unterschied nachweisen.
 */
import type { WorkSheet, WorkSheetFoto, WorkSheetUnterschrift } from '@/types';
import type { WithId } from './core';
import * as pg from './pg/workSheets';
import type { VorgemerkterSchein } from '@/features/worksheets/vorgemerkt';

export type NewWorkSheet = Omit<WorkSheet, 'id' | 'companyId' | 'createdAt'>;

export function listRecentWorkSheets(
  companyId: string, max = 100,
): Promise<WithId<WorkSheet>[]> {
  return pg.listRecentWorkSheets(companyId, max);
}

/** Nur die Köpfe der jüngsten Scheine — siehe `pg.listRecentWorkSheetKoepfe`. */
export function listRecentWorkSheetKoepfe(companyId: string, max = 100) {
  return pg.listRecentWorkSheetKoepfe(companyId, max);
}

/** Ohne `max` alle seit dem Tag (P6) — siehe `pg.listOwnWorkSheetsSince`. */
export function listOwnWorkSheetsSince(
  companyId: string, uid: string, abDatum: string, max?: number,
): Promise<WithId<WorkSheet>[]> {
  return pg.listOwnWorkSheetsSince(companyId, uid, abDatum, max);
}

/** Ohne `max` alle — siehe `pg.listWorkSheetsForProject`. */
export function listWorkSheetsForProject(
  companyId: string, projectNumber: string, max?: number,
): Promise<WithId<WorkSheet>[]> {
  return pg.listWorkSheetsForProject(companyId, projectNumber, max);
}

/** Die Scheine mehrerer Baustellen in einem Zug — siehe `pg.listWorkSheetsForProjects`. */
export function listWorkSheetsForProjects(
  companyId: string, projectNumbers: readonly string[],
): Promise<WithId<WorkSheet>[]> {
  return pg.listWorkSheetsForProjects(companyId, projectNumbers);
}

export function listWorkSheetsInRange(
  companyId: string, von: string, bis: string, max = 150,
): Promise<WithId<WorkSheet>[]> {
  return pg.listWorkSheetsInRange(companyId, von, bis, max);
}

export function searchWorkSheets(
  companyId: string, begriff: string, max = 150,
): Promise<WithId<WorkSheet>[]> {
  return pg.searchWorkSheets(companyId, begriff, max);
}

/** Unterschriebene und stornierte Scheine eines Zeitraums, ohne Bilder — für das Belegarchiv. */
export function listBelegScheineInRange(companyId: string, von: string, bis: string): Promise<WithId<WorkSheet>[]> {
  return pg.listBelegScheineInRange(companyId, von, bis);
}

export type { ScheinVerrechnung, NeuerSchein, OhneBuchungStand, ScheinOhneBuchung } from './pg/workSheets';

/** Die seit dem letzten Ansehen unterschriebenen Scheine — siehe `pg.scheineNeu` (V9). */
export function scheineNeu() {
  return pg.scheineNeu();
}

/** Die neuen Scheine als angesehen merken — siehe `pg.scheineGesehen` (V9). */
export function scheineGesehen() {
  return pg.scheineGesehen();
}

/** Stunden ohne Buchung über alle unterschriebenen Scheine — siehe `pg.scheineOhneBuchung` (P-9). */
export function scheineOhneBuchung(heute: string, ab: number, anzahl: number) {
  return pg.scheineOhneBuchung(heute, ab, anzahl);
}

/** Ob und wo ein Schein verrechnet ist — vor dem Storno (P4); siehe `pg.scheinVerrechnung`. */
export function scheinVerrechnung(id: string) {
  return pg.scheinVerrechnung(id);
}

/** Bestimmte Scheine wie in der Liste, ohne Bilder — siehe `pg.listWorkSheetsByIds`. */
export function listWorkSheetsByIds(companyId: string, ids: readonly string[]): Promise<WithId<WorkSheet>[]> {
  return pg.listWorkSheetsByIds(companyId, ids);
}

/** Ganze Scheine samt Unterschriftsbildern — siehe `pg.getWorkSheetsVoll`. */
export function getWorkSheetsVoll(companyId: string, ids: string[]): Promise<WithId<WorkSheet>[]> {
  return pg.getWorkSheetsVoll(companyId, ids);
}

export function getWorkSheet(id: string): Promise<WithId<WorkSheet> | undefined> {
  return pg.getWorkSheet(id);
}

export function createWorkSheet(companyId: string, s: NewWorkSheet): Promise<string> {
  return pg.createWorkSheet(companyId, s);
}

export function updateWorkSheetDraft(
  id: string, data: Partial<NewWorkSheet>,
): Promise<void> {
  return pg.updateWorkSheetDraft(id, data);
}

export function fotosAmEntwurf(id: string, fotos: WorkSheetFoto[]): Promise<void> {
  return pg.fotosAmEntwurf(id, fotos);
}

export function signWorkSheet(
  id: string, monteur: WorkSheetUnterschrift, kunde: WorkSheetUnterschrift, geraetPruefsumme?: string,
): Promise<void> {
  return pg.signWorkSheet(id, monteur, kunde, geraetPruefsumme);
}

/** Was von diesem Schein noch im Gerät auf Verbindung wartet (E49) — siehe `pg.scheinWartet`. */
export function scheinWartet(id: string): Promise<VorgemerkterSchein | undefined> {
  return pg.scheinWartet(id);
}

/** Alle Scheine, die auf diesem Gerät noch warten (E49). */
export function wartendeScheine(): Promise<VorgemerkterSchein[]> {
  return pg.wartendeScheine();
}

export function cancelWorkSheet(id: string, grund: string, vonName: string): Promise<void> {
  return pg.cancelWorkSheet(id, grund, vonName);
}

export function discardWorkSheetDraft(id: string, vonName: string): Promise<void> {
  return pg.discardWorkSheetDraft(id, vonName);
}

/** Einen Entwurf oder verworfenen Entwurf löschen, samt Fotos — siehe `pg.deleteWorkSheetDraft`. */
export function deleteWorkSheetDraft(companyId: string, id: string, fotoPfade: readonly string[]): Promise<void> {
  return pg.deleteWorkSheetDraft(companyId, id, fotoPfade);
}

export function restoreWorkSheetDraft(id: string): Promise<void> {
  return pg.restoreWorkSheetDraft(id);
}

/** Die verworfenen Entwürfe für den Papierkorb (M01d), die jüngsten zuerst. */
export function listVerworfeneScheine(companyId: string, max?: number): Promise<WithId<WorkSheet>[]> {
  return pg.listVerworfeneScheine(companyId, max);
}

/** Die bis `bis` verworfenen Entwürfe, seitenweise — für „Abgelaufene endgültig löschen“. */
export function listAbgelaufeneScheine(companyId: string, bis: string, max?: number): Promise<WithId<WorkSheet>[]> {
  return pg.listAbgelaufeneScheine(companyId, bis, max);
}

/** Wie viele verworfene Entwürfe im Papierkorb liegen; mit `bis` nur die bis dahin verworfenen. */
export function zaehleVerworfeneScheine(companyId: string, bis?: string): Promise<number> {
  return pg.zaehleVerworfeneScheine(companyId, bis);
}

/**
 * Die Stunden der ganzen Mannschaft für einen Schein.
 *
 * Eine Abfrage mit erhöhten Rechten: der Schein braucht die Stunden aller, ein
 * Monteur darf die Zeiteinträge seiner Kollegen aber nicht lesen — in
 * derselben Ablage stehen Kranken- und Urlaubstage, also Gesundheitsdaten nach
 * Art. 9 DSGVO. Zurück kommen nur Anwesenheitszeiten EINER Baustelle an EINEM
 * Tag; die Datenschutzgrenze bleibt, wo sie ist.
 */
export function vorbereiten(
  projectNumber: string, datum: string,
): Promise<{ zeiten: pg.ScheinZeit[]; gebuchtAm: number[]; aufSchein: pg.ScheinZeit[] }> {
  return pg.vorbereiten(projectNumber, datum);
}

export type { ScheinZeit } from './pg/workSheets';
export type { WithId };
export type { VorgemerkterSchein };

export type { VerbrauchOffenSchein, VerbrauchOffenStand, VerbrauchStand } from './pg/workSheets';

/** Verbrauch am Schein, der nicht über eine Ausgabe kam (M3). */
export function scheinVerbrauchVorschlag(scheinId: string): Promise<pg.VerbrauchStand | null> {
  return pg.scheinVerbrauchVorschlag(scheinId);
}

/** Den Verbrauch buchen — oder bewusst nicht (M3). */
export function scheinVerbrauchBuchen(
  scheinId: string,
  zeilen: Array<{ materialId: string; menge: number; ortId: string | null }>,
): Promise<boolean> {
  return pg.scheinVerbrauchBuchen(scheinId, zeilen);
}

/** Scheine, deren Verbrauch noch niemand entschieden hat (M-6) — die eigenen, für das Lager alle. */
export function scheinVerbrauchOffen(ab = 0, anzahl = 20): Promise<pg.VerbrauchOffenStand> {
  return pg.scheinVerbrauchOffen(ab, anzahl);
}

/** Die Buchung am Schein zurücknehmen, solange er nicht verrechnet ist (Grenze 37). */
export function scheinVerbrauchZuruecknehmen(scheinId: string): Promise<boolean> {
  return pg.scheinVerbrauchZuruecknehmen(scheinId);
}

/** Die beim Unterschreiben festgehaltenen Einkaufspreise (M8) — `scheinId|materialId`. */
export function scheinEinkaufspreise(scheinIds: readonly string[]): Promise<Map<string, number>> {
  return pg.scheinEinkaufspreise(scheinIds);
}
