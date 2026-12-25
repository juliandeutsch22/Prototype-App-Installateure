/**
 * Zahlungseingänge — was auf eine Rechnung tatsächlich hereingekommen ist.
 *
 * DIE SCHREIBSEITE IST ABSICHTLICH SCHMAL: anlegen, ändern, löschen. Der
 * Zahlungsstand der Rechnung wird hier NICHT mitgeschrieben — das tut ein
 * Trigger in der Datenbank (`app.zahlstand_setzen`), und er ist die einzige
 * Stelle, die es darf. Zwei Wege zu derselben Zahl wären zwei Wahrheiten.
 */
import type { Zahlungseingang, Zahlungsweg } from '@/types';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { eigeneAenderung } from '../eigeneAenderung';
import { abfragen, aendern, derClient, type WithId } from './kern';
import { objektAlsZeile } from './felder';

const ZAHLUNGEN = 'zahlungseingaenge';
const ZAHLUNGSWEGE: readonly Zahlungsweg[] = ['Überweisung', 'Bar', 'Karte', 'Sonstiges'];

/**
 * Die Eingänge EINER Rechnung, ältester zuerst.
 *
 * Die Reihenfolge ist die des Kontoauszugs und nicht die der Erfassung: so
 * liest sich die Liste wie der Verlauf der Forderung — 400, dann 600.
 */
export function listZahlungen(companyId: string, invoiceId: string, max?: number) {
  return abfragen<Zahlungseingang>(ZAHLUNGEN, companyId, {
    wo: [{ art: 'gleich', feld: 'invoiceId', wert: invoiceId }],
    sortiere: { feld: 'datum' },
    grenze: max,
  });
}

/**
 * Die Eingänge eines ZEITRAUMS — für den Buchhaltungs-Export.
 *
 * Begrenzt durch den Zeitraum und nicht durch eine Zeilenzahl: ein Monat hat
 * so viele Zahlungen, wie er hat, und eine Liste, die davon die ersten
 * fünfzig zeigt, wäre im Journal ein Fehler und keine Kürzung.
 */
export function listZahlungenImZeitraum(
  companyId: string, von: string, bis: string, max?: number,
) {
  return abfragen<Zahlungseingang>(ZAHLUNGEN, companyId, {
    wo: [
      { art: 'ab', feld: 'datum', wert: von },
      { art: 'bis', feld: 'datum', wert: bis },
    ],
    sortiere: { feld: 'datum' },
    grenze: max,
  });
}

export type NeueZahlung = Omit<
  Zahlungseingang, 'id' | 'companyId' | 'createdAt' | 'updatedAt'
> & {
  /**
   * Die Kennungen DIESES Versuchs, vom Gerät — je Zeile eine, höchstens drei
   * (Rechnung, Skonto, Mahnkosten). Wer nach einem Fehler noch einmal bucht,
   * gibt dieselben mit; eine neue Zahlung bekommt neue.
   */
  versuch?: readonly string[];
};

/**
 * Die Zeilen EINES Eingangs buchen — einmal, auch beim zweiten Anlauf
 * (Dezember 2026, G1).
 *
 * WAS VORHER WAR: Bricht das Netz nach dem Buchen und vor der Antwort ab,
 * sieht das Büro „Keine Verbindung — bitte noch einmal“, und der zweite Klick
 * buchte dieselbe Zahlung ein zweites Mal. Erkannt wird das an der Kennung
 * vom Gerät und nicht an Betrag und Tag: zwei gleich hohe Zahlungen am selben
 * Tag gibt es wirklich.
 *
 * NACHGESEHEN WIRD NACH JEDEM FEHLER, nicht nur nach „duplicate key“: die
 * Auslöser der Tabelle prüfen vor dem Schlüssel und wiesen eine schon
 * gebuchte Rückzahlung mit „höchstens, was eingegangen ist“ ab. Die erste
 * Zeile trägt immer die erste Kennung — so stoßen zwei Anläufe auch dann
 * zusammen, wenn sie verschieden aufgeteilt sind.
 */
async function einbuchen(companyId: string, zeilen: NeueZahlung[]): Promise<string> {
  const neu = zeilen.map(({ versuch, ...daten }, i) => ({
    ...objektAlsZeile(ZAHLUNGEN, daten), company_id: companyId, id: versuch?.[i] ?? crypto.randomUUID(),
  }));
  const { error } = await derClient().from(ZAHLUNGEN).insert(neu);
  if (error) {
    const da = await schonGebucht(zeilen[0].versuch);
    if (da.length === 0) throw new Error(error.message);
    const gleich = da.length === zeilen.length && zeilen.every((z, i) => da.some((d) => d.id === neu[i].id
      && d.invoice_id === z.invoiceId && d.datum === z.datum && Number(d.betrag) === z.betrag
      && d.art === z.art && (d.hinweis ?? '') === (z.hinweis ?? '')));
    if (!gleich) {
      const summe = da.reduce((s, d) => s + (d.art === 'Skonto' ? 0 : Number(d.betrag)), 0);
      throw Object.assign(new Error(
        `Die vorige Eingabe ist doch angekommen: ${euro(summe)} vom ${datumAT(da[0].datum)} stehen unter „Bisher eingegangen“. Bitte prüfen, ob diese Zahlung noch dazugehört.`,
      ), { code: 'SL409' }); // Die Ansicht lädt daraufhin die Liste neu.
    }
  }
  eigeneAenderung(ZAHLUNGEN);
  return neu[0].id;
}

