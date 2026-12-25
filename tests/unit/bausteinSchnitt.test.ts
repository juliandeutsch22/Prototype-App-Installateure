import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { FASSUNG, fassungSetzen } from '@/lib/fassung';

/**
 * L7 (Plan 15.11.2026): eine kleine Änderung benennt nicht mehr die halbe
 * App um.
 *
 * Gemessen (je ein Bau vor und nach einer Änderung, Bausteine mit neuem
 * Namen): vorher 182 von 230 (966 KB gzip) — gleich, ob eine Ansicht, die
 * Navigation oder der Datenkern geändert wurde, und schon ohne jede
 * Änderung, weil die Uhrzeit des Baus im gemeinsamen Code stand. Nachher:
 * eine Ansicht 2 (17 KB), die Daten der Rechnungen 1 (7 KB); Hülle und
 * Datenkern 176 (772 KB) — wer sie ändert, ändert, was fast jede Ansicht
 * einbindet.
 *
 * GEGENPROBE (Erwartung): mit dem alten Schnitt (nur Fremdpakete) sind
 * „Einstieg nur main und App“ und „gemeinsam“ rot; mit `__FASSUNG__` in
 * `lib/fassung.ts` ist „die Uhrzeit des Baus steht nur im Einstieg“ rot.
 */
const configPfad = '../../vite.config.ts';
const vite = (await import(/* @vite-ignore */ configPfad)) as {
  default: { plugins: Plugin[] };
  bausteinSchnitt: (id: string, meta?: { getModuleInfo: (id: string) => { importedIds: string[] } | null }) => string | undefined;
  startBausteineFehlen: (html: string, b: Array<{ datei: string; statisch: string[]; einstieg: boolean }>) => string[];
};
const { bausteinSchnitt, startBausteineFehlen } = vite;

const W = join(__dirname, '../..');
const EIN = join(W, 'src/main.tsx');
const APP = join(W, 'src/app/App.tsx');
const LAYOUT = join(W, 'src/app/Layout.tsx');
const KERN = join(W, 'src/lib/db/pg/kern.ts');
const ANSICHT = join(W, 'src/features/customers/CustomersView.tsx');
const NUR_ANSICHT = join(W, 'src/features/invoices/totals.ts');
const QUERY = '/x/node_modules/@tanstack/query-core/build/modern/index.js';
// Über das Verzeichnis der Bibliothek vom Start aus erreichbar, gebraucht nur von der Nachkalkulation.
const MEHRERE = ['query-core/build/modern/queriesObserver.js', 'react-query/build/modern/useQueries.js'].map((d) => `/x/node_modules/@tanstack/${d}`);
const EINE = '/x/node_modules/@tanstack/react-query/build/modern/useQuery.js';
const PDF = '/x/node_modules/jspdf/dist/jspdf.es.min.js';
const HILFE = '\0commonjsHelpers.js';

// Fest eingebunden: main → App → Layout → kern; TanStack und die CommonJS-Hilfe dazu. Nur nachgeladen: die Ansicht und was nur sie braucht.
const GRAPH: Record<string, string[]> = {
  [EIN]: [APP, QUERY, HILFE, join(W, 'src/index.css')],
  [APP]: [LAYOUT],
  [LAYOUT]: [KERN],
  [QUERY]: [...MEHRERE, EINE],
  [ANSICHT]: [KERN, NUR_ANSICHT, PDF],
};
const meta = { getModuleInfo: (id: string) => ({ importedIds: GRAPH[id] ?? [] }) };

