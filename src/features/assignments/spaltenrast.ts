import { useLayoutEffect, useRef } from 'react';

/*
  WO DAS PLANRASTER BEIM ÖFFNEN STEHT (V11, zweite Runde). Woche und Monat
  rollen am Tablet seitlich, heute soll neben der Namensspalte stehen. Gegen
  Ende der Woche reichte der Rollweg dafür nicht: das Raster blieb mitten in
  einem Tag stehen, der davor war durchgeschnitten.

  DIE TAGE WERDEN DESHALB SO VIEL BREITER, dass das Ende des Rasters genau
  auf eine Spaltenkante fällt. Ein leerer Rand rechts täte dasselbe, sähe
  aber aus, als fehlte dort etwas.
*/

export interface Lage {
  /** Breite des ganzen Rasters; `null`: die aus dem Stil genügt. */
  breite: number | null;
  scrollLeft: number;
}

/** So viel schmaler darf ein Tag werden, wenn dann alles ohne Rollen passt. */
const NACHLASS = 4;

/**
 * @param sicht     Platz neben der Namensspalte
 * @param name      Breite der Namensspalte
 * @param spalten   Breiten der Tage; `fest` wächst nicht mit (leeres Wochenende)
 * @param ziel      Stelle des Tags, der vorne stehen soll; -1: der erste
 * @param hoechstens So breit darf ein Tag höchstens werden. Reicht das nicht,
 *                  beginnt die Ansicht einen Tag früher — der Zieltag steht
 *                  dann ganz sichtbar daneben.
 */
export function lageBerechnen(
  sicht: number,
  name: number,
  spalten: readonly { breite: number; fest: boolean }[],
  ziel: number,
  hoechstens: number,
): Lage {
  const summe = (liste: readonly { breite: number }[]) => liste.reduce((s, x) => s + x.breite, 0);
  const alle = summe(spalten);
  const breit = spalten.filter((s) => !s.fest).length;
  if (alle <= sicht) return { breite: null, scrollLeft: 0 };
  if (alle - sicht <= breit * NACHLASS) return { breite: name + sicht, scrollLeft: 0 };
  if (ziel < 0) return { breite: null, scrollLeft: 0 };
  if (summe(spalten.slice(ziel)) >= sicht) return { breite: null, scrollLeft: summe(spalten.slice(0, ziel)) };
  const fest = (liste: typeof spalten) => summe(liste.filter((s) => s.fest));
  for (let i = ziel; i > 0; i--) {
    const rest = spalten.slice(i);
    const anzahl = rest.filter((s) => !s.fest).length;
    const tag = (sicht - fest(rest)) / anzahl;
    if (anzahl > 0 && tag <= hoechstens) {
      const breite = name + breit * tag + fest(spalten);
      return { breite, scrollLeft: breite - name - sicht };
    }
  }
  return { breite: null, scrollLeft: 0 };
}

/**
 * Stellt ein Raster beim Öffnen, nach dem Blättern und beim Drehen des
 * Geräts ein. Wer selbst weitergerollt hat, wird nicht zurückgeholt, wenn
 * bloß ein leerer Samstag durch einen Einsatz breit wird (`form`).
 */
export function useSpaltenrast<T extends HTMLElement>(
  /** Ändert sich mit dem gezeigten Zeitraum. */
  zeitraum: string,
  /** Ändert sich mit den Spaltenbreiten im selben Zeitraum. */
  form: string,
  wahl: {
    /** Was die Breite trägt, die Ecke und die Tage — als Selektoren in der Hülle. */
    flaeche: string;
    ecke: string;
    tage: string;
    /** Der Reihe nach: der erste Treffer steht vorne. */
    ziele: readonly string[];
    /** Wächst nicht mit — außerhalb der Komponente festhalten, sonst wird bei jedem Zeichnen neu gerechnet. */
    fest?: (tag: HTMLElement) => boolean;
    hoechstens: number;
  },
) {
  const ref = useRef<T>(null);
  const gestellt = useRef<{ zeitraum: string; scrollLeft: number } | null>(null);
  const { flaeche, ecke, tage, ziele, fest, hoechstens } = wahl;
  const zielListe = ziele.join('|');
  useLayoutEffect(() => {
    const huelle = ref.current;
    if (!huelle) return;
    let zuletzt = -1;
    const vorher = gestellt.current;
    const selbstGerollt = vorher?.zeitraum === zeitraum && Math.abs(huelle.scrollLeft - vorher.scrollLeft) > 1 ? huelle.scrollLeft : null;
    const einstellen = () => {
      const platz = huelle.clientWidth;
      if (platz === zuletzt) return;
      const gedreht = zuletzt >= 0;
      zuletzt = platz;
      const f = huelle.querySelector<HTMLElement>(flaeche);
      const e = huelle.querySelector<HTMLElement>(ecke);
      if (!f || !e) return;
      // Erst zurück auf die Breite aus dem Stil: gemessen wird, was ohne uns dastünde.
      f.style.minWidth = '';
      const zellen = [...huelle.querySelectorAll<HTMLElement>(tage)];
      const name = e.getBoundingClientRect().width;
      const ziel = zielListe.split('|').map((z) => zellen.findIndex((t) => t.matches(z))).find((i) => i >= 0) ?? -1;
      const lage = lageBerechnen(
        platz - name,
        name,
        zellen.map((t) => ({ breite: t.getBoundingClientRect().width, fest: !!fest?.(t) })),
        ziel,
        hoechstens,
      );
      if (lage.breite !== null) f.style.minWidth = `${lage.breite}px`;
      huelle.scrollLeft = gedreht ? lage.scrollLeft : (selbstGerollt ?? lage.scrollLeft);
      // Gelesen, nicht übernommen: der Browser rundet und begrenzt.
      if (gedreht || selbstGerollt === null) gestellt.current = { zeitraum, scrollLeft: huelle.scrollLeft };
    };
    einstellen();
    if (typeof ResizeObserver === 'undefined') return;
    const beobachter = new ResizeObserver(einstellen);
    beobachter.observe(huelle);
    return () => beobachter.disconnect();
  }, [zeitraum, form, flaeche, ecke, tage, zielListe, fest, hoechstens]);
  return ref;
}
