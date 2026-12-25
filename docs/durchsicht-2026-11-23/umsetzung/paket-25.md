# Paket 25 — Material: Umsetzung

M-5, M-6 mit Grenze 37, M-7 mit E-B11 und E-B16, Grenze 38, die Reste aus Paket 6 und M-9 mit der Einkaufsliste
(D3-C6, D3-C10, D3-T16, D3-P8, D3-P9, Teil von D3-16). Migrationen `20261230010000` bis `20261230070000`.

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| M-5 | `20261230010000`: Merker `verkaufspreis_kalkuliert` am Artikel. Nach der Übernahme eines Katalogs nennt der Laufbericht, wie viele gerechnete Preise nicht mehr passen; das Fenster zeigt alt und neu, geändert wird erst mit dem Knopf. Derselbe Weg steht bei den Aufschlägen in den Einstellungen; feste Preise nur einzeln gewählt | `verkaufspreiseNachziehen.test.ts` 10, ohne die Migration 9 rot; Oberfläche: mit den alten Seiten 3 rot |
| M-6, Grenze 37 | `20261230020000`: `schein_verbrauch_offen` zählt und listet unterschriebene Scheine mit offener Entscheidung (Kennzahl im Lager, Hinweis über der Scheinliste des Monteurs, Filter `?filter=verbrauch-offen`). Ein ohne Netz unterschriebener Schein fragt, sobald er angekommen ist. `schein_verbrauch_zuruecknehmen` bucht zurück und fragt neu | `scheinVerbrauchOffen.test.ts` 13, ohne die Migration 13 rot; Oberfläche: mit den alten Seiten 10 rot |
| M-7 | `20261230030000`: weitere Fahrer je Fahrzeug, an allen Stellen, an denen bisher nur der Standardfahrer zählte (Mein Fahrzeug, Zurücklagern, Rüstliste, Schein, Rechte am Ort, Auskunft und Löschung) | `fahrzeugFahrer.test.ts` 7, ohne die Migration 4 rot; Oberfläche 2 rot |
| E-B11 | `20261230040000`: Einstellung „Der Fahrer zählt sein Fahrzeug vor“, ab Werk aus. Der Fahrer zählt und gibt ab, gebucht wird im Lager; die Startseite nennt „Vorgezählte Fahrzeuge“ | `fahrerZaehltVor.test.ts`; Gegenprobe siehe unten |
| E-B16 | `20261230050000`: Bestückung je Fahrzeug, „Auffüllen …“ lagert in einem Zug um, was fehlt, und nimmt nie Zugesagtes | `fahrzeugAuffuellen.test.ts`; Oberfläche beider Punkte: mit den alten Seiten 10 rot |
| Grenze 38 | „Protokoll als CSV mit Einkaufspreis“ als eigener Eintrag im ⋯, nur Geschäftsführung und Administration. Das bisherige CSV bleibt Byte für Byte | 24, ohne die Änderung 2 rot |
| Reste Paket 6 | `20261230060000`: Abholen einer frei getippten Anforderung in anderer Einheit fragt die Menge in der Einheit des Artikels (Monteur und Büro); die Sammelaktion bucht solche Zeilen nicht und sagt den Grund. Vorschlag aus der Verpackungseinheit, auch bei einer Teillieferung (M-4) | 6, ohne die Migration 3 rot; Oberfläche 4 rot |
| M-9 | `20261230070000`: `bestellungen` und `bestellung_zeilen`, nur über Befehle geschrieben. Nummer „BE-JJJJ-0001“, je Jahr ohne Lücke; Großhändler, Zeilen, Lieferort, Termine, Besteller und Firmendaten eingefroren. Versand über „Belege per Mail“ (Art „Bestellung“, eigene Vorlage) mit Protokoll. Teillieferung, Storno, Teilen einer Anforderung und Wareneingang kennen die Bestellung; die Lagerbewegung nennt die Nummer | `bestellungBeleg.test.ts` 13; Gegenprobe siehe unten; `belegMail`, `ruecklauf`, `mandantenTrennung`, `personLoeschen`, `supportEinblickWaechter` um die Bestellung ergänzt |
| Einkaufsliste | Eine Aktion je Großhändler „Bestellen …“ (D3-C6), PDF und Mailprogramm im ⋯ des Fensters und am Beleg; Leerzustände mit erstem Schritt (D3-C10); Menge rechts, Baustelle als Nummer, Vorschlagsblatt nur mit Vorschlägen (D3-T16, D3-P8, D3-P9); Bestelltes unter seiner Bestellung, Überfälliges oben mit Zeichen (D3-16); „Bestellungen“ zum Nachsehen | `Einkaufsliste.test.tsx`, `Bestellvorschlaege.test.tsx`: mit den alten Seiten 23 rot, 50 grün (samt Funktionsinventar) |

