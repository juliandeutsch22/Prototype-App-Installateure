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

/** So lange wartet der Wareneingang höchstens auf seine Vorschläge. */
export const EINGANG_WARTET_MS = 3000;

/**
 * DAS FENSTER ÖFFNET, WENN SEIN INHALT DA IST: Großhändler und Bestellungen
 * kamen bis hierher nach dem Öffnen dazu, und der Dialog sprang unter dem
 * Finger um bis zu drei Zeilen (Wunsch des Auftraggebers, 25.12.2026). Lehnt
 * nie ab — ein fehlender Vorschlag hält den Eingang nicht auf.
 *
 * UND WARTET NICHT AUF EIN HÄNGENDES NETZ: eine Leseanfrage gibt erst nach
 * über einer Minute auf (`netzFrist.ts`). Nach drei Sekunden öffnet das Fenster
 * mit dem, was da ist, und sagt, was fehlt. Was danach noch eintrifft, bleibt
 * draußen: es verschöbe die Felder unter dem Finger.
 */
export async function eingangVorbereiten(companyId: string, artikelId: string): Promise<EingangsAngebot> {
  let wecker: ReturnType<typeof setTimeout> | undefined;
  const zuSpaet = new Promise<null>((ok) => { wecker = setTimeout(() => ok(null), EINGANG_WARTET_MS); });
  /** Das Geholte — `null`, wenn es scheitert oder zu spät kommt. */
  const holen = <T,>(was: () => Promise<T>) => Promise.race([Promise.resolve().then(was).catch(() => null), zuSpaet]);
  const [haendler, lieferungen] = await Promise.all([
    holen(() => listGrosshaendler(companyId)),
    holen(() => lieferungenFuerArtikel(companyId, artikelId)),
  ]);
  const bestellungen = lieferungen ? eingangsBestellungen(lieferungen.anforderungen, lieferungen.posten) : [];
  // M-9: die Nummer steht auch auf dem Lieferschein. Ohne sie bleibt das Datum, wie bisher.
  const belege = bestellungen.map((b) => b.bestellungId).filter((id): id is string => !!id);
  const nummern = belege.length > 0 ? await holen(() => bestellNummern(companyId, belege)) : null;
  clearTimeout(wecker);
  return {
    haendler: (haendler ?? []).map((g) => ({ id: g.id, name: g.name, active: !!g.active })),
    bestellungen,
    nummern: nummern ?? new Map<string, string>(),
    geliefert: (lieferungen?.geliefert ?? []).map((z) => ({
      id: z.id,
      menge: Number('quantity' in z ? z.quantity : z.menge) || 0,
      schein: z.lieferschein,
      am: z.geliefertAm,
    })),
    fehlen: !lieferungen,
  };
}
