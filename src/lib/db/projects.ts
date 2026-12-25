/**
 * Baustellen.
 *
 * Nur die Weiche — siehe `fs/projects.ts` und `pg/projects.ts`. Die
 * Signaturen hier sind der Vertrag mit den Ansichten.
 */
import type { Project } from '@/types';
import { BAUSTELLEN_AUSWAHL_GRENZE } from '@/lib/listengrenzen';
import type { WithId } from './core';
import * as pg from './pg/projects';

export type NewProject = Omit<Project, 'id' | 'companyId' | 'createdAt'>;

export function listActiveProjects(
  companyId: string, max = BAUSTELLEN_AUSWAHL_GRENZE, fuer?: string,
): Promise<WithId<Project>[]> {
  return pg.listActiveProjects(companyId, max, fuer);
}

export function listProjectsByNumbers(
  companyId: string, numbers: string[],
): Promise<WithId<Project>[]> {
  return pg.listProjectsByNumbers(companyId, numbers);
}

export function listProjectsByIds(
  companyId: string, ids: string[],
): Promise<WithId<Project>[]> {
  return pg.listProjectsByIds(companyId, ids);
}

export function listRecentProjects(companyId: string, max: number): Promise<WithId<Project>[]> {
  return pg.listRecentProjects(companyId, max);
}

export function listProjectsForEmployee(
  companyId: string, uid: string,
): Promise<WithId<Project>[]> {
  return pg.listProjectsForEmployee(companyId, uid);
}

export function subscribeRecentProjects(
  companyId: string,
  max: number,
  cb: (rows: WithId<Project>[]) => void,
  onError: (e: Error) => void,
): () => void {
  return pg.subscribeRecentProjects(companyId, max, cb, onError);
}

/**
 * Ein VORSCHLAG für die nächste Baustellennummer — `null`, wenn keiner geht.
 *
 * `null` HEISST „KEIN VORSCHLAG" UND IST KEIN FEHLER. Wer den Zähler nicht
 * ziehen darf oder ihn gerade nicht erreicht, bekommt ein leeres Feld und
 * tippt die Nummer. Zu werfen wäre hier falsch: die Nummer ist ein Vorschlag,
 * und ein Vorschlag, der die ganze Ansicht mitreisst, ist keiner.
 */
export async function reserveProjectNumber(
  companyId: string, opts: { seedFrom: number; praefix?: string },
): Promise<string | null> {
  try {
    return await pg.reserveProjectNumber(companyId, opts);
  } catch {
    return null;
  }
}

export function createProject(companyId: string, p: NewProject, kennung?: string): Promise<string> {
  return pg.createProject(companyId, p, kennung);
}

/** Was beim Ändern mitgeht — `null` leert Abrechnungsart und Stundenbudget (siehe `pg/projects.ts`). */
export type ProjektAenderung = pg.ProjektAenderung;

export function updateProject(id: string, data: ProjektAenderung, stand?: number): Promise<void> {
  return pg.updateProject(id, data, stand);
}

export function baustelleUmnummern(id: string, neu: string, stand?: number): Promise<number | undefined> {
  return pg.baustelleUmnummern(id, neu, stand);
}

export function deleteProject(id: string): Promise<void> {
  return pg.deleteProject(id);
}

/**
 * Baustellen suchen.
 *
 * DIE SUCHE LÄUFT IN DER DATENBANK, über den ganzen Bestand, und findet auch
 * mitten im Wort. Bis zum Umzug lud die App die ersten `max` Zeilen und
 * filterte im Browser: was dahinter lag, war unauffindbar, und die Ansicht
 * sagte nichts dazu.
 *
 * Der Unterschied ist der Grund für den Umzug und nicht sein Nebenprodukt.
 */
export function searchProjects(
  companyId: string, begriff: string, max = 300,
): Promise<WithId<Project>[]> {
  return pg.searchProjects(companyId, begriff, max);
}

export type { Materialstand } from './pg/projects';

/** Der Materialstand einer Baustelle — siehe `pg.baustelleMaterialstand`. */
export function baustelleMaterialstand(companyId: string, projectNumber: string) {
  return pg.baustelleMaterialstand(companyId, projectNumber);
}

export type { BaustellenVerwendung } from './pg/projects';

/** Was an einer Baustelle hängt (A1) — siehe `pg.baustelleVerwendung`. */
export function baustelleVerwendung(id: string): Promise<pg.BaustellenVerwendung> {
  return pg.baustelleVerwendung(id);
}

/** Die laufenden Baustellen eines Kunden (A3) — siehe `pg.listLaufendeDesKunden`. */
export function listLaufendeDesKunden(companyId: string, customerId: string, max: number): Promise<WithId<Project>[]> {
  return pg.listLaufendeDesKunden(companyId, customerId, max);
}

export type { AbschlussLage } from './pg/projects';

/** Was vor dem Abschließen offen ist (A11) — siehe `pg.baustelleAbschlussLage`. */
export function baustelleAbschlussLage(id: string): Promise<pg.AbschlussLage> {
  return pg.baustelleAbschlussLage(id);
}

/** Eine Baustelle abschließen (A11) — siehe `pg.baustelleAbschliessen`. */
export function baustelleAbschliessen(id: string): Promise<pg.AbschlussLage> {
  return pg.baustelleAbschliessen(id);
}

export type { BaustellenListe } from './pg/projects';

/** Die Baustellenliste: je Gruppe Zahl und gezeigte Seite — siehe `pg.baustellenListe`. */
export function baustellenListe(f: Parameters<typeof pg.baustellenListe>[0]): Promise<pg.BaustellenListe> {
  return pg.baustellenListe(f);
}

/** Budgetstand über alle aktiven Baustellen — siehe `pg.baustellenBudgetLage`. */
export function baustellenBudgetLage(abProzent: number): Promise<{ ueber: number; nah: number; nummern: string[] }> {
  return pg.baustellenBudgetLage(abProzent);
}

/** Meldet Änderungen an den Baustellen — siehe `pg.baustellenBeobachten`. */
export function baustellenBeobachten(companyId: string, beiAenderung: () => void): () => void {
  return pg.baustellenBeobachten(companyId, beiAenderung);
}

export type { Leistungsumfang, UmfangZeile } from './pg/projects';
/** Was vereinbart ist, ohne Preise — höchstens 500 Baustellen je Anfrage (A-10). */
export function listLeistungsumfang(projektIds: string[]): Promise<pg.Leistungsumfang[]> {
  return pg.listLeistungsumfang(projektIds);
}

export type { BaustellenAbschnitt, StartseiteBaustellen, StartseiteBudget, OhneEinsatzZeitraum } from './pg/projects';

/** Die Baustellenzahlen der Startseite (P-3) — siehe `pg.startseiteBaustellen`. */
export function startseiteBaustellen(heute: string, je: number): Promise<pg.StartseiteBaustellen> {
  return pg.startseiteBaustellen(heute, je);
}

/** „Am Budgetlimit“ der Startseite, aktive und pausierte (E-F18) — siehe `pg.startseiteBudget`. */
export function startseiteBudget(abProzent: number, je: number): Promise<pg.StartseiteBudget> {
  return pg.startseiteBudget(abProzent, je);
}

/** „Noch einzuplanen“ — siehe `pg.baustellenOhneEinsatzImZeitraum`. */
export function baustellenOhneEinsatzImZeitraum(von: string, bis: string, suche: string, anzahl: number): Promise<pg.OhneEinsatzZeitraum> {
  return pg.baustellenOhneEinsatzImZeitraum(von, bis, suche, anzahl);
}
