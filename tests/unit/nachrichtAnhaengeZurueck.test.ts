// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import {
  anhaengeAusVorgaengen, anhaengeZuruecklegen, anhangZurueckgenommen, zurueckgelegteAnhaenge,
  zurueckgelegteAnhaengeLoeschen, NACHRICHT_ZURUECKGELEGT,
} from '@/features/nachrichten/zurueckgelegt';
import { benutzerSpurenLoeschen } from '@/lib/speicher';

/**
 * DIE ANHÄNGE EINER ABGELEHNTEN NACHRICHT KOMMEN MIT ZURÜCK (S-5, Nachzug
 * 29.11.2026).
 *
 * Bis hierher kam nur der Text zurück; die Meldung sagte „Anhänge bitte neu
 * anhängen“. Jetzt: was noch auf dem Gerät lag, mit seinen Bytes (samt
 * Vorschaubild); was schon hochgeladen war, als Verweis mit Eimer und Pfad.
 *
 * GEGENPROBE (gesehen): mit `zurueckgelegt.ts` von vorher gibt es
 * `anhaengeAusVorgaengen` und den Speicher nicht — alle Fälle rot.
 */

const bytes = (n: number) => new Uint8Array(n).buffer;
const v = (art: string, daten: Record<string, unknown>) => ({ art, zeile: 'n1', daten });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

describe('anhaengeAusVorgaengen', () => {
  it('abgelehntes Hochladen: Bytes und Vorschaubild kommen mit', () => {
    const { anhaenge, verloren } = anhaengeAusVorgaengen([
      v('hochladen', { pfad: 'nachrichten/b/k1/n1/a1', inhalt: bytes(5), inhaltsart: 'image/jpeg', name: 'schaden.jpg' }),
      v('hochladen', { pfad: 'nachrichten/b/k1/n1/v1', inhalt: bytes(2), inhaltsart: 'image/jpeg', name: 'schaden.jpg', vorschauVon: 'a1' }),
      v('aufruf', { funktion: 'nachricht_senden', parameter: { p_kanal: 'k1', p_text: 'x', p_anhaenge: [{ id: 'a1', name: 'schaden.jpg', vorschau: 'v1' }] } }),
    ]);
    expect(verloren).toBe(0);
    expect(anhaenge).toHaveLength(1);
    expect(anhaenge[0]).toMatchObject({ nachricht: 'n1', id: 'a1', name: 'schaden.jpg', inhaltsart: 'image/jpeg', vorschau: { id: 'v1' } });
    expect(anhaenge[0].inhalt?.byteLength).toBe(5);
    expect(anhaenge[0].vorschau?.inhalt.byteLength).toBe(2);
  });

  it('nur die Nachricht abgelehnt: der schon hochgeladene Anhang als Verweis mit seinem Ort', () => {
    const { anhaenge } = anhaengeAusVorgaengen([
      v('aufruf', {
        funktion: 'nachricht_senden',
        parameter: { p_kanal: 'k1', p_text: '', p_anhaenge: [{ id: 'a2', name: 'plan.pdf' }] },
        anhaenge: [{ id: 'a2', eimer: 'nachrichten-privat', pfad: 'nachrichten/b/k1/n1/a2' }],
      }),
    ]);
    expect(anhaenge).toEqual([{ nachricht: 'n1', id: 'a2', name: 'plan.pdf', hochgeladen: { eimer: 'nachrichten-privat', pfad: 'nachrichten/b/k1/n1/a2' } }]);
  });

  it('Vorgang von vor dem Nachzug (ohne Ort): Verweis ohne Ort — das Gespräch leitet ihn ab', () => {
    const { anhaenge } = anhaengeAusVorgaengen([
      v('aufruf', { funktion: 'nachricht_senden', parameter: { p_kanal: 'k1', p_anhaenge: [{ id: 'a3', name: 'f.jpg' }] } }),
    ]);
    expect(anhaenge).toEqual([{ nachricht: 'n1', id: 'a3', name: 'f.jpg', hochgeladen: {} }]);
  });

  it('ein Hochladen ohne Bytes und ohne Eintrag wird als verloren gezählt, nicht verschwiegen', () => {
    const { anhaenge, verloren } = anhaengeAusVorgaengen([
      v('hochladen', { eimer: 'nachrichten', pfad: 'x' }),
      v('aufruf', { funktion: 'nachricht_senden', parameter: { p_kanal: 'k1', p_text: 'Bin um 10 dort' } }),
    ]);
    expect(anhaenge).toEqual([]);
    expect(verloren).toBe(1);
  });

  it('bleibt gleich: eine Nachricht ohne Anhang trägt keinen', () => {
    expect(anhaengeAusVorgaengen([
      v('aufruf', { funktion: 'nachricht_senden', parameter: { p_kanal: 'k1', p_text: 'Hallo', p_anhaenge: [] } }),
    ])).toEqual({ anhaenge: [], verloren: 0 });
  });
});

describe('Der Merker der Anhänge', () => {
  it('liegt je Konto und Gespräch, meldet sich, und geht einzeln', async () => {
    let gemeldet = 0;
    const zaehlen = () => { gemeldet += 1; };
    window.addEventListener(NACHRICHT_ZURUECKGELEGT, zaehlen);
    await anhaengeZuruecklegen('m1', 'k1', [{ nachricht: 'n1', id: 'a1', name: 'f.jpg', inhalt: bytes(3), inhaltsart: 'image/jpeg' }]);
    await anhaengeZuruecklegen('m1', 'k2', [{ nachricht: 'n2', id: 'a2', name: 'plan.pdf', hochgeladen: {} }]);
    window.removeEventListener(NACHRICHT_ZURUECKGELEGT, zaehlen);
    expect(gemeldet).toBe(2);

    const k1 = await zurueckgelegteAnhaenge('m1', 'k1');
    expect(k1.map((a) => a.id)).toEqual(['a1']);
    expect(k1[0].inhalt?.byteLength).toBe(3);
    expect(await zurueckgelegteAnhaenge('anderes-konto', 'k1')).toEqual([]);

    await anhangZurueckgenommen(k1[0].schluessel);
    expect(await zurueckgelegteAnhaenge('m1', 'k1')).toEqual([]);
    expect((await zurueckgelegteAnhaenge('m1', 'k2')).map((a) => a.id)).toEqual(['a2']);
  });

  it('geht beim Abmelden mit (wie der Text)', async () => {
    await anhaengeZuruecklegen('m1', 'k1', [{ nachricht: 'n1', id: 'a1', name: 'f.jpg', inhalt: bytes(3), inhaltsart: 'image/jpeg' }]);
    benutzerSpurenLoeschen();
    expect(await zurueckgelegteAnhaenge('m1', 'k1')).toEqual([]);
  });

  it('Gegenprobe zum Abmelden: ohne Löschen bleibt er', async () => {
    await anhaengeZuruecklegen('m1', 'k1', [{ nachricht: 'n1', id: 'a1', name: 'f.jpg', hochgeladen: {} }]);
    expect(await zurueckgelegteAnhaenge('m1', 'k1')).toHaveLength(1);
    zurueckgelegteAnhaengeLoeschen();
    expect(await zurueckgelegteAnhaenge('m1', 'k1')).toEqual([]);
  });
});
