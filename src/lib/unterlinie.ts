import { DAUER, bewegen, kannBewegen } from './bewegung';
import { auswahlInhalt } from './auswahlInhalt';
import { seitenwechselRuhe } from './seitenRuhe';

/**
 * DIE UNTERLINIE GLEITET ZUM GEWÄHLTEN REITER (Plan 15.11.2026, B5).
 *
 * Reiter tragen ihre Markierung als Kante unten, Ansichten und Filter
 * (`.segment`, seit V11) als Fläche — die gleitet auf demselben Weg. Beim
 * Wechsel sprang sie: links aus, rechts an — dass beide Ansichten
 * zusammengehören, sagte nichts. Jetzt fährt ein Strich von der alten zur
 * neuen Stelle, und erst dort übernimmt die Kante des Reiters wieder.
 *
 * FÜR ALLE LEISTEN AN EINER STELLE: ein Beobachter über der App (`Layout`)
 * merkt, wenn in einer Leiste die Markierung wandert — `aria-current`
 * (Unterreiter), `aria-selected` (Reiter der Akten, `role="tab"`) oder die
 * Klasse `segment-an` (Ansichten und Filter), `tagwahl-tag-an` (Tage im
 * Wochenplan am Handy). Keine Leiste muss dafür etwas wissen.
 *
 * DER ENDZUSTAND BLEIBT DER ALTE. Die Kante gehört weiter dem Reiter; der
 * Strich liegt nur für die Dauer der Bewegung darüber (stumm, ohne
 * Klickfläche) und wird danach entfernt. Bei „Bewegung reduzieren“ entsteht
 * er gar nicht: die Kante wechselt sofort, wie bisher. Bewegt wird nur mit
 * `transform`.
 *
 * MITTEN IN DER FAHRT EIN NEUER TIPP (25.12.2026): der Strich fährt von dort
 * weiter, wo er gerade steht, statt an den vorigen Reiter zurückzuspringen.
 */

export const LEISTE_SELEKTOR = '.reiterleiste, .segment, .tagwahl, .akten-bereiche, [role="tablist"]';
const AKTIV = '[aria-current="page"], [aria-selected="true"], .segment-an, .tagwahl-tag-an';

function leisteVon(el: Element): HTMLElement | null {
  return el.parentElement?.closest<HTMLElement>(LEISTE_SELEKTOR) ?? null;
}

/** War das Element vor der Änderung markiert? Aus dem alten Wert des geänderten Attributs. */
function warAktiv(e: MutationRecord): boolean {
  const alt = e.oldValue ?? '';
  if (e.attributeName === 'class') return /(^|\s)(segment|tagwahl-tag)-an(\s|$)/.test(alt);
  if (e.attributeName === 'aria-current') return alt === 'page';
  return alt === 'true';
}

type Stelle = { left: number; width: number; bottom: number };
type Lage = { links: number; breite: number; unten: number };

/** Lage eines Rechtecks in der Leiste (die Leiste ist Bezugsrahmen, `lot-bewegung.css`). */
function lageIn(r: Stelle, leiste: HTMLElement): Lage {
  const l = leiste.getBoundingClientRect();
  return { links: r.left - l.left + leiste.scrollLeft - leiste.clientLeft, breite: r.width, unten: r.bottom - l.top + leiste.scrollTop - leiste.clientTop };
}

/**
 * Woran man dieselbe Leiste auf der nächsten Seite erkennt: die Wörter ihrer
 * Reiter, in Reihenfolge. Ohne die Zähler daneben: ändert sich „Anforderungen 2“
 * beim Wechsel auf 1, ist es immer noch dieselbe Leiste.
 */
function kennung(leiste: HTMLElement): string {
  return [...leiste.children].filter((k) => !k.hasAttribute('data-unterlinie'))
    .map((k) => [...k.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)?.textContent?.trim() ?? '').join('|');
}

/** Luft zwischen dem Rahmen des Segments und der Fläche der Auswahl (`.segment-an::before`). */
const SEGMENT_LUFT = 3;

/** Leisten, deren Auswahl eine Fläche ist: wie viel Luft sie zum Rand des Felds lässt. */
function flaechenLuft(leiste: HTMLElement): number | null {
  return leiste.classList.contains('segment') ? SEGMENT_LUFT : leiste.classList.contains('tagwahl') ? 0 : null;
}

/** Der letzte Tipp auf eine Leiste: welche es war und wo ihre Markierung zu sehen war. */
let gemerkt: { leiste: HTMLElement; kennung: string; platz: number; lage: Stelle; bis: number } | null = null;

