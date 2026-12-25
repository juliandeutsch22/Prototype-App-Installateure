import { describe, it, expect } from 'vitest';
import { forderungsStand } from '@shared/forderungen';
import type { AppUser, Freistellung, Invoice, MaterialOrder, Project, Wartung, WorkSheet } from '@/types';
import { euro } from '@/lib/betrag';
import { abschnitt, JE_ABSCHNITT, summe } from '@/features/dashboard/start/abschnitte';
import {
  abholbereitAlt,
  abholbereitEigen,
  bestelltUeberfaellig,
  budgetNahe,
  lieferungenHeute,
  offeneAnforderungen,
  ohneEinsatzListe,
  tageOhneBuchung,
  ueberfaelligNichtMahnbar,
  wartungenOhneBaustelle,
  wartungenEingeplant,
  lehrzeitEnden,
  einzigeLeitungOhneMail,
  passwortBitten,
  seitText,
  garantienBald,
  type GarantieZeile,
  eingeteilteFehlen,
  neueScheineAbschnitt,
} from '@/features/dashboard/start/regeln';
import { auslastung } from '@/features/dashboard/start/laden';
import { baustellenStand, budgetAntwort } from '../faelle/baustellenStand';
import { startseite, type Umfeld } from '@/features/dashboard/start/aufbau';
import { themenAbschnitte } from '@/features/dashboard/start/themen';
import { ZIEL, ANFORDERUNGS_FILTER, BAUSTELLEN_FILTER, SCHEIN_FILTER, RECHNUNGS_SICHTEN, grundpfad } from '@/features/dashboard/start/ziele';
import { mahnlauf } from '@/features/invoices/mahnlauf';
import { darfZiel } from '../links/linkziel';
import { canAccess } from '@/app/navigation';

/**
 * Die Regeln der Startseite (Testbericht 4.2, Nachtest 01.10.2026 Paket B):
 * höchstens drei je Abschnitt, Dringlichstes zuerst, leere Abschnitte weg,
 * Rot nur für Überfälliges, jede Zeile auf eine Seite, die die Rolle sehen
 * darf.
 */

const HEUTE = '2026-09-30';
const JETZT = Date.parse('2026-09-30T10:00:00+02:00');

const anf = (teil: Partial<MaterialOrder> & { id: string }): MaterialOrder => ({
  companyId: 'b',
  materialId: null,
  materialName: 'Rohr',
  quantity: 1,
  status: 'Offen',
  transactionType: 'order',
  userId: 'u',
  userName: 'Max',
  createdAt: Date.parse('2026-09-20T08:00:00Z'),
  ...teil,
});

describe('Ein Abschnitt', () => {
  it('zeigt höchstens drei Zeilen und zählt alle', () => {
    const zeilen = Array.from({ length: 7 }, (_, i) => ({ key: `z${i}`, titel: `Z${i}` }));
    const a = abschnitt('x', 'X', zeilen, '/ziel')!;
    expect(a.zeilen).toHaveLength(JE_ABSCHNITT);
    expect(a.anzahl).toBe(7);
    expect(a.weiter).toEqual({ to: '/ziel' });
    expect(summe([a])).toBe(7);
  });

  it('ohne Ziel klappt er auf, statt ins Leere zu führen', () => {
    const a = abschnitt('x', 'X', Array.from({ length: 5 }, (_, i) => ({ key: `z${i}`, titel: `Z${i}` })))!;
    expect(a.weiter && 'aufklappen' in a.weiter && a.weiter.aufklappen).toHaveLength(2);
  });

  it('leer heißt: kein Abschnitt', () => {
    expect(abschnitt('x', 'X', [], '/ziel')).toBeNull();
  });
});

describe('Monteur', () => {
  it('Tage ohne Buchung: das Älteste zuerst, mit dem Plan des Tages', () => {
    const a = tageOhneBuchung(['2026-09-28', '2026-09-25'], new Map([['2026-09-25', 'PR-1']]))!;
    expect(a.zeilen.map((z) => z.titel)).toEqual(['Freitag, 25.09.2026', 'Montag, 28.09.2026']);
    expect(a.zeilen[0].detail).toBe('laut Plan PR-1');
    expect(a.zeilen[0].to).toBe('/time?datum=2026-09-25');
    expect(a.zeilen[0].schritt).toBe('Nachtragen');
  });
});

/*
  M-6 (Paket 25): Scheine, deren Verbrauch noch niemand entschieden hat.
  Gegenprobe: ohne den Abschnitt fehlt „Verbrauch am Schein offen“.
*/
describe('Verbrauch am Schein offen', () => {
  const umfeld = (teil: Partial<Umfeld> = {}): Umfeld => ({
    rolle: 'monteur', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, ...teil,
  });
  const offen = (anzahl: number) => ({
    anzahl,
    seite: Array.from({ length: Math.min(anzahl, JE_ABSCHNITT) }, (_, i) => (
      { id: `s${i}`, kunde: `Kunde ${i}`, baustelle: '2026-001', datum: '2026-11-30', ersteller: 'Max', artikel: [] })),
  });

  it('die Zahl gilt über alle, die Zeilen führen in den Schein, „weitere“ auf die Liste', () => {
    const a = startseite({ verbrauchOffen: offen(5) }, umfeld()).abschnitte.find((x) => x.key === 'verbrauch')!;
    expect([a.anzahl, a.zeilen.length, a.weiter]).toEqual([5, JE_ABSCHNITT, { to: '/worksheets?filter=verbrauch-offen' }]);
    expect(a.zeilen[0]).toMatchObject({ titel: 'Kunde 0', schritt: 'Klären', to: '/worksheets?markiert=s0' });
    expect(startseite({ verbrauchOffen: offen(2) }, umfeld()).abschnitte[0].weiter).toBeUndefined();
  });

  it('bleibt gleich: nichts offen, nicht geladen oder ohne das Recht auf die Scheine — kein Abschnitt', () => {
    for (const d of [{ verbrauchOffen: offen(0) }, {}]) expect(startseite(d, umfeld()).abschnitte).toEqual([]);
    expect(startseite({ verbrauchOffen: offen(2) }, umfeld({ darf: () => false })).abschnitte).toEqual([]);
  });
});

