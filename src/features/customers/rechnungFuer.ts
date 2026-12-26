import type { RechnungsKopf } from '@/types';

/**
 * WAS DIESE RECHNUNG MIT DIESEM KUNDEN ZU TUN HAT (E-B9), wenn sie nicht
 * einfach seine ist. In der Akte des Mieters steht die Rechnung an den
 * Vermieter — er fragt danach, schuldet sie aber nicht; in der Akte der
 * Hausverwaltung steht, was sie nur weiterreicht.
 *
 * Ohne Kennung auf der Rechnung (Altbestand) ist sie über die Baustelle hier
 * und damit seine.
 */
export function rechnungFuer(r: Pick<RechnungsKopf, 'customerId' | 'customerName'>, kundeId: string): string | null {
  return istEigene(r, kundeId) ? null : `an ${r.customerName}`;
}

/** Schuldet dieser Kunde die Rechnung? Nur dann zählt sie bei ihm als offen. */
export function istEigene(r: Pick<RechnungsKopf, 'customerId'>, kundeId: string): boolean {
  return !r.customerId || r.customerId === kundeId;
}
