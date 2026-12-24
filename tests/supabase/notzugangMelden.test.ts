/**
 * DER BETRIEB ERFÄHRT VON EINEM NOTZUGANG (Durchsicht 23.11.2026, S-4) —
 * `20261225030000_notzugang_melden.sql` und der Zweig `support` in `push-melden`.
 *
 * Gegenprobe: ohne den Auslöser `support_freigaben_melden` legt ein Notzugang
 * keinen Zettel in `app.anstoss_wache` — es geht kein Ereignis hinaus. Ohne
 * den Zweig in der Function liest sie das Ereignis als Materialanforderung
 * und plant nichts.
 *
 * Bleibt gleich: eine vom Betrieb selbst gewährte Freigabe meldet sich nicht;
 * am Notzugang (Grund, Frist, nur lesend) ändert sich nichts — das prüft
 * `supportzugang.test.ts`.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Client } from 'pg';
import { freigaben } from '@/lib/db/support';
import { admin, API, SERVICE, betriebAnlegen, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';

const A = 'notzugang-meldung';
const B = 'notzugang-meldung-b';
let chefin: Konto;
let administratorin: Konto;
let verwaltung: Konto;
let monteur: Konto;
let andere: Konto;
let plattform: Konto;
let db: Client;

const GRUND = 'Rechnung RE-1 stimmt nicht';

async function notzugang(betrieb = A): Promise<string> {
  const { data, error } = await plattform.client.rpc('support_notzugang', { p_company: betrieb, p_grund: GRUND, p_stunden: 2 });
  if (error) throw new Error(error.message);
  return String(data);
}
const beenden = (id: string) => chefin.client.from('support_freigaben')
  .update({ widerrufen_am: new Date().toISOString(), widerrufen_von: chefin.uid }).eq('id', id);
const meldungen = async (k: Konto) => {
  const { data, error } = await k.client.rpc('notzugang_meldungen');
  if (error) throw new Error(error.message);
  return data as { id: string; grund: string; offen: boolean; zugriffe: number }[];
};
const zettel = async () => Number((await db.query("select count(*) n from app.anstoss_wache where art = 'push'")).rows[0].n);

async function anstossen(id: string, art = 'notzugang') {
  const a = await fetch(`${API}/functions/v1/push-melden`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ quelle: 'support', art, zeile: { id, company_id: A } }),
  });
  return { status: a.status, daten: await a.json().catch(() => ({})) };
}

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  chefin = await konto(A, 'Geschäftsführung', 'nzm-chefin');
  administratorin = await konto(A, 'Administrator', 'nzm-admin');
  verwaltung = await konto(A, 'Verwaltung', 'nzm-verw');
  monteur = await konto(A, 'Mitarbeiter', 'nzm-monteur');
  andere = await konto(B, 'Geschäftsführung', 'nzm-andere');
  plattform = await plattformkonto('nzm-plattform');
  for (const k of [chefin, administratorin, verwaltung, monteur]) {
    await admin.from('user_prefs').upsert({ user_id: k.uid, company_id: A, push_tokens: [`geraet-${k.uid}`] });
  }
}, 180_000);

afterEach(async () => {
  await admin.from('support_zugriffe').delete().in('company_id', [A, B]);
  await admin.from('support_freigaben').delete().in('company_id', [A, B]);
});
afterAll(() => db.end());

describe('Die Meldung aufs Handy', () => {
  it('ein Notzugang stößt sie an, eine eigene Freigabe nicht', async () => {
    const vorher = await zettel();
    await admin.from('support_freigaben').insert({
      company_id: A, gewaehrt_von: chefin.uid, grund: 'Bitte ansehen', gilt_bis: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(await zettel()).toBe(vorher);
    await notzugang();
    expect(await zettel()).toBe(vorher + 1);
  });

  it('sie geht an Geschäftsführung und Administration — nicht an Büro und Monteure', async () => {
    const { status, daten } = await anstossen(await notzugang());
    expect(status).toBe(503); // ohne Dienstkonto wird nicht verschickt
    expect(daten.geplant).toEqual([{ art: 'immer', empfaenger: 2, geraete: 2 }]);
  }, 60_000);

  it('nach dem Ende und bei unbekannter Art geht nichts hinaus', async () => {
    const id = await notzugang();
    expect((await anstossen(id, 'irgendwas')).daten).toEqual({ gesendet: 0, grund: 'kein Ereignis, das etwas meldet' });
    expect((await beenden(id)).error).toBeNull();
    expect((await anstossen(id)).daten).toEqual({ gesendet: 0, geplant: [] });
  }, 60_000);

  it('die Empfänger gibt nur der Dienst heraus, ohne den Grund', async () => {
    const id = await notzugang();
    expect((await chefin.client.rpc('push_notzugang', { p_freigabe: id })).error).not.toBeNull();
    expect((await plattform.client.rpc('push_notzugang', { p_freigabe: id })).error).not.toBeNull();
    expect(JSON.stringify((await admin.rpc('push_notzugang', { p_freigabe: id })).data)).not.toContain(GRUND);
  });
});

describe('Die Zeile auf der Startseite', () => {
  it('steht offen mit Grund und nach dem Ende mit der Zahl der Zugriffe, bis zur Kenntnisnahme', async () => {
    const id = await notzugang();
    await einblickBeginnen(plattform, A, id);
    expect(await meldungen(chefin)).toMatchObject([{ id, grund: GRUND, offen: true }]);

    // Solange gelesen werden kann, ist nichts zur Kenntnis zu nehmen.
    expect((await chefin.client.rpc('notzugang_kenntnis', { p_freigabe: id })).error).not.toBeNull();

    await beenden(id);
    const danach = await meldungen(administratorin);
    expect(danach).toMatchObject([{ id, offen: false }]);
    expect(danach[0].zugriffe).toBeGreaterThan(0);

    expect((await chefin.client.rpc('notzugang_kenntnis', { p_freigabe: id })).error).toBeNull();
    expect(await meldungen(chefin)).toEqual([]);
    expect(await meldungen(administratorin)).toEqual([]);

    // Der erste Zeitpunkt bleibt — auch beim zweiten Antippen und beim direkten Schreiben.
    const wann = (await admin.from('support_freigaben').select('kenntnis_am').eq('id', id).single()).data!.kenntnis_am;
    expect((await administratorin.client.rpc('notzugang_kenntnis', { p_freigabe: id })).error).toBeNull();
    expect((await admin.from('support_freigaben').select('kenntnis_am').eq('id', id).single()).data!.kenntnis_am).toBe(wann);
    expect((await chefin.client.from('support_freigaben').update({ kenntnis_am: null }).eq('id', id)).error).not.toBeNull();
  });

  // Gegenprobe: mit der Grenze allein fehlt er in der Liste — die Zeile unter „Heute“ bliebe für immer stehen.
  it('ein alter Notzugang bleibt in der Liste zum Abhaken, auch hinter vielen neueren Freigaben', async () => {
    const id = await notzugang();
    await beenden(id);
    const bis = new Date(Date.now() + 3_600_000).toISOString();
    const neu = await admin.from('support_freigaben').insert(
      [1, 2, 3].map(() => ({ company_id: A, gewaehrt_von: chefin.uid, grund: 'Bitte ansehen', gilt_bis: bis })),
    );
    expect(neu.error).toBeNull();
    expect((await freigaben(A, 2, chefin.client)).map((f) => f.id)).toContain(id);
    expect((await chefin.client.rpc('notzugang_kenntnis', { p_freigabe: id })).error).toBeNull();
    expect((await freigaben(A, 2, chefin.client)).map((f) => f.id)).not.toContain(id);
  });

  it('nur für die Leitung des eigenen Betriebs — auch nicht für den Support selbst', async () => {
    const id = await notzugang();
    await einblickBeginnen(plattform, A, id);
    for (const k of [verwaltung, monteur, andere, plattform]) expect(await meldungen(k)).toEqual([]);
    await beenden(id);
    for (const k of [verwaltung, monteur, plattform]) {
      expect((await k.client.rpc('notzugang_kenntnis', { p_freigabe: id })).error).not.toBeNull();
    }
    await andere.client.rpc('notzugang_kenntnis', { p_freigabe: id });
    expect(await meldungen(chefin)).toHaveLength(1);
  });

  it('eine selbst gewährte Freigabe steht dort nicht', async () => {
    await chefin.client.from('support_freigaben').insert({
      company_id: A, gewaehrt_von: chefin.uid, grund: 'Bitte ansehen', gilt_bis: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(await meldungen(chefin)).toEqual([]);
  });
});
