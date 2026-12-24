import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import Aktionsleiste from '@/components/Aktionsleiste';
import { ImFenster } from '@/components/imFenster';

/**
 * Runde 3, G22: Beim Öffnen der Zeiterfassung am Handy lag der klebende
 * Knopf „Zeit buchen“ über dem Datumsfeld. Mit `erstNachDemRollen` steht die
 * Leiste beim Öffnen unter dem Formular und klebt erst, wenn gerollt wurde
 * und das Formular über der Bildschirmmitte beginnt. Im echten Browser bei
 * 390 px geprüft in `tests/durchklick/aktionsleisteTelefon.spec.ts`.
 */

function zeichne(erstNachDemRollen: boolean) {
  render(
    <form aria-label="Formular">
      <input aria-label="Datum" />
      <Aktionsleiste erstNachDemRollen={erstNachDemRollen} rechts={<button type="submit">Zeit buchen</button>} />
    </form>,
  );
  const formular = screen.getByRole('form', { name: 'Formular' });
  const leiste = screen.getByRole('button', { name: 'Zeit buchen' }).closest('.aktionsleiste')!;
  return { formular, leiste };
}

function obenBei(el: Element, oben: number) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    top: oben, bottom: oben + 900, left: 0, right: 390, width: 390, height: 900, x: 0, y: oben, toJSON: () => ({}),
  });
}

async function rollen() {
  await act(async () => {
    window.dispatchEvent(new Event('scroll'));
    await new Promise((r) => window.requestAnimationFrame(() => r(null)));
  });
}

afterEach(() => vi.restoreAllMocks());

describe('Aktionsleiste der Zeiterfassung am Telefon (G22)', () => {
  it('klebt beim Öffnen nicht — auch wenn das Formular oben beginnt', () => {
    const { leiste } = zeichne(true);
    expect(leiste).toHaveClass('aktionsleiste-frei');
  });

  it('nach dem Rollen klebt sie, sobald das Formular über der Mitte beginnt', async () => {
    const { formular, leiste } = zeichne(true);
    obenBei(formular, window.innerHeight * 0.7);
    await rollen();
    expect(leiste).toHaveClass('aktionsleiste-frei');
    obenBei(formular, 40);
    await rollen();
    expect(leiste).not.toHaveClass('aktionsleiste-frei');
    expect(leiste).toHaveClass('aktionsleiste');
  });

  it('Gegenprobe: ohne den Schalter klebt sie wie bisher — auch beim Öffnen', () => {
    const { leiste } = zeichne(false);
    expect(leiste).toHaveClass('aktionsleiste');
    expect(leiste).not.toHaveClass('aktionsleiste-frei');
  });
});

/*
  IM BLATT KLEBT SIE SOFORT (D1-C1, D1-B15, Durchsicht 23.11.2026). Dort rollt
  der Inhalt des Blatts, nicht die Seite — die Leiste wartete auf ein Rollen,
  das sie nie sah, und „Zeit buchen“ lag unter dem Rand. Gegenprobe: ohne den
  Blick auf `ImFenster` rot. Auf der Seite bleibt G22 (oben).
*/
describe('Aktionsleiste im Blatt (D1-C1)', () => {
  it('ist auch mit `erstNachDemRollen` von Anfang an fest', async () => {
    render(
      <ImFenster>
        <form aria-label="Formular">
          <Aktionsleiste erstNachDemRollen rechts={<button type="submit">Zeit buchen</button>} />
        </form>
      </ImFenster>,
    );
    const leiste = screen.getByRole('button', { name: 'Zeit buchen' }).closest('.aktionsleiste')!;
    expect(leiste).not.toHaveClass('aktionsleiste-frei');
    // Auch das Rollen der Seite dahinter löst sie nicht.
    obenBei(screen.getByRole('form', { name: 'Formular' }), window.innerHeight * 0.9);
    await rollen();
    expect(leiste).not.toHaveClass('aktionsleiste-frei');
  });
});

/*
  B4 (Plan 15.11.2026): nach bestätigtem Speichern zieht sich die klebende
  Leiste zurück — die Leiste trägt dafür `data-ruht` (Wirkung und Lesezeit:
  `lot-bewegung.css`, im Browser `bewegungen.spec.ts`). Ohne die Angabe bleibt
  sie, wie sie war.
*/
describe('Aktionsleiste ruht nach dem Speichern (B4)', () => {
  it('trägt die Markierung nur mit `ruht`', () => {
    const { container, rerender } = render(<Aktionsleiste rechts={<button type="submit">Speichern</button>} />);
    expect(container.querySelector('.aktionsleiste')).not.toHaveAttribute('data-ruht');
    rerender(<Aktionsleiste ruht rechts={<button type="submit">Gespeichert</button>} />);
    expect(container.querySelector('.aktionsleiste')).toHaveAttribute('data-ruht', '');
    rerender(<Aktionsleiste rechts={<button type="submit">Speichern</button>} />);
    expect(container.querySelector('.aktionsleiste')).not.toHaveAttribute('data-ruht');
  });
});
