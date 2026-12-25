import Zeitkorrekturen, { KorrekturAnfordern } from './Zeitkorrekturen';
import ZeitsitzungPanel from './ZeitsitzungPanel';
import ArbeitstagKarte from './ArbeitstagKarte';
import { Fragment, useEffect, useRef, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { keepPreviousData } from '@tanstack/react-query';
import { schluessel, useZwischengespeichert } from '@/lib/zwischenspeicher';
import { useAuth } from '@/app/AuthContext';
import { nachtzeitVon } from '@/lib/lohnregeln';
import {
  subscribeOwnEntriesInRange,
  deleteTimeEntry,
} from '@/lib/db/timeEntries';
import { getUserByUid } from '@/lib/db/users';
import { getGeburtsdatum } from '@/lib/db/arbeitszeitGrenzen';
import { buerobuchungGesperrt } from '@/features/accounting/arbeitszeitGrenzen';
import {
  gezaehlteWegzeit,
  zeitkontoMin,
  fmtMin,
  fmtDauer,
  calcOverallSaldo,
  dezemberHalbtage,
  getISOWeek,
  localDateStr,
  offeneWerktage,
  type SaldoResult,
  todayStr,
  tageWort,
  tagesStatusName,
} from '@/lib/time';
import { tageMitEchterDoppelung } from '@/lib/tagesbuchungen';
import { canEditTime, fuehrtZeitkonto } from '@/lib/permissions';
import { abgeschlosseneMonate, listMonatsabschluesse, listZeitkontoBuchungen, zeitkontoSaldo } from '@/lib/db/zeitkonto';
import { listVerlaufZeitraum } from '@/lib/db/zeitbuchungVerlauf';
import Aenderungsprotokoll from './Aenderungsprotokoll';
import type { WithId } from '@/lib/db/core';
import type { TimeEntry, AppUser, WorkSheet } from '@/types';
import { listOwnWorkSheetsSince } from '@/lib/db/workSheets';
import {
  offeneNachtraege,
  NACHTRAG_TAGE,
} from '@/features/worksheets/zeitNachtrag';
import InfoHint from '@/components/InfoHint';
import Icon from '@/components/Icon';
import Card from '@/components/Card';
import Metric, { MetricRow } from '@/components/Metric';
import { Marke, Warnung, Zustand } from '@/components/Badge';
import Zeitmarker from './Zeitmarker';
import { zuschlagszeit, hatZuschlaege } from '@/features/accounting/zuschlaege';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import Abschnitt from '@/components/Abschnitt';
import PageHeader from '@/components/PageHeader';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import { useToast } from '@/components/Toast';
import TimeForm from './TimeForm';
import BottomSheet from '@/components/BottomSheet';
import { useAmHandy, useFormularPlatz } from '@/lib/breiten';
import { useModul } from '@/lib/useModule';
import { KrankmeldungFenster } from '@/features/vacations/Krankmeldungen';
import { ErrorState, EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import AntragKnopf, { FreistellungKnopf } from '@/features/time/AntragKnopf';
import { datumAT, tagKurz, tagLang } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import Angaben, { Nummer } from '@/components/Angaben';
import { offeneAngaben } from '@/lib/zeitfelder';
import { useFeldsatz, useFeldwerte } from './useZeitfelder';
import ZeitfeldAngaben from './ZeitfeldAngaben';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import WocheAufEinenBlick from './WocheAufEinenBlick';
import NochNichtGesendet from './NochNichtGesendet';
import { entwurfAlsEintrag, zeitEntwurfEntfernen, type ZeitEntwurf } from '@/lib/zeitEntwuerfe';

/** Wie viele Monate die Liste zunaechst zurueckreicht. */
const MONATE_JE_SEITE = 3;

/** Wochenschlüssel 'KW n / JJJJ' für ein Datum. */
function weekKey(d: Date): string {
  const { week, year } = getISOWeek(d);
  return `KW ${week} / ${year}`;
}

/** Der Sonntag der laufenden Woche als 'JJJJ-MM-TT' — was danach liegt, kommt erst. */
function wochenende(heute: Date): string {
  const d = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate());
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return localDateStr(d);
}

/** „Unterricht 06:00 Std  Weg 01:00 Std“ — eine Angabe, damit sie neben dem Status in einer Zeile bleibt. */
function schultag(e: TimeEntry): ReactNode {
  const teile = [['Unterricht', e.unterrichtMin], ['Weg', e.wegzeitMin]] as const;
  const da = teile.filter(([, minuten]) => minuten);
  if (da.length === 0) return null;
  return da.map(([wort, minuten], i) => (
    <Fragment key={wort}>
      {i > 0 && <span className="angaben-abstand"> </span>}
      {wort} <Nummer>{fmtDauer(minuten!)}</Nummer>
    </Fragment>
  ));
}

/** Schlüssel des Abschnitts „Kommende Wochen" beim Auf- und Zuklappen — keine KW. */
const KOMMEND = 'kommend';

// Feste leere Werte: ein neues `[]` je Zeichnen rechnete Saldo und Hinweise jedes Mal neu.
const KEINE_SCHEINE: WithId<WorkSheet>[] = [];

/**
 * Zeiterfassung — der vertikale Schnitt: Mitarbeiter erfasst -> Datenbank ->
 * hier live sichtbar, inkl. portiertem Saldo.
 */
/**
 * Der Zeitraum der Liste: die letzten `monate` Monate und ein Jahr voraus
 * (siehe unten). EINE Stelle, weil das Änderungsprotokoll (E50) denselben
 * Zeitraum zeigt wie die Liste darüber.
 */
function listenZeitraum(monate: number): { ab: string; bis: string } {
  const voraus = new Date();
  voraus.setFullYear(voraus.getFullYear() + 1);
  const ab = new Date();
  ab.setMonth(ab.getMonth() - monate);
  return { ab: localDateStr(ab), bis: localDateStr(voraus) };
}

export default function TimeView() {
  const { user, company } = useAuth();
  const halbeTage = dezemberHalbtage(company);
  const toast = useToast();
  /** Die angezeigte Liste — nur das Fenster, nicht die ganze Geschichte. */
  const [entries, setEntries] = useState<WithId<TimeEntry>[]>([]);
  /*
    SIND DIE GRUNDLAGEN DA? (Analyse 10.10.2026) Vorher rechneten Saldo und
    Hinweise aus leeren Listen, solange diese noch luden: ein Monteur sah
    kurz −9.663 Std. und „1.258 Tage ohne Buchung“, weil jeder Werktag seit
    Eintritt als fehlend zählte. Beide Merker (`scheineGeladen`,
    `saldoGeladen` weiter unten) gehen auch bei einem Fehler auf „fertig“ —
    dann sagt es die Fehlerzeile.

    ZWISCHENGESPEICHERT (Stufe 3, `lib/zwischenspeicher.ts`): Stammdatenblatt,
    eigene Scheine und die Grundlage des Saldos stehen beim zweiten Besuch
    sofort da und werden im Hintergrund frisch geholt.
  */
  /*
    AUS DER ADRESSE (Startseite, Nachtest 01.10.2026): `?datum=JJJJ-MM-TT`
    belegt das Formular mit diesem Tag vor, `?filter=fehlend` zeigt oben die
    Tage ohne Buchung der letzten fünf Wochen — dieselbe Rechnung wie auf
    der Startseite.
  */
  const [adresse] = useSearchParams();
  // Von der Startseite mit dem heutigen Einsatz („Zeit erfassen“): die Baustelle laut Plan als Vorschlag für den Timer.
  const { state: ortStand, key: ortSchluessel } = useLocation();
  const vonStart = (ortStand ?? null) as { projectNumber?: string } | null;
  const zeigeFehlende = adresse.get('filter') === 'fehlend';
  /** Was aus einem offenen Nachtrag ins Formular übernommen wurde. */
  const [vorbelegung, setVorbelegung] = useState<(NonNullable<ComponentProps<typeof TimeForm>['vorbelegung']> & {
    date: string;
    projectNumber: string;
  }) | null>(() => {
    const tag = adresse.get('datum');
    return tag && /^\d{4}-\d{2}-\d{2}$/.test(tag) && tag <= todayStr() ? { date: tag, projectNumber: '' } : null;
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<WithId<TimeEntry> | null>(null);
  /*
    DER GEÖFFNETE ENTWURF (Z4): eine Buchung, die der Server abgelehnt hat
    oder die aus dem Ausgangsfach zurückgeholt wurde. Ist sie gebucht, ist
    der Entwurf erledigt; abgebrochen bleibt er liegen.
  */
  const [offenerEntwurf, setOffenerEntwurf] = useState<ZeitEntwurf | null>(null);
  const [gespeichert, setGespeichert] = useState(0);
  /*
    AM HANDY KOMMT DAS FORMULAR ALS BLATT VON UNTEN (C6, E90). Vorher war die
    Seite über 2.000 px lang, davon 900 px Formular vor den eigenen
    Einträgen. Jetzt stehen Saldo, Arbeitstag und Einträge oben; „Neuer
    Eintrag“, Bearbeiten, „Nachtragen“ und „Zeit nachtragen“ öffnen dasselbe
    Formular als Blatt, vorbelegt — wie „Arbeitstag prüfen“. Ab dem Tablet
    bleibt es auf der Seite. Kommt jemand mit einer Baustelle oder Zeiten
    hierher („Zeit von Hand eintragen“, „Wie zuletzt buchen“), ist das Blatt
    gleich offen.
  */
  const amHandy = useAmHandy();
  /*
    IST DIE ZEITERFASSUNG AUSGESCHALTET, sagt es die Seite — auch am Handy,
    wo das Formular (und mit ihm dieser Satz) sonst erst im Blatt stünde;
    „Neuer Eintrag“ gibt es dann nicht. Vorhandenes bleibt lesbar.
  */
  const erfassungAn = useModul('zeiterfassung');
  const [blatt, setBlatt] = useState(() => {
    const s = vonStart as { projectNumber?: string; startTime?: string; vonHand?: boolean } | null;
    return !!(s?.vonHand || s?.projectNumber || s?.startTime);
  });
  /* „Zeit nachtragen“ hinter dem Plus (V11), während man schon hier steht: dieselbe Seite, ein neuer Aufruf — das Blatt geht trotzdem auf. */
  const aufruf = useRef(ortSchluessel);
  useEffect(() => {
    if (aufruf.current === ortSchluessel) return;
    aufruf.current = ortSchluessel;
    if ((vonStart as { vonHand?: boolean } | null)?.vonHand) setBlatt(true);
  }, [ortSchluessel, vonStart]);
  const [toDelete, setToDelete] = useState<WithId<TimeEntry> | null>(null);
  /** Die Krankmeldung, die gerade offen ist — von einem Krank-Tag aus. */
  const [meldung, setMeldung] = useState<string | null>(null);
  /** Wie viele Monate zurück die Liste reicht. */
  const [monate, setMonate] = useState(MONATE_JE_SEITE);

  /**
   * Das eigene Stammdatenblatt — Wochenstunden, Arbeitstage, Eintritt.
   *
   * DER FEHLSCHLAG DARF NICHT STUMM SEIN. Vorher stand hier
   * `catch(() => undefined)`: blieb `profile` null, rechnete der Saldo nicht,
   * und die Kachel zeigte „Kein Startdatum konfiguriert" — also einen
   * Einrichtungsfehler, den niemand beheben kann, für ein Netzproblem. Der
   * Monteur sieht dann eine Aussage über seine Stammdaten, wo eine über die
   * Verbindung stehen müsste.
   */
  const profilAbfrage = useZwischengespeichert<AppUser | null>({
    queryKey: user ? schluessel('stammdatenblatt', user) : ['stammdatenblatt'],
    enabled: !!user,
    queryFn: () => getUserByUid(user!.companyId, user!.uid),
  });
  const profile = profilAbfrage.data ?? null;

  /*
    DAS EIGENE GEBURTSDATUM — nur für eine Frage (Runde 3, M2): Hat das Büro
    für mich unter 18 eine Zeit über der Grenze gebucht, ändert oder löscht
    sie nur das Büro; dann stehen die Knöpfe gar nicht erst da. Sperren tut
    die Datenbank. Fehlt die Antwort, bleiben die Knöpfe — die Datenbank
    sagt beim Versuch, warum es nicht geht.
  */
  const [geburtsdatum, setGeburtsdatum] = useState<string | null>(null);
  useEffect(() => {
    if (!user || canEditTime(user.role)) return;
    let verworfen = false;
    Promise.resolve()
      .then(() => getGeburtsdatum(user.companyId, user.uid))
      .then((d) => { if (!verworfen) setGeburtsdatum(d); })
      .catch(() => undefined);
    return () => {
      verworfen = true;
    };
  }, [user]);

  /**
   * Die ANGEZEIGTEN Eintraege: ein Fenster von einigen Monaten, live.
   *
   * Vorher abonnierte diese Ansicht jede Buchung des Mitarbeiters seit
   * Eintritt und hielt sie im Speicher, um die letzten Wochen darzustellen.
   * Nach zehn Jahren sind das rund 2.200 Dokumente in einem dauerhaft
   * offenen Abo, das bei jeder Aenderung nachlaedt.
   */
  useEffect(() => {
    if (!user) return;
    setLoading(true);
    /*
      AUCH WAS NOCH KOMMT. Eine Krankmeldung bis Freitag, ein genehmigter
      Urlaub im nächsten Monat — beides steht schon im Zeitkonto, und die
      Liste ist der Ort, an dem man es sieht und von dem aus man zur Meldung
      kommt. Bis heute geladen, fehlte beides; der Hinweis in der Maske („in
      der Liste auf Krankmeldung tippen") lief ins Leere. Ein Jahr voraus
      reicht für jeden Urlaub. Der Saldo zählt Künftiges nicht mit.
    */
    const { ab, bis } = listenZeitraum(monate);
    return subscribeOwnEntriesInRange(
      user.companyId,
      user.uid,
      ab,
      bis,
      (rows) => {
        setEntries(rows);
        // Ein früherer Ladefehler gilt nicht mehr, sobald die Liste wieder da ist (Z10).
        setError(null);
        setLoading(false);
      },
      (e) => {
        setError(grundAus(e, 'Deine Einträge konnten nicht geladen werden.'));
        setLoading(false);
      },
    );
  }, [user, monate]);

  /**
   * Woran der Saldo TATSÄCHLICH hängt.
   *
   * `entries` ist bei jeder Meldung der Live-Verbindung ein neues Array —
   * auch dann, wenn sich inhaltlich nichts geändert hat. An der
   * Array-Identität hängend rechnete der Saldo deshalb doppelt, mit zwei
   * vollen Abfragen je Buchung. Unter Firestore kam die Meldung sogar
   * zweimal (Zwischenspeicher, dann Server); der Fehler wäre ohne das
   * genauso da, nur seltener sichtbar.
   */
  const eintraegeSchluessel = useMemo(
    () =>
      entries
        .map((e) => `${e.id}:${e.date}:${e.status}:${e.startTime ?? ''}-${e.endTime ?? ''}:${e.breakDuration ?? 0}`)
        .join('|'),
    [entries],
  );

  /**
   * Die eigenen Scheine der letzten zwei Wochen holen.
   *
   * STILL BEI EINEM FEHLER, und das ist Absicht: der Nachtrag-Hinweis ist
   * eine ZUSATZangabe. Fiele die ganze Zeiterfassung aus, weil diese Abfrage
   * nicht durchkommt, wäre das Verhältnis zwischen Nutzen und Schaden verkehrt
   * herum — gebucht werden muss auch dann.
   */
  /*
    Die eigenen unterschriebenen Scheine der letzten zwei Wochen — für die
    Frage, wozu noch kein Zeiteintrag existiert. Eng gefasst geholt, weil
    jeder Schein die beiden Unterschriftsbilder mitträgt und damit rund
    70 KB wiegt.
  */
  const scheineAb = (() => {
    const ab = new Date();
    ab.setDate(ab.getDate() - NACHTRAG_TAGE);
    return localDateStr(ab);
  })();
  const scheineAbfrage = useZwischengespeichert<WithId<WorkSheet>[]>({
    queryKey: user ? schluessel('eigeneScheine', user, scheineAb) : ['eigeneScheine'],
    enabled: !!user,
    queryFn: () => listOwnWorkSheetsSince(user!.companyId, user!.uid, scheineAb),
  });
  const eigeneScheine = scheineAbfrage.data ?? KEINE_SCHEINE;
  // Auch ein Fehler ist „fertig“: dann gibt es eben keinen Hinweis (siehe oben).
  const scheineGeladen = !scheineAbfrage.isPending || scheineAbfrage.isError;

  const eintritt = profile?.appStartDate ?? null;
  /*
    DER SALDO AUS DER DATENBANK (Durchsicht 15.11.2026, L1) — eine Zeile, auch
    mit eigenem Tagessoll je Wochentag. Vorher holte dieser Weg alle Buchungen
    seit dem Eintritt; die Bilanzen sagten nicht, auf welchen Wochentag Krank-
    und Urlaubstage fielen. Gerechnet mit der Arbeitszeit, die an jedem Tag
    galt (Z3).

    Der INHALT der Einträge im Schlüssel, nicht das Array: nach dem Buchen
    oder Löschen muss der Saldo neu geholt werden, nach einem bloßen
    Schnappschuss ohne Änderung nicht. Bis die neue Zahl da ist, bleibt die
    alte stehen (`keepPreviousData`) — wie bisher, ohne Platzhalter
    zwischen zwei Buchungen. Erst mit den Einträgen: vorher holte er einmal
    umsonst.
  */
  const saldoAbfrage = useZwischengespeichert<SaldoResult>({
    queryKey: user && eintritt
      ? schluessel('zeitkontoSaldo', user, eintritt, eintraegeSchluessel)
      : ['zeitkontoSaldo'],
    enabled: !!user && !!eintritt && !loading,
    placeholderData: keepPreviousData,
    queryFn: () => zeitkontoSaldo(user!.uid),
  });
  // Die letzte Auszahlung (Z-3) steht beim Saldo: sonst sähe es aus, als fehlten Stunden. Ohne sie bleibt es beim Saldo.
  const auszahlungen = useZwischengespeichert({
    queryKey: user && eintritt ? schluessel('zeitkontoBuchungen', user, eintritt) : ['zeitkontoBuchungen'],
    enabled: !!user && !!eintritt && !loading,
    queryFn: () => listZeitkontoBuchungen(user!.companyId, { uid: user!.uid, von: eintritt! }),
  });
  const zuletztAusbezahlt = auszahlungen.data?.find((b) => b.art === 'ausbezahlt');
  /*
    ZAHL UND ZUSATZ ZUGLEICH: käme „ausbezahlt …“ nach dem Saldo, bräche die
    Zeile am Handy um und schöbe die Liste unter dem Finger. Gewartet wird nur
    auf den ersten Versuch — ohne Netz oder nach einem Fehler steht der Saldo allein.
  */
  const zusatzUnterwegs = auszahlungen.isFetching && !auszahlungen.isFetched;
  const saldoGeladen = (saldoAbfrage.data !== undefined && !zusatzUnterwegs) || saldoAbfrage.isError;

  /*
    ABGESCHLOSSENE MONATE (Durchsicht 15.11.2026, Z6, E1): dort ist eine
    Zeile nicht mehr zu bearbeiten oder zu löschen — die Datenbank lehnt es
    ab, die Zeile sagt es vorher und bietet den Korrekturantrag an. Nur, wenn
    der Betrieb den Monatsabschluss führt; scheitert das Laden, bleibt es
    beim Zustand ohne Sperre — die Datenbank sperrt trotzdem.
  */
  const abschlussAn = company?.zeitMonatsabschluss === true;
  const abschlussAbfrage = useZwischengespeichert({
    queryKey: user ? schluessel('monatsabschluesse', user) : ['monatsabschluesse'],
    enabled: !!user && abschlussAn,
    queryFn: () => listMonatsabschluesse(user!.companyId),
  });
  const abgeschlossen = useMemo(
    () => abgeschlosseneMonate(abschlussAbfrage.data ?? [], abschlussAn),
    [abschlussAbfrage.data, abschlussAn],
  );

  /*
    Auch die Grundlage des Saldos darf nicht stumm ausbleiben (siehe beim
    Stammdatenblatt): er ist die Zahl, auf die es dem Monteur ankommt.
    „Erneut versuchen“ holt beides — vorher nur das Stammdatenblatt, und der
    Saldo blieb aus.
  */
  const profilFehler = profilAbfrage.isError || saldoAbfrage.isError;
  const profilLaden = () => {
    void profilAbfrage.refetch();
    if (eintritt) void saldoAbfrage.refetch();
  };

  const saldo = useMemo(() => {
    if (!profile) return null;
    // Ohne Saldo-Start rechnet die Datenbank nichts — die App sagt dasselbe wie bisher.
    if (!profile.appStartDate) return calcOverallSaldo(profile, [], halbeTage, []);
    return saldoAbfrage.data ?? null;
  }, [profile, saldoAbfrage.data, halbeTage]);

  /**
   * Belegte Tage aus dem geladenen Fenster — die SOFORTIGE Antwort auf die
   * Doppelbuchungs-Frage. Fuer Tage ausserhalb fragt das Formular gezielt
   * beim Server nach.
   */

  /**
   * Tage mit MEHR ALS EINEM Eintrag.
   *
   * WARUM DAS SICHTBAR SEIN MUSS. Die Doppelbuchungs-Sperre vor dem Speichern
   * hat eine Frist von drei Sekunden: antwortet der Server nicht rechtzeitig,
   * wird trotzdem gebucht. Das ist der richtige Tausch — eine Zeit, die sich
   * nicht buchen lässt, kostet den Monteur den Nachtrag am Abend. Aber der
   * Preis dafür ist, dass auf einer zähen Verbindung zwei Einträge am selben
   * Tag entstehen KÖNNEN.
   *
   * Bis hierher war die Begründung „ein Duplikat sieht man ja in der
   * Übersicht" schlicht falsch: zwei Einträge am selben Tag sahen aus wie
   * zwei gewöhnliche Zeilen. Der Saldo zählte beide, und niemand hätte einen
   * Anlass gehabt hinzusehen. Genau so entsteht eine falsche Zahl auf dem
   * Lohnzettel.
   */
  /**
   * NICHT MEHR JEDER TAG MIT ZWEI EINTRAEGEN.
   *
   * Diese Warnung zaehlte bisher die Eintraege je Tag. Seit ein Monteur
   * mehrere Baustellen an einem Tag buchen darf, waere das die Mehrzahl
   * seiner normalen Tage — und eine Warnung, die taeglich grundlos
   * erscheint, wird nach einer Woche nicht mehr gelesen, auch dann nicht,
   * wenn sie einmal recht hat.
   *
   * Gemeldet wird deshalb nur noch, was den Saldo wirklich verfaelscht:
   * dieselbe Baustelle zweimal, zwei Eintraege ohne Baustelle, oder ein
   * ganztaegiger Status neben irgendeinem anderen Eintrag — auch neben
   * Arbeitszeit (siehe `lib/tagesbuchungen.ts`).
   */
  const doppelteTage = useMemo(() => tageMitEchterDoppelung(entries), [entries]);

  /**
   * Jüngster Anwesenheitseintrag mit Zeitspanne — Vorlage für „wie zuletzt".
   * Krank- und Urlaubstage taugen nicht als Vorlage, sie tragen keine Zeiten.
   */
  /** Tage ohne Buchung der letzten fünf Wochen — wie auf der Startseite (`LUECKEN_TAGE`). */
  const fehlendeTage = useMemo(() => {
    if (!zeigeFehlende || !profile || !fuehrtZeitkonto(profile)) return [];
    const von = new Date();
    von.setDate(von.getDate() - 35);
    return offeneWerktage(profile, entries, von, new Date());
  }, [zeigeFehlende, profile, entries]);

  const lastEntry = useMemo(
    () =>
      [...entries]
        .filter((e) => e.status === 'Anwesend' && e.startTime && e.endTime)
        .sort((a, b) => b.date.localeCompare(a.date))[0],
    [entries],
  );

  /*
    WAS NACH DIESER WOCHE LIEGT, STEHT FÜR SICH (Rückmeldung vom 29.09.2026).
    Die Liste lädt ein Jahr voraus, damit genehmigter Urlaub und Betriebs-
    urlaub zu sehen sind. Nach Wochen absteigend sortiert, stand der Urlaub
    im Jänner damit ganz oben, und die laufende Woche — die, in der gebucht
    wird — rutschte darunter. Jetzt bündelt ein zugeklappter Abschnitt alles
    Kommende, in zeitlicher Reihenfolge: der nächste Tag zuerst. Künftige
    Tage DIESER Woche bleiben in ihr; sie gehören zu dem, was gerade läuft.
  */
  const { kommend, byWeek } = useMemo(() => {
    const grenze = wochenende(new Date());
    const kommend = entries
      .filter((e) => e.date > grenze)
      .sort((a, b) => a.date.localeCompare(b.date));
    // Nach Woche gruppieren, neueste zuerst.
    const sorted = entries
      .filter((e) => e.date <= grenze)
      .sort((a, b) => b.date.localeCompare(a.date));
    const groups = new Map<string, WithId<TimeEntry>[]>();
    for (const e of sorted) {
      const key = weekKey(new Date(`${e.date}T00:00:00`));
      const list = groups.get(key) ?? [];
      list.push(e);
      groups.set(key, list);
    }
    return { kommend, byWeek: [...groups.entries()] };
  }, [entries]);

  /*
    DIE WOCHEN KLAPPEN AUF UND ZU. Über Monate stand hier eine einzige lange
    Liste; gesucht wird aber fast immer in der letzten Woche. Offen ist
    deshalb die neueste Woche — und jede Woche mit einer doppelten Buchung,
    denn der Hinweis oben schickt genau dorthin. Alles andere zeigt im Kopf
    Summe und Anzahl und klappt mit einem Tipp auf. Was jemand selbst auf-
    oder zuklappt, gilt vor der Voreinstellung.
  */
  const [umgeklappt, setUmgeklappt] = useState<Record<string, boolean>>({});
  const wocheOffen = (woche: string, rows: WithId<TimeEntry>[], index: number) =>
    umgeklappt[woche] ?? (index === 0 || rows.some((e) => doppelteTage.has(e.date)));
  // Das Kommende ist zu — ausser es gibt sonst nichts zu sehen, oder darin
  // ist doppelt gebucht.
  const kommendOffen =
    umgeklappt[KOMMEND] ?? (byWeek.length === 0 || kommend.some((e) => doppelteTage.has(e.date)));

  /**
   * Die eigenen Zuschlagsstunden im angezeigten Fenster.
   *
   * WARUM DAS HIER STEHT. Nacht- und Notdienststunden gehen seit dem
   * 08.09.2026 in die Lohnausleitung ein — der Zuschlag ist ein Anspruch nach
   * Kollektivvertrag. Sichtbar war er damit aber nur, wenn das Büro eine CSV
   * zog: der Mann selbst sah in seinem Zeitkonto nichts davon und konnte
   * nicht prüfen, ob überhaupt gezählt wird, was er gearbeitet hat.
   *
   * GERECHNET WIRD AUS DEN EINTRÄGEN, DIE OHNEHIN DA SIND — kein zusätzliches
   * Feld, keine zweite Abfrage, kein Nachtlauf. Die Kachel gilt damit für
   * genau das Fenster, das die Liste zeigt, und das steht im Beipacktext.
   * Ein gespeicherter Wert liefe irgendwann auseinander; hier kann er das
   * nicht.
   */
  const nacht = useMemo(() => nachtzeitVon(company), [company]);
  const zuschlag = useMemo(() => zuschlagszeit(entries, halbeTage, nacht), [entries, halbeTage, nacht]);

  /**
   * Summe der TATSÄCHLICH aktuellen Kalenderwoche. Vorher wurde die neueste
   * Woche mit Einträgen genommen — nach einer buchungsfreien Woche zeigte die
   * Kachel dadurch fremde Zahlen unter dem Label "Diese Woche".
   */
  const thisWeekMin = useMemo(() => {
    const key = weekKey(new Date());
    return entries
      .filter((e) => weekKey(new Date(`${e.date}T00:00:00`)) === key)
      .reduce((sum, e) => sum + zeitkontoMin(e), 0);
  }, [entries]);

  /**
   * Unterschriebene Scheine, zu denen noch kein Zeiteintrag existiert.
   *
   * Abgeleitet, nicht gespeichert: der Hinweis verschwindet von selbst,
   * sobald gebucht ist. Ein Feld „noch nachzutragen" müsste jemand setzen
   * und wieder löschen — und stünde eines Tages für etwas, das längst
   * erledigt ist.
   */
  const nachtraege = useMemo(
    // Der NAME entscheidet, nicht wer den Schein geschrieben hat: warum,
    // steht ausführlich in `zeitNachtrag.ts`.
    () => offeneNachtraege(eigeneScheine, entries, todayStr(), user?.name ?? ''),
    [eigeneScheine, entries, user?.name],
  );

  /** Der Saldo steht erst, wenn alles da ist, woraus er rechnet — oder wenn klar ist, dass nichts kommt. */
  // Auch das Fenster der letzten Monate: aus ihm rechnen laufender Monat und „Tage ohne Buchung“.
  const saldoBereit = profilFehler || (profile !== null && (!profile.appStartDate || (saldoGeladen && !loading)));
  /** Ein Nachtrag ist erst einer, wenn Scheine UND Buchungen geladen sind. */
  const nachtraegeBereit = !loading && scheineGeladen;
  /*
    DIE LISTE DER NACHTRÄGE IST ZU (Messung 11.10.2026). Der Hinweis steht
    über Saldo und Formular und kann erst mit Scheinen und Buchungen
    erscheinen; mit drei Scheinen samt Knöpfen schob er das Formular um ein
    halbes Telefon nach unten (Verschiebung 0,30) — genau in dem Augenblick,
    in dem der Monteur zu tippen beginnt. Eine Zeile verschiebt kaum etwas.
    Aufgeklappt wird auf Tipp; was der Nutzer selbst auslöst, ist kein
    Springen.
  */
  const [nachtraegeOffen, setNachtraegeOffen] = useState(false);

  /*
    DIE FREIEN ANGABEN DER BUCHUNGEN (M06b) als Text in jeder Zeile, dazu
    was nachzupflegen ist oder das Büro noch ergänzt — für denselben
    Zeitraum wie die Liste.
  */
  const feldsatz = useFeldsatz(user, company?.modules);
  const zeitraum = useMemo(() => listenZeitraum(monate), [monate]);
  const feldwerte = useFeldwerte({
    companyId: user?.companyId, an: feldsatz.an, von: zeitraum.ab, bis: zeitraum.bis, userId: user?.uid, eintraege: entries,
  });

  // Ein neuer Eintrag nur mit eingeschalteter Erfassung; einen vorhandenen öffnen geht weiter.
  const formularOffen = (erfassungAn && (blatt || !!vorbelegung)) || !!editing;
  const { imBlatt, beruehrt } = useFormularPlatz(formularOffen, () => setBlatt(false));

  if (!user) return null;

  /**
   * Einen Eintrag zum Bearbeiten öffnen — und das Formular ins Bild holen.
   *
   * DIE ZEILE IST JETZT DER WEG DORTHIN (Linie „Lot“, Regel 3). Am Handy
   * steht das Formular weit über der Liste; ohne den Sprung änderte ein Tipp
   * auf eine Zeile nur die Überschrift dort oben, und es sähe aus, als täte
   * er nichts. Der Fokus geht mit, wie beim Sprung zu den Einträgen.
   */
  const bearbeiten = (e: WithId<TimeEntry>) => {
    setEditing(e);
    const ziel = document.getElementById('zeit-formular');
    if (!ziel) return;
    ziel.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    ziel.setAttribute('tabindex', '-1');
    ziel.focus({ preventScroll: true });
  };

  /** Blatt zu: Bearbeiten und Vorbelegung sind damit erledigt, wie nach dem Speichern. */
  const formularSchliessen = () => {
    setBlatt(false);
    setEditing(null);
    setVorbelegung(null);
    setOffenerEntwurf(null);
  };
  /** Gespeichert: ein geöffneter Entwurf ist damit gebucht (oder neu vorgemerkt) und geht. */
  const nachSpeichern = () => {
    if (offenerEntwurf) zeitEntwurfEntfernen(offenerEntwurf);
    setOffenerEntwurf(null);
    setGespeichert((n) => n + 1);
  };
  /** Einen Entwurf im Formular öffnen — eine Änderung an der Buchung selbst, sonst als neue Buchung. */
  const entwurfOeffnen = (e: ZeitEntwurf) => {
    const b = entwurfAlsEintrag(e);
    setOffenerEntwurf(e);
    const vorhanden = e.art === 'aendern' ? entries.find((x) => x.id === e.kennung) : undefined;
    if (vorhanden) {
      setVorbelegung(null);
      bearbeiten({ ...vorhanden, ...b });
      return;
    }
    setEditing(null);
    setVorbelegung({
      date: b.date ?? todayStr(),
      projectNumber: b.projectNumber ?? '',
      startTime: b.startTime,
      endTime: b.endTime,
      breakDuration: b.breakDuration,
      travelTime: b.travelTime,
      comment: b.comment,
      helperName: b.helperName,
      vehiclePlate: b.vehiclePlate,
      isHelper: b.isHelper,
      isEmergency: b.isEmergency,
      nachtAbgewaehlt: b.nachtAbgewaehlt,
      status: b.status,
    });
    document.getElementById('zeit-formular')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  /**
   * Darf diese Buchung hier gelöscht werden? Genau dort, wo die Zeile den
   * Papierkorb trägt: nicht im abgeschlossenen Monat, nicht verrechnet, nicht
   * aus Krankmeldung, Sonderurlaub oder Antrag, kein vom Büro gebuchter
   * Zeitausgleich und keine vom Büro gesperrte Zeit (U7: dieselbe Regel für
   * das Löschen im Fenster und per Wischen).
   */
  const darfLoeschen = (e: WithId<TimeEntry>) =>
    !abgeschlossen.has(e.date.slice(0, 7)) &&
    !e.isBilled &&
    !e.krankmeldungId &&
    !e.freistellungId &&
    !e.vacationId &&
    !(e.status === 'Zeitausgleich' && !canEditTime(user.role)) &&
    !(!canEditTime(user.role) && buerobuchungGesperrt(e, entries, geburtsdatum));

  /** Eine Buchung als Zeile — in den Wochen wie unter „Kommende Wochen". */
  const zeile = (e: WithId<TimeEntry>) => {
    // Sprach-/Stundeneinträge haben keine Start-/Endzeit -> nicht "undefined–undefined" zeigen.
    const spanne = e.startTime && e.endTime ? <Nummer>{e.startTime}–{e.endTime}</Nummer> : null;
    const status = tagesStatusName(e.status, e.comment);
    const zeitTeile: ReactNode[] =
      e.status === 'Anwesend'
        ? [spanne, gezaehlteWegzeit(e) > 0 && `mit ${fmtMin(gezaehlteWegzeit(e))} Wegzeit`]
        : e.status === 'Zeitausgleich' || e.status === 'Dienstverhinderung' || e.status === 'Pflegefreistellung'
          ? [status, spanne]
          : [status, e.status === 'Berufsschule' && schultag(e)];
    /*
      DER KOMMENTAR NICHT NOCH EINMAL ALS STATUS (Runde 6, G12): ohne Notiz
      trägt die Datenbank „Berufsschule“ als Kommentar ein — die Zeile lautete
      „Berufsschule · Unterricht 06:00 Std · Weg 01:00 Std · Berufsschule“.
    */
    const kommentar = e.comment?.trim() && e.comment.trim() !== status ? e.comment : null;
    const vomBueroGesperrt = !canEditTime(user.role) && buerobuchungGesperrt(e, entries, geburtsdatum);
    /*
      Bearbeitbar ist genau, was vorher den Knopf „Bearbeiten“ trug: nicht
      verrechnet, nicht aus einer Krankmeldung, einem Antrag oder der
      Berufsschule, kein vom Büro gebuchter Zeitausgleich und keine vom Büro
      gesperrte Zeit — dieselben Bedingungen wie die Knöpfe unten.
    */
    const imAbschluss = abgeschlossen.has(e.date.slice(0, 7));
    const bearbeitbar =
      !imAbschluss &&
      !e.isBilled &&
      !e.krankmeldungId &&
      !e.freistellungId &&
      !e.vacationId &&
      e.status !== 'Berufsschule' &&
      !(e.status === 'Zeitausgleich' && !canEditTime(user.role)) &&
      !vomBueroGesperrt;
    // Am Handy kompakt (U7); ab dem Tablet wie bisher.
    const kompakt = amHandy;
    return (
      <ListRow
        key={e.id}
        title={kompakt ? (
          /*
            AM HANDY EINE KOMPAKTE ZEILE (U7, 15.11.2026): Tag und Zeitraum,
            darunter die Baustelle, rechts die Dauer — vorher drei bis vier
            Zeilen je Buchung (152–176 px). Notiz, Zeitangaben und „Bearbeitet
            von“ stehen im Fenster, das ein Tipp auf die Zeile öffnet.
          */
          <>
            <span><Angaben teile={[tagKurz(e.date), ...zeitTeile]} /></span>
            {/*
              KUNDE UND BAUSTELLE IM NAMEN DER ZEILE, wie ab dem Tablet (G3):
              sichtbar stehen sie darunter, ausserhalb des Knopfs — die
              Vorlesehilfe hörte am Handy nur „Mo 16.11. 07:00–16:00
              bearbeiten“ und konnte drei Buchungen eines Tages nicht
              unterscheiden. Die sichtbare Zeile darunter ist dafür stumm.
            */}
            {(e.customerName || e.projectNumber) && (
              <span className="sr-only">{e.customerName && ` · ${e.customerName}`}{e.projectNumber && ` ${e.projectNumber}`}</span>
            )}
            {bearbeitbar && <span className="sr-only"> bearbeiten</span>}
          </>
        ) : (
          <>
            <span>
              {tagKurz(e.date)}
              {e.customerName && ` · ${e.customerName}`}
            </span>
            {/*
              DIE BAUSTELLENNUMMER NEBEN DEM KUNDEN (Runde 6, G3), grau wie in
              jeder Liste („Name, Nummer“): drei Buchungen „CT Bau GmbH“ an
              einem Tag lagen auf drei Baustellen und waren nicht zu
              unterscheiden. Hier statt über `nummer` der Zeile, damit die
              Vorlesehilfe weiter mit „bearbeiten“ endet.
            */}
            {e.projectNumber && <> <span className="zeile-nr">{e.projectNumber}</span></>}
            {/* Die Zeile öffnet das Formular — die Vorlesehilfe soll es hören. */}
            {bearbeitbar && <span className="sr-only"> bearbeiten</span>}
          </>
        )}
        onOeffnen={bearbeitbar ? () => bearbeiten(e) : undefined}
        // Nach links wischen: Löschen (F15) — derselbe Aufruf und dieselbe Rückfrage wie im Fenster.
        wischen={kompakt && darfLoeschen(e) ? [{ text: 'Löschen', name: `${datumAT(e.date)} löschen`, gefahr: true, onClick: () => setToDelete(e) }] : undefined}
        subtitle={kompakt ? (
          (e.customerName || e.projectNumber) ? (
            <span className="zeit-kurz-baustelle" aria-hidden="true">
              {e.status !== 'Anwesend' && <span className="zeit-schraffur schraffur" aria-hidden="true" />}
              {e.customerName && <span className="zeit-kurz-name">{e.customerName}</span>}
              {e.projectNumber && <> <span className="zeile-nr">{e.projectNumber}</span></>}
            </span>
          ) : e.status !== 'Anwesend' ? <span className="zeit-schraffur schraffur" aria-hidden="true" /> : undefined
        ) : (
          <>
            {/*
              ABWESENHEIT SCHRAFFIERT (Planlinie B11): Urlaub, Krankenstand,
              Berufsschule, Zeitausgleich und Freistellungen tragen vor dem
              Wort ein kleines schraffiertes Feld — dieselbe Schraffur wie in
              Planung und Kalender. Das Wort steht daneben; das Feld sagt
              nichts, was nicht dort steht.
            */}
            {e.status !== 'Anwesend' && <span className="zeit-schraffur schraffur" aria-hidden="true" />}
            <Angaben teile={[...zeitTeile, kommentar]} />
            {feldsatz.an && (
              <ZeitfeldAngaben
                definitionen={feldsatz.definitionen}
                werte={feldwerte.werte.get(e.id)}
                offen={offeneAngaben(
                  typeof e.zeitfeldFassung === 'number' ? feldwerte.fassungen.get(e.zeitfeldFassung) : null,
                  feldsatz.definitionen, e, user.role, feldwerte.werte.get(e.id),
                )}
              />
            )}
            {e.lastEditedBy && (
              <span className="mt-1 block text-meta text-ink-muted">
                Bearbeitet von {e.lastEditedBy}
              </span>
            )}
          </>
        )}
        zustand={
          <>
            {doppelteTage.has(e.date) && (
              <Warnung stufe="dringend">doppelt gebucht</Warnung>
            )}
            {e.source === 'voice' && <Marke>KI</Marke>}
            <Zeitmarker eintrag={e} nacht={nacht} />
          </>
        }
        // Die Stunden rechtsbündig untereinander, wie in jeder Liste der Linie.
        wert={fmtMin(zeitkontoMin(e))}
      >
        {/* Verrechnete Einträge sind Grundlage einer
            verschickten Rechnung und bleiben gesperrt. */}
        {imAbschluss ? (
          // Der Monat ist abgeschlossen (Z6): ändern nur noch über den Korrekturantrag darunter.
          <Zustand stand="erledigt">Monat abgeschlossen</Zustand>
        ) : e.isBilled ? (
          /* Verrechnet ist abgeschlossen: das Zeichen „erledigt“ mit dem Wort (Planlinie B3). */
          <Zustand stand="erledigt">Verrechnet</Zustand>
        ) : e.krankmeldungId ? (
          // Ein Tag einer Krankmeldung wird nur über sie
          // geändert — Ende ändern oder löschen.
          <Button variant="ghost" onClick={() => setMeldung(e.krankmeldungId!)}>
            Krankmeldung
          </Button>
        ) : e.freistellungId ? (
          // Ein Tag aus einem bestätigten Sonderurlaub ändert sich nur über den Antrag.
          <FreistellungKnopf />
        ) : e.vacationId ? (
          // Ein Tag aus einem genehmigten Antrag ändert sich
          // nur über den Antrag.
          <AntragKnopf eintrag={e} />
        ) : e.status === 'Berufsschule' ? (
          // Ein Berufsschultag wird nicht umgebaut, sondern gelöscht und
          // neu eingetragen — die Datenbank lässt es anders nicht zu (4.1).
          <LoeschenKnopf label={`${datumAT(e.date)} löschen`} onClick={() => setToDelete(e)} />
        ) : e.status === 'Zeitausgleich' && !(user && canEditTime(user.role)) ? (
          // Einen gebuchten Zeitausgleich ändert nur das Büro —
          // die Datenbank lehnt es sonst ab. Zwei Knöpfe, die
          // nur eine Fehlermeldung bringen, stehen hier nicht
          // (Prüflauf 25.09.2026, P1-26).
          <Marke>vom Büro gebucht</Marke>
        ) : vomBueroGesperrt ? (
          // Vom Büro gebucht, über der Grenze für Jugendliche (Runde 3, M2).
          <span className="flex flex-wrap items-center justify-end gap-1">
            <Marke>vom Büro gebucht</Marke>
            <InfoHint about="vom Büro gebucht">
              {vomBueroGesperrt === 'tag'
                ? 'Das Büro hat diese Zeit gebucht, und der Tag liegt über 8 Stunden — mehr, als für Jugendliche unter 18 erlaubt ist.'
                : 'Das Büro hat diese Zeit gebucht, und sie liegt zwischen 20 und 6 Uhr — in der Nachtruhe für Jugendliche unter 18.'}
              {' '}Ändern oder löschen kann sie deshalb nur das Büro. Stimmt etwas nicht, sag es dort.
            </InfoHint>
          </span>
        ) : kompakt ? (
          /*
            AM HANDY OHNE PAPIERKORB IN DER ZEILE (U7): Löschen steht im
            Fenster, das ein Tipp öffnet, und kommt per Wischen nach links
            (F15) — mit derselben Rückfrage.
          */
          null
        ) : (
          // „Bearbeiten“ ist die Zeile selbst; Löschen bleibt ein eigenes Ziel, als Papierkorb (E74).
          <LoeschenKnopf label={`${datumAT(e.date)} löschen`} onClick={() => setToDelete(e)} />
        )}
        {!bearbeitbar && <KorrekturAnfordern eintrag={e} />}
      </ListRow>
    );
  };

  return (
    // Abstände der Designlinie „Fassung 3": 12 px am Telefon, 20 px am Schreibtisch.
    <div className="space-y-3 lg:space-y-5">
      {/* Ohne Zeitkonto kein Saldo — dann verspricht die Überschrift auch keinen (Launch-Check, M4). */}
      <PageHeader
        title="Zeiterfassung"
        action={amHandy && erfassungAn ? (
          <Button type="button" onClick={() => { setEditing(null); setVorbelegung(null); setBlatt(true); }}>
            Neuer Eintrag
          </Button>
        ) : undefined}
        subtitle={fuehrtZeitkonto(profile ?? user) ? 'Deine gebuchten Zeiten und dein Saldo' : 'Deine gebuchten Zeiten'}
        hilfe="Der Saldo zählt Über- und Unterstunden seit deinem Eintritt; „Diese Woche“ die gebuchte Arbeitszeit ab Montag."
        /*
          KEINE KACHEL „EINTRÄGE“ MEHR (Analyse 03.10.2026, Paket 1). Die Zahl
          der Buchungen der letzten Monate sagte nichts und schob das Formular
          am Telefon nach unten.
        */
        stand={
          <MetricRow>
            {/* Dieselbe Zahl wie auf dem Dashboard — und deshalb auch mit
                demselben Vorbehalt. Ein Saldo aus Tagen, an denen gar nichts
                gebucht wurde, ist kein Befund über den Mitarbeiter, sondern eine
                Datenlücke; rot dargestellt behauptete er das Gegenteil. */}
            {/*
              Die Saldo-Kachel nur fuer alle, die ein Zeitkonto FUEHREN (siehe
              `fuehrtZeitkonto`). Wer keines hat — Administration oder
              Geschaeftsfuehrung ohne Zeitkonto —, sah dort dauerhaft „— Kein
              Startdatum konfiguriert", was wie ein Einrichtungsfehler aussieht,
              den niemand beheben kann. Buchen koennen sie trotzdem.
            */}
            {/* Die frische Zeile vor dem gemerkten Profil: schaltet die
                Geschäftsführung ihr Zeitkonto um, soll es ohne Neuanmeldung gelten. */}
            {fuehrtZeitkonto(profile ?? user) && (
            <Metric
              label="Saldo"
              bereit={saldoBereit}
              // Der längste Zusatz unten: am Telefon bricht er um, der Platzhalter mit ihm.
              zusatzMuster="000 Tage ohne Buchung — unvollständig"
              tone={
                !saldo?.hasConfig
                  ? 'default'
                  : saldo.daysWithoutEntry > 0
                    ? 'warning'
                    : saldo.saldoH >= 0
                      ? 'success'
                      : 'danger'
              }
              /*
                ZAHLEN IN DIESER APP SCHREIBEN SICH OESTERREICHISCH. Hier stand
                `${saldo.saldoH} h` — die rohe JS-Zahl, also „-1366.75 h" mit
                PUNKT, waehrend zwei Zeilen weiter „8,00 h" und in den Rechnungen
                „€ 22 104,60" steht. Ein Punkt als Dezimaltrennzeichen liest sich
                im Deutschen als Tausenderpunkt und damit als ganz andere Zahl.
              */
              /*
                UND IN STUNDEN:MINUTEN, wie in der Mitarbeiterübersicht
                (Launch-Check 25.09.2026, R3): dort stand „+01:00", hier „+9,00 h"
                — zwei Formate für zwei verschiedene Zeiträume, und keiner war
                genannt. Hier gilt „seit Eintritt", dort der gewählte Monat.
              */
              value={
                saldo?.hasConfig
                  ? `${saldo.saldoH > 0 ? '+' : ''}${fmtMin(Math.round(saldo.saldoH * 60))}`
                  : '—'
              }
              hint={
                /*
                  NUR SAGEN, WAS BEKANNT IST (D1-T4, N-D1-1): lädt das
                  Stammdatenblatt nicht, weiß die Seite nicht, ob das Zeitkonto
                  eingerichtet ist — den Grund nennt dann die Fehlerzeile.
                */
                !saldo?.hasConfig
                  ? profilFehler ? undefined : 'Zeitkonto noch nicht eingerichtet'
                  : saldo.daysWithoutEntry > 0
                    ? `${tageWort(saldo.daysWithoutEntry)} ohne Buchung — unvollständig`
                    : zuletztAusbezahlt
                      ? `seit Eintritt · ausbezahlt ${fmtMin(-zuletztAusbezahlt.minuten)} am ${datumAT(zuletztAusbezahlt.tag)}`
                      : 'seit Eintritt'
              }
            />
            )}
            {/* Am Handy steht die Summe über den sieben Tagen — zweimal dieselbe Zahl sagte nichts mehr (V11). */}
            {!amHandy && <Metric label="Diese Woche" value={fmtMin(thisWeekMin)} bereit={!loading} />}
            {/*
              NUR WENN ES WELCHE GIBT. Eine Kachel, die bei den allermeisten
              dauerhaft „0:00" zeigt, nimmt auf dem Telefon die Breite weg, die
              Saldo und Wochensumme brauchen — und sagt nichts.

              Der Wert ist die VEREINIGUNG, nicht die Summe: Nacht und Notdienst
              schliessen einander nicht aus, der Rohrbruch um zwei Uhr früh ist
              beides. Addiert stünde er doppelt da. Dasselbe gilt für den
              Nachmittag des 24. und 31. Dezember (`gesamtMin`). Die
              Aufschlüsselung steht im Beipacktext, dort auch die Überschneidung.
            */}
            {hatZuschlaege(zuschlag) && (
              <Metric
                // Der Zeitraum am Namen: er sagt, was die Zahl ist (D1-T5) — die Arten darunter, nur die mit Stunden.
                label={`Zuschlag, ${monate} Monate`}
                value={fmtMin(zuschlag.gesamtMin)}
                hint={
                  <Angaben teile={([
                    ['Nacht', zuschlag.nachtMin],
                    ['Notdienst', zuschlag.notdienstMin],
                    ['davon beides', zuschlag.beidesMin],
                    ['24./31.12. ab 12 Uhr', zuschlag.dezemberMin],
                  ] as const).map(([art, minuten]) => minuten > 0 && <>{art} <Nummer>{fmtMin(minuten)}</Nummer></>)} />
                }
              />
            )}
          </MetricRow>
        }
      />

      {/*
        DER ARBEITSTAG ZUERST (Timer, 08.11.2026): wer Start/Stopp nutzt,
        sieht Uhr, Baustelle und die zwei runden Knöpfe oben, darunter die
        Abschnitte, die nach dem Stopp zu prüfen sind. Ohne das Modul und
        ohne Sitzung steht hier nichts.
      */}
      <ArbeitstagKarte key={`arbeitstag:${user?.uid}@${user?.companyId}`} vorschlag={vonStart?.projectNumber || undefined} />
      <ZeitsitzungPanel key={`timer:${user?.uid}@${user?.companyId}:${user?.role}`} profil={profile} />

      {/*
        AM TELEFON STEHT DIE LISTE WEIT UNTEN — unter Saldo und Maske. Wer nur
        nachsehen will, was er gestern gebucht hat, springt hierüber hin
        (Prüflauf 24.09.2026, D8). Am Schreibtisch ist der Weg kurz genug.
        Als Zweitknopf, nicht als Petrol-Text (E72, R1).
      */}
      {/* Am Handy stehen die Einträge gleich unter dem Arbeitstag — der Sprung entfällt (C6, E90). */}
      {!amHandy && (
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          const ziel = document.getElementById('meine-eintraege');
          if (!ziel) return;
          ziel.scrollIntoView({ behavior: 'smooth' });
          /*
            DER FOKUS GEHT MIT. Vorher rollte nur das Bild; Tastatur und
            Vorlesehilfe standen weiter oben am Knopf, und der nächste Tab
            führte durch die ganze Maske, über die man gerade gesprungen war
            (Prüflauf 25.09.2026, P4-16). `tabindex=-1`: fokussierbar per
            Programm, aber kein eigener Tab-Stopp.
          */
          ziel.setAttribute('tabindex', '-1');
          ziel.focus({ preventScroll: true });
        }}
        className="sm:hidden"
      >
        Zu meinen Einträgen
        <Icon name="chevron" size={16} />
      </Button>
      )}

      {profilFehler && <TeilFehler was="Dein Stammdatenblatt" onRetry={profilLaden} />}

      {/*
        DIESER HINWEIS STEHT ÜBER DEM SALDO, weil genau der falsch ist.
        Ein doppelt gebuchter Tag zählt zweimal in die Stundenbilanz — und
        wandert von dort auf den Lohnzettel. Ein Abzeichen unten in der Liste
        findet nur, wer ohnehin schon sucht.
      */}
      {/*
        OFFENE NACHTRAGUNGEN — unterschriebene Scheine ohne Zeiteintrag.

        Sie stehen GANZ OBEN, noch vor dem Saldo, weil hier zweierlei fehlt:
        Geld und eine gesetzlich vorgeschriebene Aufzeichnung. Die Rechnung
        rechnet ihre Stunden aus den Zeiteinträgen, nicht vom Schein — eine
        nie gebuchte Stunde wird nie verrechnet.
      */}
      {nachtraegeBereit && nachtraege.length > 0 && (
        // Eine Hinweiszeile, die Liste darunter auf Tipp — kein farbiger Kasten.
        <Hinweiszeile stufe="warn" role="alert">
          <p className="flex flex-wrap items-center gap-1">
            <strong>
              {nachtraege.length === 1
                ? 'Ein unterschriebener Schein wartet noch auf deine Zeitbuchung.'
                : `${nachtraege.length} unterschriebene Scheine warten noch auf deine Zeitbuchung.`}
            </strong>
            <InfoHint about="offene Nachtragungen">
              <strong>Warum das hier steht.</strong> Du hast beim Kunden einen Schein
              ausgestellt und die Zeit dort eingetragen — der Kunde hat sie unterschrieben. In
              deinem Zeitkonto ist sie damit aber noch nicht. Die Rechnung an den Kunden rechnet
              ihre Stunden aus der ZEITERFASSUNG, nicht vom Schein; der Schein liefert nur das
              Material.
              <br />
              <br />
              <strong>Vergessen kostet doppelt.</strong> Die Stunde wird nie verrechnet — nicht
              „später korrigiert“, sondern nie —, und in deinem Zeitkonto fehlt sie ebenfalls.
              Der Betrieb muss die Arbeitszeit außerdem aufzeichnen (§ 26 AZG); ein Schein
              erfüllt das nicht.
              <br />
              <br />
              <strong>Warum nicht automatisch gebucht wird.</strong> Der Schein kennt nur die
              Zeit beim Kunden. Er kennt weder deine <strong>Anfahrt</strong> noch das{' '}
              <strong>Fahrzeug (Kennzeichen)</strong>, weder Nacht- oder Notdienstzuschlag noch
              den Rest deines Arbeitstags. Ein automatisch erzeugter Eintrag wäre zu niedrig und
              sähe trotzdem vollständig aus — und niemand sähe je wieder hin.
              <br />
              <br />
              <strong>Was der Knopf tut.</strong> Er öffnet das Formular mit Datum, Baustelle,
              Von, Bis und Pause vom Schein. Ergänzen musst du{' '}
              <strong>Anfahrt, Fahrzeug (Kennzeichen)</strong> und die Haken für Nacht,
              Notdienst und Helfer — unter „Weitere Angaben“.
              <br />
              <br />
              <strong>Der Hinweis verschwindet von selbst</strong>, sobald für diesen Tag und
              diese Baustelle ein Eintrag steht. Die Minuten werden nicht verglichen: dein
              Arbeitstag ist regelmäßig länger als die Zeit beim Kunden, und das ist richtig
              so. Erinnert wird {NACHTRAG_TAGE} Tage lang — was älter ist, klärt das Büro.
            </InfoHint>
            <button
              type="button"
              className="link -my-3 inline-flex min-h-touch items-center text-fliess"
              aria-expanded={nachtraegeOffen}
              aria-controls="offene-nachtraege"
              onClick={() => setNachtraegeOffen((o) => !o)}
            >
              {nachtraegeOffen ? 'Ausblenden' : nachtraege.length === 1 ? 'Anzeigen' : 'Alle anzeigen'}
            </button>
          </p>
          {nachtraegeOffen && (
          <ul id="offene-nachtraege" className="mt-2 space-y-2">
            {nachtraege.map((n) => (
              <li key={n.schein.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink">
                  <Angaben teile={[
                    tagKurz(n.schein.datum), n.schein.customerName, <Nummer>{n.schein.projectNumber}</Nummer>,
                    <><Nummer>{fmtDauer(n.minuten)}</Nummer> beim Kunden</>,
                  ]} />
                </span>
                <Button
                  variant="secondary"
                  onClick={() => {
                    /*
                      Ein laufendes Bearbeiten wird beendet: sonst stünde die
                      Vorbelegung im Formular für einen ANDEREN Eintrag, und
                      der Monteur überschriebe versehentlich eine fremde
                      Buchung mit den Zeiten dieses Scheins.
                    */
                    setEditing(null);
                    setVorbelegung({
                      date: n.schein.datum,
                      projectNumber: n.schein.projectNumber,
                      startTime: n.von,
                      endTime: n.bis,
                      breakDuration: n.pauseMin,
                    });
                  }}
                >
                  Zeit nachtragen
                </Button>
              </li>
            ))}
          </ul>
          )}
        </Hinweiszeile>
      )}

      {zeigeFehlende && profile && !loading && (
        <Card title="Tage ohne Buchung" anzahl={fehlendeTage.length || null} buendig>
          {fehlendeTage.length === 0 ? (
            <EmptyState>In den letzten fünf Wochen ist jeder Arbeitstag gebucht.</EmptyState>
          ) : (
            <List>
              {fehlendeTage.map((tag) => (
                <ListRow
                  key={tag}
                  title={tagLang(tag)}
                >
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditing(null);
                      setVorbelegung({ date: tag, projectNumber: '' });
                      document.getElementById('zeit-formular')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                    }}
                  >
                    Nachtragen
                  </Button>
                </ListRow>
              ))}
            </List>
          )}
        </Card>
      )}

      {doppelteTage.size > 0 && (
        /*
          EIN SATZ PLUS „ANZEIGEN“ (U9, Durchsicht 15.11.2026): vorher stand
          die Warnung mit allen betroffenen Tagen offen über der Liste.
        */
        <Hinweiszeile stufe="fehl" role="alert" einzelheiten={<p>
          Der Saldo zählt beide. Betroffen:{' '}
          {[...doppelteTage].sort().map(datumAT).join(', ')} — bitte unten in der Liste den
          überflüssigen Eintrag löschen. Mehrere Baustellen an einem Tag sind dagegen in Ordnung
          und stehen hier nicht.
        </p>}>
          <p>
            <strong>
              {doppelteTage.size === 1
                ? 'An einem Tag steht dieselbe Buchung zweimal.'
                : `An ${doppelteTage.size} Tagen steht dieselbe Buchung zweimal.`}
            </strong>
          </p>
        </Hinweiszeile>
      )}


      <Zeitkorrekturen key={`korrekturen:${user?.uid}@${user?.companyId}:${user?.role}`} />

      {amHandy && !error && <WocheAufEinenBlick profil={profile} eintraege={entries} halbeTage={halbeTage} bereit={!loading} />}

      {/* Formular und eigene Einträge nebeneinander, wo beide Platz haben (lot-zeit.css). */}
      <div className="zeit-raster zeit-raster-buchen">
      {!imBlatt && (
      <Card
        id="zeit-formular"
        onEingabe={beruehrt}
        className="zeit-formularkarte"
        title={editing ? 'Eintrag bearbeiten' : 'Neuen Eintrag erfassen'}
      >
        <TimeForm
          /*
            Der Schlüssel trägt die Vorbelegung mit: die Felder werden mit
            `useState` INITIALISIERT, und ein React-Zustand ändert sich nicht,
            weil eine Eigenschaft sich ändert. Ohne den neuen Schlüssel bliebe
            das Formular auf dem alten Stand stehen, und der Klick auf
            „Zeit nachtragen" täte sichtbar nichts.
          */
          key={editing?.id ?? (vorbelegung ? `nachtrag-${vorbelegung.date}-${vorbelegung.projectNumber}-${offenerEntwurf?.kennung ?? ''}` : 'new')}
          entry={editing ?? undefined}
          lastEntry={lastEntry}
          vorbelegung={editing ? null : vorbelegung}
          // Tagessoll und Verteilung für die Rückfrage zum Jugendschutz (Runde 3, M2).
          besitzerProfil={profile}
          abgeschlossen={abgeschlossen}
          onSaved={() => {
            setEditing(null);
            // Die Vorbelegung ist verbraucht. Bliebe sie stehen, käme sie
            // beim nächsten Eintrag unbemerkt wieder hoch.
            setVorbelegung(null);
            nachSpeichern();
          }}
          onCancel={
            editing
              ? () => { setEditing(null); setOffenerEntwurf(null); }
              : vorbelegung
                ? () => { setVorbelegung(null); setOffenerEntwurf(null); }
                : undefined
          }
        />
      </Card>
      )}

      {/* Bündig: die Wochen sind getönte Abschnitte, die Buchungen Zeilen von
          Kante zu Kante (Designlinie „Fassung 3"). Laden, Fehler und Leere
          stehen gepolstert darin. */}
      {amHandy && !erfassungAn && (
        <Card>
          <p className="text-meta text-ink-muted">Die Zeiterfassung ist ausgeschaltet. Vorhandene Zeiten, Exporte und Änderungsprotokolle bleiben verfügbar.</p>
        </Card>
      )}
      {imBlatt && (
        <BottomSheet
          auchBreit
          open={formularOffen}
          onClose={formularSchliessen}
          label={editing ? 'Eintrag bearbeiten' : 'Neuer Eintrag'}
          titel={editing ? 'Eintrag bearbeiten' : 'Neuer Eintrag'}
        >
          {formularOffen && (
            <TimeForm
              /*
                Der Schlüssel trägt die Vorbelegung mit: die Felder werden mit
                `useState` INITIALISIERT, und ein React-Zustand ändert sich nicht,
                weil eine Eigenschaft sich ändert. Ohne den neuen Schlüssel bliebe
                das Formular auf dem alten Stand stehen, und der Klick auf
                „Zeit nachtragen" täte sichtbar nichts.
              */
              key={editing?.id ?? (vorbelegung ? `nachtrag-${vorbelegung.date}-${vorbelegung.projectNumber}-${offenerEntwurf?.kennung ?? ''}` : 'new')}
              entry={editing ?? undefined}
              lastEntry={lastEntry}
              vorbelegung={editing ? null : vorbelegung}
              // Tagessoll und Verteilung für die Rückfrage zum Jugendschutz (Runde 3, M2).
              besitzerProfil={profile}
              abgeschlossen={abgeschlossen}
              onSaved={() => { nachSpeichern(); formularSchliessen(); }}
              onCancel={formularSchliessen}
              /*
                LÖSCHEN IM FENSTER (U7): die Zeile trägt am Handy keinen
                Papierkorb mehr. Dieselbe Regel wie dort (`darfLoeschen`),
                dieselbe Rückfrage danach.
              */
              loeschen={editing && darfLoeschen(editing) ? (
                <Button type="button" variant="danger" onClick={() => { const e = editing; formularSchliessen(); setToDelete(e); }}>
                  Eintrag löschen
                </Button>
              ) : undefined}
            />
          )}
        </BottomSheet>
      )}

      <Card title="Meine Einträge" id="meine-eintraege" className="zeit-liste" buendig>
        {/* Was dieses Gerät noch nicht beim Server hat — auch ohne Netz, auch wenn die Liste nicht lädt (Z4). */}
        <NochNichtGesendet companyId={user.companyId} uid={user.uid} stand={gespeichert} onOeffnen={entwurfOeffnen} />
        {loading ? (
          <div className="p-4">
            <SkeletonList rows={5} />
          </div>
        ) : error ? (
          <div className="p-4">
            <ErrorState message={error} />
          </div>
        ) : entries.length === 0 ? (
          <div className="p-4">
            <EmptyState>Noch keine Zeiteinträge erfasst.</EmptyState>
          </div>
        ) : (
          <div>
            {kommend.length > 0 && (
              <Abschnitt
                titel="Kommende Wochen"
                /* Die Zahl der Einträge leise hinter der Woche statt „· 5 Einträge“. */
                anzahl={kommend.length}
                link={
                  <span className="whitespace-nowrap text-meta text-ink-muted">
                    bis {datumAT(kommend[kommend.length - 1].date)}
                  </span>
                }
                offen={kommendOffen}
                onUmschalten={() => setUmgeklappt((u) => ({ ...u, [KOMMEND]: !kommendOffen }))}
                steuert="woche-kommend"
              >
                <List>{kommend.map(zeile)}</List>
              </Abschnitt>
            )}
            {byWeek.map(([week, rows], index) => {
              const weekMin = rows.reduce((sum, e) => sum + zeitkontoMin(e), 0);
              return (
                <div key={week}>
                  {/* Die Woche als aufklappbarer Abschnitt, ihre Summe rechts —
                      dort, wo in den Zeilen darunter die Stunden stehen. */}
                  <Abschnitt
                    titel={week}
                    anzahl={rows.length}
                    link={<span className="text-fliess font-normal text-ink-deep">{fmtMin(weekMin)}</span>}
                    offen={wocheOffen(week, rows, index)}
                    onUmschalten={() =>
                      setUmgeklappt((u) => ({ ...u, [week]: !wocheOffen(week, rows, index) }))
                    }
                    steuert={`woche-${week.replace(/\W+/g, '-')}`}
                  >
                    <List>
                      {rows.map(zeile)}
                    </List>
                  </Abschnitt>
                </div>
              );
            })}
          </div>
        )}
        {/*
          Nachladen weitet das ZEITFENSTER der Abfrage, statt mehr von einer
          ohnehin vollstaendig geladenen Liste freizugeben. Der Saldo oben
          bleibt davon unberuehrt — er rechnet immer ab Eintritt.
        */}
        {/* Am Ende der Liste wie „und N weitere anzeigen“ (Regel 4) — die
            Zahl kennt hier niemand, weil erst die Abfrage sie liefert. */}
        {!loading && !error && (
          <>
            <button
              type="button"
              className="mehr-laden"
              onClick={() => setMonate((m) => m + MONATE_JE_SEITE)}
            >
              Ältere Einträge laden
            </button>
            <p className="zeit-fenster-hinweis">Angezeigt werden die letzten {monate} Monate.</p>
            {/*
              DAS ÄNDERUNGSPROTOKOLL (E50) über denselben Zeitraum wie die
              Liste, zugeklappt und erst auf Klick geladen. Es zeigt auch, was
              das Büro an den eigenen Buchungen geändert oder gelöscht hat.
            */}
            <div className="zeit-verlauf">
              <Aenderungsprotokoll
                key={monate}
                mitTag
                titel="Änderungsprotokoll deiner Buchungen"
                felder={feldsatz.definitionen}
                ausblendbar={{ liste: 'zeitprotokoll', uid: user.uid }}
                laden={() => {
                  const { ab, bis } = listenZeitraum(monate);
                  return listVerlaufZeitraum(user.companyId, user.uid, ab, bis);
                }}
              />
            </div>
          </>
        )}
      </Card>
      </div>

      {/*
        DIE KRANKMELDUNG IM SEITENFENSTER (Regel 8). Die Einträge kommen live
        nach einer Änderung; das Fenster hat dann seinen Dienst getan.
      */}
      <KrankmeldungFenster
        companyId={user.companyId}
        id={meldung}
        meinName={user.name}
        mitNamen={false}
        buero={!!user && canEditTime(user.role)}
        onGeaendert={() => setMeldung(null)}
        onSchliessen={() => setMeldung(null)}
      />

      <ConfirmDialog
        open={!!toDelete}
        title="Eintrag löschen?"
        message={toDelete ? `Der Eintrag vom ${datumAT(toDelete.date)} wird endgültig entfernt.` : ''}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (toDelete) {
            if (editing?.id === toDelete.id) setEditing(null);
            await deleteTimeEntry(toDelete.id);
            toast.success('Eintrag gelöscht');
          }
          setToDelete(null);
        }}
      />
    </div>
  );
}
