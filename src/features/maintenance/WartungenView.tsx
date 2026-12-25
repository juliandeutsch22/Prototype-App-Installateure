import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Fensteraktionen from '@/components/Fensteraktionen';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import Adressfilter from '@/components/Adressfilter';
import { useAuth } from '@/app/AuthContext';
import {
  listWartungen,
  searchWartungen,
  deleteWartung,
  wartungErledigt,
  getWartung,
  wartungEinplanen,
} from '@/lib/db/wartungen';
import { akteZu, neuFuerLaden, neuFuerLesen, ohneNeuFuer, zurueckZurAkte, type NeuFuer, type NeuFuerDaten } from '@/features/customers/neuFuer';
import { naechsterSchritt } from '@/features/projects/naechsterSchritt';
import WartungFormular from './WartungFormular';
import WartungVerlauf from './WartungVerlauf';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import { listProjectsByNumbers, listRecentProjects } from '@/lib/db/projects';
import { praefixeVon } from '@/lib/praefixe';
import { useBaustellenVorschlag } from '@/features/projects/useBaustellenVorschlag';
import { isGF } from '@/lib/permissions';
import { todayStr } from '@/lib/time';
import { useModul } from '@/lib/useModule';
import { useNeuAusAdresse } from '@/lib/useNeuAusAdresse';
import { liegenschaftZeile } from '@/features/liegenschaften/liegenschaftText';
import type { Project, Wartung } from '@/types';
import type { WithId } from '@/lib/db/core';
import {
  beurteile,
  nachFaelligkeit,
  naechsterTermin,
  INTERVALLE,
  VORLAUF_TAGE,
  wartungsTagFehler,
  type Dringlichkeit,
} from './wartungsplan';
import {
  nummerFrei,
} from './wartungBaustelle';
import Card from '@/components/Card';
import BaustellenSuche from '@/components/BaustellenSuche';
import Button from '@/components/Button';
import { Zustand, type Stand } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import { Hinweislinie } from '@/components/Planlinie';
import Abschnitt from '@/components/Abschnitt';
import BottomSheet from '@/components/BottomSheet';
import InfoHint from '@/components/InfoHint';
import { Listenleiste, MehrAnzeigen, Segmente, type LotPunkt } from '@/components/LotBausteine';
import Nachladen from '@/components/Nachladen';
import ConfirmDialog from '@/components/ConfirmDialog';
import {
  InputField,
  SelectField,
  FormGrid,
} from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import Angaben from '@/components/Angaben';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { useSchreibtisch } from '@/lib/useSchreibtisch';
import { euro } from '@/lib/betrag';
import { BearbeitenKnopf } from '@/components/Symbolknoepfe';
import '@/styles/ansicht-wartungen.css';

/** Der Stand in einem Wort oder Satz ohne Punkt; eine ruhende Vereinbarung heißt nur so. */
const standText = (u: { stand: Dringlichkeit; text: string }) => (u.stand === 'ruht' ? 'Ruht' : u.text);

/*
  DIE LISTE IST DER AUFRUF, NICHT DIE ZEILE. „Überfällig" sagt, WO eine
  Wartung steht; dass sie zu tun ist, sagt die Ansicht, in der sie steht.
  Stünde beides als gefüllte Pille da, riefe die Liste zweimal dasselbe.
*/
const STAND: Record<Dringlichkeit, Stand> = {
  'überfällig': 'schlecht',
  'fällig': 'achtung',
  // Später heißt: der nächste Termin kommt (Planlinie: Raute).
  'später': 'geplant',
  ruht: 'storniert',
  unklar: 'offen',
};

/** Hersteller, Typ, Seriennummer und Baujahr in einer Zeile — was davon da ist. */
function anlagendaten(w: Pick<Wartung, 'hersteller' | 'typ' | 'seriennummer' | 'baujahr'>): string {
  return [
    [w.hersteller, w.typ].filter(Boolean).join(' '),
    w.seriennummer ? `SN ${w.seriennummer}` : '',
    w.baujahr ? `Bj. ${w.baujahr}` : '',
  ].filter(Boolean).join(', ');
}

/** Was gerade erledigt eingetragen wird. */
interface Erledigung {
  wartung: WithId<Wartung>;
  datum: string;
  intervall: number;
  /** Die Baustelle der Wartung; `null` = keine. */
  baustelle: WithId<Project> | null;
  /** Ohne Baustelle zeigt der Dialog die Suche erst auf Wunsch — er bleibt kurz und springt nicht nach. */
  suchen: boolean;
}

/** Die eingeplante Baustelle steht schon da: niemand soll eine Nummer abtippen, die die App kennt. */
function erledigungFuer(w: WithId<Wartung>, datum: string): Erledigung {
  const nummer = w.offeneBaustelle;
  return {
    wartung: w,
    datum,
    intervall: w.intervallMonate,
    // Nummer und Kunde genügen dem Feld zum Anzeigen; eingetragen wird die Nummer.
    baustelle: nummer
      ? { id: nummer, companyId: w.companyId, projectNumber: nummer, customerName: w.customerName, status: 'Aktiv' } as WithId<Project>
      : null,
    suchen: false,
  };
}

/** Die Baustelle, die gerade aus einer Wartung entstehen soll. */
interface Einplanung {
  wartung: WithId<Wartung>;
  nummer: string;
  /** Der Vorschlag, wie er ins Feld kam — bleibt er stehen, vergibt der Zähler. */
  vorschlag: string;
  /** Ohne Verbindung gerechnet (Jahr vom Gerät) — dann nur ein Beispiel. */
  beispiel: boolean;
}

/**
 * Wiederkehrende Wartungen.
 *
 * DER GANZE ABLAUF, nicht die Liste allein: erfassen, sehen was fällig wird,
 * erledigt eintragen — und mit dem Eintragen rückt der nächste Termin nach.
 * Ohne den letzten Schritt wäre das hier nach einem Jahr eine Sammlung roter
 * Zeilen, die niemand mehr ansieht, und die Vereinbarung wäre dieselbe
 * Karteileiche wie vorher im Kalender.
 *
 * Zwei Abschnitte, und die Reihenfolge ist die Aussage: oben steht, was zu
 * tun ist, darunter der Bestand. Wer die Seite öffnet, will nicht
 * dreihundert Vereinbarungen sehen, sondern die vier, die anstehen.
 */
