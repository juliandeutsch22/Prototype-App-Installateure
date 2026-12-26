/**
 * Materialanforderungen und Retouren — auf Postgres.
 *
 * HIER VEREINFACHT DER UMZUG WIRKLICH. Eine Firestore-Transaktion durfte
 * einzelne Dokumente lesen, aber nicht SUCHEN; die Suche nach dem
 * Katalogeintrag lief deshalb ausserhalb, und die Transaktion musste danach
 * noch einmal prüfen. In Postgres liegt beides in einem Vorgang — siehe
 * `supabase/migrations/…_lager.sql`.
 */
import type { MaterialOrder } from '@/types';
import type { Ausgabe } from '@/features/invoices/ausgegebenesMaterial';
import { abfragen, abonnieren, anlegenMitKennung, loeschen, derClient, kanalHalten, rpcAlle, SEITE, type WithId } from './kern';
import { eigeneAenderung } from '../eigeneAenderung';
import { objektAlsZeile, zeileAlsObjekt } from './felder';

import { anlegenOhneEmpfang as fachAnlegen } from './ohneEmpfang';

const ANFORDERUNGEN = 'material_orders';

export function subscribeOwnOrders(
  companyId: string,
  uid: string,
  max: number,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
) {
  return abonnieren<MaterialOrder>(ANFORDERUNGEN, companyId, cb, onError, {
    wo: [{ art: 'gleich', feld: 'userId', wert: uid }],
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

export function subscribeAllOrders(
  companyId: string,
  max: number,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
) {
  return abonnieren<MaterialOrder>(ANFORDERUNGEN, companyId, cb, onError, {
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

/** Was noch nicht abgeholt ist — Offen, In Bearbeitung, Abholbereit. */
const OFFEN = ['Offen', 'In Bearbeitung', 'Abholbereit'];

/**
 * DER ARBEITSSTAND DES LAGERS, live und OHNE ALTERSGRENZE: jede Anforderung
 * (keine Retoure), die noch nicht abgeholt ist. Darin steckt auch alles auf
 * der Einkaufsliste — sie führt nur, was nicht „Erledigt“ ist.
 *
 * Getrennt von `subscribeAllOrders`, weil dessen Grenze nach dem Alter
 * schneidet: hinter zweihundert jüngeren, meist schon erledigten
 * Anforderungen fiel eine offene aus „Laufend“ und von der Einkaufsliste,
 * während Startseite und Menü (`listOpenOrders`) sie weiter zählten. Was
 * offen ist, bleibt überschaubar; was wächst, ist das Erledigte.
 */
export function subscribeOffeneAnforderungen(
  companyId: string,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
) {
  return abonnieren<MaterialOrder>(ANFORDERUNGEN, companyId, cb, onError, {
    wo: [
      { art: 'gleich', feld: 'transactionType', wert: 'order' },
      { art: 'in', feld: 'status', werte: OFFEN },
    ],
    sortiere: { feld: 'createdAt', absteigend: true },
  });
}

/**
 * RETOUREN, DIE AUF DIE ANNAHME WARTEN (M7) — ohne Altersgrenze, wie die
 * offenen Anforderungen: hinter zweihundert jüngeren Zeilen fiele sonst eine
 * wartende aus dem Reiter „Retouren“ und aus seiner Zahl.
 */
export function subscribeWartendeRetouren(
  companyId: string,
  cb: (rows: WithId<MaterialOrder>[]) => void,
  onError: (e: Error) => void,
) {
  return abonnieren<MaterialOrder>(ANFORDERUNGEN, companyId, cb, onError, {
    wo: [
      { art: 'gleich', feld: 'transactionType', wert: 'return' },
      { art: 'gleich', feld: 'processed', wert: false },
    ],
    sortiere: { feld: 'createdAt', absteigend: true },
  });
}

export type NewMaterialOrder = Omit<MaterialOrder, 'id' | 'companyId' | 'createdAt'>;

/** Wie viele Treffer die Suche zeigt — wer mehr braucht, sucht genauer. */
export const ANFORDERUNG_TREFFER = 100;

/**
 * Anforderungen suchen — ÜBER ALLE, auf dem Server (17 I). Die Liste hält die
 * jüngsten; im Archiv fehlten die älteren, und die Suche fand sie nicht.
 * Dieselben Felder wie die Suche im Geladenen: Artikel, Person, Baustelle,
 * Notiz.
 */
export function sucheAnforderungen(
  companyId: string,
  begriff: string,
  max = ANFORDERUNG_TREFFER,
): Promise<WithId<MaterialOrder>[]> {
  if (!begriff.trim()) return Promise.resolve([]);
  return abfragen<MaterialOrder>(ANFORDERUNGEN, companyId, {
    suche: { spalten: ['material_name', 'user_name', 'project_number', 'note'], begriff },
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

/**
 * Legt an — mit einer Kennung VOM GERÄT.
 *
 * Deshalb trägt `material_orders.id` in der Datenbank auch keinen
 * Standardwert: eine Anforderung entsteht im Keller, geht ohne Empfang in die
 * Warteschlange und wird später nachgesendet. Nur wenn die Kennung schon
 * feststeht, bevor der Server sie bestätigt, darf derselbe Vorgang zweimal
 * ankommen, ohne zweimal zu landen. Ein Standardwert würde genau das
 * verdecken und aus einem nachgesendeten Vorgang eine zweite Anforderung
 * machen.
 */
export function createMaterialOrder(companyId: string, order: NewMaterialOrder) {
  return anlegenMitKennung(ANFORDERUNGEN, companyId, crypto.randomUUID(), order);
}

/** Dasselbe, mit dem Ausgangsfach dahinter — für die Anforderung von der Baustelle. */
export function createMaterialOrderOhneEmpfang(companyId: string, order: NewMaterialOrder, kennung?: string) {
  return fachAnlegen(ANFORDERUNGEN, companyId, order as unknown as Record<string, unknown>, undefined, kennung);
}

/** Was im Regal liegt und was davon schon jemandem gehört — im Augenblick der Prüfung. */
export interface Regalstand {
  bestand: number;
  zugesagt: number;
  frei: number;
  angefordert: number;
  einheit: string;
}

/**
 * Was ein Statuswechsel bewirkt hat (Runde 7, R7-M3).
 *
 *   geaendert    wie gewünscht.
 *   veraltet     nichts geändert: die Anforderung stand nicht mehr auf dem
 *                Stand, den die Ansicht gesehen hat — jemand anderes war
 *                schneller, oder sie ist weg.
 *   fehlbestand  nichts geändert: „Abholbereit“ von Hand, aber im Regal ist
 *                nicht genug frei (R7-M2). Die Zahlen für die Rückfrage.
 */
export type StatusErgebnis =
  | { art: 'geaendert' }
  | { art: 'veraltet' }
  | ({ art: 'fehlbestand' } & Regalstand);

export interface StatusWie {
  /** Der Stand, den die Ansicht gesehen hat. Ohne ihn wird nicht verglichen. */
  von?: MaterialOrder['status'];
  /**
   * Beim Abholen („Erledigt“): der Quellort (M04a). Ohne ihn der Ort, an den
   * die Ware geliefert wurde, sonst das Hauptlager — der Aufruf wie bisher.
   */
  ort?: string | null;
  /** Nur nach der Rückfrage mit den Zahlen: „Abholbereit“ trotz Fehlbestand, mit Protokolleintrag. */
  trotzFehlbestand?: boolean;
  /** Beim Abholen (C7, E89): aus dem Lager (abgebucht, wie bisher) oder beim Händler mitgenommen (nicht abgebucht). */
  herkunft?: 'lager' | 'haendler';
  /**
   * Beim Abholen (M5): nur diese Menge. Weniger als angefordert spaltet den
   * abgeholten Teil ab; der Rest bleibt im selben Stand liegen. Ohne sie die
   * ganze Menge — der Aufruf wie bisher.
   */
  menge?: number;
  /**
   * Mit `menge`: die angeforderte Menge, wie die Ansicht sie zeigt. Der Stand
   * bleibt nach einer Teilabholung gleich; nur daran erkennt die Datenbank
   * einen zweiten Versuch (Prüfung 24.12.2026).
   */
  erwartet?: number;
  /**
   * Beim Abholen einer frei getippten Anforderung in anderer Einheit: wie viel
   * in der Einheit des Artikels aus dem Regal ging (`abholenFragen`). Nur sie
   * wird abgebucht.
   */
  mengeArtikel?: number;
}

/** Der Lagerartikel, in dessen Einheit beim Abholen gefragt wird. */
export interface AbholFrage {
  artikel: string;
  einheit: string;
  /** Wie viele davon eine Packung sind — ein Vorschlag, mehr nicht. */
  packung: number | null;
}

/**
 * BEI WELCHEN ANFORDERUNGEN IST DIE MENGE DES ARTIKELS ZU FRAGEN? Bei frei
 * getippten, deren Name ein Lagerartikel mit anderer Einheit ist („3 Pkg“,
 * geführt in Stk) und die direkt aus dem Regal kommen. Kennt die Datenbank
 * die Frage noch nicht, wird sie nicht gestellt und gebucht wie bisher.
 */
export async function abholenFragen(orderIds: readonly string[]): Promise<Map<string, AbholFrage>> {
  if (orderIds.length === 0) return new Map();
  const fragen = new Map<string, AbholFrage>();
  // Geblättert: eine still abgeschnittene Antwort hieße, dass die Sammelaktion ohne Frage falsch abbucht.
  for (let von = 0; ; von += SEITE) {
    const { data, error } = await derClient().rpc('anforderung_abholen_fragen', { p_orders: [...orderIds] }).range(von, von + SEITE - 1);
    if (error?.code === 'PGRST202') return new Map();
    if (error) throw new Error(error.message);
    const teil = (data ?? []) as Array<{ id: string; artikel: string; einheit: string; verpackungseinheit: number | null }>;
    for (const z of teil) {
      fragen.set(z.id, { artikel: z.artikel, einheit: z.einheit, packung: z.verpackungseinheit == null ? null : Number(z.verpackungseinheit) });
    }
    if (teil.length < SEITE) return fragen;
  }
}

/**
 * Status ändern — nur, wenn die Anforderung noch auf dem Stand `von` steht.
 *
 * „Erledigt“ geht über `anforderung_abschliessen`: dabei wird der Bestand
 * abgezogen, atomar und idempotent (die Datenbankfunktion sperrt die Zeile,
 * zwei gleichzeitige Abschlüsse ziehen nicht doppelt ab). Alles andere über
 * `anforderung_status_setzen`, die beim Weg auf „Abholbereit“ dieselbe
 * Lagerprüfung macht wie „Aus Lager“.
 *
 * Beide sagen, ob sich etwas geändert hat. Vorher kam von einem Schreiben,
 * das nichts mehr traf, dieselbe Erfolgsmeldung wie von einem, das traf.
 */
export async function updateOrderStatus(
  orderId: string,
  newStatus: MaterialOrder['status'],
  wie: StatusWie = {},
): Promise<StatusErgebnis> {
  if (newStatus === 'Erledigt') {
    const { data, error } = await derClient().rpc('anforderung_abschliessen', {
      p_order: orderId,
      p_status: wie.von ?? null,
      ...(wie.ort ? { p_ort: wie.ort } : {}),
      ...(wie.herkunft ? { p_herkunft: wie.herkunft } : {}),
      ...(wie.menge != null ? { p_menge: wie.menge } : {}),
      ...(wie.menge != null && wie.erwartet != null ? { p_erwartet: wie.erwartet } : {}),
      ...(wie.mengeArtikel != null ? { p_menge_artikel: wie.mengeArtikel } : {}),
    });
    if (error) throw new Error(error.message);
    return Number(data ?? 0) > 0 ? { art: 'geaendert' } : { art: 'veraltet' };
  }
  const { data, error } = await derClient().rpc('anforderung_status_setzen', {
    p_id: orderId,
    p_von: wie.von ?? null,
    p_nach: newStatus,
    p_trotz_fehlbestand: wie.trotzFehlbestand === true,
  });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as Record<string, unknown>;
  if (r.ergebnis === 'geaendert') return { art: 'geaendert' };
  if (r.ergebnis === 'fehlbestand') {
    return {
      art: 'fehlbestand',
      bestand: Number(r.bestand) || 0,
      zugesagt: Number(r.zugesagt) || 0,
      frei: Number(r.frei) || 0,
      angefordert: Number(r.angefordert) || 0,
      einheit: String(r.einheit ?? 'Stk'),
    };
  }
  return { art: 'veraltet' };
}

/**
 * DER BESTELLER ZIEHT ZURÜCK (M5, 16.11.2026) — solange das Lager nicht
 * entschieden hat, woher das Material kommt (`anforderung_zurueckziehen`).
 * `false`: inzwischen hat das Lager sie in Arbeit (oder sie ist weg).
 */
export async function anforderungZurueckziehen(orderId: string): Promise<boolean> {
  const { data, error } = await derClient().rpc('anforderung_zurueckziehen', { p_id: orderId });
  if (error) throw new Error(error.message);
  return (data as { ergebnis?: string } | null)?.ergebnis === 'zurueckgezogen';
}

/**
 * DIE MENGE ÄNDERN, SOLANGE „OFFEN“ (M5) — die Regel dafür steht seit jeher
 * in der Datenbank (`app.anforderung_besitzer_offen`); nur auf genau diesem
 * Stand. `false`: inzwischen in Arbeit. Die Mengenprüfung je Einheit macht
 * die Datenbank (`app.anforderung_menge_pruefen`).
 */
export async function anforderungMengeAendern(orderId: string, menge: number): Promise<boolean> {
  const { data, error } = await derClient()
    .from(ANFORDERUNGEN)
    .update({ quantity: menge })
    .eq('id', orderId)
    .eq('status', 'Offen')
    .eq('processed', false)
    .is('beschaffung', null)
    .select('id');
  if (error) throw new Error(error.message);
  eigeneAenderung(ANFORDERUNGEN);
  return (data ?? []).length > 0;
}

/** Was für eine Baustelle höchstens zurück kann (M7) — siehe `retoure_rahmen`. */
export interface RetoureRahmen {
  ausgegeben: number;
  zurueck: number;
  hoechstens: number;
  /** Eine dieser Ausgaben steht schon auf einer gültigen Rechnung. */
  verrechnet: boolean;
  /** Die Rechnungen — nur für wer Rechnungen sieht. */
  rechnungen?: string[];
}

/**
 * RETOURE MIT BAUSTELLE (M7, 16.11.2026): wie viel höchstens zurück kann
 * (ausgegeben minus schon zurück) und ob die Ware schon verrechnet ist.
 * `null` ohne Baustelle — dann gilt keine Grenze.
 */
export async function retoureRahmen(
  baustelle: string, materialId: string | null, name: string,
): Promise<RetoureRahmen | null> {
  const { data, error } = await derClient().rpc('retoure_rahmen', {
    p_baustelle: baustelle, p_material: materialId, p_name: name,
  });
  if (error) throw new Error(error.message);
  if (!data) return null;
  const d = data as Record<string, unknown>;
  return {
    ausgegeben: Number(d.ausgegeben) || 0,
    zurueck: Number(d.zurueck) || 0,
    hoechstens: Number(d.hoechstens) || 0,
    verrechnet: d.verrechnet === true,
    ...(Array.isArray(d.rechnungen) ? { rechnungen: d.rechnungen.map(String) } : {}),
  };
}

/**
 * DAS LAGER NIMMT EINE RETOURE AN (M7): mit der Menge, die ankam, und dem
 * Zustand am Regal; erst jetzt wird „neu“ gutgeschrieben. `false`:
 * inzwischen angenommen oder gelöscht.
 */
export async function retoureAnnehmen(
  orderId: string, menge?: number, zustand?: 'neu' | 'gebraucht' | 'defekt',
): Promise<boolean> {
  const { data, error } = await derClient().rpc('retoure_annehmen', {
    p_id: orderId,
    ...(menge != null ? { p_menge: menge } : {}),
    ...(zustand ? { p_zustand: zustand } : {}),
  });
  if (error) throw new Error(error.message);
  return (data as { ergebnis?: string } | null)?.ergebnis === 'angenommen';
}

/**
 * Nachträglich eilig — oder nicht mehr (17 F). Über eine eigene
 * Datenbankfunktion: der Besteller darf es auch, wenn das Lager die
 * Anforderung schon in Arbeit hat, und dann nur dieses eine Feld.
 */
export async function anforderungEiligSetzen(orderId: string, eilig: boolean) {
  const { error } = await derClient().rpc('anforderung_eilig_setzen', { p_id: orderId, p_eilig: eilig });
  if (error) throw new Error(error.message);
}

/**
 * Retoure: Beleg und Gutschrift in EINEM Schritt.
 *
 * Vorher wurde erst der Beleg geschrieben und danach der Bestand
 * gutgeschrieben. Scheiterte der zweite Vorgang, stand der Beleg schon da und
 * der Bestand war nicht erhöht; die Ansicht meldete „konnte nicht erfasst
 * werden", was nicht stimmte. Wer es noch einmal versuchte, legte einen
 * zweiten Beleg an.
 */
export async function createReturn(
  companyId: string,
  ret: Omit<NewMaterialOrder, 'status' | 'transactionType'> & { condition: string },
  /** Der Zielort (M04a); ohne ihn ins Hauptlager — der Beleg wie bisher. */
  ortId?: string | null,
  /**
   * Die Kennung des Belegs — EINMAL je geöffnetem Formular erzeugt und bei
   * jedem erneuten Versuch dieselbe. Riss nach dem Senden das Netz ab, legt
   * ein zweiter Tipp so keinen zweiten Beleg mit zweiter Gutschrift an: die
   * Datenbank erkennt die Kennung und bucht nichts noch einmal.
   */
  kennung: string = crypto.randomUUID(),
): Promise<string> {
  // Auch die Retoure bekommt ihre Kennung vom Gerät — siehe oben.
  const beleg = {
    ...objektAlsZeile(ANFORDERUNGEN, ret),
    id: kennung,
    company_id: companyId,
    ...(ortId ? { lagerort_id: ortId } : {}),
  };
  const { data, error } = await derClient().rpc('retoure_anlegen', { p_beleg: beleg });
  if (error) throw new Error(error.message);
  return String(data);
}

export function deleteOrder(orderId: string) {
  return loeschen(ANFORDERUNGEN, orderId);
}

/** Eine Zeile der Gegenbuchung beim Löschen — mit Vorzeichen: + zurück ins Lager, − wieder heraus. */
export interface Gegenbuchung {
  materialId: string;
  name: string;
  einheit: string;
  /** `null`: das Hauptlager. */
  ortId: string | null;
  ort: string;
  menge: number;
}

/**
 * Was das Löschen einer Anforderung oder Retoure bewirkt.
 *
 *   moeglich    gelöscht wird mit dieser Gegenbuchung (leer: der Bestand
 *               bleibt, wie er ist). `erwartet` geht beim Löschen mit — die
 *               Datenbank löscht nur auf genau diesem Stand.
 *   geloescht   gelöscht, mit dieser Gegenbuchung.
 *   abgewiesen  nicht sauber möglich, mit Grund (abgerechnet, ohne Beleg im
 *               Bewegungsprotokoll, Gutschrift nicht mehr am Ort).
 *   veraltet    weg, oder inzwischen eine andere Gegenbuchung.
 */
export type LoeschStand =
  | { art: 'moeglich'; gegenbuchung: Gegenbuchung[]; erwartet: unknown }
  | { art: 'geloescht'; gegenbuchung: Gegenbuchung[] }
  | { art: 'abgewiesen'; grund: string }
  | { art: 'veraltet' };

function loeschStandAus(d: Record<string, unknown>): LoeschStand {
  if (d.ergebnis === 'abgewiesen') return { art: 'abgewiesen', grund: String(d.grund ?? '') };
  if (d.ergebnis !== 'moeglich' && d.ergebnis !== 'geloescht') return { art: 'veraltet' };
  const roh = Array.isArray(d.gegenbuchung) ? (d.gegenbuchung as Record<string, unknown>[]) : [];
  const gegenbuchung = roh.map((z) => ({
    materialId: String(z.material_id ?? ''),
    name: String(z.name ?? ''),
    einheit: String(z.einheit ?? 'Stk'),
    ortId: z.ort_id ? String(z.ort_id) : null,
    ort: String(z.ort ?? ''),
    menge: Number(z.menge) || 0,
  }));
  if (d.ergebnis === 'geloescht') return { art: 'geloescht', gegenbuchung };
  // Die Liste unverändert zurück: die Datenbank vergleicht sie mit ihrer eigenen.
  return { art: 'moeglich', gegenbuchung, erwartet: d.gegenbuchung ?? [] };
}

/**
 * LÖSCHEN, ERST GEPRÜFT (`anforderung_loeschen`): was eine verbuchte Zeile
 * im Bestand bewirkt hat, wird beim Löschen zurückgebucht — und die
 * Rückfrage nennt es vorher. Bis 09.11.2026 löschte die Ansicht an der
 * Tabelle: die Zeile fiel aus dem Rechnungsvorschlag, der Bestand blieb.
 */
export async function anforderungLoeschenPruefen(orderId: string): Promise<LoeschStand> {
  const { data, error } = await derClient().rpc('anforderung_loeschen', { p_id: orderId, p_ausfuehren: false });
  if (error) throw new Error(error.message);
  return loeschStandAus((data ?? {}) as Record<string, unknown>);
}

/** Löschen — nur auf dem Stand, den die Prüfung gezeigt hat (`erwartet` aus `anforderungLoeschenPruefen`). */
export async function anforderungLoeschen(orderId: string, erwartet: unknown): Promise<LoeschStand> {
  const { data, error } = await derClient().rpc('anforderung_loeschen', {
    p_id: orderId,
    p_ausfuehren: true,
    p_erwartet: erwartet ?? [],
  });
  if (error) throw new Error(error.message);
  return loeschStandAus((data ?? {}) as Record<string, unknown>);
}

export function listOpenOrders(companyId: string) {
  return abfragen<MaterialOrder>(ANFORDERUNGEN, companyId, {
    wo: [{ art: 'in', feld: 'status', werte: OFFEN }],
  });
}

export function listOwnOpenOrders(companyId: string, uid: string) {
  return abfragen<MaterialOrder>(ANFORDERUNGEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'in', feld: 'status', werte: OFFEN },
    ],
  });
}

/**
 * Was jemand selbst für eine Baustelle abgeholt hat, erledigt zwischen `abIso`
 * und `bisIso` — die Vorschläge am Schein (C2, E89). Neueste zuerst.
 */
export function eigeneAbgeholt(companyId: string, uid: string, projectNumber: string, abIso: string, bisIso: string) {
  return abfragen<MaterialOrder>(ANFORDERUNGEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'gleich', feld: 'projectNumber', wert: projectNumber },
      { art: 'gleich', feld: 'status', wert: 'Erledigt' },
      { art: 'gleich', feld: 'transactionType', wert: 'order' },
      { art: 'ab', feld: 'erledigtAm', wert: abIso },
      { art: 'bis', feld: 'erledigtAm', wert: bisIso },
    ],
    sortiere: { feld: 'erledigtAm', absteigend: true },
    grenze: 100,
  });
}

/**
 * Was das Lager für eine Baustelle ausgegeben hat und noch nicht abgerechnet
 * ist (23.10.2026): abgeholte Anforderungen, eingeladene Rüstlisten,
 * Retouren negativ. Nur für wer Rechnungen schreibt; gerechnet in der
 * Datenbank (`ausgegebenes_material`), weil Anforderungen und Rüstlisten
 * sonst nicht für die Buchhaltung lesbar sind.
 */
export async function ausgegebenesMaterial(projectNumber: string): Promise<Ausgabe[]> {
  type Zeile = {
    art: Ausgabe['art']; beleg_id: string; datum: string; material_id: string | null;
    name: string; einheit: string | null; menge: number;
  };
  // Seitenweise (N-L-1): über 1.000 Ausgaben einer Baustelle fehlten sonst im Vorschlag der Rechnung.
  const zeilen = einmalJeBeleg(await rpcAlle<Zeile>('ausgegebenes_material', { p_baustelle: projectNumber }));
  return zeilen.map((z) => ({
    art: z.art,
    belegId: z.beleg_id,
    datum: z.datum,
    materialId: z.material_id,
    name: z.name,
    einheit: z.einheit,
    menge: Number(z.menge) || 0,
  }));
}

/**
 * Jede Ausgabe einmal (L-1): `rpcAlle` fragt je Seite neu, und zwischen zwei
 * Seiten kann eine Zeile ihren Tag wechseln (`coalesce(erledigt_am,
 * updated_at)`) und an der Seitengrenze zweimal ankommen. Art und Beleg
 * kennzeichnen eine Ausgabe eindeutig.
 */
function einmalJeBeleg<Z extends { art: string; beleg_id: string }>(zeilen: Z[]): Z[] {
  const gesehen = new Set<string>();
  return zeilen.filter((z) => {
    const schluessel = `${z.art}|${z.beleg_id}`;
    if (gesehen.has(schluessel)) return false;
    gesehen.add(schluessel);
    return true;
  });
}

/** Eine Ausgabe mit dem Einkaufspreis, der beim Ausgeben galt (M8) — `null`: nicht festgehalten. */
export type AusgabeMitPreis = Omit<Ausgabe, 'belegId'> & { einkaufspreis?: number | null };

/**
 * Was das Lager für mehrere Baustellen je ausgegeben hat — über die ganze
 * Laufzeit, ohne Rechnungsgrenze (Befund 09.11.2026). Für die
 * Nachkalkulation: sie fragt, was das Material gekostet hat, nicht was noch
 * zu verrechnen ist (`ausgegebenes_material_gesamt`). Je Baustelle unter
 * ihrer Nummer ohne „PR-“, in Kleinschrift.
 */
export async function ausgegebenesMaterialGesamt(
  projectNumbers: readonly string[],
): Promise<Map<string, AusgabeMitPreis[]>> {
  type Zeile = {
    baustelle: string; art: Ausgabe['art']; datum: string; material_id: string | null;
    name: string; einheit: string | null; menge: number; einkaufspreis?: number | null; beleg_id: string;
  };
  const raus = new Map<string, AusgabeMitPreis[]>();
  const nummern = [...new Set(projectNumbers.filter((n) => n && n.trim()))];
  if (nummern.length === 0) return raus;
  // Seitenweise (L-1, M-2): 25 Baustellen kamen in EINER Antwort und wurden bei 1.000 Zeilen still abgeschnitten.
  const zeilen = einmalJeBeleg(await rpcAlle<Zeile>('ausgegebenes_material_gesamt', { p_baustellen: nummern }));
  for (const z of zeilen) {
    const liste = raus.get(z.baustelle) ?? [];
    liste.push({
      art: z.art, datum: z.datum, materialId: z.material_id, name: z.name, einheit: z.einheit,
      menge: Number(z.menge) || 0,
      // M8: der Einkaufspreis zum Zeitpunkt der Ausgabe — fehlt bei Altdaten und für wer ihn nicht sieht.
      einkaufspreis: z.einkaufspreis == null ? null : Number(z.einkaufspreis),
    });
    raus.set(z.baustelle, liste);
  }
  return raus;
}

/** „Laufend“ aus der Datenbank (`anforderungen_laufend`): je Gruppe Zahl und erste Zeilen. */
export interface AnforderungenLaufend {
  gruppen: { status: MaterialOrder['status']; anzahl: number; zeilen: WithId<MaterialOrder>[] }[];
  /** Die Baustellen aller offenen Anforderungen — für die Auswahl „Baustelle“. */
  projekte: string[];
  /** Noch nicht bestellt auf der Einkaufsliste — die Zahl am Reiter „Einkauf“. */
  zuBestellen: number;
}

/**
 * NUR, WAS „LAUFEND“ ZEIGT (Durchsicht 15.11.2026, Budget B3): vorher kam
 * jede offene Anforderung als Live-Liste (gewachsener Bestand: 160), um je
 * Gruppe 20 zu zeigen. Die Datenbank filtert wie die Startseite, zählt je
 * Gruppe und gibt die ersten `anzahl[Status]` (Eil zuerst, dann die älteste).
 */
export async function anforderungenLaufend(f: {
  heute: string;
  jetzt: number;
  filter?: string | null;
  projekt?: string | null;
  anzahl: Record<string, number>;
}): Promise<AnforderungenLaufend> {
  const { data, error } = await derClient().rpc('anforderungen_laufend', {
    p_heute: f.heute,
    p_jetzt: new Date(f.jetzt).toISOString(),
    p_filter: f.filter || null,
    p_projekt: f.projekt || null,
    p_anzahl: f.anzahl,
  });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { gruppen?: { status: string; anzahl: number; zeilen: Record<string, unknown>[] }[]; projekte?: string[]; zu_bestellen?: number };
  return {
    gruppen: (d.gruppen ?? []).map((g) => ({
      status: g.status as MaterialOrder['status'],
      anzahl: Number(g.anzahl),
      zeilen: (g.zeilen ?? []).map((z) => zeileAlsObjekt<WithId<MaterialOrder>>(ANFORDERUNGEN, z)),
    })),
    projekte: d.projekte ?? [],
    zuBestellen: Number(d.zu_bestellen ?? 0),
  };
}

/**
 * Meldet Änderungen an den Anforderungen des Betriebs — gebündelt nach einer
 * Sekunde und nach jedem Wiederaufbau des Kanals. „Laufend“ fragt dann neu;
 * die Zeilen kommen nicht über den Kanal.
 */
export function anforderungenBeobachten(companyId: string, beiAenderung: () => void): () => void {
  let geplant: ReturnType<typeof setTimeout> | undefined;
  const bald = () => {
    if (geplant) return;
    geplant = setTimeout(() => {
      geplant = undefined;
      beiAenderung();
    }, 1000);
  };
  const stopp = kanalHalten({
    tabelle: ANFORDERUNGEN,
    filter: `company_id=eq.${companyId}`,
    beiAenderung: bald,
    beiBereit: bald,
    beiEigener: bald,
    client: derClient(),
  });
  return () => {
    if (geplant) clearTimeout(geplant);
    stopp();
  };
}

export interface ZuletztArtikel {
  materialId: string;
  /** Die Menge der letzten Anforderung — als Erinnerung, nicht als Vorgabe. */
  menge: number;
  am: number | null;
}

export interface ZuletztAngefordert {
  artikel: ZuletztArtikel[];
  /** Die Artikel dieser Baustelle — sonst die der letzten Tage. */
  fuerBaustelle: boolean;
}

/** Die zuletzt selbst angeforderten Katalogartikel (`zuletzt_angefordert`) — über alle eigenen Anforderungen, nie über fremde. */
export async function zuletztAngefordert(projectNumber: string, tage: number, anzahl: number): Promise<ZuletztAngefordert> {
  // Als GET: nur das wiederholt postgrest-js nach einem Aussetzer.
  const { data, error } = await derClient().rpc(
    'zuletzt_angefordert', { p_projekt: projectNumber, p_tage: tage, p_anzahl: anzahl }, { get: true },
  );
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { fuer_baustelle?: boolean; artikel?: { material_id: string; menge: number | null; am: string | null }[] };
  return {
    fuerBaustelle: !!d.fuer_baustelle,
    artikel: (d.artikel ?? []).map((a) => ({ materialId: a.material_id, menge: Number(a.menge) || 0, am: a.am ? Date.parse(a.am) : null })),
  };
}
