/**
 * Materialstamm — nur die Weiche.
 *
 * Die Grenze selbst und die Frage, ob sie greift, stehen in
 * `lib/listengrenzen.ts` — ohne Datenbankbezug, weil sechs Ansichten sie
 * brauchen.
 */
import type { Lagerbewegung, Material } from '@/types';
import { KATALOG_GRENZE } from '@/lib/listengrenzen';
import type { WithId } from './core';
import * as pg from './pg/materials';
import type { MitNummer } from './pg/nummernSuche';

/** Die Suche über Nummern der Großhändler und EAN (M03a) — siehe `pg/nummernSuche.ts`. */
export { nummernTreffer, NUMMER_AB } from './pg/nummernSuche';
export type { MitNummer, NummernTreffer } from './pg/nummernSuche';

export { KATALOG_GRENZE, katalogAbgeschnitten } from '@/lib/listengrenzen';

export type NewMaterial = Pick<Material, 'name' | 'category' | 'stock' | 'articleNumber' | 'unit'>
  & Partial<Pick<Material, 'lagerartikel' | 'mindestmenge' | 'warengruppe' | 'verkaufspreis' | 'einkaufspreis'>>;

/**
 * Die Vorgabe für „knapp ohne Mindestmenge“: höchstens so viel frei. Seit
 * M-15 (Durchsicht 23.11.2026) stellt jeder Betrieb die Zahl selbst ein
 * (`companies.lager_knapp_grenze`, gelesen über `knappGrenze`); diese Zahl
 * gilt nur, solange der Betrieb noch nicht geladen ist.
 */
export const LOW_STOCK_THRESHOLD = 5;

export function subscribeMaterials(
  companyId: string,
  cb: (rows: WithId<Material>[]) => void,
  onError: (e: Error) => void,
  max = KATALOG_GRENZE,
): () => void {
  return pg.subscribeMaterials(companyId, cb, onError, max);
}

/** Nur die Lagerartikel, live — siehe `pg.subscribeLagerartikel`. */
export function subscribeLagerartikel(
  companyId: string,
  cb: (rows: WithId<Material>[]) => void,
  onError: (e: Error) => void,
  max = KATALOG_GRENZE,
): () => void {
  return pg.subscribeLagerartikel(companyId, cb, onError, max);
}

/** Wie viele Artikel der Katalog hat. */
export function katalogAnzahl(companyId: string): Promise<number> {
  return pg.katalogAnzahl(companyId);
}

/** Der Anfang des Katalogs nach Namen, auf Wunsch gesucht, mit der Zahl aller Treffer. */
export function katalogSeite(
  companyId: string,
  begriff: string,
  anzahl: number,
  /**
   * `nurAnforderbar`: ohne ausgelaufene Artikel, außer sie liegen noch im Lager — für „Material anfordern“.
   * `fuerEingang`: jeder Katalogartikel außer ausgelaufenen, die das Lager nicht führt — für den Wareneingang (M-8).
   */
  wie?: { nurAnforderbar?: boolean; fuerEingang?: boolean },
): Promise<{ zeilen: MitNummer<WithId<Material>>[]; gesamt: number }> {
  return pg.katalogSeite(companyId, begriff, anzahl, wie);
}

/** Meldet Änderungen am Katalog — siehe `pg.katalogBeobachten`. */
export function katalogBeobachten(companyId: string, beiAenderung: () => void): () => void {
  return pg.katalogBeobachten(companyId, beiAenderung);
}

export function createMaterial(companyId: string, m: NewMaterial): Promise<string> {
  return pg.createMaterial(companyId, m);
}

export function updateMaterial(id: string, data: Partial<Material>): Promise<void> {
  return pg.updateMaterial(id, data);
}

export function deleteMaterial(id: string): Promise<void> {
  return pg.deleteMaterial(id);
}

export type { EinheitWechsel } from './pg/materials';

/** Die Einheit eines Artikels ändern, mit Rückfrage und den Zahlen (M-3) — siehe `pg.artikelEinheitAendern`. */
export function artikelEinheitAendern(materialId: string, einheit: string, stand?: string): Promise<pg.EinheitWechsel> {
  return pg.artikelEinheitAendern(materialId, einheit, stand);
}

export type { ArtikelVerwendung } from './pg/materials';

/** Was einem Löschen im Weg stünde, in Worten der Datenbank (M1). */
/** Kommissionsware, die schon im Lager steht (M6) — siehe `pg.kommissionsartikelImLager`. */
export function kommissionsartikelImLager(ids?: readonly string[]): Promise<Array<{ id: string; name: string }>> {
  return pg.kommissionsartikelImLager(ids);
}

export function artikelVerwendung(materialId: string): Promise<pg.ArtikelVerwendung> {
  return pg.artikelVerwendung(materialId);
}

/** Auslaufen lassen oder wieder aufnehmen (M1) — siehe `pg.artikelAuslaufen`. */
export function artikelAuslaufen(materialId: string, aus: boolean): Promise<void> {
  return pg.artikelAuslaufen(materialId, aus);
}

