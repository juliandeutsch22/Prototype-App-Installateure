# Material, das doppelt gebucht wird oder verschwindet — sechs Funde (24.12.2026)

Grundlage: Prüfung 3 vom 24.12.2026 (Baustelle und Material), Funde 1, 2, 3, 7, 8 und 9. **Alle sechs sind
mit einer roten Prüfung am Code von vorher nachgestellt**, auch Fund 9, der bisher nur am Code belegt war.

## Gebaut

1. **Der Korb** (Fund 1). Er wird Zeile für Zeile gesendet; jede Zeile trägt eine Kennung vom Gerät und
   verlässt den Korb, sobald sie angekommen ist. Was während des Sendens dazukommt, bleibt für
   das nächste Mal liegen, und ein zweiter Anlauf legt keine Anforderung doppelt an. „Bis
   wann?“ aus Paket 14 geht mit jeder Zeile mit wie bisher.
2. **Teilmengen** (Fund 2, `20261224014000_teilmenge_erwartet.sql`). Teillieferung, „Aus Lager“ und
   Abholung in Teilen nennen die offene Menge, die auf dem Bildschirm stand (`p_erwartet`, mit
   Vorgabewert). Stimmt sie nicht mehr, bucht die Datenbank nichts. Eine App-Fassung, die den Wert noch
   nicht kennt, bucht wie vorher.
3. **Eingeladenes** (Fund 3, `20261224015000_ruestliste_eingeladen_bleibt.sql`). Eine eingeladene
   Position lässt sich weder ändern noch wegnehmen; die Datenbank weist es ab, das Formular zeigt die
   Zeile als feststehend. Mehr vom selben Artikel kommt als eigene Zeile dazu. „Auflösen“ lässt
   Eingeladenes samt seiner Anforderung stehen und sagt es. Speichern und Einladen warten aufeinander.
   Ein Haken an einer Zeile, die die Planung inzwischen herausgenommen hat, wird abgewiesen; bisher ging
   er durch, ohne zu buchen, und das Material stand nirgends.
   Mitbehoben, weil es derselbe Vorgang ist: Hing an einer eingeladenen Position noch eine offene
   Anforderung, scheiterte „Auflösen“ mit einem Rechtefehler, und der Einsatz ließ sich so nicht löschen.
4. **Fehlmenge** (Fund 7, `20261224016000_fehlmenge_einmal.sql`). Der Aufruf nennt, wie viel beim Rechnen
   schon angefordert war (`anfordern.schon`); die Datenbank zieht ab, was seither dazukam. Ohne den Wert
   wie bisher.
5. **Haken** (Fund 8). Es gilt der geladene Stand; darüber liegt nur der eigene Tipp, bis der geladene
   Stand ihn zeigt. Lehnt die Datenbank ab, geht nur der eigene Tipp zurück.
6. **Neuanlagen im Büro** (Fund 9). Kunde, Baustelle, Wartung, Termin, Auftragseingang und Posten auf der
   Einkaufsliste tragen eine Kennung vom Gerät. Ein zweiter Versuch trifft dieselbe Zeile und schreibt, was
   jetzt im Formular steht. Nach dem Anlegen oder Verwerfen gilt eine neue Kennung. Die Baustelle behält
   beim zweiten Versuch auch ihre vergebene Nummer; die Rückfrage nach gleichnamigen Kunden zählt den
   eigenen ersten Versuch nicht. „Bestehende Baustellen übernehmen“ legt nach einem Abbruch keinen Kunden
   noch einmal an. Beim Auftragseingang darf die Oberfläche die Kennung erst mit
   `20261224015500_eingang_kennung.sql` mitschicken.
7. **Fund 9 auf den übrigen Wegen.** Großhändler (Einkaufsliste und Katalogimport), Liegenschaft, Top,
   Beteiligte und Buchungskonten verhalten sich jetzt gleich. Ein Buchungskonto konnte nie doppelt
   entstehen; nach einer verlorenen Antwort scheiterte aber jeder weitere Versuch mit „duplicate key“.
   Hat inzwischen jemand anderer das Konto angelegt, steht das jetzt verständlich da.
   - **Baustellendokument:** Datei und Zeile tragen dieselbe Kennung. Bleibt die Antwort auf die Zeile aus,
     bleibt die Datei liegen; bisher nahm die App sie weg, und ein Plan in der Liste ließ sich nicht öffnen.
     „Nur fürs Büro“ gilt, wie es beim zweiten Versuch gewählt ist.
   - **Urlaub und Zeitausgleich:** Zeitraum und Umfang sind nach dem Einreichen fest
     (`20261224008000`). Der zweite Versuch erkennt deshalb den ersten Antrag und trägt nur die Notiz nach.
     Steht im Formular inzwischen ein anderer Zeitraum, nennt die Meldung den schon eingereichten, und
     er erscheint in „Meine Anträge“; der nächste Tipp reicht den neuen ein.
