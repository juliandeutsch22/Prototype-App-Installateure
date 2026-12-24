# Paket 13 — Hülle und Startseite: Umsetzung

Keine Migration, keine Edge Function. Zwei Fassungen aus Plan 10.6 sind nicht gebaut, sie liegen
als Bilder vor („Nicht gebaut“ unten).

## Gebaut

### Hülle

| Punkt | Was jetzt gilt | Wo |
|---|---|---|
| D1-A19 | Die Seitenleiste rollt in sich: Betrieb und Suche oben, Name, „Problem melden“, Darstellung, „Abmelden“, Marke und Rechtstexte unten stehen fest, dazwischen rollt die Navigation und läuft an der Kante aus. Bei 1.440 × 900 war sie je nach Rolle bis 1.449 px hoch, „Abmelden“ lag unter dem Rand. Der aktive Punkt steht beim Laden im Bild, das Lot rollt mit. Auf sehr niedrigen Fenstern rollt wie bisher die ganze Leiste | `Layout.tsx`, `NaviLot.tsx`, `lot.css` |
| D1-B13 | Der Schalter der Darstellung trägt in der Seitenleiste sein Wort, „Dunkle Darstellung“; ein Klick auf das Wort schaltet mit | `Layout.tsx` |
| D1-I3 | Der Seitentitel kommt am Handy aus der Größe über dem Inhalt in die Kopfinsel (160 ms, nur Lage, Größe, Deckkraft); mit „Bewegung reduzieren“ sofort | `lot-feinschliff.css` |
| D1-C8 | „Suchen oder springen“ liegt am Handy genau auf der Kopfinsel, mit Lupe und „Abbrechen“, und reicht bis zur Tastatur. Das Feld hat beim Antippen im selben Zug den Fokus. Der Platzhalter ist am Handy kürzer, damit er neben „Abbrechen“ passt. Am Schreibtisch unverändert ein Fenster ohne den Knopf | `Suchfenster.tsx`, `lot.css` |
| D1-A20 | „Neue Fassung“ steht am Handy 8 px über der Fußinsel, mit deren Luft und Rundung, unter Fenstern und Rückfragen | `NeueFassung.tsx`, `index.css` |
| D1-I9 | Der laufende Arbeitstag hat im dunklen Satz eine helle Kontur (Kontrast zum Grund 2,3 statt 1,23); Fläche und heller Satz unverändert | `lot-timer.css` |
| D1-I11 | Ziehen zum Aktualisieren auch in Seitenfenstern ab dem Tablet, die eine Liste zeigen — nie, wo ein Eingabefeld steht, und nicht am Handy, wo der Zug das Blatt schließt | `ZiehenZumAktualisieren.tsx` |
| D1-B14, D1-I18 | Wer unter „Einstellungen“ nur sein Konto hat, sieht in Seitenleiste, „Mehr“, Profil und Suche „Mein Konto“ mit der Person im Kreis. Leitung und Buchhaltung sehen weiter „Einstellungen“ | `navigation.ts`, `naviSymbole.ts` |
| D1-T22 | „Keine Verbindung. Ob eine Buchung vorgemerkt wurde, zeigt ihre Bestätigung.“ Dazu steht das Zeichen am Handy neben dem Satz statt allein darüber — auch im Band des Einblicks | `Verbindungsband.tsx`, `Supportsitzung.tsx` |
| D1-T23 | Rückfrage beim Abmelden: was noch auf dem Gerät liegt und dass es erst nach der Anmeldung hier hinausgeht; der übrige Text entfiel | `Layout.tsx` |
| V-11 | „Problem melden“ mit dem Baustein `TextareaField` | `ProblemMelden.tsx` |
| aus 9b | „Details“ im Supportband 44 px breit | `Supportband.tsx` |

### Startseite

