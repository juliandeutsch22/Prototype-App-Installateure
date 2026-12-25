import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { kontoAnzeige } from '@shared/benutzername';
import {
  KONTO_ZEICHEN, navGroupsForRole, navForRole, tabBarForRole, hinweisZahl, hinweisSumme, hinweisWort, zusatzrechte, aktiverMenuepunktFuer, bereichDesPfads, SCHNELLWAHL_ROLLEN, reiterFuer, aktiverReiter, type BereichEintrag, type NavItem,
} from './navigation';
import Seitenposition from './Seitenposition';
import FehlerInsBlickfeld from './FehlerInsBlickfeld';
import { useOffenePosten, postenNeuLaden } from './offenePosten';
import NachrichtenLive from '@/features/nachrichten/NachrichtenLive';
import ZeitsitzungAnbieter from '@/features/time/ZeitsitzungAnbieter';
import PushAnmeldung from '@/components/PushAnmeldung';
import TimerLeiste from '@/features/time/TimerLeiste';
import { listenAdresseMerken } from '@/lib/listenAdresse';
import type { OffenePosten } from '@/lib/db/offenePosten';
import { Zaehler } from '@/components/Badge';
import Button from '@/components/Button';
import { FASSUNG } from '@/lib/fassung';
import Icon from '@/components/Icon';
import NaviSymbol from '@/components/NaviSymbol';
import Avatar from '@/components/Avatar';
import BrandLogo from '@/components/BrandLogo';
import ProduktMarke from '@/components/ProduktMarke';
import Verbindungsband from '@/components/Verbindungsband';
import Supportband from '@/components/Supportband';
import Supportsitzung from '@/components/Supportsitzung';
import RechtstextHinweis from '@/features/recht/RechtstextHinweis';
import BottomSheet from '@/components/BottomSheet';
import AppErneuern from '@/components/AppErneuern';
import ProblemMelden from '@/components/ProblemMelden';
import RechtLinks from '@/components/RechtLinks';
import { SeitenHilfeProvider } from '@/components/SeitenHilfe';
import { KopfTitelKontext } from '@/components/KopfTitel';
import { useDarstellung } from '@/lib/darstellung';
import DarstellungsSchalter from '@/components/DarstellungsSchalter';
import { SeilLot } from './NaviLot';
import BereichsReiter from './BereichsReiter';
import { BereichsKopf } from '@/components/unterreiterLeiste';
import Ladebalken from '@/components/Ladebalken';
import { datenSparen, imLeerlauf, vorladen } from '@/lib/ansichten';
import { taktHalten } from '@/lib/takt';
import { seitenwechselRuhe } from '@/lib/seitenRuhe';
import { seitenRichtung } from '@/lib/seitenrichtung';
import { DAUER, EASE } from '@/lib/bewegung';
import ZiehenZumAktualisieren from '@/components/ZiehenZumAktualisieren';
import { beiAktualisieren } from '@/lib/aktualisieren';
import { abfrageSpeicher } from '@/lib/zwischenspeicher';
import ConfirmDialog from '@/components/ConfirmDialog';
import { useToastWennDa } from '@/components/Toast';
import { offeneVormerkungen } from '@/lib/db/pg/ohneEmpfang';
import { gesichertAnzahl } from '@/lib/scheinSicherung';
import { begonneneScheine } from '@/features/worksheets/begonnen';
import { darfKatalogEinspielen } from '@/lib/permissions';
import { useModul } from '@/lib/useModule';
import { rolleAnzeige } from '@/lib/rolleAnzeige';

/**
 * Die Einträge der Linie „Lot“: in der dunklen Navigation `navi-punkt`, in
 * den hellen Blättern (Mehr, Profil) `mehr-punkt`. Der aktive Eintrag trägt
 * Fläche UND Halbfett — Farbe allein trägt nie eine Information.
 */
const mehrPunkt = ({ isActive }: { isActive: boolean }) => (isActive ? 'mehr-punkt-aktiv' : 'mehr-punkt');

/**
 * Das Abzeichen an einer Menuezeile — rechtsbuendig, oder gar nicht.
 *
 * `ml-auto` STEHT HIER UND NICHT IM `Zaehler`: die Zahl haengt am Telefon
 * auch in der Ecke eines Symbols, und dort waere ein automatischer
 * Aussenabstand falsch. Die Zeile weiss, wo sie ihr Abzeichen hinhaengt; das
 * Abzeichen weiss, wie es aussieht.
 */
function ZeilenHinweis(
  { item, posten }: { item: NavItem; posten?: OffenePosten },
) {
  /*
    OB DIE ZAHL GROSS GENUG IST, ENTSCHEIDET DER `Zaehler` UND NICHT DIESE
    ZEILE. Hier stand kurz zusaetzlich `n < 1` — und damit war die Regel „null
    ist kein Abzeichen" an vier Stellen geschrieben. Nachgemessen: eine
    Mutation, die den `Zaehler` bei null zeichnen liess, fiel dadurch nur in
    EINER Pruefung auf, weil die Huelle sie vorher abfing. Vier Waechter fuer
    eine Regel heisst, dass drei davon nie gepruefte Behauptungen sind.

    Bleibt die Frage, die WIRKLICH hierher gehoert: haengt an diesem Eintrag
    ueberhaupt eine Zahl?
  */
  if (!item.hinweis) return null;
  const n = hinweisZahl(item, posten);
  return (
    <span className="ml-auto flex items-center">
      <Zaehler anzahl={n} was={hinweisWort(item.hinweis, n)} />
    </span>
  );
}

/**
 * Die Zahl an einem Bereich: die Summe seiner Seiten. Trägt nur eine davon
 * eine Zahl, heißt sie wie dort („offener Urlaubsantrag“) — sonst weiß, wer
 * sie vorgelesen bekommt, nicht, was offen ist.
 */
