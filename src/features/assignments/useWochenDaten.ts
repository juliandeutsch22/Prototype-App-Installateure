import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { einplanbar } from '@/lib/permissions';
import { listActiveProjects } from '@/lib/db/projects';
import { listUsers } from '@/lib/db/users';
import { listAbwesendInRange, type Abwesenheit } from '@/lib/db/vacations';
import { listBetriebsurlaubeImZeitraum } from '@/lib/db/abwesenheiten';
import { betriebZuFuer } from './besetzung';
import { subscribeAssignmentsInRange } from '@/lib/db/assignments';
import { listTermineImZeitraum } from '@/lib/db/termine';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import type { WithId } from '@/lib/db/core';
import type { Project, AppUser, Assignment, Betriebsurlaub, Termin } from '@/types';
import { einsatzZeit } from './einsatzZeit';
import { useFehlendeBaustellen, useLaufendeUebernehmen } from './fehlendeBaustellen';
import { usePlanRunde } from './planRunde';
import { nachEinstufung, type Brett, type TagBaustelle, type TagStand, type Zelle } from './planTypen';

/**
 * WAS DIE WOCHE (UND DER MONAT) WISSEN — geladen und gerechnet an EINER
 * Stelle, für die Einsatzplanung und für die Team-Woche der Monteure.
 *
 * Seit Runde 4 zeichnen die beiden verschieden: die Einsatzplanung hat ein
 * eigenes Raster mit Seitenfenstern, die Team-Woche bleibt, wie sie war.
 * Gerechnet wird trotzdem nur hier — getrennte Rechnungen hiessen zwei
 * Orte, an denen „frei“ oder „fehlt“ etwas anderes heissen kann. Die
 * Abfragen sind dieselben wie vorher in `WochenplanView`, in derselben Form.
 */

/**
 * „Urlaub", „ZA 13:00–17:00", „abwesend".
 *
 * Den GRUND liefert die Datenbank nur dem, der ihn sehen darf; allen anderen
 * `null` — dann heisst es „abwesend". Die Uhrzeit bekommt jeder: „ab 13 Uhr
 * weg" ist eine Auskunft über die Verfügbarkeit, kein Grund.
 */
/**
 * Die Gruppe für Eingeteilte, die nicht (mehr) eingeplant werden können —
 * deaktiviert, oder Projektleitung bei ausgeschaltetem Schalter (10.10.2026).
 */
export const NICHT_EINPLANBAR = 'Nicht mehr einplanbar';

export function abwesendText(a: Pick<Abwesenheit, 'grund' | 'zeiten'>): string {
  return [a.grund ?? 'abwesend', a.zeiten].filter(Boolean).join(' ');
}

/** Was neben den Einsätzen geladen wird — der Hinweis nennt, was davon fehlt. */
type NebenTeil = 'Die Belegschaft' | 'Die Baustellen' | 'Die Abwesenheiten' | 'Die Termine' | 'Der Betriebsurlaub';

/**
 * Was die Woche sich für den zweiten Besuch merkt (Stufe 3), je Zeitraum.
 * Die Einsätze nicht: sie sind eine Live-Liste und merken sich selbst.
 */
interface WochenStand {
  users: AppUser[];
  projects: Project[];
  urlaube: Abwesenheit[];
  betriebsurlaube: Betriebsurlaub[];
  termine: Termin[];
}

