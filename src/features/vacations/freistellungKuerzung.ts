import type { AppUser } from '@/types';
import { kuerzungsVorschlag } from '@shared/urlaubAliquot';
import type { Jahresbeginn } from '@shared/urlaubsjahr';
import { DEFAULT_VACATION_DAYS } from '@/lib/db/benutzerVorgaben';
import { tageZahl, urlaubsanspruchIm, urlaubsJahrVon } from '@/lib/time';
import { leseZahl } from '@/lib/zahl';

/*
  Rechnen und Texte, die das Bestätigen eines Antrags und das Eintragen für
  jemanden (Z-9) gemeinsam haben.
*/

/** Was ein Bestätigen im Zeitkonto bewirkt hat, in einem Satz. */
export function ergebnis(e: { angelegt: number; uebersprungen: number; entfernt: number; alsUrlaub?: number }): string {
  const teile: string[] = [];
  if (e.angelegt) {
    teile.push(`${e.angelegt} ${e.angelegt === 1 ? 'Tag' : 'Tage'} eingetragen${
      e.alsUrlaub ? `, davon ${e.alsUrlaub} als Urlaub` : ''}`);
  }
  if (e.entfernt) teile.push(`${e.entfernt} ${e.entfernt === 1 ? 'Tag' : 'Tage'} entfernt`);
  if (e.uebersprungen) teile.push(`${e.uebersprungen} übersprungen (dort war schon gebucht)`);
  return teile.join(', ');
}

export interface Kuerzungszeile {
  urlaubsjahr: number;
  kalendertage: number;
  tage: string;
  an: boolean;
}

/** Der Vorschlag zur Kürzung des Anspruchs bei unbezahltem Urlaub, je Urlaubsjahr eine Zeile. */
export function kuerzungVorschlag(person: AppUser | undefined, von: string, bis: string, jahresbeginn: Jahresbeginn = '01-01'): Kuerzungszeile[] {
  // Der Anspruch des Urlaubsjahres, in dem die Freistellung beginnt (Z3), nicht der von heute.
  const jahresanspruch = person ? urlaubsanspruchIm(person, urlaubsJahrVon(von, jahresbeginn)) : DEFAULT_VACATION_DAYS;
  return kuerzungsVorschlag(jahresanspruch, von, bis, jahresbeginn).map((t) => ({
    urlaubsjahr: t.urlaubsjahr,
    kalendertage: t.kalendertage,
    tage: tageZahl(t.tage),
    an: true,
  }));
}

/** Die gewählten Kürzungen als Zahlen — oder der Satz, was daran nicht stimmt. */
export function kuerzungLesen(zeilen: readonly Kuerzungszeile[]): Array<{ urlaubsjahr: number; tage: number }> | string {
  const k: Array<{ urlaubsjahr: number; tage: number }> = [];
  for (const z of zeilen.filter((x) => x.an)) {
    const g = leseZahl(z.tage);
    if (g.fehler || g.wert === null || g.wert <= 0) return `Die Kürzung für ${z.urlaubsjahr} ist keine gültige Zahl.`;
    k.push({ urlaubsjahr: z.urlaubsjahr, tage: Math.round(g.wert * 100) / 100 });
  }
  return k;
}
