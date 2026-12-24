# Paket 8 — Vorschau zeigt jeden Bildschirm; Bildwerkzeug, Messskripte, Inventar: Umsetzung

Stand der Arbeitskopie: `main` 43bf1df (E100). Geändert sind nur `tools/vorschau/`, `tests/`,
`scripts/funktionsinventar.mjs` und `docs/` — an der App ändert sich nichts. Keine Migration.

## Gebaut (je Kürzel: was, wo, Migration)

### Schritt 1 — Attrappen (D3-C0, N-D-2, D1-A18, Bericht 14 Auflage 11)

**D3-C0 — die drei dichten Bildschirme.** Die acht Formen in `tools/vorschau/stubs-erzeugen.mjs`
(`DATEN`): `ausgegebenesMaterial` (zwei Ausgaben, eine Retoure), `wartungenDerBaustelle` (Liste),
`rechnungsKoepfeNachNummer`, `rechnungsKoepfeMitGuthaben` (Listen), `kontoauszugSchonVerbucht`
(Map), `katalogFuer` (Map aus den Beispielartikeln), `lieferantVorschlag` (Kennung),
`lieferantenNummern` (Map, in `einkauf` und `lieferantenartikel`). Dazu ein Großhändler
(`listGrosshaendler`) und zwei Zeilen auf der Einkaufsliste (eine zugeordnet, eine ohne
Großhändler, über `subscribeOffeneAnforderungen`), eine Kontoauszug-Datei
`tools/vorschau/beispiele/kontoauszug.csv` (George-Form, passt auf die Beispielrechnungen) und die
Rechnungsarten über `?firma=rechnungsarten`. Im Browser gesehen: „Neue Rechnung“ → Baustelle →
„Positionen zusammenstellen“ zeigt Positionen, Material und Zahlung statt „Die Positionen konnten
nicht geladen werden.“; der Kontoauszug ordnet 2 Bewegungen zu, 1 „bitte prüfen“, 1 Abbuchung;
„Einkauf“ zeigt Großhändler, Zeilen, PDF/E-Mail und „Großhändler wählen“.

**Weitere Bildschirme (Plan, Schritt 1).** Alle über Daten in `daten.ts` und Formen in
`stubs-erzeugen.mjs`, Zustände über `?fall=`/`?firma=`/`?annahme=` (`tools/vorschau/faelle.ts`,
Liste in der README). Je Bildschirm der Weg:

| Bildschirm | Weg | vorher |
|---|---|---|
| Auftragseingang | `/eingaenge` (4 Einträge: 2 offen, 1 übernommen, 1 abgelehnt), Akte `/eingaenge/e1` | Liste leer, Akte nur „nicht angegeben“ |
| Liegenschaftsakte | `/liegenschaften/l1&module=kunden.liegenschaften` (Tops, Beteiligte) | Absturz („reading 'replace'“) |
| Zählliste | `/lager/inventur/i1` (offen, 1 von 3 gezählt; „Abweichungen buchen“ mit Vorschau) | Absturz („reading 'zustand'“) |
| Zweiter Faktor | `?fall=faktor-pruefen`, `?fall=faktor-einrichten` | nicht erreichbar |
| Wiederherstellungscodes | `?fall=faktor-einrichten` → „Einrichtung beginnen“, Code, „Bestätigen“ (Attrappe liefert 10 Beispielcodes) | leere Liste |
| Anmeldung | `?pfad=/login&fall=abgemeldet` | leitete auf die Startseite |
| „Willkommen“, erstes Passwort | `?fall=startpasswort` | nicht erreichbar |
| „Mein Fahrzeug“ | `/material` als Mitarbeiter (Fahrzeug mit Max als Standardfahrer, Bestand) | keine Fahrzeuge in den Daten |
| Annahmeseite | `/angebot/annehmen&annahme=offen|angenommen|abgelehnt|neuere_fassung|ungueltig|zu_viele|fehler#VORSCHAU-kein-echter-Link-nur-zum-Ansehen-0` | nur „Link nicht gültig“ (bleibt ohne Schlüssel so) |
| Fremde Benutzerakte | `/user-mgmt/u3` (`getUserByUid` sucht nach der Kennung) | jede Adresse zeigte `u1` |
| Monatsabschluss | `/accounting&firma=zeitMonatsabschluss`, dann „Voriger Monat“ (Kennzahl „Abschluss · offen“, „Monat abschließen“ im ⋯ — nur für vergangene Monate) | nur mit umgeschriebener Attrappe |
| Leerer Bestand | `?bestand=leer` (nur das eigene Konto, Betrieb nur mit Namen) — 14 Seiten ohne Absturz gesehen | gab es nicht |
| Verbindungsband | `?fall=offline` („Keine Verbindung“), `?fall=live-weg` („aktualisiert sich gerade nicht“) | nicht ausgelöst |
| „Neue Fassung“-Leiste | `?fall=neue-fassung` (die echte `NeueFassung` aus `src/main.tsx`, `/fassung.txt` meldet eine andere Fassung) | nicht ausgelöst |
| Supporteinblick, Rolle in der Meta-Zeile | `?fall=einblick` (Band „Einblick in …“, Meta „Rolle: Support (lesend)“) | nicht erreichbar |
| Supportband des Betriebs | `?fall=supportband` | nicht erreichbar |
| Fehlertafel | `?fall=fehlertafel` auf `/time` oder `/accounting` (eine reine Rechnung der Attrappe wirft beim Zeichnen; die Tafel ist die echte im Layout) | nur als Folge der Abstürze |
| Papierkorb mit Inhalt | `/settings/papierkorb&fall=papierkorb` (ein Angebot, ein Schein) | leer |
| Projektleiter mit `rechnungenLesen` | `/invoices&rolle=Projektleiter&fall=rechnungenLesen` | „Kein Zugriff“ |

**N-D-2 — falsche Attrappen gerichtet:** `mitarbeiter` statt `mitarbeiterName` im Schein (D1-A18;
die Teile zu filtern war nicht nötig), Saldo der Zeiterfassung (`zeitkontoSaldo`; D1-T4: „Dein
Stammdatenblatt konnte nicht geladen werden“ kam vom fehlenden Saldo, nicht vom Stammdatenblatt),
Kennung für „Nachricht“ am Einsatz (`kanalBaustelle` → `k-bau`; vorher `/nachrichten/undefined`),
Zahlen an den Segmenten der Kundenliste (`kundenZuPruefenAnzahl`), Materialstand der
Baustellenakte (`baustelleMaterialstand`), Benutzerakte (`getUserByUid`). **Nebenbei gefunden und
gleich gerichtet** (dieselbe Art, nicht im Papier): die Materialbereitschaft der Einsatzplanung
(`materialdeckung` als NOOP → „Die Materialbereitschaft konnte nicht geladen werden.“ auf
`/assignments/woche`), `freigaben` des Supportzugangs (NOOP), `istOffen` (war ein Versprechen,
also immer „offen“), `bestandBeobachten` (Abo gab ein Versprechen statt einer Aufräumfunktion).

### Schritt 2 — Bildwerkzeug (Regel 5)