/* E-B11 (Paket 25). GEGENPROBE: ohne die Änderung gibt es den Abschnitt nicht. */
describe('Vorgezählte Fahrzeuge', () => {
  const umfeld: Umfeld = { rolle: 'verwaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false };
  const liste = (id: string, am: number) => ({
    id, ort: 'o', ortName: `Fahrzeug ${id}`, bezeichnung: null, stichtag: null, zustand: 'offen' as const, angelegtAm: 1,
    angelegtVonName: null, vorgezaehltAm: am, gebuchtAm: null, gebuchtVonName: null, artikel: 8, gezaehlt: 7, abweichend: 0,
  });
  it('stehen im Lager, die älteste Abgabe zuerst, und führen in die Zählliste', () => {
    const a = startseite({ vorgezaehlt: [liste('b', 2e12), liste('a', 1e12)] }, umfeld).abschnitte.find((x) => x.key === 'zaehlung')!;
    expect(a.zeilen.map((z) => [z.titel, z.detail, z.schritt, z.to])).toEqual([
      ['Fahrzeug a', '7 von 8 gezählt', 'Prüfen und buchen', '/lager/inventur/a'],
      ['Fahrzeug b', '7 von 8 gezählt', 'Prüfen und buchen', '/lager/inventur/b'],
    ]);
  });
  it('ohne Abgabe steht nichts da', () => {
    expect(startseite({ vorgezaehlt: [] }, umfeld).abschnitte.map((x) => x.key)).not.toContain('zaehlung');
  });
});

describe('Verwaltung', () => {
  it('offene Anforderungen: Eil zuerst, dann die älteste; „In Bearbeitung“ zählt nicht', () => {
    const a = offeneAnforderungen([
      anf({ id: 'neu', createdAt: Date.parse('2026-09-29T08:00:00Z') }),
      anf({ id: 'alt', createdAt: Date.parse('2026-09-01T08:00:00Z') }),
      anf({ id: 'eil', isUrgent: true, createdAt: Date.parse('2026-09-29T09:00:00Z') }),
      anf({ id: 'arbeit', status: 'In Bearbeitung' }),
      anf({ id: 'ret', transactionType: 'return' }),
    ], HEUTE)!;
    expect(a.zeilen.map((z) => z.key)).toEqual(['offen-eil', 'offen-alt', 'offen-neu']);
  });

  it('bestellt und überfällig erst nach dem Liefertermin — und nur rot', () => {
    const bestellt = { status: 'In Bearbeitung' as const, bestelltAm: Date.parse('2026-09-20T08:00:00Z') };
    const a = bestelltUeberfaellig([
      anf({ id: 'spaet', ...bestellt, liefertermin: '2026-09-28' }),
      anf({ id: 'heute', ...bestellt, liefertermin: HEUTE }),
      anf({ id: 'ohne', ...bestellt }),
      anf({ id: 'da', ...bestellt, liefertermin: '2026-09-25', geliefertAm: Date.parse('2026-09-26T08:00:00Z') }),
    ], HEUTE)!;
    expect(a.zeilen.map((z) => z.key)).toEqual(['best-spaet']);
    expect(a.zeilen[0].status).toEqual({ text: '2 Tage', ton: 'fehl' });
    expect(lieferungenHeute([anf({ id: 'heute', ...bestellt, liefertermin: HEUTE })], [], HEUTE)).toHaveLength(1);
  });

  /*
    RUNDE 6, HINWEIS 7: gezählt wird in Kalendertagen, nach dem Tag, der an der
    Zeile steht — nicht nach Stunden. Abholbereit am 27.09. um 8 Uhr ist am
    30.09. um 10 Uhr (74 Stunden) noch nicht „über 3 Tage“, am 26.09. schon.
  */
  it('zählt „seit über 3 Tagen“ nach Kalendertagen (Hinweis 7)', () => {
    const a = abholbereitAlt([
      anf({ id: 'drei', status: 'Abholbereit', abholbereitSeit: Date.parse('2026-09-27T08:00:00+02:00') }),
      anf({ id: 'vier', status: 'Abholbereit', abholbereitSeit: Date.parse('2026-09-26T23:30:00+02:00') }),
    ], JETZT)!;
    expect(a.zeilen.map((z) => z.key)).toEqual(['alt-vier']);
    expect(a.zeilen[0].status?.text).toBe('seit 26.09.');
  });

  it('die eigene Abholung nennt nur den Tag der Datenbank — nicht den der Anforderung (Hinweis 7)', () => {
    const a = abholbereitEigen([
      anf({ id: 'ohne', status: 'Abholbereit', createdAt: Date.parse('2026-09-28T08:00:00+02:00'), updatedAt: Date.parse('2026-09-28T08:00:00+02:00') }),
      anf({ id: 'mit', status: 'Abholbereit', abholbereitSeit: Date.parse('2026-09-29T08:00:00+02:00') }),
    ])!;
    expect(a.zeilen.map((z) => z.status?.text)).toEqual(['abholbereit', 'seit 29.09.']);
  });

  it('abholbereit zählt ab dem Zeitstempel der Datenbank, nicht ab der letzten Änderung', () => {
    const a = abholbereitAlt([
      anf({ id: 'alt', status: 'Abholbereit', abholbereitSeit: JETZT - 4 * 86_400_000, updatedAt: JETZT }),
      anf({ id: 'frisch', status: 'Abholbereit', abholbereitSeit: JETZT - 2 * 86_400_000 }),
    ], JETZT)!;
    expect(a.zeilen.map((z) => z.key)).toEqual(['alt-alt']);
  });
});

describe('Buchhaltung', () => {
  const rechnung = (teil: Partial<Invoice> & { id: string }) => ({
    invoiceNumber: teil.id, customerName: 'Kunde', paymentStatus: 'Offen', totalBrutto: 100, invoiceDate: '2026-07-01',
    dueDate: '2026-07-15', mahnstufe: 0, ...teil,
  }) as Invoice & { id: string };

  it('„überfällig, noch nicht mahnbar“ nennt keine Rechnung, die im Mahnlauf steht', () => {
    const r = [rechnung({ id: 'RE-1' }), rechnung({ id: 'RE-2', gemahntAm: '2026-09-28', mahnstufe: 1 })];
    const lauf = mahnlauf(r, HEUTE, undefined);
    const imLauf = new Set(lauf.zeilen.map((z) => z.rechnung.id));
    const a = ueberfaelligNichtMahnbar(forderungsStand(r, HEUTE, undefined, 3).ueberfaelligNichtMahnbar, HEUTE);
    for (const z of a?.zeilen ?? []) expect(imLauf.has(z.key.replace('ueber-', ''))).toBe(false);
    expect((a?.anzahl ?? 0) + lauf.zeilen.length).toBe(2);
  });

  // Testbericht 30.09.2026, M24 — die Startseite der Buchhaltung zeigt die Finanzkennzahlen.
  const umfeld = (teil: Partial<Umfeld> = {}): Umfeld => ({
    rolle: 'buchhaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, ...teil,
  });
  const schein = (id: string, tage: number) =>
    ({ schein: { id, projectNumber: 'PR-1', customerName: 'Kunde', datum: '2026-08-01' } as WorkSheet & { id: string }, tage });
  // Seit L22 zählt die Datenbank (`scheine_unverrechnet_stand`); die Startseite bekommt nur Zahl und Alte (ab 28 Tagen).
  const offen = (...zeilen: { tage: number }[]) => ({ anzahl: zeilen.length, alt: zeilen.filter((z) => z.tage >= 28).length });

  /*
    RESTPUNKT AUS RUNDE 5, M2: sperren die Firmendaten jede Rechnung, sieht
    das auch die Buchhaltung — sie schreibt die Rechnungen, ergänzen kann sie
    die Daten nicht. Darum ganz vorn und mit dem Hinweis, wer es tut.
  */
  it('nennt eine Rechnungssperre durch Firmendaten ganz vorn — und wer sie aufhebt', () => {
    const s = startseite({ firmaSperrt: ['gültige IBAN'], basiszinsFehltAb: '2026-07-01' }, umfeld());
    expect(s.abschnitte[0].titel).toBe('Keine Rechnung möglich');
    expect(s.abschnitte[0].zeilen[0]).toMatchObject({
      key: 'firma',
      titel: 'Firmendaten unvollständig',
      detail: 'fehlt: gültige IBAN — die Geschäftsführung ergänzt sie in den Firmendaten',
      status: { text: 'gesperrt', ton: 'fehl' },
      to: ZIEL.rechnungen,
    });
  });

  it('Gegenprobe: was nur warnt oder gar nicht fehlt, steht bei der Buchhaltung nicht', () => {
    for (const d of [{ firmaFehlt: ['Firmenbuchgericht'], firmaSperrt: [] }, {}]) {
      const s = startseite(d, umfeld());
      expect(s.abschnitte.flatMap((a) => a.zeilen).some((z) => z.key === 'firma')).toBe(false);
    }
  });

  it('zeigt Offen, Überfällig und Bezahlt im Monat (M24) — „Nicht verrechnet“ steht unter „Braucht dich heute“ (E22)', () => {
    const s = startseite({
      forderungen: forderungsStand([
        rechnung({ id: 'RE-1', totalBrutto: 200, dueDate: '2026-10-14' }),
        rechnung({ id: 'RE-2', totalBrutto: 300, dueDate: '2026-10-20' }),
        rechnung({ id: 'RE-3', totalBrutto: 150, dueDate: '2026-09-15' }),
      ], HEUTE, undefined, 3),
      unverrechnet: offen(schein('s1', 40), schein('s2', 3)),
      bezahltImMonat: { summe: 1234.5, anzahl: 4 },
    }, umfeld());

    expect(s.kennzahlen.map((k) => k.label)).toEqual(['Offen', 'Überfällig', 'Bezahlt im September']);
    const nach = new Map(s.kennzahlen.map((k) => [k.key, k]));
    expect(nach.get('offen')).toMatchObject({ wert: euro(500), zusatz: '2 Rechnungen, noch nicht fällig', to: ZIEL.rechnungen });
    // Rot nur, wo etwas überfällig ist.
    expect(nach.get('ueberfaellig')).toMatchObject({
      // Die Grenze der Messlatte ist alles, was noch aussteht: 500 offen und 150 überfällig (V11).
      wert: euro(150), zusatz: '1 Rechnung, 23 % der Außenstände', latte: { ist: 150, soll: 650 }, to: ZIEL.rechnungenUeberfaellig, ton: 'danger',
    });
    const verrechnen = s.abschnitte.find((a) => a.key === 'verrechnen');
    expect(verrechnen?.zeilen.find((z) => z.key === 'scheine')).toMatchObject({
      titel: '2 Scheine nicht verrechnet',
      status: { text: '1 über 4 Wochen', ton: 'warn' }, schritt: 'Verrechnen', to: ZIEL.scheine('nicht-verrechnet'),
    });
    expect(nach.get('bezahlt')).toMatchObject({ wert: euro(1234.5), zusatz: '4 Rechnungen', to: ZIEL.rechnungenSicht('bezahlt-monat') });
  });

  it('Gegenprobe: ohne Überfälliges kein Rot — und ohne Recht auf Rechnungen keine Geldkennzahl (M24)', () => {
    const daten = { forderungen: forderungsStand([rechnung({ id: 'RE-1', dueDate: '2026-10-14' })], HEUTE, undefined, 3), bezahltImMonat: { summe: 0, anzahl: 0 } };
    const ueber = startseite(daten, umfeld()).kennzahlen.find((k) => k.key === 'ueberfaellig');
    expect(ueber).toMatchObject({ wert: euro(0), zusatz: 'keine Rechnung' });
    expect(ueber?.ton).toBeUndefined();

    const ohne = startseite(daten, umfeld({ darf: (z) => !z.startsWith('/invoices') }));
    expect(ohne.kennzahlen).toEqual([]);
  });

  /*
    DIE STAND-ZEILE (E22, 25.10.2026) lässt aus, wo nichts zu tun ist. Die
    Entscheidung trifft der Aufbau, nicht die Darstellung: nur er weiß, ob
    „€ 0,00“ eine leere Arbeitsliste ist oder ein Rücklass, der noch zählt.
  */
  it('markiert leere Arbeitszahlen als leer — Bezahlt im Monat nie (E22)', () => {
    const s = startseite({ forderungen: forderungsStand([], HEUTE, undefined, 3), unverrechnet: offen(), bezahltImMonat: { summe: 0, anzahl: 0 } }, umfeld());
    const nach = new Map(s.kennzahlen.map((k) => [k.key, k]));
    expect(nach.get('offen')?.leer).toBe(true);
    expect(nach.get('ueberfaellig')?.leer).toBe(true);
    // Auch null Eingänge sind eine Auskunft über den Monat.
    expect(nach.get('bezahlt')?.leer).toBeUndefined();
  });

  it('Gegenprobe: was offen oder überfällig ist, bleibt stehen (E22)', () => {
    const s = startseite({
      forderungen: forderungsStand([rechnung({ id: 'RE-1', totalBrutto: 200, dueDate: '2026-10-14' })], HEUTE, undefined, 3),
      unverrechnet: offen(schein('s1', 3)),
    }, umfeld());
    const nach = new Map(s.kennzahlen.map((k) => [k.key, k]));
    expect(nach.get('offen')?.leer).toBe(false);
    expect(nach.get('ueberfaellig')?.leer).toBe(true);
  });

  it('Gegenprobe: ein überfälliger Rücklass-Rest hält „Überfällig“ in der Zeile (E22)', () => {
    const s = startseite({
      forderungen: forderungsStand([rechnung({
        id: 'RE-4', totalBrutto: 1200, dueDate: '2026-09-15',
        ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-09-01',
      })], HEUTE, undefined, 3),
    }, umfeld());
    expect(s.kennzahlen.find((k) => k.key === 'ueberfaellig')?.leer).toBe(false);
  });

  /*
    NICHT VERRECHNET IST ARBEIT, KEIN STAND (E22, 25.10.2026). Die Zahl
    stand im Stand und unter „Braucht dich heute“ nur ab vier Wochen. Jetzt fehlt sie
    im Stand und steht unter „Braucht dich heute“ immer — frisch ruhig, alt mit
    Achtung-Punkt.
  */
  it('Stand ohne „Nicht verrechnet“ — die Scheine stehen unter „Braucht dich heute“ (E22)', () => {
    const s = startseite({ unverrechnet: offen(schein('s1', 40)) }, umfeld());
    expect(s.kennzahlen.some((k) => k.key === 'unverrechnet')).toBe(false);
    expect(s.abschnitte.find((a) => a.key === 'verrechnen')?.zeilen[0]).toMatchObject({ key: 'scheine', titel: '1 Schein nicht verrechnet' });
  });

  it('Buchhaltung: auch ein frischer Schein steht da — ruhig, ohne Achtung-Punkt (E22)', () => {
    const s = startseite({ unverrechnet: offen(schein('s1', 3), schein('s2', 10)) }, umfeld());
    expect(s.abschnitte.find((a) => a.key === 'verrechnen')?.zeilen).toEqual([expect.objectContaining({
      key: 'scheine', titel: '2 Scheine nicht verrechnet', detail: 'alle jünger als 4 Wochen',
      schritt: 'Verrechnen', to: ZIEL.scheine('nicht-verrechnet'),
    })]);
    expect(s.abschnitte.find((a) => a.key === 'verrechnen')?.zeilen[0].status).toBeUndefined();
  });

  it('Geschäftsführung: ein Thema unter „Diese Woche“, frisch ruhig, alt mit Achtung-Punkt (E22)', () => {
    const leitung = (d: Parameters<typeof startseite>[0]) => startseite(d, umfeld({ rolle: 'leitung' }));
    const thema = (d: Parameters<typeof startseite>[0]) =>
      leitung(d).abschnitte.flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])])
        .find((z) => z.key === 'scheine');
    expect(thema({ unverrechnet: offen(schein('s1', 3)) })).toMatchObject({ detail: 'alle jünger als 4 Wochen', schritt: 'Verrechnen' });
    expect(thema({ unverrechnet: offen(schein('s1', 3)) })?.status).toBeUndefined();
    expect(thema({ unverrechnet: offen(schein('s1', 3), schein('s2', 40)) })).toMatchObject({ status: { text: '1 über 4 Wochen', ton: 'warn' }, schritt: 'Verrechnen' });
    expect(leitung({ unverrechnet: offen(schein('s1', 3)) }).kennzahlen.some((k) => k.key === 'unverrechnet')).toBe(false);
  });

  it('Gegenprobe: ohne nicht verrechnete Scheine und Stunden kein Abschnitt (E22)', () => {
    expect(startseite({ unverrechnet: offen(), offeneStunden: [] }, umfeld()).abschnitte.some((a) => a.key === 'verrechnen')).toBe(false);
  });

  // Rücklass (05.10.2026): der nicht fällige Teil einer überfälligen Rechnung bleibt offen.
  it('ein noch nicht fälliger Rücklass zählt unter „Offen“, samt seiner Rechnung', () => {
    const s = startseite({
      forderungen: forderungsStand([rechnung({
        id: 'RE-4', totalBrutto: 1200, dueDate: '2026-09-15',
        ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-09-01',
      })], HEUTE, undefined, 3),
    }, umfeld());
    const nach = new Map(s.kennzahlen.map((k) => [k.key, k]));
    expect(nach.get('ueberfaellig')).toMatchObject({ wert: euro(1140), zusatz: '1 Rechnung, 95 % der Außenstände' });
    expect(nach.get('offen')).toMatchObject({ wert: euro(60), zusatz: '1 Rechnung, noch nicht fällig' });
  });

  // Analyse 03.10.2026, Paket 1 — die eigenen Tage stehen nur einmal da.
  it('zeigt die eigene Person nicht zusätzlich unter „Personen mit Tagen ohne Buchung“', () => {
    const daten = {
      fehlendeTage: ['2026-10-12', '2026-10-13'],
      team: [
        { uid: 'ich', name: 'Bea Büro', fehlendeTage: 2, aeltesterTag: '2026-10-12' },
        { uid: 'max', name: 'Max Monteur', fehlendeTage: 1, aeltesterTag: '2026-10-13' },
      ],
    };
    const s = startseite(daten, umfeld({ ich: 'ich' }));
    const eigene = s.abschnitte.find((a) => a.titel === 'Deine Tage ohne Buchung');
    const team = s.abschnitte.find((a) => a.key === 'luecken');
    expect(eigene).toBeDefined();
    expect(team?.titel).toBe('Personen mit Tagen ohne Buchung');
    expect(team?.zeilen.map((z) => z.titel)).toEqual(['Max Monteur']);
    // Paket 2: auch die Buchhaltung bekommt den fehlenden Basiszinssatz — sie pflegt ihn.
    const zins = startseite({ basiszinsFehltAb: '2026-07-01' }, umfeld({ ich: 'ich' }));
    expect(zins.abschnitte.find((a) => a.key === 'basiszins')?.zeilen[0]).toMatchObject({
      titel: 'Basiszinssatz ab 01.07.2026 fehlt', to: ZIEL.einstellungen('rechnung'),
    });

    // Gegenprobe: ohne eigene Kennung stünde sie doppelt — genau der gemeldete Fall.
    const vorher = startseite(daten, umfeld());
    expect(vorher.abschnitte.find((a) => a.key === 'luecken')?.zeilen).toHaveLength(2);
  });
});

