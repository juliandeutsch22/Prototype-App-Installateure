# Paket 3 — Geld: falsche Vorwahl, stehen gebliebene Werte, Wettläufe: Umsetzung

Stand 29.11.2026. Zweig `worktree-agent-a43cfe2b1cda86893`. Migrationen
`20261130030000_rechnung_haertung.sql` und `20261130031000_angebot_kunde_annahme.sql`
(beide im lokalen Stapel eingespielt, nachdem die neuen Prüfungen am alten Stand rot waren).

## Gebaut (je Kürzel: was, wo, Migration)

- **G-1** (Kontoauszug-Abgleich): Hauptregel der Vorgabe — ein Treffer ohne
  Buchstaben-Vorsatz (Stufe 1, oder Stufe 2 bei einem Betrieb ohne Vorsatz) ist nur
  vorgewählt, wenn der Betrag passt (Rest, Zahlbetrag ohne Rücklass, Skonto, Rest samt
  Mahnkosten). Passt er nicht, gehen Betrag und Name vor; sonst „bitte prüfen“. „Mahnspesen
  zu bezahlter Rechnung“ zählt bei solchem Treffer nicht als „Betrag passt“. Die
  zusammenhängende achtstellige Folge, die ein gültiges Datum ist, zählt nicht als Nummer
  (nur ohne Trenner). Abbuchung: Teilrückzahlung über Nummer ohne Vorsatz nur „prüfen“; der
  Lieferant mit Datum-Referenz wird „fremd“ statt „offen“.
  `src/features/invoices/kontoauszugAbgleich.ts`. Keine Migration.
- **G-2, N-G-5**: `rechnungsangabenZuruecksetzen()` in `InvoicesView.tsx` — Sätze, Rabatt,
  „Bauleistung“, UID, Bestellnummer, Rücklass, Art, Abzüge, Steuerbefreiung (auf
  `company.steuerbefreiungVorgabe`, nicht leer) und „Leistungsnachweis anhängen“ (auf an).
  Gerufen bei Baustellenwechsel (nicht bei der ersten Wahl), Verwerfen, Schließen, nach dem
  Ausstellen. `setStundenStand` nur nach dem Ausstellen. Die Art springt beim Wechsel auf
  „Einzelrechnung“ (benannt).
- **D3-6**: Zahlungsdialog belegt Eingang, Rückzahlung und Umbuchung mit
  `preisAlsText(cent(x))` vor („22104,60“, kein Tausenderpunkt).
- **N-G-4**: `leseZahl(…, { stellen })`; `ZahlZelle`/`ZahlEingabe` mit `stellen` und
  `data-stellen`, `unlesbareZahlIn` prüft es vor dem Ausstellen. Menge 3, Einzelpreis 4
  Nachkommastellen (`src/lib/zahl.ts`, `src/components/ZahlFeld.tsx`, `InvoicesView.tsx`).
  Nicht in der Migration (Vorgabe).
- **G-5**: Übergabeform nach Auflage 4 a — Minuten je Buchungskennung im Kopf unter
  `zeitbuchungen_minuten` (nie in `p_belege`). App: `zeitbuchungenMinuten()` in
  `assemble.ts` (über `calcWorkMin`), `rechnungAusstellen(…, zeitStand)` in
  `src/lib/db/(pg/)invoices.ts`; beim Ersatz nicht gesendet (Buchungen der alten Rechnung
  sind bis zu ihrem Storno gesperrt). Datenbank: `app.zeitbuchung_minuten` und
  `app.wien_versatz_min` (dieselbe Rechnung wie `calcWorkMin` samt Zeitumstellung);
  `rechnung_anlegen` sperrt die Buchungen (`for update`) und vergleicht; fehlt der Schlüssel
  (ältere App), wird nicht verglichen.
- **G-6**: Auslöser `invoices_pauschale_einmal` → `app.pauschale_nur_einmal()` (vor
  `invoices_vorrechnungen`, nach `invoices_baustelle`): auf Pauschal-/Einheitspreisbaustellen
  eine gültige Rechnung, die weder Anzahlung noch Teilrechnung ist; greift auch beim
  Aufheben eines Stornos; Baustelle ohne Abrechnungsart = Regie; Dienstschlüssel
  ausgenommen; dieselbe Sperre je Baustelle wie `app.vorrechnungen_pruefen`.
