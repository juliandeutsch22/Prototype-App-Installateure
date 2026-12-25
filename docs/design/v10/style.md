# Senklot · Warmes Papier und klare Arbeit · V10

## Stil und Leitidee

Die zehnte Entwurfsstufe gibt Senklot eine warme, redaktionelle und ruhige Arbeitsatmosphäre, inspiriert vom Look und Vibe von Anthropic/Claude, ohne fremde Markenassets zu kopieren. Serifige Überschriften, ruhige Blätter und präzise Konturen prägen sie. Die Farben waren in V10 warmes Papier und Terrakotta; seit E95 (17.11.2026) ist es wieder die Petrolwelt auf weißem Grund (siehe „Farb- und Rollentokens“). Der Senklot, das Bauplanraster und die sachlichen Modulicons bewahren die eigene Produktherkunft.

Premiumwirkung entsteht aus Typografie, Abstand, präzisen Konturen und verlässlicher Reaktion. Helle Arbeitsblätter liegen auf einem warmen Grund; Tiefe entsteht nur dort, wo ein Element tatsächlich schwebt, gezogen oder ausgewählt wird. Keine dekorativen Verläufe, Glasflächen, Bounce-Effekte, schweren Kachelwände oder beliebigen Schatten.

Funktionsumfang, Reihenfolge der Abläufe, Rollen, Rechte und fachliche Zustände bleiben unverändert. Die Gestaltung wird auf jede Seite, jeden Tab, jede Akte, jeden Dialog und jeden relevanten Sonderzustand angewendet, nicht nur auf die dargestellten Musterseiten.

## Typografie und Rhythmus

- `DM Sans` für Bedienung, Labels, Fließtext, Namen und allgemeine Produktinformation.
- `Source Serif 4` für größere redaktionelle Seiten- und Bereichstitel; reguläres Gewicht statt schwerer Displaytypografie.
- Beträge, Zeiten, Datumswerte, Projektnummern und Mengen in `DM Sans` mit gleich breiten Ziffern (`--schrift-zahl`, seit E103; vorher `IBM Plex Mono`). `IBM Plex Mono` nur für Zeichenfolgen wie Prüfsumme, Code und Startpasswort. Wo weiter unten „Plex Mono“ für einen Wert stand, gilt die Zahlenschrift.

Die Schriften sind in der Produktionsanwendung lokal beziehungsweise zuverlässig selbst gehostet bereitzustellen. Metriken und Fallbacks sind so zu wählen, dass Schrift laden keinen Layoutsprung erzeugt. Serifen bleiben eine Titelentscheidung: kleine Bedienung, Tabellen, Formulare, Zeitwerte und kompakte Metadaten bleiben sachlich und schnell lesbar.

### Schriftskala nach Rollen (E97, 17.11.2026)

Vier Stufen, je eine Rolle, gleich am Handy und am Schreibtisch (`--groesse-*` in `src/index.css`, Tailwind `text-xs`, `text-meta`, `text-fliess`, `text-base`). Eine 14-px-Stufe gibt es nicht.

| Stufe | Rolle |
|---|---|
| 12 px (`--groesse-klein`, `text-xs`) | Dachzeile über einem Wert, Spaltenköpfe, Zähler, Einheit, Nummernstempel, Köpfe der Raster, Zeitmarken im Chat |
| 13 px (`--groesse-begleit`, `text-meta`) | Beschriftung über Wert und Feld, Meta-Zeile, Hinweis und Fehler am Feld, Zustand, Verweis, Filter, kleine Knöpfe; Einträge und Namen in den dichten Rastern |
| 15 px (`--groesse-inhalt`, `text-fliess`) | Inhalt: Text, Werte, Namen, Leer- und Ladesätze, Knöpfe, Menüs, Reiter, Tabellen — die Grundschrift |
| 16 px (`--groesse-feld`, `text-base`) | Eingabefelder (iOS zoomt darunter) und der Text einer Nachricht |

Eigene Größen nur für Titel (Titelskala unten), große Kennwerte und Uhr, Zeichen, Namenskürzel und die Navigation. Gemessenes nimmt dieselben Stufen (Wert 15, Begleitwert 13, Nummer 12). Wächter: `tests/unit/schriftskala.test.ts`, im Browser `tests/links/schriftskala.spec.ts`; messen: `node tools/vorschau/schriften.mjs`.

### Titelskala nach Rollen (E-V2, Durchsicht 23.11.2026)

Die Titel stehen neben der Schriftskala und haben ihre eigenen Rollen. Vorher waren es zwölf Größen zwischen 16 und 30 px ohne Stufen.

| Rolle | Größe | Wo |
|---|---|---|
| Seite | 30 px, am Handy 28 px, Source Serif 4 regulär | Seitentitel (`.seitenkopf h1`, `text-3xl`, `text-2xl`) |
| Blatt und Fenster | 22 px, Source Serif 4 regulär (`--titel-blatt`, E103) | Kartentitel (`.titel-karte`), Titel eines Fensters (`.fenster-titel`), „Arbeitstag starten“, Leerseite mit Zeichnung, Fehlertafel und Sperrseite (`text-xl`) |
| Neben | 17 px, Source Serif 4 regulär (`--titel-neben`) | Randspalte einer Akte, halbe Blätter am Handy |
| Kleiner Kopf | 16 px, 500 | Name in der Mitarbeiterübersicht, Vorschau eines Tags, Zeitraum eines Antrags, Ablage der Dokumente, Kopfzeile am Handy |
| Gruppe | 15 px, 500, gedämpft (`--titel-gruppe`) | Abschnitt einer Liste (`Abschnitt`), Gruppen der Pläne |
| Teil | 15 px, 500 | Kopf eines Teils in Formular und Fenster (`.teil-titel`) |
| Feldgruppe | 13 px, 400, gedämpft (`.feld-legende`) | Beschriftung über mehreren Feldern (Adresse, Mitarbeiter, Arbeitstage): sieht aus wie jede Feldbeschriftung, kein Titel |

Benannte Ausnahmen — sie bleiben, jede mit Grund:

- Seitentitel in der Akte am Handy 24 px und im Gespräch am Handy 20 px: neben Ort, Nummer und Handlungen reicht die Breite nicht für 28.
- Name des nächsten Einsatzes auf der Startseite 22 px, am Handy 17 px (`.start-einsatz-titel`): die Trennregel für lange Namen ist auf diese Größe abgestimmt.
- Titel der Planung 17 px (`.planung-titel`): der Block hat eine feste Mindestbreite, damit die Pfeile beim Blättern nicht springen.
- Titel des Gesprächs ab dem Tablet 20 px in Source Serif (`.chat-kopf-titel`) — bewusst in der Schrift des Seitentitels, dessen Platz er einnimmt.
- Satz neben der Anmeldung 24 px (`.anmelde-buehne-satz`): ein Bildtext, kein Titel einer Seite.

Serif trägt nur der Seitentitel (und der Gesprächskopf); die Unterschrift im großen Blatt (`.unterschrift-blatt-titel`) steht als Dokumenttitel ebenfalls in Serif. Wächter: `tests/unit/schriftskala.test.ts` („Titelskala“).

### Zahlen, Zeiten und Mengen (Durchsicht 23.11.2026)

Jede Größe hat eine Schreibweise und eine Quelle in `src/lib/`. Eine Ansicht formatiert nicht selbst; Belege, Exporte und Schnittstellen behalten ihre eigene, festgehaltene Form.

| Größe | Schreibweise | Quelle |
|---|---|---|
| Betrag | „€ 1 234,56“ — Zeichen vor der Zahl, Tausender durch ein geschütztes Leerzeichen; auch im Satz („über € 10 000“) | `euro`, `euroPreis` (`betrag.ts`) |
| Satz je Stunde | „78,00 €/h“ — dort gehört das Zeichen zur Einheit | `euroBetrag` |
| Gebuchte Dauer | „08:30 Std“; in Tabellen und Kennzahlen, deren Kopf die Einheit nennt, „08:30“ | `fmtDauer`, `fmtMin` (`time.ts`) |
| Kalkulierte Stunden, Budget und der Abstand dazu | „240 h“, in Dezimalstunden (E-F3) | `fmtStunden`, `fmtStd` |
| Tag in einer Zeile oder Liste | „Mo 23.11.“, ohne Wochentag „23.11.“ | `tagKurz`, `datumKurz` (`datum.ts`) |
| Tag in einem Titel | „Montag, 23.11.“ | `tagLang` |
| Tag im Vorlesenamen und im Hinweis (`title`) | „Montag, 23.11.2026“ — immer mit Jahr | `tagVorlesen` |
| Datum als eigene Angabe (Rechnungsdatum, „gültig bis“) | „23.11.2026“ | `datumAT` |
| Menge | „12 Stk“ — Zahl und Einheit, kein Malzeichen; ohne bekannte Einheit die Zahl allein | `menge` (`menge.ts`) |

