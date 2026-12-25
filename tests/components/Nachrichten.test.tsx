import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { KanalKopf, Nachricht, PostfachZeile } from '@/lib/db/nachrichten';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { aktualisierenAusloesen } from '@/lib/aktualisieren';
import { anhaengeZuruecklegen, zurueckgelegteAnhaenge } from '@/features/nachrichten/zurueckgelegt';

/**
 * DIE NACHRICHTEN (M10/B09) in der Oberfläche.
 *
 * Festgehalten wird:
 * - der Posteingang zeigt die eigene Zahl ungelesener je Gespräch; ohne
 *   Direktnachrichten keinen Reiter „Direkt“;
 * - das Gespräch: „Du“ an der eigenen Nachricht, „Nachricht gelöscht“,
 *   „bearbeitet“; was im Ausgangsfach liegt, steht als „vorgemerkt“; eine
 *   abgelehnte Nachricht als „Nicht gesendet“ mit „Erneut senden“;
 * - an der fremden Nachricht „Melden …“, nicht „Bearbeiten“/„Löschen“; an
 *   der eigenen privaten „In eine Baustelle übernehmen …“; das Melden gibt
 *   genau diese Nachricht weiter;
 * - „Stumm schalten“ beim Thread nur, wer folgt (sonst machte es zum
 *   Folgenden); im privaten Gespräch immer;
 * - ist das Gespräch geschlossen, steht statt der Eingabe der Grund;
 * - ein Gespräch, das es nicht gibt (oder das nicht meins ist), sagt das.
 *
 * Gegenprobe: ohne `src/features/nachrichten` gibt es nichts zu zeigen — rot.
 */

const kopf = (x: Partial<KanalKopf> = {}): KanalKopf => ({
  kanal: 'k1', art: 'direkt', titel: 'Anna Huber', name: null, projectId: null,
  teilnehmer: [{ uid: 'ich', name: 'Max Monteur', aktiv: true, ich: true }, { uid: 'anna', name: 'Anna Huber', aktiv: true, ich: false }],
  folgt: true, stumm: false, ungelesen: 0, sperre: null, ...x,
});
const nachricht = (n: number, x: Partial<Nachricht> = {}): Nachricht => ({
  id: `n${n}`, vonUid: 'anna', vonName: 'Anna Huber', eigene: false, text: `Text ${n}`,
  gesendetAm: new Date(Date.now() - (10 - n) * 60_000).toISOString(), bearbeitetAm: null, geloeschtAm: null,
  erwaehnt: [], anhaenge: [], uebernommen: false, gemeldet: false, reaktionen: [], ...x,
});

let kopfWert: KanalKopf | Error = kopf();
let verlaufWert: Nachricht[] = [];
let wartendWert: { id: string; kanal: string; text: string; dateien: []; seit: number }[] = [];
let sendenErgebnis: 'confirmed' | 'queued' | Error = 'confirmed';
let postfachWert: PostfachZeile[] = [];
let direktAn = true;
const melden = vi.fn(async () => 'm1');
/** Ob außer dem Absender (und mir) jemand Meldungen sieht — K1. */
let erreichtWert: boolean | Error = true;
const erreicht = vi.fn(async () => { if (erreichtWert instanceof Error) throw erreichtWert; return erreichtWert; });
let rolle = 'Mitarbeiter';
const senden = vi.fn(async (...a: unknown[]) => {
  void a;
  if (sendenErgebnis instanceof Error) throw sendenErgebnis;
  return sendenErgebnis;
});
const gelesen = vi.fn(async () => undefined);
let reagierenErgebnis: Error | null = null;
/** Ohne Netz lädt auch der Verlauf nicht — die Rücknahme muss ohne ihn stimmen. */
let ohneNetz = false;
/** Hält die Antwort des Servers zurück, bis `freigeben()` — so lässt sich „sofort im Verlauf“ sehen. */
let warten: Promise<void> | null = null;
let freigeben = () => {};
const reagieren = vi.fn(async (...args: unknown[]) => {
  void args;
  if (warten) await warten;
  if (reagierenErgebnis) throw reagierenErgebnis;
});
const zurueckhalten = () => { warten = new Promise((r) => { freigeben = r; }); };
/** S-5: eine schon hochgeladene Datei aus dem Speicher zurückholen — oder nicht (Gespräch noch zu, kein Netz). */
let zurueckholenErgebnis: Blob | Error = new Blob(['%PDF'], { type: 'application/pdf' });
const zurueckholen = vi.fn(async (...a: unknown[]) => {
  void a;
  if (zurueckholenErgebnis instanceof Error) throw zurueckholenErgebnis;
  return zurueckholenErgebnis;
});

vi.mock('@/lib/db/nachrichten', () => ({
  kanalKopf: vi.fn(async () => { if (kopfWert instanceof Error) throw kopfWert; return kopfWert; }),
  verlauf: vi.fn(async () => { if (ohneNetz) throw new Error('Failed to fetch'); return { nachrichten: [...verlaufWert].reverse(), weiter: null }; }),
  wartendeNachrichten: vi.fn(async () => wartendWert),
  gelesen: () => gelesen(),
  anhangAdressen: vi.fn(async () => new Map()),
  ANHANG_ADRESSE_GUELTIG_S: 600,
  nachrichtSenden: (...a: unknown[]) => senden(...a),
  anhangZurueckholen: (...a: unknown[]) => zurueckholen(...a),
  eimerFuer: (privat: boolean) => (privat ? 'nachrichten-privat' : 'nachrichten'),
  dateiPfad: (b: string, k: string, n: string, a: string) => `nachrichten/${b}/${k}/${n}/${a}`,
  nachrichtMelden: () => melden(),
  meldungErreichtJemanden: () => erreicht(),
  nachrichtBearbeiten: vi.fn(async () => undefined),
  nachrichtLoeschen: vi.fn(async () => undefined),
  nachrichtReagieren: (...a: unknown[]) => reagieren(...a),
  REAKTIONEN: ['👍', '❤️', '😆', '😮', '😢', '🙏'],
  REAKTION_NAME: { '👍': 'Daumen hoch', '❤️': 'Herz', '😆': 'Lachen', '😮': 'Staunen', '😢': 'Traurig', '🙏': 'Danke' },
  postfach: vi.fn(async () => ({ zeilen: postfachWert, weiter: null })),
  kanalDirekt: vi.fn(async () => 'k1'),
  kanalRunde: vi.fn(async () => 'k2'),
  kanalBaustelle: vi.fn(async () => 'k3'),
  stummSchalten: vi.fn(async () => undefined),
  folgen: vi.fn(async () => undefined),
  rundeVerlassen: vi.fn(async () => undefined),
  rundeHinzufuegen: vi.fn(async () => undefined),
  rundeBenennen: vi.fn(async () => undefined),
  abonniereNachrichtenStand: vi.fn(() => () => undefined),
}));
let kollegen: { uid: string; name: string; role: string; active: boolean }[] = [];
vi.mock('@/lib/db/users', () => ({ listUsers: vi.fn(async () => kollegen) }));
vi.mock('@/lib/db/projects', () => ({
  listActiveProjects: vi.fn(async () => []), listProjectsForEmployee: vi.fn(async () => []), searchProjects: vi.fn(async () => []),
}));
vi.mock('@/app/offenePosten', () => ({ postenNeuLaden: vi.fn(async () => undefined) }));
vi.mock('@/lib/useModule', () => ({ useModul: (id: string) => (id === 'nachrichten.direktnachrichten' ? direktAn : true) }));
let einblick: { id: string; stufe: string } | null = null;
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'ich', companyId: 'perl', role: rolle, name: 'Max Monteur' }, company: { id: 'perl', name: 'Perl' }, einblick }),
}));

