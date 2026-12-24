/**
 * Der Support mit „mitarbeiten" erledigt auch, was die App über den Server
 * schickt — gegen die echte Datenbank (offene Punkte B2, Prüflauf P3-14).
 *
 * Bis zum 29.09.2026 holten die Datenbankfunktionen den Betrieb aus dem
 * Anmeldekonto, und ein Plattformkonto hat keinen: Einsatz, Rüstliste,
 * Angebot, Nummern, Kundenübernahme und Katalog scheiterten mit „Nicht
 * angemeldet". Geprüft wird hier jeder dieser Wege über die Funktionen der
 * App — und die Kante: mit „ansehen", nach dem Wechsel in einen anderen
 * Betrieb und nach dem Widerruf bleibt es beim Nein, und eine
 * Rechnungsnummer bekommt der Support nie.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { saveAssignments } from '@/lib/db/pg/assignments';
import { ladenUmschalten, saveEinsatzMaterial } from '@/lib/db/pg/einsatzMaterial';
import { reserveQuoteNumber } from '@/lib/db/pg/quotes';
import { reserveProjectNumber } from '@/lib/db/pg/projects';
import { rechnungAusstellen } from '@/lib/db/pg/invoices';
import { naechsteNummern } from '@/lib/db/pg/company';
import { kundenEinspielen, kundenVorhanden, type NewCustomer } from '@/lib/db/pg/customers';
import * as dn from '@/lib/db/pg/datanorm';

const BETRIEB = 'sup-arbeit';
const ANDERER = 'sup-arbeit-b';
const BAU = 'B-SUP-1';
const JAHR = new Date().getFullYear();

let chef: Konto;
let monteur: Konto;
let anderChef: Konto;
let plattform: Konto;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB, 'Mitarbeit GmbH');
  await betriebAnlegen(ANDERER, 'Anderer Betrieb GmbH');
  chef = await konto(BETRIEB, 'Geschäftsführung', 'sachef');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'samon');
  anderChef = await konto(ANDERER, 'Geschäftsführung', 'sbchef');
  plattform = await plattformkonto('sarbeit');
}, 180_000);

afterAll(async () => {
  clientEinreichen(null);
  for (const b of [BETRIEB, ANDERER]) {
    await admin.from('support_zugriffe').delete().eq('company_id', b);
    await admin.from('support_freigaben').delete().eq('company_id', b);
  }
});

/** Eine Freigabe geben und den Einblick beginnen, wie die App es tut. */
async function einblick(stufe: 'ansehen' | 'mitarbeiten', betrieb = BETRIEB, wer: Konto = chef) {
  const { data, error } = await wer.client.from('support_freigaben').insert({
    company_id: betrieb, gewaehrt_von: wer.uid, grund: 'Einteilung nachziehen',
    gilt_bis: new Date(Date.now() + 2 * 3_600_000).toISOString(), stufe,
  }).select('id').single();
  if (error) throw new Error(error.message);
  const id = (data as { id: string }).id;
  await einblickBeginnen(plattform, betrieb, id);
  clientEinreichen(plattform.client);
  return id;
}

const einteilung = (tag: string) => [{
  date: tag, projectNumber: BAU, userId: monteur.uid, userName: 'Monteur',
  asHelper: false, createdBy: 'Support',
}];

const eingeteilt = async (tag: string, betrieb = BETRIEB) => {
  const { data } = await admin.from('assignments').select('user_id')
    .eq('company_id', betrieb).eq('date', tag);
  return (data ?? []) as { user_id: string }[];
};

const zaehler = async (art: string) => {
  const { data } = await admin.from('number_counters').select('stand')
    .eq('company_id', BETRIEB).eq('art', art).eq('jahr', JAHR).maybeSingle();
  return (data as { stand: number } | null)?.stand ?? null;
};

