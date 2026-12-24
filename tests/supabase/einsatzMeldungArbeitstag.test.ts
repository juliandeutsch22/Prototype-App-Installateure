/**
 * WER AM FREITAG FÜR MONTAG UMGEPLANT WIRD, ERFÄHRT ES (Durchsicht
 * 23.11.2026, P-7) — `20261226020000_naechster_arbeitstag.sql`,
 * `20261226021000_meldung_naechster_arbeitstag.sql`.
 *
 * WIE DIE TAGE ZUSTANDE KOMMEN. Die Prüfung muss an jedem Tag grün sein, auch
 * am 24. Dezember. Zwei Wege:
 *  - Was ein Datum annimmt (`naechster_arbeitstag`, `einsatz_planstand`,
 *    `einsatz_plan`), bekommt feste Tage: Freitag, 08.01.2027; Dreikönig
 *    (Mi, 06.01.2027); Ostermontag (29.03.2027).
 *  - Die Auslöser rechnen ab heute. Dort wird nicht der Kalender verschoben,
 *    sondern die Arbeitszeit: die Person arbeitet nur am Wochentag des Tages
 *    `ziel` (der dritte Tag nach heute, an Feiertagen der nächste danach).
 *    Für sie ist heute „Freitag“ und `ziel` „Montag“.
 *
 * GEGENPROBE (gesehen, mit den Funktionen von vorher): „der nächste
 * Arbeitstag merkt vor“, Termin, Plan und Prüfwert sind rot.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const DB = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const B = 'arbeitstag-p7';
const BAU = 'B-P7-1';

let db: Client;
let chefin: Konto;
let planer: Konto;
let monteur: Konto;
let kunde = '';
let heute = '';
let ziel = '';

const plus = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const wochentag = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

async function pflicht<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}
const eins = async <T>(sql: string, werte: unknown[]): Promise<T> => (await db.query(sql, werte)).rows[0].x as T;
const naechster = (abTag: string, k: Konto = monteur) =>
  eins<string | null>('select app.naechster_arbeitstag($1, $2::date)::text as x', [k.uid, abTag]);
const planstand = (abTag: string) => eins<string>('select app.einsatz_planstand($1, $2::date) as x', [monteur.uid, abTag]);
type Tag = { datum: string; einsaetze: Record<string, unknown>[]; termine: Record<string, unknown>[] };
const plan = (abTag: string) =>
  eins<{ heute: unknown[]; morgen: unknown[]; stand: string; weitere: Tag[] }>('select app.einsatz_plan($1, $2::date) as x', [monteur.uid, abTag]);
const wartet = async (k: Konto = monteur) =>
  (await pflicht(admin.from('user_prefs').select('einsatz_meldung_ab').eq('user_id', k.uid).single()) as { einsatz_meldung_ab: string | null }).einsatz_meldung_ab !== null;

/** Über den Dienst: jeder andere Weg schriebe die Änderung ab heute in den Verlauf (`app.arbeitszeit_verlauf_fuehren`). */
const person = (k: Konto, felder: Record<string, unknown>) =>
  pflicht(admin.from('users').update(felder).eq('id', k.uid).select('id'));
const arbeitszeit = (tage: number[]) =>
  person(monteur, { arbeitszeit_verlauf: [], austritt: null, work_days: tage, weekly_target_hours: tage.length * 8 });
const einplanen = (wer: Konto, fuer: Konto, datum: string, felder: Record<string, unknown> = {}) =>
  pflicht(wer.client.from('assignments').insert({
    company_id: B, date: datum, project_number: BAU, user_id: fuer.uid, user_name: 'x', as_helper: false, created_by: wer.uid, ...felder,
  }).select('id'));
const termin = (datum: string, teilnehmer: string[], felder: Record<string, unknown> = {}) =>
  pflicht(planer.client.from('termine').insert({
    company_id: B, art: 'Besichtigung', datum, zeit_von: '08:00', customer_id: kunde, teilnehmer, ...felder,
  }).select('id').single()) as Promise<{ id: string }>;
const vormerkungLeeren = () =>
  pflicht(admin.from('user_prefs').update({ einsatz_meldung_ab: null, einsatz_meldung_vorher: null }).eq('company_id', B).select('user_id'));

