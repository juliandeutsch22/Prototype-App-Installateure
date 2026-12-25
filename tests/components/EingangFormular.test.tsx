import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Auftragseingang } from '@/types';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * DAS FORMULAR EINES EINGANGS (M02b, A11): Pflicht sind Quelle, Kunde (ein
 * vorhandener oder der Name eines neuen) und Anliegen — ohne sie wird nichts
 * geschickt, und ein Satz sagt, was fehlt. Der Ort ist ohne Angabe die
 * Anschrift des Kunden. Ändern schickt dieselben Felder an den Eingang.
 *
 * Gegenprobe: ohne `EingangFormular.tsx` gibt es nichts zu zeigen — rot.
 */

const eingangAnlegen = vi.fn<(c: string, d: Record<string, unknown>, id?: string) => Promise<string>>(async () => 'e-neu');
const eingangAendern = vi.fn<(id: string, d: Record<string, unknown>) => Promise<undefined>>(async () => undefined);
vi.mock('@/lib/db/auftragseingaenge', () => ({
  eingangAnlegen: (c: string, d: Record<string, unknown>, id?: string) => eingangAnlegen(c, d, id),
  eingangAendern: (id: string, d: Record<string, unknown>) => eingangAendern(id, d),
}));
const HUBER = { id: 'k1', companyId: 'perl', name: 'Familie Huber', address: 'Hauptplatz 1, 8010 Graz', active: true };
const MAIER = { id: 'k2', companyId: 'perl', name: 'Firma Maier', address: 'Lendkai 5, 8020 Graz', active: true };
const KUNDEN = [HUBER, MAIER];
vi.mock('@/lib/db/customers', () => ({
  searchCustomers: vi.fn(async (_c: string, begriff: string) =>
    KUNDEN.filter((k) => k.name.toLowerCase().includes(begriff.toLowerCase()))),
  listCustomersByIds: vi.fn(async (_c: string, ids: string[]) => KUNDEN.filter((k) => ids.includes(k.id))),
}));

const LIEGENSCHAFT = { id: 'l1', companyId: 'perl', bezeichnung: 'WHA Hauptstraße 12', anschrift: 'Hauptstraße 12, 1010 Wien', aktiv: true };
vi.mock('@/lib/db/liegenschaften', () => ({
  listLiegenschaften: vi.fn(async () => ({ zeilen: [LIEGENSCHAFT], weiter: null })),
  getLiegenschaft: vi.fn(async () => LIEGENSCHAFT),
  listTops: vi.fn(async () => [{ id: 't2', companyId: 'perl', liegenschaftId: 'l1', bezeichnung: 'Top 2', aktiv: true }]),
  listBeteiligte: vi.fn(async () => beteiligte),
}));
/** A-11: die Beteiligten der Liegenschaft — leer heißt auch „darf sie nicht lesen“. */
let beteiligte: Record<string, unknown>[] = [];

const { default: EingangFormular } = await import('@/features/auftragseingang/EingangFormular');

const JETZT = new Date(2026, 10, 7, 9, 14).getTime();
const gespeichert = vi.fn();
const zeige = (eingang?: Auftragseingang) => render(
  <MemoryRouter>
    <ToastProvider>
      <EingangFormular companyId="perl" eingang={eingang} jetzt={JETZT} onGespeichert={gespeichert} onSchliessen={vi.fn()} />
    </ToastProvider>
  </MemoryRouter>,
);

beforeEach(() => {
  zwischenspeicherFuer(null, null);
  zwischenspeicherFuer('v1', 'perl');
  eingangAnlegen.mockClear();
  eingangAendern.mockClear();
  gespeichert.mockClear();
});

describe('Pflichtangaben', () => {
  it('ohne Quelle, Kunde und Anliegen wird nichts geschickt — ein Satz sagt, was fehlt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    expect(await screen.findByText(/einen Kunden wählen/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    await nutzer.type(screen.getByLabelText(/^Name/), 'Familie Neu');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    expect(await screen.findByText(/das Anliegen beschreiben/)).toBeInTheDocument();
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Tropft');
    // Die Quelle bleibt Pflicht ohne Vorgabe (E-F24).
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    expect(await screen.findByText(/woher der Eingang kam/)).toBeInTheDocument();
    expect(eingangAnlegen).not.toHaveBeenCalled();
  });
});