`tools/vorschau/bilder.mjs` mit `routen.mjs` (Routenliste aus `navigation.ts` über esbuild: 39
Routen aus `NAV`/`UNTER`, 41 Zusätze — Akten, Unterzustände, Seiten ohne Menüpunkt, alle Fälle)
und `werkzeug.mjs` (Breiten 375/390/834/1440 mit Finger bis Tablet, hell/dunkel über die echte
Darstellungswahl, Warten auf Ruhe ohne gekürzte Übergänge). Befehle:
`aufnehmen` (Zustände `grund`, `offen`, `hilfe`, `mehr`, `haupt`, `zeile`, `zeilenmenue`; fehlt ein
Zustand auf einer Seite, steht der Grund in `index.json`/`index.html`; `--ausschnitt`, `--css` für
eine zweite Fassung), `vergleichen` (Paare nur der geänderten Bilder, pixelgleiche und verschwundene
gelistet, Fehlercode bei verschwundenen), `nebeneinander` (zwei Bilder mit Beschriftung). Der Aufruf
für Vorher/Nachher und für zwei Fassungen steht in `tools/vorschau/README.md`, Abschnitt
„Bildwerkzeug“. Erprobt: 44 Aufnahmen `/customers` (390/1440, hell/dunkel, alle Zustände), Fassung A/B
des Seitenkopfs mit `--css` und `--ausschnitt .plankopf`, `vergleichen` und `nebeneinander`.
`fotos.mjs` bleibt (Grundbilder, älter).

### Schritt 3 — Messskripte (Bericht 8 berichtigt)

`tools/vorschau/messungen.mjs`: `tastflaeche`, `flucht`, `punkte`, `falz`. Tastfläche mit
umgebendem `label`, Klick-Ziel der Elternzeile (React-`onClick`, Zeile höchstens 160 px) und
Pseudo-Elementen; jeder Punkt der Mittellinien wird mit `elementFromPoint` nachgeprüft (zählt also,
was ein Vorfahr abschneidet oder ein Nachbar verdeckt); Abgeschnittenes zählt nicht als sichtbar;
benannte Ausnahmen Knopf „klein“, Monatsraster am Tablet (E88), Verweis im Fließtext. Gemessen
wird nach Ruhe, Übergänge werden nicht gekürzt.

### Schritt 4 — V-16

`HARMLOS` in `messen.mjs` um die fünf Falschmeldungen (Vorlesetext in `.sr-only`-Elternteil bzw.
1 px breit: `schalter-name`, `ue-zahl-name`; Maßmarke ≤ 3 px samt Eltern; Wischaktionen;
Aktionsleiste bis `--blatt-rand` statt fest 16 px) und die übrigen Einordnungen des Papiers
(`input` auch „abgeschnitten“, `zeit-kurz-name` E91, `zeile-zustand`, Maßkette `/time` ≤ 12 px)
ergänzt — jeweils über den Ort im Baum, nicht nur über den Klassennamen. README nennt vier Breiten
und jede Falschmeldung mit Grund, dazu den Hinweis, dass Messskripte keine Übergänge kürzen.

### Schritt 5 — Funktionsinventar (Regel 3, Bericht 13 Auflage 9)

`scripts/funktionsinventar.mjs`: `inventar()` liefert die **rohe** Liste (2.338 Bedienstellen am
Stand E100; entdoppelt 2.227 — dieselben Zahlen wie in Bericht 13 für E99, E100 brachte keine neue
Bedienstelle); `entdoppelt()` gibt die frühere Form, `fehlendJeDatei()` zählt je Datei. Neue
Vorher-Datei `docs/ui-umbau/funktionsinventar-vorher.json` (roh, 2.338 Einträge, erzeugt aus
unverändertem `src/` auf 43bf1df). Ohne Angabe schreibt das Skript jetzt dorthin, nicht mehr über
die Vorher-Datei der V10. Begründungen für den Vergleich je Datei stehen in
`docs/ui-umbau/v10-entfernt.json` **mit `"seit": "2026-11-29"`**; die 107 Einträge der V10 ohne
dieses Feld gelten nur für die bisherige Prüfung ohne Datei (heute trifft keiner davon eine
Bedienstelle derselben Datei — nachgezählt).

### Schritt 6 — Belege

