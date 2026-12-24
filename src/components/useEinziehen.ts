import { Children, isValidElement, useEffect, type ReactNode, type RefObject } from 'react';

/**
 * DIE HAUPTAKTION WARTET BEIM ROLLEN IM DAUMENBEREICH (B9; V11, 24.12.2026).
 *
 * Am Handy steht das Neue als Plus oben rechts im Seitenkopf, wie am iPhone
 * üblich. Vorher schwebte es dort, wo man liest: „Neue Baustelle“ lag mit
 * 146 × 48 px über Adresse, Telefon und Betrag, kaum dass die Seite offen
 * war. Rollt der Seitenkopf aus dem Bild, kommt derselbe Knopf als 48-px-
 * Kreis unten rechts wieder — erreichbar mit dem Daumen, ohne zurückzurollen.
 *
 * Es bleibt die ganze Zeit eine Schaltfläche mit einem Namen; nur ihre Lage
 * wechselt (`data-eingezogen`, Stil in `lot-bewegung.css`). Der Platz im
 * Kopf bleibt dabei stehen, sonst spränge die Seite unter dem Finger.
 */
export function useEinziehen(ref: RefObject<HTMLElement>, einziehbar: boolean): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !einziehbar || typeof IntersectionObserver === 'undefined') return;
    const kopf = document.querySelector('.kopfzeile');
    const oben = kopf ? Math.round(kopf.getBoundingClientRect().height) : 0;
    const beobachter = new IntersectionObserver((staende) => {
      // Der letzte Stand zählt: der Browser liefert gesammelt, ältester zuerst (wie `useKopfTitel`).
      const e = staende[staende.length - 1];
      el.toggleAttribute('data-eingezogen', !e.isIntersecting && e.boundingClientRect.top < oben);
    }, { rootMargin: `-${oben}px 0px 0px 0px` });
    beobachter.observe(el);
    return () => {
      beobachter.disconnect();
      el.removeAttribute('data-eingezogen');
    };
  }, [ref, einziehbar]);
}

/** Der sichtbare Text eines Bausteins (Knopf mit Beschriftung) — ohne ihn zu zeichnen. */
function textVon(knoten: ReactNode): string {
  if (typeof knoten === 'string' || typeof knoten === 'number') return String(knoten);
  if (Array.isArray(knoten)) return knoten.map(textVon).join('');
  if (isValidElement<{ children?: ReactNode }>(knoten)) return Children.toArray(knoten.props.children).map(textVon).join('');
  return '';
}

/**
 * Welches Symbol für die Hauptaktion stehen kann, aus ihrer Beschriftung:
 * alles, was etwas Neues anlegt, ist das Plus — „Neu …“ (Neue Rechnung,
 * Neuer Kunde), seit E95 auch „… planen“, „… anlegen“, „… erfassen“ und
 * „Antrag stellen“ („Einsatz planen“ zog sich in der Einsatzplanung nicht
 * zusammen). Andere Aktionen („Wareneingang“, „Abweichungen buchen“,
 * „Bearbeiten“) haben kein Zeichen, das sie ohne Wort trüge — sie stehen am
 * Handy mit ihrem Wort unter dem Titel.
 */
export function aktionSymbol(aktion: ReactNode): 'plus' | null {
  const text = textVon(aktion).trim();
  return /^Neu(e|er|es)\s\S/.test(text) || /^\S.*\s(planen|anlegen|erfassen)$/.test(text) || text === 'Antrag stellen' ? 'plus' : null;
}
