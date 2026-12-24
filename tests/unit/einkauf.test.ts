/**
 * Die Einkaufsliste — zusammenfassen, gruppieren, als Text und als Mail.
 *
 * WAS HIER NICHT SCHIEFGEHEN DARF: eine Zeile, die doppelt oder gar nicht
 * beim Grosshändler ankommt. Doppelt heisst zu viel Ware im Keller, gar
 * nicht heisst ein Monteur, der auf etwas wartet, das niemand bestellt hat.
 */
import { describe, it, expect } from 'vitest';
import type { EinkaufPosten, MaterialOrder } from '@/types';
import { bestellTabelle } from '@/features/orders/bestellungPdf';
import type { WithId } from '@/lib/db/core';
import {
  bestellMail, bestellText, einkaufsliste, gebrauchtBisText, eingangsBestellungen, eingangVerteilen, MAILTO_GRENZE,
} from '@/features/orders/einkauf';

let n = 0;
function a(rest: Partial<MaterialOrder>): WithId<MaterialOrder> {
  n += 1;
  return {
    id: `o${n}`, companyId: 'perl', materialId: '', materialName: 'Eckventil 1/2', quantity: 1,
    status: 'In Bearbeitung', transactionType: 'order', userId: 'u1', userName: 'Manfred',
    beschaffung: 'einkauf', supplierId: 'holter',
    ...rest,
  } as WithId<MaterialOrder>;
}

const KATALOG = new Map([['m1', { articleNumber: 'EV-12', unit: 'Stk' }]]);

describe('Zusammenfassen', () => {
  it('fasst denselben Artikel zu EINER Zeile zusammen — mit allen Kommissionen', () => {
    const [g] = einkaufsliste(
      [
        a({ materialId: 'm1', quantity: 2, projectNumber: 'B-2' }),
        a({ materialId: 'm1', quantity: 4, projectNumber: 'B-1' }),
        a({ materialId: 'm1', quantity: 1, projectNumber: 'B-1' }),
      ],
      KATALOG,
    );
    expect(g.zuBestellen).toHaveLength(1);
    expect(g.zuBestellen[0]).toMatchObject({
      menge: 7, artikelnummer: 'EV-12', einheit: 'Stk', kommissionen: ['B-1', 'B-2'],
    });
    expect(g.zuBestellen[0].anforderungen).toHaveLength(3);
  });

  it('nennt den frühesten Tag, bis zu dem es jemand braucht (D1-C3) — nicht für den Großhändler', () => {
    const [g] = einkaufsliste(
      [
        a({ materialId: 'm1', gebrauchtBis: '2026-12-29' }),
        a({ materialId: 'm1' }),
        a({ materialId: 'm1', gebrauchtBis: '2026-12-25' }),
        a({ materialId: 'm1', gebrauchtBis: '2026-12-30', bestelltAm: 1 }),
      ],
      KATALOG,
    );
    expect(g.zuBestellen[0].gebrauchtBis).toBe('2026-12-25');
    expect(g.unterwegs[0].gebrauchtBis).toBe('2026-12-30');
    expect(gebrauchtBisText(g.zuBestellen[0].gebrauchtBis)).toBe('gebraucht bis Fr 25.12.');
    expect(gebrauchtBisText(undefined)).toBe('');
    expect(bestellText({ company: { name: 'Perl' }, zeilen: g.zuBestellen, datum: '27.10.2026' })).not.toMatch(/25\.12|gebraucht/);
  });

  it('fasst freie Anforderungen ohne Katalog über den Namen zusammen', () => {
    const [g] = einkaufsliste(
      [a({ materialName: 'Hanf ' }), a({ materialName: 'hanf' })],
      new Map(),
    );
    expect(g.zuBestellen).toHaveLength(1);
    expect(g.zuBestellen[0].menge).toBe(2);
  });

  it('rechnet Kommazahlen ohne Rundungsrest zusammen', () => {
    const [g] = einkaufsliste(
      [a({ materialId: 'm1', quantity: 0.1 }), a({ materialId: 'm1', quantity: 0.2 })],
      KATALOG,
    );
    expect(g.zuBestellen[0].menge).toBe(0.3);
  });
});