**Ehrlich benannt:** Das Arbeitsverzeichnis der Durchsicht und der Gegenprüfung
(`…/scratchpad/audit/`: `V/lauf.mjs`, `inseite.mjs`, `text.mjs`, Rohdaten `roh-*.ndjson`, 1.047
Bilder, `pruef-*`-Skripte und -Ausgaben) ist mit dem Neustart der Umgebung verloren. Es lässt sich
nicht wiederherstellen; die Zahlen der Papiere sind damit nur noch in den Papieren und Berichten
belegt. Gesichert ist, was dieses Paket neu erzeugt: die Skripte im Repo (`routen.mjs`,
`werkzeug.mjs`, `bilder.mjs`, `messungen.mjs`, `messen.mjs`), die Vorher-Datei des Inventars und die
Beispieldatei. Bilder kommen nicht ins Repo (groß, jederzeit neu erzeugbar): Ablage
`tools/vorschau/bilder/` (ausgenommen über `tools/vorschau/.gitignore`), was bleiben soll, hängt am
PR. Neu erzeugt mit den Aufrufen der README; die Bilder dieses Pakets lagen nur im Scratchpad der
Sitzung und sind nicht dauerhaft.

## Prüfungen (Datei, Fälle, Gegenprobe: wie gesehen; „bleibt gleich“-Prüfungen)

- `tests/unit/vorschauErsatz.test.ts` (+10 Fälle): die acht Formen (D3-C0); Zählliste,
  Liegenschaften, Auftragseingang; N-D-2; Fahrzeuglager, Papierkorb, Support, Annahmeseite;
  Fehlertafel nur mit Fall; jeder Fall steht in der README und wirkt; Schein mit `mitarbeiter`;
  Kontoauszug-Datei nennt die Beispielrechnungen. **Gegenprobe:** mit dem Stand von `main` unter
  `tools/vorschau` 8 rot, 21 grün; mit dem Paket 29 grün (gesehen). **Bleibt gleich** (vorher und
  nachher grün): Kalender/Rüstliste/Bestellvorschläge/Inventurliste in der bisherigen Form; ohne
  Abfrage dieselben Bestände (3 Kunden, 3 Baustellen, 7 Personen, 3 Rechnungen) und derselbe
  Betrieb ohne `rechnungsarten`.
- `tests/unit/funktionsinventar.test.ts` (+6 Fälle): Vorher-Datei ist roh; Vergleich je Datei;
  jede Begründung mit `seit` nennt eine Bedienstelle und einen Grund; Gegenproben im Test.
  **Gegenproben am Quelltext gesehen:** „Speichern“ in `Einkaufsliste.tsx` entfernt → rot
  („vorher 1, jetzt 0“); einer von zwei „Erneut versuchen“ in `BaustellenSelect.tsx` entfernt → rot
  („vorher 2, jetzt 1“), die bisherige Prüfung ohne Datei blieb dabei grün; mit der entdoppelten
  Liste bliebe es grün (Fall im Test). Der Plan zählt „16 Speichern“ — das ist die Vorher-Datei der
  V10; heute stehen roh 11 im Quelltext. **Bleibt gleich:** die vier Fälle der V10-Prüfung
  unverändert grün.
- `tests/links/messskripte.spec.ts` (neu, läuft mit `npm run pruefen:links`): `chat-suche` und
  `ue-person` gelten als gedeckt; **Gegenprobe im Test:** ohne die beiden Berichtigungen meldet die
  Messung beide unter 44 px; ein eingesetzter 20-px-Knopf wird gemeldet, ein weggeschnittener nicht.
  3 grün (Chromium, eigene Vorschau auf 5299).
- `vorschau:messen`: vorher (Paket-Stand ohne V-16) **35 Ansichten mit Befunden · 0 schwerwiegend**
  — dieselbe Zahl wie das Papier; nachher **0 Ansichten mit Befunden · 0 schwerwiegend** (38
  Routen × 4 Breiten, mit den neuen Beispieldaten).
- Ganze Linkprüfung gegen die eigene Vorschau: siehe „Prüfläufe“ unten.
- `npx tsc --noEmit -p .` und `npm run -s lint` grün.