describe('Mit „mitarbeiten" geht, was über den Server läuft', () => {
  beforeAll(async () => {
    await einblick('mitarbeiten');
  });

  it('einen Einsatz einteilen — im Betrieb des Einblicks', async () => {
    await saveAssignments(BETRIEB, '2099-03-02', BAU, einteilung('2099-03-02'));
    expect(await eingeteilt('2099-03-02')).toEqual([{ user_id: monteur.uid }]);
  });

  it('die Rüstliste anlegen und eine Position abhaken', async () => {
    await saveEinsatzMaterial(BETRIEB, '2099-03-02', BAU,
      [{ id: 'p1', name: 'Eckventil', menge: 2 }], [monteur.uid], 'Support');
    await ladenUmschalten(BETRIEB, '2099-03-02', BAU, 'p1', true, 'Support');
    const { data } = await admin.from('einsatz_material').select('company_id, geladen, uids')
      .eq('company_id', BETRIEB).eq('date', '2099-03-02').single();
    const kopf = data as { company_id: string; geladen: Record<string, unknown>; uids: string[] };
    expect(Object.keys(kopf.geladen)).toEqual(['p1']);
    expect(kopf.uids).toEqual([monteur.uid]);
  });

  it('Angebots- und Baustellennummer ziehen — der Zähler des Betriebs läuft', async () => {
    const angebot = await reserveQuoteNumber(BETRIEB);
    expect(angebot).toMatch(new RegExp(`${JAHR}`));
    expect(await zaehler('quotes')).toBe(1);
    await reserveProjectNumber(BETRIEB, { seedFrom: 0 });
    expect(await zaehler('projects')).toBe(1);
  });

  it('die Vorschau der nächsten Nummern zeigt den Stand dieses Betriebs', async () => {
    const naechste = await naechsteNummern(JAHR);
    expect(naechste).toEqual({ rechnung: 1001, angebot: 2, baustelle: 2 });
  });

  it('ein Angebot samt Positionen anlegen', async () => {
    const { data, error } = await plattform.client.rpc('angebot_speichern', {
      p_id: null,
      p_kopf: {
        quote_number: `AN-${JAHR}-0001`, customer_name: 'Familie Huber',
        quote_date: '2099-03-01', valid_until: '2099-03-31', vat_rate: 20,
      },
      p_positionen: [{ label: 'Arbeitszeit', qty: 2, unit: 'h', unit_price: 80, netto: 160, ist_arbeitszeit: true }],
    });
    expect(error).toBeNull();
    const { data: kopf } = await admin.from('quotes').select('company_id, status').eq('id', data as string).single();
    expect(kopf).toEqual({ company_id: BETRIEB, status: 'Entwurf' });
    const { data: zeilen } = await admin.from('quote_lines').select('company_id').eq('quote_id', data as string);
    expect(zeilen).toEqual([{ company_id: BETRIEB }]);
  });

  it('Kunden übernehmen — Probelauf und Übernahme', async () => {
    const liste = [{ name: 'Installateurkunde Support', active: true }] as NewCustomer[];
    expect(await kundenVorhanden(liste)).toEqual([]);
    expect(await kundenEinspielen(liste)).toEqual({ angelegt: 1, uebersprungen: 0 });
    const { data } = await admin.from('customers').select('company_id')
      .eq('name', 'Installateurkunde Support');
    expect(data).toEqual([{ company_id: BETRIEB }]);
  });

  it('einen Katalog einspielen — mit Einkaufspreis', async () => {
    const lieferant = await dn.lieferantAnlegen(BETRIEB, 'Grosshandel Support', plattform.client);
    const lauf = await dn.laufAnlegen(BETRIEB, lieferant, 'k.001', 'cp850', {}, plattform.client);
    await dn.zeilenSchicken(BETRIEB, lauf, [{
      zeile: 1, artikelnummer: 'SUP-1', name: 'Kugelhahn 1/2', einheit: 'Stk',
      preis: 12.4, preisArt: 'netto', verarbeitung: 'neu',
    }], undefined, plattform.client);
    const bericht = await dn.uebernehmen(lauf, plattform.client);
    expect(bericht.angelegt).toBe(1);

    // Kein Belegschaftskonto — das Feld bleibt leer, statt am Fremdschlüssel zu scheitern.
    const { data: kopf } = await admin.from('datanorm_laeufe').select('angelegt_von').eq('id', lauf).single();
    expect(kopf).toEqual({ angelegt_von: null });
    // Die Gegenprobe: beim Betrieb selbst steht, wer es war.
    const eigener = await dn.laufAnlegen(BETRIEB, lieferant, 'k.002', 'cp850', {}, chef.client);
    const { data: eigenerKopf } = await admin.from('datanorm_laeufe').select('angelegt_von').eq('id', eigener).single();
    expect(eigenerKopf).toEqual({ angelegt_von: chef.uid });
    await dn.laufVerwerfen(eigener, chef.client);

    const { data: artikel } = await admin.from('materials').select('id')
      .eq('company_id', BETRIEB).eq('article_number', 'SUP-1').single();
    const { data: preis } = await admin.from('material_einkaufspreise').select('einkaufspreis')
      .eq('material_id', (artikel as { id: string }).id).single();
    expect(preis).toEqual({ einkaufspreis: 12.4 });
  });

  it('den Einkaufspreis am Artikel ändern, wie die Spitze', async () => {
    const { data: artikel } = await admin.from('materials').select('id')
      .eq('company_id', BETRIEB).eq('article_number', 'SUP-1').single();
    const id = (artikel as { id: string }).id;
    const { error } = await plattform.client.from('materials').update({ einkaufspreis: 11.9 }).eq('id', id);
    expect(error).toBeNull();
    const { data: preis } = await admin.from('material_einkaufspreise').select('einkaufspreis')
      .eq('material_id', id).single();
    expect(preis).toEqual({ einkaufspreis: 11.9 });
  });

  /*
    N-S-4 (Durchsicht 23.11.2026): `app.hat_rolle` antwortete einem Konto ohne
    Rolle mit NULL statt „nein“, und `if … and not app.hat_rolle(…) then raise`
    lässt NULL durch. Der Wächter vor der Administratorrolle hielt den Support
    deshalb nicht auf.
  */
  it('niemanden zum Administrator machen und keinen absetzen — auch nicht an der App vorbei', async () => {
    const spitze = await konto(BETRIEB, 'Administrator', 'saadmin');
    const hinauf = await plattform.client.from('users').update({ role: 'Administrator' }).eq('id', monteur.uid).select('id');
    const herunter = await plattform.client.from('users').update({ role: 'Mitarbeiter' }).eq('id', spitze.uid).select('id');
    const weg = await plattform.client.from('users').delete().eq('id', spitze.uid).select('id');
    expect([hinauf.error?.code, herunter.error?.code, weg.error?.code]).toEqual(['42501', '42501', '42501']);
    const { data } = await admin.from('users').select('id, role').in('id', [monteur.uid, spitze.uid]);
    expect(new Map((data as { id: string; role: string }[]).map((u) => [u.id, u.role])))
      .toEqual(new Map([[monteur.uid, 'Mitarbeiter'], [spitze.uid, 'Administrator']]));
    // Bleibt gleich: seine Stammdaten ändert der Support weiter — und jede andere Rolle.
    const name = await plattform.client.from('users').update({ name: 'Neu geschrieben' }).eq('id', spitze.uid).select('id');
    const rolle = await plattform.client.from('users').update({ role: 'Verwaltung' }).eq('id', monteur.uid).select('id');
    const zurueck = await plattform.client.from('users').update({ role: 'Mitarbeiter' }).eq('id', monteur.uid).select('id');
    expect([name.error, rolle.error, zurueck.error]).toEqual([null, null, null]);
  });

  it('bleibt gleich: Module und Genehmigende stellt er ein, die Aufbewahrung der Nachrichten nicht', async () => {
    const lies = async () => (await admin.from('companies')
      .select('modules, vacation_approvers, nachrichten_aufbewahrung_monate').eq('id', BETRIEB).single()).data as Record<string, unknown>;
    const vorher = await lies();
    const setze = (felder: Record<string, unknown>) => plattform.client.from('companies').update(felder).eq('id', BETRIEB).select('id');
    expect((await setze({ modules: { inventory: false } })).error).toBeNull();
    expect((await setze({ vacation_approvers: [chef.uid] })).error).toBeNull();
    expect((await setze({ nachrichten_aufbewahrung_monate: 6 })).error?.code).toBe('42501');
    expect(await lies()).toEqual({ ...vorher, modules: { inventory: false }, vacation_approvers: [chef.uid] });
    await admin.from('companies').update({ modules: vorher.modules, vacation_approvers: vorher.vacation_approvers }).eq('id', BETRIEB);
  });

  it('eine Rechnungsnummer NICHT — und der Zähler bleibt stehen', async () => {
    // Seit G11 entsteht eine Rechnungsnummer nur mit ihrer Rechnung — geprüft über das Ausstellen.
    const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
    const ausstellen = () => rechnungAusstellen(BETRIEB, {
      projectNumber: 'B-SUP', customerName: 'Familie Huber', address: 'Hauptplatz 1, 8200 Gleisdorf',
      invoiceDate: heute, leistungVon: heute, leistungBis: heute, dueDate: heute,
      subtotalNetto: 100, totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2, paymentStatus: 'Offen',
      positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 100, netto: 100 }],
    }, { praefix: 'RE' });
    const vorher = await zaehler('invoices');
    await expect(ausstellen()).rejects.toThrow(/Rechnungsnummern vergibt nur der Betrieb selbst/);
    expect(await zaehler('invoices')).toBe(vorher);

    // Die Gegenprobe: der Betrieb selbst zieht sie.
    clientEinreichen(chef.client);
    await ausstellen();
    expect(await zaehler('invoices')).toBe(1001);
    clientEinreichen(plattform.client);
  });

  /*
    E-S (Paket 26, 24.12.2026): Scheine schreibt der Support nicht, und über
    Auftragseingänge entscheidet der Betrieb. Die App wies ihn schon ab — die
    Schnittstelle nicht. GEGENPROBE (gesehen): mit den Schreibregeln von
    vorher legt er den Schein an und ändert den Entwurf der Chefin.
  */
  it('Scheine, Rechnungen und Auftragseingänge NICHT — auch nicht an der App vorbei', async () => {
    const { data: bau } = await admin.from('projects').insert({
      company_id: BETRIEB, project_number: 'B-SUP-ES', customer_name: 'Huber', status: 'Aktiv', billing_mode: 'Regie',
    }).select('id').single();
    const schein = (uid: string) => ({
      id: crypto.randomUUID(), company_id: BETRIEB, project_id: bau!.id, project_number: 'B-SUP-ES', customer_name: 'Huber',
      datum: '2026-12-01', status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: uid, erstellt_von_name: 'Chefin',
    });
    const entwurf = schein(chef.uid);
    // Gegenseite: der Betrieb selbst schreibt wie bisher.
    expect((await chef.client.from('work_sheets').insert(entwurf)).error).toBeNull();

    expect((await plattform.client.from('work_sheets').insert(schein(plattform.uid))).error?.code).toBe('42501');
    expect((await plattform.client.from('work_sheets').update({ status: 'Verworfen' }).eq('id', entwurf.id).select('id')).data).toEqual([]);
    expect((await plattform.client.from('work_sheet_material').insert({
      company_id: BETRIEB, work_sheet_id: entwurf.id, position: 0, name: 'Ventil', menge: 1, einheit: 'Stk',
    })).error?.code).toBe('42501');
    expect((await plattform.client.from('invoices').insert({
      company_id: BETRIEB, invoice_number: 'RE-SUPPORT', project_number: 'B-SUP-ES', customer_name: 'Huber', address: 'Hauptplatz 1, 8200 Gleisdorf',
      invoice_date: '2026-12-01', leistung_von: '2026-12-01', leistung_bis: '2026-12-01', due_date: '2026-12-31', payment_status: 'Offen',
      subtotal_netto: 100, total_netto: 100, total_vat: 20, total_brutto: 120, vat_rate: 0.2,
    })).error).toMatchObject({ code: '42501', message: expect.stringContaining('row-level security') });

    // Lesen geht weiter.
    expect((await plattform.client.from('work_sheets').select('status').eq('id', entwurf.id).single()).data).toEqual({ status: 'Entwurf' });

    const { data: eingang } = await admin.from('auftragseingaenge').insert({
      company_id: BETRIEB, quelle: 'telefon', kunde_name: 'Huber', anliegen: 'Rohrbruch', dringlichkeit: 'normal', erfasst_von_uid: chef.uid,
    }).select('id').single();
    expect((await plattform.client.from('auftragseingaenge').update({ anliegen: 'anders' }).eq('id', eingang!.id).select('id')).data).toEqual([]);

    // Und die Chefin ändert ihren Entwurf weiter.
    expect((await chef.client.from('work_sheets').update({ status: 'Verworfen' }).eq('id', entwurf.id).select('id')).data).toHaveLength(1);
  });
});

