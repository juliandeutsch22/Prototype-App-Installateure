/**
 * BAUSTELLEN IN GROSSEN BETRIEBEN (Durchsicht 23.11.2026, P-3, L-6, E-F18) —
 * `baustellen_auswahl`, `baustellen_ohne_einsatz_zeitraum`,
 * `startseite_baustellen` und `startseite_budget` aus
 * `supabase/migrations/20270301010000_baustellen_fuer_grosse_betriebe.sql`,
 * und die Auswahl der Nachkalkulation (G-15) über `baustellen_liste`.
 *
 * Gegenprobe steht im Lauf selbst: der alte Weg (die laufenden Baustellen als
 * Liste, höchstens 500) wird mitgefragt und liefert 500 von 520.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, buchung, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import * as baustellen from '@/lib/db/pg/projects';
import { ohneEinsatzAntwort } from '../faelle/baustellenStand';
import type { Project } from '@/types';

const B = 'gross-p29';
const FREMD = 'gross-p29b';
const AKTIVE = 520;
const nr = (i: number) => `G-${String(i).padStart(3, '0')}`;
const tagVor = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
/** Die geprüfte Woche liegt in sechzig Tagen — fern von allem, was „zuletzt“ heißt. */
const HEUTE = tagVor(-60);
const WOCHE = { von: HEUTE, bis: tagVor(-66) };
const IN_DER_WOCHE = tagVor(-62);
const NACH_DER_WOCHE = tagVor(-67);

let chef: Konto;
let monteur: Konto;
let kollege: Konto;
let fremd: Konto;
let support: Konto;

async function anlegen(tabelle: string, zeilen: Record<string, unknown>[]) {
  // Fehlende Angaben nehmen den Vorgabewert der Spalte, nicht NULL.
  const { error } = await admin.from(tabelle).insert(zeilen, { defaultToNull: false });
  if (error) throw new Error(`${tabelle}: ${error.message}`);
}

beforeAll(async () => {
  await betriebAnlegen(B);
  await betriebAnlegen(FREMD);
  chef = await konto(B, 'Geschäftsführung', 'p29-chef');
  monteur = await konto(B, 'Mitarbeiter', 'p29-mon');
  kollege = await konto(B, 'Mitarbeiter', 'p29-kol');
  fremd = await konto(FREMD, 'Geschäftsführung', 'p29-fremd');
  await anlegen('projects', [
    ...Array.from({ length: AKTIVE }, (_, i) => ({
      company_id: B, project_number: nr(i), customer_name: `Kunde ${String(i).padStart(3, '0')}`, status: 'Aktiv',
      // Die jüngsten haben die höchste Nummer; ohne Leitung und mit altem Ende je ein paar.
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 36e5).toISOString(),
      project_managers: i < 7 ? [] : [chef.uid],
      end_date: i >= 100 && i < 111 ? tagVor(-59 + (i - 100)) : null,
      assigned_employees: i === 3 || i === 400 ? [monteur.uid] : [],
      estimated_hours: i === 200 ? 10 : i === 201 ? 10 : null,
    })),
    { company_id: B, project_number: 'P-1', customer_name: 'Pausiert über Budget', status: 'Pausiert', estimated_hours: 10, created_at: new Date(Date.UTC(2025, 0, 1)).toISOString() },
    { company_id: B, project_number: 'A-1', customer_name: 'Abgeschlossen', status: 'Abgeschlossen', estimated_hours: 1 },
    { company_id: FREMD, project_number: 'F-1', customer_name: 'Fremder Kunde', status: 'Aktiv' },
  ]);
  await anlegen('assignments', [
    { company_id: B, date: IN_DER_WOCHE, project_number: nr(0), user_id: monteur.uid, user_name: 'Max' },
    { company_id: B, date: NACH_DER_WOCHE, project_number: nr(1), user_id: monteur.uid, user_name: 'Max' },
    // Zuletzt eingeteilt war der Monteur auf 50.
    { company_id: B, date: tagVor(3), project_number: nr(50), user_id: monteur.uid, user_name: 'Max' },
  ]);
  await anlegen('time_entries', [
    // Zuletzt gebucht hat er auf 60, vor langer Zeit auf 70; der Kollege auf 80.
    buchung(monteur, tagVor(2), { project_number: nr(60) }),
    buchung(monteur, tagVor(200), { project_number: nr(70) }),
    buchung(kollege, tagVor(1), { project_number: nr(80) }),
    // Budget: 200 über, 201 nahe, die pausierte über.
    ...[10, 11].map((d) => buchung(kollege, `2026-06-${d}`, { project_number: nr(200) })),
    ...[12].map((d) => buchung(kollege, `2026-06-${d}`, { project_number: nr(201), start_time: '07:00', end_time: '16:30', break_duration: 0 })),
    ...[15, 16].map((d) => buchung(kollege, `2026-06-${d}`, { project_number: 'P-1' })),
  ]);
  support = await plattformkonto('p29-platt');
  const { data: f, error } = await chef.client.from('support_freigaben').insert({
    company_id: B, gewaehrt_von: chef.uid, grund: 'Planung prüfen', gilt_bis: new Date(Date.now() + 36e5).toISOString(),
  }).select('id').single();
  if (error) throw error;
  await einblickBeginnen(support, B, (f as { id: string }).id);
}, 180_000);

