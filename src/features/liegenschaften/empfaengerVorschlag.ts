import { listBeteiligte } from '@/lib/db/liegenschaften';
import { listCustomersByIds } from '@/lib/db/customers';
import type { WithId } from '@/lib/db/core';
import type { Customer, Project } from '@/types';
import { vorschlaege } from './liegenschaftText';

/**
 * DER RECHNUNGSEMPFÄNGER DER LIEGENSCHAFT für die Rechnung (E-B9). „Neue
 * Baustelle“ schlägt ihn vor — kommt die Baustelle aber aus einem Eingang,
 * einem angenommenen Angebot oder einer Wartung, hat ihn niemand gesehen.
 *
 * Es bleibt ein Vorschlag: scheitert das Laden, fehlt er, und die Rechnung
 * geht wie immer an den Kunden der Baustelle.
 */
export async function empfaengerDerLiegenschaft(
  companyId: string,
  baustelle: Pick<Project, 'liegenschaftId' | 'topId' | 'customerId'>,
  heute: string,
): Promise<WithId<Customer> | null> {
  if (!baustelle.liegenschaftId) return null;
  try {
    const beteiligte = await listBeteiligte(companyId, baustelle.liegenschaftId);
    const erster = vorschlaege(null, baustelle.topId, beteiligte, new Map(), heute).kunden[0];
    if (erster?.rolle !== 'rechnungsempfaenger' || erster.customerId === baustelle.customerId) return null;
    return (await listCustomersByIds(companyId, [erster.customerId]))[0] ?? null;
  } catch {
    return null;
  }
}
