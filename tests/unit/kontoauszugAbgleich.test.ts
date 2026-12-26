import { describe, it, expect } from 'vitest';
import {
  abgleichen, geldAuf, namePasstZu, nichtZugeordnet, nummerImText, nummernImText, zuordnungFehler,
  type AbgleichRechnung, type FruehereZahlung,
} from '@/features/invoices/kontoauszugAbgleich';
import type { BankBuchung } from '@/features/invoices/kontoauszugLesen';

/*
  DER ABGLEICH (F13): Vorschläge mit denselben Regeln wie der Zahlungsdialog —
  Rechnungsnummer vor Betrag und Name, Skonto in der Frist, Teilzahlung,
  Mahnkosten nach dem Rest, Guthaben nicht vorgewählt, Sammelüberweisung,
  doppelt Erfasstes erkannt. Jeder Fall hat seine Gegenprobe: knapp daneben
  ergibt den anderen Vorschlag.
*/

const rechnung = (n: number, rest: Partial<AbgleichRechnung> = {}): AbgleichRechnung => ({
  id: `r${n}`,
  invoiceNumber: `RE-2026-${1000 + n}`,
  customerName: 'Maria Huber',
  invoiceDate: `2026-10-${String(n).padStart(2, '0')}`,
  totalBrutto: 120,
  bezahltBetrag: 0,
  paymentStatus: 'Offen',
  skontoBetrag: 0,
  mahnkostenBetrag: 0,
  mahnstufe: 0,
  ...rest,
});

let stelle = 0;
const buchung = (betrag: number, zweck: string, rest: Partial<BankBuchung> = {}) => ({
  buchung: { stelle: ++stelle, buchungstag: '2026-11-10', betrag, zweck, ...rest },
  kennung: `k${stelle}`.padEnd(64, '0'),
});

describe('Die Rechnungsnummer im Verwendungszweck', () => {
  it('findet sie ganz, mit anderen Trennern oder ohne', () => {
    expect(nummerImText('RE-2026-1001', 'RE-2026-1001 / B-2026-0007')).toBe(2);
    expect(nummerImText('RE-2026-1001', 're 2026 1001')).toBe(2);
    expect(nummerImText('RE-2026-1001', 'RE20261001')).toBe(2);
    expect(nummerImText('RE-2026-1001', 'Rechnung RE/2026/1001 danke')).toBe(2);
    expect(nummerImText('RE-2026-1001', 'Rechnung 2026-1001')).toBe(1);
  });
  it('Gegenprobe: eine längere Nummer oder ein anderes Jahr ist es nicht', () => {
    expect(nummerImText('RE-2026-1001', 'RE-2026-10012')).toBe(0);
    expect(nummerImText('RE-2026-1001', 'RE-2025-1001')).toBe(0);
    // Ein fremder Vorsatz davor: nur noch Jahr und Nummer — die schwächere Stufe.
    expect(nummerImText('RE-2026-1001', 'XRE-2026-1001')).toBe(1);
    expect(nummerImText('RE-2026-1001', '1001')).toBe(0);
  });
  it('Kandidaten für Nummern, die nicht unter den offenen sind', () => {
    expect(nummernImText('Zahlung RE 2026 1050 und 2026-1051', 'RE')).toEqual(
      ['RE-2026-1050', '2026-1050', 'RE-2026-1051', '2026-1051'],
    );
  });
});

describe('Der Name', () => {
  it('ein kennzeichnender Namensteil genügt; Füllwörter zählen nicht', () => {
    expect(namePasstZu('Maria Huber', { name: 'HUBER MARIA', zweck: '' })).toBe(true);
    expect(namePasstZu('Bau Meier GmbH', { zweck: 'Gutschrift MEIER GESMBH AT61…' })).toBe(true);
    expect(namePasstZu('Bau Meier GmbH', { name: 'Bau Gruber GmbH', zweck: '' })).toBe(false);
  });
});