function BereichZahl({ bereich, posten, auf }: { bereich: BereichEintrag; posten?: OffenePosten; auf?: 'insel' | 'leiste' }) {
  const mit = bereich.items.filter((i) => i.hinweis);
  if (!mit.length) return null;
  const n = hinweisSumme(mit, posten);
  const was = mit.length === 1 ? hinweisWort(mit[0].hinweis!, n) : n === 1 ? 'offener Posten' : 'offene Posten';
  return <Zaehler anzahl={n} was={was} auf={auf} />;
}

const sucheHolen = () => import('./Suchfenster').then((m) => m.default);
const schnellwahlHolen = () => import('./Schnellwahl').then((m) => m.default);

/** Ein Teil der Hülle, der nach dem ersten Bild geholt wird. Scheitert das, versucht es das Öffnen noch einmal und sagt es dann. */
function useNachDemStart<T>(ab: boolean, offen: boolean, holen: () => Promise<T>, gescheitert: () => void): T | null {
  const [teil, setTeil] = useState<{ da: T } | null>(null);
  const melden = useRef(gescheitert);
  useLayoutEffect(() => { melden.current = gescheitert; });
  useEffect(() => {
    if (ab) holen().then((da) => setTeil({ da }), () => undefined);
  }, [ab, holen]);
  useEffect(() => {
    // Das Holen nach dem Start ist gescheitert (kein Netz) oder noch unterwegs.
    if (offen && !teil) holen().then((da) => setTeil({ da }), () => melden.current());
  }, [offen, teil, holen]);
  return teil?.da ?? null;
}

