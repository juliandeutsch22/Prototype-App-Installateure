// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { AUFRUF_ABGEWIESEN, abweisungMelden } from '@/lib/abweisung';

/**
 * Eine von der Datenbank abgewiesene Antwort (401, 403) meldet ein Ereignis —
 * die Anmeldung fragt daraufhin, ob die Sitzung noch lebt (S-6, Durchsicht
 * 23.11.2026). GEGENPROBE (gesehen): ohne `abweisungMelden` kein Ereignis.
 */
const gehoert = vi.fn();
afterEach(() => {
  window.removeEventListener(AUFRUF_ABGEWIESEN, gehoert);
  gehoert.mockReset();
});

function mitAntwort(status: number) {
  return abweisungMelden(async () => new Response(status === 204 ? null : '{}', { status }));
}

describe('abweisungMelden', () => {
  it('403 und 401 der Datenbank melden', async () => {
    window.addEventListener(AUFRUF_ABGEWIESEN, gehoert);
    await mitAntwort(403)('https://x.example/rest/v1/rpc/schein_speichern', { method: 'POST' });
    await mitAntwort(401)('https://x.example/rest/v1/work_sheets?id=eq.1');
    expect(gehoert).toHaveBeenCalledTimes(2);
  });

  it('bleibt gleich: erfolgreiche Antworten, Fehler anderer Art und der Anmeldedienst melden nichts', async () => {
    window.addEventListener(AUFRUF_ABGEWIESEN, gehoert);
    await mitAntwort(200)('https://x.example/rest/v1/work_sheets');
    await mitAntwort(400)('https://x.example/rest/v1/rpc/x', { method: 'POST' });
    await mitAntwort(403)('https://x.example/auth/v1/user');
    expect(gehoert).not.toHaveBeenCalled();
  });

  it('reicht die Antwort unverändert durch', async () => {
    const antwort = await mitAntwort(403)('https://x.example/rest/v1/x');
    expect(antwort.status).toBe(403);
    expect(await antwort.text()).toBe('{}');
  });
});
