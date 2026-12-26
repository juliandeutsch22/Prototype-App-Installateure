import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import OhneUmbruch from '@/components/OhneUmbruch';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { naechsterSchritt } from '@/features/projects/naechsterSchritt';
import { useAuth } from '@/app/AuthContext';
import {
  listRecentQuotes,
  listOffeneQuotes,
  zaehleOffeneQuotes,
  zaehleQuotes,
  listFassungsNachbarn,
  getQuote,
  sucheAngebote,
  ANGEBOT_TREFFER,
  createQuote,
  updateQuote,
  reserveQuoteNumber,
} from '@/lib/db/quotes';
import { angebotAnnehmen, annahmeMeldung } from './angebotAnnehmen';
import { fassungsHinweis } from './fassungen';
import { gleicherRabatt, nachlassDesKunden } from '@/lib/kundenKonditionen';
import { calcTotals } from '@/features/invoices/totals';
import { INVOICE_DEFAULTS } from '@/features/invoices/assemble';
import { todayStr, localDateStr, fmtStunden } from '@/lib/time';
import { darfAngeboteSchreiben, isGF } from '@/lib/permissions';
import { EINGANG_DRINGLICHKEITEN, type Abrechnungsart, type Customer, type EingangDringlichkeit, type InvoiceDiscount, type Liegenschaft, type Quote } from '@/types';
import { DRINGLICHKEIT_TEXT } from '@/features/auftragseingang/eingangText';
import type { WithId } from '@/lib/db/core';
import InfoHint from '@/components/InfoHint';
import KundenAuswahl from '@/components/KundenAuswahl';
import { useKunde } from '@/features/customers/useKundenFuer';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import { Marke, Zustand } from '@/components/Badge';
import { STAND } from './stand';
import { fristZustand } from './angebotFrist';
import Angaben, { Nummer } from '@/components/Angaben';
import { verwerfenFrage, VERWORFEN_MELDUNG, WIEDERHERGESTELLT_MELDUNG } from './verwerfen';
import { datumAufHeute, hatPosition, leerNichtAnnehmen, nochLeer, statusFrage, type StatusFrage } from './statusFrage';
import RowMenu from '@/components/RowMenu';
import PageHeader from '@/components/PageHeader';
import { praefixeVon } from '@/lib/praefixe';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField, SelectField, TextareaField } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { useToast, type MeldungAktion } from '@/components/Toast';
import { useNeuAusAdresse } from '@/lib/useNeuAusAdresse';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT } from '@/lib/datum';
import { euro } from '@/lib/betrag';
import { preisAlsText } from '@/lib/zahl';
import AdresseFeld from '@/components/AdresseFeld';
import { useModul } from '@/lib/useModule';
import BaustellenSuche from '@/components/BaustellenSuche';
import { listProjectsByIds } from '@/lib/db/projects';
import { akteZu, einenSchrittZurueck, neuFuerLaden, neuFuerLesen, ohneNeuFuer } from '@/features/customers/neuFuer';
import { AB_TABLET } from '@/lib/breiten';
import { useSchreibtisch } from '@/lib/useSchreibtisch';
import { listOffeneWiderrufe } from '@/lib/db/angebotLinks';
import { getEingangZu } from '@/lib/db/auftragseingaenge';
import LiegenschaftAuswahl from '@/features/liegenschaften/LiegenschaftAuswahl';
import LiegenschaftVorschlaege from '@/features/liegenschaften/LiegenschaftVorschlaege';
import { zuordnungAenderung } from '@/features/liegenschaften/liegenschaftText';
import AnnahmeZiel from './AnnahmeZiel';
import { zielBereit, zielVorgabe, type AnnahmeZielWert } from './annahmeZiel';
import KatalogSuche from './KatalogSuche';
import { LEERE_ZEILE, istLeereZeile, positionenAus, stundenAus, zaehltAlsArbeitszeit, zeilenAus, zeilenFehler, type ZeilenEingabe } from './positionenEingabe';
import PositionenEingabe from './PositionenEingabe';
import { nachlassAus, nachlassEingabe, nachlassFehler, type NachlassEingabe } from './gesamtnachlass';
import Gesamtnachlass from './Gesamtnachlass';
import AngebotVorschau, { AngebotBrutto, AngebotSummen } from './AngebotVorschau';
import { BEDINGUNGEN_MAX } from './angebotTexte';
import { entwurfAblegen, entwurfLesen, entwurfVerwerfen, versuchFuer, type Versuch } from '@/lib/formularEntwurf';
import { speicherNutzer } from '@/lib/liveSpeicher';
import { useUngespeichertWarnung } from '@/lib/ungespeichert';
import Abschnitt from '@/components/Abschnitt';
import BottomSheet from '@/components/BottomSheet';
import Nachladen from '@/components/Nachladen';
import { Listenleiste, MehrAnzeigen, Segmente, WeitereAngaben } from '@/components/LotBausteine';
import { BearbeitenKnopf } from '@/components/Symbolknoepfe';
import { akteVorbereiten } from '@/lib/akteVorbereiten';
import Schalter from '@/components/Schalter';

/** Die Arbeitsangaben vor Ort (A8) im Formular. */
interface VorOrt {
  name: string;
  telefon: string;
  dringlichkeit: '' | EingangDringlichkeit;
  wunschtermin: string;
}
const LEER_VOR_ORT: VorOrt = { name: '', telefon: '', dringlichkeit: '', wunschtermin: '' };

/** Alles, was im Formular steht — auch der beiseitegelegte Entwurf, samt Kennung und Nummer des ersten Versuchs. */
interface AngebotStand {
  customerId: string;
  /** Fehlt, solange nur die Kennung feststeht — dann lädt `useKunde` ihn. */
  kunde: WithId<Customer> | null;
  address: string;
  validUntil: string;
  quoteDate: string;
  notes: string;
  bedingungen: string;
  ort: { liegenschaftId: string; topId: string };
  liegenschaft: Liegenschaft | null;
  nachtragZu: { id: string; nummer: string; kundeId?: string | null; kunde?: string } | null;
  vorOrt: VorOrt;
  zeilen: ZeilenEingabe[];
  nachlass: NachlassEingabe | null;
  rabattZu: { kunde: string; nachlass: InvoiceDiscount | null };
  stundenVorher: number | null;
  fassungVon: WithId<Quote> | null;
  versuch: Versuch | undefined;
}

/** Was jemand eingeben kann — ohne die nachgeladenen Datensätze und das, was nur zum Speichern mitläuft. */
const eingabeAus = (s: AngebotStand) => JSON.stringify([
  s.customerId, s.address, s.validUntil, s.quoteDate, s.notes, s.bedingungen, s.ort.liegenschaftId, s.ort.topId,
  s.nachtragZu?.id ?? '', s.vorOrt, s.zeilen, s.nachlass,
]);

/** Leer heißt „nicht angegeben“ — in der Datenbank `null`, keine leere Zeichenkette. */
function vorOrtFelder(v: VorOrt): Pick<Quote, 'ansprechpartnerName' | 'ansprechpartnerTelefon' | 'dringlichkeit' | 'wunschtermin'> {
  return {
    ansprechpartnerName: v.name.trim() || null,
    ansprechpartnerTelefon: v.telefon.trim() || null,
    dringlichkeit: v.dringlichkeit || null,
    wunschtermin: v.wunschtermin || null,
  };
}

/** Die Bindefrist eines neuen Angebots: heute plus dreissig Tage. */
function standardGueltigkeit(): string {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return localDateStr(d);
}

/**
 * Wie viele Angebote auf einmal geholt werden — dieselbe Zahl, die die
 * Abfrage schon vor dem Umbau als Voreinstellung trug. Wer mehr hat, lädt
 * nach; vorher endete die Liste dort stillschweigend.
 */
const ANGEBOTE_JE_SEITE = 100;

/** Höchstens so viele Zeilen je Gruppe, dann „und N weitere“ (Linie „Lot“, Regel 4). */
const GRUPPE_HOECHSTENS = 20;

/*
  DER ARBEITSSTAND IST DER STANDARD (Linie „Lot“, Regel 4): offen heisst
  Entwurf oder versendet — dort ist noch etwas zu tun. Angenommene und
  abgelehnte stehen unter „Erledigt“, alles zusammen unter „Alle“. Die Wahl
  steht in der Adresse, damit sie ein Lesezeichen übersteht.
*/
type Ansicht = 'offen' | 'erledigt' | 'alle';
const ANSICHTEN: readonly { wert: Ansicht; text: string }[] = [
  { wert: 'offen', text: 'Offen' },
  { wert: 'erledigt', text: 'Erledigt' },
  { wert: 'alle', text: 'Alle' },
];

/**
 * Eine Gruppe der Liste: Abschnittszeile mit Anzahl und Summe (auf ganze Euro:
 * sie zeigt die Größe, gerechnet wird mit ihr nicht), höchstens 20 Zeilen,
 * dann „und N weitere“. `leer`: der Satz einer Spalte, in der nichts steht —
 * am Schreibtisch bleibt sie stehen, damit die Tafel nicht umspringt.
 */
function Gruppe<T>({ titel, summe, zeilen, zeile, leer }: { titel: string; summe?: number; zeilen: T[]; zeile: (t: T) => ReactNode; leer?: string }) {
  const [alle, setAlle] = useState(false);
  const gezeigt = alle ? zeilen : zeilen.slice(0, GRUPPE_HOECHSTENS);
  return (
    <Abschnitt
      titel={titel}
      anzahl={zeilen.length}
      link={summe !== undefined ? <span className="angebote-summe"><span className="sr-only">zusammen </span><Nummer>{euro(Math.round(summe)).slice(0, -3)}</Nummer></span> : undefined}
    >
      {zeilen.length === 0 && leer && <p className="angebote-leer">{leer}</p>}
      <List>{gezeigt.map(zeile)}</List>
      <MehrAnzeigen anzahl={zeilen.length - gezeigt.length} onClick={() => setAlle(true)} />
    </Abschnitt>
  );
}

/** Handy (unter 760 px)? Ohne `matchMedia` (Komponententests) gilt der Schreibtisch — wie `MonatsAnsicht`. */
function useHandy(): boolean {
  const frage = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia(AB_TABLET).matches;
  const [handy, setHandy] = useState(frage);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(AB_TABLET);
    const neu = () => setHandy(!m.matches);
    neu();
    m.addEventListener?.('change', neu);
    return () => m.removeEventListener?.('change', neu);
  }, []);
  return handy;
}

/**
 * Angebote und Vorkalkulation.
 *
 * Der fehlende Schritt vor der Baustelle. Bisher begann alles beim Auftrag,
 * und die kalkulierten Stunden landeten von Hand abgetippt im
 * Baustellenformular — die Budget-Ampel maß gegen eine Zahl ohne Herkunft.
 *
 * Wird ein Angebot angenommen, entsteht die Baustelle daraus, samt
 * Stundenbudget. Erst damit bedeutet die Ampel etwas.
 */
