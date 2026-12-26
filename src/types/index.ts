/**
 * Zentrale Datentypen. Abgeleitet aus dem Legacy-Datenmodell
 * (siehe docs/LEGACY-ANALYSIS.md) und um `companyId` (Mandantenfähigkeit)
 * ergänzt. Jedes Dokument JEDER Collection trägt `companyId`.
 *
 * Hinweise zur Treue gegenüber dem Bestand (Spec §6: "an bestehende Felder
 * anpassen"):
 *  - Es existieren real FÜNF Rollen (nicht drei) — alle bleiben erhalten,
 *    damit bestehende Nutzerdokumente nicht brechen.
 *  - Projekte werden überall per String `projectNumber` verknüpft, nicht per
 *    Dokument-ID. Beibehalten.
 *  - Nutzer sind per `uid` (Firebase-Auth-UID) verknüpft, nicht per Doc-ID.
 *  - `timeEntries` haben start/end/Pause; "hours" wird daraus berechnet.
 *    Sprach-Einträge dürfen zusätzlich `hours` direkt setzen.
 */
import type { UrlaubsjahrAbschnitt } from '@shared/urlaubsjahr';
import type { Einstufung, FruehereEinstufung, KostenAenderung, Satzklasse, Stufensaetze } from '@/lib/einstufung';
import type { Materialaufschlag } from '@/lib/aufschlag';
import type { ZeitfeldPflicht, ZeitfeldRegel, ZeitfeldRegeln, ZeitfeldTyp, ZeitfeldWert } from '@/lib/zeitfelder';


export type Role =
  | 'Mitarbeiter'
  | 'Verwaltung'
  | 'Buchhaltung'
  /**
   * Projektleitung: wie die Geschäftsführung, aber ohne Einblick in die
   * Zeitkonten der Mitarbeiter. Siehe lib/permissions.ts.
   */
  | 'Projektleiter'
  | 'Geschäftsführung'
  | 'Administrator';

export const ROLES: Role[] = [
  'Mitarbeiter',
  'Verwaltung',
  'Buchhaltung',
  'Projektleiter',
  'Geschäftsführung',
  'Administrator',
];

/** Quelle eines Eintrags: manuell erfasst oder per KI-Sprachextraktion. */
export type EntrySource = 'manual' | 'voice';

/** Ein Schema der Rechnungsnummer: ab welchem Jahr, mit welcher ersten Nummer, je Jahr oder durchlaufend. */
export interface Nummernschema {
  ab: number;
  beginn: number;
  durchlaufend: boolean;
}

/** companies/{companyId} — Mandanten-Stammdaten + Branding + Rechnungskopf. */
export interface Company {
  id: string;
  name: string;
  brandColor?: string; // Hex, Primärfarbe
  brandForeground?: string; // Hex, Vordergrund auf Primärfarbe
  accentColor?: string; // Hex, Akzent (z. B. Aktion/Hervorhebung)
  accentForeground?: string; // Hex, Vordergrund auf Akzent
  logoUrl?: string;
  // Rechnungs-Stammdaten (ersetzen die hartkodierten "Perl"-Werte im PDF)
  addressLine?: string; // "Musterstraße 1 · 1010 Wien" — seit 30.09.2026 aus den Teilen (M12)
  strasse?: string | null;
  plz?: string | null;
  ort?: string | null;
  land?: string;
  /** Das Firmenbuchgericht (§ 14 UGB), z. B. „Landesgericht Wiener Neustadt“ (M12). */
  firmenbuchgericht?: string | null;
  /**
   * Im Firmenbuch eingetragen (A12, 24.10.2026) — die eigene Angabe des
   * Betriebs. Leer: es zählt die Rechtsform im Namen (wie bisher). Nur
   * gesetzt, wo sie davon abweicht, etwa ein eingetragenes Einzelunternehmen
   * ohne „e.U.“ im Namen.
   */
  imFirmenbuch?: boolean | null;
  /**
   * Wann der abgewählte Haken „Im Firmenbuch eingetragen“ bei einer GmbH,
   * AG, KG … zurückgesetzt wurde (Runde 7, 6.1) — die Startseite meldet es
   * der Geschäftsführung, bis sie es in den Firmendaten zur Kenntnis nimmt.
   */
  firmenbuchKorrigiertAm?: number | null;
  contactLine?: string; // "Tel · Mail · Web"
  iban?: string;
  bic?: string;
  bankName?: string;
  vatId?: string; // UID-Nummer, z. B. "ATU12345678"
  companyRegister?: string; // FN
  /*
    `defaultVatRate` STAND HIER UND WURDE NIE GELESEN.

    Drei Einrichtungsskripte schrieben es, kein einziger Aufrufer holte es je
    ab: gerechnet wird ausschliesslich mit `rates.vatRate`, und das ist in den
    Einstellungen gepflegt. Ein zweites Feld für dieselbe Zahl ist die
    klassische Falle — wer es setzt, wundert sich, warum die Rechnung eine
    andere Steuer ausweist.

    Bestehende Betriebe tragen es noch in ihren Stammdaten; es dort zu
    entfernen wäre eine Wanderung durch fremde Daten für nichts.
  */
  /**
   * Die Vorsätze der Nummernkreise und des Fuhrparks.
   *
   * VIER EINSTELLUNGEN STATT VIER FEST VERDRAHTETER ZEICHENFOLGEN. Was hier
   * nicht gesetzt ist, fällt auf `PRAEFIX_VORGABE` zurück — mit einer
   * Ausnahme: das Kennzeichen hat KEINE Vorgabe. `WZ` stand fest im Code und
   * ist der Bezirkskenner eines bestimmten Bezirks; ihn als Vorgabe zu
   * behalten hiesse, ihn jedem neuen Betrieb aufzustempeln.
   *
   * Die Regeln stehen in `lib/praefixe.ts`, die Grenze in der Datenbank
   * (`companies_praefix_*`). Geändert werden darf nur von der Spitze — das
   * setzt die Richtlinie `companies_aendern` durch, nicht das Formular.
   */
  praefixRechnung?: string;
  praefixAngebot?: string;
  praefixBaustelle?: string;
  praefixKennzeichen?: string;
  /**
   * Schema der Rechnungsnummer ab einem Jahr (G-12); leer oder nicht da heißt
   * wie immer: jedes Jahr ab 1001. Geschrieben nur über
   * `nummernschemaSetzen` — die Datenbank legt fest, ab wann es gilt.
   */
  nummernschema?: Nummernschema[];

  /** Stundensätze und Zuschläge, gepflegt von der Geschäftsführung. */
  rates?: InvoiceRates;
  /**
   * Was eine Arbeitsstunde den BETRIEB kostet — nicht, was sie dem Kunden
   * verrechnet wird.
   *
   * Die Unterscheidung ist der ganze Punkt der Nachkalkulation. `rates.fach`
   * ist der ERLÖS; die Kosten sind Lohn plus Lohnnebenkosten plus anteilige
   * Gemeinkosten und liegen erfahrungsgemäß deutlich darunter. Wer beide
   * verwechselt, bekommt eine Marge von null und hält sie für ein Ergebnis.
   *
   * Bewusst ein einziger Mischsatz je Qualifikation statt echter Personalkosten
   * je Mitarbeiter: die Gehälter einzelner Monteure gehören nicht in eine
   * Baustellenauswertung, die die Projektleitung ansieht.
   *
   * NUR ZUM SCHREIBEN (seit 29.09.2026, offene Punkte B1): die Datenbank legt
   * das Feld in `betrieb_kostensaetze` um, die nur die Spitze liest, und es
   * kommt mit dem Betrieb immer leer zurück. Gelesen wird über
   * `lib/db/kosten.ts`.
   */
  costRates?: {
    /** Kosten je Facharbeiterstunde. */
    fach: number;
    /** Kosten je Helferstunde. */
    helper: number;
    /** Kosten je Stufe (4.1); leer wie bei den Verrechnungssätzen. */
    stufen?: Stufensaetze;
    /** Spätere Sätze mit ihrem ersten Tag (G-15); fehlt die Angabe, bleiben die gespeicherten. */
    aenderungen?: KostenAenderung[];
  };
  /**
   * Wer Urlaubsanträge entscheiden darf — uids, zusätzlich zur Leitung.
   *
   * Die Rolle allein reicht als Antwort nicht: in dem einen Betrieb entscheidet
   * die Buchhaltung, im anderen ein Vorarbeiter, im dritten ausschließlich der
   * Chef. Das ist eine betriebliche Festlegung und keine Eigenschaft der
   * Software.
   *
   * NICHT GESETZT heißt: es bleibt beim Ausgangszustand — Buchhaltung,
   * Geschäftsführung, Administration. Sonst hätte das Einführen dieses Feldes
   * bestehenden Betrieben stillschweigend Rechte entzogen.
   *
   * Geschäftsführung und Administration können IMMER entscheiden und stehen
   * deshalb nicht in dieser Liste. Wären sie abwählbar, könnte eine
   * Fehleingabe den ganzen Betrieb aussperren — und niemand könnte sie
   * zurücknehmen, weil auch das Ändern dieser Liste ihnen vorbehalten ist.
   */
  vacationApprovers?: string[];
  /**
   * Wie nicht verbrauchter Urlaub zum Jahreswechsel behandelt wird.
   *
   * `verjaehrung` (Vorgabe) ist die gesetzliche Lesart: der Rest wird
   * übertragen und verjährt zwei Jahre nach dem Jahr, in dem er entstand
   * (§ 4 Abs 5 UrlG). Bei `stichtag` erinnert die App zusätzlich, alten
   * Urlaub bis `urlaubStichtag` zu verbrauchen — abgezogen wird an dem Tag
   * nichts (seit Z-11; § 12 UrlG lässt keinen früheren Verfall zu).
   *
   * DIE VORGABE IST DAS GESETZ UND NICHT DAS FRÜHERE VERHALTEN. Bis hierher
   * warf die App den Rest am 1. Jänner weg. Das als dritte Wahlmöglichkeit
   * anzubieten hiesse, einen Fehler zur Einstellung zu erklären.
   */
  /**
   * Zeigt beim Anlegen einer Rechnung die Auswahl Anzahlung / Teil / Schluss.
   *
   * AUS IST DIE VORGABE. Die Auswahl steht in der Maske, in der jede Rechnung
   * dieses Betriebs entsteht — auch die vierhundert im Jahr, die schlicht
   * Rechnungen sind. Ein Betrieb, der nie eine Anzahlung stellt, bekäme ein
   * Feld, das er jedes Mal überliest.
   *
   * Bereits ausgestellte Belege bleiben unberührt: sie behalten ihre Art,
   * ihre Abzüge und ihre Gesamtleistung und drucken unverändert, auch wenn
   * der Betrieb die Arten später wieder abdreht.
   */
  rechnungsarten?: boolean;
  /** Ausgeblendete Standardfelder bleiben an vorhandenen Buchungen erhalten. */
  timerErinnerungMin?: number;
  zeitStandardfelder?: import('@/lib/standardZeitfelder').StandardZeitfelder;
  /**
   * Alle Mitarbeiter sehen einen reinen Lese-Wochenplan: wer ist wo, und wer
   * ist abwesend — ohne Grund. Ab Werk aus.
   */
  wochenplanFuerAlle?: boolean;
  /**
   * 24. und 31. Dezember als halbe Tage (Kollektivvertrag Metallgewerbe):
   * Soll bis 12 Uhr, beide Urlaubstage zusammen einer, Arbeit danach mit
   * 100 % Zuschlag ausgewiesen. Ab Werk an; siehe `tagesAnteil`.
   */
  dezemberHalbtage?: boolean;
  /**
   * Monatsabschluss der Zeiten (Durchsicht 15.11.2026, Z6, E1). An: ein
   * abgeschlossener Monat ist gesperrt, Änderungen nur über einen
   * Korrekturantrag. Ab Werk aus — dann wie bisher.
   */
  zeitMonatsabschluss?: boolean;
  /**
   * Die Nachtzeit, 'HH:MM' (Testbericht 30.09.2026, M35). Vorgabe 22:00–06:00;
   * nur die Stunden darin tragen den Nachtzuschlag. Siehe `lib/lohnregeln.ts`.
   */
  nachtVon?: string;
  nachtBis?: string;
  /**
   * Überstundenmodell: `zeitkonto` (Vorgabe, Gleitzeit mit Saldo) oder
   * `tagesgrenze` — Stunden über der Grenze eines Tages als Überstunden 50 %,
   * ausgewiesen in Lohn-CSV und Stundennachweis, nie als Geld.
   */
  ueberstundenModell?: 'zeitkonto' | 'tagesgrenze';
  /** Bei `tagesgrenze`: über dem Tagessoll oder über zehn Stunden (Gleitzeit). */
  ueberstundenGrenze?: 'tagessoll' | 'zehn';
  /** Bei `tagesgrenze`: Arbeit an Sonn- und Feiertagen als Überstunden 100 %. */
  ueberstundenHundertSonnFeiertag?: boolean;
  /**
   * Bei `tagesgrenze`: 50 und 100 % nach dem Kollektivvertrag Metallgewerbe
   * für Personen mit Einstufung (Arbeiter). Ab Werk an; nur `false` schaltet ab.
   */
  ueberstundenKvMetall?: boolean;
  /**
   * Bei `tagesgrenze`: die Wochenstunden einer Vollzeit (ab Werk 38,5 wie im
   * KV Metallgewerbe). Darunter ist Teilzeit; Stunden über dem eigenen Soll
   * bis dahin sind Mehrarbeit nach § 19d AZG.
   */
  vollzeitWochenstunden?: number;
  /**
   * Bei `tagesgrenze`: die Stunden einer Vollzeit je Wochentag ("0" =
   * Sonntag bis "6" = Samstag; Summe = `vollzeitWochenstunden`). Die Grenze
   * der Mehrarbeit in Teilzeit je Tag. Leer: ein Fünftel der Woche je Tag.
   */
  vollzeitVerteilung?: Record<string, number> | null;
  /**
   * Über wie viele Wochen der Schnitt von 48 Std. gilt (§ 9 Abs 4 AZG: 17;
   * ein Kollektivvertrag kann bis 52 zulassen). Ab Werk 17.
   */
  durchrechnungWochen?: number;
  /**
   * Der Kollektivvertrag lässt für Jugendliche eine andere Verteilung der
   * Wochenarbeitszeit zu (§ 11 Abs 3 KJBG): dann gelten bei ungleichem
   * Tagessoll 9 Std. am Tag, gleich wo die kürzeren Tage liegen. Ab Werk aus.
   */
  kjbgVerteilungKv?: boolean;
  /** Die Projektleitung ist im Einsatzplan einteilbar und sieht „Mein Einsatzplan“ (M38). Ab Werk aus. */
  projektleitungImEinsatzplan?: boolean;
  /** Geschäftsführung und Administrator sind im Einsatzplan einteilbar und sehen „Mein Einsatzplan“ (V12, E2). Ab Werk aus. */
  leitungImEinsatzplan?: boolean;
  /**
   * Private Gespräche nach so vielen Monaten ohne Nachricht löschen
   * (M10/B09, D3) — 6, 12 oder 24; ohne Angabe nie. Setzt nur die
   * Geschäftsführung, über `nachrichten_aufbewahrung_setzen`.
   */
  nachrichtenAufbewahrungMonate?: 6 | 12 | 24 | null;
  /**
   * Mitarbeiter dürfen ihren Einsatzplan als Kalender abonnieren. Ab Werk
   * aus: Kundenname und Adresse gehen damit an den Kalenderdienst der Person
   * (Google, Apple, Microsoft). Ausschalten beendet alle Abos.
   */
  kalenderAboErlaubt?: boolean;
  /**
   * K-6 (Kanzlei-Recherche 29.11.2026): Kundennamen in der Einsatzplan-Meldung
   * zeigen. Vorgabe aus — die Meldung steht auf dem gesperrten Bildschirm.
   */
  pushKundenname?: boolean;
  /**
   * Zwei-Faktor-Anmeldung für Administrator, Geschäftsführung und
   * Buchhaltung Pflicht (Runde 3, H1; Buchhaltung seit 11.10.2026).
   * Einschalten nur mit eigenem zweiten Faktor.
   */
  zweiFaktorPflicht?: boolean;
  /** Abweichende Tage je Anlass der Dienstverhinderung (Schlüssel → Arbeitstage) und eigene Anlässe, leer = Vorbelegung. */
  freistellungAnlaesse?: import('@shared/freistellung').AnlassEinstellung | null;
  /** Ab so vielen Kalendertagen unbezahlt am Stück schlägt die App die Kürzung des Anspruchs vor. */
  kuerzungAbTagen?: number;
  /**
   * Verlangt der Betrieb für einen Arztbesuch eine Bestätigung (E35)? Ab
   * Werk ja: dann bestätigt das Büro nur mit „Nachweis geprüft“ — als Datei
   * oder auf Papier gezeigt.
   */
  arztbesuchNachweis?: boolean;
  /**
   * Nach wie vielen Tagen die Startseite der Spitze auf Verworfenes im
   * Papierkorb hinweist (M01d); leer = kein Hinweis. Löscht nichts.
   */
  papierkorbFristTage?: number | null;
  /**
   * Wer das Fahrzeug fährt, lagert daraus selbst ins Hauptlager
   * zurück (M04a, M-7). Ab Werk aus: das Lager bucht die Verwaltung oder die Leitung.
   */
  lagerRueckgabeFahrer?: boolean;
  /** Der Fahrer zählt sein Fahrzeug vor, das Lager prüft und bucht (E-B11). Ab Werk aus. */
  lagerFahrerZaehlt?: boolean;
  /**
   * Ab welcher Änderung in Prozent der Übernahmebericht eines Katalogs einen
   * Preissprung nennt (M03a, E04). Vorgabe 10; schreibt die Spitze.
   */
  preissprungSchwelleProzent?: number;
  /**
   * Ein Preisstand, der älter ist (Tage), taugt nicht für „günstigster“
   * (M03a, E03). Vorgabe 180; schreibt die Spitze.
   */
  katalogVeraltetTage?: number;
  /**
   * „Knapp ohne Mindestmenge“ (M-15): ein Lagerartikel ohne Mindestmenge
   * gilt als knapp, wenn höchstens so viel frei ist. Vorgabe 5; `null` =
   * aus (dann warnt nur die Mindestmenge). Schreibt die Spitze.
   */
  lagerKnappGrenze?: number | null;
  /** Vorschlag für den Grund der Steuerbefreiung auf Rechnungen mit 0 % (A2). */
  steuerbefreiungVorgabe?: string;
  /**
   * Rechnung und Angebot per Mail (F16): die Adresse, an die der Kunde
   * antwortet und an die die Kopie geht. Abgesendet wird über die Adresse der
   * Plattform (SPF/DKIM); ohne Antwortadresse geht keine Mail hinaus.
   */
  belegMailAntwort?: string | null;
  /** Betreff und Text je Belegart; leer heißt Standardvorlage (`shared/belegMail.ts`). */
  belegMailVorlagen?: import('@shared/belegMail').MailVorlagen | null;
  /**
   * Annahme per Link (K-4): die Geschäftsbedingungen des Betriebs als Text
   * und/oder PDF (SHA-256 in `annahme_agb_dateien`) — kein Mustertext von
   * Senklot; die Rücktrittsbelehrung als Vorlage mit `{unternehmer}`, leer =
   * Muster nach Anhang I FAGG. Sie gehen in den Schnappschuss neuer Links.
   */
  annahmeAgbText?: string | null;
  annahmeAgbPdf?: string | null;
  annahmeBelehrung?: string | null;
  /**
   * Texte des Angebots (A-8): Einleitung und Schlusstext, leer = die Sätze in
   * `angebotTexte.ts`; die Bedingungen sind die Vorgabe für ein neues Angebot.
   */
  angebotEinleitung?: string | null;
  angebotSchluss?: string | null;
  angebotBedingungen?: string | null;
  urlaubUebertrag?: 'verjaehrung' | 'stichtag';
  /**
   * Wie der Vorschlag für das angebrochene erste Urlaubsjahr rechnet:
   * `taggenau` (Vorgabe, Kalendertage) oder `zwoelftel` — je begonnenem
   * Monat ein Zwölftel, wie § 2 Abs 4 Z 1 UrlG es einer Umstellung auf das
   * Kalenderjahr erlaubt. Was gilt, steht in der Vereinbarung des Betriebs.
   */
  urlaubEintrittAliquot?: 'taggenau' | 'zwoelftel';
  /** 'MM-DD'. Nur bei `urlaubUebertrag === 'stichtag'` gesetzt. */
  urlaubStichtag?: string | null;
  /**
   * 'MM-DD' — wann das Urlaubsjahr BEGINNT und der neue Anspruch entsteht.
   *
   * Vorgabe `01-01`, also das Kalenderjahr; das ist der häufigste Fall, weil
   * der Kollektivvertrag das Urlaubsjahr in vielen Branchen darauf umstellt.
   * Bis zum 20.09.2026 war der 1. Jänner fest verdrahtet — für jeden Betrieb
   * mit einem anderen Urlaubsjahr rechnete die App still falsch.
   *
   * Rechnet der Betrieb mit dem Arbeitsjahr je Person (`urlaubsjahrVerlauf`),
   * gilt er nur noch für Personen ohne eingetragenen Eintritt.
   */
  urlaubJahresbeginn?: string;
  /**
   * Nach welcher Regel das Urlaubsjahr beginnt, der Reihe nach (Z-11): fester
   * Tag für alle oder Arbeitsjahr je Person. Leer = der feste Tag von Anfang
   * an. Geschrieben nur über `urlaubsjahrUmstellen`.
   */
  urlaubsjahrVerlauf?: UrlaubsjahrAbschnitt[];
  /** Worauf der feste Tag beruht (§ 2 Abs 4 UrlG) — mit dem Datum der Vereinbarung. */
  urlaubsjahrGrundlage?: 'kollektivvertrag' | 'betriebsvereinbarung' | 'einzelvereinbarung' | null;
  urlaubsjahrVereinbartAm?: string | null;
  /** Ab wann die Wegzeit zur Arbeitszeit zählt (Z-14). Leer = nie. Geschrieben nur über `wegzeitUmstellen`. */
  wegzeitVerlauf?: import('@/lib/wegzeit').WegzeitAbschnitt[];
  /** Wie viele Monate vor der Verjährung spätestens auf alten Urlaub hingewiesen wird (Z-12). */
  urlaubHinweisVorlauf?: number;
  /**
   * Welche Bereiche der App dieser Betrieb benutzt.
   *
   * Gespeichert sind nur die Schalter, die jemand berührt hat (ein Modul, das
   * aus- und wieder eingeschaltet wurde, steht mit `true` darin); was fehlt,
   * gilt wie in `lib/module.ts` festgelegt. Unterfähigkeiten stehen unter
   * ihrer Kennung mit Punkt (`material.lagerorte`, N02). Damit ändert sich für bestehende Betriebe
   * nichts, solange niemand etwas umstellt — und ein später hinzukommendes
   * Modul erscheint automatisch mit seinem Standard, statt bei allen zu
   * fehlen.
   *
   * KEINE SICHERHEITSGRENZE für die bestehenden Wege. Ein abgeschaltetes
   * Modul nimmt den Weg weg, nicht das Recht; wer als Buchhaltung Rechnungen
   * anlegen darf, darf das weiterhin. Was serverseitig geschützt ist, ist
   * dieses Feld selbst — sonst schaltete sich jeder frei, was er will.
   * NEUE Fachbefehle prüfen es dagegen auf dem Server (E51, V3:
   * `app.modul_aktiv`, zuerst der Annahme-Link `angebote.online_annahme`).
   */
  modules?: Record<string, boolean>;
  createdAt?: number;
}

