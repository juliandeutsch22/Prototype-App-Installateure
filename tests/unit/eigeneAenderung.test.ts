// @vitest-environment jsdom
/**
 * EIGENES SCHREIBEN ZEIGT SICH, AUCH OHNE LIVE-MELDUNG (E99, 18.11.2026).
 *
 * In der CI (`runde4.spec.ts`) war die Buchung gespeichert (201), aber die
 * Meldung des Kanals kam in 20 s nicht — die Mitarbeiterübersicht zeigte den
 * Tag weiter „ohne Buchung“. Dasselbe draußen, wo ein Netz Websockets
 * sperrt: die eigene Buchung erst nach dem Neuladen. Jetzt gleicht jede
 * Live-Liste nach eigenem Schreiben ihrer Tabelle selbst ab.
 *
 * Gegenprobe: vor E99 fragte die Liste nach `eigeneAenderung` nichts — die
 * Prüfungen „gleicht ab …“ sind rot; was gleich bleiben muss (andere
 * Tabelle, abgemeldet), prüfen eigene Fälle.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { abonnieren, anlegen, anlegenMitKennung, aendern, loeschen, kanalHalten, BUENDELN_MS } from '@/lib/db/pg/kern';
import { lagerBeobachten } from '@/lib/db/pg/materials';
import { beiEigenerAenderung, eigeneAenderung } from '@/lib/db/eigeneAenderung';
import { schreibenMelden } from '@/lib/db/schreibt';
import { supabaseSender } from '@/lib/sync/supabaseSender';
import type { Sendung } from '@/lib/sync/ausgangsfach';
import { verbindungZuruecksetzen } from '@/lib/liveVerbindung';

interface Abruf {
  antworte: (zeilen: Record<string, unknown>[]) => void;
  scheitere: () => void;
  /** Was gefragt wurde: die Spalten (`*` ohne Angabe) und eine Einschränkung auf Kennungen. */
  spalten: string;
  ids: string[] | null;
}

/** Ein Client, dessen Abfragen die Prüfung einzeln beantwortet. */
function gestellterClient() {
  const status: Array<(s: string) => void> = [];
  /** Was der Kanal meldet — die Prüfung ruft es selbst. */
  const meldungen: Array<(n: { eventType: string; new: unknown; old: unknown }) => void> = [];
  const abrufe: Abruf[] = [];
  const client = {
    channel: () => {
      const kanal = {
        on: (art: string, _f: unknown, cb: (n: { eventType: string; new: unknown; old: unknown }) => void) => {
          if (art === 'postgres_changes') meldungen.push(cb);
          return kanal;
        },
        subscribe: (cb: (s: string) => void) => { status.push(cb); return kanal; },
      };
      return kanal;
    },
    removeChannel: () => Promise.resolve('ok'),
    from: () => {
      let antwort: Promise<{ data: unknown[]; error: null }> | null = null;
      let spalten = '*';
      let ids: string[] | null = null;
      const bauer = {
        select: (s?: string) => { spalten = s ?? '*'; return bauer; },
        in: (feld: string, werte: string[]) => { if (feld === 'id') ids = werte; return bauer; },
        eq: () => bauer, order: () => bauer, range: () => bauer, limit: () => bauer,
        then: (aufl: (w: { data: unknown[]; error: null }) => unknown, abl?: (e: unknown) => unknown) => {
          if (!antwort) {
            antwort = new Promise((fertig) => {
              abrufe.push({
                antworte: (zeilen) => fertig({ data: zeilen, error: null }),
                scheitere: () => fertig({ data: null, error: { message: 'kein Netz' } } as never),
                spalten,
                ids,
              });
            });
          }
          return antwort.then(aufl, abl);
        },
      };
      return bauer;
    },
  } as unknown as SupabaseClient;
  return { client, status, abrufe, meldungen };
}

const zeile = (id: string, name: string, stand = '2026-10-19T08:00:00+00:00') =>
  ({ id, company_id: 'perl', name, updated_at: stand });
