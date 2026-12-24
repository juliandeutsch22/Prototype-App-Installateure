/**
 * SONDERURLAUB FÜR JEMANDEN EINTRAGEN (Durchsicht 23.11.2026, Z-9) — gegen
 * den laufenden Stapel: wer darf, was im Zeitkonto entsteht, dass die Regeln
 * von `freistellung_entscheiden` gelten, und die eigenen Anlässe.
 *
 * GEGENPROBE: ohne `20261228045000` gibt es weder die Funktion noch die
 * eigenen Anlässe; die Fälle „gleich geblieben“ sind beide Male grün.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'frei-fuer';
const EIGENER = 'eigen_kindhochzeit';

let chefin: Konto;
let buch: Konto;
let pl: Konto;
let anna: Konto;
let bert: Konto;
let still: Konto;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'chefin');
  buch = await konto(BETRIEB, 'Buchhaltung', 'buch');
  pl = await konto(BETRIEB, 'Projektleiter', 'pl');
  anna = await konto(BETRIEB, 'Mitarbeiter', 'anna');
  bert = await konto(BETRIEB, 'Mitarbeiter', 'bert');
  still = await konto(BETRIEB, 'Mitarbeiter', 'still');
  await admin.from('users').update({ weekly_target_hours: 40, work_days: [1, 2, 3, 4, 5], eintritt: '2020-01-15' })
    .in('id', [anna.uid, bert.uid, still.uid]);
  await admin.from('users').update({ active: false }).eq('id', still.uid);
}, 120_000);

afterAll(async () => {
  await admin.from('companies').update({ freistellung_anlaesse: null }).eq('id', BETRIEB);
});

interface Eintrag {
  art?: string; anlass?: string | null; ereignis?: string | null; von: string; bis?: string;
  zeitVon?: string; zeitBis?: string; notiz?: string; rest?: Record<string, unknown>;
}
const werte = (a: Eintrag) => ({
  p_art: a.art ?? 'dienstverhinderung', p_anlass: a.anlass ?? null, p_ereignis: a.ereignis ?? null,
  p_von: a.von, p_bis: a.bis ?? a.von, p_zeit_von: a.zeitVon ?? null, p_zeit_bis: a.zeitBis ?? null,
  p_notiz: a.notiz ?? null,
});
const eintragen = (k: Konto, fuer: Konto, a: Eintrag) =>
  k.client.rpc('freistellung_eintragen', { p_user: fuer.uid, ...werte(a), ...a.rest });
const beantragen = (k: Konto, a: Eintrag) => k.client.rpc('freistellung_beantragen', werte(a));

async function tage(id: string) {
  const { data } = await admin.from('time_entries').select('date, status, start_time, end_time').eq('freistellung_id', id).order('date');
  return data ?? [];
}
const antraege = async (k: Konto) =>
  (await admin.from('freistellungen').select('id').eq('user_id', k.uid)).data?.length ?? 0;

describe('Das Büro trägt für jemanden ein', () => {
  it('der Todesfall: zwei Tage stehen bestätigt im Zeitkonto, mit „vom Büro“ und wer es war', async () => {
    const { data, error } = await eintragen(buch, anna, { anlass: 'tod_eltern', ereignis: '2026-03-01', von: '2026-03-02', bis: '2026-03-03' });
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: 'Bestätigt', angelegt: 2, uebersprungen: 0, ueber: 0 });
    expect(await tage(data.id)).toMatchObject([
      { date: '2026-03-02', status: 'Dienstverhinderung' }, { date: '2026-03-03', status: 'Dienstverhinderung' },
    ]);
    const { data: f } = await admin.from('freistellungen').select('*').eq('id', data.id).single();
    expect(f).toMatchObject({
      user_id: anna.uid, status: 'Bestätigt', vom_buero: true, anlass_name: null,
      entschieden_von_uid: buch.uid, bestaetigt_von_uid: buch.uid,
    });
    // Die Person liest ihren Eintrag, Kollegen und Projektleitung nicht.
    expect((await anna.client.from('freistellungen').select('id').eq('id', data.id)).data).toHaveLength(1);
    expect((await bert.client.from('freistellungen').select('id').eq('id', data.id)).data).toHaveLength(0);
    expect((await pl.client.from('freistellungen').select('id').eq('id', data.id)).data).toHaveLength(0);
  });

  it('auch für ein stillgelegtes Konto — Freistellung in der Kündigungsfrist, ohne Kontingent', async () => {
    const { data, error } = await eintragen(buch, still, { anlass: 'bezahlte_freistellung', von: '2026-03-02', bis: '2026-03-27' });
    expect(error).toBeNull();
    expect(data).toMatchObject({ angelegt: 20, ueber: 0 });
    const { data: f } = await admin.from('freistellungen').select('ereignis_datum').eq('id', data.id).single();
    expect(f!.ereignis_datum).toBe('2026-03-02');
  });

  it('eine bezahlte Freistellung geht auch stundenweise, zweimal am selben Tag ohne Freigabe der Spitze', async () => {
    const eins = await eintragen(buch, bert, { anlass: 'bezahlte_freistellung', von: '2026-03-05', zeitVon: '08:00', zeitBis: '10:00' });
    const zwei = await eintragen(buch, bert, { anlass: 'bezahlte_freistellung', von: '2026-03-05', zeitVon: '14:00', zeitBis: '16:00' });
    expect([eins.error, zwei.error]).toEqual([null, null]);
  });

  it('Pflegefreistellung und Arztbesuch gehen denselben Weg', async () => {
    const pflege = await eintragen(buch, anna, { art: 'pflegefreistellung', von: '2026-03-09' });
    expect(pflege.error).toBeNull();
    expect(await tage(pflege.data.id)).toMatchObject([{ status: 'Pflegefreistellung' }]);
    // Der Betrieb verlangt die Arztbestätigung (ab Werk): ohne Haken nicht, und kein Antrag bleibt stehen.
    const vorher = await antraege(anna);
    const ohne = await eintragen(buch, anna, { anlass: 'arztbesuch', von: '2026-03-10', zeitVon: '08:00', zeitBis: '10:00' });
    expect(ohne.error?.message).toMatch(/verlangt für Arztbesuche eine Bestätigung/);
    expect(await antraege(anna)).toBe(vorher);
    const mit = await eintragen(buch, anna, { anlass: 'arztbesuch', von: '2026-03-10', zeitVon: '08:00', zeitBis: '10:00', rest: { p_nachweis_geprueft: true } });
    expect(mit.error).toBeNull();
    expect(mit.data.angerechnet).toBe(120);
  });
});

describe('Wer darf', () => {
  it('Monteur und Projektleitung nicht für andere, niemand für sich selbst', async () => {
    const a = { anlass: 'geburt', ereignis: '2026-04-01', von: '2026-04-01' };
    for (const k of [bert, pl]) {
      const { error } = await eintragen(k, anna, a);
      expect(error?.code, k.uid).toBe('42501');
      expect(error?.message).toMatch(/tragen Büro, Geschäftsführung oder Administration ein/);
    }
    for (const k of [buch, chefin]) {
      const { error } = await eintragen(k, k, a);
      expect(error?.message).toMatch(/Für sich selbst stellt man einen Antrag/);
    }
    expect(await tage('00000000-0000-0000-0000-000000000000')).toEqual([]);
    expect((await admin.from('time_entries').select('id').eq('company_id', BETRIEB).eq('date', '2026-04-01')).data).toEqual([]);
  });

  it('unbezahlten Urlaub nur die Spitze — mit der Kürzung des Anspruchs', async () => {
    const a = { art: 'unbezahlt', von: '2026-05-04', bis: '2026-05-29' };
    expect((await eintragen(buch, bert, a)).error?.message).toMatch(/Unbezahlten Urlaub tragen Geschäftsführung oder Administration ein/);
    const { data, error } = await eintragen(chefin, bert, { ...a, rest: { p_kuerzung: [{ urlaubsjahr: 2026, tage: 1.78 }] } });
    expect(error).toBeNull();
    const { data: k } = await admin.from('urlaubsanspruch_anpassungen').select('tage').eq('freistellung_id', data.id);
    expect(k).toEqual([{ tage: -1.78 }]);
  });

  it('niemanden aus einem fremden Betrieb', async () => {
    await betriebAnlegen(`${BETRIEB}-b`);
    const fremd = await konto(`${BETRIEB}-b`, 'Mitarbeiter', 'fremd');
    expect((await eintragen(chefin, fremd, { anlass: 'geburt', ereignis: '2026-04-01', von: '2026-04-01' })).error?.message)
      .toMatch(/gibt es im Betrieb nicht/);
  }, 60_000);
});

describe('Es gelten die Regeln des Entscheidens — und bei einer Ablehnung bleibt nichts stehen', () => {
  it('über dem Kontingent braucht es die Wahl; als Urlaub bucht es Urlaub', async () => {
    const a = { anlass: 'tod_geschwister', ereignis: '2026-06-01', von: '2026-06-02', bis: '2026-06-03' };
    const vorher = await antraege(anna);
    const ohne = await eintragen(chefin, anna, a);
    expect(ohne.error?.message).toMatch(/Mehr Tage als vorgesehen \(1 darüber\)/);
    expect(await antraege(anna)).toBe(vorher);
    const mit = await eintragen(chefin, anna, { ...a, rest: { p_ueber_kontingent: 'urlaub' } });
    expect(mit.error).toBeNull();
    expect(mit.data).toMatchObject({ ueber: 1, alsUrlaub: 1 });
    expect((await tage(mit.data.id)).map((t) => t.status)).toEqual(['Dienstverhinderung', 'Urlaub']);
  });

  it('geteilt bestätigt nur die Spitze', async () => {
    const a = { anlass: 'geburt', ereignis: '2026-07-01' };
    expect((await eintragen(buch, anna, { ...a, von: '2026-07-01' })).error).toBeNull();
    const zweiter = { ...a, von: '2026-07-08', notiz: 'Auf Wunsch geteilt' };
    expect((await eintragen(buch, anna, zweiter)).error?.message).toMatch(/geteilter Sonderurlaub/);
    expect((await eintragen(chefin, anna, zweiter)).error).toBeNull();
  });

  it('das Zurücknehmen entfernt die Tage wie bei jedem Antrag', async () => {
    const { data } = await eintragen(buch, bert, { anlass: 'geburt', ereignis: '2026-08-03', von: '2026-08-03' });
    const weg = await buch.client.rpc('freistellung_entscheiden', { p_id: data.id, p_entscheidung: 'Storniert', p_grund: 'Falsche Person' });
    expect(weg.error).toBeNull();
    expect(await tage(data.id)).toEqual([]);
  });
});

describe('Eigene Anlässe des Betriebs', () => {
  it('zählen mit ihrem Kontingent, auch beim eigenen Antrag; der Name bleibt am Antrag', async () => {
    const anlaesse = { wohnungswechsel: 3, [EIGENER]: { name: 'Hochzeit eines Kindes', tage: 1 }, eigen_blut: { name: 'Blutspende' } };
    expect((await chefin.client.from('companies').update({ freistellung_anlaesse: anlaesse }).eq('id', BETRIEB)).error).toBeNull();

    const { data: id, error } = await beantragen(bert, { anlass: EIGENER, ereignis: '2026-09-05', von: '2026-09-07', bis: '2026-09-08' });
    expect(error).toBeNull();
    const { data: f } = await admin.from('freistellungen').select('anlass_name, vom_buero, status').eq('id', id).single();
    expect(f).toEqual({ anlass_name: 'Hochzeit eines Kindes', vom_buero: false, status: 'Beantragt' });
    const zuviel = await chefin.client.rpc('freistellung_entscheiden', { p_id: id, p_entscheidung: 'Bestätigt' });
    expect(zuviel.error?.message).toMatch(/Mehr Tage als vorgesehen \(1 darüber\)/);

    // Ohne Tage: die notwendige Zeit, also auch stundenweise; mit Tagen nur ganztägig.
    expect((await eintragen(buch, bert, { anlass: 'eigen_blut', ereignis: '2026-09-15', von: '2026-09-15', zeitVon: '08:00', zeitBis: '11:00' })).error).toBeNull();
    expect((await eintragen(buch, bert, { anlass: EIGENER, ereignis: '2026-09-16', von: '2026-09-16', zeitVon: '08:00', zeitBis: '11:00' })).error?.message)
      .toMatch(/Stundenweise geht nur bei einem Anlass mit der notwendigen Zeit/);
  });

  it('Unsinn nimmt die Einstellung nicht an', async () => {
    for (const falsch of [
      { eigen_x1y2: { name: '', tage: 1 } }, { eigen_x1y2: { tage: 1 } }, { eigen_x1y2: { name: 'Umzug', tage: 0 } },
      { eigen_x1y2: { name: 'Umzug', tage: 1.5 } }, { eigen_x1y2: { name: 'Umzug', tage: '2' } }, { eigen_x1y2: 3 },
      { eigen_x1y2: { name: 'Umzug', mehr: true } }, { hochzeit: { name: 'x', tage: 1 } }, { erfunden: 2 },
    ]) {
      const { error } = await chefin.client.from('companies').update({ freistellung_anlaesse: falsch }).eq('id', BETRIEB);
      expect(error, JSON.stringify(falsch)).not.toBeNull();
    }
  });

  it('ein Anlass, den es im Betrieb nicht gibt, bleibt abgewiesen', async () => {
    expect((await beantragen(anna, { anlass: 'eigen_gibtsnicht', ereignis: '2026-10-01', von: '2026-10-01' })).error?.message)
      .toMatch(/Bitte den Anlass wählen/);
  });
});

describe('Gleich geblieben', () => {
  it('der eigene Antrag wartet auf die Bestätigung und bucht noch nichts', async () => {
    const { data: id, error } = await beantragen(anna, { anlass: 'hochzeit', ereignis: '2026-10-09', von: '2026-10-12', bis: '2026-10-14' });
    expect(error).toBeNull();
    expect((await admin.from('freistellungen').select('status').eq('id', id).single()).data!.status).toBe('Beantragt');
    expect(await tage(id)).toEqual([]);
  });

  it('die bezahlte Freistellung kann niemand beantragen', async () => {
    expect((await beantragen(anna, { anlass: 'bezahlte_freistellung', ereignis: '2026-10-20', von: '2026-10-20' })).error).not.toBeNull();
  });

  it('die Projektleitung liest keinen Anlass — auch nicht den Namen eines eigenen', async () => {
    const { data } = await pl.client.from('freistellungen').select('*');
    expect(data).toEqual([]);
    const { data: abw, error } = await pl.client.rpc('wochenplan_abwesend', { p_von: '2026-09-14', p_bis: '2026-09-20' });
    expect(error).toBeNull();
    expect(JSON.stringify(abw ?? [])).not.toMatch(/Blutspende|eigen_/);
  });
});
