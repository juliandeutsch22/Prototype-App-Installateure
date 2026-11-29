# Paket 1 — Wächter zuerst, Rückfälle beheben: Umsetzung

Stand 29.11.2026. Grundlage: `plan.md` Abschnitt 9 „Paket 1“, Vorgaben aus der
Gegenprüfung, Entscheidungen E-B1 und E-B2 (Abschnitt 10.5), Bericht 13
Auflagen 5 und 6. Fünf Migrationen im Zeitbereich 20261130010000–…029999.

## Gebaut (je Kürzel: was, wo, Migration)

| Kürzel | Was | Wo | Migration |
|---|---|---|---|
| **Z-15** | Wächter Textersatz: liest die Migrationen in Reihenfolge, schlägt an, wenn eine Funktion nach einem Textersatz (`pg_get_functiondef` + `replace`, beide Schreibweisen des Ziels) noch einmal mit `create function` definiert wird. Ausnahmeliste `BEWUSSTE_NEUFASSUNGEN` mit Grund; jeder Eintrag muss gebraucht werden und seine Funktion in der Tabelle „muss enthalten“ stehen. Tabelle „Funktion → muss enthalten“ gegen die Datenbank: `urlaub_entscheiden`, `urlaub_kuerzen` → `urlaubstage_person`; `app.baustelle_abschluss_zaehlen` → `scheine_verrechnet_kern`; `rechnung_anlegen` → `ruest_position`, `material_je_ausgabe` (Auflage 6); `person_auskunft` (6 Merkmale) und `person_loeschen` (8 Merkmale) — je die Tabelle eines der jüngsten Textersätze; dazu `zeit_korrektur_entscheiden` → `app.monatsabschluss_korrektur`, `zeitkonto_salden` → `app.zeitkonto_monate_gemerkt(` (Papier 1) | `tests/unit/migrationenTextersatz.test.ts`, `tests/supabase/funktionMussEnthalten.ts`, `tests/supabase/schema.test.ts` (neuer Block) | — |
| **Z-2** | `urlaub_entscheiden` und `urlaub_kuerzen` rechnen über `app.urlaubstage_person` (Textersatz am Endstand). „Gestrichener Tag ist Arbeitstag“ lässt einen Tag gelten, an dem eine Zeile dieses Antrags steht (Vorgabe Z-2). Lesende Abfrage für den Bestand: `public.urlaub_abweichungen_seit_z2()` — genehmigte ganztägige Anträge seit 16.11.2026 mit `zu_viel` (gebucht, aber kein Arbeitstag nach dem Verlauf) und `fehlend` (Arbeitstag, nicht gebucht, an dem Tag auch sonst nichts); nur `service_role`, schreibt nichts um | Migration | `20261130010000_urlaub_tage_nach_verlauf.sql` |
| **Z-1** | `app.monat_abgeschlossen_sperre` lässt ein UPDATE durch, das außer `is_billed`, `invoice_number`, `updated_at`, `satz` nichts ändert (Vergleich `to_jsonb(new) - Spalten`). `baustelle_umnummern` setzt den Merker `app.monatsabschluss_umnummern` nur um sein UPDATE der Buchungen und leert ihn gleich danach; die Sperre gibt damit zusätzlich `project_number` frei. Im abgeschlossenen Monat rechnen `nacht_setzen` und die Baustellenkennung nicht nach, solange Tag, Zeiten, Stand, Abwahl bzw. Nummer bleiben; offene Monate wie bisher. Die Kennung hält ein eigener Auslöser `time_entries_baustelle_im_abschluss` (Eigentümerrechte, sortiert direkt hinter `time_entries_baustelle`): `app.baustelle_aufloesen` läuft mit den Rechten des Aufrufers und darf `app.monat_abgeschlossen` nicht fragen | Migration | `20261130011000_monatsabschluss_verrechnung.sql` |
| **N-Z-1** (E-B1) | `satz` in der Ausnahme; `app.satz_setzen` rechnet im abgeschlossenen Monat nur neu, wenn `satz` ausdrücklich geleert wurde (`app.satz_nachziehen`) oder Person/Tag wechseln (nur über Korrekturantrag oder Dienst möglich). Einstufung ändern geht nach dem Abschluss wieder; eine Berichtigung des Lehrbeginns zieht den Satz unverrechneter Oktoberstunden nach (`lj2` → `lj3`, wie heute) | Migration | `20261130011000` |
| **S-1, M-1, N-S-1** | `baustellen_liste`, `lager_liste`, `anforderungen_laufend`, `wartungen_faellig_stand`, `lager_frei`, `lager_knapp`: Betrieb `coalesce(app.betrieb(), app.supportbetrieb())`, `app.darf(…)` bleibt — alle in derselben Migration. `startseite-forderungen` nimmt den Betrieb aus dem Rumpf (`betrieb.ts`, `betriebFuer`), ersatzweise aus dem Token; gelesen wird mit dem Token der Person; ohne angemeldete Person (kein Token, Token ohne `sub`) weiter 401. App: `startseiteForderungen(heute, user.companyId)` | Migration, `supabase/functions/startseite-forderungen/{index,betrieb}.ts`, `src/lib/db/forderungen.ts`, `src/features/dashboard/start/laden.ts` | `20261130012000_support_einblick_listen.sql` |
| **S-13** | `schein_verrechnung`: Betrieb `coalesce(app.arbeitsbetrieb(), app.lesebetrieb(), app.supportbetrieb())`, Rollenprüfung um `app.support_liest(betrieb)`, Rechnungen daran wie die Tabelle `invoices` (dort liest der Support). `retoure_rahmen`, `kommissionsartikel_im_lager`: Betrieb `app.arbeitsbetrieb()`, Zugang `app.betriebsmitglied(…) or app.support_schreibt(…)`. `anforderung_aus_lager`, `anforderung_zurueckziehen`, `retoure_annehmen`: Zeile gegen `coalesce(app.lesebetrieb(), app.arbeitsbetrieb())` | Migration | `20261130012000` |
| **N-S-4 (Teil)** | Jede Rollenprüfung der in Paket 1 angefassten Funktionen als `… is not true` bzw. mit `coalesce(…, false)`: die fünf Lagerwege, `retoure_rahmen`, `anforderungen_laufend` (`alle`), `baustelle_umnummern`, `public.ausgegebenes_material` | Migrationen | `…011000`, `…012000`, `…014000` |
| **S-10, M-16 (Support)** | Wächter Support-Einblick: jede Funktion aus `LESENDE_FUNKTIONEN` steht in genau einer Liste — `LAEUFT_IM_EINBLICK` (mit angelegten Zeilen dasselbe Ergebnis wie der Administrator, nicht leer) oder `VERSCHLOSSEN` mit Grund (Prüfung: bleibt abgewiesen bzw. nicht das Ergebnis des Administrators; `eigenes` für Funktionen des eigenen Kontos oder der Plattform). Einträge „verschlossen“ auch für `baustelle_verwendung`, `baustelle_abschluss_lage`, `artikel_verwendung`, `retoure_rahmen` (Auflage 5) | `tests/supabase/supportEinblickWaechter.test.ts` | — |
| **L-2, M-16 (Zeilengrenze)** | Wächter: jeder `.rpc(` einer Funktion mit Zeilenmenge (letzte Definition `returns setof/table`) blättert (`.range(`/`rpcAlle`) oder hat einen Eintrag mit Grund; „begrenzt im Rumpf“ nennt die Stelle, die Prüfung sucht sie in der Definition. Die sieben Hüllen mit veränderlichem Namen (Bericht 7) sind erfasst, dazu `rpcAlle` selbst; eine neue ist rot. `scheine_verrechnet` steht mit Grund in der Liste, `ausgegebenes_material` nicht | `tests/unit/funktionsgrenzen.test.ts` | — |
| **L-1, M-2, N-L-1** | Helfer `rpcAlle` in `kern.ts` (Seiten zu `SEITE`, bis eine Seite nicht voll ist). `ausgegebenesMaterial` (Rechnungsvorschau), `ausgegebenesMaterialGesamt` (Nachkalkulation) und `scheinEinkaufspreise` blättern; die beiden Materialaufrufe entdoppeln über Art und `beleg_id`. Eindeutige Reihenfolge: `ausgegebenes_material_gesamt` … `a.beleg_id`, `schein_einkaufspreise` `order by wm.work_sheet_id, wm.id` | `src/lib/db/pg/kern.ts`, `materialOrders.ts`, `workSheets.ts`, Migration | `20261130013000_material_eindeutige_reihenfolge.sql` |
| **A-1, P-10** (E-B2) | `app.baustelle_abschluss_zaehlen`: Scheine über `app.scheine_verrechnet_kern`; Stunden und Material auf einer Pauschal-/Einheitspreisbaustelle mit gültiger Schlussrechnung (weder Anzahlung noch Teil) 0; neuer Schlüssel `nach_schlussrechnung` `{scheine, minuten}` — was nach der jüngsten Schlussrechnung dazukam (Schein ohne Abdeckung, unterschrieben nach der Rechnung oder datiert nach ihrem Leistungsende; unverrechnete Stunden nach Leistungsende oder nach der Ausstellung), sonst `null`. Rückgabeform sonst gleich. Oberfläche: eigene Zeile im Abschluss-Dialog „Nach der Schlussrechnung dazugekommen: … — gilt mit der Pauschale als verrechnet. War es Zusatzarbeit: Rechnung stellen“, ohne Sperre, Knopf bleibt „Abschließen“ | Migration, `src/lib/db/pg/projects.ts` (`nachSchlussrechnung`), `src/features/projects/abschlussPunkte.ts` (`nachSchlussText`), `BaustelleAbschliessen.tsx` | `20261130014000_baustelle_abschluss_wie_rechnung.sql` |
| **N-S-2** | Kern `app.ausgegebenes_material_kern(betrieb, baustelle, bis)` ohne Token-Bezug (Rumpf Wort für Wort aus dem Endstand); der Zähler nimmt ihn mit dem Betrieb der Baustelle. `public.ausgegebenes_material` ruft denselben Kern und prüft wie bisher (nur Mitglied, das Rechnungen schreibt) — dem Support bleibt der direkte Aufruf verschlossen | Migration | `20261130014000` |
| **N-L-2** (Schritt 0) | `docs/DEPLOYMENT.md`, Abschnitt 1 Punkt 5: wo der Wert steht (*Project Settings → Data API → Settings → „Max rows“*), Tabelle mit „noch abzulesen“, warum `config.toml` das Projekt nicht erreicht, und dass der Code sich auf keinen Wert verlässt (Bedingung: mindestens 500 = `SEITE`) | `docs/DEPLOYMENT.md` | — |

