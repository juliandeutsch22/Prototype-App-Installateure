# Paket 15 — Rechnungen, Kontoauszug, Nachkalkulation: Umsetzung

Reine Oberfläche. Keine Migration, keine Edge Function, nichts unter `shared/`. Beträge,
Steuersätze, Rundung, Status und Belege rechnen in denselben Funktionen wie vorher.

## Verdachtsfälle, zuerst geklärt

| Verdacht | Ergebnis |
|---|---|
| G-5 (Summenzeile der zugeklappten Karten, E98) | **entkräftet** — bei allen Breiten vollständig und richtig, mit einer und mit beiden Karten angesehen |
| L-5 (Tippen in „Rechnung stellen“) | **entkräftet, gemessen** — 19–20 ms je Taste in der Bezeichnung, 9–10 ms in der Bestellnummer, 36 ms mit 40 weiteren Positionen; viermal gedrosselt rund 80 und 144 ms |
| M-6 (wartende Retoure und Rechnung) | **als Tatsache bestätigt, kein Fehler** — eine Retoure mindert die Vorschau ab dem Erfassen, so in M7 entschieden; dass sie noch auf die Annahme wartet, sagt die Vorschau nicht. Der Hinweis ist Idee I-M6, zurückgestellt (E-F26, Paket 25) |

## Gebaut

### Rechnung stellen

| Punkt | Was jetzt gilt |
|---|---|
| D3-1 | bis 1.199 px stehen Menge, Einheit und Preis mit ihrem Namen unter der Bezeichnung, der Betrag an der rechten Kante; Summen als Block. Vorher lagen bei 834 px Betrag und Papierkorb, bei 375 px auch Einheit und Preis außerhalb des Blatts. Titel- und Textzeilen aus dem Angebot in derselben Form |
| D3-2 | alle Positionsfelder 16 px; der Selektor im Wächter `schriftskala.test.ts` umfasst sie jetzt |
| D3-3, V-8 (Teil) | Beträge in Plex Mono; Zeilen, Summen und Zahlbetrag enden an einer Kante (vorher 11 bis 302 px auseinander); Tabellenkopf in der Rolle. Ohne das Polster von `.tabelle`, damit Kopf und Feld bündig bleiben (G2) — im Wächter als gewollt begründet |
| D3-13 | steht die Vorschau, ist „Positionen zusammenstellen“ ein Zweitknopf; die schwebende „Neue Rechnung“ ist weg, solange das Formular offen ist |
| D3-B19 | Formular und Abschluss über die Breite des Blatts, am Schreibtisch in zwei Spalten; Reihenfolge unverändert |
| D3-C11 | Enter in Menge, Einheit oder Preis der letzten Zeile legt die nächste an; Strg+Enter drückt die sichtbare Hauptaktion mit all ihren Sperren, nur aus dem Formular. Eine dabei übrig gebliebene ganz leere Zeile kommt nicht auf den Beleg |
| D3-T2, D3-T5 | „Rechnungsnummer …, vergeben beim Erstellen“, das Lückenlose in der Hilfe; IBAN, Anschrift und Firmenbuch in einem Satz mit dem Weg dorthin |

### Rechnungsliste, Fenster, Zahlung, Mahnen, Export, E-Rechnung

- **Liste (D3-P3):** am Schreibtisch die Fälligkeit als Spalte vor dem Zustand; Mahnung in einem
  Satz („Zahlungserinnerung, Frist 29.09.2026“); „überfällig“ steht als Warnung neben „Teilbezahlt“.
- **Rechnungsfenster (V-9, D3-T6, D3-C13 Teil):** Beschriftungen 13 px; Betrag und Stand je
  einmal, im Kopf; Kunde und Baustelle als Verweis, wo die Rolle die Akte öffnen darf; „PDF laden“.
  Dieselbe Fassung auf `/invoices` und lesend in Kunden- und Baustellenakte.
- **Zahlungsdialog (D3-P4, D3-T7):** Rechnungsbetrag und Offen/Guthaben als Kennwerte, „Offen“ nur,
  wenn es ein anderer Betrag ist; Enter trägt ein — außer bei der Rückfrage „mehr als offen“.
