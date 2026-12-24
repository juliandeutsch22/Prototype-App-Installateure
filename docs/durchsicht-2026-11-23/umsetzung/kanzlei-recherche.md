# Kanzleifragen K-1 bis K-10 — Recherche und Empfehlung (Stand 29.11.2026)

**Hinweis.** Diese Recherche ist keine Rechtsberatung und ersetzt weder Kanzlei noch
Steuerberatung. Sie ist die Grundlage für die Entscheidung des Auftraggebers vom 29.11.2026
(„baue die kanzleipunkte so wie du es nach einer recherche empfehlen würdest“, Plan 10.4) und
empfiehlt dort, wo die Lage unsicher ist, die Fassung, die niemandem etwas wegnimmt und
rechtlich auf der sicheren Seite liegt.

**Methode.** Websuche am 29.11.2026, bevorzugt nach Primärquellen (RIS, EUR-Lex/Curia, WKO,
USP, BMF/Findok, Arbeitsinspektion, e-rechnung.gv.at, Android-Dokumentation) und, wo es keine
gibt, nach Kanzlei- und Kammerbeiträgen. **Einschränkung:** In dieser Sitzung waren
`ris.bka.gv.at`, `jusline.at` und `fin-hero.de` für das Abrufen ganzer Seiten gesperrt; gelesen
wurden Suchergebnisse mit Auszügen, nicht die vollständigen Gesetzes- und Urteilstexte. Wo eine
Aussage nur auf einer Sekundärquelle beruht, steht das dabei. Im Repository nur gelesen:
`plan.md` (10.4, 11), `analyse/1, 2, 3, 4`, `pruefung/1, 10, 13`, die genannten Quelldateien.
Wo die Fragestellung im Plan eine Fundstelle anders nennt als das Gesetz, ist das in der Frage
berichtigt (K-4: § 18 Abs 2 statt Abs 1 Z 10, Anhang I Teil A statt Teil B; K-9: § 2 Abs 2 und
Abs 4 UrlG; K-10: § 11 Abs 7 und 8 UStG).

Kennzeichnung der Belegstärke: **gut belegt** (Gesetz/Höchstgericht/Behörde, mehrere Quellen
übereinstimmend), **belegt mit Unsicherheit** (Sekundärquellen oder abweichende Angaben),
**nicht belegt** (keine Quelle gefunden; Empfehlung folgt der sicheren Seite).

---

## K-1 Buchhaltungsübergabe: Kassa, Karte, „Sonstiges“, Umbuchung, Anzahlung, Istbesteuerung

### Frage
Auf welches Geldkonto und mit welchem Buchungssatz gehen Zahlungen „Bar“, „Karte“ und
„Sonstiges“ im BMD-Zahlungsstapel? Wie sieht die Umbuchung Debitor an Debitor aus? Wann trägt
eine Anzahlungsrechnung die Umsatzsteuer? Wie bedient Senklot Einnahmen-Ausgaben-Rechner und
Istbesteuerung? Und welche Felder erwartet der BMD-Buchungsimport?

### Rechtslage / fachliche Lage
1. **Kontenrahmen.** Der Österreichische Einheitskontenrahmen (KFS/BW 6) fasst in den
   Gruppen 27–28 „Kassenbestand, Schecks, Guthaben bei Kreditinstituten“ zusammen; Kassa
   270–273, Postwertzeichen 274, Schecks in Euro 278, Guthaben bei Kreditinstituten 280–288
   (KFS/BW 6 laut Suchauszug). Die Nummern sind ein Vorschlag; „die exakte Nummer eines Kontos
   kann aber überall abweichen“ (FernFH-Lernblatt zum EKR). Für Kartenumsätze legt die Praxis je
   Zahlungsanbieter ein eigenes Verrechnungskonto an, „idealerweise auf Basis von Konto 2790“;
   jeder Eingang des Anbieters wird dorthin umgebucht, übrig bleibt die Differenz in Höhe der
   Spesen, die als „Spesen des Geldverkehrs“ gesondert gebucht werden (FreeFinance, Praxisleitfaden).
   Ein Konto „Schwebende Geldbewegungen“ führt die Praxis unter 2897 (FreeFinance); eine eigene
   EKR-Nummer dafür habe ich nicht belegt gefunden. — *belegt mit Unsicherheit (Nummern)*.
2. **Bar- und Kartenzahlung sind Barumsätze.** Barumsätze sind Umsätze, bei denen die
   Gegenleistung mit Bargeld, Bankomat- oder Kreditkarte vor Ort beglichen wird (§ 131b BAO;
   WKO-FAQ Registrierkassenpflicht). Senklot ist keine Registrierkasse; der Beleg kommt aus der
   Kasse des Betriebs (Handbuch, „Bar und Karte: Beleg aus der Registrierkasse“). Für die
   Buchhaltung folgt daraus: Bargeld liegt in der Kassa, nicht auf der Bank; eine Kartenzahlung
   ist bis zur Auszahlung des Anbieters eine Forderung gegen ihn, nicht Bankgeld. — *gut belegt*.
3. **Gegenverrechnung (Aufrechnung).** Aufrechnung hebt Forderung und Gegenforderung auf, sie
   „wirkt als Zahlung“ (§§ 1438 ff ABGB; WKO-FAQ Aufrechnung). Gebucht wird Verbindlichkeit an
   Forderung — dafür braucht die Kanzlei den Kreditor, den Senklot nicht kennt. — *gut belegt
   (Recht), Buchungssatz allgemeine Praxis*.
4. **Anzahlung: die Steuer entsteht mit der Zahlung, nicht mit der Rechnung.** „Wird das Entgelt
   oder ein Teil des Entgeltes vereinnahmt, bevor die Leistung ausgeführt worden ist, so entsteht
   insoweit … die Steuerschuld mit Ablauf des Voranmeldungszeitraumes, in dem das Entgelt
   vereinnahmt worden ist“ (§ 19 Abs 2 Z 1 lit a UStG, Mindest-Istbesteuerung; Findok, Beiträge
   dazu). Die Steuer bemisst sich nach der tatsächlich geleisteten Anzahlung, auch wenn die
   Rechnung mehr ausweist. — *gut belegt*.
5. **Istbesteuerung.** Nach § 17 UStG versteuern nach vereinnahmten Entgelten u. a.
   Unternehmer, die hinsichtlich ihrer gewerblichen Umsätze **nicht buchführungspflichtig** sind,
   sowie (für andere Tätigkeiten) Unternehmer mit Gesamtumsatz bis 110.000 € in einem der beiden
   Vorjahre; die Sollbesteuerung gestattet das Finanzamt auf Antrag (§ 17 UStG, RIS/Suchauszug;
   UStR Rz 2451 ff). Buchführungspflichtig wird ein Gewerbetreibender nach § 189 UGB bei mehr
   als 700.000 € Umsatz in zwei Folgejahren (oder mehr als 1 Mio. € in einem Jahr); eine Anhebung
   auf 1 Mio. € ist angekündigt, war im August 2026 aber noch nicht in Kraft (Steuerberatungs-
   beiträge). Ein kleiner Installationsbetrieb ist damit häufig Einnahmen-Ausgaben-Rechner **und**
   Istversteuerer. — *gut belegt (§ 17), belegt mit Unsicherheit (Stand der UGB-Grenze)*.
6. **BMD-Import.** BMD NTCS liest eine CSV mit Titelzeile; aus ihr erkennt BMD die Bedeutung der
   Spalten (BMD-Hilfe-Wiki, Simplesoft). Als Standardfelder nennen mehrere unabhängige Quellen
   `satzart`, `konto`, `gkonto`, `belegnr`, `belegdatum`, `buchsymbol`, `buchcode`, `prozent`,
   `steuercode`, `betrag`, `steuer`, `text` (finHero-Glossar; Exportbeschreibung Melzer-Kassen;
   GitHub-Exporter). Dabei ist `satzart` 0 für Buchungen, `konto` das führende Konto (Personen-
   oder Sachkonto), `gkonto` das Gegenkonto **nur als Sachkonto**, `buchcode` 1 = Soll/2 = Haben
   bezogen auf `konto`, `buchsymbol` z. B. AR, BK, KA (muss in BMD angelegt sein) (bmsplus-
   Schnittstellenbeschreibung, Melzer: „buchsymbol fix KA, buchcode fix 1, steuercode 1 = USt“).
   Der **Steuercode in NTCS ist 1 für Umsatzsteuer und 2 für Vorsteuer**, der Satz steht in
   `prozent`; BMD 5.5 nutzte andere Codes (Simplesoft-Wiki; GitHub-Exporter „NTCS 1 bzw. BMD 5.5
   3“). Der Importaufbau wird in der Kanzlei als Importdefinition festgelegt; ein Stapel bleibt
   „Entwurf, bis ein Testimport gelingt“ (GitHub-Issue). Format: Semikolon, Dezimalkomma,
   TT.MM.JJJJ, CRLF; zur Zeichenkodierung widersprechen sich die Quellen (Windows-1252 bzw.
   ANSI oder UTF-8). — *belegt mit Unsicherheit (keine offizielle BMD-Spezifikation abrufbar)*.

### Was die Software heute tut
- Kontozwecke: `erloes`, `reverse_charge`, `anzahlung`, `anzahlung_rc`, `debitoren`, `bank`,
  `skonto`, `mahnkosten` — kein Kassa-, Karten- oder Verrechnungskonto
  (`src/features/invoices/bmdExport.ts:33–34`; Check in `20261110160100_anzahlungskonten_mahnkosten.sql:36`).
- Zahlungsstapel: jede Zahlung außer Skonto, Mahnkosten, Umbuchung geht „Bank an Debitoren“,
  auch „Bar“, „Karte“, „Sonstiges“ (`bmdExport.ts:508–541`; Zahlungsarten `src/types/index.ts:2555`).
- Umbuchung: eine Zeile Debitoren an Debitoren, Sammelkonto auf beiden Seiten (`bmdExport.ts:483–493`).
- Anzahlungsrechnung: im Rechnungsstapel „Debitoren an Anzahlungskonto“ mit Steuercode **am
  Rechnungsdatum** (`bmdExport.ts:314–331`); Umbuchung bei der Schlussrechnung netto ohne Code,
  wenn das Anzahlungskonto einen Code trägt (`:256–278`).
- Spalten `Sollkonto;Habenkonto;Belegdatum;Belegnummer;Buchungstext;Betrag;Steuercode;Kundennummer`,
  ausdrücklich „ungeprüft“ (`bmdExport.ts:91–111`). Vorschlag im Kontenrahmen 2000/2800/4000 mit
  Steuercode „M20“/„M00“ (`src/features/settings/KontenrahmenView.tsx:55–77`) — „M20“ entspricht
  keiner gefundenen NTCS-Quelle.
- Kein Weg für Einnahmen-Ausgaben-Rechner; Zahlungsstapel ohne Steuer je Eingang (Befund G-13,
  `analyse/4-geld.md:347–363`).

### Empfehlung (baubar)
**a) Geldkonto nach Zahlungsart (G-4, Paket 4).** Drei neue Kontozwecke in `buchungskonten`
(Migration: Check erweitern), Felder in `KontenrahmenView`:

| Zahlungsart | Kontozweck | Vorschlag (nur auf Anforderung, wie heute) | Buchungssatz Eingang | Rückzahlung |
|---|---|---|---|---|
| Überweisung | `bank` | 2800 | Bank an Debitor | Debitor an Bank |
| Bar | `kassa` (neu) | 2700 (EKR 270) | Kassa an Debitor | Debitor an Kassa |
| Karte | `karte` (neu) „Verrechnungskonto Kartenzahlungen“ | 2790 (Praxis, siehe 1.) | Verrechnung Karte an Debitor | Debitor an Verrechnung Karte |
| Sonstiges | `zahlung_sonstige` (neu) „Verrechnungskonto sonstige Zahlungseingänge (Scheck, Gegenverrechnung)“ | **kein Vorschlag** — Grund: kein EKR-Konto passt für Scheck und Aufrechnung zugleich | Verrechnung sonstige an Debitor | umgekehrt |

Fehlt das Konto für eine im Zeitraum vorkommende Art, entsteht wie heute keine Datei, und der
Satz nennt die Art („Kassakonto für Barzahlungen“). Die Spesen des Kartenanbieters und die
Weiterbuchung von den Verrechnungskonten bucht die Kanzlei aus der Abrechnung des Anbieters
(Senklot kennt sie nicht). Handbuch: „Bis das Kassakonto eingetragen ist, entsteht bei
Barzahlungen im Zeitraum keine Datei.“ Prüfungen: Barzahlung → Kassa an Debitor (vorher Bank,
Gegenprobe rot); Karte, Sonstiges, Rückzahlung bar; ohne Konto → `fehlend`; **bleibt gleich:**
Überweisung, Skonto, Mahnkosten wie bisher.

