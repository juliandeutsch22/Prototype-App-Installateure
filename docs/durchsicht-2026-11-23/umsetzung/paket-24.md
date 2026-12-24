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
