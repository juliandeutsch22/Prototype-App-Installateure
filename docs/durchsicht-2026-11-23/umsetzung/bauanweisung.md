# Bauanweisung (24.12.2026) — gilt für jedes Paket

**Repo:** /workspace/Prototype-App-Installateure · du arbeitest in deinem eigenen git-Worktree.
Zuerst: `git merge --no-edit claude/stoic-meitner-hkci6t` (dein Zweig steht sonst auf main).
Lies `CLAUDE.md` (verbindlich, besonders Grundsätze 1–6), im Plan
`docs/durchsicht-2026-11-23/plan.md` Abschnitt 2.2 (Regeln), dein Paket in Abschnitt 9, die
genannten Entscheidungen in Abschnitt 10 und das zugehörige Papier unter `analyse/` und `pruefung/`.
Alle Entscheidungen in 10.5 sind seit 29.11.2026 „wie empfohlen“ entschieden (E-B17: Bild vorlegen,
nicht bauen; E-B10 bleibt).

**Umgebung**
- node_modules: im Worktree ein ECHTES Verzeichnis `node_modules` mit je einem Symlink pro Paket auf
  /workspace/Prototype-App-Installateure/node_modules/* (auch `.bin`), damit Zwischenspeicher
  (.vite*) getrennt bleiben. Nichts in der Haupt-Arbeitskopie ändern, dort kein npm install.
- Vier Kerne für alle: volle Läufe (ganzer Einheitslauf, Bau, Browserläufe) nur mit
  `flock /tmp/schwer.lock <befehl>`; Datenbankprüfungen und alles mit globalSetup nur mit
  `flock /tmp/stapel.lock <befehl>`. Einzelne Testdateien ohne Sperre.
- Einheit: `TZ=Europe/Vienna ./node_modules/.bin/vitest run [datei]`.
- Browser: Chromium `CHROMIUM_PFAD=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`, WebKit
  `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-webkit-lokal`, dazu `NO_PROXY=127.0.0.1,localhost`.
- Eigener Port für die Vorschau (im Auftrag genannt); Server mit genauer PID beenden, nie `pkill -f vite`.
- Prüfstapel: Supabase 2.119.0 wie in der CI. Nie `supabase stop/start` ausführen.
- Nie `git stash`, nie pushen, nie `git commit` hinter einer Pipe (Exit-Code geht verloren).
- Lange Befehle in unabhängige Teile zerlegen und gleichzeitig laufen lassen, soweit die Sperren es zulassen.

**Gelernt aus roten CI-Läufen — vor der Übergabe beachten**
- Auch `npm run pruefen:inhaltsregel` und die Linkprüfungen in WebKit laufen in der CI.
- Knopfnamen in Playwright mit `exact: true`, wenn ein längerer Name sie enthält.
- `findBy…` findet das Element, bevor ein Effekt es füllt: auf den WERT mit `waitFor` warten.
- Kein `aria-label` an Elementen ohne Rolle, wenn der Inhalt `aria-hidden` ist.
- Prüfungen, die Massen in Tabellen mit Push-Auslöser schreiben (material_orders, vacations,
  krankmeldungen, freistellungen, auftragseingaenge, zeitkorrekturen): Portionen zu 100 und Antworten
  abwarten (Muster: ausgegebenesMaterialGesamt.test.ts), sonst läuft Kong über.
- Helfer prüfen jeden Fehler (`if (error) throw`).
- Datum: heute ist der 24.12., Feiertage und Jahreswechsel liegen in der Nähe; keine Prüfung darf vom Tag abhängen.
- Leistungsbudget: gemeinsamer Baustein ≤ 100 KB (Stand 99,5), 256 von 260 Bausteinen, Rechnungen
  132,3 von 135 KB, Startseite 70 von 70 Dateien. Grenzen werden NICHT angehoben.
- Wächter mit Listen (untertitelListe, punktWaechter, warntextKurz, funktionsinventar, supportEinblickWaechter,
  migrationenTextersatz, funktionsgrenzen, mandantenTrennung): bei Treffer den Grund prüfen, dann eintragen.

**Übergabe**
- Jede neue Prüfung mit selbst gesehener Gegenprobe; „bleibt gleich“ als eigener Fall.
- Paketdatei `docs/durchsicht-2026-11-23/umsetzung/paket-N.md` (gebaut, Prüfungen mit Gegenprobe,
  nicht gebaut mit Grund, Texte für Handbuch/Stand/Grenzen). Handbuch, Stand und Grenzen selbst zieht
  der Hauptlauf nach.
- Begegnet dir unterwegs ein echter Fehler: nachstellen, mit Gegenprobe beheben, wenn er in deinem Bereich
  liegt; sonst im Bericht nennen (Datei:Zeile). Nichts „verbessern“, was nicht kaputt ist.
- Nach JEDEM fertigen Schritt lokal committen. Nachricht auf Deutsch, Ende: die
  vorgegebenen Abschlusszeilen.
- Keine Modellnamen sonst irgendwo im Repo. Anrede von Personen neutral.
- Bericht: Zweig, Commit, gebaut, Prüfläufe mit Zahlen, offen. Kurz und ehrlich; rote Läufe nennen.

## Nachtrag für Stufe B, Pakete 9 und 10 (24.12.2026)
- Basis ist jetzt `stufe-b-sammel` (Stufe A + Pakete 27 und 7): `git merge --no-edit stufe-b-sammel`
  statt des Zweigs oben. Paket 11 (style.md, PageHeader, Card.anzahl, Bausteine Nummer/Angaben, Wächter
  punktWaechter/untertitelListe/warntextKurz, Musterkarte „Begleitzeilen“) wird gerade fertig; sein Zweig
  heißt `worktree-agent-a901f5ece57165eb3`. Ansehen erlaubt, nicht mergen. In style.md und MusterView.tsx
  eigene, abgegrenzte Abschnitte anlegen, damit das Zusammenführen einfach bleibt.
- STUFE B BAUT KEINE SEITE UM (Plan 9.3). Bausteine, Regeln, Wächter mit Liste der heutigen Fundstellen;
  die Stellen selbst berichtigen die Seitenpakete 13–20.
- „Tag“ immer in Wiener Zeit; auf dem Server läuft die Uhr in UTC (Wächter wienerTag.test.ts).
- Die Vorschau hat keine Datenbank; Bilder und Messungen mit tools/vorschau (bilder.mjs, messungen.mjs, siehe README dort).

## Nachtrag für Stufe C, Pakete 13 bis 20 (24.12.2026)
- **Basis ist `stufe-b-zwei`** (Stufe A und die ganze Stufe B): `git merge --no-edit stufe-b-zwei`
  statt der Zweige oben. Prüfen mit `git log`, dass `docs/durchsicht-2026-11-23/umsetzung/paket-9b.md` da ist.
- **Zuerst die zweite Durchsicht deiner Seiten (Paket 8, Schritt 7):** Bilder „vorher“ mit
  `tools/vorschau/bilder.mjs` (README dort; 375, 390, 834, 1440 px, hell und dunkel, mit Fenstern und Menüs), ansehen, gegen den Plan halten.
  Neue Befunde, die in dein Paket gehören, mitbauen; andere nennen.
- **Die ganze Seite wird fertig, nicht nur die Liste der Punkte:** Zeilen- und Textregel (Paket 11), Wörter,
  Formate, Anrede, Tastaturen, Fehlertexte (Paket 10), Suche, Flucht und Tastfläche (Paket 9). Deine
  Seiten haben danach keinen Eintrag mehr in den Listen der Wächter. Eine Stelle, die gewollt bleibt,
  steht dort als Ausnahme mit Grund statt mit Paketnummer.
- **Abschnitt 10.6 des Plans:** Wo eine Wahl im Bild vorzulegen ist, baust du nichts, sondern legst die
  Fassungen als Bilder ab (Pfad im Bericht) und nennst deine Empfehlung mit Grund. Die Stelle bleibt, wie sie ist.
- **Nichts darf verschlimmbessert werden.** Keine Funktion fehlt danach, kein Weg braucht mehr Tipps
  (Regel 11), keine Zeile bei 375 und 834 px mehr Höhe als heute (Regel 5 in 7.3). Jede umbenannte oder
  entfallene Bedienstelle steht in `docs/ui-umbau/v10-entfernt.json`. Nach dem Umbau dieselben Bilder
  „nachher“ und je Seite vergleichen — auch die Zustände leer, viele Einträge, lange Namen, Fehler, ohne Netz.
- **Chrome der CI ist 153, das vorinstallierte 159** (die zwei messen verschieden). Linkprüfungen mit
  `CHROMIUM_PFAD=/opt/pw-chromium-ci/chrome-linux64/chrome`, WebKit zusätzlich für `premium`, `interaktionen`,
  `bewegungen`, `marke`, `fokusForm`. Eigene Kopie von `playwright.links.config.ts` mit eigenem Port, nie einchecken.
- **Schriften:** `node_modules/@fontsource` als echte Kopie anlegen (`cp -rL`), nicht als Verweis. Sonst zeigt
  die Vorschau eine Ersatzschrift, und jedes Maß ist falsch.
- **Prüfungen messen erst, wenn es steht:** auf den Zustand warten (Fenster fertig hereingefahren, Daten da,
  Schrift geladen), nie auf eine feste Zeit. Jede neue Browserprüfung 10-mal unter Last (`--repeat-each=10
  --workers=4`) laufen lassen, bevor du sie abgibst.
- **Budget (Stand nach Stufe B):** gemeinsamer Baustein 97,8 von 100 KB, 258 von 260 Bausteinen, Rechnungen
  134 von 135 KB und 63 Dateien, Startseite 70 von 70 Dateien, Baustellenakte 70 von 70. Keine neue Datei, die zwei
  Ansichten teilen, ohne den Bau zu prüfen. Grenzen werden nicht angehoben.
- Migrationen: nur wenn der Plan sie im Paket nennt; Zeitstempel nach der jüngsten vorhandenen.
- Handbuch, Stand, Grenzen und `style.md` (nur Abschnitt deiner Seite) liefern: Texte in `paket-N.md`; `style.md` selbst.
