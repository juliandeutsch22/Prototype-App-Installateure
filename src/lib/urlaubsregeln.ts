import type { AppUser, Company, UrlaubHinweis } from '@/types';
import { tagesAnteil, urlaubsTage as urlaubsTageShared } from '@shared/feiertage';
import type { Jahresbeginn } from '@shared/urlaubsjahr';
import {
  JAHRESBEGINN_VORGABE, urlaubsJahrVon, urlaubsTage, VERJAEHRUNG_JAHRE,
  type UebertragRegel, type Urlaubseinstellung, type UrlaubsPosten, type UrlaubsStand,
} from './time';

/*
 * Urlaubsjahr, Verjährung und die Verteilung eines Antrags — was nur die
 * Ansichten zum Urlaub brauchen. Eine eigene Datei, weil `time.ts` beim Start
 * geladen wird und dort jede Zeile zählt.
 */

/** Rechnet der Betrieb heute mit dem Arbeitsjahr je Person? */
export function istArbeitsjahr(betrieb: Pick<Company, 'urlaubsjahrVerlauf'> | null | undefined): boolean {
  return betrieb?.urlaubsjahrVerlauf?.slice(-1)[0]?.art === 'arbeitsjahr';
}

/** Dieselbe Regel, mit den Hinweisen vor der Verjährung, die die Person bekommen hat. */
export function mitHinweisen(
  regel: UebertragRegel,
  hinweise: ReadonlyArray<Pick<UrlaubHinweis, 'urlaubsjahr' | 'rechtzeitig'>>,
): UebertragRegel {
  return { ...regel, hinweise: [...new Set(hinweise.filter((h) => h.rechtzeitig).map((h) => h.urlaubsjahr))] };
}

/** Alter Urlaub, der dem Gesetz nach verjährt wäre — bestehen geblieben, weil der rechtzeitige Hinweis fehlt. */
export function nichtVerjaehrt(stand: Pick<UrlaubsStand, 'jahrgaenge'>, jahr: number): Array<{ jahr: number; offen: number }> {
  return stand.jahrgaenge.filter((g) => g.jahr < jahr - VERJAEHRUNG_JAHRE && g.offen > 0);
}

/**
 * Der Tag, bis zu dem der Betrieb alten Urlaub verbraucht haben möchte —
 * der nächste ab `heute`. Er zieht nichts ab. Beim Arbeitsjahr je Person gibt
 * es ihn nicht: dort hat jede Person ihr eigenes Jahr.
 */
export function erinnerungstag(betrieb: Urlaubseinstellung | null | undefined, heute: string): string | null {
  if (betrieb?.urlaubUebertrag !== 'stichtag' || !betrieb.urlaubStichtag || istArbeitsjahr(betrieb)) return null;
  const jahr = Number(heute.slice(0, 4));
  return `${heute.slice(5, 10) <= betrieb.urlaubStichtag ? jahr : jahr + 1}-${betrieb.urlaubStichtag}`;
}

/**
 * EIN ANTRAG, VERTEILT AUF DIE URLAUBSJAHRE, IN DIE SEINE TAGE FALLEN
 * (Testbericht 30.09.2026, H3).
 *
 * Ein Betriebsurlaub vom 24.12. bis 10.01. hat seine Tage in zwei Jahren.
 * Als ein Posten mit dem Beginn als Datum zählte er ganz zum alten Jahr: die
 * Urlaubsseite zog alle 8 Tage 2026 ab, Lohn-CSV und Mitarbeiterübersicht —
 * die je gebuchtem Tag zählen — richtig nur 4. Zwei Zahlen für dieselbe
 * Frage, und bei einem Eintritt im November ein negativer Rest.
 *
 * DIE FESTGEHALTENE TAGESZAHL BLEIBT DIE SUMME. Sie ist beim Genehmigen
 * gerechnet und soll sich nicht ändern, wenn später die Arbeitstage der
 * Person anders gesetzt werden (siehe `Vacation.tage`). Verteilt wird
 * deshalb so: jedes spätere Jahr bekommt die Tage, die heute in ihm liegen;
 * das Jahr des Beginns bekommt den Rest. Liegt ein Antrag in einem Jahr,
 * kommt genau ein Posten heraus, wie bisher.
 *
 * GEZÄHLT WERDEN DIE GEBUCHTEN TAGE (Prüfung 24.12.2026). Nach dem Kalender
 * verteilt, zählten im Jänner krank gewordene Tage weiter zum neuen Jahr und
 * die im Dezember tatsächlich verbrauchten zu keinem.
 */
