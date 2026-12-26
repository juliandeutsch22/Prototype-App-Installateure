/**
 * VIELE ZEILEN ANLEGEN: IN PORTIONEN, UND JEDE ERST AUSKLINGEN LASSEN
 * (30.11.2026, gemeinsam seit 26.12.2026).
 *
 * Jede neue Anforderung stößt über `material_orders_push` die Edge Function
 * `push-melden` an, jeder beantragte Urlaub ebenso.
 * Auf einmal angelegt sind das ebenso viele Aufrufe in einer Sekunde, jeder
 * mit mehreren Verbindungen — Kong hält im Prüfstapel 512 und
 * wirft darüber Verbindungen hinaus („worker_connections are not enough“).
 * Rot wird dann nicht die Datei, die es auslöst, sondern die danach („fetch
 * failed“): erst bei 1.200 Zeilen (`ausgegebenesMaterialGesamt`), dann schon
 * bei 158 (`zuletztAngefordert`).
 *
 * In der App entstehen Anforderungen einzeln. Hier deshalb höchstens 100 je
 * Portion, und weiter erst, wenn deren Meldungen beantwortet sind — auch nach
 * der letzten, sonst träfe der Rest die nächste Datei. Die Auslöser laufen
 * alle, wie in der App.
 */
import { Client } from 'pg';
import { admin } from './helfer';

const DB = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const PORTION = 100;

export async function inPortionen(tabelle: string, zeilen: Record<string, unknown>[]): Promise<void> {
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    for (let i = 0; i < zeilen.length; i += PORTION) {
      const { rows: [{ bis }] } = await db.query<{ bis: string }>('select coalesce(max(anfrage), 0) as bis from app.anstoss_wache');
      // Fehlt einer Zeile eine Spalte, gilt deren Vorgabe — nicht leer.
      const { error } = await admin.from(tabelle).insert(zeilen.slice(i, i + PORTION), { defaultToNull: false });
      if (error) throw new Error(error.message);
      await meldungenAbwarten(db, Number(bis));
    }
  } finally {
    await db.end();
  }
}

/** Warten, bis jede seit `bis` angestoßene Meldung eine Antwort hat (pg_net). */
async function meldungenAbwarten(db: Client, bis: number): Promise<void> {
  const ende = Date.now() + 60_000;
  for (;;) {
    const { rows: [{ offen }] } = await db.query<{ offen: number }>(
      `select count(*)::int as offen from app.anstoss_wache w
        where w.anfrage > $1 and not exists (select 1 from net._http_response r where r.id = w.anfrage)`,
      [bis],
    );
    if (offen === 0) return;
    if (Date.now() > ende) throw new Error(`Nach 60 s noch ${offen} Meldungen ohne Antwort`);
    await new Promise((weiter) => setTimeout(weiter, 200));
  }
}