- **Rücklastschrift (aus Paket 10):** ein Schalter setzt das Minus, das der Zifferntastatur des
  iPhones fehlt, und schlägt die letzte Zahlung über die Bank vor, samt dem Anteil auf Mahnspesen.
  Er steht nur, wo etwas eingegangen ist.
- **Mahnlauf (D3-T8):** „Kundenart fehlt“ ist ein eigener Zustand; Knopf „Mahnung erzeugen“. Breite
  und Zeilenform bleiben (E98).
- **Export (D3-C5, D3-P5):** Segmente „Vormonat · Dieser Monat · Quartal“, Datumsfelder bleiben;
  Rechnungen, Netto, Brutto als Wertpaare; je Datei eine Zeile mit Name und „Laden“.
- **E-Rechnung (D3-T9, aus Paket 10):** Erklärsätze hinter dem „i“; Beträge in den Meldungen mit Komma.
- **Abstand der beiden Arbeitskarten** auf dem Raster (V-3); Euro überall vor dem Betrag.

### Kontoauszug und Nachkalkulation

- **Flucht (D3-7, D3-8, D3-B16 Teil):** Zustand und Betrag stehen in allen Gruppen an derselben
  Kante; „1 Abbuchung anzeigen“ auf der Flucht des Blatts; Pfeil an der Zeile.
- **Zeile (D3-T11, D3-B17):** der Auftraggeber laut Bank, die Rechnungsnummer als Stempel, darunter
  Datum und Kunde der Rechnung. Einen Grund nennt sie nur, wo etwas zu prüfen ist; der Satz „Gleicht
  … aus.“ steht im Fenster „Zuordnung“.
- **Blatt „Datei“ (D3-T10, D3-P13)** als Wertpaare; der Dateiname im Seitenkopf auch am Handy.
- **Ablegen (D3-C3):** eine Datei auf die Seite ziehen liest sie ein — mit derselben Prüfung wie
  „Datei wählen“, nicht über einem offenen Fenster.
- **Nachkalkulation (D3-T19):** „Deckungsbeitrag“ einmal über der Spalte; die Herkunft des Erlöses
  nur, wenn er nicht aus Rechnungen kommt; „nicht Gewinn“ im Fenster und in der Hilfe statt unter
  jeder Liste. Marge mit einer Nachkommastelle, Komma statt Punkt.

## Unterwegs gefunden und behoben

- **Ladefehler der Rechnungsliste** zeigte den rohen Text der Datenbank (`InvoicesView.tsx`,
  `setError(e.message)`); jetzt `grundAus` wie überall.
- **Eigener Fehler, in der zweiten Durchsicht gefunden:** mit der Spalte „fällig“ wurde bei 1.200 px
  neben der Maßlinie einer Teilzahlung die Rechnungsnummer abgeschnitten. Dort bleibt die Fälligkeit
  jetzt im Text; eigene Prüfung.

## Prüfungen und Gegenprobe

Gegenprobe heißt: dieselbe Prüfung gegen eine Kopie des Stands 1c2602b, selbst gesehen.

| Prüfung | alter Stand | jetzt |
|---|---|---|
| `InvoicesView.test.tsx`, „Rechnung stellen (Paket 15)“ | 6 rot, 3 „bleibt gleich“ grün | grün |
| `InvoicesView.test.tsx`, Zahlungsdialog und Export | 13 rot, 6 „bleibt gleich“ grün | grün |
| `RechnungDetailSpalten.test.tsx` | 6 rot, 7 grün | grün |
| `KontoauszugView`, `kontoauszugAbgleich` | 7 rot, 4 „bleibt gleich“ grün | grün |
| `NachkalkulationView.test.tsx` | 4 rot, 36 grün | grün |
| `tests/links/rechnungStellen.spec.ts` (9, neu) | 8 rot: Kanten 11 bis 302 px, im Kontoauszug 18 bis 92 px, Felder 15 px, Felder und Beträge außerhalb des Blatts; der neunte gegen den Zwischenstand rot | grün |

