# Urlaub ab Jänner 2027 und Personendaten — sechs Funde (24.12.2026)

Grundlage: Prüfung 2 vom 24.12.2026 (Zeit, Personal, Datenschutz), Funde 1 bis 6 und der Verdacht zur
Lohn-CSV. **Alle sechs und der Verdacht sind mit einer roten Prüfung am Code von vorher nachgestellt.**

## Gebaut

1. **Austritt während des Betriebsurlaubs** (`20261224006000_betriebsurlaub_austritt.sql`). Der gebuchte
   Urlaub endet am letzten Arbeitstag; wer vorher austritt, bekommt nichts, die übrigen alles. Wird ein
   Austritt aufgehoben oder nach hinten verschoben, bucht die Datenbank die Tage danach als zweiten
   Antrag nach. Abgeschlossene Monate lässt sie dabei aus. Das Löschen nimmt beide Anträge zurück und
   zählt Personen.
2. **Verfallstag** (`urlaubsStand`, neuer Bezugstag). Urlaubsseite und Startseite rechnen mit heute, ein
   Antrag und das Genehmigen frühestens mit seinem Beginn, Übersicht und Lohn-CSV mit dem Monatsende. Bis
   einschließlich Verfallstag ist der Übertrag da, die Seite nennt den Tag. Ein Antrag über den
   Verfallstag hinweg wird dort geteilt wie über den Jahreswechsel; vorher sagten Urlaubsseite und
   Lohn-CSV dafür verschiedene Zahlen.
3. **Zu viel genommener Urlaub**: eine Schuld fällt mit ihrem Jahrgang nicht mehr weg, sie geht vom
   nächsten ab.
4. **Urlaub über den Jahreswechsel**: gezählt werden die gebuchten Tage. In Krankenstand umgewandelte
   Tage belasten kein Jahr; übersprungene kennt die neue lesende Funktion `urlaub_teile`
   (`20261224007000`). Sie gibt je Urlaub und Abschnitt nur den ersten Tag und die Summe heraus, an
   dieselben Personen, die den Antrag lesen. Gefragt wird nur, wenn ein Urlaub über eine Grenze reicht.
5. **Angaben im eigenen Antrag** (`20261224008000`): Name, Tage, Stunden und Zeitguthaben setzt beim
   Anlegen die Datenbank, den Namen auch an der eigenen Zeitbuchung. Den Namen nachträglich zu ändern
   weist sie ab. Bestehende Zeilen, die Dienstrolle und Einträge des Büros für andere bleiben unberührt.
   Wird eine Buchung von vor einer Umbenennung aufgeteilt, behalten ihre Teile den Namen, der an diesem
   Tag schon steht.
6. **Offener Nachweis** (`20261224009000`): die Löschvorschau nennt offene Anträge mit Nachweis unter
   „Zuerst entscheiden“, „Jetzt löschen“ ist gesperrt, und die Datenbank weist die Löschung ab. Das
   Entscheiden entfernt die Datei wie bisher. Die Auskunft sagt, dass ein Nachweis gespeichert ist, ohne
   Pfad und Datei.

## Prüfungen

- `tests/unit/urlaubJaenner2027.test.ts`: Funde 2 bis 4 und die Lohn-CSV, ohne Bezug zum Tagesdatum.
  „Bleibt gleich“: 2.000 erzeugte Verläufe ohne Minus gegen die Rechnung von vorher, beide Regeln, sechs
  Jahre; 28.12.–8.1. ohne Krankheit weiter 3,5 und 4.
- `tests/supabase/urlaubUndPersonendaten.test.ts`: Funde 1, 4, 5, 6 samt „bleibt gleich“.
- `VacationsView.test.tsx`, `Datenauskunft.test.tsx`: was auf der Seite steht.
- Nachgetragen: `funktionMussEnthalten.ts`, `migrationenTextersatz.test.ts`, `supportEinblickWaechter.test.ts`
  (dem Support verschlossen), `funktionsgrenzen.test.ts`, `typenSpalten.test.ts`, `netzFrist.ts`.
- Angepasst: `zeitAufteilen.test.ts` legt eine Person mit dem Namen an, den sie an ihrer Buchung erwartet;
  den frei mitgeschickten nimmt die Datenbank nicht mehr an.

