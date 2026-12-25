/**
 * Welche Spalten nicht so bei der App ankommen, wie sie in der Datenbank stehen.
 *
 * ERZEUGT AUS DEM SCHEMA, nicht von Hand gepflegt —
 * `tests/supabase/spaltentypen.test.ts` vergleicht diese Datei mit der
 * echten Datenbank und fällt, wenn sie auseinanderlaufen.
 *
 * GEMESSEN, NICHT VERMUTET. Nachgesehen wurde, was die REST-Schnittstelle
 * tatsächlich liefert; genau zwei Typen weichen ab:
 *
 *   zeitpunkt  `timestamptz` → "2026-09-11T22:09:23.036724+00:00".
 *              Die App-Typen sagen `number` (Millisekunden seit 1970) — so
 *              lagen sie in Firestore, und so rechnet jede Anzeige damit.
 *
 *   uhrzeit    `time` → "07:00:00". Die App erwartet "07:00": das ist es,
 *              was ein `<input type="time">` liefert und annimmt, und was
 *              auf dem Handwerksschein steht.
 *
 * NICHT dabei: `numeric`, `integer`, `bigint`. Die kommen bereits als
 * JavaScript-Zahl an. Eine Umrechnung dafür wäre ein erfundenes Risiko —
 * zweimal umgerechnet ist schlimmer als gar nicht.
 *
 * Nach der Wertform zu raten wäre der naheliegende Kurzschluss und wäre
 * falsch: ein Freitextfeld, in dem "2026-03-02T10:00:00Z" steht, würde zur
 * Zahl.
 */

export type Spaltenart = 'zeitpunkt' | 'uhrzeit';

