import { describe, it, expect } from 'vitest';
import { buildBmdEinnahmenCsv, type Buchungskonto } from '@/features/invoices/bmdExport';
import {
  beruehrtVorDemWechsel, buildEinnahmenCsv, einnahmenIm, einnahmenSumme,
} from '@/features/invoices/einnahmen';
import { buchhaltungsartIm, buchhaltungsartVon } from '@/features/invoices/exportUebergabe';
import type { BuchhaltungsStufe, Invoice, Zahlungseingang } from '@/types';

/**
 * Einnahmen-Ausgaben-Rechnung (Durchsicht 23.11.2026, G-13 mit K-1 d): Erlös
 * und Umsatzsteuer entstehen mit der Zahlung. Geprüft wird, was als Einnahme
 * zählt und was ausdrücklich nicht.
 */

const rechnung = (p: Partial<Invoice> & { id: string }): Invoice & { id: string } => ({
  companyId: 'perl', invoiceNumber: `RE-${p.id}`, projectNumber: 'B-1', customerName: 'Huber', invoiceDate: '2027-03-01',
  totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen', ...p,
}) as Invoice & { id: string };
const zahlung = (invoiceId: string, betrag: number, p: Partial<Zahlungseingang> = {}): Zahlungseingang =>
  ({ id: `z-${invoiceId}-${betrag}`, companyId: 'perl', invoiceId, datum: '2027-03-10', betrag, art: 'Überweisung', ...p });

