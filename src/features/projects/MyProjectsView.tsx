import { useEffect, useMemo, useState } from 'react';
import { useAktualisierungsRunde } from '@/lib/aktualisieren';
import { Link } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { canAccess, zusatzrechte } from '@/app/navigation';
import { EinsatzKnoepfe, EinsatzKontakt, EinsatzWegeleiste, useEinsatzWege } from '@/features/assignments/Einsatzaktionen';
import { datumKurz, tagKurz } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { listProjectsByNumbers, listProjectsForEmployee } from '@/lib/db/projects';
import { listUpcomingAssignments } from '@/lib/db/assignments';
import { meineAbwesenheit, type Abwesenheit } from '@/lib/db/vacations';
import { ganztagsWeg } from '@/features/assignments/besetzung';
import { todayStr, fmtStunden } from '@/lib/time';
import type { Project } from '@/types';
import Card from '@/components/Card';
import { AdresseLink, TelefonLink } from '@/components/Kontakt';
import PageHeader from '@/components/PageHeader';
import StatusBadge from '@/components/StatusBadge';
import { MehrAnzeigen } from '@/components/LotBausteine';
import { LoadingState, ErrorState, EmptyState, TeilFehler } from '@/components/States';
import PlaeneListe from './PlaeneListe';
import { planeVon, usePlaene } from './usePlaene';
import VereinbarterUmfang from './VereinbarterUmfang';
import { useLeistungsumfang } from './leistungsumfang';
import { baustellenTitel } from '@/lib/baustellenTitel';
import { useModul } from '@/lib/useModule';
import { liegenschaftZeile } from '@/features/liegenschaften/liegenschaftText';

/**
 * Baustellen des Mitarbeiters. Bewusst als Karten statt als Liste: vor Ort
 * zählen Ansprechpartner, Telefonnummer und Route — die müssen groß und mit
 * einem Daumen erreichbar sein. Am Fuß jeder Karte dieselben Wege wie am
 * Einsatz (D1-C5): Material anfordern, Nachricht, Schein schreiben.
 */
