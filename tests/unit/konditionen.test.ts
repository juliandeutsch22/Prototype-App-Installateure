import { describe, it, expect } from 'vitest';
import { betriebsKonditionen, konditionenAbweichungen, konditionenWechseln, kundenVorgabe, zahlungsbedingungen } from '@/features/invoices/konditionen';
import { euro } from '@/lib/betrag';
import { INVOICE_DEFAULTS } from '@/features/invoices/assemble';
import { gleicherRabatt, konditionenEntwurf, konditionenFehler, konditionenTexte, nachlassDesKunden } from '@/lib/kundenKonditionen';

/**
 * Konditionen einer entstehenden Rechnung (Durchsicht 15.11.2026, G1): der
 * Startwert, was die Vorschau unter den Summen nennt und worin die Rechnung
 * vom Betrieb abweicht. Die Verdrahtung in der Ansicht prüft
 * `tests/components/InvoicesView.test.tsx` („Konditionen gelten nur …“).
 */
const BETRIEB = betriebsKonditionen({ fach: 68, helper: 45, nightSurcharge: 0.5, emergencySurcharge: 1, vatRate: 0.2, dueDays: 14 });

describe('betriebsKonditionen', () => {
  it('nimmt die Sätze des Betriebs, sonst die Vorgaben ab Werk', () => {
    expect(betriebsKonditionen(undefined)).toEqual(INVOICE_DEFAULTS);
    expect(betriebsKonditionen({ fach: 72 })).toEqual({ ...INVOICE_DEFAULTS, fach: 72 });
  });

  it('gibt jedes Mal ein eigenes Objekt — eine Änderung in der Maske trifft die Einstellung nicht', () => {
    const satz = { fach: 72 };
    const k = betriebsKonditionen(satz);
    k.fach = 1;
    expect(satz.fach).toBe(72);
    expect(INVOICE_DEFAULTS.fach).toBe(65);
  });
});

describe('konditionenAbweichungen', () => {
  it('nichts, wenn die Rechnung die Sätze des Betriebs hat', () => {
    expect(konditionenAbweichungen({ ...BETRIEB }, BETRIEB)).toEqual([]);
  });

  it('je Feld ein Satz, in der Reihenfolge des Formulars', () => {
    const diese = { ...BETRIEB, fach: 58, emergencySurcharge: 0.75, dueDays: 30, skontoProzent: 3, skontoTage: 10, vatRate: 0.1 };
    expect(konditionenAbweichungen(diese, BETRIEB)).toEqual([
      'Facharbeiter € 58,00/h (Betrieb € 68,00/h)',
      'Notdienstzuschlag 75 % (Betrieb 100 %)',
      'Zahlungsziel 30 Tage (Betrieb 14 Tage)',
      'Skonto 3 % in 10 Tagen (Betrieb keines)',
      'USt 10 % (Betrieb 20 %)',
    ]);
  });

  it('ein Skonto ohne Frist sagt nichts zu — und ist darum keine Abweichung', () => {
    expect(konditionenAbweichungen({ ...BETRIEB, skontoProzent: 3 }, BETRIEB)).toEqual([]);
    expect(konditionenAbweichungen({ ...BETRIEB, skontoProzent: 2, skontoTage: 1 }, { ...BETRIEB, skontoProzent: 2, skontoTage: 7 }))
      .toEqual(['Skonto 2 % in 1 Tag (Betrieb 2 % in 7 Tagen)']);
  });

  it('der Zuschlag aus dem Prozentfeld (35 / 100) gilt als gleich mit 0,35', () => {
    expect(konditionenAbweichungen({ ...BETRIEB, nightSurcharge: 35 / 100 }, { ...BETRIEB, nightSurcharge: 0.35 })).toEqual([]);
  });
});