const { fotoAbholen, fotoUebergeben } = await import('@/features/nachrichten/fotoUebergabe');
const { default: NachrichtenView } = await import('@/features/nachrichten/NachrichtenView');

const zeige = (pfad = '/nachrichten/k1') => render(
  <MemoryRouter initialEntries={[pfad]}>
    <ToastProvider>
      <Routes>
        <Route path="/nachrichten" element={<NachrichtenView />} />
        <Route path="/nachrichten/:kanal" element={<NachrichtenView />} />
      </Routes>
    </ToastProvider>
  </MemoryRouter>,
);

beforeEach(() => {
  kopfWert = kopf();
  verlaufWert = [];
  wartendWert = [];
  sendenErgebnis = 'confirmed';
  postfachWert = [];
  direktAn = true;
  einblick = null;
  kollegen = [];
  melden.mockClear();
  erreicht.mockClear();
  erreichtWert = true;
  rolle = 'Mitarbeiter';
  senden.mockClear();
  gelesen.mockClear();
  reagieren.mockClear();
  reagierenErgebnis = null;
  warten = null;
  ohneNetz = false;
});

describe('Der Posteingang', () => {
  it('zeigt je Gespräch die eigene Zahl ungelesener — ohne Direktnachrichten keinen Reiter „Direkt“', async () => {
    postfachWert = [{
      kanal: 'k1', art: 'baustelle', titel: 'B-12 · Familie Huber', projectId: 'p1', zuletzt: new Date().toISOString(),
      letzteText: 'Wasser ist abgedreht', letzteVon: 'Anna Huber', letzteEigene: false, ungelesen: 2, stumm: false, geschlossen: false,
    }];
    direktAn = false;
    zeige('/nachrichten');
    const zeile = await screen.findByRole('link', { name: /B-12, Familie Huber/ });
    expect(zeile.closest('li')).toHaveTextContent('2 neu');
    // V11: zu sehen ist die Zahl als Zahl der Gruppe, vorgelesen wird „2 neu“ (davor stand nur der Text da).
    expect(zeile.closest('li')!.querySelector('.postfach-zahl .gruppe-zahl')).toHaveTextContent(/^2$/);
    expect(zeile.closest('li')).toHaveTextContent('Anna Huber: Wasser ist abgedreht');
    expect(screen.queryByRole('button', { name: 'Direkt' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Baustellen' })).toBeInTheDocument();
  });

  /*
    D1-I14, D1-P13. GEGENPROBE (gesehen): vorher „B-12 · Familie Huber“ als
    Titel und „24.12.2025 13:42“ daneben. Vorgelesen wird beides unverändert.
  */
  it('der Name ist der Titel, die Nummer steht vor der Vorschau, die Zeit kurz — vorgelesen wie bisher', async () => {
    postfachWert = [{
      kanal: 'k1', art: 'baustelle', titel: 'B-12 · Familie Huber', projectId: 'p1', zuletzt: '2020-02-10T12:42:00Z',
      letzteText: 'Passt', letzteVon: 'Anna Huber', letzteEigene: false, ungelesen: 0, stumm: false, geschlossen: false,
    }];
    zeige('/nachrichten');
    const zeile = (await screen.findByRole('link', { name: 'B-12, Familie Huber' })).closest('li')!;
    const [oben, unten] = zeile.querySelectorAll('.postfach-oben, .postfach-unten');
    const sichtbar = (e: Element) => {
      const k = e.cloneNode(true) as Element;
      k.querySelectorAll('.sr-only').forEach((s) => s.remove());
      return k.textContent;
    };
    expect(sichtbar(oben)).toBe('Familie Huber10.02.2020');
    expect(sichtbar(unten)).toBe('B-12Anna Huber: Passt');
    expect(oben.querySelector('.postfach-zeit .sr-only')).toHaveTextContent('10.02.2020 13:42');
  });
});

/*
  DIE FUSSINSEL WEICHT DER TASTATUR (D1-I15). GEGENPROBE (gesehen): ohne
  `useTastaturOffen` bleibt `data-tastatur` aus. Dass die Insel dann weg ist
  und die Eingabe nachrückt, prüft der Browser (`monteurWege.spec.ts`).
*/
describe('Die Tastatur im Gespräch', () => {
  const vorher = window.visualViewport;
  const bild = Object.assign(new EventTarget(), { height: window.innerHeight, scale: 1 });
  const auf = (hoehe: number, scale = 1) => { Object.assign(bild, { height: hoehe, scale }); bild.dispatchEvent(new Event('resize')); };
  beforeEach(() => Object.defineProperty(window, 'visualViewport', { value: bild, configurable: true }));
  afterEach(() => Object.defineProperty(window, 'visualViewport', { value: vorher, configurable: true }));

  it('gilt als offen, solange sie das Bild verdeckt — nicht bei der Adressleiste, nicht beim Vergrößern', async () => {
    const { unmount } = zeige();
    const feld = await screen.findByRole('textbox', { name: 'Nachricht' });
    const offen = () => document.body.hasAttribute('data-tastatur');
    auf(window.innerHeight - 300);
    expect(offen()).toBe(false);
    feld.focus();
    auf(window.innerHeight - 60);
    expect(offen()).toBe(false);
    auf(window.innerHeight / 2, 2);
    expect(offen()).toBe(false);
    auf(window.innerHeight - 300);
    expect(offen()).toBe(true);
    // „Senden“ nimmt den Fokus kurz weg — die Insel springt nicht dazwischen.
    feld.blur();
    auf(window.innerHeight - 290);
    expect(offen()).toBe(true);
    auf(window.innerHeight);
    expect(offen()).toBe(false);
    feld.focus();
    auf(window.innerHeight - 300);
    unmount();
    expect(offen()).toBe(false);
  });
});

describe('Das Gespräch', () => {
  it('„Du“, „bearbeitet“, „Nachricht gelöscht“ — und gelesen ist, was man sieht', async () => {
    verlaufWert = [
      nachricht(1, { eigene: true, vonUid: 'ich', vonName: 'Max Monteur', text: 'Bin um 7 dort', bearbeitetAm: new Date().toISOString() }),
      nachricht(2, { text: null, geloeschtAm: new Date().toISOString() }),
      nachricht(3, { text: 'Passt' }),
    ];
    zeige();
    const verlauf = await screen.findByRole('list', { name: 'Verlauf' });
    const zeilen = within(verlauf).getAllByRole('listitem');
    expect(zeilen[0]).toHaveTextContent('Du');
    expect(zeilen[0]).toHaveTextContent('bearbeitet');
    expect(zeilen[1]).toHaveTextContent('Nachricht gelöscht');
    expect(zeilen[1]).not.toHaveTextContent('Text 2');
    expect(zeilen[2]).toHaveTextContent('Passt');
    await waitFor(() => expect(gelesen).toHaveBeenCalled());
  });

  it('was im Ausgangsfach liegt, steht als vorgemerkt da', async () => {
    wartendWert = [{ id: 'w1', kanal: 'k1', text: 'Aus dem Keller', dateien: [], seit: Date.now() }];
    zeige();
    expect(await screen.findByText('Aus dem Keller')).toBeInTheDocument();
    expect(screen.getByText('Auf diesem Gerät vorgemerkt, wird gesendet')).toBeInTheDocument();
  });

  it('eine abgelehnte Nachricht: „Nicht gesendet“ mit Grund und „Erneut senden“', async () => {
    sendenErgebnis = new Error('Das Konto ist deaktiviert');
    zeige();
    const feld = await screen.findByRole('textbox', { name: 'Nachricht' });
    await userEvent.type(feld, 'Hallo');
    await userEvent.click(screen.getByRole('button', { name: 'Senden' }));
    expect(await screen.findByText(/Nicht gesendet: Das Konto ist deaktiviert/)).toBeInTheDocument();
    sendenErgebnis = 'confirmed';
    await userEvent.click(screen.getByRole('button', { name: 'Erneut senden' }));
    await waitFor(() => expect(senden).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/Nicht gesendet/)).not.toBeInTheDocument());
  });

  /*
    E77 (11.11.2026): beim Darüberfahren eine Leiste mit den Reaktionen und
    den Handlungen als Zeichen, statt eines Fensters mit Wortknöpfen.
    Gegenprobe: mit dem Stand vor E77 gibt es keine Leiste — rot.
  */
  const leisteVon = async (name: RegExp) => {
    await userEvent.hover(await screen.findByRole('group', { name }));
    return screen.findByRole('toolbar', { name: /^Zur Nachricht von/ });
  };
  const namen = (el: HTMLElement) => within(el).getAllByRole('button').map((b) => b.getAttribute('aria-label'));

  it('an der fremden Nachricht: reagieren, kopieren, melden — Bearbeiten und Löschen nicht; Melden gibt genau diese weiter', async () => {
    verlaufWert = [nachricht(1, { text: 'Beleidigung' })];
    zeige();
    const leiste = await leisteVon(/Nachricht von Anna Huber/);
    expect(namen(leiste)).toEqual([
      'Reagieren: Daumen hoch', 'Reagieren: Herz', 'Reagieren: Lachen', 'Reagieren: Staunen', 'Reagieren: Traurig', 'Reagieren: Danke',
      'Text kopieren', 'Melden',
    ]);
    await userEvent.click(within(leiste).getByRole('button', { name: 'Melden' }));
    const fenster = await screen.findByRole('dialog');
    expect(within(fenster).getByText(/genau diese Nachricht/)).toBeInTheDocument();
    await waitFor(() => expect(erreicht).toHaveBeenCalledTimes(1));
    // Gleich bleibt: erreicht die Meldung jemanden, steht keine Warnung da und die Zusage gilt.
    expect(fenster).toHaveTextContent('Anna Huber erfährt von der Meldung nichts durch die App.');
    expect(within(fenster).queryByText(/sieht derzeit niemand|Außer dir sieht/)).not.toBeInTheDocument();
    await userEvent.click(within(fenster).getByRole('button', { name: 'An die Geschäftsführung weitergeben' }));
    await waitFor(() => expect(melden).toHaveBeenCalledTimes(1));
  });

  /*
    K1 (Durchsicht 15.11.2026): Meldungen über die eigene Nachricht sieht
    niemand selbst. Ist die Absenderin die einzige Leitung, läge die Meldung
    bei niemandem — der Dialog sagt das VOR dem Absenden.
    Gegenprobe: ohne die Frage an den Server steht dort nur die Zusage — rot.
  */
  const meldeFenster = async () => {
    verlaufWert = [nachricht(1, { text: 'Von der Chefin' })];
    zeige();
    const leiste = await leisteVon(/Nachricht von Anna Huber/);
    await userEvent.click(within(leiste).getByRole('button', { name: 'Melden' }));
    return screen.findByRole('dialog');
  };

  it('Melden, wenn außer der Absenderin niemand Meldungen sieht: der Dialog sagt es vorher, Melden geht trotzdem', async () => {
    erreichtWert = false;
    const fenster = await meldeFenster();
    expect(await within(fenster).findByText('Diese Meldung sieht derzeit niemand.')).toBeInTheDocument();
    expect(fenster).toHaveTextContent('außer dem Absender niemanden in Geschäftsführung oder Administration');
    expect(fenster).not.toHaveTextContent('Die Geschäftsführung bekommt');
    expect(within(fenster).queryByRole('button', { name: 'An die Geschäftsführung weitergeben' })).not.toBeInTheDocument();
    await userEvent.click(within(fenster).getByRole('button', { name: 'Trotzdem melden' }));
    await waitFor(() => expect(melden).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Gemeldet')).toBeInTheDocument();
  });

  it('meldet die einzige weitere Leitung selbst, heißt es „Außer dir sieht diese Meldung niemand“', async () => {
    erreichtWert = false;
    rolle = 'Geschäftsführung';
    const fenster = await meldeFenster();
    expect(await within(fenster).findByText('Außer dir sieht diese Meldung niemand.')).toBeInTheDocument();
    expect(fenster).not.toHaveTextContent('Arbeiterkammer');
  });

  it('scheitert die Frage (kein Netz), bleibt der übliche Text — keine Warnung aus Vermutung', async () => {
    erreichtWert = new Error('Failed to fetch');
    const fenster = await meldeFenster();
    await waitFor(() => expect(erreicht).toHaveBeenCalledTimes(1));
    expect(fenster).toHaveTextContent('Die Geschäftsführung bekommt');
    expect(within(fenster).queryByText(/sieht derzeit niemand|Außer dir sieht/)).not.toBeInTheDocument();
  });

  it('an der eigenen privaten Nachricht: Bearbeiten, In eine Baustelle übernehmen, Kopieren, Löschen — Melden nicht', async () => {
    verlaufWert = [nachricht(1, { eigene: true, vonUid: 'ich', vonName: 'Max Monteur', text: 'Zählerstand 4711' })];
    zeige();
    const leiste = await leisteVon(/Nachricht von dir/);
    expect(namen(leiste).slice(6)).toEqual(['Bearbeiten', 'In eine Baustelle übernehmen', 'Text kopieren', 'Löschen']);
    // Löschen fragt nach, wie bisher.
    await userEvent.click(within(leiste).getByRole('button', { name: 'Löschen' }));
    expect(await screen.findByText('Nachricht löschen?')).toBeInTheDocument();
  });

  it('im Thread der Baustelle wird nichts „übernommen“ — er ist schon die Akte', async () => {
    kopfWert = kopf({ art: 'baustelle', titel: 'B-12', teilnehmer: null, projectId: 'p1' });
    verlaufWert = [nachricht(1, { eigene: true, vonUid: 'ich', vonName: 'Max Monteur' })];
    zeige();
    const leiste = await leisteVon(/Nachricht von dir/);
    expect(namen(leiste).slice(6)).toEqual(['Bearbeiten', 'Text kopieren', 'Löschen']);
  });

  /*
    E79 (11.11.2026): „der Balken sollte nur erscheinen, wenn man direkt über
    die Nachricht hovert“, „mobil viel schlanker“, „Nachrichtentext frei
    markieren“. Gegenprobe: mit dem Stand von E78 öffnet die Zeile neben der
    Blase die Leiste, die Blase ist ein Knopf (nicht markierbar), und die
    Eingabetaste öffnet ein Fenster mit Liste — rot.
  */
  it('nur direkt über der Blase: neben ihr in der Zeile kommt keine Leiste; verlässt die Maus Blase und Leiste, geht sie', async () => {
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort' })];
    zeige();
    const blase = await screen.findByRole('group', { name: /Nachricht von Anna Huber/ });
    // Die Zeile reicht über die ganze Breite — dort ist nichts.
    await userEvent.hover(blase.closest('li')!);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    await userEvent.hover(blase);
    const leiste = await screen.findByRole('toolbar');
    // Auf die Leiste: sie bleibt.
    await userEvent.hover(leiste);
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    // Weg von beiden: sie geht.
    await userEvent.unhover(leiste);
    await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());
  });

  it('der Text ist kein Knopf mehr — er lässt sich markieren; ein Klick öffnet nichts', async () => {
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort' })];
    zeige();
    const blase = await screen.findByRole('group', { name: /Nachricht von Anna Huber/ });
    expect(blase.tagName).toBe('DIV');
    expect(screen.queryByRole('button', { name: /Nachricht von/ })).not.toBeInTheDocument();
    await userEvent.click(blase);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('mit der Tastatur: die Eingabetaste öffnet die schwebende Leiste an der Nachricht, Escape schließt sie, der Fokus kehrt zurück', async () => {
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort' })];
    zeige();
    const blase = await screen.findByRole('group', { name: /Nachricht von Anna Huber/ });
    blase.focus();
    await userEvent.keyboard('{Enter}');
    const wahl = await screen.findByRole('dialog', { name: 'Zur Nachricht von Anna Huber' });
    const leiste = within(wahl).getByRole('toolbar');
    expect(within(leiste).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Reagieren: Daumen hoch', 'Reagieren: Herz', 'Reagieren: Lachen', 'Reagieren: Staunen', 'Reagieren: Traurig', 'Reagieren: Danke',
      'Text kopieren', 'Melden',
    ]);
    // Zweizeilig, mit Zielen für den Finger.
    expect(leiste).toHaveAttribute('data-zeilen', '2');
    expect(leiste).toHaveAttribute('data-gross', 'ja');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(blase).toHaveFocus();
  });

  /*
    AM HANDY VERLÄSSLICH (11.11.2026): mit dem Finger nimmt die Leiste den
    Fokus nicht (die Tastatur bliebe sonst nicht offen), hat „Text markieren“,
    und das `contextmenu` von Android ist das lange Drücken selbst.
    Gegenprobe: mit dem Stand davor geht der Fokus in die Leiste, „Text
    markieren“ fehlt, und das `contextmenu` öffnet nichts.
  */
  it('mit dem Finger: Leiste mit „Text markieren“, der Fokus bleibt in der Eingabe; Androids contextmenu öffnet sofort', async () => {
    // jsdom kennt kein PointerEvent: die Art des Zeigers wird von Hand gesetzt.
    const finger = (art: 'pointerDown' | 'pointerUp', el: Element) => {
      const e = createEvent[art](el, { clientX: 10, clientY: 10 });
      Object.defineProperty(e, 'pointerType', { value: 'touch' });
      fireEvent(el, e);
    };
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort' })];
    zeige();
    const blase = await screen.findByRole('group', { name: /Nachricht von Anna Huber/ });
    const feld = document.getElementById('nachricht-text') as HTMLTextAreaElement;
    feld.focus();
    finger('pointerDown', blase);
    const wahl = await screen.findByRole('dialog', { name: 'Zur Nachricht von Anna Huber' }, { timeout: 1500 });
    finger('pointerUp', blase);
    expect(feld).toHaveFocus();
    expect(within(wahl).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Reagieren: Daumen hoch', 'Reagieren: Herz', 'Reagieren: Lachen', 'Reagieren: Staunen', 'Reagieren: Traurig', 'Reagieren: Danke',
      'Text markieren', 'Text kopieren', 'Melden',
    ]);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(feld).toHaveFocus();

    // Android: das contextmenu während des Drucks öffnet sofort, ohne die eigene Frist.
    finger('pointerDown', blase);
    const menue = createEvent.contextMenu(blase);
    fireEvent(blase, menue);
    expect(menue.defaultPrevented).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Zur Nachricht von Anna Huber' })).toBeInTheDocument();
    finger('pointerUp', blase);
    // Der Klick nach dem langen Drücken wird noch kurz geschluckt — nicht in die nächste Prüfung hinein.
    await new Promise((r) => setTimeout(r, 450));
  });

  it('in der schwebenden Leiste: ein Zeichen setzt die Reaktion und schließt; „Melden“ öffnet das Formular', async () => {
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort' })];
    zeige();
    const blase = await screen.findByRole('group', { name: /Nachricht von Anna Huber/ });
    blase.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reagieren: Herz' }));
    expect(reagieren).toHaveBeenCalledWith('n1', '❤️', true);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Zur Nachricht/ })).not.toBeInTheDocument());
    blase.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(within(await screen.findByRole('dialog', { name: /^Zur Nachricht/ })).getByRole('button', { name: 'Melden' }));
    expect(await screen.findByText(/genau diese Nachricht/)).toBeInTheDocument();
  });

  it('eine gelöschte Nachricht hat keine Leiste und keine Reaktionen', async () => {
    verlaufWert = [nachricht(1, { text: null, geloeschtAm: new Date().toISOString() }), nachricht(2, { text: 'Danach' })];
    zeige();
    await userEvent.hover(await screen.findByText('Nachricht gelöscht'));
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
  });
});