## Prüfungen (Datei, Fälle, Gegenprobe: wie gesehen; „bleibt gleich“-Prüfungen)

| Datei | Fälle | Gegenprobe (selbst gesehen) |
|---|---|---|
| `tests/unit/migrationenTextersatz.test.ts` (5) | keine unbemerkte Neudefinition; Ausnahmen gebraucht und begründet; jede Ausnahme in „muss enthalten“; Gegenprobe beider Schreibweisen + Kommentar; findet überhaupt Ersätze | Ohne den Eintrag für `urlaub_entscheiden` rot: „Textersatz in 20261116020000…, neu definiert in 20261116030000…“ — genau ein Fund, wie im Prüfbericht |
| `tests/supabase/schema.test.ts`, Block „Funktion → muss enthalten“ (8) | je Funktion die Merkmale am Endstand | Mit dem Endstand vor `20261130010000` (alte Rümpfe eingespielt) rot für `urlaub_entscheiden`, `urlaub_kuerzen`; `baustelle_abschluss_zaehlen` rot bis `20261130014000`; danach alle grün |
| `tests/supabase/urlaubMitVerlauf.test.ts` (7, neu) | genehmigen über den Tag der Änderung wie die Vorschau der App (`urlaubsTage`), zurücknehmen; umgekehrt (Mo–Mi → Mo–Fr) und Donnerstag streichen; kürzen; Tag ohne Soll und ohne Zeile nicht streichbar; Bestandsabfrage nennt und schreibt nicht um, ist für Konten gesperrt | Ohne Migration 5 rot. **Bleibt gleich** (in beiden Fassungen grün): „unter dem Fehler gebuchter Tag lässt sich streichen“, „ohne Verlauf dieselben Tage“. Dazu 47 Fälle in `urlaubKuerzen`, `urlaub`, `urlaubEntscheidenGleichzeitig`, `urlaubVierAugen`, `urlaubszaehler`, `dezemberHalbtage` grün |
| `tests/supabase/monatsabschluss.test.ts`, neuer Block (10) | ausstellen — jede andere Spalte unverändert, auch nach geänderter Nachtzeit und Einstufung; stornieren und aufheben; umnummern; in derselben Transaktion nach dem Umnummern kein freies Ändern (23514); Einstufung ändern geht; Lehrbeginn zieht den Satz nach (E-B1) | Ohne Migration 8 rot (23514). Teil-Gegenprobe: nur mit der alten `nacht_setzen` rot („is_night_work“ kippt) — die Ausnahme allein reicht nicht. **Bleibt gleich:** Büro ändert Kommentar, Baustelle, Notdienst, Ende, Nacht, Satz+Kommentar → 23514, löscht → 23514; Anlegen auch verrechnet → 23514; offener Monat rechnet das Nacht-Kennzeichen nach wie bisher; der Monteur setzt `is_billed` nicht (heute 23514, danach 42501 von der Rollenprüfung); die 9 bisherigen Fälle der Datei |
| `tests/supabase/supportAnsehenListen.test.ts`, neuer Block (3) | mit „ansehen“ dasselbe wie der Administrator für die vier Listen, `lager_frei`, `lager_knapp`, `schein_verrechnung` — und nicht leer; Monteur sieht in „Laufend“ nur seine; nach Widerruf 42501 oder leer | Ohne Migration rot (42501 / leer); Widerruf in beiden grün |
| `tests/supabase/supportArbeitetMit.test.ts`, neuer Block (6) | mit „ansehen“ ändert keiner der fünf Lagerwege eine Zeile (echte Zeilen); mit „mitarbeiten“: Rahmen wie der Betrieb, ausgeben, zurückziehen, Rückgabe annehmen (Bestand +1), Lagerführung Rückfrage + Ausführen | Ohne Migration die fünf „mitarbeiten“-Fälle rot („veraltet“ bzw. 42501); „ansehen“ in beiden grün |
| `tests/unit/startseiteForderungenBetrieb.test.ts` (4, neu) | Plattformkonto im Einblick: Betrieb aus dem Rumpf; ohne Angabe der des Tokens; ohne Anmeldung keiner (auch mit Angabe, auch mit dem öffentlichen Schlüssel); unsinnige Angabe zählt nicht | Mit der früheren Regel (nur Token) rot |
| `tests/supabase/startseiteForderungen.test.ts`, neuer Fall | im Einblick dieselben Zahlen wie die Leitung; ohne Einblick und für fremden Betrieb leer; Betriebskonto mit fremder Angabe sieht nichts Fremdes | **Hier nicht gelaufen** — die Edge Function läuft im Stapel aus dem Hauptzweig; beim Zusammenführen laufen lassen (mit der alten Function rot: 401) |
| `tests/unit/funktionsgrenzen.test.ts` (5, neu) | ungeblättert nur mit Grund; Hüllen erfasst und vorhanden; Ausnahmen gebraucht, „begrenzt“ steht im Rumpf; die drei Funktionen aus L-1/N-L-1 ohne Ausnahme; findet überhaupt Aufrufe | Vor Schritt 7 mit 42 begründeten Einträgen rot für genau `ausgegebenes_material`, `ausgegebenes_material_gesamt`, `schein_einkaufspreise` |
| `tests/supabase/ausgegebenesMaterialGesamt.test.ts`, neuer Block (4) | 1.200 Ausgaben über zwei Baustellen (1.100/100): roher Aufruf genau 1.000; Nachkalkulation alle, je Baustelle; Rechnungsvorschau alle 1.100, keine doppelt; Einkaufspreise aus 1.100 Scheinzeilen gewichtet | Mit dem alten Aufruf 3 rot (1.000 statt 1.100; Preis 2 statt 2,18). **Bleibt gleich:** `ausgegebenesMaterial`, `materialKleineLuecken`, `nachkalkulationBuendel` (tests/supabase), `materialVerrechnetJeAusgabe`, Einheiten `materialkosten`, `nachkalkulation`, `rechnungMaterialJeAusgabe`, `NachkalkulationView` |
| `tests/supabase/baustelleAbschliessen.test.ts`, zwei neue Blöcke (10) | P-10 (1) Regie-Schein ohne Material im abgerechneten Zeitraum (Regel 3) → 0; (2) Ersatzschein → 0; (3) Pauschal mit Schlussrechnung → 0/0/0 und danach Schein + 8,5 h in `nach_schlussrechnung` {1, 510}; N-S-2: „ansehen“ abgewiesen, „mitarbeiten“ Lage = Spitze und Abschluss geht, direkter `ausgegebenes_material` bleibt 42501 | Ohne Migration rot: die drei P-10-Fälle, „mitarbeiten“. **Bleibt gleich** (beide grün): wirklich offener Schein mit Material zählt (1); Pauschale nur mit Anzahlung zählt (1 / 510); Projektleitung fremder Baustelle `null` bei allen vier Schlüsseln und beim neuen; Material nur für die Spitze (eigene Baustelle der PL: `null`); die 9 bisherigen Fälle |
| `tests/components/BaustelleAbschliessen.test.tsx` (4, neu) | Zeile mit Schein und Stunden und dem Weg zur Rechnung, ohne Sperre; Wortform; ohne Dazugekommenes oder ohne Schlüssel (ältere Datenbank) keine Zeile; Offenes weiter mit „Trotzdem abschließen“ | Ohne `nachSchlussText` 2 rot |
| `tests/supabase/supportEinblickWaechter.test.ts` (90 + 1 Erkundung, neu) | Vollständigkeit (jede der 99 Funktionen aus `LESENDE_FUNKTIONEN` in genau einer Liste, mit Angaben); 32 „läuft im Einblick“ (mit angelegten Zeilen dasselbe wie der Administrator, nicht leer); 57 „bleibt verschlossen“ (abgewiesen oder nicht das Ergebnis des Administrators), dazu 10 `eigenes` (Konto/Plattform) | Mit den Fassungen von vor `20261130012000` (unter der Sperre eingespielt, danach die Migration wieder) rot für genau `baustellen_liste`, `lager_liste`, `lager_frei`, `lager_knapp`, `anforderungen_laufend`, `wartungen_faellig_stand`, `schein_verrechnung`; mit der Migration alle grün. `WAECHTER_ERKUNDEN=1 WAECHTER_DATEI=…` schreibt je Funktion Administrator/Support in eine Datei |

