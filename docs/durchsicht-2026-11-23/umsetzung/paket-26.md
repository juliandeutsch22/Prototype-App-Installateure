# Paket 26 — Plattform, Datenschutz, Härtung: Umsetzung

Punkte: S-3, S-4, S-7, S-8, S-11, S-12, N-S-3, N-S-4, N-S-5, E-S, Grenzen 47 und 51.
Migrationen `20261225010000` bis `20261225080000`.

## Gebaut

| Punkt | Wie | Prüfung und Gegenprobe |
|---|---|---|
| S-3 | `betrieb_zustand.konten_offen` hält die Kennungen, bis jedes Konto weg ist; ein zweiter Aufruf von `betrieb-loeschen` setzt dort fort; 404 zählt als erledigt. Knopf „Entfernen fortsetzen“ unter „Gelöschte Betriebe“ | `betriebeDeaktivierenLoeschen.test.ts`, `PlattformLot.test.tsx` |
| S-4 | Auslöser auf den Notzugang ruft `push-melden`; Zeile auf der Startseite der Leitung mit Grund, Frist und Zugriffen; „Zur Kenntnis genommen“ im Supportzugang. Die Meldung nennt keinen Grund (E-F17). Die Zeile lässt sich nicht ausblenden | `notzugangMelden.test.ts`; ohne den Auslöser geht nichts hinaus |
| S-7, N-S-3 | `app.foto_schreibbar`: Ersteller oder Leitung; nach der Unterschrift nur noch ein Foto, das der Schein selbst verzeichnet (es kann aus dem Funkloch nach der Unterschrift ankommen) | `scheinFotosErsteller.test.ts`: Kollege überschreibt Foto im fremden Entwurf — vorher angenommen, jetzt abgewiesen |
| S-8 | `mitarbeiter-anlegen` gibt mit „vergeben“ einen freien Benutzernamen mit; der Knopf füllt nur vor | `benutzername.test.ts`, `UserMgmtView.test.tsx`; ohne Knopf bzw. ohne Prüfung auf „frei“ rot |
| S-11 | `scripts/inhaltsregel.mjs` erzeugt aus `firebase.json` die ausgelieferte Fassung; dieselbe Funktion nimmt `vite preview`. Ein Schritt nach dem Deploy vergleicht die Kopfzeile der Seite | `sicherheitsKopfzeilen.test.ts` prüft die erzeugte Datei; die weite Regel an der Seite macht den Schritt rot |
| S-12 | `person_loeschen` als Ganzes neu; der Wächter `ZUORDNUNG` hält jeden Schlüssel der Datenauskunft gegen den Bericht | `personLoeschen.test.ts` |
| N-S-4 | `app.hat_rolle` gibt nie NULL (Wurzel statt sechs Einzelstellen); `adminrolle_geschuetzt` lässt den Support die Rolle Administrator nicht vergeben oder entziehen; die Oberfläche bietet sie ihm nicht an, ebenso „Benutzer anlegen“ | `supportArbeitetMit.test.ts`: vorher gingen alle drei Änderungen durch; `BenutzerakteView.test.tsx`, `UserMgmtView.test.tsx` |
| N-S-5 | 30 je Person und Stunde, 100 je Betrieb und Stunde, 400 je Betrieb und Tag, hinter einer Sperre je Betrieb; Versuche werden stündlich geräumt, stehen in der Datenauskunft und gehen mit der Löschung | `uidViesUndKalender.test.ts` |
| E-S | Schreibregeln der Scheine und Rechnungen ohne den Zweig des Supports; die Texte nennen, was nicht geht | `supportArbeitetMit.test.ts` |
| 47, 51 | `inactivity_timeout = "720h"` in `config.toml`; Bitten um ein neues Passwort: 200 je Betrieb und Stunde, 5.000 gesamt | `anmeldeEinstellungen.test.ts`, `passwortHilfe.test.ts` |

## Verdachtsfälle vor dem Paket

- **S-1 (viele Konten, Zeitgrenze):** nicht mehr gefährlich — bricht der Aufruf ab, setzt der nächste
  fort (S-3).
