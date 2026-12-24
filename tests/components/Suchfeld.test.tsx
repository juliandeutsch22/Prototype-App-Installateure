import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Suchfeld from '@/components/Suchfeld';
import { Listenleiste } from '@/components/LotBausteine';

/*
  EIN SUCHFELD FÜR JEDE SUCHE (Paket 9, V-5, V-B4, D4-B5).
  Gegenprobe: mit dem Rahmen als `div` (Stand davor) nimmt ein Tipp auf die
  Lupe das Feld nicht in den Fokus.
*/
describe('Suchfeld', () => {
  it('ein Tipp auf Lupe oder Rand trifft das Feld', async () => {
    const { container } = render(<Suchfeld id="s" wert="" onChange={() => {}} platzhalter="Kunde oder Nummer" name="Kunden suchen" />);
    await userEvent.click(container.querySelector('svg')!);
    expect(screen.getByRole('searchbox', { name: 'Kunden suchen' })).toHaveFocus();
  });

  it('meldet, was getippt wird; der Platzhalter sagt, wonach', async () => {
    const onChange = vi.fn();
    render(<Suchfeld id="s" wert="" onChange={onChange} platzhalter="Kunde oder Nummer" />);
    const feld = screen.getByRole('searchbox', { name: 'Suche' });
    expect(feld).toHaveAttribute('placeholder', 'Kunde oder Nummer');
    await userEvent.type(feld, 'H');
    expect(onChange).toHaveBeenCalledWith('H');
  });

  it('bleibt gleich: die Listenleiste gibt Name, Kennung und Wert weiter', () => {
    const { container } = render(<Listenleiste suche={{ id: 'k-suche', wert: 'Huber', onChange: () => {}, platzhalter: 'x', name: 'Kunden durchsuchen' }} />);
    const feld = screen.getByRole('searchbox', { name: 'Kunden durchsuchen' });
    expect(feld).toHaveAttribute('id', 'k-suche');
    expect(feld).toHaveValue('Huber');
    expect(container.querySelector('.listenleiste-werkzeug > label.listenleiste-suche')).toContainElement(feld);
  });
});