/** App-Shell: Desktop-Sidebar; mobil Top-Bar + Icon-Tab-Bar (4 + „Mehr"-Drawer). */
export default function Layout({ children }: { children: ReactNode }) {
  const { user, company, signOut, einblick } = useAuth();
  const navigate = useNavigate();
  const zuordnenAn = useModul('material.katalogversionen');
  const [moreOpen, setMoreOpen] = useState(false);
  const [plusOffen, setPlusOffen] = useState(false);
  const [profilOpen, setProfilOpen] = useState(false);
  const [sucheOffen, setSucheOffen] = useState(false);
  const toast = useToastWennDa();
  /** Der Seitentitel, sobald er am Handy unter die Kopfzeile gerollt ist (D11, E86). */
  const [kopfTitel, setKopfTitel] = useState<string | null>(null);
  /** Stand schon einmal ein Titel in der Kopfinsel? Erst dann blendet der Betrieb beim Zurückrollen ein (D1-I3). */
  const titelWar = useRef(false);
  if (kopfTitel) titelWar.current = true;
  const [darstellung, setDarstellung] = useDarstellung();
  const ort = useLocation();
  const navigationsArt = useNavigationType();
  // Suche und Filter einer Liste gehen mit dem Rückweg aus ihrer Akte mit (L8).
  useEffect(() => listenAdresseMerken(ort.pathname, ort.search), [ort.pathname, ort.search]);
  const posten = useOffenePosten();
  const angemeldet = !!user;
  /** Wie viele eigene Buchungen noch im Fach liegen, wenn abgemeldet werden soll. */
  /** Was beim Abmelden auf dem Gerät bleibt: ungesendete Vorgänge, nicht angekommene Scheine (P-1). */
  const [ungesendet, setUngesendet] = useState<{ offen: number; gesichert: number; begonnen: number } | null>(null);
  const reiterleiste = useRef<HTMLElement>(null);
  const timerLeiste = useRef<HTMLDivElement>(null);
  const kopfzeile = useRef<HTMLElement>(null);
  const inhalt = useRef<HTMLElement>(null);
  const ersterPfad = useRef(ort.pathname);

  /*
    NACH EINEM SEITENWECHSEL STEHT DER FOKUS AM NEUEN INHALT (offene Punkte
    C6). Sonst blieb er am angetippten Menüpunkt, und wer mit Tastatur oder
    Vorlesehilfe arbeitet, musste sich durch die ganze Navigation zurück
    zum Inhalt tasten. Nicht beim ersten Laden (da gehört der Fokus dem
    Browser), und nicht, wenn die neue Seite selbst schon ein Feld im
    Inhalt fokussiert hat — das hat Vorrang.
  */
  useEffect(() => {
    if (ort.pathname === ersterPfad.current) return;
    ersterPfad.current = '';
    const main = inhalt.current;
    if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
  }, [ort.pathname]);

  /*
    DER TAKT DES RASTERS (E33): jedes Blatt der Seite mit Ober- und
    Unterkante auf einer Rasterlinie, die Inhaltsspalte in ganzen Zellen —
    auf jeder Seite, ohne dass eine Seite davon wissen muss (`lib/takt.ts`).
  */
  useEffect(() => {
    const main = inhalt.current;
    return main ? taktHalten(main) : undefined;
  }, []);

  /*
    BEWEGUNGEN, DIE ERKLÄREN (B2, B3, B5, B8, B10, B11, E95): je ein Beobachter
    über der Inhaltsspalte und der unteren Leiste, für jede Seite an einer Stelle, wie der Takt
    (`lib/bewegungenHalten.ts`). Nach dem ersten Bild nachgeladen — vorher
    braucht sie niemand, und vor dem ersten Bild zählt jedes KB (L11).
  */
  useEffect(() => {
    const main = inhalt.current;
    if (!main) return undefined;
    let abmelden: (() => void) | null = null;
    let vorbei = false;
    void import('@/lib/bewegungenHalten')
      .then((m) => {
        if (vorbei) return;
        const inhaltAb = m.bewegungenHalten(main);
        // E95: die Auswahlfläche der unteren Leiste gleitet zum neuen Punkt.
        const leisteAb = m.untenGleitenHalten(reiterleiste.current);
        abmelden = () => { inhaltAb(); leisteAb(); };
        // Für Prüfungen: ab hier wirken die Beobachter.
        main.setAttribute('data-bewegungen', '');
      })
      // Ohne Netz bleibt die App, wie sie war — nur ohne diese Bewegungen.
      .catch(() => undefined);
    return () => {
      vorbei = true;
      abmelden?.();
      main.removeAttribute('data-bewegungen');
    };
  }, []);

  /*
    DIE HÖHE DER REITERLEISTE ALS CSS-VARIABLE (`--reiter-hoehe` am `body`).

    Die feste Aktionsleiste der Formulare (`.aktionsleiste`, Designlinie
    „Fassung 3") klebt am Telefon ÜBER der Reiterleiste. Deren Höhe ist
    keine Konstante: die untere Sicherheitszone des iPhones kommt dazu, und
    ab dem Tablet ist die Leiste ganz ausgeblendet (dann 0). Gemessen statt
    geschätzt, und bei jeder Änderung nachgeführt.
  */
  /*
    Läuft ein Arbeitstag, steht am Telefon die Timer-Leiste über der
    Reiterleiste (`--navi-hoehe`). Sie zählt dann zur Reiterleiste dazu:
    `--reiter-hoehe` ist beides zusammen, so klebt die Aktionsleiste über
    ihr statt unter ihr; `--timer-hoehe` hält am Ende des Inhalts Platz frei.
  */
  useEffect(() => {
    const leiste = reiterleiste.current;
    if (!angemeldet || !leiste) return;
    /*
      V10 (13.11.2026): Kopf- und Fußleiste sind am Handy eingelassene Inseln
      mit Abstand zum Rand. Gezählt wird deshalb der ganze Platz, den sie vom
      Bild nehmen — Leiste samt Luft zur Kante —, nicht nur ihre Höhe; sonst
      läge das Ende des Inhalts hinter der Insel.
    */
    const setzen = () => {
      const timer = timerLeiste.current?.offsetHeight ?? 0;
      const navi = leiste.offsetHeight ? Math.max(leiste.offsetHeight, Math.round(window.innerHeight - leiste.getBoundingClientRect().top)) : 0;
      const kopf = kopfzeile.current?.offsetHeight ? Math.max(kopfzeile.current.offsetHeight, Math.round(kopfzeile.current.getBoundingClientRect().bottom)) : 0;
      document.body.style.setProperty('--navi-hoehe', `${navi}px`);
      document.body.style.setProperty('--timer-hoehe', `${timer}px`);
      document.body.style.setProperty('--reiter-hoehe', `${navi + timer}px`);
      // Am Wurzelelement: auch `scroll-padding-top` am `html` liest sie (D11, E86).
      document.documentElement.style.setProperty('--kopf-oben', `${kopf}px`);
    };
    setzen();
    const beobachter = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(setzen);
    beobachter?.observe(leiste);
    if (timerLeiste.current) beobachter?.observe(timerLeiste.current);
    if (kopfzeile.current) beobachter?.observe(kopfzeile.current);
    window.addEventListener('resize', setzen);
    return () => {
      beobachter?.disconnect();
      window.removeEventListener('resize', setzen);
      document.body.style.removeProperty('--reiter-hoehe');
      document.body.style.removeProperty('--navi-hoehe');
      document.body.style.removeProperty('--timer-hoehe');
      document.documentElement.style.removeProperty('--kopf-oben');
    };
  }, [angemeldet]);

  /*
    ABMELDEN MIT UNGESENDETEN BUCHUNGEN (Prüflauf 25.09.2026, P1-05).

    Was ohne Empfang vorgemerkt wurde, geht nur mit der Sitzung seines
    Besitzers hinaus. Nach dem Abmelden bleibt es auf dem Gerät liegen, bis
    er sich HIER wieder anmeldet — auf dem Baustellen-Tablet, auf dem sich
    gleich der Kollege anmeldet, womöglich nie. Das muss er vorher wissen.
    Die Nachfrage kommt NUR, wenn etwas offen ist; sonst meldet der Knopf ab
    wie bisher.
  */
  async function abmelden() {
    const [offen, gesichert] = user
      ? await Promise.all([
        offeneVormerkungen(user.uid).catch(() => 0),
        // Nicht angekommene Scheine samt Unterschriften: dieselbe Schutzregel (P-1).
        gesichertAnzahl(user.uid).catch(() => 0),
      ])
      : [0, 0];
    // Begonnene Scheine gehen beim Abmelden vom Gerät (`lib/speicher.ts`) — nicht, ohne dass es dasteht.
    const begonnen = user ? begonneneScheine(user.companyId, user.uid).length : 0;
    if (offen > 0 || gesichert > 0 || begonnen > 0) setUngesendet({ offen, gesichert, begonnen });
    else await signOut();
  }

  /*
    NACHGELADEN WIRD BEI JEDEM SEITENWECHSEL — eine Abfrage, ein Umlauf.

    Der Zeitpunkt ist mit Absicht dieser: wer einen Antrag entscheidet,
    bleibt auf der Seite, und die Ansicht stösst dann selbst an
    (`postenNeuLaden`). Wer nur wechselt, bekommt den frischen Stand
    kostenlos mit. Und wer den Tab eine Stunde liegen lässt, soll beim
    Zurückkommen keine Zahl von vorgestern sehen — deshalb zusätzlich am
    `visibilitychange`.

    DIE ABFRAGE LÄUFT NICHT OHNE ANMELDUNG: vor dem Anmelden gibt es keinen
    Betrieb, und der Aufruf käme leer zurück. Ein Umlauf, dessen Antwort
    schon feststeht, ist einer zu viel.
  */
  /*
    „JETZT AKTUALISIEREN“ (F15, Ziehen von oben): die Zähler der Navigation
    und was der Abfragespeicher gerade zeigt; die Live-Listen hören selbst
    darauf (`kanalHalten`).
  */
  useEffect(() => {
    if (!angemeldet) return;
    return beiAktualisieren(() => {
      void postenNeuLaden();
      void abfrageSpeicher.invalidateQueries();
    });
  }, [angemeldet]);

  useEffect(() => {
    if (!angemeldet) return;
    void postenNeuLaden();
    const beiSicht = () => {
      if (document.visibilityState === 'visible') void postenNeuLaden();
    };
    document.addEventListener('visibilitychange', beiSicht);
    return () => document.removeEventListener('visibilitychange', beiSicht);
  }, [angemeldet, ort.pathname]);

  /*
    SUCHFENSTER UND SCHNELLWAHL KOMMEN NACH DEM ERSTEN BILD (24.12.2026).
    Beim Start braucht sie niemand, und der Start-Baustein stand an seiner
    Grenze (L11). Sie werden gleich danach geholt, nicht erst beim Antippen:
    am iPhone geht die Tastatur nur auf, wenn das Feld den Fokus im selben
    Zug bekommt. Wer schneller ist, sieht es einen Augenblick später.
  */
  const Suchfenster = useNachDemStart(angemeldet, sucheOffen, sucheHolen, () => {
    setSucheOffen(false);
    toast?.error('Die Suche ließ sich nicht laden. Bitte Verbindung prüfen und noch einmal versuchen.');
  });
  const mitPlus = !!user && SCHNELLWAHL_ROLLEN.includes(user.role);
  const Schnellwahl = useNachDemStart(mitPlus, plusOffen, schnellwahlHolen, () => {
    setPlusOffen(false);
    toast?.error('Das Menü ließ sich nicht laden. Bitte Verbindung prüfen und noch einmal versuchen.');
  });

  /*
    STRG + K (am Mac ⌘ + K) öffnet „Suchen oder springen“ — überall, auch
    aus einem Eingabefeld heraus: dort hat die Kombination keine eigene
    Bedeutung, und gerade wer tippt, will nicht zur Maus greifen.

    NICHT HINTER EINEM OFFENEN FENSTER (17 J): über einer Rückfrage oder
    einem Seitenfenster ging das Suchfenster unsichtbar dahinter auf, und Esc
    schloss zuerst die Rückfrage. Liegt eines offen, gehört die Taste ihm —
    wie bei den Tasten der Monatsvorschau.
  */
  useEffect(() => {
    if (!angemeldet) return;
    const taste = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (document.querySelector('[aria-modal="true"]')) return;
        setSucheOffen(true);
      }
    };
    window.addEventListener('keydown', taste);
    return () => window.removeEventListener('keydown', taste);
  }, [angemeldet]);

  /*
    DIE NEUE SEITE BLENDET EIN (Analyse 10.10.2026): 160 ms nur über die
    Deckkraft, ohne Bewegung. Am bestehenden Inhalt abgespielt, nicht über
    einen neuen `key` — der baute die Seite neu auf und nähme einer Ansicht,
    die selbst den Pfad wechselt (Angebot nach dem Speichern), ihren Zustand.
    Vor dem Zeichnen gestartet, sonst stünde die Seite einen Augenblick voll
    da. Bei „Bewegung reduzieren“ gar nicht.
  */
  const seite = useRef<HTMLDivElement>(null);
  const vorigerPfad = useRef(ort.pathname);
  useLayoutEffect(() => {
    if (ort.pathname === vorigerPfad.current) return;
    const von = vorigerPfad.current;
    vorigerPfad.current = ort.pathname;
    // Die neue Seite baut ihre Listen auf — das ist kein „diese Zeile ging“.
    seitenwechselRuhe();
    const el = seite.current;
    if (!el || typeof el.animate !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    /*
      LISTE → AKTE VON RECHTS, ZURÜCK VON LINKS (B12, 15.11.2026). Die Akte
      schiebt sich ein Stück von rechts herein, die Liste kommt beim
      Zurückgehen von links — die Akte geht gedanklich nach rechts hinaus,
      wie am iPhone. Ein Stück (3 rem) und mit Einblenden, nicht über die
      ganze Breite: die alte Seite ist schon weg (kein Abbild — das verlöre
      Eingaben auf der neuen Seite während der Bewegung, s. Bericht), und
      eine ganze Breite vor leerem Grund sähe aus wie ein Ladefehler.
      Alles andere blendet nur ein, wie bisher.

      Solange die Seite gleitet, ist `.inhalt` Bezugsrahmen für alles Feste
      darin (transform); die schwebende Hauptaktion stünde dann am Ende der
      Seite statt am Daumen. Sie blendet deshalb erst danach ein
      (`data-seitenwechsel`, lot-bewegung.css).
    */
    const richtung = seitenRichtung(von, ort.pathname, navigationsArt === 'REPLACE');
    // Dieselbe Seite, nur auf ihren Reiter weitergeleitet: die Bewegung des ersten Schritts läuft weiter.
    if (richtung === 'weiter') return;
    if (richtung === 'quer') {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
      return;
    }
    el.setAttribute('data-seitenwechsel', '');
    const fahrt = el.animate(
      [{ opacity: 0, transform: `translateX(${richtung === 'tiefer' ? '' : '-'}3rem)` }, { opacity: 1, transform: 'none' }],
      { duration: DAUER.fenster, easing: EASE },
    );
    const fertig = () => el.removeAttribute('data-seitenwechsel');
    fahrt.onfinish = fertig;
    fahrt.oncancel = fertig;
  }, [ort.pathname, navigationsArt]);

  /*
    DIE ANSICHTEN DER EIGENEN NAVIGATION VORAB HOLEN (Analyse 10.10.2026):
    im Leerlauf nach dem Anmelden, eine nach der anderen, in der Reihenfolge
    der Navigation. Danach wechselt eine Seite ohne Nachladepause. Nicht im
    Datensparmodus des Geräts.
  */
  const vorladePfade = user
    ? navForRole(user.role, company?.modules, zusatzrechte(user, company)).map((i) => i.path).join(' ')
    : '';
  useEffect(() => {
    if (!vorladePfade || datenSparen()) return undefined;
    return imLeerlauf(() => void vorladen(vorladePfade.split(' ')));
  }, [vorladePfade]);

  if (!user) return <>{children}</>;

  /**
   * Die untere Leiste ist je Rolle AUSGESUCHT, nicht abgeschnitten.
   *
   * Vorher standen dort die ersten vier Eintraege der Liste — ein Nebeneffekt
   * der Reihenfolge, kein Entschluss. Bei der Buchhaltung lagen die
   * Rechnungen deshalb unter „Mehr". Siehe `tabBarForRole`.
   */
  const groups = navGroupsForRole(user.role, company?.modules, zusatzrechte(user, company));
  const { unten: primary, mehr } = tabBarForRole(user.role, company?.modules, zusatzrechte(user, company));
  const hasMore = mehr.length > 0;
  // Das Plus steht dort, wo die Insel nur drei Bereiche trägt (Monteur).
  const plusHier = mitPlus;
  const mehrSumme = hinweisSumme(mehr, posten);
  /*
    ÜBER DEN ROUTER UND NICHT ÜBER `location` DES FENSTERS. Hier stand die
    globale Adresse; die ändert sich zwar, löst aber kein Neuzeichnen aus —
    der Knopf „Mehr" blieb deshalb so markiert (oder unmarkiert), wie er beim
    letzten Zeichnen aus anderem Grund gerade war. Aufgefallen ist es erst,
    als der Seitenwechsel für die Abzeichen ohnehin gebraucht wurde.
  */
  /* Ein Schein (`/worksheet…`) steht bei seiner Liste, obwohl er nicht unter ihrem Pfad liegt. */
  const auchAktiv = aktiverMenuepunktFuer(ort.pathname);
  /* Auch eine Unterseite oder Akte („/quotes/…“) liegt dort, wo ihre Liste liegt. */
  const moreActive = mehr.some((i) => i.group === bereichDesPfads(ort.pathname));
  /*
    DER BEREICH, IN DEM MAN STEHT (Linie V11): in der Leiste ist er markiert,
    im Seitenkopf stehen sein Name und seine Reiter. In einer Akte gibt es
    keine Reiter — dort führt der Weg zurück.
  */
  const aktiverBereich = groups.find((b) => b.group === bereichDesPfads(ort.pathname));
  const einspielen = darfKatalogEinspielen(user);
  const reiter = aktiverBereich
    ? reiterFuer(aktiverBereich, user.role, { wochenplanFuerAlle: !!company?.wochenplanFuerAlle, einspielen, zuordnen: einspielen && zuordnenAn }, ort.search)
    : [];
  const reiterHier = reiter.length > 1 ? aktiverReiter(reiter, ort.pathname, ort.search) : undefined;
  const bereichsKopf = aktiverBereich && aktiverBereich.group !== 'Heute'
    ? {
      name: aktiverBereich.label,
      reiter: reiterHier ? <BereichsReiter name={aktiverBereich.label} reiter={reiter} aktiv={reiterHier} posten={posten} /> : null,
    }
    : null;

  /*
    HIER STEHT DER BETRIEB, NICHT DAS PRODUKT. Die Seitenleiste ist der
    Arbeitsplatz von Perls Leuten; ihnen zwanzigmal am Tag zu sagen, in
    welcher Software sie sind, bringt ihnen nichts. Zu sehen, WESSEN Betrieb
    das ist, schon — spätestens, wenn jemand für zwei Firmen arbeitet.

    Ein hinterlegtes Logo trägt den Firmennamen meist schon als Schriftzug;
    ihn daneben noch einmal zu setzen wäre doppelt. Ist keines hinterlegt,
    setzt `BrandLogo` den Namen selbst — und nicht das Logo eines fremden
    Betriebs.

    Unter etwa 36 px ist eine Zeile wie „DAS BAD · DIE HEIZUNG" nicht mehr
    lesbar, deshalb in der Seitenleiste grösser als in der schmalen mobilen
    Kopfleiste.
  */
  // Größe und Farbe je Ort stehen im Stil (`.marke-kopf`, `.marke-leiste`, E100).
  const BrandMarkMobile = <BrandLogo ort="kopf" />;
  const BrandMarkSidebar = <BrandLogo ort="leiste" />;

  // Die sieben Bereiche der Arbeit; Nachrichten und Einstellungen unter einer Linie.
  const arbeit = groups.filter((b) => b.group !== 'Nachrichten' && b.group !== 'Einstellungen');
  const weitere = groups.filter((b) => !arbeit.includes(b));

  const naviEintrag = (b: BereichEintrag) => {
    const an = b.group === aktiverBereich?.group;
    const zeichen = b.items.find((i) => i.path === b.path) ?? b.items[0];
    return (
      <Link key={b.group} to={b.path} className={an ? 'navi-punkt-aktiv' : 'navi-punkt'} aria-current={an ? 'page' : undefined}>
        <NaviSymbol pfad={zeichen.zeichen ?? zeichen.path} ersatz={zeichen.icon} size={18} />
        <span className="navi-text-lang">{b.label}</span>
        <span className="navi-text-kurz" aria-hidden="true">{b.short}</span>
        <span className="navi-zahl"><BereichZahl bereich={b} posten={posten} auf="leiste" /></span>
      </Link>
    );
  };

  return (
    <ZeitsitzungAnbieter>
    <KopfTitelKontext.Provider value={setKopfTitel}>
      {/* Beim Start das Gerät für die angemeldete Person anmelden, falls nötig (E69). */}
      <PushAnmeldung />
    <div className="huelle">
      {/* Der erste Tab-Halt: an Kopfleiste und Menü vorbei direkt zum Inhalt. */}
      <a href="#inhalt" className="sprunglink">
        Zum Inhalt
      </a>
      {/*
        KOPFZEILE AM HANDY. Der Entwurf hat am Handy keine; sie bleibt
        trotzdem, schmal: hier steht der Betrieb (sein Logo ist meist für den
        dunklen Grund gemacht) und hinter den Initialen das Profil — auf einem
        Telefon, das mehrere benutzen, ist „wer bin ich hier gerade?“ eine
        echte Frage. Die Suche (Strg + K) hat am Telefon hier ihren Knopf.
      */}
      {/*
        BEIM ROLLEN STEHT HIER DER TITEL DER SEITE (D11, E86): die Kopfzeile
        bleibt oben, und sobald der große Titel unter ihr verschwindet, tritt
        er klein an die Stelle des Betriebs. Vorgelesen wird er nicht noch
        einmal — die Überschrift der Seite ist dieselbe. Die Suche ist ein
        Symbol: „Suchen“ als Wort nahm dem Titel die Breite.
      */}
      <header ref={kopfzeile} className="kopfzeile" data-war-titel={titelWar.current ? '' : undefined}>
        {kopfTitel
          ? <span key={kopfTitel} className="kopfzeile-titel" aria-hidden="true"><span className="kopfzeile-titel-satz">{kopfTitel}</span></span>
          : BrandMarkMobile}
        <div className="flex flex-none items-center gap-1">
          <button
            type="button"
            onClick={() => setSucheOffen(true)}
            aria-label="Suchen"
            title="Suchen"
            className="kopfzeile-suche"
          >
            <Icon name="lupe" size={22} />
          </button>
          <button
            type="button"
            onClick={() => setProfilOpen(true)}
            aria-label={`Angemeldet als ${user.name}, ${rolleAnzeige(user.role, einblick)} — Profil öffnen`}
            className="flex min-h-touch min-w-touch items-center justify-center rounded-full"
          >
            <Avatar name={user.name} size={32} />
          </button>
        </div>
      </header>

      {/* Seitenleiste (Schreibtisch) bzw. schmale Leiste (Tablet). */}
      <aside className="navi">
        <div className="navi-betrieb">{BrandMarkSidebar}</div>
        <button type="button" className="navi-suche" onClick={() => setSucheOffen(true)}>
          <span>Suchen</span>
          <span className="navi-taste" aria-hidden="true">Strg K</span>
        </button>
        {/*
          NUR DIE NAVIGATION ROLLT (D1-A19, Durchsicht 23.11.2026). Die ganze
          Leiste rollte als ein Stück: bei 1.440 × 900 lag für die Leitung
          alles ab „Lager“ unter dem Rand, schon für die Verwaltung auch
          „Abmelden“ und „Problem melden“ — und nichts sagte es. Betrieb und
          Suche bleiben oben stehen, Person, Schalter, Abmelden und Marke
          unten; dazwischen rollt, was je Rolle verschieden lang ist.
        */}
        <div className="navi-rollt">
        {/* Das Lot am Seil markiert den aktiven Punkt (Planlinie B4, E38) — eines für die ganze Leiste; es rollt mit. */}
        <SeilLot />
        <nav className="flex flex-col gap-0.5" aria-label="Hauptnavigation">
          {arbeit.map(naviEintrag)}
        </nav>
          <nav className="navi-letzte" aria-label="Nachrichten und Einstellungen">
            {weitere.map(naviEintrag)}
          </nav>
        </div>
        <div className="navi-fuss">
          {/*
            EIN KNOPF FÜR ALLES, WAS DIE PERSON BETRIFFT (Linie V11): „Problem
            melden“, Darstellung, Abmelden und die Rechtstexte standen hier und
            ein zweites Mal im Profil. Jetzt stehen sie dort, auf jedem Gerät
            am selben Ort, und die Leiste gehört den Bereichen.
          */}
          <button
            type="button"
            className="navi-konto"
            onClick={() => setProfilOpen(true)}
            aria-label={`Angemeldet als ${user.name}, ${rolleAnzeige(user.role, einblick)} — Profil öffnen`}
          >
            <Avatar name={user.name} size={36} />
            <span className="navi-konto-text">
              <span className="navi-konto-name">{user.name}</span>
              <span className="navi-konto-rolle">{rolleAnzeige(user.role, einblick)}</span>
            </span>
          </button>
          {/*
            DIE PRODUKTMARKE, KLEIN UND UNTERGEORDNET: wenn ein Monteur anruft
            und sagt „die App tut nicht", ist „Senklot" das Wort, mit dem das
            Büro den Support anspricht. Der Betrieb bleibt oben.
          */}
          <p className="navi-marke"><ProduktMarke hoehe={18} hell /></p>
        </div>
      </aside>

      {/* Inhalt */}
      {/*
        `min-w-0` IST HIER NICHT KOSMETIK, SONDERN DIE BREMSE: `main` ist das
        Flex-Geschwister der Navigation und könnte sonst nicht unter die
        Mindestbreite seines Inhalts schrumpfen — die ganze Seite liesse sich
        seitwärts schieben (gemessen bei 834 px, neun von achtundzwanzig
        Ansichten). Was wirklich breit ist (Tabellen), scrollt in seinem
        eigenen Behälter.
      */}
      {/* Neue Seiten starten oben, „Zurück“ stellt die Position wieder her (M2). */}
      <Seitenposition />
      {/* Nur sichtbar, wenn ein Seitenwechsel länger auf seinen Baustein wartet. */}
      <Ladebalken />
      {/* Ziehen zum Aktualisieren, als App vom Home-Bildschirm (F15). */}
      <ZiehenZumAktualisieren />
      {/* Eine neue Fehlermeldung ausserhalb des Bildes wird hereingeholt (G10). */}
      <FehlerInsBlickfeld />
      {/* Die eine Live-Verbindung der Nachrichten: Zahl im Menü und „es gibt Neues“ (M10/B09). */}
      <NachrichtenLive />
      <main
        id="inhalt"
        ref={inhalt}
        // Programmatisch fokussierbar (Sprunglink, Seitenwechsel), aber kein Tab-Halt.
        tabIndex={-1}
        className="hauptflaeche min-w-0 flex-1 pb-24 outline-none md:pb-6"
      >
        {/* Ganz oben im Inhalt, nicht in der Kopfleiste: dort wäre es auf dem
            Schreibtisch gar nicht zu sehen, wo es keine mobile Top-Bar gibt. */}
        <Verbindungsband />
        {/*
          Das Supportband steht UNTER dem Verbindungsband: fällt das Netz aus,
          ist das die dringendere Auskunft, und zwei Bänder übereinander
          sortieren sich dann von selbst nach Dringlichkeit.
        */}
        <Supportband />
        {/*
          FÜR DEN SUPPORT SELBST, nicht für den Betrieb. Es zeigt sich nur
          während eines Einblicks und sagt, in wessen Daten man gerade
          arbeitet — die Oberfläche sieht sonst aus wie jede andere.
        */}
        <Supportsitzung />
        {/*
          RECHTSTEXTE GEÄNDERT (E45): neue Unterauftragsverarbeiter für die
          Leitung, eine geänderte Datenschutzerklärung für alle — eine Zeile,
          bis sie gelesen ist.
        */}
        <RechtstextHinweis />
        <SeitenHilfeProvider>
          <BereichsKopf.Provider value={bereichsKopf}>
            <div ref={seite} className="inhalt">{children}</div>
          </BereichsKopf.Provider>
        </SeitenHilfeProvider>
        {/*
          Ab dem Tablet: der laufende Arbeitstag unten im Inhalt (am Telefon
          über der Reiterleiste). Neben `.inhalt`, nicht darin: beim
          Seitenwechsel blendet `.inhalt` ein, die Leiste soll stehen bleiben.
          An der Kante der Blätter steht sie über `--takt-breite`
          (lot-timer.css, E72).
        */}
        <TimerLeiste ort="breit" />
        {/* Am Telefon: so viel Platz wie die Timer-Leiste, damit das Letzte nicht darunter liegt. */}
        <div className="timer-platz" aria-hidden="true" />
      </main>
      <TimerLeiste ort="telefon" ref={timerLeiste} />

      {/*
        FUSSINSEL AM HANDY: die Bereiche der Rolle und „Mehr“. Der aktive trägt
        Lot, Fläche und kräftige Schrift; am Symbol hängt der Zähler, weil die
        Beschriftung darunter als Erstes gekürzt wird.
      */}
      <nav ref={reiterleiste} className="unten" aria-label="Hauptnavigation">
        {primary.map((b, i) => {
          const an = b.group === aktiverBereich?.group;
          const zeichen = b.items.find((i) => i.path === b.path) ?? b.items[0];
          return (
            <Fragment key={b.group}>
              {/* In der Mitte der Insel, auch für Tastatur und Vorlesen. */}
              {plusHier && i === 2 && (
                <button type="button" className="unten-plus" aria-label="Neu anlegen" title="Neu anlegen" onClick={() => setPlusOffen(true)}>
                  <span className="unten-plus-flaeche"><Icon name="plus" size={24} aria-hidden /></span>
                </button>
              )}
              <Link to={b.path} className={an ? 'unten-punkt-aktiv' : 'unten-punkt'} aria-current={an ? 'page' : undefined}>
                <span className="unten-lot" aria-hidden="true" />
                <span className="unten-symbol">
                  <NaviSymbol pfad={zeichen.zeichen ?? zeichen.path} ersatz={zeichen.icon} size={22} />
                  <span className="unten-zahl"><BereichZahl bereich={b} posten={posten} /></span>
                </span>
                <span className="unten-text">{b.short}</span>
              </Link>
            </Fragment>
          );
        })}
        {hasMore && (
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            /*
              DER NAME TRÄGT DAS SICHTBARE WORT UND DIE ZAHL. „Weitere
              Bereiche" überschrieb den Inhalt: die Summe (sr-only im
              Zaehler) wurde nie vorgelesen, und wer per Sprache „Mehr"
              sagt, traf den Knopf nicht (Prüflauf 25.09.2026, P4-08).
            */
            aria-label={
              Number.isFinite(mehrSumme) && mehrSumme >= 1
                ? `Mehr, ${mehrSumme} ${mehrSumme === 1 ? 'offener Posten' : 'offene Posten'}`
                : 'Mehr'
            }
            className={moreActive ? 'unten-punkt-aktiv' : 'unten-punkt'}
          >
            <span className="unten-lot" aria-hidden="true" />
            <span className="unten-symbol">
              <Icon name="more" size={22} />
              {/* Die Summe dessen, was der Knopf verdeckt. */}
              <span className="unten-zahl">
                <Zaehler
                  anzahl={mehrSumme}
                  was={mehrSumme === 1 ? 'offener Posten' : 'offene Posten'}
                />
              </span>
            </span>
            <span className="unten-text">Mehr</span>
          </button>
        )}
      </nav>

      {Schnellwahl && plusHier && <Schnellwahl offen={plusOffen} onSchliessen={() => setPlusOffen(false)} />}

      {/* „Mehr"-Blatt (Handy) */}
      <BottomSheet open={moreOpen} onClose={() => setMoreOpen(false)} label="Weitere Bereiche">
        {/* Die Suche zuoberst: wer hier landet, sucht etwas, das nicht unten steht. */}
        <button type="button" className="mehr-suche" onClick={() => { setMoreOpen(false); setSucheOffen(true); }}>
          <Icon name="lupe" size={20} aria-hidden="true" />
          Kunde, Baustelle, Rechnung …
        </button>
        {/*
          WAS UNTEN SCHON EIN BEREICH IST, STEHT HIER NICHT NOCH EINMAL: seine
          Seiten sind dort Reiter. Der Rest steht als eine ruhige Liste, jede
          Seite mit einem Tipp erreichbar.
        */}
        <nav className="mehr-liste" aria-label="Weitere Bereiche">
          {mehr.map((item, i) => (
            <Fragment key={item.path}>
            {/* Mehrere Seiten eines Bereichs stehen unter seinem Namen, wie in der Leiste am Schreibtisch; eine einzelne braucht keinen. */}
            {item.group !== mehr[i - 1]?.group && mehr[i + 1]?.group === item.group && <p className="mehr-gruppe">{groups.find((b) => b.group === item.group)?.label ?? item.group}</p>}
            <NavLink
              to={item.path}
              onClick={() => setMoreOpen(false)}
              className={({ isActive }) => mehrPunkt({ isActive: isActive || item.path === auchAktiv })}
              data-absatz={i > 0 && item.group !== mehr[i - 1].group && mehr[i + 1]?.group !== item.group ? '' : undefined}
            >
              <NaviSymbol pfad={item.zeichen ?? item.path} ersatz={item.icon} size={20} />
              <span className="truncate">{item.label}</span>
              <ZeilenHinweis item={item} posten={posten} />
              {/* Ohne Zahl schiebt der Pfeil sich selbst nach rechts; mit Zahl steht er gleich daneben. */}
              <Icon name="weiter" size={16} className={`mehr-pfeil ${item.hinweis ? '' : 'ml-auto'}`} />
            </NavLink>
            </Fragment>
          ))}
        </nav>
      </BottomSheet>

      {/* Profil hinter den Initialen (Handy und Tablet) */}
      <BottomSheet open={profilOpen} onClose={() => setProfilOpen(false)} label="Profil" auchBreit>
        {/*
          EINE LINKE KANTE IM PROFIL (E72, 09.11.2026): Kürzel, Symbole der
          Zeilen und die Beschriftung des Darstellungsschalters stehen auf
          derselben Flucht (12 px im Blatt wie das Polster von `mehr-punkt`);
          vorher 20, 28 und 24 px.
        */}
        <div className="flex items-center gap-3 px-3">
          <Avatar name={user.name} size={48} />
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-ink">{user.name}</p>
            <p className="truncate text-meta text-ink-muted">{rolleAnzeige(user.role, einblick)}</p>
            <p className="truncate text-meta text-ink-muted">{kontoAnzeige(user.email)}</p>
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-0.5 border-t border-line pt-3">
          <NavLink to="/settings/meldungen" onClick={() => setProfilOpen(false)} className={mehrPunkt}>
            {/* So heißt die Seite, auf der man landet (navigation.ts,
                Unterseite `meldungen`): Passwort UND Meldungen (P4-17) —
                mit demselben Zeichen wie im Menü, nicht mit der Glocke (D1-I18). */}
            <NaviSymbol pfad={KONTO_ZEICHEN} ersatz="contact" size={20} />
            <span>Mein Konto</span>
          </NavLink>
          <ProblemMelden
            ausloeser={(oeffnen) => (
              <button type="button" onClick={oeffnen} className="mehr-punkt">
                <Icon name="mail" size={20} className="shrink-0" />
                <span>Problem melden</span>
              </button>
            )}
          />
          {/*
            MIT SICHTBARER BESCHRIFTUNG (E72, N13): im Profil stand der Schalter
            allein, ohne zu sagen, was er schaltet. Ein Tipp auf das Wort schaltet
            mit (das Etikett gehört zum Knopf).
          */}
          <label className="mehr-punkt">
            <Icon name="sun" size={20} className="shrink-0" />
            <span className="flex-1">Dunkle Darstellung</span>
            <DarstellungsSchalter darstellung={darstellung} onChange={setDarstellung} />
          </label>
        </div>
        <Button
          variant="secondary"
          className="mt-3 w-full"
          onClick={() => {
            setProfilOpen(false);
            void abmelden();
          }}
        >
          Abmelden
        </Button>
        {/*
          WELCHE FASSUNG LAEUFT HIER. Aus dem Betrieb gemeldet: „keine deiner
          Aenderungen ist in der App vorhanden." Der Deploy meldete Erfolg,
          das Telefon zeigte etwas anderes — und niemand konnte nachsehen.
          Eine Zeile mit Datum und Uhrzeit beendet das Ratespiel.
        */}
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-center text-xs text-ink-muted">Fassung {FASSUNG}</p>
          {/* Der Knopf steht genau hier, weil hier die Frage entsteht. */}
          <AppErneuern />
          <RechtLinks className="mt-3 text-center text-xs text-ink-muted" />
        </div>
      </BottomSheet>

      {Suchfenster && <Suchfenster offen={sucheOffen} onSchliessen={() => setSucheOffen(false)} />}

      <ConfirmDialog
        open={!!ungesendet}
        title={ungesendet?.offen || ungesendet?.gesichert ? 'Noch nicht gesendet' : 'Noch nicht gespeichert'}
        message={[
          /*
            KURZ, ABER NICHT WENIGER GESAGT (D1-T23, Durchsicht 23.11.2026):
            was liegt da, und dass es erst nach einer Anmeldung auf diesem
            Gerät hinausgeht. „Ohne Empfang gespeichert“ und „Besser: erst
            Empfang abwarten“ sagten dasselbe ein zweites Mal.
            „Vorgänge“, nicht „Buchungen“: seit E49 liegen hier auch Handwerksscheine und ihre Fotos.
          */
          ungesendet?.offen
            ? `${ungesendet.offen === 1 ? 'Ein Vorgang liegt' : `${ungesendet.offen} Vorgänge liegen`} noch ungesendet auf diesem Gerät ` +
              '(Zeitbuchung, Anforderung oder Handwerksschein). ' +
              `Nach dem Abmelden ${ungesendet.offen === 1 ? 'geht er' : 'gehen sie'} erst hinaus, wenn du dich auf diesem Gerät wieder anmeldest.`
            : '',
          ungesendet?.gesichert
            ? `${ungesendet.gesichert === 1 ? 'Ein Handwerksschein, den der Server nicht angenommen hat, liegt' : `${ungesendet.gesichert} Handwerksscheine, die der Server nicht angenommen hat, liegen`} ` +
              'samt Unterschriften nur auf diesem Gerät. ' +
              `Nach dem Abmelden siehst du ${ungesendet.gesichert === 1 ? 'ihn' : 'sie'} erst wieder, wenn du dich hier anmeldest.`
            : '',
          ungesendet?.begonnen
            ? `${ungesendet.begonnen === 1 ? 'Ein begonnener Handwerksschein ist' : `${ungesendet.begonnen} begonnene Handwerksscheine sind`} noch nicht gespeichert. ` +
              'Diese Eingaben löscht das Abmelden.'
            : '',
        ].filter(Boolean).join(' ')}
        confirmLabel="Trotzdem abmelden"
        onConfirm={async () => {
          await signOut();
          setUngesendet(null);
        }}
        onCancel={() => setUngesendet(null)}
      >
        {/*
          K-6: der sichere Weg zuerst — wer das Gerät abgibt, gibt den Stand
          vorher als PDF aus. „Nicht angekommen“ steht in den Handwerksscheinen.
        */}
        {ungesendet?.gesichert ? (
          <Button variant="secondary" onClick={() => { setUngesendet(null); navigate('/worksheets'); }}>
            Zuerst als PDF ausgeben
          </Button>
        ) : null}
      </ConfirmDialog>
    </div>
    </KopfTitelKontext.Provider>
    </ZeitsitzungAnbieter>
  );
}
