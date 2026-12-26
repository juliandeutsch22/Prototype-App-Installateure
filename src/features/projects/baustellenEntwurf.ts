/**
 * Der Entwurf der Baustellen-Stammdaten — und die Frage, ob er sich vom
 * gespeicherten Stand unterscheidet.
 *
 * WARUM EIN EIGENES MODUL. Beides ist reine Rechnung ohne Oberfläche, und der
 * Mengenvergleich der beiden Personenlisten ist die Art von Feinheit, die man
 * einzeln prüfen können muss: durch die Ansicht hindurch sähe ein falscher
 * Vergleich nur wie „der Speichern-Balken benimmt sich komisch" aus.
 */
import type { Abrechnungsart, Customer, EingangDringlichkeit, Project } from '@/types';
import type { ProjektAenderung } from '@/lib/db/projects';
import { gleicherWert, nurGeaendert, type Gruppen } from '@/lib/standabgleich';
import { leseZahl, zahlAlsText } from '@/lib/zahl';

/**
 * Der Entwurf trägt ZEICHENKETTEN, auch beim Stundenbudget.
 *
 * Ein Zahlenfeld, das man leeren kann, hat drei Zustände: eine Zahl, leer,
 * und „gerade beim Tippen ungültig". Als `number | undefined` gehalten,
 * verschluckt es das Leeren — `Number('')` ist `0`, und daraus wäre ein
 * Budget von null Stunden geworden statt „kein Budget".
 */
export interface BaustellenEntwurf {
  projectNumber: string;
  customerId: string;
  customerName: string;
  /** Abweichender Rechnungsempfänger (E-B9) — leer heißt: der Kunde. */
  rechnungAn: string;
  /** Freiwilliger Name der Baustelle (G4). */
  bezeichnung: string;
  address: string;
  status: Project['status'];
  billingMode: '' | Abrechnungsart;
  estimatedHours: string;
  description: string;
  startDate: string;
  endDate: string;
  contactName: string;
  contactPhone: string;
  /** Aus dem Eingang (A8) — leer heißt nicht angegeben. */
  dringlichkeit: '' | EingangDringlichkeit;
  wunschtermin: string;
  assignedEmployees: string[];
  projectManagers: string[];
  /** Liegenschaft und Top (M02c) — leer heißt keine. */
  liegenschaftId: string;
  topId: string;
}

export function alsEntwurf(p: Project): BaustellenEntwurf {
  return {
    projectNumber: p.projectNumber ?? '',
    customerId: p.customerId ?? '',
    customerName: p.customerName ?? '',
    rechnungAn: p.rechnungAn ?? '',
    bezeichnung: p.bezeichnung ?? '',
    address: p.address ?? '',
    status: p.status,
    billingMode: p.billingMode ?? '',
    estimatedHours: p.estimatedHours != null ? zahlAlsText(p.estimatedHours) : '',
    description: p.description ?? '',
    startDate: p.startDate ?? '',
    endDate: p.endDate ?? '',
    contactName: p.contactName ?? '',
    contactPhone: p.contactPhone ?? '',
    dringlichkeit: p.dringlichkeit ?? '',
    wunschtermin: p.wunschtermin ?? '',
    assignedEmployees: p.assignedEmployees ?? [],
    projectManagers: p.projectManagers ?? [],
    liegenschaftId: p.liegenschaftId ?? '',
    topId: p.topId ?? '',
  };
}

/**
 * DIE ANSCHRIFT DES KUNDEN ALS VORBELEGUNG DER BAUSTELLE (D2-C5) — beim
 * Privatkunden ist sie fast immer die Baustelle. Eine Hausverwaltung oder
 * Firma sitzt woanders als ihre Häuser: dort bietet `AdresseFeld` sie nur an,
 * sonst fährt jemand zum Büro der Verwaltung. Ohne Kundenart bleibt es bei
 * der Vorbelegung.
 */
export function adresseVomKunden(k: Customer | null | undefined): string {
  return k?.kundenart === 'unternehmen' ? '' : k?.address ?? '';
}

/**
 * Hat sich wirklich etwas geändert?
 *
 * Feldweise statt über `JSON.stringify`: die Schlüsselreihenfolge eines
 * Objekts ist kein Vertrag, und ein Entwurf aus einer anderen Quelle gälte
 * dort als geändert, obwohl er dasselbe sagt.
 *
 * DIE BEIDEN PERSONENLISTEN WERDEN ALS MENGE VERGLICHEN, nicht der Reihe
 * nach. Wer einen Monteur abwählt und wieder anwählt, hat nichts geändert —
 * steht er danach an anderer Stelle der Liste, meldete ein Vergleich nach
 * Reihenfolge trotzdem eine Änderung, und der Speichern-Balken bliebe
 * grundlos stehen.
 */
