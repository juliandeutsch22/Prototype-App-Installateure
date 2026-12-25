/**
 * Die Arbeitszeit EINES Zeiteintrags in Minuten.
 *
 * Diese Datei ist die gemeinsame Quelle für die App UND für die Cloud
 * Functions. Sie hat bewusst keine Importe: keine Firebase-Typen, keine
 * React-Umgebung, nichts aus `src/`. Nur so lässt sie sich auf beiden Seiten
 * unverändert verwenden.
 *
 * WARUM DER AUFWAND. Die Monatsbilanzen werden serverseitig gerechnet, die
 * Anzeige im Zeitkonto clientseitig. Zwei Implementierungen derselben Formel
 * wären der gefährlichste Teil dieser Übung: Sie ergeben dieselbe Zahl,
 * solange beide gleich gepflegt werden — und irgendwann eben nicht mehr.
 * Bemerkt würde es an einem Stundensaldo, der auf den Lohnzettel geht.
 *
 * Der Weg in die Functions: `firebase deploy` lädt ausschließlich das
 * Verzeichnis `functions/` hoch, eine Datei daneben wäre zur Laufzeit nicht
 * vorhanden. Deshalb kopiert ein Prebuild-Schritt diese Datei nach
 * `functions/src/generated/`. Die Kopie ist nicht eingecheckt und wird bei
 * JEDEM Build neu geschrieben — sie kann also nicht auseinanderlaufen.
 * Dasselbe Muster nutzt `scripts/voice-entry.mjs` bereits.
 */

/** Nur die Felder, die für die Rechnung zählen — bewusst schmal gehalten. */
export interface Zeitangaben {
  status:
    | 'Anwesend' | 'Krank' | 'Urlaub' | 'Zeitausgleich' | 'Berufsschule'
    | 'Dienstverhinderung' | 'Pflegefreistellung' | 'Unbezahlt';
  startTime?: string;
  endTime?: string;
  breakDuration?: number;
  /** Alternative Erfassung als Dezimalstunden (Spracherfassung). */
  hours?: number;
  /**
   * Der Tag des Beginns (JJJJ-MM-TT). Mit ihm zählt die Nacht der
   * Zeitumstellung richtig — ohne ihn rechnet die Formel wie bisher.
   */
  date?: string;
  /** Die Wegzeit außerhalb von Von–Bis, in Minuten. */
  travelTime?: number;
  /** Zählt sie bei dieser Buchung zur Arbeitszeit? Gesetzt von der Datenbank (Z-14). */
  wegzeitZaehlt?: boolean;
}

/** Der Tag des letzten Sonntags eines Monats (Monat 0-basiert). */
function letzterSonntag(jahr: number, monat: number): number {
  const letzter = new Date(Date.UTC(jahr, monat + 1, 0));
  return letzter.getUTCDate() - letzter.getUTCDay();
}

/**
 * Der Abstand der Wiener Ortszeit zu UTC in Minuten: 60 im Winter, 120 im
 * Sommer (EU-Regel: letzter Sonntag im März 02:00 → 03:00, letzter Sonntag im
 * Oktober 03:00 → 02:00).
 *
 * DIE STUNDE DAZWISCHEN zählt als Winterzeit — die Stunde, die es im März
 * nicht gibt, wie die, die es im Oktober zweimal gibt. So rechnet auch
 * Postgres (`… at time zone 'Europe/Vienna'`), und nur so kommen App und
 * Datenbank auf dieselbe Minute (`tests/unit/arbeitszeitUmstellung.test.ts`).
 */
export function wienVersatzMin(datum: string, zeit: string): number {
  const [j, m, t] = datum.split('-').map(Number);
  const hm = zeit.slice(0, 5);
  if (m < 3 || m > 10) return 60;
  if (m > 3 && m < 10) return 120;
  const sonntag = letzterSonntag(j, m - 1);
  if (m === 3) return t > sonntag || (t === sonntag && hm >= '03:00') ? 120 : 60;
  return t < sonntag || (t === sonntag && hm < '02:00') ? 120 : 60;
}

/** Der Tag nach `datum`, als JJJJ-MM-TT. */
function folgetag(datum: string): string {
  const [j, m, t] = datum.split('-').map(Number);
  return new Date(Date.UTC(j, m - 1, t + 1)).toISOString().slice(0, 10);
}

