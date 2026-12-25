/**
 * WER IN DER DATENBANK MAHNUNGEN LIEST, SAGT, OB ZURÜCKGENOMMENE ZÄHLEN
 * (Paket 24, G-7) — das Gegenstück zu `tests/unit/mahnungenLesestellen.test.ts`.
 *
 * Geprüft wird der Endstand aller Migrationen (`pg_proc`, `pg_views`), nicht
 * ihr Text: die großen Funktionen entstehen durch Textersatz. Jede Funktion,
 * die `mahnungen` nennt, steht in genau einer Liste; eine neue ohne Eintrag
 * macht den Wächter rot.
 *
 * Gegenprobe: `app.mahnforderung` ohne den Filter → der zweite Fall ist rot.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

const VERBINDUNG = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

/** Rechnet mit den Mahnungen — zurückgenommene bleiben draußen. */
const RECHNET = [
  'app.mahnforderung', 'app.mahnkosten_rest', 'public.beleg_versand_vorbereiten', 'public.mahnung_festhalten', 'public.mahnung_zuruecknehmen',
];

/** Nennt oder zählt bewusst alle. */
const NENNT_ALLE: Record<string, string> = {
  'public.person_auskunft': 'Auskunft: gespeichert ist gespeichert — samt Vermerk der Rücknahme',
  'public.person_loeschen': 'der Vermerk, wer gemahnt oder zurückgenommen hat, geht an jeder Zeile',
};

/** Nennt nur das Wort: Feldname im Text oder Kommentar, keine Abfrage. */
const NUR_DAS_WORT = ['app.rechnung_beginnt_offen', 'public.mahnkosten_offen'];

let db: Client;
beforeAll(async () => {
  db = new Client({ connectionString: VERBINDUNG });
  await db.connect();
});
afterAll(async () => { await db.end(); });

const ABFRAGE = /\b(?:from|join|update|into)\s+(?:only\s+)?(?:public\.)?mahnungen\b/i;

describe('Lesestellen der Mahnungen in der Datenbank', () => {
  let funktionen: { name: string; text: string }[];
  beforeAll(async () => {
    funktionen = (await db.query(`
      select n.nspname || '.' || p.proname as name, p.prosrc as text
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'app') and p.prosrc ~* '\\mmahnungen\\M' order by 1`)).rows;
  });

  it('jede Funktion, die Mahnungen nennt, steht in genau einer Liste', () => {
    expect(funktionen.map((f) => f.name).sort()).toEqual([...RECHNET, ...Object.keys(NENNT_ALLE), ...NUR_DAS_WORT].sort());
    for (const name of NUR_DAS_WORT) expect(funktionen.find((f) => f.name === name)!.text, name).not.toMatch(ABFRAGE);
  });

  it('was rechnet, übergeht zurückgenommene', () => {
    expect(RECHNET.filter((n) => !/zurueckgenommen_am is null/.test(funktionen.find((f) => f.name === n)!.text))).toEqual([]);
  });

  it('Sichten: nur der Verlauf, und er nennt Mahnung und Rücknahme', async () => {
    const { rows } = await db.query(`
      select schemaname || '.' || viewname as name, definition as text from pg_views
       where schemaname in ('public', 'app') and definition ~* '\\mmahnungen\\M'`);
    expect(rows.map((r) => r.name)).toEqual(['public.objekt_verlauf']);
    expect(rows[0].text).toContain('mahnung_zurueckgenommen');
  });
});