afterAll(async () => {
  for (const t of ['time_entries', 'assignments', 'projects']) await admin.from(t).delete().in('company_id', [B, FREMD]);
  for (const t of ['support_zugriffe', 'support_freigaben']) await admin.from(t).delete().eq('company_id', B);
}, 120_000);

const alle = async (): Promise<Project[]> => {
  const raus: Project[] = [];
  for (let ab = 0; ; ab += 500) {
    const { data, error } = await admin.from('projects').select('*').eq('company_id', B).order('project_number').range(ab, ab + 499);
    if (error) throw error;
    raus.push(...(data as Record<string, unknown>[]).map((z) => ({
      id: z.id, projectNumber: z.project_number, customerName: z.customer_name, status: z.status, endDate: z.end_date, projectManagers: z.project_managers,
    }) as Project));
    if (data.length < 500) return raus;
  }
};

describe('„Noch einzuplanen“ über alle aktiven (P-3)', () => {
  it('520 aktive, zwei davon verplant: die Zahl stimmt, geholt werden 20; der alte Weg hörte bei 500 auf', async () => {
    clientEinreichen(chef.client);
    const d = await baustellen.baustellenOhneEinsatzImZeitraum(WOCHE.von, WOCHE.bis, '', 20);
    expect(d.gesamt).toBe(AKTIVE - 1);
    expect(d.zeilen).toHaveLength(20);
    // GEGENPROBE: die Abfrage, wie sie bis Paket 29 dastand.
    const alt = await chef.client.from('projects').select('*').in('status', ['Aktiv', 'Pausiert']).limit(500);
    expect(alt.data).toHaveLength(500);
  });

  it('dieselbe Regel wie in der Ansicht: Kunde aufsteigend, der Rand der Woche, die Suche', async () => {
    clientEinreichen(chef.client);
    const einsaetze = [{ projectNumber: nr(0), date: IN_DER_WOCHE }, { projectNumber: nr(1), date: NACH_DER_WOCHE }];
    const bestand = await alle();
    for (const [suche, anzahl] of [['', 40], ['518', 20], ['kunde 51', 20], ['G-519', 20], ['gibt es nicht', 20]] as const) {
      const d = await baustellen.baustellenOhneEinsatzImZeitraum(WOCHE.von, WOCHE.bis, suche, anzahl);
      const soll = ohneEinsatzAntwort(bestand, einsaetze, WOCHE.von, WOCHE.bis, suche, anzahl);
      expect({ gesamt: d.gesamt, treffer: d.treffer, nummern: d.zeilen.map((z) => z.projectNumber) })
        .toEqual({ gesamt: soll.gesamt, treffer: soll.treffer, nummern: soll.zeilen.map((z) => z.projectNumber) });
    }
    // Die 519. von 520 ist gefunden, die pausierte ist kein Versäumnis.
    expect((await baustellen.baustellenOhneEinsatzImZeitraum(WOCHE.von, WOCHE.bis, 'G-518', 20)).zeilen.map((z) => z.projectNumber)).toEqual([nr(518)]);
    expect((await baustellen.baustellenOhneEinsatzImZeitraum(WOCHE.von, WOCHE.bis, 'pausiert', 20)).treffer).toBe(0);
  });
});

