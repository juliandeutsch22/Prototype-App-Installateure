import { describe, expect, it } from 'vitest';
import { abschlussSperre } from '@/features/worksheets/abschlussSperre';

/**
 * DER GESPERRTE ABSCHLUSS NENNT JEDE SEINER ACHT SPERREN (D1-C4, Durchsicht
 * 23.11.2026) — der Knopf hängt an dieser Liste und an nichts sonst.
 *
 * GEGENPROBE (gesehen): ohne `abschlussSperre` nannte die Seite nur vier;
 * jede hier entfernte Bedingung macht ihren Fall und den letzten rot.
 */
const FREI = {
  baustelleDa: true, entwurfLaedt: false, fotoLaeuft: false, offeneZeit: null, offenesMaterial: null, ohneMenge: [],
  monteurGesetzt: true, kundeGesetzt: true, kundeName: 'Frau Huber',
};

describe('Was den Abschluss des Scheins sperrt', () => {
  it('nichts, wenn alles da ist', () => {
    expect(abschlussSperre(FREI)).toEqual({ wartet: null, fehlt: [] });
  });

  it.each([
    ['Baustelle', { baustelleDa: false }, 'Die Stammdaten der Baustelle werden noch geladen.'],
    ['Entwurf lädt', { entwurfLaedt: true }, 'Der Entwurf wird noch geladen.'],
    ['Foto läuft', { fotoLaeuft: true }, 'Ein Foto wird noch verarbeitet.'],
  ])('%s: warten, ohne Ziel', (_n, an, satz) => {
    expect(abschlussSperre({ ...FREI, ...an }).wartet).toBe(satz);
  });

  it.each([
    ['Unterschrift Monteur', { monteurGesetzt: false }, 'Unterschrift Monteur', 4, 'schein-monteur'],
    ['Unterschrift Kunde', { kundeGesetzt: false }, 'Unterschrift Kunde', 4, 'schein-kunde'],
    ['Kundenname', { kundeName: ' H' }, 'Name des Kunden', 4, 'wskname'],
    ['Menge fehlt', { ohneMenge: [{ id: 'z1', name: 'Dichtung' }, { id: 'z2', name: 'Hanf' }] }, 'Menge bei „Dichtung“, „Hanf“', 2, 'wsmenge-z1'],
    ['Zeit nicht übernommen', { offeneZeit: '07:00–15:30' }, 'Zeit 07:00–15:30 übernehmen', 1, 'lz-hinzufuegen'],
    ['Material nicht übernommen', { offenesMaterial: '„Hanf“' }, '„Hanf“ hinzufügen', 2, 'wsmfrei'],
  ])('%s: genannt, mit dem Weg dorthin', (_n, an, was, schritt, ziel) => {
    expect(abschlussSperre({ ...FREI, ...an })).toEqual({ wartet: null, fehlt: [{ was, schritt, ziel }] });
  });

  it('mehreres steht in der Reihenfolge des Scheins', () => {
    const { fehlt } = abschlussSperre({
      ...FREI, offeneZeit: '07:00–15:30', offenesMaterial: '„Hanf“', ohneMenge: [{ id: 'z1', name: 'Dichtung' }],
      monteurGesetzt: false, kundeGesetzt: false, kundeName: '',
    });
    expect(fehlt.map((f) => f.schritt)).toEqual([1, 2, 2, 4, 4, 4]);
    expect(fehlt[5].was).toBe('Unterschrift Kunde');
  });
});
