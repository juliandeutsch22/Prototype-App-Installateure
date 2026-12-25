import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ROLES, type Role } from '@/types';
import { RequireModul, RequireRole } from '@/app/guards';
import { NAV } from '@/app/navigation';
import UnbekannteSeite from '@/app/UnbekannteSeite';
import { quelldateien } from '../unit/quelltext';

/**
 * AUS KEINER TAFEL OHNE WEG (Durchsicht 23.11.2026, D4-A3 und D4-C13).
 * „Kein Zugriff“ und „… ist ausgeschaltet“ endeten ohne Knopf, eine falsche
 * Adresse landete still auf der Startseite.
 */
let rolle: Role = 'Mitarbeiter';
const auth = {
  get user() {
    return { uid: 'u1', companyId: 'perl', name: 'Jemand', role: rolle };
  },
  company: { id: 'perl', name: 'Perl', modules: { material: false } },
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/app/Suchfenster', () => ({ default: ({ offen }: { offen: boolean }) => (offen ? <div role="dialog" aria-label="Suchen" /> : null) }));

beforeEach(() => {
  rolle = 'Mitarbeiter';
});

describe('Der Weg aus der Sackgasse', () => {
  it('„Kein Zugriff“ nennt die Rolle und führt auf die Startseite', () => {
    render(<MemoryRouter><RequireRole roles={['Administrator']}><p>Inhalt</p></RequireRole></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1, name: 'Kein Zugriff' })).toBeInTheDocument();
    expect(screen.getByText(/Deine Rolle \(Mitarbeiter\) hat keinen Zugriff/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zur Startseite' })).toHaveAttribute('href', '/');
    expect(screen.queryByText('Inhalt')).toBeNull();
  });

  it.each<Role>(['Administrator', 'Mitarbeiter'])('ein ausgeschaltetes Modul ebenso (%s)', (r) => {
    rolle = r;
    render(<MemoryRouter><RequireModul id="material"><p>Inhalt</p></RequireModul></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Zur Startseite' })).toHaveAttribute('href', '/');
  });

  it('bleibt gleich: wer darf, sieht den Inhalt ohne Tafel', () => {
    rolle = 'Administrator';
    render(<MemoryRouter><RequireRole roles={['Administrator']}><p>Inhalt</p></RequireRole></MemoryRouter>);
    expect(screen.getByText('Inhalt')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Zur Startseite' })).toBeNull();
  });

  it('die Startseite steht jeder Rolle offen — sonst führte der Weg im Kreis', () => {
    expect([...NAV.find((n) => n.path === '/')!.roles].sort()).toEqual([...ROLES].sort());
  });
});

describe('Eine unbekannte Adresse', () => {
  it('sagt, was los ist, nennt die Adresse und bietet Startseite und Suche', async () => {
    render(<MemoryRouter initialEntries={['/alter-link/7']}><UnbekannteSeite /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1, name: 'Diese Seite gibt es nicht (mehr)' })).toBeInTheDocument();
    expect(screen.getByText('/alter-link/7')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zur Startseite' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    expect(screen.getByRole('dialog', { name: 'Suchen' })).toBeInTheDocument();
  });

  it('die Sammelroute zeigt sie; die alten Adressen leiten weiter wie bisher', () => {
    const app = quelldateien().find((d) => d.pfad === 'src/app/App.tsx')!.text;
    expect(app).toContain('<Route path="*" element={<UnbekannteSeite />} />');
    // Alte Adressen, die in Mails, Lesezeichen und auf Startbildschirmen stehen.
    for (const alt of ['/order', '/stock', '/notifications', '/plattform', '/index.html']) {
      const zeile = app.split('\n').find((z) => z.includes(`<Route path="${alt}"`));
      expect(zeile, alt).toMatch(/<Navigate to="\//);
    }
  });
});

describe('Eine Form für alle vier Tafeln', () => {
  it('Titel in der Blattgröße, Knöpfe in einer Reihe', () => {
    render(<MemoryRouter><UnbekannteSeite /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('titel-karte');
    const reihe = screen.getByRole('link', { name: 'Zur Startseite' }).parentElement!;
    expect(reihe).toHaveClass('auskunft-wege');
    expect(within(reihe).getByRole('button', { name: 'Suchen' })).toBeInTheDocument();
  });

  it('guards, Fehlertafel und unbekannte Seite benutzen denselben Baustein', () => {
    const mit = quelldateien().filter((d) => /<Auskunft\b/.test(d.text)).map((d) => d.pfad).sort();
    expect(mit).toEqual(['src/app/ErrorBoundary.tsx', 'src/app/UnbekannteSeite.tsx', 'src/app/guards.tsx']);
  });
});
