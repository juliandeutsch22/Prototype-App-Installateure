import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import Avatar from '@/components/Avatar';
import Icon from '@/components/Icon';
import OhneUmbruch from '@/components/OhneUmbruch';
import { AbschnittBlock } from './Handlungsbedarf';
import StartKarte from './StartKarte';
import Tagesleiste from './Tagesleiste';
import { TeilFehler } from '@/components/States';
import { useAbTablet } from '@/lib/useAbTablet';
import { abschnitt, JE_ABSCHNITT, type Zeile } from './abschnitte';
import { datumAT } from '@/lib/datum';
import { fehlenText } from '@/features/assignments/besetzung';
import MonatsVorschau from '@/features/assignments/MonatsVorschau';
import { DB_QUELLE, type MonatsQuelle } from '@/features/assignments/monatsQuelle';
import { vorschauInhalt, type ProjektKurz, type TagesDaten } from '@/features/assignments/monatsVorschau';
import { useHandy, useRuestText } from '@/features/assignments/vorschauDaten';
import { bezugText } from '@/features/termine/terminText';
import type { Assignment, Project } from '@/types';
import { ZIEL } from './ziele';
import type { Abwesend } from './laden';
import type { PlanPerson, TagesBaustelle } from './regeln';

/** Was die Vorschau eines Einsatzes von der Startseite braucht (E98). */
export interface EinsatzVorschauGrund {
  betrieb: string;
  /** Die laufenden Baustellen, die die Startseite schon hat — für Adresse und Akte. */
  projekte: Project[];
  namen: { uid: string; name: string }[];
  materialAn: boolean;
  /** Darf die Person die Baustellenakte öffnen? Dann „Baustelle öffnen“. */
  baustelleSichtbar: boolean;
  /** Darf sie einteilen? Dann „Bearbeiten“ — in der Tagesplanung, mit dieser Baustelle gewählt. */
  darfBearbeiten: boolean;
  /** Woher die Vorschau lädt; die Musterseite und Tests geben ihre eigene Quelle. */
  quelle?: MonatsQuelle;
}

interface Offen {
  nummer: string;
  name: string;
  anker: HTMLButtonElement;
  klickX: number | null;
}

/**
 * WER IST WO, AUS SICHT DER LEITUNG (Skizzen 04, 05): wer fehlt und wer wo
 * ist — am Handy als Liste der Baustellen, ab dem Tablet als Tagesleiste
 * (V11). Alles Weitere steht in der Einsatzplanung, Tag heute.
 *
 * EIN EINSATZ ÖFFNET SEINE VORSCHAU (E98, Auftrag 18.11.2026): bis dahin
 * führte jede Zeile auf den Tag der Planung, und dort stand nicht, um welchen
 * Einsatz es ging. Jetzt öffnet sie dasselbe Fenster wie ein Balken im Monat
 * — Zeit, Adresse, Eingeteilte, Aufgabe, Rüstliste, wer fehlt. Geplant wird
 * dort nicht: „Bearbeiten“ führt in die Tagesplanung, die Baustelle schon
 * gewählt (derselbe Weg wie aus der Woche), sonst gäbe es einen zweiten
 * Schreibweg neben dem Formular.
 */