describe('Ein Eingang mit Rechnungsnummer', () => {
  it('genau der offene Betrag gleicht aus und ist vorgewählt', () => {
    const [v] = abgleichen([buchung(120, 'RE-2026-1001')], [rechnung(1)]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ rechnungId: 'r1', betrag: 120, skonto: 0, mahnkosten: 0 }] });
  });

  it('in der Skontofrist: Zahlung und Skonto', () => {
    const r = rechnung(1, { skontoProzent: 2, skontoBis: '2026-11-14' });
    const [v] = abgleichen([buchung(117.6, 'RE-2026-1001')], [r]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ betrag: 117.6, skonto: 2.4 }] });
  });

  it('Gegenprobe: nach der Frist eine Teilzahlung — mit dem Hinweis auf den verpassten Skonto', () => {
    const r = rechnung(1, { skontoProzent: 2, skontoBis: '2026-11-05' });
    const [v] = abgleichen([buchung(117.6, 'RE-2026-1001')], [r]);
    expect(v.stufe).toBe('passt');
    expect(v.teile).toEqual([{ rechnungId: 'r1', betrag: 117.6, skonto: 0, mahnkosten: 0 }]);
    expect(v.hinweise.join(' ')).toMatch(/offen bleiben €\s2,40/);
    expect(v.hinweise.join(' ')).toMatch(/Skonto wäre bis 05\.11\.2026 möglich gewesen/);
  });

  it('Zahlbetrag ohne Rücklass gleicht den übrigen Teil aus, der Rücklass bleibt offen', () => {
    const r = rechnung(1, { totalBrutto: 1000, ruecklassBetrag: 50 });
    const [v] = abgleichen([buchung(950, 'RE-2026-1001')], [r]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ betrag: 950, skonto: 0 }] });
    expect(v.hinweise[0]).toMatch(/Rücklass von €\s50,00 bleibt offen/);
  });

  it('mehr als offen nach einer Mahnung: Rechnung und Mahnkosten', () => {
    const r = rechnung(1, { mahnstufe: 2, mahnforderung: 13.16, paymentStatus: 'Überfällig' });
    const [v] = abgleichen([buchung(133.16, 'RE-2026-1001')], [r]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ betrag: 120, skonto: 0, mahnkosten: 13.16 }] });
  });

  it('Gegenprobe: was über Rest und Mahnkosten hinausgeht, würde Guthaben — nicht vorgewählt', () => {
    const r = rechnung(1, { mahnstufe: 2, mahnforderung: 13.16 });
    const [v] = abgleichen([buchung(150, 'RE-2026-1001')], [r]);
    expect(v.stufe).toBe('pruefen');
    expect(v.teile).toEqual([{ rechnungId: 'r1', betrag: 136.84, skonto: 0, mahnkosten: 13.16 }]);
    expect(v.grund).toMatch(/€\s16,84 mehr .* Guthaben/);
  });

  it('auf eine schon bezahlte oder stornierte Rechnung: prüfen', () => {
    const bezahlt = rechnung(1, { bezahltBetrag: 120, paymentStatus: 'Bezahlt' });
    const storniert = rechnung(2, { paymentStatus: 'Storniert' });
    const [a, b] = abgleichen([buchung(120, 'RE-2026-1001'), buchung(120, 'RE-2026-1002')], [bezahlt, storniert]);
    expect(a.stufe).toBe('pruefen');
    expect(a.grund).toMatch(/schon bezahlt/);
    expect(b.stufe).toBe('pruefen');
    expect(b.grund).toMatch(/storniert/);
  });

  it('zwei Teilzahlungen in einer Datei: die zweite sieht den Rest nach der ersten', () => {
    const [a, b] = abgleichen([buchung(50, 'RE-2026-1001'), buchung(70, 'RE-2026-1001')], [rechnung(1)]);
    expect(a.hinweise[0]).toMatch(/offen bleiben €\s70,00/);
    expect(b).toMatchObject({ stufe: 'passt', grund: 'Gleicht RE-2026-1001 aus.' });
  });

  it('schon von Hand erfasst (gleiche Rechnung, gleicher Tag, gleicher Betrag): erledigt, nicht noch einmal', () => {
    const [v] = abgleichen([buchung(120, 'RE-2026-1001')], [rechnung(1)], [{ invoiceId: 'r1', datum: '2026-11-10', betrag: 120 }]);
    expect(v).toMatchObject({ stufe: 'erledigt', teile: [] });
  });

  it('Gegenprobe: ein erfasster Eingang an einem anderen Tag hält den Vorschlag nicht auf', () => {
    const [v] = abgleichen([buchung(120, 'RE-2026-1001')], [rechnung(1)], [{ invoiceId: 'r1', datum: '2026-11-09', betrag: 120 }]);
    expect(v.stufe).toBe('passt');
  });

  it('schon verbucht (dieselbe Bewegung): erledigt', () => {
    const e = buchung(120, 'RE-2026-1001');
    const [v] = abgleichen([e], [rechnung(1)], [], new Map([[e.kennung, {}]]));
    expect(v).toMatchObject({ stufe: 'erledigt', grund: 'Diese Bewegung ist schon verbucht.' });
  });

  it('G6: nur teilweise zugeordnet verbucht — der Rest steht an der Bewegung, verbucht wird sie nicht noch einmal', () => {
    const e = buchung(1000, 'RE-2026-1001');
    const schon = new Map([[e.kennung, { rest: 400 }]]);
    const [v] = abgleichen([e], [rechnung(1)], [], schon);
    expect(v).toMatchObject({ stufe: 'erledigt', teile: [] });
    expect(v.grund).toMatch(/^Verbucht sind €\s600,00; €\s400,00 sind keiner Rechnung zugeordnet/);
    // Der Rest ist inzwischen von Hand erfasst: nichts mehr zu tun. Ein Eingang vom Vortag zählt dafür nicht.
    const [danach] = abgleichen([e], [rechnung(1)], [{ invoiceId: 'r2', datum: '2026-11-10', betrag: 400 }], schon);
    expect(danach.grund).toBe('Diese Bewegung ist schon verbucht.');
    const [vortag] = abgleichen([e], [rechnung(1)], [{ invoiceId: 'r2', datum: '2026-11-09', betrag: 400 }], schon);
    expect(vortag.grund).toMatch(/keiner Rechnung zugeordnet/);
  });
});

describe('Sammelüberweisung', () => {
  it('passt die Summe, gleicht sie jede Rechnung aus', () => {
    const [v] = abgleichen([buchung(240, 'RE-2026-1001 RE-2026-1002')], [rechnung(1), rechnung(2)]);
    expect(v.stufe).toBe('passt');
    expect(v.teile.map((t) => [t.rechnungId, t.betrag])).toEqual([['r1', 120], ['r2', 120]]);
  });
  it('mit Skonto auf beiden', () => {
    const s = { skontoProzent: 2, skontoBis: '2026-11-14' };
    const [v] = abgleichen([buchung(235.2, 'RE-2026-1001, RE-2026-1002')], [rechnung(1, s), rechnung(2, s)]);
    expect(v.stufe).toBe('passt');
    expect(v.teile.map((t) => [t.betrag, t.skonto])).toEqual([[117.6, 2.4], [117.6, 2.4]]);
  });
  it('Gegenprobe: passt die Summe nicht, der Reihe nach als Vorschlag zum Prüfen', () => {
    const [v] = abgleichen([buchung(200, 'RE-2026-1001 RE-2026-1002')], [rechnung(1), rechnung(2)]);
    expect(v.stufe).toBe('pruefen');
    expect(v.teile.map((t) => t.betrag)).toEqual([120, 80]);
  });
});