- **G-14**: `app.vorrechnungen_pruefen` an beiden Stellen (Pflichtliste „muss abziehen“
  und Einzelprüfung) derselbe Steuersatz, leerer Satz = Satz des Betriebs
  (`companies.rates.vatRate`, sonst 0,2), beim Übergang der Steuerschuld ohne Satzvergleich.
  App: `nachSteuer(…, { dieser, ohneAngabe })` liefert `andererSatz`; diese werden genannt,
  nicht angeboten, nicht Pflicht (`vorrechnungen.ts`, `InvoicesView.tsx`).
- **G-16**: `app.rechnung_summen_abweichung(p_kopf, p_positionen)`, gerufen in
  `rechnung_anlegen` vor dem Einfügen; die vier Festlegungen der Vorgabe (Gesamtleistung
  bei Abzug, übergebene Werte, negative Zeilen, leeres `subtotal_netto` = Summe der Zeilen),
  ein Cent Spielraum. Vorher gemessen (siehe Prüfungen).
- **N-G-1**: `rechnung_ausstellen` setzt den transaktionslokalen Merker
  `app.rechnungsnummer_gezogen` mit der gezogenen Nummer und löscht ihn danach;
  `rechnung_anlegen` nimmt nur diese Nummer an, sonst 42501. Signaturen und Rechte
  unverändert. `createInvoice` (Datenschicht, kein Aufrufer in der App) entfernt,
  Vertragsdatei nachgezogen; die 28 Prüfdateien, die so anlegten, auf
  `rechnung_ausstellen` umgestellt (Helfer `tests/supabase/rechnungFuerPruefung.ts`).
- **N-G-2**: `rechnung_anlegen` weist einen Kunden ab, der nicht zum Betrieb gehört (deckt
  `rechnung_ausstellen` und `rechnung_ersetzen`).
- **A-3**: Kundenvergleich in `app.angebot_annehmen_kern` nach dem Zweig „schon
  angenommen“; `app.angebot_fremde_baustelle(q)`; `app.angebot_link_zustand` →
  „gegenstandslos“; `angebot_links_stand` liefert `fremde_baustelle` (Grund in der Akte,
  `linkZustandText`); `angebot_link_erzeugen` weist mit Grund ab. Formular
  (`QuotesView.tsx`): Kundenwechsel löst den Nachtrag mit Satz (lädt den Kunden der
  Baustelle nach, wenn unbekannt); eine fremde Baustelle aus der Suche wird nicht gewählt
  (Satz an der Stelle). Ohne Kundenkennung (Altdaten) bleibt alles wie bisher.
- **A-14**: `app.angebot_versand_pruefen`: aus „Angenommen“ nur mit dem Merker der
  Rücknahme (oder Dienstschlüssel), sonst 55000 mit Meldung; `angebot_speichern` weist das
  Umhängen eines angenommenen Angebots mit Meldung ab.
- **A-4**: `listAngenommeneFuerProjekt` (nur „Angenommen“, ohne Grenze — `abfragen`
  blättert) für Pauschalrechnung/Anzahlung in `InvoicesView.tsx` und für Pauschalhinweis und
  Hauptangebot/Herkunft in `BaustellenakteView.tsx`; `listQuotesForProject` jüngste zuerst
  (Grenze `ANGEBOTE_JE_BAUSTELLE` = 20, Satz „Die jüngsten 20 — ältere findet die Suche …“
  wie in der Kundenakte); `listFassungen` in der Reihenfolge des Entstehens. Ausnahme im
  Wächter `abfragegrenzen.test.ts` mit Grund.

## Prüfungen (Datei, Fälle, Gegenprobe; „bleibt gleich“)

Gegenproben selbst gesehen: App-Seite je durch Zurücksetzen der Quelldatei auf den Stand
vor der Änderung (die neuen Fälle rot, die „bleibt gleich“-Fälle grün), Datenbank je vor dem
Einspielen der Migration.

