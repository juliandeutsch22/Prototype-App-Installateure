/**
 * ANNAHME PER LINK RECHTSSICHER (Durchsicht 23.11.2026: A-9, N-A-1 / E-F20;
 * Kanzleirecherche K-4, K-8) — gegen die echte Datenbank.
 *
 * Festgehalten wird:
 * - der Schnappschuss eines neuen Links trägt die Rechtstexte (`fassung: 2`,
 *   `recht`) und die Prüfsumme deckt sie; Verbraucher wie `istUnternehmerKunde`;
 *   Muster und Platzhalter in SQL wortgleich mit `shared/annahmeRecht.ts`;
 * - die Annahme verlangt bei Verbrauchern E-Mail und „gelesen“, hält das
 *   Verlangen nach § 10 fest; die alte Überladung und alte Links bleiben;
 * - nach „Annahme zurücknehmen“ meldet der Link nicht mehr „angenommen“
 *   (N-A-1), der Nachweis bleibt, der Grund geht nicht hinaus;
 * - die Rücktrittsfunktion (§ 13a): nur Verbraucher, nur in der Frist, ein
 *   zweites Mal ändert nichts; das Büro sieht ihn bis zur Rücknahme;
 * - Bestätigung über den Belegversand: Rolle, Antwortadresse, Rate-Limit;
 * - der früheste Arbeitsbeginn für die Planung; Push; Datenauskunft, Löschung;
 * - die AGB als PDF: nur PDF, nur die Spitze, je Link die damalige Datei.
 *
 * GEGENPROBE (gesehen): ohne `20261130080000_annahme_recht.sql` ist jede
 * Prüfung hier rot — der Schnappschuss trägt `fassung: 1`, die Funktionen und
 * Spalten fehlen, nach der Rücknahme meldet der Link „angenommen“. Grün mit
 * und ohne Migration bleiben nur die Prüfungen „bleibt gleich“.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import {
  MUSTER_BELEHRUNG, MUSTER_FASSUNG, MUSTER_FORMULAR, textFuellen, unternehmerAngabe,
} from '@shared/annahmeRecht';
import { istUnternehmerKunde } from '@/lib/uid';

const A = 'annahmerecht-a';
let db: Client;
let chefin: Konto;
let pl: Konto;
let monteur: Konto;
let buch: Konto;
let privat = '';
let firma = '';
let lauf = 0;

const BILD = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const PDF = Buffer.from('%PDF-1.4\n% AGB des Betriebs\n%%EOF\n').toString('base64');

async function angebot(kunde: string | null, name = 'Familie Recht'): Promise<string> {
  lauf += 1;
  const { data, error } = await chefin.client.rpc('angebot_speichern', {
    p_id: null,
    p_kopf: {
      quote_number: `AN-RE-${Date.now()}-${lauf}`, customer_id: kunde, customer_name: name, address: 'Rechtsweg 1, 1010 Wien',
      quote_date: '2026-11-20', valid_until: '2099-12-31', vat_rate: 0.2, status: 'Versendet', kalkulierte_stunden: 4,
      subtotal_netto: 280, total_netto: 280, total_vat: 56, total_brutto: 336,
    },
    p_positionen: [{ label: 'Montage Therme', qty: 4, unit: 'h', unit_price: 70, netto: 280, ist_arbeitszeit: true }],
  });
  if (error) throw new Error(error.message);
  return String(data);
}

async function link(id: string): Promise<{ id: string; schluessel: string }> {
  const { data, error } = await chefin.client.rpc('angebot_link_erzeugen', { p_angebot: id, p_abrechnung: 'Pauschal', p_praefix: 'RE' });
  if (error) throw new Error(error.message);
  return data as { id: string; schluessel: string };
}

const annehmen = (s: string, e: { email?: string | null; gelesen?: boolean | null; verlangt?: boolean | null } = {}) =>
  admin.rpc('angebot_link_annehmen', {
    p_hash: sha(s), p_name: 'Maria Recht', p_unterschrift: BILD, p_bestaetigt: true,
    p_email: e.email === undefined ? 'maria@example.at' : e.email,
    p_gelesen: e.gelesen === undefined ? true : e.gelesen,
    p_verlangt: e.verlangt === undefined ? false : e.verlangt,
  });
const annehmenAlt = (s: string) =>
  admin.rpc('angebot_link_annehmen', { p_hash: sha(s), p_name: 'Maria Alt', p_unterschrift: BILD, p_bestaetigt: true });
const widerrufen = (s: string, name = 'Maria Recht', email = 'maria@example.at') =>
  admin.rpc('angebot_link_vertrag_widerrufen', { p_hash: sha(s), p_name: name, p_email: email });
const abruf = (s: string) => admin.rpc('angebot_link_abruf', { p_hash: sha(s) });

async function zeile(id: string) {
  return (await admin.from('angebot_links').select('*').eq('id', id).single()).data as Record<string, unknown>;
}
async function zustandIntern(linkId: string): Promise<{ zustand: string; kundensicht: string | null }> {
  const { rows } = await db.query<{ zustand: string; kundensicht: string | null }>(
    `select app.angebot_link_zustand(l, q) as zustand, app.angebot_link_kundensicht(l, q) as kundensicht
       from public.angebot_links l join public.quotes q on q.id = l.quote_id where l.id = $1`, [linkId]);
  return rows[0];
}
/** Den Link so stellen, als wäre vor `tage` Tagen angenommen worden. */
async function angenommenVor(linkId: string, tage: number) {
  await db.query(`update public.angebot_links set angenommen_am = now() - make_interval(days => $2) where id = $1`, [linkId, tage]);
}

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();
  await betriebAnlegen(A, 'Recht Installationen GmbH');
  await admin.from('companies').update({
    address_line: 'Werkstraße 1, 1010 Wien', contact_line: 'Tel. 01 234 56', beleg_mail_antwort: 'office@recht.at',
    annahme_agb_text: null, annahme_belehrung: null, annahme_agb_pdf: null,
  }).eq('id', A);
  chefin = await konto(A, 'Geschäftsführung', 'ar-chefin');
  pl = await konto(A, 'Projektleiter', 'ar-pl');
  monteur = await konto(A, 'Mitarbeiter', 'ar-monteur');
  buch = await konto(A, 'Buchhaltung', 'ar-buch');
  privat = (await admin.from('customers').insert({ company_id: A, name: 'Familie Recht', kundenart: 'privat' }).select('id').single()).data!.id;
  firma = (await admin.from('customers').insert({ company_id: A, name: 'Hausverwaltung Recht GmbH', kundenart: 'unternehmen' }).select('id').single()).data!.id;
}, 60_000);
afterAll(async () => { await db?.end(); });