/*
  REAKTIONEN (E77): sofort im Verlauf, der Server bestätigt im Hintergrund;
  geht es nicht durch, steht alles wie vorher und der Grund als Meldung.
  Gegenprobe: ohne die Reaktionen (Stand vor E77) fehlt jedes Kästchen — rot.
*/
describe('Reaktionen', () => {
  it('ein Zeichen in der Leiste setzt die eigene Reaktion — das Kästchen steht sofort, ein Klick darauf nimmt sie zurück', async () => {
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort' })];
    zeige();
    await userEvent.hover(await screen.findByRole('group', { name: /Nachricht von Anna Huber/ }));
    const leiste = await screen.findByRole('toolbar');
    zurueckhalten();
    await userEvent.click(within(leiste).getByRole('button', { name: 'Reagieren: Daumen hoch' }));
    expect(reagieren).toHaveBeenCalledWith('n1', '👍', true);
    // Der Server hat noch nicht geantwortet — das Kästchen steht trotzdem schon.
    const kaestchen = screen.getByRole('button', { name: 'Daumen hoch, 1: Du — zurücknehmen' });
    expect(kaestchen).toHaveAttribute('aria-pressed', 'true');
    // Der Server bestätigt; der neu geladene Verlauf trägt die Reaktion.
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort', reaktionen: [{ zeichen: '👍', anzahl: 1, meine: true, personen: [{ uid: 'ich', name: 'Max Monteur' }] }] })];
    freigeben();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Daumen hoch, 1: Du — zurücknehmen' })).toBeInTheDocument());
    zurueckhalten();
    await userEvent.click(screen.getByRole('button', { name: 'Daumen hoch, 1: Du — zurücknehmen' }));
    expect(reagieren).toHaveBeenLastCalledWith('n1', '👍', false);
    expect(screen.queryByRole('button', { name: /^Daumen hoch, / })).not.toBeInTheDocument();
    verlaufWert = [nachricht(1, { text: 'Bin um 7 dort' })];
    freigeben();
  });

  it('wer reagiert hat, steht am Kästchen — die eigene Person als „Du“ und zuerst; ein Klick auf eine fremde setzt dieselbe', async () => {
    verlaufWert = [nachricht(1, { reaktionen: [
      { zeichen: '👍', anzahl: 2, meine: true, personen: [{ uid: 'ich', name: 'Max Monteur' }, { uid: 'anna', name: 'Anna Huber' }] },
      { zeichen: '🙏', anzahl: 1, meine: false, personen: [{ uid: 'anna', name: 'Anna Huber' }] },
    ] })];
    zeige();
    const daumen = await screen.findByRole('button', { name: 'Daumen hoch, 2: Du, Anna Huber — zurücknehmen' });
    expect(daumen).toHaveAttribute('title', 'Du, Anna Huber');
    expect(daumen).toHaveTextContent('2');
    const danke = screen.getByRole('button', { name: 'Danke, 1: Anna Huber' });
    expect(danke).toHaveAttribute('aria-pressed', 'false');
    zurueckhalten();
    await userEvent.click(danke);
    expect(reagieren).toHaveBeenCalledWith('n1', '🙏', true);
    expect(screen.getByRole('button', { name: 'Danke, 2: Du, Anna Huber — zurücknehmen' })).toBeInTheDocument();
    freigeben();
  });

  it('ohne Netz: die Reaktion steht wieder wie vorher, mit dem Grund als Meldung', async () => {
    reagierenErgebnis = new Error('Failed to fetch');
    verlaufWert = [nachricht(1)];
    zeige();
    await userEvent.hover(await screen.findByRole('group', { name: /Nachricht von Anna Huber/ }));
    zurueckhalten();
    await userEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Reagieren: Herz' }));
    expect(screen.getByRole('button', { name: 'Herz, 1: Du — zurücknehmen' })).toBeInTheDocument();
    ohneNetz = true;
    freigeben();
    expect(await screen.findByText(/Die Reaktion ging nicht durch\. Keine Verbindung/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Herz, 1/ })).not.toBeInTheDocument();
  });

  it('bei Schreibsperre: keine neuen Reaktionen, die eigene lässt sich zurücknehmen', async () => {
    kopfWert = kopf({ sperre: 'Du bist nicht mehr in dieser Runde.' });
    verlaufWert = [nachricht(1, { reaktionen: [
      { zeichen: '👍', anzahl: 1, meine: true, personen: [{ uid: 'ich', name: 'Max Monteur' }] },
      { zeichen: '🙏', anzahl: 1, meine: false, personen: [{ uid: 'anna', name: 'Anna Huber' }] },
    ] })];
    zeige();
    await userEvent.hover(await screen.findByRole('group', { name: /Nachricht von Anna Huber/ }));
    const leiste = await screen.findByRole('toolbar');
    expect(within(leiste).queryByRole('button', { name: /^Reagieren/ })).not.toBeInTheDocument();
    const danke = screen.getByRole('button', { name: 'Danke, 1: Anna Huber' });
    expect(danke).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(danke);
    expect(reagieren).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Daumen hoch, 1: Du — zurücknehmen' }));
    expect(reagieren).toHaveBeenCalledWith('n1', '👍', false);
  });
});

