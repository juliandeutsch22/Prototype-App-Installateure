# Paket 18 — Aufträge: Kunden, Baustellen, Liegenschaften, Eingang, Angebote, Scheine, Wartungen: Umsetzung

Gebaut am 25.12.2026, mit A-7 und A-8 (aus Paket 14/22 hierher verschoben, §9.1a). Zwei
Migrationen, beide additiv: `20270101010000_offene_rechnungen_des_kunden.sql` und
`20270101020000_angebotstexte.sql`. Die Edge Function `angebot-annahme` muss neu ausgeliefert
werden (`shared/annahmeRecht.ts`); Reihenfolge: Datenbank, Edge Function, App. Rechte je Aktion,
Adressen, Berechnungen und Nummernkreise sind unverändert.

## Gebaut (je Kürzel: was, wo)

**Fenster und Formulare**

- **D2-B3, E-F11, §9.3**: „Neuer Kunde“, „Neue Baustelle“, „Neuer Eingang“, „Neue Wartung“, „Neue
  Liegenschaft“, Top, Beteiligte und „Neues Angebot“ behalten ihren Entwurf und sagen es; gefragt
  wird nur beim Bearbeiten, ein leeres Fenster schließt ohne Frage (`useFensterEntwurf` in
  `lib/formularEntwurf.ts` über dem Baustein aus Paket 9). Die Kennung gegen doppeltes Anlegen liegt
  im Entwurf: ein zweiter Versuch nach verlorener Antwort trifft denselben Eintrag (für denselben Kunden, K4).
- **D2-A20**: der Fuß steht in allen vier Fenstern im Bild; Enter im Namensfeld legt weiter an, „*
  Pflichtfeld“ bleibt sichtbar. **D2-B4**: „… anlegen“ und „Speichern“. **V-11 (Teil)**: „Notiz“ ist
  das gemeinsame Feld.
- **D2-B2**: „Kunde bearbeiten“ ist in Liste und Akte ein Formular (`KundeFormular.tsx`), mit allen
  Feldern beider Fassungen.
- **D2-I3**: aus einer Akte geöffnet führt das Schließen dorthin zurück; nach dem Anlegen bleibt man,
  wo der Eintrag steht, die Meldung bietet den Weg an (`neuFuer.ts`).

**Akten**

- **D2-B1, D2-A18 (a), Grenze 16**: die Liegenschaftsakte hat `AktenKopf` und Kontextspalte und lädt
  Baustellen und Wartungen vollständig nach (`useNachladbar.ts`). `?bereich=` und das ⋯ sind gleich.
- **D2-C4, D2-I2**: „Offen“ in der Kundenakte zählt alle offenen Rechnungen. Abweichung: die Datenbank
  liefert die offenen Zeilen, nicht die Summe — was offen und was überfällig ist, rechnet nur
  `shared/forderungen.ts`; eine zweite Fassung in SQL könnte abweichen. Ohne Recht oder Modul fehlt
  die Angabe.
- **D2-A7, D2-P9**: Belege als Belegzeile aus E99, Nummern als Stempel; die Baustellennummer je
  Rechnung bleibt. **D2-T8**: der VIES-Nachweis klappt unter der UID auf. **D2-T9**: ein Verweis
  „Wartungen“ statt dreier. **D2-P6**: Name und Telefon sind zwei Angaben.
- **D2-B9**: der Schein öffnet in der Akte im Fenster (lesen, PDF); „In den Scheinen öffnen“ führt zum
  Schreiben und Stornieren (`AkteScheinFenster.tsx`). **D2-C3, D2-I11**: „Ändern“ an „Team und
  Leitung“ öffnet denselben Formularabschnitt samt der Warnung „ohne Projektleitung“ (`TeamFelder.tsx`).
  **D2-I13**: Sprungleiste im Bearbeiten-Fenster. **D2-B7**: Löschen im ⋯ mit der Prüfung der Liste.
- **D2-I9**: leere Blätter der Kunden- und der Liegenschaftsakte tragen den ersten Schritt im Satz
  (`LeerMitSchritt.tsx`), mit den Rechten des ⋯; was schon Hauptaktion ist, steht nicht ein zweites Mal.
- **D2-I10**: am Handy stehen die Nachrichten der Baustelle zuletzt. Leere Angebote, Einsätze, Scheine,
  Material und Rechnungen sind dort seit V11 schon Zeilen des Verteilers. **D2-A19**: „Nachricht
  schreiben“ steht im Kartenkopf wie „Nachtrag anlegen“.
- **D2-T10**: leeres Ende bietet „festlegen“ an, leere Angaben entfallen. **D2-T12**: Termine der
  Kundenakte ohne den Namen des Kunden; „(ohne Baustelle)“ bleibt. **D2-I7**: die Zeile bleibt
  markiert, solange ihr Fenster offen ist.
