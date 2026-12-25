// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { ZipSchreiber } from '@/lib/zip';

// Wie in `rechnungEmpfaenger`: unter Node ist der Default von `jspdf-autotable` keine Funktion.
vi.mock('jspdf-autotable', () => ({
  default: (doc: { lastAutoTable?: { finalY: number } }, opts: { startY?: number }) => {
    doc.lastAutoTable = { finalY: (opts.startY ?? 60) + 40 };
  },
}));

import { ersterBelegTag, belegArchiv, mahnungenCsv, SCHEIN_BLOCK } from '@/features/invoices/belegArchiv';
import { druckAngaben } from '@/features/invoices/nachdruck';
import type { GemahnteRechnung } from '@/lib/db/invoices';
import type { Company, Invoice, Mahnung, MahnungInhalt, Quote, WorkSheet } from '@/types';

/**
 * Das Belegarchiv (Stand-Datei 11.1, Punkt 6): Rechnungen und
 * Stornorechnungen des Zeitraums als PDF, das Rechnungsausgangsbuch als CSV,
 * und was fehlt, steht in „Hinweise.txt“.
 */

const firma = { id: 'perl', name: 'Perl Installationen GmbH' } as Company;

const rechnung = (p: Partial<Invoice>): Invoice => ({
  companyId: 'perl',
  invoiceNumber: 'RE-2026-0001',
  projectNumber: 'B-1',
  customerName: 'Hausverwaltung Nord',
  address: 'Ringstraße 1, 1010 Wien',
  invoiceDate: '2026-03-02',
  dueDate: '2026-03-16',
  totalNetto: 600,
  totalVat: 120,
  totalBrutto: 720,
  vatRate: 0.2,
  paymentStatus: 'Offen',
  positions: [{ label: 'Facharbeit', qty: 8, unit: 'h', unitPrice: 75, netto: 600 }],
  ...p,
}) as Invoice;

/** Liest Namen und Inhalt aller Dateien — wie ein Entpackprogramm, vom Verzeichnis aus. */
async function entpacken(blob: Blob): Promise<Map<string, Uint8Array>> {
  const puffer = await new Promise<ArrayBuffer>((fertig) => {
    const leser = new FileReader();
    leser.onload = () => fertig(leser.result as ArrayBuffer);
    leser.readAsArrayBuffer(blob);
  });
  const v = new DataView(puffer);
  const ende = puffer.byteLength - 22;
  let p = v.getUint32(ende + 16, true);
  const dateien = new Map<string, Uint8Array>();
  for (let i = 0; i < v.getUint16(ende + 10, true); i++) {
    const groesse = v.getUint32(p + 24, true);
    const n = v.getUint16(p + 28, true);
    const versatz = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(puffer, p + 46, n));
    const start = versatz + 30 + v.getUint16(versatz + 26, true) + v.getUint16(versatz + 28, true);
    dateien.set(name, new Uint8Array(puffer.slice(start, start + groesse)));
    p += 46 + n;
  }
  return dateien;
}

const text = (b?: Uint8Array) => new TextDecoder('latin1').decode(b);

const MAERZ = Date.parse('2026-03-20T10:00:00+01:00');
const BESTAND: Invoice[] = [
  rechnung({}),
  rechnung({ invoiceNumber: 'RE-2026-0002', positions: [] }),
  rechnung({
    invoiceNumber: 'RE-2026-0003', paymentStatus: 'Storniert', cancelledAt: MAERZ,
    stornoNummer: 'RE-2026-0005', stornoAm: MAERZ,
  }),
  rechnung({ invoiceNumber: 'RE-2026-0004', paymentStatus: 'Storniert', cancelledAt: MAERZ }),
  // Ausserhalb des Zeitraums — gehört nicht hinein.
  rechnung({ invoiceNumber: 'RE-2025-0099', invoiceDate: '2025-12-30', dueDate: '2026-01-13' }),
];

