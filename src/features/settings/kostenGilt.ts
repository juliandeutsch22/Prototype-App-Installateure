import type { Kostensaetze } from '@/lib/db/kosten';
import { kostensaetzeAm, type Stufensaetze } from '@/lib/einstufung';

/** Was gespeichert werden soll: ab einem Tag — oder der geltende Satz war falsch. */
export interface KostenGilt { art: 'ab' | 'berichtigen'; ab: string }

/** Seit wann der Satz gilt, der an diesem Tag gilt; `null`: von Anfang an. */
export const seitWann = (kosten: Kostensaetze, tag: string): string | null => {
  const k = kostensaetzeAm(kosten, tag);
  return 'ab' in k ? k.ab : null;
};

/**
 * Was gespeichert wird, wenn der Betrieb schon Kostensätze hat (G-15). Der
 * Satz von Anfang an bleibt stehen, außer er selbst wird berichtigt — nichts
 * wird im Vorbeigehen rückwirkend teurer.
 */
export function kostenGespeichert(
  alt: Kostensaetze, neu: { fach: number; helper: number; stufen: Stufensaetze }, gilt: KostenGilt, heute: string,
) {
  const ab = gilt.art === 'ab' ? gilt.ab : seitWann(alt, heute);
  if (ab === null) return neu;
  return {
    fach: alt.fach, helper: alt.helper, stufen: alt.stufen ?? {},
    aenderungen: [...(alt.aenderungen ?? []).filter((a) => a.ab !== ab), { ab, ...neu }].sort((a, b) => a.ab.localeCompare(b.ab)),
  };
}
