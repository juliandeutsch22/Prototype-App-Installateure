import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handlung } from './handlung';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { BestueckungsZeile } from '@/lib/db/pg/lagerorte';
import type { Lagerbestand, Lagerort, Material } from '@/types';
import type { WithId } from '@/lib/db/core';
import StockView from '@/features/orders/StockView';
import type { LagerListeFrage } from '@/lib/db/materials';
import { lagerListeNachgebildet } from './lagerListeNachbildung';

/**
 * DAS LAGER JE ORT (SHK-Ausbau M04a, E10) — Ansicht.
 *
 *  - Mit weiteren Orten: eine Wahl „Ort“; ein weiterer Ort zeigt, was dort
 *    liegt, ohne Reservierung. Das Hauptlager bleibt die bisherige Ansicht.
 *  - Das Artikelblatt zeigt den Bestand je Ort.
 *  - Umlagern schickt den Befehl mit Artikel, Orten, Menge, Einheit und dem
 *    Bestand am Quellort, den die Ansicht sah; „veraltet“ sagt es und holt neu.
 *  - Inventur am Ort zählt dort.
 *  - Modul aus: keine Wahl, kein „Lagerorte …“, kein Bestand je Ort — und es
 *    wird nichts von den Orten geholt.
 *
 * Gegenprobe: ohne die Änderung in `StockView.tsx` sind alle Fälle außer
 * „Modul aus“ rot (es gäbe weder Wahl noch Dialog); „Modul aus“ ist die
 * Erhaltung und ist vorher wie nachher grün.
 */

function material(p: Partial<Material> & { id: string }): WithId<Material> {
  return { companyId: 'perl', name: 'Kupferrohr 15mm', category: 'Rohre', unit: 'm', stock: 20, ...p } as WithId<Material>;
}

const HAUPT: Lagerort = { id: 'haupt', companyId: 'perl', art: 'haupt', bezeichnung: 'Hauptlager', aktiv: true };
const BUS: Lagerort = { id: 'ort-bus', companyId: 'perl', art: 'fahrzeug', bezeichnung: 'W-123A', fahrzeugId: 'f1', aktiv: true };
const AUSSEN: Lagerort = { id: 'ort-aussen', companyId: 'perl', art: 'lager', bezeichnung: 'Außenlager Liesing', aktiv: true };

let materialien: WithId<Material>[] = [];
let orte: Lagerort[] = [];
let amOrt: Record<string, Lagerbestand[]> = {};
/** Nach welchem Ort die Lagerliste gefragt wurde (`null` = Hauptlager). */
const ortGefragt: (string | null)[] = [];

vi.mock('@/lib/db/materials', () => ({
  LOW_STOCK_THRESHOLD: 5,
  // Seit 15.11.2026 aus der Datenbank (`lager_liste`), hier nachgebildet — am weiteren Ort mit dessen Bestand.
  lagerListe: (f: LagerListeFrage) => {
    ortGefragt.push(f.ort ?? null);
    return lagerListeNachgebildet(f, {
      materialien,
      stand: async () => new Map(),
      amOrt: async (ort) => new Map((amOrt[ort] ?? []).map((b) => [b.materialId, Number(b.menge)])),
    });
  },
  lagerBeobachten: () => () => undefined,
  katalogAnzahl: async () => materialien.length,
  katalogBeobachten: () => () => undefined,
  lagerEingang: vi.fn(),
  lagerInventur: (...a: unknown[]) => inventur(...a),
  listLagerbewegungen: async () => [],
  // M03a: die Suche über Nummern der Großhändler — hier ohne Treffer.
  NUMMER_AB: 3,
  nummernTreffer: async () => new Map(),
}));
const inventur = vi.fn<(...a: unknown[]) => Promise<number>>(async () => 0);
vi.mock('@/lib/db/einkauf', () => ({
  listGrosshaendler: vi.fn(async () => []),
  lieferungenFuerArtikel: vi.fn(async () => ({ anforderungen: [], posten: [], geliefert: [] })),
  GELIEFERT_ZURUECK_TAGE: 14,
}));

