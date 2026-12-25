import { useCallback, useEffect, useState } from 'react';
import { beiAktualisieren } from '@/lib/aktualisieren';

/** So oft sieht ein offener, sichtbarer Plan von selbst nach. */
export const PLAN_NACHSEHEN_MS = 5 * 60_000;

/**
 * DER OFFENE PLAN BLEIBT AKTUELL (P-4, Durchsicht 23.11.2026).
 *
 * Live sind nur die Einsätze. Abwesenheiten, Betriebsurlaub, Termine,
 * Baustellen und Belegschaft standen so da, wie sie beim Öffnen waren — und
 * im Büro bleibt der Plan den ganzen Tag offen: die Krankmeldung von 7:10
 * sah nicht, wer seit 7:00 plante.
 *
 * KEINE KANÄLE DAFÜR: `krankmeldungen` meldet der Projektleitung nichts, der
 * Zeilenschutz lässt sie diese Tabelle nicht lesen — ausgerechnet sie plant.
 * Gefragt wird über `wochenplan_abwesend`, das jedem sagt, was er wissen
 * darf. Die Zahl wächst bei „jetzt aktualisieren“, bei der Rückkehr in die
 * App, alle fünf Minuten, solange der Plan zu sehen ist, und wenn die Seite
 * selbst darum bittet (Einsatzfenster geöffnet, Einsatz gespeichert).
 */
export function usePlanRunde(): { runde: number; nachsehen: () => void } {
  const [runde, setRunde] = useState(0);
  const nachsehen = useCallback(() => setRunde((r) => r + 1), []);
  useEffect(() => {
    const wennSichtbar = () => {
      if (document.visibilityState !== 'hidden') nachsehen();
    };
    const uhr = window.setInterval(wennSichtbar, PLAN_NACHSEHEN_MS);
    document.addEventListener('visibilitychange', wennSichtbar);
    const ab = beiAktualisieren(nachsehen);
    return () => {
      window.clearInterval(uhr);
      document.removeEventListener('visibilitychange', wennSichtbar);
      ab();
    };
  }, [nachsehen]);
  return { runde, nachsehen };
}
