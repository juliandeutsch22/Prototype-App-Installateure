import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DAUER } from '@/lib/bewegung';
import { useState } from 'react';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import { offeneSperren } from '@/components/hintergrundSperre';

const vorher = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals();
  if (vorher) Object.defineProperty(Element.prototype, 'animate', vorher);
  else Reflect.deleteProperty(Element.prototype, 'animate');
});
function bewegung(reduce = false) {
  vi.useFakeTimers();
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: vi.fn() });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduced-motion') && reduce, addEventListener() {}, removeEventListener() {} }));
}
it('erneutes Öffnen während des Schließens bricht den Abbau ab; Fokus/Sperre bleiben bis zum echten Ende', () => {
  bewegung();
  const { rerender } = render(<BottomSheet open onClose={vi.fn()} label="Unterbrechbar">Inhalt</BottomSheet>);
  expect(offeneSperren()).toBe(1);
  rerender(<BottomSheet open={false} onClose={vi.fn()} label="Unterbrechbar">Inhalt</BottomSheet>);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(70));
  rerender(<BottomSheet open onClose={vi.fn()} label="Unterbrechbar">Inhalt</BottomSheet>);
  act(() => vi.advanceTimersByTime(200));
  expect(screen.getByRole('dialog')).toBeInTheDocument(); expect(offeneSperren()).toBe(1);
  rerender(<BottomSheet open={false} onClose={vi.fn()} label="Unterbrechbar">Inhalt</BottomSheet>);
  act(() => vi.advanceTimersByTime(DAUER.weg + 1));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(offeneSperren()).toBe(0);
});
it('Reduce schließt unmittelbar und räumt die Hintergrundsperre auf', () => {
  bewegung(true);
  const { rerender } = render(<BottomSheet open onClose={vi.fn()} label="Ohne Bewegung">Inhalt</BottomSheet>);
  rerender(<BottomSheet open={false} onClose={vi.fn()} label="Ohne Bewegung">Inhalt</BottomSheet>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(offeneSperren()).toBe(0);
});

/*
  WAS IM FENSTER STAND, BLEIBT, BIS ES WEG IST (25.12.2026). Fast jedes Fenster
  hängt an seinem Gegenstand (`open={!!artikel}`, Inhalt `{artikel && …}`).
  Gegenprobe: ohne `useBeimSchliessen` ist der Inhalt im ersten Bild des
  Schließens weg und der Titel wieder das allgemeine Wort.
*/
function Artikel({ name }: { name: string | null }) {
  return (
    <BottomSheet open={!!name} onClose={vi.fn()} label={name ?? 'Artikel'} titel={name ?? 'Artikel'} unterzeile={name && `Art.-Nr. ${name}`}>
      {name && <Verlauf name={name} />}
    </BottomSheet>
  );
}
function Verlauf({ name }: { name: string }) {
  const [von] = useState(name);
  return <p>Bewegungen von {von}</p>;
}
it('beim Schließen steht der Inhalt samt Titel, bis das Fenster draußen ist', () => {
  bewegung();
  const { rerender } = render(<Artikel name="Pumpe" />);
  expect(screen.getByText('Art.-Nr. Pumpe')).toBeInTheDocument();
  rerender(<Artikel name={null} />);
  expect(screen.getByRole('dialog', { name: 'Pumpe' })).toHaveTextContent('Bewegungen von Pumpe');
  expect(screen.getByRole('heading', { name: 'Pumpe' })).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(DAUER.weg + 1));
  expect(screen.queryByText('Bewegungen von Pumpe')).toBeNull();
});
it('der nächste Artikel beginnt neu, auch wenn das vorige Fenster noch hinausfährt', () => {
  bewegung();
  const { rerender } = render(<Artikel name="Pumpe" />);
  rerender(<Artikel name={null} />);
  act(() => vi.advanceTimersByTime(70));
  rerender(<Artikel name="Ventil" />);
  // Ohne eigenen Schlüssel behielte der Verlauf seinen Stand und zeigte die Pumpe unter dem Ventil.
  expect(screen.getByRole('dialog', { name: 'Ventil' })).toHaveTextContent('Bewegungen von Ventil');
});
it('die Rückfrage behält Titel und Text, bis sie draußen ist', () => {
  bewegung();
  const frage = (name: string | null) => (
    <ConfirmDialog open={!!name} title={name ? `${name} löschen?` : 'Löschen?'} message={name ? `${name} ist danach weg.` : ''} confirmLabel="Löschen" onConfirm={vi.fn()} onCancel={vi.fn()} />
  );
  const { rerender } = render(frage('Pumpe'));
  rerender(frage(null));
  expect(screen.getByRole('dialog', { name: 'Pumpe löschen?' })).toHaveTextContent('Pumpe ist danach weg.');
  act(() => vi.advanceTimersByTime(DAUER.weg + 1));
  expect(screen.queryByRole('dialog')).toBeNull();
});