/*
  DIE REIHENFOLGE DES GESPRÄCHS (D2-C1): wer, worum, wie eilig. GEGENPROBE
  (gesehen, am Code von vorher): die Quelle stand vorn, das Anliegen hinter
  Ort und Ansprechpartner.
*/
describe('Reihenfolge der Felder (D2-C1)', () => {
  it('Kunde, Anliegen, Dringlichkeit — dann Quelle und der Rest', () => {
    zeige();
    const kennungen = [...document.querySelectorAll('form input, form select, form textarea')].map((x) => x.id).filter((x) => /^eingang-(kunde|anliegen|dringlichkeit|quelle|auftraggeber|ort)/.test(x));
    expect(kennungen.map((x) => x.split('-')[1])).toEqual(['kunde', 'anliegen', 'dringlichkeit', 'quelle', 'auftraggeber', 'ort']);
  });
});

describe('Erfassen', () => {
  it('mit einem neuen Kunden: seine Angaben gehen mit, der Ort ist seine Anschrift, eingegangen jetzt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'hausverwaltung');
    await nutzer.selectOptions(screen.getByLabelText('Dringlichkeit'), 'dringend');
    await nutzer.type(screen.getByLabelText(/Schadensnummer/), 'HV-2026-17');
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    await nutzer.type(screen.getByLabelText(/^Name/), 'Familie Neu');
    await nutzer.type(screen.getByLabelText('Straße'), 'Neugasse 3');
    await nutzer.type(screen.getByLabelText('PLZ'), '1010');
    await nutzer.type(screen.getByLabelText('Ort'), 'Wien');
    await nutzer.type(screen.getByLabelText('Telefon'), '0664 9');
    await nutzer.type(screen.getByLabelText('Ansprechpartner vor Ort'), 'Hr. Hausmeister');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Wasserfleck an der Decke');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalledTimes(1));
    expect(eingangAnlegen.mock.calls[0][1]).toEqual({
      quelle: 'hausverwaltung', auftraggeberNummer: 'HV-2026-17', customerId: null,
      neukundeName: 'Familie Neu', neukundeStrasse: 'Neugasse 3', neukundePlz: '1010', neukundeOrt: 'Wien',
      neukundeTelefon: '0664 9', neukundeEmail: '', ort: 'Neugasse 3, 1010 Wien',
      ansprechpartnerName: 'Hr. Hausmeister', ansprechpartnerTelefon: '', anliegen: 'Wasserfleck an der Decke',
      dringlichkeit: 'dringend', wunschtermin: null, eingegangenAm: JETZT,
    });
    expect(gespeichert).toHaveBeenCalledWith('e-neu');
  });

  it('mit einem vorhandenen Kunden: der Ort steht als seine Anschrift vor und bleibt änderbar', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await nutzer.type(screen.getByRole('searchbox', { name: /^Kunde/ }), 'Hub');
    await nutzer.click(await screen.findByRole('button', { name: /Familie Huber/ }));
    expect(screen.getByLabelText('Ort des Einsatzes')).toHaveValue('Hauptplatz 1, 8010 Graz');
    await nutzer.clear(screen.getByLabelText('Ort des Einsatzes'));
    await nutzer.type(screen.getByLabelText('Ort des Einsatzes'), 'Ferienhaus, 8970 Schladming');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Therme störung');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalledTimes(1));
    expect(eingangAnlegen.mock.calls[0][1]).toMatchObject({
      customerId: 'k1', neukundeName: null, ort: 'Ferienhaus, 8970 Schladming', dringlichkeit: 'normal',
    });
  });
});