/**
 * ERFÜLLT DIESER EINTRAG DAS TAGESSOLL GANZ? Krank, Urlaub, Berufsschule und
 * seit dem 04.10.2026 der ganztägige Sonderurlaub, die ganztägige
 * Pflegefreistellung und der unbezahlte Urlaub (Plan 10.3). Der unbezahlte
 * zählt im Zeitkonto neutral — die Lohnverrechnung zieht ihn ab, nicht das
 * Soll. Stundenweise zählt nur die Zeit (`freigestelltMin`).
 */
export function istGanztagsGutschrift(e: Pick<Zeitangaben, 'status' | 'startTime' | 'endTime'>): boolean {
  if (e.status === 'Krank' || e.status === 'Urlaub' || e.status === 'Berufsschule' || e.status === 'Unbezahlt') {
    return true;
  }
  return (e.status === 'Dienstverhinderung' || e.status === 'Pflegefreistellung') && !(e.startTime && e.endTime);
}

/**
 * Die Minuten eines STUNDENWEISEN Sonderurlaubs oder einer stundenweisen
 * Pflegefreistellung — erfüllte Sollzeit, aber keine Arbeitszeit. Sonst 0.
 */
export function freigestelltMin(e: Pick<Zeitangaben, 'status' | 'startTime' | 'endTime'>): number {
  if (e.status !== 'Dienstverhinderung' && e.status !== 'Pflegefreistellung') return 0;
  if (!e.startTime || !e.endTime) return 0;
  const [vh, vm] = e.startTime.split(':').map(Number);
  const [bh, bm] = e.endTime.split(':').map(Number);
  const spanne = bh * 60 + bm - (vh * 60 + vm);
  return spanne > 0 ? spanne : 0;
}

export function calcWorkMin(entry: Zeitangaben): number {
  if (entry.status !== 'Anwesend') return 0;
  if (entry.startTime && entry.endTime) {
    const start = new Date(`1970-01-01T${entry.startTime}`);
    const end = new Date(`1970-01-01T${entry.endTime}`);
    let span = (end.getTime() - start.getTime()) / 60000;
    // Endzeit vor Startzeit heißt: der Einsatz ging über Mitternacht
    // (Bereitschaft, Notdienst). Vorher ergab 22:00–06:00 glatt 0 Stunden —
    // die Nacht war schlicht nicht bezahlt.
    const ueberMitternacht = span < 0;
    if (ueberMitternacht) span += 24 * 60;
    /*
      DIE NACHT DER ZEITUMSTELLUNG (offene Punkte B6). Die Uhrzeiten sagen
      22:00–06:00, gearbeitet wurden im März sieben Stunden und im Oktober
      neun. Mit dem Tag lässt sich das rechnen: die Differenz der Uhrzeiten
      minus das, um das die Uhr dazwischen gesprungen ist.
    */
    if (entry.date && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)) {
      const endeTag = ueberMitternacht ? folgetag(entry.date) : entry.date;
      span -= wienVersatzMin(endeTag, entry.endTime) - wienVersatzMin(entry.date, entry.startTime);
    }
    const brk = Number(entry.breakDuration ?? 0) || 0;
    return Math.max(0, span - brk);
  }
  if (typeof entry.hours === 'number' && !Number.isNaN(entry.hours)) {
    return Math.max(0, Math.round(entry.hours * 60));
  }
  return 0;
}

