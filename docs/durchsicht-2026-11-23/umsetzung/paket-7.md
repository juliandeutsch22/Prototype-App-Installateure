# Paket 7 — Die Fenster der Rechnungsansicht verhaltensgleich herauslösen: Umsetzung

Nur `src/features/invoices/`, das Funktionsinventar und zwei Quelltextprüfungen. Keine Migration,
keine Edge Function, kein Verhalten geändert.

## Gebaut (L-12, erster Teil)

Vier Commits, je ein Fenster — wörtlich herausgelöst, fest eingebunden (kein Nachladen), der
Zustand bleibt in `InvoicesView`:

| Fenster | Datei | Was von außen kommt |
|---|---|---|
| Karte „Mahnlauf“, Fenster „Mahnen“ | `Mahnen.tsx` (`MahnlaufKarte`, `MahnenFenster`) | Lauf und Klappe der Karte; Rechnung, Frist, Grundlage; `mahnen`, `zinsenFuer`, `istUnternehmer`, `kundeDerRechnung` |
| „Zahlungen“ | `ZahlungFenster.tsx` | alle Felder des Dialogs, Eingänge, `zahlungSpeichern`, Liste und offene Rechnungen (Ziele der Umbuchung) |
| „Buchhaltungs-Export“ | `BuchhaltungsExport.tsx` | Zeitraum, Zusammenstellung, `exportHolen`, Kunden, Kontenrahmen |
| Storno aufheben, Stornorechnung ausstellen, stornieren, stornieren und neu ausstellen | `StornoFenster.tsx` | die vier Rückfragen, ihre Gründe, `stornoFolge`, `ersetzenVorbereiten` |

- **`Mahnen.tsx` statt `Mahnlauf.tsx`:** daneben liegt `mahnlauf.ts`; auf Dateisystemen ohne Groß-
  und Kleinschreibung wäre `./mahnlauf` nicht eindeutig.
- **Die E-Rechnung** aus „Export/E-Rechnung“ hat schon ihre eigene Datei (`EbInterfaceDialog.tsx`)
  und bleibt, wie sie ist.
- **Warum der Zustand in der Ansicht bleibt:** Speichern, Vorschläge, Mahnlauf und Kennzahlen
  lesen und setzen dieselben Werte (etwa die Eingänge, das Angebot zum Umbuchen nach dem Storno,
  die Kunden zum Zeitraum). Ihn zu verteilen wäre ein Umbau, kein Herauslösen.
- Die Meldungen holt sich jedes Fenster selbst (`useToast()`): derselbe Anbieter, dasselbe Objekt.
- `InvoicesView.tsx`: 6.637 → 5.811 Zeilen.

## Prüfungen

- **Nur verschoben:** `git diff --color-moved --color-moved-ws=allow-indentation-change` je Commit —
  jede entfernte Zeile ist verschoben, ausgenommen Importzeilen, die kürzer wurden oder entfielen.
  Die Einrückung zählt nur bei der Karte „Mahnlauf“ und beim Export nicht mit: sie standen in der
  Ansicht tiefer in einer Bedingung.
- **`tests/components/InvoicesView.test.tsx` unverändert** und nach jedem Schritt grün: 393, 394,
  395, 396 Fälle (vorher 392). Je neuer Datei einer mehr, weil „deckende Farben in den
  Rechnungsansichten“ jede `.tsx` des Ordners prüft — die neuen Dateien sind also mit geprüft.
- **Funktionsinventar je Datei:** eine Verschiebung sieht dort aus wie ein Verlust. Als „entfernt“
  eingetragen wäre sie falsch, und in der neuen Datei zählte niemand mehr mit. In
  `docs/ui-umbau/funktionsinventar-vorher.json` steht deshalb bei genau den 32 gewanderten
  Einträgen die neue Datei (5, 14, 7 und 6); geändert ist nur das Feld `datei`, die Zahl der
  Einträge bleibt 2.338. **Gegenprobe:** mit der alten Vorher-Datei rot, mit genau diesen 32
  Bedienstellen. Der Verweis „Kontenrahmen“ im Export ist jünger als die Vorher-Datei (Paket 4) und
  steht dort weiter nicht.
