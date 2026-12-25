# Paket 28 — Prüfungen und Ordnung

Stand 25.12.2026. Punkte L-5, L-13, L-14, L-16 und die Zeilen „Paket 28“ aus `plan.md`, Abschnitt 4.10.
Keine Migration. An der App ändert sich ein Satz (Kundenimport mit zu großer Datei).

## L-13: träge Prüfungen nach ihrer Ursache

| Prüfung | Ursache, nachgemessen | Jetzt |
|---|---|---|
| Kundenwechsel in der Baustellenakte (G5) und alle Prüfungen, die einen Kunden wählen | nicht vor allem das Tippen, wie im Papier vermutet (3,3 → 2,9 s ohne Tippen), sondern dreimal 300 ms Suchverzug in echter Zeit | der Helfer `kundeWaehlen` setzt den Namen in einem Ereignis und überspringt den Verzug nur für dieses eine Setzen: 1,8 s |
| `appZeichen` (runde Ecken, 512 px) | rund 250.000 einzelne `expect` | gezählt, dann einmal geprüft: 2,2 → 0,2 s |
| `zip` (65.535 Dateien), `infoHintUmbruch` | die Menge ist die Aussage der Prüfung | eigene Frist mit dem Grund daneben, wie bei den anderen Wächtern |

Die Zeiten zum Kundenwechsel sind auf demselben, stark belasteten Rechner direkt nacheinander gemessen.

Gegenproben: Mit 100 statt 300 ms Verzug ist die neue Prüfung in `KundenAuswahl.test.tsx` rot („eine Abfrage, nicht
eine je Taste“). Ein künstliches Loch bei Bildpunkt 200, 200 macht `appZeichen` rot und wird genannt.
Bleibt gleich: der Verzug in der App und in jeder Prüfung, die den Helfer nicht benutzt. Alle sieben Dateien, die ihn
benutzen, sind grün.

## L-14: toter Code, je Fund entschieden

| Fund | Entscheidung |
|---|---|
| `wochenFeld`, `spesenSumme` | entfernt samt ihren Prüfungen; keine Oberfläche braucht sie |
| `materialOhneSchein` | entfernt; ihre Prüfungen gelten jetzt direkt `materialAbgleich`, den die Rechnung benutzt |
| `src/lib/db/monatsbilanzen.ts`, `bilanzMarker` | entfernt samt Attrappen und Vorschau-Ersatz; der Saldo kommt seit L1 aus der Datenbank |
| `listBilanzen`, `listBilanzenAlle`, `monatsbilanzen_alle`, `monthly_stats` | bleiben: Datenauskunft und Löschung einer Person lesen die Sicht, Datenbankprüfungen rufen die Abfragen |
| `zeitkontoMonate` | bleibt: über sie entscheidet die Idee I-L1, zwei Datenbankprüfungen vergleichen mit ihr |
| `anstehende` | nicht mehr tot: die Kundenakte zeigt damit fällige Wartungen |
| `ohneEinsatzListe` | bleibt: Vergleichsregel in `schmaleAbfragen.test.ts` |

## L-5, L-16 und Abschnitt 4.10: Texte

- Die Annahme „Betriebe bis etwa 30 Mitarbeiter“ steht nirgends mehr als Grund; die Belegschaft bleibt eine ganze
  Liste, weil jede Zeile für Namen und Auswahl gebraucht wird.
- `index.html` beschrieb die alte Statusbalkenfarbe; Stand §112 nannte den doppelten Testartikel noch offen.
- Grenzen-Dokument: zwei überholte Zeilen gestrichen (Annahme-Link per Mail, 8-MB-Auszug), Gründe ersetzt
  (Teilzeit, QR-Code), bisher unbenannte Grenzen ergänzt (feste Arbeitstage, Kundenimport, Katalog und Kunden je
  Abfrage).
- **Geändert für den Betrieb:** Ist die Datei beim Kundenimport zu groß, sagt die Meldung jetzt auch, was zu tun ist
  („Bitte auf mehrere Dateien aufteilen.“).

## Nr. 45: drei stille Zahlen in der Einkaufsliste — behoben statt benannt

| Vorher | Jetzt |
|---|---|
| Großhändler ab dem 201. fehlten in jeder Auswahl, ohne Hinweis | die Liste kommt ganz |
| Offene eigene Posten ab dem 501. fehlten, und zwar die neuesten | die Liste kommt ganz |
| Mehr als 500 Bestellvorschläge: „Höchstens 500 Vorschläge auf einmal“, vorgewählt sind aber alle | gehen in mehreren Befehlen hinaus, die Meldung nennt die Summe |

Gegenprobe: `listenOhneStilleGrenze.test.ts` ist am alten Stand mit 3 von 5 rot; grün bleiben „eine kleine Liste kostet
weiter eine Abfrage“ und „bis 500 bleibt es ein Befehl“.

## `vorschau:messen` in der CI

Aufgenommen, als `tests/links/ueberlauf.spec.ts`: 38 Seiten je Rolle auf vier Breiten, dazu eine Gegenprobe. Routen,
Breiten, die Liste des Gewollten und die Messung stehen einmal in `tools/vorschau/ueberlauf.mjs`; das Skript
`messen.mjs` benutzt dieselben. Die Uhr steht dabei fest: Um 17:49 Uhr ragte die Uhrzeit der Zeitlinie 6 px in den Rand des
Blatts, und eine Prüfung darf nicht nach der Tageszeit rot werden. „Links je Rolle“ (21 Minuten, der längste Auftrag)
läuft in der CI jetzt in zwei Teilen.

Seit dem letzten Lauf (Paket 8, 0 Befunde) waren 36 Ansichten mit Meldungen dazugekommen. **Eine war echt:** In der
Baustellenakte am Tablet nahm „noch ohne Positionen“ der Belegzeile den Platz, und die Belegnummer stieß an den Stand.
Behoben. Der Rest ist gewollt und steht mit Grund in der README: der versteckte Text im runden Plus, der Stand als
Zeichen neben „seit … Tagen“, einzeilig gekürzte Orte.

## Handbuch

„Was der Monteur sieht“ behauptete, nach dem Abmelden bleibe im Browser nichts liegen. Das stimmt nicht für
Vorgemerktes ohne Empfang: Es wartet auf dem Gerät, je Konto, bis zur nächsten Anmeldung dort. Der Satz sagt das jetzt.
