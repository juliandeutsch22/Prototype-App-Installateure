import type { AppUser, ArbeitszeitAbschnitt, Company, TimeEntry, UrlaubHinweis } from '@/types';
import { fuehrtZeitkonto } from './permissions';
import { anpassungGehoertDazu, sollAbschnitte, vorigerAustritt, zwischenDiensten } from './dienst';
import { budgetArt } from './einstufung';
/*
  DIE VORGABE FÜR URLAUBSTAGE KOMMT AUS EINER QUELLE, NICHT AUS ZWEIEN.

  In `benutzerVorgaben.ts` stand dazu der Satz, sie MÜSSE mit dem Rückfallwert
  hier übereinstimmen — sonst rechnet ein Nutzer ohne gesetzten Wert anders
  als ein neu angelegter. Ein Satz, den man einhalten muss, ist schwächer als
  ein Import, bei dem man es nicht vergessen kann. Hier stand bis dahin
  zweimal die nackte 25.
*/
import { DEFAULT_VACATION_DAYS as DEFAULT_URLAUBSTAGE } from './db/benutzerVorgaben';
import { ARZTBESUCH_VERMERK, istArztbesuchTag } from '@shared/freistellung';
import {
  arbeitJeTag, calcWorkMin, gezaehlteWegzeit, zeitkontoMin, freigestelltMin, istGanztagsGutschrift as ganztagsAusShared, krankAusMeldung,
  schultagGutschriftMin, tagesgutschriftMin,
} from '@shared/arbeitszeit';
import {
  getAustrianHolidayName,
  getEasterDate,
  isAustrianHoliday,
  isWeekend,
  localDateStr,
  tageGewicht,
  tagesAnteil,
  urlaubsTage as urlaubsTageShared,
  werktageImZeitraum,
} from '@shared/feiertage';
import { anspruchstage, ersterTag, urlaubsjahrVon, type Jahresbeginn } from '@shared/urlaubsjahr';

/**
 * Feiertage und Arbeitstage stehen in `shared/feiertage.ts`.
 *
 * Sie werden auf BEIDEN Seiten gebraucht: der Browser zeigt beim
 * Urlaubsantrag die Arbeitstage, die Datenbank schreibt bei der Genehmigung
 * genau diese Tage ins Zeitkonto (`app.ist_feiertag`, `app.urlaubstage`). Hier stehen sie nur noch als
 * Weiterreichung, damit die vorhandenen Importe unveraendert bleiben.
 */
export {
  getAustrianHolidayName,
  getEasterDate,
  isAustrianHoliday,
  isWeekend,
  localDateStr,
  tageGewicht,
  tagesAnteil,
  werktageImZeitraum,
};

/**
 * Rechnet dieser Betrieb den 24. und 31. Dezember als halbe Tage?
 *
 * Ab Werk ja (Kollektivvertrag Metallgewerbe, siehe `tagesAnteil`). Nur ein
 * ausdrückliches „nein" schaltet es ab — ein noch nicht geladener Betrieb
 * rechnet wie die Datenbank, deren Spalte ebenfalls mit `true` beginnt.
 */
export function dezemberHalbtage(company: Pick<Company, 'dezemberHalbtage'> | null | undefined): boolean {
  return company?.dezemberHalbtage !== false;
}

/** Arbeitstage zwischen zwei ISO-Daten — mit den Arbeitstagen des Nutzers. */
export function urlaubsTage(
  user: Pick<AppUser, 'workDays'> & Partial<Pick<AppUser, 'arbeitszeitVerlauf' | 'weeklyTargetHours' | 'tagessoll'>>,
  vonIso: string,
  bisIso: string,
): string[] {
  /*
    Mit Verlauf (Z3) zählt jeder Tag mit den Arbeitstagen, die an ihm gelten
    — wie `app.urlaubstage_person`, das beim Genehmigen die Tage schreibt.
  */
  if (hatArbeitszeitVerlauf(user)) {
    return urlaubsTageShared([0, 1, 2, 3, 4, 5, 6], vonIso, bisIso).filter((t) => {
      const tage = arbeitszeitAm(user as MitVerlauf, t).workDays;
      return (tage && tage.length ? tage : [1, 2, 3, 4, 5]).includes(new Date(`${t}T00:00:00`).getDay());
    });
  }
  return urlaubsTageShared(user.workDays, vonIso, bisIso);
}

/**
 * Womit der Resturlaub einer Person gerechnet wird. Übertrag und Verjährung
 * folgen dem Gesetz; einen Verfallstag, der früher etwas abzieht, gibt es
 * seit Z-11 nicht mehr (§ 12 UrlG) — er ist jetzt ein Tag zum Erinnern
 * (`erinnerungstag`).
 */
export interface UebertragRegel {
  /**
   * Wann das Urlaubsjahr BEGINNT und der neue Anspruch entsteht: für alle am
   * selben Tag ('MM-DD') oder je Person am Jahrestag ihres Eintritts
   * (`shared/urlaubsjahr.ts`). Ohne Angabe der 1. Jänner.
   */
  jahresbeginn?: Jahresbeginn;
  /**
   * Die Urlaubsjahre, auf deren Verjährung RECHTZEITIG hingewiesen wurde
   * (Z-12). Nur sie verjähren: ohne Hinweis bleibt der Urlaub bestehen (EuGH
   * C-120/21, OGH 8 ObA 23/23z). `uebertragsRegel` setzt die Liste immer —
   * wer die Hinweise nicht geladen hat, zieht niemandem etwas ab. Ganz ohne
   * Angabe gilt jeder Hinweis als erteilt; so rechnen die Prüfungen das
   * blanke Gesetz.
   */
  hinweise?: readonly number[];
}

/** Die Vorgabe: das Urlaubsjahr ist das Kalenderjahr. */
export const JAHRESBEGINN_VORGABE = '01-01';

/**
 * In welchem Urlaubsjahr ein Datum liegt — benannt nach dem Kalenderjahr, in
 * dem dieses Urlaubsjahr BEGINNT.
 *
 * Beginnt das Urlaubsjahr am 1. Juli, so gehört der 3. März 2027 in das
 * Urlaubsjahr 2026 (1.7.2026 – 30.6.2027). Beim Kalenderjahr — der Vorgabe —
 * ist die Antwort schlicht die Jahreszahl, und deshalb ändert sich für jeden
 * Betrieb, der nichts einstellt, an keiner einzigen Zahl etwas.
 */
export function urlaubsJahrVon(iso: string, beginn: Jahresbeginn = JAHRESBEGINN_VORGABE): number {
  return urlaubsjahrVon(iso, beginn);
}

/**
 * Beginn und Ende eines Urlaubsjahres — und ob es nach dem Kalender läuft.
 * Nur dann sagt eine Jahreszahl allein, was gemeint ist.
 */
