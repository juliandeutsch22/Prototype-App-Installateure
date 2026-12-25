/**
 * Der Betrieb, durch den geklickt wird.
 *
 * ANGELEGT WIRD ÜBER DEN DIENSTZUGANG, nicht über die App. Das ist Absicht:
 * geprüft werden soll der Weg des Monteurs, nicht das Anlegen von Konten —
 * und ein Aufbau, der selbst durch die Oberfläche geht, fällt bei jedem
 * Fehler in der Oberfläche gleich zweimal um, ohne zu sagen, welcher der
 * beiden gemeint war.
 *
 * LEER ZUM START. Der Aufbau räumt seinen Betrieb vorher ab; sonst stünde
 * beim zweiten Lauf die Buchung vom ersten im Weg, und eine Prüfung, die nur
 * auf einer frischen Datenbank durchgeht, glaubt einem irgendwann niemand
 * mehr.
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { fassungEinsAnlegen } from '../rechtstexteFassungEins';

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

export const admin = createClient(API, SERVICE, { auth: { persistSession: false } });

export const BETRIEB = 'durchklick';
export const PASSWORT = 'durchklick-2026';

export const MONTEUR = { email: 'monteur@durchklick.test', name: 'Max Monteur' };
/*
  DAS BÜRO IST BUCHHALTUNG, nicht Verwaltung. „Rechnungen" steht nur der
  Buchhaltung und der Führung offen — mit der Verwaltungsrolle fehlt der
  Eintrag in der Navigation, und der Durchlauf sucht einen Verweis, den es für
  diesen Benutzer richtigerweise nicht gibt.
*/
export const BUERO = { email: 'buero@durchklick.test', name: 'Berta Büro' };
/*
  DIE CHEFIN GIBT ES WEGEN DES KATALOGIMPORTS. Er setzt Einkaufspreise, und
  die setzt nur die Geschäftsführung — mit der Buchhaltungsrolle fehlt der
  Reiter, richtigerweise.
*/
export const CHEFIN = { email: 'chefin@durchklick.test', name: 'Carla Chefin' };

export const BAUSTELLE = { nummer: 'B-2026-0001', kunde: 'Familie Huber' };
export const ARTIKEL = { name: 'Kupferrohr 15mm', einheit: 'm' };
/**
 * Für die Bestellvorschläge (M04b): 2 im Lager, Mindestmenge 5, Sollbestand
 * 12, in Fünfern bestellt — vorgeschlagen werden 10.
 */
export const VORSCHLAG_ARTIKEL = { name: 'Absperrventil 3/4', einheit: 'Stk', bestand: 2, mindestmenge: 5, sollbestand: 12, verpackungseinheit: 5 };

/** Legt ein Konto an — oder richtet das vorhandene wieder her. */
async function konto(
  email: string, name: string, rolle: string,
): Promise<string> {
  /*
    MIT SEITENGRÖSSE. `listUsers()` liefert ohne Angabe die ersten fünfzig —
    auf einem Entwicklungsstapel, auf dem sich Konten angesammelt haben, ist
    das vorhandene Konto dann nicht dabei, und das Anlegen scheitert mit
    „already been registered". Auf einer frischen Datenbank fiel das nie auf.
  */
  const vorhanden = await admin.auth.admin.listUsers({ perPage: 1000 });
  const alt = vorhanden.data.users.find((u) => u.email === email);
  if (alt) await admin.auth.admin.deleteUser(alt.id);

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORT,
    email_confirm: true,
    app_metadata: { company_id: BETRIEB, role: rolle, active: true },
  });
  if (error) throw error;
  const uid = data.user!.id;
  const { error: fehler } = await admin.from('users').upsert({
    id: uid, company_id: BETRIEB, name, email, role: rolle, active: true,
  });
  if (fehler) throw new Error(fehler.message);
  return uid;
}

/**
 * Weckt eine Edge Function, bevor der erste Durchklick sie braucht.
 *
 * DER ERSTE AUFRUF IST EIN KALTSTART (offene Punkte C13). „Benutzername" ist
 * der erste Weg im Lauf und wartet 20 s auf das Startpasswort; einmal (#169)
 * reichte das nicht, weil die Laufzeit die Funktion erst hochfahren musste.
 * Ein Vorabflug (OPTIONS) startet sie, ohne etwas anzulegen. Scheitert das
 * Wecken, bricht der Aufbau NICHT ab — dann sagt der Durchklick selbst, was
 * los ist, statt dass ein Hilfsschritt die eigentliche Prüfung verdeckt.
 */
async function aufwecken(name: string): Promise<void> {
  const bis = Date.now() + 60_000;
  while (Date.now() < bis) {
    try {
      const antwort = await fetch(`${API}/functions/v1/${name}`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost', 'Access-Control-Request-Method': 'POST' },
      });
      if (antwort.status < 500) return;
    } catch {
      // Noch nicht erreichbar — gleich noch einmal.
    }
    await new Promise((weiter) => setTimeout(weiter, 1000));
  }
  console.warn(`Edge Function „${name}“ ließ sich nicht wecken.`);
}