describe('die Startseite zählt über alle (P-3)', () => {
  it('dieselben Zahlen wie die Seite, auf die sie führt', async () => {
    clientEinreichen(chef.client);
    const start = await baustellen.startseiteBaustellen(HEUTE, 3);
    const ziel = (filter: string) => baustellen.baustellenListe({ heute: HEUTE, status: 'offen', filter, anzahl: { Aktiv: 0 } });
    expect(start.aktiv).toBe(AKTIVE);
    expect((await ziel('aktiv')).aktiv).toBe(start.aktiv);
    expect(start.ende.anzahl).toBe(11);
    expect((await ziel('ende-ueberschritten')).gruppen[0].anzahl).toBe(start.ende.anzahl);
    expect(start.ohneLeitung.anzahl).toBe(7);
    expect((await ziel('ohne-leitung')).gruppen[0].anzahl).toBe(start.ohneLeitung.anzahl);
    // Gezeigt werden die ersten drei: das früheste Ende, die kleinste Nummer.
    expect(start.ende.zeilen.map((p) => p.endDate)).toEqual([tagVor(-49), tagVor(-50), tagVor(-51)]);
    expect(start.ohneLeitung.zeilen.map((p) => p.projectNumber)).toEqual([nr(0), nr(1), nr(2)]);
  });

  it('„am Budgetlimit“ zählt aktive und pausierte (E-F18) — die Baustellenliste weiter nur aktive', async () => {
    clientEinreichen(chef.client);
    const b = await baustellen.startseiteBudget(90, 3);
    expect({ ueber: b.ueber, nah: b.nah }).toEqual({ ueber: 2, nah: 1 });
    expect(b.zeilen.map((z) => z.projectNumber).sort()).toEqual([nr(200), nr(201), 'P-1']);
    expect(await baustellen.baustellenBudgetLage(90)).toMatchObject({ ueber: 1, nah: 1 });
  });

  it('die Stunden sieht nur die Leitung', async () => {
    const { error } = await monteur.client.rpc('startseite_budget', { p_ab: 90, p_je: 3 });
    expect(error?.code).toBe('42501');
  });
});

describe('die Auswahl im Formular (L-6)', () => {
  const nummern = async (k: Konto, max?: number, fuer?: string) => {
    clientEinreichen(k.client);
    return (await baustellen.listActiveProjects(k.betrieb, max, fuer)).map((p) => p.projectNumber);
  };

  it('fünfzig: die zugeteilten zuerst, dann die zuletzt gebuchten und eingeteilten, dann die jüngsten', async () => {
    const n = await nummern(monteur);
    expect(n).toHaveLength(50);
    expect(n.slice(0, 2).sort()).toEqual([nr(3), nr(400)]);
    // Einsätze in der Zukunft zählen mit (0 und 1), dann 60 (vor zwei Tagen) und 50 (vor drei).
    expect(n.slice(2, 6)).toEqual([nr(1), nr(0), nr(60), nr(50)]);
    expect(n.slice(6, 9)).toEqual([nr(519), nr(518), nr(517)]);
    // Älter als neunzig Tage hilft nicht.
    expect(n).not.toContain(nr(70));
  });

  it('das Büro bekommt die der Person, für die es bucht; ein Kollege sieht an der Reihenfolge nicht, wo jemand gebucht hat', async () => {
    expect((await nummern(chef, 50, kollege.uid))).toContain(nr(80));
    expect((await nummern(monteur, 50, kollege.uid))).not.toContain(nr(80));
  });

  it('gleich geblieben: laufend heißt aktiv und pausiert, nie abgeschlossen, nie fremd — die Grenze gilt', async () => {
    const n = await nummern(chef, 500);
    expect(n).toHaveLength(500);
    expect(n).not.toContain('A-1');
    expect(n).not.toContain('F-1');
    expect(await nummern(fremd)).toEqual(['F-1']);
    expect(await nummern(chef, 1)).toHaveLength(1);
    clientEinreichen(chef.client);
    // Die Suche findet, was im Feld nicht steht.
    expect((await baustellen.searchProjects(B, 'P-1')).map((p) => p.projectNumber)).toContain('P-1');
  });
});

