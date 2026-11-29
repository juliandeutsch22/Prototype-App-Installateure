# Paket 5 — Ohne Netz und stille Fehlschläge: Umsetzung

Stand 29.11.2026. Grundlage: `plan.md` Abschnitt 9, Paket 5 (mit den Vorgaben aus der
Gegenprüfung und Bericht 13, Auflagen 1, 7, 10 e), Abschnitt 10.4 (P-1/K-7, K-6).
Migrationen im Zeitbereich 20261130050000–059999, alle vom Endstand der Datenbank
(`pg_get_functiondef`), alle mit `create or replace` wiederholt einspielbar.

## Gebaut (je Kürzel: was, wo, Migration)

**P-1 — vom Server abgelehnter Schein wird samt Unterschriften gesichert.**
- Erst sichern, dann räumen: `src/lib/sync/ausgangsfach.ts` — `Sicherung` darf asynchron
  sein und `'behalten'` zurückgeben; `aufgeben` sichert VOR dem Wegräumen; scheitert das
  Sichern (IndexedDB voll/defekt), bleibt der Vorgang im Fach (Meldung einmal je Zeile und
  Sitzung). Späte Ablehnung (`begrenzt`, Maske hat schon „vorgemerkt“ gesagt) geht jetzt
  ebenfalls über `aufgeben` (sichern, dann räumen); wartet die Maske noch, gehört die
  Ablehnung wie bisher ihr. Dritter Parameter `endgueltig`: nur nach einer Ablehnung des
  Servers wird ein Schein gesichert, nicht nach einem Gerätefehler (dann liegt er noch im Fach).
- Ablage: `src/lib/scheinSicherung.ts` — eigene IndexedDB-Datenbank
  `installateur-scheinsicherung` (die Fassung des Fachs bleibt unberührt), Schlüssel
  `uid|kennung`, rohe Vorgänge samt `schein_unterschreiben` (die Unterschriften trägt
  `vorgemerkteScheine` nicht, Bericht 3, 3.2); kommt mit einem einzelnen Unterschreiben ohne
  Kopf zurecht; mehrere Sicherungen desselben Scheins werden zusammengelegt. Ohne IndexedDB
  (nur Prüfungen unter Node) kein Sichern — dort gibt es auch kein Fach.
- Anmeldung der Sicherung: `src/lib/db/pg/ohneEmpfang.ts` (Zweig `SCHEIN_TABELLE`).
- Scheinliste, Abschnitt „Nicht angekommen“: `src/features/worksheets/NichtAngekommen.tsx`
  (eingehängt in `WorkSheetsListView.tsx` über „Noch nicht gesendet“). Handgriffe: ansehen
  (Grund, Zeiten, Material, Notiz, Unterschriftsbilder), **PDF** (als „NICHT ANGEKOMMEN —
  Kopie vom Gerät“ mit Grund, ohne Prüfsumme; `worksheetPdf.ts`, neuer Parameter
  `geraeteKopie`), **„Entwurf wieder aufnehmen“** unter der alten Kennung (prüft den Stand
  am Server: verworfen → zurückholen; unterschrieben/storniert → nicht überschreiben (E49);
  Ersatzschein ohne Serverzeile → nur ansehen/PDF; ohne Netz → wartet), **„Vom Gerät
  löschen“** mit Rückfrage. „Unverändert erneut senden“ gibt es nicht (wartet auf K-7).
  Ohne Schreibrecht (Rolle gewechselt) nur ansehen und PDF.
- Wiederaufnahme im Formular: `WorkSheetView.tsx` lädt die Sicherung (Inhalt über dem
  Serverstand, Wartendes darüber), Unterschriften gehen NICHT mit (neu unterschreiben,
  Hinweis „Aus „Nicht angekommen“ wieder aufgenommen — bitte neu unterschreiben lassen“).
  Die Sicherung geht vom Gerät erst, wenn der Schein wieder gespeichert ist (Fach oder Server).
- Meldung: `VerloreneBuchung.tsx` nennt den Ort „Handwerksscheine, Nicht angekommen“
  (Knopf „Zu den Scheinen“) bzw. dass er im Fach bleibt.
- Schutzregel wie das Fach: je Konto; Abmelden fragt nach (`Layout.tsx`, `gesichertAnzahl`).
- Fall b) an der Quelle: Migration `20261130053000_schein_speichern_kunde.sql` —
  `app.schein_kunde(p_kunde, p_baustelle)` (security definer, `set search_path = ''`, nur
  eigener Betrieb, `revoke … public, anon`, `grant … authenticated`); `schein_speichern`
  setzt beim Anlegen UND Ändern einen Kunden, den es im Betrieb nicht (mehr) gibt, auf den
  Kunden der Baustelle (Name bleibt). Ein bestehender Kunde bleibt genau so, `null` bleibt `null`.

**N-P-1 — leere 404 gilt nicht als gesendet.** `src/lib/sync/supabaseSender.ts`:
`standMerken` liest den Stand der echten Antwort (über das `fetch` des Bausteins, wie
`eimerMitSignal`); ohne 2xx vom Server → `unklar` (nicht `ok`). Gilt für Aufruf, Anlegen und
Ändern (Bericht 3 nannte Aufruf und Anlegen; Ändern hat dieselbe Lücke, weil `count` dann
`null` ist).

**N-P-3 — aal1/beendete Sitzung/deaktiviert: liegen lassen.** `supabaseSender.ts`
(`anmeldungBedenken`): nach einer Abweisung mit 42501 fragt der Sender einmal
`angemeldet_pruefen` (neu, Migration 20261130053000, `stable`, in `LESENDE_FUNKTIONEN`);
nur ein klares `false` macht daraus `kein-netz` (liegen lassen, nicht zählen). Fehlt die
Funktion (ältere Datenbank) oder bleibt die Antwort aus: Ablehnung wie bisher. Gilt für
Schein, Zeitbuchung (Tabelle), Anforderung, Nachricht.

