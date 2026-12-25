import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import type { Company, EinkaufPosten, MaterialOrder } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { Grosshaendler } from '@/lib/db/einkauf';
import Einkaufsliste from '@/features/orders/Einkaufsliste';

/**
 * Die Einkaufsliste — was das Büro beim Grosshändler bestellt.
 *
 * Hier hängt, dass drei Anforderungen für denselben Artikel EINE Zeile beim
 * Grosshändler werden, dass „bestellt" und „geliefert" die Anforderungen
 * dahinter treffen und dass die E-Mail an die Bestelladresse geht.
 */

const alsBestellt = vi.fn();
const geliefert = vi.fn();
const zuordnen = vi.fn();
const vonListe = vi.fn();
const speichern = vi.fn();
const pdf = vi.fn();
const postenAnlegen = vi.fn();
const postenBestellt = vi.fn();
const postenLoeschen = vi.fn();
const postenZuordnen = vi.fn();
const suchen = vi.fn();
const vorschlag = vi.fn();
const termin = vi.fn();
/** M4: Lieferung mit Menge und Lieferschein, Storno mit Grund. */
const teilLieferung = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);
const stornieren = vi.fn<(...a: unknown[]) => Promise<number>>(async () => 1);
const nummern = vi.fn<(...a: unknown[]) => Promise<Map<string, string>>>(async () => new Map());
const vorschlagGrund = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null);

const KATALOG = new Map<string, unknown>([['m1', { articleNumber: 'EV-12', unit: 'Stk' }]]);
const katalogMap = vi.fn(async () => KATALOG);

vi.mock('@/lib/db/einkauf', () => ({
  katalogFuer: () => katalogMap(),
  alsBestelltMarkieren: (...a: unknown[]) => alsBestellt(...a),
  geliefert: (...a: unknown[]) => geliefert(...a),
  teillieferung: (...a: unknown[]) => teilLieferung(...a),
  bestellungStornieren: (...a: unknown[]) => stornieren(...a),
  grosshaendlerZuordnen: (...a: unknown[]) => zuordnen(...a),
  vonEinkaufslisteNehmen: (...a: unknown[]) => vonListe(...a),
  grosshaendlerSpeichern: (...a: unknown[]) => speichern(...a),
  lagerPostenAnlegen: (...a: unknown[]) => postenAnlegen(...a),
  lagerPostenBestellt: (...a: unknown[]) => postenBestellt(...a),
  lagerPostenLoeschen: (...a: unknown[]) => postenLoeschen(...a),
  lagerPostenZuordnen: (...a: unknown[]) => postenZuordnen(...a),
  artikelSuchen: (...a: unknown[]) => suchen(...a),
  lieferantVorschlag: (...a: unknown[]) => vorschlag(...a),
  lieferterminSetzen: (...a: unknown[]) => termin(...a),
  // M03a: die Nummer des Großhändlers je Artikel und der Grund des Vorschlags.
  lieferantenNummern: (...a: unknown[]) => nummern(...a),
  lieferantVorschlagGrund: (...a: unknown[]) => vorschlagGrund(...a),
}));
/** N-M-1: freie Posten mit dem Namen eines Artikels — die Liste schlägt den Namen nach. */
const nachNamen = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
/** D3-C13: der Artikel, mit dem „Nachbestellen“ aus dem Lager kommt. */
const nachIds = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
vi.mock('@/lib/db/materials', () => ({
  katalogNachNamen: (...a: unknown[]) => nachNamen(...a),
  katalogNachIds: (...a: unknown[]) => nachIds(...a),
}));
const pdfBauen = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ output: () => new Blob(['%PDF-']) }));
vi.mock('@/features/orders/bestellungPdf', () => ({
  downloadBestellungPdf: (...a: unknown[]) => pdf(...a),
  buildBestellungPdf: (...a: unknown[]) => pdfBauen(...a),
}));
/**
 * M-9: der Beleg. Vorgabe ist die Datenbank OHNE Bestellungen (`ohneBeleg`) —
 * die Prüfungen von vor dem Umbau laufen damit den bisherigen Weg.
 */
const anlegen = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const beleg = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const belegTermin = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
const belegListe = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const belegNummern = vi.fn<(...a: unknown[]) => Promise<Map<string, string>>>();
vi.mock('@/lib/db/bestellungen', () => ({
  bestellungAnlegen: (...a: unknown[]) => anlegen(...a),
  bestellungLaden: (...a: unknown[]) => beleg(...a),
  bestellungTerminSetzen: (...a: unknown[]) => belegTermin(...a),
  bestellungenListe: (...a: unknown[]) => belegListe(...a),
  bestellNummern: (...a: unknown[]) => belegNummern(...a),
  letzteLageranschrift: async () => null,
}));
vi.mock('@/lib/db/projects', () => ({
  listProjectsByNumbers: async (_c: string, n: string[]) => [{ id: 'x', projectNumber: n[0], address: 'Ringstraße 9, 4020 Linz' }],
}));
vi.mock('@/lib/db/aussteller', () => ({ belegFirma: async (c: unknown) => c }));
const versandListe = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
const perMail = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ an: ['vertreter@holter.test'], kopie: true }));
vi.mock('@/lib/db/belegMail', () => ({
  listBelegVersand: (...a: unknown[]) => versandListe(...a),
  belegMailStand: async () => ({ eingerichtet: true, absender: 'belege@senklot.test' }),
  belegPerMail: (...a: unknown[]) => perMail(...a),
  BelegMailNichtEingerichtet: class extends Error {},
}));
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u-vera', companyId: 'perl', role: 'Verwaltung' }, company: { ...company, belegMailAntwort: 'buero@perl.test' } }),
}));
vi.mock('@/app/offenePosten', () => ({ postenNeuLaden: () => Promise.resolve() }));

const company = { id: 'perl', name: 'Perl Installationen', addressLine: 'Hauptstraße 1, 1010 Wien' } as Company;

const HOLTER: WithId<Grosshaendler> = {
  id: 'gh1', companyId: 'perl', name: 'Holter', customerNumber: '4711',
  bestellEmail: 'vertreter@holter.test', active: true,
};
const FRAUENTHAL: WithId<Grosshaendler> = { id: 'gh2', companyId: 'perl', name: 'Frauenthal', active: true };

const BELEG = {
  id: 'be1', nummer: 'BE-2026-0003', supplierId: 'gh1', lieferantName: 'Holter', lieferantKundennummer: '4711', lieferantKontakt: null,
  lieferantEmail: 'vertreter@holter.test', lieferort: 'lager', lieferortText: 'Lagerweg 3', wunschtermin: '2027-01-08',
  bestaetigterTermin: null, bestelltAm: Date.parse('2026-11-22T09:00:00Z'), bestellerName: 'Petra Büro', ausstellerStand: null,
  zeilen: [
    { id: 'z1', position: 1, artikelnummer: 'EV-12', bezeichnung: 'Eckventil 1/2', menge: 10, einheit: 'Stk', kommissionen: ['B-1', 'Lager'],
      anmerkung: null, storniert: 3, stornoGrund: 'nicht lieferbar', geliefert: 2, offen: 5 },
  ],
};

function anf(p: Partial<MaterialOrder> & { id: string }): WithId<MaterialOrder> {
  return {
    companyId: 'perl', materialId: 'm1', materialName: 'Eckventil 1/2', quantity: 2,
    status: 'In Bearbeitung', transactionType: 'order', userId: 'u1', userName: 'Max',
    beschaffung: 'einkauf', supplierId: 'gh1', projectNumber: 'B-1', ...p,
  } as WithId<MaterialOrder>;
}

function posten(p: Partial<EinkaufPosten> & { id: string }): WithId<EinkaufPosten> {
  return {
    companyId: 'perl', materialId: 'm1', materialName: 'Eckventil 1/2', menge: 10,
    supplierId: 'gh1', angelegtVonName: 'Vera Verwaltung', ...p,
  } as WithId<EinkaufPosten>;
}

