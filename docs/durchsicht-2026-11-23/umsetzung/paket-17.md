# Paket 17 — Planung: Woche, Monat, Tag und ihre Fenster: Umsetzung

Punkte: P-11, D4-A1, D4-A2, D4-A8, D4-A10, D4-A14, D4-B6, D4-B13, D4-C2, D4-T6, D4-T7, D4-T12, D4-T14,
D4-P4, D4-P5, D4-P9, N-D4-2; Teile von V-3, V-9, D4-A11, D4-T21, D4-C1 (c), D4-P12; aus Paket 9 das
Ungespeicherte am Termin, der Fuß der drei Fenster und der Eintrag aus V-3.
Keine Migration, keine Edge Function.

## Gebaut

| Punkt | Was jetzt gilt | Wo |
|---|---|---|
| P-11 | Arbeiten mehrere zu verschiedenen Zeiten, steht die Uhrzeit bei jeder Person: Woche (Baustellen), Tag-Fenster, „Tag“. Ist sie für alle gleich, steht sie einmal. Wer fehlt, gibt keine Zeit vor | `einsatzZeit.ts` (`zeitJePerson`), `useWochenDaten.ts`, `WochenRaster.tsx`, `TagFenster.tsx`, `AssignmentsView.tsx` |
| D4-A1 | „Tag“ am Handy: Kalender, Termine, Einsätze; „Einsatz planen“ ist die runde Hauptaktion und öffnet das Formular als Blatt, „Bearbeiten“ ebenso. Wer aus der Startseite, der Baustelle oder der Vorschau kommt, hat das Blatt mit der gewählten Baustelle offen. Ab 760 px steht das Formular wie bisher auf der Seite. Wer das Gerät mitten im Planen dreht, behält Blatt und Eingabe | `AssignmentsView.tsx` |
| D4-A2, D4-B8 | Fuß aller drei Fenster ist `Fensteraktionen fest`: eine Zeile, 72 px, auch bei 360 px. Der Knopf heißt „Speichern“; die Meldung „Einsatz und Rüstliste gespeichert“ bleibt | `EinsatzFormular.tsx`, `TagFenster.tsx`, `TerminFormular.tsx`, `Fensteraktionen.tsx` |
| D4-A8 | „Bis“ steht neben „Von“, der Tag darüber. „Uhrzeit entfernen“ bleibt | `TerminFormular.tsx` |
| D4-A14, D4-T7, D4-P12 | jede Position der Rüstliste hat eine Form: Name und Lagerstand links, Menge rechts, darunter der Zustand mit dem, was zu tun ist. „fehlt 2“ steht einmal; „Im Lager fehlen 2.“ nur noch, wo die Zeile keinen Zustand trägt | `RuestlistePlanen.tsx` |
| D4-B6 | „Personen / Baustellen“ steht links beim gezeigten Zeitraum, „Woche / Monat / Tag“ allein ganz rechts, wie in „Tag“; gemerkte Ansicht und Unteradressen unverändert | `Einsatzplanung.tsx`, `lot-planung.css` |
| D4-B13 | ein Tipp auf die ganze Zeile öffnet den Termin, überall im selben Fenster; „Termin löschen …“ dort im ⋯. Wer nur lesen darf, sieht dieselben Angaben ohne Felder | `TerminListe.tsx`, `TermineKarte.tsx`, `TerminFenster.tsx` |
| D4-C2 | „Verschieben …“, „Auf … kopieren“, „Entfernen …“ im ⋯ des Einsatzfensters (dieselben Wege wie am Einsatz, bei mehreren mit der Frage, wer); das Feld heißt beim Bearbeiten „Tag ansehen“. Ein Tab-Halt je Zeile, Pfeiltasten, Pos1 und Ende wie im Monat; in der Leiste am Einsatz ← und → | `EinsatzFenster.tsx`, `VerschiebenFenster.tsx`, `rasterTasten.ts` |
| D4-C1 (c) | das Fenster hat Abschnitte; „Material“ ist zugeklappt, solange alles gedeckt ist, sonst offen. Zugeklappt sagt der Kopf, was drin ist und wie viel nicht gedeckt ist. Beim Planen steht es offen | `EinsatzFormular.tsx`, `LotBausteine.tsx` |
| D4-T6 | der erste der beiden Sätze ist Hilfe an der Überschrift „Mitarbeiter“; der zweite (Überschreiben) bleibt | `EinsatzFormular.tsx`, `PersonPicker.tsx` |
| D4-T12 | Sicht „Baustellen“: die Terminkachel nennt den Ort nur, wenn er nicht der Baustelle der Zeile gleicht. Vorlesetext und `title` nennen ihn immer | `WochenEintraege.tsx` |
| D4-T14 | der Tag steht einmal als Überschrift über den Karten „Termine“ und „Einsätze“ | `AssignmentsView.tsx` |
| D4-P4, D4-P5, D4-P9 | Termin-Zeile mit der Uhrzeit in eigener Spalte; Kunde und Nummer als zwei Angaben; Unterzeile im Fenster ohne Punktkette. Kacheln bleiben gestapelt | `TerminListe.tsx`, `EinsatzAngaben.tsx`, `lot-planung.css` |
| D4-A11, D4-T21 (Tag-Fenster) | die Baustelle ist eine Zeile mit Pfeil und öffnet den Einsatz; der Stift daneben entfällt; höchstens drei Angaben je Zeile | `TagFenster.tsx` |
| N-D4-2 | hat ein Kunde in der Zeile oder am Tag zwei Baustellen, trägt die Kachel auch unter 1.200 px die Kurzbezeichnung, sonst die Nummer | `gleicherKunde.ts` |
| V-3 (`/assignments/tag`) | zwei Spalten mit 24 px Abstand auf dem Raster; beide Einträge in `raster.spec.ts` gestrichen. Der Grund von E24 (das Blatt rechts ragte um sein Polster in den Rand) gilt nicht mehr: Blätter stehen seit V10 mit ihrer Kante auf der Spalte | `AssignmentsView.tsx` |
| V-9 (Vorschau im Monat) | Beschriftungen 13 px; Eintrag in `rollen.spec.ts` gestrichen | `lot-monat.css` |
| D2-B3, E-F11 (Termin) | „Termin anlegen“ behält einen angefangenen Eintrag und sagt es („Entwurf von vorhin — verwerfen“), „Termin ändern“ und „Einsatz bearbeiten“ fragen beim Schließen; ein leeres Fenster schließt ohne Frage. Der Entwurf liegt nur im Arbeitsspeicher, je Konto und Betrieb: auf dem Gerät keine Kundendaten | `TerminFenster.tsx`, `EinsatzFenster.tsx`, `EingangView.tsx` |

