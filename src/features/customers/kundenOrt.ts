import type { Customer } from '@/types';

/**
 * Der Ort eines Kunden für die schmale Zeile der Kundenliste. Aus dem Feld
 * `ort`, bei alten einzeiligen Anschriften das Stück nach der Postleitzahl;
 * lässt sich beides nicht lesen, die Anschrift, wie sie dasteht.
 */
export function kundenOrt(k: Pick<Customer, 'ort' | 'address'>): string {
  const anschrift = k.address?.trim() ?? '';
  return k.ort?.trim() || /(?:^|[\s,])\d{4,5}\s+([^,\d][^,]*)$/.exec(anschrift)?.[1]?.trim() || anschrift;
}