- **Das Jahr steht nur da, wenn es nicht das laufende ist** — in der Zeitliste an der Buchung vom Dezember, in der Planung am Einsatz im Jänner. Es zählt das Jahr in Wien. Der Wochentag trägt nie einen Punkt.
- **Ein Wert, der für sich steht, steht rechts** (Betrag, Menge), mit gleich breiten Ziffern.
- **Die laufende Uhr des Arbeitstags** („0:00:00“) ist keine Dauerangabe und bleibt, wie sie ist.

Wächter: `tests/unit/formatWaechter.test.ts`, `tests/unit/eurozeichen.test.ts`. Die Wörter dazu stehen in [`woerter.md`](woerter.md) (Wächter `tests/unit/woerter.test.ts`).

Namen und aktuelle Arbeitsinhalte erhalten mehr Gewicht als Metadaten. Lange Kunden-, Baustellen- und Personennamen bleiben lesbar; bestehende Umbruch-, Trenn- und `min-width: 0`-Regeln werden nicht geschwächt. Zahlen bleiben tabellarisch ausgerichtet und springen bei Aktualisierungen nicht seitlich.

Die Mappe verwendet skalierte Artboards. Ihre Schrift-, Linien- und Abstandswerte sind keine direkt zu kopierenden CSS-Vorgaben. In der Produktionsanwendung gelten die bestehende barrierearme Typografie-Skala und mindestens 44–48 px große zentrale Touchziele; übertragen werden Hierarchie, Proportion und visuelles Gewicht.

Acht Pixel bilden den Grundrhythmus; vier Pixel dienen nur der feinen inneren Ausrichtung. Linien trennen nur dort, wo sie Lesen oder Bedienung unterstützen.

## Farb- und Rollentokens

**Seit E95 (17.11.2026) in Petrol.** Gestalt, Radien, Schatten, Schriften und
Regeln von V10 gelten weiter; die Farben sind wieder die Petrolwelt der Linie
„Lot“ auf weißem Grund (Entscheidung E95 in `docs/ui-umbau/entscheidungen.md`).
Maßgeblich sind die Tokens in `src/index.css`; die Tabellen nennen sie.
Die terrakottafarbenen V10-Zielwerte gelten nicht mehr.

| Rolle | Wert hell | Verwendung |
|---|---:|---|
| Primärakzent / Petrol (`--brand`) | `#0F4552` | Primäraktionen, aktive Auswahl, Senklotzeichen und wenige Arbeitsmarkierungen |
| Haupttext (`--text`) | `#13262C` | Titel und primäre Information |
| Dunkle Arbeitsfläche (`--dunkel-flaeche`) | `#0F3C47` | laufender Arbeitstag, dunkle Schwerpunktkarten |
| Navigation (`--navi`) | `#0F3C47` | Desktop-/Tablet-Navigation |
| Seitengrund und Blatt (`--bg`, `--surface`) | `#FFFFFF` | Arbeitsgrund und fachliche Arbeitsflächen |
| App- und Geräteflächen (`--surface-2`) | `#F3F6F6` | eingelassene mobile und Systemflächen |
| Gedämpfter Text (`--text-muted`) | `#5A6D72` | Metadaten und sekundäre Erklärungen |
| Inaktive mobile Icons (`--inaktiv-symbol`) | `#5F7176` | passive Docksteuerung (4,7 : 1 auf der Insel) |
| Auswahl (`--auswahl`) | `#E4EEF0` | ausgewählte Zeilen, Optionen und aktive mobile Navigation |
| Auswahlkontur (`--auswahl-kontur`) | `#A9C8CE` | feine Auswahl |
| Fokusring (`--focus-ring`) | `#0F4552`, auf dunklen Flächen Weiß | sichtbarer, ruhiger Fokus — eine Farbe für alle Formen (E95, E-B22); mindestens 3 : 1 gegen die Fläche darunter, gemessen in `tests/links/fokusFarbe.spec.ts` |
| Konturen (`--border`, `--insel-kontur`) | `#DFE7E9` | Arbeitsblätter, Felder, mobile Inseln |
| Kräftige Linie (`--border-strong`) | `#C2D2D5` | Feldränder, sinnvolle Trennung |
| Pausierter Arbeitstag (`--pause-flaeche`) | `#E9EEEF` | neutraler Pausenzustand |
| Warnung (`--warning`) | `#94570A` | Statustext und sparsames Symbol |
| Fehler (`--danger`) | `#B42318` | Statustext und sparsames Symbol |
| Text auf dunklen Flächen (`--auf-dunkel`) | `#FFFFFF` | Arbeitstag und dunkle Primärflächen; Akzent darauf `#7CC4D2` |
| Eigene Chatblasen (`--chat-eigen`) | `#E4EEF0` | eigene Nachrichten mit dunklem Text, Kontur `#C6DCE0` |
| Raster neben / Haupt | `#E9F2F4` / `#D1E3E8` | leise, aber erkennbar Petrol (E103; vorher `#F3F6F6` / `#E6EDEE`, das las man als Grau) |

Petrol auf weißem Grund und Weiß auf Petrol liegen weit über AA (über
11 : 1); gemessen werden alle Paare beider Sätze in `lotGrundwerte.test.ts`.
Farbe ist niemals der einzige Informationsträger.

Die Trennung zwischen Produktfarbe und Mandantenbranding bleibt erhalten. Eine betriebliche Hausfarbe darf Navigation, Statussemantik oder Fehlerfarben nicht verfälschen. Druck- und PDF-Ausgaben folgen weiterhin ihren bestehenden Fachregeln.

### Dark Mode · eigene dunkle Petrolwelt

Der Dark Mode ist eine vollständige zweite Oberflächenwelt, keine mechanische Inversion. Er wird unter „Einstellungen → Mein Konto → Darstellung“ mit „Hell“, „Dunkel“ und „System“ gewählt; „System“ folgt der Geräteeinstellung. Die Auswahl gilt auf allen Seiten, Tabs, Akten, Dialogen, Sheets und Zuständen.

| Rolle | Wert dunkel | Verwendung |
|---|---:|---|
| Seitengrund (`--bg`) | `#0C1C20` | Arbeitsgrund |
| Arbeitsfläche (`--surface`) | `#12262B` | Listen, Blätter und große Arbeitsbereiche |
| Eingelassene Flächen (`--surface-2`) | `#0F2226` | mobile Inseln, Systemflächen |
| Navigation (`--navi`) | `#091619` | Desktop-/Tablet-Navigation |
| Auswahl (`--auswahl`) | `#17343B` | aktive Zeile oder Navigation |
| Haupttext (`--text`) | `#E5EFF0` | primäre Information |
| Gedämpfter Text (`--text-muted`) | `#9FB5BA` | Metadaten und sekundäre Erklärung |
| Linien / Konturen (`--border`) | `#22393F` | funktionale Trennung, kräftig `#33515A` |
| Akzent auf Dunkel (`--accent-deep`) | `#7CC4D2` | Textakzent, Fokus und aktive Symbole |
| Primäraktion (`--brand`) | `#236C7B` mit `#FFFFFF` | kontraststarke Aktionsfläche |
| Warnung / Fehler | `#E2A54A` / `#F07A6E` | Statustext und sparsames Symbol |
| Eigene Chatnachricht | `#17343B` mit `#E5EFF0` | eigene Beiträge, feine Kontur `#2F5A64` |
| Raster neben / Haupt | `#0F2226` / `#152C31` | sehr leise im Arbeitsgrund |

Reale Kontraste sind für jede Komponente und jeden Zustand zu messen. Helle Schrift auf Petrol und aufgehelltes Petrol als Text auf dunklem Grund haben unterschiedliche Rollen und werden nicht vertauscht. Dunkle Flächen erhalten keine schweren schwarzen Schatten; Konturen und begrenzte Tonabstufungen tragen die Hierarchie. Systemwechsel dürfen keinen ungespeicherten Formular-, Timer-, Chat- oder Offline-Zustand zurücksetzen.

## Flächen, Auswahl und Tiefe

Auswahl und passive Information sind nicht dieselbe helle Fläche. Ausgewählte Arbeitszeilen erhalten eine warme Tonfläche und feine Kontur; neutrale Hinweise bleiben konturlos oder nur sachlich abgesetzt. Deaktivierte Elemente bleiben lesbar und als nicht bedienbar erkennbar.

Warnung und Fehler färben keine vollständigen Listenzeilen, Arbeitskarten, Hinweisbalken oder Fehlerpaneele. Eindeutiger Statustext, sparsame Symbole und die nächste Aktion tragen die Bedeutung. Bestehende farbige Vertikalkanten werden nicht wieder als Statussystem eingeführt.

Der laufende Arbeitstag bleibt bewusst dunkel und ruhig. Der Akzent (`--auf-dunkel-akzent`) wird dort nur als kleiner Status- oder Arbeitsakzent eingesetzt, nicht als große orangefarbene Karte. Bereit und pausiert bleiben helle, klar unterscheidbare Zustände.

