/**
 * Das Schema der Rechnungsnummer je Betrieb (Durchsicht 23.11.2026, G-12 und
 * N-G-3): erste Nummer und „durchlaufend über die Jahre“, nie mitten im Kreis.
 *
 * GEPRÜFT WIRD DER JAHRESWECHSEL über Zähler und Rechnungen des Vorjahrs — die
 * Uhr der Datenbank lässt sich nicht stellen. Ohne
 * `20261227060000_nummernschema.sql` gibt es weder Einstellung noch
 * `nummernschema_setzen`, und die Abweisung nennt „0001“.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { rechnungAusgestellt } from './rechnungFuerPruefung';
import * as rechnungen from '@/lib/db/pg/invoices';
import { naechsteNummernImJahr, nummernschemaSetzen } from '@/lib/db/pg/company';
import { clientEinreichen, type WithId } from '@/lib/db/pg/kern';
import { nextInvoiceNumber } from '@/lib/invoiceNumbers';
import type { Invoice, Nummernschema } from '@/types';

const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
const JAHR = Number(heute.slice(0, 4));
const LAUF = crypto.randomUUID().slice(0, 6);

afterAll(() => clientEinreichen(null));

/** Ein Betrieb mit Geschäftsführung; deren Konto gilt danach für die Datenschicht. */
async function betrieb(name: string): Promise<{ id: string; chefin: Konto }> {
  const id = `schema-${name}-${LAUF}`;
  await betriebAnlegen(id);
  const chefin = await konto(id, 'Geschäftsführung', `sch${name}`);
  clientEinreichen(chefin.client);
  return { id, chefin };
}
const rechnung = (tag = heute) => ({
  projectNumber: 'B-SCHEMA', customerName: 'Familie Huber', address: 'Hauptplatz 1, 8200 Gleisdorf',
  invoiceDate: tag, leistungVon: tag, leistungBis: tag, dueDate: tag,
  subtotalNetto: 100, totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2, paymentStatus: 'Offen' as const,
  positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 100, netto: 100 }],
});
const ausstellen = async (id: string, wunschLfd?: number) =>
  (await rechnungen.rechnungAusstellen(id, rechnung(), { praefix: 'RE', desired: wunschLfd })).invoiceNumber;
/** Das Vorjahr eines Betriebs: eine Rechnung vom 15.12. und der Zähler dazu. */
async function vorjahr(id: string, stand: number, schema: Nummernschema[] = []) {
  const { id: re } = await rechnungAusgestellt(id, rechnung(`${JAHR - 1}-12-15`));
  await admin.from('number_counters').delete().eq('company_id', id).throwOnError();
  const kreis = schema.some((s) => s.durchlaufend) ? 0 : JAHR - 1;
  const nummer = kreis ? `RE-${kreis}-${stand}` : `RE-${stand}`;
  // Die Nummer der Rechnung ist eingefroren — auch für den Dienst; der Kreis hängt am Zähler.
  await admin.from('number_counters').insert({ company_id: id, art: 'invoices', jahr: kreis, stand }).throwOnError();
  await admin.from('companies').update({ nummernschema: schema }).eq('id', id).throwOnError();
  return { re, nummer };
}
const schemaVon = async (id: string) =>
  (await admin.from('companies').select('nummernschema').eq('id', id).single().throwOnError()).data!.nummernschema as Nummernschema[];

describe('Bleibt gleich: ohne Einstellung zählt jeder Betrieb wie bisher', () => {
  it('die erste Rechnung ist 1001, danach fortlaufend — App und Datenbank nennen dieselbe', async () => {
    const { id } = await betrieb('ohne');
    expect(await naechsteNummernImJahr()).toMatchObject({ jahr: JAHR, rechnung: 1001 });
    expect(await ausstellen(id)).toBe(nextInvoiceNumber([], 'RE'));
    expect(await ausstellen(id)).toBe(`RE-${JAHR}-1002`);
    expect(await schemaVon(id)).toEqual([]);
  });

  it('über den Jahreswechsel beginnt der Kreis wieder bei 1001', async () => {
    const { id } = await betrieb('wechsel');
    await vorjahr(id, 1187);
    expect((await naechsteNummernImJahr()).rechnung).toBe(1001);
    expect(await ausstellen(id)).toBe(`RE-${JAHR}-1001`);
  });
});

describe('N-G-3: die Abweisung einer Wunschnummer nennt die Nummer, die gezogen wird', () => {
  it('im neuen Jahr: „die nächste ist 1001“, und 1001 kommt', async () => {
    const { id } = await betrieb('ng3');
    await vorjahr(id, 1187);
    await expect(ausstellen(id, 5000)).rejects.toThrow(/die nächste ist 1001\./);
    expect(await ausstellen(id, 1001)).toBe(`RE-${JAHR}-1001`);
    await expect(ausstellen(id, 5000)).rejects.toThrow(/die nächste ist 1002\./);
  });
});