8. **Angebote** (`20261224020000_angebot_kennung.sql`). Kennung und Nummer bleiben, bis das Angebot angelegt
   oder das Formular verworfen ist — auch bei „Neue Fassung“, Nachtrag und Kopie. Der zweite Versuch
   schreibt in dasselbe Angebot, was jetzt im Formular steht, und verbraucht keine zweite Nummer. Hat es
   inzwischen jemand geändert oder versendet, bleibt es unberührt, und die Seite fragt wie beim
   Bearbeiten: „Übernehmen“ oder „Meine Eingabe behalten“. Die Funktion bekommt `p_neu` mit Vorgabewert.
9. **„Leeren“ und dann „Rückgängig“ im Korb.** Verglichen wurden Artikel und Baustelle; frei Getipptes
   trägt keinen Artikel und fiel weg, ebenso derselbe Artikel mit neuer Menge. Jetzt zählt die Zeile. Liegt
   derselbe Artikel danach zweimal im Korb, steht am Artikel „insgesamt …“.

## Prüfungen

Rot ist jeweils am Stand von vorher gesehen, danach grün.

| Fund | Prüfung | am alten Stand rot |
| --- | --- | --- |
| 1 | `OrderView.test.tsx`, `VerloreneBuchung.test.tsx` | 5 |
| 2 | `teilmengeErwartet.test.ts`, `AdminOrdersView`, `Einkaufsliste`, `OrderView` | 5 |
| 3 | `ruestlisteEingeladen.test.ts`, `EinsatzFormularLive`, `ruestlisteFrage` | Datenbank und Fund 7 zusammen 9, dazu der Haken an der herausgenommenen Zeile; Oberfläche 5 |
| 7 | `ruestlisteFehlmenge.test.ts`, `EinsatzFormularLive` | siehe Fund 3; Oberfläche 2 |
| 8 | `RuestlisteAbhaken.test.tsx` | 3 |
| 9 | `neuanlageKennung.test.ts` (alle sechs Wege), sechs Ansichten | Datenbank 6, Oberfläche 9 |
| 9, übrige Wege | `neuanlageKennung.test.ts`, sieben Ansichten | Datenbank 12, Oberfläche 11 |
| 9, Angebote | `angebotEinmal.test.ts`, `QuotesView.test.tsx` | Datenbank 6, Oberfläche 4 |
| Korb, „Rückgängig“ | `OrderView.test.tsx` | 1 |

- „Bleibt gleich“ steht in jeder Datei als eigener Fall: Aufrufe ohne den neuen Wert, andere Zeilen der
  Liste, fremder Betrieb, neue Nummer nach „schon vergeben“.
- Gewollt geändert sind Prüfungen, die das alte Verhalten festhielten: eine eingeladene Zeile ließ sich
  streichen (`modulEinsatz.test.ts`, `durchstich3.test.ts`) oder im Formular ändern (`AssignmentsView`,
  `EinsatzFormularLive`), und Aufrufe mit dem zusätzlichen Wert (`bestellungStornoTeillieferung.test.ts`,
  `TermineKarte`, `EingangView`, `Einkaufsliste`).

## Nicht gebaut, mit Grund

- **Sonderurlaub und Arztbesuch**: Die Datenbank weist einen zweiten Antrag für denselben Zeitraum schon ab
  („Überschneidet sich mit …“); doppelt entsteht er nicht.
- **Rechnungen und Zahlungen** tragen ihren Versuch schon (`p_versuch`, `einbuchen`).
- **Schon verlorene Zeilen**: Material, das vor dieser Fassung von einer Rüstliste verschwunden ist, kommt
  nicht zurück; die Produktion wird nicht umgeschrieben.

## Zu wissen

- Eine App-Fassung von vor der Auslieferung zeigt bei einer abgewiesenen Rüstliste nur „Bitte noch
  einmal speichern“, nicht den Grund. Nach dem Neuladen steht er da.
