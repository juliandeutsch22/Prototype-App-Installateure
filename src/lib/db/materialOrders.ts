/**
 * Materialanforderungen und Retouren — nur die Weiche.
 */
import type { MaterialOrder } from '@/types';
import type { WriteOutcome } from '@/lib/sync/ausgangsfach';
import type { WithId } from './core';
import * as pg from './pg/materialOrders';

export type NewMaterialOrder = Omit<MaterialOrder, 'id' | 'companyId' | 'createdAt'>;

export function subscribeOwnOrders(
  companyId: string,
  uid: string,
  max: number,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
): () => void {
  return pg.subscribeOwnOrders(companyId, uid, max, cb, onError);
}

/** Anforderungen suchen — über alle, auf dem Server (17 I). */
export function sucheAnforderungen(
  companyId: string,
  begriff: string,
  max?: number,
): Promise<WithId<MaterialOrder>[]> {
  return pg.sucheAnforderungen(companyId, begriff, max);
}

export { ANFORDERUNG_TREFFER } from './pg/materialOrders';

export function subscribeAllOrders(
  companyId: string,
  max: number,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
): () => void {
  return pg.subscribeAllOrders(companyId, max, cb, onError);
}

/** Der Arbeitsstand des Lagers — alles noch nicht Abgeholte, ohne Altersgrenze. */
export function subscribeOffeneAnforderungen(
  companyId: string,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
): () => void {
  return pg.subscribeOffeneAnforderungen(companyId, cb, onError);
}

export function createMaterialOrder(
  companyId: string, order: NewMaterialOrder,
): Promise<string> {
  return pg.createMaterialOrder(companyId, order);
}

/**
 * Dasselbe für die Anforderung von der Baustelle — mit Ausgangsfach.
 *
 * Getrennt von `createMaterialOrder`, weil die Einsatzplanung im Büro dieselbe
 * Funktion ruft und dort nichts vorgemerkt werden soll.
 */
export async function createMaterialOrderOhneEmpfang(
  companyId: string, order: NewMaterialOrder,
  /** Die Kennung der Korbzeile — ein zweiter Anlauf legt damit nichts Zweites an. */
  kennung?: string,
): Promise<WriteOutcome> {
  const { stand } = await pg.createMaterialOrderOhneEmpfang(companyId, order, kennung);
  return stand;
}

/**
 * Die Reihenfolge, in der eine Anforderung durchlaeuft.
 *
 * Steht hier und nicht in fs/ oder pg/: sie beschreibt den Ablauf im Betrieb
 * und nicht die Datenbank — und sie zweimal zu fuehren hiesse, dass eines
 * Tages zwei verschiedene Reihenfolgen nebeneinander stehen.
 */
export const ORDER_STATUS_FLOW: MaterialOrder['status'][] = [
  'Offen',
  'In Bearbeitung',
  'Abholbereit',
  'Erledigt',
];

export type { AbholFrage, StatusErgebnis, StatusWie, Regalstand } from './pg/materialOrders';

/** Status ändern — nur auf dem erwarteten Stand; sagt, was es bewirkt hat (Runde 7, R7-M3). */
export function updateOrderStatus(
  orderId: string, newStatus: MaterialOrder['status'], wie?: pg.StatusWie,
): Promise<pg.StatusErgebnis> {
  return pg.updateOrderStatus(orderId, newStatus, wie);
}

/** Bei welchen Anforderungen beim Abholen die Menge des Artikels zu fragen ist. */
export function abholenFragen(orderIds: readonly string[]): Promise<Map<string, pg.AbholFrage>> {
  return pg.abholenFragen(orderIds);
}

export function anforderungEiligSetzen(orderId: string, eilig: boolean): Promise<void> {
  return pg.anforderungEiligSetzen(orderId, eilig);
}

export type { RetoureRahmen } from './pg/materialOrders';

/** Retouren, die auf die Annahme im Lager warten (M7), live. */
export function subscribeWartendeRetouren(
  companyId: string,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
): () => void {
  return pg.subscribeWartendeRetouren(companyId, cb, onError);
}

/** Was für eine Baustelle höchstens zurück kann, und ob schon verrechnet (M7). */
export function retoureRahmen(baustelle: string, materialId: string | null, name: string): Promise<pg.RetoureRahmen | null> {
  return pg.retoureRahmen(baustelle, materialId, name);
}

