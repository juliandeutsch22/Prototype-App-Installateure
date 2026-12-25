import { WEICHES_TRENNZEICHEN } from '@/lib/wortfugen';
import type { Invoice, Project, Quote } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { WegSchritt } from '@/components/Lotwege';
import { datumKurz } from '@/lib/datum';
import { localDateStr } from '@/lib/time';
import { Warnung } from '@/components/Badge';
import { istUeberfaellig } from '@/features/invoices/zahlstand';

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
 * - „Überfällig“ steht bei der RECHNUNG, sie ist es — und nach derselben
 *   Regel wie in der Rechnungsliste, auch solange ihr Stand noch „Offen“
 *   heißt. Unter „Bezahlt“ las sich „überfällig“ wie ein Widerspruch.
 *
 * Das Blei steht am ersten Schritt, der nicht erledigt ist — genau einmal.
 */
export function baustellenWeg({ baustelle, angenommen, rechnungen, offeneScheine, rechnungenZiel, heute }: {
  baustelle: Pick<Project, 'status' | 'startDate'>;
  angenommen: Pick<WithId<Quote>, 'id' | 'nachtrag' | 'angenommenAm'>[];
  rechnungen: (Pick<Invoice, 'art'> & Parameters<typeof istUeberfaellig>[0])[];
  /** `null`: nicht bekannt — dann zählen sie nicht mit. */
  offeneScheine: number | null;
  /** Wohin „Rechnung“ und „Bezahlt“ führen. */
  rechnungenZiel: string;
  /** Der Tag, gegen den „überfällig“ gerechnet wird ('YYYY-MM-DD'). */
  heute: string;
}): WegSchritt[] {
  const gueltig = gueltige(rechnungen);
  const hauptangebot = angenommen.find((q) => !q.nachtrag);
  const abgerechnet = gueltig.some(rechnetAb) && !(offeneScheine ?? 0);
  const ueberfaellig = gueltig.some((r) => istUeberfaellig(r, heute));
  const bezahlt = gueltig.filter((r) => r.paymentStatus === 'Bezahlt' || r.paymentStatus === 'Überzahlt').length;
  const rechnungStand = (offeneScheine ?? 0) > 0 ? (offeneScheine === 1 ? '1 Schein offen' : `${offeneScheine} Scheine offen`)
    : gueltig.length > 0 && !ueberfaellig ? `${gueltig.length} gestellt` : undefined;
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
      // Am Handy fehlt dem Wort je nach Breite bis zu 8 px: dann bricht es an der Fuge, nicht mitten in der Silbe.
      zusatz: baustelle.status === 'Abgeschlossen' ? `abge${WEICHES_TRENNZEICHEN}schlossen`
        : baustelle.status === 'Pausiert' ? 'pausiert'
        : baustelle.startDate ? `ab ${datumKurz(baustelle.startDate)}` : undefined,
    },
    {
      name: 'Rechnung',
      fertig: abgerechnet,
      zusatz: ueberfaellig ? <>{rechnungStand && <span className="block">{rechnungStand}</span>}<Warnung stufe="dringend">überfällig</Warnung></> : rechnungStand,
      to: gueltig.length > 0 ? rechnungenZiel : undefined,
    },
    {
      name: 'Bezahlt',
      fertig: abgerechnet && abschlussReif(rechnungen),
      // Sind alle bezahlt, sagt es der Haken; dazwischen, wie viele es schon sind.
      zusatz: bezahlt > 0 && bezahlt < gueltig.length ? `${bezahlt} von ${gueltig.length}` : undefined,
    },
  ];
  const jetzt = schritte.findIndex((s) => !s.fertig);
  return schritte.map(({ fertig, ...s }, i) => ({ ...s, stand: fertig ? 'erledigt' : i === jetzt ? 'jetzt' : 'offen' }));
}
