/**
 * K7 (Durchsicht 15.11.2026): Support „Nur ansehen“ sieht, was ihm zugesagt
 * ist — „wie ein Administrator, ausgenommen Zeitbuchungen, Urlaube,
 * Krankenstände, Angebote und Scheinfotos“.
 *
 * VORHER (gemessen): Einkaufsliste, Sicherungsläufe, Lagerbewegungen,
 * Materialanforderungen, Schreibbefehle, Kontoumstellungen und Termine waren
 * mit „ansehen“ leer — der Support sah „keine Sicherung gelaufen“.
 *
 * GEGENPROBE (Erwartung): ohne `20261116074100_support_ansehen_listen.sql`
 * ist „sieht die Listen“ rot (0 statt 1 je Tabelle); „Ausnahmen bleiben“,
 * „schreibt nicht“ und „ohne Einblick nichts“ sind in beiden Fassungen grün.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { admin, betriebAnlegen, einblickBeginnen, konto, plattformkonto, buchung, type Konto } from './helfer';

const BETRIEB = 'sup-ansehen-a';
const LISTEN = [
  'einkauf_posten', 'system_laeufe', 'lagerbewegungen', 'material_orders',
  'befehle_vorgaenge', 'konto_umstellungen', 'termine',
] as const;

let chefin: Konto;
let monteur: Konto;
let plattform: Konto;

async function pflicht(p: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await p;
  if (error) throw new Error(error.message);
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'sup-ans-chefin');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'sup-ans-monteur');
  plattform = await plattformkonto('sup-ans-plattform');

  // Je Liste genau eine Zeile — frisch, damit die Zahl stimmt.
  for (const t of LISTEN) await admin.from(t).delete().eq('company_id', BETRIEB);
  const material = crypto.randomUUID();
  await pflicht(admin.from('materials').insert({ id: material, company_id: BETRIEB, name: 'Kupferrohr 15' }));
  await pflicht(admin.from('einkauf_posten').insert({ company_id: BETRIEB, material_name: 'Kupferrohr 15', menge: 10 }));
  await pflicht(admin.rpc('lauf_festhalten', {
    p_betrieb: BETRIEB, p_art: 'ausleitung', p_erfolg: true, p_meldung: null,
    p_kennzahl: 12, p_kennzahl_einheit: 'Zeilen', p_ziel_extern: false,
  }));
  await pflicht(admin.from('lagerbewegungen').insert({
    company_id: BETRIEB, material_id: material, art: 'eingang', menge: 10, bestand_nachher: 10,
  }));
  await pflicht(admin.from('material_orders').insert({
    id: crypto.randomUUID(), company_id: BETRIEB, material_name: 'Kupferrohr 15', quantity: 2,
    user_id: monteur.uid, status: 'Offen', transaction_type: 'order',
  }));
  await pflicht(admin.from('befehle_vorgaenge').insert({
    company_id: BETRIEB, vorgang: crypto.randomUUID(), befehl: 'umlagern', nutzlast_hash: 'x',
  }));
  await pflicht(admin.from('konto_umstellungen').insert({
    company_id: BETRIEB, user_id: monteur.uid, nach: 'benutzername', grund: 'kein Mailkonto', durch: chefin.uid,
  }));
  const kunde = crypto.randomUUID();
  await pflicht(admin.from('customers').insert({ id: kunde, company_id: BETRIEB, name: 'Familie Huber' }));
  await pflicht(admin.from('termine').insert({
    company_id: BETRIEB, datum: '2026-11-20', art: 'Kundentermin', customer_id: kunde, teilnehmer: [monteur.uid],
  }));
  await pflicht(admin.from('time_entries').insert(buchung(monteur, '2026-11-14')));

  await admin.from('support_freigaben').delete().eq('company_id', BETRIEB);
}, 240_000);

async function freigeben(stufe: 'ansehen' | 'mitarbeiten') {
  const { data, error } = await chefin.client.from('support_freigaben').insert({
    company_id: BETRIEB, gewaehrt_von: chefin.uid, grund: 'Sicherung läuft nicht', stufe,
    gilt_bis: new Date(Date.now() + 4 * 3600_000).toISOString(),
  }).select('id').single();
  if (error) throw new Error(error.message);
  await einblickBeginnen(plattform, BETRIEB, (data as { id: string }).id);
}

async function zahl(t: string): Promise<number> {
  const { data, error } = await plattform.client.from(t).select('company_id').eq('company_id', BETRIEB);
  if (error) throw new Error(`${t}: ${error.message}`);
  return (data ?? []).length;
}

describe('Support „Nur ansehen“', () => {
  it('ohne Einblick sieht die Plattform nichts davon', async () => {
    for (const t of LISTEN) expect(await zahl(t), t).toBe(0);
  }, 60_000);

  it('sieht Einkaufsliste, Sicherungsläufe und die übrigen Listen wie ein Administrator', async () => {
    await freigeben('ansehen');
    const gesehen = Object.fromEntries(await Promise.all(LISTEN.map(async (t) => [t, await zahl(t)])));
    expect(gesehen).toEqual(Object.fromEntries(LISTEN.map((t) => [t, 1])));
  }, 60_000);

  it('bleibt gleich: die Ausnahmen der Zusage bleiben zu — Zeitbuchungen etwa', async () => {
    expect(await zahl('time_entries')).toBe(0);
  }, 60_000);

  it('bleibt gleich: er schreibt nichts', async () => {
    const { error } = await plattform.client.from('einkauf_posten').insert({
      company_id: BETRIEB, material_name: 'vom Support', menge: 1,
    });
    expect(error).not.toBeNull();
  }, 60_000);

  it('bleibt gleich: der Monteur sieht die Einkaufsliste weiter nicht', async () => {
    const { data } = await monteur.client.from('einkauf_posten').select('id').eq('company_id', BETRIEB);
    expect(data ?? []).toHaveLength(0);
  }, 60_000);
});

/*
  DIE LISTEN AUS DER DATENBANK IM EINBLICK (S-1, M-1, N-S-1, S-13 —
  Durchsicht 23.11.2026).

  Seit dem 18.11. kamen Baustellen, Lager, Anforderungen „Laufend“ und fällige
  Wartungen aus Datenbankfunktionen, die den Betrieb nur aus dem Token nahmen
  (`app.betrieb()`): der Support bekam „Kein Zugriff …“; `lager_frei` und
  `lager_knapp` antworteten still leer. `schein_verrechnung` wies „ansehen“
  ab, obwohl die Schwesterfunktionen gehen.

  Kriterium: mit angelegten Zeilen DASSELBE Ergebnis wie der Administrator —
  „kein Fehler“ allein ließe eine leere Antwort durch (ein leeres Lager).

  GEGENPROBE: ohne `20261130012000_support_einblick_listen.sql` ist „dasselbe
  wie der Administrator“ rot (42501 für die vier Listen und
  `schein_verrechnung`, 0 Zeilen für `lager_frei`/`lager_knapp`); die
  Gegenfälle (Widerruf, Monteur nur seine) sind in beiden Fassungen grün.
*/
describe('Listen aus der Datenbank im Einblick (S-1, M-1, N-S-1)', () => {
  const HEUTE = '2026-11-20';
  let administrator: Konto;
  let schein: string;

  beforeAll(async () => {
    administrator = await konto(BETRIEB, 'Administrator', 'sup-ans-admin');
    await pflicht(admin.from('projects').insert({
      company_id: BETRIEB, project_number: 'SUP-1', customer_name: 'Familie Huber', status: 'Aktiv',
    }));
    await pflicht(admin.from('materials').insert([
      { company_id: BETRIEB, name: 'Pressfitting 15', lagerartikel: true, stock: 3, mindestmenge: 10, unit: 'Stk' },
      { company_id: BETRIEB, name: 'Kugelhahn 1/2', lagerartikel: true, stock: 40, unit: 'Stk' },
    ]));
    const kunde = (await admin.from('customers').select('id').eq('company_id', BETRIEB).limit(1).single()).data as { id: string };
    await pflicht(admin.from('wartungen').insert({
      company_id: BETRIEB, customer_id: kunde.id, customer_name: 'Familie Huber', anlage: 'Gastherme',
      intervall_monate: 12, faellig_am: '2026-11-10',
    }));
    schein = crypto.randomUUID();
    await pflicht(admin.from('work_sheets').insert({
      id: schein, company_id: BETRIEB, project_number: 'SUP-1', customer_name: 'Familie Huber', datum: '2026-11-12',
      status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: monteur.uid, erstellt_von_name: 'Monteur',
    }));
  }, 120_000);

  const aufrufe: Array<[string, Record<string, unknown>]> = [
    ['baustellen_liste', { p_heute: HEUTE }],
    ['lager_liste', {}],
    ['anforderungen_laufend', { p_heute: HEUTE, p_jetzt: `${HEUTE}T10:00:00Z` }],
    ['wartungen_faellig_stand', { p_heute: HEUTE, p_bis: '2026-12-31' }],
    ['lager_frei', {}],
    ['lager_knapp', { p_grenze: 5 }],
  ];

  async function ergebnis(k: Konto, name: string, args: Record<string, unknown>) {
    const { data, error } = await k.client.rpc(name, name === 'schein_verrechnung' ? { p_id: schein } : args);
    return { data, code: error?.code ?? null };
  }

  it('mit „ansehen“ dasselbe Ergebnis wie der Administrator — und nicht leer', async () => {
    await freigeben('ansehen');
    for (const [name, args] of [...aufrufe, ['schein_verrechnung', {}] as [string, Record<string, unknown>]]) {
      const soll = await ergebnis(administrator, name, args);
      expect(soll.code, name).toBeNull();
      expect(JSON.stringify(soll.data), name).not.toMatch(/^(\[\]|null)$/);
      expect(await ergebnis(plattform, name, args), name).toEqual(soll);
    }
    // Die Zahlen, die die Seite trägt: zwei im Lager, einer knapp, eine Wartung, eine Anforderung.
    const lager = (await ergebnis(plattform, 'lager_liste', {})).data as { im_lager: number; knapp: number };
    expect([lager.im_lager, lager.knapp]).toEqual([2, 1]);
  }, 60_000);

  it('bleibt gleich: der Monteur sieht in „Laufend“ weiter nur seine Anforderungen', async () => {
    await pflicht(admin.from('material_orders').insert({
      id: crypto.randomUUID(), company_id: BETRIEB, material_name: 'Fremde Anforderung', quantity: 1,
      user_id: chefin.uid, status: 'Offen', transaction_type: 'order',
    }));
    const args = { p_heute: HEUTE, p_jetzt: `${HEUTE}T10:00:00Z` };
    const eigene = (await ergebnis(monteur, 'anforderungen_laufend', args)).data as { zahlen?: unknown; gesamt?: number };
    const alle = (await ergebnis(administrator, 'anforderungen_laufend', args)).data;
    expect(JSON.stringify(eigene)).not.toContain('Fremde Anforderung');
    expect(JSON.stringify(alle)).toContain('Fremde Anforderung');
    expect(await ergebnis(plattform, 'anforderungen_laufend', args)).toEqual({ data: alle, code: null });
  }, 60_000);

  it('bleibt gleich: nach dem Widerruf weist jede Funktion ab oder antwortet leer', async () => {
    // Widerrufen wie im Betrieb: die Chefin über die Regel.
    await pflicht(chefin.client.from('support_freigaben')
      .update({ widerrufen_am: new Date().toISOString(), widerrufen_von: chefin.uid })
      .eq('company_id', BETRIEB).is('widerrufen_am', null));
    for (const [name, args] of [...aufrufe, ['schein_verrechnung', {}] as [string, Record<string, unknown>]]) {
      const r = await ergebnis(plattform, name, args);
      if (r.code === null) expect(r.data, name).toEqual([]);
      else expect(r.code, name).toBe('42501');
    }
  }, 60_000);
});
