import { useEffect, useState } from 'react';
import { listLeistungsumfang, type Leistungsumfang } from '@/lib/db/projects';
import type { Quote } from '@/types';
import type { WithId } from '@/lib/db/core';

/**
 * DER VEREINBARTE UMFANG (Durchsicht 23.11.2026, A-10): was in den
 * angenommenen Angeboten steht — ohne einen einzigen Preis. Vor Ort ist „was
 * ist vereinbart?“ die häufigste Frage; vorher stand dazu nur „Aus Angebot
 * AN-…“ da, und das Angebot liest der Monteur nicht.
 */

const LEER: Leistungsumfang[] = [];

/** In EINER Anfrage für alle Baustellen auf dem Schirm, wie bei den Plänen. `aus` fragt nicht. */
export function useLeistungsumfang(projektIds: string[], aus = false) {
  const [stand, setStand] = useState<{ umfang: Leistungsumfang[]; fehler: boolean }>({ umfang: LEER, fehler: false });
  const [versuch, setVersuch] = useState(0);
  const schluessel = aus ? '' : [...new Set(projektIds.filter(Boolean))].sort().join('|');
  useEffect(() => {
    if (!schluessel) {
      setStand({ umfang: LEER, fehler: false });
      return;
    }
    let weg = false;
    Promise.resolve()
      .then(() => listLeistungsumfang(schluessel.split('|')))
      .then((umfang) => { if (!weg) setStand({ umfang, fehler: false }); })
      .catch(() => { if (!weg) setStand({ umfang: LEER, fehler: true }); });
    return () => { weg = true; };
  }, [schluessel, versuch]);
  return { ...stand, neuLaden: () => setVersuch((v) => v + 1) };
}

/** Dasselbe aus schon geladenen Angeboten — wer sie lesen darf, braucht keine zweite Anfrage. */
export function umfangAusAngeboten(angenommene: WithId<Quote>[]): Leistungsumfang[] {
  return angenommene.map((q) => ({
    projekt: q.projectId ?? '', angebot: q.id, nummer: q.quoteNumber, nachtrag: !!q.nachtrag,
    positionen: (q.positions ?? []).filter((p) => p.art !== 'text').map((p) => ({
      art: p.art === 'titel' ? 'titel' as const : 'position' as const,
      label: p.label, menge: p.qty, einheit: p.unit, arbeitszeit: !!p.istArbeitszeit, materialId: p.materialId ?? null,
    })),
  })).filter((u) => u.positionen.length > 0);
}
