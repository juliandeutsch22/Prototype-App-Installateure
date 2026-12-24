# Wörterliste · ein Wort je Sache

Seit der Durchsicht vom 23.11.2026 (Paket 10) heißt jede Sache in der ganzen App gleich. Diese Liste gilt für alles, was jemand liest: Knöpfe, Titel, Hinweise, Meldungen, Vorlesenamen. Neues hält sich sofort daran. Bestehendes wird mit seiner Seite umbenannt (Stufe C, Tabelle 9.3 im Plan); bis dahin stehen die Fundstellen in den Listen des Wächters `tests/unit/woerter.test.ts`.

**Beim Umbenennen** gehen die Prüfungen mit, die den Knopf beim Namen suchen (Komponenten- und Browserwege), der Vorlesename, das Handbuch und das Suchfenster. Der alte Name kommt mit Grund in `docs/ui-umbau/v10-entfernt.json`.

## Aktionen

| Es heißt | statt | Regel | Punkt |
|---|---|---|---|
| **Speichern** | Änderung speichern, Änderungen speichern | Wer etwas Bestehendes ändert, speichert. Sonderwörter nur, wo der Schritt etwas anderes tut: Senden, Hochladen, Eintragen, Link erzeugen. | D2-B4 |
| **… anlegen** („Baustelle anlegen“, „Eingang anlegen“) | Anlegen, Eingang erfassen | Der Knopf nennt die Sache. So schließt ein leeres Formular, und so heißt der Weg, der etwas aus Vorhandenem ableitet („Baustelle anlegen“ am Eingang). | D2-B4, D2-B6 |
| **Neu …** („Neue Baustelle“, „Neuer Schein“) | — | Nur der Knopf, der ein leeres Formular öffnet. | D2-B6 |
| **Schein schreiben** | Handwerksschein schreiben, Schein nachtragen | Aus einem Einsatz, einer Baustelle oder einer Buchung heraus. | D2-B6 |
| **Annehmen → Baustelle** | — | Bleibt samt Pfeil: der Knopf sagt, was entsteht. | D2-B6 |
| **PDF laden** | PDF, PDF herunterladen, Als PDF | Für ein Dokument, das es gibt. „PDF erstellen“ nur, wo erst gerechnet wird (Stundennachweis). | D2-B5 |
| **Mahnung erzeugen** | Erzeugen | Ein Name vom Menü bis zum Abschluss des Dialogs. | D3-B8 |

## Sachen und Seiten

| Es heißt | statt | Regel | Punkt |
|---|---|---|---|
| **Anforderung** | Bestellung (für das Material des Monteurs) | „Bestellung“ ist nur, was beim Großhändler bestellt ist. | D3-B6 |
| **Zählliste** | Inventur | Das Zählen vieler Artikel. | D3-B7 |
| **Bestand berichtigen** | Inventur | Den Bestand eines Artikels richtigstellen. | D3-B7 |
| **Firmendaten** | Betrieb (als Seite der Einstellungen) | So heißt die Seite. | D3-B10 |
| **Mein Konto** | Einstellungen (für Rollen, die nur ihr Konto haben) | Überall derselbe Name mit dem Personenzeichen, auch im Suchfenster. Leitung und Buchhaltung sehen weiter „Einstellungen“. | D1-B14 |
| **Datensicherung** | Sicherung (als Seite) | So heißt die Seite; „die nächtliche Sicherung“ im Satz bleibt. | D4-B10 |
| **Thread** | — | Bleibt für das Gespräch einer Baustelle. | — |
| **Urlaubsanspruch ändern** und **Anspruch anpassen** | — | Bleiben zwei Namen: zwei Funktionen (der Jahresanspruch ab einem Tag; eine einmalige Anpassung). | D4-B10 |

„Inventur“ bleibt, wo der Anlass gemeint ist und nicht die Funktion: das Inventurprotokoll, die Art der Bewegung im Export, ein Grund wie „Inventur 31.12.“.

## Angaben

| Es heißt | statt | Regel | Punkt |
|---|---|---|---|
| **ganztags** | ganzer Tag | An Termin und Einsatz, auch im Vorlesetext. | D4-B10 |
| **(freiwillig)** | (optional) | An der Beschriftung des Feldes; kein Platzhalter „optional“. | D3-B9 |
| **Knapp, Fehlt, Zugeordnet, Deaktiviert** | knapp, fehlt, zugeordnet, deaktiviert | Ein Zustandswort beginnt groß wie im `StatusBadge` — im `Zustand`, im Filter und in jeder Liste von Zuständen. Mitten im Satz bleibt es klein. | D3-B5 |
| **›** | → | An einem Verweis hängt `.link-weiter` das Zeichen selbst an; in einem Weg steht es im Text („Einstellungen › Firmendaten“). „→“ bleibt für eine Veränderung („10 → 12“, „Hauptlager → Fahrzeug“). | D3-B10, D4-B3 |

## Anrede (D3-T22, Entscheidung E-D)

- **„du“** in der Bedienoberfläche: dort arbeiten die Leute des Betriebs.
- **„Sie“**, wo die App den Kunden des Betriebs anspricht: die Annahmeseite des Angebots mit ihren Rechtstexten, jede Mail (auch an den Großhändler) und jeder Beleg.

Beide Seiten prüft derselbe Wächter, jede gegen die andere.
