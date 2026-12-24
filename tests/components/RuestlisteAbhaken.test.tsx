import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import { MemoryRouter } from 'react-router-dom';

/**
 * Nachtest 01.10.2026 — Rüstliste: mit „eingeladen“ bucht die Datenbank den
 * Lagerabgang. Zurücknehmen geht nur am selben Tag; danach über die Retoure.
 */
const umschalten = vi.fn<(...a: unknown[]) => Promise<number>>(async () => 0);
vi.mock('@/lib/db/einsatzMaterial', () => ({ ladenUmschalten: (...a: unknown[]) => umschalten(...a) }));
let rolle = 'Mitarbeiter';
let module: Record<string, boolean> | undefined;
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'm1', name: 'Max', companyId: 'perl', role: rolle },
    company: { modules: module },
  }),
}));
vi.mock('@/lib/time', async () => {
  const echt = await vi.importActual<typeof import('@/lib/time')>('@/lib/time');
  return { ...echt, todayStr: () => '2026-10-01' };
});

const { default: RuestlisteAbhaken } = await import('@/features/assignments/RuestlisteAbhaken');

const POS = [
  { id: 'a', name: 'Kupferrohr 15', menge: 10, einheit: 'm', materialId: 'k1' },
  { id: 'b', name: 'Pressfitting', menge: 4, einheit: 'Stk', materialId: 'k2' },
];

beforeEach(() => {
  umschalten.mockClear();
  rolle = 'Mitarbeiter';
  module = undefined;
});

describe('Rüstliste abhaken', () => {
  it('sagt, dass vom Lager abgebucht ist, und lässt heute zurücknehmen', async () => {
    const heute = new Date('2026-10-01T06:12:00').getTime();
    render(<RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS}
      geladen={{ a: { von: 'Max', am: heute, gebucht: 10, material: 'k1' } }} />);
    expect(screen.getByText(/eingeladen von Max · vom Lager abgebucht/)).toBeInTheDocument();
    const box = screen.getByLabelText(/Kupferrohr 15/);
    expect(box).not.toBeDisabled();
    await userEvent.click(box);
    expect(umschalten).toHaveBeenCalledWith('perl', '2026-10-01', 'PR-1', 'a', false, 'Max');
  });

  it('von gestern lässt sich nicht mehr zurücknehmen — Retoure', () => {
    const gestern = new Date('2026-09-30T06:12:00').getTime();
    render(<RuestlisteAbhaken date="2026-09-30" projectNumber="PR-1" positionen={POS}
      geladen={{ a: { von: 'Max', am: gestern, gebucht: 10, material: 'k1' } }} />);
    const box = screen.getByLabelText(/Kupferrohr 15/);
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute('title', expect.stringMatching(/nur am selben Tag/));
  });

  // Runde 6, M5: der Teil der Anforderung kommt über die Abholung, nicht aus dem Regal.
  it('nennt den Teil, der über die Anforderung kommt (M5)', () => {
    render(<RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1"
      positionen={[{ ...POS[0], menge: 6, einheit: 'Stk', angefordert: 2 }]} geladen={{}} />);
    expect(screen.getByText('davon 2 Stk über die Anforderung — dort abholen')).toBeInTheDocument();
  });

  it('Gegenprobe: ohne Anforderung kein Satz dazu (M5)', () => {
    render(<RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} />);
    expect(screen.queryByText(/über die Anforderung/)).toBeNull();
  });

  it('erklärt den Haken', () => {
    /*
      Auf der Seite steht der Satz in „Hilfe zu dieser Seite“ (D1-T3); ohne sie
      — wie hier — hinter dem „i“. Offen unter jeder Liste steht er nicht mehr.
    */
    render(<RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} />);
    expect(screen.queryByText(/Der Haken bucht/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Was bedeutet der Haken?' }));
    expect(screen.getByText(/Der Haken bucht Lagermaterial vom Bestand ab/)).toBeInTheDocument();
  });

  // Runde 3, G15: der Haken bucht ab — und sagt es.
  it('bestätigt „eingeladen“ mit der abgebuchten Menge', async () => {
    umschalten.mockResolvedValueOnce(1);
    render(<ToastProvider><RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} /></ToastProvider>);
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    expect(await screen.findByText('1 Stk abgebucht')).toBeInTheDocument();
    expect(screen.getByText(/eingeladen von Max · vom Lager abgebucht/)).toBeInTheDocument();
  });

  it('sagt es, wenn nichts vom Lager abgebucht wurde', async () => {
    umschalten.mockResolvedValueOnce(0);
    render(<ToastProvider><RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} /></ToastProvider>);
    await userEvent.click(screen.getByLabelText(/Kupferrohr 15/));
    expect(await screen.findByText('Eingeladen — nichts vom Lager abgebucht')).toBeInTheDocument();
  });

  it('bestätigt das Zurücknehmen als „Einladen zurückgenommen“, nicht als Retoure', async () => {
    umschalten.mockResolvedValueOnce(10);
    const heute = new Date('2026-10-01T06:12:00').getTime();
    render(<ToastProvider><RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS}
      geladen={{ a: { von: 'Max', am: heute, gebucht: 10, material: 'k1' } }} /></ToastProvider>);
    await userEvent.click(screen.getByLabelText(/Kupferrohr 15/));
    expect(await screen.findByText('Einladen zurückgenommen — 10 m wieder im Lager')).toBeInTheDocument();
  });

  // D1-I16: ein Fehlgriff ist mit einem Tipp zurück — über dieselbe Buchung wie der zweite Tipp auf die Zeile.
  it('„Rückgängig“ in der Meldung nimmt den Haken zurück', async () => {
    umschalten.mockResolvedValueOnce(4).mockResolvedValueOnce(4);
    render(<ToastProvider><RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} /></ToastProvider>);
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    await userEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    expect(umschalten).toHaveBeenLastCalledWith('perl', '2026-10-01', 'PR-1', 'b', false, 'Max');
    expect(await screen.findByText('Einladen zurückgenommen — 4 Stk wieder im Lager')).toBeInTheDocument();
    expect(screen.getByLabelText(/Pressfitting/)).not.toBeChecked();
  });

  it('„Rückgängig“ nach einem zweiten Tipp bucht nicht noch einmal', async () => {
    // Eingeladen von heute: sonst sperrt das Kästchen („nur am selben Tag“).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-01T06:12:00'));
    umschalten.mockResolvedValueOnce(4).mockResolvedValueOnce(4);
    render(<ToastProvider><RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} /></ToastProvider>);
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    const knopf = await screen.findByRole('button', { name: 'Rückgängig' });
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    await screen.findByText(/Einladen zurückgenommen/);
    if (knopf.isConnected) await userEvent.click(knopf);
    expect(umschalten).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('meldet bei einem Fehlschlag nichts als erledigt', async () => {
    umschalten.mockRejectedValueOnce(new Error('Abhaken darf nur, wer für diesen Einsatz eingeteilt ist'));
    render(<ToastProvider><RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} /></ToastProvider>);
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    expect(await screen.findByRole('alert')).toHaveTextContent(/eingeteilt/);
    expect(screen.queryByText(/abgebucht/)).not.toBeInTheDocument();
  });
});