**b) Importaufbau nach BMD NTCS (Paket 4, beide Stapel).** Die Titelzeile nennt die
BMD-Feldnamen statt eigener Wörter:
`satzart;konto;gkonto;belegnr;belegdatum;buchsymbol;buchcode;prozent;steuercode;betrag;steuer;text`.
- `konto` = Personenkonto des Kunden (Kundennummer), ersatzweise die neue Einstellung
  „Debitorennummer für Kunden ohne eigene“ (Vorgabe: der Wert des Debitoren-Sammelkontos — damit
  ändert sich für Betriebe ohne Kundennummern nichts am Inhalt). `gkonto` = Sachkonto (Erlös,
  Anzahlung, Bank, Kassa, …). `buchcode` 1, wenn der Kunde belastet wird (Rechnung,
  Rückzahlung), 2, wenn er entlastet wird (Zahlung, Skonto, Storno). `betrag` brutto, positiv.
- `steuercode`/`prozent`: je Erlös- und Anzahlungskonto aus dem Kontenrahmen; **Vorschlag neu
  „1“ mit dem Satz des Kontos** (statt „M20“/„M00“). Für die Konten mit Übergang der
  Steuerschuld (§ 19 Abs 1a UStG) kein Vorschlag — den Code legt der BMD-Mandant der Kanzlei fest.
- `steuer`: leer lassen; BMD rechnet aus Code und Satz (eine falsche Vorzeichenwahl wäre
  schlimmer als ein leeres Feld; die Quellen nennen unterschiedliche Konventionen).
- `buchsymbol` je Geldkonto einstellbar, Vorschlag AR (Rechnungsstapel), BK (Bank), KA (Kassa),
  sonst leer.
- Kodierung: Windows-1252 (ANSI) als Vorgabe, Einstellung „UTF-8“ für Kanzleien, die das wollen.
- **Umbuchung Debitor an Debitor:** weil `gkonto` ein Sachkonto sein muss, zwei Zeilen über den
  neuen Kontozweck `umbuchung` („Verrechnungskonto Umbuchungen“, kein Vorschlag): Debitor
  (Belegnr. Quellrechnung) buchcode 1 an Verrechnung; Debitor (Belegnr. Zielrechnung) buchcode 2
  an Verrechnung. Summe null, jede Rechnung behält ihren offenen Posten. Fehlt das Konto und
  kommt eine Umbuchung vor → keine Datei, Satz nennt es.
- Handbuch und `docs/grenzen-durchsicht…`: Der Aufbau folgt den BMD-Standardfeldern; die
  Importdefinition legt die Kanzlei in BMD an (Grenze mit Grund: liegt bei jemand anderem).

**c) Anzahlung nach § 19 Abs 2 Z 1 lit a UStG (Verdacht G-1/V-1, Paket 24).**
- Rechnungsstapel: die Anzahlungsrechnung bucht **nichts** mehr (sie steht weiter im
  Ausgangsbuch). Grund: Steuer und Verbindlichkeit entstehen erst mit der Zahlung.
- Zahlungsstapel: eine Zahlung auf eine Anzahlungsrechnung bucht Geldkonto (nach Art, siehe a)
  an das Anzahlungskonto ihrer Steuerbehandlung, **mit** Steuercode/Satz dieses Kontos, am
  Zahlungstag; Rückzahlung umgekehrt. Die Umbuchung bei der Schlussrechnung bleibt, wie sie ist
  (`bmdExport.ts:256–278`).
- Für Kanzleien, die die Bank selbst aus dem Kontoauszug buchen (und den Zahlungsstapel nicht
  importieren), nennt der Exportdialog den Satz: „Zahlungen auf Anzahlungsrechnungen bucht die
  Kanzlei aus dem Kontoauszug auf ‚erhaltene Anzahlungen‘ — die Rechnungsnummer steht im
  Verwendungszweck.“
- Prüfungen: Anzahlungsrechnung im Zeitraum, unbezahlt → keine Zeile (vorher eine Zeile mit
  Steuer, Gegenprobe rot); Zahlung → Geldkonto an Anzahlung mit Code; Schlussrechnung →
  Umbuchung unverändert (bleibt-gleich-Test).

**d) Einnahmen-Ausgaben-Rechnung und Istbesteuerung (G-13, Paket 24).** Neue Einstellung des
Betriebs „Buchhaltung und Umsatzsteuer“ mit drei Werten:
1. *Doppelte Buchhaltung, Umsatzsteuer nach vereinbarten Entgelten (Soll)* — **Vorgabe** für
   jeden bestehenden Betrieb; alles wie heute plus a)–c).
2. *Doppelte Buchhaltung, Umsatzsteuer nach vereinnahmten Entgelten (Ist)* — Stapel wie 1.;
   jede Zahlungszeile trägt die Rechnungsnummer als `belegnr`, damit BMD den offenen Posten
   zuordnet. Der Dialog sagt: „Die Kanzlei führt den Mandanten in BMD als Istversteuerer.“
3. *Einnahmen-Ausgaben-Rechnung (Ist)* — kein Rechnungsstapel (der Knopf nennt den Grund:
   „Bei der Einnahmen-Ausgaben-Rechnung entstehen Erlös und Umsatzsteuer mit der Zahlung.“).
   Stattdessen **Einnahmenstapel**: je Eingang Geldkonto an Erlöskonto des Steuersatzes der
   Rechnung, mit Code und Satz, Betrag brutto; Rückzahlung umgekehrt; Skonto schreibt keine
   Zeile (es fließt weniger, das ist schon die Einnahme); Mahnkosten Geldkonto an Mahnkosten
   ohne Steuer; Umbuchung zwischen Rechnungen mit gleichem Satz schreibt keine Zeile, mit
   verschiedenem Satz Erlös (Satz Quelle) an Erlös (Satz Ziel). Dazu die Liste
   „Einnahmen nach Zahlungstag“ (CSV: Datum, Rechnung, Kunde, Zahlungsart, Brutto, Netto, Steuer,
   Satz, Hinweis) — für Kanzleien ohne BMD.
Netto- und Steueranteil je Eingang mit `cent` aus dem Satz der Rechnung (G-14: eine Rechnung
trägt einen Satz). Prüfungen: Teilzahlung, Rückzahlung, Reverse Charge, Mahnkosten, Umbuchung
gleicher/verschiedener Satz; **bleibt gleich:** alle drei bestehenden Exporte mit Einstellung 1.

### Unsicher / Grenze
- Die BMD-Feldnamen und Codes beruhen auf übereinstimmenden Sekundärquellen, nicht auf einer
  BMD-Spezifikation; ob ein Stapel importiert, zeigt erst der Import in einer BMD-Installation.
  **Grenze bleibt** „vorgebaut bis zum ersten Import“ — Grund: liegt bei jemand anderem (BMD-
  Mandant und Importdefinition der Kanzlei). Mit b) ist die Datei aber nach den BMD-Standard-
  feldern gebaut statt nach eigenen Wörtern.
- Kontonummern 2790 (Karte) und 2700 (Kassa) sind Vorschläge; Vorschläge werden wie heute nur
  auf Anforderung eingesetzt.
- Einstellung 2 (Bilanz + Ist): wie BMD die Ist-Umsatzsteuer aus offenen Posten zieht, habe ich
  nicht belegt gefunden — Grund der Grenze: liegt bei der Kanzlei (Mandanteneinstellung).

### Quellen
- KFS/BW 6 Einheitskontenrahmen (KSW): https://www.steuerverein.at/wp-content/uploads/2019/07/KFSBW6_13072017_RF.pdf ; https://old.ksw.or.at/PortalData/1/Resources/fachgutachten/KFSBW6_13072017_RF.pdf
- FernFH-Lernblatt EKR: https://onlinecampus.fernfh.ac.at/pluginfile.php/223107/mod_resource/content/4/Lernblatt%20-%20Der%20%C3%B6sterreichische%20Einheitskontenrahmen%20-%20Neu.pdf
- FreeFinance, Kartenabrechnungen buchen: https://freefinance.at/anwendung/bankverbindung/kartenabrechnungen-buchen-und-abstimmen.html ; Schwebende Geldbewegungen: https://freefinance.at/buchhaltung/schwebende-geldbewegungen.html
- § 131b BAO / Registrierkassen: https://www.ris.bka.gv.at/eli/bgbl/1961/194/P131b/NOR40186000 ; https://www.wko.at/service/steuern/Registrierkassenpflicht---FAQ.html ; https://www.usp.gv.at/themen/steuern-finanzen/steuerliche-rechte-und-pflichten/registrierkassen/registrierkassenpflicht.html
- Aufrechnung: https://www.wko.at/oe/vertragsrecht/aufrechnung-faqs
- § 19 Abs 2 Z 1 lit a UStG / Anzahlungen: https://findok.bmf.gv.at/findok/volltext?dokumentId=597acaa5-e438-4495-b57e-8384a0a192e3 ; https://www.team-kitzberger.at/anzahlungen/ ; https://billup.at/anzahlungsrechnung-und-schlussrechnung-umsatzsteuer-richtig-ausweisen/
- § 17 UStG: https://www.ris.bka.gv.at/eli/bgbl/1994/663/P17/NOR40143620 ; UStR Rz 2451 ff: https://linda.lindeverlag.at/Dokument/76550_17___/
- UGB-Grenze: https://www.amt.at/news_klienten/juni_2026/anhebung_der_buchfuehrungsgrenze_und_aktivierungswahl_angekuendigt/ ; https://www.illmerpartner.at/content/inhalte/aktuelles/informationen_zum_steuerrecht/sommer_2026/14_08_2026_erleichterungen_geplant_bei_buchf%C3%BChrungsgrenzen/index_ger.html
- BMD-Import: https://www.simplesoft.at/BMD_Hilfe_Wiki/BMD_5_5/Import_Buchungen_und_Personenkonten.pdf ; https://www.simplesoft.at/BMD_Hilfe_Wiki/BUCHHALTUNG/-_-_Tipps_und_Tricks_Buchen-Bilanz.pdf ; http://bmsplus.at/fibu/buch/schn/bmdtxt.html ; https://handbuch.melzer-kassen.com/pdf/16.08/seiten/einrichtung/konfiguration/fibu.pdf ; https://fin-hero.de/knowledge/glossar/bmd-ntcs/ ; https://github.com/krautdawg/apaleo-bmd-export/releases/tag/v0.1.0 ; https://github.com/pfriedrich84/lazy-accountant/issues/14 ; https://docs.cosmoconsult.com/de-de/business-central/bmd-ntcs-interface/3_Features/Export_Import_Documents/SalesDocuments.html

---

## K-2 Haft- und Deckungsrücklass (ÖNORM B 2110)

### Frage
Wovon wird der Deckungsrücklass bei Teilrechnungen und der Haftrücklass bei der Schlussrechnung
bemessen, welche Höhen sind üblich, wann werden sie fällig, wie wirkt die Bankgarantie — und bis
wann darf die Datenbank die alte Grundlage noch annehmen („Toleranz“, G-3)?

### Rechtslage / fachliche Lage
1. ÖNORM B 2110 gilt nur, wenn sie vereinbart ist; sie kann im Vertrag abgeändert werden (ABK;
   Handwerk+).
2. **Deckungsrücklass (Pkt. 8.7.2):** wird von den Abschlagsrechnungen einbehalten, nach den
   Kommentierungen 5 %; er ist „mit Fälligkeit der Schluss- bzw. Teilschlussrechnung durch den
   Haftungsrücklass zu ersetzen“ (Skriptum Uni Wien; EH Legal Update). Ausschreibungen weichen
   ab, etwa 10 % (PEB-AVB). Nach dem OGH entfällt er, wenn eine unbare Sicherstellung (z. B.
   Bankgarantie) gestellt ist (OGH 7 Ob 311/99g). — *gut belegt in der Struktur, Prozentsatz nur
   aus Kommentierungen*.
3. **Haftrücklass (Pkt. 8.7.3):** 2 % vom Rechnungsbetrag der **Schlussrechnung**, also der
   ganzen Leistung (EH Legal Update; Handwerk+); Freigabe „spätestens 30 Tage nach Ablauf der
   Gewährleistungsfrist“, sofern nicht in Anspruch genommen (EH; Handwerk+; die Fassung 2023
   spricht laut Vortrag von „1 Monat“). Gewährleistung für unbewegliche Sachen drei Jahre
   (§ 933 ABGB). Vertragsmuster sehen auch 5 % vor (PEB). — *gut belegt*.
4. **Sicherstellung nach Wahl (Pkt. 8.7.4):** Bargeld, Sparbuch, Bankgarantie oder
   Versicherung; der Verpflichtete wählt (ABK). Die Ablöse eines Rücklasses durch Bankgarantie
   ist damit üblich, sofern der Vertrag sie nicht ausschließt (Handwerk+). — *gut belegt*.
5. Ob der Haftrücklass vom Brutto- oder Nettobetrag rechnet, sagen die gefundenen Quellen nicht;
   es hängt am Vertrag. — *nicht belegt*.

### Was die Software heute tut
- Teilrechnung → Deckungsrücklass, Einzel-/Schlussrechnung → Haftrücklass
  (`src/features/invoices/ruecklass.ts:23–27`); Betrag = Grundlage brutto × % , höchstens die
  Forderung (`:37–41`); Vorschlag Fälligkeit Haftrücklass = Rechnungsdatum + 3 Jahre (`:44–48`).
- Grundlage ist in Wahrheit nur die Summe dieser Rechnung, obwohl das Handbuch „die ganze
  Leistung“ verspricht (Befund G-3, `analyse/4-geld.md:105–138`; Handbuch Z. 4472).
