/**
 * Der Weg zum Vorrat der eigenen Einsätze am Gerät (P-8) — und sein Löschen.
 *
 * GETRENNT VOM VORRAT SELBST (`einsatzVorrat.ts`), weil Anmeldung und Abmelden
 * beim Start der App dabei sind: dort hat der Speicher keinen Platz, und nur
 * wer als Monteur angemeldet ist, braucht ihn überhaupt.
 */
import { ohneFolgen } from './ansichten';

export const VORRAT_DATENBANK = 'senklot-einsatz-vorrat';

/** `undefined`, wenn der Baustein nicht kommt — dann ist es wie vor dem Vorrat. */
export const einsatzVorrat = () => ohneFolgen(() => import('./einsatzVorrat'));

/** Alles weg, für alle Konten. Läuft gerade ein Schreiben, löscht der Browser gleich danach. */
export function einsatzVorratLoeschen(): void {
  try {
    indexedDB.deleteDatabase(VORRAT_DATENBANK);
  } catch {
    /* kein IndexedDB (privates Fenster): dann liegt dort auch nichts */
  }
}