Punktketten der Planung sind auf `Angaben` umgestellt; ihre Ausnahmen in `punktWaechter.test.ts` und
`punkte.spec.ts` sind gestrichen.

## Schon erledigt, nur geprüft

| Punkt | Stand |
|---|---|
| D4-A10 (E-M) | mit V11 gebaut: von 760 bis 1.199 px rollt der Monat seitlich, die Namensspalte klebt, „heute“ steht beim Öffnen im Bild. Gemessen: Tagesköpfe 50 × 55 px bei 834, 51 × 55 bei 1.194; Spalten 50 und 51 px. Neu ist die Prüfung dazu; `rand.spec.ts` misst jetzt auch die Seite des Monats (am Handy den Kalender); das Raster selbst bleibt ausgenommen, weil es am Tablet in sich rollt und Text im verdeckten Teil liegt |

## Unterwegs gefunden

- **`!eintrag` im Quelltext färbte alles um.** Tailwind liest jedes Wort im Quelltext, auch
  Programmcode: aus `!eintrag` (JavaScript „nicht“) wurde die Klasse „`.eintrag`, aber wichtig“, und die
  schlug Konflikt, Auswahl und Fokus der Kachel. Beim Zusammenführen für alle Klassen behoben: rund
  vierzig eigene Klassen hatten so eine ungewollte „wichtige“ Fassung. `tailwind.config.js` sperrt jetzt jede
  Klasse aus unseren Stilen; die übrigen 3.245 Regeln sind unverändert. `wichtigFalle.test.ts` hält es.
- **Zwei Bausteine mit demselben Klassennamen:** die Angaben im Fenster „Einsatz verschieben“ hießen
  beim Bauen zuerst wie die Kopfzeile der Einsatzkarte auf „Heute“ und hätten sie verstellt. Im Bild
  gesehen, umbenannt; `klasseEinmal.test.ts` meldet so etwas jetzt für alle Stildateien.
- **Beim Drehen des Handys ging die Eingabe verloren.** Quer ist ein Handy breiter als 760 px und wechselt die
  Fassung; Zeiterfassung, Urlaub, Sonderurlaub, Arztbesuch, Benutzer und die angefangene Nachricht wurden dabei neu
  aufgebaut. `useFormularPlatz` (`breiten.ts`) hält den Platz, solange das Blatt offen oder das Formular angefasst
  ist; das Gespräch steht in beiden Breiten an derselben Stelle. `drehen.spec.ts`: am alten Stand 10 von 12 rot.