- Fälligkeit des Deckungsrücklasses: ein beim Ausstellen geschätztes Datum; ändern nur über die
  Bankgarantie (G-3).

### Empfehlung (baubar, Paket 24)
- **Haftrücklass-Grundlage = ganze Leistung:** Summe dieser Schlussrechnung plus die gültigen
  (nicht stornierten) Teilrechnungen derselben Baustelle, die sie nennt; Vorschau „Grundlage:
  … € (ganze Leistung)“; `rechnung_anlegen` rechnet dieselbe Summe nach (Vorschlag G-3 a).
  Brutto bleibt die Vorgabe (wie heute); neue Einstellung je Betrieb „Rücklass bemessen von:
  Brutto (Vorgabe) | Netto“, je Rechnung änderbar — weil der Vertrag es bestimmt.
- **Vorgabewerte je Betrieb** (neue Einstellung, Vorschlag ÖNORM): Deckungsrücklass 5 %,
  Haftrücklass 2 %; je Rechnung änderbar; Obergrenze 20 % bleibt.
- **Fälligkeit Deckungsrücklass:** Nach dem Ausstellen der Schlussrechnung bietet die Meldung an:
  „Deckungsrücklässe der Teilrechnungen (… €) mit der Schlussrechnung fällig stellen — fällig am
  {Fälligkeitstag der Schlussrechnung}“, vorgewählt. Umgesetzt über
  `ruecklass_faellig_stellen(p_rechnung, p_tag)` (`security definer`, `set search_path = ''`,
  `revoke … from public, anon`, `grant` an `authenticated`, Rolle Buchhaltung/Spitze; nur nach
  vorn, nur offener Rücklass, nicht für durch Bankgarantie abgelöste) — wie G-3 b.
- **Fälligkeit Haftrücklass, Vorschlag neu:** Ende der Leistung (Leistungszeitraum „bis“,
  sonst Rechnungsdatum) + 3 Jahre + 30 Tage, Hinweistext „Gewährleistung 3 Jahre ab Übernahme,
  Freigabe spätestens 30 Tage danach (ÖNORM B 2110, wenn vereinbart)“. Nur Vorschlag, frei
  änderbar; bestehende Belege bleiben (Altdaten).
- **Toleranz:** `rechnung_anlegen` nimmt die alte Grundlage nur an, wenn der neue Parameter
  `p_ruecklass_grundlage` fehlt (alte App) **und** das Datum vor einem in der Migration
  festgeschriebenen Stichtag liegt: **30 Tage** nach Auslieferung. Danach weist sie mit „Bitte
  die App neu laden“ ab (die Leiste „Neue Fassung“ gibt es). Prüfungen: alte Grundlage vor dem
  Stichtag angenommen, danach abgewiesen; neue Grundlage immer angenommen.
- **Bleibt gleich:** Einzelrechnung und Schlussrechnung ohne Teilrechnungen; Bankgarantie-Ablöse;
  Mahnlauf-Logik.

### Unsicher / Grenze
- Prozentsätze und Brutto/Netto bestimmt der Vertrag; Senklot gibt Vorgaben, keine Pflicht —
  keine Grenze nötig (Einstellung je Betrieb und je Rechnung).
- Den Normtext 8.7 habe ich nicht im Wortlaut gelesen (kostenpflichtig, Austrian Standards).

### Quellen
- Skriptum ÖNORM B 2110 (Uni Wien): https://zivilrecht.univie.ac.at/fileadmin/user_upload/i_zivilrecht/Zoechling-Jud/Karasek/Skriptum_OENORM_B2110_WS_2018.pdf
- EH Legal Update ABGB/ÖNORM: https://www.eh.at/wp-content/uploads/2022/09/EH-Legal-Update_Unterschiede-ABGB-OeNORM-B-2110-EH-20220905.pdf
- OGH 7 Ob 311/99g: https://www.ris.bka.gv.at/JustizEntscheidung.wxe?Abfrage=Justiz&Dokumentnummer=JJT_20000126_OGH0002_0070OB00311_99G0000_000&IncludeSelf=True
- ABK, Sicherstellungen: https://www.abk.at/news/detail/news/sicherstellungen-bei-oeffentlichen-auftraegen/
- Handwerk+: https://handwerk-plus.at/ratgeber/haftruecklass
- PEB-AVB (Abweichung 10 %/5 %): https://www.peb.at/fileadmin/user_upload/20201222_PEB_-Teil_II.A-AVB-B_V1.11_Maerz_2023.pdf
- ÖNORM B 2110 (2023), Vortrag: https://www.schadenconsult.at/wp-content/uploads/2023/10/007_Pochmarski.pdf

---

## K-3 Urlaub: Umrechnung beim Wechsel der Arbeitstage; Hinweis vor der Verjährung

### Frage
Wie wird offener Urlaub umgerechnet, wenn sich die Zahl der Arbeitstage je Woche ändert (Z-10)?
Muss der Arbeitgeber vor der Verjährung hinweisen, und was folgt daraus für die App (Z-12)?

### Rechtslage / fachliche Lage
**Umrechnung**
1. Das Urlaubsgesetz legt einen „in ganzen Wochen zu verbrauchenden ‚kalendarischen‘
   Urlaubsanspruch“ fest; Werktage werden auf die betrieblichen Arbeitstage umgerechnet
   (OGH 9 ObA 20/14b; OGH 8 ObA 35/12y, Rechtssatz: 30 Werktage ins Verhältnis setzen und mit der
   Zahl der Arbeitstage multiplizieren). — *gut belegt*.
2. **Weniger Arbeitstage (z. B. 5 → 3):** Bereits erworbener Urlaub darf beim Wechsel in
   Teilzeit nicht gekürzt werden (EuGH C-486/08 *Zentralbetriebsrat LKH Tirol*, 22.4.2010; EuGH
   C-415/12 *Brandes*, Beschluss 13.6.2013); der OGH ist dem gefolgt (9 ObA 20/14b), die Ansprüche
   bleiben „wertmäßig“ erhalten (Leitner+Leitner-Vortrag). Für die App heißt das: offene Tage aus
   der Zeit vor dem Wechsel bleiben **in Tagen** stehen. — *gut belegt*.
3. **Mehr Arbeitstage (z. B. 3 → 5):** „Bei Hinaufsetzung der wöchentlichen Zahl von
   Arbeitstagen ist das Urlaubsguthaben aliquot aufzuwerten“; auch der bis zum Wechsel schon
   verbrauchte Urlaub wird vor dem Abzug aufgewertet (RS0129703, OGH 9 ObA 20/14b, 8 ObA 80/14v).
   Das Unionsrecht verlangt das nicht (EuGH C-219/14 *Greenfield*, 11.11.2015: Neuberechnung
   nur ab der Erhöhung), das österreichische Recht nach dem OGH schon. — *gut belegt*.
4. Das Urlaubsentgelt richtet sich nach dem Ausfallprinzip (§ 6 UrlG) — für die App ohne Belang,
   sie zählt Tage.

**Hinweis vor der Verjährung**
5. § 4 Abs 5 UrlG: Der Urlaubsanspruch verjährt nach Ablauf von zwei Jahren ab dem Ende des
   Urlaubsjahres, in dem er entstanden ist (so auch `src/lib/time.ts:137–145`).
6. Der Arbeitgeber muss den Arbeitnehmer tatsächlich in die Lage versetzen, den Urlaub zu nehmen,
   ihn auffordern und rechtzeitig auf den Verlust hinweisen; sonst verfällt der Urlaub nicht
   (EuGH C-619/16 *Kreuziger*, C-684/16 *Max-Planck*, 6.11.2018); das gilt auch für die
   Verjährung (EuGH C-120/21, 22.9.2022).
7. Der OGH hat das für § 4 Abs 5 UrlG übernommen: Der unionsrechtlich gesicherte Mindesturlaub
   (vier Wochen) verjährt nur, wenn der Arbeitgeber zum Verbrauch aufgefordert und auf die
   Verjährung hingewiesen hat (OGH 8 ObA 23/23z, 27.6.2023; KPMG, Deloitte, DRdA 2024/21). Die
   **Beweislast trägt der Arbeitgeber** (Grant Thornton). Ob das auch für die fünfte (und
   sechste) Woche gilt, hat der OGH nicht ausdrücklich gesagt (Deloitte; WZP). — *gut belegt;
   offen nur für die fünfte Woche*.

### Was die Software heute tut
- Anspruch in Arbeitstagen „für ganze Urlaubsjahre“; für Teiljahre verweist die Karte auf eine
  Handanpassung (`src/features/users/ArbeitszeitVerlaufKarte.tsx:216`); einen Vorschlag gibt es
  nur für unbezahlten Urlaub (`shared/urlaubAliquot.ts:58–77`).
- Verjährung zieht alte Jahrgänge ab (`src/lib/time.ts:397–408`), gesagt wird es erst danach
  („… heuer verfallen“, `src/features/vacations/VacationsView.tsx:1659–1663`); keine Meldung vorher.

### Empfehlung (baubar, Paket 21)
**Z-10 Umrechnungsvorschlag.** Beim Speichern einer Arbeitszeit mit anderer Zahl an Arbeitstagen
zeigt `ArbeitszeitVerlaufKarte` einen Vorschlag; nichts geschieht von selbst. Reine Funktion
`umrechnungsVorschlag()` in `shared/urlaubAliquot.ts`:
- *Alturlaub* (offene Tage aus abgeschlossenen Urlaubsjahren am Stichtag):
  bei **mehr** Tagen × neu ÷ alt (Aufwertung, RS0129703); bei **weniger** Tagen unverändert
  (Tirol/Brandes).
- *Laufendes Urlaubsjahr:* Anspruch = alter Jahresanspruch × Anteil bis zum Stichtag + neuer
  Jahresanspruch × Anteil ab dem Stichtag (Tage auf halbe gerundet wie bisher); bei mehr Tagen
  werden die vor dem Stichtag genommenen Tage × neu ÷ alt gezählt, bevor sie abgezogen werden
  (RS0129703); bei weniger Tagen bleibt der bis zum Stichtag erworbene Teil in Tagen.
- *Ab dem nächsten Urlaubsjahr:* Jahresanspruch neu.
- Übernommen wird er als Anpassung des Anspruchs und als Eintrag im Anspruchsverlauf (gibt es).
  Text am Vorschlag: „Offener Urlaub aus der Zeit vor dem Wechsel wird nicht gekürzt; bei mehr
  Arbeitstagen wird er aufgewertet (OGH 9 ObA 20/14b).“
- Prüfungen: 5→3 (10 Resttage bleiben 10), 3→5 (6 Resttage werden 10), Wechsel am 1.7.;
  Gegenprobe: ohne Funktion kein Vorschlag; **bleibt gleich:** wer nicht übernimmt, hat den
  heutigen Stand.

**Z-12 Hinweis und Nachweis.**
- Neue Tabelle `urlaub_hinweise` (Person, Urlaubsjahrgang, Tage, Verjährungstag, erteilt am,
  Weg: App/E-Mail/außerhalb, gelesen am, erteilt von); Zeilenschutz nach Betrieb
  (`company_id = (select app.lesebetrieb())`), Datenauskunft und Löschung der Person.
- **Wann:** automatisch zu Beginn jedes Urlaubsjahres für jeden offenen älteren Jahrgang und noch
  einmal **3 Monate vor dem Verjährungstag** (Einstellung je Betrieb „Vorlauf“, Vorgabe 3 Monate,
  mindestens 1 Monat). Startseite und Push der Person; Sammelzeile für die Entscheidenden.
  Die Person bestätigt mit „Gelesen“ (Zeitpunkt wird festgehalten).
- **Vorlagetext** (Anrede nach der Regel der App):
  „Urlaub aus {Jahr}: Sie haben noch {n} Urlaubstage aus dem Urlaubsjahr {Jahr} offen. Bitte
  vereinbaren Sie den Verbrauch rechtzeitig mit {Firma}. Nicht verbrauchter Urlaub verjährt nach
  § 4 Abs 5 Urlaubsgesetz mit Ablauf des {Datum}.“
- **Rechnung:** Ein Jahrgang wird **nur abgezogen, wenn für ihn ein Hinweis festgehalten ist**,
  der spätestens „Vorlauf“ vor dem Verjährungstag erteilt wurde. Sonst bleibt er stehen und die
  Ansicht sagt: „{n} Tage aus {Jahr} — nicht verjährt, weil kein rechtzeitiger Hinweis
  festgehalten ist.“ Das gilt für den ganzen Jahrgang, nicht nur für vier Wochen (sichere Seite,
  weil der OGH die fünfte Woche offengelassen hat).
- **Altdaten:** Für schon abgezogene Jahrgänge kann die Spitze je Person „Hinweis außerhalb der
  App erteilt am …“ (mit optionalem Beleg) nachtragen; ohne Nachtrag erscheinen diese Tage wieder
  als offen. Handbuch und Grenzen-Dokument nennen das mit Grund (rechtlich: OGH 8 ObA 23/23z).
- Prüfungen: Jahrgang mit rechtzeitigem Hinweis verjährt; ohne Hinweis nicht (Gegenprobe: heute
  verjährt er); Hinweis zu spät → verjährt nicht.

