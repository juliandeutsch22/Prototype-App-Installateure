# Paket 6 — Material: der Bestand stimmt: Umsetzung

Stand 29.11.2026. Plan: `plan.md`, Abschnitt 9, „Paket 6“; Quellen `analyse/5-material.md`,
`pruefung/5-material.md`, `pruefung/13-bestaetigung-fassung-2-funktion.md` (Abschnitt 5).
Entschieden angewandt: E-F15 (M-3: von Hand Rückfrage mit den Zahlen, hart abgewiesen nur der
stille Weg). Migrationen im Bereich 20261130060000–20261130079999 (Nachtrag 20261130075000).

## Gebaut (je Kürzel: was, wo, Migration)

| Kürzel | Was | Wo | Migration |
|---|---|---|---|
| M-11 | Gelieferte Kommissionsware (`kommission = true`) zählt nicht mehr als Zusage gegen den Bestand — in `app.lager_zugesagt`, `app.bestellvorschlag_stand`, `app.deckung_frei_vor` und `lager_frei`. `materialdeckung` bleibt unverändert (dort ist abholbereite Kommissionsware zu Recht „bereit“). | Datenbank | `20261130060000_kommission_keine_zusage.sql`; `lager_frei` als Textersatz in `20261130070000_lagerfunktionen_textersatz.sql` |
| M-10 | `app.anforderung_abspalten` übernimmt `einheit` (freie Zeile „30 m“ → beide Teile „m“). Die Einkaufsliste gibt die Einheit einer freien Anforderung auf die Bestellung (PDF, Mail, Liste) und unter „Bestellt — noch nicht da“; freie Zeilen gleichen Namens in verschiedenen Einheiten werden nicht mehr zusammengezählt (Schlüssel Name + Einheit). Katalogartikel nehmen weiter die Einheit des Artikels. | Datenbank; `src/features/orders/einkauf.ts` | `20261130060100_teilmenge_einheit.sql` |
| M-14 | Verbuchte Anforderungen kommen nicht auf die Einkaufsliste: `darfNichtAufLager` verlangt `!processed` (`AdminOrdersView.tsx`), `aufEinkaufsliste` (Datenschicht) schreibt immer nur unverbuchte Zeilen, Auslöser `material_orders_verbucht_nicht_bestellen` weist den Wechsel einer verbuchten Zeile auf `beschaffung = 'einkauf'` ab (ältere App). Die Anzeige `aufEinkaufsliste(o)` lässt verbuchte Zeilen aus (heute schon hängende verschwinden aus „Bestellt — noch nicht da“). Zurücksetzen und „Abgeholt“ ohne zweiten Abzug bleiben. | Datenbank; `pg/einkauf.ts`, `einkauf.ts`, `AdminOrdersView.tsx` | `20261130060200_verbuchte_nicht_bestellen.sql` |
| N-M-2 | `inventur_anlegen` sucht wie die Lagerliste mit `strpos(lower(…), lower(suche)) > 0` über Name und Artikelnummer; `%`, `_`, `\` gelten wörtlich. | Datenbank (Textersatz) | `20261130060300_zaehlliste_suche.sql` |
| M-4, N-M-1 | Auslöser `einkauf_posten_einheit_wie_artikel`: ein Posten mit Katalogartikel trägt dessen Einheit (ohne Einheit wird sie gesetzt, „stk“ = „Stk“, eine andere wird abgewiesen) — geprüft nur, wenn sich `einheit` oder `material_id` wirklich ändert. `einkauf_geliefert(…, p_mengen jsonb)` und `einkauf_teillieferung(…, p_menge_artikel)`: weicht die Einheit eines Postens von der seines Artikels ab (Altposten, oder freier Posten mit dem Namen eines Artikels), wird die Menge in der Einheit des Artikels gebucht; ohne sie verständliche Abweisung. Altposten werden nicht umgeschrieben, ein freier Posten bleibt frei. `lager_eingang` reicht die zugeteilte Menge ausdrücklich weiter (Zahlen wie vorher). App: Feld „Einheit“ mit Katalogartikel gesperrt, darunter „= N Packungen zu VE“; „Geliefert …“ und „Alles geliefert …“ fragen bei abweichender Einheit „Ins Lager in Stk“; freie Posten werden über `katalogNachNamen` nachgeschlagen (wie `app.katalogeintrag`: genau ein Artikel dieses Namens). | Datenbank; `Einkaufsliste.tsx`, `einkauf.ts`, `pg/einkauf.ts`, `lib/einheit.ts` (`einheitNorm`, `einheitWeichtAb`) | `20261130060400_posten_einheit_artikel.sql` (Signaturen von `einkauf_geliefert` und `einkauf_teillieferung` wachsen um eine Angabe mit Vorgabe NULL; alte Fassung entfernt, Rechte wie vorher) |
| M-3 | Nach E-F15: `artikel_einheit_aendern(p_material, p_einheit, p_stand)` — erster Aufruf ändert nichts und gibt die Zahlen zurück (`rueckfrage`: Gründe = Bestand Hauptlager/Orte, unverbuchte Anforderungen und Retouren, offene Posten, Rüstlisten ab heute, offene Zähllisten; Hinweise = Mindestmenge, Sollbestand, VE, Verkaufspreis, Einkaufspreis ohne Betrag); zweiter Aufruf mit `stand` ändert, bei geänderten Zahlen neue Rückfrage. Auslöser `materials_einheit_wechsel` weist jeden anderen Wechsel ab, solange ein Grund besteht (ältere App, Skript); ohne Bestand und Bezug geht es direkt wie bisher; ein Artikel ohne Einheit bekommt eine ohne Prüfung. Import (`datanorm_uebernehmen`, Textersatz, dieselbe Migration): lässt die Einheit in diesem Fall stehen, hält den Einkaufspreis dieser Zeile zurück, Bericht `einheitNichtUebernommen` + die ersten 20 Namen. App: `MaterialCatalog` fragt mit den Zahlen nach („Einheit ändern“), `KatalogImport` nennt die Artikel. | Datenbank; `MaterialCatalog.tsx`, `KatalogImport.tsx`, `pg/materials.ts`, `pg/datanorm.ts` | `20261130060500_artikel_einheit_wechsel.sql` |
| M-15 | Spalte `companies.lager_knapp_grenze` (Vorgabe 5, leer = „aus“, 0 = „knapp, sobald nichts frei“). Die App liest sie an allen Stellen der Konstante (`knappGrenze(company)` in `lagerartikel.ts`): Lagerliste, Artikelfenster, Artikelwahl, Startseite (`laden.ts`), Anfordern (`OrderView`), Katalog. `istKnapp` kennt „aus“. Einstellung „Lager: knapp“ unter Einstellungen › Sätze und Kosten (Schalter „Ohne Mindestmenge warnen“ + Zahl), schreibt die Spitze. `lager_liste`/`lager_knapp` brauchten keine Änderung (`p_grenze` NULL ergibt „nie knapp“). | Datenbank; `LagerKnappKarte.tsx`, `SettingsView.tsx`, `EinstellungenUebersicht.tsx` (Stichwort), `StockView.tsx`, `OrderView.tsx`, `MaterialCatalog.tsx`, `laden.ts`, `types` | `20261130060600_lager_knapp_grenze.sql` |
| M-13 | `lager_liste` gibt `reserviert_artikel` (Artikel mit Reserviertem) und kennt den Filter „reserviert“; die Summe `reserviert` bleibt (ältere App). Kennzahl „Reserviert“ zeigt die Zahl der Artikel mit Sprung auf `/lager?filter=reserviert`; das Segment „reserviert“ erscheint, solange es gewählt ist. Antwortet eine Datenbank ohne die Zahl, steht die Summe wie bisher. | Datenbank (Textersatz); `StockView.tsx`, `pg/materials.ts` | `20261130070000_lagerfunktionen_textersatz.sql` |
| M-12 | Bewegungsprotokoll: nach den ersten 200 holt „Weitere anzeigen“ die nächsten 200 vom Server (feste Reihenfolge `created_at desc, id desc`, doppelt gelieferte werden ausgelassen); „Protokoll als CSV“ liest alle seitenweise (`alleLagerbewegungen`). | `LagerDialoge.tsx`, `bewegungsprotokoll.ts` (neu), `pg/materials.ts`, `materials.ts` | — |
| M-8 | Die Artikelwahl des Wareneingangs sucht im ganzen Katalog (`katalogSeite(…, { fuerEingang: true })` → `katalog_suchen` Filter „eingang“: ohne ausgelaufene, die das Lager nicht führt — ausgelaufene Lagerartikel bleiben wählbar), mit Treffern über Großhändlernummer und EAN; „noch nicht im Lager — wird mit dem Eingang geführt“ an der Zeile, derselbe Satz im Dialog. Inventur und Umlagern wählen weiter nur Lagerartikel, finden sie jetzt auch über die Nummer. | Datenbank (Textersatz); `StockView.tsx`, `LagerDialoge.tsx`, `pg/materials.ts` | `20261130060700_wareneingang_katalog.sql` |

## Prüfungen (Datei, Fälle, Gegenprobe: wie gesehen; „bleibt gleich“-Prüfungen)

Neu: 90 Fälle (Datenbank 50, Komponenten/Einheiten 40). Jede neue Prüfung am Stand davor rot
gesehen (Datenbank: vor dem Einspielen der Migration; App: mit der Fassung aus `HEAD` des
Ausgangsstands zurückgelegt, Lauf rot, Fassung zurück, Lauf grün).

| Datei | Fälle | Gegenprobe |
|---|---|---|
| `tests/supabase/kommissionKeineZusage.test.ts` (M-11) | frei 10 statt 5; „Aus Lager“ für 8; Bestellvorschlag frei 10; bleibt gleich: Abholung der Kommission bucht nichts ab; gebuchte Lieferung reserviert bis zur Abholung | rot: `{ zugesagt: 5, frei: 5 }`, 23514, Vorschlag 5 |
| `tests/supabase/postenEinheitArtikel.test.ts` (M-4, N-M-1, M-10) | „2 Pkg“ abgewiesen; ohne Einheit → Stk; Wechsel abgewiesen; Altposten: ohne Menge abgewiesen, mit 20 Stk +20 (nicht umgeschrieben), 2,5 Stk abgewiesen, Teillieferung 1 Pkg = 10 Stk; freier Posten „3 Pkg Pressfitting 15“ nicht roh; M-10 beide Teile „m“; bleibt gleich: freier Posten behält Einheit, Wareneingang gegen Altposten +20/Teil, Storno, Aufruf mit drei Angaben, Katalogartikel nimmt Artikeleinheit | 9 rot (gespeichert „Pkg“, +2/+3, Teil ohne Einheit), 6 grün |
| `tests/supabase/verbuchteNichtBestellen.test.ts` (M-14) | Zurücksetzen geht; Datenschicht trifft verbuchte nicht; direktes Update 23514; bleibt gleich: „Abgeholt“ ohne zweiten Abzug, unverbuchte kommt auf die Liste | rot; zusätzlich nur der Auslöser entfernt → der Fall „direktes Update“ rot |
| `tests/supabase/zaehllisteSuche.test.ts` (N-M-2) | „%“, „_“, „\“ wörtlich; bleibt gleich: ohne diese Zeichen wie bisher | rot: alle vier Artikel bzw. keiner |
| `tests/supabase/artikelEinheitWechsel.test.ts` (M-3) | direktes Update bei Bestand 23514 mit „20 Stg im Lager“; Rückfrage mit Zahlen; neue Rückfrage bei geänderten Zahlen; Änderung mit Stand; falsches Wort berichtigen; ohne Bezug ohne Rückfrage, „pa“ = unverändert; Monteur 42501; Import lässt Einheit + Preis stehen, meldet mit Namen, Lauf läuft durch; bleibt gleich: andere Felder, ohne Bezug direkt, „stk“ → „Stk“, ohne Bestand wechseln Einheit und Preis zusammen, neue Artikel mit Einheit aus der Datei | 8 rot, 2 grün |
| `tests/supabase/lagerReserviertKnappGrenze.test.ts` (M-13, M-15) | `reserviert_artikel` 3, Summe 17 bleibt; Filter „reserviert“; Spalte: Vorgabe 5, „aus“ leer, −1 abgewiesen, Verwaltung schreibt nicht; Grenzen 5/2/0/aus in `lager_liste` und `lager_knapp`; bleibt gleich: im Lager/knapp/fehlt, unbekannter Filter 22023 | rot (Schlüssel fehlt, 42703) |
| `tests/supabase/wareneingangKatalog.test.ts` (M-8) | Filter „eingang“; Eingang führt Katalogartikel im Lager; bleibt gleich: Lagerliste nur Lagerartikel, übrige Filter | rot: „Unbekannter Filter: eingang“ |
| `tests/supabase/regeln.test.ts` | „die Verwaltung pflegt den Katalog vollständig“ schrieb „lfm“ direkt an einen Artikel mit 95 m — genau der stille Wechsel; jetzt Name/Preis direkt, Einheit über die Rückfrage (gewollte Änderung nach E-F15) | — |
| `tests/unit/einkauf.test.ts` (+6) | M-10 Einheit auf Bestellung/unterwegs, nicht zusammengezählt; M-14 verbuchte nicht; M-4 `artikelEinheit` (auch N-M-1); bleibt gleich: Katalogartikel | rot |
| `tests/unit/einheit.test.ts` (+3) | `einheitNorm` wie `app.einheit_norm` (aus der Migration gelesen), `einheitWeichtAb` | rot |
| `tests/unit/katalogLagerAufschlag.test.ts` (+2) | `istKnapp` mit „aus“ und 0; `knappGrenze`, `knappRegelText` | rot |
| `tests/components/Einkaufsliste.test.tsx` (+6) | gesperrtes Feld + Packungen; Altposten fragt Stk; „Alles geliefert“ fragt je Posten; N-M-1 über den Namen; bleibt gleich: ohne Katalog frei, gleiche Einheit ohne Frage | 4 rot, 2 grün |
| `tests/components/AdminOrdersView.test.tsx` (+2) | M-14 kein „Nicht auf Lager“ für verbuchte; bleibt gleich für unverbuchte | rot / grün |
| `tests/components/MaterialCatalog.test.tsx` (+3) | Rückfrage mit Zahlen und Stand; Abbrechen; bleibt gleich ohne Einheitswechsel | 2 rot, 1 grün |
| `tests/components/KatalogImport.test.tsx` (+2) | Bericht nennt Artikel; bleibt gleich ohne | rot / grün |
| `tests/components/StockView.test.tsx` (+7) | M-13 Kennzahl + Sprung + Segment; M-15 Grenze 2/aus/Vorgabe; M-8 Katalogartikel gekennzeichnet + Dialogsatz, Großhändlernummer, Inventur über Nummer; bleibt gleich: kein Segment ohne Wahl, Inventur nur Lagerartikel | rot / grün |
| `tests/components/Bewegungsverlauf.test.tsx` (3, neu) | 450 Bewegungen: über 200 hinaus bis zur ältesten; CSV mit 450 Zeilen; bleibt gleich: erste 20 und Reihenfolge | 2 rot (enden bei 200, keine CSV), 1 grün |
| `tests/components/LagerKnappKarte.test.tsx` (6, neu) | Vorgabe 5, eigene Zahl, „aus“ = leer, 0 erlaubt/negativ nicht, Übersicht findet „knapp ohne Mindestmenge“ | rot (Karte/Stichwort fehlen) |

Bleibt gleich (Datenbank, unter der Sperre gelaufen): `lagerListe`, `einkauf`, `teilmengen`,
`eingeladenReserviertNicht`, `lagerfuehrungAmArtikel`, `bestellungStornoTeillieferung`,
`wareneingangBestellung`, `inventurZaehlliste`, `materialbereitschaft`, `datanorm*`,
`lieferantenartikel`, `einheiten`, `katalog*`, `lager*`, `materialKleineLuecken`,
`materialAblaufLuecken`, `anforderungStatusR7`, `retoureAusAnforderung`, `anforderungenLaufend`,
`mandantenTrennung`, `leseregelnGleichwertig`, `netzFrist`, `schmaleAbfragen` u. a. — 51 Dateien,
729 Fälle. Ergebnis: 727 grün, 2 rot — beide in `lagerReserviertKnappGrenze.test.ts`, weil ein
anderes Paket (Paket 1, Supportzugang) `lager_liste` im geteilten Stapel nach meinem Einspielen neu
geschrieben hatte. `20261130070000` danach erneut eingespielt: der Textersatz setzte auf dessen
Fassung (mit `coalesce(app.betrieb(), app.supportbetrieb())`) auf; `lagerReserviertKnappGrenze`,
`lagerListe`, `postenEinheitArtikel`, `artikelEinheitWechsel`, `kommissionKeineZusage` danach
46/46 grün. Einheitslauf ganz: 9.163 Fälle, 2 rot (`abfragegrenzen`: `listLagerbewegungen` ohne
sichtbares `limit`; `funktionsinventar`: `aria-label="Lagerartikel"` war kein Wortlaut mehr) —
beide behoben, die Dateien danach grün. `tsc`, `lint` grün.

## Nicht gebaut / offen (je Kürzel mit Grund)

- Alle elf Kürzel sind gebaut.
- **Neuer Befund (N-M-1 bei Anforderungen) — nachgestellt und gebaut** (Auftrag des Koordinators,
  29.11.2026): `tests/supabase/anforderungEinheitFrei.test.ts` (6 Fälle). Am Stand davor rot:
  „3 Pkg Pressfitting 15“ (frei, Lagerartikel in Stk) → „Geliefert“ Bestand +3, Zeile danach
  „3 Stk“ mit Artikel; ebenso Abholung und „beim Händler abgeholt“. Migration
  `20261130075000_anforderung_einheit_frei.sql`: `app.anforderung_katalog(a)` ersetzt
  `app.katalogeintrag_passend(…)` (Textersatz) in `einkauf_geliefert` und
  `app.anforderung_abschliessen_ganz`. **Gewählte Fassung „nicht verknüpfen“:** über die
  Einkaufsliste bestellt und in anderer Einheit getippt, bleibt die Anforderung frei, kommt als
  Kommissionsware (nicht in den Bestand), die Abholung bucht nichts, „3 Pkg“ bleibt. Endstand im
  Bestand wie vorher nach Lieferung + Abholung (±0), ohne falsche Zwischenzahl und ohne
  umgeschriebene Zeile. Nicht „Menge erfragen“: die Abholung bucht die Zahl der Anforderung
  wieder ab, die Ware geht ohnehin auf die Baustelle. Bleibt gleich (grün am Stand davor und
  danach): gleiche Einheit bzw. ohne Einheit verknüpft und gebucht wie bisher; direkt aus dem
  Regal abgeholt bucht wie bisher. Altdaten (schon verknüpfte Zeilen) unverändert. Mitgelaufen
  unter der Sperre: 15 Dateien, 331 Fälle grün (u. a. `regeln`, `einkauf`, `teilmengen`,
  `lagerfuehrungAmArtikel`, `abgeholtHerkunft`, `lagerorte`, `materialKleineLuecken`).
- **Offen (Grenze, benannt):** eine freie Anforderung in anderer Einheit, die direkt aus dem Regal
  abgeholt wird (`beschaffung` „lager“ oder offen), bucht weiter die Zahl der Anforderung vom
  Artikel gleichen Namens ab und wird verknüpft (wie bisher, nicht verschlechtert). Richtig wäre
  eine Frage nach der Menge in der Einheit des Artikels beim Abholen (Monteur und Büro) — eine
  Änderung an den Abholwegen, nicht in diesem Auftrag. Für das Grenzen-Dokument: Grund „liegt bei
  einer eigenen Entscheidung über die Abholfrage“ — bitte als Punkt für ein Folgepaket führen.
- **Offen (Frage):** M-4 — für die Teillieferung eines Altpostens fragt der Dialog zwei Zahlen (den
  Teil des Postens in seiner Einheit, die Menge ins Lager in der des Artikels). Eine Umrechnung über
  die Verpackungseinheit wäre eine Annahme (VE ist am Artikel freiwillig und nicht je Großhändler);
  deshalb keine Vorbelegung.

## Für das Zusammenführen (Edge Functions zu prüfen, Ausnahmen für Wächter anderer Pakete, Reihenfolge)

- **Paket 1 — `lager_frei`, `lager_liste`:** dieses Paket ändert beide NICHT durch Neuschreiben,
  sondern in `20261130070000_lagerfunktionen_textersatz.sql` als Textersatz am jeweiligen Endstand
  (M-11: `and not o.kommission` in der Zusage von `lager_frei`; M-13: erlaubter Filter, Bedingung
  `reserviert`, Schlüssel `reserviert_artikel` in `lager_liste`). Die ersetzten Stellen berühren die
  Zeile `betrieb := app.betrieb()` nicht; läuft Paket 1 vorher (sein Zeitbereich liegt davor),
  setzt der Ersatz auf dessen Fassung auf. Fehlt eine Stelle, bricht die Migration ab (kein stilles
  Nichts). `lager_knapp` und `anforderungen_laufend` sind nicht angefasst. Nach dem Zusammenführen
  bitte `lagerListe.test.ts`, Paket 1s Support-Prüfungen und `lagerReserviertKnappGrenze.test.ts`
  zusammen laufen lassen.
- **Weitere Textersätze am Endstand** (falls ein anderes Paket dieselben Funktionen neu schreibt,
  muss es danach laufen und die Änderung mitnehmen): `inventur_anlegen` (060300), `lager_eingang`
  (060400), `datanorm_uebernehmen` (060500), `katalog_suchen` (060700), `einkauf_geliefert` und
  `app.anforderung_abschliessen_ganz` (075000; neue interne Funktion `app.anforderung_katalog`,
  `grant` an `authenticated`, weil `einkauf_geliefert` mit den Rechten des Aufrufers läuft).
- **Signaturen:** `einkauf_geliefert(uuid[], uuid, text, jsonb)` und
  `einkauf_teillieferung(uuid, numeric, text, uuid, numeric)` ersetzen die alten Fassungen (`drop` +
  `create`, Rechte `authenticated` wie vorher). Kein späteres Paket darf die alte Fassung mit drei
  bzw. vier Angaben neu anlegen — sonst gibt es zwei Überladungen und PostgREST kann den Aufruf
  nicht zuordnen.
- **Neue Funktionen/Auslöser:** `public.artikel_einheit_aendern` (schreibend, nicht in
  `LESENDE_FUNKTIONEN`); intern `app.posten_artikel`, `app.einheit_im_weg`, `app.einheit_bleibt`
  (stable, von der App nicht gerufen — kein Eintrag in `netzFrist.ts` nötig),
  `app.posten_einheit_wie_artikel`, `app.einheit_wechsel_pruefen`, `app.verbucht_nicht_bestellen`.
  Alle `set search_path = ''`, `revoke … from public, anon`; `grant` nur, wo eine Funktion mit den
  Rechten des Aufrufers sie ruft (`app.posten_artikel`, `app.einheit_bleibt`). Für den
  Support-Wächter aus Paket 1: keine neue lesende Funktion.
- **Keine neue Tabelle mit Personenbezug**, keine Änderung an `shared/` oder Edge Functions.
- **Ältere App-Fassung (Regel 14):** direkter Einheitswechsel bei Bestand, „2 Pkg“ an einem
  Katalogposten, „Geliefert“ eines Altpostens ohne Menge und „Nicht auf Lager“ einer verbuchten
  Zeile lehnen verständlich ab (mit „App neu laden“); alle übrigen Aufrufe unverändert.
  `lager_liste` behält `reserviert`.
- **Altdaten (Regel 10):** nichts wird umgeschrieben. Altposten mit abweichender Einheit bleiben,
  wie sie sind, und lassen sich liefern, teilliefern, stornieren und über den Wareneingang
  erledigen. `lager_knapp_grenze` bekommt für jeden bestehenden Betrieb 5 (dieselben Zahlen wie
  vorher).
- **Lokaler Stapel:** alle acht Migrationen sind eingespielt (wiederholbar geschrieben). Im
  geteilten Stapel hat ein anderes Paket `lager_liste` nach meinem Einspielen neu geschrieben;
  `20261130070000` ist danach erneut eingespielt und setzt auf dessen Fassung auf (geprüft). Beim
  Zusammenführen also nach Paket 1 noch einmal `20261130070000` laufen lassen, falls Paket 1s
  Migration im lokalen Stapel zuletzt eingespielt wurde.

## Nachzug Handbuch (Text, Abschnitt), Stand (Text für einen neuen Abschnitt), Grenzen-Dokument (Grenze mit Grund)

**Handbuch (`docs/handbuch/handbuch.html`), Abschnitt Material/Lager:**
- *Reserviert:* „Die Kennzahl ‚Reserviert‘ zählt die Artikel, von denen etwas Anforderungen
  zugesagt ist oder auf Rüstlisten steht; ein Tipp zeigt genau diese Artikel. Meter, Stück und
  Kilo werden nicht mehr zusammengezählt.“ (Bedeutung der Kennzahl geändert, Vorgabe M-13.)
- *Knapp:* „Knapp ist ein Artikel unter seiner Mindestmenge. Für Artikel ohne Mindestmenge gilt
  die Zahl unter Einstellungen › Sätze und Kosten › ‚Lager: knapp‘ (ab Werk: höchstens 5 frei).
  Ausgeschaltet warnt das Lager bei ihnen nicht; 0 heißt ‚knapp, sobald nichts mehr frei ist‘.“
- *Einheit ändern:* „Steht noch Bestand, eine offene Anforderung, ein offener Posten, eine
  Rüstliste ab heute oder eine offene Zählliste in der bisherigen Einheit, fragt der Katalog vor
  dem Ändern nach und nennt die Zahlen. Umgerechnet wird nichts — die Zahlen bleiben, nur die
  Einheit wechselt; stimmt eine Zahl danach nicht, im Lager zählen. Der Katalogimport ändert die
  Einheit in diesem Fall nicht; der Bericht nennt die Artikel (‚Einheit nicht übernommen‘), ihr
  Einkaufspreis bleibt bis zur Änderung von Hand stehen.“
- *Einkaufsliste:* „Ein Posten aus dem Katalog trägt die Einheit des Artikels; Packungen stehen
  als Verpackungseinheit am Artikel (‚= 2 Packungen zu 10 Stk‘). Trägt ein älterer Posten — oder
  ein frei getippter, dessen Name genau einem Artikel entspricht — eine andere Einheit, fragt
  ‚Geliefert‘ die Menge in der Einheit des Artikels.“ Und: „Eine schon abgeholte Anforderung kommt
  nicht auf die Einkaufsliste, auch nicht nach ‚Auf Offen setzen‘.“
- *Wareneingang:* „Die Artikelwahl findet jeden Artikel des Katalogs, auch über die Nummer eines
  Großhändlers oder die EAN vom Lieferschein. Ein Artikel, der noch nicht im Lager steht, ist
  gekennzeichnet und wird mit dem Eingang Lagerartikel. Inventur und Umlagern wählen weiter nur
  Lagerartikel.“
- *Bewegungsprotokoll:* „Nach den ersten 200 Bewegungen holt ‚Weitere anzeigen‘ die älteren;
  ‚Protokoll als CSV‘ lädt alle als Datei.“
- *Kommissionsware:* „Gelieferte Kommissionsware zählt nicht gegen den Bestand — auch nicht, wenn
  der Artikel danach ins Lager genommen wird.“
- *Zählliste:* „Die Suche nimmt %, _ und \\ wörtlich, wie die Lagerliste.“
- Stempel: Zahl der Prüfungen nach dem Zusammenführen (+90 aus diesem Paket).

**Stand (`docs/stand-2026-10-03.md`), neuer Abschnitt:**
„Paket 6 der Durchsicht vom 23.11.2026 — Material: der Bestand stimmt (M-3, M-4, M-8, M-10,
M-11, M-12, M-13, M-14, M-15, N-M-1, N-M-2). Einheit eines Artikels von Hand nur mit Rückfrage und
Zahlen, still (Import, ältere App) abgewiesen bzw. stehen gelassen samt Einkaufspreis (E-F15);
Posten mit Katalogartikel in dessen Einheit, ‚Geliefert‘ fragt bei Altposten die Menge in der
Einheit des Artikels; Einheit freier Zeilen beim Teilen und auf der Bestellung; Kommissionsware
keine Zusage; verbuchte Anforderungen nicht erneut bestellbar; ‚Reserviert‘ zählt Artikel;
‚knapp ohne Mindestmenge‘ je Betrieb (Vorgabe 5, ‚aus‘); Bewegungsprotokoll über 200 hinaus und
als CSV; Wareneingang findet jeden Katalogartikel, auch über Großhändlernummer und EAN;
Zählliste sucht wörtlich. Offen: dieselbe Lücke wie N-M-1 bei frei getippten Anforderungen
(neuer Befund, siehe `umsetzung/paket-6.md`).“

**Grenzen-Dokument (`docs/grenzen-durchsicht-2026-10-24.md`):**
- *Entfällt:* „Das Bewegungsprotokoll zeigt die jüngsten 200 Bewegungen“ (war unbenannt, M-12) —
  nicht mehr.
- *Neu:* „Ein Einheitswechsel rechnet Bestand, Mengen und Preise nicht um.“ Grund: fachlich — das
  Verhältnis zweier Einheiten (Stange zu Meter) kennt die App nicht verlässlich; die Rückfrage
  nennt alle Zahlen, die Inventur berichtigt den Bestand.
- *Neu:* „Altposten der Einkaufsliste mit anderer Einheit als ihr Artikel bleiben so stehen.“
  Grund: Altdaten — sie werden nicht umgeschrieben; ‚Geliefert‘ fragt die Menge in der Einheit des
  Artikels.
- *Neu:* „Der Bericht einer Katalogübernahme nennt von den Artikeln mit stehen gebliebener Einheit
  die ersten 20 mit Namen, die Zahl vollständig.“ Grund: der Bericht wird mit dem Lauf gespeichert
  und bleibt lesbar; jeder dieser Artikel zeigt die Abweichung beim Ändern der Einheit mit allen
  Zahlen.
- *Neu:* „‚Knapp ohne Mindestmenge‘ ist eine Zahl je Betrieb, nicht je Einheit oder Warengruppe.“
  Grund: fachlich — wo eine Einheit oder Warengruppe eine eigene Schwelle braucht, ist die
  Mindestmenge am Artikel die genauere Angabe (entschieden mit M-15, Vorgabe 5).
