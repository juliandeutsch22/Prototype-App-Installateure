import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { aufschlagFuer, verkaufspreisVorschlag } from '@/lib/aufschlag';
import { imLager, istKnapp, knappGrenze, knappRegelText, nachbestellMenge } from '@/features/orders/lagerartikel';

/**
 * Testbericht 30.09.2026, Paket 7c — Katalog und Lager getrennt (M30),
 * Materialaufschlag (M31). Die Datenbank rechnet den Aufschlag ein zweites
 * Mal (`app.aufschlag_fuer`); beide Fassungen stehen hier nebeneinander.
 */
const MIGRATION = readFileSync('supabase/migrations/20260930410000_katalog_lager_aufschlag_wartung.sql', 'utf8');

describe('Materialaufschlag', () => {
  const a = { standard: 25, warengruppen: { '1201': 40 } };

  it('Warengruppe vor Standard, ohne beides kein Aufschlag', () => {
    expect(aufschlagFuer(a, '1201')).toBe(40);
    expect(aufschlagFuer(a, ' 1201 ')).toBe(40);
    expect(aufschlagFuer(a, '9999')).toBe(25);
    expect(aufschlagFuer(a, null)).toBe(25);
    expect(aufschlagFuer({ warengruppen: { '1201': 40 } }, '9999')).toBeNull();
    expect(aufschlagFuer(undefined, '1201')).toBeNull();
  });

  it('schlägt einen Verkaufspreis auf Cent vor — nur mit Einkaufspreis und Aufschlag', () => {
    expect(verkaufspreisVorschlag(10, a, '1201')).toBe(14);
    expect(verkaufspreisVorschlag(3.333, a)).toBe(4.17);
    expect(verkaufspreisVorschlag(null, a)).toBeNull();
    expect(verkaufspreisVorschlag(0, a)).toBeNull();
    expect(verkaufspreisVorschlag(10, {})).toBeNull();
  });

  it('die Datenbank rechnet dieselbe Reihenfolge und rundet auf Cent', () => {
    expect(MIGRATION).toContain("p_rates -> 'materialaufschlag' -> 'warengruppen' ->> btrim(coalesce(p_warengruppe, ''))");
    expect(MIGRATION).toContain("(p_rates -> 'materialaufschlag' ->> 'standard')::numeric");
    expect(MIGRATION).toContain('round(e.einkaufspreis * (1 + app.aufschlag_fuer(saetze, m.warengruppe) / 100), 2)');
  });

  it('setzt nur, wo kein Verkaufspreis steht', () => {
    expect(MIGRATION).toContain('coalesce(m.verkaufspreis, 0) = 0');
  });
});

describe('Katalog und Lager', () => {
  it('geführt ist, was „im Lager führen“ trägt; ohne Angabe wie bisher', () => {
    expect(imLager({ lagerartikel: true })).toBe(true);
    expect(imLager({ lagerartikel: false })).toBe(false);
    expect(imLager({})).toBe(true);
  });

  it('knapp: unter der Mindestmenge, ohne Mindestmenge höchstens 5 frei', () => {
    expect(istKnapp(9, { mindestmenge: 10 }, 5)).toBe(true);
    expect(istKnapp(10, { mindestmenge: 10 }, 5)).toBe(false);
    expect(istKnapp(3, { mindestmenge: 2 }, 5)).toBe(false);
    expect(istKnapp(5, {}, 5)).toBe(true);
    expect(istKnapp(6, { mindestmenge: null }, 5)).toBe(false);
  });

  it('M9: ein ausgelaufener Artikel ist nie knapp — ein nicht ausgelaufener bleibt es', () => {
    expect(istKnapp(2, { mindestmenge: 10, ausgelaufen: true }, 5)).toBe(false);
    expect(istKnapp(0, { ausgelaufen: true }, 5)).toBe(false);
    // Gleichbleiben:
    expect(istKnapp(2, { mindestmenge: 10, ausgelaufen: false }, 5)).toBe(true);
    expect(istKnapp(5, { ausgelaufen: false }, 5)).toBe(true);
  });

  /*
    M-15 (Durchsicht 23.11.2026, Paket 6): die Grenze ist eine Einstellung je
    Betrieb; `null` heißt „aus“ — nur die Mindestmenge warnt. Gegenprobe: am
    Stand davor galt `frei <= null`, und `knappGrenze` gab es nicht (rot).
  */
  it('M-15: „aus“ lässt nur die Mindestmenge warnen; 0 heißt „nichts mehr frei“', () => {
    expect(istKnapp(0, {}, null)).toBe(false);
    expect(istKnapp(-3, {}, null)).toBe(false);
    expect(istKnapp(9, { mindestmenge: 10 }, null)).toBe(true);
    expect(istKnapp(0, {}, 0)).toBe(true);
    expect(istKnapp(1, {}, 0)).toBe(false);
  });

  it('M-15: die Grenze des Betriebs — ohne Einstellung die Vorgabe 5', () => {
    expect(knappGrenze({ lagerKnappGrenze: 2 })).toBe(2);
    expect(knappGrenze({ lagerKnappGrenze: null })).toBeNull();
    expect(knappGrenze({})).toBe(5);
    expect(knappGrenze(null)).toBe(5);
    expect(knappRegelText(null)).toMatch(/ohne Mindestmenge warnt das Lager nicht/);
    expect(knappRegelText(2.5)).toMatch(/höchstens 2,5 frei/);
  });

  it('die Datenbank führt, was Bestand hat, und lässt Bestand nur im Lager zu', () => {
    expect(MIGRATION).toContain('check (lagerartikel or stock = 0)');
    expect(MIGRATION).toMatch(/if new\.stock <> 0 and \(tg_op = 'INSERT' or new\.stock is distinct from old\.stock\) then\s+new\.lagerartikel := true;/);
  });
});