Weitere „bleibt gleich“-Läufe (alle grün): Schritt 3 — `baustelleUmnummern`, `nachtstunden`,
`nachtzeitUndUeberstunden`, `lehrlinge`, `verrechnetFest`, `alteBaustellennummer`, `m06Zeit`,
`ruecklauf`, `verlaeufe`, `abwesenheitenOhneUmweg`, `aenderungsjournal`, `arbeitAmSchultag`,
`jugendschutz`, `kjbgWegzeit`, `unverrechneteStunden`, `rechnungInEinemZug`, `stornorechnung`
(85 + 134). Schritt 5 — `baustellenListe`, `lagerListe`, `anforderungenLaufend`,
`wartungenFaelligStand`, `mandantenTrennung`, `supportzugang`, `retoureAnnahme`, `teilmengen`,
`lagerfuehrungAmArtikel`, `lagerFreiJeArtikel`, `ausgelaufenNichtKnapp`,
`eingeladenReserviertNicht`, `lagerorte`, `materialAblaufLuecken`, `ruestlisteReserviert`,
`scheinErsatz`, `retoureAusAnforderung`, `retoureWer`, `scheineUnverrechnet`, `schmaleAbfragen`,
`anforderungStatusR7` (287). Schritt 8 — `lagerorte`, `materialAblaufLuecken`,
`materialVerrechnetJeAusgabe`, `ruestlisteFehlmenge`, `unverrechnetPauschale`,
`materialKleineLuecken`, `supportzugang`, `supportArbeitetMit`, `mandantenTrennung`, `rechte`
(209).

