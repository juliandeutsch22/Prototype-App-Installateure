# Paket 19 — Team: Mitarbeiterübersicht, Benutzer, Benutzerakte, Urlaub: Umsetzung

Gebaut am 24.12.2026. Keine Migration, keine Edge Function, keine Änderung an `shared/`. Salden,
Ansprüche, Berechtigungen und Bestätigungswege sind unverändert; eigene Prüfungen halten das fest.

## Gebaut (je Kürzel: was, wo)

**Mitarbeiterübersicht**

- **V-8**: Tabellen auf den gemeinsamen Baustein. **D4-C10**: Steuerungen verdichtet, die Liste
  beginnt höher — 390 px: 724 → 556, 375 px: 748 → 556, 834 px: 588 → 516, 1.440 px: 552 → 504.
- **D4-A11**: Zeilen, die etwas öffnen, tragen einen Pfeil. **D4-P7, D4-P10, D4-T11, D4-A4 (Teil)**:
  Einstufung und Zustand in zwei Tinten, der Stand der Auswertung einmal.
- **D4-I6, D4-T10**: im Fenster der Person ist ein Tag ohne Buchung eine Zeile zu 45 px (vorher
  69), ganz antippbar; das Soll steht einmal im Kopf. **D4-A13 (Teil 2)**: Radius des Kalenders.

**Benutzer und Benutzerakte**

- **D4-A7**: Zusätze in Klammern stehen als Hinweis unter dem Feld (`Field hint`); Felder einer
  Reihe fluchten. **D4-C3**: nach dem Anlegen „Akte öffnen“ in der Meldung, und eine neue Akte
  nennt, was noch offen ist (`NochZuTun.tsx`). **D4-I11**: das Geburtsdatum ist eine Zeile
  „hinterlegt“/„nicht hinterlegt“. **D4-T8**: Wochenstunden, Arbeitstage und Urlaubstage nur noch
  im Blatt „ab einem Tag“, mit „gilt jetzt“.

**Urlaub, Krankenstände, Betriebsurlaub, Sonderurlaub**

- **D4-C5**: alles Wartende zusammen oben (Urlaub, Sonderurlaub, Arztbesuch), daneben oder danach
  Kalender und Genehmigtes, dann das Eigene. Vorher stand der Sonderurlaub nach Kalender und
  Genehmigtem.
- **D4-B16**: hat man selbst zu entscheiden, sind nur „Genehmigen“/„Bestätigen“ gefüllt; „Antrag
  stellen“ und „Antrag einreichen“ sind gerahmt. Wartet nichts oder nur der eigene Antrag auf
  jemand anderen, bleibt das Einreichen gefüllt. Gilt auch auf `/sonderurlaub`.
- **D4-P8, D1-P12**: der Wert steht in Mono am rechten Rand, in allen Zeilen an derselben Stelle;
  die Art bleibt als Wort; die Anmerkung hat ihre Zeile (`AntragZeile.tsx`). „Läuft“ und
  „Ausreichend Zeitguthaben“ groß wie jeder Zustand.
- **D4-P12, V-5**: „Im Plan ansehen“ ohne Punkt, Tastfläche 44 px.
- **D1-T16**: „bitte noch nichts fix buchen“ steht in der Meldung nach dem Einreichen, im geöffneten
  Antrag und in der Hilfe der Seite, nicht mehr in jeder Zeile. **D1-T17**: im Umstiegsjahr heißt
  die Marke der Linie „Restanspruch 20“; der Satz dazu steht in der Hilfe.

- **Fuß am Rand des Blatts (D1-B3):** Urlaub, Sonderurlaub, Arztbesuch, Betriebsurlaub und „Benutzer
  anlegen“ nehmen `Fensteraktionen fest`; „Antrag einreichen“ lag beim Sonderurlaub am Handy unter
  dem Rand. „Abbrechen“ steht bei „Benutzer anlegen“ jetzt links neben statt unter der Hauptaktion
  (löst dort die Reihenfolge aus E72, R7 ab, wie in Paket 9 für alle Fenster festgelegt).

