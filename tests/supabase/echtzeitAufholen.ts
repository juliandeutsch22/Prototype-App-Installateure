/**
 * JEDE DATEI BEGINNT ERST, WENN DER ECHTZEIT-DIENST AUFGEHOLT HAT (26.12.2026).
 *
 * `lagerorte.test.ts` legt für seine Zeitmessung 10.000 Artikel und 200.000
 * Bestände in EINEM Zug an. Beide Tabellen meldet Realtime; seine Abfrage läuft
 * damit in ihr Zeitlimit von 15 Sekunden, der Dienst setzt neu auf, und was
 * inzwischen geschrieben wurde, ist für ihn verloren. Rot wurde dann eine
 * Datei DANACH, die auf eine Meldung wartete (`modulGeld`,
 * `realtimeLoeschung`) — jedes Mal eine andere, ohne Fehler an ihr selbst.
 *
 * Der Dienst hält seine Lesestelle in Postgres, und sie wandert auch im
 * Leerlauf mit. Hat sie den Stand von jetzt erreicht, stellt er wieder zu.
 * Ohne Eintrag liest er gerade nicht mit und legt die Stelle beim nächsten
 * Abonnement neu an.
 *
 * Nach 45 Sekunden geht es trotzdem weiter: Die meisten Dateien brauchen
 * Realtime nicht, und die es brauchen, sagen selbst, was ihnen fehlt.
 */
import { beforeAll } from 'vitest';
import { Client } from 'pg';

const DB = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

beforeAll(async () => {
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    const { rows: [{ jetzt }] } = await db.query<{ jetzt: string }>('select pg_current_wal_lsn()::text as jetzt');
    const ende = Date.now() + 45_000;
    for (;;) {
      const { rows: [{ zurueck }] } = await db.query<{ zurueck: boolean }>(
        `select exists (select 1 from pg_replication_slots
          where slot_name like 'supabase\\_realtime\\_replication\\_slot\\_%' and confirmed_flush_lsn < $1::pg_lsn) as zurueck`,
        [jetzt],
      );
      if (!zurueck) return;
      if (Date.now() > ende) {
        console.warn('Der Echtzeit-Dienst hat nach 45 s nicht aufgeholt.');
        return;
      }
      await new Promise((weiter) => setTimeout(weiter, 100));
    }
  } finally {
    await db.end();
  }
}, 60_000);
