/**
 * NICHT ANGEKOMMENE SCHEINE: „UNVERÄNDERT ERNEUT SENDEN“ (K-7) UND DAS
 * KLÄRFACH DES BETRIEBS (K-6) — gegen die echte Datenbank, über den Sender
 * der App (Kanzlei-Recherche 29.11.2026, `20261130054000_klaerfach_und_erneut_senden.sql`).
 *
 * K-7: erneut senden nur mit der Prüfsumme, die das Gerät beim Unterschreiben
 * gerechnet hat (`shared/scheinHash.ts`, dieselbe Formel wie `app.schein_hash`);
 * die Datenbank rechnet nach. Die Gerätezeit bleibt, „eingegangen am“ und
 * „erneut gesendet“ stehen getrennt.
 *
 * K-6: der Schein erreicht den Server im Klärfach, wenn er als Schein
 * abgelehnt wird — gelesen von dem, der ihn gemeldet hat, der Buchhaltung und
 * der Führung; nie gelöscht, nur abgelegt; in Datenauskunft und Löschung
 * einer Person.
 *
 * GEGENPROBE (gesehen): ohne die Migration gibt es Parameter, Spalten, Tabelle
 * und Funktionen nicht — alle Fälle rot („bleibt gleich: drei Parameter“ nur,
 * weil er die neuen Spalten liest; das Unterschreiben selbst ging).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createHash } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { kanonischerInhalt, type HashbarerSchein } from '@shared/scheinHash';
import { supabaseSender } from '@/lib/sync/supabaseSender';
import type { Sendung } from '@/lib/sync/ausgangsfach';

const BETRIEB = 'schein-klaer';
const FREMD = 'schein-klaer-f';
let monteur: Konto;
let kollege: Konto;
let buch: Konto;
let chefin: Konto;
let fremd: Konto;
let kunde: string;

const monteurU = { name: 'Max Monteur', bild: 'data:image/png;base64,TU9OVEVVUg==', geraetZeit: 1_778_000_000_123 };
const kundeU = { name: 'Frau Keller', bild: 'data:image/png;base64,S1VOREU=', geraetZeit: 1_778_000_000_456 };

const inhalt = (notizen = 'Ventil getauscht, Ü-Prüfung ok'): HashbarerSchein => ({
  projectNumber: 'SK-1', customerName: 'Familie Keller', address: 'Kellergasse 1, 1010 Wien', datum: '2026-11-20',
  abrechnung: 'Regie',
  zeiten: [{ datum: '2026-11-20', mitarbeiter: 'Max Monteur', von: '07:00', bis: '09:30', pauseMin: 15, minuten: 135, taetigkeit: 'Tausch', helfer: false }],
  material: [{ name: 'Dichtung ½"', menge: 2.5, einheit: 'Stk' }],
  notizen,
});

const pruefsumme = (s: HashbarerSchein) => createHash('sha256')
  .update(kanonischerInhalt({ ...s, unterschriften: { monteur: monteurU, kunde: kundeU } }), 'utf8').digest('hex');

const speichern = (id: string, s: HashbarerSchein): Sendung => ({
  tabelle: 'work_sheets', art: 'aufruf', zeile: id, versuche: 0, angelegt: 1,
  daten: { funktion: 'schein_speichern', parameter: {
    p_id: id,
    p_kopf: { project_number: s.projectNumber, customer_id: kunde, customer_name: s.customerName, address: s.address,
      datum: s.datum, abrechnung: s.abrechnung, notizen: s.notizen, erstellt_von_name: 'Max Monteur' },
    p_zeiten: s.zeiten.map((z) => ({ datum: z.datum, mitarbeiter: z.mitarbeiter, von: z.von, bis: z.bis, pause_min: z.pauseMin, minuten: z.minuten, taetigkeit: z.taetigkeit, helfer: z.helfer })),
    p_material: s.material.map((m) => ({ name: m.name, menge: m.menge, einheit: m.einheit })),
    p_fotos: [],
  } },
});

const unterschreiben = (id: string, extra: Record<string, unknown> = {}): Sendung => ({
  tabelle: 'work_sheets', art: 'aufruf', zeile: id, versuche: 0, angelegt: 2,
  daten: { funktion: 'schein_unterschreiben', parameter: { p_id: id, p_monteur: monteurU, p_kunde: kundeU, ...extra } },
});

async function schein(id: string) {
  const { data } = await admin.from('work_sheets')
    .select('status, unterschrift_kunde, unterschrieben_am, geraet_pruefsumme, erneut_gesendet, inhalt_hash').eq('id', id).maybeSingle();
  return data as Record<string, unknown> & { unterschrift_kunde: { geraetZeit: number } } | null;
}

/** Ein Entwurf, den das Büro inzwischen verworfen hat — der Fall a) aus P-1. */
async function verworfenerEntwurf(s: HashbarerSchein): Promise<string> {
  const id = crypto.randomUUID();
  expect(await supabaseSender(monteur.client)(speichern(id, s))).toEqual({ art: 'ok' });
  const { error } = await chefin.client.from('work_sheets').update({ status: 'Verworfen', verworfen_von_name: 'Chefin' }).eq('id', id);
  if (error) throw new Error(error.message);
  return id;
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'skMon');
  kollege = await konto(BETRIEB, 'Mitarbeiter', 'skKol');
  buch = await konto(BETRIEB, 'Buchhaltung', 'skBuch');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'skChef');
  fremd = await konto(FREMD, 'Geschäftsführung', 'skFremd');
  const { data } = await admin.from('customers').insert({ company_id: BETRIEB, name: 'Familie Keller', strasse: 'Kellergasse 1', plz: '1010', ort: 'Wien' }).select('id').single();
  kunde = (data as { id: string }).id;
  await admin.from('projects').insert({ company_id: BETRIEB, project_number: 'SK-1', customer_id: kunde, customer_name: 'Familie Keller', status: 'Aktiv' });
}, 180_000);

