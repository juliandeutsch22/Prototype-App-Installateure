/**
 * Kundenstammdaten.
 *
 * Der Kunde war bis hierher ein Textfeld an der Baustelle. Diese Sammlung
 * macht ihn zu einem eigenen Datensatz — Grundlage für Kundenhistorie,
 * Wartungsverträge und ein Mahnwesen, das über die einzelne Rechnung
 * hinausgeht.
 *
 * DIESE DATEI IST NUR NOCH DIE WEICHE. Die Arbeit steht in
 * `pg/customers.ts`; hier stehen die Signaturen, auf die sich die Ansichten
 * verlassen.
 *
 * Die Signaturen hier sind der Vertrag mit den Ansichten — siehe
 * `tests/unit/datenschichtVertrag.test.ts`. Sie ändern sich beim Umzug nicht.
 */
import type { Customer, Project, UidPruefung } from '@/types';
import { KUNDEN_GRENZE } from '@/lib/listengrenzen';
import type { WithId } from './core';
import * as pg from './pg/customers';

export type NewCustomer = Omit<Customer, 'id' | 'companyId' | 'createdAt'>;

export function listCustomers(companyId: string, max = KUNDEN_GRENZE): Promise<WithId<Customer>[]> {
  return pg.listCustomers(companyId, max);
}

export function listCustomersByIds(companyId: string, ids: string[]): Promise<WithId<Customer>[]> {
  return pg.listCustomersByIds(companyId, ids);
}

/** Die Kunden zu Namen — für Belege, die ihren Kunden nur beim Namen kennen (siehe `pg/customers.ts`). */
export function kundenNachNamen(companyId: string, namen: readonly string[]): Promise<WithId<Customer>[]> {
  return pg.kundenNachNamen(companyId, namen);
}

export function listProjectsForCustomer(
  companyId: string, customerId: string, max = 100,
): Promise<WithId<Project>[]> {
  return pg.listProjectsForCustomer(companyId, customerId, max);
}

/** Wie viele Baustellen ein Kunde hat (A12) — siehe `pg.zaehleProjekteDesKunden`. */
export function zaehleProjekteDesKunden(companyId: string, customerId: string): Promise<number> {
  return pg.zaehleProjekteDesKunden(companyId, customerId);
}

export function listUnlinkedProjectsByName(
  companyId: string, customerName: string, max = 50,
): Promise<WithId<Project>[]> {
  return pg.listUnlinkedProjectsByName(companyId, customerName, max);
}

export function createCustomer(companyId: string, c: NewCustomer, kennung?: string): Promise<string> {
  return pg.createCustomer(companyId, c, kennung);
}

export function updateCustomer(
  companyId: string, id: string, data: Partial<NewCustomer>, stand?: number,
): Promise<number> {
  return pg.updateCustomer(companyId, id, data, stand);
}

export function deleteCustomer(companyId: string, id: string): Promise<void> {
  return pg.deleteCustomer(companyId, id);
}

export function assignProjectToCustomer(
  projectId: string, customerId: string, customerName: string,
): Promise<void> {
  return pg.assignProjectToCustomer(projectId, customerId, customerName);
}

export type { WithId };

/**
 * Kunden suchen.
 *
 * DIE SUCHE LÄUFT IN DER DATENBANK, über den ganzen Bestand, und findet auch
 * mitten im Wort. Bis zum Umzug lud die App die ersten `max` Zeilen und
 * filterte im Browser: was dahinter lag, war unauffindbar, und die Ansicht
 * sagte nichts dazu.
 *
 * Der Unterschied ist der Grund für den Umzug und nicht sein Nebenprodukt.
 */
export function searchCustomers(
  companyId: string, begriff: string, max = KUNDEN_GRENZE,
): Promise<WithId<Customer>[]> {
  return pg.searchCustomers(companyId, begriff, max);
}

/** Welche dieser Kunden es schon gibt (Stellen in der Liste) — für den Probelauf des Imports. */
export function kundenVorhanden(kunden: Pick<NewCustomer, 'name'>[]): Promise<number[]> {
  return pg.kundenVorhanden(kunden);
}

/** Kunden aus einer Datei übernehmen — alle oder keiner, vorhandene übersprungen. */
export function kundenEinspielen(
  kunden: NewCustomer[],
): Promise<{ angelegt: number; uebersprungen: number }> {
  return pg.kundenEinspielen(kunden);
}

/** Kunden ohne Kundenart — „Kundenart prüfen“ (Runde 3, M10). */
export function kundenOhneKundenart(companyId: string, max = KUNDEN_GRENZE, begriff = ''): Promise<WithId<Customer>[]> {
  return pg.kundenOhneKundenart(companyId, max, begriff);
}

/** Kunden, deren Anschrift zu prüfen ist (M12). */
export function kundenAdressePruefen(companyId: string, max = KUNDEN_GRENZE, begriff = ''): Promise<WithId<Customer>[]> {
  return pg.kundenAdressePruefen(companyId, max, begriff);
}

/** Wie viele Kunden zu prüfen sind (Anschrift, Kundenart) — über den ganzen Bestand. */
export function kundenZuPruefenAnzahl(companyId: string): Promise<{ adressePruefen: number; ohneKundenart: number }> {
  return pg.kundenZuPruefenAnzahl(companyId);
}

/** Die nächste freie Kundennummer — ein Vorschlag (M12). */
export function naechsteKundennummer(): Promise<string> {
  return pg.naechsteKundennummer();
}

/** Die VIES-Abfragen eines Kunden, neueste zuerst. */
export function listUidPruefungen(companyId: string, customerId: string): Promise<UidPruefung[]> {
  return pg.listUidPruefungen(companyId, customerId);
}

/** Die gespeicherte UID des Kunden bei VIES prüfen; das Ergebnis wird festgehalten. */
export function uidBeiViesPruefen(customerId: string): Promise<{ pruefung: UidPruefung; hinweis?: string }> {
  return pg.uidBeiViesPruefen(customerId);
}

export type {
  KundenZahlen, KundenUeberNamen, ZusammenfuehrenVorschau, Stammfeld, StammfeldHerkunft, ZusammenfuehrenErgebnis,
} from './pg/customers';

/** Was beim Zusammenführen zweier Kunden wohin wandert (F9) — ändert nichts. */
export function kundenZusammenfuehrenVorschau(bleibt: string, geht: string): Promise<pg.ZusammenfuehrenVorschau> {
  return pg.kundenZusammenfuehrenVorschau(bleibt, geht);
}

/** Zwei Kunden zusammenführen (F9) — alles oder nichts, mit dem Stand der Vorschau. */
export function kundenZusammenfuehren(
  bleibt: string,
  geht: string,
  felder: Partial<Record<pg.Stammfeld, pg.StammfeldHerkunft>>,
  stand: string,
): Promise<pg.ZusammenfuehrenErgebnis> {
  return pg.kundenZusammenfuehren(bleibt, geht, felder, stand);
}
