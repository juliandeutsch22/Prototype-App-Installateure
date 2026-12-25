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

/*
  NACHTRAGEN UND LÖSCHEN ÜBER DEN KORREKTURANTRAG (Z-6, Durchsicht 23.11.2026).

  Nachgestellt: Oktober abgeschlossen, ein Tag vergessen und einer doppelt —
  die Meldung verweist auf den Korrekturantrag, der konnte aber nur ändern.

  JE GRENZE EINE PRÜFUNG (Vorgabe der Gegenprüfung): die Wächter an
  `time_entries` sehen `security definer`-Funktionen nicht; ohne die Grenzen in
  der Funktion ginge jede dieser Buchungen durch.

  GEGENPROBE: ohne `20261228010000_korrekturantrag_nachtrag_loeschen.sql` ist
  jeder Fall außer den „bleibt gleich“-Fällen rot (Funktion bzw. Angabe fehlt).
*/
describe('Korrekturantrag: nachtragen und löschen (Z-6)', () => {
  const B = `abschluss-nachtrag-${randomUUID().slice(0, 6)}`;
  let buch: Konto;
  let zweites: Konto;
  let monteur: Konto;
  let jung: Konto;
  let db: Client;
  const TAG = '2026-10-15';
  const buchung = (o: Record<string, unknown> = {}) => ({
    date: TAG, status: 'Anwesend', start_time: '07:00', end_time: '15:30', break_duration: 30, comment: 'Bad Huber', ...o,
  });
  const anlegen = async (k: Konto, o: Record<string, unknown> = {}) => {
    const id = randomUUID();
    const { error } = await admin.from('time_entries').insert({ id, company_id: B, user_id: k.uid, user_name: 'Person', ...buchung(o) });
    if (error) throw new Error(error.message);
    return id;
  };
  const nachtrag = (k: Konto, eintrag: Record<string, unknown>, id = randomUUID(), kennung = randomUUID(), wunsch = 'Tag vergessen') =>
    k.client.rpc('zeit_nachtrag_beantragen', { p_id: id, p_buchung: kennung, p_eintrag: eintrag, p_wunsch: wunsch });
  const loeschung = (k: Konto, eintrag: string, id = randomUUID()) =>
    k.client.rpc('zeit_korrektur_beantragen', { p_id: id, p_eintrag: eintrag, p_wunsch: 'Doppelt gebucht', p_art: 'loeschen' });
  const entscheiden = (k: Konto, id: string, eintrag: Record<string, unknown> | null, stand = 'umgesetzt') =>
    k.client.rpc('zeit_korrektur_entscheiden', { p_id: id, p_stand: stand, p_grund: 'Geprüft', p_eintrag: eintrag });
  const zeile = async (id: string) => (await admin.from('time_entries').select('*').eq('id', id).maybeSingle()).data;
  const stand = async (id: string) => (await admin.from('zeitkorrekturen').select('stand').eq('id', id).single()).data?.stand;

  beforeAll(async () => {
    db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
    await db.connect();
    await betriebAnlegen(B);
    buch = await konto(B, 'Buchhaltung', 'nt-buch');
    zweites = await konto(B, 'Geschäftsführung', 'nt-chefin');
    monteur = await konto(B, 'Mitarbeiter', 'nt-monteur');
    jung = await konto(B, 'Mitarbeiter', 'nt-jung');
    for (const k of [buch, monteur, jung]) {
      await admin.from('users').update({ app_start_date: '2026-01-01', eintritt: '2026-01-01' }).eq('id', k.uid);
    }
    await admin.from('geburtsdaten').insert({ company_id: B, user_id: jung.uid, geburtsdatum: '2010-01-01' });
    await admin.from('companies').update({ zeit_monatsabschluss: true, modules: { 'zeiterfassung.korrekturantraege': true } }).eq('id', B);
    const { error } = await buch.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-10-01' });
    if (error) throw new Error(error.message);
  }, 60_000);
  afterAll(async () => { await db?.end(); });

  it('ein vergessener Tag kommt über den Antrag ins Zeitkonto — auf die Person, die ihn beantragt hat', async () => {
    const id = randomUUID();
    const kennung = randomUUID();
    expect((await nachtrag(monteur, buchung(), id, kennung)).error).toBeNull();
    // Dieselbe Anfrage noch einmal (die Antwort kam nicht an): kein zweiter Antrag.
    expect((await nachtrag(monteur, buchung(), id, kennung)).data).toBe(id);
    expect(await zeile(kennung)).toBeNull();
    // Das Büro berichtigt das Ende gleich mit.
    expect((await entscheiden(buch, id, buchung({ end_time: '16:00' }))).error).toBeNull();
    const z = await zeile(kennung);
    expect(z).toMatchObject({
      user_id: monteur.uid, date: TAG, status: 'Anwesend', start_time: '07:00:00', end_time: '16:00:00',
      break_duration: 30, comment: 'Bad Huber', is_billed: false, last_edited_by_uid: buch.uid,
    });
    expect(await stand(id)).toBe('umgesetzt');
    // Zweimal entschieden bleibt einmal gebucht.
    expect((await entscheiden(buch, id, buchung({ end_time: '16:00' }))).error).toBeNull();
    const { count } = await admin.from('time_entries').select('id', { count: 'exact', head: true }).eq('company_id', B).eq('date', TAG);
    expect(count).toBe(1);
  });

  it('eine doppelte Buchung geht über den Antrag weg — und der Verlauf hält sie fest', async () => {
    const eintrag = await anlegen(monteur, { date: '2026-10-16' });
    const id = randomUUID();
    expect((await loeschung(monteur, eintrag, id)).error).toBeNull();
    expect((await entscheiden(buch, id, { loeschen: true })).error).toBeNull();
    expect(await zeile(eintrag)).toBeNull();
    expect(await stand(id)).toBe('umgesetzt');
    const { rows } = await db.query("select von_uid from public.zeitbuchung_verlauf where eintrag_id = $1 and art = 'geloescht'", [eintrag]);
    expect(rows).toEqual([{ von_uid: buch.uid }]);
  });

  it('nach der Entscheidung ist der Monat wieder zu — auch in derselben Transaktion', async () => {
    const eintrag = await anlegen(monteur, { date: '2026-10-19' });
    const id = randomUUID();
    await loeschung(monteur, eintrag, id);
    await db.query('begin');
    try {
      await db.query('set local role authenticated');
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        sub: buch.uid, role: 'authenticated', app_metadata: { company_id: B, role: 'Buchhaltung', active: true },
      })]);
      await db.query("select public.zeit_korrektur_entscheiden($1, 'umgesetzt', 'Geprüft', '{\"loeschen\": true}')", [id]);
      await expect(db.query('delete from public.time_entries where user_id = $1 and date = $2', [monteur.uid, TAG]))
        .rejects.toMatchObject({ code: '23514' });
    } finally {
      await db.query('rollback');
    }
  });

  describe('Grenzen beim Nachtrag', () => {
    const faelle: Array<[string, Record<string, unknown>]> = [
      ['Krank (krank_nur_ueber_meldung)', { status: 'Krank' }],
      ['eine Krankmeldung am JSON', { krankmeldung_id: randomUUID() }],
      ['Urlaub (urlaub_nur_ueber_antrag)', { status: 'Urlaub' }],
      ['ein Urlaubsantrag am JSON', { vacation_id: randomUUID() }],
      ['Zeitausgleich (zeitausgleich_vier_augen)', { status: 'Zeitausgleich' }],
      ['Dienstverhinderung (freistellung_nur_ueber_antrag)', { status: 'Dienstverhinderung' }],
      ['Pflegefreistellung', { status: 'Pflegefreistellung' }],
      ['unbezahlter Urlaub', { status: 'Unbezahlt' }],
      ['ein Sonderurlaub am JSON', { freistellung_id: randomUUID() }],
      ['Berufsschule (berufsschule_nur_ueber_eintrag)', { status: 'Berufsschule' }],
      ['eine verrechnete Zeit', { is_billed: true }],
      ['eine Rechnungsnummer', { invoice_number: 'R-1' }],
    ];
    it.each(faelle)('%s: weder zu beantragen noch umzusetzen', async (_name, o) => {
      expect((await nachtrag(monteur, buchung({ date: '2026-10-20', ...o }))).error?.code).toBe('42501');
      // Auch das Büro bucht es nicht über einen erlaubten Antrag.
      const id = randomUUID();
      const kennung = randomUUID();
      expect((await nachtrag(monteur, buchung({ date: '2026-10-20' }), id, kennung)).error).toBeNull();
      expect((await entscheiden(buch, id, buchung({ date: '2026-10-20', ...o }))).error?.code).toBe('42501');
      expect(await zeile(kennung)).toBeNull();
      expect(await stand(id)).toBe('offen');
    });

    it('im offenen Monat bucht jeder selbst — kein Antrag', async () => {
      expect((await nachtrag(monteur, buchung({ date: '2026-11-03' }))).error?.code).toBe('22023');
    });

    it('ohne Begründung, ohne Uhrzeit und ohne Anmeldung kein Antrag', async () => {
      expect((await nachtrag(monteur, buchung(), randomUUID(), randomUUID(), ' ')).error?.code).toBe('22023');
      expect((await nachtrag(monteur, buchung({ end_time: null }))).error?.code).toBe('22023');
    });

    it('die Buchung einer anderen Person lässt sich nicht unterschieben — Kennung und Person setzt die Datenbank', async () => {
      const id = randomUUID();
      const kennung = randomUUID();
      expect((await nachtrag(monteur, buchung({ date: '2026-10-21', user_id: jung.uid, id: randomUUID() }), id, kennung)).error).toBeNull();
      const { data } = await admin.from('zeitkorrekturen').select('user_id, entwurf').eq('id', id).single();
      expect(data!.user_id).toBe(monteur.uid);
      expect(Object.keys(data!.entwurf)).not.toContain('user_id');
      expect((await entscheiden(buch, id, buchung({ date: '2026-10-21', user_id: jung.uid }))).error).toBeNull();
      expect((await zeile(kennung))!.user_id).toBe(monteur.uid);
    });

    it('überschneidet sich der Nachtrag, bleibt der Antrag offen', async () => {
      await anlegen(monteur, { date: '2026-10-22' });
      const id = randomUUID();
      await nachtrag(monteur, buchung({ date: '2026-10-22', start_time: '14:00', end_time: '17:00' }), id);
      expect((await entscheiden(buch, id, buchung({ date: '2026-10-22', start_time: '14:00', end_time: '17:00' }))).error?.code).toBe('23P01');
      expect(await stand(id)).toBe('offen');
    });

    it('„bereits durchgeführt“ gilt nur, wenn an dem Tag seither gebucht wurde', async () => {
      const id = randomUUID();
      await nachtrag(monteur, buchung({ date: '2026-10-23' }), id);
      expect((await entscheiden(buch, id, null)).error?.code).toBe('22023');
      await anlegen(monteur, { date: '2026-10-23' });
      expect((await entscheiden(buch, id, null)).error).toBeNull();
    });

    it('der Monteur setzt seinen Nachtrag nicht selbst um', async () => {
      const id = randomUUID();
      await nachtrag(monteur, buchung({ date: '2026-10-26' }), id);
      expect((await entscheiden(monteur, id, buchung({ date: '2026-10-26' }))).error?.code).toBe('42501');
      expect((await entscheiden(monteur, id, null, 'zurueckgezogen')).error).toBeNull();
    });
  });

  describe('Grenzen beim Löschen', () => {
    /** Ein offener Löschantrag auf eine Zeile, die erst danach die gesperrte Eigenschaft bekommt: so greift auch die Entscheidung. */
    const gesperrt = async (tag: string, spalte: string, wert: unknown, aendern: Record<string, unknown> = {}) => {
      const eintrag = await anlegen(monteur, { date: tag });
      const id = randomUUID();
      expect((await loeschung(monteur, eintrag, id)).error).toBeNull();
      const { error } = await admin.from('time_entries').update({ [spalte]: wert, ...aendern }).eq('id', eintrag);
      expect(error).toBeNull();
      const { data } = await admin.from('time_entries').select('updated_at').eq('id', eintrag).single();
      const r = await buch.client.rpc('zeit_korrektur_entscheiden', {
        p_id: id, p_stand: 'umgesetzt', p_grund: 'Geprüft', p_eintrag: { loeschen: true }, p_geaendert_am: data!.updated_at,
      });
      expect(await zeile(eintrag)).not.toBeNull();
      // Und schon der Antrag auf so eine Zeile wird abgewiesen.
      await entscheiden(buch, id, null, 'abgelehnt');
      return { entscheidung: r.error?.code, antrag: (await loeschung(monteur, eintrag)).error?.code };
    };

    it('ein Tag einer Krankmeldung (krank_nur_ueber_meldung)', async () => {
      const meldung = randomUUID();
      const { error } = await admin.from('krankmeldungen').insert({ id: meldung, company_id: B, user_id: monteur.uid, user_name: 'Person', von: '2026-10-01', bis: '2026-10-01' });
      expect(error).toBeNull();
      expect(await gesperrt('2026-10-01', 'krankmeldung_id', meldung)).toEqual({ entscheidung: '42501', antrag: '42501' });
    });

    it('ein Tag eines Urlaubsantrags (urlaub_nur_ueber_antrag)', async () => {
      const urlaub = randomUUID();
      const { error } = await admin.from('vacations').insert({ id: urlaub, company_id: B, user_id: monteur.uid, user_name: 'Person', von: '2026-10-02', bis: '2026-10-02', tage: 1, status: 'Genehmigt' });
      expect(error).toBeNull();
      expect(await gesperrt('2026-10-02', 'vacation_id', urlaub)).toEqual({ entscheidung: '42501', antrag: '42501' });
    });

    it('ein Tag eines Sonderurlaubs (freistellung_nur_ueber_antrag)', async () => {
      expect(await gesperrt('2026-10-05', 'status', 'Dienstverhinderung', { start_time: null, end_time: null })).toEqual({ entscheidung: '42501', antrag: '42501' });
    });

    it('eine verrechnete Zeit', async () => {
      expect(await gesperrt('2026-10-06', 'is_billed', true, { invoice_number: 'R-1' })).toEqual({ entscheidung: '42501', antrag: '42501' });
    });

    it('der eigene Zeitausgleich, wenn jemand anderer entscheidet (zeitausgleich_vier_augen)', async () => {
      const eintrag = await anlegen(buch, { date: '2026-10-07', status: 'Zeitausgleich', start_time: null, end_time: null, break_duration: 0 });
      const id = randomUUID();
      expect((await loeschung(buch, eintrag, id)).error).toBeNull();
      expect((await entscheiden(buch, id, { loeschen: true })).error?.code).toBe('42501');
      expect(await zeile(eintrag)).not.toBeNull();
      // Wer anderer im Büro darf es.
      expect((await entscheiden(zweites, id, { loeschen: true })).error).toBeNull();
      expect(await zeile(eintrag)).toBeNull();
    });

    it('die gesperrte Bürobuchung einer Jugendlichen löscht nur das Büro (jugendschutz_buerobuchung)', async () => {
      const eintrag = randomUUID();
      const { error } = await admin.from('time_entries').insert({
        id: eintrag, company_id: B, user_id: jung.uid, user_name: 'Person', angelegt_von: buch.uid,
        ...buchung({ date: '2026-10-08', start_time: '06:00', end_time: '16:30' }),
      });
      expect(error).toBeNull();
      const id = randomUUID();
      // Darum bitten darf sie; umsetzen nur das Büro.
      expect((await loeschung(jung, eintrag, id)).error).toBeNull();
      expect((await entscheiden(jung, id, { loeschen: true })).error?.code).toBe('42501');
      expect(await zeile(eintrag)).not.toBeNull();
      expect((await entscheiden(buch, id, { loeschen: true })).error).toBeNull();
      expect(await zeile(eintrag)).toBeNull();
    });

    it('ein Berufsschultag lässt sich löschen, aber nicht umbauen (berufsschule_nur_ueber_eintrag)', async () => {
      const eintrag = await anlegen(jung, { date: '2026-10-09', status: 'Berufsschule', start_time: null, end_time: null, break_duration: 0 });
      const id = randomUUID();
      expect((await loeschung(jung, eintrag, id)).error).toBeNull();
      expect((await entscheiden(buch, id, { end_time: '12:00' })).error?.code).toBe('22023');
      expect((await entscheiden(buch, id, { loeschen: true })).error).toBeNull();
      expect(await zeile(eintrag)).toBeNull();
    });

    it('hat sich die Buchung inzwischen geändert, wird nicht gelöscht', async () => {
      const eintrag = await anlegen(monteur, { date: '2026-10-12' });
      const id = randomUUID();
      await loeschung(monteur, eintrag, id);
      await admin.from('time_entries').update({ end_time: '14:00' }).eq('id', eintrag);
      expect((await entscheiden(buch, id, { loeschen: true })).error?.code).toBe('22023');
      expect(await zeile(eintrag)).not.toBeNull();
    });

    it('eine fremde Buchung ist nicht zu beantragen', async () => {
      const eintrag = await anlegen(monteur, { date: '2026-10-13' });
      expect((await loeschung(jung, eintrag)).error?.code).toBe('42501');
    });
  });

  it('bleibt gleich: ohne Antrag bucht und löscht im abgeschlossenen Monat niemand', async () => {
    const eintrag = await anlegen(monteur, { date: '2026-10-27' });
    for (const k of [monteur, buch]) {
      expect((await k.client.from('time_entries').delete().eq('id', eintrag)).error?.code).toBe('23514');
      expect((await k.client.from('time_entries').insert({
        id: randomUUID(), company_id: B, user_id: k.uid, user_name: 'Person', ...buchung({ date: '2026-10-28' }),
      })).error?.code).toBe('23514');
    }
  });

  it('bleibt gleich: der Änderungsantrag der bisherigen App (drei Angaben) — und er nimmt nur, was er bisher nahm', async () => {
    const eintrag = await anlegen(monteur, { date: '2026-10-29' });
    const id = randomUUID();
    expect((await monteur.client.rpc('zeit_korrektur_beantragen', { p_id: id, p_eintrag: eintrag, p_wunsch: 'Ende 15:00' })).error).toBeNull();
    expect((await admin.from('zeitkorrekturen').select('art, entwurf').eq('id', id).single()).data).toEqual({ art: 'aendern', entwurf: null });
    // Ein Änderungsantrag löscht nicht.
    await entscheiden(buch, id, { loeschen: true });
    expect(await zeile(eintrag)).not.toBeNull();
    expect((await entscheiden(buch, id, { end_time: '15:00' })).error).toBeNull();
    expect((await zeile(eintrag))!.end_time).toBe('15:00:00');
  });

  it('Modul aus: weder Nachtrag noch Löschantrag', async () => {
    const eintrag = await anlegen(monteur, { date: '2026-10-30' });
    await admin.from('companies').update({ modules: { 'zeiterfassung.korrekturantraege': false } }).eq('id', B);
    expect((await nachtrag(monteur, buchung({ date: '2026-10-28' }))).error?.code).toBe('22023');
    expect((await loeschung(monteur, eintrag)).error?.code).toBe('22023');
    await admin.from('companies').update({ modules: { 'zeiterfassung.korrekturantraege': true } }).eq('id', B);
  });
});

