import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { rasterTasten } from '@/features/assignments/rasterTasten';

/** Die Pfeiltasten im Wochenraster (D4-C2) — an einem kleinen Raster mit Gruppenkopf und einer Zelle ohne Knopf. */
function Raster() {
  const zelle = (name: string) => <td><button type="button" className="zelle-planen">{name}</button></td>;
  return (
    <table onKeyDown={rasterTasten}>
      <tbody>
        <tr><th>Max</th>{zelle('Max Mo')}{zelle('Max Di')}<td>gesperrt</td>{zelle('Max Do')}</tr>
        <tr><td colSpan={5}><button type="button">Helfer</button></td></tr>
        <tr>
          <th>Erna</th>{zelle('Erna Mo')}
          <td>
            <button type="button" className="zelle-planen">Erna Di</button>
            <button type="button">Einsatz</button>
            <div role="toolbar" aria-label="Leiste"><button type="button">Bearbeiten</button><button type="button" tabIndex={-1}>Entfernen</button></div>
          </td>
          {zelle('Erna Mi')}{zelle('Erna Do')}
        </tr>
      </tbody>
    </table>
  );
}
const knopf = (name: string) => screen.getByRole('button', { name });

describe('Pfeiltasten im Wochenraster', () => {
  it('← → ein Tag weiter, eine Zelle ohne Knopf wird übersprungen, am Rand bleibt man stehen', async () => {
    render(<Raster />);
    knopf('Max Mo').focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(knopf('Max Di')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(knopf('Max Do')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(knopf('Max Do')).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(knopf('Max Mo')).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(knopf('Max Do')).toHaveFocus();
  });

  it('↑ ↓ eine Zeile, über den Gruppenkopf hinweg — auch vom Einsatz in der Zelle aus', async () => {
    render(<Raster />);
    knopf('Max Di').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(knopf('Erna Di')).toHaveFocus();
    knopf('Einsatz').focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(knopf('Max Di')).toHaveFocus();
  });

  it('in der Leiste gehen ← → von Knopf zu Knopf, im Kreis', async () => {
    render(<Raster />);
    knopf('Bearbeiten').focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(knopf('Entfernen')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(knopf('Bearbeiten')).toHaveFocus();
  });

  it('bleibt gleich: mit Alt, Strg oder Umschalt und bei anderen Tasten geschieht nichts', () => {
    render(<Raster />);
    knopf('Max Mo').focus();
    for (const e of [{ key: 'ArrowRight', altKey: true }, { key: 'ArrowRight', ctrlKey: true }, { key: 'ArrowRight', shiftKey: true }, { key: 'a' }]) {
      // `fireEvent` gibt `false`, wenn jemand die Taste abgefangen hat.
      expect(fireEvent.keyDown(knopf('Max Mo'), e)).toBe(true);
      expect(knopf('Max Mo')).toHaveFocus();
    }
  });
});