export function urlaubsjahrZeitraum(jahr: number, beginn: Jahresbeginn = JAHRESBEGINN_VORGABE): { von: string; bis: string; kalenderjahr: boolean } {
  const von = ersterTag(jahr, beginn);
  const d = new Date(`${ersterTag(jahr + 1, beginn)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  const bis = d.toISOString().slice(0, 10);
  return { von, bis, kalenderjahr: von === `${jahr}-01-01` && bis === `${jahr}-12-31` };
}

/**
 * Wie lange ein Urlaubsjahrgang nach seinem Jahr noch lebt.
 *
 * Zwei Jahre, und das ist keine gewählte Zahl: § 4 Abs 5 UrlG lässt den
 * Urlaubsanspruch zwei Jahre nach Ende des Urlaubsjahres verjähren, in dem er
 * entstanden ist. Der Jahrgang 2026 ist also bis Ende 2028 lebendig.
 */
export const VERJAEHRUNG_JAHRE = 2;

/** Die Vorgabe: Kalenderjahr und Verjährung nach dem Gesetz. */
export const UEBERTRAG_VORGABE: UebertragRegel = {};

type Urlaubseinstellung = Pick<Company, 'urlaubUebertrag' | 'urlaubStichtag' | 'urlaubJahresbeginn' | 'urlaubsjahrVerlauf'>;

/**
 * Wann das Urlaubsjahr DIESER PERSON beginnt.
 *
 * AN EINER STELLE, damit nicht jede Ansicht ihre eigene Lesart von „nicht
 * eingestellt“ erfindet. Ohne Verlauf gilt der feste Tag des Betriebs, ebenso
 * ohne Eintritt: ein Jahrestag, den niemand kennt, lässt sich nicht rechnen.
 */
export function urlaubsjahrBeginn(
  betrieb: Urlaubseinstellung | null | undefined,
  person: { eintritt?: string | null } | null | undefined,
): Jahresbeginn {
  const tag = betrieb?.urlaubJahresbeginn || JAHRESBEGINN_VORGABE;
  const verlauf = betrieb?.urlaubsjahrVerlauf ?? [];
  if (verlauf.length === 0 || !person?.eintritt) return tag;
  return { eintritt: person.eintritt, tag, verlauf };
}

/** Rechnet der Betrieb heute mit dem Arbeitsjahr je Person? */
export function istArbeitsjahr(betrieb: Pick<Company, 'urlaubsjahrVerlauf'> | null | undefined): boolean {
  return betrieb?.urlaubsjahrVerlauf?.slice(-1)[0]?.art === 'arbeitsjahr';
}

/** Die Regel für den Resturlaub einer Person. Verjährt ist damit noch nichts — dazu braucht es ihre Hinweise (`mitHinweisen`). */
export function uebertragsRegel(
  betrieb: Urlaubseinstellung | null | undefined,
  person: { eintritt?: string | null } | null | undefined,
): UebertragRegel {
  return { jahresbeginn: urlaubsjahrBeginn(betrieb, person), hinweise: [] };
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

/** Was für ein Jahr zur Verfügung steht, was weg ist, was bleibt. */
export interface UrlaubsStand {
  /** Tage, die in diesem Jahr zur Verfügung stehen — Übertrag eingerechnet. */
  anspruch: number;
  /** Davon schon genommen — nur, was gegen diesen Anspruch zählt. */
  genommen: number;
  /** Was bleibt. Kann negativ sein; das ist eine Aussage, kein Fehler. */
  rest: number;
  /**
   * Kommt der Anspruch aus dem Anfangsbestand statt aus dem Jahresanspruch?
   *
   * Die Ansicht braucht das, um „von 25 Tagen" nicht zu schreiben, wo in
   * Wahrheit „von 7 mitgebrachten" gilt. Eine richtige Zahl mit falscher
   * Beschriftung ist auch eine falsche Auskunft.
   */
  ausAnfangsbestand: boolean;
  /** Wie viele der verfügbaren Tage aus früheren Jahren stammen. */
  uebertrag: number;
  /**
   * Was mit Beginn dieses Jahres verjährt ist.
   *
   * Steht hier, damit es jemand SAGEN kann. Tage, die lautlos verschwinden,
   * sind die Sorte Befund, die erst auffällt, wenn sich jemand beschwert —
   * und dann ist es ein Streit statt einer Auskunft.
   */
  verfallen: number;
  /**
   * Die Anpassungen dieses Urlaubsjahres zusammen (negativ = weniger). Sie
   * stecken schon im Anspruch; die Zahl steht hier, damit die Ansicht
   * „davon angepasst" sagen kann.
   */
  angepasst: number;
  /** Der Rest, aufgeteilt nach dem Urlaubsjahr, in dem er entstanden ist — ältestes zuerst. */
  jahrgaenge: ReadonlyArray<{ jahr: number; offen: number }>;
}

/** Eine Anpassung des Anspruchs, so weit die Rechnung sie braucht. */
export interface AnspruchsAnpassung {
  urlaubsjahr: number;
  tage: number;
  /** Wann eingetragen — nur nach einem Wiedereintritt gebraucht (`anpassungGehoertDazu`). */
  createdAt?: number;
}

/** Ein Urlaub, wie ihn beide Aufrufer liefern können: Beginn und Dauer. */
export interface UrlaubsPosten {
  /** 'YYYY-MM-DD' */
  von: string;
  tage: number;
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

/** Liegt dieser Antrag in mehr als einem Urlaubsjahr? Nur dann kommt es auf die Verteilung an. */
export function reichtUeberJahr(antrag: { von: string; bis?: string | null }, regel: UebertragRegel): boolean {
  const beginn = regel.jahresbeginn ?? JAHRESBEGINN_VORGABE;
  return urlaubsJahrVon(antrag.von, beginn) !== urlaubsJahrVon(antrag.bis || antrag.von, beginn);
}

/** Ein Urlaubsjahrgang: was in einem Jahr entstanden und davon noch offen ist. */
interface Jahrgang {
  jahr: number;
  offen: number;
}

/**
 * DER RESTURLAUB — und warum er an EINER Stelle steht.
 *
 * WAS VORHER FALSCH WAR, ZWEIMAL.
 *
 * Erstens: gerechnet wurde „Jahresanspruch minus Urlaubstage in der App".
 * Vor dem Startdatum gibt es dort keine, und im Umstiegsjahr war die Zahl um
 * genau die mitgebrachten Tage zu hoch.
 *
 * Zweitens, und das trifft jeden 1. Jänner: der Rest wurde weggeworfen. In
 * Österreich verfällt nicht verbrauchter Urlaub aber nicht am Jahresende —
 * er verjährt erst zwei Jahre nach dem Jahr, in dem er entstand
 * (§ 4 Abs 5 UrlG). Wer der App glaubte, verkürzte seinen Leuten den
 * Anspruch.
 *
 * WARUM JAHRGÄNGE UND NICHT EIN SALDO. Weil ein blosser Saldo nicht sagen
 * kann, WELCHE Tage alt sind. Verjährung trifft den Jahrgang, nicht die
 * Summe: wer 2026 zehn Tage übrig hatte und 2027 wieder zehn, dem verfallen
 * Ende 2028 die von 2026 und nicht die von 2027. Ohne Jahrgänge liesse sich
 * das nicht unterscheiden, und die Frage „wie viele verfallen mir heuer?"
 * wäre nicht beantwortbar.
 *
 * VERBRAUCHT WIRD DER ÄLTESTE ZUERST. Das ist nicht nur die übliche Lesart,
 * es ist auch die für den Mitarbeiter günstige: so verfällt so wenig wie
 * möglich.
 *
 * WARUM DER GANZE VERLAUF GEBRAUCHT WIRD. Der Anspruch dieses Jahres hängt
 * am Rest des Vorjahres, und der am Rest des Jahres davor. Ein Fenster von
 * zwei oder drei Jahren wäre billiger und an einer Stelle falsch: hätte
 * jemand vor vier Jahren einen alten Jahrgang verbraucht, schriebe ein kurzes
 * Fenster denselben Verbrauch einem jüngeren zu und zeigte zu wenig Rest.
 * Beim Urlaub in die für den Betrieb günstige Richtung zu irren ist keine
 * Näherung, sondern ein Fehler. Begrenzt ist der Verlauf ohnehin: er beginnt
 * am Startdatum des Mitarbeiters.
 *
 * WARUM ES EINE GEMEINSAME FUNKTION IST. Zwei Ansichten beantworten dieselbe
 * Frage aus VERSCHIEDENEN Quellen: die Mitarbeiteransicht zählt genehmigte
 * Anträge, die Buchhaltung zählt Urlaubstage in der Zeiterfassung. Stünde die
 * Regel zweimal, sagten die beiden nach der ersten Änderung verschiedene
 * Zahlen — und dann glaubt niemand mehr einer von beiden. Die QUELLEN bleiben
 * getrennt (sie beantworten „genehmigt" und „gebucht", und das ist nicht
 * dasselbe), die REGEL ist eine.
 *
 * WARUM IM STARTJAHR NUR AB DEM STARTDATUM GEZÄHLT WIRD. Der Anfangsbestand
 * deckt alles davor bereits ab. Ein Urlaubstag, der vor dem Startdatum in der
 * App landet — die Buchhaltung darf fremde Zeiteinträge nachtragen —, wäre
 * sonst zweimal abgezogen.
 *
 * ANPASSUNGEN (Elternkarenz, Präsenzdienst, längerer unbezahlter Urlaub)
 * ändern den Jahrgang ihres Urlaubsjahres, nicht den Verbrauch: ein um 6,25
 * Tage gekürztes Jahr hat von Anfang an weniger, und auch sein Übertrag und
 * seine Verjährung rechnen mit dem Gekürzten. Ohne Anpassungen kommt auf die
 * Nachkommastelle dasselbe heraus wie vorher.
 *
 * EINE SCHULD VERFÄLLT NICHT. Wer mehr genommen hat, als da war, trägt das
 * Minus in den nächsten Jahrgang (`verfallenLassen`).
 *
 * @param posten Der GANZE Verlauf seit dem Startdatum, nicht nur das Jahr.
 * @param anpassungen Die geltenden Anpassungen der Person, alle Jahre.
 * @param bezugstag Der Tag, für den die Auskunft gilt: heute, beim Antrag
 *   frühestens sein Beginn, in Übersicht und Lohn-CSV das Monatsende. Darauf
 *   kommt es nur im Umstellungsjahr an: sein zweiter Anspruch zählt erst ab
 *   seinem Tag. Ohne Angabe gilt das Jahr als vorbei: so hängt keine
 *   Rechnung unbemerkt am Tagesdatum. Jede Ansicht gibt ihn mit.
 */
export function urlaubsStand(
  user: Pick<AppUser, 'yearlyVacationDays' | 'initialVacationDays' | 'appStartDate'> & Partial<Pick<AppUser, 'urlaubsanspruchVerlauf' | 'fruehereDienste' | 'wiedereintritt'>>,
  jahr: number,
  posten: readonly UrlaubsPosten[],
  regel: UebertragRegel = UEBERTRAG_VORGABE,
  anpassungen: readonly AnspruchsAnpassung[] = [],
  bezugstag?: string,
): UrlaubsStand {
  /*
    NACH EINEM WIEDEREINTRITT (Z-5) zählt nur, was zu diesem Dienstverhältnis
    gehört: der Urlaub des früheren ist mit ihm abgerechnet.
  */
  const davor = vorigerAustritt(user);
  if (davor) posten = posten.filter((p) => p.von > davor);
  if (davor || user.wiedereintritt) anpassungen = anpassungen.filter((a) => anpassungGehoertDazu(user, a));
  /*
    DER ANSPRUCH JE JAHR (Z3): jeder Jahrgang mit dem Anspruch SEINES
    Urlaubsjahres. Vorher bekam jeder Jahrgang den heutigen Wert — aus 25 → 30
    wurde rückwirkend auch für das Vorjahr 30, und der Übertrag wuchs mit.
  */
  const jahresanspruch = (j: number) => urlaubsanspruchIm(user, j);
  const start = user.appStartDate ?? null;
  const bestand = user.initialVacationDays;
  const beginn = regel.jahresbeginn ?? JAHRESBEGINN_VORGABE;
  const angepasstIn = (j: number) =>
    Math.round(anpassungen.reduce((s, a) => (a.urlaubsjahr === j ? s + Number(a.tage) : s), 0) * 100) / 100;
  const angepasst = angepasstIn(jahr);
  /*
    IM UMSTELLUNGSJAHR ENTSTEHEN ZWEI ANSPRÜCHE (`shared/urlaubsjahr.ts`).
    Wer nach dem ersten einsteigt, bekommt nur, was danach noch kommt: der
    erste steckt im mitgebrachten Bestand oder im Jahresanspruch.
  */
  const weitere = (j: number) => {
    const nach = j === startjahr && start !== null ? start : ersterTag(j, beginn);
    return anspruchstage(j, beginn)
      .filter((t) => t > nach && (j < jahr || bezugstag === undefined || t <= bezugstag)).length;
  };

  /*
    „NICHT ANGEGEBEN" UND „NULL TAGE" SIND ZWEI VERSCHIEDENE AUSSAGEN — und
    genau daran ist die erste Fassung dieser Zeile gescheitert.

    Sie prüfte nur `Number.isFinite(Number(bestand))`. `Number(null)` ist
    aber `0`, und `0` ist endlich: aus der Datenbank gelesenes `null` galt
    damit als Angabe „null Tage übrig". Jeder Betrieb, der das Feld nicht
    ausfüllt, hätte im Umstiegsjahr bei allen einen Anspruch von 0 gesehen —
    schlimmer als der Fehler, der hier repariert werden sollte.
    Aufgefallen ist das der Prüfung, nicht dem Kopf.
  */
  const bestandAngegeben =
    bestand !== null && bestand !== undefined && Number.isFinite(Number(bestand));

  const startjahr = start !== null ? urlaubsJahrVon(start, beginn) : jahr;
  const ausAnfangsbestand = startjahr === jahr && bestandAngegeben;

  /*
    OHNE STARTDATUM GIBT ES KEINEN VERLAUF, den man durchrechnen könnte — und
    damit auch keinen Übertrag. Dann bleibt es beim Jahresanspruch, also bei
    dem Verhalten, das jede bestehende Zeile ohne Startdatum schon hatte.
  */
  if (start === null || startjahr > jahr) {
    const genommen = summe(posten.filter((p) => imJahr(p, jahr, beginn)));
    const anspruch = jahresanspruch(jahr) * (1 + weitere(jahr)) + angepasst;
    return {
      anspruch, genommen, rest: anspruch - genommen,
      ausAnfangsbestand: false, uebertrag: 0, verfallen: 0, angepasst,
      jahrgaenge: [{ jahr, offen: anspruch - genommen }],
    };
  }

  let jahrgaenge: Jahrgang[] = [];
  let verfallenImJahr = 0;
  let uebertragInsJahr = 0;
  let genommenImJahr = 0;

  for (let j = startjahr; j <= jahr; j += 1) {
    /*
      ZUERST DIE VERJÄHRUNG, DANN DER NEUE JAHRGANG. Ein Jahrgang aus dem Jahr
      v lebt bis Ende v + VERJAEHRUNG_JAHRE; zu Beginn des Jahres j ist alles
      älter als j - VERJAEHRUNG_JAHRE weg. Käme der neue Jahrgang zuerst,
      müsste die Grenze ihn ausdrücklich ausnehmen — eine Bedingung mehr für
      dasselbe Ergebnis.
    */
    const nach = verfallenLassen(jahrgaenge, j - VERJAEHRUNG_JAHRE, regel.hinweise);
    jahrgaenge = nach.bleiben;
    if (j === jahr) verfallenImJahr = nach.verfallen;

    /*
      Die Anpassung gehört zum Jahrgang, auch im Startjahr mit Anfangsbestand:
      ein unbezahlter Urlaub nach dem Startdatum steht in keinem mitgebrachten
      Bestand.
    */
    if (j === startjahr) {
      jahrgaenge.push({ jahr: j, offen: (bestandAngegeben ? Number(bestand) : jahresanspruch(j)) + jahresanspruch(j) * weitere(j) + angepasstIn(j) });
    } else {
      jahrgaenge.push({ jahr: j, offen: jahresanspruch(j) * (1 + weitere(j)) + angepasstIn(j) });
    }

    if (j === jahr) uebertragInsJahr = summeOffen(jahrgaenge.filter((g) => g.jahr < j));

    /*
      IM STARTJAHR ZÄHLT NUR, WAS AB DEM STARTDATUM LIEGT — aber NUR, wenn es
      einen Anfangsbestand gibt.

      Der Schnitt hat genau eine Aufgabe: zu verhindern, dass ein Tag zweimal
      abgezogen wird, einmal im mitgebrachten Bestand und einmal als Eintrag.
      Ohne Anfangsbestand gibt es nichts, wogegen doppelt gezählt werden
      könnte — dann wirft der Schnitt nur einen echten Urlaubstag weg. Genau
      das hatte die erste Fassung des Jahrgangsmodells getan, und die Prüfung
      zum bestehenden Verhalten ist darüber gefallen.
    */
    const schnitt = j === startjahr && bestandAngegeben ? start : null;
    const desJahres = posten
      .filter((p) => imJahr(p, j, beginn) && (schnitt === null || p.von >= schnitt))
      .slice()
      .sort((a, b) => (a.von < b.von ? -1 : a.von > b.von ? 1 : 0));

    for (const p of desJahres) {
      abbuchen(jahrgaenge, p.tage, j);
      if (j === jahr) genommenImJahr += p.tage;
    }
  }

  const rest = summeOffen(jahrgaenge);
  return {
    anspruch: rest + genommenImJahr,
    genommen: genommenImJahr,
    rest,
    ausAnfangsbestand,
    uebertrag: uebertragInsJahr,
    verfallen: verfallenImJahr,
    angepasst,
    jahrgaenge,
  };
}

const imJahr = (p: UrlaubsPosten, jahr: number, beginn: Jahresbeginn) =>
  urlaubsJahrVon(p.von, beginn) === jahr;
const summe = (p: readonly UrlaubsPosten[]) => p.reduce((s, x) => s + x.tage, 0);
const summeOffen = (g: readonly Jahrgang[]) => g.reduce((s, x) => s + x.offen, 0);

/**
 * Die Jahrgänge vor `grenze` fallen weg — sofern auf ihre Verjährung
 * rechtzeitig hingewiesen wurde.
 *
 * Verloren geht nur, was noch OFFEN war. Eine Schuld — mehr genommen als da
 * war — geht vom nächsten Jahrgang ab: mit ihrem Jahrgang gestrichen, waren
 * drei zu viel genommene Tage nach der Verjährung geschenkt (Prüfung
 * 24.12.2026). Einen nächsten gibt es immer: weg fällt nur, was älter ist als
 * ein Jahrgang, der schon in der Liste steht.
 */
function verfallenLassen(jahrgaenge: readonly Jahrgang[], grenze: number, hinweise?: readonly number[]): { bleiben: Jahrgang[]; verfallen: number } {
  const bleiben: Jahrgang[] = [];
  let verfallen = 0;
  let schuld = 0;
  for (const g of jahrgaenge) {
    const offen = g.offen + schuld;
    schuld = 0;
    if (g.jahr >= grenze || (hinweise && !hinweise.includes(g.jahr))) bleiben.push({ jahr: g.jahr, offen });
    else if (offen < 0) schuld = offen;
    else verfallen += offen;
  }
  return { bleiben, verfallen };
}

/**
 * Tage abbuchen — ältester Jahrgang zuerst.
 *
 * Bleibt etwas übrig, weil mehr genommen wurde als offen war, geht es ins
 * MINUS des laufenden Jahrgangs. Bei null zu stoppen versteckte genau den
 * Fall, wegen dessen jemand hinsieht.
 */
function abbuchen(jahrgaenge: Jahrgang[], tage: number, laufendesJahr: number): void {
  let rest = tage;
  for (const g of jahrgaenge) {
    if (rest <= 0) break;
    const nimmt = Math.min(rest, Math.max(0, g.offen));
    g.offen -= nimmt;
    rest -= nimmt;
  }
  if (rest > 0) {
    const laufend = jahrgaenge.find((g) => g.jahr === laufendesJahr) ?? jahrgaenge[jahrgaenge.length - 1];
    if (laufend) laufend.offen -= rest;
  }
}

/**
 * Zeit-, Feiertags- und Saldo-Logik — 1:1 aus der Legacy-App portiert
 * (docs §4.1 / §4.2). Wichtig: KEIN Wochenend-/Feiertagszuschlag — Feiertage
 * reduzieren nur das Soll, sie multiplizieren keine Stunden.
 */

export function todayStr(): string {
  return localDateStr(new Date());
}

/** ISO-8601-Kalenderwoche (Donnerstag-Regel). */
export function getISOWeek(date: Date): { week: number; year: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { week, year: d.getUTCFullYear() };
}

/**
 * Gearbeitete Minuten eines Eintrags.
 * - Nur 'Anwesend' liefert Arbeitszeit. Krank/Urlaub sind IMMER 0 — deren
 *   Gutschrift passiert allein in calcOverallSaldo (voller Solltag), sonst
 *   würde ein Krank-Eintrag mit `hours` doppelt zählen.
 * - start+end hat Vorrang: (end − start) − Pause, min. 0 (wie Legacy:2374).
 * - `hours` greift nur, wenn keine Zeitspanne da ist (Sprach-Einträge). So
 *   überschreibt ein später nachgetragenes Von/Bis den KI-Wert.
 * - Wegzeit (travelTime) wird NICHT zu den Arbeitsminuten addiert (wie Legacy).
 */
/**
 * Die Arbeitszeit eines Eintrags in Minuten.
 *
 * Die Formel steht in `shared/arbeitszeit.ts` und wird von den Cloud
 * Functions genauso verwendet — die Monatsbilanzen rechnen serverseitig, die
 * Anzeige hier. Zwei eigene Fassungen ergäben dieselbe Zahl, bis sie es eines
 * Tages nicht mehr täten, und bemerkt würde es an einem Stundensaldo, der auf
 * den Lohnzettel geht.
 *
 * Hier nur durchgereicht, damit die Aufrufer wie bisher aus `lib/time`
 * importieren.
 */
export { calcWorkMin, gezaehlteWegzeit, zeitkontoMin };

/**
 * „1 Tag" oder „5 Tage" — die Zahl mit der richtigen Form dahinter.
 *
 * WARUM DAS EINE ZEILE WERT IST. „1 Tage fehlen" stand in der
 * Mitarbeiterübersicht, und es ist die Sorte Fehler, die einen Beleg billig
 * aussehen lässt: wer eine Zahl anzeigt, die mit dem Wort daneben nicht
 * zusammenpasst, hat offensichtlich nicht hingesehen — und der Leser fragt
 * sich, wo sonst noch nicht.
 *
 * An drei Stellen gebraucht, und an einer davon war es schon richtig
 * gelöst. Drei Abschriften derselben Fallunterscheidung laufen auseinander;
 * die vierte macht es dann wieder falsch.
 */
export function tageWort(n: number): string {
  return n === 1 ? '1 Tag' : `${tageZahl(n)} Tage`;
}

/**
 * Dieselbe Anzahl nach „seit“, „in“, „von“: „seit 5 Tagen“ (Runde 3, G2).
 *
 * Eigene Funktion statt einer Endung am Aufrufort: auf der Startseite stand
 * „Ende überschritten … seit 5 Tage“, weil dort `tageWort` hinter die
 * Präposition geklebt war — der Dativ fiel nur auf, wo jemand hinsah.
 */
export function tageWortDativ(n: number): string {
  return n === 1 ? '1 Tag' : `${tageZahl(n)} Tagen`;
}

/**
 * Eine Anzahl Tage als Zahl, österreichisch geschrieben: „20,5".
 *
 * Seit der 24. und 31. Dezember halb zählen, gibt es halbe Solltage und
 * halbe Urlaubstage — ohne Formatierung stünde „20.5" da, mit Punkt, zwei
 * Zeilen unter „8,00 h".
 */
export function tageZahl(n: number): string {
  return n.toLocaleString('de-AT', { maximumFractionDigits: 2 });
}

/**
 * Wie ein Tagesstatus in Listen heißt. Die Datenbank sagt „Dienst-
 * verhinderung" (das Gesetz), jeder im Betrieb sagt „Sonderurlaub" — außer
 * beim Arztbesuch (E35): der Tag trägt den Vermerk „Arztbesuch“, den nur die
 * Datenbank setzt, und heißt so. Ohne Vermerk (Aufrufer ohne Eintrag) bleibt
 * es „Sonderurlaub“.
 */
export function tagesStatusName(status: TimeEntry['status'], comment?: string | null): string {
  if (istArztbesuchTag({ status, comment })) return ARZTBESUCH_VERMERK;
  if (status === 'Dienstverhinderung') return 'Sonderurlaub';
  if (status === 'Unbezahlt') return 'Unbezahlter Urlaub';
  return status;
}

/** Eine Anpassung des Anspruchs mit Vorzeichen: „−6,25 Tage", „+2 Tage". */
export function vorzeichenTage(n: number): string {
  const betrag = tageZahl(Math.abs(n));
  return `${n < 0 ? '−' : '+'}${betrag} ${Math.abs(n) === 1 ? 'Tag' : 'Tage'}`;
}

/** Minuten -> 'HH:MM'. */
export function fmtMin(m: number): string {
  const sign = m < 0 ? '-' : '';
  const abs = Math.abs(Math.round(m));
  const h = Math.floor(abs / 60);
  const mm = abs % 60;
  return `${sign}${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Eine DAUER, wie sie in Sätzen und Listenzeilen steht: „08:30 Std".
 *
 * Nackt sieht „08:30" aus wie eine Uhrzeit — in „25.09.2026 · 08:30 ·
 * Regie" liest man es als Beginn, nicht als Länge. Mit dem Zusatz ist es
 * eindeutig. In Tabellen und Kennzahlen, deren Kopf die Einheit schon nennt,
 * bleibt es bei `fmtMin`.
 */
export function fmtDauer(m: number): string {
  return `${fmtMin(m)} Std`;
}

/**
 * Unterricht und Weg eines Berufsschultags als Teile einer Zeile —
 * „Unterricht 06:00 Std“, „Weg 01:00 Std“. Dieselben Worte in der eigenen
 * Zeiterfassung und im Seitenfenster des Büros (Testbericht Runde 7, R7-G3:
 * dort stand „Berufsschule — · —“). Ohne Angabe nichts.
 */
export function schultagAngaben(e: Pick<TimeEntry, 'unterrichtMin' | 'wegzeitMin'>): string[] {
  return [
    e.unterrichtMin ? `Unterricht ${fmtDauer(e.unterrichtMin)}` : null,
    e.wegzeitMin ? `Weg ${fmtDauer(e.wegzeitMin)}` : null,
  ].filter((t): t is string => t !== null);
}

/**
 * Wie viele Minuten ein Zeitausgleich-Eintrag frei gibt.
 *
 * Mit Von/Bis genau diese Spanne; ohne den ganzen Tag, also das Tagessoll.
 * Alles andere als Zeitausgleich: null.
 */
export function zeitausgleichMin(
  e: Pick<TimeEntry, 'status' | 'startTime' | 'endTime'>,
  tagessollH: number,
): number {
  if (e.status !== 'Zeitausgleich') return 0;
  if (e.startTime && e.endTime) {
    const [h1, m1] = e.startTime.split(':').map(Number);
    const [h2, m2] = e.endTime.split(':').map(Number);
    return Math.max(0, h2 * 60 + m2 - (h1 * 60 + m1));
  }
  return Math.round(tagessollH * 60);
}

export interface SaldoResult {
  saldoH: number;
  hasConfig: boolean;
  /**
   * Werktage seit dem Startdatum, an denen GAR NICHTS erfasst wurde.
   *
   * Jeder dieser Tage geht als volles Soll in den Saldo ein, ohne Ist —
   * er drückt den Saldo also um einen ganzen Arbeitstag. Wer die App im
   * August einführt und als Startdatum den 1. Jänner einträgt, bekommt so
   * auf einen Schlag ein Minus von mehreren hundert Stunden. Rechnerisch
   * richtig, in der Sache Unsinn: es wurde ja gearbeitet, nur eben nicht
   * in dieser App erfasst.
   *
   * Die Zahl wird deshalb mitgegeben, damit die Oberfläche einen solchen
   * Saldo als unvollständig kennzeichnen kann, statt ihn als Tatsache
   * hinzustellen.
   */
  daysWithoutEntry: number;
}

/** Der letzte Tag des Monats, in dem `iso` liegt — „2026-02-10" → „2026-02-28". */
export function monatsLetzter(iso: string): string {
  return localDateStr(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0));
}

/**
 * DIE WOCHENSTUNDEN ALS ZAHL (Durchsicht 15.11.2026, Z11). Leer heißt die
 * Vorgabe 40; eine eingetragene 0 heißt 0 — kein Soll (geringfügig ohne
 * feste Zeit, ruhendes Dienstverhältnis). Vorher machte `|| 40` aus der 0
 * vierzig Stunden, entgegen dem Benutzerformular.
 */
export function wochenstundenVon(wert: number | null | undefined): number {
  const n = Number(wert ?? 40);
  return Number.isFinite(n) ? n : 40;
}

/** Was die Arbeitszeit eines Tages ausmacht — die drei Felder der Person. */
export type Arbeitszeit = Pick<AppUser, 'weeklyTargetHours' | 'workDays' | 'tagessoll'>;
type MitVerlauf = Arbeitszeit & Pick<AppUser, 'arbeitszeitVerlauf'>;

/**
 * Hat die Arbeitszeit der Person einen Verlauf (Z3)? Ohne ihn gelten die
 * Felder der Person an jedem Tag, und jede Rechnung nimmt ihren bisherigen
 * Weg — bis auf die Rundung derselbe, damit sich für niemanden, dessen
 * Arbeitszeit nie geändert wurde, eine Zahl ändert.
 */
export function hatArbeitszeitVerlauf(user: Partial<Pick<AppUser, 'arbeitszeitVerlauf'>> | null | undefined): boolean {
  return !!user?.arbeitszeitVerlauf && user.arbeitszeitVerlauf.length > 0;
}

/**
 * DIE ARBEITSZEIT, DIE AN EINEM TAG GILT (Durchsicht 15.11.2026, Z3).
 *
 * Der letzte Eintrag mit `ab` bis zu diesem Tag; vor dem ersten der erste —
 * er steht für „schon immer“, nicht für „nichts“. Dieselbe Regel wie
 * `app.arbeitszeit_am` in der Datenbank, die den Saldo rechnet.
 */
export function arbeitszeitAm(user: MitVerlauf, iso: string): Arbeitszeit {
  const verlauf = user.arbeitszeitVerlauf;
  if (!verlauf || verlauf.length === 0) {
    return { weeklyTargetHours: user.weeklyTargetHours, workDays: user.workDays, tagessoll: user.tagessoll };
  }
  let gilt: ArbeitszeitAbschnitt = verlauf[0];
  for (const e of verlauf) if (e.ab <= iso) gilt = e;
  return {
    weeklyTargetHours: gilt.wochenstunden ?? undefined,
    workDays: gilt.arbeitstage,
    tagessoll: gilt.tagessoll && Object.keys(gilt.tagessoll).length > 0 ? gilt.tagessoll : null,
  };
}

/**
 * Die Person mit der Arbeitszeit eines Tages — für Rechnungen, die eine
 * Woche oder einen Monat als Ganzes nehmen (Überstunden je Woche, die Zeile
 * „Tagessoll“ eines Monats) und die Felder der Person direkt lesen.
 */
export function personAm<T extends MitVerlauf>(user: T, iso: string): T {
  if (!hatArbeitszeitVerlauf(user)) return user;
  return { ...user, ...arbeitszeitAm(user, iso) };
}

/**
 * DER URLAUBSANSPRUCH EINES URLAUBSJAHRES (Z3): der letzte Eintrag bis zu
 * diesem Jahr, vor dem ersten der erste. Ohne Verlauf der Wert der Person.
 */
export function urlaubsanspruchIm(
  user: Pick<AppUser, 'yearlyVacationDays' | 'urlaubsanspruchVerlauf'>,
  jahr: number,
): number {
  const verlauf = user.urlaubsanspruchVerlauf;
  if (verlauf && verlauf.length > 0) {
    let gilt = verlauf[0];
    for (const e of verlauf) if (e.jahr <= jahr) gilt = e;
    return Number(gilt.tage);
  }
  return Number(user.yearlyVacationDays ?? DEFAULT_URLAUBSTAGE) || DEFAULT_URLAUBSTAGE;
}

/** Trägt die Person ein eigenes Tagessoll je Wochentag (M5)? */
export function hatTagessoll(user: Pick<AppUser, 'tagessoll'> | null | undefined): boolean {
  return !!user?.tagessoll && Object.keys(user.tagessoll).length > 0;
}

/**
 * DAS TAGESSOLL EINES TAGES, in Stunden (Testbericht 30.09.2026, M5).
 *
 * Vorgabe wie bisher: Wochenstunden durch Arbeitstage. Wer ein eigenes Soll
 * je Wochentag trägt (etwa einen kurzen Freitag), bekommt für diesen Tag das
 * eigene. Das Gewicht des 24./31.12. kommt NICHT hier dazu, sondern beim
 * Aufrufer (`tagesAnteil`) — wie beim gleichmässigen Soll auch.
 */
export function tagessollStunden(
  user: Pick<AppUser, 'weeklyTargetHours' | 'workDays' | 'tagessoll'> & Partial<Pick<AppUser, 'arbeitszeitVerlauf'>>,
  iso: string,
): number {
  // Mit Verlauf (Z3) die Arbeitszeit dieses Tages, sonst die der Person.
  const az = hatArbeitszeitVerlauf(user) ? arbeitszeitAm(user, iso) : user;
  const eigen = az.tagessoll?.[String(new Date(`${iso}T00:00:00`).getDay())];
  if (typeof eigen === 'number' && Number.isFinite(eigen)) return eigen;
  const weeklyH = wochenstundenVon(az.weeklyTargetHours);
  const workDays = az.workDays && az.workDays.length ? az.workDays : [1, 2, 3, 4, 5];
  return weeklyH / workDays.length;
}

/**
 * Das Soll über eine Reihe von Tagen, in Minuten.
 *
 * OHNE EIGENES TAGESSOLL GENAU DIE BISHERIGE RECHNUNG (Tage × Tagessoll), mit
 * eigenem die Summe je Tag. Getrennt, damit sich für alle, die nichts
 * einstellen, nicht einmal die Rundung einer Kommastelle ändert.
 */
function sollMinuten(
  user: Pick<AppUser, 'weeklyTargetHours' | 'workDays' | 'tagessoll'> & Partial<Pick<AppUser, 'arbeitszeitVerlauf'>>,
  tage: readonly string[],
  halbeTage: boolean,
): number {
  // Mit Verlauf (Z3) je Tag — jeder Tag mit der Arbeitszeit, die an ihm galt.
  if (!hatTagessoll(user) && !hatArbeitszeitVerlauf(user)) {
    const weeklyH = wochenstundenVon(user.weeklyTargetHours);
    const workDays = user.workDays && user.workDays.length ? user.workDays : [1, 2, 3, 4, 5];
    return tageGewicht(tage, halbeTage) * (weeklyH / workDays.length) * 60;
  }
  return tage.reduce((s, t) => s + tagesAnteil(t, halbeTage) * tagessollStunden(user, t) * 60, 0);
}

/**
 * Wird ein ganztägiger Krank- oder Urlaubstag als Solltag gutgeschrieben?
 *
 * ERST WENN ER VORBEI IST (Prüflauf 25.09.2026, P1-16). Das Soll zählt bis
 * GESTERN (`pflichtTage`); ein heutiger Krankentag wurde aber schon
 * gutgeschrieben — der Saldo stand den ganzen Tag um ein Tagessoll zu hoch
 * und fiel um Mitternacht zurück. Gearbeitete Zeit von heute zählt weiter
 * sofort: sie IST schon geleistet, und wer gerade gebucht hat, soll sie im
 * Saldo sehen.
 */
function ganztagGutschreiben(e: Pick<TimeEntry, 'status' | 'date' | 'startTime' | 'endTime'>, heuteIso: string): boolean {
  return istGanztagsGutschrift(e) && e.date < heuteIso;
}

/**
 * Was ein ganztägiger Eintrag gutschreibt, in Minuten — das Tagessoll, am
 * Berufsschultag mit Arbeit danach und am ersten Krankheitstag mit Arbeit
 * davor weniger (`tagesgutschriftMin`; Runde 6, M1 und Z-8). `arbeit` sind die gearbeiteten Minuten je Tag derselben Person.
 */
function ganztagMinuten(
  user: Pick<AppUser, 'weeklyTargetHours' | 'workDays' | 'tagessoll'> & Partial<Pick<AppUser, 'arbeitszeitVerlauf'>>,
  e: Pick<TimeEntry, 'status' | 'date' | 'unterrichtMin' | 'krankmeldungId'>,
  halbeTage: boolean,
  arbeit: Map<string, number>,
): number {
  const soll = tagesAnteil(e.date, halbeTage) * tagessollStunden(user, e.date) * 60;
  return tagesgutschriftMin(soll, e, arbeit.get(e.date) ?? 0);
}

/**
 * Die Einträge, die das Tagessoll ganz erfüllen: Krank, Urlaub, seit dem
 * 30.09.2026 die Berufsschule (Testbericht 4.1) und seit dem 04.10.2026 der
 * ganztägige Sonderurlaub samt Pflegefreistellung und unbezahltem Urlaub
 * (Plan 10.3). Eine Stelle für alle Rechnungen — Saldo, Monatssoll,
 * Monatsbilanz; die Regel selbst steht in `shared/arbeitszeit.ts`.
 */
export function istGanztagsGutschrift(e: Pick<TimeEntry, 'status' | 'startTime' | 'endTime'>): boolean {
  return ganztagsAusShared(e);
}

/**
 * Stundenweise freigestellt (Behördenweg, ein Nachmittag Pflege): die Minuten
 * zählen als erfüllte Sollzeit, aber nicht als Arbeitszeit — und wie ein
 * ganzer Tag erst, wenn der Tag vorbei ist.
 */
function freigestelltGutschreiben(e: Pick<TimeEntry, 'status' | 'date' | 'startTime' | 'endTime'>, heuteIso: string): number {
  return e.date < heuteIso ? freigestelltMin(e) : 0;
}

/** Was der Saldo von einer Buchung am Zeitkonto braucht (`ZeitkontoBuchung`). */
export type KontoBuchung = { tag: string; minuten: number };

/**
 * Gesamtsaldo Überstunden (docs §4.2).
 * Soll: jeder Kalendertag von appStartDate bis GESTERN, der Arbeitstag und
 * kein Feiertag ist -> dailyH. Ist: Anwesend = gearbeitet, Krank/Urlaub =
 * voller Solltag. saldoH = initial + (Ist − Soll + Buchungen)/60.
 */
export function calcOverallSaldo(
  user: AppUser,
  entries: TimeEntry[],
  halbeTage: boolean,
  /**
   * Auszahlungen und Berichtigungen (Z-3). Pflicht und ohne Vorgabe: wer sie
   * vergisst, zeigte sonst still den Stand vor der Auszahlung.
   */
  buchungen: readonly KontoBuchung[],
): SaldoResult {
  if (!fuehrtZeitkonto(user)) {
    return { saldoH: 0, hasConfig: false, daysWithoutEntry: 0 };
  }

  const initial = Number(user.initialOvertime ?? 0) || 0;
  if (!user.appStartDate) return { saldoH: initial, hasConfig: false, daysWithoutEntry: 0 };

  // Ist
  let istMin = 0;
  const bookedDates = new Set<string>();
  /*
    NICHTS AUS DER ZUKUNFT. Eine Krankmeldung oder ein Urlaub über die
    nächsten Wochen steht schon im Zeitkonto; gutgeschrieben würde jeder Tag
    davon, das Soll dafür entsteht aber erst, wenn er vorbei ist. Der Saldo
    sähe bis dahin zu gut aus.
  */
  const heuteIso = todayStr();
  /*
    NICHTS NACH DEM AUSTRITT (Durchsicht 15.11.2026, Z2). Das Soll endet am
    Austritt (`pflichtTage`); Urlaub und Krank danach, die stehen geblieben
    waren, schrieben trotzdem das Tagessoll gut — +32 Std für vier
    Urlaubstage in der Zahl für die Endabrechnung.
  */
  const ende = user.austritt && user.austritt < heuteIso ? user.austritt : heuteIso;

  /**
   * Soll und Lücken aus derselben Quelle wie überall sonst.
   *
   * Diese Schleife war die dritte Fassung derselben Regel. Sie war die
   * richtige — ab Eintritt, höchstens bis gestern —, aber solange sie hier
   * eigenständig stand, konnte eine der anderen beiden davon abweichen.
   * Genau das war passiert.
   */
  // Nur das laufende Dienstverhältnis: ein früheres ist mit seinem Austritt abgerechnet (Z-5).
  const pflicht = pflichtTage({ ...user, fruehereDienste: [] }, new Date(`${user.appStartDate}T00:00:00`), new Date());
  /*
    GUTSCHRIFT NUR AN EINEM TAG MIT SOLL (Durchsicht 15.11.2026, Z12). Krank,
    Urlaub, Schule und Freistellung ersetzen das Soll eines Arbeitstags; an
    einem freien Tag (Wochenende, Feiertag, freier Wochentag der Teilzeit)
    gibt es nichts zu ersetzen. `calcMonthStats` rechnete schon so („ein
    Krank-Tag an einem freien Tag zählt nicht“), der Saldo schrieb das
    Tagessoll trotzdem gut — Monats- und Gesamtsaldo widersprachen sich.
  */
  const sollTage = new Set(pflicht);
  const arbeit = arbeitJeTag(entries);
  for (const e of entries) {
    if (e.date < user.appStartDate || e.date > ende) continue;
    bookedDates.add(e.date);
    if (e.status === 'Anwesend') istMin += zeitkontoMin(e);
    else if (!sollTage.has(e.date)) continue;
    else if (ganztagGutschreiben(e, heuteIso)) istMin += ganztagMinuten(user, e, halbeTage, arbeit);
    else istMin += freigestelltGutschreiben(e, heuteIso);
  }

  const sollMin = sollMinuten(user, pflicht, halbeTage);
  const daysWithoutEntry = pflicht.filter((d) => !bookedDates.has(d)).length;

  const gebucht = buchungen.reduce((n, b) => (b.tag >= user.appStartDate! ? n + b.minuten : n), 0);
  const saldoH = Math.round((initial + (istMin - sollMin + gebucht) / 60) * 100) / 100;
  return { saldoH, hasConfig: true, daysWithoutEntry };
}

/**
 * Derselbe Saldo, gerechnet aus MONATSBILANZEN statt aus Einzelbuchungen.
 *
 * SEIT DER DURCHSICHT VOM 15.11.2026 (L1, L2) RECHNET DIE APP DEN SALDO NICHT
 * MEHR HIER, sondern in der Datenbank (`zeitkonto_salden`, mit dem Verlauf
 * der Arbeitszeit). Diese Fassung bleibt als zweite, unabhängige Rechnung für
 * die Prüfungen der Bilanzsicht `monthly_stats` (die die alte App weiter
 * liest) — sie kennt den Verlauf der Arbeitszeit NICHT und gilt nur für
 * Personen ohne Änderung. Auch „Krank ab Mittag“ (Z-8) kennt die Sicht nicht:
 * sie zählt Krankheitstage nur.
 *
 * Das Ergebnis muss auf die Minute mit `calcOverallSaldo` übereinstimmen —
 * es ist dieselbe Zahl, nur aus verdichteten Daten. Genau das prüft
 * `tests/unit/monatsbilanz.test.ts` gegen zufällig erzeugte Monate: eine
 * Abweichung wäre ein falscher Stundensaldo, und der geht auf den Lohnzettel.
 *
 * WAS AUS DEN BILANZEN KOMMT, ist ausschließlich das IST: gearbeitete
 * Minuten, gezählte Krank- und Urlaubstage, die gebuchten Daten. Das SOLL
 * wird hier abgeleitet — aus `pflichtTage`, derselben Quelle wie überall
 * sonst. Deshalb wirkt eine geänderte Wochenstundenzahl auch rückwirkend
 * richtig, ohne dass eine einzige Bilanz neu geschrieben werden müsste.
 *
 * Der laufende Monat wird NICHT aus der Bilanz gelesen, sondern aus den
 * echten Einträgen: er ändert sich noch, und der Trigger braucht einen
 * Augenblick. Ein Monteur, der gerade gebucht hat und seinen Saldo unverändert
 * sähe, würde zu Recht an der App zweifeln.
 *
 * DER EINTRITTSMONAT EBENSO, sobald seine Einträge mitkommen (Prüflauf
 * 25.09.2026, P1-15). Die Bilanz fasst den GANZEN Kalendermonat zusammen —
 * auch Buchungen vor dem Eintrittsdatum, etwa aus einer Probewoche oder
 * einem Import. `calcOverallSaldo` lässt sie weg, die Bilanz nicht; die
 * beiden Wege wichen um genau diese Tage voneinander ab. Mit
 * `eintrittsmonat` (den Einträgen AB dem Eintrittsdatum bis zum Ende seines
 * Monats) wird dieser eine Monat wie der laufende aus den Einzelbuchungen
 * gerechnet.
 */
export function saldoAusBilanzen(
  user: AppUser,
  bilanzen: Array<{
    monat: string;
    anwesendMin: number;
    krankTage: number;
    urlaubTage: number;
    abwesendHalbtage: number;
    /** Seit 30.09.2026 (4.1); ältere Bilanzen kennen die Spalte nicht. */
    berufsschuleTage?: number;
    /** Seit 04.10.2026 (Plan 10.3): ganztägige Freistellungen und stundenweise Minuten. */
    freistellungTage?: number;
    freigestelltMin?: number;
    /** Seit Runde 6 (M1): Schultage mit Unterrichtszeit, mit der Arbeit des Tages. */
    schultage?: Array<{ tag: string; unterrichtMin: number; arbeitMin: number }>;
    tage: string[];
  }>,
  laufenderMonat: TimeEntry[],
  halbeTage: boolean,
  eintrittsmonat?: TimeEntry[],
): SaldoResult {
  if (!fuehrtZeitkonto(user)) {
    return { saldoH: 0, hasConfig: false, daysWithoutEntry: 0 };
  }
  const initial = Number(user.initialOvertime ?? 0) || 0;
  if (!user.appStartDate) return { saldoH: initial, hasConfig: false, daysWithoutEntry: 0 };

  const weeklyH = wochenstundenVon(user.weeklyTargetHours);
  const workDays = user.workDays && user.workDays.length ? user.workDays : [1, 2, 3, 4, 5];
  const dailyH = weeklyH / workDays.length;

  const jetzt = new Date();
  const aktuellerMonat = `${jetzt.getFullYear()}-${String(jetzt.getMonth() + 1).padStart(2, '0')}`;

  let istMin = 0;
  const gebucht = new Set<string>();
  const startMonat = user.appStartDate.slice(0, 7);
  /*
    Nur ein Eintrittsmonat, der schon vorbei ist — der laufende kommt
    ohnehin aus `laufenderMonat`, und doppelt gezählt wäre er falsch.
  */
  const startAusEinzeln = !!eintrittsmonat && startMonat < aktuellerMonat;

  for (const b of bilanzen) {
    // Der laufende Monat kommt aus den Einträgen, nicht aus der Bilanz.
    if (b.monat >= aktuellerMonat) continue;
    if (startAusEinzeln && b.monat === startMonat) continue;
    istMin += b.anwesendMin;
    // Krank und Urlaub zählen als Tagessoll — bewertet ERST hier, mit der
    // aktuellen Konfiguration. Gespeichert ist nur die Anzahl.
    // Ein Krank- oder Urlaubstag am 24./31.12. schreibt nur einen halben
    // gut — so viel Soll hatte der Tag.
    const halbe = halbeTage ? b.abwesendHalbtage * 0.5 : 0;
    istMin += (b.krankTage + b.urlaubTage + (b.berufsschuleTage ?? 0) + (b.freistellungTage ?? 0) - halbe) * dailyH * 60;
    istMin += b.freigestelltMin ?? 0;
    /*
      SCHULTAGE MIT ARBEIT DANACH (Runde 6, M1): oben zählen sie mit dem
      Tagessoll; hier geht ab, was die Arbeit davon schon füllt
      (`schultagGutschriftMin`). Die Bilanz liefert dafür je Schultag mit
      Unterrichtszeit den Unterricht und die Arbeit des Tages.
    */
    for (const s of b.schultage ?? []) {
      const soll = tagesAnteil(s.tag, halbeTage) * dailyH * 60;
      istMin += schultagGutschriftMin(soll, s.unterrichtMin, s.arbeitMin) - soll;
    }
    for (const t of b.tage) {
      if (t >= user.appStartDate) gebucht.add(t);
    }
  }

  const heuteIso = todayStr();
  const einzeln = [
    ...laufenderMonat,
    // Nur die Tage des Eintrittsmonats — was der Aufrufer darüber hinaus
    // mitgibt, steckt schon in einer Bilanz.
    ...(startAusEinzeln ? eintrittsmonat!.filter((e) => e.date.slice(0, 7) === startMonat) : []),
  ];
  const arbeit = arbeitJeTag(einzeln);
  for (const e of einzeln) {
    // Nichts aus der Zukunft — siehe `calcOverallSaldo`.
    if (e.date < user.appStartDate || e.date > heuteIso) continue;
    gebucht.add(e.date);
    if (e.status === 'Anwesend') istMin += zeitkontoMin(e);
    else if (ganztagGutschreiben(e, heuteIso)) istMin += ganztagMinuten(user, e, halbeTage, arbeit);
    else istMin += freigestelltGutschreiben(e, heuteIso);
  }

  const pflicht = pflichtTage(user, new Date(`${user.appStartDate}T00:00:00`), new Date());
  const sollMin = sollMinuten(user, pflicht, halbeTage);
  const daysWithoutEntry = pflicht.filter((d) => !gebucht.has(d)).length;

  const saldoH = Math.round((initial + (istMin - sollMin) / 60) * 100) / 100;
  return { saldoH, hasConfig: true, daysWithoutEntry };
}

export interface MonthStats {
  /**
   * Ist für diesen Mitarbeiter überhaupt ein Eintritt hinterlegt?
   *
   * Ohne Eintrittsdatum ist kein Soll berechenbar — die Zahlen sind dann
   * nicht „null Stunden Rückstand", sondern GAR KEINE AUSSAGE. Ohne diesen
   * Unterschied zeigte die Ansicht ein sauberes 00:00 und sah damit aus wie
   * ein gepflegter Datensatz.
   */
  hasConfig: boolean;
  /**
   * Läuft dieser Monat noch?
   *
   * Dann ist das Soll ein Zwischenstand, der jeden Tag wächst — und keine
   * Monatsbilanz. Die Ansicht muss das sagen, sonst wird eine Zahl vom 10.
   * für ein Monatsergebnis gehalten.
   */
  istLaufend: boolean;
  weeklyTarget: number;
  yearlyVacation: number;
  dailyTargetH: number;
  workdaysInMonth: number;
  holidaysInMonth: number;
  /** Solltage — am 24./31.12. halbe, die Zahl kann also auf ,5 enden. */
  requiredDays: number;
  istMin: number;
  sollMin: number;
  saldoMin: number;
  krankDays: number;
  urlaubDays: number;
  /**
   * Stunden Zeitausgleich im Monat, in Minuten — ganztags zum Tagessoll,
   * stundenweise wie eingetragen. Nur eine AUSKUNFT: im Saldo stecken sie
   * schon, weil ein ZA-Tag Soll ohne Ist ist.
   */
  zaMin: number;
  /**
   * Berufsschule im Monat (4.1): Tage, und Stunden zum Tagessoll — für die
   * Lohn-CSV. Im Saldo stecken sie schon: ein Berufsschultag erfüllt das Soll.
   */
  berufsschuleDays: number;
  berufsschuleMin: number;
  /**
   * Krank ab Mittag (Z-8): Krankheitstage neben Arbeit und die Stunden, die sie
   * gutschreiben — die Lohnverrechnung zahlt an ihnen nur den Rest des Tages
   * fort. Stecken in `krankDays` und im Saldo schon.
   */
  krankNebenArbeitDays: number;
  krankNebenArbeitMin: number;
  /** Sonderurlaub (Dienstverhinderung) ganztags im Monat, in Tagen (Plan 10.3). */
  sonderurlaubDays: number;
  /** Pflegefreistellung ganztags, in Tagen. */
  pflegeDays: number;
  /** Unbezahlter Urlaub, in Tagen — zieht die Lohnverrechnung ab, nicht das Zeitkonto. */
  unbezahltDays: number;
  /** Stundenweiser Sonderurlaub und stundenweise Pflegefreistellung, in Minuten. */
  freigestelltMin: number;
  /**
   * Davon angerechnete Arztbesuche, in Minuten (E35). Steckt schon in
   * `freigestelltMin`; eigens ausgewiesen, weil die Lohnverrechnung die
   * Entgeltfortzahlung nach § 1154b Abs 5 ABGB / § 8 Abs 3 AngG getrennt vom
   * übrigen Sonderurlaub sehen will.
   */
  arztbesuchMin: number;
  yearlyUrlaubDays: number;
  /** Tage, die in diesem Jahr zur Verfügung stehen — siehe `urlaubsStand`. */
  urlaubsAnspruch: number;
  /** Stammt der Anspruch aus dem mitgebrachten Bestand? Für die Beschriftung. */
  urlaubAusAnfangsbestand: boolean;
  /** Rest am Monatsende (Z5): was am letzten Tag des Monats noch offen ist. */
  urlaubRest: number;
  /**
   * Davon schon verplant (Z5): Urlaubstage nach dem Monat im selben
   * Urlaubsjahr, die schon genehmigt bzw. gebucht sind.
   */
  urlaubVerplant: number;
  /** Anpassungen des Anspruchs in diesem Urlaubsjahr — steckt schon im Rest. */
  urlaubAngepasst: number;
}

/**
 * Monatsauswertung eines Mitarbeiters (Legacy:3061-3111).
 *
 * Das Tagessoll ist `weeklyTarget / workDays.length` — dieselbe Regel wie im
 * Gesamtsaldo (calcOverallSaldo). Der Prototyp teilte hier fest durch 5; bei
 * Teilzeit wichen Mitarbeiter- und Buchhaltungssicht dadurch voneinander ab.
 *
 * Weiterhin legacy-treu: Krank und Urlaub REDUZIEREN hier das Soll, statt zum
 * Ist zu zählen. Das ist die Darstellung, die die Lohnverrechnung erwartet —
 * der Gesamtsaldo schreibt sie stattdessen als vollen Solltag gut. Beide Wege
 * kommen auf dasselbe Ergebnis, zeigen es nur unterschiedlich auf.
 *
 * @param monthEntries Einträge des Nutzers im gewählten Monat
 * @param yearEntries  Einträge des Nutzers im gewählten Jahr (für den Resturlaub)
 * @param month        0-basiert (0 = Jänner)
 */
export function calcMonthStats(
  user: Pick<
    AppUser,
    'weeklyTargetHours' | 'yearlyVacationDays' | 'workDays' | 'appStartDate' | 'initialVacationDays' | 'tagessoll'
  > & Partial<Pick<AppUser, 'arbeitszeitVerlauf' | 'urlaubsanspruchVerlauf' | 'austritt' | 'eintritt' | 'fruehereDienste' | 'wiedereintritt'>>,
  monthEntries: TimeEntry[],
  yearEntries: TimeEntry[],
  year: number,
  month: number,
  halbeTage: boolean,
  urlaub: UrlaubsQuelle = {},
): MonthStats {
  /*
    NACH DEM AUSTRITT ZÄHLT NICHTS MEHR (Z2) — weder Ist noch Urlaub noch
    Krank; das Soll endet dort ohnehin (`pflichtTage`). Stehen gebliebene
    Tage danach gingen sonst in Lohn-CSV und Resturlaub.
  */
  if (user.austritt) {
    const bis = user.austritt;
    monthEntries = monthEntries.filter((e) => e.date <= bis);
    yearEntries = yearEntries.filter((e) => e.date <= bis);
    if (urlaub.verlauf) urlaub = { ...urlaub, verlauf: urlaub.verlauf.filter((p) => p.von <= bis) };
  }
  // Zwischen Austritt und Rückkehr (Z-5) ebenso wenig: dort bestand kein Dienstverhältnis.
  if (user.fruehereDienste?.length) monthEntries = monthEntries.filter((e) => !zwischenDiensten(user, e.date));
  /*
    WOCHENSTUNDEN UND TAGESSOLL DES MONATS (Z3), nicht die von heute: die
    Werte, die am letzten Tag des Monats galten. Gerechnet wird das Soll
    weiter je Tag (`pflichtTage`, `sollMinuten`); diese Zahlen stehen in der
    Zeile „Tagessoll“ und in der Lohn-CSV.
  */
  const imMonat = arbeitszeitAm(user, localDateStr(new Date(year, month + 1, 0)));
  const weeklyTarget = wochenstundenVon(imMonat.weeklyTargetHours);

  const workDays = imMonat.workDays && imMonat.workDays.length ? imMonat.workDays : [1, 2, 3, 4, 5];
  // Tagessoll über die tatsächlichen Arbeitstage — identisch zu
  // calcOverallSaldo. Der Prototyp teilte hier fest durch 5; bei einer
  // 4-Tage-Woche (32 h) ergab das 6,4 h/Tag statt 8,0 h/Tag, und Mitarbeiter
  // und Buchhaltung sahen für denselben Monat verschiedene Salden.
  const dailyTargetH = weeklyTarget / workDays.length;

  /**
   * Die Solltage kommen jetzt aus `pflichtTage` — derselben Quelle wie im
   * Zeitkonto und in der Lückenprüfung.
   *
   * Hier stand die Rechnung vorher ein zweites Mal, und sie zählte den GANZEN
   * Monat. Für einen abgeschlossenen Monat ist das richtig; für den laufenden
   * stand dadurch „00:00 von 176:00 · −176:00" — das Monatssoll gegen die
   * Stunden von zwei Tagen, als hätte jemand drei Wochen verschlafen, die
   * noch gar nicht stattgefunden haben. Genau so im Betrieb gesehen.
   *
   * `pflichtTage` hört bei gestern auf. Ein vergangener Monat liegt komplett
   * davor und ändert sich damit nicht — das halten die Tests fest.
   */
  const monatsStart = new Date(year, month, 1);
  const monatsEnde = new Date(year, month + 1, 0);
  const pflichtImMonat = pflichtTage(user, monatsStart, monatsEnde);
  const workdaysInMonth = pflichtImMonat.length;
  const holidaysInMonth = feiertageImZeitraum(user, monatsStart, monatsEnde);

  // Krankenstand zählt die Lohnverrechnung in Tagen, wie sie im Kalender
  // stehen; Urlaub in dem, was er vom Anspruch verbraucht (24./31.12. halb).
  const krankDays = monthEntries.filter((e) => e.status === 'Krank').length;
  const urlaubDays = tageGewicht(
    monthEntries.filter((e) => e.status === 'Urlaub').map((e) => e.date),
    halbeTage,
  );
  /*
    VOM SOLL GEHT NUR AB, WAS AUCH IM SOLL STECKT. Die Pflichttage reichen im
    laufenden Monat bis gestern; die Krank- und Urlaubstage des ganzen Monats
    davon abzuziehen, zog auch die künftigen ab. Gefunden im Prüflauf vom
    24.09.2026: eine Krankmeldung bis Monatsende machte „Soll bisher" um
    15 Stunden zu klein und den Saldo um genauso viel zu gut. Aus demselben
    Grund zählt ein Krank-Tag an einem freien Tag nicht.
  */
  const imSoll = new Set(pflichtImMonat);
  const abwesendImSoll = tageGewicht(
    [
      ...new Set(
        monthEntries
          .filter((e) => istGanztagsGutschrift(e) && imSoll.has(e.date))
          .map((e) => e.date),
      ),
    ],
    halbeTage,
  );
  const istMin = monthEntries.reduce((s, e) => s + zeitkontoMin(e), 0);
  const zaMin = monthEntries.reduce(
    (s, e) => s + zeitausgleichMin(e, tagessollStunden(user, e.date) * tagesAnteil(e.date, halbeTage)),
    0,
  );
  const schultage = monthEntries.filter((e) => e.status === 'Berufsschule');
  const berufsschuleDays = schultage.length;
  /*
    DER SCHULTAG MIT ARBEIT DANACH (Runde 6, M1) schreibt weniger als das
    Tagessoll gut (`schultagGutschriftMin`): die Arbeit füllt zuerst, was der
    Unterricht offen ließ. Hier, wo ein ganzer Tag das Soll mindert, bleibt
    der Unterschied als Soll stehen — sonst zählte die Arbeit doppelt.
  */
  const arbeit = arbeitJeTag(monthEntries);
  const teilGutschrift = (e: TimeEntry) =>
    ganztagMinuten(user, e, halbeTage, arbeit);
  const berufsschuleMin = Math.round(schultage.reduce((s, e) => s + teilGutschrift(e), 0));
  // Krank ab Mittag (Z-8): derselbe Unterschied am ersten Tag der Krankmeldung.
  const krankNebenArbeit = monthEntries.filter((e) => krankAusMeldung(e) && (arbeit.get(e.date) ?? 0) > 0);
  const krankNebenArbeitMin = Math.round(
    krankNebenArbeit.filter((e) => imSoll.has(e.date)).reduce((s, e) => s + teilGutschrift(e), 0),
  );

  /*
    SONDERURLAUB IM MONAT (Plan 10.3) — für Lohn-CSV und Stundennachweis.
    Ganztags in Tagen je Art; stundenweise in Minuten. Der unbezahlte Urlaub
    steht eigens da: ihn zieht die Lohnverrechnung ab, das Zeitkonto nicht.
  */
  const ganztagsFrei = (status: TimeEntry['status']) =>
    monthEntries.filter((e) => e.status === status && istGanztagsGutschrift(e)).length;
  const sonderurlaubDays = ganztagsFrei('Dienstverhinderung');
  const pflegeDays = ganztagsFrei('Pflegefreistellung');
  const unbezahltDays = ganztagsFrei('Unbezahlt');
  const freigestelltImMonat = monthEntries.reduce((s, e) => s + freigestelltMin(e), 0);
  const arztbesuchImMonat = monthEntries.filter(istArztbesuchTag).reduce((s, e) => s + freigestelltMin(e), 0);
  // Vom Soll geht nur ab, was im Soll steckt — wie bei den ganzen Tagen.
  const freigestelltImSoll = monthEntries.filter((e) => imSoll.has(e.date)).reduce((s, e) => s + freigestelltMin(e), 0);

  const requiredDays = Math.max(0, tageGewicht(pflichtImMonat, halbeTage) - abwesendImSoll);
  /*
    MIT EIGENEM TAGESSOLL (M5) je Tag: das Soll der Pflichttage minus das der
    Krank- und Urlaubstage darin. Ohne bleibt die bisherige Rechnung.
  */
  const sollGanzeTage = hatTagessoll(user) || hatArbeitszeitVerlauf(user)
    ? Math.round(
        Math.max(
          0,
          sollMinuten(user, pflichtImMonat, halbeTage) -
            sollMinuten(
              user,
              [...new Set(
                monthEntries
                  .filter((e) => istGanztagsGutschrift(e) && imSoll.has(e.date))
                  .map((e) => e.date),
              )],
              halbeTage,
            ),
        ),
      )
    : Math.round(requiredDays * dailyTargetH * 60);
  const teilRest = [...schultage, ...krankNebenArbeit]
    .filter((e) => imSoll.has(e.date))
    .reduce((s, e) => s + tagesAnteil(e.date, halbeTage) * tagessollStunden(user, e.date) * 60 - teilGutschrift(e), 0);
  const sollMitTeiltagen = sollGanzeTage + Math.round(teilRest);
  const sollMin = freigestelltImSoll > 0 ? Math.max(0, sollMitTeiltagen - freigestelltImSoll) : sollMitTeiltagen;

  /*
    DER RESTURLAUB KOMMT AUS `urlaubsStand` UND WIRD HIER NICHT GERECHNET.

    Hier stand `jahresanspruch - urlaubstage`. Das ist im ersten Jahr falsch:
    was jemand VOR der Inbetriebnahme genommen hat, steht in keiner
    Zeiterfassung, und die Zahl war um genau diese Tage zu hoch. Sie geht von
    hier in die Mitarbeiterübersicht, in die Lohn-CSV und in den
    Stundennachweis.

    `yearlyUrlaubDays` bleibt daneben stehen und zählt weiter ALLE Urlaubstage
    des Jahres: es ist eine Beobachtung („so viele Urlaubstage stehen in der
    App"), kein Anspruch. Die beiden Zahlen dürfen sich im Startjahr
    unterscheiden, und genau deshalb sind es zwei.
  */
  const yearlyUrlaubDays = tageGewicht(
    yearEntries.filter((e) => e.status === 'Urlaub').map((e) => e.date),
    halbeTage,
  );
  /*
    DER VERLAUF, NICHT DAS JAHR. Der Anspruch dieses Jahres hängt am Rest des
    Vorjahres; mit nur den Einträgen des angezeigten Jahres wäre der Übertrag
    immer null. Wer `verlauf` weglässt, bekommt die Einträge des Jahres — das
    ist richtig für ein Startjahr und für jeden Aufrufer, der keinen Übertrag
    kennt, und es ist genau das Verhalten von vorher.
  */
  const verlauf = urlaub.verlauf
    ?? yearEntries
      .filter((e) => e.status === 'Urlaub')
      .map((e) => ({ von: e.date, tage: tagesAnteil(e.date, halbeTage) }));
  /*
    DER URLAUBSSTAND AM MONATSENDE, nicht „im Kalenderjahr".

    Führt ein Betrieb sein Urlaubsjahr nicht nach dem Kalender, liegt ein
    Monat unter Umständen in einem anderen Urlaubsjahr als seine Jahreszahl —
    und ein Monat am Rand sogar in beiden. Gefragt ist hier der Stand, mit dem
    die Lohnverrechnung diesen Monat abschliesst; das ist der am letzten Tag.
    Beim Kalenderjahr — der Vorgabe — ist das schlicht `year`.
  */
  const urlaubsjahr = urlaubsJahrVon(
    localDateStr(monatsEnde),
    urlaub.regel?.jahresbeginn ?? JAHRESBEGINN_VORGABE,
  );
  /*
    DER STAND AM MONATSENDE (Durchsicht 15.11.2026, Z5) — wirklich am
    Monatsende. Hier gingen alle Urlaubstage des Verlaufs ein, auch die nach
    dem Monat: im März stand mit zehn genehmigten Tagen im August 15 statt 25,
    und derselbe Monat trug im April exportiert eine andere Zahl als im
    Dezember. Was danach im selben Urlaubsjahr schon genehmigt ist, steht
    eigens als „davon verplant“.
  */
  const monatsEndeIso = localDateStr(monatsEnde);
  const jahresbeginn = urlaub.regel?.jahresbeginn ?? JAHRESBEGINN_VORGABE;
  const stand = urlaubsStand(user, urlaubsjahr, verlauf.filter((p) => p.von <= monatsEndeIso), urlaub.regel, urlaub.anpassungen, monatsEndeIso);
  const urlaubVerplant = Math.round(verlauf
    .filter((p) => p.von > monatsEndeIso && urlaubsJahrVon(p.von, jahresbeginn) === urlaubsjahr)
    .reduce((s, p) => s + p.tage, 0) * 100) / 100;
  // Der Jahresanspruch des Urlaubsjahres, in dem der Monat endet (Z3).
  const yearlyVacation = urlaubsanspruchIm(user, urlaubsjahr);

  // Laufend heißt: der letzte Tag des Monats liegt noch vor uns.
  const heute = new Date();
  heute.setHours(0, 0, 0, 0);
  const istLaufend = monatsEnde >= heute;

  return {
    hasConfig: !!user.appStartDate,
    istLaufend,
    weeklyTarget,
    yearlyVacation,
    dailyTargetH,
    workdaysInMonth,
    holidaysInMonth,
    requiredDays,
    istMin,
    sollMin,
    saldoMin: istMin - sollMin,
    krankDays,
    urlaubDays,
    zaMin,
    berufsschuleDays,
    berufsschuleMin,
    krankNebenArbeitDays: krankNebenArbeit.length,
    krankNebenArbeitMin,
    sonderurlaubDays,
    pflegeDays,
    unbezahltDays,
    freigestelltMin: freigestelltImMonat,
    arztbesuchMin: arztbesuchImMonat,
    yearlyUrlaubDays,
    urlaubRest: stand.rest,
    urlaubVerplant,
    urlaubsAnspruch: stand.anspruch,
    urlaubAusAnfangsbestand: stand.ausAnfangsbestand,
    urlaubAngepasst: stand.angepasst,
  };
}

/**
 * Woher `calcMonthStats` seinen Urlaubsstand nimmt.
 *
 * Beides ist freiwillig, und das ist Absicht: ohne Angabe rechnet die
 * Funktion wie vorher — Einträge des Jahres, gesetzliche Vorgabe. Damit
 * bleibt jeder bestehende Aufruf gültig UND richtig; nur wer den Übertrag
 * sehen will, muss den Verlauf mitbringen.
 */
export interface UrlaubsQuelle {
  /** Alle Urlaubstage seit dem Startdatum — nicht nur die des Jahres. */
  verlauf?: readonly UrlaubsPosten[];
  regel?: UebertragRegel;
  /** Die geltenden Anpassungen des Anspruchs dieser Person. */
  anpassungen?: readonly AnspruchsAnpassung[];
}

export type CompletenessStatus = 'complete' | 'today_only' | 'missing';

export interface CompletenessResult {
  status: CompletenessStatus;
  missingCount: number;
  missingDates: string[];
}

/**
 * Vollständigkeitskontrolle je Mitarbeiter (Legacy:3139-3197). Da es keinen
 * Freigabe-Workflow gibt, ist das die faktische Kontrollinstanz der
 * Geschäftsführung: welcher Arbeitstag wurde nicht gebucht?
 *
 * Geprüft wird von Monatsanfang (bzw. appStartDate, falls später) bis GESTERN
 * — heute zählt nicht als Versäumnis. Feiertage brauchen keinen Eintrag.
 */
/**
 * Die Tage eines Zeitraums, für die tatsächlich eine ARBEITSPFLICHT besteht.
 *
 * Die eine Stelle, an der diese Frage beantwortet wird. Sie stand vorher
 * dreimal im Code — in `calcOverallSaldo`, in `calcMonthStats` und in der
 * Lückenprüfung — und alle drei antworteten unterschiedlich. Genau daraus
 * entstanden zwei Fehler, die im Betrieb zu sehen waren:
 *
 *   „25 Tage ohne Buchung, Di., 25.08., …" bei einem Nutzer OHNE hinterlegtes
 *   Eintrittsdatum. Ohne Eintritt ist nicht bekannt, ab wann jemand
 *   überhaupt zu buchen hat — jeder gemeldete Tag davor ist eine
 *   Unterstellung. `calcOverallSaldo` wusste das seit jeher und rechnete
 *   ohne Startdatum gar nicht; die Lückenprüfung fing einfach am
 *   Fensteranfang an.
 *
 *   „00:00 von 176:00 · −176:00" für den LAUFENDEN Monat. Das Monatssoll
 *   des ganzen Monats gegen die Stunden von zwei Tagen gerechnet — als
 *   hätte jemand drei Wochen verschlafen, die noch gar nicht stattgefunden
 *   haben.
 *
 * Drei Regeln, ab jetzt an einer Stelle:
 *
 *   1. OHNE EINTRITTSDATUM keine Pflicht. Nicht „ab Fensteranfang", nicht
 *      „ab Monatserstem" — gar keine. Eine Pflicht, deren Beginn niemand
 *      kennt, lässt sich nicht behaupten.
 *   2. NIE ÜBER GESTERN HINAUS. Der heutige Tag ist nicht vorbei, künftige
 *      erst recht nicht. Für einen abgeschlossenen Monat ändert das nichts,
 *      für den laufenden alles.
 *   3. Feiertage und freie Wochentage zählen nicht — Teilzeit über
 *      `workDays`, nicht über eine feste Fünf-Tage-Annahme.
 */
export function pflichtTage(
  user: Pick<AppUser, 'workDays' | 'appStartDate' | 'austritt'> & Partial<Pick<AppUser, 'arbeitszeitVerlauf' | 'weeklyTargetHours' | 'tagessoll' | 'fruehereDienste'>>,
  von: Date,
  bis: Date,
): string[] {
  /*
    NACH EINEM WIEDEREINTRITT (Z-5) hat jedes Dienstverhältnis sein eigenes
    Soll, vom Beginn bis zum Austritt; die Zeit dazwischen hat keines.
  */
  if (user.fruehereDienste?.length) {
    return sollAbschnitte(user).flatMap((d) =>
      pflichtTage({ ...user, fruehereDienste: [], appStartDate: d.start, austritt: d.austritt }, von, bis));
  }
  // Regel 1: ohne Eintritt keine Aussage.
  if (!user.appStartDate) return [];

  const workDays = user.workDays && user.workDays.length ? user.workDays : [1, 2, 3, 4, 5];

  const start = new Date(von);
  start.setHours(0, 0, 0, 0);
  const eintritt = new Date(`${user.appStartDate}T00:00:00`);
  if (eintritt > start) start.setTime(eintritt.getTime());

  // Regel 2: höchstens bis gestern.
  const heute = new Date();
  heute.setHours(0, 0, 0, 0);
  const gestern = new Date(heute);
  gestern.setDate(heute.getDate() - 1);

  const ende = new Date(bis);
  ende.setHours(0, 0, 0, 0);
  const schluss = gestern < ende ? gestern : ende;
  // Regel 3 (E87): höchstens bis zum Austritt — danach gibt es kein Soll mehr.
  if (user.austritt) {
    const austritt = new Date(`${user.austritt}T00:00:00`);
    if (austritt < schluss) schluss.setTime(austritt.getTime());
  }

  /*
    Regel 4 (Z3): mit Verlauf zählt jeder Abschnitt mit SEINEN Arbeitstagen.
    Ohne Verlauf der bisherige Weg.
  */
  const tage = hatArbeitszeitVerlauf(user)
    ? pflichtTageImVerlauf(user.arbeitszeitVerlauf!, start, schluss)
    : werktageImZeitraum(workDays, start, schluss);
  /*
    Regel 5 (Z11): ein Tag mit Tagessoll 0 ist kein Pflichttag — keine Lücke,
    keine Gutschrift. Nur wer überhaupt eine 0 trägt, wird je Tag geprüft;
    für alle anderen bleibt es beim bisherigen Weg.
  */
  return kenntNullSoll(user) ? tage.filter((t) => tagessollStunden(user as MitVerlauf, t) > 0) : tage;
}

/** Trägt die Person (oder ein Abschnitt ihres Verlaufs) irgendwo ein Soll von 0? */
function kenntNullSoll(user: Partial<Pick<AppUser, 'weeklyTargetHours' | 'tagessoll' | 'arbeitszeitVerlauf'>>): boolean {
  const null0 = (w: number | null | undefined, t: Record<string, number> | null | undefined) =>
    (w === 0 && !(t && Object.keys(t).length > 0)) || (!!t && Object.values(t).some((h) => Number(h) === 0));
  if (hatArbeitszeitVerlauf(user)) return user.arbeitszeitVerlauf!.some((e) => null0(e.wochenstunden, e.tagessoll));
  return null0(user.weeklyTargetHours, user.tagessoll);
}

/** Die Arbeitstage eines Zeitraums, Abschnitt für Abschnitt des Verlaufs. */
function pflichtTageImVerlauf(verlauf: readonly ArbeitszeitAbschnitt[], start: Date, schluss: Date): string[] {
  const tage: string[] = [];
  verlauf.forEach((e, i) => {
    const ab = i === 0 ? start : new Date(Math.max(start.getTime(), new Date(`${e.ab}T00:00:00`).getTime()));
    const naechster = verlauf[i + 1];
    let bis = schluss;
    if (naechster) {
      const vorNaechstem = new Date(`${naechster.ab}T00:00:00`);
      vorNaechstem.setDate(vorNaechstem.getDate() - 1);
      if (vorNaechstem < bis) bis = vorNaechstem;
    }
    if (ab > bis) return;
    const workDays = e.arbeitstage && e.arbeitstage.length ? e.arbeitstage : [1, 2, 3, 4, 5];
    tage.push(...werktageImZeitraum(workDays, ab, bis));
  });
  return tage;
}

/** Die Feiertage, die in denselben Zeitraum fallen — nur zur Anzeige. */
export function feiertageImZeitraum(
  user: Pick<AppUser, 'workDays' | 'appStartDate' | 'austritt'> & Partial<Pick<AppUser, 'arbeitszeitVerlauf' | 'weeklyTargetHours' | 'tagessoll' | 'fruehereDienste'>>,
  von: Date,
  bis: Date,
): number {
  // Wie `pflichtTage`: je Dienstverhältnis.
  if (user.fruehereDienste?.length) {
    return sollAbschnitte(user).reduce((n, d) =>
      n + feiertageImZeitraum({ ...user, fruehereDienste: [], appStartDate: d.start, austritt: d.austritt }, von, bis), 0);
  }
  if (!user.appStartDate) return 0;
  const workDays = user.workDays && user.workDays.length ? user.workDays : [1, 2, 3, 4, 5];
  const start = new Date(von);
  start.setHours(0, 0, 0, 0);
  const eintritt = new Date(`${user.appStartDate}T00:00:00`);
  if (eintritt > start) start.setTime(eintritt.getTime());
  const heute = new Date();
  heute.setHours(0, 0, 0, 0);
  const gestern = new Date(heute);
  gestern.setDate(heute.getDate() - 1);
  const ende = new Date(bis);
  ende.setHours(0, 0, 0, 0);
  const schluss = gestern < ende ? gestern : ende;
  // Wie `pflichtTage`: nach dem Austritt (E87) zählt kein Tag mehr.
  if (user.austritt) {
    const austritt = new Date(`${user.austritt}T00:00:00`);
    if (austritt < schluss) schluss.setTime(austritt.getTime());
  }

  let n = 0;
  const mitVerlauf = hatArbeitszeitVerlauf(user);
  for (const tag = new Date(start); tag <= schluss; tag.setDate(tag.getDate() + 1)) {
    // Mit Verlauf (Z3) die Arbeitstage dieses Tages.
    const tageHier = mitVerlauf
      ? (arbeitszeitAm(user as MitVerlauf, localDateStr(tag)).workDays ?? [])
      : workDays;
    const arbeitstage = tageHier.length ? tageHier : [1, 2, 3, 4, 5];
    if (arbeitstage.includes(tag.getDay()) && isAustrianHoliday(tag)) n++;
  }
  return n;
}

/**
 * Welche Pflichttage ohne Buchung geblieben sind.
 *
 * Nur noch die Differenz aus `pflichtTage` und dem Gebuchten — die Regeln
 * darüber, welcher Tag überhaupt zählt, stehen nicht mehr hier.
 */
export function offeneWerktage(
  user: Pick<AppUser, 'workDays' | 'appStartDate'> & Partial<Pick<AppUser, 'fruehereDienste'>>,
  entries: Pick<TimeEntry, 'date'>[],
  von: Date,
  bis: Date,
): string[] {
  const gebucht = new Set(entries.map((e) => e.date));
  return pflichtTage(user, von, bis).filter((d) => !gebucht.has(d));
}

export function calcCompleteness(
  user: Pick<AppUser, 'workDays' | 'appStartDate'>,
  monthEntries: TimeEntry[],
  year: number,
  month: number,
): CompletenessResult {
  const workDays = user.workDays && user.workDays.length ? user.workDays : [1, 2, 3, 4, 5];

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const bookedDates = new Set(monthEntries.map((e) => e.date));

  // Dieselbe Regel wie ueberall sonst, nur auf den Monat angewandt.
  const missingDates = offeneWerktage(
    user,
    monthEntries,
    new Date(year, month, 1),
    new Date(year, month + 1, 0),
  );

  if (missingDates.length > 0) {
    return { status: 'missing', missingCount: missingDates.length, missingDates };
  }

  // Alles Vergangene gedeckt — steht heute noch aus?
  const todayOpen =
    workDays.includes(today.getDay()) &&
    !bookedDates.has(localDateStr(today)) &&
    !isAustrianHoliday(today) &&
    today.getFullYear() === year &&
    today.getMonth() === month;

  return { status: todayOpen ? 'today_only' : 'complete', missingCount: 0, missingDates: [] };
}

export interface ProjectHours {
  projectNumber: string;
  /** Facharbeiterminuten — nur diese zählen gegen das Budget. */
  fachMin: number;
  /** Helferminuten — kostenneutral für das Budget (Legacy:3684). */
  helperMin: number;
  /** Lehrlingsminuten, die nicht ins Budget zählen (`budgetArt`, 03.10.2026). */
  lehrlingMin: number;
  entries: TimeEntry[];
}

/**
 * Vergleichsschlüssel für Projektnummern: gleicht ein historisch gewachsenes
 * `PR-`-Präfix an, damit `2025-001` und `PR-2025-001` dasselbe Projekt sind.
 */
export function normProjectNumber(nr?: string): string {
  return (nr ?? '').trim().replace(/^PR-/i, '');
}

/**
 * Gruppiert Zeiteinträge nach Baustelle und trennt Fach- von Helferzeit
 * (Legacy:3510-3549). Nur Anwesenheit mit Projektbezug zählt.
 */
export function groupProjectHours(entries: TimeEntry[]): ProjectHours[] {
  const map = new Map<string, ProjectHours>();
  for (const e of entries) {
    if (e.status !== 'Anwesend' || !e.projectNumber) continue;
    const min = calcWorkMin(e);
    if (min <= 0) continue;
    const key = normProjectNumber(e.projectNumber);
    const cur = map.get(key) ?? { projectNumber: key, fachMin: 0, helperMin: 0, lehrlingMin: 0, entries: [] };
    const art = budgetArt(e);
    if (art === 'helfer') cur.helperMin += min;
    else if (art === 'lehrling') cur.lehrlingMin += min;
    else cur.fachMin += min;
    cur.entries.push(e);
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => a.projectNumber.localeCompare(b.projectNumber));
}

/**
 * Minuten als Dezimalstunden mit KOMMA — „16,5".
 *
 * WARUM DAS HIER STEHT UND NICHT ZWEIMAL IN DEN ANSICHTEN. Das Dashboard
 * rechnete selbst (`Math.round(min / 60 * 10) / 10`) und gab die Zahl roh
 * aus; JavaScript schreibt sie mit PUNKT. Auf der Startseite stand damit
 * „39.5 von 40 h", in der Projektauswertung „39,5 h" — dieselbe Zahl,
 * zweierlei Schreibweise, in einer deutschsprachigen Oberfläche.
 *
 * Immer EINE Nachkommastelle, auch bei glatten Werten: „40,0" neben „39,5"
 * liest sich als Reihe, „40" neben „39,5" als Bruch in der Darstellung.
 */
/**
 * Eine Stundenzahl, wie sie gespeichert ist — Budget, Kalkulation: „3,5",
 * „40", nie „3.5" (Launch-Check 25.09.2026). Anders als `fmtStd` ohne
 * erzwungene Nachkommastelle: ein Budget von 40 h ist keine Messung.
 */
export function fmtStunden(h: number): string {
  return new Intl.NumberFormat('de-AT', { maximumFractionDigits: 2 }).format(h);
}

export function fmtStd(min: number): string {
  return (min / 60).toFixed(1).replace('.', ',');
}

/** Die Breite des Budgetbalkens — er endet am Rand, die Zahl daneben nicht. */
export function balkenBreite(pct: number): string {
  return `${Math.min(Math.max(pct, 0), 100)}%`;
}

export interface BudgetState {
  /**
   * Ausschöpfung in Prozent — die ECHTE Zahl, auch über 100; null ohne
   * hinterlegtes Budget. Gedeckelt wird nur der Balken (`balkenBreite`):
   * 6 von 5 h stand als „100 %, über Budget" da statt 120 % (Launch-Check
   * 25.09.2026, M11).
   */
  pct: number | null;
  /** true, sobald die Fachzeit das Budget ECHT überschreitet. */
  over: boolean;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
}

/**
 * Budget-Ampel einer Baustelle (Legacy:3597-3601).
 * Genau 100 % gilt noch NICHT als Überschreitung — erst darüber wird es rot.
 * Ohne hinterlegtes Budget gibt es bewusst keine Ampel statt einer falschen.
 */
export function calcBudgetState(fachMin: number, estimatedHours?: number): BudgetState {
  if (!estimatedHours || estimatedHours <= 0) {
    return { pct: null, over: false, tone: 'neutral' };
  }
  const usedH = fachMin / 60;
  const raw = (usedH / estimatedHours) * 100;
  const over = usedH > estimatedHours;
  return {
    pct: Math.round(raw),
    over,
    tone: over ? 'danger' : raw >= 80 ? 'warning' : 'success',
  };
}
