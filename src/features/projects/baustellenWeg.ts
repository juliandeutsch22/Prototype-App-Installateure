import type { Invoice, Project, Quote } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { WegSchritt } from '@/components/Lotwege';
import { datumKurz } from '@/lib/datum';
import { localDateStr } from '@/lib/time';

/** Fordert Leistung zur Gänze: eine Einzel- oder Schlussrechnung — Anzahlung und Teilrechnung tun das nicht. */
const rechnetAb = (r: Pick<Invoice, 'art'>) => (r.art ?? 'einzel') === 'einzel' || r.art === 'schluss';
const gueltige = <T extends Pick<Invoice, 'paymentStatus'>>(rechnungen: T[]) => rechnungen.filter((r) => r.paymentStatus !== 'Storniert');

/**
 * Bezahlt und nichts mehr offen? Eine Einzel- oder Schlussrechnung, die
 * bezahlt ist, und keine Rechnung, die noch etwas fordert (A11, V2).
 */
export function abschlussReif(rechnungen: Pick<Invoice, 'art' | 'paymentStatus'>[]): boolean {
  const gueltig = gueltige(rechnungen);
  const schlussBezahlt = gueltig.some((r) => rechnetAb(r) && (r.paymentStatus === 'Bezahlt' || r.paymentStatus === 'Überzahlt'));
  const offen = gueltig.some((r) => r.paymentStatus === 'Offen' || r.paymentStatus === 'Überfällig' || r.paymentStatus === 'Teilbezahlt');
  return schlussBezahlt && !offen;
}

/**
 * DER WEG DES AUFTRAGS (V11): Angebot, Baustelle, Rechnung, Bezahlt — aus
 * dem, was die Akte ohnehin geladen hat. Er rät nicht:
 * - Ohne angenommenes Angebot fehlt der Schritt; viele Aufträge haben keines.
 * - Wer keine Rechnungen sehen darf, bekommt keinen Weg: übrig bliebe nur
 *   der Stand der Baustelle, und der steht im Kopf.
 * - Unterschriebene Scheine ohne Rechnung heißen: abgerechnet ist noch nicht
 *   alles, auch wenn schon eine Einzelrechnung gestellt ist.
 *
 * Das Blei steht am ersten Schritt, der nicht erledigt ist — genau einmal.
 */
export function baustellenWeg({ baustelle, angenommen, rechnungen, offeneScheine, rechnungenZiel }: {
  baustelle: Pick<Project, 'status' | 'startDate'>;
  angenommen: Pick<WithId<Quote>, 'id' | 'nachtrag' | 'angenommenAm'>[];
  rechnungen: Pick<Invoice, 'art' | 'paymentStatus'>[];
  /** `null`: nicht bekannt — dann zählen sie nicht mit. */
  offeneScheine: number | null;
  /** Wohin „Rechnung“ und „Bezahlt“ führen. */
  rechnungenZiel: string;
}): WegSchritt[] {
  const gueltig = gueltige(rechnungen);
  const hauptangebot = angenommen.find((q) => !q.nachtrag);
  const abgerechnet = gueltig.some(rechnetAb) && !(offeneScheine ?? 0);
  const ueberfaellig = gueltig.some((r) => r.paymentStatus === 'Überfällig');
  const schritte: (Omit<WegSchritt, 'stand'> & { fertig: boolean })[] = [
    ...(hauptangebot ? [{
      name: 'Angebot',
      fertig: true,
      zusatz: hauptangebot.angenommenAm ? `angenommen ${datumKurz(localDateStr(new Date(hauptangebot.angenommenAm)))}` : 'angenommen',
      to: `/quotes/${hauptangebot.id}`,
    }] : []),
    {
      name: 'Baustelle',
      fertig: baustelle.status === 'Abgeschlossen',
      zusatz: baustelle.status === 'Abgeschlossen' ? 'abgeschlossen'
        : baustelle.status === 'Pausiert' ? 'pausiert'
        : baustelle.startDate ? `ab ${datumKurz(baustelle.startDate)}` : undefined,
    },
    {
      name: 'Rechnung',
      fertig: abgerechnet,
      zusatz: (offeneScheine ?? 0) > 0 ? (offeneScheine === 1 ? '1 Schein offen' : `${offeneScheine} Scheine offen`)
        : gueltig.length > 0 ? `${gueltig.length} gestellt` : undefined,
      to: gueltig.length > 0 ? rechnungenZiel : undefined,
    },
    {
      name: 'Bezahlt',
      fertig: abgerechnet && abschlussReif(rechnungen),
      zusatz: ueberfaellig ? 'überfällig' : undefined,
      to: ueberfaellig ? rechnungenZiel : undefined,
    },
  ];
  const jetzt = schritte.findIndex((s) => !s.fertig);
  return schritte.map(({ fertig, ...s }, i) => ({ ...s, stand: fertig ? 'erledigt' : i === jetzt ? 'jetzt' : 'offen' }));
}
