# Paket 10 — Eine Schreibweise: Zahlen, Zeiten, Wörter, Anrede, Tastaturen, Titel: Umsetzung

Punkte: V-B2, D1-A22, D1-B5, D1-B6, D1-B14, D2-B4, D2-B5, D2-B6, D3-17, D3-B1 bis D3-B10, D3-T22,
D4-B3, D4-B10. Basis `stufe-b-sammel` (83be690). Keine Migration, keine Edge Function, `shared/`
unverändert. Das Paket liefert Quellen, Regeln und Wächter; die Ansichten stellen die Seitenpakete
13 bis 20 und 25 um (Tabelle 9.3).

## Gebaut

### 1 — Formatierer als einzige Quelle
- `src/lib/datum.ts`: `tagKurz` („Mo 23.11.“), `datumKurz` („23.11.“), `tagLang` („Montag, 23.11.“),
  `tagVorlesen` („Montag, 23.11.2026“). Wochentag ohne Punkt; das Jahr nur, wenn es nicht das
  laufende in Wien ist. `datumAT` und `datumAusMs` unverändert.
- `src/lib/menge.ts` (neu): `menge(12, 'Stk')` → „12 Stk“ mit geschütztem Leerzeichen; ohne bekannte
  Einheit die Zahl allein.
- Dauer (`fmtDauer`) und kalkulierte Stunden (`fmtStunden`) gab es schon richtig — sie haben jetzt
  eine Prüfung (E-F3).
- D3-B3: Kommentare in `betrag.ts`, Meldungen in `zahl.ts` sprechen von der „Tausendertrennung“; die
  Anzeige und das Lesen sind unverändert.
- Umgestellt, weil gemeinsam: `dayHeading` (Tagesgruppen unter „Anforderungen“: „Mo., 31.08.2026“ →
  „Mo 31.08.“) und die Meldung einer verlorenen Anforderung (`VerloreneBuchung`).
- Regel: `style.md`, „Zahlen, Zeiten und Mengen“ — auch D3-B1 (eigener Wert in Mono rechts, im Satz DM Sans).

### 2 — Wörterliste
- `docs/design/v10/woerter.md`: je Sache ein Wort, statt welcher, mit Regel und Punkt; dazu, was
  bleibt („Annehmen → Baustelle“, „Thread“, „Urlaubsanspruch ändern“/„Anspruch anpassen“).
- Eigene Auslegung, wo der Plan nur das Wort nennt: „Inventur“ bleibt, wo der Anlass gemeint ist
  (Inventurprotokoll, Bewegungsart im Export, Grund „Inventur 31.12.“); „→“ bleibt für eine
  Veränderung („alt → neu“); „Schein schreiben“ statt „Handwerksschein schreiben“/„Schein
  nachtragen“, wie im Papier zu D2-B6 vorgeschlagen.
- Musterseite: Knöpfe und Zustandswörter nach der Liste (zwei Einträge in `v10-entfernt.json`).

### 3 — Anrede (E-D)
- `KontoauszugView.tsx`: „nach deiner Bestätigung“; `InvoicesView.tsx`: „Die Rechnungen deiner
  Baustellen — zum Lesen“. Je nur der Satz; das Inventar war nicht betroffen (Untertitel), eine
  Komponentenprüfung ist nachgezogen.
- **Zwei weitere Stellen gefunden**, die kein Papier nennt: `MeinFahrzeug.tsx:93` („lagern Sie …
  zurück“) und `ZaehllisteView.tsx:200` („Tippen Sie eine Zeile an und tragen Sie ein“). Sie stehen
  in der Liste (Pakete 14 und 16).

### 4 — Tastaturen
- `src/lib/tastatur.ts` (neu): `ganz`, `komma`, `vorzeichen`, `suche`, `kennung`, `person`;
  `InputField` nimmt sie als `tastatur`, eigene Felder als `{...TASTATUR.suche}`. Regel in `style.md`.