describe('Belegarchiv', () => {
  it('enthält jede Rechnung und Stornorechnung des Zeitraums als PDF, dazu das Journal', async () => {
    const stand: Array<[number, number]> = [];
    const e = await belegArchiv({
      company: firma, rechnungen: BESTAND, kunden: [], von: '2026-01-01', bis: '2026-12-31',
      fortschritt: (f, g) => stand.push([f, g]),
    });
    const d = await entpacken(e.blob);
    expect([...d.keys()].sort()).toEqual([
      'Hinweise.txt',
      'Rechnungen/RE-2026-0001.pdf',
      'Rechnungen/RE-2026-0003.pdf',
      'Rechnungen/RE-2026-0004.pdf',
      'Rechnungsausgangsbuch_2026-01-01_bis_2026-12-31.csv',
      'Stornorechnungen/Stornorechnung_RE-2026-0005.pdf',
    ]);
    expect(e).toMatchObject({ rechnungen: 3, stornos: 1 });
    expect(text(d.get('Rechnungen/RE-2026-0001.pdf')).startsWith('%PDF')).toBe(true);
    expect(text(d.get('Rechnungen/RE-2026-0001.pdf'))).toContain('RE-2026-0001');
    expect(text(d.get('Stornorechnungen/Stornorechnung_RE-2026-0005.pdf'))).toContain('RE-2026-0005');
    const csv = new TextDecoder().decode(d.get('Rechnungsausgangsbuch_2026-01-01_bis_2026-12-31.csv'));
    expect(csv).toContain('RE-2026-0002');
    expect(csv).not.toContain('RE-2025-0099');
    // Vier Rechnungen im Zeitraum, zwei storniert: sechs Schritte, der letzte ist „6 von 6“.
    expect(stand[stand.length - 1]).toEqual([6, 6]);
  });

  it('nennt, was fehlt — und erzeugt keine Stornorechnung, die nie ausgestellt wurde', async () => {
    const e = await belegArchiv({ company: firma, rechnungen: BESTAND, kunden: [], von: '2026-01-01', bis: '2026-12-31' });
    expect(e.hinweise).toEqual([
      expect.stringMatching(/^RE-2026-0002: keine Positionen gespeichert/),
      expect.stringMatching(/^RE-2026-0004: storniert, aber keine Stornorechnung ausgestellt/),
    ]);
    const hinweise = new TextDecoder().decode((await entpacken(e.blob)).get('Hinweise.txt'));
    expect(hinweise).toContain('Zeitraum: 01.01.2026 bis 31.12.2026');
    expect(hinweise).toContain('Rechnungen als PDF: 3');
    expect(hinweise).toContain('- RE-2026-0004: storniert');
  });

  /*
    DURCHSICHT 09.11.2026: Seit dem 24.10.2026 trägt jeder Beleg den
    Firmenstand vom Tag seiner Ausstellung. Der Satz, Briefkopf und
    Bankverbindung stammten „aus den heutigen Betriebsdaten“, stimmte nur
    noch für ältere Mahnungen.
  */
  it('sagt, dass Briefkopf und Bankverbindung den Stand der Ausstellung tragen', async () => {
    const e = await belegArchiv({ company: firma, rechnungen: BESTAND, kunden: [], von: '2026-01-01', bis: '2026-12-31' });
    const hinweise = new TextDecoder().decode((await entpacken(e.blob)).get('Hinweise.txt'));
    expect(hinweise).toContain('Briefkopf und Bankverbindung tragen den Stand vom Tag ihrer Ausstellung');
    expect(hinweise).toContain('(bei Mahnungen vor dem 24.10.2026 die heutigen Betriebsdaten).');
    expect(hinweise).not.toContain('Briefkopf und Bankverbindung stammen aus den heutigen Betriebsdaten.');
  });

  /*
    RUNDE 3, M7: EINE QUELLE FÜR DAS BELEGDATUM (`stornoBelegTag`). Bis hier
    stand die Stornorechnung im Archiv und im Journal im Jahr des Stornos, auf
    dem Beleg und in der Liste mit dem Tag ihrer Ausstellung. Jetzt trägt sie
    überall den Tag der Ausstellung; ohne ausgestellte Stornorechnung zählt der
    Tag des Stornos. Welches Datum gilt, klärt die Steuerberatung.
  */
  it('die Stornorechnung steht im Jahr ihres Belegdatums, die Rechnung in ihrem', async () => {
    const alt = rechnung({
      invoiceNumber: 'RE-2025-0050', invoiceDate: '2025-11-03', dueDate: '2025-11-17',
      // Storniert im März 2026, die Stornorechnung erst im Jänner 2027 ausgestellt.
      paymentStatus: 'Storniert', cancelledAt: MAERZ, stornoNummer: 'RE-2026-0010',
      stornoAm: Date.parse('2027-01-10T10:00:00+01:00'),
    });
    const jahr = async (j: string) => [...(await entpacken((await belegArchiv({
      company: firma, rechnungen: [alt], kunden: [], von: `${j}-01-01`, bis: `${j}-12-31`,
    })).blob)).keys()].filter((n) => n.endsWith('.pdf'));
    expect(await jahr('2027')).toEqual(['Stornorechnungen/Stornorechnung_RE-2026-0010.pdf']);
    expect(await jahr('2025')).toEqual(['Rechnungen/RE-2025-0050.pdf']);
    expect(await jahr('2026')).toEqual([]);
  });

  it('G11: der erste Beleg — Rechnungsdatum oder Belegdatum einer Stornorechnung', () => {
    const a = rechnung({ invoiceNumber: 'RE-2026-0060', invoiceDate: '2026-04-01' });
    const b = rechnung({ invoiceNumber: 'RE-2026-0061', invoiceDate: '2026-02-15' });
    expect(ersterBelegTag([a, b], '2026-10-06')).toBe('2026-02-15');
    expect(ersterBelegTag([], '2026-10-06')).toBe('2026-10-06');
  });

  it('meldet Lücken im Nummernkreis zuerst', async () => {
    const e = await belegArchiv({
      company: firma, kunden: [], von: '2026-01-01', bis: '2026-12-31',
      rechnungen: [rechnung({}), rechnung({ invoiceNumber: 'RE-2026-0003' })],
    });
    expect(e.hinweise[0]).toMatch(/Fehlende Nummern im Nummernkreis: RE-2026-0002/);
  });

  it('Gegenprobe: ein Jahr ohne Belege ergibt ein Archiv nur mit Journal und Hinweisen', async () => {
    const e = await belegArchiv({ company: firma, rechnungen: BESTAND, kunden: [], von: '2024-01-01', bis: '2024-12-31' });
    expect([...(await entpacken(e.blob)).keys()].sort()).toEqual([
      'Hinweise.txt', 'Rechnungsausgangsbuch_2024-01-01_bis_2024-12-31.csv',
    ]);
    expect(e.hinweise).toEqual([]);
  });
});