/*
  „ÜBRIGES ZURÜCKGEBEN“ (20.10.2026): der Satz sagte „über die Retoure“, und
  die lag im „⋯“ einer anderen Seite. Jetzt führt ein Verweis dorthin, mit
  der Baustelle des Einsatzes.
*/
describe('Rüstliste — Übriges zurückgeben', () => {
  const heute = new Date('2026-10-01T06:12:00').getTime();

  it('führt nach dem Einladen zur Rückgabe mit dieser Baustelle', () => {
    render(
      <MemoryRouter>
        <RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1/A" positionen={POS}
          geladen={{ a: { von: 'Max', am: heute, gebucht: 10, material: 'k1' } }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Übriges zurück ans Lager/ }))
      .toHaveAttribute('href', '/material?retoure=1&baustelle=PR-1%2FA');
  });

  it('Gleichbleiben: ohne Eingeladenes, nur zum Ansehen oder ohne Adressleiste kein Verweis', () => {
    const { unmount } = render(
      <MemoryRouter>
        <RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={{}} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /Übriges zurück ans Lager/ })).toBeNull();
    unmount();
    const zweite = render(
      <MemoryRouter>
        <RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} abhakbar={false}
          geladen={{ a: { von: 'Max', am: heute, gebucht: 10, material: 'k1' } }} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /Übriges zurück ans Lager/ })).toBeNull();
    zweite.unmount();
    // Eine Einzelansicht ohne Router (wie die übrigen Prüfungen hier) bricht nicht.
    render(<RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS}
      geladen={{ a: { von: 'Max', am: heute, gebucht: 10, material: 'k1' } }} />);
    expect(screen.queryByRole('link', { name: /Übriges zurück ans Lager/ })).toBeNull();
  });

  /*
    Linkprüfung 23.10.2026: die Buchhaltung sieht Rüstlisten, darf aber
    nicht auf „Material anfordern“ — ein Verweis dorthin wäre ein Weg ins
    Leere. Dasselbe, wenn der Betrieb das Modul Material abgeschaltet hat.
  */
  it('zeigt den Verweis nur, wer „Material anfordern“ auch betreten darf', () => {
    const geladen = { a: { von: 'Max', am: heute, gebucht: 10, material: 'k1' } };
    rolle = 'Buchhaltung';
    const erste = render(
      <MemoryRouter>
        <RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={geladen} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /Übriges zurück ans Lager/ })).toBeNull();
    erste.unmount();
    rolle = 'Verwaltung';
    module = { material: false };
    const zweite = render(
      <MemoryRouter>
        <RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={geladen} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /Übriges zurück ans Lager/ })).toBeNull();
    zweite.unmount();
    module = undefined;
    render(
      <MemoryRouter>
        <RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={geladen} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Übriges zurück ans Lager/ })).toBeInTheDocument();
  });
});

