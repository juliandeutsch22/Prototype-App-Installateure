const BIS_DREI = new Intl.NumberFormat('de-AT', { maximumFractionDigits: 3 });

/**
 * „12 Stk“, „7,5 m“ — eine Menge in der Ansicht, Zahl und Einheit in einem
 * (Durchsicht 23.11.2026, D3-B4). Vorher standen „×12“, „40 × Rohr“, „4 Stk“
 * und „Menge 12“ nebeneinander, die Hälfte ohne Einheit. Ohne bekannte Einheit
 * bleibt die Zahl allein: „Stk“ zu raten wäre bei Rohr und Kabel falsch.
 *
 * Bis zu drei Nachkommastellen, wie die Datenbank sie führt. Das geschützte
 * Leerzeichen hält beides in einer Zeile. Gesetzt wird die Menge mit gleich breiten Ziffern;
 * Belege schreiben ihre eigene Form (`belegLayout.ts`, `fmtMenge`).
 */
export function menge(n: number, einheit?: string | null): string {
  const e = einheit?.trim();
  return `${BIS_DREI.format(n)}${e ? `\u00a0${e}` : ''}`;
}

/**
 * „3 %“, „2,5 %“ — ein Prozentsatz in der Ansicht, höchstens so viele
 * Nachkommastellen wie angegeben. Ein Rücklass oder Skonto trägt zwei, der
 * Deckungsbeitrag eine: mehr täuschte eine Genauigkeit vor, die er nicht hat.
 */
export function prozent(n: number, stellen = 2): string {
  return `${new Intl.NumberFormat('de-AT', { maximumFractionDigits: stellen }).format(n)} %`;
}