const angebot = (p: Partial<Quote>): Quote => ({
  id: 'q1', companyId: 'perl', quoteNumber: 'AN-2026-0007', customerName: 'Gemeinde Neudorf',
  quoteDate: '2026-04-01', validUntil: '2026-05-01', status: 'Versendet',
  positions: [{ label: 'Facharbeiterstunden', qty: 2, unit: 'h', unitPrice: 78, netto: 156 }],
  subtotalNetto: 156, totalNetto: 156, totalVat: 31.2, totalBrutto: 187.2, vatRate: 0.2, kalkulierteStunden: 2,
  ...p,
});

const schein = (id: string, p: Partial<WorkSheet> = {}): WorkSheet => ({
  id, companyId: 'perl', projectNumber: 'B-2026-0147', customerName: 'Hausverwaltung Nord',
  address: 'Ringstraße 1, 1010 Wien', datum: '2026-05-04', status: 'Unterschrieben', abrechnung: 'Regie',
  zeiten: [{ datum: '2026-05-04', mitarbeiter: 'Max Mustermann', minuten: 240 }], material: [],
  erstelltVonUid: 'u1', erstelltVonName: 'Max Mustermann',
  ...p,
} as unknown as WorkSheet);

describe('Belegarchiv: Angebote, Handwerksscheine, Mahnungen (seit 10.10.2026)', () => {
  const JAHR = { von: '2026-01-01', bis: '2026-12-31' };

  it('Angebote als PDF — Entwürfe nicht, und das steht in den Hinweisen', async () => {
    const e = await belegArchiv({
      company: firma, rechnungen: [], kunden: [], ...JAHR,
      angebote: [
        angebot({}),
        angebot({ id: 'q2', quoteNumber: 'AN-2026-0008', status: 'Angenommen' }),
        angebot({ id: 'q3', quoteNumber: 'AN-2026-0009', status: 'Entwurf' }),
        angebot({ id: 'q4', quoteNumber: 'AN-2025-0100', quoteDate: '2025-12-30' }),
      ],
    });
    const d = await entpacken(e.blob);
    expect([...d.keys()].filter((n) => n.startsWith('Angebote/')).sort()).toEqual([
      'Angebote/Angebot_AN-2026-0007.pdf', 'Angebote/Angebot_AN-2026-0008.pdf',
    ]);
    expect(text(d.get('Angebote/Angebot_AN-2026-0007.pdf'))).toContain('AN-2026-0007');
    expect(e.angebote).toBe(2);
    expect(e.hinweise).toContainEqual('1 Angebot ist ein Entwurf und nie hinausgegangen — nicht im Archiv.');
  });

  it('Handwerksscheine als PDF, die ganzen Scheine in Blöcken geholt', async () => {
    const koepfe = Array.from({ length: SCHEIN_BLOCK + 3 }, (_, i) => schein(`s${String(i).padStart(3, '0')}-abcdef`));
    const geholt: string[][] = [];
    const e = await belegArchiv({
      company: firma, rechnungen: [], kunden: [], ...JAHR,
      scheine: [
        ...koepfe,
        schein('entwurf-1', { status: 'Entwurf' }),
        schein('alt-00001', { datum: '2025-12-30' }),
      ],
      scheineVoll: async (ids) => {
        geholt.push(ids);
        return koepfe.filter((k) => ids.includes(k.id));
      },
    });
    expect(geholt.map((b) => b.length)).toEqual([SCHEIN_BLOCK, 3]);
    const namen = [...(await entpacken(e.blob)).keys()].filter((n) => n.startsWith('Handwerksscheine/'));
    expect(namen).toHaveLength(SCHEIN_BLOCK + 3);
    expect(namen).toContain('Handwerksscheine/B-2026-0147_2026-05-04_s000-abc.pdf');
    expect(e.scheine).toBe(SCHEIN_BLOCK + 3);
  });

  it('Gegenprobe: ein Schein, der beim Holen fehlt, wird genannt statt still ausgelassen', async () => {
    const e = await belegArchiv({
      company: firma, rechnungen: [], kunden: [], ...JAHR,
      scheine: [schein('weg-00001', { status: 'Storniert' })],
      scheineVoll: async () => [],
    });
    expect(e.scheine).toBe(0);
    expect(e.hinweise).toContainEqual('Schein vom 04.05.2026 (Baustelle B-2026-0147): nicht mehr lesbar, daher kein PDF.');
  });

  it('die Übersicht der Mahnungen: die letzte Stufe je Rechnung mit Tag, Frist und Spesen', async () => {
    const gemahnt: GemahnteRechnung[] = [
      { id: 'r1', invoiceNumber: 'RE-2026-0001', customerName: 'Hausverwaltung Nord', projectNumber: 'B-1', totalBrutto: 720,
        paymentStatus: 'Offen', mahnstufe: 2, gemahntAm: '2026-04-20', mahnfrist: '2026-05-04', mahnspesen: 10 },
      { id: 'r2', invoiceNumber: 'RE-2025-0090', customerName: '=Formel', projectNumber: 'B-9', totalBrutto: 100,
        paymentStatus: 'Bezahlt', mahnstufe: 1, gemahntAm: '2026-01-10', mahnfrist: '2026-01-24' },
      // Ausserhalb des Zeitraums gemahnt.
      { id: 'r3', invoiceNumber: 'RE-2025-0091', customerName: 'X', totalBrutto: 1, paymentStatus: 'Offen',
        mahnstufe: 1, gemahntAm: '2025-12-01', mahnfrist: '2025-12-15' },
    ] as GemahnteRechnung[];
    const e = await belegArchiv({ company: firma, rechnungen: [], kunden: [], ...JAHR, gemahnt });
    const csv = new TextDecoder().decode((await entpacken(e.blob)).get('Mahnungen.csv'));
    expect(csv.replace(/^\uFEFF/, '').split('\r\n')).toEqual([
      'Rechnung;Kunde;Baustelle;Rechnungsbetrag brutto;Letzte Stufe;Gemahnt am;Neue Frist;Ausgewiesene Spesen;Zahlstand',
      "RE-2025-0090;'=Formel;B-9;100,00;Zahlungserinnerung;10.01.2026;24.01.2026;;Bezahlt",
      'RE-2026-0001;Hausverwaltung Nord;B-1;720,00;Mahnung;20.04.2026;04.05.2026;10,00;Offen',
    ]);
    // Ohne gespeichertes Schreiben (vor dem 10.10.2026) kein PDF — und das steht in den Hinweisen.
    expect(e.mahnungen).toBe(0);
    expect(e.hinweise).toEqual([
      'RE-2025-0090: Zahlungserinnerung vom 10.01.2026 entstand, bevor Senklot Mahnungen einzeln speicherte — kein PDF, nur die Zeile in Mahnungen.csv.',
      'RE-2026-0001: Mahnung vom 20.04.2026 entstand, bevor Senklot Mahnungen einzeln speicherte — kein PDF, nur die Zeile in Mahnungen.csv.',
    ]);
    const hinweise = new TextDecoder().decode((await entpacken(e.blob)).get('Hinweise.txt'));
    expect(hinweise).toContain('Mahnungen als PDF: 0');
    expect(hinweise).toContain('Übersicht der letzten Mahnstufe je Rechnung: Mahnungen.csv');
  });

  /** Ein gespeicherter Inhalt — so, wie ihn `mahnungInhalt` beim Mahnen festhielt. */
  const inhalt = (p: Partial<MahnungInhalt> = {}): MahnungInhalt => ({
    stufe: 2, datum: '2026-04-20', frist: '2026-05-04',
    titel: 'Mahnung', anrede: 'unsere Rechnung ist trotz Erinnerung offen.', fristSatz: 'Wir setzen eine Frist bis 04.05.2026.',
    empfaenger: { name: 'Hausverwaltung Nord', adresse: 'Ringstraße 1, 1010 Wien' },
    rechnung: { nummer: 'RE-2026-0001', baustelle: 'B-1' },
    zeilen: [['Rechnungsbetrag', '720,00 €'], ['Mahnspesen', '10,00 €'], ['Verzugszinsen 4,58 % p. a., 35 Tage', '3,16 €']],
    offen: 733.16, kosten: 10,
    ...p,
  });
  const mahnung = (id: string, p: Partial<Mahnung> = {}): Mahnung => ({
    id, companyId: 'perl', invoiceId: 'r1', stufe: 2, datum: '2026-04-20', frist: '2026-05-04', spesen: 10,
    inhalt: inhalt(), ...p,
  });
  const latin1 = (b: Uint8Array | undefined) => new TextDecoder('latin1').decode(b);

  it('jede gespeicherte Mahnung als PDF — gedruckt aus ihrem Inhalt, nicht neu gerechnet', async () => {
    const gemahnt = [{
      id: 'r1', invoiceNumber: 'RE-2026-0001', customerName: 'Hausverwaltung Nord', projectNumber: 'B-1',
      totalBrutto: 720, paymentStatus: 'Bezahlt', mahnstufe: 2, gemahntAm: '2026-04-20', mahnfrist: '2026-05-04', mahnspesen: 10,
    }] as GemahnteRechnung[];
    const e = await belegArchiv({
      company: firma, rechnungen: [], kunden: [], ...JAHR, gemahnt,
      mahnungen: [
        mahnung('m2'),
        mahnung('m1', { stufe: 1, datum: '2026-04-01', frist: '2026-04-15', spesen: 0,
          inhalt: inhalt({ stufe: 1, datum: '2026-04-01', titel: 'Zahlungserinnerung', zeilen: [['Rechnungsbetrag', '720,00 €']], offen: 720, kosten: 0 }) }),
      ],
    });
    const dateien = await entpacken(e.blob);
    const namen = [...dateien.keys()].filter((n) => n.startsWith('Mahnungen/'));
    expect(namen).toEqual(['Mahnungen/Zahlungserinnerung_RE-2026-0001_2026-04-01.pdf', 'Mahnungen/Mahnung_RE-2026-0001_2026-04-20.pdf']);
    expect(e.mahnungen).toBe(2);
    // Die Rechnung ist inzwischen bezahlt — das Schreiben trägt trotzdem, was damals offen war.
    const pdf = latin1(dateien.get('Mahnungen/Mahnung_RE-2026-0001_2026-04-20.pdf'));
    expect(pdf).toContain('Verzugszinsen 4,58 % p. a., 35 Tage');
    expect(pdf).toMatch(/733,16/);
    expect(pdf).toContain('Wir setzen eine Frist bis 04.05.2026.');
    // Gespeichert — also kein Hinweis auf ein fehlendes Schreiben.
    expect(e.hinweise).toEqual([]);
    expect(new TextDecoder().decode(dateien.get('Hinweise.txt'))).toContain('Mahnungen als PDF: 2');
  });

  // Paket 24 (G-7). Gegenprobe: ohne die Kennzeichnung hieße die Datei wie eine gültige Mahnung.
  it('eine zurückgenommene Mahnung bleibt dabei — am Namen und in den Hinweisen erkennbar, und sie belegt den Mahnstand nicht', async () => {
    const gemahnt = [{
      id: 'r1', invoiceNumber: 'RE-2026-0001', customerName: 'Hausverwaltung Nord', projectNumber: 'B-1',
      totalBrutto: 720, paymentStatus: 'Offen', mahnstufe: 2, gemahntAm: '2026-04-20', mahnfrist: '2026-05-04', mahnspesen: 10,
    }] as GemahnteRechnung[];
    const e = await belegArchiv({
      company: firma, rechnungen: [], kunden: [], ...JAHR, gemahnt,
      mahnungen: [mahnung('m2', { zurueckgenommenAm: Date.UTC(2026, 3, 21), zurueckgenommenGrund: 'Zahlung war schon da' })],
    });
    const namen = [...(await entpacken(e.blob)).keys()].filter((n) => n.startsWith('Mahnungen/'));
    expect(namen).toEqual(['Mahnungen/Mahnung_RE-2026-0001_2026-04-20_zurueckgenommen.pdf']);
    expect(e.hinweise).toEqual([
      'RE-2026-0001: Mahnung vom 20.04.2026 wurde zurückgenommen (Zahlung war schon da).',
      expect.stringContaining('entstand, bevor Senklot Mahnungen einzeln speicherte'),
    ]);
  });

  it('Gegenprobe: ausserhalb des Zeitraums nicht dabei, unlesbarer Inhalt genannt, gleicher Name nicht überschrieben', async () => {
    const e = await belegArchiv({
      company: firma, rechnungen: [], kunden: [], ...JAHR,
      mahnungen: [
        mahnung('aussen00', { datum: '2025-12-30', inhalt: inhalt({ datum: '2025-12-30' }) }),
        mahnung('kaputt00', { inhalt: { stufe: 2 } as unknown as MahnungInhalt }),
        mahnung('erste000'),
        mahnung('zweite00'),
      ],
    });
    const namen = [...(await entpacken(e.blob)).keys()].filter((n) => n.startsWith('Mahnungen/'));
    expect(namen).toEqual(['Mahnungen/Mahnung_RE-2026-0001_2026-04-20.pdf', 'Mahnungen/Mahnung_RE-2026-0001_2026-04-20_zweite00.pdf']);
    expect(e.mahnungen).toBe(2);
    expect(e.hinweise).toEqual(['Mahnung vom 20.04.2026 (Stufe 2): Inhalt nicht lesbar, daher kein PDF.']);
  });

  it('Gegenprobe: ohne Mahnung im Zeitraum keine Mahnungsliste', async () => {
    const e = await belegArchiv({ company: firma, rechnungen: [], kunden: [], ...JAHR, gemahnt: [] });
    expect([...(await entpacken(e.blob)).keys()]).not.toContain('Mahnungen.csv');
    expect(mahnungenCsv([]).split('\r\n')).toHaveLength(1);
  });

  it('„Alle Belege“ beginnt auch bei einem Angebot oder Schein vor der ersten Rechnung', () => {
    const r = rechnung({ invoiceDate: '2026-04-01' });
    expect(ersterBelegTag([r], '2026-10-06', ['2026-02-01', '2026-03-01'])).toBe('2026-02-01');
    expect(ersterBelegTag([r], '2026-10-06', ['2026-05-01'])).toBe('2026-04-01');
  });
});

