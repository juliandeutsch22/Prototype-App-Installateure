import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { inventar as rohesInventar, entdoppelt, fehlendJeDatei, ohneZahlImTitel } from '../../scripts/funktionsinventar.mjs';

/*
  KEINE FUNKTION GEHT VERLOREN (V10, 13.11.2026).

  Der Umbau auf die Designlinie V10 ändert Gestalt, nicht Umfang. Vor dem
  Umbau wurde jede Bedienstelle aus dem Quelltext erfasst
  (`docs/ui-umbau/v10-funktionsinventar-vorher.json`): Knöpfe, Verweise mit
  Ziel, Menüeinträge, Feldbeschriftungen, zugängliche Namen, Seiten- und
  Blatttitel, Routen und Weiterleitungen. Jeder dieser Einträge muss
  danach noch da sein — in derselben Datei oder an einem anderen Ort —, oder
  mit Begründung in `docs/ui-umbau/v10-entfernt.json` stehen.
*/

type Eintrag = { datei: string; art: string; text: string; ziel?: string };
type Entfernt = Eintrag & { grund: string };

// Die Zahl neben dem Titel ist seit V11 ein eigenes Feld der Karte — verglichen wird der Titel, auf beiden Seiten gleich.
const inventar = (): Eintrag[] => ohneZahlImTitel(rohesInventar());

const VORHER: Eintrag[] = ohneZahlImTitel(JSON.parse(readFileSync('docs/ui-umbau/v10-funktionsinventar-vorher.json', 'utf8')));
const ENTFERNT: Entfernt[] = ohneZahlImTitel(JSON.parse(readFileSync('docs/ui-umbau/v10-entfernt.json', 'utf8')));

/** Ohne Datei: eine Bedienstelle darf beim Umbau in einen anderen Baustein wandern. */
const kern = (e: Eintrag) => `${e.art}\u0000${e.text}\u0000${e.ziel ?? ''}`;

describe('Funktionsinventar V10', () => {
  const jetzt = new Set((inventar() as Eintrag[]).map(kern));
  const begruendet = new Set(ENTFERNT.map(kern));

  it('der Stand vor dem Umbau ist erfasst — die Prüfung hat etwas zu prüfen', () => {
    expect(VORHER.length).toBeGreaterThan(1500);
  });

  it('jede Bedienstelle von vorher ist noch da oder begründet entfernt', () => {
    const fehlt = VORHER.filter((e) => !jetzt.has(kern(e)) && !begruendet.has(kern(e)))
      .map((e) => `${e.datei}: ${e.art} „${e.text}“${e.ziel ? ` → ${e.ziel}` : ''}`);
    expect(fehlt).toEqual([]);
  });

  it('jede Entfernung nennt ihren Grund', () => {
    expect(ENTFERNT.filter((e) => !e.grund || e.grund.trim().length < 15)).toEqual([]);
  });

  it('Gegenprobe: ohne die Zahl bleibt der Titel verschieden — eine fehlende Karte fällt weiter auf', () => {
    const karte = (text: string): Eintrag => ({ datei: 'x', art: 'blatt', text });
    expect(ohneZahlImTitel([karte('Mahnlauf ({…})'), karte('Tops{…}'), karte('Katalog|Katalog ({…})')]).map((e: Eintrag) => e.text)).toEqual(['Mahnlauf', 'Tops', 'Katalog']);
    // Ein Titel mit Namen darin bleibt, wie er ist; ein Knopf auch.
    expect(ohneZahlImTitel([karte('Rechnung {…}')])[0].text).toBe('Rechnung {…}');
    expect(ohneZahlImTitel([{ datei: 'x', art: 'knopf', text: 'Buchen ({…})' }])[0].text).toBe('Buchen ({…})');
    expect(jetzt.has(kern(karte('Zu mahnen')))).toBe(true);
    expect(jetzt.has(kern(karte('Diese Karte gibt es nicht')))).toBe(false);
  });

  it('Gegenprobe: eine fehlende Bedienstelle fiele auf', () => {
    const erfunden: Eintrag = { datei: 'x', art: 'knopf', text: 'Diesen Knopf gibt es nicht' };
    expect(jetzt.has(kern(erfunden))).toBe(false);
  });
});

