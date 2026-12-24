/**
 * WELCHER EINSATZ JETZT GILT (V11): der erste, der noch nicht zu Ende ist —
 * der laufende oder der nächste. Ohne Ende gilt er bis zum Abend. Sind alle
 * vorbei, der letzte: sein Schein ist der, der noch zu schreiben ist.
 */
export function aktuellerEinsatz(liste: { bis?: string | null }[], jetzt: string): number {
  const i = liste.findIndex((e) => !e.bis || e.bis > jetzt);
  return i < 0 ? Math.max(0, liste.length - 1) : i;
}

/** Die Uhrzeit wie an den Einsätzen: „07:05“. */
export function uhrzeit(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
