# Paket 16 — Material im Büro (Lager, Katalog, Einspielen, Anforderungen): Umsetzung

Gebaut am 25.12.2026. Keine Migration, keine Edge Function, `shared/` unberührt. Rechte, Buchungen und
Berechnungen sind unverändert. Neu gelesen wird nur, was die Vorschau eines Katalogs vergleicht
(`bisherigeArtikel`, mit denselben Rechten wie der Katalog).

## Gebaut (je Kürzel: was, wo)

**Anforderungen** (`AdminOrdersView.tsx`, `Einkaufsliste.tsx`)

- **D3-10**: der Zustand endet mit Auslassung an der Flucht des Blatts, der volle Name des Großhändlers steht im
  Fenster. **D3-16**: ein überfälliger Liefertermin trägt das Zeichen, in „Laufend“ und im Einkauf; davor steht kein
  Punkt mehr. **D3-B14**: Filter und Suche im Blatt. **D3-B16**: Pfeil an jeder Zeile, die ein Fenster öffnet.
- **D3-C7**: „12 Stk frei“ in Zeile und Fenster, „Nur 4 Stk frei“ und „Nichts frei“ mit Zeichen; bis die Antwort da
  ist, hält ein Platzhalter die Stelle. Reicht es nicht, ist „Auf die Einkaufsliste“ der Zweitknopf.
- **D3-C13**: „Material anfordern“ im Seitenkopf, am Handy als runder Knopf. **D3-P7**: Material und Menge, Person und
  Baustelle als Stempel, Zustand samt Frist. **D3-T17**: Notiz ohne „Notiz:“ (für die Vorlesehilfe bleibt es), die
  Person im Fenster einmal. **D3-B15**: „+ Material“ ist der Kreis nach E76. **D3-B6**: Anforderung statt Bestellung.

**Lager und Katalog** (`StockView.tsx`, `MaterialCatalog.tsx`, `LagerDialoge.tsx`)

- **D3-P6**: Artikelnummer als Stempel am Namen, freie Menge und Mindestmenge an der Maßlinie. Im Lager und bei den
  Anforderungen steht der Stempel in 13 statt 12 px: sonst trüge die Zeile wieder drei Größen (Rückmeldung vom iPhone). **D3-14**: „Knapp“ und
  „Fehlt“ mit Wort. **D3-T12**: Kennzahlen nur im Bestand; der Kopf springt beim Reiterwechsel nicht mehr.
  **D3-T13**: Nullwerte fallen weg. **D3-T14, D3-T15**: Erklärsätze hinter dem „i“ am Feld; „* Pflichtfeld“ bleibt.
- **D3-C13**: „Nachbestellen“ im ⋯ des Artikels öffnet „Material dazusetzen“ mit Artikel und fehlender Menge
  (offene und bestellte Posten abgezogen, Rechnung und Rundung wie der Bestellvorschlag).
- **D3-13 (Lager)**: beim Einspielen, Zuordnen und Zählen ist „Wareneingang“ kein gefüllter Knopf mehr.
- **D3-B7, B5, B9**: „Bestand berichtigen“, „Zählliste“, „(freiwillig)“, Zustandswörter groß.
- **Fenster ohne Nachspringen**: der Wareneingang öffnet erst, wenn Großhändler und offene Bestellungen geladen sind
  (`wareneingang.ts`), so lange zeigt der Knopf, dass er arbeitet. In der Artikelwahl nahm „noch nicht im Lager …“ dem
  Namen am Handy die Breite, er brach Buchstabe für Buchstabe um.
- **Notizliste**: „Neue Zählliste“ und „Artikel hinzufügen“ stehen im Blatt mit den Feldern aus `Field`;
  `bestellungLabel` in `LagerDialoge` ist eine Angabe in zwei Zeilen statt einer Kette.

**Katalog einspielen** (`KatalogImport.tsx`)

