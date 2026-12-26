# Vorschau — die echten Ansichten ohne Datenbank

Startet die App mit **echten** Komponenten, aber einer **gestubbten**
Datenschicht. Kein Firebase, kein Supabase, keine Anmeldung.

```bash
npm run vorschau                 # Server auf http://localhost:5199/tools/vorschau/
npm run vorschau:messen          # misst die Routen auf vier Breiten (Server muss laufen)
npm run vorschau:fotos -- fotos  # Grundbilder je Route × Rolle × Breite nach ./fotos/ (optional Filter als 2. Argument)
npm run pruefen:links            # jeder Link je Rolle gegen deren Rechte (startet die Vorschau selbst; läuft in der CI)
node tools/vorschau/bilder.mjs …     # Bildwerkzeug: Vorher/Nachher, Fassungen nebeneinander (Abschnitt „Bildwerkzeug“)
node tools/vorschau/messungen.mjs …  # Tastfläche, Flucht, Punkte je Zeile, Wörter über dem Falz (Abschnitt „Messungen“)
node tools/vorschau/routen.mjs       # die Routenliste, abgeleitet aus navigation.ts
```

Chromium: ohne `CHROMIUM_PFAD` nimmt Playwright seinen eigenen Browser; sonst
`CHROMIUM_PFAD=…` setzen. Läuft die Vorschau auf einem anderen Port, sagt
`VORSCHAU_URL=http://localhost:5299/tools/vorschau/` den Skripten, wo
(`npx vite --config vite.vorschau.config.ts --port 5299 --strictPort` nach
`node tools/vorschau/stubs-erzeugen.mjs`).

Aufrufen lässt sich jede Route über Abfrageparameter:

```
http://localhost:5199/tools/vorschau/?pfad=/invoices&rolle=Buchhaltung
```

## Wofür das gut ist

Layoutfehler zeigen sich nicht im Test. `jsdom` rechnet kein Layout — eine
Karte, die 200 Pixel aus dem Bild läuft, ist dort grün. Diese Vorschau
rendert in einem echten Browser und lässt sich vermessen.

`npm run vorschau:messen` geht seine Routen auf **375 / 390 / 834 / 1440 px**
durch, öffnet dabei jedes `<details>` und jede aufklappbare Karte und meldet:

- Seiten, die sich waagrecht schieben lassen
- Elemente, die aus ihrem Behälter laufen
- abgeschnittene Beschriftungen
- JavaScript-Fehler beim Rendern

**834 px ist die wichtigste Breite.** Dort steht die Seitenleiste schon, aber
der Platz ist knapp — die vier Layoutfehler aus dem Durchgang vom 18.09. waren
dort am schlimmsten oder ausschliesslich dort. Telefon (keine Seitenleiste) und
Schreibtisch (viel Platz) sind beide gutmütig. 375 px misst die kleinste
iPhone-Breite mit, an der sich Zeilenformen zuerst umbrechen.

Dieselbe Messung läuft in der CI: `tests/links/ueberlauf.spec.ts` geht dieselben
Routen und Breiten und verlangt eine leere Liste. Routen, Breiten, `HARMLOS`
und die Messung stehen deshalb einmal, in `ueberlauf.mjs`.

## Was NICHT stimmt und auch nicht stimmen soll

Die Stubs liefern Beispieldaten, keine echte Logik. Was hier „0 Einträge"
zeigt oder eine Zahl anders rechnet, ist kein Befund über die App. Geprüft
wird die **Form**, nicht der Inhalt.

Falschmeldungen der Messung, die keine Fehler sind (alle in `HARMLOS` in
`ueberlauf.mjs`; die mit „23.11.2026“ kamen mit der Durchsicht dazu, V-16):

