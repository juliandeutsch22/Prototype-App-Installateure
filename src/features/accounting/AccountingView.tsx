import { useModul } from '@/lib/useModule';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { nachtzeitVon, ueberstundenRegelVon } from '@/lib/lohnregeln';
import { listUsers } from '@/lib/db/users';
import { listAnpassungen, listUrlaubHinweise } from '@/lib/db/urlaubsanspruch';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import {
  subscribeEntriesInRange,
  listOwnEntriesInRange,
  stundenDerBaustellen,
  deleteTimeEntry,
  beobachteUrlaubstage,
  type Urlaubstag,
} from '@/lib/db/timeEntries';
import { listFeldwerte } from '@/lib/db/zeitfelder';
import { offeneAngaben, werteJeBuchung } from '@/lib/zeitfelder';
import { useFeldsatz, useFeldwerte } from '@/features/time/useZeitfelder';
import {
  fmtMin,
  localDateStr,
  offeneWerktage,
  uebertragsRegel,
  tageWort,
  dezemberHalbtage,
  tagesAnteil,
  todayStr,
} from '@/lib/time';
import { calcMonthStats, calcCompleteness } from '@/lib/monatsauswertung';
import { mitHinweisen } from '@/lib/urlaubsregeln';
import { einstufungText } from '@/lib/einstufung';
import type { WithId } from '@/lib/db/core';
import type { AppUser, Project, TimeEntry, UrlaubHinweis, UrlaubsanspruchAnpassung } from '@/types';
import { fuehrtZeitkonto } from '@/lib/permissions';
import { istDeaktiviert, ohneSollAussage, personenImMonat } from './personenImMonat';
import Hinweiszeile from '@/components/Hinweiszeile';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Schalter from '@/components/Schalter';
import PageHeader from '@/components/PageHeader';
import Metric, { MetricRow } from '@/components/Metric';
import RowMenu from '@/components/RowMenu';
import BottomSheet from '@/components/BottomSheet';
import { Segmente, Suchfeld } from '@/components/LotBausteine';
import ExportDialog from './ExportDialog';
import ImDienst from './ImDienst';
import ProjectSummary from './ProjectSummary';
import { fachMinutenJeBaustelle } from '@/features/projects/baustellenLage';
import ArbeitszeitGrenzenKarte from './ArbeitszeitGrenzenKarte';
import { useArbeitszeitGrenzen } from './useArbeitszeitGrenzen';
import { montagVon, type Grenzfall } from './arbeitszeitGrenzen';
import PersonFenster from './PersonFenster';
import { tagDavor } from './kontoBuchungen';
import { ueberstundenNachTagesgrenze } from './ueberstunden';
import UebersichtListe, { type UebersichtZeile } from './UebersichtListe';
import { TippBereich } from './Streifen';
import { gesamtsaldenLaden } from '@/features/vacations/zeitguthaben';
import {
  montagDerWoche,
  plusTage,
  summeDerTage,
  tageDerWoche,
  tageDesMonats,
  tagesauswertung,
  tagKurz,
} from './tagesauswertung';
import { wochenTitel } from '@/features/assignments/planungKopf';
import TimeForm from '@/features/time/TimeForm';
import { KrankmeldungKarte } from '@/features/vacations/Krankmeldungen';
import ConfirmDialog from '@/components/ConfirmDialog';
import MonatAbschliessen from './MonatAbschliessen';
import { InputField, SelectField } from '@/components/Field';
import { abgeschlosseneMonate, abschlussAenderungen, abschlussStand, listMonatsabschluesse, monatOeffnen, zeitkontoMonatsende, type AbschlussAenderung, type Monatsabschluss } from '@/lib/db/zeitkonto';
import { grundAus } from '@/lib/fehlerGrund';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import {
  buildMonthCsv,
  monthCsvFilename,
  buildUserCsv,
  userCsvFilename,
  buildUserProjectCsv,
  userProjectCsvFilename,
  hoursPdfFilename,
  downloadCsv,
  entriesInRange,
} from './export';
import { datumAT } from '@/lib/datum';
import { dienstAm } from '@/lib/dienstAm';

