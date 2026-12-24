import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import HeuteEigene from '@/features/dashboard/start/HeuteEigene';
import type { EinsatzZeile } from '@/features/dashboard/start/laden';

/*
  DER EINSATZ MIT EINER HAUPTAKTION, DIE WEITEREN ALS ZEILEN (V11, zweite
  Runde). Gegenprobe: vorher stand jeder Einsatz voll ausgebaut da — „alles
  andere ist zu“ und „nur ein gefüllter Knopf“ waren rot.
*/
const einsatz = (id: string, teil: Partial<EinsatzZeile> = {}): EinsatzZeile => ({
  id, projectNumber: `B-${id}`, projectId: `p-${id}`, customerName: `Kunde ${id}`, date: '2026-11-18', asHelper: false,
  comment: `Aufgabe ${id}`, address: `Gasse ${id}, 2700 Wiener Neustadt`, contactPhone: '0664 1234567', contactName: 'Frau Huber',
  ...teil,
} as EinsatzZeile);
const TAG = [
  einsatz('1', { zeit: '07:00–10:00', bis: '10:00' }),
  einsatz('2', { zeit: '10:00–13:00', bis: '13:00' }),
  einsatz('3', { zeit: '14:00–16:00', bis: '16:00', asHelper: true }),
];
const zeige = (jetzt: string, teil: Partial<Parameters<typeof HeuteEigene>[0]> = {}) => render(
  <MemoryRouter>
    <HeuteEigene
      einsaetze={TAG} letzteBuchung={{ startTime: '07:00', endTime: '15:30', breakDuration: 30 } as never} materialAn scheinVerweis planVerweis
      wege={{ material: true, nachricht: false } as never} jetzt={new Date(`2026-11-18T${jetzt}:00`)} {...teil}
    />
  </MemoryRouter>,
);
const scheine = () => screen.getAllByRole('link', { name: 'Schein schreiben' });
const gefuellt = (el: HTMLElement) => /(^| )bg-brand( |$)/.test(el.className);

describe('der laufende Einsatz', () => {
  it('steht voll da, die übrigen als eine Zeile mit Uhrzeit und Ort — davor und danach getrennt', () => {
    zeige('11:00');
    expect(screen.getByText('Aufgabe 2')).toBeInTheDocument();
    expect(screen.queryByText('Aufgabe 1')).toBeNull();
    expect(screen.queryByText('Aufgabe 3')).toBeNull();
    const danach = within(screen.getByRole('region', { name: 'Danach' })).getByRole('button');
    expect(danach).toHaveTextContent('14:00');
    expect(danach).toHaveTextContent('Kunde 3');
    expect(danach).toHaveTextContent('Helfer, Gasse 3');
    expect(within(screen.getByRole('region', { name: 'Davor' })).getByRole('button')).toHaveTextContent('07:00');
  });

  it('ein Tipp öffnet den weiteren mit allen Wegen: Route, Anrufen, Schein, Zeit, Anfordern', async () => {
    zeige('08:00');
    const danach = screen.getByRole('region', { name: 'Danach' });
    const zeile = within(danach).getAllByRole('button')[1];
    expect(zeile).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(zeile);
    expect(zeile).toHaveAttribute('aria-expanded', 'true');
    expect(within(danach).getByText('Aufgabe 3')).toBeInTheDocument();
    expect(within(danach).getByRole('link', { name: /^Route Gasse 3.*Google Maps/ })).toHaveAttribute('href', expect.stringContaining('google'));
    expect(within(danach).getByRole('link', { name: /^Anrufen .*Frau Huber/ })).toHaveAttribute('href', expect.stringMatching(/^tel:/));
    expect(within(danach).getByRole('link', { name: 'Schein schreiben' })).toHaveAttribute('href', '/worksheet?projekt=B-3&datum=2026-11-18');
    expect(within(danach).getByRole('link', { name: 'Zeit erfassen' })).toHaveAttribute('href', '/time');
    expect(within(danach).getByRole('link', { name: 'Material anfordern' })).toHaveAttribute('href', '/material?projekt=B-3');
  });

  it('genau ein gefüllter Knopf, auch wenn ein zweiter Einsatz offen ist', async () => {
    zeige('08:00');
    await userEvent.click(within(screen.getByRole('region', { name: 'Danach' })).getAllByRole('button')[0]);
    expect(scheine()).toHaveLength(2);
    expect(scheine().filter(gefuellt)).toHaveLength(1);
    expect(gefuellt(scheine()[0])).toBe(true);
  });

  it('„Wie zuletzt buchen“ steht einmal, am laufenden Einsatz', () => {
    zeige('08:00');
    expect(screen.getAllByRole('link', { name: /Wie zuletzt buchen/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: /Wie zuletzt buchen 07:00–15:30.*30 min Pause/ })).toHaveAttribute('href', '/time');
  });

  it('die Leitung sieht ihre eigenen Einsätze nur als Zeilen, ohne gefüllten Knopf', async () => {
    zeige('08:00', { kompakt: true });
    expect(screen.queryByText('Aufgabe 1')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(3);
    await userEvent.click(screen.getAllByRole('button')[0]);
    expect(scheine().filter(gefuellt)).toHaveLength(0);
    expect(screen.getByRole('link', { name: /Wie zuletzt buchen/ })).toBeInTheDocument();
  });

  it('Route und Anrufen sind gleich breit und hoch genug für Handschuhe', () => {
    const css = readFileSync('src/styles/lot-v11-heute.css', 'utf8');
    expect(css).toMatch(/\.einsatz-ziel \{ flex: 1 1 0;[^}]*min-height: 3rem;/);
    expect(css).toMatch(/\.einsatz-klappzeile \{[^}]*min-height: 3\.5rem;/);
    expect(css).toMatch(/\.ruestliste-kopf \{[^}]*min-height: 3rem;/);
  });
});
