/**
 * Kassakonto im Zahlungsstapel (Durchsicht 23.11.2026, G-4; Kanzleirecherche
 * K-1 a) — gegen eine echte Datenbank.
 *
 * ZWEI DINGE, die nur die Datenbank zeigen kann: dass der Kontenrahmen die
 * Geldkonten für Bar, Karte und „Sonstiges“ annimmt, und dass ein bar
 * mitbezahlter Anteil an Mahnspesen und Zinsen seinen Geldweg behält. Die Art
 * dieses Eingangs ist „Mahnkosten“; ohne den Geldweg buchte der Stapel ihn auf
 * die Bank — eine Bankbewegung, die es nie gab.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { admin, betriebAnlegen, konto, mahnInhalt, type Konto } from './helfer';
import * as k from '@/lib/db/pg/konten';
import * as rechnungen from '@/lib/db/pg/invoices';
import * as zahlungen from '@/lib/db/pg/zahlungen';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { buildBmdZahlungenCsv } from '@/features/invoices/bmdExport';

const BETRIEB = 'kassakonto-a';
let buch: Konto;
let kunde = '';

/*
  ÜBER `rechnung_ausstellen`, den Weg der App: die Nummer zieht die
  Datenbank (Paket 3, N-G-1 nimmt eine frei gewählte nicht mehr an).
*/
async function rechnung(): Promise<string> {
  clientEinreichen(buch.client);
  return (await rechnungen.rechnungAusstellen(BETRIEB, {
    projectNumber: 'B-1', customerName: 'Familie Huber', ...{ customerId: kunde },
    address: 'Hauptstraße 1, 2700 Wiener Neustadt',
    invoiceDate: '2026-01-02', leistungVon: '2026-01-02', leistungBis: '2026-01-02', dueDate: '2026-01-16',
    subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen',
    positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
  }, { praefix: 'KA', datumAusdruecklich: true })).id;
}

/** Eine Mahnung mit 10 € Spesen und 3,16 € Zinsen. */
async function mahnen(id: string) {
  clientEinreichen(buch.client);
  await rechnungen.mahnungFesthalten(id, {
    datumAusdruecklich: true, stufe: 1, gemahntAm: '2026-02-01', frist: '2026-02-08', spesen: 10,
    inhalt: {
      ...mahnInhalt(1, '2026-02-01', '2026-02-08'),
      zeilen: [['Rechnungsbetrag', '1.200,00 €'], ['Mahnspesen', '10,00 €'], ['Verzugszinsen 4 % p. a., 24 Tage', '3,16 €']],
      offen: 1213.16, kosten: 10, zinsen: 3.16,
    } as never,
  });
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  buch = await konto(BETRIEB, 'Buchhaltung', 'kabuch');
  const { data, error } = await admin.from('customers')
    .insert({ company_id: BETRIEB, name: 'Familie Huber', kundenart: 'privat', strasse: 'Hauptstraße 1', plz: '2700', ort: 'Wiener Neustadt' })
    .select('id').single();
  expect(error).toBeNull();
  kunde = data!.id;
}, 120_000);

afterAll(() => clientEinreichen(null));
afterEach(async () => {
  await admin.from('buchungskonten').delete().eq('company_id', BETRIEB);
});

describe('Kontenrahmen: Geldkonten für Bar, Karte und „Sonstiges“', () => {
  it('nimmt Kassa, Verrechnung Karte und Verrechnung sonstige an — die Buchhaltung darf sie pflegen', async () => {
    clientEinreichen(buch.client);
    await k.kontoAnlegen(BETRIEB, { zweck: 'kassa', konto: '2700' });
    await k.kontoAnlegen(BETRIEB, { zweck: 'karte', konto: '2790' });
    await k.kontoAnlegen(BETRIEB, { zweck: 'zahlung_sonstige', konto: '2795' });
    expect((await k.buchungskonten(BETRIEB)).map((x) => x.zweck).sort()).toEqual(['karte', 'kassa', 'zahlung_sonstige']);
  });

  it('je Zweck nur eines, und ohne Steuersatz', async () => {
    clientEinreichen(buch.client);
    await k.kontoAnlegen(BETRIEB, { zweck: 'kassa', konto: '2700' });
    await expect(k.kontoAnlegen(BETRIEB, { zweck: 'kassa', konto: '2701' })).rejects.toThrow();
    await expect(k.kontoAnlegen(BETRIEB, { zweck: 'karte', ustSatz: 0.2, konto: '2790' })).rejects.toThrow();
  });

  it('Gleichbleiben: ein erfundener Zweck bleibt abgewiesen', async () => {
    const { error } = await admin.from('buchungskonten')
      .insert({ company_id: BETRIEB, zweck: 'kasse', konto: '2700' });
    expect(error).not.toBeNull();
  });
});