## Nicht gebaut / offen (je Kürzel mit Grund)

- **N-L-2, der Wert selbst:** ohne Zugang zum gehosteten Projekt nicht ablesbar (liegt beim
  Betreiber). `DEPLOYMENT.md` sagt wo und wie; die Zeile steht auf „noch abzulesen“. Der Code
  verlässt sich auf keinen Wert (`rpcAlle`, `abfragen`).
- **Z-2, „dem Betrieb nennen“:** die Abfrage `urlaub_abweichungen_seit_z2()` liefert der
  Betreiber (Dienstschlüssel, SQL-Editor) einmal nach dem Einspielen; er sagt es den betroffenen
  Betrieben, die dort über „Kürzen“/„Zurücknehmen“ berichtigen. Eine Anzeige in der App ist nicht
  gebaut — der Plan verlangt eine lesende Abfrage, keine Oberfläche; Altdaten werden nicht
  umgeschrieben (Regel 10).
- **E-B1, Korrekturantrag im abgeschlossenen Monat:** der Satz rechnet dort nur neu, wenn Person
  oder Tag wechseln oder er geleert wurde — bisher rechnete jede Korrektur (auch nur des Endes) ihn
  nach. Weil ein gewöhnlicher Einstufungswechsel ab heute gilt und Berichtigungen von Lehrbeginn
  und Lehrzeit den Satz leeren, ergibt das denselben Wert; benannt, weil es dem Wortlaut von E-B1
  („nur dann neu, wenn ausdrücklich geleert“) folgt und Person/Tag als Eingaben des Satzes ergänzt.
