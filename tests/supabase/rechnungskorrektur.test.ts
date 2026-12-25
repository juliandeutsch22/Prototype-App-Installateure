/**
 * G-10 Teil 2 mit K-10 (Durchsicht 23.11.2026): DIE RECHNUNGSKORREKTUR ALS
 * EIGENER BELEG — mit allem, was an der Rechnung daran hängt.
 *
 * Gegenprobe: ohne 20261227120000 gibt es weder Beleg noch Funktionen. Was
 * gleich bleiben muss (Zahlstand ohne Korrektur, Rückzahlung ohne Korrektur),
 * prüft der eigene Abschnitt am Ende.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { createReturn, retoureAnnehmen } from '@/lib/db/pg/materialOrders';
import {
  cancelInvoice, listInvoicesInRange, listRechnungskorrekturen, rechnungskorrekturAufheben, rechnungskorrekturAusstellen,
  rueckgabeKlaeren, rueckgabenNachRechnung, rueckgabeWiederOeffnen, type NewInvoice,
} from '@/lib/db/pg/invoices';
import { createZahlung, createZahlungMitSkonto, deleteZahlung, guthabenUmbuchen, listZahlungen } from '@/lib/db/pg/zahlungen';
import { zahlstand } from '@shared/forderungen';
import { rechnungAusgestellt } from './rechnungFuerPruefung';

const A = 'k10-korrektur';
const B = 'k10-fremd';
const k: Record<string, Konto> = {};
let muffe: string;
let nr = 0;
let baustelle = '';
const HEUTE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());

const ausstellen = (rest: Partial<NewInvoice> = {}, netto = 1000) => rechnungAusgestellt(A, {
  projectNumber: baustelle, customerName: 'Familie Huber', address: 'Hauptplatz 1, 8010 Graz',
  invoiceDate: '2026-11-02', dueDate: '2026-11-16', leistungVon: '2026-10-05', leistungBis: '2026-10-30',
  totalNetto: netto, totalVat: netto * 0.2, totalBrutto: netto * 1.2, vatRate: 0.2, paymentStatus: 'Offen',
  positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: netto, netto }], ...rest,
} as NewInvoice);

const mindern = (rechnungId: string, netto: number, rest: Partial<Parameters<typeof rechnungskorrekturAusstellen>[0]> = {}) =>
  rechnungskorrekturAusstellen({
    rechnungId, grund: 'Nachlass vereinbart', praefix: 'RE', versuch: randomUUID(),
    positionen: [{ label: 'Nachlass', qty: 1, unit: 'Pauschale', unitPrice: netto }], ...rest,
  });
const aufheben = (korrekturId: string, versuch: string = randomUUID()) =>
  rechnungskorrekturAufheben({ korrekturId, grund: 'irrtümlich', praefix: 'RE', versuch });

async function lesen(id: string) {
  const { data, error } = await admin.from('invoices')
    .select('payment_status, bezahlt_betrag, total_brutto, korrektur_netto, korrektur_vat, korrektur_brutto, korrektur_nummern').eq('id', id).single();
  if (error) throw new Error(error.message);
  const stand = zahlstand({
    totalBrutto: Number(data.total_brutto), bezahltBetrag: Number(data.bezahlt_betrag),
    paymentStatus: data.payment_status, korrekturBrutto: Number(data.korrektur_brutto),
  });
  return { ...data, stand };
}
const zahlen = (invoiceId: string, betrag: number) =>
  createZahlung(A, { invoiceId, datum: HEUTE, betrag, art: 'Überweisung' } as never);

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  k.lager = await konto(A, 'Verwaltung', 'k10lager');
  k.buch = await konto(A, 'Buchhaltung', 'k10buch');
  k.max = await konto(A, 'Mitarbeiter', 'k10max');
  k.leiter = await konto(A, 'Projektleiter', 'k10leiter');
  k.fremd = await konto(B, 'Buchhaltung', 'k10fremd');
  const m = await admin.from('materials').insert({ company_id: A, name: 'Muffe', unit: 'Stk', stock: 0, lagerartikel: true }).select('id').single();
  if (m.error) throw new Error(m.error.message);
  muffe = m.data!.id;
}, 120_000);
beforeEach(() => {
  baustelle = `K10-${++nr}`;
  clientEinreichen(k.buch.client);
});
afterAll(() => clientEinreichen(null));

describe('der Beleg', () => {
  it('trägt die nächste Nummer aus dem Rechnungskreis, das heutige Datum, Grund, Positionen und den Steuersatz der Rechnung', async () => {
    const r = await ausstellen();
    const beleg = await mindern(r.id, 100);
    const lfd = (n: string) => Number(n.split('-').pop());
    expect(lfd(beleg.nummer)).toBeGreaterThan(0);
    expect(beleg).toMatchObject({
      invoiceId: r.id, datum: HEUTE, grund: 'Nachlass vereinbart', vatRate: 0.2, netto: -100, vat: -20, brutto: -120,
      positionen: [{ label: 'Nachlass', qty: -1, unit: 'Pauschale', unitPrice: 100, netto: -100 }],
    });
    const naechste = await mindern(r.id, 10);
    expect(lfd(naechste.nummer)).toBe(lfd(beleg.nummer) + 1);
    // Die nächste Rechnung dieses Jahres nimmt die Nummer danach, nicht dieselbe.
    const danach = await ausstellen({ invoiceDate: HEUTE, dueDate: HEUTE });
    expect(lfd(danach.invoiceNumber)).toBe(lfd(naechste.nummer) + 1);
    expect((await listRechnungskorrekturen(A, r.id)).map((x) => x.nummer)).toEqual([beleg.nummer, naechste.nummer]);
  });

  /* Beim Wechsel des Nummernschemas beginnt ein neuer Zähler — er liest die höchste vergebene Nummer aus den Belegen. */
  it('ihre Nummer zählt auch, wenn der Zähler aus den Belegen neu entsteht', async () => {
    const r = await ausstellen();
    const beleg = await mindern(r.id, 100);
    const weg = await admin.from('number_counters').delete().eq('company_id', A).eq('art', 'invoices').eq('jahr', Number(HEUTE.slice(0, 4)));
    expect(weg.error).toBeNull();
    const lfd = (n: string) => Number(n.split('-').pop());
    expect(lfd((await ausstellen({ invoiceDate: HEUTE, dueDate: HEUTE })).invoiceNumber)).toBe(lfd(beleg.nummer) + 1);
  });

  it('geht mit derselben Kennung nur einmal hinaus', async () => {
    const r = await ausstellen();
    const versuch = randomUUID();
    const eins = await mindern(r.id, 100, { versuch });
    const zwei = await mindern(r.id, 100, { versuch });
    expect(zwei.nummer).toBe(eins.nummer);
    expect((await lesen(r.id)).korrektur_brutto).toBe(120);
    const andere = await ausstellen();
    await expect(mindern(andere.id, 100, { versuch })).rejects.toThrow(/neu laden/);
  });

  it('mindert höchstens, was verrechnet ist, und nimmt mit dem letzten Euro auch den letzten Steuercent', async () => {
    const r = await ausstellen({ totalVat: 0.03, totalBrutto: 0.18, positions: [{ label: 'Kleinteil', qty: 1, unit: 'Stk', unitPrice: 0.15, netto: 0.15 }] } as never, 0.15);
    await mindern(r.id, 0.07);
    await expect(mindern(r.id, 0.09)).rejects.toThrow(/Verrechnet sind noch 0,08 € netto/);
    await mindern(r.id, 0.08);
    const s = await lesen(r.id);
    expect([s.korrektur_netto, s.korrektur_vat, s.korrektur_brutto]).toEqual([0.15, 0.03, 0.18]);
    expect(s.stand).toMatchObject({ rest: 0, guthaben: 0, bezahlt: 0 });
  });

  it('ohne Umsatzsteuer beim Übergang der Steuerschuld', async () => {
    const r = await ausstellen({ reverseCharge: true, customerVatId: 'ATU12345675', totalVat: 0, totalBrutto: 1000 });
    expect(await mindern(r.id, 200)).toMatchObject({ vatRate: 0, netto: -200, vat: 0, brutto: -200 });
  });

  it('nimmt keine leere Bezeichnung, keine Menge von null und keinen fehlenden Grund', async () => {
    const r = await ausstellen();
    await expect(mindern(r.id, 100, { grund: ' ' })).rejects.toThrow(/Grund/);
    await expect(mindern(r.id, 0)).rejects.toThrow(/über null/);
    await expect(mindern(r.id, 1, { positionen: [] })).rejects.toThrow(/mindestens eine Position/);
    await expect(mindern(r.id, 1, { positionen: [{ label: '', qty: 1, unit: 'Stk', unitPrice: 5 }] })).rejects.toThrow(/Bezeichnung/);
  });
});