describe('Ohne Rechnungsnummer', () => {
  it('Betrag und Name eindeutig: Vorschlag zum Prüfen, nicht vorgewählt', () => {
    const andere = rechnung(2, { customerName: 'Bau Meier GmbH' });
    const [v] = abgleichen([buchung(120, 'Danke', { name: 'HUBER MARIA' })], [rechnung(1), andere]);
    expect(v.stufe).toBe('pruefen');
    expect(v.teile[0].rechnungId).toBe('r1');
    expect(v.grund).toMatch(/Betrag und Name passen/);
  });
  it('nur der Betrag, aber eindeutig: Vorschlag zum Prüfen', () => {
    const [v] = abgleichen([buchung(120, 'Danke', { name: 'Unbekannt' })], [rechnung(1), rechnung(2, { totalBrutto: 99 })]);
    expect(v.stufe).toBe('pruefen');
    expect(v.grund).toMatch(/nur der Betrag/);
  });
  it('Gegenprobe: mehrdeutig oder unbekannt bleibt ohne Zuordnung — sichtbar, nicht geraten', () => {
    const [a, b] = abgleichen(
      [buchung(120, 'Danke', { name: 'Unbekannt' }), buchung(55.55, 'Privat')],
      [rechnung(1), rechnung(2, { customerName: 'Bau Meier GmbH' })],
    );
    expect(a).toMatchObject({ stufe: 'offen', teile: [] });
    expect(a.grund).toMatch(/passt zu 2 offenen Rechnungen/);
    expect(b).toMatchObject({ stufe: 'offen', teile: [] });
  });
});

describe('Die Zuordnung von Hand', () => {
  const b = { betrag: 100 };
  it('was nicht zugeordnet ist, bleibt sichtbar', () => {
    expect(nichtZugeordnet(b, [{ rechnungId: 'r1', betrag: 60, skonto: 5, mahnkosten: 10 }])).toBe(30);
  });
  it('mehr als eingegangen, ohne Rechnung, doppelt oder leer wird nicht angenommen', () => {
    expect(zuordnungFehler(b, [{ rechnungId: 'r1', betrag: 90, skonto: 0, mahnkosten: 20 }])).toMatch(/mehr als eingegangen/);
    expect(zuordnungFehler(b, [{ rechnungId: '', betrag: 10, skonto: 0, mahnkosten: 0 }])).toMatch(/Rechnung wählen/);
    expect(zuordnungFehler(b, [
      { rechnungId: 'r1', betrag: 10, skonto: 0, mahnkosten: 0 }, { rechnungId: 'r1', betrag: 10, skonto: 0, mahnkosten: 0 },
    ])).toMatch(/nur einmal/);
    expect(zuordnungFehler(b, [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 0 }])).toMatch(/ohne Betrag/);
  });
  it('Skonto zählt nicht als Geld: 100 € Eingang mit 2 € Skonto geht', () => {
    expect(zuordnungFehler(b, [{ rechnungId: 'r1', betrag: 100, skonto: 2, mahnkosten: 0 }])).toBeNull();
  });
});

