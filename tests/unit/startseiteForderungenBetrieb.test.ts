import { describe, it, expect } from 'vitest';
import { betriebAus, betriebFuer } from '../../supabase/functions/startseite-forderungen/betrieb.ts';

/**
 * DIE FORDERUNGEN DER STARTSEITE IM SUPPORTZUGANG (S-1, Durchsicht 23.11.2026).
 *
 * Die Edge Function nahm den Betrieb nur aus dem Token; ein Plattformkonto im
 * Einblick trägt keinen — 401, und die Startseite verlor den Block
 * „Rechnungen und Scheine“. Jetzt reist der Betrieb im Rumpf mit; gelesen
 * wird weiter mit dem Token, der Zeilenschutz entscheidet.
 *
 * Die Function selbst läuft im Stapel aus dem Hauptzweig; die Prüfung gegen
 * die Datenbank (gleiche Zahlen wie der Administrator, fremder Betrieb leer,
 * ohne Token 401) steht in `tests/supabase/startseiteForderungen.test.ts`.
 *
 * GEGENPROBE: mit der früheren Regel (`betriebFuer` = nur `betriebAus`) ist
 * „Plattformkonto im Einblick“ rot.
 */

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (inhalt: Record<string, unknown>) => `${b64({ alg: 'HS256' })}.${b64(inhalt)}.unterschrift`;

const betriebskonto = token({ sub: 'u-1', role: 'authenticated', app_metadata: { company_id: 'alfa', role: 'Administrator' } });
const plattformkonto = token({ sub: 'p-1', role: 'authenticated', app_metadata: { plattform_admin: true } });
const oeffentlich = token({ role: 'anon', iss: 'supabase-demo' });

describe('Welcher Betrieb gefragt ist', () => {
  it('Plattformkonto im Einblick: der Betrieb aus dem Rumpf', () => {
    expect(betriebFuer(plattformkonto, { heute: '2026-11-20', betrieb: 'alfa' })).toBe('alfa');
  });

  it('bleibt gleich: ohne Angabe der Betrieb des Tokens', () => {
    expect(betriebFuer(betriebskonto, { heute: '2026-11-20' })).toBe('alfa');
    expect(betriebFuer(betriebskonto, {})).toBe('alfa');
    expect(betriebFuer(betriebskonto, null)).toBe('alfa');
    expect(betriebAus(betriebskonto)).toBe('alfa');
  });

  it('bleibt gleich: ohne Anmeldung keiner — auch nicht mit einer Angabe', () => {
    expect(betriebFuer('', { betrieb: 'alfa' })).toBeNull();
    expect(betriebFuer(oeffentlich, { betrieb: 'alfa' })).toBeNull();
    expect(betriebFuer('kein.token', { betrieb: 'alfa' })).toBeNull();
    expect(betriebFuer(plattformkonto, {})).toBeNull();
  });

  it('eine leere oder unsinnige Angabe zählt nicht', () => {
    expect(betriebFuer(betriebskonto, { betrieb: '   ' })).toBe('alfa');
    expect(betriebFuer(betriebskonto, { betrieb: 42 })).toBe('alfa');
    expect(betriebFuer(betriebskonto, { betrieb: 'x'.repeat(201) })).toBe('alfa');
  });
});
