import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InputField } from '@/components/Field';

/**
 * EIN FESTER VORSATZ IM RAHMEN DES FELDS (V-11, D1-A4): „WN-“ vor dem
 * Kennzeichen war in der Zeiterfassung von Hand gebaut, samt eigenem Etikett.
 * Gegenprobe: ohne die Eigenschaft `vorsatz` steht „WN-“ nirgends (rot).
 */
describe('InputField mit Vorsatz', () => {
  it('zeigt ihn vor der Eingabe — im Namen des Felds kommt er nicht vor', () => {
    render(<InputField id="k" label="Fahrzeug (Kennzeichen)" vorsatz="WN-" value="12345A" onChange={() => undefined} />);
    expect(screen.getByRole('textbox', { name: 'Fahrzeug (Kennzeichen)' })).toHaveValue('12345A');
    expect(screen.getByText('WN-')).toHaveAttribute('aria-hidden', 'true');
  });

  it('bleibt gleich: ohne Vorsatz ein Feld ohne Rahmen darum', () => {
    render(<InputField id="k" label="Ort" value="" onChange={() => undefined} />);
    expect(screen.getByLabelText('Ort').parentElement).toHaveClass('flex-col');
    expect(screen.getByLabelText('Ort')).not.toHaveClass('rounded-l-none');
  });
});