### Unsicher / Grenze
- Fünfte/sechste Urlaubswoche: Rechtslage offen; die Empfehlung behandelt sie wie den
  Mindesturlaub (nimmt niemandem etwas weg). Keine Grenze nötig.

### Quellen
- EuGH C-486/08: https://www.bundeskanzleramt.gv.at/dam/jcr:e500e725-0c12-45ea-8368-306117f493e6/rs-c-486-08.pdf
- EuGH C-415/12 Brandes: https://lexetius.com/2013,1787
- EuGH C-219/14 Greenfield: https://www.hensche.de/Arbeitsrecht_Urteile_Urlaubsanspruch_bei_Wechsel_von_Teilzeit_in_Vollzeit_EuGH_C21914_u.html ; https://employmentcasesupdate.co.uk/content/greenfield-v-the-care-bureau-c-219-14.3142d0b218dc44109d9c6d9be4117620.htm
- OGH 9 ObA 20/14b: https://www.ris.bka.gv.at/Dokumente/Justiz/JJT_20140722_OGH0002_009OBA00020_14B0000_000/JJT_20140722_OGH0002_009OBA00020_14B0000_000.html ; RS0129703: https://rdb.manz.at/document/ris.jusr.JJR_20140722_OGH0002_009OBA00020_14B0000_001
- OGH 8 ObA 35/12y: https://www.ris.bka.gv.at/Dokument.wxe?Abfrage=Justiz&Dokumentnummer=JJT_20121024_OGH0002_008OBA00035_12Y0000_000
- Leitner+Leitner, Umstieg Voll-/Teilzeit: https://www.wifiwien.at/images/wmf/downloads/followup/40100/kunesch.pdf ; DRdA 3/2015: https://drda.at/a/357_DRDA_10/24-Der-OGH-als-Retter-des-Gesetzgebers
- EuGH C-619/16, C-684/16 (Pressemitteilung 165/18): https://curia.europa.eu/jcms/upload/docs/application/pdf/2018-11/cp180165en.pdf
- EuGH C-120/21: https://www.lto.de/recht/hintergruende/h/eugh-c-120-21-urlaub-keine-verjaehrung-fehlende-mitwirkung-c-518-20-c-727-70
- OGH 8 ObA 23/23z: https://rdb.manz.at/document/ris.jusr.JJR_20230627_OGH0002_008OBA00023_23Z0000_000 ; https://kpmg.com/at/de/home/insights/2023/10/tpn-urlaubsverjaehrung-aufforderungs-und-hinweispflichten-des-arbeitgebers.html ; https://www.deloitte.com/at/de/services/tax/perspectives/urlaubsverjaehrung.html ; https://www.grantthornton.at/themen/blogs/2023/urlaubsverjaehrung-nach-eu-recht/ ; DRdA 3/2024: https://drda.at/a/414_DRDA_6/21-Keine-Urlaubsverjaehrung-bei-Verletzung-der-Hinweis-und-Aufforderungsobliegenheiten-des-Arbeitgeb

---

## K-4 Annahme über den Link durch Verbraucher: FAGG, Rücktritt, AGB

### Frage
Was muss die Annahmeseite enthalten, wenn eine Privatperson ein Angebot über den Link annimmt?
Welche Texte darf Senklot als Vorlage mitbringen, was trägt der Betrieb selbst ein?

### Rechtslage / fachliche Lage
1. **Anwendbarkeit.** Das FAGG gilt für Fernabsatz- und Außergeschäftsraumverträge zwischen
   Unternehmer und Verbraucher. Wird ein Angebot nach einem Besuch beim Kunden per Link
   angenommen, ist es entweder ein Fernabsatz- oder ein Außergeschäftsraumvertrag — die
   Informations- und Rücktrittsregeln sind in beiden Fällen dieselben (WKO-Broschüre
   Außergeschäftsraumverträge, Stand Oktober 2026). — *gut belegt*.
2. **Informationspflichten (§ 4 Abs 1 FAGG)**, u. a. wesentliche Eigenschaften der Leistung,
   Name/Firma, Anschrift und Kontakt, Gesamtpreis samt Steuern, Zahlungs- und Leistungs-
   bedingungen, Bedingungen und Fristen des Rücktrittsrechts samt Muster-Widerrufsformular
   (Z 8), Hinweis auf anteiliges Entgelt bei vorzeitigem Beginn (Z 10), Hinweis auf das
   gesetzliche Gewährleistungsrecht (WKO-Checkliste Außergeschäftsraum). Wer die
   **Muster-Widerrufsbelehrung (Anhang I Teil A)** richtig ausfüllt, erfüllt die Informations-
   pflicht zum Rücktritt; das **Muster-Widerrufsformular** steht in **Anhang I Teil B** und ist
   für den Verbraucher nicht verpflichtend (WKO-Formular Dienstleistungsauftrag). Anhang I wurde
   durch das VerbRÄG 2026 mit Wirkung 1.10.2026 geändert (RIS-Hinweis). — *gut belegt*.
3. **Rücktrittsfrist:** 14 Tage ab Vertragsabschluss bei Dienstleistungen; der Tag des
   Abschlusses zählt nicht mit. Fehlt die Belehrung, verlängert sich die Frist um 12 Monate
   (WKO). — *gut belegt*.
4. **Beginn vor Fristende (§ 10, § 16, § 18 Abs 1 Z 1 FAGG):** Nur auf **ausdrückliches
   Verlangen** des Verbrauchers (beim Außergeschäftsraumvertrag auf dauerhaftem Datenträger).
   Tritt er dann zurück, schuldet er einen anteiligen Betrag; fehlt das Verlangen, ist die
   erbrachte Leistung „im Rücktrittsfall sogar gratis“. Das Rücktrittsrecht entfällt erst nach
   **vollständiger** Erbringung, wenn der Verbraucher zusätzlich bestätigt hat, dass er das
   weiß (WKO-Broschüre). — *gut belegt*.
5. **Dringende Reparatur (§ 18 Abs 2 FAGG, nicht Abs 1 Z 10):** Kein Rücktrittsrecht, wenn der
   Verbraucher den Unternehmer ausdrücklich zu dringenden Reparatur- oder Instandhaltungsarbeiten
   gerufen hat; **nicht** erfasst sind weitere, nicht ausdrücklich verlangte Leistungen und
   Waren, die nicht unbedingt als Ersatzteile nötig sind (WKO-Broschüre; Kommentar zu § 18). —
   *gut belegt*. Für ein Angebot per Link (geplante Arbeit) greift die Ausnahme in aller Regel
   nicht.
6. **Rücktrittsfunktion (§ 13a FAGG, neu ab 1.10.2026):** Bei Verträgen, die über eine
   Online-Benutzeroberfläche geschlossen werden, muss der Unternehmer während der ganzen
   Rücktrittsfrist eine gut sichtbare, ohne Anmeldung erreichbare Funktion „Vertrag widerrufen“
   (oder gleich eindeutig) anbieten; sie fragt Name, Angaben zum Vertrag und das elektronische
   Kommunikationsmittel für die Bestätigung ab, schließt mit „Widerruf bestätigen“, und der
   Unternehmer sendet unverzüglich eine Eingangsbestätigung auf dauerhaftem Datenträger
   (WKO „Widerrufsbutton“; USP zum VerbRÄG 2026; Kanzleibeiträge). Die Annahmeseite ist eine
   solche Oberfläche. — *gut belegt (Behörde/Kammer), Wortlaut § 13a nicht selbst gelesen*.
7. **Button-Lösung (§ 8 FAGG):** siehe K-8.
8. **Bestätigung (§ 7 Abs 3 FAGG):** Nach Abschluss erhält der Verbraucher eine Bestätigung auf
   dauerhaftem Datenträger mit den Informationen nach § 4 Abs 1 und gegebenenfalls dem Verlangen
   nach § 10 (WKO). — *gut belegt*.
9. **AGB:** Sie werden nur Vertragsinhalt, wenn vor der Annahme auf sie hingewiesen wird und sie
   abrufbar sind; ein Verweis erst auf der Rechnung genügt nicht; online müssen sie „gespeichert
   und wiedergegeben“ werden können (§ 11 ECG; WKO „AGB im Internet“). Ungewöhnliche, nachteilige
   Klauseln gelten ohne besonderen Hinweis nicht (§ 864a ABGB), gröblich benachteiligende sind
   nichtig (§ 879 Abs 3 ABGB), gegenüber Verbrauchern gelten die Klauselverbote und das
   Transparenzgebot (§ 6 KSchG). Die Bundesinnung der Sanitär-, Heizungs- und Lüftungstechniker
   stellt Mitgliedern Muster-AGB und Zusatzblätter für Verbrauchergeschäfte bereit
   (wko.at/wirinstallateure). — *gut belegt*.

### Was die Software heute tut
- Annahmeseite: Kopf mit Kennwerten → Annahme-Blatt (Name, Kästchen „Ich nehme dieses Angebot
  verbindlich an.“, Unterschrift, Knopf „Verbindlich annehmen“) → Angaben → Positionen
  (`src/features/angebotAnnahme/AngebotAnnahmeSeite.tsx:206–262, 323–387`); kein Rechtstext,
  kein Rücktrittshinweis, keine Rücktrittsfunktion; Schnappschuss ohne Rechtstext (Befund A-9,
  `analyse/2-auftragskette.md:269–293`).
- Kundenart „privat/unternehmen“ ist im Kundenstamm vorhanden (`src/types/index.ts:984`).

### Empfehlung (baubar, Paket 22 mit A-8/A-9; Reihenfolge der Seite in K-8)
**Einstellungen des Moduls „Annahme per Link“ (je Betrieb):**
- *Geschäftsbedingungen:* Text oder PDF des Betriebs (kein Mustertext von Senklot). Hinweis am
  Feld: „Muster-AGB und Zusatzblätter für Verbrauchergeschäfte stellt die Bundesinnung ihren
  Mitgliedern auf wko.at bereit.“
- *Rücktrittsbelehrung für Verbraucher:* **vorbelegt** mit dem Wortlaut von Anhang I Teil A FAGG
  (Variante Dienstleistung, Frist ab Vertragsabschluss, mit dem Absatz zum anteiligen Betrag),
  Platzhalter automatisch aus den Firmendaten (Name, Anschrift, Telefon, E-Mail); dazu der Satz
  „Sie können den Vertrag auch über die Funktion ‚Vertrag widerrufen‘ auf dieser Seite
  widerrufen.“ Der Betrieb darf ergänzen; „Auf Muster zurücksetzen“ stellt den Wortlaut wieder her.
- *Muster-Widerrufsformular* (Anhang I Teil B), vorbelegt, als PDF-Anhang.
- Der Wortlaut wird beim Bau **wörtlich aus der RIS-Fassung von Anhang I ab 1.10.2026**
  übernommen und mit Fassungsdatum gespeichert (Prüfung: Text = Referenzdatei).

**Annahmeseite, wenn der Kunde Verbraucher ist** (Kundenart „privat“, oder ohne Angabe und ohne
UID — wie die bestehende Regel für Verzugszinsen):
1. Rechtstexte stehen vor der Erklärung, AGB und Belehrung als aufklappbare Abschnitte samt
   „Als PDF speichern“ (§ 11 ECG); beides wird Teil des Schnappschusses und von der Prüfsumme
   gedeckt (A-9).
2. Kästchen (nicht vorgewählt): „Ich habe die Geschäftsbedingungen und die Belehrung über das
   Rücktrittsrecht gelesen.“ (nur wenn AGB hinterlegt sind; sonst nur Belehrung).
3. Kästchen (nicht vorgewählt, freiwillig): „Ich verlange ausdrücklich, dass {Firma} vor Ablauf
   der Rücktrittsfrist mit den Arbeiten beginnt. Mir ist bekannt, dass ich bei einem Rücktritt
   einen anteiligen Betrag für die bis dahin erbrachten Leistungen zahle und mein Rücktrittsrecht
   bei vollständiger Vertragserfüllung verliere.“ Ohne Häkchen ist der früheste Arbeitsbeginn
   im Planungsfenster der Baustelle der 15. Tag nach der Annahme, mit sichtbarem Hinweis
   (Planung kann darüber, sieht aber die Warnung).
4. E-Mail-Feld (Pflicht für Verbraucher): für Bestätigung (§ 7 Abs 3) und § 13a.
5. Nach der Annahme geht sofort eine Bestätigung per E-Mail hinaus: Angebot als PDF, Nachweis
   der Annahme (Name, Zeitpunkt, Prüfsumme), AGB, Belehrung, Formular, gegebenenfalls das
   Verlangen nach § 10. Scheitert der Versand, steht das im Angebot mit „erneut senden“.
6. **Rücktrittsfunktion § 13a:** Auf der angenommenen Seite steht 14 Tage lang (bei fehlender
   Belehrung 12 Monate + 14 Tage) gut sichtbar der Knopf „Vertrag widerrufen“ → Formular (Name,
   vorbefüllt Angebotsnummer, E-Mail) → Knopf „Widerruf bestätigen“ → Seite „Widerrufen am
   {Datum, Uhrzeit}“ und sofort eine Eingangsbestätigung per E-Mail. Im Büro: Zustand
   „Widerrufen“, Zeile für Buchhaltung und Spitze, Baustelle wird nicht still gelöscht (der
   Ablauf „Annahme zurücknehmen“ wird angeboten). Neue Funktion `angebot_widerrufen` für `anon`
   mit Schlüssel (wie Annahme; Rate-Limit), gespeichert in der bestehenden Annahmetabelle.