describe('zahlungsbedingungen', () => {
  it('Zahlungsziel ab Rechnungsdatum, Skonto mit Betrag, Zahlbetrag ohne Rücklass', () => {
    expect(zahlungsbedingungen({
      konditionen: { dueDays: 14, skontoProzent: 3, skontoTage: 10 },
      rechnungsdatum: '2026-09-01', art: 'einzel', forderungBrutto: 1200, ruecklassBetrag: 60,
    })).toEqual({
      zahlungsziel: '2026-09-15',
      // 3 % vom Zahlbetrag 1.140 € (seit 10.10.2026 ohne den Rücklass).
      skonto: { skontoProzent: 3, skontoBis: '2026-09-11', betrag: 34.2 },
      skontoNichtFuerArt: false,
      zahlbetrag: 1140,
      zahlbetragMitSkonto: 1105.8,
    });
  });

  it('über den Monats- und Sommerzeitwechsel hinweg der richtige Kalendertag', () => {
    expect(zahlungsbedingungen({
      konditionen: { dueDays: 30 }, rechnungsdatum: '2026-10-15', art: 'einzel', forderungBrutto: 100,
    }).zahlungsziel).toBe('2026-11-14');
  });

  it('der Skonto endet spätestens mit dem Zahlungsziel', () => {
    expect(zahlungsbedingungen({
      konditionen: { dueDays: 7, skontoProzent: 2, skontoTage: 14 }, rechnungsdatum: '2026-09-01', art: 'einzel', forderungBrutto: 100,
    }).skonto?.skontoBis).toBe('2026-09-08');
  });

  it('auf einer Anzahlung kein Skonto — und das wird gesagt, wenn einer eingestellt ist', () => {
    const z = zahlungsbedingungen({
      konditionen: { dueDays: 14, skontoProzent: 2, skontoTage: 7 }, rechnungsdatum: '2026-09-01', art: 'anzahlung', forderungBrutto: 100,
    });
    expect(z.skonto).toBeNull();
    expect(z.skontoNichtFuerArt).toBe(true);
    expect(z.zahlbetragMitSkonto).toBeNull();
    expect(zahlungsbedingungen({
      konditionen: { dueDays: 14 }, rechnungsdatum: '2026-09-01', art: 'anzahlung', forderungBrutto: 100,
    }).skontoNichtFuerArt).toBe(false);
  });

  it('der Skonto an der Halbcent-Grenze wie die Datenbank: 2 % auf 106,75 € = 2,14 €', () => {
    const z = zahlungsbedingungen({
      konditionen: { dueDays: 14, skontoProzent: 2, skontoTage: 7 }, rechnungsdatum: '2026-09-01', art: 'einzel', forderungBrutto: 106.75,
    });
    expect(z.skonto?.betrag).toBe(2.14);
    expect(z.zahlbetragMitSkonto).toBe(104.61);
  });
});