- **D2-C5**: bei Hausverwaltung und Unternehmen frühere Orte als Vorschlag statt der
  Rechnungsanschrift; Privatkunden und Kunden ohne Kundenart behalten die Vorbelegung.

**Auftragseingang**

- **D2-C1**: Kunde, Anliegen, Dringlichkeit, Quelle, Ort, Kontakt; „Quelle“ bleibt Pflicht ohne
  Vorgabe (E-F24). **D2-T3**: das Anliegen ist in der Zeile gekürzt; die Quelle bleibt, wenn eine
  Schadensnummer dasteht. **D2-T4, D2-B8**: kein Kartentitel über den Segmenten, die Liste heißt für
  die Vorlesehilfe weiter so. **D2-T18**: am Punkt „Offen“ kein Satz mehr, der ihn wiederholt; der Satz
  „Ohne Kunden …“ bleibt.

**Angebote**

- **A-7, D2-C2, D2-I4**: am Schreibtisch Formular und Vorschau nebeneinander, Fokus im Kundenfeld,
  Nachlass auf das ganze Angebot (Prozent oder Betrag, mit Bezeichnung). **D2-I5**: Enter in Menge,
  Einheit, Preis legt die nächste Position an, Strg + Enter speichert.
- **A-8, Grenze 18**: Einleitung, Schlusstext und Bedingungen je Betrieb, Bedingungen je Angebot
  (`AngebotTexte.tsx`, `angebotTexte.ts`). Abweichung: drei statt zwei Spalten an `companies`. Ein
  versendetes Angebot behält die Texte seines Versands, der Annahme-Link trägt die Bedingungen.
- **A-12**: aus dem Eingang geht es ins Formular, wenn das Angebot neu oder ein Entwurf ist, sonst auf
  die Akte; die angenommene Akte bietet „Einsatz planen“ und „Anzahlung stellen“ (Baustelle
  und Art sind im Formular der Rechnung vorgewählt, ergänzt beim Zusammenführen).
- **D2-A10**: am Handy verdeckt nichts mehr „Annehmen → Baustelle“; Hauptaktion, Verlauf und zweites ⋯
  sind gleich. **D2-A11, D2-P7, D2-P8**: Summen als Summentabelle in einer Schrift. **D2-A17**: Nummern
  brechen nicht um. **D2-T14, D2-T19**: Texte kürzer; die Gründe einer Ablehnung bleiben sichtbar.
- **Kundenseite, D2-A15, D2-T17, V-12**: „PDF laden“ schwebt nicht mehr über der Unterschrift; Firma und
  Frist stehen einmal da, die Frist auch am Handy sichtbar.
- **Behoben beim Bauen**: nach dem Bearbeiten trug das nächste neue Angebot die Bindefrist des alten.
- Der Stand „Vom Kunden widerrufen“ in der Liste (Nachtrag vom 29.11.) war schon da.

**Handwerksscheine**

- **D2-P4, D2-A8**: Datum am Schreibtisch als Spalte, Abrechnung leise, Pfeil; der Knopf der Zeile
  bleibt mit gleicher Tippzahl. **D1-P4 (Teil)**: die beschriebene Form trägt bei 375 px nicht; stattdessen
  steht der Kunde über der ganzen Breite und Stand, Dauer und Schritt darunter, ohne mehr Zeilen als
  vorher. **D2-A19**: „Weiterbearbeiten“ so groß wie die anderen Zeilenknöpfe.
- **D1-P14, D1-T15**: Angabenpaare im Fenster, keine Prüfsumme am Entwurf. **D2-C14**: Verweis zum
  Papierkorb unter „Alle“, nur für die, die ihn öffnen dürfen (auch in der Angebotsliste).
- **Die Liste sprang beim Laden** (gemeldet mit 0,529): die Scheine trafen vor der Prüfung „Stunden
  ohne Buchung“ ein, und die Karte darüber wurde kleiner. Behoben mit `81d28c7`; dazu
  `tests/links/scheineRuhe.spec.ts`, das beide Reihenfolgen der Antworten festlegt. Gegenprobe mit der
  Datei davor: 2 ✘, 2 ✓; mit der Änderung 20 Läufe ohne Rot.

**Wartungen**

- **D2-T2, D2-P1, D2-A8**: die Zeile nennt Kunde, Anlage, Ort und Stand; der Rest steht im Fenster. Am
  Handy Kunde allein in der ersten Zeile, ab dem Schreibtisch Stand, Termin und Schritte in Spalten.
  Gemessen bei 375 und 834 px. „Erledigt“ und der zweite Schritt bleiben in der Zeile, ein Tipp.