- **Termin-Fenster:** Fenster und Formular darin trugen denselben Namen und wurden doppelt vorgelesen;
  den Namen trägt jetzt nur das Fenster.

## Benannte Grenzen

- **Felder im Monatsraster sind am Tablet 34 px hoch** (je Person eine Zeile, 68 bei zwei Einsätzen).
  E88 hat das Raster als dicht entschieden, E-M die Spaltenbreite; der Tageskopf darüber ist die
  44-px-Fläche zum selben Tag.
- **Der Wächter in `bedienregeln.test.ts` kennt „planen“ nicht.** Der Titel „Einsatz planen — …“ kommt
  aus einem Wert, nicht aus einem festen Text an der Karte; der Wächter liest nur Festes. Dass das
  Formular am Handy im Blatt steht, prüfen `AssignmentsView.test.tsx` und `planungFenster.spec.ts`.
- **„Einsatz löschen“ je Person bleibt im Fenster**, zusätzlich zu „Entfernen …“ im ⋯: keine Aktion wird
  verlegt (D4-B8).
- **`terminKopf` und `bezugText`** schreiben weiter eine Punktkette; sichtbar sind sie noch im Eingang und
  auf der Startseite (Pakete 18 und 13).

## Prüfungen und Gegenprobe

Gegenprobe heißt: dieselbe Prüfung gegen eine Kopie des Stands `052cede`, selbst gesehen.

| Prüfung | am alten Stand |
|---|---|
| Modulprüfungen der Planung, Termine und Fenster (P-11, D4-A1, A2, B6, B8, B13, C2, P4, P5, P9, T6, T7, T14, V-9, D2-B3, E-F11) | 116 von 457 rot |
| D4-T12: der Termin nennt in der Sicht „Baustellen“ den Ort der Zeile nicht noch einmal | rot |
| Drehen bei offenem Blatt | rot, sobald die Verriegelung `imBlatt` fehlt |
| `planungFenster.spec.ts`: Fuß je Fenster und Breite, „Tag“ am Handy, zwei Baustellen eines Kunden | 20 rot; grün bleiben „Termin ändern“ bei 834 und 1.440 px und die Tagesköpfe des Monats (D4-A10 war gebaut) |
| `rollen.spec.ts` ohne die Ausnahme V-9 | rot mit fünf Beschriftungen (15 statt 13 px) |
| `wichtigFalle.test.ts`, `klasseEinmal.test.ts` | Gegenprobe steht in der Prüfung selbst |

**Ergebnis am auszuliefernden Stand** (mit Paket 20 zusammengeführt):

- Typen und Lint ohne Befund; Modulprüfungen 10.964 von 10.964 grün.
- Leistungsbudget eingehalten, nicht angehoben: 287 KB vor dem ersten Bild, 256 Bausteine.
- Seitenprüfungen in Chromium 537, in WebKit 102 grün. Rot war eine Prüfung mit einem überholten Wähler
  (`zeileUndFlucht`, D1-A3): Ein Formular, das beim Drehen stehen bleibt, ist auch am Handy das Fenster und nicht mehr
  das Blatt. Der Abstand selbst war und ist 16 px; ohne ihn ist die Prüfung rot.
- Durchklick gegen den örtlichen Stapel: Chromium und Tablet 164 grün, WebKit 66 grün. Zwei WebKit-Wege waren zuerst rot
  (private Nachricht, Ziehen im Wochenplan): die Verbindung zum örtlichen Server brach ab, weil ein großer Messbestand
  rund 25.000 Push-Aufrufe in dessen Warteschlange gelegt hatte (Kong: „worker_connections are not enough“). Nach dem
  Räumen beide Dateien je zweimal auf Telefon und Tablet: 26 von 26 grün.
- Fund der CI: Der Fuß von „Termin ändern“ hatte bei 360 px nur 6 px Spielraum und brach mit der Ersatzschrift um (129 statt
  73 px, nachgestellt mit gesperrten Schriftdateien). Der Knopf heißt jetzt „Speichern“, wie D2-B4 es für jedes Ändern sagt;
  der Fuß bleibt auch bei 320 px und mit der Ersatzschrift eine Zeile. Die Prüfung misst zusätzlich 320 px und wartet nach
  dem Öffnen auf die Schrift.
- Rundgang unter der Inhaltsregel: 18 von 18 grün (vor dem Zusammenführen; die CI wiederholt ihn).
