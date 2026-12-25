/**
 * G-10 Teil 1 (Durchsicht 23.11.2026): EINE RÜCKGABE NACH DER RECHNUNG BLEIBT
 * SICHTBAR, bis vermerkt ist, wie sie geklärt wurde.
 *
 * Gegenprobe: ohne 20261227090000 gibt es keine der Funktionen; ohne die
 * Bedingung „nach der Rechnung“ steht auch eine frühere Rückgabe da.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { createReturn, retoureAnnehmen, retoureRahmen } from '@/lib/db/pg/materialOrders';
import { rueckgabeKlaeren, rueckgabenNachRechnung, rueckgabeWiederOeffnen, cancelInvoice } from '@/lib/db/pg/invoices';
import { rechnungAnlegen } from './rechnungFuerPruefung';

const A = 'g10-rueckgabe';
const B = 'g10-fremd';
const k: Record<string, Konto> = {};
let muffe: string;

async function ausgegeben(baustelle: string, menge: number, rest: Record<string, unknown> = {}) {
  const { error } = await admin.from('material_orders').insert({
    id: randomUUID(), company_id: A, material_id: muffe, material_name: 'Muffe', quantity: menge, status: 'Erledigt',
    transaction_type: 'order', user_id: k.max.uid, user_name: 'Max', project_number: baustelle, ...rest,
  });
  if (error) throw new Error(error.message);
}

async function verrechnet(baustelle: string, menge: number, rest: Record<string, unknown> = {}, unit = 'Stk') {
  clientEinreichen(k.buch.client);
  const netto = menge * 12;
  const vat = netto * 0.2;
  return rechnungAnlegen(A, {
    projectNumber: baustelle, customerName: 'Familie Huber', address: 'Hauptplatz 1, 8010 Graz', invoiceDate: '2026-11-02', dueDate: '2026-11-16', leistungVon: '2026-10-05', leistungBis: '2026-10-30',
    totalNetto: netto, totalVat: vat, totalBrutto: netto + vat, paymentStatus: 'Offen',
    positions: [{ label: 'Muffe', qty: menge, unit, unitPrice: 12, netto, materialId: muffe }], ...rest,
  } as never);
}

/** Gemeldet vom Monteur, angenommen vom Lager — der ganze Weg der App. */
async function zurueck(baustelle: string, menge: number): Promise<string> {
  clientEinreichen(k.max.client);
  const id = await createReturn(A, {
    materialId: muffe, materialName: 'Muffe', quantity: menge, condition: 'neu',
    projectNumber: baustelle, userId: k.max.uid, userName: 'Max',
  } as never);
  clientEinreichen(k.lager.client);
  await retoureAnnehmen(id, menge);
  clientEinreichen(k.buch.client);
  return id;
}

