/**
 * DIE MONATSAUSWERTUNG DER BUCHHALTUNG: Monatszahlen je Person, Lückenprüfung
 * und Stunden je Baustelle.
 *
 * Eigene Datei, nicht mehr in `time.ts` (Paket 21): `time.ts` lädt mit dem
 * Start, weil ihn schon die Hülle braucht. Das hier rechnen nur
 * Mitarbeiterübersicht, Exporte und Projektauswertung — und mit jeder neuen
 * Regel wuchs, was jeder Monteur vor dem ersten Bild lädt. Tagessoll,
 * Pflichttage und Urlaubsstand bleiben in `time.ts`: dieselben Regeln gelten
 * im Zeitkonto.
 */
import type { AppUser, TimeEntry } from '@/types';
import { sollAbschnitte, zwischenDiensten } from './dienst';
import { budgetArt } from './einstufung';
import { istArztbesuchTag } from '@shared/freistellungGrund';
import { arbeitJeTag, freigestelltMin, krankAusMeldung } from '@shared/arbeitszeit';
import {
  arbeitszeitAm, calcWorkMin, ganztagMinuten, hatArbeitszeitVerlauf, hatTagessoll, isAustrianHoliday, istGanztagsGutschrift,
  JAHRESBEGINN_VORGABE, localDateStr, normProjectNumber, offeneWerktage, pflichtTage, sollMinuten, tageGewicht, tagesAnteil,
  tagessollStunden, urlaubsanspruchIm, urlaubsJahrVon, urlaubsStand, wochenstundenVon, zeitausgleichMin, zeitkontoMin,
  type AnspruchsAnpassung, type MitVerlauf, type UebertragRegel, type UrlaubsPosten,
} from './time';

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
