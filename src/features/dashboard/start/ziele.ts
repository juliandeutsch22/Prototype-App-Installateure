/**
 * Wohin die Zeilen der Startseite führen (Nachtest 01.10.2026, Paket B).
 *
 * Jede Zeile und jedes „und N weitere →“ landet auf der FACHSEITE, schon
 * gefiltert. Die Filter liest die jeweilige Seite aus der Adresse; hier steht
 * an einer Stelle, wie sie heißen — sonst führt ein Tippfehler auf eine
 * ungefilterte Liste, und niemand merkt es.
 *
 * Direkt auf Unterseiten (`/assignments/tag`, `/settings/saetze`): die
 * Weiterleitung von `/assignments` auf den ersten Reiter verliert die
 * Adressparameter.
 */

const q = (wert: string) => encodeURIComponent(wert);

export const ZIEL = {
  /** Zeiterfassung, die Liste der Tage ohne Buchung oben. */
  zeitFehlend: '/time?filter=fehlend',
  /** Zeiterfassung, das Formular mit diesem Tag vorbelegt. */
  zeitTag: (tag: string) => `/time?datum=${tag}`,
  zeit: '/time',
  /** Ein Korrekturantrag, in der Karte „Korrekturanträge“ der Zeiterfassung geöffnet — wie die Push-Meldung. */
  zeitKorrektur: (id: string) => `/time?korrektur=${q(id)}`,
  meineAbholbereit: '/material?reiter=meine&status=Abholbereit',
  anforderungen: (filter: AnforderungsFilter) => `/anforderungen?filter=${filter}`,
  /**
   * Der Reiter „Einkauf“ der Anforderungen — dort steht unter „Bestellt —
   * noch nicht da“ auch das Material fürs Lager, das keine Anforderung hat.
   */
  einkauf: '/anforderungen?reiter=einkauf',
  lagerKnapp: '/lager?filter=knapp',
  /** Eine Zählliste des Lagers (E-B11: vom Fahrer vorgezählt). */
  zaehlliste: (id: string) => `/lager/inventur/${q(id)}`,
  inventur: '/lager?reiter=inventur',
  /** Ein Angebot auf seiner eigenen Seite (dort auch die Baustelle, die daraus entstand). */
  angebot: (id: string) => `/quotes/${q(id)}`,
  angebote: '/quotes',
  /** Die offenen Angebote, bei einer ihrer Gruppen (A-16) — die Namen wie in der Angebotsliste. */
  angeboteGruppe: (gruppe: 'nachfassen' | 'wartet' | 'arbeit') => `/quotes?gruppe=${gruppe}`,
  /** Die offenen Angebote einer Baustelle — die Suche der Liste kennt ihre Nummer (A-6). */
  angeboteZu: (baustelle: string) => `/quotes?suche=${q(baustelle)}`,
  /** Der Auftragseingang, offene zuerst (M02b). */
  eingaenge: '/eingaenge',
  rechnungen: '/invoices',
  rechnungenUeberfaellig: `/invoices?status=${q('Überfällig')}`,
  /** Die Rechnungen mit aufgeklapptem „Zu verrechnen“ — sie beginnt sonst zugeklappt (E98). */
  rechnungenUnverrechnet: '/invoices?zeige=unverrechnet',
  rechnungenSicht: (sicht: RechnungsSicht) => `/invoices?sicht=${sicht}`,
  rechnung: (nummer: string) => `/invoices?suche=${q(nummer)}`,
  /** Mit geöffnetem Fenster — wo die Aufgabe erst dort steht. */
  rechnungOeffnen: (nummer: string, id: string) => `/invoices?suche=${q(nummer)}&oeffnen=${q(id)}`,
  /** „Neue Rechnung“ mit dieser Baustelle (seit 23.10.2026). */
  rechnungFuer: (baustelle: string) => `/invoices?neu=${q(baustelle)}`,
  /** Dasselbe als Anzahlung — vom angenommenen Angebot aus (A-12). */
  anzahlungFuer: (baustelle: string) => `/invoices?neu=${q(baustelle)}&art=anzahlung`,
  scheine: (filter: ScheinFilter) => `/worksheets?filter=${filter}`,
  schein: (id: string) => `/worksheets?markiert=${q(id)}`,
  luecken: (monat?: string) => `/accounting?filter=luecken${monat ? `&monat=${monat}` : ''}`,
  urlaubsantraege: '/vacations?reiter=antraege',
  /** Die Karte „Urlaub, der bald verjährt“ (Z-12). */
  urlaubVerjaehrt: '/vacations?reiter=verjaehrt',
  /** Sonderurlaub ohne das Modul Urlaub (A15, 24.10.2026). */
  sonderurlaub: '/sonderurlaub',
  tag: (datum: string, filter?: 'unbesetzt') =>
    `/assignments/tag?datum=${datum}${filter ? `&filter=${filter}` : ''}`,
  woche: '/assignments/woche',
  baustellen: (filter: BaustellenFilter) => `/admin-projects?filter=${filter}`,
  baustelle: (nummer: string) => `/admin-projects?baustelle=${q(nummer)}`,
  wartungenOhneBaustelle: '/wartungen?filter=faellig-ohne-baustelle',
  /** Die Wartungsliste — „Anstehend“ zeigt auch die eingeplanten (A9). */
  wartungen: '/wartungen',
  /** Der Dialog „Erledigt“ einer Wartung, mit dem vorgeschlagenen Tag (A9). */
  wartungErledigt: (id: string, am: string) => `/wartungen?erledigt=${q(id)}&am=${q(am)}`,
  einstellungen: (reiter: 'saetze' | 'rechnung' | 'konten' | 'firma' | 'papierkorb' | 'nachrichten' | 'support') => `/settings/${reiter}`,
  /** Die Nachrichten (M10/B09), Posteingang. */
  nachrichten: '/nachrichten',
  einsatzplan: '/my-schedule',
  benutzerverwaltung: '/user-mgmt',
  /** Die Akte einer Person. */
  benutzer: (uid: string) => `/user-mgmt/${q(uid)}`,
} as const;