describe('Projektleitung', () => {
  const p = (teil: Partial<Project> & { projectNumber: string }) =>
    ({ id: teil.projectNumber, companyId: 'b', customerName: 'K', address: '', status: 'Aktiv', ...teil }) as Project;

  it('ohne Einsatz: nicht pausiert, nicht erst später begonnen, nicht schon beendet', () => {
    const liste = ohneEinsatzListe([
      p({ projectNumber: 'A' }),
      p({ projectNumber: 'B' }),
      p({ projectNumber: 'P', status: 'Pausiert' }),
      p({ projectNumber: 'S', startDate: '2026-12-01' }),
      p({ projectNumber: 'E', endDate: '2026-09-01' }),
    ], [
      { projectNumber: 'A', date: '2026-10-05' },
      { projectNumber: 'B', date: '2026-09-11' },
    ], HEUTE);
    expect(liste).toEqual([{ projectNumber: 'B', zuletzt: '2026-09-11' }]);
  });

  it('am Budget erst ab 90 %', () => {
    // Seit P-3 wählt die Datenbank (`startseite_budget`, geprüft in `grosseBetriebe.test.ts`); hier zählt, was die Seite daraus macht.
    const a = budgetNahe({ ueber: 1, nah: 1, zeilen: [
      { projectNumber: 'B', titel: 'B', pct: 112, usedMin: 0, estimatedHours: 10 },
      { projectNumber: 'C', titel: 'C', pct: 90, usedMin: 0, estimatedHours: 10 },
    ] })!;
    expect(a.zeilen.map((z) => z.key)).toEqual(['budget-B', 'budget-C']);
  });

  /*
    STD:MIN WIE ÜBERALL (Testbericht Runde 6, G11): „25,0 von 12 Std“ stand
    nur hier als Dezimalzahl. Gegenprobe: mit `fmtStd` und `fmtStunden` steht
    wieder „27,9 von 30 Std“.
  */
  it('nennt verbrauchte und geplante Stunden in Std:Min', () => {
    const a = budgetNahe({ ueber: 1, nah: 1, zeilen: [
      { projectNumber: 'PR-2026-0189', titel: 'CT Bau', pct: 208, usedMin: 1500, estimatedHours: 12.5 },
      { projectNumber: 'PR-2026-0001', titel: 'Huber', pct: 93, usedMin: 1675, estimatedHours: 30 },
    ] })!;
    expect(a.zeilen.map((z) => z.detail)).toEqual([
      'PR-2026-0189 · 25:00 Std von 12:30 Std',
      'PR-2026-0001 · 27:55 Std von 30:00 Std',
    ]);
  });

  /*
    TESTBERICHT RUNDE 5, M1. Die Kennzahl sagt „alle im Budget“ nur, wenn der
    Budgetstand geladen ist — und rechnet aus Summen aller Buchungen
    (`startseite_budget`, dieselbe Rechnung wie `budgetStand`), nicht aus den eigenen.
  */
  describe('Kennzahl „Aktive Baustellen“', () => {
    const umfeld = (): Umfeld => ({
      rolle: 'projektleitung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false,
    });
    const kennzahl = (b: ReturnType<typeof budgetAntwort> | undefined) =>
      startseite({
        baustellen: baustellenStand([p({ projectNumber: 'A', estimatedHours: 8 })], HEUTE),
        budget: b && { ...b, zeilen: b.zeilen.map((z) => ({ ...z, titel: z.customerName!, usedMin: z.minuten })) },
      }, umfeld())
        .kennzahlen.find((k) => k.key === 'baustellen');

    it('zählt die Stunden aller, nicht nur die eigenen', () => {
      // 18:45 Std bei 8 Std Budget — zwei Personen, die Art entscheidet.
      const budget = budgetAntwort([p({ projectNumber: 'PR-A', estimatedHours: 8 })], [
        { projectNumber: 'A', art: 'fach', minuten: 600 },
        { projectNumber: 'A', art: 'fach', minuten: 525 },
        { projectNumber: 'A', art: 'helfer', minuten: 600 },
        { projectNumber: 'A', art: 'lehrling', minuten: 600 },
        { projectNumber: 'B', art: 'fach', minuten: 9999 },
      ]);
      expect(budget.zeilen).toEqual([expect.objectContaining({ projectNumber: 'PR-A', minuten: 1125, pct: 234 })]);
      expect(kennzahl(budget)?.zusatz).toBe('1 am Budgetlimit');
    });

    it('Gegenprobe: im Rahmen heißt weiter „alle im Budget“', () => {
      expect(kennzahl(budgetAntwort([p({ projectNumber: 'A', estimatedHours: 8 })], [
        { projectNumber: 'A', art: 'fach', minuten: 60 },
      ]))?.zusatz).toBe('alle im Budget');
    });

    it('ohne geladenen Budgetstand keine Entwarnung', () => {
      const k = kennzahl(undefined);
      expect(k?.wert).toBe(1);
      expect(k?.zusatz).toBeUndefined();
    });
  });

  /*
    Seit 15.11.2026 (Budget B3) wählt, ordnet und zählt die Datenbank
    (`wartungen_faellig_stand`: nur ohne Baustelle, nach dem Fälligkeitstag;
    geprüft in `tests/supabase/wartungenFaelligStand.test.ts`). Hier, wie die
    Startseite die Zeilen zeigt und die Zahl über alle nennt.
  */
  it('Wartungen: überfällige zuerst und rot — die Zahl über alle, drei Zeilen', () => {
    const w = (teil: Partial<Wartung> & { id: string }) =>
      ({ companyId: 'b', customerId: 'k', customerName: 'Koller', anlage: 'Therme', intervallMonate: 12, faelligAm: HEUTE, aktiv: true, ...teil }) as Wartung & { id: string };
    const a = wartungenOhneBaustelle({ anzahl: 240, ueberfaellig: 1, zeilen: [
      w({ id: 'weg', faelligAm: '2026-09-22' }),
      w({ id: 'bald', faelligAm: '2026-10-03' }),
    ] }, HEUTE)!;
    expect(a.zeilen.map((z) => z.key)).toEqual(['wartung-weg', 'wartung-bald']);
    expect(a.zeilen[0].status?.ton).toBe('fehl');
    expect(a.zeilen[1].status).toEqual({ text: 'diese Woche', ton: 'warn' });
    expect(a.anzahl).toBe(240);
    expect(a.weiter).toEqual({ to: ZIEL.wartungenOhneBaustelle });
    expect(wartungenOhneBaustelle({ anzahl: 0, ueberfaellig: 0, zeilen: [] }, HEUTE)).toBeNull();
  });

  /*
    A9 (Durchsicht 15.11.2026): eine eingeplante Wartung verschwand von der
    Startseite und wartete auf einen Handgriff, an den nichts erinnerte.
  */
  it('eingeplante Wartungen: erst die mit Vorschlag (Sprung in „Erledigt“), dann die fälligen mit Weg zur Baustelle', () => {
    const w = (teil: Partial<Wartung> & { id: string }) =>
      ({ companyId: 'b', customerId: 'k', customerName: 'Koller', anlage: 'Therme', intervallMonate: 12, faelligAm: HEUTE, aktiv: true, ...teil }) as Wartung & { id: string };
    // Die Datenbank gibt nur die fälligen mit offener Baustelle und ohne Vorschlag.
    const a = wartungenEingeplant(
      { anzahl: 1, ueberfaellig: 1, zeilen: [w({ id: 'geplant', faelligAm: '2026-09-20', offeneBaustelle: 'PR-9' })] },
      [{ wartungId: 'erledigt', anlage: 'Therme', kunde: 'Koller', baustelle: 'PR-8', baustelleId: 'p8', am: '2026-09-25', grund: 'schein' }],
      HEUTE,
    )!;
    expect(a.zeilen.map((z) => z.key)).toEqual(['wartung-erledigt-erledigt', 'wartung-eingeplant-geplant']);
    expect(a.zeilen[0]).toMatchObject({
      detail: 'Schein vom 25.09.2026 auf PR-8 unterschrieben', status: { ton: 'warn' }, to: '/wartungen?erledigt=erledigt&am=2026-09-25',
    });
    expect(a.zeilen[1]).toMatchObject({ status: { text: 'überfällig', ton: 'fehl' }, to: ZIEL.baustelle('PR-9') });
    expect(a.anzahl).toBe(2);
    expect(wartungenEingeplant({ anzahl: 0, ueberfaellig: 0, zeilen: [] }, [], HEUTE)).toBeNull();
  });

  it('Auslastung: verplante durch verfügbare Personentage, ohne Feiertag und Abwesenheit', () => {
    const woche = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'];
    const leute = [
      { uid: 'a', role: 'Mitarbeiter' as const, active: true },
      { uid: 'b', role: 'Mitarbeiter' as const, active: true },
      { uid: 'c', role: 'Buchhaltung' as const, active: true },
    ];
    // 26.10. Nationalfeiertag: 2 × 4 Tage = 8, b am Freitag krank: 7 verfügbar.
    const wert = auslastung(leute, null, [
      { userId: 'a', date: '2026-10-27' },
      { userId: 'a', date: '2026-10-27' },
      { userId: 'b', date: '2026-10-28' },
      { userId: 'b', date: '2026-10-30' },
      { userId: 'c', date: '2026-10-28' },
    ], [{ userId: 'b', von: '2026-10-30', bis: '2026-10-30', grund: 'Krank', zeiten: null }], woche);
    expect(wert).toBe(Math.round((2 / 7) * 100));
  });

  it('V1: „Eingeteilte fehlen“ — heute leise, morgen unbesetzt als Warnung, Grund nur wo sichtbar', () => {
    const a = eingeteilteFehlen('2026-10-13', [
      { datum: '2026-10-13', projectNumber: 'B-1', customerName: 'Huber', namen: ['Max'], fehlen: [{ name: 'Lisa', grund: null }], unbesetzt: false },
      { datum: '2026-10-14', projectNumber: 'B-3', customerName: 'Gruber', namen: [], fehlen: [{ name: 'Max', grund: 'Urlaub' }], unbesetzt: true },
    ])!;
    expect(a.zeilen.map((z) => [z.detail, z.status])).toEqual([
      ['Lisa abwesend', { text: 'heute', ton: 'leise' }],
      ['Max (Urlaub) — niemand da', { text: 'morgen', ton: 'warn' }],
    ]);
    expect(eingeteilteFehlen('2026-10-13', [])).toBeNull();
  });

  it('P-6: ein Termin ohne seine Teilnehmer steht im selben Abschnitt — auch wenn kein Einsatz betroffen ist', () => {
    const a = eingeteilteFehlen('2026-10-13', [], [
      { id: 't1', datum: '2026-10-14', kopf: 'Besichtigung · ab 08:00', ort: 'Familie Huber · B-1', fehlen: [{ name: 'Max', grund: null }], unbesetzt: true },
    ])!;
    expect(a.zeilen).toHaveLength(1);
    expect(a.zeilen[0]).toMatchObject({
      titel: 'Besichtigung · ab 08:00 · Familie Huber · B-1', detail: 'Max abwesend — niemand da',
      status: { text: 'morgen', ton: 'warn' }, schritt: 'Umplanen',
    });
  });

  /*
    P9 (Durchsicht 15.11.2026): der Betriebsurlaub ist keine verfügbare Zeit.
    Gegenprobe: vorher zählte die Woche Betriebsurlaub als verfügbar und
    zeigte „0 %“ statt keiner Zahl.
  */
  it('P9: der Betriebsurlaub zählt nicht als verfügbar — außer für Ausgenommene', () => {
    const woche = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15'];
    const leute = [
      { uid: 'a', role: 'Mitarbeiter' as const, active: true },
      { uid: 'b', role: 'Mitarbeiter' as const, active: true },
    ];
    const zu = [{ von: '2026-11-09', bis: '2026-11-15', ausgenommen: [] as string[] }];
    expect(auslastung(leute, null, [], [], woche, zu)).toBeNull();
    // b arbeitet im Betriebsurlaub (Notdienst) und ist an zwei Tagen eingeteilt: 2 von 5.
    expect(auslastung(leute, null, [{ userId: 'b', date: '2026-11-09' }, { userId: 'b', date: '2026-11-10' }], [], woche,
      [{ ...zu[0], ausgenommen: ['b'] }])).toBe(40);
    // Bleibt gleich: ohne Betriebsurlaub wie bisher.
    expect(auslastung(leute, null, [{ userId: 'b', date: '2026-11-09' }], [], woche)).toBe(10);
  });
});