/**
 * Wie viele Wartungsvereinbarungen auf einmal geholt werden.
 *
 * Zweihundert reichen für einen Betrieb mit ein paar Jahren Bestand; wer mehr
 * führt, lädt nach. Die Zahl ist bewusst kleiner als der Bestand sein kann —
 * die Antwort auf „was steht an" steht ohnehin oben und rechnet über das
 * Geladene hinaus nicht anders.
 */
const WARTUNGEN_JE_SEITE = 200;

/*
  DER ARBEITSSTAND IST DER STANDARD (Linie „Lot“, Regel 4): „Steht an“ —
  überfällig, fällig, ohne Termin. Der ganze Bestand steht unter „Alle“, die
  Wahl in der Adresse. Vorher standen beide als Karten untereinander, und
  jede fällige Wartung zweimal auf der Seite.
*/
type Ansicht = 'anstehend' | 'alle';
const ANSICHTEN: readonly { wert: Ansicht; text: string }[] = [
  { wert: 'anstehend', text: 'Steht an' },
  { wert: 'alle', text: 'Alle' },
];

/** Höchstens so viele Zeilen je Gruppe, dann „und N weitere“ (Linie „Lot“, Regel 4). */
const GRUPPE_HOECHSTENS = 20;

/** Eine Gruppe der Liste: Abschnittszeile mit Anzahl, höchstens 20 Zeilen, dann „und N weitere“. */
function Gruppe<T>({ titel, zeilen, zeile, alle, onAlle }: {
  titel: string; zeilen: T[]; zeile: (t: T) => ReactNode; alle: boolean; onAlle: () => void;
}) {
  const gezeigt = alle ? zeilen : zeilen.slice(0, GRUPPE_HOECHSTENS);
  return (
    <Abschnitt titel={titel} anzahl={zeilen.length}>
      <List>{gezeigt.map(zeile)}</List>
      <MehrAnzeigen anzahl={zeilen.length - gezeigt.length} onClick={onAlle} />
    </Abschnitt>
  );
}

