// @vitest-environment jsdom
/**
 * EIN VORGEMERKTER SCHEIN, DEN DER SERVER ABLEHNT, VERSCHWINDET NICHT MEHR
 * SAMT KUNDENUNTERSCHRIFT (Durchsicht 23.11.2026, P-1).
 *
 * Nachgestellt im Prüfbericht 3 (`p1.test.ts`): Fach mit `schein_speichern`
 * und `schein_unterschreiben`, Sender lehnt ab → `{gesendet 0, abgelehnt 2}`,
 * danach war nichts mehr da — kein Fach, keine Sicherung, Meldung
 * `gesichert: false`. Die Zeitbuchung dagegen wurde schon (Z4) zum Entwurf.
 *
 * Geprüft mit dem echten Fach, der echten Anmeldung der Sicherung in
 * `pg/ohneEmpfang.ts` und einer echten IndexedDB-Umsetzung (fake-indexeddb).
 *
 * GEGENPROBE (gesehen): ohne den Zweig für `SCHEIN_TABELLE` in
 * `beiVormerkungGesichert` (pg/ohneEmpfang.ts) sind „liegt mit beiden
 * Unterschriften“, „ein einzelnes Unterschreiben“ und „späte Ablehnung“ rot
 * (keine Sicherung); ohne „erst sichern, dann räumen“ ist „scheitert das
 * Sichern“ rot (das Fach ist leer).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import {
  beiVormerkungFehlgeschlagen, nachsenden, schreiben, type Lager, type Melder, type Sendeergebnis, type Vormerkung,
} from '@/lib/sync/ausgangsfach';
import '@/lib/db/pg/ohneEmpfang';
import { gesicherteScheine, inhaltAus, unterschriftenAus } from '@/lib/scheinSicherung';

function lagerImKopf(): Lager & { inhalt: () => Vormerkung[] } {
  let zeilen: Vormerkung[] = [];
  let n = 0;
  return {
    inhalt: () => [...zeilen].sort((a, b) => a.folge - b.folge),
    async alle() { return [...zeilen]; },
    async ablegen(v) { n += 1; zeilen.push({ ...v, folge: n }); return n; },
    async entfernen(f) { zeilen = zeilen.filter((x) => x.folge !== f); },
    async ersetzen(v) { zeilen = zeilen.map((x) => (x.folge === v.folge ? v : x)); },
  };
}

const monteur = { name: 'Max Monteur', bild: 'data:image/png;base64,MONTEUR', geraetZeit: 1_778_000_000_001 };
const kunde = { name: 'Frau Keller', bild: 'data:image/png;base64,KUNDE', geraetZeit: 1_778_000_000_002 };

const speichern = (id: string, notizen = 'Im Keller nachgetragen') => ({
  tabelle: 'work_sheets', art: 'aufruf' as const, zeile: id, versuche: 0, angelegt: 1, uid: 'u1',
  daten: {
    funktion: 'schein_speichern',
    parameter: {
      p_id: id,
      p_kopf: { project_number: 'B-7', customer_name: 'Familie Keller', datum: '2026-11-20', notizen },
      p_zeiten: [{ datum: '2026-11-20', mitarbeiter: 'Max Monteur', von: '07:00', bis: '09:00', pause_min: 0, minuten: 120 }],
      p_material: [{ name: 'Dichtung', menge: 2, einheit: 'Stk' }],
      p_fotos: null,
    },
  },
});
const unterschreiben = (id: string) => ({
  tabelle: 'work_sheets', art: 'aufruf' as const, zeile: id, versuche: 0, angelegt: 2, uid: 'u1',
  daten: { funktion: 'schein_unterschreiben', parameter: { p_id: id, p_monteur: monteur, p_kunde: kunde } },
});

const ABGELEHNT: Sendeergebnis = { art: 'abgelehnt', grund: 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern' };
let gemeldet: Parameters<Melder>[0][];

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  gemeldet = [];
  beiVormerkungFehlgeschlagen((f) => gemeldet.push(f));
});
afterEach(() => beiVormerkungFehlgeschlagen(null));

describe('P-1: der aufgegebene Schein wird gesichert, bevor das Fach räumt', () => {
  it('Fach mit Speichern und Unterschreiben, der Server lehnt ab: der Schein liegt mit beiden Unterschriften auf dem Gerät', async () => {
    const fach = lagerImKopf();
    await fach.ablegen(speichern('s1'));
    await fach.ablegen(unterschreiben('s1'));
    const bericht = await nachsenden(fach, async () => ABGELEHNT, 'u1');
    expect(bericht).toEqual({ gesendet: 0, abgelehnt: 2, offen: 0 });

    const [g] = await gesicherteScheine('u1');
    expect(g).toMatchObject({ kennung: 's1', uid: 'u1', grund: ABGELEHNT.grund });
    expect(inhaltAus(g)).toMatchObject({
      kopf: { projectNumber: 'B-7', customerName: 'Familie Keller', notizen: 'Im Keller nachgetragen' },
      material: [{ name: 'Dichtung', menge: 2, einheit: 'Stk' }],
      unterschrieben: true,
    });
    expect(inhaltAus(g)?.zeiten).toHaveLength(1);
    expect(unterschriftenAus(g)).toEqual({ monteur, kunde });
    expect(gemeldet).toEqual([expect.objectContaining({ tabelle: 'work_sheets', gesichert: true })]);
  });

  it('ein einzelnes Unterschreiben ohne Kopf lässt sich ebenso sichern', async () => {
    const fach = lagerImKopf();
    await fach.ablegen(unterschreiben('s2'));
    await nachsenden(fach, async () => ABGELEHNT, 'u1');
    const [g] = await gesicherteScheine('u1');
    expect(inhaltAus(g)?.kopf).toBeUndefined();
    expect(unterschriftenAus(g).kunde?.bild).toBe(kunde.bild);
  });

  it('späte Ablehnung (die Maske hat schon „vorgemerkt“ gesagt): erst gesichert, dann geräumt', async () => {
    const fach = lagerImKopf();
    let antworten: (e: Sendeergebnis) => void = () => undefined;
    const spaet = new Promise<Sendeergebnis>((r) => { antworten = r; });
    const stand = await schreiben({ ...unterschreiben('s3') }, fach, () => spaet, () => false);
    expect(stand).toBe('queued');
    antworten(ABGELEHNT);
    await new Promise((r) => setTimeout(r, 50));
    expect(fach.inhalt()).toEqual([]);
    expect((await gesicherteScheine('u1')).map((g) => g.kennung)).toEqual(['s3']);
  }, 10_000);

  it('scheitert das Sichern, bleibt der Vorgang im Fach — gemeldet wird einmal, nicht bei jedem Lauf', async () => {
    const fach = lagerImKopf();
    // Ein Wert, den IndexedDB nicht ablegen kann: so scheitert das Sichern wie bei vollem Speicher.
    const kaputt = speichern('s4');
    (kaputt.daten.parameter as Record<string, unknown>).p_kopf = { notizen: () => 'kein Klon' };
    await fach.ablegen(kaputt);
    await fach.ablegen(speichern('s5'));
    const erster = await nachsenden(fach, async () => ABGELEHNT, 'u1');
    expect(erster).toEqual({ gesendet: 0, abgelehnt: 1, offen: 1 });
    expect(fach.inhalt().map((v) => v.zeile)).toEqual(['s4']);
    await nachsenden(fach, async () => ABGELEHNT, 'u1');
    expect(fach.inhalt().map((v) => v.zeile)).toEqual(['s4']);
    expect(gemeldet.filter((f) => f.zeile === 's4')).toEqual([expect.objectContaining({ behalten: true, gesichert: false })]);
    // Der andere Schein ist gesichert und weg aus dem Fach.
    expect((await gesicherteScheine('u1')).map((g) => g.kennung)).toEqual(['s5']);
  });

  it('je Konto: ein anderes Konto sieht die Sicherung nicht', async () => {
    const fach = lagerImKopf();
    await fach.ablegen(speichern('s6'));
    await nachsenden(fach, async () => ABGELEHNT, 'u1');
    expect(await gesicherteScheine('u2')).toEqual([]);
    expect(await gesicherteScheine('u1')).toHaveLength(1);
  });

  it('bleibt gleich: eine abgelehnte Zeitbuchung wird wie bisher zum Entwurf, nicht zum Schein', async () => {
    const fach = lagerImKopf();
    await fach.ablegen({ zeile: 'z1', tabelle: 'time_entries', art: 'anlegen', daten: { date: '2026-11-12' }, versuche: 0, angelegt: 1, uid: 'u1' });
    await nachsenden(fach, async () => ({ art: 'abgelehnt', grund: 'Überschneidet sich' }), 'u1');
    expect(await gesicherteScheine('u1')).toEqual([]);
    expect(gemeldet[0]).toMatchObject({ tabelle: 'time_entries', gesichert: true });
  });

  it('bleibt gleich: ohne Ablehnung wird nichts gesichert', async () => {
    const fach = lagerImKopf();
    await fach.ablegen(speichern('s7'));
    await nachsenden(fach, async () => ({ art: 'ok' }), 'u1');
    expect(await gesicherteScheine('u1')).toEqual([]);
  });
});
