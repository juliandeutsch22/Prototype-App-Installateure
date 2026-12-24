# Paket 9, erste Hälfte (9a) — Fokus, Fuß, Ungespeichertes, Titel, Kreis: Umsetzung

Schritte 1, 2, 3, 6, 8, dazu aus Schritt 9 drei Wächter und aus Schritt 10 die Musterkarten. Die
Schritte 4, 5, 7 und die übrigen Wächter baut die zweite Hälfte.

## Gebaut

1. **Fokus (V-13).** Die Rundung steht in `:where(:focus-visible)` (`src/index.css`): Felder,
   Knöpfe und Fenster behalten ihre Form, Elemente ohne eigene Rundung bekommen weiter 8 px. Farbe,
   Breite und Versatz des Rings sind unverändert.
2. **Fuß von Fenster und Blatt.**
   - D1-C1, D1-B15: Im Blatt klebt die `Aktionsleiste` sofort; „Zeit buchen“ ist beim Öffnen im
     Bild. Auf der Seite bleibt G22 (klebt erst nach dem Rollen).
   - D2-A2: Die Speicherleiste im Akten-Fenster reicht bis an die Kante. **Ursache genauer als im
     Papier:** Tailwind hält `!blatt` im Quelltext (`if (!blatt)`) für seine Schreibweise „wichtig“
     und legt von jeder Regel mit `.blatt` eine Fassung mit `!important` an. In der Aufzählung
     `:is(.blatt, .fenster, …)` galt sie für alle Fenster. Die Regel steht jetzt über die Rolle.
   - Dieselbe Regel gilt für jedes Formular mit `Aktionsleiste` in einem Seitenfenster, auch ab
     1.200 px („Zeit für einen Mitarbeiter erfassen“).
   - D3-4, D2-A3: Aktionsreihe der Rechnung über die volle Breite, an ihrer Stelle.
   - D3-5: im Lager-Fenster eine Linie, auch mit „Bestand je Ort“; der Abstand bleibt.
   - D1-B3, D4-B8: Baustein `Fensteraktionen fest`, Regel in `style.md`. Keine Aktion ist verlegt,
     „Deaktivieren“ bleibt, wo es ist (E-B20).
   - Dazu: ein Feld, in das der Tabulator springt, steht nicht hinter dem Fuß
     (`scroll-padding-bottom` im Rollbereich des Fensters).
3. **Ungespeichertes (D2-B3, E-F11):** `FormularFenster` (`neu` / `bearbeiten`) und
   `useFormularEntwurf`. `AktenBearbeiten` benutzt denselben Baustein, sein Verhalten ist gleich.
   Der Entwurf überlebt Schließen und Seitenwechsel, nicht Neuladen und Personenwechsel.
6. **Titel in der Kopfinsel (D1-A17):** Der Browser liefert dem Beobachter mehrere Stände in einem
   Zug, ältester zuerst; gelesen wurde der erste, jetzt der letzte.
8. **„Neu in dieser Liste“ (E-N):** Baustein ist `NeuKnopf` (E76), unverändert; neu sind Regel
   (`style.md`), Musterkarte und Wächter.

**E-B23 (klebende Speicherleiste ab 1.200 px): geklärt, nichts gebaut, `style.md` U1 berichtigt.**
Dass sie dort still steht, ist eine Entscheidung: `docs/design/linie.md` („Feste Aktionsleiste am
Telefon“, ab Schreibtisch `position: static`; `/settings/*`: „Speichern in Aktionsleiste (Telefon)
bzw. rechts unten (Schreibtisch)“), der Kopf von `Aktionsleiste.tsx`, und am 15.11.2026 bestätigt
(B4: „am Schreibtisch steht sie still unter dem Formular und bleibt“) mit eigener Prüfung
(`bewegungen.spec.ts`, „gleich geblieben: am Schreibtisch bleibt die Leiste stehen“). Folge: Bei den
Firmendaten steht die Leiste am Schreibtisch weiter unter dem Bild.