describe('Der Schnappschuss trägt die Rechtstexte (A-9, K-4)', () => {
  it('Verbraucher: Belehrung und Formular gefüllt, Fassung 2 — die Prüfsumme deckt sie', async () => {
    const l = await link(await angebot(privat));
    const z = await zeile(l.id);
    const stand = z.schnappschuss as Record<string, unknown>;
    expect(stand.fassung).toBe(2);
    const recht = stand.recht as Record<string, unknown>;
    expect(recht).toMatchObject({ verbraucher: true, agb: null, musterFassung: MUSTER_FASSUNG, belehrungEigen: false });
    const unternehmer = unternehmerAngabe(stand.aussteller as Record<string, string>, 'office@recht.at');
    expect(unternehmer).toBe('Recht Installationen GmbH, Werkstraße 1, 1010 Wien, Tel. 01 234 56, E-Mail: office@recht.at');
    expect(recht.belehrung).toBe(textFuellen(MUSTER_BELEHRUNG, unternehmer));
    expect(recht.formular).toBe(textFuellen(MUSTER_FORMULAR, unternehmer));
    // Die Prüfsumme läuft über den ganzen Stand als Text — also auch über die Rechtstexte.
    const text = (await db.query<{ t: string }>('select schnappschuss::text as t from public.angebot_links where id = $1', [l.id])).rows[0].t;
    expect(text).toContain('Widerrufsbelehrung');
    expect(z.schnappschuss_hash).toBe(sha(text));
  });

  it('Unternehmer bekommt keine Belehrung; die AGB des Betriebs stehen bei beiden — mit dem Stand von damals', async () => {
    await admin.from('companies').update({ annahme_agb_text: 'Es gelten unsere AGB, Fassung 1.' }).eq('id', A);
    const lf = await link(await angebot(firma, 'Hausverwaltung Recht GmbH'));
    const lp = await link(await angebot(privat));
    await admin.from('companies').update({ annahme_agb_text: 'Fassung 2 — später geändert.' }).eq('id', A);
    const rf = (await zeile(lf.id)).schnappschuss as { recht: Record<string, unknown> };
    const rp = (await zeile(lp.id)).schnappschuss as { recht: Record<string, unknown> };
    expect(rf.recht).toMatchObject({ verbraucher: false, agb: { text: 'Es gelten unsere AGB, Fassung 1.' }, belehrung: null, formular: null });
    expect(rp.recht).toMatchObject({ verbraucher: true, agb: { text: 'Es gelten unsere AGB, Fassung 1.' } });
    await admin.from('companies').update({ annahme_agb_text: null }).eq('id', A);
  });

  it('eine ergänzte Belehrung des Betriebs steht statt des Musters — gefüllt', async () => {
    await admin.from('companies').update({ annahme_belehrung: `${MUSTER_BELEHRUNG}\n\nErgänzung: Termine nach Absprache.` }).eq('id', A);
    const l = await link(await angebot(privat));
    const recht = ((await zeile(l.id)).schnappschuss as { recht: Record<string, unknown> }).recht;
    expect(recht.belehrungEigen).toBe(true);
    expect(String(recht.belehrung)).toMatch(/Ergänzung: Termine nach Absprache\.$/);
    expect(String(recht.belehrung)).not.toContain('{unternehmer}');
    await admin.from('companies').update({ annahme_belehrung: null }).eq('id', A);
  });

  /*
    DIE FASSUNG AB 1.10.2026 (24.12.2026). Gegenprobe (gesehen): vor
    20261224005000 rot — der ergänzte alte Text trug die Fassungsangabe, und
    der Stand der Links kannte `belehrung_veraltet` nicht.
  */
  it('ein eigener Text auf der alten Fassung: keine Fassungsangabe, und der Link ist gekennzeichnet — das Muster nicht', async () => {
    const stand = async (a: string) => {
      const { data, error } = await chefin.client.rpc('angebot_links_stand', { p_angebot: a });
      expect(error).toBeNull();
      return (data as Array<Record<string, unknown>>)[0];
    };
    const recht = async (id: string) => ((await zeile(id)).schnappschuss as { recht: Record<string, unknown> }).recht;
    await admin.from('companies').update({ annahme_belehrung: 'Widerrufsbelehrung — auch auf unserer Webseite.' }).eq('id', A);
    const altesAngebot = await angebot(privat);
    const alt = await link(altesAngebot);
    await admin.from('companies').update({ annahme_belehrung: null }).eq('id', A);
    expect(await recht(alt.id)).toMatchObject({ belehrungEigen: true, musterFassung: null });
    expect(await stand(altesAngebot)).toMatchObject({ belehrung_veraltet: true });

    const neuesAngebot = await angebot(privat);
    await link(neuesAngebot);
    expect(await stand(neuesAngebot)).toMatchObject({ belehrung_veraltet: false });
    // Unternehmer haben keine Belehrung — also auch keine veraltete.
    const firmaAngebot = await angebot(firma, 'Hausverwaltung Recht GmbH');
    await link(firmaAngebot);
    expect((await stand(firmaAngebot)).belehrung_veraltet).toBe(false);

    const { rows } = await db.query<{ muster: boolean; umbruch: boolean; leer: boolean }>(
      `select app.belehrung_veraltet(app.annahme_muster('belehrung')) as muster,
              app.belehrung_veraltet(E'Sie können Ihr\n Widerrufsrecht  auch online unter X') as umbruch,
              app.belehrung_veraltet(null) as leer`);
    expect(rows[0]).toEqual({ muster: false, umbruch: false, leer: true });
  });

  it('Muster und Platzhalter: SQL wortgleich mit shared/annahmeRecht.ts', async () => {
    const { rows } = await db.query<{ b: string; f: string; fassung: string }>(
      `select app.annahme_muster('belehrung') as b, app.annahme_muster('formular') as f, app.annahme_muster('fassung') as fassung`);
    expect(rows[0]).toEqual({ b: MUSTER_BELEHRUNG, f: MUSTER_FORMULAR, fassung: MUSTER_FASSUNG });
    const faelle: Array<[Record<string, string>, string | null]> = [
      [{ name: 'A GmbH', addressLine: 'Gasse 1, 1010 Wien', contactLine: 'office@a.at' }, 'office@a.at'],
      [{ name: 'B', strasse: 'Weg 2', plz: '2340', ort: 'Mödling' }, 'b@b.at'],
      [{ name: 'C', contactLine: 'Tel. 1' }, null],
      [{}, ''],
    ];
    for (const [angaben, mail] of faelle) {
      const r = await db.query<{ u: string }>('select app.annahme_unternehmer($1::jsonb, $2) as u', [JSON.stringify(angaben), mail]);
      expect(r.rows[0].u).toBe(unternehmerAngabe(angaben, mail));
    }
  });

  it('Verbraucher wie istUnternehmerKunde (Verzugszinsen) — dieselben Fälle', async () => {
    const faelle: Array<[string | null, string | null]> = [
      ['privat', null], ['privat', 'ATU12345678'], ['unternehmen', null], ['unternehmen', 'ATU1'],
      [null, null], [null, ''], [null, ' at u 1234-5678 '], [null, 'ATU12345678'],
    ];
    for (const [art, uid] of faelle) {
      const r = await db.query<{ v: boolean }>('select app.kunde_ist_verbraucher($1, $2) as v', [art, uid]);
      expect(r.rows[0].v, `${art} ${uid}`).toBe(!istUnternehmerKunde({ kundenart: art as 'privat' | null, vatId: uid }));
    }
  });
});

