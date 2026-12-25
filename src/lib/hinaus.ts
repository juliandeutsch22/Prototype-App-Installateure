import { DAUER, abErstemBild, bewegen, geistVon, kannBewegen } from './bewegung';

/**
 * WAS SCHWEBT, GEHT AUCH WIEDER (25.12.2026). Menü (⋯), Suche und Meldung
 * kamen mit einer Bewegung und waren beim Schließen im nächsten Bild weg.
 *
 * WIE BEI DEN ZEILEN (`zeilenfluss.ts`): der Baustein ist sofort weg — Fokus,
 * Sperre und Tastatur gelten im selben Augenblick wie bisher, und nichts hält
 * den nächsten Tipp auf. Zu sehen ist für die Dauer des Wegs ein stummes
 * Abbild, das niemand treffen, vorlesen oder anspringen kann. Fenster und
 * Blätter brauchen es nicht: sie führen ihren Weg selbst (`BottomSheet`).
 *
 * UND WAS KOMMT, BEGINNT AB DEM ERSTEN BILD: die Bewegungen aus dem Stil
 * legt Safari wie alle anderen beim Einsetzen an (`abErstemBild`) — ein
 * Blatt mit einem großen Formular war angekommen, bevor es zu sehen war.
 */
const MENUE = '.lot-menue[role="menu"]';
const MELDUNG = '.meldung, .meldung-fehler';
/** Suche, Vorschau, Exportdialog: ein Schleier, der seinen Weg nicht selbst führt (`data-phase`). */
const SUCHE = ':is(.schleier, .schleier-dialog):not([data-phase])';
const GEHT = `${MENUE}, ${MELDUNG}, ${SUCHE}`;
const KOMMT = `.lot-overlay, ${GEHT}`;

function hinaus(weg: HTMLElement, eltern: HTMLElement, danach: Node | null): void {
  const geist = geistVon(weg);
  // Ohne ein zweites Hereinkommen: das Abbild steht, wo das Original stand.
  for (const el of [geist, ...geist.querySelectorAll<HTMLElement>('.suchfenster, [data-lot-inhalt]')]) el.style.animation = 'none';
  eltern.insertBefore(geist, danach?.parentNode === eltern ? danach : null);
  if (weg.matches(MELDUNG)) {
    // Herausgenommen: die Meldungen darunter rücken sofort nach, und die Ansage der Vorlesehilfe bleibt ungestört.
    const r = geist.getBoundingClientRect();
    Object.assign(geist.style, { position: 'fixed', zIndex: '60', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px` });
    document.body.append(geist);
  }
  const a = bewegen(geist, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: weg.matches(SUCHE) ? 'none' : 'scale(0.96)' }], { duration: DAUER.weg, fill: 'forwards' });
  if (a) a.onfinish = a.oncancel = () => geist.remove();
  else geist.remove();
}

/** Den Beobachter halten, bis die Rückgabe aufgerufen wird. Über dem ganzen Dokument: Menüs hängen am Ende von `body`. */
export function hinausHalten(): () => void {
  if (typeof MutationObserver === 'undefined') return () => undefined;
  const beobachter = new MutationObserver((eintraege) => {
    if (!kannBewegen(document.body)) return;
    for (const e of eintraege) {
      for (const n of e.addedNodes) {
        if (!(n instanceof HTMLElement) || !n.isConnected || n.hasAttribute('data-geist') || !n.matches(KOMMT)) continue;
        for (const a of n.getAnimations?.({ subtree: true }) ?? []) if ('animationName' in a) abErstemBild(a);
      }
      for (const n of e.removedNodes) {
        if (n instanceof HTMLElement && !n.isConnected && e.target.isConnected && !n.hasAttribute('data-geist') && n.matches(GEHT)) {
          hinaus(n, e.target as HTMLElement, e.nextSibling);
        }
      }
    }
  });
  beobachter.observe(document.body, { childList: true, subtree: true });
  return () => beobachter.disconnect();
}