describe('Und sonst bleibt es beim Nein', () => {
  it('mit „ansehen" — weder Einsatz noch Nummer noch Preis', async () => {
    await einblick('ansehen');
    await expect(saveAssignments(BETRIEB, '2099-03-03', BAU, einteilung('2099-03-03')))
      .rejects.toThrow(/Nicht angemeldet/);
    expect(await eingeteilt('2099-03-03')).toEqual([]);

    const vorher = await zaehler('quotes');
    await expect(reserveQuoteNumber(BETRIEB)).rejects.toThrow();
    expect(await zaehler('quotes')).toBe(vorher);

    const { data: artikel } = await admin.from('materials').select('id')
      .eq('company_id', BETRIEB).eq('article_number', 'SUP-1').single();
    const id = (artikel as { id: string }).id;
    await plattform.client.from('materials').update({ einkaufspreis: 1 }).eq('id', id);
    const { data: preis } = await admin.from('material_einkaufspreise').select('einkaufspreis')
      .eq('material_id', id).single();
    expect(preis).toEqual({ einkaufspreis: 11.9 });
  });

  it('nach dem Wechsel in einen anderen Betrieb — der jüngste Einblick zählt', async () => {
    await einblick('mitarbeiten');
    // Die Gegenprobe: in A geht es jetzt.
    await saveAssignments(BETRIEB, '2099-03-04', BAU, einteilung('2099-03-04'));
    expect(await eingeteilt('2099-03-04')).toHaveLength(1);

    await einblick('ansehen', ANDERER, anderChef);
    await expect(saveAssignments(BETRIEB, '2099-03-05', BAU, einteilung('2099-03-05')))
      .rejects.toThrow(/Nicht angemeldet/);
    expect(await eingeteilt('2099-03-05')).toEqual([]);
    expect(await eingeteilt('2099-03-05', ANDERER)).toEqual([]);
  });

  it('nach dem Widerruf', async () => {
    const id = await einblick('mitarbeiten');
    const { error } = await chef.client.from('support_freigaben')
      .update({ widerrufen_am: new Date().toISOString(), widerrufen_von: chef.uid }).eq('id', id);
    expect(error).toBeNull();
    await expect(saveAssignments(BETRIEB, '2099-03-06', BAU, einteilung('2099-03-06')))
      .rejects.toThrow(/Nicht angemeldet/);
    expect(await eingeteilt('2099-03-06')).toEqual([]);
  });

  it('der Betrieb selbst merkt nichts davon', async () => {
    clientEinreichen(chef.client);
    await saveAssignments(BETRIEB, '2099-03-07', BAU, einteilung('2099-03-07'));
    expect(await eingeteilt('2099-03-07')).toHaveLength(1);
    expect((await naechsteNummern(JAHR)).angebot).toBe(2);
  });
});

