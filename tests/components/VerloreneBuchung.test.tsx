import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { zurueckgelegteAnhaenge } from '@/features/nachrichten/zurueckgelegt';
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

beforeEach(() => {
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
});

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
      { id: expect.any(String), materialId: 'x', materialName: 'Schon da', quantity: 1, projectNumber: 'B-1' },
      { id: expect.any(String), materialId: 'art-7', materialName: 'Kupferrohr 15 mm', quantity: 2.5, projectNumber: 'B-12', einheit: 'm' },
    ]);
    expect(screen.getByTestId('ort')).toHaveTextContent('/material');
  });

  // D1-C3. GEGENPROBE (gesehen): vorher kamen Datum und Notiz nicht mit zurück in den Korb.
  it('„Bis wann“ und die Notiz kommen mit zurück in den Korb', () => {
    zeige();
    act(() => vormerkung.melden?.({
      ...abgelehnt,
      vorgaenge: [{ ...abgelehnt.vorgaenge[0], daten: { ...abgelehnt.vorgaenge[0].daten, note: 'Kiste im Keller', gebraucht_bis: '2026-12-29' } }],
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Erneut anfordern' }));
    const korb = JSON.parse(localStorage.getItem('senklot.warenkorb:perl:m1') ?? '[]');
    expect(korb).toEqual([
      { id: expect.any(String), materialId: 'art-7', materialName: 'Kupferrohr 15 mm', quantity: 2.5, projectNumber: 'B-12', einheit: 'm', note: 'Kiste im Keller', gebrauchtBis: '2026-12-29' },
    ]);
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
    /*
      Ein Hochladen ohne Bytes und ohne Eintrag in der Nachricht lässt sich
      nicht zurückholen — das sagt die Meldung (früher: „Anhänge bitte neu
      anhängen“ für jeden Anhang, auch die, die jetzt mitkommen).
    */
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Der Text liegt wieder im Eingabefeld des Gesprächs. Ein Anhang ließ sich nicht zurückholen — bitte neu anhängen.',
    );
    expect(localStorage.getItem('senklot.nachrichtZurueck.m1.k-9')).toBe('Bin um 10 dort');
    fireEvent.click(screen.getByRole('button', { name: 'Zum Gespräch' }));
    expect(screen.getByTestId('ort')).toHaveTextContent('/nachrichten/k-9');
  });

  /*
    S-5, NACHZUG 29.11.2026: die Anhänge kommen mit. GEGENPROBE (gesehen):
    mit der Meldung von vorher bleibt der Merker der Anhänge leer und der Text
    sagt „Anhänge bitte neu anhängen“ — beide Fälle rot (und der erste, dessen
    Meldung jetzt den nicht zurückholbaren Anhang nennt).
  */
  it('Anhänge vom Gerät kommen mit ihren Bytes zurück, schon hochgeladene als Verweis', async () => {
    zeige();
    act(() => vormerkung.melden?.({
      zeile: 'n1', tabelle: 'nachrichten', grund: 'Dieses Gespräch ist geschlossen',
      vorgaenge: [
        { art: 'hochladen', uid: 'm1', zeile: 'n1', daten: { eimer: 'nachrichten', pfad: 'nachrichten/b/k-9/n1/a1', inhalt: new Uint8Array(4).buffer, inhaltsart: 'image/jpeg', name: 'schaden.jpg' } },
        { art: 'aufruf', uid: 'm1', zeile: 'n1', daten: {
          funktion: 'nachricht_senden',
          parameter: { p_kanal: 'k-9', p_text: 'Siehe Foto', p_anhaenge: [{ id: 'a1', name: 'schaden.jpg' }, { id: 'a2', name: 'plan.pdf' }] },
          anhaenge: [{ id: 'a2', eimer: 'nachrichten', pfad: 'nachrichten/b/k-9/n1/a2' }],
        } },
      ],
    }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Text und Anhänge liegen wieder im Eingabefeld des Gesprächs. Schon hochgeladene Anhänge kommen dazu, sobald das Gespräch wieder offen ist (bis zu sieben Tage).',
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('neu anhängen');
    await waitFor(async () => expect(await zurueckgelegteAnhaenge('m1', 'k-9')).toHaveLength(2));
    const [a1, a2] = await zurueckgelegteAnhaenge('m1', 'k-9');
    expect(a1).toMatchObject({ id: 'a1', name: 'schaden.jpg', inhaltsart: 'image/jpeg' });
    expect(a1.inhalt?.byteLength).toBe(4);
    expect(a2).toMatchObject({ id: 'a2', name: 'plan.pdf', hochgeladen: { eimer: 'nachrichten', pfad: 'nachrichten/b/k-9/n1/a2' } });
  });

  it('nur Anhänge, kein Text: die Meldung springt trotzdem zum Gespräch', async () => {
    zeige();
    act(() => vormerkung.melden?.({
      zeile: 'n2', tabelle: 'nachrichten', grund: 'Dieses Gespräch ist geschlossen',
      vorgaenge: [
        { art: 'hochladen', uid: 'm1', zeile: 'n2', daten: { pfad: 'nachrichten/b/k-9/n2/a1', inhalt: new Uint8Array(4).buffer, inhaltsart: 'application/pdf', name: 'plan.pdf' } },
        { art: 'aufruf', uid: 'm1', zeile: 'n2', daten: { funktion: 'nachricht_senden', parameter: { p_kanal: 'k-9', p_text: '', p_anhaenge: [{ id: 'a1', name: 'plan.pdf' }] } } },
      ],
    }));
    expect(screen.getByRole('alert')).toHaveTextContent('Der Anhang liegt wieder im Eingabefeld des Gesprächs.');
    expect(localStorage.getItem('senklot.nachrichtZurueck.m1.k-9')).toBeNull();
    await waitFor(async () => expect(await zurueckgelegteAnhaenge('m1', 'k-9')).toHaveLength(1));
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
