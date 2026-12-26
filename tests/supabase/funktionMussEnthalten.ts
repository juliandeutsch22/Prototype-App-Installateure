/**
 * FUNKTION → MUSS ENTHALTEN (Z-15, Durchsicht 23.11.2026).
 *
 * Lohn- und geldrelevante Datenbankfunktionen, die mehrfach per Textersatz
 * (`pg_get_functiondef` + `replace`) gewachsen sind. Wer eine davon vom
 * Endstand neu schreibt, darf keinen der früheren Ersätze verlieren — genau
 * das ist bei Z-2 geschehen (`urlaub_entscheiden` verlor `urlaubstage_person`).
 *
 * Geprüft wird gegen die Datenbank in `tests/supabase/schema.test.ts`.
 * `tests/unit/migrationenTextersatz.test.ts` verlangt, dass jede bewusst
 * erlaubte Neufassung nach einem Textersatz hier eine Zeile hat — damit eine
 * Ausnahme im Wächter nie ohne diesen Nachweis steht.
 *
 * Ein Merkmal ist ein Stück Text, das ein Ersatz eingefügt hat und das nur
 * mit ihm in der Funktion steht (meist der Name einer Tabelle oder Hilfs-
 * funktion). Je Funktion stehen die Merkmale der jüngsten Ersätze; ein neuer
 * Ersatz an einer dieser Funktionen trägt sein Merkmal hier nach.
 */
export interface MussEnthalten {
  /** Mit Schema und Argumenttypen, wie `::regprocedure` sie liest. */
  funktion: string;
  merkmale: string[];
  /** Warum gerade diese Merkmale — und woher sie kommen. */
  warum: string;
}

