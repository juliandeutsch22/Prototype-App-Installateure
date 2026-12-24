# Paket „Annahme per Link rechtssicher“ (aus Paket 18 und 22 vorgezogen): Umsetzung

Stand 29.11.2026. Zweig `worktree-agent-a6d11e2886d91d3ec` (auf `claude/stoic-meitner-hkci6t`,
also mit Paket 1, 3, 4, 5, 6). Migration `20261130080000_annahme_recht.sql` (im lokalen Stapel
eingespielt, nachdem `tests/supabase/annahmeRecht.test.ts` am alten Stand rot war: 21 von 21).
Grundlage: Kanzleirecherche K-4 und K-8, Plan A-9, D2-C13, N-A-1 / E-F20.

> **Erledigt am 24.12.2026:** Der Wortlaut ist gegen das RIS gehalten und umgestellt
> (`20261224005000_widerruf_muster_2026.sql`, Stand §123). Der Kasten beschreibt den Bau davor.
>
> **Wortlaut der Muster — abgleichen.** Die RIS-Fassung von Anhang I FAGG ab 1.10.2026
> (VerbRÄG 2026) war in dieser Sitzung nicht abrufbar (`ris.bka.gv.at`, `gesetzefinden.at`
> außerhalb des erlaubten Netzes). Gebaut ist der Wortlaut des **bisherigen Anhang I**
> (BGBl. I Nr. 33/2014, gültig bis 30.09.2026), Variante Dienstleistung, mit den
> Gestaltungshinweisen 1 (Frist ab Vertragsabschluss), 2 (Unternehmer), 3 (elektronischer
> Widerruf auf der Seite — die Internet-Adresse ist als „Funktion ‚Vertrag widerrufen‘ auf der
> Seite dieses Angebots“ eingesetzt, weil die Adresse den geheimen Schlüssel trägt) und 6
> (anteiliger Betrag). Gekennzeichnet in der Einstellung („Wortlaut gegen die RIS-Fassung ab
> 1.10.2026 abgleichen“), im Schnappschuss (`musterFassung`) und hier. **Vor der Auslieferung
> gegen das RIS abgleichen**; eine Änderung des Wortlauts heißt: `MUSTER_BELEHRUNG` /
> `MUSTER_FORMULAR` in `shared/annahmeRecht.ts` UND `app.annahme_muster` in einer neuen
> Migration — die Prüfung „SQL wortgleich mit shared“ hält beide zusammen. Schon erzeugte
> Links behalten ihren Text (Prüfsumme).

## Gebaut (je Kürzel: was, wo, Migration)

- **A-9 / K-4 Einstellungen** — `companies.annahme_agb_text`, `annahme_agb_pdf`,
  `annahme_belehrung`; neue Tabelle `annahme_agb_dateien` (PDF je Inhalt einmal, nie
  überschrieben; Zeilenschutz Führung/Buchhaltung/Spitze ohne Support, Spalte `inhalt` nicht
  lesbar, Schreiben nur über `annahme_agb_speichern` — nur Spitze, nur PDF, ≤ 2 MB). Auslöser
  `companies_annahme_agb` weist einen Verweis auf eine fremde/unbekannte Datei ab. Oberfläche
  `src/features/settings/AnnahmeRechtstexte.tsx` unter Einstellungen → Rechnungsvorgaben
  (nach „Belege per Mail“, nur bei eingeschaltetem Modul „Annahme per Link“): AGB-Text,
  AGB-PDF (hochladen/entfernen), Belehrung vorbelegt mit dem Muster („Auf Muster
  zurücksetzen“, gespeichert wird nur eine Abweichung), Formular als Vorschau, Warnung ohne
  Antwortadresse, Hinweis auf die Innungs-Muster-AGB (wko.at). Kein Mustertext für AGB.
- **A-9 Schnappschuss** — `app.angebot_link_schnappschuss` schreibt `fassung: 2` und `recht`
  (`app.angebot_link_recht`): `verbraucher` (`app.kunde_ist_verbraucher` = dieselbe Regel wie
  `istUnternehmerKunde`, Verzugszinsen: Kundenart, sonst UID; ohne Kunde Verbraucher), `agb`
  (Text und/oder PDF mit SHA-256, Name, Größe), gefüllte `belehrung` und `formular`
  (`app.annahme_muster`, `app.annahme_unternehmer` = Name, Anschrift, Kontaktzeile,
  Antwortadresse), `musterFassung`, `belehrungEigen`. Die Prüfsumme läuft wie bisher über den
  ganzen Stand → deckt die Rechtstexte. Alte Links (`fassung: 1`) unverändert.