describe('Annahme mit Rechtstexten', () => {
  it('Verbraucher: ohne E-Mail oder ohne „gelesen“ nicht — mit beidem angenommen, Verlangen festgehalten', async () => {
    const l = await link(await angebot(privat));
    expect((await annehmen(l.schluessel, { email: null })).error?.message).toMatch(/E-Mail/);
    expect((await annehmen(l.schluessel, { email: 'kein-at' })).error?.message).toMatch(/E-Mail/);
    expect((await annehmen(l.schluessel, { gelesen: false })).error?.message).toMatch(/gelesen/);
    expect((await zeile(l.id)).angenommen_am).toBeNull();
    const r = await annehmen(l.schluessel, { verlangt: true });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ zustand: 'angenommen', neu: true, link_id: l.id, email: 'maria@example.at' });
    expect((r.data as { widerruf_bis: string }).widerruf_bis).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await zeile(l.id)).toMatchObject({ angenommen_email: 'maria@example.at', rechtstexte_gelesen: true, vorzeitig_verlangt: true });
  });

  it('Unternehmer mit AGB: „gelesen“ nötig, keine E-Mail — ohne AGB nichts davon', async () => {
    await admin.from('companies').update({ annahme_agb_text: 'AGB.' }).eq('id', A);
    const mit = await link(await angebot(firma, 'Hausverwaltung Recht GmbH'));
    await admin.from('companies').update({ annahme_agb_text: null }).eq('id', A);
    const ohne = await link(await angebot(firma, 'Hausverwaltung Recht GmbH'));
    expect((await annehmen(mit.schluessel, { email: null, gelesen: false })).error?.message).toMatch(/gelesen/);
    expect((await annehmen(mit.schluessel, { email: null, gelesen: true })).error).toBeNull();
    expect(await zeile(mit.id)).toMatchObject({ rechtstexte_gelesen: true, vorzeitig_verlangt: null, angenommen_email: null });
    expect((await annehmen(ohne.schluessel, { email: null, gelesen: false })).error).toBeNull();
    // Kein Widerruf für Unternehmer.
    expect((await abruf(ohne.schluessel)).data).not.toHaveProperty('widerruf_bis');
  });

  it('bleibt gleich: die alte Überladung (vier Angaben) nimmt an wie bisher — ohne etwas dazu festzuhalten', async () => {
    const l = await link(await angebot(privat));
    const r = await annehmenAlt(l.schluessel);
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ zustand: 'angenommen', neu: true, name: 'Maria Alt' });
    expect(r.data).not.toHaveProperty('link_id');
    expect(await zeile(l.id)).toMatchObject({ angenommen_email: null, rechtstexte_gelesen: null, vorzeitig_verlangt: null });
  });

  it('bleibt gleich: ein alter Link (Fassung 1) antwortet wie bisher und nimmt ohne E-Mail an', async () => {
    const l = await link(await angebot(privat));
    await db.query(`update public.angebot_links set schnappschuss = (schnappschuss - 'recht') || '{"fassung": 1}'::jsonb where id = $1`, [l.id]);
    const offen = (await abruf(l.schluessel)).data as Record<string, unknown>;
    expect(Object.keys(offen).sort()).toEqual(['gueltig_bis', 'pruefsumme', 'schnappschuss', 'zustand']);
    expect((await annehmen(l.schluessel, { email: null, gelesen: null })).error).toBeNull();
    const danach = (await abruf(l.schluessel)).data as Record<string, unknown>;
    expect(Object.keys(danach).sort()).toEqual(['entschieden_am', 'gueltig_bis', 'name', 'pruefsumme', 'schnappschuss', 'zustand']);
  });
});

