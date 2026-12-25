import { exportSpalten, spaltenKopf, spaltenWert, type ZeitfeldAnzeige, type ZeitfeldWert } from '@/lib/zeitfelder';
import type { AppUser, TimeEntry } from '@/types';
import { PETROL } from '@/lib/belegLayout';
import { calcWorkMin, gezaehlteWegzeit, zeitkontoMin } from '@/lib/time';
import { calcMonthStats, groupProjectHours, type MonthStats } from '@/lib/monatsauswertung';
import { zuschlagszeit, kennzeichen } from './zuschlaege';
import { ueberstundenNachTagesgrenze } from './ueberstunden';
import { nachtArbeitMin, type Nachtzeit, type UeberstundenRegel } from '@/lib/lohnregeln';
import { csvZelle } from '@/lib/csvZelle';
import { EINSTUFUNGEN, istLehrlingssatz, lehrjahr, satzklasse, type EinstufungDerPerson } from '@/lib/einstufung';

/**
 * Exporte der Mitarbeiterübersicht (portiert aus Legacy:3776-3865 und
 * 8244-8429). Erlaubt für Buchhaltung/GF/Administrator — dieselbe Grenze wie
 * die Übersicht selbst.
 *
 * Bewusste Abweichungen vom Legacy, die dort Fehler waren:
 * - Datum durchgängig de-AT mit führender Null (27.08.2026). Das Legacy
 *   mischte de-DE ohne Null (27.8.2026) und de-AT je nach Export.
 * - Arbeitsminuten immer über calcWorkMin/zeitkontoMin (auf 0 begrenzt). Eine der
 *   CSV-Varianten rechnete ohne Begrenzung und konnte negative Stunden
 *   ausgeben, wenn Ende vor Beginn lag.
 * - JEDES Feld wird escaped, nicht nur der Kommentar. Ein Semikolon im
 *   Kundennamen zerschoss im Legacy die ganze Datei.
 * - Briefkopf kommt aus dem companies-Dokument statt hartkodiert.
 */

const MONTHS = [
  'Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

/*
  Die Produktfarbe Petrol (`--brand-fixed`). Hier stand #003366, das Marineblau
  einer älteren Fassung — das einzige Blau in der ganzen App (Prüflauf
  24.09.2026, C1).
*/
export const BRAND_RGB: [number, number, number] = PETROL;

const WEGZEIT_SPALTE = 'Wegzeit zählt zur Arbeitszeit';

/*
  EINE RUNDUNGSREGEL FÜR MINUTEN (Z8, Durchsicht 15.11.2026).

  Minuten werden als Hundertstelstunden ausgegeben, kaufmännisch gerundet,
  in ganzen Zahlen gerechnet (`hundertstel`) — nicht über `toFixed` auf
  einer Kommazahl. Steht unter einer Spalte eine Summe (das „Ist“ unter den
  Tagen, „Gesamt“ unter den Baustellen), wird die Spalte so gerundet, dass
  sie auf genau diese Summe aufgeht (`stundenSpalte`): bisher ergaben 20 Tage
  zu 7:40 je Zeile 7,67, zusammen 153,40, das Ist aber 153,33 — wer in der
  Lohnverrechnung die Zeilen summierte, hatte 4 Minuten mehr.
*/

/** Hundertstelstunden einer Minutenzahl, kaufmännisch (halbe weg von null). */
function hundertstel(min: number): number {
  const h = (Math.abs(min) * 100) / 60;
  return Math.sign(min) * Math.round(h);
}

/** Hundertstelstunden als deutsche Dezimalzahl („7,67“) — ohne Umweg über eine Kommazahl. */
function hundertstelText(h: number): string {
  const betrag = Math.abs(h);
  return `${h < 0 ? '-' : ''}${Math.floor(betrag / 100)},${String(betrag % 100).padStart(2, '0')}`;
}

/** Minuten als Dezimalstunden ("7,50"). */
export function hours(min: number): string {
  return hundertstelText(hundertstel(min));
}

/**
 * EINE SPALTE, UNTER DER EINE SUMME STEHT: jede Zeile ist der Zuwachs der
 * gerundeten laufenden Summe. Damit geht die Spalte genau auf `hours(Summe)`
 * auf, und keine Zeile weicht um eine Hundertstelstunde oder mehr von ihrem
 * genauen Wert ab. Gleiche Minuten können dabei um 0,01 verschieden stehen
 * (7,67 und 7,66 für 7:40) — der Preis dafür, dass die Summe stimmt.
 */
export function stundenSpalte(minuten: readonly number[]): string[] {
  let summe = 0;
  let vorher = 0;
  return minuten.map((m) => {
    summe += m;
    const jetzt = hundertstel(summe);
    const zeile = jetzt - vorher;
    vorher = jetzt;
    return hundertstelText(zeile);
  });
}

/**
 * Eine Anzahl Tage für die CSV: ganze wie bisher („3"), sonst mit Komma
 * („4,5"). Halbe gibt es seit dem 24./31. Dezember, Bruchteile beim
 * anteiligen Anspruch — „4.5" mit Punkt liest ein österreichisches Excel als
 * Datum oder Text, und keine Summe ginge auf.
 */
function tage(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100).replace('.', ',');
}