describe('Was auf die Liste gehört', () => {
  it('nur Einkauf, nicht geliefert, nicht erledigt, keine Retoure', () => {
    const gruppen = einkaufsliste(
      [
        a({ beschaffung: 'lager' }),
        a({ beschaffung: null }),
        a({ geliefertAm: 1 }),
        a({ status: 'Erledigt' }),
        a({ transactionType: 'return' }),
        a({ materialName: 'bleibt' }),
      ],
      new Map(),
    );
    expect(gruppen.flatMap((g) => g.zuBestellen.map((z) => z.bezeichnung))).toEqual(['bleibt']);
  });

  it('trennt Bestelltes von noch zu Bestellendem', () => {
    const [g] = einkaufsliste([a({ bestelltAm: 1 }), a({})], new Map());
    expect(g.zuBestellen).toHaveLength(1);
    expect(g.unterwegs).toHaveLength(1);
  });

  it('gruppiert je Großhändler — ohne Großhändler zuletzt', () => {
    const gruppen = einkaufsliste(
      [a({ supplierId: null }), a({ supplierId: 'holter' }), a({ supplierId: 'frauenthal' })],
      new Map(),
    );
    expect(gruppen.map((g) => g.supplierId)).toEqual(['holter', 'frauenthal', null]);
  });
});

describe('Text und Mail', () => {
  const zeilen = einkaufsliste([a({ materialId: 'm1', quantity: 6, projectNumber: 'B-1' })], KATALOG)[0].zuBestellen;

  it('nennt Menge, Einheit, Artikelnummer, Kommission und Kundennummer', () => {
    const t = bestellText({
      company: { name: 'Perl Installationen', addressLine: 'Gasse 1 · 2700 WN', contactLine: '0664 1' },
      kundennummer: '4711', zeilen, datum: '24.09.2026', besteller: 'Petra Perl',
    });
    expect(t).toContain('Kundennummer 4711');
    expect(t).toContain('- 6 Stk × Art.-Nr. EV-12 – Eckventil 1/2 (Kommission B-1)');
    expect(t).toContain('Petra Perl');
    expect(t).not.toMatch(/\n\n\n/);
  });

  it('öffnet das Mailprogramm mit Empfänger, Betreff und Text', () => {
    const { href, gekuerzt } = bestellMail({ an: 'vertreter@holter.at', betreff: 'Bestellung', text: 'Zeile' });
    expect(gekuerzt).toBe(false);
    expect(href.startsWith('mailto:vertreter@holter.at?subject=Bestellung&body=Zeile')).toBe(true);
  });

  it('schickt eine zu lange Liste nicht abgeschnitten, sondern verweist aufs PDF', () => {
    const lang = 'x'.repeat(MAILTO_GRENZE);
    const { href, gekuerzt } = bestellMail({ an: 'v@h.at', betreff: 'B', text: lang });
    expect(gekuerzt).toBe(true);
    expect(href.length).toBeLessThan(MAILTO_GRENZE);
    expect(decodeURIComponent(href)).toContain('im Anhang');
  });
});

/*
  RUNDE 6, G21: Die Anmerkung eines eigenen Postens (Liefertermin,
  Lieferadresse, Kommission) stand erst nach „bestellt“ in der App — im
  Bestell-PDF und in der E-Mail an den Vertreter fehlte sie.
*/
describe('Die Anmerkung geht mit hinaus (Runde 6, G21)', () => {
  const posten = (rest: Partial<EinkaufPosten>): WithId<EinkaufPosten> => ({
    id: `p${(n += 1)}`, companyId: 'perl', supplierId: 'holter', materialId: 'm1',
    materialName: 'Eckventil 1/2', menge: 2, einheit: 'Stk', ...rest,
  }) as WithId<EinkaufPosten>;

  it('steht an der Zeile, in der E-Mail und im PDF', () => {
    const [g] = einkaufsliste(
      [a({ materialId: 'm1', quantity: 1, projectNumber: 'B-1', note: 'Für den Einsatz am Montag' })],
      KATALOG,
      [posten({ notiz: 'Lieferung bis Freitag an die Baustelle' })],
    );
    const [z] = g.zuBestellen;
    expect(z.anmerkungen).toEqual(['Lieferung bis Freitag an die Baustelle']);
    const t = bestellText({ company: { name: 'Perl' }, zeilen: g.zuBestellen, datum: '27.10.2026' });
    expect(t).toContain('- 3 Stk × Art.-Nr. EV-12 – Eckventil 1/2 (Kommission B-1, Lager) – Anmerkung: Lieferung bis Freitag an die Baustelle');
    expect(bestellTabelle(g.zuBestellen)[0][2]).toBe('Eckventil 1/2\nAnmerkung: Lieferung bis Freitag an die Baustelle');
  });

  it('nennt dieselbe Anmerkung zweier Posten nur einmal und die Notiz einer Anforderung gar nicht', () => {
    const [g] = einkaufsliste(
      [a({ materialId: 'm1', note: 'Für den Einsatz am Montag' })],
      KATALOG,
      [posten({ notiz: 'Kommission Keller' }), posten({ notiz: ' Kommission Keller ' })],
    );
    expect(g.zuBestellen[0].anmerkungen).toEqual(['Kommission Keller']);
    expect(bestellText({ company: { name: 'Perl' }, zeilen: g.zuBestellen, datum: '27.10.2026' }))
      .not.toContain('Einsatz am Montag');
  });

  it('ohne Anmerkung bleiben Text und PDF wie bisher', () => {
    const [g] = einkaufsliste([a({ materialId: 'm1', quantity: 6, projectNumber: 'B-1' })], KATALOG, [posten({ notiz: '' })]);
    const t = bestellText({ company: { name: 'Perl' }, zeilen: g.zuBestellen, datum: '27.10.2026' });
    expect(t).not.toContain('Anmerkung');
    expect(bestellTabelle(g.zuBestellen)[0][2]).toBe('Eckventil 1/2');
  });
});