describe('Geschäftsführung und Administrator', () => {
  const umfeld = (teil: Partial<Umfeld> = {}): Umfeld => ({
    rolle: 'leitung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: true, ...teil,
  });

  it('ordnet Themen nach Dringend, Heute, Diese Woche — je höchstens drei, der Rest klappt auf', () => {
    const abschnitte = themenAbschnitte(Array.from({ length: 5 }, (_, i) => ({
      key: `t${i}`, titel: `T${i}`, wann: i === 0 ? 'ueberfaellig' as const : 'woche' as const, to: '/x',
    })));
    expect(abschnitte.map((a) => a.titel)).toEqual(['Dringend', 'Diese Woche']);
    expect(abschnitte[1].weiter && 'aufklappen' in abschnitte[1].weiter).toBe(true);
  });

  it('Lagerarbeit nur, wenn der Betrieb keine Verwaltung hat', () => {
    const orders = [anf({ id: 'o' })];
    const mit = startseite({ orders, hatVerwaltung: true }, umfeld());
    const ohne = startseite({ orders, hatVerwaltung: false }, umfeld());
    const titel = (s: typeof mit) => s.abschnitte.flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])].map((z) => z.titel));
    expect(titel(mit).some((t) => /Anforderung/.test(t))).toBe(false);
    expect(titel(ohne).some((t) => /1 Anforderung offen/.test(t))).toBe(true);
  });

  it('der fehlende Basiszinssatz steht unter Dringend', () => {
    const s = startseite({ basiszinsFehltAb: '2026-07-01' }, umfeld());
    expect(s.abschnitte[0].titel).toBe('Dringend');
    expect(s.abschnitte[0].zeilen[0].titel).toBe('Basiszinssatz ab 01.07. fehlt');
    expect(s.zaehlwort).toBe('Thema');
  });

  /*
    TESTBERICHT RUNDE 5, M2 — sperren die Firmendaten jede Rechnung, steht das
    ganz vorn unter „Dringend“ und in Rot, vor allem anderen.
  */
  describe('Firmendaten für Rechnungen (Runde 5, M2)', () => {
    const viel = {
      basiszinsFehltAb: '2026-07-01',
      fehlendeTage: ['2026-09-28'],
      forderungen: forderungsStand([{ id: 'RE-1', invoiceNumber: 'RE-1', customerName: 'K', paymentStatus: 'Offen', totalBrutto: 100,
        invoiceDate: '2026-07-01', dueDate: '2026-07-15', mahnstufe: 0 } as Invoice & { id: string }], HEUTE, undefined, 3),
    };

    it('sperren sie jede Rechnung: ganz vorn unter „Dringend“, in Rot, mit allem, was fehlt', () => {
      const s = startseite({ ...viel, firmaFehlt: ['gültige IBAN', 'Firmenbuchgericht'], firmaSperrt: ['gültige IBAN'] }, umfeld());
      expect(s.abschnitte[0].titel).toBe('Dringend');
      expect(s.abschnitte[0].zeilen[0]).toMatchObject({
        key: 'firma',
        titel: 'Keine Rechnung möglich: Firmendaten unvollständig',
        detail: 'fehlt: gültige IBAN, Firmenbuchgericht',
        status: { text: 'gesperrt', ton: 'fehl' },
        schritt: 'Ergänzen',
        to: ZIEL.einstellungen('firma'),
      });
      // Nur einmal, nicht zusätzlich unter „Diese Woche“.
      const alle = s.abschnitte.flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])]);
      expect(alle.filter((z) => z.key === 'firma')).toHaveLength(1);
    });

    it('Gegenprobe: was nur warnt, bleibt leise unter „Diese Woche“', () => {
      const s = startseite({ firmaFehlt: ['Firmenbuchgericht'], firmaSperrt: [] }, umfeld());
      expect(s.abschnitte.map((a) => a.titel)).toEqual(['Diese Woche']);
      expect(s.abschnitte[0].zeilen[0]).toMatchObject({
        key: 'firma', titel: 'Firmendaten für Rechnungen unvollständig', schritt: 'Ergänzen',
      });
    });
  });

  /*
    RUNDE 7, 6.1: das Update hat den abgewählten Haken „Im Firmenbuch
    eingetragen“ bei einer GmbH, AG, KG … zurückgesetzt — die
    Geschäftsführung erfährt es einmal, bis sie es zur Kenntnis nimmt.
  */
  it('meldet den zurückgesetzten Firmenbuch-Haken, mit dem Weg in die Firmendaten', () => {
    const s = startseite({ firmenbuchKorrigiertAm: Date.parse('2026-09-30T08:00:00Z') }, umfeld());
    const zeilen = s.abschnitte.flatMap((a) => a.zeilen);
    expect(zeilen.find((z) => z.key === 'firmenbuch-haken')).toMatchObject({
      titel: '„Im Firmenbuch eingetragen“ wieder gesetzt',
      to: ZIEL.einstellungen('firma'),
      schritt: 'Ansehen',
    });
  });

  it('Gegenprobe: zur Kenntnis genommen (leer) — keine Zeile', () => {
    for (const d of [{ firmenbuchKorrigiertAm: null }, {}]) {
      const s = startseite(d, umfeld());
      expect(s.abschnitte.flatMap((a) => a.zeilen).some((z) => z.key === 'firmenbuch-haken')).toBe(false);
    }
  });

  // Paket 2 (03.10.2026) — ein Reiter für Buchhaltung und Leitung.
  it('führt beim fehlenden Basiszinssatz auf „Rechnungsvorgaben“', () => {
    const s = startseite({ basiszinsFehltAb: '2026-07-01' }, umfeld());
    expect(s.abschnitte[0].zeilen[0]).toMatchObject({ to: ZIEL.einstellungen('rechnung'), detail: 'Einstellungen · Rechnungsvorgaben' });
  });

  // Korrektur zu Paket 1: auch die Leitung hat ihre eigenen Tage schon als Thema.
  it('zählt die eigene Person nicht zusätzlich unter „Personen mit Tagen ohne Buchung“', () => {
    const daten = {
      fehlendeTage: ['2026-10-12'],
      team: [
        { uid: 'chef', name: 'Chefin', fehlendeTage: 1, aeltesterTag: '2026-10-12' },
        { uid: 'max', name: 'Max Monteur', fehlendeTage: 2, aeltesterTag: '2026-10-12' },
      ],
    };
    const zeilen = (x: ReturnType<typeof startseite>) =>
      x.abschnitte.flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])]);
    const mit = zeilen(startseite(daten, umfeld({ ich: 'chef' })));
    expect(mit.find((z) => z.key === 'eigene-tage')).toBeDefined();
    expect(mit.find((z) => z.key === 'luecken')?.titel).toBe('1 Person mit Tagen ohne Buchung');
    // Gegenprobe: ohne eigene Kennung zählte sie doppelt.
    const ohne = zeilen(startseite(daten, umfeld()));
    expect(ohne.find((z) => z.key === 'luecken')?.titel).toBe('2 Personen mit Tagen ohne Buchung');
  });

  it('keine Zeile auf eine Seite, die die Rolle nicht sehen darf', () => {
    const s = startseite({ orders: [anf({ id: 'o', isUrgent: true })], hatVerwaltung: false }, umfeld({ darf: (z) => !z.startsWith('/anforderungen') }));
    expect(s.abschnitte).toEqual([]);
  });
});

