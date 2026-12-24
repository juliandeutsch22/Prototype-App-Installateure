import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Handlungsbedarf from '@/features/dashboard/start/Handlungsbedarf';
import Kennzahlen, { type Kennzahl } from '@/features/dashboard/start/Kennzahlen';
import type { Abschnitt } from '@/features/dashboard/start/abschnitte';

/*
  „HEUTE“ IN DER DESIGNLINIE V11 (E101): zuoberst, was jemanden braucht, mit
  dem nächsten Schritt in der Zeile; was warten kann, einen Tipp entfernt;
  der Stand mit Messlatte nur, wo die Grenze bekannt ist.
*/
const zeile = (key: string, titel: string, schritt?: string) => ({ key, titel, schritt, to: `/${key}` });
const HEUTE: Abschnitt = { key: 't-heute', titel: 'Heute', anzahl: 1, zeilen: [zeile('urlaub', '2 Urlaubsanträge', 'Entscheiden')] };
const WOCHE: Abschnitt = {
  key: 't-woche', titel: 'Diese Woche', anzahl: 4,
  zeilen: [zeile('a', 'Budget'), zeile('b', 'Wartung', 'Einplanen'), zeile('c', 'Einkauf')],
  weiter: { aufklappen: [zeile('d', 'Schulung')] },
};
const zeige = (abschnitte: Abschnitt[]) => render(<MemoryRouter><Handlungsbedarf abschnitte={abschnitte} /></MemoryRouter>);

describe('Braucht dich heute (V11)', () => {
  it('der Schritt steht in der Zeile, und die Zeile bleibt ein einziges Ziel', () => {
    zeige([HEUTE]);
    const link = screen.getByRole('link', { name: /2 Urlaubsanträge/ });
    expect(within(link).getByText('Entscheiden')).toHaveClass('start-schritt');
    expect(link).toHaveAttribute('href', '/urlaub');
    // Kein Knopf im Verweis (zwei Ziele übereinander) und kein Pfeil neben dem Schritt.
    expect(within(link).queryByRole('button')).toBeNull();
    expect(link.querySelector('.zeile-pfeil')).toBeNull();
  });

  it('Gegenprobe: ohne eigenen Schritt bleibt der Pfeil', () => {
    zeige([{ ...HEUTE, zeilen: [zeile('x', 'Ohne Schritt')] }]);
    const link = screen.getByRole('link', { name: /Ohne Schritt/ });
    expect(link.querySelector('.zeile-pfeil')).not.toBeNull();
    expect(link.querySelector('.start-schritt')).toBeNull();
  });

  it('was warten kann, steht einen Tipp entfernt — dann gleich alles; der Titel zählt nur, was heute braucht', async () => {
    zeige([HEUTE, WOCHE]);
    expect(screen.getByRole('heading', { level: 2, name: 'Braucht dich heute (1)' })).toBeInTheDocument();
    expect(screen.queryByText('Budget')).toBeNull();
    const knopf = screen.getByRole('button', { name: '4 weitere, die warten können' });
    expect(knopf).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(knopf);
    expect(within(screen.getByRole('region', { name: 'Diese Woche' })).getAllByRole('link')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /und \d+ weitere/ })).toBeNull();
  });

  it('eines heißt „1 weiteres, das warten kann“', () => {
    zeige([HEUTE, { ...WOCHE, anzahl: 1, zeilen: [zeile('a', 'Budget')], weiter: undefined }]);
    expect(screen.getByRole('button', { name: '1 weiteres, das warten kann' })).toBeInTheDocument();
  });

  it('liegt nur für die Woche etwas an, steht es offen da, und der Titel verspricht kein „heute“', () => {
    zeige([WOCHE]);
    expect(screen.getByRole('heading', { level: 2, name: 'Braucht dich diese Woche (4)' })).toBeInTheDocument();
    // Sichtbar steht die Zahl im Achskreis wie auf jeder Seite, nicht noch einmal in Klammern.
    const kopf = screen.getByRole('heading', { level: 2 });
    expect(kopf.querySelector('.achskreis')).toHaveTextContent(/^4$/);
    expect(kopf.querySelector('.abschnitt-linie')).not.toBeNull();
    expect(screen.getByText('Budget')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /warten/ })).toBeNull();
    // Der Rest klappt wie bisher auf.
    expect(screen.getByRole('button', { name: 'und 1 weitere' })).toBeInTheDocument();
  });
});

describe('Der Stand (V11)', () => {
  const zahl = (x: Partial<Kennzahl>): Kennzahl => ({ key: 'k', label: 'Überfällig', wert: '€ 150,00', zusatz: '1 Rechnung', to: '/invoices', ...x } as Kennzahl);
  const stand = (k: Kennzahl) => render(<MemoryRouter><Kennzahlen werte={[k]} /></MemoryRouter>).container;

  it('misst den Anteil, wo die Grenze bekannt ist — der Verweis nennt weiter Wort und Betrag', () => {
    const c = stand(zahl({ latte: { ist: 150, soll: 650 } }));
    expect(c.querySelector('.messlatte')).not.toBeNull();
    expect(screen.getByRole('link', { name: /Überfällig.*150,00/ })).toHaveAttribute('href', '/invoices');
  });

  it('Gegenprobe: ohne Grenze keine Latte', () => {
    expect(stand(zahl({})).querySelector('.messlatte')).toBeNull();
  });
});

describe('Der Monat am Tablet (V11)', () => {
  it('jeder Tag misst mindestens 44 px: Namensspalte und 31 Tage haben Platz, die Hülle rollt', () => {
    const css = readFileSync('src/styles/lot-v11-heute.css', 'utf8');
    const flaeche = Number(css.match(/\.mo-flaeche \{ min-width: ([\d.]+)rem; \}/)?.[1]);
    const name = Number(readFileSync('src/styles/lot-monat.css', 'utf8').match(/grid-template-columns: ([\d.]+)rem repeat\(31/)?.[1]);
    expect((flaeche - name) * 16 / 31).toBeGreaterThanOrEqual(44);
    expect(css).toMatch(/@media \(min-width: 760px\) and \(max-width: 1199px\) \{\s*\.mo-huelle \{ overflow: auto;/);
  });
});