App- und Geräteflächen verwenden einen weichen Schatten mit etwa 20 px Unschärfe und 7 px Versatz. Mobile Kopf- und Navigationsinseln verwenden dasselbe Radiussystem sowie etwa 12 px Unschärfe und 4 px Versatz. Aktive Tagesköpfe und ausgewählte Einsätze dürfen eine geringe zusätzliche Tiefe erhalten. Kompakte Bedienzeilen, normale Plankarten, Felder und kleine Steuerungen bleiben ohne Schatten.

## Radien und Bedienflächen

Radien folgen der Komponentenrolle statt einer pauschalen Kapseloptik:

- Arbeitszeilen: kompakt, etwa 8 px.
- Felder und beschriftete Buttons: einheitlich, etwa 12 px.
- Karten und Arbeitsblätter: etwa 16 px, nur wo ein Blatt fachlich sinnvoll ist.
- Sheets, mobile Kopfinseln und Docks: gemeinsames weicheres System, etwa 24 px auf Produktionsebene.
- Mobile Kopf- und Fußnavigation: exakt derselbe Token und dieselbe sichtbare Radiuslogik.
- Tablet- und Desktop-Einsätze: normaler Einsatzkartenradius; Auswahl verändert Farbe und Tiefe, nicht die Grundform.
- Die Rückfrage (`ConfirmDialog`) ist ein Blatt: 16 px, nicht 24 (E-F10).
- Kleine Teile in einem Baustein (Balken und Streifen der Übersichten, Tastenkürzel): 4 px (`--radius-zeichen`) oder 2 px (`--radius-strich`), nie ein eigener Wert (V-B7).

Benannte Ausnahme: der kleine Knopf (`groesse="klein"`, 36 px hoch, nur als Nebenknopf in einer Zeile) trägt 8 px statt 12 (E-V4).

Die sichtbare Buttonfläche und das tatsächliche Touchziel sind getrennt zu bemessen. Zentrale Touchziele bleiben 44–48 px groß. Mobile Primäraktionen liegen kompakt und inhaltsabhängig rechts in der Abschlusszone; sekundäre Schritte stehen links. Volle Breite ist nur dort sinnvoll, wo ein einzelner klarer Abschluss dies verlangt. Nichts wird hinter Timer, Navigation, Composer oder Tastatur verdeckt.

## Bauplanraster und Illustrationen

Das Raster bleibt ein erkennbares Herkunftsmerkmal, wird aber nicht zum dekorativen Vordergrund:

- Nebenlinien `#F1ECE4`, etwa 0,5 px auf der Referenzebene.
- Jede vierte Haupt-/Registrierungslinie `#E7DED2`, etwa 0,6 px.
- Rasterlinien nur im Arbeitsgrund, niemals über Text, Karten, Formularen oder Bedienzeilen.
- Wenige Registrierungsmarken nur an sinnvollen Fixpunkten.

Technische Illustrationen erscheinen nur in echten Leerzuständen oder bei erster Orientierung. Pro Ansicht höchstens ein monochromes Motiv mit ruhiger Strichführung im Akzent und etwa 1,25 px Strichstärke. Keine Cartoons, Stockbilder oder wiederkehrenden Dekorationen.

Einsatzplanung, dichte Listen, Formulare, Finanzansichten, Fehler-, Offline- und Konfliktzustände bleiben ohne Illustration. Ein Ladezustand ist kein Leerzustand; ein Ladefehler ist kein Leerzustand; eine Filterleere benötigt eine andere Erklärung und Aktion als ein tatsächlich leerer Datenbestand.

## Markenzeichen und Navigation

Der Senklot bleibt als vertikale Lotlinie mit spitzem Körper und Fußlinie erhalten. Auf Desktopseiten wandert er mit dem aktiven Menüpunkt und erscheint zusätzlich dezent am unteren Navigationsrand. Tablet nutzt dieselbe Markierung in der schmalen Navigation. Mobil führt das Zeichen (seit E95 in Petrol) in einer hellen Kopfinsel (seit E93/E94 als weicher Tropfen mit rundem Kragen und Faden, Wortmarke in Source Serif 4; dieselbe Form trägt das Senkblei der Navigation); der aktive Bereich der unteren Navigation erhält eine hinter Icon und Text liegende Auswahlfläche, die beim Wechsel samt Lot zum neuen Punkt gleitet (E95, `lib/untenGleiten.ts`).

Die Desktopnavigation ist schmal, dunkel und ruhig. Modulicons bleiben als Navigationshilfe erhalten. Personennamen in der Einsatzplanung erscheinen ohne Kürzel-Kreise oder andere Begleitsymbole. Die mobile „Mehr“-Navigation verwendet zwei kompakte, gruppierte Listen für „Planung & Arbeit“ sowie „Vertrieb & Verwaltung“. Rollen- und Modulabhängigkeit bleibt sichtbar und vollständig bedienbar.

## Steuerungen und Zustände

Woche/Monat/Tag sowie Personen/Baustellen verwenden kompakte Texttabs mit einer präzisen aktiven Unterlinie statt schwerer Segmentkästen. Bestehende Unterreiter-Adressen, Deep Links, Rollenfilter, Tastaturbedienung und Scroll-Into-View-Verhalten bleiben erhalten. Eine Primäraktion bleibt je Kontext sichtbar; sekundäre Aktionen sind Text- oder Linienaktionen. Filter bleiben Arbeitszeilen und werden nicht zu einer Pillenflut.

Große Arbeitstagkarten beschriften Pause, Weiter und Stopp mit kurzen Textlabels. Die kompakte mobile Arbeitstagkarte und die globale Timer-Leiste dürfen bewährte Symbole ohne sichtbare Zusatzlabels verwenden. Alle Iconbuttons benötigen verständliche `aria-label`-Texte und ausreichend große Ziele. Lade-, Speicher-, Deaktivierungs-, Fehler- und Fokuszustände bleiben sichtbar und funktional; die vorhandene Breitenreservierung von Buttons darf nicht verloren gehen.

## Hauptaktion, Neu und Fenster · Durchsicht 15.11.2026 (U1–U4)

Die Hauptaktion stand am Handy an fünf verschiedenen Stellen. Seit der Durchsicht gibt es genau drei Muster, und jedes ist ein Baustein — keine Konvention, die jede Seite neu auslegt. Die Musterseite zeigt sie unter „Hauptaktion: drei Muster“; die Wächter in `tests/unit/bedienregeln.test.ts` halten sie im Quelltext.

1. **Liste** — eine kompakte Aktion rechts unten über der Fußinsel (`PageHeader.action`, am Handy im Daumenbereich). Ab dem Tablet steht sie rechts im Seitenkopf.
2. **Akte** — eine kompakte Aktion an derselben Stelle (`AktenKopf.action`), alles Weitere im ⋯ des Seitenkopfs (`AktenKopf.weitere`). Der eine häufige Nebenweg (`AktenKopf.zweit`, etwa „Bearbeiten“ neben „Einsatz planen“) steht ab dem Tablet als Zweitknopf links neben der Hauptaktion und am Handy als erster Eintrag im ⋯. Eine Gruppe von Knöpfen als Hauptaktion gibt es nicht mehr — sie wurde am Handy zu Balken über die ganze Breite. **Benannte Ausnahme** von „⋯ nur im Seitenkopf“: die Angebotsakte trägt ein zweites ⋯ neben den nächsten Schritten des Angebots, wo mehr als zwei möglich sind (`AngebotView`, E-R4) — die Schritte gehören zum Stand, nicht zur Akte.
3. **Formular und Einstellung** — eine Speicherleiste (`Speicherleiste`), überall gleich: sie erscheint erst, wenn etwas vom gespeicherten Stand abweicht, „Verwerfen“ links, „Speichern“ rechts, darüber ein Satz zum Stand; nach bestätigtem Schreiben „Gespeichert“ im selben Knopf. Wo sie steht: am Handy und am Tablet klebt sie am unteren Rand über der Fußinsel; in einem Blatt oder Seitenfenster klebt sie in jeder Breite an dessen unterem Rand; auf einer Seite am Schreibtisch (ab 1.200 px) steht sie still und rechtsbündig unter ihrem Formular (Linie „Fassung 3“, `docs/design/linie.md`; berichtigt mit E-B23, 24.12.2026 — vorher stand hier „klebend“ ohne die Ausnahme). Sind auf einer Seite mehrere Blätter geändert, klebt nur die Leiste des zuletzt geänderten; die übrigen stehen am Ende ihres Blatts (D4-B1). Seltenes, das nur Felder füllt („Auf Standardwerte zurücksetzen“), steht im ⋯ des Seitenkopfs.

**Neu anlegen (U2).** Am Handy öffnet „Neu …“ immer ein Blatt von unten; die Seite zeigt zuerst den Bestand. Ab dem Tablet darf das Formular als Blatt neben dem Bestand stehen. Baustein: `NeuFormular` (am Handy `BottomSheet`, ab dem Tablet `Card`), die Hauptaktion im Seitenkopf öffnet es. Ein Neu-Ablauf, der eine eigene Seite ist (Schein, Angebot, Rechnung als Arbeitsbereich mit Vorschau), bleibt eine Seite.

