/**
 * Die Sicherheits-Kopfzeilen der Auslieferung (11.10.2026, Plan 17 B).
 *
 * Live setzte Firebase Hosting bisher nur HSTS. Jetzt: kein Raten des
 * Dateityps, keine volle Adresse an fremde Seiten, kein Einbetten in fremde
 * Seiten, keine Geräte, die die App nicht braucht — und eine Inhaltsregel,
 * die zuerst nur meldete und seit dem 27.10.2026 durchgesetzt ist
 * (Testbericht Runde 6, Abschnitt 8 und Hinweis 13).
 *
 * Geprüft wird zweierlei: dass die Kopfzeilen da sind, UND dass die meldende
 * Regel zu dem passt, was die App wirklich lädt (Service Worker, Startseite).
 * Eine Regel, die die eigene App meldet, wäre beim Durchsetzen eine weiße
 * Seite.
 *
 * Gegenprobe: gegen `firebase.json` und `vite.config.ts` davor sind die
 * Kopfzeilen und die Erweiterung der Vorschau nicht da (rot).
 */
import { describe, it, expect } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const wurzel = join(__dirname, '../..');
const konfig = JSON.parse(readFileSync(join(wurzel, 'firebase.json'), 'utf8')) as {
  hosting: { headers: { source: string; headers: { key: string; value: string }[] }[] };
};

// Über einen Pfad in einer Variablen: `vite.config.ts` gehört zum Node-Teil
// des Projekts (tsconfig.node.json), nicht zu dem der App — wie in
// `appStart.test.ts`. Mit Endung, damit eine liegengebliebene `vite.config.js`
// (bis 15.11.2026 legte `tsc -b` sie ab) nicht vorgeht und einen alten Stand prüft.
const configPfad = '../../vite.config.ts';
const vite = (await import(/* @vite-ignore */ configPfad)) as {
  default: { plugins: Plugin[] };
  auslieferungsKopfzeilen: (k: typeof konfig) => Record<string, string>;
  vorschauKopfzeilen: (k: typeof konfig, adresse: string | undefined) => Record<string, string>;
  eingebetteteSkripte: (html: string) => string[];
  skriptHash: (text: string) => string;
  skripteOhneHash: (html: string, k: typeof konfig) => string[];
};
const { auslieferungsKopfzeilen, vorschauKopfzeilen } = vite;
const viteConfig = vite.default;

const kopf = auslieferungsKopfzeilen(konfig);

/** Eine Regel in ihre Anweisungen zerlegt: `{ 'script-src': ["'self'", …] }`. */
function anweisungen(regel: string): Record<string, string[]> {
  return Object.fromEntries(
    regel
      .split(';')
      .map((t) => t.trim().split(/\s+/))
      .filter((t) => t[0])
      .map(([name, ...werte]) => [name, werte]),
  );
}