**N-P-7 — `schein_speichern` meldet null getroffene Zeilen.** Migration 20261130053000:
nach dem `update` `if not found then raise … 42501`.

**N-P-2 — kein eigener Bau** (Vorgabe): `istNetzfehler` unverändert.

**S-5 — Anforderung und Nachricht.** `VerloreneBuchung.tsx`: Anforderung mit Artikel, Menge,
Baustelle und Grund; Knopf „Erneut anfordern“ legt die Position in den Warenkorb
(`src/features/orders/warenkorb.ts`, aus `OrderView` herausgelöst; offene Seite liest den
Korb neu) und öffnet `/material`. Nachricht: Text zurück in einen Merker je Konto und
Gespräch (`src/features/nachrichten/zurueckgelegt.ts`), `Gespraech.tsx` holt ihn ins
Eingabefeld; Knopf „Zum Gespräch“. Merker geht beim Abmelden (`speicher.ts`).
`Toast.wichtig` nimmt eine Aktion an. Kein Entwurf wie bei P-1.

**P-5 — „Abwesenheiten nicht geladen“.** Tagesplanung (`AssignmentsView.tsx`): Teilfehler
„Die Abwesenheiten/Der Betriebsurlaub konnte nicht geladen werden. Erneut versuchen“, Zusatz
in „Noch nicht eingeteilt“; Löschen eines Einsatzes nennt den Grund. Startseite der Leitung
(`laden.ts`, `HeuteLeitung.tsx`, `aufbau.ts`, `DashboardView.tsx`): bei gescheiterter Abfrage
fehlen „Eingeteilte fehlen“, „Abwesend“, „unbesetzt“ und die Auslastung; die Karte „Die
Mannschaft heute“ sagt es mit „Erneut versuchen“. „Mein Einsatzplan“: nur ein Hinweis, die
Einsätze bleiben (Vorgabe).

**P-2 — eigene Abwesenheit.** Migration `20261130051000_meine_abwesenheit.sql`:
`public.meine_abwesenheit(p_von, p_bis)` (nur Zeilen des Aufrufers, mit Grund, ohne
Schalter, bis 400 Tage, darüber 22023; `app.betriebsmitglied(app.betrieb())` bleibt
Bedingung). `wochenplan_abwesend` jetzt plpgsql, über 62 Tage Fehler 22023 statt leerer
Menge (Rückgabe, Rechte, Inhalt bis 62 Tage gleich; Aufrufer in der DB
`einsatz_umplanen`/`einsatz_folgetage` fragen je einen Tag). Client: `meineAbwesenheit`
(fragt in 400-Tage-Stücken bis zum spätesten Einsatz) in `MyScheduleView`, Startseite des
Monteurs (`laden.ts`) und `MyProjectsView` (dort bisher auf 62 Tage geklemmt). Eintrag in
`netzFrist.ts`.

**Z-4, N-Z-2.** Migration `20261130050000_krank_ende_und_sperre.sql`:
`krank_rueckwirkend_pruefen` prüft für die Person selbst auch das Ende (frühester
geänderter Tag = kleineres Ende + 1 ≥ heute − 14), Auslöser jetzt auf `von, bis`; Meldung:
„… Nach 14 Tagen ohne Verlängerung verlängert oder kürzt diese Krankmeldung nur noch das
Büro.“ Büro/Dienst ohne Grenze. Neuer Auslöser `krankmeldungen_push_geaendert` mit
`WHEN (old.von is distinct from new.von or old.bis is distinct from new.bis)`;
`push_bei_abwesenheit` sendet `art: 'krank', geaendert: true`, wenn die Person selbst
ändert. Edge Function `push-melden` + `shared/notifyLogic.ts`: Titel „Krankmeldung
geändert“ (alte Function sendet dann „Krankmeldung“ — Regel 14). N-Z-2:
`krankmeldung_speichern` mit `pg_advisory_xact_lock` je Person. Oberfläche
(`Krankmeldungen.tsx`, `abwesenheitText.ts`): Feld-`min` und Satz zur Grenze; an einer
Meldung, deren Ende vor der Grenze liegt, statt „Ende ändern“ der Satz „Älter als 14 Tage —
das Ende ändert das Büro“.

**S-2.** Migration `20261130052000_push_andere_geraete.sql`:
`public.push_andere_geraete_abmelden(p_behalten)` (eigenes Konto, Sitzung lebt, Riegel
`app.plattform_sperrt` wie K2). `push.ts` `nachPasswortwechsel()` (Marke dieses Geräts aus
der Sitzung, danach `pushAbgleichen`), `PasswortAendern.tsx` ruft es nach jedem
erfolgreichen Wechsel (auch Rücksetzlink/Startpasswort); scheitert es, bleibt das Passwort
geändert und die Maske nennt „Auf allen Geräten abmelden“.

**S-6.** `src/lib/abweisung.ts` (Antworten der Datenbank mit 401/403 melden ein Ereignis;
eingehängt in `supabase.ts`); `AuthContext.tsx`: Minutentakt für jedes angemeldete Konto
(bei sichtbarem Fenster) und Nachfrage nach einem abgewiesenen Aufruf (höchstens alle
30 s); abgemeldet wird nur, wenn der Anmeldedienst es bestätigt. Grund:
`sitzungBeendetGrund()` (`lib/auth/pg/sitzung.ts`) fragt `mein_zustand` mit dem eben noch
gültigen Token (`clientMitToken`, weil supabase-js die Sitzung in `getUser` schon
wegräumt): „Dieses Konto ist deaktiviert. Die Anmeldung wurde beendet.“ bzw. „… auf einem
anderen Gerät beendet — oder deine Rolle wurde geändert.“