**Keine Aktion doppelt (U3).** Was ein Blatt auf dem Bildschirm schon trägt, steht nicht noch einmal schwebend darüber. Je Einsatz eine Aktionszeile in einer Form.

**Fenster (U4).** Ein Fenster hat eine gefüllte Hauptaktion rechts, höchstens eine zweite (gerahmt) links daneben, alles Weitere im ⋯ ganz links (`Fensteraktionen`). Unumkehrbares (Löschen, Stornieren) steht immer im ⋯, nie als Knopf neben dem nächsten Schritt. Eine Knopfreihe trägt höchstens zwei Knöpfe und höchstens eine Hauptaktion; die Rückfrage (`ConfirmDialog`) bleibt, wie sie ist — ihr Bestätigen ist der Schritt selbst.

**Der Fuß eines Fensters (Paket 9, 24.12.2026; D1-B3, D4-B8).** Ein Fenster mit einem Abschluss hat genau eine Form von Fuß, und seine Hauptaktion ist schon beim Öffnen im Bild.

- Baustein: `Fensteraktionen fest`, als Letztes im Fenster. Er klebt am unteren Rand, reicht ab dem Tablet bis an die Kanten des Fensters und trägt eine Linie darüber.
- Die Hauptaktion steht kompakt rechts, der Nebenweg links daneben: „Abbrechen“ oder ein Sprung („Ganzen Tag ansehen“) ist `zweit`. Alles Weitere steht im ⋯ ganz links. Über die ganze Breite geht am Handy nur ein Abschluss, der allein steht.
- Eine Aktion wandert dadurch nicht ins ⋯: was umkehrbar ist („Deaktivieren“ auf der Plattform), bleibt, wo es ist (E-B20).
- Zwei Ausnahmen mit Grund: die `Aktionsleiste` des Zeitformulars und die `Speicherleiste` behalten ihre festen Anteile 2 : 3 (E72 — „Gespeichert“ ließe den Knopf sonst springen); am Beleg stehen die Aktionen über den Angaben, nicht am Ende (Auftrag 11.5), dort `Fensteraktionen` ohne `fest`, über die volle Breite.
- Trägt der Block darüber schon eine Linie (Kennzahlen), zeichnet der Fuß keine zweite.
- Wächter: `tests/links/fensterFuss.spec.ts` mit der Liste der Fenster, die ihr Seitenpaket noch umstellt.

**Ungespeichertes in Fenstern (Paket 9, E-F11).** Baustein `FormularFenster`, zwei Arten: `neu` schließt ohne Frage und behält den Entwurf (`useFormularEntwurf`); beim nächsten Öffnen sagt es die erste Zeile: „Entwurf von vorhin — verwerfen“. `bearbeiten` fragt beim Schließen, wenn etwas geändert ist. Ein unberührtes Fenster schließt immer ohne Frage und ohne Hinweis. „Abbrechen“ verwirft beim Anlegen, beim Bearbeiten fragt es. Der Entwurf liegt nur im Arbeitsspeicher, nicht auf dem Gerät: in diesen Fenstern stehen Kundendaten.

**Neu in dieser Liste (Paket 9, E76, E-N).** Im Kopf eines Blatts legt der runde Knopf mit Plus (`NeuKnopf`) etwas an, nicht ein Wort. Ein „+“ steht nie als Zeichen im Wort. Kommt die neue Zeile mit Feldern, springt der Fokus in ihr erstes Feld. Die Hauptaktion der Seite bleibt ein Wort im Seitenkopf. Wächter: `tests/unit/neuKreis.test.ts`.

**Wo ein ⋯ steht (Paket 9).** Im Seitenkopf, im Fuß eines Fensters, in einem Fenster und an einer Zeile — sonst nirgends. Eine benannte Ausnahme: die nächsten Schritte der Angebotsakte (E-R4). Wächter: `tests/unit/bedienregeln.test.ts`.

## Schalter und Kästchen · Durchsicht 15.11.2026 (U6), Stand E95

Ein **Schalter** (`Schalter`) für jedes Ein/Aus einer Einstellung oder Eigenschaft — ob es sofort wirkt (Module, Meldungen, ein Filter der Ansicht) oder erst mit „Speichern“ („Aktiv“, „Darf …“, „Eilzustellung“). So seit E95; die Durchsicht vom 15.11. hatte ihn nur für Sofortiges vorgesehen. Er ist ein echter Knopf mit `role="switch"` und `aria-checked`, schaltet mit Leertaste und Enter, und die ganze Zeile samt Etikett ist das Ziel. Den Zustand tragen Lage, Farbe und ein Häkchen im Griff — Farbe allein nie. Wirkt er sofort und braucht der Wechsel eine Rückfrage (ein Modul, an dem etwas hängt), springt er erst nach der Bestätigung um; scheitert das Speichern, steht er wieder, wo er war, und der Grund steht daneben. Während er schreibt, ist er gesperrt. Gilt er erst mit „Speichern“, bekommt er den gespeicherten Stand als `gespeichert`: weicht er ab, steht darunter „noch nicht gespeichert“, auch für die Vorlesehilfe (D4-B1). Eine Schalterzeile ist so breit wie ein Formular (`.formular`, 560 px), nicht so breit wie das Blatt (D4-B14).

**Einheit im Feld (D3-C12).** Was hinter der Zahl steht, steht im Feld neben ihr (`einheit` an `InputField` und `ZahlFeld`: „€/h“, „%“, „Tage“), nicht in Klammern in der Beschriftung. Sie gehört nicht zum Wert und nicht zum Namen des Felds, wird aber mitgelesen; die Zahl steht rechtsbündig bei ihr.

Das **Kästchen** bleibt für genau drei Fälle: Auswahl aus einer Liste (Personen, Rechnungen, Wochentage), Abhaken eines Postens (Rüstliste) und eine bewusste Bestätigung. „ein“/„aus“ als Wort neben einem Kästchen gibt es nicht. Wächter: `tests/unit/schalterRegel.test.ts`.

## Warnung, lange Hinweise und Datumsfelder · Durchsicht 15.11.2026 (U5, U9, U10)

**Warn- und Fehlertext nie ohne Zeichen (U5).** Jeder Text in Warn- oder Fehlerfarbe trägt das Dreieck davor — als Regel an einer Stelle in `src/index.css` (`:is(.text-warning, .text-danger)` samt den eigenen Meldungsklassen), nicht an jeder Fundstelle. Wer ein eigenes Zeichen mitbringt (`svg` im Element), behält seins. Ausgenommen sind Knöpfe und Verweise, Abzüge in Summentabellen (ein Betrag mit Minus) und das Sternchen der Pflichtfelder. Wächter: `tests/unit/warnzeichen.test.ts`. Mit Petrol als Akzent steht die Fehlerfarbe `#B42318` / `#F07A6E` deutlich abgesetzt; der Vorschlag einer eigenen Gefahrfarbe (E4) ist damit erledigt und von der Musterseite entfernt (E95).

**Lange Warntexte: ein Satz plus „Anzeigen“ (U9).** Auf einer Seite steht von einer Warnung der eine Satz, der sagt, was los ist; was ihn erklärt oder aufzählt, steht in `Hinweiszeile.einzelheiten` und kommt auf „Anzeigen“. In einem Fenster und an einer Warnung mit Knopf bleibt der Text offen — dort ist er die Grundlage der Entscheidung, wie in einer Rückfrage. Wo die Zahlen der Warnung die Auskunft selbst sind, sagt `offenWeil`, warum. Wächter: `tests/unit/warntextKurz.test.ts` (über 160 Zeichen gilt als lang).

**Datums- und Zeitfelder (U10, E5).** Das Rad des Geräts bleibt. Wo das Gerät das Feld nicht deutsch zeichnet („11/15/2026“, „07:00 AM“), steht darunter der Wert deutsch: TT.MM.JJJJ, HH:MM, in Plex Mono und leise (`InputField`, `zeitfeldDeutsch`). Gefragt wird nach dem Format der Gerätesprache, nicht nach ihrem Kürzel: ein britisches Gerät zeichnet die Uhrzeit wie wir, das Datum nicht — dort steht nur unter dem Datum eine Zeile. Jedes Datums- und Zeitfeld läuft über `InputField` (Wächter in `tests/unit/zeitfeldDeutsch.test.ts`).

## Tastaturen und Fehlertexte · Durchsicht 23.11.2026

**Jedes Feld öffnet die Tastatur, die es braucht (D1-A22).** Die Arten stehen in `src/lib/tastatur.ts`; `InputField` nimmt sie als `tastatur="…"`, ein eigenes Eingabefeld als `{...TASTATUR.…}`. Entschieden wird nach dem, was hineinkommt, nicht nach `type="number"`: am iPhone zeigt `numeric` nur Ziffern, ohne Komma, Minus und Doppelpunkt, und auch `decimal` hat kein Minus — ein Feld mit der falschen Art lässt sich dort nicht ausfüllen.

