import { describe, it, expect } from 'vitest';
import { buildInvoiceCsv, findeLuecken, invoiceCsvFilename } from '@/features/invoices/buchhaltungExport';
import { exportVorwahl, exportZeitraum } from '@/features/invoices/exportZeitraum';
import type { Customer, Invoice } from '@/types';

/**
 * Das Rechnungsausgangsbuch geht an den Steuerberater und von dort in die
 * Umsatzsteuervoranmeldung. Zwei Regeln entscheiden, ob es brauchbar ist —
 * und beide sind leicht falsch zu machen:
 *
 *  1. STORNIERTE RECHNUNGEN GEHÖREN INS JOURNAL, aber nicht in die Summe.
 *     Sie wegzufiltern ist der naheliegende Fehler und erzeugt eine Lücke im
 *     Nummernkreis — für jede Prüfung ein Befund.
 *  2. LÜCKEN MÜSSEN AUFFALLEN. Eine fehlende Nummer heißt: eine Rechnung
 *     fehlt, oder sie wurde gelöscht statt storniert. Beides gehört geklärt,
 *     bevor der Export die Kanzlei erreicht.
 */

const re = (nr: string, netto: number, status: Invoice['paymentStatus'] = 'Offen'): Invoice => ({
  id: nr,
  companyId: 'perl',
  invoiceNumber: nr,
  projectNumber: 'B-001',
  customerName: 'Hausverwaltung Nord',
  invoiceDate: '2026-08-15',
  dueDate: '2026-08-29',
  totalNetto: netto,
  totalVat: netto * 0.2,
  totalBrutto: netto * 1.2,
  vatRate: 0.2,
  paymentStatus: status,
});

const kunden: Customer[] = [
  {
    id: 'k1',
    companyId: 'perl',
    name: 'Hausverwaltung Nord',
    vatId: 'ATU12345678',
  },
];

