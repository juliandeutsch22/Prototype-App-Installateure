// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  istMahnungInhalt, mahnungDateiname, mahnungInhalt, mahnungPdfAusInhalt, type MahnungOptionen,
} from '@/features/invoices/mahnungPdf';
import type { Company, Invoice } from '@/types';
import { mahnforderungAus } from '@/features/invoices/mahnung';

/** Wie die Rechnungsliste mahnt: erst der Inhalt, daraus das Schreiben. */
const buildMahnungPdf = (o: MahnungOptionen) => mahnungPdfAusInhalt(o.company, mahnungInhalt(o));

/**
 * Die Mahnung als Beleg.
 *
 * Sie geht an den Kunden — und was darauf steht, entscheidet, ob er zahlt
 * oder anruft. Geprüft wird der TEXTSTROM des PDFs: er enthält die
 * gezeichneten Wörter samt Koordinaten.
 */

const firma: Company = {
  id: 'perl',
  name: 'Perl Installationen GmbH',
  iban: 'AT12 3456 7890 1234 5678',
  bic: 'RZOOAT2L',
  vatId: 'ATU12345678',
  rates: { fach: 65, helper: 45, nightSurcharge: 0.5, emergencySurcharge: 1, vatRate: 0.2, dueDays: 14, mahnspesen: [0, 5, 15] },
} as Company;

const rechnung: Invoice = {
  id: 'r1',
  companyId: 'perl',
  invoiceNumber: 'RE-2026-0042',
  projectNumber: 'B-001',
  customerName: 'Baumeister Gruber',
  invoiceDate: '2026-08-20',
  dueDate: '2026-09-03',
  totalNetto: 1000,
  totalVat: 200,
  totalBrutto: 1200,
  paymentStatus: 'Überfällig',
} as Invoice;

/**
 * Beträge werden mit einem TOLERANTEN Muster geprüft.
 *
 * `Intl.NumberFormat('de-AT')` trennt Tausender in dieser Laufzeit mit einem
 * GESCHÜTZTEN LEERZEICHEN (U+00A0), nicht mit einem Punkt: „1 200,00". Das ist
 * nach ÖNORM A 1080 richtig, hängt aber an den Gebietsdaten der Umgebung — im
 * Browser des Betriebs kann dasselbe Dokument einen Punkt tragen.
 *
 * Der Test prüft deshalb den BETRAG, nicht das Trennzeichen. Er soll die
 * Rechenregel halten, nicht die Schreibweise einer fremden Bibliothek.
 */
const betrag = (n: string) => new RegExp(n.replace(/[.]/g, '.'));

async function text(o: Partial<Parameters<typeof buildMahnungPdf>[0]> = {}): Promise<string> {
  const blob = await buildMahnungPdf({
    company: firma,
    invoice: rechnung,
    stufe: 1,
    datum: '2026-09-20',
    frist: '2026-09-27',
    adresse: 'Bergweg 3, 2700 Wiener Neustadt',
    ...o,
  });
  // jsdom kennt `Blob.arrayBuffer()` in dieser Fassung noch nicht.
  return await new Promise<string>((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(String(leser.result));
    leser.onerror = () => fehler(leser.error);
    leser.readAsText(blob, 'latin1');
  });
}

describe('Rücklass (05.10.2026)', () => {
  const mitRuecklass = (bis: string) => ({
    ...rechnung, ruecklassArt: 'haft' as const, ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: bis,
  });

  it('steht da, solange er nicht fällig ist — gefordert wird nur der übrige Betrag', async () => {
    const s = await text({ invoice: mitRuecklass('2029-08-01') });
    expect(s).toContain('Haftrücklass, fällig am 01.08.2029');
    expect(s).toMatch(betrag('- 60,00'));
    expect(s).toMatch(betrag('1.140,00'));
  });

  it('Gegenprobe: ist er fällig, wird er mitgefordert', async () => {
    const s = await text({ invoice: mitRuecklass('2026-09-10') });
    expect(s).not.toContain('Haftrücklass');
    expect(s).toMatch(betrag('1.200,00'));
  });
});

