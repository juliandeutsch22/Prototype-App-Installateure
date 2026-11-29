import type { Lagerbewegung, Lagerort } from '@/types';
import { csvZelle } from '@/lib/csvZelle';
import { datumAusMs } from '@/lib/datum';
import { ortNameVon } from './lagerorte';

/** Wie eine Bewegung im Protokoll heißt — im Verlauf und in der CSV-Datei dieselben Wörter. */
export const BEWEGUNGSART: Record<Lagerbewegung['art'], string> = {
  anfangsbestand: 'Anfangsbestand',
  eingang: 'Wareneingang',
  entnahme: 'Entnahme',
  retoure: 'Retoure',
  // Keine Rückgabe von der Baustelle, sondern ein zurückgenommener Haken (G15).
  einladen_zurueck: 'Einladen zurückgenommen',
  inventur: 'Inventur',
  zugang: 'Zugang',
  abgang: 'Abgang',
  umlagerung: 'Umlagerung',
};

/** Das Protokoll als CSV (M-12): je Bewegung eine Zeile, Excel im deutschen Sprachraum. */
export function bewegungenCsv(
  zeilen: readonly Lagerbewegung[], einheit: string, orte: readonly Lagerort[],
): string {
  const kopf = ['Datum', 'Uhrzeit', 'Art', 'Menge', 'Einheit', 'Bestand danach',
    ...(orte.length > 0 ? ['Ort', 'Von/nach'] : []), 'Erfasst von', 'Lieferant', 'Lieferschein', 'Bezug', 'Grund'];
  const zahl = (n: number) => String(n).replace('.', ',');
  const zeit = (ms?: number) => (ms == null ? '' : new Date(ms).toLocaleTimeString('de-AT', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' }));
  return [kopf, ...zeilen.map((b) => [
    datumAusMs(b.createdAt), zeit(b.createdAt), BEWEGUNGSART[b.art], zahl(b.menge), einheit, zahl(b.bestandNachher),
    ...(orte.length > 0 ? [ortNameVon(orte, b.lagerortId), b.gegenortId ? ortNameVon(orte, b.gegenortId) : ''] : []),
    b.erfasstVonName ?? '', b.lieferant ?? '', b.lieferschein ?? '', b.bezug ?? '', b.grund ?? '',
  ])].map((z) => z.map(csvZelle).join(';')).join('\r\n');
}
