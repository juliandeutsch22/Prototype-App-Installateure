import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { canEditTime, darfTermineSchreiben, isGF } from '@/lib/permissions';
import { einsatzEntfernen, einsatzFolgetageEntfernen, einsatzUmplanen } from '@/lib/db/assignments';
import FolgetageWahl from './FolgetageWahl';
import { ABGESCHLOSSEN_KURZ, istAbgeschlossen, entferntBericht, folgetageGueltig, tagDanach, type FolgetageStand } from './folgetage';
import { entferntText, RuestlisteFrage, umzugText } from '@/lib/db/ruestlisteFrage';
import RuestlisteWahl from './RuestlisteWahl';
import { grundAus } from '@/lib/fehlerGrund';
import { useToast } from '@/components/Toast';
import ConfirmDialog from '@/components/ConfirmDialog';
import VerschiebenFenster from './VerschiebenFenster';
import ErsatzFenster, { type Freier } from './ErsatzFenster';
import { useZiehen } from './useZiehen';
import { aendertEtwas, umplanText, type Last } from './umplanen';
import type { EinsatzAktionen } from './WochenEintraege';
import { getAustrianHolidayName, todayStr } from '@/lib/time';
import { baustelleInAuswahl } from '@/lib/baustellenTitel';
import type { Assignment, Project, Termin } from '@/types';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import LotZeichnung from '@/components/LotZeichnung';
import BottomSheet from '@/components/BottomSheet';
import RowMenu from '@/components/RowMenu';
import { List, ListRow } from '@/components/ListRow';
import { MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import { ErrorState, EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import TerminFenster from '@/features/termine/TerminFenster';
import { montagDer, wocheAb, wocheVerschoben } from './wochenplan';
import { kwSchluessel, monatOrt, monatsTage, monatsTitel, montagAusKw, wochenOrt, wochenTitel } from './planungKopf';
import MonatsAnsicht from './MonatsAnsicht';
import { SelectField } from '@/components/Field';
import EinsatzAngaben from './EinsatzAngaben';
import Angaben from '@/components/Angaben';
import EinsatzFenster, { type FensterStart } from './EinsatzFenster';
import KalenderAboKarte from './KalenderAboKarte';
import TagFenster from './TagFenster';
import HandyWoche from './HandyWoche';
import PlanungsAblage from './PlanungsAblage';
import { HINWEIS_NAMEN, useOhneEinsatz } from './ohneEinsatz';
import { BaustellenWoche, PersonenWoche, type RasterGrund } from './WochenRaster';
import { AnsichtWahl, PlanungsSeitenkopf } from './PlanungsKopf';
import { useWochenDaten } from './useWochenDaten';
import { useMaterialLage } from './useMaterialLage';
import { MATERIAL_FEHLER, tagZusammenfassen } from './materialDeckung';
import { useModul } from '@/lib/useModule';
import { naechsterArbeitstag, schmalerTag, tagLang } from './wochenTermine';

/**
 * DIE EINSATZPLANUNG: wer ist wann wo — und wer ist noch frei.
 *
 * WELCHE FRAGE SIE BEANTWORTET, und warum die Tagesplanung sie nicht kann.
 * Dort steht ein Tag und eine Baustelle. Wer wissen will, ob Donnerstag noch
 * jemand frei ist, muss sich durch sieben Tage klicken und sich die Namen
 * merken. Bei zwanzig Mitarbeitern behält das niemand im Kopf.
 *
 * GEPLANT WIRD IM SEITENFENSTER (Linie „Lot“, E2), mit Tag und Person bzw.
 * Baustelle schon gewählt — mit DEMSELBEN Formular wie „Tag planen“
 * (`EinsatzFormular`), nicht einem zweiten: der gefährliche Vorgang „alles
 * weg, dann alles neu“ für das Paar aus Tag und Baustelle steht nur dort.
 *
 * RUNDE 4 (Auftrag Abschnitt 4): volle Inhaltsbreite, „Woche | Monat | Tag“
 * statt der Reiter, Termine in der Zelle ihrer Teilnehmer und am Einsatz
 * ihrer Baustelle statt in einer eigenen Zeile, der Tageskopf öffnet das
 * Seitenfenster „Tag“, „Noch einzuplanen“ als Hinweiszeile. Gerechnet wird
 * wie vorher (`useWochenDaten`), mit denselben Abfragen.
 */

type Ansicht = 'woche' | 'monat';
type Sicht = 'personen' | 'baustellen';

/** Welches Seitenfenster offen ist — immer höchstens eines. */
type Fenster =
  | { art: 'einsatz'; start: FensterStart }
  | { art: 'tag'; datum: string; projectNumber?: string }
  | { art: 'termin'; termin: Termin | null; datum: string }
  | { art: 'noch' }
  | { art: 'kalender' };

const ISO_TAG = /^\d{4}-\d{2}-\d{2}$/;

export default function Einsatzplanung() {
  const { user, company, einblick } = useAuth();
  const navigate = useNavigate();
  const heute = todayStr();

  /*
    ANSICHT, SICHT UND WOCHE STEHEN IN DER ADRESSE (Regel 4): die
    Monatsansicht als Lesezeichen, und der Zurück-Knopf führt dorthin
    zurück, wo man war. `?woche=2026-W41&tag=2026-10-07` (Runde 4) kommt aus
    „Zur Woche“ im Monat: diese Woche, der Tag im Kopf markiert. Ohne die
    Angaben ist alles wie vorher.
  */
  const [adresse, setAdresse] = useSearchParams();
  const ansicht: Ansicht = adresse.get('ansicht') === 'monat' ? 'monat' : 'woche';
  const sicht: Sicht = adresse.get('sicht') === 'baustellen' ? 'baustellen' : 'personen';
  const wocheAusAdresse = adresse.get('woche');
  const tagAusAdresse = ISO_TAG.test(adresse.get('tag') ?? '') ? adresse.get('tag') : null;
  const aendereAdresse = (aenderung: Record<string, string | null>, ersetzen = true) =>
    setAdresse(
      (alt) => {
        const neu = new URLSearchParams(alt);
        for (const [k, v] of Object.entries(aenderung)) {
          if (v) neu.set(k, v);
          else neu.delete(k);
        }
        return neu;
      },
      { replace: ersetzen },
    );

  const [montag, setMontag] = useState(() => montagAusKw(wocheAusAdresse) ?? montagDer(heute));
  const [monat, setMonat] = useState(() => ({ jahr: Number(heute.slice(0, 4)), monat: Number(heute.slice(5, 7)) - 1 }));
  // Kommt die Woche über die Adresse (auch „Zurück“ und „Vor“ im Browser), gilt sie.
  useEffect(() => {
    const m = montagAusKw(wocheAusAdresse);
    if (m) setMontag(m);
  }, [wocheAusAdresse]);

  const [fenster, setFenster] = useState<Fenster | null>(null);
  /** Eingeklappte Gruppen im Raster. */
  const [zuGruppen, setZuGruppen] = useState<Set<string>>(new Set());
  /** Der am Handy gewählte Tag. */
  const [handyWahl, setHandyWahl] = useState<string | null>(null);
  /** Umplanen (E88): der angehobene Einsatz, und welches Fenster dafür offen ist. */
  const [offen, setOffen] = useState<string | null>(null);
  // Aus dem Fenster „Einsatz bearbeiten“ können es mehrere Eingeteilte sein; dort wählt man, wessen Einsatz gemeint ist.
  const [verschieben, setVerschieben] = useState<{ einsaetze: WithId<Assignment>[]; titel: string; kopierenNach?: string } | null>(null);
  const [entfernen, setEntfernen] = useState<{ a: WithId<Assignment>; titel: string; auswahl?: WithId<Assignment>[] } | null>(null);
  /** „Ersetzen“ (D4-C1): der Einsatz, dessen Person fehlt. Liegt über dem Fenster, aus dem es kam. */
  const [ersetzen, setErsetzen] = useState<WithId<Assignment> | null>(null);
  /**
   * Die Rückfrage der Datenbank beim Letzten eines Paares (P2): was mit der
   * Rüstliste geschehen soll. Gehört zum offenen „Entfernen“ und geht mit ihm.
   */
  const [ruestFrage, setRuestFrage] = useState<{ frage: RuestlisteFrage; wahl: 'aufloesen' | 'behalten' | null } | null>(null);
  /** Auch an den folgenden Tagen entfernen (V13) — gehört zum offenen „Entfernen“. */
  const [entfernenFolge, setEntfernenFolge] = useState<FolgetageStand>({ an: false, bis: '' });
  useEffect(() => { setRuestFrage(null); setEntfernenFolge({ an: false, bis: '' }); }, [entfernen]);
  const toast = useToast();

  const tage = useMemo(
    () => (ansicht === 'monat' ? monatsTage(monat.jahr, monat.monat) : wocheAb(montag)),
    [ansicht, monat.jahr, monat.monat, montag],
  );
  const d = useWochenDaten(tage);
  const darf = !!user && darfTermineSchreiben(user.role);

  /*
    DIE MATERIALBEREITSCHAFT JE EINSATZ (M04b, E13): in der Woche und im
    Seitenfenster „Tag“, mit Text und ohne Farbe. Nicht im Supportzugang —
    die Rechnung sieht nur der Betrieb selbst. Neu geladen wird, wenn sich
    die Einsätze ändern oder ein Seitenfenster schließt (dort kann eine
    Rüstliste gespeichert worden sein).
  */
  const materialAn = useModul('material');
  const bereitschaftAn = useModul('material.materialbereitschaft');
  const [materialStand, setMaterialStand] = useState(0);

  /*
    EIN SEITENFENSTER GEHÖRT ZU SEINEM ZEITRAUM. Seit „Zur Woche“ einen
    Eintrag im Verlauf anlegt, wechselt „Zurück“ (am Handy die Zurück-Geste,
    mit der man ein Blatt schließen will) nur den Zeitraum, und ein offenes
    Fenster bliebe stehen. „Einsatz bearbeiten“ für einen Tag ausserhalb des
    neuen Zeitraums stünde dann ohne dessen Einsätze da — Speichern
    überschriebe die vorhandene Planung. Deshalb schließt es. Geöffnet wird
    jedes Fenster nur bei stehendem Zeitraum; Blättern geht nicht, solange
    eines offen ist.
  */
  const zeitraum = `${tage[0]}|${tage[tage.length - 1]}`;
  useEffect(() => {
    setFenster(null);
  }, [zeitraum]);
  const fensterZu = fenster === null;
  // Wer ein Fenster öffnet, plant gleich: wer fehlt, soll dann der Stand von jetzt sein (P-4).
  const { nachsehen } = d;
  useEffect(() => {
    if (!fensterZu) nachsehen();
  }, [fensterZu, nachsehen]);
  useEffect(() => {
    if (fensterZu) setMaterialStand((n) => n + 1);
  }, [fensterZu, d.einsaetze]);
  const material = useMaterialLage(
    tage[0],
    tage[tage.length - 1],
    materialAn && bereitschaftAn && ansicht === 'woche' && !einblick,
    materialStand,
  );

  const markiert = ansicht === 'woche' && tagAusAdresse && tage.includes(tagAusAdresse) ? tagAusAdresse : null;
  /** Für die Hauptaktion: heute, wenn er im Zeitraum liegt, sonst der erste Tag. */
  const standardTag = tage.includes(heute) ? heute : tage[0];
  const handyTag = handyWahl && tage.includes(handyWahl) ? handyWahl : (markiert ?? standardTag);
  /** Der Tag, mit dem „Einsatz planen“ und „Termin anlegen“ im Seitenkopf öffnen. */
  const kopfTag = ansicht === 'woche' ? handyTag : standardTag;

  /*
    NOCH EINZUPLANEN (Linie „Lot“, E2): laufende Baustellen ohne einen
    einzigen Einsatz in dieser Woche, gezählt über alle (`useOhneEinsatz`).
    Pausiert heißt „wird gerade nicht bedient“ — kein Einsatz ist dort kein
    Versäumnis (B7, E85). Fällige Wartungen kennt der Wochenplan nicht; sie stehen weiter
    unter „Wartungen“.
  */
  const ohneEinsatz = useOhneEinsatz(
    user,
    ansicht === 'woche' ? { von: tage[0], bis: tage[tage.length - 1] } : null,
    d.einsaetzeFuer === zeitraum ? d.einsaetze.map((a) => a.projectNumber) : null,
    d.runde,
  );

  /** Samstag, Sonntag, Feiertag ohne Einsatz und Termin — schmal (Auftrag 4.2). */
  const schmal = useMemo(
    () => new Set(ansicht === 'woche' ? tage.filter((t) => schmalerTag(t, d.einsaetze, d.termine)) : []),
    [ansicht, tage, d.einsaetze, d.termine],
  );

  const { lageFuer } = material;
  const infoFuer = useCallback(
    (tag: string, nummer: string) => ({
      projekt: d.projects.find((p) => p.projectNumber === nummer),
      stand: d.proTag.get(tag)?.baustellen.find((b) => b.nummer === nummer),
      material: lageFuer(tag, nummer),
    }),
    [d.projects, d.proTag, lageFuer],
  );

  /*
    UMPLANEN (E88): nur die Führung im eigenen Betrieb — `einsatz_umplanen`
    weist alle anderen ab, und im Einblick fehlen die Abwesenheiten. Nur in
    der Woche: der Monat zeigt Balken, keine Einsätze.
  */
  const darfUmplanen = !!user && isGF(user.role) && !einblick;
  const planen = darfUmplanen && ansicht === 'woche';
  /*
    KRANKMELDUNG AUS DEM PLAN (D4-C1): wer sie erfassen darf, entscheidet
    weiter die Urlaubsseite (Büro und Spitze) — hier steht nur der kurze Weg
    dorthin, mit Person und Tag. Die Projektleitung bekommt ihn nicht: ihr
    zeigt die App Krankenstände nirgends als solche.
  */
  const urlaubAn = useModul('urlaub');
  const darfKrank = !!user && canEditTime(user.role) && urlaubAn && !einblick;
  const zurKrankmeldung = useCallback(
    (vorwahl: { person?: string; tag: string }) => navigate('/vacations?reiter=krank', { state: vorwahl }),
    [navigate],
  );
  const nameVon = useCallback(
    (uid: string) => d.users.find((u) => u.uid === uid)?.name ?? d.einsaetze.find((a) => a.userId === uid)?.userName ?? 'Mitarbeiter',
    [d.users, d.einsaetze],
  );

  /**
   * Verschieben oder kopieren, mit „Rückgängig“ in der Meldung. Gibt den
   * Grund zurück, wenn es nicht ging (das Fenster „Verschieben“ zeigt ihn),
   * sonst `null`. Den neuen Stand bringt das Abonnement der Woche.
   */
  const { brett, zuFuer, zuAm, projects } = d;
  const umplanen = useCallback(
    async (a: Assignment, titel: string, nachTag: string, nachPerson: string, kopieren: boolean): Promise<string | null> => {
      setOffen(null);
      /*
        ZURÜCK NUR, WO ES EIN ZURÜCK GIBT: auf jemanden, der fehlt, oder auf
        einen Tag, an dem zu ist, weist die Datenbank ab. Dort stand bisher
        „Rückgängig“ und endete in einer Fehlermeldung.
      */
      const zurueckGeht = kopieren || (
        !brett.get(a.userId)?.get(a.date)?.imUrlaub
        && !zuFuer(a.userId, a.date)
        && (nachTag === a.date || (!zuAm.has(a.date) && !getAustrianHolidayName(new Date(`${a.date}T00:00:00`))))
      );
      try {
        const r = await einsatzUmplanen(a.id, nachTag, nachPerson, kopieren);
        const text = umplanText({ kopieren, titel, vonPerson: nameVon(a.userId), nachPerson: nameVon(nachPerson), nachTag, anderswo: r.anderswo })
          + umzugText(r.ruestliste)
          + (istAbgeschlossen(projects, a.projectNumber) ? ` · ${ABGESCHLOSSEN_KURZ}` : '');
        toast.success(text, !zurueckGeht ? undefined : {
          label: 'Rückgängig',
          onClick: () => {
            /*
              Zurück stellt den Stand davor her: die Kopie brachte keine Liste
              mit, also bleibt eine Liste am Zieltag, wie sie war. Beim
              Verschieben zieht die Liste wieder mit zurück, sobald der
              Zieltag leer wird — außer sie wurde dort zusammengeführt (P2).
            */
            const zurueck = kopieren
              ? einsatzEntfernen(r.id, 'behalten').then(() => undefined)
              : einsatzUmplanen(a.id, a.date, a.userId, false).then(() => undefined);
            zurueck.then(
              () => toast.info(kopieren ? 'Die Kopie ist wieder weg.' : 'Der Einsatz steht wieder, wo er war.'),
              (e) => toast.error(grundAus(e, 'Rückgängig ging nicht.')),
            );
          },
        });
        return null;
      } catch (e) {
        const grund = grundAus(e, 'Der Einsatz ließ sich nicht umplanen.');
        toast.error(grund);
        return grund;
      }
    },
    [nameVon, toast, projects, brett, zuFuer, zuAm],
  );

  const { griff, schatten } = useZiehen({
    onAblegen: (last: Last, ziel, kopieren) => {
      if (!aendertEtwas(last, ziel, kopieren)) return;
      if (last.art === 'baustelle') {
        // Aus „Noch einzuplanen“: das Formular mit Tag, Person und Baustelle — Rüstliste und Zeit setzt man dort.
        setFenster({ art: 'einsatz', start: { datum: ziel.tag, person: ziel.person, projectNumber: last.nummer } });
        return;
      }
      const a = d.einsaetze.find((x) => x.id === last.id);
      if (a) void umplanen(a, last.titel, ziel.tag, ziel.person, kopieren);
    },
    onAnheben: (last) => {
      if (last.art === 'einsatz') setOffen(last.id);
    },
  });

  // Ein Tipp daneben schließt die Leiste des angehobenen Einsatzes.
  useEffect(() => {
    if (!offen) return;
    const weg = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('.einsatz-halter[data-offen]')) setOffen(null);
    };
    window.addEventListener('pointerdown', weg);
    return () => window.removeEventListener('pointerdown', weg);
  }, [offen]);

  const aktionen = useMemo<EinsatzAktionen | undefined>(
    () =>
      planen
        ? {
            einsatzVon: (uid, tag, nummer) => d.einsaetze.find((a) => a.userId === uid && a.date === tag && a.projectNumber === nummer),
            onVerschieben: (a, titel) => { setOffen(null); setVerschieben({ einsaetze: [a], titel }); },
            onKopieren: (a, titel, nach) => { void umplanen(a, titel, nach, a.userId, true); },
            onEntfernen: (a, titel) => { setOffen(null); setEntfernen({ a, titel }); },
            onErsetzen: (a) => { setOffen(null); setErsetzen(a); },
            onKrank: darfKrank ? (a) => zurKrankmeldung({ person: a.userId, tag: a.date }) : undefined,
            griff,
            offen,
          }
        : undefined,
    [planen, d.einsaetze, umplanen, griff, offen, darfKrank, zurKrankmeldung],
  );

  /**
   * In „Tag planen“ — mit Tag und, wo eindeutig, Baustelle eingestellt.
   *
   * Bei mehreren Baustellen wird nur der Tag mitgegeben: welche gemeint ist,
   * kann das Brett nicht wissen, und eine geratene Vorauswahl wäre schlimmer
   * als keine — sie führte zum Speichern auf der falschen Baustelle.
   */
  function zurTagesplanung(tag: string, nummer?: string) {
    navigate('/assignments/tag', { state: { datum: tag, projectNumber: nummer } });
  }

  function blaettern(schritt: number) {
    if (ansicht === 'monat') {
      setMonat((m) => {
        const neu = new Date(m.jahr, m.monat + schritt, 1);
        return { jahr: neu.getFullYear(), monat: neu.getMonth() };
      });
    } else {
      setMontag(wocheVerschoben(montag, schritt));
      // Die Woche aus der Adresse gilt nicht mehr — sonst spränge ein Neuladen zurück.
      if (wocheAusAdresse || tagAusAdresse) aendereAdresse({ woche: null, tag: null });
    }
  }

  function zeitraumWechseln(neu: Ansicht) {
    if (neu === 'monat') {
      // Der Monat, in dem der Donnerstag der gezeigten Woche liegt — wie die KW.
      const donnerstag = wocheAb(montag)[3];
      setMonat({ jahr: Number(donnerstag.slice(0, 4)), monat: Number(donnerstag.slice(5, 7)) - 1 });
    }
    aendereAdresse({ ansicht: neu === 'monat' ? 'monat' : null, woche: null, tag: null });
  }

  /**
   * „Zur Woche“ aus dem Monat (Runde 4): die Woche dieses Tages, sein Kopf
   * markiert. Ein NEUER Eintrag im Verlauf — „Zurück“ führt in den Monat.
   */
  function zurWoche(tag: string) {
    setMontag(montagDer(tag));
    setHandyWahl(tag);
    aendereAdresse({ ansicht: null, woche: kwSchluessel(tag), tag }, false);
  }

  if (!user) return null;

  const kopf = ansicht === 'monat' ? monatsTitel(monat.jahr, monat.monat) : wochenTitel(montag, heute);
  const jetzt =
    ansicht === 'monat'
      ? monat.jahr === Number(heute.slice(0, 4)) && monat.monat === Number(heute.slice(5, 7)) - 1
      : montag === montagDer(heute);
  const einheit = ansicht === 'monat' ? 'Monat' : 'Woche';

  /** Die Ablage neben dem Raster: zum Ziehen, also nur, wo umgeplant wird, und nur in der Sicht „Personen“. */
  const ablage = planen && sicht === 'personen' && (ohneEinsatz.gesamt > 0 || ohneEinsatz.haelt > 0);

  const grund: RasterGrund = {
    tage,
    heute,
    markiert,
    schmal,
    freiJeTag: d.freiJeTag,
    zuAm: d.zuAm,
    einsaetze: d.einsaetze,
    termineAm: d.termineAm,
    darf,
    onTag: (tag) => setFenster({ art: 'tag', datum: tag }),
    onEinsatz: (start) => setFenster({ art: 'einsatz', start }),
    onTermin: (termin) => setFenster({ art: 'termin', termin, datum: termin.datum }),
    nichtEinplanbar: d.nichtEinplanbar,
    materialFuer: lageFuer,
    aktionen,
    abwesenheitUnklar: d.abwesenheitUnklar,
  };
  const termineDes = (tag: string) => d.termineAm(tag);
  const titelVon = (a: Assignment) => d.projects.find((p) => p.projectNumber === a.projectNumber)?.customerName ?? a.projectNumber;
  /** Die Freien eines Tages, wie sie überall in der Planung gezählt werden (`proTag`). */
  const freieAm = (tag: string): Freier[] =>
    (d.proTag.get(tag)?.freiIds ?? []).flatMap((uid) => {
      const person = d.users.find((u) => u.uid === uid);
      return person ? [{ person, zusatz: d.brett.get(uid)?.get(tag)?.abwesendText }] : [];
    });

  /*
    DER GANZE PLAN IM EIGENEN KALENDER (Plan 10.4, PR B) — nur für die, die
    planen (die Team-Woche der Monteure bekommt ihn nicht), nur wenn der
    Betrieb das Abo erlaubt, und nicht im Supportzugang. Seit 25.10.2026 im
    „⋯“ statt als Karte unter dem Plan: am Handy stand sie mitten in der
    Planung, und eingerichtet wird das Abo einmal, nicht täglich.
  */
  const aboMoeglich = !!company?.kalenderAboErlaubt && !einblick;
  const menue = [
    // Nur wer Termine schreiben darf — wie „Termin anlegen“ im Seitenfenster „Tag“.
    ...(darf ? [{ label: 'Termin anlegen', onSelect: () => setFenster({ art: 'termin', termin: null, datum: kopfTag }) }] : []),
    ...(darfKrank ? [{ label: 'Krankmeldung erfassen', onSelect: () => zurKrankmeldung({ tag: kopfTag }) }] : []),
    ...(aboMoeglich ? [{ label: 'Im eigenen Kalender …', onSelect: () => setFenster({ art: 'kalender' }) }] : []),
  ];

  return (
    // `einsatzplanung` gibt der Seite die volle Inhaltsbreite (lot-planung.css).
    <div className="einsatzplanung" lang="de-AT">
      <PlanungsSeitenkopf
        ort={ansicht === 'monat' ? monatOrt(tage) : wochenOrt(montag)}
        hilfe={
          <>
            <p>
              Ein Tipp auf eine leere Zelle, einen Einsatz oder eine Baustelle unter „Noch
              einzuplanen“ öffnet das Seitenfenster „Einsatz planen“ — Tag, Person und Baustelle
              sind schon gewählt. Ein Tipp auf den Kopf eines Tages öffnet das Seitenfenster
              „Tag“ mit den Terminen, allen Einsätzen und wer frei ist; von dort führt „In
              ‚Tag‘ öffnen“ in die Tagesplanung mit Kalender.
            </p>
            <p className="mt-2">
              Termine stehen in der Zelle ihrer Teilnehmer und als Zusatzzeile am Einsatz ihrer
              Baustelle; ein Tipp öffnet „Termin ändern“ (wer Termine nur sehen darf, sieht sie
              nur). „N Termine“ im Kopf zählt alle Termine des Tages, auch die ohne Baustelle.
              „Lieferung ohne Annahme“ heißt: eine Lieferung an einer Baustelle, auf der an dem
              Tag niemand eingeteilt ist.
            </p>
            <p className="mt-2">
              Einen Termin legt „Termin anlegen“ im ⋯ oben an — vorbelegt mit heute bzw. dem
              gewählten Tag, der Tag lässt sich im Formular ändern. Für einen bestimmten Tag geht
              es auch über das Seitenfenster „Tag“ und im Monat über die Vorschau eines Tages.
            </p>
            <p className="mt-2">
              Im Monat am Handy steht je Tag eine Zahl: so viele Baustellen haben einen Einsatz;
              in Warnfarbe heißt, jemand Eingeteiltes fehlt, ein Punkt, dass Termine bestehen. Mit
              „Für wen“ zeigt der Kalender den Monat einer Person: ein Balken heißt eingeplant, grau
              abwesend, „fehlt“ eingeteilt, aber abwesend. Ein Tipp auf einen Tag zeigt die Vorschau.
            </p>
            <p className="mt-2">
              Gezählt als frei ist, wer an diesem Tag auf keiner Baustelle steht und keinen
              genehmigten Urlaub hat. Der Wochenplan zeigt Einsätze, nicht gebuchte Zeiten: wer
              ohne Einsatz Stunden bucht, steht hier trotzdem als frei. Samstag, Sonntag und
              Feiertage sind schmal, solange dort nichts steht — an einem Notdienst wird auch
              sonntags gearbeitet, dann ist die Spalte breit. Kamen die Abwesenheiten nicht an,
              steht statt der Zahl „frei unklar“ — mit „Erneut versuchen“ oben.
            </p>
            <p className="mt-2">
              Ein Einsatz steht als helles Feld mit einem hellen Petrol-Rahmen; der
              ausgewählte ist ganz in Petrol. Ein Termin hat nur die feine graue Linie. Eingeteilt,
              aber abwesend steht mit dem Warnzeichen und „fehlt“ im Einsatz. Wer abwesend ist
              (Urlaub, Krankenstand, Berufsschule, Zeitausgleich) oder wann der Betrieb zu hat,
              steht schraffiert. Arbeiten mehrere zu verschiedenen Zeiten auf derselben Baustelle,
              steht die Uhrzeit bei jedem Namen. Kommt ein Kunde in der Zeile oder am selben Tag mit zwei Baustellen
              vor, steht die Bezeichnung oder Nummer dabei. Heute hat einen dunklen Kopf über einer leicht getönten Spalte.
            </p>
            <p className="mt-2">
              Umplanen: Am Schreibtisch ziehst du einen Einsatz auf eine andere Person oder einen
              anderen Tag; mit gedrückter Alt-Taste wird kopiert. Am Tablet hebst du ihn mit langem
              Drücken an und ziehst dann. Beim Darüberfahren (am Tablet und Handy nach langem
              Drücken) steht am Einsatz eine Leiste: Bearbeiten, Verschieben, Auf den nächsten
              Werktag kopieren, Entfernen. Dieselben Schritte stehen im Fenster „Einsatz bearbeiten“
              unten links im ⋯; dort zeigt das Feld „Tag ansehen“ nur einen anderen Tag, verschoben
              wird über „Verschieben“. Nach dem Verschieben und Kopieren gibt es „Rückgängig“ —
              außer der Einsatz käme damit zu jemandem zurück, der fehlt. Feiertag, Betriebsurlaub, Abwesenheit und dieselbe Person zweimal auf
              derselben Baustelle werden abgewiesen, mit Grund; wer dort wirklich arbeitet (etwa
              Notdienst am Feiertag), plant über „Einsatz planen“. Eine Baustelle unter „Noch
              einzuplanen“ ziehst du am Schreibtisch auf Person und Tag — das Formular öffnet mit
              allen dreien. Die Liste ist so hoch wie der Plan und rollt in sich; ab neun
              Baustellen sucht das Feld darüber nach Kunde, Nummer und Kurzbezeichnung. Mit dem
              Pfeil klappst du sie ein, dann hat der Plan die ganze Woche; das bleibt so, bis du
              sie wieder aufklappst. Fährst du beim Ziehen an den Rand des Plans oder des
              Fensters, rollt er mit — je näher am Rand, desto schneller.
            </p>
            <p className="mt-2">
              Mit der Tastatur: Tab geht in die Zeile, die Pfeiltasten wandern im Plan von Feld zu
              Feld, Pos1 und Ende an den Anfang und das Ende der Zeile. In der Leiste am Einsatz
              gehen die Pfeile von Knopf zu Knopf.
            </p>
            <p className="mt-2">
              Fällt jemand aus: Am Einsatz steht dann „fehlt“, und in seiner Leiste „Ersetzen“ —
              ebenso oben in „Einsatz bearbeiten“. Das Fenster nennt die Freien des Tages; ein Tipp
              übernimmt Aufgabe, Uhrzeit und Rüstliste. Fehlt die Person noch länger, gehen die
              weiteren Tage auf derselben Baustelle mit.
              {darfKrank && ' „Krank melden“ am Einsatz und „Krankmeldung erfassen“ im ⋯ führen zur Krankmeldung, mit Person und Tag.'}
            </p>
          </>
        }
        action={
          <Button onClick={() => setFenster({ art: 'einsatz', start: { datum: kopfTag } })}>
            Einsatz planen
          </Button>
        }
        mehr={
          menue.length > 0 ? <RowMenu about="Einsatzplanung" items={menue} /> : undefined
        }
      />

      {/*
        FEHLEN ABWESENHEITEN ODER BETRIEBSURLAUB, ist „frei“ keine Auskunft
        (V10): der Hinweis bleibt mit „Erneut versuchen“ stehen, bis sie da
        sind; andere Teilfehler wie bisher ohne.
      */}
      {d.abwesenheitFehler && <TeilFehler was={d.abwesenheitFehler} onRetry={d.abwesenheitenNeuLaden} />}
      {d.nebenFehler && d.nebenFehler !== d.abwesenheitFehler && <TeilFehler was={d.nebenFehler} />}
      {ohneEinsatz.fehler && d.nebenFehler !== 'Die Baustellen' && <TeilFehler was="„Noch einzuplanen“" />}
      {material.fehler && <TeilFehler was="Die Materialbereitschaft" />}
      {d.error && <ErrorState message={d.error} />}

      <div className="planung-steuerung">
        {/*
          EINE ZEILE, AUCH AUF 390 px: Pfeile ohne Rahmen, dazwischen groß
          „Diese Woche“ (E74, 10.11.2026). Zurück zu heute ist
          der kleine Petrol-Kreis mit dem Kalender — für sich am rechten Rand,
          nicht als dritter Pfeil: das Wort „Diese Woche“ als gerahmter Knopf
          drückte am Telefon Titel und Pfeile zusammen und brach in zwei Zeilen.
          Er steht nur, wo man nicht schon dort ist; der Name bleibt für
          Vorlesehilfe und Hinweis.
        */}
        <div className="planung-woche">
          <IconButton label={`${einheit} zurück`} onClick={() => blaettern(-1)}>
            <Icon name="zurueck" size={22} />
          </IconButton>
          <div className="planung-titelblock">
            <h2 className="planung-titel">{kopf.titel}</h2>
            {/* Die Woche steht mit KW und Datum in der Ortszeile (V11); beim Monat bleibt klein das Jahr. */}
            {ansicht === 'monat' && <p className="planung-kw">{kopf.klein}</p>}
          </div>
          <IconButton label={`${einheit} vor`} onClick={() => blaettern(1)}>
            <Icon name="weiter" size={22} />
          </IconButton>
          {!jetzt && (
            <IconButton
              rund="kontur"
              className="planung-heute"
              label={ansicht === 'monat' ? 'Zurück zu diesem Monat' : 'Zurück zu dieser Woche'}
              onClick={() => {
                setMontag(montagDer(heute));
                setMonat({ jahr: Number(heute.slice(0, 4)), monat: Number(heute.slice(5, 7)) - 1 });
                if (wocheAusAdresse || tagAusAdresse) aendereAdresse({ woche: null, tag: null });
              }}
            >
              <Icon name="heute" size={20} />
            </IconButton>
          )}
        </div>
        {/* Beim Zeitraum, nicht neben „Woche | Monat | Tag“ (D4-B6). Am Handy steht die Tagesliste — dort kein Umschalter (Auftrag 4.7). */}
        <div className="planung-sicht">
          <Segmente
            name="Sicht"
            werte={[{ wert: 'personen', text: 'Personen' }, { wert: 'baustellen', text: 'Baustellen' }]}
            wert={sicht}
            onChange={(s) => aendereAdresse({ sicht: s === 'baustellen' ? 'baustellen' : null })}
          />
        </div>
        <div className="planung-wahl">
          {/* Zuletzt, ganz rechts — an derselben Stelle wie in „Tag“ (Runde 5, G9). */}
          <AnsichtWahl ansicht={ansicht} onWocheMonat={zeitraumWechseln} />
        </div>
      </div>

      {!d.geladen || !ohneEinsatz.bereit ? (
        <Card buendig>
          <SkeletonList rows={6} />
        </Card>
      ) : d.gruppen.length === 0 ? (
        <Card buendig>
          {/*
            NIEMAND IM AUSSENDIENST ist keine leere Woche, sondern eine
            fehlende Voraussetzung (Planlinie, Leerzustände): die kleine
            Einrichtungszeichnung neben dem Satz. Kam die Belegschaft gar
            nicht an (der Betrieb hat immer mindestens den, der hier
            schaut), steht oben der Fehler — dann ohne Zeichnung, ein
            Ladefehler ist nie „leer“.
          */}
          {d.users.length === 0 ? (
            <EmptyState>
              Keine aktiven Mitarbeiter im Außendienst. Ohne sie gibt es nichts einzuteilen.
            </EmptyState>
          ) : (
            <div className="planung-einrichtung" role="note">
              <LotZeichnung motiv="einrichtung" art="hinweis" />
              <p>Keine aktiven Mitarbeiter im Außendienst. Ohne sie gibt es nichts einzuteilen.</p>
            </div>
          )}
        </Card>
      ) : ansicht === 'monat' ? (
        <MonatsAnsicht
          tage={tage}
          heute={heute}
          gruppen={d.gruppen}
          zu={zuGruppen}
          onGruppe={(g) => setZuGruppen((alt) => umschalten(alt, g))}
          brett={d.brett}
          zuFuer={d.zuFuer}
          einsaetze={d.einsaetze}
          projects={d.projects}
          urlaube={d.urlaube}
          staff={d.staff}
          onTag={zurWoche}
          sicht={sicht}
          termine={d.termine}
          zuAm={d.zuAm}
          onEinsatz={grund.onEinsatz}
          onTermin={grund.onTermin}
          onTerminNeu={darf ? (tag) => setFenster({ art: 'termin', termin: null, datum: tag }) : undefined}
          onZurWoche={zurWoche}
        />
      ) : (
        <>
          {/*
            NOCH EINZUPLANEN ALS HINWEISZEILE (Auftrag 4.1): die Ablage rechts
            nahm dem Raster ein Viertel der Breite. Dieselbe Liste steht im
            Seitenfenster; sind alle eingeplant, entfällt die Zeile.
          */}
          {(ohneEinsatz.gesamt > 0 || ohneEinsatz.haelt > 0) && (
            // Am Schreibtisch steht die Ablage neben dem Raster (E88) — dort entfällt die Zeile.
            <div className={ablage ? 'planung-hinweiszeile lg:hidden' : 'planung-hinweiszeile'}>
              <p className="hinweis-text">
                {/* Solange die Zahl dieser Woche kommt, steht keine da — die der vorigen wäre falsch. */}
                {ohneEinsatz.haelt
                  ? 'Laufende Baustellen'
                  : ohneEinsatz.gesamt === 1 ? '1 laufende Baustelle' : `${ohneEinsatz.gesamt} laufende Baustellen`} ohne
                Einsatz in dieser Woche
                {/*
                  DIE NAMEN ERST AB DEM TABLET (Auftrag 25.10.2026): am Handy
                  machten drei Baustellen samt Nummer die Zeile fünf Zeilen
                  hoch. Dort stehen sie einen Tipp weiter im Seitenfenster.
                */}
                <span className="hidden md:inline">
                  {ohneEinsatz.haelt ? ' …' : `: ${ohneEinsatz.erste.slice(0, HINWEIS_NAMEN).map(mitNummer).join(', ')}`}
                  {ohneEinsatz.gesamt > HINWEIS_NAMEN ? ` und ${ohneEinsatz.gesamt - HINWEIS_NAMEN} weitere` : ''}
                </span>
              </p>
              {/* Normale Größe: am Handy steht der Knopf frei unter dem Satz (E72, R3). */}
              <Button variant="secondary" onClick={() => { ohneEinsatz.setSuche(''); setFenster({ art: 'noch' }); }}>
                Noch einzuplanen …
              </Button>
            </div>
          )}
          <div className={ablage ? 'planung-mit-ablage' : undefined}>
          <Card buendig>
            {sicht === 'baustellen' ? (
              <BaustellenWoche g={grund} staff={d.staff} brett={d.brett} projects={d.projects} termine={d.termine} />
            ) : (
              <PersonenWoche
                g={grund}
                gruppen={d.gruppen}
                zu={zuGruppen}
                onGruppe={(g) => setZuGruppen((alt) => umschalten(alt, g))}
                brett={d.brett}
                zuFuer={d.zuFuer}
                infoFuer={infoFuer}
              />
            )}
            <div className="md:hidden">
              <HandyWoche
                tage={tage}
                heute={heute}
                gewaehlt={handyTag}
                onWahl={setHandyWahl}
                gruppen={d.gruppen}
                brett={d.brett}
                proTag={d.proTag}
                zuAm={d.zuAm}
                zuFuer={d.zuFuer}
                einsaetze={d.einsaetze}
                termineAm={d.termineAm}
                infoFuer={infoFuer}
                darf={darf}
                onTag={grund.onTag}
                onEinsatz={grund.onEinsatz}
                onTermin={grund.onTermin}
                onTerminNeu={(tag) => setFenster({ art: 'termin', termin: null, datum: tag })}
                aktionen={aktionen}
                abwesenheitUnklar={d.abwesenheitUnklar}
              />
            </div>
          </Card>
          {ablage && (
            <PlanungsAblage
              stand={ohneEinsatz}
              griff={griff}
              name={baustellenName}
              mitNummer={mitNummer}
              uid={user.uid}
              onEinplanen={(p) => setFenster({ art: 'einsatz', start: { datum: naechsterArbeitstag(tage, heute), projectNumber: p.projectNumber } })}
            />
          )}
          </div>
        </>
      )}

      {fenster?.art === 'kalender' && (
        <BottomSheet open onClose={() => setFenster(null)} label="Im eigenen Kalender" auchBreit titel="Im eigenen Kalender">
          <KalenderAboKarte userId={user.uid} art="gesamt" imFenster />
        </BottomSheet>
      )}

      {fenster?.art === 'einsatz' && (
        <EinsatzFenster
          key={`${fenster.start.datum}|${fenster.start.projectNumber ?? ''}|${fenster.start.person ?? ''}`}
          start={fenster.start}
          tage={tage}
          einsaetze={d.einsaetze}
          users={d.users}
          staff={d.staff}
          projects={d.projects}
          onProjekt={d.projektDazu}
          urlaube={d.urlaube}
          betriebsurlaube={d.betriebsurlaube}
          termine={d.termine}
          onNachsehen={d.nachsehen}
          onErsetzen={darfUmplanen ? setErsetzen : undefined}
          onClose={() => setFenster(null)}
          onTagAnsehen={(datum, projectNumber) => setFenster({ art: 'tag', datum, projectNumber })}
          aktionen={darfUmplanen ? {
            onVerschieben: (einsaetze, kopierenNach) => { setFenster(null); setVerschieben({ einsaetze, titel: titelVon(einsaetze[0]), kopierenNach }); },
            onKopieren: (a, nach) => { setFenster(null); void umplanen(a, titelVon(a), nach, a.userId, true); },
            onEntfernen: (einsaetze) => { setFenster(null); setEntfernen({ a: einsaetze[0], titel: titelVon(einsaetze[0]), auswahl: einsaetze }); },
          } : undefined}
        />
      )}
      {fenster?.art === 'tag' && (
        <TagFenster
          key={fenster.datum}
          datum={fenster.datum}
          stand={d.proTag.get(fenster.datum)}
          termine={termineDes(fenster.datum)}
          einsaetze={d.einsaetze}
          abwesenheiten={d.urlaube}
          projects={d.projects}
          users={d.users}
          staff={d.staff}
          brett={d.brett}
          zu={d.zuAm.get(fenster.datum)}
          darf={darf}
          onClose={() => setFenster(null)}
          onTermin={grund.onTermin}
          onTerminNeu={(datum) => setFenster({ art: 'termin', termin: null, datum })}
          onEinsatz={grund.onEinsatz}
          onInTag={() => zurTagesplanung(fenster.datum, fenster.projectNumber)}
          materialFuer={(nummer) => lageFuer(fenster.datum, nummer)}
          materialTag={material.fehler ? MATERIAL_FEHLER : tagZusammenfassen(material.lagenAm(fenster.datum))}
          abwesenheitUnklar={d.abwesenheitUnklar}
        />
      )}
      {fenster?.art === 'termin' && (
        <TerminFenster
          key={fenster.termin?.id ?? `neu-${fenster.datum}`}
          termin={fenster.termin}
          vorgabe={{ bezug: 'frei', datum: fenster.datum }}
          personen={d.users}
          onClose={() => setFenster(null)}
          onGeaendert={d.termineNeuLaden}
        />
      )}
      {fenster?.art === 'noch' && (
        <BottomSheet open onClose={() => setFenster(null)} label="Noch einzuplanen" auchBreit titel="Noch einzuplanen">
          <p className="fenster-ueber"><Angaben teile={['Laufende Baustellen ohne Einsatz', kopf.titel]} /></p>
          {ohneEinsatz.haelt ? (
            <SkeletonList rows={6} />
          ) : ohneEinsatz.gesamt === 0 ? (
            <EmptyState>Jede laufende Baustelle hat diese Woche einen Einsatz.</EmptyState>
          ) : (
            <>
              <List>
                {ohneEinsatz.zeilen.map((p) => (
                  <ListRow
                    key={p.projectNumber}
                    title={baustellenName(p)}
                    nummer={p.customerName ? p.projectNumber : undefined}
                    // Mit der Baustelle und dem nächsten Arbeitstag der Woche ab heute.
                    onOeffnen={() =>
                      setFenster({
                        art: 'einsatz',
                        start: { datum: naechsterArbeitstag(tage, heute), projectNumber: p.projectNumber },
                      })
                    }
                  />
                ))}
              </List>
              <MehrAnzeigen
                anzahl={Math.max(0, ohneEinsatz.treffer - ohneEinsatz.zeilen.length)}
                onClick={ohneEinsatz.mehr}
              />
            </>
          )}
        </BottomSheet>
      )}
      {verschieben && (
        <VerschiebenFenster
          key={verschieben.einsaetze[0].id}
          einsaetze={verschieben.einsaetze}
          kopierenNach={verschieben.kopierenNach}
          titel={verschieben.titel}
          personen={d.staff.filter((u) => !d.nichtEinplanbar.has(u.uid))}
          abgeschlossen={istAbgeschlossen(d.projects, verschieben.einsaetze[0].projectNumber)}
          onUmplanen={(a, tag, person, kopieren) => umplanen(a, verschieben.titel, tag, person, kopieren)}
          onClose={() => setVerschieben(null)}
        />
      )}
      {ersetzen && (
        <ErsatzFenster
          key={ersetzen.id}
          einsatz={ersetzen}
          titel={titelVon(ersetzen)}
          fehlt={{
            name: nameVon(ersetzen.userId),
            person: d.users.find((u) => u.uid === ersetzen.userId),
            grund: d.brett.get(ersetzen.userId)?.get(ersetzen.date)?.abwesendText ?? null,
          }}
          freie={freieAm(ersetzen.date)}
          weitere={d.einsaetze
            .filter((x) => x.userId === ersetzen.userId && x.projectNumber === ersetzen.projectNumber
              && x.date > ersetzen.date && d.brett.get(x.userId)?.get(x.date)?.imUrlaub)
            .sort((x, y) => x.date.localeCompare(y.date))
            .map((x) => ({ einsatz: x, frei: (uid) => !!d.proTag.get(x.date)?.freiIds.includes(uid) }))}
          onClose={() => setErsetzen(null)}
        />
      )}
      <ConfirmDialog
        open={!!entfernen}
        title="Einsatz entfernen?"
        message={entfernen ? <EinsatzAngaben baustelle={entfernen.titel} person={nameVon(entfernen.a.userId)} tag={tagLang(entfernen.a.date)} /> : undefined}
        confirmLabel="Entfernen"
        gesperrt={(!!ruestFrage && !ruestFrage.wahl) || (!!entfernen && !folgetageGueltig(entfernen.a.date, entfernenFolge))}
        onCancel={() => setEntfernen(null)}
        onConfirm={async () => {
          if (!entfernen) return;
          const { a, titel } = entfernen;
          try {
            // Erst fragen lassen: ist es der Letzte und hängt eine Rüstliste daran, kommt die Frage (P2).
            const r = await einsatzEntfernen(a.id, ruestFrage?.wahl ?? 'fragen');
            // V13: dieselbe Person auf derselben Baustelle auch an den folgenden Tagen.
            let folge = '';
            if (entfernenFolge.an) {
              try {
                folge = entferntBericht(await einsatzFolgetageEntfernen(
                  tagDanach(a.date), entfernenFolge.bis, a.projectNumber, a.userId,
                  ruestFrage?.wahl === 'aufloesen' ? 'aufloesen' : 'behalten',
                ));
              } catch (e) {
                folge = ` · an den folgenden Tagen nicht entfernt: ${grundAus(e, 'unbekannter Fehler')}`;
              }
            }
            toast.success(`${titel} entfernt: ${nameVon(a.userId)}, ${tagLang(a.date)}${entferntText(r)}${folge}`);
            setEntfernen(null);
          } catch (e) {
            if (e instanceof RuestlisteFrage) {
              setRuestFrage({ frage: e, wahl: null });
              return;
            }
            toast.error(grundAus(e, 'Der Einsatz ließ sich nicht entfernen.'));
          }
        }}
      >
        {entfernen && entfernen.auswahl && entfernen.auswahl.length > 1 && (
          <SelectField
            id="entfernen-wessen" label="Einsatz von" value={entfernen.a.id}
            onChange={(e) => setEntfernen((alt) => alt && { ...alt, a: alt.auswahl!.find((a) => a.id === e.target.value) ?? alt.a })}
          >
            {entfernen.auswahl.map((a) => <option key={a.id} value={a.id}>{nameVon(a.userId)}</option>)}
          </SelectField>
        )}
        {entfernen && (
          <FolgetageWahl id="entfernen-folge" tag={entfernen.a.date} stand={entfernenFolge} onStand={setEntfernenFolge} />
        )}
        {ruestFrage && (
          <RuestlisteWahl
            name="entfernen-ruestliste"
            frage={ruestFrage.frage}
            wahl={ruestFrage.wahl}
            onWahl={(w) => setRuestFrage((f) => (f ? { ...f, wahl: w } : f))}
          />
        )}
      </ConfirmDialog>
      {/*
        Was gezogen wird, wandert mit dem Zeiger — mit Alt steht „kopieren“
        dabei. Über `transform` statt `left`/`top` (V10, Motion): so gleitet
        er beim Ablegen ohne Layoutrechnung in die Zelle.
      */}
      {schatten && (
        <div
          className="zieh-schatten"
          aria-hidden="true"
          data-landet={schatten.landet ? '' : undefined}
          style={{ transform: `translate(${schatten.x + 12}px, ${schatten.y + 12}px)` }}
        >
          <span className="e-titel">{schatten.last.titel}</span>
          {schatten.kopieren && <span className="e-zeile">kopieren</span>}
        </div>
      )}
    </div>
  );
}

const baustellenName = (p: Pick<Project, 'customerName' | 'projectNumber'>) => p.customerName ?? p.projectNumber;

/** „CT Bau GmbH · Bad (PR-2026-0193)“ — zwei Baustellen desselben Kunden sind sonst nicht zu unterscheiden (Runde 5, G3; Kurzbezeichnung seit C3, E91). */
const mitNummer = (p: Pick<Project, 'customerName' | 'projectNumber' | 'bezeichnung'>) => baustelleInAuswahl(p);

function umschalten(alt: Set<string>, name: string): Set<string> {
  const neu = new Set(alt);
  if (neu.has(name)) neu.delete(name);
  else neu.add(name);
  return neu;
}
