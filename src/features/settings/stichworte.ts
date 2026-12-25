/**
 * WONACH JEMAND SUCHT, DER EINE UNTERSEITE DER EINSTELLUNGEN MEINT — die
 * Wörter ihrer Felder. Eine Quelle für die Suche auf der Übersicht und für
 * Strg+K (D4-I3): dort fand „Skonto“ oder „IBAN“ bisher nichts, weil nur die
 * Namen der Seiten durchsucht wurden.
 *
 * Eine eigene Datei, nicht `gruppen.ts`: die Gruppen braucht schon der
 * Einstieg der App, die Wörter erst, wer sucht.
 */
export const STICHWORTE: Record<string, string[]> = {
  meldungen: ['Benachrichtigungen', 'Push', 'dieses Gerät', 'Sperrbildschirm', 'Darstellung hell und dunkel', 'Bewegung', 'Zwei-Faktor-Anmeldung', 'Passwort', 'Auf allen Geräten abmelden', 'eigene Nachrichten herunterladen'],
  firma: ['Briefkopf', 'Anschrift', 'Logo', 'UID', 'Firmenbuch', 'IBAN', 'BIC', 'Bank', 'Farben'],
  saetze: ['Stundensätze', 'Einstufung', 'Lehrling', 'Zuschläge', 'Nacht', 'Notdienst', 'Kostensätze', 'Materialaufschlag', 'Warengruppe', 'Verkaufspreise', 'Preissprung', 'Preisvergleich', 'Katalog veraltet', 'Lager knapp ohne Mindestmenge'],
  rechnung: ['Umsatzsteuer', 'Zahlungsziel', 'Skonto', 'Mahnung', 'Mahnspesen', 'Basiszinssatz', 'Verzugszinsen', 'Anzahlungs- und Schlussrechnungen'],
  nummern: ['Rechnungsnummer', 'Angebotsnummer', 'Baustellennummer', 'Kennzeichen des Fuhrparks'],
  personal: ['Urlaubsjahr', 'Arbeitsjahr', 'Übertrag', 'Verjährung', 'Verfallstag', 'Urlaub genehmigen', 'Wochenplan', 'Einsatzplan', 'Kalender-Abo', '24. und 31. Dezember', 'Nachtzeit', 'Überstunden', 'Kollektivvertrag', 'Wegzeit', 'Timer', 'Monatsabschluss', 'Sonderurlaub', 'Arztbesuch'],
  konten: ['BMD', 'Debitoren', 'Anzahlungen', 'Erlöskonten', 'Steuercodes', 'Bankkonto', 'Kassa', 'Kartenzahlungen', 'Scheck', 'Skonti'],
  support: ['Einblick gewähren', 'Support', 'bisherige Zugänge'],
  zeitfelder: ['Eigene Angaben zur Zeitbuchung', 'Kostenstelle', 'Kilometer', 'Auftragsnummer', 'Pflichtfeld', 'Auswahl', 'Fassung'],
  fahrzeuge: ['Kennzeichen', 'Standardfahrer', 'Weitere Fahrer', 'Fahrzeuglager', 'Kennzeichen aus Buchungen', 'Rücklagern und Zählen durch den Fahrer'],
  module: ['Bereiche ein- und ausschalten'],
  sicherung: ['Nächtliche Sicherung', 'Daten herunterladen', 'Belegarchiv'],
  papierkorb: ['Verworfene Angebote und Handwerksscheine', 'wiederherstellen', 'endgültig löschen', 'Hinweis nach Tagen', 'Frist'],
  nachrichten: ['Gemeldete Nachrichten', 'Aufbewahrung privater Gespräche', 'Löschfrist'],
};

/**
 * Das Stichwort, unter dem eine Seite gefunden wurde — es steht in der
 * Trefferzeile („Personal — Kalender-Abo“, D4-T4), damit niemand rätselt,
 * warum die Seite dasteht. Beginnt eines mit der Eingabe, gewinnt es.
 */
export function gefundenesStichwort(pfad: string, begriff: string): string | null {
  const q = begriff.trim().toLocaleLowerCase('de-AT');
  if (!q) return null;
  const klein = (w: string) => w.toLocaleLowerCase('de-AT');
  const worte = STICHWORTE[pfad] ?? [];
  return worte.find((w) => klein(w).startsWith(q)) ?? worte.find((w) => klein(w).includes(q)) ?? null;
}