- **K-4 Annahme** — neue Überladung `angebot_link_annehmen(…, p_email, p_gelesen, p_verlangt)`;
  Kern `app.angebot_link_annehmen_kern` (Rumpf vom Endstand, Paket 3). Bei `fassung: 2`:
  „gelesen“ Pflicht, wenn AGB oder (bei Verbrauchern) Belehrung da sind; E-Mail Pflicht für
  Verbraucher; Verlangen nach § 10 freiwillig. Neue Spalten `angenommen_email`,
  `rechtstexte_gelesen`, `vorzeitig_verlangt`. Die bisherige Überladung (4 Angaben) bleibt und
  nimmt an wie bisher (Regel 14, ältere Edge Function).
- **K-4 Rücktrittsfunktion (§ 13a)** — `angebot_link_vertrag_widerrufen(p_hash, p_name,
  p_email)` (nur Dienstschlüssel über die Edge Function, wie die Annahme; Rate-Limit des Links;
  nur Verbraucher mit Rechtstexten; nur in der Frist `app.ruecktritt_frist_ende`: 14 Tage ab
  Abschluss, Ende auf Sa/So/Feiertag → nächster Werktag, sichere Seite); Spalten
  `vertrag_widerrufen_am`, `widerruf_name`, `widerruf_email`, `widerruf_gemeldet_am`. Das
  Angebot bleibt „Angenommen“, die Baustelle steht — das Büro nimmt die Annahme zurück.
  Kundenseite: „Vertrag widerrufen“ → Formular (Angebot vorbefüllt, Name, E-Mail) →
  „Widerruf bestätigen“ → „Sie haben den Vertrag am … widerrufen. Die Eingangsbestätigung wurde
  an … gesendet.“
- **K-4 Bestätigung (§ 7 Abs 3) und Eingangsbestätigung (§ 13a)** — Edge Function
  `angebot-annahme` sendet sofort nach der entscheidenden Annahme bzw. dem Widerruf; Text und PDF
  (`shared/annahmeRecht.ts` `mailInhalt`, `shared/textPdf.ts`) aus dem Schnappschuss: Angebot
  mit Positionen und Summen, Nachweis (Name, Zeitpunkt, Prüfsumme), Verlangen, AGB-Text,
  Belehrung, Formular; das AGB-PDF als zweiter Anhang (`shared/smtp.ts`: `weitere`). Weg des
  Belegversands: `annahme_mail_daten`, `annahme_mail_vorbereiten` (Antwortadresse, Rate-Limit
  je Betrieb 100/h, 400/Tag, je Angebot und Art 5/h, Blindkopie an den Betrieb, Protokoll in
  `beleg_versand` mit neuen Arten `annahme`/`widerruf`, Leseregel erweitert),
  `beleg_versand_festhalten` (unverändert). Kein neues Geheimnis. „Erneut senden“ im Angebot:
  Aktion `bestaetigung_erneut` der Edge Function mit der Anmeldung der Person (Führung).
- **K-8 / D2-C13 Reihenfolge (für alle Kunden)** — `AngebotAnnahmeSeite.tsx`: Kopf mit
  Kennwerten und „Zur Annahme ↓“ (scrollt, ohne das Fragment = den Schlüssel anzufassen), Angaben
  (neu: „Von“ mit Anschrift und Kontakt des Betriebs), Positionen, Anmerkungen, Rechtstexte
  (aufklappbar, „Als PDF speichern“, AGB-PDF öffnen), Zusammenfassung unmittelbar vor der
  Erklärung („Sie nehmen an: Angebot … vom … — erste Positionen — Gesamtpreis … inkl. … % USt“),
  Annahme-Blatt (Name, E-Mail bei Verbrauchern, „gelesen“, Verlangen nach § 10, Kästchen
  „verbindlich“, Unterschrift), Knopf **„Zahlungspflichtig annehmen“**; „Ablehnen …“, PDF und
  Prüfsumme wie bisher.