export default function HeuteLeitung({
  heute,
  abwesend,
  tag,
  plan,
  vorschau,
  abwesenheitUnklar = false,
  onErneut,
}: {
  heute: string;
  abwesend: Abwesend[];
  tag: TagesBaustelle[];
  /** Dieselben Einsätze nach Personen, mit Uhrzeit — für die Tagesleiste ab dem Tablet. */
  plan: PlanPerson[];
  /**
   * Die Abwesenheiten kamen nicht (P-5, Durchsicht 23.11.2026): dann steht
   * hier nicht still „niemand fehlt“, sondern der Satz mit „Erneut versuchen“.
   */
  abwesenheitUnklar?: boolean;
  onErneut?: () => void;
  /** Ohne bleiben die Einsätze Verweise auf den Tag (etwa ohne Betrieb). */
  vorschau?: EinsatzVorschauGrund;
}) {
  const imEinsatz = tag.filter((b) => !b.unbesetzt);
  const breit = useAbTablet();
  const [offen, setOffen] = useState<Offen | null>(null);
  const [oeffnungen, setOeffnungen] = useState(0);
  /** Die zuletzt angetippte Zeile — beim Schließen bekommt sie den Fokus zurück. */
  const ausloeser = useRef<HTMLButtonElement | null>(null);

  const oeffnen = useCallback((stand: Offen) => {
    ausloeser.current = stand.anker;
    setOffen(stand);
    setOeffnungen((n) => n + 1);
  }, []);
  const schliessen = useCallback((zurueck: boolean) => {
    setOffen(null);
    const el = ausloeser.current;
    if (zurueck && el?.isConnected) el.focus({ preventScroll: true });
  }, []);

  if (abwesend.length === 0 && imEinsatz.length === 0 && !abwesenheitUnklar) return null;
  const ziel = ZIEL.tag(heute);
  const unbesetztBei = new Map<string, string>();
  for (const b of tag) {
    if (!b.unbesetzt) continue;
    for (const f of b.fehlen) unbesetztBei.set(f.name, b.projectNumber);
  }

  const grund = (a: Abwesend) => a.grund ?? 'abwesend';
  const wieLange = (a: Abwesend) => (unbesetztBei.has(a.name)
    ? `${unbesetztBei.get(a.name)} unbesetzt`
    : a.zeiten ?? (a.bis > heute ? `bis ${datumAT(a.bis)}` : 'heute'));
  const weg = abschnitt(
    'abwesend',
    'Abwesend',
    abwesend.map<Zeile>((a) => ({
      key: `weg-${a.uid}`,
      titel: a.name,
      detail: wieLange(a),
      status: { text: grund(a), ton: a.grund === 'Krank' ? 'warn' : 'abwesend' },
      to: ziel,
    })),
    ziel,
  );

  return (
    <>
      <StartKarte titel="Wer ist wo" anzahl={plan.length} was="im Einsatz" verweis={{ to: ziel, text: 'Einsatzplanung' }}>
        {abwesenheitUnklar && <TeilFehler was="Die Abwesenheiten" onRetry={onErneut} />}
        {breit ? (
          <Tagesleiste
            personen={plan}
            fehlen={abwesend.map((a) => {
              const [von, bis] = a.zeiten?.split('–') ?? [];
              return { uid: a.uid, name: a.name, text: `${grund(a)}, ${wieLange(a)}`, von, bis };
            })}
            ziel={ziel}
            oeffnen={vorschau && ((e, anker, klickX) => oeffnen({ ...e, anker, klickX }))}
          />
        ) : (
          <>
            {weg && <AbschnittBlock a={weg} />}
            {imEinsatz.length > 0 && (
              <section aria-label="Im Einsatz" className="start-gruppe">
                {/* Eine eigene Zeile mit Kopf braucht sie nur neben den Abwesenden. */}
                {weg && (
                  <h3 className="start-abschnitt">
                    {/* Personen, wie im Kopf der Karte — hier stand die Zahl der Baustellen, und „4“ oben widersprach „2“ darunter. */}
                    <span className="achskreis">{plan.length}</span> <span>Im Einsatz</span>
                    <span className="abschnitt-linie" aria-hidden="true" />
                  </h3>
                )}
                <ul>
                  {imEinsatz.slice(0, JE_ABSCHNITT).map((b) => (
                    <li key={b.projectNumber} className="border-t border-line first:border-t-0">
                      <BaustellenZeile b={b} ziel={ziel} oeffnen={vorschau && ((anker, klickX) => oeffnen({ nummer: b.projectNumber, name: b.customerName, anker, klickX }))} />
                    </li>
                  ))}
                </ul>
                {imEinsatz.length > JE_ABSCHNITT && <Link to={ziel} className="start-weiter link-weiter">und {imEinsatz.length - JE_ABSCHNITT} weitere</Link>}
              </section>
            )}
          </>
        )}
      </StartKarte>
      {vorschau && offen && (
        <EinsatzVorschau key={oeffnungen} heute={heute} offen={offen} grund={vorschau} onSchliessen={schliessen} />
      )}
    </>
  );
}

/** So viele Kreise passen am Handy neben einen Namen. */
const KREISE = 3;

/**
 * Am Handy eine Zeile je Baustelle: links der Name, rechts die Leute als
 * Kürzel (V11). Ausgeschrieben stehen sie in der Vorschau, einen Tipp
 * entfernt, und die Vorlesehilfe nennt sie gleich. Wer fehlt, steht im Bild —
 * das ist die Auskunft, wegen der man hier anruft.
 */
function BaustellenZeile({ b, ziel, oeffnen }: {
  b: TagesBaustelle;
  ziel: string;
  oeffnen?: (anker: HTMLButtonElement, klickX: number | null) => void;
}) {
  const mehr = b.namen.length - KREISE;
  const inhalt = (
    <>
      <span className="start-text min-w-0 flex-1">
        <span className="start-titel block font-normal text-ink-deep"><OhneUmbruch text={b.customerName} /></span>
        {b.fehlen.length > 0 && <span className="start-detail mt-0.5 block text-meta text-ink-muted">fehlt: {fehlenText(b.fehlen)}</span>}
      </span>
      <span className="sr-only">{b.namen.join(', ')}</span>
      <span className="start-kreise" aria-hidden="true">
        {b.namen.slice(0, mehr > 0 ? KREISE - 1 : KREISE).map((n) => <Avatar key={n} name={n} size={28} />)}
        {mehr > 0 && <span className="start-kreise-mehr">+{mehr + 1}</span>}
      </span>
      <Icon name="weiter" size={16} className="zeile-pfeil shrink-0" />
    </>
  );
  const klasse = 'start-zeile flex min-h-touch w-full items-center gap-3 text-left hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent-deep';
  if (!oeffnen) return <Link to={ziel} className={klasse}>{inhalt}</Link>;
  return (
    // Ein Klick auf eine andere Zeile wechselt die offene Vorschau, statt sie erst zu schließen (wie die Balken im Monat).
    <button type="button" data-vorschau-ausloeser="" aria-haspopup="dialog" onClick={(e) => oeffnen(e.currentTarget, e.detail > 0 ? e.clientX : null)} className={klasse}>
      {inhalt}
    </button>
  );
}