describe('Erste Nummer je Jahr (G-12)', () => {
  it('solange heuer keine Rechnung steht, gilt sie sofort', async () => {
    const { id } = await betrieb('beginn');
    expect(await nummernschemaSetzen(1, false)).toBe(JAHR);
    expect(await schemaVon(id)).toEqual([{ ab: JAHR, beginn: 1, durchlaufend: false }]);
    expect((await naechsteNummernImJahr()).rechnung).toBe(1);
    const nummer = await ausstellen(id);
    expect(nummer).toBe(`RE-${JAHR}-0001`);
    expect(nummer).toBe(nextInvoiceNumber([], 'RE', await schemaVon(id)));
  });

  it('steht schon eine, gilt sie ab dem nächsten Jahr — und lässt sich bis dahin zurücknehmen', async () => {
    const { id } = await betrieb('spaeter');
    await ausstellen(id);
    expect(await nummernschemaSetzen(1, false)).toBe(JAHR + 1);
    expect(await schemaVon(id)).toEqual([{ ab: JAHR + 1, beginn: 1, durchlaufend: false }]);
    expect(await ausstellen(id)).toBe(`RE-${JAHR}-1002`);
    expect(await nummernschemaSetzen(1001, false)).toBe(JAHR + 1);
    expect(await schemaVon(id)).toEqual([]);
  });
});

describe('Durchlaufend über die Jahre (G-12)', () => {
  it('ohne Jahr in der Nummer, über den Jahreswechsel weiter, Stornorechnung im selben Kreis', async () => {
    const { id } = await betrieb('durch');
    await vorjahr(id, 1187, [{ ab: JAHR - 1, beginn: 1000, durchlaufend: true }]);
    expect((await naechsteNummernImJahr()).rechnung).toBe(1188);
    const erste = await rechnungen.rechnungAusstellen(id, rechnung(), { praefix: 'RE' });
    expect(erste.invoiceNumber).toBe('RE-1188');
    await rechnungen.cancelInvoice({ id: erste.id } as WithId<Invoice>, 'Falscher Kunde');
    expect(await rechnungen.stornorechnungAusstellen({ id: erste.id } as WithId<Invoice>, 'RE')).toBe('RE-1189');
    expect(await ausstellen(id)).toBe('RE-1190');
    expect((await admin.from('number_counters').select('jahr, stand').eq('company_id', id).eq('art', 'invoices')).data)
      .toEqual([{ jahr: 0, stand: 1190 }]);
  });

  it('beginnt, wo der Betrieb sagt — auch fünfstellig, und die Abweisung bleibt lesbar', async () => {
    const { id } = await betrieb('fuenf');
    expect(await nummernschemaSetzen(24_500, true)).toBe(JAHR);
    expect(await ausstellen(id)).toBe('RE-24500');
    await expect(ausstellen(id, 30_000)).rejects.toThrow(/die nächste ist 24501\./);
  });

  it('läuft nicht in Nummern ohne Jahr, die es schon gibt', async () => {
    const { id } = await betrieb('alt');
    await vorjahr(id, 1187, [{ ab: JAHR - 1, beginn: 1000, durchlaufend: true }]);
    // Eine Nummer ohne Jahr entsteht nur über den Zähler; hier fehlt der Zähler (wie nach einer Übernahme).
    await rechnungen.rechnungAusstellen(id, rechnung(), { praefix: 'RE' });
    await admin.from('number_counters').delete().eq('company_id', id).throwOnError();
    await admin.from('companies').update({ nummernschema: [] }).eq('id', id).throwOnError();
    await expect(nummernschemaSetzen(1100, true)).rejects.toThrow(/schon Rechnungsnummern bis 1188/);
    expect(await nummernschemaSetzen(1189, true)).toBe(JAHR + 1);
  });

  it('zwei gleichzeitig: jede Nummer einmal', async () => {
    const { id } = await betrieb('zugleich');
    await nummernschemaSetzen(7, true);
    const n = await Promise.all([ausstellen(id), ausstellen(id), ausstellen(id)]);
    expect([...n].sort()).toEqual(['RE-0007', 'RE-0008', 'RE-0009']);
  });
});

describe('Wer das Schema umstellt', () => {
  let chefin: Konto;
  let buch: Konto;
  let id: string;
  beforeAll(async () => {
    ({ id, chefin } = await betrieb('recht'));
    buch = await konto(id, 'Buchhaltung', 'schbuch');
  }, 120_000);

  it('die Buchhaltung nicht, und niemand an der Funktion vorbei', async () => {
    const ueberBuch = await buch.client.rpc('nummernschema_setzen', { p_beginn: 1, p_durchlaufend: false });
    expect(ueberBuch.error?.code).toBe('42501');
    const direkt = await chefin.client.from('companies')
      .update({ nummernschema: [{ ab: JAHR, beginn: 1, durchlaufend: false }] }).eq('id', id);
    expect(direkt.error?.message).toMatch(/nur über seine eigene Einstellung/);
    expect(await schemaVon(id)).toEqual([]);
    // Bleibt gleich: die übrigen Einstellungen schreibt die Spitze direkt.
    expect((await chefin.client.from('companies').update({ praefix_rechnung: 'R' }).eq('id', id)).error).toBeNull();
  });

  it('Unsinn weist die Datenbank ab', async () => {
    clientEinreichen(chefin.client);
    await expect(nummernschemaSetzen(0, false)).rejects.toThrow(/ganze Zahl/);
    const { error } = await admin.from('companies').update({ nummernschema: [{ ab: 1, beginn: 0 }] }).eq('id', id);
    expect(error?.message).toMatch(/companies_nummernschema/);
  });
});