beforeAll(async () => {
  db = new Client({ connectionString: DB });
  await db.connect();
  heute = await eins<string>(`select (now() at time zone 'Europe/Vienna')::date::text as x`, []);
  ziel = plus(heute, 3);
  while (await eins<boolean>('select app.ist_feiertag($1::date) as x', [ziel])) ziel = plus(ziel, 1);
  await betriebAnlegen(B);
  chefin = await konto(B, 'Geschäftsführung', 'p7chef');
  planer = await konto(B, 'Projektleiter', 'p7plan');
  monteur = await konto(B, 'Mitarbeiter', 'p7mon');
  await person(monteur, { app_start_date: '2026-01-01', eintritt: '2026-01-01' });
  await pflicht(admin.from('projects').insert({
    company_id: B, project_number: BAU, customer_name: 'Familie Huber', address: 'Hauptstraße 12, 8010 Graz', status: 'Aktiv',
  }).select('id'));
  kunde = (await pflicht(admin.from('customers').insert({
    company_id: B, name: 'Familie Gruber', address: '8700 Leoben, Ringweg 3',
  }).select('id').single()) as { id: string }).id;
}, 120_000);

beforeEach(async () => {
  await admin.from('assignments').delete().eq('company_id', B);
  await admin.from('termine').delete().eq('company_id', B);
  await admin.from('betriebsurlaube').delete().eq('company_id', B);
  await arbeitszeit([1, 2, 3, 4, 5]);
  for (const k of [chefin, planer, monteur]) {
    await pflicht(admin.from('user_prefs').upsert({
      user_id: k.uid, company_id: B, notify_einsaetze: true, einsatz_meldung_ab: null, einsatz_meldung_vorher: null,
    }).select('user_id'));
  }
});

afterAll(async () => {
  await admin.from('assignments').delete().eq('company_id', B);
  await admin.from('termine').delete().eq('company_id', B);
  await admin.from('betriebsurlaube').delete().eq('company_id', B);
  await db.end();
});

describe('Der nächste Arbeitstag der Person', () => {
  it('unter der Woche morgen, am Freitag der Montag', async () => {
    expect(await naechster('2027-01-11')).toBe('2027-01-12');
    expect(await naechster('2027-01-08')).toBe('2027-01-11');
  });

  it('ein Feiertag dazwischen zählt nicht (Dreikönig, Ostermontag, Weihnachten)', async () => {
    expect(await naechster('2027-01-05')).toBe('2027-01-07');
    expect(await naechster('2027-03-26')).toBe('2027-03-30');
    expect(await naechster('2026-12-24')).toBe('2026-12-28');
  });

  it('wer am Samstag arbeitet, hat den Samstag', async () => {
    await arbeitszeit([2, 3, 4, 5, 6]);
    expect(await naechster('2027-01-08')).toBe('2027-01-09');
    expect(await naechster('2027-01-09')).toBe('2027-01-12');
  });

  it('Betriebsurlaub zählt nicht — außer für Ausgenommene; ein langer wird übersprungen', async () => {
    await pflicht(admin.from('betriebsurlaube').insert({
      company_id: B, von: '2027-01-11', bis: '2027-04-13', bezeichnung: 'Umbau',
    }).select('id'));
    expect(await naechster('2027-01-08')).toBe('2027-04-14');
    await pflicht(admin.from('betriebsurlaube').update({ ausgenommen: [monteur.uid] }).eq('company_id', B).select('id'));
    expect(await naechster('2027-01-08')).toBe('2027-01-11');
  });

  it('die Arbeitstage gelten zum Datum, nicht die von heute', async () => {
    // Ab Montag, 11.01.2027, arbeitet die Person Di–Fr; `users.work_days` bleibt bis dahin Mo–Fr.
    await person(monteur, { arbeitszeit_verlauf: [
      { ab: '2026-01-01', wochenstunden: 40, arbeitstage: [1, 2, 3, 4, 5], tagessoll: null },
      { ab: '2027-01-11', wochenstunden: 32, arbeitstage: [2, 3, 4, 5], tagessoll: null },
    ] });
    expect(await naechster('2027-01-08')).toBe('2027-01-12');
    expect(await naechster('2027-01-01')).toBe('2027-01-04');
  });

  it('ein früherer Tag mit eigenem Einsatz zählt (Notdienst am Samstag) — der eines Kollegen nicht', async () => {
    await einplanen(planer, planer, '2027-01-09');
    expect(await naechster('2027-01-08')).toBe('2027-01-11');
    await einplanen(planer, monteur, '2027-01-09');
    expect(await naechster('2027-01-08')).toBe('2027-01-09');
  });

  it('nach dem Austritt gibt es keinen', async () => {
    await person(monteur, { austritt: '2027-01-08' });
    expect(await naechster('2027-01-08')).toBeNull();
    expect(await naechster('2027-01-07')).toBe('2027-01-08');
  });

  it('die App fragt nur nach der eigenen Person', async () => {
    await arbeitszeit([wochentag(ziel)]);
    expect(await pflicht(monteur.client.rpc('mein_naechster_arbeitstag'))).toBe(ziel);
    expect((await monteur.client.rpc('naechster_arbeitstag', { p_user: planer.uid, p_heute: heute })).error).not.toBeNull();
    for (const rolle of ['anon', 'authenticated']) {
      for (const f of ['app.naechster_arbeitstag(uuid, date)', 'app.naechster_regeltag(uuid, date)', 'app.einsatz_plan(uuid, date)', 'public.push_einsatz(uuid)']) {
        expect(await eins('select has_function_privilege($1, $2, $3) as x', [rolle, f, 'execute']), `${rolle} ${f}`).toBe(false);
      }
    }
    expect(await eins(`select has_function_privilege('anon', 'public.mein_naechster_arbeitstag()', 'execute') as x`, [])).toBe(false);
  });
});

