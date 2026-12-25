# Paket 20 — Einstellungen, Mein Konto, Plattform, Anmeldung, Fehlerseiten: Umsetzung

Gebaut am 25.12.2026. Keine Migration, keine Edge Function, keine Änderung an `shared/`. Einstellungen,
Rechte je Blatt, Adressen, Berechnungen und der Weg der Anmeldung sind unverändert.

## Gebaut (je Kürzel: was, wo)

**Fehlerseiten**

- **V-7, D4-A3, D4-C13**: „Kein Zugriff“, „… ist ausgeschaltet“, die Fehlertafel und die unbekannte
  Adresse sind eine Tafel (`components/Auskunft.tsx`) mit Weg weiter. „Zur Startseite“ führt auf `/`,
  das jede Rolle auf ihre eigene Startseite bringt, auch das Plattformkonto. Der Verweis auf „Module“
  bleibt der Administration. Die Tafel hängt weiter an nichts, was abstürzen kann. `/gibtesnicht`
  sagt, dass es die Adresse nicht gibt; vorher landete man still auf der Startseite. Die alten
  Weiterleitungen bleiben.
- **V-10**: seit der Rangfolge der Überschriften erledigt; nachgezogen ist der Titel der Vorschau in
  den Rechtstexten der Plattform (`Rechtstexte.tsx`).

**Anmeldung und zweiter Faktor**

- **D4-B12**: Anmeldung, „Passwort vergessen?“, zweiter Faktor, seine Einrichtung, die Codes und das
  erste Passwort stehen in einer Hülle (`AnmeldeHuelle.tsx`); „Abmelden“ auf jeder Zwischenseite, außer
  auf der mit den Codes — die sind genau einmal zu sehen. **D4-C7**: die Antwort auf „Passwort
  vergessen“ ist ein eigener Schritt statt eines Kastens zwischen Feld und Knopf, für vorhandene und
  fehlende Konten gleich; „Anzeigen“ an jedem Passwortfeld (`Field.tsx`). **D4-T18**: „Weder Telefon
  noch Code?“ klappt auf. **D4-T19**: Untersatz weg, das Sternchen bleibt. **D4-A12**: war erledigt.

**Einstellungen**

- **D4-I2, D4-C9** (vorzulegen, siehe unten): am Schreibtisch die Liste aller erlaubten Seiten nach
  Gruppen neben dem Inhalt, sonst die Reiter der eigenen Gruppe (`Unterreiter.tsx`, `gruppen.ts`).
- **D4-I3**: beide Suchen kennen Stichworte je Seite (`stichworte.ts`), nur für Seiten, die die Rolle
  sehen darf. **D4-T4**: seit V11 erledigt; die Ketten bleiben Suchstoff.