/*
  ABBUCHUNGEN (Nacharbeit F13): eine Rückzahlung gehört zu einem Guthaben
  (überzahlt oder storniert und bezahlt) und wird gebucht wie im
  Zahlungsdialog — als negativer Eingang. Vorgewählt nur über die Nummer;
  was kein Guthaben betrifft, ist „nicht Rechnungen betreffend“.
*/
describe('Abbuchungen', () => {
  const ab = (betrag: number, zweck: string, rest: Partial<BankBuchung> = {}) => buchung(betrag, zweck, { ausgang: true, ...rest });
  const ueberzahlt = (n: number, mehr: number, rest: Partial<AbgleichRechnung> = {}) =>
    rechnung(n, { bezahltBetrag: 120 + mehr, paymentStatus: 'Überzahlt', ...rest });

  it('Nummer im Zweck, genau das Guthaben: Rückzahlung, vorgewählt', () => {
    const [v] = abgleichen([ab(30, 'Rückzahlung RE-2026-1001')], [ueberzahlt(1, 30)]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 30 }] });
  });

  it('über die Nummer der Stornorechnung: das Guthaben der stornierten Rechnung', () => {
    const storniert = rechnung(1, { paymentStatus: 'Storniert', bezahltBetrag: 120, stornoNummer: 'RE-2026-1050' });
    const [v] = abgleichen([ab(120, 'Gutschrift zu RE-2026-1050')], [storniert]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ rueckzahlung: 120 }] });
  });

  it('weniger als das Guthaben: Teil zurück, mit Hinweis; mehr: prüfen, Rest ohne Zuordnung', () => {
    const [a] = abgleichen([ab(10, 'RE-2026-1001')], [ueberzahlt(1, 30)]);
    expect(a.stufe).toBe('passt');
    expect(a.hinweise[0]).toMatch(/Guthaben bleibt €\s20,00/);
    const [b] = abgleichen([ab(50, 'RE-2026-1001')], [ueberzahlt(1, 30)]);
    expect(b).toMatchObject({ stufe: 'pruefen', teile: [{ rueckzahlung: 30 }] });
    expect(b.hinweise[0]).toMatch(/€\s20,00 bleiben ohne Zuordnung/);
  });

  it('Gegenprobe: Nummer im Zweck, aber kein Guthaben — keine Rückzahlung zu buchen', () => {
    const [v] = abgleichen([ab(30, 'RE-2026-1001')], [rechnung(1)]);
    expect(v).toMatchObject({ stufe: 'offen', teile: [] });
  });

  it('ohne Nummer: Betrag und Name eines Guthabens — prüfen; sonst nicht Rechnungen betreffend', () => {
    const [a, b] = abgleichen(
      [ab(30, 'Danke', { name: 'Maria Huber' }), ab(1450, 'Rechnung 4711 Großhandel', { name: 'Frauenthal Handel' })],
      [ueberzahlt(1, 30)],
    );
    expect(a).toMatchObject({ stufe: 'pruefen', teile: [{ rueckzahlung: 30 }] });
    expect(a.grund).toMatch(/Betrag und Name passen/);
    expect(b).toMatchObject({ stufe: 'fremd', teile: [] });
  });

  it('schon erfasste Rückzahlung (gleiche Rechnung, Tag, Betrag) und schon verbuchte Bewegung: erledigt', () => {
    const [a] = abgleichen([ab(30, 'RE-2026-1001')], [ueberzahlt(1, 30)], [{ invoiceId: 'r1', datum: '2026-11-10', betrag: -30 }]);
    expect(a.stufe).toBe('erledigt');
    const e = ab(30, 'RE-2026-1001');
    const [b] = abgleichen([e], [ueberzahlt(1, 30)], [], new Map([[e.kennung, {}]]));
    expect(b.stufe).toBe('erledigt');
  });

  it('ein Eingang und eine Rückzahlung derselben Datei greifen ineinander', () => {
    // Erst 150 € auf eine 120-€-Rechnung (Guthaben 30), dann die Rückzahlung der 30 €.
    const [ein, aus] = abgleichen(
      [buchung(150, 'RE-2026-1001'), ab(30, 'RE-2026-1001', { buchungstag: '2026-11-12' })],
      [rechnung(1)],
    );
    expect(ein.stufe).toBe('pruefen');
    expect(aus).toMatchObject({ stufe: 'passt', teile: [{ rueckzahlung: 30 }] });
  });

  it('Zuordnung von Hand: nur Rückzahlungen, nicht mehr als das Guthaben', () => {
    const r = ueberzahlt(1, 30);
    expect(zuordnungFehler({ betrag: 40, ausgang: true }, [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 40 }], [r]))
      .toMatch(/€\s30,00 Guthaben/);
    expect(zuordnungFehler({ betrag: 40, ausgang: true }, [{ rechnungId: 'r1', betrag: 40, skonto: 0, mahnkosten: 0 }], [r]))
      .toMatch(/Rückzahlung/);
    expect(zuordnungFehler({ betrag: 40, ausgang: true }, [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 30 }], [r])).toBeNull();
    expect(nichtZugeordnet({ betrag: 40, ausgang: true }, [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 30 }])).toBe(10);
    // Bleibt gleich: beim Eingang ist eine Rückzahlung kein Teil.
    expect(zuordnungFehler({ betrag: 40 }, [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 10 }])).toMatch(/Abbuchung/);
  });
});