/** Was unter den Kennungen dieses Versuchs schon steht. Lässt es sich nicht nachsehen, zählt der erste Fehler. */
async function schonGebucht(versuch: readonly string[] | undefined) {
  if (!versuch) return [];
  const { data } = await derClient().from(ZAHLUNGEN)
    .select('id, invoice_id, datum, betrag, art, hinweis').in('id', versuch);
  return (data ?? []) as {
    id: string; invoice_id: string; datum: string; betrag: number; art: string; hinweis: string | null;
  }[];
}

export function createZahlung(companyId: string, z: NeueZahlung): Promise<string> {
  return einbuchen(companyId, [z]);
}

/**
 * Eine Zahlung und den Skonto, der den Rest ausgleicht — in EINEM Aufruf.
 *
 * Ein Insert mit zwei Zeilen ist eine Transaktion: weist die Datenbank den
 * Skonto ab (`app.skonto_passt`), ist auch die Zahlung nicht gebucht. Zwei
 * Aufrufe hinterliessen sonst eine Zahlung ohne Ausgleich, und die Rechnung
 * stünde mit zwei Prozent Rest im Mahnlauf.
 */
export function createZahlungMitSkonto(
  companyId: string, z: NeueZahlung, skonto: number,
): Promise<void> {
  return createZahlungAufgeteilt(companyId, z, { skonto });
}

/**
 * Ein Eingang, aufgeteilt auf die Rechnung, den Skonto und die Mahnkosten
 * (Mahnspesen und Verzugszinsen der letzten Mahnung, seit 09.11.2026) — in
 * EINEM Insert, also einer Transaktion.
 *
 * `z.betrag` ist der Teil auf die Rechnung; ist er null, entsteht dafür keine
 * Zeile (der Kunde zahlt nur noch die Mahnkosten). Weist die Datenbank einen
 * Teil ab (`app.skonto_passt`, `app.mahnkosten_passt`), ist keiner gebucht —
 * sonst stünde ein halber Eingang da, und aus dem Rest würde ein Guthaben.
 */
export async function createZahlungAufgeteilt(
  companyId: string, z: NeueZahlung, teile: { skonto?: number; mahnkosten?: number },
): Promise<void> {
  /*
    DER MAHNKOSTEN-ANTEIL BEHÄLT DEN GELDWEG des Eingangs (Durchsicht G-4):
    seine Art wird „Mahnkosten“, und ohne `geldweg` buchte der
    Zahlungsstapel bar mitbezahlte Spesen und Zinsen auf die Bank.
  */
  const geldweg = ZAHLUNGSWEGE.find((w) => w === z.art) ?? null;
  const zeilen: NeueZahlung[] = [
    ...(z.betrag !== 0 ? [z] : []),
    ...(teile.skonto ? [{ ...z, betrag: teile.skonto, art: 'Skonto' as const, hinweis: undefined }] : []),
    ...(teile.mahnkosten ? [{ ...z, betrag: teile.mahnkosten, art: 'Mahnkosten' as const, geldweg }] : []),
  ];
  if (zeilen.length === 0) throw new Error('Ein Betrag von null ist kein Zahlungseingang.');
  await einbuchen(companyId, zeilen);
}

/**
 * Ein Guthaben mit einer anderen Rechnung desselben Kunden verrechnen
 * (Durchsicht 15.11.2026, V7) — beide Hälften in EINEM Zug
 * (`public.guthaben_umbuchen`). Die Datenbank prüft Kunde, Guthaben und
 * Rest; im Zahlungsstapel steht danach eine Umbuchung, keine zwei
 * Bankbewegungen.
 *
 * `versuch` ist die Kennung dieses Versuchs vom Gerät (Dezember 2026, V1):
 * nach einer verlorenen Antwort bucht dieselbe Kennung nicht noch einmal um.
 */
export async function guthabenUmbuchen(
  vonRechnung: string, aufRechnung: string, betrag: number, versuch?: string,
): Promise<string> {
  const { data, error } = await derClient().rpc('guthaben_umbuchen', {
    p_von: vonRechnung, p_auf: aufRechnung, p_betrag: betrag, ...(versuch ? { p_versuch: versuch } : {}),
  });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return String(data);
}

export function updateZahlung(id: string, daten: Partial<NeueZahlung>): Promise<void> {
  return aendern(ZAHLUNGEN, id, daten);
}

/**
 * Einen Eingang löschen.
 *
 * ANDERS ALS BEI DER RECHNUNG IST DAS RICHTIG. Die Rechnung ist der Beleg
 * (§ 132 BAO, sieben Jahre); ihre Korrektur heisst Storno. Ein
 * Zahlungseingang ist die Notiz des Betriebs über einen Kontoauszug — wer
 * sich beim Betrag vertippt, muss das geradebiegen können, ohne eine
 * erfundene Gegenbuchung in die Bücher zu schreiben.
 *
 * LIEGT SIE SCHON BEI DER KANZLEI (G-9), verlangt die Datenbank einen Grund
 * und hält die Löschung als Nachtrag für den nächsten Export fest.
 */
export async function deleteZahlung(id: string, grund?: string): Promise<void> {
  const { error } = await derClient().rpc('zahlung_loeschen', { p_zahlung: id, p_grund: grund?.trim() || null });
  if (error) throw new Error(error.message);
}

export type { WithId };