export const FUNKTION_MUSS_ENTHALTEN: readonly MussEnthalten[] = [
  {
    funktion: 'public.baustellen_liste(date,text,text,text[],boolean,text,jsonb,integer)',
    merkmale: ['app.supportbetrieb()'],
    warum: 'Der Support liest die Liste während einer Freigabe (Textersatz 20261130012000) — neu angelegt in 20261224021000 (V11)',
  },
  {
    funktion: 'public.urlaub_entscheiden(uuid,text,text,text)',
    merkmale: ['app.urlaubstage_person('],
    warum: 'Arbeitstage zum Datum (Z3, 20261116020000; nach dem Rückfall Z-2 wieder in 20261130010000)',
  },
  {
    funktion: 'public.krankmeldung_speichern(uuid,uuid,date,date,text,text,boolean)',
    merkmale: ['app.urlaubstage_person('],
    warum: 'Arbeitstage zum Datum beim Anrechnen auf den Urlaub (Textersatz 20261116020000) — Neufassung in Paket 5 (Z-4, N-Z-2, 20261130050000)',
  },
  {
    funktion: 'public.urlaub_kuerzen(uuid,date,date,date[],text,text)',
    merkmale: ['app.urlaubstage_person('],
    warum: 'Arbeitstage zum Datum beim Kürzen (Z-2, 20261130010000)',
  },
  {
    funktion: 'app.betriebsurlaub_fuer_person(uuid,uuid,date)',
    merkmale: ['app.urlaubstage_person(', 'app.tagesanteil(', 'person.austritt'],
    warum: 'Arbeitstage zum Datum (Z3), halbe Dezembertage und das Ende am Austritt (Neufassung vom Endstand, 20261224006000)',
  },
  {
    funktion: 'public.betriebsurlaub_loeschen(uuid)',
    merkmale: ['count(distinct v.user_id)'],
    warum: 'Personen statt Anträge gezählt (Textersatz 20261224006000)',
  },
  {
    funktion: 'app.baustelle_abschluss_zaehlen(public.projects)',
    merkmale: ['app.scheine_verrechnet_kern('],
    warum: 'Der Abschluss zählt „nicht verrechnet“ wie die Rechnungsansicht (A-1, P-10, 20261130014000)',
  },
  {
    funktion: 'public.rechnung_anlegen(jsonb,jsonb,jsonb)',
    merkmale: ['ruest_position', 'material_je_ausgabe', 'app.ruecklass_teile(', 'neu.ruecklass_grundlage, neu.ruecklass_basis', 'neu.zustellung_customer_id'],
    warum: 'Rüstlistenpositionen und Material je Ausgabe (Textersatz 20261116060000) — der Verlust, vor dem Paket 3 warnt; Rücklass von der ganzen Leistung (20261227110000); Zustellanschrift (E-B9, 20270302010000)',
  },
  {
    funktion: 'public.rechnung_ausstellen(jsonb,jsonb,jsonb,text,integer,integer,boolean,uuid)',
    merkmale: ['app.rechnungsfristen(p_kopf, datum)', 'i.due_date, i.skonto_bis into schon', "'due_date', p_kopf -> 'due_date'"],
    warum: 'Zahlungsziel und Skontofrist ab dem Rechnungstag des Servers (Grenze 30, Textersatz 20261227070000) — neu gefasst für die Sammelrechnung (E-F5, 20270302020000)',
  },
  {
    funktion: 'public.baustelle_umnummern(uuid,text,timestamptz)',
    merkmale: ['p_stand', "'stand', p.updated_at", 'from public.projects x where x.id = p.id'],
    warum: 'Abgleich mit dem gelesenen Stand (Textersatz 20261229080000) — neu gefasst für die Sammelrechnung (E-F5, 20270302020000)',
  },
  {
    funktion: 'app.rechnung_eingefroren()',
    merkmale: ['new.ruecklass_grundlage is distinct', 'new.ruecklass_basis is distinct', 'new.ruecklass_faellig_gestellt is distinct', 'new.zustellung_name is distinct', 'new.baustellen is distinct'],
    warum: 'Rücklass von der ganzen Leistung (Textersatz 20261227110000); Zustellanschrift (E-B9, 20270302010000); Anteile der Baustellen (E-F5, 20270302020000)',
  },
  {
    funktion: 'public.kunde_umbenennen(uuid,text,jsonb)',
    merkmale: ['zahlungsziel_tage', 'skonto_prozent', 'nachlass_bezeichnung', 'zustellung_an'],
    warum: 'Konditionen je Kunde (Textersatz 20261227050000); Zustellung (E-B9, 20270302010000)',
  },
  {
    funktion: 'public.kunden_zusammenfuehren(uuid,uuid,jsonb,text)',
    merkmale: ['geht.zahlungsziel_tage', 'geht.skonto_tage', 'geht.nachlass_bezeichnung', 'zustellung_an'],
    warum: 'Konditionen je Kunde als eine Wahl (Textersatz 20261227050000); Zustellung (E-B9, 20270302010000)',
  },
  {
    funktion: 'public.person_auskunft(text,uuid,integer)',
    merkmale: [
      'schein_klaerfaelle',       // 20261130054000 Klärfach (K-6)
      'belege_per_mail',          // 20261117041000 Belegversand
      'kontoauszug_verbucht',     // 20261117040000 Kontoauszug
      'inventur_gezaehlt',        // 20261117032000 Inventur
      'zeitkonto_monatsstaende',  // 20261117012000 Zwischenstände
      'zeit_monatsabschluesse',   // 20261116022000 Monatsabschluss
      'passwort_anfragen',        // 20261116075000 Passworthilfe
      'nachweis_gespeichert',     // 20261224009000 Nachweis an offenen Anträgen
      'zeitkonto_buchungen',      // 20261228052000 Auszahlungen am Zeitkonto (Z-3)
      'urlaub_hinweise',          // 20261228054000 Hinweise vor der Verjährung (Z-12)
      'bestellungen_ausgeloest',  // 20261230070000 Bestellungen (M-9)
      'zustellanschrift_auf_mahnungen', // 20270302010000 Zustellung über jemand anderen (E-B9)
    ],
    warum: 'Datenauskunft: die Tabellen der jüngsten Textersätze',
  },
  {
    funktion: 'public.person_loeschen(text,uuid,boolean)',
    merkmale: [
      'schein_klaerfaelle',            // 20261130054000 Klärfach (K-6)
      'mailversand_adressen',          // 20261117041000 Belegversand
      'bank_buchungen',                // 20261117040000 Kontoauszug
      'inventur_zeilen',               // 20261117032000 Inventur
      'Bewegungsprotokoll des Lagers', // 20261117033000 Lagerbewegungen
      'app.zeitkonto_monatsstand',     // 20261117012000 Zwischenstände
      'zeit_monatsabschluesse',        // 20261116022000 Monatsabschluss
      'konto_umstellungen',            // 20261116077000 Kontoumstellungen
      'passwort_anfragen',             // 20261116075000 Passworthilfe
      'nachweis_pfad',                 // 20261224009000 offener Nachweis hält die Löschung auf
      'Vermerke als Bearbeiter an anderen Einträgen', // 20261225060000 vollständiger Bericht (S-12)
      'Buchungen am Zeitkonto',        // 20261228052000 Auszahlungen am Zeitkonto (Z-3)
      'Hinweise vor der Verjährung',   // 20261228054000 Hinweise vor der Verjährung (Z-12)
      'public.bestellungen',           // 20261230070000 Bestellungen (M-9)
      'nachlass_bezeichnung = null',   // 20261227050000 Konditionen je Kunde
      'zustellung_an = null',          // 20270302010000 Zustellung über jemand anderen (E-B9)
    ],
    warum: 'Löschung einer Person: die Tabellen der jüngsten Textersätze',
  },
  {
    funktion: 'public.zeit_korrektur_entscheiden(uuid,text,text,jsonb,timestamptz)',
    merkmale: ['app.monatsabschluss_korrektur', 'app.zeit_nachtrag_umsetzen(', 'app.zeit_loeschung_umsetzen('],
    warum: 'Merker des Monatsabschlusses (Textersatz 20261116022000); Nachtrag und Löschen (20261228010000, Z-6)',
  },
  {
    funktion: 'public.zeitkonto_salden(uuid)',
    merkmale: ['app.zeitkonto_monate_gemerkt(', 'app.zeitkonto_gebucht(', 'u.role in (\'Geschäftsführung\', \'Administrator\') and u.fuehrt_zeitkonto'],
    warum: 'Zwischenstände des Zeitkontos (Textersatz 20261117012000); Zeitkonto für Administratoren (20261228032000); Auszahlungen (Z-3, 20261228052000)',
  },
  {
    funktion: 'app.ganzer_tag_allein()',
    merkmale: ['app.krank_erster_tag(new.status', 'app.krank_erster_tag(t.status', "t.status <> 'Berufsschule'"],
    warum: 'Krank ab Mittag (Z-8, Textersatz 20261228040000) neben der Arbeit am Schultag',
  },
  {
    funktion: 'app.zeitkonto_rechnung(uuid[],date,date)',
    merkmale: ['b.krankmeldung_id is not null', "b.status = 'Berufsschule' and coalesce(b.unterricht_min, 0) > 0", 'za.fruehere',
      'case when e.wegzeit_zaehlt', 'case when w.wegzeit_zaehlt'],
    warum: 'Krank ab Mittag (Z-8, Textersatz 20261228040000) neben der Arbeit am Schultag; frühere Dienstverhältnisse (Z-5, 20261228050000); gezählte Wegzeit (Z-14, 20261228055000)',
  },
  {
    funktion: 'app.freistellung_anlegen(public.users,boolean,text,text,date,date,date,time,time,boolean,boolean,text)',
    merkmale: ['app.urlaubstage_person(', 'coalesce(app.wochenstunden_am(person, p_von), 40)', 'app.eigener_anlass('],
    warum: 'Die Prüfungen aus freistellung_beantragen, vom Endstand übernommen (Z-9, 20261228045000): Arbeitstage zum Datum und null Wochenstunden aus den Textersätzen 20261116020000 und 20261116024000',
  },
  {
    funktion: 'public.freistellung_beantragen(text,text,date,date,date,time,time,boolean,boolean,text)',
    merkmale: ['app.freistellung_anlegen(person, false'],
    warum: 'Ruft die gemeinsamen Prüfungen für die eigene Person (Z-9, Neufassung 20261228045000)',
  },
  {
    funktion: 'public.freistellung_entscheiden(uuid,text,text,boolean,jsonb,text,text,numeric,text,text)',
    merkmale: ['app.urlaubstage_person(', "f.anlass <> 'bezahlte_freistellung'"],
    warum: 'Zwei bezahlte Freistellungen an einem Tag sind keine Teilung (Z-9, Textersatz 20261228045000)',
  },
  {
    funktion: 'app.nicht_vor_eintritt()',
    merkmale: ['za.fruehere'],
    warum: 'Buchen in einem früheren Dienstverhältnis (Z-5, Textersatz 20261228050000)',
  },
  {
    funktion: 'public.zeitkonto_monate(date,date,uuid)',
    merkmale: ['za.fruehere', 'app.zeitkonto_monate_gemerkt('],
    warum: 'Monatsbilanzen früherer Dienstverhältnisse (Z-5, Textersatz 20261228050000) neben den Zwischenständen',
  },
  {
    funktion: 'public.zeit_abschluss_aenderungen(date)',
    merkmale: ['za.fruehere'],
    warum: 'Ein Wiedereintritt trifft keinen Monat davor (Z-5, Textersatz 20261228050000)',
  },
  {
    funktion: 'app.arbeitszeit_basis(public.users,date)',
    merkmale: ['app.erster_saldo_start(p_person)'],
    warum: '„Von Anfang an“ beginnt mit dem ersten Dienstverhältnis (Z-5, Textersatz 20261228050000)',
  },
  {
    funktion: 'app.arbeitszeit_heute_nachziehen()',
    merkmale: ['app.urlaubsjahr_person(u, heute)'],
    warum: 'Der Anspruch des laufenden Urlaubsjahres je Person (Z-11, Textersatz 20261228053000)',
  },
  {
    funktion: 'app.arbeitszeit_verlauf_fuehren()',
    merkmale: ['app.urlaubsjahr_person(new, heute)'],
    warum: 'Der Anspruch des laufenden Urlaubsjahres je Person (Z-11, Textersatz 20261228053000)',
  },
  {
    funktion: 'app.urlaubsanspruch_basis(public.users,integer)',
    merkmale: ['app.urlaubsjahr_person(p_person, app.erster_saldo_start(p_person))'],
    warum: 'Das erste Urlaubsjahr je Person (Z-11, Textersatz 20261228053000)',
  },
  {
    funktion: 'public.urlaub_teile(uuid)',
    merkmale: ['app.urlaubsjahr_person('],
    warum: 'Teile eines Urlaubs je Urlaubsjahr der Person (Z-11, Textersatz 20261228053000)',
  },
  {
    funktion: 'app.firmeneinstellungen_geschuetzt()',
    merkmale: ["'app.urlaubsjahr_eigen'", "'app.wegzeit_eigen'"],
    warum: 'Die Verläufe von Urlaubsjahr und Wegzeit entstehen nur über ihre Umstellung (Z-11 und Z-14, Textersätze 20261228053000 und 20261228055000)',
  },
  {
    funktion: 'public.betrieb_anlegen(text,text,uuid,text,text,uuid)',
    merkmale: ['"art": "arbeitsjahr"'],
    warum: 'Neue Betriebe beginnen mit dem Arbeitsjahr (Z-11, Textersatz 20261228053000)',
  },
  {
    funktion: 'app.sollrest_minuten(public.users,date,uuid)',
    merkmale: ['case when e.wegzeit_zaehlt'],
    warum: 'Was vom Tagessoll offen ist, samt gezählter Wegzeit (Z-14, Textersatz 20261228055000)',
  },
  {
    funktion: 'public.arztbesuch_vorschlag(uuid)',
    merkmale: ['case when e.wegzeit_zaehlt'],
    warum: 'Was am Tag gearbeitet ist, samt gezählter Wegzeit (Z-14, Textersatz 20261228055000)',
  },
  {
    funktion: 'app.jugendschutz_gesperrt(uuid)',
    merkmale: ['case when t.wegzeit_zaehlt'],
    warum: 'Gezählte Wegzeit gegen die acht Stunden Jugendlicher (Z-14, Textersatz 20261228055000)',
  },
  {
    funktion: 'app.zeitbuchung_protokollieren()',
    merkmale: ["'wegzeit_zaehlt']"],
    warum: 'Das abgeleitete Merkmal steht nicht im Protokoll (Z-14, Textersatz 20261228055000)',
  },
  {
    funktion: 'app.nacht_setzen()',
    merkmale: ["'app.wegzeit_eigen'", 'app.monat_abgeschlossen('],
    warum: 'Das Umstellen der Wegzeit rechnet die Nacht nicht nach (Z-14, Textersatz 20261228055000)',
  },
];