describe('Ändern', () => {
  it('trägt den Stand ein und schickt die Änderung an denselben Eingang', async () => {
    const nutzer = userEvent.setup();
    const E: Auftragseingang = {
      id: 'e1', companyId: 'perl', nummer: 'EG-2026-0003', stand: 'offen', quelle: 'email', customerId: 'k1',
      kundeName: 'Familie Huber', anliegen: 'Tropft', dringlichkeit: 'normal', eingegangenAm: JETZT, ort: 'Hauptplatz 1, 8010 Graz',
    };
    zeige(E);
    expect(screen.getByLabelText(/^Anliegen/)).toHaveValue('Tropft');
    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
    await nutzer.selectOptions(screen.getByLabelText('Dringlichkeit'), 'notfall');
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(eingangAendern).toHaveBeenCalledTimes(1));
    expect(eingangAendern.mock.calls[0][0]).toBe('e1');
    expect(eingangAendern.mock.calls[0][1]).toMatchObject({ dringlichkeit: 'notfall', customerId: 'k1', quelle: 'email' });
    expect(gespeichert).toHaveBeenCalledWith('e1');
  });
});

/*
  LIEGENSCHAFT UND TOP AM EINGANG (M02c): nur, wenn die Seite es sagt (die
  Unterfähigkeit); die Anschrift der Liegenschaft wird zum Ort, wenn er leer
  ist; gespeichert werden beide Kennungen. Ohne Unterfähigkeit kein Feld und
  keine Angabe (die Fälle oben, unverändert).
*/
/*
  A-11 / E-B9 klein (Durchsicht 23.11.2026): Kunde, Ort und Ansprechpartner aus
  der Liegenschaft, wie beim Anlegen einer Baustelle. Gegenprobe: ohne
  `LiegenschaftVorschlaege` im Formular sind die ersten beiden Prüfungen rot.
*/
describe('Vorschläge aus der Liegenschaft (A-11)', () => {
  const formular = (mehr: Record<string, unknown> = {}) => render(
    <MemoryRouter>
      <ToastProvider>
        <EingangFormular companyId="perl" jetzt={JETZT} mitLiegenschaft onGespeichert={gespeichert} onSchliessen={vi.fn()} {...mehr} />
      </ToastProvider>
    </MemoryRouter>,
  );
  const region = () => screen.findByRole('region', { name: 'Vorschläge aus der Liegenschaft' });
  beforeEach(() => {
    beteiligte = [
      { id: 'b1', liegenschaftId: 'l1', rolle: 'hausverwaltung', customerId: 'k1' },
      { id: 'b2', liegenschaftId: 'l1', rolle: 'rechnungsempfaenger', customerId: 'k2' },
      { id: 'b3', liegenschaftId: 'l1', topId: 't2', rolle: 'nutzer', name: 'Max Mieter', telefon: '0664 1' },
    ];
  });

  it('Rechnungsempfänger zuerst; „Übernehmen“ macht aus „Neuer Kunde“ den vorhandenen, der Ort der Liegenschaft bleibt', async () => {
    const nutzer = userEvent.setup();
    formular();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    await nutzer.type(screen.getByRole('searchbox', { name: 'Liegenschaft (freiwillig)' }), 'Haupt');
    await nutzer.click(await screen.findByRole('button', { name: 'WHA Hauptstraße 12' }));
    await nutzer.selectOptions(await screen.findByLabelText('Top'), 't2');
    expect(within(await region()).getAllByRole('listitem').map((z) => z.textContent)).toEqual([
      expect.stringContaining('Kunde: Firma MaierRechnungsempfänger'),
      expect.stringContaining('Kunde: Familie HuberHausverwaltung'),
      expect.stringContaining('Max Mieter'),
    ]);
    await nutzer.click(within(await region()).getByRole('button', { name: 'Firma Maier als Kunde übernehmen' }));
    await nutzer.click(within(await region()).getByRole('button', { name: 'Nutzer des Tops als Ansprechpartner übernehmen' }));
    expect(screen.queryByLabelText(/^Name/)).toBeNull();
    expect(await screen.findByText('Firma Maier')).toBeInTheDocument();
    await nutzer.type(screen.getByLabelText(/Anliegen/), 'Therme tropft');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalled());
    expect(eingangAnlegen.mock.calls[0][1]).toMatchObject({
      customerId: 'k2', neukundeName: null, liegenschaftId: 'l1', topId: 't2',
      ort: 'Hauptstraße 12, 1010 Wien', ansprechpartnerName: 'Max Mieter', ansprechpartnerTelefon: '0664 1',
    });
  });

  it('aus der Liegenschaftsakte stehen sie gleich da', async () => {
    formular({ vorbelegt: { kunde: null, liegenschaft: LIEGENSCHAFT, topId: '', ort: LIEGENSCHAFT.anschrift } });
    expect(within(await region()).getByRole('button', { name: 'Firma Maier als Kunde übernehmen' })).toBeInTheDocument();
  });

  it('gleich geblieben: ohne Beteiligte (oder ohne Leserecht) kein Abschnitt; ohne Liegenschaft auch nicht', async () => {
    beteiligte = [];
    formular({ vorbelegt: { kunde: null, liegenschaft: LIEGENSCHAFT, topId: '', ort: LIEGENSCHAFT.anschrift } });
    expect(await screen.findByLabelText('Top')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/werden geladen/)).toBeNull());
    expect(screen.queryByText('Vorschläge aus der Liegenschaft')).toBeNull();
    expect(screen.queryByText(/konnten nicht geladen werden/)).toBeNull();
  });
});

