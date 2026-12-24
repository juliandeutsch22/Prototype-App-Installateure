import { useEffect, useRef } from 'react';

/**
 * DER GEWÄHLTE REITER BLEIBT IM BILD — für jede Reiterleiste der App.
 *
 * Am Telefon laufen Reiterleisten seitlich und zeigen keine Scrollleiste
 * (index.css, `.reiterleiste`). Steht der gewählte Reiter außerhalb, sieht
 * niemand, wo er gerade ist. Deshalb wird er beim Öffnen und bei jedem
 * Wechsel ganz ins Bild geholt.
 *
 * NUR DIE LEISTE ROLLT, NIE DIE SEITE. Bis 03.10.2026 stand hier
 * `scrollIntoView({ inline: 'nearest', block: 'nearest' })`. Das rollt jeden
 * rollbaren Vorfahren mit — auch das Dokument. Gemeldet am 03.10.2026 aus
 * der Startbildschirm-App am iPhone: nach „Planung“ standen an der Kopfleiste
 * links und rechts dunkle Ecken, bis ein Reiter der unteren Leiste die Seite
 * wieder nach oben setzte. „Planung“ ist der einzige Reiter dieser Leiste mit
 * Unterreitern, und dieser Aufruf war das Einzige, das nur dort lief. Jetzt
 * wird nur `scrollLeft` der Leiste gesetzt, so weit wie nötig — dasselbe, was
 * `inline: 'nearest'` wollte, ohne die Seite anzufassen.
 *
 * Gesucht wird der Reiter mit `aria-selected="true"` (Reiter als Knöpfe)
 * oder `aria-current="page"` (Reiter als Links, siehe Unterreiter).
 */
export function useReiterImBild<T extends HTMLElement>(gewaehlt: unknown) {
  const leiste = useRef<T>(null);
  /** Hat jemand die Leiste selbst gerollt, bleibt sie, wo sie ist. */
  const selbstGerollt = useRef(false);
  useEffect(() => {
    selbstGerollt.current = false;
    holen(leiste.current);
    randMerken(leiste.current);
  }, [gewaehlt]);

  /*
    UND DIE LEISTE SAGT, DASS SIE WEITERGEHT (Nachtest 01.10.2026, U16): am
    Telefon war „Sätze und Kosten“ am rechten Rand abgeschnitten, ohne
    Hinweis, dass man wischen kann. Steht rechts (oder links) noch etwas,
    trägt die Leiste `data-mehr-rechts` (bzw. `-links`), und die Kante läuft
    dort weich aus (index.css).
  */
  useEffect(() => {
    const el = leiste.current;
    if (!el) return;
    const merken = () => randMerken(el);
    merken();
    el.addEventListener('scroll', merken, { passive: true });
    window.addEventListener('resize', merken);
    /*
      NOCH EINMAL, WENN DIE SCHRIFT DA IST (24.12.2026). Bis dahin steht eine
      breitere Ersatzschrift; kam DM Sans danach, hatten alle Reiter Platz,
      und die Leiste blendete trotzdem aus, als ginge es weiter.
    */
    const breiter = () => {
      if (!selbstGerollt.current) holen(el);
      merken();
    };
    document.fonts?.addEventListener?.('loadingdone', breiter);
    /*
      UND WENN EIN REITER BREITER WIRD (24.12.2026): die Zahlen („Anforderungen
      2“) kommen nach dem Öffnen und schoben den gewählten letzten Reiter
      wieder halb hinaus.
    */
    const groesse = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(breiter);
    for (const k of Array.from(el.children)) if (!k.hasAttribute('data-unterlinie')) groesse?.observe(k);
    const selbst = () => { selbstGerollt.current = true; };
    el.addEventListener('pointerdown', selbst, { passive: true });
    el.addEventListener('wheel', selbst, { passive: true });
    return () => {
      groesse?.disconnect();
      el.removeEventListener('pointerdown', selbst);
      el.removeEventListener('wheel', selbst);
      document.fonts?.removeEventListener?.('loadingdone', breiter);
      el.removeEventListener('scroll', merken);
      window.removeEventListener('resize', merken);
    };
  }, []);
  return leiste;
}