/**
 * Verrechnungssätze eines Betriebs. Zuschläge sind ANTEILE des Stundensatzes
 * (0.5 = +50 %), nicht eigene Sätze: eine Preiserhöhung beim Grundsatz wirkt
 * damit automatisch auf alle Zuschläge, wie es Kollektivverträge vorgeben.
 */
export interface InvoiceRates {
  /** Monteur / Facharbeiter, €/h */
  fach: number;
  /**
   * Helfer, €/h. Gilt für Personen mit der Einstufung Helfer und für
   * Buchungen mit dem Haken „als Helfer“ (Ausnahme, geht vor).
   */
  helper: number;
  /** Zuschlag für Nachtarbeit, Anteil (0.5 = +50 %). */
  nightSurcharge: number;
  /** Zuschlag für Notdienst, Anteil (1 = +100 %). */
  emergencySurcharge: number;
  /** Umsatzsteuer, Anteil (0.2 = 20 %). */
  vatRate: number;
  /** Zahlungsziel in Tagen. */
  dueDays: number;
  /**
   * Sätze je Stufe (4.1): Obermonteur und Lehrjahre, €/h. Ohne feste
   * Vorgabe — leer heisst beim Obermonteur Facharbeiter-, beim Lehrling
   * Helfersatz (siehe `verrechnungssatz`).
   */
  stufen?: Stufensaetze;
  /**
   * Materialaufschlag (M31): Standard und je Warengruppe, Prozent auf den
   * Einkaufspreis. Ohne Angabe kein Vorschlag für den Verkaufspreis.
   */
  materialaufschlag?: Materialaufschlag;
  /**
   * Mahnspesen je Stufe, in Euro — [Erinnerung, Mahnung, letzte Mahnung].
   *
   * OHNE VORGABE. Was ein Betrieb verrechnen darf, hängt am Aufwand und am
   * Vertrag; eine voreingestellte Zahl sähe aus wie eine Auskunft darüber.
   * Nicht gesetzt heisst null — dann steht auf der Mahnung keine Spesenzeile.
   */
  mahnspesen?: number[];
  /**
   * Mahnspesen je Stufe an PRIVATKUNDEN (ohne UID). Nicht gesetzt heisst: es
   * gelten `mahnspesen` — so verrechnet ein Betrieb, der seine Spesen vor der
   * Trennung eingetragen hat, unverändert weiter. Siehe `mahnkosten`.
   */
  mahnspesenVerbraucher?: number[];
  /** An Firmenkunden die Pauschale nach § 458 UGB statt der Spesen je Stufe. */
  pauschale458?: boolean;
  /**
   * Basiszinssatz der OeNB in % (darf negativ sein) — nur für Verzugszinsen
   * zwischen Unternehmern (§ 456 UGB). Gilt nur zusammen mit
   * `basiszinssatzAb`, dem Beginn seines Halbjahres; siehe `verzugszinsen`.
   */
  basiszinssatz?: number;
  basiszinssatzAb?: string;
  /**
   * Der Verlauf der Basiszinssätze, je Halbjahr einer (Testbericht
   * 30.09.2026, G30) — für ältere, noch offene Forderungen. Ersetzt beim
   * nächsten Speichern den einzelnen Satz darüber.
   */
  basiszinssaetze?: { ab: string; satz: number }[];
  /**
   * Skonto, das neue Rechnungen zusagen: Prozent und Frist in Tagen ab
   * Rechnungsdatum. Beides leer heisst kein Skonto — die Vorgabe ab Werk.
   */
  skontoProzent?: number;
  skontoTage?: number;
  /** Rücklass (K-2): die Vorgabe für neue Rechnungen in Prozent, und wovon er bemessen ist. Ohne Angabe siehe `RUECKLASS_VORGABE`. */
  ruecklassHaft?: number;
  ruecklassDeckung?: number;
  ruecklassBasis?: 'brutto' | 'netto';
  /** Wie der Betrieb seine Bücher führt, je Jahr (G-13). Ohne Eintrag: doppelte Buchhaltung, Umsatzsteuer nach vereinbarten Entgelten. */
  buchhaltung?: BuchhaltungsStufe[];
}

/**
 * `soll`: doppelte Buchhaltung, Umsatzsteuer nach vereinbarten Entgelten;
 * `ist`: doppelte Buchhaltung, nach vereinnahmten; `einnahmen`:
 * Einnahmen-Ausgaben-Rechnung, ebenfalls nach vereinnahmten.
 */
export type Buchhaltungsart = 'soll' | 'ist' | 'einnahmen';

/** Gilt ab dem 1. Jänner dieses Jahres, bis zum nächsten Eintrag. */
export interface BuchhaltungsStufe {
  ab: number;
  art: Buchhaltungsart;
}

/** users/{docId} — Auth-Verknüpfung über `uid`, nicht Doc-ID. */
export interface AppUser {
  id: string; // Kennung der Zeile (in der Altanwendung als docId gelesen)
  companyId: string;
  uid: string; // Firebase Auth UID
  name: string;
  email: string;
  role: Role;
  active?: boolean;
  weeklyTargetHours?: number; // default 40
  yearlyVacationDays?: number; // default 25
  initialOvertime?: number; // Startsaldo Überstunden (kann negativ sein)
  /**
   * Resturlaub am `appStartDate` — was die Person mitbringt.
   *
   * `undefined`/`null` heisst NICHT ANGEGEBEN, nicht „null Tage": dann gilt
   * der volle Jahresanspruch, also genau das Verhalten von vorher. Kann
   * negativ sein, wer im Vorgriff mehr genommen hat, als ihm zusteht.
   */
  initialVacationDays?: number | null;
  appStartDate?: string | null; // 'YYYY-MM-DD' ab dem Soll/Ist gilt
  workDays?: number[]; // 0=So..6=Sa, default [1,2,3,4,5]
  /** Für die Lohnverrechnung, je Betrieb eindeutig (Z-13). */
  personalnummer?: string | null;
  /**
   * Der Tag, an dem die Person im Betrieb angefangen hat (Testbericht
   * 30.09.2026, M6) — getrennt vom Saldo-Startdatum, ab dem das Zeitkonto in
   * der App rechnet. Bei einem Neueintritt sind beide gleich. Vor ihm lässt
   * sich nicht buchen (M7).
   */
  eintritt?: string | null;
  /**
   * Der letzte Arbeitstag im Betrieb (E87). Bis dahin rechnet das Soll, danach
   * lässt sich nicht buchen und nicht einplanen. Ohne ihn steht ein
   * deaktiviertes Konto ohne Soll und Saldo da — ein Teilmonat wäre geraten.
   */
  austritt?: string | null;
  /**
   * Frühere Dienstverhältnisse, ältestes zuerst (Z-5). Eintritt, Saldo-Start,
   * Austritt und Startwerte oben sind immer das laufende; ohne Wiedereintritt
   * ist die Liste leer. Führt die Datenbank; lesbar wie die Startwerte.
   */
  fruehereDienste?: FruehererDienst[];
  /**
   * NUR IN DER SICHT EINES FRÜHEREN DIENSTVERHÄLTNISSES (`dienstAm`): der Tag,
   * an dem die Person wieder eingetreten ist, und wann das erfasst wurde.
   */
  wiedereintritt?: { ab: string; erfasst: string | null };
  /**
   * Optional: Stunden je Wochentag, Schlüssel wie `workDays` ("0" = Sonntag
   * … "6" = Samstag), etwa ein kurzer Freitag (M5). Ohne Angabe gilt
   * Wochenstunden durch Arbeitstage — siehe `tagessollStunden`.
   */
  tagessoll?: Record<string, number> | null;
  /**
   * Einstufung (Testbericht 30.09.2026, 4.1): bestimmt den Satz der Stunden,
   * nicht die Rechte. Ohne Angabe zählt die Person wie ein Facharbeiter.
   */
  einstufung?: Einstufung | null;
  /** Nur beim Lehrling: Lehrbeginn und Lehrzeit in Monaten — daraus das Lehrjahr. */
  lehrbeginn?: string | null;
  lehrzeitMonate?: number | null;
  /** Frühere Stufen, jede bis zum Tag ihrer Umstufung — schreibt nur die Datenbank (Runde 3, M13). */
  einstufungVerlauf?: FruehereEinstufung[] | null;
  /**
   * Arbeitszeit ab einem Tag (Durchsicht 15.11.2026, Z3). Leer heisst: die
   * Felder oben gelten für jeden Tag — die Rechnung von vorher. Sonst gilt
   * je Tag der letzte Eintrag bis dahin, vor dem ersten der erste. Schreibt
   * nur die Datenbank (`arbeitszeit_aendern`); siehe `arbeitszeitAm`.
   */
  arbeitszeitVerlauf?: ArbeitszeitAbschnitt[] | null;
  /** Urlaubsanspruch je Urlaubsjahr (Z3), wie oben — siehe `urlaubsanspruchIm`. */
  urlaubsanspruchVerlauf?: UrlaubsanspruchAbschnitt[] | null;
  /** Nur beim Lehrling: zählen seine Stunden ins Projekt-Budget? Ab Werk ja (03.10.2026). */
  stundenInsBudget?: boolean;
  /** Freigabe „Kunden pflegen“ — wirkt für Verwaltung und Buchhaltung (siehe `darfKundenPflegen`). */
  kundenPflegen?: boolean;
  /** Freigabe „Angebote schreiben“ (A-13) — wie oben, siehe `darfAngeboteSchreiben`. */
  angeboteSchreiben?: boolean;
  /** Freigaben seit 30.09.2026 (M37, M38) — wirken nur in der passenden Rolle. */
  katalogEinspielen?: boolean;
  einkaufSehen?: boolean;
  rechnungenLesen?: boolean;
  /** Nur Geschäftsführung und Administrator: führt ein Zeitkonto (siehe `fuehrtZeitkonto`). */
  fuehrtZeitkonto?: boolean;
  createdAt?: number;
}

/** Eine Auszahlung oder Berichtigung am Zeitkonto (Z-3), Tabelle `zeitkonto_buchungen`. */
export interface ZeitkontoBuchung {
  id: string;
  companyId: string;
  userId: string;
  /** ISO-Datum */
  tag: string;
  /** Mit Vorzeichen: eine Auszahlung steht im Minus. */
  minuten: number;
  art: 'ausbezahlt' | 'berichtigt';
  vermerk?: string | null;
  vonUid?: string | null;
  vonName?: string | null;
  am?: number;
}

/** Ein beendetes Dienstverhältnis derselben Person — mit seinen eigenen Startwerten (Z-5). */
export interface FruehererDienst {
  eintritt: string | null;
  /** Saldo-Start; ohne ihn führte dieses Dienstverhältnis kein Zeitkonto. */
  start: string | null;
  austritt: string;
  startSaldo: number | null;
  startUrlaub: number | null;
  /** Wann der Wiedereintritt erfasst wurde (Zeitstempel). */
  am: string | null;
}

/** Ein Eintrag im Verlauf der Arbeitszeit: gilt ab `ab` bis zum nächsten Eintrag. */
export interface ArbeitszeitAbschnitt {
  /** 'YYYY-MM-DD' */
  ab: string;
  wochenstunden: number | null;
  /** 0 = Sonntag … 6 = Samstag */
  arbeitstage: number[];
  tagessoll: Record<string, number> | null;
  /** Wann und von wem eingetragen — Zeitstempel als Text, wie ihn die Datenbank in den Verlauf schreibt. */
  am?: string | null;
  von?: string | null;
}

/** Ein Eintrag im Verlauf des Urlaubsanspruchs: gilt ab dem Urlaubsjahr `jahr` bis zum nächsten. */
export interface UrlaubsanspruchAbschnitt {
  jahr: number;
  tage: number;
  am?: string | null;
  von?: string | null;
}

/** Im Client gehaltenes Profil des angemeldeten Nutzers. */
export interface CurrentUser {
  uid: string;
  email: string;
  name: string;
  role: Role;
  companyId: string;
  docId: string;
  /** Aus der eigenen Zeile in `users`; die Grenze zieht die Datenbank. */
  kundenPflegen?: boolean;
  /** Freigabe „Angebote schreiben“ (A-13) — wie oben, siehe `darfAngeboteSchreiben`. */
  angeboteSchreiben?: boolean;
  /** Freigaben seit 30.09.2026 (M37, M38) — wirken nur in der passenden Rolle. */
  katalogEinspielen?: boolean;
  einkaufSehen?: boolean;
  rechnungenLesen?: boolean;
  fuehrtZeitkonto?: boolean;
  /** Eintritt und Saldo-Start — die Buchungsmaske warnt davor (M7). */
  eintritt?: string | null;
  /** Der letzte Arbeitstag (E87) — danach sperrt die Maske wie die Datenbank. */
  austritt?: string | null;
  appStartDate?: string | null;
  /** Die eigene Einstufung — die Maske bietet „Berufsschule“ nur Lehrlingen an (4.1). */
  einstufung?: Einstufung | null;
}

/**
 * userPrefs/{uid} — persönliche Einstellungen, vom Nutzer SELBST gepflegt.
 *
 * Bewusst nicht in `users`: dort darf nur die Geschäftsführung schreiben
 * (Rolle, Wochensoll, Urlaubsanspruch sind nichts, was der Mitarbeiter selbst
 * ändern soll). Seine Benachrichtigungen und die Geräte, auf denen er sie
 * empfängt, gehören dagegen ihm.
 */
