import { useCallback, useEffect, useRef, useState } from 'react';
import { AKTE_GRENZE } from '@/lib/db/liegenschaften';

/**
 * EINE LISTE DER AKTE, DIE BIS ZUM ENDE NACHLÄDT (Grenze 16, 4.10).
 *
 * Bis hierher zeigte die Liegenschaftsakte höchstens hundert Baustellen und
 * hundert Wartungen und verwies für den Rest auf andere Listen — die aber
 * nicht nach der Liegenschaft filtern. Geladen wird wie in der Kundenakte:
 * die Grenze wächst, und die Datenbank sagt, wie viele es sind.
 *
 * `schluessel` ist, WOVON die Liste ist (Liegenschaft, Top, Versuch): ein
 * anderer beginnt vorn und mit Platzhalter; beim Nachladen bleibt stehen,
 * was schon da ist.
 */
export type Nachladbar<T> = {
  zustand: 'laedt' | 'fehler' | 'bereit';
  daten: T[];
  /** Die gezählten; ohne Zählung (sie darf scheitern) unbekannt. */
  gesamt: number | undefined;
  grenze: number;
  laedtMehr: boolean;
  mehrFehler: boolean;
  mehr: () => void;
};

export function useNachladbar<T>(schluessel: string | null, laden: (max: number) => Promise<T[]>, zaehlen: () => Promise<number>): Nachladbar<T> {
  type Stand = { schluessel: string | null; daten: T[]; gesamt?: number; grenze: number; fehler: boolean; mehrFehler?: boolean };
  const [stand, setStand] = useState<Stand | null>(null);
  const [holen, setHolen] = useState({ schluessel, max: AKTE_GRENZE, runde: 0 });
  const { max, runde } = holen.schluessel === schluessel ? holen : { max: AKTE_GRENZE, runde: 0 };
  const abfrage = useRef({ laden, zaehlen });
  abfrage.current = { laden, zaehlen };

  useEffect(() => {
    if (schluessel === null) return;
    let weg = false;
    Promise.all([abfrage.current.laden(max), abfrage.current.zaehlen().catch(() => undefined)])
      .then(([daten, gesamt]) => { if (!weg) setStand({ schluessel, daten, gesamt, grenze: max, fehler: false }); })
      .catch(() => {
        if (weg) return;
        // Was schon dasteht, bleibt — nur das Nachladen ist gescheitert.
        setStand((alt) => (alt?.schluessel === schluessel && !alt.fehler
          ? { ...alt, mehrFehler: true }
          : { schluessel, daten: [], grenze: max, fehler: true }));
      });
    return () => { weg = true; };
  }, [schluessel, max, runde]);

  const da = stand?.schluessel === schluessel ? stand : null;
  const nochmal = !!da?.mehrFehler;
  const mehr = useCallback(() => {
    setStand((alt) => alt && { ...alt, mehrFehler: false });
    setHolen({ schluessel, max: nochmal ? max : max + AKTE_GRENZE, runde: runde + 1 });
  }, [schluessel, max, runde, nochmal]);
  return {
    zustand: !da ? 'laedt' : da.fehler ? 'fehler' : 'bereit',
    daten: da?.daten ?? [],
    gesamt: da?.gesamt,
    grenze: da?.grenze ?? max,
    laedtMehr: !!da && da.grenze !== max && !nochmal,
    mehrFehler: nochmal,
    mehr,
  };
}
