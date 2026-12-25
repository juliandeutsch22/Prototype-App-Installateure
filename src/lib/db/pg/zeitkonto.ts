/**
 * Das Zeitkonto aus der Datenbank (Durchsicht 15.11.2026, Z3, L1, L2).
 *
 * DER SALDO KOMMT ALS EINE ZAHL JE PERSON. Bis hierher holte jede Ansicht
 * Bilanzen und Buchungen und rechnete im Browser; wer ein Tagessoll je
 * Wochentag hatte, lud dafür jede Buchung seit dem Eintritt (L1), und die
 * Mitarbeiterübersicht je Eintrittsmonat den ganzen Betrieb (L2).
 * `zeitkonto_salden` rechnet dieselbe Zahl wie `calcOverallSaldo` — mit der
 * Arbeitszeit, die an jedem Tag galt (`arbeitszeit_verlauf`). Die Prüfung
 * `tests/supabase/zeitkontoSaldo.test.ts` vergleicht beide.
 *
 * Gelesen wird, was `time_entries_lesen` erlaubt: das eigene Konto, und das
 * Büro alle.
 */
import type { ZeitkontoBuchung } from '@/types';
import type { SaldoResult } from '@/lib/time';
import { abfragen, derClient } from './kern';

type SaldoZeile = { user_id: string; saldo_h: number | string; tage_ohne_buchung: number; hat_konfig: boolean };

function alsSaldo(z: SaldoZeile): SaldoResult {
  return { saldoH: Number(z.saldo_h), daysWithoutEntry: Number(z.tage_ohne_buchung), hasConfig: z.hat_konfig };
}

/** Der Saldo aller Konten, die der Aufrufer lesen darf — eine Anfrage, eine Zeile je Person. */
export async function zeitkontoSalden(): Promise<Map<string, SaldoResult>> {
  const { data, error } = await derClient().rpc('zeitkonto_salden', {});
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as SaldoZeile[]).map((z) => [z.user_id, alsSaldo(z)]));
}

/** Der Saldo einer Person. Ohne Zeile (kein Zugriff, keine Person): keine Aussage. */
export async function zeitkontoSaldo(uid: string): Promise<SaldoResult> {
  const { data, error } = await derClient().rpc('zeitkonto_salden', { p_user: uid });
  if (error) throw new Error(error.message);
  const zeile = ((data ?? []) as SaldoZeile[])[0];
  return zeile ? alsSaldo(zeile) : { saldoH: 0, hasConfig: false, daysWithoutEntry: 0 };
}

/** Das Zeitkonto früherer Dienstverhältnisse an ihrem letzten Tag (Z-5). */
export async function zeitkontoFrueher(uid?: string): Promise<Array<{ userId: string; austritt: string; saldoH: number }>> {
  const { data, error } = await derClient().rpc('zeitkonto_frueher', { p_user: uid ?? null });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ user_id: string; austritt: string; saldo_h: number | string }>)
    .map((z) => ({ userId: z.user_id, austritt: z.austritt, saldoH: Number(z.saldo_h) }));
}

/** Austritt oder Startwerte eines früheren Dienstverhältnisses berichtigen (Geschäftsführung, Administration). */
export async function fruehererDienstBerichtigen(daten: {
  userId: string; austritt: string; neuerAustritt: string; startSaldo: number | null; startUrlaub: number | null;
}): Promise<void> {
  const { error } = await derClient().rpc('frueheres_dienstverhaeltnis_berichtigen', {
    p_user: daten.userId, p_austritt: daten.austritt, p_neuer_austritt: daten.neuerAustritt,
    p_start_saldo: daten.startSaldo, p_start_urlaub: daten.startUrlaub,
  });
  if (error) throw new Error(error.message);
}

/**
 * Die geltenden Auszahlungen und Berichtigungen (Z-3), jüngste zuerst — einer
 * Person oder, ohne `uid`, aller, die der Aufrufer lesen darf.
 */
export function listZeitkontoBuchungen(
  companyId: string, nur: { uid?: string; von?: string; bis?: string } = {},
): Promise<ZeitkontoBuchung[]> {
  return abfragen<ZeitkontoBuchung>('zeitkonto_buchungen', companyId, {
    wo: [
      { art: 'leer', feld: 'entferntAm' },
      ...(nur.uid ? [{ art: 'gleich' as const, feld: 'userId', wert: nur.uid }] : []),
      ...(nur.von ? [{ art: 'ab' as const, feld: 'tag', wert: nur.von }] : []),
      ...(nur.bis ? [{ art: 'bis' as const, feld: 'tag', wert: nur.bis }] : []),
    ],
    sortiere: { feld: 'tag', absteigend: true },
    grenze: 1000,
  });
}

