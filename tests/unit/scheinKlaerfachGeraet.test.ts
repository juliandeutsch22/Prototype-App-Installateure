// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { kanonischerInhalt, type HashbarerSchein } from '@shared/scheinHash';
import {
  aufraeumenUndErinnern, ausKlaerfall, erneutSendbar, gesicherteScheine, gesichertPdfVermerken, scheinSichern,
  type GesicherterSchein,
} from '@/lib/scheinSicherung';
import { geraetePruefsumme } from '@/lib/scheinPruefsumme';

/*
  Das Erneut-Senden geht durch das Ausgangsfach und fragt den Stand am
  Server — beides hier ersetzt; geprüft wird, WAS gesendet wird.
*/
const gesendet: { daten: Record<string, unknown> }[] = [];
let fachErgebnis: 'confirmed' | 'queued' = 'confirmed';
vi.mock('@/lib/db/pg/ohneEmpfang', () => ({
  vorgangOhneEmpfang: vi.fn(async (a: { daten: Record<string, unknown> }) => { gesendet.push(a); return fachErgebnis; }),
}));
let serverStand: Record<string, unknown> | undefined | Error;
let wartet = false;
const restoreWorkSheetDraft = vi.fn(async () => undefined);
vi.mock('@/lib/db/pg/workSheets', () => ({
  getWorkSheet: async () => { if (serverStand instanceof Error) throw serverStand; return serverStand; },
  restoreWorkSheetDraft: () => restoreWorkSheetDraft(),
  scheinWartet: async () => (wartet ? { id: 's1' } : undefined),
}));

const { unveraendertErneutSenden } = await import('@/lib/db/pg/scheinErneut');
const { eigenerKlaerfall, klaerfachRuht, klaerfaelleHochladen } = await import('@/lib/db/pg/scheinKlaerfach');

/**
 * K-7 UND K-6 AUF DEM GERÄT (Kanzlei-Recherche 29.11.2026).
 *
 * - Die Prüfsumme vom Gerät ist SHA-256 über den kanonischen Text — dieselbe
 *   Formel wie `app.schein_hash` (die Datenbankprüfung rechnet mit ihr).
 * - `erneutSendbar`: nur mit Unterschrift UND Prüfsumme; Altdaten nennen den Grund.
 * - `unveraendertErneutSenden`: die gesicherten Vorgänge Wort für Wort, dazu
 *   Prüfsumme und „erneut gesendet“; nichts über einen anderswo
 *   unterschriebenen oder stornierten Schein.
 * - Aufbewahrung: Erinnerung ab Tag 7, Entfernen nach 30 Tagen NUR mit PDF.
 * - Klärfach: hochladen, erst nach der Bestätigung vom Gerät nehmen.
 *
 * GEGENPROBE (gesehen): mit `scheinSicherung.ts` von vorher gibt es die
 * Funktionen nicht — alle Fälle rot; ohne `gesichertEntfernen` nach dem
 * Melden bleibt die Kopie (Fall „Klärfach“ rot); ohne die Bedingung
 * `pdfAusgegebenAm` ginge auch die Kopie ohne PDF (Fall „30 Tage“ rot).
 */

const monteur = { name: 'Max Monteur', bild: 'data:image/png;base64,M', geraetZeit: 1_778_000_000_001 };
const kunde = { name: 'Frau Keller', bild: 'data:image/png;base64,K', geraetZeit: 1_778_000_000_001 };
const TAG = 86_400_000;

async function sichern(kennung = 's1', pruefsumme?: string, uid = 'm1') {
  await scheinSichern([
    {
      zeile: kennung, tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 1_778_000_000_000, uid,
      daten: { funktion: 'schein_speichern', parameter: { p_id: kennung, p_kopf: { project_number: 'B-7', customer_name: 'Familie Keller', datum: '2026-11-20' }, p_zeiten: [], p_material: [], p_fotos: null } },
    },
    {
      zeile: kennung, tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 1_778_000_000_002, uid,
      daten: {
        funktion: 'schein_unterschreiben',
        parameter: { p_id: kennung, p_monteur: monteur, p_kunde: kunde },
        ...(pruefsumme ? { geraetPruefsumme: pruefsumme } : {}),
      },
    },
  ], 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern');
  return (await gesicherteScheine(uid)).find((g) => g.kennung === kennung)!;
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  gesendet.length = 0;
  fachErgebnis = 'confirmed';
  serverStand = { id: 's1', status: 'Entwurf' };
  wartet = false;
  restoreWorkSheetDraft.mockClear();
});