- **Offen — Frage an den Auftraggeber:** `nach_schlussrechnung` zählt Scheine und Stunden (E-B2),
  kein Material, das nach der Schlussrechnung ausgegeben wurde. E-B2 nennt nur Scheine und
  Stunden; Material ließe sich im selben Schlüssel ergänzen.
- **L-1, `schein_einkaufspreise`:** die Funktion gibt keine Kennung je Zeile zurück; entdoppelt
  wird deshalb nicht (die Reihenfolge Schein, Materialzeile ist eindeutig; die Zeilen eines
  unterschriebenen Scheins sind eingefroren — eine Verschiebung zwischen zwei Seiten bräuchte einen
  zwischendurch unterschriebenen Schein mit kleinerer Kennung). Eine zusätzliche Spalte hätte die
  Rückgabe geändert (Regel 14) und war nicht nötig.
- **Neue Befunde des Wächters Support-Einblick — nicht gebaut** (nicht in Paket 1, Grundsatz 2 /
  Regel 8; je mit „Offen“ im Grund des Eintrags, damit sie nicht als gewollt gelten). Für eine
  Entscheidung vorzulegen, ob der Support sie im Einblick sehen soll:
  - `baustelle_materialstand` (Materialstand der Baustellenakte): die Rollenprüfung schließt
    „ansehen“ aus und antwortet leer, obwohl der Support die Anforderungen über die Tabelle sieht.
  - `bestellvorschlaege`: 42501 für „ansehen“ (Verwaltung und Leitung), obwohl der Support die
    Einkaufsliste sieht (K7b).
  - `ruest_angefordert`: nimmt den Betrieb nur aus dem Token — im Einblick leer; die Rüstliste
    zeigt dem Support dann keine angeforderten Mengen.
  - `offene_lieferantenartikel`, `befehl_stand`, `schlussrechnungen_ohne_abzug`: Betrieb nur aus
    dem Token — im Einblick abgewiesen bzw. leer; mit „mitarbeiten“ nicht geprüft.
  Wie S-1 könnten sie ein still gebrochener Teil der Zusage „sieht den Betrieb wie ein
  Administrator“ sein; ob die Zusage sie meint, ist fachlich zu entscheiden.