const MONTHS = [
  'Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

/** Wie viele Jahre die Auswahl zurückreicht — wie bisher: das laufende und vier davor. */
const JAHRE_ZURUECK = 4;

/** „abgeschlossen am 03.08.2026 von Petra Perl“ — in der Kennzahl und als erste Zeile der Monats-CSV. */
function abschlussText(a: Pick<Monatsabschluss, 'aktion' | 'am' | 'vonName'>): string {
  return `${a.aktion === 'abgeschlossen' ? 'abgeschlossen' : 'wieder geöffnet'} am ${datumAT(localDateStr(new Date(a.am)))}${a.vonName ? ` von ${a.vonName}` : ''}`;
}

/** „Austritt von Anna Huber: bisher ohne, jetzt 16.10.2026 (03.12.2026, Petra Perl)“ */
function aenderungText(a: AbschlussAenderung): string {
  const wert = (tag: string | null) => (tag ? datumAT(tag) : 'ohne');
  const wer = a.name ?? 'Ausgeschiedene Person';
  const was = a.feld === 'angelegt'
    ? `${wer} neu angelegt, Zeitkonto ab ${wert(a.neu)}`
    : `${{ eintritt: 'Eintritt', app_start_date: 'Saldo-Start', austritt: 'Austritt' }[a.feld]} von ${wer}: bisher ${wert(a.alt)}, jetzt ${wert(a.neu)}`;
  return `${was} (${datumAT(localDateStr(new Date(a.am)))}${a.von ? `, ${a.von}` : ''})`;
}

/** Was im Seitenfenster gerade steht, wenn es nicht die Person ist. */
type Aufgabe =
  | { art: 'erfassen'; uid: string | null; tag: string | null }
  | { art: 'bearbeiten'; eintrag: WithId<TimeEntry> }
  | { art: 'meldung'; id: string };

/**
 * Die erste Woche eines Monats: die mit dem ersten Donnerstag (ISO, wie die
 * Kalenderwoche) — im laufenden Monat die laufende Woche (Auftrag 3.4).
 */
function startWoche(jahr: number, monat: number, heute: string): string {
  if (heute.startsWith(`${jahr}-${String(monat + 1).padStart(2, '0')}`)) return montagDerWoche(heute);
  const erster = localDateStr(new Date(jahr, monat, 1));
  const montag = montagDerWoche(erster);
  return plusTage(montag, 3) < erster ? plusTage(montag, 7) : montag;
}

/**
 * Mitarbeiterübersicht (Buchhaltung/GF/Admin): Monatsauswertung je Mitarbeiter
 * mit Vollständigkeitskontrolle. Da es keinen Freigabe-Workflow gibt, ist die
 * Ampel die eigentliche Kontrollinstanz der Geschäftsführung.
 *
 * SEIT RUNDE 4 (Auftrag 3): eine Zeile je Person mit dem Monat als Streifen
 * und den Summen daneben, oben wer Tage ohne Buchung hat; die Stunden je Tag
 * in der Ansicht „Woche“; alles aus der aufgeklappten Karte im Seitenfenster
 * „Person im Monat“. Gerechnet wird nichts neu — Zahlen aus `calcMonthStats`
 * und der Vollständigkeit, die Tage aus `tagesauswertung`.
 */
/**
 * Was die Seite sich für den zweiten Besuch merkt (Stufe 3): Belegschaft,
 * die Baustellen der gezeigten Buchungen und ihre Gesamtstunden — je mit
 * dem Schlüssel der Baustellennummern, für die sie gelten.
 */
interface UebersichtStand {
  users: AppUser[];
  projekte: { fuer: string; liste: Project[] };
  fach: { fuer: string; minuten: [string, number][] | null };
}

export default function AccountingView() {
  const { user, company, einblick } = useAuth();
  const zeitAn = useModul('zeiterfassung');
  const timerAn = useModul('zeiterfassung.timer');
  const urlaubAn = useModul('urlaub');
  /*
    IM SUPPORTZUGANG SIND ZEITBUCHUNGEN VERSCHLOSSEN (Art. 9 DSGVO, in jeder
    Stufe). Gerechnet ergäbe das „11 Tage fehlen, −88:00“ für jeden — ein
    Fehlalarm, der den Support in die Irre führt (Testbericht 30.09.2026,
    M40). Stattdessen steht „nicht einsehbar“.
  */
  const imSupport = !!einblick;
  const toast = useToast();
  /*
    DER LETZTE STAND (Stufe 3). Die Buchungen kommen beim zweiten Besuch als
    Live-Liste sofort aus dem Zwischenspeicher; ohne gemerkte Belegschaft und
    Baustellen stünde die Seite dann kurz mit „Noch keine Benutzer angelegt.“
    und Baustellennummern statt Kunden da (Messung 11.10.2026).
  */
  const { anfang, merken } = useGemerkt<UebersichtStand>(user ? schluessel('mitarbeiteruebersicht', user) : null);
  const [users, setUsers] = useState<AppUser[]>(() => anfang?.users ?? []);
  /** Die Belegschaft ist da — erst dann prüft die Seite die Arbeitszeitgrenzen (sonst zweimal: leer, dann voll). */
  const [belegschaftDa, setBelegschaftDa] = useState(() => anfang?.users !== undefined);
  const [projects, setProjects] = useState<Project[]>(() => anfang?.projekte?.liste ?? []);
  /** Für welche Baustellennummern `projects` geladen ist (oder scheiterte); `null` = noch für keine. */
  const [projekteFuer, setProjekteFuer] = useState<string | null>(() => anfang?.projekte?.fuer ?? null);
  const [entries, setEntries] = useState<WithId<TimeEntry>[]>([]);
  /** Alle Fachminuten der vorkommenden Baustellen; `null` = konnte nicht geladen werden. */
  const [gesamtFach, setGesamtFach] = useState<Map<string, number> | null>(() =>
    anfang?.fach ? (anfang.fach.minuten ? new Map(anfang.fach.minuten) : null) : new Map(),
  );
  /** Für welche Baustellennummern `gesamtFach` gilt; `null` = noch für keine. */
  const [fachFuer, setFachFuer] = useState<string | null>(() => anfang?.fach?.fuer ?? null);
  const [loading, setLoading] = useState(true);
  const [belegschaftFehler, setError] = useState<string | null>(null);
  /*
    DER FEHLER DER BUCHUNGEN FÜR SICH (Z10): kommt die Live-Liste wieder,
    nimmt sie ihn zurück — ohne einen Fehler der Belegschaft mitzunehmen.
  */
  const [eintraegeFehler, setEintraegeFehler] = useState<string | null>(null);
  const error = belegschaftFehler ?? eintraegeFehler;
  /** Ein Nebenladevorgang ist ausgefallen — die Auswertung steht trotzdem. */
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  const [suche, setSuche] = useState('');
  /*
    AUS DER ADRESSE (Startseite, Nachtest 01.10.2026): `?filter=luecken`
    filtert auf „mit Tagen ohne Buchung“, `&monat=JJJJ-MM` wählt den Monat mit
    dem ältesten fehlenden Tag — am Monatsersten liegen die Lücken im Vormonat.
    Seit Runde 4 dasselbe mit `?nur=offen` (die Kennzahl „Tage ohne Buchung“
    setzt es), und `?ansicht=woche` wählt die Woche.
  */
  const [adresse, setAdresse] = useSearchParams();
  const [nurLuecken, setNurLuecken] = useState(adresse.get('filter') === 'luecken' || adresse.get('nur') === 'offen');
  /** Offener Zeitraum-Export für einen Mitarbeiter. */
  const [exportFor, setExportFor] = useState<AppUser | null>(null);
  /*
    DAS SEITENFENSTER. Es zeigt die Person (über die Zeile oder einen Tag
    geöffnet) oder eine Aufgabe: Zeit erfassen, einen Eintrag korrigieren,
    eine Krankmeldung. Eine Aufgabe aus dem Fenster der Person heraus steht
    IM SELBEN Fenster (Auftrag 3.5) und führt danach zur Person zurück.
  */
  const [person, setPerson] = useState<{ uid: string; tag: string | null } | null>(null);
  const [aufgabe, setAufgabe] = useState<Aufgabe | null>(null);
  // Der Rückweg aus einem Formular behält den Prüfstand je Person und Monat.
  const [offeneFehltage, setOffeneFehltage] = useState<Record<string, boolean>>({});
  const [toDelete, setToDelete] = useState<WithId<TimeEntry> | null>(null);
  /** Die Auswahl von Monat und Jahr, die ein Klick auf den Titel öffnet. */
  const [wahlOffen, setWahlOffen] = useState(false);

  const now = new Date();
  const heute = localDateStr(now);
  const monatAusAdresse = /^(\d{4})-(\d{2})$/.exec(adresse.get('monat') ?? '');
  const [year, setYear] = useState(monatAusAdresse ? Number(monatAusAdresse[1]) : now.getFullYear());
  const [month, setMonth] = useState(monatAusAdresse ? Number(monatAusAdresse[2]) - 1 : now.getMonth());
  /** Der Montag der gezeigten Woche; leer = die Startwoche des Monats. */
  const [wocheAb, setWocheAb] = useState<string | null>(null);
  /* Im Supportzugang gibt es keine Woche — wie keinen Streifen (Auftrag 3.2). */
  const ansicht: 'monat' | 'woche' = !imSupport && adresse.get('ansicht') === 'woche' ? 'woche' : 'monat';
  const tageZeigen = !imSupport && adresse.get('tage') === 'alle';
  const montag = wocheAb ?? startWoche(year, month, heute);
  const wochenTage = useMemo(() => tageDerWoche(montag), [montag]);
  /*
    NUR DER GEZEIGTE ZEITRAUM (Mengengerüst, 18.10.2026): der Monat mit einer
    Woche davor und danach — so weit schaut die Karte „Arbeitszeitgrenzen“,
    ob sich etwas geändert hat — und in der Ansicht „Woche“ auch deren Tage.

    Bis dahin lud die Seite jede Buchung des Jahres (im Testbestand 35.100
    Zeilen, 22 MB, fast zwei Minuten bis zur Ruhe). Gebraucht wurde das Jahr
    nur für die Urlaubstage; die kommen jetzt aus einer eigenen, schmalen
    Live-Abfrage (`urlaubAlle` unten).
  */
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;

  /*
    DER MONATSABSCHLUSS (Durchsicht 15.11.2026, Z6, E1) — nur, wenn der
    Betrieb ihn führt. Abschließen lässt sich ein vergangener Monat; danach
    gehen Änderungen nur über den Korrekturantrag, oder der Monat wird mit
    Grund wieder geöffnet. Die Datenbank sperrt, die Seite sagt es.
  */
  const abschlussAn = company?.zeitMonatsabschluss === true;
  const [abschluesse, setAbschluesse] = useState<Monatsabschluss[]>([]);
  /** Der Verlauf ist da — vorher ist „noch offen“ keine Aussage. */
  const [abschlussGeladen, setAbschlussGeladen] = useState(false);
  const [abschlussVersuch, setAbschlussVersuch] = useState(0);
  const [abschlussFrage, setAbschlussFrage] = useState<'abschliessen' | 'oeffnen' | null>(null);
  const [oeffnenGrund, setOeffnenGrund] = useState('');
  useEffect(() => {
    if (!user || !abschlussAn) return;
    let weg = false;
    listMonatsabschluesse(user.companyId)
      .then((rows) => { if (!weg) { setAbschluesse(rows); setAbschlussGeladen(true); } })
      .catch(() => { if (!weg) setNebenFehler('Der Stand des Monatsabschlusses'); });
    return () => { weg = true; };
  }, [user, abschlussAn, abschlussVersuch]);
  const abschlussDesMonats = abschlussStand(abschluesse).get(monthPrefix) ?? null;
  const monatAbgeschlossen = abgeschlosseneMonate(abschluesse, abschlussAn).has(monthPrefix);
  // Wie `zeit_monat_abschliessen`: Buchhaltung, Geschäftsführung, Administration — im Supportzugang nicht.
  const darfAbschliessen = !!user && !imSupport && ['Buchhaltung', 'Geschäftsführung', 'Administrator'].includes(user.role);
  /*
    NACH DEM ABSCHLUSS GEÄNDERT (N-Z-3): Eintritt, Austritt und Saldo-Start
    bleiben änderbar und verschieben das Soll des abgeschlossenen Monats. Das
    steht hier, sonst weicht die Lohnverrechnung unbemerkt ab.
  */
  const [danachGeaendert, setDanachGeaendert] = useState<AbschlussAenderung[]>([]);
  useEffect(() => {
    setDanachGeaendert([]);
    if (!monatAbgeschlossen || !darfAbschliessen) return;
    let weg = false;
    abschlussAenderungen(monthPrefix)
      .then((z) => { if (!weg) setDanachGeaendert(z); })
      .catch(() => { if (!weg) setNebenFehler('Die Änderungen nach dem Monatsabschluss'); });
    return () => { weg = true; };
  }, [monatAbgeschlossen, darfAbschliessen, monthPrefix, abschlussVersuch]);
  const monatVergangen = monthPrefix < todayStr().slice(0, 7);
  const monatsAnfang = `${monthPrefix}-01`;
  const monatsLetzter = localDateStr(new Date(year, month + 1, 0));
  const ladenVon = [plusTage(monatsAnfang, -7), ...(ansicht === 'woche' ? [montag] : [])].sort()[0];
  const ladenBis = [plusTage(monatsLetzter, 7), ...(ansicht === 'woche' ? [wochenTage[6]] : [])].sort().reverse()[0];

  useEffect(() => {
    if (!user) return;
    listUsers(user.companyId)
      .then((u) => {
        setUsers(u);
        setBelegschaftDa(true);
        merken({ users: u });
      })
      .catch((e) => setError(grundAus(e, 'Die Belegschaft konnte nicht geladen werden. Bitte später erneut versuchen.')));
  }, [user, merken]);

  /**
   * Nur die Baustellen, die in den geladenen Buchungen VORKOMMEN.
   *
   * Gebraucht werden hier ausschliesslich Kundenname und Stundenbudget zu den
   * Nummern, die ohnehin schon auf dem Schirm sind. Vorher wurde dafuer der
   * gesamte Baustellenbestand des Betriebs geladen — nach zehn Jahren
   * zweitausend Dokumente, um dreissig Namen nachzuschlagen. Die Menge haengt
   * jetzt am angezeigten Zeitraum, nicht am Alter des Betriebs.
   */
  const projektNummern = useMemo(
    () => [
      ...new Set(
        // Nur der Monat — die Auswertung je Baustelle zeigt ihn; die Tage drumherum brauchen keine Baustellendaten.
        entries.filter((e) => e.date.startsWith(monthPrefix)).map((e) => e.projectNumber).filter(Boolean) as string[],
      ),
    ],
    [entries, monthPrefix],
  );
  const nummernSchluessel = projektNummern.join('|');
  useEffect(() => {
    // Erst mit den Buchungen: der leere Anfang ist keine Aussage über die Baustellen.
    if (!user || loading) return;
    if (projektNummern.length === 0) {
      setProjects([]);
      setProjekteFuer(nummernSchluessel);
      return;
    }
    // Eine überholte Antwort (die Buchungen haben sich inzwischen geändert) setzt nichts mehr.
    let weg = false;
    // Ohne die Stammdaten stehen in der Auswertung nur Baustellennummern.
    listProjectsByNumbers(user.companyId, projektNummern)
      .then((liste) => {
        if (weg) return;
        setProjects(liste);
        setProjekteFuer(nummernSchluessel);
        merken({ projekte: { fuer: nummernSchluessel, liste } });
      })
      .catch(() => {
        if (weg) return;
        setNebenFehler('Die Baustellendaten');
        setProjekteFuer(nummernSchluessel);
      });
    return () => {
      weg = true;
    };
    // Am Inhalt haengen, nicht an der Array-Identitaet: sonst laedt jeder
    // Renderdurchlauf neu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, nummernSchluessel, loading]);

  /**
   * ALLE Stunden der vorkommenden Baustellen — nur für den Budgetstand.
   *
   * WARUM DAS SEIN MUSS. `estimatedHours` ist für den GANZEN Auftrag
   * kalkuliert. Die Auswertung verglich dagegen die Stunden des gewählten
   * Monats damit und meldete „22,5 h / 40 h · 56 %", während dieselbe
   * Baustelle im Dashboard bei „39,5 von 40 h · 99 %" stand — der
   * Unterschied waren die Stunden des Vormonats. Wer hier nachsah, hielt eine
   * ausgereizte Baustelle für halb offen.
   *
   * Dieselbe Funktion wie im Dashboard, damit die beiden Zahlen aus
   * derselben Quelle kommen und nicht wieder auseinanderlaufen können.
   *
   * `null` heißt „nicht geladen" — die Auswertung lässt den Balken dann weg,
   * statt auf die Monatszahl zurückzufallen. Das war ja der Fehler.
   */
  useEffect(() => {
    if (!user || loading) return;
    if (projektNummern.length === 0) {
      setGesamtFach(new Map());
      setFachFuer(nummernSchluessel);
      return;
    }
    let verworfen = false;
    // Die Summen aus der Datenbank, nicht alle Buchungen aller Jahre (Analyse 09.10.2026).
    stundenDerBaustellen(projektNummern)
      .then((stunden) => {
        if (verworfen) return;
        const fach = fachMinutenJeBaustelle(stunden);
        setGesamtFach(fach);
        setFachFuer(nummernSchluessel);
        merken({ fach: { fuer: nummernSchluessel, minuten: [...fach] } });
      })
      .catch(() => {
        if (verworfen) return;
        setGesamtFach(null);
        setFachFuer(nummernSchluessel);
        setNebenFehler('Die Gesamtstunden der Baustellen');
      });
    return () => {
      verworfen = true;
    };
    // Am Inhalt haengen, nicht an der Array-Identitaet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, nummernSchluessel, loading]);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    return subscribeEntriesInRange(
      user.companyId,
      ladenVon,
      ladenBis,
      (rows) => {
        setEntries(rows);
        setEintraegeFehler(null);
        setLoading(false);
      },
      (e) => {
        setEintraegeFehler(grundAus(e, 'Die Zeitbuchungen konnten nicht geladen werden. Bitte später erneut versuchen.'));
        setLoading(false);
      },
    );
  }, [user, ladenVon, ladenBis]);

  /*
    DIE FREIEN ZEITFELDER (M06b): ihre Werte für denselben Zeitraum wie die
    Buchungen — im Tagesnachweis der Person, im Export und als Zahl der
    offenen Angaben des Monats. Im Supportzugang nicht: die Werte gehören zu
    den Buchungen, und die bleiben ihm verschlossen.
  */
  const feldsatz = useFeldsatz(user, company?.modules);
  const feldwerte = useFeldwerte({
    companyId: user?.companyId, an: feldsatz.an && !imSupport, von: ladenVon, bis: ladenBis, eintraege: entries,
  });
  const rolleVon = useMemo(() => new Map(users.map((u) => [u.uid, u.role])), [users]);
  const offenFuer = useCallback(
    (e: TimeEntry) => offeneAngaben(
      typeof e.zeitfeldFassung === 'number' ? feldwerte.fassungen.get(e.zeitfeldFassung) : null,
      feldsatz.definitionen, e, rolleVon.get(e.userId), feldwerte.werte.get(e.id),
    ),
    [feldwerte, feldsatz.definitionen, rolleVon],
  );
  /** Wie viele Angaben im gezeigten Monat offen sind — „fehlt“ und „Nachpflege“. */
  const zfOffen = useMemo(() => {
    let fehlt = 0;
    let nachpflege = 0;
    if (!feldsatz.an || imSupport) return { fehlt, nachpflege };
    for (const e of entries) {
      if (!e.date.startsWith(monthPrefix)) continue;
      const o = offenFuer(e);
      fehlt += o.fehlt.length;
      nachpflege += o.nachpflege.length;
    }
    return { fehlt, nachpflege };
  }, [entries, monthPrefix, offenFuer, feldsatz.an, imSupport]);
  const zfExport = feldsatz.an ? { definitionen: feldsatz.definitionen, werte: feldwerte.werte } : undefined;

  /*
    DIE URLAUBSTAGE — eine eigene, schmale Live-Abfrage neben dem Zeitraum.

    Zwei Zahlen brauchen mehr als den Monat: „Urlaub im Jahr“ zählt jeden
    Urlaubstag des Jahres, und der Resturlaub hängt seit dem Übertrag am
    ganzen Verlauf — was 2026 offen blieb, steht 2027 zur Verfügung. Ohne den
    Verlauf wäre der Übertrag hier immer null; die Mitarbeiteransicht zeigte
    den richtigen Stand und die Lohn-CSV den alten.

    Geholt werden NUR Urlaubstage, serverseitig gefiltert: ab dem frühesten
    Startdatum der Belegschaft (früher gibt es für den Verlauf nichts zu
    rechnen), mindestens aber ab Jahresbeginn (für „Urlaub im Jahr“). Erst
    mit der Belegschaft, sonst begänne die Abfrage zweimal.
  */
  /*
    JE PERSON DIE TAGE, NICHT DIE GANZEN BUCHUNGEN (L5): gelesen werden hier
    nur Person und Tag. Vorher kamen alle Urlaubsbuchungen seit dem
    frühesten Start als ganze Zeilen — bei 50 Personen und zehn Jahren
    9.795 Zeilen, 8,2 MB; jetzt 127 KB.
  */
  const [urlaubAlle, setUrlaubAlle] = useState<Urlaubstag[]>([]);
  /** Für welchen Zeitraum `urlaubAlle` steht (oder scheiterte); `null` = noch für keinen. */
  const [urlaubFuer, setUrlaubFuer] = useState<string | null>(null);
  /*
    FÜR WELCHEN ZEITRAUM DAS LADEN SCHEITERTE (Z7, Durchsicht 15.11.2026).
    Bis dahin rechnete die Seite dann still mit null genommenen Tagen: jeder
    Resturlaub auf vollem Anspruch, und die Lohn-CSV ging so hinaus. Jetzt
    steht der Resturlaub als unbekannt da, und beide CSV warten.
  */
  const [urlaubFehlerFuer, setUrlaubFehlerFuer] = useState<string | null>(null);
  const [urlaubVersuch, setUrlaubVersuch] = useState(0);
  const fruehesterStart = useMemo(
    () => users.flatMap((u) => [u.appStartDate, ...(u.fruehereDienste ?? []).map((d) => d.start)])
      .filter((d): d is string => !!d).sort()[0] ?? null,
    [users],
  );
  const urlaubVon = fruehesterStart && fruehesterStart < `${year}-01-01` ? fruehesterStart : `${year}-01-01`;
  const urlaubSchluessel = `${urlaubVon}|${year}`;

  useEffect(() => {
    if (!user || !belegschaftDa) return;
    return beobachteUrlaubstage(
      user.companyId,
      urlaubVon,
      `${year}-12-31`,
      (rows) => {
        setUrlaubAlle(rows);
        setUrlaubFuer(urlaubSchluessel);
        setUrlaubFehlerFuer(null);
      },
      // Fehlen die Urlaubstage, darf die Ansicht nicht kippen — sie steht,
      // aber was am Urlaub hängt, gilt als unbekannt (`urlaubBekannt`).
      () => {
        setUrlaubAlle([]);
        setUrlaubFuer(urlaubSchluessel);
        setUrlaubFehlerFuer(urlaubSchluessel);
      },
    );
  }, [user, belegschaftDa, urlaubVon, year, urlaubSchluessel, urlaubVersuch]);
  /** Der Urlaub dieses Zeitraums ist da — nur dann sind Resturlaub und „Urlaub im Jahr“ eine Aussage. */
  const urlaubBekannt = urlaubFuer === urlaubSchluessel && urlaubFehlerFuer !== urlaubSchluessel;

  /** Je Person die Urlaubstage: des Jahres (für „Urlaub im Jahr“) und seit dem frühesten Start (der Verlauf). */
  const urlaubJePerson = useMemo(() => {
    const m = new Map<string, { jahr: Urlaubstag[]; verlauf: Urlaubstag[] }>();
    for (const e of urlaubAlle) {
      const p = m.get(e.userId) ?? { jahr: [], verlauf: [] };
      if (e.date.startsWith(String(year))) p.jahr.push(e);
      // Wie bisher: ohne ein Startdatum in der Belegschaft gibt es keinen Verlauf.
      if (fruehesterStart && e.date >= fruehesterStart) p.verlauf.push(e);
      m.set(e.userId, p);
    }
    return m;
  }, [urlaubAlle, year, fruehesterStart]);

  /*
    DIE ANPASSUNGEN DES URLAUBSANSPRUCHS (Elternkarenz, unbezahlter Urlaub).
    Ohne sie stünde in Übersicht und Lohn-CSV ein zu hoher Resturlaub —
    deshalb ein sichtbarer Teilfehler, kein stilles Weiterrechnen.
  */
  const [anpassungen, setAnpassungen] = useState<UrlaubsanspruchAnpassung[]>([]);
  /** Ohne sie verjährt nichts (Z-12) — scheitert das Laden, steht der Urlaub eher zu hoch als zu niedrig da, und die Seite sagt es. */
  const [hinweise, setHinweise] = useState<UrlaubHinweis[]>([]);
  useEffect(() => {
    if (!user) return;
    let abgemeldet = false;
    listAnpassungen(user.companyId)
      .then((rows) => { if (!abgemeldet) setAnpassungen(rows); })
      .catch(() => { if (!abgemeldet) setNebenFehler('Die Anpassungen des Urlaubsanspruchs'); });
    listUrlaubHinweise(user.companyId)
      .then((rows) => { if (!abgemeldet) setHinweise(rows); })
      .catch(() => { if (!abgemeldet) setNebenFehler('Die Hinweise vor der Verjährung von Urlaub'); });
    return () => { abgemeldet = true; };
  }, [user]);

  /*
    DIE SEITE STEHT, WENN IHRE GANZE GRUNDLAGE DA IST (Stufe 2): Buchungen,
    Belegschaft, Baustellen und deren Gesamtstunden für genau diese
    Buchungen. Bis 11.10.2026 hing das allein an den Buchungen — beim ersten
    Besuch kamen die anderen zufällig früher, beim zweiten (Buchungen aus dem
    Zwischenspeicher) nicht.

    STEHT SIE EINMAL, BLEIBT SIE STEHEN: kommt live eine Buchung auf einer
    neuen Baustelle dazu, lädt deren Name nach, ohne dass die Liste wieder
    zum Platzhalter wird. Ein anderes Jahr ist eine neue Grundlage.
  */
  const grundlage = `${ladenVon}|${ladenBis}`;
  const vollstaendig =
    !loading &&
    belegschaftDa &&
    projekteFuer === nummernSchluessel &&
    fachFuer === nummernSchluessel &&
    urlaubFuer === urlaubSchluessel;
  const [standFuer, setStandFuer] = useState<string | null>(null);
  useEffect(() => {
    if (vollstaendig) setStandFuer(grundlage);
  }, [vollstaendig, grundlage]);
  const bereit = !loading && (vollstaendig || standFuer === grundlage);

  const halbeTage = dezemberHalbtage(company);
  // Nachtzeit und Überstundenmodell des Betriebs (Paket 2c) für die Ausleitung.
  const lohn = { nacht: nachtzeitVon(company), ueberstunden: ueberstundenRegelVon(company) };

  // Deaktivierte Mitarbeiter fallen aus der Auswertung (Legacy:5407).
  const relevant = useMemo(
    () =>
      users
        .filter((u) => fuehrtZeitkonto(u) && u.active !== false)
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [users],
  );
  /*
    MIT DEN AUSGESCHIEDENEN DES MONATS (Befund 09.11.2026): ein deaktiviertes
    Konto steht da, sobald es im Monat gebucht hat — seine letzten Stunden
    gehören in Lohn-CSV und Übersicht. Der Schlüssel als Text, damit die
    Liste nur neu entsteht, wenn jemand Neues im Monat bucht, nicht bei jeder
    Live-Meldung.
  */
  const gebuchtSchluessel = useMemo(
    () => [...new Set(entries.filter((e) => e.date.startsWith(monthPrefix)).map((e) => e.userId))].sort().join('|'),
    [entries, monthPrefix],
  );
  const personen = useMemo(
    () => personenImMonat(users, new Set(gebuchtSchluessel.split('|')), monthPrefix),
    [users, gebuchtSchluessel, monthPrefix],
  );
  /*
    MIT SALDO: die Aktiven und wer mit Austrittsdatum ausgeschieden ist (E87)
    — dessen Gesamtsaldo am letzten Tag ist die Zahl für die Endabrechnung.
  */
  const mitSaldo = useMemo(() => personen.filter((u) => !ohneSollAussage(u)), [personen]);

  /*
    DER STAND DER BUCHUNGEN FÜR DIE ARBEITSZEITGRENZEN (Runde 3, G12). Die
    Buchungen hält diese Seite ohnehin live; ändert sich im Monat samt einer
    Woche davor und danach etwas — gebucht, korrigiert, gelöscht, auch von
    einem anderen Gerät —, prüft die Karte neu. Am Inhalt, nicht an der
    Identität des Arrays: jede Meldung der Live-Verbindung ist ein neues.
  */
  const grenzStand = useMemo(() => {
    const ab = new Date(Date.UTC(year, month, 1 - 7)).toISOString().slice(0, 10);
    const bis = new Date(Date.UTC(year, month + 1, 7)).toISOString().slice(0, 10);
    return entries
      .filter((e) => e.date >= ab && e.date <= bis)
      .map((e) => `${e.id}:${e.userId}:${e.date}:${e.status}:${e.startTime ?? ''}-${e.endTime ?? ''}:${e.breakDuration ?? 0}`)
      .sort()
      .join('|');
  }, [entries, year, month]);

  /*
    DER GESAMTSALDO JE PERSON (19.10.2026) — dieselbe Zahl wie im Fenster der
    Person, für alle auf einmal geholt (`gesamtsaldenLaden`). Erst wenn die
    Liste steht: die Spalte soll die Seite nicht aufhalten. Neu geholt, wenn
    sich die Personen oder die Buchungen im Blick ändern — gebündelt nach
    anderthalb Sekunden, damit ein Speichern mit mehreren Meldungen nicht
    mehrmals holt. Bis die neue Zahl da ist, bleibt die alte stehen.
  */
  const [gesamt, setGesamt] = useState<Map<string, number> | 'laedt' | 'fehler'>('laedt');
  const gesamtGeholt = useRef(false);
  /** Zählt mit jeder Auszahlung oder Berichtigung (Z-3): sie ändert den Saldo, aber keine Buchung im Blick. */
  const [saldoStand, setSaldoStand] = useState(0);
  const personenStand = mitSaldo
    .map((u) => [u.uid, u.appStartDate, u.austritt, u.weeklyTargetHours, u.initialOvertime, u.workDays?.join(','), JSON.stringify(u.tagessoll ?? null), JSON.stringify(u.arbeitszeitVerlauf ?? null)].join(':'))
    .join('|');
  useEffect(() => {
    if (!user || imSupport || !bereit) return;
    let weg = false;
    const t = setTimeout(() => {
      gesamtsaldenLaden(user.companyId, mitSaldo, halbeTage)
        .then((m) => {
          if (weg) return;
          gesamtGeholt.current = true;
          setGesamt(m);
        })
        .catch(() => {
          if (weg) return;
          setGesamt('fehler');
          setNebenFehler('Der Gesamtsaldo');
        });
    }, gesamtGeholt.current ? 1500 : 0);
    return () => {
      weg = true;
      clearTimeout(t);
    };
    // Am Inhalt, nicht an der Identität der Arrays (siehe `grenzStand`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, imSupport, bereit, personenStand, halbeTage, grenzStand, saldoStand]);

  /** Die eigenen Buchungen je Person — einmal geordnet, nicht je Zeile über alle gefiltert. */
  const eigene = useMemo(() => {
    const m = new Map<string, WithId<TimeEntry>[]>();
    for (const e of entries) {
      const l = m.get(e.userId);
      if (l) l.push(e);
      else m.set(e.userId, [e]);
    }
    return m;
  }, [entries]);

  const alleRows = useMemo(
    () => {
      // Die Woche vor dem Ersten zählt für die 51. Wochenstunde (KV); geladen ist sie mit dem Monat.
      const erster = `${monthPrefix}-01`;
      const wochenbeginn = montagVon(erster);
      return personen.map((u) => {
        // Über `eigene`: je Person über alle Buchungen gefiltert wuchs mit Belegschaft MAL Buchungen (Ladezeit, 19.10.2026).
        const ihre = eigene.get(u.uid) ?? [];
        const monthEntries = ihre.filter((e) => e.date.startsWith(monthPrefix));
        const urlaub = urlaubJePerson.get(u.uid);
        const deaktiviert = istDeaktiviert(u);
        const ohneSoll = ohneSollAussage(u);
        return {
          user: u,
          deaktiviert,
          ohneSoll,
          monthEntries,
          vorlauf: ihre.filter((e) => e.date >= wochenbeginn && e.date < erster),
          // Vom Jahr zählt hier nur der Urlaub (`yearlyUrlaubDays`) — die übrigen Buchungen des Jahres braucht die Rechnung nicht,
          // und von ihm nur Status und Tag: mehr trägt ein Urlaubstag nicht (L5).
          stats: calcMonthStats(u, monthEntries, (urlaub?.jahr ?? []) as TimeEntry[], year, month, halbeTage, {
            verlauf: (urlaub?.verlauf ?? []).map((e) => ({ von: e.date, tage: tagesAnteil(e.date, halbeTage) })),
            regel: mitHinweisen(uebertragsRegel(company, u), hinweise.filter((h) => h.userId === u.uid)),
            anpassungen: anpassungen.filter((a) => a.userId === u.uid),
          }),
          // Ohne Austrittsdatum ist ein Tag nach dem Ausscheiden keine Lücke; mit ihm zählt bis dahin jeder Tag (E87).
          completeness: ohneSoll
            ? { status: 'complete' as const, missingCount: 0, missingDates: [] }
            : calcCompleteness(u, monthEntries, year, month),
        };
      });
    },
    [personen, eigene, monthPrefix, year, month, urlaubJePerson, company, halbeTage, anpassungen, hinweise],
  );

  /**
   * Suche und Filter. Bei zwanzig Monteuren ist die Liste sonst nur noch
   * scrollbar: wer EINEN Mitarbeiter prüfen will, sucht ihn; wer den Monat
   * abschliesst, will die mit Luecken sehen und nicht die anderen achtzehn.
   */
  const luecken = useMemo(
    () => alleRows.filter((r) => r.completeness.missingCount > 0).length,
    [alleRows],
  );
  const offeneTage = useMemo(() => alleRows.reduce((s, r) => s + r.completeness.missingCount, 0), [alleRows]);
  /*
    „GEBUCHT BISHER“ ÜBER ALLE: die Summe derselben Zahlen, die in den Zeilen
    stehen (`stats.istMin`, `stats.sollMin`) — nichts neu gerechnet.
  */
  // Ohne die Deaktivierten ohne Austrittsdatum: ihr Soll ist keine Aussage, und Ist ohne Soll verzöge den Vergleich.
  const summe = useMemo(
    () => alleRows.reduce((s, r) => (r.ohneSoll ? s : { ist: s.ist + r.stats.istMin, soll: s.soll + r.stats.sollMin }), { ist: 0, soll: 0 }),
    [alleRows],
  );
  const aktiveZeilen = useMemo(() => alleRows.filter((r) => !r.ohneSoll).length, [alleRows]);

  /*
    DIE ARBEITSZEITGRENZEN — EINMAL geprüft für die ganze Seite: die Karte,
    der Streifen (`.st-grenze`) und das Seitenfenster lesen
    dieselben Fälle. Im Supportzugang gar nicht (Zeitbuchungen verschlossen).
  */
  const grenzDaten = useArbeitszeitGrenzen({
    companyId: user?.companyId ?? '',
    personen,
    jahr: year,
    monat: month,
    aktualisiert: loading ? undefined : grenzStand,
    /*
      ERST WENN DIE LISTE STEHT (Ladezeit, 19.10.2026): die Karte prüft mit
      den Buchungen der Seite und holt selbst nur den Vorlauf für den
      Durchschnitt — der teilte sich sonst die Leitung mit der Liste, und
      die stand gemessen Sekunden später da.
    */
    aus: imSupport || !user || !belegschaftDa || loading,
    durchrechnungWochen: company?.durchrechnungWochen,
    kjbgVerteilungKv: company?.kjbgVerteilungKv === true,
    eintraegeDerSeite: entries,
  });
  const grenzenJePerson = useMemo(() => {
    const m = new Map<string, Grenzfall[]>();
    for (const { person: p, fall } of grenzDaten.stand?.faelle ?? []) m.set(p.uid, [...(m.get(p.uid) ?? []), fall]);
    return m;
  }, [grenzDaten.stand]);

  /** Die Tage des Monats je Person — für den Streifen und das Seitenfenster. */
  const monatsTage = useMemo(() => tageDesMonats(year, month), [year, month]);
  const monatsWerte = useMemo(() => {
    const m = new Map<string, ReturnType<typeof tagesauswertung>>();
    for (const r of alleRows) {
      m.set(
        r.user.uid,
        tagesauswertung({
          user: r.user,
          eintraege: r.monthEntries,
          tage: monatsTage,
          fehlend: r.completeness.missingDates,
          halbeTage,
          heute,
          grenzen: grenzenJePerson.get(r.user.uid),
        }),
      );
    }
    return m;
  }, [alleRows, monatsTage, halbeTage, heute, grenzenJePerson]);

  /*
    DIE WOCHE: dieselbe Tagesauswertung über sieben Tage. Die fehlenden Tage
    kommen aus `offeneWerktage` — derselben Funktion, aus der die
    Vollständigkeit des Monats ihre Tage hat, nur über die Woche.
  */
  const wochenWerte = useMemo(() => {
    const m = new Map<string, ReturnType<typeof tagesauswertung>>();
    if (ansicht !== 'woche') return m;
    const von = new Date(`${wochenTage[0]}T00:00:00`);
    const bis = new Date(`${wochenTage[6]}T00:00:00`);
    for (const p of personen) {
      // Die Woche kann über den Monatsrand reichen — die Person also, wie sie an deren Ende beschäftigt war (Z-5).
      const u = dienstAm(users.find((x) => x.uid === p.uid) ?? p, wochenTage[6]);
      const own = (eigene.get(u.uid) ?? []).filter((e) => e.date >= wochenTage[0] && e.date <= wochenTage[6]);
      m.set(
        u.uid,
        tagesauswertung({
          user: u,
          eintraege: own,
          tage: wochenTage,
          fehlend: istDeaktiviert(u) ? [] : offeneWerktage(u, own, von, bis),
          halbeTage,
          heute,
          grenzen: grenzenJePerson.get(u.uid),
        }),
      );
    }
    return m;
  }, [ansicht, personen, users, eigene, wochenTage, halbeTage, heute, grenzenJePerson]);

  const angezeigteSumme = useMemo(() => {
    if (ansicht !== 'woche') return summe;
    return alleRows.reduce((s, r) => {
      if (r.ohneSoll) return s;
      const woche = summeDerTage(wochenWerte.get(r.user.uid) ?? []);
      return { ist: s.ist + woche.istMin, soll: s.soll + woche.sollMin };
    }, { ist: 0, soll: 0 });
  }, [ansicht, summe, alleRows, wochenWerte]);

  /**
   * Suche und Filter. Bei zwanzig Monteuren ist die Liste sonst nur noch
   * scrollbar: wer EINEN Mitarbeiter prüfen will, sucht ihn; wer den Monat
   * abschliesst, will die mit Luecken sehen und nicht die anderen achtzehn.
   * Die Suche wirkt über alle Personen, beide Gruppen.
   */
  const rows = useMemo(() => {
    const q = suche.trim().toLowerCase();
    return alleRows.filter(
      (r) =>
        (!q || r.user.name.toLowerCase().includes(q)) &&
        (!nurLuecken || r.completeness.missingCount > 0),
    );
  }, [alleRows, suche, nurLuecken]);

  const zeilen = useMemo((): UebersichtZeile[] => {
    const saldoText = (min: number) => `${min > 0 ? '+' : ''}${fmtMin(min)}`;
    return rows.map(({ user: u, stats, completeness, deaktiviert, ohneSoll }) => {
      const einstufung = einstufungText(u, heute) || u.role;
      if (imSupport) {
        return { user: u, einstufung, zustand: null, werte: [], offen: 0, gebucht: '', soll: '', saldo: '' };
      }
      // Ohne Austrittsdatum: was gebucht ist, ja; Soll und Saldo sind keine Aussage. Mit ihm bis zum letzten Tag (E87).
      const mitSoll = stats.hasConfig && !ohneSoll;
      const ausgeschieden: UebersichtZeile['zustand'] = deaktiviert
        ? { stand: 'storniert', wort: u.austritt ? `Ausgetreten am ${datumAT(u.austritt)}` : 'Deaktiviert' }
        : null;
      if (ansicht === 'woche') {
        const werte = wochenWerte.get(u.uid) ?? [];
        const offen = werte.filter((t) => t.zustand === 'fehlt').length;
        const s = summeDerTage(werte);
        return {
          user: u,
          einstufung,
          // Eine Lücke vor dem Austritt geht vor: sie ist zu tun (E87).
          zustand: offen > 0 ? { stand: 'achtung', wort: offen === 1 ? '1 Tag fehlt' : `${tageWort(offen)} fehlen` } : ausgeschieden,
          werte,
          offen,
          gebucht: fmtMin(s.istMin),
          soll: mitSoll ? fmtMin(s.sollMin) : '—',
          saldo: mitSoll ? saldoText(s.saldoMin) : '—',
        };
      }
      const offen = completeness.missingCount;
      return {
        user: u,
        einstufung,
        zustand:
          offen > 0
            ? { stand: 'achtung', wort: `${tageWort(offen)} ohne Buchung` }
            : ausgeschieden ?? (!stats.hasConfig
              ? { stand: 'offen', wort: 'Kein Eintritt hinterlegt' }
              : completeness.status === 'today_only'
                /* „Heute offen“ ist keine Lücke, sondern der laufende Tag. */
                ? { stand: 'offen', wort: 'Heute offen' }
                : { stand: 'erledigt', wort: 'Vollständig' }),
        werte: monatsWerte.get(u.uid) ?? [],
        grenze: (grenzenJePerson.get(u.uid)?.length ?? 0) > 0,
        offen,
        gebucht: fmtMin(stats.istMin),
        soll: ohneSoll ? '—' : fmtMin(stats.sollMin),
        /* Ohne Eintrittsdatum ist der Saldo keine Null, sondern gar keine Aussage. */
        saldo: mitSoll ? saldoText(stats.saldoMin) : '—',
        gesamt:
          ohneSoll
            ? '—'
            : gesamt === 'laedt'
            ? '…'
            : gesamt === 'fehler' || !gesamt.has(u.uid)
              ? '—'
              : saldoText(Math.round(gesamt.get(u.uid)! * 60)),
        /* Dieselbe Zahl für die Saldolinie — gerundet wie im Text, damit Strecke und Zahl übereinstimmen. */
        gesamtMinuten: !ohneSoll && gesamt instanceof Map && gesamt.has(u.uid) ? Math.round(gesamt.get(u.uid)! * 60) : null,
      };
    });
  }, [rows, imSupport, ansicht, wochenWerte, monatsWerte, heute, grenzenJePerson, gesamt]);

  /* DIE AUSWAHL VON MONAT UND JAHR wie bisher: Jänner bis Dezember, das laufende Jahr und vier davor. */
  const yearOptions = Array.from({ length: JAHRE_ZURUECK + 1 }, (_, i) => now.getFullYear() - i);
  const erstesJahr = now.getFullYear() - JAHRE_ZURUECK;

  function waehleMonat(j: number, m: number) {
    const d = new Date(j, m, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setWocheAb(null);
  }

  /*
    ‹ › BLÄTTERN: im Monat monatsweise, in der Woche wochenweise — über
    Jahresgrenzen, aber nicht aus der Auswahl hinaus (die Jahre der Auswahl
    sind die, die es gibt). In der Woche folgt der Monat dem Donnerstag der
    Woche, wie die Kalenderwoche: die Kennzahlen gehören dann zu ihr.
  */
  const zurueckMoeglich =
    ansicht === 'woche' ? Number(plusTage(montag, -4).slice(0, 4)) >= erstesJahr : year > erstesJahr || month > 0;
  const vorMoeglich =
    ansicht === 'woche' ? Number(plusTage(montag, 10).slice(0, 4)) <= now.getFullYear() : year < now.getFullYear() || month < 11;
  function blaettern(richtung: -1 | 1) {
    if (ansicht === 'woche') {
      const neu = plusTage(montag, 7 * richtung);
      const donnerstag = new Date(`${plusTage(neu, 3)}T00:00:00`);
      setWocheAb(neu);
      setYear(donnerstag.getFullYear());
      setMonth(donnerstag.getMonth());
      return;
    }
    waehleMonat(year, month + richtung);
  }

  /** Die Kennzahl „Tage ohne Buchung“: ein Klick filtert, ein zweiter hebt den Filter auf. */
  function filterUmschalten() {
    const an = !nurLuecken;
    setNurLuecken(an);
    const neu = new URLSearchParams(adresse);
    neu.delete('filter');
    if (an) neu.set('nur', 'offen');
    else neu.delete('nur');
    setAdresse(neu, { replace: true });
  }

  function ansichtWaehlen(a: 'monat' | 'woche') {
    const neu = new URLSearchParams(adresse);
    if (a === 'woche') neu.set('ansicht', 'woche');
    else neu.delete('ansicht');
    setAdresse(neu);
  }

  /*
    ZURÜCK ZUR PERSON. Nach dem Speichern oder Abbrechen einer Aufgabe steht
    wieder die Person im Fenster (sofern es von ihr aus geöffnet wurde) — mit
    den frischen Zahlen, denn die Buchungen kommen live.
  */
  const fensterInhalt = useRef<HTMLDivElement>(null);
  function aufgabeFertig() {
    setAufgabe(null);
  }
  function fensterZu() {
    setAufgabe(null);
    setPerson(null);
  }
  // Wechselt der Inhalt im offenen Fenster, geht der Fokus auf das Fenster selbst — der Knopf, der ihn hatte, ist weg.
  const fensterSchluessel = aufgabe ? `${aufgabe.art}` : person ? `person-${person.uid}` : '';
  useEffect(() => {
    if (!fensterSchluessel) return;
    const dialog = fensterInhalt.current?.closest<HTMLElement>('[role="dialog"]');
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
  }, [fensterSchluessel]);

  /** Überstunden und Mehrarbeit eines Monats im Modell „Tagesgrenze“ — dieselben Zahlen wie in der Monats-CSV. */
  const mitTagesgrenze = lohn.ueberstunden.modell === 'tagesgrenze';
  function ueberstundenDesMonats(r: (typeof alleRows)[number]): number {
    const ue = ueberstundenNachTagesgrenze(r.user, r.monthEntries, lohn.ueberstunden, halbeTage, r.vorlauf, lohn.nacht);
    return ue ? Math.round(ue.fuenfzigMin + ue.hundertMin + (ue.mehrarbeitTeilzeitMin ?? 0)) : 0;
  }

  /** Ohne geladenen Urlaub geht keine CSV hinaus — sie trüge einen falschen Resturlaub (Z7). */
  function urlaubFehltFuerCsv(): boolean {
    if (urlaubBekannt) return false;
    toast.error(
      urlaubFehlerFuer === urlaubSchluessel
        ? 'Der genommene Urlaub ist nicht geladen — die CSV wartet, sonst stünde ein falscher Resturlaub darin. Bitte oben „Erneut versuchen“.'
        : 'Der genommene Urlaub ist noch nicht geladen — die CSV wartet, bis er da ist.',
    );
    return true;
  }

  /** `abschluss`: gleich nach dem Abschließen übergeben, denn der Verlauf lädt dann noch. */
  async function exportMonthCsv(abschluss = monatAbgeschlossen && abschlussDesMonats ? abschlussText(abschlussDesMonats) : undefined) {
    if (urlaubFehltFuerCsv()) return;
    // Bewusst alleRows: der Monatsexport ist ein Abschluss und darf nicht
    // davon abhaengen, was gerade im Suchfeld steht.
    let zeitkonto: Awaited<ReturnType<typeof zeitkontoMonatsende>>;
    try {
      zeitkonto = await zeitkontoMonatsende(monthPrefix);
    } catch {
      // Ohne den Stand ginge die Datei mit zwei Spalten weniger hinaus — wie beim Urlaub wartet sie lieber.
      toast.error('Das Zeitkonto am Monatsende konnte nicht geladen werden — bitte die CSV noch einmal herunterladen.');
      return;
    }
    const zeilen = alleRows.map((r) => ({ ...r, zeitkonto: zeitkonto.get(r.user.uid) }));
    downloadCsv(buildMonthCsv(zeilen, year, month, halbeTage, lohn, entries.filter((e) => e.date.startsWith(monthPrefix)), zfExport, abschluss), monthCsvFilename(year, month));
    toast.success('Monats-CSV heruntergeladen');
  }

  function exportUserCsv(u: AppUser) {
    const r = alleRows.find((x) => x.user.uid === u.uid);
    if (!r || r.monthEntries.length === 0) {
      toast.error('Keine Einträge für diesen Monat.');
      return;
    }
    if (urlaubFehltFuerCsv()) return;
    downloadCsv(
      buildUserCsv(u, r.monthEntries, r.stats, year, month, halbeTage, lohn, r.vorlauf, zfExport, r.deaktiviert),
      userCsvFilename(u, year, month),
    );
    toast.success(`CSV für ${u.name} heruntergeladen`);
  }

  async function exportPdf(u: AppUser, from: string, to: string) {
    // Frisch aus der Datenbank statt aus der Ansicht: der gewählte Zeitraum
    // kann über das geladene Jahr hinausreichen.
    // Ab dem Montag davor: die Tage vor `from` in derselben Woche zählen für die 51. Wochenstunde (KV).
    const wochenbeginn = montagVon(from);
    // Nur die Buchungen dieser Person (Z8) — bisher die des ganzen Betriebs, im Browser gefiltert.
    const geladen = await listOwnEntriesInRange(user!.companyId, u.uid, wochenbeginn, to);
    const range = entriesInRange(geladen, u.uid, from, to);
    if (range.length === 0) throw new Error('Keine Einträge im gewählten Zeitraum.');
    const vorlauf = geladen.filter((e) => e.userId === u.uid && e.date >= wochenbeginn && e.date < from);
    // Erst hier nachladen: jsPDF wiegt mehrere hundert Kilobyte und wird nur
    // gebraucht, wenn wirklich jemand einen Nachweis erzeugt.
    const { generateHoursPdf } = await import('./hoursPdf');
    // M06b: die freien Angaben des Zeitraums, frisch wie die Buchungen.
    const zeitfelder = feldsatz.an
      ? { definitionen: feldsatz.definitionen, werte: werteJeBuchung(await listFeldwerte(user!.companyId, from, to, u.uid)) }
      : undefined;
    const doc = generateHoursPdf({
      zeitfelder,
      company: company ?? ({ id: '', name: 'Firma' } as NonNullable<typeof company>),
      user: u,
      entries: range,
      vorlauf,
      from,
      to,
    });
    doc.save(hoursPdfFilename(u, from, to));
    toast.success('Stundennachweis erstellt');
  }

  async function exportProjectCsv(u: AppUser, from: string, to: string) {
    const range = entriesInRange(
      await listOwnEntriesInRange(user!.companyId, u.uid, from, to),
      u.uid,
      from,
      to,
    );
    const withProject = range.filter((e) => e.status === 'Anwesend' && e.projectNumber);
    if (withProject.length === 0) throw new Error('Keine Projekteinträge im gewählten Zeitraum.');
    downloadCsv(buildUserProjectCsv(u, range, from, to), userProjectCsvFilename(u, from, to));
    toast.success('Projektauswertung heruntergeladen');
  }


  if (!user) return null;

  const personZeile = person ? alleRows.find((r) => r.user.uid === person.uid) ?? null : null;
  const monatsName = `${MONTHS[month]} ${year}`;
  const wt = ansicht === 'woche' ? wochenTitel(montag, heute) : null;
  const monatAbstand = (year - now.getFullYear()) * 12 + month - now.getMonth();
  const titel = wt ? wt.titel : monatsName;
  /*
    „Dieser Monat“ sagte, was „Dezember 2026“ schon sagt (D4-P10); übrig
    bleibt, was sonst nirgends steht: bis zu welchem Tag gerechnet ist.
  */
  const unterzeile = wt
    ? wt.klein
    : monatAbstand === 0
      ? `Stand ${tagKurz(heute)}`
      : monatAbstand === -1
        ? 'Letzter Monat'
        : monatAbstand === 1
          ? 'Nächster Monat'
          : '';

  /*
    DER STAND STEHT EINMAL (D4-T11): ab dem Tablet in der Kennzahl, am Handy in
    der Monatsleiste — dort zeigt der Seitenkopf nur, was gezählt wird. Fehlen
    die Kennzahlen (Ladefehler, Supportzugang), trägt ihn die Leiste überall.
  */
  const mitKennzahlen = !imSupport && !error && (!bereit || alleRows.length > 0);

  /* Was das Seitenfenster gerade zeigt — Titel und Name für die Vorlesehilfe. */
  const fensterOffen = !!aufgabe || !!personZeile;
  const fensterLabel =
    aufgabe?.art === 'bearbeiten'
      ? 'Eintrag korrigieren'
      : aufgabe?.art === 'erfassen'
        ? 'Zeit erfassen'
        : aufgabe?.art === 'meldung'
          ? 'Krankmeldung'
          : personZeile
            ? `${personZeile.user.name}, ${monatsName}`
            : '';
  const erfassenFuer = aufgabe?.art === 'erfassen' && aufgabe.uid ? relevant.find((u) => u.uid === aufgabe.uid) ?? null : null;
  const fensterTitel =
    aufgabe?.art === 'bearbeiten'
      ? `Eintrag von ${aufgabe.eintrag.userName ?? 'Mitarbeiter'} korrigieren`
      : aufgabe?.art === 'erfassen'
        ? erfassenFuer
          ? `Zeit für ${erfassenFuer.name} erfassen`
          : 'Zeit für einen Mitarbeiter erfassen'
        : aufgabe?.art === 'meldung'
          ? undefined
          : personZeile?.user.name;

  return (
    // Abstände der Designlinie „Fassung 3": 12 px am Telefon, 20 px am Schreibtisch.
    <TippBereich>
    <div className="space-y-3 lg:space-y-5">
      {/*
        DER SEITENKOPF DER LINIE „LOT“ (Regel 2): „Zeit erfassen“ ist die
        Hauptaktion — am Telefon im Daumenbereich. Die Monats-CSV wird einmal
        im Monat gezogen und steht deshalb im ⋯ der Seite, nicht als zweiter
        Knopf daneben. Im Supportzugang gibt es sie nicht (Zeitbuchungen sind
        dort verschlossen), ebenso wenig ohne eine Zeile.
      */}
      <PageHeader
        ort="Team"
        title="Mitarbeiterübersicht"
        subtitle="Buchungen prüfen und Zeitkonten vergleichen."
        hilfe={
          <>
            Eine Zeile je Person: Stand, gebucht, Soll bisher, Saldo des Monats und Gesamtsaldo seit dem Eintritt im direkten Vergleich.
            „Alle Tage vergleichen“ blendet den Monat als Streifen mit einem Feld je Tag ein.
            Oben stehen, wer Tage ohne Buchung hat. Ein Klick auf die Zeile oder ein Feld öffnet die
            Person im Seitenfenster mit allen Zahlen, dem Tagesnachweis und „Zeit erfassen“. Die Stunden je
            Tag stehen in der Ansicht „Woche“. Ein Klick auf den Monat oben wählt Monat und Jahr.
            <br />
            <br />
            Die Felder des Streifens: „abwesend“ heißt Urlaub, Krankenstand, Berufsschule, Zeitausgleich
            oder Sonderurlaub; „frei“ Wochenende und Feiertag; „kommt noch“ (blass getönt, umrandet) sind
            heute und die kommenden Tage ohne Buchung. Ein
            roter Strich unten heißt: an diesem Tag ist eine Arbeitszeitgrenze überschritten — die Fälle
            stehen mit Begründung in der Karte „Arbeitszeitgrenzen“ unter der Liste. Darüberfahren zeigt
            Stunden und Soll des Tages, ein Tipp öffnet ihn. In der Ansicht „Woche“ stehen die Stunden je
            Tag mit Von–Bis, Abwesenheiten als Wort; eine Zelle öffnet den Tag.
          </>
        }
        action={zeitAn ?
          <Button variant="primary" onClick={() => setAufgabe({ art: 'erfassen', uid: null, tag: null })}>
            Zeit erfassen
          </Button> : undefined
        }
        mehr={
          (rows.length > 0 || (abschlussAn && monatVergangen)) && !imSupport ? (
            <RowMenu about="Mitarbeiterübersicht" items={[
              ...(rows.length > 0 ? [{ label: 'Monats-CSV', onSelect: () => void exportMonthCsv() }] : []),
              ...(abschlussAn && monatVergangen && darfAbschliessen
                ? [monatAbgeschlossen
                  ? { label: 'Monat wieder öffnen', onSelect: () => { setOeffnenGrund(''); setAbschlussFrage('oeffnen'); } }
                  : { label: 'Monat abschließen', onSelect: () => setAbschlussFrage('abschliessen') }]
                : []),
            ]} />
          ) : undefined
        }
        /*
          DAS SCHRIFTFELD (Planlinie B1): was vorher als Satz über der Liste
          („3 Tage ohne Buchung bei 2 von 5 Personen“) und als Zeile darunter
          („Gebucht bisher … von … Soll“) stand, steht jetzt im Kopf — dieselben
          Zahlen, nichts neu gerechnet. Im Supportzugang gibt es sie nicht
          (Zeitbuchungen verschlossen), bei einem Ladefehler auch nicht: dort
          stünde sonst eine Null, die keine ist.
        */
        stand={
          mitKennzahlen ? (
            <div className="ue-kennzahlen">
            <MetricRow label="Stand der Auswertung">
              <Metric label={ansicht === 'woche' ? 'Woche' : 'Monat'} value={titel} hint={unterzeile || undefined} nurBreit />
              {abschlussAn && monatVergangen && (
                <Metric
                  label="Abschluss"
                  value={monatAbgeschlossen ? 'abgeschlossen' : 'offen'}
                  hint={abschlussDesMonats
                    ? `${abschlussText(abschlussDesMonats)}${abschlussDesMonats.grund ? ` — ${abschlussDesMonats.grund}` : ''}`
                    : 'noch nicht abgeschlossen'}
                  onOeffnen={darfAbschliessen && !monatAbgeschlossen ? () => setAbschlussFrage('abschliessen') : undefined}
                />
              )}
              <Metric
                label="Gebucht"
                value={fmtMin(angezeigteSumme.ist)}
                hint={`von ${fmtMin(angezeigteSumme.soll)} Soll`}
                bereit={bereit}
                zusatzMuster="von 000:00 Soll"
              />
              <Metric
                label="Tage ohne Buchung"
                value={String(offeneTage)}
                tone={offeneTage > 0 ? 'warning' : 'default'}
                hint={
                  luecken === 0
                    ? 'Alle Zeitkonten vollständig'
                    : `bei ${luecken} von ${aktiveZeilen} ${aktiveZeilen === 1 ? 'Person' : 'Personen'}${ansicht === 'woche' ? ' im Monat' : ''}`
                }
                bereit={bereit}
                zusatzMuster="bei 00 von 00 Personen"
              />
            </MetricRow>
            </div>
          ) : undefined
        }
      />

      {nebenFehler && <TeilFehler was={nebenFehler} />}
      {urlaubFehlerFuer === urlaubSchluessel && (
        <TeilFehler was="Der genommene Urlaub" onRetry={() => setUrlaubVersuch((n) => n + 1)} />
      )}

      {/* Wer gerade einen Arbeitstag laufen hat (F11) — nicht im Supportzugang, dort sind Zeiten verschlossen. */}
      {!imSupport && (
        <ImDienst companyId={user.companyId} personen={users} timerAn={timerAn} onPerson={(uid) => setPerson({ uid, tag: null })} />
      )}

      <div className="ue-bedienung">
        {/* Der Zeitraum bleibt mit beiden Ansichten und der Personensuche zusammen. */}
        <div className="ue-steuerung">
          <div className="ue-steuerung-links">
            <button
              type="button"
              className="ue-pfeil"
              onClick={() => blaettern(-1)}
              disabled={!zurueckMoeglich}
              aria-label={ansicht === 'woche' ? 'Vorige Woche' : 'Voriger Monat'}
              title={ansicht === 'woche' ? 'Vorige Woche' : 'Voriger Monat'}
            >
              {/* Dasselbe Zeichen wie überall beim Blättern (E74), nicht das Satzzeichen. */}
              <Icon name="zurueck" size={22} />
            </button>
            <button
              type="button"
              className="ue-titel"
              aria-expanded={wahlOffen}
              aria-controls="ue-zeitwahl"
              title="Monat und Jahr wählen"
              onClick={() => setWahlOffen((o) => !o)}
            >
              <span className="ue-titel-gross">{titel}</span>
              <span className={mitKennzahlen ? 'ue-titel-klein ue-titel-klein-handy' : 'ue-titel-klein'}>{unterzeile || 'Monat und Jahr wählen'}</span>
            </button>
            <button
              type="button"
              className="ue-pfeil"
              onClick={() => blaettern(1)}
              disabled={!vorMoeglich}
              aria-label={ansicht === 'woche' ? 'Nächste Woche' : 'Nächster Monat'}
              title={ansicht === 'woche' ? 'Nächste Woche' : 'Nächster Monat'}
            >
              <Icon name="weiter" size={22} />
            </button>
          </div>
          <div className="ue-steuerung-rechts">
            {!imSupport && (
              <Suchfeld id="accsuche" className="ue-suche" name="Person suchen" platzhalter="Person suchen" wert={suche} onChange={setSuche} />
            )}
            {!imSupport && (
              <Segmente
                name="Ansicht"
                werte={[
                  { wert: 'monat', text: 'Monat' },
                  { wert: 'woche', text: 'Woche' },
                ]}
                wert={ansicht}
                onChange={ansichtWaehlen}
              />
            )}
          </div>
        </div>
        {wahlOffen && (
          /* Die bisherige Auswahl — unverändert, nur einen Klick weiter (Auftrag 3.2, Zuordnung). */
          <div id="ue-zeitwahl" className="ue-zeitwahl">
            <SelectField id="acc-month" label="Monat" value={String(month)}
              onChange={(e) => waehleMonat(year, Number(e.target.value))}>
              {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </SelectField>
            <SelectField id="acc-year" label="Jahr" value={String(year)}
              onChange={(e) => waehleMonat(Number(e.target.value), month)}>
              {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </SelectField>
          </div>
        )}

        <div className="ue-filter">
        {!imSupport && bereit && !error && alleRows.length > 0 && (
          <div className="ue-pruefung">
            {/* Ein Schalter (U6, E3): die Ansicht folgt sofort, gespeichert wird nur in der Adresse. */}
            <Schalter id="ue-nur-luecken" label={`Nur Tage ohne Buchung${ansicht === 'woche' ? ' (im Monat)' : ''}`} an={nurLuecken} onChange={filterUmschalten} />
          </div>
        )}

        {!imSupport && ansicht === 'monat' && (
          <div className="ue-vergleich-wahl">
            <span className="sr-only">Stunden im gewählten Monat</span>
            {/* Ein Knopf, kein Text: als `link-still` stand er da wie eine Überschrift (09.11.2026). */}
            <Button
              variant="secondary"
              groesse="klein"
              aria-pressed={tageZeigen}
              onClick={() => {
                const neu = new URLSearchParams(adresse);
                if (tageZeigen) neu.delete('tage');
                else neu.set('tage', 'alle');
                setAdresse(neu);
              }}
            >
              {tageZeigen ? 'Personen vergleichen' : 'Alle Tage vergleichen'}
            </Button>
          </div>
        )}
        </div>
      </div>

      {imSupport && (
        <Hinweiszeile>
          <p>
            Im Supportzugang sind Zeitbuchungen, Urlaube und Krankenstände nicht einsehbar.
            Soll, Ist, Salden und fehlende Tage stehen deshalb nicht da.
          </p>
        </Hinweiszeile>
      )}

      {/*
        DER ABSCHLUSS STAND NUR IM ⋯ (D4-C4): wer den Oktober prüfte, sah
        „offen“ in der Kennzahl und keinen Weg weiter.
      */}
      {abschlussAn && abschlussGeladen && monatVergangen && !monatAbgeschlossen && darfAbschliessen && (
        <Hinweiszeile>
          <p>
            {monatsName} ist noch offen.{' '}
            <button type="button" className="link" onClick={() => setAbschlussFrage('abschliessen')}>Monat abschließen</button>
          </p>
        </Hinweiszeile>
      )}

      {danachGeaendert.length > 0 && (
        <Hinweiszeile
          stufe="warn"
          einzelheiten={<ul>{danachGeaendert.map((a) => <li key={`${a.userId}${a.feld}${a.am}`}>{aenderungText(a)}</li>)}</ul>}
        >
          <p>
            Seit dem Abschluss {danachGeaendert.length === 1 ? 'hat sich eine Angabe' : `haben sich ${danachGeaendert.length} Angaben`} geändert, die das
            Soll dieses Monats {danachGeaendert.length === 1 ? 'trifft' : 'treffen'}.{' '}
          </p>
        </Hinweiszeile>
      )}

      {/*
        OFFENE FREIE ANGABEN DES MONATS (M06b): wie viele das Büro ergänzt
        („fehlt“) und wie viele nachzupflegen sind — an der Buchung im Fenster
        der Person steht, welche.
      */}
      {!imSupport && (zfOffen.fehlt > 0 || zfOffen.nachpflege > 0) && (
        <Hinweiszeile>
          <p>
            Freie Angaben im {monatsName}:{' '}
            {[
              zfOffen.fehlt > 0 && `${zfOffen.fehlt} ${zfOffen.fehlt === 1 ? 'fehlt' : 'fehlen'}`,
              zfOffen.nachpflege > 0 && `${zfOffen.nachpflege} zur Nachpflege`,
            ].filter(Boolean).join(', ')}{' '}
            — im Fenster der Person stehen sie an der Buchung.
          </p>
        </Hinweiszeile>
      )}

      {error ? (
        <div className="ue-liste">
          <div className="p-4">
            <ErrorState message={error} />
          </div>
        </div>
      ) : !bereit ? (
        <div className="ue-liste">
          <div className="p-4">
            <SkeletonList rows={4} />
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className="ue-liste">
          {/*
            „ALLE TAGE GEBUCHT“ IST EIN ERLEDIGT, KEIN LEER: nur dieser Fall
            trägt die Zeichnung `fertig`. Keine Benutzer, kein Konto in der
            Auswertung oder keine Treffer der Suche bleiben Text.
          */}
          <EmptyState zeichnung={alleRows.length > 0 && !suche ? 'fertig' : undefined}>
            {/*
              WARUM DIESE UNTERSCHEIDUNG. „Keine aktiven Mitarbeiter mit
              Zeitkonto" stand hier auch dann, wenn der Betrieb sehr wohl
              Benutzer hat — nur eben keinen, der ein Zeitkonto FÜHRT.
              Geschäftsführung und Administration tun das nur, wenn
              es in ihrer Benutzerakte eingeschaltet ist (siehe
              `fuehrtZeitkonto`); ohne das erscheinen sie hier nicht, auch
              nicht mit eigenen Buchungen.

              Aus dem Betrieb gemeldet: die Geschäftsführung bucht eine Zeit
              und liest danach, es gebe keine Mitarbeiter. Die Aussage war
              richtig und trotzdem irreführend — sie klang nach einem Fehler,
              wo eine Erklärung hingehört.
            */}
            {alleRows.length === 0
              ? users.length === 0
                ? 'Noch keine Benutzer angelegt.'
                : 'Kein Konto erscheint in dieser Auswertung. Hier steht, wer ein Zeitkonto führt: Monteure, Verwaltung, Buchhaltung und Projektleiter, Geschäftsführung und Administrator nur, wenn es in ihrer Benutzerakte eingeschaltet ist.'
              : suche
                ? `Kein Mitarbeiter passt zu „${suche}“.`
                : 'Alle Zeitkonten sind vollständig.'}
          </EmptyState>
        </div>
      ) : (
        <UebersichtListe
          ansicht={ansicht}
          tageZeigen={tageZeigen}
          tage={ansicht === 'woche' ? wochenTage : monatsTage}
          heute={heute}
          zeilen={zeilen}
          imSupport={imSupport}
          summe={
            !imSupport
              ? {
                  text: aktiveZeilen < alleRows.length ? 'Alle aktiven Personen' : 'Alle Personen',
                  gebucht: fmtMin(angezeigteSumme.ist),
                  soll: fmtMin(angezeigteSumme.soll),
                }
              : undefined
          }
          ausgewaehlt={person?.uid ?? null}
          onOeffnen={(uid, tag) => {
            setAufgabe(null);
            setPerson({ uid, tag });
          }}
        />
      )}

      {/*
        DAS SEITENFENSTER: die Person im Monat (Auftrag 3.5) — oder, im selben
        Fenster, Zeit erfassen, einen Eintrag korrigieren, eine Krankmeldung.
        ZEITEN FÜR ANDERE ERFASSEN UND KORRIGIEREN — z. B. wenn ein Monteur
        krank ist oder sich vertippt hat. Die Rules erlauben das für
        Buchhaltung/GF/Administrator.
      */}
      <BottomSheet open={fensterOffen} onClose={fensterZu} label={fensterLabel} auchBreit breit titel={fensterTitel}>
        <div ref={fensterInhalt}>
          {aufgabe?.art === 'erfassen' || aufgabe?.art === 'bearbeiten' ? (
            /* Beim Erfassen ohne existingDates: der Zielmitarbeiter steht erst nach der
               Auswahl fest — die Doppelbuchung fängt createTimeEntry ab. */
            <TimeForm
              key={aufgabe.art === 'bearbeiten' ? aufgabe.eintrag.id : `neu-${aufgabe.uid ?? ''}-${aufgabe.tag ?? ''}`}
              entry={aufgabe.art === 'bearbeiten' ? aufgabe.eintrag : undefined}
              staff={aufgabe.art === 'bearbeiten' ? undefined : relevant}
              /* „Zeit erfassen“ an einem Tag der Person: Person und Tag vorbelegt (R4-0, Frage 3). */
              vorbelegung={
                aufgabe.art === 'erfassen' && aufgabe.uid
                  ? { userId: aufgabe.uid, ...(aufgabe.tag ? { date: aufgabe.tag } : {}) }
                  : undefined
              }
              ownerRole={
                aufgabe.art === 'bearbeiten' ? users.find((u) => u.uid === aufgabe.eintrag.userId)?.role : undefined
              }
              // Für die Rückfrage zum Jugendschutz (Runde 3, M2); beim Erfassen kommt die Person aus `staff`.
              besitzerProfil={
                aufgabe.art === 'bearbeiten' ? users.find((u) => u.uid === aufgabe.eintrag.userId) ?? null : null
              }
              onSaved={aufgabeFertig}
              onCancel={aufgabeFertig}
            />
          ) : aufgabe?.art === 'meldung' ? (
            /* Die Krankmeldung eines Tages; ihre Karte bringt Titel und „Schließen“ selbst mit. */
            <KrankmeldungKarte
              key={aufgabe.id}
              companyId={user.companyId}
              id={aufgabe.id}
              meinName={user.name}
              mitNamen
              buero
              onGeaendert={aufgabeFertig}
              onSchliessen={aufgabeFertig}
            />
          ) : personZeile && imSupport ? (
            <p className="text-meta text-ink-muted">
              Zeitbuchungen, Urlaube und Krankenstände sind im Supportzugang nicht einsehbar.
            </p>
          ) : personZeile ? (
            <PersonFenster
              user={personZeile.user}
              stats={personZeile.stats}
              completeness={personZeile.completeness}
              monthEntries={personZeile.monthEntries}
              monatsWerte={monatsWerte.get(personZeile.user.uid) ?? []}
              jahr={year}
              monat={month}
              monatsName={monatsName}
              halbeTage={halbeTage}
              nacht={nachtzeitVon(company)}
              markiert={person?.tag && person.tag.startsWith(monthPrefix) ? person.tag : null}
              fehlendeOffen={offeneFehltage[`${personZeile.user.uid}:${monthPrefix}`] ?? false}
              onFehlendeOffen={(offen) => setOffeneFehltage((bisher) => ({
                ...bisher, [`${personZeile.user.uid}:${monthPrefix}`]: offen,
              }))}
              grenzDaten={grenzDaten}
              companyId={user.companyId}
              // Ein deaktiviertes Konto steht nicht in der Auswahl der Erfassung; ohne Person ginge die Zeit an die falsche.
              onErfassen={zeitAn && !personZeile.deaktiviert ? (tag) => setAufgabe({ art: 'erfassen', uid: personZeile.user.uid, tag }) : undefined}
              onBearbeiten={(e) => setAufgabe({ art: 'bearbeiten', eintrag: e })}
              onLoeschen={(e) => setToDelete(e)}
              onMeldung={(id) => setAufgabe({ art: 'meldung', id })}
              onKorrigieren={(e) => setAufgabe({ art: 'bearbeiten', eintrag: e })}
              onCsv={() => exportUserCsv(personZeile.user)}
              onBericht={() => setExportFor(personZeile.user)}
              gesamtsaldoH={gesamt === 'laedt' ? null : gesamt instanceof Map ? gesamt.get(personZeile.user.uid) : undefined}
              zeitkontoBuchen={imSupport || (user.role === 'Buchhaltung' && personZeile.user.uid === user.uid) ? undefined : {
                // Der Monatsletzte, solange er vorbei und der Monat offen ist.
                vorgabeTag: monatAbgeschlossen || monatsLetzter > todayStr() ? todayStr() : monatsLetzter,
                ueberstundenMin: mitTagesgrenze ? ueberstundenDesMonats(personZeile) : undefined,
                onGeaendert: () => setSaldoStand((n) => n + 1),
              }}
              deaktiviert={personZeile.deaktiviert}
              urlaubUnbekannt={!urlaubBekannt}
              zeitfelder={feldsatz.an ? { definitionen: feldsatz.definitionen, werte: feldwerte.werte, offen: offenFuer } : undefined}
            />
          ) : null}
        </div>
      </BottomSheet>

      {/*
        DIE GESETZLICHEN GRENZEN DES MONATS (05.10.2026). Im Supportzugang
        nicht: Zeitbuchungen sind dort verschlossen, und eine Prüfung ohne
        Daten meldete „keine Grenze überschritten“ — eine falsche Entwarnung.
      */}
      {!imSupport && (
        <ArbeitszeitGrenzenKarte
          id="arbeitszeitgrenzen"
          companyId={user.companyId}
          personen={personen}
          jahr={year}
          monat={month}
          daten={grenzDaten}
          durchrechnungWochen={company?.durchrechnungWochen}
          // Verstoß gegen das KJBG: die Buchung gleich im Seitenfenster öffnen (Runde 3, M3).
          onKorrigieren={(e) => setAufgabe({ art: 'bearbeiten', eintrag: e })}
        />
      )}

      {/* Deckungsbeitrags-Sicht: Ist gegen kalkuliertes Budget je Baustelle. */}
      <ProjectSummary
        bereit={bereit}
        entries={entries.filter((e) => e.date.startsWith(monthPrefix))}
        gesamtFach={gesamtFach}
        projects={projects}
        label={monatsName}
        nacht={nachtzeitVon(company)}
      />

      <ConfirmDialog
        open={!!toDelete}
        title="Eintrag löschen?"
        message={
          toDelete
            ? `Der Eintrag von ${toDelete.userName ?? 'Mitarbeiter'} vom ${datumAT(toDelete.date)} wird endgültig entfernt.`
            : ''
        }
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (toDelete) {
            if (aufgabe?.art === 'bearbeiten' && aufgabe.eintrag.id === toDelete.id) setAufgabe(null);
            await deleteTimeEntry(toDelete.id);
            toast.success('Eintrag gelöscht');
          }
          setToDelete(null);
        }}
      />

      <MonatAbschliessen
        open={abschlussFrage === 'abschliessen'}
        monat={monthPrefix}
        monatsName={monatsName}
        tageOhneBuchung={bereit && !error ? { tage: offeneTage, personen: luecken } : null}
        grenzenOhneGrund={grenzDaten.zaehlung.offen}
        urlaubAn={urlaubAn}
        ueberstunden={abschlussFrage === 'abschliessen' && mitTagesgrenze
          ? alleRows.filter((r) => !r.ohneSoll && r.user.appStartDate && !(user.role === 'Buchhaltung' && r.user.uid === user.uid))
            .map((r) => ({
              uid: r.user.uid, name: r.user.name, minuten: ueberstundenDesMonats(r),
              // Wer im selben Monat aus- und wieder eintrat: das Konto, das abgerechnet wird, reicht bis vor den neuen Beginn (Z-5).
              tag: r.user.wiedereintritt && r.user.wiedereintritt.ab <= monatsLetzter ? tagDavor(r.user.wiedereintritt.ab) : monatsLetzter,
            })).filter((x) => x.minuten > 0)
          : null}
        companyId={user.companyId}
        onGebucht={() => setSaldoStand((n) => n + 1)}
        onTage={() => { setAbschlussFrage(null); if (!nurLuecken) filterUmschalten(); }}
        onGrenzen={() => {
          setAbschlussFrage(null);
          // Erst nach dem Schließen: solange der Dialog offen ist, steht die Seite dahinter still.
          window.setTimeout(() => document.getElementById('arbeitszeitgrenzen')?.scrollIntoView({ block: 'start' }), 0);
        }}
        onPerson={(uid) => { setAbschlussFrage(null); setPerson({ uid, tag: null }); }}
        onCancel={() => setAbschlussFrage(null)}
        onFertig={() => {
          setAbschlussFrage(null);
          setAbschlussVersuch((v) => v + 1);
          const abschluss = abschlussText({ aktion: 'abgeschlossen', am: new Date().toISOString(), vonName: user.name });
          toast.success(`${monatsName} abgeschlossen`, rows.length > 0 ? { label: 'Monats-CSV herunterladen', onClick: () => void exportMonthCsv(abschluss) } : undefined);
        }}
      />

      <ConfirmDialog
        open={abschlussFrage === 'oeffnen'}
        title={`${monatsName} wieder öffnen?`}
        confirmLabel="Wieder öffnen"
        confirmTone="primary"
        message="Danach lässt sich in diesem Monat wieder buchen und ändern. Der Grund steht mit Name und Zeit im Verlauf des Abschlusses."
        gesperrt={oeffnenGrund.trim().length < 3}
        onCancel={() => setAbschlussFrage(null)}
        onConfirm={async () => {
          try {
            await monatOeffnen(monthPrefix, oeffnenGrund.trim());
          } catch (e) {
            throw new Error(grundAus(e, 'Der Monat konnte nicht geöffnet werden.'));
          }
          setAbschlussFrage(null);
          setAbschlussVersuch((v) => v + 1);
          toast.success(`${monatsName} wieder geöffnet`);
        }}
      >
        <InputField
          id="monat-oeffnen-grund" label="Grund" pflicht
          placeholder="etwa: Nachtrag Krankenstand nach Lohnexport"
          value={oeffnenGrund} onChange={(e) => setOeffnenGrund(e.target.value)}
        />
      </ConfirmDialog>

      {exportFor && (
        <ExportDialog
          user={exportFor}
          year={year}
          month={month}
          onClose={() => setExportFor(null)}
          onExportPdf={(from, to) => exportPdf(exportFor, from, to)}
          onExportProjectCsv={(from, to) => exportProjectCsv(exportFor, from, to)}
        />
      )}
    </div>
    </TippBereich>
  );
}