describe('K-7: unverändert erneut senden', () => {
  it('der unveränderte Schein wird angenommen — Gerätezeit bleibt, Eingang und erneutes Senden stehen getrennt', async () => {
    const s = inhalt();
    const id = await verworfenerEntwurf(s);
    // Das erste Unterschreiben scheitert am verworfenen Entwurf.
    expect((await supabaseSender(monteur.client)(unterschreiben(id))).art).toBe('abgelehnt');
    // Wieder aufnehmen (zurückholen) und unverändert senden.
    await monteur.client.from('work_sheets').update({ status: 'Entwurf' }).eq('id', id);
    expect(await supabaseSender(monteur.client)(speichern(id, s))).toEqual({ art: 'ok' });
    const erneut = unterschreiben(id, {
      p_geraet_pruefsumme: pruefsumme(s),
      p_erneut: { erster_versuch: '2026-11-20T09:31:00.000Z', abgelehnt_wegen: 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern' },
    });
    expect(await supabaseSender(monteur.client)(erneut)).toEqual({ art: 'ok' });
    const nachher = await schein(id);
    expect(nachher?.status).toBe('Unterschrieben');
    expect(nachher?.unterschrift_kunde.geraetZeit).toBe(kundeU.geraetZeit);
    expect(nachher?.unterschrieben_am).toBeTruthy();
    expect(nachher?.geraet_pruefsumme).toBe(pruefsumme(s));
    expect(nachher?.inhalt_hash).toBe(pruefsumme(s));
    expect(nachher?.erneut_gesendet).toMatchObject({
      erster_versuch: '2026-11-20T09:31:00.000Z', abgelehnt_wegen: 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern',
    });
  });

  it('ein Feld geändert: abgewiesen — der Schein bleibt Entwurf', async () => {
    const s = inhalt();
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, inhalt('anders als beim Unterschreiben')))).toEqual({ art: 'ok' });
    const ergebnis = await supabaseSender(monteur.client)(unterschreiben(id, {
      p_geraet_pruefsumme: pruefsumme(s), p_erneut: { erster_versuch: null, abgelehnt_wegen: 'x' },
    }));
    expect(ergebnis).toMatchObject({ art: 'abgelehnt', grund: expect.stringMatching(/seit der Unterschrift verändert/) });
    expect((await schein(id))?.status).toBe('Entwurf');
  });

  it('erneut senden ohne Prüfsumme: abgewiesen', async () => {
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, inhalt()))).toEqual({ art: 'ok' });
    const { error } = await monteur.client.rpc('schein_unterschreiben', {
      p_id: id, p_monteur: monteurU, p_kunde: kundeU, p_erneut: { abgelehnt_wegen: 'x' },
    });
    expect(error?.code).toBe('22023');
  });

  it('bleibt gleich: Unterschreiben mit drei Parametern (ältere App) wie bisher, ohne die neuen Angaben', async () => {
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, inhalt()))).toEqual({ art: 'ok' });
    expect(await supabaseSender(monteur.client)(unterschreiben(id))).toEqual({ art: 'ok' });
    const s = await schein(id);
    expect(s?.status).toBe('Unterschrieben');
    expect(s?.geraet_pruefsumme).toBeNull();
    expect(s?.erneut_gesendet).toBeNull();
  });
});