/*
  G-1 (Durchsicht 23.11.2026): ein Datum oder eine fremde Kennung aus Jahr und
  vierstelliger Zahl im Zweck („20261015-000123“, „AN-2026-1112“) sah aus wie
  eine Rechnungsnummer ohne Vorsatz und wählte die Rechnung eines fremden
  Kunden vor. Hauptregel: ein Treffer ohne Buchstaben-Vorsatz ist nur
  vorgewählt, wenn der Betrag passt; die achtstellige Folge ohne Trenner,
  die ein gültiges Datum ist, zählt nicht als Nummer.
*/
describe('G-1: Nummer ohne Vorsatz, Datum und fremde Kennung im Zweck', () => {
  const huber = rechnung(15, { id: 'huber', invoiceNumber: 'RE-2026-1015', customerName: 'Huber GmbH', totalBrutto: 1200 });
  const maier = rechnung(20, { id: 'maier', invoiceNumber: 'RE-2026-1100', customerName: 'Maier Anna', totalBrutto: 480 });

  it('Datum als Referenz der Banksoftware: nicht vorgewählt auf die fremde Rechnung, sondern Betrag und Name zum Prüfen', () => {
    const [v] = abgleichen([buchung(480, 'Rechnung Bad 20261015-000123', { name: 'Anna Maier' })], [huber, maier]);
    expect(v.stufe).toBe('pruefen');
    expect(v.teile).toEqual([{ rechnungId: 'maier', betrag: 480, skonto: 0, mahnkosten: 0 }]);
  });

  it('der Fall des Prüfers: „Heizungsservice 20261112-004711“ geht zum Prüfen an Steiner, nicht vorgewählt an Gruber', () => {
    const gruber = rechnung(1, { id: 'gruber', invoiceNumber: 'RE-2026-1112', customerName: 'Gruber', totalBrutto: 3600 });
    const steiner = rechnung(2, { id: 'steiner', invoiceNumber: 'RE-2026-1140', customerName: 'Steiner', totalBrutto: 750 });
    const [v] = abgleichen([buchung(750, 'Heizungsservice 20261112-004711', { name: 'Petra Steiner' })], [gruber, steiner]);
    expect(v).toMatchObject({ stufe: 'pruefen', teile: [{ rechnungId: 'steiner', betrag: 750 }] });
  });

  it('eine Angebotsnummer mit Teilbetrag wählt nichts vor', () => {
    const gruber = rechnung(1, { id: 'gruber', invoiceNumber: 'RE-2026-1112', customerName: 'Gruber', totalBrutto: 3600 });
    const [v] = abgleichen([buchung(500, 'Anzahlung laut AN-2026-1112', { name: 'Unbekannt' })], [gruber]);
    expect(v.stufe).toBe('pruefen');
    expect(v.teile).toEqual([{ rechnungId: 'gruber', betrag: 500, skonto: 0, mahnkosten: 0 }]);
    // Weshalb zu prüfen ist, steht als Grund — er steht an der Zeile; „Teilzahlung“ gehört dazu, erklärt es aber nicht.
    expect(v.grund).toMatch(/ohne Vorsatz/);
    expect(v.hinweise.join(' ')).toMatch(/Teilzahlung auf RE-2026-1112/);
  });

  it('storniert wiegt schwerer als der fehlende Vorsatz: das bleibt der Grund', () => {
    const storno = rechnung(1, { id: 's', invoiceNumber: 'RE-2026-1112', customerName: 'Gruber', totalBrutto: 3600, paymentStatus: 'Storniert' });
    const [v] = abgleichen([buchung(500, 'Zahlung 2026-1112', { name: 'Unbekannt' })], [storno]);
    expect(v.stufe).toBe('pruefen');
    expect(v.grund).toMatch(/ist storniert/);
    expect(v.hinweise.join(' ')).toMatch(/ohne Vorsatz/);
  });

  it('eine Angebotsnummer, deren Betrag zu einer anderen Rechnung passt: diese zum Prüfen', () => {
    const gruber = rechnung(1, { id: 'gruber', invoiceNumber: 'RE-2026-1112', customerName: 'Gruber', totalBrutto: 3600 });
    const steiner = rechnung(2, { id: 'steiner', invoiceNumber: 'RE-2026-1140', customerName: 'Steiner', totalBrutto: 750 });
    const [v] = abgleichen([buchung(750, 'Anzahlung laut AN-2026-1112', { name: 'Petra Steiner' })], [gruber, steiner]);
    expect(v).toMatchObject({ stufe: 'pruefen', teile: [{ rechnungId: 'steiner', betrag: 750 }] });
  });

  it('40 € Mahnkosten mit fremder Kennung auf eine fremde, bezahlte Rechnung: nicht vorgewählt', () => {
    const bezahlt = rechnung(1, {
      id: 'b', invoiceNumber: 'RE-2026-1112', bezahltBetrag: 120, paymentStatus: 'Bezahlt', mahnstufe: 1, mahnforderung: 40,
    });
    const [v] = abgleichen([buchung(40, 'Auftrag AN-2026-1112')], [bezahlt]);
    expect(v.stufe).toBe('pruefen');
  });

  it('dasselbe mit Datum-Referenz: kein Treffer über die Nummer mehr', () => {
    const bezahlt = rechnung(1, {
      id: 'b', invoiceNumber: 'RE-2026-1112', bezahltBetrag: 120, paymentStatus: 'Bezahlt', mahnstufe: 1, mahnforderung: 40,
    });
    const [v] = abgleichen([buchung(40, 'Heizungsservice 20261112-004711')], [bezahlt]);
    expect(v.stufe).toBe('offen');
  });

  it('bleibt gleich: 40 € Mahnkosten mit der Nummer samt Vorsatz auf die bezahlte Rechnung — vorgewählt', () => {
    const bezahlt = rechnung(1, {
      id: 'b', invoiceNumber: 'RE-2026-1112', bezahltBetrag: 120, paymentStatus: 'Bezahlt', mahnstufe: 1, mahnforderung: 40,
    });
    const [v] = abgleichen([buchung(40, 'Mahnung RE-2026-1112')], [bezahlt]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ rechnungId: 'b', betrag: 0, mahnkosten: 40 }] });
  });

  it('Datum als achtstellige Folge ohne Trenner ist keine Nummer; mit Trenner oder ohne gültiges Datum schon', () => {
    expect(nummerImText('RE-2026-1112', 'Heizungsservice 20261112-004711')).toBe(0);
    expect(nummerImText('RE-2026-1112', 'Zahlung vom 20261112')).toBe(0);
    expect(nummerImText('2026-1112', 'Heizungsservice 20261112-004711')).toBe(0);
    // Gleich bleibt: mit Trenner, mit Vorsatz, kein Kalendertag.
    expect(nummerImText('2026-1112', 'Rechnung 2026-1112')).toBe(2);
    expect(nummerImText('RE-2026-1112', 'Rechnung 2026-1112')).toBe(1);
    expect(nummerImText('RE-2026-1112', 'RE20261112')).toBe(2);
    expect(nummerImText('RE-2026-1312', 'Zahlung 20261312')).toBe(1);
    expect(nummerImText('RE-2026-1131', 'Zahlung 20261131')).toBe(1);
    expect(nummerImText('RE-2026-1112', 'Ref 20261112-1 und 2026 1112')).toBe(1);
  });

  it('bleibt gleich: Betrieb ohne Vorsatz, Zweck wie am Beleg, passender Betrag — vorgewählt', () => {
    const r = rechnung(1, { invoiceNumber: '2026-1112' });
    const [a] = abgleichen([buchung(120, 'Verwendungszweck: 2026-1112 / B-2026-0007')], [r]);
    expect(a).toMatchObject({ stufe: 'passt', teile: [{ rechnungId: 'r1', betrag: 120 }] });
  });

  it('bleibt gleich: Betrieb mit Vorsatz, „2026-1015“ mit Trenner und passendem Betrag — vorgewählt', () => {
    const [v] = abgleichen([buchung(1200, 'Rechnung 2026-1015')], [huber, maier]);
    expect(v).toMatchObject({ stufe: 'passt', teile: [{ rechnungId: 'huber', betrag: 1200 }] });
  });

  it('bleibt gleich: ohne Vorsatz mit Skonto, ohne Rücklass oder samt Mahnkosten — vorgewählt', () => {
    const skonto = rechnung(1, { skontoProzent: 2, skontoBis: '2026-11-14' });
    const ruecklass = rechnung(2, { totalBrutto: 1000, ruecklassBetrag: 50 });
    const gemahnt = rechnung(3, { mahnstufe: 2, mahnforderung: 13.16, paymentStatus: 'Überfällig' });
    const [a, b, c] = abgleichen(
      [buchung(117.6, 'Zahlung 2026 1001'), buchung(950, '2026/1002'), buchung(133.16, '2026-1003')],
      [skonto, ruecklass, gemahnt],
    );
    expect(a).toMatchObject({ stufe: 'passt', teile: [{ betrag: 117.6, skonto: 2.4 }] });
    expect(b).toMatchObject({ stufe: 'passt', teile: [{ betrag: 950 }] });
    expect(c).toMatchObject({ stufe: 'passt', teile: [{ betrag: 120, mahnkosten: 13.16 }] });
  });

  it('bleibt gleich: mit Vorsatz bleibt die Teilzahlung vorgewählt', () => {
    const [v] = abgleichen([buchung(50, 'RE-2026-1015')], [huber]);
    expect(v.stufe).toBe('passt');
  });

  it('benannte Folge: ohne Vorsatz ist eine Teilzahlung nicht mehr vorgewählt — auch beim Betrieb ohne Vorsatz', () => {
    const [a] = abgleichen([buchung(50, 'Rechnung 2026-1015')], [huber]);
    expect(a).toMatchObject({ stufe: 'pruefen', teile: [{ rechnungId: 'huber', betrag: 50 }] });
    const [b] = abgleichen([buchung(50, '2026-1112')], [rechnung(1, { invoiceNumber: '2026-1112' })]);
    expect(b).toMatchObject({ stufe: 'pruefen', teile: [{ rechnungId: 'r1', betrag: 50 }] });
  });

  it('benannte Folge: „20261015“ ohne Trenner fällt von vorgewählt auf „bitte prüfen“', () => {
    const [v] = abgleichen([buchung(1200, 'Rechnung 20261015', { name: 'Huber GmbH' })], [huber, maier]);
    expect(v).toMatchObject({ stufe: 'pruefen', teile: [{ rechnungId: 'huber', betrag: 1200 }] });
  });

  it('Abbuchung an einen Lieferanten mit Datum-Referenz ist „fremd“, nicht „offen“', () => {
    const [v] = abgleichen(
      [buchung(830, 'Lieferung 20261001-121500', { ausgang: true, name: 'Großhandel' })],
      [rechnung(1, { invoiceNumber: 'RE-2026-1001' })],
    );
    expect(v.stufe).toBe('fremd');
  });

  it('Teil eines Guthabens über die Nummer ohne Vorsatz: prüfen; das ganze Guthaben: vorgewählt', () => {
    const r = rechnung(1, { bezahltBetrag: 150, paymentStatus: 'Überzahlt' });
    const [a] = abgleichen([buchung(10, 'Rückzahlung 2026-1001', { ausgang: true })], [r]);
    expect(a.stufe).toBe('pruefen');
    const [b] = abgleichen([buchung(30, 'Rückzahlung 2026-1001', { ausgang: true })], [r]);
    expect(b.stufe).toBe('passt');
  });
});

