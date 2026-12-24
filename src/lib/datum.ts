/**
 * Ein Datum, wie es in Österreich geschrieben wird: 24.09.2026.
 *
 * DREI FORMATE STANDEN NEBENEINANDER (Prüflauf 24.09.2026, D1): „2026-09-24"
 * in Zeiterfassung, Rechnungen, Angeboten und Scheinen, „24.09.2026" im
 * Urlaub, „24.9.2027" in Wartungen und Akten — Letzteres, weil
 * `toLocaleDateString('de-AT')` ohne Angaben Tag und Monat nicht auffüllt.
 * Angezeigt wird jetzt überall dieses eine; gespeichert und in Eingabefeldern
 * bleibt es beim ISO-Datum, das die Datenbank und `<input type="date">`
 * verlangen.
 *
 * AUS DEM TEXT GELESEN, NICHT ÜBER `Date`: ein Kalendertag hat keine Uhrzeit
 * und keine Zeitzone, und `new Date('2026-09-24')` ist Mitternacht in UTC —
 * westlich davon schon der 23.
 */
export function datumAT(iso?: string | null): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  // Was kein ISO-Datum ist, wird nicht erraten, sondern so gezeigt, wie es ist.
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

/** Ein Zeitpunkt (Millisekunden) als Kalendertag in der Zeit des Geräts. */
export function datumAusMs(ms?: number | null): string {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/*
  EIN KALENDERTAG IN ZWEI LÄNGEN (Durchsicht 23.11.2026, D1-B6). Auf einem
  Telefon standen „Mo, 23.11.“, „Di., 24.11.2026“, „Di, 24.11.“ und „Montag
  23.11.“ für dieselbe Sache. Jetzt nach Rolle: in Zeilen und Listen kurz
  („Mo 23.11.“), in Titeln lang („Montag, 23.11.“). Der Wochentag trägt keinen
  Punkt. Das Jahr steht nur da, wenn es nicht das laufende ist — im Dezember
  also am Einsatz im Jänner, im Jänner an der Buchung vom Dezember. Vorgelesen
  wird der ganze Tag mit Jahr (`tagVorlesen`).

  Belege, Exporte und Eingabefelder bleiben beim vollen Datum (`datumAT`).
*/
const TAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
// Das laufende Jahr ist das in Wien, gleich wo das Gerät steht — zu Silvester fehlte es sonst an der falschen Seite.
// Einmal gebaut: in einer Liste läuft das je Zeile.
const JAHR_WIEN = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna', year: 'numeric' });

/** Baut die Form aus Wochentag und Datum (mit Jahr, wenn es nicht das laufende ist); was kein ISO-Datum ist, bleibt stehen. */
function form(iso: string | null | undefined, jetzt: number, f: (tag: string, datum: string) => string): string {
  const voll = datumAT(iso);
  if (voll === (iso ?? '')) return voll;
  // Mitternacht in UTC und dort gelesen, damit kein Gerät den Tag verschiebt (siehe `datumAT`).
  return f(TAGE[new Date(iso!.slice(0, 10)).getUTCDay()], voll.endsWith(JAHR_WIEN.format(jetzt)) ? voll.slice(0, 6) : voll);
}

/** „23.11.“ — kurz, ohne Wochentag; „23.11.2025“, wenn es nicht das laufende Jahr ist. */
export function datumKurz(iso?: string | null, jetzt = Date.now()): string {
  return form(iso, jetzt, (_, datum) => datum);
}

/** „Mo 23.11.“ — der Tag in einer Zeile oder Liste. */
export function tagKurz(iso?: string | null, jetzt = Date.now()): string {
  return form(iso, jetzt, (tag, datum) => `${tag.slice(0, 2)} ${datum}`);
}

/** „Montag, 23.11.“ — der Tag in einem Titel. */
export function tagLang(iso?: string | null, jetzt = Date.now()): string {
  return form(iso, jetzt, (tag, datum) => `${tag}, ${datum}`);
}

/** „Montag, 23.11.2026“ — für Vorlesenamen und Hinweise, immer mit Jahr. */
export function tagVorlesen(iso?: string | null): string {
  return form(iso, 0, (tag) => `${tag}, ${datumAT(iso)}`);
}

/** „Donnerstag, 24. Dezember“ — der gezeigte Tag über einem Seitentitel (V11), ohne Jahr: es ist die Gegenwart oder steht daneben. */
export function tagOrtszeile(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** „1. April“ aus „04-01“ — ein Tag, der jedes Jahr gilt. */
export function tagImJahr(monatTag: string): string {
  const [monat, tag] = monatTag.split('-').map(Number);
  return new Date(2000, monat - 1, tag).toLocaleDateString('de-AT', { day: 'numeric', month: 'long' });
}