export function gleich(a: BaustellenEntwurf, b: BaustellenEntwurf): boolean {
  return (Object.keys(a) as (keyof BaustellenEntwurf)[]).every((f) => gleicherWert(a[f], b[f]));
}

/** Was nur zusammen stimmt: Kennung und Name des Kunden, der Zeitraum, der Ansprechpartner, Liegenschaft und Top. */
export const BAUSTELLE_GRUPPEN: Gruppen<BaustellenEntwurf> = [
  ['customerId', 'customerName'], ['startDate', 'endDate'], ['contactName', 'contactPhone'], ['liegenschaftId', 'topId'],
];

/** Wie die Angaben in der Rückfrage „Inzwischen geändert“ heißen. */
export const BAUSTELLE_NAMEN: Record<keyof BaustellenEntwurf, string> = {
  projectNumber: 'Projektnummer', customerId: 'Kunde', customerName: 'Kunde', rechnungAn: 'Rechnung geht an', bezeichnung: 'Bezeichnung',
  address: 'Baustellenadresse', status: 'Status', billingMode: 'Abrechnung', estimatedHours: 'Stundenbudget',
  description: 'Beschreibung', startDate: 'Zeitraum', endDate: 'Zeitraum', contactName: 'Ansprechpartner',
  contactPhone: 'Ansprechpartner', dringlichkeit: 'Dringlichkeit', wunschtermin: 'Wunschtermin',
  assignedEmployees: 'Team', projectManagers: 'Projektleitung', liegenschaftId: 'Liegenschaft', topId: 'Liegenschaft',
};

/**
 * NUR, WAS GEÄNDERT WURDE (A-2, E-F14) — vorher ging alles zurück, was beim
 * Öffnen dastand, und überschrieb, was inzwischen jemand anderer gespeichert
 * hatte.
 *
 * Leer heißt „leeren“ und geht als `null`: weggelassen bliebe das alte Budget,
 * die alte Abrechnungsart in der Datenbank stehen. Leere Daten macht
 * `updateProject` zu `null`. Die Nummer fehlt: sie geht eigene Wege
 * (`baustelleUmnummern`). Liegenschaft und Top nur mit der Unterfähigkeit —
 * ausgeschaltet bleibt eine bestehende Zuordnung, wie sie ist (M02c).
 */
export function aenderungAus(entwurf: BaustellenEntwurf, basis: BaustellenEntwurf, liegenschaftenAn: boolean): ProjektAenderung {
  const { projectNumber: _nr, liegenschaftId, topId, ...rest } = nurGeaendert(entwurf, basis, BAUSTELLE_GRUPPEN);
  void _nr;
  const raus: ProjektAenderung = {};
  const { billingMode, estimatedHours, dringlichkeit, wunschtermin, customerId, rechnungAn, bezeichnung, ...gleichnamig } = rest;
  Object.assign(raus, gleichnamig);
  if (customerId !== undefined) raus.customerId = customerId || undefined;
  if (rechnungAn !== undefined) raus.rechnungAn = rechnungAn || null;
  if (bezeichnung !== undefined) raus.bezeichnung = bezeichnung.trim();
  if (billingMode !== undefined) raus.billingMode = billingMode || null;
  if (estimatedHours !== undefined) raus.estimatedHours = stundenbudgetAus(estimatedHours) ?? null;
  if (dringlichkeit !== undefined) raus.dringlichkeit = dringlichkeit || null;
  if (wunschtermin !== undefined) raus.wunschtermin = wunschtermin || null;
  if (liegenschaftenAn && liegenschaftId !== undefined) {
    raus.liegenschaftId = liegenschaftId || null;
    raus.topId = (liegenschaftId && topId) || null;
  }
  return raus;
}

/**
 * Das Stundenbudget aus dem Feld, zentral gelesen (Testbericht 30.09.2026,
 * M15). Leer heisst „kein Budget“ — dann bleibt die Ampel der
 * Projektauswertung bewusst aus, statt 0 h anzunehmen.
 */
export function stundenbudgetAus(text: string): number | undefined {
  return leseZahl(text).wert ?? undefined;
}

/** Was vor dem Speichern der Stammdaten nicht stimmt — sonst `null`. */
export function stammdatenFehler(
  e: Pick<BaustellenEntwurf, 'estimatedHours' | 'startDate' | 'endDate'>,
): string | null {
  const budget = leseZahl(e.estimatedHours).fehler;
  if (budget) return `Stundenbudget: ${budget}`;
  // M13: kein Ende vor dem Beginn. ISO-Daten lassen sich als Text vergleichen;
  // dieselbe Regel steht in der Datenbank (`projects_ende_nach_beginn`).
  if (e.startDate && e.endDate && e.endDate < e.startDate) {
    return `Das Ende (${datumText(e.endDate)}) liegt vor dem Beginn (${datumText(e.startDate)}) — bitte die Daten prüfen.`;
  }
  return null;
}

function datumText(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}