- **D4-I4, D4-C6**: Kopf und Fuß des Belegs als Vorschau unter den Feldern (`BelegVorschau.tsx`); die
  Texte kommen aus `belegLayout.ts`, wie im PDF. **D4-T15**: Farbprobe im Feld, „(#rrggbb)“ als Beispiel.
- **D4-I8, D4-T5**: Teile eingerückt unter ihrem Modul, „Betrifft“ an der Zeile aufklappbar.
- **D3-C12**: Einheit als Beigabe im Feld, die Zahl rechtsbündig daneben; eingegeben wird weiter nur
  „78“. Der Plan sagt „in Mono“: hier steht sie in DM Sans mit gleich breiten Ziffern, nach der
  laufenden Entscheidung zu den Schriften.
- **D3-P12** (vorzulegen, siehe unten): Mahnspesen als Raster aus Stufe und Kundenart; mit der
  Pauschale nach § 458 UGB entfällt die Spalte der Firmenkunden.
- **D3-T21**: die Regel der Vorsätze erscheint, wenn beim Tippen ein Zeichen wegfällt; die Sätze zu
  Skonto und Verzugszinsen stehen in der Hilfe; „Kennzeichen aus Buchungen“ nur mit Inhalt. Die Auswahl
  der Halbjahre ist unverändert. **D2-T16**: „Hinweis nach“ mit „Tagen“ im Feld.
- **D4-B1**: „noch nicht gespeichert“ am Schalter (`Schalter.gespeichert`); am Handy und Tablet klebt
  nur die Leiste des zuletzt geänderten Blatts (`Speicherleiste.tsx`).
- **D4-B7**: Hauptknöpfe rechts (Supportzugang, Datensicherung, Mein Konto, Plattform, Notzugang).
  **D4-B14**: Schalterzeilen 560 px, auch in den Zeitkorrekturen. **D4-A7 (Teil)**: der Schalter der
  Pauschale nimmt die ganze Zeile. **D4-A4**: Leersätze 15 px; der Satz der Datensicherung bleibt.
- **V-8 (Teil)**: die Beispielrechnung ist die gemeinsame Tabelle. **D3-B15**: Kreis statt „+
  Steuersatz“, „+ Anzahlungskonto“ und „Warengruppe hinzufügen“.

**Mein Konto**

- **D4-I9**: Passwort, Abmelden auf allen Geräten und die eigenen Nachrichten sind Zeilen eines Blatts;
  das Blatt zum zweiten Faktor bleibt. **D4-T16**: „Prüfen, ob Meldungen ankommen“ klappt unter „Dieses
  Gerät“ auf und steht offen, sobald etwas nicht durchkam. **D1-T18**: das Blatt heißt „Darstellung“.

**Plattform**

- **D4-B9**: der Rückweg ist auf jeder Teilseite die Dachzeile über dem Titel. **D4-C8**: beim Anlegen
  steht der Fehler am ersten offenen Feld, dorthin geht der Fokus; der Knopf ist nicht mehr gesperrt.
- **D4-T17, D4-P10 (Teil)**: eine Zeile nennt nur, was abweicht; Anlegedatum und Leitungskonten stehen
  im Fenster. „kein Leitungskonto“ steht in der Zeile, wenn es keines gibt.
- **D4-B8**: der Fuß von „… verwalten“ nach der Regel aus Paket 9, „Deaktivieren“ bleibt als Knopf dort
  (E-B20), das Pflichtfeld „Grund“ davor bleibt.

**Punktregel:** sechs geduldete Fundstellen des Bereichs sind auf `Angaben` umgestellt, der Wächter
duldet sie nicht mehr.

## Ein Tipp mehr (Regel 11)

- **Betrieb deaktivieren: 1 → 2** (nach dem Grund). Es sperrt alle Konten eines Betriebs und hatte
  keine Rückfrage; dafür entfällt der Absatz mit den Folgen im Fenster.
- **Wechsel zwischen zwei Einstellungsseiten** (in Klammern: vorher):

  | Breite | Seite derselben Gruppe | Seite einer anderen Gruppe |
  | --- | --- | --- |
  | ab 1.200 px | 1 (1) | **1** (2) |
  | 760 bis 1.199 px | 1 (1) | 2 (2) |
  | Handy | 1 (1) | 2 (2) |

## Vorzulegen (Abschnitt 10.6)

- **Einstellungen am Tablet (D4-I2).** Gebaut: Reiter der eigenen Gruppe und „Übersicht“. Mit der Liste
  daneben blieben bei 834 px rund 450 px für den Inhalt; Tabellen und zweispaltige Formulare brächen um.
  Reiter kosten eine Zeile und keinen Tipp mehr als bisher.
- **Tabben in den Mahnspesen (D3-P12).** Gebaut: wie bisher erst die Firmen-, dann die Privatkunden.
  Am Handy stehen die Kundenarten untereinander, dort ist es die sichtbare Reihenfolge; und wer
  einträgt, legt die drei Stufen einer Kundenart fest. Zeilenweise spräche nur das Lesen am
  Schreibtisch dafür.

## Fehler, die dabei behoben wurden

- **„Darstellung“ bei 1.200 px**: „Einstellun-g dieses Geräts“ stand mitten im Wort umbrochen, seit die
  Blätter dort zweispaltig sind.
- **„Verwerfen“ beim Materialaufschlag** ließ die Zeilen der Warengruppen stehen, obwohl sie nicht
  gespeichert waren.
- **Ein getipptes Zeichen verschwand** bei den Vorsätzen der Nummernkreise ohne ein Wort; ein Bindestrich
  am Ende ließ sich gar nicht tippen („KD-1“ ging nur eingefügt).
