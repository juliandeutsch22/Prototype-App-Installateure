import { execFileSync } from 'node:child_process';

/**
 * Hält fest, dass Migrationen im Projekt in derselben Reihenfolge landen wie
 * in der Prüfung (L-15, Durchsicht 23.11.2026).
 *
 * WORUM ES GEHT. Eingespielt wird mit `db push --include-all`: auch eine
 * Migration mit kleinerem Zeitstempel als die zuletzt eingespielte wird
 * nachträglich angewandt. Die Prüfung davor baut dagegen von null an, streng
 * nach Zeitstempel. Ändern zwei Zweige dieselbe Funktion und wird der mit dem
 * älteren Zeitstempel später zusammengeführt, gilt im Projekt seine Fassung —
 * und in jeder Prüfung die andere. Rot wird dabei nichts.
 *
 * ZWEI AUFRUFE, WEIL EINER NICHT REICHT.
 *
 *   --gegen <ref>   im Pull Request: gegen die Spitze des Zielzweigs. Sagt es,
 *                   solange das Umbenennen noch nichts kostet.
 *   --verlauf       auf main, vor `db push`: zwei Pull Requests können beide
 *                   grün sein und in der falschen Reihenfolge zusammengeführt
 *                   werden. Das sieht erst der Verlauf von main.
 *
 * WARUM DER VERLAUF UND NICHT NUR DER LETZTE PUSH. Bleibt ein Lauf rot, wäre
 * die zu frühe Migration beim nächsten Push schon „auf main“ und damit
 * unverdächtig — sie ginge dann doch hinaus. Der Verlauf vergisst sie nicht.
 * Umbenannt ist sie erledigt: gemeldet wird nur, was es im heutigen Stand
 * noch gibt.
 *
 * WARUM ERST AB DEM COMMIT, DER DIESES SKRIPT BRINGT. Was davor liegt, ist
 * eingespielt und lässt sich nicht mehr umbenennen; ein Fund dort hielte nur
 * die Auslieferung an. Dieser Commit selbst wird mitgeprüft.
 *
 * GEZÄHLT WIRD JE COMMIT AUF DER HAUPTLINIE (`--first-parent`): ein
 * gequetschter Merge und ein Merge-Commit sind je ein Schritt, egal in welcher
 * Folge die Migrationen im Zweig entstanden sind. „Rebase and merge“ legt
 * dagegen jeden Commit des Zweigs einzeln auf main; wo eine Lieferung aufhört,
 * steht dann nicht mehr im Verlauf (docs/DEPLOYMENT.md, Abschnitt 8).
 */
const ORDNER = 'supabase/migrations/';
const SKRIPT = 'scripts/migrationen-reihenfolge.mjs';