const lagerGeaendert = vi.fn();
const veraltet = vi.fn();

function zeige(
  anforderungen: WithId<MaterialOrder>[],
  gh = [HOLTER, FRAUENTHAL],
  lager: WithId<EinkaufPosten>[] = [],
  grundZeigen = false,
) {
  const geaendert = vi.fn();
  render(
    <ToastProvider>
      <Einkaufsliste
        company={company}
        meinUid="u-vera"
        meinName="Petra Büro"
        anforderungen={anforderungen}
        lagerPosten={lager}
        grosshaendler={gh}
        onGrosshaendlerGeaendert={geaendert}
        onLagerGeaendert={lagerGeaendert}
        onVeraltet={veraltet}
        grundZeigen={grundZeigen}
      />
    </ToastProvider>,
  );
  return geaendert;
}

beforeEach(() => {
  lagerGeaendert.mockReset();
  katalogMap.mockReset();
  katalogMap.mockResolvedValue(KATALOG);
  suchen.mockReset();
  suchen.mockResolvedValue([]);
  vorschlag.mockReset();
  vorschlag.mockResolvedValue(null);
  veraltet.mockReset();
  nummern.mockReset();
  nummern.mockResolvedValue(new Map());
  vorschlagGrund.mockReset();
  vorschlagGrund.mockResolvedValue(null);
  for (const f of [alsBestellt, geliefert, zuordnen, vonListe, speichern, pdf, postenAnlegen, postenBestellt, postenLoeschen, postenZuordnen, termin]) {
    f.mockReset();
    f.mockResolvedValue(undefined);
  }
  anlegen.mockReset();
  anlegen.mockResolvedValue({ art: 'ohneBeleg' });
  beleg.mockReset();
  beleg.mockResolvedValue(BELEG);
  belegTermin.mockClear();
  belegListe.mockReset();
  belegListe.mockResolvedValue({ gesamt: 0, zeilen: [] });
  belegNummern.mockReset();
  belegNummern.mockResolvedValue(new Map([['be1', 'BE-2026-0003'], ['be2', 'BE-2026-0004']]));
  versandListe.mockReset();
  versandListe.mockResolvedValue([]);
  perMail.mockClear();
  // Wie die Datenschicht, wenn alles noch auf dem erwarteten Stand stand (R7-M3).
  alsBestellt.mockImplementation(async (ids: string[]) => ids);
  postenBestellt.mockImplementation(async (ids: string[]) => ids);
  zuordnen.mockImplementation(async (ids: string[]) => ids.length);
  postenZuordnen.mockImplementation(async (ids: string[]) => ids.length);
  postenLoeschen.mockImplementation(async (ids: string[]) => ids.length);
  geliefert.mockImplementation(async (ids: string[]) => ids.length);
  vonListe.mockResolvedValue(true);
  teilLieferung.mockReset();
  teilLieferung.mockResolvedValue(true);
  stornieren.mockReset();
  stornieren.mockResolvedValue(1);
});

/** „Bestellen …“ beim Großhändler — das Fenster (M-9, D3-C6). */
async function bestellFenster() {
  const knopf = await screen.findByRole('button', { name: 'Bestellen …' });
  await waitFor(() => expect(knopf).toBeEnabled());
  await userEvent.click(knopf);
  return screen.findByRole('dialog', { name: 'Bestellen' });
}
/** Das ⋯ im Fenster: PDF und Mailprogramm, ohne zu bestellen. */
async function ohneBestellung(name: RegExp) {
  const f = await bestellFenster();
  await userEvent.click(within(f).getByRole('button', { name: /Bestellung bei/ }));
  return screen.findByRole('menuitem', { name });
}

/** „Geliefert …“ an einer Zeile, dann im Dialog bestätigen (seit M4 mit Menge und Lieferschein). */
async function liefern(knopf: HTMLElement, menge?: string, schein?: string) {
  await userEvent.click(knopf);
  const d = within(await screen.findByRole('dialog', { name: 'Lieferung buchen' }));
  if (menge !== undefined) {
    await userEvent.clear(d.getByLabelText('Geliefert'));
    await userEvent.type(d.getByLabelText('Geliefert'), menge);
  }
  if (schein) await userEvent.type(d.getByLabelText('Lieferschein-Nr. (freiwillig)'), schein);
  await userEvent.click(d.getByRole('button', { name: 'Geliefert' }));
}

describe('Einkaufsliste — zusammengefasst je Großhändler', () => {
  it('macht aus drei Anforderungen EINE Zeile, mit allen Kommissionen', async () => {
    zeige([
      anf({ id: 'a', projectNumber: 'B-2' }),
      anf({ id: 'b', projectNumber: 'B-1' }),
      anf({ id: 'c', projectNumber: 'B-1' }),
    ]);
    const zeile = (await screen.findByText('6 Stk')).closest('li')!;
    expect(zeile).toHaveTextContent('Eckventil 1/2');
    // D3-T16: die Baustelle als Stempel, das Wort „Kommission“ entfällt.
    expect(within(zeile).getByText('B-1')).toHaveClass('nummer');
    expect(within(zeile).getByText('B-2')).toHaveClass('nummer');
    expect(zeile).not.toHaveTextContent('Kommission');
    expect(within(zeile).getByText('EV-12')).toBeInTheDocument();
  });

  it('lässt Lagerware, Geliefertes und Retouren weg', async () => {
    zeige([
      anf({ id: 'a', beschaffung: 'lager', status: 'Abholbereit' }),
      anf({ id: 'b', geliefertAm: Date.now() as never, status: 'Abholbereit' }),
      anf({ id: 'c', transactionType: 'return' }),
    ]);
    expect(await screen.findByText(/Nichts auf der Einkaufsliste/)).toBeInTheDocument();
  });

  it('öffnet die E-Mail an die Bestelladresse, mit Kundennummer und Liste', async () => {
    zeige([anf({ id: 'a' })]);
    // Erst mit dem Katalog (Art.-Nr., Einheit) trägt der Text die volle Zeile.
    // Ohne das Warten hing das Ergebnis davon ab, wer zuerst fertig ist (CI am 24.09.2026).
    await screen.findByText('EV-12');
    const link = await ohneBestellung(/Mailprogramm/);
    const href = link.getAttribute('href')!;
    expect(href.startsWith('mailto:vertreter@holter.test?')).toBe(true);
    const text = decodeURIComponent(href.split('&body=')[1]);
    expect(text).toContain('Kundennummer 4711');
    expect(text).toContain('- 2 Stk × Art.-Nr. EV-12 – Eckventil 1/2 (Kommission B-1)');
    expect(text).toContain('Petra Büro');
  });

  it('sagt, wenn die Bestelladresse fehlt — statt einen leeren Link anzubieten', async () => {
    zeige([anf({ id: 'a', supplierId: 'gh2' })]);
    await screen.findByText(/Eckventil/);
    expect(screen.getByText(/Keine Bestelladresse/)).toBeInTheDocument();
    await ohneBestellung(/PDF ohne Bestellung/);
    expect(screen.queryByRole('menuitem', { name: /Mailprogramm/ })).not.toBeInTheDocument();
  });

  it('erstellt das PDF mit den Zeilen des Großhändlers — ohne zu bestellen', async () => {
    zeige([anf({ id: 'a' })]);
    await userEvent.click(await ohneBestellung(/PDF ohne Bestellung/));
    await waitFor(() => expect(pdf).toHaveBeenCalledTimes(1));
    const o = pdf.mock.calls[0][0] as { grosshaendler: { name: string }; zeilen: { menge: number }[] };
    expect(o.grosshaendler.name).toBe('Holter');
    expect(o.zeilen).toHaveLength(1);
    expect(alsBestellt).not.toHaveBeenCalled();
    expect(anlegen).not.toHaveBeenCalled();
  });
});

