# Dezember 2026 — Arbeit, die Monteure verlieren konnten

Handwerksschein, Scheinfoto, Klärfach und abgelehnte Nachricht. Quellen:
Bericht 3 (Baustelle und Material), Funde 4, 5, 6 und Verdachtsfälle 2 und 4;
Bericht 4 (Rückfälle), Funde 2 und 5. Alle sieben ließen sich nachstellen,
alle sind behoben. Migration: `20261224011000_klaerfach_je_person.sql`
(`…012000` und `…013000` wurden nicht gebraucht).

## Je Fund

**Bericht 3, Fund 4 — begonnener Schein beim Verlassen weg.** Rot: acht Fälle
in `WorkSheetView.test.tsx` („Der begonnene Schein bleibt auf dem Gerät“),
einer in `speicher.test.ts`, einer in `AbmeldenUngesendet.test.tsx`. Behoben:
Notiz, Material, eigene Zeiten und weggenommene Zeilen liegen ab der ersten
Eingabe je Betrieb und Konto im lokalen Speicher (`worksheets/begonnen.ts`,
derselbe Weg wie der Warenkorb) und sind beim nächsten Öffnen wieder da.
Gebuchte Zeiten kommen frisch vom Server. Speichern, Unterschreiben, Verwerfen
und Abmelden räumen; der Abmeldedialog sagt es vorher. Unterschriften, der Name
des Unterzeichners und Fotos liegen nie in der Ablage. Wer mit gezeichneter
Unterschrift, einem nicht hochgeladenen Foto oder halb Getipptem auf einen Link
tippt, wird gefragt. Hat ein Foto den Entwurf schon angelegt, führt ein Hinweis
zu ihm, statt einen zweiten Schein zu beginnen.
Bleibt gleich: Vorbelegung, Vorausfüllung und bloßes Öffnen legen nichts ab;
ein anderes Konto sieht nichts; eine andere Baustelle in der Adresse gilt.

**Bericht 3, Fund 5 und Verdachtsfall 4 — vorgemerktes Scheinfoto.** Rot: vier
Fälle in `scheinSender.test.ts`, zwei in `scheinNichtAngekommen.test.ts`
(zweiter Faktor offen, abgelaufene Anmeldung). Bestätigt am Prüfstapel: bei
abgelaufener Anmeldung antwortet der Speicher mit HTTP 400 und `statusCode`
403. Behoben: Störungen (5xx, 408, 429) warten, eine Abweisung fragt zuerst
nach der Anmeldung. Bleibt gleich: eine echte Abweisung ist endgültig.

**Bericht 3, Fund 6 — Unterschrift beim Hochladen gelöscht.** Rot: zwei Fälle
in `scheinKlaerfachGeraet.test.ts`. Behoben: vom Gerät geht nur genau der
Stand, der hochgeladen wurde; kam währenddessen etwas dazu, läuft es noch
einmal.

**Bericht 4, Fund 2 — Unterschrift fällt beim Zusammenlegen weg.** Rot: vier
Fälle in `scheinKlaerfach.test.ts`, einer davon ein Fehler der Datenbank bei
zwei gleichzeitigen Meldungen. Behoben: jede Person hat ihren eigenen Fall;
widersprechen sich zwei Stände derselben Person (Handy und Tablet), bleiben
zwei Fälle offen. Ein erneut gesendeter Schein schließt nur den Fall mit genau
dieser Unterschrift. Aus der Liste öffnet sich der angetippte Stand.

**Bericht 3, Verdachtsfall 2 — Fall bleibt offen, obwohl der Schein da ist.**
Bestätigt: ging die Kopie ins Klärfach, während sie geöffnet war, blieb der
Fall offen. Behoben: nach dem Speichern wird er abgelegt, aber nur, wenn die
geöffnete Kopie alles trug, was im Fall steht.

**Bericht 4, Fund 5 — Text einer abgelehnten Nachricht.** Rot: drei Fälle in
`Nachrichten.test.tsx` und `VerloreneBuchung.test.tsx`. Behoben: im
geschlossenen Gespräch steht der Text unter „Nicht gesendet“ und lässt sich
kopieren oder verwerfen.

## Nachschlag

Zwei der eigenen Beobachtungen, beide mit roter Prüfung bestätigt und behoben.

**Baustelle oder Tag im Entwurf gewechselt, die Zeiten laden nicht.** Rot:
sieben Fälle in `WorkSheetView.test.tsx` („keine Stunden vom alten“). Behoben:
gebuchte Zeiten gehen mit dem Wechsel sofort vom Schein, auch solange die neuen
noch laden. Eine Zeile aus dem gespeicherten Entwurf, zu der keine Buchung
bekannt ist, kann getippt oder eine alte Buchung sein: sie steht unter „Nicht
auf diesem Schein“ und kommt nur mit „Übernehmen“ mit. Das gilt auch, wenn die
neuen Zeiten laden; bisher verschwand sie dann, oder sie reiste still mit. Laden
die neuen Zeiten nicht, sagt die Seite das, und vor der Unterschrift steht „Ohne
Stunden“. Zurück auf dem alten Tag stehen seine Zeiten wieder da. Bleibt gleich:
eine beim Bearbeiten getippte Zeile geht mit und trägt den neuen Tag.

