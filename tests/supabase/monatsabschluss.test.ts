/**
 * MONATSABSCHLUSS DER ZEITEN (Durchsicht 15.11.2026, Z6 + F3, E1) gegen die
 * Datenbank. Nachgestellt: ein Monteur ändert und löscht eine Buchung eines
 * alten Monats, auch nach dem Lohnexport. Mit Abschluss geht das nicht mehr
 * — von niemandem; der Korrekturantrag setzt weiter um, das Büro öffnet mit
 * Grund wieder. Aus = wie bisher.
 */
import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = `abschluss-${randomUUID().slice(0, 6)}`;
let buero: Konto;
let chefin: Konto;
let monteur: Konto;
const OKTOBER = '2026-10-14';
let eintragId: string;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  buero = await konto(BETRIEB, 'Buchhaltung', 'ma-buero');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'ma-chefin');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'ma-monteur');
  await admin.from('users').update({ app_start_date: '2026-01-01', eintritt: '2026-01-01' }).eq('id', monteur.uid);
  eintragId = randomUUID();
  const { error } = await admin.from('time_entries').insert({
    id: eintragId, company_id: BETRIEB, user_id: monteur.uid, user_name: 'Monteur', date: OKTOBER,
    status: 'Anwesend', start_time: '07:00', end_time: '15:30', break_duration: 30,
  });
  if (error) throw new Error(error.message);
  await admin.from('companies').update({ modules: { 'zeiterfassung.korrekturantraege': true } }).eq('id', BETRIEB);
}, 60_000);

const aendern = (k: Konto, ende: string) => k.client.from('time_entries').update({ end_time: ende }).eq('id', eintragId).select('id');

describe('Monatsabschluss', () => {
  it('bleibt gleich: ausgeschaltet ändert der Monteur seinen Oktober wie bisher', async () => {
    const { data, error } = await aendern(monteur, '16:00');
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it('ausgeschaltet lässt sich kein Monat abschließen', async () => {
    const { error } = await buero.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-10-01' });
    expect(error?.code).toBe('22023');
  });

  it('der Monteur schließt nicht ab', async () => {
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', BETRIEB);
    const { error } = await monteur.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-10-01' });
    expect(error?.code).toBe('42501');
  });

  it('abgeschlossen: weder Monteur noch Büro ändern, löschen oder buchen im Oktober', async () => {
    const { error } = await buero.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-10-01' });
    expect(error).toBeNull();
    expect((await aendern(monteur, '17:00')).error?.code).toBe('23514');
    expect((await aendern(buero, '17:00')).error?.code).toBe('23514');
    const loeschen = await monteur.client.from('time_entries').delete().eq('id', eintragId);
    expect(loeschen.error?.code).toBe('23514');
    const neu = await monteur.client.from('time_entries').insert({
      id: randomUUID(), company_id: BETRIEB, user_id: monteur.uid, user_name: 'Monteur', date: '2026-10-15',
      status: 'Anwesend', start_time: '07:00', end_time: '12:00', break_duration: 0,
    });
    expect(neu.error?.code).toBe('23514');
    expect(neu.error?.message).toMatch(/abgeschlossen — Änderungen nur über einen Korrekturantrag/);
  });

  it('der Korrekturantrag setzt im abgeschlossenen Monat um', async () => {
    const antrag = randomUUID();
    const { error: f1 } = await monteur.client.rpc('zeit_korrektur_beantragen', { p_id: antrag, p_eintrag: eintragId, p_wunsch: 'Ende 15:00' });
    expect(f1).toBeNull();
    const { error: f2 } = await buero.client.rpc('zeit_korrektur_entscheiden', {
      p_id: antrag, p_stand: 'umgesetzt', p_grund: 'passt', p_eintrag: { end_time: '15:00' },
    });
    expect(f2).toBeNull();
    const { data } = await admin.from('time_entries').select('end_time').eq('id', eintragId).single();
    expect(data!.end_time).toBe('15:00:00');
  });

  it('eine Arbeitszeit ab einem Tag im abgeschlossenen Monat wird abgewiesen', async () => {
    const { error } = await chefin.client.rpc('arbeitszeit_aendern', {
      p_user: monteur.uid, p_ab: '2026-10-20', p_wochenstunden: 30, p_arbeitstage: [1, 2, 3, 4, 5],
    });
    expect(error?.code).toBe('23514');
  });

  it('wieder öffnen nur mit Grund — danach geht es wieder, und der Verlauf hält beides fest', async () => {
    expect((await buero.client.rpc('zeit_monat_oeffnen', { p_monat: '2026-10-01', p_grund: '' })).error?.code).toBe('22023');
    expect((await buero.client.rpc('zeit_monat_oeffnen', { p_monat: '2026-10-01', p_grund: 'Nachtrag Krankenstand' })).error).toBeNull();
    expect((await aendern(monteur, '15:30')).error).toBeNull();
    const { data } = await monteur.client.from('zeit_monatsabschluesse').select('aktion, grund').eq('company_id', BETRIEB).order('am');
    expect(data).toEqual([{ aktion: 'abgeschlossen', grund: null }, { aktion: 'geoeffnet', grund: 'Nachtrag Krankenstand' }]);
  });

  it('der laufende Monat lässt sich nicht abschließen', async () => {
    const heute = new Date();
    const erster = `${heute.getFullYear()}-${String(heute.getMonth() + 1).padStart(2, '0')}-01`;
    const { error } = await buero.client.rpc('zeit_monat_abschliessen', { p_monat: erster });
    expect(error?.code).toBe('22023');
  });

  it('die Datenauskunft des Büros nennt, welche Monate es abgeschlossen und geöffnet hat', async () => {
    const { data, error } = await chefin.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: buero.uid });
    expect(error).toBeNull();
    const d = (data as { daten: Record<string, Array<{ aktion: string }>> }).daten;
    expect(d.zeit_monatsabschluesse.map((z) => z.aktion)).toEqual(['abgeschlossen', 'geoeffnet']);
  });
});