describe('Rechnungsausgangsbuch', () => {
  it('nimmt stornierte Rechnungen auf, zählt sie aber nicht zur Summe', () => {
    // Altbestand ohne Stornodatum: er gehört in keinen anderen Zeitraum.
    const rows = [re('RE-2026-0001', 1000), re('RE-2026-0002', 500, 'Storniert')];
    const e = buildInvoiceCsv(rows, kunden, '2026-08-01', '2026-08-31');

    // Beide im Journal …
    expect(e.csv).toContain('RE-2026-0001');
    expect(e.csv).toContain('RE-2026-0002');
    expect(e.anzahl).toBe(2);
    // … aber nur eine in der Summe.
    expect(e.summeNetto).toBe(1000);
    /*
      Die Beschriftung sagt seit dem Prüflauf 25.09.2026 (P2-14), wie Storni
      zählen: als Gegenbuchung in ihrem eigenen Zeitraum. „ohne Storni" hätte
      nahegelegt, der Ursprungsmonat verliere die Rechnung wieder.
    */
    expect(e.csv).toContain('Summe (Storni als Gegenbuchung im Stornozeitraum)');
  });

  /*
    PRÜFLAUF 25.09.2026, P2-14. Eine im September stornierte August-Rechnung
    fiel beim nächsten Export des Augusts aus der Summe — eines Monats, dessen
    Umsatzsteuer längst gemeldet war —, und im September stand nichts.
  */
  describe('ein Storno steht in seinem eigenen Zeitraum', () => {
    const storniertAm = new Date(2026, 8, 3, 10, 0).getTime(); // 03.09.2026, Ortszeit
    const spaet = { ...re('RE-2026-0002', 500, 'Storniert'), cancelledAt: storniertAm, cancellationNote: 'Falscher Kunde' };

    it('der Ursprungsmonat behält seine Summe', () => {
      const e = buildInvoiceCsv([re('RE-2026-0001', 1000), spaet], kunden, '2026-08-01', '2026-08-31');
      expect(e.summeNetto).toBe(1500);
      expect(e.csv).not.toContain(';Gegenbuchung;');
    });

    it('der Stornomonat bekommt die Gegenzeile mit negativem Betrag', () => {
      const e = buildInvoiceCsv([spaet], kunden, '2026-09-01', '2026-09-30');
      expect(e.anzahl).toBe(0);
      expect(e.summeNetto).toBe(-500);
      expect(e.summeBrutto).toBe(-600);
      const zeile = e.csv.split('\n').find((z) => z.includes(';Gegenbuchung;'))!;
      const kopf = e.csv.split('\n')[0].split(';');
      const felder = zeile.split(';');
      expect(felder[kopf.indexOf('Rechnungsnummer')]).toBe('RE-2026-0002');
      expect(felder[kopf.indexOf('Rechnungsdatum')]).toBe('03.09.2026');
      expect(felder[kopf.indexOf('Netto')]).toBe('-500,00');
      expect(felder[kopf.indexOf('Brutto')]).toBe('-600,00');
      expect(felder[kopf.indexOf('Stornogrund')]).toBe('Falscher Kunde');
    });

    it('mit Stornorechnung (B7) trägt die Gegenzeile deren Nummer und nennt die Rechnung', () => {
      const mit = { ...spaet, stornoNummer: 'RE-2026-0009' };
      const e = buildInvoiceCsv([mit], kunden, '2026-09-01', '2026-09-30');
      const zeile = e.csv.split('\n').find((z) => z.includes(';Gegenbuchung;'))!;
      const kopf = e.csv.split('\n')[0].split(';');
      const felder = zeile.split(';');
      expect(felder[kopf.indexOf('Rechnungsnummer')]).toBe('RE-2026-0009');
      expect(felder[kopf.indexOf('Stornogrund')]).toBe('Stornorechnung zu RE-2026-0002 — Falscher Kunde');
    });

    it('ihre Nummer schließt den Kreis — sie ist keine Lücke', () => {
      const vorher = { ...re('RE-2026-0008', 100), invoiceDate: '2026-09-02' };
      const danach = { ...re('RE-2026-0010', 100), invoiceDate: '2026-09-05' };
      const mit = { ...spaet, stornoNummer: 'RE-2026-0009' };
      expect(buildInvoiceCsv([vorher, mit, danach], kunden, '2026-09-01', '2026-09-30').luecken).toEqual([]);
      // Die Gegenprobe: ohne Stornorechnung fehlt die 0009 tatsächlich.
      expect(buildInvoiceCsv([vorher, spaet, danach], kunden, '2026-09-01', '2026-09-30').luecken)
        .toEqual(['RE-2026-0009']);
    });

    it('im selben Zeitraum heben sich Rechnung und Storno auf', () => {
      const gleich = { ...spaet, invoiceDate: '2026-09-01' };
      const e = buildInvoiceCsv([gleich], kunden, '2026-09-01', '2026-09-30');
      expect(e.anzahl).toBe(1);
      expect(e.summeNetto).toBe(0);
      const zeilen = e.csv.split('\n').filter((z) => z.startsWith('RE-2026-0002'));
      // Erst die Rechnung, dann ihr Storno.
      expect(zeilen).toHaveLength(2);
      expect(zeilen[1]).toContain(';Gegenbuchung;');
    });
  });

  it('meldet eine Lücke im Nummernkreis', () => {
    const luecken = findeLuecken([re('RE-2026-0001', 100), re('RE-2026-0003', 100)]);
    expect(luecken).toEqual(['RE-2026-0002']);
  });

  it('fasst einen langen Sprung als Bereich zusammen (Launch-Check, M15)', () => {
    // RE-2026-1500 statt 1002: vorher 498 Nummern einzeln aufgezählt.
    const luecken = findeLuecken([re('RE-2026-1001', 1), re('RE-2026-1500', 1), re('RE-2026-1502', 1)]);
    expect(luecken).toEqual(['RE-2026-1002 bis RE-2026-1499 (498 Nummern)', 'RE-2026-1501']);
    // Zwei am Stück bleiben zwei Nummern — ein Bereich spart da nichts.
    expect(findeLuecken([re('RE-2026-0001', 1), re('RE-2026-0004', 1)])).toEqual(['RE-2026-0002', 'RE-2026-0003']);
  });

  it('nimmt Vorsatz und Jahr aus der Nummer — auch ohne Vorsatz', () => {
    expect(findeLuecken([re('2026-1001', 1), re('2026-1003', 1)])).toEqual(['2026-1002']);
    expect(findeLuecken([re('R-2026-0001', 1), re('R-2026-0003', 1)])).toEqual(['R-2026-0002']);
  });

  it('meldet keine Lücke, wenn der Kreis geschlossen ist', () => {
    expect(
      findeLuecken([re('RE-2026-0001', 1), re('RE-2026-0002', 1), re('RE-2026-0003', 1)]),
    ).toEqual([]);
  });

  it('prüft je Jahr getrennt — der Kreis beginnt jährlich neu', () => {
    /**
     * Ohne die Trennung nach Jahr wäre der Sprung von RE-2025-0087 auf
     * RE-2026-0001 eine Lücke von sechsundachtzig Nummern — und die Meldung
     * damit wertlos, weil sie jedes Jahr einmal falsch Alarm schlägt.
     */
    const a = { ...re('RE-2025-0087', 1), invoiceDate: '2025-12-20' };
    const b = re('RE-2026-0001', 1);
    expect(findeLuecken([a, b])).toEqual([]);
  });

  it('nimmt die UID-Nummer aus den Kundenstammdaten', () => {
    /**
     * Vor den Kundenstammdaten gab es die UID im System gar nicht — die
     * Rechnung trägt nur einen Kundennamen. Für Rechnungen an Unternehmen im
     * EU-Ausland ist sie Pflichtangabe.
     */
    const e = buildInvoiceCsv([re('RE-2026-0001', 100)], kunden, '2026-08-01', '2026-08-31');
    expect(e.csv).toContain('ATU12345678');
  });

  it('lässt die UID leer, wenn der Kunde keine hat', () => {
    const e = buildInvoiceCsv([re('RE-2026-0001', 100)], [], '2026-08-01', '2026-08-31');
    expect(e.csv).not.toContain('ATU');
    expect(e.anzahl).toBe(1);
  });

  it('grenzt auf den Zeitraum ein', () => {
    const drin = re('RE-2026-0001', 100);
    const draussen = { ...re('RE-2026-0002', 100), invoiceDate: '2026-09-02' };
    const e = buildInvoiceCsv([drin, draussen], kunden, '2026-08-01', '2026-08-31');
    expect(e.anzahl).toBe(1);
    expect(e.csv).not.toContain('RE-2026-0002');
  });

  it('schreibt Zahlen im deutschen Format', () => {
    // Der Steuerberater öffnet die Datei in Excel mit deutscher Einstellung;
    // ein Punkt als Dezimaltrenner ergäbe dort Tausender.
    const e = buildInvoiceCsv([re('RE-2026-0001', 1234.5)], kunden, '2026-08-01', '2026-08-31');
    expect(e.csv).toContain('1234,50');
    expect(e.csv).toContain('20,00'); // USt-Satz in Prozent
  });

  it('schützt Felder mit Semikolon', () => {
    /**
     * Ein Kundenname wie „Huber; Sohn KG" würde die Spalten verschieben und
     * damit stillschweigend Beträge in die falschen Felder rutschen lassen.
     */
    const heikel = { ...re('RE-2026-0001', 100), customerName: 'Huber; Sohn KG' };
    const e = buildInvoiceCsv([heikel], [], '2026-08-01', '2026-08-31');
    expect(e.csv).toContain('"Huber; Sohn KG"');
  });

  it('benennt die Datei nach dem Zeitraum', () => {
    expect(invoiceCsvFilename('2026-08-01', '2026-08-31')).toBe(
      'Rechnungsausgangsbuch_2026-08-01_bis_2026-08-31.csv',
    );
  });
});

