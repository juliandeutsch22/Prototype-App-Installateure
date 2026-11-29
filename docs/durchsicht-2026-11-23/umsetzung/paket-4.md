# Paket 4 — Kassakonto im Zahlungsstapel: Umsetzung

Stand 29.11.2026. Zweig `worktree-agent-aa5cf6c1b05e027c7`. Migration
`20261130040000_kassakonto_zahlungsstapel.sql` (im lokalen Stapel eingespielt, nachdem die neuen
Prüfungen am alten Stand rot waren; aus dem Bereich 20261130040000–049999 nur diese eine).
Grundlage: Plan Abschnitt 9 „Paket 4“ mit Vorgabe G-4, Entscheidung 10.4 vom 29.11.2026 und
`umsetzung/kanzlei-recherche.md`, K-1, Empfehlung a).

## Gebaut (je Kürzel: was, wo, Migration)

- **G-4** — das Geldkonto im BMD-Zahlungsstapel folgt der Zahlungsart.
  - **Kontozwecke je Betrieb** (K-1 a): `kassa` (Barzahlungen, Vorschlag **2700**, EKR 270),
    `karte` („Verrechnungskonto Kartenzahlungen“, Vorschlag **2790** — Praxis laut K-1: ein
    Verrechnungskonto auf Basis 2790; eine Kartenzahlung ist bis zur Auszahlung des Anbieters
    eine Forderung gegen ihn, kein Bankgeld), `zahlung_sonstige` („Verrechnungskonto sonstige
    Zahlungseingänge (Scheck, Gegenverrechnung)“, **kein Vorschlag** — kein EKR-Konto passt
    für Scheck und Aufrechnung zugleich). Migration: `buchungskonten_zweck_check` erweitert;
    die bestehende Regel `buchungskonten_satz_nur_bei_erloes` lässt keinen Steuersatz zu.
    Vorschläge werden wie bisher nur auf „Vorschlag einsetzen“ eingesetzt.
  - **Einstellungen › Kontenrahmen**, Karte „Zahlungen (eigener Stapel)“: drei Felder unter
    „Bankkonto“ (Feldregeln wie die übrigen Konten, kein Schalter nötig); je ein „i“ mit dem
    Grund und dem Satz „Kommt eine Art im Zeitraum vor, deren Konto hier fehlt, entsteht kein
    Zahlungsstapel“ (`src/features/settings/KontenrahmenView.tsx`).
  - **Suche der Einstellungen**: die Stichwörter des Kontenrahmens nennen dazu „Kassa,
    Kartenzahlungen, Scheck“ (`EinstellungenUebersicht.tsx`, `STICHWORTE`).
  - **Zahlungsstapel** (`buildBmdZahlungenCsv`, `src/features/invoices/bmdExport.ts`, Tabelle
    `GELDKONTO`): Überweisung → Bank, Bar → Kassa, Karte → Verrechnung Karte, Sonstiges →
    Verrechnung sonstige; Eingang „Geldkonto an Debitoren“, Rückzahlung „Debitoren an
    Geldkonto“. **Für „Karte“ ohne eigenes Konto gilt (Vorgabe G-4):** keine Datei, die Bank
    springt nicht ein — wie für jede Art ohne Konto. Das Bankkonto wird nur noch verlangt,
    wenn eine Überweisung (oder Mahnkosten ohne Geldweg) im Zeitraum liegt.
  - **Meldung**: „Für den Zahlungsstapel fehlt: Kassakonto (für Barzahlungen und
    Rückzahlungen in bar). Einzutragen in den Einstellungen unter Kontenrahmen; bis dahin
    entsteht keine Datei.“ — „Kontenrahmen“ als Link nach `/settings/konten` für Spitze und
    Buchhaltung (die Rollen der Unterseite), sonst als Wort (`InvoicesView.tsx`). Das „i“ am
    Knopf nennt „Geldkonto an Debitoren — Bank, Kassa oder Verrechnungskonto, je nach
    Zahlungsart“.
  - **Mahnkosten bar mitbezahlt** (Lücke im Ablauf, gefunden beim Bau): der Zahlungsdialog
    teilt einen Eingang in Rest und „Mahnkosten“; die Art des zweiten ist „Mahnkosten“, die
    Zahlungsart ging verloren und der Anteil buchte weiter auf die Bank. Neu:
    `zahlungseingaenge.geldweg` (nur bei `art = 'Mahnkosten'`, Werte der vier Zahlungsarten,
    Regel `zahlungseingaenge_geldweg_check`), gesetzt von `createZahlungAufgeteilt`
    (`src/lib/db/pg/zahlungen.ts`) aus der Art des Eingangs. Leer = Überweisung: Altbestand
    und Mahnkosten aus dem Kontoauszug (`kontoauszug_verbuchen`, kam über die Bank) buchen wie
    bisher. Die Zahlungsliste der Rechnung zeigt „Mahnspesen und Zinsen, bar“ / „…, mit Karte“
    / „…, „Sonstiges““; Überweisung ohne Zusatz wie bisher. Typ `Zahlungsweg` in
    `src/types/index.ts`.
  - Altdaten: nichts wird umgeschrieben. Eine ältere App-Fassung schreibt keinen Geldweg —
    ihre Eingänge buchen wie bisher (Regel 14).