- **D2-C6**: „Einplanen“ statt „Baustelle anlegen“; die Rückfrage sagt, dass eine Baustelle entsteht.
  `naechsterSchritt` prüft Rolle und Modul wie bisher. **D2-A4**: „Eintragen“ petrol, „Löschen“ rot.
- **D2-B11**: die Baustelle zu „Erledigt“ wird gewählt statt getippt; Zustände ohne Schlusspunkt; am
  Listenende von Kunden und Wartungen ein Weg — erst das Geladene ganz, dann nachladen —, der Satz von
  `Nachladen` bleibt (D2-T7). **V-12**: das Fenster heißt „Wartung …“, der Kunde ist eine Angabe.

**Dazu gesehen**: das Ortszeichen vor einer zweizeiligen Anschrift schrumpfte auf 13 px und ist jetzt so
groß wie die anderen (`components/Kontakt.tsx`).

**Fehlertexte, Punktregel, Wörter**: die Ansichten des Bereichs stehen nicht mehr in
`fehlertextWaechter`, `punktWaechter`, `woerter`, `bausteinWaechter` (V-12) und `formatWaechter`.

## Leistungsbudget

Mit allen Teilen lag der Bau über der Grenze: 290,9 KB vor dem ersten Bild (290) und 261 Bausteine (260).
Die Grenzen sind nicht angehoben. Drei Schritte, gemessen mit `npm run build` und Zugangsadresse:

- Tailwind las Verneinungen im Quelltext (`!zeile`) als „diese Klasse, wichtig“ und legte 233 Regeln doppelt an.
  Die Sperre ist die aus Paket 17 (`tailwind.config.js`, `wichtigFalle.test.ts`), wortgleich übernommen.
- Die Stile der Scheinliste, der Wartungen und des Angebotsformulars kommen mit ihrer Ansicht
  (`src/styles/ansicht-*.css`), wie seit Paket 16 die des Lagers.
- Drei kleine Regeln liegen bei Bausteinen, die dieselben Ansichten ohnehin holen (`vite.config.ts`).

Danach: 287,3 KB vor dem ersten Bild, Einstieg 7,6 KB, 258 Bausteine; schwerste Ansichten Startseite 133,6 KB in
65 Dateien, Rechnungen 128,4 KB in 44, Baustellenakte 119,5 KB in 61 (vor dem Paket 290,0 KB und 257).

## Aus den Browserläufen nachgebessert

- Eingang → Angebot: „Abbrechen“ im Formular führte zurück in den übernommenen Eingang. Die Akte des
  neuen Angebots liegt jetzt im Verlauf davor. Gegenprobe in `EingangView.test.tsx`.
- Baustellenakte, Karte „Team und Leitung“: „Ändern“ traf der Finger nur auf 40 von 44 px, die erste
  Angabe lag über dem Rand. Gegenprobe: `tastflaeche.spec.ts`, Teil 2.
- `masslinie.spec.ts` suchte „h gebucht“; die Akte schreibt seit diesem Paket „Std gebucht“.

## Nach der Gegenlesung

Zehn Befunde, alle am Code nachvollzogen und behoben. Gegenprobe gegen `5d8c4a6`: 25 ✘; die Prüfung
„was die Akte mitgibt, ist keine Eingabe“ ist als „bleibt gleich“ beide Male grün.

- **F1, L1, L3, K2 — Angebotsformular** (`QuotesView.tsx`): es steht auf der Seite, nicht in einem
  Fenster, und war über „Suchen oder springen“, `?neu`, `?neu=fuer`, `?baustelle=`, `?bearbeiten=`,
  `?neueFassung=`, `?kopie=` und die Zeilen auch erreichbar, während es offen war. Alle Wege gehen
  jetzt durch eine Stelle (`wechsel`): dasselbe bleibt stehen, ein geändertes gespeichertes Angebot
  fragt, ein angefangenes neues wird beiseitegelegt. Der Entwurf heißt nach seiner Herkunft (Kunde,
  Liegenschaft, Nachtrag, Fassung, Kopie); „Entwurf verwerfen“ geht auf das zurück, was die Akte
  mitgab. „Geändert“ kommt aus dem Vergleich mit dem Stand beim Öffnen, nicht mehr von den Feldern.
- **F1, übrige Fenster**: Kunde, Baustelle, Eingang, Wartung und Liegenschaft sind modal, und „Suchen
  oder springen“ öffnet sich nicht über einem modalen Fenster; ihre Entwürfe liegen je Herkunft. Dort
  war nichts zu ändern.
- **F2**: nach dem Speichern aus der Kundenliste fragt nichts mehr nach Änderungen
  (`KundeFormular.tsx`). Baustellen- und Benutzerakte prüfen schon auf ihren Entwurf, dort nicht möglich.
