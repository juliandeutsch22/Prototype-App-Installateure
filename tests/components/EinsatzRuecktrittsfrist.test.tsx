import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, Material, Project } from '@/types';
import EinsatzFormular from '@/features/assignments/EinsatzFormular';
import type { Ruecktrittsfrist } from '@/lib/db/angebotLinks';

/**
 * DER FRÜHESTE ARBEITSBEGINN IM EINSATZFORMULAR (K-4 Nr. 3, Paket „Annahme
 * per Link rechtssicher“): hat ein Verbraucher über den Link angenommen,
 * ohne den Beginn vor Fristende zu verlangen, warnt das Formular vor einem
 * Tag vor dem 15. Tag nach der Annahme — die Planung kann darüber. Dazu ein
 * Widerruf, solange die Annahme steht.
 *
 * Gegenprobe (gesehen): vor dem Paket fragte das Formular nicht nach — die
 * Warnungen hier fehlten (rot). „Bleibt gleich“: ohne Frist, mit Verlangen
 * und an einem späteren Tag keine Warnung, und Speichern bleibt möglich.
 */

const PROJEKTE = [{ id: 'p1', companyId: 'perl', projectNumber: '2026-042', customerName: 'Familie Huber', status: 'Aktiv' }] as (Project & { id: string })[];
const MAX = {
  id: 'u1', companyId: 'perl', uid: 'u1', name: 'Max Mustermann', email: 'max@perl.at',
  role: 'Mitarbeiter', active: true, weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5],
} as AppUser;

let fristen: Ruecktrittsfrist[] = [];
const frage = vi.fn<(b: string) => Promise<Ruecktrittsfrist[]>>(async () => fristen);

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'pl', companyId: 'perl', name: 'Planer', role: 'Projektleiter' },
    company: { id: 'perl', name: 'Perl Installationen' },
    einblick: null,
  }),
}));
vi.mock('@/lib/db/angebotLinks', () => ({ baustelleRuecktrittsfrist: (b: string) => frage(b) }));
vi.mock('@/lib/db/projects', () => ({
  listActiveProjects: vi.fn(async () => PROJEKTE),
  listProjectsByNumbers: vi.fn(async () => PROJEKTE),
  listRecentProjects: vi.fn(async () => []),
}));
vi.mock('@/lib/db/materials', () => ({
  subscribeMaterials: (_c: string, cb: (r: (Material & { id: string })[]) => void) => { cb([]); return () => undefined; },
  sucheKatalog: async () => [],
  katalogNachIds: async () => [],
  lagerFrei: async () => new Map(),
  LOW_STOCK_THRESHOLD: 3,
}));
vi.mock('@/lib/db/materialdeckung', () => ({ materialdeckung: async () => { throw new Error('nicht geladen'); } }));
vi.mock('@/lib/db/materialOrders', () => ({ createMaterialOrder: vi.fn(async () => undefined) }));
vi.mock('@/lib/db/assignments', () => ({ saveAssignments: vi.fn(async () => undefined), einsatzFolgetage: vi.fn(async () => []) }));
vi.mock('@/lib/db/einsatzMaterial', () => ({ saveEinsatzMaterial: vi.fn(async () => undefined) }));

function zeige(tag: string) {
  return render(
    <ToastProvider>
      <EinsatzFormular
        date={tag}
        projectNumber="2026-042"
        onProjectNumber={() => undefined}
        users={[MAX]}
        staff={[MAX]}
        projects={PROJEKTE}
        onProjekt={() => undefined}
        tagesEinsaetze={[]}
        urlaube={[]}
        betriebsurlaube={[]}
        termineDesTages={[]}
        tagesListen={[]}
        karten={{ titel: 'Einsatz planen' }}
      />
    </ToastProvider>,
  );
}

const FRIST: Ruecktrittsfrist = {
  angebot: 'AN-2026-0042', angenommenAm: '2026-11-06T13:05:00Z', fristEnde: '2026-11-20', fruehesterBeginn: '2026-11-21', verlangt: false,
};

beforeEach(() => {
  fristen = [];
  frage.mockClear();
});

describe('Einsatzformular: früheste Arbeit nach der Rücktrittsfrist (K-4)', () => {
  it('vor dem 15. Tag: Warnung mit Datum — Einplanen geht trotzdem', async () => {
    fristen = [FRIST];
    zeige('2026-11-12');
    expect(await screen.findByText('Frühester Arbeitsbeginn: 21.11.2026.')).toBeInTheDocument();
    expect(screen.getByText(/Tritt er bis 20\.11\.2026 zurück, zahlt er für schon erbrachte Arbeit nichts\. Einplanen geht trotzdem\./))
      .toBeInTheDocument();
    expect(frage).toHaveBeenCalledWith('2026-042');
    expect(screen.getByRole('button', { name: /speichern/i })).toBeInTheDocument();
  });

  it('ein Widerruf, dessen Annahme noch steht, steht als Alarm', async () => {
    fristen = [{ ...FRIST, widerrufenAm: '2026-11-08T09:30:00Z' }];
    zeige('2026-11-25');
    expect(await screen.findByText(/Angebot AN-2026-0042 wurde am 08\.11\.2026 über den Annahme-Link widerrufen/)).toBeInTheDocument();
  });

  it('bleibt gleich: am Tag danach, mit Verlangen oder ohne Frist keine Warnung', async () => {
    fristen = [FRIST];
    const a = zeige('2026-11-21');
    await waitFor(() => expect(frage).toHaveBeenCalled());
    expect(screen.queryByText(/Frühester Arbeitsbeginn/)).toBeNull();
    a.unmount();
    fristen = [{ ...FRIST, verlangt: true }];
    const b = zeige('2026-11-12');
    await waitFor(() => expect(frage).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Frühester Arbeitsbeginn/)).toBeNull();
    b.unmount();
    fristen = [];
    zeige('2026-11-12');
    await waitFor(() => expect(frage).toHaveBeenCalledTimes(3));
    expect(screen.queryByText(/Frühester Arbeitsbeginn/)).toBeNull();
  });
});