- Gemeinsame Bausteine umgestellt: `BaustellenSuche`, `KundenAuswahl`, `PersonPicker`, Suche der
  `Sammelleiste` (`LotBausteine`), UID in `KundenartUidFelder`.
- **Fehler am Baustein behoben:** auch `inputMode="decimal"` hat am iPhone kein Minus. Ein `ZahlFeld`
  mit `negativ` (Start-Saldo, Basiszinssatz) öffnet jetzt die volle Tastatur. Im Zahlungsdialog
  bleibt es ausdrücklich bei der Zifferntastatur (`tastatur="komma"`, wie bisher): fast jeder Betrag
  ist positiv, sonst ein Tipp mehr je Zahlung (Regel 11). **Offen für Paket 15:** eine Rücklastschrift
  lässt sich am iPhone weiter nicht als Minusbetrag eintippen.
- **Zwei Felder, die sich am iPhone gar nicht ausfüllen lassen**, stehen in der Liste (Paket 19):
  „Tage (weniger mit Minus)“ (`UrlaubsanspruchKarte.tsx:161`, `decimal`) und „Angerechnet (Std:Min)“
  (`FreistellungenBestaetigen.tsx:420`, `numeric` ohne Doppelpunkt).

### 5 — Fehlertexte
- `grundAus` fängt auch „is not“, „iterable“, „properties“; `EinblickProtokoll` geht durch `grundAus`.
- Umfang: der Plan nennt rund 20 Stellen mit rohem `e.message`; gezählt sind es **79 in 43 Dateien**.

### 6 — Titelskala (E-V2)
Regel in `style.md`; `tailwind.config.js` und drei Stilregeln. Gemessen bei 375, 390, 834 und
1.440 px (Chromium, Vorschau), vorher → nachher; nirgends eine Zeile mehr, nichts abgeschnitten:

| Stelle | vorher | nachher | Höhe des Behälters |
|---|---|---|---|
| „Arbeitstag starten“ (`/`, `/time`) | 17/24 | 18/24 (Blatt) | 72 → 72 px (E75) |
| Zeitraum im Antrag (`/vacations`) | 17/25,5 | 16/24 (Gruppe) | 97 → 95,5 px |
| Leerseite mit Zeichnung, Handy | 19/26 | 20/28 (Fenster) | +2 px, zweizeilig +4 px |
| Leerseite mit Zeichnung, ab Tablet | 22/30 | 20/28 (Fenster) | −2 px, zweizeilig −4 px |
| Fehlertafel | 22/28,8 | 20/28 (Fenster) | 409,6 → 408 px, ab Tablet 306,8 → 306 px |
| „Kein Zugriff“, „… ist ausgeschaltet“ | 22/28,8 | 20/28 (Fenster) | 129,8 → 129 px |

Unverändert mit Grund: `start-einsatz-titel` (22/30, Handy 17/24), `planung-titel` (17), Gesprächskopf
in Serif, Akte (24) und Gespräch (20) am Handy, Satz neben der Anmeldung. 17 und 22 px gibt es
außerdem an Kennwerten und Zeichen (`lage-wert`, `timer-leiste-uhr`, `rechnung-stand-betrag`,
`fenster-zahl dd`, `leiste-zeichen`) — das sind keine Titel. „… ist ausgeschaltet“ ist nicht eigens
gemessen (die Vorschau schaltet Module nur ein); sie trägt dieselbe Klasse wie „Kein Zugriff“.

### Musterseite
`MusterSchreibweise.tsx`: drei Karten — Formate, Titel nach Rollen, Tastaturen.

## Wächter und ihre Listen (Stand heute)

Alle zählen genau je Datei: neu dazu ist rot, berichtigt ohne die Liste zu senken auch. Welches
Seitenpaket zuständig ist, steht einmal in `tests/unit/sichtbareTexte.ts` (`SEITENPAKET`, nach
Tabelle 9.3).

