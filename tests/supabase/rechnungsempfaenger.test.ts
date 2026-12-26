/**
 * ABWEICHENDER RECHNUNGSEMPFÄNGER UND ZUSTELLUNG (E-B9) — gegen die Datenbank.
 *
 * Der Mieter bestellt, der Vermieter zahlt, die Hausverwaltung bekommt die
 * Post. Bis `20270302010000_rechnungsempfaenger.sql` ging die Rechnung immer
 * an den Kunden der Baustelle; ohne die Migration gibt es die Spalten nicht,
 * und jede Prüfung hier außer „bleibt gleich“ ist rot.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { deleteCustomer, kundenZusammenfuehren, kundenZusammenfuehrenVorschau } from '@/lib/db/pg/customers';
import { createZahlung, guthabenUmbuchen } from '@/lib/db/pg/zahlungen';
import { clientEinreichen, type WithId } from '@/lib/db/pg/kern';
import type { Invoice } from '@/types';
import { rechnungAusgestellt } from './rechnungFuerPruefung';

const BETRIEB = 'e-b9-empfaenger';
const FREMD = 'e-b9-fremd';
let chefin: Konto;
let mieter: string;
let vermieter: string;
let hv: string;
let lauf = 0;

const heute = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());

async function kunde(name: string, extra: Record<string, unknown> = {}, betrieb = BETRIEB): Promise<string> {
  const { data, error } = await admin.from('customers')
    .insert({ company_id: betrieb, name, strasse: 'Gartengasse 4', plz: '8200', ort: 'Gleisdorf', kundenart: 'privat', ...extra }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

/** Eine Baustelle des Mieters; `rechnung_an` wie in der Akte gesetzt. */
async function baustelle(extra: Record<string, unknown> = {}): Promise<{ id: string; nr: string }> {
  const nr = `B-EB9-${++lauf}`;
  const { data, error } = await chefin.client.from('projects')
    .insert({ company_id: BETRIEB, project_number: nr, customer_id: mieter, customer_name: 'Mia Mieter', status: 'Aktiv', ...extra }).select('id').single();
  if (error) throw new Error(error.message);
  return { id: data.id as string, nr };
}

