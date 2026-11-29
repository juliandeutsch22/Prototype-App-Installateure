/**
 * URLAUB GENEHMIGEN UND KÜRZEN MIT DEN ARBEITSTAGEN ZUM DATUM (Z-2,
 * Durchsicht 23.11.2026).
 *
 * `20261116020000` stellte `urlaub_entscheiden` per Textersatz auf
 * `app.urlaubstage_person` um; `20261116030000` definierte die Funktion danach
 * mit dem alten Rumpf neu und verwarf das still. `urlaub_kuerzen` rechnete von
 * Anfang an mit den heutigen Arbeitstagen (`users.work_days`). Nachgestellt:
 * heute Mo–Fr, ab 1.1. Mo–Do, Antrag 4.–8.1. → die Datenbank bucht auch den
 * Freitag; die Maske sagte drei Tage.
 *
 * Gemessen wird gegen die Vorschau der App (`urlaubsTage` mit Verlauf) — die
 * Zahl, die die Person beim Antrag sieht.
 *
 * GEGENPROBE (gesehen am 29.11.2026): ohne
 * `20261130010000_urlaub_tage_nach_verlauf.sql` sind „genehmigen“,
 * „umgekehrt“, „kürzen“, „Tag ohne Soll“ und „die Abfrage für den Bestand“ rot;
 * „ohne Verlauf“ und „unter dem Fehler gebuchter Tag lässt sich streichen“ sind
 * in beiden Fassungen grün und halten fest, was gleich bleiben muss (der
 * zweite wäre mit einem bloßen Umstellen auf den Verlauf rot).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { urlaubsTage } from '@/lib/time';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = `urlaub-verlauf-${crypto.randomUUID().slice(0, 6)}`;

let chefin: Konto;
let vierTage: Konto;   // heute Mo–Fr, ab 1.1.2027 Mo–Do
let fuenfTage: Konto;  // heute Mo–Mi, ab 1.3.2027 Mo–Fr
let ohneVerlauf: Konto;

async function pflicht<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'uv-chefin');
  vierTage = await konto(BETRIEB, 'Mitarbeiter', 'uv-vier');
  fuenfTage = await konto(BETRIEB, 'Mitarbeiter', 'uv-fuenf');
  ohneVerlauf = await konto(BETRIEB, 'Mitarbeiter', 'uv-ohne');
  for (const [k, tage] of [[vierTage, [1, 2, 3, 4, 5]], [fuenfTage, [1, 2, 3]], [ohneVerlauf, [1, 2, 3, 4, 5]]] as const) {
    await pflicht(admin.from('users').update({
      work_days: tage, weekly_target_hours: tage.length * 8, app_start_date: '2026-01-01', eintritt: '2026-01-01',
    }).eq('id', k.uid));
  }
  await pflicht(chefin.client.rpc('arbeitszeit_aendern', {
    p_user: vierTage.uid, p_ab: '2027-01-01', p_wochenstunden: 32, p_arbeitstage: [1, 2, 3, 4],
  }));
  await pflicht(chefin.client.rpc('arbeitszeit_aendern', {
    p_user: fuenfTage.uid, p_ab: '2027-03-01', p_wochenstunden: 40, p_arbeitstage: [1, 2, 3, 4, 5],
  }));
}, 120_000);

/** Die Tage, die die App beim Antrag nennt — mit dem Verlauf der Person. */
async function vorschau(k: Konto, von: string, bis: string): Promise<string[]> {
  const z = await pflicht(admin.from('users')
    .select('work_days, arbeitszeit_verlauf, weekly_target_hours, tagessoll').eq('id', k.uid).single());
  const u = z as { work_days: number[]; arbeitszeit_verlauf: never; weekly_target_hours: number; tagessoll: never };
  return urlaubsTage({
    workDays: u.work_days, arbeitszeitVerlauf: u.arbeitszeit_verlauf,
    weeklyTargetHours: u.weekly_target_hours, tagessoll: u.tagessoll,
  }, von, bis);
}