**Vorschau:** `?fall=abwesenheiten` zeigt alles, was warten kann (lange Namen, Zeitausgleich in
Tagen und Stunden, Sonderurlaub, Arztbesuch, unbezahlter Urlaub, Krankenstände, Betriebsurlaub).

## Fehler, die dabei behoben wurden

- **Nicht ausfüllbar am iPhone:** „Angerechnet (Std:Min)“ öffnete eine Tastatur ohne Doppelpunkt;
  Start-Saldo, Urlaub und Anpassung eine ohne Minus.
- **Ein nicht geladenes Geburtsdatum** hieß „nicht hinterlegt“.
- **Fehler beim Einreichen** (Urlaub, Zeitausgleich, Krankmeldung, Betriebsurlaub anlegen) standen
  oben auf der Seite: am Handy hinter dem Blatt, der Knopf schien nichts zu tun. Jetzt im Formular.
- **Der Sprung der Startseite „1 Antrag auf Sonderurlaub“** führte zu „Kein Antrag wartet“, wenn kein
  Urlaub wartete. Jetzt zum wartenden Sonderurlaub.

## Mit dem Zweig zum Urlaub ab Jänner 2027 zusammengeführt

`worktree-agent-a1ed3b8aa63838413` (sechs Funde, `dezember-urlaub.md`, vier Migrationen) ist aufgenommen.
Git meldete keine Kollision, zwei gab es trotzdem: das neue „zu nehmen bis …“ rief das in Paket 19
entfernte `fmt` auf (jetzt `datumAT`), und die Vorschau ersetzte `mitGebuchtenTeilen` durch eine
Leerfunktion, womit Urlaubsseite und Startseite dort abstürzten (jetzt reicht sie die Liste durch, mit
Prüfung in `vorschauErsatz.test.ts`).

## Prüfungen und Gegenproben (selbst gesehen)

„Alter Stand“ ist b6016ec, die neuen Prüfungen liefen dort gegen den alten Code.

- **Übersicht:** `ProjectSummary` (alt 5 rot), Übersicht und Fenster der Person (alt 18 rot, 132 grün).
- **Benutzer:** Akte, Anlegen, Geburtsdatum, Tastaturen (alt 24 rot, 132 grün).
- **Urlaub:** acht Dateien, darunter `VacationsView`, `SonderurlaubView`, `Abwesenheiten` (alt 20 rot,
  175 grün).
- **Im Browser:** `tests/links/team.spec.ts` (alt 14 rot, 3 grün); `fensterFuss.spec.ts` mit drei neuen
  Fällen: Sonderurlaub, Arztbesuch und „Benutzer anlegen“ alt rot; Betriebsurlaub war schon vorher im
  Bild und hält das fest.
- **Bleibt gleich:** wer entscheidet und wer nicht, was „Genehmigen“, „Bestätigen“ und das Einreichen
  übergeben, Salden und Zeilen nach U13, die Steuerungen am Handy, die gefüllte Hauptaktion ohne
  Wartendes.

**Läufe am zusammengeführten Stand (24.12.2026):**

| Lauf | Ergebnis |
| --- | --- |
| `tsc`, `npm run lint` | grün |
| 32 betroffene Testdateien (Komponenten und Wächter) | 785 von 785 grün |
| `urlaubJaenner2027`, `VacationsView`, `DashboardView` | 244 von 244 grün |
| Links in Chromium 153: `team`, `fensterFuss`, `tastflaeche`, `punkte`, `leistung`, `links` | 144 von 144 grün |
| Durchklick: `arztbesuch`, `austritt`, `benutzername`, `runde5`, `sonderurlaub`, `sonderurlaubNachweis`, `urlaubKuerzen` | 13 von 13 grün |