export const ANFORDERUNGS_FILTER = [
  'offen',
  'eil',
  'abholbereit-alt',
  'bestellt-ueberfaellig',
  'lieferung-heute',
] as const;
export type AnforderungsFilter = (typeof ANFORDERUNGS_FILTER)[number];

export const BAUSTELLEN_FILTER = [
  'aktiv',
  'budget',
  'ohne-einsatz',
  'ohne-leitung',
  'ende-ueberschritten',
] as const;
export type BaustellenFilter = (typeof BAUSTELLEN_FILTER)[number];

export const SCHEIN_FILTER = ['nicht-verrechnet', 'nicht-verrechnet-alt', 'neu-eingegangen', 'ohne-buchung', 'verbrauch-offen'] as const;
export type ScheinFilter = (typeof SCHEIN_FILTER)[number];

export const RECHNUNGS_SICHTEN = ['mahnung-faellig', 'bezahlt-heute', 'bezahlt-monat'] as const;
export type RechnungsSicht = (typeof RECHNUNGS_SICHTEN)[number];

/** Ein bekannter Wert aus der Adresse — sonst `null`, und die Seite zeigt alles. */
export function bekannt<T extends string>(liste: readonly T[], wert: string | null): T | null {
  return wert && (liste as readonly string[]).includes(wert) ? (wert as T) : null;
}

/** Ob eine Ziel-Adresse zu einer Seite gehört, die diese Rolle sieht — Grundpfad ohne Parameter. */
export function grundpfad(ziel: string): string {
  const ohne = ziel.split('?')[0];
  const teile = ohne.split('/').filter(Boolean);
  return teile.length === 0 ? '/' : `/${teile[0]}`;
}
