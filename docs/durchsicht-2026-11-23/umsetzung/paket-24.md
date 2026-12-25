# Paket 24 — Geld: Umsetzung

Teil 1: G-17, N-G-6 (E-B7), G-7 mit G-8. Teil 2 und Teil 3: siehe unten.

## G-17 — das PDF eines Belegs ist wieder herstellbar

**Gebaut.** `belegFestlegen` (`src/lib/belegLayout.ts`) setzt Erstellungsdatum (Tag des Belegs, 12:00
Weltzeit, als fester Text — ein `Date` schriebe jsPDF in der Zeitzone des Geräts) und Dateikennung
(aus Betrieb, Belegart, Nummer, Tag) in Rechnung, Stornorechnung, Mahnung und Angebot.

**Prüfung.** `belegPdfFest.test.ts`: jeder der vier Belege Monate später und in einer anderen Zeitzone,
mit echtem Zufall — dieselbe Prüfsumme. **Gegenprobe:** ohne `belegFestlegen` alle vier rot.

**Belegreferenz.** Bewusst und einmalig neu geschrieben: `rechnung.pdf`, `stornorechnung.pdf`,
`mahnung.pdf`, `belegarchiv.zip`. Nachweis „Textstrom und Aussehen gleich“, alte gegen neue Datei:

| Datei | ohne `/CreationDate` und `/ID` | Seiten bei 110 dpi gerastert |
|---|---|---|
| `rechnung.pdf`, `stornorechnung.pdf`, `mahnung.pdf` | Byte für Byte gleich, gleiche Länge | Bildpunkt für Bildpunkt gleich |
| `belegarchiv.zip` | dieselben sechs Einträge; vier PDFs bis auf diese zwei Angaben gleich, CSV und Hinweise gleich | — |

Die übrigen sechs Prüfsummen sind unverändert.

**Grenze.** Gleich nur bei gleichen Stammdaten und gleicher Gestaltung; Mails von vorher lassen sich
nicht nachrechnen (Altdaten). Im Grenzen-Dokument berichtigt.

## N-G-6 — „Überfällig“ entsteht beim Lesen (E-B7)

**Gebaut.** Die App schreibt das Wort nicht mehr (`updateInvoiceStatus` ist weg). `standHeute`
(`shared/forderungen.ts`) rechnet „Offen“/„Überfällig“ aus Fälligkeit und Rest; `mitStandHeute` in der
Datenschicht setzt es an jede geladene Rechnung. In der Datenbank steht dieselbe Regel als
`app.rechnungsstand_heute` (`20261227010000_rechnungsstand_heute.sql`) für die zwei Funktionen, die das
Wort hinausgeben. Der Bestand bleibt, wie er ist; eine ältere App-Fassung darf weiter schreiben.
„Teilbezahlt“ bleibt „Teilbezahlt“ — dass auch dort Verzug ist, sagt wie bisher `istUeberfaellig`.

**Eine Folge.** Ein gespeichertes „Überfällig“ zählt vor dem Zahlungsziel nicht mehr. Die Datenbank lässt
es seit H5 ohnehin nicht zu; vorkommen kann es nur im Altbestand.

**Lesestellen, gezählt vor dem Bau.**

| Wo | Zahl | Was |
|---|---|---|
| Abfragen der App auf Rechnungen | 14 | Arbeitsstand (Köpfe und mit Positionen), letzte Rechnungen, gemahnte, Garantien, Zeitraum, nach Kennung, Baustelle, Baustellen, Kunde (`rechnungen_des_kunden`), Suche, Nummern, Kontoauszug zweimal. Zwölf geben den Stand gerechnet weiter; Garantien und Nummern brauchen ihn nicht |
| Anzeigen, die schon rechneten | 11 | Akte der Baustelle (Überblick, Sprungleiste, Weg), Fenster und Liste der Rechnungen, Lesesicht, Kundenakte (zweimal), offene Posten des Kunden, Mahnlauf, Startseite |
| Anzeigen, die das gespeicherte Wort zeigten | 5 | Rechnungsliste (Auswahl „Offen“/„Überfällig“), Weg der Baustelle, Schein („verrechnet auf …“), Ausgangsbuch, `Mahnungen.csv` im Belegarchiv — jetzt gerechnet |
| Funktionen der Datenbank | 31 | siehe unten; zwei geben das Wort hinaus: `schein_verrechnung`, dazu ganze Zeilen `person_auskunft` — beide geändert. `rechnungen_des_kunden` und `suche_invoices` geben ganze Zeilen an die App, die sie rechnet |
| Teilindex | 1 | `invoices_offen` über alle drei offenen Stände — kein Unterschied |
| Edge Functions | 3 | `startseite-forderungen` (rechnet mit derselben Datei), `beleg-mail` (fragt nur Bezahlt/Storniert), `daten-ausleitung` (Rohzeilen) |

