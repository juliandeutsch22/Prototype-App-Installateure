# Paket 12 — WebKit für die Geldwege des Büros und für das Tablet: Umsetzung

## Gebaut (L-11)
- `playwright.config.ts`: Projekt `webkit-buero` (Desktop Safari, 1.440 × 900) mit den neun
  Geldwegen aus Papier 7 (`rechnungStellen`, `eRechnung`, `pdfAblaeufe`, `kontoauszug`,
  `belegMail`, `einsatzplanUmplanen`, `zweiFaktor`, `angebotLink`, `kundenRechnung`); Projekt
  `webkit-tablet` (iPad Pro 11 hochkant, 834 × 1194, Finger) mit den Wegen des Monteurs wie
  `tablet-834` und denselben neun Geldwegen. Kein Weg ist aus Chromium herausgenommen, keine
  Wiederholung bei Rot. Die CI (`durchklick.yml`, vier Teile) nimmt beide Projekte ohne Änderung
  mit.
- Zwei Tablet-Wege hingen am Projektnamen `tablet-834` bzw. am Vorsatz `tablet-` und wären im
  neuen Projekt nur übersprungen worden; sie laufen jetzt auch in `webkit-tablet`
  (`handyPaket7.spec.ts` „Tablet: Karte, Zeiterfassung und Schein wie bisher“,
  `monteurSeiten.spec.ts` „Einstellungen in einer Zeile“).

## Prüfungen
- Lokal mit WebKit (installiert in dieser Umgebung): `webkit-buero` 22 Wege grün (dreimal ganz,
  einmal davon ein Fehlschlag „WebKit encountered an internal error“ bei `page.goto` in
  `belegMail.spec.ts:72`, danach in zwei ganzen Läufen und zwei Einzelläufen nicht wieder —
  nicht nachstellbar, deshalb nicht „behoben“; kommt er in der CI wieder, ist dort anzusetzen);
  `webkit-tablet` 60 grün, 2 bewusst übersprungen (Handy-Wege, die nur in `chromium` laufen).
  Laufzeit: 3 bzw. 7½ Minuten, verteilt auf die vier Teile der CI.
- Wächter `tests/unit/browserProjekte.test.ts` (3): beide Projekte in WebKit mit den neun
  Geldwegen, das Tablet mit Finger bei 834 px und allen Wegen von `tablet-834`; bleibt gleich:
  jeder Geldweg läuft weiter in `chromium`. **Gegenprobe:** mit der Konfiguration vor L-11 zwei
  von drei rot.

## Nachzug
- **Stand:** Abschnitt „Safari für Büro und Tablet (L-11)“.
- **Grenzen-Dokument:** „WebKit nur in der CI“ gilt nicht mehr ganz: in dieser Umgebung lässt sich
  WebKit installieren (`npx playwright install webkit` + `install-deps webkit`); die Bewegungen
  Bild für Bild bleiben Chromium-only (Grund unverändert).