- **D3-C8, D3-P11**: feste Schrittzeile „Datei, Probelauf, Übernommen“ an derselben Stelle in jedem Schritt; die
  Vorschau ist ab dem Tablet eine Tabelle, am Handy die Zeile der übrigen Listen, mit dem heutigen Preis und „Einheit
  weicht ab, bisher m“ (nimmt M-3 auf). **D3-12**: „Verwerfen“ und „… Artikel übernehmen“ im Blatt, Hauptaktion
  rechts. **D3-T20**: nur Zahlen, die nicht null sind; übersprungene Zeilen der Datei hinter einem Knopf mit Namen.
  **V-11**: Rabattsätze in der Zeile ihrer Gruppe, Feld aus dem Baustein.
- Einspielen und Zuordnen sind keine eigenen Reiter mehr, sie gehören zum Reiter „Katalog“ (`navigation.ts`). Der Weg
  dorthin ist derselbe: ⋯ der Seite. Alte Adressen gelten weiter.

**Fehlertexte, Punkt-, Format-, Tastatur- und Wörterregel**: alle Stellen des Bereichs sind umgestellt und aus den
Listen der Wächter gestrichen (`fehlertextWaechter` 6, `punktWaechter` 5, `formatWaechter` 6, `tastaturWaechter` 3,
`bausteinWaechter` 1, `warntextKurz` 2, `woerter` 17). Gewollt und mit Grund benannt bleiben das Wort „Inventur“ für
den Reiter, den Seitentitel und das gebuchte Protokoll.

**Leistungsbudget**: der Zweig lag mit 290,8 KB vor dem ersten Bild über der Grenze (290). Regeln, die nur eine
Ansicht braucht, kommen jetzt mit ihr (`src/styles/ansicht-anforderungen.css`, `-katalogimport.css`, `-zaehlliste.css`);
der Start ist damit so groß wie vor dem Paket. Der Weg steht den übrigen Ansichten offen (Vermerk in `vite.config.ts`),
die Grenze ist nicht angehoben. `lotGrundwerte.test.ts` prüft diese Dateien mit.

## Schon erledigt oder überholt

- **D3-B18** (Kennzahl als Baustein), **die Anrede „Sie“ in `ZaehllisteView`**: erledigt vor diesem Paket.
- **Mono für Mengen** (D3-14, D3-C8, D3-P11, D3-B18): überholt durch V11, Zahlen stehen in DM Sans mit gleich breiten
  Ziffern.
- **Die doppelte Linie im Artikelfenster** und **das ruhige Artikelfenster**: erledigt; hier nur nachgesehen.
- **M-5 (4.9)**: Startseite und „Laufend“ rechnen beide mit dem heutigen Tag des Geräts, nichts zu ändern.
- **Abschnitt 10.6** enthält keine Vorlage für Paket 16.

## Nicht gebaut, mit Grund

- **D3-C9**: zurückgestellt (Entscheidung); die Preise im Katalog bleiben hinter „Weitere Angaben“.
- **D3-B12, D3-B13, D3-B20**: bleiben laut Entscheidung.
- **Handy, Reiter „Einkauf“**: dort stehen zwei Pluszeichen, im Blatt für die Einkaufsliste und unten rechts für
  „Material anfordern“. Das ist die Folge aus D3-C13 und E76; der Seitenkopf gilt für alle vier Bereiche der Seite.

## Tipps (Regel 11)

Kein Weg braucht mehr Tipps als vorher. Kürzer: Nachbestellen aus dem Artikel (vorher Seitenwechsel und Suche),
„Auf die Einkaufsliste“ (vorher im ⋯), „Material anfordern“ von den Anforderungen aus.

## Prüfungen mit Gegenprobe

Jede neue Prüfung lief gegen den App-Stand vor dem Paket (bcfba72):

- **Module**: 15 Dateien, am alten Stand 118 rot und 331 grün. Rot sind die neuen Fälle, die umbenannten Wörter und
  alle sieben Wächter; die grünen halten fest, was gleich bleibt.