| Feld | `tastatur` | Wirkung |
|---|---|---|
| Ganze Zahl: Tage, Minuten, Wochen, Code | `ganz` | Ziffern |
| Betrag, Menge, Stunden, Prozentsatz | `komma` (`ZahlFeld` von selbst) | Ziffern und Komma |
| Zahl mit Minus oder Doppelpunkt: Start-Saldo, „Std:Min“ | `vorzeichen` (`ZahlFeld negativ` von selbst) | volle Tastatur |
| Suche | `suche` | Taste „Suchen“, keine Berichtigung, nichts wird groß |
| Kennzeichen, UID, IBAN, BIC | `kennung` | Großbuchstaben, keine Berichtigung |
| Name eines anderen Menschen | `person` | Wörter groß, kein eigener Name als Vorschlag |
| E-Mail, Telefon | — | `type="email"`, `type="tel"` |

Ist das Minus die seltene Ausnahme eines Betragsfelds (Rücklastschrift im Zahlungsdialog), bleibt es ausdrücklich bei `komma`: die volle Tastatur kostete bei jeder Zahlung einen Tipp. `type="number"` mit `min` bleibt, wo der Browser prüft. `enterKeyHint` sagt, was die Taste wirklich tut: `next`, wenn sie ins nächste Feld springt, `done` am letzten Feld, `search` in der Suche. Wächter: `tests/unit/tastaturWaechter.test.ts`; wie das iPhone zeichnet, zeigt nur das Gerät.

**Kein Maschinentext (D3-17).** Eine Ansicht zeigt nie `e.message`, sondern `grundAus(e, 'Satz der Stelle')`: der deutsche Grund der Datenbank kommt wörtlich an, Meldungen von Browser und Postgres weichen dem Satz. Der rohe Text steht nur unter „Technische Details“ der Fehlertafel. Wächter: `tests/unit/fehlertextWaechter.test.ts`.

## Listen in fester Ordnung · Durchsicht 15.11.2026 (U11–U13)

In der Baustellenliste stehen die Zustände untereinander links und das Budget immer rechts — nicht mal neben-, mal untereinander (U11, `.baustellen-gruppe`). Nur dort: Lager und Rechnungen tragen in ihren gestapelten Zeilen eine Maßlinie, die neben einem Zustand keinen Platz hat. In der Zeiterfassung am Schreibtisch ist die Liste breiter als das Formular (U12). Die Mitarbeiterübersicht zeigt im Vergleich am Handy je Person eine kompakte Zeile mit Name, Stand und Gesamtsaldo; Saldo Monat, Gebucht und Soll stehen im Fenster der Person, wie am Schreibtisch. „Alle Tage vergleichen“ und die Woche behalten Streifen und Tagesfelder — die sind dort der Inhalt (U13).

## Text und Punkte · Durchsicht 23.11.2026 (E-T, E-P)

Die Seiten trugen zu viel Erklärung und Angabenketten mit bis zu fünf „·“. Beides hat seither eine Regel. Bestehende Zeilen werden nur umgestellt, wenn ihre Seite ohnehin umgebaut wird; bis dahin stehen sie in den Listen der Wächter.

### Textregel

1. **Der Seitenkopf trägt einen Untertitel nur, wenn er eine Auskunft ist, die sich ändert** — Datum, Dateiname, Zahl (`PageHeader.auskunft`, auf jeder Breite sichtbar, nie in der Hilfe). Eine Beschreibung der Seite steht in „Hilfe zu dieser Seite“. Am Handy ist das seit E86 so gebaut. **Ab dem Tablet bleibt der Seitenkopf, wie er ist**, bis der Auftraggeber am Bild entschieden hat (E-B17): ohne die Beschreibung begännen die Seiten verschieden hoch (gegen E31). Urlaub, Nachkalkulation, Handwerksscheine und Sonderurlaub behalten ihren Untertitel ab dem Tablet (E25). Jeder Untertitel steht mit seiner Art in `tests/unit/untertitelListe.test.ts`.
2. **Jede Angabe steht auf einem Bildschirm einmal.** Ein Kennwert im Kopf einer Akte zählt nicht als Wiederholung der Angabe in einem Reiter.
3. **Erklärung steht in „Hilfe zu dieser Seite“ oder als `hint` am Feld.** Offen bleibt, was eine Entscheidung trägt, vor Schaden schützt oder eine Sperre begründet; wechselnde Feldhinweise bleiben am Feld. Wächter: `tests/unit/warntextKurz.test.ts` (über 20 Wörter gilt als lang).
4. **Der Normalfall wird nicht ausgeschrieben**, gezeigt wird die Abweichung. Ausgenommen sind feste Zeilen, die eine Entscheidung verlangt (Zahlungsziel, Skonto, Rücklass und Zahlbetrag der Rechnung), und Angaben, die „geladen und null“ von „Stand unbekannt“ unterscheiden.
5. **Die Listenzeile am Handy:** der Name allein in der ersten Zeile, er darf umbrechen; darunter Zustand und Stempel und höchstens zwei weitere Angaben, der Wert rechts in dieser zweiten Zeile — nicht neben dem Namen, dort nähme er ihm die Breite. Zustand und Stempel zählen nicht zu den zwei Angaben. Von 760 bis 1.199 px bleibt die heutige Zeile. „Nicht mehr Zeilen als heute“ wird je Zeilenart mit langen Namen gemessen, nicht je Datensatz. Die Baustellenzeile ist benannte Ausnahme und bleibt (E-W1).
6. **Ein Blatt ohne Inhalt steht zugeklappt oder als ein Satz** — ausgenommen Karten, deren Leersatz den nächsten Schritt trägt (E99: Nachrichten, Einsätze).

**Der nächste Schritt wird angeboten (E-F29).** Die Meldung trägt den nächsten Schritt als Verweis; die App wechselt die Seite nur, wo sie es schon tut oder wo kein zweiter Vorgang derselben Art folgt. Wer fünf Kunden hintereinander anlegt, bleibt in der Liste. Die Meldung mit „Rückgängig“ überlebt den Seitenwechsel; wer abbricht, kommt dorthin zurück, wo er herkam.

### Punktregel

1. **Höchstens ein „·“ je sichtbarer Textzeile**, nur zwischen zwei kurzen, gleichrangigen Wortangaben.
2. **Gemessenes steht für sich** und braucht kein Zeichen davor: zwischen einer Wortangabe und einer Nummer, Zeit, Menge oder einem Betrag steht ein fester Abstand statt des Punkts (E-B18). Es steht in Plex Mono in der Schriftgröße der Zeile, ohne Rahmen (`Nummer`). Das Datum einer Meta-Zeile bleibt in DM Sans und zählt als Wortangabe (E-V3).
3. **Ein Zustand ist ein Zustand** (Zeichen und Wort), kein Glied einer Kette; eine Warnung steht nie im grauen Punktfluss.
4. **Was die Gruppe sagt, steht im Gruppenkopf** — der Stand einer Zeile bleibt in der Zeile, wenn die Gruppe ihn nicht sagt.
5. **Je Breite eine Form, vor dem Bau gemessen**, nach Textregel 5. Feste Spalten gibt es erst ab dem Schreibtisch und nur, wo das Blatt die volle Breite hat. Braucht eine Ersatzform bei 375 oder 834 px mehr Zeilen als die heutige, wird sie nicht gebaut: die Zeile bleibt und steht als benannte Ausnahme in der Liste des Wächters (so der Mahnlauf und „Nicht verrechnet“, deren halbe Breite E98 festlegt).
6. **Gerahmt (Stempel, `.zeile-nr`) steht nur die eine Nummer am Titel einer Zeile.** In Begleitzeilen steht sie ungerahmt über `Nummer` — nicht über `.nr`, das ist allein die Klasse gegen den Umbruch am Bindestrich. Datum und Betrag tragen keinen Stempel.

**Baustein `Angaben`** setzt die Teile einer Begleitzeile nach dieser Regel, statt `join(' · ')`: ein Punkt nur zwischen zwei Wortangaben, fester Abstand neben einer `Nummer`, und eine dritte Wortangabe beginnt eine neue Zeile. In `title`, `aria-label` und `<option>` bleibt es eine Zeichenkette — dort trennt nur ein Zeichen. Zu sehen auf `/_muster`, „Begleitzeilen“.

**Der Punkt bleibt** bei zwei kurzen gleichrangigen Angaben („KW 48 · 23.11. – 29.11.“, „Max Mustermann · du“), in der Summenzeile einer zugeklappten Karte (E98), in der Zählzeile der Schublade „Noch einzuplanen“ (E96), in Anschrift und Kontaktzeile, wie sie auf dem Beleg stehen („Tel … · office@… · www…“ auf der Annahmeseite), in den Auswahlfeldern des Geräts, in der Legendenzeile des Monats und in der Belegzeile der Akten (E99).