describe('Personen: Lehrzeit und Leitung ohne E-Mail', () => {
  const person = (teil: Partial<AppUser> & { uid: string }): AppUser => ({
    id: teil.uid, companyId: 'b', name: teil.uid, email: `${teil.uid}@betrieb.at`, role: 'Mitarbeiter', active: true, ...teil,
  });
  // Lehrbeginn 01.11.2023, 36 Monate → letzter Tag 31.10.2026 (31 Tage nach dem 30.09.).
  const lehrling = (uid: string, lehrbeginn: string, teil: Partial<AppUser> = {}) =>
    person({ uid, einstufung: 'lehrling', lehrbeginn, lehrzeitMonate: 36, ...teil });

  it('nennt Lehrzeiten, die in 30 Tagen enden oder schon geendet haben, früheste zuerst', () => {
    const z = lehrzeitEnden([
      lehrling('bald', '2023-10-30'), // Ende 29.10.2026, in 29 Tagen
      lehrling('vorbei', '2023-09-01'), // Ende 31.08.2026
      lehrling('genau', '2023-10-31'), // Ende 30.10.2026, in 30 Tagen
    ], HEUTE);
    expect(z.map((x) => [x.uid, x.ende])).toEqual([
      ['vorbei', '2026-08-31'], ['bald', '2026-10-29'], ['genau', '2026-10-30'],
    ]);
  });

  it('Gegenprobe: später endend, umgestuft, ohne Lehrbeginn oder deaktiviert — keine Zeile', () => {
    expect(lehrzeitEnden([
      lehrling('spaeter', '2023-11-01'), // Ende 31.10.2026, in 31 Tagen
      lehrling('umgestuft', '2023-09-01', { einstufung: 'facharbeiter' }),
      lehrling('ohne', '2023-09-01', { lehrbeginn: null }),
      lehrling('weg', '2023-09-01', { active: false }),
    ], HEUTE)).toEqual([]);
  });

  it('meldet die einzige Leitung, wenn sie keine E-Mail hat', () => {
    const chef = person({ uid: 'chef', role: 'Administrator', email: 'chef@benutzer.senklot.invalid' });
    expect(einzigeLeitungOhneMail([chef, person({ uid: 'm' })])).toBe(true);
    // Eine deaktivierte zweite Leitung hilft nicht.
    expect(einzigeLeitungOhneMail([chef, person({ uid: 'alt', role: 'Geschäftsführung', active: false })])).toBe(true);
  });

  it('Gegenprobe: Leitung mit E-Mail oder eine zweite Leitung — keine Meldung', () => {
    const ohne = person({ uid: 'chef', role: 'Administrator', email: 'chef@benutzer.senklot.invalid' });
    expect(einzigeLeitungOhneMail([person({ uid: 'chefin', role: 'Geschäftsführung' })])).toBe(false);
    expect(einzigeLeitungOhneMail([ohne, person({ uid: 'gf', role: 'Geschäftsführung', email: 'gf@benutzer.senklot.invalid' })])).toBe(false);
    expect(einzigeLeitungOhneMail([])).toBe(false);
  });

  const umfeld = (teil: Partial<Umfeld> = {}): Umfeld => ({
    rolle: 'leitung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, ...teil,
  });
  const zeilen = (s: ReturnType<typeof startseite>) =>
    s.abschnitte.flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])]);

  it('eine Lehrzeit führt in die Akte; eine vergangene steht unter Dringend', () => {
    const bald = startseite({ lehrzeitEnden: [{ uid: 'u1', name: 'Anna Huber', ende: '2026-10-29' }] }, umfeld());
    expect(bald.abschnitte[0].titel).toBe('Diese Woche');
    expect(zeilen(bald)[0]).toMatchObject({ titel: 'Lehrzeit von Anna Huber endet am 29.10.', to: '/user-mgmt/u1' });

    const vorbei = startseite({ lehrzeitEnden: [{ uid: 'u1', name: 'Anna Huber', ende: '2026-08-31' }] }, umfeld());
    expect(vorbei.abschnitte[0].titel).toBe('Dringend');
    expect(zeilen(vorbei)[0].titel).toBe('Lehrzeit von Anna Huber endete am 31.08.');
  });

  it('mehrere Lehrzeiten führen in die Benutzerverwaltung und nennen alle', () => {
    const s = startseite({ lehrzeitEnden: [
      { uid: 'u1', name: 'Anna', ende: '2026-10-10' }, { uid: 'u2', name: 'Ben', ende: '2026-10-20' },
    ] }, umfeld());
    expect(zeilen(s)[0]).toMatchObject({ titel: '2 Lehrzeiten enden', detail: 'Anna 10.10., Ben 20.10.', to: '/user-mgmt' });
  });

  /*
    V14 (Durchsicht 15.11.2026): eine Bitte um ein neues Passwort aus der
    Anmeldemaske steht unter „Heute“ und führt in die Akte. GEGENPROBE
    (Erwartung): ohne das Thema sind diese drei Fälle rot.
  */
  it('eine Bitte um ein neues Passwort steht unter Heute und führt in die Akte', () => {
    const s = startseite({ passwortBitten: [{ uid: 'm1', name: 'Max Huber', seit: Date.parse(`${HEUTE}T09:12:00+02:00`) }] }, umfeld());
    expect(s.abschnitte[0].titel).toBe('Heute');
    expect(zeilen(s)[0]).toMatchObject({
      titel: 'Max Huber bittet um ein neues Passwort',
      detail: 'seit 09:12 · in der Akte ein Startpasswort vergeben',
      to: '/user-mgmt/m1',
    });
    const zwei = startseite({ passwortBitten: [
      { uid: 'm1', name: 'Max', seit: 1 }, { uid: 'm2', name: 'Eva', seit: 2 },
    ] }, umfeld());
    expect(zeilen(zwei)[0]).toMatchObject({ titel: '2 bitten um ein neues Passwort', to: '/user-mgmt' });
  });

  /*
    S-4 (Durchsicht 23.11.2026). GEGENPROBE (Erwartung): ohne das Thema in
    `aufbau.ts` fehlt die Zeile — rot.
  */
  it('ein Notzugang des Supports steht unter Heute, offen vor beendet, und führt zum Supportzugang', () => {
    const zu = { id: 'n1', grund: 'Betrieb ausgesperrt', von: 1, bis: Date.parse(`${HEUTE}T09:00:00+02:00`), offen: false, zugriffe: 7 };
    const tag = `${HEUTE.slice(8, 10)}.${HEUTE.slice(5, 7)}.`;
    const s = startseite({ notzugaenge: [zu] }, umfeld());
    expect(s.abschnitte[0].titel).toBe('Heute');
    expect(zeilen(s)[0]).toMatchObject({
      titel: '1 Notzugang des Senklot-Supports', detail: `Betrieb ausgesperrt · beendet am ${tag}, 7 Zugriffe`, to: '/settings/support',
    });
    const auf = { ...zu, id: 'n2', bis: Date.parse(`${HEUTE}T21:30:00+02:00`), offen: true };
    expect(zeilen(startseite({ notzugaenge: [zu, auf] }, umfeld()))[0]).toMatchObject({
      titel: 'Der Senklot-Support hat einen Notzugang geöffnet', detail: `Betrieb ausgesperrt · bis ${tag}, 21:30`,
    });
    expect(startseite({ notzugaenge: [] }, umfeld()).abschnitte).toEqual([]);
  });

  it('Bitten nur für aktive Personen der Belegschaft, älteste zuerst', () => {
    const b = passwortBitten(
      [{ userId: 'm2', angefragtAm: 20 }, { userId: 'weg', angefragtAm: 5 }, { userId: 'm1', angefragtAm: 10 }, { userId: 'fremd', angefragtAm: 1 }],
      [person({ uid: 'm1', name: 'Max' }), person({ uid: 'm2', name: 'Eva' }), person({ uid: 'weg', name: 'Alt', active: false })],
    );
    expect(b).toEqual([{ uid: 'm1', name: 'Max', seit: 10 }, { uid: 'm2', name: 'Eva', seit: 20 }]);
  });

  it('„seit“ nennt heute die Uhrzeit, sonst den Tag', () => {
    expect(seitText(Date.parse(`${HEUTE}T14:05:00+02:00`), HEUTE)).toBe('seit 14:05');
    expect(seitText(Date.parse('2026-01-03T14:05:00+01:00'), HEUTE)).toBe('seit 03.01.');
  });

  it('die Leitung ohne E-Mail steht unter Diese Woche — und nur, wo die Benutzerverwaltung offen ist', () => {
    const s = startseite({ einzigeLeitungOhneMail: true }, umfeld());
    expect(zeilen(s)[0]).toMatchObject({ titel: 'Nur ein Leitungskonto, ohne E-Mail', to: '/user-mgmt' });
    expect(startseite({ einzigeLeitungOhneMail: true }, umfeld({ darf: (z) => !z.startsWith('/user-mgmt') })).abschnitte).toEqual([]);
  });
});