/*
  JE DATEI GEZÄHLT (Durchsicht 23.11.2026, Plan Regel 3, Paket 8 Schritt 5).

  Die Prüfung oben vergleicht ohne Datei und ohne Zahl: „Speichern“ steht 16-mal
  im Quelltext, fällt einer weg, bleibt sie grün. Hier zählt der Vergleich je
  Datei, wie oft ein Schlüssel vorkommt — gegen die rohe Liste
  (`docs/ui-umbau/funktionsinventar-vorher.json`, Stand 43bf1df mit E100,
  2.338 Bedienstellen). Sinkt eine Zahl, braucht es einen Eintrag mit Grund in
  `docs/ui-umbau/v10-entfernt.json` — mit `"seit": "2026-11-29"`, dem Tag
  dieser Vorher-Datei: die Einträge der V10 davor gelten nur für die Prüfung oben.

  VERSCHOBEN IST NICHT ENTFERNT (Paket 7, L-12). Zieht ein Fenster wörtlich in
  eine eigene Datei, sinkt hier die Zahl der alten Datei, obwohl nichts fehlt.
  Ein Eintrag in `v10-entfernt.json` wäre falsch, und in der neuen Datei zählte
  danach niemand mehr mit. Deshalb steht in der Vorher-Datei bei genau den
  gewanderten Einträgen die neue Datei — geändert ist nur das Feld `datei`.
*/
type EntferntSeit = Entfernt & { seit?: string };
const VORHER_ROH: Eintrag[] = ohneZahlImTitel(JSON.parse(readFileSync('docs/ui-umbau/funktionsinventar-vorher.json', 'utf8')));
const SEIT = '2026-11-29';
const JE_DATEI_BEGRUENDET = (ENTFERNT as EntferntSeit[]).filter((e) => e.seit === SEIT);