- Die Einteilung „verschlossen“ der übrigen Funktionen folgt dem heutigen Verhalten und der
  Zusage (Zeit/Urlaub/Krankenstand, Angebote, Rechnungen schreiben, Nachrichten, Datenschutz,
  Vorschau einer Handlung, Schreiben); keine davon wurde geöffnet oder geschlossen.

## Für das Zusammenführen (Edge Functions zu prüfen, Ausnahmen für Wächter anderer Pakete, Reihenfolge)

- **Edge Function `startseite-forderungen`** ist geändert (neue Datei `betrieb.ts` daneben,
  kein `shared/`). Beim Zusammenführen: `node scripts/edge-shared-uebernehmen.mjs`,
  `supabase functions serve`, dann `tests/supabase/startseiteForderungen.test.ts` ganz (der neue
  Fall „im Einblick …“ ist hier nicht gelaufen; die drei alten müssen unverändert grün bleiben,
  „ohne Anmeldung nichts“ weiter 401).
- **Reihenfolge der Migrationen:** 010000 (Z-2) → 011000 (Z-1) → 012000 (Support) → 013000
  (Reihenfolge Material) → 014000 (Abschluss). Unabhängig voneinander einspielbar; 014000 nach
  012000 nur, weil beide den Support betreffen.
- **Wächter Textersatz — Eintrag für eine bewusste Neufassung** (Paket 3 `rechnung_anlegen`,
  Paket 22 `person_auskunft`, Paket 26 `person_loeschen`; jede weitere Funktion, die per
  Textersatz gewachsen ist — seit Paket 1 auch `baustelle_umnummern`, die Lager-/Listenfunktionen
  aus `20261130012000`, `ausgegebenes_material_gesamt`, `schein_einkaufspreise`). Wird eine davon
  mit `create or replace function` neu geschrieben, ist `tests/unit/migrationenTextersatz.test.ts`
  bestimmungsgemäß rot. Dann in `BEWUSSTE_NEUFASSUNGEN` genau so eintragen:
  ```ts
  {
    funktion: 'public.rechnung_anlegen',                 // Schema.Name, klein, ohne Argumente
    migration: '20261130020000_rechnung_anlegen_….sql',  // die Datei MIT der Neufassung
    grund: 'Neufassung vom Endstand (\\sf, Regel 13) für G-5/G-6/G-16; die Merkmale aller '
      + 'früheren Ersätze (ruest_position, material_je_ausgabe) stehen in funktionMussEnthalten.ts',
  },
  ```
  Voraussetzungen, die der Wächter prüft: die Funktion hat eine Zeile in
  `tests/supabase/funktionMussEnthalten.ts` (für `rechnung_anlegen`, `person_auskunft`,
  `person_loeschen` schon da — neue Ersätze tragen dort ihr Merkmal nach), der Grund ist länger als
  40 Zeichen, und der Eintrag wird gebraucht. Ob dabei nichts verloren ging, zeigt
  `tests/supabase/schema.test.ts` („Funktion → muss enthalten“) gegen die Datenbank.
