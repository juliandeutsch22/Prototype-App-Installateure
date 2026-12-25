/**
 * Die Uhrzeit eines Einsatzes als Text (Testbericht 30.09.2026, M34):
 * „07:30–12:00“, „ab 07:30“, „bis 12:00“ — oder `null`, dann gilt der
 * ganze Tag und es steht nichts da.
 */
export function einsatzZeit(a: { zeitVon?: string | null; zeitBis?: string | null }): string | null {
  const von = a.zeitVon?.slice(0, 5) || '';
  const bis = a.zeitBis?.slice(0, 5) || '';
  if (von && bis) return `${von}–${bis}`;
  if (von) return `ab ${von}`;
  if (bis) return `bis ${bis}`;
  return null;
}

/** Eine eingeteilte Person mit ihrer Uhrzeit; `null` heißt ganztags. */
export interface PersonZeit {
  name: string;
  zeit: string | null;
}

/**
 * DIE UHRZEIT JE PERSON (P-11, Durchsicht 23.11.2026). Bisher stand an der
 * Baustelle die Zeit des Ersten — kam der eine vormittags und die andere den
 * ganzen Tag, las man für beide „07:00–12:00“. Gilt für alle dasselbe, steht
 * weiter EINE Zeit da: dann ist das Ergebnis `null`. Sonst gehört zu jedem
 * Namen seine eigene.
 */
export function zeitJePerson(leute: PersonZeit[]): PersonZeit[] | null {
  return leute.some((l) => l.zeit !== leute[0].zeit) ? leute : null;
}

/** „Mo 16.11.“ — für den Knopf „Auf … kopieren“. */
export function wochentagKurz(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return `${new Intl.DateTimeFormat('de-AT', { weekday: 'short' }).format(d).replace('.', '')} ${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
}
