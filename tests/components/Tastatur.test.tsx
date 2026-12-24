/**
 * WELCHE TASTATUR AUFGEHT (Durchsicht 23.11.2026, D1-A22) — geprüft wird, was
 * im Feld ankommt; die Regel steht in `src/lib/tastatur.ts`. Ob das iPhone
 * danach wirklich so zeichnet, sieht nur ein Gerät.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InputField } from '@/components/Field';
import KundenartUidFelder from '@/components/KundenartUidFelder';
import PersonPicker from '@/components/PersonPicker';

describe('InputField: `tastatur`', () => {
  it('Kennzeichen: Großbuchstaben, keine Berichtigung', () => {
    render(<InputField id="k" label="Kennzeichen" tastatur="kennung" />);
    const feld = screen.getByLabelText('Kennzeichen');
    expect(feld).toHaveAttribute('autocapitalize', 'characters');
    expect(feld).toHaveAttribute('autocorrect', 'off');
    expect(feld).toHaveAttribute('spellcheck', 'false');
  });

  it('Suche: die Taste heißt „Suchen“, „b-2026“ bleibt, wie es getippt wurde', () => {
    render(<InputField id="s" label="Suche" type="search" tastatur="suche" />);
    const feld = screen.getByRole('searchbox', { name: 'Suche' });
    expect(feld).toHaveAttribute('enterkeyhint', 'search');
    expect(feld).toHaveAttribute('autocapitalize', 'none');
    expect(feld).toHaveAttribute('autocomplete', 'off');
  });

  it('eine eigene Angabe am Feld geht vor, und `tastatur` landet nicht im HTML', () => {
    render(<InputField id="p" label="Pause (Min.)" type="number" min={0} tastatur="ganz" enterKeyHint="done" autoComplete="on" />);
    const feld = screen.getByLabelText('Pause (Min.)');
    expect(feld).toHaveAttribute('inputmode', 'numeric');
    expect(feld).toHaveAttribute('type', 'number');
    expect(feld).toHaveAttribute('min', '0');
    expect(feld).toHaveAttribute('enterkeyhint', 'done');
    expect(feld).toHaveAttribute('autocomplete', 'on');
    expect(feld).not.toHaveAttribute('tastatur');
  });

  it('bleibt gleich: ohne `tastatur` trägt das Feld keine dieser Angaben', () => {
    render(<InputField id="n" label="Notiz" />);
    const feld = screen.getByLabelText('Notiz');
    for (const a of ['inputmode', 'enterkeyhint', 'autocapitalize', 'autocorrect', 'spellcheck', 'autocomplete']) expect(feld).not.toHaveAttribute(a);
  });
});

describe('Gemeinsame Bausteine', () => {
  it('die UID-Nummer wird nicht berichtigt', () => {
    render(<KundenartUidFelder idPrefix="t" kundenart="unternehmen" vatId="" onChange={() => {}} />);
    expect(screen.getByLabelText('UID-Nummer')).toHaveAttribute('autocapitalize', 'characters');
  });

  it('die Personensuche sucht', () => {
    const leute = Array.from({ length: 30 }, (_, i) => ({ uid: `u${i}`, name: `Person ${i}` }));
    render(<PersonPicker legend="Wer" idPrefix="t" people={leute} selected={[]} onChange={() => {}} />);
    expect(screen.getByRole('searchbox')).toHaveAttribute('enterkeyhint', 'search');
  });
});
