import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Material, MaterialOrder } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { MaterialZeile } from '@/features/worksheets/materialZeilen';

/**
 * „FÜR DIESE BAUSTELLE ABGEHOLT“ AM SCHEIN (C2, E89).
 *
 * Die Vorausfüllung bleibt abgeschafft — der Kunde unterschreibt, was verbaut
 * wurde. Die eigenen Abholungen stehen nur als Vorschlag da; erst ein Tipp
 * übernimmt eine Zeile.
 */

const artikel = (p: Partial<Material> & { id: string }): WithId<Material> =>
  ({ companyId: 'perl', name: 'Eckventil', stock: 5, unit: 'Stk', ...p }) as WithId<Material>;
const ROHR = artikel({ id: 'm1', name: 'Kupferrohr 15mm', unit: 'm' });
const FERN = artikel({ id: 'm7', name: 'Pressfitting 22', unit: 'Stk' });

const abgeholt = (p: Partial<MaterialOrder>) =>
  ({ id: `o-${Math.random()}`, companyId: 'perl', materialId: 'm1', materialName: 'Kupferrohr 15mm', quantity: 6,
    status: 'Erledigt', transactionType: 'order', userId: 'u1', projectNumber: '2026-042',
    erledigtAm: new Date(2026, 10, 12, 9).getTime(), ...p }) as WithId<MaterialOrder>;

let antwort: WithId<MaterialOrder>[] = [];
let fehler = false;
const eigeneAbgeholt = vi.fn(async (...a: unknown[]) => {
  void a;
  if (fehler) throw new Error('Failed to fetch');
  return antwort;
});
vi.mock('@/lib/db/materialOrders', () => ({ eigeneAbgeholt: (...a: unknown[]) => eigeneAbgeholt(...a) }));
vi.mock('@/lib/db/materials', () => ({
  sucheKatalog: async () => [],
  katalogNachIds: async (_c: string, ids: readonly string[]) => [FERN].filter((m) => ids.includes(m.id)),
}));

/** V5: die Rüstlisten des Scheintags — ohne Vorgabe keine. */
let ruestlisten: unknown[] = [];
const tagLaden = vi.fn(async (...a: unknown[]) => { void a; return ruestlisten; });
vi.mock('@/lib/db/einsatzMaterial', () => ({ listEinsatzMaterialForDate: (...a: unknown[]) => tagLaden(...a) }));

/** A-10: der vereinbarte Umfang der Baustelle — ohne Kennung wird nicht gefragt. */
let umfang: unknown[] = [];
const listLeistungsumfang = vi.fn(async (ids: string[]) => { void ids; return umfang; });
vi.mock('@/lib/db/projects', () => ({ listLeistungsumfang: (ids: string[]) => listLeistungsumfang(ids) }));

const { default: MaterialErfassen } = await import('@/features/worksheets/MaterialErfassen');

function Schein({ start = [], projectNumber = '2026-042', projektId }: { start?: MaterialZeile[]; projectNumber?: string; projektId?: string }) {
  const [zeilen, setZeilen] = useState<MaterialZeile[]>(start);
  return (
    <>
      <MaterialErfassen companyId="perl" materials={[ROHR]} zeilen={zeilen} onChange={setZeilen}
        uid="u1" projectNumber={projectNumber} projektId={projektId} datum="2026-11-13" />
      <output aria-label="Zeilen">{zeilen.map((z) => `${z.menge}×${z.name}${z.einheit ? ` ${z.einheit}` : ''}`).join(' | ')}</output>
    </>
  );
}
const zeilen = () => screen.getByLabelText('Zeilen').textContent;
const block = async () =>
  (await screen.findByText('Für diese Baustelle abgeholt')).parentElement as HTMLElement;

beforeEach(() => {
  antwort = [];
  ruestlisten = [];
  fehler = false;
  eigeneAbgeholt.mockClear();
});