export function useWochenDaten(tage: string[]) {
  const { user, company } = useAuth();
  const von = tage[0];
  const bis = tage[tage.length - 1];
  const zeitraum = `${von}|${bis}`;

  /*
    DER LETZTE STAND (Stufe 3). Die Einsätze kommen beim zweiten Besuch als
    Live-Liste sofort; ohne gemerkte Baustellen standen dann Nummern statt
    Kunden im Raster, die Sekunden später wechselten (Messung 11.10.2026:
    100 Wechsel). Gemerkt wird nur ein vollständiger Stand.
  */
  const { anfang, merken } = useGemerkt<WochenStand>(user ? schluessel('wochendaten', user, zeitraum) : null);
  const [gemerkt] = useState(() =>
    anfang?.users && anfang.projects && anfang.urlaube && anfang.betriebsurlaube && anfang.termine
      ? (anfang as WochenStand)
      : undefined,
  );

  const [users, setUsers] = useState<AppUser[]>(() => gemerkt?.users ?? []);
  const [projects, setProjects] = useState<Project[]>(() => gemerkt?.projects ?? []);
  const [einsaetze, setEinsaetze] = useState<WithId<Assignment>[]>([]);
  const [urlaube, setUrlaube] = useState<Abwesenheit[]>(() => gemerkt?.urlaube ?? []);
  const [betriebsurlaube, setBetriebsurlaube] = useState<Betriebsurlaub[]>(() => gemerkt?.betriebsurlaube ?? []);
  const [termine, setTermine] = useState<Termin[]>(() => gemerkt?.termine ?? []);
  const [error, setError] = useState<string | null>(null);
  const { runde, nachsehen } = usePlanRunde();
  /*
    WAS NICHT GELADEN IST — je Teil, damit ein gelungenes Nachladen genau
    seinen Hinweis wegnimmt. Scheitert nur das Nachsehen (P-4), bleibt der
    Stand stehen und es kommt kein Hinweis: `gut` hält je Teil fest, für
    welchen Zeitraum schon eine Antwort da war.
  */
  const [fehlt, setFehlt] = useState<ReadonlySet<NebenTeil>>(() => new Set());
  const gut = useRef(new Map<NebenTeil, string>());
  const meldeTeil = useCallback((teil: NebenTeil, da: boolean) => setFehlt((alt) => {
    if (alt.has(teil) !== da) return alt;
    const neu = new Set(alt);
    if (da) neu.delete(teil);
    else neu.add(teil);
    return neu;
  }), []);
  /*
    ABWESENHEITEN ODER BETRIEBSURLAUB NICHT GELADEN (V10, 13.11.2026, Auftrag
    9.6/11.2): dann ist „frei“ keine Auskunft. Die Seiten zeigen statt der
    Zahl „frei unklar“ und bieten „Erneut versuchen“ an — dieselben Abfragen
    noch einmal (`abwesenheitenNeuLaden`), sonst nichts.
  */
  const [urlaubFehlt, setUrlaubFehlt] = useState(false);
  const [zuFehlt, setZuFehlt] = useState(false);
  const [abwesendStand, setAbwesendStand] = useState(0);
  /**
   * Ist die Belegschaft da? Vorher ist „niemand im Außendienst“ keine
   * Auskunft, sondern ein Ladezustand (Team-Woche, 10.10.2026).
   */
  const [belegschaftGeladen, setBelegschaftGeladen] = useState(() => !!gemerkt);
  /** Kam die Belegschaft an? Ohne sie lässt sich „nicht einplanbar“ nicht sagen. */
  const [belegschaftDa, setBelegschaftDa] = useState(() => !!gemerkt);
  /** Kamen die laufenden Baustellen an (oder ihr Fehler)? Ohne sie stünden Nummern statt Kunden da. */
  const [projekteDa, setProjekteDa] = useState(() => !!gemerkt);
  /*
    UND DER ZEITRAUM? (Analyse 10.10.2026) Ohne Einsätze rechnete das Raster
    jeden als „frei“ — „12 frei“, Augenblicke später „0 frei“. Je Abfrage des
    Zeitraums steht fest, FÜR WELCHEN Zeitraum ihr Stand gilt: nach einem
    Wechsel der Woche passt er nicht mehr, und es wird gewartet — sonst
    stünden kurz die Einsätze der alten Woche unter den neuen Tagen. Seit
    11.10.2026 ein Schlüssel statt eines Merkers, der beim Wechsel
    zurückgesetzt wurde: so gilt auch ein gemerkter Stand nur für seine Woche.
  */
  const [einsaetzeFuer, setEinsaetzeFuer] = useState<string | null>(null);
  const [abwesendFuer, setAbwesendFuer] = useState<string | null>(() => (gemerkt ? zeitraum : null));
  const [zuStandFuer, setZuStandFuer] = useState<string | null>(() => (gemerkt ? zeitraum : null));
  const [termineFuer, setTermineFuer] = useState<string | null>(() => (gemerkt ? zeitraum : null));
  /** Nach dem Anlegen, Ändern oder Löschen eines Termins: dieselbe Abfrage noch einmal. */
  const [termineStand, setTermineStand] = useState(0);

  const laufendeUebernehmen = useLaufendeUebernehmen();
  useEffect(() => {
    if (!user) return;
    listUsers(user.companyId)
      .then((u) => {
        setUsers(u);
        setBelegschaftDa(true);
        gut.current.set('Die Belegschaft', 'da');
        meldeTeil('Die Belegschaft', true);
      })
      .catch(() => {
        if (!gut.current.has('Die Belegschaft')) meldeTeil('Die Belegschaft', false);
      })
      .finally(() => setBelegschaftGeladen(true));
    listActiveProjects(user.companyId)
      .then((aktiv) => {
        setProjects(laufendeUebernehmen(aktiv));
        gut.current.set('Die Baustellen', 'da');
        meldeTeil('Die Baustellen', true);
      })
      .catch(() => {
        if (!gut.current.has('Die Baustellen')) meldeTeil('Die Baustellen', false);
      })
      .finally(() => setProjekteDa(true));
  }, [user, runde, meldeTeil, laufendeUebernehmen]);

  useEffect(() => {
    if (!user) return;
    const fuer = `${von}|${bis}`;
    return subscribeAssignmentsInRange(
      user.companyId,
      von,
      bis,
      (rows) => {
        setEinsaetze(rows);
        setEinsaetzeFuer(fuer);
        // Ein früherer Ladefehler gilt nicht mehr, sobald die Liste wieder da ist (Z10).
        setError(null);
      },
      (e) => {
        setError(e.message);
        setEinsaetzeFuer(fuer);
      },
    );
  }, [user, von, bis]);

  /**
   * Wer im Zeitraum fehlt: genehmigter Urlaub und Zeitausgleich,
   * Krankmeldungen.
   *
   * Nur GENEHMIGTES: ein beantragter Urlaub ist noch keiner, und ihn hier als
   * Abwesenheit zu zeigen hieße, die Entscheidung vorwegzunehmen.
   *
   * FÜR BEIDE FASSUNGEN DIESELBE ABFRAGE. Sie gibt den Grund nur heraus, wo er
   * gesehen werden darf: der Projektleitung Urlaub und ZA, einen
   * Krankenstand nur dem Büro — sonst „abwesend".
   */
  useEffect(() => {
    if (!user) return;
    let verworfen = false;
    const fuer = `${von}|${bis}`;
    listAbwesendInRange(von, bis)
      .then((r) => {
        if (!verworfen) {
          setUrlaube(r);
          setUrlaubFehlt(false);
          gut.current.set('Die Abwesenheiten', fuer);
          meldeTeil('Die Abwesenheiten', true);
        }
      })
      .catch(() => {
        if (verworfen || gut.current.get('Die Abwesenheiten') === fuer) return;
        setUrlaube([]);
        gut.current.delete('Die Abwesenheiten');
        // Ohne Hinweis sähe „niemand abwesend" aus wie eine Auskunft.
        setUrlaubFehlt(true);
        meldeTeil('Die Abwesenheiten', false);
      })
      .finally(() => {
        if (!verworfen) setAbwesendFuer(fuer);
      });
    return () => {
      verworfen = true;
    };
  }, [user, von, bis, abwesendStand, runde, meldeTeil]);

  /*
    DIE TERMINE DES ZEITRAUMS (Plan 10.4): eine Lieferung am Dienstag 8–10
    soll der Planer neben den Leuten sehen. Was jemand sieht, entscheidet der
    Zeilenschutz — in der Team-Woche nur die eigenen und die auf Baustellen,
    auf denen man an dem Tag steht.
  */
  useEffect(() => {
    if (!user) return;
    let verworfen = false;
    const fuer = `${von}|${bis}`;
    listTermineImZeitraum(user.companyId, von, bis)
      .then((t) => {
        if (verworfen) return;
        setTermine(t);
        gut.current.set('Die Termine', fuer);
        meldeTeil('Die Termine', true);
      })
      .catch(() => {
        if (verworfen || gut.current.get('Die Termine') === fuer) return;
        setTermine([]);
        gut.current.delete('Die Termine');
        meldeTeil('Die Termine', false);
      })
      .finally(() => {
        if (!verworfen) setTermineFuer(fuer);
      });
    return () => {
      verworfen = true;
    };
    // Beim Nachladen nach einem geänderten Termin bleibt der Plan stehen: der Zeitraum ist derselbe.
  }, [user, von, bis, termineStand, runde, meldeTeil]);
  const termineAm = useCallback((tag: string) => termine.filter((t) => t.datum === tag), [termine]);
  const termineNeuLaden = useCallback(() => {
    // Eben geändert: der alte Stand ist bekannt falsch — scheitert das Laden, steht der Hinweis da.
    gut.current.delete('Die Termine');
    setTermineStand((n) => n + 1);
  }, []);

  /** Der Betrieb hat zu — an diesen Tagen ist niemand „frei". */
  useEffect(() => {
    if (!user) return;
    let verworfen = false;
    const fuer = `${von}|${bis}`;
    listBetriebsurlaubeImZeitraum(user.companyId, von, bis)
      .then((r) => {
        if (!verworfen) {
          setBetriebsurlaube(r);
          setZuFehlt(false);
          gut.current.set('Der Betriebsurlaub', fuer);
          meldeTeil('Der Betriebsurlaub', true);
        }
      })
      .finally(() => {
        if (!verworfen) setZuStandFuer(fuer);
      })
      .catch(() => {
        if (verworfen || gut.current.get('Der Betriebsurlaub') === fuer) return;
        setBetriebsurlaube([]);
        gut.current.delete('Der Betriebsurlaub');
        setZuFehlt(true);
        // Ohne Hinweis sähe ein geschlossener Tag aus wie ein gewöhnlicher.
        meldeTeil('Der Betriebsurlaub', false);
      });
    return () => {
      verworfen = true;
    };
  }, [user, von, bis, abwesendStand, runde, meldeTeil]);
  /** Abwesenheiten und Betriebsurlaub noch einmal laden; der Hinweis geht, bis eine Antwort da ist. */
  const abwesenheitenNeuLaden = useCallback(() => {
    meldeTeil('Die Abwesenheiten', true);
    meldeTeil('Der Betriebsurlaub', true);
    setAbwesendStand((n) => n + 1);
  }, [meldeTeil]);

  /** Tag -> Bezeichnung des Betriebsurlaubs, falls einer ist. */
  const zuAm = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of betriebsurlaube) {
      for (const tag of tage) if (b.von <= tag && b.bis >= tag) m.set(tag, b.bezeichnung);
    }
    return m;
  }, [betriebsurlaube, tage]);

  /**
   * Hat der Betrieb an diesem Tag für DIESE Person zu?
   *
   * Wer beim Betriebsurlaub ausgenommen wurde, arbeitet in der Zeit (etwa
   * Notdienst oder Lager) — er ist dann „frei“ und einteilbar wie an jedem
   * anderen Tag. Die Spalte bleibt trotzdem grau: für den Betrieb ist zu.
   */
  const zuFuer = useCallback(
    (uid: string, tag: string) => betriebZuFuer(betriebsurlaube, uid, tag),
    [betriebsurlaube],
  );

  // Nur Außendienst wird eingeplant — dieselbe Auswahl wie in der Tagesplanung.
  const staff = useMemo(
    () =>
      users
        // Seit 30.09.2026 auf Wunsch des Betriebs auch die Projektleitung (M38).
        .filter((u) => einplanbar(u, company))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [users, company],
  );

  /*
    EINGETEILT, ABER NICHT (MEHR) EINPLANBAR (10.10.2026). Wer deaktiviert
    wird — oder als Projektleitung, wenn der Betrieb den Schalter ausschaltet —,
    behält seine schon geplanten Einsätze. Bis hierher fielen sie aus dem
    Raster, aus der Team-Woche und aus dem Tag, weil nur gezeichnet wurde, wer
    einplanbar ist: die Baustelle sah unbesetzt aus und war es nicht, oder sie
    war es und niemand sah es. Jetzt stehen diese Personen in einer eigenen
    Gruppe am Ende — nur mit ihren Einsätzen, nie „frei“.
  */
  const ausserhalb = useMemo(() => {
    // Erst mit der Belegschaft: vorher stünde jeder Eingeteilte kurz in dieser Gruppe.
    if (!belegschaftDa) return [];
    const planbar = new Set(staff.map((u) => u.uid));
    const m = new Map<string, AppUser>();
    for (const a of einsaetze) {
      if (planbar.has(a.userId) || m.has(a.userId)) continue;
      // Wer nicht in der Belegschaftsliste steht, behält den Namen aus dem Einsatz.
      m.set(
        a.userId,
        users.find((u) => u.uid === a.userId) ??
          ({ id: a.userId, uid: a.userId, companyId: a.companyId, name: a.userName?.trim() || 'Unbekannt', email: '', role: 'Mitarbeiter', active: false } as AppUser),
      );
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [belegschaftDa, einsaetze, staff, users]);
  const nichtEinplanbar = useMemo(() => new Set(ausserhalb.map((u) => u.uid)), [ausserhalb]);
  const gruppen = useMemo(() => {
    const g = nachEinstufung(staff);
    return ausserhalb.length > 0 ? [...g, { name: NICHT_EINPLANBAR, leute: ausserhalb }] : g;
  }, [staff, ausserhalb]);

  const einsatzNummern = useMemo(() => einsaetze.map((a) => a.projectNumber), [einsaetze]);
  const beantwortet = useFehlendeBaustellen(user?.companyId, projekteDa, einsatzNummern, projects, (gefunden) =>
    setProjects((alt) => [...alt, ...gefunden.filter((p) => !alt.some((x) => x.projectNumber === p.projectNumber))]));

  /** uid -> Tag -> was dort steht. */
  const brett = useMemo(() => {
    const m: Brett = new Map();
    const hole = (uid: string, tag: string): Zelle => {
      const proTag = m.get(uid) ?? new Map<string, Zelle>();
      m.set(uid, proTag);
      const z = proTag.get(tag) ?? { baustellen: [], imUrlaub: false, abwesendText: null };
      proTag.set(tag, z);
      return z;
    };
    for (const a of einsaetze) {
      const proj = projects.find((p) => p.projectNumber === a.projectNumber);
      hole(a.userId, a.date).baustellen.push({
        nummer: a.projectNumber,
        name: proj?.customerName ?? a.projectNumber,
        helfer: !!a.asHelper,
        zeit: einsatzZeit(a),
      });
    }
    for (const v of urlaube) {
      for (const tag of tage) {
        if (v.von <= tag && v.bis >= tag) {
          const z = hole(v.userId, tag);
          // Stundenweise (mit Uhrzeit) ist man nur teilweise weg: die Zelle
          // nennt es, eingeteilt werden kann trotzdem. Ganztags geht vor —
          // sonst hinge an der Reihenfolge der Zeilen, ob ein grauer Block
          // „abwesend 13:00–17:00“ hieße.
          if (!v.zeiten) {
            z.imUrlaub = true;
            z.abwesendText = abwesendText(v);
          } else if (!z.imUrlaub) {
            z.abwesendText = abwesendText(v);
          }
        }
      }
    }
    return m;
  }, [einsaetze, urlaube, projects, tage]);

  /**
   * Je Tag zusammengefasst: welche Baustelle mit wem, wer frei, wer im Urlaub.
   *
   * ALLE DARSTELLUNGEN RECHNEN DAMIT — das Raster am Schreibtisch, die Sicht
   * nach Baustellen, die Tagesliste auf dem Telefon und das Seitenfenster
   * „Tag“. Getrennte Rechnungen hiessen mehrere Orte, an denen „frei" etwas
   * anderes heissen kann.
   */
  const proTag = useMemo(() => {
    const m = new Map<string, TagStand>();
    for (const tag of tage) {
      const nachNummer = new Map<string, TagBaustelle>();
      const eintrag = (b: Zelle['baustellen'][number]) => {
        const e = nachNummer.get(b.nummer) ?? { nummer: b.nummer, name: b.name, namen: [], helfer: [], fehlen: [], zeit: b.zeit, zeiten: [] };
        nachNummer.set(b.nummer, e);
        return e;
      };
      const frei: string[] = [];
      const freiIds: string[] = [];
      const urlaub: string[] = [];
      for (const u of [...staff, ...ausserhalb]) {
        const planbar = !nichtEinplanbar.has(u.uid);
        const z = brett.get(u.uid)?.get(tag);
        // Ohne Grund steht nur der Name da — „Erna (abwesend)" hinter
        // „Abwesend:" wäre doppelt.
        if (z?.abwesendText && planbar) {
          urlaub.push(z.abwesendText === 'abwesend' ? u.name : `${u.name} (${z.abwesendText})`);
        }
        /*
          EINGETEILT UND GANZTAGS WEG (Testbericht 30.09.2026, M33): der
          Einsatz verschwindet nicht, er steht mit „fehlt“ da. Vorher fiel er
          hier weg, und die Baustelle sah aus, als wäre nichts geplant.
        */
        if (z?.imUrlaub) {
          for (const b of z.baustellen) {
            eintrag(b).fehlen.push(z.abwesendText && z.abwesendText !== 'abwesend' ? `${u.name} (${z.abwesendText})` : u.name);
          }
          continue;
        }
        if (!z || z.baustellen.length === 0) {
          // Am Betriebsurlaub ist niemand „frei" — ausser wer ausgenommen ist.
          // Wer nicht einplanbar ist, ist nie „frei".
          if (planbar && !zuFuer(u.uid, tag)) {
            frei.push(u.name);
            freiIds.push(u.uid);
          }
          continue;
        }
        for (const b of z.baustellen) {
          const e = eintrag(b);
          e.namen.push(u.name);
          // Wer fehlt, gibt die Uhrzeit nicht vor: die des ersten Anwesenden gilt (P-11).
          if (e.zeiten.length === 0) e.zeit = b.zeit;
          e.zeiten.push({ name: u.name, zeit: b.zeit });
          if (b.helfer) e.helfer.push(u.name);
        }
      }
      m.set(tag, {
        baustellen: [...nachNummer.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')),
        frei,
        freiIds,
        urlaub,
      });
    }
    return m;
  }, [tage, staff, ausserhalb, nichtEinplanbar, brett, zuFuer]);

  /** Wie viele sind an diesem Tag frei — die Zahl, um die es geht. */
  const freiJeTag = useMemo(() => {
    const m = new Map<string, number>();
    for (const tag of tage) m.set(tag, proTag.get(tag)?.frei.length ?? 0);
    return m;
  }, [tage, proTag]);

  /** Eine in der Auswahl nachgeladene Baustelle (etwa eine abgeschlossene) kommt dazu. */
  const projektDazu = useCallback(
    (p: Project) =>
      setProjects((alt) => (alt.some((x) => x.projectNumber === p.projectNumber) ? alt : [...alt, p])),
    [],
  );

  /*
    ALLES DA, WORAUS RASTER, „FREI“ UND DIE KUNDEN RECHNEN — für genau diesen
    Zeitraum. Die Kunden gehören seit 11.10.2026 dazu: beim ersten Besuch
    kamen die Baustellen zufällig vor den Einsätzen, beim zweiten (Einsätze
    aus dem Zwischenspeicher) nicht.

    STEHT DIE WOCHE EINMAL, BLEIBT SIE STEHEN: ein live dazugekommener
    Einsatz auf einer abgeschlossenen Baustelle holt deren Kunden nach, ohne
    dass das Raster wieder zum Platzhalter wird.
  */
  const grundlageDa =
    belegschaftGeladen &&
    einsaetzeFuer === zeitraum &&
    abwesendFuer === zeitraum &&
    zuStandFuer === zeitraum &&
    termineFuer === zeitraum;
  const namenDa = useMemo(() => {
    if (!projekteDa) return false;
    const bekannt = new Set(projects.map((p) => p.projectNumber));
    return einsaetze.every((a) => !a.projectNumber || bekannt.has(a.projectNumber) || beantwortet.has(a.projectNumber));
  }, [projekteDa, projects, einsaetze, beantwortet]);
  const vollstaendig = grundlageDa && namenDa;
  const [standFuer, setStandFuer] = useState<string | null>(null);
  useEffect(() => {
    if (vollstaendig) setStandFuer(zeitraum);
  }, [vollstaendig, zeitraum]);
  const geladen = grundlageDa && (namenDa || standFuer === zeitraum);

  /*
    Gemerkt wird nur ein vollständiger Stand, und nur unter seinem Zeitraum.
    Fehlt ein Teil, nicht (Grenze 24, mit P-4): sonst stünde beim nächsten
    Besuch „niemand fehlt“ da, ohne den Hinweis, dass nichts geladen ist.
  */
  const lueckenlos = vollstaendig && fehlt.size === 0 && !urlaubFehlt && !zuFehlt;
  useEffect(() => {
    if (lueckenlos) merken({ users, projects, urlaube, betriebsurlaube, termine });
  }, [lueckenlos, merken, users, projects, urlaube, betriebsurlaube, termine]);

  return {
    users,
    projects,
    projektDazu,
    einsaetze,
    urlaube,
    betriebsurlaube,
    termine,
    termineAm,
    termineNeuLaden,
    error,
    nebenFehler: [...fehlt][0] ?? null,
    /** Abwesenheiten, Termine, Baustellen und Belegschaft jetzt neu holen — der Plan bleibt dabei stehen. */
    nachsehen,
    /** Abwesenheiten oder Betriebsurlaub fehlen: „frei“ ist dann unklar (V10). */
    abwesenheitUnklar: urlaubFehlt || zuFehlt,
    /** Was davon fehlt — für den Hinweis mit „Erneut versuchen“. */
    abwesenheitFehler: urlaubFehlt ? 'Die Abwesenheiten' : zuFehlt ? 'Der Betriebsurlaub' : null,
    abwesenheitenNeuLaden,
    belegschaftGeladen,
    /** Alles da, woraus Raster, „frei“, Kunden und „niemand im Außendienst“ rechnen (siehe oben). */
    geladen,
    zuAm,
    zuFuer,
    staff,
    nichtEinplanbar,
    gruppen,
    brett,
    proTag,
    freiJeTag,
  };
}