/** 'YYYY-MM-DD' -> '27.08.2026'. */
export function fmtDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * CSV-Feld absichern — Quoting und die Entschärfung von Formeln stehen in
 * `lib/csvZelle.ts`, gemeinsam mit den Rechnungsexporten.
 */
const cell = csvZelle;

function row(values: unknown[]): string {
  return values.map(cell).join(';');
}

/**
 * Löst den Download aus. Das BOM ist nötig, damit Excel die Datei als UTF-8
 * liest — ohne es werden Umlaute zerstört.
 */
export function downloadCsv(content: string, filename: string): void {
  // BOM als \uFEFF-Escape statt als unsichtbares Zeichen im Quelltext: sonst
  // sieht niemand, dass es da ist, und der nächste Editor frisst es.
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Dateinamen-tauglich, Umlaute bleiben erhalten. */
function safeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9äöüÄÖÜß]/g, '_');
}

/** „Max Huber (Personalnummer 17)“ — der Kopf jeder Datei zu einer Person (Z-13). */
export function nameMitNummer(u: Pick<AppUser, 'name' | 'personalnummer'>): string {
  return u.personalnummer ? `${u.name} (Personalnummer ${u.personalnummer})` : u.name;
}

/** Im Dateinamen dasselbe: zwei Personen mit demselben Namen ergäben sonst zweimal dieselbe Datei. */
const dateiPerson = (u: AppUser) => safeName(u.personalnummer ? `${u.name}_${u.personalnummer}` : u.name);

/**
 * Die Lohnregeln des Betriebs (Paket 2c): Nachtzeit und Überstundenmodell.
 * Ohne Angabe 22–6 Uhr und Zeitkonto — die Ausleitung wie bisher.
 */
export interface Lohnregeln {
  nacht?: Nachtzeit;
  ueberstunden?: UeberstundenRegel;
}

const mitTagesgrenze = (l: Lohnregeln) => l.ueberstunden?.modell === 'tagesgrenze';

/**
 * DIE FREIEN ZEITFELDER IM EXPORT (M06b): je Feld eine Spalte, ANGEHÄNGT
 * hinter die letzte bisherige — wie „Zeitausgleich(Std)“ seinerzeit. Eine
 * Lohnverrechnung, die die Spalten nach ihrer Stelle liest, findet alles
 * Bisherige, wo es war. Ohne Felder bleibt die Datei Zeichen für Zeichen,
 * wie sie war.
 */
export interface ExportZeitfelder {
  definitionen: readonly ZeitfeldAnzeige[];
  /** Die Werte je Buchung (Kennung). */
  werte: ReadonlyMap<string, Record<string, ZeitfeldWert>>;
}

function feldSpalten(z: ExportZeitfelder | undefined, eintraege: readonly TimeEntry[]): ZeitfeldAnzeige[] {
  return z ? exportSpalten(z.definitionen, z.werte, eintraege.map((e) => e.id)) : [];
}

export interface UserWithEntries {
  user: AppUser;
  monthEntries: TimeEntry[];
  stats: MonthStats;
  /**
   * Buchungen der Person in der Kalenderwoche vor dem Monatsersten — nur für
   * die Überstunden ab der 51. Wochenstunde (KV Metallgewerbe).
   */
  vorlauf?: TimeEntry[];
  /**
   * Deaktiviert (ausgeschieden), mit Buchungen im Monat. Ohne Austrittsdatum
   * sind Soll, Saldo und Resturlaub keine Aussage: die Felder bleiben leer.
   */
  deaktiviert?: boolean;
  /**
   * Das Zeitkonto am Monatsende und die Auszahlungen des Monats (Z-13 Teil 2,
   * `zeitkontoMonatsende`). Fehlt es an allen Zeilen, fehlen die zwei Spalten.
   */
  zeitkonto?: { saldoH: number; ausbezahltMin: number };
}

/* ------------------------------------------------------------------ */
/* 1) Monats-CSV über alle Mitarbeiter                                 */
/* ------------------------------------------------------------------ */

/** Die Einstufung ohne Lehrjahr — das steht in der eigenen Spalte daneben. */
function einstufungSpalte(u: EinstufungDerPerson): string {
  return u.einstufung ? EINSTUFUNGEN.find((s) => s.wert === u.einstufung)?.name ?? '' : '';
}