describe('K-6: das Klärfach', () => {
  let fall: string;
  const scheinId = crypto.randomUUID();

  const melden = (k: Konto, vorgaenge: unknown[], grund = 'Verworfen', pruef: string | null = null) =>
    k.client.rpc('schein_klaerfall_melden', {
      p_schein: scheinId, p_vorgaenge: vorgaenge, p_grund: grund, p_geraet_pruefsumme: pruef,
      p_erster_versuch: '2026-11-20T09:31:00Z',
    });

  it('der Monteur meldet seinen abgelehnten Schein — mit Baustelle, Kunde und Tag', async () => {
    const v = [{ ...speichern(scheinId, inhalt()), folge: 7, uid: monteur.uid }];
    const { data, error } = await melden(monteur, v);
    expect(error).toBeNull();
    fall = data as string;
    const { data: z } = await admin.from('schein_klaerfaelle').select('*').eq('id', fall).single();
    expect(z).toMatchObject({ company_id: BETRIEB, schein_id: scheinId, gemeldet_von: monteur.uid, baustelle: 'SK-1', kunde_id: kunde, datum: '2026-11-20', grund: 'Verworfen' });
  });

  it('ein zweites Melden desselben Scheins ergänzt den offenen Fall', async () => {
    const v = [{ ...unterschreiben(scheinId), folge: 8, uid: monteur.uid }];
    const { data, error } = await melden(monteur, v, 'Verworfen (zweiter Versuch)', 'abc');
    expect(error).toBeNull();
    expect(data).toBe(fall);
    const { data: z } = await admin.from('schein_klaerfaelle').select('vorgaenge, grund, geraet_pruefsumme').eq('id', fall).single();
    expect((z!.vorgaenge as { folge: number }[]).map((x) => x.folge)).toEqual([7, 8]);
    expect(z).toMatchObject({ grund: 'Verworfen (zweiter Versuch)', geraet_pruefsumme: 'abc' });
  });

  it('nur eigene Vorgänge dieses Scheins', async () => {
    const { error } = await melden(kollege, [{ ...speichern(scheinId, inhalt()), folge: 1, uid: monteur.uid }]);
    expect(error?.code).toBe('42501');
  });

  it('lesen: wer gemeldet hat, Buchhaltung und Führung — nicht der Kollege, nicht ein fremder Betrieb', async () => {
    const liest = async (k: Konto) => ((await k.client.from('schein_klaerfaelle').select('id').eq('id', fall)).data ?? []).length;
    expect(await liest(monteur)).toBe(1);
    expect(await liest(buch)).toBe(1);
    expect(await liest(chefin)).toBe(1);
    expect(await liest(kollege)).toBe(0);
    expect(await liest(fremd)).toBe(0);
  });

  it('niemand schreibt direkt — anlegen, ändern und löschen gehen nur über die Funktionen', async () => {
    const ein = await chefin.client.from('schein_klaerfaelle').insert({ company_id: BETRIEB, schein_id: crypto.randomUUID(), grund: 'x', vorgaenge: [] });
    expect(ein.error).not.toBeNull();
    const weg = await chefin.client.from('schein_klaerfaelle').delete({ count: 'exact' }).eq('id', fall);
    expect(weg.error !== null || weg.count === 0).toBe(true);
    const neu = await monteur.client.from('schein_klaerfaelle').update({ grund: 'y' }, { count: 'exact' }).eq('id', fall);
    expect(neu.error !== null || neu.count === 0).toBe(true);
  });

  it('ablegen: der Kollege nicht; die Buchhaltung schon — die Zeile bleibt', async () => {
    const k = await kollege.client.rpc('schein_klaerfall_erledigen', { p_id: fall, p_wie: 'abgelegt' });
    expect(k.error).not.toBeNull();
    const b = await buch.client.rpc('schein_klaerfall_erledigen', { p_id: fall, p_wie: 'abgelegt' });
    expect(b.error).toBeNull();
    const { data } = await admin.from('schein_klaerfaelle').select('erledigt_am, erledigt_wie, erledigt_von_name').eq('id', fall).single();
    expect(data).toMatchObject({ erledigt_wie: 'abgelegt' });
    expect(data!.erledigt_am).toBeTruthy();
  });

  it('das unverändert erneut gesendete Unterschreiben legt den offenen Fall ab', async () => {
    const s = inhalt();
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, s))).toEqual({ art: 'ok' });
    const { data: f } = await monteur.client.rpc('schein_klaerfall_melden', {
      p_schein: id, p_vorgaenge: [{ ...unterschreiben(id), folge: 1, uid: monteur.uid }], p_grund: 'Verworfen',
    });
    expect(await supabaseSender(monteur.client)(unterschreiben(id, {
      p_geraet_pruefsumme: pruefsumme(s), p_erneut: { abgelehnt_wegen: 'Verworfen' },
    }))).toEqual({ art: 'ok' });
    const { data } = await admin.from('schein_klaerfaelle').select('erledigt_wie').eq('id', f as string).single();
    expect(data).toEqual({ erledigt_wie: 'erneut_gesendet' });
  });
});

