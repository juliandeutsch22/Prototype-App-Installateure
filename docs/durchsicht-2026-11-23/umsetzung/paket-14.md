# Paket 14 — Die Seiten des Monteurs: Umsetzung

Gebaut am 24.12.2026 auf `stufe-b-zwei`. Eine Migration
(`20261224010000_anforderung_gebraucht_bis.sql`), keine Edge Function, nichts in `shared/`.

## Gebaut

**Zeit** (`TimeView`, `TimeForm`, `ZeitsitzungPanel`, `ArbeitstagKarte`)
- D1-A5: die Stunden aller Zeilen enden am Handy auf einer Kante; der Papierkorb der
  Berufsschulzeile bleibt und steht links davon.
- D1-P1, D1-T25, E-B18: „Do 24.12.  07:00–16:30“ mit Abstand statt Punkt, Uhrzeit in Plex Mono; nicht
  mehr Zeilen als vorher. Der Vorlesetext nennt dieselben Angaben in derselben Reihenfolge.
- D1-T4, D4-T20, N-D1-1: „Zeitkonto noch nicht eingerichtet“; lädt das Stammdatenblatt nicht, steht
  an der Kennzahl nichts Falsches mehr. D1-T5, D1-P6, D4-A13: „Zuschlag, 3 Monate“, darunter nur Arten
  mit Stunden.
- D1-A4, V-11: Kennzeichen aus dem Baustein (`Field.tsx`), Vorsatz je Betrieb und Vorschläge wie
  bisher. D1-T8: Zusätze stehen als Hinweis unter dem Feld. D1-T6, T7, C9: „Arbeitstag verwerfen“ und
  Meldungen ohne Technikwort. V-5: „alle ausblenden“ hat 44 px Tastfläche.
- D1-P7, D4-P6: „Wie zuletzt buchen“: links Zeit und Pause, rechts die Stunden.

**Einsatzplan, Team-Woche, Meine Baustellen**
- D1-C6: am Handy klappt der Monat nach dem Tipp auf einen Tag auf dessen Woche ein, „Einsätze am …“
  steht im Bild; `?tag=` öffnet einen Tag. D1-B7: ein Kalenderkopf (`KalenderKopf`). D1-T20: Legende in
  der Hilfe, der Feiertag heißt am gewählten Tag.
- D1-B1, D1-C5: dieselbe Wegeleiste an jedem Einsatz und an jeder Baustellenkarte; „Nächster
  Einsatz“ führt in den Plan auf den Tag — nur, wenn die Person den Plan hat.
- D1-T3, D1-I16: der Dauersatz der Rüstliste steht in der Hilfe, die Meldung nach dem Haken trägt
  „Rückgängig“. D1-T19: ein eingerichtetes Kalender-Abo ist eine Zeile, der Rest im Fenster.
- D1-P2, P3, P5, P16, D1-T9, D1-A15: Zeilen ohne Punktketten, „Beginn“ und „Kalkuliert“ beschriftet.

**Material** (`OrderView`, `RetoureFenster`)
- D1-C3: „Abschicken“ bleibt im Bild, solange etwas in der Liste liegt; am Handy eine Insel mit 8 px
  Luft zur Fußinsel (D1-A6). Neu: freiwilliges Feld „Bis wann?“ (`material_orders.gebraucht_bis`),
  sichtbar in „Anforderungen“, im Fenster der Anforderung und auf der Einkaufsliste (frühester Tag je
  Artikel), nicht im Bestelltext an den Großhändler. Geht mit in die Vormerkung ohne Netz und in
  beide Teile einer geteilten Anforderung. Ältere App-Fassungen legen ohne das Feld weiter an.
- D1-A9, A10, D1-T10, T11, P10, P11, D3-T18, D3-P10: Bezeichnung in eigener Zeile, Zusatz im
  Kartenkopf, kurze Sätze, Mengen mit Einheit statt „×12“. Fuß der Retoure klebt (Restpunkt aus 9a).

**Handwerksschein**
- D1-C4: „Es fehlt: …“ über dem gesperrten Knopf, jeder Punkt führt ins Feld. Alle acht Bedingungen
  stehen an einer Stelle (`abschlussSperre.ts`), an ihr hängt auch der Knopf.
- D1-A6, A7, A8, V-3: Leiste mit 8 px Luft, am Tablet so breit wie die Blätter; Kartenkopf 24 px;
  beide Einträge aus `raster.spec.ts` gestrichen. D1-A14: Zeile der Zusammenfassung ganz antippbar.
- D1-I8: „Quer halten“ nur, wo Drehen geht. D1-T12, T13, T14, D1-P4: Texte und Zeilen.

**Nachrichten**
- D1-I14, T21, P13: Name als Titel, Nummer vor der Vorschau, Zeit kurz („09:41“, „gestern“, „Mi“,
  „05.11.“); Vorlesename mit vollem Datum. D1-A12: Adresse in DM Sans. D1-I15: bei offener Tastatur
  weicht die Fußinsel.

**Zweite Durchsicht, dazugekommen:** leeres Postfach und leerer Tag im Einsatzplan klebten an der
Blattkante; in „Meine Baustellen“ stehen Schein, Anfordern und Nachricht am Tablet in einer Reihe;
„Fahrzeug Fahrzeug WN-…“ steht einmal; Adresse und Telefon überlappen im Einsatzplan nicht mehr
(Nebenbefund aus 9b); „Konnte nicht geöffnet werden“ ist Auskunft und steht auch am Handy
(Nebenbefund aus 11).

## Prüfungen und Gegenproben