describe('was an der Rechnung daran hängt', () => {
  it('eine unbezahlte bleibt „Offen“ mit kleinerem Rest; ganz gemindert ist nichts mehr zu zahlen und nichts zurückzugeben', async () => {
    const r = await ausstellen();
    await mindern(r.id, 100);
    let s = await lesen(r.id);
    expect(s.payment_status).toBe('Offen');
    expect(s.stand).toMatchObject({ bezahlt: 0, rest: 1080, guthaben: 0 });
    // Kein Geld da: zurückzahlen lässt sich nichts.
    await expect(zahlen(r.id, -50)).rejects.toThrow();
    await zahlen(r.id, 500);
    expect((await lesen(r.id)).payment_status).toBe('Teilbezahlt');
    await zahlen(r.id, 580);
    s = await lesen(r.id);
    expect(s.payment_status).toBe('Bezahlt');
    expect(s.stand).toMatchObject({ bezahlt: 1080, rest: 0, guthaben: 0 });
  });

  it('eine bezahlte bekommt ein Guthaben, das sich zurückzahlen und umbuchen lässt', async () => {
    const r = await ausstellen();
    await zahlen(r.id, 1200);
    await mindern(r.id, 100);
    expect((await lesen(r.id)).stand).toMatchObject({ bezahlt: 1200, guthaben: 120, rest: 0 });
    const andere = await ausstellen();
    await guthabenUmbuchen(r.id, andere.id, 50);
    await zahlen(r.id, -70);
    expect((await lesen(r.id)).stand).toMatchObject({ bezahlt: 1080, guthaben: 0, rest: 0 });
    expect((await lesen(andere.id)).stand.rest).toBe(1150);
  });

  it('die Zeile unter den Eingängen entsteht, ändert sich und verschwindet nur mit dem Beleg', async () => {
    const r = await ausstellen();
    await mindern(r.id, 100);
    const zeile = (await listZahlungen(A, r.id)).find((z) => z.art === 'Rechnungskorrektur')!;
    expect(zeile).toMatchObject({ betrag: 120, datum: HEUTE });
    await expect(deleteZahlung(zeile.id)).rejects.toThrow(/Beleg/);
    await expect(createZahlung(A, { invoiceId: r.id, datum: HEUTE, betrag: 10, art: 'Rechnungskorrektur' } as never)).rejects.toThrow();
    const direkt = await k.buch.client.from('invoices').update({ korrektur_brutto: 1200 }).eq('id', r.id);
    expect(direkt.error).toBeTruthy();
    for (const wie of [
      () => k.buch.client.from('rechnungskorrekturen').delete().eq('invoice_id', r.id),
      () => k.buch.client.from('rechnungskorrekturen').update({ grund: 'x' }).eq('invoice_id', r.id),
    ]) expect((await wie()).error).toBeTruthy();
    expect((await lesen(r.id)).stand.rest).toBe(1080);
  });

  it('storniert wird erst nach dem Aufheben', async () => {
    const r = await ausstellen();
    const beleg = await mindern(r.id, 100);
    const inv = (await listInvoicesInRange(A, '2026-11-01', HEUTE)).find((i) => i.id === r.id)!;
    expect(inv.korrekturen!.map((x) => x.nummer)).toEqual([beleg.nummer]);
    await expect(cancelInvoice(inv, 'doch falsch')).rejects.toThrow(/zuerst die Korrektur aufheben/);
    await aufheben(beleg.id);
    await cancelInvoice(inv, 'doch falsch');
    expect((await lesen(r.id)).payment_status).toBe('Storniert');
    await expect(mindern(r.id, 10)).rejects.toThrow(/storniert/);
  });

  it('gebuchter Skonto passt auch danach zur geminderten Rechnung', async () => {
    const mitSkonto = { invoiceDate: HEUTE, dueDate: HEUTE, skontoProzent: 3, skontoBis: HEUTE } as never;
    const r = await ausstellen(mitSkonto);
    await createZahlungMitSkonto(A, { invoiceId: r.id, datum: HEUTE, betrag: 1164, art: 'Überweisung' } as never, 36);
    await expect(mindern(r.id, 100)).rejects.toThrow(/36,00 € Skonto gebucht.*höchstens 32,40 €/);
    const zwei = await ausstellen(mitSkonto);
    await mindern(zwei.id, 100);
    await expect(createZahlungMitSkonto(A, { invoiceId: zwei.id, datum: HEUTE, betrag: 1044, art: 'Überweisung' } as never, 36)).rejects.toThrow();
    await createZahlungMitSkonto(A, { invoiceId: zwei.id, datum: HEUTE, betrag: 1047.6, art: 'Überweisung' } as never, 32.4);
    expect((await lesen(zwei.id)).payment_status).toBe('Bezahlt');
  });
});

