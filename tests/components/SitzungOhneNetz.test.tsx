import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * EIN GERÄT OHNE NETZ BLEIBT ANGEMELDET, AUCH NACH EINER STUNDE (P-8).
 *
 * Das Zugangstoken gilt eine Stunde. Wer die App danach ohne Netz neu öffnete,
 * bekam nach rund 25 Sekunden Warten die Anmeldemaske: supabase-js kann die
 * Sitzung nicht erneuern und meldet „niemand angemeldet“, obwohl sie noch am
 * Gerät liegt. Damit wäre auch der Vorrat der eigenen Einsätze gelöscht.
 *
 * Geprüft mit dem echten supabase-js. Gegenprobe: ohne `ablaufAufschieben` in
 * `supabase.ts` sind die ersten beiden Fälle rot. Gleich bleibt: weist der
 * Anmeldedienst die Sitzung ab, ist sie weg.
 */
const SCHLUESSEL = 'sb-127-auth-token';
const abgelaufen = () => {
  const teil = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
  return {
    access_token: `${teil({ alg: 'HS256' })}.${teil({ sub: 'm1', exp: 1 })}.x`,
    refresh_token: 'r1', token_type: 'bearer', expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) - 7200,
    user: { id: 'm1', email: 'monteur@perl.at', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
  };
};

let anfragen: { adresse: string; kopf: Headers }[] = [];
let antwort: (adresse: string) => Promise<Response>;
const stehtOhneNetz = (ohne: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(!ohne);

async function start() {
  vi.resetModules();
  const { beiAenderung } = await import('@/lib/auth/pg/sitzung');
  const { supabaseClient } = await import('@/lib/supabase');
  const gemeldet: (string | null)[] = [];
  beiAenderung((w) => gemeldet.push(w?.uid ?? null));
  return { gemeldet, supabaseClient };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  localStorage.clear();
  localStorage.setItem(SCHLUESSEL, JSON.stringify(abgelaufen()));
  anfragen = [];
  antwort = () => Promise.reject(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', (eingabe: string, init?: RequestInit) => {
    anfragen.push({ adresse: String(eingabe), kopf: new Headers(init?.headers) });
    return antwort(String(eingabe));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('abgelaufenes Token ohne Netz', () => {
  it('das Gerät weiß, dass es ohne Netz ist: sofort angemeldet, ohne Warten', async () => {
    stehtOhneNetz(true);
    const { gemeldet } = await start();
    await vi.advanceTimersByTimeAsync(200);
    expect(gemeldet[0]).toBe('m1');
    expect(gemeldet).not.toContain(null);
    expect(anfragen).toEqual([]);
  });

  it('das Gerät hält sich für verbunden, der Server antwortet nicht: angemeldet statt Anmeldemaske', async () => {
    stehtOhneNetz(false);
    const { gemeldet } = await start();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(gemeldet[0]).toBe('m1');
    expect(gemeldet).not.toContain(null);
  });

  it('wieder Netz: die Sitzung wird erneuert und das neue Token benutzt', async () => {
    const netz = stehtOhneNetz(true);
    const { gemeldet, supabaseClient } = await start();
    await vi.advanceTimersByTimeAsync(120_000);
    netz.mockReturnValue(true);
    antwort = (adresse) => Promise.resolve(new Response(
      JSON.stringify(adresse.includes('/token')
        ? { ...abgelaufen(), access_token: 'neu.neu.neu', refresh_token: 'r2', expires_at: Math.floor(Date.now() / 1000) + 3600 } : []),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const lesen = supabaseClient().from('assignments').select('id').then((r) => r);
    await vi.advanceTimersByTimeAsync(5_000);
    await lesen;
    expect(anfragen[anfragen.length - 1]?.kopf.get('authorization')).toBe('Bearer neu.neu.neu');
    expect(gemeldet).not.toContain(null);
  });

  it('meldet das Gerät fälschlich „ohne Netz“, wird nach der ersten Antwort erneuert', async () => {
    stehtOhneNetz(true);
    const { supabaseClient } = await start();
    antwort = () => Promise.resolve(new Response('{}', { status: 401 }));
    const eins = supabaseClient().from('assignments').select('id').then((r) => r);
    await vi.advanceTimersByTimeAsync(1_000);
    await eins;
    void supabaseClient().auth.getSession();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(anfragen.some((a) => a.adresse.includes('/token'))).toBe(true);
  });

  it('bleibt gleich: weist der Anmeldedienst die Sitzung ab, ist niemand angemeldet', async () => {
    stehtOhneNetz(false);
    antwort = () => Promise.resolve(new Response(
      JSON.stringify({ code: 'refresh_token_not_found', message: 'Invalid Refresh Token' }),
      { status: 400, headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' } },
    ));
    const { gemeldet } = await start();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(gemeldet[gemeldet.length - 1]).toBeNull();
    expect(localStorage.getItem(SCHLUESSEL)).toBeNull();
  });
});
