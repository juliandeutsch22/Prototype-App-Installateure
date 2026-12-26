// @vitest-environment jsdom
/**
 * RECHNUNG UND NACHDRUCK „p. A.“ (E-B9, § 11 Abs 1 Z 3 lit b UStG).
 *
 * Im Fenster steht, wohin der Brief geht; Name UND eigene Anschrift des
 * Leistungsempfängers müssen trotzdem auf die Rechnung. Gegenprobe: ohne
 * `zustellung` im Belegkopf stehen beide Zeilen nicht da.
 */
import { describe, it, expect } from 'vitest';
import { generateInvoicePdf } from '@/features/invoices/pdf';
import { druckAngaben } from '@/features/invoices/nachdruck';
import { zustellungFehler, zustellungHeute, zustellungKennung } from '@/features/invoices/empfaenger';
import type { Company, Customer, Invoice } from '@/types';

const firma = { id: 'perl', name: 'Perl Installationen GmbH', addressLine: 'Hauptstraße 12, 2700 Wiener Neustadt', iban: 'AT12', rates: { vatRate: 0.2 } } as Company;
const inv = {
  id: 'r1', companyId: 'perl', invoiceNumber: 'RE-2026-0042', projectNumber: 'B-1', customerId: 'v', customerName: 'Vermieter Maier',
  address: 'Gartengasse 4, 8200 Gleisdorf', leistungsort: 'Hauptstraße 12/Top 2, 1010 Wien',
  invoiceDate: '2026-12-20', dueDate: '2027-01-03', leistungVon: '2026-12-18', leistungBis: '2026-12-18',
  positions: [{ label: 'Arbeit', qty: 1, unit: 'h', unitPrice: 100, netto: 100 }],
  subtotalNetto: 100, totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2, paymentStatus: 'Offen',
} as Invoice;
const zugestellt = { ...inv, zustellungCustomerId: 'hv', zustellungName: 'Muster Hausverwaltung', zustellungAnschrift: 'Ring 1, 1010 Wien' };

const text = (r: Invoice) => generateInvoicePdf(druckAngaben(firma, r)).output();

describe('Die Rechnung mit Zustellung', () => {
  it('trägt Kunde, p. A., Zustellanschrift — und die eigene Anschrift des Leistungsempfängers', () => {
    const s = text(zugestellt);
    expect(s).toContain('p. A. Muster Hausverwaltung');
    expect(s).toContain('Ring 1');
    expect(s).toContain('Leistungsempfänger: Vermieter Maier, Gartengasse 4, 8200 Gleisdorf');
  });

  it('bleibt gleich: ohne Zustellung wie bisher', () => {
    const s = text(inv);
    expect(s).not.toContain('p. A.');
    expect(s).not.toContain('Leistungsempfänger');
    expect(s).toContain('Gartengasse 4');
  });
});

describe('Über wen eine Mahnung heute geht', () => {
  it('wie es heute beim Kunden steht — entfernt heißt: an ihn selbst', () => {
    expect(zustellungKennung(zugestellt, { zustellungAn: 'neu' })).toBe('neu');
    expect(zustellungKennung(zugestellt, { zustellungAn: null })).toBeUndefined();
    expect(zustellungHeute(zugestellt, { zustellungAn: null }, undefined)).toBeNull();
    // Ohne Kunden im Stamm zählt, was auf der Rechnung steht.
    expect(zustellungKennung(zugestellt, undefined)).toBe('hv');
    expect(zustellungKennung(inv, undefined)).toBeUndefined();
    expect(zustellungHeute(zugestellt, { zustellungAn: 'neu' }, { name: 'Neue HV', address: 'Platz 2, 8010 Graz' })).toEqual({ name: 'Neue HV', anschrift: 'Platz 2, 8010 Graz' });
    expect(zustellungHeute(zugestellt, undefined, undefined)).toEqual({ name: 'Muster Hausverwaltung', anschrift: 'Ring 1, 1010 Wien' });
    expect(zustellungHeute(inv, undefined, undefined)).toBeNull();
  });

  it('eine Zustellanschrift ohne PLZ hält die Rechnung auf', () => {
    const hv = { id: 'hv', name: 'Muster HV', plz: '1010', ort: 'Wien' } as Customer & { id: string };
    expect(zustellungFehler(hv)).toBeNull();
    expect(zustellungFehler({ ...hv, plz: '' })).toMatchObject({ kundeId: 'hv' });
    expect(zustellungFehler({ ...hv, adressePruefen: true })).toMatchObject({ kundeId: 'hv' });
  });
});
