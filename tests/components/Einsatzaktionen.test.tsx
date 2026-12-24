import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

// Der Thread der Baustelle (E83): angelegt erst beim Öffnen.
const kanalBaustelle = vi.fn<(id: string) => Promise<string>>(async () => 'kanal-7');
vi.mock('@/lib/db/nachrichten', () => ({ kanalBaustelle: (id: string) => kanalBaustelle(id) }));

const { default: HeuteEigene } = await import('@/features/dashboard/start/HeuteEigene');
const { EinsatzKnoepfe } = await import('@/features/assignments/Einsatzaktionen');
import type { EinsatzZeile } from '@/features/dashboard/start/laden';

/*
  DIESELBE HANDLUNG, DIESELBE GESTALT (E72, 09.11.2026). Auf der Startseite
  war die Adresse ein Petrol-Unterstrich ohne Symbol, „Wie zuletzt buchen“
  beim Monteur nackter Text, ab dem zweiten Einsatz „Zeit erfassen ›“ ein
  Verweis; im Einsatzplan war „Zeit erfassen“ je Einsatz gefüllt.

  SEIT V11 (zweite Runde) EINE HAUPTAKTION: gefüllt ist nur „Schein
  schreiben“ am aktuellen Einsatz. Zeit, Anfordern und Nachricht stehen als
  ruhige Leiste darunter, Adresse und Telefon in „Route“ und „Anrufen“.
*/
const einsatz = (teil: Partial<EinsatzZeile> = {}): EinsatzZeile => ({
  id: 'a1',
  date: '2026-11-09',
  projectNumber: 'B-2026-0147',
  customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118',
  address: 'Hauptstraße 112–118, 2700 Wiener Neustadt',
  contactName: 'Hausverwaltung',
  contactPhone: '0664 1234567',
  asHelper: false,
  zeit: '07:00–15:30',
  ...teil,
});
const ZULETZT = { startTime: '07:00', endTime: '16:30', breakDuration: 30 };

function zeichne(props: Partial<Parameters<typeof HeuteEigene>[0]> = {}) {
  return render(
    <MemoryRouter>
      <HeuteEigene
        einsaetze={[einsatz(), einsatz({ id: 'a2', projectNumber: 'B-2026-0148', customerName: 'Gemeinde Neudorf' })]}
        letzteBuchung={ZULETZT}
        materialAn={false}
        scheinVerweis
        planVerweis
        {...props}
      />
    </MemoryRouter>,
  );
}

/** Die weiteren Einsätze stehen als Zeilen da — hier alle aufklappen (V11). */
async function danachOeffnen() {
  const danach = screen.getByRole('region', { name: 'Danach' });
  for (const zeile of within(danach).getAllByRole('button', { expanded: false })) await userEvent.click(zeile);
  return danach;
}

/** Ein Zweitknopf: Gestalt aus `knopf.ts`, gerahmt, nicht gefüllt. */
function istZweitknopf(el: HTMLElement) {
  expect(el.className).toContain('lot-knopf');
  expect(el.className).toContain('border-line-strong');
  expect(el.className).not.toContain('bg-brand');
}