export default function WartungenView() {
  const { user, company, einblick } = useAuth();
  const vorsaetze = praefixeVon(company);
  const toast = useToast();
  const navigate = useNavigate();
  /*
    SUCHE IN DER ADRESSE, GEMERKTER STAND (L8, 17.11.2026) — das Muster der
    Baustellen: zurück aus einer Akte steht die Liste sofort so da, wie sie
    verlassen wurde; frisch geholt wird im Hintergrund.
  */
  const [adresse, setAdresse] = useSearchParams();
  const { anfang: gemerkt, merken } = useGemerkt<{ wartungen: WithId<Wartung>[]; nummern: string[] }>(
    user ? speicherSchluessel('wartungsliste', user) : null,
  );
  /** Der erste Lauf mit gemerktem Stand lädt im Hintergrund, ohne Platzhalter. */
  const stillLaden = useRef(gemerkt?.wartungen !== undefined);
  const [wartungen, setWartungen] = useState<WithId<Wartung>[]>(() => gemerkt?.wartungen ?? []);
  const [loading, setLoading] = useState(() => gemerkt?.wartungen === undefined);
  const [error, setError] = useState<string | null>(null);
  const [suche, setSucheFeld] = useState(() => adresse.get('suche') ?? '');
  const setSuche = (text: string) => {
    setSucheFeld(text);
    setAdresse((alt) => {
      const p = new URLSearchParams(alt);
      if (text.trim()) p.set('suche', text);
      else p.delete('suche');
      return p;
    }, { replace: true });
  };
  /*
    DAS FORMULAR lebt je Öffnen (`nr`): der Stand vom Öffnen gilt, bis es zugeht.
    `fuer` ist die Akte, aus der „Neue Wartung“ kam — dorthin führt das Schließen zurück (D2-I3).
  */
  const [formular, setFormular] = useState<{
    nr: number; offen: boolean; wartung?: WithId<Wartung>; vorbelegt?: NeuFuerDaten & { topId: string }; fuer?: NeuFuer;
  } | null>(null);
  const formOeffnen = (wartung?: WithId<Wartung>, mehr: { vorbelegt?: NeuFuerDaten & { topId: string }; fuer?: NeuFuer } = {}) =>
    setFormular((alt) => ({ nr: (alt?.nr ?? 0) + 1, offen: true, wartung, ...mehr }));
  const formSchliessen = () => setFormular((f) => f && { ...f, offen: false });
  /** Liegenschaft und Top der Wartung (M02c) — nur mit der Unterfähigkeit. */
  const liegenschaftenAn = useModul('kunden.liegenschaften');
  const [speichert, setSpeichert] = useState(false);
  const [erledigung, setErledigung] = useState<Erledigung | null>(null);
  const [einplanung, setEinplanung] = useState<Einplanung | null>(null);
  /*
    Die vorhandenen Projektnummern — für den Vorschlag UND für die Prüfung,
    ob die Nummer noch frei ist. Zwei Baustellen mit derselben Nummer wären
    der teuerste Fehler dieser Kette, weil Zeiten, Scheine und Rechnungen an
    der Nummer hängen und nicht an der Dokument-ID.
  */
  const [nummern, setNummern] = useState<string[]>(() => gemerkt?.nummern ?? []);
  // Das Jahr vom Server, wie die Vergabe (Befund aus G12); ohne Verbindung das des Geräts.
  const baustellenVorschlag = useBaustellenVorschlag(nummern, vorsaetze.baustelle);
  /*
    Wie weit der Bestand geladen ist. Vorher stand hier die Voreinstellung der
    Abfrage — fünfhundert —, und ein Betrieb mit mehr Vereinbarungen verlor
    die späteren Termine lautlos. Ausgerechnet bei Wartungen ist das teuer:
    eine Vereinbarung, die niemand sieht, wird nicht ausgeführt.
  */
  const [grenze, setGrenze] = useState(WARTUNGEN_JE_SEITE);
  /** Welche Gruppen ganz gezeigt sind — die übrigen enden nach 20 Zeilen. */
  const [aufgeklappt, setAufgeklappt] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<WithId<Wartung> | null>(null);

  const darfAendern = user ? isGF(user.role) : false;
  // „Neue Wartung“ aus „Suchen oder springen“ (F15): `?neu` öffnet das Formular — nur, wo der Knopf steht.
  useNeuAusAdresse(() => formOeffnen(), darfAendern);
  const heute = todayStr();
  const breit = useSchreibtisch();
  /** „Fällig, ohne Baustelle“ aus der Adresse — von der Startseite (Nachtest 01.10.2026). */
  const nurOhneBaustelle = adresse.get('filter') === 'faellig-ohne-baustelle';
  const ansicht: Ansicht = adresse.get('ansicht') === 'alle' ? 'alle' : 'anstehend';
  function ansichtWaehlen(neu: Ansicht) {
    // Den Filter von der Startseite lässt die Wahl stehen; „Alle zeigen“ nimmt ihn weg.
    setAdresse((alt) => {
      const p = new URLSearchParams(alt);
      if (neu === 'anstehend') p.delete('ansicht');
      else p.set('ansicht', neu);
      return p;
    }, { replace: true });
  }
  /** Welche Vereinbarung im Seitenfenster steht — die Kennung, damit nach dem Neuladen der frische Stand gilt. */
  const [einzelheitenId, setEinzelheitenId] = useState<string | null>(null);

  const companyId = user?.companyId;

  /*
    VON DER STARTSEITE (A9): `/wartungen?erledigt=<id>&am=<tag>` öffnet
    „Erledigt“ dieser Wartung mit dem vorgeschlagenen Tag (Schein oder Ende
    der Baustelle). Eingetragen wird erst mit „Eintragen“ — der Tag des
    Scheins muss nicht der Tag der Wartung sein. Die Parameter gehen danach
    weg, sonst öffnete jedes Neuladen den Dialog wieder.
  */
  const erledigtId = adresse.get('erledigt');
  const erledigtAm = adresse.get('am');
  useEffect(() => {
    if (!erledigtId || !companyId) return;
    let weg = false;
    void (async () => {
      try {
        const w = await getWartung(companyId, erledigtId);
        if (weg) return;
        if (!w) toast.error('Diese Wartung gibt es nicht (mehr).');
        else if (darfAendern) {
          setErledigung(erledigungFuer(w, erledigtAm && /^\d{4}-\d{2}-\d{2}$/.test(erledigtAm) && erledigtAm <= heute ? erledigtAm : heute));
        }
      } catch (e) {
        if (!weg) toast.error(grundAus(e, 'Die Wartung konnte nicht geladen werden.'));
      }
      if (weg) return;
      const rest = new URLSearchParams(adresse);
      rest.delete('erledigt');
      rest.delete('am');
      setAdresse(rest, { replace: true });
    })();
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [erledigtId, companyId]);

  useEffect(() => {
    if (!companyId) return;
    let weg = false;
    if (stillLaden.current) stillLaden.current = false;
    else setLoading(true);
    void (async () => {
      try {
        const [w, p] = await Promise.all([
          listWartungen(companyId, grenze),
          /*
            Nur für den Nummernvorschlag. Scheitert es — etwa weil eine Rolle
            die Baustellen nicht lesen darf —, bleibt die Liste leer und der
            Vorschlag beginnt beim ersten des Jahres. Die ganze Wartungsliste
            deswegen scheitern zu lassen, wäre die falsche Reihenfolge.
          */
          listRecentProjects(companyId, 300).catch(() => []),
        ]);
        if (weg) return;
        setWartungen(w);
        setNummern(p.map((x) => x.projectNumber));
        setError(null);
        // Gemerkt nur die erste Seite — „weitere laden“ beginnt beim nächsten Besuch wieder oben.
        if (grenze === WARTUNGEN_JE_SEITE) merken({ wartungen: w, nummern: p.map((x) => x.projectNumber) });
      } catch (e) {
        if (!weg) setError(grundAus(e, 'Die Wartungen konnten nicht geladen werden.'));
      } finally {
        if (!weg) setLoading(false);
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, grenze, merken]);

  const neuLaden = async () => {
    if (!companyId) return;
    const w = await listWartungen(companyId, grenze);
    setWartungen(w);
    if (grenze === WARTUNGEN_JE_SEITE) merken({ wartungen: w });
  };
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(neuLaden);

  /*
    GESUCHT WIRD SERVERSEITIG — und zwar NEBEN der geladenen Liste, nicht
    statt ihrer.

    Die geladene Liste `wartungen` bleibt stehen, solange gesucht wird: leert
    jemand das Suchfeld, ist sie sofort wieder da, ohne neue Abfrage. Die
    Suche ist eine zweite Abfrage über den ganzen Bestand und findet auch
    mitten im Wort. Seit der Linie „Lot“ wirkt sie in der gewählten Ansicht —
    „Steht an“ zeigt dann die anstehenden Treffer, das Suchfeld daneben sagt,
    warum die Liste kürzer ist.
  */
  const [gesucht, setGesucht] = useState<WithId<Wartung>[]>([]);
  const [suchtGerade, setSuchtGerade] = useState(false);
  const [suchFehler, setSuchFehler] = useState(false);
  const [suchVersuch, setSuchVersuch] = useState(0);

  useEffect(() => {
    if (!companyId) return;
    const begriff = suche.trim();
    setSuchFehler(false);
    if (!begriff) {
      setGesucht([]);
      setSuchtGerade(false);
      return;
    }
    let weg = false;
    setSuchtGerade(true);
    // Dreihundert Millisekunden: die Pause, nach der jemand aufgehört hat zu
    // tippen. Ohne sie stünden zwanzig Abfragen gleichzeitig in der Leitung.
    const verzoegert = setTimeout(() => {
      void searchWartungen(companyId, begriff, grenze)
        .then((treffer) => {
          if (!weg) setGesucht(treffer);
        })
        .catch(() => {
          if (!weg) { setGesucht([]); setSuchFehler(true); }
        })
        .finally(() => {
          if (!weg) setSuchtGerade(false);
        });
    }, 300);
    return () => {
      weg = true;
      clearTimeout(verzoegert);
    };
  }, [companyId, suche, grenze, suchVersuch]);

  const gefiltert = useMemo(
    () => (suche.trim() ? gesucht : wartungen),
    [wartungen, gesucht, suche],
  );

  /**
   * Anstehend heisst überfällig, fällig binnen Vorlauf — und ohne Termin.
   *
   * Der letzte Fall gehört dazu, weil eine Vereinbarung ohne brauchbares
   * Datum sonst im Bestand verschwindet. Sie ist der einzige Eintrag, der
   * eine Eingabe braucht, und der einzige, den niemand vermisst.
   *
   * SEIT DER LINIE „LOT“ GILT DIE SUCHE AUCH HIER: „Steht an“ und „Alle“
   * sind zwei Ansichten derselben Liste, und eine Suche, die in der einen
   * wirkt und in der anderen nicht, wäre ein Rätsel. Ohne Suchbegriff ist
   * die Grundlage wie bisher das Geladene.
   */
  const stehtAn = useCallback(
    (w: WithId<Wartung>) => {
      const s = beurteile(w, heute).stand;
      if (nurOhneBaustelle) return (s === 'überfällig' || s === 'fällig') && !w.offeneBaustelle;
      return s === 'überfällig' || s === 'fällig' || s === 'unklar';
    },
    [heute, nurOhneBaustelle],
  );
  const anstehend = useMemo(() => gefiltert.filter(stehtAn).sort(nachFaelligkeit), [gefiltert, stehtAn]);

  /*
    DIE ZAHL AM REITER „STEHT AN“ (Design-Entwurf, Punkt 2) zählt Handlungs-
    bedarf (Protokoll 7.7) — und nur, wenn der ganze Bestand geladen ist.
    Kommt die Liste an ihre Grenze, könnte hinter ihr noch Fälliges liegen;
    eine Zahl aus dem Geladenen wäre dann zu klein, ohne es zu sagen. Die
    Suche ändert die Zahl nicht: sie sagt, was ansteht, nicht was passt.
  */
  const anstehendGesamt = wartungen.length < grenze ? wartungen.filter(stehtAn).length : undefined;
  const ansichten = ANSICHTEN.map((a) => (a.wert === 'anstehend' ? { ...a, anzahl: anstehendGesamt } : a));

  /*
    AUS DER KUNDEN- ODER LIEGENSCHAFTSAKTE (V3): „Neue Wartung“ mit Kunde,
    Standort und Liegenschaft vorbelegt — ohne zweite Kundensuche.
  */
  const neuFuer = neuFuerLesen(adresse);
  const neuFuerSchluessel = neuFuer ? JSON.stringify(neuFuer) : null;
  useEffect(() => {
    if (!neuFuer || !companyId) return;
    let weg = false;
    void (async () => {
      const v = await neuFuerLaden(companyId, neuFuer);
      if (weg) return;
      if (darfAendern) {
        formOeffnen(undefined, { fuer: neuFuer, vorbelegt: { ...v, topId: neuFuer.top ?? '' } });
      }
      setAdresse(ohneNeuFuer(adresse), { replace: true });
    })();
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neuFuerSchluessel, companyId]);

  const einplanenSpeichern = async () => {
    if (!einplanung || !companyId) return;
    let nummer = einplanung.nummer.trim();
    if (!nummer) {
      toast.error('Ohne Projektnummer gibt es keine Baustelle.');
      return;
    }
    setSpeichert(true);
    try {
      const automatisch = nummer === einplanung.vorschlag;
      if (!automatisch && !nummerFrei(nummer, nummern)) {
        toast.error(`${nummer} ist schon vergeben. Bitte eine andere Nummer.`);
        return;
      }
      nummer = await wartungEinplanen(einplanung.wartung.id,
        automatisch ? null : nummer, vorsaetze.baustelle, einplanung.wartung.faelligAm);
      setNummern((n) => [...n, nummer]);
      setEinplanung(null);
      await neuLaden();
      // V4: der Satz führt jetzt auch hin.
      const schritt = user ? naechsterSchritt(user.role, company?.modules, nummer, navigate) : undefined;
      toast.success(schritt?.label === 'Einsatz planen' ? `Baustelle ${nummer} angelegt — jetzt einteilen` : `Baustelle ${nummer} angelegt`, schritt);
    } catch (e) {
      toast.error(grundAus(e, 'Die Baustelle konnte nicht angelegt werden.'));
    } finally {
      setSpeichert(false);
    }
  };

  const erledigtSpeichern = async () => {
    if (!erledigung) return;
    const tagFalsch = erledigung.datum ? wartungsTagFehler(erledigung.datum, heute) : 'Bitte den Tag der Wartung angeben.';
    if (tagFalsch) {
      toast.error(tagFalsch);
      return;
    }
    setSpeichert(true);
    try {
      await wartungErledigt(erledigung.wartung.id, {
        erledigtAm: erledigung.datum,
        intervallMonate: erledigung.intervall,
        projectNumber: erledigung.baustelle?.projectNumber,
      });
      const naechster = naechsterTermin(erledigung.datum, erledigung.intervall);
      const baustelleNr = erledigung.baustelle?.projectNumber;
      setErledigung(null);
      await neuLaden();
      /*
        DER ANSTOSS ZUM ABSCHLIESSEN (A11, V2): hatte die Wartung eine
        Baustelle, die noch offen ist, trägt die Meldung den Weg zum
        geführten Abschluss — vorher wussten Wartung und Baustelle nichts
        voneinander, und „Aktiv“ wuchs mit jeder Wartung.
      */
      const [baustelle] = baustelleNr && companyId && darfAendern
        ? await listProjectsByNumbers(companyId, [baustelleNr]).catch(() => [])
        : [];
      toast.success(
        `Eingetragen — nächste Wartung am ${datumAT(naechster)}`,
        baustelle && baustelle.status !== 'Abgeschlossen'
          ? { label: `${baustelle.projectNumber} abschließen`, onClick: () => navigate(`/admin-projects/${baustelle.id}?abschliessen=1`) }
          : undefined,
      );
    } catch (e) {
      toast.error(grundAus(e, 'Die Wartung konnte nicht eingetragen werden.'));
    } finally {
      setSpeichert(false);
    }
  };

  const loeschen = async () => {
    if (!toDelete) return;
    try {
      await deleteWartung(toDelete.id);
      setToDelete(null);
      // Das Seitenfenster zeigte sonst weiter eine Vereinbarung, die es nicht mehr gibt.
      formSchliessen();
      await neuLaden();
      toast.success('Wartung gelöscht');
    } catch (e) {
      toast.error(grundAus(e, 'Die Wartung konnte nicht gelöscht werden.'));
    }
  };

  /*
    AUCH, WAS NICHT GELADEN IST: „Wartung öffnen“ nach dem Anlegen fand nur
    Zeilen der Liste — ist der Bestand größer als das Geladene, geschah nichts.
  */
  const inDerListe = einzelheitenId ? gefiltert.find((w) => w.id === einzelheitenId) ?? wartungen.find((w) => w.id === einzelheitenId) : undefined;
  const [nachgeholt, setNachgeholt] = useState<WithId<Wartung> | null>(null);
  const zuHolen = einzelheitenId && !inDerListe ? einzelheitenId : null;
  useEffect(() => {
    if (!zuHolen || !companyId) return;
    let weg = false;
    getWartung(companyId, zuHolen)
      .then((w) => {
        if (weg) return;
        if (w) setNachgeholt(w);
        else throw new Error('Diese Wartung gibt es nicht (mehr).');
      })
      .catch((e: unknown) => {
        if (weg) return;
        toast.error(grundAus(e, 'Die Wartung konnte nicht geladen werden.'));
        setEinzelheitenId(null);
      });
    return () => {
      weg = true;
    };
  }, [zuHolen, companyId, toast]);
  const einzelheiten = inDerListe ?? (nachgeholt?.id === einzelheitenId ? nachgeholt : null);

  if (!user) return null;
  if (error) return <ErrorState message={error} />;

  /** Die Erledigt-Rückfrage für eine Wartung — mit dem Tag von heute vorbelegt. */
  const erledigtFragen = (w: WithId<Wartung>) =>
    setErledigung(erledigungFuer(w, heute));

  const einplanenFragen = (w: WithId<Wartung>) => {
    const { vorschlag, vomServer } = baustellenVorschlag;
    setEinplanung({ wartung: w, nummer: vorschlag, vorschlag, beispiel: !vomServer });
  };

  /*
    Einplanen steht nur dort, wo es etwas zu planen gibt: bei einer
    anstehenden Wartung ohne offene Baustelle. An einer Vereinbarung,
    die erst in acht Monaten fällig wird, wäre der Knopf eine
    Einladung, Baustellen auf Vorrat anzulegen.
  */
  const kannEinplanen = (w: WithId<Wartung>) => {
    const s = beurteile(w, heute).stand;
    return !w.offeneBaustelle && s !== 'später' && s !== 'ruht';
  };

  /* Die eingeplante Baustelle — auf die Baustellenliste nur, wer sie sehen darf. */
  const baustelleVerweis = (nummer: string) =>
    darfAendern ? (
      // Über der Fläche der Zeile, die sonst jeden Tipp ins Seitenfenster lenkte.
      <Link className="link-hinweis-weiter relative z-[1]" to={`/admin-projects?baustelle=${encodeURIComponent(nummer)}`}>
        {nummer}
      </Link>
    ) : (
      nummer
    );

  /*
    WER, WAS, WO — UND RECHTS DER STAND (D2-T2, D2-P1). Bis hierher stand
    alles in der Zeile: Intervall, zuletzt, Hinweis, Anlagendaten, Preis, eine
    graue Kette über zwei bis fünf Reihen. Das alles steht im Fenster der
    Anlage, einen Tipp entfernt; der Termin steht am Schreibtisch als Spalte
    daneben, sonst sagt ihn der Stand („Fällig in 13 Tagen“).
  */
  const zeile = (w: WithId<Wartung>) => {
    const u = beurteile(w, heute);
    return (
      <ListRow
        key={w.id}
        onOeffnen={() => setEinzelheitenId(w.id)}
        ausgewaehlt={einzelheitenId === w.id}
        pfeil
        title={w.customerName}
        zustand={<Zustand stand={STAND[u.stand]}>{standText(u)}</Zustand>}
        wert={breit ? (u.stand === 'ruht' ? '' : datumAT(w.faelligAm)) : undefined}
        subtitle={
          <>
            <span className="wartung-anlage">{w.anlage}</span>{' '}
            {w.address && <span className="wartung-ort">{w.address}</span>}
            {/*
              WAS SCHON EINGEPLANT IST, SAGT ES. Ohne diese Zeile hiess
              „fällig" zweierlei — „noch nichts passiert" und „steht längst im
              Einsatzplan" —, und wer die Liste zweimal durchging, legte die
              Baustelle zweimal an.
            */}
            {w.offeneBaustelle ? (
              <span className="mt-1 block text-meta text-ink-muted">
                Eingeplant auf Baustelle {baustelleVerweis(w.offeneBaustelle)}
              </span>
            ) : null}
          </>
        }
      >
        {darfAendern && (
          <span className="wartung-schritte">
            {/*
              EINE FESTE REIHENFOLGE (Testbericht 30.09.2026, G8): „Erledigt“
              zuerst, dann „Einplanen“. Vorher stand „Erledigt“ mal an
              erster, mal an zweiter Stelle — je nachdem, ob es etwas
              einzuplanen gab —, und der Daumen traf den falschen Knopf.
            */}
            <Button variant="secondary" groesse="klein" onClick={() => erledigtFragen(w)}>
              Erledigt
            </Button>
            {/*
              JE ANSICHT IHR ZWEITER SCHRITT: unter „Steht an“ die Arbeit
              (Einplanen — so heißt, was man sucht; dass dafür eine Baustelle
              entsteht, sagt die Rückfrage, D2-C6), unter „Alle“ die Pflege
              des Bestands (Bearbeiten). Gerahmt, nicht gefüllt (V10): die
              eine Hauptaktion der Seite ist „Neue Wartung“.
            */}
            {ansicht === 'anstehend'
              ? kannEinplanen(w) && <Button variant="secondary" groesse="klein" onClick={() => einplanenFragen(w)}>Einplanen</Button>
              : (
                // Die Zeile öffnet die Anlage; der Stift führt gleich ins Formular (E74).
                <BearbeitenKnopf label={`Wartung ${w.customerName}${w.anlage ? `, ${w.anlage}` : ''} bearbeiten`} onClick={() => formOeffnen(w)} />
              )}
          </span>
        )}
      </ListRow>
    );
  };

  /*
    NACH DRINGLICHKEIT GRUPPIERT, in der Reihenfolge von `nachFaelligkeit`:
    ohne Termin zuerst (der einzige Fall, der eine Eingabe braucht und den
    sonst niemand vermisst), dann überfällig, dann fällig.
  */
  const gruppen: { id: string; titel: string; zeilen: WithId<Wartung>[] }[] =
    ansicht === 'anstehend'
      ? [
          { id: 'unklar', titel: 'Ohne Termin', zeilen: anstehend.filter((w) => beurteile(w, heute).stand === 'unklar') },
          { id: 'ueberfaellig', titel: 'Überfällig', zeilen: anstehend.filter((w) => beurteile(w, heute).stand === 'überfällig') },
          { id: 'faellig', titel: `Fällig in den nächsten ${VORLAUF_TAGE} Tagen`, zeilen: anstehend.filter((w) => beurteile(w, heute).stand === 'fällig') },
        ]
      : [{ id: 'alle', titel: 'Alle Vereinbarungen', zeilen: gefiltert }];
  const sichtbar = gruppen.filter((g) => g.zeilen.length > 0);
  /*
    ERST DER BESTAND, DANN DIE FRIST. Ohne eine einzige Vereinbarung stand
    unter „Steht an“ „In den nächsten 30 Tagen steht keine Wartung an“ —
    das klang nach einem ruhigen Monat, nicht nach einem Bereich, der noch
    eingerichtet werden will.
  */
  const ersteWartung = wartungen.length === 0 && !suche.trim();
  const leer = ersteWartung
    ? 'Wiederkehrende Wartungen einer Anlage stehen hier — die nächste fällige zuerst.'
    : suche.trim()
      ? `Gesucht wurde „${suche.trim()}“ in Kunde, Anlage und Standort.`
      : ansicht === 'anstehend'
        ? `In den nächsten ${VORLAUF_TAGE} Tagen steht keine Wartung an.`
        : 'Noch keine Wartung erfasst.';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Wartungen"
        subtitle="Wiederkehrende Wartungen"
        // Eine Hilfe je Seite (Testbericht Runde 5, G8) — der Wortlaut aus dem Handbuch.
        hilfe={
          <>
            „Steht an“ zeigt, was als Nächstes fällig wird, „Alle“ jede Vereinbarung. Ein Tipp
            auf die Zeile öffnet die Anlage mit Anlagendaten, Verlauf und den Handgriffen:
            „Erledigt“ rückt den nächsten Termin nach, „Einplanen“ macht aus einer fälligen
            Wartung eine Baustelle mit Anlagenadresse und Vorschlag für die Nummer.
            {' '}Fällig gilt eine Wartung ab {VORLAUF_TAGE} Tagen im Voraus.
          </>
        }
        action={
          darfAendern ? <Button onClick={() => formOeffnen()}>Neue Wartung</Button> : undefined
        }
      />

      {nurOhneBaustelle && <Adressfilter text="fällige Wartungen ohne Baustelle" parameter={['filter']} />}

      {/* Bündig: Wartungen als Zeilen von Kante zu Kante. */}
      <Card buendig className="wartung-liste">
        {/* Erster Besuch: noch nichts zu filtern oder zu suchen — die Leiste kommt mit dem ersten Eintrag. */}
        {!(ersteWartung && !loading && !error) && (
          <Listenleiste
            reiter={<Segmente name="Wartungen zeigen" werte={ansichten} wert={ansicht} onChange={ansichtWaehlen} />}
            suche={{ id: 'w-suche', wert: suche, onChange: setSuche, platzhalter: 'Kunde, Anlage oder Standort' }}
          />
        )}
        {suchFehler && suche.trim() ? (
          <ErrorState message="Die Wartungssuche konnte nicht geladen werden." onRetry={() => setSuchVersuch((n) => n + 1)} />
        ) : loading || suchtGerade ? (
          /*
            WÄHREND DER SUCHE STEHT DAS GERÜST, NICHT DIE LEERE.

            Zwischen Tastendruck und Antwort liegen die Verzögerung und eine
            Netzrunde. Ohne diesen Zweig stünde in dieser Zeit „Kein Treffer
            für diese Suche" — eine Aussage über den Bestand, wo nur noch
            keine Antwort da ist. Wer schnell tippt, läse sie bei jedem
            Buchstaben.
          */
          <div className="px-4 pb-4">
            <SkeletonList />
          </div>
        ) : sichtbar.length === 0 ? (
          <div className={ersteWartung ? undefined : 'border-t border-line'}>
            <EmptyState
              zeichnung={ersteWartung ? 'wartung' : suche.trim() ? 'suche' : undefined}
              titel={ersteWartung ? (darfAendern ? 'Deine erste Wartung.' : 'Noch keine Wartung erfasst.') : suche.trim() ? 'Keine passenden Wartungen.' : undefined}
              aktionImDaumen={ersteWartung}
              action={
                ersteWartung && darfAendern
                  ? <Button onClick={() => formOeffnen()}>Neue Wartung</Button>
                  : suche.trim()
                    ? <Button variant="secondary" onClick={() => setSuche('')}>Suche zurücksetzen</Button>
                    : undefined
              }
            >
              {leer}
            </EmptyState>
          </div>
        ) : (
          sichtbar.map((g) => (
            <Gruppe key={`${ansicht}-${g.id}`} titel={g.titel} zeilen={g.zeilen} zeile={zeile}
              alle={aufgeklappt.includes(`${ansicht}-${g.id}`)} onAlle={() => setAufgeklappt((a) => [...a, `${ansicht}-${g.id}`])} />
          ))
        )}
        {!loading && (
          <Nachladen
            geladen={wartungen.length}
            grenze={grenze}
            einheit="Vereinbarungen"
            // Ein Weg am Listenende (D2-B11): erst das Geladene ganz zeigen, dann nachladen.
            onMehr={sichtbar.some((g) => g.zeilen.length > GRUPPE_HOECHSTENS && !aufgeklappt.includes(`${ansicht}-${g.id}`))
              ? undefined : () => setGrenze((n) => n + WARTUNGEN_JE_SEITE)}
          />
        )}
      </Card>

      {/*
        DIE ANLAGE IM SEITENFENSTER (Protokoll E7, „Anlage mit Wartungen als
        Lot“): was die Zeile kurz sagt, hier ganz — und die Wartungen als Lot:
        jede Ausführung (seit 12.10.2026 hält die Datenbank sie einzeln fest,
        17 G), eine eingeplante Baustelle, der nächste Termin.
      */}
      <BottomSheet
        open={!!einzelheiten}
        onClose={() => setEinzelheitenId(null)}
        label="Wartung"
        auchBreit
        titel={einzelheiten ? `Wartung ${einzelheiten.anlage}` : 'Wartung'}
      >
        {einzelheiten && (() => {
          const w = einzelheiten;
          const u = beurteile(w, heute);
          // Nach den Ausführungen: was eingeplant ist und was als Nächstes ansteht.
          const weiter: LotPunkt[] = [
            ...(w.offeneBaustelle
              ? [{ titel: 'Eingeplant', text: <>auf Baustelle {baustelleVerweis(w.offeneBaustelle)}</> }]
              : []),
            u.stand === 'ruht'
              ? { titel: 'Ruht', text: 'Die Vereinbarung ist angehalten — kein Termin.' }
              : { titel: 'Nächste Wartung', zeit: datumAT(w.faelligAm), text: u.text, jetzt: true },
          ];
          return (
            <div className="space-y-5">
              <Zustand stand={STAND[u.stand]}>{standText(u)}</Zustand>
              <dl className="grid grid-cols-1 gap-y-3">
                <Angabe wort="Kunde">{w.customerName}</Angabe>
                <Angabe wort="Standort">{w.address || 'Kundenadresse'}</Angabe>
                {/* M02c: Liegenschaft und Top, wo zugeordnet. */}
                {liegenschaftenAn && w.liegenschaftId && <Angabe wort="Liegenschaft">{liegenschaftZeile(w)}</Angabe>}
                <Angabe wort="Intervall">alle {w.intervallMonate} Monate</Angabe>
                {anlagendaten(w) && <Angabe wort="Anlagendaten">{anlagendaten(w)}</Angabe>}
                {w.preis != null && <Angabe wort="Preis je Wartung">{euro(w.preis)} netto</Angabe>}
                {w.hinweis && <Angabe wort="Hinweis">{w.hinweis}</Angabe>}
              </dl>
              <div>
                <h3 className="section-label mb-3">Wartungen</h3>
                {companyId && <WartungVerlauf companyId={companyId} wartung={w} weiter={weiter} />}
              </div>
              {/* Wer was wann an der Vereinbarung geändert hat (M01b) — auf Klick, unter ihren Wartungen. */}
              {companyId && verlaufSichtbar(user?.role, 'wartung', !!einblick) &&
                <ObjektVerlauf companyId={companyId} objektart="wartung" objektId={w.id} />}
              {darfAendern && (
                /* U4: „Erledigt“ ist der nächste Schritt, „Bearbeiten“ daneben, das Seltene im ⋯. */
                <Fensteraktionen
                  fest
                  about={`Wartung ${w.anlage}`}
                  haupt={<Button onClick={() => { setEinzelheitenId(null); erledigtFragen(w); }}>Erledigt</Button>}
                  zweit={<Button variant="secondary" onClick={() => { setEinzelheitenId(null); formOeffnen(w); }}>Bearbeiten</Button>}
                  weitere={kannEinplanen(w) ? [{ label: 'Einplanen', onSelect: () => { setEinzelheitenId(null); einplanenFragen(w); } }] : []}
                />
              )}
            </div>
          );
        })()}
      </BottomSheet>

      {/*
        ANLEGEN UND ÄNDERN IM SEITENFENSTER (Regel 8). Vorher klappte das
        Formular oben auf der Seite auf — auch, wenn „Bearbeiten“ an einer
        Zeile weit unten stand, die dann aus dem Blick lief.
      */}
      {formular && darfAendern && companyId && (
        <WartungFormular
          key={formular.nr}
          offen={formular.offen}
          companyId={companyId}
          wartung={formular.wartung}
          mitLiegenschaft={liegenschaftenAn}
          vorbelegt={formular.vorbelegt}
          onSchliessen={() => {
            formSchliessen();
            if (formular.fuer) zurueckZurAkte(navigate, formular.fuer);
          }}
          onLoeschen={setToDelete}
          onGespeichert={(id) => {
            formSchliessen();
            // Angeboten, nicht weggeführt (D2-I3): zurück in die Akte, aus der sie kam — sonst zur neuen
            // Wartung, die unter „Steht an“ fehlt, wenn sie erst später fällig wird.
            const akte = formular.fuer && akteZu(formular.fuer);
            if (!formular.wartung) {
              toast.success('Wartung angelegt', akte
                ? { label: formular.fuer?.liegenschaft ? 'Zur Liegenschaft' : 'Zum Kunden', onClick: () => navigate(akte) }
                : { label: 'Wartung öffnen', onClick: () => setEinzelheitenId(id) });
            }
            void neuLaden().catch((e: unknown) => toast.error(grundAus(e, 'Die Wartungen konnten nicht neu geladen werden.')));
          }}
        />
      )}

      {erledigung && (
        <ConfirmDialog
          open
          title="Wartung erledigt eintragen"
          confirmLabel={speichert ? 'Trägt ein …' : 'Eintragen'}
          // Es kommt etwas dazu, nichts geht verloren — Rot bleibt dem Löschen (D2-A4).
          confirmTone="primary"
          onConfirm={erledigtSpeichern}
          onCancel={() => setErledigung(null)}
        >
          <div className="space-y-3">
            <p className="text-fliess">
              <Angaben teile={[erledigung.wartung.customerName, erledigung.wartung.anlage]} />
            </p>
            <FormGrid cols={1}>
              <InputField id="e-datum"
                label="Gewartet am"
                type="date"
                value={erledigung.datum}
                max={heute}
                aria-invalid={wartungsTagFehler(erledigung.datum, heute) ? true : undefined}
                onChange={(e) => setErledigung({ ...erledigung, datum: e.target.value })}
              />
              {wartungsTagFehler(erledigung.datum, heute) && (
                <Hinweislinie stufe="fehl">{wartungsTagFehler(erledigung.datum, heute)}</Hinweislinie>
              )}
              <SelectField id="e-intervall"
                label="Intervall ab jetzt"
                value={String(erledigung.intervall)}
                onChange={(e) =>
                  setErledigung({ ...erledigung, intervall: Number(e.target.value) })
                }
              >
                {INTERVALLE.map((m) => (
                  <option key={m} value={m}>
                    alle {m} Monate
                  </option>
                ))}
              </SelectField>
              {/*
                AUS DEN BAUSTELLEN GEWÄHLT, NICHT GETIPPT (D2-B11): eine
                vertippte Nummer hing die Wartung an nichts, und der Weg zum
                Abschließen der Baustelle fehlte.
              */}
              {companyId && (erledigung.baustelle || erledigung.suchen ? (
                <div>
                  <BaustellenSuche
                    companyId={companyId}
                    id="e-baustelle"
                    label="Baustelle (freiwillig)"
                    value={erledigung.baustelle?.id ?? ''}
                    projekt={erledigung.baustelle}
                    kundeId={erledigung.wartung.customerId}
                    onChange={(_id, projekt) => setErledigung((e) => e && { ...e, baustelle: projekt })}
                  />
                  {erledigung.baustelle && (
                    <button type="button" className="link min-h-touch text-meta"
                      onClick={() => setErledigung({ ...erledigung, baustelle: null, suchen: false })}>
                      Ohne Baustelle eintragen
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  <Button type="button" variant="secondary" onClick={() => setErledigung({ ...erledigung, suchen: true })}>
                    Baustelle zuordnen
                  </Button>
                </div>
              ))}
            </FormGrid>
            {/* Die Vorschau in einer Zeile, die Begründung hinter dem „i“ (Regel 9). */}
            <p className="flex flex-wrap items-center text-meta text-ink-muted">
              {/* Ein geleertes Datumsfeld ist kein Tag — vorher riss `naechsterTermin` die Seite ab. */}
              Nächster Termin: {erledigung.datum ? datumAT(naechsterTermin(erledigung.datum, erledigung.intervall)) : '—'}
              <InfoHint about="nächster Termin">
                Gerechnet ab dem Tag der Ausführung, nicht ab dem geplanten Termin — das
                Wartungsintervall läuft ab der letzten tatsächlichen Wartung.
              </InfoHint>
            </p>
          </div>
        </ConfirmDialog>
      )}

      {einplanung && (
        <ConfirmDialog
          open
          title="Wartung einplanen"
          confirmLabel="Baustelle anlegen"
          confirmTone="primary"
          onConfirm={einplanenSpeichern}
          onCancel={() => setEinplanung(null)}
        >
          <div className="space-y-3">
            <p className="text-fliess">
              <Angaben teile={[einplanung.wartung.customerName, einplanung.wartung.anlage]} />
            </p>
            <p className="text-fliess text-ink-muted">
              Dafür entsteht eine Baustelle mit Kunde, Standort und Anlage. Eingeteilt wird sie danach im Einsatzplan.
            </p>
            <FormGrid cols={1}>
              <InputField id="p-nummer"
                label="Projektnummer"
                pflicht
                value={einplanung.nummer}
                onChange={(e) => setEinplanung({ ...einplanung, nummer: e.target.value })}
              />
            </FormGrid>
            {/*
              VORSCHLAG, NICHT ZÄHLER — und das steht auch da. Projektnummern
              vergibt der Betrieb frei; wer ein eigenes System führt,
              überschreibt die Zahl. Vergeben ist sie deshalb erst, wenn
              gespeichert wird, und dabei wird sie noch einmal geprüft.
            */}
            <p className="flex flex-wrap items-center text-meta text-ink-muted">
              {!einplanung.beispiel || einplanung.nummer !== einplanung.vorschlag
                ? 'Vorgeschlagen nach dem Schema des Betriebs — änderbar.'
                : 'Beispiel nach dem Schema des Betriebs, ohne Verbindung zum Server (Jahr vom Gerät) — die Nummer vergibt der Server beim Anlegen.'}
              <InfoHint about="die neue Baustelle">
                Die Anlage steht in der Beschreibung der Baustelle. Die Abrechnungsart bleibt
                offen: was im Wartungsvertrag steht, weiß diese App nicht.
              </InfoHint>
            </p>
          </div>
        </ConfirmDialog>
      )}

      {toDelete && (
        <ConfirmDialog
          open
          title="Wartung löschen?"
          confirmLabel="Löschen"
          onConfirm={loeschen}
          onCancel={() => setToDelete(null)}
        >
          <p>
            {toDelete.customerName}, {toDelete.anlage}. Die Historie geht mit verloren. Wer die
            Vereinbarung nur beenden will, hält sie besser an.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Angabe({ wort, children }: { wort: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-meta text-ink-muted">{wort}</dt>
      <dd className="mt-0.5 text-fliess text-ink">{children}</dd>
    </div>
  );
}