- **N-A-1 / E-F20 / K-8 Wortlaut** — `app.angebot_link_zustand`: `zurueckgenommen`, wenn die
  Annahme nach dem Link zurückgenommen wurde (nicht, wenn danach intern wieder angenommen);
  `vertrag_widerrufen` vor allem anderen. `app.angebot_link_kundensicht`: beide 30 Tage nach dem
  letzten Ereignis lesbar. `app.angebot_link_antwort`: für die entschiedenen Zustände nur
  zusätzliche Schlüssel mit Wert (ein alter Link antwortet genau wie bisher); der interne Grund
  geht nie hinaus. Kundenseite: Marke „Nicht mehr beauftragt“ und der Satz aus K-8 mit
  Annahme-, Rücknahmedatum und Kontakt; nach einem Widerruf der Satz aus K-8. Der Nachweis bleibt.
  `shared/angebotLink.ts`: `KUNDEN_ZUSTAENDE` um beide ergänzt.
- **Büro** — `AnnahmeLink.tsx`/`annahmeLink.ts`: Zustände „Zurückgenommen“ und „Vom Kunden
  widerrufen“ mit Text; Zeile „Verbraucher · … gelesen · Beginn vor Fristende verlangt/nicht ·
  Rücktrittsfrist bis …“; Bestätigung/Eingangsbestätigung „versendet am …“ oder „nicht
  hinausgegangen (Grund)“ mit „Erneut senden“; Unterschrift bleibt sichtbar.
  `angebot_links_stand` liefert dazu `fassung`, `verbraucher`, `mit_agb`, `frist_ende`,
  `widerruf_bis`, `zurueckgenommen_am`, `bestaetigung`, `widerruf_bestaetigung` (Schnappschuss
  weiter nicht). `AngebotView.tsx`: Marke „vom Kunden widerrufen“, Hinweis oben mit „Annahme
  zurücknehmen …“ (Grund vorbelegt; die Rückfrage nennt wie bisher, was mit der Baustelle
  geschieht — nichts wird still gelöscht).
- **Startseite** — `angebot_widerrufe_offen()` (lesend; `LESENDE_FUNKTIONEN`, `netzFrist.ts`,
  Support-Wächter: verschlossen): Geschäftsführung/Administration ein Thema unter „Heute“,
  Projektleitung und Buchhaltung ein Abschnitt „Vom Kunden widerrufen“ — bis die Annahme
  zurückgenommen ist. Push: `push_angebot_link` meldet den Widerruf genau einmal
  („Angebot … widerrufen“, eigene Kennung `…-widerruf` in `shared/notifyLogic.ts`).
- **Planung (K-4 Nr. 3)** — `baustelle_ruecktrittsfrist(p_baustelle)` (lesend, ohne Recht eine
  leere Liste); `EinsatzFormular.tsx`: vor dem 15. Tag (bzw. dem Tag nach einem verschobenen
  Fristende) „Frühester Arbeitsbeginn: …“ als Warnung, „Einplanen geht trotzdem“; ein Widerruf
  mit noch stehender Annahme als Alarm. Planen bleibt möglich.
- **Datenauskunft und Löschung** — Textersatz auf dem Endstand: `person_auskunft` nennt je
  Annahme-Link E-Mail, „gelesen“, Verlangen, Widerruf (Zeitpunkt, Name, E-Mail);
  `person_loeschen` (Kunde) leert `angenommen_email` und `widerruf_email`; Name, Unterschrift
  und Zeitpunkte bleiben als Nachweis neben dem aufbewahrten Angebot (wie bisher die Annahme).
  Die Mailprotokolle (`beleg_versand`) gehen über den bestehenden Weg (Adressen → „entfernt“).

## Prüfungen (Datei, Fälle, Gegenprobe)

- `tests/supabase/annahmeRecht.test.ts` (21 Fälle): Schnappschuss Verbraucher/Unternehmer/
  ergänzte Belehrung, Prüfsumme über den Text; SQL-Muster und `{unternehmer}` wortgleich mit
  `shared`; `kunde_ist_verbraucher` = `istUnternehmerKunde` (8 Fälle); Annahme ohne E-Mail/ohne
  „gelesen“ abgewiesen, mit beidem samt Verlangen gespeichert; Unternehmer mit/ohne AGB;
  **bleibt gleich**: 4-Angaben-Überladung, alter Link (`fassung: 1`, Antwortschlüssel wie
  bisher); **N-A-1**: nach Rücknahme `zurueckgenommen` in `angebot_link_zustand` und
  `kundensicht`, Grund nicht in der Antwort, Nachweis bleibt; intern wieder angenommen →
  `angenommen`; Widerruf in der Frist, einmal, Startseite bis zur Rücknahme (Führung, PL,
  Buchhaltung; Monteur abgewiesen), nicht nach der Frist/bei Unternehmern/offenen Links, nicht
  mit einem Konto; Fristende über Wochenende und Weihnachten; Mail-Daten/-Protokoll (Rolle,
  Blindkopie, Antwortadresse, 5/h); früheste Arbeit; Push genau einmal; Auskunft/Löschung; AGB-PDF
  (nur PDF, nur Spitze, Datei von damals über den Schlüssel, unbekannter Verweis abgewiesen,
  Tabelle nicht direkt beschreibbar). **Gegenprobe gesehen**: ohne Migration 21/21 rot.