## Prüfungen (Datei, Fälle, Gegenprobe: wie gesehen; „bleibt gleich“-Prüfungen)

- `tests/unit/bmdExport.test.ts`, „Zahlungsstapel: Geldkonto nach Zahlungsart (G-4)“, 13 Fälle:
  Bar → Kassa an Debitoren (kein 2800 in der Datei); Karte; Sonstiges; Rückzahlung bar/Karte/
  Sonstiges umgekehrt; ohne Kassakonto keine Datei und genau der Satz; ohne Kartenkonto keine
  Datei; ohne Konto für Sonstiges keine Datei; jedes fehlende Konto einmal; nur Bar braucht kein
  Bankkonto; Mahnkosten mit Geldweg Bar/Karte (auch Rückbuchung); Mahnkosten mit Geldweg Bar
  ohne Kassakonto keine Datei. **Gegenprobe gesehen:** am alten Stand 11 rot (Bankzeile bzw.
  Datei trotz fehlendem Konto), mit der Änderung grün. **Bleibt gleich:** ein Stapel aus
  Überweisung, Skonto, Mahnkosten ohne Geldweg, Rückzahlung und Umbuchung ohne die neuen
  Konten **Byte für Byte** wie bisher (am alten Stand grün, danach grün); mit allen Geldkonten
  bleibt die Überweisung Bank an Debitoren. Die bestehenden Fälle (Eingang/Rückzahlung/Skonto,
  „ohne Bank- oder Skontokonto keine Datei“, Mahnkosten, Umbuchung V7) unverändert grün.
- `tests/unit/belegReferenz.test.ts`: grün ohne `REFERENZ_SCHREIBEN` — `bmd-zahlungen.csv` und
  `bmd-buchungen.csv` der Referenz sind unverändert. Die Referenz enthält **keine** Bar- oder
  Kartenzahlung (zwei Überweisungen, ein Skonto); `docs/ui-umbau/referenz.json` ist nicht
  geändert.
- `tests/components/KontenrahmenView.test.tsx`, „Geldkonten für Bar, Karte und „Sonstiges““,
  4 Fälle: anlegen der drei Zwecke; hinterlegte Konten in den Feldern; Vorschlag setzt 2700 und
  2790, „Sonstiges“ bleibt leer, nichts gespeichert; bleibt gleich: der Vorschlag überschreibt
  ein eingetragenes Konto für „Sonstiges“ nicht. Gegenprobe: am alten Stand 4 rot.
- `tests/components/EinstellungenUebersicht.test.tsx`: die Suche „kassa“ findet genau den
  Kontenrahmen (Gegenprobe gesehen: mit den alten Stichwörtern rot).
- `tests/components/InvoicesView.test.tsx`: Barzahlung ohne Kassakonto → Knopf „Zahlungen und
  Skonto für BMD“ gesperrt, Satz nennt Kassakonto, „in den Einstellungen“ und den Link
  „Kontenrahmen“ → `/settings/konten` (am alten Stand rot: Knopf frei); Gegenprobe mit
  Kassakonto → frei, keine Meldung; Zahlungsliste „Mahnspesen und Zinsen, bar“, Überweisung
  ohne Zusatz (am alten Stand rot). Die übrigen 377 Fälle der Datei grün.
