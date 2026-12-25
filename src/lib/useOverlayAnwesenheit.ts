import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DAUER } from './bewegung';

/** Ein schließendes Overlay behält Sperre und Fokus bis zum letzten Bild.
 * Ein erneutes Öffnen bricht den Abbau ab. Ohne Animation/bei Reduce sofort. */
export function useOverlayAnwesenheit(offen: boolean) {
  const [vorhanden, setVorhanden] = useState(offen);
  useLayoutEffect(() => {
    if (offen) {
      setVorhanden(true);
      return;
    }
    if (!vorhanden) return;
    const frage = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!frage || frage.matches || typeof Element.prototype.animate !== 'function') {
      setVorhanden(false);
      return;
    }
    const fertig = () => setVorhanden(false);
    const uhr = setTimeout(fertig, DAUER.weg);
    const weniger = () => { if (frage.matches) fertig(); };
    frage.addEventListener?.('change', weniger);
    return () => {
      clearTimeout(uhr);
      frage.removeEventListener?.('change', weniger);
    };
  }, [offen, vorhanden]);
  return { sichtbar: offen || vorhanden, phase: offen ? 'offen' : 'schliesst' } as const;
}

/**
 * WAS IM FENSTER STAND, STEHT DORT, BIS ES WEG IST (25.12.2026).
 *
 * Fast jedes Fenster hängt an dem, was es zeigt: „offen, solange ein Artikel
 * gewählt ist“. Beim Schließen ist beides im selben Augenblick weg — das Blatt
 * fiel im ersten Bild von 679 auf 125 px zusammen, hieß „Artikel“ statt nach
 * dem Ventil und fuhr dann leer hinaus. Für die Dauer des Wegs gilt deshalb,
 * was zuletzt offen zu sehen war.
 *
 * `runde` ist der Schlüssel des Inhalts: war er beim Schließen schon weg, ist
 * das nächste Öffnen ein neues Fenster — auch wenn das alte noch hinausfährt.
 * Ohne den Schlüssel bekäme der nächste Artikel den Verlauf des vorigen.
 */
export function useBeimSchliessen<T extends { children?: ReactNode }>(offen: boolean, wert: T): T & { runde: number } {
  const zuletzt = useRef(wert);
  const runde = useRef(0);
  const geleert = useRef(false);
  if (offen) {
    zuletzt.current = wert;
    if (geleert.current) runde.current += 1;
    geleert.current = false;
  } else if (!wert.children) geleert.current = true;
  return { ...zuletzt.current, runde: runde.current };
}