## Prüfungen mit Gegenprobe

| Prüfung | Gegenprobe (selbst gesehen) |
|---|---|
| `tests/links/fokusForm.spec.ts` (7), auch in `webkit-premium` | Stand davor: 6 rot; „Verweis ohne eigene Rundung bekommt 8 px und den Ring“ in beiden Ständen grün |
| `tests/links/fensterFuss.spec.ts`: Fuß im Bild, Kante, volle Breite, eine Linie, Tabulator, Baustein | Stand davor: 12 rot (Zeitblatt neu und bearbeiten, Zeit erfassen bei 390 px; viermal Kante; dreimal Rechnung; zweimal Lager); Tabulator ohne `scroll-padding-bottom` rot |
| `tests/links/kopfTitel.spec.ts` (2), `handyInhaltZuerst.test.tsx` (+1) | Stand davor rot; „Seite, die oben beginnt“ in beiden grün |
| `Aktionsleiste.test.tsx` (+1), `Fensteraktionen.test.tsx` (3), `FormularFenster.test.tsx` (11) | G22 auf der Seite, Lese-Fassung ohne Knöpfe und leeres Fenster als „bleibt gleich“ |
| `bedienregeln.test.ts`: ⋯ nur im Seitenkopf, im Fuß, im Fenster, an der Zeile (+3) | vier falsche Formen fallen auf; am Bestand genau die eine Ausnahme (Angebotsakte, E-R4) |
| `neuKreis.test.ts` (3) | ein neuer Wortknopf fällt auf |
| `aktionsleisteTelefon.spec.ts` | umgestellt: vorher verlangte sie, dass die Leiste beim Öffnen über keinem Feld liegt — das ging nur, weil der Knopf unter dem Rand lag |

`fokusForm.spec.ts` steht unter `tests/links` und nicht in `fokusRahmen.spec.ts` (so der Plan): dort
geht es um jedes Element vieler Seiten, und die Vorschau zeigt sie ohne Datenbank.

**Endläufe (24.12.2026, bei stark belegtem Rechner):**
- Einheit: 9.504 von 9.510 grün. Rot: sechs Fälle in `LagerorteLager.test.tsx`, alle „timed out in
  5000ms“; einzeln dreimal grün, so schnell wie im Stand davor (11 s, davor 12 s).
- Bau samt Leistungswächter grün: gemeinsamer Baustein 99,6 KB (Grenze 100), 257 Bausteine (260).
- Links, Chromium: 236 grün, 1 rot — „Kunde bearbeiten (Akte)“ bei 390 px in der neuen
  `fensterFuss.spec.ts`. Fehler der Prüfung, nicht der App: sie suchte „Bearbeiten“ unter ⋯, beim
  Kunden ist es die Hauptaktion. Berichtigt, danach alle 46 Fälle der Datei grün.
- Links, WebKit (`webkit-premium`): 66 grün, 29 übersprungen, 1 rot — „B2 Zeile verschwindet“
  (`bewegungen.spec.ts`); wiederholt 10 von 10 grün, im Stand davor ebenso.
- Durchklick (betroffene Dateien, vier Projekte): 65 grün, 1 rot — `nachrichten.spec.ts` „Suche in den
  Nachrichten“ in WebKit, Seite nach 15 s noch weiß; wiederholt 6 von 6 grün.

**Ausnahmelisten — die Seitenpakete streichen ihre Einträge:**
- Fuß im Bild: „Neuer Kunde“, „Kunde bearbeiten“ (Liste), „Neue Baustelle“, „Neue Wartung“ (18). Beim
  Bau dazugekommen, nicht im Plan: „Wartung“ bei 390 px (18), „Material zurückgeben“ bei 390 px (14),
  „Antrag stellen“ unter Sonderurlaub bei 390 px (19; Tabelle 9.3 nennt die Seite nicht).