| Punkt | Was jetzt gilt | Wo |
|---|---|---|
| D1-T2, D4-T2, D1-P9, D4-P1 | Meta-Zeile: Tag und Datum, an einem Feiertag dessen Name. Die Rolle nur im Einblick des Supports („Support (lesend)“, „Support (mitarbeiten)“), auch am Handy. Die Dachzeile bleibt | `DashboardView.tsx` |
| D4-T3 | „Nicht geladen: … Dort kann trotzdem etwas anstehen.“ mit „Erneut versuchen“ an Ort und Stelle | `DashboardView.tsx` |
| D1-A15 | „und N weitere“: das „›“ kommt vom Baustein; was hier aufklappt, trägt kein Zeichen | `Handlungsbedarf.tsx`, `HeuteListe.tsx` |
| D1-B11 | „Aufgabe“ am Handy überall wie am ersten Einsatz, ab dem Tablet unverändert | `lot-start.css` |
| D1-A11 | Pfeile in „Startseite anpassen“ mit dem Radius der Knöpfe | `lot-verwaltung.css` |
| E-F1 | Die Zahl steht in Klammern am Kartentitel: „Dein Einsatz heute (2)“, „Die Mannschaft heute (4 im Einsatz)“ | `StartKarte.tsx` |
| D1-P4, D4-P5 (Teil) | Mengen mit Einheit statt „×“, Nummern und Zeiten am Einsatz in Plex Mono ohne Punkt | `regeln.ts`, `HeuteEigene.tsx` |
| D4-T21 (Teil) | „Eingeteilte fehlen“ nannte „heute“ zweimal in derselben Zeile — einmal entfiel | `aufbau.ts` |

## Unterwegs gefunden und behoben

- **Eine Person zählte doppelt.** Wer am selben Tag zweimal auf derselben Baustelle steht (vormittags
  und nachmittags), stand in „Die Mannschaft heute“ mit zwei Personen und doppeltem Namen.
- **„Max urlaub“:** der Grund einer Abwesenheit hing klein geschrieben am Namen. Jetzt in Klammern
  wie in der Planung: „Max (Urlaub)“.
- **Meldung beim Beginn eines Einblicks** zeigte im Fehlerfall den rohen Text der Technik.
- **Vorschau:** der Startseite der Leitung fehlten dort Baustellen und Einsätze (ein Ersatzmodul
  lieferte nichts). Nur die Beispieldaten waren betroffen, nicht die App.
- **Leistungsbudget:** `Angaben` lag als eigene Datei und brachte die Startseite auf 71 von 70. Der
  Baustein liegt jetzt im gemeinsamen Teil (`bausteinSchnitt` in `vite.config.ts`), so holt auch
  keine weitere Seite dafür eine Datei mehr.

## Nicht gebaut, mit Grund

| Was | Grund |
|---|---|
| Zeilen der Themen (D4-P2, Hauptteil von D4-T21) | Plan 10.6: erst die Fassung wählen. Bis dahin bleiben die Zeilen; ihre Einträge in `punktWaechter.test.ts` (`aufbau.ts`, `regeln.ts`, `HeuteLeitung.tsx`) stehen deshalb noch da |
| Grund der Timer-Leiste (D1-B10) | Plan 10.6: Weiß kann gewollt sein |
| Pfeil der Rüstliste („und N weitere →“) | `RuestlisteAbhaken.tsx` gehört zu Paket 14 |
| `ort="Einstellungen"` in `NotificationSettings.tsx` | gehört zu Paket 20 |

**Am Gerät zu prüfen** (in Chromium und WebKit nicht nachstellbar): „Neue Fassung“ über der Fußinsel
(D1-A20), Tastatur beim Antippen der Suche am iPhone (D1-C8), Ziehen im Seitenfenster am iPad (D1-I11).

### Bildfassungen für die Wahl aus Plan 10.6

Die Bilder liegen beim Auftrag (Ordner `bilder-13/vorlagen`), nicht im Repository.

**Zeilen der Themen (D4-P2)**, Geschäftsführung und Projektleitung, alle Themen aufgeklappt:

| Fassung | Höhe aller Zeilen bei 375 px (Geschäftsführung) | Was sich ändert |
|---|---|---|
| A heute | 1.717 px | bis zwei Punkte in einer Zeile |
| B Papier: Wert rechts neben dem Titel, darunter Zustand und eine Angabe | 1.670 px | ruhiger, verliert aber Angaben (wer im Einsatz fehlt, der Weg „Einstellungen · Rechnungsvorgaben“); bei langem Titel drängt der Wert in die zweite Zeile; bei 390 px wächst eine Zeile der Projektleitung |
| **C Empfehlung:** nach dem Zustand ein Abstand statt des Punkts, „Einstellungen › Rechnungsvorgaben“ | 1.717 px | höchstens ein Punkt je Zeile, nichts fällt weg, keine Zeile wächst bei 375, 390, 834 und 1.440 px; das Aktionswort („verrechnen“, „entscheiden“) bleibt vorn |

