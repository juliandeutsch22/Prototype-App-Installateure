/**
 * DER WÄCHTER.
 *
 * Nicht die Regeln selbst, sondern die Frage, ob überhaupt eine da ist. Eine
 * Tabelle ohne Zeilenschutz fällt niemandem auf: sie funktioniert tadellos,
 * nur eben für alle. Das ist der Fehler, der einen Mandantenbetrieb beendet,
 * und er entsteht nicht durch Nachlässigkeit, sondern dadurch, dass in einem
 * halben Jahr jemand eine Tabelle hinzufügt und die drei Zeilen vergisst.
 *
 * Dieselbe Idee wie `tests/unit/abfragegrenzen.test.ts` auf der Firestore-
 * Seite: der Test kennt keine Liste von Tabellen, er fragt die Datenbank.
 * Eine neue Tabelle ist damit automatisch geprüft — oder sie fällt durch.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { Client } from 'pg';
import { FUNKTION_MUSS_ENTHALTEN } from './funktionMussEnthalten';

const VERBINDUNG = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

let db: Client;

beforeAll(async () => {
  db = new Client({ connectionString: VERBINDUNG });
  await db.connect();
}, 30_000);

async function zeilen<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  const r = await db.query(sql);
  return r.rows as T[];
}

describe('Zeilenschutz', () => {
  it('ist auf JEDER Tabelle in public eingeschaltet', async () => {
    const ohne = await zeilen<{ tablename: string }>(`
      select tablename from pg_tables
       where schemaname = 'public' and rowsecurity = false
       order by tablename
    `);
    expect(ohne.map((r) => r.tablename)).toEqual([]);
  });

  it('gibt der Rolle `anon` auf KEINER Tabelle ein Recht', async () => {
    /*
      DIE ROLLE HINTER DEM ÖFFENTLICHEN SCHLÜSSEL.

      Der Schlüssel steht im ausgelieferten JavaScript; jede Anfrage ohne
      Anmeldetoken kommt als `anon` an. Supabase vergibt im Schema `public`
      per Vorgabe SELECT, INSERT, UPDATE und DELETE an `anon` — zwischen
      einem Fremden ohne Konto und den Löhnen dieses Betriebs stand damit
      genau eine Sache: der Zeilenschutz.

      Kein Loch, solange alle siebzig Richtlinien stimmen. Der Punkt ist die
      REICHWEITE eines künftigen Fehlers: fällt eine Richtlinie einmal zu
      weit aus, liest es mit `anon`-Rechten das halbe Internet und ohne sie
      bestenfalls ein angemeldeter Mitarbeiter eines anderen Betriebs.

      Dieser Test ist zugleich die Stelle, an der die Lücke auffällt, die
      `20260914090000_anon_zumachen.sql` nicht schliessen kann: eine von Hand
      in der Dashboard-Maske angelegte Tabelle entsteht als `supabase_admin`
      und bekommt die alte Vorgabe. Sie würde hier rot.
    */
    const mitRecht = await zeilen<{ table_name: string; privilege_type: string }>(`
      select table_name, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee = 'anon'
       order by 1, 2
    `);
    expect(mitRecht.map((r) => `${r.table_name}:${r.privilege_type}`)).toEqual([]);
  });

  /*
    DASSELBE FÜR ANGEMELDETE KONTEN, beschränkt auf die drei Rechte, über die
    der Zeilenschutz nicht entscheidet (`20261117035000_authenticated_ohne_truncate.sql`).
    TRUNCATE leert eine Tabelle für ALLE Betriebe, ohne eine einzige Regel
    zu fragen; TRIGGER hängt eigenen Code an fremde Zeilen; REFERENCES
    verrät über einen Fremdschlüssel, welche Kennungen es gibt. Über
    PostgREST ist keines erreichbar — es geht, wie bei `anon`, um die
    Reichweite eines künftigen Fehlers. Lesen und Schreiben entscheidet der
    Zeilenschutz; das prüft hier niemand.
  */
  const OHNE_ZEILENSCHUTZ = `
      select table_name, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee = 'authenticated'
         and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')
       order by 1, 2`;

  it('gibt angemeldeten Konten auf KEINER Tabelle TRUNCATE, TRIGGER oder REFERENCES', async () => {
    const mitRecht = await zeilen<{ table_name: string; privilege_type: string }>(OHNE_ZEILENSCHUTZ);
    expect(mitRecht.map((r) => `${r.table_name}:${r.privilege_type}`)).toEqual([]);
  });

  /*
    MAINTAIN (ab Postgres 17): erlaubt LOCK TABLE — eine Sperre hält die
    Tabelle für alle Betriebe an, ohne dass der Zeilenschutz gefragt wird.
    `information_schema` führt das Recht nicht; gefragt wird deshalb
    `has_table_privilege` je Tabelle und Sicht. Unter 17 gibt es das Recht
    nicht, und die Prüfung hat nichts zu prüfen.
  */
  const MIT_MAINTAIN = `
      select c.relname as table_name from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p', 'f')
         and has_table_privilege('authenticated', c.oid, 'MAINTAIN')
       order by 1`;
  const kenntMaintain = async () =>
    Number((await zeilen<{ v: string }>(`select current_setting('server_version_num') as v`))[0].v) >= 170000;

  it('gibt angemeldeten Konten auf KEINER Tabelle MAINTAIN (LOCK TABLE ohne Zeilenschutz)', async () => {
    if (!(await kenntMaintain())) return;
    expect((await zeilen<{ table_name: string }>(MIT_MAINTAIN)).map((r) => r.table_name)).toEqual([]);
  });

  it('Gegenprobe MAINTAIN: eine neue Tabelle bekommt es nicht — und ein von Hand vergebenes fiele auf', async () => {
    if (!(await kenntMaintain())) return;
    await db.query('begin');
    try {
      await db.query('create table public.probe_ohne_maintain (id uuid primary key)');
      expect((await zeilen<{ table_name: string }>(MIT_MAINTAIN)).map((r) => r.table_name)).not.toContain('probe_ohne_maintain');
      await db.query('grant maintain on public.probe_ohne_maintain to authenticated');
      expect((await zeilen<{ table_name: string }>(MIT_MAINTAIN)).map((r) => r.table_name)).toContain('probe_ohne_maintain');
    } finally {
      await db.query('rollback');
    }
  });

  it('Gegenprobe: eine neue Tabelle bekommt die drei Rechte nicht mehr — und eine von Hand vergebene fiele auf', async () => {
    await db.query('begin');
    try {
      // Die Vorgabe: was als `postgres` neu entsteht, trägt sie nicht (mehr).
      await db.query('create table public.probe_ohne_truncate (id uuid primary key)');
      const neu = await zeilen<{ table_name: string }>(OHNE_ZEILENSCHUTZ);
      expect(neu.filter((r) => r.table_name === 'probe_ohne_truncate')).toEqual([]);
      // Der Wächter selbst: wer sie von Hand wieder vergibt, wird gefunden.
      await db.query('grant truncate on public.probe_ohne_truncate to authenticated');
      const vergeben = await zeilen<{ table_name: string; privilege_type: string }>(OHNE_ZEILENSCHUTZ);
      expect(vergeben.map((r) => `${r.table_name}:${r.privilege_type}`)).toContain('probe_ohne_truncate:TRUNCATE');
    } finally {
      await db.query('rollback');
    }
  });

  it('prüft in JEDER Richtlinie auf einer Betriebstabelle auch wirklich den Betrieb', async () => {
    // Eingeschalteter Zeilenschutz ohne Betriebsprüfung wäre eine Tür mit
    // Schloss und ohne Riegel: die Richtlinie greift, erlaubt aber allen alles.
    //
    // Gefragt wird nach JEDER Richtlinie, nicht nach der Tabelle. Der erste
    // Anlauf fragte „hat diese Tabelle irgendeine Richtlinie mit app.darf" —
    // und liess damit durchgehen, dass neben einer richtigen eine zweite,
    // offene stand. Genau so entsteht das Leck: nicht dadurch, dass die
    // Prüfung fehlt, sondern dadurch, dass eine daneben sie aushebelt.
    const offen = await zeilen<{ tabelle: string; richtlinie: string }>(`
      select p.tablename as tabelle, p.policyname as richtlinie
        from pg_policies p
       where p.schemaname = 'public'
         and exists (
           select 1 from information_schema.columns col
            where col.table_schema = 'public' and col.table_name = p.tablename
              and col.column_name = 'company_id')
         -- Vier Namen gelten, und alle vier nehmen die company_id DER ZEILE
         -- entgegen: app.darf (der Regelfall), app.betriebsmitglied (die
         -- strengere Haelfte davon, ohne den Supportzweig -- sie steht dort,
         -- wo eine Regel auf app.darf zurueckfragen wuerde und sich im Kreis
         -- drehte), app.support_liest (der Supportzweig allein, gebunden
         -- an eine gueltige Freigabe DIESES Betriebs) und app.freigabe_gilt
         -- (der erste Protokolleintrag eines Einblicks, B4: die genannte
         -- Freigabe muss gelten UND diesem Betrieb gehoeren).
         --
         -- Was hier NICHT stehen darf, ist app.ist_plattform(): das prueft
         -- das Konto und nicht die Zeile -- und waere damit genau die offene
         -- Richtlinie, die dieser Test sucht.
         --
         -- Seit 09.10.2026 (Zeilenschutz einmal je Abfrage) stehen die
         -- ersten drei als Vergleich der Spalte mit app.lesebetrieb() bzw.
         -- app.supportbetrieb() -- dieselbe Pruefung, einmal je Abfrage
         -- gerechnet. Verlangt wird der VERGLEICH MIT DER SPALTE, nicht nur
         -- der Name: company_id = ( SELECT app.lesebetrieb() …
         and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) not like '%app.darf%'
         and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) not like '%app.betriebsmitglied%'
         and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) not like '%app.support_liest%'
         and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) not like '%app.freigabe_gilt%'
         and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) !~ 'company_id = \\( SELECT app\\.(lesebetrieb|supportbetrieb)\\(\\)'
       order by 1, 2
    `);
    expect(offen.map((r) => `${r.tabelle}.${r.richtlinie}`)).toEqual([]);
  });

  it('lässt die Monatsbilanz mit den Rechten des Fragenden laufen', async () => {
    // Eine Sicht erbt den Zeilenschutz ihrer Tabellen NICHT von selbst. Ohne
    // security_invoker liefe sie mit den Rechten dessen, der sie angelegt hat
    // — und wäre ein Fenster in alle Betriebe.
    const [sicht] = await zeilen<{ optionen: string[] | null }>(`
      select c.reloptions as optionen
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'monthly_stats'
    `);
    expect(sicht.optionen ?? []).toContain('security_invoker=on');
  });

  it('lässt den Betrieb einer Zeile nirgends nachträglich wechseln', async () => {
    // Ohne diesen Riegel könnte ein Betrieb seine eigene Zeile einem anderen
    // unterschieben — die Richtlinie prüft beim Ändern ja nur, dass sie ihm
    // gehört, nicht dass sie ihm weiterhin gehört.
    const ohneRiegel = await zeilen<{ tabelle: string }>(`
      select c.relname as tabelle
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and exists (
           select 1 from information_schema.columns col
            where col.table_schema = 'public' and col.table_name = c.relname
              and col.column_name = 'company_id')
         and exists (
           select 1 from pg_policies p
            where p.schemaname = 'public' and p.tablename = c.relname
              and p.cmd in ('UPDATE', 'ALL'))
         and not exists (
           select 1 from pg_trigger t
            where t.tgrelid = c.oid and not t.tgisinternal
              and pg_get_triggerdef(t.oid) like '%betrieb_unveraenderlich%')
       order by 1
    `);
    expect(ohneRiegel.map((r) => r.tabelle)).toEqual([]);
  });

  it('lässt einen Supportzugang nirgends schreiben', async () => {
    /*
      DIESELBE BAUART WIE DER BETRIEBSRIEGEL DARÜBER, und aus demselben Grund:
      die meisten Schreibregeln verlangen ohnehin eine Rolle, und ein
      Plattformkonto hat keine. „Die meisten" ist aber keine Zusage. EINE
      Regel, die zum Schreiben nur `app.darf` prüft, machte aus dem Lesezugang
      einen Schreibzugang — unbemerkt, weil nichts scheitert.

      Zwei Tabellen stehen absichtlich nicht in der Liste: das Protokoll
      entsteht gerade durch den Supportzugang, und die Freigaben muss der
      Notzugang schreiben können. Beide sind einzeln geregelt und in
      `supportzugang.test.ts` einzeln geprüft.

      ZWEI RIEGEL SIND ERLAUBT, und der Unterschied ist die Stufe.
      `support_schreibt_nicht` lässt eine Freigabe der Stufe „mitarbeiten"
      durch; `support_niemals` tut das nicht und liegt deshalb auf den drei
      Tabellen, die ein Supportzugang nicht einmal LESEN darf —
      Zeitbuchungen, Urlaube, Scheinfotos. Blind ändern zu können, was man
      nicht sehen darf, wäre die schlechteste aller Kombinationen. Gefragt
      ist hier, dass ÜBERHAUPT einer der beiden daliegt: eine Tabelle ganz
      ohne Riegel ist die Lücke, um die es geht.
    */
    const { rows: ohneRiegel } = await db.query<{ tabelle: string }>(`
      select c.relname as tabelle
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relkind = 'r'
         and c.relname not in ('support_zugriffe', 'support_freigaben')
         and exists (
           select 1 from information_schema.columns col
            where col.table_schema = 'public' and col.table_name = c.relname
              and col.column_name = 'company_id')
         and not exists (
           select 1 from pg_trigger t
            where t.tgrelid = c.oid and not t.tgisinternal
              and t.tgfoid in (
                'app.support_schreibt_nicht'::regproc,
                'app.support_niemals'::regproc))
       order by 1
    `);
    expect(ohneRiegel.map((r) => r.tabelle)).toEqual([]);
  });
});