| Wächter | hält fest | Fundstellen heute |
|---|---|---|
| `formatWaechter.test.ts` | Zahl, Tag, Dauer, € vor der Zahl, Menge | 51 · 40 · 34 · 14 · 23 |
| `woerter.test.ts` | 13 Wortregeln, Anrede beider Seiten | 162 · 2 |
| `tastaturWaechter.test.ts` | Tastatur nach Beschriftung | 46 |
| `fehlertextWaechter.test.ts` | kein rohes `e.message` | 79 |
| `schriftskala.test.ts` | Titelskala, Ausnahmen mit Grund | keine |

`schriftskala.spec.ts` (`EIGEN`) blieb unverändert: es nimmt die Titel nach ihrer Klasse aus, nicht
nach ihrer Größe.

## Prüfungen mit Gegenprobe (jede selbst rot gesehen, in einer Kopie mit dem alten Stand der Datei)

- `datum.test.ts` (+7): `dayHeading` alt → rot; Jahr des Geräts statt Wien → rot (Jahreswechsel).
- `menge.test.ts` (3), `stundenformat.test.ts` (+2), `zahl.test.ts` (+2): alter Wortlaut → rot.
- `fehlerGrund.test.ts` (+2), `EinblickProtokoll.test.tsx` (+1): alter Stand → rot.
- `Tastatur.test.tsx` (6), `Zahleneingabe.test.tsx` (+1): alte Bausteine → 3 bzw. 1 rot.
- Wächter ohne Listen am heutigen Stand: rot an genau den gemeldeten Stellen; `VerloreneBuchung`,
  `EinblickProtokoll`, Bausteine und Anrede im alten Stand → je rot; ein geduzter Kunde auf der
  Annahmeseite → rot; eine berichtigte Stelle bei unveränderter Liste → rot.
- `schriftskala.test.ts` (+3): alter Stil → Skala und Tailwind-Stufen rot, „bleibt gleich“ grün.
- **Bleibt gleich** als eigene Fälle: `datumAT`, Belegmenge, Kalkulation in Dezimalstunden, Lesen von
  Punkt und Komma, deutsche Gründe wörtlich, Feld ohne `tastatur`, Einsatzname/Planungstitel/Höhe
  von „Arbeitstag starten“, „Sie“ auf der Kundenseite. `belegReferenz.test.ts` unverändert grün.

## Läufe

- `tsc`: 0 Fehler. `npm run lint`: 0.
- Ganzer Einheitslauf (608 Dateien): 9546 von 9549 grün, **3 rot**: `lotRegelnQuelltext` (mein
  `font-medium` in der Musterkarte, behoben) sowie `appZeichen` und `PlattformLot` (5-s-Grenze unter
  Last). Alle drei Dateien danach einzeln grün (46 von 46). Der ganze Lauf ist seither nicht wiederholt;
  nach der letzten Änderung an `datum.ts` und `tastatur.ts` liefen die elf betroffenen Dateien (85 von 85).
- Linkssuite Chromium: 180 grün, **2 rot** (`bewegungen.spec.ts` B10 „zuklappen“ und F15 „Wischen“).
  F15 allein dreimal grün. B10 fällt auch auf dem unveränderten Ausgangsstand (8 von 10 rot, hier 9 von 10):
  bestand vor diesem Paket, offen.
- Bau: in Ordnung: 279,7 KB vor dem ersten Bild, 256 Bausteine, Rechnungen 133,9 KB,
  gemeinsamer Baustein 99,99 KB.
- **Nach dem Zusammenführen mit dem Sammelzweig (Pakete 9a und 11):**
  - `tsc` und `lint` 0. Ganzer Einheitslauf (614 Dateien): 9612 von 9613 grün, **1 rot**:
    `tastaturWaechter` fand „Ansprechpartner“ im neuen Musterfenster ohne `person` — ergänzt, danach grün;
    der ganze Lauf ist dafür nicht wiederholt.
  - Bau in Ordnung: 280,1 KB vor dem ersten Bild, 257 Bausteine, Rechnungen 134 KB, gemeinsamer Baustein
    100,03 KB (die Prüfung rundet auf 100,0).
  - Chrome 153 der CI: `schriftskala`, `kopfTitel`, `fokusForm`, `fokusFarbe`, `fensterFuss` — 129 grün,
    **2 rot**: `fokusForm` „/settings/personal“ (Auswahlpunkt meldet dort 0 px; bekannt, nicht aus diesem
    Paket) und `kopfTitel` „ein Gespräch …“ (unter Last;
    ruhig wiederholt 10 von 10 grün, ebenso der Sammelzweig — der Test liest den Titel, bevor das
    Gespräch geladen ist).
  - Zahl, Euro, Datum und Wiener Jahr aus `Intl`: Chrome 153 und 159 schreiben gleich.
