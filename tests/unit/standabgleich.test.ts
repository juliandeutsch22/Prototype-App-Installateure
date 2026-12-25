import { describe, it, expect, vi } from 'vitest';
import { abgeglichenSpeichern, abgleichen, nurGeaendert, uebernommen } from '@/lib/standabgleich';

/* A-2, N-P-4, N-P-6 (Entscheidung E-F14): nur Geändertes schreiben, bei demselben Feld fragen. */
interface E { name: string; strasse: string; plz: string; team: string[] }
const BASIS: E = { name: 'Huber', strasse: 'Ring 1', plz: '2700', team: ['a', 'b'] };
const ORT = [['strasse', 'plz']] as const;
/** Wie Datenbank und Datenschicht einen überholten Stand melden. */
const ueberholt = () => Object.assign(new Error('Inzwischen anderswo geändert.'), { code: 'SL409' });

describe('Nur, was geändert wurde', () => {
  it('nimmt das geänderte Feld, eine Gruppe ganz — und eine umgestellte Liste gar nicht', () => {
    expect(nurGeaendert({ ...BASIS, name: 'Gruber' }, BASIS)).toEqual({ name: 'Gruber' });
    expect(nurGeaendert({ ...BASIS, plz: '8010' }, BASIS, ORT)).toEqual({ strasse: 'Ring 1', plz: '8010' });
    expect(nurGeaendert({ ...BASIS, team: ['b', 'a'] }, BASIS)).toEqual({});
  });
});

describe('Eigene und fremde Änderung', () => {
  it('verschiedene Felder: beide bleiben, nichts ist strittig', () => {
    expect(abgleichen({ ...BASIS, name: 'Gruber' }, BASIS, { ...BASIS, plz: '8010' }, ORT))
      .toEqual({ entwurf: { ...BASIS, name: 'Gruber', plz: '8010' }, strittig: [] });
  });
  it('dasselbe Feld mit verschiedenem Wert ist strittig, mit demselben nicht', () => {
    expect(abgleichen({ ...BASIS, name: 'Gruber' }, BASIS, { ...BASIS, name: 'Bauer' }).strittig).toEqual(['name']);
    expect(abgleichen({ ...BASIS, name: 'Bauer' }, BASIS, { ...BASIS, name: 'Bauer' }).strittig).toEqual([]);
  });
  it('die Straße der einen und die PLZ der anderen Person ergeben keine Anschrift: strittig', () => {
    const mein = { ...BASIS, strasse: 'Gasse 9' };
    const frisch = { ...BASIS, plz: '8010' };
    const { entwurf, strittig } = abgleichen(mein, BASIS, frisch, ORT);
    expect(strittig).toEqual(['strasse', 'plz']);
    expect(uebernommen(entwurf, { frisch, strittig })).toEqual(frisch);
  });
});

describe('Speichern mit Abgleich', () => {
  const alsEntwurf = ({ name, strasse, plz, team }: E) => ({ name, strasse, plz, team });
  it('überholt ohne Streit: noch einmal, mit dem neuen Stand', async () => {
    const schreiben = vi.fn(async (e: E, d: { updatedAt?: number }) => {
      if (d.updatedAt === 1) throw ueberholt();
      return e;
    });
    const r = await abgeglichenSpeichern({
      daten: { ...BASIS, updatedAt: 1 }, entwurf: { ...BASIS, name: 'Gruber' }, alsEntwurf,
      laden: async () => ({ ...BASIS, plz: '8010', updatedAt: 2 }), schreiben,
    });
    expect(r.ergebnis).toEqual({ ...BASIS, name: 'Gruber', plz: '8010' });
  });
  it('Gegenprobe: derselbe Stand heißt „nicht erlaubt“ — der wahre Grund kommt heraus, statt endlos zu versuchen', async () => {
    const schreiben = vi.fn(async (_e: E, d: { updatedAt?: number }) => {
      if (d.updatedAt) throw ueberholt();
      throw new Error('Kein Datensatz in projects geändert');
    });
    await expect(abgeglichenSpeichern({
      daten: { ...BASIS, updatedAt: 1 }, entwurf: BASIS, alsEntwurf, laden: async () => ({ ...BASIS, updatedAt: 1 }), schreiben,
    })).rejects.toThrow('Kein Datensatz in projects geändert');
    expect(schreiben).toHaveBeenCalledTimes(2);
  });
  it('gleich geblieben: ein anderer Fehler geht unverändert durch, ohne neu zu laden', async () => {
    const laden = vi.fn();
    await expect(abgeglichenSpeichern({
      daten: { ...BASIS, updatedAt: 1 }, entwurf: BASIS, alsEntwurf, laden, schreiben: async () => { throw new Error('Netz weg'); },
    })).rejects.toThrow('Netz weg');
    expect(laden).not.toHaveBeenCalled();
  });
  it('wer immer wieder überholt wird, erfährt es', async () => {
    let n = 1;
    await expect(abgeglichenSpeichern({
      daten: { ...BASIS, updatedAt: 1 }, entwurf: BASIS, alsEntwurf,
      laden: async () => ({ ...BASIS, updatedAt: (n += 1) }), schreiben: async () => { throw ueberholt(); },
    })).rejects.toThrow('Inzwischen anderswo geändert.');
  });
});