export interface UserPrefs {
  id: string; // = uid
  companyId: string;
  userId: string;
  /** Benachrichtigung, wenn eine neue Materialanforderung eingeht (Verwaltung/GF). */
  notifyNewOrder?: boolean;
  /** Benachrichtigung, wenn die eigene Anforderung abholbereit ist (Monteur). */
  notifyOrderReady?: boolean;
  /**
   * Benachrichtigung bei Eilzustellungen der eigenen Baustellen
   * (Projektleitung). Eigener Schalter, weil das eine andere Dringlichkeit
   * ist als die Sammelmeldung über neue Anforderungen: wer die abschaltet,
   * will damit nicht auch den Eilfall verpassen.
   */
  notifyUrgentDelivery?: boolean;
  /**
   * Abwesenheiten: neuer Urlaubs-/ZA-Antrag (wer entscheidet), die
   * Entscheidung darüber (der Antragsteller), Krankmeldungen (das Büro).
   */
  notifyAbwesenheit?: boolean;
  /**
   * Angebote: ein Kunde hat über den Annahme-Link angenommen oder abgelehnt
   * (M02a) — für die Führung.
   */
  notifyAngebot?: boolean;
  notifyZeiterfassung?: boolean;
  /** Push bei neuen Nachrichten (M10/B09) — Vorgabe an. */
  notifyNachrichten?: boolean;
  /** Push, wenn sich der eigene Einsatzplan für heute oder morgen ändert (E85) — seit V8 samt Terminen. */
  notifyEinsaetze?: boolean;
  /** Push bei einem Notfall im Auftragseingang — für die Führung (V8). Vorgabe an. */
  notifyNotfall?: boolean;
  /**
   * Die ersten 80 Zeichen einer Nachricht im Sperrbildschirm (M10/B09) —
   * Vorgabe AUS: der Sperrbildschirm ist öffentlich, und den Text hat
   * jemand anderes geschrieben.
   */
  nachrichtVorschau?: boolean;
  /**
   * Push-Token je Gerät. Ein Mensch hat Telefon und Rechner, beide sollen
   * die Meldung bekommen; ein abgemeldetes Gerät wird wieder entfernt.
   */
  pushTokens?: string[];
  updatedAt?: number;
}

/** projects/{id} — verknüpft über `projectNumber`. */
/**
 * Ein Kunde — wer beauftragt und wer bezahlt.
 *
 * Bis hierher gab es ihn nicht: der Kunde war ein Textfeld an der Baustelle
 * und wurde bei jedem Auftrag neu getippt. Die Folgen sind strukturell, nicht
 * kosmetisch — keine Kundenhistorie („was haben wir dort zuletzt gemacht?"),
 * ein Tippfehler spaltet denselben Kunden in zwei, kein Wartungsvertrag, kein
 * Mahnwesen auf Kundenebene. Für ein Gewerk, das von wiederkehrender
 * Kundschaft lebt, ist das die teuerste Lücke.
 *
 * ABGRENZUNG ZUR BAUSTELLE, und die ist wichtig: Hier steht die
 * RECHNUNGSadresse und der HAUPT-Ansprechpartner. Die Baustelle behält ihre
 * eigene Adresse und ihren eigenen Ansprechpartner vor Ort — eine
 * Hausverwaltung kann zwanzig Baustellen haben, und der Monteur fährt nicht
 * zur Rechnungsadresse. Das ist keine Dopplung, sondern zweierlei.
 */
/**
 * Ein Handwerksschein (Regie- oder Arbeitsschein).
 *
 * Der Beleg, den der Kunde auf der Baustelle unterschreibt. Regiestunden sind
 * die am häufigsten bestrittene Rechnungsposition; ohne unterschriebenen
 * Schein lässt sich eine Mehrstunde im Zweifel nicht durchsetzen.
 *
 * DIE ZENTRALE ENTSCHEIDUNG: Der Schein KOPIERT die Zeiten und das Material,
 * er referenziert sie nicht. Die Buchhaltung kann einen Zeiteintrag
 * nachträglich korrigieren — bei einer Referenz änderte sich damit
 * rückwirkend, was der Kunde unterschrieben hat. Das ist das genaue Gegenteil
 * der sonst geltenden Regel, hier aber zwingend: mit der Unterschrift wird
 * der Inhalt festgeschrieben.
 */
/**
 * Ein Angebot.
 *
 * Schließt die Kette nach vorne: Anfrage → Angebot → Auftrag → Baustelle.
 * Ohne diesen Schritt beginnt alles bei der Baustelle, und die kalkulierten
 * Stunden werden ein zweites Mal von Hand eingetippt — die Budget-Ampel misst
 * dann gegen eine Zahl ohne Herkunft.
 *
 * Positionen und Summen haben bewusst dieselbe Form wie bei der Rechnung
 * (`InvoicePosition`, `calcTotals`): ein Angebot ist rechnerisch dasselbe,
 * nur nach vorne gerichtet. Zwei getrennte Rechenwege hätten früher oder
 * später zwei verschiedene Summen für dieselben Positionen ergeben.
 */
