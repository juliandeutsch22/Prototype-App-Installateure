# Paket 11 — Zeilen- und Textregel: `style.md`, `PageHeader`, Kartenkopf, „Nummer“, Wächter: Umsetzung

Neu gebaut am 24.12.2026; die erste Fassung ging mit einem Container verloren. Keine Seite ist
umgebaut (Stufe C), nur die Musterseite. Keine Migration, keine Edge Function.

## Gebaut (je Kürzel: was, wo)

- **Schritt 1 — `docs/design/v10/style.md`**, neuer Abschnitt „Text und Punkte“: Textregel 1–6
  (E-T; Regel 1 lässt den Seitenkopf ab dem Tablet bis zu E-B17 ausdrücklich, wie er ist), „Der
  nächste Schritt wird angeboten“ (E-F29), Punktregel 1–6 (E-P, E-V3; E-B18 als entschieden:
  fester Abstand statt Punkt), „Der Punkt bleibt“, Zahl in Klammern am Kartentitel (E-F1), zwei
  Rollen der Gruppenköpfe (E-F2). Unter „Radien“: kleiner Knopf 8 px (E-V4), Rückfrage 16 px
  (E-F10), Rolle der kleinen Radien (V-B7). Unter „Hauptaktion“: das zweite ⋯ der Angebotsakte als
  benannte Ausnahme (E-R4). „Schalter und Kästchen“ auf dem Stand von E95 (**N-D4-3**).
- **V-B3, D1-B2, E-B18 — `src/components/Angaben.tsx`**: `Nummer` (Plex Mono in der Größe der
  Zeile, ungerahmt, nie umgebrochen; Klasse `.nummer`, `.nr` unverändert) und der Verbinder
  `Angaben` statt `join(' · ')` (Name aus Papier 8). Ein Punkt nur zwischen zwei Wortangaben, neben
  einer `Nummer` ein fester Abstand, die dritte Wortangabe beginnt eine neue Zeile. Ein Text, der
  seinen Punkt mitbringt („Bad · Familie Huber“), zählt als zwei. Gemessen: die Zeile bleibt
  24 px hoch; „Rohre · 240 m“ 83 px → 82 px, „Huber · B-2026-0147“ 128 px → 134 px.
- **D1-B9, D1-P8, D4-P3 — `Card.anzahl`**: „Titel (n)“, auch an der Klappkarte; bei `null` (lädt)
  keine Zahl; die Hilfe nennt die Karte ohne Zahl.
- **D3-T1 — `PageHeader.auskunft`**: auf jeder Breite sichtbar, nie in der Hilfe. Der Typ lässt
  `auskunft` und `subtitle` nicht zusammen zu (drei feste Zeilen, E31).
- **D1-T1, D2-T5, D3-T1, D4-T1**: die Liste der Untertitel mit ihrer Art. „Ab dem Tablet“ ist nicht
  gebaut (E-B17).
- **Wächter** (je mit der Liste der heutigen Stellen):
  - `tests/unit/punktWaechter.test.ts` mit `punktQuelle.ts`: `join(' · ')` außerhalb des Verbinders
    und Texte, in denen zwei Punkte zugleich dastehen können. 112 `join` und 57 Ketten; 82
    Dateien mit dem Paket, das sie umstellt, dazu sieben mit Stellen, die mit Grund bleiben.
  - `tests/links/punkte.spec.ts`: 47 Seiten bei 375, 834 und 1.440 px, alle Reiter, aufgeklappt.
  - `tests/unit/warntextKurz.test.ts` erweitert: Texte über 20 Wörter, die offen dastehen; 56
    Einträge, jeder mit „bleibt: Grund“ oder dem Paket.
  - `tests/unit/untertitelListe.test.ts`: jeder Untertitel mit Art.
- **Musterseite** `/_muster`: Karte „Begleitzeilen (4)“; ein Schalter darauf tauscht im Seitenkopf
  der Musterseite Beschreibung gegen Auskunft. Drei Ketten der Musterseite selbst umgestellt.
- **`tools/vorschau/messungen.mjs`, `punkte`**: meldet ab zwei Punkten (die Regel erlaubt einen,
  vorher ab drei) und nimmt als eine Zeile, was bis 6 px versetzt steht — das feste 4-px-Raster
  trennte DM Sans und Plex Mono derselben Zeile.

## Prüfungen und Gegenproben (selbst gesehen)

