// @vitest-environment jsdom
/**
 * DIE MONATSBUCHUNGEN DER MITARBEITERÜBERSICHT KOMMEN MIT BENANNTEN SPALTEN
 * (N-L-3, Durchsicht 23.11.2026) — Stundennachweis und Lohn-Datei bleiben
 * dabei Byte für Byte gleich.
 *
 * Gegenprobe (am Stand davor gesehen): die Abfrage fragte `*`, die erste
 * Prüfung ist dort rot. Ein Feld aus der Liste gestrichen (`comment`), und der
 * Vergleich der Dateien schlägt an.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('jspdf-autotable', async (original) => {
  const m = (await original()) as Record<string, unknown> & { default: unknown };
  const d = m.default as { default?: unknown; autoTable?: unknown } | ((...a: unknown[]) => unknown);
  const fn = typeof d === 'function' ? d : (d.default ?? d.autoTable ?? m.autoTable);
  return { ...m, default: fn };
});

import { MONAT_SPALTEN, MONAT_UNGELESEN, subscribeEntriesInRange } from '@/lib/db/pg/timeEntries';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { alsFeld } from '@/lib/db/pg/felder';
import { buildMonthCsv, buildUserCsv, buildUserProjectCsv, type UserWithEntries } from '@/features/accounting/export';
import { generateHoursPdf } from '@/features/accounting/hoursPdf';
import { calcMonthStats } from '@/lib/monatsauswertung';
import type { AppUser, Company, TimeEntry } from '@/types';

const FELDER = MONAT_SPALTEN.split(',').map(alsFeld);

const firma = { id: 'perl', name: 'Perl Installationen GmbH', addressLine: 'Musterstraße 1' } as Company;
const person = {
  uid: 'u1', companyId: 'perl', name: 'Max Huber', role: 'Monteur', weeklyTargetHours: 38.5,
  workDays: [1, 2, 3, 4, 5], vacationDaysPerYear: 25, appStartDate: '2026-01-01', active: true,
} as unknown as AppUser;

/** Jedes Feld der Buchung belegt — auch die, die niemand liest. */
const buchung = (id: string, date: string, p: Partial<TimeEntry> = {}): TimeEntry => ({
  id, companyId: 'perl', userId: 'u1', userName: 'Max Huber', date, status: 'Anwesend',
  startTime: '07:00', endTime: '17:30', breakDuration: 30, travelTime: 40, wegzeitZaehlt: true, hours: 0,
  isNightWork: false, nachtAbgewaehlt: null, isEmergency: false, customerName: 'Hausverwaltung; Nord',
  projectNumber: 'B-2026-0147', helperName: 'Ali', vehiclePlate: 'WN-123AB', comment: 'Verteiler gesetzt',
  isHelper: false, satz: 'fach', insBudget: null, isBilled: false, invoiceNumber: '', angelegtVon: 'u9',
  unterrichtMin: null, wegzeitMin: null, zeitfeldFassung: 1, updatedAt: 1,
  source: 'manual', createdAt: 1_790_000_000_000, lastEditedBy: 'Büro', lastEditedByUid: 'u9', zeitfelder: null,
  ...p,
} as TimeEntry);

const VOLL: TimeEntry[] = [
  buchung('e1', '2026-09-01'),
  buchung('e2', '2026-09-02', { isEmergency: true, startTime: '20:00', endTime: '23:30', isNightWork: true }),
  buchung('e3', '2026-09-03', { status: 'Urlaub', startTime: undefined, endTime: undefined, vacationId: 'v1', projectNumber: undefined }),
  buchung('e4', '2026-09-04', { status: 'Krank', startTime: undefined, endTime: undefined, krankmeldungId: 'k1', projectNumber: undefined }),
  buchung('e5', '2026-09-07', { satz: 'helfer', isHelper: true, startTime: undefined, endTime: undefined, hours: 6.25, comment: 'per Sprache' }),
  buchung('e6', '2026-09-08', { status: 'Berufsschule', startTime: undefined, endTime: undefined, unterrichtMin: 300, wegzeitMin: 45 }),
];
/** Dieselben Buchungen, wie sie die Monatsliste holt. */
const SCHMAL = VOLL.map((e) => Object.fromEntries(
  Object.entries(e).filter(([k]) => FELDER.includes(k)),
) as unknown as TimeEntry);