7. Für Unternehmer-Kunden bleibt die Seite ohne Belehrung und ohne Widerrufsknopf; die AGB
   stehen auch dort.

### Unsicher / Grenze
- Den Gesetzestext von § 13a FAGG und den neuen Anhang I habe ich nicht im RIS gelesen (Abruf
  gesperrt); die Merkmale beruhen auf WKO und USP. Der Wortlaut wird beim Bau aus dem RIS
  übernommen — kein offener Punkt, ein Arbeitsschritt.
- Inhalt der AGB: **Grenze bleibt** — Grund: liegt beim Betrieb (Vertragsgestaltung, KSchG-
  Prüfung seiner Klauseln); Senklot stellt den Platz, den Nachweis und den Hinweis auf das
  Innungsmuster.
- Ob ein Vertrag „erhebliche Umbaumaßnahmen“ betrifft (Ausnahme vom FAGG) oder eine dringende
  Reparatur (§ 18 Abs 2) ist, entscheidet der Einzelfall; Senklot zeigt die Belehrung im
  Zweifel an (sichere Seite).

### Quellen
- WKO-Broschüre Außergeschäftsraumverträge (Okt. 2026): https://www.wko.at/oe/vertragsrecht/verbraucherrechte-aussergeschaeftsraumvertraege-broschuere.pdf ; Überblick: https://www.wko.at/vertragsrecht/verbraucherrechte-richtlinie-aussergeschaeftsraum ; Checkliste: https://www.wko.at/vertragsrecht/verbraucherrechte-checkliste-aussergeschaeftsraum
- WKO-Formular Widerrufsbelehrung Dienstleistung: https://www.wko.at/ktn/gewerbe-handwerk/berufsfotografie/formular-widerrufsbelehrung-dienstleistungsauftrag-mit-lo-2.pdf ; Rücktritt bei Dienstleistungen im Internet: https://www.wko.at/internetrecht/ruecktrittsrecht-bei-dienstleistungen-im-internet
- FAGG Anhang I (RIS): https://ris.bka.gv.at/Dokumente/Bundesnormen/NOR40279264/NOR40279264.pdf ; § 18 FAGG: https://360.lexisnexis.at/d/rechtsnorm-ris/18_fagg/L-20008847-P18
- § 13a FAGG / VerbRÄG 2026: https://www.wko.at/internetrecht/e-commerce-widerrufsbutton-webshop ; https://www.usp.gv.at/aktuelles/gesetzliche-neuerungen/Bundesgesetzblatt/verbraucherrechtsaenderungsgesetz.html ; https://brandauer-rechtsanwaelte.at/2026/09/08/online-widerruf-schaltflaeche-unternehmen-oesterreich/ ; https://www.chg.at/neue-verbraucherschutzregeln/
- AGB online / § 11 ECG: https://www.wko.at/internetrecht/agb-im-internet--im-detail ; https://www.forum-media.at/allgemeinegeschaeftsbedingungen/inhalt/Vertragsbestimmungen-und-Geschaeftsbedingungen-11-ECG/1087598?print=1
- Muster-AGB der Innung: https://www.wko.at/wirinstallateure/allgemeine-geschaeftsbedingungen ; Zusatzblätter VRUG: https://wko.at/noe/agb/agb-sanitaer-heizungs-lueftungstechnik-zusatzblaetter.docx

---

## K-5 „Wegzeit zählt als Arbeitszeit“

### Frage
Zählt die Fahrt zur Baustelle als Arbeitszeit — vom Betrieb aus, von zu Hause aus? Was davon
soll Senklot als Einstellung je Betrieb abbilden, und wie verträgt sich das mit E63?

### Rechtslage / fachliche Lage
1. **Arbeitsinspektion (Februar 2026):** Im **Baunebengewerbe** — dazu zählt der Installateur —
   beginnt und endet die tägliche Arbeitszeit in der **Arbeitsstätte**, Reisezeiten zählen zur
   Arbeitszeit; im Baugewerbe beginnt sie grundsätzlich auf der Baustelle. Passive Reisezeit
   (vom Arbeitgeber zur Baustelle geschickt) darf nach § 20b AZG die Höchstgrenzen überschreiten.
   — *gut belegt (Behörde)*; dass Installateure dazugehören, ist die übliche Einordnung, die
   Unterlage nennt sie in den Auszügen nicht ausdrücklich.
2. **Wohnung → Baustelle:** Für einen Bauarbeiter ist die Fahrt von der Wohnung zur Baustelle
   Wegzeit, keine Arbeitszeit (OGH 9 ObA 109/03z). Für einen Kundendiensttechniker hat der OGH
   offengelassen, ob die Fahrt von der Wohnung zum ersten Kunden Arbeitszeit ist; wenn ja, wäre
   sie Reisezeit nach § 20b AZG (OGH 9 ObA 8/18v). Für Arbeitnehmer **ohne festen Arbeitsort**
   ist die Fahrt Wohnung–erster/letzter Kunde Arbeitszeit im Sinne der Arbeitszeitrichtlinie;
   über das **Entgelt** dafür sagt die Richtlinie nichts (EuGH C-266/14 *Tyco*, 10.9.2015). —
   *gut belegt*.
3. **Kollektivvertrag Metallgewerbe (Arbeiter):** „Wegzeiten, die nicht in die Arbeitszeit
   fallen“, werden nach Luftlinie vom ständigen Betrieb vergütet (4–7 km: 1½ Stundenlöhne,
   mehr als 7 km: Lohn für die tatsächliche Wegzeit, mindestens 1½); fällt Hin- oder Rückweg in
   die Arbeitszeit, gebührt die Vergütung zur Hälfte; die Wegzeit „kann nicht in die Freizeit
   eingerechnet werden“ (PROGE, KV Metallgewerbe 2025/2026–2027). — *gut belegt*. Der KV kennt
   also beides: Fahrt in der Arbeitszeit (Arbeitszeit) und vergütete Wegzeit außerhalb (keine
   Arbeitszeit, aber Entgelt).

### Was die Software heute tut
- Das Feld „Wegzeit“ sind „zusätzliche Minuten, getrennt von der Arbeitszeit“
  (`src/lib/standardZeitfelder.ts:4`); es zählt nicht in Arbeitsminuten, Saldo und Überstunden
  (`src/lib/time.ts:539`, `src/features/accounting/ueberstunden.ts:70`); nur die Monats-CSV
  zählt es in „Gesamtzeit“ dazu (`src/features/accounting/export.ts:244, 249`).
- Fahrt in der Arbeitszeit gehört nach dem Befund in Von/Bis (Z-14, `analyse/1-zeit-personal.md:423–437`).

### Empfehlung (baubar, Paket 21)
- **Benennen** (wie E-Z14): Hilfe am Feld und Handbuch: „Wegzeit sind Minuten außerhalb von
  Von–Bis, etwa die Fahrt von zu Hause zur Baustelle. Beginnt die Arbeit im Betrieb, gehört die
  Fahrt zur Baustelle in Von–Bis — sie ist Arbeitszeit.“
- **Einstellung je Betrieb** „Wegzeit (Feld) zählt zur Arbeitszeit“ — **Vorgabe: nein** (heutiges
  Verhalten; entspricht der KV-Lage „Wegzeit außerhalb der Arbeitszeit wird vergütet, ist aber
  keine Arbeitszeit“), Wert „ja“ mit **Pflichtfeld „gilt ab“** (Tag, frühestens der erste nicht
  abgeschlossene Monat). Für Einträge ab diesem Tag zählt `travelTime` in Arbeitsminuten, Saldo,
  Überstunden und die Arbeitszeitgrenzen; **vorher nichts** (kein Umrechnen vergangener oder
  abgeschlossener Monate). Abgelegt als Verlauf (`gilt_ab`, Wert), wie der Arbeitszeitverlauf.
- **AZG-Prüfung:** Die Warnungen für Tages-/Wochenhöchstgrenzen weisen gezählte Wegzeit als
  „davon Reisezeit (§ 20b AZG)“ aus und warnen bei 10/12 Stunden nur über die Zeit ohne
  Reisezeit (Reisezeit darf die Höchstgrenzen überschreiten).
- **Monats-CSV:** Spalten bleiben, wo sie sind; „Gesamtzeit“ unverändert (Arbeitszeit +
  Wegzeit, ohne Doppelzählung). Neue Spalte am Ende „Wegzeit zählt zur Arbeitszeit (ja/nein)“
  je Zeile, damit die Lohnverrechnung die KV-Wegzeitvergütung richtig rechnet.
- **E63 bleibt:** Die Abrechnungsbedeutung des Feldes gegenüber dem Kunden (Fahrt verrechnen)
  ändert sich nicht; die Einstellung betrifft nur das Zeitkonto.
- Prüfungen: Eintrag vor „gilt ab“ unverändert, danach mit Wegzeit (Gegenprobe rot);
  abgeschlossener Monat unverändert; Byte-Referenz der CSV nur um die neue Spalte länger.

### Unsicher / Grenze
- Ob ein bestimmter Betrieb die Fahrt von zu Hause als Arbeitszeit behandeln muss, hängt an
  Arbeitsort, Weisung und Dienstvertrag (Tyco/OGH offen) — darum Einstellung je Betrieb, keine
  feste Regel. Die KV-Wegzeitvergütung selbst rechnet die Lohnverrechnung (Grenze mit Grund:
  liegt bei jemand anderem); Senklot liefert die Minuten.

### Quellen
- Arbeitsinspektion, Arbeitszeitregelungen Bau/Baunebengewerbe 2026: https://www.arbeitsinspektion.gv.at/dam/jcr:0632531f-bf9e-4d29-81f3-5fbe236dd467/arbeitszeitregelungen_bau_baunebengewerbe_fokustage_beratungsoffensive_2026.pdf
- § 20b AZG: https://gesetzefinden.at/bundesrecht/bundesgesetze/azg/para-20b ; https://digital.oegbverlag.at/recht/g/10008238,NOR40206208/AZG_Arbeitszeitgesetz/%C2%A7-20b-Reisezeit
- OGH 9 ObA 109/03z: https://www.ris.bka.gv.at/Dokumente/Justiz/JJT_20040317_OGH0002_009OBA00109_03Z0000_000/JJT_20040317_OGH0002_009OBA00109_03Z0000_000.html
- OGH 9 ObA 8/18v: https://www.ris.bka.gv.at/Dokumente/Justiz/JJT_20180724_OGH0002_009OBA00008_18V0000_000/JJT_20180724_OGH0002_009OBA00008_18V0000_000.html
- EuGH C-266/14 Tyco: https://eur-lex.europa.eu/legal-content/de/TXT/?uri=CELEX%3A62014CJ0266
- KV Metallgewerbe (Arbeiter) 2026–2027 und 2025: https://www.proge.at/content/dam/proge/downloads/kollektivvertrag/metallindustrie-und--gewerbe/KV_Metallgewerbe_2026.pdf ; https://www.proge.at/content/dam/proge/downloads/kollektivvertrag/metallindustrie-und--gewerbe/KV_Metallgewerbe_2025.pdf
- WKO, Wegzeiten: https://www.wko.at/gewerbe-handwerk/bau/wegzeiten-sind-keine-arbeitszeit

---

## K-6 Datenschutz: Einsätze auf dem Gerät, gesicherter Schein, Push am Sperrbildschirm

### Frage
Dürfen die eigenen Einsätze von heute und vom nächsten Arbeitstag (Kunde, Adresse, Notiz) für
die Arbeit ohne Netz auf dem Gerät liegen (P-8)? Wie lange darf ein gesicherter, nicht
angekommener Schein samt Unterschrift auf dem Gerät bleiben (P-1)? Darf die Push-Meldung den
Kundennamen am Sperrbildschirm zeigen (Grenze 28)?

### Rechtslage / fachliche Lage
1. **Grundsätze (Art. 5 DSGVO):** Zweckbindung, Datenminimierung (lit c), Speicherbegrenzung
   (lit e), Integrität und Vertraulichkeit (lit f). **Art. 25:** Datenschutz durch Technik und
   datenschutzfreundliche Voreinstellungen — nur die für den Zweck erforderlichen Daten (Leitfaden
   der Datenschutzstelle Liechtenstein). **Art. 32:** angemessene technische und organisatorische
   Maßnahmen; für Endgeräte gehören Verschlüsselung und Zugangssperre zum Mindeststandard
   (Hessischer Datenschutzbeauftragter, Handreichung mobiles Arbeiten; WKO-Merkblatt Datenträger).
   — *gut belegt (Grundsätze)*.
2. **Gerät:** Android-Geräte, die mit Android 10 oder neuer auf den Markt kamen, müssen
   dateibasiert verschlüsseln; Geräte mit sicherer Bildschirmsperre verschlüsseln standardmäßig
   (Android Source, Compatibility Definition). iOS verschlüsselt mit gesetztem Code
   (Sekundärquelle). Browser-Speicher (IndexedDB) ist damit so geschützt wie das Gerät selbst. —
   *gut belegt (Android), belegt mit Unsicherheit (iOS)*.