/*
  D3-C13 (Paket 16). Zahl gegen Zahl mit der Datenbank (`app.bestellvorschlag_stand`,
  `app.bestellmenge`) prüft `tests/supabase/nachbestellMenge.test.ts`.
  Gegenprobe: ohne den Zulauf schlägt die erste Zeile noch einmal 15 vor, ohne
  die Rundung stehen 4,5 Stk da (beides rot).
*/
describe('Wie viel beim Nachbestellen fehlt', () => {
  it.each([
    ['15 stehen schon auf der Liste: nichts fehlt', 5, 15, { sollbestand: 20, mindestmenge: 10, unit: 'Stk' }, null],
    ['mehr unterwegs als nötig: nichts fehlt', 5, 40, { sollbestand: 20, unit: 'Stk' }, null],
    ['10 unterwegs: nur der Rest', 5, 10, { sollbestand: 20, unit: 'Stk' }, 5],
    ['bis zum Sollbestand', 4, 0, { sollbestand: 20, mindestmenge: 10, unit: 'Stk' }, 16],
    ['ohne ihn bis zur Mindestmenge', 4, 0, { mindestmenge: 10, unit: 'Stk' }, 6],
    ['mehr zugesagt als da ist', -3, 0, { mindestmenge: 10, unit: 'Stk' }, 13],
    ['ohne Soll nur, was zugesagt und nicht gedeckt ist', -3, 0, { unit: 'Stk' }, 3],
    ['ohne Soll und ohne Bedarf keine Vorgabe', 0, 0, { unit: 'Stk' }, null],
    ['Soll erreicht', 10, 0, { mindestmenge: 10, unit: 'Stk' }, null],
    ['ganze Verpackungen', 4, 0, { mindestmenge: 10, verpackungseinheit: 25, unit: 'Stk' }, 25],
    ['ganze Verpackungen für den Rest', 4, 25, { sollbestand: 60, verpackungseinheit: 25, unit: 'Stk' }, 50],
    ['Stück zählen ganz', 5.5, 0, { mindestmenge: 10, unit: 'Stk' }, 5],
    ['Meter mit Komma', 5.5, 0, { mindestmenge: 10, unit: 'm' }, 4.5],
    ['Meter in Verpackungen, ohne Rundungsfehler', 0, 0, { mindestmenge: 0.3, verpackungseinheit: 0.1, unit: 'm' }, 0.3],
    ['kein Rundungsfehler beim Abziehen', 0.1, 0.2, { mindestmenge: 0.3, unit: 'm' }, null],
  ])('%s', (_was, frei, zulauf, artikel, menge) => {
    expect(nachbestellMenge(frei, zulauf, artikel)).toBe(menge);
  });
});