describe('Interne Hilfsfunktionen', () => {
  it('sind für angemeldete und anonyme Konten nicht ausführbar', async () => {
    /*
      PRÜFLAUF 25.09.2026 (P3-21). Das Schema `app` steht nicht auf der
      Schnittstelle — aber per Vorgabe durfte `authenticated` JEDE Funktion
      darin ausführen, auch die, die in `auth.users` schreiben oder mit dem
      Dienstschlüssel nach aussen rufen. „Nicht erreichbar" ist eine
      Eigenschaft der Konfiguration; das Ausführungsrecht ist die Grenze, die
      auch dann noch hält, wenn die sich ändert.
    */
    const intern = [
      'app.ansprueche_setzen(uuid, jsonb, text[])',
      'app.konto_sperren(uuid, boolean)',
      'app.sitzungen_beenden(uuid)',
      // K2: die Push-Anmeldungen eines Kontos — nur über Sperren und Sitzungsende.
      'app.push_anmeldungen_entfernen(uuid)',
      // K10: offene Passwort-Bitten beim Sperren schließen — nur über `app.konto_sperren`.
      'app.passwort_anfragen_schliessen(uuid)',
      'app.ausleitung_anstossen()',
      'app.ausleitung_nachsehen()',
      // K3: Warteschlange des Nachtlaufs — nur pg_cron stößt sie an.
      'app.ausleitung_weiter()',
      'app.ausleitung_gleichzeitig()',
      'app.push_anstossen(jsonb)',
      'app.anstoss_kopfzeilen(text)',
      // Personen nur aus dem eigenen Betrieb (C2): sonst eine Auskunft, wer wo arbeitet.
      'app.personen_im_betrieb(text, uuid[])',
      'app.personen_pruefen()',
      // Nachtlauf (C10) und Gedächtnis der alten Baustellennummern (C8).
      'app.pruefsummen_nachtragen()',
      'app.alte_nummer_merken()',
      // Rückwirkende eigene Krankmeldung (A4).
      'app.krank_rueckwirkend_pruefen()',
      // Einlass der alten Spalten für Kostensätze und Einkaufspreise (B1).
      'app.kostensaetze_einlass()',
      'app.einkaufspreis_einlass()',
      'app.zeitkonto_einlass_anlegen()',
      'app.zeitkonto_einlass_ueberstunden()',
      'app.zeitkonto_einlass_urlaub()',
      // Welcher Einblick gerade gilt (B3) — nur für die Supportfunktionen.
      'app.einblick_aktuell()',
      // Ende der Aufbewahrung (B8) — nur die Löschung rechnet damit.
      'app.aufbewahrt_bis(date)',
      // Betriebe deaktivieren und löschen (Nachtest 01.10.2026, Paket D).
      'app.betrieb_ruht(text)',
      'app.zustand_zeile(text)',
      'app.grund_pflicht(text)',
      'app.plattform_pflicht()',
      'app.plattform_konto_pflicht(uuid)',
      'app.loeschung_pruefen(text, text)',
      'app.kennung_nicht_gesperrt()',
      'app.protokoll_unveraenderlich()',
      // Kontingent eines Sonderurlaubs-Anlasses — nur `freistellung_entscheiden` (Runde 3, G17).
      'app.anlass_kontingent(text, text)',
      // Auslöser der IBAN-Prüfung und der Zwei-Faktor-Pflicht (Runde 3, H3 und H1).
      'app.bankverbindung_pruefen()',
      'app.zwei_faktor_pflicht_pruefen()',
      // Der Papierkorb (M01d): wer und wann setzen nur diese Auslöser.
      'app.angebot_papierkorb()',
      'app.schein_verworfen_am()',
      // Lagerorte und Schreibbefehle (M04a): Auslöser, Hauptlager, Vorgänge — nur die Befehle selbst.
      'app.hauptlager_anlegen(text)',
      'app.ortsbestand_waechter()',
      'app.ortsbewegung_schreiben()',
      'app.lagerartikel_bleibt_bei_ortsbestand()',
      'app.anforderung_ort_fest()',
      'app.lager_kontext_ort(uuid, uuid)',
      'app.befehl_vorgang(jsonb)',
      'app.befehl_beginnen(text, uuid, text, jsonb)',
      'app.befehl_abschliessen(text, uuid, jsonb)',
      // M03a: was der Stammartikel aus seinen Lieferantenartikeln nachzieht, und der Vorschlag ohne Rechteprüfung.
      'app.stamm_nachziehen(uuid, boolean)',
      'app.lieferant_vorschlag_wahl(text, uuid)',
      'app.lieferantenvergleich_an(text)',
      'app.lieferantenartikel_stand()',
      'app.lieferantenartikel_nachher()',
      'app.preis_folgt_lieferantenartikel()',
      'app.altpreise_mit_artikel()',
      // Der Annahme-Link (M02a): Kerne ohne eigene Rechteprüfung, Modulregel, Zustand und Journal.
      'app.naechste_nummer_kern(text, text, integer, integer)',
      'app.angebot_annehmen_kern(uuid, text, text)',
      'app.modul_register()',
      'app.modul_aktiv(text, text)',
      'app.angebot_link_inhalt(public.quotes)',
      'app.angebot_link_schnappschuss(public.quotes)',
      'app.angebot_link_zustand(public.angebot_links, public.quotes)',
      'app.angebot_link_kundensicht(public.angebot_links, public.quotes)',
      'app.angebot_link_antwort(public.angebot_links, text)',
      'app.angebot_link_anfrage_zaehlen(uuid)',
      // A4: welche Fassung einen Link überholt hat.
      'app.angebot_link_neuere_fassung(public.angebot_links)',
      // A5: Versand nur mit Position, Rückwege mit Regeln.
      'app.angebot_hat_position(uuid)',
      'app.angebot_versand_pruefen()',
      'app.angebot_links_nur_mit_positionen()',
      'app.angebot_fassungen_sperren(uuid)',
      'app.journal_kunde_ueber_link(text, jsonb, jsonb, text[], text, text)',
      // Der Auftragseingang (M02b): Kern des Registers, Kunde, Sperre, Nummer und Auslöser.
      'app.modul_kern()',
      'app.eingang_kunde(uuid)',
      'app.eingang_sperren(uuid)',
      'app.eingang_stand_text(text)',
      'app.belegnummer(text, integer, bigint)',
      'app.eingang_anlegen_pruefen()',
      'app.eingang_kunde_pruefen()',
      'app.eingang_aendern_pruefen()',
      'app.eingang_journal_kunde()',
      'app.eingang_kundenname_nachziehen()',
      'app.eingang_rang()',
      // Liegenschaften (M02c): Modulpflicht, Rolle in Worten, Auslöser und das Vergessen eines Beteiligten.
      'app.liegenschaften_modul_pflicht(text)',
      'app.beteiligter_rolle_text(text)',
      'app.liegenschaft_schreiben_pruefen()',
      'app.liegenschaft_anschrift()',
      'app.liegenschaft_top_pruefen()',
      'app.liegenschaft_beteiligter_pruefen()',
      'app.liegenschaft_zuordnung_pruefen()',
      'app.liegenschaft_namen_nachziehen()',
      'app.journal_beteiligter_vergessen(text, uuid)',
      // Die freien Zeitfelder (M06b): Regel, Schnappschuss, Recht und Auslöser — nur die Befehle und Auslöser selbst.
      'app.zeitfeld_staende()',
      'app.zeitfeld_rollen()',
      'app.zeitfeld_zahl_text(numeric)',
      'app.zeitfeld_regeln_fehler(text, jsonb)',
      'app.zeitfeld_wert_norm(jsonb)',
      'app.zeitfeld_wert_fehler(jsonb, jsonb, jsonb)',
      'app.zeitfeld_gilt(jsonb, text, text, boolean)',
      'app.zeitfeld_satz(text)',
      'app.zeitfeld_veroeffentlichen(text, text)',
      'app.darf_zeitfelder_definieren()',
      'app.zeitfeld_angaben(jsonb)',
      'app.zeitfelder_stash()',
      'app.zeitfelder_pruefen()',
      'app.zeitfelder_schreiben()',
      // Materialbereitschaft und Bestellvorschläge (M04b): Rechnungen ohne eigene Rechteprüfung.
      'app.deckung_frei_vor(text, uuid, date, timestamp with time zone, uuid, date)',
      'app.bestellmenge(numeric, numeric, text)',
      'app.bestellvorschlag_stand(text, uuid[])',
      // A1: was an einer Baustelle hängt — die öffentliche Fassung prüft die Rolle, diese nicht.
      'app.baustelle_verwendung(uuid)',
      'app.baustelle_haengt_etwas(jsonb)',
      // A11: die Zählung vor dem Abschließen — die öffentlichen Fassungen prüfen die Rolle.
      'app.baustelle_abschluss_zaehlen(public.projects)',
      // A12: die Besichtigung eines abgelehnten oder gelöschten Eingangs.
      'app.eingang_besichtigung_entfernen(public.auftragseingaenge)',
      'app.eingang_termin_mitnehmen()',
      // A13: ein neuer Wartungstag ohne neue Baustelle hat keine Baustelle.
      'app.wartung_bezug_mit_tag()',
      // A14: angenommen wird nur mit Position.
      'app.angebot_annahme_pruefen()',
      // F9: Wächterliste, Lage und Prüfung des Zusammenführens — nur die öffentlichen Funktionen rufen sie.
      'app.kundenbezug_tabellen()',
      'app.kundenbezug_unbekannt()',
      'app.kunden_zusammenfuehren_lage(uuid, uuid)',
      'app.kunden_zusammenfuehren_pruefen(uuid, uuid)',
      // F14: Recht, Soll zu einem Zeitpunkt und Lage einer Zählliste — nur die Inventurfunktionen rufen sie.
      'app.inventur_recht(text)',
      'app.inventur_soll(boolean, uuid, uuid, timestamp with time zone)',
      'app.inventur_lage(uuid)',
      // L13: der Zwischenspeicher des Zeitkontos — Füllen, Lesen und Auslöser nur über `zeitkonto_salden` und pg_cron.
      'app.zeitkonto_rechenstand()',
      'app.zeitkonto_sperre(text)',
      'app.zeitkonto_stand_buchung()',
      'app.zeitkonto_stand_leeren()',
      'app.zeitkonto_stand_person()',
      'app.zeitkonto_stand_betrieb()',
      'app.zeitkonto_zwischenstand_fuellen(text)',
      'app.zeitkonto_monate_gemerkt(uuid[], date, date)',
      // Was nur die Function mit dem Dienstschlüssel ruft.
      'public.angebot_link_abruf(text)',
      'public.angebot_link_annehmen(text, text, text, boolean)',
      'public.angebot_link_ablehnen(text, text, text)',
      'public.push_angebot_link(uuid)',
    ];
    const offen: string[] = [];
    for (const f of intern) {
      for (const rolle of ['authenticated', 'anon']) {
        const [r] = await zeilen<{ darf: boolean }>(
          `select has_function_privilege('${rolle}', '${f}', 'execute') as darf`,
        );
        if (r.darf) offen.push(`${rolle}: ${f}`);
      }
    }
    expect(offen).toEqual([]);
  });

  it('die Regelhelfer bleiben es — jede Richtlinie ruft sie mit den Rechten des Fragenden', async () => {
    for (const f of ['app.darf(text)', 'app.betriebsmitglied(text)', 'app.ist_fuehrung()',
                     'app.rolle()', 'app.aktiv()', 'app.ist_plattform()']) {
      const [r] = await zeilen<{ darf: boolean }>(
        `select has_function_privilege('authenticated', '${f}', 'execute') as darf`,
      );
      expect({ f, darf: r.darf }).toEqual({ f, darf: true });
    }
  });

  it('jede Funktion in einer CHECK-Regel darf ausführen, wer in die Tabelle schreibt', async () => {
    /*
      INTEGRATION WELLE 2 (15.11.2026). Eine CHECK-Regel ruft ihre Funktion
      mit den Rechten dessen, der schreibt. Fehlt `authenticated` das Recht,
      scheitert JEDES Schreiben an der Tabelle — nicht nur an der geprüften
      Spalte. So geschehen mit `app.arbeitszeit_verlauf_gueltig` auf `users`:
      Profil, Benutzerakte und Anlegen brachen mit „permission denied“ ab.
      Gegenprobe: mit `revoke … from authenticated` in der Migration rot.
    */
    const ohne = await zeilen<{ regel: string; funktion: string }>(`
      select distinct c.conrelid::regclass::text || '.' || c.conname as regel,
             p.oid::regprocedure::text as funktion
        from pg_constraint c
        join pg_depend d on d.classid = 'pg_constraint'::regclass and d.objid = c.oid
                        and d.refclassid = 'pg_proc'::regclass
        join pg_proc p on p.oid = d.refobjid
        join pg_namespace n on n.oid = p.pronamespace
       where c.contype = 'c'
         and c.connamespace = 'public'::regnamespace
         and n.nspname not in ('pg_catalog', 'information_schema')
         and not has_function_privilege('authenticated', p.oid, 'execute')
       order by 1, 2
    `);
    expect(ohne).toEqual([]);
  });

  it('die Prüfung findet überhaupt Funktionen in CHECK-Regeln — sonst prüft sie nichts', async () => {
    const [r] = await zeilen<{ n: number }>(`
      select count(*)::int as n
        from pg_constraint c
        join pg_depend d on d.classid = 'pg_constraint'::regclass and d.objid = c.oid
                        and d.refclassid = 'pg_proc'::regclass
       where c.contype = 'c' and c.connamespace = 'public'::regnamespace
    `);
    expect(r.n).toBeGreaterThan(0);
  });
});

