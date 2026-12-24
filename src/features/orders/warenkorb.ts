/**
 * Der Warenkorb der Materialanforderung auf dem Gerät — je Betrieb und
 * Konto (`OrderView`).
 *
 * EIGENE DATEI SEIT S-5 (Durchsicht 23.11.2026): eine vorgemerkte
 * Anforderung, die der Server später ablehnt, belegt den Korb über „Erneut
 * anfordern“ wieder vor — aus der Meldung heraus (`VerloreneBuchung`), die
 * auf jeder Seite steht. Dafür braucht sie Schlüssel und Form des Korbs
 * außerhalb der Seite. Beim Abmelden geht der Korb wie bisher mit
 * (`lib/speicher.ts`, `senklot.warenkorb:`).
 */

export interface CartLine {
  materialId: string;
  materialName: string;
  quantity: number;
  /** Baustelle je Position — sonst landen Kosten auf der falschen Rechnung. */
  projectNumber: string;
  /**
   * Nur in Körben von vor dem Umbau und nach „Erneut anfordern“. Die Notiz
   * gilt sonst für die ganze Anforderung und wird beim Absenden genommen
   * (siehe `submitCart`); an der Position ging sie verloren.
   */
  note?: string;
  /** Bis wann gebraucht ('YYYY-MM-DD') — nur nach „Erneut anfordern“, sonst wie die Notiz fürs Ganze. */
  gebrauchtBis?: string;
  /** Eilzustellung — nur mit gewählter Baustelle möglich. */
  isUrgent?: boolean;
  /** Die Einheit der freien Zeile (M8); beim Katalogartikel setzt sie die Datenbank. */
  einheit?: string;
}

/** Ereignis, wenn der Korb von außen ergänzt wurde — die offene Seite liest ihn neu. */
export const WARENKORB_ERGAENZT = 'senklot:warenkorb';

/**
 * Warenkorb-Schlüssel je Mandant UND Nutzer. Mit einem festen Schlüssel sah
 * auf einem geteilten Baustellen-Tablet der nächste Angemeldete den Korb
 * seines Vorgängers — und bestellte ihn unter seinem Namen auf dessen
 * Baustelle.
 */
export function warenkorbSchluessel(companyId: string, uid: string): string {
  return `senklot.warenkorb:${companyId}:${uid}`;
}

/** Eine Zeile in den Korb legen. `false`: der Speicher nimmt nichts an (privates Fenster). */
export function warenkorbErgaenzen(companyId: string, uid: string, zeile: CartLine): boolean {
  try {
    const schluessel = warenkorbSchluessel(companyId, uid);
    const roh = localStorage.getItem(schluessel);
    const korb = roh ? (JSON.parse(roh) as CartLine[]) : [];
    localStorage.setItem(schluessel, JSON.stringify([...korb, zeile]));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(WARENKORB_ERGAENZT));
    return true;
  } catch {
    return false;
  }
}
