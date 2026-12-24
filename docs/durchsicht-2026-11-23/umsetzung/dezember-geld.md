# Dezember 2026 — Geld und Belege: Umsetzung

Quelle: Prüfung Geld (G1–G6, V1–V3) und der Hinweistext zur schon verrechneten Pauschale. Belege,
Nummern, Beträge, PDF und Exportdateien sind unverändert; bestehende Daten schreibt keine Migration
um. Nichts unter `shared/`, keine Edge Function.

## Übersicht

| Punkt | Nachgestellt | Ergebnis |
|---|---|---|
| G1 Zahlung doppelt nach verlorener Antwort | ja, Datenbank und Ansicht | behoben |
| G2 Per Mail geht nicht das gespeicherte Angebot hinaus | ja, Ansicht | behoben |
| G3 Entwurf: der Letzte überschreibt still | ja, Datenbank und Ansicht | behoben |
| G4 Schlussrechnung zieht eine gleichzeitig stornierte Anzahlung ab | ja, Datenbank | behoben |
| G5 Skonto bleibt nach einer Rücklastschrift | ja | **nicht gebucht**, Frage an die Steuerberatung; das Fenster nennt den Skonto |
| G6 Rest einer teilweise zugeordneten Bankbewegung verschwindet | ja, Datenbank und Ansicht | behoben |
| V1 Umbuchung doppelt nach verlorener Antwort | ja — bestätigt | behoben |
| V2 „Davon Haftrücklass“ bleibt beim Stand vom Öffnen | ja — bestätigt | behoben |
| V3 Forderung ausbuchen | — | **nicht gebaut**, Frage an Steuerberatung und Kanzlei |
| Hinweis „eigene Rechnung nach Vereinbarung“ | ja | berichtigt |

## Was jetzt gilt

- **G1, V1:** Jede Eingabe im Zahlungsfenster trägt Kennungen vom Gerät. Ein zweiter Versuch schickt
  dieselben; ist der erste doch angekommen, wird nichts noch einmal gebucht. Hat sich inzwischen der
  Betrag geändert, sagt das Fenster, was schon steht, und erst der nächste Klick bucht neu. Eine
  zweite echte Zahlung gleicher Höhe am selben Tag geht weiter: verglichen wird die Kennung, nie
  Betrag und Datum. Zahlungen kommen ohne Datenbankänderung aus (die Kennung ist der Schlüssel der
  Zeile), die Umbuchung nutzt die vorhandene Spalte `umbuchung`.
- **G2:** Vor dem Senden lädt das Mailfenster das Angebot neu. Gleicher Inhalt: das PDF entsteht aus
  dem Gespeicherten. Anderer Inhalt oder Stand: es geht nichts hinaus, Betreff und Text füllen sich
  neu, darüber steht der Grund, der nächste Klick sendet. Nach dem Annahme-Link lädt die Seite das
  Angebot, bevor das Mailfenster aufgeht (der Link setzt Datum und Bindefrist).
- **G3:** Das Formular schickt den Stand mit, auf dem es beruht. Ist er überholt, fragt es:
  „Übernehmen“ holt das Gespeicherte, „Meine Eingabe behalten“ lässt alles stehen und speichert erst
  auf den nächsten Klick — derselbe Ablauf wie beim Einsatz.
- **G4:** Der Storno nimmt dieselbe Sperre je Baustelle wie das Anlegen einer Schlussrechnung. Wer
  zuerst kommt, gilt; der andere bekommt die vorhandene Meldung. `rechnung_ausstellen` nimmt die
  Sperre vor dem Nummernzähler: ohne das sperren einander „Stornieren und neu ausstellen“ und eine
  neue Rechnung derselben Baustelle aus (im Test gezeigt, siehe unten).
- **G6:** Beim neuen Einlesen steht an der Bewegung „Verbucht sind € 600,00; € 400,00 sind keiner
  Rechnung zugeordnet — bei Bedarf an der Rechnung von Hand erfassen.“ Steht am selben Tag schon ein
  Eingang über genau den Rest, bleibt es bei „schon verbucht“. Der Rest wird aus den vorhandenen
  Buchungen gerechnet, gespeichert wird nichts dazu.
- **V2:** Der offene Rücklass rechnet aus denselben Eingängen wie „Offen“ darüber.
- **Hinweis:** nennt die zwei Wege, die es gibt: Baustelle in der Akte auf „Regie“, oder die
  Rechnung stornieren und neu ausstellen — wie die Meldung der Datenbank.

## G5: warum nichts gebucht wird