/** Den Reiter in der Leiste sichtbar machen — nur die Leiste rollt. */
export function insBild(leiste: HTMLElement, reiter: HTMLElement): void {
  const l = leiste.getBoundingClientRect();
  const r = reiter.getBoundingClientRect();
  if (r.left < l.left) leiste.scrollLeft -= l.left - r.left;
  else if (r.right > l.right) leiste.scrollLeft += r.right - l.right;
}

/** Den gewählten Reiter ins Bild holen — und aus dem Rand heraus, der ausläuft, solange dahinter noch etwas kommt. */
function holen(el: HTMLElement | null): void {
  const reiter = el?.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]');
  if (!el || !reiter) return;
  insBild(el, reiter);
  const l = el.getBoundingClientRect();
  const r = reiter.getBoundingClientRect();
  const rand = l.width * AUSLAUF;
  if (el.scrollWidth - el.clientWidth - el.scrollLeft > 2 && r.right > l.right - rand) el.scrollLeft += Math.min(r.right - l.right + rand, r.left - l.left);
  else if (el.scrollLeft > 2 && r.left < l.left + rand) el.scrollLeft -= Math.min(l.left + rand - r.left, l.right - r.right);
}

/** Der Teil der Leiste, auf dem sie mindestens ausläuft. */
const AUSLAUF = 0.12;

/*
  KEIN HALBES WORT AM RAND (D6, E86). Die Kante lief auf den letzten 12 %
  aus — „Sätz“ stand davor noch satt da, abgeschnitten mitten im Wort. Jetzt
  beginnt das Ausblenden dort, wo der erste angeschnittene Reiter beginnt:
  was satt steht, steht ganz da, und was blass wird, sagt „hier geht es
  weiter“. Links ebenso, bis zum Ende des letzten angeschnittenen.
*/
function randMerken(el: HTMLElement | null): void {
  if (!el) return;
  const rechts = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
  const links = el.scrollLeft > 2;
  if (rechts) el.setAttribute('data-mehr-rechts', '');
  else el.removeAttribute('data-mehr-rechts');
  if (links) el.setAttribute('data-mehr-links', '');
  else el.removeAttribute('data-mehr-links');
  const l = el.getBoundingClientRect();
  if (!l.width) return;
  // Ohne den Strich, der beim Wechsel kurz über der Leiste fährt (B5, `lib/unterlinie.ts`).
  const reiter = (Array.from(el.children) as HTMLElement[]).filter((k) => !k.hasAttribute('data-unterlinie'));
  const angeschnittenRechts = rechts ? reiter.find((r) => r.getBoundingClientRect().right > l.right + 1) : undefined;
  const angeschnittenLinks = links ? [...reiter].reverse().find((r) => r.getBoundingClientRect().left < l.left - 1) : undefined;
  const anteil = (px: number) => `${Math.min(100, Math.max(0, Math.round((px / l.width) * 100)))}%`;
  // Höchstens bis 88 %: beginnt der nächste Reiter genau hinter dem Rand, liefe sonst nichts aus, und der letzte sichtbare sähe wie das Ende aus.
  if (angeschnittenRechts) el.style.setProperty('--mehr-ab', anteil(Math.min(angeschnittenRechts.getBoundingClientRect().left - l.left, l.width * (1 - AUSLAUF))));
  else el.style.removeProperty('--mehr-ab');
  if (angeschnittenLinks) el.style.setProperty('--mehr-bis', anteil(Math.max(angeschnittenLinks.getBoundingClientRect().right - l.left, l.width * AUSLAUF)));
  else el.style.removeProperty('--mehr-bis');
}
