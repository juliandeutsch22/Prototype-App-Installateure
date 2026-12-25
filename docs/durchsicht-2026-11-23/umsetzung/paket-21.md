# Paket 21 — Zeit und Personal: Umsetzung

Teil 1: E-F6, Z-6, Z-7 mit D4-C4, N-Z-3, N-Z-4, Grenzen 5 und 11, Z-8, Z-9.
Migrationen `20261228010000` bis `20261228045000`.

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| E-F6 | `alsEntwurf` füllt Eintritt und Saldo-Start nicht mehr mit „heute“; `alsAenderung` schreibt beide nur mit, wenn sie jemand geändert hat. Nicht Pflicht (E-B6). Ohne eigenen Eintritt zeigt das Feld weiter den Saldo-Start, er wird aber nicht mehr zur Angabe. Die Anlage schlägt weiter „heute“ vor | `BenutzerakteView.test.tsx` (mit dem alten Entwurf rot), `akten.spec.ts` (Altkonto, nur der Name geändert) |
| Z-6 | `20261228010000`: der Korrekturantrag kennt „ändern“, „nachtragen“ und „löschen“. Die Maske der Zeiterfassung wird im abgeschlossenen Monat zum Nachtrag, mit allem schon Eingetippten; „Korrektur anfragen“ bietet das Löschen. Das Büro bucht den Nachtrag mit derselben Maske auf die Person oder löscht. Die sechs Wächter an `time_entries` stehen ausdrücklich in `app.zeit_korrektur_grenzen` und `app.zeit_loeschung_umsetzen` | `monatsabschluss.test.ts`, je Grenze eine Prüfung: ohne die Migration 32 rot, mit geleerter `zeit_korrektur_grenzen` 16 rot. `TimeFormNachtrag.test.tsx`, `Zeitkorrekturen.test.tsx`: mit der alten Oberfläche 7 rot |
| Z-7, D4-C4 | `20261228020000`: `zeit_monat_stand(monat)` zählt je Person offene Korrektur-, Urlaubs-, Zeitausgleichs- und Freistellungsanträge und nicht gebuchte Arbeitstage, ohne Anlass. `MonatAbschliessen.tsx` zeigt sie vor dem Abschluss, je Zeile mit dem Weg dorthin; Kennzahl und Hinweiszeile öffnen dieselbe Rückfrage; danach die Monats-CSV aus der Meldung, mit „abgeschlossen am … von …“ in der ersten Zeile | `monatsabschluss.test.ts`, je Zähler eine Prüfung mit Gegenstück: ohne die Funktion 6 rot. `AccountingView.test.tsx`: mit der alten Seite 5 rot; die CSV ohne Abschluss ist zeichengleich mit der des abgeschlossenen Monats ab Zeile 2 |
| N-Z-3 | `20261228030000`: `zeit_abschluss_aenderungen(monat)` liest aus dem Änderungsjournal, welche Änderungen an Eintritt, Austritt und Saldo-Start den Monat nach dem Abschluss getroffen haben, dazu danach angelegte Personen. Die Mitarbeiterübersicht zeigt sie über dem abgeschlossenen Monat. Gesperrt wird nichts | `monatsabschluss.test.ts` (7 Fälle), `AccountingView.test.tsx` |
| N-Z-4 | Nachgestellt: „Der Monat 08/2026 ist abgeschlossen — Änderungen nur über einen Korrekturantrag …“ beim Speichern der Benutzerakte; die Akte zeigte davon nur „Die Änderungen konnten nicht gespeichert werden.“ `20261228031000` nennt den Betriebsurlaub und den Weg, die Akte zeigt den Grund | `monatsabschluss.test.ts`: ohne die Migration 1 rot, die zwei „bleibt gleich“ grün. `BenutzerakteView.test.tsx`: mit dem festen Satz rot |
| Grenze 5 | Die Vorschau beim Kürzen zählt Arbeitstage (`urlaubsTage` mit Verlauf und Feiertagen, 24./31.12. halb) und lässt Teile ohne Arbeitstag weg wie `urlaub_kuerzen` | `kuerzenVorschau.test.ts`, `AntragKnopf.test.tsx`: mit der alten Vorschau rot; „ohne Arbeitszeit der Person nur die Zeiträume“ hält den bisherigen Satz fest |
| Grenze 11 | `20261228032000` und `fuehrtZeitkonto`: der Schalter „Führt ein Zeitkonto“ der Benutzerakte wirkt auch für die Rolle Administrator. Er steht auf „aus“ | `zeitkontoSaldo.test.ts` (App = Datenbank; aus: kein Konto): ohne die Migration rot, die Bestandsprüfung bleibt grün. `rollenPaket4`, `BenutzerakteView`, `AccountingView`: mit der alten Regel 3 rot |
| Z-8 | `20261228040000`: am ersten Tag einer Krankmeldung steht „Krank“ neben Arbeit, in beiden Reihenfolgen und über den Timer; gutgeschrieben wird `max(0, Soll − Arbeit)`. Eine Stelle in der App (`tagesgutschriftMin`), eine in der Datenbank (`app.zeitkonto_rechnung`). Lohn-CSV: Krank-Tag, dazu „Krank neben Arbeit(Std)“, nur wenn es einen solchen Tag gibt | `krankAbMittag.test.ts` (Datenbank): ohne die Migration 5 rot, die 6 „bleibt gleich“ grün; `krankAbMittag.test.ts` (App): alte Rechnung 6 rot. Altbestand: `zeitkontoZwischenstand.test.ts` und einmalig alte gegen neue Funktion, 325 Monate, 0 Abweichungen |
| Z-9 | `20261228045000`: `freistellung_eintragen` für Büro, Geschäftsführung, Administration (unbezahlt nur die letzten beiden), nie für sich selbst; bestätigt über `freistellung_entscheiden`. Die Prüfungen des Antrags stehen jetzt in `app.freistellung_anlegen`, beide Wege rufen sie. Eigene Anlässe in `companies.freistellung_anlaesse` (`eigen_…` mit Name und Tagen oder „notwendige Zeit“), „Bezahlte Freistellung“ nur vom Büro. Oberfläche: „Für jemanden eintragen“ in der Bestätigungskarte, eigene Anlässe in den Einstellungen | `freistellungFuerJemanden.test.ts` (Datenbank): ohne die Migration 11 von 16 rot, die Fälle „gleich geblieben“ grün; `FreistellungEintragen.test.tsx`, `SonderurlaubKarte.test.tsx`, `freistellung.test.ts` |

