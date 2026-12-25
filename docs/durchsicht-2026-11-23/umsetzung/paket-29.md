# Paket 29 — Skalierung: Umsetzung

Z-16 mit Verdacht Z-8, N-L-3, P-3 (E-F18), G-15, Grenze 44, L-6. Migrationen `20270301010000` bis `20270301030000`.
L-3 und alles in den Akten, Angebote und Kunden macht Paket 18; Lager und Anforderungen Paket 16.
L-4 (Schritt 3) und L-12 sind nur gemessen. Von den gelisteten Punkten war keiner seit der Durchsicht schon gebaut;
von den Seiten in L-6 war „Mein Einsatzplan“ schon erledigt (P-2).

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| Z-16 | Der Resturlaub rechnet überall aus `listZaehlendeVacations`: jeder genehmigte und offene Antrag, geblättert, nur die gebrauchten Spalten. „Meine Anträge“ zeigt weiter die jüngsten | `VacationsView.test.tsx`, `modulUrlaub.test.ts` (600 Anträge): am alten Stand 2 rot, 2 grün |
| Verdacht Z-8 | Bestätigt und behoben: „Offene Anträge“ endete bei hundert, ohne Reihenfolge und ohne Hinweis. Jetzt alle, der früheste Urlaub zuerst | dieselben Dateien |
| N-L-3 | Zusammengetragen, was Streifen, Fenster, Tagesnachweis und Lohn-CSV lesen; die Monatsbuchungen der Mitarbeiterübersicht holen diese Spalten statt der ganzen Zeile | `monatsBuchungen.test.ts`: Lohn-Datei, CSV der Person, Baustellen-CSV und Nachweis Byte für Byte gleich; jedes Feld des Typs steht in genau einer von zwei Listen, ein neues Feld macht die Prüfung rot. Am alten Stand 1 rot, 4 grün |
| P-3 | `baustellen_ohne_einsatz_zeitraum`, `startseite_baustellen`, `startseite_budget`: Zahl über alle, dazu die ersten Zeilen; Suche in der Datenbank. Die Planung holt Namen nur für die Nummern, die sie zeigt | `grosseBetriebe.test.ts` mit 520 laufenden Baustellen; `WochenplanView` (520) am alten Stand rot; Startseite am alten Stand 23 rot, 129 grün |
| E-F18 | „Am Budgetlimit“ auf der Startseite zählt aktive und pausierte | `grosseBetriebe.test.ts`, `leitungBudget.test.ts` |
| G-15, Sätze | `20270301030000`: Änderungen der Kostensätze mit Tag. Jede Stunde kostet, was an ihrem Tag galt. „Gilt ab“ erscheint erst, wenn ein Satz geändert ist; „berichtigt den Satz …“ korrigiert statt zu ergänzen; Verlauf mit „Zurücknehmen“ | `nachkalkulation.test.ts`: 3 rot, 27 grün, „ein einziger Satz rechnet auf den Cent wie bisher“ auch am alten Stand grün; `SettingsView.test.tsx` 7 rot; Durchklick `kostensatzGueltigAb.spec.ts` |
| G-15, Liste | Die Nachkalkulation kennt alle Baustellen statt der jüngsten 300: 25 je Zug, Suche über alle | `NachkalkulationView.test.tsx` 3 rot |
| Grenze 44 | `20270301020000`: `zuletzt_angefordert` über alle eigenen Anforderungen, je Artikel die jüngste, die der gewählten Baustelle zuerst | `zuletztAngefordert.test.ts` vergleicht alte und neue Regel und prüft, dass nie Fremdes kommt; `OrderView.test.tsx` 2 rot, 4 grün |
| L-6 | Baustellenauswahl: die fünfzig wahrscheinlichsten (`baustellen_auswahl`: zugeteilt, zuletzt gebucht oder eingeteilt, neueste), der Rest über die Suche. Rechnungen: Kunden über die Verknüpfung, Baustellen nur für unverknüpfte. Je Seite siehe unten | `BaustellenSelect.test.tsx` 3 rot, 19 grün; `InvoicesView.test.tsx` 1 rot |

„Rot“ heißt: dieselbe Prüfung gegen den Quelltext vor diesem Paket, selbst gesehen.

## Funde der Gegenlesung

