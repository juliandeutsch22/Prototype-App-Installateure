/**
 * WÄCHTER SUPPORT-EINBLICK (S-10, M-16 — Durchsicht 23.11.2026).
 *
 * Seit dem 18.11. kamen Listen der Supportansicht aus Datenbankfunktionen,
 * die den Betrieb nur aus dem Token nahmen — der Support sah „Kein Zugriff …“
 * oder still eine leere Liste (S-1, M-1, N-S-1). Kein Prüfnetz hielt fest, dass
 * die lesenden Funktionen im Einblick laufen; `mandantenTrennung` prüft nur,
 * dass er nichts FREMDES sieht.
 *
 * Hier steht jede Funktion aus `LESENDE_FUNKTIONEN` (`src/lib/netzFrist.ts`)
 * in GENAU EINER von zwei Listen:
 *
 * - `LAEUFT_IM_EINBLICK`: mit angelegten Zeilen bekommt das Plattformkonto mit
 *   der Freigabe „ansehen“ DASSELBE Ergebnis wie der Administrator — und das
 *   Ergebnis ist nicht leer. „Kein 42501“ allein ließe eine leere Antwort
 *   durch (ein leeres Lager).
 * - `VERSCHLOSSEN`: dem Support verschlossen, mit Grund (Zusage in
 *   `SupportzugangView`: ausgenommen Zeitbuchungen, Urlaube, Krankenstände,
 *   Angebote und Scheinfotos; Rechnungen schreibt er nicht; Datenschutz).
 *   Geprüft wird, dass es so bleibt: abgewiesen oder nicht das Ergebnis des
 *   Administrators. Funktionen, die nur das eigene Konto oder die Plattform
 *   betreffen, tragen `eigenes: true` — sie sind kein Blick in den Betrieb.
 *
 * Eine neue lesende Funktion ohne Eintrag macht den Wächter rot — dann wird
 * entschieden, nicht übersehen.
 *
 * GEGENPROBE (gesehen): vor `20261130012000_support_einblick_listen.sql` waren
 * die vier Listen, `lager_frei`, `lager_knapp` und `schein_verrechnung` hier
 * rot (42501 bzw. leer statt des Ergebnisses des Administrators).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { LESENDE_FUNKTIONEN } from '@/lib/netzFrist';
import { admin, betriebAnlegen, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';

const W = `waechter-${crypto.randomUUID().slice(0, 6)}`;
const HEUTE = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
const JAHR = Number(HEUTE.slice(0, 4));
const tag = (n: number) => {
  const d = new Date(`${HEUTE}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface Fx {
  projekt: string; nummer: string; kunde: string; kunde2: string; artikel: string; schein: string;
  monteur: string; admin: string; ruestliste: string; angebot: string; lagerort: string; bus: string; inventur: string;
  vorgang: string; bestellung: string; kanal: string; nachricht: string; verrechnet: string; lauf: string;
}

/** Die Angaben je Funktion — gültig für den angelegten Betrieb. */
const AUFRUFE: Record<string, (f: Fx) => Record<string, unknown>> = {
  anforderungen_laufend: () => ({ p_heute: HEUTE, p_jetzt: new Date().toISOString() }),
  angebot_links_neu_angenommen: () => ({}),
  angebot_links_stand: (f) => ({ p_angebot: f.angebot }),
  angebot_widerrufe_offen: () => ({}),
  angebote_offen_stand: () => ({ p_heute: tag(0) }),
  annahme_agb_datei: () => ({ p_sha256: 'a'.repeat(64) }),
  arbeitszeit_vorlauf: () => ({ p_von: tag(-7), p_bis: tag(7) }),
  artikel_vergleich: (f) => ({ p_material: f.artikel }),
  anforderung_abholen_fragen: () => ({ p_orders: [crypto.randomUUID()] }),
  artikel_verwendung: (f) => ({ p_material: f.artikel }),
  bestellung_laden: (f) => ({ p_bestellung: f.bestellung }),
  bestellungen_liste: () => ({ p_anzahl: 20, p_suche: null }),
  arztbesuch_vorschlag: () => ({ p_id: crypto.randomUUID() }),
  ausgegebenes_material: (f) => ({ p_baustelle: f.nummer }),
  ausgegebenes_material_gesamt: (f) => ({ p_baustellen: [f.nummer] }),
  austritt_folgen: (f) => ({ p_user: f.monteur, p_tag: tag(30) }),
  auszug_teil: () => ({ p_lauf: crypto.randomUUID(), p_seite: 0 }),
  baustelle_abschluss_lage: (f) => ({ p_projekt: f.projekt }),
  baustelle_leistungsumfang: (f) => ({ p_projekte: [f.projekt] }),
  baustelle_materialstand: (f) => ({ p_company: W, p_projekt: f.nummer }),
  baustelle_ruecktrittsfrist: (f) => ({ p_baustelle: f.nummer }),
  baustelle_verwendung: (f) => ({ p_projekt: f.projekt }),
  baustellen_auswahl: () => ({ p_anzahl: 50 }),
  baustellen_budget_lage: () => ({ p_ab: 0 }),
  baustellen_einsatzlage: () => ({ p_company: W, p_von: tag(-30), p_heute: HEUTE, p_bis: tag(30) }),
  baustellen_liste: () => ({ p_heute: HEUTE }),
  baustellen_ohne_einsatz: () => ({ p_heute: HEUTE }),
  baustellen_ohne_einsatz_zeitraum: () => ({ p_von: tag(400), p_bis: tag(406) }),
  startseite_baustellen: () => ({ p_heute: HEUTE, p_je: 3 }),
  startseite_budget: () => ({ p_ab: 0, p_je: 3 }),
  zuletzt_angefordert: () => ({}),
  baustellen_stunden: (f) => ({ p_nummern: [f.nummer] }),
  befehl_stand: (f) => ({ p_vorgang: f.vorgang }),
  bestellvorschlaege: () => ({}),
  bestueckung_lage: (f) => ({ p_ort: f.bus }),
  buchungstage_je_person: () => ({ p_von: tag(-7), p_bis: tag(7) }),
  einsatz_tage: () => ({ p_von: tag(-7), p_bis: tag(7) }),
  fahrzeug_zaehllisten: (f) => ({ p_ort: f.bus }),
  fehlerprotokoll_plattform: () => ({ p_tage: 30 }),
  inventur_laden: (f) => ({ p_inventur: f.inventur }),
  inventur_listen: () => ({ p_grenze: 20 }),
  inventur_vorschau: (f) => ({ p_inventur: f.inventur }),
  katalog_nach_namen: () => ({ p_muster: ['Wächter Fitting'] }),
  katalog_nummern_suche: () => ({ p_begriff: 'WAE-LN', p_anzahl: 10 }),
  katalog_suchen: () => ({ p_begriff: 'Wächter', p_anzahl: 20 }),
  kennzeichen_aus_buchungen: () => ({}),
  kollegen: () => ({}),
  kontoauszug_fruehere: () => ({ p_betraege: [120], p_nummern: [], p_ab: '2026-01-01' }),
  kontoauszug_schon_verbucht: () => ({ p_kennungen: ['unbekannt'] }),
  kunden_zusammenfuehren_vorschau: (f) => ({ p_bleibt: f.kunde, p_geht: f.kunde2 }),
  lager_frei: () => ({}),
  lager_knapp: () => ({ p_grenze: 5 }),
  lager_liste: () => ({}),
  lieferant_vorschlag: (f) => ({ p_material: f.artikel }),
  lieferant_vorschlag_grund: (f) => ({ p_material: f.artikel }),
  liegenschaften_suche: () => ({ p_betrieb: W }),
  mahnkosten_offen: () => ({}),
  rueckgaben_nach_rechnung: () => ({}),
  sammelrechnung_auswahl: (f) => ({ p_empfaenger: f.kunde }),
  sammelrechnungen_der_baustellen: (f) => ({ p_nummern: [f.nummer] }),
  materialdeckung: () => ({ p_von: HEUTE, p_bis: tag(7) }),
  mein_naechster_arbeitstag: () => ({}),
  mein_zustand: () => ({}),
  mein_zweiter_faktor: () => ({}),
  monatsbilanzen_alle: () => ({ p_ab_monat: `${JAHR - 1}-01` }),
  nachricht_meldung_erreicht_jemanden: (f) => ({ p_nachricht: f.nachricht }),
  nachricht_meldungen: () => ({ p_status: null }),
  nachricht_meldungen_offen: () => ({}),
  nachrichten_baustelle_stand: (f) => ({ p_projekt: f.projekt }),
  nachrichten_kanal: (f) => ({ p_kanal: f.kanal }),
  nachrichten_postfach: () => ({}),
  nachrichten_selbstexport: () => ({}),
  nachrichten_ungelesen: () => ({}),
  nachrichten_verlauf: (f) => ({ p_kanal: f.kanal }),
  naechste_kundennummer: () => ({}),
  naechste_nummern: () => ({ p_jahr: JAHR }),
  naechste_nummern_vorschau: () => ({}),
  offene_lieferantenartikel: () => ({}),
  offene_posten: () => ({ p_heute: HEUTE }),
  person_auskunft: (f) => ({ p_art: 'mitarbeiter', p_id: f.monteur }),
  plattform_betrieb_protokoll: () => ({ p_kennung: W, p_grenze: 20 }),
  plattform_betriebe: () => ({}),
  plattform_geloeschte_betriebe: () => ({}),
  plattform_leitung_mit_zweitem_faktor: () => ({ p_company: W }),
  plattform_leitungskonten: () => ({ p_company: W }),
  verkaufspreise_abweichend: () => ({ p_feste: false }),
  preisspruenge: (f) => ({ p_lauf: f.lauf }),
  preisverlauf: (f) => ({ p_material: f.artikel, p_supplier: null, p_anzahl: 10 }),
  rechnungen_des_kunden: (f) => ({ p_kunde: f.kunde }),
  rechnungen_des_kunden_offen: (f) => ({ p_kunde: f.kunde }),
  rechnungen_des_kunden_zahl: (f) => ({ p_kunde: f.kunde }),
  rechtstexte_aktuell: () => ({}),
  retoure_rahmen: (f) => ({ p_baustelle: f.nummer, p_material: f.artikel, p_name: 'Wächter Fitting' }),
  ruest_angefordert: (f) => ({ p_listen: [f.ruestliste] }),
  schein_einkaufspreise: (f) => ({ p_scheine: [f.schein] }),
  schein_loeschbar: (f) => ({ p_id: f.schein }),
  schein_verbrauch_offen: () => ({}),
  schein_verbrauch_vorschlag: (f) => ({ p_schein: f.schein }),
  schein_verrechnung: (f) => ({ p_id: f.schein }),
  scheine_neu: () => ({}),
  scheine_ohne_buchung: () => ({ p_heute: HEUTE, p_ab: 0, p_anzahl: 20 }),
  scheine_unverrechnet: () => ({}),
  scheine_unverrechnet_baustellen: () => ({}),
  scheine_unverrechnet_stand: () => ({ p_alt_bis: tag(-30) }),
  scheine_verrechnet: (f) => ({ p_ids: [f.schein, f.verrechnet] }),
  schlussrechnungen_ohne_abzug: () => ({}),
  suche_auftragseingaenge: () => ({ p_spalten: ['kunde_name'], p_begriff: 'Wächter', p_muster: null }),
  suche_customers: () => ({ p_spalten: ['name'], p_begriff: 'Wächter', p_muster: null }),
  suche_invoices: () => ({ p_spalten: ['customer_name'], p_begriff: 'Wächter', p_muster: null }),
  suche_material_orders: () => ({ p_spalten: ['material_name'], p_begriff: 'Wächter', p_muster: null }),
  suche_projects: () => ({ p_spalten: ['customer_name'], p_begriff: 'Wächter', p_muster: null }),
  suche_quotes: () => ({ p_spalten: ['customer_name'], p_begriff: 'Wächter', p_muster: null }),
  suche_wartungen: () => ({ p_spalten: ['customer_name'], p_begriff: 'Wächter', p_muster: null }),
  suche_work_sheets: () => ({ p_spalten: ['customer_name'], p_begriff: 'Wächter', p_muster: null }),
  support_bereiche: () => ({ p_company: W }),
  notzugang_meldungen: () => ({}),
  unverrechnete_stunden: () => ({}),
  urlaub_teile: (f) => ({ p_user: f.monteur }),
  urlaubstage_je_person: () => ({ p_von: tag(-7), p_bis: tag(7) }),
  verarbeiter_aenderungen: () => ({}),
  wartung_erledigt_vorschlaege: () => ({}),
  wartungen_faellig_stand: () => ({ p_heute: HEUTE, p_bis: tag(60) }),
  wochenplan_abwesend: () => ({ p_von: tag(-7), p_bis: tag(7) }),
  zeitkonto_monate: (f) => ({ p_von: tag(-40), p_bis: HEUTE, p_user: f.monteur }),
  zeit_abschluss_aenderungen: () => ({ p_monat: `${HEUTE.slice(0, 7)}-01` }),
  zeit_monat_stand: () => ({ p_monat: `${HEUTE.slice(0, 7)}-01` }),
  zeitkonto_salden: (f) => ({ p_user: f.monteur }),
  zeitkonto_frueher: (f) => ({ p_user: f.monteur }),
  zeitkonto_monatsende: () => ({ p_monat: `${HEUTE.slice(0, 7)}-01` }),
  zwei_faktor_ohne_faktor: () => ({}),
  zweiter_faktor_von: (f) => ({ p_uid: f.admin }),
  angemeldet_pruefen: () => ({}),
  meine_abwesenheit: () => ({ p_von: tag(-7), p_bis: tag(7) }),
};

