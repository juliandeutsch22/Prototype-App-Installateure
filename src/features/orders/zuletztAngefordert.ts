import { useEffect, useState } from 'react';
import { zuletztAngefordert, type ZuletztAngefordert } from '@/lib/db/materialOrders';

/**
 * „ZULETZT ANGEFORDERT“ ÜBER DEM KATALOG (C5, E89).
 *
 * Monteure fordern oft dasselbe an — die Dichtungen, das Rohr, die Fittings
 * der Baustelle. Statt jedes Mal zu suchen, stehen die eigenen letzten
 * Artikel oben. Mit gewählter Baustelle die dieser Baustelle; ohne, oder
 * wenn es für sie noch keine gibt, die der letzten vier Wochen.
 */

/** Wie viele Artikel oben stehen — mehr wäre wieder ein Katalog. */
export const ZULETZT_ANZAHL = 5;
/** Ohne Baustelle: so weit zurück. Älteres ist kein „oft dasselbe“ mehr. */
export const ZULETZT_TAGE = 28;

const LEER: ZuletztAngefordert = { artikel: [], fuerBaustelle: false };

/**
 * Über alle eigenen Anforderungen, gerechnet in der Datenbank
 * (`zuletzt_angefordert`, Grenze 44). `stand` ist die geladene eigene Liste:
 * ändert sie sich, gibt es etwas Neues, und es wird noch einmal gefragt —
 * `null`, solange sie noch kommt.
 */
export function useZuletztAngefordert(projectNumber: string, stand: readonly unknown[] | null): ZuletztAngefordert {
  const [antwort, setAntwort] = useState({ fuer: '', ...LEER });
  useEffect(() => {
    if (!stand) return;
    let weg = false;
    zuletztAngefordert(projectNumber, ZULETZT_TAGE, ZULETZT_ANZAHL)
      .then((r) => { if (!weg) setAntwort({ fuer: projectNumber, ...r }); })
      // Eine Abkürzung, keine Auskunft: ohne Antwort steht der Katalog allein da — nie die Artikel einer anderen Baustelle.
      .catch(() => { if (!weg) setAntwort((alt) => (alt.fuer === projectNumber ? alt : { fuer: projectNumber, ...LEER })); });
    return () => { weg = true; };
  }, [projectNumber, stand]);
  // Bis die Antwort für diese Baustelle da ist, nichts: unter „Zuletzt für diese Baustelle“ stünden sonst die Artikel der vorigen.
  return antwort.fuer === projectNumber ? antwort : LEER;
}