Die Funktionen, die den Stand lesen und „Offen“ und „Überfällig“ nicht unterscheiden: `app.` ausgabe_alt_abgerechnet,
ausgegebenes_material_kern, baustelle_abschluss_zaehlen, beleg_nur_einmal, eine_schlussrechnung,
mahnkosten_passt, pauschale_nur_einmal, rechnung_beginnt_offen, rechnung_eingefroren,
rechnung_ohne_rest_beglichen, retoure_rahmen_rechnen, scheine_verrechnet_kern, skonto_passt,
skonto_vor_storno, storno_braucht_grund, stornorechnung_fest, vorrechnungen_pruefen; `public.`
beleg_versand_vorbereiten, guthaben_umbuchen, kontoauszug_verbuchen, offene_posten, rechnung_anlegen,
rechnung_ersetzen, rechnung_stornieren, rechnung_storno_aufheben, schlussrechnungen_ohne_abzug,
stornorechnung_ausstellen. Drei schreiben oder prüfen das Wort und bleiben für ältere Fassungen:
`app.zahlstand_setzen`, `app.ueberfaellig_nach_frist`, `public.mahnung_festhalten`.

**Prüfung.** `rechnungLesestellen.test.ts` hält jede Abfrage fest und dass niemand das Wort schreibt;
**Gegenprobe:** ohne `mitStandHeute` im Kontoauszug rot, ein erfundener Fall wird gefunden.
`rechnungsstandHeute.test.ts` und `scheinErsatz.test.ts` (Datenbank): App und Datenbank nennen über 23
Rechnungen dasselbe, Lesen schreibt nichts, die ältere Fassung darf schreiben. **Bleibt gleich:**
`belegReferenz.test.ts` (Ausgangsbuch und Archiv unverändert), `InvoicesView`, `mahnlauf`.

**Grenze.** Die Datenausleitung des ganzen Betriebs gibt die gespeicherten Zeilen, also auch den
gespeicherten Stand: sie ist die Kopie der Daten, nicht ihre Auswertung (fachlich; Fälligkeit und Zahlungen
stehen daneben).

## G-7 — eine Mahnung zurücknehmen

**Gebaut.** `mahnung_zuruecknehmen` (`20261227020000_mahnung_zuruecknehmen.sql`) nimmt die jüngste gültige
Mahnung mit Pflichtgrund zurück und stellt die Rechnung auf den Stand davor. Die Zeile bleibt (Tag, Grund,
Person; Verlauf, Datenauskunft, Löschen einer Person). Oberfläche: „Zurücknehmen …“ im Fenster der Rechnung,
Kennzeichen am Schreiben und im Belegarchiv. Wer mahnen darf, darf zurücknehmen; der Support nicht.

**Alte Stufen ohne Zeile in `mahnungen`.** Reihenfolge: vorige gültige Zeile; sonst `stand_vorher`, das jedes
Mahnen ab jetzt festhält; sonst eine Stufe tiefer mit leerem Tag, leerer Frist und leeren Spesen. Eine
Stufe ganz ohne Schreiben lässt sich nicht zurücknehmen — es gibt nichts, woran der Vermerk stünde.

**Wer Mahnungen liest.** Zwei Wächter mit Listen „rechnet“ und „nennt alle“: `tests/unit/mahnungenLesestellen`
(App: zwei Abfragen, vier Leser) und `tests/supabase/mahnungenLesestellen` (Endstand der Datenbank: fünf
Funktionen rechnen, zwei nennen alle, zwei tragen nur das Wort, eine Sicht).

**Ältere App-Fassung.** Sie rechnet zurückgenommene Kosten noch mit; die Datenbank weist das Schreiben ab.
Falsch gefordert wird nichts, nach dem Neuladen geht es.

## G-8 — offene Mahnkosten bleiben sichtbar

**Gebaut.** `mahnkosten_offen()` (`20261227030000_mahnkosten_offen.sql`) nennt bezahlte Rechnungen, deren letzte
gültige Mahnung mehr fordert, als an Mahnkosten einging. Abschnitt „Rechnung bezahlt, Mahnkosten offen“
unter „Zu mahnen“, Auswahl „Mahnkosten offen“, Zeile in Liste und Fenster. „Zahlung eintragen“ füllt den Betrag
vor; „Verzichten …“ ist ein Vermerk mit Grund an der Rechnung, keine Buchung, und lässt sich aufheben.

**Anders als im Papier: gerechnet statt gespeichert.** Eine Spalte `mahnforderung_offen` wäre für den Bestand
leer gewesen oder hätte ihn umgeschrieben, und sie wäre neben `app.mahnforderung` eine zweite Rechnung
desselben Betrags. So erscheinen auch die Fälle von früher.

**Bleibt gleich.** Mahnlauf, „Offen“ und „Überfällig“ zählen diese Beträge nicht (eigener Fall in `InvoicesView`).

**Leistungsbudget.** Die Rechnungsansicht lag damit bei 135,8 von 135 KB. Die Grenze bleibt; Storno-Rückfragen
und die neuen Rückfragen laden beim ersten Öffnen nach — 134,4 KB. Für den Rest des Pakets sind es 0,6 KB.

## Prüfungen zu N-G-6, G-7 und G-8 an der Datenbank

Gelaufen in einem eigenen Probecontainer mit dem Schema der örtlichen Datenbank und den drei Migrationen,
**nicht** in der gemeinsamen Datenbank (dort lief Paket 23). Ohne Realtime, Speicher und Edge Functions.