3. Eine Aussage einer Aufsichtsbehörde zu Inhalten am Sperrbildschirm habe ich nicht gefunden;
   aus Art. 5 Abs 1 lit c und Art. 25 folgt: nur zeigen, was für den Zweck der Meldung nötig ist.
   — *nicht belegt (konkret), abgeleitet aus den Grundsätzen*.
4. Für P-8 gilt die Rechtsgrundlage der Verarbeitung ohnehin (Vertragserfüllung gegenüber dem
   Kunden, Art. 6 Abs 1 lit b; Arbeitsorganisation, lit f); die Frage ist nur das Maß. Der
   eigene Einsatz von heute ist dieselbe Information, die das Kalender-Abo schon aufs Telefon
   legt (Befund P-8, `analyse/3-planung-scheine.md:357–372`).

### Was die Software heute tut
- Startseite und „Mein Einsatzplan“ laden alles vom Server, Zwischenspeicher nur im
  Arbeitsspeicher (P-8, `src/lib/zwischenspeicher.ts:33–52`).
- Ausgangsfach in IndexedDB je Konto mit ganzen Scheinen samt Unterschrift (P-1;
  `src/lib/db/pg/workSheets.ts:600–617`).
- Push „Dein Einsatzplan hat sich geändert“ nennt den **Kundennamen**
  (`shared/notifyLogic.ts:669–683`); die Notfall-Meldung bewusst nur Nummer und Ort (`:685–704`).

### Empfehlung (baubar)
**P-8 (Paket 23) — ja, mit diesen Maßnahmen:**
- Gespeichert werden **nur** die eigenen Einsätze von heute und vom nächsten Arbeitstag:
  Baustellennummer, Kundenname, Adresse, Ansprechpartner mit Telefon, Abrechnungsart,
  Einsatznotiz, Rüstliste — **keine** Preise, keine Kundenhistorie, keine fremden Einsätze.
- IndexedDB-Schlüssel Konto + Betrieb; Einträge mit Tag; beim Start wird gelöscht, was älter
  als der heutige Tag ist; beim Abmelden, beim Kontowechsel und beim Entzug der Rolle Monteur
  alles.
- Anzeige „Stand von 06:42 — ohne Verbindung“.
- Organisatorisch (Handbuch, Einstellungen → Datenschutz, als Pflichtpunkt der TOM des
  Betriebs): „Geräte mit Senklot brauchen eine Bildschirmsperre; geteilte Tablets: nach der
  Schicht abmelden.“ Senklot setzt auf die Geräteverschlüsselung, keine eigene Verschlüsselung
  im Browser (ein Schlüssel im selben Browser schützte nicht mehr als das Gerät, und ohne ihn
  ginge die Arbeit ohne Netz nach dem Neuladen nicht).
- Verzeichnis der Verarbeitungstätigkeiten (Vorlage im Handbuch) um „Offline-Vorrat am Gerät“
  ergänzen.

**P-1 (Paket 5) — Aufbewahrung am Gerät so kurz wie möglich:**
- Der gesicherte Schein bleibt am Gerät, **bis er den Server erreicht hat** — entweder als
  normaler Schein oder, wenn der Server ihn ablehnt, in einem neuen **Klärfach** des Betriebs
  (Tabelle `schein_klaerfaelle`: Kopf, Zeiten, Material, Fotos, beide Unterschriften mit
  Gerätezeit, Ablehnungsgrund; Schreiben nur über eine `security definer`-Funktion für den
  Monteur des Betriebs; Lesen Büro/Spitze; Zeilenschutz nach Betrieb; Datenauskunft und
  Löschung). Nach der Bestätigung des Servers wird die Kopie am Gerät gelöscht.
- Ohne jede Verbindung: höchstens **30 Tage** am Gerät; ab Tag 7 täglich ein Hinweis an den
  Monteur „Ein unterschriebener Schein liegt nur auf diesem Gerät — bitte Verbindung herstellen
  oder als PDF ausgeben“; nach 30 Tagen bleibt er, bis jemand ihn als PDF ausgegeben oder
  ausdrücklich verworfen hat — **kein stilles Löschen** (die Unterschrift ist nicht wiederholbar,
  Art. 17 Abs 3 lit e DSGVO deckt die Aufbewahrung zur Rechtsverteidigung).
- **Schutzregel:** dieselbe wie für das Ausgangsfach (je Konto, beim Abmelden mit Rückfrage) —
  genügt, ergänzt um: die Rückfrage beim Abmelden bietet zuerst „als PDF ausgeben“ an und
  löscht nur nach ausdrücklicher Bestätigung.

**Push am Sperrbildschirm (Paket 23, mit P-7):**
- Vorgabe: **kein Kundenname**. Text: „Dein Einsatzplan hat sich geändert“ — „Heute: 08:00
  2026-014 Graz · Morgen: kein Einsatz“ (Uhrzeit, Baustellennummer, Ort ohne Straße — wie die
  Notfall-Meldung).
- Einstellung je Betrieb „Kundennamen in Push-Meldungen zeigen“ (Vorgabe aus) mit dem Satz:
  „Der Name steht dann auch auf dem gesperrten Bildschirm. Empfehlung: aus, oder am Telefon
  ‚Inhalte auf dem Sperrbildschirm verbergen‘ einstellen.“
- Prüfung: Text ohne Kundenname (Gegenprobe: heute mit); mit Einstellung wie heute.

### Unsicher / Grenze
- Keine. Grenze 28 (Notfall nur Nummer und Ort) bleibt mit ihrem Grund (Datenschutz); die
  Einsatzmeldung wird ihr angeglichen.

### Quellen
- DSGVO (EUR-Lex): https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A32016R0679
- Datenschutzstelle Liechtenstein, Leitfaden Art. 25: https://dss.llv.li/download_file/view/721/403
- HBDI, Handreichung mobiles Arbeiten: https://datenschutz.hessen.de/sites/datenschutz.hessen.de/files/2024-01/handreichung_zum_mobilen_arbeiten_231221.pdf
- WKO, Umgang mit Datenträgern/Privatgeräten: https://www.wko.at/oe/handel/d-09c-umgang-mit-datentraegern-oder-privatgeraeten.pdf
- Android File-based encryption: https://source.android.com/docs/security/features/encryption/file-based ; CDD 9.9: https://android.googlesource.com/platform/compatibility/cdd/+/refs/tags/android-mainline-12.0.0_r97/9_security-model/9_9_full-disk-encryption.md
- iOS (Sekundärquelle): https://www.hexnode.com/blogs/android-device-encryption-vs-ios-device-encryption/

---

## K-7 Beweiswert der Kundenunterschrift bei unverändert erneut gesendetem Schein

### Frage
Trägt die Unterschrift des Kunden als Beleg, wenn ein Schein, den der Server abgelehnt hat,
unverändert erneut gesendet wird — und was sichert den Beweiswert?

### Rechtslage / fachliche Lage
1. Einer elektronischen Signatur darf die Rechtswirkung und die Zulässigkeit als Beweismittel
   nicht allein deshalb abgesprochen werden, weil sie elektronisch ist oder nicht die
   Anforderungen einer qualifizierten Signatur erfüllt (Art. 25 Abs 1 eIDAS-VO). Nur die
   qualifizierte Signatur erfüllt die Schriftlichkeit nach § 886 ABGB (§ 4 SVG). — *gut belegt*.
2. Eine Unterschrift auf dem Tablet ist eine **einfache** elektronische Signatur. Die
   Echtheitsvermutung des § 294 ZPO gilt für unterschriebene Privaturkunden; die frühere
   Verweisung des SigG darauf steht im SVG nicht mehr (Suchauszug zum SVG). Ihr Wert ergibt sich
   in freier Beweiswürdigung (§ 272 ZPO) aus den Umständen. — *gut belegt (Rahmen)*.
3. Was den Wert einer Signatur hebt, beschreibt Art. 26 eIDAS für die fortgeschrittene Signatur:
   eindeutige Zuordnung, Erkennbarkeit jeder nachträglichen Veränderung der Daten. Praxisbeiträge
   nennen Erkennbarkeit von Änderungen und beigefügte Medien als Beweisstütze (TU Wien zum
   digitalen Bautagesbericht; Kustor, Uni Wien). — *belegt mit Unsicherheit (keine Entscheidung
   zum Handwerksschein gefunden)*.
4. Ableitung: Das Erneut-Senden ist kein neuer Unterschriftsvorgang, sondern ein neuer
   Transportversuch. Der Beweiswert hängt daran, dass (a) Inhalt und Unterschriftsbild genau die
   sind, die der Kunde gesehen hat, (b) der Zeitpunkt der Unterschrift erhalten bleibt und nicht
   durch den Eingang überschrieben wird, (c) jede Abweichung erkennbar ist. — *Ableitung, keine
   Quelle*.

### Was die Software heute tut
- Unterschreiben und Einfrieren in einem Vorgang; „Die Gerätezeit in den Unterschriften ist der
  Augenblick vor dem Kunden; `unterschriebenAm` setzt der Server beim Eintreffen“
  (`src/lib/db/pg/workSheets.ts:600–617`).
- Prüfsumme `inhalt_hash` entsteht am Server (`app.schein_hash`,
  `supabase/migrations/20260912210000_scheinpruefsumme.sql:190–227`), nicht am Gerät beim
  Unterschreiben.

### Empfehlung (baubar, Paket 5)
- **„Unverändert erneut senden“ wird gebaut** (Abschnitt „Nicht angekommen“), mit diesen
  Sicherungen:
  1. Beim Unterschreiben berechnet das Gerät eine **Geräteprüfsumme** (SHA-256 über dieselben
     Felder wie `app.schein_hash` plus beide Unterschriftsbilder und Gerätezeiten) und legt sie
     zum Vorgang. Die Rechnung steht in `shared/` (eine Formel für App und Datenbank; danach
     `node scripts/edge-shared-uebernehmen.mjs`).
  2. Beim erneuten Senden liest die App den gesicherten Vorgang **nur** (keine Bearbeitung
     möglich) und sendet ihn mit der Geräteprüfsumme. Die Datenbank rechnet nach; weicht sie ab,
     weist sie ab („Der Schein wurde seit der Unterschrift verändert — bitte neu unterschreiben
     lassen“).
  3. Gerätezeit der Unterschrift bleibt unverändert; zusätzlich gespeichert: „eingegangen am“
     (Server) und „erneut gesendet am … (erster Versuch am …, abgelehnt wegen …)“. Das PDF nennt
     beides: „Unterschrieben am 14.11.2026, 10:12 (Gerätezeit) · beim Betrieb eingegangen am
     16.11.2026, 08:03“.
  4. Ändert der Monteur etwas („Entwurf wieder aufnehmen“), verfallen die Unterschriften (wie im
     Plan, unabhängig von K-7).
- Prüfungen: unveränderter Vorgang wird angenommen; ein Feld geändert → abgewiesen (Gegenprobe);
  Gerätezeit nach dem Erneut-Senden unverändert (bleibt-gleich-Test).

### Unsicher / Grenze
- Eine einfache elektronische Signatur beweist nicht von selbst, wer unterschrieben hat; das gilt
  für jeden Tablet-Schein, nicht nur beim Erneut-Senden. Grenze mit Grund (rechtlich: nur die
  qualifizierte Signatur hat die Wirkung der Unterschrift, § 4 SVG) — schon heute so; im
  Handbuch benennen.

### Quellen
- eIDAS-VO (EU) 910/2014: https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A32014R0910
- § 4 SVG: https://360.lexisnexis.at/d/rechtsnorm-ris/4_svg/L-20009585-P4 ; https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20009585
- oesterreich.gv.at, PDF-Signatur FAQ: https://www.oesterreich.gv.at/de/landingpages/pdf_signatur_services
- Kustor, Elektronische Signatur (Uni Wien 2024): https://unternehmensrecht.univie.ac.at/fileadmin/user_upload/i_unternehmensrecht/Lehre/SS_2024/Kurse/Kustor/2024_Elektronische_Signatur_-_Wahlfachkorb_Computer_und_Recht_.pdf
- Stiftinger, Der digitale Bautagesbericht (TU Wien): https://repositum.tuwien.at/bitstream/20.500.12708/7600/2/Stiftinger%20Matthias%20-%202019%20-%20Der%20digitale%20Bautagesbericht.pdf

---

## K-8 Reihenfolge der Kundenseite; Wortlaut nach zurückgenommener Annahme

### Frage
In welcher Reihenfolge muss die Annahmeseite Informationen und Erklärung zeigen (D2-C13), und
welchen Satz zeigt sie, nachdem der Betrieb eine Annahme zurückgenommen hat (N-A-1, E-F20)?

### Rechtslage / fachliche Lage
1. **§ 8 Abs 1 FAGG:** Bei elektronisch geschlossenen Verträgen, die den Verbraucher zur Zahlung
   verpflichten, muss der Unternehmer **unmittelbar bevor** der Verbraucher seine
   Vertragserklärung abgibt, klar und in hervorgehobener Weise auf die Informationen nach § 4
   Abs 1 Z 1, 4, 5, 14 und 15 hinweisen (wesentliche Eigenschaften, Gesamtpreis samt Steuern,
   zusätzliche Kosten, Laufzeit, Mindestdauer) (RIS-Fassung; gesetzefinden.at; eine Abschrift
   nennt zusätzlich Z 12a — vor dem Bau gegen RIS prüfen). — *gut belegt*.
