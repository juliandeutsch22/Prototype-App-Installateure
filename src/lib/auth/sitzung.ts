/**
 * Die Anmeldung.
 *
 * WARUM DIESE SCHICHT BLEIBT, obwohl sie seit dem Abbau von Firebase nur noch
 * weiterreicht: `AuthContext.tsx` sprach bis zum 14.09.2026 direkt mit dem
 * Anmeldedienst. Damit hing die halbe App an einem bestimmten Anbieter — das
 * Token kam von dort, und an ihm hängt jede einzelne Zeilenregel. Diese Datei
 * ist die Naht, an der ein Wechsel wieder möglich wäre; die Arbeit steht in
 * `pg/sitzung.ts`.
 */
import type { Company, CurrentUser } from '@/types';
import type { Angemeldet } from './kern';
import * as pg from './pg/sitzung';

export { InactiveUserError } from './kern';
export type { Angemeldet } from './kern';

export function beiAenderung(ruf: (wer: Angemeldet | null) => void): () => void {
  return pg.beiAenderung(ruf);
}

export function anmelden(
  email: string, passwort: string, merken = true,
): Promise<void> {
  return pg.anmelden(email, passwort, merken);
}

export function abmelden(ueberall = false): Promise<void> {
  return pg.abmelden(ueberall);
}

export function sitzungAnderswoBeendet(): Promise<boolean> {
  return pg.sitzungAnderswoBeendet();
}

/** Ist die Sitzung anderswo beendet — und warum (S-6)? Siehe `pg.sitzungBeendetGrund`. */
export function sitzungBeendetGrund(): Promise<'deaktiviert' | 'beendet' | null> {
  return pg.sitzungBeendetGrund();
}

export function passwortZuruecksetzen(email: string): Promise<void> {
  return pg.passwortZuruecksetzen(email);
}

export function passwortHilfeAnfragen(eingabe: string): Promise<void> {
  return pg.passwortHilfeAnfragen(eingabe);
}

export function passwortSetzen(neu: string, aktuell?: string): Promise<void> {
  return pg.passwortSetzen(neu, aktuell);
}

export function startpasswortOffen(): Promise<boolean> {
  return pg.startpasswortOffen();
}

export function passwortVergeben(uid: string, passwort: string): Promise<void> {
  return pg.passwortVergeben(uid, passwort);
}

export type { KontoZiel } from './pg/sitzung';

export function kontoUmstellen(
  uid: string, ziel: pg.KontoZiel,
): Promise<{ anmeldung: string; startpasswort?: string }> {
  return pg.kontoUmstellen(uid, ziel);
}

export function beiPasswortRuecksetzung(ruf: () => void): () => void {
  return pg.beiPasswortRuecksetzung(ruf);
}

export function passwortRuecksetzungErledigt(): void {
  pg.passwortRuecksetzungErledigt();
}

export function istPlattformAdmin(): Promise<boolean> {
  return pg.istPlattformAdmin();
}

export function kontoAnlegen(email: string, passwort: string, vorgang?: string): Promise<string> {
  return pg.kontoAnlegen(email, passwort, vorgang);
}

export function kontoAnlage(email: string, passwort: string, vorgang: string, name?: string): Promise<{ uid: string; startpasswortNoetig: boolean }> {
  return pg.kontoAnlage(email, passwort, vorgang, name);
}

export function profilSchnell(uid: string, email: string): Promise<CurrentUser | null> {
  return pg.profilSchnell(uid, email);
}

export function profilVomServer(uid: string, email: string): Promise<CurrentUser | null> {
  return pg.profilVomServer(uid, email);
}

export function firmaSchnell(companyId: string): Promise<Company | null> {
  return pg.firmaSchnell(companyId);
}

export function profilMerken(profil: CurrentUser, firma: Company | null): void {
  return pg.profilMerken(profil, firma);
}

/*
  DIE ZWEI-FAKTOR-ANMELDUNG (Runde 3, H1) — dieselbe Naht: die Arbeit steht
  in `pg/zweiFaktor.ts`.
*/
export {
  zweiterFaktorBedarf, zweiterFaktorStand, einrichtenBeginnen, einrichtenBestaetigen,
  neueCodes, codePruefen, codeEinloesen, ausschalten as zweitenFaktorAusschalten, ohneFaktor,
} from './pg/zweiFaktor';
export type { ZweiterFaktorBedarf, ZweiterFaktorStand, NeuerFaktor, OhneFaktor } from './pg/zweiFaktor';
