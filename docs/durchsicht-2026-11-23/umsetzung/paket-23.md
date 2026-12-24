# Paket 23 — Planung: aktuell, vollständig: Umsetzung

Punkte: Verdacht L-1, L-7, N-M-3, P-4, P-6, P-7, P-8, P-9, D4-C1 (a) und (b), N-P-5, Grenzen 20, 21, 23, 24.
Migrationen `20261226010000` bis `20261226031000`.

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| L-1 (Verdacht) | bestätigt und behoben: je Live-Liste läuft immer nur ein Abgleich, gepufferte Meldungen bleiben nicht liegen | zwei überlappende Abgleiche; mit dem alten Kern rot |
| L-7, N-M-3 | `schreibt.ts` nennt je Funktion die Live-Tabellen, die sie beschreibt; nach geglücktem Aufruf gleicht die Liste ab, auch die direkten Kanäle hören darauf | `tests/supabase/schreibt.test.ts` hält den Eintrag gegen Rümpfe und Auslöser der Datenbank; ohne Eintrag rot |
| P-4, Grenze 24 | Abwesenheiten, Termine, Betriebsurlaub, Baustellen und Belegschaft fragen neu: bei „Jetzt aktualisieren“, bei der Rückkehr, beim Öffnen des Einsatzfensters, alle fünf Minuten. Gemerkt wird nur ein vollständiger Stand. Nach dem Speichern wird der Tag noch einmal gefragt | `WochenplanView.test.tsx`, `EinsatzFormularLive.test.tsx`: Eingaben überstehen das Nachsehen |
| P-6 | Hinweis beim Genehmigen und Erfassen nennt auch Termine; „Eingeteilte fehlen“ zählt Termine mit; das Terminformular sagt, wer fehlt. Stundenweise nur bei Überschneidung | `EingeteiltHinweis.test.tsx`, `TermineKarte.test.tsx`, `leitungEinsatzlage.test.ts` |
| P-7, Grenzen 20, 21 | `app.naechster_arbeitstag` nach der Arbeitszeit zum Datum; Meldung bis dorthin, mit Wochentag. Das Ereignis wurde nur ergänzt | `einsatzMeldungArbeitstag.test.ts`; ohne die Migrationen 10 rot |
| P-8 (Maßnahmen aus K-6) | die eigenen Einsätze von heute und vom nächsten Arbeitstag liegen je Konto und Betrieb am Gerät, nur mit den Feldern aus K-6 (dazu Kundenkennung, Uhrzeit, Helfer, Ladezeitpunkt); „Heute“, „Mein Einsatzplan“ und der Schein zeigen sie nur bei fehlendem Netz und mit ihrem Stand. Weg beim Abmelden, Kontowechsel, Ende der Rolle Monteur; Älteres beim Start | `einsatzVorrat.test.ts`, `AuthEinsatzVorrat.test.tsx`, `SitzungOhneNetz.test.tsx`, Browserweg `einsatzOhneNetz.spec.ts`; 20 Gegenproben |
| P-9 | `scheine_ohne_buchung` prüft alle unterschriebenen Scheine; „Heute“ führt auf die gefilterte Liste | `scheineOhneBuchung.test.ts` (31), Browserweg `scheineOhneBuchung.spec.ts` |
| D4-C1 (a) | „Krank melden …“ am Einsatz und „Krankmeldung erfassen“ im ⋯ führen mit Person und Tag auf die Urlaubsseite; wer darf, entscheidet weiter diese | `WochenplanView.test.tsx`, `VacationsView.test.tsx` |
| D4-C1 (b) | „Ersetzen“ über `einsatz_umplanen`, auf Wunsch auch an den weiteren Fehltagen. Bleibt der Tag, geht es auch am Feiertag, im Betriebsurlaub nur mit Ausgenommenen | `WochenplanView.test.tsx`, `AssignmentsView.test.tsx`, `einsatzUmplanen.test.ts` |
| N-P-5 | Formular und Meldung nach dem Kopieren nennen eine abgeschlossene Baustelle; der Einsatz bleibt möglich | `AssignmentsView.test.tsx`, `WochenplanView.test.tsx` |
| Grenze 23 | Folgetage bis 366 Tage: die Abwesenheiten kommen einmal aus `app.abwesenheiten` | `einsatzFolgetage.test.ts`: ein ganzes Jahr, Urlaub im neunten Monat wird gesehen |

D4-C1 (c), „Material zugeklappt“ versteckt „fehlt“ nicht, gehört zu Paket 17.

## Auf dem Weg behoben

- **Kundenname in der Meldung trotz ausgeschalteter Einstellung (K-6):** beim Termin stand der Kunde als
  Ort. Der Ort kommt jetzt aus der Anschrift, ohne Straße.
- **„Rückgängig“, das nicht ging:** nach dem Umplanen weg von einer abwesenden Person endete der Knopf in
  einer Fehlermeldung. Er steht nur noch, wo es ein Zurück gibt.
- **Vormerken bei langen Zeiträumen:** die Meldung rechnete je Einsatz den nächsten Arbeitstag aus. Für
  vier Personen über ein Jahr (1.008 Einsätze) sank das Speichern von 3,3 auf 1,5 Sekunden; nach acht
  Sekunden bricht die Datenbank ab.
- **Anmeldemaske nach einer Stunde ohne Netz:** das Zugangstoken war abgelaufen und ohne Netz nicht zu
  erneuern, also galt niemand als angemeldet. Die abgelegte Sitzung gilt jetzt weiter, bis der Server
  wieder antwortet; er entscheidet dann wie bisher.

## Benannte Grenzen

In `docs/grenzen-durchsicht-2026-10-24.md`, „Neu mit Paket 23“, je mit Grund.