describe('Nachdruck und Archiv drucken dasselbe', () => {
  it('alle Angaben aus dem Dokument — Reverse Charge, Bestellnummer, Rücklass, Skonto, Abzug', () => {
    const inv = rechnung({
      reverseCharge: true, customerVatId: 'ATU12345678', bestellnummer: 'B-77', leistungsort: 'Baustelle Süd',
      ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 36, ruecklassBis: '2029-03-02',
      skontoProzent: 2, skontoBis: '2026-03-10', art: 'schluss', gesamtBrutto: 1000, gesamtNetto: 900, gesamtVat: 100,
    });
    expect(druckAngaben(firma, inv)).toMatchObject({
      invoiceNumber: 'RE-2026-0001',
      reverseCharge: true,
      customerVatId: 'ATU12345678',
      bestellnummer: 'B-77',
      leistungsort: 'Baustelle Süd',
      ruecklass: { art: 'haft', prozent: 5, betrag: 36, bis: '2029-03-02' },
      skonto: { skontoProzent: 2, skontoBis: '2026-03-10' },
      art: 'schluss',
      // Die volle Leistung — das PDF zieht die Vorrechnungen selbst ab.
      assembled: { totalBrutto: 1000, totalNetto: 900, totalVat: 100 },
    });
  });
});