Alle zehn selbst nachvollzogen, keiner war falsch. Neun behoben, K8 ist eine benannte Grenze.

| Fund | Behoben | Prüfung |
|---|---|---|
| L1 | Die lesenden Abfragen `baustellen_auswahl`, `baustellen_ohne_einsatz_zeitraum`, `startseite_baustellen`, `zuletzt_angefordert` gehen als GET hinaus und werden bei kurzem Netzausfall wiederholt wie vorher die Listen. `startseite_budget` bleibt POST: die Stunden dafür kamen auch bisher per POST | `baustellenAbrufWiederholt.test.ts` |
| L2 | Rechnung per Mail findet den Kunden auch, wenn er nicht mit der Liste kam; dasselbe galt für die Mahnung per Mail | `InvoicesView.test.tsx`: 2 rot, 1 grün |
| K1, K3, K4 | Scheitert das Nachladen für eine andere Person, bleibt die brauchbare Liste stehen. „Zuletzt angefordert“ zeigt nach dem Wechsel nie die Artikel der vorigen Baustelle. „Keine Projektleitung“ steht nur da, wenn es feststeht, auch im Hinweis zur Eilzustellung | `BaustellenSelect`, `ZuletztAngefordertWechsel`, `OrderView` |
| K2 | „Nicht geladen“ sah aus wie „nie hinterlegt“. Die Felder sind jetzt gesperrt, bis die Sätze da sind; kommen sie nicht, steht „Erneut versuchen“ da, und Speichern schickt sie nicht mit | `SettingsView.test.tsx` |
| K5, K6 | „Noch einzuplanen“: Zahl und Namen der Hinweiszeile meinen dieselben Baustellen; beim Wechsel der Woche wartet das Raster nicht darauf, und die Ablage behält ihren Platz | `WochenplanView.test.tsx`: 2 rot, 1 grün |
| K7 | `20270301010000`: im Support-Einblick mit „mitarbeiten“ verriet die Reihenfolge, wo jemand gebucht hatte. Ohne eigenen Betrieb zählen Zeiten jetzt nie | `grosseBetriebe.test.ts`: vorher 1 rot, 11 grün; danach 8 Dateien, 175 grün, 1 übersprungen, `supportEinblickWaechter` dabei. Rechte nachgesehen: nur `authenticated` und `service_role` |

L1 und K1 bis K4 zusammen am Stand davor: 8 rot, 206 grün.

## Festgelegt

- **Z-16:** Gerechnet wird aus „genehmigt“ und „beantragt“; abgelehnte und zurückgezogene Anträge zählen nie und werden
  dafür nicht geholt.
- **G-15:** Die Änderungen liegen im bestehenden Feld der Kostensätze, keine neue Tabelle. Was heute eingetragen ist, gilt
  von Anfang an; es wird nichts umgeschrieben. Eine alte App, die die Änderungen nicht kennt, lässt sie beim Speichern
  stehen; unsinnige Tage weist die Datenbank ab; ändern und lesen darf nur, wer bisher die Kostensätze las
  (`einkaufGeschuetzt.test.ts`).
- **P-3:** Was „Noch einzuplanen“ heißt, ist unverändert (laufend, nicht pausiert, kein Einsatz im gezeigten Zeitraum).
  Zwanzig stehen da, „weitere anzeigen“ holt die nächsten, die Suche geht über alle. Die Baustellenliste zählt am
  Budgetlimit weiter nur aktive, die Startseite aktive und pausierte (E-F18).
- **L-6, Auswahl:** Bucht das Büro für jemand anderen, zählen dessen Baustellen. Pausierte stehen weiter getrennt, eine
  Baustelle aus dem Link ist immer dabei, fremde sind ohne Umweg wählbar.
- **Grenze 44:** Der Support-Einblick bekommt keine (es sind die Anforderungen einer Person), ebenso wenig sieht
  jemand die einer anderen.

## Unterwegs gefunden und behoben

- **„Zurücksetzen“ speicherte die Kostensätze**, obwohl darunter „noch nicht gespeichert“ stand: die Rückfrage lag im
  Formular, ihr Knopf schickte es mit ab. Beide Rückfragen stehen jetzt außerhalb (`SettingsView.test.tsx`, vorher rot).