/** `id` vergibt der Aufrufer: ein zweiter Versuch nach einem Abbruch bucht nicht noch einmal. */
export async function zeitkontoBuchungEintragen(
  b: Pick<ZeitkontoBuchung, 'id' | 'userId' | 'tag' | 'minuten' | 'art'> & { vermerk?: string },
): Promise<void> {
  const { error } = await derClient().rpc('zeitkonto_buchung_eintragen', {
    p_id: b.id, p_user: b.userId, p_tag: b.tag, p_minuten: b.minuten, p_art: b.art, p_vermerk: b.vermerk ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function zeitkontoBuchungEntfernen(id: string, grund: string): Promise<void> {
  const { error } = await derClient().rpc('zeitkonto_buchung_entfernen', { p_id: id, p_grund: grund });
  if (error) throw new Error(error.message);
}

/** Der Stand am Monatsletzten und was im Monat ausbezahlt wurde, je Person (Z-13). `monat` als 'YYYY-MM'. */
export async function zeitkontoMonatsende(monat: string): Promise<Map<string, { saldoH: number; ausbezahltMin: number }>> {
  const { data, error } = await derClient().rpc('zeitkonto_monatsende', { p_monat: `${monat}-01` });
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as Array<{ user_id: string; saldo_h: number | string; ausbezahlt_min: number }>)
    .map((z) => [z.user_id, { saldoH: Number(z.saldo_h), ausbezahltMin: Number(z.ausbezahlt_min) }]));
}

/** Eine Monatsbilanz mit dem Soll des Monats — Minuten, `monat` als 'YYYY-MM'. */
export interface ZeitkontoMonat {
  userId: string;
  monat: string;
  sollMin: number;
  istMin: number;
  gutschriftMin: number;
  saldoMin: number;
  pflichttage: number;
  ohneBuchung: number;
}

/** Die Monatsbilanzen von `von` bis `bis` (je ein Tag im ersten und letzten Monat). */
export async function zeitkontoMonate(von: string, bis: string, uid?: string): Promise<ZeitkontoMonat[]> {
  const { data, error } = await derClient().rpc('zeitkonto_monate', { p_von: von, p_bis: bis, p_user: uid ?? null });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, number | string>>).map((z) => ({
    userId: String(z.user_id),
    monat: String(z.monat),
    sollMin: Number(z.soll_min),
    istMin: Number(z.ist_min),
    gutschriftMin: Number(z.gutschrift_min),
    saldoMin: Number(z.saldo_min),
    pflichttage: Number(z.pflichttage),
    ohneBuchung: Number(z.ohne_buchung),
  }));
}

/**
 * Arbeitszeit ab einem Tag eintragen (Geschäftsführung, Administration).
 * Mit eigenem Tagessoll sind die Wochenstunden seine Summe — das setzt die
 * Datenbank.
 */
export async function arbeitszeitAendern(daten: {
  userId: string;
  ab: string;
  wochenstunden: number;
  arbeitstage: number[];
  tagessoll: Record<string, number> | null;
}): Promise<void> {
  const { error } = await derClient().rpc('arbeitszeit_aendern', {
    p_user: daten.userId,
    p_ab: daten.ab,
    p_wochenstunden: daten.wochenstunden,
    p_arbeitstage: daten.arbeitstage,
    p_tagessoll: daten.tagessoll,
  });
  if (error) throw new Error(error.message);
}

export async function arbeitszeitAenderungEntfernen(userId: string, ab: string): Promise<void> {
  const { error } = await derClient().rpc('arbeitszeit_aenderung_entfernen', { p_user: userId, p_ab: ab });
  if (error) throw new Error(error.message);
}

/** Den Urlaubsanspruch ab einem Urlaubsjahr eintragen. */
export async function urlaubsanspruchAendern(userId: string, jahr: number, tage: number): Promise<void> {
  const { error } = await derClient().rpc('urlaubsanspruch_aendern', { p_user: userId, p_jahr: jahr, p_tage: tage });
  if (error) throw new Error(error.message);
}

export async function urlaubsanspruchAenderungEntfernen(userId: string, jahr: number): Promise<void> {
  const { error } = await derClient().rpc('urlaubsanspruch_aenderung_entfernen', { p_user: userId, p_jahr: jahr });
  if (error) throw new Error(error.message);
}