- `tests/supabase/kassakontoZahlungsstapel.test.ts` (neu, 8 Fälle): Kontenrahmen nimmt
  `kassa`/`karte`/`zahlung_sonstige` an (Rolle Buchhaltung), je Zweck eines, kein Steuersatz;
  bleibt gleich: erfundener Zweck abgewiesen; „Bar“ samt Mahnkosten über
  `createZahlungAufgeteilt` → Mahnkosten-Zeile `geldweg = 'Bar'`, Eingang ohne; von der
  Datenbank bis zum Stapel beide Zeilen auf 2700; bleibt gleich: Mahnkosten ohne Geldweg
  erlaubt; Geldweg an einem Nicht-Mahnkosten-Eingang und ein unbekannter Geldweg abgewiesen.
  **Gegenprobe gesehen:** vor der Migration 4 rot (Zweck-Regel, kein Geldweg); die beiden
  Abweisungen rot mit vorübergehend entfernter Regel `zahlungseingaenge_geldweg_check`
  (danach wieder eingespielt, die dabei entstandenen zwei Prüfzeilen des Prüfbetriebs
  `kassakonto-a` im lokalen Stapel entfernt). Legt Rechnungen über `rechnungAusstellen` an
  (läuft mit und ohne Paket 3, N-G-1).
- Datenbank „bleibt gleich“ (unter der Sperre, grün): `kontenrahmen`, `felder` (neue Spalte
  übersteht Hin- und Rückweg), `mahnkostenEinModell`, `kontoauszugVerbuchen`, und
  `mahnkostenUndRueckzahlung` in der Fassung des Hauptstands mit Paket 3 (vorübergehend samt
  `rechnungFuerPruefung.ts` in die worktree kopiert und wieder entfernt — die Fassung dieser
  worktree legt noch über `createInvoice` an, das der lokale Stapel nach Paket 3 abweist).
- `npx tsc --noEmit -p .` grün, `npm run -s lint` grün; voller Einheitslauf
  `TZ=Europe/Vienna vitest run`: 580 Dateien, 9142 Prüfungen bestanden, 0 fehlgeschlagen (vor der
  Suchprüfung; danach die Datei `EinstellungenUebersicht.test.tsx` einzeln grün, 17/17).

## Nicht gebaut / offen (je Kürzel mit Grund)

- **K-1 b) Importaufbau nach BMD NTCS** (Titelzeile mit BMD-Feldnamen `satzart;konto;gkonto;…`,
  `buchcode`, Steuercode-Vorschlag „1“ statt „M20“/„M00“, `buchsymbol` je Geldkonto,
  Kodierung Windows-1252/UTF-8, Einstellung „Debitorennummer für Kunden ohne eigene“): die
  Recherche ordnet ihn Paket 4 zu, er ändert aber **beide** Stapel und die Belegreferenz.
  Der Auftrag dieses Pakets hält Rechnungsstapel und Referenz ausdrücklich gleich — nicht
  gebaut. **Offen:** braucht ein eigenes Thema (eigener PR, Referenz bewusst neu schreiben).
- **Umbuchung Debitor an Debitor in zwei Zeilen über ein Verrechnungskonto `umbuchung`**: K-1
  begründet die zwei Zeilen mit der NTCS-Regel, dass `gkonto` ein Sachkonto sein muss — das
  gilt für den Aufbau aus b). Im heutigen Aufbau (`Sollkonto;Habenkonto;…;Kundennummer`) sind
  beide Kontospalten frei, die Umbuchung findet nur zwischen Rechnungen desselben Kunden statt
  (`guthaben_umbuchen`), und die eine Zeile Sammelkonto an Sammelkonto ist buchbar. K-1 belegt
  die zwei Zeilen für den heutigen Export also nicht als nötig — nicht gebaut, gehört zu b).
  Die Umbuchung bleibt, wie sie ist (Vorgabe „bleibt gleich“).