describe('Indizes', () => {
  /*
    DIE FRAGE, DIE MIT FIRESTORE NICHT VERSCHWUNDEN IST.

    Bis zum 19.09.2026 stellte sie `tests/unit/indexabgleich.test.ts`: hat jede
    Abfrage den zusammengesetzten Index, den sie in Produktion braucht? Dort
    war sie dringend, weil eine Abfrage ohne Index in Firestore HART
    SCHEITERT — „The query requires an index", und die Ansicht steht leer da.
    Genau so ist einmal die Kundenakte ausgefallen.

    POSTGRES SCHEITERT NICHT, ES WIRD LANGSAM. Das ist die unangenehmere
    Sorte: bei zwanzig Testzeilen fällt nichts auf, und der sequenzielle Scan
    zeigt sich erst beim Kunden mit vier Jahren Historie. Ein Test kann das
    nicht messen — was er prüfen kann, ist die Voraussetzung.

    JEDE ABFRAGE DIESER APP FILTERT AUF `company_id`; das ist die
    Mandantentrennung und keine Wahl. Eine Stammtabelle ohne Index, der mit
    dieser Spalte ANFÄNGT, liest bei jeder einzelnen Abfrage die Zeilen aller
    Betriebe. Geprüft wird deshalb die ERSTE Spalte und nicht bloss das
    Vorkommen: ein Index auf `(status, company_id)` hilft dieser Abfrage
    nicht.

    KINDTABELLEN SIND DIE AUSNAHME, UND ZWAR EINE ECHTE. Die Zeilen einer
    Rechnung, die Stunden eines Scheins, die Positionen einer Rüstliste werden
    über ihren ELTERNSCHLÜSSEL geholt, nie über den Betrieb allein; für sie
    wäre ein führendes `company_id` der falsche Index. Sie tragen `company_id`
    trotzdem, weil der Zeilenschutz es braucht.

    Beim ersten Lauf hat genau das die strengere Fassung dieser Prüfung
    gemeldet — acht Tabellen, alle mit dem richtigen Index auf dem
    Elternschlüssel. Die Regel wurde also nicht aufgeweicht, sondern
    richtiggestellt: verlangt wird ein Index, der mit `company_id` ODER mit
    einem Fremdschlüssel beginnt. Ohne beides liest die Tabelle sequenziell.
  */
  it('hat auf jeder Betriebstabelle einen Index für den Weg, auf dem sie gelesen wird', async () => {
    const ohne = await zeilen<{ tabelle: string }>(`
      with betriebstabellen as (
        select c.table_name as tabelle
          from information_schema.columns c
          join pg_tables t
            on t.schemaname = 'public' and t.tablename = c.table_name
         where c.table_schema = 'public' and c.column_name = 'company_id'
      ),
      fremdschluessel as (
        select con.conrelid as tabelle_oid, unnest(con.conkey) as spalte
          from pg_constraint con
         where con.contype = 'f'
      ),
      brauchbar as (
        select t.relname as tabelle
          from pg_index i
          join pg_class  ix on ix.oid = i.indexrelid
          join pg_class  t  on t.oid  = i.indrelid
          join pg_namespace n on n.oid = t.relnamespace
          join pg_attribute a
            on a.attrelid = t.oid and a.attnum = i.indkey[0]
         where n.nspname = 'public'
           and (
             a.attname = 'company_id'
             or exists (
               select 1 from fremdschluessel f
                where f.tabelle_oid = t.oid and f.spalte = a.attnum
             )
           )
      )
      select b.tabelle from betriebstabellen b
       where b.tabelle not in (select tabelle from brauchbar)
       order by 1
    `);
    expect(ohne.map((r) => r.tabelle)).toEqual([]);
  });

  it('findet überhaupt Betriebstabellen — sonst prüft die Zeile darüber nichts', async () => {
    // Der Wächter über den Wächter: eine Abfrage, die nichts findet, meldet
    // fröhlich grün. Die Zahl darf wachsen, aber nicht auf null fallen.
    const alle = await zeilen<{ n: string }>(`
      select count(*)::text as n
        from information_schema.columns
       where table_schema = 'public' and column_name = 'company_id'
    `);
    expect(Number(alle[0].n)).toBeGreaterThanOrEqual(15);
  });
});

