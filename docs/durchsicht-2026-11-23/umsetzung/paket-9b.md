# Paket 9, zweite Hälfte — Zeile und Flucht, Suche, kleine Werte, Wächter: Umsetzung

Schritte 4, 5 und 7, aus Schritt 9 alle Wächter außer „Form unter Fokus gleich“, „⋯ nur in …“
und „Fuß im Bild“, aus Schritt 10 der Suchbaustein. Schritte 1, 2, 3, 6 und 8 stehen in
`paket-9a.md`. Keine Migration, keine Edge Function.

## Gebaut

### Schritt 4 — Zeile und Flucht

| Punkt | Was jetzt gilt | Wo |
|---|---|---|
| V-1, D2-A5 | `.leer` in einer bündigen Karte auf der Blattflucht (24 px, Handy 16); „Weitere … laden“ trägt den Rand am Baustein `Nachladen` — sechs Rahmen mit `px-4` in fünf Ansichten entfielen, und zwei Stellen ganz ohne Rahmen (Scheine der Baustellenakte, Anforderungen) klebten am Rand; Auswahl „Top“ und die Sätze „Künftig“, „Früher“, „Die jüngsten …“ der Liegenschaftsakte über `blatt-einzug`; der Leerzustand mit Zeichnung hält den Rand auch in einem Rahmen („Deine erste Wartung.“, Handy 8 → 16) | `index.css`, `Nachladen.tsx`, `LiegenschaftView.tsx` |
| V-2, D3-11 | Arbeitszeile: Kästchen bei 24 (vorher 20), Schritt endet bei 24 (vorher 16); Handy unverändert. Der Text rückt mit dem Kästchen von 64 auf 68 px, sein Abstand dazu bleibt 12 | `lot.css` |
| V-B10 | erste und letzte Spalte einer Tabelle im Blatt ohne Polster zum Rand; nur `.karte-koerper`, nicht im Rechnungsfenster | `index.css` |
| V-15 | Kopf der vier Akten (und des Auftragseingangs) endet bei 390, 834 und 1.440 px auf einer Rasterlinie. Drei Ursachen: Polster der Kennzeile (6 px), Stempelzeile unter langen Namen (26 + 4 statt 24), Zwischenluft der umbrechenden Meta-Zeile (4 px) | `lot-akten.css`, `lot-planlinie.css` |
| D2-A1 | Ausgleich im Kartenkopf nur für Textverweise (`a:not(.lot-knopf)`) | `index.css` |
| D2-A6 | Verweis als Wert ohne Mehrhöhe, in `akten-angaben` und `beleg-angaben`; in der Kontextspalte fallen damit auch 3 px weg (23 → 20) | `lot-auftraege.css` |
| D2-A14 | keine Linie unter der letzten Beleg- oder Baustellenzeile, solange nichts darunter folgt; die Zeile behält ihre Höhe | `index.css` |
| D1-A1 | Wischwort einzeilig, Polster 12 px, Aktion weiter 88 px | `lot-bewegung.css` |
| D1-A3 | 16 px Luft unter dem Titel eines Blatts | `lot.css` |
| D3-9 | Hülle von `SelectField` mit `min-width: 0` | `Field.tsx` |
| D3-15 | Kennwerte im Lager-Fenster wie am Beleg: Plex Mono 17/24. „Person im Monat“ stand bei 18 und kam mit — sonst wären es weiter zwei Größen. Der Deckungsbeitrag bleibt 24 | `lot-material.css`, `lot-uebersicht.css` |
| D3-B11 | am Baustein stimmt der Tabellenkopf (12 versal); die drei Tabellen ohne `tabelle` stehen in der Liste des Wächters mit ihrem Paket (15, 19, 20) | — |
| D1-I5 | `:hover` nur für Zeigegeräte: gesetzt beim Bauen für jede Regel (`postcss.zeigegeraet.js`), nicht an rund 90 Stellen — eine neue Regel ist damit von selbst richtig. `any-hover` statt `hover`, damit das iPad mit Maus E96 behält | `postcss.config.js` |
| D1-I4 | jede ganz antippbare Zeile gibt beim Drücken in `--hover-flaeche` nach (vorher vier Klassen, in der Fläche der Auswahl); Ausgewähltes behält seine Fläche | `lot-feinschliff.css` |