describe('Der Leistungszeitraum im Journal', () => {
  it('steht als eigene Spalte darin', async () => {
    /*
      Er entscheidet über die PERIODE, in die der Umsatz fällt — genau die
      Frage, die der Steuerberater an diese Datei stellt. Eine Rechnung vom
      2. Jänner über eine Leistung vom Dezember gehört in die
      Dezemberumsatzsteuer.

      Der Test hält die SPALTEN fest, nicht nur die Werte: eine verschobene
      Spalte fällt beim Einlesen nicht auf, sie landet nur im falschen Feld.
    */
    const r = buildInvoiceCsv(
      [
        {
          invoiceNumber: 'RE-2026-0001',
          invoiceDate: '2027-01-02',
          dueDate: '2027-01-16',
          leistungVon: '2026-12-03',
          leistungBis: '2026-12-19',
          customerName: 'Huber',
          projectNumber: 'B-001',
          totalNetto: 100,
          totalVat: 20,
          totalBrutto: 120,
          vatRate: 0.2,
          paymentStatus: 'Offen',
        } as never,
      ],
      [],
      '2027-01-01',
      '2027-01-31',
    );
    const [kopf, zeile] = r.csv.split('\n');
    expect(kopf.split(';')).toEqual([
      'Rechnungsnummer',
      'Rechnungsdatum',
      'Leistung von',
      'Leistung bis',
      'Fälligkeitsdatum',
      'Kunde',
      'UID-Nummer',
      'Baustelle',
      'Netto',
      'USt-Satz %',
      'USt-Betrag',
      'Reverse Charge',
      'Brutto',
      'Zahlungsstatus',
      'Bezahlt',
      'Offener Rest',
      'Storniert',
      'Stornogrund',
      /*
        Die Rechnungsart steht am ENDE. Eine Kanzlei ordnet die Spalten einmal
        beim Einrichten ihren Feldern zu; eine neue Spalte in der Mitte
        verschiebt jede Zuordnung danach.
      */
      'Rechnungsart',
      // Skonto (B7) — ebenfalls am Ende, aus demselben Grund.
      'Skonto',
      // Runde 3, G24: Bestellnummer und Rücklass, wieder hinten an.
      'Bestellnummer',
      'Rücklass (€)',
      'Rücklass fällig am',
      // A3 (24.10.2026): der Tag der Ablöse durch Bankgarantie, wieder hinten an.
      'Rücklass abgelöst am',
      // Durchsicht 09.11.2026: bezahlte Mahnspesen und Zinsen, wieder hinten an.
      'Mahnspesen und Zinsen bezahlt',
    ]);
    const felder = zeile.split(';');
    expect(felder[2]).toBe('03.12.2026');
    expect(felder[3]).toBe('19.12.2026');
  });

  it('sagt, was für ein Beleg es ist — und nennt Altbestand „einzel“', () => {
    /*
      „Netto" einer Schlussrechnung ist das Restentgelt nach Abzug der
      Anzahlungen. Das ist steuerlich richtig und nur erklärbar, wenn
      danebensteht, dass abgezogen wurde.
    */
    const r = buildInvoiceCsv(
      [
        { ...re('RE-2026-0001', 1000), art: 'anzahlung' },
        // Ohne Angabe: der Bestand vor Stufe 10.2 ist durchwegs eine
        // Einzelrechnung, und ein leeres Feld liesse offen, ob es fehlt.
        re('RE-2026-0002', 2000),
      ],
      [], '2026-01-01', '2026-12-31',
    );
    const [, erste, zweite] = r.csv.split('\n');
    // Seit 09.11.2026 steht hinter dem Rücklass noch die Spalte der Mahnspesen.
    expect(erste.split(';').slice(-7)[0]).toBe('anzahlung');
    expect(zweite.split(';').slice(-7)[0]).toBe('einzel');
  });

  /*
    DURCHSICHT 09.11.2026: bezahlte Mahnspesen und Zinsen begleichen die
    Mahnung, nicht die Rechnung — eigene Spalte, nicht unter „Bezahlt“.
  */
  it('führt bezahlte Mahnspesen und Zinsen in eigener Spalte, nicht unter „Bezahlt“', () => {
    const r = buildInvoiceCsv(
      [{ ...re('RE-2026-0001', 1000), totalBrutto: 1000, bezahltBetrag: 1000, mahnkostenBetrag: 13.16, paymentStatus: 'Bezahlt' }],
      [], '2026-01-01', '2026-12-31',
    );
    const [kopf, zeile] = r.csv.split('\n');
    const spalte = (name: string) => zeile.split(';')[kopf.split(';').indexOf(name)];
    expect(spalte('Bezahlt')).toBe('1000,00');
    expect(spalte('Offener Rest')).toBe('0,00');
    expect(spalte('Mahnspesen und Zinsen bezahlt')).toBe('13,16');
    expect(spalte('Zahlungsstatus')).toBe('Bezahlt');
  });

  it('führt einen Skonto getrennt vom Geld, das gekommen ist (B7)', () => {
    // 1.000 € Rechnung, 980 € überwiesen, 20 € Skonto: bezahlt 980, Rest 0, Skonto 20.
    const r = buildInvoiceCsv(
      [{ ...re('RE-2026-0001', 1000), totalBrutto: 1000, bezahltBetrag: 1000, skontoBetrag: 20, paymentStatus: 'Bezahlt' }],
      [], '2026-01-01', '2026-12-31',
    );
    const [kopf, zeile] = r.csv.split('\n');
    const spalte = (name: string) => zeile.split(';')[kopf.split(';').indexOf(name)];
    expect(spalte('Bezahlt')).toBe('980,00');
    expect(spalte('Offener Rest')).toBe('0,00');
    expect(spalte('Skonto')).toBe('20,00');
  });

  /*
    DIE ZAHLEN, WEGEN DERER DIE KANZLEI DIESE DATEI ÜBERHAUPT BEKOMMT. Ohne
    sie steht dort zu jeder Rechnung der volle Betrag als Forderung, auch wenn
    die Hälfte längst auf dem Konto ist.
  */
  it('führt Bezahltes und offenen Rest getrennt', () => {
    const teil = buildInvoiceCsv(
      [{ ...re('RE-2026-0001', 1000), totalBrutto: 1000, bezahltBetrag: 400 }],
      [], '2026-01-01', '2026-12-31',
    );
    const felder = teil.csv.split('\n')[1].split(';');
    expect(felder[14]).toBe('400,00');
    expect(felder[15]).toBe('600,00');
  });

  /*
    DER FALL, DEN EINE EINZELNE SPALTE NICHT AUSDRÜCKEN KÖNNTE: storniert und
    trotzdem bezahlt. Die Forderung ist weg, das Geld ist da — das ist ein
    Guthaben des Kunden und keine offene Position.
  */
  it('zeigt bei einer stornierten Rechnung mit Zahlung keinen offenen Rest', () => {
    const storno = buildInvoiceCsv(
      [{
        ...re('RE-2026-0001', 1000, 'Storniert'),
        totalBrutto: 1000,
        bezahltBetrag: 1000,
      }],
      [], '2026-01-01', '2026-12-31',
    );
    const felder = storno.csv.split('\n')[1].split(';');
    expect(felder[14]).toBe('1000,00');
    expect(felder[15]).toBe('0,00');
  });

  /*
    EINE SUMME UNTER DER FALSCHEN SPALTE IST SCHLIMMER ALS KEINE: sie sieht
    richtig aus. Bis zum 19.09.2026 stand die Nettosumme unter „UID-Nummer".
  */
  it('stellt die Summen unter ihre eigenen Spalten', () => {
    const e = buildInvoiceCsv(
      [re('RE-2026-0001', 100), re('RE-2026-0002', 200)],
      [], '2026-01-01', '2026-12-31',
    );
    const zeilen = e.csv.split('\n');
    const kopf = zeilen[0].split(';');
    const summe = zeilen[zeilen.length - 1].split(';');
    expect(summe[kopf.indexOf('Netto')]).toBe('300,00');
    expect(summe[kopf.indexOf('Brutto')]).toBe('360,00');
    expect(summe[kopf.indexOf('UID-Nummer')]).toBe('');
  });

  it('bleibt leer, wenn er nicht angegeben ist', async () => {
    // Altbestände tragen ihn nicht. Eine erfundene Angabe wäre schlimmer als
    // ein leeres Feld, das jemandem auffällt.
    const r = buildInvoiceCsv(
      [
        {
          invoiceNumber: 'RE-2026-0001',
          invoiceDate: '2026-09-01',
          dueDate: '2026-09-15',
          customerName: 'Huber',
          projectNumber: 'B-001',
          totalNetto: 100,
          totalVat: 20,
          totalBrutto: 120,
          vatRate: 0.2,
          paymentStatus: 'Offen',
        } as never,
      ],
      [],
      '2026-09-01',
      '2026-09-30',
    );
    const felder = r.csv.split('\n')[1].split(';');
    expect(felder[2]).toBe('');
    expect(felder[3]).toBe('');
  });
});