/*
  DER ABSCHLUSS SCHÜTZT DIE ARBEITSZEITAUFZEICHNUNG, NICHT DEN VERRECHNUNGSSTAND
  (Z-1, N-Z-1, Entscheidung E-B1 — Durchsicht 23.11.2026).

  Nachgestellt: Oktober abgeschlossen, danach Regierechnung über Oktober-
  stunden → „Der Monat 10/2026 ist abgeschlossen“. Ebenso Storno, Storno
  aufheben, Baustelle umnummern und „Einstufung ändern“ (der Auslöser
  `users_satz_nachziehen` leert `satz` an allen unverrechneten Buchungen).

  GEGENPROBE: ohne `20261130011000_monatsabschluss_verrechnung.sql` sind
  „ausstellen“, „stornieren und aufheben“, „umnummern“, „derselben
  Transaktion“ (dort scheitert schon das Umnummern), „Einstufung“ und
  „Lehrbeginn“ rot (23514). Die „bleibt gleich“-Fälle sind in beiden
  Fassungen abgewiesen bzw. gleich; „der Monteur setzt den Verrechnungsstand
  nicht“ wird heute schon vom Abschluss (23514) abgewiesen, danach von der
  Rollenprüfung (42501) — geprüft ist der Code nach der Migration.
*/
describe('Monatsabschluss und Verrechnung (Z-1, N-Z-1)', () => {
  const B = `abschluss-verr-${randomUUID().slice(0, 6)}`;
  let buch: Konto;
  let chefin: Konto;
  let monteur: Konto;
  let lehrling: Konto;
  let db: Client;
  const ids = {
    abend: randomUUID(), tag: randomUUID(), lehre: randomUUID(), umnummern: randomUUID(),
    gleicheTransaktion: randomUUID(), november: randomUUID(),
  };
  let projektUmnummern: string;
  let projektTransaktion: string;
  let rechnung = '';
  // Ein vergangener Monat, der offen bleibt — das Gegenstück zum Oktober.
  const NOVEMBER = '2026-11-03';

  const zeile = async (id: string) =>
    (await db.query('select to_jsonb(t) as z from public.time_entries t where id = $1', [id])).rows[0].z as Record<string, unknown>;
  const ohne = (z: Record<string, unknown>, ...spalten: string[]) =>
    Object.fromEntries(Object.entries(z).filter(([k]) => !spalten.includes(k)));

  beforeAll(async () => {
    db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
    await db.connect();
    await betriebAnlegen(B);
    buch = await konto(B, 'Buchhaltung', 'mv-buch');
    chefin = await konto(B, 'Geschäftsführung', 'mv-chefin');
    monteur = await konto(B, 'Mitarbeiter', 'mv-monteur');
    lehrling = await konto(B, 'Mitarbeiter', 'mv-lehrling');
    await admin.from('companies').update({ nacht_von: '22:00', nacht_bis: '06:00' }).eq('id', B);
    for (const k of [monteur, lehrling]) {
      await admin.from('users').update({ app_start_date: '2026-01-01', eintritt: '2026-01-01' }).eq('id', k.uid);
    }
    await admin.from('users').update({ einstufung: 'monteur' }).eq('id', monteur.uid);
    await admin.from('users').update({ einstufung: 'lehrling', lehrbeginn: '2025-09-01', lehrzeit_monate: 42 }).eq('id', lehrling.uid);
    const p = await admin.from('projects').insert([
      { company_id: B, project_number: 'MV-1', customer_name: 'Familie Huber', status: 'Aktiv' },
      { company_id: B, project_number: 'MV-2', customer_name: 'Familie Huber', status: 'Aktiv' },
      { company_id: B, project_number: 'MV-3', customer_name: 'Familie Huber', status: 'Aktiv' },
    ]).select('id, project_number');
    if (p.error) throw new Error(p.error.message);
    projektUmnummern = p.data!.find((x) => x.project_number === 'MV-2')!.id;
    projektTransaktion = p.data!.find((x) => x.project_number === 'MV-3')!.id;
    const eintrag = (id: string, k: Konto, date: string, von: string, bis: string, nr: string) => ({
      id, company_id: B, user_id: k.uid, user_name: 'Person', date, status: 'Anwesend',
      start_time: von, end_time: bis, break_duration: 0, project_number: nr,
    });
    const { error } = await admin.from('time_entries').insert([
      eintrag(ids.abend, monteur, '2026-10-16', '18:00', '21:30', 'MV-1'),
      eintrag(ids.tag, monteur, '2026-10-20', '07:00', '15:30', 'MV-1'),
      eintrag(ids.lehre, lehrling, '2026-10-21', '07:00', '15:30', 'MV-1'),
      eintrag(ids.umnummern, monteur, '2026-10-22', '07:00', '12:00', 'MV-2'),
      eintrag(ids.gleicheTransaktion, monteur, '2026-10-23', '07:00', '12:00', 'MV-3'),
    ]);
    if (error) throw new Error(error.message);
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', B);
    const { error: e2 } = await buch.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-10-01' });
    if (e2) throw new Error(e2.message);
  }, 120_000);

  afterAll(async () => { await db?.end(); });

  /*
    ÜBER „RECHNUNG AUSSTELLEN“, DEN WEG DER APP (29.11.2026). Eine Rechnung mit
    selbst gewählter Nummer über `rechnung_anlegen` nimmt die Datenbank seit
    Paket 3 nicht mehr an (N-G-1); die Nummer zieht `rechnung_ausstellen`.
    Geprüft wird hier die Monatssperre, nicht die Nummer — deshalb wird gegen
    die gezogene Nummer verglichen.
  */
  const rechnungAnlegen = async (belege: string[], von: string, bis: string) => {
    const { data, error } = await buch.client.rpc('rechnung_ausstellen', {
      p_kopf: {
        project_number: 'MV-1', customer_name: 'Familie Huber',
        address: 'Hauptplatz 1, 8200 Gleisdorf', invoice_date: '2026-11-10', due_date: '2026-11-24',
        leistung_von: von, leistung_bis: bis,
        subtotal_netto: 100, total_netto: 100, total_vat: 20, total_brutto: 120, vat_rate: 0.2, payment_status: 'Offen',
      },
      p_positionen: [{ label: 'Arbeit', qty: 1, unit: 'h', unit_price: 100, netto: 100 }],
      p_belege: { time_entry: belege },
      p_praefix: 'MV',
      p_datum_ausdruecklich: true,
    });
    const r = data as { id: string; invoice_number: string } | null;
    return { id: r?.id, nummer: r?.invoice_number, error };
  };
  let nummerR1 = '';

  it('eine Rechnung über einen abgeschlossenen Monat geht — und lässt jede andere Spalte unverändert, auch wenn Nachtzeit und Einstufung inzwischen geändert wurden', async () => {
    // Nach dem Abschluss: Nachtzeit ab 20 Uhr (die Abendbuchung fiele jetzt
    // darunter) und eine neue Einstufung des Monteurs (gilt ab heute).
    await admin.from('companies').update({ nacht_von: '20:00' }).eq('id', B);
    await admin.from('users').update({ einstufung: 'obermonteur' }).eq('id', monteur.uid);
    const vorher = { abend: await zeile(ids.abend), tag: await zeile(ids.tag) };

    const { id, nummer, error } = await rechnungAnlegen([ids.abend, ids.tag], '2026-10-16', '2026-10-20');
    expect(error).toBeNull();
    rechnung = String(id);
    nummerR1 = String(nummer);
    for (const k of ['abend', 'tag'] as const) {
      const nachher = await zeile(ids[k]);
      expect(nachher.is_billed).toBe(true);
      expect(nachher.invoice_number).toBe(nummerR1);
      expect(ohne(nachher, 'is_billed', 'invoice_number', 'updated_at'))
        .toEqual(ohne(vorher[k], 'is_billed', 'invoice_number', 'updated_at'));
    }
    expect((await zeile(ids.abend)).is_night_work).toBe(false);
  });

  it('stornieren und das Storno aufheben gehen — die übrigen Spalten bleiben', async () => {
    const vorher = await zeile(ids.abend);
    const storno = await buch.client.rpc('rechnung_stornieren', { p_id: rechnung, p_grund: 'Falscher Kunde' });
    expect(storno.error).toBeNull();
    const storniert = await zeile(ids.abend);
    expect(storniert.is_billed).toBe(false);
    expect(ohne(storniert, 'is_billed', 'invoice_number', 'updated_at'))
      .toEqual(ohne(vorher, 'is_billed', 'invoice_number', 'updated_at'));

    const aufheben = await buch.client.rpc('rechnung_storno_aufheben', { p_id: rechnung });
    expect(aufheben.error).toBeNull();
    const wieder = await zeile(ids.abend);
    expect(wieder.is_billed).toBe(true);
    // Nachtzeit seit dem Abschluss ab 20 Uhr: im abgeschlossenen Monat rechnet nichts nach.
    expect(ohne(wieder, 'is_billed', 'invoice_number', 'updated_at'))
      .toEqual(ohne(vorher, 'is_billed', 'invoice_number', 'updated_at'));
  });

  it('eine Baustelle mit Buchungen im abgeschlossenen Monat lässt sich umnummern', async () => {
    const vorher = await zeile(ids.umnummern);
    const { error } = await chefin.client.rpc('baustelle_umnummern', { p_projekt: projektUmnummern, p_neu: 'MV-2-NEU' });
    expect(error).toBeNull();
    const nachher = await zeile(ids.umnummern);
    expect(nachher.project_number).toBe('MV-2-NEU');
    expect(ohne(nachher, 'project_number', 'updated_at')).toEqual(ohne(vorher, 'project_number', 'updated_at'));
  });

  it('nach dem Umnummern geht in derselben Transaktion kein freies Ändern durch', async () => {
    await db.query('begin');
    try {
      await db.query('set local role authenticated');
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        sub: chefin.uid, role: 'authenticated',
        app_metadata: { company_id: B, role: 'Geschäftsführung', active: true },
      })]);
      await db.query('select public.baustelle_umnummern($1, $2)', [projektTransaktion, 'MV-3-NEU']);
      await expect(db.query("update public.time_entries set project_number = 'MV-1' where id = $1", [ids.gleicheTransaktion]))
        .rejects.toMatchObject({ code: '23514' });
    } finally {
      await db.query('rollback');
    }
  });

  it('Einstufung ändern geht nach dem Abschluss wieder — der Oktober behält seine Satzklasse', async () => {
    const vorher = await zeile(ids.umnummern);
    const { error } = await chefin.client.from('users').update({ einstufung: 'facharbeiter' }).eq('id', monteur.uid);
    expect(error).toBeNull();
    const nachher = await zeile(ids.umnummern);
    expect(nachher.satz).toBe(vorher.satz);
    expect(ohne(nachher, 'updated_at')).toEqual(ohne(vorher, 'updated_at'));
  });

  it('eine Berichtigung des Lehrbeginns zieht den Satz der unverrechneten Oktoberbuchung nach (wie heute, E-B1)', async () => {
    const vorher = await zeile(ids.lehre);
    expect(vorher.satz).toBe('lj2');
    const { error } = await chefin.client.from('users').update({ lehrbeginn: '2024-09-01' }).eq('id', lehrling.uid);
    expect(error).toBeNull();
    const nachher = await zeile(ids.lehre);
    expect(nachher.satz).toBe('lj3');
    // Sonst ändert sich an der Aufzeichnung nichts.
    expect(ohne(nachher, 'satz', 'updated_at')).toEqual(ohne(vorher, 'satz', 'updated_at'));
  });

  it('bleibt gleich: das Büro ändert im abgeschlossenen Monat weder Kommentar, Baustelle, Notdienst noch Ende — und löscht nicht', async () => {
    const versuche: Array<Record<string, unknown>> = [
      { comment: 'nachgetragen' }, { project_number: 'MV-1' }, { is_emergency: true }, { end_time: '13:00' },
      { is_night_work: true }, { satz: 'obermonteur', comment: 'mit' },
    ];
    for (const aenderung of versuche) {
      const { error } = await buch.client.from('time_entries').update(aenderung).eq('id', ids.umnummern);
      expect(error?.code, JSON.stringify(aenderung)).toBe('23514');
    }
    const loeschen = await buch.client.from('time_entries').delete().eq('id', ids.umnummern);
    expect(loeschen.error?.code).toBe('23514');
  });

  it('bleibt gleich: der Monteur setzt den Verrechnungsstand nicht (heute 23514 vom Abschluss, danach 42501 von der Rollenprüfung)', async () => {
    const { error } = await monteur.client.from('time_entries').update({ is_billed: true }).eq('id', ids.umnummern);
    expect(error?.code).toBe('42501');
  });

  it('bleibt gleich: Anlegen — auch schon verrechnet — bleibt im abgeschlossenen Monat gesperrt', async () => {
    const { error } = await buch.client.from('time_entries').insert({
      id: randomUUID(), company_id: B, user_id: monteur.uid, user_name: 'Person', date: '2026-10-27',
      status: 'Anwesend', start_time: '07:00', end_time: '12:00', break_duration: 0,
      is_billed: true, invoice_number: nummerR1 || 'MV-2026-0001',
    });
    expect(error?.code).toBe('23514');
  });

  it('bleibt gleich: im offenen Monat rechnet die Rechnung das Nacht-Kennzeichen nach wie bisher', async () => {
    // Eine eigene Novemberbuchung: angelegt mit Nachtzeit ab 22 Uhr, danach
    // die Nachtzeit auf 20 Uhr — die Buchung selbst rechnet erst beim nächsten
    // Schreiben nach, hier also beim Ausstellen.
    await admin.from('companies').update({ nacht_von: '22:00' }).eq('id', B);
    const { error: e1 } = await admin.from('time_entries').insert({
      id: ids.november, company_id: B, user_id: monteur.uid, user_name: 'Person', date: NOVEMBER,
      status: 'Anwesend', start_time: '18:00', end_time: '21:30', break_duration: 0, project_number: 'MV-1',
    });
    expect(e1).toBeNull();
    expect((await zeile(ids.november)).is_night_work).toBe(false);
    await admin.from('companies').update({ nacht_von: '20:00' }).eq('id', B);
    const { error } = await rechnungAnlegen([ids.november], NOVEMBER, NOVEMBER);
    expect(error).toBeNull();
    const nachher = await zeile(ids.november);
    expect(nachher.is_billed).toBe(true);
    expect(nachher.is_night_work).toBe(true);
  });
});