**Z-5 (Teil).** `BenutzerakteView.tsx`: der Satz „das alte Zeitkonto bleibt abgeschlossen“
ist ersetzt durch die zutreffende Warnung (Monate bis zum Austritt rechnen danach ohne Soll;
was die Lohnverrechnung braucht, vorher ausgeben). Der Umbau bleibt Paket 21.

## Prüfungen (Datei, Fälle, Gegenprobe; „bleibt gleich“)

Gegenproben selbst gesehen: DB-Prüfungen am Stand vor den Migrationen rot (17 Fälle,
u. a. N-P-3 `abgelehnt: 2` statt `offen: 2`, N-Z-2 beide Meldungen durch, N-P-7 `ok`),
danach grün; Client-Prüfungen durch gezieltes Zurückdrehen der Stelle (jeweils im Kopf der
Datei vermerkt).

- `tests/supabase/krankEndeAendern.test.ts` (9): Ende verlängern/kürzen über die Grenze
  abgewiesen, Meldung nennt Büro; Büro ändert weiter; laufende Meldung verlängern und kürzen
  (bleibt gleich); Push „geändert“ bei Selbständerung, keiner bei Notiz (bleibt gleich),
  keiner bei Büroänderung; N-Z-2 zwei Verbindungen → 23P01, eine Meldung, kein Tag doppelt.
- `tests/supabase/meineAbwesenheit.test.ts` (7): Monteur, Schalter aus, Urlaub in 90 Tagen →
  eine Zeile mit Grund; fremde nicht; > 400 Tage Fehler; ohne Anmeldung nichts; Gegenprobe
  `wochenplan_abwesend` leer; > 62 Tage Fehler; ≤ 62 Tage wie bisher.
- `tests/supabase/wochenplanFuerAlle.test.ts:122–126` **bewusst geändert** (Fehler statt `[]`).
- `tests/supabase/pushAndereGeraete.test.ts` (5): eine Marke bleibt; fremdes Konto
  unberührt; `null`/fremde Marke → alle weg; ohne Anmeldung abgewiesen.
- `tests/supabase/scheinNichtAngekommen.test.ts` (7, über `supabaseSender`): zusammengeführter
  Kunde beim Anlegen und Ändern → gespeichert mit Kunde der Baustelle; bestehender Kunde
  bleibt genau (bleibt gleich); ohne Kunde bleibt ohne; N-P-7 null Zeilen → abgelehnt;
  N-P-3 aal1: Schein und Zeitbuchung `offen: 2`, `versuche` 0, nach Code-Eingabe `gesendet: 2`;
  echte Abweisung bei gültiger Sitzung bleibt Ablehnung.
- `tests/supabase/sitzungBeendetGrund.test.ts` (3): lebt → `null`; Rollenwechsel →
  `beendet`; Deaktivieren → `deaktiviert`.
- `tests/unit/ausgangsfachScheinAufgegeben.test.ts` (7, fake-indexeddb, echte Anmeldung der
  Sicherung): Speichern+Unterschreiben abgelehnt → gesichert mit beiden Unterschriften;
  einzelnes Unterschreiben; späte Ablehnung; Sichern scheitert → bleibt im Fach, eine
  Meldung; je Konto; Zeitbuchung wie bisher (bleibt gleich); ohne Ablehnung nichts.
- `tests/unit/ausgangsfachLeereAntwort.test.ts` (5, echtes supabase-js): 404 ohne Inhalt bei
  Aufruf/Anlegen/Ändern bleibt im Fach; 502 bleibt `stoerung`, echte Antwort `ok` (bleibt gleich).
- `tests/unit/abweisung.test.ts` (3), `tests/unit/pushNachPasswortwechsel.test.ts` (5),
  `tests/unit/leitungEinsatzlage.test.ts` (+2, P-5), `tests/unit/notifyLogic.test.ts` (+1),
  `tests/unit/scheinPdfZustand.test.ts` (+2: Kopie vom Gerät; ohne Angabe wie bisher).
- Komponenten: `NichtAngekommen.test.tsx` (7), `VerloreneBuchung.test.tsx` (5),
  `WorkSheetView.test.tsx` (+3 Wiederaufnahme), `AbmeldenUngesendet.test.tsx` (+2),
  `MyScheduleView.test.tsx` (+2, Attrappen verhalten sich wie die Datenbank),
  `AssignmentsView.test.tsx` (+2, +1 Erwartung Grund beim Löschen), `DashboardView.test.tsx`
  (+1), `Abwesenheiten.test.tsx` (+3, Z-4), `PasswortAendern.test.tsx` (+3),
  `AuthAnderswoAbgemeldet.test.tsx` (+4), `Nachrichten.test.tsx` (+2),
  `BenutzerakteView.test.tsx` (+2 Erwartungen, Z-5).
- **Bleibt gleich, gelaufen und grün:** Einheiten `ausgangsfach*.test.ts`,
  `robustesAusgangsfach`, `zeitEntwuerfe`, `zeitOhneEmpfang`, `scheinVorgemerkt`,
  `scheinSender`, `lagerIndexedDB`, `PremiumRueckmeldung.test.tsx`; Datenbank (36 Dateien,
  453 Fälle): `krankRueckwirkend`, `krankImUrlaub`, `krankUndNachbuchen`, `abwesenheiten`,
  `abwesenheitenOhneUmweg`, `arbeitAmSchultag`, `datenschutzMonteur`, `kalenderAboAbwesend`,
  `wocheImZeitraffer`, `zeitenUeberschneiden`, `scheinOhneEmpfang` (inkl. 172–199
  `{0,1,0}`), `scheinErsatz`, `scheinRechte`, `scheinVorbereiten`, `scheinListen`,
  `scheinEntwurfLoeschen`, `modulScheine`, `pushAnmeldungenAbraeumen`, `abmeldenGeraete`,
  `push`, `pushMarke`, `mandantenTrennung`, `netzFrist`, `leseregelnGleichwertig`, `austritt`,
  `freistellungen`, `urlaubKuerzen`, `arztbesuch`, `lehrlinge`, `sonderurlaubKontingent`,
  `einsatzUmplanen`, `einsatzFolgetage`, `einsatzFolgetageAendern`, `einsatzFassung`,
  `feiertageAlsMenge`, `kundenZusammenfuehren`.