2. **§ 8 Abs 2 FAGG (Button):** Die Schaltfläche muss gut lesbar „zahlungspflichtig bestellen“
   oder eine gleichartige, eindeutige Formulierung tragen, die auf die Zahlungspflicht hinweist;
   sonst ist der Verbraucher **an den Vertrag nicht gebunden**. Neutrale Beschriftungen genügen
   nicht (Ombudsstelle; verbraucherrecht.at; OGH 4 Ob 5/18s zum Zweck). Ob die Beschriftung
   genügt, entscheidet **allein der Wortlaut auf der Schaltfläche**, nicht der Rest der Seite
   (EuGH C-249/21 *Fuhrmann-2*, 7.4.2022). „Verbindlich annehmen“ sagt „verbindlich“, aber nicht
   „zahlungspflichtig“ — nach diesem Maßstab ist das zumindest zweifelhaft. — *gut belegt
   (Regel); Bewertung von „Verbindlich annehmen“ ist Ableitung*.
3. Zur zurückgenommenen Annahme gibt es keine Vorschrift über den Wortlaut. Rechtlich heikel ist
   nur, dass der Satz keine Rechtsfolge behauptet, die nicht feststeht (z. B. „Ihr Vertrag ist
   aufgelöst“), und den Nachweis der Annahme nicht in Frage stellt. — *nicht belegt (konkret),
   Ableitung*.

### Was die Software heute tut
- Reihenfolge: Kopf → **Annahme-Blatt** → Angaben → Positionen
  (`AngebotAnnahmeSeite.tsx:206–262`); am Handy liegt das Annahme-Blatt rund 1.000 px über den
  Positionen (D2-C13, `pruefung/10-oberflaeche-auftraege.md:95`).
- Knopf „Verbindlich annehmen“, Kästchen „Ich nehme dieses Angebot verbindlich an.“ (`:356, :387`).
- Nach „Annahme zurücknehmen“ bleibt der Link auf „angenommen“ (V-2,
  `analyse/2-auftragskette.md:457–460`); die Rücknahme trägt einen Pflichtgrund
  (`src/features/quotes/AngebotView.tsx:956`).

### Empfehlung (baubar; Reihenfolge Paket 18, Wortlaut Paket 22)
**Reihenfolge (für alle Kunden, nicht nur Verbraucher — schadet Unternehmern nicht):**
1. Kopf mit Kennwerten und Verweis „Zur Annahme ↓“.
2. Angaben (Betrieb mit Anschrift, Telefon, E-Mail; Kunde; Ort der Leistung; Datum, gültig bis;
   Zahlungsbedingungen, Ausführungszeitraum).
3. Positionen, Anmerkungen.
4. Rechtstexte (AGB, bei Verbrauchern Belehrung und Formular — K-4).
5. **Unmittelbar vor der Erklärung, hervorgehoben:** Zusammenfassung „Sie nehmen an:
   Angebot {Nr.} vom {Datum} — {Kurzbeschreibung = Titel/erste Positionen} — Gesamtpreis
   {brutto} € inkl. {Satz} % USt“ (Z 1, 4; Z 5/14/15 entfallen bei einem einmaligen Werkvertrag
   ohne Zusatzkosten, sonst werden sie genannt).
6. Annahme-Blatt: Name, Kästchen (K-4), Unterschrift, Knopf **„Zahlungspflichtig annehmen“**
   (statt „Verbindlich annehmen“); „Ablehnen“ daneben wie heute.
- Gleich bleiben: PDF, Ablehnen, Prüfsumme, alle Pflichtangaben, alte Links gültig.
- Prüfungen: Positionen und Zusammenfassung stehen im DOM vor dem Knopf (Gegenprobe heute rot);
  Knopftext; bleibt-gleich für Ablehnen und Prüfsumme.

**Wortlaut nach zurückgenommener Annahme** (Zustand wird gebaut, wie E-F20):
- Zustandsmarke im Kopf: „Nicht mehr beauftragt“.
- Text: „Sie haben dieses Angebot am {Datum der Annahme} angenommen. {Firma} führt es seit
  {Datum der Rücknahme} nicht mehr als Auftrag. Ihr Nachweis der Annahme (Name, Unterschrift,
  Zeitpunkt) bleibt bei {Firma} gespeichert. Fragen dazu beantwortet {Firma}: {Telefon},
  {E-Mail}.“
- Der interne Grund der Rücknahme erscheint **nicht** auf der Kundenseite.
- War die Rücknahme die Folge eines Widerrufs über die Rücktrittsfunktion (K-4), zeigt die Seite
  stattdessen: „Sie haben den Vertrag am {Datum, Uhrzeit} widerrufen. Die Eingangsbestätigung
  wurde an {E-Mail} gesendet.“
- Prüfung: beide Zustände, Grund nicht im DOM.

### Unsicher / Grenze
- Keine. Der Satz behauptet nur Tatsachen (Annahme, interner Stand, Nachweis) und nennt den
  Ansprechpartner.

### Quellen
- § 8 FAGG: https://gesetzefinden.at/bundesrecht/bundesgesetze/fagg/para-8 ; RIS-Fassung (PDF): https://www.ris.bka.gv.at/geltendefassung/bundesnormen/20008847/fagg,%20fassung%20vom%2026.08.2021.pdf
- Ombudsstelle, Button-Lösung: https://www.ombudsstelle.at/probleme-beim-warenkauf/was-ist-die-button-loesung/
- verbraucherrecht.at: https://verbraucherrecht.at/information-ueber-zahlungsverpflichtung-bei-internetbestellung/64912
- EuGH C-249/21: https://curia.europa.eu/jcms/jcms/p1_3703867/en ; https://cms.law/de/deu/legal-updates/eugh-online-bestellbutton-muss-zahlungspflicht-ausweisen ; https://www.lto.de/recht/nachrichten/n/eugh-c24921-booking-com-buchung-abschliessen-keine-zahlungspflicht-verbraucherschutz

---

## K-9 Urlaubsjahr = Arbeitsjahr; Verfall bei Arbeitsjahr je Person

### Frage
Was ist die gesetzliche Regel für das Urlaubsjahr, wie wird auf das Kalenderjahr umgestellt, und
wie verträgt sich die Einstellung „verfällt an einem festen Tag“ mit je Person verschiedenen
Urlaubsjahren (Z-11, Verdacht Z-6)?

### Rechtslage / fachliche Lage
1. **Regel ist das Arbeitsjahr:** Der Anspruch entsteht im ersten Arbeitsjahr in den ersten sechs
   Monaten anteilig, danach voll; ab dem zweiten Arbeitsjahr mit dessen Beginn (§ 2 Abs 2 UrlG;
   Kommentierung, OGH-Verlag). — *gut belegt*.
2. **Umstellung (§ 2 Abs 4 UrlG):** Durch Kollektivvertrag, Betriebsvereinbarung oder — in
   Betrieben ohne Betriebsrat — schriftliche Einzelvereinbarung kann statt des Arbeitsjahres das
   Kalenderjahr oder ein anderer Jahreszeitraum vereinbart werden. Für den Umstellungszeitraum
   steht ein voller Anspruch und ein zusätzlicher aliquoter Anspruch für die Zeit vom Beginn des
   Arbeitsjahres bis zum Beginn des neuen Urlaubsjahres zu; bei Umstellung durch
   Einzelvereinbarung ist im Rumpfjahr keine Aliquotierung möglich. Zeitpunkt, Rechtsgrundlage
   und Ausmaß im Umstellungszeitraum sind aufzuzeichnen (§ 8 UrlG) (Linde-Datenbank, Umstellung;
   RIS-Fassungen). Macht der KV von der Ermächtigung keinen Gebrauch, braucht es eine BV. —
   *gut belegt*. Ob der KV Metallgewerbe umstellt, habe ich nicht gefunden (Abschnitt XVII
   „Urlaub und Urlaubszuschuss“ nur als Überschrift). — *nicht belegt*.
3. **Verjährung je Urlaubsjahr:** zwei Jahre ab dem Ende des Urlaubsjahres, in dem der Anspruch
   entstand (§ 4 Abs 5 UrlG) — bei Arbeitsjahr also je Person an einem anderen Tag; dazu die
   Hinweispflicht (K-3).
4. **Früherer Verfall:** Die Rechte aus dem UrlG können durch Arbeitsvertrag weder aufgehoben noch
   beschränkt werden, durch KV/BV nur, soweit das UrlG es zulässt (§ 12 UrlG). Ob ein KV eine
   kürzere Verfallsfrist vorsehen darf, ist in der Lehre umstritten (Dissertation Uni Graz,
   „Kollektive Rechtsquellen und Urlaubsrecht“); eine einzelvertraglich „vereinbarte“ frühere
   Verfallsfrist ist nach § 12 UrlG unwirksam, und nach EuGH/OGH verfällt Urlaub ohne Hinweis des
   Arbeitgebers ohnehin nicht. — *gut belegt für den Einzelvertrag, umstritten für den KV*.

### Was die Software heute tut
- Ein fester Jahresbeginn für alle (`companies.urlaub_jahresbeginn`, Vorgabe '01-01',
  `supabase/migrations/20260920100000_urlaubsjahr_beginn.sql:10–24`; die Migration nennt § 2
  Abs 2 als Fundstelle des Arbeitsjahres); die Maske sagt, ein Betrieb mit Arbeitsjahr könne den
  Urlaubsteil nicht verwenden (`src/features/settings/SettingsView.tsx:1036–1050`).
- Übertragsregel „Gesetzliche Verjährung“ oder „Vereinbarter Verfallstag … verfällt an einem
  festen Tag im Folgejahr“ (`SettingsView.tsx:1121–1145`, `src/lib/time.ts:160–169`); der
  Verfallstag zieht Tage ab.

### Empfehlung (baubar, Paket 21; E-Z11 bleibt „ja, als Einstellung je Betrieb“)
- **Einstellung „Urlaubsjahr“:**
  - „Arbeitsjahr je Person (gesetzliche Regel, § 2 Abs 2 UrlG)“ — Vorgabe für **neue** Betriebe.
  - „Fester Tag für alle (Umstellung nach § 2 Abs 4 UrlG)“ mit Tag und **Pflichtangabe der
    Rechtsgrundlage** (Kollektivvertrag / Betriebsvereinbarung / schriftliche Einzelvereinbarung,
    mit Datum) — Aufzeichnung nach § 8 UrlG. Bestehende Betriebe behalten diesen Wert und ihre
    Zahlen (Altdaten); beim nächsten Öffnen der Einstellungen werden sie um die Rechtsgrundlage
    gebeten (Hinweis, keine Sperre).
- **Wechsel fester Tag → Arbeitsjahr:** laufende Jahrgänge bleiben unverändert; das erste
  Arbeitsjahr beginnt am nächsten Eintrittsjahrestag jeder Person mit vollem Anspruch. Keine
  Kürzung von selbst (die Überschneidung begünstigt die Person; eine Kürzung trägt der Betrieb
  bei Bedarf als Anpassung mit Grund ein). Die Ansicht zeigt je Person „Urlaubsjahr bis …“.
- **Wechsel Arbeitsjahr → fester Tag:** die App schlägt je Person den Anspruch des
  Umstellungszeitraums vor (voll + aliquot; bei Einzelvereinbarung ohne Aliquotierung, also
  voll) — als Anpassung, die das Büro übernimmt.
- **„Vereinbarter Verfallstag“ wird zum Erinnerungstag:** Er zieht **keine** Tage mehr ab;
  verjährt wird nur nach § 4 Abs 5 UrlG mit Hinweis (K-3). Der Tag bleibt als „Bitte Resturlaub
  bis {Tag} verbrauchen“ (Startseite der Person, Sammelzeile der Entscheidenden). Bei
  Arbeitsjahr je Person ist er nicht wählbar (er hätte kein gemeinsames Jahr). Betriebe mit
  dieser Einstellung sehen danach mehr Resturlaub — Handbuch und Einstellungen nennen den Grund
  (§ 12 UrlG; EuGH/OGH zur Hinweispflicht).
- Prüfungen: Arbeitsjahr — Anspruch am Jahrestag (Gegenprobe heute 1.1.); fester Tag —
  alle bestehenden `urlaubsStand`-Prüfungen und CSV-Byte-Referenzen unverändert; Verfallstag
  zieht nichts mehr ab.

### Unsicher / Grenze
- Ein Kollektivvertrag mit wirksamer kürzerer Verfallsfrist ist denkbar (Lehre uneins); für ihn
  trägt der Betrieb eine Anpassung mit Grund ein. **Grenze** mit Grund: rechtlich (§ 12 UrlG,
  Wirksamkeit im Einzelfall liegt beim Betrieb).