- `tests/unit/annahmeRecht.test.ts` (14): Zusammenfassung, Kästchen-/E-Mail-Regeln, Verlangen,
  `{unternehmer}`, Text-PDF (gültige Verweistabelle, WinAnsi-Umlaute, Klammern, 60.000 Zeichen
  über Seiten), Mailinhalt Annahme/Widerruf, **bleibt gleich**: Mail ohne weitere Anhänge
  Zeichen für Zeichen wie bisher; Push-Kennung; Büro-Texte. Gegenprobe: ohne die neuen Module
  nicht ladbar (rot).
- `tests/components/AngebotAnnahmeSeite.test.tsx` (18; 7 neu, die bestehenden auf den neuen
  Knopftext gestellt): Reihenfolge im DOM (Angaben, Positionen, Anmerkungen, Zusammenfassung vor
  dem Knopf), „Zur Annahme ↓“, Rechtstexte vor der Erklärung, Verbraucherablauf mit Anfrage samt
  E-Mail/„gelesen“/Verlangen, Unternehmer, **bleibt gleich** ohne Rechtstexte (Anfrage wie
  bisher, Fall „nimmt erst mit Name …“), Widerruf von „Vertrag widerrufen“ bis
  „Widerrufen am …“, kein Widerruf ohne Frist, „Nicht mehr beauftragt“ mit dem Satz aus K-8 und
  ohne Grund im DOM; Ablehnen, PDF, Prüfsumme wie bisher. **Gegenprobe gesehen**: mit der Seite
  von vorher 11 von 18 rot.
- `tests/components/AngebotLink.test.tsx` (+4): Rechtstextzeile, Bestätigung versendet/
  gescheitert mit „Erneut senden“, Zurückgenommen, Widerruf-Hinweis mit vorbelegtem Grund.
  **Gegenprobe gesehen**: mit `AnnahmeLink.tsx`/`annahmeLink.ts`/`AngebotView.tsx` von vorher
  4/4 rot.
- `tests/components/DashboardView.test.tsx` (+2): Thema für die GF, Abschnitt für PL und
  Buchhaltung. **Gegenprobe gesehen** (mit `aufbau.ts` von vorher 2/2 rot). Bestehender Fall
  „Buchhaltung fragt `listUeberLinkAngenommen` nicht“ grün.
- `tests/components/EinsatzRuecktrittsfrist.test.tsx` (3): Warnung vor dem 15. Tag, Widerruf als
  Alarm, **bleibt gleich** (danach, mit Verlangen, ohne Frist keine Warnung). **Gegenprobe
  gesehen** (Formular von vorher 3/3 rot). `EinsatzFormularLive.test.tsx` unverändert grün.
- `tests/components/AnnahmeRechtstexte.test.tsx` (3): Muster vorbelegt, nur Abweichung
  gespeichert, zurücksetzen, PDF als Base64, Warnung ohne Antwortadresse, nur lesen ohne Recht.
- Angepasst (bewusst): `tests/unit/annahmeLink.test.ts` (zwei neue Kundenzustände),
  `tests/unit/schalterRegel.test.ts` (drei Bestätigungs-Kästchen auf der Kundenseite),
  `docs/ui-umbau/v10-entfernt.json` (Knopf „Verbindlich annehmen“ → „Zahlungspflichtig
  annehmen“, `seit: 2026-11-29`), `tests/supabase/mandantenTrennung.test.ts`
  (`annahme_agb_dateien` lesbar wie `angebot_links`, Füllwerte), `supportEinblickWaechter`
  (drei lesende Funktionen verschlossen), `src/lib/db/pg/spaltentypen.ts`.
- `tests/supabase/angebotLinkFunktion.test.ts` (HTTP, **nicht örtlich gelaufen** — die Edge
  Functions laufen im Stapel nicht aus dieser Arbeitskopie): Schlüssel des Schnappschusses mit
  `recht`; Annahme mit E-Mail und „gelesen“ (der Testkunde ohne Kundensatz ist Verbraucher),
  `link_id` geht nicht hinaus; neu: 422 ohne E-Mail/„gelesen“, Widerruf über HTTP, 409 bei
  offenem Link, `agb` ohne Datei 404, `bestaetigung_erneut` ohne Anmeldung 401.