Vor dem Zusammenführen liefen dazu `rollen` und `schriftskala` grün. Zuletzt rot war „Sonderurlaub:
‚Antrag einreichen‘ ist beim Öffnen im Bild“ (185 grün, 1 rot); behoben, seither grün.

**Nicht gelaufen**, weil der Hauptlauf die volle Prüfung am Stand 13 + 14 + 15 + 19 fährt: ganzer
Einheitslauf, Bau und Leistungsbudget, übrige Linkprüfungen, WebKit, Inhaltsregel, übriger Durchklick
(betroffen: `runde4`, `arbeitszeitGrenzen`, `m06Zeit`, `raster`, `akten`), die neuen Browserprüfungen
zehnmal unter Last, die Datenbankprüfungen der vier Migrationen.

## Nicht gebaut, mit Grund

- **„Oberes Drittel“ (D4-C10):** 281 px sind mit Seitentitel, Kennzahlen und drei Steuerzeilen zu
  44 px (Tastfläche) nicht zu erreichen; U13 hält die Zeile fest.
- **„Zugang weitergeben“ in „Noch zu tun“:** Senklot weiß nicht, ob das Startpasswort weitergegeben
  ist — das steht nur in der Anmeldeverwaltung. Eine Behauptung darüber wäre geraten.
- **Zeitraum in Mono unter einem Namen:** dort bleibt das Datum in DM Sans (E-V3).
- **Eine Zeile höher:** der eigene genehmigte Urlaub mit „Kürzen“ und „Zurücknehmen“ bei 1.200 bis
  rund 1.500 px (124 → 148 px): Zeitraum in Mono, zwei Knöpfe und Stand passen dort nicht
  nebeneinander. Das sieht nur, wer als Einziger entscheidet.
- **Bestätigen-Zeilen am Schreibtisch neben dem Kalender:** die Karte ist dort zwei Drittel statt
  volle Breite. Bei 1.440 px sind zwei von drei Zeilenarten eine Zeile höher (243 → 267, 195 → 219),
  die mit langem Namen zwei (151 → 199); die Urlaubszeilen sind dafür je 24 bis 72 px niedriger, und
  die ganze Seite ist kürzer (3.480 → 3.216 px). Bei 1.200 px steht der Kalender darunter, dort ist
  keine Bestätigen-Zeile höher als vorher. „Genehmigt“ mit langem Namen: 71 → 95 px (schmale Spalte).
- **Unbezahlter Urlaub mit kurzem Namen am Handy** (335 → 359 px): der Name steht allein (Textregel
  5). Mit langem Namen ist die Zeile gleich hoch oder niedriger.

## Texte für Handbuch, Stand und Grenzen (zieht der Hauptlauf nach)

- **Handbuch, neuer Eintrag:** „**Urlaub:** Was auf eine Entscheidung wartet, steht jetzt zusammen
  oben — Urlaub, Sonderurlaub und Arztbesuche. Die Tage oder Stunden stehen in jeder Zeile rechts
  untereinander. Geht beim Einreichen etwas schief, steht der Grund gleich beim Knopf. **Mitarbeiter-
  übersicht:** Im Fenster einer Person genügt ein Tipp auf einen Tag ohne Buchung, um ihn zu
  erfassen. **Benutzer:** Nach dem Anlegen führt ‚Akte öffnen‘ gleich weiter, und die Akte zeigt, was
  noch fehlt. Das Geburtsdatum steht nicht mehr offen auf der Seite, sondern als ‚hinterlegt‘.“
- **Handbuch Zeile 1834:** „Austrittsdatum (letzter Arbeitstag)“ → „Austrittsdatum“. **Zeile 5055:**
  „Betriebsurlaub · eingetragen von …“ stimmt weiter.
- **Stand, Abschnitt 11:** Paket 19 erledigt. **Grenzen:** die ersten beiden Punkte oben.
