import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Card from '@/components/Card';
import Schalter from '@/components/Schalter';
import Speicherleiste from '@/components/Speicherleiste';

/**
 * D4-B1: auf einer Seite mit mehreren Blättern klebt nur die Leiste des
 * zuletzt geänderten Blatts. Gegenprobe: davor klebten alle, `aktionsleiste-frei`
 * kam an keiner Speicherleiste vor.
 */
function Blatt({ name }: { name: string }) {
  const [wert, setWert] = useState('');
  const [an, setAn] = useState(false);
  return (
    <Card title={name}>
      <input aria-label={name} value={wert} onChange={(e) => setWert(e.target.value)} />
      <Schalter id={`s-${name}`} label={`Schalter ${name}`} an={an} gespeichert={false} onChange={setAn} />
      <Speicherleiste geaendert={wert !== '' || an} speichernText={`${name} speichern`} onVerwerfen={() => { setWert(''); setAn(false); }} onSpeichern={() => undefined} />
    </Card>
  );
}
const klebt = (name: string) => !screen.getByRole('button', { name: `${name} speichern` }).closest('.aktionsleiste')!.classList.contains('aktionsleiste-frei');

describe('Mehrere geänderte Blätter', () => {
  it('nur die Leiste des zuletzt geänderten klebt — auch wenn man zurückkehrt', async () => {
    const nutzer = userEvent.setup();
    render(<><Blatt name="A" /><Blatt name="B" /></>);
    await nutzer.type(screen.getByLabelText('A'), 'x');
    expect(klebt('A')).toBe(true);
    await nutzer.type(screen.getByLabelText('B'), 'x');
    expect([klebt('A'), klebt('B')]).toEqual([false, true]);
    // Die zweite Änderung in A — getippt oder geschaltet — holt sie zurück.
    await nutzer.type(screen.getByLabelText('A'), 'y');
    expect([klebt('A'), klebt('B')]).toEqual([true, false]);
    await nutzer.click(screen.getByRole('switch', { name: 'Schalter B' }));
    expect([klebt('A'), klebt('B')]).toEqual([false, true]);
  });

  it('ist das letzte erledigt, klebt wieder die davor', async () => {
    const nutzer = userEvent.setup();
    render(<><Blatt name="A" /><Blatt name="B" /></>);
    await nutzer.type(screen.getByLabelText('A'), 'x');
    await nutzer.type(screen.getByLabelText('B'), 'x');
    await nutzer.click(screen.getAllByRole('button', { name: 'Verwerfen' })[1]);
    expect(screen.queryByRole('button', { name: 'B speichern' })).toBeNull();
    expect(klebt('A')).toBe(true);
  });

  it('bleibt gleich: ein einzelnes Blatt klebt wie bisher', async () => {
    render(<Blatt name="A" />);
    await userEvent.type(screen.getByLabelText('A'), 'x');
    expect(klebt('A')).toBe(true);
  });
});