function git(...argumente) {
  return execFileSync('git', argumente, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Die Migrationen eines Standes. Was nicht `<Ziffern>_<Name>.sql` heißt, spielt auch Supabase nicht ein. */
function migrationen(stand) {
  return git('ls-tree', '-z', '--name-only', stand, ORDNER)
    .split('\0')
    .map((pfad) => pfad.slice(ORDNER.length))
    .filter((name) => /^\d+_.*\.sql$/.test(name));
}

/** Als Text verglichen, wie Supabase die Fassungen ordnet. */
const fassung = (name) => name.split('_', 1)[0];

function hoechste(namen) {
  return namen.reduce((bisher, name) => (bisher === '' || fassung(name) > fassung(bisher) ? name : bisher), '');
}

const linie = (...rest) =>
  git('-c', 'core.quotepath=false', 'log', '--first-parent', '-m', '--no-renames', '--diff-filter=A', ...rest);

/**
 * Je Migration der Commit der Hauptlinie, mit dem sie ZUM ERSTEN MAL kam.
 *
 * Das erste Mal zählt, weil ein Zurücknehmen (`git revert`) eine schon
 * eingespielte Migration entfernen und ein zweites sie wiederbringen kann. Sie
 * ist dann nicht neu, und Umbenennen wäre der falsche Rat: sie liefe zweimal.
 */
function erstmals(stand) {
  const treffer = new Map();
  let commit = '';
  for (const zeile of linie('--name-only', '--format=commit %H', stand, '--', ORDNER).split('\n')) {
    if (zeile.startsWith('commit ')) commit = zeile.slice(7);
    // Von neu nach alt: der letzte Eintrag bleibt stehen, und das ist der älteste.
    else if (zeile.startsWith(ORDNER)) treffer.set(zeile.slice(ORDNER.length), commit);
  }
  return treffer;
}

function gegenZielzweig(ziel) {
  const letzte = hoechste(migrationen(ziel));
  const bekannt = erstmals(ziel);
  const neu = migrationen('HEAD').filter((name) => !bekannt.has(name));
  return {
    geprueft: neu.length,
    funde: neu.filter((name) => fassung(name) <= fassung(letzte)).map((name) => ({ name, letzte })),
  };
}

function ueberDenVerlauf() {
  const anfang = linie('--format=%H', 'HEAD', '--', SKRIPT).trim().split('\n').pop();
  if (!anfang) throw new Error(`${SKRIPT} steht nicht im Verlauf von HEAD.`);

  // Hauptlinie von heute bis einschließlich `anfang`, je Commit mit dem Stand davor.
  const davor = new Map();
  for (const zeile of git('rev-list', '--first-parent', '--parents', 'HEAD').trim().split('\n')) {
    const [commit, eltern] = zeile.split(' ');
    davor.set(commit, eltern);
    if (commit === anfang) break;
  }

  const kam = erstmals('HEAD');
  const hoechsteDavor = new Map();
  const funde = [];
  let geprueft = 0;
  for (const name of migrationen('HEAD')) {
    const commit = kam.get(name);
    const eltern = davor.get(commit);
    // Vor dem Wächter gekommen — oder mit dem allerersten Commit überhaupt.
    if (!eltern) continue;
    if (!hoechsteDavor.has(eltern)) hoechsteDavor.set(eltern, hoechste(migrationen(eltern)));
    const letzte = hoechsteDavor.get(eltern);
    geprueft += 1;
    if (fassung(name) <= fassung(letzte)) funde.push({ name, letzte, commit: commit.slice(0, 7) });
  }
  return { geprueft, funde };
}

const [art, ziel] = process.argv.slice(2);
if (!(art === '--gegen' && ziel) && art !== '--verlauf') {
  console.error(`Aufruf: node ${SKRIPT} --gegen <ref> | --verlauf`);
  process.exit(2);
}

// Mit abgeschnittenem Verlauf sähe der Anfang der Geschichte wie der Anfang des
// Wächters aus — er fände nichts und meldete grün.
if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
  console.error('::error::Der Verlauf ist abgeschnitten. Der Auftrag braucht `fetch-depth: 0` beim Auschecken.');
  process.exit(2);
}

const { geprueft, funde } = art === '--gegen' ? gegenZielzweig(ziel) : ueberDenVerlauf();
if (funde.length > 0) {
  for (const { name, letzte, commit } of funde) {
    console.error(
      `::error file=${ORDNER}${name}::${name} steht vor ${letzte}, die schon auf dem Zielzweig war` +
        `${commit ? ` (gekommen mit ${commit})` : ''}.`,
    );
  }
  console.error(
    '\nIm Projekt liefe sie NACH der höheren, in jeder Prüfung davor. Bitte in einem Pull Request\n' +
      `umbenennen: ein Zeitstempel über ${fassung(hoechste(migrationen(art === '--gegen' ? ziel : 'HEAD')))}. Eingespielt ist sie noch\n` +
      'nicht — dieser Wächter steht vor dem Einspielen.',
  );
  process.exit(1);
}
console.log(`Reihenfolge der Migrationen in Ordnung (${geprueft} neue geprüft).`);
