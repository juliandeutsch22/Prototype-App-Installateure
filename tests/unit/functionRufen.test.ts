import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { functionRufen } from '../supabase/laufzeit';

/** Gibt der Reihe nach die genannten Antworten und zählt die Aufrufe. */
const folge = (...antworten: [number, string][]) => {
  const holen = vi.fn(async () => {
    const [status, text] = antworten.shift()!;
    return new Response(text, { status });
  });
  return holen as typeof holen & typeof fetch;
};
const LAUFZEIT = JSON.stringify({ code: 'INTERNAL_SERVER_ERROR', message: 'Request failed due to an internal server error' });

describe('functionRufen: wiederholt nur, was die Laufzeit nicht angenommen hat', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([[503, ''], [500, LAUFZEIT]] as const)('%i der Laufzeit: einmal wiederholt', async (status, text) => {
    const holen = folge([status, text], [200, 'gut']);
    expect(await (await functionRufen('u', {}, holen)).text()).toBe('gut');
    expect(holen).toHaveBeenCalledTimes(2);
  });

  it('nur einmal: ein zweiter Ausfall steht in der Prüfung', async () => {
    const holen = folge([500, LAUFZEIT], [500, LAUFZEIT], [200, 'zu spät']);
    expect((await functionRufen('u', {}, holen)).status).toBe(500);
    expect(holen).toHaveBeenCalledTimes(2);
  });

  it.each([
    [500, '{"error":"Die Tabellenliste ist nicht lesbar."}'],
    [500, '{"code":"WORKER_ERROR","message":"Function exited due to an error (please check logs)"}'],
    [503, '{"error":"Nicht eingerichtet."}'],
    [546, '{"code":"WORKER_LIMIT"}'],
    [401, '{"error":"Keine Anmeldung."}'],
    [200, '{"erfolg":true}'],
  ] as const)('bleibt gleich: %i %s geht unverändert und lesbar durch', async (status, text) => {
    const holen = folge([status, text]);
    const antwort = await functionRufen('u', {}, holen);
    expect([antwort.status, await antwort.text()]).toEqual([status, text]);
    expect(holen).toHaveBeenCalledTimes(1);
  });
});