**„Bleibt gleich“ für das Geld:** jede Zeile des Summenblocks mit und ohne Rabatt, Abzug und
Übergang der Steuerschuld; `position-preis-fehlt`; die Felder, die beim Ausstellen gespeichert
werden; der Zahlungseingang mit Minus aus Tastatur und Schalter; die Namen der drei Exportdateien;
Zuordnung und Beträge des Kontoauszugs. Die Prüfungen der Belege Byte für Byte (`belegReferenz`)
sind unverändert.

## Läufe

| Lauf | Ergebnis |
|---|---|
| `tsc`, `lint` am letzten Stand | ohne Fehler |
| Einheit, ganz (vor den letzten vier Commits) | 9688 von 9690; rot: Positionsselektor im Summenblock (`lotGrundwerte`), Erwartung „1 Stk“ ohne geschütztes Leerzeichen (`RechnungDetailSpalten`) — beide behoben |
| Einheit am letzten Stand: alle vom Paket geänderten Prüfungen, dazu `lotGrundwerte`, `belegReferenz`, `bmdExport` | 851 von 851 |
| `rechnungStellen.spec.ts` (Links) 10× mit 4 Arbeitern | 90 von 90 |
| Linkprüfungen, CI-Chrome (vor dem Nachladen des Exports) | 375 von 375 |
| Linkprüfungen, `webkit-premium` | 67 grün, 29 übersprungen, **2 rot**: `bewegungen.spec.ts:572`, „langsam geladenes Gespräch“ (Handy, Tablet). Nicht aus diesem Paket: je Stand dreimal wiederholt, am alten 4 von 6 rot, am neuen 5 von 6 |
| Durchklick, Chromium: Geldwege aus Paket 12, `raster`, `flucht`, `listenLuft`, `durchgang0` | 42 von 44; **2 rot** wegen überholter Erwartungen: `listenLuft:205` suchte „überfällig“ im grauen Text (steht jetzt neben „Teilbezahlt“), `rechnungStellen:466` „10 m · zurück 3“ (jetzt „10 m, zurück 3“). Erwartungen nachgezogen, **danach nicht mehr gelaufen** |

**Nicht gelaufen:** die Geldwege in WebKit (`webkit-buero`, `webkit-tablet`), der ganze Einheitslauf und
die Linkprüfungen in CI-Chrome am letzten Stand, `pruefen:inhaltsregel`, die Datenbankprüfungen (nichts
an der Datenbank geändert). Grund: Wartezeit an den gemeinsamen Sperren; sie laufen am
zusammengeführten Stand.

## Leistungsbudget

| | vorher | jetzt | Grenze |
|---|---|---|---|
| Rechnungen | 134 KB / 63 Dateien | 132,6 KB / 63 | 135 / 70 |
| vor dem ersten Bild | 278,3 KB | 279,2 KB | 290 |
| Bausteine | 258 | **260** | 260 |
| Startseite | 112,3 KB / 70 | 112,4 / 70 | 135 / 70 |
| Baustellenakte | 99,9 KB / 70 | 100,5 / 70 | 135 / 70 |

Ohne Gegenmaßnahme waren es 136,3 KB, der Bau war rot. Die Dateien des Exports (Ausgangsbuch, zwei
BMD-Stapel) werden jetzt erst mit „Zeitraum zusammenstellen“ geladen (`exportDateien.ts`); kommt der
Baustein nicht an, steht die Meldung wie bei nicht geladenen Rechnungen (Gegenprobe gesehen: ohne die
Abfrage bleibt die Karte stumm).
Danach bezieht auch das Belegarchiv diesen Baustein (c4eebe3), das soll einen Baustein sparen —
**nach dieser Änderung wurde nicht mehr gebaut.** Neu sind `exportDateien` und ein eigener Baustein
für `Angaben.tsx`.

## Bilder

`bilder-15/szenen-vorher` und `szenen-nachher`: 19 Szenen bei 375, 834 und 1.440 px, dazu dunkel.
Zweite Durchsicht in `bilder-15/rand` (leer, 43 Rechnungen, Namen mit 100 Zeichen, Ladefehler, ohne
Netz, unlesbare Datei, 30 Bewegungen) und bei 1.200 px. Keine Zeile ist bei 375 oder 834 px höher
als vorher; der Export ist um die Segmente höher.