| Meldung | Warum sie kommt |
|---|---|
| `span.sr-only` abgeschnitten | Diese Elemente sind 1 px breit — das ist ihr Zweck |
| natives `input[type=file]` läuft über | Die Überbreite liegt im Schatten-DOM des Steuerelements |
| `h2.titel-karte` oder eine Zeile mit „i“ am rechten Rand läuft 8 px über | Die negativen Ränder, die dem „i" seine 44 px Tastfläche geben; die Tastfläche reicht in die Polsterung. Erkannt wird das „i“ selbst (Knopf mit `aria-controls` und `aria-expanded`), nicht ein Klassenname |
| Elemente mit `truncate` | Die kürzen absichtlich mit Auslassungspunkten |
| Textfeld (`input`) läuft über oder ist „abgeschnitten“ | Sein **Wert** ist länger als das Feld (etwa ein langer Kundenname) und scrollt darin — wie in jedem Textfeld. Ein Feld, das selbst aus der Seite ragt, meldet die Messung weiter als „ragt hinaus“. Bis 23.11.2026 griff der Filter nur bei „läuft über“ |
| Formular mit `.aktionsleiste` läuft 16 px (Handy) bzw. 24 px (ab Tablet) über | Die Leiste reicht in einer Karte absichtlich bis an deren Kanten (`--blatt-rand`); die Karte schneidet dort ab. Seit E86 sind es ab dem Tablet 24 px — der Filter nahm bis 23.11.2026 nur 16 an |
| 23.11.2026: `span.schalter-name` „ragt hinaus“ (`/settings/module`) | Der Name steht als Vorlesetext in einem `.sr-only`-Elternteil (`Schalter.tsx`); der Filter sah `sr-only` nur am Element selbst |
| 23.11.2026: `span.ue-zahl-name` läuft über (`/accounting` ab Tablet) | Ab 760 px bewusst auf 1 px beschnitten (`lot-uebersicht.css`) — dieselbe Absicht wie `sr-only` |
| 23.11.2026: `masslinie-marke` +3 px samt Eltern (`masslinie`, `zeile-stand`, `akten-stunden` …) | Das 45°-Häkchen der Maßmarke ragt über ihre 1 px Breite |
| 23.11.2026: Zeile mit Wischaktionen läuft über, `wisch-aktionen` „ragt hinaus“ (`/time`, `/anforderungen`, Handy) | Die Wischaktionen parken rechts außerhalb der Zeile; die Zeile schneidet sie ab, bis man wischt |
| 23.11.2026: `span.zeit-kurz-name` abgeschnitten (`/time`, Handy) | Gewollt: Kurzbezeichnung mit Auslassungspunkten (E91) |
| 23.11.2026: `span.zeile-zustand` läuft über (`/admin-projects`, Handy) | Die feste Breite (10,5 rem) ist schmaler als der umbrechende Inhalt; zu sehen ist nichts (Bild der Vermessung) |
| 23.11.2026: `ol.lot`, `li.lot-punkt`, `masskette-pause-text` bis 12 px (`/time`) | Innerhalb des Blatts, nicht sichtbar (Vermessung und Bericht 8) |
| 25.12.2026: `button.lot-knopf` läuft über (Handy) | Das runde Plus zeigt am Handy nur das Zeichen; sein Text bleibt für den Vorleser im Knopf |
| 25.12.2026: `span.stand` läuft über (`/invoices`, Handy) | Neben „seit 103 Tagen“ steht vom Stand nur das Zeichen |
| 25.12.2026: `einsatz-klappzeile-ort`, `baustelle-kurz`, `tagesleiste-wo`, `tagesleiste-wann` abgeschnitten | Eine Zeile, gewollt mit Auslassungspunkten; der ganze Text steht in der geöffneten Zeile oder im Einsatz |
| 25.12.2026: `div.tagesleiste-feld` bis 12 px (`/`, ab Tablet, am späten Nachmittag) | Die Uhrzeit steht mittig auf ihrer Linie und ragt am Tagesende in den leeren Rand des Blatts |

**Messskripte kürzen keine Übergänge.** Der erste Lauf der Vermessung vom
23.11.2026 setzte alle Übergänge auf 1 ms; der Taktgeber (`src/lib/takt.ts`)
las darauf seinen eigenen Ausgleich falsch zurück, und in den Daten standen
Abstände und Farben, die es in der App nicht gibt. Gewartet wird stattdessen
auf Ruhe: Schriften geladen, kein `aria-busy`, Lage und Höhe der Blätter
zweimal gleich (`werkzeug.mjs`, `aufRuheWarten`).

