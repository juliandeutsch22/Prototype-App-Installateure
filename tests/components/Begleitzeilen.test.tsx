/**
 * DER VERBINDER `Angaben`, DER BAUSTEIN `Nummer`, DIE ZAHL AM KARTENTITEL UND
 * DIE AUSKUNFT IM SEITENKOPF (Paket 11 der Durchsicht vom 23.11.2026; Regeln
 * in `docs/design/v10/style.md`, „Text und Punkte“).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import Angaben, { Nummer } from '@/components/Angaben';
import Card from '@/components/Card';
import PageHeader from '@/components/PageHeader';
import MusterBegleitzeilen from '@/features/muster/MusterBegleitzeilen';
import { SeitenHilfeProvider } from '@/components/SeitenHilfe';

const zeichne = (teile: ReactNode[]) => render(<p><Angaben teile={teile} /></p>).container.querySelector('p')!;
/** Der Text, wie ihn Vorlesehilfe und Suche lesen: geschützte Leerzeichen als gewöhnliche. */
const text = (e: Element) => (e.textContent ?? '').replace(/\u00a0/g, ' ');
const zeilen = (e: Element) => [...e.querySelectorAll(':scope > .block')].map(text);

describe('Angaben — der Verbinder kennt die Höchstzahl', () => {
  it('zwischen zwei Wortangaben steht der eine Punkt', () => {
    expect(text(zeichne(['Familie Huber', 'Regie']))).toBe('Familie Huber · Regie');
  });

  it('vor und nach Gemessenem steht ein fester Abstand, kein Punkt (E-B18)', () => {
    const p = zeichne(['Familie Huber', <Nummer>B-2026-0147</Nummer>, 'Gleisdorf']);
    expect(text(p)).toBe('Familie Huber B-2026-0147 Gleisdorf');
    expect(p.querySelectorAll('.angaben-abstand')).toHaveLength(2);
    expect(zeilen(p)).toEqual([]);
  });

  it('eine dritte Wortangabe beginnt eine neue Zeile — nichts fällt weg', () => {
    const p = zeichne(['Gasbrennwertkessel', 'alle 12 Monate', 'Schlüssel beim Nachbarn', 'Dachboden', 'dringend']);
    expect(zeilen(p)).toEqual(['Gasbrennwertkessel · alle 12 Monate', 'Schlüssel beim Nachbarn · Dachboden', 'dringend']);
  });

  it('Gemessenes zählt nicht als Wortangabe und bleibt in seiner Zeile', () => {
    const p = zeichne(['Rohre', 'Lager', <Nummer>240 m</Nummer>, 'knapp']);
    expect(zeilen(p)).toEqual(['Rohre · Lager 240 m', 'knapp']);
  });

  it('ein Text, der seinen Punkt schon mitbringt, zählt als zwei Angaben', () => {
    expect(zeilen(zeichne(['Bad · Familie Huber', 'Regie']))).toEqual(['Bad · Familie Huber', 'Regie']);
  });

  it('leere Teile bleiben aus, eine 0 nicht; ohne Teile steht nichts da', () => {
    expect(text(zeichne([null, 'Huber', '', false, undefined, 'Regie']))).toBe('Huber · Regie');
    expect(text(zeichne([0, 'offen']))).toBe('0 · offen');
    expect(zeichne([null, '']).childNodes).toHaveLength(0);
  });

  it('der Punkt hängt am Wort davor — keine Zeile beginnt mit ihm', () => {
    expect(zeichne(['Huber', 'Regie']).textContent).toBe('Huber\u00a0· Regie');
  });

  it('mehr als ein Punkt je Zeile entsteht nie, gleich in welcher Mischung', () => {
    const W = 'Wort';
    const N = <Nummer>1</Nummer>;
    for (let muster = 0; muster < 2 ** 7; muster++) {
      const teile = Array.from({ length: 7 }, (_, i) => ((muster >> i) & 1 ? N : W));
      const { container, unmount } = render(<p><Angaben teile={teile} /></p>);
      const p = container.querySelector('p')!;
      const alle = zeilen(p).length ? zeilen(p) : [text(p)];
      for (const z of alle) expect(z.split('·').length - 1, z).toBeLessThanOrEqual(1);
      // Gemessenes steht nie neben einem Punkt.
      expect(text(p)).not.toMatch(/1 ·|· 1/);
      unmount();
    }
  });
});

describe('Nummer — gleich breite Ziffern in der Größe der Zeile, ohne Rahmen', () => {
  const css = readFileSync('src/index.css', 'utf8');
  const regel = /\.nummer \{([^}]*)\}/.exec(css)?.[1] ?? '';

  it('trägt eine eigene Klasse: gleich breite Ziffern, nie umgebrochen, ohne Rahmen und ohne eigene Schriftgröße', () => {
    const { container } = render(<Nummer>RE-2026-1498</Nummer>);
    expect(container.querySelector('.nummer')).toHaveTextContent('RE-2026-1498');
    expect(regel).toContain('font-variant-numeric: tabular-nums');
    expect(regel).toContain('white-space: nowrap');
    expect(regel).not.toMatch(/font-size|border|padding/);
  });

  it('bleibt gleich: `.nr` ist nur die Klasse gegen den Umbruch am Bindestrich', () => {
    expect(css).toMatch(/\n {2}\.nr \{ white-space: nowrap; \}\n/);
  });
});