/*
  DAS LAGER IM EINBLICK (S-13 — Durchsicht 23.11.2026).

  Vier Wege des Lagers prüften den Betrieb nur über das Token
  (`app.lesebetrieb()`/`app.betriebsmitglied`) und schlossen damit auch
  „mitarbeiten“ aus: Anforderung aus dem Lager ausgeben, zurückziehen, Rückgabe
  annehmen (je `{"ergebnis": "veraltet"}`, obwohl die Zeile da ist), die
  Lagerführung umstellen (42501) und der Rahmen vor einer Rückgabe („Nicht
  angemeldet“). Vor M5/M7 ging das als Schreiben an der Tabelle, deren Regel
  den Support kennt.

  Mit „ansehen“ ändert keiner dieser Aufrufe eine Zeile — geprüft mit echten
  Zeilen, nicht mit leeren Angaben (N-S-4: eine Rollenprüfung, die für
  „ansehen“ NULL ergibt, ließe sonst durch).

  GEGENPROBE: ohne `20261130012000_support_einblick_listen.sql` sind die
  Fälle „mit mitarbeiten“ rot; „mit ansehen bleibt alles, wie es ist“ ist in
  beiden Fassungen grün.
*/
describe('Das Lager im Einblick (S-13)', () => {
  let artikel: string;
  let kommission: string;
  const anforderung = crypto.randomUUID();
  const zurueck = crypto.randomUUID();
  const retoure = crypto.randomUUID();

  async function pflicht(p: PromiseLike<{ error: { message: string } | null }>) {
    const { error } = await p;
    if (error) throw new Error(error.message);
  }

  beforeAll(async () => {
    const m = await admin.from('materials').insert([
      { company_id: BETRIEB, name: 'Lager Eckventil', lagerartikel: true, stock: 20, unit: 'Stk' },
      { company_id: BETRIEB, name: 'Kommission Heizkörper', lagerartikel: true, stock: 0, unit: 'Stk' },
    ]).select('id, name');
    if (m.error) throw new Error(m.error.message);
    artikel = m.data!.find((x) => x.name === 'Lager Eckventil')!.id;
    kommission = m.data!.find((x) => x.name === 'Kommission Heizkörper')!.id;
    const bestellt = crypto.randomUUID();
    await pflicht(admin.from('material_orders').insert([
      { id: anforderung, company_id: BETRIEB, material_id: artikel, material_name: 'Lager Eckventil', quantity: 2,
        user_id: monteur.uid, user_name: 'Monteur', status: 'Offen', transaction_type: 'order', project_number: BAU },
      { id: zurueck, company_id: BETRIEB, material_id: artikel, material_name: 'Lager Eckventil', quantity: 1,
        user_id: monteur.uid, user_name: 'Monteur', status: 'Offen', transaction_type: 'order', project_number: BAU },
      { id: retoure, company_id: BETRIEB, material_id: artikel, material_name: 'Lager Eckventil', quantity: 1,
        user_id: monteur.uid, user_name: 'Monteur', status: 'Offen', transaction_type: 'return', condition: 'neu',
        project_number: BAU },
      { id: bestellt, company_id: BETRIEB, material_id: kommission, material_name: 'Kommission Heizkörper', quantity: 1,
        user_id: monteur.uid, user_name: 'Monteur', status: 'Erledigt', transaction_type: 'order', project_number: BAU },
    ]));
    // Ein Eingang aus einer Lieferung für eine Anforderung, sonst nichts: ein Kommissionsartikel.
    await pflicht(admin.from('lagerbewegungen').insert({
      company_id: BETRIEB, material_id: kommission, art: 'eingang', menge: 1, bestand_nachher: 1, material_order_id: bestellt,
    }));
  }, 60_000);

  const zeilen = async () => {
    const { data: o } = await admin.from('material_orders').select('id, status, processed, beschaffung, quantity')
      .in('id', [anforderung, zurueck, retoure]).order('id');
    const { data: m } = await admin.from('materials').select('id, stock, lagerartikel').in('id', [artikel, kommission]).order('id');
    return JSON.stringify([o, m]);
  };

  it('mit „ansehen“ bleibt alles, wie es ist — jeder Weg weist ab', async () => {
    await einblick('ansehen');
    const vorher = await zeilen();
    const ausgeben = await plattform.client.rpc('anforderung_aus_lager', { p_id: anforderung, p_status: 'Offen' });
    expect(ausgeben.error?.code === '42501' || (ausgeben.data as { ergebnis: string })?.ergebnis === 'veraltet').toBe(true);
    const ziehen = await plattform.client.rpc('anforderung_zurueckziehen', { p_id: zurueck });
    expect(ziehen.error?.code === '42501' || (ziehen.data as { ergebnis: string })?.ergebnis === 'veraltet').toBe(true);
    const annehmen = await plattform.client.rpc('retoure_annehmen', { p_id: retoure });
    expect(annehmen.error?.code === '42501' || (annehmen.data as { ergebnis: string })?.ergebnis === 'veraltet').toBe(true);
    const umstellen = await plattform.client.rpc('kommissionsartikel_im_lager', { p_ausfuehren: true, p_ids: [kommission] });
    expect(umstellen.error?.code).toBe('42501');
    const rahmen = await plattform.client.rpc('retoure_rahmen', { p_baustelle: BAU, p_material: artikel, p_name: 'Lager Eckventil' });
    expect(rahmen.error?.code).toBe('42501');
    expect(await zeilen()).toBe(vorher);
  });

  it('mit „mitarbeiten“: der Rahmen vor einer Rückgabe wie für den Betrieb', async () => {
    await einblick('mitarbeiten');
    const args = { p_baustelle: BAU, p_material: artikel, p_name: 'Lager Eckventil' };
    const { data, error } = await plattform.client.rpc('retoure_rahmen', args);
    expect(error).toBeNull();
    expect(data).toEqual((await chef.client.rpc('retoure_rahmen', args)).data);
  });

  it('mit „mitarbeiten“: Anforderung aus dem Lager ausgeben', async () => {
    const { data, error } = await plattform.client.rpc('anforderung_aus_lager', { p_id: anforderung, p_status: 'Offen' });
    expect(error).toBeNull();
    expect(data).toMatchObject({ ergebnis: 'geaendert' });
    const { data: z } = await admin.from('material_orders').select('status, beschaffung').eq('id', anforderung).single();
    expect(z).toEqual({ status: 'Abholbereit', beschaffung: 'lager' });
  });

  it('mit „mitarbeiten“: eine Anforderung zurückziehen', async () => {
    const { data, error } = await plattform.client.rpc('anforderung_zurueckziehen', { p_id: zurueck });
    expect(error).toBeNull();
    expect(data).toEqual({ ergebnis: 'zurueckgezogen' });
  });

  it('mit „mitarbeiten“: eine Rückgabe annehmen — der Bestand steigt', async () => {
    const { data, error } = await plattform.client.rpc('retoure_annehmen', { p_id: retoure });
    expect(error).toBeNull();
    expect(data).toMatchObject({ ergebnis: 'angenommen', gutgeschrieben: 1 });
    const { data: m } = await admin.from('materials').select('stock').eq('id', artikel).single();
    expect(Number((m as { stock: number }).stock)).toBe(21);
  });

  it('mit „mitarbeiten“: die Lagerführung umstellen — Rückfrage und Ausführen', async () => {
    const probe = await plattform.client.rpc('kommissionsartikel_im_lager', {});
    expect(probe.error).toBeNull();
    expect(probe.data).toEqual([{ id: kommission, name: 'Kommission Heizkörper' }]);
    const { error } = await plattform.client.rpc('kommissionsartikel_im_lager', { p_ausfuehren: true, p_ids: [kommission] });
    expect(error).toBeNull();
    const { data: m } = await admin.from('materials').select('lagerartikel').eq('id', kommission).single();
    expect(m).toEqual({ lagerartikel: false });
  });
});