### Quellen
- § 2 UrlG: https://digital.oegbverlag.at/recht/g/10008376,NOR40144614/Urlaubsgesetz/%C2%A7-2 ; https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10008376 ; https://360.lexisnexis.at/d/rechtsnorm-ris/2_urlg/L-10008376-P2
- Umstellung auf das Kalenderjahr (Linde): https://linda.lindeverlag.at/Dokument/376951/
- Kollektive Rechtsquellen und Urlaubsrecht (Uni Graz): https://unipub.uni-graz.at/obvugrhs/content/titleinfo/222298/full.pdf
- WKO, Verjährung und Verfall: https://www.wko.at/arbeitsrecht/verjaehrung-verfall ; EY Law: https://www.eylaw.at/urlaubsverjaehrung-was-ist-fuer-dienstgeber-in-der-praxis-zu-beachten/
- KV Eisen- und Metallverarbeitendes Gewerbe (Arbeiter) 2024: https://www.wko.at/oe/kollektivvertrag/kollektivvetrag-metall-arbeiter-2024.pdf

---

## K-10 Weniger als verrechnet: der richtige Beleg nach einer Rechnung

### Frage
Wie heißt und wie sieht der Beleg des Leistenden bei Rückgabe oder Preisminderung nach einer
Rechnung aus, wie wird er gebucht, und welche Dokumentart trägt die E-Rechnung?

### Rechtslage / fachliche Lage
1. **„Gutschrift“ im Sinne des UStG ist die Abrechnung durch den Leistungsempfänger** (§ 11
   Abs 7 und 8 UStG); sie setzt das Einverständnis voraus und verliert die Wirkung einer
   Rechnung, soweit der Empfänger widerspricht (BFG RV/7104898/2017 laut Findok). Sie muss als
   „Gutschrift“ bezeichnet sein (§ 11 Abs 8 Z 3 UStG laut Kanzleibeitrag). — *gut belegt*.
2. Ein **Preisnachlass oder eine Rückgabe**, die der Leistende als „Gutschrift“ bezeichnet, ist
   umsatzsteuerlich eine **Minderung des Entgelts**; Aussteller und Empfänger berichtigen Steuer
   bzw. Vorsteuer nach **§ 16 UStG**, im Voranmeldungszeitraum der Änderung (ex nunc); die
   ursprüngliche Rechnung bleibt bestehen (Findok; VwGH Ro 2020/15/0025 laut Kommentar;
   Ratgeber). — *gut belegt*.
3. Eine Rechnungsberichtigung **ohne Bezug auf die zu berichtigende Rechnung ist unzulässig**,
   auch mittels Gutschrift (Findok-Entscheidung). — *gut belegt*.
4. Stornobelege und nachträgliche Preisminderungen des Leistenden „sollten nicht als Gutschrift
   bezeichnet werden“, weil sie keine Gutschrift im Sinne des UStG sind (Steuerberatungs-
   merkblatt Rechnungsmerkmale 2022; Gaedke „Gutschrift oder Rechnungskorrektur“). Das deutsche
   BMF hält die Bezeichnung für unschädlich; eine österreichische Aussage dazu habe ich nicht
   gefunden. — *belegt mit Unsicherheit → sichere Seite: nicht „Gutschrift“ nennen*.
5. **E-Rechnung:** ebInterface kennt als Dokumentart `Invoice`, `InvoiceForAdvancePayment`,
   `InvoiceForPartialDelivery`, `FinalSettlement`, `CreditMemo` (e-rechnung.gv.at). In
   EN 16931/Peppol ist es die Dokumentart 381 (Credit note) mit Bezug auf die vorangehende
   Rechnung (BG-3 „Preceding invoice reference“: Nummer und Datum) — *aus der Norm bekannt, in
   dieser Recherche nicht an einer Primärquelle abgerufen*. Ob ebInterface im `CreditMemo`
   positive oder negative Beträge erwartet, habe ich nicht belegt gefunden. — *nicht belegt*.

### Was die Software heute tut
- Kein Beleg für „weniger“; Weg nur über Storno und Neuausstellung (G-10,
  `analyse/4-geld.md:279–303`); E-Rechnung kennt nur die vier Rechnungsarten
  (`src/features/invoices/ebinterface.ts:88–93`); Stornobuchung im Stapel mit vertauschten
  Konten (`bmdExport.ts:353–372`).

### Empfehlung (baubar, Paket 24, Teil 2 nach E-B3)
- **Name des Belegs: „Rechnungskorrektur“** (nicht „Gutschrift“). Eigene Nummer aus dem
  Rechnungskreis des Betriebs (fortlaufend, wie die Stornorechnung).
- **Inhalt (Pflichtangaben):** Name und Anschrift von Betrieb und Kunde, UID des Betriebs (und des
  Kunden, wo die Rechnung sie trug), Ausstellungsdatum, eigene Nummer, **„Korrektur zu Rechnung
  {Nr.} vom {Datum}“**, Grund („Rücknahme von …“ / „Preisminderung wegen …“), die geminderten
  Positionen mit **negativer** Menge oder negativem Betrag, Netto-Minderung, **derselbe
  Steuersatz wie die Rechnung**, Steuerbetrag der Minderung, Gesamtbetrag der Minderung; bei
  Übergang der Steuerschuld derselbe Hinweis wie auf der Rechnung. Datum der Minderung =
  Ausstellungsdatum (§ 16: Zeitraum der Änderung).
- **Wirkung in Senklot:** mindert Forderung und Zahlstand der Rechnung; ist die Rechnung schon
  bezahlt, entsteht ein Guthaben, für das Rückzahlung und Umbuchung gelten (gibt es). Mahnlauf
  rechnet mit dem geminderten Betrag; Nachkalkulation zieht die Minderung ab; Ausgangsbuch führt
  die Korrektur als eigene Zeile mit negativem Betrag; Belegarchiv enthält das PDF.
- **Buchung (Stapel, Soll-Besteuerung):** `konto` Debitor, `gkonto` Erlöskonto der ursprünglichen
  Rechnung (bei Reverse Charge dessen Konto), `buchcode` 2, Steuercode/Satz der Rechnung,
  Betrag = Minderung brutto, `belegnr` = Nummer der Rechnungskorrektur, Text „Rechnungskorrektur
  {Nr.} zu {Rechnung}“. Optionaler Kontozweck `erloesminderung` (Vorschlag: keiner — fehlt er,
  wird das Erlöskonto genommen). E/A-Rechnung (K-1 d): keine Zeile bei Ausstellung; die
  Rückzahlung bucht Erlös an Geldkonto mit Steuer.
- **E-Rechnung:** ebInterface `DocumentType="CreditMemo"` mit Bezug auf die Originalrechnung
  (Nummer, Datum) — Elementnamen und Vorzeichen werden beim Bau gegen das offizielle
  ebInterface-6.1-Schema geprüft (Schematest in `tests/`, wie für die bestehenden Arten).
- Prüfungen: Korrektur mindert offenen Betrag; bezahlte Rechnung → Guthaben; Stapelzeile mit
  Erlöskonto und Code; XML gegen Schema; **bleibt gleich:** Storno und Neuausstellung, Abweisung
  der negativen Schlussrechnung.

### Unsicher / Grenze
- Vorzeichen und Referenzelement im ebInterface-`CreditMemo` sind nicht belegt; Annahme durch
  e-rechnung.gv.at prüft der Bund. Grenze, bis ein Testeinbringen gelungen ist — Grund: liegt bei
  jemand anderem (Prüfung durch das Bundesportal).

### Quellen
- Findok, Gutschrift/Rechnungsberichtigung: https://findok.bmf.gv.at/findok/?execution=e1s1&segmentId=d6452e56-9a1a-4049-9891-61849b4e3d17
- § 16 UStG: https://www.ris.bka.gv.at/Dokumente/Bundesnormen/NOR12045546/NOR12045546.pdf ; Kommentar: https://www.forum-media.at/ustgkommentar/inhalt/Aenderung-der-Bemessungsgrundlage/969823
- Merkblatt Rechnungsmerkmale 2022: https://www.wirtschafts-pruefung.at/News_und_Links/Steuer_News/Rechnungsmerkmale_Stand_August_2022_barrierefrei.pdf ; Gaedke: https://gaedke.co.at/kanzleinews/gutschrift-oder-rechnungskorrektur/
- Ratgeber Gutschrift/Stornorechnung: https://kalkuel.at/unternehmensratgeber/gutschrift/ ; https://www.informer.eu/de-at/rechnung/gutschrift/
- ebInterface Dokumentarten (e-rechnung.gv.at): https://www.erechnung.gv.at/erb/en_GB/tec_formats_ebinterface ; WKO AK E-Billing 2025 (Teilgutschrift/Storno): https://www.wko.at/oe/netzwerke/protokoll-ak-e-billing-20250218.pdf ; USP E-Rechnung: https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/weitere-informationen-zur-umsatzsteuer/vorsteuerabzug-und-rechnung/e-rechnung.html

---

## Übersicht

| K | Befund | Empfehlung in einem Satz | Paket | Beleg |
|---|---|---|---|---|
| K-1 | G-4 | Neue Kontozwecke Kassa, Karte (Verrechnung), sonstige Zahlungen; Geldkonto nach Zahlungsart, fehlt es, keine Datei. | 4 | gut belegt (Recht), Unsicherheit bei Kontonummern |
| K-1 | Grenze 31 | Stapel mit BMD-Standardfeldern (`konto`/`gkonto`/`buchcode`/`steuercode` 1 + `prozent`), Umbuchung über Verrechnungskonto in zwei Zeilen. | 4 | belegt mit Unsicherheit |
| K-1 | Verdacht G-1/V-1 | Anzahlungsrechnung bucht nichts; die Zahlung bucht Geldkonto an Anzahlung mit Steuer am Zahlungstag (§ 19 Abs 2 Z 1 lit a UStG). | 24 | gut belegt |
| K-1 | G-13 | Einstellung Soll/Ist/E-A-Rechnung; bei E/A Einnahmenstapel und Einnahmenliste statt Rechnungsstapel. | 24 | gut belegt (§ 17), Unsicherheit bei BMD-Ist |
| K-2 | G-3 | Haftrücklass von der ganzen Leistung, Vorgaben 5 %/2 % je Betrieb, Deckungsrücklässe mit der Schlussrechnung fällig stellen, Toleranz 30 Tage. | 24 | gut belegt (Struktur), Prozentsätze aus Kommentierungen |
| K-3 | Z-10 | Vorschlag: bei mehr Arbeitstagen offenen Urlaub aufwerten, bei weniger nicht kürzen, laufendes Jahr anteilig. | 21 | gut belegt |
| K-3 | Z-12 | Hinweis zu Beginn des Urlaubsjahres und 3 Monate vor Verjährung, mit Nachweis; ohne festgehaltenen Hinweis wird nichts abgezogen. | 21 | gut belegt |
| K-4 | A-9 | AGB-Platz und vorbelegte Muster-Widerrufsbelehrung/-formular, § 10-Verlangen, Bestätigungsmail, Rücktrittsfunktion „Vertrag widerrufen“ (§ 13a FAGG). | 22 | gut belegt (Kammer/Behörde) |
| K-5 | Z-14 | Benennen; Einstellung „Wegzeit zählt zur Arbeitszeit“ (Vorgabe nein) mit „gilt ab“, ohne Rückwirkung, Reisezeit in AZG-Warnung getrennt. | 21 | gut belegt |
| K-6 | P-8 | Eigene Einsätze heute/nächster Arbeitstag minimal am Gerät, Löschen nach dem Tag, beim Abmelden und Kontowechsel; Bildschirmsperre als TOM. | 23 | gut belegt (Grundsätze) |
| K-6 | P-1 | Gesicherter Schein bis zum Server (normal oder Klärfach), ohne Netz höchstens 30 Tage mit Hinweisen, nie still gelöscht. | 5 | Ableitung aus Art. 5/17/32 DSGVO |
| K-6 | Grenze 28 | Einsatzplan-Push ohne Kundennamen (Nummer, Ort); Einstellung je Betrieb, Vorgabe aus. | 23 | nicht belegt (konkret), aus Art. 5/25 abgeleitet |
| K-7 | P-1 | „Unverändert erneut senden“ mit Geräteprüfsumme ab Unterschrift, nur lesen, Gerätezeit bleibt, Eingang getrennt vermerkt. | 5 | belegt mit Unsicherheit |
| K-8 | D2-C13 | Angaben, Positionen, Rechtstexte, Zusammenfassung mit Gesamtpreis, dann Annahme mit Knopf „Zahlungspflichtig annehmen“. | 18 | gut belegt |
| K-8 | N-A-1 | Kundenseite „Nicht mehr beauftragt“ mit neutralem Tatsachensatz, Nachweis bleibt, Kontakt; Widerruf eigener Zustand. | 22 | Ableitung |
| K-9 | Z-11, Z-6 | Arbeitsjahr als Regel für neue Betriebe, fester Tag nur mit Rechtsgrundlage; Verfallstag zieht nichts mehr ab, wird Erinnerung. | 21 | gut belegt (Einzelvertrag), umstritten (KV) |
| K-10 | G-10 Teil 2 | Beleg „Rechnungskorrektur“ mit Bezug, negativen Positionen, Steuersatz der Rechnung; Stapel Erlös an Debitor; E-Rechnung `CreditMemo`. | 24 | gut belegt (UStG), nicht belegt (ebInterface-Details) |