describe('Der Geldweg bar mitbezahlter Mahnkosten', () => {
  it('ein Eingang „Bar“ samt Mahnkosten: der Mahnkosten-Anteil trägt den Geldweg „Bar“, der Eingang selbst keinen', async () => {
    const id = await rechnung();
    await mahnen(id);
    clientEinreichen(buch.client);
    await zahlungen.createZahlungAufgeteilt(
      BETRIEB, { invoiceId: id, datum: '2026-02-05', betrag: 1200, art: 'Bar' }, { mahnkosten: 13.16 },
    );
    const { data } = await admin.from('zahlungseingaenge').select('art, geldweg, betrag').eq('invoice_id', id).order('art');
    expect(data).toEqual([
      { art: 'Bar', geldweg: null, betrag: 1200 },
      { art: 'Mahnkosten', geldweg: 'Bar', betrag: 13.16 },
    ]);
  });

  it('von der Datenbank bis zum Stapel: beide Zeilen gehen auf die Kassa, keine auf die Bank', async () => {
    const id = await rechnung();
    await mahnen(id);
    clientEinreichen(buch.client);
    await zahlungen.createZahlungAufgeteilt(
      BETRIEB, { invoiceId: id, datum: '2026-02-06', betrag: 1200, art: 'Bar' }, { mahnkosten: 13.16 },
    );
    const gelesen = await zahlungen.listZahlungen(BETRIEB, id);
    const [r] = await rechnungen.listInvoicesByIds(BETRIEB, [id]);
    const e = buildBmdZahlungenCsv(gelesen, [r], [
      { zweck: 'debitoren', konto: '2000' }, { zweck: 'bank', konto: '2800' },
      { zweck: 'kassa', konto: '2700' }, { zweck: 'mahnkosten', konto: '4880' },
    ], '2026-02-01', '2026-02-28');
    expect(e.fehlend).toEqual([]);
    // Beide am selben Tag — die Reihenfolge innerhalb des Tages legt die Datenbank nicht fest.
    expect(e.zeilen.map((z) => [z.soll, z.haben, z.betrag]).sort((a, b) => Number(b[2]) - Number(a[2]))).toEqual([
      ['2700', '2000', 1200],
      ['2700', '4880', 13.16],
    ]);
  });

  it('Gleichbleiben: Mahnkosten ohne Geldweg (wie bisher und aus dem Kontoauszug) sind erlaubt', async () => {
    const id = await rechnung();
    await mahnen(id);
    clientEinreichen(buch.client);
    await expect(zahlungen.createZahlung(BETRIEB, { invoiceId: id, datum: '2026-02-05', betrag: 13.16, art: 'Mahnkosten' }))
      .resolves.toBeTruthy();
  });

  it('weist einen Geldweg an einem Eingang ab, der keine Mahnkosten ist — dort ist die Art der Geldweg', async () => {
    const id = await rechnung();
    clientEinreichen(buch.client);
    await expect(zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-02-05', betrag: 100, art: 'Überweisung', geldweg: 'Bar',
    })).rejects.toThrow();
  });

  it('weist einen Geldweg ab, den es nicht gibt', async () => {
    const id = await rechnung();
    await mahnen(id);
    clientEinreichen(buch.client);
    await expect(zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-02-05', betrag: 13.16, art: 'Mahnkosten', geldweg: 'Skonto' as never,
    })).rejects.toThrow();
  });
});
