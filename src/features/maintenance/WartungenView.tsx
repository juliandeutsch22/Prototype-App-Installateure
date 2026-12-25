import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Fensteraktionen from '@/components/Fensteraktionen';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import Adressfilter from '@/components/Adressfilter';
import { useAuth } from '@/app/AuthContext';
import {
  listWartungen,
  searchWartungen,
  createWartung,
  updateWartung,
  deleteWartung,
  wartungErledigt,
  wartungTagBerichtigen,
  type NewWartung,
  type WartungAenderung,
} from '@/lib/db/wartungen';
import { getWartung, wartungEinplanen } from '@/lib/db/wartungen';
import { neuFuerLaden, neuFuerLesen, ohneNeuFuer } from '@/features/customers/neuFuer';
import { naechsterSchritt } from '@/features/projects/naechsterSchritt';
import WartungVerlauf from './WartungVerlauf';
import { abgeglichenSpeichern, nurGeaendert, uebernommen, ueberholt, type Gruppen, type StandFrage } from '@/lib/standabgleich';
import StandRueckfrage from '@/components/StandRueckfrage';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import { listProjectsByNumbers, listRecentProjects } from '@/lib/db/projects';
import { praefixeVon } from '@/lib/praefixe';
import { useBaustellenVorschlag } from '@/features/projects/useBaustellenVorschlag';
import { isGF } from '@/lib/permissions';
import { todayStr } from '@/lib/time';
import { useModul } from '@/lib/useModule';
import { useNeuAusAdresse } from '@/lib/useNeuAusAdresse';
import LiegenschaftAuswahl from '@/features/liegenschaften/LiegenschaftAuswahl';
import { liegenschaftZeile, zuordnungAenderung } from '@/features/liegenschaften/liegenschaftText';
import type { Wartung } from '@/types';
import type { WithId } from '@/lib/db/core';
import {
  baujahrFehler,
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
import KundenAuswahl from '@/components/KundenAuswahl';
import Button from '@/components/Button';
import { Zustand, type Stand } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import { Hinweislinie } from '@/components/Planlinie';
import Abschnitt from '@/components/Abschnitt';
import BottomSheet from '@/components/BottomSheet';
import InfoHint from '@/components/InfoHint';
import { Listenleiste, MehrAnzeigen, Segmente, WeitereAngaben, type LotPunkt } from '@/components/LotBausteine';
import Nachladen from '@/components/Nachladen';
import ConfirmDialog from '@/components/ConfirmDialog';
import {
  InputField,
  SelectField,
  FormGrid,
  Pflichthinweis,
} from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import Angaben from '@/components/Angaben';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import { datumAT } from '@/lib/datum';
import { ZahlWertFeld } from '@/components/ZahlFeld';
import { euro } from '@/lib/betrag';
import { BearbeitenKnopf } from '@/components/Symbolknoepfe';
import Schalter from '@/components/Schalter';

const fmtDatum = (iso?: string) =>
  datumAT(iso) || '—';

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

const LEER = (): NewWartung => ({
  customerId: '',
  customerName: '',
  anlage: '',
  address: '',
  intervallMonate: 12,
  zuletztAm: '',
  faelligAm: '',
  aktiv: true,
  hinweis: '',
  hersteller: '',
  typ: '',
  seriennummer: '',
  baujahr: null,
  preis: null,
});

/** Was das Formular von einer bestehenden Wartung zeigt — samt Anlagendaten (M39). */
const formularVon = (w: Wartung): NewWartung => ({
  customerId: w.customerId,
  customerName: w.customerName,
  anlage: w.anlage,
  address: w.address ?? '',
  intervallMonate: w.intervallMonate,
  zuletztAm: w.zuletztAm ?? '',
  faelligAm: w.faelligAm,
  aktiv: w.aktiv !== false,
  hinweis: w.hinweis ?? '',
  hersteller: w.hersteller ?? '',
  typ: w.typ ?? '',
  seriennummer: w.seriennummer ?? '',
  baujahr: w.baujahr ?? null,
  preis: w.preis ?? null,
});

/** Das ganze Formular samt Liegenschaft und Top — für den Abgleich mit dem gespeicherten Stand. */
type WartungEingabe = NewWartung & { liegenschaftId: string; topId: string };
const eingabeVon = (w: Wartung): WartungEingabe => ({ ...formularVon(w), liegenschaftId: w.liegenschaftId ?? '', topId: w.topId ?? '' });

/** Was nur zusammen stimmt: der Kunde und wo seine Anlage steht; der Tag, das Intervall und der Termin daraus. */
const GRUPPEN: Gruppen<WartungEingabe> = [
  ['customerId', 'customerName', 'address', 'liegenschaftId', 'topId'], ['zuletztAm', 'intervallMonate', 'faelligAm'],
];

/** Wie die Angaben in der Rückfrage „Inzwischen geändert“ heißen. */
const FELDNAMEN: Partial<Record<keyof WartungEingabe, string>> = {
  customerId: 'Kunde', customerName: 'Kunde', anlage: 'Anlage', address: 'Standort', liegenschaftId: 'Liegenschaft',
  topId: 'Liegenschaft', zuletztAm: 'Zuletzt gewartet', intervallMonate: 'Intervall', faelligAm: 'Nächster Termin',
  aktiv: 'Vereinbarung läuft', hinweis: 'Hinweis', hersteller: 'Hersteller', typ: 'Typ', seriennummer: 'Seriennummer',
  baujahr: 'Baujahr', preis: 'Preis',
};

/**
 * NUR, WAS GEÄNDERT WURDE (N-P-4). Vorher ging alles zurück, was beim Öffnen
 * dastand: hatte ein Kollege inzwischen „Erledigt“ eingetragen, setzte eine
 * Änderung am Hinweis die Fälligkeit wieder auf den alten Tag.
 *
 * Ein geleertes Feld geht als `null`: weggelassen — so war es bei Standort,
 * Hinweis und Tag — meldete die App „Wartung geändert“, und der alte Wert
 * stand weiter da.
 */
function aenderungAus(eingabe: WartungEingabe, basis: WartungEingabe, liegenschaftenAn: boolean): WartungAenderung {
  const { liegenschaftId: _l, topId: _t, ...felder } = nurGeaendert(eingabe, basis, GRUPPEN);
  void _l; void _t;
  const raus: WartungAenderung = Object.fromEntries(
    Object.entries(felder).map(([f, w]) => [f, typeof w === 'string' ? w.trim() || null : w]),
  );
  // M02c: nur, was sich an Liegenschaft und Top geändert hat — ausgeschaltet nichts.
  return liegenschaftenAn ? { ...raus, ...zuordnungAenderung(eingabe, { liegenschaftId: basis.liegenschaftId || null, topId: basis.topId || null }) } : raus;
}

/**
 * DER NÄCHSTE TERMIN FOLGT AUS „ZULETZT GEWARTET“ PLUS INTERVALL
 * (Testbericht 30.09.2026, M39) — sobald sich eines von beiden ändert, nicht
 * erst beim Verlassen des Feldes. Das Feld bleibt änderbar (ein vereinbarter
 * Ausweichtag); die Datenbank rechnet dasselbe (`app.wartung_termin`).
 */
function mitTermin<T extends { zuletztAm?: string; intervallMonate: number; faelligAm: string }>(f: T): T {
  if (!f.zuletztAm) return f;
  try {
    return { ...f, faelligAm: naechsterTermin(f.zuletztAm, f.intervallMonate) };
  } catch {
    // Ein unfertiges Datum beim Tippen: dann bleibt der Termin, wie er ist.
    return f;
  }
}

/** Was gerade erledigt eingetragen wird. */
interface Erledigung {
  wartung: WithId<Wartung>;
  datum: string;
  intervall: number;
  baustelle: string;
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
function Gruppe<T>({ titel, zeilen, zeile }: { titel: string; zeilen: T[]; zeile: (t: T) => ReactNode }) {
  const [alle, setAlle] = useState(false);
  const gezeigt = alle ? zeilen : zeilen.slice(0, GRUPPE_HOECHSTENS);
  return (
    <Abschnitt titel={titel} anzahl={zeilen.length}>
      <List>{gezeigt.map(zeile)}</List>
      <MehrAnzeigen anzahl={zeilen.length - gezeigt.length} onClick={() => setAlle(true)} />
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
  const [form, setForm] = useState<NewWartung>(LEER);
  const [bearbeitet, setBearbeitet] = useState<WithId<Wartung> | null>(null);
  const [formOffen, setFormOffen] = useState(false);
  /*
    „ZULETZT GEWARTET“ BERICHTIGEN (Stand 18, G3): ändert jemand den Tag einer
    schon gewarteten Anlage, war der alte entweder falsch — dann ersetzt der
    neue ihn im Verlauf — oder es wurde wirklich noch einmal gewartet. Ohne
    Haken bleibt es wie bisher: eine weitere Ausführung.
  */
  const [berichtigen, setBerichtigen] = useState(false);
  /** Liegenschaft und Top der Wartung (M02c) — nur mit der Unterfähigkeit. */
  const liegenschaftenAn = useModul('kunden.liegenschaften');
  const [ort, setOrt] = useState({ liegenschaftId: '', topId: '' });
  /** Jemand hat dieselbe Angabe geändert, während hier bearbeitet wurde (N-P-4, E-F14). */
  const [standFrage, setStandFrage] = useState<StandFrage<WartungEingabe> | null>(null);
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
  const [toDelete, setToDelete] = useState<WithId<Wartung> | null>(null);

  const darfAendern = user ? isGF(user.role) : false;
  // „Neue Wartung“ aus „Suchen oder springen“ (F15): `?neu` öffnet das Formular — nur, wo der Knopf steht.
  useNeuAusAdresse(() => formOeffnen(), darfAendern);
  const heute = todayStr();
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
  /** Anlagendaten und Preis aufgeklappt — beim Öffnen des Formulars festgelegt, nicht bei jedem Tastendruck. */
  const [weitereOffen, setWeitereOffen] = useState(false);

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
          setErledigung({
            wartung: w,
            datum: erledigtAm && /^\d{4}-\d{2}-\d{2}$/.test(erledigtAm) && erledigtAm <= heute ? erledigtAm : heute,
            intervall: w.intervallMonate,
            baustelle: w.offeneBaustelle ?? '',
          });
        }
      } catch (e) {
        if (!weg) toast.error((e as Error).message);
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
        if (!weg) setError((e as Error).message);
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

  /** Die Kennung der nächsten Wartung: ein zweiter Versuch nach verlorener Antwort legt nichts Zweites an. */
  const kennung = useRef('');
  const formOeffnen = (w?: WithId<Wartung>) => {
    if (w) {
      setBearbeitet(w);
      setForm(formularVon(w));
    } else {
      setBearbeitet(null);
      setForm(LEER());
      kennung.current = crypto.randomUUID();
    }
    /*
      BEIM ÄNDERN OFFEN: „Bearbeiten“ liegt seit der Linie „Lot“ einen Klick
      tiefer (im Seitenfenster); ein zugeklappter Abschnitt wäre ein zweiter.
      Beim Anlegen zugeklappt — Anlagendaten und Preis sind dort selten.
    */
    setOrt({ liegenschaftId: w?.liegenschaftId ?? '', topId: w?.topId ?? '' });
    setStandFrage(null);
    setWeitereOffen(!!w);
    setBerichtigen(false);
    setFormOffen(true);
  };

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
        formOeffnen();
        setForm((f) => ({ ...f, customerId: v.kunde?.id ?? '', customerName: v.kunde?.name ?? '', address: v.ort }));
        if (v.liegenschaft) setOrt({ liegenschaftId: v.liegenschaft.id, topId: neuFuer.top ?? '' });
      }
      setAdresse(ohneNeuFuer(adresse), { replace: true });
    })();
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neuFuerSchluessel, companyId]);

  const formSchliessen = () => {
    setFormOffen(false);
    setBearbeitet(null);
    setStandFrage(null);
  };

  /**
   * Beim Wechsel des Kunden wandert der Name als Kopie mit.
   *
   * Dieselbe Überlegung wie bei den Baustellen: die Liste zeigt ihn und soll
   * dafür nicht die Kundensammlung nachladen müssen.
   */
  const kundeWaehlen = (id: string, k: { name: string } | null) => {
    setForm((f) => ({ ...f, customerId: id, customerName: k?.name ?? '' }));
  };

  /**
   * Aus „zuletzt gewartet" den Vorschlag für den nächsten Termin rechnen.
   *
   * VORSCHLAG, nicht Zwang: das Feld bleibt frei änderbar. Eine übernommene
   * Anlage kann eine Frist haben, die nicht in dieses Raster passt — etwa
   * weil der Vorbetrieb sie im Herbst gewartet hat und der Kunde die Wartung
   * künftig im Frühjahr will.
   */
  const terminVorschlagen = () => {
    if (!form.zuletztAm) return;
    try {
      setForm((f) => ({ ...f, faelligAm: naechsterTermin(f.zuletztAm!, f.intervallMonate) }));
    } catch {
      /* unbrauchbares Datum: dann bleibt der Termin, wie er ist */
    }
  };

  /** Der Tag einer schon gewarteten Anlage wurde geändert — erst dann gibt es etwas zu berichtigen. */
  const tagGeaendert = !!bearbeitet?.zuletztAm && !!form.zuletztAm && form.zuletztAm !== bearbeitet.zuletztAm;

  const speichern = async (e: FormEvent) => {
    e.preventDefault();
    // Die Eingabetaste speichert auch — die Rückfrage geht vor.
    if (!companyId || standFrage) return;
    if (!form.customerId) {
      toast.error('Bitte einen Kunden wählen.');
      return;
    }
    if (!form.anlage.trim()) {
      toast.error('Bitte eintragen, was gewartet wird.');
      return;
    }
    const tagFalsch = wartungsTagFehler(form.zuletztAm, heute);
    if (tagFalsch) {
      toast.error(`Zuletzt gewartet: ${tagFalsch}`);
      return;
    }
    const baujahrFalsch = baujahrFehler(form.baujahr, heute);
    if (baujahrFalsch) {
      toast.error(baujahrFalsch);
      return;
    }
    if (!form.faelligAm) {
      toast.error('Ohne Termin wüsste niemand, wann die Wartung ansteht.');
      return;
    }
    setSpeichert(true);
    try {
      if (bearbeitet) {
        const laden = () => getWartung(companyId, bearbeitet.id);
        const { ueberholt: neu } = await abgeglichenSpeichern({
          daten: bearbeitet,
          entwurf: { ...form, ...ort },
          alsEntwurf: eingabeVon,
          gruppen: GRUPPEN,
          laden,
          schreiben: async (eingabe, grundlage) => {
            // Erst der Tag, dann der Rest: so gibt es nie einen Augenblick mit beiden Ausführungen.
            if (berichtigen && grundlage.zuletztAm && eingabe.zuletztAm && eingabe.zuletztAm !== grundlage.zuletztAm) {
              // Das Berichtigen vergleicht keinen Stand: vorher nachsehen, danach den neuen nehmen.
              if (grundlage.updatedAt && (await laden())?.updatedAt !== grundlage.updatedAt) throw ueberholt();
              await wartungTagBerichtigen(bearbeitet.id, eingabe.zuletztAm);
              grundlage = (await laden()) ?? grundlage;
            }
            await updateWartung(bearbeitet.id, aenderungAus(eingabe, eingabeVon(grundlage), liegenschaftenAn), grundlage.updatedAt);
          },
        });
        if (neu) {
          const { liegenschaftId, topId, ...felder } = neu.entwurf;
          setBearbeitet(neu.daten);
          setForm(felder);
          setOrt({ liegenschaftId, topId });
          setStandFrage(neu.frage);
          return;
        }
        toast.success('Wartung geändert.');
      } else {
        await createWartung(companyId, {
          ...form,
          anlage: form.anlage.trim(),
          address: form.address?.trim() || undefined,
          hinweis: form.hinweis?.trim() || undefined,
          zuletztAm: form.zuletztAm || undefined,
          hersteller: form.hersteller?.trim() || null,
          typ: form.typ?.trim() || null,
          seriennummer: form.seriennummer?.trim() || null,
          // M02c: nur mit der Unterfähigkeit.
          ...(liegenschaftenAn ? zuordnungAenderung(ort, null) : {}),
        }, kennung.current);
        toast.success('Wartung angelegt.');
      }
      setFormOffen(false);
      setBearbeitet(null);
      setForm(LEER());
      await neuLaden();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSpeichert(false);
    }
  };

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
      toast.success(schritt?.label === 'Einsatz planen' ? `Baustelle ${nummer} angelegt — jetzt einteilen.` : `Baustelle ${nummer} angelegt.`, schritt);
    } catch (e) {
      toast.error((e as Error).message);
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
        projectNumber: erledigung.baustelle.trim() || undefined,
      });
      const naechster = naechsterTermin(erledigung.datum, erledigung.intervall);
      const baustelleNr = erledigung.baustelle.trim();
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
        `Eingetragen. Nächste Wartung: ${fmtDatum(naechster)}.`,
        baustelle && baustelle.status !== 'Abgeschlossen'
          ? { label: `${baustelle.projectNumber} abschließen`, onClick: () => navigate(`/admin-projects/${baustelle.id}?abschliessen=1`) }
          : undefined,
      );
    } catch (e) {
      toast.error((e as Error).message);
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
      toast.success('Wartung gelöscht.');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (!user) return null;
  if (error) return <ErrorState message={error} />;

  /** Die Erledigt-Rückfrage für eine Wartung — mit dem Tag von heute vorbelegt. */
  const erledigtFragen = (w: WithId<Wartung>) =>
    setErledigung({
      wartung: w,
      datum: heute,
      intervall: w.intervallMonate,
      // Die eingeplante Baustelle steht schon da: niemand soll
      // eine Nummer abtippen, die die App kennt.
      baustelle: w.offeneBaustelle ?? '',
    });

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
    DIE ZEILE TRÄGT ALLES WIE BISHER — Kunde, Stand, Anlage, Ort, Intervall,
    Termin, Hinweis, Anlagendaten, Preis — und die nächsten Schritte. Die
    ganze Zeile öffnet die Anlage im Seitenfenster: dieselben Angaben
    geordnet, die Wartungen als Lot und alle Schritte. Kürzer wäre die Zeile
    ruhiger, aber unter „Alle“ läge jede Angabe dann zwei Tipps tief.
  */
  const zeile = (w: WithId<Wartung>) => {
    const u = beurteile(w, heute);
    return (
      <ListRow
        key={w.id}
        onOeffnen={() => setEinzelheitenId(w.id)}
        ausgewaehlt={einzelheitenId === w.id}
        title={
          // Eigener Abstand: der Titel steht jetzt im Knopf der Zeile, nicht mehr direkt im Zeilenkopf.
          <span className="flex flex-wrap items-center gap-x-2">
            <span>{w.customerName}</span>
            <Zustand stand={STAND[u.stand]}>{u.stand === 'ruht' ? 'ruht' : u.text}</Zustand>
          </span>
        }
        subtitle={
          <>
            {/* Je Zeile zwei Angaben, die zusammengehören: was und wo, wann, was dabei zu wissen ist (V11). */}
            <Angaben teile={[
              w.anlage,
              w.address,
              `Termin ${fmtDatum(w.faelligAm)}`,
              `alle ${w.intervallMonate} Monate`,
              w.zuletztAm ? `zuletzt ${fmtDatum(w.zuletztAm)}` : 'noch nie gewartet',
              w.hinweis,
              anlagendaten(w),
              w.preis != null ? `${euro(w.preis)} je Wartung` : null,
            ]} />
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
          <>
            {/*
              EINE FESTE REIHENFOLGE (Testbericht 30.09.2026, G8): „Erledigt“
              zuerst, dann „Baustelle anlegen“. Vorher stand „Erledigt“ mal an
              erster, mal an zweiter Stelle — je nachdem, ob es etwas
              einzuplanen gab —, und der Daumen traf den falschen Knopf.
            */}
            <Button variant="secondary" onClick={() => erledigtFragen(w)}>
              Erledigt
            </Button>
            {/*
              JE ANSICHT IHR ZWEITER SCHRITT: unter „Steht an“ die Arbeit
              (Baustelle anlegen), unter „Alle“ die Pflege des Bestands
              (Bearbeiten) — dort stand „Bearbeiten“ schon bisher, und ein
              Klick mehr über das Seitenfenster wären dort zwei.
            */}
            {/* Gerahmt, nicht gefüllt (V10): je Zeile eine Nebenhandlung — die eine Hauptaktion der Seite ist „Neue Wartung“. */}
            {ansicht === 'anstehend'
              ? kannEinplanen(w) && <Button variant="secondary" onClick={() => einplanenFragen(w)}>Baustelle anlegen</Button>
              : (
                // Die Zeile öffnet die Anlage; der Stift führt gleich ins Formular (E74).
                <BearbeitenKnopf label={`Wartung ${w.customerName}${w.anlage ? `, ${w.anlage}` : ''} bearbeiten`} onClick={() => formOeffnen(w)} />
              )}
          </>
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

  const einzelheiten = einzelheitenId
    ? (gefiltert.find((w) => w.id === einzelheitenId) ?? wartungen.find((w) => w.id === einzelheitenId) ?? null)
    : null;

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
            „Erledigt“ rückt den nächsten Termin nach, „Baustelle anlegen“ macht aus einer
            fälligen Wartung eine Baustelle mit Anlagenadresse und Vorschlag für die Nummer.
            {' '}Fällig gilt eine Wartung ab {VORLAUF_TAGE} Tagen im Voraus.
          </>
        }
        action={
          darfAendern ? <Button onClick={() => formOeffnen()}>Neue Wartung</Button> : undefined
        }
      />

      {nurOhneBaustelle && <Adressfilter text="fällige Wartungen ohne Baustelle" parameter={['filter']} />}

      {/* Bündig: Wartungen als Zeilen von Kante zu Kante. */}
      <Card buendig>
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
          sichtbar.map((g) => <Gruppe key={`${ansicht}-${g.id}`} titel={g.titel} zeilen={g.zeilen} zeile={zeile} />)
        )}
        {!loading && (
          <Nachladen
            geladen={wartungen.length}
            grenze={grenze}
            einheit="Vereinbarungen"
            onMehr={() => setGrenze((n) => n + WARTUNGEN_JE_SEITE)}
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
        // Kurz: ein langer Kundenname im Fensterkopf drückte „Schließen“ in zwei Zeilen.
        titel="Anlage"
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
              : { titel: 'Nächste Wartung', zeit: fmtDatum(w.faelligAm), text: u.text, jetzt: true },
          ];
          return (
            <div className="space-y-5">
              <div>
                <p className="text-lg font-semibold text-ink-deep">{w.customerName}</p>
                <Zustand stand={STAND[u.stand]}>{u.stand === 'ruht' ? 'ruht' : u.text}</Zustand>
              </div>
              <dl className="grid grid-cols-1 gap-y-3">
                <Angabe wort="Anlage">{w.anlage}</Angabe>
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
                  weitere={kannEinplanen(w) ? [{ label: 'Baustelle anlegen', onSelect: () => { setEinzelheitenId(null); einplanenFragen(w); } }] : []}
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
      <BottomSheet
        open={formOffen && darfAendern}
        onClose={formSchliessen}
        label={bearbeitet ? 'Wartung ändern' : 'Neue Wartung'}
        auchBreit
        titel={bearbeitet ? 'Wartung ändern' : 'Neue Wartung'}
      >
        <form onSubmit={speichern} className="formular space-y-4">
          {companyId && (
            <KundenAuswahl
              companyId={companyId}
              id="w-kunde"
              pflicht
              value={form.customerId}
              onChange={kundeWaehlen}
            />
          )}
          <InputField id="w-anlage"
            label="Anlage"
            pflicht
            placeholder="z. B. Therme im Keller"
            value={form.anlage}
            onChange={(e) => setForm({ ...form, anlage: e.target.value })}
          />
          {liegenschaftenAn && companyId && (
            <LiegenschaftAuswahl
              companyId={companyId}
              idPrefix="w-liegenschaft"
              liegenschaftId={ort.liegenschaftId}
              topId={ort.topId}
              onChange={(w) => {
                setOrt({ liegenschaftId: w.liegenschaftId, topId: w.topId });
                // Die Anschrift der Liegenschaft als Vorschlag — nur in einen leeren Standort.
                if (w.liegenschaft?.anschrift && !form.address?.trim()) setForm((f) => ({ ...f, address: w.liegenschaft?.anschrift ?? '' }));
              }}
            />
          )}
          <InputField id="w-standort"
            label="Standort (leer = Kundenadresse)"
            value={form.address ?? ''}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
          />
          <SelectField id="w-intervall"
            label="Intervall"
            value={String(form.intervallMonate)}
            onChange={(e) => setForm(mitTermin({ ...form, intervallMonate: Number(e.target.value) }))}
          >
            {INTERVALLE.map((m) => (
              <option key={m} value={m}>
                alle {m} Monate
              </option>
            ))}
          </SelectField>
          <InputField id="w-zuletzt"
            label="Zuletzt gewartet"
            type="date"
            value={form.zuletztAm ?? ''}
            max={heute}
            aria-invalid={wartungsTagFehler(form.zuletztAm, heute) ? true : undefined}
            onChange={(e) => setForm(mitTermin({ ...form, zuletztAm: e.target.value }))}
            onBlur={terminVorschlagen}
          />
          {wartungsTagFehler(form.zuletztAm, heute) && (
            // Die Warnung am Feld als Hinweislinie (Planlinie B8).
            <Hinweislinie stufe="fehl">{wartungsTagFehler(form.zuletztAm, heute)}</Hinweislinie>
          )}
          {tagGeaendert && (
            <div className="flex flex-wrap items-center">
              <Schalter id="w-berichtigen"
                label={`Der ${fmtDatum(bearbeitet?.zuletztAm)} war falsch — berichtigen`}
                an={berichtigen}
                onChange={(wert) => setBerichtigen(wert)}
              />
              <InfoHint about="Berichtigen">
                Mit Haken ersetzt der neue Tag den bisherigen im Verlauf der Anlage. Ohne Haken bleibt
                der bisherige Tag als eigene Wartung stehen — richtig, wenn wirklich noch einmal
                gewartet wurde.
              </InfoHint>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <InputField id="w-termin"
              label="Nächster Termin"
              pflicht
              type="date"
              value={form.faelligAm}
              onChange={(e) => setForm({ ...form, faelligAm: e.target.value })}
            />
            {form.zuletztAm && (
              <p className="text-meta text-ink-muted">
                Aus „zuletzt gewartet“ plus Intervall berechnet — für einen vereinbarten Ausweichtag änderbar.
              </p>
            )}
          </div>
          <InputField id="w-hinweis"
            label="Hinweis"
            placeholder="z. B. Schlüssel bei der Hausverwaltung"
            value={form.hinweis ?? ''}
            onChange={(e) => setForm({ ...form, hinweis: e.target.value })}
          />
          <div className="flex flex-wrap items-center">
            <Schalter id="w-aktiv"
              label="Vereinbarung läuft"
              an={form.aktiv}
              onChange={(wert) => setForm({ ...form, aktiv: wert })}
            />
            <InfoHint about="Vereinbarung läuft">
              Eine gekündigte Vereinbarung wird nicht gelöscht, sondern angehalten — die
              Historie ist der Grund, warum man den Kunden später wieder anruft.
            </InfoHint>
          </div>
          {/* Anlagendaten (M39): stand vorher, wenn überhaupt, im Freitext. Selten zu pflegen. */}
          <WeitereAngaben titel="Anlagendaten und Preis" offen={weitereOffen}>
            <InputField id="w-hersteller"
              label="Hersteller"
              placeholder="z. B. Vaillant"
              value={form.hersteller ?? ''}
              onChange={(e) => setForm({ ...form, hersteller: e.target.value })}
            />
            <InputField id="w-typ"
              label="Typ"
              placeholder="z. B. ecoTEC plus VC 206"
              value={form.typ ?? ''}
              onChange={(e) => setForm({ ...form, typ: e.target.value })}
            />
            <InputField id="w-seriennummer"
              label="Seriennummer"
              value={form.seriennummer ?? ''}
              onChange={(e) => setForm({ ...form, seriennummer: e.target.value })}
            />
            <ZahlWertFeld id="w-baujahr"
              label="Baujahr"
              placeholder="z. B. 2018"
              wert={form.baujahr ?? null}
              onWert={(n) => setForm({ ...form, baujahr: n == null ? null : Math.round(n) })}
            />
            {baujahrFehler(form.baujahr, heute) && (
              <Hinweislinie stufe="fehl">{baujahrFehler(form.baujahr, heute)}</Hinweislinie>
            )}
            <ZahlWertFeld id="w-preis"
              label="Preis je Wartung netto (€)"
              placeholder="leer = nicht vereinbart"
              wert={form.preis ?? null}
              onWert={(n) => setForm({ ...form, preis: n })}
            />
          </WeitereAngaben>
          <Pflichthinweis />
          <StandRueckfrage frage={standFrage} namen={FELDNAMEN} onEntscheiden={(ja) => {
            if (ja && standFrage) {
              const { liegenschaftId, topId, ...felder } = uebernommen({ ...form, ...ort }, standFrage);
              setForm(felder);
              setOrt({ liegenschaftId, topId });
            }
            setStandFrage(null);
          }} />
          {/* U4: Unumkehrbares („Löschen“) im ⋯, nie neben „Speichern“. */}
          <Fensteraktionen
            fest
            about="Wartung"
            haupt={<Button type="submit" disabled={speichert || !!standFrage}>{speichert ? 'Speichert …' : 'Speichern'}</Button>}
            zweit={<Button type="button" variant="ghost" onClick={formSchliessen}>Abbrechen</Button>}
            weitere={bearbeitet ? [{ label: 'Löschen …', onSelect: () => setToDelete(bearbeitet), danger: true }] : []}
          />
        </form>
      </BottomSheet>

      {erledigung && (
        <ConfirmDialog
          open
          title="Wartung erledigt eintragen"
          confirmLabel={speichert ? 'Trägt ein …' : 'Eintragen'}
          onConfirm={erledigtSpeichern}
          onCancel={() => setErledigung(null)}
        >
          <div className="space-y-3">
            <p className="text-fliess">
              {erledigung.wartung.customerName} · {erledigung.wartung.anlage}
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
              <InputField id="e-baustelle"
                label="Baustelle (optional)"
                placeholder="z. B. 2026-014"
                value={erledigung.baustelle}
                onChange={(e) => setErledigung({ ...erledigung, baustelle: e.target.value })}
              />
            </FormGrid>
            {/* Die Vorschau in einer Zeile, die Begründung hinter dem „i“ (Regel 9). */}
            <p className="flex flex-wrap items-center text-meta text-ink-muted">
              {/* Ein geleertes Datumsfeld ist kein Tag — vorher riss `naechsterTermin` die Seite ab. */}
              Nächster Termin: {erledigung.datum ? fmtDatum(naechsterTermin(erledigung.datum, erledigung.intervall)) : '—'}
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
          title="Baustelle für diese Wartung anlegen?"
          confirmLabel="Anlegen"
          confirmTone="primary"
          onConfirm={einplanenSpeichern}
          onCancel={() => setEinplanung(null)}
        >
          <div className="space-y-3">
            <p className="text-meta text-ink-muted">
              {einplanung.wartung.customerName} · {einplanung.wartung.anlage}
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
                Die Baustelle entsteht mit Kunde, Standort und der Anlage in der Beschreibung;
                einzuteilen ist sie danach im Einsatzplan. Die Abrechnungsart bleibt offen: was
                im Wartungsvertrag steht, weiß diese App nicht.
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
            {toDelete.customerName} · {toDelete.anlage}. Die Historie geht mit verloren. Wer die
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
