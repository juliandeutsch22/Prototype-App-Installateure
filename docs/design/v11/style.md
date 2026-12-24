# Senklot · Der Plan mit dem Lot · V11

Freigegeben am 24.12.2026 (Entscheidung E101). V11 ordnet die App neu und
schärft ihre Handschrift. **Was hier nicht steht, gilt weiter aus
[`docs/design/v10/style.md`](../v10/style.md):** Farben, Schriftgrößen,
Radien, Schalterregel, Fenster, Tastaturen, Wörter. Wo beide etwas sagen,
gilt V11. Der Entwurf liegt als Bilder in `entwurf/` — Orientierung, keine
1:1-Vorlage: seine Zahlen, Namen und kleinen Schriften sind Beispiele.

## Leitidee

Senklot sieht aus wie der Plan eines Handwerkers, nicht wie eine
Büro-Software von der Stange: ein leises Raster, Achskreise mit Zahlen, dünne
Maßlinien, Mono für Gemessenes und das Senkblei, das zeigt, wo man steht.
Ruhig und schmal, nicht bunt und nicht klobig: Farbe trägt Bedeutung, keine
Dekoration.

Zwei Fragen beantwortet jede Seite auf den ersten Blick: **Wo bin ich?** und
**Was braucht mich jetzt?**

## 1 · Der iOS-Charakter bleibt (feste Regel)

Vorgabe des Auftraggebers vom 24.12.2026: „der ios look und der premium feel
dürfen nicht verloren gehen“. Das ist kein Zusatz, sondern Bedingung für jede
Änderung:

- Kopf und Fuß sind am Handy **schwebende Inseln** mit Radius 24 und weichem
  Schatten.
- Blätter kommen **mit Federung** von unten und lassen sich am Griff
  hinunterziehen; eine Liste lässt sich zum Aktualisieren ziehen.
- Der Seitentitel **schrumpft** beim Rollen in die Kopfinsel.
- Markierungen **gleiten**: das Lot der Leiste, die Unterlinie der Reiter,
  die Fläche in der Fußinsel und im Filter-Segment.
- Alles Antippbare gibt beim Drücken nach (**Druckpunkt**), mindestens 44 px.
- Seiten wechseln in die Richtung, in die man geht (Reiter quer, Akte tiefer).
- „Bewegung reduzieren“ nimmt die Bewegung, nie die Auskunft.

Wächter: `tests/links/{premium,bewegungen,inselLuft,interaktionen}.spec.ts`.
Sie werden nicht gelockert, um eine Gestaltung durchzubringen.

## 2 · Sieben Bereiche statt zwanzig Menüpunkte

| Bereich | Reiter unter dem Titel (alle Rollen und Module zusammen) |
|---|---|
| Heute | — |
| Planung | Einsatzplanung; für Monteurinnen und Monteure Mein Plan, Team-Woche |
| Aufträge | Eingang, Angebote, Baustellen, Scheine, Wartungen |
| Kunden | Kunden, Liegenschaften |
| Geld | Rechnungen, Kontoauszug, Nachkalkulation |
| Team | Übersicht, Zeiten, Urlaub (oder Sonderurlaub), Personen |
| Lager | Anforderungen, Bestand, Katalog, Inventur, Anfordern |

Darunter, durch eine Linie getrennt, Nachrichten und Einstellungen. Die
Quelle ist **eine** Liste: `NAV_GROUPS` in `src/app/navigation.ts`; Leiste,
Fußinsel, „Mehr“, Reiter und Ortszeile lesen daraus. Rollen und abgeschaltete
Module wirken wie bisher; hat eine Rolle in einem Bereich nur eine Seite,
heißt der Bereich wie sie, und es gibt keine Reiter.

- **Schreibtisch und Tablet:** dunkle Leiste, je Bereich eine Zeile mit
  Zeichen und Zahl dessen, was wartet; unten die Person (öffnet das Profil:
  Darstellung, Problem melden, Rechtstexte, Abmelden).
- **Handy:** Fußinsel mit höchstens fünf Punkten. Monteurinnen und Monteure
  haben in der Mitte das **Plus** („Was möchtest du tun?“): Schein, Foto,
  Material, Zeit, Nachricht. Alles Übrige steht unter „Mehr“, mit Suche
  zuoberst.

## 3 · Der Seitenkopf

Von oben: Ortszeile in Versalien (der Bereich; auf „Heute“ das Datum, in der
Planung die Kalenderwoche), Titel in Source Serif 4, rechts die eine
Hauptaktion. Dann die Reiter des Bereichs, dann der Stand (Plankopf). Eine
Beschreibung der Seite steht nie offen da, sie ist „Hilfe zu dieser Seite“.