- **`symbolknoepfe.test.ts`** sucht den Löschen-Knopf der Zahlungszeile in `ZahlungFenster.tsx`.
  **Gegenprobe:** mit der alten Angabe rot.
- **Bleibt gleich, im Browser gesehen** (Vorschau, vorher gegen nachher): Mahnlauf, Mahnen, Export,
  Zahlung, Stornieren, „Stornieren und neu ausstellen“ für drei Rechnungen bei 390, 834 und
  1.440 px geöffnet — HTML in 45 von 45 Fällen gleich.
- **Bilder von `/invoices`** mit dem Bildwerkzeug: 148 von 164 pixelgleich. Von den übrigen 16
  weichen 10 in höchstens 200 Pixeln um höchstens 5 von 255 Stufen ab; in 6 blendet eine Kennzahl
  gerade erst ein. Drei Aufnahmen desselben Endstands weichen genauso voneinander ab, und zwei
  davon sind mit den Vorher-Bildern gleich.
- **Läufe am Endstand:** tsc und lint grün (auch nach jedem Schritt); ganzer Einheitslauf 599
  Dateien, 9.444 Fälle grün; `tests/unit` nach jedem Schritt grün; Bau nach jedem Schritt grün.
  Durchklick in Chromium gegen den örtlichen Stapel (`rechnungStellen`, `eRechnung`,
  `kundenRechnung`, `kontoauszug`, `pdfAblaeufe`, `belegMail`, `akten`, `objektVerlauf`): 17 grün.
  Linkprüfungen (Chromium und WebKit): 248 grün, 23 übersprungen. Inhaltsregel (Schreibtisch,
  Telefon, iPhone): 18 grün.

## Messung des Leistungswächters (Rechnungsansicht)

| Stand | gepackt | Dateien | Bausteine |
|---|---|---|---|
| vorher | 132,3 KB | 63 | 256 |
| nach „Mahnen“ | 132,8 KB | 63 | 256 |
| nach „Zahlungen“ | 133,3 KB | 63 | 256 |
| nach „Buchhaltungs-Export“ | 133,7 KB | 63 | 256 |
| nach „Stornieren“ | 133,9 KB | 63 | 256 |

**Die Zahl steigt, statt zu sinken** (der Plan hatte ein Sinken erwartet). Grund: fest eingebunden
bleibt der Code Teil derselben Ansicht, und die Übergabe der Werte kommt dazu. Sinken kann sie erst
mit dem Nachladen (Paket 29). Die Grenze von 135 KB ist nicht angehoben; Luft jetzt 1,1 KB (vorher 2,7).

## Nicht gebaut / offen

- **Nachladen der Fenster:** eigener Schritt in Paket 29 — jedes nachgeladene Fenster ist ein
  Baustein mehr (vier brächten 260 von 260).
- **Liste und „Neue Rechnung“** bleiben in `InvoicesView` (Vorgabe des Plans).

## Für das Zusammenführen

- Bis diese Commits auf `main` sind, kein zweiter PR an `InvoicesView.tsx`.
- Nach dem Zusammenführen die Messung der Rechnungsansicht neu lesen: jede Erweiterung an ihr
  braucht den Rest der Luft auf.

## Nachzug

- **Handbuch:** nichts, es ändert sich keine Bedienung.
- **Grenzen-Dokument:** nichts Neues.
- **Stand**, neuer Abschnitt:
  > **Paket 7: Fenster der Rechnungsansicht herausgelöst (L-12, erster Teil).** Mahnlauf und Mahnen,
  > Zahlungen, Buchhaltungs-Export und die Storno-Rückfragen stehen in eigenen Dateien
  > (`Mahnen.tsx`, `ZahlungFenster.tsx`, `BuchhaltungsExport.tsx`, `StornoFenster.tsx`); wörtlich
  > verschoben, `InvoicesView.test.tsx` unverändert grün. `InvoicesView.tsx` hat 5.811 statt 6.637
  > Zeilen. Die Messung der Ansicht steigt durch die Übergabe der Werte von 132,3 auf
  > 133,9 KB (Grenze 135, nicht angehoben). Das Nachladen folgt in Paket 29.