/**
 * Dieselbe Leiste, neu gezeichnet: die eben angetippte, wie sie in `ab` steht.
 * Mit einer Seite kommen oft zwei (die Reiter im Kopf, darunter ein Filter).
 */
export function wiederkehrendeLeiste(ab: HTMLElement): HTMLElement | null {
  if (!gemerkt || performance.now() > gemerkt.bis) return null;
  const { kennung: gesucht } = gemerkt;
  return [ab, ...ab.querySelectorAll<HTMLElement>(LEISTE_SELEKTOR)].find((l) => l.matches(LEISTE_SELEKTOR) && kennung(l) === gesucht) ?? null;
}

/** Was in einer Leiste gerade fährt — damit ein neuer Tipp von dort weitergeht. */
const laufend = new WeakMap<HTMLElement, () => void>();

/** Wo die Markierung gerade zu SEHEN ist: am fahrenden Strich, sonst am gewählten Reiter. */
function sichtbareStelle(leiste: HTMLElement, aktiv: HTMLElement): Stelle {
  const strich = leiste.querySelector(':scope > [data-unterlinie]');
  if (!strich) return aktiv.getBoundingClientRect();
  const r = strich.getBoundingClientRect();
  const luft = flaechenLuft(leiste) ?? 0;
  return { left: r.left - luft, width: r.width + 2 * luft, bottom: r.bottom + luft };
}

function gleiten(leiste: HTMLElement, von: Stelle, zu: HTMLElement, alt: HTMLElement | null = null): void {
  laufend.get(leiste)?.();
  const s = getComputedStyle(zu);
  const luft = flaechenLuft(leiste);
  const dicke = parseFloat(s.borderBottomWidth) || 0;
  if (!dicke && luft === null) return;
  const a = lageIn(von, leiste);
  const b = lageIn(zu.getBoundingClientRect(), leiste);
  if (!b.breite || !a.breite || (Math.abs(a.links - b.links) < 0.5 && Math.abs(a.breite - b.breite) < 0.5)) return;
  const strich = document.createElement('span');
  strich.setAttribute('data-unterlinie', '');
  strich.setAttribute('aria-hidden', 'true');
  if (luft !== null) {
    const hoehe = zu.getBoundingClientRect().height;
    strich.className = luft ? 'segment-gleiter' : 'tagwahl-gleiter';
    Object.assign(strich.style, {
      left: `${b.links + luft}px`, top: `${b.unten - hoehe + luft}px`,
      width: `${b.breite - 2 * luft}px`, height: `${hoehe - 2 * luft}px`,
    });
  } else Object.assign(strich.style, {
    position: 'absolute', left: `${b.links}px`, top: `${b.unten - dicke}px`, width: `${b.breite}px`, height: `${dicke}px`,
    background: s.borderBottomColor, pointerEvents: 'none', transformOrigin: 'left', zIndex: '1',
  });
  leiste.append(strich);
  // Der alte Reiter zeigt seine Kante nicht mehr, der neue noch nicht: es gibt genau einen Strich.
  alt?.setAttribute('data-unterlinie-weg', '');
  zu.setAttribute('data-unterlinie-weg', '');
  const fahrt = bewegen(
    strich,
    [{ transform: `translateX(${a.links - b.links}px) scaleX(${a.breite / b.breite})` }, { transform: 'none' }],
    { fill: 'forwards' },
  );
  const zeigen = () => {
    alt?.removeAttribute('data-unterlinie-weg');
    zu.removeAttribute('data-unterlinie-weg');
  };
  let rest: ReturnType<typeof setTimeout> | undefined;
  // Abgelöst von der nächsten Fahrt: Strich und Merkmale sofort weg, die neue setzt ihre eigenen.
  laufend.set(leiste, () => {
    clearTimeout(rest);
    if (fahrt) fahrt.onfinish = fahrt.oncancel = null;
    zeigen();
    strich.remove();
    laufend.delete(leiste);
  });
  if (!fahrt) return;
  fahrt.onfinish = fahrt.oncancel = () => {
    zeigen();
    /*
      Die Kante des Reiters blendet mit ihrem eigenen Übergang ein; solange
      deckt der Strich sie genau. Eine Fläche hat keinen: sie steht sofort.
    */
    rest = setTimeout(() => laufend.get(leiste)?.(), luft === null ? DAUER.zustand + 40 : 0);
  };
}

