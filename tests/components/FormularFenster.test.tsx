import { useState } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FormularFenster from '@/components/FormularFenster';
import { useFormularEntwurf } from '@/lib/formularEntwurf';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';

/**
 * UNGESPEICHERTES IN FENSTERN (D2-B3, E-F11, Durchsicht 23.11.2026): „Neu“
 * behält den Entwurf und sagt es, „Bearbeiten“ fragt, ein leeres Fenster
 * schließt ohne beides.
 */
const LEER = { name: '', ort: '' };

function Neu({ leer = LEER, speichert = false, name = 'probe' }: { leer?: typeof LEER; speichert?: boolean; name?: string }) {
  const [offen, setOffen] = useState(false);
  const e = useFormularEntwurf(name, leer);
  return <>
    <button onClick={() => setOffen(true)}>Neuer Kunde</button>
    <FormularFenster open={offen} titel="Neuer Kunde" art="neu" geaendert={e.geaendert} speichert={speichert}
      onSchliessen={() => setOffen(false)} onVerwerfen={e.verwerfen}>
      {(abbrechen) => <>
        <input aria-label="Name" value={e.wert.name} onChange={(x) => e.setzen({ ...e.wert, name: x.target.value })} />
        <button onClick={abbrechen}>Abbrechen</button>
        <button onClick={() => { e.verwerfen(); setOffen(false); }}>Anlegen</button>
      </>}
    </FormularFenster>
  </>;
}
const oeffnen = () => userEvent.click(screen.getByRole('button', { name: 'Neuer Kunde' }));
const hinweis = () => screen.queryByText(/Entwurf von vorhin/);

afterEach(() => act(() => { zwischenspeicherFuer('jemand', 'anders'); zwischenspeicherFuer(null, null); }));

describe('„Neu“-Fenster', () => {
  it.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['✕', () => userEvent.click(screen.getByRole('button', { name: 'Schließen' }))],
    ['Tipp daneben', () => userEvent.click(document.querySelector('.schleier')!)],
  ])('%s: schließt ohne Frage, der Entwurf steht beim nächsten Öffnen da und wird genannt', async (_n, schliessen) => {
    render(<Neu />);
    await oeffnen();
    await userEvent.type(screen.getByLabelText('Name'), 'Huber');
    // Was man gerade tippt, ist kein „Entwurf von vorhin“.
    expect(hinweis()).toBeNull();
    await schliessen();
    expect(screen.queryByRole('dialog')).toBeNull();
    await oeffnen();
    expect(screen.getByLabelText('Name')).toHaveValue('Huber');
    expect(hinweis()).toBeInTheDocument();
  });

  it('„verwerfen“ leert das Fenster, es bleibt offen, und der Fokus steht im Fenster', async () => {
    render(<Neu />);
    await oeffnen();
    await userEvent.type(screen.getByLabelText('Name'), 'Huber');
    await userEvent.keyboard('{Escape}');
    await oeffnen();
    await userEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(hinweis()).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Neuer Kunde' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await oeffnen();
    expect(hinweis()).toBeNull();
  });

  it('ein leeres Fenster schließt ohne Frage und öffnet ohne Hinweis — auch wenn alles wieder gelöscht wurde', async () => {
    render(<Neu />);
    await oeffnen();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await oeffnen();
    expect(hinweis()).toBeNull();
    await userEvent.type(screen.getByLabelText('Name'), 'H{Backspace}');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await oeffnen();
    expect(hinweis()).toBeNull();
  });

  it('„Abbrechen“ und erfolgreiches Anlegen lassen keinen Entwurf zurück', async () => {
    render(<Neu />);
    for (const knopf of ['Abbrechen', 'Anlegen']) {
      await oeffnen();
      await userEvent.type(screen.getByLabelText('Name'), 'Huber');
      await userEvent.click(screen.getByRole('button', { name: knopf }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await oeffnen();
      expect(screen.getByLabelText('Name')).toHaveValue('');
      expect(hinweis()).toBeNull();
      await userEvent.keyboard('{Escape}');
    }
  });

  it('eine Vorbelegung ist kein Entwurf; „verwerfen“ führt auf sie zurück', async () => {
    const vor = { name: 'Familie Berger', ort: '' };
    const { rerender } = render(<Neu leer={vor} />);
    await oeffnen();
    expect(screen.getByLabelText('Name')).toHaveValue('Familie Berger');
    await userEvent.keyboard('{Escape}');
    await oeffnen();
    expect(hinweis()).toBeNull();
    await userEvent.type(screen.getByLabelText('Name'), ' junior');
    await userEvent.keyboard('{Escape}');
    // Mit einer anderen Vorbelegung geöffnet: der Entwurf geht vor und wird genannt.
    rerender(<Neu leer={{ name: 'Gemeinde', ort: '' }} />);
    await oeffnen();
    expect(screen.getByLabelText('Name')).toHaveValue('Familie Berger junior');
    await userEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Gemeinde');
  });

  it('der Entwurf überlebt den Seitenwechsel, aber nicht den Wechsel der Person — und liegt nicht auf dem Gerät', async () => {
    const setzen = vi.spyOn(Storage.prototype, 'setItem');
    zwischenspeicherFuer('u1', 'perl');
    const { unmount } = render(<Neu />);
    await oeffnen();
    await userEvent.type(screen.getByLabelText('Name'), 'Huber');
    unmount();
    const zweite = render(<Neu />);
    await oeffnen();
    expect(screen.getByLabelText('Name')).toHaveValue('Huber');
    expect(hinweis()).toBeInTheDocument();
    zweite.unmount();
    zwischenspeicherFuer('u2', 'perl');
    render(<Neu />);
    await oeffnen();
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(setzen).not.toHaveBeenCalled();
    setzen.mockRestore();
  });

  it('während des Speicherns schließt nichts', async () => {
    render(<Neu speichert />);
    await oeffnen();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByRole('dialog', { name: 'Neuer Kunde' })).toBeInTheDocument();
  });
});

describe('Bearbeiten-Fenster', () => {
  function Bearbeiten() {
    const [offen, setOffen] = useState(true);
    const [wert, setWert] = useState('Bestand');
    return <FormularFenster open={offen} titel="Kunde bearbeiten" art="bearbeiten" geaendert={wert !== 'Bestand'}
      onSchliessen={() => setOffen(false)} onVerwerfen={() => setWert('Bestand')}>
      {(abbrechen) => <>
        <input aria-label="Name" value={wert} onChange={(x) => setWert(x.target.value)} />
        <button onClick={abbrechen}>Zurück</button>
      </>}
    </FormularFenster>;
  }
  const frage = () => screen.queryByRole('dialog', { name: 'Ungespeicherte Änderungen verwerfen?' });

  it.each([['Escape', () => userEvent.keyboard('{Escape}')], ['Knopf im Fuß', () => userEvent.click(screen.getByRole('button', { name: 'Zurück' }))]])('%s fragt nur, wenn etwas geändert ist', async (_n, schliessen) => {
    render(<Bearbeiten />);
    await userEvent.type(screen.getByLabelText('Name'), '!');
    await schliessen();
    expect(frage()).toBeInTheDocument();
    await userEvent.click(within(frage()!).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Bestand!');
    await userEvent.type(screen.getByLabelText('Name'), '{Backspace}');
    await schliessen();
    expect(frage()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
