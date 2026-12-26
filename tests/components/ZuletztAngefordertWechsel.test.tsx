import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

const antworten = new Map<string, (r: unknown) => void>();
vi.mock('@/lib/db/materialOrders', () => ({
  zuletztAngefordert: (nr: string) => new Promise((fertig) => antworten.set(nr, fertig)),
}));
const { useZuletztAngefordert } = await import('@/features/orders/zuletztAngefordert');
afterEach(cleanup);

/*
  Paket 29, K3. Gegenprobe (gesehen): am Stand davor stehen nach dem Wechsel
  die Artikel der vorigen Baustelle da, bis die Antwort kommt.
*/
it('nach dem Wechsel der Baustelle nie die Artikel der vorigen', async () => {
  const stand: unknown[] = [];
  const { result, rerender } = renderHook(({ nr }) => useZuletztAngefordert(nr, stand), { initialProps: { nr: 'B-1' } });
  const a = { artikel: [{ materialId: 'm1', menge: 1, am: null }], fuerBaustelle: true };
  antworten.get('B-1')!(a);
  await waitFor(() => expect(result.current).toMatchObject(a));
  rerender({ nr: 'B-2' });
  expect(result.current).toEqual({ artikel: [], fuerBaustelle: false });
  const b = { artikel: [{ materialId: 'm2', menge: 3, am: null }], fuerBaustelle: true };
  antworten.get('B-2')!(b);
  await waitFor(() => expect(result.current).toMatchObject(b));
});