- **Für Paket 24 — was K-1 verlangt:**
  - *c) Anzahlung nach § 19 Abs 2 Z 1 lit a UStG:* die Anzahlungsrechnung bucht im
    Rechnungsstapel **nichts** mehr (bleibt im Ausgangsbuch); eine Zahlung darauf bucht im
    Zahlungsstapel **Geldkonto (nach Art, wie jetzt gebaut) an das Anzahlungskonto ihrer
    Steuerbehandlung mit dessen Steuercode/Satz am Zahlungstag**, Rückzahlung umgekehrt; die
    Umbuchung bei der Schlussrechnung bleibt (`bmdExport.ts`, „WIE DIE ANZAHLUNG IN DEN ERLÖS
    WANDERT“). Satz im Exportdialog für Kanzleien ohne Zahlungsstapel: „Zahlungen auf
    Anzahlungsrechnungen bucht die Kanzlei aus dem Kontoauszug auf ‚erhaltene Anzahlungen‘ —
    die Rechnungsnummer steht im Verwendungszweck.“ Prüfungen: unbezahlte Anzahlungsrechnung →
    keine Zeile (vorher eine mit Steuer); Zahlung → Geldkonto an Anzahlung mit Code;
    Schlussrechnung → Umbuchung unverändert.
  - *d) Einnahmen-Ausgaben-Rechnung und Istbesteuerung (G-13):* Einstellung „Buchhaltung und
    Umsatzsteuer“ mit drei Werten — (1) doppelte Buchhaltung, Soll (Vorgabe für jeden
    bestehenden Betrieb, alles wie heute); (2) doppelte Buchhaltung, Ist (Stapel wie 1, Satz
    „Die Kanzlei führt den Mandanten in BMD als Istversteuerer“); (3) Einnahmen-Ausgaben-
    Rechnung — kein Rechnungsstapel (Knopf nennt den Grund), stattdessen **Einnahmenstapel**:
    je Eingang Geldkonto (nach Art, wie jetzt gebaut) an Erlöskonto des Satzes der Rechnung mit
    Code und Satz, brutto; Rückzahlung umgekehrt; Skonto keine Zeile; Mahnkosten Geldkonto an
    Mahnkosten ohne Steuer; Umbuchung gleicher Satz keine Zeile, verschiedener Satz Erlös an
    Erlös; dazu die Liste „Einnahmen nach Zahlungstag“ (CSV: Datum, Rechnung, Kunde,
    Zahlungsart, Brutto, Netto, Steuer, Satz, Hinweis). Netto/Steuer je Eingang mit `cent` aus
    dem Satz der Rechnung. Prüfungen: Teilzahlung, Rückzahlung, Reverse Charge, Mahnkosten,
    Umbuchung gleicher/verschiedener Satz; bleibt gleich: alle drei Exporte mit Einstellung 1.
  - Paket 24 kann die Tabelle `GELDKONTO` und `zahlungseingaenge.geldweg` unverändert nutzen.
- **Offen (nicht stillschweigend entschieden):** der Wortlaut „Bankkonto (für Zahlungseingänge
  und Rückzahlungen)“ ist geblieben (bestehende Prüfung, bestehende Meldung), obwohl Bar- und
  Karteneingänge es nicht mehr brauchen; die Meldung erscheint nur noch, wenn eine Überweisung
  im Zeitraum liegt.

## Für das Zusammenführen (Edge Functions zu prüfen, Ausnahmen für Wächter anderer Pakete, Reihenfolge)

- **Reihenfolge der Auslieferung: Migration vor der App.** Die neue App schreibt bei einem
  aufgeteilten Eingang mit Mahnkosten die Spalte `geldweg`; ohne die Migration würde dieser
  Eingang abgewiesen. Umgekehrt (Migration zuerst, alte App) bleibt alles bedienbar.
- Nach dem Einspielen mit `psql` im lokalen Stapel: `notify pgrst, 'reload schema'` (sonst kennt
  die API die neue Spalte nicht). Im lokalen Stapel ist das schon geschehen.
- Keine Edge Function, kein `shared/` geändert; keine neue Datenbankfunktion, keine neue
  Zeilenschutz-Regel, keine neue Tabelle (Datenauskunft und Löschung unberührt — `geldweg` ist
  kein Personenbezug). Das Journal (`journal_protokollieren('zahlung', …)`) nimmt die neue
  Spalte mit, gewollt.
- Datenbankprüfungen zum Mitlaufen: `kassakontoZahlungsstapel`, dazu `kontenrahmen`, `felder`,
  `mahnkostenUndRueckzahlung`, `mahnkostenEinModell`, `kontoauszugVerbuchen`.
- Mögliche Konflikte: `src/features/invoices/InvoicesView.tsx` (Paket 3 ändert den
  Zahlungsdialog; meine Stellen: Meldung „Für den Zahlungsstapel fehlt“, „i“ des
  Zahlungsstapels, Zeile der Zahlungsliste „Mahnspesen und Zinsen“), `src/types/index.ts`
  (Typ `Zahlungsweg` vor `Zahlungseingang`, Feld `geldweg`), `tests/components/InvoicesView.test.tsx`.
- Für ein Funktionsinventar (Paket 1/8): drei neue Felder `k-kassa`, `k-karte`, `k-sonstige`
  und ein Link „Kontenrahmen“ in der Meldung; nichts entfernt.
- Ältere Fassung im Gerät: rechnet den Zahlungsstapel bis zum Neuladen nach dem alten Stand
  (Bar auf die Bank) — erledigt sich mit dem Neuladen.

## Nachzug Handbuch (Text, Abschnitt), Stand (Text für einen neuen Abschnitt), Grenzen-Dokument (Grenze mit Grund)