/*
  M03a: BESTELLT WIRD MIT DER NUMMER DES GROSSHÄNDLERS. GEGENPROBE: ohne die
  Änderung trüge die Zeile bei Frauenthal die Nummer des Stammartikels.
*/
describe('Nummer des Großhändlers (M03a)', () => {
  it('nimmt je Großhändler seine Nummer, sonst die des Stammartikels', () => {
    const nummern = new Map([['m1|frauenthal', 'FR-77']]);
    const gruppen = einkaufsliste(
      [a({ materialId: 'm1', supplierId: 'holter' }), a({ materialId: 'm1', supplierId: 'frauenthal' })],
      KATALOG, [], nummern,
    );
    const nr = Object.fromEntries(gruppen.map((g) => [g.supplierId, g.zuBestellen[0].artikelnummer]));
    expect(nr).toEqual({ holter: 'EV-12', frauenthal: 'FR-77' });
  });

  it('gleich geblieben: ohne Nummern wie bisher die Artikelnummer des Stamms', () => {
    const [g] = einkaufsliste([a({ materialId: 'm1' })], KATALOG);
    expect(g.zuBestellen[0].artikelnummer).toBe('EV-12');
  });
});

/*
  WARENEINGANG ERLEDIGT DIE BESTELLUNGEN MIT (M12). Dieselbe Reihenfolge und
  Rechnung wie `lager_eingang` — der Dialog sagt vorher, was geschieht.
*/
describe('Wareneingang und offene Bestellungen', () => {
  const posten = (rest: Partial<EinkaufPosten> & { id: string }) => ({
    companyId: 'perl', materialId: 'm1', materialName: 'Eckventil 1/2', menge: 5, supplierId: 'holter', ...rest,
  }) as WithId<EinkaufPosten>;

  it('nur Bestelltes; Anforderungen vor eigenen Posten, jeweils die zuerst bestellte zuerst', () => {
    const z = eingangsBestellungen(
      [
        a({ id: 'spaet', materialId: 'm1', quantity: 2, bestelltAm: 300 }),
        a({ id: 'frueh', materialId: 'm1', quantity: 3, bestelltAm: 100 }),
        a({ id: 'nichtBestellt', materialId: 'm1', quantity: 9 }),
        a({ id: 'schonDa', materialId: 'm1', quantity: 9, bestelltAm: 50, geliefertAm: 60 }),
      ],
      [posten({ id: 'pA', bestelltAm: 10 }), posten({ id: 'pB' })],
    );
    expect(z.map((b) => b.id)).toEqual(['frueh', 'spaet', 'pA']);
    expect(z[2]).toMatchObject({ art: 'lager', kommission: 'Lager', menge: 5 });
  });

  it('verteilt der Reihe nach: ganz, dann teilweise, der Rest bleibt bestellt', () => {
    const b = (id: string, menge: number) => ({ id, art: 'anforderung' as const, menge });
    expect(eingangVerteilen(7, [b('x', 3), b('y', 6), b('z', 2)])).toEqual({
      ganz: [b('x', 3)], teil: { bestellung: b('y', 6), menge: 4 }, offen: [b('z', 2)], frei: 0,
    });
    expect(eingangVerteilen(12, [b('x', 3), b('y', 6)])).toEqual({ ganz: [b('x', 3), b('y', 6)], offen: [], frei: 3 });
    expect(eingangVerteilen(9, [b('x', 3), b('y', 6)])).toEqual({ ganz: [b('x', 3), b('y', 6)], offen: [], frei: 0 });
    // Ohne Auswahl geht alles frei in den Bestand — wie vor M12.
    expect(eingangVerteilen(4, [])).toEqual({ ganz: [], offen: [], frei: 4 });
  });

  it('rechnet mit Komma ohne Rundungsrest', () => {
    const b = (id: string, menge: number) => ({ id, art: 'lager' as const, menge });
    expect(eingangVerteilen(0.3, [b('x', 0.1), b('y', 0.2)]).frei).toBe(0);
  });
});