describe('Vorgabe des Kunden (G-11): Rechnung vor Kunde vor Betrieb', () => {
  const MIT_SKONTO = { ...BETRIEB, skontoProzent: 2, skontoTage: 7 };

  it('was der Kunde trägt, geht vor; der Rest bleibt beim Betrieb', () => {
    expect(kundenVorgabe(MIT_SKONTO, { zahlungszielTage: 30 })).toEqual({ ...MIT_SKONTO, dueDays: 30 });
    expect(kundenVorgabe(MIT_SKONTO, { skontoProzent: 3, skontoTage: 14 })).toEqual({ ...MIT_SKONTO, skontoProzent: 3, skontoTage: 14 });
    // Zahlungsziel 0 ist „sofort“, keine leere Angabe.
    expect(kundenVorgabe(MIT_SKONTO, { zahlungszielTage: 0 }).dueDays).toBe(0);
  });

  it('Skonto 0 % heißt keiner — und nicht „wie der Betrieb“', () => {
    const v = kundenVorgabe(MIT_SKONTO, { skontoProzent: 0 });
    expect(v.skontoProzent ?? 0).toBe(0);
    expect(v.skontoTage).toBeUndefined();
  });

  it('bleibt gleich: ohne Angaben gilt der Betrieb, Feld für Feld', () => {
    expect(kundenVorgabe(MIT_SKONTO, undefined)).toEqual(MIT_SKONTO);
    expect(kundenVorgabe(MIT_SKONTO, konditionenEntwurf())).toEqual(MIT_SKONTO);
    expect(konditionenAbweichungen(MIT_SKONTO, MIT_SKONTO, konditionenEntwurf())).toEqual([]);
  });

  it('die Rechnung geht vor: gemessen wird am Kunden, wo er etwas trägt', () => {
    const kunde = { zahlungszielTage: 30, skontoProzent: 0 };
    expect(konditionenAbweichungen(kundenVorgabe(MIT_SKONTO, kunde), MIT_SKONTO, kunde)).toEqual([]);
    expect(konditionenAbweichungen({ ...MIT_SKONTO, fach: 60 }, MIT_SKONTO, kunde)).toEqual([
      `Facharbeiter ${euro(60)}/h (Betrieb ${euro(68)}/h)`,
      'Zahlungsziel 14 Tage (Kunde 30 Tage)',
      'Skonto 2 % in 7 Tagen (Kunde keines)',
    ]);
  });

  it('der Nachlass wird ein Rabatt in Prozent, die Bezeichnung steht auf dem Beleg', () => {
    expect(nachlassDesKunden({ nachlassProzent: 5, nachlassBezeichnung: ' Stammkunde ' })).toEqual({ mode: 'percent', value: 5, label: 'Stammkunde' });
    expect(nachlassDesKunden({ zahlungszielTage: 30 })).toBeNull();
    expect(gleicherRabatt({ mode: 'percent', value: 5 }, { mode: 'percent', value: 5, label: '' })).toBe(true);
    expect(gleicherRabatt({ mode: 'percent', value: 5 }, null)).toBe(false);
    expect(gleicherRabatt(null, null)).toBe(true);
  });

  it('halbe Angaben werden als Satz abgewiesen, bevor die Datenbank es tut', () => {
    expect(konditionenFehler(konditionenEntwurf())).toBeNull();
    expect(konditionenFehler({ zahlungszielTage: 30, skontoProzent: 3, skontoTage: 10, nachlassProzent: 5 })).toBeNull();
    expect(konditionenFehler({ skontoProzent: 0 })).toBeNull();
    expect(konditionenFehler({ skontoProzent: 3 })).toMatch(/Frist/);
    expect(konditionenFehler({ skontoTage: 10 })).toMatch(/Skonto in Prozent/);
    expect(konditionenFehler({ zahlungszielTage: 400 })).toMatch(/365/);
    expect(konditionenFehler({ nachlassProzent: 100 })).toMatch(/Nachlass/);
    expect(konditionenFehler({ nachlassBezeichnung: 'Stammkunde' })).toMatch(/Nachlass in Prozent/);
  });

  it('in Worten, für Akte und Zusammenführen', () => {
    expect(konditionenTexte({ zahlungszielTage: 1, skontoProzent: 3, skontoTage: 10, nachlassProzent: 5, nachlassBezeichnung: 'Stammkunde' }))
      .toEqual(['Zahlungsziel 1 Tag', 'Skonto 3 % in 10 Tagen', 'Nachlass 5 % (Stammkunde)']);
    expect(konditionenTexte({ skontoProzent: 0 })).toEqual(['kein Skonto']);
    expect(konditionenTexte({})).toEqual([]);
  });
});

/* E-B9 — Gegenprobe: ohne `konditionenWechseln` behielt eine Ersatzrechnung das Zahlungsziel des alten Empfängers. */
describe('konditionenWechseln', () => {
  const mieter = { skontoProzent: 2, skontoTage: 7 };
  const vermieter = { zahlungszielTage: 30, skontoProzent: 0 };

  it('nimmt Ziel und Skonto des neuen, wo die des bisherigen unverändert dastehen', () => {
    const jetzt = { ...kundenVorgabe(BETRIEB, mieter), vatRate: 0.1 };
    expect(konditionenWechseln(jetzt, BETRIEB, mieter, vermieter)).toMatchObject({ dueDays: 30, skontoProzent: undefined, vatRate: 0.1 });
    expect(konditionenWechseln({ ...BETRIEB, dueDays: 30 }, BETRIEB, vermieter, undefined)).toMatchObject({ dueDays: 14 });
  });

  it('lässt, was für diese Rechnung eingetragen ist', () => {
    const eigen = { ...BETRIEB, dueDays: 3, skontoProzent: 1, skontoTage: 2 };
    expect(konditionenWechseln(eigen, BETRIEB, mieter, vermieter)).toEqual(eigen);
  });
});
