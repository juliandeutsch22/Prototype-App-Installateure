/**
 * Aliquoter Urlaubsanspruch — eine Rechnung für drei Fragen.
 *
 * 1. Wie viel Anspruch hat jemand, der mitten im Urlaubsjahr eintritt?
 *    (`aliquoterAnspruch` in der Benutzeranlage)
 * 2. Um wie viel sinkt der Anspruch durch einen längeren unbezahlten Urlaub?
 *    (`kuerzungsVorschlag`, Plan 10.3)
 * 3. Was wird aus dem Urlaub, wenn sich die Zahl der Arbeitstage ändert?
 *    (`umrechnungsVorschlag`, Z-10)
 *
 * Jedes Mal: Jahresanspruch × Kalendertage ÷ Tage des Urlaubsjahres, auf
 * zwei Stellen. Stünde die Formel zweimal, rundete sie nach der ersten
 * Änderung an einer Stelle anders als an der anderen.
 */

/** Kalendertage von `von` bis ausschließlich `bis` (ISO-Daten, ohne Zeitzone). */
export function tageZwischen(von: string, bis: string): number {
  const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((utc(bis) - utc(von)) / 86_400_000);
}

/** Jahresanspruch × Tage ÷ Tage des Jahres, auf zwei Stellen. */
export function aliquot(jahresanspruch: number, tage: number, jahresTage: number): number {
  if (jahresTage <= 0) return 0;
  return Math.round(((jahresanspruch * tage) / jahresTage) * 100) / 100;
}

/** Das Urlaubsjahr eines Datums, benannt nach dem Kalenderjahr seines Beginns. */
function urlaubsjahrVon(iso: string, beginn: string): number {
  const jahr = Number(iso.slice(0, 4));
  return iso.slice(5, 10) >= beginn ? jahr : jahr - 1;
}

/** Ein ISO-Datum plus `n` Tage. */
function plusTage(iso: string, n: number): string {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n));
  return d.toISOString().slice(0, 10);
}

export interface KuerzungsTeil {
  urlaubsjahr: number;
  /** Kalendertage des Zeitraums in diesem Urlaubsjahr. */
  kalendertage: number;
  /** Tage dieses Urlaubsjahres (365 oder 366). */
  jahresTage: number;
  /** Vorschlag: um so viele Tage sinkt der Anspruch (positiv). */
  tage: number;
}

/**
 * DIE KÜRZUNG DURCH EINEN UNBEZAHLTEN URLAUB, je Urlaubsjahr.
 *
 * Über einen Jahreswechsel des Urlaubsjahres hinweg trifft jedes Jahr nur
 * sein Teil — der Dezember gehört zum alten, der Jänner zum neuen.
 *
 * @param von erster Tag (einschließlich)
 * @param bis letzter Tag (einschließlich)
 * @param beginn 'MM-DD', an dem das Urlaubsjahr beginnt
 */
export function kuerzungsVorschlag(
  jahresanspruch: number,
  von: string,
  bis: string,
  beginn = '01-01',
): KuerzungsTeil[] {
  if (bis < von) return [];
  const teile: KuerzungsTeil[] = [];
  let ab = von;
  while (ab <= bis) {
    const jahr = urlaubsjahrVon(ab, beginn);
    const naechster = `${jahr + 1}-${beginn}`;
    const ende = plusTage(bis, 1) < naechster ? plusTage(bis, 1) : naechster;
    const kalendertage = tageZwischen(ab, ende);
    const jahresTage = tageZwischen(`${jahr}-${beginn}`, naechster);
    teile.push({ urlaubsjahr: jahr, kalendertage, jahresTage, tage: aliquot(jahresanspruch, kalendertage, jahresTage) });
    ab = ende;
  }
  return teile;
}

