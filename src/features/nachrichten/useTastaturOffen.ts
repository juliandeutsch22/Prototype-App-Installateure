import { useEffect, type RefObject } from 'react';

/** So viel nimmt keine Adressleiste vom Bild, nur eine Tastatur. */
const TASTATUR_AB = 150;

/**
 * IST DIE BILDSCHIRMTASTATUR OFFEN? (D1-I15) Dann steht `data-tastatur` am
 * `body`, und die Fußinsel des Handys macht der Nachricht Platz.
 *
 * GEMESSEN, NICHT AM FOKUS ERRATEN: mit einer Tastatur am iPad oder nach
 * „Fertig“ hat das Feld den Fokus, ohne dass etwas verdeckt ist. Was sichtbar
 * bleibt, sagt `visualViewport`; mal `scale`, damit ein Vergrößern mit zwei
 * Fingern nicht als Tastatur gilt. Nur auf DESSEN Änderung hin, nicht beim
 * Verlassen des Felds: wer „Senden“ tippt, nimmt den Fokus kurz weg, und die
 * Insel spränge zwischen Daumen und Knopf.
 */
export function useTastaturOffen(feld: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const bild = window.visualViewport;
    if (!bild) return;
    const pruefen = () => {
      const verdeckt = window.innerHeight - bild.height * bild.scale > TASTATUR_AB;
      const schreibt = document.body.hasAttribute('data-tastatur') || document.activeElement === feld.current;
      document.body.toggleAttribute('data-tastatur', verdeckt && schreibt);
    };
    bild.addEventListener('resize', pruefen);
    return () => {
      bild.removeEventListener('resize', pruefen);
      document.body.removeAttribute('data-tastatur');
    };
  }, [feld]);
}