- **Letzter Datenbanklauf (44 Dateien, 29.11. abends): 541 grün, 3 rot — nicht aus diesem
  Paket:** `wocheImZeitraffer` (2 Fälle: „Die Summen passen nicht zu den Positionen“ aus
  `rechnung_anlegen` — im geteilten Stapel inzwischen von einem anderen Paket geändert; im
  Lauf davor mit denselben Migrationen dieses Pakets grün) und `nachrichten` („das Abo
  hört“: Echtzeit auf `nachrichten_teilnehmer`; dieses Paket ändert weder Tabelle, Regel
  noch Veröffentlichung). Beim Zusammenführen auf dem vereinten Stand erneut laufen lassen.
- **Bewusst angepasste Prüfmechanik (Erwartung unverändert):**
  `AuthZweiFaktorPflicht.test.tsx` ruft jetzt jeden 60-s-Takt (S-6 bringt einen zweiten);
  festgehalten bleibt: Pflichtrollen werden jede Minute nach dem Faktor gefragt, ein Monteur
  nicht. `PremiumRueckmeldung.test.tsx` rendert in einem `MemoryRouter` (die Meldung kann
  jetzt navigieren). Attrappen in `DashboardView`/`MyProjectsView`/`MyScheduleView` kennen
  zusätzlich `meineAbwesenheit`.

## Nicht gebaut / offen

- ~~P-1 „unverändert erneut senden“~~ und ~~Aufbewahrungsdauer der Sicherung~~: gebaut im
  Nachzug nach K-7/K-6 (Abschnitt „K-7 und K-6 Nachzug“).
- **P-1 deaktiviertes Konto**: ansehen/PDF geht nur nach erneuter Anmeldung auf diesem Gerät
  (je Konto lesbar — Datenschutz). Mit N-P-3 bleibt der Vorgang eines deaktivierten Kontos
  ohnehin im Fach liegen, statt aufgegeben zu werden.
- **N-P-2**: kein Bau (Vorgabe).
- **Offen (naheliegende Fassung gebaut):** (1) Z-4: die Meldung „Krankmeldung geändert“ geht
  nur, wenn die Person selbst ändert — ändert das Büro, meldet es sich nicht selbst. (2) S-5:
  ~~Anhänge kommen nicht zurück~~ — erledigt im Nachzug (Abschnitt „S-5 Nachzug“). (3) N-P-3: Erkennung über die Nachfrage beim Server statt
  eines Vergleichs der Meldung — deckt aal1, beendete Sitzung, deaktiviertes Konto, ruhenden
  Betrieb gleich ab. Der direkte Schreibweg meldet in diesen Fällen „vorgemerkt“ statt eines
  Fehlers (der Vorgang ist sicher; S-6 meldet die Abmeldung). (4) N-P-1: auch für Anlegen
  und Ändern, nicht nur Aufrufe. (5) Späte Ablehnung (`begrenzt`): nimmt jetzt wie der
  Nachsendelauf auch die Nachfolger derselben Zeile mit (vorher nur den einen Vorgang, der
  Nachfolger scheiterte danach einzeln und überschrieb den Zeitentwurf).

## S-5 Nachzug (29.11.2026): Anhänge einer abgelehnten Nachricht kommen mit zurück

Lehnt der Server eine ohne Empfang vorgemerkte Nachricht ab, kommen Text **und** Anhänge
zurück ins Eingabefeld des Gesprächs; „Senden“ schickt sie wieder mit.

- **Anhang noch auf dem Gerät** (der Server lehnte schon das Hochladen ab): die Bytes aus dem
  abgelehnten Vorgang, samt Vorschaubild, liegen in einem eigenen IndexedDB-Merker
  (`senklot-nachricht-anhaenge`, `features/nachrichten/zurueckgelegt.ts`; localStorage fasst
  keine Fotos). Sie gelten als schon verkleinert (L4), werden also nicht ein zweites Mal
  verkleinert.
- **Anhang schon hochgeladen** (der Server lehnte erst die Nachricht ab — meist geschlossenes
  Gespräch): wiederverwendbar. Lesen darf die Datei ihr Hochlader, solange er in das Gespräch
  schreiben darf (`app.nachrichten_datei_schreibbar`) — genau dann, wenn auch das Senden
  wieder ginge. Der Merker hält den Verweis; das Gespräch holt die Datei
  (`anhangZurueckholen`, Storage-Download) beim Öffnen, bei Wiederverbindung und wenn die
  Sperre fällt. Bis dahin steht in der Eingabe „… liegt schon hochgeladen beim Betrieb und
  kommt hierher, sobald Verbindung da ist“ mit „Nicht mehr mitschicken“. Den Ort trägt jeder
  neue Sende-Vorgang neben den Parametern (`daten.anhaenge`, der Server sieht ihn nicht);
  für Vorgänge von vorher leitet das Gespräch ihn aus Betrieb, Gespräch und Kennung ab.