export interface UmrechnungsVorschlag {
  /** Anpassungen je Urlaubsjahr, älteste zuerst; ein Jahr ohne Änderung fehlt. */
  anpassungen: Array<{ urlaubsjahr: number; tage: number }>;
  /** Urlaubstage pro Jahr mit den neuen Arbeitstagen — und ab welchem Urlaubsjahr sie gelten. */
  jahresanspruch: { ab: number; tage: number };
}

const halbe = (n: number) => Math.round(n * 2) / 2;

/**
 * DER URLAUB BEIM WECHSEL DER ARBEITSTAGE (Z-10, Kanzlei-Recherche K-3).
 *
 * Der gesetzliche Urlaub sind Wochen; die App führt Tage. Wer von fünf auf
 * drei Arbeitstage geht, braucht für dieselbe Woche weniger davon.
 *
 *  - MEHR ARBEITSTAGE: was am Stichtag offen ist, wird im Verhältnis
 *    aufgewertet (RS0129703, OGH 9 ObA 20/14b) — auch aus dem laufenden Jahr.
 *    Damit ist der schon verbrauchte Urlaub vor dem Abzug mit aufgewertet:
 *    (15 − 6) Tage zu drei Arbeitstagen sind drei Wochen, also 15 Tage zu fünf.
 *  - WENIGER ARBEITSTAGE: Erworbenes bleibt in Tagen stehen (EuGH C-486/08,
 *    C-415/12). Weniger wird nur der Teil des laufenden Jahres nach dem
 *    Stichtag, nach Kalendertagen und auf halbe gerundet.
 *
 * Nur ein Vorschlag. Es gibt Betriebe, die günstiger rechnen; übernommen wird
 * er von Hand.
 */
export function umrechnungsVorschlag(e: {
  /** Ab wann die neuen Arbeitstage gelten. */
  ab: string;
  /** 'MM-DD' — wann das Urlaubsjahr beginnt. */
  beginn: string;
  tageAlt: number;
  tageNeu: number;
  /** Urlaubstage pro Jahr im Urlaubsjahr des Stichtags, mit den alten Arbeitstagen. */
  jahresanspruch: number;
  /** Dasselbe für das Urlaubsjahr danach — dort kann schon ein höherer Anspruch eingetragen sein. */
  folgeanspruch: number;
  /** Was am Stichtag offen ist, je Jahrgang — das laufende Urlaubsjahr eingeschlossen. */
  offen: ReadonlyArray<{ jahr: number; offen: number }>;
}): UmrechnungsVorschlag | null {
  if (e.tageAlt === e.tageNeu || e.tageAlt <= 0 || e.tageNeu <= 0) return null;
  const jahr = urlaubsjahrVon(e.ab, e.beginn);
  const beginn = `${jahr}-${e.beginn}`;
  const naechster = `${jahr + 1}-${e.beginn}`;
  const verhaeltnis = e.tageNeu / e.tageAlt;
  const neu = Math.round(e.jahresanspruch * verhaeltnis);
  // Beginnen die neuen Arbeitstage mit dem Urlaubsjahr, trägt schon sein Jahresanspruch den Unterschied.
  const vonBeginnAn = e.ab === beginn;
  const anpassungen = e.offen
    .filter((g) => g.jahr < jahr || !vonBeginnAn)
    .map((g) => ({
      urlaubsjahr: g.jahr,
      tage: verhaeltnis > 1
        ? halbe(Math.max(0, g.offen) * (verhaeltnis - 1))
        : g.jahr === jahr
          ? -halbe(aliquot(e.jahresanspruch - neu, tageZwischen(e.ab, naechster), tageZwischen(beginn, naechster)))
          : 0,
    }))
    .filter((a) => a.tage !== 0)
    .sort((a, b) => a.urlaubsjahr - b.urlaubsjahr);
  return { anpassungen, jahresanspruch: { ab: vonBeginnAn ? jahr : jahr + 1, tage: vonBeginnAn ? neu : Math.round(e.folgeanspruch * verhaeltnis) } };
}