Wächter: im Quelltext `tests/unit/punktWaechter.test.ts`, im Browser bei 375, 834 und 1.440 px `tests/links/punkte.spec.ts`; gezählt wird je sichtbarer Textzeile, ohne `title`, `aria-*` und `<option>`.

### Kartenkopf und Gruppenkopf

- **Die Zahl steht in Klammern am Kartentitel** („Zu erledigen (10)“, `Card.anzahl`; E-F1). „noch 1 von 2“ an der Rüstliste und „3 Rechnungen“ im Kopf (E99) bleiben.
- **Gruppenköpfe haben eine Form (E103, ersetzt E-F2):** 15 px, 500, gedämpft, in Listen, auf der Startseite und in der Planung. Nur die Gruppen im „Mehr“-Blatt sind kleiner (12 px, mit Linie). Kein Gruppenkopf, sondern Beschriftung im Fenster: der Titel eines Abschnitts mit 15 px, 500 und die Dachzeile über einem Wert mit 12 px, 500 (`section-label`).

## Einsatzplanung · E88 bleibt fachlich maßgeblich

Woche/Monat/Tag, Personen-/Baustellensicht, freie Kapazitäten, Termine, Materialzustände, Abwesenheiten und „Noch einzuplanen“ bleiben erhalten. Desktop zeigt die komplette Woche und die Ablage „Noch einzuplanen“: so hoch wie das Raster, die Liste rollt in sich, zwei Zeilen je Baustelle, ab neun Baustellen mit Suche, einklappbar zu einer schmalen Leiste (je Person gemerkt). Wer beim Ziehen an den Rand des Rasters oder des Fensters fährt, rollt mit (E96). Tablet zeigt ausreichend breite Tage und hält die restliche Woche horizontal erreichbar. Mobil zeigt die siebentägige Auswahl und eine Tagesliste statt eines verkleinerten Wochenrasters.

Normale Einsätze sind helle Arbeitsblätter mit einer 2 px starken Kontur im hellen Petrol der Auswahlkontur (`--auswahl-kontur`) rundum, beim Darüberfahren voll Petrol (seit E96; davor graue Linie mit 3 px Petrol links). Termine behalten die feine graue Linie und sind so vom Einsatz zu unterscheiden. Der heutige Tag erhält einen dunklen Tageskopf und eine leicht getönte Spalte. Nur der ausgewählte Einsatz wird ganz in Petrol; Auswahl verändert nicht den normalen Kartenradius.

Verschieben per Ziehen, Kopieren mit Alt, langes Drücken auf Touch-Tablets und die mobile Umplanung über die Einsatzaktionen bleiben erhalten. Am ausgewählten Einsatz erscheinen Bearbeiten, Verschieben, auf den nächsten Werktag kopieren und Entfernen; Rückgängig bleibt nach Verschieben oder Kopieren verfügbar. Entfernen bleibt dort bestätigungspflichtig, wo kein sicheres Rückgängig existiert. Konflikt- und Rechteprüfungen werden visuell nicht abgeschwächt. Ladefehler bei Abwesenheiten dürfen niemals wie freie Kapazität aussehen.

## Material · E89-kompakte Bedienzustände

Der Ein-Tipp-Kreis und die nach dem Tipp an derselben Stelle erscheinende Mengensteuerung verwenden dieselbe kompakte Zeilenhöhe; dabei entsteht kein zusätzlicher Kartenrahmen. Minus bei eins entfernt den Artikel, direkte Mengeneingabe bleibt möglich, und „insgesamt …“ erscheint nur bei derselben Position für eine weitere Baustelle. Ein zweiter Tipp erhöht die Menge statt eine Doppelzeile zu erzeugen; ungültige Mengen verändern die Liste nicht.

„Zuletzt angefordert“, „Für diese Baustelle abgeholt“, „Stand zuerst“ und das Anforderungsfenster bleiben als klare Arbeitsbereiche darstellbar. Vorschläge füllen nichts automatisch vor. Beim Abschluss bleiben Stand, „Abgeholt“, Herkunft „Lager“ beziehungsweise „beim Händler mitgenommen“ und die fachlichen Ausschlüsse unverändert. Die Herkunftsauswahl ist eine kompakte Auswahl mit warmer Auswahlfläche, feiner Kontur und Häkchen, kein großer dunkler Button. Auch unter 390 px bleiben Menge und Schritte erreichbar.

## Mobile Kernabläufe · E90

Der mobile Arbeitstag zeigt Status und Verwerfen in der Kopfzeile, Uhr und Pause/Weiter/Stopp in einer Zeile sowie die Baustelle mit Name und Nummer darunter. Auf Start bleibt „Zeit von Hand eintragen“ als ruhiger sekundärer Weg in der Karte erhalten. Der erste Einsatz verwendet normale statt displayartiger Namenstypografie; „Anfordern“, „Nachricht“ und „Schein“ bilden eine dreigeteilte Aktionsleiste mit klaren Trennlinien. Ab Tablet bleiben die bisherigen großzügigeren Arbeitsbereiche erhalten.

Start, Pause, Weiter, Stopp, Wechsel und Verwerfen aktualisieren den sichtbaren Zustand sofort mit derselben Zeitlogik wie die Offline-Vormerkung. Der Server bestätigt im Hintergrund. Bis zur Antwort wird kein zweiter Timerschritt angenommen; ein Doppeltipp darf eine Pause nicht sofort wieder aufheben. Bei Ablehnung kehrt der bestätigte Stand zurück und der Grund erscheint in der Karte. Die Stopp-Prüfung öffnet erst nach bestätigtem Stopp. „Vorgemerkt“ wird höchstens einmal je Funkloch gemeldet; ein neuer Anstoß während eines scheiternden Ausgangsfach-Laufs muss einen Nachlauf auslösen.

Auf dem Handy öffnen „Neuer Eintrag“, ein Tipp auf eine eigene Buchung, „Nachtragen“ und „Zeit nachtragen“ dasselbe vorbelegte Zeitformular als Bottom Sheet. Die Liste, Saldo und Arbeitstag bleiben der Kontext dahinter. Ist die Erfassung deaktiviert, erklärt ein Hinweis den Zustand, statt einen wirkungslosen Button anzubieten. Bestehende Korrektur- und Berechtigungslogik bleibt davon getrennt und unverändert.

Im mobilen Handwerksschein erscheint eine bereits bestimmte Baustelle nur einmal mit Name, Nummer, Abrechnung, Adresse und „ändern“. Erst dieser Schritt zeigt Einsätze und Auswahl; ohne Vorbelegung ist die Auswahl sofort sichtbar. „Zurück“ und „Entwurf“ bleiben leise links in der Abschlussleiste. Das leere Signaturfeld trägt die Erklärung „Mit dem Finger unterschreiben“; Löschen, Offline-Entwurf und Abschluss bleiben eindeutig erreichbar.

## Globale Suche und Kurzbezeichnungen · E91

Die globale Suche umfasst rollen- und modulabhängig Seiten, Kunden, Baustellen, Rechnungen, Angebote, Personen und Artikel. Rechnungen und Angebote werden einschließlich Stornonummer nach Nummer gefunden, Personen nach Name oder E-Mail und Artikel nach Name, Artikel-, Großhändlernummer oder EAN. Rechnungen und Angebote suchen bewusst nicht über den Kundennamen; dafür bleibt die Gruppe „Kunden“ maßgeblich.

Treffer besitzen eine ruhige zweizeilige Hierarchie. Baustellen zeigen Kunde und Kurzbezeichnung, Rechnungen das Datum, Angebote den Stand. Rechnungstreffer öffnen je nach Rolle das Belegfenster oder die gefilterte Leseliste der Projektleitung; Angebote führen in die jeweilige Akte, Personen in ihre Benutzerakte und Artikel in den Lagerkatalog oder mit vorbefüllter Suche zu „Material anfordern“. `?suche=` muss auch bei einem erneuten Suchsprung auf der bereits offenen Zielseite übernommen werden.

Baustellen-Kurzbezeichnungen erscheinen zusätzlich in Auswahllisten, in der Zeiterfassung mit Nummer vorn, als zweite Zeile in der Planungsablage und in der Terminauswahl der Kundenakte. Native Auswahlfelder erhalten bei abgeschnittenem Text eine vollständige Zeile darunter. Handwerksscheine erhalten keine erfundene eigene Nummer; sie werden über Baustelle und Tag gefunden. RLS, Rollen und Modulrechte bleiben für jede Suchgruppe verbindlich.

## Responsive Ordnung

Desktop: schmale dunkle Navigation, kompakte Kennzahlenleiste und höchstens zwei dominante Arbeitszonen. Tablet: schmale Navigation, dieselbe Informationshierarchie und keine gequetschten Desktopspalten. Mobil: eine Aufgabe pro Blickfeld, mindestens 44–48 px für zentrale Touchziele, eingelassene Kopf- und Navigationsinseln sowie kompakte Arbeitszeilen statt verschachtelter Karten.