export default function QuotesView() {
  const { user, company } = useAuth();
  const vorsaetze = praefixeVon(company);
  const toast = useToast();
  const navigate = useNavigate();

  /*
    SUCHE, ANSICHT UND GEMERKTER STAND (L8, 17.11.2026) — das Muster der
    Baustellen: wer aus einem Angebot zurückkommt, findet die Liste so, wie er
    sie verlassen hat, sofort; frisch geholt wird im Hintergrund.
  */
  const [suchParameter, setSuchParameter] = useSearchParams();
  const ansichtWert = suchParameter.get('ansicht');
  const ansicht: Ansicht = ansichtWert === 'erledigt' || ansichtWert === 'alle' ? ansichtWert : 'offen';
  const { anfang: gemerkt, merken } = useGemerkt<{
    angebote: WithId<Quote>[];
    zahlen: { offen: number; alle: number } | null;
    nachbarn: WithId<Quote>[];
  }>(user ? speicherSchluessel('angebotsliste', user, ansicht) : null);
  /** Der erste Lauf mit gemerktem Stand lädt im Hintergrund, ohne Platzhalter. */
  const stillLaden = useRef(gemerkt?.angebote !== undefined);
  const [angebote, setAngebote] = useState<WithId<Quote>[]>(() => gemerkt?.angebote ?? []);
  const [loading, setLoading] = useState(() => gemerkt?.angebote === undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /*
    LISTE ZUERST — gemessen: am Telefon begann „Angebote" bei 1332 px, also
    gut zwei Bildschirme unter der Kante. Das Kalkulationsformular ist das
    längste der vier und der seltenste Vorgang; nachgeschlagen wird täglich.
  */
  const [formOffen, setFormOffen] = useState(false);
  const handy = useHandy();
  const schreibtisch = useSchreibtisch();
  /** Welcher Entwurf in den Papierkorb soll — erst nach der Rückfrage (M01d). */
  const [verwerfenFragen, setVerwerfenFragen] = useState<WithId<Quote> | null>(null);
  /** Ein Standwechsel, der erst nach der Rückfrage gilt (A5). */
  const [wechselFrage, setWechselFrage] = useState<{ q: WithId<Quote>; frage: StatusFrage } | null>(null);
  /** A12: beim Versand das Angebotsdatum auf heute setzen (vorgewählt, wenn es zurückliegt). */
  const [datumHeute, setDatumHeute] = useState(true);
  /*
    DER EINGANG DES ENTWURFS (Befund 09.11.2026): die Rückfrage nennt ihn,
    denn er bleibt „übernommen“ und muss danach wieder geöffnet werden. Nur
    mit dem Auftragseingang — sonst lässt er sich nicht öffnen. Kommt die
    Antwort nicht, steht die Rückfrage wie bisher da.
  */
  const eingangAn = useModul('baustellen.auftragseingang');
  const [verwerfenEingang, setVerwerfenEingang] = useState<{ nummer: string } | null>(null);
  useEffect(() => {
    setVerwerfenEingang(null);
    if (!verwerfenFragen || !user || !eingangAn) return;
    let weg = false;
    getEingangZu(user.companyId, { quoteId: verwerfenFragen.id })
      .then((e) => { if (!weg) setVerwerfenEingang(e); })
      .catch(() => undefined);
    return () => {
      weg = true;
    };
  }, [verwerfenFragen, user, eingangAn]);
  /** Welches Angebot gerade angenommen werden soll — erst nach der Rückfrage. */
  const [annehmenFragen, setAnnehmenFragen] = useState<WithId<Quote> | null>(null);
  /** Die Abrechnung der Baustelle, die beim Annehmen entsteht (M16). */
  const [abrechnung, setAbrechnung] = useState<Abrechnungsart>('Pauschal');
  /** Neue Baustelle oder Nachtrag an eine bestehende (A3, F6). */
  const [ziel, setZiel] = useState<AnnahmeZielWert>({ art: 'neu', baustelleId: '', projekt: null });

  // Formular
  const [customerId, setCustomerId] = useState('');
  /** Der gewählte Kunde — aus der Suche, beim Bearbeiten einzeln nachgeladen (Ladezeit, 19.10.2026). */
  const [kunde, setKunde] = useKunde(user?.companyId, customerId);
  const [address, setAddress] = useState('');
  const [validUntil, setValidUntil] = useState(standardGueltigkeit);
  /** A12: das Angebotsdatum — vorher immer der Tag des Anlegens und nicht änderbar. */
  const [quoteDate, setQuoteDate] = useState(todayStr);
  const [notes, setNotes] = useState('');
  /** Liegenschaft und Top (M02c) — nur mit der Unterfähigkeit; die Annahme gibt sie an die Baustelle weiter. */
  const liegenschaftenAn = useModul('kunden.liegenschaften');
  const [ort, setOrt] = useState({ liegenschaftId: '', topId: '' });
  /** Die gewählte Liegenschaft — für die Vorschläge (A-11). */
  const [liegenschaft, setLiegenschaft] = useState<Liegenschaft | null>(null);
  /** Übernommen steht der Ansprechpartner unter „Weitere Angaben“ — die gehen dann auf, sonst verschwände er vor den Augen. */
  const [vorOrtUebernommen, setVorOrtUebernommen] = useState(false);
  /*
    NACHTRAG ZU EINER BAUSTELLE (A3, F6): das Angebot gehört schon vor der
    Annahme zu ihr — die Akte zeigt es, und die Annahme (auch über den Link)
    hängt es dort an, statt eine zweite Baustelle für denselben Auftrag
    anzulegen.
  */
  /*
    DIE BAUSTELLE DES NACHTRAGS — mit ihrem Kunden, sobald er bekannt ist
    (Durchsicht 23.11.2026, A-3): ein Nachtrag geht nur an eine Baustelle
    desselben Kunden. Beim Bearbeiten ist er noch nicht geladen
    (`kundeId` fehlt); dann fragt der Kundenwechsel die Baustelle nach.
  */
  const [nachtragZu, setNachtragZu] = useState<{ id: string; nummer: string; kundeId?: string | null; kunde?: string } | null>(null);
  /** Warum die Baustelle des Nachtrags nicht (mehr) gilt — ein Satz an der Stelle, wo es geschah (A-3). */
  const [nachtragHinweis, setNachtragHinweis] = useState<{ text: string; wo: 'kunde' | 'baustelle'; ungeprueft?: string } | null>(null);
  /*
    ARBEITSANGABEN AUS DEM EINGANG (A8): wer vor Ort aufmacht, wie eilig,
    wann gewünscht. Sie stehen nicht auf dem Angebot beim Kunden; die Annahme
    gibt sie an die Baustelle weiter.
  */
  const [vorOrt, setVorOrt] = useState<VorOrt>(LEER_VOR_ORT);
  const [zeilen, setZeilen] = useState<ZeilenEingabe[]>([{ ...LEERE_ZEILE }]);
  /** Besondere Bedingungen (A-8) — ein neues Angebot beginnt mit denen aus den Einstellungen. */
  const [bedingungen, setBedingungen] = useState(company?.angebotBedingungen ?? '');
  /*
    DER STAND BEIM ÖFFNEN (D2-B3): leer, vorbelegt aus einer Akte oder das
    gespeicherte Angebot. Was davon abweicht, ist Eingabe (`beruehrt`) — aus
    dem Vergleich, nicht von den Feldern gemeldet: ein Vorschlag, der über
    einen Knopf ins Feld kommt, wurde sonst vergessen.
  */
  const [anfang, setAnfang] = useState<AngebotStand | null>(null);
  /** Welcher Entwurf offen ist: je Herkunft einer, sonst verdrängte das Angebot für Huber das angefangene für Berger. */
  const offenAls = useRef('');
  /** Zählt die Öffnungen — ein anderes Angebot im offenen Formular beginnt mit frischen Feldern. */
  const [oeffnung, setOeffnung] = useState(0);
  /** Der Entwurf stand beim Öffnen schon da — nicht, was man gerade tippt. */
  const [vonVorhin, setVonVorhin] = useState(false);
  const [abbrechenFragen, setAbbrechenFragen] = useState(false);
  /** Aus welcher Akte das Formular geöffnet wurde — „Abbrechen“ führt dorthin zurück (D2-I3). */
  const herkunft = useRef<string | null>(null);
  /** Ist die Suche im Katalog offen (M18)? */
  const [katalogOffen, setKatalogOffen] = useState(false);
  /**
   * Der Entwurf, der gerade bearbeitet wird — oder `null` beim Anlegen.
   *
   * Nur Entwürfe: was beim Kunden liegt, ändert sich nicht mehr. Dieselbe
   * Grenze steht in `angebot_speichern`.
   */
  const [bearbeitet, setBearbeitet] = useState<WithId<Quote> | null>(null);
  /** Der Entwurf wurde anderswo gespeichert, während er hier offen war (Dezember 2026, G3). */
  const [fremdGeaendert, setFremdGeaendert] = useState(false);
  /**
   * Das Angebot, das als NEUE FASSUNG überarbeitet wird (Testbericht
   * 30.09.2026, M17) — oder `null`. Es selbst bleibt, wie es beim Kunden
   * liegt; gespeichert wird ein neuer Entwurf, der darauf verweist.
   */
  const [fassungVon, setFassungVon] = useState<WithId<Quote> | null>(null);
  /**
   * Kennung und Nummer des neuen Angebots im Formular (24.12.2026). Kam nur
   * die Antwort nicht an, trifft der zweite Versuch damit das erste Angebot,
   * statt unter der nächsten Nummer noch eines anzulegen.
   */
  const versuch = useRef<Versuch | undefined>(undefined);
  /** Der Nachlass auf die Summe: der des Entwurfs oder Vorbilds, sonst der des Kunden (G-11) — und von Hand (A-7). */
  const [nachlass, setNachlass] = useState<NachlassEingabe | null>(null);
  const rabatt = useMemo(() => nachlassAus(nachlass), [nachlass]);
  /*
    DER NACHLASS WECHSELT MIT DEM KUNDEN — aber nur ein unberührter. Einen
    Rabatt aus einem Vorbild, einen eingetragenen oder ein bewusstes
    „weglassen“ überschreibt die Vorgabe nicht; ein geöffneter Entwurf
    behält, was er trägt.
  */
  const rabattZu = useRef<{ kunde: string; nachlass: InvoiceDiscount | null }>({ kunde: '', nachlass: null });
  const nachlassVorgabe = nachlassDesKunden(kunde);
  useEffect(() => {
    if (!kunde) return;
    const { kunde: vorher, nachlass: alt } = rabattZu.current;
    const neu = nachlassDesKunden(kunde);
    rabattZu.current = { kunde: kunde.id, nachlass: neu };
    if (vorher === kunde.id) return;
    const nachziehen = (n: NachlassEingabe | null) => (gleicherRabatt(nachlassAus(n), alt) ? nachlassEingabe(neu) : n);
    setNachlass(nachziehen);
    // Kam der Kunde mit dem Öffnen, ist auch sein Nachlass keine Eingabe.
    setAnfang((a) => (a && a.customerId === kunde.id ? { ...a, nachlass: nachziehen(a.nachlass) } : a));
  // Auch je Öffnung: derselbe Kunde bringt seinen Nachlass in jedes neue Angebot mit.
  }, [kunde, oeffnung]);
  /** Gespeicherte Stunden eines alten Angebots, dessen Haken abgeleitet wurden. */
  const [stundenVorher, setStundenVorher] = useState<number | null>(null);
  /** Wie weit die Liste geladen ist (siehe `ANGEBOTE_JE_SEITE`). */
  const [grenze, setGrenze] = useState(ANGEBOTE_JE_SEITE);
  const [suche, setSucheFeld] = useState(() => suchParameter.get('suche') ?? '');
  /*
    Suche und Ansicht in EINEM Schritt in die Adresse: zwei Aufrufe im selben
    Zug gingen beide vom selben Stand aus, und der zweite höbe den ersten auf.
  */
  const setSuche = (text: string, neueAnsicht?: Ansicht) => {
    setSucheFeld(text);
    setSuchParameter((alt) => {
      const p = new URLSearchParams(alt);
      if (text.trim()) p.set('suche', text);
      else p.delete('suche');
      if (neueAnsicht === 'offen') p.delete('ansicht');
      else if (neueAnsicht) p.set('ansicht', neueAnsicht);
      return p;
    }, { replace: true });
  };
  /**
   * Die Treffer der Suche über ALLE Angebote (17 I) — `null`, solange keine
   * Antwort zum aktuellen Begriff da ist. Bis dahin (und falls sie ausbleibt)
   * filtert die Liste das Geladene, so steht beim Tippen sofort etwas da.
   */
  const [treffer, setTreffer] = useState<{ begriff: string; zeilen: WithId<Quote>[] } | null>(null);
  const [suchFehler, setSuchFehler] = useState(false);
  function ansichtWaehlen(neu: Ansicht) {
    setSuchParameter((alt) => {
      const p = new URLSearchParams(alt);
      if (neu === 'offen') p.delete('ansicht');
      else p.set('ansicht', neu);
      return p;
    }, { replace: true });
  }
  /**
   * Die Ansicht vor dem Suchen, wenn die Suche sie auf „Alle“ gestellt hat —
   * wie bei den Rechnungen. Die Suche geht über alle Angebote; aus „Offen“
   * heraus fände sie ein angenommenes nicht, und wer eine Nummer sucht,
   * hielte es für verschwunden. Ist der Begriff wieder leer, kehrt die Liste
   * zurück; wer zwischendurch selbst eine Ansicht wählt, behält seine.
   */
  const vorDerSuche = useRef<Ansicht | null>(null);
  function sucheAendern(text: string) {
    const vorher = suche.trim();
    let neueAnsicht: Ansicht | undefined;
    if (!vorher && text.trim() && ansicht === 'offen') {
      vorDerSuche.current = ansicht;
      neueAnsicht = 'alle';
    } else if (vorher && !text.trim() && vorDerSuche.current) {
      neueAnsicht = vorDerSuche.current;
      vorDerSuche.current = null;
    }
    setSuche(text, neueAnsicht);
  }

  /*
    DER STEUERSATZ DES ANGEBOTS, nicht der heutige des Betriebs. Ein Entwurf
    vom Juni rechnet beim Bearbeiten mit dem Satz, mit dem er entstand.
  */
  const vatRate = bearbeitet?.vatRate ?? company?.rates?.vatRate ?? INVOICE_DEFAULTS.vatRate;
  const darfAendern = user ? darfAngeboteSchreiben(user) : false;
  /** Annehmen bleibt bei der Führung — auch wo jemand Angebote schreiben darf (A-13). */
  const darfAnnehmen = user ? isGF(user.role) : false;
  // „Neues Angebot“ aus „Suchen oder springen“ (F15): `?neu` öffnet das Formular — nur, wo der Knopf steht.
  useNeuAusAdresse(() => neuOeffnen(), darfAendern);

  /*
    „OFFEN“ FRAGT DIE DATENBANK NACH DEM ZUSTAND (A6), seitenweise ab der
    ältesten Bindefrist; Zahl und Liste aus derselben Bedingung. Vorher
    filterte „Offen“ nur die hundert jüngsten — ältere, längst abgelaufene
    versendete Angebote fielen still heraus. „Erledigt“ und „Alle“ bleiben
    die jüngsten zuerst.
  */
  const [zahlen, setZahlen] = useState<{ offen: number; alle: number } | null>(() => gemerkt?.zahlen ?? null);
  /** Fassungen neben den geladenen offenen — ob eine schon angenommen ist (G15). */
  const [nachbarn, setNachbarn] = useState<WithId<Quote>[]>(() => gemerkt?.nachbarn ?? []);
  const laden = useMemo(
    () => async () => {
      if (!user) return;
      if (stillLaden.current) stillLaden.current = false;
      else setLoading(true);
      // Gemerkt nur die erste Seite — „weitere laden“ beginnt beim nächsten Besuch wieder oben.
      const merkenWenn = (teil: Parameters<typeof merken>[0]) => { if (grenze === ANGEBOTE_JE_SEITE) merken(teil); };
      try {
        if (ansicht === 'offen') {
          const [liste, offen, alle] = await Promise.all([
            listOffeneQuotes(user.companyId, grenze),
            zaehleOffeneQuotes(user.companyId),
            zaehleQuotes(user.companyId),
          ]);
          setAngebote(liste);
          setZahlen({ offen, alle });
          // Scheitert das, fehlt nur der Hinweis „Fassung … angenommen“ — die Datenbank nähme ohnehin nicht an.
          const fassungen = await listFassungsNachbarn(
            user.companyId, liste.map((q) => q.id), liste.flatMap((q) => (q.vorgaengerId ? [q.vorgaengerId] : [])),
          ).catch(() => []);
          setNachbarn(fassungen);
          merkenWenn({ angebote: liste, zahlen: { offen, alle }, nachbarn: fassungen });
        } else {
          const liste = await listRecentQuotes(user.companyId, grenze);
          setAngebote(liste);
          setZahlen(null);
          setNachbarn([]);
          merkenWenn({ angebote: liste, zahlen: null, nachbarn: [] });
        }
      } catch (e) {
        setError(grundAus(e, 'Die Angebote konnten nicht geladen werden.'));
      } finally {
        setLoading(false);
      }
    },
    [user, grenze, ansicht, merken],
  );
  /*
    WIDERRUFEN NACH § 13a FAGG: das Angebot bleibt „Angenommen“, bis die
    Führung die Annahme zurücknimmt — in der Liste sah man es ihm nicht an.
    Scheitert die Abfrage, fehlt nur das Wort; Startseite und Akte sagen es.
  */
  const [widerrufen, setWiderrufen] = useState<ReadonlySet<string>>(new Set());
  const mitAngenommenen = angebote.some((q) => q.status === 'Angenommen');
  useEffect(() => {
    if (!mitAngenommenen) return;
    let weg = false;
    listOffeneWiderrufe()
      .then((w) => { if (!weg) setWiderrufen(new Set(w.map((x) => x.angebot))); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [mitAngenommenen, angebote]);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(laden);

  useEffect(() => {
    void laden();
  }, [laden]);

  /** Positionen und Summen — dieselbe Rechnung wie bei der Rechnung selbst. */
  const positionen = useMemo(() => positionenAus(zeilen), [zeilen]);
  const summen = useMemo(() => calcTotals(positionen, vatRate, rabatt), [positionen, vatRate, rabatt]);
  const kalkulierteStunden = useMemo(() => stundenAus(zeilen), [zeilen]);
  /** Ein Angebot nur aus Titeln und Texten bietet nichts an. */
  const preiszeilen = positionen.some((p) => (p.art ?? 'position') === 'position');

  /** Ein neues Angebot, mit dem, was die Herkunft vorgibt. */
  function frisch(vorgabe: Partial<AngebotStand> = {}): AngebotStand {
    return {
      customerId: '', kunde: null, address: '', validUntil: standardGueltigkeit(), quoteDate: todayStr(), notes: '',
      bedingungen: company?.angebotBedingungen ?? '', ort: { liegenschaftId: '', topId: '' }, liegenschaft: null,
      nachtragZu: null, vorOrt: LEER_VOR_ORT, zeilen: [{ ...LEERE_ZEILE }], nachlass: null,
      rabattZu: { kunde: '', nachlass: null }, stundenVorher: null, fassungVon: null, versuch: undefined, ...vorgabe,
    };
  }

  const stand = (): AngebotStand => ({
    customerId, kunde, address, validUntil, quoteDate, notes, bedingungen, ort, liegenschaft, nachtragZu, vorOrt, zeilen,
    nachlass, rabattZu: rabattZu.current, stundenVorher, fassungVon, versuch: versuch.current,
  });
  const beruehrt = formOffen && !!anfang && eingabeAus(stand()) !== eingabeAus(anfang);

  function standSetzen(s: AngebotStand) {
    versuch.current = s.versuch;
    rabattZu.current = s.rabattZu;
    setCustomerId(s.customerId);
    if (s.kunde) setKunde(s.kunde);
    setAddress(s.address);
    setValidUntil(s.validUntil);
    setQuoteDate(s.quoteDate);
    setNotes(s.notes);
    setBedingungen(s.bedingungen);
    setOrt(s.ort);
    setLiegenschaft(s.liegenschaft);
    setNachtragZu(s.nachtragZu);
    setVorOrt(s.vorOrt);
    setZeilen(s.zeilen);
    setNachlass(s.nachlass);
    setStundenVorher(s.stundenVorher);
    setFassungVon(s.fassungVon);
    setVorOrtUebernommen(false);
    setNachtragHinweis(null);
    setKatalogOffen(false);
    setFremdGeaendert(false);
    setError(null);
  }

  /*
    EIN ANGEFANGENES ANGEBOT GEHT NICHT VERLOREN (D2-B3, E-F11): „Abbrechen“
    und das Verlassen der Seite legen es beiseite, dieselbe Herkunft holt es
    zurück und sagt es. Vorher blieb es nach „Abbrechen“ wortlos stehen, und
    mit einem Tipp im Menü war es weg.
  */
  function ablegen() {
    if (beruehrt) entwurfAblegen(offenAls.current, stand());
    else entwurfVerwerfen(offenAls.current);
  }
  const beimWeggehen = useRef<() => void>(() => undefined);
  const nutzer = speicherNutzer();
  beimWeggehen.current = () => {
    // Nach dem Abmelden bleibt nichts liegen.
    if (formOffen && !bearbeitet && speicherNutzer() === nutzer) ablegen();
  };
  useEffect(() => () => beimWeggehen.current(), []);

  /*
    JEDER WEG INS FORMULAR GEHT HIER DURCH. Es steht auf der Seite, nicht in
    einem Fenster: „Suchen oder springen“, eine Zeile und jede Adresse
    erreichen es auch, während es offen ist. Der abgelegte Entwurf kam so in
    ein Angebot, das gerade bearbeitet wurde, und „Speichern“ überschrieb es.
    Jetzt: dasselbe bleibt stehen, ein geändertes fragt, ein neues wird
    beiseitegelegt. Über den Verweis, weil manche Adresse erst nachlädt.
  */
  const nachRueckfrage = useRef<(() => void) | null>(null);
  const wechsel = useRef<(name: string, los: () => void) => void>(() => undefined);
  wechsel.current = (name, los) => {
    const oeffnen = () => {
      offenAls.current = name;
      los();
      setOeffnung((n) => n + 1);
      setFormOffen(true);
      window.scrollTo?.({ top: 0 });
    };
    if (!formOffen) return oeffnen();
    // Schon offen: nur hinauf dorthin — die Zeile, die es öffnet, steht weit darunter.
    if (offenAls.current === name) return void window.scrollTo?.({ top: 0 });
    if (bearbeitet && beruehrt) {
      nachRueckfrage.current = oeffnen;
      setAbbrechenFragen(true);
      return;
    }
    if (!bearbeitet) ablegen();
    oeffnen();
  };

  function neuOeffnen(name = 'neues-angebot', vorgabe: Partial<AngebotStand> = {}, zurueck: string | null = null) {
    wechsel.current(name, () => {
      const neu = frisch(vorgabe);
      const e = entwurfLesen<AngebotStand>(name);
      setBearbeitet(null);
      setAnfang(neu);
      standSetzen(e ?? neu);
      setVonVorhin(!!e);
      herkunft.current = zurueck;
    });
  }

  function schliessen() {
    const zurueck = herkunft.current;
    herkunft.current = null;
    standSetzen(frisch());
    setBearbeitet(null);
    setVonVorhin(false);
    setFormOffen(false);
    if (zurueck) einenSchrittZurueck(navigate, zurueck);
  }

  /** Nach dem Speichern: zu, aber auf der Liste bleiben — der Weg zum Angebot steht in der Meldung. */
  function fertig() {
    herkunft.current = null;
    schliessen();
  }

  /** Am gespeicherten Entwurf fragt es, wenn etwas geändert ist; ein neues Angebot wird beiseitegelegt. */
  function abbrechen() {
    if (bearbeitet && beruehrt) {
      nachRueckfrage.current = null;
      setAbbrechenFragen(true);
      return;
    }
    if (!bearbeitet) ablegen();
    schliessen();
  }
  const warnung = useUngespeichertWarnung(beruehrt && !!bearbeitet);

  /** Ein gespeichertes Angebot als Stand des Formulars. */
  function standAus(q: WithId<Quote>): AngebotStand {
    const { zeilen: ausAngebot, geraten } = zeilenAus(q);
    return frisch({
      customerId: q.customerId ?? '',
      address: q.address ?? '',
      validUntil: q.validUntil,
      quoteDate: q.quoteDate || todayStr(),
      notes: q.notes ?? '',
      bedingungen: q.bedingungen ?? '',
      // Auch eine neue Fassung und eine Kopie stehen in derselben Liegenschaft (M02c).
      ort: { liegenschaftId: q.liegenschaftId ?? '', topId: q.topId ?? '' },
      nachtragZu: q.projectId && q.projectNumber ? { id: q.projectId, nummer: q.projectNumber } : null,
      vorOrt: {
        name: q.ansprechpartnerName ?? '', telefon: q.ansprechpartnerTelefon ?? '',
        dringlichkeit: q.dringlichkeit ?? '', wunschtermin: q.wunschtermin ?? '',
      },
      zeilen: ausAngebot,
      nachlass: nachlassEingabe(q.discount),
      // Der Rabatt gehört zu diesem Kunden, auch „keiner“ — erst ein anderer Kunde bringt seinen mit.
      rabattZu: { kunde: q.customerId ?? '', nachlass: null },
      stundenVorher: geraten ? q.kalkulierteStunden : null,
    });
  }

  /*
    KUNDENWECHSEL LÖST DEN NACHTRAG (Durchsicht 23.11.2026, A-3), wenn die
    Baustelle nicht dem neuen Kunden gehört — mit einem Satz, statt still.
    Vorher blieb sie stehen: über den Annahme-Link landete das Angebot von
    Familie Berger an der Baustelle der Hausverwaltung. Ist der Kunde der
    Baustelle noch nicht bekannt (Entwurf zum Bearbeiten geöffnet), wird sie
    nachgefragt. Ohne Kunden an einer Seite (Altdaten) bleibt sie.
  */
  function kundeWaehlen(id: string, k: WithId<Customer> | null) {
    const vorher = kunde?.address;
    setCustomerId(id);
    setKunde(k);
    nachtragZumKunden(id);
    // Vorschlag, nicht Überschreiben: nur ein leeres Feld oder der
    // unveränderte Vorschlag des vorigen Kunden wird ersetzt (G3).
    if (!address || address === vorher) setAddress(k?.address ?? '');
  }

  function nachtragZumKunden(neuerKunde: string) {
    const n = nachtragZu;
    if (!n || !neuerKunde) return;
    const loesen = (kundeId: string | null | undefined, kunde: string | undefined) => {
      if (!kundeId || kundeId === neuerKunde) return;
      setNachtragZu((jetzt) => (jetzt?.id === n.id ? null : jetzt));
      setNachtragHinweis({ text: `Nachtrag gelöst — ${n.nummer} gehört zu ${kunde ?? 'einem anderen Kunden'}.`, wo: 'kunde' });
    };
    if (n.kundeId !== undefined) {
      loesen(n.kundeId, n.kunde);
      return;
    }
    if (!user) return;
    // Die Zuordnung bleibt — die Annahme prüft den Kunden selbst (`app.angebot_annehmen_kern`) —, aber nicht wortlos.
    const ungeprueft = () => setNachtragHinweis({
      text: `Ob ${n.nummer} zu diesem Kunden gehört, ließ sich nicht prüfen. Der Nachtrag bleibt; die Annahme prüft es.`, wo: 'kunde', ungeprueft: n.id,
    });
    listProjectsByIds(user.companyId, [n.id])
      .then(([p]) => {
        if (!p) return ungeprueft();
        setNachtragZu((jetzt) => (jetzt?.id === n.id ? { ...jetzt, kundeId: p.customerId ?? null, kunde: p.customerName } : jetzt));
        loesen(p.customerId ?? null, p.customerName);
      })
      .catch(ungeprueft);
  }

  /** Den gespeicherten Stand eines Entwurfs ins Formular setzen. */
  function gespeichertenSetzen(q: WithId<Quote>) {
    const s = standAus(q);
    setAnfang(s);
    standSetzen(s);
    setVonVorhin(false);
    setBearbeitet(q);
  }

  /** Einen Entwurf ins Formular holen. */
  function bearbeiten(q: WithId<Quote>, zurueck: string | null = null) {
    wechsel.current(`bearbeiten|${q.id}`, () => {
      gespeichertenSetzen(q);
      herkunft.current = zurueck;
    });
  }

  /**
   * Ein Angebot als Vorlage für ein neues (M17): als NEUE FASSUNG mit
   * Verweis auf das alte, oder als unabhängige KOPIE. Das alte bleibt
   * unverändert; das neue bekommt eine eigene Nummer, ein neues Datum und
   * eine neue Gültigkeit.
   */
  function alsVorlage(q: WithId<Quote>, fassung: boolean, zurueck: string | null = null) {
    const s = standAus(q);
    neuOeffnen(`neues-angebot|${fassung ? 'fassung' : 'kopie'}|${q.id}`, {
      ...s,
      quoteDate: todayStr(),
      validUntil: standardGueltigkeit(),
      // Eine neue Fassung eines Nachtrags bleibt ein Nachtrag; eine Kopie ist ein eigenes Angebot.
      nachtragZu: fassung && q.status !== 'Angenommen' ? s.nachtragZu : null,
      fassungVon: fassung ? q : null,
    }, zurueck);
  }

  /*
    VON DER ANGEBOTSSEITE KOMMEND: `/quotes?bearbeiten=<id>`. Geöffnet wird
    erst, wenn die Liste da ist — und nur ein Entwurf. Der Parameter geht
    danach weg, sonst öffnete jedes Neuladen die Maske wieder.

    NICHT NUR AUS DER GELADENEN LISTE. Sie hält die jüngsten hundert; ein
    älteres Angebot öffnet die Angebotsseite trotzdem, und dort stehen
    „Bearbeiten“, „Neue Fassung“ und „Als Kopie anlegen“. Gesucht wurde nur
    im Geladenen — der Parameter ging weg, und es geschah schlicht nichts.
    Fehlt es dort, wird es einzeln nachgeladen; gibt es das nicht (mehr),
    sagt die Seite das.
  */
  const zuBearbeiten = suchParameter.get('bearbeiten');
  const zuFassen = suchParameter.get('neueFassung');
  const zuKopieren = suchParameter.get('kopie');
  useEffect(() => {
    if ((!zuBearbeiten && !zuFassen && !zuKopieren) || loading || !user) return;
    const id = (zuBearbeiten ?? zuFassen ?? zuKopieren)!;
    let abgebrochen = false;
    function oeffnen(q: WithId<Quote>) {
      const akte = `/quotes/${id}`;
      if (zuBearbeiten && q.status === 'Entwurf') bearbeiten(q, akte);
      else if (zuFassen && q.status !== 'Entwurf') alsVorlage(q, true, akte);
      else if (zuKopieren) alsVorlage(q, false, akte);
    }
    function parameterWeg() {
      // Nur diese drei gehen weg: die gewählte Ansicht der Liste bleibt stehen.
      const p = new URLSearchParams(suchParameter);
      for (const name of ['bearbeiten', 'neueFassung', 'kopie']) p.delete(name);
      setSuchParameter(p, { replace: true });
    }
    const geladen = angebote.find((a) => a.id === id);
    if (geladen || !darfAendern) {
      if (geladen && darfAendern) oeffnen(geladen);
      parameterWeg();
      return;
    }
    void (async () => {
      try {
        const q = await getQuote(user.companyId, id);
        if (abgebrochen) return;
        if (q) oeffnen(q);
        else setError('Dieses Angebot gibt es nicht (mehr) — es lässt sich deshalb nicht öffnen.');
      } catch (e) {
        if (abgebrochen) return;
        setError(grundAus(e, 'Das Angebot konnte nicht geladen werden.'));
      }
      // Erst danach: ohne die Parameter liefe der Effekt neu, und das Aufräumen
      // verwürfe die Antwort, bevor sie das Formular öffnet.
      parameterWeg();
    })();
    return () => {
      abgebrochen = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zuBearbeiten, zuFassen, zuKopieren, loading, angebote]);

  /*
    AUS DER KUNDEN- ODER LIEGENSCHAFTSAKTE (V3): `?neu=fuer&kunde=…` öffnet
    ein neues Angebot mit Kunde, Ort und Liegenschaft vorbelegt — ohne zweite
    Kundensuche.
  */
  const neuFuer = neuFuerLesen(suchParameter);
  const neuFuerSchluessel = neuFuer ? JSON.stringify(neuFuer) : null;
  useEffect(() => {
    if (!neuFuer || !user) return;
    let weg = false;
    void (async () => {
      const v = await neuFuerLaden(user.companyId, neuFuer);
      if (weg) return;
      if (darfAendern) {
        const nachlassVonIhm = nachlassDesKunden(v.kunde);
        neuOeffnen(`neues-angebot|fuer|${neuFuer.kunde ?? ''}|${neuFuer.liegenschaft ?? ''}|${neuFuer.top ?? ''}`, {
          ...(v.kunde ? {
            customerId: v.kunde.id, kunde: v.kunde,
            nachlass: nachlassEingabe(nachlassVonIhm), rabattZu: { kunde: v.kunde.id, nachlass: nachlassVonIhm },
          } : {}),
          address: v.ort,
          ...(v.liegenschaft ? { ort: { liegenschaftId: v.liegenschaft.id, topId: neuFuer.top ?? '' }, liegenschaft: v.liegenschaft } : {}),
        }, akteZu(neuFuer));
      }
      setSuchParameter(ohneNeuFuer(suchParameter), { replace: true });
    })();
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neuFuerSchluessel, user]);

  /*
    VON DER STARTSEITE ZU EINER GRUPPE (A-16): `/quotes?gruppe=arbeit` rollt
    dorthin, sobald die Liste steht — am Handy stehen die Entwürfe sonst unter
    allem, was beim Kunden liegt. Danach geht der Parameter weg, sonst spränge
    die Liste bei jeder Rückkehr aus einem Angebot wieder.
  */
  const zurGruppe = suchParameter.get('gruppe');
  useEffect(() => {
    if (!zurGruppe || loading) return;
    document.getElementById(`gruppe-${zurGruppe}`)?.scrollIntoView?.({ block: 'start' });
    const rest = new URLSearchParams(suchParameter);
    rest.delete('gruppe');
    setSuchParameter(rest, { replace: true });
  }, [zurGruppe, loading, suchParameter, setSuchParameter]);

  /*
    AUS DER BAUSTELLENAKTE (A3, F6): `/quotes?baustelle=<id>` öffnet ein
    neues Angebot als Nachtrag dazu — Kunde, Ort und Liegenschaft der
    Baustelle vorbelegt. Der Parameter geht danach weg, sonst öffnete jedes
    Neuladen das Formular wieder.
  */
  const fuerBaustelle = suchParameter.get('baustelle');
  useEffect(() => {
    if (!fuerBaustelle || !user) return;
    let weg = false;
    void (async () => {
      try {
        const [p] = await listProjectsByIds(user.companyId, [fuerBaustelle]);
        if (weg) return;
        if (!p) {
          setError('Diese Baustelle gibt es nicht (mehr) — der Nachtrag lässt sich nicht vorbelegen.');
        } else if (darfAendern) {
          neuOeffnen(`neues-angebot|nachtrag|${p.id}`, {
            customerId: p.customerId ?? '',
            address: p.address ?? '',
            ort: { liegenschaftId: p.liegenschaftId ?? '', topId: p.topId ?? '' },
            nachtragZu: { id: p.id, nummer: p.projectNumber, kundeId: p.customerId ?? null, kunde: p.customerName },
          }, `/admin-projects/${p.id}`);
        }
      } catch (e) {
        if (!weg) setError(grundAus(e, 'Die Baustelle konnte nicht geladen werden.'));
      }
      if (weg) return;
      const rest = new URLSearchParams(suchParameter);
      rest.delete('baustelle');
      setSuchParameter(rest, { replace: true });
    })();
    return () => {
      weg = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fuerBaustelle, user]);

  /** Der nächste Schritt — versenden, Link, PDF — steht auf der Angebotsseite (E-F29). */
  const zumAngebot = (id: string): MeldungAktion => ({ label: 'Angebot öffnen', onClick: () => navigate(`/quotes/${id}`) });

  async function aenderungenSpeichern() {
    if (!bearbeitet || !kunde || !preiszeilen) return;
    const falsch = zeilenFehler(zeilen) ?? nachlassFehler(nachlass, summen.subtotalNetto);
    if (falsch) {
      setError(falsch);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updateQuote(bearbeitet.id, {
        customerId: kunde.id,
        customerName: kunde.name,
        address,
        quoteDate,
        validUntil,
        positions: positionen,
        discount: rabatt,
        ...summen,
        vatRate,
        kalkulierteStunden,
        notes,
        bedingungen: bedingungen.trim() || null,
        ...vorOrtFelder(vorOrt),
        // A3: die Baustelle des Nachtrags — `null` löst eine Zuordnung, die es gab.
        ...(nachtragZu || bearbeitet.projectNumber ? { projectNumber: nachtragZu?.nummer ?? null } : {}),
        // M02c: nur was sich an Liegenschaft und Top geändert hat.
        ...(liegenschaftenAn ? zuordnungAenderung(ort, bearbeitet) : {}),
        stand: bearbeitet.updatedAt,
      });
      toast.success(`Angebot ${bearbeitet.quoteNumber} gespeichert`, zumAngebot(bearbeitet.id));
      fertig();
      await laden();
    } catch (e) {
      // Überholter Stand (G3): fragen, statt die fremde Änderung zu überschreiben.
      if ((e as { code?: string }).code === 'SL409') setFremdGeaendert(true);
      // Die Datenbank sagt, warum — etwa „Nur ein Entwurf lässt sich ändern".
      else setError(grundAus(e, 'Das Angebot konnte nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  /*
    DAS FORMULAR BEKOMMT DEN FOKUS (D2-C2): er lag nach dem Öffnen auf der
    Seite, und wer mit der Tastatur arbeitet, ging erst durch die ganze
    Navigation. Ins Kundenfeld — am Handy nur aufs Formular, dort schöbe die
    Bildschirmtastatur es halb aus dem Bild.
  */
  const formularRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!formOffen) return;
    const feld = handy ? null : document.getElementById('anqk');
    (feld ?? formularRef.current)?.focus({ preventScroll: true });
    // Nur beim Öffnen — ein gedrehtes Tablet soll den Fokus nicht holen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOffen, oeffnung]);

  /** Strg + Enter drückt den Knopf, nicht die Funktion dahinter: gesperrt bleibt gesperrt (wie in der Rechnung, D3-C11). */
  function hauptaktionPerTaste(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.repeat || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLButtonElement>('button[data-hauptaktion]')?.click();
  }

  /** Nach der Rückfrage: den gespeicherten Stand ins Formular holen — oder nur zur Kenntnis nehmen und die Eingabe behalten. */
  async function fremdenStandKlaeren(uebernehmen: boolean) {
    if (!user || !bearbeitet) return;
    setBusy(true);
    setError(null);
    try {
      const q = await getQuote(user.companyId, bearbeitet.id);
      if (q?.status !== 'Entwurf') setError('Dieses Angebot ist kein Entwurf mehr — es lässt sich nicht mehr ändern.');
      else if (uebernehmen) gespeichertenSetzen(q);
      else setBearbeitet({ ...bearbeitet, updatedAt: q.updatedAt });
      setFremdGeaendert(false);
    } catch (e) {
      setError(grundAus(e, 'Das Angebot konnte nicht geladen werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function anlegen() {
    if (!user || !kunde || !preiszeilen) return;
    const falsch = zeilenFehler(zeilen) ?? nachlassFehler(nachlass, summen.subtotalNetto);
    if (falsch) {
      setError(falsch);
      return;
    }
    setBusy(true);
    setError(null);
    const name = offenAls.current;
    const v = { ...versuchFuer(versuch.current, kunde.id) };
    versuch.current = v;
    try {
      const nummer = v.nummer ?? await reserveQuoteNumber(user.companyId, vorsaetze.angebot);
      v.nummer = nummer;
      await createQuote(user.companyId, {
        quoteNumber: nummer,
        customerId: kunde.id,
        customerName: kunde.name,
        address,
        quoteDate,
        validUntil,
        status: 'Entwurf',
        positions: positionen,
        // Neu: der Nachlass des Kunden; als Fassung oder Kopie der des Vorbilds.
        discount: rabatt,
        // `calcTotals` liefert `discountAmount` mit — dieselbe Rechnung wie
        // bei der Rechnung selbst, damit beide nie auseinanderlaufen.
        ...summen,
        vatRate,
        kalkulierteStunden,
        notes,
        ...(bedingungen.trim() ? { bedingungen: bedingungen.trim() } : {}),
        ...(fassungVon ? { vorgaengerId: fassungVon.id } : {}),
        ...vorOrtFelder(vorOrt),
        ...(nachtragZu ? { projectNumber: nachtragZu.nummer } : {}),
        // M02c: nur mit der Unterfähigkeit — ohne sie entsteht das Angebot wie bisher.
        ...(liegenschaftenAn ? zuordnungAenderung(ort, null) : {}),
      }, v.kennung);
      toast.success(
        fassungVon ? `Angebot ${nummer} als neue Fassung von ${fassungVon.quoteNumber} angelegt` : `Angebot ${nummer} angelegt`,
        zumAngebot(v.kennung),
      );
      entwurfVerwerfen(name);
      fertig();
      await laden();
    } catch (err) {
      if ((err as { code?: string }).code === 'SL409') {
        // Der erste Versuch kam an, und jemand hat das Angebot seither geändert: fragen wie beim Bearbeiten (G3).
        const da = await getQuote(user.companyId, v.kennung).catch(() => null);
        if (da) {
          // Ab hier ist es das vorhandene Angebot: ein Entwurf mit seiner Kennung überschriebe es später noch einmal.
          entwurfVerwerfen(name);
          offenAls.current = `bearbeiten|${da.id}`;
          setAnfang(standAus(da));
          setVonVorhin(false);
          setBearbeitet(da);
          setFremdGeaendert(true);
          return;
        }
      }
      const doppelt = `Die Nummer ${v.nummer} ist schon vergeben — bitte noch einmal, dann mit der nächsten.`;
      if (/duplicate key/i.test((err as Error).message)) v.nummer = null;
      setError(grundAus(err, 'Das Angebot konnte nicht angelegt werden.', { doppelt }));
    } finally {
      setBusy(false);
    }
  }

  /*
    STATUS SETZEN MIT MELDUNG. Die Knöpfe riefen `updateQuote` ohne Fang auf:
    scheiterte es, geschah für den Betrachter nichts, und der Fehler landete
    unbemerkt in der Konsole.
  */
  async function status(q: WithId<Quote>, neu: Quote['status'], meldung: string, aktion?: MeldungAktion) {
    setBusy(true);
    setError(null);
    try {
      await updateQuote(q.id, { status: neu });
      toast.success(meldung, aktion);
      await laden();
    } catch (err) {
      setError(grundAus(err, 'Der Status konnte nicht gespeichert werden.'));
    } finally {
      setBusy(false);
    }
  }

  /** Nach der Rückfrage (A5): scheitert es, bleibt der Dialog offen und sagt den Grund der Datenbank. */
  async function statusNachFrage(q: WithId<Quote>, neu: Quote['status'], meldung: string) {
    // A12: liegt das Angebotsdatum zurück, im selben Schritt auf heute (samt Bindefrist) — der Entwurf ist noch änderbar.
    const datum = neu === 'Versendet' && q.status === 'Entwurf' && datumHeute ? datumAufHeute(q, todayStr()) : null;
    await updateQuote(q.id, { status: neu, ...(datum ?? {}) });
    toast.success(meldung);
    await laden();
  }

  /** Annehmen — der Ablauf steht in `angebotAnnehmen`, für Liste und Angebotsseite. */
  async function annehmen(q: WithId<Quote>) {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      const r = await angebotAnnehmen(
        user.companyId, q, vorsaetze.baustelle, abrechnung, ziel.art === 'nachtrag' ? ziel.baustelleId : null,
      );
      // V4: die Meldung trägt den nächsten Schritt.
      toast.success(annahmeMeldung(r), naechsterSchritt(user.role, company?.modules, r.projectNumber, navigate));
      await laden();
    } catch (err) {
      setError(grundAus(err, 'Die Baustelle konnte nicht angelegt werden.'));
    } finally {
      setBusy(false);
    }
  }

  const vorgabeBedingungen = company?.angebotBedingungen?.trim() ?? '';
  const suchbegriff = suche.trim();
  useEffect(() => {
    if (!user || !suchbegriff) {
      setSuchFehler(false);
      return;
    }
    let weg = false;
    const zeit = setTimeout(() => {
      sucheAngebote(user.companyId, suchbegriff)
        .then((zeilen) => {
          if (weg) return;
          setTreffer({ begriff: suchbegriff, zeilen });
          setSuchFehler(false);
        })
        .catch(() => {
          if (!weg) setSuchFehler(true);
        });
    }, 300);
    return () => {
      weg = true;
      clearTimeout(zeit);
    };
    // `angebote` als Auslöser: nach Annehmen, Versenden oder Löschen zeigen die Treffer den neuen Stand.
  }, [user, suchbegriff, angebote]);

  if (!user) return null;

  /*
    DIE OFFENEN NACH DEM, WAS ZU TUN IST (V11, 24.12.2026). „Nachfassen“:
    versendet und abgelaufen — der Kunde kann es so nicht mehr annehmen.
    „Wartet auf Antwort“: versendet, die bald ablaufende Frist zuerst. „In
    Arbeit“: die Entwürfe, die noch beim Betrieb liegen; ein abgelaufener
    steht dort zuoberst, statt wie vorher zwischen den versendeten — beim
    Kunden ist er ja nicht. Untereinander steht zuoberst, was zuerst jemanden
    braucht; am Schreibtisch liegen die drei nebeneinander in der Reihenfolge,
    in der ein Angebot sie durchläuft.
  */
  const heute = todayStr();
  const istOffen = (q: WithId<Quote>) => q.status === 'Entwurf' || q.status === 'Versendet';
  const abgelaufen = (q: WithId<Quote>) => istOffen(q) && q.validUntil < heute;
  const nachFrist = (a: WithId<Quote>, b: WithId<Quote>) => a.validUntil.localeCompare(b.validUntil);
  const begriff = suchbegriff.toLowerCase();
  const serverTreffer = treffer && suchbegriff && treffer.begriff === suchbegriff ? treffer.zeilen : null;
  const gesucht = begriff
    ? serverTreffer ??
      angebote.filter((q) =>
        [q.quoteNumber, q.customerName, q.address, q.projectNumber].some((x) => x?.toLowerCase().includes(begriff)),
      )
    : angebote;
  const entwuerfe = gesucht.filter((q) => q.status === 'Entwurf');
  const gruppen: { id: string; titel: string; leer?: string; zeilen: WithId<Quote>[] }[] =
    ansicht === 'offen'
      ? [
          { id: 'nachfassen', titel: 'Nachfassen', leer: 'Keine Frist abgelaufen.', zeilen: gesucht.filter((q) => q.status === 'Versendet' && abgelaufen(q)).sort(nachFrist) },
          { id: 'wartet', titel: 'Wartet auf Antwort', leer: 'Nichts beim Kunden.', zeilen: gesucht.filter((q) => q.status === 'Versendet' && !abgelaufen(q)).sort(nachFrist) },
          { id: 'arbeit', titel: 'In Arbeit', leer: 'Kein Entwurf.', zeilen: [...entwuerfe.filter(abgelaufen).sort(nachFrist), ...entwuerfe.filter((q) => !abgelaufen(q))] },
        ]
      : ansicht === 'erledigt'
        ? [
            { id: 'angenommen', titel: 'Angenommen', zeilen: gesucht.filter((q) => q.status === 'Angenommen') },
            { id: 'abgelehnt', titel: 'Abgelehnt', zeilen: gesucht.filter((q) => q.status === 'Abgelehnt') },
            // G15: eine andere Fassung desselben Angebots wurde angenommen.
            { id: 'ersetzt', titel: 'Ersetzt durch eine andere Fassung', zeilen: gesucht.filter((q) => q.status === 'Ersetzt') },
          ]
        : [{ id: 'alle', titel: 'Alle Angebote', zeilen: gesucht }];
  const sichtbar = gruppen.filter((g) => g.zeilen.length > 0);
  const tafel = schreibtisch && ansicht === 'offen';
  // Die ganze Zeile mit Spalten rechts gibt es nur in den Listen am Schreibtisch.
  const gestapelt = tafel || !schreibtisch;
  // Summen nur, wenn alle offenen geladen sind — sonst stünde dort weniger, als offen ist.
  const mitSumme = ansicht === 'offen' && !begriff && !!zahlen && angebote.length >= zahlen.offen;
  const gruppe = (g: (typeof gruppen)[number]) => (
    <Gruppe
      key={`${ansicht}-${g.id}`}
      titel={g.titel}
      zeilen={g.zeilen}
      zeile={zeile}
      {...(tafel ? { leer: g.leer } : {})}
      {...(mitSumme && g.zeilen.some((q) => !nochLeer(q)) ? { summe: g.zeilen.reduce((n, q) => n + q.totalBrutto, 0) } : {})}
    />
  );
  const leer =
    begriff
      ? `Gesucht wurde „${suchbegriff}“ in Nummer, Kunde, Ort und Baustelle.`
      : (zahlen ? zahlen.alle : angebote.length) === 0
        ? 'Noch kein Angebot erstellt.'
        : ansicht === 'offen'
          ? 'Kein offenes Angebot.'
          : 'Noch kein Angebot angenommen oder abgelehnt.';

  const zeile = (q: WithId<Quote>) => {
    const schonAngenommen = fassungsHinweis(q, [...angebote, ...nachbarn]).angenommen;
    const annehmen = () => { setAbrechnung('Pauschal'); setZiel(zielVorgabe(q)); setAnnehmenFragen(q); };
    /*
      AM HANDY EIN KNOPF UND „⋯“ (E72, 09.11.2026): mit zwei Knöpfen brach
      die Zeile auf 390 px in drei Reihen und wurde 280 px hoch. Dort bleibt
      der naheliegende Schritt sichtbar — beim Entwurf „Bearbeiten“, beim
      versendeten „Annehmen → Baustelle“, ist seine Frist vorbei „Neue
      Fassung“ (V11) —, der zweite steht zuoberst im Menü. Genauso in den
      drei Spalten am Schreibtisch, die nicht breiter sind als ein Telefon.
      In der ganzen Zeile bleiben beide Knöpfe (Analyse 03.10.2026, Paket 2).
    */
    const knapp = (handy || tafel) && darfAendern && !schonAngenommen;
    const nachfassen = q.status === 'Versendet' && abgelaufen(q);
    const annehmenInsMenue = darfAnnehmen && knapp && (q.status === 'Entwurf' || nachfassen);
    const fassungInsMenue = darfAnnehmen && knapp && q.status === 'Versendet' && !nachfassen;
    const frist = fristZustand(q, heute);
    return (
    <ListRow
      key={q.id}
      gestapelt={gestapelt}
      // DIE GANZE ZEILE führt zur Angebotsseite — Positionen, Anmerkungen, PDF.
      to={`/quotes/${q.id}`}
      // Berührt: Baustein und Angebot vorab — aus dieser Zeile, ohne Anfrage (L12).
      vorbereiten={user ? () => akteVorbereiten(`/quotes/${q.id}`, { schluessel: speicherSchluessel('angebotsakte', user, q.id), daten: { angebot: q } }) : undefined}
      title={<OhneUmbruch text={q.customerName} />}
      nummer={q.quoteNumber}
      // Ohne Position ist nichts kalkuliert — „€ 0,00“ und „0 h“ läsen sich wie ein Ergebnis.
      wert={nochLeer(q) ? undefined : <>{euro(q.totalBrutto)} <small>brutto</small></>}
      // Mit Knöpfen in der Zeile zeigt schon sie, dass es weitergeht; ohne zeigt es der Pfeil (D2-A8).
      pfeil={!darfAendern || q.status === 'Angenommen' || q.status === 'Ersetzt'}
      zustand={
        <>
          {/* In „Offen“ sagt die Gruppe, dass es beim Kunden liegt; an der Zeile steht, wie lange noch. */}
          {!(ansicht === 'offen' && q.status === 'Versendet' && frist) && <Zustand stand={STAND[q.status]}>{q.status}</Zustand>}
          {/* K-4: wie im Kopf der Angebotsseite — bis die Führung die Annahme zurücknimmt. */}
          {q.status === 'Angenommen' && widerrufen.has(q.id) && <Zustand stand="achtung">Vom Kunden widerrufen</Zustand>}
          {frist && (ansicht === 'offen' || frist.stand === 'achtung') && <Zustand stand={frist.stand}>{frist.text}</Zustand>}
        </>
      }
      subtitle={
        // Datum und Gültigkeit, darunter Kalkulation und Baustelle.
        <Angaben
          teile={[
            datumAT(q.quoteDate),
            `gültig bis ${datumAT(q.validUntil)}`,
            nochLeer(q) ? 'noch ohne Positionen' : q.kalkulierteStunden > 0 ? `${fmtStunden(q.kalkulierteStunden)} h kalkuliert` : null,
            q.projectNumber ? <>Baustelle <span className="nr">{q.projectNumber}</span></> : null,
          ]}
        />
      }
    >
      {/*
        HÖCHSTENS ZWEI KNÖPFE, DER REST IM „⋯“ (Analyse 03.10.2026,
        Paket 2). Bis zu fünf Knöpfe je Zeile — wie bei Baustellen
        und Rechnungen steht das Seltenere jetzt im Menü, mit
        Namen, die sagen, was passiert.
      */}
      {/* Die Zeile öffnet das Angebot; der Stift führt gleich ins Formular (E74). */}
      {darfAendern && q.status === 'Entwurf' && (
        <BearbeitenKnopf label={`Angebot ${q.quoteNumber} bearbeiten`} disabled={busy} onClick={() => bearbeiten(q)} />
      )}
      {/* M17: was beim Kunden liegt, wird als neue Fassung überarbeitet. */}
      {darfAendern && (q.status === 'Versendet' || q.status === 'Abgelehnt') && !fassungInsMenue && (
        <Button variant="ghost" disabled={busy} onClick={() => alsVorlage(q, true)}>
          Neue Fassung
        </Button>
      )}
      {/*
        NICHT, WENN EINE ANDERE FASSUNG SCHON ANGENOMMEN IST (Runde 6, G15) —
        das gibt es noch im Bestand von vor dem Stand „Ersetzt“. Die Datenbank
        nähme ohnehin nicht an; hier steht stattdessen, welche es ist.
      */}
      {darfAendern && (q.status === 'Versendet' || q.status === 'Entwurf') && (
        schonAngenommen ? (
          <Marke>Fassung {schonAngenommen.quoteNumber} angenommen</Marke>
        ) : annehmenInsMenue || !darfAnnehmen ? null : (
          <Button variant="ghost" loading={busy} onClick={annehmen}>
            Annehmen → Baustelle
          </Button>
        )
      )}
      {darfAendern && (q.status === 'Versendet' || q.status === 'Entwurf') && (
        <RowMenu
          about={`Angebot ${q.quoteNumber}`}
          items={[
            // Am Handy rückt der zweite Schritt hierher (E72), als Erstes im Menü.
            ...(annehmenInsMenue ? [{ label: 'Annehmen → Baustelle', onSelect: annehmen }] : []),
            ...(fassungInsMenue ? [{ label: 'Neue Fassung', onSelect: () => void alsVorlage(q, true) }] : []),
            ...(q.status === 'Entwurf'
              ? [{ label: 'Als versendet markieren', onSelect: () => { setDatumHeute(true); setWechselFrage({ q, frage: statusFrage(q, 'versenden') }); } }]
              : []),
            { label: 'Als abgelehnt markieren', onSelect: () => setWechselFrage({ q, frage: statusFrage(q, 'ablehnen') }) },
            // Verwerfen nur im Entwurf: alles Versendete bleibt
            // nachvollziehbar, auch ein abgelehntes Angebot. Nicht rot —
            // es landet im Papierkorb und lässt sich zurückholen (M01d).
            ...(q.status === 'Entwurf'
              ? [{ label: 'Verwerfen', onSelect: () => setVerwerfenFragen(q) }]
              : []),
          ]}
        />
      )}
    </ListRow>
    );
  };

  // In „Offen“ heißt eine leere Liste nicht „noch keines“ — das sagt die Zahl aller (A6).
  const erstesAngebot = !loading && angebote.length === 0 && (!zahlen || zahlen.alle === 0) && !begriff && !error && !formOffen;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Angebote"
        // Die Zahl der offenen steht am Filter: als Zeile hier schob sie Reiter und Liste tiefer als auf den Nachbarseiten.
        subtitle="Kalkulieren, versenden, in einen Auftrag überführen"
        // Eine Hilfe je Seite (Testbericht Runde 5, G8) — der Wortlaut aus dem Handbuch.
        hilfe={
          <>
            „Offen“ zeigt die laufenden Angebote nach dem, was zu tun ist: Entwürfe in Arbeit, versendete,
            die auf Antwort warten, und abgelaufene zum Nachfassen — mit der Bruttosumme je Gruppe in ganzen Euro, sobald
            alle geladen sind. „Erledigt“ die angenommenen, abgelehnten und
            ersetzten — ersetzt ist eine Fassung, wenn eine andere desselben Angebots angenommen wurde.
            Eine Zeile öffnet die Angebotsseite mit PDF, Verlauf und den nächsten Schritten.
            Bearbeiten lässt sich ein Angebot, solange es Entwurf ist; danach eine neue Fassung.
            Wird es angenommen, entsteht die Baustelle samt Stundenbudget. Ein Entwurf, den es nicht
            mehr braucht, wird verworfen: er liegt dann unter Einstellungen · Papierkorb, bis er
            wiederhergestellt oder dort endgültig gelöscht wird.
          </>
        }
        action={
          darfAendern && !formOffen ? (
            <Button onClick={() => neuOeffnen()}>Neues Angebot</Button>
          ) : undefined
        }
      />

      {/*
        DIE MELDUNG STAND NUR IM AUFGEKLAPPTEN FORMULAR. Annehmen passiert aber
        in der Liste, bei zugeklapptem Formular — scheiterte es, geschah für
        den Betrachter schlicht nichts. Gefunden beim Probelauf; ein Ladefehler
        der Liste blieb auf dieselbe Weise unsichtbar.
      */}
      {error && !formOffen && <ErrorState message={error} />}

      {/*
        DAS FORMULAR BLEIBT AUF DER SEITE, nicht im Seitenfenster: es ist das
        längste der App, die Positionen brauchen Breite, und es klappt über
        der Liste auf, nicht zwischen ihren Zeilen. Kopf, Positionen und Fuss
        in 560 px (Regel 9) — seit E72 auch die Positionen, damit das Formular
        eine rechte Kante hat.
      */}
      {darfAendern && formOffen && (
        <Card
          title={
            bearbeitet
              ? `Angebot ${bearbeitet.quoteNumber} bearbeiten`
              : fassungVon
                ? `Neue Fassung von ${fassungVon.quoteNumber}`
                : 'Neues Angebot'
          }
        >
          <div
            key={oeffnung}
            ref={formularRef}
            className="angebot-formular"
            role="group"
            aria-label="Angebot kalkulieren"
            tabIndex={-1}
            onKeyDown={hauptaktionPerTaste}
          >
          <div className="formular space-y-4">
            {vonVorhin && (
              <Hinweiszeile>
                Entwurf von vorhin —{' '}
                <button
                  type="button"
                  className="link -my-3.5 inline-block py-3.5 text-meta"
                  aria-label="Entwurf verwerfen"
                  onClick={() => {
                    entwurfVerwerfen(offenAls.current);
                    if (anfang) standSetzen(anfang);
                    setOeffnung((n) => n + 1);
                    setVonVorhin(false);
                    // Der Knopf verschwindet mit dem Entwurf: der Fokus bleibt im Formular.
                    formularRef.current?.focus({ preventScroll: true });
                  }}
                >
                  verwerfen
                </button>
              </Hinweiszeile>
            )}
            {fassungVon && (
              <Hinweiszeile>
                <p>
                  {fassungVon.quoteNumber} bleibt, wie es beim Kunden liegt. Diese Fassung bekommt eine eigene
                  Nummer und verweist darauf. Ein offener Annahme-Link von {fassungVon.quoteNumber} gilt danach nicht
                  mehr — der Kunde liest dort „Es gibt eine neuere Fassung“.
                </p>
              </Hinweiszeile>
            )}
            <KundenAuswahl
              companyId={user?.companyId ?? ''}
              id="anqk"
              value={customerId}
              kunde={kunde}
              onChange={kundeWaehlen}
              pflicht
              required
            />
            {/* „Nicht prüfbar“ gilt nur, solange dieser Nachtrag besteht und sein Kunde unbekannt ist — auch wenn die Antwort spät kommt. */}
            {nachtragHinweis?.wo === 'kunde'
              && (!nachtragHinweis.ungeprueft || (nachtragZu?.id === nachtragHinweis.ungeprueft && nachtragZu.kundeId === undefined))
              && <Hinweiszeile role="status"><p>{nachtragHinweis.text}</p></Hinweiszeile>}
            {liegenschaftenAn && user && (
              <>
                <LiegenschaftAuswahl
                  companyId={user.companyId}
                  idPrefix="anqliegenschaft"
                  liegenschaftId={ort.liegenschaftId}
                  topId={ort.topId}
                  onChange={(w) => {
                    setLiegenschaft(w.liegenschaft);
                    setOrt({ liegenschaftId: w.liegenschaftId, topId: w.topId });
                    // Die Anschrift der Liegenschaft als Vorschlag — nur in einen leeren Ort der Leistung.
                    if (w.liegenschaft?.anschrift && !address.trim()) setAddress(w.liegenschaft.anschrift);
                  }}
                />
                <LiegenschaftVorschlaege
                  companyId={user.companyId}
                  liegenschaft={ort.liegenschaftId ? liegenschaft : null}
                  topId={ort.topId}
                  heute={todayStr()}
                  kundeGewaehlt={customerId}
                  adresse={address}
                  adresseName="Ort der Leistung"
                  ansprechpartner={{ name: vorOrt.name, telefon: vorOrt.telefon }}
                  onKunde={(k) => kundeWaehlen(k.id, k)}
                  onAdresse={setAddress}
                  onAnsprechpartner={(a) => {
                    setVorOrt((v) => ({ ...v, name: a.name, telefon: a.telefon }));
                    setVorOrtUebernommen(true);
                  }}
                />
              </>
            )}
            <AdresseFeld
              id="anqadr"
              label="Ort der Leistung"
              value={address}
              onChange={setAddress}
              vorschlag={kunde?.address}
            />
            {/*
              DIE BINDEFRIST IST SELTEN ZU ÄNDERN — dreissig Tage passen fast
              immer. Zugeklappt nennt die Zeile trotzdem das Datum, damit
              niemand aufklappen muss, um es zu lesen. Offen steht sie bei
              einem Entwurf, dessen Frist schon von der Vorgabe abweicht.
            */}
            <WeitereAngaben
              zusatz={
                <Angaben
                  teile={[
                    quoteDate !== todayStr() ? <>vom <Nummer>{datumAT(quoteDate)}</Nummer></> : null,
                    <>gültig bis <Nummer>{datumAT(validUntil)}</Nummer></>,
                    nachtragZu ? <>Nachtrag zu <span className="nr">{nachtragZu.nummer}</span></> : null,
                  ]}
                />
              }
              offen={(!!bearbeitet && bearbeitet.validUntil !== standardGueltigkeit()) || !!nachtragZu || vorOrtUebernommen}
            >
              {/* A12: das Datum auf dem Angebot — beim Versand bietet die Rückfrage an, es auf heute zu setzen. */}
              <InputField
                id="anqdatum"
                label="Angebotsdatum"
                type="date"
                value={quoteDate}
                onChange={(e) => setQuoteDate(e.target.value || todayStr())}
              />
              <InputField
                id="anqgueltig"
                label="Gültig bis"
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
              />
              {/* A8: Arbeitsangaben — die Annahme gibt sie an die Baustelle weiter. */}
              <div className="grid grid-cols-1 gap-x-3 gap-y-4 md:grid-cols-2">
                <InputField id="anqvorort" label="Ansprechpartner vor Ort" tastatur="person" value={vorOrt.name}
                  onChange={(e) => setVorOrt((v) => ({ ...v, name: e.target.value }))} />
                <InputField id="anqvorortfon" label="Telefon vor Ort" type="tel" value={vorOrt.telefon}
                  onChange={(e) => setVorOrt((v) => ({ ...v, telefon: e.target.value }))} />
                <SelectField id="anqdringlich" label="Dringlichkeit" value={vorOrt.dringlichkeit}
                  onChange={(e) => setVorOrt((v) => ({ ...v, dringlichkeit: e.target.value as VorOrt['dringlichkeit'] }))}>
                  <option value="">nicht angegeben</option>
                  {EINGANG_DRINGLICHKEITEN.map((d) => <option key={d} value={d}>{DRINGLICHKEIT_TEXT[d]}</option>)}
                </SelectField>
                <InputField id="anqwunsch" label="Wunschtermin" type="date" value={vorOrt.wunschtermin}
                  onChange={(e) => setVorOrt((v) => ({ ...v, wunschtermin: e.target.value }))} />
              </div>
              {/* A3: freiwillig — beim Annehmen lässt sich das Ziel noch ändern. */}
              <BaustellenSuche
                companyId={user.companyId}
                id="anqnachtrag"
                label="Nachtrag zu Baustelle (freiwillig)"
                value={nachtragZu?.id ?? ''}
                kundeId={customerId || undefined}
                hinweisAbgeschlossen="abgeschlossen — wird mit dem Nachtrag wieder aktiv"
                onChange={(id, p) => {
                  /*
                    DIE SUCHE GEHT ÜBER DEN GANZEN BETRIEB (A-3): eine
                    Baustelle eines anderen Kunden lässt sich finden, aber
                    nicht als Nachtrag wählen — angenommen landete das
                    Angebot sonst in Budget und Rechnung des fremden Kunden.
                  */
                  if (id && p && customerId && p.customerId && p.customerId !== customerId) {
                    setNachtragHinweis({
                      text: `${p.projectNumber} gehört zu ${p.customerName} — ein Nachtrag geht nur an eine Baustelle desselben Kunden.`,
                      wo: 'baustelle',
                    });
                    return;
                  }
                  setNachtragHinweis(null);
                  setNachtragZu(id && p ? { id, nummer: p.projectNumber, kundeId: p.customerId ?? null, kunde: p.customerName } : null);
                }}
              />
              {nachtragHinweis?.wo === 'baustelle' && <Hinweiszeile stufe="warn" role="status"><p>{nachtragHinweis.text}</p></Hinweiszeile>}
              {nachtragZu && (
                <Button type="button" variant="ghost" groesse="klein" onClick={() => setNachtragZu(null)}>
                  Kein Nachtrag — beim Annehmen eine neue Baustelle
                </Button>
              )}
            </WeitereAngaben>
          </div>

          {/*
            EINE RECHTE KANTE (E72, R5): die Positionen standen 48 rem breit,
            der Rest des Formulars 35 rem — der Block endete 208 px weiter
            rechts als Kunde, Anmerkungen und Knöpfe.
          */}
          <div className="formular mt-6">
            <PositionenEingabe zeilen={zeilen} setZeilen={setZeilen} onKatalog={() => setKatalogOffen(true)} />
            <Gesamtnachlass
              wert={nachlass}
              onWert={setNachlass}
              vorgabe={nachlassVorgabe}
              abzug={summen.discountAmount ?? 0}
            />
          </div>

          <div className="formular mt-4 space-y-4">
            {/*
              MEHRZEILIG: die Anmerkungen werden beim Annehmen zum Auftragsumfang
              der Baustelle — und der ist oft eine Liste. Dasselbe Feld wie dort.
            */}
            <TextareaField
              id="anqnotes"
              label="Anmerkungen"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />

            <WeitereAngaben
              titel="Bedingungen"
              zusatz={!bedingungen.trim() ? 'keine' : bedingungen.trim() === vorgabeBedingungen ? 'laut Einstellungen' : 'eigene für dieses Angebot'}
            >
              {/* A-8: stehen auf dem Angebot, beim Kunden am Bildschirm und in der Bestätigung. */}
              <TextareaField
                id="anqbedingungen"
                label="Bedingungen"
                rows={5}
                maxLength={BEDINGUNGEN_MAX}
                value={bedingungen}
                onChange={(e) => setBedingungen(e.target.value)}
              />
              {vorgabeBedingungen && bedingungen.trim() !== vorgabeBedingungen && (
                <Button type="button" variant="ghost" groesse="klein" onClick={() => setBedingungen(vorgabeBedingungen)}>
                  Aus den Einstellungen übernehmen
                </Button>
              )}
            </WeitereAngaben>

            {/*
              Die Zahl bleibt sichtbar, die Erklärung dazu nicht: sie steht
              beim ersten Angebot im Weg und beim fünfzigsten erst recht.
            */}
            <p className="flex flex-wrap items-center text-meta text-ink-muted">
              Kalkulierte Arbeitszeit: <strong className="ml-1 font-semibold">{fmtStunden(kalkulierteStunden)} h</strong>
              <InfoHint about="kalkulierte Arbeitszeit">
                Diese Stundenzahl wird beim Annehmen des Angebots zum <strong>Stundenbudget</strong>{' '}
                der neuen Baustelle. Daran misst die Auswertung später, ob die Baustelle im Rahmen
                geblieben ist — und die Nachkalkulation, was sie verdient hat. Gemessen wird die
                Zeit der Facharbeiter; Helferstunden zählen deshalb nicht von selbst mit. Als
                Arbeitszeit zählen nur Positionen in Stunden (h, Std.) — eine Pauschale bringt kein
                Budget; die Stunden dazu als eigene Position in h führen oder das Budget an der
                Baustelle eintragen.
              </InfoHint>
            </p>

            {stundenVorher !== null && (
              <Hinweiszeile stufe="warn" role="status" einzelheiten={<p>
                Bei diesem Angebot war nicht gespeichert, welche Positionen als Arbeitszeit zählen; die
                Haken sind aus der Einheit abgeleitet. Bisher kalkuliert:{' '}
                <strong className="font-semibold">{fmtStunden(stundenVorher)} h</strong>.
              </p>}>
                <p>Welche Positionen als Arbeitszeit zählen, bitte prüfen.</p>
              </Hinweiszeile>
            )}

            {!schreibtisch && <AngebotSummen q={{ ...summen, discount: rabatt, vatRate }} />}
          </div>
          {!schreibtisch && <AngebotBrutto betrag={summen.totalBrutto} />}
          <div className="formular mt-4 space-y-4">
            {error && <ErrorState message={error} />}

            {fremdGeaendert && (
              <Hinweiszeile stufe="warn" role="alert">
                <p>
                  Dieses Angebot wurde anderswo geändert, während es hier offen war. Es ist noch nicht gespeichert.
                  Wer die eigene Eingabe behält, überschreibt die Änderung beim Speichern.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" loading={busy} onClick={() => void fremdenStandKlaeren(true)}>Übernehmen</Button>
                  <Button variant="ghost" disabled={busy} onClick={() => void fremdenStandKlaeren(false)}>Meine Eingabe behalten</Button>
                </div>
              </Hinweiszeile>
            )}

            {/* Am Handy untereinander, die Hauptaktion oben und beide gleich breit (E72, R7). */}
            <div className="fuss-aktionen">
              {/* Der Weg zurück: in die Liste, oder in die Akte, aus der man kam. */}
              <Button type="button" variant="secondary" disabled={busy} onClick={abbrechen}>Abbrechen</Button>
              <Button
                data-hauptaktion=""
                onClick={bearbeitet ? aenderungenSpeichern : anlegen}
                loading={busy}
                disabled={!customerId || !preiszeilen || fremdGeaendert}
              >
                {bearbeitet ? 'Speichern' : 'Angebot anlegen'}
              </Button>
            </div>
          </div>
          {schreibtisch && <AngebotVorschau q={{ positions: positionen, discount: rabatt, ...summen, vatRate }} />}
          </div>
        </Card>
      )}

      {/*
        DIE KATALOGSUCHE IM SEITENFENSTER (Regel 8). Vorher klappte sie
        zwischen den Positionen und den Knöpfen auf und schob das Formular
        auseinander; jetzt bleibt das Formular stehen, und es lassen sich
        mehrere Artikel nacheinander übernehmen.
      */}
      <BottomSheet open={katalogOffen} onClose={() => setKatalogOffen(false)} label="Katalog" auchBreit titel="Aus dem Katalog">
        <KatalogSuche
          companyId={user.companyId}
          onSchliessen={() => setKatalogOffen(false)}
          onWahl={(m) =>
            setZeilen((v) => [
              // Eine leere erste Zeile weicht dem Artikel, statt stehen zu bleiben.
              ...v.filter((x) => !istLeereZeile(x)),
              {
                ...LEERE_ZEILE,
                label: m.name,
                qty: '1',
                unit: m.unit ?? '',
                unitPrice: m.verkaufspreis != null ? preisAlsText(m.verkaufspreis) : '',
                materialId: m.id,
                istArbeitszeit: zaehltAlsArbeitszeit(m.unit ?? '', m.name),
              },
            ])
          }
        />
      </BottomSheet>

      {/* Bündig: Angebote als Zeilen von Kante zu Kante. */}
      <Card buendig>
        {/* Erster Besuch: noch nichts zu filtern oder zu suchen — die Leiste kommt mit dem ersten Eintrag. */}
        {!erstesAngebot && (
          <Listenleiste
            reiter={
              <Segmente
                name="Angebote zeigen"
                // A6: aus derselben Abfrage wie die Liste „Offen“.
                werte={ANSICHTEN.map((a) => (a.wert === 'offen' && zahlen ? { ...a, anzahl: zahlen.offen } : a))}
                wert={ansicht}
                onChange={(neu) => {
                  vorDerSuche.current = null;
                  ansichtWaehlen(neu);
                }}
              />
            }
            suche={{ id: 'anq-suche', wert: suche, onChange: sucheAendern, platzhalter: 'Nummer, Kunde, Ort oder Baustelle' }}
          />
        )}
        {suchbegriff && suchFehler && (
          <p className="px-4 pb-3 text-meta text-warning">
            Die Suche über alle Angebote ist gerade nicht erreichbar — gezeigt werden Treffer unter den geladenen.
          </p>
        )}
        {serverTreffer && serverTreffer.length >= ANGEBOT_TREFFER && (
          <p className="px-4 pb-3 text-meta text-ink-muted">
            Die {ANGEBOT_TREFFER} jüngsten Treffer — für ältere genauer suchen.
          </p>
        )}
        {loading ? (
          <div className="p-4">
            <SkeletonList rows={3} />
          </div>
        ) : sichtbar.length === 0 && error && angebote.length === 0 && !begriff ? (
          /* Nicht geladen ist nicht „noch keines“: der Fehler oben sagt, was los ist. */
          null
        ) : sichtbar.length === 0 ? (
          <div className={erstesAngebot ? undefined : 'border-t border-line'}>
            <EmptyState
              zeichnung={erstesAngebot ? 'beleg' : begriff ? 'suche' : undefined}
              aktionImDaumen={erstesAngebot}
              action={
                erstesAngebot && darfAendern
                  ? <Button onClick={() => neuOeffnen()}>Neues Angebot</Button>
                  : begriff
                    ? <Button variant="secondary" onClick={() => setSuche('')}>Suche zurücksetzen</Button>
                    : undefined
              }
              titel={erstesAngebot ? (darfAendern ? 'Dein erstes Angebot.' : 'Noch kein Angebot erstellt.') : begriff ? 'Keine passenden Angebote.' : undefined}
            >{erstesAngebot ? 'Entwürfe, versandte und angenommene Angebote stehen hier — jedes mit seinem Kunden.' : leer}</EmptyState>
          </div>
        ) : (
          tafel
            ? <div className="angebote-tafel angebote-schmal">{[...gruppen].reverse().map((g) => <div key={g.id} id={`gruppe-${g.id}`} className="angebote-spalte sprung-ziel">{gruppe(g)}</div>)}</div>
            : <div className={gestapelt ? 'angebote-schmal' : undefined}>{sichtbar.map((g) => <div key={g.id} id={`gruppe-${g.id}`} className="sprung-ziel">{gruppe(g)}</div>)}</div>
        )}
        {/* D2-C14: wer hier einen verworfenen Entwurf sucht, findet den Weg. */}
        {ansicht !== 'offen' && !loading && !erstesAngebot && darfAendern && (
          <p className="angebote-leer border-t border-line">
            Verworfene Entwürfe liegen im <Link to="/settings/papierkorb" className="link -my-3 inline-block py-3 text-meta">Papierkorb</Link>.
          </p>
        )}
        {/* Während gesucht wird, geht die Suche über alle — Nachladen betrifft dann nichts. */}
        {!loading && !suchbegriff && (
          <Nachladen
            geladen={angebote.length}
            grenze={grenze}
            einheit="Angebote"
            onMehr={() => setGrenze((n) => n + ANGEBOTE_JE_SEITE)}
            sucheImBrowser={false}
            gesamt={ansicht === 'offen' && zahlen ? zahlen.offen : undefined}
          />
        )}
      </Card>

      {/*
        ERST FRAGEN, DANN ANLEGEN (Launch-Check, M8). Annehmen legt eine
        Baustelle an und verbraucht eine Nummer — ein verrutschter Finger in
        der Liste darf das nicht auslösen.
      */}
      <ConfirmDialog
        open={!!annehmenFragen}
        title="Angebot annehmen?"
        message={
          annehmenFragen
            ? leerNichtAnnehmen(annehmenFragen) ?? (ziel.art === 'nachtrag'
              ? `${annehmenFragen.quoteNumber} wird angenommen und kommt als Nachtrag an die gewählte Baustelle.`
              : `${annehmenFragen.quoteNumber} wird angenommen, und für ${annehmenFragen.customerName} entsteht eine Baustelle mit der nächsten Baustellennummer.`)
            : ''
        }
        confirmLabel="Annehmen"
        confirmTone="primary"
        gesperrt={(annehmenFragen ? !hatPosition(annehmenFragen) : false) || !zielBereit(ziel)}
        onCancel={() => setAnnehmenFragen(null)}
        onConfirm={async () => {
          const q = annehmenFragen;
          setAnnehmenFragen(null);
          if (q) await annehmen(q);
        }}
      >
        {annehmenFragen && fassungsHinweis(annehmenFragen, [...angebote, ...nachbarn]).ersetzt.length > 0 && (
          <p className="text-fliess text-ink">
            Damit gilt {fassungsHinweis(annehmenFragen, [...angebote, ...nachbarn]).ersetzt.map((x) => x.quoteNumber).join(', ')} als
            ersetzt und lässt sich nicht mehr annehmen.
          </p>
        )}
        {annehmenFragen && hatPosition(annehmenFragen) && (
          <AnnahmeZiel companyId={user.companyId} angebot={annehmenFragen} ziel={ziel} onZiel={setZiel} abrechnung={abrechnung} onAbrechnung={setAbrechnung} />
        )}
      </ConfirmDialog>

      {/* A5: kein Standwechsel mit einem Tipp — erst fragen, und sagen, wie es zurückgeht. */}
      <ConfirmDialog
        open={!!wechselFrage}
        title={wechselFrage?.frage.titel ?? ''}
        message={wechselFrage?.frage.text}
        confirmLabel={wechselFrage?.frage.label}
        confirmTone="primary"
        gesperrt={!!wechselFrage?.frage.gesperrt}
        onCancel={() => setWechselFrage(null)}
        onConfirm={async () => {
          const w = wechselFrage;
          if (!w) return;
          await statusNachFrage(w.q, w.frage.neu, w.frage.meldung);
          setWechselFrage(null);
        }}
      >
        {wechselFrage && !wechselFrage.frage.gesperrt && wechselFrage.frage.neu === 'Versendet' && wechselFrage.q.status === 'Entwurf'
          && datumAufHeute(wechselFrage.q, todayStr()) && (
          <Schalter
            id="angebot-datum-heute"
            label={<>Angebotsdatum auf heute setzen (statt {datumAT(wechselFrage.q.quoteDate)}) — die Bindefrist rückt mit</>}
            an={datumHeute}
            onChange={setDatumHeute}
          />
        )}
      </ConfirmDialog>

      {/*
        VERWERFEN STATT LÖSCHEN (M01d). Bis hierher löschte der Knopf den
        Entwurf hart; jetzt landet er im Papierkorb. Nicht rot: das ist
        umkehrbar, und wer sich an Rot für Umkehrbares gewöhnt, übersieht es
        beim endgültigen Löschen.
      */}
      {warnung}
      <ConfirmDialog
        open={abbrechenFragen}
        title="Ungespeicherte Änderungen verwerfen?"
        message="Die Änderungen sind noch nicht gespeichert. Beim Verwerfen wird der gespeicherte Stand wiederhergestellt."
        confirmLabel="Verwerfen"
        onCancel={() => setAbbrechenFragen(false)}
        onConfirm={() => { setAbbrechenFragen(false); (nachRueckfrage.current ?? schliessen)(); }}
      />
      <ConfirmDialog
        open={!!verwerfenFragen}
        title="Entwurf verwerfen?"
        message={verwerfenFragen ? verwerfenFrage(verwerfenFragen, verwerfenEingang) : ''}
        confirmLabel="Verwerfen"
        confirmTone="primary"
        onCancel={() => setVerwerfenFragen(null)}
        onConfirm={async () => {
          const q = verwerfenFragen;
          setVerwerfenFragen(null);
          /*
            RÜCKGÄNGIG IN DER MELDUNG (F15): derselbe Weg wie „Wiederherstellen“
            im Papierkorb — der Entwurf ist wieder ein Entwurf, nichts ging verloren.
          */
          if (q) await status(q, 'Verworfen', VERWORFEN_MELDUNG, {
            label: 'Rückgängig',
            onClick: () => void status(q, 'Entwurf', WIEDERHERGESTELLT_MELDUNG),
          });
        }}
      />
    </div>
  );
}