const umlagern = vi.fn();
let bestueckung: BestueckungsZeile[] = [];
const bestueckungSetzen = vi.fn(async (..._a: unknown[]) => { void _a; });
const bestueckungUebernehmen = vi.fn(async (..._a: unknown[]) => { void _a; return 2; });
const listLagerorte = vi.fn(async () => orte);
const bestandDesArtikels = vi.fn(async (_c: string, id: string) =>
  Object.values(amOrt).flat().filter((b) => b.materialId === id));
vi.mock('@/lib/db/lagerorte', () => ({
  listLagerorte: () => listLagerorte(),
  listFahrzeuge: async () => [],
  bestandAmOrt: async (_c: string, ort: string) => amOrt[ort] ?? [],
  bestandDesArtikels: (c: string, id: string) => bestandDesArtikels(c, id),
  bestandBeobachten: () => () => undefined,
  umlagern: (...a: unknown[]) => umlagern(...a),
  lagerortSpeichern: vi.fn(),
  bestueckungLage: async () => bestueckung,
  bestueckungSetzen: (...a: unknown[]) => bestueckungSetzen(...a),
  bestueckungUebernehmen: (...a: unknown[]) => bestueckungUebernehmen(...a),
}));

vi.mock('@/features/orders/MaterialCatalog', () => ({ default: () => <div>Katalogpflege</div> }));

const AN = {
  user: { uid: 'v1', companyId: 'perl', name: 'Verwaltung', role: 'Verwaltung' as const },
  company: { id: 'perl', name: 'Perl Installationen' },
};
const AUS = {
  user: { uid: 'v1', companyId: 'perl', name: 'Verwaltung', role: 'Verwaltung' as const },
  company: { id: 'perl', name: 'Perl Installationen', modules: { 'material.lagerorte_fahrzeuglager': false } },
};
let authWert: typeof AN | typeof AUS = AN;
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

function Adresse() {
  const ort = useLocation();
  return <output data-testid="adresse">{ort.pathname + ort.search}</output>;
}

function zeige(adresse = '/lager') {
  return render(
    <MemoryRouter initialEntries={[adresse]}>
      <ToastProvider>
        <StockView />
        <Adresse />
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  authWert = AN;
  materialien = [material({ id: 'm1', stock: 20 }), material({ id: 'm2', name: 'Eckventil', unit: 'Stk', stock: 4 })];
  orte = [HAUPT, BUS, AUSSEN];
  amOrt = {
    'ort-bus': [{ lagerortId: 'ort-bus', materialId: 'm1', companyId: 'perl', menge: 6, revision: 2 }],
  };
  umlagern.mockReset();
  bestueckung = [];
  bestueckungSetzen.mockClear();
  bestueckungUebernehmen.mockClear();
  inventur.mockClear();
  listLagerorte.mockClear();
  bestandDesArtikels.mockClear();
});