- Kreis: „+ Material“ (16), „+ Anzahlungskonto“ und „+ Steuersatz“ (20). „Warengruppe hinzufügen“ (20)
  sieht der Wächter nicht (steht unter der Liste, ohne „+“). Dazugekommen: „Neue Zählliste“ (16) — E-N
  nennt sie nicht, dieselbe Regel gilt.

**Bilder** vorher/nachher bei 390, 834 und 1.440 px: betroffene Fenster hell und dunkel, alle 80
Routen hell im Grundzustand. Außer der Musterseite unterscheiden sich die Seiten nur in Uhrzeiten und
im Einblenden der Reiter beim Aufnehmen.

## Nachtrag im Hauptlauf (24.12.2026): eine Farbe für den Fokusring (E-B22)

Zuerst nur als Bild vorgelegt, danach gebaut — die Entscheidung steht seit 29.11.2026 („wie
empfohlen“: es gilt E95, Petrol). `--focus-ring` ist im hellen Satz `#0F4552`; auf dunklen Flächen
steht der Ring weiß. Gemessen am Stand davor (`tests/links/fokusFarbe.spec.ts`, 12 von 22 rot):
Sprunglink und Kopf des heutigen Tags in der Wochenplanung 1,1 : 1, laufender Arbeitstag 2,2 : 1.
Nachher überall mindestens 3 : 1, in beiden Sätzen. Der Tageskopf füllt seine Zelle ganz; sein Ring
steht deshalb innen (Versatz −3 px), alle übrigen Breiten und Versätze sind unverändert.

**Kästchen und Auswahlpunkte hatten gar keinen Ring.** `input:focus { outline: none }` war für
Textfelder gedacht (E75) und nahm ihn auch ihnen; ihr Rand ist gewählt ohnehin petrol, der Fokus war
also nicht zu sehen. Die Regel gilt jetzt nur noch für Felder, mit derselben Stärke wie vorher.
Aufgefallen ist es an einer roten Linkprüfung in der CI: Einen Auswahlpunkt zeichnet der Browser, und
Chrome 153 (CI) meldet dort 0 px Rundung, Chrome 159 (Container) 50 %. Die Rundung wird an diesen
Punkten deshalb nicht mehr verglichen, der Ring schon.

**Der Rollstand ging beim Überblenden des Platzhalters verloren.** War der Ladeplatzhalter länger
als 200 ms zu sehen, versteckt `platzhalter.ts` den neuen Inhalt kurz zum Messen. Die Seite wird dabei
kürzer, der Browser zieht den Rollstand auf 0: ein Gespräch, das eben ans Ende gesprungen war, stand
wieder oben. Der Stand wird jetzt gemerkt und danach zurückgegeben (Seite und eigener Rahmen).
`kopfTitel.spec.ts` hatte das unter Last gezeigt; der Test wartet nun auf das Ende des Ladens, und
zwei Prüfungen in `bewegungen.spec.ts` (B8) halten den Rollstand fest (vorher 224 → 0 und 302 → 0).

## Nicht gebaut, mit Grund

- **Die Fenster und Blattköpfe selbst** — Seitenpakete (Plan 9.3).

## Beim Bau gefunden, nicht in diesem Bereich

- Dieselbe `!important`-Falle trifft `:is(.eintrag, .eintrag-konflikt)` in `lot-planung.css` (Auslöser:
  `!eintrag` im Quelltext). Eine sichtbare Folge ist nicht nachgestellt — bei Paket 17 ansehen.

## Texte zum Nachziehen

- **Handbuch:** „Zeit buchen“ und „Änderungen speichern“ stehen im Blatt immer unten im Bild. Beim
  Rollen und beim Öffnen eines Gesprächs steht oben, mit wem man schreibt.
- **Stand:** Paket 9, erste Hälfte, mit den Ausnahmelisten oben.
- **Grenzen:** Der Entwurf eines „Neu“-Fensters ist nach dem Neuladen weg — Datenschutz: Namen,
  Anschriften und Telefonnummern von Kunden liegen nicht auf dem Gerät (gilt, sobald die
  Seitenpakete 17 und 18 die Fenster umstellen).
