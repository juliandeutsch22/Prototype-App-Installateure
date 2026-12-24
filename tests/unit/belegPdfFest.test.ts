// @vitest-environment jsdom
/**
 * G-17: Derselbe Beleg ergibt dieselbe Datei — auch morgen und auf einem
 * anderen Gerät.
 *
 * Im Versandprotokoll steht die Prüfsumme des PDFs, das PDF selbst nicht
 * (Datenschutz). Nachrechnen lässt sie sich nur, wenn ein erneuter Druck
 * Byte für Byte dasselbe ergibt. jsPDF schrieb bis hierher die Uhrzeit von
 * jetzt und eine Zufallskennung hinein. Uhr, Zeitzone und Zufall sind hier
 * deshalb ABSICHTLICH verschieden, anders als in `belegReferenz.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('jspdf-autotable', async (original) => {
  const m = (await original()) as Record<string, unknown> & { default: unknown };
  const d = m.default as { default?: unknown; autoTable?: unknown } | ((...a: unknown[]) => unknown);
  return { ...m, default: typeof d === 'function' ? d : (d.default ?? d.autoTable ?? m.autoTable) };
});

import { generateInvoicePdf } from '@/features/invoices/pdf';
import { druckAngaben } from '@/features/invoices/nachdruck';
import { buildStornoPdf } from '@/features/invoices/stornoPdf';
import { mahnungInhalt, mahnungPdfAusInhalt } from '@/features/invoices/mahnungPdf';
import { angebotPdfBlob } from '@/features/quotes/angebotPdf';
import type { Company, Invoice, Quote } from '@/types';

const firma = {
  id: 'perl', name: 'Perl Installationen GmbH', addressLine: 'Musterstraße 1', contactLine: '02622 12345',
  iban: 'AT611904300234573201', vatId: 'ATU12345678', rates: { vatRate: 0.2, mahnspesen: [0, 5, 15] },
} as unknown as Company;

const rechnung = {
  id: 'r1', companyId: 'perl', invoiceNumber: 'RE-2026-1001', projectNumber: 'B-2026-0147',
  customerName: 'Familie Huber', address: 'Hauptstraße 12', invoiceDate: '2026-09-02', dueDate: '2026-09-16',
  totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2, paymentStatus: 'Offen',
  positions: [{ label: 'Pauschale', qty: 1, unit: 'pausch', unitPrice: 100, netto: 100 }],
} as unknown as Invoice;

const angebot = {
  id: 'q1', companyId: 'perl', quoteNumber: 'AN-2026-1001', customerName: 'Familie Huber', address: 'Hauptstraße 12',
  quoteDate: '2026-08-20', validUntil: '2026-09-20', positions: rechnung.positions, status: 'Versendet',
  totalNetto: 100, totalVat: 20, totalBrutto: 120, subtotalNetto: 100, vatRate: 0.2,
} as unknown as Quote;

const lesen = (blob: Blob) => new Promise<string>((ok, nein) => {
  const l = new FileReader();
  l.onload = () => ok(Buffer.from(l.result as ArrayBuffer).toString('latin1'));
  l.onerror = () => nein(l.error);
  l.readAsArrayBuffer(blob);
});
const sha = (s: string) => createHash('sha256').update(s, 'latin1').digest('hex');

const storniert = {
  ...rechnung, paymentStatus: 'Storniert', stornoNummer: 'RE-2026-1002',
  cancelledAt: Date.parse('2026-09-20T09:00:00+02:00'), stornoAm: Date.parse('2026-09-20T23:30:00+02:00'),
} as Invoice;
const mahnung = mahnungInhalt({ company: firma, invoice: rechnung, stufe: 2, datum: '2026-10-01', frist: '2026-10-15' });

const BELEGE: Record<string, { tag: string; drucken: () => Promise<string> }> = {
  Rechnung: { tag: '20260902', drucken: () => lesen(generateInvoicePdf(druckAngaben(firma, rechnung)).output('blob')) },
  Stornorechnung: {
    tag: '20260920',
    drucken: async () => lesen(await buildStornoPdf({ company: firma, invoice: storniert, nummer: 'RE-2026-1002' })),
  },
  Mahnung: { tag: '20261001', drucken: async () => lesen(await mahnungPdfAusInhalt(firma, mahnung)) },
  Angebot: { tag: '20260820', drucken: async () => lesen(await angebotPdfBlob({ company: firma, quote: angebot })) },
};

const zone = process.env.TZ;
afterEach(() => {
  process.env.TZ = zone;
  vi.useRealTimers();
});

describe('Das PDF eines Belegs lässt sich Byte für Byte wieder erzeugen (G-17)', () => {
  for (const [name, { tag, drucken }] of Object.entries(BELEGE)) {
    it(`${name}: Monate später und in einer anderen Zeitzone dieselbe Datei`, async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-07T10:00:00+02:00'));
      const erste = await drucken();
      vi.setSystemTime(new Date('2027-03-01T23:59:00+01:00'));
      process.env.TZ = 'America/New_York';
      expect(new Date().getTimezoneOffset()).toBe(300);
      const zweite = await drucken();
      expect(sha(zweite)).toBe(sha(erste));
      // Das Datum ist das des Belegs, nicht irgendein festes.
      expect(erste).toContain(`/CreationDate (D:${tag}120000+00'00')`);
    });
  }

  it('Verschiedene Belege tragen verschiedene Kennungen — auch Rechnung und Storno zur selben Nummer', async () => {
    const kennung = (s: string) => /\/ID \[ <([0-9A-F]{32})>/.exec(s)![1];
    const alle = await Promise.all([
      ...Object.values(BELEGE).map((b) => b.drucken()),
      lesen(generateInvoicePdf(druckAngaben(firma, { ...rechnung, invoiceNumber: 'RE-2026-1003' })).output('blob')),
      lesen(generateInvoicePdf(druckAngaben({ ...firma, id: 'anderer' }, rechnung)).output('blob')),
      lesen(await buildStornoPdf({ company: firma, invoice: storniert, nummer: rechnung.invoiceNumber })),
    ]);
    expect(new Set(alle.map(kennung)).size).toBe(alle.length);
  });

  it('Ein Angebot ohne gültiges Datum lässt sich weiter drucken', async () => {
    // jsPDF wirft bei einem Datum, das es nicht kennt — das darf keinen Beleg kosten.
    for (const quoteDate of ['', '1899-13-40']) {
      const s = await lesen(await angebotPdfBlob({ company: firma, quote: { ...angebot, quoteDate } }));
      expect(s.startsWith('%PDF')).toBe(true);
    }
  });
});
