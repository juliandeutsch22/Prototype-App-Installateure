import { useCallback, useEffect, useRef, useState } from 'react';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { BAUSTELLEN_AUSWAHL_GRENZE } from '@/lib/listengrenzen';
import type { Project } from '@/types';

/**
 * DIE KUNDEN ZU BAUSTELLEN, DIE NICHT MEHR LAUFEN (10.10.2026). Geladen
 * werden die laufenden und pausierten Baustellen; ein Einsatz auf einer
 * abgeschlossenen zeigte deshalb nur die Nummer. Die fehlenden kommen nach —
 * in Woche und Monat, seit N-P-5 auch im Tag: ohne sie wüsste das Formular
 * dort nicht, dass die Baustelle abgeschlossen ist.
 *
 * Zurück kommen die Nummern, deren Nachfrage beantwortet ist (gefunden,
 * nicht gefunden oder gescheitert).
 */
export function useFehlendeBaustellen(
  companyId: string | undefined,
  /** Erst mit den laufenden Baustellen: vorher wäre jede Nummer „fehlend“ und würde einzeln gesucht. */
  bereit: boolean,
  nummern: readonly string[],
  projects: readonly Project[],
  dazu: (gefunden: Project[]) => void,
): ReadonlySet<string> {
  /** Schon gefragte Nummern — eine, die es nicht (mehr) gibt, wird nicht bei jeder Live-Meldung neu gesucht. */
  const nachgefragt = useRef(new Set<string>());
  const [beantwortet, setBeantwortet] = useState<ReadonlySet<string>>(() => new Set());
  const melden = useRef(dazu);
  melden.current = dazu;
  useEffect(() => {
    if (!companyId || !bereit) return;
    const bekannt = new Set(projects.map((p) => p.projectNumber));
    const fehlend = [...new Set(nummern)].filter((n) => n && !bekannt.has(n) && !nachgefragt.current.has(n));
    if (fehlend.length === 0) return;
    for (const n of fehlend) nachgefragt.current.add(n);
    // Ohne Abbruch beim nächsten Lauf: die Nummern sind schon als gefragt
    // vermerkt, ein verworfenes Ergebnis käme nie wieder. Das Zusammenführen
    // ist ohnehin doppelt sicher.
    listProjectsByNumbers(companyId, fehlend)
      .then((gefunden) => { if (gefunden.length > 0) melden.current(gefunden); })
      // Ohne sie steht die Nummer da — wie bisher; kein eigener Hinweis.
      .catch(() => undefined)
      .finally(() => setBeantwortet((alt) => new Set([...alt, ...fehlend])));
  }, [companyId, bereit, nummern, projects]);
  return beantwortet;
}

/**
 * DIE LAUFENDEN BAUSTELLEN NEU GEHOLT (P-4) — ein Weg für Tag, Woche und
 * Monat. Nachgeladene (etwa abgeschlossene) bleiben: sonst fiele ihr Kunde
 * kurz auf die Nummer zurück. Was vorhin lief und jetzt fehlt, ist
 * abgeschlossen; sein Kunde bleibt für schon geplante Einsätze stehen. Nicht
 * mehr unter den Laufenden heißt aber nur dann „abgeschlossen“, wenn die
 * Liste vollständig ist (`BAUSTELLEN_AUSWAHL_GRENZE`).
 */
export function useLaufendeUebernehmen(): (aktiv: readonly Project[]) => (alt: readonly Project[]) => Project[] {
  const zuletzt = useRef<ReadonlySet<string>>(new Set());
  return useCallback((aktiv) => {
    const laufend = new Set(aktiv.map((p) => p.projectNumber));
    const vorher = zuletzt.current;
    const weg = aktiv.length < BAUSTELLEN_AUSWAHL_GRENZE ? new Set([...vorher].filter((n) => !laufend.has(n))) : new Set<string>();
    zuletzt.current = laufend;
    return (alt) => [
      ...aktiv,
      ...alt.filter((p) => !laufend.has(p.projectNumber)).map((p) => (weg.has(p.projectNumber) ? { ...p, status: 'Abgeschlossen' as const } : p)),
    ];
  }, []);
}