describe('Was auf jeder Mahnung steht', () => {
  it('nennt die Rechnung, um die es geht', async () => {
    // Der Kunde soll ohne Suchen wissen, worum es geht.
    const s = await text();
    expect(s).toContain('RE-2026-0042');
    expect(s).toContain('20.08.2026'); // Rechnungsdatum
    expect(s).toContain('03.09.2026'); // urspruengliches Zahlungsziel
  });

  it('nennt den Betrag und die neue Frist', async () => {
    const s = await text();
    expect(s).toMatch(betrag('1.200,00'));
    expect(s).toContain('27.09.2026');
  });

  it('trägt die Bankverbindung und den Verwendungszweck', async () => {
    // Ohne sie muss der Kunde die alte Rechnung heraussuchen — genau die, die
    // er nicht findet.
    const s = await text();
    expect(s).toContain('AT12 3456 7890 1234 5678');
    expect(s).toContain('Verwendungszweck');
  });

  it('sagt, dass eine überschnittene Zahlung sie gegenstandslos macht', async () => {
    /*
      Zwischen Ausdrucken und Eintreffen liegen Tage, und in dieser Zeit
      zahlen die meisten. Ohne diesen Satz bekommt jemand eine Mahnung für
      etwas, das er längst überwiesen hat — und ruft verärgert an.
    */
    expect(await text()).toContain('gegenstandslos');
  });

  it('weist KEINE Umsatzsteuer aus', async () => {
    /*
      Eine Mahnung ist keine Leistung; sie fordert nur, was die Rechnung
      bereits ausgewiesen hat. Stünde hier Steuer, schuldete der Betrieb sie
      kraft Rechnungslegung.
    */
    const s = await text();
    expect(s).not.toContain('USt');
    expect(s).not.toContain('Umsatzsteuer');
  });
});

describe('Die Stufen unterscheiden sich', () => {
  it('die erste nimmt an, dass es übersehen wurde', async () => {
    const s = await text({ stufe: 1 });
    expect(s).toContain('Zahlungserinnerung');
    expect(s).not.toContain('Letzte Mahnung');
  });

  it('die dritte kündigt an, dass es aus der Hand geht', async () => {
    const s = await text({ stufe: 3 });
    expect(s).toContain('Letzte Mahnung');
    expect(s).toContain('aus der Hand');
  });
});

describe('Mahnspesen', () => {
  it('stehen nur da, wenn welche festgelegt sind', async () => {
    // Stufe 1 ist im Beispiel mit 0 hinterlegt — dann keine Zeile.
    const ohne = await text({ stufe: 1 });
    expect(ohne).not.toContain('Mahnspesen');
  });

  it('werden zum offenen Betrag addiert', async () => {
    // Stufe 2: 5 € Spesen auf 1.200 € — der offene Betrag ist 1.205 €.
    const s = await text({ stufe: 2 });
    expect(s).toContain('Mahnspesen');
    expect(s).toMatch(betrag('1.205,00'));
  });

  it('bleiben weg, wenn der Betrieb nichts hinterlegt hat', async () => {
    const ohne = await text({
      stufe: 3,
      company: { ...firma, rates: { ...firma.rates!, mahnspesen: undefined } },
    });
    expect(ohne).not.toContain('Mahnspesen');
    expect(ohne).toMatch(betrag('1.200,00'));
  });
});

