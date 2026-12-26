// @vitest-environment jsdom
/**
 * SAMMELRECHNUNG (E-F5, 26.12.2026): mehrere Baustellen auf einer Rechnung.
 *
 * Die Rechenregeln, der Beleg und die E-Rechnung aus EINEM Beispiel: eine
 * Baustelle nach Aufwand mit 10 % Nachlass, eine Pauschale ohne. Gegenprobe:
 * ohne `sammelrechnung.ts` gibt es keine Blöcke, und PDF wie E-Rechnung
 * nennten nur die erste Baustelle. „Bleibt gleich“ steht je Abschnitt dabei.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateXML } from 'xmllint-wasm';
import { recalc, type AssembledInvoice } from '@/features/invoices/assemble';
import { ebInterfaceXml } from '@/features/invoices/ebinterface';
import { mitBeleg } from '@/features/invoices/mitBeleg';
import { druckAngaben } from '@/features/invoices/nachdruck';
import { generateInvoicePdf } from '@/features/invoices/pdf';
import {
  alleBaustellen, anteilInDerAkte, baustellenKurz, belegeDesBlocks, belegPositionen, bloecke, ganzeRechnung, gesamtzeitraum, istSammel, nachlassJe,
  nachweisOhneEntfernte, positionenDerAlten, rabattDerAlten, sammelFehler, sammelRabatt, teileAus, zeileDazu,
} from '@/features/invoices/sammelrechnung';
import { baustellenZeile } from '@/features/invoices/sammelVorschau';
import { alsVorrechnung, abziehbar } from '@/features/invoices/vorrechnungen';
import { zahlstand } from '@/features/invoices/zahlstand';
import type { InvoicePosition } from '@/features/invoices/totals';
import { anteilDerBaustelle, belegeNachArt } from '@/lib/sammelTeil';
import type { Company, Invoice, RechnungsKopf } from '@/types';

const zehn = { mode: 'percent' as const, value: 10, label: 'Rahmenvertrag' };
const zeile = (label: string, qty: number, preis: number, mehr: Partial<InvoicePosition> = {}): InvoicePosition =>
  ({ label, qty, unit: 'h', unitPrice: preis, netto: qty * preis, ...mehr });
const kopf = (nr: string, von: string, bis: string, nachAufwand = true): InvoicePosition => ({
  art: 'baustelle', label: `Baustelle ${nr}`, qty: 0, unit: '', unitPrice: 0, netto: 0, baustelle: { projectNumber: nr, von, bis, nachAufwand, rabatt: null },
});
const BEISPIEL = [
  kopf('2026-042', '2026-08-20', '2026-08-22'), zeile('Facharbeiter', 8, 65),
  kopf('2026-043', '2026-08-01', '2026-08-28', false), zeile('Therme tauschen', 1, 1000, { unit: 'Pauschale' }),
];

describe('Die Blöcke der Vorschau', () => {
  it('jede Zeile gehört zur Baustelle darüber; Titel und Texte zählen nicht zur Summe', () => {
    const b = bloecke([...BEISPIEL, zeile('Hinweis', 1, 99, { art: 'text' })]);
    expect(b.map((x) => [x.angabe.projectNumber, x.ab, x.ende, x.summe])).toEqual([['2026-042', 0, 2, 520], ['2026-043', 2, 5, 1000]]);
    expect(istSammel(BEISPIEL)).toBe(true);
    expect(istSammel([zeile('Arbeit', 1, 1)])).toBe(false);
  });

  it('eine neue Zeile kommt ans Ende IHRER Baustelle, ohne Angabe ans Ende der Rechnung', () => {
    const neu = zeile('Anfahrt', 1, 50);
    expect(zeileDazu(BEISPIEL, neu, '2026-042').findIndex((z) => z.label === 'Anfahrt')).toBe(2);
    expect(zeileDazu(BEISPIEL, neu, '2026-043').findIndex((z) => z.label === 'Anfahrt')).toBe(4);
    expect(zeileDazu([zeile('Arbeit', 1, 1)], neu).findIndex((z) => z.label === 'Anfahrt')).toBe(1);
  });

  it('Belege: was das Zusammenstellen fand, und die Wartungen, deren Zeile noch dasteht', () => {
    expect(belegeNachArt({ linkedEntries: ['z1'], linkedOrders: [], linkedWorkSheets: ['s1'] })).toEqual({ time_entry: ['z1'], work_sheet: ['s1'] });
    expect(belegeDesBlocks({ time_entry: ['z1'] }, [zeile('Wartung', 1, 90, { wartungId: 'w1' }), zeile('Mehr', 1, 1, { wartungId: 'w1' })]))
      .toEqual({ time_entry: ['z1'], wartung: ['w1'] });
    // Beim Ersatz trägt keine Zeile die Kennung mehr — die der alten Rechnung bleiben.
    expect(belegeDesBlocks({ wartung: ['w9'] }, [zeile('Wartung', 1, 90)])).toEqual({ wartung: ['w9'] });
  });
});

describe('Der Nachlass je Baustelle', () => {
  it('Prozente gelten nach Aufwand; die Pauschale trägt nur den ihres Angebots', () => {
    expect(nachlassJe(bloecke(BEISPIEL), zehn).map((n) => n.betrag)).toEqual([52, 0]);
    const eigen = BEISPIEL.map((z, i) => (i === 2 ? { ...z, baustelle: { ...z.baustelle!, rabatt: { mode: 'percent' as const, value: 5 } } } : z));
    expect(nachlassJe(bloecke(eigen), zehn).map((n) => n.betrag)).toEqual([52, 50]);
  });

  it('ein fester Betrag verteilt sich auf den Cent und nie über die Summe', () => {
    const drei = [kopf('A', 'x', 'x'), zeile('a', 1, 100), kopf('B', 'x', 'x'), zeile('b', 1, 100), kopf('C', 'x', 'x'), zeile('c', 1, 100)];
    expect(nachlassJe(bloecke(drei), { mode: 'amount', value: 100 }).map((n) => n.betrag)).toEqual([33.33, 33.34, 33.33]);
    expect(nachlassJe(bloecke(drei), { mode: 'amount', value: 999 }).reduce((s, n) => s + n.betrag, 0)).toBe(300);
  });

  it('eine kleine letzte Baustelle trägt nicht den Rest aller Rundungen', () => {
    // Vorher: 1,67 dreimal und −0,01 auf die letzte — die Datenbank wies die Rechnung ab.
    for (const [summen, wert] of [[[1000, 1000, 1000, 1], 5], [[333, 333, 333, 1], 2], [[0.01, 0.01, 0.01, 0.01], 0.02]] as const) {
      const zeilen = summen.flatMap((s, i) => [kopf(`B${i}`, 'x', 'x'), zeile('l', 1, s)]);
      const je = nachlassJe(bloecke(zeilen), { mode: 'amount', value: wert }).map((n) => n.betrag);
      expect(Math.min(...je)).toBeGreaterThanOrEqual(0);
      expect(je.every((n, i) => n <= summen[i])).toBe(true);
      expect(Math.round(je.reduce((s, n) => s + n, 0) * 100) / 100).toBe(wert);
      expect(sammelRabatt(zeilen, { mode: 'amount', value: wert })?.value).toBe(wert);
    }
  });

  it('mehr als zweihundert Baustellen sind zu viele — wie in der Datenbank', () => {
    const viele = (n: number) => Array.from({ length: n }, (_, i) => [kopf(`B${i}`, '2026-09-01', '2026-09-01'), zeile('l', 1, 10)]).flat();
    expect(sammelFehler(viele(200))).toBeNull();
    expect(sammelFehler(viele(201))).toMatch(/höchstens 200/);
  });

  it('die Summen der Rechnung sind die Summen der Baustellen — auf den Cent', () => {
    const krumm = [kopf('A', 'x', 'x'), zeile('a', 1, 33.33), kopf('B', 'x', 'x'), zeile('b', 1, 66.67), kopf('C', 'x', 'x'), zeile('c', 1, 10.05)];
    const leer = { linkedEntries: [], linkedOrders: [], linkedWorkSheets: [], entries: [], materialOhnePreis: [], positions: [] } as unknown as AssembledInvoice;
    const r = recalc(leer, krumm, 0.2, { mode: 'percent', value: 7.5 });
    const teile = teileAus(krumm, { mode: 'percent', value: 7.5 });
    expect(r.totalNetto).toBe(Math.round(teile.reduce((s, t) => s + t.netto, 0) * 100) / 100);
    expect(r.discountAmount).toBe(Math.round(teile.reduce((s, t) => s + t.nachlass, 0) * 100) / 100);
  });
});

describe('Was die Sammelrechnung sperrt', () => {
  const mit = (i: number, neu: Partial<NonNullable<InvoicePosition['baustelle']>>) =>
    BEISPIEL.map((z, k) => (k === i ? { ...z, baustelle: { ...z.baustelle!, ...neu } } : z));
  it.each([
    ['nichts', BEISPIEL, null],
    ['nur eine Baustelle', BEISPIEL.slice(0, 2), /mindestens zwei/],
    ['ohne Tag', mit(2, { bis: '' }), /2026-043 fehlt der Leistungszeitraum/],
    ['verdreht', mit(0, { bis: '2026-08-01' }), /2026-042 liegt/],
    ['ohne Betrag', BEISPIEL.slice(0, 3), /2026-043 entfällt noch kein Betrag/],
  ] as const)('%s', (_was, positionen, satz) => {
    const f = sammelFehler(positionen, null);
    if (satz) expect(f).toMatch(satz); else expect(f).toBeNull();
  });

  it('der Zeitraum der Rechnung umfasst alle; fehlt einer, fehlt er ganz', () => {
    expect(gesamtzeitraum(BEISPIEL)).toEqual({ von: '2026-08-01', bis: '2026-08-28' });
    expect(gesamtzeitraum(mit(0, { von: '' }))).toEqual({ von: '', bis: '' });
  });
});

const firma = {
  id: 'perl', name: 'Perl Installationen GmbH', addressLine: 'Hauptstraße 12, 2700 Wiener Neustadt', strasse: 'Hauptstraße 12', plz: '2700',
  ort: 'Wiener Neustadt', land: 'AT', iban: 'AT611904300234573201', bic: 'BKAUATWW', vatId: 'ATU12345678', contactLine: 'office@perl.at', rates: { vatRate: 0.2 },
} as Company;
const rechnung = {
  id: 'r1', companyId: 'perl', invoiceNumber: 'RE-2026-0042', projectNumber: '2026-042', weitereBaustellen: '2026-043', customerId: 'hv',
  customerName: 'Muster Hausverwaltung', address: 'Platz 2, 8010 Graz', customerVatId: 'ATU87654321', invoiceDate: '2026-08-30', dueDate: '2026-09-13',
  leistungVon: '2026-08-01', leistungBis: '2026-08-28', art: 'einzel',
  positions: BEISPIEL.map(({ baustelle: _b, ...z }, i) => { void _b; return { ...z, projectNumber: i < 2 ? '2026-042' : '2026-043' }; }),
  baustellen: teileAus(BEISPIEL, zehn).map((t, i) => ({ ...t, projectId: `p${i}`, belege: i === 0 ? { time_entry: ['z1'] } : { work_sheet: ['s2'] } })),
  subtotalNetto: 1520, discount: { mode: 'amount', value: 52, label: 'Rahmenvertrag' }, discountAmount: 52,
  totalNetto: 1468, totalVat: 293.6, totalBrutto: 1761.6, vatRate: 0.2, paymentStatus: 'Offen', linkedEntries: ['z1'], linkedWorkSheets: ['s2'],
} as unknown as Invoice;
const gewoehnlich = { ...rechnung, baustellen: undefined, weitereBaustellen: undefined, positions: [zeile('Arbeit', 8, 65)], subtotalNetto: 520, discount: null, discountAmount: 0, totalNetto: 520, totalVat: 104, totalBrutto: 624 } as unknown as Invoice;

describe('Auf dem Beleg', () => {
  const text = (r: Invoice) => generateInvoicePdf(druckAngaben(firma, r)).output();

  it('nennt je Baustelle Zeitraum, Nachlass und Summe — und im Kopf ihre Zahl', () => {
    // jsPDF schreibt das geschützte Leerzeichen der Tausender als ein Byte.
    const s = text(rechnung).replace(/\u00a0/g, ' ');
    for (const t of ['2, siehe unten', 'Baustelle 2026-042', 'Leistung 20.08.2026', 'Baustelle 2026-043', 'Leistung 01.08.2026', 'Rahmenvertrag', '468,00', '1 000,00', '1 761,60']) {
      expect(s, t).toContain(t);
    }
    expect(s).toContain('Verwendungszweck: RE-2026-0042');
    expect(s).not.toContain('Verwendungszweck: RE-2026-0042 / 2026-042');
  });

  it('bleibt gleich: die Rechnung über eine Baustelle', () => {
    const s = text(gewoehnlich);
    expect(s).toContain('Verwendungszweck: RE-2026-0042 / 2026-042');
    expect(s).not.toContain('siehe unten');
    expect(belegPositionen(gewoehnlich.positions!, undefined)).toEqual(gewoehnlich.positions);
  });

  it('die E-Rechnung ist gültig nach ebInterface 6.1 und trägt Zeitraum und Nachlass je Baustelle', async () => {
    const xml = ebInterfaceXml({ company: firma, invoice: rechnung, empfaengerArt: 'allgemein' });
    const schema = readFileSync(join(__dirname, '../fixtures/ebinterface/Invoice-6p1.xsd'), 'utf8');
    const r = await validateXML({ xml: [{ fileName: 'rechnung.xml', contents: xml }], schema: [schema] });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect([...xml.matchAll(/<FromDate>([^<]*)</g)].map((m) => m[1])).toEqual(['2026-08-01', '2026-08-20', '2026-08-01']);
    expect(xml).toContain('Baustellen 2026-042, 2026-043');
    expect(xml).toContain('Rahmenvertrag');
    expect(xml).toMatch(/Baustelle 2026-042<\/Comment>/);
  });
});

describe('Dieselbe Rechnung, von einer Baustelle aus gesehen', () => {
  it('Nummer, Zeitraum, Netto, Positionen und Belege sind die der Baustelle; jede andere bleibt, wie sie ist', () => {
    const a = anteilDerBaustelle(rechnung, 'PR-2026-043');
    expect(a).toMatchObject({ projectNumber: '2026-043', totalNetto: 1000, leistungVon: '2026-08-01', linkedWorkSheets: ['s2'], totalBrutto: 1761.6 });
    expect(a.linkedEntries).toBeUndefined();
    expect(a.positions!.map((p) => p.label)).toEqual(['Baustelle 2026-043', 'Therme tauschen']);
    expect(anteilDerBaustelle(gewoehnlich, '2026-042')).toBe(gewoehnlich);
  });

  it('die Akten teilen Betrag, Korrektur und Eingang auf — zusammen die ganze Rechnung', () => {
    const r = { ...rechnung, korrekturBrutto: 120, korrekturBaustellen: { '2026-042': 100 }, bezahltBetrag: 120 + 820.8, paymentStatus: 'Teilbezahlt' } as unknown as RechnungsKopf;
    const je = ['2026-042', '2026-043'].map((n) => anteilInDerAkte(anteilDerBaustelle(r, n)));
    expect(je.map((x) => x.totalBrutto)).toEqual([561.6, 1200]);
    expect(je.map((x) => x.korrekturBrutto)).toEqual([120, 0]);
    const stand = je.map((x) => zahlstand(x));
    expect(Math.round((stand[0].rest + stand[1].rest) * 100)).toBe(Math.round(zahlstand(r).rest * 100));
    // Ganz bezahlt heißt in jeder Akte: nichts offen, kein Guthaben.
    for (const n of ['2026-042', '2026-043']) {
      expect(zahlstand(anteilInDerAkte(anteilDerBaustelle({ ...r, bezahltBetrag: 1761.6 }, n)))).toMatchObject({ rest: 0, guthaben: 0 });
    }
    expect(anteilInDerAkte(gewoehnlich as RechnungsKopf)).toBe(gewoehnlich);
  });

  it('ihr Fenster zeigt und druckt wieder die ganze Rechnung', () => {
    const r = { ...rechnung, projectId: 'p0', korrekturNetto: 100, korrekturBaustellen: { '2026-042': 100 } } as Invoice;
    for (const n of ['2026-042', '2026-043']) {
      const { positions: _p, linkedEntries: _e, ...kopf } = anteilDerBaustelle(r, n);
      void _p; void _e;
      expect(kopf.totalNetto).not.toBe(1468);
      const ganz = mitBeleg(ganzeRechnung(kopf as unknown as RechnungsKopf), r);
      expect(ganz).toMatchObject({ totalNetto: 1468, korrekturNetto: 100, projectNumber: '2026-042', projectId: 'p0', leistungVon: '2026-08-01', leistungBis: '2026-08-28' });
      expect(druckAngaben(firma, ganz)).toEqual(druckAngaben(firma, r));
    }
    expect(ganzeRechnung(gewoehnlich as RechnungsKopf)).toBe(gewoehnlich);
  });

  it('ist nie eine Vorrechnung: keine Schlussrechnung zieht sie ab', () => {
    const teil = { ...gewoehnlich, id: 'a1', art: 'anzahlung', linkedEntries: [], linkedWorkSheets: [] } as Invoice & { id: string };
    expect(abziehbar([teil], '2026-042').map((x) => x.id)).toEqual(['a1']);
    expect(abziehbar([{ ...teil, baustellen: rechnung.baustellen }], '2026-042')).toEqual([]);
    expect(alsVorrechnung(teil)).toMatchObject({ invoiceId: 'a1' });
  });
});

describe('Stornieren und neu ausstellen', () => {
  it('Positionen, Zeiträume und Rabatt kommen wieder, wie sie im Formular standen', () => {
    const zurueck = positionenDerAlten(rechnung);
    expect(teileAus(zurueck, rabattDerAlten(rechnung))).toEqual(teileAus(BEISPIEL, zehn));
    expect(zurueck.some((z) => 'projectNumber' in z)).toBe(false);
    expect(positionenDerAlten(gewoehnlich)).toBe(gewoehnlich.positions);
    expect(rabattDerAlten({ ...gewoehnlich, discount: zehn } as Invoice)).toBe(zehn);
  });

  it('ein fester Rabatt zählt sich aus seinen Anteilen zusammen', () => {
    const teile = [33.33, 33.34].map((value) => ({ ...rechnung.baustellen![0], rabatt: { mode: 'amount' as const, value } }));
    expect(rabattDerAlten({ discount: null, baustellen: teile })).toEqual({ mode: 'amount', value: 66.67 });
  });

  it('der festgehaltene Leistungsnachweis verliert die Stunden einer entfernten Baustelle', () => {
    const z = (baustelle?: string) => ({ uid: 'u', datum: '2026-08-20', mitarbeiter: 'Max', typ: 'Fachkraft', taetigkeit: '', minuten: 60, ...(baustelle ? { baustelle } : {}) });
    expect(nachweisOhneEntfernte([z('2026-042'), z('2026-043')], ['2026-042'])).toEqual([z()]);
    expect(nachweisOhneEntfernte([z('2026-042'), z('2026-043'), z('2026-044')], ['2026-042', '2026-043'])).toEqual([z('2026-042'), z('2026-043')]);
    expect(nachweisOhneEntfernte([z()], ['2026-042'])).toEqual([z()]);
  });
});

describe('Wie die Baustellen heißen', () => {
  it('in Listen alle oder „und n weitere“', () => {
    expect(alleBaustellen(rechnung)).toBe('2026-042, 2026-043');
    expect(baustellenKurz(rechnung)).toBe('2026-042, 2026-043');
    expect(baustellenKurz({ projectNumber: 'A', weitereBaustellen: 'B, C, D' })).toBe('A und 3 weitere');
    expect(baustellenKurz(gewoehnlich)).toBe('2026-042');
  });

  it('auf der Rechnung mit Kunde, wo er nicht der Empfänger ist, und der Einheit nur einmal', () => {
    const p = { projectNumber: '2026-043', customerId: 'k2', customerName: 'Familie Gruber', bezeichnung: 'Bad Top 7', topBezeichnung: 'Top 7', address: 'Ring 5' };
    expect(baustellenZeile(p, 'hv')).toBe('Baustelle 2026-043 · Familie Gruber · Bad Top 7 · Ring 5');
    expect(baustellenZeile({ ...p, bezeichnung: 'Bad' }, 'k2')).toBe('Baustelle 2026-043 · Bad · Top 7 · Ring 5');
  });
});