/*
  PAKET 6 (Durchsicht 23.11.2026).
  M-10: die Einheit einer frei getippten Anforderung ging auf der Bestellung
  und unter „Bestellt — noch nicht da“ verloren („30 × Kupferrohr 18“).
  M-14: eine verbuchte, zurückgesetzte Zeile hing unter „Bestellt — noch nicht da“.
  M-4/N-M-1: ein bestellter Posten, dessen Einheit von der seines Artikels
  abweicht, trägt die Einheit des Artikels mit — der Dialog „Geliefert“
  fragt die Menge darin.
  Gegenprobe: am Stand davor fehlen `einheit` bzw. `artikelEinheit`, und die
  verbuchte Zeile steht auf der Liste (rot).
*/
describe('Paket 6: Einheit und verbuchte Zeilen', () => {
  it('M-10: eine freie Anforderung behält ihre Einheit auf der Bestellung und unter „bestellt“', () => {
    const [g] = einkaufsliste(
      [a({ materialName: 'Kupferrohr 18', quantity: 30, einheit: 'm' }),
        a({ materialName: 'Hanf', quantity: 2, einheit: 'Rolle', bestelltAm: 5 })],
      new Map(),
    );
    expect(g.zuBestellen[0]).toMatchObject({ bezeichnung: 'Kupferrohr 18', menge: 30, einheit: 'm' });
    expect(g.unterwegs[0]).toMatchObject({ bezeichnung: 'Hanf', einheit: 'Rolle' });
  });

  it('M-10: freie Zeilen gleichen Namens in verschiedenen Einheiten werden nicht zusammengezählt', () => {
    const [g] = einkaufsliste(
      [a({ materialName: 'Hanf', quantity: 2, einheit: 'Rolle' }), a({ materialName: 'hanf ', quantity: 3, einheit: 'rolle' }),
        a({ materialName: 'Hanf', quantity: 30, einheit: 'm' })],
      new Map(),
    );
    expect(g.zuBestellen.map((z) => `${z.menge} ${z.einheit}`).sort()).toEqual(['30 m', '5 Rolle']);
  });

  it('Gleichbleiben: ein Katalogartikel nimmt die Einheit des Artikels', () => {
    const [g] = einkaufsliste([a({ materialId: 'm1', einheit: 'Pkg' })], KATALOG);
    expect(g.zuBestellen[0].einheit).toBe('Stk');
  });

  it('M-10: unter „bestellt“ steht auch beim Katalogartikel dessen Einheit', () => {
    const [g] = einkaufsliste([a({ materialId: 'm1', quantity: 2, einheit: 'Pkg', bestelltAm: 5 })], KATALOG);
    expect(g.unterwegs[0].einheit).toBe('Stk');
  });

  it('M-14: eine verbuchte Zeile steht weder unter „zu bestellen“ noch unter „bestellt“', () => {
    const gruppen = einkaufsliste(
      [a({ materialName: 'verbucht', processed: true }), a({ materialName: 'verbucht bestellt', processed: true, bestelltAm: 3 }),
        a({ materialName: 'bleibt' })],
      new Map(),
    );
    expect(gruppen.flatMap((g) => [...g.zuBestellen.map((z) => z.bezeichnung), ...g.unterwegs.map((u) => u.bezeichnung)]))
      .toEqual(['bleibt']);
  });

  it('M-4: ein bestellter Altposten in Pkg am Artikel in Stk trägt die Einheit des Artikels mit', () => {
    const p = (rest: Partial<EinkaufPosten> & { id: string }) => ({
      companyId: 'perl', materialName: 'Eckventil 1/2', menge: 2, supplierId: 'holter', bestelltAm: 7, ...rest,
    }) as WithId<EinkaufPosten>;
    const [g] = einkaufsliste([], KATALOG, [
      p({ id: 'alt', materialId: 'm1', einheit: 'Pkg' }),
      p({ id: 'gleich', materialId: 'm1', einheit: 'stk' }),
      p({ id: 'frei', materialId: null, materialName: 'Pressfitting 15', einheit: 'Pkg' }),
      p({ id: 'ohne', materialId: null, materialName: 'Silikon', einheit: 'Pkg' }),
    ], new Map(), new Map([['pressfitting 15', { unit: 'Stk' }]]));
    const nach = new Map(g.unterwegs.map((u) => [u.id, u]));
    expect(nach.get('alt')).toMatchObject({ einheit: 'Pkg', artikelEinheit: 'Stk' });
    expect(nach.get('gleich')?.artikelEinheit).toBeUndefined();
    // N-M-1: der freie Posten mit dem Namen eines Artikels ebenso.
    expect(nach.get('frei')).toMatchObject({ einheit: 'Pkg', artikelEinheit: 'Stk' });
    expect(nach.get('ohne')?.artikelEinheit).toBeUndefined();
  });
});
