/**
 * Löschen je Person (DSGVO Art. 17) — gegen die echte Datenbank (offene
 * Punkte B8, Teil 2).
 *
 * Geprüft wird beides: was sofort geht, ist danach weg — und was
 * aufbewahrt werden muss, steht danach noch da, mit dem Datum, bis zu dem
 * es bleibt. Dazu der Probelauf, der nichts anfasst, und wer es darf.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { admin, betriebAnlegen, buchung, konto, type Konto } from './helfer';

const VERBINDUNG = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const BETRIEB = 'loeschen-b8';
const FREMD = 'loeschen-b8-fremd';

let chef: Konto;
let buch: Konto;
let monteur: Konto;
let kollege: Konto;
let fremdChef: Konto;
let baustelle: string;

type Bericht = {
  art: string;
  geloescht: boolean;
  ganz: boolean;
  sofort: Record<string, number>;
  aufbewahren: { was: string; anzahl: number; bis: string; grund: string }[];
};

async function loeschen(wer: Konto, art: string, id: string, nurPruefen = true) {
  const { data, error } = await wer.client.rpc('person_loeschen', {
    p_art: art, p_id: id, p_nur_pruefen: nurPruefen,
  });
  return { b: data as Bericht | null, fehler: error };
}

async function einfuegen(tabelle: string, zeile: Record<string, unknown>): Promise<string> {
  const { data, error } = await admin.from(tabelle).insert(zeile).select('id').single();
  if (error) throw new Error(`${tabelle}: ${error.message}`);
  return (data as { id: string }).id;
}

const zaehle = async (tabelle: string, spalte: string, wert: string) => {
  const { count } = await admin.from(tabelle).select('*', { count: 'exact', head: true }).eq(spalte, wert);
  return count ?? 0;
};

const rechnung = (felder: Record<string, unknown>) => ({
  company_id: BETRIEB, project_number: 'B-LO-1', invoice_date: '2099-02-15', due_date: '2099-03-01',
  vat_rate: 20, total_netto: 100, total_vat: 20, total_brutto: 120, payment_status: 'Offen', ...felder,
});

beforeAll(async () => {
  await betriebAnlegen(BETRIEB, 'Löschen GmbH');
  await betriebAnlegen(FREMD, 'Fremd GmbH');
  chef = await konto(BETRIEB, 'Geschäftsführung', 'lochef');
  buch = await konto(BETRIEB, 'Buchhaltung', 'lobuch');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'lomon');
  kollege = await konto(BETRIEB, 'Mitarbeiter', 'lokol');
  fremdChef = await konto(FREMD, 'Geschäftsführung', 'lofremd');

  baustelle = await einfuegen('projects', {
    company_id: BETRIEB, project_number: 'B-LO-1', customer_name: 'Irgendwer', status: 'Aktiv',
    assigned_employees: [monteur.uid, kollege.uid], project_managers: [monteur.uid],
  });
  const eintrag = await einfuegen('time_entries', buchung(monteur, '2099-02-02', { project_number: 'B-LO-1' }));
  // Der Dienstschlüssel protokolliert nicht (E50) — die Zeile, wie sie das Anlegen in der App schriebe.
  await einfuegen('zeitbuchung_verlauf', {
    company_id: BETRIEB, eintrag_id: eintrag, user_id: monteur.uid, datum: '2099-02-02', art: 'angelegt',
    von_uid: monteur.uid,
  });
  // M06b: eine freie Angabe an der Buchung — sie gehört zur Arbeitszeitaufzeichnung.
  const feld = await einfuegen('zeitfeld_definitionen', { company_id: BETRIEB, name: 'Kostenstelle', typ: 'text' });
  await einfuegen('zeitbuchung_feldwerte', {
    company_id: BETRIEB, eintrag_id: eintrag, feld_id: feld, user_id: monteur.uid, datum: '2099-02-02',
    typ: 'text', wert: 'Wien', fassung: 1,
  });
  // Ebenso das Änderungsjournal (M01b): eine Änderung der Stammdaten, wie sie die Geschäftsführung in der Akte machte.
  await einfuegen('aenderungsjournal', {
    company_id: BETRIEB, objektart: 'benutzer', objekt_id: monteur.uid, art: 'geaendert',
    aenderungen: { weekly_target_hours: { alt: 38.5, neu: 40 } }, von_uid: chef.uid, am: '2099-02-02T10:00:00Z',
  });
  await einfuegen('krankmeldungen', {
    company_id: BETRIEB, user_id: monteur.uid, user_name: 'M', von: '2099-04-01', bis: '2099-04-02',
  });
  await einfuegen('assignments', {
    company_id: BETRIEB, date: '2099-02-02', project_number: 'B-LO-1', user_id: monteur.uid,
  });
  await einfuegen('assignments', {
    company_id: BETRIEB, date: '2099-02-02', project_number: 'B-LO-1', user_id: kollege.uid,
  });
  await einfuegen('einsatz_material', {
    company_id: BETRIEB, date: '2099-02-02', project_number: 'B-LO-1', uids: [monteur.uid, kollege.uid],
  });
  // M04a: der Monteur ist Standardfahrer eines Fahrzeugs; ein zweites gehört dem Kollegen.
  await einfuegen('fahrzeuge', { company_id: BETRIEB, kennzeichen: 'W-LO-1', standardfahrer_uid: monteur.uid });
  const zweites = await einfuegen('fahrzeuge', { company_id: BETRIEB, kennzeichen: 'W-LO-2', standardfahrer_uid: kollege.uid });
  // M-7: das des Kollegen fährt der Monteur mit.
  await einfuegen('fahrzeug_fahrer', { company_id: BETRIEB, fahrzeug_id: zweites, user_id: monteur.uid });
  // Eine Bewegung im Lager, die er erfasst hat — Buchhaltungsunterlage, sie bleibt (Befund aus F14).
  const artikel = await einfuegen('materials', { company_id: BETRIEB, name: 'Rohr LO', lagerartikel: true, stock: 0 });
  await einfuegen('lagerbewegungen', {
    company_id: BETRIEB, material_id: artikel, art: 'zugang', menge: 1, bestand_nachher: 1,
    erfasst_von: monteur.uid, erfasst_von_name: 'M', created_at: '2099-02-02T10:00:00Z',
  });
  await admin.from('user_prefs').upsert({ user_id: monteur.uid, company_id: BETRIEB, push_tokens: ['t'] });
  // Die Kennung setzt ein Auslöser aus der Anmeldung — also schreibt der Monteur selbst.
  const { error } = await monteur.client.from('fehlerprotokoll').insert({ company_id: BETRIEB, art: 'fehler', nachricht: 'Absturz' });
  if (error) throw new Error(`fehlerprotokoll: ${error.message}`);
}, 180_000);

describe('Eine Person der Belegschaft', () => {
  it('muss zuerst deaktiviert sein', async () => {
    const { b, fehler } = await loeschen(chef, 'mitarbeiter', monteur.uid);
    expect(b).toBeNull();
    expect(fehler?.code).toBe('55000');
  });

  it('der Probelauf nennt, was geht und was bleibt — und fasst nichts an', async () => {
    await admin.from('users').update({ active: false }).eq('id', monteur.uid);
    const { b, fehler } = await loeschen(chef, 'mitarbeiter', monteur.uid);
    expect(fehler).toBeNull();
    expect(b!.geloescht).toBe(false);
    expect(b!.sofort).toEqual({
      einstellungen: 1, fehlerprotokoll: 1, einsaetze: 1, ruestlisten: 1, baustellen: 1, termine: 0, geburtsdatum: 0,
      // M04a: als Standardfahrer eingetragen — das geht sofort, das Fahrzeug bleibt.
      standardfahrer: 1,
      weiterer_fahrer: 1,
      // F13/F16: ihr Name an verbuchten Bankbewegungen und an Belegen per Mail (Prüfungen mit Inhalt:
      // `kontoauszugVerbuchen.test.ts`, `belegMail.test.ts`).
      bank_buchungen: 0, beleg_versand: 0,
      // M10/B09: Text und Anhänge ihrer Nachrichten, ihre Teilnahmen (Prüfung mit Inhalt: `nachrichten.test.ts`).
      nachrichten: 0, nachrichten_teilnehmer: 0,
      // E77: die Reaktionen der Person (Prüfung mit Inhalt: `nachrichtReaktionen.test.ts`).
      nachricht_reaktionen: 0,
      // E68: die eigene Einrichtung der Startseite (Prüfung mit Inhalt: `startseiteWahl.test.ts`).
      startseite: 0,
      // Paket 8 (Welle 2): Kontoumstellungen, Passwort-Bitten und Rücksetzungen des zweiten Faktors.
      kontoumstellungen: 0, passwort_anfragen: 0, zwei_faktor_ruecksetzungen: 0,
      // F14: Zählungen in offenen Zähllisten (Prüfung mit Inhalt: `inventurZaehlliste.test.ts`).
      offene_zaehllisten: 0,
      // K-6 (29.11.2026): von ihr gemeldete Klärfälle (Prüfung mit Inhalt: `scheinKlaerfach.test.ts`).
      scheine_nicht_angekommen: 0,
      // S-12: ihr Name an Plänen, Katalogzuordnungen und Zeitfeldern (Prüfung mit Inhalt: weiter unten).
      plaene_hochgeladen: 0, lieferantenartikel_zugeordnet: 0, zeitfeld_definitionen: 0,
      // N-S-5: der Zähler der Obergrenze (Prüfung mit Inhalt: `uidViesUndKalender.test.ts`).
      uid_versuche: 0,
    });
    expect(b!.aufbewahren).toEqual([
      { was: 'Zeitbuchungen', anzahl: 1, bis: '2106-12-31', grund: expect.stringContaining('§ 132 BAO') },
      // E50: der Verlauf der Buchung (hier ihr Anlegen) bleibt mit ihr aufbewahrt.
      { was: 'Änderungsprotokoll der Zeitbuchungen', anzahl: 1, bis: '2106-12-31', grund: expect.stringContaining('§ 132 BAO') },
      // M06b: die freien Angaben bleiben mit den Buchungen.
      { was: 'Freie Angaben der Zeitbuchungen', anzahl: 1, bis: '2106-12-31', grund: expect.stringContaining('§ 132 BAO') },
      // M01b: der Verlauf der Stammdaten ist Lohnunterlage und bleibt wie die Buchungen.
      { was: 'Änderungsjournal der Stammdaten', anzahl: 1, bis: '2106-12-31', grund: expect.stringContaining('§ 132 BAO') },
      { was: 'Krankmeldungen', anzahl: 1, bis: '2106-12-31', grund: expect.stringContaining('§ 132 BAO') },
      // Entsteht aus der Zeitbuchung (Auslöser der Monatsbilanz) und ist Lohnunterlage wie sie.
      { was: 'Monatsbilanzen', anzahl: 1, bis: '2106-12-31', grund: expect.stringContaining('§ 132 BAO') },
      // Befund aus F14: ihr Name im Bewegungsprotokoll des Lagers bleibt — und der Bericht sagt es.
      { was: 'Bewegungsprotokoll des Lagers', anzahl: 1, bis: '2106-12-31', grund: expect.stringContaining('§ 132 BAO') },
    ]);
    expect(await zaehle('assignments', 'user_id', monteur.uid)).toBe(1);
    expect(await zaehle('user_prefs', 'user_id', monteur.uid)).toBe(1);
  });

  it('löscht die Planung und die Einstellungen — Zeiten und Krankmeldungen bleiben', async () => {
    const { b, fehler } = await loeschen(chef, 'mitarbeiter', monteur.uid, false);
    expect(fehler).toBeNull();
    expect(b!.geloescht).toBe(true);
    for (const t of ['assignments', 'user_prefs', 'fehlerprotokoll']) {
      expect({ t, n: await zaehle(t, 'user_id', monteur.uid) }).toEqual({ t, n: 0 });
    }
    const { data: bau } = await admin.from('projects')
      .select('assigned_employees, project_managers').eq('id', baustelle).single();
    expect(bau).toEqual({ assigned_employees: [kollege.uid], project_managers: [] });
    const { data: ruest } = await admin.from('einsatz_material').select('uids').eq('project_number', 'B-LO-1').single();
    expect(ruest).toEqual({ uids: [kollege.uid] });
    // M04a: das Fahrzeug bleibt, ohne Standardfahrer; das des Kollegen bleibt, wie es ist.
    const { data: fz } = await admin.from('fahrzeuge').select('kennzeichen, standardfahrer_uid').eq('company_id', BETRIEB).order('kennzeichen');
    expect(fz).toEqual([
      { kennzeichen: 'W-LO-1', standardfahrer_uid: null },
      { kennzeichen: 'W-LO-2', standardfahrer_uid: kollege.uid },
    ]);
    // M-7: als weiterer Fahrer steht er nirgends mehr.
    expect(await zaehle('fahrzeug_fahrer', 'user_id', monteur.uid)).toBe(0);

    // Die Gegenprobe: was aufbewahrt werden muss, und was dem Kollegen gehört.
    expect(await zaehle('time_entries', 'user_id', monteur.uid)).toBe(1);
    expect(await zaehle('zeitbuchung_feldwerte', 'user_id', monteur.uid)).toBe(1);
    expect(await zaehle('krankmeldungen', 'user_id', monteur.uid)).toBe(1);
    expect(await zaehle('users', 'id', monteur.uid)).toBe(1);
    expect(await zaehle('assignments', 'user_id', kollege.uid)).toBe(1);
  });
});

/*
  S-12 (Durchsicht 23.11.2026): der Bericht nannte Scheine, Mahnungen, Angebote
  und Eingänge nicht, obwohl die Auskunft sie längst zählte. Die Spitze, die
  geht, hat an all dem gearbeitet — also legt diese Prüfung alles an.
*/
describe('Eine Person, die an Belegen gearbeitet hat', () => {
  let sie: Konto;
  let projekt: string;
  let artikel: string;
  let feld: string;

  beforeAll(async () => {
    sie = await konto(BETRIEB, 'Buchhaltung', 'lobeleg');
    const { data: person } = await admin.from('users').select('name').eq('id', sie.uid).single();
    const name = (person as { name: string }).name;
    const am = '2099-02-02T10:00:00Z';
    projekt = await einfuegen('projects', {
      company_id: BETRIEB, project_number: 'B-LO-S12', customer_name: 'Belegkunde', status: 'Aktiv',
    });
    const schein = await einfuegen('work_sheets', {
      id: randomUUID(), company_id: BETRIEB, project_number: 'B-LO-S12', datum: '2099-02-02', customer_name: 'Belegkunde',
      status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: sie.uid, erstellt_von_name: name,
    });
    await einfuegen('work_sheet_hours', {
      company_id: BETRIEB, work_sheet_id: schein, position: 1, datum: '2099-02-02', mitarbeiter: name, minuten: 60,
    });
    const u = { name: 'U', bild: 'data:image/png;base64,AAA', geraetZeit: 1776000000000 };
    const fertig = await admin.from('work_sheets').update({
      status: 'Unterschrieben', unterschrieben_am: am, unterschrift_monteur: u, unterschrift_kunde: u,
    }).eq('id', schein);
    if (fertig.error) throw new Error(fertig.error.message);
    const re = await einfuegen('invoices', rechnung({ customer_name: 'Belegkunde', invoice_number: 'LO-S12' }));
    await einfuegen('mahnungen', {
      company_id: BETRIEB, invoice_id: re, stufe: 1, datum: '2099-03-05', frist: '2099-03-19', spesen: 0,
      inhalt: {}, gemahnt_von: sie.uid, gemahnt_von_name: name,
    });
    await einfuegen('quotes', {
      company_id: BETRIEB, quote_number: 'AN-S12', customer_name: 'Belegkunde', quote_date: '2099-02-02',
      valid_until: '2099-03-02', status: 'Entwurf', vat_rate: 20, subtotal_netto: 100, total_netto: 100,
      total_vat: 20, total_brutto: 120, verworfen_am: am, verworfen_von_uid: sie.uid, verworfen_von_name: name,
    });
    await einfuegen('auftragseingaenge', {
      company_id: BETRIEB, nummer: 'EG-S12', quelle: 'telefon', neukunde_name: 'Belegkunde', anliegen: 'Tropft',
      eingegangen_am: am, created_at: am, erfasst_von_uid: sie.uid, erfasst_von_name: name,
    });
    await einfuegen('krankmeldungen', {
      company_id: BETRIEB, user_id: kollege.uid, user_name: 'K', von: '2099-05-01', bis: '2099-05-02',
      gemeldet_von_uid: sie.uid,
    });
    await einfuegen('project_documents', {
      company_id: BETRIEB, project_id: projekt, pfad: `baustellen/${BETRIEB}/${projekt}/plan.pdf`, dateiname: 'plan.pdf',
      mime: 'application/pdf', bytes: 10, hochgeladen_von: sie.uid, hochgeladen_von_name: name,
    });
    const lieferant = await einfuegen('suppliers', { company_id: BETRIEB, name: 'Großhandel LO' });
    artikel = await einfuegen('lieferantenartikel', {
      company_id: BETRIEB, supplier_id: lieferant, lieferanten_nr: 'S12', bezeichnung: 'Rohr',
      bestaetigt_von_uid: sie.uid, bestaetigt_von_name: name, bestaetigt_am: am,
    });
    feld = await einfuegen('zeitfeld_definitionen', {
      company_id: BETRIEB, name: 'S12', typ: 'text', geaendert_von_uid: sie.uid, geaendert_von_name: name,
    });
    await admin.from('users').update({ active: false }).eq('id', sie.uid);
  }, 120_000);

  const namen = async () => {
    const [d, a, f] = await Promise.all([
      admin.from('project_documents').select('hochgeladen_von, hochgeladen_von_name').eq('project_id', projekt).single(),
      admin.from('lieferantenartikel').select('bestaetigt_von_uid, bestaetigt_von_name, bezeichnung').eq('id', artikel).single(),
      admin.from('zeitfeld_definitionen').select('geaendert_von_uid, geaendert_von_name, name').eq('id', feld).single(),
    ]);
    return { d: d.data, a: a.data, f: f.data };
  };

  it('der Probelauf nennt die Belege mit Frist und die Vermerke mit Grund — und fasst nichts an', async () => {
    const vorher = await namen();
    const { b, fehler } = await loeschen(chef, 'mitarbeiter', sie.uid);
    expect(fehler).toBeNull();
    expect(b!.sofort).toMatchObject({ plaene_hochgeladen: 1, lieferantenartikel_zugeordnet: 1, zeitfeld_definitionen: 1 });
    const bao = expect.stringContaining('§ 132 BAO');
    for (const was of ['Handwerksscheine mit Unterschrift', 'Stunden auf Handwerksscheinen (nach dem Namen)',
      'Mahnungen', 'Angebote und Annahme-Links', 'Auftragseingänge']) {
      expect(b!.aufbewahren).toContainEqual({ was, anzahl: 1, bis: '2106-12-31', grund: bao });
    }
    expect(b!.aufbewahren).toContainEqual({
      was: 'Vermerke als Bearbeiter an anderen Einträgen', anzahl: 1, bis: null,
      grund: expect.stringContaining('gehört zum Eintrag'),
    });
    expect(await namen()).toEqual(vorher);
  });

  // Ein Entwurf ist kein Beleg: vorher stand er als „mit Unterschrift“ samt Frist nach § 132 BAO im Bericht.
  it('Entwürfe zählen nicht als unterschrieben, sondern stehen für sich — ohne Frist', async () => {
    const id = crypto.randomUUID();
    const neu = await admin.from('work_sheets').insert({
      id, company_id: BETRIEB, project_number: 'S12-E', customer_name: 'Entwurf', datum: '2026-12-01',
      status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: sie.uid, erstellt_von_name: 'x',
    });
    expect(neu.error).toBeNull();
    const { b, fehler } = await loeschen(chef, 'mitarbeiter', sie.uid);
    expect(fehler).toBeNull();
    expect(b!.aufbewahren).toContainEqual({
      was: 'Entwürfe und verworfene Handwerksscheine', anzahl: 1, bis: null, grund: expect.stringContaining('ohne Unterschrift'),
    });
    expect(b!.aufbewahren).toContainEqual(expect.objectContaining({ was: 'Handwerksscheine mit Unterschrift', anzahl: 1 }));
    expect((await admin.from('work_sheets').delete().eq('id', id)).error).toBeNull();
  });

  it('das Löschen nimmt ihren Namen von Plan, Zuordnung und Zeitfeld — die Einträge bleiben', async () => {
    const { b, fehler } = await loeschen(chef, 'mitarbeiter', sie.uid, false);
    expect(fehler).toBeNull();
    expect(b!.geloescht).toBe(true);
    expect(await namen()).toEqual({
      d: { hochgeladen_von: null, hochgeladen_von_name: null },
      a: { bestaetigt_von_uid: null, bestaetigt_von_name: null, bezeichnung: 'Rohr' },
      f: { geaendert_von_uid: null, geaendert_von_name: null, name: 'S12' },
    });
    // Belege tragen ihn weiter: das ist die Aussage des Berichts.
    expect(await zaehle('work_sheets', 'erstellt_von_uid', sie.uid)).toBe(1);
    expect(await zaehle('mahnungen', 'gemahnt_von', sie.uid)).toBe(1);
  });
});

