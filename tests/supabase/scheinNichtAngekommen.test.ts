/**
 * EIN VORGEMERKTER SCHEIN SCHEITERT NICHT MEHR AN DINGEN, DIE ER NICHT WISSEN
 * KANN (Durchsicht 23.11.2026, P-1 Fall b, N-P-7, N-P-3) — über den Sender
 * der App gegen die echte Datenbank.
 *
 * P-1 b) Wurde der Kunde inzwischen zusammengeführt, trägt der vorgemerkte
 * Kopf noch die Kennung der gelöschten Dublette: `schein_speichern` scheiterte
 * am Fremdschlüssel (23503), beim Anlegen und beim Ändern — und mit dem
 * Aufgeben verschwand der Schein samt Unterschrift. Jetzt setzt die Funktion
 * einen Kunden, den es im Betrieb nicht (mehr) gibt, auf den Kunden der
 * Baustelle. Gefragt wird über eine Hilfsfunktion mit Eigentümerrechten,
 * weil ein Monteur die Kundentabelle nicht liest (Prüfbericht 3, 3.1) —
 * sonst hielte sie JEDEN Kunden für unbekannt.
 *
 * N-P-7) `schein_speichern` merkte nicht, wenn sein `update` am Zeilenschutz
 * null Zeilen traf: mit leeren Listen antwortete es mit der Kennung, ohne
 * etwas gespeichert zu haben — das Fach räumte den Vorgang als „gesendet“ weg.
 *
 * N-P-3) Mit einer Sitzung nur mit Passwort (aal1) bei eingerichtetem zweitem
 * Faktor weist der Server jeden Vorgang mit 42501 ab; das Fach gab den
 * einwandfreien Vorgang auf. Jetzt bleibt er liegen und geht nach der
 * Code-Eingabe durch — für Schein und Zeitbuchung gleich.
 *
 * GEGENPROBE: ohne `20261130053000_schein_speichern_kunde.sql` sind die
 * Fälle „zusammengeführt“ (23503) und „null Zeilen“ (ok) rot; ohne die
 * Nachfrage im Sender (`angemeldet_pruefen`) ist „aal1“ rot. Die Fälle
 * „bleibt gleich“ sind in beiden Fassungen grün.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { admin, ANON, API, betriebAnlegen, konto, zweitenFaktorEinrichten, type Konto } from './helfer';
import { totp } from '../totp';
import { nachsenden, type Lager, type Sendung, type Vormerkung } from '@/lib/sync/ausgangsfach';
import { supabaseSender } from '@/lib/sync/supabaseSender';

const BETRIEB = 'schein-angekommen';
let monteur: Konto;
let verwaltung: Konto;

function lagerImKopf(): Lager & { inhalt: () => Vormerkung[] } {
  let zeilen: Vormerkung[] = [];
  let n = 0;
  return {
    inhalt: () => [...zeilen],
    async alle() { return [...zeilen]; },
    async ablegen(v) { n += 1; zeilen.push({ ...v, folge: n }); return n; },
    async entfernen(f) { zeilen = zeilen.filter((x) => x.folge !== f); },
    async ersetzen(v) { zeilen = zeilen.map((x) => (x.folge === v.folge ? v : x)); },
  };
}

async function kunde(name: string): Promise<string> {
  const { data, error } = await admin.from('customers')
    .insert({ company_id: BETRIEB, name, strasse: 'Hauptstraße 1', plz: '1010', ort: 'Wien' }).select('id').single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

async function baustelle(nr: string, kundeId: string | null) {
  const { error } = await admin.from('projects')
    .insert({ company_id: BETRIEB, project_number: nr, customer_id: kundeId, customer_name: 'Kunde', status: 'Aktiv' });
  if (error) throw new Error(error.message);
}

/** Was `kunden_zusammenfuehren` mit Baustellen und Scheinen tut: umhängen, dann die Dublette löschen. */
async function zusammenfuehren(bleibt: string, geht: string) {
  await admin.from('projects').update({ customer_id: bleibt }).eq('customer_id', geht);
  await admin.from('work_sheets').update({ customer_id: bleibt }).eq('customer_id', geht);
  const { error } = await admin.from('customers').delete().eq('id', geht);
  if (error) throw new Error(error.message);
}

const speichern = (id: string, kopf: Record<string, unknown> | null, listen = true): Sendung => ({
  tabelle: 'work_sheets', art: 'aufruf', zeile: id, versuche: 0, angelegt: Date.now(),
  daten: {
    funktion: 'schein_speichern',
    parameter: {
      p_id: id, p_kopf: kopf,
      p_zeiten: listen ? [] : null, p_material: listen ? [] : null, p_fotos: listen ? [] : null,
    },
  },
});

const kopf = (nr: string, kundeId: string | null, x: Record<string, unknown> = {}) => ({
  project_number: nr, customer_id: kundeId, customer_name: 'Familie Alt', address: 'Kellergasse 1',
  datum: '2026-11-20', abrechnung: 'Regie', notizen: 'vom Gerät', erstellt_von_name: 'Monteur', ...x,
});

