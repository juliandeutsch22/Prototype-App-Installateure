/**
 * `scripts/migrationen-reihenfolge.mjs` — im Projekt dieselbe Reihenfolge wie
 * in der Prüfung (L-15, Durchsicht 23.11.2026).
 *
 * Die Fälle laufen in Wegwerf-Repositorys mit echten Merges: ob ein
 * gequetschter Merge, ein Merge-Commit oder ein abgeschnittener Verlauf das
 * Skript täuscht, entscheidet Git und kein nachgebautes Protokoll.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SKRIPT = 'scripts/migrationen-reihenfolge.mjs';
const QUELLE = resolve(process.cwd(), SKRIPT);

// Jeder Fall startet Dutzende Git-Prozesse; neben dem ganzen Lauf dauert das länger als allein.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** Die 27 Migrationen aus Pull Request 472, in der Folge, in der sie kämen, wenn jedes Paket für sich fertig wird. */
const SIEBENUNDZWANZIG = [
  '20261130060000', '20261130060100', '20261130060200', '20261130060300', '20261130060400',
  '20261130060500', '20261130060600', '20261130060700', '20261130000000', '20261130010000',
  '20261130011000', '20261130012000', '20261130013000', '20261130014000', '20261130080000',
  '20261130015000', '20261130030000', '20261130031000', '20261130040000', '20261130050000',
  '20261130051000', '20261130052000', '20261130053000', '20261130054000', '20261130055000',
  '20261130075000', '20261130070000',
];

let wurzel = '';
let umgebung: NodeJS.ProcessEnv = {};

function git(...argumente: string[]): string {
  return execFileSync('git', argumente, { cwd: wurzel, env: umgebung, encoding: 'utf8', stdio: 'pipe' });
}

function schreibe(...fassungen: string[]) {
  mkdirSync(join(wurzel, 'supabase/migrations'), { recursive: true });
  for (const f of fassungen) writeFileSync(join(wurzel, `supabase/migrations/${f}_probe.sql`), `-- ${f}\n`);
}

function commit(nachricht: string) {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', nachricht);
}

function commitMit(...fassungen: string[]) {
  schreibe(...fassungen);
  commit(`Migrationen ${fassungen.join(', ')}`);
}

function waechterDazu() {
  mkdirSync(join(wurzel, 'scripts'), { recursive: true });
  copyFileSync(QUELLE, join(wurzel, SKRIPT));
}

/** So führt GitHub zusammen: „Squash and merge“ oder „Create a merge commit“. */
type Art = 'gequetscht' | 'Merge-Commit';
const ARTEN: Art[] = ['gequetscht', 'Merge-Commit'];
function zusammenfuehren(zweig: string, art: Art) {
  git('checkout', '-q', 'main');
  if (art === 'gequetscht') {
    git('merge', '-q', '--squash', zweig);
    commit(`${zweig} (#1)`);
  } else {
    git('merge', '-q', '--no-ff', '-m', `Merge pull request #1 from ${zweig}`, zweig);
  }
}

function waechter(...argumente: string[]): { code: number | null; ausgabe: string } {
  const lauf = spawnSync(process.execPath, [SKRIPT, ...argumente], { cwd: wurzel, env: umgebung, encoding: 'utf8' });
  return { code: lauf.status, ausgabe: lauf.stdout + lauf.stderr };
}

/** Der Lauf im Pull Request: ausgecheckt ist der Probe-Merge mit der Spitze des Ziels. */
function imPullRequest(zweig: string) {
  git('checkout', '-q', '-B', 'probe-merge', 'main');
  git('merge', '-q', '--no-ff', '-m', 'Probe', zweig);
  const ergebnis = waechter('--gegen', 'main');
  git('checkout', '-q', 'main');
  return ergebnis;
}