describe('Verzugszinsen (B7)', () => {
  const zinsen = { art: 'berechnet', satz: 10.73, tage: 30, betrag: 10.58, grundlage: '§ 456 UGB' } as const;

  it('stehen mit Satz, Tagen und Grundlage da und zählen zum offenen Betrag', async () => {
    // 1.200 € + 5 € Spesen + 10,58 € Zinsen = 1.215,58 €
    const s = await text({ stufe: 2, zinsen });
    expect(s).toContain('Verzugszinsen 10,73 % p. a., 30 Tage');
    expect(s).toMatch(betrag('10,58'));
    expect(s).toMatch(betrag('1.215,58'));
  });

  it('sagt, ab wann gerechnet wird, wenn der Satz davor fehlt', async () => {
    const s = await text({ stufe: 2, zinsen: { ...zinsen, ab: '2026-07-01' } });
    expect(s).toContain('30 Tage ab 01.07.2026');
  });

  it('über zwei Halbjahre: eine Zeile je Satz und Zeitraum (G30)', async () => {
    const s = await text({
      stufe: 2,
      zinsen: {
        ...zinsen, satz: 10.73, tage: 122, betrag: 43.03,
        abschnitte: [
          { von: '2026-06-04', bis: '2026-06-30', satz: 11.2, tage: 27 },
          { von: '2026-07-01', bis: '2026-10-03', satz: 10.73, tage: 95 },
        ],
      },
    });
    expect(s).toContain('Verzugszinsen, 122 Tage \\(§ 456 UGB\\)');
    expect(s).toContain('11,2 % p. a. vom 04.06.2026 bis 30.06.2026, 27 Tage');
    expect(s).toContain('10,73 % p. a. vom 01.07.2026 bis 03.10.2026, 95 Tage');
    expect(s).toMatch(betrag('43,03'));
  });

  it('bleiben weg, wenn keine berechnet sind — auch wenn sie fehlen', async () => {
    for (const z of [undefined, { art: 'keine' } as const, { art: 'fehlt' } as const]) {
      const s = await text({ stufe: 2, zinsen: z });
      expect(s).not.toContain('Verzugszinsen');
      expect(s).toMatch(betrag('1.205,00'));
    }
  });
});

describe('Mahnkosten je Kundenart', () => {
  it('an Firmenkunden steht die Pauschale nach § 458 UGB statt der Spesen', async () => {
    const s = await text({
      stufe: 2,
      unternehmer: true,
      company: { ...firma, rates: { ...firma.rates!, pauschale458: true } },
    });
    expect(s).toContain('Pauschale für Betreibungskosten');
    expect(s).not.toContain('Mahnspesen');
    expect(s).toMatch(betrag('1.240,00'));
  });

  it('an Privatkunden gelten deren eigene Spesen', async () => {
    const s = await text({
      stufe: 2,
      company: { ...firma, rates: { ...firma.rates!, mahnspesenVerbraucher: [0, 3, 5], pauschale458: true } },
    });
    expect(s).not.toContain('Pauschale');
    expect(s).toMatch(betrag('1.203,00'));
  });
});