describe('Reverse Charge im Journal', () => {
  /**
   * Ein Feld über seinen SPALTENNAMEN holen, nicht über eine gezählte
   * Position.
   *
   * Beim Schreiben dieser Tests habe ich mich um eine Spalte verzählt — und
   * genau das passiert dem Nächsten auch, sobald eine Spalte dazukommt. Die
   * REIHENFOLGE hält der Kopfzeilentest weiter oben fest; hier geht es um die
   * Werte, und die sollen nicht an einer Zahl hängen.
   */
  function feld(csv: string, spalte: string): string {
    const [kopf, zeile] = csv.split('\n');
    const i = kopf.split(';').indexOf(spalte);
    expect(i).toBeGreaterThanOrEqual(0);
    return zeile.split(';')[i];
  }

  function zeile(inv: Record<string, unknown>) {
    const r = buildInvoiceCsv(
      [
        {
          invoiceNumber: 'RE-2026-0001',
          invoiceDate: '2026-09-10',
          dueDate: '2026-09-24',
          customerName: 'Baumeister Gruber',
          projectNumber: 'B-001',
          totalNetto: 1000,
          totalVat: 0,
          totalBrutto: 1000,
          vatRate: 0,
          paymentStatus: 'Offen',
          ...inv,
        } as never,
      ],
      [{ name: 'Baumeister Gruber', vatId: 'ATU99999999' } as never],
      '2026-09-01',
      '2026-09-30',
    );
    return r.csv;
  }

  it('steht als eigene Spalte da, nicht als Null im Steuersatz', () => {
    /*
      Beides ergibt 0,00 € und bedeutet etwas anderes: „0 %" ist ein
      Steuersatz, der Übergang der Steuerschuld ist ein anderer Umsatz, den
      der Steuerberater getrennt erklären muss. Wer die Fälle über eine Null
      zusammenlegt, kann sie im Nachhinein nicht mehr trennen.
    */
    const rc = zeile({ reverseCharge: true, customerVatId: 'ATU11112222' });
    const normal = zeile({ reverseCharge: false, vatRate: 0.2, totalVat: 200, totalBrutto: 1200 });
    expect(feld(rc, 'Reverse Charge')).toBe('ja');
    expect(feld(normal, 'Reverse Charge')).toBe('nein');
  });

  it('nimmt die auf der RECHNUNG festgehaltene UID, nicht die aktuelle', () => {
    // Die Stammdaten können sich seither geändert haben; auf dem Beleg, den
    // der Kunde bekommen hat, stand die eine.
    expect(feld(zeile({ reverseCharge: true, customerVatId: 'ATU11112222' }), 'UID-Nummer')).toBe(
      'ATU11112222',
    );
  });

  it('fällt ohne festgehaltene UID auf die Stammdaten zurück', () => {
    // Altbestände tragen sie nicht — dann ist die aus dem Kundenstamm besser
    // als ein leeres Feld.
    expect(feld(zeile({}), 'UID-Nummer')).toBe('ATU99999999');
  });
});

