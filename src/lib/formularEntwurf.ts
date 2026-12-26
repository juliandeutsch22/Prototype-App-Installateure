import { useCallback, useState, type SetStateAction } from 'react';
import { beimNutzerwechsel, speicherNutzer } from './liveSpeicher';

/**
 * DER ENTWURF EINES „NEU“-FENSTERS (D2-B3, E-F11, Durchsicht 23.11.2026).
 *
 * Wer „Neuer Eingang“ zur Hälfte ausgefüllt hatte und neben das Fenster
 * tippte, verlor alles; bei „Neuer Kunde“ stand es beim nächsten Öffnen noch
 * da, ohne dass es jemand sagte. Jetzt überall gleich: der Entwurf bleibt,
 * und das Fenster sagt es (`FormularFenster`).
 *
 * WO ER LIEGT. Im Arbeitsspeicher der App, je Formular (`name`) und Person —
 * er überlebt das Schließen des Fensters und den Wechsel der Seite. NICHT auf
 * dem Gerät: in diesen Fenstern stehen Namen, Anschriften und Telefonnummern
 * von Kunden (Datenschutz). Neu geladen ist er deshalb weg, und beim Wechsel
 * der Person oder des Betriebs auch.
 *
 * `leer` ist der Stand eines frischen Fensters, samt Vorbelegung (der Kunde,
 * bei dem man gerade steht). Nur eine Abweichung davon ist ein Entwurf — wer
 * nichts eingegeben oder alles wieder gelöscht hat, bekommt ein leeres
 * Fenster ohne Hinweis. `verwerfen()` nach dem Speichern, bei „Abbrechen“ und
 * bei „Entwurf verwerfen“.
 */
const entwuerfe = new Map<string, unknown>();
beimNutzerwechsel(() => entwuerfe.clear());

/** Formulardaten sind flach und schlicht — der Text genügt zum Vergleich. */
const gleich = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const schluesselVon = (name: string) => `${speicherNutzer() ?? ''}|${name}`;

/**
 * Derselbe Speicher ohne Hook — für ein Formular, das erst beim Öffnen weiß,
 * welcher Entwurf seiner ist (das Angebot: je Akte, Nachtrag, Fassung, Kopie).
 */
export const entwurfLesen = <T>(name: string) => entwuerfe.get(schluesselVon(name)) as T | undefined;
export const entwurfAblegen = (name: string, wert: unknown) => void entwuerfe.set(schluesselVon(name), wert);
export const entwurfVerwerfen = (name: string) => void entwuerfe.delete(schluesselVon(name));

/**
 * EIN VERSUCH ANZULEGEN: die Kennung, unter der schon gesendet wurde, die
 * dabei vergebene Nummer und `fuer`, wofür (meist der Kunde). Er gehört zum
 * Entwurf — ein zweiter Versuch nach verlorener Antwort trifft denselben
 * Eintrag. ABER NUR FÜR DENSELBEN: baut jemand den liegen gebliebenen Entwurf
 * für einen anderen Kunden um, schriebe dieselbe Kennung den schon angelegten
 * Eintrag des ersten über. Dann beginnt ein neuer.
 */
export interface Versuch { kennung: string; fuer: string; nummer?: string | null }
export function versuchFuer(bisher: Versuch | undefined, fuer: string): Versuch {
  return bisher?.fuer === fuer ? bisher : { kennung: crypto.randomUUID(), fuer };
}

export interface FormularEntwurf<T> {
  wert: T;
  setzen: (neu: SetStateAction<T>) => void;
  /** Weicht der Inhalt vom frischen Fenster ab? */
  geaendert: boolean;
  /** Zurück auf das frische Fenster. */
  verwerfen: () => void;
}

export function useFormularEntwurf<T>(name: string, leer: T): FormularEntwurf<T> {
  const [, neuZeichnen] = useState(0);
  const schluessel = schluesselVon(name);
  const wert = entwuerfe.has(schluessel) ? (entwuerfe.get(schluessel) as T) : leer;

  // Bewusst ohne Zwischenstand in React: der Speicher ist der eine Stand, auch über den Seitenwechsel.
  const setzen = (neu: SetStateAction<T>) => {
    const vorher = entwuerfe.has(schluessel) ? (entwuerfe.get(schluessel) as T) : leer;
    const danach = typeof neu === 'function' ? (neu as (alt: T) => T)(vorher) : neu;
    if (gleich(danach, leer)) entwuerfe.delete(schluessel);
    else entwuerfe.set(schluessel, danach);
    neuZeichnen((n) => n + 1);
  };
  const verwerfen = useCallback(() => {
    entwuerfe.delete(schluessel);
    neuZeichnen((n) => n + 1);
  }, [schluessel]);

  return { wert, setzen, geaendert: entwuerfe.has(schluessel), verwerfen };
}

/**
 * EIN FENSTER FÜR „NEU“ UND „BEARBEITEN“ mit denselben Feldern: beim Anlegen
 * der Entwurf von oben, beim Ändern der gespeicherte Stand als Anfang — dort
 * fragt `FormularFenster` beim Schließen, statt einen zweiten Stand zu
 * behalten. Der Baustein lebt je Öffnen (`key`): der Anfang gilt bis zum
 * Schließen, auch wenn die Akte dahinter neu lädt.
 */
export function useFensterEntwurf<T>(name: string, start: T, neu: boolean): FormularEntwurf<T> {
  const entwurf = useFormularEntwurf(name, start);
  const [anfang] = useState(start);
  const [wert, setWert] = useState(start);
  return neu ? entwurf : { wert, setzen: setWert, geaendert: !gleich(anfang, wert), verwerfen: () => setWert(anfang) };
}
