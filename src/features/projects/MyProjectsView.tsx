import { useEffect, useMemo, useState } from 'react';
import { useAktualisierungsRunde } from '@/lib/aktualisieren';
import { useAuth } from '@/app/AuthContext';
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
import { baustellenTitel } from '@/lib/baustellenTitel';
import { useModul } from '@/lib/useModule';
import { liegenschaftZeile } from '@/features/liegenschaften/liegenschaftText';

/** 'YYYY-MM-DD' -> '27.08.2026'; leer bleibt leer. */
function fmt(d?: string): string {
  if (!d) return '';
  return new Date(`${d}T00:00:00`).toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Baustellen des Mitarbeiters. Bewusst als Karten statt als Liste: vor Ort
 * zählen Ansprechpartner, Telefonnummer und Route — die müssen groß und mit
 * einem Daumen erreichbar sein. In der Linie „Lot“ ruhiger: eine Zeile für
 * Nummer und Zeitraum, Linien statt Kästen in der Karte, keine Marken.
 */
export default function MyProjectsView() {
  const { user } = useAuth();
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
      .catch((e) => setError(e.message))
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
          {active.slice(0, gezeigt).map((p) => (
            <Card
              key={p.id}
              title={baustellenTitel(p)}
            >
              {/*
                DER ZUSTAND AN FESTER STELLE (E72, R11): als Aktion des Kopfs
                stand „Aktiv“ rechts neben einem kurzen Namen und unter einem
                langen. Jetzt immer als erste Zeile unter dem Titel.
              */}
              <p className="mb-2"><StatusBadge status={p.status} /></p>
              {/*
                IN DER REIHENFOLGE, IN DER MAN VOR ORT FRAGT (Linie „Lot“):
                welche Baustelle und wann, wohin und wen anrufen, was zu tun
                ist, und die Pläne dazu. Nummer, Zeitraum und kalkulierte
                Stunden stehen als eine ruhige Zeile unter dem Titel.
              */}
              <p className="mb-meta">
                <span className="nr">{p.projectNumber}</span>
                {(p.startDate || p.endDate) && (
                  <>
                    {' · '}
                    <span>{`${fmt(p.startDate)}${p.endDate ? ` – ${fmt(p.endDate)}` : ''}`}</span>
                  </>
                )}
                {p.estimatedHours ? (
                  <>
                    {' · '}
                    <span>{fmtStunden(p.estimatedHours)} h kalkuliert</span>
                  </>
                ) : null}
              </p>
              {naechsterEinsatz.has(p.projectNumber) && (
                <p className="mt-2 text-fliess font-semibold text-ink-deep">
                  nächster Einsatz {fmt(naechsterEinsatz.get(p.projectNumber))}
                </p>
              )}
              {neuZuPlanen.has(p.projectNumber) && (
                <p className="mt-1 text-meta text-ink-muted">
                  Der Einsatz am {fmt(neuZuPlanen.get(p.projectNumber))} liegt an einem Tag, an dem du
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

              {plaene.zustand === 'bereit' && planeVon(plaene, p.id).length > 0 && (
                <div className="mb-vorort">
                  <p className="section-label">Pläne und Dokumente</p>
                  <PlaeneListe dokumente={planeVon(plaene, p.id)} />
                </div>
              )}
            </Card>
          ))}
          {/* Höchstens 20 Karten, dann „und N weitere“ (Linie „Lot“, Regel 4). */}
          <MehrAnzeigen anzahl={Math.max(0, active.length - gezeigt)} onClick={() => setGezeigt(active.length)} />
        </div>
      )}
    </div>
  );
}