describe('Einsatzaktionen auf der Startseite (E72, H1)', () => {
  it('„Wie zuletzt buchen“ steht beim Monteur als ganze Zeile mit den Zeiten, nicht als nackter Text', () => {
    zeichne();
    const zeile = screen.getByRole('link', { name: /Wie zuletzt buchen/ });
    expect(zeile).toHaveClass('einsatz-zuletzt');
    expect(zeile.querySelector('svg')).not.toBeNull();
    expect(zeile).toHaveTextContent('Wie zuletzt buchen 07:00–16:30 30 min Pause 09:00 Std');
    // Gemessenes in Mono, ohne Punktkette (D1-P7).
    expect(within(zeile).getByText('09:00 Std')).toHaveClass('nummer');
    expect(zeile).toHaveAttribute('href', '/time');
  });

  it('am Handy stehen nur Beginn und Ende im Bild — Pause und Summe hört die Vorlesehilfe weiter (V11)', () => {
    zeichne();
    const zeile = screen.getByRole('link', { name: /Wie zuletzt buchen/ });
    expect(within(zeile).getByText('07:00–16:30').closest('.max-md\\:sr-only')).toBeNull();
    expect(within(zeile).getByText('30 min Pause')).toHaveClass('max-md:sr-only');
    expect(within(zeile).getByText('09:00 Std').closest('.max-md\\:sr-only')).not.toBeNull();
  });

  it('U3: je Einsatz genau ein Weg zur Zeit — kein „Andere Zeit“ neben „Wie zuletzt buchen“', async () => {
    zeichne();
    expect(screen.getAllByRole('link', { name: /Zeit erfassen|Wie zuletzt/ })).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Andere Zeit' })).toBeNull();
    const danach = await danachOeffnen();
    expect(within(danach).getAllByRole('link', { name: /Zeit erfassen|Wie zuletzt/ })).toHaveLength(1);
  });

  it('gefüllt ist nur der Schein am aktuellen Einsatz, der weitere trägt ihn als Kontur', async () => {
    zeichne();
    const erster = screen.getByRole('link', { name: 'Schein schreiben' });
    expect(erster.className).toMatch(/(^| )bg-brand( |$)/);
    const danach = await danachOeffnen();
    istZweitknopf(within(danach).getByRole('link', { name: 'Schein schreiben' }));
    const zeit = within(danach).getByRole('link', { name: 'Zeit erfassen' });
    expect(zeit).toHaveClass('einsatz-weg');
    expect(zeit.className).not.toMatch(/link-weiter|bg-brand/);
  });

  it('Route und Anrufen tragen überall Symbol, Wort und das Ziel darunter', async () => {
    zeichne();
    await danachOeffnen();
    const adressen = screen.getAllByRole('link', { name: /in Google Maps öffnen/ });
    const nummern = screen.getAllByRole('link', { name: /^Anrufen .*Hausverwaltung$/ });
    expect(adressen).toHaveLength(2);
    expect(nummern).toHaveLength(2);
    for (const a of adressen) expect(within(a).getByText('Hauptstraße 112–118, 2700 Wiener Neustadt')).toHaveClass('einsatz-ziel-wohin');
    for (const n of nummern) expect(within(n).getByText(/^0664/)).toHaveClass('einsatz-ziel-wohin');
    for (const a of [...adressen, ...nummern]) {
      expect(a.className).toContain('einsatz-ziel');
      expect(a.querySelector('svg')).not.toBeNull();
    }
  });

  it('die Namen unter „Danach“ trennen mit Strich wie der große Name (R10)', () => {
    zeichne();
    const danach = screen.getByRole('region', { name: 'Danach' });
    expect(within(danach).getByText('Gemeinde Neudorf').className).toContain('start-einsatz-name');
  });

  it('U3: ohne letzte Buchung trägt der erste Einsatz „Zeit erfassen“ — der Weg steht am Einsatz, nicht schwebend darüber', () => {
    zeichne({ letzteBuchung: null, einsaetze: [einsatz()] });
    expect(screen.getAllByRole('link', { name: /Zeit erfassen|Wie zuletzt/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Schein schreiben' })).toBeInTheDocument();
  });

  it('U3: unter „Danach“ dieselbe Leiste wie am ersten Einsatz', async () => {
    const { container } = zeichne({ wege: { material: true, nachricht: false } });
    expect(container.querySelectorAll('.einsatz-wegeleiste')).toHaveLength(1);
    await danachOeffnen();
    expect(container.querySelectorAll('.einsatz-wegeleiste')).toHaveLength(2);
  });
});

describe('Einsatzaktionen im Einsatzplan (E72, H1)', () => {
  it('Zeit und Schein als Zweitknöpfe; der Schein bekommt Baustelle und Tag mit', () => {
    render(
      <MemoryRouter>
        <EinsatzKnoepfe projectNumber="B-2026-0147" datum="2026-11-10" zeit schein />
      </MemoryRouter>,
    );
    istZweitknopf(screen.getByRole('link', { name: 'Zeit erfassen' }));
    const schein = screen.getByRole('link', { name: 'Schein schreiben' });
    istZweitknopf(schein);
    expect(schein).toHaveAttribute('href', '/worksheet?projekt=B-2026-0147&datum=2026-11-10');
  });

  it('gleich geblieben: ohne Zeit und ohne Schein steht nichts da', () => {
    const { container } = render(
      <MemoryRouter>
        <EinsatzKnoepfe projectNumber="B-1" zeit={false} schein={false} />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});


/*
  MATERIAL UND NACHRICHT AM EINSATZ (B2, E83): die zwei Dinge, die vor Ort
  fehlten — leise wie Adresse und Telefon, nur mit dem Recht dazu.
*/
describe('Wege am Einsatz', () => {
  const MIT = { material: true, nachricht: true };

  it('führt mit der Baustelle zu „Material anfordern“', () => {
    zeichne({ wege: MIT, einsaetze: [einsatz({ projectId: 'p1' })] });
    // Eine Stelle für jede Breite (V11) — vorher stand er zweimal im DOM.
    const weg = screen.getByRole('link', { name: 'Material anfordern' });
    expect(weg).toHaveAttribute('href', '/material?projekt=B-2026-0147');
    expect(weg).toHaveClass('einsatz-weg');
    expect(weg.closest('.max-md\\:hidden, .md\\:hidden')).toBeNull();
  });

  it('öffnet den Thread der Baustelle — angelegt erst beim Tippen', async () => {
    kanalBaustelle.mockClear();
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HeuteEigene einsaetze={[einsatz({ projectId: 'p1' })]} letzteBuchung={null} materialAn={false} scheinVerweis planVerweis wege={MIT} />} />
          <Route path="/nachrichten/:kanal" element={<p>Thread offen</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(kanalBaustelle).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Nachricht zur Baustelle' }));
    expect(kanalBaustelle).toHaveBeenCalledWith('p1');
    expect(await screen.findByText('Thread offen')).toBeInTheDocument();
  });

  it('Gegenprobe: ohne Recht keine der beiden', () => {
    zeichne({ wege: { material: false, nachricht: false }, einsaetze: [einsatz({ projectId: 'p1' })] });
    expect(screen.queryByRole('link', { name: 'Material anfordern' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Nachricht zur Baustelle' })).toBeNull();
    // Adresse und Telefon bleiben.
    expect(screen.getByRole('link', { name: /Hauptstraße 112–118, 2700/ })).toBeInTheDocument();
  });

  it('Gegenprobe: ohne Kennung der Baustelle kein Thread — die Nummer allein öffnet keinen', () => {
    zeichne({ wege: MIT, einsaetze: [einsatz()] });
    expect(screen.queryByRole('button', { name: 'Nachricht zur Baustelle' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Material anfordern' })).toBeInTheDocument();
  });

  it('auch ohne Adresse und Telefon stehen die Wege da', () => {
    zeichne({ wege: MIT, einsaetze: [einsatz({ projectId: 'p1', address: undefined, contactPhone: undefined })] });
    expect(screen.getByRole('link', { name: 'Material anfordern' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nachricht zur Baustelle' })).toBeInTheDocument();
  });
});

/* Die ruhige Leiste unter dem Einsatz (D7, E90) — seit V11 auf jeder Breite dieselbe, mit der Zeit und ohne den Schein. */
describe('Wegeleiste am Einsatz (D7, E90)', () => {
  const MIT = { material: true, nachricht: true };
  it('Anfordern und Nachricht in einer Leiste, je Einsatz mit seiner Baustelle; der Schein steht als Knopf darüber', async () => {
    const { container } = zeichne({ wege: MIT, einsaetze: [einsatz({ projectId: 'p1' }), einsatz({ id: 'a2', projectNumber: 'B-2026-0148', projectId: 'p2' })] });
    await danachOeffnen();
    const [erste, zweite, ...rest] = container.querySelectorAll<HTMLElement>('.einsatz-wegeleiste');
    expect(rest).toEqual([]);
    expect(within(erste).getByRole('link', { name: 'Material anfordern' })).toHaveAttribute('href', '/material?projekt=B-2026-0147');
    expect(within(erste).getByRole('button', { name: 'Nachricht zur Baustelle' })).toBeInTheDocument();
    expect(within(erste).queryByRole('link', { name: 'Schein schreiben' })).toBeNull();
    expect(within(zweite).getByRole('link', { name: 'Material anfordern' })).toHaveAttribute('href', '/material?projekt=B-2026-0148');
    expect(screen.getAllByRole('link', { name: 'Schein schreiben' })[0]).toHaveAttribute('href', '/worksheet?projekt=B-2026-0147&datum=2026-11-09');
  });

  it('Gegenprobe: ohne Rechte und ohne Schein keine Leiste', () => {
    const { container } = zeichne({ wege: { material: false, nachricht: false }, scheinVerweis: false, einsaetze: [einsatz({ projectId: 'p1' })] });
    expect(container.querySelector('.einsatz-wegeleiste')).toBeNull();
  });
});