describe('Einkaufsliste — bestellt und geliefert', () => {
  it('markiert erst nach der Rückfrage alle Anforderungen dahinter als bestellt', async () => {
    zeige([anf({ id: 'a' }), anf({ id: 'b' })]);
    const dialog = await bestellFenster();
    expect(alsBestellt).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bestellt' }));
    await waitFor(() => expect(alsBestellt).toHaveBeenCalledWith(['a', 'b']));
  });

  // Testbericht 30.09.2026, G32 — „1 Position“ / „2 Positionen“ statt „Position(en)“.
  it('zählt in der Rückfrage Positionen in Einzahl und Mehrzahl (G32)', async () => {
    zeige([anf({ id: 'a' }), anf({ id: 'b', materialId: 'm2', materialName: 'Kupferrohr 15' })]);
    const dialog = await bestellFenster();
    expect(dialog).toHaveTextContent('2 Positionen bei Holter.');
    expect(dialog).not.toHaveTextContent('Position(en)');
  });

  it('Gegenprobe: zwei Anforderungen auf denselben Artikel sind „1 Position“ (G32)', async () => {
    zeige([anf({ id: 'a' }), anf({ id: 'b' })]);
    expect(await bestellFenster()).toHaveTextContent('1 Position bei Holter.');
  });

  it('bucht „Geliefert“ je Anforderung — und „Alles geliefert“ für alle', async () => {
    const jetzt = Date.now() as never;
    zeige([anf({ id: 'a', bestelltAm: jetzt }), anf({ id: 'b', bestelltAm: jetzt })]);
    const knoepfe = await screen.findAllByRole('button', { name: 'Geliefert …' });
    await liefern(knoepfe[0]);
    await waitFor(() => expect(teilLieferung).toHaveBeenCalledWith('a', 2, 2, '', undefined));
    await userEvent.click(screen.getByRole('button', { name: 'Alles geliefert …' }));
    const d = within(await screen.findByRole('dialog', { name: 'Alles geliefert?' }));
    await userEvent.type(d.getByLabelText('Lieferschein-Nr. (freiwillig)'), 'LS-1');
    await userEvent.click(d.getByRole('button', { name: 'Alles geliefert' }));
    await waitFor(() => expect(geliefert).toHaveBeenLastCalledWith(['a', 'b'], undefined, 'LS-1'));
  });

  it('nimmt eine Zeile samt aller Anforderungen von der Liste', async () => {
    zeige([anf({ id: 'a' }), anf({ id: 'b' })]);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Eckventil 1/2 von der Einkaufsliste nehmen' }),
    );
    await waitFor(() => expect(vonListe).toHaveBeenCalledTimes(2));
    expect(vonListe.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
  });

  it('zeigt einen Serverfehler, statt ihn zu verschlucken', async () => {
    teilLieferung.mockRejectedValueOnce(new Error('Keine Berechtigung'));
    zeige([anf({ id: 'a', bestelltAm: Date.now() as never })]);
    await liefern(await screen.findByRole('button', { name: 'Geliefert …' }));
    expect(await screen.findByText(/Keine Berechtigung/)).toBeInTheDocument();
  });
});

/*
  RUNDE 7, R7-M3 (P0-29, T081, Altbefund F23): zwei Tabs bestellen denselben
  Posten — der veraltete meldete „Als bestellt markiert“, obwohl er nichts
  mehr geändert hatte. Die Datenschicht ändert nur, was noch unbestellt ist,
  und sagt, was sie getroffen hat.
*/
describe('Einkaufsliste — kein Erfolg für einen veralteten Stand (R7-M3)', () => {
  async function bestellen(datum?: string) {
    const dialog = await bestellFenster();
    if (datum) await userEvent.type(within(dialog).getByLabelText('Erwarteter Liefertermin (freiwillig)'), datum);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bestellt' }));
  }

  it('schon von jemand anderem bestellt: Hinweis statt Erfolg, und die Liste wird neu geholt', async () => {
    alsBestellt.mockResolvedValueOnce([]);
    zeige([anf({ id: 'a' })]);
    await bestellen();
    expect(await screen.findByText('Inzwischen von jemand anderem bestellt — die Liste zeigt jetzt den neuen Stand.')).toBeInTheDocument();
    expect(screen.queryByText('Als bestellt markiert')).not.toBeInTheDocument();
    expect(veraltet).toHaveBeenCalledTimes(1);
  });

  it('teilweise: nennt den Rest — und setzt den Liefertermin nur an den selbst bestellten Zeilen', async () => {
    alsBestellt.mockResolvedValueOnce(['a']);
    zeige([anf({ id: 'a' }), anf({ id: 'b', materialId: 'm2', materialName: 'Kupferrohr 15' })]);
    await bestellen('2099-11-20');
    expect(await screen.findByText('1 als bestellt markiert — 1 hatte inzwischen jemand anderes bestellt.')).toBeInTheDocument();
    expect(termin).toHaveBeenCalledWith(['a'], [], '2099-11-20');
  });

  it('Gegenprobe: nichts mehr bestellt — dann auch kein Liefertermin', async () => {
    alsBestellt.mockResolvedValueOnce([]);
    zeige([anf({ id: 'a' })]);
    await bestellen('2099-11-20');
    await screen.findByText(/Inzwischen von jemand anderem bestellt/);
    expect(termin).not.toHaveBeenCalled();
  });

  it('gleich geblieben: alles getroffen — Erfolg wie bisher, nichts neu geholt', async () => {
    zeige([anf({ id: 'a' })]);
    await bestellen();
    expect(await screen.findByText('Als bestellt markiert')).toBeInTheDocument();
    expect(veraltet).not.toHaveBeenCalled();
  });

  it('„Geliefert“, das schon gebucht war: Hinweis statt „ist da“', async () => {
    teilLieferung.mockResolvedValueOnce(false);
    zeige([anf({ id: 'a', bestelltAm: Date.now() as never })]);
    await liefern(await screen.findByRole('button', { name: 'Geliefert …' }));
    expect(await screen.findByText('Inzwischen schon gebucht oder geändert — die Liste zeigt jetzt den neuen Stand.')).toBeInTheDocument();
    expect(screen.queryByText(/ist da — abholbereit/)).not.toBeInTheDocument();
  });

  it('„von der Liste nehmen“, das schon bestellt war: Hinweis statt „wieder offen“', async () => {
    vonListe.mockResolvedValue(false);
    zeige([anf({ id: 'a' })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eckventil 1/2 von der Einkaufsliste nehmen' }));
    expect(await screen.findByText(/Inzwischen von jemand anderem bestellt oder von der Liste genommen/)).toBeInTheDocument();
    expect(screen.queryByText(/Anforderungen wieder offen/)).not.toBeInTheDocument();
  });

  it('Zuordnen, das schon jemand erledigt hat: Hinweis statt „zugeordnet“', async () => {
    zuordnen.mockResolvedValueOnce(0);
    zeige([anf({ id: 'a', supplierId: null })]);
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Großhändler für Eckventil 1/2' }), 'gh2');
    expect(await screen.findByText(/Inzwischen von jemand anderem zugeordnet/)).toBeInTheDocument();
  });
});

describe('Einkaufsliste — ohne Großhändler', () => {
  it('lässt erst zuordnen, dann bestellen', async () => {
    zeige([anf({ id: 'a', supplierId: null }), anf({ id: 'b', supplierId: null })]);
    expect(await screen.findByText('Ohne Großhändler')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bestellen …' })).not.toBeInTheDocument();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Großhändler für Eckventil 1/2' }),
      'gh2',
    );
    await waitFor(() => expect(zuordnen).toHaveBeenCalledWith(['a', 'b'], 'gh2'));
  });
});