- **Rechnungsliste:** Bei verknüpften Rechnungen kommt der Kunde jetzt über die Verknüpfung auf der Rechnung, nicht mehr über den
  heutigen Kunden der Baustelle. Wechselt eine Baustelle den Kunden, bleibt die alte Rechnung beim alten.

- **Kontoauszug (Verdacht G-3), beim Zusammenführen:** Die Mahnungen aller gemahnten Rechnungen kommen in einer Abfrage statt in
  einer je Rechnung (`listMahnungenZuRechnungen`); gerechnet wird wie vorher (`KontoauszugView.test.tsx`,
  `tests/supabase/mahnungen.test.ts` vergleicht mit der Abfrage je Rechnung).

## Gleich geblieben, je mit eigener Prüfung

Ein Betrieb mit einem einzigen Kostensatz rechnet auf den Cent wie bisher; Lohn-Datei, CSV und Stundennachweis Byte für
Byte; „Meine Anträge“ zeigt die jüngsten; jede wählbare Baustelle bleibt erreichbar (`BaustellenSelectGanz.test.tsx`);
„Zuletzt angefordert“ rechnet dieselbe Regel, über alle eigenen; Support-Einblick (nur lesen) sieht Auswahl, Planung und
Startseite des Betriebs wie bisher (`grosseBetriebe.test.ts`).

## Messwerte in der Datenbank

Bestand `ui-testbestand` (50 Personen, 6.000 Baustellen, davon 120 laufend, 60.000 Anforderungen, 24.000 Rechnungen,
81.600 Artikel), alte und neue Abfrage in derselben Sitzung, `explain (analyze, buffers)` unter den Rechten der
Geschäftsführung bzw. des Monteurs. Last des Rechners (4 Kerne) 11,5 bis 12,1. Puffer hängen nicht an der Last, die Zeiten schon.
Eine erste Messung um 17:54 UTC ist verworfen: da lief die Schnittstelle über (siehe unten).

| Abfrage | vorher | nachher |
|---|---|---|
| Baustellenauswahl, Geschäftsführung | 120 Zeilen, 592 Puffer, 2,0 ms | 50 Zeilen, 37 bis 403 Puffer, 2,4 bis 4,0 ms |
| „Noch einzuplanen“ | 80 Nummern (512 bis 703 Puffer, 3,3 bis 8,4 ms) und dazu alle laufenden Baustellen | ein Wert mit Zahl und 20 Baustellen, 28 bis 148 Puffer, 1,9 bis 3,5 ms |
| Startseite, „Am Budgetlimit“ | 90 Zeilen Stunden, 1.995 Puffer, 45 bis 49 ms, dazu alle laufenden Baustellen | ein Wert, 2.014 bis 2.524 Puffer, 46 bis 54 ms |
| Startseite, Baustellenzahlen | aus den geladenen Baustellen gerechnet | ein Wert, 26 bis 37 Puffer, 1,7 bis 2,4 ms |
| Zuletzt angefordert, Monteur | 100 ganze Anforderungen, 116 Puffer, 1,4 ms; die ältere Baustelle kam darin nicht vor | ein Wert über alle eigenen, 1.367 bis 1.391 Puffer, 3,4 ms; ältere Baustelle gefunden |
| Nachkalkulation, erste Seite | die jüngsten 300 Baustellen | 25 je Zustand und die Zahl über 6.000, 260 bis 329 Puffer, 27 bis 32 ms |

„Am Budgetlimit“ rechnet dieselben Stunden wie bisher und ist deshalb nicht schneller; es kommen nur keine Listen mehr zum Gerät.

## Nur gemessen, nichts gebaut

