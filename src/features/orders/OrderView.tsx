import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import Adressfilter from '@/components/Adressfilter';
import { katalogSeite, katalogBeobachten, katalogNachIds, lagerFrei, type LagerStand } from '@/lib/db/materials';
import { gefundenUeberText, type MitNummer } from '@/lib/katalogTreffer';
import { Bereit, Wert } from '@/components/Wert';
import { imLager, istKnapp, knappGrenze } from './lagerartikel';
import {
  createMaterialOrderOhneEmpfang,
  subscribeOwnOrders,
  updateOrderStatus,
  anforderungEiligSetzen,
  anforderungMengeAendern,
  anforderungZurueckziehen,
} from '@/lib/db/materialOrders';
import { TeilmengeFeld } from './Teilmenge';
import AbholFrageFeld from './AbholFrageFeld';
import { useAbholFrage } from './useAbholFrage';
import { abholTeil, teilwahl } from './teilmengeWahl';
import type { WithId } from '@/lib/db/core';
import type { Material, MaterialOrder } from '@/types';
import Card from '@/components/Card';
import Button from '@/components/Button';
import { Listenleiste, MehrAnzeigen } from '@/components/LotBausteine';
import Hinweiszeile from '@/components/Hinweiszeile';
import { Marke, Warnung } from '@/components/Badge';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import StatusBadge from '@/components/StatusBadge';
import PageHeader from '@/components/PageHeader';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import Angaben, { Nummer } from '@/components/Angaben';
import { InputField } from '@/components/Field';
import BaustellenSelect from '@/components/BaustellenSelect';
import { useBaustelleVorbelegung } from '@/features/projects/useBaustelleVorbelegung';
import { useBaustellenNachNummer } from '@/features/projects/useBaustellenNachNummer';
import { VORBELEG_TEXT, zuletztMerken, type VorbelegGrund } from '@/lib/baustelleVorbelegen';
import InfoHint from '@/components/InfoHint';
import { useToast } from '@/components/Toast';
import { useAdressSuche } from '@/lib/useAdressSuche';
import { vorgemerktMeldung } from '@/lib/sync/ausgangsfach';
import { WARENKORB_ERGAENZT, warenkorbAendern, warenkorbLesen, type CartLine } from './warenkorb';
import { LoadingState, ErrorState, EmptyState, TeilFehler } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { datumKurz, tagKurz } from '@/lib/datum';
import { todayStr } from '@/lib/time';
import { menge as mengeAnzeige } from '@/lib/menge';
import { abschlussText, herkunftFragen } from './abschlussText';
import EinheitFeld from '@/components/EinheitFeld';
import AnforderungFenster from './AnforderungFenster';
import { useZuletztAngefordert, ZULETZT_TAGE } from './zuletztAngefordert';
import { beschaffungStand, wienerTag } from './anforderungStand';
import RetoureFenster, { type RetoureVorbelegt } from './RetoureFenster';
import MeinFahrzeug from './MeinFahrzeug';
import { zahlAlsText, zahlOder } from '@/lib/zahl';
import { mengeFehler, mengeMitKomma } from '@/lib/einheit';
import { fmtMenge } from '@/lib/belegLayout';
import Schalter from '@/components/Schalter';

/** Gruppen höchstens 20 Zeilen (Regel 4), dann „und N weitere anzeigen“. */
const JE_SEITE = 20;

/** Die zwei Herkünfte beim Abholen (C7, E89) — mit dem, was sie am Bestand bewirken. */
const HERKUNFT = [
  ['lager', 'Aus dem Lager genommen', 'bucht vom Lagerbestand ab'],
  ['haendler', 'Beim Händler mitgenommen', 'der Lagerbestand bleibt'],
] as const;

/** Material anfordern, eigene Anforderungen verfolgen, Retouren erfassen. */
/** Wie viele eigene Anforderungen geladen werden — angesehen wird das Laufende. */
const EIGENE_ANFORDERUNGEN = 100;