## Nicht gebaut / offen (je Kürzel mit Grund)

- **Schritt 7 (zweite Durchsicht)** baut dieses Paket nicht (Auftrag). Was die Vorschau nach Paket 8
  aus Abschnitt 12.2 zeigt und was nicht — siehe nächste Liste.
- **`vorschau:messen` in der CI**: nicht eingehängt — CI-Aufträge gehören zu Paket 2/27, und die
  Messung läuft lokal rund 10 Minuten. Offen für den Auftraggeber/Paket 27; der Lauf mit
  „0 Befunde“ ist belegt.
- **Ablage der Bilder dauerhaft außerhalb der Sitzung**: im Repo nur der Ort und der Aufruf; ein
  dauerhafter Speicher für Bilder (Artefakt je PR) liegt bei der CI bzw. beim Auftraggeber.

### Abschnitt 12.2 nach Paket 8

**Zeigt die Vorschau jetzt (im Browser gesehen):** Anmeldung, Zwei-Faktor-Abfrage und -Einrichtung,
Wiederherstellungscodes (nach drei Schritten), „Willkommen“/erstes Passwort, Zählliste,
Liegenschaftsakte, leerer Betrieb, Supporteinblick mit Rolle in der Meta-Zeile, Supportband,
Verbindungsband (beide Sätze), „Neue Fassung“-Leiste, „Mein Fahrzeug“, Projektleiter mit
`rechnungenLesen`, Fehlertafel, Papierkorb mit Inhalt, Monatsabschluss, fremde Benutzerakte,
Annahmeseite in allen sieben Ständen, Auftragseingang mit Daten, „Rechnung stellen“ samt
Rechnungsarten, Kontoauszug mit Datei, Einkaufsliste mit Großhändler. Damit ist jeder Bildschirm aus
Bericht 14, Auflage 11 (Pakete 13 und 20, Papierkorb, `rechnungenLesen`) im Bild prüfbar.

**Erreichbar durch Klicken, vom Bildwerkzeug nicht eigens aufgenommen** (es nimmt je Seite Hilfe,
⋯, Hauptaktion, erste Zeile und deren ⋯): Rückfragen, Fenster außer dem der ersten Zeile, Menüs
weiterer Zeilen, zweite Ebene in Fenstern, globale Suche, „Mehr“-Liste, Rechnungsfenster mit
Mahnung/Storno-Rückfrage, Angebot bearbeiten, Zuordnungsfenster des Kontoauszugs. Für die zweite
Durchsicht: einzeln anklicken oder einen Zustand in `bilder.mjs` ergänzen.

**Zeigt die Vorschau weiter nicht — mit Grund:**
- PDF-Ausgaben (Angebot, Schein, Stundennachweis): ein Herunterladen, kein Bildschirm; die Belege
  prüft `belegReferenz.test.ts`, das Aussehen im PDF-Betrachter liegt außerhalb des Browsers der
  Vorschau.
- Anhang wählen, Foto aufnehmen, Push-Anmeldung: Dialoge des Geräts bzw. Berechtigungen des
  Browsers — nicht in einer Seite darstellbar.
- WebKit, echte Geräte, Sicherheitszonen, Querformat am Gerät: Chromium kennt sie nicht (Gerät).
- Ziehen bis zum Ablegen in der Planung: die Attrappe lehnt Umplanen ab — Schreiben hat in der
  Vorschau keine Wirkung (gewollt: keine Daten, keine Logik).