Gegenprobe in der Datenbank zu M-9, E-B11 und E-B16: `bestellung_anlegen`, `fahrzeug_zaehlen`, `inventur_abgeben`,
`bestueckung_lage` und `bestueckung_setzen` an der eigenen Kopie weggenommen: 20 rot, 3 grün; danach zurück.

Im Browser: `materialPaket25.spec.ts` mit drei Wegen (Bestellung bis zur Mail im Mailfänger und zur Teillieferung;
vorzählen, buchen, auffüllen; Verbrauch offen, abbuchen, zurücknehmen), am Schreibtisch und bei 390 px.

## Festgelegt

- **M-5:** „Übernehmen“ und jeder von Hand eingetragene Preis im Katalogformular gelten als fest. Zurück zu
  „kalkuliert“ geht es nur über die ausdrückliche Wahl im Fenster.
- **M-6/Grenze 37:** Zurücknehmen darf, wer am Schein buchen darf. Auch „Nichts abbuchen“ lässt sich neu entscheiden.
- **M-7:** Ein Fahrzeug ohne Standardfahrer bleibt für alle Eingeteilten. Beim weiteren Fahrer ist das Fahrzeug beim
  Einladen jetzt vorgewählt, vorher war es das Hauptlager.
- **E-B11:** Die Abgabe schickt keine Push-Meldung; sie steht auf der Startseite des Lagers.
- **M-9:** Die Nummer entsteht mit „Bestellt“, nicht beim Öffnen des Fensters; ein abgewiesener Versuch verbraucht
  keine. Ein zweiter Tipp nach verlorener Antwort liefert denselben Beleg. Hat inzwischen jemand die Liste geändert,
  wird nichts bestellt. Lieferort Lager schlägt vor, wohin zuletzt geliefert wurde.
- **Alte App, neue Datenbank:** „Als bestellt markieren“ geht weiter, nur ohne Beleg. **Neue App, alte Datenbank:**
  „Bestellt“ markiert wie bisher.

## Unterwegs gefunden und behoben

- **Zählliste:** im Vergleich der Lage zählte „0“ gegen „0.000“ als geändert (`app.inventur_lage`), weil Text
  verglichen wurde (mit E-B11).
- **„Verbrauch offen“ zeigte die Karte „Stunden ohne Buchung“ darunter mit**, wenn man über die Kennzahl kam. Der Filter
  zeigt jetzt nur seine eigene Prüfung (`materialPaket25.spec.ts`).

- **Der Beleg konnte Artikelnummern verlieren:** wer „Bestellen …“ antippte, bevor Katalog und Nummern des Großhändlers
  geladen waren, hätte sie auf dem festgehaltenen Beleg für immer vermisst. Der Knopf wartet jetzt darauf
  (`Einkaufsliste.test.tsx`).
- **Zwei neue Abfragen blätterten nicht** (`anforderung_abholen_fragen`, `bestueckung_lage`): ab der Zeilengrenze der
  Schnittstelle hätte die Sammelaktion ohne Frage falsch abgebucht. Beide blättern jetzt (`funktionsgrenzen.test.ts`, vorher rot).
- **Einkaufsliste nach den Regeln der Stufe C nachgezogen:** Mengen ohne Malzeichen, Tage aus der einen Quelle, höchstens ein
  „·“ je Zeile. Die Einträge dieser Seite in den Wächterlisten sind gestrichen.