Der Skonto ist ein eigener Eintrag mit eigenem Monat im BMD-Stapel; seine Minderung der Umsatzsteuer
ist dort schon gebucht. Bucht die Bank die Zahlung zurück, gibt es zwei Wege mit verschiedenem
Ergebnis: den Eintrag löschen ändert einen womöglich schon übergebenen Monat, eine Gegenbuchung
gehört in den Monat der Rücklastschrift. Die Datenbank nimmt heute keinen negativen Skonto
(`app.skonto_passt`), der Export rechnet mit Beträgen ohne Vorzeichen. Ab wann der Kunde den Skonto
verliert, ist zusätzlich eine Frage der Vereinbarung.

Gebaut ist nur der Satz „Der Skonto von € 24,00 bleibt abgezogen, bis sein Eintrag unten gelöscht
wird.“ Er steht da, während eine Rücklastschrift eingetragen wird, und danach, solange etwas offen ist.

**Fragen an die Steuerberatung**

1. Wird der Skonto nach einer Rücklastschrift durch Löschen seines Eintrags zurückgenommen oder durch
   eine Gegenbuchung im Monat der Rücklastschrift (Berichtigung nach § 16 UStG)?
2. Bleibt der Skonto, wenn der Kunde innerhalb der Frist noch einmal zahlt?
3. V3: Wie und mit welchem Beleg wird eine uneinbringliche Forderung ausgebucht, und ab wann darf die
   Umsatzsteuer berichtigt werden? Die Kanzlei: was heißt das für Mahnung und Verzugszinsen?

## Migrationen

| Datei | Inhalt | Alte App |
|---|---|---|
| `20261224017000_guthaben_umbuchen_versuch.sql` | `guthaben_umbuchen` mit `p_versuch` | Vorgabewert, läuft wie bisher |
| `20261224017500_kontoauszug_rest.sql` | `kontoauszug_schon_verbucht` liefert zusätzlich `rest` | liest die Spalte nicht |
| `20261224018000_storno_sperrt_baustelle.sql` | Sperre in `rechnung_stornieren` (Neufassung) und `rechnung_ausstellen` (Ersatz einer Stelle im laufenden Text) | Signaturen und Meldungen gleich |
| `20261224019000_angebot_stand.sql` | `angebot_speichern` mit `p_stand` | Vorgabewert, läuft wie bisher |

Je Funktion eine Fassung; die alte ohne den neuen Parameter fällt weg, damit PostgREST den Aufruf
zuordnen kann. Keine neue Tabelle oder Spalte, daher nichts für Datenauskunft und Löschung.
**Reihenfolge der Auslieferung:** erst die Migrationen, dann die App — die neue App schickt
`p_versuch` bei jeder Umbuchung und `p_stand` bei jedem geänderten Entwurf mit.

## Prüfungen

| Punkt | Test | Alter Stand | Neuer Stand |
|---|---|---|---|
| G1 | `supabase/zahlungen`, `InvoicesView` „G1:“ | rot (doppelt gebucht) | grün |
| V1 | `supabase/guthabenUmbuchen`, `InvoicesView` „V1:“ | rot | grün |
| V2 | `InvoicesView` „V2:“ | rot (blieb bei € 60,00) | grün |
| G2 | `AngebotView` „G2:“ | rot | grün |
| G3 | `supabase/angebotStand`, `QuotesView` „G3:“ | rot | grün |
| G4 | `supabase/schlussrechnungStornoGleichzeitig` | rot (beide Reihenfolgen) | grün |
| G4, Verklemmung | derselbe | rot, wenn nur der Storno die Sperre nimmt | grün |
| G5 | `InvoicesView` „G5:“ | rot | grün |
| G6 | `supabase/kontoauszugVerbuchen`, `unit/kontoauszugAbgleich`, `KontoauszugView` „G6:“ | rot | grün |
| Hinweis | `InvoicesView` „nennt nur Wege, die es gibt“ (Pauschal, Einheitspreis) | rot | grün |

**Gleich geblieben** (eigene Fälle): zwei echte Zahlungen gleicher Höhe am selben Tag; Umbuchung und
Speichern ohne die neuen Angaben (alte App); Statuswechsel ohne Stand; Storno und Schlussrechnung
nacheinander und auf verschiedenen Baustellen; voll zugeordnete Bewegung heißt weiter „schon
verbucht“; Entwurf mit zurückliegendem Datum geht wie bisher per Mail; bezahlt mit Skonto ohne
Rücklastschrift zeigt keinen Satz.