/**
 * Den Beobachter über `wurzel` halten, bis die Rückgabe aufgerufen wird.
 *
 * ZWEI FÄLLE. Meist bleibt die Leiste stehen und nur die Markierung wandert
 * (Attribute). Die Unterreiter dagegen zeichnet der Seitenkopf der jeweiligen
 * Unterseite (`UnterreiterLeiste`): beim Wechsel kommt eine neue Leiste mit
 * denselben Reitern. Dafür merkt sich ein Tipp auf einen Reiter, wo die
 * Markierung gerade stand; erscheint gleich darauf dieselbe Leiste neu, fährt
 * der Strich von dort.
 */
export function unterlinieHalten(wurzel: HTMLElement): () => void {
  if (typeof MutationObserver === 'undefined') return () => undefined;
  const inhalt = auswahlInhalt();
  const tipp = (e: Event) => {
    const reiter = e.target instanceof Element ? e.target.closest('a, button, [role="tab"]') : null;
    const leiste = reiter ? leisteVon(reiter) : null;
    const aktiv = leiste?.querySelector<HTMLElement>(AKTIV);
    // Ein neuer Tipp irgendwo: was sich jetzt ändert, gehört nicht mehr zur vorigen Auswahl.
    inhalt.vergessen();
    gemerkt = leiste && aktiv && leisteVon(aktiv) === leiste
      ? { leiste, kennung: kennung(leiste), platz: [...leiste.children].filter((k) => !k.hasAttribute('data-unterlinie')).indexOf(aktiv), lage: sichtbareStelle(leiste, aktiv), bis: performance.now() + 1500 }
      : null;
    // Eine andere Auswahl tauscht Zeilen aus — das ist kein „diese ging“ und kein „diese ist neu“ (B2, B3).
    if (gemerkt && reiter !== aktiv) seitenwechselRuhe();
  };
  wurzel.addEventListener('click', tipp, true);
  const beobachter = new MutationObserver((eintraege) => {
    const je = new Map<HTMLElement, { von: HTMLElement | null; zu: HTMLElement | null }>();
    for (const e of eintraege) {
      if (e.type === 'childList') {
        if (!gemerkt || performance.now() > gemerkt.bis) continue;
        for (const n of e.addedNodes) {
          if (!(n instanceof HTMLElement)) continue;
          const leiste = wiederkehrendeLeiste(n);
          if (!leiste?.isConnected) continue;
          const zu = leiste.querySelector<HTMLElement>(AKTIV);
          const { lage, platz } = gemerkt;
          gemerkt = null;
          if (!zu || !kannBewegen(leiste)) break;
          const vorher = leiste.children[platz];
          gleiten(leiste, lage, zu);
          // Neu gezeichnete Wörter kennen ihre alte Farbe nicht; der weiche Wechsel braucht sie.
          if (vorher && vorher !== zu) {
            const farben = [getComputedStyle(vorher).color, getComputedStyle(zu).color];
            bewegen(zu, farben.map((color) => ({ color })));
            bewegen(vorher, farben.reverse().map((color) => ({ color })));
          }
          break;
        }
        continue;
      }
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.isConnected) continue;
      const leiste = leisteVon(el);
      if (!leiste) continue;
      if (e.attributeName === 'hidden') continue;
      const jetzt = el.matches(AKTIV);
      const vorher = warAktiv(e);
      if (jetzt === vorher) continue;
      const eintrag = je.get(leiste) ?? { von: null, zu: null };
      if (vorher && !jetzt) eintrag.von = el;
      if (jetzt && !vorher) eintrag.zu = el;
      je.set(leiste, eintrag);
    }
    for (const [leiste, { von, zu }] of je) {
      if (!von || !zu || von === zu) continue;
      inhalt.gewechselt(leiste);
      if (!kannBewegen(leiste)) continue;
      // Gemerkt ist, wo die Markierung beim Tipp zu sehen war; ohne Tipp (Tastatur, Adresse) steht sie, wo sie ist.
      const start = gemerkt?.leiste === leiste ? gemerkt.lage : sichtbareStelle(leiste, von);
      gemerkt = null;
      gleiten(leiste, start, zu, von);
    }
    inhalt.aufbau(eintraege);
  });
  beobachter.observe(wurzel, {
    subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'aria-current', 'aria-selected', 'hidden'],
  });
  return () => {
    beobachter.disconnect();
    wurzel.removeEventListener('click', tipp, true);
  };
}
