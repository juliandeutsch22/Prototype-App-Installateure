# Paket 21 — Zeit und Personal: Umsetzung

Teil 1: E-F6, Z-6, Z-7 mit D4-C4, N-Z-3, N-Z-4, Grenzen 5 und 11, Z-8, Z-9.
Migrationen `20261228010000` bis `20261228049000`.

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
