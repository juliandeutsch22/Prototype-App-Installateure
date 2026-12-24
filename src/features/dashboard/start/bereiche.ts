/*
  DAS WENIGE, WAS AUCH AUSSERHALB DER STARTSEITE GILT. Die Zeile der laufenden
  Zeit steht auf jeder Seite und fragt nur, ob der Bereich „Arbeitstag“
  ausgeblendet ist. Stünde das in `einrichtung.ts`, lüde jedes Telefon vor dem
  ersten Bild auch alle Themen und Namen des Bogens „Startseite anpassen“.
*/

/** Die gespeicherte Wahl (`startseite_wahl.wahl`). Fehlt `kennzahlen`, gilt die Vorgabe der Rolle. */
export interface StartWahl {
  kennzahlen?: string[];
  aus?: string[];
}

/*
  DIE BEREICHE AUSSER „ZU ERLEDIGEN“. Der Schlüssel steht wie die Themen in
  `aus`; das Vorzeichen `bereich-` hält beide auseinander.
*/
export const BEREICH_ARBEITSTAG = 'bereich-arbeitstag';
export const BEREICH_TAG = 'bereich-tag';

/** Ist der Bereich oder das Thema ausgeblendet? */
export function ausgeblendet(wahl: StartWahl | null | undefined, key: string): boolean {
  return !!wahl?.aus?.includes(key);
}