/* Runde 3, G24: Bestellnummer und Rücklass im Ausgangsbuch. */
describe('Bestellnummer und Rücklass im Ausgangsbuch', () => {
  it('stehen in den drei Spalten vor der Ablöse', () => {
    const r = buildInvoiceCsv(
      [{
        companyId: 'perl', invoiceNumber: 'RE-2026-1507', projectNumber: 'PR-2026-0193', customerName: 'CT Bau',
        invoiceDate: '2026-10-06', dueDate: '2026-10-20', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
        vatRate: 0.2, paymentStatus: 'Offen', bestellnummer: 'BE-4711',
        ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-10-06',
      } as never],
      [], '2026-10-01', '2026-10-31',
    );
    const zeile = r.csv.split('\n')[1].split(';');
    // Seit 09.11.2026 steht dahinter die Spalte der Mahnspesen.
    expect(zeile.slice(-5, -1)).toEqual(['BE-4711', '60,00', '06.10.2029', '']);
  });

  it('Gegenprobe: ohne Bestellnummer und Rücklass bleiben sie leer', () => {
    const r = buildInvoiceCsv(
      [{
        companyId: 'perl', invoiceNumber: 'RE-2026-1508', projectNumber: 'PR-2026-0193', customerName: 'CT Bau',
        invoiceDate: '2026-10-06', dueDate: '2026-10-20', totalNetto: 100, totalVat: 20, totalBrutto: 120,
        vatRate: 0.2, paymentStatus: 'Offen',
      } as never],
      [], '2026-10-01', '2026-10-31',
    );
    expect(r.csv.split('\n')[1].split(';').slice(-5, -1)).toEqual(['', '', '', '']);
  });

  /*
    A3 der Durchsicht vom 24.10.2026: der Tag der Ablöse durch Bankgarantie.
    Ab ihm ist der Rücklass fällig; „Rücklass fällig am“ bleibt der
    vereinbarte Tag wie auf der Rechnung.
  */
  it('nennt den Tag der Ablöse durch Bankgarantie in der letzten Spalte', () => {
    const rechnung = {
      companyId: 'perl', invoiceNumber: 'RE-2026-1509', projectNumber: 'PR-2026-0193', customerName: 'CT Bau',
      invoiceDate: '2026-10-06', dueDate: '2026-10-20', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
      vatRate: 0.2, paymentStatus: 'Offen',
      ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-10-06',
      ruecklassGarantieAm: '2026-11-15', ruecklassGarantieBank: 'Raiffeisen', ruecklassGarantieNr: 'G-1',
      ruecklassGarantieBis: '2029-10-06',
    };
    const r = buildInvoiceCsv([rechnung as never], [], '2026-10-01', '2026-10-31');
    const [kopf, zeile] = r.csv.split('\n').map((z) => z.split(';'));
    const feld = (name: string) => zeile[kopf.indexOf(name)];
    expect(feld('Rücklass abgelöst am')).toBe('15.11.2026');
    // Gleich bleibt: der vereinbarte Tag und der Betrag.
    expect(feld('Rücklass fällig am')).toBe('06.10.2029');
    expect(feld('Rücklass (€)')).toBe('60,00');
  });

  it('ein Deckungsrücklass, den die Schlussrechnung abgelöst hat, steht mit seinem Tag da (G-3)', () => {
    const zeile = (p: object) => {
      const r = buildInvoiceCsv([{
        companyId: 'perl', invoiceNumber: 'RE-2026-1511', projectNumber: 'PR-2026-0193', customerName: 'CT Bau', art: 'teil',
        invoiceDate: '2026-10-06', dueDate: '2026-10-20', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
        vatRate: 0.2, paymentStatus: 'Teilbezahlt',
        ruecklassArt: 'deckung', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2027-06-30', ...p,
      } as never], [], '2026-10-01', '2026-10-31');
      const [kopf, z] = r.csv.split('\n').map((x) => x.split(';'));
      return [z[kopf.indexOf('Rücklass fällig am')], z[kopf.indexOf('Rücklass abgelöst am')]];
    };
    expect(zeile({ ruecklassFaelligGestellt: '2026-12-01' })).toEqual(['30.06.2027', '01.12.2026']);
    expect(zeile({})).toEqual(['30.06.2027', '']);
  });

  it('die Gegenbuchung eines Stornos lässt die Ablöse leer, wie den übrigen Rücklass', () => {
    const r = buildInvoiceCsv(
      [{
        companyId: 'perl', invoiceNumber: 'RE-2026-1510', projectNumber: 'PR-2026-0193', customerName: 'CT Bau',
        invoiceDate: '2026-10-06', dueDate: '2026-10-20', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
        vatRate: 0.2, paymentStatus: 'Storniert', stornoAm: Date.parse('2026-10-20T10:00:00Z'),
        ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-10-06',
        ruecklassGarantieAm: '2026-10-10',
      } as never],
      [], '2026-10-01', '2026-10-31',
    );
    const [kopf, rechnung, gegen] = r.csv.split('\n').map((z) => z.split(';'));
    const spalte = kopf.indexOf('Rücklass abgelöst am');
    expect(rechnung[spalte]).toBe('10.10.2026');
    expect(gegen[kopf.indexOf('Storniert')]).toBe('Gegenbuchung');
    expect(gegen[spalte]).toBe('');
  });
});