### Schritt 5 — Suche

- **`Suchfeld`** (in `LotBausteine.tsx`, bei der Listenleiste — als eigene Datei hätte es die
  Baustellenakte auf 70 von 70 Dateien gebracht): ein Baustein, der Rahmen ist das `label` (V-5). Verwendet von `Listenleiste`,
  Postfach, „Neue Nachricht“, Mitarbeiterübersicht, Ablage „Noch einzuplanen“ und der Übersicht
  der Einstellungen (D4-B5). Platzhalter, Kennungen, Namen und `?suche=` sind dieselben.
- In den Einstellungen steht „Einstellung suchen“ nicht mehr als Beschriftung darüber, sondern ist
  der Name für die Vorlesehilfe; der Platzhalter mit den Beispielen bleibt sichtbar.
- **Platzhalter** (V-6): eine Grundregel für `input` und `textarea`; auch das Suchfenster (Strg K)
  trug das blasse Grau. Die Schwelle „ab 9“ der Ablage gilt nur dort.
- **Tablet** (D2-A13): bricht die Leiste um, nimmt die Suche ihre ganze Zeile. Am Schreibtisch
  30 rem rechts wie vorher. Die Leiste der Anforderungen behält 18 rem (E72).

### Schritt 7 — Nachbarstellen, Gewicht, Radien

- **V-B1:** „Betrifft: …“ an den Modulen 24 statt 18 px (Regel für jeden `text-meta` in einer
  Begleitzeile), Verweis im Kartenkopf 16 px wie in der Kontextspalte. `/settings/module` wird
  am Handy 312 px länger (4.966 → 5.278).
- **V-B6:** 500 für Weiterführendes und Handlungen, 400 für Kontaktdaten — das galt schon überall
  außer an „und N weitere →“ der Startseite; berichtigt und festgeschrieben. „Anfordern“ und
  „Nachricht“ am Einsatz stehen in der Kontaktzeile und behalten deren Gestalt (E72, geprüft in
  `Einsatzaktionen.test.tsx`).
- **V-B7:** zwei Tokens statt 2, 3, 4, 5 und 6 px: `--radius-zeichen` (4) und `--radius-strich` (2).
  Ein einziger 4-px-Wert, wie im Papier vorgeschlagen, machte die 9 px breiten Tagesstriche am
  Handy zur Kapsel (angesehen, verworfen). Die Wochenzellen 6 → 8 px (angesehen).

### Schritt 9 — Wächter

Jede Ausnahme steht mit Grund oder mit dem Paket, das sie streicht. **Die Listen sind genau:** ist
eine Stelle berichtigt, wird die Prüfung rot, bis der Eintrag weg ist.

| Wächter | Datei | Offen (Paket) |
|---|---|---|
| Tastfläche 44 px, jede Route bei 390 px, auch als Mitarbeiter, alles aufgeklappt | `tests/links/tastflaeche.spec.ts` | „alle ausblenden“ (14), „Im Plan ansehen“ (19), Kontaktzeilen der Listen (18, 14), „i“ der Zwei-Faktor-Einrichtung (20), „Details“ im Supportband (13) |
| Raster über alle Seiten der Navigation, `/worksheet`, `/assignments/tag`; Testdaten mit beiden Arbeitskarten der Rechnungen | `tests/durchklick/raster.spec.ts` | die drei Stellen aus V-3 (14, 15, 17), je Kante mit Pixeln |
| Flucht auch für Karten ohne Titel, für Felder und Knöpfe, mit Liegenschaftsakte | `tests/durchklick/flucht.spec.ts` | — |
| Rollen `th` 12, `dt` 13, `.titel-karte` 18, auch in den Fenstern der ersten Zeile und der Hauptaktion | `tests/links/rollen.spec.ts` | V-8 (19), V-9 (15, 17), V-10 (20), „Passwort vergeben“ (20) |
| `<table>` nur mit `tabelle`; `<label>` mit `text-meta` nur in `Field`; `text-lg` bis `3xl` nur benannt | `tests/unit/bausteinWaechter.test.ts` | V-8, V-11, V-7, V-12, V-10, D4-A3 |
| `type="search"` nur im Suchbaustein | `tests/unit/suchfeldWaechter.test.ts` | — (elf Auswahlfelder gewollt) |
| Radien nur aus Tokens, Gewicht der Verweise | `tests/unit/radienUndVerweise.test.ts` | — |

