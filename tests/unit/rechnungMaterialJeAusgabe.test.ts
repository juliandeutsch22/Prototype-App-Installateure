/**
 * M2 (16.11.2026): JEDE RECHNUNG DIESER FASSUNG HÄLT IHR MATERIAL JE AUSGABE.
 *
 * Die Datenschicht schickt `material_je_ausgabe` mit jedem Anlegen und die
 * Rüstlistenpositionen als eigene Belegart. Ohne das Kennzeichen deckte die
 * Datenbank die Rechnung weiter über ihr Leistungsende (Altregel) — der
 * Fehler, den M2 behebt, bliebe für jede neue Rechnung bestehen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: null }>>(
  async () => ({ data: { id: 'neu-id', invoice_number: 'RE-2026-1001' }, error: null }),
);
vi.mock('@/lib/db/pg/kern', async (orig) => ({
  ...(await orig<typeof import('@/lib/db/pg/kern')>()),
  derClient: () => ({ rpc }),
}));

import { rechnungAusstellen } from '@/lib/db/pg/invoices';
import type { Invoice } from '@/types';

const RECHNUNG = {
  projectNumber: '2026-070', customerName: 'Huber',
  invoiceDate: '2026-11-16', dueDate: '2026-11-30', totalNetto: 100, totalVat: 20, totalBrutto: 120,
  positions: [{ label: 'Arbeit', qty: 1, unit: 'h', unitPrice: 100, netto: 100 }],
  paymentStatus: 'Offen',
} as unknown as Omit<Invoice, 'id' | 'companyId' | 'createdAt' | 'invoiceNumber'>;
/*
  Seit N-G-1 der Weg der App (`rechnung_ausstellen`) — `createInvoice` mit
  frei gewählter Nummer gibt es nicht mehr. Kopf, Positionen und Belege baut
  dieselbe Stelle (`anlegeDaten`).
*/
const ausstellen = (inv: typeof RECHNUNG, zeitStand?: Record<string, number>) =>
  rechnungAusstellen('perl', inv, { praefix: 'RE' }, zeitStand);

beforeEach(() => rpc.mockClear());

describe('rechnung_ausstellen bekommt das Material je Ausgabe', () => {
  it('setzt das Kennzeichen und schickt Anforderungen und Rüstlistenpositionen als Belege', async () => {
    await ausstellen({ ...RECHNUNG, linkedOrders: ['o1'], linkedRuestPositionen: ['p1'] });
    expect(rpc.mock.calls[0][0]).toBe('rechnung_ausstellen');
    const args = rpc.mock.calls[0][1] as { p_kopf: Record<string, unknown>; p_belege: Record<string, string[]> };
    expect(args.p_kopf.material_je_ausgabe).toBe(true);
    expect(args.p_belege).toEqual({ material_order: ['o1'], ruest_position: ['p1'] });
  });

  it('Gleichbleiben: ohne Material auch keine Materialbelege — das Kennzeichen steht trotzdem', async () => {
    await ausstellen({ ...RECHNUNG, linkedEntries: ['z1'] });
    const args = rpc.mock.calls[0][1] as { p_kopf: Record<string, unknown>; p_belege: Record<string, string[]> };
    expect(args.p_belege).toEqual({ time_entry: ['z1'] });
    expect(args.p_kopf.material_je_ausgabe).toBe(true);
    expect(args.p_kopf).not.toHaveProperty('linked_ruest_positionen');
  });
});

/*
  DURCHSICHT 23.11.2026, G-5: der Stand der Zeitbuchungen reist im Kopf unter
  einem eigenen Schlüssel — nie in `p_belege`, dort liest die Datenbank jeden
  Schlüssel als Liste von Belegen (eine neue App auf einer alten Datenbank
  bräche sonst jedes Ausstellen mit Stunden ab).
*/
describe('der Stand der Zeitbuchungen (G-5)', () => {
  it('steht im Kopf als `zeitbuchungen_minuten`, nicht unter den Belegen', async () => {
    await ausstellen({ ...RECHNUNG, linkedEntries: ['z1'] }, { z1: 480 });
    const args = rpc.mock.calls[0][1] as { p_kopf: Record<string, unknown>; p_belege: Record<string, unknown> };
    expect(args.p_kopf.zeitbuchungen_minuten).toEqual({ z1: 480 });
    expect(args.p_belege).toEqual({ time_entry: ['z1'] });
  });

  it('bleibt gleich: ohne Stand (Ersatz, keine Stunden) kein Schlüssel', async () => {
    await ausstellen({ ...RECHNUNG, linkedEntries: ['z1'] });
    await ausstellen({ ...RECHNUNG }, {});
    for (const [, args] of rpc.mock.calls) {
      expect((args as { p_kopf: Record<string, unknown> }).p_kopf).not.toHaveProperty('zeitbuchungen_minuten');
    }
  });
});
