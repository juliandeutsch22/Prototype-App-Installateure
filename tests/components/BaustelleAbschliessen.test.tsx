import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { AbschlussLage } from '@/lib/db/projects';

/**
 * NACH DER SCHLUSSRECHNUNG DAZUGEKOMMEN (E-B2, Durchsicht 23.11.2026).
 *
 * Der Abschluss zählt „nicht verrechnet“ jetzt wie die Rechnungsansicht: auf
 * einer Pauschalbaustelle mit Schlussrechnung gilt auch spätere Arbeit als mit
 * der Pauschale verrechnet. Damit Zusatzarbeit nicht unbemerkt mit
 * abgeschlossen wird, nennt der Dialog sie in einer eigenen Zeile — ohne
 * Sperre und ohne „Trotzdem abschließen“.
 *
 * GEGENPROBE: ohne die Zeile im Dialog (bzw. ohne `nachSchlussText`) ist
 * „nennt, was nach der Schlussrechnung dazukam“ rot; „bleibt gleich“ ist in
 * beiden Fassungen grün.
 */

const NICHTS: AbschlussLage = {
  status: 'Aktiv', kommendeEinsaetze: 0, naechsterEinsatz: null, scheinEntwuerfe: 0, offeneAnforderungen: 0,
  unverrechneteScheine: 0, unverrechneteMinuten: 0, unverrechnetesMaterial: 0, offeneRechnungen: 0,
  nachSchlussrechnung: null, kommendeTermine: 0, naechsterTermin: null, offeneAngebote: null,
};
let lage: AbschlussLage = NICHTS;

vi.mock('@/lib/db/projects', () => ({
  baustelleAbschlussLage: () => Promise.resolve(lage),
  baustelleAbschliessen: () => Promise.resolve(lage),
}));

const { default: BaustelleAbschliessen } = await import('@/features/projects/BaustelleAbschliessen');

function oeffnen() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <BaustelleAbschliessen projekt={{ id: 'p1', projectNumber: 'B-2026-0041' }} onClose={() => undefined} />
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  lage = NICHTS;
});

describe('Abschluss: nach der Schlussrechnung dazugekommen (E-B2)', () => {
  it('nennt Schein und Stunden in eigener Zeile, mit dem Weg zur Rechnung — ohne Sperre', async () => {
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 1, minuten: 510, material: null } };
    oeffnen();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Nach der Schlussrechnung dazugekommen: ein unterschriebener Schein und 08:30 Std Arbeitszeit/))
      .toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Rechnung stellen' })).toBeInTheDocument();
    // Kein Punkt „nicht verrechnet“ und keine Sperre: der Knopf heißt weiter „Abschließen“.
    expect(within(dialog).queryByText(/nicht verrechnet/)).toBeNull();
    const knopf = within(dialog).getByRole('button', { name: 'Abschließen' });
    expect(knopf).toBeEnabled();
  });

  it('mehrere Scheine, nur Stunden — je in Worten', async () => {
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 3, minuten: 0, material: 0 } };
    oeffnen();
    expect(await screen.findByText(/dazugekommen: 3 unterschriebene Scheine — gilt/)).toBeInTheDocument();
  });

  it('nennt auch Material, das nach der Schlussrechnung ausgegeben wurde (Paket 22)', async () => {
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 1, minuten: 60, material: 2 } };
    const { unmount } = oeffnen();
    expect(await screen.findByText(/dazugekommen: ein unterschriebener Schein, 01:00 Std Arbeitszeit und 2 Materialausgaben — gilt/)).toBeInTheDocument();
    unmount();
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 0, minuten: 0, material: 1 } };
    oeffnen();
    expect(await screen.findByText(/dazugekommen: eine Materialausgabe — gilt/)).toBeInTheDocument();
  });

  it('bleibt gleich: ohne Dazugekommenes (oder ohne den Schlüssel einer älteren Datenbank) keine Zeile', async () => {
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 0, minuten: 0, material: 0 } };
    const { unmount } = oeffnen();
    expect(await screen.findByText(/Nichts ist mehr offen/)).toBeInTheDocument();
    expect(screen.queryByText(/Nach der Schlussrechnung/)).toBeNull();
    unmount();
    const { nachSchlussrechnung: _weg, offeneAngebote: _weg2, kommendeTermine: _weg3, ...ohneSchluessel } = NICHTS;
    void [_weg, _weg2, _weg3];
    lage = ohneSchluessel as AbschlussLage;
    oeffnen();
    expect(await screen.findByText(/Nichts ist mehr offen/)).toBeInTheDocument();
    expect(screen.queryByText(/Nach der Schlussrechnung/)).toBeNull();
  });

  it('bleibt gleich: wirklich Offenes steht weiter als Punkt mit „Trotzdem abschließen“', async () => {
    lage = { ...NICHTS, unverrechneteScheine: 2 };
    oeffnen();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/2 unterschriebene Scheine sind nicht verrechnet/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Trotzdem abschließen' })).toBeInTheDocument();
  });
});

/*
  OFFENE ANGEBOTE UND KOMMENDE TERMINE (A-6, P-12, Paket 22).
  GEGENPROBE: ohne die Punkte in `abschlussPunkte` sind die drei Fälle rot.
*/
describe('Abschluss: offene Angebote und Termine (A-6, P-12)', () => {
  it('ein versendetes Angebot mit offenem Link: Folge und Weg dorthin, ohne Sperre', async () => {
    lage = { ...NICHTS, offeneAngebote: { entwuerfe: 0, versendet: 1, linkOffen: 1, eines: { id: 'q7', nummer: 'AN-2026-0188' } } };
    oeffnen();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Ein Angebot liegt beim Kunden, mit offenem Annahme-Link\. Nimmt er an, ist die Baustelle wieder aktiv/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Zum Angebot' })).toHaveAttribute('href', '/quotes/q7');
    expect(within(dialog).getByRole('button', { name: 'Trotzdem abschließen' })).toBeEnabled();
  });

  it('mehrere: der Weg führt in die offenen Angebote dieser Baustelle', async () => {
    lage = { ...NICHTS, offeneAngebote: { entwuerfe: 1, versendet: 2, linkOffen: 0, eines: null } };
    oeffnen();
    expect(await screen.findByText(/2 Angebote liegen beim Kunden\. Nimmt er an/)).toBeInTheDocument();
    expect(screen.getByText(/Ein Angebot ist noch Entwurf/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Zu den Angeboten' })[0]).toHaveAttribute('href', '/quotes?suche=B-2026-0041');
  });

  it('Termine: Zahl, nächster Tag und der Weg in den Plan', async () => {
    lage = { ...NICHTS, kommendeTermine: 1, naechsterTermin: '2026-12-02' };
    const { unmount } = oeffnen();
    expect(await screen.findByText(/Ein Termin am 02\.12\.2026 bleibt im Plan/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Im Einsatzplan öffnen' })).toHaveAttribute('href', '/assignments/tag?datum=2026-12-02');
    unmount();
    lage = { ...NICHTS, kommendeTermine: 3, naechsterTermin: '2026-12-02' };
    oeffnen();
    expect(await screen.findByText(/3 Termine ab 02\.12\.2026 bleiben im Plan/)).toBeInTheDocument();
  });
});