function dateien(zeiten: TimeEntry[]) {
  const stats = calcMonthStats(person, zeiten, zeiten, 2026, 8, true);
  const zeile: UserWithEntries = { user: person, monthEntries: zeiten, stats };
  return {
    lohn: buildMonthCsv([zeile], 2026, 8, true, {}, zeiten),
    person: buildUserCsv(person, zeiten, stats, 2026, 8, true),
    baustellen: buildUserProjectCsv(person, zeiten, '2026-09-01', '2026-09-30'),
    nachweis: Buffer.from(generateHoursPdf({
      company: firma, user: person, entries: zeiten, from: '2026-09-01', to: '2026-09-30',
    }).output('arraybuffer')).toString('latin1'),
  };
}

describe('N-L-3: die Monatsbuchungen mit benannten Spalten', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-07T10:00:00+02:00'));
    vi.spyOn(Math, 'random').mockReturnValue(0.42);
  });
  afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clientEinreichen(null);
  });

  it('die Live-Liste fragt genau diese Spalten, nicht die ganze Zeile', async () => {
    const gefragt: string[] = [];
    const bauer: Record<string, unknown> = {};
    for (const m of ['eq', 'gte', 'lte', 'order', 'range', 'in']) bauer[m] = () => bauer;
    bauer.then = (f: (w: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(f);
    const kanal: Record<string, unknown> = {};
    kanal.on = () => kanal;
    kanal.subscribe = () => kanal;
    clientEinreichen({
      channel: () => kanal, removeChannel: () => Promise.resolve('ok'),
      from: () => ({ select: (s: string) => { gefragt.push(s); return bauer; } }),
    } as unknown as SupabaseClient);
    const stopp = subscribeEntriesInRange('perl', '2026-09-01', '2026-09-30', () => undefined, () => undefined);
    await vi.waitFor(() => expect(gefragt.length).toBeGreaterThan(0));
    stopp();
    expect(gefragt[0]).toBe(MONAT_SPALTEN);
  });

  it('Lohn-Datei, CSV der Person, Baustellen-CSV und Stundennachweis sind Byte für Byte gleich', () => {
    expect(dateien(SCHMAL)).toEqual(dateien(VOLL));
  });

  it('Gegenprobe: ohne eines der gelesenen Felder sähe der Vergleich den Unterschied', () => {
    const ohneKommentar = SCHMAL.map((e) => ({ ...e, comment: undefined }) as TimeEntry);
    expect(dateien(ohneKommentar).nachweis).not.toBe(dateien(VOLL).nachweis);
    expect(dateien(ohneKommentar).person).not.toBe(dateien(VOLL).person);
  });

  it('jedes Feld der Buchung steht in genau einer der beiden Listen', () => {
    const typ = /export interface TimeEntry \{([\s\S]*?)\n\}/.exec(readFileSync('src/types/index.ts', 'utf8'))![1];
    const alle = [...typ.matchAll(/^ {2}([a-zA-Z]+)\??:/gm)].map((t) => t[1]);
    expect(alle.length).toBeGreaterThan(30);
    expect([...FELDER, ...MONAT_UNGELESEN].sort()).toEqual([...alle].sort());
  });

  it('kein ungelesenes Feld wird in den Dateien gelesen, die mit diesen Buchungen arbeiten', () => {
    const dateien = [
      ...readdirSync('src/features/accounting').map((d) => `src/features/accounting/${d}`),
      'src/features/time/TimeForm.tsx', 'src/features/time/einfuegen.ts', 'src/features/time/aufteilen.ts',
      'src/features/time/useZeitfelder.ts', 'src/lib/zeitfelder.ts', 'src/lib/monatsauswertung.ts', 'shared/arbeitszeit.ts',
    ];
    const funde: string[] = [];
    for (const d of dateien) {
      expect(existsSync(d), d).toBe(true);
      const text = readFileSync(d, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      for (const f of MONAT_UNGELESEN) {
        // Nur der Zugriff an einer Buchung (`e`, `entry`, `eintrag`, `x`) — `zeitfelder` heißt auch die Angabe an der Seite.
        if (new RegExp(`\\b(e|entry|eintrag|x)\\??\\.${f}\\b`).test(text)) funde.push(`${d}: ${f}`);
      }
    }
    expect(funde).toEqual([]);
  });
});