function lehrjahrSpalte(u: EinstufungDerPerson, tag: string): string | number {
  if (u.einstufung !== 'lehrling' || !u.lehrbeginn || !u.lehrzeitMonate) return '';
  return lehrjahr(u.lehrbeginn, u.lehrzeitMonate, tag);
}

/**
 * Monatsexport (Legacy:3803-3828): Detailzeilen, danach eine Zusammenfassung
 * je Mitarbeiter. Die drei Blöcke stehen bewusst in EINER Datei — so wie es
 * die Lohnverrechnung gewohnt ist.
 */
export function buildMonthCsv(
  rows: UserWithEntries[],
  year: number,
  month: number,
  halbeTage: boolean,
  lohn: Lohnregeln = {},
  /** Alle Buchungen des Monats, auch ohne Zeitkonto — für die Projektauswertung (M25). */
  projektEintraege?: TimeEntry[],
  /** Die freien Zeitfelder (M06b) — hinten angehängt. */
  zeitfelder?: ExportZeitfelder,
  /**
   * Der Monatsabschluss, wenn der Monat zu ist (Z-7) — als eigene erste
   * Zeile, damit die Lohnverrechnung sieht, welchen Stand sie hat. Ohne Abschluss ist die Datei zeichengleich wie bisher.
   */
  abschluss?: string,
): string {
  const lines: string[] = abschluss ? [row([abschluss])] : [];
  const felder = feldSpalten(zeitfelder, rows.flatMap((r) => r.monthEntries));
  /*
    PERSONALNUMMER (Z-13), in beiden Blöcken ganz hinten und nur, wenn jemand
    in der Datei eine hat: wer keine führt, bekommt sie Zeichen für Zeichen
    wie bisher. Auch an den Zeilen oben, denn dort steht sonst nur der Name.
  */
  const mitPersonalnummer = rows.some((r) => !!r.user.personalnummer);
  /*
    ZÄHLT DIE WEGZEIT (Z-14, K-5)? Je Zeile ja oder nein, damit die
    Lohnverrechnung die Wegzeitvergütung nach Kollektivvertrag nicht für
    Minuten rechnet, die schon Arbeitszeit sind. Die Spalte steht hinter allen
    anderen und nur, wo in der Datei eine Wegzeit zählt.
  */
  const mitWegzeit = rows.some((r) => r.monthEntries.some((e) => gezaehlteWegzeit(e) > 0));

  lines.push(
    row([
      'Mitarbeiter', 'Datum', 'Status', 'Kunde/Baustelle', 'Projektnummer', 'Fahrzeug',
      'Startzeit', 'Endzeit', 'Pause(Min)', 'Wegzeit(Min)', 'Kommentar',
      'Arbeitszeit(Std)', 'Gesamtzeit(Std)',
      // Die Rechnung stellt aus genau diesen beiden Kennzeichen Positionen
      // mit Aufschlag zusammen. Fehlten sie hier, verrechnete der Betrieb
      // einen Zuschlag, den die Lohnverrechnung nie zu sehen bekommt.
      'Nacht', 'Notdienst',
      // M06b: die freien Zeitfelder, ganz hinten.
      ...felder.map(spaltenKopf),
      ...(mitPersonalnummer ? ['Personalnummer'] : []),
      ...(mitWegzeit ? [WEGZEIT_SPALTE] : []),
    ]),
  );

  const all = rows
    .flatMap(({ user, monthEntries }) => monthEntries.map((e) => ({ user, e })))
    .sort((a, b) => a.e.date.localeCompare(b.e.date));

  /*
    JE PERSON GEHT DIE SPALTE AUF IHR IST AUF (Z8): gerundet wird über ihre
    Zeilen in der Reihenfolge der Datei, auch wenn dazwischen Zeilen anderer
    stehen.
  */
  const arbeitText = new Map<TimeEntry, string>();
  const gesamtText = new Map<TimeEntry, string>();
  for (const { user } of rows) {
    const ihre = all.filter((x) => x.user === user).map((x) => x.e);
    const arbeit = stundenSpalte(ihre.map((e) => zeitkontoMin(e)));
    const gesamt = stundenSpalte(ihre.map((e) => calcWorkMin(e) + (Number(e.travelTime ?? 0) || 0)));
    ihre.forEach((e, i) => { arbeitText.set(e, arbeit[i]); gesamtText.set(e, gesamt[i]); });
  }

  for (const { user, e } of all) {
    const travel = Number(e.travelTime ?? 0) || 0;
    lines.push(
      row([
        e.userName || user.name,
        fmtDate(e.date),
        e.status,
        e.customerName ?? '',
        e.projectNumber ?? '',
        e.vehiclePlate ?? '',
        e.startTime ?? '',
        e.endTime ?? '',
        e.breakDuration ?? 0,
        travel,
        e.comment ?? '',
        arbeitText.get(e),
        // Gesamtzeit ist Arbeit und Wegzeit, einmal gezählt — ob die Wegzeit Arbeitszeit ist oder nicht.
        gesamtText.get(e),
        kennzeichen(nachtArbeitMin(e, lohn.nacht) > 0),
        kennzeichen(e.isEmergency),
        ...felder.map((d) => spaltenWert(d, zeitfelder?.werte.get(e.id)?.[d.id])),
        ...(mitPersonalnummer ? [user.personalnummer ?? ''] : []),
        ...(mitWegzeit ? [travel > 0 ? (gezaehlteWegzeit(e) > 0 ? 'ja' : 'nein') : ''] : []),
      ]),
    );
  }

  /*
    DIE SPALTE „KONTO“ (09.11.2026, mit Austritt seit E87): ausgeschieden mit
    Tag, damit die Lohnverrechnung die Endabrechnung zuordnen kann. Sie steht,
    sobald jemand im Monat ausgeschieden ist oder austritt.
    Soll und Saldo fehlen nur, wo kein Austrittsdatum hinterlegt ist; der
    Resturlaub beim Austritt (Ersatzleistung) bleibt der Lohnverrechnung.
  */
  const monatsEnde = `${year}-${String(month + 1).padStart(2, '0')}-31`;
  const monatsBeginn = `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const kontoText = (u: AppUser, deaktiviert?: boolean) => {
    if (u.austritt && u.austritt <= monatsEnde) return `Austritt ${fmtDate(u.austritt)}`;
    // Ausgetreten und im selben Monat wiedergekommen (Z-5): eine Zeile, beide Tage.
    const zuletzt = u.fruehereDienste?.slice(-1)[0];
    const wieder = u.eintritt ?? u.appStartDate;
    if (zuletzt && wieder && zuletzt.austritt >= monatsBeginn && wieder <= monatsEnde) {
      return `Austritt ${fmtDate(zuletzt.austritt)}, Wiedereintritt ${fmtDate(wieder)}`;
    }
    return deaktiviert ? 'deaktiviert' : '';
  };
  const mitDeaktivierten = rows.some((r) => kontoText(r.user, r.deaktiviert) !== '');
  const mitKrankNebenArbeit = rows.some((r) => r.stats.krankNebenArbeitDays > 0);
  const mitZeitkonto = rows.some((r) => !!r.zeitkonto);
  lines.push('', 'Mitarbeiter-Zusammenfassung');
  lines.push(
    row([
      // „Resturlaub“ hieß hier, was nach ALLEN Urlaubstagen des Jahres bleibt — auch
      // künftigen (Z5). An derselben Stelle steht jetzt der Stand am Monatsende.
      'Name', 'Ist(Std)', 'Soll(Std)', 'Saldo(Std)', 'Krank-Tage', 'Urlaub-Tage', 'Rest am Monatsende',
      'Nacht(Std)', 'Notdienst(Std)', 'davon beides(Std)',
      // Hinten angehängt, nicht zwischen die Tage: eine Lohnverrechnung,
      // die die Spalten nach ihrer Stelle liest, bekäme sonst verschobene
      // Zahlen.
      'Zeitausgleich(Std)',
      // Kollektivvertrag: am 24./31.12. nach 12 Uhr 100 % Zuschlag. Steht
      // immer da, auch mit null — sonst hiesse eine fehlende Spalte etwas
      // anderes als eine leere.
      '24./31.12. ab 12 Uhr(Std)',
      // Nur beim Überstundenmodell „Tagesgrenze“ — und hinten angehängt,
      // damit die Spalten davor bleiben, wo sie waren.
      ...(mitTagesgrenze(lohn) ? ['Überstunden 50 %(Std)', 'Überstunden 100 %(Std)'] : []),
      // Seit 30.09.2026 (Testbericht 4.1), ganz hinten — die Stellen davor bleiben.
      'Einstufung', 'Lehrjahr', 'Berufsschule-Tage', 'Berufsschule(Std)',
      // Seit 04.10.2026 (Plan 10.3), wieder ganz hinten. Der unbezahlte Urlaub
      // steht eigens: ihn zieht die Lohnverrechnung ab, das Zeitkonto nicht.
      'Sonderurlaub-Tage', 'Pflegefreistellung-Tage', 'Freigestellt stundenweise(Std)', 'Unbezahlt-Tage',
      // Seit 18.10.2026, nur beim Modell „Tagesgrenze“ und ganz hinten: die
      // Nachtstunden, die Überstunden sind — für sie gilt der Zuschlag statt
      // der Nachtarbeitszulage (KV Metallgewerbe, Abschnitt XIV Pkt 5).
      ...(mitTagesgrenze(lohn) ? ['davon Nacht als Überstunde(Std)'] : []),
      // Seit 19.10.2026, wieder ganz hinten: Mehrarbeit in Teilzeit (§ 19d
      // AZG) steht in keiner der Überstundenspalten — ob sie 25 % trägt oder
      // im Quartal ausgeglichen wird, entscheidet die Lohnverrechnung.
      ...(mitTagesgrenze(lohn) ? ['Mehrarbeit Teilzeit(Std)'] : []),
      // Seit 02.11.2026 (E35), ganz hinten: angerechnete Arztbesuche. Sie
      // stecken schon in „Freigestellt stundenweise“ — „davon“, nicht dazu.
      'davon Arztbesuch(Std)',
      // Seit 16.11.2026 (Z5), hinten angehängt: was nach dem Monat im selben Urlaubsjahr schon verplant ist.
      'davon verplant(Tage)',
      // Seit 09.11.2026, ganz hinten und nur, wenn jemand Ausgeschiedener im
      // Monat steht: eine Datei nur mit Aktiven bleibt Spalte für Spalte gleich.
      ...(mitDeaktivierten ? ['Konto'] : []),
      // Krank ab Mittag (Z-8), ganz hinten und nur, wenn es im Monat einen
      // solchen Tag gibt: er zählt als Krank-Tag, fortgezahlt wird aber nur
      // der Rest des Tages.
      ...(mitKrankNebenArbeit ? ['Krank neben Arbeit(Std)'] : []),
      /*
        Seit Paket 21 (Z-3, Z-13), hinten angehängt und immer da, auch mit
        null: der Stand am Monatsletzten mit allem davor — „Saldo(Std)“ vorne
        bleibt der des einen Monats.
      */
      ...(mitZeitkonto ? ['Ausbezahlt(Std)', 'Zeitkonto am Monatsende(Std)'] : []),
      ...(mitPersonalnummer ? ['Personalnummer'] : []),
    ]),
  );
  // Das Lehrjahr am letzten Tag des Monats: wechselt es mittendrin, gilt für die Abrechnung der neue Stand.
  const monatsletzter = `${year}-${String(month + 1).padStart(2, '0')}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, '0')}`;
  for (const { user, monthEntries, stats, vorlauf, deaktiviert, zeitkonto } of [...rows].sort((a, b) => a.user.name.localeCompare(b.user.name, 'de'))) {
    // „davon beides" ist keine Zierde: der Rohrbruch um zwei Uhr früh trägt
    // beide Kennzeichen. Wer Nacht und Notdienst addiert, zählt diese
    // Stunden doppelt — und sähe es der Datei nicht an.
    const z = zuschlagszeit(monthEntries, halbeTage, lohn.nacht);
    const ue = lohn.ueberstunden
      // Je Tag und Woche mit der Arbeitszeit, die damals galt (Z3a, in `ueberstundenNachTagesgrenze`).
      ? ueberstundenNachTagesgrenze(user, monthEntries, lohn.ueberstunden, halbeTage, vorlauf, lohn.nacht)
      : null;
    lines.push(
      row([
        user.name,
        hours(stats.istMin),
        deaktiviert && !user.austritt ? '' : hours(stats.sollMin),
        deaktiviert && !user.austritt ? '' : hours(stats.saldoMin),
        stats.krankDays,
        tage(stats.urlaubDays),
        deaktiviert ? '' : tage(stats.urlaubRest),
        hours(z.nachtMin),
        hours(z.notdienstMin),
        hours(z.beidesMin),
        hours(stats.zaMin),
        hours(z.dezemberMin),
        ...(mitTagesgrenze(lohn) && ue ? [hours(ue.fuenfzigMin), hours(ue.hundertMin)] : []),
        einstufungSpalte(user),
        lehrjahrSpalte(user, monatsletzter),
        stats.berufsschuleDays,
        hours(stats.berufsschuleMin),
        stats.sonderurlaubDays,
        stats.pflegeDays,
        hours(stats.freigestelltMin),
        stats.unbezahltDays,
        ...(mitTagesgrenze(lohn) && ue ? [hours(ue.nachtAlsUeberstundeMin ?? 0)] : []),
        ...(mitTagesgrenze(lohn) && ue ? [hours(ue.mehrarbeitTeilzeitMin ?? 0)] : []),
        hours(stats.arztbesuchMin),
        deaktiviert ? '' : tage(stats.urlaubVerplant),
        ...(mitDeaktivierten ? [kontoText(user, deaktiviert)] : []),
        ...(mitKrankNebenArbeit ? [hours(stats.krankNebenArbeitMin)] : []),
        ...(mitZeitkonto ? [
          zeitkonto ? hours(zeitkonto.ausbezahltMin) : '',
          // Wie Soll und Saldo: ohne Austrittstag ist der Stand eines deaktivierten Kontos keine Aussage.
          !zeitkonto || (deaktiviert && !user.austritt) ? '' : hundertstelText(Math.round(zeitkonto.saldoH * 100)),
        ] : []),
        ...(mitPersonalnummer ? [user.personalnummer ?? ''] : []),
      ]),
    );
  }

  /*
    PROJEKTAUSWERTUNG — ALLE PERSONEN, WIE IN DER ÜBERSICHT (Testbericht
    30.09.2026, M25). Hier standen nur die Stunden der Zeilen oben, also nur
    von Personen mit Zeitkonto: PR-187 hatte in der Datei 25,50 Std, in der
    Oberfläche 38:33, eine andere Baustelle fehlte ganz. Jetzt zählen alle
    Buchungen des Monats (`projektEintraege`), getrennt nach Facharbeiter-
    und Helferstunden — dieselbe Rechnung wie `groupProjectHours`.
  */
  const projekte = groupProjectHours(
    projektEintraege ?? all.map(({ e }) => e),
  );
  if (projekte.length > 0) {
    lines.push('', 'Projektauswertung (alle Personen)');
    /*
      JE EINSTUFUNG, WIE IN DER NACHKALKULATION (Runde 3, M6). Bis zum
      06.10. standen die Stunden eines Lehrlings unter „Facharbeiter (Std)“,
      wenn sie ins Budget zählten — 10,75 Std. des Lehrlings als Facharbeit.
      Jetzt eine Spalte je Einstufung aus dem Satz der Buchung (`satzklasse`,
      dieselbe Regel wie die Nachkalkulation; der Helfer-Haken geht vor).
      „Lehrling nicht im Budget“ bleibt hinten: sie ist eine Teilmenge der
      Lehrlingsstunden und sagt, was nicht gegen das Budget zählt.
    */
    lines.push(row([
      'Projektnummer', 'Facharbeiter(Std)', 'Obermonteur(Std)', 'Helfer(Std)', 'Lehrling(Std)',
      'Gesamt(Std)', 'Lehrling nicht im Budget(Std)',
    ]));
    for (const p of projekte) {
      // Die Nummer, wie sie gebucht wurde — der Gruppenschlüssel lässt den Vorsatz weg.
      const nummer = p.entries[0]?.projectNumber ?? p.projectNumber;
      const je = minutenJeEinstufung(p.entries);
      // Quer gerundet: die vier Einstufungen gehen auf „Gesamt“ auf (Z8).
      const vier = stundenSpalte([je.facharbeiter, je.obermonteur, je.helfer, je.lehrling]);
      lines.push(row([
        nummer,
        ...vier,
        hours(je.facharbeiter + je.obermonteur + je.helfer + je.lehrling),
        hours(p.lehrlingMin),
      ]));
    }
  }

  void year;
  void month;
  return lines.join('\n');
}

/**
 * Die Arbeitsminuten einer Baustelle je Einstufung — nach dem Satz der
 * Buchung, wie die Nachkalkulation (`rechneBaustelle`). Nur Anwesenheit mit
 * Arbeitszeit; die Lehrjahre stehen zusammen unter „Lehrling“.
 */
export function minutenJeEinstufung(eintraege: TimeEntry[]): Record<'facharbeiter' | 'obermonteur' | 'helfer' | 'lehrling', number> {
  const je = { facharbeiter: 0, obermonteur: 0, helfer: 0, lehrling: 0 };
  for (const e of eintraege) {
    if (e.status !== 'Anwesend') continue;
    const min = calcWorkMin(e);
    if (min <= 0) continue;
    const k = satzklasse(e);
    if (k === 'helfer') je.helfer += min;
    else if (k === 'obermonteur') je.obermonteur += min;
    else if (istLehrlingssatz(k)) je.lehrling += min;
    else je.facharbeiter += min;
  }
  return je;
}

export function monthCsvFilename(year: number, month: number): string {
  return `zeiterfassung_${String(month + 1).padStart(2, '0')}-${year}.csv`;
}

/* ------------------------------------------------------------------ */
/* 2) CSV für einen Mitarbeiter                                        */
/* ------------------------------------------------------------------ */

/** Monatsexport eines einzelnen Mitarbeiters (Legacy:3830-3865). */
export function buildUserCsv(
  user: AppUser,
  monthEntries: TimeEntry[],
  stats: MonthStats,
  year: number,
  month: number,
  halbeTage: boolean,
  lohn: Lohnregeln = {},
  /** Wie `UserWithEntries.vorlauf`: die Woche vor dem Monatsersten. */
  vorlauf: TimeEntry[] = [],
  /** Die freien Zeitfelder (M06b) — hinten angehängt. */
  zeitfelder?: ExportZeitfelder,
  /** Wie `UserWithEntries.deaktiviert`: Soll, Saldo und Resturlaub ohne Austrittsdatum keine Aussage. */
  deaktiviert = false,
): string {
  const lines: string[] = [];
  const felder = feldSpalten(zeitfelder, monthEntries);
  lines.push(row([`Zeiterfassung: ${nameMitNummer(user)}${deaktiviert ? (user.austritt ? ` (ausgetreten am ${fmtDate(user.austritt)})` : ' (Konto deaktiviert)') : ''}`]));
  lines.push(row([`Monat: ${MONTHS[month]} ${year}`]));
  lines.push(
    row([`Wochensoll: ${stats.weeklyTarget} h · Jahresurlaub: ${stats.yearlyVacation} Tage`]),
  );
  lines.push('');
  lines.push(
    row([
      'Datum', 'Status', 'Kunde/Baustelle', 'Projektnummer', 'Startzeit', 'Endzeit',
      'Pause(Min)', 'Wegzeit(Min)', 'Arbeitszeit(Std)', 'Nacht', 'Notdienst', 'Kommentar',
      ...felder.map(spaltenKopf),
    ]),
  );

  const sortiert = [...monthEntries].sort((a, b) => a.date.localeCompare(b.date));
  // Die Spalte geht auf das „Ist“ darunter auf (Z8).
  const arbeit = stundenSpalte(sortiert.map((e) => zeitkontoMin(e)));
  const wegMin = sortiert.reduce((s, e) => s + gezaehlteWegzeit(e), 0);
  for (const [i, e] of sortiert.entries()) {
    lines.push(
      row([
        fmtDate(e.date),
        e.status,
        e.customerName ?? '',
        e.projectNumber ?? '',
        e.startTime ?? '',
        e.endTime ?? '',
        e.breakDuration ?? 0,
        e.travelTime ?? 0,
        arbeit[i],
        kennzeichen(nachtArbeitMin(e, lohn.nacht) > 0),
        kennzeichen(e.isEmergency),
        e.comment ?? '',
        ...felder.map((d) => spaltenWert(d, zeitfelder?.werte.get(e.id)?.[d.id])),
      ]),
    );
  }

  lines.push('');
  lines.push(row(['Ist', `${hours(stats.istMin)} h`]));
  // Z-14: nur, wo die Wegzeit zur Arbeitszeit zählt — sonst bleibt die Datei Zeile für Zeile gleich.
  if (wegMin > 0) lines.push(row(['davon Wegzeit', `${hours(wegMin)} h`]));
  lines.push(row(['Soll', deaktiviert && !user.austritt ? '—' : `${hours(stats.sollMin)} h`]));
  lines.push(row(['Saldo', deaktiviert && !user.austritt ? '—' : `${hours(stats.saldoMin)} h`]));
  lines.push(row(['Krank', `${stats.krankDays} Tage`]));
  // Krank ab Mittag (Z-8): nur, wenn es einen solchen Tag gibt — sonst bleibt die Datei Zeile für Zeile gleich.
  if (stats.krankNebenArbeitDays > 0) {
    lines.push(row(['davon neben Arbeit', `${stats.krankNebenArbeitDays} Tage (${hours(stats.krankNebenArbeitMin)} h)`]));
  }
  lines.push(row(['Urlaub (Monat)', `${tage(stats.urlaubDays)} Tage`]));
  lines.push(row([`Urlaub ${year} gesamt`, `${tage(stats.yearlyUrlaubDays)} Tage`]));
  // Z5: der Stand am Monatsende und, eigens, was danach schon verplant ist.
  lines.push(row(['Rest am Monatsende', deaktiviert ? '—' : `${tage(stats.urlaubRest)} Tage`]));
  lines.push(row(['davon verplant', deaktiviert ? '—' : `${tage(stats.urlaubVerplant)} Tage`]));
  lines.push(row(['Zeitausgleich', `${hours(stats.zaMin)} h`]));
  if (stats.berufsschuleDays > 0) {
    lines.push(row(['Berufsschule', `${stats.berufsschuleDays} Tage (${hours(stats.berufsschuleMin)} h)`]));
  }
  if (stats.sonderurlaubDays > 0) lines.push(row(['Sonderurlaub', `${stats.sonderurlaubDays} Tage`]));
  if (stats.pflegeDays > 0) lines.push(row(['Pflegefreistellung', `${stats.pflegeDays} Tage`]));
  if (stats.freigestelltMin > 0) lines.push(row(['Stundenweise freigestellt', `${hours(stats.freigestelltMin)} h`]));
  if (stats.arztbesuchMin > 0) lines.push(row(['davon Arztbesuch', `${hours(stats.arztbesuchMin)} h`]));
  if (stats.unbezahltDays > 0) lines.push(row(['Unbezahlter Urlaub', `${stats.unbezahltDays} Tage`]));

  /*
    ZUSCHLÄGE STEHEN IMMER DA, auch mit null Stunden. Der Block ist die
    Auskunft „für diesen Monat sind keine Zuschlagsstunden angefallen" — und
    die unterscheidet sich von „diese Datei kennt das Thema nicht", was
    vorher der Fall war und niemandem auffiel.
  */
  const z = zuschlagszeit(monthEntries, halbeTage, lohn.nacht);
  lines.push('');
  lines.push(row(['Nachtstunden', `${hours(z.nachtMin)} h`]));
  lines.push(row(['Notdienststunden', `${hours(z.notdienstMin)} h`]));
  lines.push(row(['davon beides', `${hours(z.beidesMin)} h`]));
  lines.push(row(['24./31.12. ab 12 Uhr', `${hours(z.dezemberMin)} h`]));
  if (lohn.ueberstunden && mitTagesgrenze(lohn)) {
    // Je Tag und Woche mit der Arbeitszeit, die damals galt (Z3a).
    const ue = ueberstundenNachTagesgrenze(user, monthEntries, lohn.ueberstunden, halbeTage, vorlauf, lohn.nacht);
    lines.push(row(['Überstunden 50 %', `${hours(ue.fuenfzigMin)} h`]));
    lines.push(row(['Überstunden 100 %', `${hours(ue.hundertMin)} h`]));
    if (ue.nachtAlsUeberstundeMin !== undefined) {
      lines.push(row(['davon Nacht als Überstunde', `${hours(ue.nachtAlsUeberstundeMin)} h`]));
    }
    if (ue.mehrarbeitTeilzeitMin !== undefined) {
      lines.push(row(['Mehrarbeit Teilzeit', `${hours(ue.mehrarbeitTeilzeitMin)} h`]));
    }
  }

  return lines.join('\n');
}

export function userCsvFilename(user: AppUser, year: number, month: number): string {
  return `zeiterfassung_${dateiPerson(user)}_${String(month + 1).padStart(2, '0')}-${year}.csv`;
}

export function hoursPdfFilename(user: AppUser, from: string, to: string): string {
  return `Stunden_${dateiPerson(user)}_${from}_${to}.pdf`;
}

export function austrittsblattFilename(user: AppUser, austritt: string): string {
  return `Austrittsblatt_${dateiPerson(user)}_${austritt}.pdf`;
}

/* ------------------------------------------------------------------ */
/* 4) Projekt-CSV für einen Mitarbeiter und Zeitraum                   */
/* ------------------------------------------------------------------ */

/** Projektauswertung eines Mitarbeiters über einen Zeitraum (Legacy:8384-8429). */
export function buildUserProjectCsv(
  user: AppUser,
  entries: TimeEntry[],
  from: string,
  to: string,
): string {
  const relevant = entries.filter((e) => e.status === 'Anwesend' && e.projectNumber);

  const byProject = new Map<string, { customer: string; min: number; days: Set<string> }>();
  for (const e of relevant) {
    const key = e.projectNumber as string;
    const cur = byProject.get(key) ?? { customer: e.customerName ?? '', min: 0, days: new Set() };
    cur.min += calcWorkMin(e);
    cur.days.add(e.date);
    byProject.set(key, cur);
  }

  const lines: string[] = [];
  lines.push(row([`Projektauswertung: ${nameMitNummer(user)}`]));
  lines.push(row([`Zeitraum: ${fmtDate(from)} – ${fmtDate(to)}`]));
  lines.push('');
  lines.push(row(['Projektnummer', 'Kunde/Baustelle', 'Einsatztage', 'Gesamtstunden']));

  let totalMin = 0;
  const schluessel = [...byProject.keys()].sort();
  // Die Spalte geht auf „Gesamt“ darunter auf (Z8).
  const stunden = stundenSpalte(schluessel.map((k) => byProject.get(k)!.min));
  for (const [i, key] of schluessel.entries()) {
    const p = byProject.get(key) as { customer: string; min: number; days: Set<string> };
    totalMin += p.min;
    lines.push(row([key, p.customer, p.days.size, stunden[i]]));
  }

  lines.push('');
  // Einsatztage gesamt sind projektübergreifend distinkt: wer an einem Tag auf
  // zwei Baustellen war, zählt einmal. Die Spaltensumme oben ist deshalb höher.
  const uniqueDays = new Set(relevant.map((e) => e.date)).size;
  lines.push(row(['Gesamt', '', uniqueDays, hours(totalMin)]));

  return lines.join('\n');
}

export function userProjectCsvFilename(user: AppUser, from: string, to: string): string {
  return `Projekte_${dateiPerson(user)}_${from}_${to}.csv`;
}

/** Hilfsfunktion für den Zeitraum-Export: Einträge eines Nutzers im Bereich. */
export function entriesInRange(entries: TimeEntry[], uid: string, from: string, to: string) {
  return entries
    .filter((e) => e.userId === uid && e.date >= from && e.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export { calcMonthStats };