describe('Nach „Annahme zurücknehmen“ (N-A-1, E-F20)', () => {
  it('der Link meldet „zurueckgenommen“ statt „angenommen“ — mit Datum, ohne Grund; der Nachweis bleibt', async () => {
    const id = await angebot(privat);
    const l = await link(id);
    await annehmen(l.schluessel);
    expect(await zustandIntern(l.id)).toEqual({ zustand: 'angenommen', kundensicht: 'angenommen' });
    expect((await chefin.client.rpc('angebot_annahme_zuruecknehmen', { p_angebot: id, p_grund: 'Interner Grund XYZ' })).error).toBeNull();
    expect(await zustandIntern(l.id)).toEqual({ zustand: 'zurueckgenommen', kundensicht: 'zurueckgenommen' });
    const r = (await abruf(l.schluessel)).data as Record<string, unknown>;
    expect(r).toMatchObject({ zustand: 'zurueckgenommen', name: 'Maria Recht' });
    expect(typeof r.zurueckgenommen_am).toBe('string');
    expect(JSON.stringify(r)).not.toContain('Interner Grund XYZ');
    expect(await zeile(l.id)).toMatchObject({ angenommen_name: 'Maria Recht', angenommen_unterschrift: BILD });
    // Annehmen und Ablehnen ändern daran nichts.
    expect((await annehmen(l.schluessel)).data).toMatchObject({ zustand: 'zurueckgenommen', neu: false });
    expect((await admin.from('quotes').select('status').eq('id', id).single()).data).toEqual({ status: 'Versendet' });
    // Das Büro liest denselben Zustand.
    const { data: stand } = await chefin.client.rpc('angebot_links_stand', { p_angebot: id });
    expect((stand as Array<Record<string, unknown>>)[0]).toMatchObject({ zustand: 'zurueckgenommen' });
  });

  it('intern wieder angenommen: der Link sagt wieder „angenommen“', async () => {
    const id = await angebot(privat);
    const l = await link(id);
    await annehmen(l.schluessel);
    await chefin.client.rpc('angebot_annahme_zuruecknehmen', { p_angebot: id, p_grund: 'Fehlklick' });
    expect((await chefin.client.rpc('angebot_annehmen', { p_angebot: id, p_praefix: 'RE', p_abrechnung: 'Pauschal' })).error).toBeNull();
    expect((await zustandIntern(l.id)).zustand).toBe('angenommen');
  });
});