const KONTEN: Buchungskonto[] = [
  { zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
  { zweck: 'erloes', ustSatz: 0.1, konto: '4010', steuercode: 'M10' },
  { zweck: 'reverse_charge', konto: '4005', steuercode: 'M00' },
  { zweck: 'bank', konto: '2800' },
  { zweck: 'kassa', konto: '2700' },
  { zweck: 'mahnkosten', konto: '4880' },
];
const STUFEN: BuchhaltungsStufe[] = [{ ab: 2027, art: 'einnahmen' }];
const MAERZ = ['2027-03-01', '2027-03-31'] as const;

const kurz = (rechnungen: (Invoice & { id: string })[], zahlungen: Zahlungseingang[], konten = KONTEN) => {
  const b = buildBmdEinnahmenCsv(einnahmenIm(zahlungen, rechnungen, ...MAERZ, STUFEN), konten, () => null);
  return { fehlend: b.fehlend, zeilen: b.zeilen.map((z) => `${z.soll} an ${z.haben} ${z.betrag.toFixed(2)} ${z.steuercode}`.trim()) };
};

describe('Was als Einnahme zählt', () => {
  it('Teilzahlung: Geldkonto an Erlös, brutto mit Code; Netto und Steuer im Satz der Rechnung', () => {
    const r = [rechnung({ id: 'a' })];
    const z = [zahlung('a', 500), zahlung('a', 100, { art: 'Bar' })];
    expect(kurz(r, z)).toEqual({ fehlend: [], zeilen: ['2800 an 4000 500.00 M20', '2700 an 4000 100.00 M20'] });
    const { einnahmen } = einnahmenIm(z, r, ...MAERZ, STUFEN);
    expect(einnahmen.map((e) => [e.brutto, e.netto, e.steuer])).toEqual([[500, 416.67, 83.33], [100, 83.33, 16.67]]);
    expect(einnahmenSumme(einnahmen)).toEqual({ brutto: 600, netto: 500, steuer: 100 });
  });

  it('auch eine Anzahlung ist mit ihrer Zahlung Erlös, und die Schlussrechnung bucht nichts um', () => {
    const r = [rechnung({ id: 'a', art: 'anzahlung' }),
      rechnung({ id: 's', art: 'schluss', vorrechnungen: [{ invoiceId: 'a', invoiceNumber: 'RE-a', netto: 1000, vat: 200, brutto: 1200 }] as never })];
    expect(kurz(r, [zahlung('a', 1200)]).zeilen).toEqual(['2800 an 4000 1200.00 M20']);
  });

  it('Rückzahlung umgekehrt, in der Liste mit negativem Betrag', () => {
    const r = [rechnung({ id: 'a' })];
    expect(kurz(r, [zahlung('a', -120)]).zeilen).toEqual(['4000 an 2800 120.00 M20']);
    expect(einnahmenIm([zahlung('a', -120)], r, ...MAERZ, STUFEN).einnahmen[0])
      .toMatchObject({ brutto: -120, netto: -100, steuer: -20, hinweis: 'Rückzahlung' });
  });

  it('Skonto und Rechnungskorrektur schreiben nichts: es ist nur weniger geflossen', () => {
    const r = [rechnung({ id: 'a' })];
    const z = [zahlung('a', 1176), zahlung('a', 24, { art: 'Skonto' }), zahlung('a', 60, { art: 'Rechnungskorrektur' })];
    expect(kurz(r, z).zeilen).toEqual(['2800 an 4000 1176.00 M20']);
    expect(buildEinnahmenCsv(einnahmenIm(z, r, ...MAERZ, STUFEN).einnahmen)).not.toContain('Skonto');
  });

  it('Reverse Charge: eigenes Erlöskonto, keine Steuer, eigene Summe', () => {
    const r = [rechnung({ id: 'a', reverseCharge: true, totalVat: 0, totalBrutto: 1000 })];
    expect(kurz(r, [zahlung('a', 1000)]).zeilen).toEqual(['2800 an 4005 1000.00 M00']);
    const csv = buildEinnahmenCsv(einnahmenIm([zahlung('a', 1000)], r, ...MAERZ, STUFEN).einnahmen);
    expect(csv).toContain('10.03.2027;RE-a;Huber;Überweisung;1000,00;1000,00;0,00;0,00;Übergang der Steuerschuld (§ 19 Abs 1a UStG)');
    expect(csv).toContain('Summe Übergang der Steuerschuld;;;;1000,00;1000,00;0,00');
  });

  it('Mahnspesen und Zinsen: auf ihr Konto, ohne Umsatzsteuer, über ihren Geldweg', () => {
    const r = [rechnung({ id: 'a' })];
    const z = [zahlung('a', 15, { art: 'Mahnkosten', geldweg: 'Bar' }), zahlung('a', -5, { art: 'Mahnkosten' })];
    expect(kurz(r, z).zeilen).toEqual(['2700 an 4880 15.00', '4880 an 2800 5.00']);
    expect(einnahmenSumme(einnahmenIm(z, r, ...MAERZ, STUFEN).einnahmen)).toEqual({ brutto: 10, netto: 10, steuer: 0 });
  });

  it('Umbuchung bei gleicher Steuer ändert nichts, bei verschiedener wandert der Erlös', () => {
    const paar = [zahlung('a', -100, { art: 'Umbuchung', umbuchung: 'u' }), zahlung('b', 100, { art: 'Umbuchung', umbuchung: 'u' })];
    expect(einnahmenIm(paar, [rechnung({ id: 'a' }), rechnung({ id: 'b' })], ...MAERZ, STUFEN)).toEqual({ einnahmen: [], ohneRechnung: 0 });
    const verschieden = [rechnung({ id: 'a' }), rechnung({ id: 'b', vatRate: 0.1 })];
    expect(kurz(verschieden, paar)).toEqual({
      fehlend: ['Verrechnungskonto für sonstige Zahlungseingänge (Zahlungsart „Sonstiges“: Scheck, Gegenverrechnung)'], zeilen: [],
    });
    expect(kurz(verschieden, paar, [...KONTEN, { zweck: 'zahlung_sonstige', konto: '2795' }]).zeilen)
      .toEqual(['4000 an 2795 100.00 M20', '2795 an 4010 100.00 M10']);
    expect(einnahmenIm(paar, verschieden, ...MAERZ, STUFEN).einnahmen.map((e) => [e.rechnung.id, e.brutto, e.steuer]))
      .toEqual([['a', -100, -16.67], ['b', 100, 9.09]]);
  });

  it('zählt nur Zahlungen im Zeitraum', () => {
    const r = [rechnung({ id: 'a' })];
    expect(kurz(r, [zahlung('a', 1, { datum: '2027-02-28' }), zahlung('a', 2, { datum: '2027-04-01' })]).zeilen).toEqual([]);
  });

  it('ohne Konto keine Datei, mit dem Satz dazu', () => {
    const { fehlend, zeilen } = kurz(
      [rechnung({ id: 'a', vatRate: 0.13 }), rechnung({ id: 'b' })], [zahlung('a', 10), zahlung('b', 10, { art: 'Karte' })],
    );
    expect(zeilen).toEqual([]);
    expect(fehlend).toEqual(['Erlöskonto für 13 % Umsatzsteuer', 'Verrechnungskonto für Kartenzahlungen (Bankomat- und Kreditkarte)']);
  });

  it('braucht weder Debitoren- noch Anzahlungs- noch Skontokonto', () => {
    expect(kurz([rechnung({ id: 'a', art: 'anzahlung' })], [zahlung('a', 1200)]).fehlend).toEqual([]);
  });
});

describe('Die Liste', () => {
  it('trägt je Steuersatz eine Summe und die Summe über alles', () => {
    const r = [rechnung({ id: 'a' }), rechnung({ id: 'b', vatRate: 0.1 })];
    const zeilen = buildEinnahmenCsv(einnahmenIm([zahlung('a', 120), zahlung('b', 110)], r, ...MAERZ, STUFEN).einnahmen).split('\r\n');
    expect(zeilen[0]).toBe('Datum;Rechnung;Kunde;Zahlungsart;Brutto;Netto;Steuer;USt-Satz %;Hinweis');
    expect(zeilen).toContain('Summe 20,00 %;;;;120,00;100,00;20,00;;');
    expect(zeilen).toContain('Summe 10,00 %;;;;110,00;100,00;10,00;;');
    expect(zeilen).toContain('Summe;;;;230,00;200,00;30,00;;');
  });
});

describe('Wechsel der Buchhaltung', () => {
  it('ohne Eintrag die doppelte Buchhaltung; ein Eintrag gilt ab seinem Jahr', () => {
    expect(buchhaltungsartIm(undefined, 2027)).toBe('soll');
    const stufen: BuchhaltungsStufe[] = [{ ab: 2029, art: 'ist' }, { ab: 2027, art: 'einnahmen' }];
    expect([2026, 2027, 2028, 2029].map((j) => buchhaltungsartIm(stufen, j))).toEqual(['soll', 'einnahmen', 'einnahmen', 'ist']);
  });

  it('ein Zeitraum über den Wechsel hat keine Art, zwischen Soll und Ist schon', () => {
    expect(buchhaltungsartVon(STUFEN, '2026-12-01', '2027-01-31')).toBeNull();
    expect(buchhaltungsartVon(STUFEN, '2026-12-01', '2026-12-31')).toBe('soll');
    expect(buchhaltungsartVon([{ ab: 2027, art: 'ist' }], '2026-12-01', '2027-01-31')).toBe('soll');
  });

  it('eine Rechnung von davor steht in der Liste, aber in keiner Summe und nicht im Stapel', () => {
    const r = [rechnung({ id: 'alt', invoiceDate: '2026-12-15' }), rechnung({ id: 'neu' })];
    const z = [zahlung('alt', 1200), zahlung('neu', 120)];
    expect(kurz(r, z).zeilen).toEqual(['2800 an 4000 120.00 M20']);
    const csv = buildEinnahmenCsv(einnahmenIm(z, r, ...MAERZ, STUFEN).einnahmen);
    expect(csv).toMatch(/RE-alt;Huber;Überweisung;1200,00;.*Rechnung von vor dem Wechsel/);
    expect(csv).toContain('\r\nSumme;;;;120,00;100,00;20,00;;');
    expect(beruehrtVorDemWechsel(r, { zahlungen: z, rechnungen: r }, STUFEN, 'einnahmen', ...MAERZ, () => undefined)).toEqual(['RE-alt']);
  });

  it('ohne Eintrag ist keine Rechnung von davor, gleich wie alt', () => {
    const r = [rechnung({ id: 'alt', invoiceDate: '2020-12-15' })];
    expect(beruehrtVorDemWechsel(r, { zahlungen: [zahlung('alt', 1)], rechnungen: r }, undefined, 'soll', ...MAERZ, () => undefined)).toEqual([]);
  });
});
