import { describe, it, expect, vi } from 'vitest';
import { rufMitStand, standAus } from '@/lib/db/pg/rufMitStand';

/* A-2 (E-F14): der gesehene Stand geht mit; eine Datenbank vor `20261229080000` bekommt denselben Ruf wie früher. */
describe('Eine Funktion mit dem gesehenen Stand rufen', () => {
  it('schickt ihn mit und gibt weiter, was die Funktion meldet', async () => {
    const ruf = vi.fn(async () => ({ data: 'x', error: null }));
    expect(await rufMitStand(1000, ruf)).toBe('x');
    expect(ruf.mock.calls).toEqual([[{ p_stand: '1970-01-01T00:00:01.000Z' }]]);
  });

  it('kennt die Datenbank ihn noch nicht, geht derselbe Ruf ohne ihn', async () => {
    const ruf = vi.fn(async (mit: { p_stand?: string }) => (mit.p_stand
      ? { data: null, error: { message: 'Could not find the function', code: 'PGRST202' } } : { data: null, error: null }));
    expect(await rufMitStand(1000, ruf)).toBeNull();
    expect(ruf.mock.calls).toEqual([[{ p_stand: '1970-01-01T00:00:01.000Z' }], [{}]]);
    expect(standAus(null)).toBeUndefined();
  });

  it('gleich geblieben: ohne Stand ein einziger Ruf, und ein Fehler behält Text und Code', async () => {
    const ruf = vi.fn(async () => ({ data: null, error: { message: 'Die Nummer steht schon auf Belegen', code: '55000' } }));
    await expect(rufMitStand(undefined, ruf)).rejects.toMatchObject({ message: 'Die Nummer steht schon auf Belegen', code: '55000' });
    expect(ruf.mock.calls).toEqual([[{}]]);
  });
});
