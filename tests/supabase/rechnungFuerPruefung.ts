/**
 * EINE RECHNUNG FÜR EINE PRÜFUNG — über `rechnung_ausstellen`, den Weg der App.
 *
 * Bis zur Durchsicht vom 23.11.2026 legten die Prüfungen Rechnungen über
 * `rechnung_anlegen` mit einer frei gewählten Nummer an (`createInvoice`).
 * Diesen Weg gibt es nicht mehr (N-G-1): eine frei gewählte Nummer riss eine
 * Lücke in den Nummernkreis oder blockierte ihn. Die Nummer zieht jetzt die
 * Datenbank; eine `invoiceNumber` der Vorlage wird übergangen. Das
 * Rechnungsdatum der Vorlage gilt (`datumAusdruecklich`) — die Prüfungen
 * stellen Rechnungen auch für vergangene Tage aus.
 */
import { rechnungAusstellen, type NewInvoice } from '@/lib/db/pg/invoices';
import { derClient } from '@/lib/db/pg/kern';

type Vorlage = Omit<NewInvoice, 'invoiceNumber'> & { invoiceNumber?: string };

/** Ausstellen und Kennung und gezogene Nummer zurückgeben. */
export async function rechnungAusgestellt(
  betrieb: string, vorlage: Vorlage, praefix = 'RE',
): Promise<{ id: string; invoiceNumber: string }> {
  const { invoiceNumber: _uebergangen, ...rest } = vorlage;
  void _uebergangen;
  const r = await rechnungAusstellen(betrieb, rest, { praefix, datumAusdruecklich: true });
  return { id: r.id, invoiceNumber: r.invoiceNumber };
}

/** Wie früher `createInvoice`: nur die Kennung. */
export async function rechnungAnlegen(betrieb: string, vorlage: Vorlage, praefix = 'RE'): Promise<string> {
  return (await rechnungAusgestellt(betrieb, vorlage, praefix)).id;
}

/**
 * Das Wort „Überfällig“ (oder „Offen“) speichern, WIE ES APP-FASSUNGEN VOR
 * PAKET 24 TATEN, sobald jemand die Rechnungsliste öffnete. Seither rechnet
 * die App den Stand beim Lesen (E-B7) und schreibt ihn nicht mehr — eine
 * ältere Fassung läuft aber während der Auslieferung weiter, und ihr Weg muss
 * offen bleiben.
 */
export async function standWieAlteApp(id: string, stand: 'Offen' | 'Überfällig'): Promise<void> {
  const { error } = await derClient().from('invoices').update({ payment_status: stand }).eq('id', id);
  if (error) throw new Error(error.message);
}