/*
  Durchsicht Dezember 2026 (Bericht 4 Fund 2): derselbe Schein liegt auf zwei
  Geräten, und die Folge zählt je Gerät ab 1. GEGENPROBE (gesehen): ohne
  `20261224011000_klaerfach_je_person.sql` sind die ersten drei Fälle rot —
  eine Unterschrift ist weg, die zweite Person findet ihre Meldung nicht, das
  Absenden der einen legt die andere mit ab. „Bleibt gleich“ ist in beiden
  Fassungen grün.
*/
describe('Derselbe Schein auf zwei Geräten: keine Unterschrift fällt weg', () => {
  const vorgaenge = (id: string, k: Konto, angelegt: number, wer: string, folge = 7) => {
    const kundeHier = { name: wer, bild: 'data:image/png;base64,S1VOREU=', geraetZeit: angelegt };
    return [
      { ...speichern(id, inhalt()), folge, angelegt, uid: k.uid },
      { ...unterschreiben(id, { p_kunde: kundeHier }), folge: folge + 1, angelegt: angelegt + 1, uid: k.uid },
    ];
  };
  const melden = async (k: Konto, id: string, v: unknown[]) => {
    const { data, error } = await k.client.rpc('schein_klaerfall_melden', { p_schein: id, p_vorgaenge: v, p_grund: 'Verworfen' });
    if (error) throw new Error(error.message);
    return data as string;
  };
  /** Die Namen aller Kundenunterschriften, die zu diesem Schein irgendwo im Klärfach stehen. */
  const unterschriften = async (id: string) => {
    const { data } = await admin.from('schein_klaerfaelle').select('vorgaenge').eq('schein_id', id);
    return ((data ?? []) as { vorgaenge: Sendung[] }[]).flatMap((f) => f.vorgaenge)
      .map((v) => (v.daten as { parameter: { p_kunde?: { name: string } } }).parameter.p_kunde?.name).filter(Boolean).sort();
  };

  it('Handy und Tablet derselben Person, gleiche Folge: beide Unterschriften bleiben, jede in ihrem Fall', async () => {
    const id = crypto.randomUUID();
    const handy = await melden(monteur, id, vorgaenge(id, monteur, 1000, 'Am Handy'));
    const tablet = await melden(monteur, id, vorgaenge(id, monteur, 2000, 'Am Tablet'));
    expect(await unterschriften(id)).toEqual(['Am Handy', 'Am Tablet']);
    expect(tablet).not.toBe(handy);
    // Beide stehen der Person offen, die gemeldet hat.
    const { data } = await monteur.client.from('schein_klaerfaelle').select('id').eq('schein_id', id).is('erledigt_am', null);
    expect(data).toHaveLength(2);
  });

  it('zwei Personen: jede hat ihren eigenen Fall und findet ihn wieder', async () => {
    const id = crypto.randomUUID();
    await melden(monteur, id, vorgaenge(id, monteur, 1000, 'Beim Monteur'));
    const zweiter = await melden(kollege, id, vorgaenge(id, kollege, 2000, 'Beim Kollegen'));
    expect(await unterschriften(id)).toEqual(['Beim Kollegen', 'Beim Monteur']);
    const { data } = await kollege.client.from('schein_klaerfaelle').select('id').eq('schein_id', id);
    expect(data).toEqual([{ id: zweiter }]);
  });

  it('wird der eine erneut gesendet, bleibt der Fall mit der anderen Unterschrift offen', async () => {
    const s = inhalt();
    const id = crypto.randomUUID();
    expect(await supabaseSender(monteur.client)(speichern(id, s))).toEqual({ art: 'ok' });
    const mein = await melden(monteur, id, [
      { ...speichern(id, s), folge: 7, angelegt: 1000, uid: monteur.uid },
      { ...unterschreiben(id), folge: 8, angelegt: 1001, uid: monteur.uid },
    ]);
    const vomTablet = await melden(monteur, id, vorgaenge(id, monteur, 2000, 'Am Tablet'));
    const vomKollegen = await melden(kollege, id, vorgaenge(id, kollege, 3000, 'Beim Kollegen'));
    expect(await supabaseSender(monteur.client)(unterschreiben(id, {
      p_geraet_pruefsumme: pruefsumme(s), p_erneut: { abgelehnt_wegen: 'Verworfen' },
    }))).toEqual({ art: 'ok' });
    const { data } = await admin.from('schein_klaerfaelle').select('id, erledigt_wie').eq('schein_id', id);
    const wie = new Map((data as { id: string; erledigt_wie: string | null }[]).map((f) => [f.id, f.erledigt_wie]));
    expect(wie.get(mein)).toBe('erneut_gesendet');
    expect(wie.get(vomTablet)).toBeNull();
    expect(wie.get(vomKollegen)).toBeNull();
  });

  it('bleibt gleich: dieselbe Kopie noch einmal, auch ergänzt, trifft denselben Fall ohne Verdopplung', async () => {
    const id = crypto.randomUUID();
    const alle = vorgaenge(id, monteur, 1000, 'Am Handy');
    const erster = await melden(monteur, id, alle.slice(0, 1));
    expect(await melden(monteur, id, alle.slice(0, 1))).toBe(erster);
    expect(await melden(monteur, id, alle)).toBe(erster);
    const { data } = await admin.from('schein_klaerfaelle').select('vorgaenge').eq('schein_id', id);
    expect(data).toHaveLength(1);
    expect((data![0].vorgaenge as { folge: number }[]).map((v) => v.folge)).toEqual([7, 8]);
  });

  it('zwei Meldungen im selben Augenblick ergeben einen Fall', async () => {
    const id = crypto.randomUUID();
    const v = vorgaenge(id, monteur, 1000, 'Am Handy');
    const [a, b] = await Promise.all([melden(monteur, id, v), melden(monteur, id, v)]);
    expect(a).toBe(b);
  });
});

