/* Ersatz fuer `@/lib/auth/sitzung` — die Vorschau ist immer angemeldet (außer `?fall=abgemeldet`, siehe `faelle.ts`). */
import { fall } from './faelle';
export class InactiveUserError extends Error {}
export type Angemeldet = { uid: string; email: string };
export const beiAenderung = () => () => {};
export const anmelden = async () => {};
export const abmelden = async () => {};
export const sitzungAnderswoBeendet = async () => false;
export const sitzungBeendetGrund = async () => null;
export const passwortZuruecksetzen = async () => {};
export const passwortHilfeAnfragen = async () => {};
export const passwortSetzen = async () => {};
// „Willkommen“ und erstes Passwort (Paket 8): mit `?fall=startpasswort` ist ein Startpasswort des Büros offen.
export const startpasswortOffen = async () => fall('startpasswort');
export const passwortVergeben = async () => {};
export const kontoUmstellen = async () => ({ anmeldung: 'vorschau@perl.at' });
export const beiPasswortRuecksetzung = () => () => {};
export const passwortRuecksetzungErledigt = () => {};
export const istPlattformAdmin = async () => false;
export const kontoAnlegen = async () => 'neu';
export const profilSchnell = async () => null;
export const profilVomServer = async () => null;
export const firmaSchnell = async () => null;
export const profilMerken = () => {};
// Die Vorschau überspringt den Anmeldeablauf; das Plattformkonto zeigt seinen Pflichtstatus.
const plattform = new URLSearchParams(location.search).get('rolle') === 'Plattformadministrator';
export type ZweiterFaktorBedarf = 'keiner' | 'pruefen' | 'einrichten';
export const zweiterFaktorBedarf = async (): Promise<ZweiterFaktorBedarf> =>
  fall('faktor-einrichten') ? 'einrichten' : fall('faktor-pruefen') ? 'pruefen' : 'keiner';
export const zweiterFaktorStand = async () => ({
  angeboten: plattform, pflicht: plattform, plattform, betriebPflicht: false,
  eingerichtet: plattform, codesOffen: plattform ? 8 : 0, codeZuletztVerwendet: null,
});
/*
  Ein Platzhalter statt eines QR-Codes und ein erkennbar unechter Schlüssel
  (Paket 8): mit leeren Werten stand im Bild ein kaputtes Bild und eine
  leere Zeile — so sah die Einrichtung in der Vorschau falsch aus.
*/
const QR_PLATZHALTER = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 176"><rect width="176" height="176" fill="#eee" stroke="#999"/><text x="88" y="92" font-family="sans-serif" font-size="14" text-anchor="middle" fill="#555">Vorschau</text></svg>')}`;
export const einrichtenBeginnen = async () => ({ faktorId: 'vorschau', qrCode: QR_PLATZHALTER, geheimnis: 'VORSCHAU-KEIN-GEHEIMNIS' });
// Nach dem Bestätigen die Wiederherstellungscodes (Paket 8) — mit einer leeren Liste stand dort eine leere Seite.
export const einrichtenBestaetigen = async () => Array.from({ length: 10 }, (_, i) => `DEMO-${String(i + 1).padStart(4, '0')}`);
export const neueCodes = async () => Array.from({ length: 10 }, (_, i) => `DEMO-${String(i + 1).padStart(4, '0')}`);
export const codePruefen = async () => {};
export const codeEinloesen = async () => {};
export const zweitenFaktorAusschalten = async () => {};
export const ohneFaktor = async () => [];
export type { NeuerFaktor, ZweiterFaktorStand, OhneFaktor } from '../../src/lib/auth/pg/zweiFaktor';
export const kontoAnlage = async () => ({ uid: 'neu', startpasswortNoetig: false });