- Mailversand bis „Gesendet“, „Storno aufheben“, Klärung offener Rechnungsversuche, Bankgarantie,
  Stornorechnung, Rückzahlung, Mahnung per Mail, Belegarchiv, „Belege per Mail“, Umlagern,
  Kommissionsware, Bestellvorschläge und Lieferantenvergleich mit Daten, Retoure-Fenster,
  Antragsart Zeitausgleich, Korrekturantrag als Blatt, Überstunden-Ausleitung, Arbeitszeitgrenzen
  mit Fällen, „Im Dienst“ mit laufendem Arbeitstag, Betriebsurlaub/„Ende ändern“/Sonderurlaub
  bestätigen, Baustelle abschließen, Pläne mit Dateien, Stunden nach Person, Liegenschaft-
  Vorschläge, Katalogsuche mit Treffern, Kundenimport, zweiter Schritt des Zusammenführens, Teile
  der Plattform: brauchen je eigene Beispielfälle bzw. Antworten schreibender Aufrufe. Paket 8,
  Schritt 1 nennt sie nicht; die zweite Durchsicht (Schritt 7) legt je Seite fest, welchen Fall sie
  braucht, und ergänzt ihn nach dem Muster `?fall=` — vor dem Umbau der jeweiligen Seite.
- Lade- und Fehlerzustände je Seite, großer Bestand: Lade-/Fehlerzustände nur, wo eine Attrappe sie
  liefert; großer Bestand über `?bestand=gewachsen` (gab es schon), leerer über `?bestand=leer`.

### Was die berichtigte Tastflächen-Messung meldet (nicht gebaut — Paket 8 ändert die App nicht)

Lauf über alle 80 Routen bei 390 px, Grundzustand, Hauptrolle (`messungen.mjs --breiten 390`):
96 Stellen unter 44 px ohne benannte Ausnahme. Erwartet und aus Bericht 8 bekannt: Suchfeld der
Listenleiste 275 × 41 (14 Seiten), Kalendertage der Monatsplanung am Handy `kal-tag` 42 × 69 (60).
**Von keinem Papier genannt, zum Nachstellen vor dem Bau (Paket 9 bzw. Seitenpakete):**
- Kontaktverweise in Listenzeilen (`.zeile .link-kontakt`, Kundenliste, Baustellenliste,
  „Meine Einsätze“) wirksam 25–37 px hoch: `.zeile-meta` schneidet die Polsterung ab
  (`overflow: hidden`), der zweite Verweis liegt über dem ersten. Mit `elementFromPoint` selbst
  nachgesehen (Kundenliste, erste Zeile: an einer Stelle nur 14 px). Die Vermessung maß ohne
  Abschneiden und sah es deshalb nicht.
- Zurück-Verweis im Kopf der Akten (`seitenkopf-zurueck`) wirksam 38 px hoch (9 Akten) — nicht
  im Bild nachgestellt; möglich, dass die Kopfinsel einen Teil deckt.
- Startseite: ein Knopf `-mx-2 -my-3` 45 × 32 und ein unterstrichener Knopf 42 × 48.
- Reaktion an einer Nachricht 43 px breit (Bericht 8: unerheblich).
„Alle ausblenden“ (`/time`) erscheint erst aufgeklappt (`--aufgeklappt`), „Im Plan ansehen“ als
Verweis im Fließtext unter den Ausnahmen — beides wie Bericht 8.

## Für das Zusammenführen (Edge Functions zu prüfen, Ausnahmen für Wächter anderer Pakete, Reihenfolge)

- Keine Edge Function, keine Migration, keine Datenbankprüfung.
- **Funktionsinventar:** Die neue Vorher-Datei ist der Stand 43bf1df. Werden Pakete der Stufe A
  vorher zusammengeführt und entfernen oder verschieben sie Bedienstellen, wird
  `fehlendJeDatei` rot — gewollt: je gesunkener Zahl ein Eintrag mit Grund und `"seit":
  "2026-11-29"` in `v10-entfernt.json`. Alternativ nach dem Zusammenführen der Stufe A die
  Vorher-Datei neu erzeugen (`node scripts/funktionsinventar.mjs`) und im Diff prüfen, dass nur
  Gewolltes fehlt.