/*
  DURCHSICHT 15.11.2026, G8: die Lücke an der Grenze zweier Exportzeiträume.
  September endet mit RE-2026-1049, Oktober beginnt mit RE-2026-1051 — die
  1050 meldete keiner der beiden Exporte. Gegenprobe: ohne die Nummern vor
  dem Zeitraum bleibt die Liste leer.
*/
describe('Lückenprüfung an der Grenze zum vorigen Zeitraum (G8)', () => {
  const okt = [{ invoiceNumber: 'RE-2026-1051' }, { invoiceNumber: 'RE-2026-1052' }];
  const vorher = ['RE-2026-1048', 'RE-2026-1049', 'RE-2026-1047'];

  it('meldet die fehlende Nummer zwischen dem vorigen Zeitraum und diesem', () => {
    expect(findeLuecken(okt, vorher)).toEqual(['RE-2026-1050']);
  });

  it('ältere Lücken meldet der Export ihres Zeitraums, nicht jeder spätere', () => {
    expect(findeLuecken(okt, ['RE-2026-1040', 'RE-2026-1050'])).toEqual([]);
  });

  it('ein anderes Jahr ist ein anderer Kreis', () => {
    expect(findeLuecken([{ invoiceNumber: 'RE-2027-1001' }], ['RE-2026-1049'])).toEqual([]);
  });

  // Bleibt gleich: ohne Nummern davor wie bisher.
  it('ohne Nummern davor: wie bisher', () => {
    expect(findeLuecken(okt)).toEqual([]);
    expect(findeLuecken([{ invoiceNumber: 'RE-2026-1051' }, { invoiceNumber: 'RE-2026-1053' }])).toEqual(['RE-2026-1052']);
  });
});