| Was | Ergebnis | Gegenprobe |
|---|---|---|
| N-G-6: acht Dateien rund um Rechnung, Zahlung, Schein | 84 grün | Funktionen auf das gespeicherte Wort zurück: 2 rot |
| G-7, G-8: `mahnungZuruecknehmen`, `mahnkostenEinModell`, `mahnungenLesestellen` | 28 grün | ohne den Filter auf zurückgenommene: 4 rot |
| App: `InvoicesView` | 446 grün | Oberfläche von vorher: 9 der 12 neuen rot; ohne `gueltigeMahnungen`: 3 rot |
| App: Rechnen, Archiv, Wächter | grün | ohne `gueltigeMahnungen`: 4 rot |

`modulGeld`, `personLoeschen` und `supportEinblickWaechter` sind bewusst nachgezogen: Zahlungsziel in der Zukunft,
neuer Zähler der Auskunft, neue lesende Funktion (im Einblick dasselbe wie im Betrieb).

# Teil 2

## G-11 — Zahlungsziel, Skonto und Nachlass je Kunde

**Gebaut.** Fünf Spalten am Kunden (`20261227050000_kunden_konditionen.sql`), leer heißt „wie der Betrieb“, Skonto
0 % heißt „keiner“. Gepflegt in Kundenliste und Akte, gewählt beim Zusammenführen (Satz und Frist je als
eine Wahl), genannt im Verlauf, geleert beim Löschen der Person. Rechnung: `kundenVorgabe`
(`src/features/invoices/konditionen.ts`) setzt Zahlungsziel und Skonto vor den Betrieb; die Vorschau sagt „laut Kunde“,
eine Abweichung misst sich am Kunden. Angebot: der Nachlass des Kunden, sichtbar bei den Summen, mit „weglassen“.

**Anders als im Papier: der Nachlass nur nach Aufwand.** Bei Pauschale, Einheitspreis und Anzahlung steht der Preis im
Angebot, das den Nachlass schon trägt. Ein zweiter Abzug auf der Rechnung widerspräche dem Vereinbarten.

**Wann nichts überschrieben wird.** Was von Hand geändert ist, bleibt beim Neu-Zusammenstellen; der Ersatz einer
stornierten Rechnung übernimmt deren Angaben; ein geöffneter Angebotsentwurf behält, was er trägt.

**Grenze 36 geprüft.** Keine Sätze je Kunde, keine Beträge in „Zu verrechnen“ — nichts nachzuziehen, im
Grenzen-Dokument steht der Grund.

**Nachtrag: Übernahme aus einer Datei** (`20261227100000_kunden_einspielen_konditionen.sql`). `kundenCsv.ts` liest
Zahlungsziel, Skonto, Skontofrist, Nachlass und dessen Bezeichnung, mit denselben Grenzen und Sätzen wie das
Formular; Fehler stehen je Zeile im Probelauf, die Vorschau nennt die Werte, die Vorlage hat die Spalten. Die
Übernahme legt nur neue Kunden an: an bestehenden ändert sie nichts. Eine 0 bei Nachlass oder Frist heißt
„nichts vereinbart“ (so schreiben es Altprogramme), Skonto 0 % heißt wie in der Akte „bekommt keinen“.

**Nachtrag: der Kunde ist beim Klick noch nicht da.** Wer bei langsamem Netz gleich zusammenstellte, bekam eine
Rechnung ohne den Nachlass und ohne die UID, ohne Hinweis. Fehlt der Kunde der Baustelle, wird er beim
Zusammenstellen geholt (`kundenDazu`); geht das nicht, sagt es die Vorschau, und noch einmal zusammenstellen holt
ihn nach.

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `konditionen`, `kundenZusammenfuehren` (App) | grün | siehe nächste Zeile |
| `InvoicesView`, `QuotesView`, `KundenakteView`, `CustomersView` | grün | Vorgabe des Kunden ausgeschaltet: 13 der 17 Fälle rot |
| `InvoicesView` (Kunde kommt erst beim Klick, Laden scheitert) | grün | ohne das Nachholen: beide rot |
| `kundenCsv`, `KundenImport` | grün | ohne die Änderung an `kundenCsv.ts`: 3 rot |
| `kundenEinspielen` (Probecontainer) | 6 grün | ohne die Migration: Felder leer, rot |
| `kundeUmbenennenFelder`, `kundenZusammenfuehren` (Probecontainer) | 27 grün | ohne die Migration: Spalten fehlen, rot |

**Leistungsbudget.** Die Ansicht lag mit den neuen Feldern bei 135,7 KB. Was „Zeitraum zusammenstellen“ zeigt
(`ExportErgebnis.tsx`), kommt jetzt mit den Dateien des Exports in deren vorhandenem Baustein: 119,8 KB. Gesamt
260 von 260 Bausteinen — ein weiterer eigener Baustein ginge nur, wenn ein anderer wegfällt.

## G-12 mit N-G-3 — Zählung der Rechnungsnummern je Betrieb

