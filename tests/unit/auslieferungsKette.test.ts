/**
 * Die Reihenfolge der Auslieferung: erst das Schema, dann die App.
 *
 * ZWEIMAL FALSCH, UND BEIDE MALE SAH MAN ES DER DATEI NICHT AN.
 *
 * 1. Bis zum 20.09.2026 starteten Migrationen und App gemeinsam auf
 *    `push: main`. Die App war nach drei Minuten draussen, das Schema nach
 *    sieben — vier Minuten neue Oberfläche gegen alte Datenbank.
 * 2. Danach hing die App per `workflow_run` hinter den Migrationen. Beim
 *    ersten echten Merge sprang das nie an: GitHub liest `workflow_run` nur
 *    aus der Fassung auf dem STANDARDBRANCH, und der war nicht `main`.
 *    Schema und Functions gingen live, die App nicht. Kein Pull Request kann
 *    das zeigen, weil er `workflow_run` gar nicht auslöst.
 *
 * Deshalb steht die Kette hier fest: die Migrationen rufen die Auslieferung
 * als eigenen Auftrag auf, nach dem Einspielen, aus demselben Commit.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ORDNER = resolve(process.cwd(), '.github/workflows');
const lies = (datei: string) => readFileSync(resolve(ORDNER, datei), 'utf8');

/** Der `on:`-Block ohne Kommentare — nur die Auslöser, die wirklich gelten. */
function ausloeser(inhalt: string): string {
  const von = inhalt.search(/^on:\s*$/m);
  expect(von, 'Kein `on:`-Block gefunden').toBeGreaterThanOrEqual(0);
  const rest = inhalt.slice(von + 3);
  const bis = rest.search(/^\S/m);
  return rest
    .slice(0, bis < 0 ? undefined : bis)
    .split('\n')
    .filter((z) => !z.trim().startsWith('#'))
    .join('\n');
}

/** Ein Auftrag der Migrationen, von seinem Namen bis zum nächsten. */
function auftrag(inhalt: string, name: string): string {
  const von = inhalt.search(new RegExp(`^  ${name}:\\s*$`, 'm'));
  expect(von, `Auftrag \`${name}\` fehlt`).toBeGreaterThanOrEqual(0);
  const rest = inhalt.slice(von + name.length + 3);
  const bis = rest.search(/^ {2}[a-z_-]+:\s*$/m);
  return rest.slice(0, bis < 0 ? undefined : bis);
}

/** Die Schritte eines Auftrags, jeder von `- ` bis zum nächsten, ohne Kommentare. */
function schritte(auftragstext: string): string[] {
  const ohneKommentare = auftragstext.split('\n').filter((z) => !z.trim().startsWith('#')).join('\n');
  return ohneKommentare.split(/^ {6}(?=- )/m).slice(1);
}