/* D3-C5 (Durchsicht 23.11.2026): die Zeiträume der Kanzlei mit einem Tipp. */
describe('exportZeitraum', () => {
  it('Vormonat, laufender Monat und das Quartal, in dem der Vormonat liegt', () => {
    expect(exportZeitraum('vormonat', '2026-12-24')).toEqual({ von: '2026-11-01', bis: '2026-11-30' });
    expect(exportZeitraum('monat', '2026-12-24')).toEqual({ von: '2026-12-01', bis: '2026-12-31' });
    expect(exportZeitraum('quartal', '2026-12-24')).toEqual({ von: '2026-10-01', bis: '2026-12-31' });
  });

  it('über den Jahreswechsel und im Schaltjahr', () => {
    expect(exportZeitraum('vormonat', '2027-01-05')).toEqual({ von: '2026-12-01', bis: '2026-12-31' });
    expect(exportZeitraum('quartal', '2027-01-05')).toEqual({ von: '2026-10-01', bis: '2026-12-31' });
    expect(exportZeitraum('quartal', '2027-04-10')).toEqual({ von: '2027-01-01', bis: '2027-03-31' });
    expect(exportZeitraum('quartal', '2027-05-10')).toEqual({ von: '2027-04-01', bis: '2027-06-30' });
    expect(exportZeitraum('vormonat', '2028-03-31')).toEqual({ von: '2028-02-01', bis: '2028-02-29' });
  });

  it('vorgewählt ist bis zum 15. der Vormonat, danach der laufende', () => {
    expect(exportVorwahl('2026-12-15')).toBe('vormonat');
    expect(exportVorwahl('2026-12-16')).toBe('monat');
  });
});