Zu Z-6: der Jugendschutz-Wächter kann über den Antrag nicht greifen, weil nur das Büro entscheidet und
er nur die Person selbst sperrt; geprüft ist deshalb, dass die Jugendliche beantragt, aber nicht umsetzt.

Zu Z-7: „Tage ohne Buchung“ stehen nicht in `zeit_monat_stand` (so im Papier), sondern kommen wie die
Arbeitszeitgrenzen aus der Seite. Die Übersicht rechnet sie schon, mit Eintritt, Austritt, Feiertagen und
Arbeitszeitverlauf; in SQL wäre es ein zweiter Rechenweg. Der Vermerk steht in der Monats-CSV, nicht in der CSV
je Person.

Zu N-Z-3: das Papier sah einen Eintrag im Verlauf des Abschlusses (`zeit_monatsabschluesse`) vor. Diese Tabelle
liest jeder im Betrieb, und ihr jüngster Eintrag ist der Stand des Monats: ein Austritt stünde dort für alle
sichtbar, und eine ältere App-Fassung hielte den Monat für offen. Das Änderungsjournal hat die Angaben schon,
auch für Änderungen vor der Auslieferung.

Zu Z-8: die Regel greift nur bei Zeilen aus einer Krankmeldung (`krankmeldung_id`). Eine alte Zeile „Krank“ ohne
Meldung neben Arbeit zählt weiter ganz, und wer eine bestehende Meldung nur verlängert, ändert den ersten Tag nicht.
Arbeit neben einem Krank-Tag aus einer Meldung konnte nur zwischen dem 24. und 26.09.2026 entstehen (vor
`app.ganzer_tag_allein`) oder durch eine Einspielung; ein solcher Tag zählt jetzt nicht mehr doppelt. Die Sicht
`monthly_stats` zählt Krank-Tage weiter ganz: die App rechnet den Saldo seit dem 15.11. nicht mehr daraus.

