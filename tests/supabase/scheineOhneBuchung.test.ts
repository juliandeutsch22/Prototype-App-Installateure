/**
 * „STUNDEN OHNE BUCHUNG“ ÜBER ALLE SCHEINE (P-9, Durchsicht 23.11.2026) —
 * `scheine_ohne_buchung` aus
 * `supabase/migrations/20261226010000_scheine_ohne_buchung.sql`.
 *
 * Gegenprobe: ohne die Migration gibt es die Funktion nicht, und jede Prüfung
 * hier ist rot. Bis dahin prüfte die App die geladenen fünfzig Scheine, auf
 * Knopfdruck höchstens 150 — „der 151. von hinten“ zeigt, was sie übersah.
 *
 * BLEIBT GLEICH: das Ergebnis. Dieselben Fälle (`tests/faelle/ohneBuchung.ts`)
 * laufen durch die alte Rechnung und durch die Datenbank.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { admin, betriebAnlegen, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { listWorkSheetsInRange, scheineOhneBuchung as ausDerDatenbank } from '@/lib/db/workSheets';
import { OFFEN_AB_TAGEN } from '@/features/worksheets/fehlendeZeitbuchung';
import { FAELLE, HEUTE, eintrag, ohneBuchungAntwort, schein, scheineOhneBuchung, zeit, type Buchung } from '../faelle/ohneBuchung';
import type { WorkSheet } from '@/types';

const B = 'ohne-buchung-a';
const FREMD = 'ohne-buchung-b';
let buch: Konto;
let chef: Konto;
let administrator: Konto;
let leitung: Konto;
let verwaltung: Konto;
let monteur: Konto;
let fremdBuch: Konto;
let plattform: Konto;

async function pflicht(p: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await p;
  if (error) throw new Error(error.message);
}
async function inStuecken(tabelle: string, zeilen: Record<string, unknown>[]) {
  for (let i = 0; i < zeilen.length; i += 500) await pflicht(admin.from(tabelle).insert(zeilen.slice(i, i + 500)));
}

/** Legt Scheine samt Zeilen und die Buchungen an; zurück kommt, welche Kennung zu welchem Namen gehört. */
async function anlegen(scheine: (WorkSheet & { id: string })[], buchungen: Buchung[], betrieb = B): Promise<Map<string, string>> {
  const id = new Map(scheine.map((s) => [s.id, crypto.randomUUID()] as const));
  // Die Positionen eines Scheins sind nach der Unterschrift eingefroren: erst Entwurf, dann der Zustand.
  await inStuecken('work_sheets', scheine.map((s) => ({
    id: id.get(s.id), company_id: betrieb, project_number: s.projectNumber, customer_name: s.customerName, datum: s.datum,
    status: 'Entwurf', abrechnung: s.abrechnung, erstellt_von_uid: monteur.uid, erstellt_von_name: 'Max',
  })));
  await inStuecken('work_sheet_hours', scheine.flatMap((s) => s.zeiten.map((z, position) => ({
    company_id: betrieb, work_sheet_id: id.get(s.id), position, datum: s.datum, mitarbeiter: z.mitarbeiter,
    von: z.von, bis: z.bis, pause_min: 0, minuten: z.minuten,
  }))));
  for (const status of new Set(scheine.map((s) => s.status))) {
    if (status === 'Entwurf') continue;
    const dieser = scheine.filter((s) => s.status === status).map((s) => id.get(s.id)!);
    for (let i = 0; i < dieser.length; i += 100) {
      // Storniert wird nur ein unterschriebener Schein.
      if (status === 'Storniert') await pflicht(admin.from('work_sheets').update({ status: 'Unterschrieben' }).in('id', dieser.slice(i, i + 100)));
      await pflicht(admin.from('work_sheets').update({ status }).in('id', dieser.slice(i, i + 100)));
    }
  }
  await inStuecken('time_entries', buchungen.map((b) => ({
    id: crypto.randomUUID(), company_id: betrieb, user_id: betrieb === B ? monteur.uid : fremdBuch.uid, user_name: b.userName,
    date: b.date, status: b.status, start_time: '07:00', end_time: '15:00', break_duration: 0, project_number: b.projectNumber ?? null,
  })));
  return id;
}

async function aufraeumen() {
  for (const b of [B, FREMD]) {
    await pflicht(admin.from('time_entries').delete().eq('company_id', b));
    await pflicht(admin.from('work_sheets').delete().eq('company_id', b));
  }
}

const frage = (k: Konto, p: { p_heute?: string | null; p_ab?: number; p_anzahl?: number } = {}) =>
  k.client.rpc('scheine_ohne_buchung', { p_heute: HEUTE, p_ab: 0, p_anzahl: 20, ...p });

