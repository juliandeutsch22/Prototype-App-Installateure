import type { Company } from '@/types';
import type { Bestellung, BestellungZeile, Lieferort } from '@/lib/db/bestellungen';
import { belegFirma } from '@/lib/db/aussteller';
import { datumAT, datumAusMs } from '@/lib/datum';
import { menge } from '@/lib/menge';
import type { EinkaufsZeile } from './einkauf';
import type { BestellungPdfOptionen } from './bestellungPdf';

/** Die Auswahl beim Bestellen — und wie der Lieferort auf Beleg und Mail heißt. */
export const LIEFERORTE: readonly { wert: Lieferort; text: string }[] = [
  { wert: 'lager', text: 'Lager' },
  { wert: 'baustelle', text: 'Baustelle' },
  { wert: 'abholung', text: 'Wir holen ab' },
];

export function lieferortText(ort: Lieferort, text?: string | null): string {
  const t = text?.trim();
  if (ort === 'baustelle') return `Baustelle ${t ?? ''}`.trim();
  const wort = ort === 'lager' ? 'Lager' : 'Wir holen ab';
  return t ? `${wort}, ${t}` : wort;
}

/**
 * Die Zeilen des Belegs in der Form, die PDF und E-Mail drucken: so, wie sie
 * hinausgingen. Was seither storniert ist, steht dabei — ein Nachdruck ohne
 * den Hinweis bestellte es ein zweites Mal.
 */
export function belegZeilen(zeilen: readonly BestellungZeile[]): EinkaufsZeile[] {
  return zeilen.map((z) => ({
    schluessel: z.id,
    bezeichnung: z.bezeichnung,
    artikelnummer: z.artikelnummer ?? undefined,
    einheit: z.einheit ?? undefined,
    menge: z.menge,
    kommissionen: z.kommissionen,
    anforderungen: [],
    posten: [],
    anmerkungen: [z.anmerkung ?? '', z.storniert > 0 ? `davon storniert: ${menge(z.storniert, z.einheit)}` : ''].filter(Boolean),
  }));
}

/** Der Beleg fürs PDF — mit den Firmendaten von damals. */
export async function belegPdfAngaben(company: Company, b: Bestellung): Promise<BestellungPdfOptionen> {
  return {
    company: await belegFirma(company, b.ausstellerStand),
    grosshaendler: { name: b.lieferantName, customerNumber: b.lieferantKundennummer, contactLine: b.lieferantKontakt },
    zeilen: belegZeilen(b.zeilen),
    datum: datumAusMs(b.bestelltAm),
    besteller: b.bestellerName ?? undefined,
    nummer: b.nummer,
    lieferort: lieferortText(b.lieferort, b.lieferortText),
    wunschtermin: b.wunschtermin ? datumAT(b.wunschtermin) : undefined,
  };
}

/** Wo eine Zeile des Belegs steht — in Worten. */
export function zeilenStand(z: Pick<BestellungZeile, 'menge' | 'einheit' | 'geliefert' | 'offen' | 'storniert'>): {
  stand: 'laeuft' | 'erledigt' | 'storniert'; text: string;
} {
  if (z.offen <= 0 && z.geliefert <= 0) return { stand: 'storniert', text: 'Storniert' };
  if (z.offen <= 0) return { stand: 'erledigt', text: z.storniert > 0 ? `${menge(z.geliefert, z.einheit)} geliefert` : 'Geliefert' };
  return { stand: 'laeuft', text: z.geliefert > 0 ? `${menge(z.offen, z.einheit)} noch offen` : 'Bestellt' };
}

/** Dasselbe für die ganze Bestellung — in der Liste. */
export function bestellungStand(b: { positionen: number; offen: number; storniert: number }): { stand: 'laeuft' | 'erledigt' | 'storniert'; text: string } {
  if (b.storniert >= b.positionen) return { stand: 'storniert', text: 'Storniert' };
  if (b.offen > 0) return { stand: 'laeuft', text: `${b.offen} von ${b.positionen} offen` };
  return { stand: 'erledigt', text: 'Geliefert' };
}
