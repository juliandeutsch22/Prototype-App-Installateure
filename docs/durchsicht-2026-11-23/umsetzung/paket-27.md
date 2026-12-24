# Paket 27 — Auslieferung: Umsetzung

Punkte: S-9, L-8, L-10, L-15. Stand der Arbeitskopie: Sammelzweig bei b402235. Keine Migration,
nichts unter `src/`. `CLAUDE.md` ist nicht angefasst (Vorschlag unten).

## Gebaut

### S-9 — die Aufträge mit Zugangsdaten

- **`einspielen` läuft ohne npm** (`.github/workflows/supabase-migrationen.yml`). `npm ci` und der
  npm-Zwischenspeicher sind weg; `shared/` kopiert `node scripts/edge-shared-uebernehmen.mjs`
  direkt (importiert nur `node:`-Module). Die Functions brauchen `node_modules` nicht: in
  `supabase/functions` verweist nichts darauf.
- **Eigene Umgebung `supabase-produktion`** an diesem Auftrag. Bewusst nicht `production`: dort
  läuft `deploy` mit `npm ci` und sähe sonst auch das Datenbankpasswort. Gibt es die Umgebung noch
  nicht, legt GitHub sie beim ersten Lauf ohne Schutzregeln an und der Auftrag läuft mit den
  Repository-Secrets weiter (nachgelesen in der GitHub-Dokumentation, „Managing environments for
  deployment“: „Running a workflow that references an environment that does not exist will create
  an environment with the referenced name“).
- **Alle fremden Actions auf Commit-Kennung**, in allen drei Abläufen, am 23.12.2026 mit
  `git ls-remote` gelesen. Es sind genau die Commits, auf die `v4` bzw. `v1` an dem Tag zeigten —
  im Verhalten ändert sich nichts:

  | Action | Marke | Kennung |
  |---|---|---|
  | `actions/checkout` | v4 = v4.4.0 | `11d5960a326750d5838078e36cf38b85af677262` |
  | `actions/setup-node` | v4 = v4.4.0 | `49933ea5288caeca8642d1e84afbd3f7d6820020` |
  | `actions/upload-artifact` | v4 = v4.6.2 | `ea165f8d65b6e75b540449e92b4886f43607fa02` |
  | `supabase/setup-cli` | v1 (ein Zweig, keine Marke) = v1.7.3 | `1dedf2c611547ede7232d26866dd3c56ab903bbb` |

- **`docs/DEPLOYMENT.md` §2** nennt die drei Zugänge in GitHub (Zugangstoken, Datenbankpasswort,
  Firebase-Dienstkonto), was man mit ihnen kann, warum sie dort liegen, was sie schützt und die
  Schritte für den Eigentümer.

### L-8 — ist die neue Fassung live?

- `scripts/fassung-live.mjs <Adresse> <Kennung>`: bis zu zehn Versuche im Abstand von sechs
  Sekunden auf `/fassung.txt`, Vergleich der ersten sieben Stellen. Letzter Schritt in `deploy.yml`,
  nach dem Entfernen des Schlüssels. Adresse `https://<Projektkennung>.web.app`: im Protokoll des
  letzten Laufs meldet Firebase genau diese als „Hosting URL“.
- Rücksprung in `DEPLOYMENT.md` §8: Firebase-Versionsverlauf, danach dasselbe Skript mit der Kennung
  der **vorigen** Fassung; dazu, dass der nächste Merge den kaputten Stand wieder ausliefert, solange
  er nicht zurückgenommen ist, und dass keine Migration zurückgeht.
- Die Zeiten stimmen wieder: gemessen an drei Läufen auf `main` (45956979171, 44310524063,
  44261620244) 32 bis 43 Minuten vom Merge bis live; dort stand „gut zehn Minuten“ und „drei
  Minuten“. §6 sagt nicht mehr, `deploy.yml` „läuft auf `main`“; `README.md` ebenso berichtigt.

### L-10 — Fassungen

- Node 22 in allen Abläufen, `.nvmrc` und `engines` (`>=22`); `package-lock.json` genau so, wie npm es
  dazu schreibt. Das Protokoll der letzten Auslieferung (Node 20) trägt mehrere `EBADENGINE`: Pakete,
  die 22 verlangen.
- `firebase-tools@15.37.0` am `npx`-Aufruf: die höchste 15er am 27.11.2026, also die, mit der zuletzt
  ausgeliefert wurde. Startet unter Node 22 (`--version` ausprobiert).
- Zwei Kommentare in Prüfungen und ein Satz in `docs/design/umsetzung.md` sagten „die CI läuft mit
  Node 20“ — nachgezogen.

### L-15 — Reihenfolge der Migrationen