- **Paket 18 (A-6, P-12)** fasst `app.baustelle_abschluss_zaehlen` noch einmal: auf dem Stand von
  `20261130014000` aufsetzen (`\sf`), Schlüssel `nach_schlussrechnung` und
  `app.ausgegebenes_material_kern` behalten; „muss enthalten“ prüft `scheine_verrechnet_kern`.
- **Wächter Zeilengrenze:** neue Funktionen mit Zeilenmenge anderer Pakete brauchen `rpcAlle`,
  `.range(` oder einen Eintrag in `AUSNAHMEN` (bei „begrenzt im Rumpf“ mit der Stelle).
- **Wächter Support-Einblick:** jede neue lesende Funktion (Regel 12) braucht einen Eintrag in
  `LAEUFT_IM_EINBLICK` (mit Angaben in `AUFRUFE` und angelegten Zeilen) oder in `VERSCHLOSSEN`
  mit Grund. Pakete, die eine Funktion aus `LESENDE_FUNKTIONEN` entfernen oder umbenennen,
  tragen sie hier nach (der Wächter meldet „nicht (mehr) lesend“).
- **Prüfläufe in dieser Arbeitskopie:** `tsc` und `lint` grün; Einheitslauf 9.137 bestanden,
  2 fehlgeschlagen unter Last (`tests/unit/appZeichen.test.ts` „icon-512 … runde Ecken“,
  `tests/components/PlattformLot.test.tsx` „Bereichswechsel“ — je an der 5-s-Frist; beide Dateien
  unberührt, einzeln 39/39 grün, vgl. L-13). Datenbankprüfungen des Pakets und die genannten
  „bleibt gleich“-Dateien unter der Sperre grün; `startseiteForderungen.test.ts` hier nicht
  (Edge Function aus dem Hauptzweig).
- **Älterer App-Stand (Regel 14):** keine Signatur geändert. `baustelle_abschluss_lage` hat einen
  Schlüssel mehr (ältere App liest ihn nicht); `startseite-forderungen` nimmt den Rumpf ohne
  `betrieb` wie bisher.

## Nachzug Handbuch (Text, Abschnitt), Stand (Text für einen neuen Abschnitt), Grenzen-Dokument (Grenze mit Grund)

**Handbuch** (`docs/handbuch/handbuch.html`; Stempel der Prüfungen beim Zusammenführen neu zählen):

- Abschnitt „Monatsabschluss“ (bei `#paket4a`, nach „… Ohne Modul Korrekturanträge bleibt nur
  das Wiederöffnen durch das Büro.“) anhängen: „Rechnungen über Stunden eines abgeschlossenen
  Monats lassen sich ausstellen, stornieren und das Storno aufheben; eine Baustelle mit Buchungen
  darin lässt sich umnummern, und Einstufung, Lehrbeginn oder Lehrzeit lassen sich ändern. Die
  Aufzeichnung selbst — Tag, Zeiten, Pause, Stand, Baustelle, Kommentar, Nacht und Notdienst —
  bleibt gesperrt; auch das Nacht-Kennzeichen rechnet beim Ausstellen nicht nach, wenn die
  Nachtzeit des Betriebs inzwischen geändert wurde. Eine Berichtigung des Lehrbeginns zieht den
  Satz noch nicht verrechneter Stunden nach.“