/** Was der Abgleich holt: Kennung und Änderungszeit. */
const stand = (id: string, s = '2026-10-19T08:00:00+00:00') => ({ id, updated_at: s });

beforeEach(() => { vi.useFakeTimers(); verbindungZuruecksetzen(); });
afterEach(() => { vi.useRealTimers(); });

/** Eine Liste mit stehendem Kanal und erstem Bild „Rohr“ — Meldungen des Kanals kommen keine. */
async function stehendeListe() {
  const g = gestellterClient();
  const gemeldet: string[][] = [];
  const stopp = abonnieren<{ name: string }>('materials', 'perl', (z) => gemeldet.push(z.map((x) => x.name)), () => {}, {}, g.client);
  await vi.advanceTimersByTimeAsync(0);
  g.status[0]('SUBSCRIBED');
  g.abrufe[0].antworte([zeile('a', 'Rohr')]);
  await vi.advanceTimersByTimeAsync(0);
  // Das reguläre Nachfassen nach dem Aufbau, damit es den Fall nicht überdeckt.
  await vi.advanceTimersByTimeAsync(5_000);
  for (const a of g.abrufe.slice(1)) a.antworte([stand('a')]);
  await vi.advanceTimersByTimeAsync(0);
  return { ...g, gemeldet, stopp, vorher: g.abrufe.length };
}

describe('Live-Liste nach eigenem Schreiben', () => {
  it('gleicht ab, ohne auf den Kanal zu warten — die eigene Zeile steht da', async () => {
    const l = await stehendeListe();
    expect(l.gemeldet[l.gemeldet.length - 1]).toEqual(['Rohr']);
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(l.abrufe).toHaveLength(l.vorher + 1);
    expect(l.abrufe[l.vorher].spalten).toBe('id,updated_at');
    l.abrufe[l.vorher].antworte([stand('a'), stand('b')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.abrufe[l.vorher + 1].ids).toEqual(['b']);
    l.abrufe[l.vorher + 1].antworte([zeile('b', 'Bogen')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.gemeldet[l.gemeldet.length - 1]).toEqual(['Rohr', 'Bogen']);
    l.stopp();
  });

  it('gleicht mehrere Schreibvorgänge kurz hintereinander einmal ab', async () => {
    const l = await stehendeListe();
    eigeneAenderung('materials');
    eigeneAenderung('materials');
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(l.abrufe).toHaveLength(l.vorher + 1);
    l.stopp();
  });

  it('gleicht noch einmal ab, wenn während des Abgleichs geschrieben wird', async () => {
    const l = await stehendeListe();
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(l.abrufe).toHaveLength(l.vorher + 1);
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    // Der erste läuft noch: kein zweiter daneben.
    expect(l.abrufe).toHaveLength(l.vorher + 1);
    l.abrufe[l.vorher].antworte([stand('a')]);
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(l.abrufe).toHaveLength(l.vorher + 2);
    l.stopp();
  });

  it('ist das erste Bild noch unterwegs, gleicht es danach ab', async () => {
    const g = gestellterClient();
    const gemeldet: string[][] = [];
    const stopp = abonnieren<{ name: string }>('materials', 'perl', (z) => gemeldet.push(z.map((x) => x.name)), () => {}, {}, g.client);
    await vi.advanceTimersByTimeAsync(0);
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(g.abrufe).toHaveLength(1);
    g.abrufe[0].antworte([zeile('a', 'Rohr')]);
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(g.abrufe).toHaveLength(2);
    expect(g.abrufe[1].spalten).toBe('id,updated_at');
    stopp();
  });

  it('gleich geblieben: eine andere Tabelle löst nichts aus, nach dem Abmelden auch die eigene nicht', async () => {
    const l = await stehendeListe();
    eigeneAenderung('time_entries');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS * 4);
    expect(l.abrufe).toHaveLength(l.vorher);
    l.stopp();
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS * 4);
    expect(l.abrufe).toHaveLength(l.vorher);
  });
});