async function scheinKunde(id: string): Promise<{ customer_id: string | null; customer_name: string; notizen: string } | null> {
  const { data } = await admin.from('work_sheets').select('customer_id, customer_name, notizen').eq('id', id).maybeSingle();
  return data as never;
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'snaMon');
  verwaltung = await konto(BETRIEB, 'Verwaltung', 'snaVerw');
}, 120_000);

afterAll(async () => {
  await admin.from('work_sheets').delete().eq('company_id', BETRIEB).eq('status', 'Entwurf');
});

describe('P-1 b) der Kunde wurde inzwischen zusammengeführt', () => {
  it('Anlegen mit der Kennung der Dublette: gespeichert, mit dem Kunden der Baustelle — der Name bleibt', async () => {
    const bleibt = await kunde('Familie Alt');
    const geht = await kunde('Fam. Alt');
    await baustelle('SNA-1', geht);
    await zusammenfuehren(bleibt, geht);
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-1', geht)))).toEqual({ art: 'ok' });
    expect(await scheinKunde(id)).toMatchObject({ customer_id: bleibt, customer_name: 'Familie Alt' });
  });

  it('Ändern eines bestehenden Entwurfs mit der alten Kennung: ebenso', async () => {
    const bleibt = await kunde('Familie Neu');
    const geht = await kunde('Fam. Neu');
    await baustelle('SNA-2', geht);
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-2', geht)))).toEqual({ art: 'ok' });
    await zusammenfuehren(bleibt, geht);
    // Der vorgemerkte Kopf trägt noch die alte Kennung.
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-2', geht, { notizen: 'nachgetragen' })))).toEqual({ art: 'ok' });
    expect(await scheinKunde(id)).toMatchObject({ customer_id: bleibt, notizen: 'nachgetragen' });
  });

  it('bleibt gleich: ein Schein eines Monteurs mit bestehendem Kunden behält genau diese Kennung', async () => {
    const k = await kunde('Familie Bleibt');
    const andere = await kunde('Familie Baustelle');
    await baustelle('SNA-3', andere);
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-3', k)))).toEqual({ art: 'ok' });
    expect((await scheinKunde(id))?.customer_id).toBe(k);
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-3', k, { notizen: 'zwei' })))).toEqual({ art: 'ok' });
    expect((await scheinKunde(id))?.customer_id).toBe(k);
  });

  it('bleibt gleich: ohne Kunden bleibt der Schein ohne Kunden (Altbaustelle ohne Bezug)', async () => {
    await baustelle('SNA-4', null);
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-4', null)))).toEqual({ art: 'ok' });
    expect((await scheinKunde(id))?.customer_id).toBeNull();
  });
});

describe('N-P-7: ein Ändern, das am Zeilenschutz null Zeilen trifft', () => {
  it('wird abgelehnt statt mit der Kennung bestätigt — der Schein bleibt, wie er war', async () => {
    const k = await kunde('Familie Fremd');
    await baustelle('SNA-5', k);
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-5', k)))).toEqual({ art: 'ok' });
    // Die Verwaltung darf den Schein eines Monteurs lesen, aber nicht ändern.
    const ergebnis = await supabaseSender(verwaltung.client)(speichern(id, { notizen: 'von der Verwaltung' }));
    expect(ergebnis.art).toBe('abgelehnt');
    expect((await scheinKunde(id))?.notizen).toBe('vom Gerät');
  });
});

