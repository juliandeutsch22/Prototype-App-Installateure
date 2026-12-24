# Paket 24 — Geld: Umsetzung

Teil 1: G-17, N-G-6 (E-B7), G-7 mit G-8. Der Rest des Pakets (K-1 c, G-12 mit N-G-3, G-9, G-11,
G-3, G-10, G-13 mit K-1 d, E-B15) folgt getrennt.

## G-17 — das PDF eines Belegs ist wieder herstellbar

**Gebaut.** `belegFestlegen` (`src/lib/belegLayout.ts`) setzt Erstellungsdatum (Tag des Belegs, 12:00
Weltzeit, als fester Text — ein `Date` schriebe jsPDF in der Zeitzone des Geräts) und Dateikennung
(aus Betrieb, Belegart, Nummer, Tag) in Rechnung, Stornorechnung, Mahnung und Angebot.

**Prüfung.** `belegPdfFest.test.ts`: jeder der vier Belege Monate später und in einer anderen Zeitzone,
mit echtem Zufall — dieselbe Prüfsumme. **Gegenprobe:** ohne `belegFestlegen` alle vier rot.

**Belegreferenz.** Bewusst und einmalig neu geschrieben: `rechnung.pdf`, `stornorechnung.pdf`,
`mahnung.pdf`, `belegarchiv.zip`. Nachweis „Textstrom und Aussehen gleich“, alte gegen neue Datei:

| Datei | ohne `/CreationDate` und `/ID` | Seiten bei 110 dpi gerastert |
|---|---|---|
| `rechnung.pdf`, `stornorechnung.pdf`, `mahnung.pdf` | Byte für Byte gleich, gleiche Länge | Bildpunkt für Bildpunkt gleich |
| `belegarchiv.zip` | dieselben sechs Einträge; vier PDFs bis auf diese zwei Angaben gleich, CSV und Hinweise gleich | — |

Die übrigen sechs Prüfsummen sind unverändert.

**Grenze.** Gleich nur bei gleichen Stammdaten und gleicher Gestaltung; Mails von vorher lassen sich
nicht nachrechnen (Altdaten). Im Grenzen-Dokument berichtigt.

## N-G-6 — „Überfällig“ entsteht beim Lesen (E-B7)

**Gebaut.** Die App schreibt das Wort nicht mehr (`updateInvoiceStatus` ist weg). `standHeute`
(`shared/forderungen.ts`) rechnet „Offen“/„Überfällig“ aus Fälligkeit und Rest; `mitStandHeute` in der
Datenschicht setzt es an jede geladene Rechnung. In der Datenbank steht dieselbe Regel als
`app.rechnungsstand_heute` (`20261227010000_rechnungsstand_heute.sql`) für die zwei Funktionen, die das
Wort hinausgeben. Der Bestand bleibt, wie er ist; eine ältere App-Fassung darf weiter schreiben.
„Teilbezahlt“ bleibt „Teilbezahlt“ — dass auch dort Verzug ist, sagt wie bisher `istUeberfaellig`.

**Eine Folge.** Ein gespeichertes „Überfällig“ zählt vor dem Zahlungsziel nicht mehr. Die Datenbank lässt
es seit H5 ohnehin nicht zu; vorkommen kann es nur im Altbestand.

**Lesestellen, gezählt vor dem Bau.**

| Wo | Zahl | Was |
|---|---|---|
| Abfragen der App auf Rechnungen | 14 | Arbeitsstand (Köpfe und mit Positionen), letzte Rechnungen, gemahnte, Garantien, Zeitraum, nach Kennung, Baustelle, Baustellen, Kunde (`rechnungen_des_kunden`), Suche, Nummern, Kontoauszug zweimal. Zwölf geben den Stand gerechnet weiter; Garantien und Nummern brauchen ihn nicht |
| Anzeigen, die schon rechneten | 11 | Akte der Baustelle (Überblick, Sprungleiste, Weg), Fenster und Liste der Rechnungen, Lesesicht, Kundenakte (zweimal), offene Posten des Kunden, Mahnlauf, Startseite |
| Anzeigen, die das gespeicherte Wort zeigten | 5 | Rechnungsliste (Auswahl „Offen“/„Überfällig“), Weg der Baustelle, Schein („verrechnet auf …“), Ausgangsbuch, `Mahnungen.csv` im Belegarchiv — jetzt gerechnet |
| Funktionen der Datenbank | 31 | siehe unten; zwei geben das Wort hinaus: `schein_verrechnung`, dazu ganze Zeilen `person_auskunft` — beide geändert. `rechnungen_des_kunden` und `suche_invoices` geben ganze Zeilen an die App, die sie rechnet |
| Teilindex | 1 | `invoices_offen` über alle drei offenen Stände — kein Unterschied |
| Edge Functions | 3 | `startseite-forderungen` (rechnet mit derselben Datei), `beleg-mail` (fragt nur Bezahlt/Storniert), `daten-ausleitung` (Rohzeilen) |

Die Funktionen, die den Stand lesen und „Offen“ und „Überfällig“ nicht unterscheiden: `app.` ausgabe_alt_abgerechnet,
ausgegebenes_material_kern, baustelle_abschluss_zaehlen, beleg_nur_einmal, eine_schlussrechnung,
mahnkosten_passt, pauschale_nur_einmal, rechnung_beginnt_offen, rechnung_eingefroren,
rechnung_ohne_rest_beglichen, retoure_rahmen_rechnen, scheine_verrechnet_kern, skonto_passt,
skonto_vor_storno, storno_braucht_grund, stornorechnung_fest, vorrechnungen_pruefen; `public.`
beleg_versand_vorbereiten, guthaben_umbuchen, kontoauszug_verbuchen, offene_posten, rechnung_anlegen,
rechnung_ersetzen, rechnung_stornieren, rechnung_storno_aufheben, schlussrechnungen_ohne_abzug,
stornorechnung_ausstellen. Drei schreiben oder prüfen das Wort und bleiben für ältere Fassungen:
`app.zahlstand_setzen`, `app.ueberfaellig_nach_frist`, `public.mahnung_festhalten`.

**Prüfung.** `rechnungLesestellen.test.ts` hält jede Abfrage fest und dass niemand das Wort schreibt;
**Gegenprobe:** ohne `mitStandHeute` im Kontoauszug rot, ein erfundener Fall wird gefunden.
`rechnungsstandHeute.test.ts` und `scheinErsatz.test.ts` (Datenbank): App und Datenbank nennen über 23
Rechnungen dasselbe, Lesen schreibt nichts, die ältere Fassung darf schreiben. **Bleibt gleich:**
`belegReferenz.test.ts` (Ausgangsbuch und Archiv unverändert), `InvoicesView`, `mahnlauf`.

**Grenze.** Die Datenausleitung des ganzen Betriebs gibt die gespeicherten Zeilen, also auch den
gespeicherten Stand: sie ist die Kopie der Daten, nicht ihre Auswertung (fachlich; Fälligkeit und Zahlungen
stehen daneben).