/** Mit „ansehen“: dasselbe Ergebnis wie der Administrator, mit angelegten Zeilen. */
const LAEUFT_IM_EINBLICK: readonly string[] = [
  // Die Listen der Supportansicht (S-1, M-1, N-S-1 — seit 20261130012000).
  'baustellen_liste', 'lager_liste', 'lager_frei', 'lager_knapp', 'anforderungen_laufend', 'wartungen_faellig_stand',
  // Startseite, Baustellenauswahl und „Noch einzuplanen“ (Paket 29, P-3) — bis dahin als Liste der Baustellen.
  'baustellen_auswahl', 'startseite_baustellen', 'baustellen_ohne_einsatz_zeitraum',
  // Verrechnungsstand der Scheine (S-13) und seine Schwestern.
  'schein_verrechnung', 'scheine_verrechnet', 'scheine_unverrechnet', 'scheine_unverrechnet_baustellen', 'scheine_unverrechnet_stand',
  // Planung, Lager, Katalog, Kunden — wie der Administrator.
  'baustellen_einsatzlage', 'baustellen_ohne_einsatz', 'bestueckung_lage', 'einsatz_tage', 'inventur_laden', 'inventur_listen',
  'katalog_nach_namen', 'katalog_suchen', 'katalog_nummern_suche', 'artikel_vergleich', 'liegenschaften_suche',
  'naechste_kundennummer', 'rechnungen_des_kunden', 'rechnungen_des_kunden_offen', 'rechnungen_des_kunden_zahl', 'support_bereiche', 'preisspruenge',
  // Nachtrag 29.11.2026 (20261130015000): Materialstand der Baustellenakte, Mengen der Rüstliste.
  'baustelle_materialstand', 'ruest_angefordert',
  // Offene Mahnkosten der Rechnungsliste (Paket 24, G-8) — lesen ja, verzichten nur der Betrieb.
  'mahnkosten_offen',
  // Rückgaben auf verrechnete Ware (Paket 24, G-10) — lesen ja, klären nur der Betrieb.
  'rueckgaben_nach_rechnung',
  // Die Sammelrechnungen einer Baustelle (E-F5) — wie ihre übrigen Rechnungen in der Akte.
  'sammelrechnungen_der_baustellen',
  // Die Bestellungen beim Großhändler (M-9) — wie die Einkaufsliste, ohne Preise.
  'bestellung_laden', 'bestellungen_liste',
  // Die Suche der Listen.
  'suche_auftragseingaenge', 'suche_customers', 'suche_invoices', 'suche_material_orders', 'suche_projects',
  'suche_wartungen', 'suche_work_sheets',
];