/** Das Lager nimmt eine Retoure an (M7). */
export function retoureAnnehmen(orderId: string, menge?: number, zustand?: 'neu' | 'gebraucht' | 'defekt'): Promise<boolean> {
  return pg.retoureAnnehmen(orderId, menge, zustand);
}

/** Der Besteller zieht zurück, solange „Offen“ (M5). */
export function anforderungZurueckziehen(orderId: string): Promise<boolean> {
  return pg.anforderungZurueckziehen(orderId);
}

/** Der Besteller ändert die Menge, solange „Offen“ (M5). */
export function anforderungMengeAendern(orderId: string, menge: number): Promise<boolean> {
  return pg.anforderungMengeAendern(orderId, menge);
}

/** Retoure — `kennung` einmal je geöffnetem Formular, damit eine Wiederholung nicht doppelt bucht. */
export function createReturn(
  companyId: string,
  ret: Omit<NewMaterialOrder, 'status' | 'transactionType'> & { condition: string },
  kennung?: string,
): Promise<string> {
  return pg.createReturn(companyId, ret, null, kennung);
}

/** Retoure in einen weiteren Lagerort (M04a) — „neu“ geht dorthin zurück statt ins Hauptlager. */
export function createReturnInOrt(
  companyId: string,
  ret: Omit<NewMaterialOrder, 'status' | 'transactionType'> & { condition: string },
  ortId: string | null,
  kennung?: string,
): Promise<string> {
  return pg.createReturn(companyId, ret, ortId, kennung);
}

export function deleteOrder(orderId: string): Promise<void> {
  return pg.deleteOrder(orderId);
}

export type { Gegenbuchung, LoeschStand } from './pg/materialOrders';

/** Was das Löschen bewirkt — für die Rückfrage (Gegenbuchung oder Grund der Ablehnung). */
export function anforderungLoeschenPruefen(orderId: string): Promise<pg.LoeschStand> {
  return pg.anforderungLoeschenPruefen(orderId);
}

/** Löschen mit Gegenbuchung — nur auf dem geprüften Stand. */
export function anforderungLoeschen(orderId: string, erwartet: unknown): Promise<pg.LoeschStand> {
  return pg.anforderungLoeschen(orderId, erwartet);
}

export function listOpenOrders(companyId: string): Promise<WithId<MaterialOrder>[]> {
  return pg.listOpenOrders(companyId);
}

export function listOwnOpenOrders(
  companyId: string, uid: string,
): Promise<WithId<MaterialOrder>[]> {
  return pg.listOwnOpenOrders(companyId, uid);
}

/** Selbst für eine Baustelle Abgeholtes in einem Zeitraum — die Vorschläge am Schein (C2, E89). */
export function eigeneAbgeholt(
  companyId: string, uid: string, projectNumber: string, abIso: string, bisIso: string,
): Promise<WithId<MaterialOrder>[]> {
  return pg.eigeneAbgeholt(companyId, uid, projectNumber, abIso, bisIso);
}

/** Ausgegebenes, noch nicht abgerechnetes Material einer Baustelle — für die Rechnung. */
export function ausgegebenesMaterial(projectNumber: string) {
  return pg.ausgegebenesMaterial(projectNumber);
}

/** Was das Lager für diese Baustellen je ausgegeben hat — für die Nachkalkulation. */
export function ausgegebenesMaterialGesamt(projectNumbers: readonly string[]) {
  return pg.ausgegebenesMaterialGesamt(projectNumbers);
}

export type { AnforderungenLaufend } from './pg/materialOrders';

/** „Laufend“: je Gruppe Zahl und erste Zeilen — siehe `pg.anforderungenLaufend`. */
export function anforderungenLaufend(f: Parameters<typeof pg.anforderungenLaufend>[0]): Promise<pg.AnforderungenLaufend> {
  return pg.anforderungenLaufend(f);
}

/** Meldet Änderungen an den Anforderungen — siehe `pg.anforderungenBeobachten`. */
export function anforderungenBeobachten(companyId: string, beiAenderung: () => void): () => void {
  return pg.anforderungenBeobachten(companyId, beiAenderung);
}

export type { ZuletztAngefordert, ZuletztArtikel } from './pg/materialOrders';

/** Zuletzt selbst angeforderte Artikel (Grenze 44) — siehe `pg.zuletztAngefordert`. */
export function zuletztAngefordert(projectNumber: string, tage: number, anzahl: number): Promise<pg.ZuletztAngefordert> {
  return pg.zuletztAngefordert(projectNumber, tage, anzahl);
}