describe('Liegenschaft und Top (M02c)', () => {
  it('wählen, der Ort aus der Liegenschaft, beide Kennungen gehen mit', async () => {
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter>
        <ToastProvider>
          <EingangFormular companyId="perl" jetzt={JETZT} mitLiegenschaft onGespeichert={gespeichert} onSchliessen={vi.fn()} />
        </ToastProvider>
      </MemoryRouter>,
    );
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'hausverwaltung');
    await nutzer.type(screen.getByRole('searchbox', { name: /^Kunde/ }), 'Hub');
    await nutzer.click(await screen.findByRole('button', { name: /Familie Huber/ }));
    await nutzer.clear(screen.getByLabelText('Ort des Einsatzes'));
    await nutzer.type(screen.getByRole('searchbox', { name: 'Liegenschaft (freiwillig)' }), 'Haupt');
    await nutzer.click(await screen.findByRole('button', { name: 'WHA Hauptstraße 12' }));
    expect(screen.getByLabelText('Ort des Einsatzes')).toHaveValue('Hauptstraße 12, 1010 Wien');
    await nutzer.selectOptions(await screen.findByLabelText('Top'), 'Top 2');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Wasser im Keller');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalledTimes(1));
    expect(eingangAnlegen.mock.calls[0][1]).toMatchObject({ liegenschaftId: 'l1', topId: 't2', ort: 'Hauptstraße 12, 1010 Wien' });
  });

  it('ohne Unterfähigkeit kein Feld', () => {
    zeige();
    expect(screen.queryByRole('searchbox', { name: 'Liegenschaft (freiwillig)' })).toBeNull();
  });
});

/*
  E72 (09.11.2026), D9: zugeklappt stand „Eingegangen am 2026-11-07, 09:14“ —
  das Feldformat. Gegenprobe: mit `f.eingegangenAm.replace('T', ', ')` steht
  die ISO-Form da, und die Prüfung schlägt fehl.
*/
describe('Eingegangen am (E72)', () => {
  it('steht zugeklappt österreichisch da: Tag.Monat.Jahr, Uhrzeit', () => {
    zeige();
    expect(screen.getByText(/07\.11\.2026, 09:14/)).toBeInTheDocument();
    expect(screen.queryByText(/2026-11-07/)).toBeNull();
  });
});

