/**
 * „ENDE ÄNDERN“ AN EINER EIGENEN KRANKMELDUNG (Durchsicht 23.11.2026, Z-4)
 * UND ZWEI GLEICHZEITIGE KRANKMELDUNGEN (N-Z-2) — gegen die echte Datenbank.
 *
 * Z-4: Die 14-Tage-Grenze für eine selbst erfasste Krankmeldung prüfte nur
 * einen Beginn, der nach vorne rückt. Über „Ende ändern“ an einer alten
 * Meldung ließen sich beliebig alte, nicht gebuchte Arbeitstage als „Krank“
 * gutschreiben (nachgestellt im Prüfbericht 1: Meldung 1.–2.9., am 23.11.
 * auf den 18.9. verlängert → 12 neue Krank-Tage), und das Büro erfuhr nichts:
 * eine Meldung gab es nur beim Anlegen.
 *
 * N-Z-2: `krankmeldung_speichern` prüfte die Überschneidung ohne Sperre der
 * Person. Zwei Verbindungen, die dieselbe Person zugleich krank melden,
 * gingen beide durch — danach zwei überschneidende Meldungen und an den
 * gemeinsamen Tagen je zwei Zeilen „Krank“.
 *
 * Die Tage liegen RELATIV ZU HEUTE (wie `krankRueckwirkend.test.ts`), jeder
 * Zeitraum mindestens eine Woche, damit immer ein Arbeitstag darin liegt.
 *
 * GEGENPROBE: ohne `20261130050000_krank_ende_und_sperre.sql` sind
 * „verlängert … nicht“, „kürzt … nicht“, „meldet dem Büro“ und „nur eine
 * Meldung“ rot; die Fälle unter „bleibt gleich“ sind in beiden Fassungen grün.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'krank-ende';
const VERBINDUNG =
  process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

let monteur: Konto;
let langKrank: Konto;
let laufend: Konto;
let gleichzeitig: Konto;
let pusher: Konto;
let buch: Konto;

/** Ein Tag relativ zu heute in Wien, als JJJJ-MM-TT. */
function tag(abstand: number): string {
  const heute = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Vienna' }));
  heute.setDate(heute.getDate() + abstand);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${heute.getFullYear()}-${z(heute.getMonth() + 1)}-${z(heute.getDate())}`;
}

const krank = (k: Konto, a: { id?: string; user?: string; von: string; bis: string; notiz?: string }) =>
  k.client.rpc('krankmeldung_speichern', {
    p_id: a.id ?? null, p_user: a.user ?? null, p_von: a.von, p_bis: a.bis, p_notiz: a.notiz ?? null,
  });

/**
 * Eine SELBST erfasste Meldung, die schon älter ist. Über die App ginge das
 * nur vor 14 Tagen — angelegt wird sie deshalb vom Dienst, mit der Person
 * selbst als Meldender (genau der Zustand nach zwei Wochen).
 */
async function alteEigeneMeldung(k: Konto, von: string, bis: string): Promise<string> {
  const { data, error } = await admin.from('krankmeldungen').insert({
    company_id: BETRIEB, user_id: k.uid, user_name: 'x', von, bis,
    gemeldet_von_uid: k.uid, gemeldet_von_name: 'x',
  }).select('id').single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

async function krankTage(uid: string): Promise<string[]> {
  const { data, error } = await admin.from('time_entries').select('date')
    .eq('user_id', uid).eq('status', 'Krank').order('date');
  if (error) throw new Error(error.message);
  return (data as { date: string }[]).map((z) => z.date);
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'keMon');
  langKrank = await konto(BETRIEB, 'Mitarbeiter', 'keLang');
  laufend = await konto(BETRIEB, 'Mitarbeiter', 'keLauf');
  gleichzeitig = await konto(BETRIEB, 'Mitarbeiter', 'keZugleich');
  pusher = await konto(BETRIEB, 'Mitarbeiter', 'kePush');
  buch = await konto(BETRIEB, 'Buchhaltung', 'keBuch');
}, 180_000);

describe('Z-4: das Ende einer alten eigenen Meldung', () => {
  let alt: string;

  it('verlängert die Person nicht selbst über die 14-Tage-Grenze — die Meldung sagt, dass das Büro verlängert', async () => {
    alt = await alteEigeneMeldung(monteur, tag(-49), tag(-43));
    const vorher = await krankTage(monteur.uid);
    const { error } = await krank(monteur, { id: alt, von: tag(-49), bis: tag(-36) });
    expect(error?.code).toBe('42501');
    expect(error?.message).toMatch(/14 Tage/);
    expect(error?.message).toMatch(/nur noch das Büro/);
    expect(await krankTage(monteur.uid)).toEqual(vorher);
  });

  it('kürzt sie auch nicht — das nähme Krank-Tage längst abgerechneter Wochen weg', async () => {
    const { error } = await krank(monteur, { id: alt, von: tag(-49), bis: tag(-46) });
    expect(error?.code).toBe('42501');
  });

  it('bleibt gleich: das Büro ändert weiter ohne Grenze', async () => {
    const { error } = await krank(buch, { id: alt, von: tag(-49), bis: tag(-36) });
    expect(error).toBeNull();
  });
});

describe('Z-4, bleibt gleich: die laufende Meldung', () => {
  it('wer seit drei Wochen krank ist, verlängert weiter selbst', async () => {
    const id = await alteEigeneMeldung(langKrank, tag(-21), tag(-1));
    const { error } = await krank(langKrank, { id, von: tag(-21), bis: tag(6) });
    expect(error).toBeNull();
  });

  it('wer früher gesund ist, kürzt die laufende Meldung selbst', async () => {
    const id = await alteEigeneMeldung(laufend, tag(-3), tag(13));
    const { error } = await krank(laufend, { id, von: tag(-3), bis: tag(6) });
    expect(error).toBeNull();
  });
});

describe('Z-4: das Büro erfährt einen geänderten Zeitraum', () => {
  let db: Client;
  let meldung: string;

  beforeAll(async () => {
    const { data, error } = await krank(pusher, { von: tag(20), bis: tag(26) });
    if (error) throw new Error(error.message);
    meldung = (data as { id: string }).id;
    db = new Client({ connectionString: VERBINDUNG });
    await db.connect();
  });
  afterAll(async () => { await db.end(); });

  /** Speichert als `wer` in einer Transaktion und gibt die neuen Anstöße zurück. */
  async function anstoesse(wer: Konto, von: string, bis: string, notiz: string | null): Promise<Record<string, unknown>[]> {
    await db.query('begin');
    try {
      for (const [name, wert] of [['push_url', 'http://beispiel.test/push'], ['push_schluessel', 'eyJ.probe.x']]) {
        const { rows } = await db.query('select id from vault.secrets where name = $1', [name]);
        if (rows.length > 0) await db.query('select vault.update_secret($1::uuid, $2)', [rows[0].id, wert]);
        else await db.query('select vault.create_secret($1, $2)', [wert, name]);
      }
      const { rows: [{ n }] } = await db.query<{ n: string }>('select coalesce(max(id), 0) as n from net.http_request_queue');
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({
        sub: wer.uid, role: 'authenticated', aal: 'aal1', app_metadata: { company_id: BETRIEB, role: wer.rolle, active: true },
      })]);
      await db.query('set local role authenticated');
      await db.query('select public.krankmeldung_speichern($1, null, $2, $3, $4)', [meldung, von, bis, notiz]);
      await db.query('reset role');
      const { rows } = await db.query<{ body: Buffer | string }>(
        'select body from net.http_request_queue where id > $1 order by id', [n]);
      return rows.map((r) => JSON.parse(Buffer.isBuffer(r.body) ? r.body.toString('utf8') : String(r.body)) as Record<string, unknown>);
    } finally {
      await db.query('rollback');
    }
  }

  it('verlängert die Person selbst, geht eine Meldung „geändert“ ans Büro', async () => {
    const neu = await anstoesse(pusher, tag(20), tag(27), null);
    expect(neu).toHaveLength(1);
    expect(neu[0]).toMatchObject({ quelle: 'abwesenheit', art: 'krank', geaendert: true });
    expect((neu[0].zeile as { bis: string }).bis).toBe(tag(27));
  });

  it('bleibt gleich: eine geänderte Notiz meldet nichts (`von` und `bis` werden bei jedem Speichern geschrieben)', async () => {
    expect(await anstoesse(pusher, tag(20), tag(26), 'Attest folgt')).toEqual([]);
  });

  it('ändert das Büro den Zeitraum, meldet es nicht sich selbst', async () => {
    expect(await anstoesse(buch, tag(20), tag(27), null)).toEqual([]);
  });
});

describe('N-Z-2: zwei gleichzeitige Krankmeldungen derselben Person', () => {
  it('nur eine kommt durch — an keinem Tag zwei Zeilen „Krank“', async () => {
    const a = new Client({ connectionString: VERBINDUNG });
    const b = new Client({ connectionString: VERBINDUNG });
    await a.connect();
    await b.connect();
    const als = async (c: Client) => {
      await c.query('begin');
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({
        sub: gleichzeitig.uid, role: 'authenticated', aal: 'aal1',
        app_metadata: { company_id: BETRIEB, role: 'Mitarbeiter', active: true },
      })]);
      await c.query('set local role authenticated');
    };
    try {
      await als(a);
      await als(b);
      await a.query('select public.krankmeldung_speichern(null, null, $1, $2)', [tag(40), tag(46)]);
      // B meldet, während A seine Transaktion noch offen hält.
      const zweite = b.query('select public.krankmeldung_speichern(null, null, $1, $2)', [tag(43), tag(49)])
        .then(() => null, (e: { code?: string }) => e);
      await new Promise((r) => setTimeout(r, 1500));
      await a.query('commit');
      const fehler = await zweite;
      await b.query(fehler ? 'rollback' : 'commit');
      expect(fehler?.code).toBe('23P01');
    } finally {
      await a.end();
      await b.end();
    }
    const { data } = await admin.from('krankmeldungen').select('von, bis').eq('user_id', gleichzeitig.uid);
    expect(data).toHaveLength(1);
    const tage = await krankTage(gleichzeitig.uid);
    expect(new Set(tage).size).toBe(tage.length);
  }, 60_000);
});