/*
  DIE ZUORDNUNG. Jeder Schlüssel der Datenauskunft steht hier mit seinem
  Schicksal. Kommt in der Auskunft einer dazu, ist diese Prüfung rot, bis
  jemand entschieden hat, was beim Löschen mit ihm geschieht — genau das ist
  bei Scheinen und Mahnungen unterblieben.
    sofort: Schlüssel in `sofort` · auf: Zeile in „aufbewahrt“ · bleibt: Grund
*/
type Schicksal = { sofort: string } | { auf: string } | { bleibt: string };
const VERMERK = { auf: 'Vermerke als Bearbeiter an anderen Einträgen' };
const ZUORDNUNG: Record<string, Schicksal> = {
  konto: { bleibt: 'steht als Name auf aufbewahrten Einträgen; der Hinweis des Berichts sagt es' },
  anmeldung: { bleibt: 'gehört zum deaktivierten Konto; zweiter Faktor und Codes gehen sofort' },
  zeitkonto_anfang: { bleibt: 'Anfangsstand des Zeitkontos, Teil der aufbewahrten Arbeitszeit' },
  einstellungen: { sofort: 'einstellungen' },
  startseite: { sofort: 'startseite' },
  zeitbuchungen: { auf: 'Zeitbuchungen' },
  zeit_korrekturantraege: { auf: 'Korrekturanträge zu Arbeitszeiten' },
  zeit_sitzungen: { auf: 'Zeitsitzungen mit Verlauf' },
  zeit_monatsabschluesse: { bleibt: 'der Stand des Monats bleibt, ihr Name daran geht („Gelöschtes Konto“)' },
  zeitbuchungen_verlauf: { auf: 'Änderungsprotokoll der Zeitbuchungen' },
  zeitbuchungen_freie_angaben: { auf: 'Freie Angaben der Zeitbuchungen' },
  stammdaten_verlauf: { auf: 'Änderungsjournal der Stammdaten' },
  urlaube_und_zeitausgleich: { auf: 'Urlaube und Zeitausgleich' },
  krankmeldungen: { auf: 'Krankmeldungen' },
  sonderurlaub_und_freistellungen: { auf: 'Sonderurlaub und Freistellungen' },
  urlaub_hinweise: { auf: 'Hinweise vor der Verjährung von Urlaub' },
  urlaub_hinweise_nachgetragen: VERMERK,
  zeitkonto_buchungen: { auf: 'Buchungen am Zeitkonto' },
  zeitkonto_gebucht: VERMERK,
  urlaubsanspruch_anpassungen: { auf: 'Anpassungen des Urlaubsanspruchs' },
  monatsbilanzen: { auf: 'Monatsbilanzen' },
  einsaetze: { sofort: 'einsaetze' },
  fahrzeuge_als_standardfahrer: { sofort: 'standardfahrer' },
  fahrzeuge_als_weiterer_fahrer: { sofort: 'weiterer_fahrer' },
  ruestlisten: { sofort: 'ruestlisten' },
  baustellen: { sofort: 'baustellen' },
  materialanforderungen: { auf: 'Materialanforderungen' },
  scheine_erstellt: { auf: 'Handwerksscheine mit Unterschrift' },
  stunden_auf_scheinen: { auf: 'Stunden auf Handwerksscheinen (nach dem Namen)' },
  leistungsnachweise: { auf: 'Leistungsnachweise auf Rechnungen' },
  fehlerprotokoll: { sofort: 'fehlerprotokoll' },
  zweiter_faktor_ruecksetzungen: { sofort: 'zwei_faktor_ruecksetzungen' },
  passwort_anfragen: { sofort: 'passwort_anfragen' },
  kontoumstellungen: { sofort: 'kontoumstellungen' },
  kalenderabo: { bleibt: 'endet schon mit dem Deaktivieren, ohne das niemand gelöscht wird' },
  termine: { sofort: 'termine' },
  geburtsdatum: { sofort: 'geburtsdatum' },
  nachrichten: { sofort: 'nachrichten' },
  nachricht_reaktionen: { sofort: 'nachricht_reaktionen' },
  nachrichten_meldungen: { auf: 'Gemeldete Nachrichten' },
  begruendungen_arbeitszeit: { auf: 'Begründungen zu Arbeitszeitgrenzen' },
  scheine_nicht_angekommen: { sofort: 'scheine_nicht_angekommen' },
  zeitkonto_monatsstaende: { bleibt: 'gerechnete Zwischenstände, gehen beim Löschen mit; keine eigene Angabe' },
  // Als Bearbeiter an Einträgen anderer
  urlaube_entschieden: VERMERK,
  krankmeldungen_eingetragen: VERMERK,
  zeitbuchungen_bearbeitet: VERMERK,
  zeitbuchungen_angelegt: VERMERK,
  zeitbuchungen_verlauf_fuer_andere: VERMERK,
  zeitfeld_fassungen_veroeffentlicht: VERMERK,
  zeitfeld_definitionen_geaendert: { sofort: 'zeitfeld_definitionen' },
  aenderungsjournal_eintraege: VERMERK,
  kontoauszug_verbucht: { sofort: 'bank_buchungen' },
  belege_per_mail: { sofort: 'beleg_versand' },
  zahlungen_erfasst: VERMERK,
  angebote_verworfen: { auf: 'Angebote und Annahme-Links' },
  auftragseingaenge_erfasst: { auf: 'Auftragseingänge' },
  auftragseingaenge_bearbeitet: { auf: 'Auftragseingänge' },
  annahme_links_erzeugt: { auf: 'Angebote und Annahme-Links' },
  annahme_links_widerrufen: { auf: 'Angebote und Annahme-Links' },
  anforderungen_fuer_andere_erfasst: VERMERK,
  abholbereit_trotz_fehlbestand: VERMERK,
  exporte_uebergeben: { auf: 'Übergaben an die Kanzlei und Nachträge' },
  rueckgaben_geklaert: { auf: 'Geklärte Rückgaben nach der Rechnung' },
  export_nachtraege: { auf: 'Übergaben an die Kanzlei und Nachträge' },
  mahnungen_ausgestellt: { auf: 'Mahnungen' },
  rechnungskorrekturen_ausgestellt: { auf: 'Rechnungskorrekturen' },
  mahnungen_zurueckgenommen: { auf: 'Mahnungen' },
  betriebsurlaube_angelegt: VERMERK,
  einkaufsposten_angelegt: VERMERK,
  // M-9: der Beleg bleibt, der Name des Bestellers geht sofort.
  bestellungen_ausgeloest: VERMERK,
  plaene_hochgeladen: { sofort: 'plaene_hochgeladen' },
  kataloge_eingespielt: VERMERK,
  lieferantenartikel_zugeordnet: { sofort: 'lieferantenartikel_zugeordnet' },
  supportfreigaben: VERMERK,
  befehle_ausgefuehrt: VERMERK,
  lagerbewegungen_erfasst: { auf: 'Bewegungsprotokoll des Lagers' },
  inventur_gezaehlt: { auf: 'Inventurprotokolle' },
  inventuren_angelegt_oder_gebucht: { auf: 'Inventurprotokolle' },
  zweite_faktoren_zurueckgesetzt: { sofort: 'zwei_faktor_ruecksetzungen' },
  passwort_anfragen_erledigt: { sofort: 'passwort_anfragen' },
  konten_umgestellt: { sofort: 'kontoumstellungen' },
  uids_geprueft: VERMERK,
  uid_versuche: { sofort: 'uid_versuche' },
  freistellungen_entschieden: VERMERK,
  urlaubsansprueche_angepasst: VERMERK,
  termine_angelegt: VERMERK,
  arbeitszeit_begruendet: VERMERK,
};

