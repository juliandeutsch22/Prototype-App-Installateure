/**
 * `scripts/fassung-live.mjs` — der letzte Schritt der Auslieferung und die
 * Bestätigung nach einem Rücksprung (L-8, Durchsicht 23.11.2026).
 *
 * Geprüft wird das Skript selbst, als eigener Prozess gegen einen örtlichen
 * Server: es zählt der Rückgabewert, denn nur den sieht der Auftrag.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';

// Jeder Fall startet einen eigenen Node-Prozess.
vi.setConfig({ testTimeout: 30_000 });

const SKRIPT = resolve(process.cwd(), 'scripts/fassung-live.mjs');
const COMMIT = '43bf1df0123456789abcdef0123456789abcdef0';

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise((fertig) => server!.close(fertig));
  server = undefined;
});

/** Ein Server, der auf die n-te Anfrage antwortet, wie `antwort(n)` sagt. */
async function seite(antwort: (n: number) => { status?: number; text: string }) {
  const pfade: string[] = [];
  server = createServer((anfrage, erwiderung) => {
    pfade.push(anfrage.url ?? '');
    const { status = 200, text } = antwort(pfade.length);
    erwiderung.writeHead(status, { connection: 'close' }).end(text);
  });
  await new Promise<void>((fertig) => server!.listen(0, '127.0.0.1', fertig));
  return { adresse: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, pfade };
}

function aufrufen(...argumente: string[]): Promise<{ code: number; ausgabe: string }> {
  return new Promise((fertig) => {
    execFile(
      process.execPath,
      [SKRIPT, ...argumente],
      { env: { ...process.env, FASSUNG_PAUSE_MS: '5' } },
      (fehler, stdout, stderr) =>
        fertig({ code: fehler ? Number(fehler.code) : 0, ausgabe: stdout + stderr }),
    );
  });
}

describe('Ist die neue Fassung live?', () => {
  it('grün, wenn die Seite den Commit dieser Auslieferung nennt', async () => {
    const { adresse, pfade } = await seite(() => ({ text: '43bf1df · 27.11.2026, 08:55' }));
    const { code, ausgabe } = await aufrufen(adresse, COMMIT);
    expect(ausgabe).toContain('Live: 43bf1df · 27.11.2026, 08:55');
    expect(code).toBe(0);
    expect(pfade).toHaveLength(1);
    expect(pfade[0]).toMatch(/^\/fassung\.txt\?t=\d+$/);
  });

  it('wartet, bis die neue Fassung angekommen ist', async () => {
    const { adresse, pfade } = await seite((n) => ({
      text: n < 4 ? 'fa6e740 · 18.11.2026, 22:50' : '43bf1df · 27.11.2026, 08:55',
    }));
    expect((await aufrufen(adresse, COMMIT)).code).toBe(0);
    expect(pfade).toHaveLength(4);
  });

  it('rot, wenn nach zehn Versuchen noch die alte dasteht — und sagt, welche', async () => {
    const { adresse, pfade } = await seite(() => ({ text: 'fa6e740 · 18.11.2026, 22:50' }));
    const { code, ausgabe } = await aufrufen(adresse, COMMIT);
    expect(code).toBe(1);
    expect(pfade).toHaveLength(10);
    expect(ausgabe).toContain('::error::');
    expect(ausgabe).toContain('sondern: fa6e740 · 18.11.2026, 22:50');
  });

  it('rot, wenn das Hosting statt der Datei die Startseite schickt', async () => {
    // `firebase.json` leitet jede unbekannte Adresse auf `index.html` — mit 200.
    const { adresse } = await seite(() => ({ text: `<!doctype html><!-- ${COMMIT} -->` }));
    const { code, ausgabe } = await aufrufen(adresse, COMMIT);
    expect(code).toBe(1);
    expect(ausgabe).toContain('keine Fassungszeile');
  });

  it('ein vorübergehender Fehler des Servers bricht nicht ab', async () => {
    const { adresse } = await seite((n) =>
      n === 1 ? { status: 503, text: '' } : { text: '43bf1df · 27.11.2026, 08:55' },
    );
    expect((await aufrufen(adresse, COMMIT)).code).toBe(0);
  });

  it('bestätigt nach einem Rücksprung die vorige Fassung, wenn man sie nennt', async () => {
    const { adresse } = await seite(() => ({ text: 'fa6e740 · 18.11.2026, 22:50' }));
    expect((await aufrufen(adresse, 'fa6e740')).code).toBe(0);
  });

  it('ohne brauchbare Kennung ist es ein falscher Aufruf, kein grüner Lauf', async () => {
    const { adresse, pfade } = await seite(() => ({ text: '43bf1df · 27.11.2026, 08:55' }));
    expect((await aufrufen(adresse, '')).code).toBe(2);
    expect((await aufrufen(adresse, 'main')).code).toBe(2);
    expect((await aufrufen(adresse)).code).toBe(2);
    expect(pfade).toHaveLength(0);
  });
});
