import { bestellNummern } from '@/lib/db/bestellungen';
import { listGrosshaendler, lieferungenFuerArtikel } from '@/lib/db/einkauf';
import { eingangsBestellungen, type EingangsBestellung } from './einkauf';

/** Was der Wareneingang eines Artikels anbietet — vor dem Öffnen geholt (`eingangVorbereiten`). */
export interface EingangsAngebot {
  haendler: readonly { id: string; name: string; active: boolean }[];
  /** Die offenen Bestellungen dieses Artikels, in der Reihenfolge, in der sie erledigt werden. */
  bestellungen: readonly EingangsBestellung[];
  nummern: ReadonlyMap<string, string>;
  /** In den letzten Tagen schon als geliefert gebucht: Menge und Lieferschein. */
  geliefert: ReadonlyArray<{ id: string; menge: number; schein?: string | null; am?: number | null }>;
  /** Konnten die Bestellungen nicht geladen werden, sagt der Dialog es. */
  fehlen: boolean;
}

/**
 * DAS FENSTER ÖFFNET, WENN SEIN INHALT DA IST: Großhändler und Bestellungen
 * kamen bis hierher nach dem Öffnen dazu, und der Dialog sprang unter dem
 * Finger um bis zu drei Zeilen (Wunsch des Auftraggebers, 25.12.2026). Lehnt
 * nie ab — ein fehlender Vorschlag hält den Eingang nicht auf.
 */
export async function eingangVorbereiten(companyId: string, artikelId: string): Promise<EingangsAngebot> {
  const [haendler, lieferungen] = await Promise.all([
    Promise.resolve().then(() => listGrosshaendler(companyId)).catch(() => []),
    Promise.resolve().then(() => lieferungenFuerArtikel(companyId, artikelId)).catch(() => null),
  ]);
  const bestellungen = lieferungen ? eingangsBestellungen(lieferungen.anforderungen, lieferungen.posten) : [];
  // M-9: die Nummer steht auch auf dem Lieferschein. Ohne sie bleibt das Datum, wie bisher.
  const belege = bestellungen.map((b) => b.bestellungId).filter((id): id is string => !!id);
  const nummern = belege.length > 0
    ? await Promise.resolve().then(() => bestellNummern(companyId, belege)).catch(() => new Map<string, string>())
    : new Map<string, string>();
  return {
    haendler: haendler.map((g) => ({ id: g.id, name: g.name, active: !!g.active })),
    bestellungen,
    nummern,
    geliefert: (lieferungen?.geliefert ?? []).map((z) => ({
      id: z.id,
      menge: Number('quantity' in z ? z.quantity : z.menge) || 0,
      schein: z.lieferschein,
      am: z.geliefertAm,
    })),
    fehlen: !lieferungen,
  };
}