## Zustände über die Adresse

Mehrere Bildschirme entstehen nur in einem bestimmten Zustand und waren in der
Vorschau bis zur Durchsicht vom 23.11.2026 nie zu sehen. Sie werden über die
Adresse eingeschaltet (`faelle.ts`), ohne die Beispielfirma für alle anderen
Aufnahmen zu ändern; mehrere mit Komma.

| `?fall=` | Bildschirm | Wie |
|---|---|---|
| `abgemeldet` | Anmeldung (`?pfad=/login`) | niemand angemeldet (`AuthStub.tsx`) |
| `faktor-pruefen` | Zwei-Faktor-Abfrage | `zweiterFaktor: 'pruefen'` |
| `faktor-einrichten` | Zwei-Faktor-Einrichtung; nach „Einrichtung beginnen“, einem beliebigen Code und „Bestätigen“ die **Wiederherstellungscodes** | `zweiterFaktor: 'einrichten'`; die Attrappe liefert zehn Beispielcodes |
| `startpasswort` | „Willkommen“ — erstes eigenes Passwort | `startpasswortOffen()` sagt ja |
| `einblick` | Supporteinblick: Band „Einblick in …“, Meta-Zeile mit „Rolle: Support“ | `einblick` gesetzt, angemeldet als „Senklot Support“ |
| `supportband` | Band des Betriebs: „Der Support hat gerade Einblick …“ | eine offene Freigabe |
| `offline` | Verbindungsband „Keine Verbindung“ | `navigator.onLine` ist falsch |
| `live-weg` | Verbindungsband „Die Anzeige aktualisiert sich gerade nicht“ | die Live-Verbindung meldet sich unterbrochen |
| `neue-fassung` | Leiste „Eine neue Fassung der App steht bereit“ | `/fassung.txt` meldet eine andere Fassung; die Leiste ist die echte aus `src/main.tsx` |
| `fehlertafel` | Fehlertafel im Layout (`/time`, `/accounting`) | eine reine Rechnung der Attrappe wirft beim Zeichnen |
| `papierkorb` | Papierkorb mit Inhalt (`/settings/papierkorb`) | je ein verworfener Schein und ein Angebot |
| `rechnungenLesen` | Projektleitung mit „Rechnungen lesen“ (`/invoices`, `rolle=Projektleiter`) | die Freigabe steht am eigenen Konto |
| `abwesenheiten` | Urlaub und Sonderurlaub mit allem, was warten kann (`/vacations`, `/sonderurlaub`): lange Namen, Zeitausgleich in Tagen und Stunden, Sonderurlaub, Arztbesuch, unbezahlter Urlaub; dazu Krankenstände und ein Betriebsurlaub | `urlaube`, `freistellungen`, `krankmeldungen`, `betriebsurlaube` in `daten.ts` |
| `gleicher-kunde` | Einsatzplanung mit zwei Baustellen desselben Kunden (`/assignments/woche`) | die zweite Baustelle gehört ebenfalls der Wohnungseigentümergemeinschaft, im selben Ort |
| `material` | Material im Büro in jedem Stand (`/anforderungen`, `/lager`): beim Großhändler mit 46 Zeichen Namen bestellt und überfällig, storniert, bereitgestellt, erledigt; Lagerartikel mit fünf Stellen, reserviert, ausgelaufen; Zähllisten; Katalog einspielen samt Bericht (Datei `beispiele/katalog.001` wählen) | `ANFORDERUNGEN_JE_STAND`, `lagerStaende`, `inventurListen`, `artikelVergleich`, `katalogLauf` in `daten.ts` |

Dazu:

- `?firma=rechnungsarten,zeitMonatsabschluss` — Ein/Aus-Felder des Betriebs
  auf „an“ (Rechnungsarten in „Neue Rechnung“; Monatsabschluss in der
  Mitarbeiterübersicht — Kennzahl „Abschluss“ und „Monat abschließen“ im ⋯
  stehen nur für einen vergangenen Monat: „Voriger Monat“ wählen). Beide sind
  ab Werk aus.