/*
  HAKEN VON ANDEREN (Prüfung 24.12.2026, Material, Fund 8). Die Liste nahm den
  Stand nur beim ersten Anzeigen; mit dem gemerkten Plan war das der vom
  letzten Besuch.
  GEGENPROBE (gesehen, am Code von vorher): „noch 2 von 2“, obwohl abgehakt.
*/
describe('Rüstliste abhaken — der Stand kommt nach', () => {
  const jetzt = new Date('2026-10-01T06:12:00').getTime();
  const VON_TOM = { a: { von: 'Tom', am: jetzt, gebucht: 10, material: 'k1' } };
  const bild = (geladen: Record<string, { von: string; am: number }>) => (
    <ToastProvider>
      <RuestlisteAbhaken date="2026-10-01" projectNumber="PR-1" positionen={POS} geladen={geladen} />
    </ToastProvider>
  );

  it('zeigt einen Haken, den inzwischen jemand gesetzt oder zurückgenommen hat', () => {
    const { rerender } = render(bild({}));
    expect(document.querySelector('.ruestliste-stand')).toHaveTextContent('0 von 2 eingeladen');
    rerender(bild(VON_TOM));
    expect(screen.getByText(/eingeladen von Tom/)).toBeInTheDocument();
    expect(document.querySelector('.ruestliste-stand')).toHaveTextContent('1 von 2 eingeladen');
    rerender(bild({}));
    expect(document.querySelector('.ruestliste-stand')).toHaveTextContent('0 von 2 eingeladen');
  });

  it('der eigene Haken springt nicht zurück: weder während er gesendet wird noch danach', async () => {
    let fertig: (n: number) => void = () => undefined;
    umschalten.mockImplementationOnce(() => new Promise<number>((r) => { fertig = r; }));
    const { rerender } = render(bild({}));
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    // Eine Meldung von vor dem Haken — sie kennt nur Toms Position.
    rerender(bild(VON_TOM));
    expect(screen.getByLabelText(/Pressfitting/)).toBeChecked();
    expect(screen.getByLabelText(/Kupferrohr 15/)).toBeChecked();
    await act(async () => fertig(4));
    expect(screen.getByLabelText(/Pressfitting/)).toBeChecked();
    expect(screen.getByText('Alles eingeladen')).toBeInTheDocument();
  });

  it('bleibt gleich: dieselben Daten noch einmal gezeichnet ändern am eigenen Haken nichts', async () => {
    const { rerender } = render(bild({}));
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    rerender(bild({}));
    expect(screen.getByLabelText(/Pressfitting/)).toBeChecked();
  });

  it('abgelehnt springt nur der eigene Haken zurück, der fremde bleibt', async () => {
    let ab: (e: Error) => void = () => undefined;
    umschalten.mockImplementationOnce(() => new Promise<number>((_r, j) => { ab = j; }));
    const { rerender } = render(bild({}));
    await userEvent.click(screen.getByLabelText(/Pressfitting/));
    rerender(bild(VON_TOM));
    await act(async () => ab(new Error('Failed to fetch')));
    expect(screen.getByLabelText(/Pressfitting/)).not.toBeChecked();
    expect(screen.getByLabelText(/Kupferrohr 15/)).toBeChecked();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