- **Nichts geht still verloren:** der Merker räumt erst, wenn der Anhang gesendet oder
  vorgemerkt (dann liegen die Bytes im Ausgangsfach) oder bewusst entfernt ist („×“, „Nicht
  mehr mitschicken“). Wer die App vorher schließt, findet ihn beim nächsten Öffnen wieder.
  Ein Hochladen ohne Bytes und ohne Eintrag (praktisch nie) nennt die Meldung: „Ein Anhang
  ließ sich nicht zurückholen — bitte neu anhängen“. Kann das Gerät die Anhänge nicht ablegen
  (Speicher voll/gesperrt), sagt es eine zweite Meldung.
- Beim Abmelden geht der Merker mit, wie der Text (`benutzerSpurenLoeschen`).
- **Grenze (Datenschutz):** schon hochgeladene, nicht gesendete Dateien räumt der Nachtlauf
  `nachrichten-aufraeumen` nach sieben Tagen ab. Ist das Gespräch länger geschlossen, gibt es
  die Datei danach nicht mehr; Meldung und Eingabe sagen „bis zu sieben Tage“. Die Frist zu
  verlängern hieße, verwaiste Dateien länger zu halten — nicht geändert.
- Prüfungen (Gegenprobe gesehen: mit dem Stand vorher jeweils rot): `nachrichtAnhaengeZurueck`
  (8: Bytes + Vorschau, Verweis mit Ort, Altvorgang ohne Ort, verloren gezählt, bleibt gleich
  ohne Anhang, Merker je Konto/Gespräch, Abmelden), `VerloreneBuchung` (+2, Meldungstext des
  ersten Falls angepasst), `Nachrichten` (+5: vom Gerät ins Feld und mit „Senden“ hinaus,
  hochgeladen geholt mit abgeleitetem Ort, nicht zu holen → Hinweis und nichts verloren, „×“
  räumt, bleibt gleich: fremdes Gespräch), `chatbilder` (+1: Ort neben den Parametern; die
  Parameter selbst halten die bestehenden Fälle fest).
- Handbuch (Nachzug, Abschnitt Nachrichten): „Lehnt der Server eine ohne Empfang vorgemerkte
  Nachricht ab, liegen Text und Anhänge wieder im Eingabefeld. Schon hochgeladene Anhänge
  kommen dazu, sobald das Gespräch wieder offen ist — bis zu sieben Tage.“

## K-7 und K-6 Nachzug (29.11.2026): unverändert erneut senden, Klärfach, Push ohne Kundennamen

Nach `kanzlei-recherche.md`. P-8 nicht gebaut (Paket 23).

**K-7 „Unverändert erneut senden“** (`NichtAngekommen.tsx`, `lib/db/pg/scheinErneut.ts`):
- Beim Unterschreiben rechnet das Gerät SHA-256 über den unterschriebenen Inhalt samt beiden
  Unterschriften (`lib/scheinPruefsumme.ts`, Formel `shared/scheinHash.ts` = `app.schein_hash`).
  Sie liegt im Unterschreiben-Vorgang **neben** den Parametern (`daten.geraetPruefsumme`); das
  gewöhnliche Unterschreiben schickt die Datenbank also unverändert drei Parameter (Regel 14).
- „Unverändert erneut senden“ (Hauptknopf im Fenster, nur eigene Fälle, nur wer Scheine
  schreibt): nur lesend — die gesicherten `schein_speichern`-Vorgänge Wort für Wort, dann
  `schein_unterschreiben` mit `p_geraet_pruefsumme` und `p_erneut {erster_versuch,
  abgelehnt_wegen}`. Die Datenbank rechnet nach dem Schreiben `app.schein_hash` und weist bei
  Abweichung ab („Der Schein wurde seit der Unterschrift verändert — bitte neu unterschreiben
  lassen“, 22023). Die Gerätezeit der Unterschrift bleibt; „eingegangen am“ ist das
  bestehende `unterschrieben_am` (Server), dazu `work_sheets.erneut_gesendet {am,
  erster_versuch, abgelehnt_wegen}` und `geraet_pruefsumme`.
- Vorher: Stand am Server holen. Anderswo unterschrieben → nicht überschrieben (E49); mit
  genau diesen Unterschriften → „schon angekommen“ (der Fall wird abgelegt). Storniert →
  nein. Verworfen → zurückgeholt. Wartet der Schein schon im Ausgangsfach → nein (sonst
  doppelt). Ohne Netz für die Nachfrage → „bitte mit Empfang“.
- **Altdaten:** Sicherungen ohne Prüfsumme (vor dem 30.11.2026) → kein Knopf; das Fenster
  sagt „Unverändert erneut senden geht hier nicht. Beim Unterschreiben hat dieses Gerät noch
  keine Prüfsumme festgehalten (Schein von vor dem 30.11.2026). Ohne sie lässt sich nicht
  belegen, dass nichts verändert wurde — ansehen, als PDF ausgeben oder neu unterschreiben
  lassen.“ „Entwurf wieder aufnehmen“ steht dann als Hauptknopf, sonst im Menü.
- PDF eines erneut gesendeten Scheins: unter den Unterschriften „Unterschrieben am …
  (Gerätezeit) · beim Betrieb eingegangen am … Unverändert erneut gesendet — erster Versuch
  …, abgelehnt wegen: … Die Prüfsumme vom Gerät stimmte mit dem Inhalt überein.“ Jedes
  andere PDF bleibt unverändert.