beforeAll(async () => {
  await betriebAnlegen(B);
  await betriebAnlegen(FREMD);
  buch = await konto(B, 'Buchhaltung', 'ob-buch');
  chef = await konto(B, 'Geschäftsführung', 'ob-chef');
  administrator = await konto(B, 'Administrator', 'ob-admin');
  leitung = await konto(B, 'Projektleiter', 'ob-pl');
  verwaltung = await konto(B, 'Verwaltung', 'ob-verw');
  monteur = await konto(B, 'Mitarbeiter', 'ob-mon');
  fremdBuch = await konto(FREMD, 'Buchhaltung', 'ob-fremd');
  plattform = await plattformkonto('ob-plattform');
}, 240_000);

beforeEach(async () => {
  await aufraeumen();
  clientEinreichen(buch.client);
}, 60_000);
afterAll(async () => {
  clientEinreichen(null);
  await aufraeumen();
}, 60_000);

describe('dieselben Regeln wie die alte Rechnung im Browser', () => {
  it.each(FAELLE.map((f) => [f.was, f] as const))('%s', async (_, f) => {
    const id = await anlegen(f.scheine, f.buchungen);
    const antwort = await ausDerDatenbank(HEUTE, 0, 20);
    expect(antwort.seite.map((s) => s.zeilen)).toEqual(f.erwartet.map(([, zeilen]) => zeilen));
    expect(antwort.seite.map((s) => s.id)).toEqual(f.erwartet.map(([s]) => id.get(s)));
    expect(antwort).toMatchObject({ anzahl: f.erwartet.length, minuten: f.minuten, zuJung: f.zuJung ?? 0 });
    // Und Kopf, Alter und Reihenfolge wie die alte Rechnung.
    const alt = ohneBuchungAntwort(f.scheine, f.buchungen, HEUTE);
    expect(antwort).toEqual({ ...alt, seite: alt.seite.map((s) => ({ ...s, id: id.get(s.id) })) });
  }, 60_000);

  it('alle Fälle auf einmal: ein großer, gemischter Bestand ergibt dasselbe', async () => {
    // Jeder Fall an eigenen Tagen und mit eigenen Namen, damit sie einander nicht buchen.
    const um = (tag: string, i: number) => {
      const d = new Date(`${tag}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 40 * i);
      return d.toISOString().slice(0, 10);
    };
    const scheine = FAELLE.flatMap((f, i) => f.scheine.map((s) => schein(`${i}-${s.id}`, um(s.datum, i), { ...s, id: `${i}-${s.id}`, datum: um(s.datum, i) })));
    const buchungen = FAELLE.flatMap((f, i) => f.buchungen.map((b) => ({ ...b, date: um(b.date, i) })));
    const id = await anlegen(scheine, buchungen);
    const alt = ohneBuchungAntwort(scheine, buchungen, HEUTE, 0, 500);
    const neu = await ausDerDatenbank(HEUTE, 0, 500);
    const sortiert = (l: typeof alt.seite) => [...l].sort((a, b) => a.datum.localeCompare(b.datum) || a.id.localeCompare(b.id));
    expect(alt.anzahl).toBeGreaterThan(12);
    expect({ ...neu, seite: sortiert(neu.seite) })
      .toEqual({ ...alt, seite: sortiert(alt.seite.map((s) => ({ ...s, id: id.get(s.id)! }))) });
  }, 60_000);

  it('die Grenze der Tage steht in App und Datenbank gleich', async () => {
    const tag = (n: number) => new Date(Date.parse(`${HEUTE}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
    const id = await anlegen([schein('drin', tag(OFFEN_AB_TAGEN)), schein('jung', tag(OFFEN_AB_TAGEN - 1))], []);
    const antwort = await ausDerDatenbank(HEUTE, 0, 20);
    expect(antwort.seite.map((s) => s.id)).toEqual([id.get('drin')]);
    expect(antwort.zuJung).toBe(1);
  });
});

describe('über alle Scheine', () => {
  /** 160 gebuchte Scheine der letzten Monate, davor der eine, den niemand gebucht hat. */
  const viele = () => {
    const tag = (n: number) => new Date(Date.parse('2026-09-05T12:00:00Z') - n * 86_400_000).toISOString().slice(0, 10);
    const gebucht = Array.from({ length: 160 }, (_, i) => schein(`g${i}`, tag(i)));
    return {
      scheine: [schein('alt', tag(200), { zeiten: [zeit('Franz Huber', 240)] }), ...gebucht],
      buchungen: gebucht.map((s) => eintrag(s.datum, 'Max Perl')),
    };
  };

  it('findet den Schein jenseits des 150. — der alte Weg sah ihn nicht', async () => {
    const { scheine, buchungen } = viele();
    const id = await anlegen(scheine, buchungen);
    // GEGENPROBE, DER ALTE WEG: höchstens 150 Scheine eines Jahres, neueste zuerst, mit derselben Rechnung.
    const geholt = await listWorkSheetsInRange(B, '2025-09-08', HEUTE, 150);
    expect(geholt).toHaveLength(150);
    expect(scheineOhneBuchung(geholt, buchungen, HEUTE)).toEqual([]);

    const antwort = await ausDerDatenbank(HEUTE, 0, 20);
    expect(antwort).toMatchObject({ anzahl: 1, minuten: 240 });
    expect(antwort.seite[0]).toMatchObject({ id: id.get('alt'), zeilen: [{ name: 'Franz Huber', minuten: 240, art: 'keine' }] });
  }, 60_000);

  it('blättert ohne Lücke und ohne Doppel; Zahl und Minuten gelten immer für alle', async () => {
    // Je drei Scheine am selben Tag: ohne festen zweiten Schlüssel wanderten sie zwischen den Seiten.
    const scheine = Array.from({ length: 45 }, (_, i) => schein(`s${i}`, `2026-08-${String(1 + Math.floor(i / 3)).padStart(2, '0')}`));
    const id = await anlegen(scheine, []);
    const seiten = [];
    for (const ab of [0, 20, 40, 60]) seiten.push(await ausDerDatenbank(HEUTE, ab, 20));
    expect(seiten.map((s) => s.seite.length)).toEqual([20, 20, 5, 0]);
    for (const s of seiten) expect(s).toMatchObject({ anzahl: 45, minuten: 45 * 180 });
    const alle = seiten.flatMap((s) => s.seite);
    expect(new Set(alle.map((s) => s.id))).toEqual(new Set(id.values()));
    expect(alle.map((s) => s.datum)).toEqual([...alle.map((s) => s.datum)].sort());
  }, 60_000);

  it('mit 0 kommen nur die Zahlen — für die Startseite', async () => {
    await anlegen([schein('s1', '2026-09-01')], []);
    expect(await ausDerDatenbank(HEUTE, 0, 0)).toEqual({ anzahl: 1, minuten: 180, zuJung: 0, seite: [] });
  });

  it('gibt je Antwort höchstens 500 Scheine, auch wenn mehr verlangt wird', async () => {
    await anlegen(Array.from({ length: 510 }, (_, i) => schein(`s${i}`, '2026-08-01')), []);
    const antwort = await ausDerDatenbank(HEUTE, 0, 100_000);
    expect(antwort.anzahl).toBe(510);
    expect(antwort.seite).toHaveLength(500);
  }, 60_000);
});

describe('wer fragen darf', () => {
  it('Buchhaltung, Geschäftsführung und Administration bekommen dasselbe', async () => {
    await anlegen([schein('s1', '2026-09-01')], []);
    for (const k of [buch, chef, administrator]) {
      const { data, error } = await frage(k);
      expect(error).toBeNull();
      expect((data as { anzahl: number }).anzahl).toBe(1);
    }
  });

  it('Monteur, Projektleitung und Verwaltung bekommen einen Fehler, keine leere Liste', async () => {
    for (const k of [monteur, leitung, verwaltung]) expect((await frage(k)).error?.code).toBe('42501');
  });

  it('ein fremder Betrieb sieht nichts, und seine Buchungen zählen nicht', async () => {
    await anlegen([schein('s1', '2026-09-01')], []);
    // Derselbe Name, derselbe Tag, dieselbe Nummer — im anderen Betrieb gebucht.
    await anlegen([], [eintrag('2026-09-01', 'Max Perl')], FREMD);
    expect((await frage(buch)).data).toMatchObject({ anzahl: 1, minuten: 180 });
    expect((await frage(fremdBuch)).data).toMatchObject({ anzahl: 0, minuten: 0, zu_jung: 0, seite: [] });
  });

  it('der Support bekommt nichts, auch wenn er mitarbeiten darf: Zeitbuchungen sind ihm verschlossen', async () => {
    const { data, error } = await administrator.client.from('support_freigaben').insert({
      company_id: B, gewaehrt_von: administrator.uid, grund: 'Prüfung', stufe: 'mitarbeiten',
      gilt_bis: new Date(Date.now() + 3600_000).toISOString(),
    }).select('id').single();
    if (error) throw new Error(error.message);
    const id = (data as { id: string }).id;
    try {
      await einblickBeginnen(plattform, B, id);
      expect((await frage(plattform)).error?.code).toBe('42501');
    } finally {
      // Sonst stünde die offene Freigabe in der nächsten Prüfdatei.
      await admin.from('support_freigaben').update({ widerrufen_am: new Date().toISOString() }).eq('id', id);
    }
  });

  it('ohne den heutigen Tag gibt es keine Antwort', async () => {
    expect((await frage(buch, { p_heute: null })).error?.code).toBe('22023');
  });
});