/** Dem Support verschlossen — mit Grund. `eigenes`: betrifft das eigene Konto oder die Plattform, nicht den Betrieb. */
const VERSCHLOSSEN: Record<string, { grund: string; eigenes?: boolean }> = {
  angebot_links_neu_angenommen: { grund: 'Angebote sind dem Support verschlossen (Zusage)' },
  angebot_links_stand: { grund: 'Angebote sind dem Support verschlossen (Zusage)' },
  angebot_widerrufe_offen: { grund: 'Angebote sind dem Support verschlossen (Zusage) — Widerrufe über den Annahme-Link' },
  angebote_offen_stand: { grund: 'Angebote sind dem Support verschlossen (Zusage) — auch die Zahl der offenen zum Nachfassen' },
  annahme_agb_datei: { grund: 'Angebote sind dem Support verschlossen (Zusage) — die AGB-Datei des Annahme-Links' },
  baustelle_leistungsumfang: { grund: 'Angebote sind dem Support verschlossen (Zusage) — auch der vereinbarte Umfang ohne Preise kommt aus ihnen' },
  baustelle_ruecktrittsfrist: { grund: 'Angebote sind dem Support verschlossen (Zusage) — die Frist kommt aus dem angenommenen Angebot' },
  suche_quotes: { grund: 'Angebote sind dem Support verschlossen (Zusage) — die Suche liest über die Leseregel von `quotes`' },
  arbeitszeit_vorlauf: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen)' },
  buchungstage_je_person: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen)' },
  urlaub_teile: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen) — gebuchte Urlaubstage je Urlaubsjahr' },
  urlaubstage_je_person: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen)' },
  wochenplan_abwesend: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen)' },
  monatsbilanzen_alle: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen)' },
  zeitkonto_monate: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen)' },
  zeit_abschluss_aenderungen: { grund: 'Eintritt, Austritt und Saldo-Start der Personen am abgeschlossenen Monat (N-Z-3) — Zeitkonten sind dem Support verschlossen' },
  zeit_monat_stand: { grund: 'offene Anträge und nicht gebuchte Arbeitstage je Person (Z-7) — Zeitkonten sind dem Support verschlossen' },
  zeitkonto_salden: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen)' },
  zeitkonto_frueher: { grund: 'Zeitkonto eines früheren Dienstverhältnisses (Z-5) — Zeitkonten sind dem Support verschlossen' },
  zeitkonto_monatsende: { grund: 'Zeitkonto am Monatsende und Auszahlungen (Z-13, Z-3) — Zeitkonten sind dem Support verschlossen' },
  arztbesuch_vorschlag: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen) — Sonderurlaub' },
  austritt_folgen: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen) — Folgen eines Austritts (Urlaub, Zeitkonto)' },
  baustellen_stunden: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen) — Stunden je Person und Baustelle' },
  kennzeichen_aus_buchungen: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen) — Kennzeichen aus den Zeitbuchungen' },
  baustellen_budget_lage: { grund: 'Benannte Grenze: kein Budgetstand, keine Buchungen für den Support (Datenschutz)' },
  startseite_budget: { grund: 'Benannte Grenze: kein Budgetstand, keine Buchungen für den Support (Datenschutz) — wie `baustellen_budget_lage`' },
  zuletzt_angefordert: { grund: 'Die eigenen Anforderungen eines Kontos (Grenze 44) — der Support hat im Betrieb keine', eigenes: true },
  unverrechnete_stunden: { grund: 'Rechnungen und Zahlungen schreibt der Support nicht („Rechnungen gehen im Supportzugang nicht“, Papier 6); dazu Zeitbuchungen' },
  ausgegebenes_material: { grund: 'Rechnungen und Zahlungen schreibt der Support nicht („Rechnungen gehen im Supportzugang nicht“, Papier 6)' },
  ausgegebenes_material_gesamt: { grund: 'Rechnungen und Zahlungen schreibt der Support nicht („Rechnungen gehen im Supportzugang nicht“, Papier 6) — wie `ausgegebenes_material`' },
  kontoauszug_fruehere: { grund: 'Rechnungen und Zahlungen schreibt der Support nicht („Rechnungen gehen im Supportzugang nicht“, Papier 6) — Kontoauszug verbuchen' },
  kontoauszug_schon_verbucht: { grund: 'Rechnungen und Zahlungen schreibt der Support nicht („Rechnungen gehen im Supportzugang nicht“, Papier 6) — Kontoauszug verbuchen' },
  sammelrechnung_auswahl: { grund: 'Rechnungen und Zahlungen schreibt der Support nicht („Rechnungen gehen im Supportzugang nicht“, Papier 6) — Auswahl beim Rechnungsschreiben (E-F5)' },
  schlussrechnungen_ohne_abzug: { grund: 'Rechnungen und Zahlungen schreibt der Support nicht („Rechnungen gehen im Supportzugang nicht“, Papier 6) — Prüfliste beim Rechnungsschreiben (entschieden 29.11.2026, 20261130015000)' },
  baustelle_abschluss_lage: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Abschließen); mit „mitarbeiten“ geht sie (N-S-2)' },
  baustelle_verwendung: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Löschen einer Baustelle)' },
  artikel_verwendung: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Löschen/Auslaufen eines Artikels)' },
  anforderung_abholen_fragen: { grund: 'Gehört zum Schreiben (Fenster vor `anforderung_abschliessen`): mit „mitarbeiten“ geht sie, mit „ansehen“ nicht' },
  fahrzeug_zaehllisten: { grund: 'Die offene Zählung des eigenen Fahrzeugs (E-B11) — nur für wen es fährt; der Support liest Zähllisten über `inventur_listen`' },
  inventur_vorschau: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Inventur buchen)' },
  kunden_zusammenfuehren_vorschau: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Zusammenführen — „Der Support kann nicht zusammenführen“, Handbuch)' },
  schein_verbrauch_offen: { grund: 'Erinnerung an eine Handlung, die der Support mit „ansehen“ nicht ausführt (Verbrauch am Schein buchen)' },
  schein_verbrauch_vorschlag: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Verbrauch am Schein buchen)' },
  verkaufspreise_abweichend: { grund: 'Vorschau einer Handlung mit Einkaufspreisen (Verkaufspreise nachziehen, M-5) — wie `verkaufspreise_vorschlagen` nur für wen im Betrieb Einkaufspreise sieht' },
  schein_loeschbar: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Entwurf löschen — die Plattform löscht keinen Schein)' },
  wartung_erledigt_vorschlaege: { grund: 'Vorschau einer Handlung, die der Support mit „ansehen“ nicht ausführt — vertretbar (Bericht 6, Abschnitt 3 Nr. 3) (Wartung erledigt eintragen; Papier 6: vertretbar)' },
  retoure_rahmen: { grund: 'Gehört zum Schreiben (Fenster vor `retoure_anlegen`): mit „mitarbeiten“ geht er (S-13), mit „ansehen“ nicht' },
  naechste_nummern: { grund: 'Gehört zum Schreiben (Nummern ziehen): mit „mitarbeiten“ geht es (`supportArbeitetMit`), mit „ansehen“ leer' },
  naechste_nummern_vorschau: { grund: 'Gehört zum Schreiben (Nummernkreise einstellen) — Einstellungen des Betriebs' },
  // Paket 5 (29.11.2026): beide betreffen das eigene Konto, keinen Blick in den Betrieb.
  angemeldet_pruefen: { grund: 'Prüft, ob die eigene Anmeldung noch gilt (Ausgangsfach, N-P-3) — das eigene Konto', eigenes: true },
  meine_abwesenheit: { grund: 'Zeitbuchungen, Urlaube und Krankenstände sind dem Support verschlossen (Zusage, beide Stufen) — die eigene Abwesenheit eines Kontos (P-2)', eigenes: true },
  befehl_stand: { grund: 'Stand eines eigenen Schreibbefehls — mit „ansehen“ schreibt der Support keinen; mit „mitarbeiten“ läuft er über `app.arbeitsbetrieb()` (entschieden 29.11.2026)' },
  materialdeckung: { grund: 'Im Code begründet: die Startseite fragt im Einblick nicht (`DashboardView`, `!einblick`)' },
  kollegen: { grund: 'Ausweg für Konten, denen `users` nur die eigene Zeile zeigt; der Support liest die Belegschaft über die Tabelle (Bericht 6, V-6)' },
  offene_posten: { grund: 'Zähler der Startseite je Rolle, mit Urlaubsanträgen — für den Support ohne Urlaub (Zusage); Gleichstand mit dem Administrator nicht gewollt' },
  scheine_neu: { grund: 'Neue Scheine seit dem letzten Blick DER PERSON (`scheine_gesehen`) — persönlich, der Support hat keinen Stand' },
  person_auskunft: { grund: 'Datenauskunft — Datenschutz, nur der Betrieb selbst' },
  auszug_teil: { grund: 'Auszug des Betriebs — Datenschutz, nur der Betrieb selbst' },
  zwei_faktor_ohne_faktor: { grund: 'Sicherheit der Leitungskonten — nur der Betrieb selbst' },
  zweiter_faktor_von: { grund: 'Sicherheit der Leitungskonten — nur der Betrieb selbst' },
  nachricht_meldung_erreicht_jemanden: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachricht_meldungen: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachricht_meldungen_offen: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachrichten_baustelle_stand: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachrichten_kanal: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachrichten_postfach: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachrichten_selbstexport: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachrichten_ungelesen: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  nachrichten_verlauf: { grund: 'Nachrichten gibt es nur für Konten eines Betriebs — private Gespräche bleiben dem Support verschlossen (Datenschutz)' },
  schein_einkaufspreise: { grund: 'Einkaufspreise sieht nur, wer Einkauf sehen darf (Spitze, Verwaltung mit Freigabe) — für „ansehen“ nicht' },
  preisverlauf: { grund: 'Einkaufspreise sieht nur, wer Einkauf sehen darf (Spitze, Verwaltung mit Freigabe) — für „ansehen“ nicht' },
  lieferant_vorschlag: { grund: 'Vorschlag beim Bestellen (Einkauf führen Verwaltung und Führung) — Schreiben' },
  lieferant_vorschlag_grund: { grund: 'Vorschlag beim Bestellen, mit Einkaufspreisen — Schreiben' },
  offene_lieferantenartikel: { grund: 'Arbeitsliste beim Einspielen eines Katalogs (Zuordnung bestätigen) — ein Schreibvorgang, nur wer Kataloge einspielt (entschieden 29.11.2026)' },
  scheine_ohne_buchung: { grund: 'Zeitbuchungen sind dem Support in beiden Stufen verschlossen (Zusage) — die Antwort nennt, wer wann nicht gebucht hat; die App fragt im Einblick nicht (P-9)' },
  bestellvorschlaege: { grund: 'Bewusst: „der Support sieht weder Deckung noch Vorschläge“ (`materialbereitschaft.test.ts`); Bestellvorschläge sind ein Vorschlag zum Einkauf, kein Bestand (entschieden 29.11.2026)' },
  mein_naechster_arbeitstag: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (der eigene nächste Arbeitstag für den Vorrat ohne Netz, P-8)', eigenes: true },
  mein_zustand: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Zustand der eigenen Anmeldung)', eigenes: true },
  mein_zweiter_faktor: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (eigener zweiter Faktor)', eigenes: true },
  rechtstexte_aktuell: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Rechtstexte der Plattform, für alle gleich)', eigenes: true },
  notzugang_meldungen: { grund: 'Hinweis an die Leitung, dass der Support da war (S-4) — der Support hakt seinen eigenen Zugang nicht ab', eigenes: true },
  verarbeiter_aenderungen: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Hinweis an die eigene Leitung)', eigenes: true },
  fehlerprotokoll_plattform: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Fehlerliste der Plattform)', eigenes: true },
  plattform_betrieb_protokoll: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Plattformseite)', eigenes: true },
  plattform_betriebe: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Plattformseite)', eigenes: true },
  plattform_geloeschte_betriebe: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Plattformseite)', eigenes: true },
  plattform_leitung_mit_zweitem_faktor: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Notzugang der Plattform)', eigenes: true },
  plattform_leitungskonten: { grund: 'betrifft das eigene Konto oder die Plattform, nicht den Betrieb (Notzugang der Plattform)', eigenes: true },
};

