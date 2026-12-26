import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Card from '@/components/Card';
import { Warnung, Zustand } from '@/components/Badge';
import StatusBadge from '@/components/StatusBadge';
import { AktenVerweis } from '@/components/AktenBereiche';
import { Messlatte } from '@/components/Lotwege';
import { EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import { AktenBelegZeile } from '@/features/projects/AkteUeberblick';
import { rechnungsGruppen } from '@/features/invoices/RechnungsListe';
import { imArbeitsstand, istUeberfaellig, mahnbar, zahlstand, zahlstandWort } from '@/features/invoices/zahlstand';
import { nochLeer } from '@/features/quotes/statusFrage';
import { STAND as ANGEBOT_STAND } from '@/features/quotes/stand';
import { anstehende, beurteile } from '@/features/maintenance/wartungsplan';
import { cent, euro } from '@/lib/betrag';
import { istEigene } from './rechnungFuer';
import { todayStr } from '@/lib/time';
import type { Auftragseingang, Quote, RechnungsKopf, Wartung } from '@/types';
import type { WithId } from '@/lib/db/core';

/**
 * WAS BEI DIESEM KUNDEN OFFEN IST — zuoberst in seiner Akte (V11, E101).
 *
 * Wer die Akte vor einem Anruf öffnet, will zuerst wissen, ob Geld fehlt, ein
 * Angebot auf Antwort wartet oder etwas fällig ist. Bisher standen dort die
 * laufenden Baustellen, und eine überfällige Rechnung vom Frühjahr fehlte,
 * sobald drei jüngere Belege darüber lagen.
 *
 * GERECHNET WIRD HIER NICHTS NEU: Rechnungen ordnet dieselbe Funktion wie die
 * Rechnungsliste, Wartungen beurteilt dieselbe wie die Wartungsliste. Gelesen
 * wird nur, was die Akte schon geladen hat; was die Rolle nicht sehen darf,
 * kommt als `null` und fehlt ohne Hinweis.
 */

/** Ein Teil der Akte lädt für sich — ein Fehler nimmt nicht die ganze Karte. */
export type Teil<T> = { zustand: 'laedt' } | { zustand: 'fehler' } | { zustand: 'bereit'; daten: T };

/** So viele Belege stehen offen da; der Rest einen Tipp weiter unter „Belege“. */
const HOECHSTENS = 5;

const daten = <T,>(t: Teil<T[]> | null): T[] => (t?.zustand === 'bereit' ? t.daten : []);

export interface OffeneBelege { rechnungen: WithId<RechnungsKopf>[]; angebote: WithId<Quote>[] }

/**
 * Rechnungen nach Dringlichkeit, dann Angebote: was beim Kunden liegt, danach
 * die eigenen Entwürfe — je das älteste zuerst. Nur, was ER schuldet: die
 * Rechnung an den Vermieter steht auch in der Akte des Mieters (E-B9), ist
 * dort aber nicht offen.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function offeneBelege(kundeId: string, rechnungen: Teil<WithId<RechnungsKopf>[]> | null, angebote: Teil<WithId<Quote>[]> | null): OffeneBelege {
  return {
    rechnungen: rechnungsGruppen(daten(rechnungen).filter((r) => istEigene(r, kundeId) && imArbeitsstand(r)), true, todayStr()).flatMap((g) => g.rechnungen),
    angebote: daten(angebote).filter((q) => q.status === 'Versendet' || q.status === 'Entwurf')
      .sort((a, b) => Number(a.status === 'Entwurf') - Number(b.status === 'Entwurf') || (a.quoteDate ?? '').localeCompare(b.quoteDate ?? '')),
  };
}

export default function KundeOffen({ kundeId, rechnungen, angebote, wartungen, eingaenge, eingaengeWeg, onRechnung, offen, onErneut }: {
  rechnungen: Teil<WithId<RechnungsKopf>[]> | null;
  angebote: Teil<WithId<Quote>[]> | null;
  wartungen: Teil<WithId<Wartung>[]> | null;
  eingaenge: Teil<WithId<Auftragseingang>[]> | null;
  /** Zu den Eingängen dieses Kunden im Auftragseingang. */
  eingaengeWeg: string;
  /** Eine Rechnung öffnet sich im Fenster der Akte, ein Angebot in seiner eigenen Akte. */
  onRechnung: (id: string) => void;
  /** Die Rechnung, deren Fenster offen ist — ihre Zeile bleibt markiert. */
  offen: string | null;
  onErneut: () => void;
  kundeId: string;
}) {
  const teile = [rechnungen, angebote, wartungen, eingaenge];
  if (teile.every((t) => t === null)) return null;
  const heute = todayStr();
  const { rechnungen: re, angebote: an } = offeneBelege(kundeId, rechnungen, angebote);
  const faellig = anstehende(daten(wartungen), heute).map((w) => beurteile(w, heute).stand).filter((s) => s !== 'unklar');
  const neue = daten(eingaenge).filter((e) => e.stand === 'offen').length;

  const summe = cent(re.reduce((s, r) => s + zahlstand(r).rest, 0));
  const ueberfaellig = cent(re.reduce((s, r) => s + (istUeberfaellig(r, heute) ? mahnbar(r, heute).rest : 0), 0));

  const zeilen: ReactNode[] = [
    ...re.map((r) => {
      const stand = zahlstand(r);
      const guthaben = stand.guthaben > 0;
      return <AktenBelegZeile key={`r-${r.id}`} art={guthaben ? 'Rechnung' : 'Rechnung, fällig'} datum={guthaben ? r.invoiceDate : r.dueDate}
        nummer={r.invoiceNumber} betrag={guthaben ? stand.guthaben : stand.rest} einheit="brutto" onOeffnen={() => onRechnung(r.id)} offen={offen === r.id}
        stand={guthaben ? <Warnung>Guthaben zurückzahlen</Warnung> : <>
          <StatusBadge status={zahlstandWort(r, heute)} />
          {/* Rechts steht der Rest: wovon, sagt die Zeile dazu. */}
          {stand.bezahlt > 0 && <span className="block">Rest von {euro(cent(stand.bezahlt + stand.rest))}</span>}
        </>} />;
    }),
    ...an.map((q) => <AktenBelegZeile key={`a-${q.id}`} art="Angebot" datum={q.quoteDate} nummer={q.quoteNumber}
      betrag={nochLeer(q) ? null : q.totalNetto} einheit="netto" to={`/quotes/${q.id}`}
      stand={<Zustand stand={ANGEBOT_STAND[q.status]}>{q.status}</Zustand>} />),
  ];
  const laedt = teile.some((t) => t?.zustand === 'laedt');
  const fehler = teile.some((t) => t?.zustand === 'fehler');
  const anzahl = zeilen.length + faellig.length + neue;

  return (
    <Card title="Offen" id="k-offen" className="kunde-belege" anzahl={laedt || fehler || anzahl === 0 ? undefined : anzahl}
      hint="Was bei diesem Kunden noch zu tun ist: Rechnungen, auf die Geld kommt oder von denen Geld zurückgeht, Angebote, die beim Kunden liegen oder noch Entwurf sind, fällige Wartungen und neue Auftragseingänge."
      action={(rechnungen || angebote) && <AktenVerweis bereich="belege">Alle Belege</AktenVerweis>}>
      {laedt && <SkeletonList rows={1} />}
      {rechnungen?.zustand === 'fehler' && <TeilFehler was="die Rechnungen" onRetry={onErneut} />}
      {angebote?.zustand === 'fehler' && <TeilFehler was="die Angebote" onRetry={onErneut} />}
      {!laedt && !fehler && anzahl === 0 && <EmptyState>Nichts offen.</EmptyState>}
      {/* Bei einer einzigen Rechnung sagt schon ihre Zeile alles. */}
      {re.length > 1 && summe > 0 && (
        <div className="kunde-offen-summe">
          <p><strong>{euro(summe)}</strong> offen{ueberfaellig >= summe ? ', alles überfällig' : ueberfaellig > 0 && <>, davon <strong>{euro(ueberfaellig)}</strong> überfällig</>}</p>
          {ueberfaellig > 0 && ueberfaellig < summe && <Messlatte ist={ueberfaellig} soll={summe} name={null} stufe="rot" />}
        </div>
      )}
      {zeilen.length > 0 && <ul className="akten-belege">{zeilen.slice(0, HOECHSTENS)}</ul>}
      {zeilen.length > HOECHSTENS && <p className="kunde-offen-rest">und {zeilen.length - HOECHSTENS} weitere unter „Belege“</p>}
      {faellig.length > 0 && (
        <p className="kunde-offen-verweis">
          <Warnung stufe={faellig.includes('überfällig') ? 'dringend' : 'achtung'}>
            {faellig.length} {faellig.length === 1 ? 'Wartung' : 'Wartungen'} {faellig.includes('überfällig') ? 'überfällig' : 'fällig'}
          </Warnung>
          <AktenVerweis bereich="wartung">Wartungen</AktenVerweis>
        </p>
      )}
      {neue > 0 && (
        <p className="kunde-offen-verweis">
          <span className="kunde-offen-neu"><Zustand stand="offen">Neu</Zustand>{neue} {neue === 1 ? 'Auftragseingang' : 'Auftragseingänge'}</span>
          <Link to={eingaengeWeg} className="link-still link-still-weiter akten-verweis">Auftragseingang</Link>
        </p>
      )}
    </Card>
  );
}
