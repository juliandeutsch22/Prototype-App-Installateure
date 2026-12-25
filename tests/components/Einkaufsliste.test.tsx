import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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
vi.mock('@/lib/db/materials', () => ({
  katalogNachNamen: (...a: unknown[]) => nachNamen(...a),
}));
vi.mock('@/features/orders/bestellungPdf', () => ({
  downloadBestellungPdf: (...a: unknown[]) => pdf(...a),
}));
vi.mock('@/app/offenePosten', () => ({ postenNeuLaden: () => Promise.resolve() }));

const company = { id: 'perl', name: 'Perl Installationen', addressLine: 'Hauptstraße 1, 1010 Wien' } as Company;

const HOLTER: WithId<Grosshaendler> = {
  id: 'gh1', companyId: 'perl', name: 'Holter', customerNumber: '4711',
  bestellEmail: 'vertreter@holter.test', active: true,
};
const FRAUENTHAL: WithId<Grosshaendler> = { id: 'gh2', companyId: 'perl', name: 'Frauenthal', active: true };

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
    expect(await screen.findByText('6 Stk × Eckventil 1/2')).toBeInTheDocument();
    expect(screen.getByText('Kommission B-1, B-2')).toBeInTheDocument();
    expect(screen.getByText('Art.-Nr. EV-12')).toBeInTheDocument();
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
    // Der Link steht schon, bevor der Katalog (Art.-Nr., Einheit) geladen ist;
    // erst danach trägt der Text die volle Zeile. Ohne das Warten hing das
    // Ergebnis davon ab, wer zuerst fertig ist (CI am 24.09.2026).
    await screen.findByText('Art.-Nr. EV-12');
    const link = await screen.findByRole('link', { name: 'E-Mail an vertreter@holter.test' });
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
    expect(screen.queryByRole('link', { name: /E-Mail an/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Keine Bestelladresse/)).toBeInTheDocument();
  });

  it('erstellt das PDF mit den Zeilen des Großhändlers', async () => {
    zeige([anf({ id: 'a' })]);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(pdf).toHaveBeenCalledTimes(1));
    const o = pdf.mock.calls[0][0] as { grosshaendler: { name: string }; zeilen: { menge: number }[] };
    expect(o.grosshaendler.name).toBe('Holter');
    expect(o.zeilen).toHaveLength(1);
  });
});