- Abschnitt „Baustelle geführt abschließen“: „Was ‚nicht verrechnet‘ ist, zählt der Abschluss wie
  die Rechnungen: Ersatzscheine verrechneter Scheine, Scheine ohne Material im abgerechneten
  Zeitraum und auf einer Pauschal- oder Einheitspreisbaustelle mit Schlussrechnung alles Weitere
  gelten als verrechnet. Kam dort nach der Schlussrechnung noch ein Schein oder Arbeitszeit dazu,
  nennt der Dialog es in einer eigenen Zeile mit ‚Rechnung stellen‘ — falls es Zusatzarbeit war.
  Im Supportzugang mit ‚Mitarbeiten‘ geht das Abschließen.“
- Abschnitt Supportzugang (bei `#supportzugang` bzw. „Support: hineinsehen …“): „Im Einblick
  sieht der Support Baustellenliste, Lager mit freiem und knappem Bestand, laufende
  Anforderungen, fällige Wartungen und auf der Startseite die offenen Forderungen wie ein
  Administrator. Mit ‚Mitarbeiten‘ gibt er Anforderungen aus dem Lager aus, zieht sie zurück,
  nimmt Rückgaben an und stellt die Lagerführung um.“
- Abschnitt Nachkalkulation: „Die Nachkalkulation und der Materialvorschlag der Rechnung holen
  ausgegebenes Material und festgehaltene Einkaufspreise vollständig, auch über 1.000 Zeilen.“
- Abschnitt Urlaub: „Genehmigen und Kürzen buchen die Tage nach den Arbeitstagen, die am
  jeweiligen Tag gelten — wie die Vorschau beim Antrag. Ein früher zu viel gebuchter Tag lässt
  sich einzeln streichen.“

**Stand** (`docs/stand-2026-10-03.md`, neuer Abschnitt „Durchsicht 23.11.2026 — Paket 1“):

> Erledigt: Z-1/N-Z-1 (Monatsabschluss lässt Verrechnung, Umnummern und Satz durch; E-B1), Z-2
> (Urlaub mit den Arbeitstagen zum Datum, Bestandsabfrage für den Betreiber), Z-15 (Wächter
> Textersatz, Tabelle „muss enthalten“), S-1/M-1/N-S-1/S-13 (Support-Einblick der Listen und
> Lagerwege, Forderungen der Startseite), S-10/M-16 (Wächter Support-Einblick), L-1/M-2/N-L-1
> (`rpcAlle`, Nachkalkulation und Rechnungsvorschau vollständig), L-2 (Wächter Zeilengrenze),
> A-1/P-10/N-S-2 (Abschluss zählt wie die Rechnungsansicht, Zusatzarbeit nach der
> Schlussrechnung in eigener Zeile; E-B2), N-S-4 in den angefassten Funktionen. Offen: der Wert
> „Max rows“ des gehosteten Projekts (N-L-2, `DEPLOYMENT.md`); die Bestandsabfrage
> `urlaub_abweichungen_seit_z2()` einmal laufen lassen und den Betrieben nennen.

**Grenzen-Dokument** (`docs/grenzen-durchsicht-2026-10-24.md`):

- „Wert der Zeilengrenze (`Max rows`) im gehosteten Projekt nicht im Repository — Grund: liegt
  beim Betreiber (Zugang zum Projekt); der Code verlässt sich auf keinen Wert, verlangt nur
  mindestens 500.“
- „Abweichend gebuchte Urlaubstage zwischen 16.11. und Paket 1 werden nicht umgeschrieben — Grund:
  Altdaten; der Betreiber nennt sie dem Betrieb (`urlaub_abweichungen_seit_z2()`).“
- „Lage und Abschluss einer Baustelle mit Support ‚Nur ansehen‘ abgewiesen — Grund: fachlich, eine
  Vorschau einer Handlung; ebenso `baustelle_verwendung`, `artikel_verwendung`.“
