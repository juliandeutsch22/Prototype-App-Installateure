# Paket 21 — Zeit und Personal: Umsetzung

Teil 1: E-F6, Z-6, Z-7 mit D4-C4, N-Z-3, N-Z-4, Grenzen 5 und 11, Z-8, Z-9.
Migrationen `20261228010000` bis `20261228049000`.

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| E-F6 | `alsEntwurf` füllt Eintritt und Saldo-Start nicht mehr mit „heute“; `alsAenderung` schreibt beide nur mit, wenn sie jemand geändert hat. Nicht Pflicht (E-B6). Ohne eigenen Eintritt zeigt das Feld weiter den Saldo-Start, er wird aber nicht mehr zur Angabe. Die Anlage schlägt weiter „heute“ vor | `BenutzerakteView.test.tsx` (mit dem alten Entwurf rot), `akten.spec.ts` (Altkonto, nur der Name geändert) |
| Z-6 | `20261228010000`: der Korrekturantrag kennt „ändern“, „nachtragen“ und „löschen“. Die Maske der Zeiterfassung wird im abgeschlossenen Monat zum Nachtrag, mit allem schon Eingetippten; „Korrektur anfragen“ bietet das Löschen. Das Büro bucht den Nachtrag mit derselben Maske auf die Person oder löscht. Die sechs Wächter an `time_entries` stehen ausdrücklich in `app.zeit_korrektur_grenzen` und `app.zeit_loeschung_umsetzen` | `monatsabschluss.test.ts`, je Grenze eine Prüfung: ohne die Migration 32 rot, mit geleerter `zeit_korrektur_grenzen` 16 rot. `TimeFormNachtrag.test.tsx`, `Zeitkorrekturen.test.tsx`: mit der alten Oberfläche 7 rot |

Zu Z-6: der Jugendschutz-Wächter kann über den Antrag nicht greifen, weil nur das Büro entscheidet und
er nur die Person selbst sperrt; geprüft ist deshalb, dass die Jugendliche beantragt, aber nicht umsetzt.