- **Handy:** Hilfe, ⋯ und Plus stehen in der Zeile der Ortsangabe, der Titel
  darunter hat die ganze Breite. Legt die Hauptaktion etwas an, ist sie ein
  **Plus** von 44 px; ihr Name bleibt der volle Text. Rollt der Kopf weg,
  kommt derselbe Knopf als **Kreis im Daumenbereich** wieder. Über einer Seite,
  die gerade erst aufgeht, schwebt nichts. Eine Aktion ohne Zeichen
  („Wareneingang“) und jede Aktion einer Akte steht mit ihrem Wort unter dem
  Titel (`PageHeader`, `useEinziehen`).
- **Akten unter 1.200 px:** der Rückweg und die Werkzeuge teilen sich die erste
  Zeile, der Titel hat darunter die ganze Breite.
- **Gefüllt ist je Ansicht höchstens ein Knopf.** Das Plus im Kopf einer Karte
  und „Heute“ im Kalender sind Kreise mit Kontur (`rund="kontur"`).

**Reiter wechseln die Seite, das Segment filtert sie.** Reiter tragen die
Unterlinie; Filter und Ansichten (`.segment`) stehen in einem Rahmen, die
Auswahl als ruhige Fläche darin. Zwei gleich aussehende Leisten untereinander
gibt es nicht. Eine Zahl am Reiter sagt, was dort auf jemanden wartet, nie wie
viel es insgesamt gibt.

## 4 · Die Zeichen des Plans

| Zeichen | Heißt | Baustein |
|---|---|---|
| **Achskreis** mit Zahl, Titel in Versalien, Linie bis zum Rand | „so viele sind es“ — Kopf eines Blatts oder Abschnitts | `Card` (`anzahl`), `Abschnitt` |
| **Senkblei** | „hier stehst du“ — Bereich, Schritt, Tag, Stand | `--blei-form`, `Weg`, `Messlatte lot`, `LotVerlauf` |
| **Weg** | Angebot, Baustelle, Rechnung, Bezahlt | `Weg` (`components/Lotwege.tsx`) |
| **Messlatte** | Menge gegen Grenze, ohne Beschriftung, in Zeilen und Karten | `Messlatte` |
| **Maßlinie** | dieselbe Aussage, bemaßt und beschriftet, in Akten | `Masslinie` |
| **Plankopf** | beschriftete Felder in einer Zeile | `MetricRow` |
| **Stempel** | Beleg- und Baustellennummer | `Stempel` |

- Höchstens **ein** Senkblei je Aussage und Ansicht; ein Schmucklot gibt es
  nicht.
- Ein Blatt, das selbst in Abschnitte gegliedert ist, trägt einen Titel statt
  eines zweiten Achskopfs (`Card gliedert`); seine Zahl steht ruhig neben dem
  Titel. Ebenso ein Blatt, dessen Titel
  ein Name ist: Kundschaft und Betriebe stehen nicht in Versalien.
- Eine Zahl im Titel ist `anzahl`, nie Text in Klammern (`cardAnzahl.test.ts`).
- Plex Mono nur für Beträge, Zeiten, Mengen, Nummern.
- Kein Zeichen trägt eine Aussage allein: der Stand steht immer als Text
  daneben oder, wo kein Platz ist, im Namen für die Vorlesehilfe.

## 5 · Vom Wartenden zum Ruhigen

Listen beginnen mit dem, was eine Entscheidung braucht, und nennen den
nächsten Schritt als Knopf in der Zeile („Mahnen“, „Entscheiden“,
„Einplanen“). Darunter steht, was läuft; Erledigtes ist einen Tipp entfernt.
Höchstens ein gefüllter Knopf je Ansicht, die übrigen sind Kontur.

Rot und Bernstein nur als Text, Symbol oder Strecke der Messlatte — nie als
Fläche oder Kante.

## 6 · Bauen

- Nichts geht verloren: jede Seite, jeder Filter, jede Aktion von vorher ist
  weiter erreichbar (`navigationLot.test.ts`, `bestandVergleich.test.ts`).
- Der Entwurf zeigt an einzelnen Stellen Angaben, die die App nicht kennt.
  Gebaut wird nur, was aus vorhandenen Daten stimmt.
- Muster: `/_muster`. Jede Änderung hell und dunkel, bei 390, 834, 1.194 und
  1.440 px ansehen.
