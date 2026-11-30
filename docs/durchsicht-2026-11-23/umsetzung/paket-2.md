# Paket 2 — Bau bei jedem PR, ehrliches Leistungsbudget: Umsetzung

## Gebaut
- **L-9:** `deploy.yml`, Auftrag `test`: Schritt „Bauen (Pull Request)“ mit
  `if: github.event_name == 'pull_request'` und `npx vite build --config vite.config.ts`. Damit
  laufen Leistungswächter, Skript-Hashes und Start-Bausteine vor dem Merge. Auf main baut weiter nur
  `deploy`, mit den Geheimnissen.
- **L-4, Schritt 1:** `_warum` in `leistungsbudget.json` auf die am 29.11.2026 gemessenen Werte
  (274,9 KB vor dem ersten Bild, 254 Bausteine, größter Baustein 97,6 KB, schwerste Ansicht 131,0 KB
  in 63 Dateien, meiste Dateien je Ansicht 69); die Grenzen sind nicht angehoben. Die Luft ist knapp
  — das steht jetzt dort.

## Prüfungen
- `tests/unit/auslieferungsKette.test.ts` „baut im Prüfauftrag jeden Pull Request, aber nicht noch
  einmal auf main“ — **Gegenprobe:** ohne den Schritt rot (gesehen), mit ihm grün.
- Bleibt gleich: `leistungswaechter.test.ts` (14), die übrigen Fälle der Auslieferungskette.

## Nachzug
- **Stand:** Abschnitt „Bau bei jedem Pull Request (L-9), Leistungsbudget (L-4)“.
- **Handbuch:** nichts (keine Bedienung).
