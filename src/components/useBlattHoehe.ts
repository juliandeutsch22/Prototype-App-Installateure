import { useLayoutEffect, useRef, type RefObject } from 'react';
import { DAUER, bewegen, kannBewegen } from '@/lib/bewegung';

/**
 * Ein Platzhalter für eine längere Liste (`SkeletonList`, ab drei Zeilen). Wo
 * nur eine Zeile nachkommt (eine Krankmeldung), stünde das Blatt sonst hoch und leer da.
 */
const PLATZHALTER = '.lade-liste > [aria-hidden] > :nth-child(3)';

/**
 * DIE HÖHE EINES BLATTS SPRINGT NICHT (25.12.2026, Wunsch des Auftraggebers).
 *
 * Am Handy steht das Blatt unten an und ist so hoch wie sein Inhalt. Kam nach
 * dem Öffnen etwas nach (die Bewegungen eines Artikels), war es im nächsten
 * Bild 300 px höher — mitten im Hereinfahren oder kurz danach.
 *
 *   1. LÄDT DARIN EINE LÄNGERE LISTE, nimmt es von Anfang an seine volle Höhe und
 *      behält sie: es fährt einmal herein, und der Inhalt blendet darin ein.
 *      Erkannt am Platzhalter, damit kein Fenster daran denken muss.
 *   2. ÄNDERT SICH DIE HÖHE SONST (ein Feld klappt auf, eine Meldung kommt),
 *      gleitet die Oberkante von ihrer alten an die neue Stelle. Das Layout
 *      steht sofort am Ziel, gezeigt wird nur der Weg (`bewegung.ts`).
 *
 * Der Weg läuft über `translate`, nicht über `transform`: dort fährt das Blatt
 * herein (CSS), und dort setzt der Finger seinen Versatz (`useBlattGeste`).
 * Ab dem Tablet ist das Fenster immer gleich hoch; dort gibt es nichts zu tun.
 */
export function useBlattHoehe(blatt: RefObject<HTMLElement>, aktiv: boolean, zieht: boolean): void {
  const gezogen = useRef(zieht);
  gezogen.current = zieht;
  useLayoutEffect(() => {
    const el = blatt.current;
    if (!aktiv || !el) return;
    // Nicht zurücknehmen beim Schließen: es fährt so hoch hinaus, wie es stand.
    el.toggleAttribute('data-hoch', !!el.querySelector(PLATZHALTER));
    if (typeof ResizeObserver === 'undefined') return;
    let hoehe = el.offsetHeight;
    let bild = window.innerHeight;
    const beobachter = new ResizeObserver(() => {
      const neu = el.offsetHeight;
      const unterschied = neu - hoehe;
      const gedreht = window.innerHeight !== bild;
      hoehe = neu;
      bild = window.innerHeight;
      if (gedreht || gezogen.current || Math.abs(unterschied) < 1 || !kannBewegen(el)) return;
      const stil = getComputedStyle(el);
      // Fährt es gerade herein, ist erst ein Teil davon zu sehen — und nur der hat sich bewegt.
      const versatz = stil.transform === 'none' ? 0 : new DOMMatrixReadOnly(stil.transform).m42;
      const sichtbar = Math.min(1, Math.max(0, 1 - versatz / neu));
      const unterwegs = parseFloat(stil.translate?.split(' ')[1] ?? '') || 0;
      bewegen(el, [{ translate: `0 ${unterwegs + unterschied * sichtbar}px` }, { translate: '0 0' }], { duration: DAUER.fenster });
    });
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, [blatt, aktiv]);
}