describe('Für diese Baustelle abgeholt (C2, E89)', () => {
  it('fragt die eigenen Abholungen dieser Baustelle der zwei Wochen bis zum Scheintag', async () => {
    render(<Schein />);
    await waitFor(() => expect(eigeneAbgeholt).toHaveBeenCalledTimes(1));
    const [c, uid, nr, ab, bis] = eigeneAbgeholt.mock.calls[0];
    expect([c, uid, nr]).toEqual(['perl', 'u1', '2026-042']);
    expect(new Date(ab as string).getTime()).toBe(new Date(2026, 9, 31, 0, 0, 0, 0).getTime());
    expect(new Date(bis as string).getTime()).toBe(new Date(2026, 10, 13, 23, 59, 59, 999).getTime());
  });

  it('nichts kommt von selbst auf den Schein — ein Tipp übernimmt die Zeile mit der abgeholten Menge', async () => {
    antwort = [
      abgeholt({}),
      abgeholt({ quantity: 4, erledigtAm: new Date(2026, 10, 10, 9).getTime() }),
      abgeholt({ materialId: 'm7', materialName: 'Pressfitting 22', quantity: 3, abgeholtHerkunft: 'haendler',
        erledigtAm: new Date(2026, 10, 13, 7).getTime() }),
    ];
    render(<Schein />);
    const b = within(await block());
    // Je Artikel eine Zeile, zusammengezählt; der zuletzt abgeholte zuerst.
    const z = b.getAllByRole('listitem').map((x) => x.textContent ?? '');
    expect(z).toHaveLength(2);
    expect(z[0]).toMatch(/Pressfitting 22.*3\sStk zuletzt abgeholt Fr 13\.11\..*beim Händler mitgenommen/);
    expect(z[1]).toMatch(/Kupferrohr 15mm.*10\sm zuletzt abgeholt Do 12\.11\./);
    expect(zeilen()).toBe('');
    await userEvent.click(b.getByRole('button', { name: 'Kupferrohr 15mm auf den Schein' }));
    expect(zeilen()).toBe('10×Kupferrohr 15mm m');
    // Übernommen heißt: aus den Vorschlägen weg — ein zweiter Tipp verdoppelte sonst still.
    expect(screen.queryByRole('button', { name: 'Kupferrohr 15mm auf den Schein' })).toBeNull();
  });

  it('frei angeforderte Ware geht als freie Zeile; was schon auf dem Schein steht, steht nicht da', async () => {
    antwort = [abgeholt({ materialId: null, materialName: 'Eckventil 1/2 Zoll', quantity: 2 }), abgeholt({})];
    render(<Schein start={[{ id: 'z1', name: 'Kupferrohr 15mm', menge: 3, einheit: 'm', materialId: 'm1' }]} />);
    const b = within(await block());
    expect(b.queryByText('Kupferrohr 15mm')).toBeNull();
    await userEvent.click(b.getByRole('button', { name: 'Eckventil 1/2 Zoll auf den Schein' }));
    expect(zeilen()).toBe('3×Kupferrohr 15mm m | 2×Eckventil 1/2 Zoll');
    // Alles übernommen — der Block verschwindet.
    expect(screen.queryByText('Für diese Baustelle abgeholt')).toBeNull();
  });

  it('Gegenprobe: ohne Baustelle wird nichts gefragt und nichts vorgeschlagen', async () => {
    antwort = [abgeholt({})];
    render(<Schein projectNumber="" />);
    await screen.findByLabelText('Artikel aus dem Lager');
    expect(eigeneAbgeholt).not.toHaveBeenCalled();
    expect(screen.queryByText('Für diese Baustelle abgeholt')).toBeNull();
  });

  it('lässt es sich nicht laden, sagt es das — die Suche bleibt', async () => {
    fehler = true;
    render(<Schein />);
    expect(await screen.findByText(/ließ sich gerade nicht laden/)).toBeInTheDocument();
    expect(screen.getByLabelText('Artikel aus dem Lager')).toBeEnabled();
  });
});

describe('Ein Tipp legt hinein, auch am Schein (C1, E89)', () => {
  it('derselbe Artikel ein zweites Mal aus der Suche: eines mehr, keine zweite Zeile', async () => {
    const { default: Erfassen } = await import('@/features/worksheets/MaterialErfassen');
    const onChange = vi.fn();
    render(<Erfassen companyId="perl" materials={[ROHR]}
      zeilen={[{ id: 'z1', name: 'Kupferrohr 15mm', menge: 2, einheit: 'm', materialId: 'm1' }]} onChange={onChange} />);
    await userEvent.type(screen.getByLabelText('Artikel aus dem Lager'), 'Kupfer');
    const knopf = await screen.findByRole('button', { name: 'Kupferrohr 15mm auf den Schein' });
    expect(knopf).toHaveClass('symbol-rund');
    await userEvent.click(knopf);
    expect(onChange).toHaveBeenCalledWith([{ id: 'z1', name: 'Kupferrohr 15mm', menge: 3, einheit: 'm', materialId: 'm1' }]);
  });
});