/*
  G-12: zählt der Betrieb durchlaufend, steht kein Jahr in der Nummer. Ohne
  die Anpassung fand der Abgleich eine schon bezahlte „RE-1043“ nicht mehr,
  und „1043“ allein gar nicht.
*/
describe('G-12: Rechnungsnummern ohne Jahr', () => {
  const DURCH = [{ ab: 2027, beginn: 1000, durchlaufend: true }];
  const re = rechnung(1, { id: 'r1043', invoiceNumber: 'RE-1043', customerName: 'Gruber', totalBrutto: 900 });

  it('mit Vorsatz ganz, ohne nur als schwacher Hinweis', () => {
    expect(nummerImText('RE-1043', 'Rechnung RE 1043 danke')).toBe(2);
    expect(nummerImText('RE-1043', 'RE1043')).toBe(2);
    expect(nummerImText('RE-1043', 'Rechnung 1043')).toBe(1);
    expect(nummerImText('RE-1043', 'RE-10430')).toBe(0);
    expect(nummerImText('RE-2027', 'Wartung 2027')).toBe(0);
    expect(nummerImText('RE-0043', 'Top 43')).toBe(0);
  });

  it('vorgewählt mit Vorsatz; ohne ihn nur, wenn der Betrag passt', () => {
    expect(abgleichen([buchung(900, 'RE-1043')], [re])[0]).toMatchObject({ stufe: 'passt', teile: [{ rechnungId: 'r1043', betrag: 900 }] });
    expect(abgleichen([buchung(900, 'Rechnung 1043')], [re])[0].stufe).toBe('passt');
    expect(abgleichen([buchung(100, 'Kundennummer 1043')], [re])[0].stufe).toBe('pruefen');
  });

  it('Kandidaten: beide Formen, solange beide im Umlauf sind', () => {
    expect(nummernImText('RE 1043 und RE-2026-1050', 'RE', DURCH)).toEqual(['RE-2026-1050', '2026-1050', 'RE-1043', 'RE-2026']);
    expect(nummernImText('Rechnung Nr. 1043, Tel 0316 4711', '', DURCH)).toEqual(['1043']);
  });

  it('bleibt gleich: ohne durchlaufende Zählung keine Kandidaten ohne Jahr', () => {
    expect(nummernImText('RE 1043 und RE-2026-1050', 'RE')).toEqual(['RE-2026-1050', '2026-1050']);
    expect(nummernImText('RE 1043', 'RE', [{ ab: 2027, beginn: 1, durchlaufend: false }])).toEqual([]);
  });
});

