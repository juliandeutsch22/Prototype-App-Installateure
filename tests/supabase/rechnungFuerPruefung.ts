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