describe('Live-Abonnements', () => {
  it('veröffentlicht keine Tabelle ohne Leserichtlinie', async () => {
    // Der gefährlichste Einzelfehler dieses Umzugs: Abfrage und Meldeweg sind
    // zwei Wege. Eine veröffentlichte Tabelle ohne Leserichtlinie schickt
    // jede Änderung an jeden Empfänger, ohne dass je eine Abfrage etwas
    // Falsches zurückgäbe.
    const blind = await zeilen<{ tablename: string }>(`
      select pt.tablename
        from pg_publication_tables pt
       where pt.pubname = 'supabase_realtime' and pt.schemaname = 'public'
         and not exists (
           select 1 from pg_policies p
            where p.schemaname = 'public' and p.tablename = pt.tablename
              and p.cmd in ('SELECT', 'ALL')
              -- app.darf oder das strengere app.betriebsmitglied (ohne
              -- Supportzugang, etwa bei Zeiten mit Krankenständen). Seit
              -- 09.10.2026 stehen beide als Vergleich der Spalte mit
              -- app.lesebetrieb(), einmal je Abfrage gerechnet.
              and (coalesce(p.qual, '') like '%app.darf%'
                   or coalesce(p.qual, '') like '%app.betriebsmitglied%'
                   or coalesce(p.qual, '') ~ 'company_id = \\( SELECT app\\.lesebetrieb\\(\\)'))
       order by 1
    `);
    expect(blind.map((r) => r.tablename)).toEqual([]);
  });

  it('schickt bei jeder veröffentlichten Tabelle den ganzen Datensatz mit', async () => {
    // Ohne REPLICA IDENTITY FULL trägt eine Meldung nur die geänderten Felder
    // und den Schlüssel — company_id fehlt, und der Empfänger kann gar nicht
    // prüfen, ob ihn das etwas angeht.
    const knapp = await zeilen<{ tablename: string }>(`
      select pt.tablename
        from pg_publication_tables pt
        join pg_class c on c.relname = pt.tablename
        join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
       where pt.pubname = 'supabase_realtime' and pt.schemaname = 'public'
         and c.relreplident <> 'f'
       order by 1
    `);
    expect(knapp.map((r) => r.tablename)).toEqual([]);
  });
});

