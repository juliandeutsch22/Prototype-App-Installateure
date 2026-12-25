import { TAKT_SELEKTOR } from './takt';

/**
 * Bewegung, die erklärt, was gerade passiert ist (Plan 15.11.2026, Abschnitt 4).
 *
 * DREI REGELN, AUS DENEN JEDE BEWEGUNG HIER GEBAUT IST:
 *
 * 1. NUR `transform` UND DECKKRAFT. Der Taktgeber (`takt.ts`) schreibt Abstand
 *    und Polster jedes Blatts und liest sie im nächsten Bild zurück; ein
 *    Übergang auf Abstand, Polster oder Höhe lieferte ihm einen Zwischenwert
 *    (S2). Eine Höhe, die gleitet, maß er obendrein jedes Bild neu — die
 *    Unterkante des Blatts spränge Zelle für Zelle mit. Deshalb ändert sich
 *    das Layout hier immer in EINEM Schritt, und gezeigt wird der Weg dorthin
 *    nur mit `transform` (die Nachbarn rücken „von der alten Stelle“ nach).
 *
 * 2. KEIN BLATT WIRD SENKRECHT VERSCHOBEN. `getBoundingClientRect` zählt
 *    `transform` mit; der Taktgeber misst die Oberkante der Blätter genau so.
 *    Ein Blatt mitten in einer Verschiebung bekäme einen falschen Abstand.
 *    Bewegt wird nur, was IN einem Blatt liegt (Zeilen, Felder, Abschnitte).
 *
 * 3. „BEWEGUNG REDUZIEREN“ HEISST: KEINE. Dann stehen alle Zustände sofort am
 *    Ziel — dasselbe Endbild, nur ohne Weg. Und keine Bewegung hält eine
 *    Eingabe auf: Animationen laufen auf der Darstellung, die Elemente sind
 *    die ganze Zeit bedienbar, und nichts wartet auf ihr Ende.
 */

/**
 * Die Stufen der Linie (`lot-feinschliff.css`) — in Millisekunden für die Web
 * Animations API. Beide Sätze sind gleich (`bewegungStufen.test.ts`).
 *
 * WARUM NICHT KÜRZER (25.12.2026): bis dahin galten 160 ms für einen Zustand
 * und 220 ms für ein Blatt, mit einer Kurve, die im ERSTEN Bild 42 % des Wegs
 * sprang. Im Stromsparmodus zeichnet das iPhone 30 Bilder je Sekunde — von
 * 160 ms blieben zwei sichtbare Schritte (69 %, 93 %), und das ist ein Sprung,
 * keine Bewegung. Mit diesen Stufen und der Feder unten ist auch bei 30
 * Bildern kein Schritt größer als rund ein Drittel des Wegs.
 */
export const DAUER = {
  druck: 100,
  zustand: 240,
  bestaetigt: 260,
  fenster: 340,
  weg: 200,
  meldung: 300,
} as const;

/**
 * `--ease-response`: eine Feder ohne Überschwingen (kritisch gedämpft, wie sie
 * iOS für Segmente, Blätter und Seiten nimmt), als Kurve angenähert: sie
 * nimmt weich Fahrt auf, statt loszuspringen, und setzt sanft auf.
 */
export const EASE = 'cubic-bezier(.26, .3, .16, 1)';