- Nimmt ein Kollege den Haken zurück, den man gerade selbst gesetzt hat, bevor der eigene in einem
  geladenen Stand ankam, bleibt der eigene bis zum nächsten Öffnen sichtbar. Gebucht ist richtig.
- Ein zweiter Versuch beim Auftragseingang kann eine Nummer überspringen.
- Bricht das Hochladen eines Dokuments ohne Antwort ab und versucht es niemand noch einmal, kann eine Datei
  ohne Eintrag im Speicher bleiben. Die App kann nicht wissen, ob die Zeile steht; die Datei zu löschen
  machte einen gespeicherten Plan unbrauchbar.
- Wird ein Angebot beim zweiten Versuch neu geschrieben, rückt „angelegt“ auf diesen Zeitpunkt. Daran erkennt die
  Datenbank, dass seither niemand anderer daran war.
- `tests/unit/datenschichtVertrag.txt` ist für sechs Aufrufe nachgezogen: sie nehmen zusätzlich `kennung?`.

## Bei der Auslieferung

Die Oberfläche nennt bei Teilmengen `p_erwartet`, beim Auftragseingang die Kennung und beim Anlegen eines
Angebots `p_neu`; die Migrationen müssen davor laufen (die Kette tut das).

## Fertige Sätze

**Handbuch, Material anfordern:**
„Der Korb wird Zeile für Zeile gesendet. Bricht die Verbindung ab, bleiben die übrigen Zeilen im Korb; ein
zweiter Versuch bestellt nichts doppelt. Was du während des Sendens dazulegst, bleibt für die nächste
Anforderung liegen.“

**Handbuch, Teilmengen:**
„Hat inzwischen jemand anderer eine Teilmenge gebucht, bucht Senklot deine nicht noch einmal, sondern lädt
den neuen Stand. Prüfe die offene Menge und buche, was noch fehlt.“

**Handbuch, Rüstliste:**
„Was eingeladen ist, steht auf der Rüstliste fest. Mehr davon fügst du als eigene Zeile dazu. War das
Einladen ein Versehen, nimmt der Monteur den Haken am selben Tag zurück; was später übrig bleibt, geht
über die Retoure zurück. Löst du eine Rüstliste auf, bleibt Eingeladenes stehen, damit es auf der Rechnung
und in der Retoure nicht fehlt.“

„Speicherst du einen Einsatz noch einmal oder speichern zwei Personen zugleich, wird die Fehlmenge nur
einmal angefordert.“

**Handbuch, Neu anlegen:**
„Kommt beim Anlegen keine Antwort, tippe noch einmal. Es entsteht kein zweiter Eintrag — das gilt für Kunden,
Baustellen, Wartungen, Termine, Auftragseingänge, Angebote, Liegenschaften samt Tops und Beteiligten,
Großhändler, Posten der Einkaufsliste, Dokumente und Urlaubsanträge.“

**Handbuch, Urlaub:**
„Meldet Senklot, dass ein Antrag vom ersten Versuch schon eingereicht ist, steht er unter „Meine Anträge“.
Stimmt der Zeitraum nicht, ziehe ihn dort zurück und reiche den richtigen ein.“

**Handbuch, Angebote:**
„Hat jemand ein Angebot geändert, während du es noch einmal anlegen wolltest, fragt Senklot: „Übernehmen“ holt den
gespeicherten Stand, „Meine Eingabe behalten“ überschreibt ihn erst beim nächsten Speichern.“

**Stand:** „Prüfung 24.12.2026, Funde 1, 2, 3, 7, 8 und 9 zu Baustelle und Material: behoben, Einzelheiten
in `docs/durchsicht-2026-11-23/umsetzung/dezember-material.md`. Auch Angebote,
Großhändler, Liegenschaften, Tops, Beteiligte, Buchungskonten, Baustellendokumente und Urlaubsanträge entstehen
nach einer verlorenen Antwort nicht mehr doppelt.“

**Grenzen:** „Eine eingeladene Position der Rüstliste lässt sich nicht ändern oder wegnehmen. Grund
(fachlich): Das Material ist vom Lager abgebucht und zählt für Rechnung und Retoure; zurück geht es über
den Haken am selben Tag oder über die Retoure.“

„Material, das vor dem 24.12.2026 beim Ändern oder Auflösen einer Rüstliste verschwunden ist, stellt
Senklot nicht wieder her. Grund (Altdaten): Die Produktion wird nicht umgeschrieben.“