describe('Die Prüfsumme vom Gerät (K-7)', () => {
  it('ist SHA-256 über den kanonischen Text — wie die Datenbank rechnet', async () => {
    const s: HashbarerSchein = {
      projectNumber: 'B-7', customerName: 'Familie Keller', datum: '2026-11-20', abrechnung: 'Regie',
      zeiten: [{ datum: '2026-11-20', mitarbeiter: 'Max Monteur', minuten: 120 }], material: [{ name: 'Dichtung', menge: 2 }],
      unterschriften: { monteur, kunde },
    };
    expect(await geraetePruefsumme(s)).toBe(createHash('sha256').update(kanonischerInhalt(s), 'utf8').digest('hex'));
  });
});

describe('erneutSendbar (K-7)', () => {
  it('mit Unterschrift und Prüfsumme: der Plan trägt beide Vorgänge', async () => {
    const plan = erneutSendbar(await sichern('s1', 'p'.repeat(64)));
    expect(plan.ja).toBe(true);
    if (!plan.ja) return;
    expect(plan.pruefsumme).toBe('p'.repeat(64));
    expect(plan.speichern.map((v) => (v.daten as { funktion: string }).funktion)).toEqual(['schein_speichern']);
  });

  it('Altdaten ohne Prüfsumme: nein, mit dem Grund', async () => {
    const plan = erneutSendbar(await sichern('s1'));
    expect(plan).toEqual({ ja: false, grund: expect.stringContaining('noch keine Prüfsumme festgehalten (Schein von vor dem 30.11.2026)') });
  });

  it('nicht unterschrieben: nein — wieder aufnehmen', () => {
    const g: GesicherterSchein = {
      schluessel: 'x', kennung: 's1', uid: 'm1', grund: 'g', gesichertAm: 1,
      vorgaenge: [{ zeile: 's1', tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 1, folge: 1, daten: { funktion: 'schein_speichern', parameter: {} } }],
    };
    expect(erneutSendbar(g)).toEqual({ ja: false, grund: expect.stringContaining('Entwurf wieder aufnehmen') });
  });
});