- `tests/unit/kontoauszugAbgleich.test.ts` (+16): Fall des Papiers (Maier/Huber), Fall des
  Prüfers (Steiner/Gruber), „AN-2026-1112“ mit Teilbetrag und mit passendem Betrag einer
  anderen Rechnung, 40 € Mahnkosten mit fremder Kennung und mit Datum, Datumsregel
  (`nummerImText`), Lieferant „fremd“, Teilrückzahlung. Bleibt gleich: ohne Vorsatz mit
  „2026-1112“ wie am Beleg, mit Vorsatz „2026-1015“ mit Trenner, Skonto/Rücklass/Mahnkosten
  ohne Vorsatz, Teilzahlung mit Vorsatz, Mahnkosten mit Vorsatz. Benannte Folgen als eigene
  Fälle. Gegenprobe: 11 rot.
- `tests/components/InvoicesView.test.tsx`: G-2/N-G-5 (Wechsel, Verwerfen,
  Steuerbefreiung nach Verwerfen und Ausstellen; bleibt gleich: neu zusammenstellen behält),
  D3-6 („22104,60“, Feld liest Punkt; vier bestehende Erwartungen „100/200/1200“ bewusst auf
  „,00“), N-G-4 (Menge/Preis abgewiesen, 3/4 Stellen gehen), G-14 (anderer Satz genannt,
  nicht Pflicht; ohne Satz = Betriebssatz), G-5 (Minuten gehen mit). Gegenproben rot.
- `tests/unit/zahl.test.ts` (N-G-4), `tests/unit/vorrechnungen.test.ts` (G-14),
  `tests/unit/rechnungMaterialJeAusgabe.test.ts` (G-5: Schlüssel im Kopf, nie in den
  Belegen; jetzt über `rechnungAusstellen`), `tests/unit/annahmeLink.test.ts` (A-3 Grund),
  `tests/unit/angebotePapierkorbFilter.test.ts` (A-4: keine Grenze, Sortierung),
  `tests/components/QuotesView.test.tsx` (A-3: Kundenwechsel löst, fremde Baustelle nicht
  wählbar, derselbe Kunde behält), `tests/components/BaustellenakteView.test.tsx` (A-4).
- **Neu** `tests/supabase/rechnungHaertung.test.ts` (25 Fälle): N-G-1 a/b aus Bericht 4,
  `set_config` über PostgREST → PGRST202, Durchsicht aller von außen erreichbaren
  Funktionen (nur feste Namen; den Merker setzt nur `rechnung_ausstellen`, transaktionslokal),
  Merker reicht nicht in den nächsten Aufruf; N-G-2 (ausstellen, ersetzen); G-16 sechs
  verfälschte Größen (keine Nummer verbraucht), Halbcent-Grenzfälle mit heutiger und alter
  Rundung, 300 zufällige App-Rechnungen; G-5 geändert/unverändert/ohne Angabe/Notizänderung,
  SQL-Minuten = `calcWorkMin` an 14 Grenzfällen (Mitternacht, Zeitumstellung März/Oktober,
  Sekunden, Pause > Spanne, nur Stunden, Krank); G-6 Pauschal, Einheitspreis,
  Storno-Aufheben; bleibt gleich Regie, ohne Art, umgestellt, Ersetzen; G-14 0 % gegen 20 %,
  ohne Abzug erlaubt, leerer Satz. Gegenprobe ohne Migration: 18 rot, 7 „bleibt gleich“ grün.
- `tests/supabase/nachtrag.test.ts` (+5): A-3 alter Weg, Link (kein neuer; bestehender
  „gegenstandslos“ mit `fremde_baustelle`, nimmt nicht an); bleibt gleich: wiederholter Aufruf
  eines angenommenen Altangebots, ohne Kundenkennung; bestehende `:78–96` und der
  Journal-Eintrag „Kunde über Link“ unverändert grün. A-4: 25 Angebote, das angenommene das
  älteste mit der größten Kennung (Gegenprobe über die Liste der Akte: fehlt).
- `tests/supabase/angebotVersandPruefen.test.ts` (+4): A-14 abgewiesen (auch direkt an der
  Tabelle), Umhängen abgewiesen; bleibt gleich: Rücknahme, Dienstschlüssel, Umhängen eines
  versendeten, „Ablehnung zurücknehmen“, Papierkorb-Wiederherstellen.
