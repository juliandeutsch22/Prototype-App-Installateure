import { useEffect, useState, type ComponentProps } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { listEingaenge, zaehleOffeneEingaenge, type EingangZeiger } from '@/lib/db/auftragseingaenge';
import { darfEingangErfassen } from '@/lib/permissions';
import { useModul } from '@/lib/useModule';
import type { Auftragseingang, EingangStand } from '@/types';
import PageHeader from '@/components/PageHeader';
import Card from '@/components/Card';
import Angaben from '@/components/Angaben';
import Button from '@/components/Button';
import { List, ListRow } from '@/components/ListRow';
import { Zustand } from '@/components/Badge';
import { Listenleiste, MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { bekannt } from '@/features/dashboard/start/ziele';
import EingangFormular from './EingangFormular';
import { neuFuerLaden, neuFuerLesen, ohneNeuFuer, zurueckZurAkte, type NeuFuer } from '@/features/customers/neuFuer';
import { QUELLE_TEXT, STAENDE, STAND_TEXT, kundeText, wannKurz, zustandVon } from './eingangText';

/**
 * DER AUFTRAGSEINGANG (M02b, A03/A11): was hereinkam, bevor es Baustelle
 * oder Angebot wird.
 *
 * - Drei Reiter (offen, übernommen, abgelehnt), in der Adresse (`?stand=`),
 *   dazu die Suche über Nummer, Kunde, Ort, Anliegen und die Nummer des
 *   Auftraggebers (`?suche=`) — gesucht auf dem Server, über den ganzen
 *   Bestand.
 * - Offen: Notfall und dringend zuerst, dann der älteste — er wartet am
 *   längsten. Übernommen und abgelehnt: der jüngste zuerst.
 * - Seitenweise vom Server; „Weitere anzeigen“ holt die nächste Seite. Die
 *   Zahl der offenen steht am Reiter, gezählt auf dem Server.
 * - Die ganze Zeile öffnet den Eingang auf seiner Seite (eine Adresse, auf
 *   die Baustelle, Angebot und Kunde verweisen).
 */
export default function EingaengeView() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [parameter, setParameter] = useSearchParams();
  const stand: EingangStand = bekannt(STAENDE, parameter.get('stand')) ?? 'offen';
  const suche = parameter.get('suche') ?? '';
  const [eingabe, setEingabe] = useState(suche);

  const [zeilen, setZeilen] = useState<Auftragseingang[] | null>(null);
  const [weiter, setWeiter] = useState<EingangZeiger | null>(null);
  const [offenZahl, setOffenZahl] = useState<number | undefined>(undefined);
  const [fehler, setFehler] = useState(false);
  const [mehrLaeuft, setMehrLaeuft] = useState(false);
  const [mehrFehler, setMehrFehler] = useState(false);
  const [versuch, setVersuch] = useState(0);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(() => setVersuch((v) => v + 1));
  /*
    DAS FENSTER „NEUER EINGANG“ lebt je Öffnen (`nr`): Zeitpunkt und
    Vorbelegung gelten ab dann. `fuer` ist die Akte, aus der es kam — dorthin
    führt das Schließen zurück (D2-I3).
  */
  const [neu, setNeu] = useState<{ nr: number; offen: boolean; vorbelegt?: ComponentProps<typeof EingangFormular>['vorbelegt']; fuer?: NeuFuer } | null>(null);
  const oeffnen = (mehr: Pick<NonNullable<typeof neu>, 'vorbelegt' | 'fuer'> = {}) => setNeu((alt) => ({ nr: (alt?.nr ?? 0) + 1, offen: true, ...mehr }));
  const liegenschaftenAn = useModul('kunden.liegenschaften');

  const companyId = user?.companyId;

  /*
    AUS DER KUNDEN- ODER LIEGENSCHAFTSAKTE (V3): „Neuer Eingang“ mit Kunde,
    Ort und Liegenschaft vorbelegt — ohne zweite Kundensuche.
  */
  const neuFuer = neuFuerLesen(parameter);
  const neuFuerSchluessel = neuFuer ? JSON.stringify(neuFuer) : null;
  useEffect(() => {
    if (!neuFuer || !companyId || !user) return;
    let weg = false;
    void (async () => {
      const v = await neuFuerLaden(companyId, neuFuer);
      if (weg) return;
      if (darfEingangErfassen(user.role)) {
        oeffnen({
          fuer: neuFuer,
          vorbelegt: { kunde: v.kunde, ort: v.ort, ...(v.liegenschaft ? { liegenschaft: v.liegenschaft, topId: neuFuer.top ?? '' } : {}) },
        });
      }
      setParameter(ohneNeuFuer(parameter), { replace: true });
    })();
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neuFuerSchluessel, companyId]);

  // Getippt wird sofort, gesucht nach einer kurzen Pause — und die Suche steht in der Adresse.
  useEffect(() => {
    if (eingabe === suche) return;
    const t = setTimeout(() => {
      setParameter((alt) => {
        const p = new URLSearchParams(alt);
        if (eingabe.trim()) p.set('suche', eingabe.trim());
        else p.delete('suche');
        return p;
      }, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [eingabe, suche, setParameter]);

  useEffect(() => {
    if (!companyId) return;
    let weg = false;
    setZeilen(null);
    setFehler(false);
    setMehrFehler(false);
    void Promise.all([listEingaenge(companyId, { stand, suche }), zaehleOffeneEingaenge(companyId)])
      .then(([seite, zahl]) => {
        if (weg) return;
        setZeilen(seite.zeilen);
        setWeiter(seite.weiter);
        setOffenZahl(zahl.offen);
      })
      .catch(() => { if (!weg) setFehler(true); });
    return () => { weg = true; };
  }, [companyId, stand, suche, versuch]);

  if (!user || !companyId) return null;
  const darfErfassen = darfEingangErfassen(user.role);

  function reiter(w: EingangStand) {
    setParameter((alt) => {
      const p = new URLSearchParams(alt);
      if (w === 'offen') p.delete('stand');
      else p.set('stand', w);
      return p;
    });
  }

  async function mehr() {
    if (!companyId || !weiter) return;
    setMehrLaeuft(true);
    setMehrFehler(false);
    try {
      const seite = await listEingaenge(companyId, { stand, suche, nach: weiter });
      setZeilen((alt) => [...(alt ?? []), ...seite.zeilen]);
      setWeiter(seite.weiter);
    } catch {
      setMehrFehler(true);
    } finally {
      setMehrLaeuft(false);
    }
  }

  const zeile = (e: Auftragseingang) => {
    /*
      DER STAND STEHT AM REITER, nicht noch einmal an jeder Zeile: hier nur,
      was unter den offenen zuerst dran ist (Notfall, dringend).
    */
    const eilig = e.stand === 'offen' && e.dringlichkeit !== 'normal' ? zustandVon(e) : null;
    return (
      <ListRow
        key={e.id}
        gestapelt
        to={`/eingaenge/${e.id}`}
        title={kundeText(e)}
        nummer={e.nummer}
        zustand={eilig && <Zustand stand={eilig.stand}>{eilig.text}</Zustand>}
        /*
          Zuerst, worum es geht — gekürzt, ganz steht es auf der Seite des
          Eingangs; darunter, wo es ist (D2-T3). Woher er kam, entscheidet hier
          nichts und steht nur dort — außer mit einer Nummer des Auftraggebers:
          nach der wird gesucht, also muss der Treffer sie zeigen.
        */
        subtitle={(
          <>
            <span className="eingang-anliegen">{e.anliegen.trim().split('\n')[0]}</span>{' '}
            <span className="block"><Angaben teile={[e.ort?.trim(), e.auftraggeberNummer?.trim() && `${QUELLE_TEXT[e.quelle]} ${e.auftraggeberNummer.trim()}`]} /></span>
          </>
        )}
        wert={<time dateTime={new Date(e.eingegangenAm).toISOString()}>{wannKurz(e.eingegangenAm)}</time>}
        pfeil
      />
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Auftragseingang"
        subtitle="Anfragen und Aufträge, bevor sie Baustelle oder Angebot werden"
        hilfe={
          <>
            Ein Eingang hält fest, was am Telefon, per E-Mail, von der Hausverwaltung oder der
            Versicherung hereinkommt — mit der Auftrags- bzw. Schadensnummer des Auftraggebers.
            Offen bleibt er, bis die Führung daraus eine Baustelle oder ein Angebot macht oder
            jemand im Büro ihn mit Grund ablehnt. Notfälle und dringende stehen oben. Einen Import
            aus den Portalen der Auftraggeber gibt es nicht: dafür fehlen deren Formate.
          </>
        }
        action={darfErfassen ? <Button onClick={() => oeffnen()}>Neuer Eingang</Button> : undefined}
      />

      {/* Ohne Blattkopf: welcher Stand hier steht, sagt der Filter — „Offen“ stand sonst zweimal untereinander. */}
      <Card buendig>
        <Listenleiste
          reiter={(
            <Segmente
              name="Stand"
              werte={STAENDE.map((w) => ({ wert: w, text: STAND_TEXT[w], ...(w === 'offen' && offenZahl !== undefined ? { anzahl: offenZahl } : {}) }))}
              wert={stand}
              onChange={reiter}
            />
          )}
          suche={{
            id: 'eingang-suche',
            wert: eingabe,
            onChange: setEingabe,
            platzhalter: 'Nummer, Kunde, Ort, Anliegen',
            name: 'Eingänge suchen',
          }}
        />
        {fehler && (
          <div className="px-4 pb-4">
            <ErrorState message="Die Eingänge konnten nicht geladen werden." onRetry={() => setVersuch((v) => v + 1)} />
          </div>
        )}
        {!fehler && zeilen === null && <SkeletonList rows={4} />}
        {!fehler && zeilen && zeilen.length === 0 && (
          <EmptyState titel={suche ? 'Nichts gefunden' : stand === 'offen' ? 'Kein offener Eingang' : `Kein Eingang „${STAND_TEXT[stand]}“`}>
            {suche ? `Kein Eingang passt zu „${suche}“.` : stand === 'offen' && darfErfassen ? 'Was hereinkommt, mit „Neuer Eingang“ festhalten.' : 'Hier steht noch nichts.'}
          </EmptyState>
        )}
        {!fehler && zeilen && zeilen.length > 0 && (
          <>
            <div className="eingang-liste" role="group" aria-label={`${STAND_TEXT[stand]}e Eingänge`}><List>{zeilen.map(zeile)}</List></div>
            {weiter && <MehrAnzeigen anzahl={null} laedt={mehrLaeuft} onClick={() => void mehr()} />}
            {mehrFehler && (
              <div className="px-4 pb-4">
                <ErrorState message="Weitere Eingänge konnten nicht geladen werden." onRetry={() => void mehr()} />
              </div>
            )}
          </>
        )}
      </Card>

      {neu && (
        <EingangFormular
          key={neu.nr}
          offen={neu.offen}
          companyId={companyId}
          mitLiegenschaft={liegenschaftenAn}
          vorbelegt={neu.vorbelegt}
          onGespeichert={(id) => {
            setNeu({ ...neu, offen: false });
            navigate(`/eingaenge/${id}`);
          }}
          onSchliessen={() => {
            setNeu({ ...neu, offen: false });
            if (neu.fuer) zurueckZurAkte(navigate, neu.fuer);
          }}
        />
      )}
    </div>
  );
}