- Einheitslauf ganz: 9.368 bestanden, 4 rot (Startseiten-Katalog `einrichtung.ts` ohne das neue
  Thema „widerrufe“, `font-medium` auf der Kundenseite, ein langer Warntext im Angebot) — alle
  vier behoben und die betroffenen Dateien danach grün nachgelaufen (159/159).
- Läufe: `tsc` grün, `lint` grün; Datenbank (unter der Sperre) grün: annahmeRecht, angebotLink,
  annahmeZuruecknehmen, annahmeLinkNeuereFassung, annahmeNurMitPositionen, nachtrag,
  pushAngebotLink, belegMail, datenauskunft, angebotVersandPruefen, ruecklauf, liegenschaften,
  schema, betriebAuszug, ausleitung, aufraeumen, kundenZusammenfuehren, leseregelnGleichwertig,
  realtimeLoeschung, auszugInTeilen. Rot nur durch Stände anderer Pakete im geteilten Stapel
  (nicht dieses Pakets): `personLoeschen` (`scheine_nicht_angekommen`), `aenderungsjournal`
  (`zahlungseingaenge.geldweg`), `spaltentypen` und `mandantenTrennung` (`schein_klaerfaelle`),
  `supportEinblickWaechter` (`angemeldet_pruefen`, `meine_abwesenheit` ohne Eintrag).
  Die Edge Functions sind mit einem Deno-Typgerüst gegen `tsc` geprüft (angebot-annahme,
  push-melden, beleg-mail).

## Nicht gebaut / offen

- ~~**Wortlaut ab 1.10.2026**~~ — erledigt am 24.12.2026; siehe Kasten oben (Grund: Quelle in der Sitzung nicht abrufbar;
  kein erfundener Gesetzeswortlaut).
- **Zahlungsbedingungen, Ausführungszeitraum in den Angaben** (K-8 Nr. 2) — stehen nicht im
  Schnappschuss; das bringt A-8 (Paket 22: Texte und Bedingungen je Betrieb). Grund: liegt bei
  einem anderen Punkt, der den Schnappschuss um diese Felder erweitert; hier nichts erfunden.
- **„Widerrufen“ in der Angebotsliste** — sichtbar im Angebot (Marke, Hinweis), auf der
  Startseite (bis zur Rücknahme) und per Push; in der Liste kommt der Zustand mit dem einen Umbau
  der Seite Angebote in Paket 18 (Regel 6: jede Seite genau einmal) — dort als Schritt eingetragen.
- **Alte Links (`fassung: 1`)** zeigen keine Rechtstexte und keinen Widerruf — auch nicht, wenn
  sie nach dem 1.10.2026 von einem Verbraucher angenommen werden. Grund: Altdaten (der Stand ist
  von der Prüfsumme gedeckt und wird nicht umgeschrieben). Abhilfe im Büro: einen neuen Link
  erzeugen. **Beim Zusammenführen gebaut (29.11.2026):** an jedem offenen alten Link steht in der
  Angebotsakte der Hinweis, ihn für einen Privatkunden zu widerrufen und neu zu erzeugen
  (`AnnahmeLink.tsx`; `AngebotLink.test.tsx` „Alter Link ohne Rechtstexte“, Gegenprobe rot).
- **Ohne Mailversand (SMTP) oder ohne Antwortadresse** geht keine Bestätigung automatisch
  hinaus; das Angebot zeigt „nicht hinausgegangen“ mit „Erneut senden“, die Einstellung warnt.
  Grund: liegt beim Betrieb bzw. Betreiber (Einrichtung), keine neuen Geheimnisse.
- **Fristende am Wochenende/Feiertag** wird auf den nächsten Werktag geschoben (Fristen-VO
  1182/71; ob sie für § 11 FAGG gilt, war nicht sicher zu belegen) — sichere Seite für Kunde und
  Planung. Offen für die Kanzlei.
- Die 4-Angaben-Überladung von `angebot_link_annehmen` kann entfallen, sobald keine ausgelieferte
  Edge Function sie mehr ruft (L-14).

## Für das Zusammenführen