/* G-12: die Lückenprüfung folgt dem Nummernschema des Betriebs. */
describe('Lücken bei durchlaufender Zählung (G-12)', () => {
  const nr = (invoiceNumber: string) => ({ invoiceNumber });
  const DURCH = [{ ab: 2027, beginn: 1188, durchlaufend: true }];

  it('ein Kreis über die Jahre: Lücken auch am Jahreswechsel, benannt ohne Jahr', () => {
    expect(findeLuecken([nr('RE-1201'), nr('RE-1203')], ['RE-1199'], DURCH)).toEqual(['RE-1200', 'RE-1202']);
    expect(findeLuecken([nr('1201'), nr('1203')], [], DURCH)).toEqual(['1202']);
  });

  it('keine falsche Lücke im Jahr der Umstellung — die alten Nummern sind ihr eigener Kreis', () => {
    expect(findeLuecken([nr('RE-1188'), nr('RE-1189')], ['RE-2026-1187'], DURCH)).toEqual([]);
    expect(findeLuecken([nr('RE-2026-1186'), nr('RE-2026-1187'), nr('RE-1188')], [], DURCH)).toEqual([]);
  });

  it('bleibt gleich: ohne Einstellung zählt eine Nummer ohne Jahr zu keinem Kreis', () => {
    expect(findeLuecken([nr('ALT-5'), nr('ALT-9')])).toEqual([]);
    expect(findeLuecken([nr('RE-2026-1001'), nr('RE-2026-1003'), nr('RE-2027-1001')])).toEqual(['RE-2026-1002']);
  });
});