**„Erneut versuchen“ im Gespräch leerte das Eingabefeld.** Rot: zwei Fälle in
`Nachrichten.test.tsx`. Behoben: Text und Anhänge bleiben, geleert wird nur beim
Wechsel des Gesprächs. Bleibt gleich: ein hochgeladener Anhang, der nicht zu
holen war, bekommt dabei einen zweiten Anlauf.

## Prüfungen

- Grün am Endstand: 517 Unit- und Komponentenfälle (eigene Dateien samt Wächtern), `tsc`,
  `eslint` auf die geänderten Dateien, die Klärfach- und Sender-Prüfungen am
  Prüfstapel 2 (20 und 14 Fälle).
- Größe: 259 Bausteine, vorher wie nachher (gemessen vor dem Nachschlag; er bringt keine neue Datei).
- Nicht gelaufen: Durchklick, Linklauf, WebKit, Edge Functions.

## Sätze für das Handbuch

- Schein: „Ein begonnener Handwerksschein bleibt auf dem Gerät, auch wenn du
  die Seite verlässt oder das Handy die App schließt. Beim nächsten Öffnen
  stehen Notiz, Material und eigene Zeiten wieder da; ‚Eingaben verwerfen‘
  beginnt neu. Unterschriften werden nicht aufgehoben — sie gelten dem Schein,
  der gerade vor dem Kunden liegt. Beim Abmelden werden die Eingaben gelöscht,
  der Dialog sagt es vorher.“
- „Nicht angekommen“: „Haben zwei Geräte oder zwei Personen denselben Schein
  gemeldet, stehen beide Stände da, jeder mit seiner Unterschrift.“
- Fotos: „Ist der Dateispeicher gestört oder die Anmeldung abgelaufen, wartet
  ein Foto auf dem Gerät, bis es wieder geht.“
- Baustelle oder Tag ändern: „Stellst du einen Entwurf auf eine andere Baustelle
  oder einen anderen Tag, bleiben die gebuchten Stunden beim alten. Zeilen, bei
  denen das nicht klar ist, stehen unter ‚Nicht auf diesem Schein‘ und lassen
  sich übernehmen.“
- Abgelehnte Nachricht (Zeile 923 sagt noch „im Eingabefeld des Gesprächs“):
  „Der Text steht wieder im Gespräch. Ist das Gespräch geschlossen, steht er
  dort unter ‚Nicht gesendet‘ und lässt sich kopieren.“

## Satz für den Stand

„Dezember 2026: Begonnener Schein, vorgemerktes Foto, Unterschriften im
Klärfach und Text einer abgelehnten Nachricht gehen nicht mehr verloren
(`dezember-schein.md`, Migration `20261224011000`).“

## Sätze für die Grenzen

- **Unterschriften und der Name des Unterzeichners überstehen das Schließen der
  App nicht** (rechtlich, Datenschutz): eine Unterschrift gilt dem Inhalt, der
  beim Zeichnen dastand, und gehört nicht unverschlüsselt in den lokalen
  Speicher.
- **Ein begonnener, nicht gespeicherter Schein geht beim Abmelden verloren**
  (Datenschutz): auf dem geteilten Tablet darf ihn niemand anderer finden. Das
  gilt auch, wenn die Anmeldung vom Betrieb oder von einem anderen Gerät
  beendet wird; dort gibt es keine Rückfrage.
- **Die Zurück-Taste des Browsers fragt nicht nach** (Gerät): abfangen lassen
  sich nur Links und das Schließen. Notiz, Material und Zeiten sind trotzdem
  noch da, gezeichnete Unterschriften nicht.
- **Ein Foto, das der Speicher dauerhaft mit einer Störung beantwortet, hält
  das Fach auf** (fachlich): dieselbe Regel wie bei Buchungen — lieber warten
  als verwerfen.
- **Eine noch nicht aktualisierte App findet von zwei offenen Fällen desselben
  Scheins keinen** (alte Fassung): beim Wiederaufnehmen öffnet sie den Stand vom
  Server. Verloren geht nichts, beide Fälle bleiben im Klärfach; nach dem
  Aktualisieren öffnet sich der angetippte (gelesen, nicht nachgestellt).

## Beim Zusammenführen dazugekommen: Zeilen nach einem Ladefehler

Luden die Zeiten nicht, zeigte die Karte nur die Summe. Zeilen aus dem Entwurf, getippte und übernommene
standen auf dem Beleg, ließen sich aber weder nachsehen noch wegnehmen, und vor der Unterschrift stand
„Ohne Stunden“. Jetzt stehen die Zeilen unter dem Hinweis. Vor der Unterschrift heißt es „Zeiten nicht
abgeglichen“ mit der Summe, die eingefroren wird; „Ohne Stunden“ steht nur, wenn wirklich keine da sind.
Prüfung: `WorkSheetView` „Ladefehler: die Zeilen des Entwurfs stehen da …“, am alten Stand rot.

**Handbuch:** „Laden die gebuchten Zeiten nicht, stehen die Zeilen aus dem Entwurf und die getippten trotzdem
da. Vor der Unterschrift nennt der Schein, wie viele Stunden festgehalten werden.“