describe('Nach einer Teilzahlung', () => {
  /*
    GEFUNDEN BEIM NEUGESTALTEN DER BELEGE: die Zeile „Bereits bezahlt" trug
    ein typografisches Minus (U+2212). Das gibt es in der Standardschrift des
    PDFs nicht — jsPDF schrieb die Zeile dann in einer anderen Kodierung, und
    auf dem Papier stand „"  4 0 0 , 0 0". Geprüft wird deshalb, dass der
    Betrag als gewöhnlicher Text im Dokument steht.
  */
  const angezahlt = { ...rechnung, paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 } as Invoice;

  it('nennt die Zahlung lesbar und rechnet den Rest', async () => {
    const s = await text({ invoice: angezahlt });
    expect(s).toContain('Bereits bezahlt');
    expect(s).toMatch(/\(- 400,00 /);
    expect(s).toMatch(betrag('800,00'));
  });
});

describe('Der Dateiname', () => {
  it('sagt, was drin ist', () => {
    // Nicht „download.pdf" im Ordner des Kunden.
    expect(mahnungDateiname(rechnung, 1)).toBe('Zahlungserinnerung_RE-2026-0042.pdf');
    expect(mahnungDateiname(rechnung, 3)).toBe('Letzte_Mahnung_RE-2026-0042.pdf');
  });
});

describe('Gespeicherter Inhalt (seit 10.10.2026)', () => {
  const blobText = (blob: Blob) => new Promise<string>((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(String(leser.result));
    leser.onerror = () => fehler(leser.error);
    leser.readAsText(blob, 'latin1');
  });
  // Ohne Erstellungszeitpunkt und Dokumentkennung: die ändern sich bei jedem Druck.
  const ohneZeit = (t: string) => t.replace(/\/CreationDate \([^)]*\)/g, '').replace(/\/ID \[[^\]]*\]/g, '');
  const optionen = {
    company: firma,
    invoice: { ...rechnung, bezahltBetrag: 200 } as Invoice,
    stufe: 2 as const,
    datum: '2026-09-20',
    frist: '2026-09-27',
    adresse: 'Bergweg 3, 2700 Wiener Neustadt',
    zinsen: { art: 'berechnet' as const, satz: 9.58, tage: 17, betrag: 4.46, ab: '2026-09-04', grundlage: '§ 456 UGB' as const },
    unternehmer: true,
  };

  it('aus dem gespeicherten Inhalt entsteht dasselbe Schreiben wie beim Mahnen', async () => {
    const gespeichert = JSON.parse(JSON.stringify(mahnungInhalt(optionen)));
    expect(istMahnungInhalt(gespeichert)).toBe(true);
    const damals = await blobText(await buildMahnungPdf(optionen));
    const nachdruck = await blobText(await mahnungPdfAusInhalt(firma, gespeichert));
    expect(ohneZeit(nachdruck)).toBe(ohneZeit(damals));
    expect(gespeichert).toMatchObject({
      stufe: 2, titel: 'Mahnung', fristSatz: 'Wir setzen eine Frist bis 27.09.2026.',
      empfaenger: { name: 'Baumeister Gruber', adresse: 'Bergweg 3, 2700 Wiener Neustadt' },
      rechnung: { nummer: 'RE-2026-0042', baustelle: 'B-001' },
    });
  });

  it('Gegenprobe: neu gerechnet nach einer Zahlung käme ein anderes Schreiben heraus — der Inhalt hält das alte', async () => {
    const gespeichert = mahnungInhalt(optionen);
    const spaeter = mahnungInhalt({ ...optionen, invoice: { ...optionen.invoice, bezahltBetrag: 900 } as Invoice });
    expect(spaeter.offen).not.toBe(gespeichert.offen);
    const nachdruck = await blobText(await mahnungPdfAusInhalt(firma, gespeichert));
    expect(nachdruck).toContain('- 200,00');
    expect(nachdruck).not.toContain('- 900,00');
  });

  // Durchsicht 09.11.2026: die Zinsen als Zahl — daran misst sich ein Eingang „Mahnkosten“.
  it('hält Kosten und Zinsen als Zahlen fest, und sie ergeben mit dem Rest den offenen Betrag', () => {
    const i = mahnungInhalt(optionen);
    expect(i.zinsen).toBe(4.46);
    expect(i.kosten).toBeGreaterThan(0);
    expect(mahnforderungAus(i)).toBe(Math.round((i.kosten + 4.46) * 100) / 100);
    expect(mahnungInhalt({ ...optionen, zinsen: undefined }).zinsen).toBe(0);
  });

  it('Gegenprobe: ein unvollständiger Inhalt gilt nicht als druckbar', () => {
    const voll = mahnungInhalt(optionen) as unknown as Record<string, unknown>;
    expect(istMahnungInhalt(null)).toBe(false);
    for (const feld of ['stufe', 'titel', 'fristSatz', 'empfaenger', 'rechnung', 'zeilen', 'offen']) {
      const { [feld]: _weg, ...rest } = voll;
      void _weg;
      expect(istMahnungInhalt(rest), feld).toBe(false);
    }
    expect(istMahnungInhalt({ ...voll, stufe: 4 })).toBe(false);
  });
});

/* E-B9 — Gegenprobe: ohne `zustellung` steht im Fenster die Anschrift des Kunden. */
describe('Mahnung über die Hausverwaltung', () => {
  const zustellung = { name: 'Muster Hausverwaltung', anschrift: 'Ring 1, 1010 Wien' };

  it('Kunde, p. A. und Zustellanschrift im Fenster; wer schuldet, steht mit seiner Anschrift darunter', async () => {
    const s = await text({ zustellung });
    expect(s).toContain('p. A. Muster Hausverwaltung');
    expect(s).toContain('1010 Wien');
    expect(s).toContain('Leistungsempfänger: Baumeister Gruber, Bergweg 3, 2700 Wiener Neustadt');
  });

  it('gespeichert wird sie mit — der Nachdruck geht an dieselbe Stelle', () => {
    expect(mahnungInhalt({ company: firma, invoice: rechnung, stufe: 1, datum: '2026-09-20', frist: '2026-09-27', adresse: 'Bergweg 3', zustellung }).empfaenger.zustellung)
      .toEqual(zustellung);
  });

  it('bleibt gleich: ohne Zustellung kein „p. A.“', async () => {
    const s = await text();
    expect(s).not.toContain('p. A.');
    expect(s).not.toContain('Leistungsempfänger');
  });
});