describe('Einkaufsliste — die Großhändler pflegen', () => {
  it('legt einen Großhändler an und meldet es nach oben', async () => {
    const geaendert = zeige([], []);
    await userEvent.click(await screen.findByRole('button', { name: 'Großhändler anlegen' }));
    await userEvent.type(screen.getByLabelText(/^Name/), 'Holter');
    await userEvent.type(screen.getByLabelText('Bestelladresse (E-Mail)'), 'bestellung@holter.test');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(speichern).toHaveBeenCalledWith('perl', null, expect.objectContaining({
        name: 'Holter', bestellEmail: 'bestellung@holter.test',
      }), expect.any(String)),
    );
    expect(geaendert).toHaveBeenCalled();
  });

  it('ein zweiter Versuch trägt dieselbe Kennung, der nächste Großhändler eine neue (24.12.2026)', async () => {
    speichern.mockClear();
    speichern.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige([], []);
    for (const [name, versuche] of [['Holter', 2], ['Frauenthal', 1]] as const) {
      await userEvent.click(await screen.findByRole('button', { name: 'Großhändler anlegen' }));
      await userEvent.type(screen.getByLabelText(/^Name/), name);
      for (let i = 0; i < versuche; i += 1) {
        await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
        if (i < versuche - 1) expect(await screen.findByRole('alert')).toHaveTextContent(/Keine Verbindung/);
      }
    }
    await waitFor(() => expect(speichern).toHaveBeenCalledTimes(3));
    const [eins, zwei, drei] = speichern.mock.calls.map((c: unknown[]) => c[3]);
    expect(eins).toMatch(/^[0-9a-f-]{36}$/);
    expect(zwei).toBe(eins);
    expect(drei).not.toBe(eins);
  });

  it('lehnt eine Bestelladresse ab, die keine E-Mail ist', async () => {
    zeige([], []);
    await userEvent.click(await screen.findByRole('button', { name: 'Großhändler anlegen' }));
    await userEvent.type(screen.getByLabelText(/^Name/), 'Holter');
    await userEvent.type(screen.getByLabelText('Bestelladresse (E-Mail)'), 'holter');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/keine|nicht wie eine E-Mail/);
    expect(speichern).not.toHaveBeenCalled();
  });
});

describe('Einkaufsliste — eigenes Material des Büros', () => {
  it('zeigt eine Menge nie im Stempel — der gehört Nummern', async () => {
    zeige([
      // Zu bestellen, noch ohne Großhändler (mit der Auswahl daneben), schon bestellt.
      anf({ id: 'a' }),
      anf({ id: 'b', supplierId: undefined }),
      anf({ id: 'c', bestelltAm: '2026-12-01T08:00:00Z' as never }),
    ]);
    const mengen = await screen.findAllByText('2 Stk');
    expect(mengen).toHaveLength(3);
    for (const m of mengen) expect(m.closest('.zeile-nr')).toBeNull();
  });

  it('steht mit der Anforderung in EINER Zeile, Kommission „Lager“', async () => {
    zeige([anf({ id: 'a', projectNumber: 'B-1' })], undefined, [posten({ id: 'p1' })]);
    const zeile = (await screen.findByText('12 Stk')).closest('li')!;
    expect(zeile).toHaveTextContent('Eckventil 1/2');
    expect(within(zeile).getByText('B-1')).toBeInTheDocument();
    expect(zeile).toHaveTextContent('Lager');
  });

  it('zeigt freies Material mit seiner Einheit und schickt es mit auf die Mail', async () => {
    zeige([], undefined, [posten({ id: 'p1', materialId: null, materialName: 'Kupferrohr 15', menge: 25, einheit: 'm' })]);
    expect((await screen.findByText('25 m')).closest('li')).toHaveTextContent('Kupferrohr 15');
    const href = (await ohneBestellung(/Mailprogramm/)).getAttribute('href')!;
    expect(decodeURIComponent(href.split('&body=')[1])).toContain('- 25 m × Kupferrohr 15 (Kommission Lager)');
  });

  it('markiert Anforderungen UND eigene Posten als bestellt', async () => {
    zeige([anf({ id: 'a' })], undefined, [posten({ id: 'p1' })]);
    await userEvent.click(within(await bestellFenster()).getByRole('button', { name: 'Bestellt' }));
    await waitFor(() => expect(postenBestellt).toHaveBeenCalledWith(['p1']));
    expect(alsBestellt).toHaveBeenCalledWith(['a']);
    expect(lagerGeaendert).toHaveBeenCalled();
  });

  it('nimmt eine Zeile von der Liste: Anforderung wieder offen, eigener Posten gelöscht', async () => {
    zeige([anf({ id: 'a' })], undefined, [posten({ id: 'p1' })]);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Eckventil 1/2 von der Einkaufsliste nehmen' }),
    );
    await waitFor(() => expect(postenLoeschen).toHaveBeenCalledWith(['p1']));
    expect(vonListe).toHaveBeenCalledWith('a');
  });

  it('ordnet eigene Posten ohne Großhändler mit zu', async () => {
    zeige([], undefined, [posten({ id: 'p1', supplierId: null })]);
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Großhändler für Eckventil 1/2' }),
      'gh2',
    );
    await waitFor(() => expect(postenZuordnen).toHaveBeenCalledWith(['p1'], 'gh2'));
  });

  it('bucht einen bestellten Posten als geliefert — „im Lager“, nicht „abholbereit“', async () => {
    zeige([], undefined, [posten({ id: 'p1', bestelltAm: Date.now() as never, notiz: 'Regal 3' })]);
    expect(await screen.findByText(/fürs Lager · Regal 3/)).toBeInTheDocument();
    await liefern(screen.getByRole('button', { name: 'Geliefert …' }));
    await waitFor(() => expect(teilLieferung).toHaveBeenCalledWith('p1', 10, 10, '', undefined));
    expect(await screen.findByText(/ist da — im Lager/)).toBeInTheDocument();
  });
});