describe('Aufhebung', () => {
  it('ist ein eigener Beleg mit eigener Nummer und stellt die Rechnung wieder her — einmal', async () => {
    const r = await ausstellen();
    const beleg = await mindern(r.id, 100);
    const versuch = randomUUID();
    const auf = await aufheben(beleg.id, versuch);
    expect(auf).toMatchObject({ hebtAuf: beleg.id, netto: 100, vat: 20, brutto: 120, positionen: [{ label: 'Nachlass', qty: 1, netto: 100 }] });
    expect(auf.nummer).not.toBe(beleg.nummer);
    const s = await lesen(r.id);
    expect([Number(s.korrektur_brutto), s.stand.rest, s.payment_status]).toEqual([0, 1200, 'Offen']);
    expect(s.korrektur_nummern).toBe(`${beleg.nummer}, ${auf.nummer}`);
    expect((await aufheben(beleg.id, versuch)).nummer).toBe(auf.nummer);
    await expect(aufheben(beleg.id)).rejects.toThrow(/schon aufgehoben/);
    await expect(aufheben(auf.id)).rejects.toThrow(/hebt selbst/);
  });
});

describe('Anzahlung und Schlussrechnung', () => {
  const anzahlung = () => ausstellen({ art: 'anzahlung' });
  const schluss = (an: { id: string; invoiceNumber: string }, netto: number, gesamt = 2000) => ausstellen({
    art: 'schluss', gesamtNetto: gesamt, gesamtVat: gesamt * 0.2, gesamtBrutto: gesamt * 1.2,
    totalNetto: gesamt - netto, totalVat: (gesamt - netto) * 0.2, totalBrutto: (gesamt - netto) * 1.2,
    vorrechnungen: [{ invoiceId: an.id, invoiceNumber: an.invoiceNumber, invoiceDate: '2026-11-02', netto, vat: netto * 0.2, brutto: netto * 1.2 }],
  }, gesamt);

  it('abgezogen wird die geminderte Anzahlung; danach wird an der Schlussrechnung korrigiert', async () => {
    const an = await anzahlung();
    const beleg = await mindern(an.id, 400);
    await expect(schluss(an, 1000)).rejects.toThrow();
    const s = await schluss(an, 600);
    await expect(mindern(an.id, 10)).rejects.toThrow(new RegExp(`Schlussrechnung ${s.invoiceNumber} abgezogen`));
    await expect(aufheben(beleg.id)).rejects.toThrow(/abgezogen/);
    // Abgerechnet hat die Schlussrechnung die ganze Leistung — gemindert werden kann diese.
    await mindern(s.id, 1500);
    expect((await lesen(s.id)).stand).toMatchObject({ rest: 0, guthaben: 120 });
    // Ein Guthaben aus der Schlussrechnung: die Anzahlung war ja bezahlt.
    await zahlen(s.id, -120);
    expect((await lesen(s.id)).stand.guthaben).toBe(0);
  });

  it('eine ganz geminderte Anzahlung verlangt keinen Abzug mehr', async () => {
    const an = await anzahlung();
    await mindern(an.id, 1000);
    const s = await ausstellen({ art: 'schluss' }, 2000);
    expect(s.invoiceNumber).toBeTruthy();
  });
});