- **G-16 zuerst gemessen**: eine protokollierende Fassung von `rechnung_anlegen` lief durch
  alle 46 Prüfdateien, die Rechnungen anlegen (danach wieder entfernt). Ergebnis: keine
  Abweichung aus der App-Rechnung; 30 Abweichungen aus Prüf-Vorlagen, die die App so nie
  stellt (Kopf ≠ Zeilen, Satz `20` statt `0,2`, Schlussrechnung mit Positionen nur über den
  Rest). Diese Vorlagen in `rechnungsarten`, `vorrechnungenNachSchluss`, `geldUndBelege`,
  `wocheImZeitraffer`, `modulGeld`, `rechnungNurUeberFunktionen`, `skalierung`,
  `materialVerrechnetJeAusgabe`, `uidKundenart` stimmig gemacht (Positionen tragen die
  Gesamtleistung, Satz als Anteil). Eine Erwartung in `rechnungsarten` („Betrag anders als
  auf der abgezogenen Rechnung“) mit in sich stimmigem, aber falschem Abzug, damit weiter der
  Auslöser antwortet.
- Läufe (29.11.2026): `tsc` und `lint` grün; Einheitslauf 580 Dateien, 9.166 Prüfungen grün;
  Datenbank: 84 Dateien (alle, die Rechnungen oder Angebote anlegen, samt `schema`) nach
  beiden Migrationen 1.138 grün, 2 rot, beide nicht Paket 3: `abonnements.test.ts`
  „der Zeilenschutz, nicht der Kanalfilter“ (Materialkanal) und `regeln.test.ts` „die
  Verwaltung pflegt den Katalog vollständig“ (Einheitensperre eines anderen Pakets im
  geteilten Stapel). `abonnements.test.ts` „der Zeilenschutz, nicht der Kanalfilter“
  (Materialkanal) war schon vor meiner Migration rot (Messlauf) — nicht Paket 3.

## Nicht gebaut / offen

- **D3-6, zweiter Satz des Papiers** (das „i“ zum Betrag an die Beschriftung setzen): reine
  Gestaltung, Plan Schritt 6 nennt nur die Vorbelegung; gehört zum Umbau der Seite (Paket 15).
- **G-5 beim Ersatz** („Stornieren und neu ausstellen“): kein Stand gesendet — die Buchungen
  der alten Rechnung sind bis zum Storno in derselben Transaktion gesperrt; Grund fachlich.
- **N-G-4 für ältere App-Fassungen**: ein Gerät mit altem Stand kann weiter 0,3333 senden;
  G-16 prüft die übergebenen Werte und nimmt es an, gespeichert wird gerundet (Grenze bis
  zum Neuladen; Grund: ältere App, Regel 14).
- **Offen (Frage)**: A-3 lädt beim Kundenwechsel den Kunden der Baustelle nach, wenn er
  nicht bekannt ist; scheitert das Nachladen, bleibt die Zuordnung still — die Annahme prüft
  dann selbst. Ob dort ein Satz stehen soll, ist nicht entschieden.

## Für das Zusammenführen

- **Wächter Textersatz (Paket 1)**: Eintrag nötig für `public.rechnung_anlegen(jsonb,jsonb,jsonb)`
  in `20261130030000_rechnung_haertung.sql` — Grund: bewusste Neudefinition nach dem
  Textersatz aus `20261116060000`; Ausgangstext aus `pg_get_functiondef`, die Migration
  prüft am Ende selbst, dass `ruest_position`, `material_je_ausgabe`, `erstellungsversuch`,
  `leistungsnachweis` erhalten sind. Die übrigen neu definierten Funktionen
  (`rechnung_ausstellen`, `app.vorrechnungen_pruefen`, `app.angebot_annehmen_kern`,
  `app.angebot_link_zustand`, `angebot_links_stand`, `angebot_link_erzeugen`,
  `app.angebot_versand_pruefen`, `angebot_speichern`) hatten keinen Textersatz.
- **Paket 1 / `app.monat_abgeschlossen_sperre`**: G-5 sperrt die Zeitbuchungen mit
  `for update` vor dem Vergleich; das setzt kein `update` ab und berührt die Monatssperre
  nicht. Bitte nach dem Zusammenführen `rechnungHaertung.test.ts` und `rechnungInEinemZug`
  noch einmal laufen lassen.
- Falls ein anderes Paket `rechnung_anlegen`/`rechnung_ausstellen` neu definiert: auf dieser
  Fassung aufsetzen (Merker, Summenprüfung, Stand der Zeitbuchungen).
- Keine Edge Function und kein `shared/` geändert. Keine neue Tabelle, keine neue lesende
  öffentliche Funktion (`angebot_links_stand` liefert einen Schlüssel mehr).