## Nicht gebaut, mit Grund

- **K-9 (Verfallstag wird Erinnerung)** bleibt Paket 21, so beauftragt.
- **Bestehende Anträge mit falschem Namen oder falschen Tagen** werden nicht berichtigt: die Produktion
  wird nicht umgeschrieben.
- **Austritt nach dem Anlegen des Betriebsurlaubs**: schon gebuchte Tage nach dem Austritt nimmt nicht
  diese Änderung zurück; das zeigt wie bisher der Dialog zum Austritt.
- **Abgeschlossener Monat beim Aufheben eines Austritts**: seine Tage kommen nicht von selbst dazu, sie
  gehen über einen Korrekturantrag. Grund: ein abgeschlossener Monat ändert sich nur so.

## Bei der Auslieferung

Die Oberfläche ruft `urlaub_teile` auf; die Migrationen müssen davor laufen (die Kette tut das).

## Fertige Sätze

**Handbuch, Urlaub:**
„Hat der Betrieb einen Verfallstag vereinbart, zählt der Übertrag aus dem Vorjahr bis einschließlich
dieses Tages zum Resturlaub; die Seite nennt den Tag. Danach steht dort, wie viele Tage verfallen sind.
Wer für die Zeit nach dem Verfallstag beantragt, sieht, dass der Übertrag dann nicht mehr zählt.“

„Wer mehr Urlaub genommen hat, als da war, startet mit entsprechend weniger ins nächste Jahr. Das Minus
verfällt nicht.“

„Ein Urlaub über den Jahreswechsel zählt in jedem Jahr mit den Tagen, die dort wirklich gebucht sind.
Tage, die in Krankenstand umgewandelt oder übersprungen wurden, zählen nicht mit.“

**Handbuch, Betriebsurlaub:**
„Tritt jemand während des Betriebsurlaubs aus, wird der Urlaub bis zum letzten Arbeitstag gebucht. Wird
der Austritt später aufgehoben oder verschoben, kommen die übrigen Tage von selbst dazu, außer in einem
abgeschlossenen Monat.“

**Handbuch, Datenschutz je Person:**
„Ist zu einem Antrag auf Sonderurlaub noch ein Nachweis hochgeladen und nicht entschieden, steht das in
der Vorschau unter ‚Zuerst entscheiden‘. Erst nach der Entscheidung lässt sich löschen; dabei wird der
Nachweis entfernt.“

**Handbuch, Neuerungen — Hinweis für Betriebe, bei denen sich eine Zahl ändert:**
„Der Resturlaub kann nach diesem Update anders lauten als vorher:
- Betriebe mit vereinbartem Verfallstag: Der Übertrag zählt jetzt bis zum Verfallstag mit, die Zahl ist
  bis dahin höher. Das gilt auch, wenn eine Lohn-CSV für Jänner bis März eines früheren Jahres noch
  einmal erstellt wird.
- Personen, die in einem früheren Jahr mehr Urlaub genommen haben, als ihnen zustand: Das Minus wird
  nicht mehr gestrichen, der Resturlaub ist um diese Tage niedriger. Bei gesetzlicher Verjährung betrifft
  das Minusstände, die mehr als zwei Jahre zurückliegen, bei einem Verfallstag alle aus dem Vorjahr.
- Personen mit einem Urlaub über den Jahreswechsel, in dem sie krank waren oder schon etwas gebucht war:
  Die Tage stehen jetzt im richtigen Jahr. Die Lohn-CSV hat hier schon immer richtig gezählt.
Bei allen anderen bleibt jede Zahl gleich.“

**Stand:** „Prüfung 24.12.2026, Funde 1 bis 6 zu Urlaub und Personendaten: behoben, Einzelheiten in
`docs/durchsicht-2026-11-23/umsetzung/dezember-urlaub.md`. K-9 bleibt in Paket 21.“

**Grenzen:** „Wird ein Austritt aufgehoben, bucht Senklot einen Betriebsurlaub in einem abgeschlossenen
Monat nicht nach. Grund (fachlich): Ein abgeschlossener Monat ändert sich nur über einen Korrekturantrag.“
