/**
 * Der Entwurf der Kundenstammdaten — für die Akte und die Kundenliste
 * derselbe. Vorher zählte jede der beiden Masken die Felder selbst auf.
 */
import type { Customer } from '@/types';
import type { NewCustomer } from '@/lib/db/customers';
import { konditionenEntwurf } from '@/lib/kundenKonditionen';
import { nurGeaendert, type Gruppen } from '@/lib/standabgleich';

export function kundeAlsEntwurf(k: Customer): NewCustomer {
  return {
    name: k.name ?? '',
    address: k.address ?? '',
    strasse: k.strasse ?? '',
    plz: k.plz ?? '',
    ort: k.ort ?? '',
    land: k.land ?? 'AT',
    kundennummer: k.kundennummer ?? '',
    lieferantennummer: k.lieferantennummer ?? '',
    contactName: k.contactName ?? '',
    contactPhone: k.contactPhone ?? '',
    email: k.email ?? '',
    vatId: k.vatId ?? '',
    kundenart: k.kundenart ?? null,
    ...konditionenEntwurf(k),
    zustellungAn: k.zustellungAn ?? null,
    notes: k.notes ?? '',
    active: k.active !== false,
  };
}

/** Was nur zusammen stimmt: die Anschrift, Ansprechpartner und Telefon, Skonto und Frist, Nachlass und Bezeichnung. */
export const KUNDE_GRUPPEN: Gruppen<NewCustomer> = [
  ['strasse', 'plz', 'ort', 'land', 'address'], ['contactName', 'contactPhone'], ['kundenart', 'vatId'],
  ['skontoProzent', 'skontoTage'], ['nachlassProzent', 'nachlassBezeichnung'],
];

/** Wie die Angaben in der Rückfrage „Inzwischen geändert“ heißen. */
export const KUNDE_NAMEN: Partial<Record<keyof NewCustomer, string>> = {
  name: 'Name', strasse: 'Anschrift', plz: 'Anschrift', ort: 'Anschrift', land: 'Anschrift', address: 'Anschrift',
  kundennummer: 'Kundennummer', lieferantennummer: 'Lieferantennummer', contactName: 'Ansprechpartner',
  contactPhone: 'Telefon', email: 'E-Mail', vatId: 'UID-Nummer', kundenart: 'Kundenart',
  zahlungszielTage: 'Zahlungsziel', skontoProzent: 'Skonto', skontoTage: 'Skonto',
  nachlassProzent: 'Nachlass', nachlassBezeichnung: 'Nachlass', zustellungAn: 'Zustellung der Rechnungen', notes: 'Notiz', active: 'Aktiv',
};

/**
 * NUR, WAS GEÄNDERT WURDE (A-2, E-F14) — UND IMMER DER NAME. Mit ihm bleibt es
 * bei einem Schreibweg (`kunde_umbenennen`), der den Namen auch auf die
 * Baustellen zieht, die ihn noch nicht tragen.
 */
export function kundeAenderung(entwurf: NewCustomer, basis: NewCustomer): Partial<NewCustomer> {
  return { ...nurGeaendert(entwurf, basis, KUNDE_GRUPPEN), name: entwurf.name };
}