describe('Auslieferung (firebase.json)', () => {
  it('setzt die Kopfzeilen für jede Adresse', () => {
    expect(kopf['X-Content-Type-Options']).toBe('nosniff');
    expect(kopf['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(kopf['X-Frame-Options']).toBe('DENY');
    expect(kopf['Permissions-Policy']).toBe('camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
  });

  /*
    SEIT 27.10.2026 DURCHGESETZT. Vorher stand die strenge Regel nur als
    `Content-Security-Policy-Report-Only` da: sie meldete, sperrte aber
    nichts. Die Anmeldung liegt im Browser-Speicher — gelänge ein
    eingeschleustes Skript, könnte es sie lesen. Diese Regel ist der Schutz
    dagegen, und eine meldende allein schützt nicht.
  */
  it('setzt die strenge Regel durch — eine meldende daneben gibt es nicht mehr', () => {
    expect(kopf['Content-Security-Policy-Report-Only']).toBeUndefined();
    const r = anweisungen(kopf['Content-Security-Policy']);
    expect(r['default-src']).toEqual(["'self'"]);
    expect(r['object-src']).toEqual(["'none'"]);
    expect(r['base-uri']).toEqual(["'self'"]);
    expect(r['form-action']).toEqual(["'self'"]);
    // Im durchgesetzten Kopf wirkt `frame-ancestors` (im meldenden übergeht der Browser es).
    expect(r['frame-ancestors']).toEqual(["'none'"]);
  });

  /*
    BEWUSST ANGEPASST (L10, Nacharbeit 17.11.2026): ein eingebettetes Skript
    ist erlaubt — genau eines, über seinen Hash (die Darstellung vor dem
    ersten Bild in `index.html`). Weiter kein `'unsafe-inline'`, kein eval,
    keine fremde Quelle außer dem Push-Dienst.
  */
  it('erlaubt kein beliebiges eingebettetes Skript, kein eval und keine fremde Skriptquelle außer dem Push-Dienst', () => {
    const r = anweisungen(kopf['Content-Security-Policy']);
    const html = readFileSync(join(wurzel, 'index.html'), 'utf8');
    expect(r['script-src']).toEqual(["'self'", ...vite.eingebetteteSkripte(html).map(vite.skriptHash), 'https://www.gstatic.com']);
    expect(r['script-src']).not.toContain("'unsafe-inline'");
    expect(r['script-src']).not.toContain("'unsafe-eval'");
  });

  /*
    STILE: NUR ALS ATTRIBUT. Die Oberfläche setzt an einzelnen Stellen
    `style="…"` (React `style={…}`); das braucht `'unsafe-inline'` für
    Attribute. Eingeschleuste `<style>`-Blöcke dagegen sperrt
    `style-src-elem 'self'` in jedem Browser, der die Unterscheidung kennt
    (Chrome, Edge, Firefox, Safari ab 15.4). Ältere fallen auf `style-src`
    zurück und laufen wie bisher — eine leere Seite auf einem alten Tablet
    wäre schlimmer als die Lücke, die dort bleibt.
  */
  it('erlaubt Stile als Attribut, aber keinen eingeschleusten Stilblock', () => {
    const r = anweisungen(kopf['Content-Security-Policy']);
    expect(r['style-src-elem']).toEqual(["'self'"]);
    expect(r['style-src-attr']).toEqual(["'unsafe-inline'"]);
    expect(r['style-src']).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it('die Regel deckt, was der Service Worker nachlädt', () => {
    const sw = readFileSync(join(wurzel, 'public/sw.js'), 'utf8');
    const geladen = [...sw.matchAll(/importScripts\('([^']+)'\)/g)].map((m) => new URL(m[1]).origin);
    expect(geladen.length).toBeGreaterThan(0);
    const erlaubt = anweisungen(kopf['Content-Security-Policy'])['script-src'];
    for (const herkunft of geladen) expect(erlaubt).toContain(herkunft);
  });

  /*
    BEWUSST ANGEPASST (L10, Nacharbeit): vorher „kein eingebettetes Skript“.
    Jetzt trägt jedes eingebettete Skript der Startseite seinen Hash in der
    Regel — sonst sperrte sie es live, und der dunkle Grund vor dem ersten
    Bild fiele still aus. Ein geändertes Skript ohne neuen Hash ist rot.
  */
  it('jedes eingebettete Skript der Startseite ist über seinen Hash erlaubt', () => {
    const html = readFileSync(join(wurzel, 'index.html'), 'utf8');
    expect(vite.eingebetteteSkripte(html)).toHaveLength(1);
    expect(vite.skripteOhneHash(html, konfig)).toEqual([]);
  });

  it('Gegenprobe: ein geändertes Skript ohne neuen Hash fällt auf', () => {
    const html = readFileSync(join(wurzel, 'index.html'), 'utf8').replace("'#0c1c20'", "'#222222'");
    expect(vite.skripteOhneHash(html, konfig)).toHaveLength(1);
  });

  it('die Regeln für den Zwischenspeicher bleiben, wie sie waren', () => {
    expect(konfig.hosting.headers.find((h) => h.source === '**')?.headers[0]).toEqual({
      key: 'Cache-Control',
      value: 'no-cache',
    });
    expect(konfig.hosting.headers.find((h) => h.source === '/assets/**')?.headers).toEqual([
      { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
    ]);
  });
});

/** Was die Auslieferung wirklich an Firebase gibt — über denselben Aufruf wie in `deploy.yml`. */
function erzeugt(adresse: string): typeof konfig {
  const datei = join(mkdtempSync(join(tmpdir(), 'inhaltsregel-')), 'firebase.auslieferung.json');
  execFileSync('node', [join(wurzel, 'scripts/inhaltsregel.mjs'), 'schreiben', datei], {
    env: { ...process.env, VITE_SUPABASE_URL: adresse }, stdio: 'pipe',
  });
  return JSON.parse(readFileSync(datei, 'utf8')) as typeof konfig;
}

describe('Erzeugte Fassung der Auslieferung (S-11)', () => {
  it('nennt nur das eigene Projekt bei Supabase', () => {
    const r = anweisungen(auslieferungsKopfzeilen(erzeugt('https://abc.supabase.co'))['Content-Security-Policy']);
    expect(r['connect-src']).toEqual(["'self'", 'https://abc.supabase.co', 'wss://abc.supabase.co', 'https://*.googleapis.com']);
    expect(r['img-src']).toEqual(["'self'", 'data:', 'blob:', 'https://abc.supabase.co']);
    expect(JSON.stringify(r)).not.toContain('*.supabase.co');
  });

  it('bleibt gleich: alles außer diesen beiden Anweisungen ist die Vorlage', () => {
    const fertig = erzeugt('https://abc.supabase.co');
    const zurueck = JSON.parse(JSON.stringify(fertig).split('://abc.supabase.co').join('://*.supabase.co')) as typeof konfig;
    expect(zurueck).toEqual(konfig);
  });

  it('bricht ab, statt eine Regel ohne Datenbank auszuliefern', () => {
    for (const adresse of ['', 'http://abc.supabase.co', 'https://abc.supabase.co/rest/v1', 'abc']) {
      expect(() => erzeugt(adresse)).toThrow();
    }
  });

  it('die Auslieferung nimmt die erzeugte Datei und prüft sie danach', () => {
    const ablauf = readFileSync(join(wurzel, '.github/workflows/deploy.yml'), 'utf8');
    const stellen = ['inhaltsregel.mjs schreiben firebase.auslieferung.json', '--config firebase.auslieferung.json', 'inhaltsregel.mjs pruefen firebase.auslieferung.json']
      .map((s) => ablauf.indexOf(s));
    expect(stellen.every((n) => n > 0)).toBe(true);
    expect([...stellen].sort((a, b) => a - b)).toEqual(stellen);
  });

  it('erkennt an der Adresse der App, ob die eingeengte Regel dort steht', async () => {
    const datei = join(mkdtempSync(join(tmpdir(), 'inhaltsregel-')), 'f.json');
    const fertig = erzeugt('https://abc.supabase.co');
    writeFileSync(datei, JSON.stringify(fertig));
    let regel = auslieferungsKopfzeilen(fertig)['Content-Security-Policy'];
    const server = createServer((_, res) => { res.setHeader('Content-Security-Policy', regel); res.end('ok'); });
    await new Promise<void>((fertigGestartet) => server.listen(0, '127.0.0.1', fertigGestartet));
    const adresse = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const pruefen = () => new Promise<number>((ende) => {
      execFile('node', [join(wurzel, 'scripts/inhaltsregel.mjs'), 'pruefen', datei, adresse],
        { env: { ...process.env, FASSUNG_PAUSE_MS: '5', NO_PROXY: '127.0.0.1' } }, (fehler) => ende(fehler ? 1 : 0));
    });
    try {
      expect(await pruefen()).toBe(0);
      regel = kopf['Content-Security-Policy'];
      expect(await pruefen()).toBe(1);
    } finally {
      server.close();
    }
  });
});

describe('Vorschau (vite preview)', () => {
  /*
    BEWUSST ANGEPASST (S-11, Durchsicht 23.11.2026): die ausgelieferte Regel
    entsteht aus `firebase.json` und nennt nur das eigene Projekt. Verglichen
    wird die Vorschau deshalb mit der ERZEUGTEN Fassung.
  */
  it('schickt live dieselben Kopfzeilen, ohne die Zwischenspeicher-Regel', () => {
    const live = auslieferungsKopfzeilen(erzeugt('https://abc.supabase.co'));
    expect(vorschauKopfzeilen(konfig, 'https://abc.supabase.co')).toEqual(live);
    expect(vorschauKopfzeilen(konfig, undefined)).toEqual(kopf);
    expect(live['Cache-Control']).toBeUndefined();
  });

  it('nimmt den lokalen Stapel in die Regel auf — nur dort, wo die App die Datenbank anspricht', () => {
    const r = anweisungen(vorschauKopfzeilen(konfig, 'http://127.0.0.1:54321')['Content-Security-Policy']);
    expect(r['connect-src']).toEqual(["'self'", 'http://127.0.0.1:54321', 'ws://127.0.0.1:54321', 'https://*.googleapis.com']);
    expect(r['img-src']).toEqual(["'self'", 'data:', 'blob:', 'http://127.0.0.1:54321']);
    // Alles andere bleibt wie live.
    expect({ ...r, 'connect-src': [], 'img-src': [] }).toEqual({
      ...anweisungen(kopf['Content-Security-Policy']), 'connect-src': [], 'img-src': [],
    });
  });

  it('der Vorschau-Server setzt sie an jeder Antwort', () => {
    const p = viteConfig.plugins.find((x) => x && (x as Plugin).name === 'vorschau-sicherheit') as Plugin;
    (p.configResolved as (c: { env: Record<string, string | undefined> }) => void)({
      env: { VITE_SUPABASE_URL: 'https://abc.supabase.co' },
    });
    let mitte: ((req: unknown, res: { setHeader: (n: string, w: string) => void }, weiter: () => void) => void) | undefined;
    (p.configurePreviewServer as (s: unknown) => void)({ middlewares: { use: (f: typeof mitte) => (mitte = f) } });
    const gesetzt: Record<string, string> = {};
    let weiter = false;
    mitte!({}, { setHeader: (n, w) => (gesetzt[n] = w) }, () => (weiter = true));
    expect(gesetzt).toEqual(auslieferungsKopfzeilen(erzeugt('https://abc.supabase.co')));
    expect(weiter).toBe(true);
  });
});
