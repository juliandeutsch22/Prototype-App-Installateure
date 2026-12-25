/**
 * Das Gedächtnis der Exporte und die Anzahlung, die mit der Zahlung bucht
 * (Durchsicht 23.11.2026, G-9 und K-1 c).
 *
 * Gegenprobe: ohne `schonUebergeben` steht die Gegenbuchung im zweiten
 * Zeitraum noch einmal; ohne `buchtMitZahlung` bucht die Anzahlungsrechnung
 * Debitoren an Anzahlungen mit Steuer, und ihre Zahlung Bank an Debitoren.
 */
import { describe, it, expect } from 'vitest';
import { buildBmdCsv, buildBmdZahlungenCsv, type AbgezogeneVon, type Buchungskonto } from '@/features/invoices/bmdExport';
import { buildInvoiceCsv } from '@/features/invoices/buchhaltungExport';
import {
  buildNachtraegeCsv, DATEI_NAME, dateiName, nachtraegeZu, stornoOhneBeleg, stornoSchonUebergeben, uebergabenIm,
} from '@/features/invoices/exportUebergabe';
import type { ExportNachtrag, ExportUebergabe, Invoice, Vorrechnung } from '@/types';

const KONTEN: Buchungskonto[] = [
  { zweck: 'debitoren', konto: '2000' },
  { zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
  { zweck: 'reverse_charge', konto: '4005', steuercode: 'M00' },
  { zweck: 'anzahlung', ustSatz: 0.2, konto: '3500', steuercode: 'M20' },
  { zweck: 'anzahlung', ustSatz: 0.1, konto: '3501', steuercode: 'M10' },
  { zweck: 'anzahlung_rc', konto: '3505', steuercode: 'M19' },
  { zweck: 'bank', konto: '2800' },
  { zweck: 'kassa', konto: '2700' },
];
const rechnung = (p: Partial<Invoice> = {}): Invoice => ({
  id: 'i1', companyId: 'perl', invoiceNumber: 'RE-2027-1001', projectNumber: 'B-200', customerName: 'Familie Huber',
  invoiceDate: '2027-02-10', dueDate: '2027-02-24', totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2,
  paymentStatus: 'Offen', ...p,
}) as Invoice;
const uebergabe = (p: Partial<ExportUebergabe> = {}): ExportUebergabe => ({
  id: 'u1', companyId: 'perl', art: 'buchungen', von: '2026-09-01', bis: '2026-09-30', stornoOhneBeleg: [],
  uebergebenAm: Date.UTC(2026, 9, 3, 8), ...p,
});
const seiten = (e: { zeilen: { soll: string; haben: string; betrag: number; steuercode: string }[] }) =>
  e.zeilen.map((z) => [z.soll, z.haben, z.betrag, z.steuercode]);

describe('Ein Storno in zwei Zeiträumen (G-9)', () => {
  // Storniert am 30.09. ohne Stornorechnung; die kam am 05.10.
  const vorher = rechnung({
    id: 's1', invoiceNumber: 'RE-2026-1044', invoiceDate: '2026-09-12', paymentStatus: 'Storniert',
    cancelledAt: Date.UTC(2026, 8, 30, 9), cancellationNote: 'Falscher Kunde',
  });
  const nachher = { ...vorher, stornoNummer: 'RE-2026-1060', stornoAm: Date.UTC(2026, 9, 5, 9) } as Invoice;
  const vermerke = [
    uebergabe({ stornoOhneBeleg: ['s1'] }), uebergabe({ id: 'u2', art: 'ausgangsbuch', stornoOhneBeleg: ['s1'] }),
  ];
  const bmd = (i: Invoice, von: string, bis: string, u: ExportUebergabe[] = []) =>
    buildBmdCsv([i], KONTEN, von, bis, undefined, undefined, stornoSchonUebergeben(u, 'buchungen'));
  const buch = (i: Invoice, von: string, bis: string, u: ExportUebergabe[] = []) =>
    buildInvoiceCsv([i], [], von, bis, [], undefined, stornoSchonUebergeben(u, 'ausgangsbuch'));

  it('was der Vermerk festhält: nur Gegenbuchungen ohne Stornorechnung in diesem Zeitraum', () => {
    expect(stornoOhneBeleg([vorher], '2026-09-01', '2026-09-30')).toEqual(['s1']);
    expect(stornoOhneBeleg([nachher], '2026-10-01', '2026-10-31')).toEqual([]);
    expect(stornoOhneBeleg([vorher], '2026-10-01', '2026-10-31')).toEqual([]);
  });

  it('im Oktober nur ein Hinweis — in Stapel und Ausgangsbuch', () => {
    const stapel = bmd(nachher, '2026-10-01', '2026-10-31', vermerke);
    expect(stapel.zeilen).toEqual([]);
    const o = buch(nachher, '2026-10-01', '2026-10-31', vermerke);
    expect(o.gegenbuchungen).toBe(0);
    expect(o.summeBrutto).toBe(0);
    expect(o.stornoSchonUebergeben).toEqual(['RE-2026-1060 zu RE-2026-1044']);
  });

  it('der übergebene September sieht beim zweiten Mal genauso aus', () => {
    expect(bmd(nachher, '2026-09-01', '2026-09-30', vermerke).csv).toBe(bmd(vorher, '2026-09-01', '2026-09-30').csv);
    const zweites = buch(nachher, '2026-09-01', '2026-09-30', vermerke);
    expect(zweites.csv).toBe(buch(vorher, '2026-09-01', '2026-09-30').csv);
    expect(zweites.stornoSchonUebergeben).toEqual([]);
  });

  it('die Nummer der Stornorechnung fehlt trotzdem nicht im Kreis', () => {
    const oktober = [nachher, rechnung({ id: 'a', invoiceNumber: 'RE-2026-1059', invoiceDate: '2026-10-02' }),
      rechnung({ id: 'b', invoiceNumber: 'RE-2026-1061', invoiceDate: '2026-10-06' })];
    expect(buildInvoiceCsv(oktober, [], '2026-10-01', '2026-10-31', [], undefined, new Set(['s1'])).luecken).toEqual([]);
  });

  it('nur die Datei, die übergeben ist: der Vermerk am Ausgangsbuch nimmt dem Stapel nichts', () => {
    expect(bmd(nachher, '2026-10-01', '2026-10-31', [vermerke[1]]).zeilen).toHaveLength(1);
  });

  it('bleibt gleich: ohne Vermerk bucht der Export wie bisher am Tag der Stornorechnung', () => {
    const o = bmd(nachher, '2026-10-01', '2026-10-31');
    expect(seiten(o)).toEqual([['4000', '2000', 1200, 'M20']]);
    expect(o.csv).toBe(buildBmdCsv([nachher], KONTEN, '2026-10-01', '2026-10-31').csv);
    expect(buch(nachher, '2026-10-01', '2026-10-31').gegenbuchungen).toBe(1);
  });
});

describe('Nachträge zu übergebenen Zeiträumen (G-9)', () => {
  const stapel = uebergabe({ art: 'zahlungen' });
  const nachtrag = (p: Partial<ExportNachtrag> = {}): ExportNachtrag => ({
    id: 'n1', companyId: 'perl', invoiceId: 'r1', vorgang: 'geloescht', alt: { datum: '2026-09-12', betrag: 300, art: 'Überweisung' },
    grund: 'Doppelt erfasst', erfasstAm: Date.UTC(2026, 9, 20, 9), erfasstVonName: 'Bettina Buch', ...p,
  });

  it('ein offener steht im nächsten Export, ein mitgegangener nur noch bei seiner Übergabe', () => {
    const oktober = uebergabe({ id: 'u3', art: 'zahlungen', von: '2026-10-01', bis: '2026-10-31', uebergebenAm: Date.UTC(2026, 10, 3) });
    expect(nachtraegeZu([nachtrag()], [stapel], '2026-10-01', '2026-10-31')).toHaveLength(1);
    const mit = [nachtrag({ uebergabeId: 'u3' })];
    expect(nachtraegeZu(mit, [stapel, oktober], '2026-10-01', '2026-10-31')).toHaveLength(1);
    expect(nachtraegeZu(mit, [stapel, oktober], '2026-11-01', '2026-11-30')).toEqual([]);
  });

  it('nimmt der Betrieb die Übergabe zurück oder übergibt neu, ist er kein Nachtrag mehr', () => {
    expect(nachtraegeZu([nachtrag()], [], '2026-10-01', '2026-10-31')).toEqual([]);
    const neu = uebergabe({ art: 'zahlungen', uebergebenAm: Date.UTC(2026, 9, 21) });
    expect(nachtraegeZu([nachtrag()], [neu], '2026-10-01', '2026-10-31')).toEqual([]);
  });

  it('die Liste nennt Rechnung, beide Stände, Grund und Person', () => {
    const csv = buildNachtraegeCsv([
      nachtrag(), nachtrag({ vorgang: 'erfasst', alt: null, neu: { datum: '2026-09-28', betrag: -50, art: 'Bar' }, grund: null }),
    ], () => 'RE-2026-1040').split('\r\n');
    expect(csv[1]).toBe('RE-2026-1040;gelöscht;12.09.2026;Überweisung;300,00;;;;Doppelt erfasst;20.10.2026;Bettina Buch');
    expect(csv[2]).toBe('RE-2026-1040;nachträglich erfasst;;;;28.09.2026;Bar;-50,00;;20.10.2026;Bettina Buch');
  });

  it('Vermerke gehören zu jedem Zeitraum, den sie berühren', () => {
    expect(uebergabenIm([stapel], '2026-07-01', '2026-09-30')).toHaveLength(1);
    expect(uebergabenIm([stapel], '2026-10-01', '2026-10-31')).toEqual([]);
  });
});

describe('Die Anzahlung bucht mit der Zahlung (K-1 c)', () => {
  const VON = '2027-02-01';
  const BIS = '2027-02-28';
  const anzahlung = rechnung({ id: 'a1', invoiceNumber: 'RE-2027-1001', art: 'anzahlung' });
  const rechnungen = (konten = KONTEN, ...r: Invoice[]) => buildBmdCsv(r, konten, VON, BIS);
  const zahlen = (r: Invoice[], z: Parameters<typeof buildBmdZahlungenCsv>[0], konten = KONTEN) =>
    buildBmdZahlungenCsv(z, r, konten, VON, BIS);

  it('unbezahlt: keine Zeile, kein Konto verlangt — aber genannt', () => {
    const e = rechnungen([], anzahlung);
    expect(e.zeilen).toEqual([]);
    expect(e.fehlend).toEqual([]);
    expect(e.anzahlungenOhneBuchung).toEqual(['RE-2027-1001']);
  });

  it('auch der Storno bucht nichts; im Ausgangsbuch steht beides weiter', () => {
    const storniert = { ...anzahlung, paymentStatus: 'Storniert', cancelledAt: Date.UTC(2027, 1, 20, 9) } as Invoice;
    expect(rechnungen(KONTEN, storniert).zeilen).toEqual([]);
    const buch = buildInvoiceCsv([storniert], [], VON, BIS);
    expect([buch.anzahl, buch.gegenbuchungen]).toEqual([1, 1]);
  });

  it('die Zahlung: Geldkonto nach Art an Anzahlungen, mit Steuercode; die Rückzahlung umgekehrt', () => {
    expect(seiten(zahlen([anzahlung], [
      { invoiceId: 'a1', datum: '2027-02-15', betrag: 1000, art: 'Überweisung' },
      { invoiceId: 'a1', datum: '2027-02-16', betrag: 200, art: 'Bar' },
      { invoiceId: 'a1', datum: '2027-02-17', betrag: -100, art: 'Überweisung' },
    ]))).toEqual([['2800', '3500', 1000, 'M20'], ['2700', '3500', 200, 'M20'], ['3500', '2800', 100, 'M20']]);
  });

  it('Übergang der Steuerschuld: ihr eigenes Konto; fehlt es, entsteht keine Datei', () => {
    const rc = { ...anzahlung, reverseCharge: true, vatRate: 0 } as Invoice;
    const z = [{ invoiceId: 'a1', datum: '2027-02-15', betrag: 1000, art: 'Überweisung' as const }];
    expect(seiten(zahlen([rc], z))).toEqual([['2800', '3505', 1000, 'M19']]);
    const ohne = zahlen([rc], z, KONTEN.filter((k) => k.zweck !== 'anzahlung_rc'));
    expect(ohne.csv).toBe('');
    expect(ohne.fehlend[0]).toMatch(/Anzahlungen auf Bauleistungen/);
  });

  describe('Umbuchung eines Guthabens', () => {
    const schluss = rechnung({ id: 'n1', invoiceNumber: 'RE-2027-1005' });
    const umbuchen = (ziel: Invoice, quelle: Invoice = anzahlung) => seiten(zahlen([quelle, ziel], [
      { invoiceId: quelle.id, datum: '2027-02-20', betrag: -1200, art: 'Umbuchung', umbuchung: 'x' },
      { invoiceId: ziel.id, datum: '2027-02-20', betrag: 1200, art: 'Umbuchung', umbuchung: 'x' },
    ]));

    it('von der Anzahlung auf eine Rechnung nimmt ihre Steuer zurück', () => {
      expect(umbuchen(schluss)).toEqual([['3500', '2000', 1200, 'M20']]);
    });
    it('auf eine andere Anzahlung: gleiche Steuer eine Zeile, verschiedene zwei', () => {
      const andere = { ...anzahlung, id: 'a2', invoiceNumber: 'RE-2027-1002' } as Invoice;
      expect(umbuchen(andere)).toEqual([['3500', '3500', 1200, '']]);
      expect(umbuchen({ ...andere, vatRate: 0.1 } as Invoice)).toEqual([['3500', '2000', 1200, 'M20'], ['2000', '3501', 1200, 'M10']]);
    });
  });

  describe('Schlussrechnung', () => {
    const v = { invoiceId: 'a1', invoiceNumber: 'RE-2027-1001', invoiceDate: '2027-01-10', netto: 1000, vat: 200, brutto: 1200 } as Vorrechnung;
    const schluss = rechnung({ id: 's', invoiceNumber: 'RE-2027-1010', art: 'schluss', totalBrutto: 600, vorrechnungen: [v] });
    const mit = (bezahltBetrag: number): AbgezogeneVon => () =>
      ({ art: 'anzahlung', vatRate: 0.2, invoiceDate: '2027-01-10', totalBrutto: 1200, bezahltBetrag });

    it('die Umbuchung in den Erlös bleibt, wie sie war', () => {
      const neu = buildBmdCsv([schluss], KONTEN, VON, BIS, undefined, mit(1200));
      const alt = buildBmdCsv([schluss], KONTEN, VON, BIS, undefined, () => ({ art: 'anzahlung', vatRate: 0.2, invoiceDate: '2026-12-10' }));
      expect(seiten(neu)).toEqual([['2000', '4000', 600, 'M20'], ['3500', '4000', 1000, '']]);
      expect(neu.csv).toBe(alt.csv);
      expect(neu.verrechnetUnbezahlt).toEqual([]);
    });
    it('ist die verrechnete Anzahlung nicht ganz bezahlt, wird sie genannt', () => {
      expect(buildBmdCsv([schluss], KONTEN, VON, BIS, undefined, mit(700)).verrechnetUnbezahlt).toEqual(['RE-2027-1001']);
    });
  });

  it('bleibt gleich: eine Anzahlungsrechnung vom 31.12.2026 bucht wie bisher, auch wenn 2027 gezahlt wird', () => {
    const alte = rechnung({ id: 'a0', invoiceNumber: 'RE-2026-1099', art: 'anzahlung', invoiceDate: '2026-12-31' });
    const e = buildBmdCsv([alte], KONTEN, '2026-12-01', '2026-12-31');
    expect(seiten(e)).toEqual([['2000', '3500', 1200, 'M20']]);
    expect(e.anzahlungenOhneBuchung).toEqual([]);
    expect(seiten(zahlen([alte], [{ invoiceId: 'a0', datum: '2027-02-15', betrag: 1200, art: 'Überweisung' }])))
      .toEqual([['2800', '2000', 1200, '']]);
  });
});

// G-13: bei der Einnahmen-Ausgaben-Rechnung gehen dieselben Zahlungen als Einnahmen hinaus.
describe('Name der Datei je Art der Buchhaltung', () => {
  it('Zahlungen heißen dann „Einnahmen nach Zahlungstag“, sonst bleibt jeder Name', () => {
    const stufen = [{ ab: 2027, art: 'einnahmen' as const }];
    expect(dateiName('zahlungen', stufen, '2027-01-01', '2027-01-31')).toBe('Einnahmen nach Zahlungstag');
    expect(dateiName('zahlungen', stufen, '2026-12-01', '2026-12-31')).toBe(DATEI_NAME.zahlungen);
    expect(dateiName('zahlungen', undefined, '2027-01-01', '2027-01-31')).toBe(DATEI_NAME.zahlungen);
    expect(dateiName('ausgangsbuch', stufen, '2027-01-01', '2027-01-31')).toBe(DATEI_NAME.ausgangsbuch);
  });
});
