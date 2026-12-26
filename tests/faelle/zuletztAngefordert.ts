import type { MaterialOrder } from '@/types';
import type { ZuletztAngefordert, ZuletztArtikel } from '@/lib/db/materialOrders';
import { ZULETZT_ANZAHL, ZULETZT_TAGE } from '@/features/orders/zuletztAngefordert';

/*
  DIE REGEL, WIE SIE BIS PAKET 29 IN DER APP STAND — dort über die hundert
  jüngsten eigenen Anforderungen. Jetzt rechnet `zuletzt_angefordert` über
  alle; diese Fassung bleibt als Vergleich („bleibt gleich“ in
  `tests/supabase/zuletztAngefordert.test.ts`) und als Attrappe der Ansicht.
*/
export function zuletztAngefordert(
  eigene: readonly MaterialOrder[],
  projectNumber: string,
  jetzt: number,
): ZuletztAngefordert {
  // Nur Katalogartikel: eine frei getippte Anforderung hat nichts, was die Liste wiederfände.
  const anforderungen = eigene
    .filter((o) => o.transactionType === 'order' && !!o.materialId)
    .slice()
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const derBaustelle = projectNumber ? anforderungen.filter((o) => o.projectNumber === projectNumber) : [];
  const fuerBaustelle = derBaustelle.length > 0;
  const grenze = jetzt - ZULETZT_TAGE * 24 * 60 * 60 * 1000;
  const quelle = fuerBaustelle ? derBaustelle : anforderungen.filter((o) => (o.createdAt ?? 0) >= grenze);
  const gesehen = new Set<string>();
  const artikel: ZuletztArtikel[] = [];
  for (const o of quelle) {
    const id = o.materialId!;
    if (gesehen.has(id)) continue;
    gesehen.add(id);
    artikel.push({ materialId: id, menge: Number(o.quantity) || 0, am: o.createdAt ?? null });
    if (artikel.length === ZULETZT_ANZAHL) break;
  }
  return { artikel, fuerBaustelle };
}
