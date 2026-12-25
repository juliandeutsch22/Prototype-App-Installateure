import { useEffect, useState } from 'react';
import type { MaterialOrder } from '@/types';
import type { WithId } from '@/lib/db/core';
import { abholenFragen, type AbholFrage } from '@/lib/db/materialOrders';
import { zahlOder } from '@/lib/zahl';
import { artikelMengeFehler, gebuchteMenge, mengeAusGebinden } from './teilmengeWahl';

/**
 * Kann diese Anforderung überhaupt in einer anderen Einheit stehen als der
 * Artikel im Regal? Nur eine frei getippte mit Einheit, die nicht über die
 * Einkaufsliste läuft — alle anderen fragen die Datenbank gar nicht erst.
 */
export function kannAndereEinheitHaben(
  o: Pick<MaterialOrder, 'materialId' | 'transactionType' | 'processed' | 'beschaffung' | 'einheit'>,
): boolean {
  return !o.materialId && o.transactionType !== 'return' && !o.processed && o.beschaffung !== 'einkauf' && !!o.einheit?.trim();
}

export type AbholFrageStand =
  | { frage: null; gesperrt: boolean; fehler: boolean; mengeArtikel?: undefined }
  | {
    frage: AbholFrage; gesperrt: boolean; fehler: false;
    /** Was gebucht wird — in der Einheit des Artikels; `undefined`, solange die Eingabe nicht passt. */
    mengeArtikel: number | undefined;
    wert: string;
    /** Die Verpackungseinheit, solange der Vorschlag aus ihr im Feld steht. */
    packung: number | null;
    setWert: (wert: string) => void;
  };

/**
 * BEIM ABHOLEN: WIE VIEL IST DAS IN DER EINHEIT DES ARTIKELS? (Paket 25,
 * Rest aus Paket 6.) „3 Pkg Pressfitting 15“ frei getippt, im Regal in Stk
 * geführt: wer abholt, weiß, wie viele es waren. Ohne die Frage zog die
 * Abholung drei Stück ab.
 *
 * Beim Monteur und im Büro dieselbe Frage; vom Händler mitgenommen fragt sie
 * nicht, denn dann wird nichts abgebucht.
 */
export function useAbholFrage(o: WithId<MaterialOrder> | null, teil: string, vomHaendler: boolean): AbholFrageStand {
  const [stand, setStand] = useState<{ id: string; frage: AbholFrage | null; fehler: boolean } | null>(null);
  const [eingabe, setEingabe] = useState<string | null>(null);
  const id = o && kannAndereEinheitHaben(o) ? o.id : null;

  useEffect(() => {
    setEingabe(null);
    setStand(null);
    if (!id) return;
    let weg = false;
    abholenFragen([id])
      .then((fragen) => { if (!weg) setStand({ id, frage: fragen.get(id) ?? null, fehler: false }); })
      .catch(() => { if (!weg) setStand({ id, frage: null, fehler: true }); });
    return () => { weg = true; };
  }, [id]);

  if (!o || !id || vomHaendler) return { frage: null, gesperrt: false, fehler: false };
  // Solange die Antwort fehlt, wird nicht gebucht — sonst wäre es doch die falsche Zahl.
  if (!stand || stand.id !== id) return { frage: null, gesperrt: true, fehler: false };
  if (!stand.frage) return { frage: null, gesperrt: stand.fehler, fehler: stand.fehler };
  const { frage } = stand;
  const vorschlag = mengeAusGebinden(gebuchteMenge(teil, o.quantity), o.einheit, frage.packung, frage.einheit);
  const wert = eingabe ?? vorschlag;
  const falsch = artikelMengeFehler(wert, frage.einheit) !== null;
  return {
    frage,
    gesperrt: falsch,
    fehler: false,
    mengeArtikel: falsch ? undefined : zahlOder(wert, NaN),
    wert,
    packung: eingabe === null && vorschlag ? frage.packung : null,
    setWert: setEingabe,
  };
}