export interface Quote {
  id: string;
  companyId: string;
  /** 'AN-YYYY-NNNN' */
  quoteNumber: string;
  customerId?: string;
  customerName: string;
  /** Wo gearbeitet werden soll — noch keine Baustelle, die gibt es erst mit dem Auftrag. */
  address?: string;
  quoteDate: string;
  /** Bindefrist. Ein Angebot ohne Ablauf bindet den Betrieb unbegrenzt an seine Preise. */
  validUntil: string;
  /**
   * `Ersetzt` (Runde 6, G15): eine andere Fassung desselben Angebots wurde angenommen.
   * `Verworfen` (M01d): ein Entwurf im Papierkorb — wiederherstellbar, bis er endgültig gelöscht ist.
   */
  status: 'Entwurf' | 'Versendet' | 'Angenommen' | 'Abgelehnt' | 'Ersetzt' | 'Verworfen';
  /** Im Papierkorb seit (M01d) — setzt nur die Datenbank, leer außerhalb des Papierkorbs. */
  verworfenAm?: number | null;
  /** Wer es in den Papierkorb gelegt hat (Kennung und Name zum Zeitpunkt) — setzt nur die Datenbank. */
  verworfenVonUid?: string | null;
  verworfenVonName?: string | null;
  /** Firmendaten beim Versand (`aussteller_staende`, seit 24.10.2026); ein Entwurf hat keine. Setzt nur die Datenbank. */
  ausstellerStand?: string;
  /** Der Empfänger beim Versand (A-5); fehlt beim Entwurf und bei Angeboten von vorher. Setzt nur die Datenbank. */
  empfaengerStand?: { name?: string | null; address?: string | null; vatId?: string | null } | null;
  /**
   * Wann der Status so gesetzt wurde — hält die Datenbank fest (17 G,
   * 12.10.2026). Ältere Angebote haben keinen Zeitpunkt.
   */
  versendetAm?: number | null;
  angenommenAm?: number | null;
  abgelehntAm?: number | null;
  /**
   * Die Annahme wurde zurückgenommen (A1, F7): wann und warum — setzt nur
   * `angebot_annahme_zuruecknehmen`. Wer es tat, steht im Änderungsjournal.
   */
  annahmeZurueckgenommenAm?: number | null;
  annahmeZurueckgenommenGrund?: string | null;
  positions: {
    label: string;
    qty: number;
    unit: string;
    unitPrice: number;
    netto: number;
    /**
     * Zählt diese Position ins Stundenbudget? Fehlt bei Angeboten von vor dem
     * 24.09.2026 — dann ist es unbekannt, nicht „nein".
     */
    istArbeitszeit?: boolean;
    /** Titel und Text tragen keinen Preis (M18); ohne Angabe eine Position. */
    art?: 'position' | 'titel' | 'text';
    /** Nachlass auf diese Position in Prozent; das Netto ist schon nach Abzug. */
    rabattProzent?: number | null;
    /** Aus dem Katalog übernommen — der Artikel, nur zum Nachsehen. */
    materialId?: string | null;
  }[];
  discount?: InvoiceDiscount | null;
  discountAmount?: number;
  subtotalNetto: number;
  totalNetto: number;
  totalVat: number;
  totalBrutto: number;
  vatRate: number;
  /**
   * Die kalkulierten Facharbeiterstunden.
   *
   * Getrennt von den Positionen gehalten, weil genau diese Zahl beim
   * Zuschlag als Stundenbudget in die Baustelle wandert — und damit zur
   * Messlatte der Budget-Ampel wird. Aus den Positionen ließe sie sich zwar
   * ableiten, aber nur solange niemand eine Position mit der Einheit „h"
   * einfügt, die keine Arbeitszeit ist (Anfahrtspauschale etwa).
   */
  kalkulierteStunden: number;
  notes?: string;
  /** Bedingungen dieses Angebots (A-8): im Entwurf änderbar, auf dem PDF und im Annahme-Link. */
  bedingungen?: string | null;
  /**
   * Bei Annahme: die Baustelle, die daraus entstanden ist. Vor der Annahme
   * die Baustelle, zu der das Angebot als Nachtrag gehört (A3).
   */
  projectNumber?: string;
  /**
   * Als Nachtrag an eine bestehende Baustelle angenommen (A3): deren Budget
   * wuchs um die kalkulierten Stunden. Setzt nur die Datenbank.
   */
  nachtrag?: boolean;
  /**
   * Dieselbe Baustelle als Kennung — die Datenbank löst sie beim Schreiben
   * aus `projectNumber` auf. Nur lesen: sie überlebt ein späteres Umbenennen
   * der Baustellennummer, die Nummer am Angebot nicht.
   */
  projectId?: string;
  /**
   * Die Fassung, die dieses Angebot überarbeitet (Testbericht 30.09.2026,
   * M17). Ein versendetes Angebot ändert sich nicht; überarbeitet wird es als
   * neuer Entwurf mit eigener Nummer, der hierher verweist.
   */
  vorgaengerId?: string;
  /**
   * Liegenschaft und Top (M02c) — optional, eine Zuordnung im Betrieb: nicht
   * auf dem Angebot und nicht im Schnappschuss des Annahme-Links. Die
   * Annahme gibt sie an die Baustelle weiter. Die Bezeichnungen setzt die
   * Datenbank.
   */
  liegenschaftId?: string | null;
  topId?: string | null;
  liegenschaftBezeichnung?: string | null;
  topBezeichnung?: string | null;
  /**
   * Arbeitsangaben aus dem Eingang (A8): wer vor Ort aufmacht, wie eilig,
   * wann gewünscht. Nicht auf dem Angebot beim Kunden; die Annahme gibt sie
   * an die Baustelle weiter (der Ansprechpartner vor dem des Kunden).
   */
  ansprechpartnerName?: string | null;
  ansprechpartnerTelefon?: string | null;
  dringlichkeit?: EingangDringlichkeit | null;
  wunschtermin?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/**
 * Ein Plan, Foto oder Dokument an einer Baustelle.
 *
 * Das Büro lädt hoch, der Monteur sieht die Pläne der Baustellen, auf die er
 * gehört — Team, Leitung oder ein Einsatz dort. Die Datei liegt im Speicher
 * (`baustellendokumente`), die Zeile sagt, wo.
 */
export interface BaustellenDokument {
  id: string;
  companyId: string;
  /** Die Baustelle als Kennung — übersteht ein Umbenennen der Nummer. */
  projectId: string;
  /** `baustellen/{betrieb}/{baustelle}/{kennung}.{endung}` */
  pfad: string;
  /** Der Name, unter dem die Datei hochgeladen wurde. */
  dateiname: string;
  mime: string;
  bytes: number;
  hochgeladenVon?: string;
  hochgeladenVonName?: string;
  createdAt?: number;
  /**
   * Nur für das Büro: Monteure sehen weder Eintrag noch Datei — das sagt
   * die Datenbank, nicht die App (17 D, 11.10.2026).
   */
  nurBuero?: boolean;
}

export interface WorkSheet {
  id: string;
  companyId: string;
  projectNumber: string;
  customerId?: string;
  customerName: string;
  /** Baustellenadresse, zum Zeitpunkt der Unterschrift. */
  address?: string;
  /** Leistungsdatum (der Tag, über den der Schein geht). */
  datum: string;
  /**
   * „Verworfen" ist der aufgegebene ENTWURF, nicht der widerrufene Beleg.
   *
   * Der Storno zieht einen unterschriebenen Schein aus dem Verkehr und
   * braucht dafür einen Grund — der Kunde hat etwas in der Hand. Ein Entwurf
   * hat das Haus nie verlassen: der Auftrag ist geplatzt, oder er wurde
   * versehentlich angelegt. Er wird deshalb gekennzeichnet, nicht gelöscht,
   * und lässt sich als einziger Zustand wieder aufnehmen.
   */
  status: 'Entwurf' | 'Unterschrieben' | 'Storniert' | 'Verworfen';
  abrechnung: Abrechnungsart;
  /** Die kopierten Positionen — nach der Unterschrift unveränderlich. */
  zeiten: WorkSheetZeit[];
  material: WorkSheetMaterial[];
  notizen?: string;
  erstelltVonUid: string;
  erstelltVonName: string;
  unterschriften?: {
    monteur?: WorkSheetUnterschrift;
    kunde?: WorkSheetUnterschrift;
  };
  /**
   * Der stornierte Schein, den dieser ersetzt (Durchsicht 15.11.2026, P4).
   * Gesetzt nur beim Anlegen; der Ersatz erbt dessen Verrechnung — stand der
   * stornierte auf einer gültigen Rechnung, kommt der Ersatz nicht noch
   * einmal auf eine.
   */
  ersetzt?: string | null;
  /**
   * SHA-256 über den eingefrorenen Inhalt, serverseitig gerechnet.
   *
   * Der eigentliche Manipulationsschutz. Ein qualifizierter Zeitstempel nach
   * eIDAS käme von einem Vertrauensdiensteanbieter und kostet; für einen
   * Rapportzettel ist er nicht nötig. Der Hash dagegen beweist, dass ein
   * vorgelegtes PDF genau das ist, was unterschrieben wurde.
   */
  inhaltHash?: string;
  /** Firmendaten bei der Unterschrift (`aussteller_staende`, seit 24.10.2026); setzt nur die Datenbank. */
  ausstellerStand?: string;
  /**
   * Fotos vom Einsatz — FREIWILLIG, nie Voraussetzung.
   *
   * WARUM OPTIONAL UND NICHT PFLICHT. Ein Datei-Upload scheitert bei
   * schwachem Empfang viel eher als der Schreibvorgang des Scheins (der
   * übrigens NICHT über das Ausgangsfach läuft — ganz ohne Netz geht auch das
   * Unterschreiben nicht). Wäre auch nur ein Foto Bedingung, hinge der
   * ganze Beleg an einem Balken Empfang — und der Monteur stünde mit einem
   * Kunden vor sich da, der unterschreiben will.
   *
   * Was die App dafür tut: sie sagt VOR dem Unterschreiben, wenn ein Bild
   * noch nicht oben ist, statt es still fallen zu lassen.
   */
  fotos?: WorkSheetFoto[];
  /** Zeitpunkt des Einfrierens, vom SERVER — „beim Betrieb eingegangen am“. */
  unterschriebenAm?: number;
  /**
   * K-7 (Kanzlei-Recherche 29.11.2026): die Prüfsumme, die das Gerät beim
   * Unterschreiben gerechnet hat — gesetzt nur, wenn der Schein unverändert
   * erneut gesendet wurde (die Datenbank hat sie dabei nachgerechnet).
   */
  geraetPruefsumme?: string;
  /** K-7: der Schein kam erst mit einem erneuten Senden an — wann, erster Versuch, warum abgelehnt. */
  erneutGesendet?: { am?: string; erster_versuch?: string | null; abgelehnt_wegen?: string | null };
  stornoGrund?: string;
  storniertVonName?: string;
  /** Wer den Entwurf aufgegeben hat — ohne Grund: er war nie beim Kunden. */
  verworfenVonName?: string;
  /**
   * Wann er verworfen wurde (M01d) — setzt nur die Datenbank. Leer bei
   * Scheinen, die vor dem 06.11.2026 verworfen wurden: unbekannt, nicht geraten.
   */
  verworfenAm?: number | null;
  createdAt?: number;
}

export interface WorkSheetZeit {
  datum: string;
  mitarbeiter: string;
  von?: string;
  bis?: string;
  pauseMin?: number;
  /** Gerechnete Arbeitszeit in Minuten — als Zahl kopiert, nicht neu gerechnet. */
  minuten: number;
  taetigkeit?: string;
  helfer?: boolean;
}

export interface WorkSheetMaterial {
  name: string;
  menge: number;
  einheit?: string;
  /**
   * Der Katalogartikel, aus dem die Zeile gewählt wurde (seit 24.10.2026);
   * eine freie Zeile hat keinen. Nur ein Verweis für den Abgleich mit dem
   * ausgegebenen Material — nicht auf dem PDF und nicht in der Prüfsumme.
   */
  materialId?: string;
}

/**
 * Ein Foto am Schein.
 *
 * DIE BILDDATEI LIEGT IM DATEISPEICHER, nicht in der Tabelle — ein Handyfoto
 * wiegt Megabyte, und die gehören nicht in eine Zeile, die bei jeder Abfrage
 * mitkommt. Hier steht nur, wo es liegt und was drinsteht.
 *
 * `hash` IST DER GRUND, WARUM DAS FUNKTIONIERT. Die Prüfsumme des Scheins
 * kann die Bilddatei nicht mitrechnen, sie sieht nur die Zeilen. Ohne einen
 * Inhalts-Hash liesse sich die Datei im Speicher nach der Unterschrift
 * austauschen, ohne dass irgendetwas auffiele — der Beleg wäre dann genau
 * dort löchrig, wo er beweisen soll. Der Hash steht im Dokument, geht in die
 * Prüfsumme ein und ist damit vom Einfrieren mitgeschützt.
 */
export interface WorkSheetFoto {
  /** Pfad in Firebase Storage. */
  pfad: string;
  /** SHA-256 der hochgeladenen Bytes, hexadezimal. */
  hash: string;
  /** Grösse der komprimierten Datei in Byte — für die Anzeige. */
  bytes: number;
  /** Wann am Gerät aufgenommen bzw. gewählt. */
  geraetZeit: number;
}

/**
 * Eine Unterschrift samt Umständen.
 *
 * BEWUSST OHNE biometrische Merkmale. Schreibgeschwindigkeit und Druckverlauf
 * wären auf kapazitiven Touchscreens ohne Stift ohnehin überwiegend Fiktion —
 * `PointerEvent.pressure` liefert dort konstant 1.0 — und rechtlich ein
 * biometrisches Datum nach Art. 9 DSGVO mit Einwilligungspflicht. Der
 * Streitfall ist praktisch nie eine gefälschte Unterschrift, sondern eine
 * bestrittene Stundenzahl; dagegen hilft der eingefrorene Inhalt.
 */
export interface WorkSheetUnterschrift {
  /** Name in Druckbuchstaben — ein Strich ohne zuordenbaren Namen ist wenig wert. */
  name: string;
  /**
   * Das Unterschriftsbild als PNG-Data-URL (~10 KB).
   *
   * FEHLT IN LISTEN (seit 10.10.2026): sie zeigen nur, wer unterschrieben
   * hat. Wer das Bild braucht — das PDF —, holt den ganzen Schein
   * (`getWorkSheet`); `buildWorkSheetPdf` druckt ohne Bild nicht.
   */
  bild?: string;
  /**
   * Zeit des GERÄTS bei der Unterschrift.
   *
   * Zusätzlich zur Serverzeit, und das ist kein Zierrat: Der Monteur steht im
   * Keller ohne Empfang. Eine offline erfasste Unterschrift synchronisiert
   * später, und die Serverzeit wäre dann die Zeit der Übertragung, nicht die
   * der Unterschrift. Wer nur eine der beiden speichert, hat im Streitfall
   * einen Zeitstempel, der die falsche Frage beantwortet.
   */
  geraetZeit: number;
}

export interface Customer {
  id: string;
  companyId: string;
  /** Firmenname oder „Familie Huber". */
  name: string;
  /**
   * Rechnungsadresse — NICHT die Baustellenadresse. Seit 30.09.2026 (M12)
   * setzt die Datenbank sie aus Straße, PLZ, Ort und Land zusammen.
   */
  address?: string;
  strasse?: string | null;
  plz?: string | null;
  ort?: string | null;
  /** ISO-Code, Vorgabe „AT“. */
  land?: string;
  /** Die alte Zeile liess sich nicht eindeutig zerlegen — bitte prüfen (M12). */
  adressePruefen?: boolean;
  /**
   * „Anschrift prüfen“ (Runde 6, M6): `adressePruefen`, eine PLZ, die nicht
   * zum Land passt, oder eine E-Mail ohne Endung — setzt nur die Datenbank.
   */
  angabenPruefen?: boolean;
  /** Kunden- bzw. Debitorennummer (M12, für den Export an die Kanzlei). */
  kundennummer?: string | null;
  /**
   * Die Lieferantennummer, unter der DIESER KUNDE den Betrieb führt — für die
   * E-Rechnung (ebInterface). Der Bund vergibt sie achtstellig, andere
   * Auftraggeber nach eigenem Muster; sie gilt für alle Rechnungen an ihn.
   */
  lieferantennummer?: string | null;
  contactName?: string;
  contactPhone?: string;
  /** Für den späteren Versand von Handwerksscheinen und Rechnungen. */
  email?: string;
  /** UID-Nummer für Rechnungen an Unternehmen. */
  vatId?: string;
  /**
   * Privatperson oder Unternehmen (Testbericht 30.09.2026, M10) — für
   * Verzugszinsen und Mahnpauschale. Ohne Angabe gilt: wer eine UID hat.
   */
  kundenart?: 'privat' | 'unternehmen' | null;
  /*
    VORGABEN FÜR NEUE RECHNUNGEN AN DIESEN KUNDEN (G-11, Durchsicht
    23.11.2026). Leer heißt „wie der Betrieb“ — siehe `lib/kundenKonditionen.ts`.
  */
  zahlungszielTage?: number | null;
  /** 0 ist eine Angabe: dieser Kunde bekommt keinen Skonto. */
  skontoProzent?: number | null;
  skontoTage?: number | null;
  /** Nachlass in Prozent auf das Netto — für Angebote und Regierechnungen. */
  nachlassProzent?: number | null;
  nachlassBezeichnung?: string | null;
  /**
   * SEINE RECHNUNGEN GEHEN „p. A.“ AN DIESEN ANDEREN KUNDEN (E-B9) — die
   * Hausverwaltung einer Eigentümergemeinschaft, die Erwachsenenvertretung.
   * Empfänger und Schuldner bleibt er selbst.
   */
  zustellungAn?: string | null;
  notes?: string;
  active?: boolean;
  createdAt?: number;
  /** Letzte Änderung — der Stand, auf dem eine Eingabe beruht (E-F14). */
  updatedAt?: number;
}



/**
 * Wie eine Baustelle abgerechnet wird (Testbericht 30.09.2026, M16):
 * nach Aufwand (Regie), zum vereinbarten Festpreis (Pauschal) oder zu den
 * Einheitspreisen des Angebots mit den Mengen nach Aufmaß.
 */
export type Abrechnungsart = 'Regie' | 'Pauschal' | 'Einheitspreis';
export interface Project {
  id: string;
  companyId: string;
  projectNumber: string; // Geschäftsschlüssel, z. B. "2024-001"
  /**
   * Verknüpfter Kunde. Optional, weil Baustellen aus der Zeit vor den
   * Kundenstammdaten keinen haben — sie tragen den Namen weiterhin nur als
   * Text und lassen sich in der Kundenverwaltung nachträglich zuordnen.
   */
  customerId?: string;
  /**
   * Kundenname als Kopie.
   *
   * Bewusst redundant: die Baustellenlisten zeigen den Namen und sollen dafür
   * nicht zusätzlich die Kundensammlung laden müssen. Wird ein Kunde
   * umbenannt, ziehen die verknüpften Baustellen im selben Schreibvorgang
   * nach — sonst liefen Anzeige und Stammdaten auseinander.
   */
  customerName: string;
  /**
   * Rechnungsempfänger, wenn es NICHT der Kunde ist (E-B9): der Vermieter
   * zahlt die Therme, beauftragt und vor Ort ist der Mieter. Vorgabe für neue
   * Rechnungen dieser Baustelle.
   */
  rechnungAn?: string | null;
  address?: string;
  description?: string;
  status: 'Aktiv' | 'Pausiert' | 'Abgeschlossen';
  /**
   * Wie diese Baustelle abgerechnet wird.
   *
   * Steht an der Baustelle und nicht am einzelnen Zeiteintrag: entschieden
   * wird das beim Auftrag, nicht täglich neu. Für den Monteur heißt das
   * NULL zusätzliche Tipparbeit — und ein vergessener Haken kann nicht
   * passieren, weil es keinen gibt.
   *
   * Der Handwerksschein braucht die Angabe: auf einer Regiebaustelle sind die
   * bestätigten Stunden die Rechnungsgrundlage, auf einer Pauschalbaustelle
   * belegt derselbe Schein nur, DASS gearbeitet wurde.
   */
  billingMode?: Abrechnungsart;
  /**
   * Freiwilliger Name der Baustelle („Bad 2. OG“) — steht im Titel vor dem
   * Kunden (Testbericht 30.09.2026, G4). Ohne ihn ist der Titel der Kunde.
   */
  bezeichnung?: string;
  estimatedHours?: number;
  startDate?: string;
  endDate?: string;
  contactName?: string;
  contactPhone?: string;
  assignedEmployees?: string[]; // Array von uids
  /**
   * Verantwortliche Projektleitung — eine oder mehrere. Sie bekommt die
   * Meldungen zu Eilzustellungen dieser Baustelle, weil sie das Material auf
   * dem Weg mitnehmen kann. Ohne Zuordnung gibt es für eine Eilbestellung
   * niemanden zu benachrichtigen; die Oberfläche sagt das dann auch.
   */
  projectManagers?: string[]; // Array von uids
  /**
   * Liegenschaft und Top (M02c, A09) — optional. Die Bezeichnungen setzt die
   * Datenbank (wie `customerName`); so sieht der Monteur sie am Einsatz, ohne
   * die Liegenschaft lesen zu dürfen.
   */
  liegenschaftId?: string | null;
  topId?: string | null;
  liegenschaftBezeichnung?: string | null;
  topBezeichnung?: string | null;
  /** Dringlichkeit aus dem Eingang (A8) — direkt oder über das Angebot; leer = nicht angegeben. */
  dringlichkeit?: EingangDringlichkeit | null;
  /** Wunschtermin des Kunden aus dem Eingang (A8), `JJJJ-MM-TT`. */
  wunschtermin?: string | null;
  createdAt?: number;
  /** Letzte Änderung — der Stand, auf dem eine Eingabe beruht (E-F14). */
  updatedAt?: number;
}

/**
 * materials/{id} — Katalog.
 *
 * Er trägt inzwischen ZWEI Preise, und die Unterscheidung ist der ganze
 * Punkt: der Verkaufspreis geht auf die Rechnung, der Einkaufspreis in die
 * Nachkalkulation. Sein ursprünglicher Zweck bleibt daneben bestehen — dass
 * ein Monteur auf der Baustelle benennen kann, was ihm die Projektleitung
 * bringen soll; die Anforderung selbst trägt weiterhin keinen Preis.
 */
export interface Material {
  id: string;
  companyId: string;
  name: string;
  category?: string;
  stock: number;
  articleNumber?: string;
  unit?: string;
  /**
   * Verkaufspreis netto je Einheit, in Euro.
   *
   * OHNE IHN GEHT MATERIAL NICHT AUF DIE RECHNUNG. Genau das war die Lücke:
   * die Stunden liefen automatisch durch, das Material tippte das Büro von
   * Hand nach — bei einem Installateur schnell die Hälfte der Summe.
   *
   * Der EINKAUFSpreis steht getrennt darunter, mit eigener Schreibgrenze:
   * er ist Margendaten und gehört der Geschäftsführung, während diesen Preis
   * hier die Verwaltung pflegt.
   */
  verkaufspreis?: number;
  /**
   * Die App hat den Verkaufspreis aus Einkauf und Aufschlag gerechnet (M-5):
   * nach einem Preisupdate schlägt sie ihn neu vor. Sonst ist er von Hand
   * gesetzt und bleibt. Den Merker setzt die Datenbank, die Ansicht liest ihn.
   */
  verkaufspreisKalkuliert?: boolean;
  /**
   * Einkaufspreis netto je Einheit, in Euro — was der BETRIEB zahlt.
   *
   * Die andere Hälfte der Rechnung. Der Verkaufspreis darüber bestimmt den
   * Erlös, dieser die Kosten; wer beide verwechselt, bekommt in der
   * Nachkalkulation für jedes Material einen Deckungsbeitrag von null und
   * hält ihn für ein Ergebnis — dieselbe Falle wie beim Stundensatz.
   *
   * ÄNDERN DARF IHN NUR DIE GESCHÄFTSFÜHRUNG, nicht die Verwaltung, die den
   * Katalog sonst pflegt: er ist Margendaten. Die Grenze steht in
   * `app.materialfelder_geschuetzt` und läuft zwischen den FELDERN, nicht
   * zwischen den Rollen. Seit dem 29.09.2026 gilt das auch fürs LESEN
   * (offene Punkte B1): die Datenbank legt das Feld in
   * `material_einkaufspreise` um, die nur die Spitze liest; mit dem Artikel
   * kommt es immer leer zurück. Gelesen wird über `lib/db/kosten.ts`.
   *
   * NICHT GESETZT heisst „nicht hinterlegt", nicht „kostet nichts". Die
   * Nachkalkulation nennt solche Artikel beim Namen, statt sie mit null
   * anzusetzen.
   */
  einkaufspreis?: number;
  /**
   * Der Grosshändler führt den Artikel nicht mehr.
   *
   * GELÖSCHT WIRD ER TROTZDEM NICHT. Ein Löschsatz im DATANORM-Katalog sagt
   * nur, dass es ihn dort nicht mehr gibt — nicht, dass er nie auf einem
   * Handwerksschein oder einer Rechnung stand. Verschwände er, fehlte er
   * rückwirkend in jeder Auswertung. Er bleibt also im Katalog, wird dort
   * gekennzeichnet und für NEUE Erfassungen nicht mehr angeboten.
   *
   * Seit dem 15.11.2026 (M1) setzt ihn auch der Betrieb selbst — statt einen
   * Artikel mit Spuren zu löschen („auslaufen lassen“).
   */
  ausgelaufen?: boolean;
  /**
   * Der Betrieb hat ihn selbst auslaufen lassen. Dann holt ihn der Katalog
   * eines Großhändlers nicht zurück, nur „Wieder aufnehmen“ — die Datenbank
   * setzt den Merker, die Ansicht liest ihn nur.
   */
  ausgelaufenVonHand?: boolean;
  /**
   * Führt der Betrieb den Artikel im Lager (Testbericht 30.09.2026, M30)?
   * Ein Katalogartikel ist es nicht von selbst — nach einem DATANORM-Import
   * stünden sonst zehntausende Artikel im Bestand. Bestand, der bewusst ins
   * Lager kommt (Wareneingang, Inventur, Umlagerung, Retoure), macht ihn zum
   * Lagerartikel; Kommissionsware für eine Anforderung nicht (M6) — sie liegt
   * bei der Anforderung. Abschalten geht nur bei Bestand null.
   */
  lagerartikel?: boolean;
  /** Mindestmenge (M30): darunter gilt der Artikel als knapp. Leer: höchstens 5 frei. */
  mindestmenge?: number | null;
  /** Warengruppe aus DATANORM (M31) — bestimmt einen abweichenden Aufschlag. */
  warengruppe?: string | null;
  /**
   * Bis wohin ein Bestellvorschlag auffüllt (M04b, E14). Leer: bis zur
   * Mindestmenge. Nie darunter — die Datenbank weist es ab.
   */
  sollbestand?: number | null;
  /**
   * In welchen Schritten bestellt wird (M04b): der Vorschlag rundet auf ein
   * Vielfaches auf. Leer: unbekannt — die Preiseinheit des Katalogs ist es
   * nicht, sie ist nur die Preisbasis.
   */
  verpackungseinheit?: number | null;
}

/**
 * materialOrders/{id} — Anforderung oder Retoure.
 *
 * Eine „Bestellung" ist hier eine interne Anforderung des Monteurs an die
 * Projektleitung, keine Bestellung beim Lieferanten und kein Rechnungsposten.
 */
/**
 * Material, das das Büro selbst auf die Einkaufsliste setzt — etwa um das
 * Lager aufzufüllen. Keine Anforderung: niemand wartet darauf, und „geliefert"
 * heisst, es liegt im Lager.
 */
export interface EinkaufPosten {
  id: string;
  companyId: string;
  supplierId?: string | null;
  /** Katalogartikel; ohne ihn steht nur der Name da. */
  materialId?: string | null;
  materialName: string;
  menge: number;
  einheit?: string | null;
  notiz?: string | null;
  angelegtVonUid?: string | null;
  angelegtVonName?: string | null;
  bestelltAm?: number | null;
  /** Der Beleg, mit dem bestellt wurde (M-9) — leer, wenn ohne einen bestellt wurde. */
  bestellungId?: string | null;
  geliefertAm?: number | null;
  /** Erwarteter Liefertermin ('YYYY-MM-DD') — nur an bestellten Posten. */
  liefertermin?: string | null;
  /** Die Lieferschein-Nr. (M4). */
  lieferschein?: string | null;
  /** Zuletzt stornierte Bestellung (M4): wann und warum. */
  bestellungStorniertAm?: number | null;
  bestellungStornoGrund?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/**
 * Eine Bewegung im Lager (Testbericht 30.09.2026, M28): jede Änderung des
 * Bestands, mit Art, Menge (Vorzeichen), Bestand danach und Beleg.
 */
export interface Lagerbewegung {
  id: string;
  companyId: string;
  materialId: string;
  /**
   * `einladen_zurueck`: „eingeladen“ in der Rüstliste am selben Tag zurückgenommen (Runde 3, G15).
   * `umlagerung`: von einem Lagerort an einen anderen (M04a) — je Ort eine Zeile.
   */
  art: 'anfangsbestand' | 'eingang' | 'entnahme' | 'retoure' | 'inventur' | 'zugang' | 'abgang' | 'einladen_zurueck'
    | 'umlagerung';
  menge: number;
  bestandNachher: number;
  grund?: string | null;
  lieferant?: string | null;
  lieferschein?: string | null;
  bezug?: string | null;
  materialOrderId?: string | null;
  erfasstVon?: string | null;
  erfasstVonName?: string | null;
  /** Der Ort, dessen Bestand die Zeile ändert (M04a); leer = Hauptlager. */
  lagerortId?: string | null;
  /** Bei einer Umlagerung der andere Ort; leer = Hauptlager. */
  gegenortId?: string | null;
  /** Vorgangskennung des Befehls — verbindet die beiden Zeilen einer Umlagerung. */
  vorgang?: string | null;
  createdAt?: number;
}

/**
 * Ein Fahrzeug des Betriebs (M04a) — gemeinsame Kennung für das
 * Fahrzeuglager (E10), Fristen (W06) und Fahrtenbuch (W07).
 */
export interface Fahrzeug {
  id: string;
  companyId: string;
  kennzeichen: string;
  bezeichnung?: string | null;
  /** Wer es gewöhnlich fährt — optional; daraus kommen „Mein Fahrzeug“ und Vorschläge. */
  standardfahrerUid?: string | null;
  /**
   * Wer es sonst noch fährt (M-7) — mit denselben Rechten am Bestand.
   * Leer (`undefined`), solange die Datenbank die Liste noch nicht kennt.
   */
  weitereFahrer?: string[];
  aktiv: boolean;
  angelegtAm?: number;
  geaendertAm?: number;
}

/**
 * Ein Lagerort (M04a). Das Hauptlager gibt es immer — sein Bestand ist
 * `Material.stock`; weitere Lager und Fahrzeuglager führen ihren Bestand in
 * `Lagerbestand`.
 */
export interface Lagerort {
  id: string;
  companyId: string;
  art: 'haupt' | 'lager' | 'fahrzeug';
  bezeichnung: string;
  anschrift?: string | null;
  fahrzeugId?: string | null;
  aktiv: boolean;
  angelegtAm?: number;
}

/** Bestand eines Artikels an einem weiteren Lagerort (M04a). */
export interface Lagerbestand {
  lagerortId: string;
  materialId: string;
  companyId: string;
  menge: number;
  /** Steigt mit jeder Änderung der Menge. */
  revision: number;
  geaendertAm?: number;
}

/**
 * Eine Umstellung der Anmeldung zwischen E-Mail und Benutzername
 * (02.10.2026) — wer, wann, wohin, warum. Ohne Adressen.
 */
export interface KontoUmstellung {
  id: string;
  userId: string;
  nach: 'mail' | 'benutzername';
  grund?: string | null;
  /** Leer, wenn die Person, die umgestellt hat, gelöscht wurde (K9). */
  durch: string | null;
  durchName?: string | null;
  am: number;
}

/**
 * Eine Abfrage der Kunden-UID bei VIES — der Nachweis, wie VIES geantwortet
 * hat. Name und Anschrift stehen so da, wie VIES sie liefert; manche Staaten
 * geben sie nicht heraus. Die Abfrage-ID gibt es nur, wenn die eigene UID in
 * den Firmendaten steht und VIES sie anerkennt (`eigeneUid`).
 */
export interface UidPruefung {
  id: string;
  customerId: string;
  uid: string;
  gueltig: boolean;
  name?: string | null;
  adresse?: string | null;
  abfrageId?: string | null;
  eigeneUid?: string | null;
  /** Warum VIES keine Abfrage-ID vergeben hat (seit Runde 3, G21). */
  ohneIdGrund?: string | null;
  /** Zeitpunkt laut VIES. */
  abgefragtAm: number;
  durch: string;
  durchName?: string | null;
  am: number;
}

/** Das Kalender-Abo einer Person — der Link selbst steht nirgends. */
/** Das eigene Abo oder der ganze Einsatzplan (Plan 10.4, PR B) — zwei getrennte Links. */
export type KalenderAboArt = 'eigen' | 'gesamt';

export interface KalenderAbo {
  angelegtAm: number;
  zuletztAbgerufen?: number | null;
}

/**
 * Ein Eintrag im Fehlerprotokoll — ein Absturz, ein unbehandelter Fehler oder
 * ein von Hand gemeldetes Problem. Ohne Inhaltsdaten; nur `beschreibung` ist
 * frei getippt.
 */
export interface FehlerEintrag {
  id: string;
  companyId: string;
  userId?: string | null;
  art: 'absturz' | 'fehler' | 'meldung';
  nachricht?: string | null;
  stapel?: string | null;
  pfad?: string | null;
  fassung?: string | null;
  geraet?: string | null;
  beschreibung?: string | null;
  createdAt?: number;
}

/**
 * Ein Eintrag im Protokoll „abholbereit trotz Fehlbestand“ — die Zahlen im
 * Augenblick der Übersteuerung. `am` ist ein ISO-Zeitpunkt.
 */
export interface LagerUebersteuerung {
  am: string;
  von: string | null;
  name: string | null;
  bestand: number;
  zugesagt: number;
  frei: number;
  angefordert: number;
  einheit: string;
}

export interface MaterialOrder {
  id: string;
  companyId: string;
  /**
   * Der Katalogartikel — `null` bei einer frei getippten Anforderung („nicht
   * im Katalog"). Lager und Einkaufsliste suchen dann über den Namen
   * (`app.katalogeintrag`) und ziehen nichts ab, was sie nicht finden.
   */
  materialId: string | null;
  materialName: string;
  quantity: number;
  note?: string;
  projectNumber?: string;
  status: 'Offen' | 'In Bearbeitung' | 'Abholbereit' | 'Erledigt';
  /**
   * Eilzustellung: die Projektleitung der Baustelle wird sofort verständigt
   * und noch einmal, sobald das Material abholbereit ist — sie fährt ohnehin
   * hin und kann es mitnehmen. Setzt eine gewählte Baustelle voraus, denn
   * ohne sie gibt es keine zuständige Projektleitung.
   */
  isUrgent?: boolean;
  transactionType: 'order' | 'return';
  condition?: string; // nur Retoure
  /** Wem die Anforderung gehört — bei einer Retoure, wer das Material zurückgebracht hat. */
  userId: string; // uid
  userName?: string;
  /** Wer sie erfasst hat (seit 24.10.2026); setzt nur die Datenbank aus der Anmeldung. Ältere ohne. */
  erfasstVon?: string | null;
  erfasstVonName?: string | null;
  processed?: boolean; // Lagerabzug-Guard
  isBilled?: boolean;
  invoiceNumber?: string;
  source?: EntrySource;
  /**
   * Woher das Material kommt: `lager` aus dem Regal, `einkauf` über die
   * Einkaufsliste beim Grosshändler. Fehlt, solange niemand nachgesehen hat.
   */
  /** Woher die abgeholte Ware kam (C7, E89): aus dem Lager abgebucht oder beim Händler mitgenommen. */
  abgeholtHerkunft?: 'lager' | 'haendler' | null;
  beschaffung?: 'lager' | 'einkauf' | null;
  /** Bei welchem Grosshändler eingekauft wird. */
  supplierId?: string | null;
  /** Wann die Einkaufsliste mit dieser Zeile hinausging. */
  bestelltAm?: number | null;
  /** Der Beleg, mit dem bestellt wurde (M-9) — leer, wenn ohne einen bestellt wurde. */
  bestellungId?: string | null;
  /** Wann die Ware eingetroffen ist — ab da liegt sie im Lager. */
  geliefertAm?: number | null;
  /** Bis wann das Material gebraucht wird ('YYYY-MM-DD') — freiwillig, vom Besteller im Korb (D1-C3). */
  gebrauchtBis?: string | null;
  /** Erwarteter Liefertermin ('YYYY-MM-DD') — nur an bestellten Zeilen, vom Lager gesetzt. */
  liefertermin?: string | null;
  /**
   * Kommissionsware (M6): geliefert, ohne in den Bestand zu gehen — der
   * Artikel wird nicht im Lager geführt. Setzt nur die Datenbank.
   */
  kommission?: boolean;
  /** Die Lieferschein-Nr. der Lieferung von der Einkaufsliste (M4). */
  lieferschein?: string | null;
  /**
   * Die Einheit der Menge (M8): beim Katalogartikel aus dem Artikel (setzt
   * die Datenbank), bei der freien Zeile vom Besteller. Ältere Zeilen: leer.
   */
  einheit?: string | null;
  /** Zuletzt stornierte Bestellung (M4): wann und warum — danach wieder „zu bestellen“. */
  bestellungStorniertAm?: number | null;
  bestellungStornoGrund?: string | null;
  /**
   * Retoure (M7): wann das Lager sie angenommen und gutgeschrieben hat. Eine
   * Retoure mit `processed = false` wartet auf die Annahme.
   */
  angenommenAm?: number | null;
  /** Retoure (M7): was gemeldet war, wenn das Lager weniger angenommen hat. */
  gemeldeteMenge?: number | null;
  /** Seit wann abholbereit — setzt nur die Datenbank. */
  abholbereitSeit?: number | null;
  /** Wann „Erledigt“ — setzt nur die Datenbank (seit 24.10.2026). */
  erledigtAm?: number | null;
  /**
   * Abholbereit trotz Fehlbestand (Runde 7, R7-M2) — je bewusster
   * Übersteuerung ein Eintrag. Schreibt nur die Datenbank.
   */
  lagerUebersteuert?: LagerUebersteuerung[];
  /**
   * Weiterer Lagerort der Ware (M04a): wohin die Einkaufsliste sie geliefert
   * hat bzw. woraus sie abgeholt wurde, bei einer Retoure wohin sie
   * zurückging. Leer = Hauptlager. Setzt nur die Datenbank.
   */
  lagerortId?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/**
 * Eine Position der Ruestliste — ein Artikel, den der Monteur mitnehmen soll.
 */
export interface RuestPosition {
  /**
   * Stabil ueber Umsortieren und Umbenennen hinweg.
   *
   * An dieser Kennung haengt der Haken „eingeladen". Waere sie die
   * Listenposition, ruecke der Haken mit, sobald der Planer eine Zeile
   * einfuegt — und der Monteur laedt die falsche Kiste ein.
   */
  id: string;
  /** Katalogartikel, wenn es einer ist. Freie Zeilen tragen keinen. */
  materialId?: string;
  name: string;
  menge: number;
  einheit?: string;
  /**
   * Wie viel davon über verknüpfte Anforderungen kommt (Runde 6, M5) — liest
   * nur die Datenbank (`ruest_angefordert`). Diesen Teil reserviert und bucht
   * die Anforderung; die Liste nur den Rest aus dem Regal.
   */
  angefordert?: number;
  /**
   * Nur beim Speichern: die Anforderung über die Fehlmenge, die im selben
   * Zug angelegt und mit der Position verknüpft wird (M5).
   */
  anfordern?: {
    menge: number;
    userId: string;
    userName: string;
    note: string;
    /**
     * Was das Formular für diese Position als schon angefordert kannte. Kam
     * seither etwas dazu — der erste Anlauf, eine zweite Person —, zieht die
     * Datenbank es ab (Prüfung 24.12.2026).
     */
    schon: number;
  };
}

/**
 * einsatzMaterial/{companyId}_{date}_{projectNumber} — die Ruestliste.
 *
 * WAS SIE IST UND WAS NICHT. Sie sagt „nimm das mit", nicht „das muss
 * besorgt werden". Das Zweite gibt es schon als Materialanforderung
 * (`MaterialOrder`), und die beiden zu vermischen waere teuer: die
 * Verwaltung bekaeme eine Arbeitsliste voller Dinge, die im Regal stehen,
 * und der Lagerstand wuerde zweimal abgezogen — einmal beim Erledigen der
 * Anforderung, einmal wenn der Monteur das Material tatsaechlich mitnimmt.
 * Eine Ruestliste bewegt den Bestand deshalb NICHT.
 *
 * WARUM EIN EIGENES DOKUMENT UND NICHT EIN FELD AM EINSATZ. `assignments`
 * traegt EINE ZEILE JE MITARBEITER. Material am Einsatz hiesse: vier
 * Monteure, vier Kopien derselben Liste — und ein Haken, von dem niemand
 * sagen kann, fuer wen er gilt. Material gehoert zum Paar aus TAG und
 * BAUSTELLE, nicht zur Person. Die Kiste steht einmal im Bus.
 *
 * DIE KENNUNG IST BERECHENBAR, damit die Startseite je Einsatz genau ein
 * Dokument liest, ohne Abfrage. Sie ist aber KEINE Sicherheitsgrenze: die
 * liegt wie ueberall am Feld `companyId`.
 */
export interface EinsatzMaterial {
  id: string;
  companyId: string;
  date: string; // 'YYYY-MM-DD'
  projectNumber: string;
  /**
   * Wer an diesem Tag auf dieser Baustelle eingeteilt ist.
   *
   * Steht hier doppelt (die Wahrheit steht in `assignments`), und zwar aus
   * einem Grund: nur so kann die Sicherheitsregel „darf dieser Monteur
   * abhaken?" ohne einen Nachschlag beantworten. Die Kennungen der Einsaetze
   * sind zufaellig, eine Regel kaeme mit `get()` gar nicht an sie heran.
   * Gepflegt wird das Feld beim Speichern der Einteilung UND beim Speichern
   * der Liste.
   */
  uids: string[];
  positionen: RuestPosition[];
  /**
   * Was schon im Bus ist: Positions-Kennung -> wer und wann.
   *
   * EIGENES FELD, NICHT EIN HAKEN IN DER POSITION. Nur so laesst sich in
   * den Regeln die Grenze ziehen: der Monteur darf `geladen` schreiben und
   * sonst nichts. Laege der Haken innerhalb von `positionen`, koennte keine
   * Regel „Haken gesetzt" von „ganze Liste ueberschrieben" unterscheiden.
   *
   * Die Zeit kommt vom Geraet, nicht vom Server. Sie ist eine Anzeige
   * („eingeladen von Max, 06:12"), keine Grundlage fuer eine Entscheidung —
   * und ein Serverzeitstempel ist in einer verschachtelten Karte nicht zu
   * haben, ohne die Regel aufzuweichen.
   */
  geladen?: Record<string, {
    von: string;
    am: number;
    /** Vom Lager abgebucht beim Einladen (Nachtest 01.10.2026) — Menge und Artikel. */
    gebucht?: number;
    material?: string;
    /** Aus welchem Fahrzeug abgebucht wurde (M04a); fehlt = Hauptlager. */
    ort?: string;
  }>;
  updatedAt?: number;
  updatedBy?: string;
}

/** timeEntries/{id} — Zeiterfassung. */
export interface TimeEntry {
  id: string;
  companyId: string;
  date: string; // 'YYYY-MM-DD'
  /**
   * `Zeitausgleich`: zählt null Stunden Ist; das Soll bleibt. Damit sinkt
   * das Zeitguthaben um genau die Zeit, die jemand frei nimmt. Ohne Von/Bis
   * gilt er für den ganzen Tag, mit Von/Bis für diese Stunden.
   */
  status: TagesStatus;
  startTime?: string; // 'HH:MM'
  endTime?: string; // 'HH:MM'
  breakDuration?: number; // Minuten
  travelTime?: number; // Minuten (Wegzeit)
  /**
   * Zählt die Wegzeit dieser Buchung im Zeitkonto als Arbeitszeit? Setzt die
   * Datenbank aus der Einstellung des Betriebs am Tag der Buchung (Z-14).
   */
  wegzeitZaehlt?: boolean;
  /** Direkt gesetzte Stunden (v. a. Sprach-Einträge). Greift nur, wenn keine
   * Zeitspanne (start+end) gesetzt ist — siehe calcWorkMin. */
  hours?: number;
  /**
   * Nachtarbeit. SEIT 06.10.2026 (Runde 3, M4) setzt die Datenbank das
   * Kennzeichen aus Von und Bis und der Nachtzeit des Betriebs; nur ohne
   * Von/Bis gilt noch der Haken. Gezählt wird mit `nachtArbeitMin`.
   */
  isNightWork?: boolean;
  /**
   * Bewusst NICHT als Nachtarbeit gezählt — mit diesem Grund (Runde 3, M4).
   * Leer heisst: die Stunden in der Nachtzeit zählen von selbst.
   */
  nachtAbgewaehlt?: string | null;
  /** Notdienst / Störungseinsatz außerhalb der regulären Zeit. */
  isEmergency?: boolean;
  customerName?: string;
  projectNumber?: string;
  helperName?: string;
  vehiclePlate?: string;
  comment?: string;
  isHelper?: boolean;
  /**
   * Der Satz aus der Einstufung der Person am Tag der Buchung — gesetzt von
   * der Datenbank, nie von der Maske (4.1). Leer bei Buchungen von vor der
   * Einstufung: sie zählen wie bisher. Siehe `satzklasse`.
   */
  satz?: Satzklasse | null;
  /**
   * Nur beim Lehrling: zählt diese Buchung ins Projekt-Budget? Den Stand vom
   * Tag setzt die Datenbank (Entscheidung 03.10.2026). Leer heisst: zählt.
   */
  insBudget?: boolean | null;
  userId: string; // uid
  userName?: string;
  source?: EntrySource;
  isBilled?: boolean;
  invoiceNumber?: string;
  createdAt?: number;
  /** Setzt die Datenbank bei jeder Änderung — auch einer, die nur freie Angaben betrifft (M06b). */
  updatedAt?: number;
  lastEditedBy?: string;
  lastEditedByUid?: string;
  /**
   * Wer die Buchung angelegt hat — gesetzt von der Datenbank, nie von der
   * Maske (Runde 3, M2). Daran hängt, ob eine Buchung „vom Büro gebucht“ ist.
   * Leer bei älteren Buchungen, deren Anleger nicht eindeutig war.
   */
  angelegtVon?: string | null;
  /**
   * Nur beim Berufsschultag: die Unterrichtszeit in Minuten (Runde 3, M1).
   * Sie zählt in der Prüfung der Arbeitszeitgrenzen statt des Tagessolls;
   * leer heisst Tagessoll. Das Zeitkonto rechnet weiter mit dem Tagessoll.
   */
  unterrichtMin?: number | null;
  /**
   * Nur beim Berufsschultag: die Wegzeit zwischen Schule und Betrieb in
   * Minuten (A9, 24.10.2026). Sie zählt in der Tagesgrenze für Jugendliche
   * mit (§ 11 Abs 7 KJBG), nicht in der Woche und nicht im Zeitkonto.
   */
  wegzeitMin?: number | null;
  /**
   * Aus welchem genehmigten Urlaubsantrag dieser Eintrag entstanden ist.
   *
   * Nur bei `status === 'Urlaub'` gesetzt und nur bei Einträgen, die die
   * Genehmigung automatisch angelegt hat. Wird ein Urlaub nachträglich
   * storniert, sind daran genau die Tage zu finden, die wieder verschwinden
   * müssen — ohne dass ein von Hand gebuchter Urlaubstag mit gelöscht wird.
   */
  vacationId?: string;
  /** Aus welcher Krankmeldung dieser Eintrag entstanden ist — wie `vacationId`. */
  krankmeldungId?: string;
  /** Aus welchem bestätigten Sonderurlaub dieser Eintrag entstanden ist — wie `vacationId`. */
  freistellungId?: string;
  /**
   * DIE FREIEN ZEITFELDER BEIM SCHREIBEN (M06b) — nur Durchgang: die Maske
   * schickt die Werte mit der Buchung, der Auslöser prüft und schreibt sie in
   * `zeitbuchung_feldwerte`. Gelesen ist die Spalte immer leer. `null` als
   * Wert heißt „entfernen“; ein Feld, das fehlt, bleibt, wie es ist.
   */
  zeitfelder?: { fassung: number; werte: Record<string, ZeitfeldWert | null> } | null;
  /**
   * Die Fassung der freien Zeitfelder beim Eintreffen der Buchung — setzt die
   * Datenbank. Danach rechnet sich, was fehlt oder nachzupflegen ist.
   */
  zeitfeldFassung?: number | null;
}

/** Ein freies Zeitfeld des Betriebs (M06b, N01) — `zeitfeld_definitionen`. */
export interface ZeitfeldDefinition {
  id: string;
  companyId: string;
  name: string;
  typ: ZeitfeldTyp;
  regeln: ZeitfeldRegeln;
  giltStaende: string[];
  giltRollen: Role[];
  pflicht: ZeitfeldPflicht;
  reihenfolge: number;
  aktiv: boolean;
  /** Nach einem Typwechsel das neue Feld; dieses ist dann beendet. */
  ersetztDurch?: string | null;
  angelegtAm?: number;
  geaendertAm?: number;
  geaendertVonUid?: string | null;
  geaendertVonName?: string | null;
}

/** Eine veröffentlichte Fassung der freien Zeitfelder — `zeitfeld_fassungen`. */
export interface ZeitfeldFassung {
  id: string;
  companyId: string;
  nummer: number;
  veroeffentlichtAm?: number;
  /** Schnappschuss der Regeln je Feld-Kennung (ohne Namen und Reihenfolge). */
  felder: Record<string, ZeitfeldRegel>;
  anlass?: string | null;
  vonUid?: string | null;
  vonName?: string | null;
}

/** Ein Wert eines freien Zeitfelds an einer Buchung — `zeitbuchung_feldwerte`. */
export interface Zeitfeldwert {
  id: string;
  companyId: string;
  eintragId: string;
  feldId: string;
  userId: string;
  datum: string;
  typ: ZeitfeldTyp;
  wert: ZeitfeldWert;
  /** Unter welcher Fassung er erfasst wurde. */
  fassung: number;
  geaendertAm?: number;
}

/**
 * `Berufsschule` (4.1): erfüllt das Tagessoll wie ein Urlaubstag, ist nicht
 * verrechenbar und nur bei Lehrlingen möglich; eingetragen über
 * `berufsschule_speichern`, auch als Zeitraum (Blocklehrgang).
 */
export type TagesStatus =
  | 'Anwesend' | 'Krank' | 'Urlaub' | 'Zeitausgleich' | 'Berufsschule'
  /** Sonderurlaub, Pflegefreistellung, unbezahlter Urlaub (Plan 10.3) — nur über `freistellungen`. */
  | 'Dienstverhinderung' | 'Pflegefreistellung' | 'Unbezahlt';

/**
 * vacations/{id} — ein Urlaubsantrag.
 *
 * WARUM EIGENE SAMMLUNG UND NICHT NUR EIN TAGESSTATUS. „Urlaub" gab es schon
 * als Status eines Zeiteintrags, und damit konnte sich jeder seinen Urlaub
 * selbst eintragen — genehmigt war er deshalb nicht. Es fehlte das, worum es
 * beim Urlaub eigentlich geht: ein Antrag, eine Entscheidung darüber, und für
 * beide Seiten die Gewissheit, woran man ist.
 *
 * Der Zeiteintrag bleibt trotzdem die Grundlage der Stundenrechnung. Er wird
 * bei der Genehmigung erzeugt — siehe `vacationId` oben. Damit rechnen Saldo,
 * Monatsbilanz und Auswertung unverändert weiter, und ein genehmigter
 * Urlaubstag taucht nicht als „Zeit fehlt" auf der Startseite auf.
 */
/** Eine Kürzung eines genehmigten Antrags, wie sie am Antrag steht (`vacations.aenderungen`). */
export interface UrlaubAenderung {
  art: 'gekuerzt';
  /** Zeitpunkt als ISO-Text — so legt ihn die Datenbank in die Liste. */
  am: string;
  /** Wer gekürzt hat. */
  von?: string;
  grund?: string;
  vorher?: { von: string; bis: string; tage?: number };
  /** Die Zeiträume danach — mehr als einer, wenn ein Tag mitten im Urlaub gestrichen wurde. */
  nachher?: { von: string; bis: string }[];
  gestrichen?: string[];
  /** Wie viele Tage aus dem Zeitkonto gingen. */
  entfernt?: number;
  /** Bei einem abgeteilten Antrag: die Kennung des ursprünglichen. */
  aus?: string;
}

export interface Vacation {
  id: string;
  companyId: string;
  userId: string; // uid des Antragstellers
  /** Name als Kopie — die Genehmigungsliste soll nicht alle Nutzer laden. */
  userName: string;
  von: string; // 'YYYY-MM-DD'
  bis: string; // 'YYYY-MM-DD', einschließlich
  /**
   * Arbeitstage im Zeitraum, zum Zeitpunkt des Antrags gerechnet.
   *
   * Als Kopie festgehalten, nicht bei jeder Anzeige neu ermittelt: ändert
   * jemand später die Arbeitstage eines Mitarbeiters, soll ein bereits
   * genehmigter Urlaub nicht rückwirkend anders lang werden.
   */
  tage: number;
  status: 'Beantragt' | 'Genehmigt' | 'Abgelehnt' | 'Storniert';
  /** Anmerkung des Antragstellers. */
  notiz?: string;
  entschiedenVonUid?: string;
  entschiedenVonName?: string;
  entschiedenAm?: number;
  /**
   * Wann genehmigt wurde — bleibt, wenn eine Rücknahme danach die
   * Entscheidung überschreibt (17 G, 12.10.2026).
   */
  genehmigtAm?: number | null;
  /** Wer genehmigt hat — bleibt wie `genehmigtAm` nach einer Rücknahme stehen (Stand 18, G2). */
  genehmigtVonUid?: string | null;
  genehmigtVonName?: string | null;
  /**
   * Urlaubstage, die wegen einer Erkrankung von mehr als drei Kalendertagen
   * nicht angerechnet werden (§ 5 UrlG) — je Tag, mit Anteil und Zeitpunkt.
   * Schreibt nur die Datenbank (`krankmeldung_speichern`).
   */
  krankTage?: Array<{ tag: string; anteil: number; am?: string }>;
  /**
   * Keine Spalte: die gebuchten Tage je Abschnitt, wo ein genehmigter Urlaub
   * über den Beginn eines Urlaubsjahres reicht. Hängt
   * `mitGebuchtenTeilen` beim Laden an; die Verteilung rechnet damit.
   */
  gebucht?: Array<{ von: string; tage: number }>;
  /**
   * Was nach der Genehmigung geändert wurde (Z1): je Kürzung wann, von wem,
   * warum, Zeitraum vorher und nachher. Schreibt nur die Datenbank
   * (`urlaub_kuerzen`).
   */
  aenderungen?: UrlaubAenderung[];
  /**
   * Begründung bei Ablehnung oder Storno.
   *
   * Pflicht in der Oberfläche: eine Ablehnung ohne Grund ist für den, der sie
   * bekommt, nicht von Willkür zu unterscheiden.
   */
  grund?: string;
  createdAt?: number;
  /**
   * Urlaub oder Zeitausgleich. Fehlt das Feld (ältere Anträge), ist es Urlaub.
   *
   * Nur Urlaub zählt gegen den Urlaubsanspruch; Zeitausgleich geht vom
   * Zeitguthaben ab.
   */
  art?: 'Urlaub' | 'Zeitausgleich';
  /** Stundenweiser Zeitausgleich an einem Tag: 'HH:MM'. */
  zaVon?: string | null;
  zaBis?: string | null;
  /** Wie viele Stunden der Zeitausgleich kostet. */
  zaStunden?: number | null;
  /** Das Zeitguthaben in Stunden, wie es der Antragsteller beim Antrag sah. */
  saldoBeiAntrag?: number | null;
  /** Gesetzt, wenn der Urlaub aus einem Betriebsurlaub stammt. */
  betriebsurlaubId?: string | null;
}

/**
 * krankmeldungen/{id} — ohne Genehmigung, mit den Krank-Tagen im Zeitkonto.
 *
 * Lesen dürfen nur die Person selbst und das Büro (Art. 9 DSGVO). Eine
 * Diagnose gehört nicht hinein.
 */
export interface Krankmeldung {
  id: string;
  companyId: string;
  userId: string;
  userName: string;
  von: string;
  bis: string;
  notiz?: string | null;
  gemeldetVonUid?: string | null;
  gemeldetVonName?: string | null;
  createdAt?: number;
}

/**
 * urlaubsanspruch_anpassungen/{id} — mehr oder weniger Urlaub in EINEM
 * Urlaubsjahr, mit Grund (Elternkarenz, Präsenzdienst, unbezahlter Urlaub).
 * Entfernt wird mit Grund; die Zeile bleibt.
 */
export interface UrlaubsanspruchAnpassung {
  id: string;
  companyId: string;
  userId: string;
  /** Benannt nach dem Kalenderjahr, in dem das Urlaubsjahr beginnt. */
  urlaubsjahr: number;
  /** Negativ = weniger Anspruch. */
  tage: number;
  grund: string;
  angelegtVonName?: string | null;
  entferntAm?: number | null;
  entferntVonName?: string | null;
  entferntGrund?: string | null;
  createdAt?: number;
}

/**
 * urlaub_hinweise/{id} — ein Hinweis vor der Verjährung (Z-12): je Person und
 * Urlaubsjahr, von der App erteilt oder nachgetragen. Der Nachweis des
 * Betriebs; ohne rechtzeitigen Hinweis verjährt der Urlaub nicht.
 */
export interface UrlaubHinweis {
  id: string;
  companyId: string;
  userId: string;
  /** Aus welchem Urlaubsjahr die Tage stammen. */
  urlaubsjahr: number;
  /** `jahr-2027`: zu Beginn des Urlaubsjahres 2027; `vorlauf`: vor dem Verjährungstag; `ausserhalb`: nachgetragen. */
  anlass: string;
  /** Was der Hinweis nannte. */
  tage: number;
  /** Was davon noch offen ist — jede Nacht nachgeführt. */
  offen: number;
  /** Der letzte Tag, an dem der Urlaub noch genommen werden kann. */
  verjaehrtAm: string;
  erteiltAm: string;
  /** War er beim Erteilen früh genug? Steht fest, auch wenn der Betrieb den Vorlauf später ändert. */
  rechtzeitig: boolean;
  gelesenAm?: number | null;
  vermerk?: string | null;
  erteiltVonUid?: string | null;
  erteiltVonName?: string | null;
  entferntAm?: number | null;
  entferntVonUid?: string | null;
  entferntVonName?: string | null;
  entferntGrund?: string | null;
  am?: number;
}

/**
 * freistellungen/{id} — Sonderurlaub (Dienstverhinderung), Pflegefreistellung
 * oder unbezahlter Urlaub (Plan 10.3). Lesen: die Person und das Büro.
 */
export interface Freistellung {
  id: string;
  companyId: string;
  userId: string;
  userName: string;
  art: 'dienstverhinderung' | 'pflegefreistellung' | 'unbezahlt';
  anlass?: string | null;
  ereignisDatum?: string | null;
  von: string;
  bis: string;
  zeitVon?: string | null;
  zeitBis?: string | null;
  kindUnter12?: boolean;
  zusatzwoche?: boolean;
  notiz?: string | null;
  /** Name eines eigenen Anlasses beim Eintragen (Z-9) — gilt auch, wenn der Betrieb ihn später umbenennt. */
  anlassName?: string | null;
  /** Vom Büro für die Person eingetragen (Z-9); wer es war, steht in `bestaetigtVonName`. */
  vomBuero?: boolean;
  status: 'Beantragt' | 'Bestätigt' | 'Abgelehnt' | 'Storniert';
  /** Nur bis zur Entscheidung. */
  nachweisPfad?: string | null;
  nachweisGeprueftVonName?: string | null;
  nachweisGeprueftAm?: number | null;
  teilungFreigegeben?: boolean;
  /** Gutgeschriebene Minuten — gesetzt beim Bestätigen. */
  minuten?: number | null;
  /**
   * Sonderurlaub über dem Kontingent des Anlasses (Runde 3, G17): die
   * Tage darüber als Urlaub gebucht oder mit Grund als Sonderurlaub bestätigt.
   */
  ueberKontingent?: 'urlaub' | 'sonderurlaub' | null;
  ueberTage?: number | null;
  ueberGrund?: string | null;
  /** Der Urlaubsantrag, der die Tage darüber trägt. */
  ueberUrlaubId?: string | null;
  /** Arztbesuch (E35): warum die angerechnete Zeit vom Vorschlag abweicht. */
  anrechnungGrund?: string | null;
  /** Arztbesuch abgelehnt: als Zeitausgleich gebucht oder ohne Buchung. */
  ablehnungFolge?: 'zeitausgleich' | 'keine' | null;
  /** Der Zeitausgleich, der einen abgelehnten Arztbesuch trägt. */
  ablehnungZaId?: string | null;
  entschiedenVonName?: string | null;
  entschiedenAm?: number | null;
  /** Wann bestätigt wurde — bleibt nach einer Rücknahme (17 G). */
  bestaetigtAm?: number | null;
  /** Wer bestätigt hat — bleibt ebenso (Stand 18, G2). */
  bestaetigtVonUid?: string | null;
  bestaetigtVonName?: string | null;
  grund?: string | null;
  createdAt?: number;
}

/** betriebsurlaube/{id} — der Betrieb hat zu. */
export interface Betriebsurlaub {
  id: string;
  companyId: string;
  von: string;
  bis: string;
  bezeichnung: string;
  /** Wurde der Zeitraum allen aktiven Mitarbeitern als Urlaub gebucht? */
  urlaubAbbuchen: boolean;
  /** Wer in diesem Zeitraum arbeitet: kein Urlaub gebucht, in der Planung verfügbar. */
  ausgenommen?: string[];
  angelegtVonName?: string | null;
  createdAt?: number;
}

/** assignments/{id} — Einsatzplanung: ein Dokument pro (Datum × Projekt × Mitarbeiter). */
export interface Assignment {
  id: string;
  companyId: string;
  date: string; // 'YYYY-MM-DD'
  projectNumber: string;
  userId: string; // uid
  userName?: string;
  asHelper?: boolean;
  comment?: string;
  /**
   * Optional die Uhrzeit des Einsatzes, 'HH:MM' (Testbericht 30.09.2026,
   * M34). Ohne Angabe gilt der ganze Tag.
   */
  zeitVon?: string | null;
  zeitBis?: string | null;
  createdBy?: string;
  createdAt?: number;
}

/** Die Arten eines Termins (Plan 10.4) — „Lieferung" ist das Aviso des Großhändlers. */
export const TERMIN_ARTEN = [
  'Kundentermin',
  'Besichtigung',
  'Baustellenbesprechung',
  'Abnahme',
  'Lieferung',
  'Behörde',
  'Sonstiges',
] as const;
export type TerminArt = (typeof TERMIN_ARTEN)[number];

/**
 * termine/{id} — ein Termin, der kein Einsatz ist (Plan 10.4). Er bucht
 * nichts. Er hängt an einer Baustelle ODER an einem Kunden (Besichtigung vor
 * der Baustelle).
 */
export interface Termin {
  id: string;
  companyId: string;
  art: TerminArt;
  datum: string; // 'YYYY-MM-DD'
  /** 'HH:MM'; beim Aviso das Zeitfenster. Ohne Angabe: irgendwann am Tag. */
  zeitVon?: string | null;
  zeitBis?: string | null;
  projectNumber?: string | null;
  customerId?: string | null;
  teilnehmer: string[];
  /** Name und Adresse von Baustelle bzw. Kunde — gesetzt von der Datenbank. */
  ortName?: string | null;
  ortAdresse?: string | null;
  notiz?: string | null;
  angelegtVonUid?: string | null;
  angelegtVonName?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/** Woher ein Eingang kam (M02b, A11). */
export const EINGANG_QUELLEN = ['telefon', 'email', 'hausverwaltung', 'versicherung', 'persoenlich', 'sonstige'] as const;
export type EingangQuelle = (typeof EINGANG_QUELLEN)[number];
export const EINGANG_DRINGLICHKEITEN = ['normal', 'dringend', 'notfall'] as const;
export type EingangDringlichkeit = (typeof EINGANG_DRINGLICHKEITEN)[number];
/** Offen, bis er Baustelle oder Angebot wird („übernommen“) oder abgelehnt ist. */
export type EingangStand = 'offen' | 'uebernommen' | 'abgelehnt';

/**
 * auftragseingaenge/{id} — ein Auftrag oder eine Anfrage, wie sie
 * hereinkam (M02b, A03/A11). Nummer, Stand, wer und wann setzt die
 * Datenbank; umgewandelt wird nur über ihre Funktionen.
 */
export interface Auftragseingang {
  id: string;
  companyId: string;
  /** „EG-2026-0001“ — aus dem eigenen Nummernkreis, intern. */
  nummer: string;
  stand: EingangStand;
  quelle: EingangQuelle;
  /** Auftrags- bzw. Schadensnummer des Auftraggebers. */
  auftraggeberNummer?: string | null;
  customerId?: string | null;
  /** Name des Kunden bzw. des neuen Kunden — setzt die Datenbank. */
  kundeName?: string | null;
  /** Angaben zu einem neuen Kunden; beim Umwandeln wird daraus der Kunde. */
  neukundeName?: string | null;
  neukundeStrasse?: string | null;
  neukundePlz?: string | null;
  neukundeOrt?: string | null;
  neukundeTelefon?: string | null;
  neukundeEmail?: string | null;
  /** Adresse des Einsatzes. */
  ort?: string | null;
  ansprechpartnerName?: string | null;
  ansprechpartnerTelefon?: string | null;
  anliegen: string;
  dringlichkeit: EingangDringlichkeit;
  /** 0 Notfall, 1 dringend, 2 normal — rechnet die Datenbank. */
  dringlichkeitRang?: number;
  wunschtermin?: string | null;
  /** Wann er hereinkam (Millisekunden). */
  eingegangenAm: number;
  projectId?: string | null;
  quoteId?: string | null;
  /** Die vereinbarte Besichtigung. */
  terminId?: string | null;
  abgelehntGrund?: string | null;
  abgelehntAm?: number | null;
  abgelehntVonUid?: string | null;
  abgelehntVonName?: string | null;
  uebernommenAm?: number | null;
  uebernommenVonUid?: string | null;
  uebernommenVonName?: string | null;
  erfasstVonUid?: string | null;
  erfasstVonName?: string | null;
  bearbeitetAm?: number | null;
  bearbeitetVonUid?: string | null;
  bearbeitetVonName?: string | null;
  /** Liegenschaft und Top (M02c) — optional; die Bezeichnungen setzt die Datenbank. */
  liegenschaftId?: string | null;
  topId?: string | null;
  liegenschaftBezeichnung?: string | null;
  topBezeichnung?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/** Wer an einer Liegenschaft beteiligt ist (M02c, A09) — getrennte Rollen, mehrere je Rolle möglich. */
export const BETEILIGTEN_ROLLEN = [
  'eigentuemer', 'hausverwaltung', 'betreiber', 'nutzer', 'auftraggeber', 'rechnungsempfaenger', 'versicherung', 'lieferadresse',
] as const;
export type BeteiligtenRolle = (typeof BETEILIGTEN_ROLLEN)[number];

/**
 * liegenschaften/{id} — ein Haus bzw. eine Anlage (M02c, A09). Gehört keinem
 * Kunden: wer beteiligt ist, sagen die Beteiligten.
 */
export interface Liegenschaft {
  id: string;
  companyId: string;
  /** „Wohnhausanlage Hauptstraße 12“ */
  bezeichnung: string;
  strasse?: string | null;
  plz?: string | null;
  ort?: string | null;
  /** ISO-Code, Vorgabe „AT“. */
  land?: string;
  /** Die Anschrift als eine Zeile — setzt die Datenbank aus den Teilen. */
  anschrift?: string | null;
  notiz?: string | null;
  aktiv: boolean;
  createdAt?: number;
  updatedAt?: number;
}

/** liegenschaft_tops/{id} — eine Wohnung bzw. Einheit; Bezeichnung eindeutig je Liegenschaft. */
export interface LiegenschaftTop {
  id: string;
  companyId: string;
  liegenschaftId: string;
  /** „Top 5“ */
  bezeichnung: string;
  /** Stockwerk bzw. Lage, frei: „2. OG links“. */
  lage?: string | null;
  notiz?: string | null;
  aktiv: boolean;
  createdAt?: number;
  updatedAt?: number;
}

/**
 * liegenschaft_beteiligte/{id} — ein Kunde ODER freie Angaben, an der
 * Liegenschaft oder an einem Top. Freie Angaben sind Personendaten:
 * „entfernen“ löscht sie samt ihrer Werte im Journal.
 */
export interface LiegenschaftBeteiligter {
  id: string;
  companyId: string;
  liegenschaftId: string;
  topId?: string | null;
  rolle: BeteiligtenRolle;
  customerId?: string | null;
  name?: string | null;
  telefon?: string | null;
  email?: string | null;
  hinweis?: string | null;
  /** 'YYYY-MM-DD' — für Mieterwechsel. */
  gueltigAb?: string | null;
  gueltigBis?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/** invoices/{id} */
/**
 * Was eine Rechnung IST — und nicht bloss, wie sie heisst.
 *
 * `einzel` ist die ganze Leistung auf einem Beleg: der Normalfall beim
 * Notdiensteinsatz. Die anderen drei gehören zu einer Baustelle, die über
 * Monate läuft:
 *
 *   anzahlung  vor der Leistung, auf die künftige Leistung
 *   teil       nach einem abgeschlossenen Bauabschnitt
 *   schluss    zum Schluss — und sie MUSS die vorher verrechneten
 *              Teilentgelte samt Steuer abziehen (§ 11 Abs 12 UStG)
 *
 * WARUM DAS EIN FELD IST UND KEIN TEXT IM BETREFF: an der Art hängt, ob die
 * Schlussrechnung abziehen muss und ob die Nachkalkulation den Erlös doppelt
 * zählt. Beides lässt sich einer Überschrift nicht ansehen.
 */
export type RechnungsArt = 'einzel' | 'anzahlung' | 'teil' | 'schluss';

/**
 * Eine abgezogene Vorrechnung, wie sie auf der Schlussrechnung steht.
 *
 * KOPIE, KEIN VERWEIS — aus demselben Grund wie die Positionen: der Abzug
 * muss auch dann noch so auf dem Beleg stehen, wie der Kunde ihn bekommen
 * hat, wenn die abgezogene Rechnung später storniert wird.
 *
 * `netto`, `vat` und `brutto` sind die Beträge der ABGEZOGENEN Rechnung,
 * positiv aufgeschrieben. Abgezogen werden sie beim Rechnen; ein negatives
 * Vorzeichen zusätzlich im Feld wäre eine Verneinung zu viel.
 */
export interface Vorrechnung {
  /** Kennung der abgezogenen Rechnung — daran hängt die Prüfung auf Doppelabzug. */
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  netto: number;
  vat: number;
  brutto: number;
}

/**
 * Eine Zeile des Leistungsnachweises, so wie sie auf dem Beleg steht (G6).
 * Gespeichert als Text und Minuten, nicht als Verweis auf die Buchung: eine
 * Buchung kann sich danach ändern, der ausgestellte Beleg nicht.
 */
export interface LeistungsnachweisZeile {
  /** Die Person der Buchung — für die Datenauskunft; gedruckt wird der Name. */
  uid: string | null;
  datum: string;
  mitarbeiter: string;
  typ: string;
  taetigkeit: string;
  minuten: number;
  /** Nur auf einer Sammelrechnung: zu welcher Baustelle die Stunden gehören. */
  baustelle?: string;
}

/**
 * EINE BAUSTELLE EINER SAMMELRECHNUNG (E-F5) — was für sie allein gilt. Netto
 * und Kennung setzt die Datenbank; Tag oder Zeitraum gehören zu jeder Leistung
 * (§ 11 Abs 1 Z 3 lit d UStG).
 */
export interface SammelTeil {
  projectId?: string;
  projectNumber: string;
  /** Die Positionen dieser Baustelle nach ihrem Nachlass. */
  netto: number;
  nachlass: number;
  leistungVon: string;
  leistungBis: string;
  /** Nach Aufwand abgerechnet: dann galt der Rabatt der ganzen Rechnung, sonst der ihres Angebots. */
  nachAufwand?: boolean;
  /** Woraus der Nachlass entstand — für den Beleg und „Stornieren und neu ausstellen“. */
  rabatt?: InvoiceDiscount | null;
  /** Ihre Belege nach der Art in der Abdeckung — beim Ausstellen mitgegeben, beim Lesen von dort. */
  belege?: Record<string, string[]>;
}

export interface Invoice {
  id: string;
  companyId: string;
  invoiceNumber: string; // 'RE-YYYY-NNNN'
  projectNumber: string;
  /**
   * SAMMELRECHNUNG (E-F5): ihre Baustellen in der Reihenfolge des Belegs, die
   * erste ist die im Kopf. Fehlt auf jeder gewöhnlichen Rechnung.
   */
  baustellen?: SammelTeil[] | null;
  /** Die Nummern ab der zweiten, mit Komma getrennt — setzt die Datenbank, für Liste und Suche. */
  weitereBaustellen?: string | null;
  /** Was Rechnungskorrekturen je Baustelle gemindert haben (netto) — setzt die Datenbank. */
  korrekturBaustellen?: Record<string, number> | null;
  /** Der Kunde im Stamm, beim Ausstellen festgehalten; fehlt auf Rechnungen aus der Zeit vor der Verknüpfung. */
  customerId?: string;
  customerName: string;
  invoiceDate: string;
  dueDate: string;
  /**
   * Was DIESE Rechnung fordert — nicht, was die Baustelle insgesamt kostet.
   *
   * Bei einer Schlussrechnung ist das der Rest nach Abzug der Teilentgelte.
   * Daran hängen die offenen Posten, der Mahnlauf und der Zahlungsstand, und
   * die dürfen nicht die volle Leistung ansetzen, von der drei Viertel längst
   * verrechnet und bezahlt sind. Die volle Leistung steht in `gesamt*`.
   */
  totalNetto: number;
  totalVat: number;
  totalBrutto: number;
  /** Fehlt bei Altbestand — der ist durchwegs `einzel`, so wie die Vorgabe. */
  art?: RechnungsArt;
  /**
   * Die abgezogenen Vorrechnungen. Nur bei einer Schluss- oder Teilrechnung
   * belegt; sonst gar nicht da.
   */
  vorrechnungen?: Vorrechnung[];
  /**
   * Die GESAMTE Leistung der Baustelle, vor Abzug der Vorrechnungen.
   *
   * Steht nur auf einer Rechnung, die abzieht — sonst wäre sie dasselbe wie
   * `total*` und damit eine zweite Wahrheit über dieselbe Zahl.
   */
  gesamtNetto?: number;
  gesamtVat?: number;
  gesamtBrutto?: number;
  /**
   * Positionen zum Zeitpunkt der Rechnungslegung. Eine Rechnung ist ein
   * Dokument, kein Blick auf die aktuellen Daten: würde man sie später aus
   * den Zeiteinträgen neu berechnen, änderte sich eine bereits verschickte
   * Rechnung, sobald jemand einen Eintrag korrigiert.
   */
  positions?: {
    label: string; qty: number; unit: string; unitPrice: number; netto: number;
    /** Titel, Text und die Zeile einer Baustelle tragen keinen Preis (M18, E-F5); ohne Angabe eine Position. */
    art?: 'position' | 'titel' | 'text' | 'baustelle';
    /** Auf einer Sammelrechnung: zu welcher Baustelle die Zeile gehört — setzt die Datenbank. */
    projectNumber?: string | null;
    /** Nachlass auf diese Position in Prozent; das Netto ist schon nach Abzug. */
    rabattProzent?: number | null;
    /** Der Katalogartikel aus dem Angebot (Runde 3, M12) — für den Einkaufspreis. */
    materialId?: string | null;
  }[];
  /** Summe der Positionen VOR Rabatt. Ohne sie liesse sich der Rabatt im
   *  Nachhinein nicht mehr nachvollziehen. */
  subtotalNetto?: number;
  /**
   * Gewaehrter Rabatt, wie er auf der Rechnung steht. `null` heisst
   * ausdruecklich „kein Rabatt": ein Feld, das gar nicht da ist, liesse sich
   * von „ohne Rabatt ausgestellt" nicht unterscheiden.
   */
  discount?: InvoiceDiscount | null;
  /** Der daraus errechnete Abzug in Euro — festgehalten, nicht neu gerechnet. */
  discountAmount?: number;
  /** Angewandter USt-Satz (0.2 = 20 %). Bei Reverse Charge 0. */
  vatRate?: number;
  /**
   * BAULEISTUNG MIT ÜBERGANG DER STEUERSCHULD — § 19 Abs 1a UStG.
   *
   * Der Normalfall ist: der Betrieb weist 20 % aus, kassiert sie und führt
   * sie ab. Erbringt er eine BAULEISTUNG an einen anderen Bauunternehmer —
   * also als Subunternehmer —, kehrt sich das um: die Rechnung geht netto
   * hinaus, und der Empfänger schuldet die Steuer selbst.
   *
   * WARUM DAS EIN EIGENES FELD IST und nicht einfach `vatRate: 0`. Beides
   * ergibt dieselbe Summe und bedeutet etwas völlig anderes. „0 %" ist ein
   * Steuersatz; Reverse Charge ist ein Übergang der Steuerschuld, der auf dem
   * Beleg ausdrücklich benannt werden MUSS (§ 11 Abs 1a UStG) und im Journal
   * getrennt auszuweisen ist. Wer die beiden Fälle über eine Null
   * zusammenlegt, kann sie im Nachhinein nicht mehr unterscheiden.
   *
   * WAS SCHIEFGEHT, WENN ES FEHLT: der Betrieb schreibt 20 % auf eine
   * Rechnung an einen Baumeister. Der zahlt sie nicht und verlangt eine
   * Berichtigung — die ausgewiesene Steuer schuldet der Betrieb bis dahin
   * trotzdem (§ 11 Abs 12 UStG).
   */
  reverseCharge?: boolean;
  /**
   * Der Grund der Steuerbefreiung, wie er auf der Rechnung steht — Pflicht bei
   * 0 % ohne Reverse Charge (§ 11 Abs 1 Z 3 lit e UStG, offene Punkte A2).
   * Festgehalten wie die Anschrift: der Nachdruck ergibt denselben Beleg.
   */
  steuerbefreiung?: string;
  /**
   * Die UID des Leistungsempfängers, festgehalten zum Zeitpunkt der Rechnung.
   *
   * Bei Reverse Charge Pflicht: ohne sie ist der Übergang der Steuerschuld
   * nicht belegt. Kopiert und nicht verknüpft — aus demselben Grund wie die
   * Anschrift: ein Beleg ist ein Dokument, kein Blick auf die aktuellen
   * Stammdaten.
   */
  customerVatId?: string;
  /**
   * Die Anschrift des EMPFÄNGERS, wie sie auf dem Beleg steht — festgehalten,
   * nicht verknüpft.
   *
   * Seit dem Prüflauf 25.09.2026 (P2-02) die Anschrift aus dem Kundenstamm;
   * vorher stand hier die der Baustelle, und Altbestand trägt sie weiter. Ein
   * Nachdruck liest sie von hier und ergibt damit denselben Beleg.
   */
  address?: string;
  /**
   * DIE ZUSTELLANSCHRIFT („p. A.“), wie sie auf dem Beleg steht (E-B9) — nur,
   * wenn die Rechnung nicht an den Empfänger selbst geht. Name und Anschrift
   * festgehalten wie seine; die Kennung führt zum Kunden im Stamm.
   */
  zustellungCustomerId?: string;
  zustellungName?: string;
  zustellungAnschrift?: string;
  /**
   * Der Ort der Leistung — die Anschrift der Baustelle, wo sie von der des
   * Empfängers abweicht. Steht als eigene Zeile auf dem Beleg. Altbestand hat
   * ihn nicht.
   */
  leistungsort?: string;
  /**
   * Die Bestellnummer des Kunden (seit 05.10.2026). Steht als eigene Zeile
   * auf dem Beleg; Firmen und Hausverwaltungen ordnen die Rechnung darüber
   * zu. Leer: keine angegeben.
   */
  bestellnummer?: string | null;
  /**
   * Haft- oder Deckungsrücklass (seit 05.10.2026). Mindert den Zahlbetrag,
   * nicht das Entgelt; der Mahnlauf übergeht ihn bis `ruecklassBis`. Den
   * Betrag (brutto) rechnet die Datenbank beim Anlegen.
   */
  ruecklassArt?: 'haft' | 'deckung' | null;
  ruecklassProzent?: number | null;
  ruecklassBetrag?: number | null;
  ruecklassBis?: string | null;
  /**
   * Abgelöst durch Bankgarantie (seit 10.10.2026): der Tag der Ablöse — ab
   * dann ist der Rücklass fällig, früher als vereinbart —, Bank, Nummer und
   * Ablauf der Garantie. Nicht eingefroren: kommt nach der Ausstellung dazu.
   */
  ruecklassGarantieAm?: string | null;
  ruecklassGarantieBank?: string | null;
  ruecklassGarantieNr?: string | null;
  ruecklassGarantieBis?: string | null;
  /**
   * Wovon der Rücklass bemessen ist (G-3) — bei der Schlussrechnung samt den
   * Teilrechnungen, brutto oder netto (K-2). Leer bei Belegen von davor.
   */
  ruecklassGrundlage?: number | null;
  ruecklassBasis?: 'brutto' | 'netto' | null;
  /** Der Deckungsrücklass, mit der Schlussrechnung fällig gestellt — früher als `ruecklassBis`. */
  ruecklassFaelligGestellt?: string | null;
  /**
   * Leistungszeitraum — der Tag oder Zeitraum, über den die Leistung erbracht
   * wurde.
   *
   * PFLICHTANGABE nach § 11 Abs 1 Z 4 UStG. Sie fehlte auf jeder bisher
   * geschriebenen Rechnung: dort standen Rechnungsdatum, Zahlungsziel und
   * Baustellennummer, und die Positionen hiessen schlicht
   * „Facharbeiterstunden". Ohne den Zeitraum ist die Rechnung formal
   * unvollständig, und beim Kunden wackelt der Vorsteuerabzug.
   *
   * Vorbelegt aus den verrechneten Belegen, aber ÄNDERBAR: eine Rechnung
   * kann sich bewusst auf einen anderen Zeitraum beziehen als den, den die
   * Buchungen zufällig aufspannen — etwa bei einer Teilrechnung oder wenn
   * eine Nacharbeit später gebucht wurde.
   *
   * Sind beide gleich, steht auf dem Beleg „Leistungsdatum", sonst
   * „Leistungszeitraum".
   */
  leistungVon?: string;
  leistungBis?: string;
  /**
   * WO DIE RECHNUNG STEHT — abgeleitet, nicht gesetzt.
   *
   * Bis zum 19.09.2026 war das ein Haken: jemand stellte „Bezahlt" ein, und
   * damit galt die Rechnung als erledigt. Seit es Zahlungseingänge gibt,
   * rechnet die Datenbank diesen Wert aus ihnen (`app.zahlstand_setzen`), und
   * ein Schreibversuch von Hand wird abgewiesen.
   *
   * Die einzigen beiden Ausnahmen sind kein Widerspruch: „Überfällig" hängt
   * am Datum und nicht am Geld — es wird beim Lesen gerechnet (`standHeute`,
   * E-B7) —, und „Storniert" ist eine Entscheidung des Betriebs.
   */
  paymentStatus:
    | 'Offen'
    | 'Überfällig'
    | 'Teilbezahlt'
    | 'Bezahlt'
    | 'Überzahlt'
    | 'Storniert';
  /**
   * Summe aller Zahlungseingänge zu dieser Rechnung.
   *
   * Bewusst redundant zu `zahlungseingaenge` — und zwar aus demselben Grund
   * wie `faelligAm` an der Wartung: die Liste zeigt dreihundert Rechnungen
   * mit ihrem Restbetrag, und ohne diese Zahl wäre das je Zeile eine eigene
   * Abfrage. Geschrieben wird sie NUR von der Datenbank.
   */
  bezahltBetrag?: number;
  linkedEntries?: string[];
  linkedOrders?: string[];
  /**
   * Handwerksscheine, deren Material in dieser Rechnung steckt.
   *
   * WARUM HIER UND NICHT AM SCHEIN. Zeiteinträge tragen ein `isBilled`; beim
   * Schein geht das nicht — er ist nach der Unterschrift eingefroren, und die
   * Rules lassen nur noch den Storno zu. Das ist richtig so: ein Beleg, den
   * der Kunde unterschrieben hat, darf sich nicht mehr ändern.
   *
   * Also merkt sich die RECHNUNG, welche Scheine sie verbraucht hat. Der
   * Storno gibt sie damit von selbst wieder frei — anders als ein Feld am
   * Schein, das jemand zurücksetzen müsste.
   */
  linkedWorkSheets?: string[];
  /**
   * Wartungen, deren vereinbarter Preis auf dieser Rechnung steht (M01e/W04)
   * — über ihre Kennung, nicht über den Text der Zeile. Die Datenbank lässt
   * je Durchgang einer Wartung nur eine gültige Rechnung zu; ein Storno gibt
   * ihn wieder frei. Ältere Rechnungen tragen das Feld nicht.
   */
  linkedWartungen?: string[];
  /**
   * Eingeladene Rüstlistenpositionen, die diese Rechnung als ausgegeben
   * gesehen hat (M2, 16.11.2026) — über die feste Kennung der Position.
   * Zusammen mit den Anforderungen und Retouren in `linkedOrders` ist das,
   * was „verrechnet“ heißt: was eine Rechnung trägt, nicht was vor ihrem
   * Leistungsende liegt.
   */
  linkedRuestPositionen?: string[];
  /**
   * Gesetzt von jeder Rechnung dieser Fassung: sie verknüpft das gesehene
   * Material je Ausgabe. Ältere Rechnungen decken es weiter über ihr
   * Leistungsende (`app.ausgabe_alt_abgerechnet`).
   */
  materialJeAusgabe?: boolean;
  cancellationNote?: string | null;
  cancelledAt?: number | null;
  /**
   * DIE STORNORECHNUNG (offene Punkte B7): ihre Nummer aus dem Rechnungskreis
   * und wann sie ausgestellt wurde. Leer, solange keine ausgestellt ist — bis
   * dahin lässt sich ein Storno am selben Tag noch aufheben, danach nicht
   * mehr. Vergeben nur von `stornorechnung_ausstellen`.
   */
  stornoNummer?: string | null;
  /** Firmendaten zum Zeitpunkt der Ausstellung (`aussteller_staende`, seit 24.10.2026); setzt nur die Datenbank. */
  ausstellerStand?: string;
  /** Firmendaten der Stornorechnung, festgehalten mit ihrer Nummer (seit 24.10.2026). */
  stornoAusstellerStand?: string;
  stornoAm?: number | null;
  /**
   * Was bis zum Ausstellen der Stornorechnung bezahlt war (G8, 15.11.2026) —
   * so nennt es ihr Text, auch wenn danach zurückgezahlt wird. Null davor.
   */
  stornoBezahlt?: number | null;
  /** Zugesagtes Skonto in % und bis wann (eingefroren mit der Rechnung). */
  skontoProzent?: number | null;
  skontoBis?: string | null;
  /**
   * Der zugesagte Skonto in Euro, wie er auf dem Beleg steht (seit
   * 15.11.2026, G7) — gesetzt nur von der Datenbank beim Anlegen, danach
   * eingefroren. Leer ohne Skonto und bei älteren Rechnungen; für sie gibt
   * `skontoBisher` die damalige Rundung wieder.
   */
  skontoZugesagt?: number | null;
  /**
   * Der Leistungsnachweis, wie er mit dem Beleg hinausging (Durchsicht
   * 15.11.2026, G6) — oder null, wenn keiner angehängt war und bei
   * Rechnungen davor. Nachdruck und Belegarchiv drucken ihn daraus.
   */
  leistungsnachweis?: LeistungsnachweisZeile[] | null;
  /**
   * UM SO VIEL IST DIE RECHNUNG GEMINDERT (Rechnungskorrektur, G-10) — die
   * Summe ihrer Korrekturen, positiv; aufgehobene heben sich heraus. Setzt nur
   * die Datenbank. Die Beträge der Rechnung selbst bleiben, wie sie auf dem
   * Beleg stehen; im bezahlten Betrag ist die Minderung enthalten wie ein
   * Skonto (Zeile „Rechnungskorrektur“ unter den Eingängen).
   */
  korrekturNetto?: number;
  korrekturVat?: number;
  korrekturBrutto?: number;
  /** Die Nummern ihrer Korrekturen, mit Komma getrennt — für die Suche. */
  korrekturNummern?: string | null;
  /** Die Korrekturen selbst — nur geladen, wo ein Zeitraum zusammengestellt wird (Export, Belegarchiv). */
  korrekturen?: Rechnungskorrektur[];
  /** Summe der Skonto-Einträge — abgeleitet wie `bezahltBetrag`, darin enthalten. */
  skontoBetrag?: number;
  /**
   * Bezahlte Mahnspesen und Verzugszinsen (Eingänge der Art „Mahnkosten“,
   * seit 09.11.2026) — abgeleitet wie `bezahltBetrag`, aber NICHT darin
   * enthalten: sie begleichen die Mahnung, nicht die Rechnung.
   */
  mahnkostenBetrag?: number;
  /**
   * MAHNWESEN — wie oft und wann gemahnt wurde.
   *
   * Vorher gab es nur den Status „Überfällig"; das Mahnen selbst führte der Betrieb im Kopf. Ab
   * der dritten Stufe geht es hier nicht weiter — was dann folgt, entscheidet
   * ein Mensch mit einem Anwalt oder einem Inkassobüro.
   *
   * `mahnfrist` ist die NEUE Frist aus der letzten Mahnung, nicht das
   * ursprüngliche Zahlungsziel. Beide werden gebraucht: das eine sagt, wie
   * lange der Verzug dauert, das andere, wann die nächste Stufe ansteht.
   */
  mahnstufe?: number;
  gemahntAm?: string;
  mahnfrist?: string;
  /** Die auf der letzten Mahnung ausgewiesenen Spesen, in Euro. */
  mahnspesen?: number;
  /**
   * Der Betrieb fordert die offenen Mahnkosten nicht mehr (Paket 24, G-8) —
   * ein Vermerk mit Grund, kein Zahlungseingang. Gilt für die Mahnungen bis
   * dahin; eine neue fordert wieder.
   */
  mahnkostenVerzichtAm?: number | null;
  mahnkostenVerzichtGrund?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/**
 * Eine Rechnung ohne Positionen und ohne Abdeckung — der Kopf samt Rabatt.
 * Was nur Beträge, Fristen und Mahnstand liest (Startseite, Mahnlauf),
 * braucht nicht mehr; ein eigener Typ statt leerer Positionen, damit keine
 * Stelle eine Rechnung über nichts für die ganze hält.
 */
export type RechnungsKopf = Omit<
  Invoice,
  'positions' | 'linkedEntries' | 'linkedOrders' | 'linkedWorkSheets' | 'linkedWartungen' | 'linkedRuestPositionen'
  // Der festgehaltene Leistungsnachweis gehört zum Beleg wie die Positionen (L6): je Rechnung bis zu hunderte Zeilen.
  | 'leistungsnachweis'
>;

/**
 * Rabatt auf eine Rechnung.
 *
 * Entweder ein Anteil ('percent', 5 = 5 %) oder ein fester Betrag in Euro.
 * Beides zusammen gibt es bewusst nicht: zwei Rabatte auf derselben Rechnung
 * sind fuer den Kunden nicht nachvollziehbar, und die Reihenfolge ihrer
 * Anwendung waere Auslegungssache.
 */
/**
 * Ein Zahlungseingang zu einer Rechnung.
 *
 * WARUM EINE EIGENE SAMMLUNG UND KEIN FELD AN DER RECHNUNG. Teilzahlungen
 * sind im Handwerk der Normalfall — Anzahlung, Abschlag, Rest. Ein Betrag am
 * Beleg könnte immer nur den letzten festhalten; die Frage „wann kam wie
 * viel" wäre danach nicht mehr zu beantworten, und genau an ihr hängen
 * Skonto, Verzugszinsen und eine ehrliche Liste offener Posten.
 */
/**
 * Was auf einer Mahnung stand (`mahnungen.inhalt`, seit 10.10.2026).
 *
 * Die fertigen Zeilen, nicht die Zahlen dahinter: Zinsen, Kosten und
 * Zahlstand ändern sich nach dem Mahnen, das Schreiben nicht. Gedruckt wird
 * daraus mit `mahnungPdfAusInhalt`.
 */
export interface MahnungInhalt {
  stufe: 1 | 2 | 3;
  /** Der Tag der Mahnung, JJJJ-MM-TT. */
  datum: string;
  /** Die neue Frist, JJJJ-MM-TT. */
  frist: string;
  titel: string;
  anrede: string;
  /** Der Satz mit der Frist, wie er auf dem Schreiben stand. */
  fristSatz: string;
  /** `zustellung`: das Schreiben ging „p. A.“ an jemand anderen (E-B9). */
  empfaenger: { name: string; adresse?: string; uid?: string; zustellung?: { name: string; anschrift: string } };
  rechnung: { nummer: string; baustelle: string };
  /** Bezeichnung und Betrag je Zeile des Zahlenblocks. */
  zeilen: [string, string][];
  /** Der offene Betrag am Ende des Blocks, in Euro. */
  offen: number;
  /** Mahnspesen und Pauschale zusammen, in Euro. */
  kosten: number;
  /**
   * Die Verzugszinsen, in Euro (seit 09.11.2026). Ältere Mahnungen tragen sie
   * nur als Zeile des Zahlenblocks — `mahnforderung` liest sie dort.
   * Seit G3 (15.11.2026) über die ganze Zeit des Verzugs bis zum Mahntag.
   */
  zinsen?: number;
  /**
   * Die Mahnkosten der Rechnung bis zum Mahntag (seit 15.11.2026, G3): Kosten
   * aller Schreiben bis hierher und die Zinsen. Die Verbuchung nimmt genau
   * diese Zahl (`app.mahnforderung`). Ältere Mahnungen ohne — dort gilt
   * `kosten + zinsen`.
   */
  forderung?: number;
  /** Kosten der früheren Schreiben, in `forderung` enthalten (G3). */
  kostenFrueher?: number;
  /** Was an Mahnkosten beim Mahnen schon bezahlt war (G3) — steht auf dem Schreiben. */
  mahnkostenBezahlt?: number;
}

/** Eine erzeugte Mahnung — unveränderlich, an ihrer Rechnung. */
export interface Mahnung {
  id: string;
  companyId: string;
  invoiceId: string;
  stufe: number;
  datum: string;
  frist: string;
  /** Die ausgewiesenen Mahnkosten (Spesen bzw. Pauschale), in Euro. */
  spesen: number;
  inhalt: MahnungInhalt;
  /** Firmendaten zum Zeitpunkt der Ausstellung (`aussteller_staende`, seit 24.10.2026); setzt nur die Datenbank. */
  ausstellerStand?: string;
  /** Wer gemahnt hat (seit 24.10.2026); setzt nur die Datenbank aus der Anmeldung. Ältere Mahnungen ohne. */
  gemahntVon?: string | null;
  gemahntVonName?: string | null;
  angelegtAm?: number;
  /**
   * Zurückgenommen (Paket 24, G-7) — das Schreiben bleibt, zählt aber in
   * keiner Rechnung mehr. Setzt nur `mahnung_zuruecknehmen`. Wer aus
   * Mahnungen rechnet, nimmt `gueltigeMahnungen`.
   */
  zurueckgenommenAm?: number | null;
  zurueckgenommenGrund?: string | null;
  zurueckgenommenVon?: string | null;
  zurueckgenommenVonName?: string | null;
}

/**
 * Ein Vermerk „an die Kanzlei übergeben“ (Paket 24, G-9): eine Datei des
 * Buchhaltungs-Exports mit einem Zeitraum. Schreibt nur `export_uebergeben`.
 */
export interface ExportUebergabe {
  id: string;
  companyId: string;
  art: 'ausgangsbuch' | 'buchungen' | 'zahlungen';
  von: string;
  bis: string;
  /** Rechnungen, deren Gegenbuchung ohne Stornorechnung in der Datei stand. */
  stornoOhneBeleg: string[];
  uebergebenAm: number;
  uebergebenVon?: string | null;
  uebergebenVonName?: string | null;
  zurueckgenommenAm?: number | null;
  zurueckgenommenGrund?: string | null;
  zurueckgenommenVon?: string | null;
  zurueckgenommenVonName?: string | null;
}

/** Eine Zahlung, die sich in einem schon übergebenen Zeitraum geändert hat (G-9); schreibt nur die Datenbank. */
export interface ExportNachtrag {
  id: string;
  companyId: string;
  invoiceId: string;
  /** Mit welcher Übergabe die Kanzlei davon erfuhr; leer = mit der nächsten. */
  uebergabeId?: string | null;
  vorgang: 'erfasst' | 'geaendert' | 'geloescht';
  alt?: Pick<Zahlungseingang, 'datum' | 'betrag' | 'art'> | null;
  neu?: Pick<Zahlungseingang, 'datum' | 'betrag' | 'art'> | null;
  grund?: string | null;
  erfasstAm: number;
  erfasstVon?: string | null;
  erfasstVonName?: string | null;
}

/** Wie Geld tatsächlich geflossen ist — die Zahlungsarten mit einem Geldkonto im Zahlungsstapel. */
export type Zahlungsweg = 'Überweisung' | 'Bar' | 'Karte' | 'Sonstiges';

/** Eine geminderte Position — Menge und Betrag mit dem Vorzeichen des Belegs. */
export interface KorrekturPosition {
  label: string;
  qty: number;
  unit: string;
  unitPrice: number;
  netto: number;
  /** Bei einer Sammelrechnung: die Baustelle, deren Betrag sich mindert. */
  projectNumber?: string | null;
}

/**
 * EINE RECHNUNGSKORREKTUR (G-10, K-10): der Beleg des Betriebs, dass der
 * Kunde weniger schuldet als verrechnet (§ 16 UStG). Unveränderlich; falsch
 * ausgestellt hebt sie ein zweiter Beleg auf (`hebtAuf`), mit umgekehrtem
 * Vorzeichen.
 */
export interface Rechnungskorrektur {
  id: string;
  companyId: string;
  invoiceId: string;
  /** Aus dem Rechnungskreis, wie die Stornorechnung. */
  nummer: string;
  datum: string;
  grund: string;
  positionen: KorrekturPosition[];
  /** Der Steuersatz der Rechnung; 0 beim Übergang der Steuerschuld. */
  vatRate: number;
  netto: number;
  vat: number;
  brutto: number;
  /** Die Korrektur, die dieser Beleg aufhebt. */
  hebtAuf?: string | null;
  /** Firmendaten zum Zeitpunkt der Ausstellung (`aussteller_staende`). */
  ausstellerStand?: string | null;
  versuch?: string | null;
  erstelltAm: number;
  erstelltVon?: string | null;
  erstelltVonName?: string | null;
}

export interface Zahlungseingang {
  id: string;
  companyId: string;
  /** Die Rechnung, auf die gezahlt wurde. */
  invoiceId: string;
  /** Wertstellung laut Kontoauszug, nicht der Tag der Erfassung. */
  datum: string;
  /**
   * Der Betrag in Euro. NEGATIV ist erlaubt und meint eine Rückzahlung —
   * derselbe Vorgang mit umgekehrtem Vorzeichen. Ohne ihn bliebe eine
   * überzahlte Rechnung für immer überzahlt.
   */
  betrag: number;
  /**
   * „Mahnkosten“ (seit 09.11.2026): bezahlte Mahnspesen und Verzugszinsen der
   * letzten Mahnung — zählen nicht in den bezahlten Betrag der Rechnung.
   */
  /*
   * „Umbuchung“ (seit 15.11.2026, V7): ein Guthaben, mit einer anderen
   * Rechnung desselben Kunden verrechnet — negativ auf der einen, positiv auf
   * der anderen, verbunden über `umbuchung`. Kein Geld hat sich bewegt.
   */
  /*
   * „Rechnungskorrektur“ (seit 24.12.2026, G-10): die Minderung aus einer
   * Rechnungskorrektur — kein Geld, sondern weniger Forderung. Entsteht nur mit
   * ihrem Beleg und lässt sich nicht einzeln ändern oder löschen.
   */
  art: 'Überweisung' | 'Bar' | 'Karte' | 'Sonstiges' | 'Skonto' | 'Mahnkosten' | 'Umbuchung' | 'Rechnungskorrektur';
  /** Der Beleg zu dieser Zeile, nur bei „Rechnungskorrektur“. */
  korrekturId?: string | null;
  /**
   * Nur bei „Mahnkosten“ (seit 30.11.2026, Durchsicht G-4): wie das Geld
   * gekommen ist. Die Art ist dort schon „Mahnkosten“; ohne dieses Feld ginge
   * bar mitbezahlte Mahnspesen im Zahlungsstapel auf die Bank. Fehlt es
   * (Altbestand, Kontoauszug), gilt Überweisung.
   */
  geldweg?: Zahlungsweg | null;
  /** Die gemeinsame Kennung beider Hälften einer Umbuchung (V7). */
  umbuchung?: string | null;
  /** Freitext: „Skonto gezogen", „Teilzahlung laut Vereinbarung". */
  hinweis?: string;
  /** Wer ihn erfasst hat — eine Zahl ohne Herkunft lässt sich nicht klären. */
  erfasstVon?: string;
  erfasstVonName?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface InvoiceDiscount {
  mode: 'percent' | 'amount';
  value: number;
  /** Was auf der Rechnung steht, z. B. „Stammkundenrabatt". */
  label?: string;
}

/**
 * wartungen/{id} — eine wiederkehrende Wartung, die der Betrieb schuldet.
 *
 * NICHT DASSELBE WIE EIN TERMIN. Ein Termin steht im Einsatzplan und ist
 * vorbei, wenn er vorbei ist. Diese Vereinbarung überlebt ihre Ausführung:
 * beim Eintragen der erledigten Wartung rückt der nächste Termin nach. Genau
 * darin liegt der Wert — der Betrieb muss sich nichts merken.
 */
export interface Wartung {
  id: string;
  companyId: string;
  /** Der Kunde, dem die Anlage gehört. Ohne ihn gäbe es niemanden anzurufen. */
  customerId: string;
  /**
   * Kundenname als Kopie — dieselbe Überlegung wie bei den Baustellen: die
   * Liste zeigt den Namen und soll dafür nicht die Kundensammlung laden.
   */
  customerName: string;
  /** Was gewartet wird, in Worten: „Therme Vaillant ecoTEC, Keller". */
  anlage: string;
  /**
   * Wo die Anlage steht.
   *
   * AUSDRÜCKLICH NICHT die Rechnungsadresse des Kunden. Eine Hausverwaltung
   * hat eine Adresse und zwanzig Heizungen an zwanzig anderen. Leer heisst:
   * es gilt die Kundenadresse.
   */
  address?: string;
  /** Abstand zwischen zwei Wartungen, in ganzen Monaten. */
  intervallMonate: number;
  /** Wann zuletzt gewartet wurde. Fehlt bei einer neu übernommenen Anlage. */
  zuletztAm?: string;
  /**
   * Der nächste Termin — abgeleitet, aber gespeichert.
   *
   * Bewusst redundant zu `zuletztAm` + `intervallMonate`: nur ein
   * gespeichertes Feld lässt sich abfragen. Berechnet würde die Frage „was ist
   * fällig?" jedes Dokument des Betriebs in den Browser laden. Geschrieben
   * wird es an genau einer Stelle (`wartungErledigt`), gerechnet an genau
   * einer (`naechsterTermin`).
   */
  faelligAm: string;
  /**
   * Ruht die Vereinbarung?
   *
   * Gekündigte Verträge werden nicht gelöscht: die Historie „bis 2027
   * gewartet" ist der Grund, warum man den Kunden zwei Jahre später wieder
   * anruft.
   */
  aktiv: boolean;
  /** Freitext — Gerätenummer, Schlüsselübergabe, wer aufsperrt. */
  hinweis?: string;
  /** Baustelle, auf der zuletzt gewartet wurde — für den Weg in die Historie. */
  letzteBaustelle?: string;
  /** Anlagendaten (Testbericht 30.09.2026, M39) — vorher, wenn überhaupt, im Freitext. */
  hersteller?: string | null;
  typ?: string | null;
  seriennummer?: string | null;
  baujahr?: number | null;
  /** Vereinbarter Preis je Wartung, netto in Euro (M39). */
  preis?: number | null;
  /**
   * Die Baustelle, die für die ANSTEHENDE Wartung schon angelegt ist.
   *
   * DAS IST DER UNTERSCHIED ZWISCHEN „ZU TUN" UND „SCHON EINGEPLANT", und
   * ohne ihn war die Liste der fälligen Wartungen nicht abarbeitbar: wer sie
   * am Montag durchgeht und drei Baustellen anlegt, sieht am Dienstag
   * dieselben drei Zeilen im selben Rot. Beim zweiten Durchgang entsteht die
   * Baustelle ein zweites Mal.
   *
   * Getrennt von `letzteBaustelle` gehalten, weil es zwei verschiedene
   * Aussagen sind: hier steht, was ansteht, dort, was gewesen ist. Beim
   * Eintragen der erledigten Wartung wandert der Wert von hier nach dort und
   * wird hier geleert — in EINEM Schreibvorgang, damit kein Zustand entsteht,
   * in dem er in beiden Feldern steht.
   */
  offeneBaustelle?: string;
  /** Liegenschaft und Top (M02c) — optional; die Bezeichnungen setzt die Datenbank. */
  liegenschaftId?: string | null;
  topId?: string | null;
  liegenschaftBezeichnung?: string | null;
  topBezeichnung?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

/**
 * Eine Ausführung einer Wartung — festgehalten von der Datenbank, sobald
 * „zuletzt gewartet“ einen neuen Tag bekommt (17 G, 12.10.2026).
 */
export interface WartungAusfuehrung {
  id: string;
  companyId: string;
  wartungId: string;
  /** 'YYYY-MM-DD' */
  am: string;
  baustelle?: string | null;
  createdAt?: number;
}