describe('Die Plattform steht ausserhalb', () => {
  it('trägt kein company_id', async () => {
    const mitBetrieb = await zeilen<{ table_name: string }>(`
      select table_name from information_schema.columns
       where table_schema = 'public'
         and table_name in ('platform_admins', 'betriebsanlagen', 'betrieb_zustand', 'betrieb_protokoll')
         and column_name = 'company_id'
    `);
    expect(mitBetrieb).toEqual([]);
  });

  it('hat Zeilenschutz an und KEINE einzige Richtlinie', async () => {
    // Was nicht erlaubt ist, ist verboten. Gelesen und geschrieben wird
    // ausschliesslich serverseitig mit dem Dienstschlüssel.
    const richtlinien = await zeilen(`
      select policyname from pg_policies
       where schemaname = 'public'
         and tablename in ('platform_admins', 'betriebsanlagen', 'betrieb_zustand', 'betrieb_protokoll')
    `);
    expect(richtlinien).toEqual([]);

    const geschuetzt = await zeilen<{ tablename: string }>(`
      select tablename from pg_tables
       where schemaname = 'public'
         and tablename in ('platform_admins', 'betriebsanlagen', 'betrieb_zustand', 'betrieb_protokoll')
         and rowsecurity = true
       order by 1
    `);
    expect(geschuetzt.map((r) => r.tablename).sort()).toEqual(['betrieb_protokoll', 'betrieb_zustand', 'betriebsanlagen', 'platform_admins']);
  });
});