export default async function aufbau(): Promise<void> {
  // Die Funktionen, die die Durchklicks aufrufen, zuerst — parallel zum Rest.
  const geweckt = Promise.all([aufwecken('mitarbeiter-anlegen'), aufwecken('passwort-vergeben')]);

  /*
    IMPRESSUM UND DATENSCHUTZ BRAUCHEN IHRE FASSUNG 1 (E45). Sie kommt mit der
    Migration; liefen davor die Datenbankprüfungen, haben die alle Tabellen
    geleert. Derselbe Befehl wie in der Migration, er fügt nur ein, was fehlt.
  */
  const db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  try {
    await fassungEinsAnlegen(db);
  } finally {
    await db.end();
  }

  // Mit Anschrift: ohne sie stellt die App keine Rechnung aus (§ 11 UStG,
  // Launch-Check 25.09.2026, M1) — ein Betrieb ohne sie ist ein anderer Test.
  await admin.from('companies').upsert({
    id: BETRIEB, name: 'Durchklick GmbH', address_line: 'Prüfgasse 1, 1010 Wien',
  });

  // Abräumen in der Reihenfolge der Abhängigkeiten: die Fremdschlüssel halten
  // sonst fest, was weg soll.
  for (const t of [
    'work_sheet_material', 'work_sheets',
    'invoices', 'material_orders', 'time_entries',
    // M06b: die freien Zeitfelder — ein liegengebliebenes Pflichtfeld ließe jede Buchung eines Durchklicks scheitern.
    'zeitbuchung_feldwerte', 'zeitfeld_fassungen', 'zeitfeld_definitionen',
    // Sonderurlaub (Plan 10.3): hängt an der Person; bliebe er stehen, ließe
    // sich das Konto des Monteurs beim nächsten Lauf nicht neu anlegen.
    'urlaubsanspruch_anpassungen', 'freistellungen',
    // Der Auftragseingang (M02b): verweist auf Termine, Baustellen, Angebote und Kunden.
    'auftragseingaenge',
    // Termine (Plan 10.4): halten Konten, Baustellen und Kunden fest.
    'termine',
    // M03a: die Lieferantenartikel vor den Läufen, auf die sie zeigen.
    'assignments', 'datanorm_zeilen', 'material_prices', 'lieferantenartikel', 'datanorm_laeufe',
    // Annahme-Links (M02a) und Angebote: ein angenommenes hält seine Baustelle fest.
    'angebot_links', 'quotes',
    // M04b: die Posten der Einkaufsliste vor den Artikeln, auf die sie zeigen.
    'einkauf_posten',
    // Paket 25: die Bestellungen — nach den Zeilen, die auf sie zeigen, vor den Großhändlern.
    'bestellungen',
    // Lager je Ort (T-16): Bewegungen und Bestände hängen am Artikel.
    'lagerbewegungen', 'lagerbestaende',
    'rabattsaetze', 'materials', 'projects',
    // Liegenschaften (M02c): nach den Baustellen, die auf sie zeigen; Tops und Beteiligte gehen mit.
    'liegenschaften',
    'customers', 'suppliers',
  ]) {
    /*
      SCHEITERT DAS ABRÄUMEN, BRICHT DER AUFBAU AB (18.11.2026). Vorher lief
      er still weiter: die Lagerbewegungen fehlten in der Liste, der Artikel
      ließ sich nicht löschen, und jeder Lauf legte „Kupferrohr 15mm“ ein
      weiteres Mal an — nach vierzehn Läufen scheiterten 24 Wege an
      Dubletten, weit weg von der Ursache. Ebenso stand hier eine Tabelle,
      die es längst nicht mehr gab.
    */
    const { error } = await admin.from(t).delete().eq('company_id', BETRIEB);
    if (error) throw new Error(`Abräumen von „${t}“ gescheitert: ${error.message}`);
  }

  await konto(MONTEUR.email, MONTEUR.name, 'Mitarbeiter');
  await konto(BUERO.email, BUERO.name, 'Buchhaltung');
  await konto(CHEFIN.email, CHEFIN.name, 'Geschäftsführung');

  const { error: kundeFehler } = await admin.from('customers').insert({
    company_id: BETRIEB, name: BAUSTELLE.kunde, address: 'Hauptstrasse 1, 1010 Wien',
    // Ohne Kundenart entsteht seit Runde 3 (M10) keine Rechnung — ein gepflegter Kunde hat sie.
    kundenart: 'privat',
  });
  if (kundeFehler) throw new Error(kundeFehler.message);

  const { error: baustelleFehler } = await admin.from('projects').insert({
    company_id: BETRIEB,
    project_number: BAUSTELLE.nummer,
    description: 'Badsanierung Huber',
    customer_name: BAUSTELLE.kunde,
    address: 'Hauptstrasse 1, 1010 Wien',
    status: 'Aktiv',
  });
  if (baustelleFehler) throw new Error(baustelleFehler.message);

  const { error: artikelFehler } = await admin.from('materials').insert({
    company_id: BETRIEB, name: ARTIKEL.name, unit: ARTIKEL.einheit, stock: 100,
    category: 'Rohre', article_number: 'KR-15',
  });
  if (artikelFehler) throw new Error(artikelFehler.message);

  const { error: vorschlagFehler } = await admin.from('materials').insert({
    company_id: BETRIEB, name: VORSCHLAG_ARTIKEL.name, unit: VORSCHLAG_ARTIKEL.einheit, stock: VORSCHLAG_ARTIKEL.bestand,
    lagerartikel: true, mindestmenge: VORSCHLAG_ARTIKEL.mindestmenge, sollbestand: VORSCHLAG_ARTIKEL.sollbestand,
    verpackungseinheit: VORSCHLAG_ARTIKEL.verpackungseinheit, category: 'Armaturen', article_number: 'AV-34',
  });
  if (vorschlagFehler) throw new Error(vorschlagFehler.message);

  await geweckt;
}