describe('Auskunft und Löschbericht kennen dieselben Daten', () => {
  it('jeder Schlüssel der Auskunft hat ein Schicksal, und keiner zu viel', async () => {
    const { data, error } = await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: kollege.uid });
    expect(error).toBeNull();
    const a = data as { daten: Record<string, unknown>; als_bearbeiter: Record<string, unknown> };
    expect([...Object.keys(a.daten), ...Object.keys(a.als_bearbeiter)].sort()).toEqual(Object.keys(ZUORDNUNG).sort());
  });

  it('was die Zuordnung verspricht, steht in der Funktion', async () => {
    const db = new Client({ connectionString: VERBINDUNG });
    await db.connect();
    const { rows } = await db.query(`select pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure) as def`);
    await db.end();
    const def = (rows[0] as { def: string }).def;
    const { b } = await loeschen(chef, 'mitarbeiter', monteur.uid);
    const fehlt = Object.entries(ZUORDNUNG).filter(([, s]) => (
      'sofort' in s ? !(s.sofort in b!.sofort) : 'auf' in s ? !def.includes(`'was', '${s.auf}'`) && !def.includes(`'was','${s.auf}'`) : !s.bleibt
    )).map(([k]) => k);
    expect(fehlt).toEqual([]);
  });
});

describe('Ein Kunde', () => {
  it('mit Belegen: Wartungen und Kontaktdaten gehen, Belege bleiben, der Kunde wird inaktiv', async () => {
    const kunde = await einfuegen('customers', {
      company_id: BETRIEB, name: 'Familie Beleg', email: 'beleg@example.at', contact_phone: '0664 2', notes: 'Hund',
    });
    const bau = await einfuegen('projects', {
      company_id: BETRIEB, project_number: 'B-LO-2', customer_id: kunde, customer_name: 'Familie Beleg',
      status: 'Aktiv', contact_name: 'Frau Beleg', contact_phone: '0664 3',
    });
    await einfuegen('invoices', rechnung({ invoice_number: 'RE-LO-1', customer_id: kunde, customer_name: 'Familie Beleg' }));
    await einfuegen('wartungen', {
      company_id: BETRIEB, customer_id: kunde, customer_name: 'Familie Beleg', anlage: 'Therme',
      intervall_monate: 12, faellig_am: '2100-01-01',
    });
    /*
      SEINE AUFTRAGSEINGÄNGE (M02b): offene und abgelehnte gehen; der
      übernommene belegt, woher die Baustelle kam, und bleibt — ohne
      Ansprechpartner und Telefon, wie die Baustelle.
    */
    const eingang = (x: Record<string, unknown>) => einfuegen('auftragseingaenge', {
      company_id: BETRIEB, customer_id: kunde, quelle: 'telefon', anliegen: 'Tropft',
      ansprechpartner_name: 'Frau Beleg', ansprechpartner_telefon: '0664 4', ...x,
    });
    const eOffen = await eingang({});
    const eAbgelehnt = await eingang({ stand: 'abgelehnt', abgelehnt_grund: 'Kein Gebiet', abgelehnt_am: '2099-01-01T00:00:00Z' });
    const eUebernommen = await eingang({ stand: 'uebernommen', project_id: bau, uebernommen_am: '2099-01-01T00:00:00Z' });
    /*
      SEINE BETEILIGUNGEN AN LIEGENSCHAFTEN (M02c) gehen sofort, auch wenn er
      wegen Belegen bleibt; die Liegenschaft selbst bleibt.
    */
    const haus = await einfuegen('liegenschaften', { company_id: BETRIEB, bezeichnung: 'WHA Beleg' });
    const beteiligung = await einfuegen('liegenschaft_beteiligte', {
      company_id: BETRIEB, liegenschaft_id: haus, rolle: 'eigentuemer', customer_id: kunde,
    });

    const probe = await loeschen(chef, 'kunde', kunde);
    expect(probe.b!.ganz).toBe(false);
    // Seit M02a: offene Annahme-Links seiner Angebote werden widerrufen (hier keine). Seit M02b seine Eingänge,
    // seit M02c seine Beteiligungen an Liegenschaften.
    expect(probe.b!.sofort).toEqual({
      wartungen: 1, kontaktdaten: 2, termine: 0, auftragseingaenge: 2, liegenschaft_beteiligungen: 1, annahme_links: 0,
      // F16: Empfängeradressen seiner Belege per Mail (hier keine; mit Inhalt: `belegMail.test.ts`).
      mailversand_adressen: 0,
      // E-B9: Kunden, deren Post über ihn geht (hier keine; mit Inhalt: `rechnungsempfaenger.test.ts`).
      zustellungen: 0,
    });
    expect(await zaehle('liegenschaft_beteiligte', 'id', beteiligung)).toBe(1);
    expect(await zaehle('auftragseingaenge', 'customer_id', kunde)).toBe(3);
    expect(probe.b!.aufbewahren.map((a) => [a.was, a.anzahl, a.bis])).toEqual([
      ['Rechnungen samt Zahlungen', 1, '2106-12-31'],
      ['Baustellen mit Name und Adresse', 1, expect.stringMatching(/-12-31$/)],
    ]);
    expect(await zaehle('wartungen', 'customer_id', kunde)).toBe(1);

    await loeschen(chef, 'kunde', kunde, false);
    expect(await zaehle('wartungen', 'customer_id', kunde)).toBe(0);
    const { data: k } = await admin.from('customers')
      .select('name, email, contact_phone, notes, active').eq('id', kunde).single();
    expect(k).toEqual({ name: 'Familie Beleg', email: null, contact_phone: null, notes: null, active: false });
    const { data: b } = await admin.from('projects').select('contact_name, contact_phone').eq('id', bau).single();
    expect(b).toEqual({ contact_name: null, contact_phone: null });
    expect(await zaehle('invoices', 'customer_id', kunde)).toBe(1);
    expect(await zaehle('auftragseingaenge', 'id', eOffen)).toBe(0);
    expect(await zaehle('auftragseingaenge', 'id', eAbgelehnt)).toBe(0);
    const { data: e } = await admin.from('auftragseingaenge')
      .select('stand, project_id, ansprechpartner_name, ansprechpartner_telefon').eq('id', eUebernommen).single();
    expect(e).toEqual({ stand: 'uebernommen', project_id: bau, ansprechpartner_name: null, ansprechpartner_telefon: null });
    expect(await zaehle('liegenschaft_beteiligte', 'id', beteiligung)).toBe(0);
    expect(await zaehle('liegenschaften', 'id', haus)).toBe(1);
  });

  it('ohne Belege geht ganz — samt seinen Eingängen und Beteiligungen', async () => {
    const kunde = await einfuegen('customers', { company_id: BETRIEB, name: 'Familie Ohne', email: 'o@example.at' });
    await einfuegen('wartungen', {
      company_id: BETRIEB, customer_id: kunde, customer_name: 'Familie Ohne', anlage: 'Therme',
      intervall_monate: 12, faellig_am: '2100-01-01',
    });
    const eingang = await einfuegen('auftragseingaenge', {
      company_id: BETRIEB, customer_id: kunde, quelle: 'email', anliegen: 'Angebot für ein Bad',
    });
    const haus = await einfuegen('liegenschaften', { company_id: BETRIEB, bezeichnung: 'WHA Ohne' });
    const beteiligung = await einfuegen('liegenschaft_beteiligte', {
      company_id: BETRIEB, liegenschaft_id: haus, rolle: 'hausverwaltung', customer_id: kunde,
    });
    const { b } = await loeschen(chef, 'kunde', kunde, false);
    expect(b!.ganz).toBe(true);
    expect(await zaehle('customers', 'id', kunde)).toBe(0);
    expect(await zaehle('wartungen', 'customer_id', kunde)).toBe(0);
    expect(await zaehle('auftragseingaenge', 'id', eingang)).toBe(0);
    // M02c: seine Beteiligung geht mit, die Liegenschaft bleibt.
    expect(await zaehle('liegenschaft_beteiligte', 'id', beteiligung)).toBe(0);
    expect(await zaehle('liegenschaften', 'id', haus)).toBe(1);
  });

  it('ein Beleg nur über den Namen hält ihn gesperrt — und bleibt selbst unberührt', async () => {
    const kunde = await einfuegen('customers', { company_id: BETRIEB, name: 'Familie Namensgleich' });
    const alt = await einfuegen('invoices', rechnung({ invoice_number: 'RE-LO-ALT', customer_name: 'familie namensgleich' }));
    const { b } = await loeschen(chef, 'kunde', kunde, false);
    expect(b!.ganz).toBe(false);
    expect(await zaehle('customers', 'id', kunde)).toBe(1);
    const { data } = await admin.from('invoices').select('customer_name').eq('id', alt).single();
    expect(data).toEqual({ customer_name: 'familie namensgleich' });
  });
});

describe('Wer löschen darf', () => {
  it('nicht die Buchhaltung — und für einen fremden Betrieb gibt es die Person nicht', async () => {
    const vorher = await zaehle('time_entries', 'user_id', monteur.uid);
    const a = await loeschen(buch, 'mitarbeiter', monteur.uid, false);
    expect(a.fehler?.code).toBe('42501');
    const f = await loeschen(fremdChef, 'mitarbeiter', monteur.uid, false);
    expect(f.fehler?.code).toBe('P0002');
    expect(await zaehle('time_entries', 'user_id', monteur.uid)).toBe(vorher);
  });
});
