import type { NavigateFunction } from 'react-router-dom';
import type { Customer, Liegenschaft, Role } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { RowMenuItem } from '@/components/RowMenu';
import { canAccess, type Zusatzrechte } from '@/app/navigation';
import { darfAngeboteSchreiben, darfEingangErfassen, isGF } from '@/lib/permissions';
import { listCustomersByIds } from '@/lib/db/customers';
import { getLiegenschaft } from '@/lib/db/liegenschaften';

/**
 * „NEU FÜR DIESEN KUNDEN“ (Durchsicht 15.11.2026, V3).
 *
 * Die Kundenakte hatte als einzige Aktion „Bearbeiten“; Angebot, Baustelle,
 * Eingang und Wartung begannen in ihrer Liste, und der Kunde wurde dort noch
 * einmal gesucht. Ebenso die Liegenschaftsakte. Jetzt trägt das „⋯“ der Akte
 * den Weg, und die Zielseite öffnet ihr Formular mit Kunde, Ort und
 * Liegenschaft vorbelegt.
 *
 * Die Vorbelegung reist in der Adresse (`?neu=fuer&kunde=…&liegenschaft=…`):
 * so überlebt sie ein Neuladen bis zum Öffnen, und jede Zielseite nimmt die
 * Parameter danach wieder heraus.
 */
export interface NeuFuer {
  kunde?: string;
  liegenschaft?: string;
  top?: string;
}

/** Was es zu einem Kunden oder einer Liegenschaft neu geben kann — mit dem Recht, es anzulegen. */
const ZIELE: { pfad: string; text: string; darf: (r: Role, z?: Zusatzrechte) => boolean }[] = [
  { pfad: '/eingaenge', text: 'Neuer Eingang', darf: darfEingangErfassen },
  { pfad: '/quotes', text: 'Neues Angebot', darf: (r, z) => darfAngeboteSchreiben({ role: r, angeboteSchreiben: z?.angeboteSchreiben }) },
  { pfad: '/admin-projects', text: 'Neue Baustelle', darf: isGF },
  { pfad: '/wartungen', text: 'Neue Wartung', darf: isGF },
];

export function neuFuerAdresse(pfad: string, v: NeuFuer): string {
  const p = new URLSearchParams({ neu: 'fuer' });
  if (v.kunde) p.set('kunde', v.kunde);
  if (v.liegenschaft) p.set('liegenschaft', v.liegenschaft);
  if (v.top) p.set('top', v.top);
  return `${pfad}?${p.toString()}`;
}

/** Die Einträge für das „⋯“ der Akte — nur, was Rolle und Module erlauben. */
export function neuFuerMenue(
  rolle: Role,
  module: Record<string, boolean> | undefined,
  v: NeuFuer,
  oeffnen: (adresse: string) => void,
  zusatz?: Zusatzrechte,
): RowMenuItem[] {
  return ZIELE
    .filter((z) => z.darf(rolle, zusatz) && canAccess(rolle, z.pfad, module, zusatz))
    .map((z) => ({ label: z.text, onSelect: () => oeffnen(neuFuerAdresse(z.pfad, v)) }));
}

/**
 * DER NÄCHSTE SCHRITT EINER AKTE (V11, E101): die Baustelle, sonst das Erste,
 * was die Rolle anlegen darf (die Verwaltung erfasst Eingänge). Er steht als
 * Hauptaktion im Kopf, der Rest bleibt im „⋯“ — vorher war dort „Bearbeiten“
 * gefüllt, das Seltenste an einer Akte.
 */
export function naechsterSchritt(menue: RowMenuItem[]): { haupt?: RowMenuItem; rest: RowMenuItem[] } {
  const haupt = menue.find((i) => i.label === 'Neue Baustelle') ?? menue[0];
  return { haupt, rest: menue.filter((i) => i !== haupt) };
}

/** Die Vorbelegung aus der Adresse — `null`, wenn keine angefragt ist. */
export function neuFuerLesen(p: URLSearchParams): NeuFuer | null {
  if (p.get('neu') !== 'fuer') return null;
  return {
    ...(p.get('kunde') ? { kunde: p.get('kunde')! } : {}),
    ...(p.get('liegenschaft') ? { liegenschaft: p.get('liegenschaft')! } : {}),
    ...(p.get('top') ? { top: p.get('top')! } : {}),
  };
}

/** Dieselbe Adresse ohne die Vorbelegung — sonst öffnete jedes Neuladen das Formular wieder. */
export function ohneNeuFuer(p: URLSearchParams): URLSearchParams {
  const rest = new URLSearchParams(p);
  for (const n of ['neu', 'kunde', 'liegenschaft', 'top']) rest.delete(n);
  return rest;
}

/**
 * ZURÜCK IN DIE AKTE, AUS DER „NEU …“ KAM (D2-I3): wer dort abbricht oder das
 * Fenster schließt, stand vorher in der Liste und musste den Kunden wieder
 * suchen. Ein Schritt zurück im Verlauf — die Akte steht direkt davor, samt
 * ihrem Reiter; nur nach einem Neuladen ohne Verlauf führt die Adresse hin.
 * Nach dem Anlegen bleibt man, wo der Eintrag steht: angeboten, nicht weggeführt.
 */
export function zurueckZurAkte(navigate: NavigateFunction, v: NeuFuer): void {
  const akte = akteZu(v);
  if (akte) einenSchrittZurueck(navigate, akte);
}

/** Die Akte, aus der die Vorbelegung kam. */
export function akteZu(v: NeuFuer): string | null {
  if (v.liegenschaft) return `/liegenschaften/${v.liegenschaft}`;
  return v.kunde ? `/customers/${v.kunde}` : null;
}

export function einenSchrittZurueck(navigate: NavigateFunction, ersatz: string): void {
  if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1);
  else navigate(ersatz, { replace: true });
}

export interface NeuFuerDaten {
  kunde: WithId<Customer> | null;
  liegenschaft: Liegenschaft | null;
  ort: string;
}

/**
 * Kunde und Liegenschaft der Vorbelegung laden. Was es nicht (mehr) gibt,
 * ist `null` — das Formular öffnet trotzdem, nur ohne diese Angabe.
 * `ort`: wo gearbeitet wird — die Anschrift der Liegenschaft vor der des
 * Kunden (eine Hausverwaltung sitzt woanders als ihre Häuser).
 */
export async function neuFuerLaden(companyId: string, v: NeuFuer): Promise<NeuFuerDaten> {
  const [kunden, liegenschaft] = await Promise.all([
    v.kunde ? listCustomersByIds(companyId, [v.kunde]).catch(() => []) : Promise.resolve([]),
    v.liegenschaft ? getLiegenschaft(companyId, v.liegenschaft).catch(() => null) : Promise.resolve(null),
  ]);
  const kunde = kunden.find((k) => k.id === v.kunde) ?? null;
  return { kunde, liegenschaft, ort: liegenschaft?.anschrift?.trim() || kunde?.address || '' };
}