describe('Die Änderung für den nächsten Arbeitstag wird vorgemerkt', () => {
  beforeEach(() => arbeitszeit([wochentag(ziel)]));

  it('Einsatz: anlegen, ändern, löschen', async () => {
    await einplanen(planer, monteur, ziel);
    expect(await wartet()).toBe(true);
    await vormerkungLeeren();
    await pflicht(planer.client.from('assignments').update({ zeit_von: '06:30' }).eq('company_id', B).eq('user_id', monteur.uid).select('id'));
    expect(await wartet()).toBe(true);
    await vormerkungLeeren();
    await pflicht(planer.client.from('assignments').delete().eq('company_id', B).eq('user_id', monteur.uid).select('id'));
    expect(await wartet()).toBe(true);
  });

  it('Termin: anlegen, und auch wegverschieben auf einen späteren Tag', async () => {
    const { id } = await termin(ziel, [monteur.uid]);
    expect(await wartet()).toBe(true);
    await vormerkungLeeren();
    await pflicht(planer.client.from('termine').update({ datum: plus(ziel, 1) }).eq('id', id).select('id'));
    expect(await wartet()).toBe(true);
  });

  it('ein Notdienst dazwischen meldet sich — und verdeckt den Arbeitstag danach nicht', async () => {
    await einplanen(planer, monteur, plus(heute, 2));
    expect(await wartet()).toBe(true);
    await vormerkungLeeren();
    await einplanen(planer, monteur, ziel);
    expect(await wartet()).toBe(true);
  });

  it('zum Datum: die Arbeitszeit, die erst ab morgen gilt, entscheidet', async () => {
    // Bis heute jeden Tag, ab morgen nur noch am Wochentag von `ziel`.
    await arbeitszeit([0, 1, 2, 3, 4, 5, 6]);
    await einplanen(planer, monteur, ziel, { comment: 'vorher' });
    const vorher = await wartet();
    await vormerkungLeeren();
    await pflicht(chefin.client.rpc('arbeitszeit_aendern', {
      p_user: monteur.uid, p_ab: plus(heute, 1), p_wochenstunden: 8, p_arbeitstage: [wochentag(ziel)],
    }));
    await pflicht(planer.client.from('assignments').update({ comment: 'nachher' }).eq('company_id', B).eq('user_id', monteur.uid).select('id'));
    expect(await wartet()).toBe(true);
    // Vorher war ein früherer Tag der nächste Arbeitstag — außer alle dazwischen sind Feiertage.
    const frei = await eins<boolean>('select app.ist_feiertag($1::date) and app.ist_feiertag($2::date) as x', [plus(heute, 1), plus(heute, 2)]);
    expect(vorher).toBe(frei);
  });

  it('bleibt gleich: spätere Tage melden sich nicht, weder Einsatz noch Termin', async () => {
    await einplanen(planer, monteur, plus(ziel, 1));
    await einplanen(planer, monteur, plus(ziel, 7));
    await termin(plus(ziel, 1), [monteur.uid]);
    expect(await wartet()).toBe(false);
  });

  it('bleibt gleich: heute und morgen melden sich, vergangene Tage nicht', async () => {
    await einplanen(planer, monteur, plus(heute, -1));
    expect(await wartet()).toBe(false);
    await einplanen(planer, monteur, heute);
    expect(await wartet()).toBe(true);
    await vormerkungLeeren();
    await einplanen(planer, monteur, plus(heute, 1));
    expect(await wartet()).toBe(true);
  });

  it('bleibt gleich: nichts für den eigenen Eintrag, nichts bei abgeschalteter Meldung', async () => {
    await person(planer, { work_days: [wochentag(ziel)] });
    await einplanen(planer, planer, ziel);
    await termin(ziel, [planer.uid]);
    expect(await wartet(planer)).toBe(false);
    await pflicht(admin.from('user_prefs').update({ notify_einsaetze: false }).eq('user_id', monteur.uid).select('user_id'));
    await einplanen(planer, monteur, ziel);
    expect(await wartet()).toBe(false);
  });
});