/*
  DER ORT FOLGT DEM KUNDEN (Durchsicht 15.11.2026, A7). Am Telefon wird
  Kunde A gewählt und dann auf B korrigiert — oder auf „Neuer Kunde“
  umgeschaltet. Bisher blieb die Anschrift von A im Ort stehen und ging als
  Adresse in Baustelle oder Angebot von B. Jetzt ersetzt der nächste Kunde
  den unveränderten Vorschlag des vorigen; was von Hand oder aus der
  Liegenschaft im Feld steht, bleibt.

  Gegenprobe: mit der alten Zeile (`ort: alt.ort.trim() ? alt.ort : …`)
  sind die drei Fälle „folgt“ rot, die Fälle „bleibt“ grün.
*/
describe('Der Ort folgt dem Kunden (A7)', () => {
  async function waehle(nutzer: ReturnType<typeof userEvent.setup>, suche: string, name: RegExp) {
    const anders = screen.queryByRole('button', { name: 'Anderen Kunden wählen' });
    if (anders) await nutzer.click(anders);
    await nutzer.type(screen.getByRole('searchbox', { name: /^Kunde/ }), suche);
    await nutzer.click(await screen.findByRole('button', { name }));
  }
  const ort = () => screen.getByLabelText('Ort des Einsatzes');

  it('folgt: Kunde A, dann B — der Ort ist die Anschrift von B, und so wird gespeichert', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await waehle(nutzer, 'Hub', /Familie Huber/);
    expect(ort()).toHaveValue('Hauptplatz 1, 8010 Graz');
    await waehle(nutzer, 'Mai', /Firma Maier/);
    expect(ort()).toHaveValue('Lendkai 5, 8020 Graz');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Heizung kalt');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalledTimes(1));
    expect(eingangAnlegen.mock.calls[0][1]).toMatchObject({ customerId: 'k2', ort: 'Lendkai 5, 8020 Graz' });
  });

  it('folgt: Kunde A, dann „Neuer Kunde“ — der Ort ist die Anschrift des neuen', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await waehle(nutzer, 'Hub', /Familie Huber/);
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    expect(ort()).toHaveValue('');
    // Zurück zum vorhandenen: dessen Vorschlag steht wieder da.
    await nutzer.click(screen.getByRole('button', { name: 'Vorhandener Kunde' }));
    expect(ort()).toHaveValue('Hauptplatz 1, 8010 Graz');
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    expect(ort()).toHaveValue('');
    await nutzer.type(screen.getByLabelText(/^Name/), 'Familie Neu');
    await nutzer.type(screen.getByLabelText('Straße'), 'Neugasse 3');
    await nutzer.type(screen.getByLabelText('PLZ'), '1010');
    await nutzer.type(screen.getByLabelText('Ort'), 'Wien');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Tropft');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalledTimes(1));
    expect(eingangAnlegen.mock.calls[0][1]).toMatchObject({ customerId: null, ort: 'Neugasse 3, 1010 Wien' });
  });

  it('folgt auch beim Ändern: der gespeicherte Vorschlag des alten Kunden weicht dem neuen', async () => {
    const nutzer = userEvent.setup();
    const E: Auftragseingang = {
      id: 'e1', companyId: 'perl', nummer: 'EG-2026-0003', stand: 'offen', quelle: 'email', customerId: 'k1',
      kundeName: 'Familie Huber', anliegen: 'Tropft', dringlichkeit: 'normal', eingegangenAm: JETZT, ort: 'Hauptplatz 1, 8010 Graz',
    };
    zeige(E);
    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
    await waehle(nutzer, 'Mai', /Firma Maier/);
    await waitFor(() => expect(ort()).toHaveValue('Lendkai 5, 8020 Graz'));
  });

  it('bleibt: ein von Hand eingetragener Ort übersteht den Kundenwechsel', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await waehle(nutzer, 'Hub', /Familie Huber/);
    await nutzer.clear(ort());
    await nutzer.type(ort(), 'Ferienhaus, 8970 Schladming');
    await waehle(nutzer, 'Mai', /Firma Maier/);
    expect(ort()).toHaveValue('Ferienhaus, 8970 Schladming');
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    expect(ort()).toHaveValue('Ferienhaus, 8970 Schladming');
  });

  it('bleibt beim Ändern: ein gespeicherter Ort, der nicht die Kundenanschrift ist, bleibt', async () => {
    const nutzer = userEvent.setup();
    const E: Auftragseingang = {
      id: 'e1', companyId: 'perl', nummer: 'EG-2026-0003', stand: 'offen', quelle: 'email', customerId: 'k1',
      kundeName: 'Familie Huber', anliegen: 'Tropft', dringlichkeit: 'normal', eingegangenAm: JETZT, ort: 'Ferienhaus, 8970 Schladming',
    };
    zeige(E);
    expect(await screen.findByText('Familie Huber')).toBeInTheDocument();
    await waehle(nutzer, 'Mai', /Firma Maier/);
    expect(ort()).toHaveValue('Ferienhaus, 8970 Schladming');
  });

  it('bleibt: die Anschrift der Liegenschaft übersteht die Wahl des Kunden', async () => {
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter>
        <ToastProvider>
          <EingangFormular companyId="perl" jetzt={JETZT} mitLiegenschaft onGespeichert={gespeichert} onSchliessen={vi.fn()} />
        </ToastProvider>
      </MemoryRouter>,
    );
    await nutzer.type(screen.getByRole('searchbox', { name: 'Liegenschaft (freiwillig)' }), 'Haupt');
    await nutzer.click(await screen.findByRole('button', { name: 'WHA Hauptstraße 12' }));
    await waehle(nutzer, 'Hub', /Familie Huber/);
    expect(ort()).toHaveValue('Hauptstraße 12, 1010 Wien');
    await waehle(nutzer, 'Mai', /Firma Maier/);
    expect(ort()).toHaveValue('Hauptstraße 12, 1010 Wien');
  });
});