## Gleich geblieben, je mit eigener Prüfung

Fester Preis bleibt bei einer Übernahme; Vorschlag und Abbuchung am Schein; Fahrzeug mit nur einem Fahrer; ab Werk
zählt nur das Lager; CSV des Protokolls ohne Preis; Abholen in gleicher Einheit; „Geliefert …“, „Stornieren …“ und „Termin“
je Zeile; Bestellen über den alten Weg samt Hinweis bei überholtem Stand (R7-M3); Text der Mail ohne Bestellung.

## Leistungsbudget

Keine Grenze angehoben. Mit Zugangsadresse gemessen, zusammengeführt mit Paket 21 und 22 (`833933a`):

| | ohne Paket 25 | mit Paket 25 | Grenze |
|---|---|---|---|
| Vor dem ersten Bild | 288,7 KB | 288,9 KB | 290 |
| Bausteine | 258 | **260** | 260 |
| Startseite (`DashboardView`) | 131,7 KB in 66 Dateien | 133,9 KB in 67 Dateien | 135 / 70 |

Für sich allein, ohne die Auslagerung aus Paket 21, liegt der Zweig über zwei Grenzen (gemeinsamer Baustein 101,4 statt 100 KB,
vor dem ersten Bild 290,9 statt 290 KB). Die Startseite lädt den Baustein der Inventur nur, wo Fahrer vorzählen dürfen.
**Bei den Bausteinen ist keine Luft mehr:** der nächste neue braucht einen, der wegfällt.

Nach dem Zusammenführen mit der neuen Gestaltung und Paket 20 (dort steht, was dafür aus dem Start ging): 289,6 KB vor
dem ersten Bild, 257 Bausteine, Startseite 133,5 KB in 65 Dateien.

Am auszuliefernden Stand, mit Paket 17 zusammengeführt: 287,3 KB vor dem ersten Bild, 258 Bausteine, Startseite 133,6 KB in 65 Dateien.

## Ergebnis am auszuliefernden Stand

- Typen und Lint ohne Befund, Modulprüfungen 11.037 von 11.037 grün.
- Datenbankprüfungen: 4.392 grün, 6 rot, keine davon aus diesem Paket. Vier in `pushProbe`: der örtliche Funktionsdienst war in
  seine Frist gelaufen. Eine in `modulGeld` (Meldung einer neuen Rechnung). Eine in `wienerTag`: der örtliche Stapel trug schon
  eine Migration von Paket 29, die mit dem Tag in UTC rechnete; dort behoben.
  Die drei Dateien danach: 49 von 49 grün.
- Seitenrundgang: Chromium 537 grün, WebKit 101 grün. Rot war „Zeile verschwindet“ (`bewegungen`): Unter Last maß die
  Prüfung, bevor der Nachbar fertig geglitten war. Sie wartet jetzt darauf; mit künstlich gestreckter Bewegung ist die alte
  Fassung rot, die neue grün.
- Durchklick der berührten Wege: Chromium und Tablet 71 grün, WebKit 27 grün.

## Benannte Grenzen

Mit Grund in `docs/grenzen-durchsicht-2026-10-24.md`, Abschnitt „Paket 25“: Altpreise gelten als fest; andere Liefereinheit
wird nicht nachgezogen; Verbrauch erst ab 16.11.2026; wann eine Buchung stehen bleibt; Preis vom Tag des Exports; keine Belege
für Altbestellungen; keine Preise auf der Bestellung; der Beleg ist unveränderlich.

## Für den Auftraggeber zu wissen

- **M-5:** Weil Altpreise als fest gelten, zieht anfangs fast nichts von selbst mit. Wer das will, wählt die Preise einmal
  unter „Fest“ aus.
- **M-9:** Wer bisher „E-Mail an …“ direkt auf der Liste antippte, braucht jetzt einen Tipp mehr; dafür hat jede
  Bestellung eine Nummer und einen Beleg.