**K-6 gesicherter Schein: Klärfach, Aufbewahrung, nie still löschen**
- Migration `20261130054000_klaerfach_und_erneut_senden.sql`: Tabelle
  `public.schein_klaerfaelle` (Betrieb, Schein, wer meldete, Kopf, Grund, Vorgänge samt
  Unterschriften, Prüfsumme, erster Versuch, gemeldet/aktualisiert/erledigt, `erledigt_wie`
  ∈ erneut_gesendet | wieder_aufgenommen | abgelegt). Zeilenschutz: lesen nur im eigenen
  Betrieb (`(select app.lesebetrieb())`), Buchhaltung/Spitze, Führung oder wer meldete;
  schreiben nur über `schein_klaerfall_melden` (jedes Betriebsmitglied, nur eigene Vorgänge
  dieses Scheins, 1–50, ≤ 4 MB; ergänzt einen offenen Fall) und
  `schein_klaerfall_erledigen` (Melder, Buchhaltung/Spitze, Führung). Gelöscht wird nie.
  `support_niemals`, `betrieb_unveraenderlich`, nur `select` für `authenticated`. In
  Datenauskunft (Mitarbeiter: eigene Meldungen; Kunde: Fälle samt Unterschrift) und Löschung
  (Mitarbeiter: Name → „Gelöschtes Konto“; Kunde: aufbewahrt, Art. 17 Abs 3 lit e DSGVO),
  in `kundenbezug_tabellen` und `kunden_zusammenfuehren`.
- Gerät: nach dem Sichern und bei jedem Nachsendelauf geht die eigene Kopie ins Klärfach
  (`klaerfaelleHochladen`); **erst nach der Bestätigung** vom Gerät. Scheitert es (kein Netz,
  alte Datenbank), bleibt sie.
- „Nicht angekommen“ zeigt Kopien auf diesem Gerät und die offenen Fälle, die die Anmeldung
  lesen darf (gleicher Schein an beiden Orten: einmal, als Fall). Bei fremden Fällen „gemeldet
  von …“; ansehen, PDF, „Als erledigt ablegen“ (Rückfrage: „Gelöscht wird er nicht …“).
  „Entwurf wieder aufnehmen“ öffnet einen eigenen Fall auch auf einem anderen Gerät
  (`eigenerKlaerfall`); nach dem Speichern wird er `wieder_aufgenommen` abgelegt.
- Aufbewahrung am Gerät (`aufraeumenUndErinnern`, `SicherungErinnerung` neben der Hülle in
  `App`): ab Tag 7 einmal am Tag eine stehende Meldung mit „Ansehen“; nach 30 Tagen geht eine
  Kopie **nur**, wenn sie als PDF ausgegeben wurde (`pdfAusgegebenAm`, gesetzt beim PDF) —
  mit Meldung. Ohne PDF bleibt sie. Abmelden: „Zuerst als PDF ausgeben“ im Dialog.

**K-6 Push am Sperrbildschirm** (Migration `20261130055000_push_ohne_kundenname.sql`):
`companies.push_kundenname` (Vorgabe aus — jeder Betrieb steht danach auf „aus“, die
Empfehlung); `push_einsatz` gibt `kundenname`, je Einsatz/Termin `ort` (Teil nach dem letzten
Komma ohne PLZ, `app.ort_aus_adresse`; ohne Komma kein Ort, sonst stünde die Straße da) und
beim Termin `nr`. `textEinsatzplan` (`shared/notifyLogic.ts`, `edge-shared-uebernehmen`
gelaufen; Kommentar in `push-melden`): ohne Einstellung „07:00 2026-014 in Graz“; Name nur
bei `kundenname === true` (fehlt das Feld — alte Datenbank —, bleibt der Name weg).
Einstellungen → Einsatzplan: Schalter „Kundennamen in Push-Meldungen zeigen“, Satz „Der Name
steht dann auch auf dem gesperrten Bildschirm.“, Empfehlung in der Hilfe der Karte.

**Prüfungen** (Gegenprobe jeweils gesehen, mit dem Stand vorher bzw. ohne die Zeile rot):
- DB: `scheinKlaerfach` (K-7 angenommen/abgewiesen/ohne Prüfsumme, bleibt gleich drei
  Parameter; Klärfach melden, ergänzen, nur eigene Vorgänge, Leserechte, kein direktes
  Schreiben, erledigen, Erneut-Senden schließt; Datenauskunft/Löschung Mitarbeiter und
  Kunde), `einsatzMeldung` (+Ort und Einstellung; genaue Erwartung um `kundenname: false`,
  `ort: null` erweitert), `mandantenTrennung` (Klärfach in den Leselisten),
  `personLoeschen` (`scheine_nicht_angekommen: 0`).
- Einheit: `scheinKlaerfachGeraet` (16: Prüfsumme = sha256(kanonisch), erneutSendbar,
  unveraendertErneutSenden je Fall, Fristen 7/30 nur mit PDF, bleibt gleich fremdes Konto,
  Klärfach hochladen/abgelehnt/fremd), `scheinPdfZustand` (+2), `einsatzMehrtage` (+3, die
  Fälle mit Namen tragen jetzt `kundenname: true`).
- Komponenten: `NichtAngekommen` (+8: Altdaten-Grund, Senden, Abweisung, Menü, Büroansicht
  mit Ablegen, eigener Fall auf anderem Gerät, schon da → abgelegt, Gerät+Fach einmal, PDF
  vermerkt), `WorkSheetView` (Prüfsumme an `signWorkSheet` = sha256 des Belegs; Fall aus dem
  Klärfach wieder aufnehmen und ablegen; bleibt gleich ohne `gesichert=1`),
  `SicherungErinnerung` (3), `AbmeldenUngesendet` (+2), `SettingsView` (+2; vier bestehende
  Erwartungen um `pushKundenname: false` erweitert).

- Wächter nachgezogen: `datenschichtVertrag.txt` (`signWorkSheet` mit optionalem vierten
  Parameter — verträglich), `auskunftDatei.ts` (Name für `scheine_nicht_angekommen` im
  Löschdialog), `spaltentypen.ts` (`schein_klaerfaelle`).
