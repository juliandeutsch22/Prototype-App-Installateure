import { menge as fmtMenge } from '@/lib/menge';
import { einheitNorm, mengeFehler } from '@/lib/einheit';
import { leseZahl, zahlAlsText, zahlOder } from '@/lib/zahl';

/**
 * TEILMENGEN (M5/F5, 16.11.2026): wer 6 von 10 abholt oder ausgibt, trägt 6
 * ein — der Rest bleibt als eigene Zeile liegen (`app.anforderung_abspalten`).
 * Vorher kannten „Aus Lager“ und „Abgeholt“ nur die ganze Menge.
 *
 * Was die Eingabe heißt: `ganz` (leer oder die ganze Menge — der Aufruf wie
 * bisher), `teil` mit der Menge, oder ein Fehler mit Grund.
 */
export type Teilwahl = { art: 'ganz' } | { art: 'teil'; menge: number } | { art: 'fehler'; grund: string };

export function teilwahl(eingabe: string, angefordert: number): Teilwahl {
  if (eingabe.trim() === '') return { art: 'ganz' };
  const { wert, fehler } = leseZahl(eingabe);
  if (fehler || wert == null) return { art: 'fehler', grund: fehler ?? 'Bitte eine Zahl eintragen.' };
  if (wert <= 0) return { art: 'fehler', grund: 'Die Menge muss größer als null sein.' };
  if (wert > angefordert) {
    return { art: 'fehler', grund: `Höchstens die angeforderten ${fmtMenge(angefordert)} — mehr ist eine neue Anforderung.` };
  }
  return wert === angefordert ? { art: 'ganz' } : { art: 'teil', menge: wert };
}

/** Die Anforderung mit der Menge, die dieser Schritt bucht — für den Satz der Rückfrage. */
export function abholTeil<T extends { quantity: number }>(o: T, eingabe: string): T {
  const w = teilwahl(eingabe, o.quantity);
  return w.art === 'teil' ? { ...o, quantity: w.menge } : o;
}

/** Was an der Menge in der Einheit des Artikels nicht stimmt — `null`, wenn sie passt. */
export function artikelMengeFehler(text: string, einheit: string): string | null {
  if (!text.trim()) return 'Bitte die Menge eintragen.';
  return mengeFehler(zahlOder(text, NaN), einheit);
}

/** Einheiten, die ein Gebinde sind — nur für sie sagt die Verpackungseinheit etwas. */
const GEBINDE = ['Pkg', 'Rolle', 'Sack', 'Karton', 'Bund', 'Ring', 'Gebinde', 'VE'];

/**
 * VORSCHLAG FÜR DIE MENGE DES ARTIKELS (M-4): „2 Pkg“ bei einer
 * Verpackungseinheit von 10 Stk sind 20 Stk. Leer, wo das geraten wäre: keine
 * Verpackungseinheit am Artikel, oder die Zeile zählt nicht in Gebinden
 * („3 m“ eines Artikels in Stk).
 */
export function mengeAusGebinden(
  menge: number, einheit: string | null | undefined, packung: number | null | undefined, artikelEinheit: string,
): string {
  if (!packung || packung <= 0 || !GEBINDE.includes(einheitNorm(einheit) ?? '')) return '';
  const wert = Math.round(menge * packung * 1000) / 1000;
  return mengeFehler(wert, artikelEinheit) ? '' : zahlAlsText(wert);
}

/** Die Menge einer Zeile, soweit die Eingabe der Teilmenge schon eine ist — für den Vorschlag. */
export function gebuchteMenge(eingabe: string, ganz: number): number {
  const w = teilwahl(eingabe, ganz);
  return w.art === 'teil' ? w.menge : ganz;
}