### Schritt 10 — Musterseite

„Suche in einer Liste“ und „Suche für sich“ (`MusterSuche.tsx`).

## Unterwegs gefunden

- **Behoben:** der Rückweg der Akten („← Zur Kundenliste“) hatte 52 px Polster, aber der Titel
  darunter lag darüber: wirksam 38 px. Mit `position: relative` trifft der Finger die 52.
- **Neu, in keinem Papier, nicht behoben (Seitenpakete 18 und 14):** Adresse und Telefon in den
  Zeilen von Kunden und Baustellen haben am Handy wirksam 25 bis 37 px — die Zeilenkürzung
  (`-webkit-line-clamp`, `overflow: hidden` an `.zeile-meta`) schneidet ihr Polster ab. Im
  Einsatzplan überlappen Adresse und Telefon (36 px). Steht in der Liste des Wächters.
- **Neu, in keinem Papier, nicht behoben:** Reiterleisten blenden gelegentlich aus, obwohl alle
  Reiter Platz haben („Supportzugang“ bei 1.440 px, Liegenschaftsakte am Handy; am alten Stand
  ebenso gesehen). `randMerken` in `reiterImBild.ts` misst beim Einhängen, beim Rollen und bei
  Größenänderung des Fensters — nicht, wenn danach die Schrift ankommt und schmaler läuft.
- **Die Vorschau zeigte eine Ersatzschrift.** In einer Arbeitskopie mit verlinktem `node_modules`
  gibt Vite die Schriften nicht heraus („outside of Vite serving allow list“, 403); Bilder und Maße
  stimmen dann nicht mit der App. Abhilfe in der Arbeitskopie: `node_modules/@fontsource` als echte
  Kopie statt als Verweis. Alle Zahlen und Bilder dieser Datei sind danach mit DM Sans neu entstanden.
  In der CI und im Hauptverzeichnis tritt es nicht auf.

## Bilder vorher/nachher

Alle Seiten der Vorschau bei 390, 834 und 1.440 px, hell (Grund und erste Zeile offen, je 309
Bilder) und dunkel (242), dazu 375 px an Kunden, Scheinen, Mitarbeiterübersicht und Einstellungen.
Pixelweise verglichen, jede Art von Unterschied angesehen. Höhen ändern sich nur hier:

| Seite | Handy | Tablet | Schreibtisch | Grund |
|---|---|---|---|---|
| Baustellenakte | −48 | 0 | 0 | Kopf im Raster (V-15) |
| Auftragseingang, Akte | −24 | 0 | 0 | Kopf im Raster, D2-A6 |
| Benutzerakte | −24 | 0 | 0 | Kopf im Raster |
| Angebotsakte | 0 | −48 | 0 | Tabelle ohne Randpolster: die Bezeichnung bricht nicht mehr um |
| Einstellungen, Übersicht | −24 | −24 | −24 | keine Beschriftung über der Suche |
| Module | +312 | +168 | +144 | „Betrifft: …“ im Takt der Zeile (V-B1) |
| Urlaub | +48 | +48 | 0 | die Warnung „An 9 Tagen eingeteilt“ im selben Takt (V-B1) |

Die übrigen Unterschiede sind Uhrzeiten der Beispieldaten und die Reiterleiste (oben beschrieben).

## Prüfungen und Gegenprobe

Gegenprobe heißt: dieselbe Prüfung gegen eine Kopie des Stands 83be690, selbst gesehen.

