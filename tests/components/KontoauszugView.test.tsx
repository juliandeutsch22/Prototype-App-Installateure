import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { FruehereZahlungZeile, ZuVerbuchen, VerbuchtErgebnis } from '@/lib/db/kontoauszug';

/**
 * KONTOAUSZUG ABGLEICHEN (F13) — der ganze Weg in der Ansicht: Datei wählen,
 * Vorschläge sehen (zugeordnet vorgewählt, „bitte prüfen“ nicht, „ohne
 * Zuordnung“ sichtbar), von Hand zuordnen, mit Rückfrage verbuchen — und
 * danach neu abgleichen, mit dem Grund an einer abgewiesenen Zeile.
 */

const OFFEN = [
  { id: 'r1', companyId: 'perl', invoiceNumber: 'RE-2026-1001', customerName: 'Maria Huber', invoiceDate: '2026-10-01',
    dueDate: '2026-10-31', projectNumber: 'B-1', totalNetto: 100, totalVat: 20, totalBrutto: 120, bezahltBetrag: 0,
    paymentStatus: 'Offen', skontoBetrag: 0, mahnkostenBetrag: 0, mahnstufe: 0 },
  { id: 'r2', companyId: 'perl', invoiceNumber: 'RE-2026-1002', customerName: 'Bau Meier GmbH', invoiceDate: '2026-10-02',
    dueDate: '2026-11-01', projectNumber: 'B-2', totalNetto: 500, totalVat: 100, totalBrutto: 600, bezahltBetrag: 0,
    paymentStatus: 'Offen', skontoBetrag: 0, mahnkostenBetrag: 0, mahnstufe: 0 },
];
let offen = OFFEN;
const listMahnungenZuRechnungen = vi.fn<(firma: string, ids: string[]) => Promise<Map<string, unknown[]>>>(async () => new Map());
vi.mock('@/lib/db/invoices', () => ({
  listUnpaidInvoiceKoepfe: vi.fn(async () => offen),
  listMahnungenZuRechnungen: (firma: string, ids: string[]) => listMahnungenZuRechnungen(firma, ids),
}));
vi.mock('@/lib/db/zahlungen', () => ({ listZahlungenImZeitraum: vi.fn(async () => []) }));

let verbucht = new Map<string, { am: number }>();
let mitGuthaben: typeof OFFEN = [];
let nachNummer: typeof OFFEN = [];
const kontoauszugFruehere = vi.fn<(betraege: number[], nummern: string[], von: string) => Promise<FruehereZahlungZeile[]>>(async () => []);
const kontoauszugVerbuchen = vi.fn<(p: ZuVerbuchen[]) => Promise<VerbuchtErgebnis[]>>();
vi.mock('@/lib/db/kontoauszug', () => ({
  kontoauszugVerbuchen: (p: ZuVerbuchen[]) => kontoauszugVerbuchen(p),
  kontoauszugSchonVerbucht: vi.fn(async () => verbucht),
  kontoauszugFruehere: (...a: [number[], string[], string]) => kontoauszugFruehere(...a),
  rechnungsKoepfeNachNummer: vi.fn(async (_c: string, nummern: string[]) => nachNummer.filter((r) => nummern.includes(r.invoiceNumber))),
  rechnungsKoepfeMitGuthaben: vi.fn(async () => mitGuthaben),
}));

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'b', email: 'b@perl.at', name: 'Bea', role: 'Buchhaltung', companyId: 'perl', docId: 'b' },
    company: { id: 'perl', name: 'Perl Installationen', praefixRechnung: 'RE' },
  }),
}));

const { default: KontoauszugView } = await import('@/features/invoices/KontoauszugView');

const CSV = [
  'Buchungsdatum;Partnername;Betrag;Währung;Zahlungsreferenz',
  '10.11.2026;Maria Huber;120,00;EUR;RE-2026-1001',
  '10.11.2026;Unbekannt GmbH;77,70;EUR;Danke',
  '10.11.2026;Stadtwerke;-50,00;EUR;Strom',
].join('\n');

