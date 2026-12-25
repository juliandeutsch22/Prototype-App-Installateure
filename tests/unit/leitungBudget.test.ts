/**
 * DER BUDGETSTAND REISST DEN BLOCK DER LEITUNG NICHT MIT.
 *
 * Seit Runde 5 (M1) kommen die Stunden der Baustellen aus
 * `baustellen_stunden`, und die antwortet allen außer der Leitung des
 * Betriebs mit einem Fehler — auch dem Support im Einblick. Der Fehler stieg
 * bis zum Block „Baustellen und Einsätze“ auf, und die Startseite verlor
 * Baustellen, Einsätze und Wartungen. Jetzt fehlt nur der Budgetstand — und
 * mit ihm das „alle im Budget“ (`aufbau.ts`).
 *
 * Gegenprobe: ohne die Änderung scheitert `leitung` als Ganzes.
 *
 * Seit P-3 (Durchsicht 23.11.2026) rechnet `startseite_budget` in der
 * Datenbank; die Rechte sind dieselben, also gilt dasselbe.
 */
import { describe, it, expect, vi } from 'vitest';

const budget = vi.fn<(ab: number, je: number) => Promise<unknown>>();
vi.mock('@/lib/db/timeEntries', () => ({
  listOwnEntriesSince: vi.fn(), listOwnEntriesInRange: vi.fn(), listEntriesInRange: vi.fn(),
}));
vi.mock('@/lib/db/projects', () => ({
  startseiteBaustellen: vi.fn(async () => ({ aktiv: 1, ende: { anzahl: 0, zeilen: [] }, ohneLeitung: { anzahl: 0, zeilen: [] } })),
  startseiteBudget: (ab: number, je: number) => budget(ab, je),
  listProjectsByNumbers: vi.fn(async () => []),
}));
vi.mock('@/lib/db/users', () => ({ listUsers: vi.fn(async () => []), getUserByUid: vi.fn() }));

const { leitung } = await import('@/features/dashboard/start/laden');
const k = { user: { uid: 'u1', companyId: 'c1', role: 'Administrator' as const }, company: null, heute: '2026-10-10' };

describe('Startseite der Leitung: Budgetstand', () => {
  it('scheitern die Stunden, fehlt nur der Budgetstand — die Baustellen bleiben', async () => {
    budget.mockRejectedValueOnce(new Error('Die Stunden der Baustellen sieht nur die Leitung'));
    const d = await leitung(k, { einsatzplanung: false, wartung: false, budget: true });
    expect(d.baustellen?.aktiv).toBe(1);
    expect(d.budget).toBeUndefined();
  });

  it('mit den Stunden steht der Budgetstand da — wie bisher', async () => {
    budget.mockResolvedValueOnce({ ueber: 0, nah: 1, zeilen: [{ projectNumber: 'B-1', customerName: 'Huber', estimatedHours: 10, minuten: 540, pct: 90 }] });
    const d = await leitung(k, { einsatzplanung: false, wartung: false, budget: true });
    expect(budget).toHaveBeenLastCalledWith(90, 3);
    expect(d.budget).toEqual({ ueber: 0, nah: 1, zeilen: [{ projectNumber: 'B-1', titel: 'Huber', pct: 90, usedMin: 540, estimatedHours: 10 }] });
  });
});