describe('Lager je Ort', () => {
  it('wählt einen Ort und zeigt, was dort liegt — die Wahl steht in der Adresse', async () => {
    zeige();
    const wahl = await screen.findByLabelText('Ort');
    expect(within(wahl).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Hauptlager', 'Außenlager Liesing', 'Fahrzeug W-123A',
    ]);
    await userEvent.selectOptions(wahl, 'ort-bus');
    expect(screen.getByTestId('adresse')).toHaveTextContent('/lager?ort=ort-bus');
    const zeile = (await waitFor(() => handlung({ name: 'Kupferrohr 15mm' }))).closest('li') as HTMLElement;
    expect(within(zeile).getByText('6 m')).toBeInTheDocument();
    // Das Eckventil liegt dort nicht — und „frei/reserviert“ gibt es an einem weiteren Ort nicht.
    expect(screen.queryByText('Eckventil')).not.toBeInTheDocument();
    expect(screen.queryByText(/reserviert/)).not.toBeInTheDocument();
  });

  it('zeigt im Artikelblatt den Bestand je Ort', async () => {
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    const fenster = await screen.findByRole('dialog', { name: 'Artikel' });
    const je = await within(fenster).findByText('Bestand je Ort');
    const liste = je.nextElementSibling as HTMLElement;
    await waitFor(() => expect(within(liste).getByText('Fahrzeug W-123A')).toBeInTheDocument());
    expect(within(liste).getByText('Hauptlager').nextElementSibling).toHaveTextContent('20 m');
    expect(within(liste).getByText('Fahrzeug W-123A').nextElementSibling).toHaveTextContent('6 m');
    // Das Außenlager hat nichts — es steht nicht da.
    expect(within(liste).queryByText('Außenlager Liesing')).not.toBeInTheDocument();
  });

  /* Gegenprobe: vorher öffnete „Umlagern“ nach, sobald seine Zahlen kamen — über dem inzwischen offenen Wareneingang (rot). */
  it('wer während des Ladens den Wareneingang öffnet, bekommt „Umlagern“ nicht dazu', async () => {
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    const fenster = await screen.findByRole('dialog', { name: 'Artikel' });
    await within(fenster).findByText('Bestand je Ort');
    let liefern: () => void = () => undefined;
    bestandDesArtikels.mockImplementationOnce(() => new Promise((ok) => { liefern = () => ok(amOrt['ort-bus']); }));
    await userEvent.click(handlung({ name: 'Umlagern' }, fenster));
    await userEvent.click(handlung({ name: 'Wareneingang' }, fenster));
    expect(await screen.findByRole('dialog', { name: /^Wareneingang: / })).toBeInTheDocument();
    await act(async () => liefern());
    expect(screen.queryByRole('dialog', { name: /^Umlagern: / })).toBeNull();
  });

  it('lagert um: Befehl mit Artikel, Orten, Menge, Einheit und dem gesehenen Bestand am Quellort', async () => {
    umlagern.mockResolvedValue({ art: 'ausgefuehrt', vorgang: 'v', bestandVon: 15, bestandNach: 11 });
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    const fenster = await screen.findByRole('dialog', { name: 'Artikel' });
    await userEvent.click(handlung({ name: 'Umlagern' }, fenster));
    const dialog = await screen.findByRole('dialog', { name: /^Umlagern: / });
    await userEvent.selectOptions(within(dialog).getByLabelText('Nach'), 'ort-bus');
    const menge = within(dialog).getByLabelText(/Menge/);
    await userEvent.clear(menge);
    await userEvent.type(menge, '5');
    await userEvent.click(handlung({ name: 'Umlagern' }, dialog));
    await waitFor(() => expect(umlagern).toHaveBeenCalledTimes(1));
    expect(umlagern.mock.calls[0][0]).toEqual({
      artikelId: 'm1', vonId: null, nachId: 'ort-bus', menge: 5, einheit: 'm', erwartetVon: 20, grund: '',
    });
    expect(await screen.findByText(/5 m Kupferrohr 15mm umgelagert: Hauptlager → Fahrzeug W-123A/)).toBeInTheDocument();
  });

  /*
    ZUGESAGTES IM HAUPTLAGER (Prüfbericht 10.11.2026): mehr als frei bucht
    der Server nicht, sondern nennt die Zahlen. Der Dialog fragt damit nach
    und schickt erst nach der Bestätigung — ausdrücklich „trotz Reservierung“.
  */
  it('reserviert: fragt mit frei und zugesagt nach und bucht erst nach der Bestätigung', async () => {
    umlagern
      .mockResolvedValueOnce({ art: 'reserviert', vorgang: 'v1', bestandVon: 20, zugesagt: 18, frei: 2, menge: 5, einheit: 'm' })
      .mockResolvedValueOnce({ art: 'ausgefuehrt', vorgang: 'v2', bestandVon: 15, bestandNach: 11 });
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    await userEvent.click(handlung({ name: 'Umlagern' }, await screen.findByRole('dialog', { name: 'Artikel' })));
    const dialog = await screen.findByRole('dialog', { name: /^Umlagern: / });
    await userEvent.selectOptions(within(dialog).getByLabelText('Nach'), 'ort-bus');
    const menge = within(dialog).getByLabelText(/Menge/);
    await userEvent.clear(menge);
    await userEvent.type(menge, '5');
    await userEvent.click(handlung({ name: 'Umlagern' }, dialog));

    // Nichts gebucht, die Rückfrage mit den Zahlen.
    expect(await within(dialog).findByText(/nicht genug frei/)).toBeInTheDocument();
    expect(within(dialog).getByText('Schon zugesagt').nextElementSibling).toHaveTextContent('18 m');
    expect(within(dialog).getByText('Frei').nextElementSibling).toHaveTextContent('2 m');
    expect(umlagern.mock.calls[0][0]).not.toHaveProperty('trotzReserviert');
    expect(screen.queryByText(/umgelagert:/)).not.toBeInTheDocument();

    await userEvent.click(handlung({ name: 'Trotzdem umlagern' }, dialog));
    await waitFor(() => expect(umlagern).toHaveBeenCalledTimes(2));
    expect(umlagern.mock.calls[1][0]).toMatchObject({ vonId: null, nachId: 'ort-bus', menge: 5, trotzReserviert: true });
    expect(await screen.findByText(/5 m Kupferrohr 15mm umgelagert/)).toBeInTheDocument();
  });

  it('Gegenprobe: wer nach der Rückfrage die Menge ändert, wird neu gefragt — nicht still übersteuert', async () => {
    umlagern.mockResolvedValue({ art: 'reserviert', vorgang: 'v1', bestandVon: 20, zugesagt: 18, frei: 2, menge: 5, einheit: 'm' });
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    await userEvent.click(handlung({ name: 'Umlagern' }, await screen.findByRole('dialog', { name: 'Artikel' })));
    const dialog = await screen.findByRole('dialog', { name: /^Umlagern: / });
    await userEvent.selectOptions(within(dialog).getByLabelText('Nach'), 'ort-bus');
    const menge = within(dialog).getByLabelText(/Menge/);
    await userEvent.clear(menge);
    await userEvent.type(menge, '5');
    await userEvent.click(handlung({ name: 'Umlagern' }, dialog));
    await waitFor(() => handlung({ name: 'Trotzdem umlagern' }, dialog));
    await userEvent.clear(menge);
    await userEvent.type(menge, '4');
    await userEvent.click(handlung({ name: 'Umlagern' }, dialog));
    await waitFor(() => expect(umlagern).toHaveBeenCalledTimes(2));
    expect(umlagern.mock.calls[1][0]).not.toHaveProperty('trotzReserviert');
  });

  it('veraltet: sagt die neue Zahl, bucht nichts und holt neu', async () => {
    umlagern.mockResolvedValue({ art: 'veraltet', vorgang: 'v', bestandVon: 3, einheit: 'm' });
    zeige('/lager?ort=ort-bus');
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    const fenster = await screen.findByRole('dialog', { name: 'Artikel' });
    await userEvent.click(handlung({ name: 'Umlagern' }, fenster));
    const dialog = await screen.findByRole('dialog', { name: /^Umlagern: / });
    // Vorbelegt: Quelle ist der gewählte Ort, Ziel das Hauptlager.
    expect(within(dialog).getByLabelText('Von')).toHaveValue('ort-bus');
    expect(within(dialog).getByLabelText('Nach')).toHaveValue('');
    const vorher = bestandDesArtikels.mock.calls.length;
    await userEvent.click(handlung({ name: 'Umlagern' }, dialog));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Fahrzeug W-123A hat jetzt 3 m. Nichts wurde umgelagert');
    expect(umlagern.mock.calls[0][0]).toMatchObject({ vonId: 'ort-bus', nachId: null, erwartetVon: 6 });
    await waitFor(() => expect(bestandDesArtikels.mock.calls.length).toBeGreaterThan(vorher));
  });

  it('mehr als am Quellort liegt, schickt der Dialog gar nicht erst', async () => {
    zeige('/lager?ort=ort-bus');
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    await userEvent.click(handlung({ name: 'Umlagern' }, await screen.findByRole('dialog', { name: 'Artikel' })));
    const dialog = await screen.findByRole('dialog', { name: /^Umlagern: / });
    const menge = within(dialog).getByLabelText(/Menge/);
    await userEvent.clear(menge);
    await userEvent.type(menge, '7');
    await userEvent.click(handlung({ name: 'Umlagern' }, dialog));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('dort liegen nur 6 m');
    expect(umlagern).not.toHaveBeenCalled();
  });

  it('zählt am gewählten Ort — mit dem Bestand dort als Vorgabe', async () => {
    zeige('/lager?ort=ort-bus');
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    await userEvent.click(handlung({ name: 'Berichtigen' }, await screen.findByRole('dialog', { name: 'Artikel' })));
    const dialog = await screen.findByRole('dialog', { name: /^Bestand berichtigen: / });
    expect(within(dialog).getByLabelText('Wo gezählt')).toHaveValue('ort-bus');
    expect(within(dialog).getByLabelText(/Gezählter Bestand/)).toHaveValue('6');
    await userEvent.clear(within(dialog).getByLabelText(/Gezählter Bestand/));
    await userEvent.type(within(dialog).getByLabelText(/Gezählter Bestand/), '5');
    await userEvent.type(within(dialog).getByLabelText('Grund'), 'Zählung Bus');
    await userEvent.click(handlung({ name: 'Bestand buchen' }, dialog));
    await waitFor(() => expect(inventur).toHaveBeenCalledWith('m1', 5, 'Zählung Bus', 'ort-bus'));
  });

  it('Erhaltung: im Hauptlager zählt die Inventur mit demselben Aufruf wie bisher', async () => {
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: 'Kupferrohr 15mm' })));
    await userEvent.click(handlung({ name: 'Berichtigen' }, await screen.findByRole('dialog', { name: 'Artikel' })));
    const dialog = await screen.findByRole('dialog', { name: /^Bestand berichtigen: / });
    await userEvent.type(within(dialog).getByLabelText('Grund'), 'Inventur');
    await userEvent.click(handlung({ name: 'Bestand buchen' }, dialog));
    await waitFor(() => expect(inventur).toHaveBeenCalledTimes(1));
    expect(inventur.mock.calls[0]).toEqual(['m1', 20, 'Inventur']);
  });
});

