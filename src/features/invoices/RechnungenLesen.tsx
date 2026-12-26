import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { useAdressSuche } from '@/lib/useAdressSuche';
import { subscribeRecentInvoiceKoepfe } from '@/lib/db/invoices';
import type { WithId } from '@/lib/db/core';
import type { RechnungsKopf } from '@/types';
import Angaben from '@/components/Angaben';
import Card from '@/components/Card';
import PageHeader from '@/components/PageHeader';
import { ListRow } from '@/components/ListRow';
import StatusBadge from '@/components/StatusBadge';
import { Listenleiste, Segmente } from '@/components/LotBausteine';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { todayStr } from '@/lib/time';
import { BEREICHE, rechnungsGruppen, RechnungsGruppe, type Bereich } from './RechnungsListe';
import { baustellenKurz } from './sammelrechnung';
import { imArbeitsstand, zahlstandWort } from './zahlstand';

/**
 * DIE RECHNUNGEN DER EIGENEN BAUSTELLEN, NUR LESEN (Testbericht 30.09.2026,
 * M38; entschieden am 30.09.).
 *
 * Für die Projektleitung mit der Freigabe „Rechnungen lesen“. Welche Zeilen
 * ankommen, entscheidet die Datenbank: nur Rechnungen von Baustellen, in
 * deren Leitung die Person steht. Hier gibt es nichts anzulegen, zu ändern
 * oder zu mahnen — das bleibt bei Buchhaltung und Leitung.
 *
 * SEIT DER LINIE „LOT“ wie jede Liste (Protokoll E6): zuerst der
 * Arbeitsstand, „Erledigt“ und „Alle“ als Segmente, eine Suche, Gruppen
 * höchstens zwanzig Zeilen. Auswahl und Suche filtern nur, was schon geladen
 * ist — gelesen wird dieselbe Abfrage wie bisher. Die Zeilen öffnen nichts:
 * eine Ansicht der ganzen Rechnung hatte die Projektleitung hier nie.
 */
export default function RechnungenLesen() {
  const { user } = useAuth();
  const [zeilen, setZeilen] = useState<WithId<RechnungsKopf>[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Die Ansicht steht in der Adresse wie bei der Rechnungsverwaltung (Regel 5).
  const [parameter, setParameter] = useSearchParams();
  /*
    DIE NUMMER AUS „SUCHEN ODER SPRINGEN“ (E91) kommt als `?suche=`, wie in
    der Rechnungsverwaltung — und dann gilt „Alle“: die gesuchte Rechnung ist
    oft längst bezahlt.
  */
  const [suche, setSuche] = useState(() => parameter.get('suche') ?? '');
  useAdressSuche(setSuche);
  const ansicht = parameter.get('ansicht');
  const bereich: Bereich = BEREICHE.some((b) => b.wert === ansicht)
    ? (ansicht as Bereich)
    : parameter.get('suche') ? 'alle' : 'offen';

  // An der Kennung des Betriebs, nicht am Objekt — sonst abonnierte jede neue Identität neu.
  const betrieb = user?.companyId;
  useEffect(() => {
    if (!betrieb) return;
    return subscribeRecentInvoiceKoepfe(
      betrieb,
      200,
      (r) => {
        setZeilen(r);
        // Ein früherer Ladefehler gilt nicht mehr, sobald die Liste wieder da ist (Z10).
        setFehler(null);
      },
      () => setFehler('Die Rechnungen konnten nicht geladen werden.'),
    );
  }, [betrieb]);

  const gezeigt = useMemo(() => {
    const q = suche.trim().toLowerCase();
    return (zeilen ?? []).filter(
      (r) =>
        (bereich === 'alle' || (bereich === 'offen') === imArbeitsstand(r))
        && (!q || [r.invoiceNumber, r.customerName, r.projectNumber, r.weitereBaustellen].some((v) => v?.toLowerCase().includes(q))),
    );
  }, [zeilen, bereich, suche]);

  const zeile = (r: WithId<RechnungsKopf>) => {
    const offen = Math.max(0, (r.totalBrutto ?? 0) - (r.bezahltBetrag ?? 0));
    return (
      <ListRow
        key={r.id}
        title={r.customerName}
        nummer={r.invoiceNumber}
        subtitle={
          /*
            JEDE ANGABE BLEIBT AM STÜCK — wie in der Rechnungsverwaltung (17 J,
            im Browser gefunden): am Handy brach „Baustelle B-“ vom Rest der
            Nummer und „offen €“ vom Betrag. Umbrochen wird nur zwischen den
            Angaben. Der offene Betrag steht, wo er ein anderer ist als der
            Rechnungsbetrag rechts — sonst sagt ihn schon der Stand.
          */
          <Angaben
            teile={[
              datumAT(r.invoiceDate),
              <span key="baustelle" className="whitespace-nowrap">{r.weitereBaustellen ? 'Baustellen' : 'Baustelle'} {baustellenKurz(r)}</span>,
              offen > 0 && offen !== r.totalBrutto && r.paymentStatus !== 'Storniert'
                && <span key="offen" className="whitespace-nowrap">offen {euro(offen)}</span>,
            ]}
          />
        }
        zustand={<StatusBadge status={zahlstandWort(r, todayStr())} />}
        wert={euro(r.totalBrutto ?? 0)}
      />
    );
  };

  return (
    <div className="space-y-3 lg:space-y-5">
      <PageHeader
        ort="Geld"
        title="Rechnungen"
        // Eine Einschränkung, keine Beschreibung — sie bleibt sichtbar.
        auskunft="Die Rechnungen deiner Baustellen — nur lesen."
      />
      <Card buendig>
        <Listenleiste
          reiter={
            <Segmente
              name="Rechnungen zeigen"
              werte={BEREICHE}
              wert={bereich}
              onChange={(w) => {
                const neu = new URLSearchParams(parameter);
                neu.set('ansicht', w);
                setParameter(neu, { replace: true });
              }}
            />
          }
          suche={{ id: 'rechnungen-lesen-suche', wert: suche, onChange: setSuche, platzhalter: 'Nummer, Kunde oder Baustelle' }}
        />
        {fehler ? (
          <ErrorState message={fehler} />
        ) : zeilen === null ? (
          <div className="px-4 pb-4">
            <SkeletonList />
          </div>
        ) : zeilen.length === 0 ? (
          <EmptyState>Zu deinen Baustellen gibt es noch keine Rechnung.</EmptyState>
        ) : gezeigt.length === 0 ? (
          <EmptyState>
            {suche.trim() ? `Keine Rechnung passt zu „${suche.trim()}“.` : 'Keine Rechnung in dieser Auswahl.'}
          </EmptyState>
        ) : (
          rechnungsGruppen(gezeigt, bereich === 'offen', todayStr()).map((g) => (
            <RechnungsGruppe key={`${bereich}-${g.schluessel}`} titel={g.titel} rechnungen={g.rechnungen} zeile={zeile} />
          ))
        )}
      </Card>
    </div>
  );
}