const vorlage = (nr: string, extra: Partial<rechnungen.NewInvoice> = {}) => ({
  projectNumber: nr, customerId: vermieter, customerName: 'Vera Vermieter', address: 'Gartengasse 4, 8200 Gleisdorf',
  invoiceDate: heute(), leistungVon: heute(), leistungBis: heute(), dueDate: heute(),
  subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen' as const,
  positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
  ...extra,
});
const ausstellen = (nr: string, extra: Partial<rechnungen.NewInvoice> = {}) => rechnungAusgestellt(BETRIEB, vorlage(nr, extra));
const zeile = async (id: string) => (await admin.from('invoices').select('*').eq('id', id).single()).data as Record<string, unknown>;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'eb9chef');
  mieter = await kunde('Mia Mieter');
  vermieter = await kunde('Vera Vermieter');
  hv = await kunde('Muster Hausverwaltung', { kundenart: 'unternehmen', strasse: 'Ring 1', plz: '1010', ort: 'Wien' });
  clientEinreichen(chefin.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('An der Baustelle und am Kunden', () => {
  it('der Kunde selbst ist keine Abweichung — die Angabe wird leer', async () => {
    const { id } = await baustelle({ rechnung_an: mieter });
    expect((await admin.from('projects').select('rechnung_an').eq('id', id).single()).data!.rechnung_an).toBeNull();
    await chefin.client.from('customers').update({ zustellung_an: vermieter }).eq('id', vermieter);
    expect((await admin.from('customers').select('zustellung_an').eq('id', vermieter).single()).data!.zustellung_an).toBeNull();
  });

  it('ein Kunde eines anderen Betriebs geht nicht', async () => {
    const fremd = await kunde('Fremd', {}, FREMD);
    const a = await chefin.client.from('projects').insert({ company_id: BETRIEB, project_number: `B-EB9-${++lauf}`, customer_name: 'x', status: 'Aktiv', rechnung_an: fremd });
    expect(a.error?.message).toMatch(/gibt es in diesem Betrieb nicht/);
    const b = await chefin.client.from('customers').update({ zustellung_an: fremd }).eq('id', mieter);
    expect(b.error?.message).toMatch(/gibt es in diesem Betrieb nicht/);
  });
});

describe('Die Rechnung', () => {
  it('trägt den abweichenden Empfänger und die Zustellung — und beides ist danach fest', async () => {
    const { nr } = await baustelle({ rechnung_an: vermieter });
    const { id } = await ausstellen(nr, { zustellungCustomerId: hv, zustellungName: 'Muster Hausverwaltung', zustellungAnschrift: 'Ring 1, 1010 Wien' });
    expect(await zeile(id)).toMatchObject({
      customer_id: vermieter, customer_name: 'Vera Vermieter', zustellung_customer_id: hv,
      zustellung_name: 'Muster Hausverwaltung', zustellung_anschrift: 'Ring 1, 1010 Wien',
    });
    const [gelesen] = await rechnungen.listInvoicesByIds(BETRIEB, [id]);
    expect(gelesen).toMatchObject({ customerId: vermieter, zustellungCustomerId: hv, zustellungName: 'Muster Hausverwaltung' });
    for (const feld of [{ zustellung_name: 'Andere' }, { zustellung_anschrift: 'Weg 2, 8010 Graz' }, { zustellung_customer_id: mieter }]) {
      const { error } = await chefin.client.from('invoices').update(feld).eq('id', id);
      expect(error, JSON.stringify(feld)).not.toBeNull();
    }
  });

  it('eine alte App ohne Kennung kann sie nicht still an den Mieter schicken', async () => {
    const { nr } = await baustelle({ rechnung_an: vermieter });
    await expect(ausstellen(nr, { customerId: undefined, customerName: 'Mia Mieter' })).rejects.toThrow(/anderen Empfänger.*neu laden/);
  });

  it('bleibt gleich: ohne Abweichung geht es auch ohne Kennung', async () => {
    const { nr } = await baustelle();
    await expect(ausstellen(nr, { customerId: undefined, customerName: 'Mia Mieter' })).resolves.toBeTruthy();
  });

  it('halbe Zustellung, Zustellung an den Empfänger selbst und eine unvollständige Anschrift weist sie ab', async () => {
    const { nr } = await baustelle();
    await expect(ausstellen(nr, { zustellungCustomerId: hv })).rejects.toThrow();
    await expect(ausstellen(nr, { zustellungCustomerId: vermieter, zustellungName: 'Vera Vermieter', zustellungAnschrift: 'x' })).rejects.toThrow();
    const ohne = await kunde('Kanzlei ohne Ort', { plz: null, ort: null, address: 'Gasse 1' });
    await expect(ausstellen(nr, { zustellungCustomerId: ohne, zustellungName: 'Kanzlei', zustellungAnschrift: 'Gasse 1' }))
      .rejects.toThrow(/Zustellanschrift von Kanzlei ohne Ort/);
  });

  it('die Schlussrechnung zieht nur ab, was an denselben Empfänger ging', async () => {
    const abzug = (r: { id: string; invoiceNumber: string }) => ({
      art: 'schluss' as const,
      vorrechnungen: [{ invoiceId: r.id, invoiceNumber: r.invoiceNumber, invoiceDate: heute(), netto: 200, vat: 40, brutto: 240 }],
      gesamtNetto: 1000, gesamtVat: 200, gesamtBrutto: 1200, totalNetto: 800, totalVat: 160, totalBrutto: 960,
    });
    const anzahlung = {
      art: 'anzahlung' as const, subtotalNetto: 200, totalNetto: 200, totalVat: 40, totalBrutto: 240,
      positions: [{ label: 'Anzahlung', qty: 1, unit: 'Pauschale', unitPrice: 200, netto: 200 }],
    };
    const { nr } = await baustelle();
    const a = await ausstellen(nr, { ...anzahlung, customerId: mieter, customerName: 'Mia Mieter' });
    await expect(ausstellen(nr, abzug(a))).rejects.toThrow(/ging an Mia Mieter, diese geht an Vera Vermieter/);
    // Gegenprobe: an denselben geht es.
    await expect(ausstellen(nr, { ...abzug(a), customerId: mieter, customerName: 'Mia Mieter' })).resolves.toBeTruthy();

    // Altbestand ohne Kennung auf Rechnung und Baustelle: dann entscheidet der Name.
    const { nr: ohne } = await baustelle({ customer_id: null });
    const alt = await ausstellen(ohne, { ...anzahlung, customerId: undefined, customerName: 'Mia Mieter' });
    await expect(ausstellen(ohne, abzug(alt))).rejects.toThrow(/ging an Mia Mieter, diese geht an Vera Vermieter/);
    await expect(ausstellen(ohne, { ...abzug(alt), customerId: undefined, customerName: 'Mia Mieter' })).resolves.toBeTruthy();
  });
});

describe('In der Akte und beim Geld', () => {
  it('die Rechnung steht bei Mieter, Vermieter und Hausverwaltung — offen nur beim Vermieter', async () => {
    const m = await kunde('Akte Mieter');
    const v = await kunde('Akte Vermieter');
    const z = await kunde('Akte Hausverwaltung');
    const { nr } = await baustelle({ customer_id: m, customer_name: 'Akte Mieter', rechnung_an: v });
    const { id } = await ausstellen(nr, { customerId: v, customerName: 'Akte Vermieter', zustellungCustomerId: z, zustellungName: 'Akte Hausverwaltung', zustellungAnschrift: 'Gartengasse 4, 8200 Gleisdorf' });
    for (const k of [m, v, z]) {
      expect((await rechnungen.listInvoiceKoepfeForCustomer(BETRIEB, k)).map((r) => r.id)).toEqual([id]);
      expect(await rechnungen.zaehleRechnungenDesKunden(k)).toBe(1);
    }
    const offen = async (k: string) => ((await chefin.client.rpc('rechnungen_des_kunden_offen', { p_kunde: k })).data as { id: string }[]).map((r) => r.id);
    expect(await offen(v)).toEqual([id]);
    expect(await offen(m)).toEqual([]);
    expect(await offen(z)).toEqual([]);
  });

  it('Guthaben geht nur auf eine Rechnung desselben Empfängers', async () => {
    const { nr } = await baustelle();
    const von = await ausstellen(nr);
    await createZahlung(BETRIEB, { invoiceId: von.id, datum: heute(), betrag: 1200, art: 'Überweisung', erfasstVonName: 'Chefin' });
    await rechnungen.cancelInvoice({ id: von.id } as WithId<Invoice>, 'Preis falsch');
    // Gleicher Name, anderer Kunde: die Kennung entscheidet.
    const namensvetter = await kunde('Vera Vermieter');
    const fremd = await ausstellen(nr, { customerId: namensvetter });
    await expect(guthabenUmbuchen(von.id, fremd.id, 100, crypto.randomUUID())).rejects.toThrow();
    const eigene = await ausstellen(nr);
    await expect(guthabenUmbuchen(von.id, eigene.id, 100, crypto.randomUUID())).resolves.not.toThrow();
  });
});

describe('Zusammenführen, Löschen, Auskunft', () => {
  it('beim Zusammenführen wandern Empfänger, Zustellung und Rechnungen mit', async () => {
    const bleibt = await kunde('HV Neu');
    const geht = await kunde('HV Alt');
    const eigentuemer = await kunde('Eigentümer', { zustellung_an: geht });
    const { id: bau, nr } = await baustelle({ rechnung_an: geht });
    const { id } = await ausstellen(nr, { zustellungCustomerId: geht, zustellungName: 'HV Alt', zustellungAnschrift: 'Gartengasse 4, 8200 Gleisdorf' });
    const v = await kundenZusammenfuehrenVorschau(bleibt, geht);
    expect(v.zahlen).toMatchObject({ rechnungAn: 1, zustellungen: 2 });
    await kundenZusammenfuehren(bleibt, geht, {}, v.stand);
    expect((await admin.from('projects').select('rechnung_an').eq('id', bau).single()).data!.rechnung_an).toBe(bleibt);
    expect((await admin.from('customers').select('zustellung_an').eq('id', eigentuemer).single()).data!.zustellung_an).toBe(bleibt);
    // Der ausgestellte Beleg behält seinen Text.
    expect(await zeile(id)).toMatchObject({ zustellung_customer_id: bleibt, zustellung_name: 'HV Alt' });
  });

  it('löschen lässt er sich nicht, solange jemand auf ihn verweist — und es steht da, warum', async () => {
    const z = await kunde('Verwalter');
    await kunde('Eigentümerin', { zustellung_an: z });
    await expect(deleteCustomer(BETRIEB, z)).rejects.toThrow('an ihm hängen noch 1 Kunde mit Zustellung über ihn.');
  });

  it('die Auskunft nennt, wo er als Empfänger oder Zustelladresse steht; die Löschung nach DSGVO leert die Vorgabe', async () => {
    const z = await kunde('Frau Vertreterin');
    const vertreten = await kunde('Herr Vertretener', { zustellung_an: z });
    const { nr } = await baustelle({ rechnung_an: z });
    const { id: beleg, invoiceNumber } = await ausstellen(nr, { zustellungCustomerId: z, zustellungName: 'Frau Vertreterin', zustellungAnschrift: 'Gartengasse 4, 8200 Gleisdorf' });
    // Die Mail an sie und eine Mahnung, deren Schreiben nur ihren Namen festhält.
    for (const { error: f } of [
      await admin.from('beleg_versand').insert({
        company_id: BETRIEB, art: 'rechnung', invoice_id: beleg, beleg_nummer: invoiceNumber, an: ['vertreterin@example.at'], betreff: 'Rechnung',
        anhang_name: 'r.pdf', anhang_bytes: 1, anhang_sha256: 'a'.repeat(64), zustand: 'versendet',
      }),
      await admin.from('mahnungen').insert({
        company_id: BETRIEB, invoice_id: beleg, stufe: 1, datum: heute(), frist: heute(),
        inhalt: { empfaenger: { name: 'Vera Vermieter', zustellung: { name: 'Frau Vertreterin', anschrift: 'Gartengasse 4, 8200 Gleisdorf' } } },
      }),
    ]) expect(f).toBeNull();
    const { data } = await chefin.client.rpc('person_auskunft', { p_art: 'kunde', p_id: z });
    const anzahl = (data as { anzahl: Record<string, number> }).anzahl;
    expect(anzahl).toMatchObject({
      zustellanschrift_auf_rechnungen: 1, zustellanschrift_auf_mahnungen: 1, rechnungsempfaenger_von_baustellen: 1, zustellanschrift_fuer_kunden: 1,
      belege_per_mail: 1,
    });

    const { data: probe } = await chefin.client.rpc('person_loeschen', { p_art: 'kunde', p_id: z, p_nur_pruefen: true });
    expect((probe as { sofort: Record<string, number> }).sofort.zustellungen).toBe(1);
    const { error } = await chefin.client.rpc('person_loeschen', { p_art: 'kunde', p_id: z, p_nur_pruefen: false });
    expect(error).toBeNull();
    expect((await admin.from('customers').select('zustellung_an').eq('id', vertreten).single()).data!.zustellung_an).toBeNull();
  });
});