- **Edge Functions neu ausliefern**: `angebot-annahme` (neue Aktionen, Mailversand), `push-melden`
  (eigene Push-Kennung für den Widerruf; Text kommt schon aus `entscheidung`), `beleg-mail`
  (nur `_shared/smtp.ts` erweitert, Verhalten gleich). Vorher `node scripts/edge-shared-uebernehmen.mjs`
  (neu in `shared/`: `annahmeRecht.ts`, `textPdf.ts`).
- **Prüfungen beim Zusammenführen**: `tests/supabase/angebotLinkFunktion.test.ts` (HTTP, mit
  `supabase functions serve`), dazu `belegMail.test.ts`, `pushAngebotLink.test.ts`.
- **Reihenfolge der Auslieferung**: Datenbank vor Edge Function. Im Zwischenraum: die alte
  Function ruft die 4-Angaben-Überladung (nimmt an wie bisher, ohne E-Mail, ohne Bestätigung)
  und kennt `zurueckgenommen`/`vertrag_widerrufen` nicht (der Kunde sähe dort „Link nicht
  gültig“) — kurz halten.
- Wächter anderer Pakete: `supportEinblickWaechter` hat drei neue Einträge (verschlossen);
  `mandantenTrennung` `annahme_agb_dateien`; `funktionsinventar` über `v10-entfernt.json`;
  `schalterRegel` Kästchenzahl der Kundenseite. Textersatz an `person_auskunft`/`person_loeschen`
  (kein `create function` → Wächter Textersatz unberührt).
- Konflikte möglich mit Paket 18/22 (`AngebotAnnahmeSeite.tsx`, `AngebotView.tsx`,
  `app.angebot_link_*`, A-8 im Schnappschuss): A-8 baut auf `fassung: 2` auf und ergänzt Felder.

## Nachzug Handbuch, Stand, Grenzen

**Handbuch** (Abschnitt „Annahme per Link“): „Die Kundenseite zeigt zuerst Angaben, Positionen
und die Rechtstexte, unmittelbar vor der Erklärung eine Zusammenfassung mit dem Gesamtpreis; der
Knopf heißt ‚Zahlungspflichtig annehmen‘. Unter Einstellungen → Rechnungsvorgaben → ‚Annahme per
Link: Rechtstexte‘ trägt die Geschäftsführung Geschäftsbedingungen (Text oder PDF) ein; die
Rücktrittsbelehrung ist mit dem Muster nach Anhang I FAGG vorbelegt. Verbraucher (Kundenart
‚privat‘, oder ohne Angabe und ohne UID) sehen Belehrung und Muster-Widerrufsformular, geben
eine E-Mail-Adresse an, bestätigen das Lesen und können verlangen, dass vor Ablauf der
Rücktrittsfrist begonnen wird. Nach der Annahme geht sofort eine Bestätigung mit PDF hinaus.
14 Tage lang steht auf der Seite ‚Vertrag widerrufen‘; ein Widerruf erscheint im Angebot und auf
der Startseite, bis die Annahme zurückgenommen ist. Ohne Verlangen warnt das Einsatzformular
vor einem Arbeitsbeginn vor dem 15. Tag. Nimmt der Betrieb eine Annahme zurück, liest der Kunde
‚Nicht mehr beauftragt‘ — der Nachweis bleibt.“ Stempel: Zahl der Prüfungen nach dem
Zusammenführen.

**Stand** (neuer Abschnitt): „Annahme per Link rechtssicher (29.11.2026, aus Paket 18/22
vorgezogen): A-9, D2-C13, N-A-1 erledigt nach K-4/K-8; offen: Wortlaut Anhang I gegen RIS ab
1.10.2026 abgleichen; Zahlungsbedingungen in den Angaben mit A-8; ‚Widerrufen‘ in der
Angebotsliste.“

**Grenzen-Dokument** (neu): (1) Inhalt der Geschäftsbedingungen — Grund: liegt beim Betrieb
(Vertragsgestaltung, KSchG); Senklot stellt Platz, Nachweis, Hinweis auf das Innungsmuster.
(2) Alte Annahme-Links ohne Rechtstexte — Grund: Altdaten (Schnappschuss mit Prüfsumme). (3)
Bestätigung nur mit eingerichtetem Mailversand und Antwortadresse — Grund: liegt beim Betrieb/
Betreiber. (4) Ob FAGG-Ausnahmen greifen (erhebliche Umbaumaßnahme, dringende Reparatur § 18
Abs 2) — Grund: fachlich/rechtlich Einzelfall; Senklot zeigt die Belehrung im Zweifel an.