**Timer-Leiste (D1-B10):** A weiß wie heute, B auf dem Grund der Inseln (`--surface-2`).
**Empfehlung B:** am Handy gehört sie damit sichtbar zur Fußinsel; ab dem Tablet liegt sie über
weißen Blättern und hebt sich dort erst so ab. Im dunklen Satz ist der Unterschied klein.

## Prüfungen und Gegenprobe

**Gegenproben** (neue Prüfungen am Stand 1c2602b, vor dem Paket):

| Datei | Neuer Stand | Alter Stand |
|---|---|---|
| `DashboardView.test.tsx` | 93 grün | 10 rot, 83 grün |
| `tests/links/start.spec.ts` | 7 grün | 5 rot, 1 grün („bleibt gleich“); der 7. Fall (Abstand vor der Klammer) nur gemessen: 8,0 statt 4,6 px |
| `tests/links/huelle.spec.ts` | 18 grün | 14 rot, 4 grün („bleibt gleich“); der später dazugekommene Vergleich des Platzhalters lief nicht am alten Stand |

`huelle` und `start` zehnmal unter Last: 250 von 250 grün.

**Läufe** (Rechner mit drei Paketen zugleich, Last 20–40):

| Lauf | Ergebnis |
|---|---|
| `tsc`, `lint` | ohne Befund |
| Einheitslauf, Grenze je Fall 20 s statt 5 s | 9.655 grün. Mit 5 s zuvor 4 rot: eine echte (Erwartung an die Stilregel der Startkarte, nachgezogen), drei Zeitüberschreitungen in Akte, Rechnungen und Handwerksschein |
| Linkprüfung Chromium | 389 grün, 2 rot in `bewegungen` (B4 Haken, B10 Zuklappen). Beide sind wiederholt auch am alten Stand rot: B10 je 5 Läufe neu 3, alt 4; B4 je 30 Läufe neu 3, alt 1 |
| Linkprüfung WebKit (`webkit-premium`) | 68 grün, 29 übersprungen, 1 rot (`bewegungen` B8, Gespräch bleibt beim Neuesten). Je 6 Läufe neu 5, alt 4 rot |
| Durchklick, 21 Dateien in drei Projekten | 93 grün, 10 übersprungen, 1 rot (`naviLot` Tablet) |
| `naviLot` einzeln wiederholt | 8 von 8 Fahrten rot, am alten Stand unter derselben Last 2 von 2 an derselben Stelle: die Prüfung wartet fest 1,5 s, der Seitenwechsel kam später. In der Vorschau fährt das Lot in beiden Ständen gleich weit (271 px). Auf ruhigem Rechner noch zu bestätigen |
| `pruefen:inhaltsregel` | nicht gefahren (Rechner belegt) |

**Leistungsbudget:** vor dem ersten Bild 279,5 KB (vorher 279,3), 258 Bausteine (vorher 258, Grenze 260),
Startseite 112,3 KB in 70 Dateien (Grenze 135 KB / 70). Der gemeinsame Baustein wächst von 97,8 auf rund
98,6 KB (Grenze 100), weil die Begleitzeile dorthin gezogen ist — ohne das hätte die Startseite 71 Dateien geladen.

## Texte für Handbuch, Stand und Grenzen

- **Handbuch, Was ist neu:** „Am Schreibtisch bleiben Name, ‚Abmelden‘ und ‚Problem melden‘ in der
  Seitenleiste stehen, nur die Navigation dazwischen rollt. Am Handy liegt die Suche oben, mit
  ‚Abbrechen‘. ‚Mein Konto‘ heißt überall so. Fehlt auf der Startseite ein Teil, holt ihn ‚Erneut
  versuchen‘. Wer an einem Tag zweimal auf derselben Baustelle steht, zählt in ‚Die Mannschaft
  heute‘ einmal.“
- **Stand:** Paket 13 gebaut; offen die zwei Fassungen aus 10.6 und die drei Prüfungen am Gerät.
- **Grenzen:** Ziehen zum Aktualisieren gibt es nicht in Fenstern mit Eingabefeld (Datenverlust) und
  nicht in Blättern am Handy (dort schließt derselbe Zug das Blatt).