Zu Z-9: „erfasst von“ ist keine eigene Spalte. `freistellungen.vom_buero` sagt, dass es keinen Antrag gab; wer es war,
steht schon in `bestaetigt_von_name` und bleibt dort auch nach dem Zurücknehmen. Der Name eines eigenen Anlasses wird
am Eintrag festgehalten (`anlass_name`), damit Umbenennen oder Entfernen die Geschichte nicht ändert; er geht so wenig
in eine Meldung wie der Anlass. Über das Papier hinaus: auch der Arztbesuch lässt sich eintragen (sonst bliebe genau
dieselbe Lücke), und Einträge des Büros bleiben 60 Tage nach ihrem Ende zum Zurücknehmen stehen, weil sie oft erst im
Nachhinein kommen. Speichert während der Auslieferung noch eine alte App-Fassung die Karte „Sonderurlaub und
Arztbesuch“, fallen gerade angelegte eigene Anlässe aus der Auswahl; die Einträge behalten ihren Namen.

# Teil 2: Zeitkonto, Urlaubsjahr, Austritt

Z-5, Z-13, Z-3, Z-10, Z-11 mit Z-12, Z-14, E-B13. Migrationen `20261228050000` bis `20261228055000`.

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| Z-5 | `20261228050000`: beim Wiedereintritt legt ein Trigger das bisherige Dienstverhältnis in `users.fruehere_dienste` ab. App (`src/lib/dienst.ts`) und Datenbank rechnen jeden Tag mit dem Dienstverhältnis, in dem er liegt; die Akte zeigt die früheren und lässt sie berichtigen | `wiedereintritt.test.ts`: Datenbank ohne Trigger 8 von 10 rot; App je Rechenweg 6, 1 und 1 rot. „Bleibt gleich“: ohne frühere Dienste dieselben Zahlen |
| Z-13 | `20261228051000`: Personalnummer, im Betrieb eindeutig, in Akte, Monats-CSV und Stundennachweis. Die Spalte steht nur da, wenn jemand eine Nummer hat | `personalnummer.test.ts`: ohne Index 2 von 4 rot; `export`: ohne Spalte 1 rot, ohne Nummern zeichengleich |
| Z-3, Z-13 | `20261228052000`: `zeitkonto_buchungen` (ausbezahlt, berichtigt), nur über zwei Funktionen, entfernen mit Grund. `calcOverallSaldo`, `app.zeitkonto_rechnung` und der Zwischenstand rechnen sie ein. Dialog im Fenster der Person, Schalter im Monatsabschluss (Modell „Tagesgrenze“), Spalten „Ausbezahlt“ und „Zeitkonto am Monatsende“ | `zeitkontoBuchungen.test.ts` 11, ohne die Rechnung 2 rot; `AccountingView`, `export`, `TimeView` je 1 rot. Der Vorschlag im Fenster braucht die geladene Liste: ohne diese Bedingung rot |
| Z-10 | `umrechnungsVorschlag` in `shared/urlaubAliquot.ts`, `UrlaubUmrechnen.tsx`. Übernommen wird als Anpassung mit Grund und als Anspruch ab dem Folgejahr | `urlaubUmrechnung.test.ts`: ohne Aufwertung 2 von 6 rot; Akte ohne den Aufruf 1 rot |
| Z-11, Z-12 | `20261228053000` (Urlaubsjahr mit Verlauf je Betrieb), `20261228054000` (`urlaub_hinweise`, nächtlicher Lauf, Nachtragen). `shared/urlaubsjahr.ts` rechnet für App und Edge Function; abgezogen wird ein Jahrgang nur mit rechtzeitigem Hinweis | `urlaubsjahrJePerson.test.ts` mit 500 zufälligen Verläufen je festem Tag gegen die alte Rechnung; `urlaubHinweise.test.ts`: 600 Verläufe und 160 Jahrgänge App = Datenbank; Gegenproben zusammen 6 rot (Datenbank), 3, 1, 10 rot (Rechnung), je 1 bis 2 rot (Ansichten) |
| Z-14 | `20261228055000`: `companies.wegzeit_verlauf`, Merkmal `time_entries.wegzeit_zaehlt`. Eine Stelle in der App (`src/lib/wegzeit.ts`), dieselbe Regel in Zeitkonto, Tagesarbeit und Jugendschutz der Datenbank | `wegzeitZaehlt.test.ts`: Datenbank je Regel 1 bis 5 rot, App 1 bis 8 rot. „Bleibt gleich“: ohne Schalter jede Zahl und jede Datei |
| E-B13 | `austrittsblatt.ts` stellt zusammen, `austrittsblattPdf.ts` druckt; Knopf in der Akte und bei früheren Dienstverhältnissen. Fehlt eine Angabe, gibt es kein Blatt | `austrittsblatt.test.ts`: ohne Schnitt am Austritt 4 von 10 rot; `AustrittsblattKnopf.test.tsx` 2 Gegenproben rot |

