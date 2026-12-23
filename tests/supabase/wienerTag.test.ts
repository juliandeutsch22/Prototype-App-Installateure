/**
 * „HEUTE“ IST DER TAG IN WIEN, AUCH IN DER DATENBANK (24.12.2026).
 *
 * Die Datenbank läuft in UTC: `current_date` ist kurz nach Mitternacht noch
 * der Vortag. Gesucht wird im Endstand der Datenbank, ohne Kommentare.
 *
 * GEGENPROBE (gesehen): ohne `20261224000000_wiener_tag.sql` nennt die erste
 * Prüfung zwei Funktionen und eine Vorgabe, die letzte ist rot.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';

const DB = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

/** Alles, was in der Datenbank rechnet: Name und Text. */
const RECHNENDES = `
  select p.oid::regprocedure::text as name, p.prosrc as text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')
  union all
  select 'Sicht ' || c.oid::regclass, pg_get_viewdef(c.oid)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('v', 'm') and n.nspname in ('public', 'app')
  union all
  select 'Vorgabe ' || a.attrelid::regclass || '.' || a.attname, pg_get_expr(d.adbin, d.adrelid)
    from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
    join pg_class c on c.oid = d.adrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'app')
  union all
  select 'Bedingung ' || conname, pg_get_constraintdef(oid) from pg_constraint
   where connamespace in ('public'::regnamespace, 'app'::regnamespace)
  union all
  select 'Regel ' || tablename || '.' || policyname, coalesce(qual, '') || ' ' || coalesce(with_check, '')
    from pg_policies where schemaname in ('public', 'app')`;

const JETZT = '(now\\(\\)|current_timestamp)';
const UTC_TAG = new RegExp([
  '\\b(current_date|current_time|localtime|localtimestamp)\\b',
  `${JETZT}\\s*::\\s*date`,
  `to_char\\(\\s*${JETZT}\\s*,`,
  `date_trunc\\(\\s*'\\w+'\\s*,\\s*${JETZT}\\s*\\)`,
  `extract\\(\\s*(year|month|day|dow|isodow|doy)\\s+from\\s+${JETZT}\\s*\\)`,
].join('|'), 'i');

const ohneKommentare = (text: string) =>
  text.replace(new RegExp('/\\*[\\s\\S]*?\\*/', 'g'), '').replace(/--[^\n]*/g, '');

let db: Client;
beforeAll(async () => {
  db = new Client({ connectionString: DB });
  await db.connect();
});
afterAll(async () => { await db.end(); });

describe('Kein UTC-Tag in der Datenbank', () => {
  it('keine Funktion, Sicht, Vorgabe, Bedingung oder Regel rechnet mit dem Tag in UTC', async () => {
    const { rows } = await db.query<{ name: string; text: string }>(RECHNENDES);
    expect(rows.length, 'es wurde wirklich etwas gelesen').toBeGreaterThan(500);
    const funde = rows.filter((r) => UTC_TAG.test(ohneKommentare(r.text ?? ''))).map((r) => r.name).sort();
    expect(funde, "stattdessen: (now() at time zone 'Europe/Vienna')::date").toEqual([]);
  });

  it('das Muster erkennt die Schreibweisen — und lässt Wiener Zeit und reine Zeitpunkte durch', () => {
    for (const falsch of [
      'heute date := current_date;', 'now()::date', "date_trunc('month', now())", 'extract(year from now())', "to_char(now(), 'YYYY')",
    ]) expect(UTC_TAG.test(falsch), falsch).toBe(true);
    for (const richtig of [
      "(now() at time zone 'Europe/Vienna')::date", "extract(year from now() at time zone 'Europe/Vienna')",
      'updated_at = now()', "now() - interval '1 day'",
    ]) expect(UTC_TAG.test(richtig), richtig).toBe(false);
  });

  it('die Vorgabe eines Katalogpreises ist der Wiener Tag, egal auf welcher Uhr die Sitzung läuft', async () => {
    const { rows: [{ v }] } = await db.query<{ v: string }>(
      `select pg_get_expr(d.adbin, d.adrelid) as v from pg_attrdef d
         join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
        where d.adrelid = 'public.material_prices'::regclass and a.attname = 'gueltig_ab'`,
    );
    // Eine der beiden Uhren zeigt immer einen anderen Tag als Wien.
    for (const uhr of ['Pacific/Kiritimati', 'Etc/GMT+12']) {
      await db.query(`set timezone = '${uhr}'`);
      const { rows: [z] } = await db.query<{ gleich: boolean }>(
        `select (${v}) = (now() at time zone 'Europe/Vienna')::date as gleich`,
      );
      await db.query('reset timezone');
      expect(z.gleich, uhr).toBe(true);
    }
  });
});