describe('Belegarchiv mit den Firmendaten der Ausstellung (24.10.2026)', () => {
  // Heute: neue Bank. Beim Ausstellen galt die alte.
  const heute = { ...firma, bankName: 'Neue Bank', iban: 'AT483200000012345864' } as Company;
  const damals = { name: 'Perl Installationen GmbH', bankName: 'Alte Bank', iban: 'AT611904300234573201', addressLine: 'Hauptplatz 1' };
  const mahnung = (id: string, p: Partial<Mahnung> = {}): Mahnung => ({
    id, companyId: 'perl', invoiceId: 'r1', stufe: 1, datum: '2026-04-01', frist: '2026-04-15', spesen: 0,
    inhalt: {
      stufe: 1, datum: '2026-04-01', frist: '2026-04-15', titel: 'Zahlungserinnerung', anrede: 'unsere Rechnung ist offen.',
      fristSatz: 'Bitte bis 15.04.2026.', empfaenger: { name: 'Hausverwaltung Nord' },
      rechnung: { nummer: 'RE-2026-0001', baustelle: 'B-1' }, zeilen: [['Rechnungsbetrag', '720,00 €']], offen: 720, kosten: 0,
    },
    ...p,
  });

  it('jeder Beleg mit seinem Stand — die Stände einmal für alle geholt', async () => {
    const geholt: string[][] = [];
    const e = await belegArchiv({
      company: heute, kunden: [], von: '2026-01-01', bis: '2026-12-31',
      rechnungen: [
        rechnung({ ausstellerStand: 'st-1' }),
        rechnung({
          invoiceNumber: 'RE-2026-0003', paymentStatus: 'Storniert', cancelledAt: MAERZ,
          stornoNummer: 'RE-2026-0005', stornoAm: MAERZ, ausstellerStand: 'st-1', stornoAusstellerStand: 'st-1',
        }),
      ],
      mahnungen: [mahnung('m1', { ausstellerStand: 'st-1' })],
      staende: async (ids) => {
        geholt.push(ids);
        return new Map(ids.map((id) => [id, damals]));
      },
    });
    expect(geholt).toEqual([['st-1']]);
    const d = await entpacken(e.blob);
    for (const name of ['Rechnungen/RE-2026-0001.pdf', 'Stornorechnungen/Stornorechnung_RE-2026-0005.pdf']) {
      expect(text(d.get(name))).toContain('Alte Bank');
      expect(text(d.get(name))).not.toContain('Neue Bank');
    }
    const mahn = [...d.keys()].find((n) => n.startsWith('Mahnungen/'));
    expect(text(d.get(mahn!))).toContain('Alte Bank');
  });

  it('bleibt gleich: ein Beleg ohne Stand (vor dem 24.10.2026) druckt mit den heutigen Daten, ohne Abfrage', async () => {
    let gefragt = false;
    const e = await belegArchiv({
      company: heute, kunden: [], von: '2026-01-01', bis: '2026-12-31', rechnungen: [rechnung({})],
      staende: async () => {
        gefragt = true;
        return new Map();
      },
    });
    expect(gefragt).toBe(false);
    expect(text((await entpacken(e.blob)).get('Rechnungen/RE-2026-0001.pdf'))).toContain('Neue Bank');
  });

  it('fehlt ein Stand, bricht das Archiv ab, statt still mit den heutigen Daten zu drucken', async () => {
    await expect(belegArchiv({
      company: heute, kunden: [], von: '2026-01-01', bis: '2026-12-31', rechnungen: [rechnung({ ausstellerStand: 'st-weg' })],
      staende: async () => new Map(),
    })).rejects.toThrow(/Firmendaten/);
    await expect(belegArchiv({
      company: heute, kunden: [], von: '2026-01-01', bis: '2026-12-31', rechnungen: [rechnung({ ausstellerStand: 'st-1' })],
    })).rejects.toThrow(/Firmendaten/);
  });
});

/*
  DATEI FÜR DATEI (A13, 24.10.2026): jedes PDF geht sofort ins Archiv,
  nicht erst gesammelt — im Speicher der Seite liegt nie mehr als eines.
*/
describe('Belegarchiv Datei für Datei', () => {
  it('jedes PDF steht schon im Archiv, bevor das nächste entsteht', async () => {
    const hinein = vi.spyOn(ZipSchreiber.prototype, 'hinzufuegen');
    const imArchivBeiSchritt: number[] = [];
    await belegArchiv({
      company: firma, rechnungen: BESTAND, kunden: [], von: '2026-01-01', bis: '2026-12-31',
      fortschritt: () => imArchivBeiSchritt.push(hinein.mock.calls.length),
    });
    hinein.mockRestore();
    // Schritt 1: RE-0001 ist drin; Schritt 2: RE-0002 hat keine Positionen; dann RE-0003, RE-0004, zwei Stornos (eine ohne Nummer).
    expect(imArchivBeiSchritt).toEqual([1, 1, 2, 3, 4, 4]);
  });
});