export function antragNachUrlaubsjahr(
  antrag: UrlaubsAntrag,
  /*
    Die Arbeitstage — als feste Liste wie bisher, oder als Person: dann zählt
    jeder Tag mit den Arbeitstagen, die an ihm gelten (Durchsicht 15.11.2026,
    Z3b). Wer über den Jahreswechsel Urlaub hat und ab Jänner vier statt fünf
    Tage arbeitet, bekäme sonst dem neuen Jahr Tage zugeteilt, die dort keine
    Arbeitstage sind.
  */
  workDays: number[] | undefined | (Pick<AppUser, 'workDays'> & Partial<Pick<AppUser, 'arbeitszeitVerlauf' | 'weeklyTargetHours' | 'tagessoll'>>),
  halbeTage: boolean,
  beginn: Jahresbeginn = JAHRESBEGINN_VORGABE,
  /** Ein Schnitt innerhalb des Jahres: ab diesem Tag wird getrennt gezählt (Umrechnung beim Wechsel der Arbeitstage). */
  schnitt: string | null = null,
): UrlaubsPosten[] {
  const tage = Number(antrag.tage) || 0;
  const bis = antrag.bis || antrag.von;
  const abschnittVon = (iso: string) => `${urlaubsJahrVon(iso, beginn)}${schnitt && iso >= schnitt ? ' danach' : ''}`;
  const ersterAbschnitt = abschnittVon(antrag.von);
  if (abschnittVon(bis) === ersterAbschnitt) return [{ von: antrag.von, tage }];

  const spaeter = new Map<string, { von: string; tage: number }>();
  const zuteilen = (von: string, anteil: number) => {
    const abschnitt = abschnittVon(von);
    if (abschnitt === ersterAbschnitt) return;
    const bisher = spaeter.get(abschnitt);
    if (bisher) bisher.tage += anteil;
    else spaeter.set(abschnitt, { von, tage: anteil });
  };
  if (antrag.gebucht?.length) {
    for (const p of antrag.gebucht) zuteilen(p.von, p.tage);
  } else {
    // In Krankenstand umgewandelte Tage stehen nicht mehr in `tage` — sie dürfen auch kein Jahr belasten.
    const krank = new Set((antrag.krankTage ?? []).map((k) => k.tag));
    const tageImAntrag = Array.isArray(workDays) || workDays === undefined
      ? urlaubsTageShared(workDays, antrag.von, bis)
      : urlaubsTage(workDays, antrag.von, bis);
    for (const t of tageImAntrag) if (!krank.has(t)) zuteilen(t, tagesAnteil(t, halbeTage));
  }
  const teile = [...spaeter.values()];
  const spaeterSumme = teile.reduce((s, p) => s + p.tage, 0);
  /*
    Mehr Tage in den späteren Jahren als der Antrag insgesamt hat, gibt es
    nur, wenn die Arbeitstage seither mehr geworden sind. Dann wird im
    Verhältnis gekürzt — die Summe bleibt die genehmigte.
  */
  const faktor = spaeterSumme > tage && spaeterSumme > 0 ? tage / spaeterSumme : 1;
  const gekuerzt = teile.map((p) => ({ von: p.von, tage: Math.round(p.tage * faktor * 100) / 100 }));
  const rest = Math.round((tage - gekuerzt.reduce((s, p) => s + p.tage, 0)) * 100) / 100;
  return [{ von: antrag.von, tage: rest }, ...gekuerzt].filter((p) => p.tage > 0);
}

/** Ein Antrag, so weit seine Verteilung ihn braucht. */
export interface UrlaubsAntrag {
  von: string;
  bis?: string | null;
  tage: number;
  /** Wegen Krankheit umgewandelte Tage (§ 5 UrlG) — in `tage` nicht mehr enthalten. */
  krankTage?: ReadonlyArray<{ tag: string }> | null;
  /**
   * Was tatsächlich gebucht ist, je Abschnitt (`urlaub_teile` in der
   * Datenbank). Nur dort steht, welche Tage beim Genehmigen übersprungen
   * wurden, weil an ihnen schon etwas gebucht war.
   */
  gebucht?: readonly UrlaubsPosten[] | null;
}
