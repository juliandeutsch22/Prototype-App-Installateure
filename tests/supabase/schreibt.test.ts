/**
 * WAS EINE FUNKTION SCHREIBT, STEHT IN `src/lib/db/schreibt.ts` — GEGEN DIE
 * DATENBANK GEPRÜFT (L-7, Durchsicht 23.11.2026).
 *
 * Nach einem geglückten Funktionsaufruf gleichen die Live-Listen der
 * beschriebenen Tabellen ab, auch wenn der Kanal nichts meldet. Welche das
 * sind, liest diese Prüfung aus den Rümpfen: die Funktion selbst, was sie
 * ruft, und die Auslöser der Tabellen, die sie beschreibt.
 *
 * GEGENPROBE (gesehen): ohne den Eintrag für `einsatz_speichern` ist die
 * erste Prüfung rot, ohne den für `zahlungseingaenge` die dritte.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FOLGT } from '@/lib/db/eigeneAenderung';
import { MELDET_NICHT, SCHREIBENDE_FUNKTIONEN, schreibt } from '@/lib/db/schreibt';

const LIVE = [
  'assignments', 'einsatz_material', 'invoices', 'lagerbestaende', 'material_orders',
  'materials', 'nachrichten_teilnehmer', 'projects', 'time_entries', 'user_prefs',
];
/*
  `user_prefs` BLEIBT AUSSEN VOR. Die Funktionen schreiben dort Gerätemarken
  und vorgemerkte Meldungen, nie die Auswahl, die „Meldungen“ zeigt; die
  speichert `savePrefs` und meldet sie selbst.
*/
const GEPRUEFT = LIVE.filter((t) => t !== 'user_prefs');

const EREIGNIS = { insert: 4, delete: 8, update: 16 } as const;
type Schluessel = string; // schema.name

let db: Client;
/** Rumpf je Funktion, alle Überladungen zusammen, ohne Kommentare. */
const rumpf = new Map<Schluessel, string>();
const schreibend = new Set<string>();
const ausloeser: { tabelle: string; funktion: Schluessel; art: number }[] = [];

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  const f = await db.query<{ k: string; name: string; art: string; src: string }>(
    `select n.nspname || '.' || p.proname as k, p.proname as name, p.provolatile as art, p.prosrc as src
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')`,
  );
  for (const z of f.rows) {
    const text = z.src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '').toLowerCase();
    rumpf.set(z.k, `${rumpf.get(z.k) ?? ''}\n${text}`);
    if (z.art === 'v' && z.k.startsWith('public.')) schreibend.add(z.name);
  }
  const t = await db.query<{ tabelle: string; funktion: string; art: number }>(
    `select c.relname as tabelle, n.nspname || '.' || p.proname as funktion, t.tgtype::int as art
       from pg_trigger t join pg_class c on c.oid = t.tgrelid
       join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace
      where not t.tgisinternal and c.relnamespace = 'public'::regnamespace`,
  );
  ausloeser.push(...t.rows);
});
afterAll(() => db.end());

/** Alle Tabellen, die diese Funktionen am Ende beschreiben — über gerufene Funktionen und Auslöser. */
function beschrieben(start: Schluessel[]): Set<string> {
  const offen = [...start];
  const gesehen = new Set<string>();
  const vorgaenge = new Set<string>();
  const tabellen = new Set<string>();
  while (offen.length) {
    const k = offen.pop()!;
    if (gesehen.has(k)) continue;
    gesehen.add(k);
    const text = rumpf.get(k) ?? '';
    for (const m of text.matchAll(/\b((?:app|public)\.[a-z_0-9]+)\s*\(/g)) if (rumpf.has(m[1])) offen.push(m[1]);
    for (const m of text.matchAll(/\b(insert\s+into|update|delete\s+from)\s+(?:only\s+)?(?:public\.)?([a-z_]+)/g)) {
      const arten = [EREIGNIS[m[1].split(/\s/)[0] as keyof typeof EREIGNIS]];
      if (arten[0] === EREIGNIS.insert && text.includes('do update')) arten.push(EREIGNIS.update);
      tabellen.add(m[2]);
      for (const art of arten) {
        if (vorgaenge.has(`${m[2]} ${art}`)) continue;
        vorgaenge.add(`${m[2]} ${art}`);
        offen.push(...ausloeser.filter((a) => a.tabelle === m[2] && a.art & art).map((a) => a.funktion));
      }
    }
  }
  return tabellen;
}

/** Jede Zeichenkette in `src`, die wie ein Funktionsname aussieht (Begründung: `netzFrist.test.ts`). */
function aufgerufen(): Set<string> {
  const namen = new Set<string>();
  const gehe = (ordner: string) => {
    for (const e of readdirSync(ordner, { withFileTypes: true })) {
      const pfad = join(ordner, e.name);
      if (e.isDirectory()) gehe(pfad);
      else if (/\.tsx?$/.test(e.name)) {
        for (const m of readFileSync(pfad, 'utf8').matchAll(/(['"])([a-z][a-z_0-9]*)\1/g)) namen.add(m[2]);
      }
    }
  };
  gehe('src');
  return namen;
}

const live = (tabellen: Iterable<string>) => [...tabellen].filter((t) => GEPRUEFT.includes(t)).sort();

describe('Funktion → Live-Tabellen', () => {
  it('jede schreibende Funktion, die die App ruft, nennt genau die Live-Tabellen, die sie beschreibt', () => {
    const soll: Record<string, string[]> = {};
    const ist: Record<string, string[]> = {};
    const namen = new Set([...aufgerufen(), ...SCHREIBENDE_FUNKTIONEN]);
    for (const name of [...namen].filter((n) => schreibend.has(n) && !(n in MELDET_NICHT)).sort()) {
      const t = live(beschrieben([`public.${name}`]));
      if (t.length) soll[name] = t;
      if (schreibt(name).length) ist[name] = [...schreibt(name)].sort();
    }
    expect(Object.keys(soll).length).toBeGreaterThan(70);
    expect(ist).toEqual(soll);
  });

  it('kein Eintrag nennt eine Funktion, die es nicht gibt oder die nur liest', () => {
    expect(SCHREIBENDE_FUNKTIONEN.filter((n) => !schreibend.has(n))).toEqual([]);
    // Die Ausnahmen beschreiben wirklich eine Live-Tabelle, sonst brauchte es sie nicht.
    for (const n of Object.keys(MELDET_NICHT)) expect(live(beschrieben([`public.${n}`])), n).not.toEqual([]);
  });

  it('Tabellen, deren Auslöser eine Live-Liste mitändern, stehen in `FOLGT`', () => {
    const soll: Record<string, string> = {};
    for (const tabelle of new Set(ausloeser.map((a) => a.tabelle))) {
      if (LIVE.includes(tabelle)) continue;
      const t = live(beschrieben(ausloeser.filter((a) => a.tabelle === tabelle).map((a) => a.funktion)));
      if (t.length) soll[tabelle] = t.join(' ');
    }
    expect(FOLGT).toEqual(soll);
  });

  it('die Live-Tabellen sind die, die die Datenbank überhaupt meldet', async () => {
    const { rows } = await db.query<{ t: string }>("select tablename as t from pg_publication_tables where pubname = 'supabase_realtime' order by 1");
    expect(rows.map((r) => r.t)).toEqual(LIVE);
  });
});
