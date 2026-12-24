# Paket 21 — Zeit und Personal: Umsetzung

Teil 1: E-F6, Z-6, Z-7 mit D4-C4, N-Z-3, N-Z-4, Grenzen 5 und 11, Z-8, Z-9.
Migrationen `20261228010000` bis `20261228049000`.

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| E-F6 | `alsEntwurf` füllt Eintritt und Saldo-Start nicht mehr mit „heute“; `alsAenderung` schreibt beide nur mit, wenn sie jemand geändert hat. Nicht Pflicht (E-B6). Ohne eigenen Eintritt zeigt das Feld weiter den Saldo-Start, er wird aber nicht mehr zur Angabe. Die Anlage schlägt weiter „heute“ vor | `BenutzerakteView.test.tsx` (mit dem alten Entwurf rot), `akten.spec.ts` (Altkonto, nur der Name geändert) |
