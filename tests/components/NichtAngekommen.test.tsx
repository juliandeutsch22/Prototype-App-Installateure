import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { WorkSheet } from '@/types';
import { scheinSichern, gesicherteScheine } from '@/lib/scheinSicherung';

/**
 * DER ABSCHNITT „NICHT ANGEKOMMEN“ IN DER SCHEINLISTE (Durchsicht 23.11.2026,
 * P-1).
 *
 * Bis hierher sagte die Meldung „bitte unter Handwerksscheine nachsehen“ —
 * und dort stand nichts, wenn der Schein nur auf dem Gerät entstanden war.
 * Jetzt liegt er gesichert (echte IndexedDB-Umsetzung, fake-indexeddb) und
 * die Liste bietet: ansehen, als PDF ausgeben (gekennzeichnet als Kopie vom
 * Gerät), „Entwurf wieder aufnehmen“ unter der alten Kennung, vom Gerät
 * löschen. „Unverändert erneut senden“ gibt es NICHT (wartet auf K-7).
 *
 * GEGENPROBE (gesehen): ohne `<NichtAngekommen>` gibt es den Abschnitt nicht
 * — jeder Fall außer „anderes Konto“ ist rot.
 */

let server: (WorkSheet & { id: string }) | undefined;
const getWorkSheet = vi.fn(async () => server);
const restoreWorkSheetDraft = vi.fn(async () => undefined);
vi.mock('@/lib/db/workSheets', () => ({
  getWorkSheet: () => getWorkSheet(),
  restoreWorkSheetDraft: () => restoreWorkSheetDraft(),
}));
const buildWorkSheetPdf = vi.fn(async (...a: unknown[]) => { void a; return new Blob(['%PDF']); });
const shareOrDownloadPdf = vi.fn(async () => 'geladen' as const);
vi.mock('@/features/worksheets/worksheetPdf', () => ({
  buildWorkSheetPdf: (...a: unknown[]) => buildWorkSheetPdf(...a),
  shareOrDownloadPdf: () => shareOrDownloadPdf(),
}));

const { default: NichtAngekommen } = await import('@/features/worksheets/NichtAngekommen');

function Ort() {
  const ort = useLocation();
  return <p data-testid="ort">{`${ort.pathname}${ort.search}`}</p>;
}