- `?bestand=leer` — ein Betrieb am ersten Tag: nur das eigene Konto, keine
  Kunden, Baustellen, Belege; Firmendaten nur mit Namen.
- `?bestand=gewachsen` — der Bestand nach zehn Jahren (siehe „Aufbau“).
- `?annahme=offen|angenommen|abgelehnt|neuere_fassung|ungueltig|zu_viele|fehler`
  mit `?pfad=/angebot/annehmen` und dem Schlüssel hinter `#`
  (`#VORSCHAU-kein-echter-Link-nur-zum-Ansehen-0`) — die Annahmeseite des
  Kunden in jedem Stand. Ohne Schlüssel: „Link nicht gültig“ wie bisher.
- `?module=…` und `?logo=…` wie bisher (`AuthStub.tsx`).

Seit Paket 8 zeigt die Vorschau außerdem: Auftragseingang mit Einträgen und
Akte (`/eingaenge/e1`), Liegenschaftsakte (`/liegenschaften/l1` mit
`?module=kunden.liegenschaften`), Zählliste (`/lager/inventur/i1`), „Mein
Fahrzeug“ (`/material` als Mitarbeiter), die fremde Benutzerakte
(`/user-mgmt/u3`; vorher zeigte jede Adresse die eigene), „Rechnung stellen“
mit Positionen, die Einkaufsliste mit einem Großhändler und zwei Zeilen
(`/anforderungen`, Reiter „Einkauf“) und den Kontoauszug — dafür die Datei
`beispiele/kontoauszug.csv` wählen (Bildwerkzeug: siehe unten).

## Bildwerkzeug

`bilder.mjs` fotografiert die Seiten aus der Routenliste (`routen.mjs`, also
aus `navigation.ts` samt Akten und Zuständen), je Seite in den Zuständen
`grund` (wie geladen, ganze Seite), `offen` (alles aufgeklappt), `hilfe`
(„Hilfe zu dieser Seite“), `mehr` (⋯ im Seitenkopf), `haupt` (Hauptaktion),
`zeile` (Fenster oder Akte der ersten Zeile) und `zeilenmenue` (⋯ der ersten
Zeile oder in ihrem Fenster) — hell und dunkel, auf 375, 390, 834 und
1440 px. Gibt es einen Zustand auf einer Seite nicht, steht das mit Grund in
`index.json`/`index.html` des Ordners.

**Vor einem Seitenumbau — Vorher-Bilder** (Vorschau läuft, Stand vor dem Umbau):

```bash
node tools/vorschau/bilder.mjs aufnehmen tools/vorschau/bilder/paket-15/vorher --seite /invoices
```

`--seite` nimmt jede Route, deren Pfad so beginnt (hier auch
`/invoices/kontoauszug` und die Zustände von `/invoices`). Ohne `--rolle`
steht jede Seite in ihrer Hauptrolle (Administrator, wo erlaubt);
`--rolle Buchhaltung` oder `--rolle alle` wählen anders. `--breiten`,
`--satz hell|dunkel` und `--zustaende grund,hilfe` schränken ein.

**Nach dem Umbau — Nachher und nebeneinander:**

```bash
node tools/vorschau/bilder.mjs aufnehmen tools/vorschau/bilder/paket-15/nachher --seite /invoices
node tools/vorschau/bilder.mjs vergleichen tools/vorschau/bilder/paket-15/vorher tools/vorschau/bilder/paket-15/nachher tools/vorschau/bilder/paket-15/vergleich
```

`vergleichen` legt jedes geänderte Bild als Paar ab (links vorher, rechts
nachher), nennt pixelgleiche und — mit Fehlercode — Bilder, die es nachher
nicht mehr gibt (ein Zustand, der verschwunden ist), und schreibt
`index.html` zum Durchsehen.

**Zwei Fassungen einer Stelle** (Vorlagen an den Auftraggeber, Abschnitt 10.6
des Plans): die zweite Fassung als CSS-Datei, nur ein Ausschnitt:

```bash
node tools/vorschau/bilder.mjs aufnehmen bilder/kopf-a --seite /customers --breiten 834,1440 --satz hell --zustaende grund --ausschnitt .plankopf
node tools/vorschau/bilder.mjs aufnehmen bilder/kopf-b --seite /customers --breiten 834,1440 --satz hell --zustaende grund --ausschnitt .plankopf --css vorschlag-b.css
node tools/vorschau/bilder.mjs vergleichen bilder/kopf-a bilder/kopf-b bilder/kopf-vergleich --links "Fassung A (heute)" --rechts "Fassung B"
node tools/vorschau/bilder.mjs nebeneinander paar.png bild-a.png bild-b.png --links "Fassung A" --rechts "Fassung B"
```

`--abfrage '{}'` nimmt nur die Routen ohne Zustand (ohne `?fall=` usw.).

**Ablage.** Bilder gehören nicht ins Repo. `tools/vorschau/bilder/` ist
dafür vorgesehen und ausgenommen (`.gitignore` hier); was bleiben soll, hängt
am PR oder steht als Artefakt daneben. Neu erzeugt ist jedes Bild mit dem
Aufruf oben und dem Stand des Repos — die Beispieldaten sind fest bis auf die
Tage relativ zur laufenden Woche.

## Messungen

`messungen.mjs` misst je Route und Breite (Grundzustand; `--aufgeklappt`
öffnet vorher alles):

- `tastflaeche` — Antippbares unter 44 px. Mit den Berichtigungen der
  Gegenprüfung (Bericht 8): ein umgebendes `label` und das Klick-Ziel der
  Elternzeile zählen zur Tastfläche, Pseudo-Elemente mit `inset` ebenso;
  jeder Punkt der Mittellinien wird mit `elementFromPoint` nachgeprüft, also
  zählt auch, was ein Vorfahr abschneidet oder ein Nachbar verdeckt;
  Abgeschnittenes (außerhalb geparkte Wischaktionen) zählt nicht als
  sichtbar. Benannte Ausnahmen: Knopf „klein“ (36 px), Monatsraster am Tablet
  (E88), Verweis im Fließtext. Geprüft in `tests/links/messskripte.spec.ts`.
- `flucht` — Zeilenanfänge in einem Blatt gegen `--blatt-rand`.
- `punkte` — Textzeilen mit zwei oder mehr Trennpunkten „·“/„•“ (die Regel
  erlaubt einen, `docs/design/v10/style.md`); Wächter: `tests/links/punkte.spec.ts`.
- `falz` — Wörter im Inhalt und über dem Falz (Seite nicht gerollt).

```bash
node tools/vorschau/messungen.mjs --seite /time --rolle Mitarbeiter --breiten 390 --messung tastflaeche,falz --ziel messung.json
```

## Aufbau