describe('Der Versand für den nächsten Arbeitstag', () => {
  /** In einer Transaktion, ohne Netz, dann verworfen — wie in `einsatzMeldung.test.ts`. */
  async function senden(warteMinuten: number): Promise<{ anstoesse: number; wartetNoch: boolean }> {
    await db.query('begin');
    try {
      for (const [name, wert] of [['push_url', 'http://beispiel.test/push'], ['push_schluessel', 'eyJhbGciOi.eyJyb2xlIjo.x']]) {
        const { rows } = await db.query('select id from vault.secrets where name = $1', [name]);
        if (rows.length > 0) await db.query('select vault.update_secret($1::uuid, $2)', [rows[0].id, wert]);
        else await db.query('select vault.create_secret($1, $2)', [wert, name]);
      }
      await db.query(`update public.user_prefs set einsatz_meldung_ab = now() - make_interval(mins => $2)
                       where user_id = $1 and einsatz_meldung_ab is not null`, [monteur.uid, warteMinuten]);
      const vorher = await eins<string>('select coalesce(max(id), 0)::text as x from net.http_request_queue', []);
      await db.query('select app.einsatz_meldungen_senden()');
      const q = await db.query('select body from net.http_request_queue where id > $1', [vorher]);
      const anstoesse = q.rows.map((r) => JSON.parse(Buffer.from(r.body).toString('utf8')))
        .filter((b) => b.quelle === 'einsatz' && b.zeile?.user_id === monteur.uid).length;
      return {
        anstoesse,
        wartetNoch: await eins<boolean>('select einsatz_meldung_ab is not null as x from public.user_prefs where user_id = $1', [monteur.uid]),
      };
    } finally {
      await db.query('rollback');
    }
  }
  beforeEach(() => arbeitszeit([wochentag(ziel)]));

  it('eine Meldung für mehrere Änderungen, erst nach zwei Minuten Ruhe', async () => {
    await einplanen(planer, monteur, ziel);
    await einplanen(planer, monteur, ziel, { project_number: 'B-P7-2' });
    expect(await senden(1)).toEqual({ anstoesse: 0, wartetNoch: true });
    expect(await senden(3)).toEqual({ anstoesse: 1, wartetNoch: false });
  });

  it('bleibt gleich: dieselbe Mannschaft neu gespeichert — keine Meldung, aber aufgeräumt', async () => {
    await einplanen(planer, monteur, ziel);
    await vormerkungLeeren();
    await pflicht(planer.client.from('assignments').delete().eq('company_id', B).eq('user_id', monteur.uid).select('id'));
    await einplanen(planer, monteur, ziel);
    expect(await wartet()).toBe(true);
    expect(await senden(3)).toEqual({ anstoesse: 0, wartetNoch: false });
  });

  it('Notdienst eingetragen und wieder gestrichen — keine Meldung', async () => {
    await einplanen(planer, monteur, ziel);
    await vormerkungLeeren();
    await einplanen(planer, monteur, plus(heute, 2), { project_number: 'B-P7-2' });
    await pflicht(planer.client.from('assignments').delete().eq('company_id', B).eq('project_number', 'B-P7-2').select('id'));
    expect(await senden(3)).toEqual({ anstoesse: 0, wartetNoch: false });
  });
});