export function adjustStock(materialId: string, delta: number): Promise<void> {
  return pg.adjustStock(materialId, delta);
}

/** Wareneingang mit Lieferant, Lieferschein und Bezug (M29). */
export function lagerEingang(eingang: {
  materialId: string; menge: number; lieferant: string; lieferschein?: string; bezug?: string;
  /** Der Zielort (M04a); ohne ihn ins Hauptlager, wie bisher. */
  ortId?: string;
  /** Die Vorgangskennung (E58), einmal je geöffnetem Dialog — eine Wiederholung bucht nicht doppelt. */
  vorgang?: string;
}): Promise<number> {
  return pg.lagerEingang(eingang);
}

/** Verkaufspreise aus Einkauf und Aufschlag, nur wo keiner steht (M31). */
export function verkaufspreiseVorschlagen(): Promise<{ gesetzt: number; ohneEinkauf: number; ohneAufschlag: number }> {
  return pg.verkaufspreiseVorschlagen();
}

export type { PreisAbweichung, PreisAbweichungen } from './pg/materials';
/** Welche Verkaufspreise nicht mehr zum Einkauf passen — ändert nichts (M-5). */
export function verkaufspreiseAbweichend(feste: boolean, von: number, anzahl: number): Promise<pg.PreisAbweichungen> {
  return pg.verkaufspreiseAbweichend(feste, von, anzahl);
}
/** Sie nachziehen — alle kalkulierten der Vorschau oder die gewählten; `null` bei überholter Vorschau (M-5). */
export function verkaufspreiseNachziehen(was: { stand: string } | { ids: readonly string[] }): Promise<number | null> {
  return pg.verkaufspreiseNachziehen(was);
}

/** Inventur mit Grund (M28) — mit Ort an diesem weiteren Lagerort (M04a), sonst im Hauptlager. */
export function lagerInventur(materialId: string, bestand: number, grund: string, ortId?: string): Promise<number> {
  return pg.lagerInventur(materialId, bestand, grund, ortId);
}

/** Das Bewegungsprotokoll eines Artikels (M28); `ab` überspringt so viele (M-12). */
export function listLagerbewegungen(materialId: string, max = 200, ab = 0): Promise<Lagerbewegung[]> {
  return pg.listLagerbewegungen(materialId, max, ab);
}

/** Das ganze Bewegungsprotokoll eines Artikels, seitenweise gelesen — für die CSV-Datei (M-12). */
export function alleLagerbewegungen(materialId: string): Promise<Lagerbewegung[]> {
  return pg.alleLagerbewegungen(materialId);
}

export type { LagerStand } from './pg/materials';

/** Je genanntem Artikel Bestand, Zugesagtes, auf Rüstlisten Geplantes und Freies (M32, G19). */
export function lagerFrei(ids: readonly string[]): Promise<Map<string, pg.LagerStand>> {
  return pg.lagerFrei(ids);
}

/** Die im Lager geführten Artikel, ohne die Grenze des Katalogs. */
export function listLagerartikel(companyId: string): Promise<WithId<Material>[]> {
  return pg.listLagerartikel(companyId);
}

export function listMaterials(companyId: string, max = KATALOG_GRENZE): Promise<WithId<Material>[]> {
  return pg.listMaterials(companyId, max);
}

/** Artikel aus dem Katalog suchen, auf dem Server (M18). */
export function sucheKatalog(companyId: string, begriff: string, max?: number): Promise<MitNummer<WithId<Material>>[]> {
  return pg.sucheKatalog(companyId, begriff, max);
}

/** Die Katalogartikel zu Namen auf Scheinen — siehe `pg.katalogNachNamen`. */
export function katalogNachNamen(companyId: string, namen: readonly string[]): Promise<WithId<Material>[]> {
  return pg.katalogNachNamen(companyId, namen);
}

/** Die Katalogartikel zu Kennungen — siehe `pg.katalogNachIds`. */
export function katalogNachIds(companyId: string, ids: readonly string[]): Promise<WithId<Material>[]> {
  return pg.katalogNachIds(companyId, ids);
}

export type { LagerZeile, LagerListe, LagerListeFrage } from './pg/materials';

/** Die gezeigte Seite der Lagerliste und die Zahlen über alle — siehe `pg.lagerListe`. */
export function lagerListe(f: pg.LagerListeFrage): Promise<pg.LagerListe> {
  return pg.lagerListe(f);
}

/** Meldet Änderungen an Artikeln und Anforderungen — siehe `pg.lagerBeobachten`. */
export function lagerBeobachten(companyId: string, beiAenderung: () => void): () => void {
  return pg.lagerBeobachten(companyId, beiAenderung);
}

/** Die knappen Lagerartikel samt Freiem, aus der Datenbank — siehe `pg.lagerKnapp`. */
export function lagerKnapp(grenze: number | null) {
  return pg.lagerKnapp(grenze);
}