| Datei | Rolle |
|---|---|
| `daten.ts` | Beispieldaten. Absichtlich **lange** Namen — daran zeigen sich Umbrüche. Mit `?bestand=gewachsen` kommt der Bestand eines Betriebs nach zehn Jahren dazu (`tools/testbestand/gewachsenerBetrieb.ts`: 50 Personen, 2.000 Kunden, 4.000 Baustellen, 6.000 Rechnungen; Buchungen ab dem Vormonat); mit `?bestand=leer` ein leerer Betrieb. |
| `faelle.ts` | Die Zustände über die Adresse (`?fall=`, `?firma=`, `?annahme=`, `?bestand=leer`). |
| `stubs-erzeugen.mjs` | Liest die Exporte aus `src/lib/db/*.ts` und `src/lib/db/pg/*.ts` und schreibt passende Stubs nach `db/`. Läuft vor jedem Start. Formen, die sich nicht aus dem Namen ableiten lassen, stehen dort in `DATEN` und `FEST` — jede neue Form gehört von Hand in `tests/unit/vorschauErsatz.test.ts`. |
| `fest/` | Handgeschriebene Stubs (Ausgangsfach, Katalogimport), werden nach dem Erzeugen über `db/` gelegt. |
| `beispiele/` | Dateien zum Einspielen: `kontoauszug.csv` (George-Form, passt auf die Beispielrechnungen), `katalog.001` (DATANORM mit Listen- und Nettopreis, Löschsatz, unbekannter Preisart und einer kaputten Zeile). |
| `routen.mjs` | Die Routenliste aus `navigation.ts` (`NAV`, `UNTER`) und die Zusätze (Akten, Zustände). |
| `werkzeug.mjs` | Gemeinsames: Browser, Breiten, hell/dunkel, Warten auf Ruhe. |
| `bilder.mjs` | Das Bildwerkzeug (oben). |
| `messungen.mjs` | Die Messungen (oben). |
| `fotos.mjs` | Fotografiert eine feste Liste von Routen je Rolle auf 375 / 390 / 834 / 1440 px (älter; für Vorher/Nachher `bilder.mjs`). |
| `AuthStub.tsx` | Ersetzt `AuthContext`. Gibt ein **stabiles** Objekt zurück — sonst laufen die Abos endlos neu auf. |
| `leer.ts` | Ersatz für Firebase, Supabase und Push. Nur Namen, keine Wirkung. |
| `messen.mjs` | Der Durchgang über seine Routen (Überlauf, Abschneiden, JS-Fehler). |
| `ueberlauf.mjs` | Routen, Breiten, `HARMLOS` und die Messung selbst — für `messen.mjs` und `ueberlauf.spec.ts`. |
| `schnell.mjs` | Eine Route auf einen Blick: ganzseitiges Bild und Breite der Seite, Fehler beim Rendern (`node tools/vorschau/schnell.mjs /time Mitarbeiter 390 /tmp/zeit.png`). |
| `ausschnitt.mjs` | Ein Element fotografieren, wahlweise nach einem Klick (`… ausschnitt.mjs <pfad> <rolle> <breite> <datei> <selektor> [höhe] [klick-selektor]`) — für Vorher/Nachher eines Bausteins. |
| `schriften.mjs` | Misst die Schrift jeder Seite je Rolle, Breite und Reiter (Größe, Schriftart, Gewicht, Klassen) und zählt die Größen je Schriftart (`… schriften.mjs <ziel.json> [filter]`). Für E97 entstanden: die Skala hält `tests/links/schriftskala.spec.ts` fest, hiermit sieht man, wo welche Größe steht. |
| `texte.mjs` | Liest den sichtbaren Text jeder Route (aufgeklappt) und meldet Formate zum Nachsehen: ISO-Datum, Dezimalpunkt, Monatsnamen, ungepolsterte Daten, ganze Stunden. Weiter gefasst als die feste Regel der Linkprüfung (`tests/links/schreibweise.ts`) — es meldet Kandidaten, keine Fehler. |
| `unterschrift.mjs` | Geht am Telefon den Schein bis zur Unterschrift durch und fotografiert das Feld, das große Blatt hoch und quer (`… unterschrift.mjs <ordner>`). Die Funktion prüft `SignaturePad.test.tsx`; das hier ist der Blick darauf. |

## Leistung je Seite (L11)

Die Attrappen zählen jeden Aufruf in `window.__datenaufrufe` (gesamt, je
Art, je Name). `tests/links/leistung.spec.ts` öffnet die Seiten des Monteurs
und die wachsenden Listen mit beiden Beständen und prüft: Datenaufrufe unter
dem Budget, mit dem großen Bestand nicht mehr als mit dem kleinen (sonst
fragt die Seite je Zeile nach), höchstens 8.000 gezeichnete Elemente im
Inhalt. Läuft mit `npm run pruefen:links` in der CI. Zeilen und Dauer je
Abfrage misst das nicht — die Attrappen filtern nicht —, dafür ist
`scripts/ui-umbau/messung.mjs` gegen den örtlichen Stapel da.

Die Stubs unter `db/` werden **erzeugt** und sind nicht eingecheckt
(`.gitignore`). Damit können sie nicht veralten, wenn die Datenschicht eine
Funktion dazubekommt. Meldet die Vorschau „does not provide an export
named …“, fehlt eine Form: in `FEST` ergänzen oder als Datei nach `fest/`.