/* V3 (Durchsicht 15.11.2026): aus der Kundenakte — Kunde und Ort stehen schon da. */
describe('Vorbelegt aus der Akte (V3)', () => {
  it('Kunde und Ort sind gesetzt; der Eingang geht mit ihnen hinaus', async () => {
    const nutzer = userEvent.setup();
    render(
      <MemoryRouter>
        <ToastProvider>
          <EingangFormular companyId="perl" jetzt={JETZT} onGespeichert={gespeichert} onSchliessen={vi.fn()}
            vorbelegt={{ kunde: HUBER as never, ort: HUBER.address }} />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'Anderen Kunden wählen' })).toBeInTheDocument();
    expect(screen.getByLabelText('Ort des Einsatzes')).toHaveValue('Hauptplatz 1, 8010 Graz');
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Therme tropft');
    await nutzer.click(screen.getByRole('button', { name: /speichern|erfassen|anlegen/i }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalled());
    expect(eingangAnlegen.mock.calls[0][1]).toMatchObject({ customerId: 'k1', ort: 'Hauptplatz 1, 8010 Graz' });
  });
});

/*
  ZWEITER VERSUCH NACH VERLORENER ANTWORT (Prüfung 24.12.2026, Material, Fund 9):
  dieselbe Kennung, bis der Eintrag angekommen oder das Formular verworfen ist.
  GEGENPROBE (gesehen, am Code von vorher): keine Kennung, also zwei Einträge.
*/
describe('Eingang erfassen — die Kennung', () => {
  it('bleibt beim zweiten Versuch dieselbe', async () => {
    const nutzer = userEvent.setup();
    eingangAnlegen.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    await nutzer.type(screen.getByLabelText(/^Name/), 'Familie Neu');
    await nutzer.type(screen.getByLabelText('Telefon'), '0664 9');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Wasserfleck');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await screen.findByText(/Keine Verbindung/);
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalledTimes(2));
    const [a, b] = eingangAnlegen.mock.calls.map((c) => c[2]);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).toBe(a);
  });

  // GEGENPROBE (gesehen): vorher dieselbe Kennung — der Eingang des ersten Kunden wäre überschrieben.
  it('mit einem anderen Kunden ist es ein anderer Eingang (K4)', async () => {
    const nutzer = userEvent.setup();
    eingangAnlegen.mockRejectedValueOnce(new Error('Failed to fetch'));
    zeige();
    await nutzer.selectOptions(screen.getByLabelText(/Quelle/), 'telefon');
    await nutzer.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
    await nutzer.type(screen.getByLabelText(/^Name/), 'Familie Neu');
    await nutzer.type(screen.getByLabelText('Telefon'), '0664 9');
    await nutzer.type(screen.getByLabelText(/^Anliegen/), 'Wasserfleck');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await screen.findByText(/Keine Verbindung/);
    await nutzer.clear(screen.getByLabelText(/^Name/));
    await nutzer.type(screen.getByLabelText(/^Name/), 'Familie Anders');
    await nutzer.click(screen.getByRole('button', { name: 'Eingang anlegen' }));
    await waitFor(() => expect(eingangAnlegen).toHaveBeenCalledTimes(2));
    const [a, b] = eingangAnlegen.mock.calls.map((c) => c[2]);
    expect(b).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).not.toBe(a);
  });
});