beforeEach(() => {
  wurzel = mkdtempSync(join(tmpdir(), 'reihenfolge-'));
  // Die Einstellungen der Maschine (Signieren, Hooks) gehören nicht in die Probe.
  umgebung = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const name of Object.keys(umgebung)) {
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|CONFIG_(COUNT|PARAMETERS|KEY_|VALUE_))/.test(name)) delete umgebung[name];
  }
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Probe');
  git('config', 'user.email', 'probe@example.invalid');
  // Ein Bestand, in dem selbst einmal eine zu früh kam: das ist eingespielt.
  commitMit('20261101000000', '20261118033000');
  commitMit('20261110000000');
});

afterEach(() => rmSync(wurzel, { recursive: true, force: true }));

/** Der Wächter ist schon da. */
function mitWaechter() {
  waechterDazu();
  commit('Wächter');
}

describe('Im Pull Request (--gegen)', () => {
  it('lässt 27 Migrationen auf einmal durch, in welcher Folge sie auch entstanden sind', () => {
    git('checkout', '-q', '-b', 'stufe-a');
    for (const f of SIEBENUNDZWANZIG) commitMit(f);
    waechterDazu();
    commit('Paket 27');
    const { code, ausgabe } = imPullRequest('stufe-a');
    expect(ausgabe).toContain('in Ordnung (27 neue geprüft)');
    expect(code).toBe(0);
  });

  it('ist rot, wenn sich eine Migration vor die des Zielzweigs schiebt, und nennt beide', () => {
    mitWaechter();
    git('checkout', '-q', '-b', 'alt');
    commitMit('20261117000000', '20261201000000');
    const { code, ausgabe } = imPullRequest('alt');
    expect(code).toBe(1);
    expect(ausgabe).toContain('::error file=supabase/migrations/20261117000000_probe.sql::');
    expect(ausgabe).toContain('steht vor 20261118033000_probe.sql');
    expect(ausgabe).not.toContain('20261201000000_probe.sql');
  });

  it('ist rot, wenn der Zielzweig inzwischen weiter ist', () => {
    mitWaechter();
    git('checkout', '-q', '-b', 'langsam');
    commitMit('20261130000000');
    expect(imPullRequest('langsam').code).toBe(0);
    commitMit('20261201000000');
    expect(imPullRequest('langsam').code).toBe(1);
  });

  it('ist rot bei demselben Zeitstempel wie die höchste des Zielzweigs', () => {
    mitWaechter();
    git('checkout', '-q', '-b', 'gleich');
    writeFileSync(join(wurzel, 'supabase/migrations/20261118033000_andere.sql'), '');
    commit('Gleicher Zeitstempel');
    expect(imPullRequest('gleich').code).toBe(1);
  });

  it('bleibt grün ohne neue Migration, auch wenn sich eine alte im Text ändert', () => {
    mitWaechter();
    git('checkout', '-q', '-b', 'text');
    writeFileSync(join(wurzel, 'supabase/migrations/20261101000000_probe.sql'), '-- Kommentar berichtigt\n');
    commit('Kommentar');
    const { code, ausgabe } = imPullRequest('text');
    expect(ausgabe).toContain('(0 neue geprüft)');
    expect(code).toBe(0);
  });

  it('meldet einen abgeschnittenen Verlauf, statt nichts zu finden', () => {
    mitWaechter();
    const flach = mkdtempSync(join(tmpdir(), 'flach-'));
    try {
      git('clone', '-q', '--depth=1', `file://${wurzel}`, flach);
      for (const art of [['--gegen', 'origin/main'], ['--verlauf']]) {
        const lauf = spawnSync(process.execPath, [SKRIPT, ...art], { cwd: flach, env: umgebung, encoding: 'utf8' });
        expect(lauf.status).toBe(2);
        expect(lauf.stderr).toContain('fetch-depth: 0');
      }
    } finally {
      rmSync(flach, { recursive: true, force: true });
    }
  });
});

