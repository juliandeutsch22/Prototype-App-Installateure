# Paket 22 — Auftragskette: Umsetzung

A-2, A-5, A-6, A-10, A-11, A-13, A-15, A-16, P-12, N-A-1, N-A-2, N-P-4, N-P-6, dazu der kleine Teil von E-B9 und
Material nach der Schlussrechnung im Abschluss. Migrationen `20261229010000` bis `20261229080000`.
A-7 und A-8 (Angebotsformular) sind nicht Teil dieses Stands.

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| A-6, P-12, Material | `20261229010000`: `app.baustelle_abschluss_zaehlen` nennt offene Angebote (versendet, mit offenem Annahme-Link, Entwurf), kommende Termine und auf Pauschalbaustellen Materialausgaben nach der Schlussrechnung. Jede Zeile führt dorthin. Nichts davon hält den Abschluss auf | `baustelleAbschliessen.test.ts` 21, ohne die Migration 4 rot; `BaustelleAbschliessen.test.tsx` 8, mit der alten Liste 4 rot |
| A-2, N-P-4, N-P-6 | `src/lib/standabgleich.ts`: Kunden-, Baustellen- und Wartungsformular und der Termin schicken nur Geändertes und den gesehenen Stand (`updated_at`). Ist er überholt (`SL409`), führt die App beide Änderungen zusammen und fragt nur, wenn beide dieselbe Angabe geändert haben (E-F14, `StandRueckfrage.tsx`). `20261229020000` vergleicht für den Kunden, `20261229080000` für Baustellennummer und Wartungstag unter der Sperre der Zeile | `standBeimSpeichern.test.ts` 9: ohne `020000` 5 rot, ohne den Vergleich aus `080000` 2 rot. Mit den alten Formularen `BaustellenakteView` 11, `KundenakteView` 6, `WartungenView` und `TermineKarte` 8 rot; mit dem alten Weg der Nummer und des Tages 4 rot |
| A-15 | Die Rückfrage nach gleichnamigen Kunden sucht den Namen genau, statt in den ersten fünfzig ähnlichen | `gleichnamig.test.ts`: mit der alten Suche 1 rot |
| N-A-2 | `20261229030000`: „Angebotsdatum auf heute setzen“ wird beim Vorbereiten nur gemerkt; `beleg_versand_festhalten` setzt Datum, Frist und „Versendet“ zusammen. Scheitert die Mail, bleibt der Entwurf, wie er war | `belegMail.test.ts` 15, ohne die Änderung 1 rot; `AngebotView.test.tsx` 1 rot |
| A-5 | `20261229040000`: mit dem Versand hält das Angebot Name, Anschrift und UID des Empfängers fest, im selben Augenblick wie die Firmendaten. PDF und Annahme-Seite nehmen diesen Stand | `angebotEmpfaenger.test.ts`; `angebotPdf.test.ts`: mit dem alten PDF 2 rot |
| A-10 | `20261229050000`: `baustelle_leistungsumfang` gibt die Positionen der angenommenen Angebote ohne Preise heraus, an jeden, der die Baustelle sieht. Angezeigt als „Vereinbarter Umfang“ in „Meine Baustellen“ und in der Akte, dazu als Vorschlag im Material des Scheins | `leistungsumfang.test.ts` 8: ohne die Migration 3 rot; Oberfläche: mit den alten Seiten 7 rot |
| A-11, E-B9 klein | `LiegenschaftVorschlaege` steht auch im Auftragseingang und im Angebot: Kunde aus den Beteiligten (Rechnungsempfänger zuerst), Ansprechpartner aus dem Nutzer des Tops, Anschrift. Übernommen wird mit einem Tipp, nie von selbst | `EingangFormular`, `QuotesView`, `LiegenschaftBaustelle`: ohne die Änderung 6 rot |
| A-13 | `20261229060000`: Freigabe „Angebote schreiben“ in der Benutzerakte für Verwaltung und Buchhaltung, ab Werk aus | `angeboteSchreiben.test.ts` 14: ohne die Migration 11 rot; Oberfläche: mit den alten Seiten 16 rot; `mandantenTrennung` um das Recht ergänzt |
| A-16 | `20261229070000`: `angebote_offen_stand` zählt abgelaufene, bald ablaufende und seit über sieben Tagen liegende Entwürfe. Auf der Startseite „Angebote nachfassen“, ausblendbar; die Zeile springt zur Gruppe der Liste | `angeboteOffenStand.test.ts` 3: ohne die Migration 3 rot; Oberfläche: mit den alten Seiten 7 rot |
| N-A-1 (mit A-9) | War am Stand davor schon gebaut (`20261130080000`, `paket-annahme-recht.md`): der Annahme-Link meldet Rücknahme und Widerruf vor der Annahme, die Kundenseite zeigt „Nicht mehr beauftragt“ mit Datum | Nur belegt: `annahmeRecht.test.ts`, `AngebotAnnahmeSeite.test.tsx` |

Im Browser: `angebotRechtNachfassen.spec.ts` (A-13, A-16, A-10 mit A-6 und P-12, A-2) und Schritt 5 in
`liegenschaften.spec.ts` (A-11). Der erste läuft auch in Safari, am Schreibtisch und am Tablet.

Zu A-2: Zusammengehöriges wechselt nur zusammen (Kunde mit Anschrift und Liegenschaft; Ansprechpartner mit Telefon;
Tag, Intervall und nächster Termin der Wartung). Sonst ergäbe die Straße der einen mit der Postleitzahl der anderen
Person eine Anschrift, die es nicht gibt. Das Kundenformular in der Kundenliste geht denselben Weg wie die Akte. Eine
ältere App schickt keinen Stand und speichert wie bisher.

