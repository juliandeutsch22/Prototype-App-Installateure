/**
 * Kontoauszug abgleichen (F13) — auf Postgres.
 *
 * Gelesen und zugeordnet wird im Browser; hierher kommt nur, was bestätigt
 * ist. Verbucht wird in EINEM Aufruf (`kontoauszug_verbuchen`), je Bewegung
 * ganz oder gar nicht, mit der Wiederholungssperre der Datenbank.
 */
import type { RechnungsKopf } from '@/types';
import { abfragen, derClient, type WithId } from './kern';
import { mitStandHeute } from './invoices';

/** Eine bestätigte Bewegung, wie sie an die Datenbank geht. */
export interface ZuVerbuchen {
  kennung: string;
  buchungstag: string;
  betrag: number;
  hinweis?: string;
  /** `aus`: eine Abbuchung — die Teile sind Rückzahlungen eines Guthabens. Ohne Angabe ein Eingang. */
  richtung?: 'ein' | 'aus';
  /** Bei `aus`: die Bank hat eine Zahlung zurückgeholt — dann gilt, was eingegangen ist, nicht das Guthaben. */
  rueckbuchung?: true;
  teile: { rechnung: string; betrag: number; skonto: number; mahnkosten: number; rueckzahlung?: number }[];
}

export interface VerbuchtErgebnis {
  kennung: string;
  ergebnis: 'gebucht' | 'schon_verbucht' | 'abgewiesen';
  grund?: string;
}

/** Wie viele Bewegungen die Datenbank je Aufruf annimmt. */
export const JE_AUFRUF = 500;

export async function kontoauszugVerbuchen(posten: ZuVerbuchen[]): Promise<VerbuchtErgebnis[]> {
  const ergebnisse: VerbuchtErgebnis[] = [];
  // In Blöcken: jeder Block ist für sich eine Transaktion; ein Auszug mit 1.200 Eingängen geht in drei.
  for (let i = 0; i < posten.length; i += JE_AUFRUF) {
    const { data, error } = await derClient().rpc('kontoauszug_verbuchen', { p_posten: posten.slice(i, i + JE_AUFRUF) });
    if (error) throw new Error(error.message);
    for (const z of (data as { kennung: string; ergebnis: VerbuchtErgebnis['ergebnis']; grund?: string }[] | null) ?? []) {
      ergebnisse.push({ kennung: z.kennung, ergebnis: z.ergebnis, ...(z.grund ? { grund: z.grund } : {}) });
    }
  }
  return ergebnisse;
}

/** Eine schon verbuchte Bewegung; `rest` ist, was davon keiner Rechnung zugeordnet wurde (Dezember 2026, G6). */
export interface SchonVerbucht { am: number; von?: string; rest?: number }

/** Welche dieser Kennungen schon verbucht sind — ein lesender Aufruf (`LESENDE_FUNKTIONEN`). */
export async function kontoauszugSchonVerbucht(kennungen: string[]): Promise<Map<string, SchonVerbucht>> {
  const raus = new Map<string, SchonVerbucht>();
  for (let i = 0; i < kennungen.length; i += JE_AUFRUF) {
    const { data, error } = await derClient().rpc('kontoauszug_schon_verbucht', { p_kennungen: kennungen.slice(i, i + JE_AUFRUF) });
    if (error) throw new Error(error.message);
    for (const z of (data as { kennung: string; verbucht_am: string; verbucht_von_name: string | null; rest?: number }[] | null) ?? []) {
      raus.set(z.kennung, {
        am: Date.parse(z.verbucht_am),
        ...(z.verbucht_von_name ? { von: z.verbucht_von_name } : {}),
        ...(Number(z.rest) > 0 ? { rest: Number(z.rest) } : {}),
      });
    }
  }
  return raus;
}

/** Eine Zahlung über die Bank, die eine Rückbuchung aufheben kann; `gruppe` und `summe`: was die Bank als eine Bewegung sah. */
export interface FruehereZahlungZeile {
  rechnungId: string; nummer: string; datum: string; art: string; betrag: number; gruppe: string; summe: number;
}

/** Höchstens so lange nach der Zahlung holt eine Bank sie zurück: 13 Monate bei einer nicht autorisierten Lastschrift. */
const RUECKBUCHUNG_MONATE = 13;

/**
 * Zahlungen, zu denen eine Rückbuchung gehören kann (E-B15) — über die Beträge,
 * bis 13 Monate vor der Datei, und über Rechnungsnummern ohne Frist. Ein
 * lesender Aufruf (`LESENDE_FUNKTIONEN`).
 */
export async function kontoauszugFruehere(betraege: number[], nummern: string[], von: string): Promise<FruehereZahlungZeile[]> {
  if (betraege.length === 0 && nummern.length === 0) return [];
  const ab = new Date(`${von}T00:00:00Z`);
  ab.setUTCMonth(ab.getUTCMonth() - RUECKBUCHUNG_MONATE);
  const { data, error } = await derClient().rpc('kontoauszug_fruehere', {
    p_betraege: [...new Set(betraege)], p_nummern: [...new Set(nummern)], p_ab: ab.toISOString().slice(0, 10),
  });
  if (error) throw new Error(error.message);
  return ((data as (Omit<FruehereZahlungZeile, 'rechnungId'> & { rechnung: string })[] | null) ?? [])
    .map(({ rechnung, ...z }) => ({ ...z, rechnungId: rechnung, betrag: Number(z.betrag), summe: Number(z.summe) }));
}

/**
 * Rechnungen nach Nummer — die Köpfe, ohne Positionen. Für Nummern im
 * Verwendungszweck, die unter den offenen Rechnungen nicht stehen (schon
 * bezahlt, storniert): der Abgleich soll sagen, was mit ihnen ist, statt die
 * Zahlung als „nicht zuordenbar“ stehen zu lassen.
 */
export async function rechnungsKoepfeNachNummer(companyId: string, nummern: string[]): Promise<WithId<RechnungsKopf>[]> {
  if (nummern.length === 0) return [];
  return (await abfragen<RechnungsKopf>('invoices', companyId, {
    wo: [{ art: 'in', feld: 'invoiceNumber', werte: [...new Set(nummern)] }],
  })).map(mitStandHeute);
}

/**
 * Rechnungen mit Guthaben des Kunden — die Köpfe. Für Abbuchungen im
 * Kontoauszug: eine Rückzahlung gehört zu einer überzahlten oder stornierten,
 * aber bezahlten Rechnung (`zahlstand().guthaben`).
 */
export async function rechnungsKoepfeMitGuthaben(companyId: string): Promise<WithId<RechnungsKopf>[]> {
  return (await abfragen<RechnungsKopf>('invoices', companyId, {
    oder: 'payment_status.eq.Überzahlt,and(payment_status.eq.Storniert,bezahlt_betrag.gt.0)',
  })).map(mitStandHeute);
}
