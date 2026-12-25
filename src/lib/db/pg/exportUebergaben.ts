/**
 * Was die Kanzlei schon bekommen hat (Durchsicht 23.11.2026, G-9,
 * `20261227080000_export_uebergaben.sql`).
 *
 * Gelesen wird direkt, geschrieben nur über die beiden Funktionen: die
 * Datenbank prüft, ob der Export noch zum Bestand passt.
 */
import type { ExportNachtrag, ExportUebergabe, Zahlungseingang } from '@/types';
import { abfragen, derClient, type WithId } from './kern';

const UEBERGABEN = 'export_uebergaben';

export interface ExportStand {
  /** Alle gültigen Vermerke des Betriebs — ein Zeitraum kann über mehrere reichen. */
  uebergaben: WithId<ExportUebergabe>[];
  nachtraege: WithId<ExportNachtrag>[];
}

export async function exportStandLaden(companyId: string): Promise<ExportStand> {
  const [uebergaben, nachtraege] = await Promise.all([
    abfragen<ExportUebergabe>(UEBERGABEN, companyId, {
      wo: [{ art: 'leer', feld: 'zurueckgenommenAm' }],
      sortiere: { feld: 'uebergebenAm' },
    }),
    abfragen<ExportNachtrag>('export_nachtraege', companyId, { sortiere: { feld: 'erfasstAm' } }),
  ]);
  return { uebergaben, nachtraege };
}

/** Der Vermerk, in dessen Zahlungsstapel dieser Tag lag — oder `null`. */
export async function zahlungsstapelMitTag(companyId: string, tag: string): Promise<WithId<ExportUebergabe> | null> {
  const [erster] = await abfragen<ExportUebergabe>(UEBERGABEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'art', wert: 'zahlungen' },
      { art: 'leer', feld: 'zurueckgenommenAm' },
      { art: 'bis', feld: 'von', wert: tag },
      { art: 'ab', feld: 'bis', wert: tag },
    ],
    grenze: 1,
  });
  return erster ?? null;
}

/**
 * `dateien` nennt je Datei die Rechnungen, deren Gegenbuchung ohne
 * Stornorechnung darin stand, `zahlungen` die des Zeitraums. Hat sich seit dem
 * Zusammenstellen etwas geändert, weist die Datenbank ab.
 */
export async function exportUebergeben(o: {
  dateien: Partial<Record<ExportUebergabe['art'], string[]>>;
  von: string;
  bis: string;
  zahlungen: Pick<Zahlungseingang, 'betrag'>[] | null;
}): Promise<void> {
  const { error } = await derClient().rpc('export_uebergeben', {
    p_dateien: o.dateien,
    p_von: o.von,
    p_bis: o.bis,
    p_zahlungen: o.zahlungen?.length ?? null,
    p_zahlungen_summe: o.zahlungen ? Math.round(o.zahlungen.reduce((s, z) => s + z.betrag * 100, 0)) / 100 : null,
  });
  if (error) throw new Error(error.message);
}

export async function exportUebergabeZuruecknehmen(id: string, grund: string): Promise<void> {
  const { error } = await derClient().rpc('export_uebergabe_zuruecknehmen', { p_uebergabe: id, p_grund: grund });
  if (error) throw new Error(error.message);
}