Zu A-10: Titelzeilen gehen mit, Textzeilen nicht, dort steht am ehesten ein Preis oder eine Absprache. Am Schein
stehen keine Arbeitsstunden und Pauschalen zur Auswahl. Der Support sieht den Umfang nicht, Angebote sind ihm
verschlossen. `quotes` und `quote_lines` bleiben für Monteure zu.

Zu A-13: Das Recht umfasst lesen, Nummer ziehen, Entwurf schreiben, neue Fassung und Kopie, versenden (auch per Mail,
ohne Annahme-Link), ablehnen und zurücknehmen der Ablehnung, verwerfen und wiederherstellen, und aus einem Eingang ein
Angebot machen. Bei der Führung bleiben die Annahme, ihre Rücknahme, der Annahme-Link (samt „Zurück in den Entwurf“,
solange er offen ist) und das endgültige Löschen: das sind Schritte mit Rechtsfolge gegenüber dem Kunden. Im
Papierkorb sieht, wer nur dieses Recht hat, nur Angebote. Einen neuen Kunden aus dem Eingang legt an, wer „Kunden
pflegen“ darf. Das Recht fällt mit der Rolle und ruht, solange das Modul Angebote aus ist.

Zu A-16: Nur die Führung. „Abgelaufen“ und „bald“ (sieben Tage) zählen versendete Angebote, gerechnet in Wiener
Kalendertagen und wie in der Liste; kein Angebot steht in zwei Gruppen. Die Projektleitung sieht je Gruppe eine Zeile,
Geschäftsführung und Administration ein Thema unter „Diese Woche“. Ein einzelnes Angebot öffnet sich direkt. Beträge
stehen nicht da. Der Support wird nicht gefragt.

## Unterwegs gefunden und behoben

- **Wartung bearbeiten:** ein geleerter Standort, Hinweis oder „Zuletzt gewartet“ wurde nicht gespeichert, die Meldung
  sagte trotzdem „Wartung geändert.“ (mit A-2, `WartungenView.test.tsx`).
- **Rückfrage unter dem Rand:** in der langen Kundenakte wurde „Speichern“ grau, und die Frage dazu stand außerhalb des
  Bildes. Sie rollt jetzt herein (`KundenakteView.test.tsx`, ohne die Änderung 1 rot).

- **Zeitlisten nach zwei Umstellungen (aus Paket 21):** `urlaubsjahr_umstellen` und `wegzeit_umstellen` fehlten in
  `src/lib/db/schreibt.ts`; ohne Live-Kanal blieben die Listen danach auf dem alten Stand. `schreibt.test.ts` war
  deshalb schon am Ausgangsstand rot und ist jetzt grün.

- **„abgeschlossen“ in der Baustellenakte** brach am Handy mitten in der Silbe um (die Spalte ist 74 px breit, das Wort
  82). Es bricht jetzt an der Fuge (`baustellenWeg.test.ts`).

- **Die Vorschau stürzte am Handwerksschein ab:** ihr Ersatz für den vereinbarten Umfang lieferte Baustellen statt
  Angeboten (vier Linkprüfungen rot). Sie zeigt jetzt Beispiele für den Umfang und für „Angebote nachfassen“. Die App
  selbst war nicht betroffen.

- **Die Seite „Handwerksscheine“ sprang beim Laden** (alt, erst jetzt gefunden): kamen die Scheine vor der Prüfung
  „Stunden ohne Buchung“ und gab es noch keinen, rutschte alles um 240 px nach oben, je nach Reihenfolge der Antworten.
  Stand, Prüfung und Liste erscheinen jetzt gemeinsam (`WorkSheetsListView.test.tsx`, ohne die Änderung 2 rot).
  `ruhe.spec.ts` zählte denselben Sprung auf jeder weiteren Seite einmal mehr und misst ihn jetzt einmal.

## Gleich geblieben, je mit eigener Prüfung

Abschluss ohne offenes Angebot und Termin; Speichern ohne Stand; verschiedene Angaben fragen nicht; Entwurf-PDF nimmt
die heutige Kundenakte; ohne Freigabe sehen Verwaltung und Buchhaltung dasselbe wie vorher; Startseite ohne offene
Angebote unverändert.

## Leistungsbudget

Vor dem ersten Bild 288,7 KB (Grenze 290), 258 Bausteine (260), `DashboardView` 131,7 KB in 66 Dateien (135 / 70).
Nicht angehoben. Die Zählung für die Startseite liegt bei den Annahme-Links, weil die Startseite diese Datei schon lädt.

## Benannte Grenzen

- **Vor der Auslieferung dieses Pakets versendete Angebote haben keinen festgehaltenen Empfänger** (A-5). Grund: Altdaten. Ihr PDF
  nimmt den Namen, der am Angebot steht, und die heutige Anschrift und UID.
- **Steht ein Preis in der Bezeichnung einer Position, sieht ihn der Monteur** (A-10). Grund: fachlich, die Bezeichnung
  ist der Text der Leistung; einen Preis darin erkennt nur, wer das Angebot schreibt.
- **Abweichender Rechnungsempfänger und Sammelrechnung** (E-B9, großer Teil) sind nicht gebaut und haben keinen
  gültigen Grund; die Entscheidung liegt beim Auftraggeber.