/*
  RÜCKLASTSCHRIFT ZU EINER ERFASSTEN ZAHLUNG (E-B15). Gegenprobe: vorher gab
  es zu einer Abbuchung ohne Guthaben keinen Vorschlag.
*/
describe('Die Bank holt eine Zahlung zurück', () => {
  const bezahlt = (n: number, rest: Partial<AbgleichRechnung> = {}) => rechnung(n, { bezahltBetrag: 120, paymentStatus: 'Bezahlt', ...rest });
  const zahlung = (n: number, betrag = 120, rest: Partial<FruehereZahlung> = {}): FruehereZahlung => ({
    rechnungId: `r${n}`, datum: '2026-10-15', art: 'Überweisung', betrag, gruppe: `g${n}`, summe: betrag, ...rest,
  });
  const ab = (betrag: number, zweck: string, rest: Partial<BankBuchung> = {}) => buchung(betrag, zweck, { ausgang: true, ...rest });
  const rueck = (betrag: number, zweck: string, rest: Partial<BankBuchung> = {}) => ab(betrag, zweck, { rueckbuchung: 'sicher', ...rest });
  const einer = (b: ReturnType<typeof buchung>, rs: AbgleichRechnung[], zs: FruehereZahlung[], erfasst: { invoiceId: string; datum: string; betrag: number }[] = []) =>
    abgleichen([b], rs, erfasst, undefined, zs)[0];

  it('Nummer und Betrag: ein Vorschlag zum Prüfen, nie vorgewählt', () => {
    expect(einer(rueck(120, 'RE-2026-1001'), [bezahlt(1), bezahlt(2)], [zahlung(1), zahlung(2)])).toMatchObject({
      stufe: 'pruefen', rueckbuchung: true, teile: [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 120 }],
      grund: 'Rechnungsnummer und Betrag passen zur Zahlung vom 15.10.2026 auf RE-2026-1001: die Bank hat sie zurückgeholt.',
    });
  });

  it('ohne Nummer nach Betrag und Name; passt der Betrag zu mehreren Rechnungen, wird nicht geraten', () => {
    const zwei = [bezahlt(1), bezahlt(2, { customerName: 'Bau Meier GmbH' })];
    expect(einer(rueck(120, 'Retoure', { name: 'Maria Huber' }), zwei, [zahlung(1), zahlung(2)])).toMatchObject({
      stufe: 'pruefen', teile: [{ rechnungId: 'r1' }], grund: expect.stringMatching(/^Betrag und Name passen/),
    });
    expect(einer(rueck(120, 'Retoure'), zwei, [zahlung(1), zahlung(2)])).toMatchObject({ stufe: 'offen', teile: [], rueckbuchung: true, grund: expect.stringMatching(/2 Rechnungen/) });
    expect(einer(rueck(120, 'Retoure'), zwei, [zahlung(2)])).toMatchObject({ stufe: 'pruefen', teile: [{ rechnungId: 'r2' }], grund: expect.stringMatching(/^Nur der Betrag passt/) });
  });

  it('dieselbe Rate mehrmals auf derselben Rechnung ist eindeutig genug', () => {
    const r = bezahlt(1, { totalBrutto: 360, bezahltBetrag: 240, paymentStatus: 'Teilbezahlt' });
    expect(einer(rueck(120, 'x'), [r], [zahlung(1), zahlung(1, 120, { datum: '2026-11-02', gruppe: 'g1b' })]))
      .toMatchObject({ stufe: 'pruefen', teile: [{ rueckzahlung: 120 }], grund: expect.stringContaining('02.11.2026') });
  });

  it('der Anteil für Mahnspesen geht mit zurück, eine Sammelüberweisung als Ganzes', () => {
    const r = bezahlt(1, { mahnkostenBetrag: 10 });
    const beide = [zahlung(1, 120, { summe: 130 }), zahlung(1, 10, { art: 'Mahnkosten', summe: 130 })];
    const v = einer(rueck(130, 'RE-2026-1001'), [r], beide);
    expect(v.teile).toEqual([{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten: 10, rueckzahlung: 120 }]);
    expect(nichtZugeordnet(v.buchung, v.teile)).toBe(0);
    const sammel = [zahlung(1, 120, { gruppe: 's', summe: 240 }), zahlung(2, 120, { gruppe: 's', summe: 240 })];
    expect(einer(rueck(240, 'RE-2026-1001 RE-2026-1002'), [bezahlt(1), bezahlt(2)], sammel).teile.map((t) => [t.rechnungId, t.rueckzahlung]))
      .toEqual([['r1', 120], ['r2', 120]]);
  });

  it('schlägt die Bank ihre Spesen auf, bleibt der Rest ohne Zuordnung; ein gebuchter Skonto wird genannt', () => {
    const v = einer(rueck(121.1, 'RE-2026-1001'), [bezahlt(1, { bezahltBetrag: 120, skontoBetrag: 2.4 })], [zahlung(1, 117.6)]);
    expect(v).toMatchObject({ stufe: 'pruefen', teile: [{ rueckzahlung: 117.6 }] });
    expect(v.hinweise.join(' ')).toMatch(/3,50 bleiben ohne Zuordnung, etwa Spesen.*Skonto von €\s2,40 bleibt abgezogen/);
  });

  it('schon zurückgebucht: nicht noch einmal; am selben Tag von Hand erfasst: erledigt', () => {
    const offen = rechnung(1);
    expect(einer(rueck(120, 'RE-2026-1001'), [offen], [zahlung(1)])).toMatchObject({ stufe: 'offen', teile: [], grund: expect.stringMatching(/schon zurückgebucht/) });
    expect(einer(rueck(120, 'RE-2026-1001'), [offen], [zahlung(1)], [{ invoiceId: 'r1', datum: '2026-11-10', betrag: -120 }]))
      .toMatchObject({ stufe: 'erledigt', teile: [] });
  });

  it('eine Zahlung nach der Rückbuchung ist es nicht, und ohne passende Zahlung bleibt sie sichtbar', () => {
    expect(einer(rueck(120, 'RE-2026-1001'), [bezahlt(1)], [zahlung(1, 120, { datum: '2026-11-11' })])).toMatchObject({ stufe: 'offen', teile: [], rueckbuchung: true });
    // Nie als Rückzahlung eines Guthabens: das hat der Betrieb nicht angewiesen.
    expect(einer(rueck(30, 'RE-2026-1001'), [bezahlt(1, { bezahltBetrag: 150, paymentStatus: 'Überzahlt' })], [])).toMatchObject({ stufe: 'offen', teile: [] });
  });

  it('ohne Kennzeichen der Bank: nur mit Nummer und genauem Betrag, und nur ohne deckendes Guthaben', () => {
    const v = einer(ab(120, 'RE-2026-1001'), [bezahlt(1)], [zahlung(1)]);
    expect(v).toMatchObject({ stufe: 'pruefen', rueckbuchung: true, grund: expect.stringMatching(/vermutlich eine Rücklastschrift/) });
    expect(einer(ab(119, 'RE-2026-1001'), [bezahlt(1)], [zahlung(1)])).toMatchObject({ stufe: 'offen', teile: [] });
    expect(einer(ab(120, 'Strom'), [bezahlt(1)], [zahlung(1)])).toMatchObject({ stufe: 'fremd', teile: [] });
    // BLEIBT GLEICH: nach einem Storno zahlt der Betrieb das Guthaben zurück.
    const storniert = bezahlt(1, { paymentStatus: 'Storniert' });
    const guthaben = einer(ab(120, 'RE-2026-1001'), [storniert], [zahlung(1)]);
    expect(guthaben).toMatchObject({ stufe: 'passt', teile: [{ rueckzahlung: 120 }] });
    expect(guthaben.rueckbuchung).toBeUndefined();
  });

  it('deutet der Text darauf, geht die erfasste Zahlung vor; ohne sie gilt das Guthaben', () => {
    const r = bezahlt(1, { bezahltBetrag: 240, paymentStatus: 'Überzahlt' });
    expect(einer(ab(120, 'Rückbuchung RE-2026-1001', { rueckbuchung: 'vermutet' }), [r], [zahlung(1)])).toMatchObject({ stufe: 'pruefen', rueckbuchung: true });
    expect(einer(ab(120, 'Rückbuchung RE-2026-1001', { rueckbuchung: 'vermutet' }), [r], []).rueckbuchung).toBeUndefined();
  });

  it('Zahlung und Rücklastschrift in derselben Datei greifen ineinander', () => {
    const [ein, aus] = abgleichen([buchung(120, 'RE-2026-1001'), rueck(120, 'RE-2026-1001', { buchungstag: '2026-11-12' })], [rechnung(1)]);
    expect(ein.stufe).toBe('passt');
    expect(aus).toMatchObject({ stufe: 'pruefen', rueckbuchung: true, teile: [{ rueckzahlung: 120 }] });
  });

  it('eine eigene Rückzahlung, die zurückkommt, ist wieder Guthaben; sonst betrifft sie keine Rechnung', () => {
    const zurueck = (zs: FruehereZahlung[]) => einer(buchung(30, 'Konto erloschen', { rueckbuchung: 'sicher' }), [bezahlt(1)], zs);
    expect(zurueck([zahlung(1, -30)])).toMatchObject({ stufe: 'pruefen', teile: [{ rechnungId: 'r1', betrag: 30 }] });
    expect(zurueck([])).toMatchObject({ stufe: 'fremd', teile: [] });
  });

  it('von Hand: höchstens, was als Geld eingegangen ist', () => {
    const r = bezahlt(1, { bezahltBetrag: 120, skontoBetrag: 2.4, mahnkostenBetrag: 10 });
    expect(geldAuf(r)).toBe(117.6);
    const teil = (rueckzahlung: number, mahnkosten = 0) => [{ rechnungId: 'r1', betrag: 0, skonto: 0, mahnkosten, rueckzahlung }];
    expect(zuordnungFehler({ betrag: 200, ausgang: true }, teil(117.6, 10), [r], true)).toBeNull();
    expect(zuordnungFehler({ betrag: 200, ausgang: true }, teil(120), [r], true)).toMatch(/mehr kann die Bank nicht/);
    expect(zuordnungFehler({ betrag: 200, ausgang: true }, teil(0), [r], true)).toMatch(/ohne Betrag/);
    // Bleibt gleich: ohne den Schalter gilt das Guthaben.
    expect(zuordnungFehler({ betrag: 200, ausgang: true }, teil(117.6), [r])).toMatch(/Guthaben/);
  });
});

/* E-B9 — Gegenprobe: ohne den Namen der Zustellung heißt es nur „der Betrag passt“. */
describe('Die Hausverwaltung überweist für den Eigentümer', () => {
  it('ihr Name zählt wie der des Kunden, wenn die Rechnung über sie zugestellt wurde', () => {
    const zahlt = buchung(120, 'Danke', { name: 'Muster Hausverwaltung' });
    const lesen = (r: AbgleichRechnung) => JSON.stringify(abgleichen([zahlt], [r]));
    expect(lesen(rechnung(1, { zustellungName: 'Muster Hausverwaltung' }))).toContain('Betrag und Name passen');
    expect(lesen(rechnung(1))).not.toContain('Betrag und Name passen');
  });
});