- Auslieferung: Datenbank und App unabhängig (Regel 14). Neue App auf alter Datenbank:
  `zeitbuchungen_minuten` wird übergangen, `listAngenommeneFuerProjekt` ist eine
  Tabellenabfrage. Alte App auf neuer Datenbank: `rechnung_ausstellen` unverändert; ohne
  Stand kein Vergleich; Summen mit altem Rundungsstand im Cent-Spielraum.
- Prüfdateien: alle 84 Datenbankdateien, die Rechnungen oder Angebote anlegen, liefen nach
  beiden Migrationen (siehe Antwort).

## Nachzug

**Handbuch** (`docs/handbuch/handbuch.html`):
- Abschnitt Kontoauszug: „Eine Rechnungsnummer ohne Vorsatz im Verwendungszweck (etwa
  ‚2026-1112‘) wählt die Rechnung nur vor, wenn der Betrag passt — sonst steht der Eingang
  unter ‚Bitte prüfen‘. Eine achtstellige Zahl, die ein Datum ist (‚20261112‘), gilt nicht als
  Rechnungsnummer. Beim Betrieb ohne Vorsatz ist damit auch jede Teilzahlung ‚Bitte prüfen‘.“
- Abschnitt Rechnung erstellen: „Wechselt die Baustelle oder wird die Vorschau verworfen,
  beginnt die Rechnung mit den Vorgaben des Betriebs (Sätze, kein Rabatt, keine Bauleistung,
  kein Rücklass, Art ‚Rechnung‘, Grund der Steuerbefreiung aus den Einstellungen,
  Leistungsnachweis angehängt).“ — „Menge höchstens drei, Einzelpreis höchstens vier
  Nachkommastellen.“ — „Wurde eine Zeitbuchung nach dem Zusammenstellen geändert, wird die
  Rechnung nicht angelegt: bitte neu zusammenstellen.“ — „Auf einer Pauschal- oder
  Einheitspreisbaustelle gibt es eine Rechnung über die Leistung; Mehrarbeit nach Umstellen
  auf Regie.“ — „Eine Anzahlung mit anderem Steuersatz wird nicht abgezogen, sondern
  genannt.“ — Zahlungsdialog: „Der offene Betrag steht mit Komma und zwei Stellen im Feld.“
- Abschnitt Angebote: „Ein Nachtrag geht nur an eine Baustelle desselben Kunden; ein
  Kundenwechsel löst ihn. Ein Annahme-Link für ein Angebot an der Baustelle eines anderen
  Kunden gilt nicht mehr — die Akte nennt den Grund. ‚Angenommen‘ verlässt man nur über
  ‚Annahme zurücknehmen‘.“ — Baustellenakte: „Die Karte Angebote zeigt die jüngsten 20.“
- Stempel: Zahl der Prüfungen nach dem vollen Lauf.

**Stand** (`docs/stand-2026-10-03.md`, neuer Abschnitt „Durchsicht 23.11.2026 — Paket 3“):
erledigt G-1, G-2, G-5, G-6, G-14, G-16, D3-6, A-3, A-4, A-14, N-G-1, N-G-2, N-G-4, N-G-5 —
Kurztexte wie oben; Migrationen `20261130030000`, `20261130031000`; `createInvoice`
entfernt, Prüfungen stellen über `rechnung_ausstellen` aus.

**Grenzen** (`docs/grenzen-durchsicht-2026-10-24.md`):
- „Eine Rechnung trägt genau einen Steuersatz; eine Anzahlung mit anderem Satz wird nicht
  abgezogen, sondern mit der Kanzlei berichtigt“ — Grund: fachlich (kein belegter Bedarf an
  mehreren Sätzen, § 11 Abs 12 UStG).
- „Eine App-Fassung vor N-G-4 kann bis zum Neuladen mehr Nachkommastellen senden; gespeichert
  wird gerundet“ — Grund: ältere App (Regel 14).
- „Die Karte Angebote der Baustellenakte zeigt die jüngsten 20; ältere über die Suche“ —
  Grund: Ladezeit; Rechnung und Pauschalhinweis lesen die angenommenen vollständig.
- Abschnitt 10.7 (G-1-Folge für Teilzahlungen) ist umgesetzt wie benannt.