async function beantragt(k: Konto, von: string, bis: string): Promise<string> {
  const z = await pflicht(admin.from('vacations').insert({
    company_id: BETRIEB, user_id: k.uid, user_name: 'Person', von, bis, tage: 1, status: 'Beantragt', art: 'Urlaub',
  }).select('id').single());
  return (z as { id: string }).id;
}

const entscheiden = (id: string, entscheidung: 'Genehmigt' | 'Storniert') =>
  chefin.client.rpc('urlaub_entscheiden', {
    p_antrag: id, p_entscheidung: entscheidung, p_grund: entscheidung === 'Storniert' ? 'Wird gebraucht' : '',
    p_entscheider_name: 'Chefin',
  });

const kuerzen = (id: string, von: string, bis: string, streichen: string[] = []) =>
  chefin.client.rpc('urlaub_kuerzen', {
    p_antrag: id, p_von: von, p_bis: bis, p_streichen: streichen, p_grund: 'Wird gebraucht', p_name: 'Chefin',
  });

async function gebucht(id: string): Promise<string[]> {
  const z = await pflicht(admin.from('time_entries').select('date').eq('vacation_id', id).order('date'));
  return (z as Array<{ date: string }>).map((e) => e.date);
}

async function tage(id: string): Promise<number> {
  const z = await pflicht(admin.from('vacations').select('tage').eq('id', id).single());
  return Number((z as { tage: number }).tage);
}

