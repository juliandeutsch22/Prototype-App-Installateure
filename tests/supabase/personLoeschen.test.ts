/**
 * Löschen je Person (DSGVO Art. 17) — gegen die echte Datenbank (offene
 * Punkte B8, Teil 2).
 *
 * Geprüft wird beides: was sofort geht, ist danach weg — und was
 * aufbewahrt werden muss, steht danach noch da, mit dem Datum, bis zu dem
 * es bleibt. Dazu der Probelauf, der nichts anfasst, und wer es darf.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { admin, betriebAnlegen, buchung, konto, type Konto } from './helfer';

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
  await einfuegen('fahrzeuge', { company_id: BETRIEB, kennzeichen: 'W-LO-2', standardfahrer_uid: kollege.uid });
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

    // Die Gegenprobe: was aufbewahrt werden muss, und was dem Kollegen gehört.
    expect(await zaehle('time_entries', 'user_id', monteur.uid)).toBe(1);
    expect(await zaehle('zeitbuchung_feldwerte', 'user_id', monteur.uid)).toBe(1);
    expect(await zaehle('krankmeldungen', 'user_id', monteur.uid)).toBe(1);
    expect(await zaehle('users', 'id', monteur.uid)).toBe(1);
    expect(await zaehle('assignments', 'user_id', kollege.uid)).toBe(1);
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
