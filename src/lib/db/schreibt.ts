/**
 * WAS EINE DATENBANKFUNKTION SCHREIBT (L-7, Durchsicht 23.11.2026).
 *
 * Eigenes Schreiben zeigt sich in den Live-Listen sofort, ohne auf den Kanal
 * zu warten (`eigeneAenderung.ts`) — aber nur auf den einfachen Schreibwegen.
 * Ein Einsatz, ein Urlaub oder ein Lagereingang geht über eine
 * Datenbankfunktion: ohne Live-Kanal (ein Netz, das Websockets sperrt) blieb
 * die eigene Seite auf dem alten Stand.
 *
 * EINE STELLE STATT HUNDERT AUFRUFE. Jeder Aufruf geht durch das `fetch` des
 * Clients (`supabase.ts`), auch der aus einer Hülle und der aus dem
 * Ausgangsfach. Dort steht der Name in der Adresse, und eine neue Stelle in
 * der App kann das Melden nicht vergessen.
 *
 * DIE LISTE IST GEPRÜFT, NICHT GEPFLEGT: `tests/supabase/schreibt.test.ts`
 * liest aus der Datenbank, welche Tabellen jede von der App gerufene Funktion
 * beschreibt — samt den Funktionen und Auslösern dahinter —, und verlangt
 * genau diese Einträge.
 */
import { eigeneAenderung } from './eigeneAenderung';

/** Die Tabellen, auf deren Änderungen die App hört (`kanalHalten`). */
export type LiveTabelle =
  | 'assignments' | 'einsatz_material' | 'invoices' | 'lagerbestaende' | 'material_orders'
  | 'materials' | 'nachrichten_teilnehmer' | 'projects' | 'time_entries' | 'user_prefs';

const plan = 'assignments einsatz_material material_orders';
const lager = 'lagerbestaende materials';
const ware = `${lager} material_orders`;
const beleg = 'invoices material_orders time_entries';

