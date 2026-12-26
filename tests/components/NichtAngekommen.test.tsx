import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { WorkSheet } from '@/types';
import { scheinSichern, gesicherteScheine } from '@/lib/scheinSicherung';
import type { Klaerfall } from '@/lib/db/pg/scheinKlaerfach';

/**
 * DER ABSCHNITT „NICHT ANGEKOMMEN“ IN DER SCHEINLISTE (Durchsicht 23.11.2026,
 * P-1).
 *
 * Bis hierher sagte die Meldung „bitte unter Handwerksscheine nachsehen“ —
 * und dort stand nichts, wenn der Schein nur auf dem Gerät entstanden war.
 * Jetzt liegt er gesichert (echte IndexedDB-Umsetzung, fake-indexeddb) und
 * die Liste bietet: ansehen, als PDF ausgeben (gekennzeichnet als Kopie vom
 * Gerät), „Entwurf wieder aufnehmen“ unter der alten Kennung, vom Gerät
 * löschen. Seit K-7/K-6 (29.11.2026) dazu „Unverändert erneut senden“ (nur mit
 * Prüfsumme vom Gerät, sonst der Grund) und die Fälle aus dem Klärfach des
 * Betriebs (Abschnitt unten).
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
let faelleWert: Klaerfall[] = [];
const klaerfallErledigen = vi.fn(async (...a: unknown[]) => { void a; });
vi.mock('@/lib/db/pg/scheinKlaerfach', () => ({
  offeneKlaerfaelle: async () => faelleWert,
  klaerfallErledigen: (...a: unknown[]) => klaerfallErledigen(...a),
}));
let erneutErgebnis: 'angekommen' | 'vorgemerkt' | 'schon-da' | Error = 'angekommen';
const unveraendertErneutSenden = vi.fn(async (...a: unknown[]) => {
  void a;
  if (erneutErgebnis instanceof Error) throw erneutErgebnis;
  return erneutErgebnis;
});
vi.mock('@/lib/db/pg/scheinErneut', () => ({ unveraendertErneutSenden: (...a: unknown[]) => unveraendertErneutSenden(...a) }));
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

async function sichern(kennung = 's1', uid = 'm1', geraetPruefsumme?: string) {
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
      daten: {
        funktion: 'schein_unterschreiben',
        parameter: { p_id: kennung, p_monteur: monteur, p_kunde: kunde },
        ...(geraetPruefsumme ? { geraetPruefsumme } : {}),
      },
    },
  ], 'Ein Schein im Zustand Verworfen lässt sich nicht mehr ändern');
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  server = undefined;
  getWorkSheet.mockClear();
  restoreWorkSheetDraft.mockClear();
  buildWorkSheetPdf.mockClear();
  faelleWert = [];
  klaerfallErledigen.mockClear();
  erneutErgebnis = 'angekommen';
  unveraendertErneutSenden.mockClear();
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
    expect(fenster).toHaveTextContent('Dichtung, 2 Stk');
    expect(fenster).toHaveTextContent('Im Keller');
    expect(within(fenster).getByAltText('Unterschrift Kunde: Frau Keller')).toBeInTheDocument();
    // Bleibt gleich (Altdaten, K-7): ohne Prüfsumme vom Gerät kein „unverändert erneut senden“ — und das Fenster sagt warum.
    expect(within(fenster).queryByRole('button', { name: /erneut senden/i })).toBeNull();
    expect(fenster).toHaveTextContent('Unverändert erneut senden geht hier nicht. Beim Unterschreiben hat dieses Gerät noch keine Prüfsumme festgehalten');
  });

  it('PDF: als Kopie vom Gerät, mit den Unterschriften vor Ort und dem Grund', async () => {
    await sichern();
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'PDF laden' }));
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
    expect(within(fenster).getByRole('button', { name: 'PDF laden' })).toBeInTheDocument();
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

/*
  K-7 UND K-6 (Kanzlei-Recherche 29.11.2026). GEGENPROBE (gesehen): mit
  `NichtAngekommen.tsx` von vorher gibt es weder den Knopf noch die Fälle aus
  dem Klärfach — alle Fälle hier außer „bleibt gleich“ rot.
*/
describe('Unverändert erneut senden (K-7)', () => {
  it('mit Prüfsumme vom Gerät: der Hauptknopf sendet unverändert, danach geht die Kopie vom Gerät', async () => {
    await sichern('s1', 'm1', 'f'.repeat(64));
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    const fenster = await screen.findByRole('dialog');
    expect(fenster).not.toHaveTextContent('geht hier nicht');
    await nutzer.click(within(fenster).getByRole('button', { name: 'Unverändert erneut senden' }));
    await waitFor(() => expect(unveraendertErneutSenden).toHaveBeenCalledTimes(1));
    expect((unveraendertErneutSenden.mock.calls[0][0] as { kennung: string }).kennung).toBe('s1');
    await waitFor(async () => expect(await gesicherteScheine('m1')).toEqual([]));
    expect(await screen.findByText(/beim Betrieb angekommen/)).toBeInTheDocument();
    expect(klaerfallErledigen).not.toHaveBeenCalled();
  });

  it('weist die Datenbank ab (verändert), bleibt die Kopie und der Grund steht da', async () => {
    await sichern('s1', 'm1', 'f'.repeat(64));
    erneutErgebnis = new Error('Der Schein wurde seit der Unterschrift verändert — bitte neu unterschreiben lassen.');
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    const fenster = await screen.findByRole('dialog');
    await nutzer.click(within(fenster).getByRole('button', { name: 'Unverändert erneut senden' }));
    expect(await within(fenster).findByText(/seit der Unterschrift verändert/)).toBeInTheDocument();
    expect(await gesicherteScheine('m1')).toHaveLength(1);
  });

  it('„Entwurf wieder aufnehmen“ gibt es daneben weiter (im Menü)', async () => {
    await sichern('s1', 'm1', 'f'.repeat(64));
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Weitere Aktionen/ }));
    expect(await screen.findByRole('menuitem', { name: 'Entwurf wieder aufnehmen' })).toBeInTheDocument();
  });
});

