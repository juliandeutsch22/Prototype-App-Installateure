// @vitest-environment jsdom
/**
 * WARUM DIE SITZUNG ENDETE (Durchsicht 23.11.2026, S-6) — durch die Naht der
 * App (`@/lib/auth/sitzung`) gegen den laufenden Stapel.
 *
 * Bisher hieß es nach jedem Ende „auf einem anderen Gerät beendet“ — auch
 * nach einem Rollenwechsel und nach dem Deaktivieren. `sitzungBeendetGrund`
 * fragt vor dem örtlichen Abmelden `mein_zustand`.
 *
 * GEGENPROBE: ohne `sitzungBeendetGrund` gibt es die Unterscheidung nicht
 * (rot); „lebt“ ist in beiden Fassungen `null` bzw. `false`.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { admin, betriebAnlegen } from './helfer';

const sitzung = await import('@/lib/auth/sitzung');
const { supabaseClient } = await import('@/lib/supabase');

const BETRIEB = 'sitzung-grund';
const PASSWORT = 'sitzung-grund-2026';

async function konto(rolle: string): Promise<{ email: string; uid: string }> {
  const email = `sg-${crypto.randomUUID().slice(0, 8)}@sitzung.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email, password: PASSWORT, email_confirm: true, app_metadata: { company_id: BETRIEB, role: rolle, active: true },
  });
  if (error) throw error;
  await admin.from('users').upsert({ id: data.user!.id, company_id: BETRIEB, name: email, email, role: rolle, active: true });
  return { email, uid: data.user!.id };
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB, 'Sitzung GmbH');
}, 60_000);

afterEach(async () => {
  await sitzung.abmelden().catch(() => undefined);
  localStorage.clear();
  sessionStorage.clear();
});

describe('sitzungBeendetGrund', () => {
  it('solange die Anmeldung lebt: kein Grund, angemeldet bleibt', async () => {
    const k = await konto('Verwaltung');
    await sitzung.anmelden(k.email, PASSWORT);
    expect(await sitzung.sitzungBeendetGrund()).toBeNull();
    expect((await supabaseClient().auth.getSession()).data.session).not.toBeNull();
  });

  it('Rollenwechsel: „beendet“ — und dieses Gerät ist abgemeldet', async () => {
    const k = await konto('Verwaltung');
    await sitzung.anmelden(k.email, PASSWORT);
    await admin.from('users').update({ role: 'Buchhaltung' }).eq('id', k.uid);
    expect(await sitzung.sitzungBeendetGrund()).toBe('beendet');
    expect((await supabaseClient().auth.getSession()).data.session).toBeNull();
  });

  it('Deaktivieren: „deaktiviert“', async () => {
    const k = await konto('Mitarbeiter');
    await sitzung.anmelden(k.email, PASSWORT);
    await admin.from('users').update({ active: false }).eq('id', k.uid);
    expect(await sitzung.sitzungBeendetGrund()).toBe('deaktiviert');
    expect((await supabaseClient().auth.getSession()).data.session).toBeNull();
  });
});
