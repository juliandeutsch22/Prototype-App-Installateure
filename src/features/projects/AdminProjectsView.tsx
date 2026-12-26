import { useNavigate, useSearchParams } from 'react-router-dom';
import { useNeuAusAdresse } from '@/lib/useNeuAusAdresse';
import { isGF } from '@/lib/permissions';
import OhneUmbruch from '@/components/OhneUmbruch';
import Abschnitt from '@/components/Abschnitt';
import { Listenleiste, MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import Adressfilter from '@/components/Adressfilter';
import { BAUSTELLEN_FILTER, bekannt as bekannterWert, type BaustellenFilter } from '@/features/dashboard/start/ziele';
import {
  BUDGET_AB_PROZENT,
  budgetStand,
  endeVorbei,
  type BudgetZeile,
} from './baustellenLage';
import Metric, { MetricRow } from '@/components/Metric';
import { ZIEL } from '@/features/dashboard/start/ziele';
import { stundenDerBaustellen } from '@/lib/db/timeEntries';
import { baustellenOhneEinsatz } from '@/lib/db/assignments';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import {
  baustellenListe,
  baustellenBudgetLage,
  baustellenBeobachten,
  type BaustellenListe,
  searchProjects,
} from '@/lib/db/projects';
import BaustelleAbschliessen from './BaustelleAbschliessen';
import { neuFuerLaden, neuFuerLesen, ohneNeuFuer, zurueckZurAkte, type NeuFuer, type NeuFuerDaten } from '@/features/customers/neuFuer';
import BaustelleLoeschen from './BaustelleLoeschen';
import BaustelleNeu from './BaustelleNeu';
import { listUsers } from '@/lib/db/users';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { useModul } from '@/lib/useModule';
import type { WithId } from '@/lib/db/core';
import type { Project, AppUser } from '@/types';
import Card from '@/components/Card';
import Button from '@/components/Button';
import { Zustand } from '@/components/Badge';
import { Messlatte } from '@/components/Lotwege';
import { datumKurz } from '@/lib/datum';
import { AdresseLink, TelefonLink } from '@/components/Kontakt';
import { mapsUrl, telUrl } from '@/lib/kontakt';
import { useAmHandy } from '@/lib/breiten';
import PageHeader from '@/components/PageHeader';
import RowMenu from '@/components/RowMenu';
import { List, ListRow } from '@/components/ListRow';
import { grundAus } from '@/lib/fehlerGrund';
import { ErrorState, EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import { fmtStd, fmtStunden, todayStr } from '@/lib/time';
import { baustellenTitel } from '@/lib/baustellenTitel';
import { akteVorbereiten } from '@/lib/akteVorbereiten';
import Schalter from '@/components/Schalter';

/** Höchstens so viele Zeilen je Gruppe, dann „und N weitere“ (Linie „Lot“, Regel 4). */
const JE_GRUPPE = 20;

/**
 * Die Auswahl über der Liste. Die Werte sind die bisherigen, damit eine
 * Ansicht als Lesezeichen (`?stand=archiv`) dieselbe bleibt.
 */
const STAENDE = ['offen', 'archiv', 'alle'] as const;
type Stand = (typeof STAENDE)[number];

/**
 * In dieser Reihenfolge stehen die Gruppen: woran gerade gearbeitet wird
 * zuerst. Ein Status, den es hier nicht gibt, steht danach unter seinem
 * eigenen Namen — gezeigt wird jede Baustelle, auch eine unerwartete.
 */
const STATUS_REIHE = ['Aktiv', 'Pausiert', 'Abgeschlossen'];

/** So viele Namen des Teams stehen in der Zeile; die übrigen als „+2“. */
const TEAM_IN_DER_ZEILE = 2;

/**
 * Das Team in der Zeile, gekürzt (Auftrag 04.11.2026). Bei sechs Leuten war
 * das Team die längste Angabe der Zeile und brach sie um; wer genau dabei
 * ist, steht in der Akte. Der Vorleser bekommt alle Namen.
 */
function TeamKurz({ namen }: { namen: string[] }) {
  const gezeigt = namen.slice(0, TEAM_IN_DER_ZEILE);
  const rest = namen.slice(TEAM_IN_DER_ZEILE);
  return (
    <span>
      Team: {gezeigt.join(', ')}
      {rest.length > 0 && (
        <>
          <span aria-hidden="true">{` +${rest.length}`}</span>
          <span className="sr-only">{`, ${rest.join(', ')}`}</span>
        </>
      )}
    </span>
  );
}

export default function AdminProjectsView() {
  const amHandy = useAmHandy();
  const { user } = useAuth();
  const navigate = useNavigate();
  /*
    DIE LISTE AUS DER DATENBANK (Durchsicht 15.11.2026, Budget B3): je
    Statusgruppe die Zahl und so viele Zeilen, wie gezeigt werden — über ALLE
    Baustellen, gefiltert, gesucht und gezählt nach denselben Regeln wie bis
    dahin hier. Vorher kamen die jüngsten 300 und alle laufenden (gewachsener
    Bestand: 720 Zeilen). `null`: noch unterwegs.
  */
  const [liste, setListe] = useState<BaustellenListe | null>(null);
  /** Eine Runde weiter, wenn sich an den Baustellen etwas geändert hat: die Liste fragt neu. */
  const [listenRunde, setListenRunde] = useState(0);
  // Ziehen zum Aktualisieren (F15): die Liste lädt selbst — sie fragt dann neu.
  useBeiAktualisieren(() => setListenRunde((n) => n + 1));
  /*
    DIE BELEGSCHAFT, gemerkt für den zweiten Besuch (Stufe 3). Die Baustellen
    kommen dann als Live-Liste sofort; ohne Namen stand kurz „Keine
    Projektleitung zugeteilt“ in der Zeile (Messung 11.10.2026). Die Liste
    steht deshalb erst mit der Belegschaft (oder ihrem Fehler) da.
  */
  const { anfang: belegschaftGemerkt, merken: belegschaftMerken } = useGemerkt<{ users: AppUser[] }>(
    user ? schluessel('belegschaft', user) : null,
  );
  const [users, setUsers] = useState<AppUser[]>(() => belegschaftGemerkt?.users ?? []);
  const [belegschaftDa, setBelegschaftDa] = useState(() => belegschaftGemerkt?.users !== undefined);
  /*
    DER LADEFEHLER DER LISTE GEHÖRT AN DIE LISTE (wie bei den Kunden). Er
    teilte sich `error` mit dem Formular und stand nur dort, im zugeklappten
    Seitenfenster; die leere Liste darunter zeigte dann gar nichts.
  */
  const [listenFehler, setListenFehler] = useState<string | null>(null);
  /** Ein Nebenladevorgang ist ausgefallen — die Baustellenliste steht trotzdem. */
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  /*
    LISTE ZUERST — gemessen, nicht geschätzt. Am Telefon begann „Alle
    Baustellen" bei 1590 px, also knapp DREI Bildschirme unter der Kante, und
    darüber stand eine leere Maske. Diese Ansicht wird zum Nachschlagen
    geöffnet; angelegt wird der seltenere Fall.

    Knopf in der Kopfzeile, das Formular im Seitenfenster (Linie „Lot“,
    Regel 8): die Liste bleibt daneben stehen, statt nach unten zu rutschen.
  */
  const [formOffen, setFormOffen] = useState(false);
  // „Neue Baustelle“ aus „Suchen oder springen“ (F15): `?neu` öffnet das Formular, wie der Knopf.
  useNeuAusAdresse(() => neuOeffnen(), !!user && isGF(user.role));
  const [toDelete, setToDelete] = useState<WithId<Project> | null>(null);
  /** Geführt abschließen (A11) — aus dem Zeilenmenü und aus dem Löschdialog. */
  const [zuSchliessen, setZuSchliessen] = useState<WithId<Project> | null>(null);
  /**
   * Ein Tiefenlink auf eine Baustelle setzt Suche UND Filter.
   *
   * Der Filter gehört dazu: die Liste zeigt sonst nur offene Baustellen, und
   * ein Link aus der Kundenakte auf einen abgeschlossenen Auftrag liefe ins
   * Leere — mit der Suche im Feld und der Meldung, dass nichts passt. Genau
   * die Art von Sackgasse, die wie ein Fehler aussieht.
   */
  const [suchparameter, setSuchparameter] = useSearchParams();
  /*
    AUS DER KUNDEN- ODER LIEGENSCHAFTSAKTE (V3): „Neue Baustelle“ mit Kunde,
    Ort und Liegenschaft vorbelegt — ohne zweite Kundensuche.
  */
  const neuFuer = neuFuerLesen(suchparameter);
  const neuFuerSchluessel = neuFuer ? JSON.stringify(neuFuer) : null;
  /** Was die Akte mitgab; bleibt nach dem Schließen, solange das Fenster hinausfährt. */
  const [fuer, setFuer] = useState<(NeuFuerDaten & { top?: string; von: NeuFuer }) | null>(null);
  useEffect(() => {
    if (!neuFuer || !user) return;
    let weg = false;
    void neuFuerLaden(user.companyId, neuFuer).then((v) => {
      if (weg) return;
      setFuer({ ...v, top: neuFuer.top, von: neuFuer });
      setFormOffen(true);
      setSuchparameter(ohneNeuFuer(suchparameter), { replace: true });
    });
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neuFuerSchluessel, user]);
  const neuOeffnen = () => { setFuer(null); setFormOffen(true); };
  // Der Schein-Verweis verschwindet mit seinem Modul.
  const scheineAn = useModul('scheine');
  const gesuchteBaustelle = suchparameter.get('baustelle') ?? '';
  /*
    DIE AUSWAHL STEHT IN DER ADRESSE (Protokoll 7.5): als Lesezeichen
    gespeichert und beim Zurückkehren aus der Akte wieder da. Ohne Angabe
    gilt wie bisher „Aktiv & pausiert“, mit einem Tiefenlink „Alle“.
  */
  const standInAdresse = suchparameter.get('stand');
  const filter: Stand = (STAENDE as readonly string[]).includes(standInAdresse ?? '')
    ? (standInAdresse as Stand)
    : gesuchteBaustelle
      ? 'alle'
      : 'offen';
  const setFilter = (wert: Stand) => {
    const neu = new URLSearchParams(suchparameter);
    neu.set('stand', wert);
    setSuchparameter(neu, { replace: true });
  };
  /*
    DIE SUCHE STEHT IN DER ADRESSE (`?suche=`, wie bei Kunden, Angeboten und
    Wartungen): wer aus einer Akte zurückkommt, findet sie wieder — der
    Rückweg im Seitenkopf nimmt die Abfrage mit (`lib/listenAdresse.ts`).
    Ein Tiefenlink (`?baustelle=`) gilt als erste Suche; wer weitertippt,
    behält die Ansicht, die der Tiefenlink gesetzt hat.
  */
  const [suche, setSucheFeld] = useState(() => gesuchteBaustelle || (suchparameter.get('suche') ?? ''));
  const setSuche = (q: string) => {
    setSucheFeld(q);
    setSuchparameter((alt) => {
      const neu = new URLSearchParams(alt);
      if (neu.has('baustelle')) {
        if (!neu.has('stand')) neu.set('stand', filter);
        neu.delete('baustelle');
      }
      if (q.trim()) neu.set('suche', q);
      else neu.delete('suche');
      return neu;
    }, { replace: true });
  };
  /** Wie viele Zeilen je Statusgruppe gezeigt sind; ohne Eintrag `JE_GRUPPE`. */
  const [gezeigt, setGezeigt] = useState<Record<string, number>>({});
  /*
    NUR MEINE BAUSTELLEN (Testbericht 30.09.2026, M38): für die
    Projektleitung die, in deren Leitung oder Team sie steht. Ab Werk aus —
    sie soll nicht plötzlich Baustellen vermissen, die sie bisher sah.
  */
  const istProjektleitung = user?.role === 'Projektleiter';

  /*
    FILTER AUS DER ADRESSE (Startseite, Nachtest 01.10.2026): „aktiv“,
    „über oder nahe Budget“ (ab 90 %), „ohne Einsatz in den nächsten 14
    Tagen“, „ohne Projektleiter“, „Ende überschritten“. Budget und Einsätze
    werden nur geholt, wenn danach gefiltert wird.
  */
  const adressFilter = bekannterWert(BAUSTELLEN_FILTER, suchparameter.get('filter'));
  const [lage, setLage] = useState<{ art: BaustellenFilter; nummern: Set<string> } | null>(null);
  const [nurMeine, setNurMeine] = useState(false);
  useEffect(() => {
    if (!user) return;
    // Ohne Hinweis blieben Team- und Kundenauswahl einfach leer, und die
    // Baustelle liesse sich anlegen — ohne Kunden, ohne Mannschaft.
    listUsers(user.companyId)
      .then((u) => {
        setUsers(u);
        belegschaftMerken({ users: u });
      })
      .catch(() => setNebenFehler('Die Belegschaft'))
      .finally(() => setBelegschaftDa(true));
    try {
      return baustellenBeobachten(user.companyId, () => setListenRunde((n) => n + 1));
    } catch {
      // Ohne Meldeweg steht die Liste trotzdem; sie fragt nach eigenen Änderungen neu.
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- belegschaftMerken hängt nur am Benutzer
  }, [user]);

  const projektNummern = useMemo(() => liste?.neuesteNummern ?? [], [liste]);

  /**
   * Was der Suchbegriff meint. Eine Baustellennummer geht auf den Server und
   * findet damit auch, was ausserhalb der geladenen Liste liegt; alles andere
   * bleibt eine Suche im Geladenen. Warum diese Trennung und keine
   * Volltextsuche: siehe `baustellenSuche.ts`.
   */
  const [serverTreffer, setServerTreffer] = useState<WithId<Project>[]>([]);

  /*
    JEDE EINGABE GEHT AN DEN SERVER und sucht über Nummer, Kunde und Adresse,
    auch mitten im Wort.

    Bis zum Abbau von Firestore ging nur eine BAUSTELLENNUMMER an den Server,
    weil dort nur Anfänge einer sortierten Spalte vergleichbar waren:
    „2026-0042" war findbar, „Seestraße" nicht. Mit dieser Einschränkung sind
    auch die beiden Hinweissätze gefallen, die sie dem Benutzer erklärten —
    sie behaupteten zuletzt etwas, das nicht mehr stimmte.

    DIE VERZÖGERUNG IST KEIN FEINSCHLIFF. Zwischen zwei Anschlägen liegen
    Millisekunden, eine Abfrage dauert länger; ohne sie stünden zwanzig
    gleichzeitig in der Leitung und die Antworten kämen in beliebiger
    Reihenfolge zurück.
  */
  useEffect(() => {
    if (!user) {
      setServerTreffer([]);
      return;
    }
    const begriff = suche.trim();
    if (begriff === '') {
      setServerTreffer([]);
      return;
    }

    let verworfen = false;
    const verzoegert = setTimeout(() => {
      void searchProjects(user.companyId, begriff)
        .then((gefunden) => {
          if (!verworfen) setServerTreffer(gefunden);
        })
        /*
          Ein Fehlschlag laesst die oertliche Suche stehen, statt die Liste zu
          leeren: was geladen ist, ist deshalb nicht falsch. Unten steht dann
          nur nicht mehr, dass vom Server etwas dazukam.
        */
        .catch(() => {
          if (!verworfen) setServerTreffer([]);
        });
    }, 300);

    return () => {
      verworfen = true;
      clearTimeout(verzoegert);
    };
  }, [user, suche]);

  /*
    DER BUDGETSTAND ÜBER ALLE AKTIVEN (Schriftfeld, Filter „Budget“) aus der
    Datenbank (`baustellen_budget_lage`, dieselbe Rechnung wie `budgetStand`
    — geprüft gegen sie): wie viele über 100 % und ab 90 %, und die Nummern
    ab 90 %. Scheitert er (etwa ohne Rechte der Leitung), fehlen die
    Budgetfelder statt einer geratenen Null.
  */
  const [budgetLageDB, setBudgetLageDB] = useState<{ ueber: number; nah: number; nummern: string[] } | null | 'fehler'>(null);
  // Neu gefragt, wenn der Kanal eine Änderung meldet — nicht erst nach der Liste: der Filter „Budget“ wartet auf die Nummern.
  useEffect(() => {
    if (!user) return;
    let weg = false;
    baustellenBudgetLage(BUDGET_AB_PROZENT)
      .then((b) => { if (!weg) setBudgetLageDB(b); })
      .catch(() => { if (!weg) setBudgetLageDB('fehler'); });
    return () => { weg = true; };
  }, [user, listenRunde]);
  useEffect(() => {
    if (!user || adressFilter !== 'ohne-einsatz') {
      setLage(null);
      return;
    }
    let weg = false;
    void (async () => {
      try {
        // Dieselbe Antwort wie der Zähler der Startseite (P8): über alle aktiven Baustellen, in der Datenbank.
        const nummern = (await baustellenOhneEinsatz(todayStr())).map((x) => x.projectNumber);
        if (!weg) setLage({ art: adressFilter, nummern: new Set(nummern) });
      } catch {
        if (!weg) setLage({ art: adressFilter, nummern: new Set() });
      }
    })();
    return () => {
      weg = true;
    };
  }, [user, adressFilter, listenRunde]);
  // Die Nummern für die Filter „Budget“ und „ohne Einsatz“ nennen ihre eigenen Funktionen; bis sie da sind, wartet die Liste.
  const filterNummern = adressFilter === 'budget'
    ? (budgetLageDB === null ? null : budgetLageDB === 'fehler' ? [] : budgetLageDB.nummern)
    : adressFilter === 'ohne-einsatz'
      ? (lage?.art === 'ohne-einsatz' ? [...lage.nummern] : null)
      : undefined;
  const lageFehlt = filterNummern === null;
  const nummernSchluessel = filterNummern ? [...filterNummern].sort().join('|') : '';

  /*
    DIE GEZEIGTE SEITE. Getippt wird kurz abgewartet; eine Antwort zu einem
    älteren Stand wird verworfen. Neu gefragt bei jeder Runde (Kanal, eigene
    Änderung).
  */
  const begriff = suche.trim();
  const gezeigtSchluessel = JSON.stringify(gezeigt);
  useEffect(() => {
    if (!user || lageFehlt) return;
    let weg = false;
    const t = setTimeout(() => {
      const zahl = JSON.parse(gezeigtSchluessel) as Record<string, number>;
      baustellenListe({
        heute: todayStr(),
        status: filter as 'offen' | 'archiv' | 'alle',
        filter: adressFilter ?? null,
        nummern: nummernSchluessel ? nummernSchluessel.split('|') : adressFilter === 'budget' || adressFilter === 'ohne-einsatz' ? [] : null,
        meine: nurMeine,
        begriff,
        anzahl: Object.fromEntries([...STATUS_REIHE, 'Ohne Status', 'Aktiv:braucht', 'Aktiv:plan'].map((g) => [g, zahl[g] ?? JE_GRUPPE])),
        // Beim Suchen bleibt es eine Gruppe: Treffer außerhalb der Liste kommen ohne Budgetstand dazu.
        teilenAb: begriff ? undefined : BUDGET_AB_PROZENT,
      })
        .then((l) => {
          if (weg) return;
          setListe(l);
          setListenFehler(null);
        })
        .catch((e: unknown) => { if (!weg) setListenFehler(grundAus(e, 'Die Baustellen konnten nicht geladen werden.')); });
    }, begriff ? 200 : 0);
    return () => {
      weg = true;
      clearTimeout(t);
    };
  }, [user, filter, adressFilter, nummernSchluessel, lageFehlt, nurMeine, begriff, gezeigtSchluessel, listenRunde]);
  const loading = liste === null && !listenFehler;

  /*
    DER BUDGETSTAND DER GEZEIGTEN ZEILEN (Maßlinie, Zustand „über Budget“):
    dieselbe Rechnung wie die Startseite (`budgetStand` aus den Summen von
    `stundenDerBaustellen`), nur für die Baustellen, die dastehen.
  */
  const gezeigteMitBudget = useMemo(
    () => (liste?.gruppen ?? []).flatMap((g) => g.zeilen).filter((p) => p.status === 'Aktiv' && (p.estimatedHours ?? 0) > 0),
    [liste],
  );
  const gezeigteNummern = gezeigteMitBudget.map((p) => p.projectNumber).sort().join('|');
  const [budgetJe, setBudgetJe] = useState<Map<string, BudgetZeile> | null | 'fehler'>(null);
  useEffect(() => {
    if (!user) return;
    let weg = false;
    void (async () => {
      try {
        const stunden = gezeigteMitBudget.length ? await stundenDerBaustellen(gezeigteMitBudget.map((p) => p.projectNumber)) : [];
        if (!weg) setBudgetJe(new Map(budgetStand(gezeigteMitBudget, stunden).map((b) => [b.projectNumber, b])));
      } catch {
        if (!weg) setBudgetJe('fehler');
      }
    })();
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- an den gezeigten Nummern, nicht an jeder Antwort
  }, [user, gezeigteNummern, listenRunde]);

  const ueberBudget = budgetLageDB && budgetLageDB !== 'fehler' ? budgetLageDB.ueber : 0;
  const nahBudget = budgetLageDB && budgetLageDB !== 'fehler' ? budgetLageDB.nah : 0;
  const aktivZahl = liste?.aktiv ?? 0;
  const endeZahl = liste?.ende ?? 0;
  const gesamtZahl = liste?.gesamt ?? 0;

  /*
    NACH STATUS GRUPPIERT (Linie „Lot“, Regel 4): „Aktiv“ vor „Pausiert“ vor
    „Abgeschlossen“, innerhalb der Gruppe die neueste zuerst — so kommt es
    aus der Datenbank. DER SERVERTREFFER GEHT AM STATUSFILTER VORBEI: wer eine
    Nummer eintippt, meint genau diese Baustelle; abgeschlossen ist die
    gesuchte alte Baustelle fast immer. Er steht in seiner Gruppe dazu.
  */
  const { gruppen, nurVomServer } = useMemo(() => {
    const basisGruppen = (liste?.gruppen ?? []).map((g) => ({ ...g, zeilen: [...g.zeilen] }));
    if (!begriff) return { gruppen: basisGruppen, nurVomServer: 0 };
    const bekannt = new Set(basisGruppen.flatMap((g) => g.zeilen.map((p) => p.id)));
    const dazu = serverTreffer.filter((p) => !bekannt.has(p.id));
    for (const p of dazu) {
      const st = p.status || 'Ohne Status';
      let g = basisGruppen.find((x) => x.status === st);
      if (!g) {
        g = { status: st, teil: undefined, anzahl: 0, zeilen: [] };
        basisGruppen.push(g);
      }
      g.zeilen.push(p);
      g.anzahl += 1;
    }
    const rang = (st: string) => {
      const i = STATUS_REIHE.indexOf(st);
      return i === -1 ? STATUS_REIHE.length : i;
    };
    basisGruppen.sort((x, y) => rang(x.status) - rang(y.status) || x.status.localeCompare(y.status, 'de'));
    return { gruppen: basisGruppen, nurVomServer: dazu.length };
  }, [liste, begriff, serverTreffer]);
  const sichtbar = gruppen.reduce((n, g) => n + g.zeilen.length, 0);

  if (!user) return null;

  /** Die Namen zu Kennungen — für Team und Projektleitung in der Zeile. */
  const namen = (uids: string[]) =>
    uids.map((uid) => users.find((u) => u.uid === uid)?.name).filter((n): n is string => !!n);

  /*
    WAS AN EINER BAUSTELLE ACHTUNG BRAUCHT, IN WORTEN — an einer Stelle, damit
    die Gruppe „Braucht dich“ und die Zustände der Zeile dasselbe meinen.
    Ohne Leitung ist ein Zustand, keine Fußnote. Das Budget (14.11.2026) mit
    denselben Schwellen wie die Kennzahlen „Über Budget“ und „Ab 90 %“, das
    Ende wie „Ende überschritten“ — das stand bis V11 nur als Zahl darüber.
  */
  const heute = todayStr();
  const achtungAn = (p: Project): string[] => {
    const b = budgetJe instanceof Map ? budgetJe.get(p.projectNumber) : undefined;
    const ueberMin = b ? b.usedMin - b.estimatedHours * 60 : 0;
    return [
      namen(p.projectManagers ?? []).length === 0 ? 'Ohne Projektleitung' : '',
      b && b.pct > 100 ? ueberMin >= 6 ? `+${fmtStd(ueberMin)} h über Budget` : 'Über Budget' : '',
      b && b.pct <= 100 && b.pct >= BUDGET_AB_PROZENT ? 'Nahe am Budget' : '',
      endeVorbei(p, heute) ? `Ende ${datumKurz(p.endDate)} vorbei` : '',
    ].filter(Boolean);
  };

  const ersteBaustelle = !loading && !lageFehlt && belegschaftDa && gesamtZahl === 0 && !suche && !listenFehler && !formOffen;

  return (
    <div className="space-y-3 lg:space-y-5">
      <PageHeader
        title="Baustellen"
        subtitle="Anlegen und suchen — geändert wird in der Akte"
        // Eine Hilfe je Seite (Testbericht Runde 5, G8) — der Wortlaut aus dem Handbuch.
        hilfe={
          <>
            „Braucht dich“ sammelt die aktiven Baustellen ohne Projektleitung, nahe am oder über dem
            Budget und mit überschrittenem Ende; alles andere „läuft nach Plan“.
            Eine Zeile öffnet die Akte der Baustelle: Stunden gegen das Budget, Termine,
            Handwerksscheine, Pläne und Stammdaten — geändert wird dort. Rechts stehen gebuchte
            und budgetierte Stunden. Am Handy findest du „Route“ und „Anrufen“ im „⋯“ der Zeile. Gesucht wird nach
            Nummer, Bezeichnung, Adresse und Kunde, auch unter den abgeschlossenen. Löschen und
            „Schein schreiben“ stehen im „⋯“ der Zeile, löschen lässt sich auch aus der Akte; eine Baustelle mit Buchungen, Scheinen
            oder Plänen lässt sich nicht löschen.
          </>
        }
        action={
          formOffen ? undefined : (
            <Button onClick={neuOeffnen}>Neue Baustelle</Button>
          )
        }
        /*
          DAS SCHRIFTFELD (Planlinie B1): was die Liste ohnehin weiß — aktive
          Baustellen, Budgetstand wie auf der Startseite, Endtermin vorbei —,
          jedes Feld ein Weg in die passende Auswahl.
        */
        stand={!loading && aktivZahl > 0 ? (
          <MetricRow label="Stand der Baustellen">
            <Metric label="Aktiv" value={aktivZahl} hint="laufende Baustellen" to={ZIEL.baustellen('aktiv')} nurBreit />
            {budgetJe !== 'fehler' && (
              <>
                <Metric label="Über Budget" value={ueberBudget} hint="Stunden über Budget" tone={ueberBudget ? 'danger' : 'default'} to={ZIEL.baustellen('budget')} bereit={budgetJe !== null} zusatzMuster="Stunden über Budget" />
                <Metric label="Ab 90 %" value={nahBudget} hint="nahe am Budget" tone={nahBudget ? 'warning' : 'default'} to={ZIEL.baustellen('budget')} bereit={budgetJe !== null} zusatzMuster="nahe am Budget" />
              </>
            )}
            <Metric label="Ende überschritten" value={endeZahl} hint="Endtermin vorbei" tone={endeZahl ? 'danger' : 'default'} to={ZIEL.baustellen('ende-ueberschritten')} />
          </MetricRow>
        ) : undefined}
      />

      {nebenFehler && <TeilFehler was={nebenFehler} />}

      {adressFilter && (
        <Adressfilter
          text={{
            aktiv: 'nur aktive Baustellen',
            budget: `über oder nahe Budget (ab ${BUDGET_AB_PROZENT} %)`,
            'ohne-einsatz': 'ohne Einsatz in den nächsten 14 Tagen',
            'ohne-leitung': 'ohne Projektleiter',
            'ende-ueberschritten': 'Ende überschritten',
          }[adressFilter]}
          parameter={['filter']}
        />
      )}

      {/*
        EINE GRUPPE: Suche und Auswahl oben, darunter die Baustellen nach
        Status — Linien statt Karten in der Karte.
      */}
      <Card buendig>
        {/* Erster Besuch: noch nichts zu filtern oder zu suchen — die Leiste kommt mit dem ersten Eintrag. */}
        {!ersteBaustelle && (
          <Listenleiste
            reiter={
              /*
                ARBEITSSTAND ALS STANDARD (Protokoll 7.1): laufend heisst aktiv
                und pausiert, wie bisher; „Erledigt“ (die abgeschlossenen, bis
                zum Umbau „Archiv“) und „Alle“ einen Tipp weiter. Ohne Zahl am
                Reiter: Laufendes ist Bestand, kein Handlungsbedarf (7.7) — die
                Zahl steht über der Gruppe.
              */
              <Segmente
                name="Baustellen filtern"
                werte={[
                  { wert: 'offen', text: 'Laufend' },
                  { wert: 'archiv', text: 'Erledigt' },
                  { wert: 'alle', text: 'Alle' },
                ]}
                wert={filter}
                onChange={setFilter}
              />
            }
            /*
              G7: die Suche steht da, sobald es Baustellen gibt — nicht erst ab
              acht. Der Platzhalter ist so kurz, dass er auch am Telefon ganz
              dasteht (U11); dass auch die Bezeichnung gefunden wird, sagt die
              Hilfe der Seite.
            */
            suche={gesamtZahl > 0 ? { id: 'psuche', wert: suche, onChange: setSuche, platzhalter: 'Kunde, Nummer oder Adresse' } : undefined}
            /* NUR MEINE BAUSTELLEN (Testbericht 30.09.2026, M38): für die
               Projektleitung die, in deren Leitung oder Team sie steht. */
            zusatz={istProjektleitung ? (
              <Schalter
                id="pmeine"
                label="Nur meine Baustellen"
                an={nurMeine}
                onChange={(wert) => setNurMeine(wert)}
              />
            ) : undefined}
          />
        )}
        {/*
          WAS DIE SUCHE ERREICHT, BEVOR SIE ETWAS FINDET.

          Ohne diesen Satz sah eine Suche nach „Huber" ueber die Grenze
          hinaus genauso aus wie eine, die es wirklich nicht gibt: leer.
          Der Hinweis steht deshalb waehrend des Tippens da und nicht
          erst im Leerzustand.
        */}
        {nurVomServer > 0 && (
          <p className="px-4 pb-3 text-meta text-ink">
            {nurVomServer === 1
              ? 'Eine Baustelle außerhalb dieser Auswahl gefunden.'
              : `${nurVomServer} Baustellen außerhalb dieser Auswahl gefunden.`}
          </p>
        )}

        {loading || lageFehlt || !belegschaftDa ? (
          <div className="border-t border-line p-4">
            <SkeletonList rows={4} />
          </div>
        ) : sichtbar === 0 && listenFehler && !suche ? (
          /* Nicht geladen ist nicht „noch keine“. */
          <div className="border-t border-line p-4">
            <ErrorState message={listenFehler} />
          </div>
        ) : sichtbar === 0 ? (
          <div className={ersteBaustelle ? undefined : 'border-t border-line'}>
            <EmptyState
              zeichnung={ersteBaustelle ? 'bau' : suche ? 'suche' : undefined}
              titel={ersteBaustelle ? 'Deine erste Baustelle.' : suche ? 'Keine passenden Baustellen.' : undefined}
              aktionImDaumen={ersteBaustelle}
              action={
                ersteBaustelle
                  ? <Button onClick={neuOeffnen}>Neue Baustelle</Button>
                  : suche
                    ? <Button variant="secondary" onClick={() => setSuche('')}>Suche zurücksetzen</Button>
                    : undefined
              }
            >
              {ersteBaustelle
                ? 'Auftrag, Einsätze, Pläne und Belege einer Baustelle stehen hier an einem Ort.'
                : suche
                  ? `Gesucht wurde „${suche.trim()}“ in Kunde, Nummer und Adresse.`
                  : gesamtZahl === 0
                    ? 'Noch keine Baustellen angelegt.'
                    : 'Keine Baustelle in dieser Auswahl.'}
            </EmptyState>
          </div>
        ) : (
          gruppen.map(({ status, teil, anzahl, zeilen }) => {
            const gruppe = teil ? `${status}:${teil}` : status;
            const titel = teil === 'braucht' ? 'Braucht dich' : teil === 'plan' ? 'Läuft nach Plan' : status;
            const zeigen = gezeigt[gruppe] ?? JE_GRUPPE;
            /*
              „BRAUCHT DICH“ UND „LÄUFT NACH PLAN“ (V11, 24.12.2026): die
              Datenbank teilt die aktiven nach dem, was an der Zeile als
              Achtung steht (`achtungAn`) — über alle, nicht nur die geladene
              Seite, sonst stünde eine Baustelle über Budget auf Seite drei
              unter niemandes Augen. Wer den Budgetstand nicht sehen darf,
              bekommt eine Gruppe „Aktiv“.
            */
            return (
              <section key={gruppe} aria-label={titel} className="baustellen-gruppe">
                <Abschnitt titel={titel} anzahl={anzahl} />
                <List>
                  {zeilen.slice(0, zeigen).map((p) => {
                    const team = namen(p.assignedEmployees ?? []);
                    const leitung = namen(p.projectManagers ?? []);
                    const achtung = achtungAn(p);
                    return (
                      <ListRow
                        key={p.id}
                        /*
                          DIE GANZE ZEILE ÖFFNET DIE AKTE (Linie „Lot“, Regel 3).
                          Bis zum Umbau stand dafür ein eigener Verweis „Akte“
                          rechts in der Zeile; die Akte hat eine Adresse, sie
                          lässt sich verlinken und kommt zurück, wohin man war.
                        */
                        to={`/admin-projects/${p.id}`}
                        // Berührt: Baustein und Kopf der Akte vorab — der Kopf aus dieser Zeile, ohne Anfrage (L12).
                        vorbereiten={user ? () => akteVorbereiten(`/admin-projects/${p.id}`, { schluessel: schluessel('baustellenakte', user, p.id), daten: { baustelle: p } }) : undefined}
                        /*
                          DER KUNDE IST DER NAME (V11, zweite Runde), die Bezeichnung
                          steht darunter: „Sanierung Stiegenhaus · Steirische
                          Wohnbaugenossenschaft“ brach am Handy in drei Zeilen.
                          Zwei Baustellen eines Kunden unterscheidet weiter die
                          Bezeichnung, jetzt an fester Stelle. Ohne „›“: das „⋯“
                          steht schon da, und die ganze Zeile führt in die Akte.
                        */
                        title={<OhneUmbruch text={p.customerName?.trim() || baustellenTitel(p)} />}
                        nummer={p.projectNumber}
                        /*
                          AM HANDY EINE ZEILE, AB DEM TABLET ALLES (V11, zweite
                          Runde). Mit Adresse, Telefon, Leitung und Team stand eine
                          Baustelle am Handy in bis zu acht Zeilen, und keine drei
                          passten auf den Bildschirm. Dort steht jetzt nur, was sie
                          von den anderen unterscheidet; der Rest ist einen Tipp
                          weiter in der Akte. Hinfahren und anrufen — auch die
                          Projektleitung fährt raus — bleiben im „⋯“ der Zeile.
                          Ab dem Tablet liegen Adresse und Nummer anklickbar über
                          der Fläche der Zeile, sonst öffnete der Tipp die Akte.
                        */
                        gestapelt
                        subtitle={amHandy ? (
                          (p.bezeichnung?.trim() || p.address?.trim()) && <span className="baustelle-kurz">{p.bezeichnung?.trim() || p.address?.trim()}</span>
                        ) : (
                          <>
                            {(p.bezeichnung?.trim() || p.address?.trim() || p.contactPhone?.trim()) && (
                              <span className="baustelle-zeile">
                                {p.customerName?.trim() && p.bezeichnung?.trim() && <span>{p.bezeichnung.trim()}</span>}
                                <span className="zeile-griff"><AdresseLink adresse={p.address} /></span>
                                <span className="zeile-griff"><TelefonLink nummer={p.contactPhone} name={p.contactName} /></span>
                              </span>
                            )}
                            {(leitung.length > 0 || team.length > 0) && (
                              <span className="baustelle-zeile">
                                {leitung.length > 0 && <span>Projektleitung: {leitung.join(', ')}</span>}
                                {team.length > 0 && <TeamKurz namen={team} />}
                              </span>
                            )}
                          </>
                        )}
                        zustand={achtung.length > 0 ? achtung.map((t) => <Zustand key={t} stand="achtung">{t}</Zustand>) : undefined}
                        /*
                          GEBUCHT VON BUDGET ALS ZAHL, darunter die Messlatte (V11) —
                          nur, wo gebucht ist: eine leere Strecke sagt nichts, was
                          „0 / 40 h“ nicht sagt. Der Satz steht als Text daneben, die
                          Messlatte ist sein Bild und wird nicht noch einmal
                          vorgelesen. Solange der Stand lädt (oder nicht kam), steht
                          das Budget allein und heißt auch so. Den Anteil in Prozent
                          zeigt am Handy die Messlatte; vorgelesen wird er überall.
                        */
                        wert={p.estimatedHours ? (() => {
                          const b = budgetJe instanceof Map ? budgetJe.get(p.projectNumber) : undefined;
                          if (!b) return <><span className="baustelle-stunden">{fmtStunden(p.estimatedHours)} h</span><small>Budget</small></>;
                          return (
                            <>
                              {/* Ohne erzwungene Nachkommastelle: „22 / 96 h“ liest sich als Paar, „22,0 / 96 h“ nicht. */}
                              <span className="baustelle-stunden">{fmtStunden(Math.round(b.usedMin / 6) / 10)} / {fmtStunden(b.estimatedHours)} h</span>
                              {b.usedMin > 0 && <span className="baustelle-messlatte"><Messlatte ist={b.usedMin} soll={b.estimatedHours * 60} name={null} /></span>}
                              <small className={amHandy ? 'sr-only' : undefined}>{b.usedMin > 0 ? <>gebucht · {b.pct} %</> : 'nichts gebucht'}</small>
                            </>
                          );
                        })() : undefined}
                      >
                        {/*
                          LÖSCHEN STEHT IM MENÜ, NICHT ALS ✕ IN DER ZEILE.

                          Gemessen auf 375 px (iPhone XS): mit Budget-Marke, Zustand
                          und zwei Verweisen passte das ✕ nicht mehr in die Zeile und
                          rutschte ALLEIN in eine zweite — rechtsbündig, unter einer
                          leeren Lücke. Damit stand ausgerechnet die einzige
                          unumkehrbare Aktion am auffälligsten da. „Schein schreiben“
                          ist der Ausnahmefall und steht deshalb mit im Menü.
                        */}
                        <RowMenu
                          about={`Baustelle ${p.projectNumber}`}
                          items={[
                            // Am Handy steht beides nicht in der Zeile — hier bleibt es ohne Umweg über die Akte.
                            ...(amHandy && p.address?.trim() ? [{ label: 'Route', onSelect: () => { window.open(mapsUrl(p.address ?? ''), '_blank', 'noopener,noreferrer'); } }] : []),
                            ...(amHandy && p.contactPhone?.trim() ? [{ label: 'Anrufen', href: telUrl(p.contactPhone), onSelect: () => {} }] : []),
                            ...(scheineAn
                              ? [{
                                  label: 'Schein schreiben',
                                  onSelect: () =>
                                    navigate(`/worksheet?projekt=${encodeURIComponent(p.projectNumber)}`),
                                }]
                              : []),
                            // A11: geführt — der Dialog sagt vorher, was noch offen ist.
                            ...(p.status !== 'Abgeschlossen' ? [{ label: 'Abschließen', onSelect: () => setZuSchliessen(p) }] : []),
                            { label: 'Löschen', onSelect: () => setToDelete(p), danger: true },
                          ]}
                        />
                      </ListRow>
                    );
                  })}
                </List>
                <MehrAnzeigen
                  anzahl={Math.max(0, anzahl - Math.min(zeigen, zeilen.length))}
                  // Die nächsten aus der Datenbank, wie in den anderen Listen — nicht die ganze Gruppe auf einmal.
                  onClick={() => setGezeigt((g) => ({ ...g, [gruppe]: zeigen + JE_GRUPPE }))}
                />
              </section>
            );
          })
        )}
      </Card>

      <BaustelleNeu offen={formOffen} users={users} namenDa={belegschaftDa} nummern={projektNummern} fuer={fuer}
        onSchliessen={(angelegt) => {
          setFormOffen(false);
          if (!angelegt && fuer) zurueckZurAkte(navigate, fuer.von);
        }} />

      <BaustelleAbschliessen projekt={zuSchliessen} onClose={() => setZuSchliessen(null)} />

      <BaustelleLoeschen projekt={toDelete} onClose={() => setToDelete(null)} onAbschliessen={setZuSchliessen} />
    </div>
  );
}