**Gebaut.** `companies.nummernschema` (`20261227060000_nummernschema.sql`) hält je Jahr „ab“ die erste Nummer und
„durchlaufend“; leer heißt wie bisher. `app.rechnungskreis` sagt Kreis und Beginn, `app.rechnungsnummer_text` baut die
Form, der durchlaufende Kreis zählt mit Jahr 0 und ohne Jahr in der Nummer. App: `schemaIm` und `nummernTeile`
(`src/lib/praefixe.ts`) für Vorschlag, Lückenprüfung (auch Belegarchiv) und Kontoauszug. Einstellung: Karte
„Zählung der Rechnungsnummern“.

**Anders als im Papier: geplant statt gesperrt.** Das Papier ließ nur am Jahreswechsel umstellen — also am
1. Jänner vor der ersten Rechnung. Jetzt legt die Datenbank fest, ab wann es gilt: heuer, solange heuer nichts
ausgestellt ist, sonst ab dem nächsten 1. Jänner. Umstellen und Nummer ziehen warten aufeinander.

**N-G-3.** Die Abweisung nennt die Nummer, die gezogen wird. Wer genau diese wünscht, bekommt sie jetzt auch am
Anfang eines Kreises. Fünfstellige Nummern standen in der Meldung als „####“ — mit berichtigt.

**Ältere App-Fassung.** Sie schlägt im neuen Schema noch die alte Form vor; die Rechnung trägt die Nummer der
Datenbank.

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `nummernschema` (Probecontainer; Jahreswechsel, Rechte, gleichzeitig) | 11 grün | `naechste_nummer_kern` in alter Fassung: 6 rot |
| sechs Dateien rund um Nummer und Rechnung (Probecontainer) | 44 grün | bleibt gleich |
| `kontoauszugAbgleich`, `buchhaltungExport`, `invoiceNumbers`, `SettingsView` | grün | Einstellung in der App übergangen: 8 rot |

## Grenzen 29 und 30 — Zahlstand neu rechnen, kein Rechnungsdatum vom Gerät

**Gebaut** (`20261227070000_rechnung_fristen_und_zahlstand.sql`).

- **Grenze 30.** Die App schickt `zahlungsziel_tage` und `skonto_tage`; `app.rechnungsfristen` rechnet Zahlungsziel
  und Skontofrist ab dem Tag der Datenbank, `rechnung_ausstellen` und `rechnung_ersetzen` geben sie zurück, und so
  stehen sie auf dem PDF. Weicht der Tag des Geräts ab, sagt es eine Meldung nach dem Ausstellen.
- **Eine Ausnahme mit Absicht:** ist das Leistungsende der heutige Tag des Geräts oder die Frist des Haftrücklasses
  daraus vorgeschlagen, geht der Tag mit, und die Datenbank weist bei falscher Uhr ab wie bisher — sonst stünde ein
  falscher Tag eingefroren auf dem Beleg.
- **Grenze 29.** `zahlstand_neu_rechnen` ruft für eine Rechnung dieselbe Funktion wie jeder Eingang. Der Handgriff steht
  nur, wo er etwas ändert: offen, nicht storniert, Rest null.
- **Ältere App-Fassung:** schickt weiter Tage und bekommt dasselbe Ergebnis wie bisher (eigener Test).

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `rechnungsdatumServer`, `schlussOhneRest` (Probecontainer) | 15 grün | Fristen und Nachrechnen ausgeschaltet: 6 rot |
| `InvoicesView` | 460 grün | Tag des Geräts auf dem PDF, Handgriff weg: 2 rot |

## G-9 mit K-1 c — was die Kanzlei schon hat, Anzahlung bucht mit der Zahlung

**G-9 gebaut** (`20261227080000_export_uebergaben.sql`).

- `export_uebergaben`: Datei, Zeitraum, Tag, Person und die Rechnungen, deren Gegenbuchung ohne Stornorechnung darin
  stand. `export_nachtraege`: jede Zahlung, die in einem übergebenen Zahlungsstapel erfasst, geändert oder gelöscht
  wird, mit altem und neuem Stand — ein Auslöser schreibt sie, gleich über welchen Weg.
- `export_uebergeben` vermerkt mehrere Dateien unteilbar und weist ab, wenn sich Zahlungen oder Storni seit dem
  Zusammenstellen geändert haben. `export_uebergabe_zuruecknehmen` nimmt mit Grund zurück, `zahlung_loeschen` verlangt
  im übergebenen Zeitraum einen Grund.
- Ein Storno bucht einmal: Ist seine Gegenbuchung übergeben, bleibt sie an ihrem Tag, der Zeitraum der später
  entstandenen Stornorechnung nennt sie nur. Der übergebene Zeitraum sieht beim zweiten Mal gleich aus (eigener Test).
- Datenauskunft und Löschen einer Person kennen beide Tabellen.

**K-1 c gebaut.** `ANZAHLUNG_BUCHT_MIT_ZAHLUNG_AB` (1.1.2027, `bmdExport.ts`): Anzahlungsrechnungen ab diesem Datum
buchen im Rechnungsstapel nichts, ihre Zahlung bucht Geldkonto an Anzahlungskonto mit Steuercode, Rückzahlung und
Umbuchung umgekehrt. Es zählt das Datum der Rechnung, nicht das der Zahlung: so bucht jede Anzahlung nach einer Regel.