/**
 * WAS EIN BERUFSSCHULTAG DEM IST GUTSCHREIBT, in Minuten (Testbericht
 * Runde 6, M1). `sollMin` ist das Soll dieses Tages (am 24./31.12. schon
 * halbiert), `unterrichtMin` die beim Eintragen angegebene Unterrichtszeit,
 * `arbeitMin` die an diesem Tag im Betrieb gearbeitete Zeit.
 *
 * WARUM NICHT EINFACH DAS TAGESSOLL PLUS DIE ARBEIT. Der Unterricht zählt
 * als Arbeitszeit (§ 11 Abs 5 KJBG), der Schultag erfüllt das Tagessoll.
 * Kommt der Lehrling nach sechs Stunden Unterricht noch eineinhalb Stunden
 * in den Betrieb, hat er 7:30 Std. gearbeitet — mit Tagessoll plus Arbeit
 * stünden 9:30 im Zeitkonto, also 1:30 Überstunden für Zeit, die das
 * Tagessoll schon abdeckt. Deshalb: die Arbeit füllt zuerst auf, was der
 * Unterricht vom Tagessoll offen ließ; erst was darüber geht, zählt dazu.
 * Das Ist des Tages ist damit `max(Tagessoll, Unterricht + Arbeit)`.
 *
 * WAS GLEICH BLEIBT. Ein Schultag ohne Arbeit schreibt das Tagessoll gut,
 * wie bisher. Ohne angegebene Unterrichtszeit zählt der Unterricht mit dem
 * Tagessoll — wie in der Prüfung der Arbeitszeitgrenzen —, die Arbeit kommt
 * dann ganz dazu. Mehr als das Tagessoll schreibt der Schultag selbst nie
 * gut; der Weg zwischen Schule und Betrieb zählt nicht ins Zeitkonto.
 */
export function schultagGutschriftMin(
  sollMin: number,
  unterrichtMin: number | null | undefined,
  arbeitMin: number,
): number {
  if (!(unterrichtMin != null && unterrichtMin > 0) || !(arbeitMin > 0)) return sollMin;
  return Math.max(Math.min(unterrichtMin, sollMin), sollMin - arbeitMin);
}

/**
 * KRANK AB MITTAG (Z-8): „Krank“ aus einer Krankmeldung kann an deren erstem
 * Tag neben gearbeiteter Zeit stehen. Nur mit Meldung: eine ältere Zeile ohne
 * sie zählt weiter mit dem ganzen Tagessoll, damit alte Salden stehen bleiben.
 * Dass es nur der erste Tag ist, hält die Datenbank (`app.ganzer_tag_allein`).
 */
export function krankAusMeldung(e: { status: Zeitangaben['status']; krankmeldungId?: string | null }): boolean {
  return e.status === 'Krank' && !!e.krankmeldungId;
}

/**
 * Was ein ganztägiger Eintrag gutschreibt, in Minuten: das Soll des Tages —
 * neben Arbeit weniger. Eine Stelle für Saldo, Monat und Tagesansicht;
 * dieselbe Rechnung steht in `app.zeitkonto_rechnung`.
 */
export function tagesgutschriftMin(
  sollMin: number,
  e: { status: Zeitangaben['status']; unterrichtMin?: number | null; krankmeldungId?: string | null },
  arbeitMin: number,
): number {
  if (e.status === 'Berufsschule') return schultagGutschriftMin(sollMin, e.unterrichtMin, arbeitMin);
  return krankAusMeldung(e) ? Math.max(0, sollMin - arbeitMin) : sollMin;
}

/**
 * Die Wegzeit, die zur Arbeitszeit zählt — null, solange der Betrieb sie nicht
 * zählt (Vorgabe) oder die Buchung aus der Zeit davor stammt.
 */
export function gezaehlteWegzeit(e: Zeitangaben): number {
  return e.status === 'Anwesend' && e.wegzeitZaehlt ? Number(e.travelTime ?? 0) || 0 : 0;
}

/**
 * Was eine Buchung im ZEITKONTO zählt: Arbeit aus Von–Bis und, wo der Betrieb
 * es so festgelegt hat, die Wegzeit (Z-14, K-5).
 *
 * NEBEN `calcWorkMin`, nicht darin: Baustellenstunden, Handwerksschein,
 * Rechnung und Nachkalkulation bleiben bei der Zeit vor Ort (E63), und
 * Nacht- und Zuschlagsstunden hängen an der Uhrzeit, die der Weg nicht hat.
 */
export function zeitkontoMin(e: Zeitangaben): number {
  return calcWorkMin(e) + gezaehlteWegzeit(e);
}

/** Die gearbeiteten Minuten je Tag (nur „Anwesend“) — für `tagesgutschriftMin`. */
export function arbeitJeTag(eintraege: ReadonlyArray<Zeitangaben & { date?: string }>): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of eintraege) {
    if (e.status !== 'Anwesend' || !e.date) continue;
    m.set(e.date, (m.get(e.date) ?? 0) + zeitkontoMin(e));
  }
  return m;
}
