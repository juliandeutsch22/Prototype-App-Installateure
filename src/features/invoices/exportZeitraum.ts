export type ExportWahl = 'vormonat' | 'monat' | 'quartal';

/**
 * DIE ZEITRÄUME, DIE DIE KANZLEI BRAUCHT, mit einem Tipp (D3-C5, Durchsicht
 * 23.11.2026). Das Quartal ist jenes, in dem der Vormonat liegt: im Jänner ist
 * das Oktober bis Dezember — genau das, was dann übergeben wird, und nicht das
 * eben begonnene.
 */
export function exportZeitraum(wahl: ExportWahl, heute: string): { von: string; bis: string } {
  const [jahr, monat] = heute.split('-').map(Number);
  // In UTC gerechnet: hier geht es um Kalendertage, nicht um Uhrzeiten.
  const tag = (m: number, t: number) => new Date(Date.UTC(jahr, m, t)).toISOString().slice(0, 10);
  const vormonat = monat - 2; // nullbasiert; −1 ist der Dezember davor
  if (wahl === 'monat') return { von: tag(monat - 1, 1), bis: tag(monat, 0) };
  if (wahl === 'vormonat') return { von: tag(vormonat, 1), bis: tag(vormonat + 1, 0) };
  const erster = Math.floor(vormonat / 3) * 3;
  return { von: tag(erster, 1), bis: tag(erster + 3, 0) };
}

/** Bis zum 15. geht der Vormonat an die Kanzlei (die Voranmeldung ist dann fällig), danach zählt der laufende. */
export const exportVorwahl = (heute: string): ExportWahl => (Number(heute.slice(8, 10)) <= 15 ? 'vormonat' : 'monat');
