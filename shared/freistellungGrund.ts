/**
 * SONDERURLAUB, DER GRUNDSTOCK: Arten, Namen, der Arztbesuch und das Rechnen
 * mit Tagen. Eine eigene Datei, weil Zeiterfassung und Startseite schon beim
 * Start nur das brauchen; Anlässe, Warnungen und Kontingent (`freistellung.ts`)
 * holt erst, wer mit Anträgen arbeitet. `freistellung.ts` reicht alles hier
 * weiter; wer nur das braucht, liest es von hier.
 */

export type FreistellungArt = 'dienstverhinderung' | 'pflegefreistellung' | 'unbezahlt';
export type FreistellungStatus = 'Beantragt' | 'Bestätigt' | 'Abgelehnt' | 'Storniert';

/** Wie die Arten in der Oberfläche heißen. „Sonderurlaub" ist das Wort, das jeder kennt. */
export const ART_NAME: Record<FreistellungArt, string> = {
  dienstverhinderung: 'Sonderurlaub',
  pflegefreistellung: 'Pflegefreistellung',
  unbezahlt: 'Unbezahlter Urlaub',
};

/** Der Tagesstatus in der Zeiterfassung je Art. */
export const TAGESSTATUS: Record<FreistellungArt, 'Dienstverhinderung' | 'Pflegefreistellung' | 'Unbezahlt'> = {
  dienstverhinderung: 'Dienstverhinderung',
  pflegefreistellung: 'Pflegefreistellung',
  unbezahlt: 'Unbezahlt',
};

/**
 * DER ARZTBESUCH (E35): ein Anlass der Dienstverhinderung — § 1154b Abs 5
 * ABGB, § 8 Abs 3 AngG —, aber kein Sonderurlaub im Sinn der Anlassliste:
 * keine Tage, nur mit Uhrzeit, angerechnet höchstens der Rest zur Sollzeit.
 * Er steht deshalb nicht in `ANLAESSE` (sonst böte ihn das Sonderurlaubs-
 * formular an, und die Einstellung der Tage je Anlass führte ihn).
 */
export const ARZTBESUCH = 'arztbesuch';

/**
 * Der Vermerk am Tag im Zeitkonto. Die Datenbank schreibt ihn beim
 * Bestätigen; ändern lässt sich ein Tag mit Antrag nur über den Antrag
 * (`freistellung_nur_ueber_antrag`) — so ist der Vermerk verlässlich.
 */
export const ARZTBESUCH_VERMERK = 'Arztbesuch';

export function istArztbesuch(f: { art?: string | null; anlass?: string | null }): boolean {
  return f.art === 'dienstverhinderung' && f.anlass === ARZTBESUCH;
}

/** Ist dieser Tag im Zeitkonto ein angerechneter Arztbesuch? */
export function istArztbesuchTag(e: { status?: string | null; comment?: string | null }): boolean {
  return e.status === 'Dienstverhinderung' && e.comment === ARZTBESUCH_VERMERK;
}

/** Ein ISO-Datum plus `n` Tage. */
export function plusTage(iso: string, n: number): string {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n));
  return d.toISOString().slice(0, 10);
}
