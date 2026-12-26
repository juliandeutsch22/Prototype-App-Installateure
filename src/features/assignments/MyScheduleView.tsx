import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAktualisierungsRunde } from '@/lib/aktualisieren';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import {
  listAssignmentsForUserInRange,
  listUpcomingAssignments,
} from '@/lib/db/assignments';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { listTermineImZeitraum } from '@/lib/db/termine';
import { listUsers } from '@/lib/db/users';
import TerminListe from '@/features/termine/TerminListe';
import { betrifftMich } from '@/features/termine/terminText';
import { meineAbwesenheit, listZaehlendeVacations, type Abwesenheit } from '@/lib/db/vacations';
import { useModul } from '@/lib/useModule';
import { liegenschaftZeile } from '@/features/liegenschaften/liegenschaftText';
import { listEinsatzMaterialForDate } from '@/lib/db/einsatzMaterial';
import { einsatzVorrat } from '@/lib/einsatzVorratLaden';
import type { GemerkterTag } from '@/lib/einsatzVorrat';
import StandOhneNetz from './StandOhneNetz';
import EinsatzKarte, { EinsatzKlappzeile, type EinsatzDaten } from './EinsatzKarte';
import { aktuellerEinsatz, nachBeginn, uhrzeit } from './aktuellerEinsatz';
import PlaeneListe from '@/features/projects/PlaeneListe';
import { planeVon, usePlaene } from '@/features/projects/usePlaene';
import type { AppUser, Assignment, Project, Vacation, EinsatzMaterial, Termin } from '@/types';
import type { WithId } from '@/lib/db/core';
import { getAustrianHolidayName, localDateStr, tageWort, todayStr } from '@/lib/time';
import { tagKurz, tagLang } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { useAbTablet } from '@/lib/useAbTablet';
import Card from '@/components/Card';
import Hinweiszeile from '@/components/Hinweiszeile';
import { useEinsatzWege } from './Einsatzaktionen';
import Angaben, { Nummer } from '@/components/Angaben';
import { useSeitenHilfe } from '@/components/SeitenHilfe';
import { Marke, Zustand } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import { List, ListRow } from '@/components/ListRow';
import MonthCalendar, { KalenderLegende } from '@/components/MonthCalendar';
import { LoadingState, ErrorState, EmptyState, TeilFehler } from '@/components/States';
import { ganztagsWeg } from './besetzung';
import { einsatzZeit } from './einsatzZeit';
import { wochenOrt } from './planungKopf';
import { montagDer } from './wochenplan';
import { gleicherTagImMonat } from './einsatzDaten';
import { stufeImEinsatz } from './stufeImEinsatz';
import KalenderAboKarte from './KalenderAboKarte';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';

/** Was „Mein Einsatzplan“ zuletzt geladen hat — für den zweiten Besuch (`useGemerkt`). */
interface EinsatzplanStand {
  /** Nur der laufende Monat; ein anderer lädt beim Blättern wie bisher. */
  monat: { fuer: string; rows: Assignment[] };
  naechste: Assignment[];
  urlaube: WithId<Vacation>[];
  projects: Project[];
  projekteFuer: string;
  abwesend: Abwesenheit[];
  termineMonat: { fuer: string; liste: Termin[] };
  termineKommend: Termin[];
  ruestlisten: { fuer: string; liste: WithId<EinsatzMaterial>[] };
  personen: AppUser[];
}

/** Beginn und Ende eines Einsatzes, ohne Sekunden. */
const spanne = (a: Assignment) => ({ von: a.zeitVon?.slice(0, 5), bis: a.zeitBis?.slice(0, 5) });

/** Der Tag aus der Adresse (`?tag=2026-11-23`, etwa aus „Meine Baustellen“) — oder `null`. */
function tagAusAdresse(tag: string | null): string | null {
  return tag && /^\d{4}-\d{2}-\d{2}$/.test(tag) && localDateStr(new Date(`${tag}T00:00:00`)) === tag ? tag : null;
}

/** Der Montag vor dem Monatsersten bis zum Sonntag nach dem Monatsletzten — was eine eingeklappte Woche zeigen kann. */
function rasterVon(jahr: number, monat: number): [string, string] {
  const erster = new Date(jahr, monat, 1);
  const letzter = new Date(jahr, monat + 1, 0);
  return [
    localDateStr(new Date(jahr, monat, 1 - ((erster.getDay() + 6) % 7))),
    localDateStr(new Date(jahr, monat + 1, (7 - letzter.getDay()) % 7)),
  ];
}

function tageWeiter(tag: string, tage: number): string {
  const d = new Date(`${tag}T00:00:00`);
  return localDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() + tage));
}

