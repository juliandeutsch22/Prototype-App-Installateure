import type { Customer, InvoiceDiscount } from '@/types';
import { prozent } from './menge';

/**
 * Zahlungsziel, Skonto und Nachlass eines Kunden (Durchsicht 23.11.2026,
 * G-11) — die Vorgabe für neue Rechnungen und Angebote an ihn.
 *
 * Reihenfolge: Rechnung vor Kunde vor Betrieb. Leer heißt „wie der Betrieb“;
 * ein Skonto von 0 % ist dagegen eine Angabe — dieser Kunde bekommt keinen,
 * auch wenn der Betrieb sonst einen zusagt.
 */
export type KundenKonditionen = Pick<
  Customer,
  'zahlungszielTage' | 'skontoProzent' | 'skontoTage' | 'nachlassProzent' | 'nachlassBezeichnung'
>;

/** Die fünf Felder für ein Formular — leer ist `null`, damit „geleert“ auch ankommt. */
export function konditionenEntwurf(k?: KundenKonditionen | null): Required<KundenKonditionen> {
  return {
    zahlungszielTage: k?.zahlungszielTage ?? null,
    skontoProzent: k?.skontoProzent ?? null,
    skontoTage: k?.skontoTage ?? null,
    nachlassProzent: k?.nachlassProzent ?? null,
    nachlassBezeichnung: k?.nachlassBezeichnung ?? null,
  };
}

/** Was die Datenbank abwiese (`customers_konditionen`), vorher und als Satz — sonst `null`. */
export function konditionenFehler(k: KundenKonditionen): string | null {
  const ziel = k.zahlungszielTage;
  if (ziel != null && (!Number.isInteger(ziel) || ziel < 0 || ziel > 365)) return 'Das Zahlungsziel geht von 0 bis 365 Tagen.';
  const skonto = k.skontoProzent ?? 0;
  if (skonto < 0 || skonto >= 100) return 'Der Skonto muss unter 100 % liegen.';
  if (skonto > 0 && k.skontoTage == null) return 'Zum Skonto gehört die Frist in Tagen.';
  if (skonto === 0 && k.skontoTage != null) return 'Zur Skontofrist gehört der Skonto in Prozent.';
  if (k.skontoTage != null && (!Number.isInteger(k.skontoTage) || k.skontoTage < 1 || k.skontoTage > 365)) {
    return 'Die Skontofrist geht von 1 bis 365 Tagen.';
  }
  const nachlass = k.nachlassProzent;
  if (nachlass != null && (nachlass <= 0 || nachlass >= 100)) return 'Der Nachlass muss zwischen 0 und 100 % liegen.';
  if (nachlass == null && k.nachlassBezeichnung?.trim()) return 'Zur Bezeichnung gehört der Nachlass in Prozent.';
  return null;
}

/** Der Nachlass des Kunden als Rabatt, wie Rechnung und Angebot ihn speichern. */
export function nachlassDesKunden(k?: KundenKonditionen | null): InvoiceDiscount | null {
  if (!k?.nachlassProzent) return null;
  return { mode: 'percent', value: k.nachlassProzent, label: k.nachlassBezeichnung?.trim() || undefined };
}

/** Derselbe Rabatt? — daran erkennt ein Formular, ob die Vorbelegung noch unberührt ist. */
export function gleicherRabatt(a: InvoiceDiscount | null, b: InvoiceDiscount | null): boolean {
  if (!a || !b) return a === b;
  return a.mode === b.mode && a.value === b.value && (a.label ?? '') === (b.label ?? '');
}

const tage = (n: number, dativ = false) => `${n} ${n === 1 ? 'Tag' : dativ ? 'Tagen' : 'Tage'}`;

/** Zahlungsziel und Skonto des Kunden in Worten — nur, was er abweichend vom Betrieb trägt. */
export function zahlungTexte(k?: KundenKonditionen | null): string[] {
  const raus: string[] = [];
  if (k?.zahlungszielTage != null) raus.push(`Zahlungsziel ${tage(k.zahlungszielTage)}`);
  if (k?.skontoProzent != null) {
    // Ohne Frist gibt es den Satz nur im Formular, solange noch getippt wird.
    const frist = k.skontoTage ? ` in ${tage(k.skontoTage, true)}` : '';
    raus.push(k.skontoProzent > 0 ? `Skonto ${prozent(k.skontoProzent)}${frist}` : 'kein Skonto');
  }
  return raus;
}

/** Alle Konditionen des Kunden in Worten, für Akte und Zusammenführen. Leer ohne Angaben. */
export function konditionenTexte(k?: KundenKonditionen | null): string[] {
  const rabatt = nachlassDesKunden(k);
  return [
    ...zahlungTexte(k),
    ...(rabatt ? [`Nachlass ${prozent(rabatt.value)}${rabatt.label ? ` (${rabatt.label})` : ''}`] : []),
  ];
}
