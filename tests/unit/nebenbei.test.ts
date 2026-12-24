import { describe, expect, it } from 'vitest';
import type { ComponentType } from 'react';
import { nebenbei, nurHintergrundLaedt } from '@/lib/ansichten';

/**
 * EIN BAUSTEIN, DER NEBENBEI LÄUFT, REISST NICHTS MIT (Prüfung 24.12.2026):
 * ob der Import scheitert oder — von `nachladefehlerBeobachten` abgefangen —
 * leer ankommt, es entsteht ein Baustein, der nichts zeichnet.
 */
describe('nebenbei', () => {
  const nichts = (m: { default: ComponentType }) => (m.default as () => unknown)();

  it('ein gescheiterter und ein leerer Import zeichnen nichts, statt zu werfen', async () => {
    expect(nichts(await nebenbei(() => Promise.reject(new Error('Failed to fetch'))))).toBeNull();
    expect(nichts(await nebenbei(() => Promise.resolve(undefined as unknown as { default: ComponentType })))).toBeNull();
  });

  it('bleibt gleich: kommt der Baustein an, ist es genau dieser', async () => {
    const Echt = () => null;
    expect((await nebenbei(() => Promise.resolve({ default: Echt }))).default).toBe(Echt);
  });

  it('gilt als Hintergrundladen — ein Fehlschlag lädt die App nicht neu', async () => {
    let ab: (e: Error) => void = () => undefined;
    const p = nebenbei(() => new Promise((_, r) => { ab = r; }));
    expect(nurHintergrundLaedt()).toBe(true);
    ab(new Error('weg'));
    await p;
    expect(nurHintergrundLaedt()).toBe(false);
  });
});
