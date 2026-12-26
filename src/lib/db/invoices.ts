/**
 * Rechnungen — nur die Weiche.
 *
 * `deleteInvoice` GIBT ES NICHT, und zwar ersatzlos. § 132 BAO verlangt
 * sieben Jahre Aufbewahrung, und die gezogene Nummer hinterliesse eine Lücke
 * im Kreis, die der Buchhaltungs-Export danach zu Recht meldet. Die Korrektur
 * heisst Storno: der Beleg bleibt stehen, trägt seinen Grund und lässt sich
 * mit `reactivateInvoice` wieder aufheben. Beide Datenquellen sagen dasselbe
 * — `allow delete: if false` in den Regeln, keine Löschrichtlinie im Schema.
 */
import type { Invoice, Mahnung, MahnungInhalt, RechnungsKopf, Rechnungskorrektur } from '@/types';
import type { WithId } from './core';
import * as pg from './pg/invoices';
import type { SchlussOhneAbzug } from './pg/invoices';

// Die reinen Rechenregeln liegen in lib/invoiceNumbers — ohne Datenbank und
// damit ohne Stack prüfbar. Hier durchgereicht, damit die Aufrufer wie bisher
// aus einem Modul importieren.
export {
  nextInvoiceNumber,
  isInvoiceNumberTaken,
  highestInvoiceSeq,
  invoiceSeqOf,
  formatInvoiceNumber,
  decideInvoiceSeq,
} from '@/lib/invoiceNumbers';

export type NewInvoice = Omit<Invoice, 'id' | 'companyId' | 'createdAt'>;

export function listUnpaidInvoices(companyId: string): Promise<WithId<Invoice>[]> {
  return pg.listUnpaidInvoices(companyId);
}

/** Nur die Köpfe der unbezahlten Rechnungen — siehe `pg.listUnpaidInvoiceKoepfe`. */
export function listUnpaidInvoiceKoepfe(companyId: string): Promise<WithId<RechnungsKopf>[]> {
  return pg.listUnpaidInvoiceKoepfe(companyId);
}

/** Die jüngsten Rechnungen, live, nur die Köpfe — siehe `pg.subscribeRecentInvoiceKoepfe` (L6). */
export function subscribeRecentInvoiceKoepfe(
  companyId: string,
  max: number,
  cb: (rows: WithId<RechnungsKopf>[]) => void,
  onError: (e: Error) => void,
  geaendert?: () => void,
): () => void {
  return pg.subscribeRecentInvoiceKoepfe(companyId, max, cb, onError, undefined, geaendert);
}

export function listInvoicesInRange(
  companyId: string, von: string, bis: string,
): Promise<WithId<Invoice>[]> {
  return pg.listInvoicesInRange(companyId, von, bis);
}

/** Bestimmte Rechnungen nach Kennung — für den Zahlungsstapel (H7 vorgebaut). */
export type { GemahnteRechnung } from './pg/invoices';
export type { GarantieRechnung } from './pg/invoices';

/** Rechnungen, deren Bankgarantie im Zeitraum endet — für die Startseite. */
export function listGarantienEndenIn(companyId: string, von: string, bis: string): Promise<WithId<pg.GarantieRechnung>[]> {
  return pg.listGarantienEndenIn(companyId, von, bis);
}

/** Rechnungen mit ihrer letzten Mahnung im Zeitraum — für das Belegarchiv. */
export function listGemahntInRange(companyId: string, von: string, bis: string): Promise<WithId<pg.GemahnteRechnung>[]> {
  return pg.listGemahntInRange(companyId, von, bis);
}

export function listInvoicesByIds(companyId: string, ids: string[]): Promise<WithId<Invoice>[]> {
  return pg.listInvoicesByIds(companyId, ids);
}

export function listInvoicesForProject(
  companyId: string, projectNumber: string,
): Promise<WithId<Invoice>[]> {
  return pg.listInvoicesForProject(companyId, projectNumber);
}

/** Die Rechnungen einer Baustelle, nur die Köpfe — für ihre Akte (L-3). */
export function listInvoiceKoepfeForProject(companyId: string, projectNumber: string): Promise<WithId<RechnungsKopf>[]> {
  return pg.listInvoiceKoepfeForProject(companyId, projectNumber);
}

