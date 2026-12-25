# Paket 20 — Einstellungen, Mein Konto, Plattform, Anmeldung, Fehlerseiten: Umsetzung

Gebaut am 25.12.2026. Keine Migration, keine Edge Function; an `shared/` nur ein
Schnitt fürs Leistungsbudget (unten). Einstellungen,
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

## Nicht gebaut, mit Grund

- **„Zahlungsziel (Tage)“ in der Kundenakte und in der Rechnung, „Stunden (1–24)“ beim Notzugang**
  behalten die Einheit in der Beschriftung: die ersten beiden liegen in den Paketen der Kunden und des
  Gelds, „1–24“ ist eine Spanne und keine Einheit.
- **Mitarbeiterübersicht (D4-A4)**: ihr Leersatz gehört zu Paket 19.
- **Liste neben dem Inhalt am Tablet**: siehe „Vorzulegen“.
- **Speicherleiste ab 1.200 px** (E-B23) und **Ort von „Deaktivieren“** (E-B20): Entscheidung, bleibt.

## Prüfungen

Jede neue Prüfung lief am Stand davor (052cede) rot. Module: 20 Dateien 95 rot, 215 grün;
`Unterreiter`, `Suchfenster`, `MeinKonto`, `EinstellungenUebersicht` 14 rot, 61 grün (zwei davon waren
vorher schon rot). Browser: `einstellungen.spec.ts` und die neuen Fälle in `schriftskala.spec.ts` 6 rot,
16 grün. Die grünen halten fest, was gleich bleibt.

**Angepasste Wächter** (die Regel ist dieselbe, der Ort der Angabe ein anderer):

- `tastaturWaechter`, `zahleneingabeQuelle`: die Einheit wird auch aus `einheit="Tage"` gelesen, nicht
  nur aus „(Tage)“ im Namen. Gegenprobe: „Vollzeit je Woche“ mit „Std.“ als ganze Zahl fällt auf.
- `formatWaechter`: `einheit="€"` beschriftet ein Feld und ist kein Betrag im Text. Gegenprobe:
  `{b}€` fällt weiter auf.
- `punkte.spec.ts`: die Kontaktzeile des Betriebs („Tel … · Mail · Web“) in der Vorschau des Briefkopfs
  ist ausgenommen. Sie ist eingegebener Text und muss aussehen wie gedruckt.
- `tastflaeche.spec.ts`: die letzte geduldete Stelle („i“ beim zweiten Faktor) ist berichtigt, die Liste
  ist leer.

**Läufe am 25.12.2026** (auf dem Zweig `paket-20`, Ausgangsstand 052cede):

| Lauf | Ergebnis |
| --- | --- |
| Lint | grün |
| `tsc` | 1 Fehler, schon am Ausgangsstand: `Lotwege.test.tsx:92` (`gliedert` an `Card`) |
| `npx vite build` mit Leistungswächter | grün: 289,7 KB vor dem ersten Bild, 259 Bausteine, Startseite 131,4 KB / 65 Dateien |
| Alle Modulprüfungen (sechs Teile) | 10.855 grün, 28 rot; sechs davon von hier, behoben und nachgelaufen; **22 schon am Ausgangsstand rot** |
| Links in Chromium: `huelle`, `schriftskala`, `tastflaeche`, `einstellungen`, `nachbarstellen` | 90 grün, 3 rot; eine von hier, behoben (`tastflaeche` 8 von 8) |
| Links: `links`, `leistung`, `punkte`, `suche` | 78 grün, 1 rot; von hier, behoben |
| Links: `interaktionen`, `bewegungen`, `premium`, `marke`, `fensterFuss`, `rollen`, `fokus`, `kopfTitel` | 171 grün, 11 rot |
| Durchklick: `benutzername`, `erstesPasswort`, `lagerorte`, `m06Zeit`, `papierkorb`, `plattform`, `rechtstexte`, `zweiFaktor`, `zeitfelder` | 19 von 19 grün; `zeitfelder` nach Anpassung an die Punktregel |
| Durchklick: `blattKanten`, `blattKontur`, `rechtLot`, `listenLuft`, `handyInhalt`, `raster`, `flucht`, `ruhe`, `liegenschaften`, `mehrtage` | 40 grün, 2 rot |