describe('K-6: Datenauskunft und Löschung einer Person', () => {
  let gemeldet: Konto;
  const id = crypto.randomUUID();

  beforeAll(async () => {
    gemeldet = await konto(BETRIEB, 'Mitarbeiter', 'skWeg');
    const { error } = await gemeldet.client.rpc('schein_klaerfall_melden', {
      p_schein: id, p_vorgaenge: [{ ...speichern(id, inhalt()), folge: 1, uid: gemeldet.uid }, { ...unterschreiben(id), folge: 2, uid: gemeldet.uid }],
      p_grund: 'Verworfen',
    });
    if (error) throw new Error(error.message);
  }, 60_000);

  it('die Auskunft des Mitarbeiters nennt den gemeldeten Fall', async () => {
    const { data, error } = await chefin.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: gemeldet.uid });
    expect(error).toBeNull();
    const faelle = (data as { daten: { scheine_nicht_angekommen: { schein: string }[] } }).daten.scheine_nicht_angekommen;
    expect(faelle.map((f) => f.schein)).toEqual([id]);
  });

  it('die Auskunft des Kunden nennt den Fall samt seiner Unterschrift', async () => {
    const { data, error } = await chefin.client.rpc('person_auskunft', { p_art: 'kunde', p_id: kunde });
    expect(error).toBeNull();
    const faelle = (data as { daten: { scheine_nicht_angekommen: { schein: string; unterschrift_kunde: { name: string } }[] } }).daten.scheine_nicht_angekommen;
    expect(faelle.find((f) => f.schein === id)?.unterschrift_kunde.name).toBe('Frau Keller');
  });

  it('die Löschung des Mitarbeiters nimmt Kennung und Name — der Fall bleibt als Beleg', async () => {
    await admin.from('users').update({ active: false }).eq('id', gemeldet.uid);
    const { data, error } = await chefin.client.rpc('person_loeschen', { p_art: 'mitarbeiter', p_id: gemeldet.uid, p_nur_pruefen: false });
    expect(error).toBeNull();
    expect((data as { sofort: Record<string, number> }).sofort.scheine_nicht_angekommen).toBe(1);
    const { data: z } = await admin.from('schein_klaerfaelle').select('gemeldet_von, gemeldet_von_name').eq('schein_id', id).single();
    expect(z).toEqual({ gemeldet_von: null, gemeldet_von_name: 'Gelöschtes Konto' });
  });

  it('beim Kunden: der Fall wird aufbewahrt wie seine Scheine', async () => {
    const { data, error } = await chefin.client.rpc('person_loeschen', { p_art: 'kunde', p_id: kunde, p_nur_pruefen: true });
    expect(error).toBeNull();
    const auf = (data as { aufbewahren: { was: string; anzahl: number }[] }).aufbewahren;
    expect(auf.find((a) => a.was.startsWith('Nicht angekommene Scheine'))?.anzahl).toBeGreaterThan(0);
  });
});