| Prüfung | alter Stand | jetzt |
|---|---|---|
| `tests/links/zeileUndFlucht.spec.ts` (26) | 23 rot; grün nur, was gleich bleibt (V-1 und D2-A5 bei 390 px, D2-A1 „bleibt gleich“) | grün |
| `tests/links/suche.spec.ts` | 5 rot; grün die Pille der Nachrichten, der dunkle Satz und zwei „bleibt gleich“ | grün |
| `tests/links/nachbarstellen.spec.ts` (2) | 2 rot | grün |
| `tests/links/rollen.spec.ts` (8) | ohne Liste 6 rot — genau die offenen Stellen | grün mit genauer Liste |
| `tests/links/tastflaeche.spec.ts` | ohne Liste rot, jede offene Stelle gemeldet | grün mit genauer Liste |
| `tests/durchklick/flucht.spec.ts` (9) | 2 rot: „Deine erste Wartung.“ −4 px, Auswahl „Top“ −8 px | 9 grün |
| `tests/durchklick/raster.spec.ts` (5) | meldet die drei Stellen aus V-3 | grün mit genauer Liste |
| `suchfeldWaechter`, `radienUndVerweise` (Unit) | 7 rot, darunter 33 feste Radien | grün |
| `bausteinWaechter`, `zeigegeraet` (Unit) | ein Eintrag zu viel oder zu wenig in der Liste macht rot; ohne das PostCSS-Stück rot | grün |

Läufe am fertigen Stand:

| Lauf | Ergebnis |
|---|---|
| Unit und Ansichten, ganz | 607 Dateien, 9.514 grün |
| Links, Chrome der CI (153), ganz | 231 grün, 4 rot unter Last: Zeitmaße in `bewegungen.spec.ts` (B10, B12, zweimal E95). Einzeln wiederholt jede grün; B10 war dabei einmal rot, am alten Stand zweimal |
| Links, WebKit | 66 grün |
| Durchklick mit echter Datenbank, Chrome der CI | 19 grün: Flucht, Raster, Kontextspalte, Listenluft |
| Durchklick Handy, Tablet, Schreibtisch (Akten, Fokus, Blätter, Nachrichten, Material, Einsatzplan) | 82 grün — vor der Berichtigung der Schrift gelaufen |
| Inhaltsregel | 18 grün (12 Chromium, 6 iPhone) |
| Bau, Typen, Lint | grün |

Leistungsbudget ohne geänderte Grenze: 279,8 KB vor dem ersten Bild (vorher 279,3), 256 Bausteine
(256), Rechnungen 134,0 KB in 63 Dateien (133,9 / 63), Startseite 70 Dateien (70),
Baustellenakte 69 (69).

## Nicht gebaut

- **Zusammenziehen der Uhr beim Drücken (D1-I4):** der Plan grenzt D1-I4 auf Zeilen und Knöpfe ein.
- **Die offenen Stellen der Wächterlisten:** jede gehört einer Seite, und Stufe B baut keine Seite
  um. Das Paket steht am Eintrag; wer die Stelle berichtigt, muss den Eintrag streichen.
- **`:hover` am Gerät:** dass ein iPhone nach dem Tippen keine Fläche mehr stehen lässt, prüft
  hier die Regel (`any-hover`), nicht das Gerät. Am iPhone und am iPad mit Maus ansehen.
- **„Anfordern“ und „Nachricht“ am Einsatz im Gewicht 500 (V-B6):** sie stehen in der Kontaktzeile
  und sollen dort nicht herausfallen (E72).

## Texte für Handbuch, Stand, Grenzen

- **Handbuch (Einstellungen):** „Einstellung suchen“ steht als Suchfeld mit Lupe unter den Reitern,
  ohne eigene Beschriftung darüber. Sonst ändert sich kein Ablauf. Stempel: Zahl der Prüfungen.
- **Stand, Abschnitt 11:** „Paket 9, zweite Hälfte: ein Suchfeld für jede Suche; Zeilen, Tabellen,
  Leersätze und ‚Weitere … laden‘ stehen auf der Flucht des Blatts; Akten beginnen bei jeder Breite
  auf dem Raster; Berührung hinterlässt keine Hover-Fläche; kleine Radien aus zwei Tokens. Acht
  Wächter halten es fest, offene Stellen mit ihrem Paket in den Listen.“
- **Grenzen:** keine neue.
- **`style.md`** ist nachgezogen (letzter Abschnitt „Zeile, Suche und kleine Werte“).

## Beim Zusammenführen

`style.md` (Abschnitt am Ende), `MusterView.tsx` (ein Import, eine Zeile) und
`docs/ui-umbau/v10-entfernt.json` (letzter Eintrag) können mit anderen Paketen am selben Ende
stehen — beide Seiten behalten. Paket 11 spricht von „2 bis 6 px über einen eigenen Token“: das
sind jetzt `--radius-zeichen` (4) und `--radius-strich` (2).