- **S-5 (Rücksetzlink gilt einmal):** Grenze, liegt beim Anmeldedienst; „Passwort vergessen“ hilft.
- **S-7 (Schlüssel des Altsystems in der Doku):** ein Web-Schlüssel von Firebase ist öffentlich gedacht.
  Ob das alte Projekt noch erreichbar ist, sieht nur der Betreiber.
- **S-8 (Bitte als Vorwand):** die Akte sagt neben der Bitte „das Passwort persönlich weitergeben“.

## Benannte Grenzen

In `docs/grenzen-durchsicht-2026-10-24.md`, „Neu mit Paket 26“, je mit Grund.

## Nach der unabhängigen Prüfung behoben

| Fund | Behebung | Prüfung und Gegenprobe |
|---|---|---|
| Eine gelungene UID-Prüfung zählte doppelt; an der Grenze ging das fertige Ergebnis verloren | `app.uid_pruefung_bedingungen` prüft ohne zu zählen; gezählt wird nur vor der Abfrage | `uidViesUndKalender.test.ts`; mit dem alten Aufruf rot |
| Der Löschbericht nannte Entwürfe „Handwerksscheine mit Unterschrift“, samt Frist | eigene Zeile ohne Frist, mit Grund | `personLoeschen.test.ts` |
| Ein Notzugang hinter den 50 jüngsten Freigaben ließ sich nicht abhaken | `freigaben` lädt offene Notzugänge immer mit | `notzugangMelden.test.ts`; mit der Grenze allein rot |
| Foto-Nachzügler nach der Unterschrift: „nicht übernommen“, obwohl nichts fehlt | der Sender sieht nach (`fotoErledigt`): schon da oder vorher herausgenommen | `scheinSender.test.ts`, `scheinFotosErsteller.test.ts` |
| Handbuch, Hilfetext und Kommentar in `config.toml` sagten mehr, als gilt | berichtigt | — |

## Aus der CI des Pakets behoben

| Fund | Behebung | Prüfung und Gegenprobe |
|---|---|---|
| „Neue Nachricht“, Person gewählt, gleich getippt: das Feld blieb leer (WebKit, Tablet). Das Blatt gab den Fokus erst nach seiner Schließbewegung an den Knopf zurück | zurückgegeben wird der Fokus nur, wenn ihn inzwischen niemand anderer hat (`fokusFalle.ts`) | `Fokusfalle.test.tsx`; ohne die Frage rot. Im Browser gemessen: vorher sprang er nach 24 ms weg, jetzt bleibt er |
| „Ziehen zum Aktualisieren“ baute ein offenes Gespräch neu auf; ein halb getippter Text war weg | das Gespräch zieht still nach (`NachrichtenView.tsx`); kam der Verlauf erst dabei, stimmt auch der Anschluss an die älteren Nachrichten (`Gespraech.tsx`) | `Nachrichten.test.tsx`, je mit dem alten Stand rot |
| Linkprüfung zwischen Mitternacht und ein Uhr rot (25.12.2026): die Beispieldaten nahmen „heute“ nach Weltzeit, die App nach Wiener Zeit; dazu rechnete ein Fall nicht mit dem Feiertagsnamen im Seitenkopf | `HEUTE` nach der Uhr der App (`tools/vorschau/daten.ts`); fester Werktag und ein eigener Fall für den Feiertag (`start.spec.ts`) | in der CI und örtlich zur selben Stunde rot, danach grün; die App selbst war richtig |
| Vier Fälle in `bewegungen.spec.ts` nahmen das Endbild nach fester Zeit (200 bis 300 ms); unter Last lief die Bewegung da noch | gemessen wird, bis keine Bewegung mehr läuft, höchstens 5 s | unter Last rot, danach grün; bleibt das Abbild stehen, weiter rot |
| `planungAblage.spec.ts` maß, bevor das Raster stand | wartet, bis die Spalten stimmen | ohne den Beobachter der App bleibt sie rot |

**Noch offen:** Einmal örtlich (WebKit, 24.12.2026) blieb das Feld im laufenden Gespräch leer, obwohl es den
Fokus hatte. In über 300 weiteren Sendungen kam das nicht wieder, der Grund ist nicht gefunden. Der Browserweg
`nachrichten.spec.ts` schreibt deshalb mit, was mit dem Feld geschieht, und nennt es, falls er daran scheitert.
