/**
 * PERSONALNUMMER (Durchsicht 23.11.2026, Z-13 Teil 1): je Betrieb einmal,
 * leer erlaubt, nur für das Büro und die Person selbst.
 * GEGENPROBE (gesehen): ohne den eindeutigen Index ist der erste Fall rot.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, ohneKennungen, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { getUserByUid, updateUserProfile } from '@/lib/db/pg/users';

let chef: Konto; let a: Konto; let b: Konto; let fremd: Konto;

beforeAll(async () => {
  await betriebAnlegen('pn-eins');
  await betriebAnlegen('pn-zwei');
  chef = await konto('pn-eins', 'Geschäftsführung', 'pnchef');
  a = await konto('pn-eins', 'Mitarbeiter', 'pna');
  b = await konto('pn-eins', 'Mitarbeiter', 'pnb');
  fremd = await konto('pn-zwei', 'Mitarbeiter', 'pnfremd');
}, 120_000);
afterAll(() => clientEinreichen(null));

describe('Personalnummer', () => {
  it('gibt es im Betrieb nur einmal, auch in anderer Schreibweise — in einem anderen Betrieb wieder', async () => {
    clientEinreichen(chef.client);
    await updateUserProfile(a.uid, { personalnummer: 'A17' });
    await expect(updateUserProfile(b.uid, { personalnummer: 'a17' })).rejects.toThrow(/duplicate key/);
    expect((await admin.from('users').update({ personalnummer: 'A17' }).eq('id', fremd.uid)).error).toBeNull();
    // Die eigene lässt sich weiter speichern, und nach dem Leeren ist sie frei.
    await updateUserProfile(a.uid, { personalnummer: 'A17', name: 'Anton' });
    await updateUserProfile(a.uid, { personalnummer: null });
    await updateUserProfile(b.uid, { personalnummer: 'a17' });
  });

  it('sehen Kolleginnen und Kollegen nicht', async () => {
    const { data } = await a.client.rpc('kollegen');
    expect((data as unknown[]).length).toBeGreaterThan(0);
    expect(ohneKennungen(data)).not.toMatch(/a17/i);
    expect((await a.client.from('users').select('personalnummer').eq('id', b.uid)).data).toEqual([]);
    expect((await b.client.from('users').select('personalnummer').eq('id', b.uid)).data).toEqual([{ personalnummer: 'a17' }]);
  });

  it('steht in der Datenauskunft', async () => {
    const { data, error } = await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: b.uid });
    expect(error).toBeNull();
    expect(ohneKennungen(data)).toContain('a17');
  });

  it('bleibt gleich: beliebig viele Personen ohne Nummer, und wer sie nicht mitschickt, ändert sie nicht', async () => {
    clientEinreichen(chef.client);
    await updateUserProfile(b.uid, { name: 'Berta' });
    expect((await getUserByUid('pn-eins', b.uid))!.personalnummer).toBe('a17');
    expect((await admin.from('users').select('id').eq('company_id', 'pn-eins').is('personalnummer', null)).data).toHaveLength(2);
  });
});