describe('Der Schnitt in Bausteine', () => {
  it('der Einstieg bleibt main und App — die Tabelle der Ansichten bindet niemand ein', () => {
    expect(bausteinSchnitt(EIN, meta)).toBeUndefined();
    expect(bausteinSchnitt(APP, meta)).toBeUndefined();
  });

  it('was der Start fest braucht, liegt in „gemeinsam“', () => {
    expect(bausteinSchnitt(LAYOUT, meta)).toBe('gemeinsam');
    expect(bausteinSchnitt(KERN, meta)).toBe('gemeinsam');
  });

  it('die Personenabfrage bleibt dort, obwohl der Start sie nicht mehr einbindet — sonst holte jede Ansicht eine Datei mehr', () => {
    expect(bausteinSchnitt(join(W, 'src/lib/db/users.ts'), meta)).toBe('gemeinsam');
    expect(bausteinSchnitt(join(W, 'src/lib/db/pg/users.ts'), meta)).toBe('gemeinsam');
    // Nur diese beiden, nicht jede Datei der Datenschicht.
    // Paket 13: die Begleitzeile ebenso — als eigene Datei lag die Startseite über 70.
    expect(bausteinSchnitt(join(W, 'src/components/Angaben.tsx'), meta)).toBe('gemeinsam');
    expect(bausteinSchnitt(join(W, 'src/lib/db/pg/quotes.ts'), meta)).toBeUndefined();
  });

  it('Begleitzeile und Tablet-Frage liegen bei „gemeinsam“ — sonst holte die Startseite 71 statt 70 Dateien (Paket 14)', () => {
    expect(bausteinSchnitt(join(W, 'src/components/Angaben.tsx'), meta)).toBe('gemeinsam');
    expect(bausteinSchnitt(join(W, 'src/lib/useAbTablet.ts'), meta)).toBe('gemeinsam');
    // Gleich geblieben: andere Bausteine der Oberfläche teilt weiter Rollup.
    expect(bausteinSchnitt(join(W, 'src/components/MonthCalendar.tsx'), meta)).toBeUndefined();
  });

  it('die Adressen der gefilterten Listen bleiben beim Start, die Texte des Bogens „Startseite anpassen“ nicht (Lieferung 3)', () => {
    expect(bausteinSchnitt(join(W, 'src/features/dashboard/start/ziele.ts'), meta)).toBe('gemeinsam');
    expect(bausteinSchnitt(join(W, 'src/features/dashboard/start/einrichtung.ts'), meta)).toBeUndefined();
    // Was auf jeder Seite steht, darf die Themen und Namen nicht wieder mitziehen: 101 statt höchstens 100 KB.
    for (const d of ['src/features/time/TimerLeiste.tsx', 'src/features/dashboard/start/useStartWahl.ts', 'src/lib/db/startseiteWahl.ts', 'src/features/dashboard/start/bereiche.ts']) {
      expect(readFileSync(join(W, d), 'utf8'), d).not.toMatch(/from '[^']*\/einrichtung'/);
    }
  });

  // Gegenprobe: einzeln waren es 263 statt höchstens 260 Bausteine (Paket 21).
  it('die Zeitregeln sind eine Datei, und der Start holt sie nicht', () => {
    for (const d of ['dienstAm', 'standardZeitfelder', 'urlaubsregeln', 'wegzeit', 'db/pg/urlaubsanspruch', 'db/pg/zeitkonto']) {
      expect(bausteinSchnitt(join(W, 'src/lib', `${d}.ts`), meta), d).toBe('zeitregeln');
    }
    // Gleich geblieben: die übrige Datenschicht teilt weiter Rollup.
    expect(bausteinSchnitt(join(W, 'src/lib/db/pg/vacations.ts'), meta)).toBeUndefined();
    // Was beim Start geladen wird, zöge sie wieder hinein: 100,5 statt höchstens 100 KB.
    for (const d of ['time.ts', 'dienst.ts']) {
      expect(readFileSync(join(W, 'src/lib', d), 'utf8'), d).not.toMatch(/from '[^']*\/(dienstAm|urlaubsregeln)'/);
    }
  });

  // Gegenprobe: ohne sie 263 statt höchstens 260 Bausteine (Pakete 21 und 24 zusammen).
  it('kleine Regeln, die dieselben Ansichten holen, sind je eine Datei', () => {
    const gruppen = {
      belegregeln: ['features/invoices/reverseCharge.ts', 'features/invoices/skonto.ts', 'features/invoices/stornoBelegTag.ts', 'features/invoices/zahlstand.ts'],
      neuformular: ['components/NeuFormular.tsx', 'lib/formularEntwurf.ts'],
      // Paket 29: einzeln drei Dateien von 190 bis 940 Byte, 259 statt 257 Bausteine.
      listenteile: ['components/Adressfilter.tsx', 'lib/useAdressSuche.ts', 'features/projects/useBaustellenNachNummer.ts'],
    };
    for (const [name, dateien] of Object.entries(gruppen)) {
      for (const d of dateien) {
        expect(readFileSync(join(W, 'src', d), 'utf8').length, d).toBeGreaterThan(0);
        expect(bausteinSchnitt(join(W, 'src', d), meta), d).toBe(name);
      }
    }
    // Gleich geblieben: große Teile derselben Bereiche teilt weiter Rollup.
    expect(bausteinSchnitt(join(W, 'src/features/invoices/mahnung.ts'), meta)).toBeUndefined();
    expect(bausteinSchnitt(join(W, 'src/features/assignments/besetzung.ts'), meta)).toBeUndefined();
  });

  // Gegenprobe: ohne die Regel holte jede Ansicht den Seitenkopf als eigene Datei (2,2 KB mehr je Ansicht).
  it('der Seitenkopf bleibt beim Start; Passwort und zweiter Faktor kommen erst bei Bedarf (V11)', () => {
    for (const d of ['components/PageHeader.tsx', 'components/aktionSymbol.ts', 'lib/wortfugen.ts']) {
      expect(bausteinSchnitt(join(W, 'src', d), meta), d).toBe('gemeinsam');
    }
    const app = readFileSync(join(W, 'src/app/App.tsx'), 'utf8');
    expect(app).not.toMatch(/^import .*(ZweiFaktor|PasswortAendern)/m);
    // Die Codes sieht man genau einmal: sie stehen im selben Baustein wie das Einrichten davor.
    expect(readFileSync(join(W, 'src/features/auth/ZweiFaktorTor.tsx'), 'utf8')).toMatch(/^import \{ WiederherstellungsCodes \} from/m);
  });

  it('Kleinteile fast jeder Ansicht liegen in einer Datei, nicht in einem Dutzend (V11)', () => {
    for (const d of ['components/Card.tsx', 'components/ListRow.tsx', 'components/IconButton.tsx', 'lib/betrag.ts', 'lib/db/pg/suche.ts']) {
      expect(bausteinSchnitt(join(W, 'src', d), meta), d).toBe('kleinteile');
    }
    // Was ähnlich heißt, aber zu einer Ansicht gehört, bleibt bei ihr.
    expect(bausteinSchnitt(join(W, 'src/features/worksheets/betrag.ts'), meta)).toBeUndefined();
  });

  it('was nur Ansichten brauchen, teilt Rollup nach den Ansichten', () => {
    expect(bausteinSchnitt(ANSICHT, meta)).toBeUndefined();
    expect(bausteinSchnitt(NUR_ANSICHT, meta)).toBeUndefined();
    expect(bausteinSchnitt(PDF, meta)).toBeUndefined();
  });

  // Gegenprobe: ohne die Regel 1,2 KB mehr vor dem ersten Bild, für jeden Benutzer.
  it('„mehrere Abfragen auf einmal“ kommt mit der Nachkalkulation, nicht beim Start (Paket 29)', () => {
    for (const d of MEHRERE) expect(bausteinSchnitt(d, meta), d).toBeUndefined();
    expect(readFileSync(join(W, 'src/lib/zwischenspeicher.ts'), 'utf8')).not.toMatch(/useQueries/);
    // Gleich geblieben: der Rest der Bibliothek.
    expect(bausteinSchnitt(EINE, meta)).toBe('react');
  });

  it('Bibliotheken des Starts und Ladehilfen zu React; Supabase und Firebase eigen', () => {
    expect(bausteinSchnitt(QUERY, meta)).toBe('react');
    expect(bausteinSchnitt(HILFE, meta)).toBe('react');
    expect(bausteinSchnitt('\0vite/preload-helper.js', meta)).toBe('react');
    expect(bausteinSchnitt('/x/node_modules/react-dom/client.js', meta)).toBe('react');
    expect(bausteinSchnitt('/x/node_modules/@supabase/postgrest-js/dist/index.js', meta)).toBe('supabase');
    expect(bausteinSchnitt('/x/node_modules/@firebase/app/dist/index.esm.js', meta)).toBe('firebase');
  });

  it('bleibt gleich: die Stile bleiben beim Einstieg (eine Datei, ihre Reihenfolge)', () => {
    expect(bausteinSchnitt(join(W, 'src/index.css'), meta)).toBeUndefined();
    expect(bausteinSchnitt('/x/node_modules/@fontsource/dm-sans/latin-400.css', meta)).toBeUndefined();
  });

  it('hängt am Bau', () => {
    const config = (vite as unknown as { default: { build: { rollupOptions: { output: { manualChunks: unknown } } } } }).default;
    expect(config.build.rollupOptions.output.manualChunks).toBe(bausteinSchnitt);
  });
});