describe('Rücktrittsfunktion (§ 13a FAGG)', () => {
  it('Verbraucher widerruft in der Frist — einmal; das Büro sieht ihn bis zur Rücknahme, die Baustelle bleibt', async () => {
    const id = await angebot(privat);
    const l = await link(id);
    await annehmen(l.schluessel);
    expect((await widerrufen(l.schluessel, ' ')).error?.message).toMatch(/Namen/);
    expect((await widerrufen(l.schluessel, 'Maria Recht', 'x')).error?.message).toMatch(/E-Mail/);
    const r = await widerrufen(l.schluessel, '  Maria Recht ', ' maria@example.at ');
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ zustand: 'vertrag_widerrufen', neu: true, link_id: l.id, widerruf_name: 'Maria Recht', widerruf_email: 'maria@example.at' });
    expect((await widerrufen(l.schluessel)).data).toMatchObject({ zustand: 'vertrag_widerrufen', neu: false });
    expect((await zeile(l.id)).widerruf_name).toBe('Maria Recht');
    const q = (await admin.from('quotes').select('status, project_id').eq('id', id).single()).data!;
    expect(q.status).toBe('Angenommen');
    expect(q.project_id).not.toBeNull();

    for (const k of [chefin, pl, buch]) {
      const { data, error } = await k.client.rpc('angebot_widerrufe_offen');
      expect(error, k.rolle).toBeNull();
      expect((data as Array<{ link: string }>).some((w) => w.link === l.id), k.rolle).toBe(true);
    }
    expect((await monteur.client.rpc('angebot_widerrufe_offen')).error).not.toBeNull();

    expect((await chefin.client.rpc('angebot_annahme_zuruecknehmen', { p_angebot: id, p_grund: 'Widerruf des Kunden' })).error).toBeNull();
    const { data: danach } = await chefin.client.rpc('angebot_widerrufe_offen');
    expect((danach as Array<{ link: string }>).some((w) => w.link === l.id)).toBe(false);
    // Die Seite zeigt weiter den Widerruf, nicht die Rücknahme.
    expect((await abruf(l.schluessel)).data).toMatchObject({ zustand: 'vertrag_widerrufen' });
  });

  it('nach der Frist, bei Unternehmern und bei offenen Links nicht', async () => {
    const spaet = await link(await angebot(privat));
    await annehmen(spaet.schluessel);
    await angenommenVor(spaet.id, 25);
    expect((await widerrufen(spaet.schluessel)).error?.message).toMatch(/nicht \(mehr\) widerrufen/);
    const u = await link(await angebot(firma, 'Hausverwaltung Recht GmbH'));
    await annehmen(u.schluessel, { email: null });
    expect((await widerrufen(u.schluessel)).error?.message).toMatch(/nicht \(mehr\) widerrufen/);
    const offen = await link(await angebot(privat));
    expect((await widerrufen(offen.schluessel)).error?.message).toMatch(/nicht \(mehr\) widerrufen/);
    expect((await zeile(offen.id)).vertrag_widerrufen_am).toBeNull();
  });

  it('die Frist: 14 Tage ab Abschluss, Ende auf Samstag, Sonntag oder Feiertag rückt auf den nächsten Werktag', async () => {
    const faelle: Array<[string, string]> = [
      ['2026-11-02T10:00:00+01:00', '2026-11-16'], // Montag → Montag
      ['2026-11-07T10:00:00+01:00', '2026-11-23'], // Samstag + 14 = Samstag → Montag
      ['2026-12-11T10:00:00+01:00', '2026-12-28'], // Fr 25.12. (Feiertag), 26.12., So → Mo
      ['2026-11-02T23:30:00+01:00', '2026-11-16'], // spät am Abend: der Tag in Wien zählt
    ];
    for (const [ab, ende] of faelle) {
      const r = await db.query<{ e: string }>(`select to_char(app.ruecktritt_frist_ende($1::timestamptz), 'YYYY-MM-DD') as e`, [ab]);
      expect(r.rows[0].e, ab).toBe(ende);
    }
  });

  it('nur der Dienstschlüssel widerruft — kein Konto ruft die Funktion selbst', async () => {
    const l = await link(await angebot(privat));
    await annehmen(l.schluessel);
    const r = await chefin.client.rpc('angebot_link_vertrag_widerrufen', { p_hash: sha(l.schluessel), p_name: 'X Y', p_email: 'x@y.at' });
    expect(r.error).not.toBeNull();
    expect((await zeile(l.id)).vertrag_widerrufen_am).toBeNull();
  });
});

