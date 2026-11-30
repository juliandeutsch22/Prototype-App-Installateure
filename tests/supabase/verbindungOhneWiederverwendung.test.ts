/**
 * Die Prüfungen gegen die Datenbank verwenden keine Verbindung zweimal
 * (`tests/supabase/verbindung.ts`).
 *
 * Der Server hier bricht eine Verbindung ab, sobald auf ihr eine zweite
 * Anfrage kommt — so sieht es aus, wenn die Gegenseite eine offen gehaltene
 * Verbindung im selben Moment schließt, in dem Node sie wiederverwendet.
 * GEGENPROBE (gesehen): ohne `verbindung.ts` in `setupFiles` scheitert die
 * zweite Anfrage mit „fetch failed“ (other side closed).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

let server: http.Server;
let adresse = '';
const verbindungen = new Set<unknown>();

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const sock = req.socket as unknown as { anfragen?: number };
    sock.anfragen = (sock.anfragen ?? 0) + 1;
    verbindungen.add(req.socket);
    // Die zweite Anfrage auf derselben Verbindung: abbrechen, ohne Antwort.
    if (sock.anfragen > 1) { req.socket.destroy(); return; }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  server.keepAliveTimeout = 60_000;
  await new Promise<void>((fertig) => server.listen(0, '127.0.0.1', fertig));
  adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterAll(async () => {
  await new Promise<void>((fertig) => server.close(() => fertig()));
});

describe('Verbindungen der Datenbankprüfungen', () => {
  it('drei Anfragen nacheinander gehen alle durch — jede auf eigener Verbindung', async () => {
    for (let i = 0; i < 3; i++) {
      const antwort = await fetch(adresse);
      expect(await antwort.text()).toBe('ok');
    }
    expect(verbindungen.size).toBe(3);
  });
});