**Verdachte aus dem Plan.** Z-3 (Timer nimmt die Uhr des Geräts): kein Fehler, gewollt für den Betrieb ohne Netz; die
Serverzeit steht in `empfangen`. Z-5 (Deaktivieren mit künftigem Austritt): richtig so, seit Z-9 lässt sich die
Dienstfreistellung eintragen. Z-6 (fester Verfallstag): echter Fehler, mit Z-12 behoben.

Zu Z-10: bei mehr Arbeitstagen wird auch der offene Urlaub des laufenden Jahres aufgewertet (× neu ÷ alt). Die
Teilformel der Recherche, wörtlich genommen, nähme der Person Wochen: wer drei Tage arbeitet, 6 von 15 Tagen genommen
hat und auf fünf Tage geht, hat noch drei Wochen offen, also 15 Tage (RS0129703); die Teilformel ergäbe weniger.

Zu Z-11: vom festen Tag auf das Arbeitsjahr läuft der laufende Jahrgang bis zum nächsten Jahrestag des Eintritts
weiter, dann folgt der volle Anspruch. Die Überschneidung geht zugunsten der Person; das Gesetz kennt eine Kürzung nur
in der anderen Richtung, und dort schlägt die Akte sie je Person vor. Betriebe mit einem festen Tag haben keinen
Verlauf und behalten jede Zahl.

Zu Z-12: der Plan sagt „kein Resturlaub ändert sich“, die Recherche K-3 „Abzug nur mit nachweisbarem Hinweis“. Beides
zugleich geht nicht. Gewählt ist K-3: ein Abzug ohne Hinweis ist nicht wirksam, und die Lohn-CSV nennte eine falsche
Zahl. Der Resturlaub steigt dadurch bei Betrieben mit Verfallstag und bei Jahrgängen, die ohne Hinweis abgezogen
waren; das steht als erster Eintrag in „Was ist neu“.

Zu Z-14: der Plan (E-Z14) wollte vor der Antwort der Kanzlei nichts bauen. Mit der Freigabe „wie nach der Recherche
empfohlen“ gilt K-5: Vorgabe nein, ab einem Tag, ohne Rückwirkung, in der Warnung zur Höchstarbeitszeit als eigene
Angabe. Die CSV-Spalte steht nur da, wenn in der Datei eine Wegzeit zählt; sonst bliebe die Datei nicht zeichengleich.