describe('Bestätigung über den Belegversand', () => {
  it('Daten und Protokoll: Dienst oder Führung; mit Blindkopie an den Betrieb; im Stand des Links', async () => {
    const id = await angebot(privat);
    const l = await link(id);
    await annehmen(l.schluessel, { verlangt: true });
    const d = await admin.rpc('annahme_mail_daten', { p_link: l.id, p_art: 'annahme' });
    expect(d.error).toBeNull();
    expect(d.data).toMatchObject({ art: 'annahme', name: 'Maria Recht', verlangt: true, an: 'maria@example.at', firma: 'Recht Installationen GmbH' });
    expect((d.data as { recht: { verbraucher: boolean } }).recht.verbraucher).toBe(true);
    expect((await monteur.client.rpc('annahme_mail_daten', { p_link: l.id, p_art: 'annahme' })).error).not.toBeNull();

    const v = await admin.rpc('annahme_mail_vorbereiten', {
      p_link: l.id, p_art: 'annahme', p_betreff: 'Bestätigung', p_anhang_bytes: 100, p_anhang_sha256: 'a'.repeat(64),
    });
    expect(v.error).toBeNull();
    const vid = (v.data as { id: string }).id;
    const zeileV = (await admin.from('beleg_versand').select('*').eq('id', vid).single()).data!;
    expect(zeileV).toMatchObject({ art: 'annahme', an: ['maria@example.at'], kopie_an: 'office@recht.at', von_uid: null, von_name: 'Kunde über Link: Maria Recht', quote_id: id });
    expect((await admin.rpc('beleg_versand_festhalten', { p_id: vid, p_ok: true })).error).toBeNull();
    const { data: stand } = await chefin.client.rpc('angebot_links_stand', { p_angebot: id });
    expect((stand as Array<Record<string, unknown>>)[0]).toMatchObject({
      verbraucher: true, vorzeitig_verlangt: true, bestaetigung: { zustand: 'versendet' },
    });
    // Die Seite des Kunden erfährt, dass sie hinausging.
    expect((await abruf(l.schluessel)).data).toMatchObject({ bestaetigung: 'versendet' });
    // Die Buchhaltung liest das Protokoll, wie beim Angebot.
    expect((await buch.client.from('beleg_versand').select('id').eq('id', vid)).data).toHaveLength(1);
  });

  it('ohne Antwortadresse keine Mail; höchstens fünf je Stunde; erneut senden nur die Führung', async () => {
    const id = await angebot(privat);
    const l = await link(id);
    await annehmen(l.schluessel);
    const vorbereiten = (k = admin) => k.rpc('annahme_mail_vorbereiten', {
      p_link: l.id, p_art: 'annahme', p_betreff: 'Bestätigung', p_anhang_bytes: 100, p_anhang_sha256: 'b'.repeat(64),
    });
    await admin.from('companies').update({ beleg_mail_antwort: null }).eq('id', A);
    expect((await vorbereiten()).error?.message).toMatch(/Antwortadresse/);
    await admin.from('companies').update({ beleg_mail_antwort: 'office@recht.at' }).eq('id', A);
    expect((await vorbereiten(monteur.client)).error).not.toBeNull();
    expect((await vorbereiten(pl.client)).error).toBeNull();
    for (let i = 0; i < 4; i += 1) expect((await vorbereiten()).error).toBeNull();
    expect((await vorbereiten()).error?.message).toMatch(/fünfmal/);
  });
});

