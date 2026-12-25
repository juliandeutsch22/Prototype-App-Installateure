import type { Company, Quote } from '@/types';
import { datumAT } from '@/lib/datum';

/**
 * EINLEITUNG UND SCHLUSSTEXT DES ANGEBOTS (Durchsicht 23.11.2026, A-8).
 *
 * Beide Sätze standen fest im PDF — eine Annahme über „den“ Betrieb. Jetzt
 * pflegt sie die Geschäftsführung (Einstellungen → Rechnungsvorgaben); leer
 * heißt „die Sätze von Senklot“, wortgleich wie bisher. Die Bedingungen
 * (Anzahlung, Ausführung, Verweis auf die AGB) stehen am Angebot selbst: der
 * Kunde nimmt sie mit an, der Betrieb liefert nur die Vorgabe.
 */
export const ANGEBOT_EINLEITUNG = 'Vielen Dank für Ihre Anfrage. Wir bieten Ihnen folgende Leistungen an:';
export const ANGEBOT_SCHLUSS = 'Dieses Angebot ist gültig bis {gueltig_bis}. Wir freuen uns auf Ihren Auftrag.';

/** Wie in der Datenbank (`companies_angebotstexte`, `quotes_bedingungen`). */
export const ANGEBOTSTEXT_MAX = 2000;
export const BEDINGUNGEN_MAX = 10_000;

/** Platzhalter, die es nicht gibt — sie stünden sonst in geschweiften Klammern beim Kunden. */
export function fremdePlatzhalter(text: string): string[] {
  return [...new Set((text.match(/\{[^{}\n]*\}/g) ?? []).filter((p) => p !== '{gueltig_bis}'))];
}

type Texte = Pick<Company, 'angebotEinleitung' | 'angebotSchluss'>;

/**
 * Die Texte, die auf DIESEM Angebot stehen. `firma` trägt ab dem Versand den
 * festgehaltenen Stand; ein versendetes Angebot von vor den Ständen
 * (24.10.2026) hatte die festen Sätze und behält sie — sonst wanderte eine
 * neue Einleitung rückwirkend auf ein altes PDF. Die Kundenseite des Links
 * hat keine Kennung und bringt den Stand schon in `firma` mit.
 */
export function angebotTexte(firma: Texte, q: Pick<Quote, 'id' | 'status' | 'validUntil' | 'ausstellerStand'>): { einleitung: string; schluss: string } {
  const altbestand = !!q.id && q.status !== 'Entwurf' && q.status !== 'Verworfen' && !q.ausstellerStand;
  const von = altbestand ? {} : firma;
  const fuellen = (text: string) => text.replace(/\{gueltig_bis\}/g, datumAT(q.validUntil));
  return {
    einleitung: fuellen(von.angebotEinleitung?.trim() || ANGEBOT_EINLEITUNG),
    schluss: fuellen(von.angebotSchluss?.trim() || ANGEBOT_SCHLUSS),
  };
}
