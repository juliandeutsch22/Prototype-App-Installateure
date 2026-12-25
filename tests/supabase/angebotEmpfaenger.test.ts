/**
 * DER EMPFÄNGER EINES VERSENDETEN ANGEBOTS (Durchsicht 23.11.2026, A-5).
 *
 * Name, Anschrift und UID stehen ab dem Versand fest — auf jedem Weg: von
 * Hand, über den Annahme-Link, per Mail. Umbenennen, Umziehen und
 * Zusammenführen des Kunden ändern daran nichts. Zurück im Entwurf fällt der
 * Stand weg, und von Hand setzt ihn niemand.
 *
 * Gegenprobe: ohne `20261229040000_angebot_empfaenger_stand.sql` gibt es die
 * Spalte nicht — jede Prüfung hier ist rot.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'angebot-empfaenger';
let chefin: Konto;
let lauf = 0;

async function kunde(name: string, address: string, vat_id: string | null = null): Promise<string> {
  const { data, error } = await chefin.client.from('customers').insert({ company_id: BETRIEB, name, address, vat_id }).select('id').single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

async function angebot(customer_id: string | null, name: string, mehr: Record<string, unknown> = {}): Promise<string> {
  lauf += 1;
  const { data, error } = await chefin.client.rpc('angebot_speichern', {
    p_id: null,
    p_kopf: {
      quote_number: `AN-A5-${Date.now()}-${lauf}`, customer_id, customer_name: name, address: 'Baustellenweg 7', quote_date: '2026-12-01',
      valid_until: '2099-01-01', vat_rate: 0.2, status: 'Entwurf', kalkulierte_stunden: 1,
      subtotal_netto: 70, total_netto: 70, total_vat: 14, total_brutto: 84, ...mehr,
    },
    p_positionen: [{ label: 'Montage', qty: 1, unit: 'h', unit_price: 70, netto: 70, ist_arbeitszeit: true }],
  });
  if (error) throw new Error(error.message);
  return String(data);
}

const stand = async (id: string) => (await admin.from('quotes').select('status, empfaenger_stand, aussteller_stand').eq('id', id).single()).data!;
const setze = (id: string, status: string) => chefin.client.from('quotes').update({ status }).eq('id', id);

beforeAll(async () => {
  await betriebAnlegen(BETRIEB, 'Perl Installationen');
  await admin.from('companies').update({ beleg_mail_antwort: 'office@perl.test' }).eq('id', BETRIEB);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'a5chef');
}, 60_000);

describe('Der Empfänger steht ab dem Versand fest (A-5)', () => {
  it('Versand hält ihn fest; Umbenennen, Umziehen und Annahme ändern nichts; der Entwurf hat keinen', async () => {
    const k = await kunde('Anna Berger', 'Lindengasse 3, 1070 Wien', 'ATU11111111');
    const id = await angebot(k, 'Anna Berger');
    expect((await stand(id)).empfaenger_stand).toBeNull();
    expect((await setze(id, 'Versendet')).error).toBeNull();
    const fest = { name: 'Anna Berger', address: 'Lindengasse 3, 1070 Wien', vatId: 'ATU11111111' };
    expect((await stand(id)).empfaenger_stand).toEqual(fest);

    const { error } = await chefin.client.rpc('kunde_umbenennen', { p_kunde: k, p_name: 'Anna Huber', p_rest: { address: 'Neubau 9, 1100 Wien', vat_id: null } });
    expect(error).toBeNull();
    expect((await stand(id)).empfaenger_stand).toEqual(fest);
    expect((await setze(id, 'Angenommen')).error).toBeNull();
    expect((await stand(id)).empfaenger_stand).toEqual(fest);
  });

  it('Zusammenführen: das Angebot hängt am bleibenden Kunden, der Empfänger bleibt der von damals', async () => {
    const geht = await kunde('Hausverwaltung Nord', 'Altgasse 1, 1020 Wien');
    const bleibt = await kunde('HV Nord GmbH', 'Neugasse 2, 1020 Wien');
    const id = await angebot(geht, 'Hausverwaltung Nord');
    expect((await setze(id, 'Versendet')).error).toBeNull();
    const { data: vorschau } = await chefin.client.rpc('kunden_zusammenfuehren_vorschau', { p_bleibt: bleibt, p_geht: geht });
    const { data: ergebnis, error } = await chefin.client.rpc('kunden_zusammenfuehren', {
      p_bleibt: bleibt, p_geht: geht, p_felder: {}, p_stand: (vorschau as { stand: string }).stand,
    });
    expect(error).toBeNull();
    expect(ergebnis).toMatchObject({ art: 'zusammengefuehrt' });
    const { data } = await admin.from('quotes').select('customer_id, empfaenger_stand').eq('id', id).single();
    expect(data).toEqual({ customer_id: bleibt, empfaenger_stand: { name: 'Hausverwaltung Nord', address: 'Altgasse 1, 1020 Wien', vatId: null } });
  });

  it('zurück in den Entwurf leert ihn, der nächste Versand nimmt den heutigen Kunden', async () => {
    const k = await kunde('Familie Moser', 'Weg 1, 2700 Wiener Neustadt');
    const id = await angebot(k, 'Familie Moser');
    await setze(id, 'Versendet');
    await setze(id, 'Entwurf');
    expect(await stand(id)).toMatchObject({ status: 'Entwurf', empfaenger_stand: null });
    await chefin.client.from('customers').update({ address: 'Weg 2, 2700 Wiener Neustadt' }).eq('id', k);
    await setze(id, 'Versendet');
    expect((await stand(id)).empfaenger_stand).toMatchObject({ address: 'Weg 2, 2700 Wiener Neustadt' });
    // Abgelehnt und wieder offen: es ist derselbe Versand.
    await chefin.client.from('customers').update({ address: 'Weg 3, 2700 Wiener Neustadt' }).eq('id', k);
    await setze(id, 'Abgelehnt');
    await setze(id, 'Versendet');
    expect((await stand(id)).empfaenger_stand).toMatchObject({ address: 'Weg 2, 2700 Wiener Neustadt' });
  });

  it('per Mail (die Function trägt ein) und über den Annahme-Link — der Link zeigt denselben Empfänger', async () => {
    const k = await kunde('Ordination Dr. Koch', 'Praxisweg 4, 8010 Graz');
    const per = await angebot(k, 'Ordination Dr. Koch');
    const { data: v } = await chefin.client.rpc('beleg_versand_vorbereiten', {
      p_art: 'angebot', p_beleg: per, p_an: ['k@koch.test'], p_kopie: false, p_betreff: 'Angebot', p_anhang_bytes: 10, p_anhang_sha256: 'a'.repeat(64),
    });
    expect((await stand(per)).empfaenger_stand).toBeNull();
    expect((await admin.rpc('beleg_versand_festhalten', { p_id: (v as { id: string }).id, p_ok: true })).error).toBeNull();
    expect((await stand(per)).empfaenger_stand).toMatchObject({ address: 'Praxisweg 4, 8010 Graz' });

    await chefin.client.from('customers').update({ address: 'Neue Praxis 5, 8010 Graz' }).eq('id', k);
    const { error } = await chefin.client.rpc('angebot_link_erzeugen', { p_angebot: per, p_abrechnung: 'Pauschal', p_praefix: 'B' });
    expect(error).toBeNull();
    const { data: l } = await admin.from('angebot_links').select('schnappschuss').eq('quote_id', per).single();
    expect((l!.schnappschuss as { kunde: unknown }).kunde).toEqual({ name: 'Ordination Dr. Koch', address: 'Praxisweg 4, 8010 Graz', vatId: null });
  });

  it('von Hand setzt ihn niemand, und im Verlauf steht nur der Versand', async () => {
    const k = await kunde('Pension Alpenblick', 'Hang 8, 6290 Mayrhofen');
    const id = await angebot(k, 'Pension Alpenblick');
    const falsch = { empfaenger_stand: { name: 'Erfunden' } };
    expect((await chefin.client.from('quotes').update(falsch).eq('id', id)).error?.code).toBe('42501');
    await setze(id, 'Versendet');
    expect((await chefin.client.from('quotes').update(falsch).eq('id', id)).error?.code).toBe('42501');
    const { data: journal } = await admin.from('aenderungsjournal').select('aenderungen').eq('objektart', 'angebot').eq('objekt_id', id).eq('art', 'geaendert');
    expect(journal).toEqual([{ aenderungen: { status: { alt: 'Entwurf', neu: 'Versendet' } } }]);
  });

  it('ohne Kundenakte steht der Name fest; Altbestand ohne Stand bleibt ohne', async () => {
    const id = await angebot(null, 'Laufkundschaft');
    await setze(id, 'Versendet');
    expect((await stand(id)).empfaenger_stand).toEqual({ name: 'Laufkundschaft', address: null, vatId: null });
    // Wie ein Angebot von vor den Ständen: versendet, ohne beide.
    const alt = await angebot(null, 'Altkunde');
    await admin.from('quotes').update({ status: 'Versendet' }).eq('id', alt);
    expect(await stand(alt)).toMatchObject({ status: 'Versendet', empfaenger_stand: null });
    await setze(alt, 'Angenommen');
    expect((await stand(alt)).empfaenger_stand).toBeNull();
  });
});