/**
 * Die Vorschau selbst: lädt den Tag beim Öffnen frisch über dieselben
 * Abfragen wie der Monat (`DB_QUELLE.tag`) — die Startseite hält nur die
 * zusammengefasste Mannschaft, nicht Aufgabe, Zeiten und Termine.
 */
function EinsatzVorschau({
  heute,
  offen,
  grund,
  onSchliessen,
}: {
  heute: string;
  offen: Offen;
  grund: EinsatzVorschauGrund;
  onSchliessen: (zurueck: boolean) => void;
}) {
  const quelle = grund.quelle ?? DB_QUELLE;
  const { betrieb, projekte, namen: belegschaft } = grund;
  const handy = useHandy();
  const navigate = useNavigate();
  const [daten, setDaten] = useState<TagesDaten | 'fehler' | null>(null);
  const [nachgeholt, setNachgeholt] = useState<ProjektKurz | null | undefined>(undefined);

  useEffect(() => {
    let weg = false;
    // Über `Promise.resolve()`: auch ein Fehler beim Aufruf selbst landet im `catch`.
    Promise.resolve()
      .then(() => quelle.tag(betrieb, heute))
      .then((d) => {
        if (!weg) setDaten(d);
      })
      .catch(() => {
        if (!weg) setDaten('fehler');
      });
    return () => {
      weg = true;
    };
  }, [quelle, betrieb, heute]);

  /*
    DIE ADRESSE einer pausierten oder abgeschlossenen Baustelle: die
    Startseite hat nur die laufenden. Wie im Monat über die bestehende
    Abfrage nach Nummern — kommt nichts, steht „–“ statt ewig „…“.
  */
  const bekannt = projekte.find((p) => p.projectNumber === offen.nummer);
  useEffect(() => {
    if (bekannt) return;
    let weg = false;
    Promise.resolve()
      .then(() => quelle.projekte(betrieb, [offen.nummer]))
      .then((liste) => {
        if (!weg) setNachgeholt(liste.find((p) => p.projectNumber === offen.nummer) ?? null);
      })
      .catch(() => {
        if (!weg) setNachgeholt(null);
      });
    return () => {
      weg = true;
    };
  }, [quelle, bekannt, betrieb, offen.nummer]);

  const namen = useMemo(() => new Map(belegschaft.map((u) => [u.uid, u.name])), [belegschaft]);
  const nameVon = useCallback(
    (a: Pick<Assignment, 'userId' | 'userName'>) => namen.get(a.userId) ?? (a.userName?.trim() || 'Unbekannt'),
    [namen],
  );
  const projektVon = useCallback(
    (nummer: string): ProjektKurz | null | undefined => (nummer === offen.nummer ? (bekannt ?? nachgeholt) : projekte.find((p) => p.projectNumber === nummer)),
    [offen.nummer, bekannt, nachgeholt, projekte],
  );
  const ziel = useMemo(() => ({ art: 'baustelle' as const, nummer: offen.nummer, name: offen.name, tag: heute }), [offen.nummer, offen.name, heute]);
  const inhalt = useMemo(() => {
    if (!daten) return null;
    if (daten === 'fehler') {
      return {
        ...vorschauInhalt(ziel, { einsaetze: [], urlaube: [], termine: [], zu: null, zuFuer: () => false }, projektVon, nameVon, bezugText, belegschaft),
        frei: 'Dieser Tag konnte nicht geladen werden.',
      };
    }
    return vorschauInhalt(ziel, daten, projektVon, nameVon, bezugText, belegschaft);
  }, [daten, ziel, projektVon, nameVon, belegschaft]);
  const ruest = useRuestText(heute, grund.materialAn, betrieb, quelle);

  return createPortal(
    <MonatsVorschau
      ziel={ziel}
      inhalt={inhalt}
      ruest={ruest}
      imMonat
      handy={handy}
      anker={offen.anker}
      klickX={offen.klickX}
      darfTermine={false}
      baustelleSichtbar={grund.baustelleSichtbar}
      onSchliessen={onSchliessen}
      onEinsatz={
        grund.darfBearbeiten
          ? (start) => navigate('/assignments/tag', { state: { datum: start.datum, projectNumber: start.projectNumber } })
          : undefined
      }
    />,
    document.body,
  );
}
