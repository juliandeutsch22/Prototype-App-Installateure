/**
 * Wie Zeit, Größe und Art in den Nachrichten stehen — ohne Oberfläche, damit
 * es sich prüfen lässt.
 */
import type { KanalArt } from '@/lib/db/nachrichten';
import { datumAT, datumKurz, tagKurz, tagLang } from '@/lib/datum';
import { menge } from '@/lib/menge';

const WIEN = 'Europe/Vienna';

function tag(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: WIEN }).format(d);
}

/** Wie viele Kalendertage der Tag `t` in Wien zurückliegt — 0 heute, 1 gestern. */
function tageSeit(t: string, jetzt: Date): number {
  return (Date.parse(`${tag(jetzt)}T00:00:00Z`) - Date.parse(`${t}T00:00:00Z`)) / 86_400_000;
}

/**
 * „09:41“ heute, „gestern 18:02“, „Mo 07:15“ in dieser Woche, sonst
 * „05.11.2026 07:15“ — in Wiener Zeit, wie überall in der App.
 */
export function zeitText(iso: string, jetzt: Date = new Date()): string {
  const t = tagVon(iso);
  const tage = tageSeit(t, jetzt);
  const vorsatz = tage === 0 ? '' : tage === 1 ? 'gestern ' : tage > 1 && tage < 7 ? `${tagKurz(t).slice(0, 2)} ` : `${datumAT(t)} `;
  return `${vorsatz}${uhrText(iso)}`;
}

/**
 * KURZ IM POSTFACH (D1-I14, D1-T21, Durchsicht 23.11.2026): „13:42“ heute,
 * „gestern“, „Mo“ in dieser Woche, sonst „09.11.“. Mit „09.11.2026 13:42“
 * blieb dem Namen des Gesprächs am Handy weniger als die halbe Zeile.
 * Vorgelesen wird weiter alles (`zeitText`); im Gespräch steht der volle Tag.
 */
export function zeitKurz(iso: string, jetzt: Date = new Date()): string {
  const t = tagVon(iso);
  const tage = tageSeit(t, jetzt);
  if (tage === 0) return uhrText(iso);
  if (tage === 1) return 'gestern';
  return tage > 1 && tage < 7 ? tagKurz(t).slice(0, 2) : datumKurz(t, jetzt.getTime());
}

/** „09:41“ — die Uhrzeit an der Nachricht; den Tag nennt der Trenner darüber. */
export function uhrText(iso: string): string {
  return new Date(iso).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', timeZone: WIEN });
}

/** Der Kalendertag in Wiener Zeit — gleich heißt: derselbe Trenner. */
export function tagVon(iso: string): string {
  return tag(new Date(iso));
}

/** Der Trenner im Verlauf: „Heute“, „Gestern“, sonst „Mittwoch, 05.11.“ — mit Jahr, wenn es nicht das laufende ist. */
export function tagText(iso: string, jetzt: Date = new Date()): string {
  const t = tagVon(iso);
  const tage = tageSeit(t, jetzt);
  return tage === 0 ? 'Heute' : tage === 1 ? 'Gestern' : tagLang(t, jetzt.getTime());
}

/**
 * NUMMER UND NAME EINES BAUSTELLEN-GESPRÄCHS (D1-P13). Der Server schickt
 * „Nummer · Bezeichnung · Kunde“ als einen Text. In Zeile und Kopf ist der
 * Name der Titel; die Nummer steht klein darunter.
 */
export function titelTeile(k: { art: KanalArt; titel: string }): { nummer: string | null; name: string } {
  const punkt = k.art === 'baustelle' ? k.titel.indexOf(' · ') : -1;
  return punkt < 0 ? { nummer: null, name: k.titel } : { nummer: k.titel.slice(0, punkt), name: k.titel.slice(punkt + 3) };
}

/**
 * Nachrichten derselben Person dicht hintereinander (bis 5 Minuten) stehen
 * als eine Gruppe: der Kopf (Name, Uhrzeit) nur über der ersten, wenig
 * Abstand dazwischen. Nach längerer Stille beginnt eine neue Gruppe mit Kopf.
 */