## Nicht gebaut, mit Grund

- **Hinweis beim Entfernen einer Stundenposition (E-F21, E-B5):** der Wortlaut ist nicht
  entschieden; die Stelle ist unverändert. Vorschlag, an der Stelle der entfernten Zeile und nur,
  solange ihre Buchungen mitgesperrt würden: „Die Stunden dieser Zeile gelten mit dieser Rechnung
  trotzdem als verrechnet — ohne Betrag.“
- **Hinweis auf wartende Retouren (I-M6):** zurückgestellt, Paket 25.
- **„Nicht verrechnet“ und „Mahnlauf“ in halber Breite und ihrer Zeilenform:** so entschieden (E98, E-R9).
- **Teilbezahlte Rechnungen ohne Spalte „fällig“:** die Maßlinie (B2) braucht den Platz.
- **Vier Kennzahlen brechen am Tablet auf 3 + 1 um** (Kontoauszug, Nachkalkulation): Bestand am
  gemeinsamen Baustein `Metric`, in keinem Befund des Pakets.

## Texte für Handbuch, Stand, Grenzen

- **Handbuch, „BMD: Kundennummer und Zahlungsstapel“ und Aufzählung am Ende:** die Dateien stehen
  untereinander mit Name und „Laden“: „Rechnungsausgangsbuch“, „Buchungsstapel für BMD“, „Zahlungen
  und Skonto für BMD“. Darüber wählen „Vormonat“, „Dieser Monat“ und „Quartal“ den Zeitraum vor.
- **Handbuch, „Nachkalkulation: Zeile und Seitenfenster“:** statt „Erlös aus Rechnungen oder aus dem
  Angebot“: „woher der Erlös kommt, wenn er nicht aus Rechnungen stammt“.
- **Handbuch, „Kontoauszug abgleichen“:** „Die Datei lässt sich am Computer auch auf die Seite
  ziehen. Antippen einer Bewegung zeigt Auftraggeber, IBAN, Zweck und die Zuordnung.“
- **Handbuch, neuer Eintrag „Rechnungen am Handy und Tablet“:** „Positionen stehen untereinander,
  jeder Betrag ist zu sehen. Am Computer legt Enter die nächste Position an, Strg+Enter erstellt die
  Rechnung.“ · „Rücklastschrift: im Fenster ‚Zahlungen‘ den Schalter setzen; vorgeschlagen ist die
  letzte Zahlung über die Bank.“
- **Stand, Abschnitt 11:** „Paket 15: ‚Rechnung stellen‘ am Handy und Tablet bedienbar, Beträge auf
  einer Flucht, jede Angabe einmal; Export mit Zeitraum zum Antippen; Kontoauszug per Ablegen;
  Rücklastschrift am iPhone.“
- **Grenzen:** keine neue. Offen bleibt E-F21 (Wortlaut).

## Beim Zusammenführen

- **Bausteinzahl zuerst prüfen:** das Paket steht an der Grenze von 260.
- **Sichere Textkonflikte** mit den Ständen der Pakete 13, 14 und 19 und `stufe-c-eins`
  (mit `git merge-tree` geprüft): `style.md` (Abschnitte am Ende) und `woerter.test.ts` überall;
  `v10-entfernt.json` (JSON zusammenführen, meine sechs Einträge stehen am Ende), `rollen.spec.ts`,
  `bausteinWaechter.test.ts` und `warntextKurz.test.ts` je nach Zweig. Abschnitte in `style.md` und
  `v10-entfernt.json` beide behalten; in den Wächterlisten bleibt ein Eintrag weg, den eine Seite
  gestrichen hat.
- **Ohne Textkonflikt, aber beidseitig geändert:** `raster.spec.ts`, `bewegungen.spec.ts`,
  `punkte.spec.ts`, `schriftskala.test.ts`, `untertitelListe.test.ts`, `lot-verwaltung.css`.
- `ConfirmDialog` hat `mitEnter` neu (Vorgabe aus).