**Anders als im Papier:** nur abgelaufene Zeiträume lassen sich vermerken; auch nachträglich ERFASSTE Zahlungen sind
Nachträge; „gilt ab“ ist ein festes Datum für alle Betriebe, keine Einstellung — es folgt dem Gesetz, nicht dem Betrieb.

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `exportUebergabe` (Einheit) | 19 grün | Anzahlungsregel aus: 7 rot; übergebene Storni übergangen: 2 rot |
| `exportUebergaben` (Probecontainer) | 9 grün | Auslöser aus: 3 rot |
| `InvoicesView` (Vermerk, Zurücknehmen, Nachträge, Grund beim Löschen, Hinweise) | grün, 9 neu | Nachfrage und Abschnitt weg: 6 rot |
| Person, Auskunft, Auszug, Journal, Zahlungen, Skonto, Mahnkosten, Mandantentrennung, Typen, Schema (Probecontainer) | grün bis auf die Speicher-Prüfung, die der Probecontainer nicht kennt | bleibt gleich |

## G-10 Teil 1 — der Weg in der Meldung, die Rückgabe nach der Rechnung bleibt sichtbar

**Die Meldung.** Übersteigen die Abzüge die Gesamtleistung, hieß es „das kann diese App noch nicht“. Den Weg gibt es
aber: abgezogene Rechnung niedriger neu ausstellen, Guthaben umbuchen, Rest zurückzahlen, Schlussrechnung neu
beginnen. Die Meldung nennt ihn und öffnet die abgezogene Rechnung; die begonnene Vorschau bleibt darunter stehen.
Abgewiesen wird die negative Schlussrechnung wie bisher, in der App und in der Datenbank.

**Die Rückgabe** (`20261227090000_rueckgabe_nach_rechnung.sql`).

- `rueckgaben_nach_rechnung` rechnet, was zu viel verrechnet ist: Verrechnetes minus was auf der Baustelle blieb,
  höchstens die Rückgabe. Gerechnet statt gespeichert, darum stehen auch alte Fälle da, und die Zeile verschwindet mit
  der richtig neu ausgestellten Rechnung.
- `rueckgabe_klaeren` und `rueckgabe_wieder_oeffnen`: Vermerk mit Pflichttext in `rueckgaben_geklaert`. Er ändert
  weder Rechnung noch Zahlstand. Lesen dürfen Buchhaltung, Spitze und Support, schreiben nicht der Support.
- Startseite: Abschnitt bei der Buchhaltung, eine Zeile bei der Leitung, beide abwählbar. Rechnungsfenster: eigener
  Abschnitt, in Kunden- und Baustellenakte nur zum Lesen.
- Datenauskunft und Löschen einer Person kennen die Tabelle.

**Benannte Grenzen.** Ein Artikel in einer Pauschale oder mit anderem Text ohne Katalogbezug wird nicht erkannt
(fachlich: geraten wird nicht). Der Betrag ist der der Rechnungszeile, ohne den Nachlass auf die ganze Rechnung
(fachlich: wie er sich aufteilt, vereinbart der Betrieb). Bei verschiedenen Einheiten steht die ganze Rückgabe da.

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `rueckgabeNachRechnung` (Probecontainer) | 10 grün | je eine Regel aus („nach der Rechnung“, Abzug, Schein, Geklärtes, Einheit): je 1 rot |
| `startseite`, `InvoicesView` (Zeilen, Abschnitt, Vermerk, Meldung mit Weg und Sprung) | grün, 6 neu | Ansicht, Fenster und Startseite in alter Fassung: 6 rot |
| `InvoicesView` (Supporteinblick: Rückgaben sichtbar, ohne Knöpfe) | grün, Nachtrag | ohne `!einblick` am Aufruf: rot |
| `supportEinblickWaechter`, `schema`, `schreibt`, `personLoeschen`, `mandantenTrennung` (Probecontainer) | grün bis auf die Speicher-Prüfung | bleibt gleich |

**Mit berichtigt:** `export_uebergaben` und `export_nachtraege` (G-9) hatten den Riegel gegen Schreiben im
Supporteinblick nicht; `schema.test.ts` meldete es. Er steht jetzt in `20261227080000`.

## Fund beim Prüfen — eine Abweisung kommt immer an

Am gemeinsamen Stapel blieb „niemand ohne Anmeldung“ (`mitarbeiterAnlegen`) einmal 120 Sekunden ohne Antwort. Die
Laufzeit der Edge Functions bricht ab („user body write aborted“), wenn eine Function antwortet, während die Daten der
Anfrage noch unterwegs sind — also bei jeder Abweisung vor dem Lesen. `mitCors` holt den Rest jetzt ab
(`restAbholen`), das gilt für alle zwölf Functions, die der Browser ruft. Ob es in der Produktion vorkam, ist nicht
gemessen; die Laufzeit ist dieselbe Bauart. `push-melden` und `nachrichten-aufraeumen` ruft nur die Datenbank, die auf
die Antwort nicht wartet; `kalender` bekommt keine Daten.

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| Abweisung ohne Anmeldung, je 600 Aufrufe mit 20 Zeichen und 20 KB | alle beantwortet | vorher 20 und 40 ohne Antwort |
| dazu 300 KB (600 Aufrufe) und `beleg-mail` (300) | alle beantwortet | nicht zu Ende gemessen, über 190 Abbrüche |
| `cors.test.ts` | grün, 2 neu | ohne `restAbholen`: 1 rot; der zweite Fall hält fest, was gleich bleibt |

