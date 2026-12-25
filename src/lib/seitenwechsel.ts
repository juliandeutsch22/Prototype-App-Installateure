import { DAUER, bewegen } from './bewegung';
import { wiederkehrendeLeiste } from './unterlinie';
import type { seitenRichtung } from './seitenrichtung';

/**
 * DIE NEUE SEITE KOMMT (Analyse 10.10.2026, B12 vom 15.11.2026, V11 vom
 * 25.12.2026). Vor dem Zeichnen am bestehenden Inhalt gestartet, nicht über
 * einen neuen `key` — der baute die Seite neu auf und nähme einer Ansicht, die
 * selbst den Pfad wechselt (Angebot nach dem Speichern), ihren Zustand.
 *
 * LISTE → AKTE VON RECHTS, ZURÜCK VON LINKS. Die Akte schiebt sich ein Stück
 * von rechts herein, die Liste kommt beim Zurückgehen von links — wie am
 * iPhone. Ein Stück (3 rem) und mit Einblenden, nicht über die ganze Breite:
 * die alte Seite ist schon weg (kein Abbild — das verlöre Eingaben auf der
 * neuen Seite während der Bewegung), und eine ganze Breite vor leerem Grund
 * sähe aus wie ein Ladefehler. Solange die Seite gleitet, ist `.inhalt`
 * Bezugsrahmen für alles Feste darin (transform); die schwebende Hauptaktion
 * wartet das ab (`data-seitenwechsel`, lot-bewegung.css).
 *
 * EIN REITER DESSELBEN BEREICHS IST KEINE NEUE SEITE FÜR DAS AUGE. Seit V11
 * hat jeder Reiter („Rechnungen“, „Kontoauszug“) seine eigene Adresse und
 * zeichnet Kopf und Leiste neu. Blendete die ganze Seite ein, war die
 * Reiterleiste jedes Mal kurz weg — und der Strich, der zum neuen Reiter
 * gleitet, fuhr unsichtbar: gemessen stand er bei 41, 69 und 85 % seines Wegs,
 * als die Seite 17, 32 und 46 % Deckkraft hatte. Zu sehen war ein Blitz und
 * ein Strich, der schon da ist. Deshalb bleiben Ortszeile, Leiste und die
 * schwebende Hauptaktion stehen; es blendet ein, was wechselt.
 *
 * Alles andere blendet als Ganzes ein. Nichts bei „Bewegung reduzieren“.
 */

/** Was beim Reiterwechsel an seinem Platz bleibt (oder selbst kommt, wie `.daumen`). */
const BLEIBT = '.seitenkopf-ort, .daumen';

/**
 * Die Leiste, die auf beiden Seiten steht: die eben angetippte (auch ein
 * Segment, das die Adresse wechselt: „Tag | Woche“ der Planung) oder — beim
 * Zurückgehen ohne Tipp — die Reiter, von denen `von` einer war.
 */
function gemeinsameLeiste(seite: HTMLElement, von: string): HTMLElement | null {
  const wieder = wiederkehrendeLeiste(seite);
  if (wieder) return wieder;
  for (const leiste of seite.querySelectorAll<HTMLElement>('.reiterleiste')) {
    for (const a of leiste.querySelectorAll('a')) if (a.pathname === von) return leiste;
  }
  return null;
}

/** Alles auf der Seite außer der Leiste, dem Bleibenden und deren Vorfahren — so grob wie möglich. */
function wechselnde(ab: Element, leiste: HTMLElement): HTMLElement[] {
  return [...ab.children].flatMap((k) => {
    if (!(k instanceof HTMLElement) || k === leiste || k.matches(BLEIBT)) return [];
    return k.contains(leiste) || k.querySelector(BLEIBT) ? wechselnde(k, leiste) : [k];
  });
}

export function seitenwechselZeigen(seite: HTMLElement, von: string, richtung: ReturnType<typeof seitenRichtung>): void {
  if (richtung === 'weiter') return;
  if (richtung === 'quer') {
    const leiste = gemeinsameLeiste(seite, von);
    for (const el of leiste ? wechselnde(seite, leiste) : [seite]) bewegen(el, [{ opacity: 0 }, { opacity: 1 }]);
    return;
  }
  const fahrt = bewegen(
    seite,
    [{ opacity: 0, transform: `translateX(${richtung === 'tiefer' ? '' : '-'}3rem)` }, { opacity: 1, transform: 'none' }],
    { duration: DAUER.fenster },
  );
  if (!fahrt) return;
  seite.setAttribute('data-seitenwechsel', '');
  fahrt.onfinish = fahrt.oncancel = () => seite.removeAttribute('data-seitenwechsel');
}