- Läufe am Ende: tsc, lint, alle Einheits-/Komponentenprüfungen (596 Dateien, 9 355 Fälle)
  grün. DB (unter der Sperre): scheinKlaerfach, einsatzMeldung, schema, personLoeschen,
  datenauskunft, kundenZusammenfuehren, scheinListen, scheinOhneEmpfang,
  scheinNichtAngekommen, leseregelnGleichwertig, push, nachrichten grün. Rot und **nicht von
  diesem Paket**: `mandantenTrennung` (Füllen von `annahme_agb_dateien`, Prüfbedingung
  `bytes`) und `spaltentypen` (`angebot_links.vertrag_widerrufen_am`,
  `…widerruf_gemeldet_am`, `annahme_agb_dateien.angelegt_am`) — Tabellen eines anderen
  Pakets im geteilten Stapel; die Klärfach-Einträge beider Wächter sind drin.

**Offen (naheliegende Fassung gebaut):** (1) Wer einen Fall gemeldet hat, liest ihn selbst
(auch ohne Büro-Rolle) — nötig, damit „Nicht angekommen“ auf einem anderen Gerät und nach dem
Hochladen weiter funktioniert; K-6 nennt nur Büro/Führung. (2) Senden und Wiederaufnehmen
nur durch den Melder: die Vorgänge tragen sein Konto; das Büro legt ab oder gibt als PDF aus.
(3) Ein Termin-Ort (`ort_name`) wird als Ort gezeigt — er ist ein Ortsname, kein Kunde.

**Grenzen (mit Grund):** Altdaten ohne Prüfsumme lassen sich nicht unverändert erneut senden
(Altdaten; Beweiswert). Ein ohne Netz vorgemerktes Erneut-Senden lässt den Fall im Klärfach
offen, bis es ankommt (dann schließt ihn die Datenbank).

**Für das Zusammenführen:** Migrationen 054000 → 055000 (nach 050000–053000), eingespielt.
`schein_unterschreiben` neu mit fünf Parametern (drop + create, Grants authenticated und
service_role) — ein späteres Paket baut darauf auf (Regel 13). Edge Function `push-melden`
und `shared/notifyLogic.ts` geändert: **`tests/supabase/push.test.ts`** beim Zusammenführen
mit `supabase functions serve` laufen lassen. `NichtAngekommen` liest jetzt auch das Klärfach
(Tabellen-Select, keine neue lesende Funktion). Browserwege: „Nicht angekommen“ mit
„Unverändert erneut senden“, Büroansicht mit „Als erledigt ablegen“, Einstellungen → Schalter.

**Nachzug-Texte:**
- Handbuch, Handwerksscheine „Ohne Empfang“: „Ein Schein, der vor Ort unterschrieben wurde
  und nicht angekommen ist, lässt sich mit ‚Unverändert erneut senden‘ genau so senden, wie er
  unterschrieben wurde; die Datenbank prüft das an einer Prüfsumme vom Gerät. Die Zeit der
  Unterschrift bleibt, der Eingang beim Betrieb steht getrennt daneben, auch im PDF. Sobald
  Netz da ist, liegt der Schein im Klärfach des Betriebs; Buchhaltung und Führung sehen ihn
  dort und können ihn als erledigt ablegen. Eine Kopie, die nur auf dem Gerät liegt, erinnert
  ab dem siebten Tag; nach 30 Tagen geht sie nur, wenn sie als PDF ausgegeben wurde.“
- Handbuch, Einstellungen → Einsatzplan: „Die Meldung ‚Dein Einsatzplan hat sich geändert‘
  nennt Uhrzeit, Baustellennummer und Ort. Den Kundennamen nur, wenn ‚Kundennamen in
  Push-Meldungen zeigen‘ eingeschaltet ist — er steht dann auch auf dem gesperrten
  Bildschirm.“
- Stand: K-7 und K-6 (Aufbewahrung, Klärfach, Push) erledigt; P-8 bleibt Paket 23.
- Grenzen-Dokument: die beiden neuen Zeilen zu K-7/K-6 unter „Nachzug“ oben **ersetzen**
  durch: „Ein nicht angekommener Schein ohne Prüfsumme vom Gerät (vor dem 30.11.2026) lässt
  sich nicht unverändert erneut senden — Grund: Altdaten, ohne Prüfsumme kein Beleg der
  Unverändertheit.“ und „Schon hochgeladene Anhänge einer abgelehnten Nachricht gibt es nur
  sieben Tage — Grund: Datenschutz (verwaiste Dateien räumt der Nachtlauf).“

## Für das Zusammenführen

- Reihenfolge der Migrationen: 050000 → 051000 → 052000 → 053000 (unabhängig voneinander;
  alle auf dem Endstand vom 29.11.). Sie wurden in den geteilten Stapel eingespielt.
  Fasst ein anderes Paket `schein_speichern`, `krankmeldung_speichern`,
  `push_bei_abwesenheit`, `wochenplan_abwesend` oder `krank_rueckwirkend_pruefen` an, baut
  das spätere auf diesen Fassungen auf (Regel 13).
- **Edge Function** `push-melden` geändert (+ `shared/notifyLogic.ts`, `edge-shared-uebernehmen`
  gelaufen): beim Zusammenführen `tests/supabase/push.test.ts` mit `supabase functions serve`
  laufen lassen; neuer Fall dort nicht angelegt (Einheit in `notifyLogic.test.ts`).