Die Linkprüfung fand die Vorschau unvollständig: fünf neue Abfragen lieferten dort nichts statt ihrer Form, und das
Rechnungsfenster stürzte ab (sechs Prüfungen rot; die App selbst war nicht betroffen). `vorschauErsatz.test.ts` hält die
Formen jetzt fest, ohne die Einträge ist sie rot.

## Fund beim Prüfen — ein angezeigter Timer-Schritt übersteht das Neuladen

Der Browserweg `arbeitstag` war am Tablet im Querformat einmal rot: „Pause“ stand da, nach dem sofortigen Seitenwechsel
lief die Uhr weiter, und beim Server war kein Aufruf angekommen. Die Anzeige springt sofort um (C4, E90), im
Ausgangsfach liegt der Schritt erst, wenn IndexedDB geschrieben hat. Lud die Seite dazwischen neu, war er weg. Der
Fehler ist älter als dieses Paket und betraf Start, Pause, Weiter, Wechsel, Stopp und Verwerfen.

`timerSenden` merkt den Schritt jetzt vor dem ersten Warten in `localStorage`; `zeitsitzungenLaden` legt ihn ins Fach,
falls er dort fehlt. Doppelt zählt er nicht: `zeit_timer_befehl` erkennt ihn an `p_befehl`, die Anzeige an der Revision.
Der Eintrag gehört der Person und dem Betrieb. **Grenze:** ohne `localStorage` (gesperrter Speicher) bleibt es wie
bisher — das liegt am Gerät.

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `arbeitstag` (Browser, Telefon und Tablet quer), das Fach öffnet absichtlich nicht | grün, 1 neu | `zeitsitzungen.ts` in alter Fassung: in beiden rot |
| `zeitsitzungenLaden` (Einheit) | grün, 5 neu | der fünfte Fall hält fest, was gleich bleibt |

# Teil 3

## G-3 mit K-2 — Haftrücklass von der ganzen Leistung, Deckungsrücklass mit der Schlussrechnung fällig

**Gebaut** (`20261227110000_ruecklass_ganze_leistung.sql`).

- Der Haftrücklass der Schlussrechnung rechnet von ihr samt den gültigen Teilrechnungen der Baustelle, die ihre
  Belege selbst verbraucht haben. Vorher rechnete er nur von ihrer eigenen Summe. App (`ruecklassGrundlage`) und
  Datenbank (`app.ruecklass_teile`) treffen dieselbe Auswahl; eine falsche Grundlage weist `rechnung_anlegen` ab.
- Grundlage und Bemessung (brutto/netto) sind mit dem Beleg eingefroren; PDF, E-Rechnung, Nachdruck und Fenster nennen
  sie, wo sie nicht der eigene Rechnungsbetrag ist. Belege von davor tragen keine und bleiben Zeichen für Zeichen gleich.
- Vorgaben je Betrieb (2 % Haft, 5 % Deckung, brutto), je Rechnung änderbar. Frist: Ende der Leistung, drei Jahre und
  30 Tage.
- `ruecklass_faellig_stellen`: nach der Schlussrechnung angeboten, später an der Teilrechnung, zurücknehmbar. Nur nach
  vorn, nur offen, nicht nach einer Bankgarantie, alle oder keinen, nicht im Supporteinblick.
- Geräte mit alter Fassung dürfen 30 Tage ab der Auslieferung ohne Grundlage ausstellen, danach heißt es „App neu laden“.

- Wird die Schlussrechnung storniert, nennt die Rückfrage die fällig gestellten Deckungsrücklässe mit Nummer, Betrag
  und Tag: sie bleiben fällig, bis jemand sie an der Teilrechnung zurücknimmt. Beim Neuausstellen bleiben sie fällig,
  weil die neue Schlussrechnung an ihre Stelle tritt; auch das steht dort. Umgeschrieben wird nichts von selbst.
- Ein Prozentsatz außerhalb des Möglichen (Rücklass über 20, Skonto ab 100) steht als Fehler am Feld und lässt sich
  nicht speichern. Vorher wurde er still zu „leer“, und es galt die Vorgabe.

**Benannte Grenze.** Schon ausgestellte Schlussrechnungen bleiben, wie sie sind (Altdaten).

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `ruecklass` (Einheit) | 21 grün | 3 rot (Bemessung ohne die Teilrechnungen; `mahnbarAb` ohne den fällig gestellten Tag) |
| `ruecklass`, `rechnungsvorgaben` (Probecontainer) | 18 und 9 grün | 4 rot (mit den Funktionen von vorher) |
| `InvoicesView` (Grundlage, Angebot nach der Schlussrechnung, Fälligstellen und Zurücknehmen, nicht bei Haft und Bankgarantie) | grün, 5 neu | 2 rot (Teilrechnungen nicht übergeben) |
| `InvoicesView`: Storno und Neuausstellen einer Schlussrechnung mit fällig gestelltem Rücklass | 3 grün | 3 rot |
| `InvoicesView`: Frage nach den Deckungsrücklässen neben PDF-Fehler und Umbuchungsangebot | grün | — (war schon richtig, jetzt festgehalten) |
| `SettingsView`: 25 % Rücklass, 100 % Skonto; 20 % und leer bleiben gleich | 3 grün | 2 rot |