| Punkt | Ergebnis | Einschätzung |
|---|---|---|
| Verdacht M-2, `lager_liste` | 1.600 Lagerartikel: 3.227 Puffer, 31 bis 40 ms; 10.000 (in einer zurückgerollten Transaktion): 21.708 bis 21.771 Puffer, 86 bis 146 ms | wächst gleichmäßig mit den Artikeln, kein Knick; kein Handlungsbedarf |
| Verdacht M-1, Katalogimport | Eine offene Lagerseite fragt höchstens einmal je Sekunde. Bei tausend Fragen zu je 31 bis 40 ms sind das hochgerechnet 31 bis 40 s Rechenzeit in 17 Minuten; mit einem laufenden Import wurde nicht gemessen | rund 3 bis 4 % eines Kerns je offener Seite; kein Handlungsbedarf |
| Verdacht G-3, Kontoauszug | Eine Abfrage je gemahnter offener Rechnung des Betriebs, alle gleichzeitig: im Messbestand 66 | beim Zusammenführen behoben, siehe unten |
| Verdacht L-4, Index | `ausgegebenes_material` liest alle 60.000 Anforderungen des Betriebs: 11.418 bis 14.412 Puffer, 71 bis 84 ms. Mit einem Index auf den Ausdruck 1.017 bis 1.081 Puffer, 22 bis 28 ms (nur in einer zurückgerollten Transaktion) | bestätigt, aber klein: einmal je geöffneter Rechnung |
| L-4, Schritt 3 (Kleinstdateien unter 4 KB zusammenlegen) | 185 statt 257 Bausteine und 288,4 KB vor dem ersten Bild, aber neun Bausteine binden den Einstieg ein und drei Ansichten liegen mit 147,9, 142,3 und 141,9 KB über 135 KB; der Bau bricht ab | so nicht gangbar |

## Leistung je Seite (L-6, Budget B3: höchstens 50 Zeilen je Anfrage)

Messbestand `ui-testbestand`, gebaute Fassungen vorher (`2542f5e`) und nachher (`d127d6a`), je Seite drei Durchgänge
abwechselnd, Last 4 bis 10. Zeilen und Daten waren in allen Durchgängen bis auf die genannten Spannen gleich, sie hängen nicht an der Last.

| Seite | Größte Anfrage, Zeilen | Daten, KB | Anfragen |
|---|---|---|---|
| Startseite, Geschäftsführung | 120 → 80 | 43,4 → 31,0 | 53 → 54 |
| Planung, Tag | 120 → 51 | 25,4 → 13,5 | 24 → 23 |
| Planung, Woche | 120 → 51 | 21,7 → 10,7 | 21 → 21 bis 22 |
| Nachkalkulation | 300 → 50 | 35,2 → 11,9 bis 12,0 | 12 → 12 |
| Material anfordern, Büro | 120 → 50 | 31,8 → 14,2 bis 14,3 | 26 → 26 bis 27 |
| Material anfordern, Monteur | 120 → 100 | 44,1 → 26,9 | 26 → 28 |
| Rechnungen | 214 → 198 | 147,2 → 113,5 bis 114,2 | 27 → 23 bis 24 |
| Startseite, Monteur | 134 → 126 | 13,7 → 11,8 | 28 → 28 |
| Urlaub, Monteur | 134 → 126 | 11,0 bis 11,1 → 11,9 | 18 → 19 |

„50“ heißt: keine Anfrage über 50; die 51 in der Planung sind die Konten der Belegschaft. Beim Urlaub kommt ein Teil mehr: die Liste zeigt die jüngsten, gerechnet wird aus allen.

**Zeit:** kein belegbarer Unterschied. „Bereit“ schwankt mit der Last stärker als zwischen den Fassungen, etwa Startseite 8,3 bis
9,2 s vorher und 6,6 bis 12,1 s nachher, Rechnungen 4,8 bis 5,2 s und 4,6 bis 5,4 s. Nur bei „Planung, Tag“ (4,2 bis 5,5 s
auf 3,8 bis 4,2 s) lagen alle Werte nachher unter denen vorher.

**Endstand nachgemessen** (zwei Durchgänge abwechselnd, Last 6 bis 9; der Bestand war inzwischen auf beiden Seiten rund 3 KB
größer): Startseite 46,6 → 34,0 KB, Planung Woche 24,9 → 13,9 KB, Rechnungen 150,4 → 117,4 KB, Material anfordern 35,1 → 17,4 KB.
Auf der Startseite fiel dabei die letzte unnötige Liste weg: „Ohne Einsatz in den nächsten 14 Tagen“ holt nur noch die Zahl
und die drei gezeigten Baustellen statt 80 Nummern (`leitungEinsatzlage.test.ts` 3 rot, 7 grün;
`baustellenOhneEinsatz.test.ts` gegen die Datenbank). „Bereit“: Startseite 7,0 bis 8,1 s vorher, 7,7 bis 7,9 s nachher.