**Gelaufen:** alle Datenbankdateien aus der Tabelle, dazu 33 benachbarte Dateien (Belege, Storno, Skonto,
Rücklass, Mahnkosten, Angebot, Annahme, Papierkorb, Support, Leseregeln); `InvoicesView`,
`QuotesView`, `AngebotView`, `AngebotLink` und `KontoauszugView` ganz; die Wächter und die Einheitstests zu
Kontoauszug, BMD, Skonto und Angebot; `tsc`, `eslint` auf den geänderten Dateien; ein Bau.
**Rot geblieben:** zwei Fälle „Push an die Führung“ in `supabase/angebotLink` — sie erwarten die Antwort
einer Edge Function, die es auf dem zweiten Prüfstapel nicht gibt.
**Unterwegs rot:** der Wächter Textersatz, weil `rechnung_ausstellen` zuerst neu gefasst war; jetzt
ein Ersatz im laufenden Text, die Wächterliste ist unverändert. Danach die Belegprüfungen erneut grün.
**Nicht gelaufen:** Browser (Playwright), Linkprüfung, voller Einheitslauf, Edge Functions.

**Leistungsbudget:** Rechnungen 132,9 von 135 KB, 259 von 260 Bausteinen, Startseite 70 von 70
Dateien, vor dem ersten Bild 281,5 von 290 KB.

## Fertige Sätze

**Handbuch**

- *Zahlung eintragen bei schlechter Verbindung (behoben):* Kommt die Antwort des Servers nicht an und
  Sie tippen noch einmal auf „Zahlung eintragen“ oder „Guthaben umbuchen“, wird nur einmal gebucht. Hatten
  Sie den Betrag geändert, zeigt Senklot zuerst, was schon angekommen ist. Buchhaltung,
  Geschäftsführung, Administration · Rechnungen → Zahlung erfassen
- *Angebot per Mail: immer das gespeicherte (behoben):* Hat jemand das Angebot geändert, während das
  Mailfenster offen war, geht nichts hinaus. Betreff und Text sind neu ausgefüllt, der nächste Klick
  sendet. Geschäftsführung, Administration · Angebot → Per Mail senden
- *Angebotsentwurf zu zweit (neu):* Hat jemand anderer den Entwurf inzwischen gespeichert, fragt das
  Formular: „Übernehmen“ oder „Meine Eingabe behalten“. Geschäftsführung, Administration · Angebote →
  Bearbeiten
- *Kontoauszug: der Rest bleibt sichtbar (behoben):* Wurde eine Überweisung nur zum Teil zugeordnet,
  nennt sie beim neuen Einlesen den Betrag, der noch keiner Rechnung gehört. Buchhaltung,
  Geschäftsführung, Administration · Rechnungen → Kontoauszug abgleichen
- *Rücklastschrift und Skonto (geändert):* Holt die Bank eine Zahlung zurück, bleibt ein gebuchter
  Skonto abgezogen; das Zahlungsfenster sagt es. Soll er wegfallen, löschen Sie seinen Eintrag unter
  „Bisher eingegangen“ — in welchem Monat, bitte mit der Steuerberatung klären.
- *Zahlungsfenster und Hinweise (behoben):* Der offene Haftrücklass stimmt auch gleich nach einer
  Zahlung. Ist eine Pauschale schon verrechnet, nennt der Hinweis die Wege, die es gibt: Baustelle auf
  „Regie“ stellen oder die Rechnung stornieren und neu ausstellen.

**Stand**

- Prüfung Geld (Dezember 2026): G1–G4, G6, V1, V2 und der Hinweistext behoben, je mit Rot-Nachweis am
  alten Stand; vier Migrationen `20261224017000`–`20261224019000`. G5 und V3 warten auf die
  Steuerberatung (V3 auch auf die Kanzlei).

**Grenzen**

- **Nach einer Rücklastschrift nimmt Senklot einen gebuchten Skonto nicht selbst zurück; es sagt, dass
  er noch abgezogen ist.** Grund: liegt bei der Steuerberatung (Monat und Berichtigung der
  Umsatzsteuer).
- **Eine uneinbringliche Forderung lässt sich nicht ausbuchen.** Grund: liegt bei Steuerberatung und
  Kanzlei (Beleg, Zeitpunkt, Umsatzsteuer).
- **Ändert jemand ein Angebot in den Sekunden zwischen der letzten Prüfung und dem Versand der Mail,
  geht der eben geprüfte Stand hinaus.** Grund: technisch bei jemand anderem — die Mail verlässt das
  Haus über einen fremden Mailserver und lässt sich nicht mit der Datenbank in einem Zug abschließen.

## Beobachtet, nicht geändert

- „PDF laden“ auf der Angebotsseite druckt den Stand der offenen Seite. Das war nicht Teil des Fundes:
  die Person sieht dasselbe am Schirm wie im PDF.
- Der Rest einer Bankbewegung ist rechnerisch: ein von Hand erfasster Eingang zählt nur, wenn Tag und
  Betrag genau passen. Sonst bleibt der Satz stehen, gebucht wird dadurch nichts.