describe('Früheste Arbeit, Push, Datenauskunft, Löschung', () => {
  it('ohne Verlangen: früheste Arbeit am Tag nach der Frist — mit Verlangen nichts; ohne Recht eine leere Liste', async () => {
    const ohne = await angebot(privat);
    const lo = await link(ohne);
    await annehmen(lo.schluessel, { verlangt: false });
    const mit = await angebot(privat);
    const lm = await link(mit);
    await annehmen(lm.schluessel, { verlangt: true });
    const nummer = (id: string) => admin.from('quotes').select('project_number').eq('id', id).single();
    const bo = (await nummer(ohne)).data!.project_number as string;
    const bm = (await nummer(mit)).data!.project_number as string;
    const { data } = await pl.client.rpc('baustelle_ruecktrittsfrist', { p_baustelle: bo });
    const [e] = data as Array<{ frist_ende: string; fruehester_beginn: string; verlangt: boolean }>;
    const tag = (s: string) => new Date(`${s}T12:00:00Z`).getTime();
    expect((tag(e.fruehester_beginn) - tag(e.frist_ende)) / 86_400_000).toBe(1);
    expect(e.verlangt).toBe(false);
    expect((await pl.client.rpc('baustelle_ruecktrittsfrist', { p_baustelle: bm })).data).toEqual([]);
    expect((await monteur.client.rpc('baustelle_ruecktrittsfrist', { p_baustelle: bo })).data).toEqual([]);
  });

  it('der Widerruf meldet sich genau einmal per Push — nach der Annahme', async () => {
    const l = await link(await angebot(privat));
    await annehmen(l.schluessel);
    expect((await admin.rpc('push_angebot_link', { p_link: l.id })).data).toMatchObject({ entscheidung: 'angenommen' });
    expect((await admin.rpc('push_angebot_link', { p_link: l.id })).data).toBeNull();
    await widerrufen(l.schluessel);
    expect((await admin.rpc('push_angebot_link', { p_link: l.id })).data).toMatchObject({ entscheidung: 'widerrufen', name: 'Maria Recht' });
    expect((await admin.rpc('push_angebot_link', { p_link: l.id })).data).toBeNull();
  });

  it('Datenauskunft nennt E-Mail und Widerruf; die Löschung nimmt die Adressen, der Nachweis bleibt', async () => {
    const k = (await admin.from('customers').insert({ company_id: A, name: 'Familie Auskunft', kundenart: 'privat' }).select('id').single()).data!.id;
    const l = await link(await angebot(k, 'Familie Auskunft'));
    await annehmen(l.schluessel);
    await widerrufen(l.schluessel, 'Maria Auskunft', 'auskunft@example.at');
    const { data } = await chefin.client.rpc('person_auskunft', { p_art: 'kunde', p_id: k });
    const e = (data as { daten: { annahme_links: Record<string, unknown>[] } }).daten.annahme_links[0];
    expect(e).toMatchObject({ angenommen_email: 'maria@example.at', widerruf_name: 'Maria Auskunft', widerruf_email: 'auskunft@example.at', rechtstexte_gelesen: true });
    expect((await chefin.client.rpc('person_loeschen', { p_art: 'kunde', p_id: k, p_nur_pruefen: false })).error).toBeNull();
    expect(await zeile(l.id)).toMatchObject({ angenommen_email: null, widerruf_email: null, angenommen_name: 'Maria Recht', widerruf_name: 'Maria Auskunft' });
  });
});

