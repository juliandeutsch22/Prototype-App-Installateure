import { DAUER, abErstemBild, bewegen, geistVon, kannBewegen } from './bewegung';

/**
 * WAS SCHWEBT, GEHT AUCH WIEDER (25.12.2026). Menü (⋯), Suche und Meldung
 * kamen mit einer Bewegung und waren beim Schließen im nächsten Bild weg.
 *
 * WIE BEI DEN ZEILEN (`zeilenfluss.ts`): der Baustein ist sofort weg — Fokus,
 * Sperre und Tastatur gelten im selben Augenblick wie bisher, und nichts hält
 * den nächsten Tipp auf. Zu sehen ist für die Dauer des Wegs ein stummes
 * Abbild, das niemand treffen, vorlesen oder anspringen kann.
 *
 * FENSTER führen ihren Weg selbst, solange sie da sind (`data-phase`). Rund
 * zehn hängen aber ganz an ihrem Gegenstand („der gewählte Termin“) und sind
 * mit ihm aus dem Baum: die waren im nächsten Bild weg. Ihr Abbild fährt
 * denselben Weg hinaus wie alle anderen.
 *
 * UND WAS KOMMT, BEGINNT AB DEM ERSTEN BILD: die Bewegungen aus dem Stil
 * legt Safari wie alle anderen beim Einsetzen an (`abErstemBild`) — ein
 * Blatt mit einem großen Formular war angekommen, bevor es zu sehen war.
 */
const MENUE = '.lot-menue[role="menu"]';
const MELDUNG = '.meldung, .meldung-fehler';
/** Suche, Vorschau, Exportdialog: ein Schleier, der seinen Weg nicht selbst führt (`data-phase`). */
const SUCHE = ':is(.schleier, .schleier-dialog):not([data-phase])';
/** Ein Fenster, das offen war, als es aus dem Baum ging. */
const FENSTER = '.lot-overlay[data-phase="offen"]';
const GEHT = `${MENUE}, ${MELDUNG}, ${SUCHE}, ${FENSTER}`;
const KOMMT = `.lot-overlay, ${GEHT}`;

/** Wo gerollt wurde: ein entferntes Element weiß es nicht mehr, und das Abbild stünde wieder am Anfang. */
const gerollt = new WeakMap<Element, number>();

/** Was `cloneNode` nicht mitnimmt: Rollstand, Eingaben und Zeichnungen. */
function uebernehmen(von: HTMLElement, auf: HTMLElement): void {
  const alt = [von, ...von.querySelectorAll('*')];
  const neu = [auf, ...auf.querySelectorAll('*')];
  alt.forEach((a, i) => {
    const n = neu[i];
    if (gerollt.has(a)) n.scrollTop = gerollt.get(a) ?? 0;
    if (a instanceof HTMLCanvasElement && n instanceof HTMLCanvasElement && a.width && a.height) n.getContext('2d')?.drawImage(a, 0, 0);
    else if (a instanceof HTMLSelectElement && n instanceof HTMLSelectElement) n.selectedIndex = a.selectedIndex;
    else if (a instanceof HTMLTextAreaElement && n instanceof HTMLTextAreaElement) n.value = a.value;
    else if (a instanceof HTMLInputElement && n instanceof HTMLInputElement && a.type !== 'file') { n.value = a.value; n.checked = a.checked; }
  });
}

function fensterHinaus(weg: HTMLElement, eltern: HTMLElement, danach: Node | null): void {
  const geist = geistVon(weg);
  // Der Stil kennt den Weg schon: dieselbe Phase wie bei einem Fenster, das selbst schließt.
  geist.setAttribute('data-phase', 'schliesst');
  geist.style.animation = 'none';
  eltern.insertBefore(geist, danach?.parentNode === eltern ? danach : null);
  uebernehmen(weg, geist);
  const a = bewegen(geist, [{ opacity: 1 }, { opacity: 0 }], { duration: DAUER.weg, fill: 'forwards' });
  if (a) a.onfinish = a.oncancel = () => geist.remove();
  else geist.remove();
}

function hinaus(weg: HTMLElement, eltern: HTMLElement, danach: Node | null): void {
  if (weg.matches(FENSTER)) { fensterHinaus(weg, eltern, danach); return; }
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
  const rollt = (e: Event) => { if (e.target instanceof Element) gerollt.set(e.target, e.target.scrollTop); };
  document.addEventListener('scroll', rollt, { capture: true, passive: true });
  beobachter.observe(document.body, { childList: true, subtree: true });
  return () => {
    beobachter.disconnect();
    document.removeEventListener('scroll', rollt, { capture: true });
  };
}