describe('unveraendertErneutSenden (K-7)', () => {
  it('sendet die gesicherten Vorgänge Wort für Wort, dann das Unterschreiben mit Prüfsumme und „erneut“', async () => {
    const g = await sichern('s1', 'p'.repeat(64));
    expect(await unveraendertErneutSenden(g)).toBe('angekommen');
    expect(gesendet).toHaveLength(2);
    expect(gesendet[0].daten).toEqual(g.vorgaenge[0].daten);
    const zweiter = gesendet[1].daten as { funktion: string; parameter: Record<string, unknown> };
    expect(zweiter.funktion).toBe('schein_unterschreiben');
    expect(zweiter.parameter).toMatchObject({
      p_id: 's1', p_monteur: monteur, p_kunde: kunde, p_geraet_pruefsumme: 'p'.repeat(64),
      p_erneut: { erster_versuch: new Date(1_778_000_000_000).toISOString(), abgelehnt_wegen: 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern' },
    });
  });

  it('ein verworfener Entwurf wird zuerst zurückgeholt', async () => {
    serverStand = { id: 's1', status: 'Verworfen' };
    await unveraendertErneutSenden(await sichern('s1', 'p'.repeat(64)));
    expect(restoreWorkSheetDraft).toHaveBeenCalledTimes(1);
  });

  it('ohne Netz vorgemerkt: „vorgemerkt“', async () => {
    fachErgebnis = 'queued';
    expect(await unveraendertErneutSenden(await sichern('s1', 'p'.repeat(64)))).toBe('vorgemerkt');
  });

  it('anderswo unterschrieben: nicht überschreiben; mit genau diesen Unterschriften: schon da', async () => {
    const g = await sichern('s1', 'p'.repeat(64));
    serverStand = { id: 's1', status: 'Unterschrieben', unterschriften: { monteur: { name: 'Jemand', geraetZeit: 5 }, kunde: { name: 'X', geraetZeit: 5 } } };
    await expect(unveraendertErneutSenden(g)).rejects.toThrow(/anderswo unterschrieben/);
    serverStand = { id: 's1', status: 'Unterschrieben', unterschriften: { monteur, kunde } };
    expect(await unveraendertErneutSenden(g)).toBe('schon-da');
    expect(gesendet).toEqual([]);
  });

  it('storniert, wartet schon, ohne Netz für die Nachfrage, Altdaten: nichts geht hinaus', async () => {
    const g = await sichern('s1', 'p'.repeat(64));
    serverStand = { id: 's1', status: 'Storniert' };
    await expect(unveraendertErneutSenden(g)).rejects.toThrow(/storniert/);
    serverStand = new Error('Failed to fetch');
    await expect(unveraendertErneutSenden(g)).rejects.toThrow(/Ohne Verbindung/);
    serverStand = { id: 's1', status: 'Entwurf' };
    wartet = true;
    await expect(unveraendertErneutSenden(g)).rejects.toThrow(/wartet schon/);
    wartet = false;
    await expect(unveraendertErneutSenden(await sichern('s2'))).rejects.toThrow(/Prüfsumme/);
    expect(gesendet).toEqual([]);
  });
});

describe('Aufbewahrung am Gerät (K-6)', () => {
  it('ab Tag 7 erinnern; vorher nicht', async () => {
    const g = await sichern();
    expect((await aufraeumenUndErinnern('m1', g.gesichertAm + 6 * TAG)).erinnern).toEqual([]);
    expect((await aufraeumenUndErinnern('m1', g.gesichertAm + 7 * TAG)).erinnern.map((x) => x.kennung)).toEqual(['s1']);
  });

  it('nach 30 Tagen geht nur, was als PDF ausgegeben wurde — sonst bleibt es und erinnert weiter', async () => {
    const ohnePdf = await sichern('s1');
    const mitPdf = await sichern('s2');
    await gesichertPdfVermerken(mitPdf);
    const r = await aufraeumenUndErinnern('m1', ohnePdf.gesichertAm + 31 * TAG);
    expect(r.entfernt.map((x) => x.kennung)).toEqual(['s2']);
    expect(r.erinnern.map((x) => x.kennung)).toEqual(['s1']);
    expect((await gesicherteScheine('m1')).map((x) => x.kennung)).toEqual(['s1']);
  });

  it('bleibt gleich: die Kopie eines anderen Kontos rührt es nicht an', async () => {
    const g = await sichern('s1', undefined, 'm2');
    await gesichertPdfVermerken(g);
    const r = await aufraeumenUndErinnern('m1', g.gesichertAm + 40 * TAG);
    expect(r).toEqual({ erinnern: [], entfernt: [] });
    expect(await gesicherteScheine('m2')).toHaveLength(1);
  });
});

describe('Ins Klärfach (K-6)', () => {
  const client = (fehler?: string) => {
    const rpc = vi.fn(async () => (fehler ? { data: null, error: { message: fehler } } : { data: 'f1', error: null }));
    return { c: { rpc } as unknown as SupabaseClient, rpc };
  };

  it('meldet die eigene Kopie und nimmt sie erst nach der Bestätigung vom Gerät', async () => {
    await sichern('s1', 'p'.repeat(64));
    const { c, rpc } = client();
    expect(await klaerfaelleHochladen('m1', c)).toBe(1);
    expect(rpc).toHaveBeenCalledWith('schein_klaerfall_melden', expect.objectContaining({
      p_schein: 's1', p_grund: 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern',
      p_geraet_pruefsumme: 'p'.repeat(64), p_erster_versuch: new Date(1_778_000_000_000).toISOString(),
    }));
    expect(await gesicherteScheine('m1')).toEqual([]);
  });

  it('lehnt der Server ab (kein Netz, alte Datenbank), bleibt die Kopie', async () => {
    await sichern('s1');
    const { c } = client('function schein_klaerfall_melden does not exist');
    expect(await klaerfaelleHochladen('m1', c)).toBe(0);
    expect(await gesicherteScheine('m1')).toHaveLength(1);
  });

  it('bleibt gleich: fremde Kopien meldet niemand', async () => {
    await sichern('s1', undefined, 'm2');
    const { c, rpc } = client();
    expect(await klaerfaelleHochladen('m1', c)).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });

  /*
    Durchsicht Dezember 2026, Fund 6: während die abgelehnte Speicherung
    hochgeladen wird, lehnt der Server auch das Unterschreiben ab, und es kommt
    zur selben Kopie. Der Lauf nahm die Kopie danach nach ihrem Schlüssel weg —
    mit der Unterschrift, die nie hochgeladen war.
    GEGENPROBE (gesehen): am alten Stand ist der erste Fall rot (ein Aufruf,
    Kopie weg).
  */
  const vorgang = (folge: number, funktion: string, parameter: Record<string, unknown> = {}) => ({
    zeile: 's1', tabelle: 'work_sheets', art: 'aufruf' as const, versuche: 0, angelegt: 1_778_000_000_000 + folge, uid: 'm1', folge,
    daten: { funktion, parameter: { p_id: 's1', ...parameter } },
  });
  const namen = (aufruf: unknown) => ((aufruf as { p_vorgaenge: { daten: { funktion: string } }[] }).p_vorgaenge).map((v) => v.daten.funktion);

  it('kommt während des Hochladens die Unterschrift dazu, geht sie im selben Lauf hinterher — nicht verloren', async () => {
    await scheinSichern([vorgang(1, 'schein_speichern')], 'verworfen');
    const aufrufe: unknown[] = [];
    const c = {
      rpc: async (_f: string, p: unknown) => {
        aufrufe.push(p);
        if (aufrufe.length === 1) {
          await scheinSichern([vorgang(2, 'schein_unterschreiben', { p_monteur: monteur, p_kunde: kunde })], 'verworfen');
          // Der Anstoß dazu trifft auf den laufenden Lauf und bekommt nur diesen zurück.
          void klaerfaelleHochladen('m1', c);
        }
        return { data: 'f1', error: null };
      },
    } as unknown as SupabaseClient;
    expect(await klaerfaelleHochladen('m1', c)).toBe(1);
    expect(aufrufe.map(namen)).toEqual([['schein_speichern'], ['schein_speichern', 'schein_unterschreiben']]);
    expect(await gesicherteScheine('m1')).toEqual([]);
  });

  it('scheitert das Nachreichen, bleibt die ganze Kopie samt Unterschrift auf dem Gerät', async () => {
    await scheinSichern([vorgang(1, 'schein_speichern')], 'verworfen');
    let n = 0;
    const c = {
      rpc: async () => {
        n += 1;
        if (n > 1) return { data: null, error: { message: 'Failed to fetch' } };
        await scheinSichern([vorgang(2, 'schein_unterschreiben', { p_monteur: monteur, p_kunde: kunde })], 'verworfen');
        return { data: 'f1', error: null };
      },
    } as unknown as SupabaseClient;
    await klaerfaelleHochladen('m1', c);
    expect((await gesicherteScheine('m1'))[0].vorgaenge.map((v) => v.folge)).toEqual([1, 2]);
  });

  it('bleibt gleich: ein PDF-Vermerk während des Hochladens hält die Kopie nicht fest', async () => {
    const g = await sichern('s1', 'p'.repeat(64));
    const rpc = vi.fn(async () => { await gesichertPdfVermerken(g); return { data: 'f1', error: null }; });
    expect(await klaerfaelleHochladen('m1', { rpc } as unknown as SupabaseClient)).toBe(1);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(await gesicherteScheine('m1')).toEqual([]);
  });

  it('mehrere eigene Fälle: der neueste passende — und wer wartet, sieht den gerade hochgeladenen', async () => {
    const zeilen = [
      { id: 'f2', schein_id: 's1', gemeldet_von: 'm1', grund: 'g', gemeldet_am: '2026-12-02T08:00:00Z', vorgaenge: [vorgang(5, 'schein_speichern')] },
      { id: 'f1', schein_id: 's1', gemeldet_von: 'm1', grund: 'g', gemeldet_am: '2026-12-01T08:00:00Z', vorgaenge: [vorgang(1, 'schein_speichern')] },
    ];
    const kette = { eq: () => kette, is: () => kette, order: async () => ({ data: zeilen, error: null }) };
    const c = { from: () => ({ select: () => kette }) } as unknown as SupabaseClient;
    expect((await eigenerKlaerfall('m1', 's1', undefined, c))?.klaerfallId).toBe('f2');
    expect((await eigenerKlaerfall('m1', 's1', (g) => g.klaerfallId === 'f1', c))?.klaerfallId).toBe('f1');
    expect(await eigenerKlaerfall('m1', 's1', () => false, c)).toBeUndefined();

    await scheinSichern([vorgang(1, 'schein_speichern')], 'verworfen');
    let angekommen = false;
    const langsam = { rpc: async () => { await new Promise((f) => setTimeout(f, 20)); angekommen = true; return { data: 'f1', error: null }; } };
    void klaerfaelleHochladen('m1', langsam as unknown as SupabaseClient);
    await klaerfachRuht();
    expect(angekommen).toBe(true);
  });

  it('ein Fall aus dem Klärfach steht in derselben Form da wie eine Kopie', () => {
    expect(ausKlaerfall({ id: 'f1', scheinId: 's1', gemeldetVon: 'm1', gemeldetVonName: 'Max', grund: 'g', gemeldetAm: 5, vorgaenge: [] }))
      .toEqual({ schluessel: 'klaerfach|f1', kennung: 's1', uid: 'm1', grund: 'g', gesichertAm: 5, vorgaenge: [], klaerfallId: 'f1', gemeldetVonName: 'Max' });
  });
});