const TABELLEN: Record<string, string> = {
  anforderung_abschliessen: ware,
  anforderung_aus_lager: 'material_orders',
  anforderung_eilig_setzen: 'material_orders',
  anforderung_loeschen: ware,
  anforderung_status_setzen: 'material_orders',
  anforderung_zurueckziehen: 'material_orders',
  angebot_annahme_zuruecknehmen: 'projects',
  angebot_annehmen_mit_ziel: 'projects',
  arbeitszeit_aendern: 'time_entries',
  arbeitszeit_aenderung_entfernen: 'time_entries',
  artikel_auslaufen: 'materials',
  artikel_einheit_aendern: 'materials',
  baustelle_abschliessen: 'projects',
  baustelle_umnummern: `${plan} projects time_entries`,
  berufsschule_eintragen: 'time_entries',
  bestand_anpassen: 'materials',
  bestellung_anlegen: 'material_orders',
  bestellung_termin_setzen: 'material_orders',
  betriebsurlaub_anlegen: 'time_entries',
  betriebsurlaub_loeschen: 'time_entries',
  datanorm_uebernehmen: 'materials',
  eingang_zu_baustelle: 'projects',
  einkauf_geliefert: ware,
  einkauf_stornieren: 'material_orders',
  einkauf_teillieferung: ware,
  einsatz_entfernen: plan,
  einsatz_folgetage: plan,
  einsatz_folgetage_entfernen: plan,
  einsatz_loeschen: plan,
  einsatz_speichern: plan,
  einsatz_umplanen: plan,
  freistellung_eintragen: 'time_entries',
  freistellung_entscheiden: 'time_entries',
  guthaben_umbuchen: 'invoices',
  inventur_buchen: lager,
  kommissionsartikel_im_lager: 'materials',
  kontoauszug_verbuchen: 'invoices',
  krankmeldung_loeschen: 'time_entries',
  krankmeldung_speichern: 'time_entries',
  kunde_umbenennen: 'projects',
  kunden_zusammenfuehren: 'invoices projects',
  laden_umschalten: `${lager} einsatz_material`,
  lager_eingang: ware,
  lager_inventur: lager,
  lieferantenartikel_als_neu: 'materials',
  lieferantenartikel_loesen: 'materials',
  lieferantenartikel_zuordnen: 'materials',
  mahnkosten_verzicht_aufheben: 'invoices',
  mahnkosten_verzichten: 'invoices',
  mahnung_festhalten: 'invoices',
  mahnung_zuruecknehmen: 'invoices',
  zahlstand_neu_rechnen: 'invoices',
  nachricht_loeschen: 'nachrichten_teilnehmer',
  nachricht_reagieren: 'nachrichten_teilnehmer',
  nachricht_senden: 'nachrichten_teilnehmer',
  nachrichten_folgen: 'nachrichten_teilnehmer',
  nachrichten_hinzufuegen: 'nachrichten_teilnehmer',
  nachrichten_kanal_direkt: 'nachrichten_teilnehmer',
  nachrichten_kanal_runde: 'nachrichten_teilnehmer',
  nachrichten_stumm: 'nachrichten_teilnehmer',
  nachrichten_verlassen: 'nachrichten_teilnehmer',
  person_loeschen: 'assignments einsatz_material materials nachrichten_teilnehmer projects',
  rechnung_anlegen: beleg,
  rechnung_ausstellen: beleg,
  rechnung_ersetzen: beleg,
  rechnung_stornieren: beleg,
  rechnung_storno_aufheben: beleg,
  rechnungskorrektur_aufheben: 'invoices',
  rechnungskorrektur_ausstellen: 'invoices',
  retoure_anlegen: ware,
  retoure_annehmen: ware,
  ruestliste_speichern: 'einsatz_material material_orders',
  ruecklass_faellig_stellen: 'invoices',
  schein_verbrauch_buchen: lager,
  schein_verbrauch_zuruecknehmen: lager,
  stornorechnung_ausstellen: 'invoices',
  umlagern: lager,
  urlaub_eintragen: 'time_entries',
  urlaub_entscheiden: 'time_entries',
  urlaub_kuerzen: 'time_entries',
  urlaubsanspruch_aendern: 'time_entries',
  urlaubsanspruch_aenderung_entfernen: 'time_entries',
  urlaubsjahr_umstellen: 'time_entries',
  verkaufspreise_nachziehen: 'materials',
  verkaufspreise_vorschlagen: 'materials',
  wartung_einplanen: 'projects',
  wegzeit_umstellen: 'time_entries',
  zahlung_loeschen: 'invoices',
  zeit_aufteilen: 'time_entries',
  zeit_einfuegen: 'time_entries',
  zeit_korrektur_entscheiden: 'time_entries',
  zeit_timer_buchen: 'time_entries',
  zeit_timer_zeitraum_buchen: 'time_entries',
};

/** Die Live-Tabellen, die diese Datenbankfunktion beschreibt — leer, wenn keine. */
export function schreibt(funktion: string): string[] {
  return TABELLEN[funktion]?.split(' ') ?? [];
}

export const SCHREIBENDE_FUNKTIONEN: readonly string[] = Object.keys(TABELLEN);

/** Was eine Live-Tabelle beschreibt und trotzdem nichts meldet — mit Grund. */
export const MELDET_NICHT: Record<string, string> = {
  nachrichten_gelesen: 'Das Gespräch ruft sie nach jedem Laden; eine Meldung ließe es wieder laden — endlos. Die Zahl im Menü holt es selbst.',
};

const PFAD = '/rest/v1/rpc/';

/** `fetch`, das nach einem geglückten schreibenden Funktionsaufruf die Live-Listen abgleichen lässt — sonst unverändert. */
export function schreibenMelden(basis: typeof fetch): typeof fetch {
  return async (eingabe, init) => {
    const antwort = await basis(eingabe, init);
    if (antwort.ok) {
      const adresse = typeof eingabe === 'string' ? eingabe : eingabe instanceof URL ? eingabe.href : eingabe.url;
      const ab = adresse.indexOf(PFAD);
      if (ab >= 0) schreibt(adresse.slice(ab + PFAD.length).split('?')[0]).forEach(eigeneAenderung);
    }
    return antwort;
  };
}