describe('Auf main vor dem Einspielen (--verlauf)', () => {
  describe.each(ARTEN)('%s', (art) => {
    it('der erste Lauf nach dem eigenen Merge, mit 27 Migrationen darin, ist grün', () => {
      git('checkout', '-q', '-b', 'stufe-a');
      for (const f of SIEBENUNDZWANZIG.slice(0, 20)) commitMit(f);
      waechterDazu();
      commit('Paket 27');
      // Auch nach dem Wächter kommen im selben Zweig noch welche, nicht der Reihe nach.
      for (const f of SIEBENUNDZWANZIG.slice(20)) commitMit(f);
      zusammenfuehren('stufe-a', art);
      const { code, ausgabe } = waechter('--verlauf');
      expect(ausgabe).toContain('in Ordnung (27 neue geprüft)');
      expect(code).toBe(0);
    });

    it('schon der Merge, der den Wächter bringt, wird geprüft', () => {
      git('checkout', '-q', '-b', 'stufe-a');
      waechterDazu();
      commitMit('20261117000000');
      zusammenfuehren('stufe-a', art);
      expect(waechter('--verlauf').code).toBe(1);
    });

    it('zwei grüne Pull Requests in der falschen Folge: rot, und zwar bis zum Umbenennen', () => {
      mitWaechter();
      git('branch', 'erster');
      git('branch', 'zweiter');
      git('checkout', '-q', 'erster');
      commitMit('20261201000000');
      git('checkout', '-q', 'zweiter');
      commitMit('20261202000000');
      expect(imPullRequest('erster').code).toBe(0);
      expect(imPullRequest('zweiter').code).toBe(0);

      zusammenfuehren('zweiter', art);
      expect(waechter('--verlauf').code).toBe(0);
      zusammenfuehren('erster', art);
      const { code, ausgabe } = waechter('--verlauf');
      expect(code).toBe(1);
      expect(ausgabe).toContain('20261201000000_probe.sql steht vor 20261202000000_probe.sql');

      // Der nächste Push ändert daran nichts — sonst ginge sie mit ihm hinaus.
      commit('Etwas anderes');
      expect(waechter('--verlauf').code).toBe(1);

      git('checkout', '-q', '-b', 'umbenannt');
      git('mv', 'supabase/migrations/20261201000000_probe.sql', 'supabase/migrations/20261203000000_probe.sql');
      commit('Umbenannt');
      expect(imPullRequest('umbenannt').code).toBe(0);
      zusammenfuehren('umbenannt', art);
      expect(waechter('--verlauf').code).toBe(0);
    });

    it('zurückgenommen und wiedergebracht ist nicht neu', () => {
      mitWaechter();
      commitMit('20261201000000');
      commitMit('20261202000000');
      git('revert', '--no-edit', 'HEAD~1');
      git('checkout', '-q', '-b', 'wieder-da');
      git('revert', '--no-edit', 'HEAD');
      expect(imPullRequest('wieder-da').code).toBe(0);
      zusammenfuehren('wieder-da', art);
      expect(waechter('--verlauf').code).toBe(0);
    });
  });

  it('was vor dem Wächter kam, bleibt unbeanstandet', () => {
    mitWaechter();
    const { code, ausgabe } = waechter('--verlauf');
    expect(ausgabe).toContain('(0 neue geprüft)');
    expect(code).toBe(0);
  });

  /*
    DIE BENANNTE GRENZE: „Rebase and merge“ legt jeden Commit des Zweigs
    einzeln auf main. Dass sie zusammen eingespielt werden, steht nicht im
    Verlauf — der Wächter hält sie für nacheinander gekommen. Festgehalten,
    damit es niemand für einen Fehler im Projekt hält (DEPLOYMENT.md, 8).
  */
  it('nach „Rebase and merge“ zählt jeder Commit für sich', () => {
    mitWaechter();
    commitMit('20261130060000');
    commitMit('20261130000000');
    expect(waechter('--verlauf').code).toBe(1);
  });

  it('ein falscher Aufruf ist rot', () => {
    mitWaechter();
    expect(waechter().code).toBe(2);
    expect(waechter('--gegen').code).toBe(2);
  });
});
