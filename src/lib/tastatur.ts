import type { InputHTMLAttributes } from 'react';

/**
 * WELCHE ART FELD WELCHE TASTATUR BEKOMMT (Durchsicht 23.11.2026, D1-A22) —
 * an einer Stelle, für `InputField` (`tastatur="suche"`) und für eigene
 * Eingabefelder (`{...TASTATUR.suche}`).
 *
 * DAS IPHONE IST DER GRUND FÜR DIE FEINE TEILUNG: `inputMode="numeric"` zeigt
 * dort nur Ziffern — kein Komma, kein Minus, kein Doppelpunkt —, `decimal`
 * Ziffern und Komma, aber auch kein Minus. Ein Feld mit der falschen Art lässt
 * sich dort nicht ausfüllen. Deshalb nie aus dem Feldtyp `number` ableiten, sondern
 * nach dem, was wirklich hineinkommt.
 *
 * Für E-Mail und Telefon genügt der Feldtyp (`type="email"`, `type="tel"`).
 */
export const TASTATUR = {
  /** Ganze Zahlen ohne Vorzeichen: Tage, Minuten, Wochen, Codes. */
  ganz: { inputMode: 'numeric' },
  /** Zahlen mit Nachkommastellen: Beträge, Mengen, Stunden, Prozentsätze. */
  komma: { inputMode: 'decimal' },
  /** Zahlen, bei denen ein Minus oder ein Doppelpunkt vorkommt: volle Tastatur, sonst fehlt das Zeichen. */
  vorzeichen: { inputMode: 'text', autoCorrect: 'off', spellCheck: false },
  /** Suchen: nichts wird berichtigt oder groß geschrieben („b-2026“ bleibt), die Taste heißt „Suchen“. */
  suche: { inputMode: 'search', enterKeyHint: 'search', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, autoComplete: 'off' },
  /** Kennzeichen, UID, IBAN, BIC: Großbuchstaben, keine Berichtigung. */
  kennung: { autoCapitalize: 'characters', autoCorrect: 'off', spellCheck: false, autoComplete: 'off' },
  /** Der Name eines anderen Menschen: Wörter groß, nicht der eigene Name als Vorschlag. */
  person: { autoCapitalize: 'words', autoComplete: 'off' },
} as const satisfies Record<string, InputHTMLAttributes<HTMLInputElement>>;

export type Tastatur = keyof typeof TASTATUR;