function zeige() {
  return render(
    <MemoryRouter initialEntries={['/invoices/kontoauszug']}>
      <ToastProvider>
        <KontoauszugView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/** Die Zeile einer Bewegung, wie sie dasteht — am Namen der Bank erkannt. */
function zeileVon(name: string): HTMLElement {
  const zeile = screen.getByRole('button', { name: new RegExp(name) }).closest('li');
  if (!zeile) throw new Error(`Keine Zeile „${name}“`);
  return zeile;
}

async function dateiWaehlen(inhalt = CSV) {
  const feld = document.getElementById('kontoauszug-datei') as HTMLInputElement;
  const f = new File([inhalt], 'umsaetze.csv', { type: 'text/csv' });
  // jsdom kennt `File.arrayBuffer` je nach Fassung nicht (wie in `KundenImport.test.tsx`).
  Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new TextEncoder().encode(inhalt).buffer) });
  await userEvent.upload(feld, f);
}

beforeEach(() => {
  offen = OFFEN;
  verbucht = new Map();
  mitGuthaben = [];
  nachNummer = [];
  kontoauszugFruehere.mockReset().mockResolvedValue([]);
  kontoauszugVerbuchen.mockReset();
});

describe('Kontoauszug abgleichen', () => {
  it('zeigt Vorschläge: zugeordnet vorgewählt, ohne Zuordnung sichtbar, Abbuchungen ohne Rechnung gezählt', async () => {
    zeige();
    await dateiWaehlen();
    expect(await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ })).toBeInTheDocument();
    expect(zeileVon('Maria Huber')).toHaveTextContent('10.11.2026 · Rechnung an Maria Huber');
    expect(screen.getByRole('checkbox', { name: /über €\s120,00 verbuchen/ })).toBeChecked();
    expect(screen.getByRole('heading', { name: /Ohne Zuordnung \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText('2 Eingänge, 1 Abbuchung')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Nicht Rechnungen betreffend \(1\)/ })).toBeInTheDocument();
    // Ohne Zuordnung gibt es nichts zu verbuchen — kein Häkchen.
    expect(screen.queryByRole('checkbox', { name: /über €\s77,70 verbuchen/ })).toBeNull();
    expect(screen.getByRole('button', { name: '1 Bewegung verbuchen' })).toBeInTheDocument();
  });

  it('verbucht nach Rückfrage genau das Gewählte und gleicht danach neu ab', async () => {
    kontoauszugVerbuchen.mockImplementation(async (p) => {
      verbucht = new Map(p.map((x) => [x.kennung, { am: Date.now() }]));
      offen = [{ ...OFFEN[0], bezahltBetrag: 120, paymentStatus: 'Bezahlt' }, OFFEN[1]];
      return p.map((x) => ({ kennung: x.kennung, ergebnis: 'gebucht' as const }));
    });
    zeige();
    await dateiWaehlen();
    await userEvent.click(await screen.findByRole('button', { name: '1 Bewegung verbuchen' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Eingänge zusammen €\s120,00, auf 1 Rechnung,/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Verbuchen' }));
    await waitFor(() => expect(kontoauszugVerbuchen).toHaveBeenCalledTimes(1));
    const [posten] = kontoauszugVerbuchen.mock.calls[0];
    expect(posten).toHaveLength(1);
    expect(posten[0]).toMatchObject({
      buchungstag: '2026-11-10', betrag: 120, hinweis: 'Kontoauszug: Maria Huber — RE-2026-1001',
      teile: [{ rechnung: 'r1', betrag: 120, skonto: 0, mahnkosten: 0 }],
    });
    expect(posten[0].kennung).toMatch(/^[0-9a-f]{64}$/);
    // Neu abgeglichen: die Bewegung steht unter „Schon erfasst“.
    expect(await screen.findByRole('heading', { name: /Schon erfasst \(1\)/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Zugeordnet/ })).toBeNull();
  });

  it('von Hand zuordnen: die Zeile antippen, Rechnung und Betrag wählen, übernehmen — dann gewählt', async () => {
    zeige();
    await dateiWaehlen();
    await userEvent.click(await screen.findByRole('button', { name: /Unbekannt GmbH/ }));
    const fenster = await screen.findByRole('dialog', { name: 'Zuordnung' });
    await userEvent.selectOptions(within(fenster).getByLabelText('Rechnung'), 'r2');
    expect(within(fenster).getByLabelText('Auf die Rechnung (€)')).toHaveValue('77,7');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Übernehmen' }));
    expect(await screen.findByRole('checkbox', { name: /über €\s77,70 verbuchen/ })).toBeChecked();
    expect(screen.getByRole('button', { name: '2 Bewegungen verbuchen' })).toBeInTheDocument();
  });

  it('Gegenprobe: mehr zuordnen als eingegangen lässt sich nicht übernehmen', async () => {
    zeige();
    await dateiWaehlen();
    await userEvent.click(await screen.findByRole('button', { name: /Unbekannt GmbH/ }));
    const fenster = await screen.findByRole('dialog', { name: 'Zuordnung' });
    await userEvent.selectOptions(within(fenster).getByLabelText('Rechnung'), 'r2');
    const betrag = within(fenster).getByLabelText('Auf die Rechnung (€)');
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '80');
    expect(within(fenster).getByRole('alert')).toHaveTextContent(/mehr als eingegangen/);
    expect(within(fenster).getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
  });

  it('eine abgewiesene Bewegung behält ihren Grund aus der Datenbank', async () => {
    kontoauszugVerbuchen.mockImplementation(async (p) => p.map((x) => ({
      kennung: x.kennung, ergebnis: 'abgewiesen' as const, grund: 'Diese Rechnung sagt keinen Skonto zu.',
    })));
    zeige();
    await dateiWaehlen();
    await userEvent.click(await screen.findByRole('button', { name: '1 Bewegung verbuchen' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Verbuchen' }));
    expect(await screen.findByText('Abgewiesen: Diese Rechnung sagt keinen Skonto zu.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /über €\s120,00 verbuchen/ })).toBeChecked();
  });

  it('Abbuchung: die Rückzahlung eines Guthabens wird zugeordnet und als Rückzahlung verbucht', async () => {
    mitGuthaben = [{ ...OFFEN[0], id: 'r3', invoiceNumber: 'RE-2026-1003', bezahltBetrag: 150, paymentStatus: 'Überzahlt' }];
    kontoauszugVerbuchen.mockImplementation(async (p) => p.map((x) => ({ kennung: x.kennung, ergebnis: 'gebucht' as const })));
    zeige();
    await dateiWaehlen([
      'Buchungsdatum;Partnername;Betrag;Währung;Zahlungsreferenz',
      '11.11.2026;Maria Huber;-30,00;EUR;Rückzahlung Guthaben RE-2026-1003',
    ].join('\n'));
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    expect(zeileVon('Maria Huber')).toHaveTextContent(/Rückzahlung €\s30,00/);
    expect(screen.getAllByText(/^−€\s30,00$/).length).toBeGreaterThan(0);
    expect(screen.getByRole('checkbox', { name: /Abbuchung vom 11\.11\.2026 über €\s30,00 verbuchen/ })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: '1 Bewegung verbuchen' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Rückzahlungen zusammen €\s30,00/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Verbuchen' }));
    await waitFor(() => expect(kontoauszugVerbuchen).toHaveBeenCalled());
    expect(kontoauszugVerbuchen.mock.calls[0][0][0]).toMatchObject({
      richtung: 'aus', betrag: 30, hinweis: 'Kontoauszug: Rückzahlung an Maria Huber — Rückzahlung Guthaben RE-2026-1003',
      teile: [{ rechnung: 'r3', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 30 }],
    });
  });

  it('eine Datei, die kein Auszug ist, sagt, was zu tun ist — nichts wird geraten', async () => {
    zeige();
    await dateiWaehlen('Name;Ort\nHuber;Wien\nMaier;Graz');
    expect(await screen.findByText(/Datum und Betrag nicht erkennen/)).toBeInTheDocument();
  });
});

/**
 * PAKET 15 (Durchsicht vom 23.11.2026): die Zeile zeigt, was die Entscheidung
 * braucht (D3-T11), das Übrige steht im Fenster „Zuordnung“ — und zwar alles.
 */
describe('Kontoauszug: Zeile, Fenster und Datei (Paket 15)', () => {
  const zeilen = (...z: string[]) => ['Buchungsdatum;Partnername;Betrag;Währung;Zahlungsreferenz', ...z].join('\n');
  const fenster = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
    return screen.findByRole('dialog', { name: 'Zuordnung' });
  };

  it('der Stempel ist die Rechnungsnummer, nicht das Datum; Betrag und Nummer stehen je einmal', async () => {
    zeige();
    await dateiWaehlen();
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    const zeile = zeileVon('Maria Huber');
    expect(zeile.querySelector('.zeile-nr')).toHaveTextContent('RE-2026-1001');
    expect(zeile.textContent!.match(/120,00/g)).toHaveLength(1);
    expect(zeile.textContent!.match(/RE-2026-1001/g)).toHaveLength(1);
    // Ohne Zuordnung: der Zweck, an dem man die Bewegung erkennt, und kein Stempel.
    const offeneZeile = zeileVon('Unbekannt GmbH');
    expect(offeneZeile.querySelector('.zeile-nr')).toBeNull();
    expect(offeneZeile).toHaveTextContent('10.11.2026 · Danke');
    expect(offeneZeile).toHaveTextContent('Keine Rechnungsnummer im Zweck');
  });

  it('der Grund und der Zweck stehen im Fenster — nichts ist verloren', async () => {
    zeige();
    await dateiWaehlen();
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    expect(zeileVon('Maria Huber')).not.toHaveTextContent('Gleicht');
    const f = await fenster('Maria Huber');
    expect(within(f).getByText('Gleicht RE-2026-1001 aus.')).toBeInTheDocument();
    expect(within(f).getByText('Zweck').nextElementSibling).toHaveTextContent('RE-2026-1001');
    expect(within(f).getByText('Eingang').nextElementSibling).toHaveTextContent(/€\s120,00/);
    expect(within(f).getByText('Buchungstag').nextElementSibling).toHaveTextContent('10.11.2026');
  });

  it('bleibt gleich: der Kunde der Rechnung steht da, auch wenn die Bank jemand anderen nennt', async () => {
    zeige();
    await dateiWaehlen(zeilen('10.11.2026;Hausverwaltung Berger;120,00;EUR;RE-2026-1001'));
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    expect(zeileVon('Hausverwaltung Berger')).toHaveTextContent('Maria Huber');
  });

  it('bleibt gleich: Teilzahlung, Skonto und Mahnkosten sind in der Zeile zu sehen', async () => {
    offen = [
      { ...OFFEN[0], skontoProzent: 2, skontoBis: '2026-11-20' } as typeof OFFEN[0],
      { ...OFFEN[1], mahnstufe: 1, mahnspesen: 5 } as typeof OFFEN[0],
    ];
    zeige();
    await dateiWaehlen(zeilen(
      '10.11.2026;Maria Huber;117,60;EUR;RE-2026-1001',
      '11.11.2026;Meier Nord;300,00;EUR;RE-2026-1002',
      '12.11.2026;Meier Süd;305,00;EUR;RE-2026-1002',
    ));
    await screen.findByRole('heading', { name: /Zugeordnet \(3\)/ });
    expect(zeileVon('Maria Huber')).toHaveTextContent(/€\s117,60 \+ Skonto €\s2,40/);
    expect(zeileVon('Meier Nord')).toHaveTextContent(/Teilzahlung — offen bleiben €\s300,00/);
    expect(zeileVon('Meier Süd')).toHaveTextContent(/€\s300,00 \+ Mahnkosten €\s5,00/);
  });

  it('fragt die Mahnungen aller gemahnten Rechnungen auf einmal, jede behält ihre Forderung', async () => {
    listMahnungenZuRechnungen.mockClear();
    offen = [
      { ...OFFEN[0], mahnstufe: 1, mahnspesen: 5 } as typeof OFFEN[0],
      { ...OFFEN[1], mahnstufe: 2, mahnspesen: 5 } as typeof OFFEN[0],
      { ...OFFEN[1], id: 'r3', invoiceNumber: 'RE-2026-1003' },
    ];
    listMahnungenZuRechnungen.mockResolvedValueOnce(new Map([
      ['r1', [{ datum: '2026-11-05', inhalt: { forderung: 7 } }]],
      ['r2', [{ datum: '2026-11-05', inhalt: { forderung: 9 } }, { datum: '2026-11-08', inhalt: { forderung: 12 } }]],
    ]));
    zeige();
    await dateiWaehlen(zeilen('10.11.2026;Maria Huber;127,00;EUR;RE-2026-1001', '11.11.2026;Meier Nord;612,00;EUR;RE-2026-1002'));
    await screen.findByRole('heading', { name: /Zugeordnet \(2\)/ });
    expect(zeileVon('Maria Huber')).toHaveTextContent(/€\s120,00 \+ Mahnkosten €\s7,00/);
    expect(zeileVon('Meier Nord')).toHaveTextContent(/€\s600,00 \+ Mahnkosten €\s12,00/);
    expect(listMahnungenZuRechnungen.mock.calls).toEqual([['perl', ['r1', 'r2']]]);
  });

  it('bleibt gleich: eine Sammelüberweisung zeigt je Rechnung Nummer, Kunde und Betrag', async () => {
    zeige();
    await dateiWaehlen(zeilen('10.11.2026;Hausverwaltung Berger;720,00;EUR;RE-2026-1001 und RE-2026-1002'));
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    const zeile = zeileVon('Hausverwaltung Berger');
    expect(zeile).toHaveTextContent(/RE-2026-1001 \(?Maria Huber\)?: €\s120,00/);
    expect(zeile).toHaveTextContent(/RE-2026-1002 \(?Bau Meier GmbH\)?: €\s600,00/);
  });

  it('„Bitte prüfen“: der eine Grund steht an der Zeile, das Übrige im Fenster', async () => {
    zeige();
    await dateiWaehlen(zeilen('10.11.2026;Hausverwaltung Berger;50,00;EUR;Teilzahlung 2026-1001'));
    await screen.findByRole('heading', { name: /Bitte prüfen \(1\)/ });
    const zeile = zeileVon('Hausverwaltung Berger');
    expect(zeile).toHaveTextContent('bitte prüfen, ob die Rechnung gemeint ist');
    expect(zeile).not.toHaveTextContent('Teilzahlung auf');
    expect(screen.getByRole('checkbox', { name: /über €\s50,00 verbuchen/ })).not.toBeChecked();
    const f = await fenster('Hausverwaltung Berger');
    expect(within(f).getByText('Teilzahlung auf RE-2026-1001.')).toBeInTheDocument();
    expect(within(f).getByText(/offen bleiben €\s70,00/)).toBeInTheDocument();
  });

  it('V11: „Bitte prüfen“ steht über „Zugeordnet“ — und ohne Datei gibt es genau einen gefüllten Knopf', async () => {
    // Gegenprobe: vorher stand das schon Vorgewählte zuerst, und „Datei wählen“ stand zweimal da (Kopf und Blatt).
    const { container } = zeige();
    const datei = screen.getAllByRole('button', { name: 'Datei wählen' });
    expect(datei).toHaveLength(1);
    // Im Blatt, nicht im Kopf: dort steht er auf jeder Breite, am Handy ohne schwebenden Zweiten.
    expect(datei[0].closest('.karte')).not.toBeNull();
    expect(container.querySelectorAll('.bg-brand')).toHaveLength(1);
    await dateiWaehlen(zeilen(
      '10.11.2026;Maria Huber;120,00;EUR;RE-2026-1001',
      '11.11.2026;Hausverwaltung Berger;50,00;EUR;Teilzahlung 2026-1002',
      '12.11.2026;Unbekannt GmbH;77,70;EUR;Danke',
    ));
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    expect(screen.getAllByRole('heading', { name: /\(1\)$/ }).map((h) => /([A-Z].+?)1 \(1\)/.exec(h.textContent ?? '')?.[1]))
      .toEqual(['Bitte prüfen', 'Zugeordnet', 'Ohne Zuordnung']);
  });

  it('G6: eine nur teilweise zugeordnete Bewegung nennt beim neuen Einlesen den Rest', async () => {
    const { kontoauszugSchonVerbucht } = await import('@/lib/db/kontoauszug');
    vi.mocked(kontoauszugSchonVerbucht).mockImplementationOnce(async (k) => new Map(k.map((x) => [x, { am: 1, rest: 50 }])));
    zeige();
    await dateiWaehlen(zeilen('10.11.2026;Maria Huber;120,00;EUR;RE-2026-1001'));
    await screen.findByRole('heading', { name: /Schon erfasst \(1\)/ });
    expect(screen.getByText(/Verbucht sind €\s70,00; €\s50,00 sind keiner Rechnung zugeordnet/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('bleibt gleich: „Schon erfasst“ nennt den Grund an der Zeile — sie öffnet kein Fenster und hat kein Kästchen', async () => {
    const { kontoauszugSchonVerbucht } = await import('@/lib/db/kontoauszug');
    vi.mocked(kontoauszugSchonVerbucht).mockImplementationOnce(async (k) => new Map(k.map((x) => [x, { am: 1 }])) as never);
    zeige();
    await dateiWaehlen(zeilen('10.11.2026;Maria Huber;120,00;EUR;RE-2026-1001'));
    await screen.findByRole('heading', { name: /Schon erfasst \(1\)/ });
    expect(screen.getByText('Diese Bewegung ist schon verbucht.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Maria Huber/ })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.querySelector('.zeile-pfeil')).toBeNull();
  });

  it('ein Pfeil an jeder Zeile, die ein Fenster öffnet; der Platz des Kästchens bleibt, wo keines ist', async () => {
    zeige();
    await dateiWaehlen();
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    for (const name of ['Maria Huber', 'Unbekannt GmbH']) {
      expect(zeileVon(name).querySelector('.zeile-pfeil')).not.toBeNull();
      expect(zeileVon(name).querySelectorAll('.auszug-wahl')).toHaveLength(1);
      expect(zeileVon(name).querySelector('.zeile-zahlen-betrag')).not.toBeNull();
    }
  });

  it('Blatt „Datei“ als Wertpaare — auch, was als was gelesen wurde und was nicht abgeglichen ist', async () => {
    zeige();
    await dateiWaehlen(zeilen('10.11.2026;Maria Huber;120,00;EUR;RE-2026-1001', '11.11.2026;Muster AG;80,00;CHF;RE-2026-1002'));
    await screen.findByRole('heading', { name: 'Datei' });
    const wert = (wort: string) => screen.getByText(wort, { selector: 'dt' }).nextElementSibling;
    expect(wert('Form')).toHaveTextContent('CSV mit Kopfzeile');
    expect(wert('Erkannt')).toHaveTextContent(/Buchungstag.*Betrag/);
    expect(wert('Zeitraum')).toHaveTextContent('10.11.2026');
    expect(screen.getByText(/Nicht abgeglichen: 1 in fremder Währung/)).toBeInTheDocument();
    expect(document.querySelector('.seitenkopf-meta')).toHaveTextContent('umsaetze.csv');
  });

  /** Ablegen wie aus dem Explorer: `types` nennt „Files“, die Dateien kommen erst beim Loslassen. */
  function ablegen(...namen: string[]) {
    const dateien = namen.map((name) => {
      const f = new File([CSV], name, { type: 'text/csv' });
      Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new TextEncoder().encode(CSV).buffer) });
      return f;
    });
    const ziel = screen.getByRole('heading', { level: 1 });
    const ereignis = createEvent.drop(ziel, { dataTransfer: { types: ['Files'], files: dateien } });
    fireEvent(ziel, ereignis);
    return ereignis;
  }

  it('eine abgelegte Datei wird gelesen wie eine gewählte; zwei auf einmal nicht', async () => {
    zeige();
    ablegen('eins.csv', 'zwei.csv');
    expect(await screen.findByText('Bitte eine Datei nach der anderen ablegen.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Datei' })).toBeNull();
    ablegen('eins.csv');
    expect(await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ })).toBeInTheDocument();
  });

  it('bei offener Rückfrage ändert eine abgelegte Datei nichts — und verlässt die Seite nicht', async () => {
    zeige();
    await dateiWaehlen();
    await userEvent.click(await screen.findByRole('button', { name: '1 Bewegung verbuchen' }));
    await screen.findByRole('dialog');
    const { kontoauszugSchonVerbucht } = await import('@/lib/db/kontoauszug');
    vi.mocked(kontoauszugSchonVerbucht).mockClear();
    const ziel = document.querySelector('h1')!;
    const ereignis = createEvent.drop(ziel, { dataTransfer: { types: ['Files'], files: [new File([CSV], 'neu.csv')] } });
    fireEvent(ziel, ereignis);
    expect(ereignis.defaultPrevented).toBe(true);
    expect(kontoauszugSchonVerbucht).not.toHaveBeenCalled();
    expect(document.querySelector('.seitenkopf-meta')).toHaveTextContent('umsaetze.csv');
  });
});

/** E-B15. Gegenprobe: vorher stand die Rückbuchung nur als Zahl unter „Nicht abgeglichen“, eine im Text erkennbare unter „Nicht Rechnungen betreffend“. */
describe('Rücklastschrift', () => {
  const datei = (...z: string[]) => ['Buchungsdatum;Partnername;Betrag;Währung;Zahlungsreferenz', ...z].join('\n');
  const BEZAHLT = { ...OFFEN[0], id: 'r9', invoiceNumber: 'RE-2026-1009', bezahltBetrag: 120, paymentStatus: 'Bezahlt' };
  const ZAHLUNG: FruehereZahlungZeile = { rechnungId: 'r9', nummer: 'RE-2026-1009', datum: '2026-10-05', art: 'Überweisung', betrag: 120, gruppe: 'g', summe: 120 };

  it('wird mit der Zahlung vorgeschlagen, die die Bank zurückholt — nicht vorgewählt — und als solche verbucht', async () => {
    kontoauszugFruehere.mockResolvedValue([ZAHLUNG]);
    nachNummer = [BEZAHLT];
    kontoauszugVerbuchen.mockImplementation(async (p) => p.map((x) => ({ kennung: x.kennung, ergebnis: 'gebucht' as const })));
    zeige();
    // Ohne Rechnungsnummer: die bezahlte Rechnung kommt erst über den Betrag der früheren Zahlung.
    await dateiWaehlen(datei('10.11.2026;Maria Huber;-120,00;EUR;SEPA Rücklastschrift'));
    await screen.findByRole('heading', { name: /Bitte prüfen \(1\)/ });
    expect(kontoauszugFruehere).toHaveBeenCalledWith([120], [], '2026-11-10');
    expect(zeileVon('Maria Huber')).toHaveTextContent('RE-2026-1009');
    expect(zeileVon('Maria Huber')).toHaveTextContent(/Rücklastschrift €\s120,00/);
    expect(zeileVon('Maria Huber')).toHaveTextContent(/zur Zahlung vom 05\.10\.2026 auf RE-2026-1009: die Bank hat sie zurückgeholt/);
    const kaestchen = screen.getByRole('checkbox', { name: /Abbuchung vom 10\.11\.2026/ });
    expect(kaestchen).not.toBeChecked();
    await userEvent.click(kaestchen);
    await userEvent.click(screen.getByRole('button', { name: '1 Bewegung verbuchen' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/^Rücklastschriften zusammen €\s120,00, auf 1 Rechnung/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Verbuchen' }));
    await waitFor(() => expect(kontoauszugVerbuchen).toHaveBeenCalled());
    expect(kontoauszugVerbuchen.mock.calls[0][0][0]).toMatchObject({
      richtung: 'aus', rueckbuchung: true, betrag: 120, hinweis: 'Kontoauszug: Rücklastschrift Maria Huber — SEPA Rücklastschrift',
      teile: [{ rechnung: 'r9', betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung: 120 }],
    });
  });

  it('von Hand: der Schalter macht aus einer Abbuchung eine Rücklastschrift und zeigt die bezahlten Rechnungen', async () => {
    offen = [{ ...OFFEN[0], bezahltBetrag: 60, paymentStatus: 'Teilbezahlt' }, OFFEN[1]];
    kontoauszugVerbuchen.mockImplementation(async (p) => p.map((x) => ({ kennung: x.kennung, ergebnis: 'gebucht' as const })));
    zeige();
    await dateiWaehlen(datei('10.11.2026;Huber M.;-60,00;EUR;Umsatz 4711'));
    await screen.findByRole('heading', { name: /Nicht Rechnungen betreffend \(1\)/ });
    await userEvent.click(screen.getByRole('button', { name: /Huber M\./ }));
    const fenster = await screen.findByRole('dialog');
    expect(within(fenster).queryByRole('option', { name: /RE-2026-1001/ })).toBeNull();
    await userEvent.click(within(fenster).getByRole('switch', { name: /Rücklastschrift: die Bank hat eine Zahlung zurückgeholt/ }));
    expect(within(fenster).queryByRole('option', { name: /RE-2026-1002/ })).toBeNull();
    await userEvent.selectOptions(within(fenster).getByLabelText('Rechnung'), 'r1');
    expect(within(fenster).getByLabelText('Von der Rechnung zurück (€)')).toHaveValue('60');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Übernehmen' }));
    await userEvent.click(await screen.findByRole('button', { name: '1 Bewegung verbuchen' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Verbuchen' }));
    await waitFor(() => expect(kontoauszugVerbuchen).toHaveBeenCalled());
    expect(kontoauszugVerbuchen.mock.calls[0][0][0]).toMatchObject({ rueckbuchung: true, teile: [{ rechnung: 'r1', rueckzahlung: 60 }] });
  });

  it('BLEIBT GLEICH: ohne Anzeichen einer Rückbuchung wird nichts zusätzlich gefragt, und eine Rückzahlung geht ohne das Feld hinaus', async () => {
    zeige();
    await dateiWaehlen();
    await screen.findByRole('heading', { name: /Zugeordnet \(1\)/ });
    expect(kontoauszugFruehere).not.toHaveBeenCalled();
  });
});