const ERKUNDEN = process.env.WAECHTER_ERKUNDEN === '1';

/** Ohne Inhalt: nichts, eine leere Liste, ein leeres Objekt, 0, falsch. */
const leer = (w: unknown) =>
  w === null || w === undefined || w === false || w === 0 || w === ''
  || (Array.isArray(w) && w.length === 0)
  || (typeof w === 'object' && !Array.isArray(w) && Object.keys(w as object).length === 0);

let administrator: Konto;
let monteur: Konto;
let plattform: Konto;
let fx: Fx;

async function pflicht<T = unknown>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

beforeAll(async () => {
  await betriebAnlegen(W, 'Wächter Installationen');
  administrator = await konto(W, 'Administrator', 'waechter-admin');
  monteur = await konto(W, 'Mitarbeiter', 'waechter-monteur');
  plattform = await plattformkonto('waechter-plattform');
  await pflicht(admin.from('users').update({ app_start_date: tag(-60), eintritt: tag(-60) }).eq('id', monteur.uid));

  const [kunde, kunde2] = await pflicht(admin.from('customers').insert([
    { company_id: W, name: 'Wächter Familie Huber' }, { company_id: W, name: 'Wächter Familie Huber GmbH' },
  ]).select('id')) as Array<{ id: string }>;
  const nummer = 'WAE-1';
  const projekt = (await pflicht(admin.from('projects').insert({
    company_id: W, project_number: nummer, customer_name: 'Wächter Familie Huber', customer_id: kunde.id, status: 'Aktiv',
    billing_mode: 'Regie', end_date: tag(-3), assigned_employees: [monteur.uid],
  }).select('id').single()) as { id: string }).id;
  const artikel = (await pflicht(admin.from('materials').insert({
    company_id: W, name: 'Wächter Fitting', article_number: 'WAE-ART-1', unit: 'Stk', lagerartikel: true, stock: 3,
    mindestmenge: 10, sollbestand: 20,
  }).select('id').single()) as { id: string }).id;
  const lagerort = (await pflicht(admin.from('lagerorte').select('id').eq('company_id', W).eq('art', 'lager').limit(1).maybeSingle()) as { id: string } | null)?.id
    ?? (await pflicht(admin.from('lagerorte').insert({ company_id: W, art: 'lager', bezeichnung: 'Hauptlager' }).select('id').single()) as { id: string }).id;
  await pflicht(admin.from('material_orders').insert([
    { id: crypto.randomUUID(), company_id: W, material_id: artikel, material_name: 'Wächter Fitting', quantity: 2,
      user_id: monteur.uid, user_name: 'Monteur', status: 'Offen', transaction_type: 'order', project_number: nummer, project_id: projekt },
    { id: crypto.randomUUID(), company_id: W, material_id: artikel, material_name: 'Wächter Fitting', quantity: 1,
      user_id: monteur.uid, user_name: 'Monteur', status: 'Erledigt', transaction_type: 'order', project_number: nummer, project_id: projekt,
      erledigt_am: new Date().toISOString() },
  ]));
  const schein = crypto.randomUUID();
  await pflicht(admin.from('work_sheets').insert({
    id: schein, company_id: W, project_id: projekt, project_number: nummer, customer_name: 'Wächter Familie Huber',
    datum: tag(-2), status: 'Unterschrieben', abrechnung: 'Regie', erstellt_von_uid: monteur.uid, erstellt_von_name: 'Monteur',
    unterschrieben_am: new Date().toISOString(),
  }));
  await pflicht(admin.from('wartungen').insert({
    company_id: W, customer_id: kunde.id, customer_name: 'Wächter Familie Huber', anlage: 'Gastherme',
    intervall_monate: 12, faellig_am: tag(10),
  }));
  await pflicht(admin.from('assignments').insert({
    company_id: W, date: HEUTE, project_number: nummer, project_id: projekt, user_id: monteur.uid, user_name: 'Monteur',
  }));
  const ruestliste = (await pflicht(admin.from('einsatz_material').insert({
    company_id: W, date: HEUTE, project_number: nummer,
  }).select('id').single()) as { id: string }).id;
  await pflicht(admin.from('einsatz_material_positionen').insert({
    company_id: W, einsatz_material_id: ruestliste, position: 0, name: 'Wächter Fitting', menge: 4, einheit: 'Stk', material_id: artikel,
  }));
  // Eine Anforderung aus der Rüstliste — sonst sähe auch der Administrator bei `ruest_angefordert` nichts.
  await pflicht(admin.from('material_orders').insert({
    id: crypto.randomUUID(), company_id: W, material_id: artikel, material_name: 'Wächter Fitting', quantity: 3,
    user_id: monteur.uid, user_name: 'Monteur', status: 'Offen', transaction_type: 'order', project_number: nummer, project_id: projekt,
    ruestliste_id: ruestliste, ruest_position: 'p-waechter',
  }));
  await pflicht(admin.from('time_entries').insert({
    id: crypto.randomUUID(), company_id: W, user_id: monteur.uid, user_name: 'Monteur', date: tag(-2), status: 'Anwesend',
    start_time: '07:00', end_time: '15:30', break_duration: 30, project_number: nummer, project_id: projekt, vehicle_plate: 'W-123AB',
  }));
  const rechnung = crypto.randomUUID();
  await pflicht(admin.from('invoices').insert({
    id: rechnung, company_id: W, invoice_number: `RE-${JAHR}-0001`, project_number: nummer, project_id: projekt, customer_id: kunde.id,
    customer_name: 'Wächter Familie Huber', invoice_date: tag(-40), due_date: tag(-26), total_netto: 100, total_vat: 20,
    total_brutto: 120, payment_status: 'Offen', art: 'schluss',
  }));
  // Verrechnet und danach zurückgegeben — sonst sähe auch der Administrator bei `rueckgaben_nach_rechnung` nichts (Paket 24, G-10).
  await pflicht(admin.from('invoice_lines').insert({
    company_id: W, invoice_id: rechnung, position: 0, art: 'position', label: 'Wächter Fitting', qty: 5, unit: 'Stk', unit_price: 20, netto: 100,
    material_id: artikel,
  }));
  await pflicht(admin.from('material_orders').insert({
    id: crypto.randomUUID(), company_id: W, material_id: artikel, material_name: 'Wächter Fitting', quantity: 1,
    user_id: monteur.uid, user_name: 'Monteur', status: 'Erledigt', transaction_type: 'return', project_number: nummer, project_id: projekt,
    processed: true, angenommen_am: new Date(Date.now() + 60_000).toISOString(),
  }));
  // Bezahlt, aber die Mahnspesen fehlen — sonst sähe auch der Administrator bei `mahnkosten_offen` nichts (Paket 24, G-8).
  const gemahnt = crypto.randomUUID();
  await pflicht(admin.from('invoices').insert({
    id: gemahnt, company_id: W, invoice_number: `RE-${JAHR}-0002`, project_number: nummer, customer_id: kunde.id, customer_name: 'Wächter Familie Huber',
    invoice_date: tag(-90), due_date: tag(-76), total_netto: 100, total_vat: 20, total_brutto: 120, payment_status: 'Offen',
  }));
  await pflicht(admin.from('invoices').update({ mahnstufe: 1, gemahnt_am: tag(-70), mahnfrist: tag(-63), mahnspesen: 5 }).eq('id', gemahnt));
  await pflicht(admin.from('zahlungseingaenge').insert({
    company_id: W, invoice_id: gemahnt, datum: tag(-60), betrag: 120, art: 'Überweisung', erfasst_von_name: 'Wächter',
  }));
  // Über zwei Baustellen — sonst sähe auch der Administrator bei `sammelrechnungen_der_baustellen` nichts (E-F5).
  const teil = (nr: string) => ({ projectNumber: nr, netto: 50, nachlass: 0, leistungVon: tag(-95), leistungBis: tag(-95) });
  await pflicht(admin.from('invoices').insert({
    id: crypto.randomUUID(), company_id: W, invoice_number: `RE-${JAHR}-0003`, project_number: nummer, customer_id: kunde.id, customer_name: 'Wächter Familie Huber',
    invoice_date: tag(-94), due_date: tag(-80), total_netto: 100, total_vat: 20, total_brutto: 120, payment_status: 'Offen', material_je_ausgabe: true,
    leistung_von: tag(-95), leistung_bis: tag(-95), baustellen: [teil(nummer), teil('W-ZWEI')], weitere_baustellen: 'W-ZWEI',
  }));
  const angebot = (await pflicht(admin.from('quotes').insert({
    company_id: W, quote_number: `AN-${JAHR}-0001`, customer_name: 'Wächter Familie Huber', customer_id: kunde.id,
    quote_date: tag(-5), valid_until: tag(25), status: 'Versendet', vat_rate: 20,
  }).select('id').single()) as { id: string }).id;
  await pflicht(admin.from('auftragseingaenge').insert({
    company_id: W, nummer: `EG-${JAHR}-0001`, quelle: 'telefon', kunde_name: 'Wächter Familie Huber', anliegen: 'Tropfender Hahn',
  }));
  await pflicht(admin.from('liegenschaften').insert({ company_id: W, bezeichnung: 'Wächter Wohnanlage' }));
  // Eine zweite Baustelle ohne Einsatz, ein zweiter, verrechneter Schein, ein Großhändler mit Artikelnummer.
  await pflicht(admin.from('projects').insert({
    company_id: W, project_number: 'WAE-2', customer_name: 'Wächter Familie Huber', customer_id: kunde.id, status: 'Aktiv',
  }));
  const verrechnet = crypto.randomUUID();
  await pflicht(admin.from('work_sheets').insert({
    id: verrechnet, company_id: W, project_id: projekt, project_number: nummer, customer_name: 'Wächter Familie Huber',
    datum: tag(-45), status: 'Unterschrieben', abrechnung: 'Regie', erstellt_von_uid: monteur.uid, erstellt_von_name: 'Monteur',
    unterschrieben_am: new Date().toISOString(),
  }));
  const lieferant = (await pflicht(admin.from('suppliers').insert({ company_id: W, name: 'Wächter Großhandel' }).select('id').single()) as { id: string }).id;
  await pflicht(admin.from('lieferantenartikel').insert({
    company_id: W, supplier_id: lieferant, lieferanten_nr: 'WAE-LN-1', ean: '9001234567890', bezeichnung: 'Wächter Fitting',
    material_id: artikel,
  }));
  const lauf = (await pflicht(admin.from('datanorm_laeufe').insert({
    company_id: W, supplier_id: lieferant, dateiname: 'wae.001', status: 'uebernommen',
  }).select('id').single()) as { id: string }).id;
  const bestellung = (await pflicht(admin.from('bestellungen').insert({
    company_id: W, jahr: JAHR, lfd: 1, nummer: `BE-${JAHR}-0001`, supplier_id: lieferant, lieferant_name: 'Wächter Großhandel', lieferort: 'lager',
  }).select('id').single()) as { id: string }).id;
  await pflicht(admin.from('bestellung_zeilen').insert({ company_id: W, bestellung_id: bestellung, position: 1, bezeichnung: 'Wächter Fitting', menge: 5 }));
  const vorgang = crypto.randomUUID();
  await pflicht(admin.from('befehle_vorgaenge').insert({
    company_id: W, vorgang, befehl: 'umlagern', nutzlast_hash: 'x', ergebnis: { ergebnis: 'gebucht' },
  }));
  // E-B16: ein Fahrzeug mit Bestückung.
  const fahrzeug = (await pflicht(admin.from('fahrzeuge').insert({ company_id: W, kennzeichen: 'W-WAE1' }).select('id').single()) as { id: string }).id;
  const bus = (await pflicht(admin.from('lagerorte').select('id').eq('fahrzeug_id', fahrzeug).maybeSingle()) as { id: string } | null)?.id
    ?? (await pflicht(admin.from('lagerorte').insert({ company_id: W, art: 'fahrzeug', bezeichnung: 'W-WAE1', fahrzeug_id: fahrzeug }).select('id').single()) as { id: string }).id;
  await pflicht(admin.from('fahrzeug_bestueckung').insert({ company_id: W, lagerort_id: bus, material_id: artikel, soll: 3 }));
  const inventur = (await pflicht(admin.from('inventuren').insert({
    company_id: W, lagerort_id: lagerort, bezeichnung: 'Jahresinventur', stichtag: HEUTE,
  }).select('id').single()) as { id: string }).id;
  const kanal = (await pflicht(admin.from('nachrichten_kanaele').insert({
    company_id: W, art: 'baustelle', project_id: projekt,
  }).select('id').single()) as { id: string }).id;
  await pflicht(admin.from('nachrichten_teilnehmer').insert([
    { kanal_id: kanal, user_id: administrator.uid, company_id: W }, { kanal_id: kanal, user_id: monteur.uid, company_id: W },
  ]));
  const nachricht = (await pflicht(admin.from('nachrichten').insert({
    id: crypto.randomUUID(), kanal_id: kanal, company_id: W, von_uid: monteur.uid, von_name: 'Monteur', text: 'Wächter Hallo',
    sende_hash: crypto.randomUUID(),
  }).select('id').single()) as { id: string }).id;

  await pflicht(admin.from('invoice_coverage').insert({ company_id: W, invoice_id: rechnung, art: 'work_sheet', ziel_id: verrechnet }));

  fx = {
    projekt, nummer, kunde: kunde.id, kunde2: kunde2.id, artikel, schein, monteur: monteur.uid, admin: administrator.uid,
    ruestliste, angebot, lagerort, bus, inventur, vorgang, bestellung, kanal, nachricht, verrechnet, lauf,
  };

  freigabe = (await pflicht(administrator.client.from('support_freigaben').insert({
    company_id: W, gewaehrt_von: administrator.uid, grund: 'Wächter', stufe: 'ansehen',
    gilt_bis: new Date(Date.now() + 4 * 3600_000).toISOString(),
  }).select('id').single()) as { id: string }).id;
  await einblickBeginnen(plattform, W, freigabe);
}, 240_000);