## G-10 Teil 2 mit K-10 — die Rechnungskorrektur

**Gebaut** (`20261227120000_rechnungskorrektur.sql`).

- Eigener Beleg mit Nummer aus dem Rechnungskreis, Tag der Ausstellung, Bezug auf die Rechnung, Positionen und deren
  Steuersatz. Ausgestellt aus dem Fenster der Rechnung oder aus einer Rückgabe nach der Rechnung, die damit geklärt ist.
  Aufgehoben wird mit einem zweiten Beleg; gelöscht oder geändert wird nichts.
- Die Rechnung bleibt eingefroren. `zahlstand_setzen` führt die Minderung neben den Zahlungen; „bezahlt“, offener
  Betrag, Mahnlauf, Verzugszinsen, Skonto, Rücklass, Kontoauszug, Startseite und Baustellenakte rechnen mit dem, was
  noch geschuldet ist. War die Rechnung bezahlt, entsteht ein Guthaben, das sich zurückzahlen oder umbuchen lässt.
- Der Haftrücklass der Schlussrechnung rechnet eine geminderte Teilrechnung gemindert (`app.ruecklass_teile`,
  `ruecklassGrundlage`); „noch offen“ beim Fälligstellen ist, was nach der Korrektur geschuldet ist.
- Eine Schlussrechnung zieht eine geminderte Anzahlung nur gemindert ab. Die Meldung „Abzüge übersteigen die
  Gesamtleistung“ führt jetzt über die Korrektur statt über Storno und Neuausstellung.
- PDF, ebInterface (`CreditMemo`, bei Aufhebung mit `CancelledOriginalDocument`), Rechnungsausgangsbuch, Buchungsstapel
  (am Tag der Korrektur, mit dem Steuercode der Rechnung), Belegarchiv, Lückenprüfung, Suche, Nachkalkulation,
  Datenauskunft und Löschung einer Person. Im Zahlungsstapel steht sie nicht: sie ist kein Geld. Übergabegedächtnis
  (G-9): vermerkt werden nur abgelaufene Zeiträume, eine Korrektur trägt immer den heutigen Tag — in einen übergebenen
  Zeitraum kann keine fallen.
- Ausstellen und Aufheben: Buchhaltung und Leitung, nicht im Supporteinblick.

**Benannte Grenzen** (Grenzen-Dokument): Mehrbetrag ist eine neue Rechnung (fachlich); eine schon abgezogene Anzahlung
wird an der Schlussrechnung korrigiert (fachlich); Storno erst nach dem Aufheben (rechtlich); ob e-Rechnung.gv.at die
Datei annimmt, ist nicht erprobt (liegt beim BRZ; die Seiten waren von hier nicht erreichbar).

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| `rechnungskorrektur` (Einheit: Zahlstand, Skonto, Mahnung, Abzug, Erlös, beide Exporte, Schema 6.1, PDF, Archiv) | 21 grün | 11 rot (jede Stelle ohne die Korrektur) |
| `ruecklass` (Einheit, Probecontainer): Grundlage und offener Rücklass nach einer Korrektur, App und Datenbank gleich | 21 und 19 grün | je 1 rot (Teilrechnung ungemindert) |
| `rechnungskorrektur` (Probecontainer) | 18 grün | 5 rot (Folgeregeln von vorher) |
| `durchklick/rechnungskorrektur.spec.ts`: ausstellen, PDF, Rest an der Rechnung, aufheben (Chromium, Safari am Schreibtisch und iPad) | grün | den Eintrag im ⋯ gibt es am Stand davor nicht |
| `InvoicesView`, `BaustellenakteView`, `Suchfenster` | grün, 12 neu | 6 rot (Sperre im Einblick, Storno-Sperre, Akte, Suche) |
| Menge: 60.000 Rechnungen, 20.000 Korrekturen | Monat 6 ms, eine Rechnung 7 ms, Projektleitung 16 ms, Suche 52 ms | — |

## G-13 mit K-1 d — Soll, Ist oder Einnahmen-Ausgaben-Rechnung

**Gebaut** (`20261227130000_buchhaltungsart.sql`: neuer Schlüssel in `rechnungsvorgaben_speichern`).

- Einstellungen › Kontenrahmen: Art der Buchhaltung mit dem Jahr, ab dem sie gilt. Frühere Einträge bleiben, damit
  Zeiträume vor einem Wechsel ihre Dateien behalten.