- `tests/components/Begleitzeilen.test.tsx` (22): Verbinder (darin alle 128 Mischungen aus sieben
  Teilen: nie zwei Punkte in einer Zeile, nie ein Punkt neben Gemessenem), `Nummer`, `anzahl`,
  `auskunft`, Musterkarte. **Gegenprobe:** mit `Card`, `PageHeader` und `index.css` von vorher 6 von
  22 rot und tsc rot. **Bleibt gleich** (vorher und nachher grün): `.nr` nur gegen den Umbruch;
  Titel ohne `anzahl` unverändert; Beschreibung im Kopf (am Handy ausgeblendet) und in der Hilfe;
  Angaben aus Bausteinen überall und nie in der Hilfe.
- `punktWaechter.test.ts` (5), `untertitelListe.test.ts` (5), `warntextKurz.test.ts` (+4): je mit
  Gegenprobe im Test. **Am Quelltext gesehen:** alte Musterdateien, ein gekürzter Untertitel in
  `StockView.tsx` und ein langer Absatz in `PapierkorbView.tsx` → 4 rot, je mit Fundstelle.
- `punkte.spec.ts` (50: 47 Seiten, Gegenprobe, Auskunft/Beschreibung auf der Musterseite in drei
  Breiten samt gleicher Kopfhöhe ab dem Tablet, Dateiname des Kontoauszugs ab dem Tablet sichtbar).
  **Gegenprobe:** ohne Liste 13 von 50 rot — genau an den aufgelisteten Zeilen (die sieben Ketten
  aus Bericht 14, dazu Eingang, Termin- und Belegzeilen in den Reitern der Akten, zwei Bausteine auf
  der Musterseite). Mit gestellter Uhr geprüft (25.12., 31.12., 1.1., 2.1., 1.2., 28.3. und 30.6.):
  am 24.12. trägt die Kennzahl „Zuschlag“ einen Punkt mehr, am Feiertag nennt der Kopf der
  Startseite ihn als dritte Angabe — beides steht jetzt in der Liste.

**Prüfläufe:** tsc und lint 0 Fehler. Ganzer Einheitslauf 9.474 bestanden, 0 fehlgeschlagen (602
Dateien, 36 neue Prüfungen). `vite build` im Budget: 279,4 KB vor dem ersten Bild (vorher 279,3),
256 Bausteine, 70 Dateien, Rechnungen 132,3 KB. Ganze Linkprüfung (Chromium): 230 grün, 2 rot — beide
`punkte.spec.ts` auf `/time`, weil der Lauf in den 24.12. fiel; nach der Ergänzung der Liste
`punkte.spec.ts` ganz grün, heute und mit der Uhr am 25.12. (100 von 100). Nicht gelaufen:
`pruefen:inhaltsregel` und WebKit (der Browser-Wächter läuft nur in Chromium), Datenbankprüfungen
(kein Datenbankteil).

## Nicht gebaut, mit Grund

- **E-B17** (Beschreibung ab dem Tablet in die Hilfe): der Auftraggeber entscheidet am Bild. Zwei
  Fassungen aufgenommen (Rechnungen, Kunden, Lager, Urlaub bei 834 und 1.440 px). Gemessen: Kopf 96
  px heute und in Fassung (a), 72 px in (b); der Inhalt beginnt bei 140 → 116 px (834) bzw. 144 →
  120 px (1.440), auf Urlaub (E25) unverändert. Auch der Vermerk in `entscheidungen.md` wartet
  darauf, ebenso eine Prüfung „der erste Inhalt beginnt auf jeder Seite gleich hoch“ über alle
  Seiten — sie prüfte eine Fassung, die noch niemand gewählt hat.
- **E-B21** (Halbsatz in `CLAUDE.md`): nicht eingetragen — an `CLAUDE.md` ändert ein Teilauftrag
  nichts, das macht der Hauptlauf. Wortlaut: „⋯ nur im Seitenkopf — benannte Ausnahmen in
  `style.md`“.
- **Umstellen der Seiten** auf `Angaben`, `anzahl`, `auskunft`: Stufe C, jede Seite einmal.
- **Einzelne Punkte zwischen Wort und Gemessenem** (E-B18) fängt kein Wächter: am Quelltext ist
  nicht zu sehen, ob `${x}` ein Wort oder eine Nummer ist. Umgestellt wird je Zeile in Stufe C, wenn
  sie bei 375 und 834 px nicht mehr Zeilen braucht.
