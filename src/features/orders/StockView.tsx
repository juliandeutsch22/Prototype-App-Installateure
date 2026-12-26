import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Fensteraktionen from '@/components/Fensteraktionen';
import { istKnapp, knappGrenze, knappRegelText } from './lagerartikel';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import RowMenu from '@/components/RowMenu';
import { useAuth } from '@/app/AuthContext';
import { canProcessOrders, darfKatalogEinspielen } from '@/lib/permissions';
import { useModul } from '@/lib/useModule';
import {
  katalogAnzahl,
  katalogBeobachten,
  katalogSeite,
  lagerListe,
  lagerBeobachten,
  nummernTreffer,
  NUMMER_AB,
  kommissionsartikelImLager,
  type LagerListe,
  type LagerZeile,
} from '@/lib/db/materials';
import ConfirmDialog from '@/components/ConfirmDialog';
import { grundAus } from '@/lib/fehlerGrund';
import { menge as fmtMenge } from '@/lib/menge';
import { bestandBeobachten, bestandDesArtikels } from '@/lib/db/lagerorte';
import type { WithId } from '@/lib/db/core';
import type { Material } from '@/types';
import { gefundenUeberText, type MitNummer } from '@/lib/katalogTreffer';
import Card from '@/components/Card';
import Button from '@/components/Button';
import { Warnung } from '@/components/Badge';
import Metric, { MetricRow } from '@/components/Metric';
import PageHeader from '@/components/PageHeader';
import FahrzeugAuffuellen from './FahrzeugAuffuellen';
import BottomSheet from '@/components/BottomSheet';
import { List, ListRow } from '@/components/ListRow';
import { Messlatte } from '@/components/Lotwege';
import { InputField } from '@/components/Field';
import { Listenleiste, MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import { useToast } from '@/components/Toast';
import { scheinVerbrauchOffen } from '@/lib/db/workSheets';
import { ZIEL } from '@/features/dashboard/start/ziele';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import MaterialCatalog from './MaterialCatalog';
import { Bewegungsverlauf, InventurDialog, OrtWahl, UmlagernDialog, WareneingangDialog } from './LagerDialoge';
import { eingangVorbereiten, type EingangsAngebot } from './wareneingang';
import LagerorteFenster from './LagerorteFenster';
import Zaehllisten from './Zaehllisten';
import { useLagerorte } from './useLagerorte';
import { HAUPTLAGER, ortNameVon, ortReihenfolge, weitereOrte } from './lagerorte';

/*
  Der Katalogimport wird erst beim Öffnen geladen. Er bringt den
  DATANORM-Leser mit, und den braucht niemand, der nur den Bestand nachsieht.
*/
const KatalogImport = lazy(() => import('@/features/materials/KatalogImport'));
const OffeneLieferantenartikel = lazy(() => import('@/features/materials/OffeneLieferantenartikel'));

type Tab = 'bestand' | 'katalog' | 'inventur' | 'import' | 'zuordnen';
/** Der Filter des Bestands — „knapp“ schliesst „fehlt“ ein, wie auf der Startseite. */
type Filter = 'alle' | 'knapp' | 'fehlt' | 'reserviert';

const darfEinspielenFuer = (user: Parameters<typeof darfKatalogEinspielen>[0] | null | undefined) =>
  user ? darfKatalogEinspielen(user) : false;

/** Gruppen höchstens 20 Zeilen (Regel 4) — auch die Artikelwahl. */
const JE_SEITE = 20;

/**
 * Lager — eigener Bereich statt versteckter vierter Reiter unter
 * „Bestellungen".
 *
 * Dort hat ihn niemand vermutet, und das ist kein Wunder: Wer Bestand
 * pflegen will, sucht nicht unter Bestellungen. Der Katalog ist derselbe
 * geblieben; neu ist die Bestandsansicht davor, die zeigt, was knapp wird
 * und wie viel bereits für offene Anforderungen reserviert ist.
 */
export default function StockView() {
  const { user, company, einblick } = useAuth();
  /** „Knapp ohne Mindestmenge“ des Betriebs (M-15); `null`: aus. */
  const grenze = knappGrenze(company);
  const toast = useToast();
  /*
    DER REITER STEHT IN DER ADRESSE (Testbericht 30.09.2026, G8): „Zurück“,
    Neuladen und ein geteilter Link landen auf demselben Reiter. Vorher
    blieb die Adresse /lager, und ein Neuladen im Katalog sprang auf den
    Bestand zurück. Ein unbekannter oder nicht erlaubter Wert gilt als Bestand.
  */
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const gewuenscht = params.get('reiter');
  /*
    OFFENE LIEFERANTENARTIKEL (M03a): wie das Einspielen nur für wen
    Kataloge einspielt, und nur mit dem Modul „Kataloge mehrerer
    Großhändler“.
  */
  const zuordnenAn = useModul('material.katalogversionen');
  const tab: Tab = gewuenscht === 'katalog' || gewuenscht === 'inventur'
    || (gewuenscht === 'import' && darfEinspielenFuer(user))
    || (gewuenscht === 'zuordnen' && darfEinspielenFuer(user) && zuordnenAn)
    ? gewuenscht
    : 'bestand';
  const setTab = (t: Tab) => {
    const neu = new URLSearchParams(params);
    if (t === 'bestand') neu.delete('reiter');
    else neu.set('reiter', t);
    setParams(neu);
  };
  // Die Leitung — oder die Verwaltung mit Freigabe „Katalog einspielen“ (M37).
  const darfEinspielen = user ? darfKatalogEinspielen(user) : false;
  /*
    DIE LAGERLISTE KOMMT AUS DER DATENBANK (`lager_liste`, Durchsicht
    15.11.2026, Budget B3): die gezeigte Seite und die Zahlen über alle
    Lagerartikel — gesucht, gefiltert, nach dem Freien sortiert und gezählt
    nach denselben Regeln wie bisher hier. Vorher kam jeder Lagerartikel samt
    seinem Freien in den Browser (gewachsener Bestand: 2.000 und 1.000
    Zeilen), um 20 davon zu zeigen. `null`: noch nicht da.
  */
  const [liste, setListe] = useState<LagerListe | null>(null);
  /** Für welchen Ort die Liste gefragt war (leer = Hauptlager) — beim Wechsel steht bis zur Antwort ein Platzhalter. */
  const [listeOrt, setListeOrt] = useState('');
  const [error, setError] = useState<string | null>(null);
  /**
   * Eine Runde weiter, wenn sich im Lager etwas geändert hat (Artikel,
   * Anforderungen, eine eigene Buchung) oder nach „Erneut versuchen“: die
   * Liste fragt dann neu.
   */
  const [runde, setRunde] = useState(0);
  const [search, setSearch] = useState('');
  /*
    DER FILTER STEHT IN DER ADRESSE (Regel 7.5). „knapp“ kam schon vorher von
    der Startseite (`/lager?filter=knapp`, Nachtest 01.10.2026) und stand als
    Hinweiszeile über der Liste; jetzt ist er eines der drei Segmente.
  */
  /*
    DER LAGERORT STEHT IN DER ADRESSE (M04a), wie Reiter und Filter: leer =
    Hauptlager, die Ansicht wie bisher. Ein weiterer Ort zeigt, was dort
    liegt — ohne Reservierung, frei ist dort, was liegt.
  */
  const lo = useLagerorte();
  const ortWert = params.get('ort') ?? HAUPTLAGER;
  const weitere = useMemo(() => weitereOrte(lo.orte), [lo.orte]);
  const ort = weitere.some((o) => o.id === ortWert) ? ortWert : HAUPTLAGER;
  const ortFahrzeug = weitere.find((o) => o.id === ort && o.art === 'fahrzeug');
  const setOrt = (o: string) => {
    const neu = new URLSearchParams(params);
    if (o) neu.set('ort', o);
    else neu.delete('ort');
    setParams(neu, { replace: true });
  };
  const filterWert = params.get('filter');
  // „reserviert“ (M-13) kommt über die Kennzahl im Seitenkopf.
  const filter: Filter = filterWert === 'knapp' || filterWert === 'fehlt' || filterWert === 'reserviert' ? filterWert : 'alle';
  const setFilter = (f: Filter) => {
    const neu = new URLSearchParams(params);
    if (f === 'alle') neu.delete('filter');
    else neu.set('filter', f);
    setParams(neu, { replace: true });
  };
  /**
   * Welcher Artikel im Katalog geöffnet werden soll.
   *
   * AUS DEM BETRIEB: im Lager gab es nur den Wareneingang. Alles andere —
   * eine falsche Bezeichnung, eine vertauschte Artikelnummer, ein Bestand,
   * der nach der Inventur nicht stimmt — ging nur über den Katalogreiter, wo
   * man den Artikel erneut suchen musste. Die Bearbeitung liegt weiterhin
   * dort (sie ist dieselbe und soll es bleiben), aber der Weg dorthin führt
   * jetzt direkt aus dem Artikel.
   */
  const [zuBearbeiten, setZuBearbeiten] = useState<WithId<Material> | null>(null);
  const [gezeigt, setGezeigt] = useState(JE_SEITE);

  /*
    DER LETZTE STAND (Stufe 3, `lib/zwischenspeicher.ts`): Liste und Zahl des
    Katalogs stehen beim zweiten Besuch sofort da; frisch geholt wird im
    Hintergrund. Gemerkt wird nur die Liste ohne Suche, Filter und Ort, so wie
    sie beim Öffnen steht.
  */
  const { anfang, merken } = useGemerkt<{ liste: LagerListe; imKatalog: number }>(
    user ? schluessel('lagerStand', user) : null,
  );
  const listeJetzt = liste ?? anfang?.liste ?? null;

  /*
    AUCH ÜBER DIE NUMMER EINES GROSSHÄNDLERS (M03a): die Nummern der
    zugeordneten Großhändler und die EAN kennt eine eigene Suche. Sie nennt
    die passenden Artikel (ab drei Zeichen, kurz nach dem letzten
    Tastendruck), und die Lagerliste nimmt sie dazu.
  */
  const [ueberNummer, setUeberNummer] = useState<{ fuer: string; ids: Set<string> }>({ fuer: '', ids: new Set() });
  useEffect(() => {
    const q = search.trim();
    if (q.length < NUMMER_AB) return;
    let weg = false;
    const t = setTimeout(() => {
      void nummernTreffer(q).then((treffer) => {
        if (!weg) setUeberNummer({ fuer: q, ids: new Set(treffer.keys()) });
      });
    }, 250);
    return () => {
      weg = true;
      clearTimeout(t);
    };
  }, [search]);
  const begriff = search.trim();
  const nummernIds = ueberNummer.fuer === begriff ? [...ueberNummer.ids].sort().join(',') : '';

  useEffect(() => {
    if (!user) return;
    try {
      return lagerBeobachten(user.companyId, () => setRunde((n) => n + 1));
    } catch {
      // Ohne Meldeweg steht die Liste trotzdem; sie fragt nach eigenen Buchungen neu.
      return undefined;
    }
  }, [user]);

  /*
    BESTAND AN WEITEREN ORTEN (M04a): live — bucht jemand (eine Umlagerung,
    ein Haken aus dem Fahrzeug), holt die Ansicht neu. Nur mit der Fähigkeit.
  */
  const [ortStand, setOrtStand] = useState(0);
  useEffect(() => {
    if (!user || !lo.an) return;
    try {
      return bestandBeobachten(user.companyId, () => setOrtStand((n) => n + 1));
    } catch {
      // Ohne Meldeweg steht der Bestand trotzdem; er wird nach eigenen Buchungen neu geholt.
      return undefined;
    }
  }, [user, lo.an]);

  /*
    DIE GEZEIGTE SEITE: Suche (samt Treffern über Nummern), Filter, am
    weiteren Ort dessen Bestand nach Namen, so viele Zeilen wie gezeigt.
    Getippt wird kurz abgewartet; eine Antwort zu einem älteren Begriff wird
    verworfen. Neu gefragt wird bei jeder Runde und an einem weiteren Ort bei
    jeder Buchung dort.
  */
  const imOrtStand = ort ? ortStand : 0;
  useEffect(() => {
    if (!user) return;
    let weg = false;
    const t = setTimeout(() => {
      lagerListe({
        begriff,
        treffer: nummernIds ? nummernIds.split(',') : [],
        filter: ort ? 'alle' : filter,
        reihenfolge: ort ? 'name' : 'frei',
        anzahl: gezeigt,
        grenze,
        ort: ort || null,
      })
        .then((l) => {
          if (weg) return;
          setListe(l);
          setListeOrt(ort);
          setError(null);
          if (!begriff && !ort && filter === 'alle' && gezeigt === JE_SEITE) merken({ liste: l });
        })
        .catch((e: unknown) => { if (!weg) setError(grundAus(e, 'Der Bestand konnte nicht geladen werden.')); });
    }, begriff ? 200 : 0);
    return () => {
      weg = true;
      clearTimeout(t);
    };
  }, [user, begriff, nummernIds, filter, ort, gezeigt, runde, imOrtStand, merken, grenze]);
  function neuVersuchen() {
    setError(null);
    setRunde((n) => n + 1);
  }
  /** Die Liste steht (gemerkt oder frisch) — oder ihr Fehler. */
  const bestandBereit = listeJetzt !== null || error !== null;
  /** Die Zeilen gelten für den gewählten Ort: am weiteren Ort tragen sie dessen Menge. */
  const zeilenGelten = liste ? listeOrt === ort : !ort && listeJetzt !== null;
  const zeilen: LagerZeile[] = zeilenGelten ? listeJetzt?.zeilen ?? [] : [];
  const lowCount = listeJetzt?.knapp ?? 0;
  const fehltCount = listeJetzt?.fehlt ?? 0;
  const reserviertArtikel = listeJetzt ? listeJetzt.reserviertArtikel : null;
  const imLagerZahl = listeJetzt?.imLager ?? 0;

  /*
    DIE GRÖSSE DES KATALOGS — gezählt, nicht geholt (18.10.2026). Sie steht
    nur im Hinweis „von N im Katalog“ und unterscheidet „Katalog leer“ von
    „nichts im Lager geführt“. Neu gezählt, sobald sich im Katalog etwas
    ändert; gemerkt wie die Liste, damit sie beim zweiten Besuch gleich
    dasteht.
  */
  /** Wie viele Artikel der Katalog hat; `null` = nicht bekannt. */
  const [imKatalog, setImKatalog] = useState<number | null>(() => anfang?.imKatalog ?? null);
  /** Die Zahl ist da (gemerkt oder frisch gezählt) oder die Zählung scheiterte — erst dann steht die Kennzahl samt Hinweis. */
  const [gezaehlt, setGezaehlt] = useState(() => anfang?.imKatalog !== undefined);
  useEffect(() => {
    if (!user) return;
    let weg = false;
    const zaehlen = () => {
      katalogAnzahl(user.companyId)
        .then((n) => {
          if (weg) return;
          setImKatalog(n);
          merken({ imKatalog: n });
        })
        // Ohne die Zahl fehlt nur der Hinweis; der Bestand steht.
        .catch(() => undefined)
        .finally(() => { if (!weg) setGezaehlt(true); });
    };
    zaehlen();
    const stopp = katalogBeobachten(user.companyId, zaehlen);
    return () => {
      weg = true;
      stopp();
    };
  }, [user, merken]);

  /*
    VERBRAUCH OFFEN (M-6, Paket 25) — die Zahl über alle Scheine, mit dem
    Schritt dorthin. Im Einblick des Supports nicht: er bucht nichts.
  */
  const scheineAn = useModul('scheine') && !einblick;
  const [verbrauchOffen, setVerbrauchOffen] = useState<number | 'fehler' | null>(null);
  useEffect(() => {
    if (!scheineAn) return;
    let weg = false;
    scheinVerbrauchOffen(0, 0)
      .then((s) => { if (!weg) setVerbrauchOffen(s.anzahl); })
      .catch(() => { if (!weg) setVerbrauchOffen('fehler'); });
    return () => { weg = true; };
  }, [scheineAn, runde]);

  /*
    DER WARENEINGANG FRAGT IN EINEM DIALOG DER APP, nicht über
    `window.prompt` (Prüflauf 24.09.2026, F7) — seit dem Testbericht vom
    30.09.2026 (M29) mit Lieferant, Lieferschein und Bestellbezug. Dazu die
    Inventur mit Grund und das Bewegungsprotokoll je Artikel (M28): der
    Bestand ändert sich nur noch über Bewegungen.
  */
  const [eingang, setEingang] = useState<{ artikel: WithId<Material>; angebot: EingangsAngebot } | null>(null);
  /*
    DER WARENEINGANG ÖFFNET MIT SEINEM INHALT (25.12.2026): Großhändler und
    offene Bestellungen werden vorher geholt, solange sagt es der Knopf oder
    die Zeile der Wahl. Es zählt der letzte Tipp; wer das Fenster darunter
    inzwischen schließt, bekommt den Dialog nicht nachgereicht.
  */
  const [eingangHolt, setEingangHolt] = useState<string | null>(null);
  /** Zählt die Wege, die erst laden und dann ein Fenster öffnen: nur der letzte darf es noch — sonst stünden zwei offen. */
  const oeffnenZug = useRef(0);
  const oeffnenAbbrechen = () => {
    oeffnenZug.current += 1;
    setEingangHolt(null);
    return oeffnenZug.current;
  };
  async function eingangOeffnen(m: WithId<Material>) {
    if (!user) return;
    const zug = oeffnenAbbrechen();
    setEingangHolt(m.id);
    const angebot = await eingangVorbereiten(user.companyId, m.id);
    if (oeffnenZug.current !== zug) return;
    setEingangHolt(null);
    setWahl(null);
    setEingang({ artikel: m, angebot });
  }
  const [inventur, setInventur] = useState<WithId<Material> | null>(null);
  /** Umlagern (M04a) — der Artikel; Quelle ist der gewählte Ort. */
  const [umlagern, setUmlagern] = useState<WithId<Material> | null>(null);
  const [orteOffen, setOrteOffen] = useState(false);
  /*
    KOMMISSIONSWARE IM LAGER (M6). Bis 16.11.2026 machte jede Lieferung für
    eine Anforderung den Artikel für immer zum Lagerartikel; er stand danach
    mit Bestand null unter „knapp“. Die Datenbank nennt genau die, die nie
    anders ins Lager kamen — die Rückfrage zeigt sie, bevor etwas geschieht.
  */
  const [kommission, setKommission] = useState<Array<{ id: string; name: string }> | null>(null);
  async function kommissionPruefen() {
    try {
      const liste = await kommissionsartikelImLager();
      if (liste.length === 0) toast.success('Kein Artikel kam nur als Kommissionsware ins Lager.');
      else setKommission(liste);
    } catch (e) {
      toast.error(grundAus(e, 'Die Artikel konnten nicht geprüft werden.'));
    }
  }
  /**
   * Was der Artikel im Fenster oder im Dialog an den weiteren Orten hat
   * (Kennung des Ortes → Menge). Inventur und Umlagern öffnen erst mit dieser
   * Zahl: sie fragen nach ihr bzw. schicken sie als erwarteten Stand mit.
   */
  /** Kamen die Mengen der weiteren Orte nicht, wartet der Verlauf nicht länger auf sie. */
  const [orteFehlen, setOrteFehlen] = useState(false);
  const [artikelOrte, setArtikelOrte] = useState<{ id: string; menge: Map<string, number> } | null>(null);
  /** Der Artikel im Seitenfenster — die Kennung, damit Bestand und Zahlen live mitgehen. */
  const [artikelId, setArtikelId] = useState<string | null>(null);
  /** Lädt das Bewegungsprotokoll neu, wenn aus dem Fenster gebucht wurde. */
  const [bewegungStand, setBewegungStand] = useState(0);
  /*
    WARENEINGANG UND INVENTUR AUS DEM SEITENKOPF fragen zuerst nach dem
    Artikel. Eine Lieferung kommt mit dem Lieferschein in der Hand, nicht mit
    der Zeile im Blick — wer sie einbucht, sucht den Artikel, statt die Liste
    nach ihm abzurollen.
  */
  const [wahl, setWahl] = useState<'eingang' | 'inventur' | 'umlagern' | null>(null);
  const [wahlSuche, setWahlSuche] = useState('');
  const [wahlGezeigt, setWahlGezeigt] = useState(JE_SEITE);

  /*
    DER ARTIKEL IM FENSTER — eigens gefragt, nicht aus der gezeigten Seite:
    nach einer Buchung rückt er in der Sortierung weiter und stünde sonst
    nicht mehr da. Bis zur Antwort die Zeile aus der Liste.
  */
  const [artikelFrisch, setArtikelFrisch] = useState<LagerZeile | null>(null);
  useEffect(() => {
    if (!user || !artikelId) {
      setArtikelFrisch(null);
      return;
    }
    let weg = false;
    lagerListe({ nur: [artikelId], anzahl: 1, grenze })
      .then((l) => { if (!weg) setArtikelFrisch(l.zeilen[0] ?? null); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [user, artikelId, runde, grenze]);
  const artikel: LagerZeile | null = !artikelId
    ? null
    : artikelFrisch?.id === artikelId
      ? artikelFrisch
      : zeilen.find((m) => m.id === artikelId) ?? null;

  /*
    DER BESTAND JE ORT DES ARTIKELS IM FENSTER — neu, sobald irgendwo gebucht
    wird. Ohne die Fähigkeit gibt es nur das Hauptlager, und es wird nichts
    geholt.
  */
  const fokus = umlagern?.id ?? inventur?.id ?? artikelId;
  useEffect(() => {
    if (!user || !lo.an || !fokus) return;
    let weg = false;
    setOrteFehlen(false);
    Promise.resolve()
      .then(() => bestandDesArtikels(user.companyId, fokus))
      .then((b) => {
        if (weg) return;
        setArtikelOrte({ id: fokus, menge: new Map(b.map((z) => [z.lagerortId, Number(z.menge)])) });
      })
      .catch(() => { if (!weg) setOrteFehlen(true); });
    return () => { weg = true; };
  }, [user, lo.an, fokus, ortStand]);
  const ortMengen = (id: string): Map<string, number> | null =>
    !lo.an ? new Map() : artikelOrte?.id === id ? artikelOrte.menge : null;

  /*
    INVENTUR UND UMLAGERN ERST MIT DEN ZAHLEN DER ORTE — sonst fragten sie
    nach einem falschen Stand. Ohne weitere Orte gibt es nichts zu holen, und
    beide öffnen wie bisher. Kommen die Zahlen nicht, zählt die Inventur im
    Hauptlager (dessen Zahl am Artikel steht); Umlagern geht dann nicht.
  */
  const [nurHauptlager, setNurHauptlager] = useState(false);
  const mitOrten = async (m: WithId<Material>, weiter: (m: WithId<Material>) => void, ohneZahlenNicht = false) => {
    const zug = oeffnenAbbrechen();
    setNurHauptlager(false);
    if (!lo.mitWeiteren || !user) {
      weiter(m);
      return;
    }
    try {
      const b = await bestandDesArtikels(user.companyId, m.id);
      if (oeffnenZug.current !== zug) return;
      setArtikelOrte({ id: m.id, menge: new Map(b.map((z) => [z.lagerortId, Number(z.menge)])) });
      weiter(m);
    } catch {
      if (oeffnenZug.current !== zug) return;
      if (ohneZahlenNicht) {
        toast.error('Der Bestand an den Lagerorten konnte nicht geladen werden — bitte noch einmal.');
        return;
      }
      setNurHauptlager(true);
      weiter(m);
    }
  };
  /*
    DIE ARTIKELWAHL fragt ihre eigene Seite: nach Namen, so viele wie
    gezeigt — erst, wenn sie offen ist.

    DER WARENEINGANG SUCHT IM GANZEN KATALOG (M-8, Durchsicht 23.11.2026):
    die erste Lieferung eines neuen Lagerartikels fand ihn bis hierher
    nicht, und die Nummer vom Lieferschein (eines Großhändlers, die EAN)
    traf nichts. Jetzt jeder Katalogartikel außer ausgelaufenen, die das
    Lager nicht führt; einer, der noch nicht im Lager steht, ist
    gekennzeichnet — der Eingang führt ihn danach dort. Inventur und
    Umlagern wählen weiter nur Lagerartikel, finden sie aber ebenso über die
    Nummer eines Großhändlers.
  */
  const [zaehllisteNeu, setZaehllisteNeu] = useState(false);
  const [wahlFehler, setWahlFehler] = useState<string | null>(null);
  const [wahlRunde, setWahlRunde] = useState(0);
  const [wahlListe, setWahlListe] = useState<{ zeilen: MitNummer<WithId<Material>>[]; treffer: number; imLager: number | null } | null>(null);
  useEffect(() => {
    if (!user || !wahl) {
      setWahlListe(null);
      setWahlFehler(null);
      return;
    }
    let weg = false;
    const q = wahlSuche.trim();
    const t = setTimeout(() => {
      const holen = wahl === 'eingang'
        ? katalogSeite(user.companyId, q, wahlGezeigt, { fuerEingang: true })
          .then((k) => ({ zeilen: k.zeilen, treffer: k.gesamt, imLager: null }))
        : (q.length >= NUMMER_AB ? nummernTreffer(q).catch(() => new Map()) : Promise.resolve(new Map()))
          .then(async (nummern) => {
            const l = await lagerListe({ begriff: q, treffer: [...nummern.keys()], reihenfolge: 'name', anzahl: wahlGezeigt, grenze });
            // Über eine Nummer gefunden: sie steht dabei, wie im Katalog.
            const zeilen: MitNummer<WithId<Material>>[] = l.zeilen.map((z) => (nummern.has(z.id) ? { ...z, gefundenUeber: nummern.get(z.id) } : z));
            return { zeilen, treffer: l.treffer, imLager: l.imLager };
          });
      holen
        .then((l) => {
          if (weg) return;
          setWahlListe(l);
          setWahlFehler(null);
        })
        .catch((e: unknown) => { if (!weg) setWahlFehler(grundAus(e, wahl === 'eingang' ? 'Der Katalog konnte nicht geladen werden.' : 'Die Lagerartikel konnten nicht geladen werden.')); });
    }, q ? 200 : 0);
    return () => {
      weg = true;
      clearTimeout(t);
    };
  }, [user, wahl, wahlSuche, wahlGezeigt, runde, wahlRunde, grenze]);
  const wahlTreffer = wahlListe?.zeilen ?? [];

  if (!user) return null;

  /* DER ORT IST EIN FILTER DER LISTE (V11) und steht bei der Suche — als Feld über die ganze Breite las er sich wie der Anfang eines Formulars. */
  const ortWahl = lo.mitWeiteren ? (
    <div className="lager-ort">
      <OrtWahl id="lager-ort" label="Ort" alle={lo.orte} wahl={weitere} wert={ort} onChange={(o) => { setOrt(o); setGezeigt(JE_SEITE); }} />
    </div>
  ) : undefined;

  const wahlZeilen = wahlTreffer.map((m) => (
    <li key={m.id}>
      <button
        type="button"
        className="wahl-zeile"
        aria-busy={eingangHolt === m.id || undefined}
        onClick={() => {
          if (wahl === 'eingang') {
            void eingangOeffnen(m);
            return;
          }
          const w = wahl;
          setWahl(null);
          void (w === 'inventur' ? mitOrten(m, setInventur) : mitOrten(m, setUmlagern, true));
        }}
      >
        <span className="min-w-0">
          {m.name}
          {gefundenUeberText(m) && <span className="block text-meta text-ink-muted">{gefundenUeberText(m)}</span>}
          {/* Unter dem Namen, nicht rechts daneben: dort nahm der Satz dem Namen am Handy die ganze Breite, er brach Buchstabe für Buchstabe. */}
          {m.lagerartikel === false && <span className="block text-meta text-ink-muted">Noch nicht im Lager — wird mit dem Eingang geführt</span>}
        </span>
        {eingangHolt === m.id
          ? <span className="wahl-zeile-info">Öffnet …</span>
          : m.lagerartikel !== false && <span className="wahl-zeile-info">{fmtMenge(m.stock ?? 0)} {m.unit ?? 'Stk'}</span>}
      </button>
    </li>
  ));

  const wahlOeffnen = (w: 'eingang' | 'inventur' | 'umlagern') => {
    setWahlSuche('');
    setWahlGezeigt(JE_SEITE);
    setWahl(w);
  };

  return (
    <div className="lager-seite space-y-3 lg:space-y-5">
      <PageHeader
        title={tab === 'katalog' ? 'Katalog' : tab === 'inventur' ? 'Inventur' : 'Lager'}
        subtitle="Bestände führen und den Materialkatalog pflegen"
        hilfe={
          <>
            Der Bestand zeigt je Artikel, was frei ist, und darunter, was im Regal liegt und was davon
            schon für Anforderungen oder Rüstlisten reserviert ist. Ist eine Mindestmenge gesetzt,
            zeigt die Strecke, wie weit das Freie an sie heranreicht: voll heißt genug, rot heißt
            darunter. Eine Zeile öffnet den Artikel mit Kennzahlen,
            Bewegungsprotokoll, Wareneingang und „Bestand berichtigen“. Das Protokoll beginnt mit dem
            30.09.2026; was davor geschah, steht nur im Bestand.
            {' '}„Knapp“ heißt: {knappRegelText(grenze)} — gemeint ist immer das Freie; die Zahl
            stellt die Geschäftsführung unter Einstellungen › Sätze und Kosten ein. „Reserviert“ ist,
            was Anforderungen zugesagt ist oder auf Rüstlisten steht; die Kennzahl zählt die Artikel
            mit Reserviertem.
            {lo.mitWeiteren && (
              <>
                {' '}Mit „Ort“ zeigt die Liste, was an einem weiteren Lager oder in einem Fahrzeug liegt.
                „Auffüllen“ zeigt dort, was auf die Bestückung eines Fahrzeugs fehlt, und lagert es um.
                Reserviert wird nur gegen das Hauptlager; an einem weiteren Ort ist frei, was dort liegt.
                Umlagern bucht beide Orte in einem Zug.
              </>
            )}
          </>
        }
        /*
          Die Hauptaktion gehört zum Reiter: in der Inventur ist es die
          Zählliste, nicht der Wareneingang. Beim Einspielen und Zuordnen
          steht der nächste Schritt im Blatt („… Artikel übernehmen“); der
          Wareneingang bleibt erreichbar, ruft aber nicht genauso laut (D3-13).
        */
        action={tab === 'inventur'
          ? <Button onClick={() => setZaehllisteNeu(true)}>Neue Zählliste</Button>
          : <Button variant={tab === 'import' || tab === 'zuordnen' ? 'secondary' : 'primary'} onClick={() => wahlOeffnen('eingang')}>Wareneingang</Button>}
        /*
          DIE KENNZAHLEN GEHÖREN ZUM BESTAND (D3-T12): über Katalog,
          Zähllisten und Einspielen nahmen sie am Handy das erste Drittel des
          Bildes für Zahlen, die dort niemand braucht. Der Kopf springt
          dadurch nicht: die Reiter stehen seit V11 über ihnen, gleich unter
          dem Titel. „Knapp“ steht auch am Katalog, mit demselben Sprung.
        */
        stand={tab !== 'bestand' ? undefined :
          <MetricRow>
            {/*
              NACH EINEM LADEFEHLER KEINE GLAUBWÜRDIGEN NULLEN (V10, 13.11.2026):
              vorher stand „Im Lager 0 · Knapp 0“ — als sei das Lager leer und
              nichts knapp. Jetzt ein Strich und „nicht geladen“.
            */}
            <Metric
              label="Im Lager"
              value={error ? '—' : imLagerZahl}
              // Mit dem Hinweis zusammen — käme er später, rückte die Zeile darunter nach.
              bereit={bestandBereit && gezaehlt}
              // Katalog und Lager sind getrennt (M30): nicht jeder Katalogartikel liegt im Regal.
              hint={error ? 'nicht geladen' : imKatalog === null ? undefined : `von ${imKatalog} im Katalog`}
            />
            <Metric
              label="Knapp"
              tone={error ? 'default' : lowCount > 0 ? 'warning' : 'success'}
              value={error ? '—' : lowCount}
              bereit={bestandBereit}
              to={!error && lowCount > 0 && filter !== 'knapp' ? '/lager?filter=knapp' : undefined}
            />
            {/*
              ARTIKEL, NICHT MENGEN (M-13): die Summe zählte 4 Stk, 12,5 m und
              0,5 kg zu „17“ zusammen. Jetzt die Zahl der Artikel mit
              Reserviertem und der Sprung auf genau diese. Antwortet eine
              Datenbank ohne die Zahl, steht die Summe wie bisher.
            */}
            <Metric
              label="Reserviert"
              value={error ? '—' : reserviertArtikel ?? fmtMenge(listeJetzt?.reserviert ?? 0)}
              bereit={bestandBereit}
              hint={!error && reserviertArtikel !== null ? 'Artikel' : undefined}
              to={!error && (reserviertArtikel ?? 0) > 0 && filter !== 'reserviert' ? '/lager?filter=reserviert' : undefined}
            />
            {/*
              M-6 (Paket 25): Scheine, bei denen offen ist, woher das Material
              kam — bis dahin ist der Bestand zu hoch.
            */}
            {scheineAn && (
              <Metric
                label="Verbrauch offen"
                value={verbrauchOffen === 'fehler' ? '—' : verbrauchOffen ?? 0}
                bereit={verbrauchOffen !== null}
                tone={typeof verbrauchOffen === 'number' && verbrauchOffen > 0 ? 'warning' : 'default'}
                hint={verbrauchOffen === 'fehler' ? 'nicht geladen' : 'Scheine'}
                to={typeof verbrauchOffen === 'number' && verbrauchOffen > 0 ? ZIEL.scheine('verbrauch-offen') : undefined}
              />
            )}
          </MetricRow>
        }
        mehr={
          <RowMenu
            about="Lager"
            items={[
              { label: 'Bestand berichtigen …', onSelect: () => wahlOeffnen('inventur') },
              // M04a: mit weiteren Orten — und die Orte selbst pflegt, wer das Lager führt.
              ...(lo.mitWeiteren ? [{ label: 'Umlagern …', onSelect: () => wahlOeffnen('umlagern') }] : []),
              ...(lo.an && canProcessOrders(user.role) ? [{ label: 'Lagerorte …', onSelect: () => setOrteOffen(true) }] : []),
              /*
                EINSPIELEN DARF NUR, WER AUCH EINZELN EINKAUFSPREISE SETZEN DARF.
                Dieselbe Grenze steht in der Datenbank; hier wird der Eintrag nur
                nicht angeboten — für die Verwaltung wäre er ein Knopf, der
                zuverlässig abweist.
              */
              ...(darfEinspielen ? [{ label: 'Katalog einspielen', onSelect: () => setTab('import') }] : []),
              ...(darfEinspielen && zuordnenAn
                ? [{ label: 'Offene Lieferantenartikel', onSelect: () => setTab('zuordnen') }]
                : []),
              // M6: Altdaten — wer das Lager führt, räumt Kommissionsware aus der Lagerliste.
              ...(canProcessOrders(user.role)
                ? [{ label: 'Kommissionsware aus dem Lager nehmen …', onSelect: () => void kommissionPruefen() }]
                : []),
            ]}
          />
        }
      />

      {/* Bestand, Katalog und Inventur sind Reiter des Bereichs „Lager“ und stehen unter dem Titel (`reiterFuer`, V11). */}
      {/* Im Bestand steht der Fehler in der Liste selbst (unten); auf den anderen Reitern hier. */}
      {error && (tab === 'katalog' || tab === 'inventur') && <ErrorState message={error} onRetry={neuVersuchen} />}

      {tab === 'import' ? (
        // Die Überschrift trägt die Karte des Einspielens selbst; eine zweite darüber stand doppelt (G28).
        <Suspense fallback={<SkeletonList rows={3} />}>
          <KatalogImport onZuordnen={zuordnenAn ? () => setTab('zuordnen') : undefined} />
        </Suspense>
      ) : tab === 'zuordnen' ? (
        <Suspense fallback={<SkeletonList rows={3} />}>
          <OffeneLieferantenartikel />
        </Suspense>
      ) : tab === 'inventur' ? (
        <Zaehllisten
          orte={lo.orte}
          mitOrten={lo.mitWeiteren}
          warengruppen={listeJetzt?.warengruppen ?? []}
          neuOffen={zaehllisteNeu}
          onNeuOffen={setZaehllisteNeu}
        />
      ) : tab === 'katalog' ? (
        <MaterialCatalog
          zuBearbeiten={zuBearbeiten}
          onUebernommen={() => setZuBearbeiten(null)}
          knappImLager={listeJetzt?.knappBestand ?? 0}
          suche={params.get('suche') ?? undefined}
        />
      ) : (
        <>
          <Card
            title="Bestände"
            buendig
            /*
              VOM KNAPPEN ZUM EINKAUF (V11): bestellt wird auf der
              Einkaufsliste, samt Vorschlägen und Großhändler — hier steht nur
              der Weg dorthin, und nur, solange etwas knapp ist.
            */
            action={!error && !ort && bestandBereit && lowCount > 0 && canProcessOrders(user.role)
              ? <Link to="/anforderungen?reiter=einkauf" className="link-still">Zur Einkaufsliste</Link>
              : undefined}
          >
            {ort ? (
              <>
                <Listenleiste
                  zusatz={ortWahl}
                  suche={{ id: 'stocksearch', wert: search, onChange: setSearch, platzhalter: 'Name, Kategorie oder Art.-Nr.' }}
                />
                {/* E-B16: beladen wird, wer das Lager führt — und nur ein Fahrzeug hat eine Bestückung. */}
                {ortFahrzeug && canProcessOrders(user.role) && (
                  <FahrzeugAuffuellen
                    ort={ortFahrzeug}
                    orte={weitere}
                    companyId={user.companyId}
                    stand={ortStand + runde}
                    onUmgelagert={() => {
                      setBewegungStand((n) => n + 1);
                      setOrtStand((n) => n + 1);
                    }}
                  />
                )}
                <div>
                  {error ? (
                    <div className="px-4 pb-4"><ErrorState message="Der Bestand an diesem Ort konnte nicht geladen werden." onRetry={neuVersuchen} /></div>
                  ) : !zeilenGelten ? (
                    <div className="px-4 pb-4"><SkeletonList rows={4} /></div>
                  ) : zeilen.length === 0 ? (
                    <EmptyState>
                      {search.trim()
                        ? `Gesucht wurde „${search.trim()}“ in Name, Kategorie und Artikelnummer.`
                        : `${ortNameVon(lo.orte, ort)}: hier liegt nichts. Bestand kommt durch Umlagern oder eine Zählung am Ort.`}
                    </EmptyState>
                  ) : (
                    <List>
                      {zeilen.map((m) => (
                        <ListRow
                          key={m.id}
                          title={m.name}
                          nummer={m.articleNumber || undefined}
                          onOeffnen={() => setArtikelId(m.id)}
                          ausgewaehlt={artikelId === m.id}
                          subtitle={m.category || undefined}
                          wert={`${fmtMenge(m.amOrt ?? 0)} ${m.unit ?? 'Stk'}`}
                          pfeil
                        />
                      ))}
                    </List>
                  )}
                  {zeilenGelten && (
                    <MehrAnzeigen anzahl={Math.max(0, (listeJetzt?.treffer ?? 0) - zeilen.length)} onClick={() => setGezeigt((n) => n + JE_SEITE)} />
                  )}
                </div>
              </>
            ) : (
            <>
            <Listenleiste
              reiter={
                /*
                  Die Zahlen zählen, was zu tun ist (Protokoll 7.7) — über
                  alle Lagerartikel, gezählt in der Datenbank.
                */
                <Segmente
                  name="Filter"
                  werte={[
                    { wert: 'alle' as Filter, text: 'Alle' },
                    { wert: 'knapp' as Filter, text: 'Knapp', anzahl: bestandBereit ? lowCount : undefined },
                    { wert: 'fehlt' as Filter, text: 'Fehlt', anzahl: bestandBereit ? fehltCount : undefined },
                    // M-13: nur, solange er gewählt ist — erreicht wird er über die Kennzahl „Reserviert“.
                    ...(filter === 'reserviert'
                      ? [{ wert: 'reserviert' as Filter, text: 'Reserviert', anzahl: bestandBereit ? reserviertArtikel ?? undefined : undefined }]
                      : []),
                  ]}
                  wert={filter}
                  onChange={setFilter}
                />
              }
              zusatz={ortWahl}
              suche={{ id: 'stocksearch', wert: search, onChange: setSearch, platzhalter: 'Name, Kategorie oder Art.-Nr.' }}
            />
            <div>
              {/*
                FEHLER ≠ LEER (V10, 13.11.2026): kamen die Lagerartikel nicht,
                stand hier „Noch kein Artikel im Lager geführt“ — eine Auskunft
                über ein Lager, das gar nicht gelesen wurde.
              */}
              {error ? (
                <div className="px-4 pb-4">
                  <ErrorState
                    message={error}
                    onRetry={neuVersuchen}
                  />
                </div>
              ) : /* Ein leeres Lager wartet auf die Zahl des Katalogs: sie wählt den Hinweis. */
              !zeilenGelten || (imLagerZahl === 0 && !gezaehlt) ? (
                <div className="px-4 pb-4">
                  <SkeletonList rows={5} />
                </div>
              ) : zeilen.length === 0 ? (
                <EmptyState
                  /*
                    ECHTE LEERE MIT ZEICHNUNG (Planlinie § 6): ein leerer Katalog
                    bekommt das Regal wie die anderen Bereiche ihr Motiv; die
                    Suche ohne Treffer die Lupe. „Kein Artikel knapp“ ist keine
                    Leere, sondern eine gute Nachricht — dort bleibt der Satz.
                  */
                  zeichnung={imKatalog === 0 ? 'lager' : imKatalog !== 0 && imLagerZahl > 0 && search.trim() ? 'suche' : undefined}
                  titel={imKatalog === 0 ? 'Noch kein Material im Katalog' : imKatalog !== 0 && imLagerZahl > 0 && search.trim() ? 'Keine passenden Artikel.' : undefined}
                  action={imKatalog !== 0 && imLagerZahl > 0 && search.trim() ? <Button variant="secondary" onClick={() => setSearch('')}>Suche zurücksetzen</Button> : undefined}
                >
                  {imKatalog === 0
                    ? 'Der Bereich „Katalog“ legt den ersten Eintrag an.'
                    : imLagerZahl === 0
                      ? 'Noch kein Artikel im Lager geführt. Im Katalog beim Artikel „Im Lager führen“ einschalten.'
                      : search.trim()
                        ? `Gesucht wurde „${search.trim()}“ in Name, Kategorie und Artikelnummer.`
                        : filter === 'fehlt'
                          ? 'Kein Artikel fehlt.'
                          : filter === 'reserviert'
                            ? 'Nichts ist reserviert.'
                            : 'Kein Artikel ist knapp.'}
                </EmptyState>
              ) : (
                <List>
                  {zeilen.map((m) => {
                    const low = istKnapp(m.free, m, grenze);
                    const einheit = m.unit ?? 'Stk';
                    return (
                      /*
                        GESTAPELT WIE RECHNUNGEN UND BAUSTELLEN (E40/E41; E72,
                        09.11.2026): neben Zustand und Bestand blieben dem
                        Namen am Tablet rund 200 px — er brach in zwei Zeilen,
                        die Artikelnummer mitten in sich („CU-/22-5H“). Jetzt
                        stehen Zustand und Bestand am Handy und Tablet unter
                        dem Text, der Zustand links; am Schreibtisch rechts in
                        festen Spalten.
                      */
                      <ListRow
                        key={m.id}
                        gestapelt
                        title={m.name}
                        // Die Artikelnummer als Stempel am Namen wie jede Nummer der App (D3-P6): nach ihr sucht, wer den Lieferschein in der Hand hat.
                        nummer={m.articleNumber || undefined}
                        onOeffnen={() => setArtikelId(m.id)}
                        ausgewaehlt={artikelId === m.id}
                        subtitle={m.category || undefined}
                        /*
                          STATUS NUR, WO ETWAS ZU TUN IST (Linie „Lot“, E3): „Knapp“
                          oder „fehlen“. Unter null heisst „fehlen“, nicht „−926
                          frei“ (Launch-Check, K2): mehr angefordert, als im Regal
                          liegt. Aus dem Lager zusagen lässt die Datenbank dann
                          nur noch, was wirklich da ist — der Rest gehört auf die
                          Einkaufsliste.
                        */
                        zustand={
                          m.free < 0 ? (
                            <Warnung stufe="dringend">{fmtMenge(-m.free)} {einheit} fehlen</Warnung>
                          ) : low ? (
                            <Warnung>Knapp</Warnung>
                          ) : (
                            // Die Spalte bleibt frei, damit die Messlatte in jeder Zeile an derselben Stelle beginnt (R11).
                            <span className="lager-ohne-zustand" aria-hidden="true" />
                          )
                        }
                        pfeil
                        wert={
                          /*
                            GEGEN DIE MINDESTMENGE STATT GEGEN DAS REGAL (V11):
                            „reicht es noch?“ ist die Frage an diese Liste, und
                            die Grenze dafür ist die Mindestmenge. Bis dahin lief
                            das Reservierte gegen den Regalbestand — eine leere
                            Linie an jedem Artikel, für den nichts reserviert war.
                            Ohne Mindestmenge gibt es keine Grenze, also keine
                            Strecke. Über ihr ist genug: die Strecke bleibt voll,
                            rot wird sie nur darunter. Regal und Reserviertes
                            stehen als Zahlen darunter. Die feste Breite (Regel
                            R11) trägt weiter `lager-masslinie`.
                          */
                          <span className="lager-masslinie">
                            <span className="lager-stand">
                              <span>{fmtMenge(Math.max(m.free, 0))} {einheit} frei</span>
                              {m.mindestmenge != null && (
                                <span className="lager-stand-soll">mindestens {fmtMenge(m.mindestmenge)}</span>
                              )}
                            </span>
                            <Messlatte
                              ist={Math.min(Math.max(m.free, 0), m.mindestmenge ?? 0)}
                              soll={m.mindestmenge ?? 0}
                              name={null}
                              stufe={low ? 'rot' : undefined}
                            />
                            {m.reserved > 0 && (
                              <span className="lager-stand-regal">
                                {fmtMenge(m.stock ?? 0)} im Regal, {fmtMenge(m.reserved)} reserviert
                              </span>
                            )}
                          </span>
                        }
                      />
                    );
                  })}
                </List>
              )}
              {/* Erst mit der Liste: unter dem kürzeren Platzhalter schob die Liste sie beim Eintreffen nach unten (Messung 11.10.2026). */}
              {zeilenGelten && !error && (
                <MehrAnzeigen anzahl={Math.max(0, (listeJetzt?.treffer ?? 0) - zeilen.length)} onClick={() => setGezeigt((n) => n + JE_SEITE)} />
              )}
            </div>
            </>
            )}
          </Card>
        </>
      )}

      {/*
        DER ARTIKEL IM SEITENFENSTER (Linie „Lot“, E3): Kennzahlen, das
        Bewegungsprotokoll als Lot und alle Aktionen, die bis zum Umbau als
        Knopf und im „⋯“ der Zeile standen — Wareneingang, Inventur,
        Bearbeiten. Die Rückfragen der Buchungen stehen allein; das Fenster
        tritt so lange zurück und kommt danach mit der neuen Bewegung wieder.
      */}
      <BottomSheet
        open={!!artikel && !eingang && !inventur && !umlagern}
        onClose={() => {
          oeffnenAbbrechen();
          setArtikelId(null);
        }}
        label="Artikel"
        auchBreit
        titel={artikel?.name ?? 'Artikel'}
        stempel={artikel?.articleNumber || undefined}
        unterzeile={artikel?.category || undefined}
      >
        {artikel && (
          <div className="space-y-5">
            <dl className="fenster-zahlen">
              <div className="fenster-zahl">
                <dt>Im Lager</dt>
                <dd>{fmtMenge(artikel.stock ?? 0)} {artikel.unit ?? 'Stk'}</dd>
              </div>
              {/* Der Normalfall wird nicht ausgeschrieben (D3-T13): „0 reserviert“ und „Mindestmenge —“ sagten nur, dass es nichts zu sagen gibt. */}
              {artikel.reserved > 0 && (
                <div className="fenster-zahl">
                  <dt>Reserviert</dt>
                  <dd>{fmtMenge(artikel.reserved)} {artikel.unit ?? 'Stk'}</dd>
                  {artikel.geplant ? (
                    <p className="fenster-zahl-zusatz">davon {fmtMenge(artikel.geplant)} auf Rüstlisten</p>
                  ) : null}
                </div>
              )}
              <div className="fenster-zahl">
                <dt>Frei</dt>
                <dd className={artikel.free < 0 ? 'text-danger' : undefined}>{fmtMenge(artikel.free)} {artikel.unit ?? 'Stk'}</dd>
              </div>
              {artikel.mindestmenge != null ? (
                <div className="fenster-zahl">
                  <dt>Mindestmenge</dt>
                  <dd>{fmtMenge(artikel.mindestmenge)} {artikel.unit ?? 'Stk'}</dd>
                </div>
              ) : grenze !== null && !artikel.ausgelaufen && (
                <div className="fenster-zahl">
                  <dt>Knapp</dt>
                  <dd>ab {fmtMenge(grenze)} {artikel.unit ?? 'Stk'}</dd>
                </div>
              )}
            </dl>

            {/* U4: „Wareneingang“ gefüllt, „Berichtigen“ daneben (kurz, damit am Handy beide in eine Zeile passen), das Seltene im ⋯. */}
            <Fensteraktionen
              about={`Artikel ${artikel.name}`}
              haupt={<Button loading={eingangHolt === artikel.id} onClick={() => void eingangOeffnen(artikel)}>Wareneingang</Button>}
              zweit={<Button variant="secondary" onClick={() => void mitOrten(artikel, setInventur)}>Berichtigen</Button>}
              weitere={[
                /*
                  NACHBESTELLEN (D3-C13): bestellt wird auf der Einkaufsliste —
                  hier führt der Weg mit dem Artikel dorthin, statt ihn drüben
                  noch einmal suchen zu lassen. Ein ausgelaufener wird nicht
                  mehr nachbestellt (M9).
                */
                ...(canProcessOrders(user.role) && !artikel.ausgelaufen ? [{
                  label: 'Nachbestellen',
                  onSelect: () => {
                    // Die Menge rechnet die Einkaufsliste: nur dort steht, was schon unterwegs ist.
                    const ziel = new URLSearchParams({ reiter: 'einkauf', nachbestellen: artikel.id, frei: String(artikel.free) });
                    navigate(`/anforderungen?${ziel}`);
                  },
                }] : []),
                ...(lo.mitWeiteren ? [{ label: 'Umlagern', onSelect: () => void mitOrten(artikel, setUmlagern, true) }] : []),
                {
                  label: 'Im Katalog bearbeiten',
                  // Bearbeitet wird im Katalog — eine zweite Stelle mit denselben Regeln gibt es nicht.
                  onSelect: () => {
                    oeffnenAbbrechen();
                    setArtikelId(null);
                    setZuBearbeiten(artikel);
                    setTab('katalog');
                  },
                },
              ]}
            />

            {/*
              BESTAND JE ORT (M04a): das Hauptlager mit den Zahlen oben, dazu
              jeder weitere Ort, an dem etwas liegt. Nur mit der Fähigkeit. Er
              steht unter den Knöpfen und kommt mit den Bewegungen in einem
              Zug: so rückt nichts, wonach der Finger schon greift.
            */}
            <Bewegungsverlauf
              artikel={artikel}
              stand={bewegungStand}
              orte={lo.an ? lo.orte : []}
              wartet={ortMengen(artikel.id) === null && !orteFehlen}
              davor={lo.an && weitere.length > 0 && (
                <div>
                  <h3 className="section-label mb-1">Bestand je Ort</h3>
                  <dl className="divide-y divide-line border-y border-line">
                    <div className="flex min-h-touch items-center justify-between gap-3 py-2">
                      <dt>{ortNameVon(lo.orte, HAUPTLAGER)}</dt>
                      <dd className="zeile-wert">{fmtMenge(artikel.stock ?? 0)} {artikel.unit ?? 'Stk'}</dd>
                    </div>
                    {ortReihenfolge(lo.orte)
                      .filter((o) => o.art !== 'haupt' && (ortMengen(artikel.id)?.get(o.id) ?? 0) > 0)
                      .map((o) => (
                        <div key={o.id} className="flex min-h-touch items-center justify-between gap-3 py-2">
                          <dt>{ortNameVon(lo.orte, o.id)}{o.aktiv ? '' : ' (stillgelegt)'}</dt>
                          <dd className="zeile-wert">{fmtMenge(ortMengen(artikel.id)?.get(o.id) ?? 0)} {artikel.unit ?? 'Stk'}</dd>
                        </div>
                      ))}
                  </dl>
                  {orteFehlen && <p className="pt-1 text-fliess text-ink-muted">Der Bestand an den weiteren Orten konnte nicht geladen werden.</p>}
                </div>
              )}
            />
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        open={wahl !== null}
        onClose={() => {
          oeffnenAbbrechen();
          setWahl(null);
        }}
        label="Artikel wählen"
        auchBreit
        titel={wahl === 'inventur' ? 'Bestand berichtigen: Artikel wählen' : wahl === 'umlagern' ? 'Umlagern: Artikel wählen' : 'Wareneingang: Artikel wählen'}
      >
        <div className="space-y-3">
          <InputField
            id="lager-wahl-suche"
            label="Artikel suchen"
            type="search"
            tastatur="suche"
            placeholder={wahl === 'eingang' ? 'Name, Art.-Nr., Nummer des Großhändlers oder EAN' : 'Name, Kategorie oder Art.-Nr.'}
            value={wahlSuche}
            onChange={(e) => {
              setWahlSuche(e.target.value);
              setWahlGezeigt(JE_SEITE);
            }}
          />
          {wahlFehler ? (
            <ErrorState message={wahlFehler} onRetry={() => { setWahlFehler(null); setWahlRunde((n) => n + 1); }} />
          ) : wahlListe === null ? (
            // Bis zur Antwort Zeilen, kein „Kein Artikel passt“ — und das Fenster steht gleich in seiner Höhe (`useBlattHoehe`).
            <SkeletonList rows={6} />
          ) : wahlTreffer.length === 0 ? (
            <p className="text-fliess text-ink-muted">
              {wahl === 'eingang'
                ? 'Kein Artikel im Katalog passt zur Suche. Neue Artikel legt der Bereich „Katalog“ an.'
                : wahlListe?.imLager === 0
                  ? 'Noch kein Artikel im Lager geführt. Im Katalog beim Artikel „Im Lager führen“ einschalten.'
                  : 'Kein Lagerartikel passt zur Suche.'}
            </p>
          ) : (
            // Der Wareneingang wählt aus dem ganzen Katalog (M-8), Inventur und Umlagern aus dem Lager.
            wahl === 'eingang' ? (
              <ul className="wahl-liste" aria-label="Artikel">{wahlZeilen}</ul>
            ) : (
              <ul className="wahl-liste" aria-label="Lagerartikel">{wahlZeilen}</ul>
            )
          )}
          <MehrAnzeigen
            anzahl={Math.max(0, (wahlListe?.treffer ?? 0) - wahlTreffer.length)}
            onClick={() => setWahlGezeigt((n) => n + JE_SEITE)}
          />
        </div>
      </BottomSheet>

      {eingang && (
        <WareneingangDialog
          artikel={eingang.artikel}
          angebot={eingang.angebot}
          orte={lo.orte}
          zielorte={weitere}
          ortVorgabe={ort}
          onAbbrechen={() => setEingang(null)}
          onFertig={(text) => {
            setEingang(null);
            setBewegungStand((n) => n + 1);
            setOrtStand((n) => n + 1);
            // Die Liste fragt gleich neu — nicht erst, wenn der Kanal die Änderung meldet.
            setRunde((n) => n + 1);
            toast.success(text);
          }}
        />
      )}
      {inventur && (
        <InventurDialog
          artikel={inventur}
          orte={lo.orte}
          zaehlorte={nurHauptlager ? [] : weitere}
          bestaende={ortMengen(inventur.id) ?? new Map()}
          ortVorgabe={nurHauptlager ? HAUPTLAGER : ort}
          onAbbrechen={() => setInventur(null)}
          onFertig={(text) => {
            setInventur(null);
            setBewegungStand((n) => n + 1);
            setOrtStand((n) => n + 1);
            // Die Liste fragt gleich neu — nicht erst, wenn der Kanal die Änderung meldet.
            setRunde((n) => n + 1);
            toast.success(text);
          }}
        />
      )}
      {umlagern && (
        <UmlagernDialog
          artikel={artikel?.id === umlagern.id ? artikel : umlagern}
          orte={lo.orte}
          wahl={weitere}
          bestaende={ortMengen(umlagern.id) ?? new Map()}
          vonVorgabe={ort}
          onAbbrechen={() => setUmlagern(null)}
          onVeraltet={() => setOrtStand((n) => n + 1)}
          onFertig={(text) => {
            setUmlagern(null);
            setBewegungStand((n) => n + 1);
            setOrtStand((n) => n + 1);
            // Die Liste fragt gleich neu — nicht erst, wenn der Kanal die Änderung meldet.
            setRunde((n) => n + 1);
            toast.success(text);
          }}
        />
      )}
      {lo.an && (
        <LagerorteFenster
          offen={orteOffen}
          orte={lo.orte}
          onClose={() => setOrteOffen(false)}
          onGeaendert={lo.neuLaden}
        />
      )}
      <ConfirmDialog
        open={kommission !== null}
        title="Kommissionsware aus dem Lager nehmen?"
        confirmLabel={kommission && kommission.length === 1 ? 'Aus dem Lager nehmen' : `${kommission?.length ?? 0} aus dem Lager nehmen`}
        confirmTone="primary"
        message={
          'Diese Artikel kamen nur als Lieferung für eine Anforderung ins Lager, haben keinen Bestand und '
          + 'keine Mindestmenge. Danach stehen sie nur noch im Katalog — nicht mehr im Bestand und nicht mehr '
          + 'unter „knapp“. „Im Lager führen“ im Katalog nimmt einen wieder auf.'
        }
        onCancel={() => setKommission(null)}
        onConfirm={async () => {
          const liste = kommission ?? [];
          try {
            const raus = await kommissionsartikelImLager(liste.map((m) => m.id));
            setKommission(null);
            setRunde((n) => n + 1);
            toast.success(raus.length === 1 ? '1 Artikel aus dem Lager genommen' : `${raus.length} Artikel aus dem Lager genommen`);
          } catch (e) {
            toast.error(grundAus(e, 'Die Artikel konnten nicht aus dem Lager genommen werden.'));
          }
        }}
      >
        <List>
          {(kommission ?? []).map((m) => <ListRow key={m.id} title={m.name} />)}
        </List>
      </ConfirmDialog>
    </div>
  );
}