**Rot und nicht von hier** (jeweils am Ausgangsstand nachgestellt):

- *Umbau der Überschriften und des Plus:* die 22 Modulprüfungen (`v10Stil` 4, `Lotwege` 3,
  `schriftskala` 2, `EinstellungenUebersicht` 2, `WorkSheetView` 2, je 1 in `blattKanten`,
  `planlinieStil`, `Begleitzeilen`, `HeuteV11`, `KontoauszugView`, `KundenakteView`, `LotAbstand`,
  `PlattformLot`, `VacationsView`) erwarten Achskreis, Versalien, 18 px oder das Plus im Kopf.
  Ebenso im Browser 13 Fälle: `rollen` 8 (Blatttitel 20 statt 18 px), `bewegungen` B9 3 (Plus als
  Kreis), `schriftskala` 2 (Namen der Einstufungen in der Planung, 16 px), dazu `handyInhalt` „schwebt
  die Hauptaktion nicht“.
- *Schwankend:* `ruhe` „Die Seiten der Leitung springen nicht“ meldet bei „Handwerksscheine“ eine
  Verschiebung von 0,529. Je sechs Läufe: hier 2 rot, am Ausgangsstand 4 rot. Die Bausteine der
  Ladeliste rücken um 240 px nach oben; die Seite gehört nicht zu diesem Paket.

**Nicht gelaufen:** WebKit (gibt es hier nicht, prüft die CI), übrige Links und übriger Durchklick, die
Handy- und Tabletprojekte des Durchklicks, die Datenbankprüfungen (keine Datenbank berührt).

## Texte für Stand, Grenzen und CLAUDE.md (zieht der Hauptlauf nach)

- **CLAUDE.md, Abschnitt „Oberfläche“:** „(Mein Konto → Darstellung und Bewegung)“ → „(Mein Konto →
  Darstellung)“.
- **Stand, Abschnitt 11:** Paket 20 erledigt; D4-I2 und D3-P12 gebaut, vorzulegen.
- **Grenzen:** am Tablet Reiter statt Liste (Platz).
- **Handbuch:** der Eintrag „25. Dezember: Einstellungen, Anmeldung und Plattform geordnet“ steht, der
  Stempel mit der Zahl der Prüfungen nicht.

## Nachtrag beim Zusammenführen (25.12.2026)

Mit der neuen Gestaltung zusammen lagen 291 KB vor dem ersten Bild (Grenze 290). Die Regeln für Sonderurlaub sind
deshalb geteilt: `shared/freistellungGrund.ts` (Arten, Namen, Arztbesuch, Tage) bleibt beim Start, Anlässe, Warnungen
und Kontingent (`shared/freistellung.ts`) holt erst, wer mit Anträgen arbeitet. Berechnungen unverändert, Grenzen des
Budgets auch. Dazu wartet die Prüfung „Nachtrag nur an eine Baustelle desselben Kunden“ auf das Nachtragsfeld: es
ruft dieselbe Abfrage und verbrauchte unter Last den eingespielten Fehler.

## Nachtrag: keine englischen Meldungen mehr (25.12.2026)

Antwortete eine Edge Function ohne Text oder gar nicht, stand in Plattform, Anmeldung, Einstellungen und Rechtstexten
der Satz der Bibliothek („Edge Function returned a non-2xx status code“). Alle Ansichten dieser vier Bereiche gehen
jetzt durch `grundAus`; der Wächter `fehlertextWaechter` führt sie nicht mehr. Neu übersetzt: Function nicht erreicht,
zu viele Versuche, dasselbe Passwort wie bisher, zu schwaches Passwort. Steht vor dem Maschinentext ein eigener Satz
(„Das Passwort wurde gesetzt, der Protokolleintrag aber abgewiesen: …“), bleibt dieser stehen.

## Nachtrag: der Korrekturantrag urteilt erst nach dem Laden (25.12.2026)

Beim Bestätigen eines Korrekturantrags stand bis zur Antwort des Servers „Die Buchung ist gesperrt oder nicht mehr
vorhanden.“ — ein falscher Satz, danach sprang das Fenster auf die Gegenüberstellung um. Jetzt steht dort ein Platz,
bis die Buchung da ist, und „Bestätigen“ ist so lange gesperrt (`Zeitkorrekturen.tsx`, Prüfung mit Gegenprobe).