export const GRUPPE_MS = 5 * 60_000;

/** „AH“ für Anna Huber, „B“ für Büro — das Kürzel im Posteingang. */
export function kuerzel(name: string): string {
  const teile = name.split(/\s+/).map((w) => w.replace(/^[^\p{L}]+/u, '')).filter((w) => /^\p{L}/u.test(w));
  if (teile.length === 0) return '·';
  const erst = teile[0][0];
  const letzt = teile.length > 1 ? teile[teile.length - 1][0] : '';
  return `${erst}${letzt}`.toLocaleUpperCase('de-AT');
}

/** „830 KB“, „2,4 MB“ */
export function groesseText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${menge(Math.round((bytes / (1024 * 1024)) * 10) / 10)} MB`;
}

export const ART_TEXT: Record<KanalArt, string> = {
  baustelle: 'Baustelle',
  direkt: 'Direkt',
  runde: 'Runde',
};

/** Ist das ein Bild, das der Browser zeigen kann? HEIC zeigt nur Safari — dort als Datei. */
export function istBild(inhaltsart: string): boolean {
  return /^image\/(jpeg|png|webp)$/.test(inhaltsart);
}

/** Welche Dateien eine Nachricht mitnehmen kann — dieselben wie der Speicher (25 MB je Datei). */
export const DATEI_TYPEN = [
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];
export const DATEI_HOECHSTENS = 25 * 1024 * 1024;

/** Warum eine Datei nicht mitgeht — oder `null`. */
export function dateiPruefen(f: { name: string; size: number; type: string }): string | null {
  if (!DATEI_TYPEN.includes(f.type)) return `„${f.name}“: Diese Art von Datei geht nicht mit — Bilder, PDF, Word und Excel schon.`;
  if (f.size > DATEI_HOECHSTENS) return `„${f.name}“ ist größer als 25 MB.`;
  if (f.size === 0) return `„${f.name}“ ist leer.`;
  return null;
}

/**
 * Wer in einer Nachricht erwähnt werden kann: „@Name“ am Wortanfang. Gibt die
 * Kennungen der Genannten zurück — nur von Personen, die zur Auswahl stehen.
 */
export function erwaehnteIn(text: string, personen: { uid: string; name: string }[]): string[] {
  const raus = new Set<string>();
  for (const p of personen) {
    const name = p.name.trim();
    if (!name) continue;
    const muster = new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s.,!?;:])`, 'iu');
    if (muster.test(text)) raus.add(p.uid);
  }
  return [...raus];
}

/** „nachrichten-anna-huber-2026-11-08.json“ — ein Name, der sagt, was drin ist. */
export function exportDateiname(person: string, wann: Date): string {
  const name = person.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'person';
  return `nachrichten-${name}-${wann.toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' })}.json`;
}

/**
 * Eine Maus und eine richtige Tastatur? Dann sendet „Eingabe“ wie in jedem
 * Messenger am Schreibtisch (E71). Am Telefon und Tablet mit Bildschirm-
 * tastatur bleibt „Eingabe“ ein Zeilenumbruch, gesendet wird mit dem Pfeil —
 * wie bei iMessage, sonst ginge jede halbe Nachricht mit dem Zeilenumbruch
 * hinaus.
 */
export function mitMausUndTastatur(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/**
 * Sendet diese Taste die Nachricht? Am Schreibtisch „Eingabe“, mit Umschalt
 * (oder Alt) eine neue Zeile; überall Strg/⌘ + Eingabe. Nie während einer
 * Zusammensetzung (Akzente, Wortvorschläge, asiatische Eingabe): dort
 * bestätigt „Eingabe“ das Zeichen, nicht die Nachricht.
 */
export function sendetMitTaste(
  ev: { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; nativeEvent?: { isComposing?: boolean }; keyCode?: number },
  amSchreibtisch: boolean,
): boolean {
  if (ev.key !== 'Enter') return false;
  if (ev.nativeEvent?.isComposing || ev.keyCode === 229) return false;
  if (ev.ctrlKey || ev.metaKey) return true;
  return amSchreibtisch && !ev.shiftKey && !ev.altKey;
}