describe('Urlaub mit den Arbeitstagen zum Datum (Z-2)', () => {
  it('genehmigen über den Tag der vorgemerkten Änderung: Tage wie in der Vorschau der App', async () => {
    // Mo 4.1. – Fr 8.1.2027; 6.1. ist Feiertag, ab 1.1. arbeitet sie Mo–Do.
    const erwartet = await vorschau(vierTage, '2027-01-04', '2027-01-08');
    expect(erwartet).toEqual(['2027-01-04', '2027-01-05', '2027-01-07']);
    const id = await beantragt(vierTage, '2027-01-04', '2027-01-08');
    const { error } = await entscheiden(id, 'Genehmigt');
    expect(error).toBeNull();
    expect(await gebucht(id)).toEqual(erwartet);
    expect(await tage(id)).toBe(3);

    // Zurücknehmen räumt genau diese Tage wieder ab.
    expect((await entscheiden(id, 'Storniert')).error).toBeNull();
    expect(await gebucht(id)).toEqual([]);
  });

  it('umgekehrt (heute Mo–Mi, ab März Mo–Fr): auch Donnerstag und Freitag werden gebucht', async () => {
    const erwartet = await vorschau(fuenfTage, '2027-03-08', '2027-03-12');
    expect(erwartet).toHaveLength(5);
    const id = await beantragt(fuenfTage, '2027-03-08', '2027-03-12');
    expect((await entscheiden(id, 'Genehmigt')).error).toBeNull();
    expect(await gebucht(id)).toEqual(erwartet);
    expect(await tage(id)).toBe(5);

    // Den Donnerstag einzeln streichen: ein Arbeitstag nach dem Verlauf.
    const { error } = await kuerzen(id, '2027-03-08', '2027-03-12', ['2027-03-11']);
    expect(error).toBeNull();
    const { data } = await admin.from('vacations').select('id, von, bis, tage')
      .eq('user_id', fuenfTage.uid).eq('status', 'Genehmigt').gte('von', '2027-03-01').order('von');
    expect((data ?? []).map((v) => [v.von, v.bis, Number(v.tage)])).toEqual([
      ['2027-03-08', '2027-03-10', 3], ['2027-03-12', '2027-03-12', 1],
    ]);
  });

  it('kürzen: die bleibenden Tage stimmen mit der Vorschau', async () => {
    const id = await beantragt(vierTage, '2027-01-11', '2027-01-15');
    expect((await entscheiden(id, 'Genehmigt')).error).toBeNull();
    expect(await gebucht(id)).toEqual(await vorschau(vierTage, '2027-01-11', '2027-01-15'));
    const { error } = await kuerzen(id, '2027-01-11', '2027-01-13');
    expect(error).toBeNull();
    const erwartet = await vorschau(vierTage, '2027-01-11', '2027-01-13');
    expect(await gebucht(id)).toEqual(erwartet);
    expect(await tage(id)).toBe(erwartet.length);
  });

  it('bleibt gleich: ein unter dem Fehler gebuchter Tag lässt sich weiter einzeln streichen', async () => {
    // So sah ein Antrag aus, der zwischen 16.11. und der Korrektur genehmigt
    // wurde: der Freitag steht im Zeitkonto, obwohl an ihm kein Soll gilt.
    const id = await beantragt(vierTage, '2027-01-18', '2027-01-22');
    expect((await entscheiden(id, 'Genehmigt')).error).toBeNull();
    await pflicht(admin.from('time_entries').insert({
      id: crypto.randomUUID(), company_id: BETRIEB, user_id: vierTage.uid, user_name: 'Person', date: '2027-01-22',
      status: 'Urlaub', vacation_id: id,
    }));
    const { error } = await kuerzen(id, '2027-01-18', '2027-01-22', ['2027-01-22']);
    expect(error).toBeNull();
    expect(await gebucht(id)).toEqual(['2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21']);
  });

  it('ein Tag ohne Soll nach dem Verlauf und ohne Zeile des Antrags wird nicht gestrichen', async () => {
    const id = await beantragt(vierTage, '2027-01-25', '2027-01-29');
    expect((await entscheiden(id, 'Genehmigt')).error).toBeNull();
    const { error } = await kuerzen(id, '2027-01-25', '2027-01-29', ['2027-01-29']);
    expect(error?.message).toMatch(/kein Urlaubstag/);
  });

  it('bleibt gleich: ohne Verlauf dieselben Tage wie mit den Arbeitstagen der Person', async () => {
    const id = await beantragt(ohneVerlauf, '2027-02-01', '2027-02-05');
    expect((await entscheiden(id, 'Genehmigt')).error).toBeNull();
    expect(await gebucht(id)).toEqual(['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05']);
    expect(await vorschau(ohneVerlauf, '2027-02-01', '2027-02-05')).toEqual(await gebucht(id));
  });

  it('die Abfrage für den Bestand nennt abweichende Anträge — und schreibt nichts um', async () => {
    // Ein Antrag mit dem Fehler: Freitag 5.2. gebucht, obwohl ab 1.1. Mo–Do gilt.
    const id = await beantragt(vierTage, '2027-02-01', '2027-02-05');
    expect((await entscheiden(id, 'Genehmigt')).error).toBeNull();
    await pflicht(admin.from('time_entries').insert({
      id: crypto.randomUUID(), company_id: BETRIEB, user_id: vierTage.uid, user_name: 'Person', date: '2027-02-05',
      status: 'Urlaub', vacation_id: id,
    }));
    const vorher = await gebucht(id);

    // Nur für den Betreiber (Dienstschlüssel), nicht für Konten.
    const { error: verboten } = await chefin.client.rpc('urlaub_abweichungen_seit_z2');
    expect(verboten).not.toBeNull();

    const zeilen = await pflicht(admin.rpc('urlaub_abweichungen_seit_z2')) as Array<{
      company_id: string; antrag: string; zu_viel: string[]; fehlend: string[];
    }>;
    const eigene = zeilen.filter((z) => z.company_id === BETRIEB);
    expect(eigene.find((z) => z.antrag === id)).toMatchObject({ zu_viel: ['2027-02-05'], fehlend: [] });
    // Richtig gebuchte Anträge (alle übrigen dieses Betriebs) stehen nicht darin.
    expect(eigene.map((z) => z.antrag)).toEqual([id]);
    expect(await gebucht(id)).toEqual(vorher);
  });
});
