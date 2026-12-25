import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import AktenKopf from '@/components/AktenKopf';
import { SeitenHilfeProvider } from '@/components/SeitenHilfe';
import InfoHint from '@/components/InfoHint';

it('Aktenkontext 04 · trennt Rückweg, Identität und Hauptaktion und erhält den Bearbeitungseinstieg', async () => {
  let bearbeitet = false;
  render(<MemoryRouter><AktenKopf title="Hausverwaltung Nord" zurueck="/customers"
    zurueckText="Zur Kundenliste" hilfeZu="Kundenakte" meta="K-42 · aktiv" action={<button onClick={() => { bearbeitet = true; }}>Bearbeiten</button>} />
  </MemoryRouter>);
  expect(screen.getByRole('heading', { level: 1, name: 'Hausverwaltung Nord' })).toBeVisible();
  expect(screen.getByRole('link', { name: /Zur Kundenliste/ })).toHaveAttribute('href', '/customers');
  expect(screen.getByText('K-42 · aktiv')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
  expect(bearbeitet).toBe(true);
});

/* D2-B11. GEGENPROBE (gesehen): vorher „Hilfe: Hausverwaltung Nord“ — der Name steht schon im Titel. */
it('die Hilfe heißt nach der Akte, nicht nach dem Kunden', async () => {
  render(<MemoryRouter><SeitenHilfeProvider>
    <AktenKopf title="Hausverwaltung Nord" zurueck="/customers" zurueckText="Zur Kundenliste" hilfeZu="Kundenakte" />
    <InfoHint about="Belege">Rechnungen und Angebote.</InfoHint>
  </SeitenHilfeProvider></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: 'Hilfe zu dieser Seite' }));
  expect(await screen.findByRole('heading', { name: 'Hilfe: Kundenakte' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Hilfe: Hausverwaltung Nord' })).toBeNull();
});
