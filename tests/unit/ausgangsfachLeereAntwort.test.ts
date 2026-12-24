import { describe, it, expect } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { supabaseSender } from '@/lib/sync/supabaseSender';
import { nachsenden, type Lager, type Sendung, type Vormerkung } from '@/lib/sync/ausgangsfach';

/**
 * EINE LEERE 404-ANTWORT GILT NICHT ALS GESENDET (Durchsicht 23.11.2026,
 * N-P-1).
 *
 * Nachgestellt im Prüfbericht 3 (`v1.test.ts`, echtes supabase-js): postgrest-js
 * macht aus einer 404-Antwort ohne Inhalt „Stand 204, kein Fehler“
 * (`PostgrestBuilder.ts`, Umgehung für einen alten Fehler der Bibliothek).
 * Der Sender meldete `ok`, das Fach räumte den Vorgang weg — ohne jede
 * Meldung. So antwortet nur ein Vorbau vor dem Server, nie PostgREST selbst.
 *
 * Geprüft mit der ECHTEN Bibliothek: nur so zeigt sich, ob der Sender den
 * Stand der echten Antwort sieht. Ändert eine neue Fassung von postgrest-js
 * ihr Inneres (das `fetch` des Bausteins), wird diese Prüfung rot.
 *
 * GEGENPROBE (gesehen): ohne `standMerken`/`keineEchteBestaetigung` im
 * Sender sind die drei Fälle „404 ohne Inhalt“ rot (`ok`, das Fach ist leer);
 * „502 bleibt Störung“ und „echte Antwort“ sind in beiden Fassungen grün.
 */

let antwort: () => Response = () => new Response('', { status: 404 });

const netz = async (): Promise<Response> => antwort();

class KeinWebSocket {
  constructor() {
    throw new Error('Echtzeit wird in diesem Test nicht verbunden.');
  }
}

function echterClient() {
  return createClient('https://projekt.example.test', 'anon-schluessel', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: netz },
    realtime: { transport: KeinWebSocket as never },
  });
}

function lagerMit(v: Sendung): Lager & { zeilen: () => Vormerkung[] } {
  let zeilen: Vormerkung[] = [{ ...v, folge: 1 }];
  return {
    zeilen: () => zeilen,
    async alle() { return [...zeilen]; },
    async ablegen(x) { zeilen.push({ ...x, folge: zeilen.length + 1 }); return zeilen.length; },
    async entfernen(folge) { zeilen = zeilen.filter((x) => x.folge !== folge); },
    async ersetzen(x) { zeilen = zeilen.map((y) => (y.folge === x.folge ? x : y)); },
  };
}

const VORGAENGE: Record<string, Sendung> = {
  aufruf: {
    zeile: 's1', tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 0,
    daten: { funktion: 'schein_speichern', parameter: { p_id: 's1' } },
  },
  anlegen: { zeile: 'z1', tabelle: 'time_entries', art: 'anlegen', daten: { date: '2026-11-23' }, versuche: 0, angelegt: 0 },
  aendern: { zeile: 'z1', tabelle: 'time_entries', art: 'aendern', daten: { comment: 'x' }, versuche: 0, angelegt: 0 },
};

describe('N-P-1: eine 404-Antwort ohne Inhalt', () => {
  for (const art of Object.keys(VORGAENGE)) {
    it(`lässt den Vorgang im Fach (${art})`, async () => {
      antwort = () => new Response('', { status: 404 });
      const lager = lagerMit(VORGAENGE[art]);
      const bericht = await nachsenden(lager, supabaseSender(echterClient()));
      expect(bericht).toEqual({ gesendet: 0, abgelehnt: 0, offen: 1 });
      expect(lager.zeilen()[0].versuche).toBe(1);
    });
  }

  it('bleibt gleich: 502 ist eine Störung — liegen lassen, nicht zählen', async () => {
    antwort = () => new Response('Bad Gateway', { status: 502 });
    expect(await supabaseSender(echterClient())(VORGAENGE.aufruf)).toMatchObject({ art: 'stoerung' });
  });

  it('bleibt gleich: eine echte Antwort des Servers bestätigt', async () => {
    antwort = () => new Response(JSON.stringify('s1'), { status: 200, headers: { 'content-type': 'application/json' } });
    expect(await supabaseSender(echterClient())(VORGAENGE.aufruf)).toEqual({ art: 'ok' });
    antwort = () => new Response(null, { status: 201 });
    expect(await supabaseSender(echterClient())(VORGAENGE.anlegen)).toEqual({ art: 'ok' });
  });
});