**Was über 50 Zeilen bleibt, und warum**

| Anfrage | Grund |
|---|---|
| Eigene Urlaubsanträge (126) | fachlich: Übertrag und Verjährung brauchen jeden zählenden Antrag seit Beginn |
| Offene Rechnungen (198, nur Köpfe) | fachlich: Mahnlauf und offene Summe gehen über alle offenen |
| Unverrechnete Stunden (55) | fachlich: eine Zeile je Baustelle, die Summe geht über alle |
| Belegschaft (51 Konten) | fachlich: Planung und Namen brauchen alle Personen |
| Anforderungen auf der Startseite (80), eigene Anforderungen des Monteurs (100) | liegt bei Paket 16 |
| Kunden (200), Angebote (200) | liegt bei Paket 18 |

## Leistungsbudget

Vor dem ersten Bild 287,3 → 288,8 KB (Grenze 290), Bausteine 258 → 257 (Grenze 260), Einstieg fest eingebunden 0.
Startseite 133,6 → 134,4 KB (Grenze 135), Rechnungen 128,4 → 129,2 KB, Baustellenakte 118,5 → 119 KB. Drei
Kleinstdateien der Listen liegen jetzt in einer (`vite.config.ts`, `bausteinSchnitt.test.ts`). Grenzen nicht angefasst.
Die Startseite hat nur noch 0,6 KB Luft: das nächste Paket dort muss etwas auslagern.

**Beim Zusammenführen zu entscheiden:** 1,2 der 1,5 KB vor dem ersten Bild sind `useQueries` aus der Abfragebibliothek; nur die
Nachkalkulation braucht es. Rollup zieht es in den Baustein `react`, den jeder Start lädt. Ein eigener Baustein hilft, gemessen
287,7 KB und 258 Bausteine. Gebaut ist das nicht, weil keine neuen nachgeladenen Bausteine entstehen sollten. So geht es: Commit `9cebc01`
wieder anwenden (der Aufruf steht dann in der Nachkalkulation statt in `zwischenspeicher.ts`) und in seiner Regel in `bausteinSchnitt` statt
`undefined` den Namen `'mehrereAbfragen'` zurückgeben, in der Prüfung dazu ebenso. Nur die Regel zu setzen genügt nicht.
Der Bau von Paket 16 meldete am 25.12. bereits 290 KB; zusammen liegt es ohne weitere Maßnahme voraussichtlich über der Grenze.

## Benannte Grenzen

- **K8, alte App-Fassung neben neuem Schema:** Ein Gerät, das noch nicht neu geladen hat, liest und schreibt nur den Kostensatz
  „von Anfang an“. Die Änderungen mit Tag bleiben dabei erhalten. Grund: liegt am Gerät, bis es neu lädt.
- **„Zuletzt angefordert“ nur für Katalogartikel.** Grund fachlich: eine frei getippte Anforderung hat keinen Artikel, den die
  Liste wiederfände. Die Begrenzung auf hundert Anforderungen entfällt.
- **Baustellenauswahl: fünfzig vorne, der Rest über die Suche.** Grund fachlich: die Liste ist nach Wahrscheinlichkeit
  geordnet, jede Baustelle bleibt erreichbar.

## Prüfungen

| Lauf | Ergebnis |
|---|---|
| Typen (`tsc --noEmit`), Lint ganz | ohne Fehler |
| Alle `tests/unit`, dazu Nachkalkulation, Startseite und Rechnungen | 408 Dateien: 6.600 grün, 2 rot (siehe unten) |
| Komponentenprüfungen des Bereichs | 43 Dateien, 1.949 grün |
| Datenbankprüfungen des Bereichs | 8 Dateien, 175 grün, 1 übersprungen; dazu 3 Dateien, 34 grün |
| Vorschau (`tests/links`, Chromium) | 139 grün |
| Durchklick am echten Stapel (Chromium) | 36 grün |
| Bau mit Zugangsadresse | grün, 288,8 KB und 257 Bausteine |

Der Lauf der Modulprüfungen enthielt noch einen Versuch am Startbaustein, der danach zurückgenommen wurde. Die drei Dateien, die er
berührt, liefen am Endstand nochmals (77 grün), Typen ebenso.