describe('N-P-3: Sitzung nur mit Passwort, zweiter Faktor eingerichtet', () => {
  let chef: Konto;
  let nurPasswort: SupabaseClient;
  let geheimnis: string;

  beforeAll(async () => {
    chef = await konto(BETRIEB, 'Mitarbeiter', 'snaFaktor');
    geheimnis = await zweitenFaktorEinrichten(chef.client);
    const passwort = `neu-${crypto.randomUUID()}`;
    const { data: u } = await admin.auth.admin.updateUserById(chef.uid, { password: passwort });
    nurPasswort = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    const an = await nurPasswort.auth.signInWithPassword({ email: u.user!.email!, password: passwort });
    if (an.error) throw an.error;
  }, 60_000);

  it('Schein und Zeitbuchung bleiben im Fach liegen — und gehen nach der Code-Eingabe durch', async () => {
    const k = await kunde('Familie Faktor');
    await baustelle('SNA-6', k);
    const fach = lagerImKopf();
    const id = crypto.randomUUID();
    const buchung = crypto.randomUUID();
    await fach.ablegen({ ...speichern(id, kopf('SNA-6', k)), uid: chef.uid });
    await fach.ablegen({
      tabelle: 'time_entries', art: 'anlegen', zeile: buchung, versuche: 0, angelegt: Date.now(), uid: chef.uid,
      daten: { company_id: BETRIEB, user_id: chef.uid, date: '2026-11-20', status: 'Anwesend', start_time: '07:00', end_time: '12:00', break_duration: 0 },
    });

    const vorher = await nachsenden(fach, supabaseSender(nurPasswort), chef.uid);
    expect(vorher).toEqual({ gesendet: 0, abgelehnt: 0, offen: 2 });
    expect(fach.inhalt()[0].versuche).toBe(0);

    const { data: f } = await nurPasswort.auth.mfa.listFactors();
    const { error } = await nurPasswort.auth.mfa.challengeAndVerify({ factorId: f!.totp[0].id, code: totp(geheimnis) });
    expect(error).toBeNull();

    const nachher = await nachsenden(fach, supabaseSender(nurPasswort), chef.uid);
    expect(nachher).toEqual({ gesendet: 2, abgelehnt: 0, offen: 0 });
    expect(await scheinKunde(id)).not.toBeNull();
  }, 60_000);

  /*
    Die Nachfrage nach der Anmeldung darf eine echte Abweisung nicht zum
    Liegenlassen machen: die Sitzung der Verwaltung gilt, also bleibt es
    abgelehnt. (Heute ist dieser Fall wegen N-P-7 sogar „ok“ — grün erst mit
    der Migration.)
  */
  it('eine echte Abweisung bei gültiger Sitzung bleibt eine Ablehnung', async () => {
    const k = await kunde('Familie Echt');
    await baustelle('SNA-7', k);
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, kopf('SNA-7', k)))).toEqual({ art: 'ok' });
    const ergebnis = await supabaseSender(verwaltung.client)(speichern(id, { notizen: 'x' }, false));
    // Ohne Listen trifft das Ändern nur den Kopf — abgelehnt, nicht liegen gelassen.
    expect(ergebnis.art).toBe('abgelehnt');
  });

  /*
    Durchsicht Dezember 2026, Fund 5 b: das Scheinfoto liegt VOR dem Schein im
    Fach und ging bei halber Anmeldung verloren, während der Schein wartete —
    unterschrieben verwies er samt Prüfsumme auf eine Datei, die es nie gab.
    GEGENPROBE (gesehen): am alten Stand sind die ersten beiden Fälle rot
    („abgelehnt“); der dritte ist in beiden Fassungen grün.
  */
  const foto = (schein: string, uid?: string): Sendung => {
    const pfad = `scheine/${BETRIEB}/${schein}/${crypto.randomUUID()}.jpg`;
    return {
      tabelle: 'scheinfotos', art: 'hochladen', zeile: pfad, versuche: 0, angelegt: Date.now(), uid,
      daten: { eimer: 'scheinfotos', pfad, inhalt: new TextEncoder().encode(`bild-${pfad}`).buffer as ArrayBuffer, inhaltsart: 'image/jpeg', schein },
    };
  };

  it('ein Scheinfoto wartet auf den zweiten Faktor und kommt danach an', async () => {
    const passwort = `neu-${crypto.randomUUID()}`;
    const { data: u } = await admin.auth.admin.updateUserById(chef.uid, { password: passwort });
    const halb = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    const an = await halb.auth.signInWithPassword({ email: u.user!.email!, password: passwort });
    if (an.error) throw an.error;
    const bild = foto(crypto.randomUUID(), chef.uid);
    expect(await supabaseSender(halb)(bild)).toEqual({ art: 'kein-netz' });

    const { data: f } = await halb.auth.mfa.listFactors();
    const { error } = await halb.auth.mfa.challengeAndVerify({ factorId: f!.totp[0].id, code: totp(geheimnis) });
    expect(error).toBeNull();
    expect(await supabaseSender(halb)(bild)).toEqual({ art: 'ok' });
  }, 60_000);

  it('mit abgelaufener Anmeldung bleibt es liegen — der Speicher nennt das nicht „jwt“', async () => {
    const teil = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const jetzt = Math.floor(Date.now() / 1000);
    const rumpf = `${teil({ alg: 'HS256', typ: 'JWT' })}.${teil({ sub: monteur.uid, role: 'authenticated', aud: 'authenticated', iat: jetzt - 7200, exp: jetzt - 3600 })}`;
    // Der öffentliche Entwicklungsschlüssel der Supabase-CLI — wie ANON in `helfer.ts` kein Geheimnis.
    const siegel = createHmac('sha256', process.env.SUPABASE_JWT_SECRET ?? 'super-secret-jwt-token-with-at-least-32-characters-long').update(rumpf).digest('base64url');
    const abgelaufen = createClient(API, ANON, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${rumpf}.${siegel}` } },
    });
    expect(await supabaseSender(abgelaufen)(foto(crypto.randomUUID()))).toEqual({ art: 'kein-netz' });
  });

  it('bleibt gleich: ein Foto in einen fremden Betrieb ist mit gültiger Sitzung endgültig abgelehnt', async () => {
    const f = foto(crypto.randomUUID());
    const pfad = f.zeile.replace(BETRIEB, 'fremder-betrieb');
    const ergebnis = await supabaseSender(monteur.client)({ ...f, zeile: pfad, daten: { ...f.daten, pfad } });
    expect(ergebnis.art).toBe('abgelehnt');
  });
});