export default function OrderView() {
  const { user, company } = useAuth();
  /** „Knapp ohne Mindestmenge“ des Betriebs (M-15); `null`: aus. */
  const grenze = knappGrenze(company);
  const toast = useToast();
  /*
    STAND AUS DER ADRESSE (Startseite, Nachtest 01.10.2026): „Material
    abholbereit →“ landet bei „Meine Anforderungen“, nur Abholbereites. Bis
    zum Umbau ein eigener Reiter; jetzt springt `?reiter=meine` zum Abschnitt
    unter dem Katalog.
  */
  const [adresse] = useSearchParams();
  const zuMeinen = adresse.get('reiter') === 'meine';
  const nurAbholbereit = adresse.get('status') === 'Abholbereit';
  const meineRef = useRef<HTMLElement>(null);
  const zuMeinenSpringen = () => meineRef.current?.scrollIntoView?.({ block: 'start' });
  useEffect(() => {
    if (zuMeinen) zuMeinenSpringen();
  }, [zuMeinen]);
  /** Wie viele Artikel, eigene und erledigte Anforderungen stehen (je 20, dann „und N weitere“). */
  const [artikelGezeigt, setArtikelGezeigt] = useState(JE_SEITE);
  const [meineGezeigt, setMeineGezeigt] = useState(JE_SEITE);
  const [erledigtGezeigt, setErledigtGezeigt] = useState(JE_SEITE);
  /*
    DIE RETOURE STEHT IM SEITENFENSTER. Aus der Rüstliste eines Einsatzes
    kommt man mit `?retoure=1&baustelle=…` gleich hinein, die Baustelle
    vorbelegt — dort, wo man merkt, dass etwas übrig ist.
  */
  const [retoureOffen, setRetoureOffen] = useState(adresse.get('retoure') === '1');
  /** „Zurückgeben“ an einer abgeholten Anforderung (V11): alles vorbelegt. */
  const [retoureVorbelegt, setRetoureVorbelegt] = useState<RetoureVorbelegt | null>(null);
  const retoureBaustelle = adresse.get('baustelle') ?? '';
  /*
    DER KATALOG KOMMT SEITENWEISE VOM SERVER (Mengengerüst, 18.10.2026):
    die ersten zwanzig nach Namen, „und N weitere“ holt die nächsten, und
    gesucht wird auf dem Server — in Bezeichnung, Kategorie und
    Artikelnummer wie bisher. Bis dahin lud die Seite bis zu tausend Artikel
    (gemessen dreimal, 1,8 MB) und suchte nur in diesen; aus einem
    eingespielten Großhandelskatalog fand der Monteur so nur, was zufällig
    unter den ersten tausend lag.
  */
  const [seite, setSeite] = useState<{ zeilen: MitNummer<WithId<Material>>[]; gesamt: number } | null>(null);
  /** Der Katalog liess sich nicht holen — eigen, damit ein Neuladen nicht den Fehler einer Retoure wegwischt. */
  const [katalogFehler, setKatalogFehler] = useState<string | null>(null);
  const materials = useMemo(() => seite?.zeilen ?? [], [seite]);
  /*
    WAS FREI IST, NICHT WAS IM REGAL STEHT (Testbericht 30.09.2026, G19):
    „5 Stk (knapp)“, obwohl 3 davon zugesagt oder für einen Einsatz geplant
    waren. Die Zahl kommt aus der Datenbank; bleibt sie aus, steht der
    Bestand. Bis zur ersten Antwort ein Platzhalter — sonst stand erst der
    Bestand und Augenblicke später das Freie (Analyse 10.10.2026).
  */
  const [frei, setFrei] = useState<Map<string, LagerStand> | null>(null);
  const [freiFertig, setFreiFertig] = useState(false);
  useEffect(() => {
    if (!user) return;
    let weg = false;
    Promise.resolve()
      .then(() => lagerFrei(materials.map((m) => m.id)))
      .then((k) => { if (!weg) setFrei(k); })
      .catch(() => undefined)
      .finally(() => { if (!weg && materials.length > 0) setFreiFertig(true); });
    return () => { weg = true; };
  }, [user, materials]);
  const [myOrders, setMyOrders] = useState<WithId<MaterialOrder>[]>([]);
  /*
    Kamen die eigenen Anforderungen schon? Vorher stand bis dahin „Meine
    Anforderungen (0) – Keine offenen Bestellungen“ (gemessen sechs Sekunden
    im langsamen Netz, Analyse 10.10.2026) — eine Auskunft, die keine war.
  */
  const [meineGeladen, setMeineGeladen] = useState(false);
  /*
    DIE EIGENEN ANFORDERUNGEN KAMEN NICHT (V10, 13.11.2026): vorher stand dann
    „Keine offenen Bestellungen“ und „Noch nichts erledigt“ — eine Leere, die
    keine war. Jetzt sagt die Karte, dass nicht geladen wurde, und bietet das
    Neuladen an.
  */
  const [meineFehler, setMeineFehler] = useState(false);
  const [loading, setLoading] = useState(true);
  /** Ein Nebenladevorgang ist ausgefallen — der Katalog steht trotzdem. */
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /*
    DER FEHLER DES ABSCHICKENS STEHT AN DER LEISTE, an der abgeschickt wurde.
    Oben auf der Seite sähe ihn am Telefon niemand, der unten auf den Knopf
    getippt hat.
  */
  const [korbFehler, setKorbFehler] = useState<string | null>(null);

  // Warenkorb übersteht einen Reload — auf der Baustelle geht die Verbindung
  // oder die App schon mal verloren, bevor abgeschickt wurde.
  // Hier steht nur, was gezeigt wird; geändert wird der Korb auf dem Gerät (`korbAendern`).
  const [cart, setCart] = useState<CartLine[]>([]);
  /*
    DIE BAUSTELLE KOMMT MIT (B2/B3, E83). Vom Einsatz aus steht sie in der
    Adresse (`?projekt=`); sonst nach der einen Regel: laufender Arbeitstag,
    Einsatz von heute, zuletzt benutzt. Belegt wird nur das leere,
    unberührte Feld; darunter steht, woher der Wert kommt.
  */
  const projektAusAdresse = adresse.get('projekt') ?? '';
  const [projectNumber, setProjectNumber] = useState(projektAusAdresse);
  const [vorbelegt, setVorbelegt] = useState<VorbelegGrund | null>(null);
  const [baustelleBeruehrt, setBaustelleBeruehrt] = useState(!!projektAusAdresse);
  const [note, setNote] = useState('');
  /** Bis wann gebraucht (D1-C3) — wie die Notiz für den ganzen Korb, freiwillig. */
  const [bisWann, setBisWann] = useState('');
  const [urgent, setUrgent] = useState(false);
  /*
    DER ARTIKEL AUS „SUCHEN ODER SPRINGEN“ (E91) steht als `?suche=` in der
    Adresse — auch, wenn die Seite schon offen war.
  */
  const [search, setSearch] = useState(() => adresse.get('suche') ?? '');
  useAdressSuche(setSearch);
  /** Ein Artikel, den der Katalog nicht kennt — frei getippt. */
  const [freiName, setFreiName] = useState('');
  const [freiMenge, setFreiMenge] = useState('1');
  /*
    DIE EINHEIT DER FREIEN ZEILE (M8): bei „Rohr ×30“ wusste das Lager nicht,
    ob Meter oder Stangen. Freiwillig — leer bleibt es wie bisher.
  */
  const [freiEinheit, setFreiEinheit] = useState('');
  const [toPickUp, setToPickUp] = useState<WithId<MaterialOrder> | null>(null);
  /** Beim Abholen, solange nichts bereitgestellt ist (C7, E89): aus dem Lager oder vom Händler. */
  const [herkunft, setHerkunft] = useState<'lager' | 'haendler'>('lager');
  /** Wie viel abgeholt wurde (M5) — leer heißt: alles. */
  const [abholMenge, setAbholMenge] = useState('');
  /** Frei getippt in anderer Einheit als im Regal: wie viel davon in der des Artikels mitging. */
  const abholFrage = useAbholFrage(toPickUp, abholMenge, !!toPickUp && herkunftFragen(toPickUp) && herkunft === 'haendler');
  /** Die Anforderung im Seitenfenster (C7, E89). */
  const [fenster, setFenster] = useState<WithId<MaterialOrder> | null>(null);
  /** Nachträglich eilig (17 F) — mit Rückfrage, weil andere davon eine Meldung bekommen. */
  const [eilFrage, setEilFrage] = useState<WithId<MaterialOrder> | null>(null);
  /** Neu holen, wenn „Abgeholt“ einen veralteten Stand traf (Runde 7, R7-M3). */
  const [neuLaden, setNeuLaden] = useState(0);

  useEffect(() => {
    if (!user) return;
    // Siehe StockView: ein stumm gescheitertes Abo sieht aus wie „nichts da".
    const unsubO = subscribeOwnOrders(
      user.companyId,
      user.uid,
      EIGENE_ANFORDERUNGEN,
      (rows) => {
        setMyOrders(rows);
        setMeineFehler(false);
        setMeineGeladen(true);
      },
      () => {
        setMeineFehler(true);
        setMeineGeladen(true);
      },
    );
    return unsubO;
  }, [user, neuLaden]);

  /*
    DIE BAUSTELLEN, DIE HIER GENANNT WERDEN (L-6): die gewählte, die des Korbs
    und die der Eilfrage — für den Kundennamen und ob eine Projektleitung
    zugeteilt ist. Die Auswahl selbst holt ihre Liste (`BaustellenSelect`).
  */
  const genannt = useMemo(
    () => [projectNumber, ...cart.map((l) => l.projectNumber), eilFrage?.projectNumber ?? ''],
    [projectNumber, cart, eilFrage],
  );
  const { projects, fehler: baustellenFehler, dazu: baustelleDazu } = useBaustellenNachNummer(user?.companyId, genannt);
  useEffect(() => { if (baustellenFehler) setNebenFehler('Die Baustellen'); }, [baustellenFehler]);

  // Nur, was die Auswahl auch anbietet: eine abgeschlossene Baustelle wird nicht vorbelegt.
  const vorbelegung = useBaustelleVorbelegung({ aktiv: !baustelleBeruehrt, nurLaufende: true });
  useEffect(() => {
    if (baustelleBeruehrt || !vorbelegung) return;
    setBaustelleBeruehrt(true);
    if (projectNumber) return;
    setProjectNumber(vorbelegung.nr);
    setVorbelegt(vorbelegung.grund);
  }, [vorbelegung, baustelleBeruehrt, projectNumber]);

  /** Der Suchbegriff, wie er an den Server geht — kurz nach dem letzten Tastendruck, nicht je Taste. */
  const [begriff, setBegriff] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setBegriff(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);
  /** Ändert sich im Katalog etwas (oder steht der Kanal wieder), wird die Seite neu geholt. */
  const [katalogStand, setKatalogStand] = useState(0);
  useEffect(() => {
    if (!user) return;
    return katalogBeobachten(user.companyId, () => setKatalogStand((n) => n + 1));
  }, [user]);
  useEffect(() => {
    if (!user) return;
    // Eine überholte Antwort (inzwischen anders gesucht oder mehr verlangt) setzt nichts mehr.
    let weg = false;
    // Ausgelaufenes nicht neu anfordern — außer dem Rest, der noch im Lager liegt.
    katalogSeite(user.companyId, begriff, artikelGezeigt, { nurAnforderbar: true })
      .then((s) => {
        if (weg) return;
        setSeite(s);
        setKatalogFehler(null);
      })
      .catch((e) => { if (!weg) setKatalogFehler(grundAus(e, 'Der Katalog konnte nicht geladen werden.')); })
      .finally(() => { if (!weg) setLoading(false); });
    return () => { weg = true; };
  }, [user, begriff, artikelGezeigt, katalogStand]);

  // Korb des angemeldeten Nutzers laden, sobald er feststeht — und nach jeder Änderung.
  useEffect(() => {
    if (!user) return;
    const lesen = () => setCart(warenkorbLesen(user.companyId, user.uid));
    lesen();
    /*
      AUCH VON AUSSEN: „Erneut anfordern“ aus der Meldung (S-5), ein Senden,
      das noch läuft, nachdem man die Seite verlassen hatte — und ein zweiter
      Tab (`storage`).
    */
    window.addEventListener(WARENKORB_ERGAENZT, lesen);
    window.addEventListener('storage', lesen);
    return () => {
      window.removeEventListener(WARENKORB_ERGAENZT, lesen);
      window.removeEventListener('storage', lesen);
    };
  }, [user]);

  function korbAendern(aendern: (korb: CartLine[]) => CartLine[]) {
    if (user) warenkorbAendern(user.companyId, user.uid, aendern);
  }

  /**
   * Hat die gewaehlte Baustelle ueberhaupt jemanden, den eine Eilmeldung
   * erreicht? Wenn nicht, sagt die Oberflaeche das VOR dem Absenden — sonst
   * wartet der Monteur auf jemanden, der nie verstaendigt wurde.
   */
  /** Hat die Baustelle eine Projektleitung? `null`, solange ihr Datensatz fehlt — das ist nicht „keine“. */
  const leitungVon = (nummer: string): boolean | null => {
    const p = projects.find((x) => x.projectNumber === nummer);
    return p ? (p.projectManagers ?? []).length > 0 : null;
  };
  /** Wen „Eilig“ erreicht — dieselbe Auskunft wie beim Anlegen („Eilzustellung“): ohne Projektleitung niemanden. */
  const eilFolge = (nummer = ''): string => {
    const leitung = leitungVon(nummer);
    if (leitung === null) return '. Ist der Baustelle eine Projektleitung zugeteilt, wird sie verständigt.';
    return leitung
      ? ', und die Projektleitung der Baustelle wird verständigt — sie kann es auf dem Weg mitnehmen.'
      : '. Dieser Baustelle ist keine Projektleitung zugeteilt — eine Eilmeldung erreicht dort niemanden.';
  };


  /*
    ZULETZT ANGEFORDERT (C5, E89): die eigenen letzten Artikel dieser
    Baustelle, sonst der letzten vier Wochen. Die Artikel kommen aus dem
    Katalog — was nicht auf der geladenen Seite steht, wird nachgeholt.
  */
  const zuletzt = useZuletztAngefordert(projectNumber, meineGeladen ? myOrders : null);
  const [zuletztDazu, setZuletztDazu] = useState<Map<string, WithId<Material> | null>>(new Map());
  const zuletztFehlen = zuletzt.artikel
    .map((a) => a.materialId)
    .filter((id) => !zuletztDazu.has(id) && !materials.some((m) => m.id === id))
    .sort()
    .join('|');
  useEffect(() => {
    if (!user || !zuletztFehlen) return;
    let weg = false;
    katalogNachIds(user.companyId, zuletztFehlen.split('|'))
      .then((artikel) => {
        if (weg) return;
        // Auch was nicht (mehr) da ist, gilt als gefragt — sonst fragte jeder Durchlauf neu.
        setZuletztDazu((alt) => {
          const neu = new Map(alt);
          for (const id of zuletztFehlen.split('|')) if (!neu.has(id)) neu.set(id, null);
          for (const m of artikel) neu.set(m.id, m);
          return neu;
        });
      })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [user, zuletztFehlen]);
  const zuletztZeilen = zuletzt.artikel
    .map((a) => ({ ...a, m: materials.find((m) => m.id === a.materialId) ?? zuletztDazu.get(a.materialId) ?? undefined }))
    // Ausgelaufenes nur, solange noch etwas im Lager liegt — wie im Katalog darunter.
    .filter((a): a is typeof a & { m: WithId<Material> } => !!a.m && (!a.m.ausgelaufen || (a.m.stock ?? 0) > 0));

  const activeOrders = useMemo(
    () => myOrders.filter((o) => o.status !== 'Erledigt' && o.transactionType !== 'return'
      && (!nurAbholbereit || o.status === 'Abholbereit')),
    [myOrders, nurAbholbereit],
  );
  const doneOrders = useMemo(
    () => myOrders.filter((o) => o.status === 'Erledigt' || o.transactionType === 'return'),
    [myOrders],
  );

  /*
    NICHT IM KATALOG (Launch-Check 25.09.2026). Der Monteur konnte nur
    anfordern, was die Verwaltung schon angelegt hatte — der Katalog eines
    Betriebs ist nie vollständig, und die Alternative war der Anruf. Die
    Anforderung trägt dann keinen Katalogartikel; die Verwaltung beschafft
    ihn wie jeden anderen, meist über die Einkaufsliste.
  */
  function freiHinzufuegen() {
    const name = freiName.trim();
    const menge = zahlOder(freiMenge, NaN);
    if (!name || !(menge > 0)) return;
    korbAendern((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(), materialId: '', materialName: name, quantity: menge, projectNumber, isUrgent: urgent && !!projectNumber,
        ...(freiEinheit ? { einheit: freiEinheit } : {}),
      },
    ]);
    setFreiName('');
    setFreiMenge('1');
    setFreiEinheit('');
  }

  /** Die Zeile der Liste für diesen Artikel, die gewählte Baustelle und den Eil-Haken. */
  function passtZurZeile(l: CartLine, materialId: string) {
    return !l.unterwegs && l.materialId === materialId && l.projectNumber === projectNumber && !!l.isUrgent === (urgent && !!projectNumber);
  }

  /**
   * Die Menge eines Artikels in der Liste setzen (C1, E89): 0 nimmt ihn
   * heraus. Gleiches Material auf derselben Baustelle bleibt eine Zeile —
   * sonst stünden drei Zeilen „×1“ in der Anforderung.
   */
  function mengeImKorb(m: WithId<Material>, menge: number) {
    korbAendern((prev) => {
      const i = prev.findIndex((l) => passtZurZeile(l, m.id));
      if (menge <= 0) return i >= 0 ? prev.filter((_, x) => x !== i) : prev;
      if (i >= 0) {
        const copy = [...prev];
        copy[i] = { ...copy[i], quantity: menge };
        return copy;
      }
      return [
        ...prev,
        {
          id: crypto.randomUUID(),
          materialId: m.id,
          materialName: m.name,
          quantity: menge,
          projectNumber,
          // Ohne Baustelle gibt es keine zustaendige Projektleitung, also
          // auch keine Eilzustellung — der Haken wird dann nicht uebernommen.
          isUrgent: urgent && !!projectNumber,
        },
      ];
    });
  }

  async function submitCart() {
    if (!user || cart.length === 0) return;
    // Getippt lässt sich auch ein vergangener Tag (`min` gilt nur in der Auswahl).
    if (bisWann && bisWann < todayStr()) {
      setKorbFehler('„Bis wann“ liegt in der Vergangenheit — bitte den Tag ändern oder leeren.');
      return;
    }
    setSaving(true);
    setKorbFehler(null);
    /*
      ZEILE FÜR ZEILE, und jede verlässt den Korb AUF DEM GERÄT, sobald sie
      angekommen oder vorgemerkt ist (Prüfung 24.12.2026). Bis dahin wurde er
      erst am Ende ersetzt: wer währenddessen die Seite verließ, fand alles
      noch einmal vor und schickte es doppelt; was währenddessen dazukam,
      verschwand ungesendet. Gesendet wird, was beim Tipp im Korb lag, in der
      Fassung von jetzt — was inzwischen herausgenommen wurde, nicht mehr.
    */
    const { companyId, uid } = user;
    let versucht = 0;
    let gescheitert = 0;
    let letzteBaustelle: string | undefined;
    /*
      DER GRUND JE POSITION (M8): vorher verwarf die Schleife den Fehler und
      meldete nur die Zahl. Ein alter Korb mit inzwischen gelöschtem Artikel
      oder geänderter Einheit scheiterte bei jedem Versuch, ohne dass jemand
      erfuhr, warum.
    */
    const gruende: string[] = [];
    // Ohne Empfang bestätigt der Server nichts; die Anforderung liegt dann im
    // lokalen Zwischenspeicher und geht später raus. Das muss der Monteur
    // erfahren, sonst tippt er sie im Keller ein zweites Mal.
    let vorgemerkt = false;
    for (const id of warenkorbLesen(companyId, uid).map((l) => l.id)) {
      let line: CartLine | undefined;
      warenkorbAendern(companyId, uid, (korb) => korb.map((l) => (l.id === id ? (line = { ...l, unterwegs: true }) : l)));
      if (!line) continue;
      versucht += 1;
      try {
        const stand = await createMaterialOrderOhneEmpfang(companyId, {
          // Leer heisst „frei getippt" — in der Datenbank ist das kein Artikel.
          materialId: line.materialId || null,
          materialName: line.materialName,
          quantity: line.quantity,
          ...(line.einheit ? { einheit: line.einheit } : {}),
          // DIE NOTIZ WIRD HIER GENOMMEN, NICHT BEIM HINZUFÜGEN. Das Feld
          // erscheint erst, wenn schon etwas im Korb liegt — eine Notiz, die
          // beim Hinzufügen an die Position gehängt wurde, war also immer
          // leer, und was danach getippt wurde, ging beim Absenden still
          // verloren. Gefunden beim Probelauf.
          note: note.trim() || line.note || '',
          ...(bisWann || line.gebrauchtBis ? { gebrauchtBis: bisWann || line.gebrauchtBis } : {}),
          projectNumber: line.projectNumber,
          isUrgent: !!line.isUrgent,
          status: 'Offen',
          transactionType: 'order',
          userId: uid,
          userName: user.name,
          source: 'manual',
        }, id);
        if (stand === 'queued') vorgemerkt = true;
        letzteBaustelle = line.projectNumber;
        warenkorbAendern(companyId, uid, (korb) => korb.filter((l) => l.id !== id));
      } catch (err) {
        gescheitert += 1;
        gruende.push(`${line.materialName}: ${grundAus(err, 'nicht gesendet')}`);
        // Abgelehnt, nichts ist angekommen: die Zeile lässt sich wieder ändern.
        warenkorbAendern(companyId, uid, (korb) => korb.map((l) => (l.id === id ? { ...l, unterwegs: undefined } : l)));
      }
    }
    setSaving(false);
    if (versucht === 0) return;
    if (gescheitert === 0) {
      setNote('');
      setBisWann('');
      zuletztMerken(companyId, uid, letzteBaustelle);
      if (vorgemerkt) toast.info(vorgemerktMeldung('Anforderung abgeschickt'));
      else toast.success('Anforderung abgeschickt');
      // Zur Verfolgung: dort steht die Anforderung jetzt mit ihrem Stand.
      zuMeinenSpringen();
    } else {
      setKorbFehler(
        // Je Position eine Zeile (`.korb-fehler` bricht an Zeilenenden um).
        [
          `${gescheitert} von ${versucht} Positionen konnten nicht gesendet werden. Sie bleiben im Warenkorb.`,
          ...gruende,
        ].join('\n'),
      );
    }
  }


  /** „Abgeholt“ — die Rückfrage beginnt immer bei „Aus dem Lager“, wie bisher gebucht wurde. */
  function abholen(o: WithId<MaterialOrder>) {
    setHerkunft('lager');
    setAbholMenge(zahlAlsText(o.quantity));
    setToPickUp(o);
  }

  if (!user) return null;

  /** Für wen der Korb ist — eine Baustelle, mehrere oder keine. */
  const korbBaustellen = [...new Set(cart.map((l) => l.projectNumber))];
  const korbZiel =
    korbBaustellen.length > 1
      ? `für ${korbBaustellen.length} Baustellen`
      : korbBaustellen[0]
        ? `für ${projects.find((p) => p.projectNumber === korbBaustellen[0])?.customerName ?? korbBaustellen[0]}`
        : 'ohne Baustelle';

  /** Die Einheit einer Korbzeile — der Korb merkt sie nur bei frei Getipptem. */
  const einheitVon = (l: CartLine) =>
    l.einheit ?? materials.find((m) => m.id === l.materialId)?.unit ?? zuletztDazu.get(l.materialId)?.unit;

  return (
    <div className="material-seite space-y-3 lg:space-y-5">
      <PageHeader
        title="Material anfordern"
        subtitle="Anfordern, Lieferung verfolgen, zurückgeben"
        hilfe={
          <>
            Angefordert wird von der Baustelle bei der Projektleitung.
            Baustelle wählen, Artikel mit „In die Liste“ sammeln und unten abschicken. Darunter
            stehen die eigenen Anforderungen mit ihrem Stand. Was von der Baustelle übrig ist, geht
            über „Material zurückgeben“ ans Lager.
          </>
        }
      />

      {nebenFehler && <TeilFehler was={nebenFehler} />}

      {/* Eine Zeile statt einer eigenen Karte: vorher stand die
          Baustellenauswahl wie eine Hürde vor dem Katalog und schob ihn
          auf dem Telefon unter den Falz. Die Notiz ist in den Warenkorb
          gewandert — sie gehört zum Absenden, nicht zum Suchen.
          SO BREIT WIE EIN FORMULAR (E72, 09.11.2026, Regel R5): frei über die
          Seite gezogen war die Auswahl am Schreibtisch 1128 px breit — für
          einen Baustellennamen. */}
      <div className="formular space-y-2">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1">
            <BaustellenSelect
              id="oproject"
              label="Für welche Baustelle?"
              companyId={user.companyId}
              value={projectNumber}
              onChange={(nr, p) => {
                // Von Hand gewählt: ab jetzt keine Vorbelegung mehr, und der Satz darunter fällt weg.
                // Der Nachtrag des Datensatzes meldet dieselbe Nummer — das ist keine Wahl.
                if (nr !== projectNumber) {
                  setBaustelleBeruehrt(true);
                  setVorbelegt(null);
                }
                setProjectNumber(nr);
                // Den Datensatz mit aufnehmen: die Warenkorbzeilen und die
                // Prüfung auf eine zuständige Projektleitung schlagen hier
                // nach. Ohne ihn stünde bei einer abgeschlossenen
                // Baustelle die nackte Nummer statt des Kundennamens.
                if (p) baustelleDazu(p);
              }}
            />
            {vorbelegt && projectNumber && (
              <p className="mt-1 text-meta text-ink-muted">{VORBELEG_TEXT[vorbelegt]}</p>
            )}
          </div>
        </div>
        {/* Direkt unter der Baustelle, weil er von ihr abhaengt: ohne
            Baustelle gibt es keine zustaendige Projektleitung und damit
            niemanden, den eine Eilmeldung erreichen koennte. */}
        <div className="flex flex-wrap items-center gap-2">
          <Schalter
            id="ourgent"
            label="Eilzustellung"
            an={urgent && !!projectNumber}
            gesperrt={!projectNumber}
            onChange={(wert) => setUrgent(wert)}
          />
          <InfoHint about="Eilzustellung">
            Die Projektleitung der Baustelle wird sofort verständigt — bei der Anforderung
            und noch einmal, sobald das Material abholbereit ist. So kann sie es auf dem
            Weg mitnehmen.
          </InfoHint>
          {/* Bleibt sichtbar statt im „i" zu verschwinden: ein
              ausgegrautes Kaestchen ohne Begruendung ist eine Sackgasse,
              und die Zeile verschwindet, sobald eine Baustelle steht. */}
          {!projectNumber && (
            <p className="basis-full text-meta text-ink-muted">
              Dafür zuerst die Baustelle wählen.
            </p>
          )}
        </div>
        {projectNumber && urgent && leitungVon(projectNumber) === false && (
          <Hinweiszeile stufe="warn">
            <p>
              Dieser Baustelle ist keine Projektleitung zugeteilt — die Eilmeldung erreicht
              niemanden. Die Verwaltung bekommt die Anforderung trotzdem.
            </p>
          </Hinweiszeile>
        )}
      </div>

      {/*
        DIE SUCHE WIE ÜBER JEDER LISTE (E72, 09.11.2026): die Listenleiste
        mit Lupe im Blatt, die Zeilen von Kante zu Kante — wie im Lager und
        im Katalog der Verwaltung. Vorher ein beschriftetes Feld „Suche“ ohne
        Lupe über die ganze Breite, das aussah wie ein Formularfeld.
      */}
      {/* Nur ohne Suche: wer tippt, sucht etwas Bestimmtes, und die Zeilen schöben die Treffer nach unten. */}
      {meineGeladen && search.trim() === '' && zuletztZeilen.length > 0 && (
        <Card
          title="Zuletzt angefordert"
          // Der Zusatz steht im Kartenkopf (D1-A10): als eigener Satz klebte er 1 px unter der Kopflinie.
          action={
            <span className="text-meta text-ink-muted">
              {zuletzt.fuerBaustelle ? 'diese Baustelle' : `letzte ${ZULETZT_TAGE / 7} Wochen`}
            </span>
          }
          buendig
        >
          <List>
            {zuletztZeilen.map(({ m, menge, am }) => {
              const inListe = cart.reduce((s, l) => (l.materialId === m.id ? s + l.quantity : s), 0);
              const imKorb = cart.find((l) => passtZurZeile(l, m.id))?.quantity ?? 0;
              return (
                <ListRow
                  key={m.id}
                  title={m.name}
                  subtitle={<Angaben teile={['zuletzt', <Nummer key="m">{mengeAnzeige(menge, m.unit ?? 'Stk')}</Nummer>, am ? datumKurz(wienerTag(am)) : null]} />}
                >
                  <KorbMenge material={m} imKorb={imKorb} insgesamt={inListe} onMenge={mengeImKorb} />
                </ListRow>
              );
            })}
          </List>
        </Card>
      )}

      <Card title="Katalog" buendig>
        <Listenleiste
          suche={{
            id: 'search',
            wert: search,
            onChange: (wert) => {
              setSearch(wert);
              setArtikelGezeigt(JE_SEITE);
            },
            platzhalter: 'Name, Kategorie oder Art.-Nr.',
          }}
        />
        <div>
          {/*
            LADEN, FEHLER, LEERE UND SUCHE OHNE TREFFER SIND VIER ZUSTÄNDE (V10,
            13.11.2026). Scheiterte das erste Holen, stand unter der
            Fehlermeldung „Noch kein Material im Katalog“ — das stimmte nicht.
            Jetzt steht der Fehler im Katalog selbst, mit „Erneut versuchen“;
            eine schon geholte Seite bleibt darunter stehen.
          */}
          {katalogFehler && (
            <div className="blatt-einzug pb-4">
              <ErrorState
                message={katalogFehler}
                onRetry={() => setKatalogStand((n) => n + 1)}
              />
            </div>
          )}
          {loading ? (
            <div className="blatt-einzug pb-6">
              <LoadingState />
            </div>
          ) : !seite ? null : materials.length === 0 ? (
            /*
              ECHTE LEERE MIT ZEICHNUNG (Planlinie § 6), wie im Lager: der leere
              Katalog bekommt das Regal, die Suche ohne Treffer die Lupe.
            */
            <EmptyState
              zeichnung={!begriff ? 'lager' : 'suche'}
              titel={!begriff ? 'Noch kein Material im Katalog' : 'Kein Material passt zur Suche.'}
            >
              {!begriff
                ? 'Die Verwaltung pflegt ihn im Material-Dashboard.'
                : `Gesucht wurde „${begriff}“ in Name, Kategorie und Artikelnummer.`}
            </EmptyState>
          ) : (
            <List>
              {materials.map((m) => {
                const verfuegbar = frei?.get(m.id)?.frei ?? m.stock ?? 0;
                // Nur im Katalog (M30): kein Regalbestand — das Büro bestellt ihn.
                const lager = imLager(m);
                const low = lager && istKnapp(verfuegbar, m, grenze);
                const inListe = cart.reduce((s, l) => (l.materialId === m.id ? s + l.quantity : s), 0);
                const imKorb = cart.find((l) => passtZurZeile(l, m.id))?.quantity ?? 0;
                return (
                  <ListRow
                    key={m.id}
                    title={m.name}
                    subtitle={
                      // Ohne Kategorie steht nichts davor — „ohne Kategorie“ unter jedem
                      // Artikel eines Katalogs, der keine pflegt, war nur Rauschen (D16).
                      <Angaben
                        teile={[
                          m.category,
                          lager && !freiFertig ? (
                            <Wert key="frei" bereit={false} muster="00 Stk frei">{null}</Wert>
                          ) : (
                            // Knapp: Punkt in Warnfarbe, Wort in Grau — keine farbige
                            // Schrift im Fliesstext (Designlinie „Fassung 3").
                            <span key="frei" className={low ? 'stand stand-warn h-auto' : undefined}>
                              {!lager ? 'wird bestellt' : frei?.has(m.id) ? (
                                verfuegbar > 0 ? <span><Nummer>{mengeAnzeige(verfuegbar, m.unit ?? 'Stk')}</Nummer> frei</span> : 'nichts frei'
                              ) : (
                                <span>Lager: <Nummer>{mengeAnzeige(m.stock ?? 0, m.unit ?? 'Stk')}</Nummer></span>
                              )}
                              {low && verfuegbar > 0 && ' (knapp)'}
                            </span>
                          ),
                          // M03a: über die Nummer eines Großhändlers gefunden.
                          gefundenUeberText(m),
                        ]}
                      />
                    }
                  >
                    <KorbMenge material={m} imKorb={imKorb} insgesamt={inListe} onMenge={mengeImKorb} />
                  </ListRow>
                );
              })}
            </List>
          )}
          {/* Gruppen höchstens 20 Zeilen (Regel 4): sonst stünden „Meine
              Anforderungen“ unter dem ganzen Katalog. Die Zahl der übrigen
              kommt vom Server — gesucht wird im ganzen Katalog, es gibt
              keine Grenze des Geladenen mehr, die jemand kennen müsste. */}
          {!loading && seite && (
            <MehrAnzeigen
              anzahl={Math.max(0, seite.gesamt - materials.length)}
              onClick={() => setArtikelGezeigt((n) => n + JE_SEITE)}
            />
          )}
        </div>
        {/* Erst mit dem Katalog — sonst schob der Katalog die Zeile beim Eintreffen nach unten. */}
        {!loading && (
        <div className="blatt-einzug border-t border-line pb-6 pt-4">
          <p className="teil-titel">Nicht im Katalog?</p>
          {/* AM HANDY DIE BEZEICHNUNG IN EIGENER ZEILE (D1-A9): neben Menge und
              Einheit blieben ihr 79 bis 94 px, nach elf Zeichen war der Name
              nicht mehr zu lesen. Der Kreis bleibt in der Reihe mit Menge und
              Einheit, in der Flucht der Kreise des Katalogs. */}
          {/* `minmax(0,1fr)` statt `1fr`: sonst gibt die Spalte nicht unter
              die Eigenbreite des Eingabefelds nach, und bei 390 px liefen
              Menge und „Hinzufügen" 90–106 px aus der Karte, wo sie
              abgeschnitten wurden (Prüflauf 25.09.2026, P4-02). */}
          {/* Derselbe Kreis wie beim Artikel aus dem Katalog (E74, V10): in jeder Breite in einer Reihe mit den Feldern. */}
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 md:grid-cols-[minmax(0,1fr)_6rem_7rem_auto]">
            <div className="col-span-3 md:col-span-1">
              <InputField
                id="frei-name"
                label="Bezeichnung"
                placeholder="z. B. Eckventil ½″ verchromt"
                value={freiName}
                onChange={(e) => setFreiName(e.target.value)}
              />
            </div>
            <InputField
              id="frei-menge"
              label="Menge"
              tastatur="komma"
              value={freiMenge}
              onChange={(e) => setFreiMenge(e.target.value)}
            />
            <EinheitFeld id="frei-einheit" value={freiEinheit} onChange={setFreiEinheit} leer="–" />
            <InDieListe
              label={freiName.trim() ? `${freiName.trim()} in die Liste` : 'In die Liste'}
              disabled={!freiName.trim() || !(zahlOder(freiMenge, NaN) > 0)}
              onClick={freiHinzufuegen}
            />
          </div>
        </div>
        )}
      </Card>

      {/*
        DER WARENKORB IM DAUMENBEREICH (Linie „Lot“, E5). Seit der Analyse
        vom 03.10.2026 (Paket 2) klebte „Anforderung abschicken“ am Telefon
        über der Reiterleiste; jetzt sagt die Leiste auch, wie viel für wen
        darin liegt, und klebt an jeder Breite unten. Sie KLEBT, statt fest
        zu stehen: bis 11/2026 nur neben Katalog und Korb, seither auf der
        ganzen Seite (D1-C3) — gezeichnet wird sie an deren Ende (`order`,
        lot-material.css), dort ruht sie und deckt weder die Notiz noch eine
        Zeile zu.
      */}
      {cart.length > 0 && (
        <div className="korb" role="region" aria-label="Warenkorb">
          {korbFehler && (
            <p className="korb-fehler" role="alert">
              {korbFehler}
            </p>
          )}
          <p className="korb-text">
            {/*
              NEU EINGESETZT STATT UMGESCHRIEBEN (14.11.2026): Safari am
              iPhone zeichnete den Titel der klebenden Leiste beim zweiten
              Artikel nicht neu — alter und neuer Text lagen übereinander.
              Mit eigenem Schlüssel je Stand ersetzt React das Element, und
              die Leiste trägt eine eigene Zeichenebene (lot-material.css).
            */}
            <a key={`${cart.length}|${korbZiel}`} href="#anforderung-korb" className="korb-titel">
              <span>{cart.length} Artikel</span> <span className="korb-ziel">{korbZiel}</span>
            </a>
            {/* Ein Zustand der Linie („offen“), mit seinem Zeichen wie in den Listen (E47). */}
            <span className="korb-info stand stand-offen">noch nicht abgeschickt</span>
          </p>
          {/*
            EINZEILIG AM HANDY (E72, 09.11.2026): „Liste leeren“ und
            „Anforderung (2) abschicken“ brauchen zusammen 371 px, die Leiste
            hat bei 390 px 358 — beide Knöpfe brachen in zwei Zeilen. Sichtbar
            steht jetzt „Leeren“; der Name für die Vorlesehilfe bleibt „Liste
            leeren“ und enthält das sichtbare Wort.
          */}
          <div className="korb-knoepfe">
            <Button
              variant="ghost"
              aria-label="Liste leeren"
              onClick={() => {
                /*
                  RÜCKGÄNGIG IN DER MELDUNG (F15): die Liste liegt nur auf
                  diesem Gerät, nichts ist gesendet — sie kommt genau so
                  zurück. Was inzwischen neu dazukam, bleibt dahinter stehen
                  — verglichen wird die Zeile, nicht der Artikel: frei
                  Getipptes trägt keinen und fiel sonst weg (24.12.2026).
                */
                const vorher = cart;
                korbAendern(() => []);
                toast.info(vorher.length === 1 ? 'Liste geleert — 1 Artikel' : `Liste geleert — ${vorher.length} Artikel`, {
                  label: 'Rückgängig',
                  onClick: () => korbAendern((jetzt) => [...vorher, ...jetzt.filter((z) => !vorher.some((v) => v.id === z.id))]),
                });
              }}
            >
              Leeren
            </Button>
            {/* Am Handy steht nur „Abschicken“ — die Zahl steht links; der Name für die Vorlesehilfe bleibt ganz (D2, E86). */}
            <Button onClick={submitCart} loading={saving} aria-label={`Anforderung (${cart.length}) abschicken`}>
              <span className="korb-lang">{`Anforderung (${cart.length}) abschicken`}</span>
              <span className="korb-kurz" aria-hidden="true">Abschicken</span>
            </Button>
          </div>
        </div>
      )}

      {/*
        DER WARENKORB IST SICHTBAR NOCH NICHT ABGESCHICKT (Testbericht
        30.09.2026, M36). „Anfordern“ legte nur in den Korb, und Monteure
        hielten die Anforderung nach dem ersten Tipp für erledigt. Jetzt
        heissen die Knöpfe „In die Liste“ (bis 04.11.2026 „Zur Anforderung“)
        und „Anforderung abschicken“,
        und die Karte ist hervorgehoben, solange etwas darin liegt.

        LEER STEHT SIE NICHT DA (Analyse 03.10.2026, Paket 1): „Anforderung
        (0)“ war eine Karte ohne Inhalt unter dem Katalog. Sie erscheint
        mit dem ersten „In die Liste“.
      */}
      {cart.length > 0 && (
        <Card
          id="anforderung-korb"
          title="Anforderung"
          anzahl={cart.length}
          action={<span className="stand stand-offen text-meta">noch nicht abgeschickt</span>}
          className="border-brand-fixed"
        >
          <div className="mb-4 grid gap-4 md:grid-cols-[12rem_minmax(0,1fr)]">
            <InputField id="obis" label="Bis wann? (freiwillig)" type="date" min={todayStr()}
              value={bisWann} onChange={(e) => setBisWann(e.target.value)} />
            <InputField id="onote" label="Notiz für die Projektleitung (freiwillig)"
              placeholder="z. B. Zufahrt nur bis 10 Uhr"
              value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <List>
            {cart.map((line) => (
              <ListRow
                key={line.id}
                title={<NameUndMenge name={line.materialName} menge={line.quantity} einheit={einheitVon(line)} />}
                subtitle={
                  <Angaben
                    teile={[
                      line.projectNumber
                        ? projects.find((p) => p.projectNumber === line.projectNumber)?.customerName
                          ?? <Nummer key="nr">{line.projectNumber}</Nummer>
                        : 'ohne Baustelle',
                      line.gebrauchtBis && bisText(line.gebrauchtBis),
                      line.note,
                    ]}
                  />
                }
              >
                {line.isUrgent && <Warnung stufe="dringend">Eil</Warnung>}
                <IconButton
                  label={`${line.materialName} entfernen`}
                  tone="danger"
                  onClick={() => korbAendern((prev) => prev.filter((l) => l.id !== line.id))}
                >
                  <Icon name="papierkorb" size={22} />
                </IconButton>
              </ListRow>
            ))}
          </List>
        </Card>
      )}
      {/*
        MEINE ANFORDERUNGEN STEHEN UNTER DEM KATALOG (Linie „Lot“, E5), nicht
        mehr hinter einem eigenen Reiter: wer Material anfordert, sieht
        dabei, was noch aussteht und was abholbereit ist. Der Verweis der
        Startseite („Material abholbereit →“, `?reiter=meine`) springt hierher.
      */}
      {/*
        DIE RÜCKGABE STEHT SICHTBAR (20.10.2026, Auftrag „Retoure zu dezent“):
        im „⋯“ fand sie niemand, gerade dann, wenn Material übrig war. Kein
        Knopf im Seitenkopf — am Handy wandert die Hauptaktion nach unten, wo
        schon die Leiste des Warenkorbs steht.
      */}
      <Card buendig>
        <List>
          <ListRow
            title="Material zurückgeben"
            subtitle="Übriges zurück ans Lager"
            onOeffnen={() => setRetoureOffen(true)}
            pfeil
          />
        </List>
      </Card>

      {/* Was im eigenen Fahrzeug liegt (M04a) — nur für seine Fahrer, sonst nichts. */}
      <MeinFahrzeug />

      <section id="meine-anforderungen" ref={meineRef} className="space-y-3 lg:space-y-5" aria-label="Meine Anforderungen">
        {nurAbholbereit && <Adressfilter text="nur abholbereite Anforderungen" parameter={['status']} />}
        {/* Unter dem Katalog: erst wenn auch er steht, sonst schiebt er sie beim Eintreffen nach unten.
            Solange er lädt, auch kein Platzhalter — den schöbe die lange Liste ebenso weg (Messung
            11.10.2026: 0,29 am Handy); dass geladen wird, sagt der Katalog selbst. */}
        <Bereit wenn={meineGeladen && !loading} platzhalter={loading ? <></> : undefined} className="space-y-3 lg:space-y-5">
        <Card title={nurAbholbereit ? 'Meine Anforderungen: abholbereit' : 'Meine Anforderungen'} anzahl={meineFehler ? null : activeOrders.length} buendig>
          {meineFehler ? (
            <div className="blatt-einzug pb-4">
              <ErrorState
                message="Deine Anforderungen konnten nicht geladen werden."
                onRetry={() => setNeuLaden((n) => n + 1)}
              />
            </div>
          ) : activeOrders.length === 0 ? (
            /* Mit dem Filter aus der Adresse ist „nichts abholbereit“ keine Auskunft über alle (V10: Filterleere ≠ Leere). */
            <EmptyState>{nurAbholbereit ? 'Gerade ist nichts abholbereit.' : 'Keine offenen Anforderungen.'}</EmptyState>
          ) : (
            <List>
              {activeOrders.slice(0, meineGezeigt).map((o) => (
                <ListRow
                  key={o.id}
                  title={<NameUndMenge name={o.materialName} menge={o.quantity} einheit={o.einheit} />}
                  subtitle={<AnforderungZeile nummer={o.projectNumber} tag={o.gebrauchtBis ? bisText(o.gebrauchtBis) : ''} stand={beschaffungStand(o)} notiz={o.note} />}
                  // STAND ZUERST (C7, E89): die ganze Zeile öffnet die Anforderung — dort steht „Eilig“.
                  onOeffnen={() => setFenster(o)}
                  ausgewaehlt={fenster?.id === o.id}
                >
                  {o.isUrgent && <Warnung stufe="dringend">Eil</Warnung>}
                  <StatusBadge status={o.status} />
                  {/*
                    ABGEHOLT GEHT IMMER, nicht erst ab „Abholbereit". Der Status
                    ist eine Absichtserklärung der Verwaltung, kein
                    Tatsachenbericht: wer sich das Material selbst nimmt oder
                    beim Händler mitnimmt, ist fertig. Solange nichts
                    bereitgestellt ist, fragt die Rückfrage, woher es kam (E89).
                    Ein Zweitknopf, kein gefüllter (E72, R2); volle Größe für
                    Handschuhe.
                  */}
                  <Button variant="secondary" onClick={() => abholen(o)}>
                    Abgeholt
                  </Button>
                </ListRow>
              ))}
            </List>
          )}
          <MehrAnzeigen
            anzahl={Math.max(0, activeOrders.length - meineGezeigt)}
            onClick={() => setMeineGezeigt((n) => n + JE_SEITE)}
          />
        </Card>

        {/* Ohne geladene Anforderungen gäbe es hier nur eine zweite Fehlermeldung — die erste reicht. */}
        {!meineFehler && (
        <Card title="Erledigt" anzahl={doneOrders.length} buendig>
          {doneOrders.length === 0 ? (
            <EmptyState>Noch nichts erledigt.</EmptyState>
          ) : (
            <List>
              {doneOrders.slice(0, erledigtGezeigt).map((o) => (
                <ListRow
                  key={o.id}
                  title={<NameUndMenge name={o.materialName} menge={o.quantity} einheit={o.einheit} />}
                  subtitle={
                    <AnforderungZeile
                      nummer={o.projectNumber || 'ohne Baustelle'}
                      // Wann es erledigt wurde — die letzte Änderung ist der Abschluss.
                      tag={o.updatedAt ? datumKurz(wienerTag(o.updatedAt)) : ''}
                      stand={
                        // M7: die Retoure ist gemeldet, gutgeschrieben wird bei der Annahme im Lager.
                        o.transactionType === 'return' && o.processed === false ? 'wartet auf Annahme im Lager'
                          // Warum der Lagerbestand gleich blieb (C7, E89).
                          : o.abgeholtHerkunft === 'haendler' ? 'beim Händler mitgenommen' : ''
                      }
                      notiz={o.note}
                    />
                  }
                >
                  {o.transactionType === 'return' ? (
                    <Marke>Retoure</Marke>
                  ) : (
                    <StatusBadge status={o.status} />
                  )}
                  {/* V11: was übrig ist, geht von hier zurück — Artikel, Baustelle und Menge vorbelegt. */}
                  {o.transactionType !== 'return' && o.status === 'Erledigt' && (
                    <Button
                      variant="ghost"
                      aria-label={`${o.materialName} zurückgeben`}
                      onClick={() => {
                        setRetoureVorbelegt({
                          materialId: o.materialId || null,
                          materialName: o.materialName,
                          menge: o.quantity,
                          baustelle: o.projectNumber ?? '',
                        });
                        setRetoureOffen(true);
                      }}
                    >
                      Zurückgeben
                    </Button>
                  )}
                </ListRow>
              ))}
            </List>
          )}
          <MehrAnzeigen
            anzahl={Math.max(0, doneOrders.length - erledigtGezeigt)}
            onClick={() => setErledigtGezeigt((n) => n + JE_SEITE)}
          />
        </Card>
        )}
        </Bereit>
      </section>

      {/* Die Retoure im Seitenfenster (Linie „Lot“, Regel 8) — dasselbe Formular wie im Lager. */}
      <RetoureFenster
        offen={retoureOffen}
        onClose={() => {
          setRetoureOffen(false);
          setRetoureVorbelegt(null);
        }}
        vorbelegt={retoureVorbelegt}
        companyId={user.companyId}
        user={user}
        baustelle={retoureBaustelle}
      />

      <ConfirmDialog
        open={!!toPickUp}
        title="Material abgeholt?"
        // Ohne diese beiden Zeilen stand auf dem Knopf die Vorgabe des
        // Dialogs: „Löschen", in Rot. Gefragt wurde „Material abgeholt?" —
        // wer das liest, tippt nicht auf Löschen, sondern bricht ab und
        // meldet, die Abholung lasse sich nicht bestätigen.
        confirmLabel="Abgeholt"
        confirmTone="primary"
        message={
          toPickUp
            ? abschlussText(abholTeil(toPickUp, abholMenge), herkunftFragen(toPickUp) ? herkunft : undefined)
            : ''
        }
        onCancel={() => setToPickUp(null)}
        gesperrt={!!toPickUp && (teilwahl(abholMenge, toPickUp.quantity).art === 'fehler' || abholFrage.gesperrt)}
        onConfirm={async () => {
          if (toPickUp) {
            const teil = teilwahl(abholMenge, toPickUp.quantity);
            try {
              const r = await updateOrderStatus(toPickUp.id, 'Erledigt', {
                von: toPickUp.status,
                ...(herkunftFragen(toPickUp) ? { herkunft } : {}),
                ...(teil.art === 'teil' ? { menge: teil.menge, erwartet: toPickUp.quantity } : {}),
                ...(abholFrage.mengeArtikel != null ? { mengeArtikel: abholFrage.mengeArtikel } : {}),
              });
              if (r.art === 'geaendert') {
                toast.success(teil.art === 'teil'
                  ? `Abholung bestätigt — der Rest bleibt unter „Meine Anforderungen“`
                  : 'Abholung bestätigt');
              } else {
                // Schon gebucht oder vom Lager geändert: keine Erfolgsmeldung für nichts (R7-M3).
                toast.info('Inzwischen schon als abgeholt gebucht oder vom Lager geändert — die Liste zeigt jetzt den neuen Stand.');
                setNeuLaden((n) => n + 1);
              }
            } catch (err) {
              toast.error(grundAus(err, 'Die Abholung konnte nicht gebucht werden.'));
            }
          }
          setToPickUp(null);
        }}
      >
        {/*
          WOHER DIE WARE KAM (C7, E89) — nur, solange das Büro nichts
          bereitgestellt und nichts bestellt hat. „Aus dem Lager“ bucht wie
          bisher ab; „Beim Händler mitgenommen“ lässt den Bestand stehen —
          das Regal hat die Ware nie gesehen.
        */}
        {/*
          V10 (13.11.2026): eine kompakte Auswahl im Auswahlton mit feiner
          Kontur und Häkchen (`.wahl-option`), nicht zwei Optionspunkte — und
          kein großer dunkler Knopf mit einem Wort. Der Zusatz sagt, was die
          Wahl am Bestand bewirkt; die Buchung selbst bleibt dieselbe.
        */}
        {toPickUp && (
          <div className="mt-3">
            <TeilmengeFeld
              id="abgeholt-menge"
              label="Abgeholt"
              wert={abholMenge}
              angefordert={toPickUp.quantity}
              rest="bleibt als eigene Anforderung im selben Stand liegen"
              onChange={setAbholMenge}
            />
          </div>
        )}
        {toPickUp && herkunftFragen(toPickUp) && (
          <fieldset className="herkunft-wahl wahl-gruppe mt-3">
            <legend className="section-label mb-2">Woher kommt das Material?</legend>
            {HERKUNFT.map(([wert, text, zusatz]) => (
              <label key={wert} className="wahl-option">
                {/* Der Name bleibt die Herkunft; was sie bewirkt, ist die Beschreibung. */}
                <input
                  type="radio"
                  name="abgeholt-herkunft"
                  value={wert}
                  checked={herkunft === wert}
                  onChange={() => setHerkunft(wert)}
                  aria-labelledby={`herkunft-${wert}`}
                  aria-describedby={`herkunft-${wert}-zusatz`}
                />
                <span className="wahl-text">
                  <span className="wahl-name" id={`herkunft-${wert}`}>{text}</span>
                  <span className="wahl-zusatz" id={`herkunft-${wert}-zusatz`}>{zusatz}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {toPickUp && (abholFrage.frage || abholFrage.fehler) && (
          <div className="mt-3">
            <AbholFrageFeld id="abgeholt-artikelmenge" o={toPickUp} stand={abholFrage} />
          </div>
        )}
      </ConfirmDialog>

      {fenster && (
        <AnforderungFenster
          key={fenster.id}
          o={fenster}
          wasLaeuft={beschaffungStand(fenster)}
          onEilig={() => { setEilFrage(fenster); setFenster(null); }}
          onAbgeholt={() => { abholen(fenster); setFenster(null); }}
          onMengeAendern={async (menge) => {
            const ok = await anforderungMengeAendern(fenster.id, menge);
            if (ok) toast.success('Menge geändert');
            return ok;
          }}
          onZurueckziehen={async () => {
            const ok = await anforderungZurueckziehen(fenster.id);
            if (ok) toast.success('Anforderung zurückgezogen');
            return ok;
          }}
          onClose={() => setFenster(null)}
        />
      )}

      <ConfirmDialog
        open={!!eilFrage}
        title="Als eilig markieren?"
        confirmLabel="Eilig"
        confirmTone="primary"
        message={
          !eilFrage
            ? ''
            : `${eilFrage.materialName} für ${eilFrage.projectNumber}: das Lager zieht sie vor${eilFolge(eilFrage.projectNumber)}`
        }
        onCancel={() => setEilFrage(null)}
        onConfirm={async () => {
          if (eilFrage) {
            try {
              await anforderungEiligSetzen(eilFrage.id, true);
              toast.success('Als eilig markiert');
            } catch (err) {
              toast.error(grundAus(err, 'Die Anforderung ließ sich nicht als eilig markieren.'));
            }
          }
          setEilFrage(null);
        }}
      />
    </div>
  );
}

/**
 * Der Artikel und wie viel davon — die Menge gemessen, mit Einheit (D3-B4).
 * Ohne Einheit (frei Getipptes, ältere Anforderungen) bleibt das „×“ davor:
 * „Heizkörperventil DN15 24“ läse sich als Teil des Namens.
 */
function NameUndMenge({ name, menge, einheit }: { name: string; menge: number; einheit?: string | null }) {
  return (
    <span>
      {name} <span className="text-ink-muted"><Nummer>{einheit ? '' : '×'}{mengeAnzeige(menge, einheit)}</Nummer></span>
    </span>
  );
}

/** „bis Fr 27.12.“ — bis wann gebraucht. */
const bisText = (tag: string) => `bis ${tagKurz(tag)}`;

/**
 * DIE ZWEITE ZEILE EINER EIGENEN ANFORDERUNG (D1-P11): Nummer, Tag und Stand
 * nebeneinander, die Notiz als eigener Satz darunter — „B-2026-0147 · Wird
 * morgen früh gebraucht“ las sich, als gehörte beides zusammen.
 */
function AnforderungZeile({ nummer, tag, stand, notiz }: { nummer?: string; tag?: string; stand?: string; notiz?: string }) {
  const istNummer = !!nummer && nummer !== 'ohne Baustelle';
  return (
    <>
      <Angaben teile={[istNummer ? <Nummer key="nr">{nummer}</Nummer> : nummer, tag, stand]} />
      {notiz && <span className="block">{notiz}</span>}
    </>
  );
}

/**
 * EIN TIPP LEGT IN DIE LISTE (C1, E89, 13.11.2026).
 *
 * Vorher standen je Artikel Minus, Menge, Plus und daneben der Kreis „In die
 * Liste“ — zwei Bedienungen für eine Absicht, und was schon in der Liste lag,
 * stand in einer zweiten Zeile darunter. Jetzt:
 *
 * - Liegt der Artikel (für diese Baustelle) noch nicht in der Liste, steht da
 *   nur der Kreis „In die Liste“: ein Tipp legt eines hinein — der Regelfall
 *   auf der Baustelle.
 * - Danach steht AN DERSELBEN STELLE die Menge mit Minus und Plus; sie ist
 *   die Menge in der Liste, nicht ein Vorschlag daneben. Plus legt eines
 *   dazu, Minus nimmt eines weg, bei eins nimmt es den Artikel heraus. Für
 *   dreißig Meter Rohr tippt man die Zahl ins Feld.
 *
 * Die Zeile bleibt einzeilig. Nur wenn derselbe Artikel auch für eine andere
 * Baustelle in der Liste liegt, steht die Summe klein darunter.
 *
 * V10 (13.11.2026): liegt der Artikel in der Liste, trägt die ganze Zeile den
 * Auswahlton mit feiner Kontur (`.korb-menge-drin`, lot-material.css) — kein
 * Rahmen um die Steuerung. Kreis und Mengensteuerung sind gleich hoch, die
 * Zeile springt beim Tipp nicht.
 */
function KorbMenge({
  material,
  imKorb,
  insgesamt,
  onMenge,
}: {
  material: WithId<Material>;
  /** Menge in der Zeile für die gewählte Baustelle (und Eil-Haken). */
  imKorb: number;
  /** Was insgesamt davon in der Liste liegt — auch für andere Baustellen. */
  insgesamt: number;
  onMenge: (m: WithId<Material>, menge: number) => void;
}) {
  const einheit = material.unit ?? 'Stk';
  const [text, setText] = useState(zahlAlsText(imKorb));
  // Ändert sich die Liste von außen (Plus, Minus, „Liste leeren“), zeigt das Feld es.
  useEffect(() => setText(zahlAlsText(imKorb)), [imKorb]);
  const zahl = zahlOder(text, NaN);
  const gueltig = mengeFehler(zahl, material.unit) === null;

  if (imKorb <= 0) {
    return (
      <div className="korb-menge">
        {/* Der Kreis der Zeile (E74, V10): er legt genau eines hinein. */}
        <InDieListe label={`${material.name} in die Liste`} onClick={() => onMenge(material, 1)} />
        {insgesamt > 0 && (
          <p className="text-meta text-ink-muted" aria-live="polite">{`${fmtMenge(insgesamt)} ${einheit} in der Liste`}</p>
        )}
      </div>
    );
  }

  return (
    <div className="korb-menge korb-menge-drin">
      {/* Minus, Menge, Plus in einem Rahmen (E74) — die Menge IST die Liste. */}
      <div className={`mengen-wahl${gueltig ? '' : ' mengen-wahl-fehler'}`}>
        <button
          type="button"
          className="mengen-schritt"
          aria-label={imKorb <= 1 ? `${material.name} aus der Liste nehmen` : `${material.name}: eines weniger`}
          title={imKorb <= 1 ? 'Aus der Liste' : 'Weniger'}
          onClick={() => onMenge(material, imKorb <= 1 ? 0 : imKorb - 1)}
        >
          −
        </button>
        <input
          type="text"
          inputMode={mengeMitKomma(material.unit) ? 'decimal' : 'numeric'}
          autoComplete="off"
          data-zahl=""
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const n = zahlOder(e.target.value, NaN);
            // Erst eine brauchbare Menge geht in die Liste; leer heißt „ich tippe gerade“.
            if (mengeFehler(n, material.unit) === null) onMenge(material, n);
          }}
          // Wer mit einer unbrauchbaren Menge weggeht, findet wieder, was in der Liste liegt.
          onBlur={() => { if (!gueltig) setText(zahlAlsText(imKorb)); }}
          onFocus={(e) => e.currentTarget.select()}
          aria-label={`Menge ${einheit} für ${material.name} in der Liste`}
          aria-invalid={!gueltig || undefined}
          className="mengen-feld"
        />
        <button
          type="button"
          className="mengen-schritt"
          aria-label={`${material.name} in die Liste (eines mehr)`}
          title="Eines mehr"
          onClick={() => onMenge(material, imKorb + 1)}
        >
          +
        </button>
      </div>
      {insgesamt > imKorb && (
        <p className="text-meta text-ink-muted" aria-live="polite">{`insgesamt ${fmtMenge(insgesamt)} ${einheit} in der Liste`}</p>
      )}
    </div>
  );
}

/**
 * DER KREIS „IN DIE LISTE“ (V10, 13.11.2026). Bis dahin der gefüllte
 * Petrol-Kreis (`IconButton rund`): in einem Katalog mit zwanzig Zeilen
 * standen zwanzig gefüllte Akzentkreise untereinander — eine Wand aus
 * Hauptaktionen, wo die Hauptaktion der Seite unten „Abschicken“ ist. Jetzt
 * ein feiner Linienkreis im Akzent: sichtbar 36 px, getippt 48 px — so
 * hoch wie die Mengensteuerung, die nach dem Tipp an derselben Stelle steht.
 * `data-icon`, damit die Zeile ihn nicht wie einen Wortknopf verkleinert.
 */
function InDieListe({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="korb-kreis" data-icon="" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <Icon name="in-liste" size={18} />
    </button>
  );
}

