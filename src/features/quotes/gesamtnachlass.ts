import type { InvoiceDiscount } from '@/types';
import { leseZahl, preisAlsText, zahlAlsText } from '@/lib/zahl';

/**
 * DER NACHLASS AUF DIE ANGEBOTSSUMME, wie er im Formular steht (A-7,
 * Durchsicht 23.11.2026). Der Wert bleibt Text, bis gespeichert wird — ein
 * halb getipptes „1“ schlüge sonst schon als 1 % durch.
 */
export interface NachlassEingabe {
  mode: InvoiceDiscount['mode'];
  value: string;
  label: string;
}

export function nachlassEingabe(d: InvoiceDiscount | null | undefined): NachlassEingabe | null {
  if (!d) return null;
  return { mode: d.mode, value: d.mode === 'percent' ? zahlAlsText(d.value) : preisAlsText(d.value), label: d.label ?? '' };
}

/** Der Nachlass in der Form, in der er gespeichert und gedruckt wird — `null` ohne lesbaren Wert über null. */
export function nachlassAus(e: NachlassEingabe | null): InvoiceDiscount | null {
  if (!e) return null;
  const { wert, fehler } = leseZahl(e.value);
  if (fehler || !wert || wert <= 0) return null;
  return { mode: e.mode, value: wert, label: e.label.trim() || undefined };
}

/**
 * Was am Nachlass nicht stimmt, bevor gespeichert wird. `calcTotals` deckelt
 * den Abzug auf die Summe: ein vertippter Betrag ergäbe sonst still ein
 * Angebot über € 0,00.
 */
export function nachlassFehler(e: NachlassEingabe | null, summeNetto: number): string | null {
  if (!e) return null;
  const { wert, fehler } = leseZahl(e.value);
  if (fehler) return fehler;
  if (wert == null) return e.label.trim() ? `Zu „${e.label.trim()}“ fehlt, wie viel abgezogen wird.` : null;
  if (e.mode === 'percent' && (wert <= 0 || wert >= 100)) return 'Der Nachlass muss zwischen 0 und 100 % liegen.';
  if (e.mode === 'amount' && (wert <= 0 || wert >= summeNetto)) return 'Der Nachlass muss kleiner sein als die Summe der Positionen.';
  return null;
}
