/**
 * Annahme-Links der Angebote (M02a) — nur die Weiche. Siehe `pg/angebotLinks.ts`.
 */
import type { Abrechnungsart } from '@/types';
import * as pg from './pg/angebotLinks';

export type {
  AngeboteOffenStand, AngebotLink, AngebotLinkZustand, AngebotsGruppe, MailStand, NeuerAngebotLink, OffenerWiderruf, Ruecktrittsfrist, UeberLinkAngenommen,
} from './pg/angebotLinks';

export function listAngebotLinks(angebotId: string): Promise<pg.AngebotLink[]> {
  return pg.listAngebotLinks(angebotId);
}

export function angebotLinkErzeugen(
  angebotId: string,
  o: { abrechnung: Abrechnungsart; praefix: string; gueltigBis?: string | null },
): Promise<pg.NeuerAngebotLink> {
  return pg.angebotLinkErzeugen(angebotId, o);
}

export function angebotLinkWiderrufen(linkId: string): Promise<void> {
  return pg.angebotLinkWiderrufen(linkId);
}

/** Über den Link angenommen, von der Führung noch nicht geöffnet — für die Startseite. */
export function listUeberLinkAngenommen(): Promise<pg.UeberLinkAngenommen[]> {
  return pg.listUeberLinkAngenommen();
}

export function angebotLinkGesehen(linkId: string): Promise<void> {
  return pg.angebotLinkGesehen(linkId);
}

/** Widerrufe über den Link, deren Annahme noch steht — für die Startseite. */
export function listOffeneWiderrufe(): Promise<pg.OffenerWiderruf[]> {
  return pg.listOffeneWiderrufe();
}

/** Für die Startseite der Führung: offene Angebote zum Nachfassen (A-16). */
export function angeboteOffenStand(heute: string, anzahl: number): Promise<pg.AngeboteOffenStand | undefined> {
  return pg.angeboteOffenStand(heute, anzahl);
}

/** Für das Einsatzformular: früheste Arbeit nach der Rücktrittsfrist (K-4). */
export function baustelleRuecktrittsfrist(baustelle: string): Promise<pg.Ruecktrittsfrist[]> {
  return pg.baustelleRuecktrittsfrist(baustelle);
}

export function bestaetigungErneut(linkId: string, art: 'annahme' | 'widerruf'): Promise<void> {
  return pg.bestaetigungErneut(linkId, art);
}

export function annahmeAgbSpeichern(name: string, inhaltBase64: string): ReturnType<typeof pg.annahmeAgbSpeichern> {
  return pg.annahmeAgbSpeichern(name, inhaltBase64);
}

export function annahmeAgbDatei(sha256: string): ReturnType<typeof pg.annahmeAgbDatei> {
  return pg.annahmeAgbDatei(sha256);
}

export function annahmeAgbKopf(sha256: string): ReturnType<typeof pg.annahmeAgbKopf> {
  return pg.annahmeAgbKopf(sha256);
}