- Nicht gelaufen: Linkssuite in WebKit, Durchklick und Datenbankprüfungen (keine Änderung an Datenbank,
  Edge Functions oder Inhaltsregel).

**Leistungsbudget:** Der gemeinsame Baustein steht an seiner Grenze von 100 KB (Zuwachs hier rund
0,4 KB); die nächste Zeile dort macht den Bau rot. Die Grenze bleibt; entlasten würde, `PasswortAendern`
(geschätzt −1,4 KB) und `ZweiFaktorEinrichten` (geschätzt −1,1 KB) erst bei Bedarf zu laden.

## Nicht gebaut, mit Grund
- **Die Ansichten** (Plan 9.3): Umbenennungen, Formate, Tastaturen und Fehlertexte je Seite.
- **D1-B14** („Mein Konto“ für Rollen, die nur ihr Konto haben): Hülle und Suchfenster gehören zu
  Paket 13. Die Regel steht in `woerter.md`; `woerter.test.ts` hält den heutigen Stand fest und dreht
  sich mit Paket 13.
- **Zeitpunkte mit Uhrzeit** („09.11.2026 13:42“, rund ein Dutzend eigene Helfer): I-L5 ist
  zurückgestellt (E-F26). Der Format-Wächter nimmt sie aus und sagt es.
- **`enterKeyHint` am letzten Feld** steht als Regel, nicht im Wächter: welches Feld das letzte ist,
  weiß der Quelltext nicht.
- **Wirkung am iPhone**: geprüft ist, was im HTML steht. Die Tastatur selbst zeigt nur ein Gerät.
- **Vier Meldungen der E-Rechnung mit Dezimalpunkt** (`ebinterface.ts:269, 304, 307, 339`:
  „ergibt 12.50“ statt „12,50“) stehen in der Liste für Paket 15.

## Beim Zusammenführen
- Pakete 9a und 11 sind hier schon zusammengeführt: Untertitelliste mit „deiner Baustellen“, die
  Musterkarte „Begleitzeilen“ mit großen Zustandswörtern, „Ansprechpartner“ im Musterfenster als `person`.
- Paket 9 baut an der Suche: kommt dort ein Baustein dazu, nimmt er `TASTATUR.suche`.
- Jeder Zweig, der Ansichten ändert, kann Zahlen der Listen verschieben; die Meldung nennt Datei,
  Zeile und Soll.

## Texte für den Nachzug
- **Handbuch:** Kontoauszug und Rechnungen — die zwei Sätze mit „dein“, falls zitiert; Zahleneingabe:
  „Bitte ohne Tausendertrennung schreiben“. Stempel mit der neuen Zahl der Prüfungen.
- **Stand:** „Eine Schreibweise (Paket 10): Formate, Wörter, Anrede, Tastaturen, Fehlertexte und
  Titel haben je eine Quelle, eine Regel und einen Wächter; umgestellt wird mit jeder Seite.“
- **Grenzen:** „Tastatur am iPhone nur am Gerät prüfbar“ (Grund: Gerät). „Rücklastschrift am iPhone:
  kein Minus auf der Zifferntastatur des Zahlungsdialogs“ (Paket 15 entscheidet).
- **`CLAUDE.md`** (Vorschlag, nicht angefasst), Abschnitt Oberfläche: „Wörter nach
  `docs/design/v10/woerter.md`, Formate aus `src/lib/` (`style.md`, ‚Zahlen, Zeiten und Mengen‘).“
