/**
 * Liefert die Seite wirklich die Fassung aus, die gerade ausgeliefert wurde?
 * (L-8, Durchsicht 23.11.2026)
 *
 *   node scripts/fassung-live.mjs <Adresse> <erwartete Kennung>
 *
 * WARUM. „Deploy erfolgreich“ sagt, dass Firebase die Dateien angenommen hat —
 * nicht, was unter der Adresse steht. Das war schon einmal zweierlei (siehe
 * Kopf von `vite.config.ts`). `/fassung.txt` legt der Bau genau dafür ab; ihr
 * erstes Wort ist die Commit-Kennung.
 *
 * DIE KENNUNG IST EINE EINGABE, nicht „der Commit dieses Laufs“: nach einem
 * Rücksprung im Versionsverlauf von Firebase steht dort die VORIGE Fassung, und
 * dasselbe Skript bestätigt auch die (docs/DEPLOYMENT.md, Abschnitt 8).
 *
 * MEHRERE VERSUCHE, weil die neue Fassung nicht an jedem Knoten im selben
 * Augenblick ankommt. Ein einzelner Blick machte eine gelungene Auslieferung
 * zum roten Lauf.
 */
const VERSUCHE = 10;
const PAUSE_MS = Number(process.env.FASSUNG_PAUSE_MS ?? 6000);
const FRIST_MS = 10_000;
/** So viele Zeichen des Commits schreibt der Bau in der CI in die Datei. */
const STELLEN = 7;

const [adresse, kennung] = process.argv.slice(2);
if (!adresse || !/^[0-9a-f]{7,40}$/i.test(kennung ?? '')) {
  console.error('Aufruf: node scripts/fassung-live.mjs <Adresse> <Commit-Kennung, mindestens sieben Zeichen>');
  process.exit(2);
}
const erwartet = kennung.slice(0, STELLEN).toLowerCase();

/** Die ausgelieferte Zeile oder der Grund, warum es keine gibt. */
async function nachsehen() {
  const ziel = new URL('/fassung.txt', adresse);
  // Ein eigener Anhang je Versuch: kein Zwischenspeicher auf dem Weg darf antworten.
  ziel.searchParams.set('t', String(Date.now()));
  try {
    const antwort = await fetch(ziel, { cache: 'no-store', signal: AbortSignal.timeout(FRIST_MS) });
    if (!antwort.ok) return { grund: `Antwort ${antwort.status}` };
    const zeile = (await antwort.text()).trim();
    // Fehlt die Datei, liefert das Hosting die Startseite — mit Status 200.
    if (!/^[0-9a-f]{7,40} · /i.test(zeile)) return { grund: 'keine Fassungszeile unter /fassung.txt' };
    return { zeile };
  } catch (fehler) {
    return { grund: `nicht erreichbar (${fehler?.cause?.code ?? fehler?.name ?? fehler})` };
  }
}

let zuletzt = '';
for (let versuch = 1; versuch <= VERSUCHE; versuch += 1) {
  const { zeile, grund } = await nachsehen();
  if (zeile?.slice(0, STELLEN).toLowerCase() === erwartet) {
    console.log(`Live: ${zeile}`);
    process.exit(0);
  }
  zuletzt = zeile ?? grund;
  console.log(`Versuch ${versuch}/${VERSUCHE}: ${zuletzt}, erwartet ${erwartet}`);
  if (versuch < VERSUCHE) await new Promise((weiter) => setTimeout(weiter, PAUSE_MS));
}
console.error(
  `::error::Unter der Adresse steht nicht die erwartete Fassung ${erwartet}, sondern: ${zuletzt}. ` +
    'Was zu tun ist, steht in docs/DEPLOYMENT.md, Abschnitt 8, „Wenn etwas schiefgeht“.',
);
process.exit(1);
