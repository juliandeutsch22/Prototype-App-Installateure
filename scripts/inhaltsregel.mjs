/**
 * Die Inhaltsregel auf die eigene Datenbank einengen (S-11, Durchsicht
 * 23.11.2026).
 *
 *   node scripts/inhaltsregel.mjs schreiben <Datei>     (braucht VITE_SUPABASE_URL)
 *   node scripts/inhaltsregel.mjs pruefen <Datei> <Adresse der App>
 *
 * WARUM. `firebase.json` erlaubt `https://*.supabase.co` — jedes Projekt bei
 * Supabase, auch eines, das sich ein Angreifer anlegt. Ein eingeschleustes
 * Skript hätte dort einen erlaubten Ablageort für fremde Daten. Die Adresse
 * des eigenen Projekts ist kein Geheimnis (sie steht im JavaScript), aber sie
 * steht nicht im Repository: sie kommt beim Bau aus der Umgebung.
 *
 * `firebase.json` BLEIBT DIE VORLAGE, die ausgelieferte Fassung entsteht
 * daraus. Dieselbe Funktion nimmt `vite preview` — der Rundgang in
 * `tests/csp` läuft damit unter der eingeengten Regel, nicht unter der weiten.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PLATZHALTER = /\b(https|wss):\/\/\*\.supabase\.co(?=[\s;]|$)/g;

/** Eine Regel mit der eigenen Datenbank statt aller Projekte. Ohne Adresse bleibt sie, wie sie ist. */
export function regelEinengen(regel, datenbank) {
  let herkunft;
  try {
    herkunft = new URL(datenbank ?? '').origin;
  } catch {
    return regel;
  }
  return regel.replace(PLATZHALTER, (_, art) => (art === 'wss' ? herkunft.replace(/^http/, 'ws') : herkunft));
}

/** Dieselbe Konfiguration, in der nur die Inhaltsregel eingeengt ist. */
export function konfigEinengen(konfig, datenbank) {
  const neu = structuredClone(konfig);
  for (const gruppe of neu.hosting.headers ?? []) {
    for (const zeile of gruppe.headers) {
      if (/^content-security-policy/i.test(zeile.key)) zeile.value = regelEinengen(zeile.value, datenbank);
    }
  }
  return neu;
}

const regelAus = (konfig) => konfig.hosting.headers
  ?.find((h) => h.source === '**')?.headers.find((k) => k.key === 'Content-Security-Policy')?.value ?? '';

function abbrechen(text) {
  console.error(`::error::${text}`);
  process.exit(1);
}

function schreiben(datei) {
  const adresse = process.env.VITE_SUPABASE_URL ?? '';
  // Lieber keine Auslieferung als eine mit der falschen Regel: sie sperrte der App die Datenbank.
  if (!/^https:\/\/[a-z0-9.-]+\/?$/i.test(adresse.trim())) abbrechen('VITE_SUPABASE_URL ist keine https-Adresse ohne Pfad.');
  const vorlage = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url), 'utf8'));
  const fertig = konfigEinengen(vorlage, adresse.trim());
  const regel = regelAus(fertig);
  if (!regel.includes(new URL(adresse.trim()).origin) || regel.includes('*.supabase.co')) {
    abbrechen('Die Inhaltsregel in firebase.json hat keine Stelle für die Datenbank, oder eine blieb offen.');
  }
  writeFileSync(datei, `${JSON.stringify(fertig, null, 2)}\n`);
  console.log(`Inhaltsregel auf die eigene Datenbank eingeengt: ${datei}`);
}

/** Steht unter der Adresse wirklich die Regel aus der erzeugten Datei? */
async function pruefen(datei, adresse) {
  const erwartet = regelAus(JSON.parse(readFileSync(datei, 'utf8')));
  const ziel = new URL('/', adresse);
  let gesehen = '';
  for (let versuch = 1; versuch <= 10; versuch += 1) {
    ziel.searchParams.set('t', String(Date.now()));
    try {
      const antwort = await fetch(ziel, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      gesehen = antwort.headers.get('content-security-policy') ?? 'keine Inhaltsregel';
      await antwort.body?.cancel();
    } catch (fehler) {
      gesehen = `nicht erreichbar (${fehler?.cause?.code ?? fehler?.name ?? fehler})`;
    }
    if (erwartet && gesehen === erwartet) {
      console.log('Live: die Inhaltsregel nennt nur die eigene Datenbank.');
      return;
    }
    if (versuch < 10) await new Promise((weiter) => setTimeout(weiter, Number(process.env.FASSUNG_PAUSE_MS ?? 6000)));
  }
  abbrechen('Die ausgelieferte Inhaltsregel ist nicht die erzeugte — siehe docs/DEPLOYMENT.md, Abschnitt 8.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [was, datei, adresse] = process.argv.slice(2);
  if (was === 'schreiben' && datei) schreiben(datei);
  else if (was === 'pruefen' && datei && adresse) await pruefen(datei, adresse);
  else abbrechen('Aufruf: inhaltsregel.mjs schreiben <Datei> | pruefen <Datei> <Adresse>');
}