describe('Die Ziele der Startseite', () => {
  const ziele = [
    ZIEL.zeitFehlend, ZIEL.zeitTag(HEUTE), ZIEL.meineAbholbereit, ZIEL.lagerKnapp, ZIEL.rechnungenUeberfaellig,
    ZIEL.rechnung('RE-1'), ZIEL.schein('s1'), ZIEL.luecken('2026-09'), ZIEL.urlaubsantraege, ZIEL.tag(HEUTE, 'unbesetzt'),
    ZIEL.woche, ZIEL.baustelle('PR-1'), ZIEL.wartungenOhneBaustelle, ZIEL.einsatzplan,
    ZIEL.wartungen, ZIEL.wartungErledigt('w1', HEUTE),
    ...ANFORDERUNGS_FILTER.map(ZIEL.anforderungen), ...BAUSTELLEN_FILTER.map(ZIEL.baustellen),
    ...SCHEIN_FILTER.map(ZIEL.scheine), ...RECHNUNGS_SICHTEN.map(ZIEL.rechnungenSicht),
    ZIEL.einstellungen('saetze'), ZIEL.einstellungen('konten'), ZIEL.einstellungen('firma'),
    ZIEL.benutzerverwaltung, ZIEL.benutzer('u1'),
  ];

  it.each(ziele)('%s ist eine bekannte Seite', (ziel) => {
    // Der Administrator sieht jede Seite; ein unbekannter Pfad wäre ein Link ins Leere.
    const rolle = ziel.startsWith('/my-schedule') ? 'Mitarbeiter' : 'Administrator';
    expect(darfZiel(rolle, ziel)).toEqual({ ok: true });
  });

  it('der Grundpfad entscheidet über die Sichtbarkeit — wie im Menü', () => {
    expect(grundpfad('/assignments/tag?datum=2026-09-30')).toBe('/assignments');
    expect(canAccess('Verwaltung', grundpfad(ZIEL.anforderungen('offen')))).toBe(true);
    expect(canAccess('Mitarbeiter', grundpfad(ZIEL.anforderungen('offen')))).toBe(false);
  });
});

describe('Sonderurlaub auf der Startseite (Plan 10.3)', () => {
  const antrag = (id: string, art: Freistellung['art'], von: string) => ({
    id, companyId: 'perl', userId: `u-${id}`, userName: `Person ${id}`, art, von, bis: von, status: 'Beantragt' as const,
  }) as Freistellung;
  const daten = { freistellungen: [antrag('a', 'dienstverhinderung', '2026-11-11'), antrag('b', 'unbezahlt', '2026-11-16')] };

  it('die Buchhaltung sieht offenen Sonderurlaub — ohne den unbezahlten, über den sie nicht entscheidet', () => {
    const s = startseite(daten, {
      rolle: 'buchhaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, freistellungBestaetigen: true,
    });
    const ab = s.abschnitte.find((a) => a.key === 'sonderurlaub');
    expect(ab?.zeilen.map((z) => z.titel)).toEqual(['Person a']);
    expect(ab?.zeilen[0].detail).toContain('Sonderurlaub');
    // Den Anlass nie auf der Startseite.
    expect(JSON.stringify(ab)).not.toMatch(/hochzeit|Eheschließung/);
  });

  it('ein offener Arztbesuch steht dort als Sonderurlaub — der Anlass bleibt auch hier weg (E35)', () => {
    const arzt = { ...antrag('c', 'dienstverhinderung', '2026-11-12'), anlass: 'arztbesuch', zeitVon: '08:00', zeitBis: '10:30' } as Freistellung;
    const s = startseite({ freistellungen: [arzt] }, {
      rolle: 'buchhaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, freistellungBestaetigen: true,
    });
    const ab = s.abschnitte.find((a) => a.key === 'sonderurlaub');
    expect(ab?.zeilen.map((z) => z.detail)).toEqual(['12.11.2026 · Sonderurlaub']);
    expect(JSON.stringify(ab)).not.toMatch(/arzt/i);
  });

  it('Gegenprobe: ohne das Recht kein Abschnitt', () => {
    const s = startseite(daten, {
      rolle: 'buchhaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false,
    });
    expect(s.abschnitte.find((a) => a.key === 'sonderurlaub')).toBeUndefined();
  });

  it('die Leitung sieht beide als ein Thema', () => {
    const s = startseite(daten, {
      rolle: 'leitung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: true, freistellungBestaetigen: true,
    });
    const zeilen = s.abschnitte.flatMap((a) => a.zeilen);
    expect(zeilen.some((z) => z.titel === '2 Anträge auf Sonderurlaub')).toBe(true);
  });
  // A15 (24.10.2026): ohne das Modul Urlaub führt der Abschnitt auf die eigene Seite.
  it('ohne das Modul Urlaub führt der Sonderurlaub auf seine eigene Seite — Abschnitt und Thema', () => {
    const b = startseite(daten, {
      rolle: 'buchhaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false,
      freistellungBestaetigen: true, sonderurlaubZiel: ZIEL.sonderurlaub,
    });
    expect(b.abschnitte.find((a) => a.key === 'sonderurlaub')?.zeilen[0].to).toBe('/sonderurlaub');
    const l = startseite(daten, {
      rolle: 'leitung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false,
      freistellungBestaetigen: true, sonderurlaubZiel: ZIEL.sonderurlaub,
    });
    expect(JSON.stringify(l)).toContain('/sonderurlaub');
  });

  it('bleibt gleich: mit dem Modul Urlaub auf die Urlaubsseite', () => {
    const s = startseite(daten, {
      rolle: 'buchhaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, freistellungBestaetigen: true,
    });
    expect(s.abschnitte.find((a) => a.key === 'sonderurlaub')?.zeilen[0].to).toBe(ZIEL.urlaubsantraege);
  });
});

