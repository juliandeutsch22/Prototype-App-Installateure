/**
 * PASSWORT GEÄNDERT — DIE ANDEREN GERÄTE BEKOMMEN KEINE MELDUNGEN MEHR
 * (Durchsicht 23.11.2026, S-2) — gegen die echte Datenbank.
 *
 * „Passwort ändern“ und „Passwort vergessen“ beenden beim Anmeldedienst die
 * anderen Sitzungen, ließen aber deren Push-Anmeldungen stehen: das verlorene
 * Telefon zeigte weiter Nachrichten und Einsätze am Sperrbildschirm. Die
 * Funktionen aus K2 (`app.push_anmeldungen_entfernen`) leeren ALLE Marken des
 * Kontos — auch die des Geräts, an dem gerade geändert wird.
 *
 * `push_andere_geraete_abmelden(p_behalten)` entfernt alle Marken des eigenen
 * Kontos außer der übergebenen.
 *
 * GEGENPROBE: ohne `20261130052000_push_andere_geraete.sql` gibt es die
 * Funktion nicht — jeder Fall außer „ohne Anmeldung“ ist rot, und beide
 * Marken bleiben stehen.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { admin, ANON, API, betriebAnlegen, konto, type Konto } from './helfer';

const BETRIEB = 'push-andere';
let monteur: Konto;
let kollege: Konto;

async function geraeteSetzen(k: Konto, ...marken: string[]) {
  const { error } = await admin.from('user_prefs').upsert({ user_id: k.uid, company_id: k.betrieb, push_tokens: marken });
  if (error) throw new Error(error.message);
}

async function geraete(uid: string): Promise<string[]> {
  const { data, error } = await admin.from('user_prefs').select('push_tokens').eq('user_id', uid).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.push_tokens as string[] | undefined) ?? [];
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'paMon');
  kollege = await konto(BETRIEB, 'Mitarbeiter', 'paKol');
}, 120_000);

describe('push_andere_geraete_abmelden', () => {
  it('zwei Marken, Aufruf mit der eigenen: diese bleibt, die andere geht', async () => {
    await geraeteSetzen(monteur, 'tablet-hier', 'telefon-verloren');
    await geraeteSetzen(kollege, 'kollege-telefon');
    const { error } = await monteur.client.rpc('push_andere_geraete_abmelden', { p_behalten: 'tablet-hier' });
    expect(error).toBeNull();
    expect(await geraete(monteur.uid)).toEqual(['tablet-hier']);
  });

  it('bleibt gleich: ein anderes Konto behält seine Marken', async () => {
    expect(await geraete(kollege.uid)).toEqual(['kollege-telefon']);
  });

  it('ohne eigene Marke (Meldungen hier aus) gehen alle', async () => {
    await geraeteSetzen(monteur, 'a', 'b');
    const { error } = await monteur.client.rpc('push_andere_geraete_abmelden', { p_behalten: null });
    expect(error).toBeNull();
    expect(await geraete(monteur.uid)).toEqual([]);
  });

  it('eine Marke, die das Konto gar nicht hat, hält nichts fest', async () => {
    await geraeteSetzen(monteur, 'a', 'b');
    await monteur.client.rpc('push_andere_geraete_abmelden', { p_behalten: 'fremd' });
    expect(await geraete(monteur.uid)).toEqual([]);
  });

  it('ohne Anmeldung abgewiesen', async () => {
    await geraeteSetzen(monteur, 'a', 'b');
    const anonym = createClient(API, ANON, { auth: { persistSession: false } });
    const { error } = await anonym.rpc('push_andere_geraete_abmelden', { p_behalten: 'a' });
    expect(error).not.toBeNull();
    expect(await geraete(monteur.uid)).toEqual(['a', 'b']);
  });
});