describe('Einkaufsliste — bestellt und geliefert', () => {
  it('markiert erst nach der Rückfrage alle Anforderungen dahinter als bestellt', async () => {
    zeige([anf({ id: 'a' }), anf({ id: 'b' })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als bestellt markieren' }));
    expect(alsBestellt).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bestellt' }));
    await waitFor(() => expect(alsBestellt).toHaveBeenCalledWith(['a', 'b']));
  });

  // Testbericht 30.09.2026, G32 — „1 Position“ / „2 Positionen“ statt „Position(en)“.
  it('zählt in der Rückfrage Positionen in Einzahl und Mehrzahl (G32)', async () => {
    zeige([anf({ id: 'a' }), anf({ id: 'b', materialId: 'm2', materialName: 'Kupferrohr 15' })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als bestellt markieren' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('2 Positionen bei Holter gelten dann als bestellt und warten auf die Lieferung.');
    expect(dialog).not.toHaveTextContent('Position(en)');
  });

  it('Gegenprobe: zwei Anforderungen auf denselben Artikel sind „1 Position“ — und das Zeitwort passt (G32)', async () => {
    zeige([anf({ id: 'a' }), anf({ id: 'b' })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als bestellt markieren' }));
    // Nicht „1 Position … gelten“: Einzahl auch im Zeitwort.
    expect(await screen.findByRole('dialog')).toHaveTextContent('1 Position bei Holter gilt dann als bestellt und wartet auf die Lieferung.');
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
    await userEvent.click(await screen.findByRole('button', { name: 'Als bestellt markieren' }));
    const dialog = await screen.findByRole('dialog');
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
    await bestellen('2026-11-20');
    expect(await screen.findByText('1 als bestellt markiert — 1 hatte inzwischen jemand anderes bestellt.')).toBeInTheDocument();
    expect(termin).toHaveBeenCalledWith(['a'], [], '2026-11-20');
  });

  it('Gegenprobe: nichts mehr bestellt — dann auch kein Liefertermin', async () => {
    alsBestellt.mockResolvedValueOnce([]);
    zeige([anf({ id: 'a' })]);
    await bestellen('2026-11-20');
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
    expect(screen.queryByRole('button', { name: 'Als bestellt markieren' })).not.toBeInTheDocument();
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
  it('steht mit der Anforderung in EINER Zeile, Kommission „Lager“', async () => {
    zeige([anf({ id: 'a', projectNumber: 'B-1' })], undefined, [posten({ id: 'p1' })]);
    expect(await screen.findByText('12 Stk × Eckventil 1/2')).toBeInTheDocument();
    expect(screen.getByText('Kommission B-1, Lager')).toBeInTheDocument();
  });

  it('zeigt freies Material mit seiner Einheit und schickt es mit auf die Mail', async () => {
    zeige([], undefined, [posten({ id: 'p1', materialId: null, materialName: 'Kupferrohr 15', menge: 25, einheit: 'm' })]);
    expect(await screen.findByText('25 m × Kupferrohr 15')).toBeInTheDocument();
    const href = screen.getByRole('link', { name: /E-Mail an/ }).getAttribute('href')!;
    expect(decodeURIComponent(href.split('&body=')[1])).toContain('- 25 m × Kupferrohr 15 (Kommission Lager)');
  });

  it('markiert Anforderungen UND eigene Posten als bestellt', async () => {
    zeige([anf({ id: 'a' })], undefined, [posten({ id: 'p1' })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Als bestellt markieren' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Bestellt' }));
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
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
    expect(screen.getByLabelText('Großhändler')).toHaveValue('gh1');
  });

  it('wählt bei mehreren Großhändlern nichts vor', async () => {
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
    expect(screen.getByLabelText('Großhändler')).toHaveValue('');
  });

  it('weist eine Menge von null ab und legt nichts an', async () => {
    zeige([]);
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
    expect(await screen.findByText('Art.-Nr. FR-77')).toBeInTheDocument();
    expect(screen.getByText('Art.-Nr. EV-12')).toBeInTheDocument();
    expect(nummern).toHaveBeenCalledWith('perl', ['m1']);
  });

  it('die Nummer des Großhändlers geht auf PDF und E-Mail', async () => {
    nummern.mockResolvedValue(new Map([['m1|gh1', 'HO-55']]));
    zeige([anf({ id: 'a' })]);
    await screen.findByText('Art.-Nr. HO-55');
    const href = (await screen.findByRole('link', { name: 'E-Mail an vertreter@holter.test' })).getAttribute('href')!;
    expect(decodeURIComponent(href.split('&body=')[1])).toContain('Art.-Nr. HO-55 – Eckventil 1/2');
    await userEvent.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(pdf).toHaveBeenCalledTimes(1));
    expect((pdf.mock.calls[0][0] as { zeilen: { artikelnummer?: string }[] }).zeilen[0].artikelnummer).toBe('HO-55');
  });

  const ARTIKEL = { id: 'm1', companyId: 'perl', name: 'Eckventil 1/2', articleNumber: 'EV-12', unit: 'Stk', stock: 0 };

  it('nennt den Grund des Vorschlags, wo die Rolle Einkaufspreise sieht', async () => {
    suchen.mockResolvedValue([ARTIKEL]);
    vorschlag.mockResolvedValue('gh2');
    vorschlagGrund.mockResolvedValue({ supplierId: 'gh2', grund: 'guenstigster', einkaufspreis: 9.9, stand: '2026-11-01' });
    zeige([], [HOLTER, FRAUENTHAL], [], true);
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
    await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
      await userEvent.click(await screen.findByRole('button', { name: '+ Material' }));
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
