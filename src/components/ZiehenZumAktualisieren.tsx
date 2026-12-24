import { useEffect, useState } from 'react';
import { aktualisierenAusloesen } from '@/lib/aktualisieren';
import { AB_TABLET } from '@/lib/breiten';
import Icon from './Icon';

/**
 * ZIEHEN ZUM AKTUALISIEREN (Plan 15.11.2026, F15) — wie am iPhone.
 *
 * Als App vom Home-Bildschirm (ohne Browserleiste) gibt es kein Ziehen von
 * oben, das die Seite neu holt; im Browser schon (dort lädt es die ganze
 * Seite neu). Hier: oben auf der Seite den Finger nach unten ziehen, ein
 * Zeichen kommt mit; über der Schwelle losgelassen, holen alle Listen der
 * Seite jetzt nach (`aktualisieren.ts`) — ohne die Seite neu zu laden, ohne
 * Eingaben zu verlieren.
 *
 * NUR ALS INSTALLIERTE APP. Im Browser zöge sonst zweierlei: das eigene
 * Neuladen des Browsers und dieses. Nur mit dem Finger, nur wenn die Seite
 * ganz oben steht, und nie aus einem Bereich, der selbst nach oben rollen
 * kann. Die Geste hört nur zu (`passive`): das Rollen der Seite bleibt, wie
 * es ist.
 *
 * IN EINEM FENSTER NUR, WENN ES EINE LISTE ZEIGT (D1-I11, Durchsicht
 * 23.11.2026): `fensterMitListe`. Nie in einem Formular.
 */
const SCHWELLE = 72;
const HOECHSTENS = 96;

function istApp(): boolean {
  if (typeof window === 'undefined') return false;
  const ios = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
}

/** Kann das Ziel (oder etwas darüber) selbst noch nach oben rollen? Dann gehört der Finger dorthin. */
function rolltSelbst(ziel: EventTarget | null): boolean {
  for (let el = ziel instanceof Element ? ziel : null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Gilt die Geste in diesem Fenster? Nur in einem Seitenfenster mit Zeilen und
 * ohne ein einziges Eingabefeld — neben einer angefangenen Eingabe holt niemand
 * neu. Am Handy nie: dort schließt derselbe Zug nach unten das Blatt
 * (`useBlattGeste`).
 */
function fensterMitListe(fenster: Element, ziel: EventTarget | null): boolean {
  return window.matchMedia(AB_TABLET).matches && ziel instanceof Node && fenster.contains(ziel)
    && !!fenster.querySelector('.zeile, .arbeitszeile') && !fenster.querySelector('form, input, textarea, select, [contenteditable="true"]');
}

export default function ZiehenZumAktualisieren() {
  const [weg, setWeg] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  /** Wo das Zeichen steht: über der Seite in der Mitte, sonst über dem Fenster, aus dem gezogen wird. */
  const [mitte, setMitte] = useState<number | null>(null);

  useEffect(() => {
    if (!istApp()) return;
    let start: { y: number; imFenster: boolean } | null = null;
    let jetzt = 0;
    const anfang = (e: TouchEvent) => {
      start = null;
      if (e.touches.length !== 1 || rolltSelbst(e.target)) return;
      const fenster = [...document.querySelectorAll('[aria-modal="true"]')].pop();
      if (fenster ? !fensterMitListe(fenster, e.target) : window.scrollY > 0) return;
      const lage = fenster?.getBoundingClientRect();
      setMitte(lage ? lage.left + lage.width / 2 : null);
      start = { y: e.touches[0].clientY, imFenster: !!fenster };
    };
    const bewegen = (e: TouchEvent) => {
      if (!start) return;
      const d = e.touches[0].clientY - start.y;
      // Nach oben, oder die Seite rollt inzwischen: keine Geste mehr.
      if (d <= 0 || (!start.imFenster && window.scrollY > 0)) { start = null; jetzt = 0; setWeg(0); return; }
      jetzt = Math.min(HOECHSTENS, d * 0.5);
      setWeg(jetzt);
    };
    const ende = () => {
      if (!start) return;
      start = null;
      if (jetzt * 2 >= SCHWELLE) {
        setLaeuft(true);
        aktualisierenAusloesen();
        window.setTimeout(() => setLaeuft(false), 700);
      }
      jetzt = 0;
      setWeg(0);
    };
    window.addEventListener('touchstart', anfang, { passive: true });
    window.addEventListener('touchmove', bewegen, { passive: true });
    window.addEventListener('touchend', ende);
    window.addEventListener('touchcancel', ende);
    return () => {
      window.removeEventListener('touchstart', anfang);
      window.removeEventListener('touchmove', bewegen);
      window.removeEventListener('touchend', ende);
      window.removeEventListener('touchcancel', ende);
    };
  }, []);

  const bereit = weg * 2 >= SCHWELLE;
  if (!weg && !laeuft) return null;
  return (
    <div
      className="ziehen-aktualisieren"
      data-bereit={bereit || laeuft ? '' : undefined}
      data-laeuft={laeuft ? '' : undefined}
      style={{ left: mitte ?? undefined, transform: `translate(-50%, ${laeuft ? SCHWELLE / 2 : weg}px) rotate(${laeuft ? 0 : Math.round((weg / (SCHWELLE / 2)) * 180)}deg)` }}
      role="status"
      aria-label={laeuft ? 'Wird aktualisiert' : bereit ? 'Loslassen zum Aktualisieren' : 'Zum Aktualisieren ziehen'}
    >
      {/* Die zwei Pfeile im Kreis — dasselbe Zeichen wie „Baustelle wechseln“ am Arbeitstag. */}
      <Icon name="wechsel" size={20} aria-hidden="true" />
    </div>
  );
}
