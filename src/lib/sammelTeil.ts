import type { Invoice } from '@/types';

/**
 * Die Art, unter der ein Beleg in der Abdeckung steht, und das Feld der
 * Rechnung, das ihn trägt.
 *
 * Eine Tabelle statt dreier Arrays: so lässt sich die Frage auch andersherum
 * stellen — „ist diese Buchung schon verrechnet?" —, ohne sich auf das Feld
 * `isBilled` zu verlassen, das eine Kopie ist und auseinanderlaufen kann.
 */
export const ABDECKUNGSARTEN = [
  ['time_entry', 'linkedEntries'],
  ['material_order', 'linkedOrders'],
  ['work_sheet', 'linkedWorkSheets'],
  // Seit M01e: die Wartung über ihre Kennung (Muster in `20261106300000_wartung_abdeckung.sql`).
  ['wartung', 'linkedWartungen'],
  // Seit M2: die eingeladene Rüstlistenposition (`20261116060000_material_verrechnet_je_ausgabe.sql`).
  ['ruest_position', 'linkedRuestPositionen'],
] as const;

type Belegfelder = Partial<Pick<Invoice, (typeof ABDECKUNGSARTEN)[number][1]>>;

/** Die Belege einer Rechnung oder eines Teils, nach ihrer Art in der Abdeckung. */
export function belegeNachArt(von: Belegfelder): Record<string, string[]> {
  const belege: Record<string, string[]> = {};
  for (const [art, feld] of ABDECKUNGSARTEN) {
    const liste = von[feld];
    if (liste && liste.length > 0) belege[art] = [...liste];
  }
  return belege;
}

const nummer = (n: string | null | undefined) => (n ?? '').trim().replace(/^PR-/i, '').toLowerCase();

/** Dieselbe Baustelle — „PR-2026-042“ aus der Zeit davor und „2026-042“ sind eine. */
export const gleicheBaustelle = (a: string | null | undefined, b: string | null | undefined): boolean => nummer(a) === nummer(b);

/**
 * DIE SAMMELRECHNUNG, WIE EINE IHRER BAUSTELLEN SIE SIEHT (E-F5): deren
 * Nummer, Zeitraum, Netto, Positionen und Belege. Damit rechnen Abgleich,
 * Pauschale, Wartung und Nachkalkulation wie mit jeder anderen Rechnung.
 * Forderung, Zahlstand und Steuer bleiben die der ganzen Rechnung — bezahlt
 * wird sie als eine. Jede andere Rechnung kommt unverändert zurück.
 */
export function anteilDerBaustelle<T extends Partial<Invoice> & Pick<Invoice, 'projectNumber'>>(inv: T, projectNumber: string): T {
  const teil = inv.baustellen?.find((b) => gleicheBaustelle(b.projectNumber, projectNumber));
  if (!teil) return inv;
  const eigene: Belegfelder = {};
  // Ohne Belege (nur der Kopf geladen) bleibt offen, was die Rechnung abdeckt — wie sonst auch.
  if (teil.belege) for (const [art, feld] of ABDECKUNGSARTEN) eigene[feld] = teil.belege[art];
  return {
    ...inv,
    projectNumber: teil.projectNumber,
    projectId: teil.projectId,
    leistungVon: teil.leistungVon,
    leistungBis: teil.leistungBis,
    totalNetto: teil.netto,
    korrekturNetto: inv.korrekturBaustellen?.[teil.projectNumber] ?? 0,
    ...(inv.positions ? { positions: inv.positions.filter((p) => gleicheBaustelle(p.projectNumber, teil.projectNumber)) } : {}),
    ...eigene,
  };
}
