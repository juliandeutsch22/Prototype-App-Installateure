import type { KeyboardEvent } from 'react';

const SCHRITT: Record<string, [zeile: number, spalte: number]> = {
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
};

/**
 * DIE PFEILTASTEN IM WOCHENRASTER (D4-C2, Durchsicht 23.11.2026): ← → ein Tag,
 * ↑ ↓ eine Zeile, Pos1 und Ende an den Anfang und das Ende der Woche. Zeilen
 * ohne diese Zelle (die Köpfe der Gruppen) und Zellen, in denen nichts zu tun
 * ist, werden übersprungen.
 *
 * Der Fokus kommt auf den Knopf der Zelle, der den Tag und den Stand nennt;
 * von dort führt Tab in ihre Einsätze und deren Leiste. In der Leiste gehen
 * ← → von Knopf zu Knopf, wie in jeder `toolbar`.
 */
export function rasterTasten(e: KeyboardEvent<HTMLElement>): void {
  // Alt kopiert beim Ziehen, Strg und Umschalt gehören dem Browser.
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const auf = e.target as HTMLElement;
  const zu = (ziel: HTMLElement | null | undefined) => {
    e.preventDefault();
    ziel?.focus();
  };

  const leiste = auf.closest('[role="toolbar"]');
  if (leiste && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const knoepfe = [...leiste.querySelectorAll('button')];
    const jetzt = knoepfe.indexOf(auf as HTMLButtonElement);
    return zu(knoepfe[(jetzt + SCHRITT[e.key][1] + knoepfe.length) % knoepfe.length]);
  }

  const zelle = auf.closest('td');
  const zeile = zelle?.parentElement as HTMLTableRowElement | null | undefined;
  // Die erste Zelle ist der Kopf einer Gruppe — er hat keinen Tag.
  if (!zelle || !zeile || zelle.cellIndex === 0) return;
  const ziel = (z: Element | null | undefined, spalte: number) =>
    (z as HTMLTableRowElement | null)?.cells?.[spalte]?.querySelector<HTMLElement>('.zelle-planen, button') ?? null;

  if (e.key === 'Home' || e.key === 'End') {
    const spalten = [...zeile.cells].map((_, i) => i).slice(1);
    if (e.key === 'End') spalten.reverse();
    return zu(spalten.map((i) => ziel(zeile, i)).find(Boolean));
  }
  const schritt = SCHRITT[e.key];
  if (!schritt) return;
  if (schritt[1] !== 0) {
    for (let i = zelle.cellIndex + schritt[1]; i > 0 && i < zeile.cells.length; i += schritt[1]) {
      const z = ziel(zeile, i);
      if (z) return zu(z);
    }
    return zu(null);
  }
  const nachbar = (z: Element) => (schritt[0] > 0 ? z.nextElementSibling : z.previousElementSibling);
  for (let z = nachbar(zeile); z; z = nachbar(z)) {
    const gefunden = ziel(z, zelle.cellIndex);
    if (gefunden) return zu(gefunden);
  }
  zu(null);
}
