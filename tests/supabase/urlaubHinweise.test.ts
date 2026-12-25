/**
 * ARBEITSJAHR JE PERSON (Z-11) UND HINWEIS VOR DER VERJÄHRUNG (Z-12),
 * Durchsicht 23.11.2026.
 *
 * Die Eigenschaft, auf die es ankommt: App und Datenbank rechnen denselben
 * Resturlaub je Jahrgang. Rechnete der Nachtlauf anders, wiese er auf Tage
 * hin, die niemand hat — oder schwiege über solche, die verjähren.
 *
 * GEGENPROBE (gesehen): zieht `app.urlaub_jahrgaenge` die Hinweise nicht
 * heran, sind „je Jahrgang dieselbe Zahl“ und der Nachtlauf rot; ohne
 * `urlaubsjahr_eigen` in `firmeneinstellungen_geschuetzt` ist „der Verlauf
 * lässt sich nicht von Hand schreiben“ rot.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { admin, betriebAnlegen, buchung, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import {
  listUrlaubHinweise, urlaubHinweisEntfernen, urlaubHinweisNachtragen, urlaubHinweiseGelesen, urlaubsjahrUmstellen,
} from '@/lib/db/pg/urlaubsanspruch';
import { getCompany, updateCompany } from '@/lib/db/pg/company';
import { uebertragsRegel, urlaubsStand } from '@/lib/time';
import { mitHinweisen } from '@/lib/urlaubsregeln';
import { anspruchstage, type UrlaubsjahrAbschnitt } from '@shared/urlaubsjahr';
import { tagesAnteil } from '@shared/feiertage';
import type { AppUser } from '@/types';

const db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const B = 'urlaub-hinweise';
const F = 'urlaub-fremd';
let chef: Konto; let buch: Konto; let pia: Konto; let max: Konto; let genehmigt: Konto; let fremd: Konto;

let saat = 20261225;
const zufall = (n: number) => { saat = (saat * 1103515245 + 12345) % 2147483648; return Math.floor((saat / 2147483648) * n); };
const zwei = (n: number) => String(n).padStart(2, '0');
const tagIn = (jahr: number) => `${jahr}-${zwei(1 + zufall(12))}-${zwei(1 + zufall(28))}`;
const MMDD = ['01-01', '04-01', '07-01', '10-15'];
function verlaufZufall(): UrlaubsjahrAbschnitt[] {
  const fest = (ab: string | null): UrlaubsjahrAbschnitt => ({ ab, art: 'fest', tag: MMDD[zufall(4)] });
  switch (zufall(5)) {
    case 0: return [];
    case 1: return [{ ab: null, art: 'arbeitsjahr' }];
    case 2: return [fest(null), { ab: tagIn(2025), art: 'arbeitsjahr' }];
    case 3: return [{ ab: null, art: 'arbeitsjahr' }, fest(tagIn(2025))];
    default: return [fest(null), { ab: tagIn(2024), art: 'arbeitsjahr' }, fest(tagIn(2026))];
  }
}

const nachziehen = async (heute: string) =>
  Number((await db.query('select app.urlaub_hinweise_nachziehen($1, $2) as n', [B, heute])).rows[0].n);
const zeilen = async (uid: string) =>
  (await db.query(
    `select urlaubsjahr, anlass, tage::float, offen::float, verjaehrt_am::text, erteilt_am::text, rechtzeitig
       from public.urlaub_hinweise where user_id = $1 and entfernt_am is null order by urlaubsjahr, erteilt_am, anlass`, [uid])).rows;

beforeAll(async () => {
  await db.connect();
  await betriebAnlegen(B);
  await betriebAnlegen(F);
  chef = await konto(B, 'Geschäftsführung', 'uhchef');
  buch = await konto(B, 'Buchhaltung', 'uhbuch');
  pia = await konto(B, 'Mitarbeiter', 'uhpia');
  max = await konto(B, 'Mitarbeiter', 'uhmax');
  genehmigt = await konto(B, 'Mitarbeiter', 'uhgen');
  fremd = await konto(F, 'Geschäftsführung', 'uhfremd');
  await admin.from('companies').update({ vacation_approvers: [genehmigt.uid] }).eq('id', B);
  const { error } = await admin.from('users').update({ app_start_date: '2025-01-01', eintritt: '2020-05-18' }).in('id', [pia.uid, max.uid]);
  if (error) throw new Error(error.message);
}, 120_000);
afterAll(async () => { clientEinreichen(null); await db.end(); });

describe('Dieselbe Rechnung wie in der App', () => {
  it('die Anspruchstage, über 600 zufällige Verläufe', async () => {
    for (let i = 0; i < 600; i += 1) {
      const verlauf = verlaufZufall();
      const eintritt = zufall(12) === 0 ? '2024-02-29' : tagIn(2018 + zufall(9));
      const tag = MMDD[zufall(4)];
      const { rows } = await db.query(
        'select j, app.urlaubsjahr_beginne($1::jsonb, $2, $3::date, j)::text[] as tage from generate_series(2023, 2029) j order by j',
        [JSON.stringify(verlauf), tag, eintritt]);
      const beginn = verlauf.length ? { eintritt, tag, verlauf } : tag;
      expect(rows.map((r) => r.tage ?? []), JSON.stringify({ verlauf, eintritt, tag })).toEqual(
        [2023, 2024, 2025, 2026, 2027, 2028, 2029].map((j) => anspruchstage(j, beginn)));
    }
  });

  it('je Jahrgang dieselbe Zahl, über 80 zufällige Verläufe mit Urlaub, Anpassungen und Hinweisen', async () => {
    let mitVerjaehrung = 0;
    for (let i = 0; i < 80; i += 1) {
      await db.query('begin');
      try {
        const verlauf = verlaufZufall();
        const tag = MMDD[zufall(4)];
        const start = tagIn(2022 + zufall(3));
        const eintritt = zufall(6) === 0 ? null : zufall(2) ? start : tagIn(2015 + zufall(7));
        await db.query("select set_config('app.urlaubsjahr_eigen', 'an', true)");
        await db.query('update public.companies set urlaubsjahr_verlauf = $2::jsonb, urlaub_jahresbeginn = $3 where id = $1', [B, JSON.stringify(verlauf), tag]);
        await db.query('update public.users set app_start_date = $2, eintritt = $3, initial_vacation_days = $4, yearly_vacation_days = $5 where id = $1',
          [pia.uid, start, eintritt, zufall(2) ? zufall(20) : null, 25 + 5 * zufall(2)]);
        const tage = [...new Set(Array.from({ length: 60 }, () => tagIn(2022 + zufall(7))))].filter((t) => t >= (eintritt ?? start));
        await db.query(`insert into public.time_entries (id, company_id, user_id, user_name, date, status)
          select gen_random_uuid(), $1, $2, 'Pia', t, 'Urlaub' from unnest($3::date[]) t`, [B, pia.uid, tage]);
        for (const j of [2023, 2025]) {
          if (zufall(2)) await db.query(`insert into public.urlaubsanspruch_anpassungen (id, company_id, user_id, urlaubsjahr, tage, grund)
            values (gen_random_uuid(), $1, $2, $3, $4, 'Prüfung')`, [B, pia.uid, j, -1 - zufall(9)]);
        }
        for (const j of [2022, 2023, 2024, 2025]) {
          if (zufall(3)) await db.query(`insert into public.urlaub_hinweise (company_id, user_id, urlaubsjahr, anlass, tage, offen, verjaehrt_am, erteilt_am, rechtzeitig)
            values ($1, $2, $3, 'vorlauf', 1, 1, '2027-12-31', '2027-01-01', $4)`, [B, pia.uid, j, zufall(4) > 0]);
        }
        const u = (await db.query(`select u.yearly_vacation_days, u.urlaubsanspruch_verlauf, u.app_start_date::text as start, u.eintritt::text,
            z.initial_vacation_days::float as bestand from public.users u left join public.zeitkonto_anfang z on z.user_id = u.id where u.id = $1`, [pia.uid])).rows[0];
        const person = {
          yearlyVacationDays: Number(u.yearly_vacation_days), urlaubsanspruchVerlauf: u.urlaubsanspruch_verlauf,
          appStartDate: u.start, eintritt: u.eintritt, initialVacationDays: u.bestand,
        } as unknown as AppUser;
        const posten = (await db.query("select date::text as von from public.time_entries where user_id = $1 and status = 'Urlaub'", [pia.uid])).rows
          .map((e) => ({ von: e.von, tage: tagesAnteil(e.von, true) }));
        const anpassungen = (await db.query('select urlaubsjahr, tage::float from public.urlaubsanspruch_anpassungen where user_id = $1', [pia.uid])).rows;
        const hinweise = (await db.query('select urlaubsjahr, rechtzeitig from public.urlaub_hinweise where user_id = $1', [pia.uid])).rows;
        const regel = mitHinweisen(uebertragsRegel({ urlaubJahresbeginn: tag, urlaubsjahrVerlauf: verlauf }, person), hinweise);
        for (const j of [2026, 2028]) {
          const inDb = (await db.query('select j.urlaubsjahr as jahr, j.offen::float as offen from public.users u, app.urlaub_jahrgaenge(u, $2) j where u.id = $1', [pia.uid, j])).rows;
          const stand = urlaubsStand(person, j, posten, regel, anpassungen);
          if (stand.verfallen > 0) mitVerjaehrung += 1;
          const offen = (g: ReadonlyArray<{ jahr: number; offen: number }>) =>
            g.filter((x) => Math.abs(x.offen) > 0.001).map((x) => `${x.jahr}: ${x.offen.toFixed(2)}`);
          expect(offen(inDb), JSON.stringify({ i, j, verlauf, tag, person, anpassungen, hinweise })).toEqual(offen(stand.jahrgaenge));
        }
      } finally {
        await db.query('rollback');
      }
    }
    expect(mitVerjaehrung).toBeGreaterThan(5);
  }, 120_000);
});

describe('Der Nachtlauf', () => {
  it('weist zu Beginn des Urlaubsjahres auf offenen Urlaub hin, jeden Anlass einmal', async () => {
    expect(await nachziehen('2025-12-31')).toBe(0);
    expect(await nachziehen('2026-01-01')).toBe(2);
    expect(await nachziehen('2026-01-02')).toBe(0);
    expect(await zeilen(pia.uid)).toEqual([
      { urlaubsjahr: 2025, anlass: 'jahr-2026', tage: 25, offen: 25, verjaehrt_am: '2027-12-31', erteilt_am: '2026-01-01', rechtzeitig: true },
    ]);
  });

  it('führt nach, was offen ist; der Hinweis selbst bleibt, wie er war', async () => {
    await admin.from('time_entries').insert(['2026-03-02', '2026-03-03', '2026-03-04'].map((t) => ({ ...buchung(pia, t), status: 'Urlaub', start_time: null, end_time: null })));
    expect(await nachziehen('2026-03-05')).toBe(0);
    expect((await zeilen(pia.uid))[0]).toMatchObject({ tage: 25, offen: 22 });
  });

  it('noch einmal eine Woche vor dem Ende des Vorlaufs', async () => {
    expect(await nachziehen('2027-01-01')).toBe(4); // je Person 2025 und 2026
    expect(await nachziehen('2027-09-22')).toBe(0);
    expect(await nachziehen('2027-09-23')).toBe(2);
    expect((await zeilen(pia.uid)).map((z) => [z.urlaubsjahr, z.anlass, z.rechtzeitig]))
      .toEqual([[2025, 'jahr-2026', true], [2025, 'jahr-2027', true], [2025, 'vorlauf', true], [2026, 'jahr-2027', true]]);
  });

  it('kommt er erst nach der Frist, ist er nicht rechtzeitig — und nichts verjährt', async () => {
    await admin.from('users').update({ app_start_date: '2025-01-01' }).eq('id', genehmigt.uid);
    expect(await nachziehen('2027-11-02')).toBeGreaterThan(0);
    expect((await zeilen(genehmigt.uid)).find((z) => z.urlaubsjahr === 2025)).toMatchObject({ anlass: 'vorlauf', rechtzeitig: false });
    const jahrgaenge = async (uid: string) => (await db.query('select j.urlaubsjahr, j.offen::float from public.users u, app.urlaub_jahrgaenge(u, 2028) j where u.id = $1', [uid])).rows;
    expect((await jahrgaenge(genehmigt.uid))[0]).toEqual({ urlaubsjahr: 2025, offen: 25 });
    expect((await jahrgaenge(pia.uid))[0]).toEqual({ urlaubsjahr: 2025, offen: 0 });
  });

  it('niemand wird erinnert, der ausgeschieden ist, kein Zeitkonto führt oder ohne das Modul Urlaub arbeitet', async () => {
    expect(await zeilen(chef.uid)).toEqual([]);
    await db.query('begin');
    await db.query("update public.users set austritt = '2027-12-01' where id = $1", [max.uid]);
    await db.query('delete from public.urlaub_hinweise where company_id = $1', [B]);
    await nachziehen('2027-12-02');
    const { rows } = await db.query('select distinct user_id from public.urlaub_hinweise where company_id = $1', [B]);
    await db.query('rollback');
    expect(rows.map((r) => r.user_id)).not.toContain(max.uid);
    expect(rows.map((r) => r.user_id)).toContain(pia.uid);
  });
});

describe('Wer sie liest und bestätigt', () => {
  const sieht = async (k: Konto) => {
    clientEinreichen(k.client);
    return new Set((await listUrlaubHinweise(k.betrieb)).map((h) => h.userId));
  };

  it('die Person ihre eigenen, Büro und Entscheidende alle, ein fremder Betrieb keine', async () => {
    expect(await sieht(pia)).toEqual(new Set([pia.uid]));
    for (const k of [buch, chef, genehmigt]) expect(await sieht(k)).toEqual(new Set([pia.uid, max.uid, genehmigt.uid]));
    clientEinreichen(fremd.client);
    expect(await listUrlaubHinweise(B)).toEqual([]);
  });

  it('„Gelesen“ setzt nur die Person selbst, und nur einmal', async () => {
    clientEinreichen(buch.client);
    const [h] = await listUrlaubHinweise(B, pia.uid);
    await urlaubHinweiseGelesen([h.id]);
    clientEinreichen(pia.client);
    expect((await listUrlaubHinweise(B, pia.uid)).find((x) => x.id === h.id)?.gelesenAm ?? null).toBeNull();
    await urlaubHinweiseGelesen([h.id]);
    const erst = (await listUrlaubHinweise(B, pia.uid)).find((x) => x.id === h.id)?.gelesenAm;
    expect(erst).toEqual(expect.any(Number));
    await urlaubHinweiseGelesen([h.id]);
    expect((await listUrlaubHinweise(B, pia.uid)).find((x) => x.id === h.id)?.gelesenAm).toBe(erst);
  });

  it('von Hand schreibt niemand in die Tabelle — auch die Geschäftsführung nicht', async () => {
    const { error } = await chef.client.from('urlaub_hinweise').insert({
      company_id: B, user_id: max.uid, urlaubsjahr: 2025, anlass: 'ausserhalb', tage: 1, offen: 1, verjaehrt_am: '2027-12-31', erteilt_am: '2026-01-01', rechtzeitig: true,
    });
    expect(error?.code).toBe('42501');
    expect((await chef.client.from('urlaub_hinweise').update({ rechtzeitig: true }).eq('company_id', B)).error?.code).toBe('42501');
  });
});

describe('Ein Hinweis außerhalb der App', () => {
  const id = randomUUID();
  const brief = { id, userId: '', urlaubsjahr: 2025, erteiltAm: '2025-11-03', vermerk: 'Brief' };

  it('nur die Geschäftsführung trägt ihn ein; dieselbe Kennung zweimal ist einer', async () => {
    const d = { ...brief, userId: max.uid };
    for (const k of [buch, max, fremd]) {
      clientEinreichen(k.client);
      await expect(urlaubHinweisNachtragen(d)).rejects.toThrow();
    }
    clientEinreichen(chef.client);
    expect(await urlaubHinweisNachtragen(d)).toBe(true);
    expect(await urlaubHinweisNachtragen(d)).toBe(true);
    await expect(urlaubHinweisNachtragen({ ...d, erteiltAm: '2025-12-01' })).rejects.toThrow('anderen Angaben');
    expect((await listUrlaubHinweise(B, max.uid)).filter((h) => h.anlass === 'ausserhalb')).toHaveLength(1);
  });

  it('nicht für die Zukunft und nicht vor dem Urlaubsjahr', async () => {
    clientEinreichen(chef.client);
    await expect(urlaubHinweisNachtragen({ ...brief, id: randomUUID(), userId: max.uid, erteiltAm: '2099-01-01' })).rejects.toThrow('Tag angeben');
    await expect(urlaubHinweisNachtragen({ ...brief, id: randomUUID(), userId: max.uid, erteiltAm: '2024-12-31' })).rejects.toThrow('vor dem Urlaubsjahr');
    await expect(urlaubHinweisNachtragen({ ...brief, id: randomUUID(), userId: max.uid, urlaubsjahr: 2019 })).rejects.toThrow('keinen Urlaub');
  });

  it('entfernt wird nur ein Nachtrag, mit Grund — die Zeile bleibt für die Auskunft', async () => {
    clientEinreichen(chef.client);
    await expect(urlaubHinweisEntfernen(id, 'x')).rejects.toThrow('Grund');
    const vonDerApp = (await listUrlaubHinweise(B, max.uid)).find((h) => h.anlass !== 'ausserhalb')!;
    await expect(urlaubHinweisEntfernen(vonDerApp.id, 'Versehen')).rejects.toThrow('gibt es nicht');
    await urlaubHinweisEntfernen(id, 'Versehen');
    expect((await listUrlaubHinweise(B, max.uid)).some((h) => h.id === id)).toBe(false);
    expect((await admin.from('urlaub_hinweise').select('entfernt_grund').eq('id', id).single()).data).toEqual({ entfernt_grund: 'Versehen' });
  });
});

describe('Das Urlaubsjahr umstellen', () => {
  const N = 'urlaub-umstellen';
  let gf: Konto; let m: Konto;
  beforeAll(async () => {
    await betriebAnlegen(N);
    gf = await konto(N, 'Geschäftsführung', 'uugf');
    m = await konto(N, 'Mitarbeiter', 'uum');
    await admin.from('companies').update({ urlaub_uebertrag: 'stichtag', urlaub_stichtag: '03-31' }).eq('id', N);
  }, 60_000);
  const verlauf = async () => (await getCompany(N))?.urlaubsjahrVerlauf;
  const fest = { art: 'fest' as const, tag: '01-01', grundlage: 'betriebsvereinbarung', vereinbartAm: '2026-01-15' };

  it('nur die Geschäftsführung, und ein fester Tag nur mit Rechtsgrundlage', async () => {
    clientEinreichen(m.client);
    await expect(urlaubsjahrUmstellen({ art: 'arbeitsjahr' })).rejects.toThrow('Geschäftsführung');
    clientEinreichen(gf.client);
    await expect(urlaubsjahrUmstellen({ art: 'fest', tag: '07-01' })).rejects.toThrow('beruht');
    await expect(urlaubsjahrUmstellen({ ...fest, tag: '02-30' })).rejects.toThrow();
  });

  it('der Verlauf lässt sich nicht von Hand schreiben, der Tag und der Vorlauf schon (ältere App-Fassung)', async () => {
    clientEinreichen(gf.client);
    await expect(updateCompany(N, { urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' }] })).rejects.toThrow();
    await updateCompany(N, { urlaubJahresbeginn: '01-01', urlaubHinweisVorlauf: 4 });
    expect(await getCompany(N)).toMatchObject({ urlaubsjahrVerlauf: [], urlaubHinweisVorlauf: 4 });
  });

  it('ohne genehmigten Urlaub gilt die Wahl von Anfang an; „nur prüfen“ ändert nichts', async () => {
    clientEinreichen(gf.client);
    expect(await urlaubsjahrUmstellen({ art: 'arbeitsjahr', nurPruefen: true })).toBe('von_anfang');
    expect(await verlauf()).toEqual([]);
    expect(await urlaubsjahrUmstellen({ art: 'arbeitsjahr' })).toBe('von_anfang');
    // Mit dem Arbeitsjahr gibt es keinen gemeinsamen Tag zum Erinnern mehr.
    expect(await getCompany(N)).toMatchObject({ urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' }], urlaubUebertrag: 'verjaehrung' });
    expect(await urlaubsjahrUmstellen(fest)).toBe('von_anfang');
    expect(await getCompany(N)).toMatchObject({ urlaubsjahrVerlauf: [], urlaubsjahrGrundlage: 'betriebsvereinbarung', urlaubsjahrVereinbartAm: '2026-01-15' });
  });

  it('mit gebuchtem Urlaub gilt sie ab heute; sofort zurückgenommen bleibt keine Spur', async () => {
    await admin.from('time_entries').insert({ ...buchung(m, '2026-06-01'), status: 'Urlaub', start_time: null, end_time: null });
    clientEinreichen(gf.client);
    expect(await urlaubsjahrUmstellen({ art: 'arbeitsjahr' })).toBe('umgestellt');
    expect(await verlauf()).toEqual([{ ab: null, art: 'fest', tag: '01-01' }, { ab: expect.stringMatching(/^\d{4}-/), art: 'arbeitsjahr' }]);
    expect(await urlaubsjahrUmstellen({ art: 'arbeitsjahr' })).toBe('bleibt');
    expect(await urlaubsjahrUmstellen(fest)).toBe('zurueckgenommen');
    expect(await verlauf()).toEqual([]);
  });

  it('hat schon jemand ein Jahr unter der neuen Regel begonnen, ist der Weg zurück eine zweite Umstellung', async () => {
    clientEinreichen(gf.client);
    await urlaubsjahrUmstellen({ art: 'arbeitsjahr' });
    // Als wäre vor einem Jahr umgestellt worden: seither hatte jede Person ihren Jahrestag.
    await db.query("select set_config('app.urlaubsjahr_eigen', 'an', false)");
    await db.query(`update public.companies set urlaubsjahr_verlauf = jsonb_set(urlaubsjahr_verlauf, '{1,ab}', to_jsonb((current_date - 400)::text)) where id = $1`, [N]);
    await db.query("select set_config('app.urlaubsjahr_eigen', '', false)");
    await admin.from('users').update({ eintritt: '2020-05-18' }).eq('id', m.uid);
    expect(await urlaubsjahrUmstellen(fest)).toBe('umgestellt');
    expect(await verlauf()).toHaveLength(3);
  });

  it('ein neuer Betrieb beginnt mit dem Arbeitsjahr — die gesetzliche Regel', async () => {
    const { rows } = await db.query("select pg_get_functiondef('public.betrieb_anlegen(text,text,uuid,text,text,uuid)'::regprocedure) as f");
    expect(rows[0].f).toContain(`[{"ab": null, "art": "arbeitsjahr"}]`);
  });
});