/*
  V5 (16.11.2026): FÜR DIESEN EINSATZ EINGELADEN. Was geplant und eingeladen
  wurde, musste am Schein noch einmal gesucht werden — auch vom Kollegen im
  Team, der nicht selbst eingeladen hat.
*/
describe('Für diesen Einsatz eingeladen (V5)', () => {
  const liste = (projectNumber: string) => ({
    id: 'k1', companyId: 'perl', date: '2026-11-13', projectNumber, uids: ['u1', 'u2'],
    positionen: [
      { id: 'p1', materialId: 'm7', name: 'Pressfitting 22', menge: 8, einheit: 'Stk' },
      { id: 'p2', name: 'Hanf', menge: 1, einheit: 'Rolle' },
      { id: 'p3', materialId: 'm1', name: 'Kupferrohr 15mm', menge: 12, einheit: 'm' },
    ],
    // Nur, was abgehakt ist — eingeladen von einem Kollegen.
    geladen: { p1: { von: 'Tom', am: 1 }, p2: { von: 'Tom', am: 1 } },
  });

  it('schlägt die abgehakten Positionen des Einsatzes vor — ein Tipp übernimmt Menge und Einheit', async () => {
    ruestlisten = [liste('PR-2026-042')];
    render(<Schein />);
    const b = within((await screen.findByText('Für diesen Einsatz eingeladen')).parentElement as HTMLElement);
    expect(b.getByText('8 Stk').closest('p')).toHaveTextContent('8 Stk eingeladen von Tom');
    expect(b.queryByText('Kupferrohr 15mm')).toBeNull();
    expect(tagLaden).toHaveBeenCalledWith('perl', '2026-11-13');
    await userEvent.click(b.getByRole('button', { name: 'Pressfitting 22 aus der Rüstliste auf den Schein' }));
    expect(zeilen()).toBe('8×Pressfitting 22 Stk');
    // Steht es auf dem Schein, fällt der Vorschlag weg.
    expect(screen.queryByRole('button', { name: 'Pressfitting 22 aus der Rüstliste auf den Schein' })).toBeNull();
  });

  it('Gleichbleiben: ohne Rüstliste dieser Baustelle kein Abschnitt', async () => {
    ruestlisten = [liste('2026-999')];
    render(<Schein />);
    await waitFor(() => expect(tagLaden).toHaveBeenCalled());
    expect(screen.queryByText('Für diesen Einsatz eingeladen')).toBeNull();
  });
});

/*
  A-10 (Durchsicht 23.11.2026): was laut Angebot vereinbart ist, als dritte
  Vorschlagsquelle. Gegenprobe: ohne den Abschnitt in `MaterialErfassen` rot.
*/
describe('„Laut Angebot vereinbart“ am Schein (A-10)', () => {
  const zeile = (p: Record<string, unknown>) => ({ art: 'position', menge: 1, einheit: 'Stk', arbeitszeit: false, materialId: null, ...p });
  beforeEach(() => {
    listLeistungsumfang.mockClear();
    antwort = [];
    ruestlisten = [];
    umfang = [
      { projekt: 'p1', angebot: 'q1', nummer: 'AN-2026-0102', nachtrag: false, positionen: [
        { art: 'titel', label: 'Bad', menge: 0, einheit: '', arbeitszeit: false },
        zeile({ label: 'Kupferrohr 15mm', menge: 6, einheit: 'm', materialId: 'm1' }),
        zeile({ label: 'Waschtisch', menge: 2 }),
        zeile({ label: 'Montage', menge: 8, einheit: 'h', arbeitszeit: true }),
        zeile({ label: 'Altes Bad abtragen', einheit: 'Pauschale' }),
      ] },
      { projekt: 'p1', angebot: 'q2', nummer: 'AN-2026-0110', nachtrag: true, positionen: [zeile({ label: 'waschtisch ' })] },
    ];
  });

  it('nur Material, zusammengezählt über Angebot und Nachtrag; ein Tipp übernimmt Menge und Einheit', async () => {
    const nutzer = userEvent.setup();
    render(<Schein projektId="p1" />);
    const abschnitt = (await screen.findByText('Laut Angebot vereinbart')).closest('details')!;
    expect(abschnitt).not.toHaveAttribute('open');
    expect(listLeistungsumfang).toHaveBeenCalledWith(['p1']);
    expect(within(abschnitt).getAllByRole('button', { hidden: true }).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Kupferrohr 15mm aus dem Angebot auf den Schein', 'Waschtisch aus dem Angebot auf den Schein',
    ]);
    expect(zeilen()).toBe('');
    await nutzer.click(screen.getByText('Laut Angebot vereinbart'));
    await nutzer.click(within(abschnitt).getByRole('button', { name: 'Waschtisch aus dem Angebot auf den Schein', hidden: true }));
    expect(zeilen()).toBe('3×Waschtisch Stk');
    // Was drauf ist, steht nicht mehr da.
    expect(within(abschnitt).queryByRole('button', { name: /Waschtisch/, hidden: true })).toBeNull();
  });

  it('was schon als abgeholt vorgeschlagen ist, steht nicht zweimal da', async () => {
    antwort = [abgeholt({})];
    render(<Schein projektId="p1" />);
    await block();
    const abschnitt = (await screen.findByText('Laut Angebot vereinbart')).closest('details')!;
    await waitFor(() => expect(within(abschnitt).queryByText('Kupferrohr 15mm')).toBeNull());
    expect(within(abschnitt).getByText('Waschtisch')).toBeInTheDocument();
  });

  it('gleich geblieben: ohne Baustelle keine Anfrage; kommt der Umfang nicht, fehlt nur der Vorschlag', async () => {
    const { unmount } = render(<Schein />);
    expect(listLeistungsumfang).not.toHaveBeenCalled();
    unmount();
    listLeistungsumfang.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<Schein projektId="p1" />);
    await waitFor(() => expect(listLeistungsumfang).toHaveBeenCalled());
    expect(screen.queryByText('Laut Angebot vereinbart')).toBeNull();
    expect(screen.getByLabelText('Artikel aus dem Lager')).toBeInTheDocument();
  });
});
