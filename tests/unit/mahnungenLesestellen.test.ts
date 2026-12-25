/**
 * WER MAHNUNGEN LIEST, SAGT, OB ZURÜCKGENOMMENE ZÄHLEN (Paket 24, G-7).
 *
 * Eine zurückgenommene Mahnung bleibt als Zeile stehen. Eine Stelle, die sie
 * mitrechnet, forderte Kosten, die der Betrieb zurückgenommen hat — auf dem
 * nächsten Schreiben, im Kontoauszug oder als „Mahnkosten offen“. Deshalb
 * steht jede Lesestelle der App hier: sie RECHNET (dann nur über die
 * Funktionen aus `mahnung.ts`, die filtern) oder sie NENNT bewusst alle.
 * Eine neue Stelle ohne Eintrag macht den Wächter rot.
 *
 * Dasselbe für Datenbankfunktionen und Sichten: `tests/supabase/mahnungenLesestellen.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

const quellen = ['src', 'shared', 'supabase/functions'].flatMap((ordner) =>
  (readdirSync(ordner, { recursive: true }) as string[])
    .filter((d) => /\.tsx?$/.test(d) && !/\.d\.ts$/.test(d))
    .map((d) => ({ datei: `${ordner}/${d}`, text: readFileSync(`${ordner}/${d}`, 'utf8') })));

/** Abfragen auf die Tabelle: über `from(…)`, den Kern (`abfragen`) oder PostgREST. */
const FRAGT = /(?:from|abfragen(?:<[^>]*>)?|abonnieren(?:<[^>]*>)?)\(\s*(?:MAHNUNGEN\b|'mahnungen')|rest\/v1\/mahnungen/g;
/** Der Name der Liste in der App — auch als Verweis, damit keine Weitergabe entgeht. */
const HOLT = /\blistMahnungen(?:ZurRechnung|ZuRechnungen|InRange)\(/g;

/** Wer die Liste holt, und was mit ihr geschieht. */
const LESER: Record<string, { zahl: number; muss: RegExp[]; grund: string }> = {
  'src/features/invoices/InvoicesView.tsx': {
    zahl: 5, muss: [/letzteMahnforderung\(await listMahnungenZurRechnung/, /juengsteMahnung\(liste\)/, /mahnkostenRest\(/],
    grund: 'Fenster nennt alle; Zahlung, Mahndialog (`mahnforderungRechnen`), Mail und Mahnkosten rechnen',
  },
  'src/features/invoices/AkteRechnungFenster.tsx': {
    zahl: 1, muss: [/mahnkostenRest\(liste, inv\)/], grund: 'Fenster nennt alle, Mahnkosten rechnen',
  },
  'src/features/invoices/KontoauszugView.tsx': {
    zahl: 1, muss: [/letzteMahnforderung\(mahnungen\.get\(r\.id\) \?\? \[\], r\)/], grund: 'schlägt den Mahnkosten-Anteil vor',
  },
  'src/features/settings/SicherungView.tsx': {
    zahl: 1, muss: [], grund: 'Belegarchiv: jedes Schreiben gehört hinein, `belegArchiv` kennzeichnet zurückgenommene',
  },
};

/** Die vier Rechenwege aus `mahnung.ts` — jeder geht über `gueltigeMahnungen`. */
const RECHNET = ['mahnforderungRechnen', 'juengsteMahnung', 'letzteMahnforderung', 'mahnkostenRest'];

const treffer = (text: string, re: RegExp) => (text.match(re) ?? []).length;
const rumpf = (text: string, name: string) => new RegExp(`^export function ${name}\\b[\\s\\S]*?^\\}$`, 'm').exec(text)?.[0] ?? '';

describe('Lesestellen der Mahnungen in der App', () => {
  it('die Tabelle fragt nur die Datenschicht, an zwei Stellen', () => {
    const wo = quellen.filter((q) => treffer(q.text, FRAGT) > 0).map((q) => [q.datei, treffer(q.text, FRAGT)]);
    expect(wo).toEqual([['src/lib/db/pg/invoices.ts', 2]]);
  });

  it('jeder Leser der Liste steht hier — mit dem, was er damit tut', () => {
    const wo = Object.fromEntries(quellen
      .filter((q) => !q.datei.startsWith('src/lib/db/'))
      .map((q) => [q.datei, treffer(q.text, HOLT)] as const).filter(([, n]) => n > 0));
    expect(wo).toEqual(Object.fromEntries(Object.entries(LESER).map(([d, l]) => [d, l.zahl])));
    for (const [datei, { muss }] of Object.entries(LESER)) {
      const text = quellen.find((q) => q.datei === datei)!.text;
      for (const m of muss) expect(text, datei).toMatch(m);
    }
  });

  it('was rechnet, übergeht zurückgenommene', () => {
    const text = readFileSync('src/features/invoices/mahnung.ts', 'utf8');
    expect(rumpf(text, 'gueltigeMahnungen')).toContain('!m.zurueckgenommenAm');
    for (const name of RECHNET) expect(rumpf(text, name), name).toContain('gueltigeMahnungen(');
    // Das Archiv: alle Schreiben, aber den Mahnstand belegen nur gültige.
    expect(readFileSync('src/features/invoices/belegArchiv.ts', 'utf8')).toMatch(/gueltigeMahnungen\(o\.mahnungen/);
  });

  it('Gegenprobe: eine neue Abfrage und ein neuer Leser fallen auf', () => {
    expect(treffer("supabase.from('mahnungen').select('*')", FRAGT)).toBe(1);
    expect(treffer('abfragen<Mahnung>(MAHNUNGEN, companyId, {})', FRAGT)).toBe(1);
    expect(treffer('const l = await listMahnungenZurRechnung(c, id);', HOLT)).toBe(1);
    expect(treffer('const l = await listMahnungenZuRechnungen(c, ids);', HOLT)).toBe(1);
  });
});
