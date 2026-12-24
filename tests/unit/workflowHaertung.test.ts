/**
 * Was in den Aufträgen mit Zugangsdaten laufen darf (S-9, Durchsicht
 * 23.11.2026).
 *
 * In `einspielen` liegen Zugangstoken und Datenbankpasswort des Projekts. Bis
 * zum 23.12.2026 lief dort `npm ci` — mit den Installationsskripten aller
 * Abhängigkeiten —, bevor `supabase` mit dem Token aufgerufen wurde, und die
 * Actions kamen über Marken, die ihr Eigentümer verschieben kann. Beides hätte
 * fremden Code an die stärksten Zugangsdaten gelassen, ohne dass sich in
 * diesem Repository eine Zeile ändert.
 *
 * Gelesen wird jede Datei im Ordner: auch ein neuer Ablauf fällt darunter.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ORDNER = resolve(process.cwd(), '.github/workflows');
const DATEIEN = readdirSync(ORDNER).filter((d) => /\.ya?ml$/.test(d));

/** Ohne Kommentarzeilen: eine Erklärung ist kein Aufruf. */
const zeilen = (datei: string) =>
  readFileSync(resolve(ORDNER, datei), 'utf8').split('\n').filter((z) => !z.trim().startsWith('#'));

interface Auftrag {
  wo: string;
  text: string;
}

const AUFTRAEGE: Auftrag[] = DATEIEN.flatMap((datei) => {
  const alle = zeilen(datei);
  const rest = alle.slice(alle.indexOf('jobs:') + 1);
  const ergebnis: Auftrag[] = [];
  for (const zeile of rest) {
    const name = zeile.match(/^ {2}([\w-]+):\s*$/)?.[1];
    if (name) ergebnis.push({ wo: `${datei} › ${name}`, text: '' });
    else if (ergebnis.length > 0) ergebnis[ergebnis.length - 1].text += `${zeile}\n`;
  }
  return ergebnis;
});

const umgebung = (a: Auftrag) => a.text.match(/^ {4}environment: (\S+)$/m)?.[1];
const geheimnisse = (a: Auftrag) => [...a.text.matchAll(/secrets\.(\w+)/g)].map((t) => t[1]);
/** Alles, was Pakete holt oder ihre Skripte startet. */
const npm = (a: Auftrag) => a.text.match(/\b(?:npm|npx|yarn|pnpm)\b(?! ?:)[^\n]*/g) ?? [];

/** Damit kommt man an alle Daten des Projekts. */
const DATENBANK = /^SUPABASE_(ACCESS_TOKEN|DB_PASSWORD)$/;

describe('Die Abläufe mit Zugangsdaten', () => {
  it('werden überhaupt gefunden', () => {
    // Fände das Zerlegen nichts, wären alle Fälle unten grün.
    expect(AUFTRAEGE.map((a) => a.wo)).toEqual(
      expect.arrayContaining(['supabase-migrationen.yml › einspielen', 'deploy.yml › deploy', 'durchklick.yml › links']),
    );
    expect(AUFTRAEGE.filter((a) => geheimnisse(a).some((g) => DATENBANK.test(g))).map((a) => a.wo)).toEqual([
      'supabase-migrationen.yml › einspielen',
    ]);
  });

  it('binden fremde Actions nur mit Commit-Kennung ein, die Marke daneben', () => {
    const lose: string[] = [];
    const kennungen = new Map<string, Set<string>>();
    for (const datei of DATEIEN) {
      for (const zeile of zeilen(datei)) {
        const quelle = zeile.match(/^\s*(?:- )?uses: (.*)$/)?.[1];
        // Eine Datei aus demselben Commit kann niemand von außen verschieben.
        if (!quelle || quelle.startsWith('./')) continue;
        const genau = quelle.match(/^([\w./-]+)@([0-9a-f]{40}) # v\d+\.\d+\.\d+$/);
        if (!genau) lose.push(`${datei}: ${quelle}`);
        else kennungen.set(genau[1], (kennungen.get(genau[1]) ?? new Set()).add(quelle));
      }
    }
    expect(lose, 'Kennung mit `git ls-remote --tags` lesen und als `@<40 Stellen> # v1.2.3` eintragen').toEqual([]);
    // Beim Erneuern bleibt sonst leicht eine Stelle auf der alten Fassung stehen.
    expect([...kennungen].filter(([, k]) => k.size > 1).map(([name]) => name)).toEqual([]);
    expect(kennungen.size).toBeGreaterThan(0);
  });

  it('holen und starten keine Pakete neben dem Zugang zur Datenbank', () => {
    const funde = AUFTRAEGE.filter((a) => geheimnisse(a).some((g) => DATENBANK.test(g))).flatMap((a) =>
      npm(a).map((befehl) => `${a.wo}: ${befehl}`),
    );
    expect(funde).toEqual([]);
  });

  it('nennen eine Umgebung, an die sich ihre Secrets binden lassen', () => {
    const ohne = AUFTRAEGE.filter((a) => geheimnisse(a).length > 0 && !umgebung(a)).map((a) => a.wo);
    expect(ohne).toEqual([]);
  });

  it('teilen die Umgebung der Datenbank mit keinem anderen Auftrag', () => {
    // Läge beides in `production`, sähe der Auftrag `deploy` mit seinem
    // `npm ci` auch das Datenbankpasswort.
    const nach = (name: string) => AUFTRAEGE.filter((a) => umgebung(a) === name).map((a) => a.wo);
    expect(nach('supabase-produktion')).toEqual(['supabase-migrationen.yml › einspielen']);
    expect(nach('production')).toEqual(['deploy.yml › deploy']);
  });

  it('kennen den Dienstschlüssel von Supabase nicht', () => {
    const alle = DATEIEN.map((d) => zeilen(d).join('\n')).join('\n');
    expect(alle).not.toMatch(/service_role|SERVICE_ROLE|SUPABASE_SERVICE/);
  });

  it('lesen vom Repository nur', () => {
    for (const datei of DATEIEN) {
      expect(zeilen(datei).join('\n'), datei).toMatch(/^permissions:\n {2}contents: read\n(?! {2})/m);
    }
    expect(AUFTRAEGE.filter((a) => /^ {4}permissions:/m.test(a.text)).map((a) => a.wo)).toEqual([]);
  });
});