function zeige(uid = 'm1', darfSchreiben = true) {
  return render(
    <MemoryRouter initialEntries={['/worksheets']}>
      <ToastProvider>
        <NichtAngekommen uid={uid} darfSchreiben={darfSchreiben} company={{ id: 'perl', name: 'Perl Installationen' } as never} />
        <Routes><Route path="*" element={<Ort />} /></Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

const monteur = { name: 'Max Monteur', bild: 'data:image/png;base64,M', geraetZeit: 1_778_000_000_001 };
const kunde = { name: 'Frau Keller', bild: 'data:image/png;base64,K', geraetZeit: 1_778_000_000_002 };

async function sichern(kennung = 's1', uid = 'm1') {
  await scheinSichern([
    {
      zeile: kennung, tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 1, uid,
      daten: { funktion: 'schein_speichern', parameter: {
        p_id: kennung,
        p_kopf: { project_number: 'B-7', customer_name: 'Familie Keller', datum: '2026-11-20', abrechnung: 'Regie', notizen: 'Im Keller' },
        p_zeiten: [{ datum: '2026-11-20', mitarbeiter: 'Max Monteur', von: '07:00', bis: '09:00', minuten: 120 }],
        p_material: [{ name: 'Dichtung', menge: 2, einheit: 'Stk' }],
        p_fotos: null,
      } },
    },
    {
      zeile: kennung, tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 2, uid,
      daten: { funktion: 'schein_unterschreiben', parameter: { p_id: kennung, p_monteur: monteur, p_kunde: kunde } },
    },
  ], 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern');
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  server = undefined;
  getWorkSheet.mockClear();
  restoreWorkSheetDraft.mockClear();
  buildWorkSheetPdf.mockClear();
});

describe('Nicht angekommen', () => {
  it('zeigt den gesicherten Schein mit Kunde, Tag und Grund — und im Fenster Inhalt und Unterschriften', async () => {
    await sichern();
    const nutzer = userEvent.setup();
    zeige();
    const karte = (await screen.findByRole('heading', { name: 'Nicht angekommen (1)' })).closest('section')!;
    expect(karte).toHaveTextContent('Familie Keller');
    expect(karte).toHaveTextContent('20.11.2026 · Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern');
    await nutzer.click(within(karte).getByText('Familie Keller'));
    const fenster = await screen.findByRole('dialog');
    expect(fenster).toHaveTextContent('Grund: Ein Schein im Zustand Verworfen');
    expect(fenster).toHaveTextContent('2× Dichtung Stk');
    expect(fenster).toHaveTextContent('Im Keller');
    expect(within(fenster).getByAltText('Unterschrift Kunde: Frau Keller')).toBeInTheDocument();
    // Kein „unverändert erneut senden“ — das wartet auf die Kanzlei (K-7).
    expect(within(fenster).queryByRole('button', { name: /erneut senden/i })).toBeNull();
  });

  it('PDF: als Kopie vom Gerät, mit den Unterschriften vor Ort und dem Grund', async () => {
    await sichern();
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(buildWorkSheetPdf).toHaveBeenCalledTimes(1));
    const [schein, , kopie] = buildWorkSheetPdf.mock.calls[0] as [WorkSheet, unknown, { grund: string }];
    expect(kopie).toEqual({ grund: 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern' });
    expect(schein).toMatchObject({ id: 's1', projectNumber: 'B-7', customerName: 'Familie Keller', unterschriften: { monteur, kunde } });
    expect(schein.inhaltHash).toBeUndefined();
  });

  it('„Entwurf wieder aufnehmen“: ein verworfener Entwurf wird zurückgeholt und unter der alten Kennung geöffnet', async () => {
    await sichern();
    server = { id: 's1', status: 'Verworfen' } as WorkSheet & { id: string };
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Entwurf wieder aufnehmen' }));
    await waitFor(() => expect(screen.getByTestId('ort')).toHaveTextContent('/worksheet?entwurf=s1&gesichert=1'));
    expect(restoreWorkSheetDraft).toHaveBeenCalledTimes(1);
  });

  it('ist der Schein inzwischen anderswo unterschrieben, wird er nicht überschrieben (Grenze E49)', async () => {
    await sichern();
    server = { id: 's1', status: 'Unterschrieben' } as WorkSheet & { id: string };
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    const fenster = await screen.findByRole('dialog');
    await nutzer.click(within(fenster).getByRole('button', { name: 'Entwurf wieder aufnehmen' }));
    expect(await within(fenster).findByText(/inzwischen unterschrieben und wird nicht überschrieben/)).toBeInTheDocument();
    expect(screen.getByTestId('ort')).toHaveTextContent('/worksheets');
  });

  it('wer keine Scheine mehr schreibt (Rolle gewechselt): ansehen und PDF, kein Wiederaufnehmen', async () => {
    await sichern();
    const nutzer = userEvent.setup();
    zeige('m1', false);
    await nutzer.click(await screen.findByText('Familie Keller'));
    const fenster = await screen.findByRole('dialog');
    expect(within(fenster).queryByRole('button', { name: 'Entwurf wieder aufnehmen' })).toBeNull();
    expect(within(fenster).getByRole('button', { name: 'PDF' })).toBeInTheDocument();
  });

  it('„Vom Gerät löschen“ fragt nach und nimmt ihn dann weg', async () => {
    await sichern();
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Weitere Aktionen|⋯|Mehr/ }));
    await nutzer.click(await screen.findByRole('menuitem', { name: 'Vom Gerät löschen' }));
    const rueckfrage = await screen.findByRole('dialog', { name: 'Vom Gerät löschen?' });
    expect(await gesicherteScheine('m1')).toHaveLength(1);
    await nutzer.click(within(rueckfrage).getByRole('button', { name: 'Löschen' }));
    await waitFor(async () => expect(await gesicherteScheine('m1')).toEqual([]));
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Nicht angekommen/ })).toBeNull());
  });

  it('bleibt gleich: ein anderes Konto sieht nichts davon', async () => {
    await sichern('s1', 'm1');
    zeige('m2');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('heading', { name: /Nicht angekommen/ })).toBeNull();
  });
});