describe('Das Gespräch: Kopf und Sperre', () => {
  it('im Thread, dem man nicht folgt, gibt es kein „Stumm schalten“ — nur „Folgen“', async () => {
    kopfWert = kopf({ art: 'baustelle', titel: 'B-12', teilnehmer: null, projectId: 'p1', folgt: false });
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Weitere Aktionen für B-12' }));
    const menue = screen.getByRole('menu', { name: 'Aktionen für B-12' });
    expect(within(menue).getByRole('menuitem', { name: 'Folgen' })).toBeInTheDocument();
    expect(within(menue).queryByRole('menuitem', { name: 'Stumm schalten' })).not.toBeInTheDocument();
  });

  it('gleich bleibt: wer dem Thread folgt oder im privaten Gespräch ist, schaltet stumm', async () => {
    kopfWert = kopf({ art: 'baustelle', titel: 'B-12', teilnehmer: null, projectId: 'p1', folgt: true });
    const { unmount } = zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Weitere Aktionen für B-12' }));
    expect(within(screen.getByRole('menu', { name: 'Aktionen für B-12' })).getByRole('menuitem', { name: 'Stumm schalten' })).toBeInTheDocument();
    unmount();

    kopfWert = kopf({ stumm: true });
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Weitere Aktionen für Anna Huber' }));
    expect(within(screen.getByRole('menu', { name: 'Aktionen für Anna Huber' })).getByRole('menuitem', { name: 'Wieder melden' })).toBeInTheDocument();
  });

  it('ist das Gespräch geschlossen, steht statt der Eingabe der Grund', async () => {
    kopfWert = kopf({ sperre: 'Das Konto von Anna Huber ist deaktiviert — das Gespräch ist geschlossen.' });
    zeige();
    expect(await screen.findByText(/das Gespräch ist geschlossen/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Nachricht' })).not.toBeInTheDocument();
  });

  it('ein Gespräch, das nicht meins ist, sagt das', async () => {
    kopfWert = new Error('Dieses Gespräch gibt es nicht oder es ist nicht deines');
    zeige();
    expect(await screen.findByText(/nicht deines/)).toBeInTheDocument();
  });
});

/*
  APPLE-NAH (E71, 09.11.2026): Tag und Uhrzeit stehen als Zeile über der
  Gruppe, nicht in jeder Blase; unter der letzten eigenen Nachricht steht
  „Gesendet“; am Schreibtisch sendet Eingabe, Umschalt + Eingabe macht einen
  Absatz.
*/
describe('Das Gespräch, ruhiger Lesefluss (E71, V10)', () => {
  const mitMaus = (an: boolean) => {
    window.matchMedia = vi.fn((q: string) => ({
      matches: an && q.includes('pointer: fine'), media: q, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
  };
  afterEach(() => { mitMaus(false); });

  /*
    V10 (13.11.2026): die Uhrzeit steht weiter einmal je Gruppe, nicht in
    jeder Blase — jetzt im Kopf der Gruppe neben Zeichen und Name; der Tag
    als eigene Zeile nur über dem ersten Beitrag des Tages. Gegenprobe: mit
    dem Stand von E71 (Tageszeile „Heute 13:30“ auch nach einer Pause, kein
    Gruppenkopf, kein Name im Gespräch zu zweit) ist dieser Test rot.
  */
  it('die Uhrzeit steht einmal im Kopf der Gruppe, der Tag nur am Tageswechsel', async () => {
    const t = (min: number) => new Date(Date.parse('2026-11-09T12:00:00Z') + min * 60_000).toISOString();
    verlaufWert = [
      nachricht(1, { text: 'Eins', gesendetAm: t(0) }),
      nachricht(2, { text: 'Zwei', gesendetAm: t(1) }),
      nachricht(3, { text: 'Nach der Pause', gesendetAm: t(40) }),
      nachricht(4, { eigene: true, vonUid: 'ich', vonName: 'Max Monteur', text: 'Meine', gesendetAm: t(41) }),
    ];
    zeige();
    const verlauf = await screen.findByRole('list', { name: 'Verlauf' });
    const zeilen = within(verlauf).getAllByRole('listitem');
    // Der Tag: nur über der ersten Nachricht des Tages, ohne Uhrzeit.
    expect(zeilen[0].querySelector('.verlauf-tag')).toHaveTextContent(/^(Heute|Gestern|\S+tag, 09\.11\.(2026)?)$/);
    expect(zeilen.slice(1).map((z) => z.querySelector('.verlauf-tag'))).toEqual([null, null, null]);
    // Der Kopf: über jeder Gruppe (auch nach der Pause), nicht über der zweiten.
    const kopf = (z: HTMLElement) => z.querySelector('.nachricht-kopf');
    expect(kopf(zeilen[0])).toHaveTextContent('AHAnna Huber13:00');
    expect(kopf(zeilen[1])).toBeNull();
    expect(kopf(zeilen[2])).toHaveTextContent('Anna Huber13:40');
    // Der eigene Kopf trägt nur die Uhrzeit — kein Zeichen, kein Name.
    expect(kopf(zeilen[3])).toHaveTextContent(/^13:41$/);
    // Für die Vorlesehilfe nennt die Nachricht selbst Absender und Zeit; der Kopf ist verborgen.
    expect(kopf(zeilen[0])).toHaveAttribute('aria-hidden', 'true');
    // Keine Uhrzeit in der Blase.
    expect(verlauf.querySelector('.nachricht-zeit')).toBeNull();
    // Gruppe: die erste beginnt, die zweite endet sie.
    expect(zeilen[0]).toHaveAttribute('data-anfang', 'ja');
    expect(zeilen[0]).not.toHaveAttribute('data-ende');
    expect(zeilen[1]).toHaveAttribute('data-ende', 'ja');
  });

  it('unter der letzten eigenen Nachricht steht „Gesendet“ — und nur dort', async () => {
    verlaufWert = [
      nachricht(1, { eigene: true, vonUid: 'ich', vonName: 'Max Monteur', text: 'Erste' }),
      nachricht(2, { eigene: true, vonUid: 'ich', vonName: 'Max Monteur', text: 'Letzte eigene' }),
      nachricht(3, { text: 'Antwort' }),
    ];
    zeige();
    const verlauf = await screen.findByRole('list', { name: 'Verlauf' });
    const zeilen = within(verlauf).getAllByRole('listitem');
    expect(within(verlauf).getAllByText('Gesendet')).toHaveLength(1);
    expect(zeilen[1]).toHaveTextContent('Gesendet');
  });

  it('am Schreibtisch sendet Eingabe; Umschalt + Eingabe macht einen Absatz', async () => {
    mitMaus(true);
    zeige();
    const feld = await screen.findByRole('textbox', { name: 'Nachricht' });
    await userEvent.type(feld, 'Erste Zeile{Shift>}{Enter}{/Shift}zweite');
    expect(senden).not.toHaveBeenCalled();
    expect(feld).toHaveValue('Erste Zeile\nzweite');
    await userEvent.type(feld, '{Enter}');
    await waitFor(() => expect(senden).toHaveBeenCalledTimes(1));
  });

  it('gleich bleibt: am Telefon ist Eingabe ein Zeilenumbruch, gesendet wird mit dem Pfeil', async () => {
    mitMaus(false);
    zeige();
    const feld = await screen.findByRole('textbox', { name: 'Nachricht' });
    await userEvent.type(feld, 'Zeile{Enter}noch eine');
    expect(senden).not.toHaveBeenCalled();
    expect(feld).toHaveValue('Zeile\nnoch eine');
    await userEvent.click(screen.getByRole('button', { name: 'Senden' }));
    await waitFor(() => expect(senden).toHaveBeenCalledTimes(1));
  });
});

/*
  „FOTO MACHEN“ HINTER DEM PLUS, WÄHREND EIN ANDERES GESPRÄCH OFFEN IST
  (24.12.2026). Gegenprobe (gesehen): griff das offene Gespräch bei jeder
  Meldung zu, war das Bild weg, bevor das richtige aufging — ohne ein Wort.
*/
describe('Ein Foto auf dem Weg in ein Gespräch', () => {
  const bild = new File(['x'], 'foto.jpg', { type: 'image/jpeg' });

  it('das offene Gespräch räumt ein Bild für ein anderes nicht weg', async () => {
    zeige();
    await screen.findByRole('textbox', { name: 'Nachricht' });
    act(() => fotoUebergeben('k3', [bild]));
    await new Promise((r) => setTimeout(r, 5));
    expect(fotoAbholen('k3')).toEqual([bild]);
    expect(screen.queryByText('foto.jpg')).toBeNull();
  });

  it('bleibt gleich: ist das gemeinte Gespräch schon offen, liegt das Bild gleich im Eingabefeld', async () => {
    zeige();
    await screen.findByRole('textbox', { name: 'Nachricht' });
    act(() => fotoUebergeben('k1', [bild]));
    expect(await screen.findByText('foto.jpg')).toBeInTheDocument();
  });
});

describe('Im Einblick des Supports', () => {
  it('steht ein Satz statt eines Gesprächs — und es wird nichts geladen', async () => {
    einblick = { id: 'e1', stufe: 'mitarbeiten' };
    const { kanalKopf, verlauf, postfach } = await import('@/lib/db/nachrichten');
    vi.mocked(kanalKopf).mockClear();
    vi.mocked(verlauf).mockClear();
    vi.mocked(postfach).mockClear();
    zeige();
    expect(await screen.findByText('Im Einblick nicht einsehbar')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Verlauf' })).not.toBeInTheDocument();
    expect(kanalKopf).not.toHaveBeenCalled();
    expect(verlauf).not.toHaveBeenCalled();
    expect(postfach).not.toHaveBeenCalled();
  });
});

describe('Neue Nachricht (E65)', () => {
  it('zeigt die Personen gleich — ein Tipp öffnet das Gespräch zu zweit', async () => {
    kollegen = [
      { uid: 'ich', name: 'Max Monteur', role: 'Mitarbeiter', active: true },
      { uid: 'anna', name: 'Anna Huber', role: 'Verwaltung', active: true },
      { uid: 'alt', name: 'Otto Alt', role: 'Mitarbeiter', active: false },
    ];
    const { kanalDirekt } = await import('@/lib/db/nachrichten');
    vi.mocked(kanalDirekt).mockClear();
    zeige('/nachrichten');
    await userEvent.click(await screen.findByRole('button', { name: 'Neue Nachricht' }));
    const bogen = await screen.findByRole('dialog');
    // Ohne Zwischenschritt: die Person steht da; man selbst und deaktivierte Konten nicht.
    const anna = await within(bogen).findByRole('button', { name: /Anna Huber/ });
    expect(within(bogen).queryByRole('button', { name: /Max Monteur/ })).not.toBeInTheDocument();
    expect(within(bogen).queryByRole('button', { name: /Otto Alt/ })).not.toBeInTheDocument();
    await userEvent.click(anna);
    await waitFor(() => expect(kanalDirekt).toHaveBeenCalledWith('anna'));
  });

  it('„Runde mit mehreren“: Personen wählen, dann der freiwillige Name', async () => {
    kollegen = [
      { uid: 'anna', name: 'Anna Huber', role: 'Verwaltung', active: true },
      { uid: 'berta', name: 'Berta Büro', role: 'Verwaltung', active: true },
    ];
    const { kanalRunde } = await import('@/lib/db/nachrichten');
    vi.mocked(kanalRunde).mockClear();
    zeige('/nachrichten');
    await userEvent.click(await screen.findByRole('button', { name: 'Neue Nachricht' }));
    const bogen = await screen.findByRole('dialog');
    await userEvent.click(within(bogen).getByRole('button', { name: 'Runde mit mehreren' }));
    await userEvent.click(await within(bogen).findByRole('button', { name: /Anna Huber/ }));
    await userEvent.click(within(bogen).getByRole('button', { name: /Berta Büro/ }));
    await userEvent.click(within(bogen).getByRole('button', { name: 'Weiter (2)' }));
    await userEvent.type(await screen.findByLabelText('Name der Runde (freiwillig)'), 'Bad Huber');
    await userEvent.click(screen.getByRole('button', { name: 'Runde beginnen' }));
    await waitFor(() => expect(kanalRunde).toHaveBeenCalledWith('Bad Huber', ['anna', 'berta']));
  });

  it('der Reiter „Ungelesen“ fragt den Server danach', async () => {
    const { postfach } = await import('@/lib/db/nachrichten');
    zeige('/nachrichten');
    await userEvent.click(await screen.findByRole('button', { name: 'Ungelesen' }));
    await waitFor(() => expect(vi.mocked(postfach).mock.calls.some((c) => c[0] === 'ungelesen')).toBe(true));
    expect(await screen.findByText('Alles gelesen')).toBeInTheDocument();
  });
});

/*
  S-5 (Durchsicht 23.11.2026): der Text einer vorgemerkten Nachricht, die der
  Server später ablehnte, liegt im Merker des Gesprächs
  (`nachrichten/zurueckgelegt.ts`, geschrieben von der Meldung). Das Gespräch
  holt ihn ins Eingabefeld — einmal. GEGENPROBE (gesehen): ohne den Effekt in
  `Gespraech.tsx` bleibt das Feld leer.
*/
describe('Eine abgelehnte, vorgemerkte Nachricht (S-5)', () => {
  afterEach(() => localStorage.clear());

  it('kommt beim Öffnen ins Eingabefeld zurück, und der Merker ist danach leer', async () => {
    localStorage.setItem('senklot.nachrichtZurueck.ich.k1', 'Bin um 10 dort');
    zeige();
    // Warten statt einmal schauen: das Feld steht im DOM, bevor der Effekt es füllt — auf der CI sah der Test es einmal leer.
    const feld = await screen.findByRole('textbox', { name: 'Nachricht' });
    await waitFor(() => expect(feld).toHaveValue('Bin um 10 dort'));
    expect(localStorage.getItem('senklot.nachrichtZurueck.ich.k1')).toBeNull();
  });

  it('bleibt gleich: ein fremdes Gespräch bekommt den Text nicht', async () => {
    localStorage.setItem('senklot.nachrichtZurueck.ich.k9', 'für ein anderes Gespräch');
    zeige();
    expect(await screen.findByRole('textbox', { name: 'Nachricht' })).toHaveValue('');
    expect(localStorage.getItem('senklot.nachrichtZurueck.ich.k9')).toBe('für ein anderes Gespräch');
  });

  /*
    Durchsicht Dezember 2026 (Bericht 4 Fund 5): meist scheitert die Nachricht
    gerade daran, dass das Gespräch inzwischen geschlossen ist. Dort gibt es
    kein Eingabefeld — der Merker wurde trotzdem geräumt, der Text war weg.
    GEGENPROBE (gesehen): am alten Stand sind alle drei Fälle rot.
  */
  const ZU = 'Das Gespräch ist geschlossen.';

  it('ist das Gespräch geschlossen, steht der Text dort zum Kopieren und bleibt liegen', async () => {
    kopfWert = kopf({ sperre: ZU });
    localStorage.setItem('senklot.nachrichtZurueck.ich.k1', 'Bin um 10 dort');
    zeige();
    expect(await screen.findByText(ZU)).toBeInTheDocument();
    expect(await screen.findByText('Bin um 10 dort')).toBeInTheDocument();
    expect(localStorage.getItem('senklot.nachrichtZurueck.ich.k1')).toBe('Bin um 10 dort');
    const nutzer = userEvent.setup();
    await nutzer.click(screen.getByRole('button', { name: 'Text kopieren' }));
    expect(await navigator.clipboard.readText()).toBe('Bin um 10 dort');
  });

  it('wird es wieder geöffnet, liegt der Text im Eingabefeld', async () => {
    kopfWert = kopf({ sperre: ZU });
    localStorage.setItem('senklot.nachrichtZurueck.ich.k1', 'Bin um 10 dort');
    const zuerst = zeige();
    await screen.findByText(ZU);
    zuerst.unmount();
    kopfWert = kopf();
    zeige();
    const feld = await screen.findByRole('textbox', { name: 'Nachricht' });
    await waitFor(() => expect(feld).toHaveValue('Bin um 10 dort'));
  });

  it('„Verwerfen“ räumt ihn — erst auf ausdrücklichen Wunsch', async () => {
    kopfWert = kopf({ sperre: ZU });
    localStorage.setItem('senklot.nachrichtZurueck.ich.k1', 'Bin um 10 dort');
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    expect(screen.queryByText('Bin um 10 dort')).toBeNull();
    expect(localStorage.getItem('senklot.nachrichtZurueck.ich.k1')).toBeNull();
  });

  it('bleibt gleich: ohne zurückgelegten Text steht unter einem geschlossenen Gespräch nur der Grund', async () => {
    kopfWert = kopf({ sperre: ZU });
    zeige();
    expect(await screen.findByText(ZU)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Text kopieren' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Nachricht' })).toBeNull();
  });
});

/*
  24.12.2026: „Ziehen zum Aktualisieren“ baute das offene Gespräch neu auf —
  ein halb getippter Text war weg. Gegenproben: mit dem alten Weg ist das Feld
  leer; ohne `geladen` in `Gespraech.tsx` fehlt danach der Knopf zu den älteren.
*/
describe('Ziehen zum Aktualisieren im offenen Gespräch', () => {
  it('der getippte Text bleibt, der Verlauf zieht nach', async () => {
    zeige();
    await userEvent.type(await screen.findByRole('textbox', { name: 'Nachricht' }), 'halb getippt');
    verlaufWert = [nachricht(1, { text: 'Inzwischen gekommen' })];
    // Wie im Betrieb braucht die Antwort einen Augenblick.
    const { kanalKopf } = await import('@/lib/db/nachrichten');
    vi.mocked(kanalKopf).mockImplementationOnce(async () => { await new Promise((r) => { setTimeout(r, 30); }); return kopf(); });
    act(() => aktualisierenAusloesen());
    expect(await screen.findByText('Inzwischen gekommen')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Nachricht' })).toHaveValue('halb getippt');
  });

  it('war der Verlauf nicht zu laden, kommt er samt älterer Seiten', async () => {
    const { verlauf } = await import('@/lib/db/nachrichten');
    ohneNetz = true;
    zeige();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    ohneNetz = false;
    vi.mocked(verlauf).mockResolvedValueOnce({ nachrichten: [nachricht(1, { text: 'Wieder da' })], weiter: 'aelter' } as never);
    act(() => aktualisierenAusloesen());
    expect(await screen.findByText('Wieder da')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /anzeigen|laden/i })).toBeInTheDocument();
  });

  it('gleich geblieben: ist das Gespräch selbst nicht zu laden, versucht es das Ziehen noch einmal', async () => {
    kopfWert = new Error('Failed to fetch');
    zeige();
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    kopfWert = kopf();
    act(() => aktualisierenAusloesen());
    expect(await screen.findByRole('textbox', { name: 'Nachricht' })).toBeInTheDocument();
  });
});

/*
  Durchsicht Dezember 2026, Nachschlag: „Erneut versuchen“ lädt den Verlauf
  neu — und leerte dabei das Eingabefeld, auch den Text aus dem Merker, der
  dort schon geräumt war. GEGENPROBE (gesehen): am alten Stand sind die ersten
  beiden Fälle rot.
*/
describe('„Erneut versuchen“ lässt das Eingabefeld stehen', () => {
  beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
  afterEach(() => { ohneNetz = false; localStorage.clear(); });

  it('ein zurückgeholter Text und Getipptes bleiben', async () => {
    ohneNetz = true;
    localStorage.setItem('senklot.nachrichtZurueck.ich.k1', 'Bin um 10 dort');
    zeige();
    const feld = await screen.findByRole('textbox', { name: 'Nachricht' });
    await waitFor(() => expect(feld).toHaveValue('Bin um 10 dort'));
    await userEvent.type(feld, ', mit Leiter');
    ohneNetz = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByRole('list', { name: 'Verlauf' });
    expect(screen.getByRole('textbox', { name: 'Nachricht' })).toHaveValue('Bin um 10 dort, mit Leiter');
  });

  it('eine selbst gewählte Datei bleibt, ein zurückgeholter Anhang steht genau einmal da', async () => {
    ohneNetz = true;
    await anhaengeZuruecklegen('ich', 'k1', [{ nachricht: 'n0', id: 'a1', name: 'schaden.pdf', inhalt: new Uint8Array(7).buffer, inhaltsart: 'application/pdf' }]);
    zeige();
    expect(await screen.findByLabelText('Anhänge')).toHaveTextContent('schaden.pdf');
    const wahl = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((i) => !i.hasAttribute('capture'))!;
    await userEvent.upload(wahl, new File(['x'], 'plan.pdf', { type: 'application/pdf' }));
    await waitFor(() => expect(screen.getByLabelText('Anhänge')).toHaveTextContent('plan.pdf'));
    ohneNetz = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByRole('list', { name: 'Verlauf' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText('Anhänge')).toHaveTextContent('plan.pdf');
    expect(screen.getAllByRole('button', { name: 'schaden.pdf entfernen' })).toHaveLength(1);
  });

  it('bleibt gleich: ein hochgeladener Anhang, der nicht zu holen war, wird dabei noch einmal geholt', async () => {
    ohneNetz = true;
    zurueckholenErgebnis = new Error('gestört');
    await anhaengeZuruecklegen('ich', 'k1', [{ nachricht: 'n0', id: 'a2', name: 'plan.pdf', hochgeladen: {} }]);
    zeige();
    await screen.findByText(/1 Anhang der abgelehnten Nachricht liegt schon hochgeladen/);
    ohneNetz = false;
    zurueckholenErgebnis = new Blob(['%PDF'], { type: 'application/pdf' });
    await userEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByLabelText('Anhänge')).toHaveTextContent('plan.pdf');
  });
});

/*
  S-5, NACHZUG 29.11.2026: die Anhänge der abgelehnten Nachricht kommen mit
  ins Eingabefeld, „Senden“ schickt sie wieder mit. Der Merker räumt erst,
  wenn sie gesendet (oder vorgemerkt) oder bewusst entfernt sind.
  GEGENPROBE (gesehen): ohne den Effekt in `Gespraech.tsx` bleibt das
  Eingabefeld ohne Anhang — alle Fälle außer „fremdes Gespräch“ rot.
*/
describe('Die Anhänge einer abgelehnten Nachricht (S-5)', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    zurueckholenErgebnis = new Blob(['%PDF'], { type: 'application/pdf' });
    zurueckholen.mockClear();
  });

  it('vom Gerät: kommt ins Eingabefeld, geht mit „Senden“ hinaus, danach ist der Merker leer', async () => {
    await anhaengeZuruecklegen('ich', 'k1', [{ nachricht: 'n0', id: 'a1', name: 'schaden.pdf', inhalt: new Uint8Array(7).buffer, inhaltsart: 'application/pdf' }]);
    zeige();
    const leiste = await screen.findByLabelText('Anhänge');
    expect(leiste).toHaveTextContent('schaden.pdf');
    await userEvent.click(screen.getByRole('button', { name: 'Senden' }));
    await waitFor(() => expect(senden).toHaveBeenCalled());
    const gesendet = senden.mock.calls[0][0] as { dateien: { name: string; inhalt: Blob; vorbereitet?: boolean }[] };
    expect(gesendet.dateien.map((d) => d.name)).toEqual(['schaden.pdf']);
    expect(gesendet.dateien[0].inhalt.size).toBe(7);
    expect(gesendet.dateien[0].vorbereitet).toBe(true);
    await waitFor(async () => expect(await zurueckgelegteAnhaenge('ich', 'k1')).toEqual([]));
  });

  it('schon hochgeladen: das Gespräch holt die Datei aus dem Speicher — Ort abgeleitet, wo der Vorgang keinen trug', async () => {
    await anhaengeZuruecklegen('ich', 'k1', [{ nachricht: 'n0', id: 'a2', name: 'plan.pdf', hochgeladen: {} }]);
    zeige();
    expect(await screen.findByLabelText('Anhänge')).toHaveTextContent('plan.pdf');
    expect(zurueckholen).toHaveBeenCalledWith('nachrichten-privat', 'nachrichten/perl/k1/n0/a2');
    // Noch nicht gesendet: der Merker bleibt, bis gesendet oder entfernt ist.
    expect(await zurueckgelegteAnhaenge('ich', 'k1')).toHaveLength(1);
  });

  it('nicht zu holen (Gespräch noch zu, kein Netz): die Eingabe sagt es, nichts geht verloren', async () => {
    zurueckholenErgebnis = new Error('Object not found');
    await anhaengeZuruecklegen('ich', 'k1', [{ nachricht: 'n0', id: 'a2', name: 'plan.pdf', hochgeladen: { eimer: 'nachrichten-privat', pfad: 'nachrichten/perl/k1/n0/a2' } }]);
    zeige();
    expect(await screen.findByText(/1 Anhang der abgelehnten Nachricht liegt schon hochgeladen beim Betrieb/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Anhänge')).not.toBeInTheDocument();
    expect(await zurueckgelegteAnhaenge('ich', 'k1')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Nicht mehr mitschicken' }));
    await waitFor(async () => expect(await zurueckgelegteAnhaenge('ich', 'k1')).toEqual([]));
  });

  it('entfernt mit „×“: der Merker geht mit', async () => {
    await anhaengeZuruecklegen('ich', 'k1', [{ nachricht: 'n0', id: 'a1', name: 'schaden.pdf', inhalt: new Uint8Array(7).buffer, inhaltsart: 'application/pdf' }]);
    zeige();
    await screen.findByLabelText('Anhänge');
    await userEvent.click(screen.getByRole('button', { name: 'schaden.pdf entfernen' }));
    await waitFor(async () => expect(await zurueckgelegteAnhaenge('ich', 'k1')).toEqual([]));
    expect(senden).not.toHaveBeenCalled();
  });

  it('bleibt gleich: ein fremdes Gespräch bekommt die Anhänge nicht', async () => {
    await anhaengeZuruecklegen('ich', 'k9', [{ nachricht: 'n0', id: 'a1', name: 'schaden.pdf', inhalt: new Uint8Array(7).buffer, inhaltsart: 'application/pdf' }]);
    zeige();
    await screen.findByRole('textbox', { name: 'Nachricht' });
    expect(screen.queryByLabelText('Anhänge')).not.toBeInTheDocument();
    expect(await zurueckgelegteAnhaenge('ich', 'k9')).toHaveLength(1);
  });
});