describe('Funktionsinventar je Datei (Regel 3)', () => {
  const jetzt = inventar() as Eintrag[];
  // Die Gegenproben zählen gegen den heutigen Stand — so bleiben sie aussagekräftig, auch wenn die Hauptprüfung schon rot ist.
  const basis = fehlendJeDatei(VORHER_ROH, jetzt, JE_DATEI_BEGRUENDET).length;
  const zeile = (e: { datei: string; art: string; text: string; ziel?: string; vorher: number; jetzt: number }) =>
    `${e.datei}: ${e.art} „${e.text}“${e.ziel ? ` → ${e.ziel}` : ''} (vorher ${e.vorher}, jetzt ${e.jetzt})`;

  it('die Vorher-Datei ist die rohe Liste — mit den Doppelten je Datei', () => {
    expect(VORHER_ROH.length).toBeGreaterThan(2000);
    expect(entdoppelt(VORHER_ROH).length).toBeLessThan(VORHER_ROH.length);
  });

  it('keine Bedienstelle ist je Datei seltener geworden, ohne dass ein Grund dasteht', () => {
    expect(fehlendJeDatei(VORHER_ROH, jetzt, JE_DATEI_BEGRUENDET).map(zeile)).toEqual([]);
  });

  it('jede Begründung je Datei nennt eine Bedienstelle der Vorher-Datei und einen Grund', () => {
    const schl = (e: Eintrag) => `${e.datei}|${e.art}|${e.text}|${e.ziel ?? ''}`;
    const da = new Set(VORHER_ROH.map(schl));
    expect(JE_DATEI_BEGRUENDET.filter((e) => !da.has(schl(e)) || !e.grund || e.grund.trim().length < 15)).toEqual([]);
  });

  /** Die „Speichern“-Knöpfe, die es schon vorher gab: fehlt einer, der erst jetzt so heißt (Einsatz, Paket 17), vermisst ihn zu Recht niemand. */
  const speichernVonVorher = () => jetzt.filter((e) => e.art === 'knopf' && e.text === 'Speichern'
    && VORHER_ROH.some((v) => v.datei === e.datei && v.art === 'knopf' && v.text === 'Speichern'));

  /*
    Gegenprobe 1 (Plan, Paket 8): einer der „Speichern“-Knöpfe fehlt → rot, die Prüfung ohne Datei bleibt grün.
    Der Plan zählt 16 — das ist die Vorher-Datei der V10; heute stehen roh 11 im Quelltext (E100).
  */
  it('Gegenprobe: fehlt einer der „Speichern“-Knöpfe, fällt es auf', () => {
    const speichern = speichernVonVorher();
    expect(speichern.length).toBeGreaterThanOrEqual(10);
    const ohneEinen = jetzt.filter((e) => e !== speichern[0]);
    const fehlt = fehlendJeDatei(VORHER_ROH, ohneEinen, JE_DATEI_BEGRUENDET);
    expect(fehlt).toHaveLength(basis + 1);
    expect(fehlt).toContainEqual(expect.objectContaining({ datei: speichern[0].datei, art: 'knopf', text: 'Speichern' }));
    // Die bisherige Prüfung (ohne Datei, ohne Zahl) sähe das nicht.
    const kernJetzt = new Set(ohneEinen.map((e) => `${e.art}|${e.text}|${e.ziel ?? ''}`));
    expect(kernJetzt.has('knopf|Speichern|')).toBe(true);
  });

  /* Gegenprobe 2 (Bericht 13, Auflage 9): einer von zwei gleichen Einträgen derselben Datei fehlt → rot; mit der entdoppelten Liste grün. */
  it('Gegenprobe: fehlt einer von zwei gleichen Einträgen derselben Datei, fällt es auf — mit der entdoppelten Liste nicht', () => {
    const zaehler = new Map<string, Eintrag[]>();
    for (const e of jetzt) {
      const k = `${e.datei}|${e.art}|${e.text}|${e.ziel ?? ''}`;
      zaehler.set(k, [...(zaehler.get(k) ?? []), e]);
    }
    // Ein Paar, das es schon vorher gab: fehlt einer von zweien, die erst jetzt doppelt sind, vermisst ihn zu Recht niemand.
    const gab = (e: Eintrag) => VORHER_ROH.filter((v) => v.datei === e.datei && v.art === e.art && v.text === e.text && (v.ziel ?? '') === (e.ziel ?? '')).length;
    const paar = [...zaehler.values()].find((xs) => xs.length === 2 && xs[0].art === 'knopf' && gab(xs[0]) === 2)!;
    expect(paar).toBeDefined();
    const ohneEinen = jetzt.filter((e) => e !== paar[1]);
    expect(fehlendJeDatei(VORHER_ROH, ohneEinen, JE_DATEI_BEGRUENDET)).toHaveLength(basis + 1);
    expect(fehlendJeDatei(entdoppelt(VORHER_ROH), entdoppelt(ohneEinen), JE_DATEI_BEGRUENDET))
      .toHaveLength(fehlendJeDatei(entdoppelt(VORHER_ROH), entdoppelt(jetzt), JE_DATEI_BEGRUENDET).length);
  });

  it('Gegenprobe: ein begründeter Eintrag mit „seit“ deckt genau eine fehlende Bedienstelle', () => {
    const speichern = speichernVonVorher();
    const ohneEinen = jetzt.filter((e) => e !== speichern[0]);
    const grund = { ...speichern[0], grund: 'Probe: der Knopf wandert in den Fuß des Fensters', seit: SEIT };
    expect(fehlendJeDatei(VORHER_ROH, ohneEinen, [...JE_DATEI_BEGRUENDET, grund])).toHaveLength(basis);
    // Ohne „seit“ zählt er nicht: die Einträge der V10 gelten nur für die Prüfung ohne Datei.
    const ohneSeit = { ...grund, seit: undefined };
    expect(fehlendJeDatei(VORHER_ROH, ohneEinen, [...JE_DATEI_BEGRUENDET, ohneSeit].filter((e) => e.seit === SEIT))).toHaveLength(basis + 1);
  });
});
