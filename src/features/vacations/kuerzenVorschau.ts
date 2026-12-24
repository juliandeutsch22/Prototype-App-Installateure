import type { Vacation } from '@/types';
import { kuerzen } from '@/lib/db/vacations';
import { tageGewicht, urlaubsTage } from '@/lib/time';
import { zeitraumText } from './abwesenheitText';

/**
 * KÜRZEN EINES GENEHMIGTEN URLAUBS (Z1) — die Vorschau in der Maske.
 *
 * Entschieden wird in der Datenbank (`urlaub_kuerzen`); hier steht nur, was
 * die Maske vorher sagen kann: welche Zeiträume bleiben, und was keine
 * Kürzung wäre. Ein gestrichener Tag mitten im Urlaub teilt den Antrag —
 * die Vorschau zeigt dann beide Teile. Teile ohne Arbeitstag (nur ein
 * Wochenende) lässt die Datenbank fallen; mit der Arbeitszeit der Person
 * sagt die Vorschau das voraus (`kuerzenVorschau`, Paket 21) — mit derselben
 * Funktion, mit der die Maske „Urlaub beantragen“ die Tage zählt.
 */

/** Ein Kalendertag weiter, als 'YYYY-MM-DD' — ohne Zeitzone. */
function naechster(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Die zusammenhängenden Zeiträume, die nach dem Kürzen bleiben. */
export function kuerzenTeile(von: string, bis: string, streichen: readonly string[]): { von: string; bis: string }[] {
  const weg = new Set(streichen);
  const teile: { von: string; bis: string }[] = [];
  let laufend: { von: string; bis: string } | null = null;
  for (let t = von; t <= bis; t = naechster(t)) {
    if (weg.has(t)) {
      laufend = null;
      continue;
    }
    if (laufend) laufend.bis = t;
    else {
      laufend = { von: t, bis: t };
      teile.push(laufend);
    }
  }
  return teile;
}

/** „02.08.2027 – 04.08.2027 und 06.08.2027 – 11.08.2027“. */
export function teileText(teile: readonly { von: string; bis: string }[]): string {
  return teile.map((t) => zeitraumText(t.von, t.bis)).join(' und ');
}

/** Warum das (noch) keine Kürzung ist — oder `null`. Dieselben Fälle weist die Datenbank ab. */
export function kuerzenFehler(
  antrag: Pick<Vacation, 'von' | 'bis'>,
  von: string,
  bis: string,
  streichen: readonly string[],
): string | null {
  if (!von || !bis || von > bis) return 'Bitte einen gültigen Zeitraum wählen (Beginn vor Ende).';
  if (von < antrag.von || bis > antrag.bis) {
    return `Gekürzt wird innerhalb des genehmigten Zeitraums (${zeitraumText(antrag.von, antrag.bis)}).`;
  }
  if (streichen.some((t) => t < von || t > bis)) return 'Der gestrichene Tag liegt nicht im Zeitraum.';
  const teile = kuerzenTeile(von, bis, streichen);
  if (teile.length === 0) return 'Es bliebe kein Tag — dann bitte ganz zurücknehmen.';
  if (teile.length === 1 && teile[0].von === antrag.von && teile[0].bis === antrag.bis) {
    return 'Der Zeitraum ist unverändert.';
  }
  return null;
}

/** „1 Arbeitstag“, „4,5 Arbeitstage“. */
const arbeitstage = (n: number) => `${n.toLocaleString('de-AT')} ${n === 1 ? 'Arbeitstag' : 'Arbeitstage'}`;

/**
 * Was nach dem Kürzen bleibt, in einem Satz — oder warum es nicht geht.
 *
 * `person: null` heißt: ihre Arbeitszeit ist nicht bekannt (noch nicht
 * geladen, oder ein Monteur entscheidet und liest sie nicht). Dann stehen
 * nur die Zeiträume da; eine Zahl aus Mo–Fr wäre bei Teilzeit falsch.
 */
export function kuerzenVorschau(
  antrag: Pick<Vacation, 'von' | 'bis' | 'art'>,
  stand: KuerzenStand,
  person: Parameters<typeof urlaubsTage>[0] | null,
  halbeTage: boolean,
): { fehler: string | null; text: string } {
  const streichen = stand.streichen ? [stand.streichen] : [];
  const fehler = kuerzenFehler(antrag, stand.von, stand.bis, streichen);
  if (fehler) return { fehler, text: '' };
  const teile = kuerzenTeile(stand.von, stand.bis, streichen);
  const geteilt = (n: number) => (n > 1 ? ' — der Antrag wird in zwei Teile geteilt.' : '.');
  if (!person) return { fehler: null, text: `Bleibt: ${teileText(teile)}${geteilt(teile.length)}` };
  // Zeitausgleich zählt ganze Tage, Urlaub am 24. und 31.12. halbe — wie `urlaub_kuerzen`.
  const mitTagen = teile
    .map((t) => ({ ...t, tage: tageGewicht(urlaubsTage(person, t.von, t.bis), halbeTage && antrag.art !== 'Zeitausgleich') }))
    .filter((t) => t.tage > 0);
  if (mitTagen.length === 0) return { fehler: 'Es bliebe kein Arbeitstag — dann bitte ganz zurücknehmen.', text: '' };
  return {
    fehler: null,
    text: `Bleibt: ${mitTagen.map((t) => `${zeitraumText(t.von, t.bis)} (${arbeitstage(t.tage)})`).join(' und ')}${geteilt(mitTagen.length)}`,
  };
}

/** Was die Maske zum Kürzen hält — kontrolliert, damit auch der Dialog am Tag sie einbetten kann. */
export interface KuerzenStand {
  von: string;
  bis: string;
  /** Ein Tag, der gestrichen wird — leer heißt keiner. */
  streichen: string;
}

export function kuerzenAnfang(antrag: Pick<Vacation, 'von' | 'bis'>, tag?: string): KuerzenStand {
  // Vom Tag aus geöffnet, ist das Naheliegende: genau diesen Tag streichen.
  return { von: antrag.von, bis: antrag.bis, streichen: tag && tag >= antrag.von && tag <= antrag.bis ? tag : '' };
}

/** Kürzen senden; die Meldung sagt, was im Zeitkonto geschah. */
export async function kuerzenSenden(
  antrag: Pick<Vacation, 'von' | 'bis'> & { id: string },
  stand: KuerzenStand,
  grund: string,
  name: string,
): Promise<string> {
  const streichen = stand.streichen ? [stand.streichen] : [];
  const fehler = kuerzenFehler(antrag, stand.von, stand.bis, streichen);
  // Geworfen, damit der Dialog offen bleibt und es selbst sagt.
  if (fehler) throw new Error(fehler);
  if (grund.trim().length < 3) throw new Error('Bitte einen Grund angeben — mindestens drei Zeichen.');
  const r = await kuerzen({ vacationId: antrag.id, von: stand.von, bis: stand.bis, streichen, grund: grund.trim(), name });
  return `Gekürzt — ${r.entfernt} ${r.entfernt === 1 ? 'Tag' : 'Tage'} aus dem Zeitkonto entfernt${r.teile > 1 ? `, in ${r.teile} Anträge geteilt` : ''}`;
}

