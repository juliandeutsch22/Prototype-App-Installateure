import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import Schnellwahl from '@/app/Schnellwahl';
import { fotoAbholen, fotoUebergeben } from '@/features/nachrichten/fotoUebergabe';

/**
 * DAS PLUS DER FUSSINSEL (V11, 24.12.2026): fünf vorhandene Wege, dieselbe
 * Baustelle wie in den Formularen, und nichts, was Rolle oder Module nicht
 * hergeben.
 */
let auth: { user: Record<string, unknown>; company: Record<string, unknown>; einblick: unknown };
let vorbelegung: { nr: string } | null | undefined;
const kanalBaustelle = vi.fn();
const listProjectsByNumbers = vi.fn();

vi.mock('@/app/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/features/projects/useBaustelleVorbelegung', () => ({ useBaustelleVorbelegung: () => vorbelegung }));
vi.mock('@/lib/db/nachrichten', () => ({ kanalBaustelle: (...a: unknown[]) => kanalBaustelle(...a) }));
vi.mock('@/lib/db/projects', () => ({ listProjectsByNumbers: (...a: unknown[]) => listProjectsByNumbers(...a) }));

function Ort() {
  const o = useLocation();
  return <output data-testid="ort">{o.pathname + o.search}{o.state ? ` ${JSON.stringify(o.state)}` : ''}</output>;
}
const schliessen = vi.fn();
const zeige = () => render(
  <MemoryRouter><ToastProvider><Schnellwahl offen onSchliessen={schliessen} /><Ort /></ToastProvider></MemoryRouter>,
);
const blatt = async () => within(await screen.findByRole('dialog', { name: 'Was möchtest du tun?' }));
const wege = (b: Awaited<ReturnType<typeof blatt>>) =>
  [...b.queryAllByRole('link'), ...b.queryAllByRole('button')].map((e) => e.textContent ?? '');

beforeEach(() => {
  auth = {
    user: { uid: 'm1', companyId: 'perl', role: 'Mitarbeiter', displayName: 'Max' },
    company: { id: 'perl', modules: {} },
    einblick: null,
  };
  vorbelegung = { nr: 'B-1' };
  schliessen.mockReset();
  kanalBaustelle.mockReset().mockResolvedValue('kanal-b1');
  listProjectsByNumbers.mockReset().mockResolvedValue([{ id: 'p1', projectNumber: 'B-1', customerName: 'Familie Huber' }]);
});

describe('Die Wege hinter dem Plus', () => {
  it('nennt die Baustelle und gibt sie jedem Formular mit', async () => {
    zeige();
    const b = await blatt();
    expect(await b.findByText('Für Familie Huber')).toBeInTheDocument();
    expect(b.getByRole('link', { name: /Schein schreiben/ })).toHaveAttribute('href', '/worksheet?projekt=B-1');
    expect(b.getByRole('link', { name: /Material anfordern/ })).toHaveAttribute('href', '/material?projekt=B-1');
    await userEvent.click(b.getByRole('link', { name: /Zeit nachtragen/ }));
    expect(screen.getByTestId('ort')).toHaveTextContent('/time {"vonHand":true,"projectNumber":"B-1"}');
    expect(schliessen).toHaveBeenCalled();
  });

  it('ist die Baustelle nicht eindeutig, behauptet sie keine — und ohne sie gibt es kein Foto', async () => {
    vorbelegung = null;
    zeige();
    const b = await blatt();
    expect(b.getByText('Die Baustelle wählst du im nächsten Schritt.')).toBeInTheDocument();
    expect(b.getByRole('link', { name: /Schein schreiben/ })).toHaveAttribute('href', '/worksheet');
    expect(b.queryByRole('button', { name: /Foto machen/ })).toBeNull();
    await userEvent.click(b.getByRole('button', { name: /Nachricht schreiben/ }));
    expect(screen.getByTestId('ort')).toHaveTextContent('/nachrichten');
    expect(kanalBaustelle).not.toHaveBeenCalled();
  });

  it('bietet nur an, was die Module des Betriebs hergeben', async () => {
    auth.company = { id: 'perl', modules: { material: false } };
    zeige();
    const b = await blatt();
    await b.findByText('Für Familie Huber');
    expect(wege(b).some((w) => w.includes('Material anfordern'))).toBe(false);
    expect(wege(b).some((w) => w.includes('Schein schreiben'))).toBe(true);
  });

  it('im Einblick des Supports führt kein Weg in ein Gespräch', async () => {
    auth.einblick = { grund: 'Test' };
    zeige();
    const b = await blatt();
    await b.findByText('Für Familie Huber');
    expect(b.queryByRole('button', { name: /Foto machen/ })).toBeNull();
    expect(b.queryByRole('button', { name: /Nachricht schreiben/ })).toBeNull();
  });
});

describe('Foto machen', () => {
  const bild = new File(['x'], 'foto.jpg', { type: 'image/jpeg' });

  it('öffnet das Gespräch der Baustelle und legt das Foto dort bereit — einmal', async () => {
    zeige();
    const b = await blatt();
    await b.findByRole('button', { name: /Foto machen/ });
    await userEvent.upload(b.getByLabelText('Foto aufnehmen'), bild);
    await waitFor(() => expect(screen.getByTestId('ort')).toHaveTextContent('/nachrichten/kanal-b1'));
    expect(kanalBaustelle).toHaveBeenCalledWith('p1');
    expect(fotoAbholen('kanal-b1')).toEqual([bild]);
    await new Promise((r) => setTimeout(r, 0));
    expect(fotoAbholen('kanal-b1')).toEqual([]);
  });

  it('geht das Gespräch nicht auf, sagt die App es und bleibt stehen', async () => {
    kanalBaustelle.mockRejectedValue(new Error('kein Netz'));
    zeige();
    const b = await blatt();
    await b.findByRole('button', { name: /Foto machen/ });
    await userEvent.upload(b.getByLabelText('Foto aufnehmen'), bild);
    expect(await screen.findByText(/Gespräch der Baustelle konnte nicht geöffnet werden|kein Netz/)).toBeInTheDocument();
    expect(schliessen).not.toHaveBeenCalled();
    expect(b.getByRole('button', { name: /Foto machen/ })).toBeEnabled();
  });

  it('ein Foto für ein anderes Gespräch bleibt nicht liegen', async () => {
    fotoUebergeben('kanal-b1', [bild]);
    expect(fotoAbholen('kanal-fremd')).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(fotoAbholen('kanal-b1')).toEqual([]);
  });
});
