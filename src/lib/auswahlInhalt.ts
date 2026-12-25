import { bewegen, kannBewegen } from './bewegung';

/**
 * WAS UNTER EINER AUSWAHL WECHSELT, BLENDET EIN (Rückmeldung 25.12.2026:
 * „auch der Übergang bei diesen Elementen wirkt sehr statisch“).
 *
 * „Laufend | Erledigt | Alle“, die Reiter einer Akte, der Tag im Wochenplan:
 * die Markierung glitt, die Liste darunter stand im selben Bild schon anders
 * da. Jetzt blendet genau das ein, was sich durch den Tipp geändert hat —
 * auch, wenn die Daten erst einen Augenblick später kommen.
 *
 * WAS SICH GEÄNDERT HAT, SAGT DAS DOKUMENT SELBST. Keine Seite nennt ihre
 * Liste: gesucht wird, was nach der Auswahl (im selben Fenster, auf derselben
 * Seite) neue oder andere Kinder bekam oder von `hidden` befreit wurde. So
 * blendet in einem Formular nur das Feld ein, das eine Wahl hervorholt, und
 * nicht das ganze Formular; ändert sich nichts, bewegt sich nichts.
 *
 * Nur Deckkraft: Listen und Bereiche sind oder tragen Blätter, und die
 * werden nicht verschoben (`bewegung.ts`, Regel 2).
 */

/** So lange gilt eine Änderung noch als Folge des Tipps (Daten aus dem Netz). Ein neuer Tipp beendet es sofort. */
const FOLGE_MS = 1500;

export function auswahlInhalt() {
  let warten: { leiste: HTMLElement; bis: number; fertig: WeakSet<Element> } | null = null;

  /** Steht das Element nach der Auswahl — im selben Fenster oder auf derselben Seite? */
  const folgt = (el: Element): boolean => {
    const { leiste } = warten!;
    return !!leiste.closest('[role="dialog"], .inhalt')?.contains(el)
      && !!(leiste.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
      && !leiste.contains(el);
  };

  return {
    /** In `leiste` ist die Markierung eben gewandert. */
    gewechselt(leiste: HTMLElement): void {
      warten = { leiste, bis: performance.now() + FOLGE_MS, fertig: new WeakSet() };
    },
    vergessen(): void {
      warten = null;
    },
    aufbau(eintraege: MutationRecord[]): void {
      if (!warten) return;
      if (!warten.leiste.isConnected || performance.now() > warten.bis) {
        warten = null;
        return;
      }
      if (!kannBewegen(warten.leiste)) return;
      const ziele = new Set<HTMLElement>();
      const merken = (n: Node) => {
        if (n instanceof HTMLElement && n.isConnected && !n.hasAttribute('data-geist') && folgt(n)) ziele.add(n);
      };
      for (const e of eintraege) {
        const el = e.target;
        if (!(el instanceof HTMLElement) || !el.isConnected) continue;
        if (e.type === 'attributes') {
          if (e.attributeName === 'hidden' && e.oldValue !== null && !el.hidden) merken(el);
          continue;
        }
        const andere = [...e.addedNodes, ...e.removedNodes].some((n) => n instanceof HTMLElement && !n.hasAttribute('data-geist') && !n.hasAttribute('data-unterlinie'));
        if (!andere) continue;
        // Der gemeinsame Rahmen von Auswahl und Inhalt bleibt stehen; darin blendet nur das Neue ein.
        if (el.contains(warten.leiste)) e.addedNodes.forEach(merken);
        else merken(el);
      }
      for (const z of ziele) {
        if (warten.fertig.has(z)) continue;
        warten.fertig.add(z);
        // Liegt es in etwas, das selbst einblendet, blendete es doppelt.
        if ([...ziele].some((x) => x !== z && x.contains(z))) continue;
        bewegen(z, [{ opacity: 0 }, { opacity: 1 }]);
      }
    },
  };
}
