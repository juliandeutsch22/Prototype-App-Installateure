// @vitest-environment jsdom
/**
 * G-10 Teil 2 mit K-10 (Durchsicht 23.11.2026): DIE RECHNUNGSKORREKTUR IN
 * ALLEM, WAS AUS EINER RECHNUNG GERECHNET WIRD — Zahlstand, Mahnung, Skonto,
 * Schlussrechnung, Nachkalkulation, Ausgangsbuch, Buchungsstapel, PDF und
 * E-Rechnung.
 *
 * Je Teil steht daneben, dass eine Rechnung OHNE Korrektur bleibt, wie sie
 * war. Die Datenbank prüft `tests/supabase/rechnungskorrektur.test.ts`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateXML } from 'xmllint-wasm';
import type { Company, Invoice, Rechnungskorrektur } from '@/types';
import { zahlstand } from '@/features/invoices/zahlstand';
import { zugesagterSkonto } from '@/features/invoices/skonto';
import { abziehbar, alsVorrechnung } from '@/features/invoices/vorrechnungen';
import { buildInvoiceCsv } from '@/features/invoices/buchhaltungExport';
import { buildBmdCsv, buildBmdZahlungenCsv, type Buchungskonto } from '@/features/invoices/bmdExport';
import { ebiDateiname, ebInterfaceXml, ebiPruefen, type EbiOptionen } from '@/features/invoices/ebinterface';
import { buildKorrekturPdf, korrekturDateiname } from '@/features/invoices/stornoPdf';
import { mahnungInhalt } from '@/features/invoices/mahnungPdf';
import { belegArchiv } from '@/features/invoices/belegArchiv';
import { rechneBaustelle } from '@/features/costing/nachkalkulation';
import { isInvoiceNumberTaken } from '@/lib/invoiceNumbers';

const firma = {
  id: 'perl', name: 'Perl Installationen GmbH', strasse: 'Hauptstraße 12', plz: '2700', ort: 'Wiener Neustadt', land: 'AT',
  iban: 'AT61 1904 3002 3457 3201', bic: 'BKAUATWW', vatId: 'ATU12345678', contactLine: 'office@perl.at',
} as Company;

const korrektur = (p: Partial<Rechnungskorrektur> = {}): Rechnungskorrektur => ({
  id: 'k1', companyId: 'perl', invoiceId: 'r1', nummer: 'RE-2026-0009', datum: '2026-05-12', grund: 'Rückgabe von zwei Ventilen',
  positionen: [
    { label: 'Thermostatventil', qty: -2, unit: 'Stk', unitPrice: 40.55, netto: -81.1 },
    { label: 'Nachlass Montage', qty: -1, unit: 'Pauschale', unitPrice: 18.9, netto: -18.9 },
  ],
  vatRate: 0.2, netto: -100, vat: -20, brutto: -120, erstelltAm: Date.parse('2026-05-12T09:00:00+02:00'), ...p,
} as Rechnungskorrektur);
const aufhebung = (): Rechnungskorrektur => korrektur({
  id: 'k2', nummer: 'RE-2026-0012', datum: '2026-05-20', grund: 'Ventile doch eingebaut', hebtAuf: 'k1',
  positionen: korrektur().positionen.map((p) => ({ ...p, qty: -p.qty, netto: -p.netto })), netto: 100, vat: 20, brutto: 120,
});

const rechnung = (p: Partial<Invoice> = {}): Invoice => ({
  id: 'r1', companyId: 'perl', invoiceNumber: 'RE-2026-0001', projectNumber: 'B-200', customerName: 'Familie Huber',
  address: 'Hauptplatz 1, 8010 Graz', invoiceDate: '2026-04-30', dueDate: '2026-05-14', leistungVon: '2026-04-01', leistungBis: '2026-04-20',
  positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
  totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen', ...p,
} as Invoice);
const gemindert = (p: Partial<Invoice> = {}): Invoice => rechnung({
  korrekturNetto: 100, korrekturVat: 20, korrekturBrutto: 120, korrekturNummern: 'RE-2026-0009', bezahltBetrag: 120,
  korrekturen: [korrektur()], ...p,
});

describe('Zahlstand, Skonto, Mahnung', () => {
  it('gemindert ist nicht bezahlt: gefordert wird weniger, bezahlt nur, was einging', () => {
    expect(zahlstand(gemindert())).toMatchObject({ bezahlt: 0, rest: 1080, guthaben: 0 });
    expect(zahlstand(gemindert({ bezahltBetrag: 1320, paymentStatus: 'Überzahlt' }))).toMatchObject({ bezahlt: 1200, rest: 0, guthaben: 120 });
    expect(zahlstand(rechnung({ bezahltBetrag: 120 }))).toMatchObject({ bezahlt: 120, rest: 1080, guthaben: 0 });
  });

  it('Skonto gibt es auf das, was noch geschuldet wird', () => {
    expect(zugesagterSkonto(gemindert({ skontoProzent: 3 }))).toBe(32.4);
    expect(zugesagterSkonto(rechnung({ skontoProzent: 3 }))).toBe(36);
  });

  it('die Mahnung nennt die Korrektur zwischen Rechnungsbetrag und offenem Betrag', () => {
    const inhalt = (inv: Invoice) => JSON.stringify(mahnungInhalt({
      company: firma, invoice: inv, stufe: 1, datum: '2026-06-01', frist: '2026-06-15', spesen: 0, bezahlt: 0,
    } as never));
    expect(inhalt(gemindert())).toMatch(/"Rechnungskorrektur RE-2026-0009","- 120,00 €"/);
    expect(inhalt(rechnung())).not.toContain('Rechnungskorrektur');
  });

  it('die Nummer der Korrektur ist vergeben', () => {
    expect(isInvoiceNumberTaken([gemindert({ korrekturNummern: 'RE-2026-0009, RE-2026-0012' })], 're-2026-0012')).toBe(true);
    expect(isInvoiceNumberTaken([rechnung()], 'RE-2026-0009')).toBe(false);
  });
});

describe('Schlussrechnung und Nachkalkulation', () => {
  it('abgezogen wird die Anzahlung ohne den geminderten Teil; ist nichts übrig, gar nicht', () => {
    const an = gemindert({ art: 'anzahlung' });
    expect(alsVorrechnung(an)).toMatchObject({ netto: 900, vat: 180, brutto: 1080 });
    expect(alsVorrechnung(rechnung({ art: 'anzahlung' }))).toMatchObject({ netto: 1000, vat: 200, brutto: 1200 });
    expect(abziehbar([an], 'B-200')).toHaveLength(1);
    expect(abziehbar([{ ...an, korrekturBrutto: 1200 }], 'B-200')).toHaveLength(0);
  });

  it('der Erlös der Baustelle ist um die Korrektur kleiner', () => {
    const rechne = (inv: Invoice) => rechneBaustelle('B-200', 'Familie Huber', [], [inv], undefined, { fach: 42, helper: 28 });
    expect(rechne(gemindert())).toMatchObject({ erloes: 900, korrekturNetto: 100 });
    // Mit Skonto: 32,40 € von 1.080 € brutto sind 27 € netto.
    expect(rechne(gemindert({ skontoBetrag: 32.4 }))).toMatchObject({ erloes: 873, skontoNetto: 27, korrekturNetto: 100 });
    expect(rechne(rechnung())).toMatchObject({ erloes: 1000, korrekturNetto: 0 });
  });
});

describe('Rechnungsausgangsbuch', () => {
  const zeilen = (inv: Invoice[], von: string, bis: string) => {
    const e = buildInvoiceCsv(inv, [], von, bis);
    return { e, z: e.csv.split(/\r?\n/).filter((x) => x.startsWith('RE-')) };
  };

  it('führt die Korrektur in IHREM Monat mit eigener Nummer; der Monat der Rechnung bleibt, wie er war', () => {
    const mai = zeilen([gemindert()], '2026-05-01', '2026-05-31');
    expect(mai.z).toHaveLength(1);
    expect(mai.z[0]).toMatch(/^RE-2026-0009;12\.05\.2026;/);
    expect(mai.z[0]).toContain('-100,00');
    expect(mai.z[0]).toContain('-120,00');
    expect(mai.z[0]).toContain('Korrektur zu RE-2026-0001 — Rückgabe von zwei Ventilen');
    expect(mai.e).toMatchObject({ anzahl: 0, korrekturen: 1, summeNetto: -100, summeBrutto: -120 });
    const april = zeilen([gemindert()], '2026-04-01', '2026-04-30');
    expect(april.e).toMatchObject({ anzahl: 1, korrekturen: 0, summeNetto: 1000, summeBrutto: 1200 });
    expect(april.z).toHaveLength(1);
  });

  it('mit der Aufhebung ist die Summe wieder null, und beide Nummern zählen in den Kreis', () => {
    const { e, z } = zeilen([gemindert({ korrekturen: [korrektur(), aufhebung()] })], '2026-05-01', '2026-05-31');
    expect(z).toHaveLength(2);
    expect(e).toMatchObject({ korrekturen: 2, summeNetto: 0, summeBrutto: 0 });
    expect(z[1]).toContain('Aufhebung einer Korrektur zu RE-2026-0001');
    // Zwischen 0009 und 0012 fehlen zwei — sonst nichts.
    expect(e.luecken.join(' ')).toMatch(/0010/);
    expect(e.luecken.join(' ')).not.toMatch(/0009|0012/);
  });

  it('die Spalte „Bezahlt“ zählt die Minderung nicht als Geld', () => {
    const { z } = zeilen([gemindert({ bezahltBetrag: 620, paymentStatus: 'Teilbezahlt' })], '2026-04-01', '2026-04-30');
    expect(z[0].split(';')).toContain('500,00');
    expect(z[0].split(';')).not.toContain('620,00');
  });
});

describe('Buchungsstapel für BMD', () => {
  const KONTEN: Buchungskonto[] = [
    { zweck: 'debitoren', konto: '2000' },
    { zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
    { zweck: 'bank', konto: '2800' },
  ] as Buchungskonto[];

  it('bucht die Korrektur an ihrem Tag mit vertauschten Konten, die Aufhebung wieder wie die Rechnung', () => {
    const e = buildBmdCsv([gemindert({ korrekturen: [korrektur(), aufhebung()] })], KONTEN, '2026-05-01', '2026-05-31', () => '10042');
    expect(e.fehlend).toEqual([]);
    expect(e.zeilen.map(({ soll, haben, belegdatum, belegnummer, betrag, steuercode, debitor }) =>
      [soll, haben, belegdatum, belegnummer, betrag, steuercode, debitor])).toEqual([
      ['4000', '2000', '12.05.2026', 'RE-2026-0009', 120, 'M20', '10042'],
      ['2000', '4000', '20.05.2026', 'RE-2026-0012', 120, 'M20', '10042'],
    ]);
  });

  it('der Monat der Rechnung bleibt, wie er war', () => {
    const bauen = (i: Invoice) => buildBmdCsv([i], KONTEN, '2026-04-01', '2026-04-30').csv;
    expect(bauen(gemindert())).toBe(bauen(rechnung()));
  });

  it('im Zahlungsstapel steht sie nicht — sie ist kein Geld', () => {
    const e = buildBmdZahlungenCsv([
      { invoiceId: 'r1', datum: '2026-05-12', betrag: 120, art: 'Rechnungskorrektur' },
      { invoiceId: 'r1', datum: '2026-05-13', betrag: 1080, art: 'Überweisung' },
    ], [gemindert()], KONTEN, '2026-05-01', '2026-05-31');
    expect(e.fehlend).toEqual([]);
    expect(e.zeilen.map((z) => z.betrag)).toEqual([1080]);
  });
});

describe('E-Rechnung (ebInterface 6.1)', () => {
  const SCHEMA = readFileSync(join(__dirname, '../fixtures/ebinterface/Invoice-6p1.xsd'), 'utf8');
  const gueltig = async (xml: string) =>
    (await validateXML({ xml: [{ fileName: 'r.xml', contents: xml }], schema: [SCHEMA] })).errors.map((x) => x.message);
  const werte = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}(?: [^>]*)?>([^<]*)</${name}>`, 'g'))].map((m) => m[1]);
  const o = (p: Partial<EbiOptionen> = {}): EbiOptionen =>
    ({ company: firma, invoice: gemindert(), empfaengerArt: 'allgemein', korrektur: korrektur(), ...p });

  it('ist gültig nach dem offiziellen Schema — als Gutschrift, Aufhebung, mit Reverse Charge und zur Schlussrechnung', async () => {
    const rc = korrektur({ vatRate: 0, vat: 0, brutto: -100 });
    const schluss = gemindert({
      art: 'schluss', gesamtNetto: 3000, gesamtVat: 600, gesamtBrutto: 3600, ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-04-30',
      vorrechnungen: [{ invoiceId: 'a', invoiceNumber: 'RE-2026-0000', invoiceDate: '2026-03-01', netto: 2000, vat: 400, brutto: 2400 }],
      subtotalNetto: 3100, discount: { mode: 'amount', value: 100 }, discountAmount: 100, skontoProzent: 3, skontoBis: '2026-05-07',
    } as Partial<Invoice>);
    for (const optionen of [
      o(),
      o({ korrektur: aufhebung(), aufgehoben: korrektur() }),
      o({ korrektur: rc, invoice: gemindert({ reverseCharge: true, customerVatId: 'ATU12345675', totalVat: 0, totalBrutto: 1000 }) }),
      o({ invoice: schluss }),
    ]) {
      const xml = ebInterfaceXml(optionen);
      expect(await gueltig(xml)).toEqual([]);
      expect(werte(xml, 'PayableAmount')).toEqual([optionen.korrektur === rc ? '100.00' : '120.00']);
    }
  });

  it('trägt ihre Nummer, positive Beträge und den Verweis auf die Rechnung; zu zahlen ist nichts', () => {
    const xml = ebInterfaceXml(o());
    expect(xml).toMatch(/DocumentType="CreditMemo"/);
    expect(xml).toMatch(/DocumentTitle="Rechnungskorrektur"/);
    expect(werte(xml, 'InvoiceNumber')).toEqual(['RE-2026-0009', 'RE-2026-0001']);
    expect(werte(xml, 'InvoiceDate')).toEqual(['2026-05-12', '2026-04-30']);
    expect(werte(xml, 'LineItemAmount')).toEqual(['81.10', '18.90']);
    expect(werte(xml, 'TaxAmount')).toEqual(['20.00']);
    expect(werte(xml, 'TotalGrossAmount')).toEqual(['120.00']);
    expect(xml).toContain('<NoPayment');
    expect(xml).not.toContain('<PaymentConditions');
    expect(xml).not.toContain('AT611904300234573201');
    expect(xml).not.toContain('CancelledOriginalDocument');
    expect(xml).toContain('Mindert die Rechnung RE-2026-0001 vom 30.04.2026. Grund: Rückgabe von zwei Ventilen');
    expect(ebiDateiname({ invoice: gemindert(), korrektur: korrektur() })).toContain('RE-2026-0009');
  });

  it('die Aufhebung storniert die Korrektur, nicht die Rechnung', () => {
    const xml = ebInterfaceXml(o({ korrektur: aufhebung(), aufgehoben: korrektur() }));
    const storno = /<CancelledOriginalDocument>[\s\S]*<\/CancelledOriginalDocument>/.exec(xml)![0];
    expect(werte(storno, 'InvoiceNumber')).toEqual(['RE-2026-0009']);
    expect(werte(storno, 'DocumentType')).toEqual(['CreditMemo']);
    expect(xml).toMatch(/DocumentType="CreditMemo"/);
    expect(xml).toContain('Es gilt wieder die Rechnung RE-2026-0001');
  });

  it('eine Rechnung mit Korrektur geht selbst unverändert hinaus', () => {
    const roh = (invoice: Invoice) => ebInterfaceXml({ company: firma, invoice, empfaengerArt: 'allgemein' });
    expect(roh(gemindert())).toBe(roh(rechnung()));
    expect(ebiPruefen({ company: firma, invoice: gemindert(), empfaengerArt: 'allgemein' }).fehler).toEqual([]);
  });
});

describe('Beleg als PDF und im Archiv', () => {
  const blobText = (blob: Blob) => new Promise<string>((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(String(leser.result));
    leser.onerror = () => fehler(leser.error);
    leser.readAsText(blob, 'latin1');
  });
  const pdf = async (k = korrektur(), inv = gemindert(), aufgehoben?: Rechnungskorrektur) =>
    blobText(await buildKorrekturPdf({ company: firma, invoice: inv, korrektur: k, aufgehoben }));

  it('trägt Nummer, Datum, Bezug, Grund, Positionen, Steuersatz und Minderung — und heißt nie „Gutschrift“', async () => {
    const s = await pdf();
    for (const teil of ['Rechnungskorrektur', 'RE-2026-0009', '12.05.2026', 'RE-2026-0001', '30.04.2026', 'Thermostatventil', '81,10', '20,00', '120,00', 'ATU12345678', 'Vorsteuer']) {
      expect(s, teil).toContain(teil);
    }
    expect(s).toMatch(/USt\. 20%/);
    expect(s).not.toContain('Gutschrift');
    expect(korrekturDateiname('RE-2026-0009')).toBe('Rechnungskorrektur_RE-2026-0009.pdf');
  });

  it('Reverse Charge ohne Steuer, mit dem Hinweis der Rechnung', async () => {
    const s = await pdf(korrektur({ vatRate: 0, vat: 0, brutto: -100 }), gemindert({ reverseCharge: true, customerVatId: 'ATU87654321', totalVat: 0, totalBrutto: 1000 }));
    expect(s).toContain('Steuerschuld');
    expect(s).not.toContain('Vorsteuer');
    expect(s).toContain('ATU87654321');
  });

  it('die Aufhebung nennt, was sie aufhebt', async () => {
    const s = await pdf(aufhebung(), gemindert(), korrektur());
    expect(s).toContain('Aufhebung einer Rechnungskorrektur');
    expect(s).toContain('RE-2026-0009');
    expect(s).not.toContain('Vorsteuer');
  });

  it('hundert Positionen laufen über mehrere Seiten und verlieren keine', async () => {
    const viele = Array.from({ length: 100 }, (_, i) => ({ label: `Posten-${i + 1}x`, qty: -1, unit: 'Stk', unitPrice: 1, netto: -1 }));
    const s = await pdf(korrektur({ positionen: viele }));
    expect((s.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
    for (const n of [1, 50, 100]) expect(s).toContain(`Posten-${n}x`);
  });

  it('liegt im Belegarchiv des Zeitraums, in dem sie ausgestellt ist', async () => {
    const archiv = (von: string, bis: string) => belegArchiv({ company: firma, rechnungen: [gemindert()], kunden: [], von, bis });
    const mai = await archiv('2026-05-01', '2026-05-31');
    expect(mai).toMatchObject({ rechnungen: 0, korrekturen: 1 });
    const roh = await blobText(mai.blob);
    expect(roh).toContain('Rechnungskorrekturen/Rechnungskorrektur_RE-2026-0009.pdf');
    expect(await archiv('2026-04-01', '2026-04-30')).toMatchObject({ rechnungen: 1, korrekturen: 0 });
  });
});
