/**
 * WELCHER EINSATZ JETZT GILT (V11): der erste, der noch nicht zu Ende ist —
 * der laufende oder der nächste. Ohne Ende („ab 07:00“) gilt er, bis der
 * nächste beginnt, sonst bis zum Abend. Sind alle vorbei, der letzte: sein
 * Schein ist der, der noch zu schreiben ist.
 */
export function aktuellerEinsatz(liste: { von?: string | null; bis?: string | null }[], jetzt: string): number {
  const i = liste.findIndex((e, n) => {
    const ende = e.bis || (e.von && liste.slice(n + 1).find((d) => d.von && d.von > e.von!)?.von);
    return !ende || ende > jetzt;
  });
  return i < 0 ? Math.max(0, liste.length - 1) : i;
}

/**
 * Die Reihenfolge am Tag: nach Beginn, ohne Uhrzeit zuletzt. Nicht nach dem
 * Text der Uhrzeit — „ab 07:00“ stünde sonst hinter „16:00–18:00“.
 */
export function nachBeginn(a: { von?: string | null; bis?: string | null }, b: { von?: string | null; bis?: string | null }): number {
  const schluessel = (e: typeof a) => (e.von || e.bis ? `${e.von || '00:00'} ${e.bis || '24:00'}` : '99');
  return schluessel(a).localeCompare(schluessel(b));
}

/** Die Uhrzeit wie an den Einsätzen: „07:05“. */
export function uhrzeit(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
