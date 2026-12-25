import { vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/*
  DIE KUNDENAUSWAHL IN DEN SEITENPRÜFUNGEN (Ladezeit, 19.10.2026).

  Die Seiten laden keine Kundenliste mehr; gewählt wird über die Suche
  (`KundenAuswahl`), angezeigt über Kennung oder Namen (`useKunde`,
  `useKundenFuer`). Statt in jeder Prüfung dieselbe Attrappe nachzubauen,
  stehen sie hier — gegen eine feste Liste, wie sie die Prüfung führt.
*/

interface KundeArt { id?: string; name: string; address?: string; active?: boolean }

/** Die Datenschicht der Kundenauswahl — für `vi.mock('@/lib/db/customers', …)`. */
export function kundenAttrappe<K extends KundeArt>(kunden: () => K[]) {
  return {
    searchCustomers: vi.fn(async (_c: string, begriff: string) => {
      const q = begriff.trim().toLowerCase();
      return kunden().filter((k) => [k.name, k.address].some((x) => x?.toLowerCase().includes(q)));
    }),
    listCustomersByIds: vi.fn(async (_c: string, ids: string[]) => kunden().filter((k) => k.id && ids.includes(k.id))),
    // Frühere Baustellen als Adressvorschlag einer Firma (D2-C5) — ohne Angabe keine.
    listProjectsForCustomer: vi.fn<(c: string, id: string) => Promise<{ address?: string }[]>>(async () => []),
    kundenNachNamen: vi.fn(async (_c: string, namen: readonly string[]) => {
      const gesucht = new Set(namen.map((n) => n.trim().toLowerCase()));
      return kunden().filter((k) => gesucht.has(k.name.trim().toLowerCase()));
    }),
  };
}

/**
 * Einen Kunden über die Suche wählen — wo die Prüfungen vorher im Auswahlfeld
 * `selectOptions` riefen. Der Name kommt in EINEM Ereignis: Zeichen für Zeichen
 * zeichnete jede Taste die ganze Seite neu und kostete unter Last die Frist der
 * Prüfung (L-13). Das Tippen selbst prüft `KundenAuswahl.test.tsx`.
 */
export async function kundeWaehlen(nutzer: UserEvent, name: string, label = 'Kunde', bereich?: HTMLElement) {
  const wo = bereich ? within(bereich) : screen;
  // Erst warten, bis die Auswahl dasteht — als Suchfeld oder mit gewähltem Kunden.
  await waitFor(() => {
    if (!wo.queryByRole('button', { name: 'Anderen Kunden wählen' }) && !wo.queryByRole('searchbox', { name: label })) {
      throw new Error(`Keine Kundenauswahl „${label}“`);
    }
  });
  // Steht schon ein Kunde da, erst „Anderen Kunden wählen“.
  const anderer = wo.queryByRole('button', { name: 'Anderen Kunden wählen' });
  if (anderer) await nutzer.click(anderer);
  const feld = wo.getByRole('searchbox', { name: label });
  /*
    Der Suchverzug (300 ms) wird nur für dieses eine Setzen übersprungen: jede
    Seitenprüfung mit Kundenwahl wartete ihn sonst in echter Zeit ab. Dass er
    draußen gilt, hält `KundenAuswahl.test.tsx` fest.
  */
  const echt = globalThis.setTimeout;
  const uhr = vi.spyOn(globalThis, 'setTimeout').mockImplementation(
    ((tun: () => void, ms?: number, ...rest: unknown[]) => echt(tun, ms === 300 ? 0 : ms, ...(rest as []))) as typeof setTimeout,
  );
  fireEvent.change(feld, { target: { value: name } });
  uhr.mockRestore();
  await nutzer.click(await wo.findByRole('button', { name }));
}