describe('Geschäftsbedingungen als PDF', () => {
  it('nur ein PDF, nur die Spitze; der Link zeigt die Datei von damals, über den Schlüssel', async () => {
    expect((await pl.client.rpc('annahme_agb_speichern', { p_name: 'AGB.pdf', p_inhalt: PDF })).error).not.toBeNull();
    expect((await chefin.client.rpc('annahme_agb_speichern', { p_name: 'AGB.pdf', p_inhalt: Buffer.from('kein pdf').toString('base64') })).error?.message)
      .toMatch(/kein PDF/);
    const r = await chefin.client.rpc('annahme_agb_speichern', { p_name: 'AGB 2026.pdf', p_inhalt: PDF });
    expect(r.error).toBeNull();
    const summe = (r.data as { sha256: string }).sha256;
    expect(summe).toBe(createHash('sha256').update(Buffer.from(PDF, 'base64')).digest('hex'));
    const l = await link(await angebot(privat));
    const recht = ((await zeile(l.id)).schnappschuss as { recht: { agb: { pdf: { sha256: string; name: string } } } }).recht;
    expect(recht.agb.pdf).toMatchObject({ sha256: summe, name: 'AGB 2026.pdf' });
    // Ein anderes PDF später ändert den Link nicht.
    await chefin.client.rpc('annahme_agb_speichern', { p_name: 'neu.pdf', p_inhalt: Buffer.from('%PDF-1.4\n% neu\n').toString('base64') });
    const agb = await admin.rpc('angebot_link_agb', { p_hash: sha(l.schluessel) });
    expect(agb.data).toMatchObject({ zustand: 'agb', name: 'AGB 2026.pdf', inhalt: PDF });
    expect((await chefin.client.rpc('annahme_agb_datei', { p_sha256: summe })).data).toMatchObject({ inhalt: PDF });
    expect((await monteur.client.rpc('annahme_agb_datei', { p_sha256: summe })).error).not.toBeNull();
    // Ein Verweis auf eine unbekannte Datei wird nicht gespeichert; die Tabelle schreibt niemand direkt.
    expect((await chefin.client.from('companies').update({ annahme_agb_pdf: 'c'.repeat(64) }).eq('id', A)).error?.message).toMatch(/AGB-Datei/);
    expect((await chefin.client.from('annahme_agb_dateien').insert({ company_id: A, sha256: 'd'.repeat(64), name: 'x', bytes: 9, inhalt: '\\x00' })).error)
      .not.toBeNull();
    await admin.from('companies').update({ annahme_agb_pdf: null }).eq('id', A);
  });
});