/*
  M4 (16.11.2026): „Bestellt“ war nicht rücknehmbar, „Geliefert“ alles oder
  nichts, und die Lieferschein-Nr. kannte nur der Wareneingang im Lager.
*/
describe('Einkaufsliste — Storno und Teillieferung (M4)', () => {
  it('Teillieferung: 6 von 10 mit Lieferschein-Nr. — der Rest bleibt bestellt', async () => {
    zeige([anf({ id: 'a', quantity: 10, bestelltAm: Date.now() as never })]);
    await liefern(await screen.findByRole('button', { name: 'Geliefert …' }), '6', 'LS-4711');
    await waitFor(() => expect(teilLieferung).toHaveBeenCalledWith('a', 6, 10, 'LS-4711', undefined));
    expect(await screen.findByText(/geliefert — der Rest bleibt bestellt/)).toBeInTheDocument();
  });

  it('mehr als bestellt geht hier nicht — der Knopf bleibt gesperrt', async () => {
    zeige([anf({ id: 'a', quantity: 10, bestelltAm: Date.now() as never })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Geliefert …' }));
    const d = within(await screen.findByRole('dialog', { name: 'Lieferung buchen' }));
    await userEvent.clear(d.getByLabelText('Geliefert'));
    await userEvent.type(d.getByLabelText('Geliefert'), '12');
    expect(d.getByRole('button', { name: 'Geliefert' })).toBeDisabled();
  });

  it('stornieren nur mit Grund — danach wieder unter „Zu bestellen“', async () => {
    zeige([anf({ id: 'a', bestelltAm: Date.now() as never })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Stornieren …' }));
    const d = within(await screen.findByRole('dialog', { name: 'Bestellung stornieren?' }));
    expect(d.getByRole('button', { name: 'Stornieren' })).toBeDisabled();
    await userEvent.type(d.getByLabelText('Grund'), 'Großhändler kann nicht liefern');
    await userEvent.click(d.getByRole('button', { name: 'Stornieren' }));
    await waitFor(() => expect(stornieren).toHaveBeenCalledWith(['a'], 'Großhändler kann nicht liefern'));
  });

  it('eine stornierte Zeile sagt unter „Zu bestellen“, warum sie wieder da ist', async () => {
    zeige([anf({ id: 'a', bestellungStorniertAm: Date.parse('2026-11-16T10:00:00Z'), bestellungStornoGrund: 'nicht lieferbar' })]);
    expect(await screen.findByText(/storniert 16\.11\.2026: nicht lieferbar/)).toBeInTheDocument();
  });
});

describe('Einkaufsliste — Material dazusetzen', () => {
  const KATALOGARTIKEL = { id: 'm1', companyId: 'perl', name: 'Eckventil 1/2', articleNumber: 'EV-12', unit: 'Stk', stock: 0 };

  it('sucht im Katalog, übernimmt Einheit und vorgeschlagenen Großhändler', async () => {
    suchen.mockResolvedValue([KATALOGARTIKEL]);
    vorschlag.mockResolvedValue('gh1');
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    await userEvent.type(screen.getByLabelText(/^Artikel/), 'Eck');
    await userEvent.click(await screen.findByRole('button', { name: /Eckventil 1\/2/ }));
    await waitFor(() => expect(screen.getByLabelText('Großhändler')).toHaveValue('gh1'));
    expect(screen.getByLabelText('Einheit')).toHaveValue('Stk');
    await userEvent.clear(screen.getByLabelText(/^Menge/));
    await userEvent.type(screen.getByLabelText(/^Menge/), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    await waitFor(() =>
      expect(postenAnlegen).toHaveBeenCalledWith('perl', expect.objectContaining({
        materialId: 'm1', materialName: 'Eckventil 1/2', menge: 12, einheit: 'Stk',
        supplierId: 'gh1', angelegtVonUid: 'u-vera',
      }), expect.any(String)),
    );
    expect(suchen).toHaveBeenCalledWith('perl', 'Eck');
    expect(lagerGeaendert).toHaveBeenCalled();
  });

  it('nimmt freien Text, wenn der Katalog nichts findet', async () => {
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    await userEvent.type(screen.getByLabelText(/^Artikel/), 'Sonderteil XY');
    expect(await screen.findByText(/Nicht im Katalog/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Einheit'), 'Stk'); // feste Auswahl seit U5
    await userEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    await waitFor(() =>
      expect(postenAnlegen).toHaveBeenCalledWith('perl', expect.objectContaining({
        materialId: null, materialName: 'Sonderteil XY', menge: 1, supplierId: null,
      }), expect.any(String)),
    );
  });

  it('wählt den einzigen Großhändler vor — wie bei „Nicht auf Lager“', async () => {
    // Prüflauf 24.09.2026, L6: sonst landete die Zeile unter „Ohne Grosshändler".
    zeige([], [HOLTER]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    expect(screen.getByLabelText('Großhändler')).toHaveValue('gh1');
  });

  it('wählt bei mehreren Großhändlern nichts vor', async () => {
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    expect(screen.getByLabelText('Großhändler')).toHaveValue('');
  });

  it('weist eine Menge von null ab und legt nichts an', async () => {
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    await userEvent.type(screen.getByLabelText(/^Artikel/), 'Muffe');
    await userEvent.clear(screen.getByLabelText(/^Menge/));
    await userEvent.type(screen.getByLabelText(/^Menge/), '0');
    await userEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('größer als null');
    expect(postenAnlegen).not.toHaveBeenCalled();
  });
});

/*
  M03a: BESTELLT WIRD MIT DER NUMMER DES GROSSHÄNDLERS. Ist einem Artikel ein
  zweiter Großhändler als „derselbe Artikel“ zugeordnet, führt der ihn unter
  seiner eigenen Nummer; die des Stammartikels gehört dem ersten. Und der
  Grund des Vorschlags („günstigster“) steht nur für wen Einkaufspreise
  sieht. GEGENPROBE: ohne die Änderung trägt die Zeile bei Frauenthal die
  Nummer EV-12 von Holter, und kein Grund steht da.
*/
describe('Einkaufsliste — Nummer des Großhändlers und Grund des Vorschlags (M03a)', () => {
  it('bei jedem Großhändler seine Nummer — ohne eigene die des Stammartikels', async () => {
    nummern.mockResolvedValue(new Map([['m1|gh2', 'FR-77']]));
    zeige([anf({ id: 'a', supplierId: 'gh1' }), anf({ id: 'b', supplierId: 'gh2' })]);
    expect(await screen.findByText('FR-77')).toBeInTheDocument();
    expect(screen.getByText('EV-12')).toBeInTheDocument();
    expect(nummern).toHaveBeenCalledWith('perl', ['m1']);
  });

  it('die Nummer des Großhändlers geht auf PDF und E-Mail', async () => {
    nummern.mockResolvedValue(new Map([['m1|gh1', 'HO-55']]));
    zeige([anf({ id: 'a' })]);
    await screen.findByText('HO-55');
    const href = (await ohneBestellung(/Mailprogramm/)).getAttribute('href')!;
    expect(decodeURIComponent(href.split('&body=')[1])).toContain('Art.-Nr. HO-55 – Eckventil 1/2');
    await userEvent.click(screen.getByRole('menuitem', { name: /PDF ohne Bestellung/ }));
    await waitFor(() => expect(pdf).toHaveBeenCalledTimes(1));
    expect((pdf.mock.calls[0][0] as { zeilen: { artikelnummer?: string }[] }).zeilen[0].artikelnummer).toBe('HO-55');
  });

  const ARTIKEL = { id: 'm1', companyId: 'perl', name: 'Eckventil 1/2', articleNumber: 'EV-12', unit: 'Stk', stock: 0 };

  it('nennt den Grund des Vorschlags, wo die Rolle Einkaufspreise sieht', async () => {
    suchen.mockResolvedValue([ARTIKEL]);
    vorschlag.mockResolvedValue('gh2');
    vorschlagGrund.mockResolvedValue({ supplierId: 'gh2', grund: 'guenstigster', einkaufspreis: 9.9, stand: '2026-11-01' });
    zeige([], [HOLTER, FRAUENTHAL], [], true);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    await userEvent.type(screen.getByLabelText(/^Artikel/), 'Eck');
    await userEvent.click(await screen.findByRole('button', { name: /Eckventil 1\/2/ }));
    expect(await screen.findByText(/Vorgeschlagen: günstigster vergleichbarer Einkaufspreis/)).toHaveTextContent('Stand 01.11.2026');
    // Wählt der Mensch einen anderen, ist es nicht mehr der Vorschlag — der Grund geht.
    await userEvent.selectOptions(screen.getByLabelText('Großhändler'), 'gh1');
    expect(screen.queryByTestId('vorschlag-grund')).toBeNull();
  });

  it('ohne das Recht kein Grund und keine Abfrage — die Einkaufsliste bleibt preisfrei', async () => {
    suchen.mockResolvedValue([ARTIKEL]);
    vorschlag.mockResolvedValue('gh2');
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    await userEvent.type(screen.getByLabelText(/^Artikel/), 'Eck');
    await userEvent.click(await screen.findByRole('button', { name: /Eckventil 1\/2/ }));
    await waitFor(() => expect(screen.getByLabelText('Großhändler')).toHaveValue('gh2'));
    expect(screen.queryByTestId('vorschlag-grund')).toBeNull();
    expect(vorschlagGrund).not.toHaveBeenCalled();
  });
});

/*
  M-4 und N-M-1 (Durchsicht 23.11.2026, Paket 6): ein Posten mit
  Katalogartikel trägt dessen Einheit; trägt ein Altposten (oder ein freier
  Posten mit dem Namen eines Artikels) eine andere, fragt „Geliefert“ die
  Menge in der Einheit des Artikels. Gegenprobe: am Stand davor ist das
  Feld „Einheit“ frei wählbar, und „Geliefert“ bucht ohne Frage (rot).
*/
describe('Einkaufsliste — Einheit des Artikels (M-4, N-M-1)', () => {
  const MIT_VE = { id: 'm1', companyId: 'perl', name: 'Eckventil 1/2', articleNumber: 'EV-12', unit: 'Stk', stock: 0, verpackungseinheit: 10 };

  it('mit Katalogartikel ist die Einheit gesperrt — darunter die Packungen', async () => {
    suchen.mockResolvedValue([MIT_VE]);
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    await userEvent.type(screen.getByLabelText(/^Artikel/), 'Eck');
    await userEvent.click(await screen.findByRole('button', { name: /Eckventil 1\/2/ }));
    const feld = await screen.findByLabelText('Einheit');
    expect(feld).toHaveValue('Stk');
    expect(feld).toBeDisabled();
    await userEvent.clear(screen.getByLabelText(/^Menge/));
    await userEvent.type(screen.getByLabelText(/^Menge/), '20');
    expect(screen.getByText('= 2 Packungen zu 10 Stk')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    await waitFor(() => expect(postenAnlegen).toHaveBeenCalledWith('perl', expect.objectContaining({ menge: 20, einheit: 'Stk' }), expect.any(String)));
  });

  it('Gleichbleiben: ohne Katalogartikel bleibt die Einheit frei wählbar', async () => {
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
    await userEvent.type(screen.getByLabelText(/^Artikel/), 'Sonderteil');
    expect(screen.getByLabelText('Einheit')).not.toBeDisabled();
  });

  it('Altposten „2 Pkg“ am Artikel in Stk: „Geliefert“ fragt die Stück und schickt sie mit', async () => {
    zeige([], undefined, [posten({ id: 'p1', menge: 2, einheit: 'Pkg', bestelltAm: Date.now() as never })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Geliefert …' }));
    const d = within(await screen.findByRole('dialog', { name: 'Lieferung buchen' }));
    expect(d.getByText(/der Artikel zählt in Stk/)).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Geliefert' })).toBeDisabled();
    await userEvent.type(d.getByLabelText('Ins Lager in Stk'), '2,5');
    expect(d.getByRole('button', { name: 'Geliefert' })).toBeDisabled();
    await userEvent.clear(d.getByLabelText('Ins Lager in Stk'));
    await userEvent.type(d.getByLabelText('Ins Lager in Stk'), '20');
    await userEvent.click(d.getByRole('button', { name: 'Geliefert' }));
    await waitFor(() => expect(teilLieferung).toHaveBeenCalledWith('p1', 2, 2, '', undefined, 20));
  });

  it('„Alles geliefert“ fragt die Stück je abweichendem Posten', async () => {
    const jetzt = Date.now() as never;
    zeige([anf({ id: 'a', bestelltAm: jetzt })], undefined, [posten({ id: 'p1', menge: 2, einheit: 'Pkg', bestelltAm: jetzt })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Alles geliefert …' }));
    const d = within(await screen.findByRole('dialog', { name: 'Alles geliefert?' }));
    expect(d.getByRole('button', { name: 'Alles geliefert' })).toBeDisabled();
    await userEvent.type(d.getByLabelText('Ins Lager in Stk'), '20');
    await userEvent.click(d.getByRole('button', { name: 'Alles geliefert' }));
    await waitFor(() => expect(geliefert).toHaveBeenLastCalledWith(['a', 'p1'], undefined, '', { p1: 20 }));
  });

  /*
    VORBELEGUNG (M-4, Paket 25). GEGENPROBE: am Stand davor ist das Feld leer,
    auch wenn der Katalog die Packung kennt.
  */
  it('kennt der Artikel seine Packung, steht der Vorschlag im Feld und zieht mit der Teilmenge mit', async () => {
    katalogMap.mockResolvedValue(new Map([['m1', { articleNumber: 'EV-12', unit: 'Stk', verpackungseinheit: 10 }]]));
    const jetzt = Date.now() as never;
    zeige([], undefined, [
      posten({ id: 'p1', menge: 2, einheit: 'Pkg', bestelltAm: jetzt }),
      posten({ id: 'p2', menge: 3, einheit: 'm', bestelltAm: jetzt }),
    ]);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Geliefert …' }))[0]!);
    const d = within(await screen.findByRole('dialog', { name: 'Lieferung buchen' }));
    const feld = d.getByLabelText('Ins Lager in Stk');
    await waitFor(() => expect(feld).toHaveValue('20'));
    expect(d.getByText(/Vorgeschlagen mit 10 Stk je Packung laut Katalog/)).toBeInTheDocument();
    await userEvent.clear(d.getByLabelText('Geliefert'));
    await userEvent.type(d.getByLabelText('Geliefert'), '1');
    expect(feld).toHaveValue('10');
    await userEvent.type(feld, '{backspace}2');
    expect(d.queryByText(/Vorgeschlagen/)).toBeNull();
    await userEvent.click(d.getByRole('button', { name: 'Geliefert' }));
    await waitFor(() => expect(teilLieferung).toHaveBeenCalledWith('p1', 1, 2, '', undefined, 12));

    // „Alles geliefert“: Vorschlag, wo er stimmt — bei „3 m“ wird nicht geraten.
    await userEvent.click(await screen.findByRole('button', { name: 'Alles geliefert …' }));
    const alle = within(await screen.findByRole('dialog', { name: 'Alles geliefert?' }));
    const felder = alle.getAllByLabelText('Ins Lager in Stk');
    expect(felder.map((f) => (f as HTMLInputElement).value)).toEqual(['20', '']);
    await userEvent.type(felder[1]!, '5');
    await userEvent.click(alle.getByRole('button', { name: 'Alles geliefert' }));
    await waitFor(() => expect(geliefert).toHaveBeenLastCalledWith(['p1', 'p2'], undefined, '', { p1: 20, p2: 5 }));
  });

  it('N-M-1: ein freier Posten „3 Pkg Pressfitting 15“ — der Name gehört einem Artikel in Stk', async () => {
    nachNamen.mockResolvedValueOnce([{ id: 'm9', name: 'Pressfitting 15', unit: 'Stk' }]);
    zeige([], undefined, [posten({ id: 'p2', materialId: null, materialName: 'Pressfitting 15', menge: 3, einheit: 'Pkg', bestelltAm: Date.now() as never })]);
    await waitFor(() => expect(nachNamen).toHaveBeenCalledWith('perl', ['Pressfitting 15']));
    await userEvent.click(await screen.findByRole('button', { name: 'Geliefert …' }));
    const d = within(await screen.findByRole('dialog', { name: 'Lieferung buchen' }));
    await userEvent.type(await d.findByLabelText('Ins Lager in Stk'), '30');
    await userEvent.click(d.getByRole('button', { name: 'Geliefert' }));
    await waitFor(() => expect(teilLieferung).toHaveBeenCalledWith('p2', 3, 3, '', undefined, 30));
  });

  it('Gleichbleiben: derselbe Posten in der Einheit des Artikels bucht ohne Frage', async () => {
    zeige([], undefined, [posten({ id: 'p3', menge: 4, einheit: 'Stk', bestelltAm: Date.now() as never })]);
    await liefern(await screen.findByRole('button', { name: 'Geliefert …' }));
    await waitFor(() => expect(teilLieferung).toHaveBeenCalledWith('p3', 4, 4, '', undefined));
  });
});

/*
  ZWEITER VERSUCH NACH VERLORENER ANTWORT (Prüfung 24.12.2026, Material, Fund 9):
  dieselbe Kennung, bis der Eintrag angekommen oder das Formular verworfen ist.
  GEGENPROBE (gesehen, am Code von vorher): keine Kennung, also zwei Einträge.
*/
describe('Material dazusetzen — die Kennung', () => {
  it('bleibt beim zweiten Versuch und ist beim nächsten Posten eine neue', async () => {
    postenAnlegen.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige([]);
    const eintragen = async (name: string) => {
      await userEvent.click(await screen.findByRole('button', { name: 'Eigenes Material dazusetzen' }));
      await userEvent.type(screen.getByLabelText(/^Artikel/), name);
      await userEvent.selectOptions(screen.getByLabelText('Einheit'), 'Stk');
      await userEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    };
    await eintragen('Sonderteil XY');
    await screen.findByText(/Keine Verbindung/);
    await userEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    await waitFor(() => expect(postenAnlegen).toHaveBeenCalledTimes(2));
    await eintragen('Sonderteil Z');
    await waitFor(() => expect(postenAnlegen).toHaveBeenCalledTimes(3));
    const [a, b, c] = postenAnlegen.mock.calls.map((x) => x[2] as string);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });
});

/*
  M-9 (Paket 25): DIE BESTELLUNG ALS BELEG. Gegenprobe: am Stand davor gibt es
  „Bestellen …“, den Beleg, seine Nummer und die Liste nicht (alles rot).
*/
describe('Einkaufsliste — die Bestellung als Beleg (M-9)', () => {
  it('„Bestellt“ legt den Beleg mit Lieferort und Terminen an und öffnet ihn', async () => {
    anlegen.mockResolvedValue({ art: 'bestellt', id: 'be1', nummer: 'BE-2026-0003' });
    zeige([anf({ id: 'a' })], undefined, [posten({ id: 'p1' })]);
    await screen.findByText('EV-12');
    const f = within(await bestellFenster());
    await waitFor(() => expect(f.getByLabelText('Anschrift des Lagers')).toHaveValue('Hauptstraße 1, 1010 Wien'));
    await userEvent.click(f.getByRole('button', { name: 'Baustelle' }));
    // Alles für eine Baustelle: ihre Anschrift ist der Vorschlag.
    await waitFor(() => expect(f.getByRole('textbox', { name: /^Baustelle/ })).toHaveValue('B-1, Ringstraße 9, 4020 Linz'));
    await userEvent.type(f.getByLabelText('Wunschtermin (freiwillig)'), '2099-01-05');
    await userEvent.type(f.getByLabelText('Erwarteter Liefertermin (freiwillig)'), '2099-01-07');
    await userEvent.click(f.getByRole('button', { name: 'Bestellt' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalledTimes(1));
    expect(anlegen.mock.calls[0][0]).toMatchObject({
      vorgang: expect.stringMatching(/^[0-9a-f-]{36}$/), supplierId: 'gh1', lieferort: 'baustelle',
      lieferortText: 'B-1, Ringstraße 9, 4020 Linz', wunschtermin: '2099-01-05', liefertermin: '2099-01-07',
      zeilen: [expect.objectContaining({ menge: 12, anforderungen: ['a'], posten: ['p1'] })],
    });
    expect(alsBestellt).not.toHaveBeenCalled();
    const d = await screen.findByRole('dialog', { name: 'Bestellung BE-2026-0003' });
    expect(d).toHaveTextContent('Lager, Lagerweg 3');
    expect(d).toHaveTextContent('5 Stk noch offen');
    expect(d).toHaveTextContent('storniert 3 Stk: nicht lieferbar');
  });

  it('bestellt wird erst, wenn die Artikelnummern da sind — auf dem Beleg kämen sie nie mehr nach', async () => {
    let fertig: (k: unknown) => void = () => undefined;
    katalogMap.mockReturnValueOnce(new Promise((ok) => { fertig = ok; }) as never);
    zeige([anf({ id: 'a' })]);
    const knopf = await screen.findByRole('button', { name: 'Bestellen …' });
    expect(knopf).toBeDisabled();
    await act(async () => fertig(new Map([['m1', { articleNumber: 'EV-12', unit: 'Stk' }]])));
    await waitFor(() => expect(knopf).toBeEnabled());
  });

  it('ohne Baustelle keine Lieferung dorthin; eine überholte Liste bestellt nichts', async () => {
    anlegen.mockResolvedValue({ art: 'veraltet' });
    zeige([anf({ id: 'a', projectNumber: 'B-1' }), anf({ id: 'b', projectNumber: 'B-2' })]);
    const f = within(await bestellFenster());
    await userEvent.click(f.getByRole('button', { name: 'Baustelle' }));
    await userEvent.type(f.getByRole('textbox', { name: /^Baustelle/ }), ' ');
    await userEvent.click(f.getByRole('button', { name: 'Bestellt' }));
    expect(await f.findByRole('alert')).toHaveTextContent('An welche Baustelle');
    expect(anlegen).not.toHaveBeenCalled();
    await userEvent.click(f.getByRole('button', { name: 'Lager' }));
    await userEvent.click(f.getByRole('button', { name: 'Bestellt' }));
    expect(await screen.findByText(/bestellt ist nichts/)).toBeInTheDocument();
    expect(veraltet).toHaveBeenCalled();
  });

  it('ein zweiter Versuch nach verlorener Antwort trägt dieselbe Kennung, eine geänderte Bestellung eine neue', async () => {
    anlegen.mockRejectedValue(new Error('Failed to fetch'));
    zeige([anf({ id: 'a' })]);
    await screen.findByText('EV-12');
    const f = within(await bestellFenster());
    await waitFor(() => expect(f.getByLabelText('Anschrift des Lagers')).not.toHaveValue(''));
    const nochmal = async (n: number) => {
      await userEvent.click(f.getByRole('button', { name: 'Bestellt' }));
      await waitFor(() => expect(anlegen).toHaveBeenCalledTimes(n));
      expect(await f.findByRole('alert')).toBeInTheDocument();
    };
    await nochmal(1);
    await nochmal(2);
    await userEvent.type(f.getByLabelText('Wunschtermin (freiwillig)'), '2099-01-05');
    await nochmal(3);
    const [x, y, z] = anlegen.mock.calls.map((c) => (c[0] as { vorgang: string }).vorgang);
    expect(y).toBe(x);
    expect(z).not.toBe(x);
  });

  it('bestellte Zeilen stehen unter ihrer Bestellung, ohne Beleg wie bisher; Überfälliges zuerst und mit Zeichen (D3-16)', async () => {
    const am = Date.parse('2026-11-22T09:00:00Z') as never;
    zeige([
      anf({ id: 'alt', materialName: 'Altes Rohr', materialId: '', bestelltAm: am }),
      anf({ id: 'a', materialName: 'Pünktlich', materialId: '', bestelltAm: am, bestellungId: 'be1', liefertermin: '2099-01-01' }),
      anf({ id: 'b', materialName: 'Zu spät', materialId: '', bestelltAm: am, bestellungId: 'be2', liefertermin: '2020-01-01' }),
      anf({ id: 'c', materialName: 'Daneben', materialId: '', bestelltAm: am, bestellungId: 'be1' }),
    ]);
    await screen.findByText('BE-2026-0003');
    const namen = screen.getAllByRole('button', { name: 'Geliefert …' }).map((k) => k.closest('li')!.textContent!);
    expect(namen.map((t) => /^(Altes Rohr|Pünktlich|Zu spät|Daneben)/.exec(t)?.[1])).toEqual(['Zu spät', 'Altes Rohr', 'Pünktlich', 'Daneben']);
    const marken = screen.getAllByText(/überschritten/);
    expect(marken).toHaveLength(1);
    expect(marken[0]).toHaveClass('stand-fehl');
    // Das Datum steht einmal: an der Bestellung, bei Altzeilen in der Zeile.
    expect(namen[1]).toContain('bestellt 22.11.');
    expect(namen[2]).not.toContain('bestellt 22.11.');
    // „Geliefert …“, „Stornieren …“ und „Termin“ bleiben in der Zeile (E-W1).
    expect(screen.getAllByRole('button', { name: 'Stornieren …' })).toHaveLength(4);
    expect(screen.getAllByRole('button', { name: /^Termin/ })).toHaveLength(4);
  });

  it('aus dem Beleg: PDF mit Nummer, Mailprogramm mit vollem Text, Versand über „Belege per Mail“, ein Termin für alles', async () => {
    belegListe.mockResolvedValue({ gesamt: 1, zeilen: [{ id: 'be1', nummer: 'BE-2026-0003', lieferant: 'Holter', bestelltAm: BELEG.bestelltAm,
      besteller: 'Petra Büro', bestaetigterTermin: null, positionen: 1, offen: 1, storniert: 0 }] });
    zeige([]);
    const zeile = (await screen.findByText('BE-2026-0003')).closest('li')!;
    expect(zeile).toHaveTextContent('1 von 1 offen');
    await userEvent.click(within(zeile).getByRole('button'));
    const d = within(await screen.findByRole('dialog', { name: 'Bestellung BE-2026-0003' }));
    await userEvent.click(d.getByRole('button', { name: 'PDF laden' }));
    await waitFor(() => expect(pdf).toHaveBeenCalledWith(expect.objectContaining({
      nummer: 'BE-2026-0003', lieferort: 'Lager, Lagerweg 3', wunschtermin: '08.01.2027',
      zeilen: [expect.objectContaining({ menge: 10, anmerkungen: ['davon storniert: 3\u00a0Stk'] })],
    })));
    const text = decodeURIComponent(d.getByRole('link', { name: 'im Mailprogramm öffnen' }).getAttribute('href')!.split('&body=')[1]);
    expect(text).toContain('unsere Bestellung BE-2026-0003 vom 22.11.2026 (Kundennummer 4711):');
    expect(text).toContain('Lieferort: Lager, Lagerweg 3');
    await userEvent.click(d.getByRole('button', { name: /Aktionen.*Bestellung BE-2026-0003|Bestellung BE-2026-0003/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Liefertermin eintragen …' }));
    const t = within(await screen.findByRole('dialog', { name: 'Liefertermin der Bestellung' }));
    await userEvent.type(t.getByLabelText(/^Liefertermin/), '2099-02-01');
    await userEvent.click(t.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(belegTermin).toHaveBeenCalledWith('be1', '2099-02-01'));
    await userEvent.click(await d.findByRole('button', { name: 'Per Mail senden …' }));
    const m = within(await screen.findByRole('dialog', { name: 'Bestellung per Mail' }));
    expect(m.getByLabelText(/^An/)).toHaveValue('vertreter@holter.test');
    expect(m.getByLabelText(/^Betreff/)).toHaveValue('Bestellung BE-2026-0003 von Perl Installationen');
    expect((m.getByLabelText(/^Text/) as HTMLTextAreaElement).value).toContain('Lieferort: Lager, Lagerweg 3');
    await waitFor(() => expect(m.getByRole('button', { name: 'Senden' })).toBeEnabled());
    await userEvent.click(m.getByRole('button', { name: 'Senden' }));
    await waitFor(() => expect(perMail).toHaveBeenCalledWith(expect.objectContaining({ art: 'bestellung', beleg: 'be1', mitLink: false })));
  });

  it('Leerzustände tragen den ersten Schritt (D3-C10); „ohne Bestelladresse“ steht einmal (D3-T16)', async () => {
    zeige([], [FRAUENTHAL]);
    expect(screen.queryByText('Bestellungen')).toBeNull();
    const gh = (await screen.findByText('Frauenthal')).closest('li')!;
    expect(gh).toHaveTextContent('ohne Bestelladresse');
    expect(gh).not.toHaveTextContent('ohne E-Mail');
    await userEvent.click(screen.getByRole('button', { name: 'Material dazusetzen' }));
    expect(await screen.findByLabelText(/^Artikel/)).toBeInTheDocument();
  });
});

/*
  NACHBESTELLEN AUS DEM LAGER (D3-C13, Paket 16). Gegenprobe: ohne die Übernahme
  öffnet sich kein Formular, der Artikel wäre noch einmal zu suchen (rot).
*/
describe('Aus dem Lager nachbestellt', () => {
  const posten = (menge: number, rest: Partial<WithId<EinkaufPosten>> = {}) => ({
    id: `p${menge}`, companyId: 'perl', materialId: 'm1', materialName: 'Eckventil 1/2', menge, einheit: 'Stk', supplierId: 'gh1', ...rest,
  }) as WithId<EinkaufPosten>;
  const oeffnen = (fertig: () => void, { frei = 5 as number | null, lagerPosten = [] as WithId<EinkaufPosten>[], postenFehlen = false } = {}) => render(
    <ToastProvider>
      <Einkaufsliste
        company={company} meinUid="u-vera" meinName="Petra Büro" anforderungen={[]} lagerPosten={lagerPosten}
        grosshaendler={[HOLTER, FRAUENTHAL]} onGrosshaendlerGeaendert={vi.fn()} onLagerGeaendert={lagerGeaendert}
        onVeraltet={veraltet} nachbestellen={{ id: 'm1', frei }} postenFehlen={postenFehlen} onNachbestellt={fertig}
      />
    </ToastProvider>,
  );
  const artikel = { id: 'm1', companyId: 'perl', name: 'Eckventil 1/2', unit: 'Stk', stock: 5, sollbestand: 20, mindestmenge: 10 };

  it('Artikel, Einheit, fehlende Menge und Großhändler stehen schon da; die Adresse wird aufgeräumt', async () => {
    nachIds.mockResolvedValueOnce([artikel]);
    vorschlag.mockResolvedValue('gh1');
    const fertig = vi.fn();
    oeffnen(fertig);
    await waitFor(() => expect(screen.getByLabelText(/^Artikel/)).toHaveValue('Eckventil 1/2'));
    expect(screen.getByLabelText(/^Menge/)).toHaveValue('15');
    expect(screen.getByLabelText('Einheit')).toHaveValue('Stk');
    expect(screen.getByLabelText('Großhändler')).toHaveValue('gh1');
    expect(screen.queryByText(/schon auf der Liste/)).toBeNull();
    expect(fertig).toHaveBeenCalled();
    // Bestellt ist damit noch nichts.
    expect(postenAnlegen).not.toHaveBeenCalled();
  });

  /* Gegenprobe: vorher rechnete der Artikel Soll − frei und schlug dieselben 15 ein zweites Mal vor (rot). */
  it('was schon auf der Liste steht oder bestellt ist, wird abgezogen — fehlt nichts, bleibt die Menge leer', async () => {
    nachIds.mockResolvedValueOnce([artikel]);
    oeffnen(vi.fn(), { lagerPosten: [posten(5), posten(10, { bestelltAm: 1 })] });
    expect(await screen.findByText(/^15\s+Stk stehen schon auf der Liste oder sind bestellt — es fehlt nichts\.$/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Menge/)).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Auf die Einkaufsliste' }));
    expect(await screen.findByText('Bitte eine Menge eintragen.')).toBeInTheDocument();
    expect(postenAnlegen).not.toHaveBeenCalled();
  });

  it('nur der Rest wird vorgeschlagen; Geliefertes und andere Artikel zählen nicht', async () => {
    nachIds.mockResolvedValueOnce([artikel]);
    oeffnen(vi.fn(), { lagerPosten: [posten(1), posten(7, { geliefertAm: 1 }), posten(8, { materialId: 'm2' })] });
    expect(await screen.findByText(/^1\s+Stk steht schon auf der Liste oder ist bestellt\.$/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Menge/)).toHaveValue('14');
  });

  it('ließen sich die Posten nicht laden, rät das Formular keine Menge', async () => {
    nachIds.mockResolvedValueOnce([artikel]);
    oeffnen(vi.fn(), { postenFehlen: true });
    expect(await screen.findByText(/Was schon bestellt ist, konnte nicht geladen werden/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Menge/)).toHaveValue('');
  });

  it('gibt es den Artikel nicht mehr, steht der Grund da statt eines leeren Formulars', async () => {
    nachIds.mockResolvedValueOnce([]);
    oeffnen(vi.fn());
    expect(await screen.findByText('Den Artikel gibt es im Katalog nicht mehr.')).toBeInTheDocument();
  });
});