/*
  RÜCKGABE NACH DER RECHNUNG (G-10, Paket 24): bis sie geklärt ist, bei
  Buchhaltung und Leitung. Gegenprobe: ohne den Abschnitt bleibt beides leer.
*/
describe('Rückgabe nach Rechnung', () => {
  const umfeldB = (rolle: Umfeld['rolle']): Umfeld => ({
    rolle, heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false,
  });
  const r = (nr: number) => ({
    id: `o${nr}`, rechnungId: `r${nr}`, rechnungNummer: `RE-${nr}`, kunde: 'Familie Huber', artikel: 'Muffe', einheit: 'Stk',
    menge: 2, netto: 24, am: Date.UTC(2026, 8, 20 + nr, 10),
  });

  it('Buchhaltung: je Rückgabe eine Zeile, die die Rechnung öffnet', () => {
    const a = startseite({ rueckgaben: [r(1), r(2)] }, umfeldB('buchhaltung')).abschnitte.find((x) => x.key === 'rueckgabe')!;
    expect(a).toMatchObject({ titel: 'Rückgabe nach Rechnung', anzahl: 2 });
    expect(a.zeilen[0]).toMatchObject({
      titel: 'Familie Huber', status: { text: 'zurück 21.09.', ton: 'warn' }, schritt: 'Gutschrift klären', to: '/invoices?suche=RE-1&oeffnen=r1',
    });
    expect(a.zeilen[0].detail).toMatch(/^RE-1 · 2\sStk Muffe$/);
  });

  it('Leitung: eine Zeile — bei einer mit Sprung zur Rechnung, bei mehreren zur Liste', () => {
    const thema = (liste: ReturnType<typeof r>[]) =>
      startseite({ rueckgaben: liste }, umfeldB('leitung')).abschnitte.flatMap((x) => x.zeilen).find((z) => z.key === 'rueckgabe');
    expect(thema([r(1)])).toMatchObject({ titel: '1 Rückgabe nach Rechnung', to: '/invoices?suche=RE-1&oeffnen=r1' });
    // Mehr, als ein Abschnitt zeigt: gezählt werden alle.
    expect(thema(Array.from({ length: 9 }, (_, i) => r(i + 1)))).toMatchObject({ titel: '9 Rückgaben nach Rechnung', to: '/invoices' });
  });

  it('gleich bleibt: ohne Rückgabe steht nichts da', () => {
    for (const rolle of ['buchhaltung', 'leitung'] as const) {
      for (const d of [{}, { rueckgaben: [] }]) {
        const s = startseite(d, umfeldB(rolle));
        expect(s.abschnitte.some((x) => x.key === 'rueckgabe' || x.zeilen.some((z) => z.key === 'rueckgabe'))).toBe(false);
      }
    }
  });
});

/*
  BANKGARANTIE ENDET (10.10.2026). Endet die Garantie, mit der ein Rücklass
  abgelöst wurde, gehört die Urkunde zurück — sonst verrechnet die Bank
  weiter. 30 Tage davor „endet“, bis 30 Tage danach „Urkunde zurückfordern“.
*/
describe('Bankgarantie endet', () => {
  const g = (teil: Partial<GarantieZeile> & { id: string }): GarantieZeile => ({
    invoiceNumber: `RE-${teil.id}`, customerName: `Kunde ${teil.id}`, paymentStatus: 'Bezahlt',
    ruecklassGarantieAm: '2026-03-01', ruecklassGarantieBank: 'Raiffeisen', ruecklassGarantieNr: 'G-1',
    ruecklassGarantieBis: '2026-10-15', ...teil,
  });
  const umfeldB = (rolle: Umfeld['rolle']): Umfeld => ({
    rolle, heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false,
  });

  it('die Buchhaltung sieht, was bald endet, und was zurückzufordern ist — das Älteste zuerst', () => {
    const s = startseite({
      garantien: [g({ id: '1', ruecklassGarantieBis: '2026-10-15' }), g({ id: '2', ruecklassGarantieBis: '2026-09-20' })],
    }, umfeldB('buchhaltung'));
    const a = s.abschnitte.find((x) => x.titel === 'Bankgarantie endet')!;
    expect(a.zeilen.map((z) => [z.key, z.detail, z.status])).toEqual([
      ['garantie-2', 'RE-2 · Bankgarantie · Raiffeisen · G-1', { text: 'seit 20.09. — Urkunde zurückfordern', ton: 'warn' }],
      ['garantie-1', 'RE-1 · Bankgarantie · Raiffeisen · G-1', { text: 'endet 15.10.', ton: 'warn' }],
    ]);
    expect(a.zeilen[0].to).toBe(ZIEL.rechnung('RE-2'));
  });

  it('Gegenprobe: zu früh, zu lange vorbei, storniert oder nie abgelöst — keine Zeile', () => {
    const s = startseite({
      garantien: [
        g({ id: '3', ruecklassGarantieBis: '2026-11-01' }),
        g({ id: '4', ruecklassGarantieBis: '2026-08-30' }),
        g({ id: '5', paymentStatus: 'Storniert' }),
        g({ id: '6', ruecklassGarantieAm: undefined }),
      ],
    }, umfeldB('buchhaltung'));
    expect(s.abschnitte.some((x) => x.titel === 'Bankgarantie endet')).toBe(false);
    // Die Grenzen selbst zählen noch: 30 Tage davor und danach.
    expect(garantienBald([g({ id: '7', ruecklassGarantieBis: '2026-10-30' }), g({ id: '8', ruecklassGarantieBis: '2026-08-31' })], HEUTE)
      .map((x) => x.id)).toEqual(['8', '7']);
  });

  it('die Leitung sieht es als Thema der Woche', () => {
    const s = startseite({ garantien: [g({ id: '2', ruecklassGarantieBis: '2026-09-20' }), g({ id: '1' })] }, umfeldB('leitung'));
    const alle = s.abschnitte.flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])]);
    expect(alle.find((z) => z.key === 'garantie')).toMatchObject({
      titel: '2 Bankgarantien enden', detail: '1 Urkunde zurückfordern', status: { text: 'seit 20.09.', ton: 'warn' },
    });
  });
});

/*
  UNVERRECHNETE STUNDEN (23.10.2026). Eine Regiebaustelle über Wochen hat
  nicht für jede Buchung einen Schein — auf der Startseite fiel sie bisher
  nur über Scheine auf. Jetzt auch über ihre ältesten offenen Stunden.
*/
describe('Unverrechnete Stunden auf der Startseite', () => {
  const stunden = (nr: string, tage: number, kunde = 'Familie Huber') => ({
    stunden: { projectNumber: nr, kunde, minuten: 2550, aeltester: '2026-08-01' }, tage,
  });
  const buch = (teil: Partial<Umfeld> = {}): Umfeld => ({
    rolle: 'buchhaltung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, ...teil,
  });
  const leitung = (teil: Partial<Umfeld> = {}): Umfeld => ({
    rolle: 'leitung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false, ...teil,
  });
  const alleZeilen = (s: ReturnType<typeof startseite>) =>
    s.abschnitte.flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])]);

  /*
    SEIT E22 EINE SAMMELZEILE im Abschnitt „Nicht verrechnet“, für alle
    offenen Stunden, nicht nur die alten. Bei einer Baustelle führt sie direkt
    zu „Neue Rechnung“ mit ihr und nennt Kunde, Stunden und ältesten Tag.
  */
  it('Buchhaltung: eine Sammelzeile unter „Nicht verrechnet“ — bei einer Baustelle direkt zu ihrer Rechnung', () => {
    const eine = startseite({ offeneStunden: [stunden('2026-042', 60)] }, buch());
    const a = eine.abschnitte.find((x) => x.key === 'verrechnen')!;
    expect(a.titel).toBe('Nicht verrechnet');
    expect(a.zeilen).toEqual([expect.objectContaining({
      key: 'stunden',
      titel: '1 Baustelle mit Stunden nicht verrechnet',
      detail: 'Familie Huber · 42:30 Std seit 01.08.2026',
      status: { text: 'über 4 Wochen', ton: 'warn' },
      schritt: 'Verrechnen',
      to: '/invoices?neu=2026-042',
    })]);
    const zwei = startseite({ offeneStunden: [stunden('2026-042', 60), stunden('2026-050', 5)] }, buch());
    expect(zwei.abschnitte.find((x) => x.key === 'verrechnen')!.zeilen[0]).toMatchObject({
      // E98: zu den Rechnungen mit aufgeklappter Karte — sie beginnt sonst zugeklappt.
      titel: '2 Baustellen mit Stunden nicht verrechnet', detail: undefined, status: { text: '1 über 4 Wochen', ton: 'warn' }, to: '/invoices?zeige=unverrechnet',
    });
  });

  it('auch frische Stunden stehen da — ruhig, ohne Achtung-Punkt (E22)', () => {
    const s = startseite({ offeneStunden: [stunden('2026-042', 27), stunden('2026-050', 3)] }, buch());
    expect(s.abschnitte.find((x) => x.key === 'verrechnen')!.zeilen[0]).toMatchObject({
      detail: 'alle jünger als 4 Wochen', status: undefined, schritt: 'Verrechnen',
    });
  });

  it('Gegenprobe: ohne Recht auf Rechnungen keine Stundenzeile — die Scheine bleiben', () => {
    const s = startseite(
      { offeneStunden: [stunden('2026-042', 60)], unverrechnet: { anzahl: 1, alt: 0 } },
      buch({ darf: (z) => !z.startsWith('/invoices') }),
    );
    const zeilen = s.abschnitte.find((x) => x.key === 'verrechnen')!.zeilen;
    expect(zeilen.map((z) => z.key)).toEqual(['scheine']);
  });

  /*
    P-9 (Durchsicht 23.11.2026): eine Stunde, die nur auf dem Schein steht,
    wird nie verrechnet — und wer das nicht auf der Startseite sah, musste die
    Scheinliste von sich aus durchsehen. Gegenprobe: ohne die Zeile rot.
  */
  it('Buchhaltung: Scheine mit Stunden ohne Buchung stehen als dritte Zeile, mit Ziel auf die gefilterte Liste (P-9)', () => {
    const s = startseite({
      unverrechnet: { anzahl: 2, alt: 0 }, offeneStunden: [stunden('2026-042', 3)], ohneBuchung: { anzahl: 3, minuten: 750 },
    }, buch());
    const zeilen = s.abschnitte.find((x) => x.key === 'verrechnen')!.zeilen;
    expect(zeilen.map((z) => z.key)).toEqual(['scheine', 'stunden', 'ohne-buchung']);
    expect(zeilen[2]).toEqual({
      key: 'ohne-buchung', titel: '3 Scheine mit Stunden ohne Buchung', detail: '12:30 Std in keiner Zeiterfassung',
      schritt: 'Prüfen', to: '/worksheets?filter=ohne-buchung',
    });
  });

  it('Leitung: dasselbe als ein Thema unter „Diese Woche“; Einzahl, und ohne Minuten steht, dass nur die Baustelle nicht stimmt (P-9)', () => {
    const s = startseite({ ohneBuchung: { anzahl: 1, minuten: 0 } }, leitung());
    const a = s.abschnitte.find((x) => x.zeilen.some((z) => z.key === 'ohne-buchung'))!;
    expect(a.titel).toBe('Diese Woche');
    expect(a.zeilen.find((z) => z.key === 'ohne-buchung')).toMatchObject({
      titel: '1 Schein mit Stunden ohne Buchung', detail: 'auf einer anderen Baustelle gebucht',
      schritt: 'Prüfen', to: ZIEL.scheine('ohne-buchung'),
    });
  });

  it('Gegenprobe: nichts offen, nicht gefragt oder ohne Zugang zu den Scheinen — keine Zeile (P-9)', () => {
    for (const rolle of [buch, leitung]) {
      for (const ohneBuchung of [undefined, { anzahl: 0, minuten: 0 }]) {
        expect(alleZeilen(startseite({ ohneBuchung }, rolle())).some((z) => z.key === 'ohne-buchung')).toBe(false);
      }
      const zu = rolle({ darf: (z) => !z.startsWith('/worksheets') });
      expect(alleZeilen(startseite({ ohneBuchung: { anzahl: 2, minuten: 60 } }, zu)).filter((z) => z.key === 'ohne-buchung' && z.to)).toEqual([]);
    }
  });

  it('Leitung: ein Thema unter „Diese Woche“ — bei einer Baustelle direkt zu ihrer Rechnung', () => {
    const eine = alleZeilen(startseite({ offeneStunden: [stunden('2026-042', 40)] }, leitung()));
    expect(eine.find((z) => z.key === 'stunden')).toMatchObject({
      titel: '1 Baustelle mit Stunden nicht verrechnet',
      detail: 'Familie Huber · 42:30 Std seit 01.08.2026',
      to: '/invoices?neu=2026-042',
    });
    const zwei = alleZeilen(startseite({ offeneStunden: [stunden('2026-042', 40), stunden('2026-050', 30)] }, leitung()));
    expect(zwei.find((z) => z.key === 'stunden')).toMatchObject({
      titel: '2 Baustellen mit Stunden nicht verrechnet', to: '/invoices?zeige=unverrechnet',
    });
  });

  it('Gleichbleiben: ohne offene Stunden bleibt die Startseite, wie sie war', () => {
    const vorher = startseite({}, leitung());
    const nachher = startseite({ offeneStunden: [] }, leitung());
    expect(nachher).toEqual(vorher);
  });

  it('das Ziel gehört zu einer Seite, die Buchhaltung und Spitze betreten dürfen', () => {
    expect(grundpfad(ZIEL.rechnungFuer('PR-1/A'))).toBe('/invoices');
    expect(ZIEL.rechnungFuer('PR-1/A')).toBe('/invoices?neu=PR-1%2FA');
  });
});