describe('Die Auslieferung', () => {
  it('startet die App nicht selbst auf einem Push', () => {
    // Sonst liefen App und Schema wieder nebeneinander los.
    expect(ausloeser(lies('deploy.yml'))).not.toMatch(/^\s+push:/m);
  });

  it('hängt nicht an `workflow_run`, das nur der Standardbranch kennt', () => {
    expect(ausloeser(lies('deploy.yml'))).not.toMatch(/workflow_run/);
  });

  it('lässt sich aus den Migrationen aufrufen', () => {
    expect(ausloeser(lies('deploy.yml'))).toMatch(/^\s+workflow_call:/m);
  });

  it('ruft die App erst nach dem Einspielen auf, mit den Geheimnissen', () => {
    const app = auftrag(lies('supabase-migrationen.yml'), 'app');
    expect(app).toMatch(/^\s+uses: \.\/\.github\/workflows\/deploy\.yml\s*$/m);
    expect(app).toMatch(/^\s+needs: einspielen\s*$/m);
    // Ohne sie baut der Aufruf eine App ohne Supabase-Zugang, und der Deploy
    // hat keinen Firebase-Schlüssel.
    expect(app).toMatch(/^\s+secrets: inherit\s*$/m);
  });

  it('liefert nur auf main aus, nie aus einem Pull Request', () => {
    const bedingung = /^\s+if: github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'\s*$/m;
    expect(auftrag(lies('supabase-migrationen.yml'), 'app')).toMatch(bedingung);
    expect(auftrag(lies('deploy.yml'), 'deploy')).toMatch(bedingung);
  });

  /*
    JEDER PULL REQUEST WIRD GEBAUT, BEVOR ER NACH MAIN DARF (L-9, Durchsicht
    23.11.2026). Der Bau ist mehr als ein Typlauf: an ihm hängen der
    Leistungswächter, die Prüfung der eingebetteten Skripte und die der
    Start-Bausteine. Gebaut wurde aber nur im Auftrag `deploy` — also erst auf
    main, nachdem die Migrationen schon eingespielt waren. Ein Pull Request,
    der nur `tailwind.config.js` ändert, war grün und brach danach die
    Auslieferung ab. Auf main baut der Auftrag `deploy` selbst (mit den
    Geheimnissen); deshalb hier nur bei Pull Requests, sonst baut main doppelt.
  */
  it('baut im Prüfauftrag jeden Pull Request, aber nicht noch einmal auf main', () => {
    const test = auftrag(lies('deploy.yml'), 'test');
    const schritt = test.match(/- name: Bauen[^\n]*\n(?:\s{8}.*\n?)+/);
    expect(schritt, 'Im Auftrag `test` fehlt der Schritt „Bauen“').not.toBeNull();
    expect(schritt![0]).toMatch(/^\s+if: github\.event_name == 'pull_request'\s*$/m);
    expect(schritt![0]).toMatch(/^\s+run: npx vite build --config vite\.config\.ts\s*$/m);
  });

  /*
    „DEPLOY ERFOLGREICH“ HEISST NICHT „LIVE“ (L-8, Durchsicht 23.11.2026). Bis
    hier endete der Auftrag mit der Meldung von Firebase; ob unter der Adresse
    die neue Fassung steht, sah nur, wer von Hand nachsah.
  */
  it('sieht nach dem Deploy nach, ob die neue Fassung live ist', () => {
    const namen = schritte(auftrag(lies('deploy.yml'), 'deploy'));
    const nachsehen = namen.findIndex((s) => s.startsWith('- name: Ist die neue Fassung live?'));
    expect(nachsehen, 'Der Schritt fehlt').toBeGreaterThan(namen.findIndex((s) => /^- name: Deploy\n/.test(s)));
    const schritt = namen[nachsehen];
    expect(schritt).toMatch(/run: node scripts\/fassung-live\.mjs "https:\/\/\$\{PROJECT_ID\}\.web\.app" "\$STAND"/);
    // Der ausgelieferte Commit, nicht irgendeiner.
    expect(schritt).toMatch(/STAND: \$\{\{ github\.sha \}\}/);
    expect(schritt).not.toMatch(/continue-on-error|^\s+if:/m);
  });

  // Bis zum 23.12.2026 baute die Auslieferung mit Node 20, geprüft wurde mit
  // 22 (L-10). Was sich dazwischen unterscheidet, zeigte sich erst auf main.
  it('nennt überall dieselbe Node-Fassung', () => {
    const fassungen = readdirSync(ORDNER).map((datei) => {
      const inhalt = lies(datei);
      const nennungen = [...inhalt.matchAll(/^\s+node-version: (.*)$/gm)].map((t) => t[1]);
      // Nur über die eine Angabe oben, sonst zählt sie nicht.
      expect(nennungen.filter((n) => n !== '${{ env.NODE_VERSION }}'), datei).toEqual([]);
      return [datei, inhalt.match(/^ {2}NODE_VERSION: '(\d+)'$/m)?.[1]];
    });
    const nvmrc = readFileSync(resolve(process.cwd(), '.nvmrc'), 'utf8').trim();
    expect(fassungen.filter(([, f]) => f !== nvmrc)).toEqual([]);
    const paket = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'));
    expect(paket.engines?.node).toBe(`>=${nvmrc}`);
  });

  it('ruft jedes Werkzeug in genau einer Fassung', () => {
    const alle = readdirSync(ORDNER).map(lies).join('\n');
    const geholt = [...alle.matchAll(/npx --yes (\S+)/g)].map((t) => t[1]);
    expect(geholt).toHaveLength(1);
    expect(geholt[0]).toMatch(/^firebase-tools@\d+\.\d+\.\d+$/);
    const cli = [...alle.matchAll(/uses: supabase\/setup-cli@[^\n]*\n\s+with:\n\s+version: (\S+)/g)].map((t) => t[1]);
    expect(cli.length).toBe([...alle.matchAll(/uses: supabase\/setup-cli@/g)].length);
    expect(new Set(cli).size).toBe(1);
    expect(cli[0]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  /*
    IM PROJEKT DIESELBE REIHENFOLGE WIE IN DER PRÜFUNG (L-15). Was das Skript
    kann, prüft `migrationenReihenfolge.test.ts`; hier steht, dass es an
    beiden Stellen auch läuft — und mit dem Verlauf, den es braucht.
  */
  it('prüft die Reihenfolge der Migrationen im Pull Request und vor dem Einspielen', () => {
    const datei = lies('supabase-migrationen.yml');
    const mitVerlauf = /uses: actions\/checkout@[^\n]*\n\s+with:\n\s+fetch-depth: 0\n\s+filter: blob:none\n/;

    const pruefen = auftrag(datei, 'pruefen');
    expect(pruefen).toMatch(mitVerlauf);
    const imPr = schritte(pruefen).find((s) => s.includes('migrationen-reihenfolge.mjs'));
    expect(imPr, 'Im Pull Request fehlt der Wächter').toBeDefined();
    expect(imPr).toMatch(/^\s+if: github\.event_name == 'pull_request'$/m);
    expect(imPr).toMatch(/^\s+ZIEL: \$\{\{ github\.base_ref \}\}$/m);
    expect(imPr).toMatch(/run: node scripts\/migrationen-reihenfolge\.mjs --gegen "origin\/\$ZIEL"/);

    const einspielen = auftrag(datei, 'einspielen');
    expect(einspielen).toMatch(mitVerlauf);
    const folge = schritte(einspielen);
    const waechter = folge.findIndex((s) => s.includes('run: node scripts/migrationen-reihenfolge.mjs --verlauf'));
    expect(waechter, 'Vor dem Einspielen fehlt der Wächter').toBeGreaterThanOrEqual(0);
    expect(waechter).toBeLessThan(folge.findIndex((s) => s.includes('supabase db push')));
    expect(folge[waechter]).not.toMatch(/continue-on-error|^\s+if:/m);
  });

  it('spielt weiter in derselben Folge ein und lässt nichts liegen', () => {
    const datei = lies('supabase-migrationen.yml');
    const einspielen = auftrag(datei, 'einspielen');
    expect(einspielen).toMatch(/^\s+needs: pruefen\s*$/m);
    const stellen = [
      /run: supabase link /,
      /run: supabase db diff --linked/,
      // Ohne `--include-all` bliebe nach einem übersprungenen Lauf etwas liegen.
      /run: supabase db push --include-all/,
      // Die Functions brauchen die Kopie aus `shared/`, sonst gehen sie ohne hinaus.
      /run: (?:npm run gemeinsames|node scripts\/edge-shared-uebernehmen\.mjs)/,
      /run: supabase functions deploy /,
    ].map((befehl) => einspielen.search(befehl));
    expect(stellen.every((s) => s >= 0)).toBe(true);
    expect(stellen).toEqual([...stellen].sort((a, b) => a - b));
    // Kein Pfadfilter auf main: die App geht nur über diesen Ablauf live.
    expect(ausloeser(datei)).toMatch(/^ {2}push:\n {4}branches: \[main\]\n {2}pull_request:/m);
  });
});
