# Paket 29, Teil L-3 — Akten laden nur Rechnungsköpfe: Umsetzung

Gebaut am 25.12.2026 über dem Stand von Paket 18, weil es dieselben Dateien der Akten berührt.
Migration `20270301040000_rechnungen_des_kunden_zahl.sql`, keine Edge Function.

## Gebaut

- **Kunden- und Baustellenakte** holen Nummer, Beträge und Stand jeder Rechnung, nicht mehr Positionen, Abdeckung und
  Leistungsnachweis (`listInvoiceKoepfeForCustomer`, `listInvoiceKoepfeForProject`).
- **Das Rechnungsfenster in der Akte** holt die eine Rechnung beim Öffnen. Es hat vom ersten Bild an seine Höhe
  (gemessen bei 390, 834 und 1.440 px). Die Knöpfe stehen sofort; das PDF wartet, wenn nötig, auf den Beleg. Kommt er
  nicht, steht „Erneut versuchen“ im Fenster.
- **Ab 500 Rechnungen** nennt die Kundenakte die Gesamtzahl (`rechnungen_des_kunden_zahl`, mit den Rechten des
  Aufrufers: die Zahl zählt genau, was er lesen darf). Offene Rechnungen kamen schon vorher vollständig.

## Messung

500 Rechnungen des Messbestands, Größe der Antworten am örtlichen Stapel:

| | vorher | jetzt |
|---|---|---|
| Übertragen | 1.183 KB (Köpfe 908, Positionen 275) | 896 KB |
| Abfragen | Köpfe, danach Positionen und Abdeckung | Köpfe |

Der Messbestand hat nur zwei Positionen je Rechnung und keinen Leistungsnachweis, der Gewinn ist hier also klein. Mit
Nachweis war er schon gemessen: 300 Köpfe 1.005 KB mit, 454 KB ohne (`rechnungSpalten.ts`). Sicher weg ist der zweite
Weg zur Datenbank, auf den die Liste warten musste.

## Prüfungen und Gegenprobe

- Kunden- und Baustellenakte samt Wächtern: 249 grün. Am alten Fenster 3 rot, ohne die Zählung 1 rot.
- Datenbank: 136 grün, 1 übersprungen (die Erkundungsausgabe des
  Support-Wächters, die nur auf Wunsch läuft und nichts prüft).