/*
  WAS VOR DEM ABSCHLUSS OFFEN IST (Z-7, D4-C4) — je Zähler eine Prüfung, jede
  mit einem Gegenstück, das nicht zählen darf (anderer Monat, entschieden,
  schon gebucht). GEGENPROBE: ohne `20261228020000_zeit_monat_stand.sql` rot.
*/
describe('Monat fertig machen: was noch offen ist (Z-7)', () => {
  const B = `abschluss-stand-${randomUUID().slice(0, 6)}`;
  let buch: Konto;
  let anna: Konto;
  let max: Konto;
  let fremd: Konto;
  type Zeile = { art: string; userId: string; name: string; anzahl: number };
  const stand = async (k: Konto = buch, monat = '2026-10-01') => k.client.rpc('zeit_monat_stand', { p_monat: monat });
  const zeilen = async (art: string) => {
    const { data, error } = await stand();
    if (error) throw new Error(error.message);
    return (data as Zeile[]).filter((z) => z.art === art).map((z) => [z.userId, z.anzahl]);
  };
  const legen = async (tabelle: string, zeile: Record<string, unknown> | Record<string, unknown>[]) => {
    const { error } = await admin.from(tabelle).insert(zeile as never);
    if (error) throw new Error(`${tabelle}: ${error.message}`);
  };

  beforeAll(async () => {
    await betriebAnlegen(B);
    buch = await konto(B, 'Buchhaltung', 'st-buch');
    anna = await konto(B, 'Mitarbeiter', 'st-anna');
    max = await konto(B, 'Mitarbeiter', 'st-max');
    const andererBetrieb = `${B}-x`;
    await betriebAnlegen(andererBetrieb);
    fremd = await konto(andererBetrieb, 'Mitarbeiter', 'st-fremd');
    await legen('vacations', { company_id: andererBetrieb, user_id: fremd.uid, user_name: 'Fremd', art: 'Urlaub', von: '2026-10-05', bis: '2026-10-06', tage: 2, status: 'Beantragt' });
  }, 60_000);

  it('ein Monat ohne Offenes ist leer — auch wenn der Nachbarbetrieb Offenes hat', async () => {
    const { data, error } = await stand();
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it('Urlaub und Zeitausgleich: beantragt und mit einem Tag im Monat', async () => {
    const urlaub = (o: Record<string, unknown>) => ({ company_id: B, user_id: anna.uid, user_name: 'Anna', art: 'Urlaub', tage: 1, status: 'Beantragt', ...o });
    await legen('vacations', [
      // Reicht vom Oktober in den November — die Oktobertage hingen fest.
      urlaub({ von: '2026-10-30', bis: '2026-11-03' }),
      urlaub({ von: '2026-11-10', bis: '2026-11-11' }),
      urlaub({ von: '2026-10-12', bis: '2026-10-12', status: 'Genehmigt' }),
      urlaub({ user_id: max.uid, user_name: 'Max', art: 'Zeitausgleich', von: '2026-10-30', bis: '2026-10-30' }),
      urlaub({ user_id: max.uid, user_name: 'Max', art: 'Zeitausgleich', von: '2026-10-29', bis: '2026-10-29' }),
    ]);
    expect(await zeilen('urlaub')).toEqual([[anna.uid, 1]]);
    expect(await zeilen('zeitausgleich')).toEqual([[max.uid, 2]]);
  });

  it('Freistellungen: gezählt, ohne Art und Anlass zu nennen', async () => {
    const frei = (o: Record<string, unknown>) => ({ company_id: B, user_id: anna.uid, user_name: 'Anna', art: 'pflegefreistellung', von: '2026-10-20', bis: '2026-10-20', status: 'Beantragt', ...o });
    await legen('freistellungen', [
      frei({}),
      frei({ von: '2026-10-21', bis: '2026-10-21', status: 'Abgelehnt', grund: 'nein' }),
      frei({ von: '2026-11-02', bis: '2026-11-02' }),
    ]);
    expect(await zeilen('freistellung')).toEqual([[anna.uid, 1]]);
    expect(JSON.stringify((await stand()).data)).not.toMatch(/pflege/i);
  });

  it('Korrekturanträge: offen und zu einem Tag des Monats', async () => {
    await admin.from('companies').update({ modules: { 'zeiterfassung.korrekturantraege': true } }).eq('id', B);
    const buchung = async (date: string) => {
      const id = randomUUID();
      await legen('time_entries', { id, company_id: B, user_id: max.uid, user_name: 'Max', date, status: 'Anwesend', start_time: '07:00', end_time: '15:30', break_duration: 30 });
      return id;
    };
    const antrag = async (eintrag: string) => {
      const id = randomUUID();
      const { error } = await max.client.rpc('zeit_korrektur_beantragen', { p_id: id, p_eintrag: eintrag, p_wunsch: 'Ende 16:00' });
      if (error) throw new Error(error.message);
      return id;
    };
    await antrag(await buchung('2026-10-05'));
    const erledigt = await antrag(await buchung('2026-10-06'));
    expect((await buch.client.rpc('zeit_korrektur_entscheiden', { p_id: erledigt, p_stand: 'abgelehnt', p_grund: 'passt so', p_eintrag: null })).error).toBeNull();
    await antrag(await buchung('2026-09-07'));
    expect(await zeilen('korrektur')).toEqual([[max.uid, 1]]);
  });

  it('Arbeitstage aus Start/Stopp: mit einem nicht gebuchten Abschnitt im Monat', async () => {
    const abschnitt = (von: string, o: Record<string, unknown> = {}) => ({ id: randomUUID(), art: 'arbeit', von, bis: von, baustelle: '', ...o });
    const sitzung = (segmente: unknown[], o: Record<string, unknown> = {}) => ({ id: randomUUID(), company_id: B, user_id: anna.uid, stand: 'beendet', segmente, ...o });
    await legen('zeitsitzungen', [
      sitzung([abschnitt('2026-10-29T05:00:00Z')]),
      // 31.10., 23:30 UTC ist in Wien schon der 1. November.
      sitzung([abschnitt('2026-10-31T23:30:00Z')]),
      sitzung([abschnitt('2026-10-28T05:00:00Z', { buchung: randomUUID() })]),
      sitzung([abschnitt('2026-10-27T05:00:00Z')], { stand: 'verworfen' }),
    ]);
    // Das vergessene „Stopp“ zählt mit — der Tag ist gearbeitet und nicht gebucht.
    await legen('zeitsitzungen', sitzung([abschnitt('2026-10-26T05:00:00Z')], { user_id: max.uid, stand: 'laeuft' }));
    expect(new Map(await zeilen('arbeitstag') as Array<[string, number]>)).toEqual(new Map([[anna.uid, 1], [max.uid, 1]]));
  });

  it('wer nicht abschließen darf, sieht die Liste nicht', async () => {
    expect((await stand(anna)).error?.code).toBe('42501');
  });

  it('bleibt gleich: abschließen geht trotz Offenem', async () => {
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', B);
    expect((await buch.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-10-01' })).error).toBeNull();
  });
});

/*
  NACH DEM ABSCHLUSS GEÄNDERT (N-Z-3). Nachgestellt: Oktober abgeschlossen,
  Austritt auf 16.10. bzw. Beginn auf 12.10. gesetzt — das Soll fällt von 168
  auf 96 bzw. 112 Stunden, und am Abschluss blieb keine Spur.
  GEGENPROBE: ohne `20261228030000_abschluss_aenderungen_danach.sql` rot; nur
  „bleibt gleich“ (die Änderung geht) ist auch vorher grün.
*/
describe('Änderungen nach dem Abschluss stehen am Abschluss (N-Z-3)', () => {
  const B = `abschluss-danach-${randomUUID().slice(0, 6)}`;
  let chef: Konto;
  let anna: Konto;
  let max: Konto;
  type Zeile = { userId: string; feld: string; alt: string | null; neu: string | null; von: string | null };
  const danach = async (monat = '2026-10-01') => {
    const { data, error } = await chef.client.rpc('zeit_abschluss_aenderungen', { p_monat: monat });
    if (error) throw new Error(error.message);
    return (data as Zeile[]).map((z) => [z.userId, z.feld, z.alt, z.neu]);
  };
  const akte = (k: Konto, felder: Record<string, unknown>) => chef.client.from('users').update(felder).eq('id', k.uid).select('id');

  beforeAll(async () => {
    await betriebAnlegen(B);
    chef = await konto(B, 'Geschäftsführung', 'dn-chef');
    anna = await konto(B, 'Mitarbeiter', 'dn-anna');
    max = await konto(B, 'Mitarbeiter', 'dn-max');
    for (const k of [chef, anna, max]) {
      await admin.from('users').update({ app_start_date: '2026-01-01', eintritt: '2026-01-01' }).eq('id', k.uid);
    }
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', B);
    for (const m of ['2026-09-01', '2026-10-01']) {
      const { error } = await chef.client.rpc('zeit_monat_abschliessen', { p_monat: m });
      if (error) throw new Error(error.message);
    }
  }, 60_000);

  it('bleibt gleich: der Austritt lässt sich in den abgeschlossenen Monat setzen', async () => {
    const { data, error } = await akte(anna, { austritt: '2026-10-16' });
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it('er steht am Oktober, mit altem und neuem Wert und Name — nicht am September', async () => {
    expect(await danach()).toEqual([[anna.uid, 'austritt', null, '2026-10-16']]);
    expect(await danach('2026-09-01')).toEqual([]);
    const { data } = await chef.client.rpc('zeit_abschluss_aenderungen', { p_monat: '2026-10-01' });
    const { data: ich } = await admin.from('users').select('name').eq('id', chef.uid).single();
    expect((data as Zeile[])[0].von).toBe(ich!.name);
  });

  it('Eintritt und Saldo-Start auf den 12.10. treffen Oktober und September', async () => {
    expect((await akte(max, { eintritt: '2026-10-12', app_start_date: '2026-10-12' })).error).toBeNull();
    const erwartet = [[max.uid, 'app_start_date', '2026-01-01', '2026-10-12'], [max.uid, 'eintritt', '2026-01-01', '2026-10-12']];
    expect((await danach()).filter(([u]) => u === max.uid)).toEqual(erwartet);
    expect(await danach('2026-09-01')).toEqual(erwartet);
  });

  it('was den Monat nicht trifft, steht nicht da: andere Angaben, ein Austritt danach', async () => {
    const vorher = await danach();
    expect((await akte(chef, { yearly_vacation_days: 26 })).error).toBeNull();
    // Ausgeschieden mit dem letzten Tag des Monats: am Oktober ändert das nichts.
    expect((await akte(chef, { austritt: '2026-10-31' })).error).toBeNull();
    expect(await danach()).toEqual(vorher);
  });

  it('wer erst danach angelegt wird und im Oktober schon ein Zeitkonto hätte, steht da', async () => {
    const neu = await konto(B, 'Mitarbeiter', 'dn-neu');
    await admin.from('users').update({ app_start_date: '2026-10-19' }).eq('id', neu.uid);
    expect((await danach()).filter(([u]) => u === neu.uid)).toEqual([[neu.uid, 'angelegt', null, '2026-10-19']]);
  });

  it('nach dem Wiederöffnen steht nichts mehr da — und nach dem neuen Abschluss beginnt es von vorn', async () => {
    expect((await chef.client.rpc('zeit_monat_oeffnen', { p_monat: '2026-10-01', p_grund: 'Austritt nachgetragen' })).error).toBeNull();
    expect(await danach()).toEqual([]);
    expect((await chef.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-10-01' })).error).toBeNull();
    expect(await danach()).toEqual([]);
  });

  it('ein Monteur sieht es nicht — ein Austritt geht nur das Büro an', async () => {
    const { error } = await max.client.rpc('zeit_abschluss_aenderungen', { p_monat: '2026-10-01' });
    expect(error?.code).toBe('42501');
  });
});

/*
  SALDO-START UND BETRIEBSURLAUB IM ABGESCHLOSSENEN MONAT (N-Z-4). Nachgestellt:
  „Der Monat 08/2026 ist abgeschlossen — Änderungen nur über einen
  Korrekturantrag …“ beim Speichern der Benutzerakte, in der niemand etwas
  gebucht hat. GEGENPROBE: ohne `20261228031000` ist der erste Fall rot.
*/
describe('Saldo-Start vor einem Betriebsurlaub im abgeschlossenen Monat (N-Z-4)', () => {
  const B = `abschluss-bu-${randomUUID().slice(0, 6)}`;
  let chef: Konto;
  let neu: Konto;
  const saldoStart = (tag: string) => chef.client.from('users').update({ app_start_date: tag }).eq('id', neu.uid).select('app_start_date');
  const urlaubstage = async () => (await admin.from('time_entries').select('date').eq('user_id', neu.uid).eq('status', 'Urlaub').order('date')).data!.map((z) => z.date);

  beforeAll(async () => {
    await betriebAnlegen(B);
    chef = await konto(B, 'Geschäftsführung', 'bu-chef');
    neu = await konto(B, 'Mitarbeiter', 'bu-neu');
    await admin.from('users').update({ app_start_date: '2026-10-05', eintritt: '2026-01-01' }).eq('id', neu.uid);
    for (const [von, bis] of [['2026-08-10', '2026-08-12'], ['2026-09-07', '2026-09-08']]) {
      const { error } = await chef.client.rpc('betriebsurlaub_anlegen', {
        p_von: von, p_bis: bis, p_bezeichnung: 'Betriebsurlaub', p_abbuchen: true, p_name: 'Chefin', p_ausgenommen: [chef.uid],
      });
      if (error) throw new Error(error.message);
    }
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', B);
    const { error } = await chef.client.rpc('zeit_monat_abschliessen', { p_monat: '2026-08-01' });
    if (error) throw new Error(error.message);
  }, 60_000);

  it('wird abgewiesen und sagt, welcher Betriebsurlaub im Weg steht und was zu tun ist', async () => {
    const { error } = await saldoStart('2026-08-01');
    expect(error?.code).toBe('23514');
    expect(error?.message).toMatch(/^Mit diesem Saldo-Start käme der Betriebsurlaub ab 10\.08\.2026 ins Zeitkonto/);
    expect((await admin.from('users').select('app_start_date').eq('id', neu.uid).single()).data!.app_start_date).toBe('2026-10-05');
    expect(await urlaubstage()).toEqual([]);
  });

  it('bleibt gleich: im offenen Monat bucht der frühere Saldo-Start den Betriebsurlaub nach', async () => {
    expect((await saldoStart('2026-09-01')).error).toBeNull();
    expect(await urlaubstage()).toEqual(['2026-09-07', '2026-09-08']);
  });

  it('bleibt gleich: nach dem Wiederöffnen geht auch der August', async () => {
    expect((await chef.client.rpc('zeit_monat_oeffnen', { p_monat: '2026-08-01', p_grund: 'Saldo-Start berichtigt' })).error).toBeNull();
    expect((await saldoStart('2026-08-01')).error).toBeNull();
    expect(await urlaubstage()).toEqual(['2026-08-10', '2026-08-11', '2026-08-12', '2026-09-07', '2026-09-08']);
  });
});
