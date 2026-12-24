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
  nachSchlussrechnung: null,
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
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 1, minuten: 510 } };
    oeffnen();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Nach der Schlussrechnung dazugekommen: ein unterschriebener Schein und 8,5 h Arbeitszeit/))
      .toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Rechnung stellen' })).toBeInTheDocument();
    // Kein Punkt „nicht verrechnet“ und keine Sperre: der Knopf heißt weiter „Abschließen“.
    expect(within(dialog).queryByText(/nicht verrechnet/)).toBeNull();
    const knopf = within(dialog).getByRole('button', { name: 'Abschließen' });
    expect(knopf).toBeEnabled();
  });

  it('mehrere Scheine, nur Stunden — je in Worten', async () => {
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 3, minuten: 0 } };
    oeffnen();
    expect(await screen.findByText(/dazugekommen: 3 unterschriebene Scheine — gilt/)).toBeInTheDocument();
  });

  it('bleibt gleich: ohne Dazugekommenes (oder ohne den Schlüssel einer älteren Datenbank) keine Zeile', async () => {
    lage = { ...NICHTS, nachSchlussrechnung: { scheine: 0, minuten: 0 } };
    const { unmount } = oeffnen();
    expect(await screen.findByText(/Nichts ist mehr offen/)).toBeInTheDocument();
    expect(screen.queryByText(/Nach der Schlussrechnung/)).toBeNull();
    unmount();
    const { nachSchlussrechnung: _weg, ...ohneSchluessel } = NICHTS;
    void _weg;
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