describe('Card.anzahl — die Zahl in Klammern am Titel (E-F1)', () => {
  it('steht im Titel', () => {
    render(<Card title="Zu erledigen" anzahl={10}>Inhalt</Card>);
    expect(screen.getByRole('heading', { name: 'Zu erledigen (10)' })).toBeInTheDocument();
  });

  it('eine 0 ist eine Auskunft; solange geladen wird (`null`), steht keine Zahl', () => {
    const { rerender } = render(<Card title="Zu erledigen" anzahl={0}>Inhalt</Card>);
    expect(screen.getByRole('heading', { name: 'Zu erledigen (0)' })).toBeInTheDocument();
    // Zu sehen ist nur die Zahl; die Klammer hört, wer sich die Seite vorlesen lässt (E103).
    expect(document.querySelector('.karte-anzahl')).toHaveTextContent(/^0$/);
    expect(document.querySelector('.karte-anzahl')).toHaveAttribute('aria-hidden', 'true');
    rerender(<Card title="Zu erledigen" anzahl={null}>Inhalt</Card>);
    expect(screen.getByRole('heading').textContent).toBe('Zu erledigen');
  });

  it('steht auch im Knopf einer Klappkarte', async () => {
    const um = vi.fn();
    render(<Card title="Mahnlauf" anzahl={3} klappe={{ offen: false, onUmschalten: um, kurz: <p>kurz</p> }}>Inhalt</Card>);
    await userEvent.click(screen.getByRole('button', { name: 'Mahnlauf (3)' }));
    expect(um).toHaveBeenCalledOnce();
    expect(screen.getByText('kurz')).toBeInTheDocument();
  });

  it('die Hilfe der Seite nennt die Karte ohne Zahl', async () => {
    render(
      <SeitenHilfeProvider>
        <PageHeader title="Seite" />
        <Card title="Anträge" anzahl={20} hint="So geht es.">Inhalt</Card>
      </SeitenHilfeProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Anträge' })).toBeInTheDocument();
  });

  it('bleibt gleich: ohne `anzahl` steht der Titel, wie er übergeben wird', () => {
    render(<Card title="Mahnlauf (3)">Inhalt</Card>);
    expect(screen.getByRole('heading').textContent).toBe('Mahnlauf (3)');
  });
});

describe('PageHeader.auskunft — eine Angabe, die sich ändert (D3-T1)', () => {
  const kopf = (props: Parameters<typeof PageHeader>[0]) => render(<SeitenHilfeProvider><PageHeader {...props} /></SeitenHilfeProvider>);

  it('steht als Zeile unter dem Titel, ohne die Klasse, die sie am Handy ausblendet', () => {
    const { container } = kopf({ title: 'Kontoauszug', auskunft: 'george-2026-11.csv' });
    const meta = container.querySelector('.seitenkopf-meta')!;
    expect(meta).toHaveTextContent('george-2026-11.csv');
    expect(container.querySelector('.seitenkopf-zeile')!.nextElementSibling).toBe(meta);
  });

  it('steht nie in der Hilfe — auch wenn es eine gibt', async () => {
    kopf({ title: 'Kontoauszug', auskunft: 'george-2026-11.csv', hilfe: 'Was hier geschieht.' });
    await userEvent.click(screen.getByRole('button', { name: 'Hilfe zu dieser Seite' }));
    const hilfe = screen.getByRole('dialog');
    expect(hilfe).toHaveTextContent('Was hier geschieht.');
    expect(hilfe).not.toHaveTextContent('george-2026-11.csv');
  });

  it('allein macht sie keinen Hilfeknopf', () => {
    kopf({ title: 'Kontoauszug', auskunft: 'george-2026-11.csv' });
    expect(screen.queryByRole('button', { name: 'Hilfe zu dieser Seite' })).toBeNull();
  });

  it('eine Beschreibung steht in der Hilfe, nicht im Kopf (seit V11 auf jeder Breite)', async () => {
    const { container } = kopf({ title: 'Lager', subtitle: 'Bestände führen' });
    expect(container.querySelector('.seitenkopf-meta')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Bestände führen');
  });

  it('bleibt gleich: Angaben aus Bausteinen bleiben überall stehen und kommen nicht in die Hilfe', () => {
    const { container } = kopf({ title: 'Akte', subtitle: <span>Hauptplatz 1</span> });
    expect(container.querySelector('.seitenkopf-meta')).toHaveTextContent('Hauptplatz 1');
    expect(screen.queryByRole('button', { name: 'Hilfe zu dieser Seite' })).toBeNull();
  });

  it('der Typ lässt Auskunft und Beschreibung nicht zusammen zu — der Kopf hat drei Zeilen (E31)', () => {
    // @ts-expect-error — beides zugleich gibt es nicht; ohne die Sperre im Typ wird diese Zeile rot (tsc).
    const beides: Parameters<typeof PageHeader>[0] = { title: 'X', subtitle: 'a', auskunft: 'b' };
    expect(beides.title).toBe('X');
  });
});

describe('Die Musterseite zeigt die Bausteine', () => {
  // Die ganze Seite mit dem Tausch im Seitenkopf prüft `tests/links/punkte.spec.ts` im Browser.
  it('Begleitzeilen mit Zahl am Titel, jede Zeile nach der Regel; der Schalter meldet den Tausch im Seitenkopf', async () => {
    const um = vi.fn();
    const { container } = render(<MusterBegleitzeilen auskunft={false} onAuskunft={um} />);
    expect(screen.getByRole('heading', { name: 'Begleitzeilen (4)' })).toBeInTheDocument();
    expect([...container.querySelectorAll('.zeile-meta')].map(text)).toEqual([
      'Heizungstausch Stiege 2 B-2026-0147',
      'Fr, 25.12. 07:00–09:00',
      'Rohre · Lager 240 m € 4,20',
      'Gasbrennwertkessel · alle 12 Monate Schlüssel beim Nachbarn',
    ]);
    await userEvent.click(screen.getByRole('switch', { name: /Auskunft statt Beschreibung/ }));
    expect(um).toHaveBeenCalledWith(true);
  });
});