export function bewegungReduziert(): boolean {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    ? false
    : window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Darf und kann hier etwas laufen? Ohne Web Animations (Tests, alte Browser) nicht — der Zustand stimmt trotzdem. */
export function kannBewegen(el: Element | null | undefined): el is HTMLElement {
  return !!el && typeof (el as HTMLElement).animate === 'function' && !bewegungReduziert();
}

/**
 * DIE UHR LÄUFT AB DEM ERSTEN GEZEICHNETEN BILD (25.12.2026).
 *
 * Safari zählt eine Bewegung ab dem Augenblick, in dem sie angelegt wird —
 * nicht ab dem, in dem man sie sieht. Angelegt wird sie aber genau dann, wenn
 * React die neue Seite, die Liste oder das Blatt eben erst eingesetzt hat, und
 * der Aufbau dieses Bilds kostet am Telefon oft länger als die Bewegung
 * selbst: gemessen in WebKit war beim ersten Bild nach dem Wechsel eines
 * Reiters schon alles vorbei (`bewegungen.spec.ts`, „ab dem ersten Bild“).
 * Die Bewegung stand im Code und lief nicht.
 *
 * Darum steht sie still an ihrem Anfang, bis das erste Bild gezeichnet ist.
 * Die Uhr daneben ist nur ein Netz: ein Fenster im Hintergrund zeichnet
 * nichts, und kein Inhalt darf an seinem unsichtbaren Anfang hängen bleiben.
 */
export function abErstemBild(a: Animation | null | undefined): void {
  if (typeof a?.pause !== 'function' || typeof requestAnimationFrame !== 'function') return;
  a.pause();
  const los = () => { if (a.playState === 'paused') a.play(); };
  requestAnimationFrame(() => requestAnimationFrame(los));
  setTimeout(los, 500);
}

/** Verschiebt oder staucht dieser Weg in der Senkrechten — ändert er, was `getBoundingClientRect` als Oberkante meldet? */
const SENKRECHT = /translateY|translate\(|translate3d|scale|matrix/;

/**
 * Eine Bewegung abspielen — oder nichts tun, wo sie nicht laufen darf.
 *
 * REGEL 2 GILT HIER, NICHT BEIM AUFRUFER: was ein Blatt ist oder eines trägt,
 * blendet nur (und fährt höchstens quer). Der Taktgeber misst die Oberkante
 * mit der laufenden Verschiebung; aus 8 px Weg würden 8 px falscher Abstand,
 * und die blieben stehen, weil danach nichts mehr eine neue Messung auslöst.
 * Ein Abbild (`data-geist`) liegt außerhalb des Flusses und verschiebt nichts.
 */
export function bewegen(
  el: Element | null | undefined,
  bilder: Keyframe[] | PropertyIndexedKeyframes,
  optionen: KeyframeAnimationOptions = {},
): Animation | null {
  if (!kannBewegen(el)) return null;
  if (Array.isArray(bilder) && !el.hasAttribute('data-geist') && bilder.some((b) => SENKRECHT.test(String(b.transform ?? ''))) && traegtTakt(el)) {
    bilder = bilder.map((b) => {
      const ohne = { ...b };
      delete ohne.transform;
      return ohne;
    });
    // Nur verschoben, nichts geblendet: dann bleibt es stehen.
    if (!bilder.some((b) => Object.keys(b).some((k) => k !== 'offset' && k !== 'easing'))) return null;
  }
  const a = el.animate(bilder, { duration: DAUER.zustand, easing: EASE, ...optionen });
  abErstemBild(a);
  return a;
}

/**
 * Ein stummes Abbild von etwas, das gerade ging: nicht bedienbar, für die
 * Vorlesehilfe nicht da, ohne Kennungen und Rollen — nichts findet es doppelt.
 */
export function geistVon(el: HTMLElement): HTMLElement {
  const g = el.cloneNode(true) as HTMLElement;
  for (const x of [g, ...g.querySelectorAll('[id], [role], [aria-modal], [aria-live], [autofocus]')]) {
    for (const n of ['id', 'role', 'aria-modal', 'aria-live', 'autofocus']) x.removeAttribute(n);
  }
  g.setAttribute('data-geist', '');
  g.setAttribute('aria-hidden', 'true');
  g.setAttribute('inert', '');
  g.style.pointerEvents = 'none';
  return g;
}

/** Wo eine Bewegung endet: das Blatt, das Fenster — sonst die Inhaltsspalte. */
export function grenzeVon(el: Element): Element | null {
  return el.closest('.karte, [role="dialog"], .blatt-inhalt, .fenster-inhalt, .inhalt');
}

/** Liegt das Element auf dem Takt — ist es ein Blatt oder trägt eines? Dann wird es nicht verschoben (Regel 2). */
export function traegtTakt(el: Element): boolean {
  return el.matches(TAKT_SELEKTOR) || !!el.querySelector(TAKT_SELEKTOR);
}

/**
 * Die Elemente, die nachrücken, wenn sich `el` in der Höhe ändert: seine
 * folgenden Geschwister und die seiner Vorfahren bis zur Grenze (dem Blatt,
 * dem Fenster). Nichts, was selbst ein Blatt ist oder eines trägt.
 */
export function nachfolger(el: Element, grenze: Element | null): HTMLElement[] {
  const funde: HTMLElement[] = [];
  let ebene: Element | null = el;
  while (ebene && ebene !== grenze && ebene.parentElement) {
    for (let n = ebene.nextElementSibling; n; n = n.nextElementSibling) {
      if (!(n instanceof HTMLElement) || traegtTakt(n)) continue;
      const lage = getComputedStyle(n).position;
      if (lage !== 'absolute' && lage !== 'fixed') funde.push(n);
    }
    ebene = ebene.parentElement;
    // Am Blatt endet es: das Blatt selbst und alles neben ihm liegt auf dem Takt.
    if (ebene?.matches(TAKT_SELEKTOR)) break;
  }
  return funde;
}

/** Wo die Elemente gerade stehen (nur die Oberkante zählt). */
export function lagen(els: HTMLElement[]): Map<HTMLElement, number> {
  const m = new Map<HTMLElement, number>();
  for (const el of els) m.set(el, el.getBoundingClientRect().top);
  return m;
}

/**
 * FLIP: das Layout steht schon am Ziel; jedes Element startet optisch an
 * seiner alten Stelle und gleitet in `dauer` an die neue. Nur `transform`.
 */
export function nachruecken(vorher: Map<HTMLElement, number>, dauer: number = DAUER.zustand): void {
  for (const [el, alt] of vorher) {
    if (!el.isConnected) continue;
    const d = alt - el.getBoundingClientRect().top;
    if (Math.abs(d) < 0.5) continue;
    bewegen(el, [{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: dauer });
  }
}
