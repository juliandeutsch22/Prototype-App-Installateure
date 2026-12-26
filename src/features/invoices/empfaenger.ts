import type { Customer, Invoice } from '@/types';
import { uidNormalisieren } from '@/lib/uid';

/**
 * IST DER EMPFÄNGER VOLLSTÄNDIG? (Runde 3, M9 und M10)
 *
 * Dieselben Regeln wie `app.rechnung_empfaenger_pruefen` in der Datenbank —
 * hier, damit die Maske es vor dem Klick sagt und den Weg in die Kundenakte
 * zeigt:
 *   - „Adresse prüfen“ am Kunden sperrt;
 *   - ohne PLZ und Ort keine Rechnung (§ 11 Abs 1 Z 1 UStG);
 *   - ohne Kundenart keine Rechnung und keine Mahnung — sie entscheidet über
 *     Zinsen und Mahnspesen. Eine UID auf dem Beleg macht ihn zum Unternehmen.
 */
export interface EmpfaengerBefund {
  text: string;
  /** Wohin, um es zu beheben — die Kundenakte, wenn es einen Kunden gibt. */
  kundeId?: string;
}

/** Hat die Anschrift PLZ und Ort? Dieselbe Regel wie in der Datenbank. */
export function hatPlzUndOrt(anschrift: string | null | undefined): boolean {
  return /(^|[^0-9])[0-9]{4,5}\s+\S/.test(anschrift ?? '');
}

export function empfaengerFehler(
  kunde: Pick<Customer, 'id' | 'name' | 'plz' | 'ort' | 'adressePruefen' | 'kundenart'> | undefined,
  anschrift: string,
  uidAufBeleg: string,
): EmpfaengerBefund | null {
  if (kunde) {
    if (kunde.adressePruefen) {
      return { text: `Die Anschrift von ${kunde.name} ist als „Adresse prüfen“ markiert. Bitte zuerst in der Kundenakte berichtigen.`, kundeId: kunde.id };
    }
    if (!kunde.plz?.trim() || !kunde.ort?.trim()) {
      return { text: `Zur Anschrift von ${kunde.name} fehlen PLZ und Ort.`, kundeId: kunde.id };
    }
    if (kundenartFehlt(kunde, uidAufBeleg)) {
      return { text: `Für ${kunde.name} ist keine Kundenart hinterlegt (Privatperson oder Unternehmen). Sie entscheidet über Zinsen und Mahnspesen — bitte in der Kundenakte festlegen.`, kundeId: kunde.id };
    }
  }
  // Mit Kunden im Stamm gelten seine Felder — so geht auch eine Postleitzahl anderer Form.
  if (!kunde && !hatPlzUndOrt(anschrift)) {
    return { text: 'Die Rechnungsanschrift hat keine PLZ und keinen Ort. Bitte die Anschrift des Kunden ergänzen.' };
  }
  return null;
}

/** Fehlt die Kundenart, obwohl der Kunde im Stamm steht und keine UID auf dem Beleg ist? */
export function kundenartFehlt(
  kunde: Pick<Customer, 'kundenart'> | undefined,
  uidAufBeleg: string | null | undefined,
): boolean {
  return !!kunde && !kunde.kundenart && !uidNormalisieren(uidAufBeleg ?? '');
}

/** Name und Anschrift, an die ein Beleg „p. A.“ geht. */
export interface Zustellung {
  name: string;
  anschrift: string;
}

/** Die Zustellanschrift, wie sie auf dem Beleg steht — oder keine (E-B9). */
export function zustellungVon(inv: Pick<Invoice, 'zustellungName' | 'zustellungAnschrift'>): Zustellung | null {
  return inv.zustellungName && inv.zustellungAnschrift ? { name: inv.zustellungName, anschrift: inv.zustellungAnschrift } : null;
}

/**
 * ÜBER WEN EINE MAHNUNG HEUTE GEHT: über den, der jetzt beim Kunden steht.
 * Die Hausverwaltung kann seit der Rechnung gewechselt haben, oder es gibt
 * inzwischen eine Erwachsenenvertretung — an die alte Stelle gemahnt, käme
 * nichts an. Steht dort niemand (mehr), geht sie an ihn selbst: er schuldet
 * sie. Nur ohne Kunden im Stamm zählt noch, was auf der Rechnung steht.
 */
export function zustellungKennung(
  inv: Pick<Invoice, 'zustellungCustomerId'>,
  empfaenger: Pick<Customer, 'zustellungAn'> | undefined,
): string | undefined {
  return empfaenger ? empfaenger.zustellungAn ?? undefined : inv.zustellungCustomerId;
}

/** Name und Anschrift dazu, aus dem Stamm von heute; fehlt die Person dort, gelten die des Belegs. */
export function zustellungHeute(
  inv: Pick<Invoice, 'zustellungCustomerId' | 'zustellungName' | 'zustellungAnschrift'>,
  empfaenger: Pick<Customer, 'zustellungAn'> | undefined,
  person: Pick<Customer, 'name' | 'address'> | undefined,
): Zustellung | null {
  if (empfaenger && !empfaenger.zustellungAn) return null;
  const anschrift = person?.address?.trim();
  return person && anschrift ? { name: person.name, anschrift } : zustellungVon(inv);
}

/** Die Zustellanschrift braucht PLZ und Ort wie die des Empfängers — so prüft es auch die Datenbank. */
export function zustellungFehler(person: Pick<Customer, 'id' | 'name' | 'plz' | 'ort' | 'adressePruefen'>): EmpfaengerBefund | null {
  return person.adressePruefen || !person.plz?.trim() || !person.ort?.trim()
    ? { text: `Die Zustellanschrift von ${person.name} ist unvollständig oder als „Adresse prüfen“ markiert. Bitte zuerst in der Kundenakte berichtigen.`, kundeId: person.id }
    : null;
}