- **Browser**: `tests/links/material.spec.ts` (neu, 9 Fälle; auch in WebKit). Am alten Stand 7 rot, 2 grün: Großhändler
  mit 46 Zeichen bei 390 px, Stempel bei 375 px, Artikelwahl (Name 1,6 % der Zeile, jetzt über 70 %), Wareneingang
  ohne zweite Höhe, Katalog einspielen in drei Breiten. Grün bleibt der lange Name bei 834 und 1.440 px, dort lief er
  nie hinaus.

**Entfallene Prüfung**: „Runde 6, G28: ohne Einspielen gibt es den Reiter nicht“. Den Reiter gibt es für niemanden
mehr; die Prüfung daneben hält das fest.

## Gegenlesung vom 25.12.2026

Ein Fehler, eine Lücke, drei Kleinigkeiten; alle am Code bestätigt und behoben.

1. **Doppelbestellung**: „Nachbestellen“ rechnete Soll − frei und schlug vor, was schon unterwegs war. Jetzt gibt das
   Lager die freie Menge mit, und das Formular rechnet, sobald die offenen Posten geladen sind: Soll − (frei + Zulauf),
   auf ganze Verpackungen und ganze Stück gerundet wie `app.bestellmenge`. Darunter steht „15 Stk stehen schon auf der
   Liste oder sind bestellt“. Fehlt nichts oder ließen sich die Posten nicht laden, bleibt die Menge leer.
   `tests/supabase/nachbestellMenge.test.ts` vergleicht zwölf Fälle Zahl gegen Zahl mit `bestellvorschlaege`.
2. **Wareneingang bei hängendem Netz**: öffnet nach höchstens 3 Sekunden mit dem, was da ist, und sagt, was fehlt. Was
   später eintrifft, bleibt draußen, das Fenster springt nicht (`tests/unit/wareneingang.test.ts`).
3. **Zwei Fenster**: „Berichtigen“, „Umlagern“ und „Im Katalog bearbeiten“ brechen den wartenden Wareneingang ab. Das
   gilt auch umgekehrt: wer während „Umlagern“ den Wareneingang öffnet, bekommt nur ihn.
4. **Neue Zählliste**: solange sie angelegt wird, schließen „Abbrechen“, ✕, Schleier, Escape und Wischen nichts.
5. Der Kommentar in `lagerartikel.ts` stimmt wieder.

Gegenproben, je eine Zeile zurückgedreht: ohne den Zulauf 7 rot, ohne die Rundung auf ganze Stück 1, ohne das Warten auf
die Posten 1, ohne die Obergrenze 2, ohne den gemeinsamen Zähler der wartenden Fenster 4 (drei davon neu), ohne die
Sperre der Zählliste 1. Gegen die Datenbank weichen ohne Zulauf drei der zwölf Fälle ab, ohne Rundung zwei.

## Läufe

| Lauf | Ergebnis |
|---|---|
| Typen (beide Aufrufe), Lint, Bau mit Zugangsadresse | ohne Befund; 290 KB vor dem ersten Bild, 256 Bausteine |
| `tests/unit` und 14 Komponentendateien des Bereichs | 6455 ✓, 0 ✘ |
| Links in Chromium (`material`, `rangfolge`, `bewegungen`) | 127 ✓, 0 ✘ |
| Links in WebKit (`material`) | 27 ✓, 0 ✘ |
| `tests/supabase/nachbestellMenge.test.ts` | 1 ✓ (zwölf Fälle) |
| Durchklick (`durchgang0`, `inventurZaehlliste`, `lagerorte`, `materialAnfordern`, `materialPaket8`, `materialPaket25`, `materialbereitschaft`) | 17 ✓, 0 ✘ |

Nur vor der Gegenlesung gelaufen, dort grün: die übrigen Links-Dateien in Chromium; im Durchklick `katalogEinspielen`,
`lieferantenvergleich` und `liveAktualisierung`; `tests/supabase/datanorm.test.ts`; in WebKit `bewegungen` und
`fensterFuss`. Der volle Lauf aller Module steht nach dem Zusammenführen an.