/*
  WEN DIE SAMMELZEILE BETRIFFT (Testbericht Runde 6, G10): „2 Baustellen über
  dem Endtermin · Max Musterkunde“ nannte nur den ersten Kunden. Gegenprobe:
  mit `baustellenTitel(ende[0])` stehen die beiden ersten Fälle auf einem
  Namen; der dritte (ein Kunde, zwei Baustellen) hält fest, was gleich bleibt.
*/
describe('Sammelzeile „über dem Endtermin“ (Runde 6, G10)', () => {
  const leitung = (): Umfeld => ({
    rolle: 'leitung', heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false,
  });
  const bau = (nr: string, kunde: string, ende: string) =>
    ({ id: nr, projectNumber: nr, companyId: 'b', customerName: kunde, address: '', status: 'Aktiv', endDate: ende }) as Project;
  const zeile = (projekte: Project[]) =>
    startseite({ baustellen: baustellenStand(projekte, HEUTE) }, leitung()).abschnitte
      .flatMap((a) => [...a.zeilen, ...(a.weiter && 'aufklappen' in a.weiter ? a.weiter.aufklappen : [])])
      .find((z) => z.key === 'ende');

  it('nennt bei zwei Kunden beide, am längsten überzogen zuerst', () => {
    expect(zeile([bau('PR-2026-0189', 'CT Bau GmbH', '2026-09-20'), bau('PR-187', 'Max Musterkunde', '2026-09-01')]))
      .toMatchObject({ titel: '2 Baustellen über dem Endtermin', detail: 'Max Musterkunde, CT Bau GmbH' });
  });

  it('ab drei Kunden: zwei Namen und „und N weitere“', () => {
    expect(zeile([
      bau('A', 'Anna Auer', '2026-09-01'), bau('B', 'Bert Berger', '2026-09-02'),
      bau('C', 'Clara Czerny', '2026-09-03'), bau('D', 'Dora Danner', '2026-09-04'),
    ])?.detail).toBe('Anna Auer, Bert Berger und 2 weitere');
  });

  it('gleich geblieben: eine Baustelle, oder zwei desselben Kunden, nennen den Kunden einmal', () => {
    expect(zeile([bau('A', 'Max Musterkunde', '2026-09-01')])).toMatchObject({
      titel: '1 Baustelle über dem Endtermin', detail: 'Max Musterkunde',
    });
    expect(zeile([bau('A', 'Max Musterkunde', '2026-09-01'), bau('B', 'Max Musterkunde', '2026-09-10')])?.detail)
      .toBe('Max Musterkunde');
  });
});

/*
  MATERIAL FEHLT (M04b, E13): Einsätze der nächsten sieben Tage, deren
  Material niemand deckt — dieselbe Rechnung wie Woche und Tag. Die Leitung
  sieht ein Thema (heute, wenn ein Einsatz von heute betroffen ist), die
  Projektleitung einen Abschnitt mit Zeilen in die Tagesplanung.
*/
describe('Startseite — Material fehlt (M04b)', () => {
  const zeilen = [
    { datum: '2026-10-02', projectNumber: 'PR-2', text: 'Material fehlt: 2 Positionen' },
    { datum: HEUTE, projectNumber: 'PR-1', text: 'Material fehlt: 1 Position' },
  ];
  const projekte = [
    { id: 'p1', companyId: 'b', projectNumber: 'PR-1', customerName: 'Familie Huber', status: 'Aktiv' },
    { id: 'p2', companyId: 'b', projectNumber: 'PR-2', customerName: 'Hausverwaltung Lind', status: 'Aktiv' },
  ] as Project[];
  const umfeld = (rolle: Umfeld['rolle']): Umfeld => ({ rolle, heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false });

  it('Leitung: ein Thema unter „Heute“, mit dem ersten Einsatz — in die Tagesplanung, bei mehreren in die Woche', () => {
    const s = startseite({ materialFehlt: zeilen, projekte }, umfeld('leitung'));
    const thema = s.abschnitte.flatMap((a) => a.zeilen).find((z) => z.key === 'material-fehlt')!;
    expect(thema).toMatchObject({ titel: 'Material fehlt für 2 Einsätze', detail: 'Familie Huber, 30.09.', to: ZIEL.woche });
    const einer = startseite({ materialFehlt: [zeilen[0]], projekte }, umfeld('leitung')).abschnitte.flatMap((a) => a.zeilen)
      .find((z) => z.key === 'material-fehlt')!;
    expect(einer).toMatchObject({ titel: 'Material fehlt für 1 Einsatz', to: ZIEL.tag('2026-10-02') });
  });

  it('Projektleitung: ein Abschnitt, nach Tag geordnet, je Zeile in die Tagesplanung', () => {
    const s = startseite({ materialFehlt: zeilen, projekte }, umfeld('projektleitung'));
    const a = s.abschnitte.find((x) => x.titel === 'Material fehlt')!;
    expect(a.zeilen.map((z) => [z.titel, z.detail, z.to])).toEqual([
      ['Familie Huber', '30.09. · Material fehlt: 1 Position', ZIEL.tag(HEUTE)],
      ['Hausverwaltung Lind', '02.10. · Material fehlt: 2 Positionen', ZIEL.tag('2026-10-02')],
    ]);
  });

  it('Gegenprobe: ohne fehlendes Material steht nichts da', () => {
    expect(startseite({ materialFehlt: [], projekte }, umfeld('projektleitung')).abschnitte.find((x) => x.titel === 'Material fehlt')).toBeUndefined();
    expect(startseite({ projekte }, umfeld('leitung')).abschnitte.flatMap((a) => a.zeilen).some((z) => z.key === 'material-fehlt')).toBe(false);
  });
});

/*
  NEU EINGEGANGEN (Durchsicht 15.11.2026, V9): Projektleitung und Verwaltung
  erfahren, was seit ihrem letzten Ansehen unterschrieben wurde. Gegenprobe:
  vorher gab es den Abschnitt nicht — ein unterschriebener Schein meldete sich
  nur bei denen, die Rechnungen schreiben.
*/
describe('Neu eingegangene Scheine (V9)', () => {
  const umfeld = (rolle: Umfeld['rolle']): Umfeld => ({ rolle, heute: HEUTE, jetzt: JETZT, darf: () => true, urlaubEntscheiden: false });
  const neu = [
    { id: 'n2', customerName: 'Familie Frisch', erstelltVonName: 'Anna' },
    { id: 'n1', customerName: 'Familie Neuhold', erstelltVonName: 'Max' },
  ];

  it('eine leise Zeile mit Anzahl und dem jüngsten — in die Scheinliste unter „neu eingegangen“', () => {
    const a = neueScheineAbschnitt(neu)!;
    expect(a.titel).toBe('Neu eingegangen');
    expect(a.zeilen).toEqual([expect.objectContaining({
      key: 'scheine-neu', titel: '2 Scheine neu unterschrieben', detail: 'zuletzt Familie Frisch · von Anna',
      schritt: 'Ansehen', to: ZIEL.scheine('neu-eingegangen'),
    })]);
    expect(neueScheineAbschnitt([neu[1]])!.zeilen[0].titel).toBe('1 Schein neu unterschrieben');
  });

  it('steht bei Projektleitung und Verwaltung auf der Startseite', () => {
    for (const rolle of ['projektleitung', 'verwaltung'] as const) {
      const s = startseite({ neueScheine: neu }, umfeld(rolle));
      expect(s.abschnitte.some((x) => x.titel === 'Neu eingegangen'), rolle).toBe(true);
    }
  });

  it('bleibt gleich: nichts Neues oder nicht geladen — kein Abschnitt', () => {
    expect(neueScheineAbschnitt([])).toBeNull();
    expect(neueScheineAbschnitt(undefined)).toBeNull();
    for (const rolle of ['projektleitung', 'verwaltung'] as const) {
      expect(startseite({}, umfeld(rolle)).abschnitte.some((x) => x.titel === 'Neu eingegangen')).toBe(false);
    }
  });
});
