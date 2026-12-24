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
  /**
   * DIE KENNUNG DER ZEILE — ZUGLEICH DIE DER ANFORDERUNG (Prüfung 24.12.2026).
   * Vom Gerät, beim Hineinlegen: wird dieselbe Zeile nach einem Abbruch noch
   * einmal geschickt, erkennt der Server die Wiederholung und legt keine
   * zweite Anforderung an. Körben von früher gibt `warenkorbLesen` eine.
   */
  id: string;
  /**
   * Wird gerade gesendet (oder wurde es, als die App endete). Dann ändert sich
   * an der Zeile nichts mehr — unter ihrer Kennung ist vielleicht schon etwas
   * angekommen. Was dazukommt, ist eine neue Zeile.
   */
  unterwegs?: boolean;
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

/** Ereignis nach jeder Änderung am Korb — die offene Seite liest ihn neu. */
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

/** Nimmt der Speicher nichts an (privates Fenster, voll), lebt der Korb bis zum Neuladen hier. */
const nurImSpeicher = new Map<string, string>();

/** Beim Abmelden: was nicht im Gerätespeicher lag, geht mit (`lib/speicher.ts`). */
export function warenkorbVergessen(): void {
  nurImSpeicher.clear();
}

function ablegen(schluessel: string, korb: CartLine[]): boolean {
  const roh = JSON.stringify(korb);
  try {
    localStorage.setItem(schluessel, roh);
    nurImSpeicher.delete(schluessel);
    return true;
  } catch {
    nurImSpeicher.set(schluessel, roh);
    return false;
  }
}

/** Der Korb, wie er jetzt auf dem Gerät liegt. */
export function warenkorbLesen(companyId: string, uid: string): CartLine[] {
  const schluessel = warenkorbSchluessel(companyId, uid);
  let korb: CartLine[];
  try {
    const roh = nurImSpeicher.get(schluessel) ?? localStorage.getItem(schluessel);
    korb = roh ? (JSON.parse(roh) as CartLine[]) : [];
  } catch {
    return [];
  }
  if (korb.every((z) => z.id)) return korb;
  // Körbe von früher: die Kennung muss feststehen, bevor gesendet wird.
  korb = korb.map((z) => (z.id ? z : { ...z, id: crypto.randomUUID() }));
  ablegen(schluessel, korb);
  return korb;
}

/**
 * DEN KORB ÄNDERN — IMMER DEN VOM GERÄT, NIE DEN EINER ANSICHT (Prüfung
 * 24.12.2026). Die Seite hielt ihren eigenen Stand und schrieb ihn als Ganzes
 * zurück: wer während des Sendens wegging, fand alles noch einmal vor; was
 * währenddessen dazukam, war weg. Jede offene Seite liest danach neu.
 *
 * `false`: nur bis zum Neuladen gemerkt, der Speicher nimmt nichts an.
 */
export function warenkorbAendern(companyId: string, uid: string, aendern: (korb: CartLine[]) => CartLine[]): boolean {
  const gemerkt = ablegen(warenkorbSchluessel(companyId, uid), aendern(warenkorbLesen(companyId, uid)));
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(WARENKORB_ERGAENZT));
  return gemerkt;
}

/** Eine Zeile in den Korb legen. `false`: der Speicher nimmt nichts an (privates Fenster). */
export function warenkorbErgaenzen(companyId: string, uid: string, zeile: Omit<CartLine, 'id'>): boolean {
  return warenkorbAendern(companyId, uid, (korb) => [...korb, { ...zeile, id: crypto.randomUUID() }]);
}