describe('Rückgabe nach der Rechnung', () => {
  it('ist mit der Korrektur geklärt und mit ihrer Aufhebung wieder offen', async () => {
    const { error } = await admin.from('material_orders').insert({
      id: randomUUID(), company_id: A, material_id: muffe, material_name: 'Muffe', quantity: 4, status: 'Erledigt',
      transaction_type: 'order', user_id: k.max.uid, user_name: 'Max', project_number: baustelle,
    });
    if (error) throw new Error(error.message);
    const r = await ausstellen({ positions: [{ label: 'Muffe', qty: 4, unit: 'Stk', unitPrice: 12, netto: 48, materialId: muffe }] } as never, 48);
    clientEinreichen(k.max.client);
    const retoure = await createReturn(A, {
      materialId: muffe, materialName: 'Muffe', quantity: 2, condition: 'neu', projectNumber: baustelle, userId: k.max.uid, userName: 'Max',
    } as never);
    clientEinreichen(k.lager.client);
    await retoureAnnehmen(retoure, 2);
    clientEinreichen(k.buch.client);
    const positionen = [{ label: 'Rückgabe Muffe', qty: 2, unit: 'Stk', unitPrice: 12 }];
    const fremdeRechnung = await ausstellen();
    await expect(mindern(fremdeRechnung.id, 1, { positionen, retouren: [retoure] })).rejects.toThrow(/nicht mehr offen/);
    expect(Number((await lesen(fremdeRechnung.id)).korrektur_brutto)).toBe(0);

    const beleg = await mindern(r.id, 1, { positionen, retouren: [retoure] });
    expect(beleg.netto).toBe(-24);
    expect(await rueckgabenNachRechnung(r.id)).toEqual([expect.objectContaining({ id: retoure, vermerk: `Rechnungskorrektur ${beleg.nummer}` })]);
    await expect(rueckgabeWiederOeffnen(retoure)).rejects.toThrow(/mit einer Rechnungskorrektur geklärt/);
    await expect(rueckgabeKlaeren(retoure, 'noch einmal')).rejects.toThrow(/nicht mehr offen/);
    await aufheben(beleg.id);
    expect((await rueckgabenNachRechnung(r.id))[0].geklaertAm).toBeUndefined();
  });
});