/*
  DIE FREIGABE WIEDER ZURÜCKNEHMEN. Eine offene Freigabe dieses Wächters stand
  sonst noch in `support_freigaben_offen` der nächsten Prüfdatei
  (`supportzugang.test.ts` — dort zählt jede offene Freigabe; im vollen Lauf
  vom 29.11.2026 rot gesehen).
*/
let freigabe = '';
afterAll(async () => {
  if (freigabe) await admin.from('support_freigaben').update({ widerrufen_am: new Date().toISOString() }).eq('id', freigabe);
});

async function ergebnis(k: Konto, name: string) {
  const { data, error } = await k.client.rpc(name, AUFRUFE[name](fx));
  return { data: data as unknown, code: error ? (error.code ?? 'fehler') : null, meldung: error?.message ?? null };
}

describe('Wächter Support-Einblick (S-10, M-16)', () => {
  it('jede lesende Funktion steht in genau einer Liste — und hat Angaben', () => {
    const laeuft = new Set(LAEUFT_IM_EINBLICK);
    const zu = new Set(Object.keys(VERSCHLOSSEN));
    expect([...laeuft].filter((f) => zu.has(f)), 'in beiden Listen').toEqual([]);
    expect([...LESENDE_FUNKTIONEN].filter((f) => !laeuft.has(f) && !zu.has(f)).sort(), 'ohne Eintrag').toEqual([]);
    expect([...laeuft, ...zu].filter((f) => !LESENDE_FUNKTIONEN.has(f)), 'nicht (mehr) lesend').toEqual([]);
    expect([...LESENDE_FUNKTIONEN].filter((f) => !AUFRUFE[f]), 'ohne Angaben').toEqual([]);
    for (const [f, z] of Object.entries(VERSCHLOSSEN)) expect(z.grund.length, f).toBeGreaterThan(15);
  });

  it.skipIf(!ERKUNDEN)('erkunden: Ergebnis je Funktion (WAECHTER_ERKUNDEN=1)', async () => {
    const zeilen: string[] = [];
    for (const name of [...LESENDE_FUNKTIONEN].sort()) {
      const a = await ergebnis(administrator, name);
      const s = await ergebnis(plattform, name);
      const gleich = JSON.stringify(a.data) === JSON.stringify(s.data) && a.code === s.code;
      zeilen.push([name, `admin=${a.code ?? (leer(a.data) ? 'leer' : 'daten')}`, `support=${s.code ?? (leer(s.data) ? 'leer' : 'daten')}`,
        gleich ? 'GLEICH' : 'anders', a.meldung ?? '', s.meldung ?? ''].join(' | '));
    }
    (await import('node:fs')).writeFileSync(process.env.WAECHTER_DATEI ?? '/dev/stdout', zeilen.join('\n'));
  }, 120_000);

  it.each(LAEUFT_IM_EINBLICK.map((f) => [f]))('läuft im Einblick: %s', async (name) => {
    const soll = await ergebnis(administrator, name);
    expect(soll.code, `${name}: ${soll.meldung}`).toBeNull();
    expect(leer(soll.data), `${name}: der Administrator sieht nichts — die Prüfung trüge nicht`).toBe(false);
    expect(await ergebnis(plattform, name)).toEqual(soll);
  });

  it.each(Object.entries(VERSCHLOSSEN).filter(([, z]) => !z.eigenes).map(([f]) => [f]))('bleibt verschlossen: %s', async (name) => {
    const ist = await ergebnis(plattform, name);
    if (ist.code !== null) return;
    const soll = await ergebnis(administrator, name);
    if (leer(soll.data)) {
      expect(leer(ist.data), name).toBe(true);
    } else {
      expect(ist.data, name).not.toEqual(soll.data);
    }
  });
});