/**
 * Eigene Einsätze im Monatskalender — dieselbe Ansicht wie im Prototyp.
 *
 * Die reine Liste beantwortete nur „was kommt als Nächstes". Am Kalender
 * sieht ein Monteur dagegen auf einen Blick, an welchen Tagen er verplant
 * ist und welche noch frei sind — die Frage, die er tatsächlich stellt.
 */
export default function MyScheduleView() {
  const { user, company, einblick } = useAuth();
  const wege = useEinsatzWege();
  // Querverweise nur zeigen, wenn ihr Ziel ueberhaupt existiert — ein Link in
  // die Meldung „ist ausgeschaltet" ist eine Sackgasse.
  const zeitAn = useModul('zeiterfassung');
  const scheineAn = useModul('scheine');
  const urlaubAn = useModul('urlaub');
  const materialAn = useModul('material');
  const liegenschaftenAn = useModul('kunden.liegenschaften');
  /*
    DER LETZTE STAND (Stufe 3, `lib/zwischenspeicher.ts`): beim zweiten
    Besuch steht der Plan sofort da; frisch geholt wird im Hintergrund. Der
    Monat nur für den laufenden — blättert man, lädt er wie bisher.
  */
  // Ziehen zum Aktualisieren (F15): dieser Plan lädt selbst — die Runde lädt ihn neu.
  const runde = useAktualisierungsRunde();
  const { anfang, merken } = useGemerkt<EinsatzplanStand>(user ? schluessel('meinEinsatzplan', user, materialAn) : null);
  const heuteMonat = todayStr().slice(0, 7);
  const monatGemerkt = anfang?.monat?.fuer === heuteMonat ? anfang.monat : undefined;
  const [rows, setRows] = useState<Assignment[]>(() => monatGemerkt?.rows ?? []);
  const [projects, setProjects] = useState<Project[]>(() => anfang?.projects ?? []);
  const [loading, setLoading] = useState(() => monatGemerkt === undefined);
  /** Für welchen Monat `rows` geladen sind — ein anderer lädt sichtbar. */
  const monatFuer = useRef<string | null>(monatGemerkt?.fuer ?? null);
  const [error, setError] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  /*
    OHNE NETZ: heute und der nächste Arbeitstag aus dem Vorrat am Gerät (P-8).
    Leer, sobald der Monat geladen ist — dann zählt nur der frische Stand, und
    `nachNetz` holt nach, was daneben gescheitert war.
  */
  const [gemerkt, setGemerkt] = useState<GemerkterTag[]>([]);
  const zeigtGemerktes = useRef(false);
  const [nachNetz, setNachNetz] = useState(0);
  /** Ein Nebenladevorgang ist ausgefallen — der Kalender steht trotzdem. */
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  const [suche] = useSearchParams();
  const tagVorgabe = tagAusAdresse(suche.get('tag'));
  const [selected, setSelected] = useState(tagVorgabe ?? todayStr());
  /*
    AM HANDY KLAPPT DER MONAT NACH DEM TIPP ZUR WOCHE EIN (D1-C6): die Liste
    des Tages stand unter dem Monat, auf 375 px unter dem Bildrand — der Tipp
    änderte sichtbar nichts. Der Monat bleibt die erste Ansicht und ist einen
    Tipp entfernt; wer mit einem Tag herkommt (`?tag=`), will ihn gleich sehen.
  */
  const breit = useAbTablet();
  const [eineWoche, setEineWoche] = useState(tagVorgabe !== null);
  const kalender = useRef<HTMLDivElement>(null);
  const [getippt, setGetippt] = useState(0);
  const tagWaehlen = (tag: string) => {
    setSelected(tag);
    if (breit) return;
    setEineWoche(true);
    setGetippt((n) => n + 1);
  };
  // Erst nach dem Einklappen: der Kalender ist dann kürzer, und seine Woche soll unter der Kopfinsel stehen.
  useLayoutEffect(() => {
    if (getippt) kalender.current?.scrollIntoView?.({ block: 'nearest' });
  }, [getippt]);
  /*
    DER ANGEZEIGTE MONAT IST DER DES GEWÄHLTEN TAGES — aus ihm gerechnet,
    nicht daneben gehalten. Getrennt gehalten blieb der Tag beim Blättern im
    alten Monat stehen, dessen Einsätze nicht mehr geladen waren, und die
    Karte meldete „Kein Einsatz an diesem Tag“. Aus der Zeichenkette gelesen,
    NICHT über toISOString: das rechnet in UTC und liefert am Monatsersten
    vor 02:00 Uhr (Sommerzeit) noch den Vormonat.
  */
  const cursor = { year: Number(selected.slice(0, 4)), month: Number(selected.slice(5, 7)) - 1 };

  /** Die anstehenden Einsätze — „alle geplanten", unabhängig vom Kalender. */
  const [naechste, setNaechste] = useState<Assignment[]>(() => anfang?.naechste ?? []);
  /** Eigene Abwesenheiten im Zeitraum der nächsten Einsätze — Urlaub, ZA, Krank (M33). */
  const [abwesend, setAbwesend] = useState<Abwesenheit[]>(() => anfang?.abwesend ?? []);
  /*
    DIE ABWESENHEITEN KAMEN NICHT (P-5, Durchsicht 23.11.2026): dann ist
    „nichts ausgeblendet“ keine Auskunft. Die Einsätze bleiben sichtbar (wie
    bisher); ein Hinweis sagt es, mit „Erneut versuchen“.
  */
  const [abwesendUnklar, setAbwesendUnklar] = useState(false);
  const [abwesendVersuch, setAbwesendVersuch] = useState(0);

  /**
   * Die eigenen Urlaubsanträge — beantragte MIT eingeschlossen.
   *
   * Anders als in der Einsatzplanung, die nur genehmigten Urlaub zeigt: dort
   * geht es darum, wer sicher weg ist. Hier geht es um die Frage, die der
   * Monteur tatsächlich stellt — „habe ich im Juli frei, und ist das schon
   * entschieden?" Ein beantragter Urlaub gehört in diese Antwort, aber sichtbar
   * als das, was er ist.
   */
  const [urlaube, setUrlaube] = useState<WithId<Vacation>[]>(() => anfang?.urlaube ?? []);
  /*
    WAS SCHON DA IST (Analyse 10.10.2026): ohne diese Merker stand erst die
    Baustellennummer, dann der Kundenname, und „Kein kommender Urlaub
    beantragt“, bevor die Anträge überhaupt da waren.
  */
  const [naechsteGeladen, setNaechsteGeladen] = useState(() => anfang?.naechste !== undefined);
  const [urlaubeGeladen, setUrlaubeGeladen] = useState(() => anfang?.urlaube !== undefined);
  /** Für welche Baustellennummern die Stammdaten geholt sind. */
  const [projekteFuer, setProjekteFuer] = useState<string | null>(() => anfang?.projekteFuer ?? null);

  const prefix = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}`;

  /**
   * Der ANGEZEIGTE Monat, nicht die ganze Einsatzgeschichte.
   *
   * Vorher wurde jeder Einsatz geladen, den dieser Monteur je hatte — nach
   * zehn Jahren rund 2.200 Dokumente, um ein Monatsraster zu fuellen. Der
   * Kalender zeigt immer genau einen Monat; mehr braucht er nicht.
   */
  useEffect(() => {
    if (!user) return;
    // Steht der Monat schon da (gemerkt), bleibt er stehen; ein anderer lädt sichtbar.
    if (monatFuer.current !== prefix) setLoading(true);
    // Der Fehler gehört zu seinem Monat — ohne Netz kam man sonst nicht mehr zurück in den, der schon da war.
    setError(null);
    /*
      WER SCHNELL BLÄTTERT, BEKOMMT DEN LETZTEN MONAT, nicht die letzte
      Antwort. Ohne den Merker konnte die Antwort eines übersprungenen
      Monats nach der des angezeigten ankommen und dessen Liste ersetzen.
    */
    let weg = false;
    // Bis an die Ränder der ersten und letzten Woche: eingeklappt zeigt der Kalender auch die Tage daneben.
    listAssignmentsForUserInRange(user.companyId, user.uid, ...rasterVon(cursor.year, cursor.month))
      .then((r) => {
        if (weg) return;
        setRows(r);
        monatFuer.current = prefix;
        setGemerkt([]);
        if (zeigtGemerktes.current) {
          zeigtGemerktes.current = false;
          setNebenFehler(null);
          setNachNetz((n) => n + 1);
        }
        if (prefix === heuteMonat) merken({ monat: { fuer: prefix, rows: r } });
      })
      .catch(async (e: unknown) => {
        const tage = (await (await einsatzVorrat())?.gemerkteTage(user, e)) ?? [];
        if (weg) return;
        zeigtGemerktes.current = tage.length > 0;
        setGemerkt(tage);
        setError(grundAus(e, 'Deine Einsätze konnten nicht geladen werden.'));
      })
      .finally(() => {
        if (!weg) setLoading(false);
      });
    return () => {
      weg = true;
    };
  }, [user, prefix, cursor.year, cursor.month, heuteMonat, merken, runde, versuch]);

  /**
   * Die anstehenden Einsätze ab heute — die Frage „wo muss ich als Nächstes
   * hin?", die der Monatskalender allein nicht beantwortet: liegt der
   * nächste Einsatz im Folgemonat, sieht man ihn im aktuellen Raster nicht.
   */
  useEffect(() => {
    if (!user) return;
    // Ohne Hinweis stuende „keine kommenden Einsaetze" da, wo „nicht
    // geladen" gemeint ist — und der Monteur faehrt morgen nirgendwohin.
    listUpcomingAssignments(user.companyId, user.uid, todayStr())
      .then((n) => {
        setNaechste(n);
        merken({ naechste: n });
        // Für die Arbeit ohne Netz ans Gerät (P-8).
        void einsatzVorrat().then((v) => v?.einsaetzeMerken(user, n, materialAn));
      })
      .catch(() => setNebenFehler('Die kommenden Einsätze'))
      .finally(() => setNaechsteGeladen(true));
    // Nur, was hier zählt: abgelehnte und zurückgezogene Anträge zeigt diese Seite nicht.
    listZaehlendeVacations(user.companyId, user.uid, 50)
      .then((u) => { setUrlaube(u); merken({ urlaube: u }); })
      .catch(() => setUrlaube([]))
      .finally(() => setUrlaubeGeladen(true));
  }, [user, merken, runde, materialAn, nachNetz]);

  /*
    WER AN DEM TAG GANZTAGS WEG IST, HAT DORT KEINEN „NÄCHSTEN EINSATZ“
    (Testbericht 30.09.2026, M33). Vorher stand der Einsatz trotz
    Krankmeldung oben in der Liste; scheitert die Abfrage, bleibt die Liste
    wie bisher — mit Hinweis (P-5).

    DIE EIGENE ABWESENHEIT, nicht die des Wochenplans (P-2, Durchsicht
    23.11.2026): `wochenplan_abwesend` gab ohne „Wochenplan für alle“ nichts
    und über 62 Tage eine leere Menge — lag ein Einsatz weiter voraus,
    standen Einsätze an genehmigten Urlaubstagen in der Liste.
    `meineAbwesenheit` fragt über den ganzen Zeitraum bis zum spätesten
    Einsatz.
  */
  useEffect(() => {
    if (!user || naechste.length === 0) {
      setAbwesend([]);
      setAbwesendUnklar(false);
      return;
    }
    const bis = naechste.reduce((m, a) => (a.date > m ? a.date : m), naechste[0].date);
    let weg = false;
    Promise.resolve()
      .then(() => meineAbwesenheit(todayStr(), bis))
      .then((l) => {
        if (weg) return;
        const meine = l.filter((a) => a.userId === user.uid);
        setAbwesend(meine);
        setAbwesendUnklar(false);
        merken({ abwesend: meine });
      })
      .catch(() => {
        if (weg) return;
        setAbwesend([]);
        setAbwesendUnklar(true);
      });
    return () => {
      weg = true;
    };
  }, [user, naechste, merken, abwesendVersuch]);
  const anstehend = useMemo(
    () => naechste.filter((a) => !user || !ganztagsWeg(abwesend, user.uid, a.date)),
    [naechste, abwesend, user],
  );
  const ausgeblendet = naechste.length - anstehend.length;
  /*
    HEUTE STEHT SCHON DARÜBER (Analyse 03.10.2026, Paket 1). Ist der heutige
    Tag gewählt, zeigt die Karte oben seine Einsätze; „Nächste Einsätze“
    beginnt dann morgen. Ist ein anderer Tag gewählt, bleibt heute in der
    Liste — sonst stünde er nirgends.
  */
  const heuteGewaehlt = selected === todayStr();
  const kommende = useMemo(
    () => (anstehend.length === 0 ? gemerkt.flatMap((t) => t.einsaetze) : anstehend)
      .filter((a) => !heuteGewaehlt || a.date !== todayStr()),
    [anstehend, gemerkt, heuteGewaehlt],
  );

  /**
   * Baustellen-Stammdaten nur zu den Nummern, die tatsächlich vorkommen.
   *
   * Eingeplant zu sein heißt nicht, der Baustelle fest zugeordnet zu sein —
   * ohne die Stammdaten bliebe der Kundenname leer und Route und Anruf
   * fehlten. Vorher wurde dafür der gesamte Baustellenbestand des Betriebs
   * geladen; jetzt nur die paar, die auf dem Schirm sind.
   */
  const nummern = useMemo(
    () => [...new Set([...rows, ...naechste].map((a) => a.projectNumber))].sort(),
    [rows, naechste],
  );
  const nummernSchluessel = nummern.join('|');
  useEffect(() => {
    if (!user || nummern.length === 0) return;
    // Fehlen die Stammdaten, bleiben Kundenname, Route und Anruf leer —
    // stumm sieht das aus wie eine Baustelle ohne Kontakt.
    const fuer = nummernSchluessel;
    listProjectsByNumbers(user.companyId, nummern)
      .then((p) => { setProjects(p); merken({ projects: p, projekteFuer: fuer }); })
      .catch(() => setNebenFehler('Die Baustellendaten'))
      .finally(() => setProjekteFuer(fuer));
    // Am Inhalt haengen, nicht an der Array-Identitaet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, nummernSchluessel, nachNetz]);

  /*
    DIE PLÄNE DER BAUSTELLEN AUF DEM SCHIRM. Eingeteilt zu sein reicht, um
    sie zu sehen — die Datenbank lässt einen Monteur die Pläne jeder
    Baustelle lesen, auf der er einen Einsatz hat, auch ohne im Team zu
    stehen.
  */
  const { stand: plaene, neuLaden: plaeneNeu } = usePlaene(
    user?.companyId,
    projects.map((p) => p.id),
  );

  /** Einsätze je Tag des angezeigten Monats — die Zahlen im Kalender. */
  const marks = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of rows) {
      m.set(a.date, (m.get(a.date) ?? 0) + 1);
    }
    for (const t of gemerkt) if (t.einsaetze.length > 0) m.set(t.tag, t.einsaetze.length);
    return m;
  }, [rows, gemerkt]);

  /** Der gewählte Tag aus dem Vorrat — nur, solange der Monat mangels Netz nicht kam. */
  const ohneNetz = gemerkt.find((t) => t.tag === selected);
  const visible = useMemo(
    // Wie auf der Startseite nach Uhrzeit, ohne Uhrzeit zuletzt.
    () => (ohneNetz?.einsaetze ?? rows).filter((a) => a.date === selected).sort((a, b) => nachBeginn(spanne(a), spanne(b))),
    [rows, selected, ohneNetz],
  );
  const vollerEinsatz = selected === todayStr() ? aktuellerEinsatz(visible.map(spanne), uhrzeit(new Date())) : 0;

  /**
   * Die Rüstlisten des gewählten Tages.
   *
   * AUCH FÜR KOMMENDE TAGE, nicht nur für heute: den Bus lädt man am
   * Vorabend. Wer erst am Einsatzmorgen erfährt, was mitzunehmen ist, steht
   * um sieben vor einem Lager, in dem etwas fehlt.
   *
   * Ein Fehlschlag bleibt folgenlos — die Einteilung ist die Aufgabe dieser
   * Ansicht, das Material die Zugabe.
   */
  const [ruestlisten, setRuestlisten] = useState<WithId<EinsatzMaterial>[]>(
    () => (anfang?.ruestlisten?.fuer === todayStr() ? anfang.ruestlisten.liste : []),
  );
  useEffect(() => {
    if (!user || !materialAn) {
      setRuestlisten([]);
      return;
    }
    let verworfen = false;
    listEinsatzMaterialForDate(user.companyId, selected)
      .then((r) => {
        if (verworfen) return;
        setRuestlisten(r);
        if (selected === todayStr()) merken({ ruestlisten: { fuer: selected, liste: r } });
      })
      .catch(() => {
        if (!verworfen) setRuestlisten([]);
      });
    return () => {
      verworfen = true;
    };
  }, [user, selected, materialAn, merken, nachNetz]);

  /*
    DIE TERMINE (Plan 10.4): die, an denen ich teilnehme, und die auf einer
    Baustelle, auf der ich an dem Tag eingeteilt bin — ich nehme die
    Lieferung an. Einmal für den angezeigten Monat (der gewählte Tag), einmal
    für die nächsten acht Wochen (die Liste darunter). Ein Fehlschlag sagt
    es, hält aber den Plan nicht auf.
  */
  const [termineMonat, setTermineMonat] = useState<Termin[]>(
    () => (anfang?.termineMonat?.fuer === heuteMonat ? anfang.termineMonat.liste : []),
  );
  const [termineKommend, setTermineKommend] = useState<Termin[]>(() => anfang?.termineKommend ?? []);
  const [personen, setPersonen] = useState<AppUser[]>(() => anfang?.personen ?? []);
  useEffect(() => {
    if (!user) return;
    let weg = false;
    const letzter = new Date(cursor.year, cursor.month + 1, 0).getDate();
    listTermineImZeitraum(user.companyId, `${prefix}-01`, `${prefix}-${String(letzter).padStart(2, '0')}`)
      .then((t) => {
        if (weg) return;
        setTermineMonat(t);
        if (prefix === heuteMonat) merken({ termineMonat: { fuer: prefix, liste: t } });
      })
      .catch(() => {
        if (!weg) setNebenFehler('Die Termine');
      });
    return () => {
      weg = true;
    };
  }, [user, prefix, cursor.year, cursor.month, heuteMonat, merken, nachNetz]);
  useEffect(() => {
    if (!user) return;
    let weg = false;
    const ab = todayStr();
    const ende = new Date(`${ab}T00:00:00`);
    ende.setDate(ende.getDate() + 56);
    listTermineImZeitraum(user.companyId, ab, localDateStr(ende))
      .then((t) => {
        if (weg) return;
        setTermineKommend(t);
        merken({ termineKommend: t });
      })
      .catch(() => {
        if (!weg) setNebenFehler('Die Termine');
      });
    return () => {
      weg = true;
    };
  }, [user, merken, nachNetz]);
  const meineAmTag = useMemo(
    () => (user ? termineMonat.filter((t) => t.datum === selected && betrifftMich(t, user.uid, rows)) : []),
    [termineMonat, selected, rows, user],
  );
  const meineKommend = useMemo(
    () =>
      user
        ? termineKommend.filter(
            (t) => betrifftMich(t, user.uid, naechste) && !(heuteGewaehlt && t.datum === todayStr()),
          )
        : [],
    [termineKommend, naechste, user, heuteGewaehlt],
  );
  // Die Namen der übrigen Teilnehmer — nur, wenn es überhaupt Termine gibt.
  const mitTerminen = meineAmTag.length + meineKommend.length > 0;
  useEffect(() => {
    if (!user || !mitTerminen || personen.length > 0) return;
    listUsers(user.companyId).then((p) => { setPersonen(p); merken({ personen: p }); }).catch(() => undefined);
  }, [user, mitTerminen, personen.length, merken]);

  /** Fällt der gewählte Tag in einen eigenen Urlaub — und ist er entschieden? */
  const urlaubAmTag = useMemo(
    () =>
      urlaube.find(
        (v) =>
          (v.status === 'Genehmigt' || v.status === 'Beantragt') &&
          v.von <= selected &&
          v.bis >= selected,
      ),
    [urlaube, selected],
  );

  /** Die kommenden eigenen Urlaube — die Antwort auf „wann habe ich frei?". */
  const kommendeUrlaube = useMemo(() => {
    const heute = todayStr();
    return urlaube
      .filter((v) => (v.status === 'Genehmigt' || v.status === 'Beantragt') && v.bis >= heute)
      .sort((a, b) => a.von.localeCompare(b.von))
      .slice(0, 5);
  }, [urlaube]);

  const today = todayStr();
  /*
    NUR BEIM ERSTEN MAL STEHT DIE GANZE SEITE STILL. Beim Blättern bleibt der
    Kalender stehen, und nur die Karte des Tages lädt: vorher verschwand er
    samt Pfeil unter dem Finger, und ohne Netz blieb statt seiner die
    Fehlermeldung.
  */
  const tagLaedt = loading || (nummern.length > 0 && projekteFuer !== nummernSchluessel);
  const stand = useRef(false);
  if (!tagLaedt && naechsteGeladen && urlaubeGeladen) stand.current = true;
  const feiertag = getAustrianHolidayName(new Date(`${selected}T00:00:00`));
  // Die Legende hilft beim ersten Mal (D1-T20) — sie steht in der Hilfe der Seite.
  const legende = <KalenderLegende anzahl="Einsätze geplant" />;
  const legendeInHilfe = useSeitenHilfe('Kalender', legende);

  return (
    // Abstände der Designlinie „Fassung 3": 12 px am Telefon, 20 px am Schreibtisch.
    <div className="space-y-3 lg:space-y-5">
      <PageHeader ort={<Angaben teile={wochenOrt(montagDer(selected))} />} title="Mein Einsatzplan" subtitle="Deine geplanten Einsätze" />

      {nebenFehler && <TeilFehler was={nebenFehler} />}
      {plaene.zustand === 'fehler' && <TeilFehler was="Die Pläne" onRetry={plaeneNeu} />}
      {abwesendUnklar && (
        <Hinweiszeile stufe="warn" role="alert">
          <p>
            Abwesenheiten nicht geladen — Einsätze an Tagen, an denen du frei hast, sind deshalb nicht ausgeblendet.{' '}
            <button onClick={() => setAbwesendVersuch((n) => n + 1)} className="link-hinweis -my-3 inline-flex min-h-touch items-center">
              Erneut versuchen
            </button>
          </p>
        </Hinweiszeile>
      )}

      {!stand.current ? (
        <LoadingState />
      ) : (
        /*
          SPALTEN IN GANZEN ZELLEN (E72, 09.11.2026): der Kalender 18 Zellen
          (432 px), eine Zelle Fuge, die Liste nimmt den Rest der Spalte, die
          der Taktgeber auf ganze Zellen rundet. Mit 2 : 3 und 20 px Fuge lagen
          Kalender (439 px) und Liste (669 px) neben den Rasterlinien.
        */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[27rem_minmax(0,1fr)]">
          <div ref={kalender} className="space-y-3">
            <MonthCalendar
              year={cursor.year}
              month={cursor.month}
              selected={selected}
              onSelect={tagWaehlen}
              onShiftMonth={(delta) => setSelected((d) => gleicherTagImMonat(d, delta))}
              marks={marks}
              markLabel={(n) => `${n} ${n === 1 ? 'Einsatz' : 'Einsätze'}`}
              woche={eineWoche && !breit ? {
                onBlaettern: (delta) => setSelected((d) => tageWeiter(d, 7 * delta)),
                onGanzerMonat: () => setEineWoche(false),
              } : undefined}
            />
            {!legendeInHilfe && legende}
          </div>

          <div>
            <Card title={`Einsätze am ${tagLang(selected)}`} buendig>
              <div className="divide-y divide-line">
                {/*
                  Der Urlaub steht ÜBER den Einsätzen: fällt beides auf denselben
                  Tag, ist das der Widerspruch, den man sofort sehen muss. Der
                  Feiertag trägt im Kalender nur eine Tönung — hier heißt er.
                */}
                {(feiertag || urlaubAmTag) && (
                  <div className="plan-block space-y-3">
                    {feiertag && <p className="text-meta text-ink-muted">Feiertag: {feiertag}</p>}
                    {urlaubAmTag && (
                      <Hinweiszeile stufe={urlaubAmTag.status === 'Genehmigt' ? undefined : 'warn'}>
                        <p>
                          {urlaubAmTag.status === 'Genehmigt' ? (
                            <>
                              <strong>Urlaub</strong> — genehmigt
                              {urlaubAmTag.entschiedenVonName ? ` von ${urlaubAmTag.entschiedenVonName}` : ''}.
                            </>
                          ) : (
                            <>
                              <strong>Urlaub beantragt</strong> — noch nicht entschieden. Bitte noch nichts
                              fix buchen.
                            </>
                          )}
                        </p>
                      </Hinweiszeile>
                    )}
                  </div>
                )}
                {meineAmTag.length > 0 && (
                  <section aria-label="Termine an diesem Tag" className="plan-block">
                    <h3 className="section-label">Termine</h3>
                    <TerminListe termine={meineAmTag} personen={personen} mitAdresse />
                  </section>
                )}
                {ohneNetz && (
                  <div className="plan-block"><StandOhneNetz text={ohneNetz.text} onErneut={() => setVersuch((n) => n + 1)} /></div>
                )}
                {!ohneNetz && error ? (
                  <div className="plan-block"><ErrorState message={error} onRetry={() => setVersuch((n) => n + 1)} /></div>
                ) : !ohneNetz && tagLaedt ? (
                  <div className="plan-block"><LoadingState /></div>
                ) : visible.length === 0 ? (
                  <div className="plan-block">
                    <EmptyState>
                      Kein Einsatz an diesem Tag. Die Zahlen im Kalender zeigen, an welchen
                      Tagen du eingeplant bist.
                    </EmptyState>
                  </div>
                ) : visible.map((a, i) => {
                  const proj = (ohneNetz?.projekte ?? projects).find((p) => p.projectNumber === a.projectNumber);
                  const liste = (ohneNetz?.listen ?? ruestlisten).find((l) => l.projectNumber === a.projectNumber);
                  const eigenePlaene = planeVon(plaene, proj?.id);
                  const daten: EinsatzDaten = {
                    name: proj?.customerName ?? `Baustelle ${a.projectNumber}`,
                    projectNumber: a.projectNumber,
                    projectId: proj?.id,
                    datum: a.date,
                    zeit: einsatzZeit(a),
                    asHelper: !!a.asHelper,
                    aufgabe: a.comment,
                    adresse: proj?.address,
                    telefon: proj?.contactPhone,
                    kontaktName: proj?.contactName,
                    // Was mitzunehmen ist — abhakbar, auch am Vorabend.
                    material: materialAn && liste?.positionen ? { positionen: liste.positionen, geladen: liste.geladen ?? {}, eingeteilt: liste.uids } : undefined,
                    ohneNetz: !!ohneNetz,
                  };
                  /*
                    DERSELBE EINSATZ WIE AUF DER STARTSEITE (V11): der
                    laufende oder nächste als Karte, die übrigen als Zeilen in
                    der Reihenfolge des Tages. An einem anderen Tag der erste.
                  */
                  const voll = i === vollerEinsatz;
                  const karte = (
                    <EinsatzKarte
                      e={daten}
                      angebot={{ zeit: zeitAn, schein: scheineAn, wege }}
                      gross={voll}
                      haupt={voll}
                      ohneName={!voll}
                      marken={
                        <>
                          {/* „Heute“ war rot. Es ist kein Ausfall, sondern der Einsatz, der GERADE läuft. */}
                          {a.date === today && <Zustand stand="laeuft">Heute</Zustand>}{' '}
                          <Marke>{stufeImEinsatz(a.asHelper, user)}</Marke>
                        </>
                      }
                      // M02c: Haus und Top als Text — wohin genau im Haus.
                      zusatz={liegenschaftenAn && proj && liegenschaftZeile(proj) ? <p className="mt-1 text-fliess text-ink">{liegenschaftZeile(proj)}</p> : undefined}
                      anhang={plaene.zustand === 'bereit' && eigenePlaene.length > 0 ? (
                        <div className="mt-3">
                          <p className="teil-titel">Pläne und Dokumente</p>
                          <PlaeneListe dokumente={eigenePlaene} />
                        </div>
                      ) : undefined}
                    />
                  );
                  return voll ? <div key={a.id}>{karte}</div> : <EinsatzKlappzeile key={a.id} e={daten}>{karte}</EinsatzKlappzeile>;
                })}
              </div>
            </Card>

            {/*
              Alle anstehenden Einsätze, unabhängig vom Kalendermonat.
              Der Kalender zeigt immer genau einen Monat — liegt der nächste
              Einsatz am Ersten des Folgemonats, war er im aktuellen Raster
              schlicht nicht zu sehen, und die Ansicht behauptete damit, es
              stünde nichts an.
            */}
            {/* Zeilen der Linie „Lot“: bündig, Name oben, Tag und Uhrzeit darunter. */}
            <Card title="Nächste Einsätze" className="mt-6" buendig>
              {kommende.length === 0 ? (
                <EmptyState>
                  {gemerkt.length > 0 ? 'Weitere Einsätze gibt es erst wieder mit Verbindung.' : anstehend.length > 0 ? 'Nach heute ist nichts eingeplant.' : 'Zurzeit ist nichts eingeplant.'}
                </EmptyState>
              ) : (
                <List>
                  {kommende.slice(0, 15).map((a) => {
                    const proj = [...projects, ...gemerkt.flatMap((t) => t.projekte)].find((p) => p.projectNumber === a.projectNumber);
                    return (
                      <ListRow
                        key={a.id}
                        title={proj?.customerName ?? a.projectNumber}
                        subtitle={<Angaben teile={[tagKurz(a.date), einsatzZeit(a) && <Nummer>{einsatzZeit(a)}</Nummer>]} />}
                        zustand={
                          <>
                            {a.date === today && <Zustand stand="laeuft">Heute</Zustand>}
                            {stufeImEinsatz(a.asHelper, user) === 'Helfer' && <Marke>Helfer</Marke>}
                          </>
                        }
                      />
                    );
                  })}
                </List>
              )}
              {kommende.length > 15 && (
                <p className="blatt-einzug border-t border-line px-4 py-3 text-meta text-ink-muted">
                  und {kommende.length - 15} weitere — im Kalender nachschlagen.
                </p>
              )}
              {ausgeblendet > 0 && (
                <p className="blatt-einzug border-t border-line px-4 py-3 text-meta text-ink-muted">
                  {ausgeblendet === 1
                    ? 'Ein Einsatz liegt an einem Tag, an dem du abwesend bist — das Büro plant ihn neu.'
                    : `${ausgeblendet} Einsätze liegen an Tagen, an denen du abwesend bist — das Büro plant sie neu.`}
                </p>
              )}
            </Card>

            {meineKommend.length > 0 && (
              <Card title="Nächste Termine" className="mt-6">
                <TerminListe termine={meineKommend.slice(0, 10)} personen={personen} mitDatum mitAdresse />
                {meineKommend.length > 10 && (
                  <p className="mt-2 text-meta text-ink-muted">
                    und {meineKommend.length - 10} weitere — im Kalender nachschlagen.
                  </p>
                )}
              </Card>
            )}

            {/*
              „Wann habe ich frei, und ist es schon entschieden?" — die zweite
              Frage, mit der ein Monteur in diese Ansicht kommt. Sie hier zu
              beantworten spart den Anruf im Büro.
            */}
            {urlaubAn && (
            <Card
              title="Mein Urlaub"
              buendig
              className="mt-6"
              action={
                <Link to="/vacations" className="link-weiter text-meta">
                  Beantragen
                </Link>
              }
            >
              {kommendeUrlaube.length === 0 ? (
                <EmptyState>Kein kommender Urlaub beantragt.</EmptyState>
              ) : (
                <List>
                  {kommendeUrlaube.map((v) => (
                    <ListRow
                      key={v.id}
                      title={v.von === v.bis ? tagKurz(v.von) : `${tagKurz(v.von)} – ${tagKurz(v.bis)}`}
                      zustand={<Zustand stand={v.status === 'Genehmigt' ? 'erledigt' : 'achtung'}>{v.status}</Zustand>}
                      wert={<span className="text-meta text-ink-muted">{tageWort(Number(v.tage))}</span>}
                    />
                  ))}
                </List>
              )}
            </Card>
            )}

            {/*
              Ganz unten: einmal eingerichtet, braucht man die Karte nicht
              mehr. Nur, wenn der Betrieb es erlaubt; der Supportzugang liest
              mit und legt nichts an.
            */}
            {company?.kalenderAboErlaubt && !einblick && user && <KalenderAboKarte userId={user.uid} />}
          </div>
        </div>
      )}
    </div>
  );
}
