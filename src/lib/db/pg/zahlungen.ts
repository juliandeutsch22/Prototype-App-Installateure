/**
 * Zahlungseingänge — was auf eine Rechnung tatsächlich hereingekommen ist.
 *
 * DIE SCHREIBSEITE IST ABSICHTLICH SCHMAL: anlegen, ändern, löschen. Der
 * Zahlungsstand der Rechnung wird hier NICHT mitgeschrieben — das tut ein
 * Trigger in der Datenbank (`app.zahlstand_setzen`), und er ist die einzige
 * Stelle, die es darf. Zwei Wege zu derselben Zahl wären zwei Wahrheiten.
 */
import type { Zahlungseingang, Zahlungsweg } from '@/types';
import { abfragen, anlegen, aendern, loeschen, derClient, type WithId } from './kern';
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
>;

export function createZahlung(companyId: string, z: NeueZahlung): Promise<string> {
  return anlegen(ZAHLUNGEN, companyId, z);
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
  const { error } = await derClient().from(ZAHLUNGEN)
    .insert(zeilen.map((d) => ({ ...objektAlsZeile(ZAHLUNGEN, d), company_id: companyId })));
  if (error) throw new Error(error.message);
}

/**
 * Ein Guthaben mit einer anderen Rechnung desselben Kunden verrechnen
 * (Durchsicht 15.11.2026, V7) — beide Hälften in EINEM Zug
 * (`public.guthaben_umbuchen`). Die Datenbank prüft Kunde, Guthaben und
 * Rest; im Zahlungsstapel steht danach eine Umbuchung, keine zwei
 * Bankbewegungen.
 */
export async function guthabenUmbuchen(vonRechnung: string, aufRechnung: string, betrag: number): Promise<string> {
  const { data, error } = await derClient().rpc('guthaben_umbuchen', {
    p_von: vonRechnung, p_auf: aufRechnung, p_betrag: betrag,
  });
  if (error) throw new Error(error.message);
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
 */
export function deleteZahlung(id: string): Promise<void> {
  return loeschen(ZAHLUNGEN, id);
}

export type { WithId };