- `scripts/migrationen-reihenfolge.mjs`, zwei Aufrufe: `--gegen origin/<Ziel>` im Pull Request
  (Auftrag `pruefen`, vor `npm ci`) und `--verlauf` auf `main` (Auftrag `einspielen`, vor `db push`).
  Eine neue Migration muss einen höheren Zeitstempel tragen als alle, die auf der Hauptlinie davor
  lagen.
- Auf `main` zählt der **Verlauf** ab dem Commit, der das Skript bringt, nicht nur der letzte Push:
  nach einem roten Lauf wäre die zu frühe Migration beim nächsten Push sonst „alt“ und ginge hinaus.
  Umbenannt ist sie erledigt.
- **Zurückgenommen und wiedergebracht ist nicht neu:** kommt eine schon eingespielte Migration nach
  einem `git revert` zurück, bleibt der Wächter still. Sonst hielte er die Auslieferung an und riete
  zum Umbenennen — sie liefe ein zweites Mal.
- Beide Aufträge holen dafür den ganzen Verlauf mit `filter: blob:none`: 57 MB, gemessen gegen
  856 MB ohne den Filter und 53 MB für einen einzelnen Commit. Ein abgeschnittener Verlauf ist ein
  Fehler, kein grüner Lauf.
- `--include-all` bleibt.

## Prüfungen mit Gegenprobe

| Datei | Fälle | Gegenprobe |
|---|---|---|
| `tests/unit/workflowHaertung.test.ts` (neu) | 7 | am Stand davor 4 rot (Kennung, Pakete neben dem Zugang, Umgebung, geteilte Umgebung); „kein Dienstschlüssel“, „nur lesen“ und das Zerlegen selbst grün |
| `tests/unit/auslieferungsKette.test.ts` | 11 (5 neu) | am Stand davor 4 neue rot; „spielt weiter in derselben Folge ein und lässt nichts liegen“ und die 6 bestehenden dort wie hier grün |
| `tests/unit/migrationenReihenfolge.test.ts` (neu) | 17 | am Skript verstellt: ohne `--first-parent` 2 rot, `<` statt `<=` 1, jüngste statt erste Ankunft 2, ganze Geschichte statt ab dem Wächter 7, ohne seinen eigenen Commit 4, ohne die Prüfung auf abgeschnittenen Verlauf 1 |
| `tests/unit/fassungLive.test.ts` (neu) | 7 | nur ein Versuch 3 rot, Startseite statt Datei zugelassen 1, Rückgabewert 0 im Fehlerfall 2 |

**Mit den echten Daten nachgestellt** (Wegwerf-Klon von GitHub, ganzer Verlauf, Zweig des Pull
Requests 472 bei b402235 plus dieses Skript):

| Lage | Ergebnis |
|---|---|
| Lauf im Pull Request 472, Probe-Merge gegen `main` | grün, 27 neue geprüft |
| gequetscht zusammengeführt, erster Lauf auf `main` | grün, 27 neue geprüft |
| als Merge-Commit zusammengeführt, erster Lauf | grün, 27 neue geprüft |
| danach eine Migration `20261125000000`, in beiden Formen | rot, nennt sie und `20261130080000_annahme_recht.sql` |
| dieselbe umbenannt auf `20261201000000` | grün |

Im Zweig sind die 27 nicht der Reihe nach entstanden; das stört in keiner der beiden Formen.

**`fassung-live.mjs` gegen den echten Bau** (`vite build`, `vite preview`): die richtige Kennung sofort
grün, eine falsche nach zehn Versuchen in 54 s rot. Gegen Firebase selbst läuft der Schritt zum ersten
Mal mit der nächsten Auslieferung.

**Läufe:** Typprüfung und Lint grün; ganzer Einheitslauf 602 Dateien, 9.472 Prüfungen, alle grün (Node
22); `vite build` grün; die drei Abläufe mit `js-yaml` geladen. Keine Datenbankprüfung: weder Migration
noch Function geändert.

## Nicht gebaut, mit Grund

- **Den Rücksprung einmal durchführen.** Liegt bei jemand anderem: es braucht den Zugang zum
  Firebase-Projekt. Schritt für den Eigentümer unten.
- **Ein eigener Auftrag für den Rücksprung** (`workflow_dispatch`). Liegt bei jemand anderem: er wäre
  nur gegen das echte Projekt auszuprobieren, und die Firebase-Dokumentation war hier nicht
  erreichbar. Eine Nottaste, die niemand je gedrückt hat, ist keine; der Knopf in der
  Firebase-Konsole tut dasselbe. Auch der Name des Knopfs in `DEPLOYMENT.md` §8 („Rollback“ im
  Versionsverlauf) ist nicht nachgelesen — beim Durchführen vergleichen.
- **„Rebase and merge“** erkennt der Wächter nicht als eine Lieferung. Fachlich: wo eine Lieferung
  aufhört, steht dann nicht im Verlauf. Folge: Migrationen, die im Zweig nicht der Reihe nach
  entstanden sind, hielten die Auslieferung an. Die letzten fünfzig Merges waren alle gequetscht.