Rot, aber nicht aus diesem Paket: `bedienregeln.test.ts` („kein Neu-Formular als Blatt offen …“, `TimeView.tsx`) und
`planlinieStil.test.ts` („abschnitt-linie“ in `AssignmentsView`). Beide sind auch am Stand vor Paket 29 rot, selbst gesehen.
Nicht gelaufen: der volle Lauf aller Komponenten-, Datenbank- und Browserprüfungen; WebKit.

## Text für das Stand-Dokument

> **Durchsicht 23.11.2026, Paket 29: Skalierung (25.12.2026)**
>
> Einzelheiten, Prüfungen und Gegenproben: `durchsicht-2026-11-23/umsetzung/paket-29.md`. Migrationen `20270301010000` bis
> `20270301030000`.
>
> | Punkt | Gebaut |
> |---|---|
> | Z-16, Z-8 | Resturlaub aus allen Anträgen; „Offene Anträge“ ohne Ende bei hundert |
> | N-L-3 | Monatsbuchungen holen nur die gelesenen Spalten; Nachweis und Lohn-Datei Byte für Byte gleich |
> | P-3, E-F18 | Planung und Startseite zählen alle laufenden Baustellen; „am Budgetlimit“ zählt aktive und pausierte |
> | G-15 | Kostensätze „gilt ab“ mit Verlauf; die Nachkalkulation kennt jede Baustelle |
> | Grenze 44 | „Zuletzt angefordert“ über alle eigenen Anforderungen |
> | L-6 | Baustellenauswahl nach Wahrscheinlichkeit, Startseite, Planung, Material und Rechnungen ohne lange Listen |
>
> **Benannte Grenzen:** `grenzen-durchsicht-2026-10-24.md`, „Neu mit Paket 29“ (alte App-Fassung kennt nur den Satz von Anfang an).

## Texte für das Grenzen-Dokument

- „Zuletzt angefordert nur Katalogartikel aus den letzten hundert eigenen Anforderungen“ (E89) wird zu: „**Zuletzt angefordert
  nur Katalogartikel** (E89). Grund fachlich: eine frei getippte Anforderung hat keinen Artikel, den die Liste wiederfände.
  Die Grenze von hundert Anforderungen ist mit Paket 29 entfallen.“
- Grenze 44 und Grenze 25 (500 laufende Baustellen) sind erledigt.
- Grenze 56: die Baustellenauswahl zeigt fünfzig, nach Wahrscheinlichkeit geordnet; der Rest über die Suche.
- Neu mit Paket 29: K8 im Wortlaut von oben.

## Aufgefallen, nicht gebaut

- **L-4, Schritt 3 ist nicht gangbar:** siehe Tabelle „Nur gemessen“. L-12 ist deshalb nicht angefasst.
- **`ausgegebenes_material`** würde mit einem Index auf den Ausdruck rund ein Drittel der Zeit brauchen (Tabelle oben). Nicht
  gebaut: selbst bei 60.000 Anforderungen sind es rund 50 ms je geöffneter Rechnung, der Index kostete bei jeder Buchung.
- **Startseite „am Budgetlimit“** zählt pausierte mit, die Liste dahinter nur aktive. Das folgt aus E-F18, die Zahlen können also
  voneinander abweichen.
- `plattform_betriebe` steht in `funktionsgrenzen.test.ts` als Grenze für Paket 29, war aber nicht im Auftrag. `listAnpassungen` (1.000) und
  `listUrlaubHinweise` (5.000) haben weiter feste Grenzen.
- Das Skript für den Messbestand legt rund 25.000 Push-Meldungen in die Warteschlange. Von 17:54 bis 18:08 UTC lief dadurch
  die örtliche Schnittstelle über. Die Einträge sind entfernt, die Messungen aus dieser Zeit wiederholt.
- **Der Messbestand `ui-testbestand` steht noch** im örtlichen Stapel (6.000 Baustellen, 105.882 Zeitbuchungen, 60.000
  Anforderungen, 24.000 Rechnungen, 81.600 Artikel).
- `baustellen_auswahl` rechnete zuerst mit dem Tag der Datenbank statt mit dem Wiener Tag; berichtigt (`wienerTag`).