describe('Der Plan in der Meldung', () => {
  it('Freitag: Montag steht dabei, mit Ort ohne Straße; ein freier Tag dazwischen nur, wenn dort etwas ist', async () => {
    await einplanen(planer, monteur, '2027-01-11', { zeit_von: '06:30' });
    await einplanen(planer, monteur, '2027-01-12');
    const montag = { datum: '2027-01-11', einsaetze: [{ nr: BAU, kunde: 'Familie Huber', ort: 'Graz', von: '06:30' }], termine: [] };
    expect(await plan('2027-01-08')).toMatchObject({ stand: '2027-01-08', heute: [], morgen: [], weitere: [montag] });
    // Notdienst am Sonntag: der Tag steht dazwischen.
    await einplanen(planer, monteur, '2027-01-10', { zeit_von: '10:00' });
    expect((await plan('2027-01-08')).weitere.map((t) => t.datum)).toEqual(['2027-01-10', '2027-01-11']);
  });

  it('ein leerer nächster Arbeitstag steht da; ist er morgen, gibt es keine weiteren Tage', async () => {
    expect((await plan('2027-01-08')).weitere).toEqual([{ datum: '2027-01-11', einsaetze: [], termine: [] }]);
    expect((await plan('2027-01-11')).weitere).toEqual([]);
  });

  it('der Prüfwert vor einem Feiertag sieht den Tag danach, nicht den übernächsten', async () => {
    const leer = await planstand('2027-01-05');
    await einplanen(planer, monteur, '2027-01-08');
    expect(await planstand('2027-01-05')).toBe(leer);
    await einplanen(planer, monteur, '2027-01-07');
    expect(await planstand('2027-01-05')).not.toBe(leer);
  });

  /*
    K-6: `termine.ort_name` ist der Kundenname. GEGENPROBE (gesehen): vorher
    stand er als `ort` da und damit am Sperrbildschirm.
  */
  it('Termin: der Ort kommt aus der Anschrift, nie der Kundenname', async () => {
    await termin('2027-01-11', [monteur.uid]);
    await termin('2027-01-11', [monteur.uid], { customer_id: null, project_number: BAU, zeit_von: '10:00' });
    expect((await plan('2027-01-08')).weitere[0].termine).toEqual([
      { art: 'Besichtigung', wo: 'Familie Gruber', nr: '', ort: 'Leoben', von: '08:00' },
      { art: 'Besichtigung', wo: 'Familie Huber', nr: BAU, ort: 'Graz', von: '10:00' },
    ]);
  });

  it('Ort ohne Straße: die Postleitzahl entscheidet, im Zweifel kein Ort', async () => {
    const ort = (a: string | null) => eins<string | null>('select app.ort_aus_adresse($1) as x', [a]);
    expect(await ort('Hauptstraße 12, 8010 Graz')).toBe('Graz');
    expect(await ort('8010 Graz, Hauptstraße 12')).toBe('Graz');
    expect(await ort('Hauptstraße 12\n8010 Graz')).toBe('Graz');
    expect(await ort('Weg 1, A-4020 Linz/Donau, Österreich')).toBe('Linz/Donau');
    expect(await ort('Hauptstraße 12, Graz')).toBe('Graz');
    for (const ohne of ['Hauptstraße 12', 'Graz, Hauptstraße 12', '1010 Wien Ring 3', '', null]) expect(await ort(ohne)).toBeNull();
  });
});