**Handbuch** (`docs/handbuch/handbuch.html`, Bereich Rechnungen/Geld, neuer Block nach
„BMD: Kundennummer und Zahlungsstapel“, Kennzeichen „behoben“, „wer“: Buchhaltung,
Geschäftsführung · Einstellungen › Kontenrahmen):

> **Kassa, Karte und „Sonstiges“ im Zahlungsstapel.** Der Zahlungsstapel für BMD bucht jede
> Zahlung auf das Geldkonto ihrer Art: Überweisung auf die Bank, Bar auf die Kassa, Karte auf
> das Verrechnungskonto für Kartenzahlungen, „Sonstiges“ (Scheck, Gegenverrechnung) auf das
> Verrechnungskonto für sonstige Zahlungseingänge; Rückzahlungen umgekehrt. Die drei Konten
> stehen in den Einstellungen unter Kontenrahmen, Karte „Zahlungen“; der Vorschlag setzt 2700
> (Kassa) und 2790 (Karte) ein, für „Sonstiges“ keinen — welches Konto dafür gilt, sagt die
> Kanzlei. **Bis das Kassakonto eingetragen ist, entsteht für einen Zeitraum mit Barzahlungen
> keine Datei**; ebenso für Karte und „Sonstiges“ ohne ihr Konto. Der Knopf ist dann grau, und
> die Meldung nennt das fehlende Konto mit dem Weg zum Kontenrahmen. Ein Betrieb ohne diese
> Konten, der nur Überweisungen hat, bekommt seinen Stapel wie bisher. Werden mit einer
> Zahlung Mahnspesen und Zinsen bar mitbezahlt, gehen auch sie auf die Kassa (die Liste der
> Zahlungen zeigt „Mahnspesen und Zinsen, bar“); früher erfasste und aus dem Kontoauszug
> verbuchte gelten als Überweisung. Auszahlung und Spesen des Kartenanbieters bucht die
> Kanzlei aus dessen Abrechnung.

Zusätzlich im bestehenden Satz (Z. 4276, „Zahlungen und Skonto für BMD“) nichts zu ändern; im
Abschnitt der offenen Kanzleipunkte (Z. 6227/3874) bleibt „BMD-Importdefinition“ offen.
Stempel: Zahl der Prüfungen nach dem vollen Lauf.

**Stand** (`docs/stand-2026-10-03.md`, neuer Abschnitt „Durchsicht 23.11.2026 — Paket 4“):
erledigt **G-4** — Geldkonto im BMD-Zahlungsstapel nach Zahlungsart (Bank, Kassa,
Verrechnung Karte, Verrechnung sonstige); neue Kontozwecke `kassa` (Vorschlag 2700), `karte`
(2790), `zahlung_sonstige` (ohne Vorschlag); fehlt das Konto einer vorkommenden Art, keine
Datei mit Meldung und Link zum Kontenrahmen; Mahnkosten-Anteil behält seinen Geldweg
(`zahlungseingaenge.geldweg`). Migration `20261130040000`. Nicht gebaut: K-1 b (Importaufbau
NTCS) und die zweizeilige Umbuchung (gehört zu b), K-1 c/d (Paket 24).

**Grenzen** (`docs/grenzen-durchsicht-2026-10-24.md`):
- „Mahnspesen und Zinsen, die vor dem 30.11.2026 erfasst wurden, buchen im Zahlungsstapel als
  Überweisung, auch wenn sie bar kamen“ — Grund: Altdaten (der Geldweg wurde nicht
  festgehalten; nichts wird umgeschrieben).
- „Auszahlung und Spesen des Kartenanbieters sowie die Weiterbuchung von den
  Verrechnungskonten (Karte, Sonstiges; bei Gegenverrechnung Verbindlichkeit an Forderung)
  bucht die Kanzlei“ — Grund: liegt bei jemand anderem (Abrechnung des Anbieters und Kreditor
  kennt Senklot nicht).
- „Kontonummern für Kassa (2700) und Karte (2790) sind Vorschläge, eingesetzt nur auf
  Anforderung; für ‚Sonstiges‘ gibt es keinen“ — Grund: liegt bei jemand anderem (Kontenplan
  der Kanzlei; kein EKR-Konto passt für Scheck und Aufrechnung zugleich).
- Bestehende Grenze „BMD-Stapel vorgebaut bis zum Importtest“ bleibt — Grund: liegt bei
  jemand anderem (BMD-Mandant und Importdefinition der Kanzlei).