/** Die Rechnungen mehrerer Baustellen in einem Zug — siehe `pg.listInvoicesForProjects`. */
export function listInvoicesForProjects(
  companyId: string, projectNumbers: readonly string[],
): Promise<WithId<Invoice>[]> {
  return pg.listInvoicesForProjects(companyId, projectNumbers);
}

/** Welche dieser Scheine auf einer gültigen Rechnung stehen — über alle Rechnungen. */
export function scheineAufRechnung(companyId: string, scheinIds: string[]): Promise<string[]> {
  return pg.scheineAufRechnung(companyId, scheinIds);
}

export type { UnverrechneterSchein, UnverrechnetStand, UnverrechneteBaustelle } from './pg/invoices';

/** Zahl der unverrechneten Scheine und wie viele bis `altBis` — siehe `pg.scheineUnverrechnetStand`. */
export function scheineUnverrechnetStand(altBis: string) {
  return pg.scheineUnverrechnetStand(altBis);
}

/** Die unverrechneten Scheine je Baustelle, vertreten durch den ältesten — siehe `pg.scheineUnverrechnetJeBaustelle`. */
export function scheineUnverrechnetJeBaustelle() {
  return pg.scheineUnverrechnetJeBaustelle();
}

/** Eine Seite der unverrechneten Scheine, älteste zuerst — siehe `pg.scheineUnverrechnetSeite`. */
export function scheineUnverrechnetSeite(ab: number, anzahl: number) {
  return pg.scheineUnverrechnetSeite(ab, anzahl);
}

export const RECHNUNG_TREFFER = pg.RECHNUNG_TREFFER;

export function sucheRechnungen(companyId: string, begriff: string): Promise<WithId<Invoice>[]> {
  return pg.sucheRechnungen(companyId, begriff);
}

/** Rechnungen nach Nummer, nur die Köpfe — für „Suchen oder springen“ (E91). */
export function rechnungenNachNummer(companyId: string, begriff: string, max: number): Promise<pg.RechnungsTreffer[]> {
  return pg.rechnungenNachNummer(companyId, begriff, max);
}

/** Die Rechnungen eines Kunden, nur die Köpfe — über die Datenbank, ohne Grenze an der Zahl seiner Baustellen (A10). */
export function listInvoiceKoepfeForCustomer(companyId: string, customerId: string): Promise<WithId<RechnungsKopf>[]> {
  return pg.listInvoiceKoepfeForCustomer(companyId, customerId);
}

/** Wie viele Rechnungen der Kunde insgesamt hat — die Akte fragt nur an ihrer Grenze. */
export function zaehleRechnungenDesKunden(customerId: string): Promise<number> {
  return pg.zaehleRechnungenDesKunden(customerId);
}

/** Die Nummern desselben Jahres vor einem Zeitraum — für die Lückenprüfung (G8). */
export function rechnungsnummernVorZeitraum(companyId: string, von: string, durchlaufend = false): Promise<string[]> {
  return pg.rechnungsnummernVorZeitraum(companyId, von, durchlaufend);
}

/**
 * Nummer ziehen, Belege sperren und anlegen — in einer Transaktion. Der Weg
 * der Ansicht; siehe `pg/invoices.ts`.
 */
export function rechnungAusstellen(
  companyId: string,
  inv: pg.Rechnungsentwurf,
  nummer: { praefix?: string; desired?: number; datumAusdruecklich?: boolean; versuch?: string },
  zeitStand?: Record<string, number>,
): Promise<pg.Ausgestellt> {
  return pg.rechnungAusstellen(companyId, inv, nummer, zeitStand);
}

export type { VersuchGeklaert } from './pg/invoices';

/** Die alte Rechnung stornieren und die neue ausstellen — in einem Zug (V6/F4). */
export function rechnungErsetzen(
  companyId: string,
  alt: { id: string; grund: string },
  inv: pg.Rechnungsentwurf,
  nummer: { praefix?: string; versuch?: string },
): Promise<pg.Ausgestellt> {
  return pg.rechnungErsetzen(companyId, alt, inv, nummer);
}

/** Nach einer unterbrochenen Antwort: ist die Rechnung dieses Versuchs entstanden? (G2) */
export function rechnungVersuchKlaeren(versuch: string): Promise<pg.VersuchGeklaert> {
  return pg.rechnungVersuchKlaeren(versuch);
}

export type { Bankgarantie } from './pg/invoices';

export function bankgarantieSetzen(id: string, g: pg.Bankgarantie | null): Promise<void> {
  return pg.bankgarantieSetzen(id, g);
}