describe('Fälle im Klärfach des Betriebs (K-6)', () => {
  const fall = (x: Partial<Klaerfall> = {}): Klaerfall => ({
    id: 'f1', scheinId: 's7', gemeldetVon: 'm9', gemeldetVonName: 'Mario Monteur', baustelle: 'B-9',
    kundeName: 'Familie Berger', datum: '2026-11-21', grund: 'Verworfen', geraetPruefsumme: null,
    gemeldetAm: Date.UTC(2026, 10, 22), vorgaenge: [], ...x,
  });

  it('im Büro: der Fall eines anderen steht mit seinem Namen da — ansehen, PDF, ablegen; nicht senden', async () => {
    faelleWert = [fall()];
    const nutzer = userEvent.setup();
    zeige('buero');
    const karte = (await screen.findByRole('heading', { name: 'Nicht angekommen (1)' })).closest('section')!;
    expect(karte).toHaveTextContent('Familie Berger');
    expect(karte).toHaveTextContent('gemeldet von Mario Monteur');
    await nutzer.click(within(karte).getByText('Familie Berger'));
    const fenster = await screen.findByRole('dialog');
    expect(fenster).toHaveTextContent('im Klärfach des Betriebs seit');
    expect(within(fenster).queryByRole('button', { name: /erneut senden|wieder aufnehmen/i })).toBeNull();
    expect(within(fenster).getByRole('button', { name: 'PDF laden' })).toBeInTheDocument();
    await nutzer.click(within(fenster).getByRole('button', { name: /Weitere Aktionen/ }));
    expect(screen.queryByRole('menuitem', { name: 'Vom Gerät löschen' })).toBeNull();
    await nutzer.click(await screen.findByRole('menuitem', { name: 'Als erledigt ablegen' }));
    const rueckfrage = await screen.findByRole('dialog', { name: 'Als erledigt ablegen?' });
    expect(rueckfrage).toHaveTextContent('Gelöscht wird er nicht');
    await nutzer.click(within(rueckfrage).getByRole('button', { name: 'Ablegen' }));
    await waitFor(() => expect(klaerfallErledigen).toHaveBeenCalledWith('f1', 'abgelegt'));
  });

  it('der eigene Fall auf einem anderen Gerät: mit Prüfsumme lässt er sich unverändert erneut senden', async () => {
    faelleWert = [fall({
      gemeldetVon: 'm1',
      vorgaenge: [{
        zeile: 's7', tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 2, folge: 2, uid: 'm1',
        daten: { funktion: 'schein_unterschreiben', parameter: { p_id: 's7', p_monteur: monteur, p_kunde: kunde }, geraetPruefsumme: 'a'.repeat(64) },
      }],
    })];
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Berger'));
    const fenster = await screen.findByRole('dialog');
    expect(fenster).not.toHaveTextContent('gemeldet von');
    await nutzer.click(within(fenster).getByRole('button', { name: 'Unverändert erneut senden' }));
    await waitFor(() => expect(unveraendertErneutSenden).toHaveBeenCalledTimes(1));
    // Angekommen schließt die Datenbank den Fall selbst.
    expect(klaerfallErledigen).not.toHaveBeenCalled();
  });

  it('war er schon angekommen, legt der Handgriff den Fall ab', async () => {
    erneutErgebnis = 'schon-da';
    faelleWert = [fall({
      gemeldetVon: 'm1',
      vorgaenge: [{
        zeile: 's7', tabelle: 'work_sheets', art: 'aufruf', versuche: 0, angelegt: 2, folge: 2, uid: 'm1',
        daten: { funktion: 'schein_unterschreiben', parameter: { p_id: 's7', p_monteur: monteur, p_kunde: kunde }, geraetPruefsumme: 'a'.repeat(64) },
      }],
    })];
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Berger'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Unverändert erneut senden' }));
    await waitFor(() => expect(klaerfallErledigen).toHaveBeenCalledWith('f1', 'erneut_gesendet'));
  });

  it('liegt derselbe Schein auf dem Gerät und im Klärfach, steht er einmal da — als Fall im Klärfach', async () => {
    await sichern('s7', 'm1');
    // Derselbe Stand: der Fall trägt genau die Vorgänge der Kopie.
    faelleWert = [fall({ gemeldetVon: 'm1', vorgaenge: (await gesicherteScheine('m1'))[0].vorgaenge })];
    const nutzer = userEvent.setup();
    zeige();
    expect(await screen.findByRole('heading', { name: 'Nicht angekommen (1)' })).toBeInTheDocument();
    await nutzer.click(await screen.findByText('Familie Keller'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('im Klärfach des Betriebs seit');
  });

  /*
    Durchsicht Dezember 2026 (Klärfach, Fund 2): der Fall eines anderen
    verdeckte die eigene Kopie, und „Als erledigt ablegen“ nahm sie samt der
    Unterschrift mit vom Gerät. GEGENPROBE (gesehen): am alten Stand steht nur
    der fremde Fall da — rot.
  */
  it('eine Kopie mit eigener Unterschrift bleibt neben dem Fall eines anderen — auch wenn der abgelegt wird', async () => {
    await sichern('s7', 'buero');
    faelleWert = [fall()];
    const nutzer = userEvent.setup();
    zeige('buero');
    expect(await screen.findByRole('heading', { name: 'Nicht angekommen (2)' })).toBeInTheDocument();
    await nutzer.click(screen.getByText('Familie Berger'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Weitere Aktionen/ }));
    await nutzer.click(await screen.findByRole('menuitem', { name: 'Als erledigt ablegen' }));
    await nutzer.click(within(await screen.findByRole('dialog', { name: 'Als erledigt ablegen?' })).getByRole('button', { name: 'Ablegen' }));
    await waitFor(() => expect(klaerfallErledigen).toHaveBeenCalledWith('f1', 'abgelegt'));
    expect(await gesicherteScheine('buero')).toHaveLength(1);
  });

  it('PDF einer Kopie auf dem Gerät vermerkt die Ausgabe (K-6: erst danach darf sie nach 30 Tagen gehen)', async () => {
    await sichern();
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByText('Familie Keller'));
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'PDF laden' }));
    await waitFor(async () => expect((await gesicherteScheine('m1'))[0].pdfAusgegebenAm).toBeGreaterThan(0));
  });
});