describe('Die Start-Bausteine stehen in index.html (Service Worker)', () => {
  const bau = [
    { datei: 'assets/index-a.js', statisch: ['assets/react-a.js', 'assets/gemeinsam-a.js'], einstieg: true },
    { datei: 'assets/gemeinsam-a.js', statisch: ['assets/react-a.js', 'assets/supabase-a.js'], einstieg: false },
    { datei: 'assets/react-a.js', statisch: [], einstieg: false },
    { datei: 'assets/supabase-a.js', statisch: [], einstieg: false },
    { datei: 'assets/CustomersView-a.js', statisch: ['assets/gemeinsam-a.js'], einstieg: false },
  ];
  const html = (...dateien: string[]) => dateien.map((d) => `<link rel="modulepreload" crossorigin href="/${d}">`).join('') +
    '<script type="module" crossorigin src="/assets/index-a.js"></script>';

  it('alle fest eingebundenen genannt: nichts fehlt — nachgeladene Ansichten gehören nicht dazu', () => {
    expect(startBausteineFehlen(html('assets/react-a.js', 'assets/gemeinsam-a.js', 'assets/supabase-a.js'), bau)).toEqual([]);
  });

  it('fehlt einer (auch über zwei Stufen), nennt die Prüfung ihn', () => {
    expect(startBausteineFehlen(html('assets/react-a.js', 'assets/gemeinsam-a.js'), bau)).toEqual(['assets/supabase-a.js']);
  });
});

describe('Die Fassung (Uhrzeit des Baus)', () => {
  it('steht nur im Einstieg — der gemeinsame Code ändert sich nicht mit jedem Bau', () => {
    expect(readFileSync(join(W, 'src/lib/fassung.ts'), 'utf8')).not.toMatch(/__FASSUNG__/);
    expect(readFileSync(join(W, 'src/main.tsx'), 'utf8')).toMatch(/fassungSetzen\(typeof __FASSUNG__ === 'string' \? __FASSUNG__ : undefined\)/);
  });

  it('bleibt gleich: ohne Bau „Entwicklung“; gesetzt gilt der Wert überall (lebendige Bindung)', async () => {
    expect(FASSUNG).toBe('Entwicklung');
    fassungSetzen('');
    expect(FASSUNG).toBe('Entwicklung');
    fassungSetzen('abc1234 · 17.11.2026, 10:00');
    const nochmal = await import('@/lib/fassung');
    expect(nochmal.FASSUNG).toBe('abc1234 · 17.11.2026, 10:00');
    fassungSetzen('Entwicklung');
  });
});