- **F3**: „Kunde anlegen“ ohne Namen sagt, was fehlt. Eingang, Wartung, Baustelle, Liegenschaft, Top
  und Beteiligte melden sich, am Angebot ist der Knopf gesperrt, solange Kunde oder Position fehlt.
- **L2**: gibt es das Angebot nach verlorener Antwort schon (SL409), bleibt kein Entwurf mit seiner
  Kennung liegen.
- **K1**: „Wartung öffnen“ holt nach, was nicht geladen ist.
- **K3**: ist die Baustelle schon abgeschlossen, rät der Dialog nicht mehr dazu; in ihrer Akte bleibt
  nur „Schließen“, aus der Liste führt der Knopf zur Baustelle.
- **K4**: Kennung und Nummer eines Versuchs gelten für den, für den gesendet wurde (`versuchFuer` in
  `lib/formularEntwurf.ts`) — bei Angebot, Baustelle, Wartung, Eingang und Beteiligten der Kunde. Wo es
  keinen gibt, der Name oder die Bezeichnung (Kunde, Liegenschaft, Top, freie Angaben). Wer dort nach
  verlorener Antwort nur einen Tippfehler ausbessert, legt deshalb einen zweiten an: der ist sichtbar
  und lässt sich zusammenführen oder löschen, ein überschriebener Eintrag nicht.

- **Im Browser**, `tests/links/angebotWechsel.spec.ts` bei 390 und 1.440 px: aus „Angebot bearbeiten“ über die Suche ins
  neue Angebot, ein angefangenes Angebot überlebt das Bearbeiten eines anderen, „Neues Angebot“ aus der Kundenakte und
  gleich zurück, Kunde speichern und weitergehen. Gegenprobe gegen `5d8c4a6`: 6 ✘, 2 „bleibt gleich“ ✓.

## Schon erledigt

- **D2-C13** mit dem Rechtspaket. **D2-T11**: beide Wege bleiben (Vorgabe).
- **D2-C10, D2-T6**: ohne Befund steht die Karte „Stunden ohne Buchung“ seit V11 unter der Liste und
  hat seit P-9 zwei Zeilen; der Satz zum Geltungsbereich muss sichtbar bleiben, ein Klappen hätte nichts
  zu verbergen.
- **D2-C9**: die Zeilen am Handy sind seit V11 kürzer; Team, Projektleitung, Telefon und Straße bleiben
  (E-W1).
- **D2-A13**: Suchfeld und Titelbreite mit Paket 9 und V11; das Schriftfeld der Angebotsakte steht am
  Tablet zwei und zwei.

## Nicht gebaut, mit Grund

- **D2-A12** (feste Spalten der Angebotsliste): gemessen — mit den Knöpfen in der Zeile (E-R1) bräuchte
  die Spalte die Breite des längsten Knopfpaars, in den übrigen Zeilen blieben bis zu 280 px leer. Nach
  der Vorgabe bleibt dann die Zeile.
- **D2-P5, D2-I4 am Tablet** (760 bis 1.199 px, vorzulegen): die heutige Form bleibt. Zwei Zonen gäben
  dem Formular bei 834 px rund 380 px, die Positionen brächen wie am Handy um; die Spaltenzeile hätte
  für den Namen des Kunden weniger als 200 px.
- **D2-A18 (b)**: ändert den Kopf aller Seiten (E31), wartet auf die Vorlage (10.6).

## Offen

- `objektVerlaufText.ts` formatiert Zahlen selbst (zwei statt drei Nachkommastellen) und bleibt im
  `formatWaechter`: `menge()` änderte bestehende Verlaufszeilen.

## Prüfungen und Gegenproben

Jede neue Prüfung lief gegen den Stand vor dem Paket (`15e0997`) und war dort rot; die mit „bleibt
gleich“ benannten waren beide Male grün.

| Bereich | Gegenprobe am alten Stand |
| --- | --- |
| Liegenschaften, Baustellen | 10 ✘, 3 „bleibt gleich“ ✓ |
| Auftragseingang | 9 ✘, 1 ✓ |
| Angebote (Liste, Formular) | 32 ✘, 101 ✓ (bestehende) |
| Angebotsakte, Kundenseite, PDF, Recht | 33 ✘, 100 ✓ (bestehende) |
| Scheinliste | 6 ✘, 3 „bleibt gleich“ ✓ |
| Scheinliste springt nicht | 2 ✘, 2 ✓ |
| Wartungen | 9 ✘, 1 „bleibt gleich“ ✓ |
| Ein Weg am Listenende, Leersätze, Nachrichten, Termin des Kunden | 6 ✘ |