- **Beispieldaten:** neu sind Auftragseingänge, Liegenschaften, Einkaufszeilen, Fahrzeuge;
  `zaehleOffeneEingaenge` zählt jetzt 2 offen (1 dringend). Pakete, deren Linkprüfungen Zahlen der
  Vorschau festhalten, sehen das (die ganze Linkprüfung lief grün, siehe unten).
- Die Vorschau eines Pakets in einer worktree mit verlinktem `node_modules` lädt die Schriften nur
  mit `server.fs.allow` auf das Hauptverzeichnis (sonst 403); im Hauptcheckout kein Thema.

## Nachzug Handbuch (Text, Abschnitt), Stand (Text für einen neuen Abschnitt), Grenzen-Dokument (Grenze mit Grund)

- **Handbuch:** nichts — keine Bedienung der App ändert sich.
- **Stand (neuer Abschnitt „Paket 8 — Vorschau, Bildwerkzeug, Messungen, Inventar“):** „Die
  Vorschau zeigt jeden Bildschirm, den die Stufe C umbaut: Zustände über `?fall=`, `?firma=`,
  `?annahme=`, `?bestand=leer` (README der Vorschau). Das Bildwerkzeug `tools/vorschau/bilder.mjs`
  nimmt Vorher/Nachher je Seite auf (Hilfe, ⋯, Hauptaktion, erste Zeile, hell/dunkel, 375/390/
  834/1440) und legt Paare und Fassungen nebeneinander. Die Messungen der Vermessung stehen
  berichtigt in `messungen.mjs`; `vorschau:messen` läuft mit 0 Befunden. Das Funktionsinventar
  liefert die rohe Liste und vergleicht je Datei gegen `funktionsinventar-vorher.json` (E100).
  Die Belege der Durchsicht vom 23.11. sind verloren (Neustart der Umgebung).“
- **Grenzen-Dokument:**
  - Bilder nicht im Repo — Grund: Größe, jederzeit aus Repo und Aufruf neu erzeugbar; dauerhafte
    Ablage je PR liegt bei der CI/beim Auftraggeber.
  - Belege der Durchsicht vom 23.11.2026 verloren — Grund: Neustart der Umgebung (liegt nicht im
    Repo); Ersatz sind die Skripte im Repo, die Zahlen stehen in Papieren und Berichten.
  - Funktionsinventar liest Quelltext, nicht Erreichbarkeit — Grund: fachlich (ein Knopf im dritten
    Fenster gilt als „da“); Erreichbarkeit zeigen Browserwege und Bildwerkzeug.
  - Tastflächen-Messung prüft die Mittellinien, nicht jede Fläche — Grund: Messmethode (die Fläche
    um die Mitte ist, was ein Finger trifft; Ecken eines Ziels bleiben ungemessen).
  - PDF, Gerätedialoge, WebKit/Gerät nicht in der Vorschau — Gründe siehe 12.2 oben (Gerät).

## Prüfläufe

- `npx tsc --noEmit -p .` grün, `npm run -s lint` grün.
- Ganzer Einheitslauf `TZ=Europe/Vienna vitest run`: 580 Dateien, **9.139 bestanden, 0
  fehlgeschlagen**.
- Linkprüfung ganz (Chromium, gegen die Vorschau dieser Arbeitskopie auf Port 5299, eigene
  Konfiguration nur mit anderer Adresse): 181 bestanden, 1 fehlgeschlagen —
  `premium.spec.ts` „Dialog und Navigation 390, no-preference“ (axe: Kontrast von
  `.kopfzeile-titel` auf `/settings/firma` während des Einblendens; die Seite berührt dieses Paket
  nicht). Dreimal einzeln wiederholt: grün. Ein Zeitproblem unter Last, kein Befund dieses Pakets;
  WebKit-Projekte lokal nicht gelaufen (CI).
- `messskripte.spec.ts`: 3 grün. `vorschau:messen`: 0 Ansichten mit Befunden.
- Datenbankprüfungen: keine (kein Datenbankteil).