- **Fenster und Blätter** misst der Browser-Wächter nicht (er öffnet keine); den Text darin liest
  der Quelltext-Wächter.

## Nebenbefund, nicht geändert (die Seiten kommen in Stufe C)

Untertitel, die Auskunft oder Zustand sind, aber als bloßer Text übergeben werden und deshalb am
Handy nur in der Hilfe stehen: die Anleitung der Zwei-Faktor-Seite (`ZweiFaktorSeite.tsx`, Paket 20),
„Konnte nicht geöffnet werden“ am Schein (`WorkSheetView.tsx`, Paket 14), „Stand: …“ der Rechtsseiten
(`RechtSeite.tsx`, Paket 20), der Entwurfsstand der Rechtstexte (`Rechtstexte.tsx`, Paket 20), „Den
ersten Zugang jetzt an den Administrator weitergeben.“ (`PlattformView.tsx`, Paket 20), der Dateiname
des Kontoauszugs (`KontoauszugView.tsx`, Paket 15). Das Merkmal `auskunft` gibt es jetzt dafür; ob am
Handy eine Zeile dazukommt (E86), entscheidet das Seitenpaket.

## Für das Zusammenführen

- Die Listen gelten genau. Ändert ein anderes Paket einen Untertitel, ein `join(' · ')`, eine Kette
  oder einen langen Text, wird der Eintrag mitgezogen.
- **Paket 7** (Fenster aus `InvoicesView.tsx`): in `punktWaechter.test.ts` stehen für
  `InvoicesView.tsx` 4 `join` und 8 Ketten. Umzutragen:
  - `Mahnen.tsx`: die Summenzeile „… offen · … Mahnspesen“ und die Zeile „Nummer · Betrag · Tage
    überfällig“ — beide aus `BLEIBT`;
  - `ZahlungFenster.tsx`: „Kunde · Rechnungsbetrag … · offen …“ und die Zeile einer Zahlung
    „Datum · Mahnspesen …“ — 2 Ketten aus `HEUTE`;
  - `BuchhaltungsExport.tsx`: „n Rechnungen · Netto … · Brutto …“ — 1 Kette aus `HEUTE`;
  - `StornoFenster.tsx`: keine.
  - Es bleiben bei `InvoicesView.tsx`: 4 `join`, 3 Ketten (Notizen unter der Rechnungszeile, zwei
    Tageslisten „unterschrieben/verrechnet“).
  - In `warntextKurz.test.ts` (`LANG_OFFEN`) gehen „In diesem Zeitraum wurde keine Rechnung
    geschrie…“ und „Beide BMD-Stapel sind vorgebaut: …“ nach `BuchhaltungsExport.tsx`. Steht ein
    Text eines Fensters nach dem Herauslösen ohne `ConfirmDialog`/`BottomSheet` darum in seiner
    Datei, kommt er neu dazu — dann die Datei in `IM_FENSTER` eintragen.
  - `untertitelListe.test.ts`: nichts, der Seitenkopf bleibt.
- **Paket 9**: `style.md` nennt für die kleinen Radien „einen eigenen Token“ — Namen nachtragen.
  Beide Pakete ändern `MusterView.tsx` (Import und eine Zeile).
- **Paket 10** ändert voraussichtlich „Die Rechnungen Ihrer Baustellen — zum Lesen“ (Liste der
  Untertitel) und Punkte-Texte mit „Std“.

## Texte für den Nachzug

- **Handbuch:** nichts — keine Bedienung ändert sich.
- **Stand:** „**Zeilen- und Textregel (Paket 11).** Text- und Punktregel stehen in `style.md`
  („Text und Punkte“). Neu: Verbinder `Angaben` und Baustein `Nummer`, `Card.anzahl`,
  `PageHeader.auskunft`, zu sehen auf `/_muster`. Vier Wächter halten den heutigen Stand in Listen
  fest (Punkte im Quelltext und im Browser, lange Texte, Untertitel); jede Seite der Stufe C streicht
  ihre Einträge. Offen: E-B17, die Bilder liegen vor.“
- **Grenzen:** „Der Punkt-Wächter erkennt Ketten, nicht den einzelnen Punkt vor Gemessenem — fachlich:
  ob ein eingesetzter Wert ein Wort oder eine Nummer ist, steht nicht im Quelltext.“ · „Der
  Browser-Wächter öffnet keine Fenster — der Quelltext-Wächter liest deren Text.“