/** Nur diese Baustelle — die Fälle hier liegen im selben Betrieb. */
const offenZu = async (ids: string[]) => (await rueckgabenNachRechnung()).filter((r) => ids.includes(r.id));

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  k.lager = await konto(A, 'Verwaltung', 'g10lager');
  k.buch = await konto(A, 'Buchhaltung', 'g10buch');
  k.max = await konto(A, 'Mitarbeiter', 'g10max');
  k.leiter = await konto(A, 'Projektleiter', 'g10leiter');
  k.fremd = await konto(B, 'Buchhaltung', 'g10fremd');
  const m = await admin.from('materials').insert({ company_id: A, name: 'Muffe', unit: 'Stk', stock: 0, lagerartikel: true }).select('id').single();
  if (m.error) throw new Error(m.error.message);
  muffe = m.data!.id;
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('G-10: Rückgabe nach der Rechnung', () => {
  let rechnung: string;
  let retoure: string;

  it('steht mit Rechnung, Menge und Betrag da — sobald das Lager sie angenommen hat', async () => {
    await ausgegeben('G10-1', 4);
    rechnung = await verrechnet('G10-1', 4);
    clientEinreichen(k.max.client);
    retoure = await createReturn(A, {
      materialId: muffe, materialName: 'Muffe', quantity: 2, condition: 'neu',
      projectNumber: 'G10-1', userId: k.max.uid, userName: 'Max',
    } as never);
    clientEinreichen(k.buch.client);
    expect(await offenZu([retoure])).toEqual([]);
    clientEinreichen(k.lager.client);
    await retoureAnnehmen(retoure, 2);
    clientEinreichen(k.buch.client);
    expect(await offenZu([retoure])).toEqual([expect.objectContaining({
      id: retoure, rechnungId: rechnung, kunde: 'Familie Huber', artikel: 'Muffe', einheit: 'Stk', menge: 2, netto: 24,
    })]);
    expect((await rueckgabenNachRechnung(rechnung)).map((r) => r.id)).toEqual([retoure]);
  });

  it('nur Buchhaltung und Spitze sehen und klären sie; ein fremder Betrieb nie', async () => {
    for (const wer of ['max', 'leiter', 'lager']) {
      clientEinreichen(k[wer].client);
      await expect(rueckgabenNachRechnung()).rejects.toThrow(/wer Rechnungen schreibt/);
      await expect(rueckgabeKlaeren(retoure, 'geht nicht')).rejects.toThrow(/Rechnungen schreibt/);
    }
    clientEinreichen(k.fremd.client);
    expect(await rueckgabenNachRechnung()).toEqual([]);
    expect(await rueckgabenNachRechnung(rechnung)).toEqual([]);
    await expect(rueckgabeKlaeren(retoure, 'fremd')).rejects.toThrow(/nicht mehr offen/);
    const direkt = await k.buch.client.from('rueckgaben_geklaert')
      .insert({ retoure_id: retoure, company_id: A, invoice_id: rechnung, menge: 2, vermerk: 'vorbei' });
    expect(direkt.error).toBeTruthy();
  });

  it('geklärt: weg von der offenen Liste, mit Vermerk und Namen an der Rechnung — und wieder zu öffnen', async () => {
    clientEinreichen(k.buch.client);
    await expect(rueckgabeKlaeren(retoure, '  ')).rejects.toThrow(/wie es geklärt wurde/);
    await rueckgabeKlaeren(retoure, 'mit der nächsten Rechnung vereinbart');
    expect(await offenZu([retoure])).toEqual([]);
    const [an] = await rueckgabenNachRechnung(rechnung);
    expect(an).toMatchObject({ id: retoure, menge: 2, vermerk: 'mit der nächsten Rechnung vereinbart' });
    expect(an.geklaertAm).toBeGreaterThan(0);
    expect(an.geklaertVonName).toBeTruthy();
    await expect(rueckgabeKlaeren(retoure, 'noch einmal')).rejects.toThrow(/nicht mehr offen/);
    clientEinreichen(k.fremd.client);
    await expect(rueckgabeWiederOeffnen(retoure)).rejects.toThrow(/gibt es nicht mehr/);
    expect((await k.fremd.client.from('rueckgaben_geklaert').select('retoure_id')).data).toEqual([]);
    clientEinreichen(k.buch.client);
    await rueckgabeWiederOeffnen(retoure);
    expect((await offenZu([retoure])).map((r) => r.menge)).toEqual([2]);
  });

  it('ein Vermerk deckt nur seine Rückgabe: die nächste steht wieder da', async () => {
    await rueckgabeKlaeren(retoure, 'zurückgezahlt');
    const zweite = await zurueck('G10-1', 1);
    expect((await offenZu([retoure, zweite])).map((r) => [r.id, r.menge])).toEqual([[zweite, 1]]);
    // Danach Nachgeholtes, das nie verrechnet war: was geklärt ist, zählt nicht ein zweites Mal.
    await rueckgabeKlaeren(zweite, 'auch zurückgezahlt');
    await ausgegeben('G10-1', 2);
    expect(await offenZu([await zurueck('G10-1', 1)])).toEqual([]);
  });

  it('nach dem Storno verschwindet sie; steht die Ware auf der neuen Rechnung wieder voll, ist sie wieder da', async () => {
    await ausgegeben('G10-2', 4);
    const alt = await verrechnet('G10-2', 4);
    const r = await zurueck('G10-2', 3);
    expect((await offenZu([r])).map((x) => x.rechnungId)).toEqual([alt]);
    await cancelInvoice({ id: alt, companyId: A } as never, 'falsche Menge');
    expect(await offenZu([r])).toEqual([]);
    const richtig = await verrechnet('G10-2', 1);
    expect(await offenZu([r])).toEqual([]);
    await cancelInvoice({ id: richtig, companyId: A } as never, 'doch nicht');
    const voll = await verrechnet('G10-2', 4);
    expect((await offenZu([r])).map((x) => [x.rechnungId, x.menge])).toEqual([[voll, 3]]);
  });

  it('zeigt höchstens, was zu viel verrechnet ist: nicht Verrechnetes mindert zuerst', async () => {
    await ausgegeben('G10-3', 10);
    await verrechnet('G10-3', 6);
    const r = await zurueck('G10-3', 5);
    expect((await offenZu([r])).map((x) => [x.menge, x.netto])).toEqual([[1, 12]]);
  });

  it('eine abgezogene Rechnung zählt nicht doppelt: ihre Ware steht auf der Schlussrechnung', async () => {
    await ausgegeben('G10-4', 6);
    const teil = await verrechnet('G10-4', 4, { art: 'teil' });
    const { data: t } = await admin.from('invoices').select('invoice_number').eq('id', teil).single();
    const schluss = await verrechnet('G10-4', 4, {
      art: 'schluss', totalNetto: 100, totalVat: 20, totalBrutto: 120,
      gesamtNetto: 148, gesamtVat: 29.6, gesamtBrutto: 177.6,
      positions: [
        { label: 'Muffe', qty: 4, unit: 'Stk', unitPrice: 12, netto: 48, materialId: muffe },
        { label: 'Montage', qty: 1, unit: 'pausch', unitPrice: 100, netto: 100 },
      ],
      vorrechnungen: [{ invoiceId: teil, invoiceNumber: t!.invoice_number, invoiceDate: '2026-11-02', netto: 48, vat: 9.6, brutto: 57.6 }],
    });
    // 4 verrechnet, nach der Rückgabe liegen 5 auf der Baustelle — doppelt gezählt wären es 8.
    const erste = await zurueck('G10-4', 1);
    expect(await offenZu([erste])).toEqual([]);
    const zweite = await zurueck('G10-4', 2);
    expect((await offenZu([erste, zweite])).map((x) => [x.id, x.rechnungId, x.menge])).toEqual([[zweite, schluss, 1]]);
  });

  it('gleich bleibt: vor der Rechnung zurück, nie verrechnet oder ohne Rechnung ist kein Fall', async () => {
    await ausgegeben('G10-5', 4);
    const vorher = await zurueck('G10-5', 2);
    await verrechnet('G10-5', 4);
    await ausgegeben('G10-6', 4);
    const ohne = await zurueck('G10-6', 2);
    expect(await offenZu([vorher, ohne])).toEqual([]);
  });

  it('verschiedene Einheiten lassen sich nicht verrechnen — dann steht die ganze Rückgabe da', async () => {
    await ausgegeben('G10-7', 40);
    await verrechnet('G10-7', 1, {}, 'Pkg');
    const r = await zurueck('G10-7', 2);
    expect((await offenZu([r])).map((x) => x.menge)).toEqual([2]);
  });

  it('rechnet das Ausgegebene wie die Annahme der Rückgabe: Anforderung, Rüstliste und Schein', async () => {
    await ausgegeben('G10-8', 2);
    const kopf = await admin.from('einsatz_material').insert({ company_id: A, date: '2026-10-06', project_number: 'G10-8' }).select('id').single();
    const pos = await admin.from('einsatz_material_positionen').insert({
      company_id: A, einsatz_material_id: kopf.data!.id, position: 0, name: 'Muffe', material_id: muffe, menge: 3, einheit: 'Stk',
    }).select('id').single();
    const geladen = await admin.from('einsatz_material')
      .update({ geladen: { [pos.data!.id]: { von: 'Max', am: Date.now() } } }).eq('id', kopf.data!.id);
    const schein = await admin.from('work_sheets').insert({
      id: randomUUID(), company_id: A, project_number: 'G10-8', customer_name: 'Familie Huber', datum: '2026-10-06', status: 'Entwurf',
      abrechnung: 'Regie', erstellt_von_uid: k.max.uid, erstellt_von_name: 'Max',
    }).select('id').single();
    expect(schein.error).toBeNull();
    const verbrauch = await admin.from('schein_verbrauch').insert({
      company_id: A, work_sheet_id: schein.data!.id, buchungen: [{ material_id: muffe, menge: 1 }],
    });
    expect([kopf.error, pos.error, geladen.error, verbrauch.error]).toEqual([null, null, null, null]);
    clientEinreichen(k.buch.client);
    expect((await retoureRahmen('G10-8', muffe, 'Muffe'))?.ausgegeben).toBe(6);
    await verrechnet('G10-8', 5);
    // 5 verrechnet, 6 − 2 bleiben draußen: 1 zu viel. Fehlte ein Weg hinaus, stünden 2 da.
    const r = await zurueck('G10-8', 2);
    expect((await offenZu([r])).map((x) => x.menge)).toEqual([1]);
  });
});