describe('Vollständigkeit gegenüber Firestore', () => {
  it('hat für jede Sammlung eine Entsprechung', async () => {
    // Die Vorgabe lautet: keine bestehende Funktion darf fehlen. Diese Liste
    // ist die Landkarte dorthin — jede Firestore-Sammlung und die Tabelle,
    // die ihre Arbeit übernimmt.
    const erwartet: Record<string, string> = {
      companies: 'companies',
      users: 'users',
      userPrefs: 'user_prefs',
      customers: 'customers',
      projects: 'projects',
      materials: 'materials',
      materialOrders: 'material_orders',
      einsatzMaterial: 'einsatz_material',
      timeEntries: 'time_entries',
      vacations: 'vacations',
      assignments: 'assignments',
      workSheets: 'work_sheets',
      quotes: 'quotes',
      invoices: 'invoices',
      wartungen: 'wartungen',
      // followUps entfiel am 30.09.2026 — nur die KI-Erfassung schrieb dorthin.
      counters: 'number_counters',
      systemLaeufe: 'system_laeufe',
      // monthlyStats und monthlyStatsMeta werden eine Sicht, keine Tabelle —
      // sie sind in Firestore nur da, weil dort nicht summiert werden kann.
      monthlyStats: 'monthly_stats',
      monthlyStatsMeta: 'monthly_stats',
    };

    const vorhanden = new Set(
      (await zeilen<{ tablename: string }>(
        `select tablename from pg_tables where schemaname = 'public'
         union all
         select viewname from pg_views where schemaname = 'public'
         union all
         select matviewname from pg_matviews where schemaname = 'public'`,
      )).map((r) => r.tablename),
    );

    const fehlend = Object.entries(erwartet)
      .filter(([, tabelle]) => !vorhanden.has(tabelle))
      .map(([sammlung, tabelle]) => `${sammlung} -> ${tabelle}`);

    expect(fehlend).toEqual([]);
  });
});

describe('Funktion → muss enthalten (Z-15)', () => {
  /*
    DER ENDSTAND, NICHT DIE MIGRATIONSDATEI. Mehrere Funktionen sind „letzte
    Definition plus späterer Textersatz“; wer eine davon aus der letzten Datei
    abschreibt, verwirft die Ersätze still (Z-2). Der Wächter ohne Datenbank
    (`tests/unit/migrationenTextersatz.test.ts`) sieht, DASS neu definiert
    wurde; diese Prüfung sieht, ob dabei etwas verloren ging.
  */
  it.each(FUNKTION_MUSS_ENTHALTEN.map((z) => [z.funktion, z]))('%s', async (_name, z) => {
    const [zeile] = await zeilen<{ text: string }>(
      `select pg_get_functiondef('${z.funktion}'::regprocedure) as text`,
    );
    const fehlt = z.merkmale.filter((m) => !zeile.text.includes(m));
    expect(fehlt, z.warum).toEqual([]);
  });
});