Zum Support: im Einblick sind Urlaube, Anpassungen, Hinweise und Zeitkonto verschlossen. Mitarbeiterübersicht und Urlaub
zeigen dort deshalb keinen Resturlaub. In der Akte rechneten „Urlaub umrechnen“ und der Vorschlag zum verkürzten Jahr
ohne diese Grundlagen; beide stehen im Einblick nicht mehr da.

Leistungsbudget: mit den neuen Ansichten waren es 263 Bausteine (Grenze 260) und 100,5 KB im gemeinsamen Baustein
(Grenze 100). Die Grenzen bleiben. Was nur die Ansichten zu Zeit und Urlaub brauchen, liegt jetzt in
`src/lib/dienstAm.ts` und `src/lib/urlaubsregeln.ts` und mit Zeitkonto, Urlaubsanspruch, Wegzeit und Zeitfeldern im
Baustein `zeitregeln` (`vite.config.ts`). Gemessen: 259 Bausteine, gemeinsamer Baustein 99,8 KB, vor dem ersten Bild
289,3 KB. Beim gemeinsamen Baustein bleiben 0,2 KB Luft.

Zusammen mit Paket 24 waren es wieder 263 Bausteine. Vier Belegregeln (`belegregeln`) und das Fenster „Neu“
(`neuformular`) sind deshalb je eine Datei: 258 Bausteine, die schwersten Ansichten bleiben gleich groß
(Startseite 130,0, Rechnungen 126,3, Baustellenakte 112,5 KB). Eine dritte Gruppe für die Planung hätte der
Baustellenakte 5 KB aufgeladen und ist deshalb nicht dabei.

**In der CI doch darüber (25.12.2026):** 100,8 KB im gemeinsamen Baustein und 290,2 KB vor dem ersten Bild. Die Zahlen
oben waren ohne Zugangsadresse der Datenbank gebaut; dann streicht der Bau, was hinter ihr liegt, und misst rund 1 KB zu
wenig. Ausgeliefert wird mit Adresse. Die Monatsauswertung der Buchhaltung (`calcMonthStats`, Lückenprüfung, Stunden je
Baustelle) liegt deshalb jetzt in `src/lib/monatsauswertung.ts` und nicht mehr in dem, was jeder beim Start lädt.
Gemessen mit Adresse: 98,8 KB, 288,2 KB, 259 Bausteine, Startseite 130,9 KB in 66 Dateien. Gerechnet wird unverändert.
Fehlt die Adresse beim Bauen, sagt es der Leistungswächter jetzt dazu (`leistungswaechter.test.ts`; ohne den Hinweis rot).

## Ganzer Weg im Browser

`tests/durchklick/monatNachtrag.spec.ts` geht den abgeschlossenen Monat von Anfang bis Ende: abschließen mit der Liste
des Offenen, vergessenen Tag in der gewohnten Maske beantragen, vom Büro buchen (der Monat bleibt zu), ausbezahlte
Stunden eintragen. In Chromium, am Handy, an beiden Tablets und in Safari.

Beim Prüfen gefunden und behoben: der Zusatz „ausbezahlt … am …“ beim eigenen Saldo konnte nach der Zahl eintreffen;
am Handy brach die Zeile dann um und schob die Liste. Beides erscheint jetzt zugleich, ohne Auszahlungen (Fehler, kein
Netz) der Saldo allein (`TimeView.test.tsx`; ohne das Warten rot).

**Einmal rot, nicht nachgestellt:** Im vollen Lauf brach der Aktenweg im lokalen WebKit beim Seitenwechsel mit „WebKit
encountered an internal error“ ab, danach acht Wiederholungen grün. Text und Stelle passen zur benannten Grenze des
lokalen WebKit (`grenzen-durchsicht-2026-10-24.md`, Netzwerkprozess); in der CI mit dem offiziellen WebKit ist der Weg grün.
