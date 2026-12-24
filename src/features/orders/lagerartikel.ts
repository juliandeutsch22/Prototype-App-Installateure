import type { Company, Material } from '@/types';

/**
 * Die Vorgabe für „knapp ohne Mindestmenge“ — dieselbe Zahl wie
 * `LOW_STOCK_THRESHOLD` und wie die Spalte `companies.lager_knapp_grenze`
 * ab Werk. Hier eigens, damit diese Regeln ohne die Datenschicht auskommen.
 */
export const KNAPP_VORGABE = 5;

/**
 * Katalog und Lager getrennt (Testbericht 30.09.2026, M30).
 *
 * Ein Katalogartikel ist nicht von selbst ein Lagerartikel: nach einem
 * DATANORM-Import stünden sonst zehntausende Artikel mit Bestand null in der
 * Lagerliste. Geführt wird, was „im Lager führen“ trägt — die Datenbank setzt
 * das, sobald bewusst Bestand ins Lager kommt; Kommissionsware für eine
 * Anforderung macht keinen Lagerartikel (M6).
 *
 * Ein Datensatz ohne Angabe (ältere Zwischenstände, Vorschau) gilt als
 * geführt: so stand er vorher im Lager, und so bleibt er dort.
 */
export function imLager(m: Pick<Material, 'lagerartikel'>): boolean {
  return m.lagerartikel !== false;
}

/**
 * Knapp ist ein Artikel unter seiner Mindestmenge; ohne Mindestmenge, wenn
 * höchstens `grenze` frei sind (G8). `grenze` ist `null`, wenn der Betrieb
 * „knapp ohne Mindestmenge“ ausgeschaltet hat (M-15): dann warnt nur die
 * Mindestmenge.
 *
 * Ein ausgelaufener Artikel ist nie knapp (M9, Entscheidung 15.11.2026): er
 * wird nicht mehr nachbestellt, die Warnung forderte genau das. Dieselbe
 * Regel rechnet die Datenbank für die Startseite (`lager_knapp`).
 */
export function istKnapp(frei: number, m: Pick<Material, 'mindestmenge' | 'ausgelaufen'>, grenze: number | null): boolean {
  if (m.ausgelaufen) return false;
  if (m.mindestmenge != null) return frei < m.mindestmenge;
  return grenze != null && frei <= grenze;
}

/**
 * „KNAPP OHNE MINDESTMENGE“ DES BETRIEBS (M-15, Durchsicht 23.11.2026): bis
 * hierher stand an elf Stellen die feste 5. Jetzt die Einstellung je Betrieb;
 * `null` heißt „aus“. Solange der Betrieb nicht geladen ist (oder eine
 * Datenbank vor der Einstellung antwortet), gilt die Vorgabe 5 — dieselbe
 * Zahl wie vorher.
 */
export function knappGrenze(company: Pick<Company, 'lagerKnappGrenze'> | null | undefined): number | null {
  if (!company || company.lagerKnappGrenze === undefined) return KNAPP_VORGABE;
  return company.lagerKnappGrenze === null ? null : Number(company.lagerKnappGrenze);
}

/** Der Satz zur Regel — für Hilfe und Artikelfenster. */
export function knappRegelText(grenze: number | null): string {
  return grenze === null
    ? 'unter der Mindestmenge (ohne Mindestmenge warnt das Lager nicht)'
    : `unter der Mindestmenge, ohne Mindestmenge höchstens ${String(grenze).replace('.', ',')} frei`;
}