export const SPALTENTYPEN: Record<string, Record<string, Spaltenart>> = {
  aenderungsjournal: { am: 'zeitpunkt' },
  angebot_links: {
    abgelehnt_am: 'zeitpunkt', anfragen_fenster_ab: 'zeitpunkt', angenommen_am: 'zeitpunkt', erzeugt_am: 'zeitpunkt',
    gemeldet_am: 'zeitpunkt', gesehen_am: 'zeitpunkt', vertrag_widerrufen_am: 'zeitpunkt', widerruf_gemeldet_am: 'zeitpunkt',
    widerrufen_am: 'zeitpunkt', zuerst_geoeffnet_am: 'zeitpunkt', zuletzt_geoeffnet_am: 'zeitpunkt',
  },
  annahme_agb_dateien: { angelegt_am: 'zeitpunkt' },
  assignments: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt', zeit_von: 'uhrzeit', zeit_bis: 'uhrzeit' },
  auftragseingaenge: {
    abgelehnt_am: 'zeitpunkt', bearbeitet_am: 'zeitpunkt', created_at: 'zeitpunkt', eingegangen_am: 'zeitpunkt',
    uebernommen_am: 'zeitpunkt', updated_at: 'zeitpunkt',
  },
  aussteller_staende: { angelegt_am: 'zeitpunkt' },
  /*
    Die App liest diese Tabelle nie — sie gehört der Ausleitung und ist nur
    mit dem Dienstschlüssel erreichbar. Die Zeile steht trotzdem hier, weil
    die Karte das SCHEMA abbildet und nicht die Lesegewohnheiten: eine
    Lücke darin sähe aus wie ein Versäumnis und wäre beim nächsten Leser
    eine Frage statt einer Auskunft.
  */
  ausleitung_dateien: { gesichert_am: 'zeitpunkt' },
  bank_buchungen: { verbucht_am: 'zeitpunkt' },
  /*
    Die App liest diese Tabelle nicht selbst — `baustelle_aufloesen` schlägt
    dort nach (offene Punkte C8). Sie steht hier aus demselben Grund wie
    `ausleitung_dateien`: die Karte bildet das Schema ab.
  */
  baustelle_alte_nummern: { geaendert_am: 'zeitpunkt' },
  befehle_vorgaenge: { am: 'zeitpunkt' },
  beleg_versand: { angefragt_am: 'zeitpunkt', erledigt_am: 'zeitpunkt' },
  bestellungen: { bestellt_am: 'zeitpunkt' },
  betrieb_kostensaetze: { updated_at: 'zeitpunkt' },
  betriebsanlagen: { angelegt_am: 'zeitpunkt' },
  betrieb_protokoll: { am: 'zeitpunkt' },
  betrieb_zustand: {
    deaktiviert_am: 'zeitpunkt', export_am: 'zeitpunkt', loeschung_geplant_fuer: 'zeitpunkt', geloescht_am: 'zeitpunkt',
  },
  betriebsurlaube: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  buchungskonten: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  companies: { created_at: 'zeitpunkt', firmenbuch_korrigiert_am: 'zeitpunkt', updated_at: 'zeitpunkt', verarbeiter_kenntnis_am: 'zeitpunkt' },
  customers: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  datanorm_laeufe: { abgeschlossen_am: 'zeitpunkt', created_at: 'zeitpunkt' },
  einkauf_posten: {
    bestellt_am: 'zeitpunkt', bestellung_storniert_am: 'zeitpunkt', created_at: 'zeitpunkt', geliefert_am: 'zeitpunkt',
    updated_at: 'zeitpunkt',
  },
  einkaufspreis_festgehalten: { festgehalten_am: 'zeitpunkt' },
  einsatz_material: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  fahrzeuge: { angelegt_am: 'zeitpunkt', geaendert_am: 'zeitpunkt' },
  fahrzeug_bestueckung: { geaendert_am: 'zeitpunkt' },
  fahrzeug_fahrer: { angelegt_am: 'zeitpunkt' },
  fehlerprotokoll: { created_at: 'zeitpunkt' },
  fehler_vor_anmeldung: { created_at: 'zeitpunkt' },
  arbeitszeit_begruendungen: { am: 'zeitpunkt' },
  geburtsdaten: { updated_at: 'zeitpunkt' },
  freistellungen: {
    bestaetigt_am: 'zeitpunkt', created_at: 'zeitpunkt', entschieden_am: 'zeitpunkt', nachweis_geprueft_am: 'zeitpunkt',
    updated_at: 'zeitpunkt', zeit_bis: 'uhrzeit', zeit_von: 'uhrzeit',
  },
  // F14: die App liest beide über `inventur_laden`/`inventur_listen` und rechnet dort selbst um.
  inventuren: { angelegt_am: 'zeitpunkt', gebucht_am: 'zeitpunkt', stichtag: 'zeitpunkt', vorgezaehlt_am: 'zeitpunkt' },
  inventur_zeilen: { gezaehlt_am: 'zeitpunkt' },
  lagerbestaende: { geaendert_am: 'zeitpunkt' },
  lagerbewegungen: { created_at: 'zeitpunkt' },
  lagerorte: { angelegt_am: 'zeitpunkt' },
  export_nachtraege: { erfasst_am: 'zeitpunkt' },
  export_uebergaben: { uebergeben_am: 'zeitpunkt', zurueckgenommen_am: 'zeitpunkt' },
  rechnungskorrekturen: { erstellt_am: 'zeitpunkt' },
  rueckgaben_geklaert: { geklaert_am: 'zeitpunkt' },
  mahnungen: { angelegt_am: 'zeitpunkt', zurueckgenommen_am: 'zeitpunkt' },
  invoices: {
    cancelled_at: 'zeitpunkt', storno_am: 'zeitpunkt', created_at: 'zeitpunkt', updated_at: 'zeitpunkt',
    mahnkosten_verzicht_am: 'zeitpunkt',
  },
  kalender_abos: { angelegt_am: 'zeitpunkt', zuletzt_abgerufen: 'zeitpunkt' },
  konto_umstellungen: { am: 'zeitpunkt' },
  krankmeldungen: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  lieferantenartikel: { bestaetigt_am: 'zeitpunkt', created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  // M02c: Liegenschaften, Tops, Beteiligte.
  liegenschaft_beteiligte: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  liegenschaft_tops: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  liegenschaften: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  material_einkaufspreise: { updated_at: 'zeitpunkt' },
  material_orders: {
    abholbereit_seit: 'zeitpunkt', angenommen_am: 'zeitpunkt', bestellt_am: 'zeitpunkt',
    bestellung_storniert_am: 'zeitpunkt', created_at: 'zeitpunkt', erledigt_am: 'zeitpunkt',
    geliefert_am: 'zeitpunkt', updated_at: 'zeitpunkt',
  },
  material_prices: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  materials: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  // M10/B09: gelesen über die Funktionen `nachrichten_*`; die Karte hält die Spalten trotzdem vollständig.
  nachricht_meldungen: { erledigt_am: 'zeitpunkt', gemeldet_am: 'zeitpunkt', gesendet_am: 'zeitpunkt' },
  // E77: die Reaktionen auf Nachrichten.
  nachricht_reaktionen: { gesetzt_am: 'zeitpunkt' },
  nachrichten: {
    bearbeitet_am: 'zeitpunkt', geloescht_am: 'zeitpunkt', geraet_zeit: 'zeitpunkt', gesendet_am: 'zeitpunkt', push_am: 'zeitpunkt',
  },
  nachrichten_kanaele: { angelegt_am: 'zeitpunkt', letzte_nachricht_am: 'zeitpunkt' },
  nachrichten_teilnehmer: {
    beigetreten_am: 'zeitpunkt', gelesen_bis: 'zeitpunkt', reaktion_am: 'zeitpunkt', sichtbar_ab: 'zeitpunkt', verlassen_am: 'zeitpunkt',
    zuletzt: 'zeitpunkt',
  },
  number_counters: { updated_at: 'zeitpunkt' },
  /* Eine Sicht (M01b): Journal und vorhandene Verläufe zusammen; gelesen wird sie wie eine Tabelle. */
  objekt_verlauf: { am: 'zeitpunkt' },
  passwort_anfragen: { angefragt_am: 'zeitpunkt', erledigt_am: 'zeitpunkt' },
  platform_admins: { created_at: 'zeitpunkt' },
  project_documents: { created_at: 'zeitpunkt' },
  projects: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  quotes: {
    abgelehnt_am: 'zeitpunkt', angenommen_am: 'zeitpunkt', annahme_zurueckgenommen_am: 'zeitpunkt',
    created_at: 'zeitpunkt', updated_at: 'zeitpunkt',
    versendet_am: 'zeitpunkt', verworfen_am: 'zeitpunkt',
  },
  rabattsaetze: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  rechnungsversuche_ohne_beleg: { geklaert_am: 'zeitpunkt' },
  rechtstexte: { geaendert_am: 'zeitpunkt', veroeffentlicht_am: 'zeitpunkt' },
  /*
    K-6: das Klärfach nicht angekommener Scheine. `scheinKlaerfach.ts` liest
    die Zeilen selbst (Zeitpunkt als Text, `Date.parse`); eingetragen ist die
    Tabelle trotzdem, damit ein späterer Weg über `zeileAlsObjekt` stimmt.
  */
  schein_klaerfaelle: { aktualisiert_am: 'zeitpunkt', erledigt_am: 'zeitpunkt', erster_versuch: 'zeitpunkt', gemeldet_am: 'zeitpunkt' },
  // M3 (Welle 2): wann über den Verbrauch am Schein entschieden wurde.
  schein_verbrauch: { entschieden_am: 'zeitpunkt' },
  // E68: die eigene Einrichtung der Startseite.
  startseite_wahl: { geaendert_am: 'zeitpunkt' },
  support_freigaben: { created_at: 'zeitpunkt', gilt_bis: 'zeitpunkt', kenntnis_am: 'zeitpunkt', widerrufen_am: 'zeitpunkt' },
  support_zugriffe: { wann: 'zeitpunkt' },
  suppliers: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  system_laeufe: { updated_at: 'zeitpunkt', zuletzt_erfolg: 'zeitpunkt', zuletzt_versuch: 'zeitpunkt' },
  termine: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt', zeit_bis: 'uhrzeit', zeit_von: 'uhrzeit' },
  time_entries: { created_at: 'zeitpunkt', end_time: 'uhrzeit', start_time: 'uhrzeit', updated_at: 'zeitpunkt' },
  uid_pruefungen: { abgefragt_am: 'zeitpunkt', am: 'zeitpunkt' },
  urlaub_hinweise: { am: 'zeitpunkt', entfernt_am: 'zeitpunkt', gelesen_am: 'zeitpunkt' },
  urlaubsanspruch_anpassungen: { created_at: 'zeitpunkt', entfernt_am: 'zeitpunkt', updated_at: 'zeitpunkt' },
  user_prefs: { einsatz_meldung_ab: 'zeitpunkt', scheine_gesehen_bis: 'zeitpunkt', updated_at: 'zeitpunkt' },
  users: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  vacations: {
    created_at: 'zeitpunkt', entschieden_am: 'zeitpunkt', genehmigt_am: 'zeitpunkt', updated_at: 'zeitpunkt',
    za_bis: 'uhrzeit', za_von: 'uhrzeit',
  },
  wartung_ausfuehrungen: { created_at: 'zeitpunkt' },
  wartungen: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  work_sheet_hours: { bis: 'uhrzeit', von: 'uhrzeit' },
  zahlungseingaenge: { created_at: 'zeitpunkt', updated_at: 'zeitpunkt' },
  work_sheet_photos: { geraet_zeit: 'zeitpunkt' },
  work_sheets: { created_at: 'zeitpunkt', unterschrieben_am: 'zeitpunkt', updated_at: 'zeitpunkt', verworfen_am: 'zeitpunkt' },
  zeitbuchung_feldwerte: { geaendert_am: 'zeitpunkt' },
  zeitbuchung_verlauf: { am: 'zeitpunkt' },
  zeitfeld_definitionen: { angelegt_am: 'zeitpunkt', geaendert_am: 'zeitpunkt' },
  zeitfeld_fassungen: { veroeffentlicht_am: 'zeitpunkt' },
  zeit_monatsabschluesse: { am: 'zeitpunkt' },
  zeitkorrekturen: { angelegt_am: 'zeitpunkt', entschieden_am: 'zeitpunkt' },
  zeitsitzungen: { aktualisiert_am: 'zeitpunkt', erinnert_am: 'zeitpunkt', weiterlaufen_am: 'zeitpunkt' },
  zeitkonto_anfang: { updated_at: 'zeitpunkt' },
  zeitkonto_buchungen: { am: 'zeitpunkt', entfernt_am: 'zeitpunkt' },
  /* Nur über Funktionen erreichbar (Runde 3, H1); die Zeile steht da, weil die Karte das Schema abbildet. */
  zwei_faktor_codes: { created_at: 'zeitpunkt', ungueltig_am: 'zeitpunkt', verbraucht_am: 'zeitpunkt' },
  zwei_faktor_fehlversuche: { am: 'zeitpunkt' },
  zwei_faktor_ruecksetzungen: { am: 'zeitpunkt' },
};