describe('die Nachkalkulation erreicht jede Baustelle (G-15)', () => {
  it('zählt alle und findet die älteste; die 300 jüngsten kannten sie nicht', async () => {
    clientEinreichen(chef.client);
    const l = await baustellen.baustellenListe({ heute: HEUTE, status: 'alle', begriff: '', anzahl: { Aktiv: 25, Pausiert: 25, Abgeschlossen: 25, 'Ohne Status': 0 } });
    expect(l.gruppen.map((g) => [g.status, g.anzahl, g.zeilen.length])).toEqual([['Aktiv', AKTIVE, 25], ['Pausiert', 1, 1], ['Abgeschlossen', 1, 1]]);
    const s = await baustellen.baustellenListe({ heute: HEUTE, status: 'alle', begriff: nr(0), anzahl: { Aktiv: 25 } });
    expect(s.gruppen.flatMap((g) => g.zeilen).map((p) => p.projectNumber)).toEqual([nr(0)]);
    // GEGENPROBE: der alte Weg.
    expect((await baustellen.listRecentProjects(B, 300)).map((p) => p.projectNumber)).not.toContain(nr(0));
  });
});

/*
  DER SUPPORT-EINBLICK (nur lesen) sieht Auswahl, Planung und Startseite des
  Betriebs, den er ansieht, wie dessen Leitung — außer den Stunden, die ihm
  schon vorher verschlossen waren.
*/
describe('im Support-Einblick', () => {
  it('Auswahl, Planung und Startseite wie im Betrieb', async () => {
    const lies = async (k: Konto) => {
      clientEinreichen(k.client);
      const start = await baustellen.startseiteBaustellen(HEUTE, 3);
      const plan = await baustellen.baustellenOhneEinsatzImZeitraum(WOCHE.von, WOCHE.bis, '', 20);
      return {
        aktiv: start.aktiv, ende: start.ende.anzahl, ohne: start.ohneLeitung.anzahl,
        plan: [plan.gesamt, ...plan.zeilen.map((z) => z.projectNumber)],
      };
    };
    const imBetrieb = await lies(chef);
    expect(await lies(support)).toEqual(imBetrieb);
    const auswahl = await nummernDes(support);
    expect(auswahl).toHaveLength(50);
    // Dem Support ist nichts zugeteilt: die jüngsten.
    expect(auswahl.slice(0, 2)).toEqual([nr(519), nr(518)]);
  });

  /*
    Paket 29, K7. Mit „mitarbeiten“ gilt der Support als Leitung — ohne die
    Bedingung stünde die zuletzt gebuchte Baustelle einer Person vorne, obwohl
    ihm die Stunden verschlossen sind. Gegenprobe (gesehen): am Stand davor
    enthält die Liste für den Kollegen dessen Baustelle 80.
  */
  it('mit „mitarbeiten“ verrät die Reihenfolge nicht, wo jemand gebucht hat', async () => {
    const helfer = await plattformkonto('p29-mit');
    const { data: f, error } = await chef.client.from('support_freigaben').insert({
      company_id: B, gewaehrt_von: chef.uid, grund: 'Planung richten', stufe: 'mitarbeiten', gilt_bis: new Date(Date.now() + 36e5).toISOString(),
    }).select('id').single();
    if (error) throw error;
    await einblickBeginnen(helfer, B, (f as { id: string }).id);
    clientEinreichen(helfer.client);
    const fuer = async (k: Konto) => (await baustellen.listActiveProjects(B, 50, k.uid)).map((p) => p.projectNumber);
    expect(await fuer(kollege)).not.toContain(nr(80));
    // Gleich geblieben: Zuteilung und Einsätze sieht er, sie ordnen weiter; ebenso die Leitung mit den Stunden.
    expect((await fuer(monteur)).slice(0, 2).sort()).toEqual([nr(3), nr(400)]);
    clientEinreichen(chef.client);
    expect(await fuer(kollege)).toContain(nr(80));
  });

  it('gleich geblieben: ohne begonnenen Einblick nichts, und die Stunden bleiben verschlossen', async () => {
    const ohne = await plattformkonto('p29-ohne');
    clientEinreichen(ohne.client);
    expect(await baustellen.listActiveProjects(B)).toEqual([]);
    expect((await ohne.client.rpc('startseite_baustellen', { p_heute: HEUTE, p_je: 3 })).error?.code).toBe('42501');
    expect((await ohne.client.rpc('baustellen_ohne_einsatz_zeitraum', { p_von: WOCHE.von, p_bis: WOCHE.bis })).error?.code).toBe('42501');
    expect((await support.client.rpc('startseite_budget', { p_ab: 90, p_je: 3 })).error?.code).toBe('42501');
  });
});

async function nummernDes(k: Konto): Promise<string[]> {
  clientEinreichen(k.client);
  return (await baustellen.listActiveProjects(B)).map((p) => p.projectNumber);
}