Neue Fälle am Ausgangsstand (`2f46d8e`) gefahren:
- Schein, Nachrichten, Unterschrift, verlorene Buchung, Einkauf: 27 rot, 212 grün.
- Material und Anforderungen: 19 rot, 176 grün.
- Zeit, Team-Woche, Meine Baustellen, Kalender, Arbeitstag, Einsatz, Rüstliste: 53 rot, 139 grün.
  Die grünen sind die Fälle „bleibt gleich“ und der Bestand.
- `tests/links/monteurWege.spec.ts`: Tagesliste im Bild, fünf Wege je Einsatz, „Abschicken“ im Bild,
  Stunden an einer Kante, „Es fehlt“, Leiste des Scheins, Postfach, Tastatur, leere Seiten.
- `tests/durchklick/monteurWege.spec.ts` (in `MONTEUR_WEGE`: Telefon, Tablet, Schreibtisch, WebKit):
  Material für morgen, ein freier Freitag, wohin morgen, Foto ans Büro. Die drei anderen der sieben
  Wege prüfen `arbeitstag`, `zeitBuchen` und `scheinUnterschreiben`.
- `teilmengen.test.ts`: „Bis wann“ geht in beide Teile, bleibt freiwillig, ändert nur der Besteller.

Kein Eintrag mit „Paket 14“ steht mehr in einer Wächterliste. V-11 für „Problem melden“, Kunde und
Katalogimport trägt jetzt die Pakete 13, 18 und 16, wie der Plan es sagt.

### Läufe am 24.12.2026

- `tsc`: 0 Fehler. `lint`: ganz grün am Stand `623ec30`, danach nur geänderte Dateien.
- Einheitslauf ganz, einmal: 9.680 grün, 13 rot. Drei waren Zeitüberschreitungen unter Last (am
  Ausgangsstand dauern sie ebenso lange), zehn kamen aus diesem Paket. Alle zehn sind behoben und in
  ihren Dateien grün (353/353). Der ganze Lauf ist seither nicht wiederholt.
- Datenbank: 145/145; `teilmengen` ohne die neue Funktion 1 rot, danach 8/8.
- Bau mit Budget: grün. Vor dem ersten Bild 279,3 KB, 258 von 260 Bausteinen, Rechnungen 134 KB in
  63 Dateien, Startseite 112,8 KB in 70 von 70, Baustellenakte 99,9 KB in 69. Der erste Bau war rot
  (Startseite 71): `Angaben` und `useAbTablet` liegen seither im gemeinsamen Baustein.
- Links, Chrome 153: 385/387. Rot waren eine überholte Erwartung (Datum in „Meine Einträge“,
  nachgezogen) und E95 „zweimal schnell getippt“ (untere Leiste, unter Last; einzeln grün).
  `monteurWege` zehnmal: 210/210. WebKit abgebrochen: 28 grün, 53 nicht gelaufen.
- Durchklick, neue Wege: 24/24 über alle sechs Projekte, einschließlich WebKit. Am Ausgangsstand
  sind Weg 3 und 7 rot; Weg 5 und 6 waren dort schon grün und sichern Bestehendes.
- Durchklick, übrige Dateien: Telefon 25 grün, 1 rot; Schreibtisch und Tablet 50 grün, 1 rot, 20
  nicht gelaufen. Beide roten sind überholte Texte (Meldung „Vorgemerkt“, Abstand statt Punkt im
  Termin) und nachgezogen; `termine` und `m06Zeit` am Telefon sind seither nicht wiederholt.
- Nicht gelaufen: Inhaltsregel, neue Durchklick-Wege zehnmal, übrige Durchklick-Dateien in WebKit.

## Nicht gebaut

- **D1-A2** („Eintrag löschen“ ins ⋯): wartet auf E-B19, Entscheidung des Auftraggebers.
- **D1-P1 als Gruppenkopf, D1-P4, D1-P10 in der Form des Papiers:** brauchen bei 375 px mehr Zeilen
  (Vorgabe der Gegenprüfung).

## Am Gerät zu prüfen

- D1-I8 am Android-Tablet als installierte App; D1-I15 mit echter Tastatur (iPhone und Android).

## Texte für den Nachzug

- **Handbuch:** Material: „Unter ‚Bis wann?‘ kannst du einen Tag angeben. Das Büro sieht ihn in den
  Anforderungen und auf der Einkaufsliste.“ · Einsatzplan: „Tippst du am Handy auf einen Tag, zeigt der
  Kalender nur noch dessen Woche und darunter die Einsätze. ‚Ganzer Monat‘ holt den Monat zurück.“ ·
  Schein: „Ist ‚Unterschreiben und abschließen‘ gesperrt, steht darüber, was fehlt. Ein Tipp führt
  hin.“ · Rüstliste: „Falsch abgehakt? ‚Rückgängig‘ in der Meldung, später am selben Tag ein zweiter
  Tipp auf den Haken.“ · Meine Baustellen: „Unten auf jeder Karte: Anfordern, Nachricht, Schein.“
- **Stand:** „**Die Seiten des Monteurs (Paket 14).** Tagesliste, ‚Abschicken‘ und der Grund der
  gesperrten Unterschrift stehen im Bild; dieselben Wege an jedem Einsatz und jeder Baustelle;
  Anforderungen mit ‚Bis wann?‘. Offen: E-B19, D1-I8 und D1-I15 am Gerät.“
- **Grenzen:** „‚Bis wann?‘ ist eine Angabe, keine Zusage: die App mahnt nicht, wenn der Tag
  verstreicht — fachlich, was das Lager zuerst holt, entscheidet der Betrieb.“
