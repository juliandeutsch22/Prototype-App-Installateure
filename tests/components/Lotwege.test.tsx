import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Messlatte, Weg } from '@/components/Lotwege';
import Card from '@/components/Card';
import Abschnitt from '@/components/Abschnitt';
import BereichsReiter from '@/app/BereichsReiter';
import PageHeader from '@/components/PageHeader';
import { BereichsKopf } from '@/components/unterreiterLeiste';

/** Die Zeichen der Linie V11 (24.12.2026): sie zeigen einen Stand, und keines trägt ihn allein. */
describe('Messlatte', () => {
  const latte = (p: Partial<Parameters<typeof Messlatte>[0]> = {}) =>
    render(<Messlatte ist={60} soll={240} name="60 von 240 Stunden" {...p} />).container;
  const breite = (c: HTMLElement) => (c.querySelector('.messlatte-strecke') as HTMLElement).style.width;

  it('zeigt den Anteil und nennt den Satz für die Vorlesehilfe', () => {
    const c = latte();
    expect(breite(c)).toBe('25%');
    expect(screen.getByRole('img', { name: '60 von 240 Stunden' })).toBeInTheDocument();
    expect(c.querySelector('.messlatte')).not.toHaveAttribute('data-stufe');
  });

  it('über der Grenze ist sie voll und rot, nie länger als die Spur', () => {
    const c = latte({ ist: 300 });
    expect(breite(c)).toBe('100%');
    expect(c.querySelector('.messlatte')).toHaveAttribute('data-stufe', 'rot');
  });

  it('steht der Satz daneben, ist sie stumm', () => {
    const c = latte({ name: null });
    expect(c.querySelector('.messlatte')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('das Blei hängt am Stand — und nur, wo es verlangt ist', () => {
    expect((latte({ lot: true }).querySelector('.messlatte-blei') as HTMLElement).style.left).toBe('25%');
    expect(latte().querySelector('.messlatte-blei')).toBeNull();
  });

  it('ohne Grenze gibt es keine Latte — sie behauptete sonst einen Anteil', () => {
    expect(latte({ soll: 0 })).toBeEmptyDOMElement();
  });
});

describe('Weg', () => {
  it('nennt jeden Schritt mit seinem Stand und führt nur dorthin, wo es etwas gibt', () => {
    const { container } = render(
      <MemoryRouter>
        <Weg name="Weg des Auftrags" schritte={[
          { name: 'Angebot', stand: 'erledigt', to: '/quotes/a1' },
          { name: 'Baustelle', stand: 'jetzt', zusatz: 'seit 21.09.' },
          { name: 'Rechnung', stand: 'offen' },
        ]} />
      </MemoryRouter>,
    );
    const [a, b, r] = within(screen.getByRole('list', { name: 'Weg des Auftrags' })).getAllByRole('listitem');
    expect(a).toHaveTextContent('Angebot, erledigt');
    expect(within(a).getByRole('link', { name: 'Angebot' })).toHaveAttribute('href', '/quotes/a1');
    expect(b).toHaveAttribute('aria-current', 'step');
    expect(b).toHaveTextContent('Baustelle, jetztseit 21.09.');
    expect(r).toHaveTextContent('Rechnung, noch offen');
    expect(within(r).queryByRole('link')).toBeNull();
    // Der gegangene Teil der Linie reicht bis zum jetzigen Schritt, nicht weiter.
    const spuren = [...container.querySelectorAll('.weg-spur')].map((s) => [s.getAttribute('data-links'), s.getAttribute('data-rechts')]);
    expect(spuren).toEqual([[null, 'gegangen'], ['gegangen', 'offen'], ['offen', null]]);
  });
});

/*
  DIE RANGFOLGE (25.12.2026): Blatt und Gruppe trugen dieselbe Zeile mit Kreis
  und Linie. Gegenprobe: mit dem Stand davor trägt der Kartentitel das Zeichen
  der Gruppe — beide Prüfungen sind rot.
*/
describe('Der Kopf einer Karte', () => {
  it('ist ein Titel mit ruhiger Zahl und liest denselben Satz wie bisher vor', () => {
    const { container } = render(<Card title="Offene Aufgaben" anzahl={4}>Inhalt</Card>);
    expect(screen.getByRole('heading', { level: 2, name: 'Offene Aufgaben (4)' })).toHaveClass('titel-karte');
    expect(container.querySelector('.karte-anzahl')).toHaveTextContent('4');
    expect(container.querySelector('.karte-anzahl')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('.gruppe-zahl, .abschnitt-linie')).toBeNull();
  });

  it('eine Null ist eine Auskunft, keine Zahl ist keine', () => {
    const { container, rerender } = render(<Card title="Entwürfe" anzahl={0}>Inhalt</Card>);
    expect(container.querySelector('.karte-anzahl')).toHaveTextContent('0');
    rerender(<Card title="Entwürfe">Inhalt</Card>);
    expect(container.querySelector('.karte-anzahl')).toBeNull();
  });

  // Gegenprobe zu E103: davor lief hinter dem Namen eine Linie bis zum Rand.
  it('die Gruppe im Blatt trägt ihre Zahl und keine Linie; das Blatt liest seine Zahl weiter vor', () => {
    const { container } = render(<Card title="Artikel" anzahl={1200}><Abschnitt titel="Knapp" anzahl={1200} /></Card>);
    expect(container.querySelectorAll('.gruppe-zahl')).toHaveLength(1);
    expect(container.querySelector('.gruppe-zahl')).toHaveTextContent('1200');
    expect(container.querySelector('.abschnitt-linie')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Artikel (1200)' })).toBeInTheDocument();
  });
});

describe('Die Reiter eines Bereichs unter dem Seitentitel', () => {
  const reiter = [
    { to: '/invoices', label: 'Rechnungen' },
    { to: '/invoices/kontoauszug', label: 'Kontoauszug' },
  ];
  const leiste = <BereichsReiter name="Geld" reiter={reiter} aktiv={reiter[1]} />;

  it('sind Links mit eigener Adresse, der gewählte ist die aktuelle Seite', () => {
    render(<MemoryRouter>{leiste}</MemoryRouter>);
    const nav = within(screen.getByRole('navigation', { name: 'Geld' }));
    expect(nav.getByRole('link', { name: 'Rechnungen' })).toHaveAttribute('href', '/invoices');
    expect(nav.getByRole('link', { name: 'Rechnungen' })).not.toHaveAttribute('aria-current');
    expect(nav.getByRole('link', { name: 'Kontoauszug' })).toHaveAttribute('aria-current', 'page');
  });

  it('stehen im Seitenkopf, wenn die Hülle sie reicht — sonst nicht', () => {
    const { rerender } = render(
      <MemoryRouter><BereichsKopf.Provider value={{ name: 'Geld', reiter: leiste }}><PageHeader title="Kontoauszug" /></BereichsKopf.Provider></MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1 }).closest('.plankopf'))
      .toContainElement(screen.getByRole('navigation', { name: 'Geld' }));
    rerender(<MemoryRouter><PageHeader title="Kontoauszug" /></MemoryRouter>);
    expect(screen.queryByRole('navigation', { name: 'Geld' })).toBeNull();
  });
});
