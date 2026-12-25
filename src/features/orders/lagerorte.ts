import type { Fahrzeug, Lagerort } from '@/types';
import type { BestueckungsZeile } from '@/lib/db/lagerorte';
import { mengeMitKomma } from '@/lib/einheit';

/**
 * Lagerorte in der Oberfläche (M04a, E10) — ohne Datenbank, damit sich die
 * Regeln für Anzeige, Reihenfolge und Wahl ohne Ansicht prüfen lassen.
 *
 * DAS HAUPTLAGER IST IN JEDER WAHL DER LEERE WERT (`''`). Die Datenbank
 * versteht „leer“ und die Kennung des Hauptlagers gleich; die Ansicht sendet
 * beim Hauptlager gar keinen Ort — so läuft jeder Weg ohne Ort genau so wie
 * vor den Lagerorten, auch in der Ansicht.
 */
export const HAUPTLAGER = '';

/** Wie das Hauptlager heißt, wenn der Betrieb (noch) keine eigene Bezeichnung hat. */
export const HAUPTLAGER_NAME = 'Hauptlager';

/** Wie ein Ort in Listen und Meldungen heißt. */
export function ortName(o: Pick<Lagerort, 'art' | 'bezeichnung'> | null | undefined): string {
  if (!o) return HAUPTLAGER_NAME;
  return o.art === 'fahrzeug' ? `Fahrzeug ${o.bezeichnung}` : o.bezeichnung;
}

/** Der Name zu einer Wahl (`''` = Hauptlager). */
export function ortNameVon(orte: readonly Lagerort[], wahl: string | null | undefined): string {
  if (!wahl) return ortName(orte.find((o) => o.art === 'haupt'));
  const o = orte.find((x) => x.id === wahl);
  return o ? ortName(o) : 'unbekannter Ort';
}

const RANG: Record<Lagerort['art'], number> = { haupt: 0, lager: 1, fahrzeug: 2 };

/** Hauptlager zuerst, dann die weiteren Lager, dann die Fahrzeuge — je nach Name. */
export function ortReihenfolge<T extends Lagerort>(orte: readonly T[]): T[] {
  return [...orte].sort(
    (a, b) => RANG[a.art] - RANG[b.art] || a.bezeichnung.localeCompare(b.bezeichnung, 'de'),
  );
}

/** Die weiteren Orte, die sich wählen lassen: aktiv, ohne das Hauptlager. */
export function weitereOrte<T extends Lagerort>(orte: readonly T[], art?: 'lager' | 'fahrzeug'): T[] {
  return ortReihenfolge(orte.filter((o) => o.aktiv && o.art !== 'haupt' && (!art || o.art === art)));
}

/** Fährt diese Person das Fahrzeug — als Standardfahrer oder weiterer Fahrer (M-7)? Dieselbe Frage wie `app.faehrt`. */
const faehrt = (f: Fahrzeug, uid: string): boolean => f.standardfahrerUid === uid || !!f.weitereFahrer?.includes(uid);

/** Die Fahrzeuglager der Fahrzeuge, die diese Person fährt — zuerst die, deren Standardfahrer sie ist. */
export function eigeneFahrzeugOrte<T extends Lagerort>(
  orte: readonly T[],
  fahrzeuge: readonly Fahrzeug[],
  uid: string,
): T[] {
  const meine = new Map(fahrzeuge.filter((f) => f.aktiv && faehrt(f, uid)).map((f) => [f.id, f.standardfahrerUid === uid ? 0 : 1]));
  return weitereOrte(orte, 'fahrzeug')
    .filter((o) => !!o.fahrzeugId && meine.has(o.fahrzeugId))
    // Die Vorbelegung nimmt das erste: beim Standardfahrer bleibt es sein eigenes.
    .sort((a, b) => meine.get(a.fahrzeugId!)! - meine.get(b.fahrzeugId!)!);
}

/**
 * Aus welchen Fahrzeugen beim Abhaken gebucht werden darf — dieselbe Regel
 * wie in `laden_umschalten`: ein Fahrzeug, das ein Eingeteilter oder man
 * selbst fährt, oder ein Poolfahrzeug ohne Standardfahrer; die Leitung aus
 * jedem. Vorgeschlagen wird das eigene Standardfahrzeug, sonst eines, das man
 * mitfährt (M-7), sonst das Hauptlager.
 */
export function abhakOrte(
  orte: readonly Lagerort[],
  fahrzeuge: readonly Fahrzeug[],
  uid: string,
  eingeteilt: readonly string[],
  fuehrung: boolean,
): { orte: Lagerort[]; vorschlag: string } {
  const nachId = new Map(fahrzeuge.map((f) => [f.id, f]));
  const erlaubt = weitereOrte(orte, 'fahrzeug').filter((o) => {
    if (fuehrung) return true;
    const f = o.fahrzeugId ? nachId.get(o.fahrzeugId) : undefined;
    return !!f && (!f.standardfahrerUid || faehrt(f, uid) || eingeteilt.some((person) => faehrt(f, person)));
  });
  const eigenes = eigeneFahrzeugOrte(erlaubt, fahrzeuge, uid)[0];
  return { orte: erlaubt, vorschlag: eigenes?.id ?? HAUPTLAGER };
}

/** Ein Fahrzeug, wie es in Listen steht: Kennzeichen, dahinter die Bezeichnung. */
export function fahrzeugText(f: Pick<Fahrzeug, 'kennzeichen' | 'bezeichnung'>): string {
  return f.bezeichnung ? `${f.kennzeichen} · ${f.bezeichnung}` : f.kennzeichen;
}

/** Was einem Fahrzeug auf seine Sollbestückung fehlt — ohne Rechenreste hinter dem Komma. */
export function fehltImFahrzeug(z: Pick<BestueckungsZeile, 'soll' | 'ist'>): number {
  return Math.max(0, Math.round((z.soll - z.ist) * 1000) / 1000);
}

/**
 * Was vorgeschlagen wird: das Fehlende, höchstens das Freie im Hauptlager.
 * Bei ganzen Einheiten abgerundet — ein halbes Stück lagert niemand um.
 */
export function auffuellVorschlag(z: BestueckungsZeile): number {
  const n = Math.min(fehltImFahrzeug(z), z.frei);
  return mengeMitKomma(z.einheit) ? n : Math.floor(n);
}