- Einnahmen-Ausgaben-Rechnung: „Einnahmen nach Zahlungstag“ (CSV mit Netto, Steuer und Summen je Satz) und
  „Einnahmenstapel für BMD“ statt Buchungs- und Zahlungsstapel; der Buchungsstapel steht gesperrt da, mit dem Grund.
  Skonto und Rechnungskorrektur schreiben nichts, eine Umbuchung nur bei verschiedener Steuer. Ein Vermerk
  „Zahlungen“ (G-9) deckt Liste und Stapel.
- Ist bei doppelter Buchhaltung: dieselben Dateien und ein Satz zur Einstellung in BMD.
- Zeitraum über einen Wechsel: nur das Ausgangsbuch. Rechnungen von davor werden genannt und nicht gebucht.

**Benannte Grenzen** (Grenzen-Dokument): Übergang, Ist in BMD, Importtest — alle drei liegen bei der Kanzlei.

| Prüfung | Ergebnis | Gegenprobe |
|---|---|---|
| Bleibt gleich: ohne Einstellung und mit „Soll“ alle drei Dateien Zeichen für Zeichen | 2 grün | am Stand davor ebenfalls grün, mit demselben festgehaltenen Text |
| `InvoicesView` „Art der Buchhaltung“ | 9 grün | 7 rot am Stand davor (die beiden oben bleiben grün) |
| `KontenrahmenView` „Buchhaltung und Umsatzsteuer“ | 4 grün | 4 rot am Stand davor |
| `einnahmen` (Einheit) | 15 grün | 7 rot (Skonto, Umbuchung, Übergang der Steuerschuld, Mahnkosten, Rückzahlung, Wechsel je zurückgenommen) |
| `rechnungsvorgaben` (Probecontainer) | 11 grün | 1 rot ohne die Migration |

Danach: Bau mit 260 von 260 Bausteinen, 778 Prüfungen der Rechnungs- und Einstellungsseiten samt Wächtern grün,
`schema` und `mandantenTrennung` grün. In der Vorschau bei 390 und 1.440 px angesehen: dort schnitt die geschlossene
Auswahl am Handy das unterscheidende Wort ab, deshalb „(Soll)“ und „(Ist)“.

## E-B15 — Rücklastschrift im Kontoauszug

**Gebaut** (`20261227140000_ruecklastschrift_kontoauszug.sql`).

- Erkannt wird: camt `RvslInd`, Rückgabegrund (`RtrInf`) und Rückgabeschlüssel, MT940 `RC`/`RD` und Code 108/109,
  in jedem Format das Wort im Text. „Rückzahlung“ und „Rücküberweisung“ zählen nicht: so schreibt der Betrieb selbst.
- `kontoauszug_fruehere` (lesend) holt die Zahlungen, zu denen sie gehören kann: über den Betrag bis 13 Monate vor der
  Datei, auch als Summe einer Sammelüberweisung oder von Rechnung und Mahnspesen, und über die Rechnungsnummer. Gefragt
  wird nur, wenn eine Bewegung danach aussieht.
- Vorschlag „Bitte prüfen“, nie vorgewählt; verbucht als negativer Eingang mit der Bewegung der Bank
  (`kontoauszug_verbuchen` mit `rueckbuchung`). Grenze ist, was eingegangen ist, nicht das Guthaben.
- Von Hand über den Schalter im Fenster „Zuordnung“. Vorgemerktes bleibt gezählt.
- Kennungen schon verbuchter Bewegungen sind unverändert.

| Prüfung | Ergebnis | Gegenprobe am Stand davor |
|---|---|---|
| `kontoauszugLesen`, `kontoauszugAbgleich`, `KontoauszugView`, `vorschauErsatz` | 147 grün | 26 rot |
| `kontoauszugVerbuchen` (Probecontainer) | 17 grün | 3 rot ohne die Migration |
| `schema`, `mandantenTrennung`, `supportEinblickWaechter` | grün | — |

Bleibt gleich, je mit eigener Prüfung: Rückzahlung eines Guthabens (auch nach Storno), Abbuchung ohne das neue Feld,
Kennung einer Abbuchung, keine zusätzliche Abfrage ohne Anzeichen. Gemessen mit 60.000 Zahlungen: 58 ms über 13 Monate,
319 ms über den ganzen Bestand (kommt im Ablauf nicht vor), 81 ms für 40 Rechnungsnummern.

**Benannte Grenze:** nie vorgewählt (liegt bei den Banken, Grenzen-Dokument).

## Reste aus Paket 3 und 4

- **A-3 (Angebot):** Lässt sich beim Kundenwechsel der Kunde der Baustelle nicht nachladen, sagt es das Formular
  („Ob … zu diesem Kunden gehört, ließ sich nicht prüfen. Der Nachtrag bleibt; die Annahme prüft es.“). Der Satz geht,
  sobald das Nachladen gelingt oder der Nachtrag weggenommen wird.
- **G-4 (Export):** Die Meldung zum fehlenden Bankkonto nennt Überweisungen statt aller Zahlungseingänge.

**Prüfung.** `QuotesView.test.tsx` (drei neue, zwei davon davor rot; der dritte hält die späte Antwort fest), `bmdExport.test.ts` (Wortlaut, davor rot). Bleibt gleich:
gelingt das Nachladen, löst der andere Kunde den Nachtrag; derselbe Kunde behält ihn.