- Wächter aus Paket 1 (Support/Textersatz): neue Funktionen `public.meine_abwesenheit`
  (Support bekommt 42501 — `app.betrieb()` leer, gewollt: es ist die eigene Abwesenheit),
  `public.angemeldet_pruefen`, `public.push_andere_geraete_abmelden` (Support-Konto hat
  keine `user_prefs` → nichts), `app.schein_kunde`. Neu definiert vom Endstand (Textersatz-
  Wächter: Ausnahme mit Grund „bewusste Neudefinition vom Endstand“):
  `krankmeldung_speichern`, `push_bei_abwesenheit`, `schein_speichern`,
  `wochenplan_abwesend`, `krank_rueckwirkend_pruefen`.
- Funktionsinventar: entfernt wurde keine Bedienstelle; an einer eigenen Krankmeldung,
  deren Ende älter als 14 Tage ist, steht statt „Ende ändern“ ein Satz (der Knopf hätte
  immer eine Abweisung geliefert) — Eintrag in `docs/ui-umbau/v10-entfernt.json` mit diesem
  Grund, falls der Inventar-Vergleich anschlägt.
- Ersatzmodule der Vorschau ergänzt (`tools/vorschau/sitzung.ts`: `sitzungBeendetGrund`;
  `tools/vorschau/leer.ts`: `nachPasswortwechsel`, `clientMitToken`) — Wächter
  `vorschauErsatz.test.ts`. `NichtAngekommen` hört auf „jetzt aktualisieren“
  (`aktualisierenRegel.test.ts`). Der Titel der Abmelde-Rückfrage bleibt „Noch nicht
  gesendet“ (Funktionsinventar).
- Browserwege (beim Zusammenführen): Scheinliste mit „Nicht angekommen“ (Handy/Tablet),
  Wiederaufnahme → Formular mit Hinweis, Meldung mit „Erneut anfordern“.

## Nachzug

**Handbuch** (`docs/handbuch/handbuch.html`):
- Handwerksscheine, Abschnitt „Ohne Empfang“, neuer Absatz: „Lehnt der Server einen ohne
  Empfang gespeicherten Schein später ab — etwa weil der Entwurf inzwischen im Büro verworfen
  wurde —, geht er nicht mehr verloren: er liegt samt Unterschriften unter
  Handwerksscheine, „Nicht angekommen“. Dort lässt er sich ansehen, als PDF ausgeben (als
  Kopie vom Gerät gekennzeichnet) und als Entwurf unter seiner bisherigen Kennung wieder
  aufnehmen; dann wird neu unterschrieben. Er ist nur unter der eigenen Anmeldung auf diesem
  Gerät zu sehen; beim Abmelden fragt die App nach.“
- Material anfordern: „Lehnt der Server eine ohne Empfang gespeicherte Anforderung ab, nennt
  die Meldung Artikel, Menge, Baustelle und Grund; ‚Erneut anfordern‘ legt sie wieder in den
  Warenkorb.“ Nachrichten: „… liegt der Text wieder im Eingabefeld des Gesprächs.“
- Krankmeldung: „Das Ende einer eigenen Krankmeldung lässt sich selbst nur für Tage bis
  14 Tage zurück ändern; wer länger nicht verlängert hat, lässt das Büro verlängern. Ändert
  jemand den Zeitraum selbst, bekommt das Büro die Meldung ‚Krankmeldung geändert‘.“
- Mein Konto / Passwort: „Nach dem Ändern des Passworts bekommen die anderen Geräte keine
  Meldungen mehr; dieses Gerät behält sie.“
- Anmeldung: „Wird eine Anmeldung anderswo beendet (anderes Gerät, Rollenwechsel,
  Deaktivieren), steht spätestens nach einer Minute die Anmeldemaske da — mit dem Grund.“
- Planung/Startseite: „Kommen die Abwesenheiten nicht, sagt die Tagesplanung und die
  Startseite ‚Abwesenheiten nicht geladen‘ mit ‚Erneut versuchen‘.“ Mein Einsatzplan: eigene
  Abwesenheit unabhängig von „Wochenplan für alle“.
- Stempel: Zahl der Prüfungen beim Zusammenführen neu zählen.

**Stand** (`docs/stand-2026-10-03.md`, neuer Abschnitt „Paket 5 der Durchsicht vom
23.11.2026 — Ohne Netz und stille Fehlschläge“): je Kürzel eine Zeile wie oben unter
„Gebaut“; offen: K-7 (unverändert erneut senden), K-6 (Aufbewahrung der Sicherung).

**Grenzen-Dokument** (`docs/grenzen-durchsicht-2026-10-24.md`):
- Tabelle B, Zeile E49 einengen: „Ein vorgemerkter Schein, der anderswo UNTERSCHRIEBEN
  wurde, überschreibt ihn nicht (eingefrorener Beleg — fachlich). Die Eingabe geht dabei
  nicht verloren: sie liegt unter ‚Nicht angekommen‘.“ (4.10 Nr. 22)
- Neu: „Ein nicht angekommener Schein lässt sich vor der Antwort der Kanzlei (K-7) nicht
  unverändert mit den vorhandenen Unterschriften erneut senden — Grund: rechtlich (liegt bei
  der Kanzlei).“
- Neu: „Wie lange ein gesicherter, nicht angekommener Schein auf dem Gerät liegen darf, ist
  nicht begrenzt; er bleibt bis zum Wiederaufnehmen oder Löschen — Grund: Datenschutz,
  liegt bei der Kanzlei (K-6).“
- Neu: „Die eigene Abwesenheit fragt ‚Mein Einsatzplan‘ in Stücken von 400 Tagen;
  `wochenplan_abwesend` antwortet höchstens für 62 Tage und meldet darüber einen Fehler —
  Grund: Last (Skalierung), die App fragt nie länger.“
- Nr. 48 (Vorgemerktes bleibt nach dem Abmelden): ergänzen „… und nicht angekommene
  Scheine samt Unterschriften; die App fragt vor dem Abmelden.“
