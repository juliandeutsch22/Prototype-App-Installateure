import type { WithId } from '@/lib/db/core';
import { listProjectsByNumbers } from '@/lib/db/projects';
import type { Project } from '@/types';
import type { AssembledInvoice } from './assemble';
import { baustelleZusammenstellen, type VorschauStand, type Zusammenstellung } from './baustelleZusammenstellen';
import { bloecke } from './sammelrechnung';
import type { InvoicePosition } from './totals';

/** So viele Baustellen werden zugleich zusammengestellt — jede fragt fünf Stellen, die Datenbank soll es nicht merken. */
const ZUGLEICH = 4;

/**
 * Wie die Baustelle auf der Rechnung heißt (§ 11 Abs 1 Z 3 UStG: Art und Ort
 * der Leistung). Der Kunde steht dabei, wo er nicht selbst der Empfänger ist:
 * die Hausverwaltung braucht ihn, um die Rechnung weiterzugeben.
 */
export function baustellenZeile(
  p: Pick<Project, 'projectNumber' | 'customerId' | 'customerName' | 'bezeichnung' | 'topBezeichnung' | 'address'>, empfaengerId: string | undefined,
): string {
  const bezeichnung = p.bezeichnung?.trim();
  const top = p.topBezeichnung?.trim();
  return [
    `Baustelle ${p.projectNumber}`,
    p.customerId && p.customerId === empfaengerId ? '' : p.customerName?.trim(),
    bezeichnung,
    top && !bezeichnung?.includes(top) ? top : '',
    p.address?.trim(),
  ].filter(Boolean).join(' · ');
}

/** Der Block einer Baustelle: ihre Zeile mit Zeitraum und Rabatt, dann ihre Positionen. */
export function baustellenBlock(p: WithId<Project>, vorschau: AssembledInvoice, empfaengerId: string | undefined, bis?: string): InvoicePosition[] {
  const nachAufwand = (p.billingMode ?? 'Regie') === 'Regie';
  return [
    {
      art: 'baustelle', label: baustellenZeile(p, empfaengerId), qty: 0, unit: '', unitPrice: 0, netto: 0,
      baustelle: {
        projectNumber: p.projectNumber,
        von: vorschau.leistung?.von ?? '',
        // Der gewählte Stichtag bleibt „Leistung bis“, auch wenn der letzte Beleg davor liegt.
        bis: (nachAufwand && bis) || (vorschau.leistung?.bis ?? ''),
        nachAufwand,
        rabatt: nachAufwand ? null : vorschau.discount ?? null,
      },
    },
    ...vorschau.positions,
  ];
}

/** Was die ganze Rechnung verbraucht: die Belege aller Baustellen, die noch auf ihr stehen. */
export function verknuepft(staende: readonly VorschauStand[]): Pick<
  AssembledInvoice, 'linkedEntries' | 'linkedOrders' | 'linkedRuestPositionen' | 'linkedWorkSheets' | 'entries' | 'taetigkeiten' | 'materialOhnePreis'
> {
  const alle = (art: string) => staende.flatMap((s) => s.belege[art] ?? []);
  return {
    linkedEntries: alle('time_entry'),
    linkedOrders: alle('material_order'),
    linkedRuestPositionen: alle('ruest_position'),
    linkedWorkSheets: alle('work_sheet'),
    entries: staende.flatMap((s) => s.entries),
    taetigkeiten: Object.assign({}, ...staende.map((s) => s.taetigkeiten)) as Record<string, string>,
    materialOhnePreis: staende.flatMap((s) => s.materialOhnePreis),
  };
}

/** Die Vorschau der ganzen Sammelrechnung — die Summen rechnet `recalc`. */
export const sammelVorschau = (positions: InvoicePosition[], staende: readonly VorschauStand[]): AssembledInvoice => ({
  positions, ...verknuepft(staende), leistung: null, subtotalNetto: 0, discountAmount: 0, totalNetto: 0, totalVat: 0, totalBrutto: 0,
});

/** Der Block einer Baustelle, neu zusammengestellt, an seiner alten Stelle. */
export function blockErsetzen(positionen: readonly InvoicePosition[], projectNumber: string, neu: InvoicePosition[]): InvoicePosition[] {
  const b = bloecke(positionen).find((x) => x.angabe.projectNumber === projectNumber);
  return b ? [...positionen.slice(0, b.ab), ...neu, ...positionen.slice(b.ende)] : [...positionen, ...neu];
}

export type SammelErgebnis = { bloecke: InvoicePosition[][]; staende: VorschauStand[] } | { hinweis: string } | { fehler: string };

/** Alle Baustellen zusammenstellen, in ihrer Reihenfolge. Geht eine nicht, steht ihre Nummer dabei. */
export async function sammelZusammenstellen(
  nummern: readonly string[], empfaengerId: string | undefined, eingabe: Omit<Zusammenstellung, 'projectNumber' | 'baustelle' | 'sammel'>,
): Promise<SammelErgebnis> {
  const projekte = new Map((await listProjectsByNumbers(eingabe.companyId, [...nummern])).map((p) => [p.projectNumber, p]));
  const fehlt = nummern.find((n) => !projekte.has(n));
  if (fehlt) return { fehler: `Die Baustelle ${fehlt} konnte nicht geladen werden — bitte noch einmal zusammenstellen.` };
  const teile: InvoicePosition[][] = [];
  const staende: VorschauStand[] = [];
  for (let ab = 0; ab < nummern.length; ab += ZUGLEICH) {
    const ergebnisse = await Promise.all(nummern.slice(ab, ab + ZUGLEICH).map((n) =>
      baustelleZusammenstellen({ ...eingabe, projectNumber: n, baustelle: projekte.get(n), sammel: true })));
    for (const [i, e] of ergebnisse.entries()) {
      const nummer = nummern[ab + i];
      if ('fehler' in e) return { fehler: `Baustelle ${nummer}: ${e.fehler}` };
      if ('hinweis' in e) return { hinweis: `Baustelle ${nummer}: ${e.hinweis}` };
      teile.push(baustellenBlock(projekte.get(nummer)!, e.vorschau, empfaengerId, eingabe.bis));
      staende.push(e.stand);
    }
  }
  return { bloecke: teile, staende };
}