/*
  VERDACHT L-1: zwei Abgleiche zugleich, dazwischen eine Meldung des Kanals.
  Gegenprobe: ohne die Warteschlange fehlt „Bogen“ am Ende, bzw. laufen zwei
  Abfragen nebeneinander.
*/
describe('Immer nur ein Abgleich', () => {
  const letztes = (l: { gemeldet: string[][] }) => l.gemeldet[l.gemeldet.length - 1];

  it('eine Meldung zwischen zwei überlappenden Abgleichen bleibt stehen', async () => {
    const l = await stehendeListe();
    // Zwei Auslöser zugleich: eigenes Schreiben und ein wieder aufgebauter Kanal.
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    l.status[0]('SUBSCRIBED');
    await vi.advanceTimersByTimeAsync(0);
    const offen = l.abrufe.slice(l.vorher);
    // Der jüngste kommt zuerst zurück …
    offen[offen.length - 1].antworte([stand('a')]);
    await vi.advanceTimersByTimeAsync(0);
    // … dann meldet der Kanal eine neue Zeile …
    l.meldungen[0]({ eventType: 'INSERT', new: zeile('b', 'Bogen'), old: {} });
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    // … und wer jetzt noch läuft: der alte ohne sie, der wartende mit ihr.
    if (offen.length > 1) offen[0].antworte([stand('a')]);
    else l.abrufe[l.abrufe.length - 1].antworte([stand('a'), stand('b')]);
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    l.abrufe.find((x) => x.ids?.includes('b'))?.antworte([zeile('b', 'Bogen')]);
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(letztes(l)).toEqual(['Rohr', 'Bogen']);
    expect(offen).toHaveLength(1);
    l.stopp();
  });

  it('viele Auslöser während eines Abgleichs ergeben genau einen danach', async () => {
    const l = await stehendeListe();
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    for (let i = 0; i < 4; i += 1) {
      l.status[0]('SUBSCRIBED');
      eigeneAenderung('materials');
      await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    }
    expect(l.abrufe).toHaveLength(l.vorher + 1);
    l.abrufe[l.vorher].antworte([stand('a')]);
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(l.abrufe).toHaveLength(l.vorher + 2);
    l.stopp();
  });

  it('scheitert ein Abgleich, liegt die Meldung nicht im Puffer und überschreibt später nichts Neueres', async () => {
    const l = await stehendeListe();
    const spaeter = '2026-10-19T09:00:00+00:00';
    const zuletzt = '2026-10-19T10:00:00+00:00';
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    l.meldungen[0]({ eventType: 'UPDATE', new: zeile('a', 'Rohr 2', spaeter), old: {} });
    l.abrufe[l.vorher].scheitere();
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(letztes(l)).toEqual(['Rohr 2']);
    l.meldungen[0]({ eventType: 'UPDATE', new: zeile('a', 'Rohr 3', zuletzt), old: {} });
    // Die Wiederholung findet nichts Neues.
    while (l.abrufe.length === l.vorher + 1) await vi.advanceTimersByTimeAsync(1_000);
    l.abrufe[l.vorher + 1].antworte([stand('a', zuletzt)]);
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(letztes(l)).toEqual(['Rohr 3']);
    l.stopp();
  });

  it('scheitert schon das Laden, steht eine einzelne Meldung nicht als ganze Liste da', async () => {
    const g = gestellterClient();
    const gemeldet: string[][] = [];
    const stopp = abonnieren<{ name: string }>('materials', 'perl', (z) => gemeldet.push(z.map((x) => x.name)), () => {}, {}, g.client);
    await vi.advanceTimersByTimeAsync(0);
    g.abrufe[0].scheitere();
    g.status[0]('SUBSCRIBED');
    await vi.advanceTimersByTimeAsync(0);
    g.abrufe[1].scheitere();
    await vi.advanceTimersByTimeAsync(0);
    g.meldungen[0]({ eventType: 'INSERT', new: zeile('b', 'Bogen'), old: {} });
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(gemeldet).toEqual([]);
    while (g.abrufe.length === 2) await vi.advanceTimersByTimeAsync(1_000);
    g.abrufe[2].antworte([zeile('a', 'Rohr'), zeile('b', 'Bogen')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(gemeldet[gemeldet.length - 1]).toEqual(['Rohr', 'Bogen']);
    stopp();
  });

  it('eigenes Schreiben nach gescheitertem ersten Bild lädt, auch ohne Kanal', async () => {
    const g = gestellterClient();
    const gemeldet: string[][] = [];
    const stopp = abonnieren<{ name: string }>('materials', 'perl', (z) => gemeldet.push(z.map((x) => x.name)), () => {}, {}, g.client);
    await vi.advanceTimersByTimeAsync(0);
    g.abrufe[0].scheitere();
    eigeneAenderung('materials');
    await vi.advanceTimersByTimeAsync(BUENDELN_MS);
    expect(g.abrufe).toHaveLength(2);
    g.abrufe[1].antworte([zeile('a', 'Rohr')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(gemeldet).toEqual([['Rohr']]);
    stopp();
  });
});

describe('Jeder geglückte eigene Schreibweg meldet seine Tabelle', () => {
  /** Ein Client, dessen Schreibketten gelingen (oder mit `fehler` scheitern). */
  function schreibClient(fehler: { message: string; code?: string } | null = null) {
    const fertig = { data: { id: 'neu' }, error: fehler, count: fehler ? null : 1 };
    const kette: Record<string, unknown> = {};
    for (const m of ['insert', 'select', 'update', 'delete', 'eq', 'upsert']) kette[m] = () => kette;
    kette.single = async () => fertig;
    kette.abortSignal = async () => fertig;
    kette.then = (aufl: (w: unknown) => unknown) => Promise.resolve(fertig).then(aufl);
    return { from: () => kette } as unknown as SupabaseClient;
  }
  function zaehler(tabelle: string) {
    const z = { n: 0 };
    const ab = beiEigenerAenderung(tabelle, () => { z.n += 1; });
    return { z, ab };
  }

  it('anlegen, anlegenMitKennung, aendern, loeschen', async () => {
    const { z, ab } = zaehler('materials');
    const c = schreibClient();
    await anlegen('materials', 'perl', { name: 'Rohr' }, c);
    await anlegenMitKennung('materials', 'perl', 'k1', { name: 'Rohr' }, c);
    await aendern('materials', 'k1', { name: 'Bogen' }, c);
    await loeschen('materials', 'k1', c);
    expect(z.n).toBe(4);
    ab();
  });

  it('gleich geblieben: ein gescheiterter Schreibvorgang meldet nichts', async () => {
    const { z, ab } = zaehler('materials');
    await expect(anlegen('materials', 'perl', { name: 'Rohr' }, schreibClient({ message: 'nein' }))).rejects.toThrow('nein');
    expect(z.n).toBe(0);
    ab();
  });

  it('das Ausgangsfach: angekommen meldet, abgelehnt nicht', async () => {
    const { z, ab } = zaehler('time_entries');
    const sendung = { folge: 1, zeile: 'z1', tabelle: 'time_entries', art: 'anlegen', daten: {}, versuche: 0, angelegt: 0 } as Sendung;
    expect((await supabaseSender(schreibClient())(sendung)).art).toBe('ok');
    expect(z.n).toBe(1);
    expect((await supabaseSender(schreibClient({ message: 'Regel', code: '42501' }))(sendung)).art).toBe('abgelehnt');
    expect(z.n).toBe(1);
    ab();
  });
});

/*
  L-7 (Durchsicht 23.11.2026): auch ein Einsatz, ein Urlaub, ein Lagereingang.
  GEGENPROBE: ohne `schreibenMelden` am Client meldet kein Funktionsaufruf
  etwas. Welche Funktion welche Tabelle beschreibt, prüft
  `tests/supabase/schreibt.test.ts` gegen die Datenbank.
*/
describe('Ein geglückter Funktionsaufruf meldet seine Tabellen', () => {
  const RPC = 'https://x.supabase.co/rest/v1/rpc/';
  async function gemeldet(adresse: string, status = 200): Promise<string[]> {
    const da: string[] = [];
    const ab = ['assignments', 'einsatz_material', 'material_orders', 'time_entries', 'nachrichten_teilnehmer']
      .map((t) => beiEigenerAenderung(t, () => { da.push(t); }));
    const antwort = await schreibenMelden(async () => new Response('{}', { status }))(adresse, { method: 'POST' });
    expect(antwort.status).toBe(status);
    ab.forEach((f) => f());
    return da.sort();
  }

  it('Einsatz speichern gleicht Plan, Rüstliste und Anforderungen ab, Urlaub die Zeiten', async () => {
    expect(await gemeldet(`${RPC}einsatz_speichern`)).toEqual(['assignments', 'einsatz_material', 'material_orders']);
    expect(await gemeldet(`${RPC}urlaub_eintragen?select=id`)).toEqual(['time_entries']);
  });

  it('gleich geblieben: gescheitert, nur gelesen oder keine Funktion meldet nichts', async () => {
    expect(await gemeldet(`${RPC}einsatz_speichern`, 400)).toEqual([]);
    expect(await gemeldet(`${RPC}einsatz_tage`)).toEqual([]);
    expect(await gemeldet('https://x.supabase.co/rest/v1/assignments')).toEqual([]);
  });

  it('„gelesen“ meldet nichts — das Gespräch ruft es nach jedem Laden und lüde sonst endlos', async () => {
    expect(await gemeldet(`${RPC}nachrichten_gelesen`)).toEqual([]);
    expect(await gemeldet(`${RPC}nachricht_senden`)).toEqual(['nachrichten_teilnehmer']);
  });

  it('eine Zahlung gleicht auch die Rechnungen ab, deren Stand sie ändert', () => {
    const da: string[] = [];
    const ab = beiEigenerAenderung('invoices', () => { da.push('invoices'); });
    eigeneAenderung('zahlungseingaenge');
    eigeneAenderung('customers');
    expect(da).toEqual(['invoices']);
    ab();
  });
});

/*
  Die elf Abonnements ohne `abonnieren` — Einstellungen, Rechnungen,
  Rüstliste, Lager … — hörten auf eigenes Schreiben gar nicht.
*/
describe('Auch die direkten Kanäle hören auf eigenes Schreiben', () => {
  it('kanalHalten ruft `beiEigener` für seine Tabelle, bis es beendet ist', () => {
    const g = gestellterClient();
    const beiEigener = vi.fn();
    const stopp = kanalHalten({
      tabelle: 'einsatz_material', filter: 'company_id=eq.perl', client: g.client,
      beiAenderung: () => {}, beiBereit: () => {}, beiEigener,
    });
    eigeneAenderung('einsatz_material');
    eigeneAenderung('projects');
    expect(beiEigener).toHaveBeenCalledTimes(1);
    stopp();
    eigeneAenderung('einsatz_material');
    expect(beiEigener).toHaveBeenCalledTimes(1);
  });

  // N-M-3: „Reserviert“ rechnet Rüstlisten mit, gehört hat die Lagerliste nur auf Artikel und Anforderungen.
  it('die Lagerliste fragt nach einer geänderten Rüstliste neu', async () => {
    const neu = vi.fn();
    const g = gestellterClient();
    vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:1');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'x');
    const { supabaseClient } = await import('@/lib/supabase');
    vi.spyOn(supabaseClient(), 'channel').mockImplementation((g.client as unknown as { channel: never }).channel);
    vi.spyOn(supabaseClient(), 'removeChannel').mockResolvedValue('ok');
    const stopp = lagerBeobachten('perl', neu);
    eigeneAenderung('einsatz_material');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(neu).toHaveBeenCalledTimes(1);
    stopp();
    vi.unstubAllEnvs();
  });
});