export function cancelInvoice(inv: WithId<Invoice>, note: string): Promise<void> {
  return pg.cancelInvoice(inv, note);
}

export function reactivateInvoice(inv: WithId<Invoice>): Promise<void> {
  return pg.reactivateInvoice(inv);
}

export function stornorechnungAusstellen(inv: WithId<Invoice>, praefix: string): Promise<string> {
  return pg.stornorechnungAusstellen(inv, praefix);
}

export function listRechnungskorrekturen(companyId: string, invoiceId: string): Promise<WithId<Rechnungskorrektur>[]> {
  return pg.listRechnungskorrekturen(companyId, invoiceId);
}

export function rechnungskorrekturAusstellen(
  o: Parameters<typeof pg.rechnungskorrekturAusstellen>[0],
): Promise<Rechnungskorrektur> {
  return pg.rechnungskorrekturAusstellen(o);
}

export function rechnungskorrekturAufheben(
  o: Parameters<typeof pg.rechnungskorrekturAufheben>[0],
): Promise<Rechnungskorrektur> {
  return pg.rechnungskorrekturAufheben(o);
}

export type { SchlussOhneAbzug } from './pg/invoices';

export function schlussrechnungenOhneAbzug(): Promise<SchlussOhneAbzug[]> {
  return pg.schlussrechnungenOhneAbzug();
}

export function mahnungFesthalten(
  id: string,
  daten: { stufe: number; gemahntAm: string; frist: string; spesen: number; inhalt: MahnungInhalt },
): Promise<string> {
  return pg.mahnungFesthalten(id, daten);
}

export function mahnungZuruecknehmen(mahnungId: string, grund: string): Promise<void> {
  return pg.mahnungZuruecknehmen(mahnungId, grund);
}

export type { MahnkostenOffen } from './pg/invoices';

export function mahnkostenOffen(companyId: string): Promise<pg.MahnkostenOffen[]> {
  return pg.mahnkostenOffen(companyId);
}

export type { SammelBaustelle } from './pg/invoices';

/** Welche Baustellen auf eine Sammelrechnung an diesen Empfänger können (E-F5). */
export function sammelrechnungAuswahl(empfaenger: string, suche?: string): Promise<pg.SammelBaustelle[]> {
  return pg.sammelrechnungAuswahl(empfaenger, suche);
}

export type { RueckgabeNachRechnung } from './pg/invoices';

export function rueckgabenNachRechnung(rechnungId?: string): Promise<pg.RueckgabeNachRechnung[]> {
  return pg.rueckgabenNachRechnung(rechnungId);
}

export function rueckgabeKlaeren(id: string, vermerk: string): Promise<void> {
  return pg.rueckgabeKlaeren(id, vermerk);
}

export function rueckgabeWiederOeffnen(id: string): Promise<void> {
  return pg.rueckgabeWiederOeffnen(id);
}

export function ruecklassFaelligStellen(ids: string[], tag: string | null): Promise<void> {
  return pg.ruecklassFaelligStellen(ids, tag);
}

export function mahnkostenVerzichten(rechnungId: string, grund: string): Promise<void> {
  return pg.mahnkostenVerzichten(rechnungId, grund);
}

export function zahlstandNeuRechnen(rechnungId: string): ReturnType<typeof pg.zahlstandNeuRechnen> {
  return pg.zahlstandNeuRechnen(rechnungId);
}

export function mahnkostenVerzichtAufheben(rechnungId: string): Promise<void> {
  return pg.mahnkostenVerzichtAufheben(rechnungId);
}

export function listMahnungenInRange(companyId: string, von: string, bis: string): Promise<WithId<Mahnung>[]> {
  return pg.listMahnungenInRange(companyId, von, bis);
}

export function listMahnungenZurRechnung(companyId: string, invoiceId: string): Promise<WithId<Mahnung>[]> {
  return pg.listMahnungenZurRechnung(companyId, invoiceId);
}

/** Die Mahnungen vieler Rechnungen in einer Abfrage; Rechnungen ohne Mahnung fehlen in der Antwort. */
export function listMahnungenZuRechnungen(companyId: string, invoiceIds: string[]): Promise<Map<string, WithId<Mahnung>[]>> {
  return pg.listMahnungenZuRechnungen(companyId, invoiceIds);
}

export type { WithId };