Die bestehenden Produktionsgrenzen bleiben Ausgangspunkt: Handy bis 759 px, Tablet 760–1.199 px, Desktop ab 1.200 px. Übergänge, Zoom, Querformat, lange Inhalte und reale Geräte sind zusätzlich zu prüfen.

## Kernseiten, Arbeitstag und Nachrichten

Start: Der laufende Arbeitstag steht direkt unter den Kennzahlen und verwendet denselben Zustand wie die Zeiterfassung. Der aktuelle Einsatz bleibt kompakt und führt mobil über eine klare Aktionsleiste zu Material, Nachricht und Schein; nächste Schritte sind eine direkte Arbeitsliste. Zeit: Laufende Zeit, Erfassung und Prüfung sind klar getrennt; mobile Erfassung und Nachträge verwenden dasselbe Bottom Sheet. Rechnungen: Beträge, Fälligkeit und die nächste Aktion stehen direkt am Beleg.

Der Start-Stopp-Arbeitstag ist auf Start und Zeiterfassung in Desktop, Tablet und Mobil sichtbar. Bereit, laufend und pausiert sind eigenständige Zustände. Der laufende Zustand zeigt Arbeitszeit, Baustelle, Baustellenwechsel, Pause und Stopp; der pausierte Zustand zeigt Pausendauer, bisherige Arbeit, Weiter und Stopp. „Stoppen und prüfen“ führt zur Kontrolle je Baustelle und bucht nicht automatisch.

Auf anderen Seiten hält eine kompakte Timer-Leiste Uhr, Baustelle beziehungsweise Pause, Pause/Weiter und Stopp erreichbar. Mobil liegt sie über der unteren Navigation; im Nachrichten-Thread entfällt sie zugunsten des Eingabefelds. Start und Zeiterfassung verwenden die Arbeitstagkarte statt einer doppelten Leiste. Offline-Vormerkung, Gerätekonflikt und lange Laufzeit erhalten eigene, verständliche Zustände.

Nachrichtenliste, Thread und Verfassen verwenden dieselbe ruhige, vom Claude-Chat inspirierte Hierarchie. Eingehende Nachrichten stehen blasenfrei im Lesefluss: kleines Absenderzeichen, Name und Zeit darüber, großzügig gesetzter Text darunter. Nur eigene Nachrichten erhalten eine kompakte warme Blase; ihre Breite folgt dem Text bis zu einer angemessenen Maximalbreite. Dadurch entsteht ein ruhiger redaktioneller Thread statt einer Folge gleichförmiger Karten.

Der Composer ist eine einzelne weich gerundete, konturierte Eingabefläche mit Anhang links, mehrzeiligem Text und eigenem runden Sendeziel rechts. Das Sendeziel bleibt mindestens 44 px groß. Reaktionen und das Nachrichtenmenü mit Melden erscheinen kontextuell am Beitrag und bleiben auch per Tastatur erreichbar. Ungelesen-, Anhangs-, Offline-, Fehler- und Leerzustände bleiben vollständig. Im Dark Mode verwenden eigene Nachrichten `#43362F`; eingehende Nachrichten bleiben ebenfalls blasenfrei.

## Motion und Feedback

Bewegung erklärt Herkunft, Ziel und Ergebnis; sie ist keine eigene Darstellungsebene. Eine Erfolgsanimation behauptet niemals einen noch nicht bestätigten Servererfolg. Der Arbeitstag darf seinen lokalen Zustand gemäß E90 sofort zeigen, während die Serverbestätigung im Hintergrund erfolgt.

- Navigation, wandernder Senklot, Reiter und Segmente: 240 ms (E104, vorher 160).
- Drag-and-drop: Zielmarkierung etwa 120 ms; Ablegen und Einrasten etwa 260 ms.
- Seitenfenster, Bottom Sheets und Akte: etwa 340 ms, aus ihrer räumlichen Richtung; hinaus 200 ms, mit vollem Inhalt. Kommt eine längere Liste nach, steht das Blatt von Anfang an in voller Höhe; sonst gleitet seine Oberkante (E105).
- Arbeitstag: etwa 240–260 ms für Zustand und Label; kein permanenter Timer-Puls.
- Speichern: etwa 260 ms nach bestätigtem Schreiben; Toast etwa 300 ms, mit Rückgängig nur dort, wo fachlich erlaubt.
- Offline, Laden und Fehler: 0–150 ms; Skeleton statt Scheinleere, persistente Offline-Information und ruhige Fehleraktion.

Reduced Motion entfernt räumliche Bewegung. Der Zustand wechselt sofort oder mit höchstens 80 ms Opazität; Information und Bedienbarkeit bleiben vollständig. Kein Bounce, Parallax, Dauerloop oder blockierender Erfolgszwischenschritt. Die Systemseite „Motion & Feedback“ dokumentiert Einsatzorte und Grenzen.

## Unteransichten und Systemseiten

Die Mappe enthält 42 Seiten: 65 Arbeits-, Zustands- und Themeansichten, eine Funktionsübersicht sowie vier zusätzliche Systemseiten für Bauplan und Illustration, Motion und Feedback, Konsistenz und Bedienung sowie Dark Mode. Neben den zwölf responsiven Kernseiten sind Timer und Stopp-Prüfung, persönliche und Team-Planung, Monat und Tag, Material und Abholung, Lager, Handwerksscheine und Unterschrift, Baustellenakten, Auftragseingang, Angebote, Kunden und Liegenschaften, Wartungen, Rechnungsdetail und Zahlung, Nachkalkulation, Mitarbeiterübersicht, Urlaub, Benutzerverwaltung, Nachrichten, Einstellungen, globale Suche, Mehr-Navigation sowie leere, fehlerhafte und offline Zustände dargestellt.

Texttabs, Arbeitszeilen, Seitenfenster und Bottom Sheets bilden das gemeinsame Ordnungssystem. Modulunterschiede bleiben erhalten: Anfordern, Anforderungen abarbeiten und Lager führen sind getrennte Aufgaben; die persönliche Team-Woche bleibt eine Leseansicht; die mobile Umplanung erfolgt über den Einsatz statt über ein verkleinertes Wochenraster. Öffentliche Seiten, Authentifizierung, Plattformverwaltung, Einstellungen und seltene Sonderzustände gehören ebenfalls vollständig zur Designlinie.

## Abdeckung und technische Prüfgrenzen

Die Screens weisen die grundsätzliche visuelle und strukturelle Abbildbarkeit der berücksichtigten Funktionen nach. Sie sind keine technische Kompatibilitätsgarantie und kein Produktivcode. Datenbankmigrationen, RLS, RPC, Konflikt- und Offline-Synchronisation, Rechte, Exporte, externe Integrationen sowie reale iOS-/Android- und WebKit-Tests bleiben eigenständige Abnahmeschritte. E88-, E89-, E90- und E91-Funktionen sind im Entwurf berücksichtigt; ihre fachlichen Prüfungen und serverseitigen Regeln haben Vorrang vor der Darstellung. Der Konzeptabgleich wurde mit `main`-Commit `99b8787476468b488920bd8a82fb7153008e05d8` vom 13.11.2026 durchgeführt; vor einer späteren Umsetzung ist der dann aktuelle `main` erneut zu prüfen.

## Zeile, Suche und kleine Werte · Paket 9 (24.12.2026)

- **Flucht:** Was in einem Blatt steht, beginnt auf der Kante seines Titels (`--blatt-rand`: 24 px, am Handy 16) — auch ein knapper Leersatz, das Kästchen einer Arbeitszeile, „Weitere … laden“ und die erste Spalte einer Tabelle; Beträge und Schritte enden auf derselben Flucht rechts. Wächter: `tests/durchklick/flucht.spec.ts`, `tests/links/zeileUndFlucht.spec.ts`.
- **Tabelle:** jede Tabelle trägt die Klasse `tabelle`; ihr Kopf ist eine Marke (12 px, 400, ohne Versalien). Eigene Spaltenabstände stehen als zweite Klasse daneben (`rechnung-stueckliste`), nicht statt ihrer.
- **Kennwert im Fenster:** 17/24 px. Größer ist nur der eine Wert, der die Auskunft des Fensters ist (Deckungsbeitrag).
- **Suche:** ein Baustein (`Suchfeld`) für jede Suche auf einer Seite: Lupe, Feld, ein Rahmen, der ganz zum Tippen da ist. Felder, die eine Baustelle, einen Kunden, eine Person oder einen Artikel in ein Formular wählen, sind Formularfelder und nicht gemeint. Bricht die Listenleiste am Tablet um, nimmt die Suche die ganze Zeile.
- **Verweis:** 500, wer weiterführt oder etwas tut; 400, was Kontaktdaten sind.
- **Zeilenhöhe:** Zwei Höhen derselben Schriftstufe stehen nicht untereinander. Eine feste Höhe je Stufe gibt es nicht (E-V1; der Zeilentakt 48/72 px aus E33 geht vor).
- **Kleine Radien:** 4 px für kleine Zeichen (`--radius-zeichen`: Kästchen, Monatsbalken, Tastenhinweis, Zähler), 2 px für die Tagesstriche der Mitarbeiterübersicht (`--radius-strich`). Fest bleiben 18 px an der aktiven Fläche der Fußinsel. Wächter: `tests/unit/radienUndVerweise.test.ts`.
- **Tippen statt Darüberfahren:** `:hover` gilt nur, wo es einen Zeiger gibt — das setzt der Bau für jede Regel (`postcss.zeigegeraet.js`), im Stil steht dazu nichts. Am Telefon antwortet die Zeile beim Drücken in `--hover-flaeche`, nie in der Fläche der Auswahl.
- **Tastfläche:** 44 px in beiden Richtungen, `label` und Zeile zählen mit. Ausnahmen mit Grund in `tests/links/tastflaeche.spec.ts`.