- **Firebase-Dienstkonto getrennt von npm.** Sicherheit, Begründung in `DEPLOYMENT.md` §2: das
  Werkzeug, das den Schlüssel braucht, ist selbst ein npm-Paket.

## Für den Eigentümer (nichts davon hält die Auslieferung auf)

1. Umgebungen auf `main` beschränken, die drei Zugänge dorthin legen, danach die Repository-Secrets
   löschen — Schritte in `docs/DEPLOYMENT.md` §2. **Keine „Required reviewers“.**
2. Den Rücksprung einmal durchführen: in Firebase die vorige Fassung freigeben,
   `node scripts/fassung-live.mjs https://app.senklot.at <Kennung der vorigen Fassung>`, dann die
   neue wieder freigeben und mit ihrer Kennung bestätigen. Dabei die Zeit messen und in §8 eintragen.
3. Im Google-Projekt nachsehen, welche Rollen das Dienstkonto der Auslieferung hat und dass es nicht
   dasselbe ist wie `FCM_DIENSTKONTO`.
4. Auf Wunsch *Settings → General → Pull Requests*: „Allow rebase merging“ ausschalten.

## Vorschlag für den Wortlaut in `CLAUDE.md` (Entscheidung des Auftraggebers, E-B4)

Heute, „Sicherheit und Daten“, zweiter Punkt:

> Geheimnisse (Supabase-Dienstschlüssel u. ä.) nie ins Repository und nie in GitHub-Secrets. Externe
> Zugangsdaten nur als Secrets der Edge Functions.

Das trifft heute nicht zu: neben Zugangstoken und Datenbankpasswort (E-B4) liegt auch das
Firebase-Dienstkonto in GitHub, ohne das keine App ausgeliefert wird. Vorschlag, der alle drei nennt:

> Geheimnisse nie ins Repository. Der Supabase-Dienstschlüssel und externe Zugangsdaten (Mail,
> Sicherung, Push) auch nie in GitHub-Secrets, sondern nur als Secrets der Edge Functions. Einzige
> Ausnahme sind die Zugänge, ohne die nichts ausgeliefert wird: Supabase-Zugangstoken und
> Datenbankpasswort, nur in der GitHub-Umgebung `supabase-produktion`, und das
> Firebase-Dienstkonto, nur in `production`. Grund und Schutz: `docs/DEPLOYMENT.md`, Abschnitt 2.

„Nur in der Umgebung“ stimmt erst nach Schritt 1 oben.

## Texte für den Hauptlauf

**Handbuch:** Am Programm ändert sich nichts; nur der Stempel mit der Zahl der Prüfungen (+36 aus
diesem Paket).

**Stand (`docs/stand-2026-10-03.md`), neuer Abschnitt:**
„Paket 27 der Durchsicht vom 23.11.2026 — Auslieferung (S-9, L-8, L-10, L-15). Das Einspielen ins
Projekt läuft ohne npm und in der eigenen Umgebung `supabase-produktion`; fremde Actions stehen auf
ihrer Commit-Kennung. Nach dem Deploy prüft ein Schritt, ob die neue Fassung live ist. Node 22
überall, `firebase-tools` in genauer Fassung. Ein Wächter hält fest, dass sich keine Migration vor
eine eingespielte schiebt — im Pull Request und vor dem Einspielen. `DEPLOYMENT.md` nennt den
Rücksprung und die gemessenen Zeiten (32 bis 43 Minuten). Offen beim Eigentümer: Zugänge an die
Umgebungen binden, den Rücksprung einmal durchführen; beim Auftraggeber: der Wortlaut der
Geheimnis-Regel (E-B4, jetzt mit dem Firebase-Dienstkonto).“

**Grenzen-Dokument (`docs/grenzen-durchsicht-2026-10-24.md`):**
- *Neu:* „Zugangstoken und Datenbankpasswort von Supabase und das Firebase-Dienstkonto liegen in
  GitHub.“ Grund: liegt beim Betreiber der CI — ohne sie keine Auslieferung, die von selbst läuft.
  Gehärtet, siehe `DEPLOYMENT.md` §2.
- *Neu:* „Das Firebase-Dienstkonto liegt im selben Auftrag wie npm.“ Grund: Sicherheit, nicht zu
  trennen — `firebase-tools` ist selbst ein npm-Paket.
- *Neu:* „Pull Requests mit Migrationen nicht per ‚Rebase and merge‘ zusammenführen.“ Grund:
  fachlich — wo eine Lieferung aufhört, steht dann nicht im Verlauf.
- *Neu:* „Der Rücksprung der App geht nur in der Firebase-Konsole.“ Grund: liegt beim Betreiber
  (Zugang zum Firebase-Projekt).
