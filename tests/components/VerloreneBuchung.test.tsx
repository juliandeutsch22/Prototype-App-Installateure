import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import VerloreneBuchung from '@/components/VerloreneBuchung';

/**
 * WAS DIE MELDUNG ÜBER EINEN VERLORENEN VORGANG SAGT (Durchsicht 23.11.2026,
 * S-5 und P-1).
 *
 * S-5: Eine vorgemerkte Anforderung, die der Server ablehnte, meldete nur
 * „eine vorgemerkte Buchung konnte nicht gesendet werden“ — welcher Artikel,
 * welche Baustelle, warum, stand nirgends. Eine abgelehnte Nachricht war samt
 * Text weg. Jetzt: Inhalt und Grund; „Erneut anfordern“ legt die Position in
 * den Warenkorb; der Text der Nachricht liegt wieder im Eingabefeld.
 *
 * P-1: ein gesicherter Schein nennt den Ort „Nicht angekommen“.
 *
 * GEGENPROBE (gesehen): mit dem Zweig von vorher (`main`) fehlen Artikel,
 * Grund und Knopf, und kein Text wird zurückgelegt — „Anforderung“,
 * „Erneut anfordern“, „Nachricht“ und „Schein gesichert“ sind rot. Die
 * Fälle in `PremiumRueckmeldung.test.tsx` bleiben unverändert grün.
 */
type Fehlschlag = Record<string, unknown>;
const vormerkung = vi.hoisted(() => ({ melden: null as null | ((f: Fehlschlag) => void) }));
vi.mock('@/lib/sync/ausgangsfach', () => ({
  beiVormerkungFehlgeschlagen: (f: null | ((f: Fehlschlag) => void)) => { vormerkung.melden = f; },
  beiVormerkungGesichert: () => undefined,
  zurueckholen: async () => [],
  nachsenden: async () => ({ gesendet: 0, abgelehnt: 0, offen: 0 }),
  FACH_GELEERT: 'senklot:ausgangsfach',
}));

function Ort() {
  const ort = useLocation();
  return <p data-testid="ort">{ort.pathname}</p>;
}

function zeige() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <ToastProvider>
        <VerloreneBuchung />
        <Routes><Route path="*" element={<Ort />} /></Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.clear());

describe('Anforderung (S-5)', () => {
  const abgelehnt = {
    zeile: 'a1', tabelle: 'material_orders', grund: 'Diesen Artikel gibt es nicht mehr',
    vorgaenge: [{
      art: 'anlegen', uid: 'm1',
      daten: {
        company_id: 'perl', user_id: 'm1', material_id: 'art-7', material_name: 'Kupferrohr 15 mm',
        quantity: 2.5, einheit: 'm', project_number: 'B-12', is_urgent: false,
      },
    }],
  };

  it('nennt Artikel, Menge, Baustelle und den Grund des Servers', () => {
    zeige();
    act(() => vormerkung.melden?.(abgelehnt));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Die vorgemerkte Anforderung „Kupferrohr 15 mm“ (2,5 m, Baustelle B-12) wurde nicht angenommen: Diesen Artikel gibt es nicht mehr.',
    );
  });

  it('„Erneut anfordern“ belegt den Warenkorb vor und öffnet die Anforderung', () => {
    localStorage.setItem('senklot.warenkorb:perl:m1', JSON.stringify([{ materialId: 'x', materialName: 'Schon da', quantity: 1, projectNumber: 'B-1' }]));
    zeige();
    act(() => vormerkung.melden?.(abgelehnt));
    fireEvent.click(screen.getByRole('button', { name: 'Erneut anfordern' }));
    const korb = JSON.parse(localStorage.getItem('senklot.warenkorb:perl:m1') ?? '[]');
    expect(korb).toEqual([
      { materialId: 'x', materialName: 'Schon da', quantity: 1, projectNumber: 'B-1' },
      { materialId: 'art-7', materialName: 'Kupferrohr 15 mm', quantity: 2.5, projectNumber: 'B-12', einheit: 'm' },
    ]);
    expect(screen.getByTestId('ort')).toHaveTextContent('/material');
  });
});

describe('Nachricht (S-5)', () => {
  it('der Text liegt wieder im Merker des Gesprächs, die Meldung springt hin', () => {
    zeige();
    act(() => vormerkung.melden?.({
      zeile: 'n1', tabelle: 'nachrichten', grund: 'Dieses Gespräch gibt es nicht',
      vorgaenge: [
        { art: 'hochladen', uid: 'm1', daten: { eimer: 'nachrichten', pfad: 'x' } },
        { art: 'aufruf', uid: 'm1', daten: { funktion: 'nachricht_senden', parameter: { p_kanal: 'k-9', p_text: 'Bin um 10 dort' } } },
      ],
    }));
    expect(screen.getByRole('alert')).toHaveTextContent('Der Text liegt wieder im Eingabefeld des Gesprächs (Anhänge bitte neu anhängen).');
    expect(localStorage.getItem('senklot.nachrichtZurueck.m1.k-9')).toBe('Bin um 10 dort');
    fireEvent.click(screen.getByRole('button', { name: 'Zum Gespräch' }));
    expect(screen.getByTestId('ort')).toHaveTextContent('/nachrichten/k-9');
  });
});

describe('Handwerksschein (P-1)', () => {
  it('gesichert: nennt den Ort „Nicht angekommen“ und führt zu den Scheinen', () => {
    zeige();
    act(() => vormerkung.melden?.({ zeile: 's1', tabelle: 'work_sheets', grund: 'Verworfen', gesichert: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('Er liegt samt Unterschriften unter Handwerksscheine, „Nicht angekommen“');
    fireEvent.click(screen.getByRole('button', { name: 'Zu den Scheinen' }));
    expect(screen.getByTestId('ort')).toHaveTextContent('/worksheets');
  });

  it('nicht zu sichern: sagt, dass er im Fach bleibt', () => {
    zeige();
    act(() => vormerkung.melden?.({ zeile: 's2', tabelle: 'work_sheets', grund: 'Verworfen', gesichert: false, behalten: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('bleibt deshalb unter „Noch nicht gesendet“ liegen');
  });
});
