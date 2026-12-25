/**
 * „ANGEBOTE SCHREIBEN“ — ein Zusatzrecht je Person (A-13, Entscheidung
 * E-A13; `20261229060000_angebote_schreiben.sql`), gegen die echte Datenbank.
 *
 * Mit dem Haken schreibt und versendet das Büro Angebote; ohne ihn bleibt
 * alles wie bisher. Annehmen, Zurücknehmen und der Annahme-Link bleiben bei
 * der Führung — hier geprüft an jedem Weg, auch am direkten.
 *
 * GEGENPROBE: ohne die Migration fehlt die Spalte; alles unter „Mit dem
 * Recht“ ist rot, „Gleich geblieben“ ist mit und ohne sie grün.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const A = 'angebote-schreiben';
const B = 'angebote-schreiben-b';

let chefin: Konto;
let pl: Konto;
let buero: Konto;
let buch: Konto;
let monteur: Konto;
let fremd: Konto;
let kunde = '';
let lauf = 0;

const freigabe = async (k: Konto, an: boolean) => {
  const { error } = await admin.from('users').update({ angebote_schreiben: an }).eq('id', k.uid);
  if (error) throw new Error(error.message);
};

const ZEILEN = [{ label: 'Therme', qty: 1, unit: 'Stk', unit_price: 2400, netto: 2400 }];
const kopf = (extra: Record<string, unknown> = {}) => ({
  quote_number: `AN-RE-${Date.now()}-${(lauf += 1)}`, customer_id: kunde, customer_name: 'Familie Recht',
  address: 'Rechtgasse 1, 1010 Wien', quote_date: '2026-12-01', valid_until: '2099-12-31', vat_rate: 0.2,
  status: 'Entwurf', kalkulierte_stunden: 0, subtotal_netto: 2400, total_netto: 2400, total_vat: 480, total_brutto: 2880, ...extra,
});
const speichern = (k: Konto, p_id: string | null, p_kopf: Record<string, unknown>, p_positionen: unknown = null) =>
  k.client.rpc('angebot_speichern', { p_id, p_kopf, p_positionen });

/** Ein Angebot, das die Führung angelegt hat. */
async function angebot(extra: Record<string, unknown> = {}, betrieb: Konto = chefin): Promise<string> {
  const { data, error } = await speichern(betrieb, null, kopf(extra), ZEILEN);
  if (error) throw new Error(error.message);
  return String(data);
}
const lage = async (id: string) => (await admin.from('quotes').select('status, total_brutto').eq('id', id).single()).data!;
const link = async (id: string) => {
  const { data, error } = await chefin.client.rpc('angebot_link_erzeugen', {
    p_angebot: id, p_abrechnung: 'Pauschal', p_praefix: 'RE', p_gueltig_bis: null,
  });
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
};
const vormerken = (k: Konto, id: string, mitLink = false) => k.client.rpc('beleg_versand_vorbereiten', {
  p_art: 'angebot', p_beleg: id, p_an: ['kunde@familie-mail.test'], p_kopie: false, p_betreff: 'Angebot',
  p_anhang_bytes: 10, p_anhang_sha256: 'a'.repeat(64), p_mit_link: mitLink,
});
async function eingang(): Promise<string> {
  const { data, error } = await buero.client.from('auftragseingaenge')
    .insert({ company_id: A, quelle: 'telefon', customer_id: kunde, anliegen: 'Therme tropft' }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id;
}

beforeAll(async () => {
  await betriebAnlegen(A, 'Recht Installationen GmbH');
  await betriebAnlegen(B);
  const firma = await admin.from('companies')
    .update({ address_line: 'Werkstraße 1, 1010 Wien', iban: 'AT611904300234573201', beleg_mail_antwort: 'buero@recht.test' }).eq('id', A);
  expect(firma.error).toBeNull();
  chefin = await konto(A, 'Geschäftsführung', 're-chefin');
  pl = await konto(A, 'Projektleiter', 're-pl');
  buero = await konto(A, 'Verwaltung', 're-buero');
  buch = await konto(A, 'Buchhaltung', 're-buch');
  monteur = await konto(A, 'Mitarbeiter', 're-monteur');
  fremd = await konto(B, 'Geschäftsführung', 're-fremd');
  const { data, error } = await admin.from('customers').insert({
    company_id: A, name: 'Familie Recht', kundenart: 'privat', strasse: 'Rechtgasse 1', plz: '1010', ort: 'Wien',
  }).select('id').single();
  expect(error).toBeNull();
  kunde = data!.id;
}, 180_000);

describe('Mit dem Recht', () => {
  beforeEach(async () => {
    for (const k of [buero, buch]) await freigabe(k, true);
  });

  it('schreiben Verwaltung und Buchhaltung einen Entwurf: Nummer, anlegen, ändern, Positionen', async () => {
    for (const k of [buero, buch]) {
      const nr = await k.client.rpc('naechste_belegnummer', { p_art: 'quotes', p_praefix: 'AN' });
      expect(nr.error, k.rolle).toBeNull();
      const neu = await speichern(k, null, kopf({ quote_number: `${nr.data}-${k.rolle}` }), ZEILEN);
      expect(neu.error, k.rolle).toBeNull();
      const id = String(neu.data);
      const zwei = [...ZEILEN, { label: 'Montage', qty: 2, unit: 'h', unit_price: 70, netto: 140, ist_arbeitszeit: true }];
      expect((await speichern(k, id, { total_brutto: 3048 }, zwei)).error).toBeNull();
      expect(Number((await lage(id)).total_brutto)).toBe(3048);
      const zeilen = await k.client.from('quote_lines').select('label').eq('quote_id', id).order('position');
      expect(zeilen.data!.map((z) => z.label)).toEqual(['Therme', 'Montage']);
    }
  });

  it('versenden, ablehnen, neue Fassung, verwerfen und wiederherstellen', async () => {
    const id = await angebot();
    expect((await speichern(buero, id, { status: 'Versendet' })).error).toBeNull();
    expect((await lage(id)).status).toBe('Versendet');
    const fassung = await speichern(buero, null, kopf({ vorgaenger_id: id }), ZEILEN);
    expect(fassung.error).toBeNull();
    expect((await speichern(buero, id, { status: 'Abgelehnt' })).error).toBeNull();
    expect((await lage(id)).status).toBe('Abgelehnt');
    const neu = String(fassung.data);
    expect((await speichern(buero, neu, { status: 'Verworfen' })).error).toBeNull();
    expect((await lage(neu)).status).toBe('Verworfen');
    expect((await speichern(buero, neu, { status: 'Entwurf' })).error).toBeNull();
    expect((await lage(neu)).status).toBe('Entwurf');
  });

  it('wird aus einem Eingang ein Angebot', async () => {
    const { data, error } = await buero.client.rpc('eingang_zu_angebot', { p_eingang: await eingang() });
    expect(error).toBeNull();
    expect(data).toMatchObject({ neu: true });
  });

  it('findet die Suche das Angebot, und sein Verlauf und sein Versandprotokoll sind lesbar', async () => {
    const id = await angebot();
    const vor = await vormerken(buero, id);
    expect(vor.error).toBeNull();
    const nummer = (await buero.client.from('quotes').select('quote_number').eq('id', id).single()).data!.quote_number as string;
    const treffer = await buero.client.rpc('suche_quotes', { p_spalten: ['quote_number'], p_begriff: nummer });
    expect(treffer.error).toBeNull();
    expect((treffer.data as { id: string }[]).map((t) => t.id)).toEqual([id]);
    expect((await buero.client.from('beleg_versand').select('id').eq('quote_id', id)).data).toHaveLength(1);
    expect((await buero.client.rpc('angebot_links_stand', { p_angebot: id })).data).toEqual([]);
  });

  /* „Nimmt nie an“ — an jedem Weg. */
  it('nimmt niemand an: weder über die Funktionen noch, indem er den Stand selbst setzt', async () => {
    const id = await angebot({ status: 'Versendet' });
    for (const k of [buero, buch]) {
      expect((await k.client.rpc('angebot_annehmen_mit_ziel', {
        p_angebot: id, p_praefix: 'RE', p_abrechnung: 'Pauschal', p_baustelle: null,
      })).error?.code, k.rolle).toBe('42501');
      expect((await k.client.rpc('angebot_annehmen', { p_angebot: id, p_praefix: 'RE', p_abrechnung: 'Pauschal' })).error, k.rolle).not.toBeNull();
      expect((await speichern(k, id, { status: 'Angenommen' })).error?.code, k.rolle).toBe('42501');
      expect((await k.client.from('quotes').update({ status: 'Angenommen' }).eq('id', id)).error?.code, k.rolle).toBe('42501');
      expect((await speichern(k, null, kopf({ status: 'Angenommen' }), ZEILEN)).error?.code, k.rolle).toBe('42501');
    }
    expect((await lage(id)).status).toBe('Versendet');
  });

  it('nimmt niemand eine Annahme zurück', async () => {
    const id = await angebot({ status: 'Versendet' });
    expect((await chefin.client.rpc('angebot_annehmen_mit_ziel', {
      p_angebot: id, p_praefix: 'RE', p_abrechnung: 'Pauschal', p_baustelle: null,
    })).error).toBeNull();
    for (const k of [buero, buch]) {
      expect((await k.client.rpc('angebot_annahme_zuruecknehmen', { p_angebot: id, p_grund: 'Probe aufs Recht' })).error, k.rolle).not.toBeNull();
      expect((await speichern(k, id, { status: 'Versendet' })).error, k.rolle).not.toBeNull();
    }
    expect((await lage(id)).status).toBe('Angenommen');
  });

  it('gibt es keinen Annahme-Link: nicht erzeugen, nicht zurückziehen, nicht mitschicken, nicht über den Entwurf aufheben', async () => {
    const id = await angebot({ status: 'Versendet' });
    expect((await buero.client.rpc('angebot_link_erzeugen', {
      p_angebot: id, p_abrechnung: 'Pauschal', p_praefix: 'RE', p_gueltig_bis: null,
    })).error?.code).toBe('42501');
    const l = await link(id);
    expect((await buero.client.rpc('angebot_link_widerrufen', { p_link: l })).error).not.toBeNull();
    expect((await vormerken(buero, id, true)).error?.message).toBe('Den Annahme-Link verschickt die Führung.');
    expect((await vormerken(buero, id)).error, 'ohne Link geht die Mail').toBeNull();
    expect((await speichern(buero, id, { status: 'Entwurf' })).error?.message).toMatch(/offenen Annahme-Link — zurück in den Entwurf nimmt es die Führung/);
    const stand = await admin.from('angebot_links').select('widerrufen_am').eq('id', l).single();
    expect(stand.data!.widerrufen_am).toBeNull();
    // Ohne offenen Link geht der Rückweg.
    const ohne = await angebot({ status: 'Versendet' });
    expect((await speichern(buero, ohne, { status: 'Entwurf' })).error).toBeNull();
  });

  it('ändert niemand Positionen eines versendeten Angebots, und endgültig löscht niemand', async () => {
    const id = await angebot({ status: 'Versendet' });
    await buero.client.from('quote_lines').update({ unit_price: 1 }).eq('quote_id', id);
    await buero.client.from('quote_lines').delete().eq('quote_id', id);
    const zeilen = await admin.from('quote_lines').select('unit_price').eq('quote_id', id);
    expect(zeilen.data!.map((z) => Number(z.unit_price))).toEqual([2400]);
    expect((await buero.client.from('quote_lines').insert({
      company_id: A, quote_id: id, position: 9, label: 'x', qty: 1, unit: '', unit_price: 1, netto: 1,
    })).error?.code).toBe('42501');
    const entwurf = await angebot();
    await buero.client.from('quotes').delete().eq('id', entwurf);
    expect((await lage(entwurf)).status).toBe('Entwurf');
  });

  it('bleibt der andere Betrieb zu', async () => {
    const id = await angebot({ customer_id: null }, fremd);
    expect((await buero.client.from('quotes').select('id').eq('id', id)).data).toEqual([]);
    await buero.client.from('quotes').update({ notes: 'x' }).eq('id', id);
    expect((await admin.from('quotes').select('notes').eq('id', id).single()).data!.notes).not.toBe('x');
    expect((await buero.client.from('quotes').insert({ ...kopf({ customer_id: null }), company_id: B })).error?.code).toBe('42501');
  });

  it('entzogen gilt es sofort — mit demselben Token', async () => {
    const id = await angebot();
    await freigabe(buero, false);
    expect((await buero.client.from('quotes').select('id').eq('id', id)).data).toEqual([]);
    expect((await speichern(buero, null, kopf(), ZEILEN)).error?.code).toBe('42501');
  });

  it('gibt es sich niemand selbst, und beim Monteur bewirkt der Haken nichts', async () => {
    await freigabe(buero, false);
    await buero.client.from('users').update({ angebote_schreiben: true }).eq('id', buero.uid);
    expect((await admin.from('users').select('angebote_schreiben').eq('id', buero.uid).single()).data!.angebote_schreiben).toBe(false);
    await freigabe(monteur, true);
    await angebot();
    expect((await monteur.client.from('quotes').select('id')).data).toEqual([]);
    expect((await speichern(monteur, null, kopf(), ZEILEN)).error?.code).toBe('42501');
    await freigabe(monteur, false);
  });
});

describe('Gleich geblieben', () => {
  it('ohne den Haken liest die Verwaltung keine Angebote, und Verwaltung wie Buchhaltung schreiben keine', async () => {
    // Auch vor der Migration auszuführen: dort gibt es die Spalte nicht, und das ist derselbe Ausgangsstand.
    await admin.from('users').update({ angebote_schreiben: false }).in('id', [buero.uid, buch.uid]);
    const id = await angebot();
    expect((await buero.client.from('quotes').select('id').eq('id', id)).data).toEqual([]);
    expect((await buch.client.from('quotes').select('id').eq('id', id)).data).toHaveLength(1);
    expect((await buero.client.rpc('naechste_belegnummer', { p_art: 'quotes', p_praefix: 'AN' })).error?.code).toBe('42501');
    for (const k of [buero, buch]) {
      expect((await speichern(k, null, kopf(), ZEILEN)).error?.code, k.rolle).toBe('42501');
      expect((await vormerken(k, id)).error?.code, k.rolle).toBe('42501');
      expect((await k.client.rpc('eingang_zu_angebot', { p_eingang: await eingang() })).error?.code, k.rolle).toBe('42501');
    }
    expect((await buero.client.rpc('angebot_links_stand', { p_angebot: id })).error?.code).toBe('42501');
  });

  it('die Führung schreibt, versendet, verlinkt, holt zurück, nimmt an und nimmt zurück wie bisher', async () => {
    for (const k of [pl, chefin]) {
      const neu = await speichern(k, null, kopf(), ZEILEN);
      expect(neu.error, k.rolle).toBeNull();
      const id = String(neu.data);
      expect((await vormerken(k, id)).error, k.rolle).toBeNull();
      expect((await speichern(k, id, { status: 'Versendet' })).error, k.rolle).toBeNull();
      const l = await link(id);
      expect((await vormerken(k, id, true)).error, k.rolle).toBeNull();
      expect((await speichern(k, id, { status: 'Entwurf' })).error, k.rolle).toBeNull();
      expect((await admin.from('angebot_links').select('widerrufen_am').eq('id', l).single()).data!.widerrufen_am).not.toBeNull();
      expect((await k.client.rpc('angebot_annehmen_mit_ziel', {
        p_angebot: id, p_praefix: 'RE', p_abrechnung: 'Pauschal', p_baustelle: null,
      })).error, k.rolle).toBeNull();
      expect((await k.client.rpc('angebot_annahme_zuruecknehmen', { p_angebot: id, p_grund: 'Kunde sagte ab' })).error, k.rolle).toBeNull();
      expect((await k.client.rpc('eingang_zu_angebot', { p_eingang: await eingang() })).error, k.rolle).toBeNull();
    }
  });

  it('Monteure sehen und schreiben nichts', async () => {
    const id = await angebot();
    expect((await monteur.client.from('quotes').select('id').eq('id', id)).data).toEqual([]);
    expect((await monteur.client.from('quote_lines').select('id').eq('quote_id', id)).data).toEqual([]);
    expect((await speichern(monteur, null, kopf(), ZEILEN)).error?.code).toBe('42501');
  });
});
