/**
 * Die öffentliche Seite der Annahme; der Schlüssel steht im Fragment (siehe
 * `AngebotAnnahmeSeite`).
 *
 * EIGENE DATEI, DAMIT DIE HÜLLE NUR DEN PFAD LÄDT (30.11.2026). `App.tsx`
 * braucht ihn beim Start, um die öffentliche Seite ohne Anmeldung zu zeigen.
 * Aus `annahmeLink.ts` geholt, zog er das ganze Modul in den gemeinsamen
 * Baustein — seit den Rechtstexten (K-4) samt Fristen und Texten; der
 * Leistungswächter stand damit über der Grenze.
 */
export const ANNAHME_PFAD = '/angebot/annehmen';