describe('Modul aus: nur das Hauptlager', () => {
  it('keine Wahl, kein „Lagerorte …“, kein Bestand je Ort — und nichts von den Orten geholt', async () => {
    authWert = AUS;
    zeige('/lager?ort=ort-bus');
    expect(await screen.findByText('20 m frei')).toBeInTheDocument();
    expect(screen.queryByLabelText('Ort')).not.toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Weitere Aktionen für Lager' }));
    // „Kommissionsware aus dem Lager nehmen …“ (M6) hängt nicht an den Lagerorten.
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent))
      .toEqual(['Bestand berichtigen …', 'Kommissionsware aus dem Lager nehmen …']);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(handlung({ name: 'Kupferrohr 15mm' }));
    const fenster = await screen.findByRole('dialog', { name: 'Artikel' });
    expect(within(fenster).queryByText('Bestand je Ort')).not.toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'Umlagern' })).not.toBeInTheDocument();
    expect(listLagerorte).not.toHaveBeenCalled();
    expect(bestandDesArtikels).not.toHaveBeenCalled();
  });
});

/*
  E-B16 (Paket 25): FAHRZEUG AUFFÜLLEN. GEGENPROBE: ohne die Änderung gibt es
  am Fahrzeug weder den Satz noch „Auffüllen …“.
*/
describe('Fahrzeug auffüllen', () => {
  const zeile = (id: string, name: string, rest: Partial<BestueckungsZeile>): BestueckungsZeile => ({
    materialId: id, name, artikelnummer: null, einheit: 'Stk', soll: 10, ist: 4, bestand: 20, frei: 20, ...rest,
  });
  const oeffnen = async (knopf = 'Auffüllen …') => {
    zeige('/lager?ort=ort-bus');
    await userEvent.click(await screen.findByRole('button', { name: knopf }));
    return screen.findByRole('dialog', { name: 'Fahrzeug W-123A auffüllen' });
  };

  it('zeigt, was fehlt, schlägt höchstens das Freie vor und lagert in einem Zug um', async () => {
    bestueckung = [
      zeile('m1', 'Rohr', { einheit: 'm', soll: 10, ist: 4.5 }),
      zeile('m2', 'Eckventil', { frei: 2 }),
      zeile('m3', 'Dichtung', { frei: 0 }),
      zeile('m4', 'Muffe', { ist: 12 }),
    ];
    umlagern
      .mockResolvedValueOnce({ art: 'ausgefuehrt', vorgang: 'v', bestandVon: 14.5, bestandNach: 10 })
      .mockResolvedValueOnce({ art: 'reserviert', vorgang: 'v2', bestandVon: 20, zugesagt: 19, frei: 1, menge: 2, einheit: 'Stk' });
    const blatt = await oeffnen();
    expect(screen.getByText('3 Artikel fehlen auf die Bestückung.')).toBeInTheDocument();
    expect(within(blatt).getByLabelText('Rohr: umlagern in m')).toHaveValue('5,5');
    expect(within(blatt).getByLabelText('Eckventil: umlagern in Stk')).toHaveValue('2');
    expect(within(blatt).getByLabelText('Dichtung: umlagern in Stk')).toHaveValue('');
    expect(within(blatt).getByText(/im Hauptlager nichts frei/)).toBeInTheDocument();
    expect(within(blatt).queryByText('Muffe')).not.toBeInTheDocument();
    await userEvent.click(within(blatt).getByRole('button', { name: 'Umlagern' }));
    await waitFor(() => expect(umlagern).toHaveBeenCalledTimes(2));
    expect(umlagern.mock.calls[0][0]).toMatchObject({ artikelId: 'm1', vonId: null, nachId: 'ort-bus', menge: 5.5, einheit: 'm', erwartetVon: 20 });
    // Was nicht ging, steht an der Zeile — Zugesagtes nimmt das Auffüllen nie.
    expect(umlagern.mock.calls[1][0]).not.toHaveProperty('trotzReserviert');
    expect(await within(blatt).findByText('Im Hauptlager sind nur 1 Stk frei.')).toBeInTheDocument();
  });

  it('eine unlesbare Menge: nichts wird umgelagert', async () => {
    bestueckung = [zeile('m1', 'Rohr', {}), zeile('m2', 'Eckventil', {})];
    const blatt = await oeffnen();
    const feld = within(blatt).getByLabelText('Eckventil: umlagern in Stk');
    await userEvent.clear(feld);
    await userEvent.type(feld, '1,5');
    await userEvent.click(within(blatt).getByRole('button', { name: 'Umlagern' }));
    expect(await within(blatt).findByRole('alert')).toBeInTheDocument();
    expect(umlagern).not.toHaveBeenCalled();
  });

  it('ohne Bestückung ist der erste Schritt das Festlegen — auch aus dem, was schon darin liegt', async () => {
    const blatt = await oeffnen('Bestückung festlegen …');
    await userEvent.click(within(blatt).getByRole('button', { name: 'Übernehmen' }));
    await waitFor(() => expect(bestueckungUebernehmen).toHaveBeenCalledWith('ort-bus', 'ort-bus'));
  });

  it('eine Sollmenge speichert beim Verlassen, ein leeres Feld nimmt den Artikel heraus', async () => {
    bestueckung = [zeile('m1', 'Rohr', { einheit: 'm' })];
    const blatt = await oeffnen();
    await userEvent.click(within(blatt).getByRole('button', { name: 'Bestückung' }));
    const feld = within(blatt).getByLabelText('Rohr: soll im Fahrzeug liegen, in m');
    await userEvent.clear(feld);
    await userEvent.type(feld, '12,5');
    await userEvent.tab();
    await waitFor(() => expect(bestueckungSetzen).toHaveBeenLastCalledWith('ort-bus', 'm1', 12.5));
    await userEvent.clear(feld);
    await userEvent.tab();
    await waitFor(() => expect(bestueckungSetzen).toHaveBeenLastCalledWith('ort-bus', 'm1', null));
  });

  it('Erhaltung: im Hauptlager und an einem weiteren Lager gibt es kein Auffüllen', async () => {
    zeige('/lager?ort=ort-aussen');
    expect(await screen.findByText(/hier liegt nichts/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Auffüllen|Bestückung/ })).not.toBeInTheDocument();
  });
});