/** Was nach einem Tag noch an der Person hängt (Z2) — siehe `austritt_folgen`. */
export interface AustrittFolgen {
  buchungen: Array<{ status: string; anzahl: number; von: string; bis: string }>;
  urlaub: Array<{ id: string; art: string; status: string; von: string; bis: string }>;
  krank: Array<{ id: string; von: string; bis: string }>;
  freistellungen: Array<{ id: string; art: string; status: string; von: string; bis: string }>;
  korrekturen: number;
  einsaetze: { anzahl: number; von: string | null; bis: string | null };
  sitzung: { id: string; stand: string; seit: string | null } | null;
}

export async function austrittFolgen(userId: string, tag: string): Promise<AustrittFolgen> {
  const { data, error } = await derClient().rpc('austritt_folgen', { p_user: userId, p_tag: tag });
  if (error) throw new Error(error.message);
  return data as AustrittFolgen;
}

/** Die laufende Zeitsitzung einer ausgetretenen Person beenden (Büro). */
export async function zeitsitzungBeendenFuer(userId: string): Promise<void> {
  const { error } = await derClient().rpc('zeitsitzung_beenden_fuer', { p_user: userId });
  if (error) throw new Error(error.message);
}

/** Ein Eintrag im Verlauf des Monatsabschlusses (Z6) — der jüngste je Monat gilt. */
export interface Monatsabschluss {
  /** 'YYYY-MM' */
  monat: string;
  aktion: 'abgeschlossen' | 'geoeffnet';
  grund: string | null;
  vonName: string | null;
  am: string;
}

/** Der Verlauf der Monatsabschlüsse des Betriebs, jüngster zuerst. */
export async function listMonatsabschluesse(companyId: string): Promise<Monatsabschluss[]> {
  void companyId;
  const { data, error } = await derClient().from('zeit_monatsabschluesse')
    .select('monat, aktion, grund, von_name, am').order('am', { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ monat: string; aktion: Monatsabschluss['aktion']; grund: string | null; von_name: string | null; am: string }>)
    .map((z) => ({ monat: z.monat.slice(0, 7), aktion: z.aktion, grund: z.grund, vonName: z.von_name, am: z.am }));
}

/** Was vor dem Abschluss eines Monats offen ist, je Person und Art — nur eine Zahl, kein Anlass (Z-7). */
export interface MonatOffen {
  art: 'korrektur' | 'urlaub' | 'zeitausgleich' | 'freistellung' | 'arbeitstag';
  userId: string;
  name: string;
  anzahl: number;
}

export async function monatStand(monat: string): Promise<MonatOffen[]> {
  const { data, error } = await derClient().rpc('zeit_monat_stand', { p_monat: `${monat}-01` });
  if (error) throw new Error(error.message);
  return (data ?? []) as MonatOffen[];
}

/** Was einen abgeschlossenen Monat danach noch getroffen hat (N-Z-3) — aus dem Änderungsjournal. */
export interface AbschlussAenderung {
  userId: string;
  name: string | null;
  feld: 'eintritt' | 'app_start_date' | 'austritt' | 'angelegt';
  alt: string | null;
  neu: string | null;
  am: string;
  von: string | null;
}

export async function abschlussAenderungen(monat: string): Promise<AbschlussAenderung[]> {
  const { data, error } = await derClient().rpc('zeit_abschluss_aenderungen', { p_monat: `${monat}-01` });
  if (error) throw new Error(error.message);
  return (data ?? []) as AbschlussAenderung[];
}

export async function monatAbschliessen(monat: string): Promise<void> {
  const { error } = await derClient().rpc('zeit_monat_abschliessen', { p_monat: `${monat}-01` });
  if (error) throw new Error(error.message);
}

export async function monatOeffnen(monat: string, grund: string): Promise<void> {
  const { error } = await derClient().rpc('zeit_monat_oeffnen', { p_monat: `${monat}-01`, p_grund: grund });
  if (error) throw new Error(error.message);
}

/**
 * Ab `ab` zählt die Wegzeit zur Arbeitszeit oder nicht mehr (Z-14).
 * `nurPruefen` sagt vorher, wie viele eingetragene Zeiten sich ändern.
 */
export async function wegzeitUmstellen(d: { zaehlt: boolean; ab: string; nurPruefen?: boolean }): Promise<{ buchungen: number; personen: number }> {
  const { data, error } = await derClient().rpc('wegzeit_umstellen', {
    p_zaehlt: d.zaehlt, p_ab: d.ab, p_nur_pruefen: d.nurPruefen === true,
  });
  if (error) throw new Error(error.message);
  return data as { buchungen: number; personen: number };
}
