import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import Fensteraktionen from '@/components/Fensteraktionen';

/**
 * DER FUSS EINES FENSTERS (D1-B3, D4-B8, Durchsicht 23.11.2026): eine Form für
 * alle. Die Lage im Browser misst `tests/links/fensterFuss.spec.ts` an der
 * Musterseite; hier stehen Reihenfolge und Merkmale.
 */
const haupt = <button type="submit" className="lot-knopf">Termin anlegen</button>;
const zweit = <button type="button" className="lot-knopf">Abbrechen</button>;

describe('Fensteraktionen als Fuß (`fest`)', () => {
  it('⋯ ganz links, dann der Nebenweg, die Hauptaktion zuletzt', () => {
    const { container } = render(<Fensteraktionen fest about="Termin" haupt={haupt} zweit={zweit} weitere={[{ label: 'Löschen', onSelect: vi.fn(), danger: true }]} />);
    const reihe = container.querySelector('.fensteraktionen')!;
    expect(reihe).toHaveClass('fensterfuss');
    expect([...reihe.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Weitere Aktionen für Termin', 'Abbrechen', 'Termin anlegen']);
    expect(reihe).not.toHaveClass('fensterfuss-allein');
  });

  it('volle Breite am Handy nur, wenn der eine Abschluss allein steht', () => {
    const { container, rerender } = render(<Fensteraktionen fest about="Antrag" haupt={haupt} />);
    expect(container.querySelector('.fensteraktionen')).toHaveClass('fensterfuss-allein');
    rerender(<Fensteraktionen fest about="Antrag" haupt={haupt} zweit={zweit} />);
    expect(container.querySelector('.fensteraktionen')).not.toHaveClass('fensterfuss-allein');
    rerender(<Fensteraktionen fest about="Antrag" haupt={haupt} weitere={[{ label: 'PDF', onSelect: vi.fn() }]} />);
    expect(container.querySelector('.fensteraktionen')).not.toHaveClass('fensterfuss-allein');
  });

  it('bleibt gleich: ohne `fest` steht die Reihe an ihrer Stelle, ohne Aktionen gibt es sie nicht (Lese-Fassung der Rechnung)', () => {
    const { container, rerender } = render(<Fensteraktionen about="Rechnung" haupt={haupt} />);
    expect(container.querySelector('.fensteraktionen')!.className).toBe('fuss-aktionen fensteraktionen');
    rerender(<Fensteraktionen fest about="Rechnung" />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