export default function MyProjectsView() {
  const { user, company } = useAuth();
  const wege = useEinsatzWege();
  const scheineAn = useModul('scheine');
  // Der Tag im Einsatzplan ist nur für den ein Ziel, der den Plan auch hat.
  const planAn = !!user && canAccess(user.role, '/my-schedule', company?.modules, zusatzrechte(user, company));
  const liegenschaftenAn = useModul('kunden.liegenschaften');
  const [projects, setProjects] = useState<Project[]>([]);
  /** Baustellennummer -> nächster Einsatztag, für Baustellen aus der Einteilung. */
  const [naechsterEinsatz, setNaechsterEinsatz] = useState<Map<string, string>>(new Map());
  /**
   * Baustellennummer -> Tag eines Einsatzes, der in die eigene Abwesenheit
   * fällt und VOR dem nächsten möglichen liegt (Nachtest 01.10.2026, N6).
   * Der Einsatzplan blendet ihn aus und sagt „das Büro plant ihn neu“ —
   * hier stand er weiter als „nächster Einsatz“.
   */
  const [neuZuPlanen, setNeuZuPlanen] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  /** Höchstens 20 Baustellen auf einmal (Linie „Lot“, Regel 4). */
  const [gezeigt, setGezeigt] = useState(20);
  const [error, setError] = useState<string | null>(null);

  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — die Runde lädt sie neu.
  const runde = useAktualisierungsRunde();
  useEffect(() => {
    if (!user) return;
    /*
      ZWEI WEGE AUF EINE BAUSTELLE: das Team der Baustelle und die Einteilung.

      Bis zum 24.09.2026 zählte nur das Team. Wer von der Projektleitung für
      nächsten Montag eingeteilt wurde, sah die Baustelle unter „Mein
      Einsatzplan“, hier aber „Dir sind aktuell keine Baustellen zugeordnet“
      (Prüflauf L2) — für den Monteur ist „eingeteilt“ und „zugeordnet“
      dasselbe. Jetzt stehen beide da, jede Baustelle einmal.
    */
    const heute = todayStr();
    Promise.all([
      listProjectsForEmployee(user.companyId, user.uid),
      /*
        Wie im Einsatzplan: die EIGENE Abwesenheit bis zum spätesten Einsatz
        (P-2, Durchsicht 23.11.2026) — bisher höchstens 62 Tage über den
        Wochenplan, und ohne „Wochenplan für alle“ gar nicht. Ohne
        Abwesenheiten bleibt alles, wie es war.
      */
      listUpcomingAssignments(user.companyId, user.uid, heute, 200).then(async (einsaetze) => {
        const bis = einsaetze.reduce((m, a) => (a.date > m ? a.date : m), heute);
        const abwesend = await Promise.resolve()
          .then(() => meineAbwesenheit(heute, bis))
          .catch(() => [] as Abwesenheit[]);
        return [einsaetze, abwesend] as const;
      }),
    ])
      .then(async ([team, [einsaetze, abwesend]]) => {
        const naechster = new Map<string, string>();
        const weg = new Map<string, string>();
        for (const a of [...einsaetze].sort((x, y) => x.date.localeCompare(y.date))) {
          if (ganztagsWeg(abwesend, user.uid, a.date)) {
            if (!naechster.has(a.projectNumber) && !weg.has(a.projectNumber)) weg.set(a.projectNumber, a.date);
            continue;
          }
          if (!naechster.has(a.projectNumber)) naechster.set(a.projectNumber, a.date);
        }
        // Eine Baustelle, deren einziger Einsatz in die Abwesenheit fällt, steht trotzdem da.
        for (const n of weg.keys()) if (!naechster.has(n)) naechster.set(n, '');
        const fehlen = [...naechster.keys()].filter(
          (n) => !team.some((p) => p.projectNumber === n),
        );
        const dazu = fehlen.length ? await listProjectsByNumbers(user.companyId, fehlen) : [];
        setNaechsterEinsatz(new Map([...naechster].filter(([, d]) => d)));
        setNeuZuPlanen(weg);
        setProjects([...team, ...dazu]);
      })
      .catch((e: unknown) => setError(grundAus(e, 'Deine Baustellen konnten nicht geladen werden.')))
      .finally(() => setLoading(false));
  }, [user, runde]);

  // Abgeschlossene Baustellen gehören nicht in die Arbeitsliste.
  const active = useMemo(
    () => projects.filter((p) => p.status !== 'Abgeschlossen'),
    [projects],
  );

  /*
    DIE PLÄNE, die das Büro an die Baustelle gehängt hat — in einer Abfrage
    für alle Karten. Ohne Pläne steht dazu nichts da: eine leere Rubrik auf
    jeder Karte wäre Lärm.
  */
  const { stand: plaene, neuLaden: plaeneNeu } = usePlaene(
    user?.companyId,
    active.map((p) => p.id),
  );
  // A-10: was laut Angebot vereinbart ist, ohne Preise.
  const angeboteAn = useModul('angebote');
  const vereinbart = useLeistungsumfang(active.map((p) => p.id), !angeboteAn);

  return (
    <div className="space-y-3 lg:space-y-5">
      <PageHeader title="Meine Baustellen" subtitle="Aus deinem Team und aus deiner Einteilung" />

      {loading ? (
        <Card><LoadingState /></Card>
      ) : error ? (
        <Card><ErrorState message={error} /></Card>
      ) : active.length === 0 ? (
        <Card><EmptyState>Du bist auf keiner laufenden Baustelle und hast keinen kommenden Einsatz. Die Einteilung macht die Projektleitung.</EmptyState></Card>
      ) : (
        <div className="space-y-3 lg:space-y-5">
          {plaene.zustand === 'fehler' && <TeilFehler was="Die Pläne" onRetry={plaeneNeu} />}
          {vereinbart.fehler && <TeilFehler was="Der vereinbarte Umfang" onRetry={vereinbart.neuLaden} />}
          {active.slice(0, gezeigt).map((p) => (
            <Card
              key={p.id}
              title={baustellenTitel(p)}
              // Ein Name ist ein Titel, keine Abschnittszeile: in Versalien las sich „WOHNUNGSEIGENTÜMERGEMEINSCHAFT …“ schwer (V11).
              gliedert
              buendig
            >
              <div className="plan-block">
              {/*
                NUMMER UND ZUSTAND AN FESTER STELLE (E72, R11): immer als erste
                Zeile unter dem Titel, gleich wie lang der Name ist.
              */}
              <p className="mb-2 flex flex-wrap items-center gap-2">
                <span className="zeile-nr">{p.projectNumber}</span>
                <StatusBadge status={p.status} />
              </p>
              {/* Mit Beschriftung (D1-T9): „03.08.2026 · 240 h kalkuliert“ sagte nicht, was an dem Tag ist. */}
              {(p.startDate || p.endDate || !!p.estimatedHours) && (
                <p className="mb-angaben">
                  {(p.startDate || p.endDate) && (
                    <span className="nr">
                      {p.startDate && p.endDate ? 'Zeitraum' : p.startDate ? 'Beginn' : 'Ende'}{' '}
                      <b>{[p.startDate, p.endDate].filter(Boolean).map((d) => datumKurz(d)).join(' – ')}</b>
                    </span>
                  )}{' '}
                  {!!p.estimatedHours && <span className="nr">Kalkuliert <b>{fmtStunden(p.estimatedHours)} Std</b></span>}
                </p>
              )}
              {naechsterEinsatz.has(p.projectNumber) && (
                <p className="mt-2 text-fliess text-ink-deep">
                  {planAn ? (
                    <Link to={`/my-schedule/mein?tag=${naechsterEinsatz.get(p.projectNumber)}`} className="link-weiter -my-2.5 inline-flex min-h-touch items-center">
                      Nächster Einsatz {tagKurz(naechsterEinsatz.get(p.projectNumber))}
                    </Link>
                  ) : `Nächster Einsatz ${tagKurz(naechsterEinsatz.get(p.projectNumber))}`}
                </p>
              )}
              {neuZuPlanen.has(p.projectNumber) && (
                <p className="mt-1 text-meta text-ink-muted">
                  Der Einsatz am {tagKurz(neuZuPlanen.get(p.projectNumber))} liegt an einem Tag, an dem du
                  abwesend bist — das Büro plant ihn neu.
                </p>
              )}

              {/* M02c: Haus und Top als Text, wie die Adresse — wohin genau im Haus. */}
              {liegenschaftenAn && liegenschaftZeile(p) && <p className="mt-2 text-fliess text-ink">{liegenschaftZeile(p)}</p>}
              {/*
                DIE ADRESSE WIE ÜBERALL (E72): als Kontakt mit Symbol, ein Tipp
                öffnet die Navigation. Der gefüllte Balken „Route: …“ je Karte
                machte jede Baustelle zur lautesten Stelle der Seite — bei drei
                Baustellen drei Hauptaktionen.
              */}
              {p.address && (
                <p className="mt-2"><AdresseLink adresse={p.address} /></p>
              )}

              {/* Ansprechpartner: ohne Nummer steht der Monteur vor Ort ohne
                  Kontakt da — deshalb wird ein fehlender Eintrag angemahnt. */}
              <div className="mb-vorort">
                <p className="section-label">Ansprechpartner</p>
                {p.contactName || p.contactPhone ? (
                  <div className="mt-1">
                    {p.contactName && <p className="font-normal text-ink">{p.contactName}</p>}
                    <TelefonLink
                      nummer={p.contactPhone}
                      name={p.contactName}
                      className="mt-1"
                    />
                  </div>
                ) : (
                  <p className="mt-1 text-meta text-warning">Kein Ansprechpartner hinterlegt.</p>
                )}
              </div>

              {/* Zeilenumbrüche bleiben: der Auftragsumfang aus dem Angebot ist oft eine Liste. */}
              {p.description && (
                <div className="mb-vorort">
                  <p className="whitespace-pre-line text-ink">{p.description}</p>
                </div>
              )}

              {vereinbart.umfang.some((u) => u.projekt === p.id) && (
                <div className="mt-4">{/* Ohne `mb-vorort`: der Aufklapper bringt seine Linie selbst mit. */}
                  <VereinbarterUmfang umfang={vereinbart.umfang.filter((u) => u.projekt === p.id)} />
                </div>
              )}

              {plaene.zustand === 'bereit' && planeVon(plaene, p.id).length > 0 && (
                <div className="mb-vorort">
                  <p className="section-label">Pläne und Dokumente</p>
                  <PlaeneListe dokumente={planeVon(plaene, p.id)} />
                </div>
              )}
              {/* Ab dem Tablet in der Form des Einsatzplans; am Handy die Leiste darunter. */}
              <div className="md:mt-3 md:flex md:flex-wrap md:items-center md:gap-x-6">
                <EinsatzKnoepfe projectNumber={p.projectNumber} zeit={false} schein={scheineAn} scheinNurBreit />
                <EinsatzKontakt projectNumber={p.projectNumber} projectId={p.id} wege={wege} wegeNurBreit />
              </div>
              </div>
              <EinsatzWegeleiste projectNumber={p.projectNumber} projectId={p.id} wege={wege} schein={scheineAn} />
            </Card>
          ))}
          {/* Höchstens 20 Karten, dann „und N weitere“ (Linie „Lot“, Regel 4). */}
          <MehrAnzeigen anzahl={Math.max(0, active.length - gezeigt)} onClick={() => setGezeigt(active.length)} />
        </div>
      )}
    </div>
  );
}