describe('wer darf', () => {
  it('ausstellen und aufheben nur Buchhaltung und Spitze; ein fremder Betrieb sieht nichts', async () => {
    const r = await ausstellen();
    const beleg = await mindern(r.id, 100);
    for (const wer of ['max', 'leiter', 'lager']) {
      clientEinreichen(k[wer].client);
      await expect(mindern(r.id, 10), wer).rejects.toThrow(/wer im Betrieb Rechnungen schreibt/);
      await expect(aufheben(beleg.id), wer).rejects.toThrow(/wer im Betrieb Rechnungen schreibt/);
    }
    clientEinreichen(k.max.client);
    expect((await k.max.client.from('rechnungskorrekturen').select('id')).data).toEqual([]);
    clientEinreichen(k.fremd.client);
    expect((await k.fremd.client.from('rechnungskorrekturen').select('id')).data).toEqual([]);
    await expect(mindern(r.id, 10)).rejects.toThrow(/gibt es nicht/);
    await expect(aufheben(beleg.id)).rejects.toThrow(/gibt es nicht/);
  });
});

describe('Auskunft und Löschung', () => {
  it('der Kunde bekommt seine Korrekturen, die Person im Betrieb deren Zahl; aufbewahrt werden sie wie Rechnungen', async () => {
    const chef = await konto(A, 'Geschäftsführung', 'k10chef');
    const weg = await konto(A, 'Buchhaltung', 'k10weg');
    clientEinreichen(weg.client);
    const kunde = await admin.from('customers').insert({ company_id: A, name: 'Familie Auskunft', strasse: 'Hauptplatz 1', plz: '8010', ort: 'Graz', kundenart: 'privat' }).select('id').single();
    const r = await ausstellen({ customerName: 'Familie Auskunft', customerId: kunde.data!.id } as never);
    const beleg = await mindern(r.id, 100);
    const auskunft = await chef.client.rpc('person_auskunft', { p_art: 'kunde', p_id: kunde.data!.id });
    expect(auskunft.error).toBeNull();
    expect(JSON.stringify(auskunft.data)).toContain(beleg.nummer);
    const person = await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: weg.uid });
    expect(JSON.stringify(person.data)).toMatch(/"rechnungskorrekturen_ausgestellt":\s*1\b/);
    // Löschen lässt sich nur ein deaktiviertes Konto.
    await admin.from('users').update({ active: false }).eq('id', weg.uid);
    const probe = await chef.client.rpc('person_loeschen', { p_art: 'mitarbeiter', p_id: weg.uid, p_nur_pruefen: true });
    expect(probe.error).toBeNull();
    expect((probe.data as { aufbewahren: { was: string; anzahl: number }[] }).aufbewahren)
      .toContainEqual(expect.objectContaining({ was: 'Rechnungskorrekturen', anzahl: 1 }));
  });
});

describe('ohne Korrektur bleibt alles, wie es war', () => {
  it('Teilzahlung, Rückzahlung bis zum Eingang und keine darüber', async () => {
    const r = await ausstellen();
    await zahlen(r.id, 500);
    expect((await lesen(r.id)).payment_status).toBe('Teilbezahlt');
    await expect(zahlen(r.id, -501)).rejects.toThrow();
    await zahlen(r.id, -200);
    const s = await lesen(r.id);
    expect([s.payment_status, s.stand.rest]).toEqual(['Teilbezahlt', 900]);
    await zahlen(r.id, 900);
    expect((await lesen(r.id)).payment_status).toBe('Bezahlt');
  });
});