## Hülle und Startseite · Paket 13 (24.12.2026)

- **Seitenleiste:** Kopf (Betrieb, Suche) und Fuß (Name, „Problem melden“, Darstellung, „Abmelden“, Marke, Rechtstexte) stehen fest, die Navigation dazwischen rollt. Wo es weitergeht, läuft die Kante aus.
- **Suche am Handy:** ein Blatt von oben an der Stelle der Kopfinsel, mit Lupe und „Abbrechen“. Am Schreibtisch bleibt es das Fenster in der Mitte.
- **Meta-Zeile der Startseite:** Datum, an Feiertagen ihr Name. Die Rolle steht dort nur im Einblick des Supports.
- **„und N weitere“:** ein Verweis trägt „›“ (`link-weiter`); was an Ort und Stelle aufklappt, trägt kein Zeichen. Kein „→“.
- **Bänder über dem Inhalt:** Zeichen und Satz bilden ein Stück, das Zeichen steht nie allein in einer Zeile.
- **Laufender Arbeitstag im dunklen Satz:** Kontur `--auswahl-kontur`, die Fläche bleibt.
- **Leiste „Neue Fassung“ am Handy:** 8 px über der Fußinsel, mit deren Rand und Rundung.
- Wächter: `tests/links/huelle.spec.ts`, `tests/links/start.spec.ts`.

## Die Seiten des Monteurs · Paket 14 (24.12.2026)

- **Einsatz und Baustelle, dieselben Wege:** Am Handy trägt jeder Einsatz im Einsatzplan und jede Karte in „Meine Baustellen“ unten die dreigeteilte Leiste der Startseite („Anfordern | Nachricht | Schein“), Linie bis an den Blattrand. „Zeit erfassen“ bleibt im Einsatzplan ein eigener Knopf darüber. Ab dem Tablet stehen dieselben Wege als Knopf und Verweise.
- **Kalender:** Ein Kopf für Monat und Woche: Pfeil, Titel, Pfeil in fester Reihe links; „Zurück zu heute“ rechts, nur wenn heute nicht im Bild ist. Am Handy klappt der Monat nach dem Tipp auf einen Tag auf dessen Woche ein, die Liste des Tages steht im Bild. Die Legende steht in der Hilfe; den Namen eines Feiertags zeigt der gewählte Tag.
- **Zeitzeile:** Stunden aller Zeilen enden auf einer Kante, auch neben einem Papierkorb. Zwischen Tag und Uhrzeit steht Abstand.
- **Korb:** Solange etwas in der Liste liegt, bleibt „Anforderung (n) abschicken“ im Bild — am Handy als schwebende Insel mit 8 px Luft über der Fußinsel (Radius 24 px), darunter liegt die Liste mit „Bis wann?“ und der Notiz.
- **Gesperrte Hauptaktion:** Der Knopf nennt darüber, was fehlt („Es fehlt: …“); jeder Punkt ist ein Verweis, der das Feld ins Bild holt. Jede Bedingung, die sperrt, wird genannt (`abschlussSperre.ts`).
- **Klebende Leiste neben schmalen Blättern:** Sie endet mit den Blättern darüber, nicht mit der Seite.
- **Postfach:** Der Name ist der Titel und wird nicht abgeschnitten; die Baustellennummer steht vor der Vorschau. Zeit kurz: heute die Uhrzeit, dann „gestern“, der Wochentag, der Tag; Vorlesehilfen hören das volle Datum.
- **Offene Tastatur im Gespräch:** Die Fußinsel weicht, die Eingabe steht über der Tastatur.
- Wächter: `tests/links/monteurWege.spec.ts`, `tests/durchklick/monteurWege.spec.ts`, `tests/unit/abschlussSperre.test.ts`.

## Rechnungen, Kontoauszug, Nachkalkulation · Paket 15 (24.12.2026)

- **Positionen einer Rechnung:** bis 1.199 px gestapelt — Bezeichnung über die ganze Breite, darunter Menge, Einheit und Preis mit ihrem Namen über dem Feld, der Betrag an der rechten Kante; ab 1.200 px eine Tabelle. Zeilen, Summen und Zahlbetrag enden an derselben Kante, vor dem Papierkorb (`--pos-rand`). Beträge in Plex Mono, Felder in 16 px. Wächter: `tests/links/rechnungStellen.spec.ts`.
- **Fälligkeit als Spalte:** am Schreibtisch vor dem Zustand; trägt die Zeile eine Maßlinie (Teilzahlung), bleibt sie im Text neben dem Rechnungsdatum — für beides ist die Zeile bei 1.200 px zu schmal.
- **Fenster eines Belegs oder einer Zahlung:** jede Zahl einmal. Betrag, Offen und Stand sind Kennwerte im Kopf; „Offen“ fehlt, wo es der Betrag ist (Zahlungsdialog), und was der Kopf sagt, wiederholt die Liste darunter nicht.
- **Wertpaare statt Fließzeile:** was eine Datei oder ein Zeitraum hergibt (Kontoauszug, Export), steht als Beschriftung links und Wert rechts, nicht als Kette mit Punkten.
- **Kontoauszug:** die Rechnungsnummer ist der Stempel, Datum und Betrag sind es nicht. Das Kästchen „verbuchen“ und sein leerer Platz sind gleich breit, damit Zustand und Betrag über alle Gruppen fluchten. Den Grund nennt die Zeile nur, wo etwas zu prüfen ist.
- **Eine Bezeichnung, die für die ganze Spalte gilt,** steht einmal über der Spalte (Nachkalkulation: „Deckungsbeitrag“); die Zeile trägt sie für die Vorlesehilfe.
- **Tastatur am Schreibtisch:** Enter in einer Position legt die nächste an, Strg+Enter drückt die Hauptaktion mit all ihren Sperren. Ein Dialog, dessen Felder genau eine Aktion füllen, bestätigt mit Enter (`ConfirmDialog.mitEnter`).

## Team: Übersicht, Benutzer, Urlaub · Paket 19 (24.12.2026)

- **Mitarbeiterübersicht:** Die Personenzeile bleibt nach U13. Einstufung und Zustand stehen in zwei Tinten statt mit Punkt; der Stand der Auswertung steht einmal. Tabellen nutzen den gemeinsamen Baustein. Ein Tag ohne Buchung ist als ganze Zeile der Weg zum Formular, das Soll steht einmal im Kopf der Liste.
- **Benutzerakte:** Ein Zusatz zur Beschriftung steht als Hinweis unter dem Feld (`Field hint`), nie in Klammern dahinter: nebeneinander liegende Felder stehen sonst nicht auf einer Linie. Was ab einem Tag gilt (Wochenstunden, Arbeitstage, Urlaub), steht nur im Blatt mit diesem Tag. Ein Datum, das selten gebraucht wird und zur Person gehört (Geburtsdatum), ist eine Zeile „hinterlegt“ oder „nicht hinterlegt“ und öffnet auf Wunsch.
- **Urlaub, Reihenfolge:** Was auf eine Entscheidung wartet, steht zusammen oben — Urlaub, Sonderurlaub, Arztbesuch —, danach Kalender und Genehmigtes, dann das Eigene. Wartet nichts, steht das Eigene oben und „Kein Antrag wartet“ unten.
- **Eine gefüllte Hauptaktion:** Hat jemand etwas zu entscheiden, sind „Genehmigen“ und „Bestätigen“ gefüllt, der Weg zum eigenen Antrag ist gerahmt. Im Blatt am Handy bleibt „Antrag einreichen“ gefüllt, es ist eine eigene Fläche.
- **Ein Antrag in der Zeile** (`AntragZeile.tsx`): Der Wert („10 Tage“, „16:00 Std“) steht am rechten Rand, in allen Zeilen einer Liste an derselben Stelle. Ist der Zeitraum der Titel (eigene Anträge), steht der Stand unter dem Wert; ist der Name der Titel, steht der Zeitraum als Datum in der Meta-Zeile (E-V3). Die Anmerkung hat ihre eigene Zeile.
- **Was beim Absenden schiefgeht,** steht im Formular über seinem Knopf, nicht über der Seite: am Handy läge es hinter dem Blatt.
