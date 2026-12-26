import { useEffect, useMemo, useState } from 'react';
import Fensteraktionen from '@/components/Fensteraktionen';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { postenNeuLaden } from '@/app/offenePosten';
import {
  subscribeAllOrders,
  subscribeOffeneAnforderungen,
  anforderungenLaufend,
  anforderungenBeobachten,
  type AnforderungenLaufend,
  subscribeWartendeRetouren,
  retoureAnnehmen,
  sucheAnforderungen,
  ANFORDERUNG_TREFFER,
  updateOrderStatus,
  abholenFragen,
  type AbholFrage,
  anforderungLoeschenPruefen,
  anforderungLoeschen,
  ORDER_STATUS_FLOW,
  anforderungEiligSetzen,
  type Gegenbuchung,
  type LoeschStand,
  type Regalstand,
} from '@/lib/db/materialOrders';
import { eiligMoeglich } from './eilig';
import type { WithId } from '@/lib/db/core';
import {
  listGrosshaendler,
  ausLager,
  ausLagerTeil,
  aufEinkaufsliste,
  listLagerPosten,
  lieferantVorschlag,
  type Grosshaendler,
} from '@/lib/db/einkauf';
import Einkaufsliste from './Einkaufsliste';
import Bestellvorschlaege from './Bestellvorschlaege';
import VorschlagGrund from './VorschlagGrund';
import { TeilmengeFeld } from './Teilmenge';
import AbholFrageFeld from './AbholFrageFeld';
import { kannAndereEinheitHaben, useAbholFrage } from './useAbholFrage';
import { abholTeil, teilwahl } from './teilmengeWahl';
import { zahlAlsText } from '@/lib/zahl';
import { darfEinkaufSehen } from '@/lib/permissions';
import { istAn } from '@/lib/module';
import type { EinkaufPosten, MaterialOrder } from '@/types';
import Card from '@/components/Card';
import Angaben from '@/components/Angaben';
import Nachladen from '@/components/Nachladen';
import { Marke, Warnung } from '@/components/Badge';
import StatusBadge from '@/components/StatusBadge';
import PageHeader from '@/components/PageHeader';
import ConfirmDialog from '@/components/ConfirmDialog';
import BottomSheet from '@/components/BottomSheet';
import { List, ListRow } from '@/components/ListRow';
import { SelectField } from '@/components/Field';
import Abschnitt from '@/components/Abschnitt';
import Button from '@/components/Button';
import {
  Arbeitszeile,
  Listenleiste,
  LotVerlauf,
  MehrAnzeigen,
  Sammelleiste,
  Segmente,
  type LotPunkt,
} from '@/components/LotBausteine';
import { byNewest, dayKey, dayHeading, toMillis } from '@/lib/timestamps';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { abschlussText, herkunftFragen, mengeText } from './abschlussText';
import { menge as fmtMenge } from '@/lib/menge';
import { todayStr } from '@/lib/time';
import Adressfilter from '@/components/Adressfilter';
import { ANFORDERUNGS_FILTER, bekannt, type AnforderungsFilter } from '@/features/dashboard/start/ziele';
import { istAbholbereitAlt, istLieferungHeute, istLieferungUeberfaellig, wienerTag } from './anforderungStand';
import { tagKurz } from '@/lib/datum';
import RetoureFenster, { type RetoureVorbelegt } from './RetoureFenster';
import { useLagerorte } from './useLagerorte';
import { HAUPTLAGER, ortNameVon, weitereOrte } from './lagerorte';
import { OrtWahl } from './LagerDialoge';
import { listUsers } from '@/lib/db/users';
import { NeuKnopf } from '@/components/Symbolknoepfe';
import KnopfLink from '@/components/KnopfLink';
import { canAccess } from '@/app/navigation';
import { lagerFrei, type LagerStand } from '@/lib/db/materials';
import '@/styles/ansicht-anforderungen.css';

/** Was ein Filter aus der Adresse zeigt (Startseite, Nachtest 01.10.2026). */
const FILTER_TEXT: Record<AnforderungsFilter, string> = {
  offen: 'nur offene Anforderungen, Eil zuerst',
  eil: 'nur Eilanforderungen',
  'abholbereit-alt': 'seit über 3 Tagen abholbereit',
  'bestellt-ueberfaellig': 'bestellt, Liefertermin überschritten',
  'lieferung-heute': 'Lieferung heute erwartet',
};

function passtZuFilter(o: MaterialOrder, f: AnforderungsFilter, heute: string, jetzt: number): boolean {
  switch (f) {
    case 'offen':
      return o.status === 'Offen';
    case 'eil':
      return !!o.isUrgent && (o.status === 'Offen' || o.status === 'In Bearbeitung');
    case 'abholbereit-alt':
      return istAbholbereitAlt(o, jetzt);
    case 'bestellt-ueberfaellig':
      return istLieferungUeberfaellig(o, heute);
    case 'lieferung-heute':
      return istLieferungHeute(o, heute);
  }
}

type Tab = 'aktiv' | 'einkauf' | 'retouren' | 'archiv';

/*
  DER REITER STEHT IN DER ADRESSE (Regel 7.5 der Linie): „Zurück“, Neuladen
  und ein Lesezeichen landen auf demselben Reiter. „Laufend“ ist der
  Arbeitsstand und braucht keinen Parameter; so bleiben die Verweise der
  Startseite (`/anforderungen?filter=…`) gültig.
*/
const REITER_IN_ADRESSE: Record<Exclude<Tab, 'aktiv'>, string> = {
  einkauf: 'einkauf',
  retouren: 'retouren',
  archiv: 'erledigt',
};

function reiterAusAdresse(wert: string | null): Tab {
  const gefunden = (Object.entries(REITER_IN_ADRESSE) as [Exclude<Tab, 'aktiv'>, string][])
    .find(([, w]) => w === wert);
  return gefunden ? gefunden[0] : 'aktiv';
}

const CONDITION_LABEL: Record<string, string> = {
  neu: 'Neu / OVP',
  gebraucht: 'Gebraucht',
  defekt: 'Defekt',
};

/**
 * Wie viele Anforderungen geladen werden.
 *
 * Ohne Grenze wurde jede Anforderung des Betriebs seit jeher abonniert, nur
 * um die aktuellen zu zeigen. Bei zwanzig Monteuren kommen im Jahr mehrere
 * tausend zusammen.
 */
const ANFORDERUNGEN_JE_SEITE = 200;

/** Gruppen höchstens 20 Zeilen (Regel 4), dann „und N weitere anzeigen“. */
const JE_GRUPPE = 20;

/**
 * DER EINE NÄCHSTE SCHRITT einer Anforderung — der Knopf in der Zeile und
 * die Sammelaktion rufen dafür DIESELBE Funktion der Datenschicht.
 *
 *   Noch niemand hat nachgesehen   „Aus Lager“  → `ausLager` (abholbereit,
 *                                                  der Monteur bekommt die Meldung)
 *   Abholbereit                    „Abgeholt“   → `updateOrderStatus(…, 'Erledigt')`
 *                                                  nach der Rückfrage, denn dabei
 *                                                  wird der Bestand abgezogen
 *
 * Was über die Einkaufsliste läuft, hat hier keinen Schritt: bestellt und
 * geliefert wird im Reiter „Einkauf“. Retouren sind bei der Erfassung schon
 * gebucht.
 */
type Schritt = { art: 'auslager' | 'abholung'; text: string };

function schrittFuer(o: MaterialOrder): Schritt | null {
  if (o.transactionType === 'return') return null;
  if (!o.beschaffung && (o.status === 'Offen' || o.status === 'In Bearbeitung')) {
    return { art: 'auslager', text: 'Aus Lager' };
  }
  if (o.status === 'Abholbereit') return { art: 'abholung', text: 'Abgeholt' };
  return null;
}

/** Eine Gegenbuchung, lesbar: „+2 m Kupferrohr 15mm (Hauptlager)“. */
function gegenbuchungText(g: Gegenbuchung): string {
  return `${g.menge > 0 ? '+' : '−'}${fmtMenge(Math.abs(g.menge))} ${g.einheit} ${g.name} (${g.ort})`;
}

/** Material und Menge in einem Zug — der Name einer Zeile für Knopf und Vorleser. */
const mitMenge = (o: MaterialOrder) => `${o.materialName}, ${mengeText(o)}`;

/**
 * DIE RÜCKFRAGE BEIM LÖSCHEN nennt die Folge im Bestand. Ohne Gegenbuchung
 * (nichts verbucht) bleibt sie Wort für Wort wie bisher.
 */
function loeschText(o: MaterialOrder, stand: LoeschStand | { art: 'fehler'; text: string } | null): string {
  const was = `„${o.materialName}“ (${mengeText(o)}) wird entfernt.`;
  if (!stand) return `${was} Was das im Bestand bewirkt, wird geprüft …`;
  if (stand.art === 'fehler') return stand.text;
  if (stand.art === 'abgewiesen') return `Löschen geht hier nicht: ${stand.grund}`;
  if (stand.art !== 'moeglich') return 'Diesen Eintrag gibt es so nicht mehr — bitte die Liste neu laden.';
  if (stand.gegenbuchung.length === 0) return was;
  return `${was} Der Bestand wird um ${stand.gegenbuchung.map(gegenbuchungText).join(', ')} korrigiert — die Gegenbuchung steht im Bewegungsprotokoll.`;
}

/** Eine Retoure, die auf die Annahme im Lager wartet (M7) — noch nicht gutgeschrieben. */
function wartetAufAnnahme(o: Pick<MaterialOrder, 'transactionType' | 'processed'>): boolean {
  return o.transactionType === 'return' && o.processed === false;
}

/** Datum und Uhrzeit eines Zeitstempels — für den Verlauf. */
function zeitpunkt(v: unknown): string {
  const ms = toMillis(v);
  if (!ms) return '';
  return new Date(ms).toLocaleString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * DER VERLAUF EINER ANFORDERUNG, aus den Zeitstempeln, die sie trägt.
 *
 * Ein Protokoll jedes Statuswechsels führt die Datenbank nicht; gezeigt wird
 * deshalb nur, was sich belegen lässt — Anlage, Einkauf, Lieferung, „seit
 * wann abholbereit“. Ein Schritt ohne Zeitstempel steht ohne Zeit da, statt
 * eine Uhrzeit zu erfinden.
 */
function verlaufVon(o: MaterialOrder, haendler: string | undefined): LotPunkt[] {
  const punkte: LotPunkt[] = [
    {
      titel: o.transactionType === 'return' ? 'Retoure erfasst' : 'Angefordert',
      // Wer angefordert und wer erfasst hat, steht oben im Fenster — hier nur, wann (D3-T17).
      zeit: zeitpunkt(o.createdAt),
    },
  ];
  if (o.transactionType === 'return') {
    // M7: die Annahme im Lager — mit der gemeldeten Menge, wenn weniger ankam.
    if (o.angenommenAm) {
      punkte.push({
        titel: 'Im Lager angenommen',
        zeit: zeitpunkt(o.angenommenAm),
        text: o.gemeldeteMenge != null ? `gemeldet ${fmtMenge(o.gemeldeteMenge)}, angenommen ${fmtMenge(o.quantity)}` : undefined,
      });
    } else if (o.processed === false) {
      punkte.push({ titel: 'Wartet auf die Annahme im Lager' });
    }
    return punkte;
  }
  if (o.beschaffung === 'lager') punkte.push({ titel: 'Aus dem Lager zugesagt' });
  if (o.beschaffung === 'einkauf') {
    punkte.push({ titel: 'Auf der Einkaufsliste', text: haendler ?? 'Großhändler noch offen' });
  }
  if (o.bestelltAm) {
    // Der Liefertermin steht oben im Fenster, mit Zeichen, wenn er vorbei ist.
    punkte.push({ titel: 'Beim Großhändler bestellt', zeit: zeitpunkt(o.bestelltAm) });
  }
  // M4: eine stornierte Bestellung mit Grund — auch wenn danach neu bestellt wurde.
  if (o.bestellungStorniertAm) {
    punkte.push({ titel: 'Bestellung storniert', zeit: zeitpunkt(o.bestellungStorniertAm), text: o.bestellungStornoGrund ?? undefined });
  }
  if (o.geliefertAm) {
    punkte.push({
      titel: o.kommission ? 'Geliefert — Kommission, nicht im Bestand' : 'Geliefert',
      zeit: zeitpunkt(o.geliefertAm),
      text: o.lieferschein ? `Lieferschein ${o.lieferschein}` : undefined,
    });
  }
  if (o.status === 'In Bearbeitung' && !o.beschaffung) punkte.push({ titel: 'In Bearbeitung' });
  /*
    ABHOLBEREIT TROTZ FEHLBESTAND (Runde 7, R7-M2): jede bewusste
    Übersteuerung mit wer, wann und den Zahlen dieses Augenblicks — das
    Protokoll schreibt die Datenbank, hier steht es nur.
  */
  for (const u of o.lagerUebersteuert ?? []) {
    punkte.push({
      titel: 'Abholbereit trotz Fehlbestand',
      zeit: zeitpunkt(Date.parse(u.am)),
      text: `${u.name ?? '—'} · im Regal ${fmtMenge(u.bestand)}, zugesagt ${fmtMenge(u.zugesagt)}, frei ${fmtMenge(Math.max(u.frei, 0))}, angefordert ${fmtMenge(u.angefordert)} ${u.einheit}`,
    });
  }
  /*
    ABHOLBEREIT MIT ZEITPUNKT, AUCH NACH DEM ABHOLEN (Runde 6, Hinweis 7):
    die Datenbank behält „abholbereit seit“ seit dieser Fassung auch bei
    „Erledigt“, und „Erledigt“ hat seinen eigenen Zeitpunkt. Ältere erledigte
    Anforderungen haben den ersten nicht mehr — dann fehlt der Punkt, statt
    eine Zeit zu erfinden.
  */
  if (o.status === 'Abholbereit' || o.status === 'Erledigt') {
    if (o.abholbereitSeit || o.status === 'Abholbereit') {
      punkte.push({ titel: 'Abholbereit', zeit: zeitpunkt(o.abholbereitSeit) });
    }
  }
  if (o.status === 'Erledigt') punkte.push({ titel: 'Erledigt', zeit: zeitpunkt(o.erledigtAm) });
  // Der letzte Punkt ist der jetzige — ausser die Anforderung ist erledigt.
  if (o.status !== 'Erledigt') punkte[punkte.length - 1] = { ...punkte[punkte.length - 1], jetzt: true };
  return punkte;
}

/** Material-Dashboard: Anforderungen abarbeiten, Retouren sichten, Einkauf. */
export default function AdminOrdersView() {
  const { user, company, einblick } = useAuth();
  const toast = useToast();
  /*
    DER GRUND DES GROSSHÄNDLER-VORSCHLAGS (M03a, E03) nennt Einkaufspreise —
    nur für wen sie sehen darf, und nur mit dem Lieferantenvergleich.
  */
  const grundZeigen = !!user && darfEinkaufSehen(user) && istAn(company?.modules, 'material.lieferantenvergleich');
  const [vorschlaegeLeer, setVorschlaegeLeer] = useState(false);
  // Bestellvorschläge (M04b) — mit Modul, nicht im Supportzugang (die Rechnung sieht nur der Betrieb).
  const vorschlaegeAn = istAn(company?.modules, 'material.bestellvorschlaege') && !einblick;
  /** „Retoure erfassen“ im Reiter Retouren — im Seitenfenster wie bei „Material anfordern“. */
  const [retoureOffen, setRetoureOffen] = useState(false);
  /** „Zurückgeben …“ an einer abgeholten Anforderung (V11): vorbelegt, der Besteller vorgewählt. */
  const [retoureVorbelegt, setRetoureVorbelegt] = useState<RetoureVorbelegt | null>(null);
  /*
    WER ZURÜCKGEBRACHT HAT (A4, 24.10.2026): die aktive Belegschaft zur Wahl,
    geholt erst, wenn das Fenster aufgeht. `null` heißt „noch nicht da“.
  */
  const [belegschaft, setBelegschaft] = useState<{ uid: string; name: string }[] | null>(null);
  const [belegschaftFehler, setBelegschaftFehler] = useState<string | null>(null);
  useEffect(() => {
    if (!retoureOffen || !user || belegschaft) return;
    let weg = false;
    listUsers(user.companyId)
      .then((alle) => {
        if (weg) return;
        setBelegschaftFehler(null);
        setBelegschaft(alle.filter((u) => u.active !== false)
          .map((u) => ({ uid: u.uid, name: u.name }))
          .sort((a, b) => a.name.localeCompare(b.name, 'de')));
      })
      .catch(() => { if (!weg) setBelegschaftFehler('Die Belegschaft konnte nicht geladen werden. Bitte das Fenster schließen und erneut öffnen.'); });
    return () => { weg = true; };
  }, [retoureOffen, user, belegschaft]);
  /*
    DIE GROSSHÄNDLER — für „Nicht auf Lager" und die Einkaufsliste. Scheitert
    das Laden, bleibt die Liste leer und die Zeile kommt „ohne Grosshändler"
    auf die Einkaufsliste; zugeordnet wird dann dort.
  */
  const [grosshaendler, setGrosshaendler] = useState<WithId<Grosshaendler>[]>([]);
  const [ghStand, setGhStand] = useState(0);
  /**
   * Die eigenen Posten des Büros auf der Einkaufsliste. Kein Live-Abo: sie
   * ändern sich nur hier, und nach jeder Aktion wird neu geladen. Scheitert
   * das Laden, fehlen sie auf der Liste — das sagt die Liste dann auch.
   */
  const [lagerPosten, setLagerPosten] = useState<WithId<EinkaufPosten>[]>([]);
  const [lagerFehler, setLagerFehler] = useState(false);
  /** Kamen die eigenen Posten schon (oder ihr Fehler)? Bis dahin ist die Einkaufsliste nicht leer, sondern lädt (V10). */
  const [lagerGeladen, setLagerGeladen] = useState(false);
  const [lagerStand, setLagerStand] = useState(0);
  /** „Nicht auf Lager" — bei welchem Grosshändler eingekauft wird. */
  const [einkaufFragen, setEinkaufFragen] = useState<{ o: WithId<MaterialOrder>; bei: string } | null>(null);
  /** Die jüngsten Anforderungen bis zur Abfrage-Grenze — für „Erledigt“, „Retouren“ und die Suche. */
  const [orders, setOrders] = useState<WithId<MaterialOrder>[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /**
   * DER ARBEITSSTAND: jede noch nicht abgeholte Anforderung, ohne
   * Altersgrenze — für „Laufend“, die Einkaufsliste und deren Zahl. Aus dem
   * Abo oben geschnitten, fehlte eine offene Anforderung hinter zweihundert
   * jüngeren, während Startseite und Menü sie zählten.
   */
  const [arbeitsstand, setArbeitsstand] = useState<WithId<MaterialOrder>[]>([]);
  const [arbeitLaedt, setArbeitLaedt] = useState(true);
  const [arbeitFehler, setArbeitFehler] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<WithId<MaterialOrder> | null>(null);
  /**
   * Was das Löschen bewirkt — geprüft, sobald die Rückfrage aufgeht.
   * `null`: die Antwort steht noch aus.
   */
  const [loeschStand, setLoeschStand] = useState<LoeschStand | { art: 'fehler'; text: string } | null>(null);
  const [adresse, setAdresse] = useSearchParams();
  const tab = reiterAusAdresse(adresse.get('reiter'));
  /** „Nachbestellen“ im Lager führt hierher (D3-C13) — nach der Übernahme verschwindet es aus der Adresse, sonst öffnete ein Neuladen das Formular noch einmal. */
  const nachbestellen = adresse.get('nachbestellen');
  const freiImLager = adresse.get('frei') ? Number(adresse.get('frei')) : NaN;
  const ohneNachbestellen = (neu: URLSearchParams) => {
    neu.delete('nachbestellen');
    neu.delete('frei');
    return neu;
  };
  const setTab = (t: Tab) => {
    const neu = ohneNachbestellen(new URLSearchParams(adresse));
    if (t === 'aktiv') neu.delete('reiter');
    else neu.set('reiter', REITER_IN_ADRESSE[t]);
    setAdresse(neu);
    // Eine Auswahl gilt für die Liste, auf der sie getroffen wurde.
    setGewaehlt([]);
  };
  /** Ein Filter aus der Adresse — von der Startseite („und N weitere →“). */
  const adressFilter = bekannt(ANFORDERUNGS_FILTER, adresse.get('filter'));
  const [projectFilter, setProjectFilter] = useState('');
  // Aus der Baustellenakte (E84): `?suche=<Nummer>` — die Suche läuft über alle Anforderungen, auch die erledigten.
  const [suche, setSuche] = useState(() => adresse.get('suche') ?? '');
  /**
   * Die Treffer der Suche über ALLE Anforderungen (17 I) — `null`, solange
   * keine Antwort zum aktuellen Begriff da ist. Bis dahin (und falls sie
   * ausbleibt) filtert die Liste das Geladene.
   */
  const [treffer, setTreffer] = useState<{ begriff: string; zeilen: WithId<MaterialOrder>[] } | null>(null);
  const [suchFehler, setSuchFehler] = useState(false);
  /**
   * Wie viele erledigte Anforderungen gezeigt werden.
   *
   * Nach einem Jahr sind das mehrere hundert, und sie standen als eine
   * einzige Liste untereinander. Wer darin etwas sucht, scrollt — und
   * findet nichts. Jetzt: Tagesgruppen, ein Suchfeld und ein Anfang von
   * fünfzig Zeilen, der sich erweitern lässt.
   */
  const [limit, setLimit] = useState(50);
  /** Wie viele Zeilen je Gruppe im Reiter „Laufend“ stehen (Regel 4). */
  const [jeGruppe, setJeGruppe] = useState<Record<string, number>>({});
  /**
   * Wie viele Anforderungen ÜBERHAUPT geholt werden.
   *
   * Das darüber ist die ANZEIGE-Grenze: sie sagt, wie viele der geholten
   * Zeilen untereinander stehen, und lässt sich am Knopf erweitern. Diese
   * hier ist die ABFRAGE-Grenze, und die stand fest bei zweihundert.
   *
   * Der Unterschied fällt erst im Archiv auf: es wächst mit jeder erledigten
   * Anforderung, und ab der zweihundertsten fehlten die ältesten — die Suche
   * fand sie nicht, und nichts unterschied das von „gibt es nicht". Genau
   * derselbe Fehler wie bei den Baustellen im September.
   *
   * Sie gilt nur für „Erledigt“ und „Retouren“ (und als Fallback der
   * Suche); „Laufend“ und die Einkaufsliste kommen aus dem Arbeitsstand.
   */
  const [holgrenze, setHolgrenze] = useState(ANFORDERUNGEN_JE_SEITE);
  /** Bestätigung vor dem Abschluss — dabei wird das Lager reduziert. */
  const [toComplete, setToComplete] = useState<WithId<MaterialOrder> | null>(null);
  /*
    WOHER BEIM ABHOLEN (M04a): vorgewählt der Ort, an den die Einkaufsliste
    die Ware geliefert hat, sonst das Hauptlager. Nur mit weiteren Orten.
  */
  const lo = useLagerorte();
  const weitere = useMemo(() => weitereOrte(lo.orte), [lo.orte]);
  const [abholOrt, setAbholOrt] = useState(HAUPTLAGER);
  /** Wie viel abgeholt wird (M5) — vorbelegt die ganze Menge. */
  const [abholMenge, setAbholMenge] = useState('');
  /*
    WOHER, WENN NICHTS BEREITGESTELLT WAR (M8): schließt das Lager für den
    Monteur ab, der beim Händler gekauft hat, wurde bisher vom Bestand
    abgezogen — „Beim Händler mitgenommen“ gab es nur beim Monteur.
  */
  const [abholHerkunft, setAbholHerkunft] = useState<'lager' | 'haendler'>('lager');
  /** Frei getippt in anderer Einheit als im Regal: wie viel davon in der des Artikels mitgeht. */
  const abholFrage = useAbholFrage(toComplete, abholMenge, !!toComplete && herkunftFragen(toComplete) && abholHerkunft === 'haendler');
  useEffect(() => {
    if (toComplete) {
      setAbholOrt(toComplete.lagerortId ?? HAUPTLAGER);
      setAbholMenge(zahlAlsText(toComplete.quantity));
      setAbholHerkunft('lager');
    }
  }, [toComplete]);
  /*
    TEILWEISE AUS DEM LAGER (M5/F5): 6 aus dem Regal, der Rest offen oder auf
    die Einkaufsliste. `grund`: warum „Aus Lager“ eben abgewiesen hat — die
    Zahlen der Datenbank.
  */
  const [teilAusLager, setTeilAusLager] = useState<{
    o: WithId<MaterialOrder>; menge: string; rest: 'offen' | 'einkauf'; bei: string; grund: string | null;
  } | null>(null);
  /** „Abholbereit“ von Hand, aber im Regal fehlt etwas — die Rückfrage mit den Zahlen (R7-M2). */
  const [fehlbestand, setFehlbestand] = useState<{ o: WithId<MaterialOrder>; stand: Regalstand } | null>(null);
  /**
   * Neu holen, wenn eine Aktion auf einem veralteten Stand nichts mehr traf
   * (R7-M3). Das Live-Abo bringt Änderungen anderer sonst auch — aber nicht,
   * wenn es gerade hängt; dann zeigte die Liste weiter den alten Stand.
   */
  const [neuLaden, setNeuLaden] = useState(0);
  /** Welche Anforderung im Seitenfenster steht — die Kennung, damit es live mitgeht. */
  const [offenId, setOffenId] = useState<string | null>(null);
  /** Die Auswahl für die Sammelaktion. */
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [sammelLaeuft, setSammelLaeuft] = useState(false);
  /** Die Sammelaktion enthält Abholungen — sie fragt wie die Einzelaktion vorher nach. */
  const [sammelFrage, setSammelFrage] = useState<WithId<MaterialOrder>[] | null>(null);
  /** Teilfehler der Sammelaktion — je Zeile, damit man sieht, welche hängen blieb. */
  const [zeilenFehler, setZeilenFehler] = useState<Record<string, string>>({});

  /*
    DIE JÜNGSTEN BRAUCHEN NUR „ERLEDIGT“ UND „RETOUREN“ (Durchsicht
    15.11.2026, Budget B3): „Laufend“ und die Einkaufsliste kommen aus dem
    Arbeitsstand, die Suche vom Server. Vorher kamen die jüngsten 200 bei
    jedem Öffnen mit — auch dort, wo keine davon zu sehen war. Einmal
    gebraucht, bleibt das Abo stehen, damit der Wechsel zurück nicht neu lädt.
  */
  const [juengsteGebraucht, setJuengsteGebraucht] = useState(false);
  useEffect(() => {
    if (tab === 'archiv' || tab === 'retouren') setJuengsteGebraucht(true);
  }, [tab]);
  useEffect(() => {
    if (!user || !juengsteGebraucht) return;
    const unsub = subscribeAllOrders(
      user.companyId,
      holgrenze,
      (rows) => {
        setOrders(rows);
        // Ein früherer Ladefehler gilt nicht mehr, sobald die Liste wieder da ist (Z10).
        setError(null);
        setLoading(false);
      },
      (e) => {
        setError(grundAus(e, 'Die Anforderungen konnten nicht geladen werden.'));
        setLoading(false);
      },
    );
    return unsub;
  }, [user, holgrenze, neuLaden, juengsteGebraucht]);

  /*
    RETOUREN, DIE AUF DIE ANNAHME WARTEN (M7): ohne Altersgrenze, damit keine
    hinter jüngeren Zeilen aus dem Reiter fällt. Kommen sie nicht, bleibt der
    Reiter, wie er war — die geladenen Retouren tragen ihren Stand selbst.
  */
  const [wartende, setWartende] = useState<WithId<MaterialOrder>[]>([]);
  useEffect(() => {
    if (!user) return;
    return subscribeWartendeRetouren(user.companyId, setWartende, () => setWartende([]));
  }, [user, neuLaden]);
  /** Annehmen (M7): Menge, die ankam, und Zustand am Regal. */
  const [annahme, setAnnahme] = useState<{ o: WithId<MaterialOrder>; menge: string; zustand: 'neu' | 'gebraucht' | 'defekt' } | null>(null);

  /*
    DER GANZE ARBEITSSTAND NUR FÜR DIE EINKAUFSLISTE (Durchsicht 15.11.2026,
    Budget B3): sie fasst jede offene Bestellung je Großhändler zusammen.
    „Laufend“ fragt seine Seite selbst (unten). Einmal gebraucht, bleibt das
    Abo stehen.
  */
  const [einkaufGebraucht, setEinkaufGebraucht] = useState(false);
  useEffect(() => {
    if (tab === 'einkauf') setEinkaufGebraucht(true);
  }, [tab]);
  useEffect(() => {
    if (!user || !einkaufGebraucht) return;
    return subscribeOffeneAnforderungen(
      user.companyId,
      (rows) => {
        setArbeitsstand(rows);
        setArbeitFehler(null);
        setArbeitLaedt(false);
      },
      (e) => {
        setArbeitFehler(grundAus(e, 'Die Anforderungen konnten nicht geladen werden.'));
        setArbeitLaedt(false);
      },
    );
  }, [user, neuLaden, einkaufGebraucht]);

  /*
    „LAUFEND“ AUS DER DATENBANK (Durchsicht 15.11.2026, Budget B3): je
    Gruppe die Zahl und so viele Zeilen, wie gezeigt werden — gefiltert wie
    von der Startseite verlangt und nach Baustelle. Vorher kam dafür jede
    offene Anforderung als Live-Liste. Neu gefragt, wenn der Kanal eine
    Änderung meldet oder eine Aktion auf einem veralteten Stand lief.
  */
  const [laufend, setLaufend] = useState<AnforderungenLaufend | null>(null);
  const [laufendFehler, setLaufendFehler] = useState<string | null>(null);
  const [laufendRunde, setLaufendRunde] = useState(0);
  useEffect(() => {
    if (!user) return;
    try {
      return anforderungenBeobachten(user.companyId, () => setLaufendRunde((n) => n + 1));
    } catch {
      return undefined;
    }
  }, [user]);
  const laufendFilter = tab === 'aktiv' ? adressFilter : null;
  const jeGruppeSchluessel = JSON.stringify(jeGruppe);
  useEffect(() => {
    if (!user) return;
    let weg = false;
    const zahl = JSON.parse(jeGruppeSchluessel) as Record<string, number>;
    anforderungenLaufend({
      heute: todayStr(),
      jetzt: Date.now(),
      filter: laufendFilter,
      projekt: projectFilter || null,
      anzahl: Object.fromEntries(['Offen', 'In Bearbeitung', 'Abholbereit'].map((st) => [st, zahl[st] ?? JE_GRUPPE])),
    })
      .then((l) => {
        if (weg) return;
        setLaufend(l);
        setLaufendFehler(null);
      })
      .catch((e) => { if (!weg) setLaufendFehler(grundAus(e, 'Die Anforderungen konnten nicht geladen werden.')); });
    return () => { weg = true; };
  }, [user, laufendFilter, projectFilter, jeGruppeSchluessel, laufendRunde, neuLaden]);
  /** Die Zeilen, die „Laufend“ gerade zeigt — für Seitenfenster und Auswahl. */
  const laufendZeilen = useMemo(() => (laufend?.gruppen ?? []).flatMap((g) => g.zeilen), [laufend]);

  /*
    LÖSCHEN NENNT SEINE FOLGE (Prüfbericht 10.11.2026). Eine verbuchte
    Anforderung oder Retoure hat den Bestand bewegt; gelöscht wird das
    zurückgebucht. Die Rückfrage fragt die Datenbank vorher, was genau —
    oder warum es nicht geht.
  */
  useEffect(() => {
    if (!toDelete) return;
    let weg = false;
    setLoeschStand(null);
    anforderungLoeschenPruefen(toDelete.id)
      .then((r) => { if (!weg) setLoeschStand(r); })
      .catch((err) => {
        if (!weg) setLoeschStand({ art: 'fehler', text: grundAus(err, 'Was das Löschen bewirkt, ließ sich nicht prüfen.') });
      });
    return () => { weg = true; };
  }, [toDelete]);

  useEffect(() => {
    if (!user) return;
    let weg = false;
    void listGrosshaendler(user.companyId)
      .then((g) => {
        if (!weg) setGrosshaendler(g);
      })
      .catch(() => undefined);
    return () => {
      weg = true;
    };
  }, [user, ghStand]);

  useEffect(() => {
    if (!user) return;
    let weg = false;
    void listLagerPosten(user.companyId)
      .then((p) => {
        if (weg) return;
        setLagerPosten(p);
        setLagerFehler(false);
      })
      .catch(() => {
        if (!weg) setLagerFehler(true);
      })
      .finally(() => {
        if (!weg) setLagerGeladen(true);
      });
    return () => {
      weg = true;
    };
  }, [user, lagerStand]);

  /*
    GESUCHT WIRD ÜBER ALLE ANFORDERUNGEN, auf dem Server — gerade das Archiv
    wächst über die geladene Grenze hinaus. `orders` als Auslöser: ändert sich
    eine Anforderung, zeigen die Treffer den neuen Stand.
  */
  const suchbegriff = suche.trim();
  useEffect(() => {
    if (!user || !suchbegriff) {
      setSuchFehler(false);
      return;
    }
    let weg = false;
    const zeit = setTimeout(() => {
      sucheAnforderungen(user.companyId, suchbegriff)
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
  }, [user, suchbegriff, orders]);
  const serverTreffer = useMemo(
    () => (treffer && suchbegriff && treffer.begriff === suchbegriff ? treffer.zeilen : null),
    [treffer, suchbegriff],
  );
  /**
   * Geladene, offene und gefundene zusammen — das Seitenfenster öffnet jede
   * davon. Der Arbeitsstand zuerst: er ist für Offenes der jüngere Stand.
   */
  const bekannte = useMemo(() => {
    const offenBekannt = [...laufendZeilen, ...arbeitsstand.filter((o) => !laufendZeilen.some((l) => l.id === o.id))];
    const ids = new Set(offenBekannt.map((o) => o.id));
    const geladen = [...offenBekannt, ...orders.filter((o) => !ids.has(o.id))];
    for (const o of geladen) ids.add(o.id);
    // M7: auch die wartenden Retouren außerhalb der Altersgrenze öffnen sich.
    const alle = [...geladen, ...wartende.filter((o) => !ids.has(o.id))];
    if (!serverTreffer) return alle;
    for (const o of alle) ids.add(o.id);
    return [...alle, ...serverTreffer.filter((o) => !ids.has(o.id))];
  }, [laufendZeilen, arbeitsstand, orders, wartende, serverTreffer]);

  /** Die Anforderungen (ohne Retouren) unter den geladenen — für „Erledigt“. */
  const purchases = useMemo(() => orders.filter((o) => o.transactionType !== 'return'), [orders]);
  /** Wie viele Anforderungen auf der Einkaufsliste noch nicht bestellt sind. */
  const zuBestellen = useMemo(
    () =>
      // Die Anforderungen zählt die Datenbank (`anforderungen_laufend`), die eigenen Posten stehen hier.
      (laufend?.zuBestellen ?? 0) +
      lagerPosten.filter((p) => !p.bestelltAm && !p.geliefertAm).length,
    [laufend, lagerPosten],
  );
  /*
    Die wartenden zuerst (M7) — sie sind Arbeit; danach die erfassten, wie
    bisher nach Datum. Eine wartende, die auch unter den geladenen steht,
    einmal.
  */
  const returns = useMemo(() => {
    const geladen = orders.filter((o) => o.transactionType === 'return');
    const wartendIds = new Set(wartende.map((o) => o.id));
    return [...wartende, ...geladen.filter((o) => !wartendIds.has(o.id))];
  }, [orders, wartende]);

  const projectOptions = useMemo(
    () => [...new Set([...(laufend?.projekte ?? []), ...purchases.map((o) => o.projectNumber)].filter(Boolean))].sort() as string[],
    [laufend, purchases],
  );

  const rows = useMemo(() => {
    // Mit Treffern vom Server: deren Anforderungen, sonst die geladenen.
    // „Laufend“ aus dem Arbeitsstand, „Erledigt“ aus den geladenen.
    const kaeufe = serverTreffer
      ? serverTreffer.filter((o) => o.transactionType !== 'return')
      : tab === 'aktiv' ? laufendZeilen : purchases;
    const rueck = serverTreffer ? serverTreffer.filter((o) => o.transactionType === 'return') : returns;
    const base =
      tab === 'retouren'
        ? rueck
        : tab === 'archiv'
          ? kaeufe.filter((o) => o.status === 'Erledigt')
          : kaeufe.filter((o) => o.status !== 'Erledigt');
    const heute = todayStr();
    const jetzt = Date.now();
    // Ohne Suche hat die Datenbank „Laufend“ schon nach Startseite und Baustelle gefiltert — nochmals schadet nicht.
    const gefiltert = adressFilter && tab === 'aktiv'
      ? base.filter((o) => passtZuFilter(o, adressFilter, heute, jetzt))
      : base;
    const nachProjekt = projectFilter
      ? gefiltert.filter((o) => o.projectNumber === projectFilter)
      : gefiltert;
    const q = suchbegriff.toLowerCase();
    // Die Treffer vom Server passen schon; im Geladenen wird gesucht, bis sie da sind.
    if (!q || serverTreffer) return nachProjekt;
    return nachProjekt.filter((o) =>
      [o.materialName, o.userName, o.projectNumber, o.note].some((v) =>
        v?.toLowerCase().includes(q),
      ),
    );
  }, [tab, laufendZeilen, purchases, returns, projectFilter, suchbegriff, adressFilter, serverTreffer]);

  /**
   * Offene Anforderungen nach Arbeitsschritt gruppiert, Eilfälle oben.
   *
   * Vorher lagen Offen, In Bearbeitung und Abholbereit in einer Liste — man
   * musste jede Zeile lesen, um zu wissen, was als Nächstes zu tun ist. Und
   * eine Eilzustellung ging zwischen zwanzig gewöhnlichen Zeilen unter,
   * obwohl genau sie den Anlass zum Handeln gibt.
   */
  const aktivGruppen = useMemo(() => {
    if (tab !== 'aktiv') return [];
    // Ohne Suche: Gruppen, Zahlen und Reihenfolge der Datenbank (über alle offenen).
    if (!suchbegriff && laufend) {
      return laufend.gruppen
        .filter((g) => g.anzahl > 0)
        .map((g) => ({ titel: g.status, anzahl: g.anzahl, zeilen: g.zeilen }));
    }
    const reihenfolge: MaterialOrder['status'][] = ['Offen', 'In Bearbeitung', 'Abholbereit'];
    return reihenfolge
      .map((status) => {
        const zeilen = rows
          .filter((o) => o.status === status)
          // Eil zuerst, dann die ältesten: wer am längsten wartet, steht oben.
          .sort((a, b) => Number(!!b.isUrgent) - Number(!!a.isUrgent) || byNewest(b, a));
        return { titel: status, anzahl: zeilen.length, zeilen };
      })
      .filter((g) => g.zeilen.length > 0);
  }, [tab, rows, suchbegriff, laufend]);

  /** Erledigtes und Retouren nach Tag gruppiert, neueste zuerst. */
  const tagesGruppen = useMemo(() => {
    if (tab === 'aktiv') return [];
    const sortiert = rows.filter((o) => tab !== 'retouren' || !wartetAufAnnahme(o)).sort(byNewest);
    const map = new Map<string, WithId<MaterialOrder>[]>();
    for (const o of sortiert.slice(0, limit)) {
      const k = dayKey(o.createdAt);
      const list = map.get(k) ?? [];
      list.push(o);
      map.set(k, list);
    }
    return [...map.entries()].map(([k, zeilen]) => ({ titel: dayHeading(k), zeilen }));
  }, [tab, rows, limit]);

  /*
    WAS AUF DIE ANNAHME WARTET, STEHT ZUERST (V11), mit dem Knopf in der
    Zeile. Nach Tag sortiert lag eine Retoure von gestern unter allem, was
    heute schon gutgeschrieben war, und annehmen ließ sie sich nur im Fenster.
  */
  const wartendeZeilen = tab === 'retouren' ? rows.filter(wartetAufAnnahme) : [];
  const annahmeOeffnen = (o: WithId<MaterialOrder>) => {
    setOffenId(null);
    setAnnahme({ o, menge: zahlAlsText(o.quantity), zustand: (o.condition as 'neu') ?? 'neu' });
  };

  const haendlerName = (id?: string | null) => (id ? grosshaendler.find((g) => g.id === id)?.name : undefined);
  const offen = offenId ? bekannte.find((o) => o.id === offenId) ?? null : null;

  /*
    WAS IM HAUPTLAGER FREI IST (D3-C7), zu jeder gezeigten Anforderung, die auf
    „Aus Lager“ wartet — dieselbe Rechnung, mit der die Datenbank den Schritt
    zulässt. Vorher erfuhr man erst aus der Abweisung, dass zu wenig da ist.
    Kein Eintrag: die Antwort steht noch aus, die Zeile hält ihr den Platz frei.
    `null`: nicht zu laden oder kein Artikel des Katalogs — dann steht nichts da.
  */
  const [freiJe, setFreiJe] = useState<ReadonlyMap<string, LagerStand | null>>(new Map());
  const freiSchluessel = JSON.stringify([...new Set(
    [...laufendZeilen, ...(serverTreffer ?? []), ...(offen ? [offen] : [])]
      .filter((o) => o.materialId && schrittFuer(o)?.art === 'auslager')
      .map((o) => o.materialId as string),
  )].sort());
  useEffect(() => {
    const ids = JSON.parse(freiSchluessel) as string[];
    if (!user || ids.length === 0) return;
    let weg = false;
    const merken = (stand: Map<string, LagerStand> | null) => {
      if (!weg) setFreiJe((alt) => new Map([...alt, ...ids.map((id) => [id, stand?.get(id) ?? null] as const)]));
    };
    void Promise.resolve().then(() => lagerFrei(ids)).then(merken, () => merken(null));
    return () => { weg = true; };
    // `laufend`: hat sich eine Anforderung bewegt, hat es auch das Freie.
  }, [user, freiSchluessel, laufend, lagerStand]);

  function fehlerWeg(id: string) {
    setZeilenFehler((f) => {
      if (!(id in f)) return f;
      const rest = { ...f };
      delete rest[id];
      return rest;
    });
  }

  /**
   * JEMAND ANDERES WAR SCHNELLER (Runde 7, R7-M3): die Aktion hat nichts
   * mehr geändert. Keine Erfolgsmeldung, sondern ein Hinweis — und der neue
   * Stand, damit niemand auf dem alten weiterarbeitet.
   */
  function veraltet(text = 'Inzwischen von jemand anderem geändert — die Liste zeigt jetzt den neuen Stand.') {
    toast.info(text);
    setNeuLaden((n) => n + 1);
    setLagerStand((n) => n + 1);
    void postenNeuLaden();
  }

  async function setStatus(
    o: WithId<MaterialOrder>, next: MaterialOrder['status'], trotzFehlbestand = false, ort?: string | null, menge?: number,
    herkunft?: 'haendler', mengeArtikel?: number,
  ) {
    if (next === o.status) return;
    setBusyId(o.id);
    try {
      const r = await updateOrderStatus(o.id, next, {
        von: o.status, trotzFehlbestand, ...(ort ? { ort } : {}), ...(menge != null ? { menge, erwartet: o.quantity } : {}),
        ...(herkunft ? { herkunft } : {}),
        ...(mengeArtikel != null ? { mengeArtikel } : {}),
      });
      if (r.art === 'fehlbestand') {
        // Nichts geändert: erst fragen, mit genau diesen Zahlen (R7-M2).
        setFehlbestand({ o, stand: r });
        return;
      }
      if (r.art === 'veraltet') {
        veraltet();
        return;
      }
      // Das Abzeichen im Menü zählt mit — „Offen" ist genau das, was es zählt.
      void postenNeuLaden();
      fehlerWeg(o.id);
      toast.success(trotzFehlbestand
        ? `Status: ${next} — trotz Fehlbestand, im Verlauf vermerkt`
        : menge != null ? `${fmtMenge(menge)} abgeholt — der Rest bleibt liegen` : `Status: ${next}`);
    } catch (err) {
      // Ohne diesen Zweig blieb ein fehlgeschlagenes Update unbemerkt: der
      // Status sprang nicht um, der Nutzer sah aber keinerlei Hinweis.
      toast.error(grundAus(err, 'Der Status konnte nicht geändert werden.'));
    } finally {
      setBusyId(null);
    }
  }

  async function nimmAusLager(o: WithId<MaterialOrder>) {
    setBusyId(o.id);
    try {
      if (!(await ausLager(o.id, o.status))) {
        veraltet();
        return;
      }
      void postenNeuLaden();
      fehlerWeg(o.id);
      toast.success(`${o.materialName}: aus dem Lager — abholbereit`);
    } catch (err) {
      const grund = grundAus(err, 'Das konnte nicht gespeichert werden.');
      /*
        NICHT GENUG FREI (M5): statt nur der Meldung gleich der Weg, den sie
        meint — ein Teil aus dem Regal, der Rest offen oder zum Großhändler.
      */
      if (/^Im Lager sind nur /.test(grund)) teilFragen(o, grund);
      else toast.error(grund);
    } finally {
      setBusyId(null);
    }
  }

  function teilFragen(o: WithId<MaterialOrder>, grund: string | null) {
    setTeilAusLager({
      o, menge: '', rest: 'einkauf', grund,
      bei: o.supplierId ?? (grosshaendler.length === 1 ? grosshaendler[0].id : ''),
    });
  }

  async function teilAusLagerBuchen() {
    const f = teilAusLager;
    if (!f) return;
    const w = teilwahl(f.menge, f.o.quantity);
    if (w.art === 'fehler') return;
    setTeilAusLager(null);
    if (w.art === 'ganz') {
      await nimmAusLager(f.o);
      return;
    }
    setBusyId(f.o.id);
    try {
      if (!(await ausLagerTeil(f.o.id, f.o.status, w.menge, f.rest, f.rest === 'einkauf' ? f.bei || null : null, f.o.quantity))) {
        veraltet();
        return;
      }
      void postenNeuLaden();
      fehlerWeg(f.o.id);
      toast.success(`${fmtMenge(w.menge)} ${f.o.materialName} aus dem Lager — abholbereit; der Rest ${
        f.rest === 'einkauf' ? 'steht auf der Einkaufsliste' : 'bleibt offen'}`);
    } catch (err) {
      toast.error(grundAus(err, 'Das konnte nicht gespeichert werden.'));
    } finally {
      setBusyId(null);
    }
  }

  async function fragEinkauf(o: WithId<MaterialOrder>) {
    // Vorschlag: bei wem der Artikel zuletzt einen Preis hatte. Ein Vorschlag
    // — der Lagerist sieht ihn und kann ihn ändern.
    let vorschlag: string | null = null;
    try {
      vorschlag = o.materialId ? await lieferantVorschlag(o.companyId, o.materialId) : null;
    } catch {
      vorschlag = null;
    }
    const bekannt = vorschlag && grosshaendler.some((g) => g.id === vorschlag) ? vorschlag : '';
    setEinkaufFragen({ o, bei: bekannt || (grosshaendler.length === 1 ? grosshaendler[0].id : '') });
  }

  /** Der Knopf in der Zeile: „Aus Lager“ gleich, „Abgeholt“ über die Rückfrage. */
  function schrittEinzeln(o: WithId<MaterialOrder>) {
    const s = schrittFuer(o);
    if (!s) return;
    if (s.art === 'auslager') void nimmAusLager(o);
    else setToComplete(o);
  }

  /*
    DIE SAMMELAKTION GEHT JEDE ANFORDERUNG EINZELN DURCH — mit derselben
    Funktion wie der Knopf in der Zeile. Ein Sammelaufruf an der Datenschicht
    vorbei hätte eigene Regeln, und ein Fehler in der Mitte liesse offen,
    welche durchgingen. So bleibt jede gescheiterte Zeile gewählt und trägt
    ihren Grund.

    KEIN „RÜCKGÄNGIG“: „Aus Lager“ setzt Beschaffung, Status und den
    Zeitstempel „abholbereit seit“ und schickt dem Monteur seine Meldung;
    „Abgeholt“ zieht den Bestand ab. Keine bestehende Funktion stellt das
    genau wieder her — ein Zurücksetzen auf „Offen“ nimmt zwar die Zusage
    aus dem Lager zurück, die Meldung an den Monteur aber nicht.
  */
  async function sammelAusfuehren(liste: WithId<MaterialOrder>[]) {
    setSammelLaeuft(true);
    const fehler: Record<string, string> = {};
    let gut = 0;
    /** Was inzwischen jemand anderes weitergeschaltet hat — keine Fehler, aber auch nicht „weiter“ (R7-M3). */
    let schon = 0;
    /*
      FREI GETIPPT IN ANDERER EINHEIT (Paket 25): wie viele Stück „3 Pkg“
      waren, muss jemand sagen — gesammelt wird nicht geraten. Die Zeile
      bleibt gewählt und trägt den Grund.
    */
    const pruefen = liste.filter((o) => schrittFuer(o)?.art === 'abholung' && kannAndereEinheitHaben(o));
    const fragen = pruefen.length > 0 ? await abholenFragen(pruefen.map((o) => o.id)).catch(() => null) : new Map<string, AbholFrage>();
    for (const o of liste) {
      const s = schrittFuer(o);
      if (!s) continue;
      const frage = fragen?.get(o.id);
      if (frage || (!fragen && pruefen.includes(o))) {
        fehler[o.id] = frage
          ? `Angefordert in ${o.einheit}, im Lager zählt „${frage.artikel}“ in ${frage.einheit} — bitte einzeln mit „Abgeholt“ buchen.`
          : 'Die Einheit im Lager war nicht zu laden — bitte noch einmal versuchen.';
        continue;
      }
      try {
        const getan = s.art === 'auslager'
          ? await ausLager(o.id, o.status)
          : (await updateOrderStatus(o.id, 'Erledigt', { von: o.status })).art === 'geaendert';
        if (getan) gut += 1;
        else schon += 1;
      } catch (err) {
        fehler[o.id] = grundAus(err, 'Das konnte nicht gespeichert werden.');
      }
    }
    void postenNeuLaden();
    setZeilenFehler(fehler);
    setGewaehlt(Object.keys(fehler));
    setSammelLaeuft(false);
    const schlecht = Object.keys(fehler).length;
    const weiter = gut === 1 ? '1 Anforderung einen Schritt weiter' : `${gut} Anforderungen einen Schritt weiter`;
    const anderer = schon === 1
      ? '1 hatte inzwischen jemand anderes geändert'
      : `${schon} hatte inzwischen jemand anderes geändert`;
    if (schlecht > 0) {
      toast.error(`${gut} weiter, ${schlecht} nicht — der Grund steht an der Zeile.${schon > 0 ? ` ${anderer}.` : ''}`);
    } else if (schon > 0) {
      veraltet(gut > 0 ? `${weiter} — ${anderer}.` : `Nichts weitergeschaltet — ${anderer}.`);
    } else {
      toast.success(weiter);
    }
  }

  function sammelStarten() {
    const liste = bekannte.filter((o) => gewaehlt.includes(o.id) && schrittFuer(o));
    if (liste.length === 0) return;
    // Wer einzeln abschliesst, wird gefragt — gesammelt also auch.
    if (liste.some((o) => schrittFuer(o)?.art === 'abholung')) setSammelFrage(liste);
    else void sammelAusfuehren(liste);
  }

  if (!user) return null;

  /*
    „LAUFEND", NICHT „OFFEN". Der Reiter umfasst alles, was noch nicht
    erledigt ist — offen, in Bearbeitung, abholbereit. Das Abzeichen im Menü
    zählt nur die noch unberührten, die auf jemanden warten. Hiessen beide
    „offen", läse man zwei verschiedene Zahlen für dasselbe Wort (Prüflauf
    24.09.2026, F13).

    EINE ZAHL NUR AM REITER, DER ARBEIT ZÄHLT (E26, Protokoll 7.7;
    Testbericht Runde 6, G6): „Einkauf“ zählt, was noch zu bestellen ist.
    „Laufend“, „Retouren“ und „Erledigt“ sind Bestand — die Zahl der
    laufenden steht über jeder Gruppe in der Liste, und Retouren sind
    erfasst, nicht zu tun. Beide Zahlen kamen zudem nur aus den geladenen
    Anforderungen.

    SEIT M7 IST EINE RETOURE ARBEIT, solange sie auf die Annahme wartet: der
    Reiter zählt genau diese, aus einer eigenen Abfrage ohne Altersgrenze.
  */
  const TABS: { key: Tab; label: string; count?: number }[] = [
    { key: 'aktiv', label: 'Laufend' },
    { key: 'einkauf', label: 'Einkauf', count: zuBestellen },
    { key: 'retouren', label: 'Retouren', count: wartende.length || undefined },
    { key: 'archiv', label: 'Erledigt' },
  ];

  /** Wer und wofür: die Person, die Baustelle als Stempel, bei Retouren der Zustand der Ware — in jedem Reiter gleich. */
  const wer = (o: WithId<MaterialOrder>) => (
    <span className="anf-wer">
      {o.userName && <span className="anf-person">{o.userName}</span>}
      {o.projectNumber && <span className="zeile-nr">{o.projectNumber}</span>}
      {o.condition && <span>{CONDITION_LABEL[o.condition] ?? o.condition}</span>}
    </span>
  );
  /*
    DIE NOTIZ BEKOMMT EINE EIGENE ZEILE. Angehängt an Name und Baustelle, im
    selben Grau, ging sie unter — gemeldet als „wird nirgends angezeigt". Sie
    ist oft das Einzige, was die Projektleitung wirklich lesen muss („bis
    Donnerstag", „Kiste im Keller"). Ohne den Vorsatz „Notiz:“ (D3-T17): die
    eigene Zeile in Textfarbe sagt es; vorgelesen steht er weiter davor.
  */
  const notiz = (o: WithId<MaterialOrder>) => (
    o.note && <span className="anf-zusatz"><span className="sr-only">Notiz: </span>{o.note}</span>
  );

  /** Woher das Material kommt, als ein Satz mit dem Großhändler — `null`, solange es niemand entschieden hat. */
  const beschaffungText = (o: WithId<MaterialOrder>): string | null => {
    const bei = haendlerName(o.supplierId);
    if (o.beschaffung === 'lager') return 'Aus Lager';
    if (o.beschaffung !== 'einkauf') return null;
    if (o.geliefertAm) return bei ? `Geliefert von ${bei}` : 'Geliefert';
    if (o.bestelltAm) return bei ? `Bestellt bei ${bei}` : 'Bestellt';
    return bei ? `Zu bestellen bei ${bei}` : 'Auf der Einkaufsliste';
  };

  /** Wann die Lieferung kommt. Überfällig trägt das Zeichen (D3-16) — grau zwischen Name und Baustelle las es niemand. */
  const lieferung = (o: WithId<MaterialOrder>, imFenster = false) => {
    if (!o.bestelltAm || o.geliefertAm || !o.liefertermin || o.status === 'Erledigt') return null;
    const tag = tagKurz(o.liefertermin);
    // Im Fenster steht „Liefertermin“ schon davor.
    if (istLieferungUeberfaellig(o, todayStr())) {
      return <Warnung stufe="dringend">{imFenster ? 'Überfällig' : 'Lieferung überfällig'} seit {tag}</Warnung>;
    }
    return <span>{imFenster ? tag : `Liefertermin ${tag}`}</span>;
  };

  /** Reicht das Freie nicht? Erst mit einer Antwort — vorher und ohne Auskunft ist es kein Befund. */
  const frei = (o: WithId<MaterialOrder>) => (o.materialId ? freiJe.get(o.materialId) : null);
  const reichtNicht = (o: WithId<MaterialOrder>) => {
    const f = frei(o);
    return !!f && f.frei < o.quantity;
  };
  /**
   * „4 Stk frei“ zu einer Anforderung, die auf „Aus Lager“ wartet (D3-C7). Mit
   * weiteren Lagerorten nennt sie das Hauptlager: nur von dort nimmt der Schritt.
   */
  const freiAngabe = (o: WithId<MaterialOrder>) => {
    if (schrittFuer(o)?.art !== 'auslager') return null;
    const f = frei(o);
    if (f === null) return null;
    if (f === undefined) return <span className="skeleton skeleton-text" data-muster="00 Stk frei" />;
    const menge = f.frei > 0 ? `${mengeText({ quantity: f.frei, einheit: o.einheit })} frei` : 'Nichts frei';
    const ort = lo.mitWeiteren ? ` (${ortNameVon(lo.orte, HAUPTLAGER)})` : '';
    return reichtNicht(o)
      ? <Warnung>{f.frei > 0 ? `Nur ${menge}` : menge}{ort}</Warnung>
      : <span>{menge}{ort}</span>;
  };

  /** Eine Zeile der Arbeitsliste (D3-P7): Material und Menge, Person und Baustelle, der Zustand samt Frist — dazu die Notiz. */
  const inhalt = (o: WithId<MaterialOrder>) => {
    const woher = beschaffungText(o);
    return (
      <span className="anf-zeile">
        <span className="anf-name">{o.materialName}</span>
        <span className="anf-menge">{mengeText(o)}</span>
        {wer(o)}
        <span className="anf-stand">
          {o.isUrgent && <Warnung stufe="dringend">Eil</Warnung>}
          {lieferung(o)}
          {woher && <span className="anf-woher">{woher}</span>}
          {/* Hinweis 7: der Tag, nach dem „seit über 3 Tagen abholbereit“ zählt. */}
          {o.status === 'Abholbereit' && o.abholbereitSeit && <span>Abholbereit seit {tagKurz(wienerTag(o.abholbereitSeit))}</span>}
          {freiAngabe(o)}
          {/* „Bis wann“ aus dem Korb des Monteurs (D1-C3) — danach richtet sich, was das Lager zuerst holt. */}
          {o.gebrauchtBis && o.status !== 'Erledigt' && <span>Gebraucht bis {tagKurz(o.gebrauchtBis)}</span>}
        </span>
        <span className="anf-dazu">
          {notiz(o)}
          {zeilenFehler[o.id] && <span className="anf-zusatz text-danger" role="alert">{zeilenFehler[o.id]}</span>}
        </span>
      </span>
    );
  };

  /*
    „NICHT AUF LAGER“ AUCH NACH „AUS LAGER“: wer am Regal merkt, dass die
    zugesagte Ware doch nicht da ist, schickt sie von hier auf die
    Einkaufsliste — solange nichts abgeholt ist. Vorher blieb sie zugesagt,
    ohne Weg zum Großhändler.
  */
  /*
    Nie für eine verbuchte Zeile (M-14): wer eine schon abgeholte Anforderung
    auf „Offen“ zurücksetzt, behält den Abzug — auf die Einkaufsliste
    geschickt, würde sie doppelt bestellt und hinge danach unter „bestellt“.
  */
  const darfNichtAufLager = (o: WithId<MaterialOrder>) =>
    o.transactionType !== 'return'
    && !o.processed
    && ((!o.beschaffung && (o.status === 'Offen' || o.status === 'In Bearbeitung'))
      || (o.beschaffung === 'lager' && o.status === 'Abholbereit'));

  const ausgewaehlteMitSchritt = gewaehlt.filter((id) => {
    const o = bekannte.find((x) => x.id === id);
    return !!o && !!schrittFuer(o);
  });

  return (
    // `anf-seite`: die Sammelleiste klebt ab dem Tablet unten (lot-material.css) — dafür ist die Seite ihr Behälter.
    <div className="anf-seite space-y-3 lg:space-y-5">
      <PageHeader
        title="Anforderungen"
        subtitle="Anforderungen bearbeiten, Rückgaben sichten"
        // Das Büro fordert auch selbst an (D3-C13, E-F32); am Handy der Kreis im Daumenbereich.
        action={canAccess(user.role, '/material', company?.modules) && <KnopfLink to="/material">Material anfordern</KnopfLink>}
        hilfe={
          <>
            Laufend steht nach Arbeitsschritt geordnet, Eilzustellungen oben. Eine Zeile öffnet die
            Anforderung mit Verlauf und allen Aktionen; der Knopf daneben ist der übliche nächste
            Schritt. Mit den Kästchen lassen sich mehrere auf einmal weiterschalten. Die Suche findet
            Material, Besteller, Baustelle und Notiz über alle Anforderungen, auch ältere als die geladenen.
            {' '}Ware für eine Anforderung, deren Artikel das Lager nicht führt, ist Kommissionsware: sie
            geht beim Eintreffen nicht in den Bestand, sondern liegt für die Anforderung bereit — der
            Artikel wird dadurch kein Lagerartikel.
          </>
        }
      />

      {/*
        DIE BEREICHE ÜBER DEN BLÄTTERN, SUCHE UND BAUSTELLE IM BLATT (D3-B14),
        wie in Rechnungen und Lager: am Handy standen sie über den Bereichen,
        die sie betreffen. Die Bereiche bleiben draußen, weil „Einkauf“ eine
        eigene Seite mit eigenen Karten ist — dort gibt es nichts zu suchen.
      */}
      <div className="anf-leiste bereichswahl">
        <Segmente
          name="Bereich"
          werte={TABS.map((t) => ({ wert: t.key, text: t.label, anzahl: t.count || undefined }))}
          wert={tab}
          onChange={setTab}
        />
      </div>

      {adressFilter && tab === 'aktiv' && (
        <Adressfilter text={FILTER_TEXT[adressFilter]} parameter={['filter']} />
      )}

      {tab === 'einkauf' && company ? (
        <>
          {arbeitFehler && (
            <ErrorState message="Die Anforderungen konnten nicht geladen werden — die Liste zeigt nur das eigene Material." />
          )}
          {lagerFehler && (
            <ErrorState message="Das eigene Material auf der Einkaufsliste konnte nicht geladen werden — die Liste zeigt nur die Anforderungen." />
          )}
          {vorschlaegeAn && (
            <Bestellvorschlaege stand={lagerStand} onUebernommen={() => setLagerStand((n) => n + 1)} onLeer={setVorschlaegeLeer} />
          )}
          <Einkaufsliste
            company={company}
            meinUid={user.uid}
            meinName={user.name}
            anforderungen={arbeitsstand}
            lagerPosten={lagerPosten}
            grosshaendler={grosshaendler}
            onGrosshaendlerGeaendert={() => setGhStand((n) => n + 1)}
            onLagerGeaendert={() => setLagerStand((n) => n + 1)}
            onVeraltet={() => setNeuLaden((n) => n + 1)}
            orte={lo.mitWeiteren ? { alle: lo.orte, wahl: weitere } : undefined}
            grundZeigen={grundZeigen}
            // Erst mit den eigenen Posten: ohne sie wüsste die Menge nicht, was schon bestellt ist.
            nachbestellen={nachbestellen && lagerGeladen ? { id: nachbestellen, frei: Number.isFinite(freiImLager) ? freiImLager : null } : undefined}
            postenFehlen={lagerFehler}
            onNachbestellt={() => setAdresse((a) => ohneNachbestellen(new URLSearchParams(a)), { replace: true })}
            ladeStand={
              arbeitLaedt || !lagerGeladen ? 'laedt'
                : arbeitFehler && lagerFehler ? 'fehler'
                  : arbeitFehler || lagerFehler ? 'teilweise'
                    : 'bereit'
            }
          />
          {vorschlaegeAn && vorschlaegeLeer && (
            <p className="text-meta text-ink-muted">
              Keine Bestellvorschläge — kein Artikel unter der Mindestmenge, keine Fehlmenge.
            </p>
          )}
        </>
      ) : (
        <Card
          // Nur „Retouren“ trägt einen Kopf: dort steht der Knopf. Sonst stand über „Offen“ und den Tagen noch einmal, was der Reiter schon sagt (V11).
          title={tab === 'retouren' ? 'Retouren' : undefined}
          action={
            /*
              DAS LAGER ERFASST, WAS IHM JEMAND HEREINBRINGT (20.10.2026): es
              beurteilt am Regal, ob etwas neu und originalverpackt ist — davon
              hängt die Gutschrift ab. Dasselbe Formular wie bei „Material
              anfordern“.
            */
            tab === 'retouren' ? (
              <NeuKnopf label="Retoure erfassen" onClick={() => setRetoureOffen(true)} />
            ) : undefined
          }
          buendig
        >
          {/* Für die Vorlesehilfe bleibt die Überschrift: sonst folgte auf den Seitentitel gleich die dritte Ebene. */}
          {tab !== 'retouren' && <h2 className="sr-only">{tab === 'archiv' ? 'Erledigt' : 'Offene Anforderungen'}</h2>}
          <Listenleiste
            // Der Platzhalter ist kurz genug, dass er neben der Baustelle ganz dasteht (E26); die Notiz nennt die Hilfe.
            suche={{ id: 'osuche', wert: suche, onChange: setSuche, platzhalter: 'Material, Person, Baustelle' }}
            zusatz={tab !== 'retouren' && projectOptions.length > 0 ? (
              <SelectField id="ofilter" label="" aria-label="Anforderungen nach Baustelle filtern" value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}>
                <option value="">Alle Baustellen</option>
                {projectOptions.map((p) => <option key={p} value={p}>{p}</option>)}
              </SelectField>
            ) : undefined}
          />
          {suchbegriff && suchFehler && (
            <p className="blatt-einzug px-4 pb-3 text-meta text-warning">
              Die Suche über alle Anforderungen ist gerade nicht erreichbar — gezeigt werden Treffer unter den geladenen.
            </p>
          )}
          {serverTreffer && serverTreffer.length >= ANFORDERUNG_TREFFER && (
            <p className="blatt-einzug px-4 pb-3 text-meta text-ink-muted">
              Die {ANFORDERUNG_TREFFER} jüngsten Treffer — für ältere genauer suchen.
            </p>
          )}
          {(tab === 'aktiv' ? laufend === null && !laufendFehler : loading) ? (
            <div className="p-4">
              <SkeletonList rows={4} />
            </div>
          ) : (tab === 'aktiv' ? laufendFehler : error) ? (
            <div className="p-4">
              <ErrorState message={(tab === 'aktiv' ? laufendFehler : error) ?? ''} />
            </div>
          ) : rows.length === 0 ? (
            /* Die Zeichnung nur bei „nichts offen“ im laufenden Bereich und bei einer Suche ohne Treffer. */
            /*
              FILTERLEERE IST KEINE LEERE (V10, 13.11.2026): mit gewählter
              Baustelle stand „Aktuell keine offenen Anforderungen.“ — als sei im
              ganzen Betrieb nichts offen. Jetzt nennt der Satz die Baustelle,
              und „Alle Baustellen“ hebt den Filter auf.
            */
            <EmptyState
              zeichnung={suche ? 'suche' : tab === 'aktiv' && !adressFilter && !projectFilter ? 'lager' : undefined}
              titel={suche ? 'Keine passenden Anforderungen.' : undefined}
              action={
                suche ? <Button variant="secondary" onClick={() => setSuche('')}>Suche zurücksetzen</Button>
                  : projectFilter ? <Button variant="secondary" onClick={() => setProjectFilter('')}>Alle Baustellen</Button>
                    : undefined
              }
            >
              {suche
                ? `Gesucht wurde „${suche.trim()}“ in Material, Person und Baustelle.`
                : projectFilter
                  ? `Für ${projectFilter} steht hier nichts.`
                  : tab === 'retouren'
                  ? 'Keine Retouren erfasst.'
                  : tab === 'archiv'
                    ? 'Noch nichts erledigt.'
                    : adressFilter
                      ? 'Zu diesem Filter steht nichts an.'
                      : 'Aktuell keine offenen Anforderungen.'}
            </EmptyState>
          ) : tab === 'aktiv' ? (
            <div>
              {aktivGruppen.map((g) => {
                const zeigen = jeGruppe[g.titel] ?? JE_GRUPPE;
                return (
                  <div key={g.titel}>
                    <Abschnitt titel={g.titel} anzahl={g.anzahl} />
                    <ul>
                      {g.zeilen.slice(0, zeigen).map((o) => {
                        const s = schrittFuer(o);
                        const name = mitMenge(o);
                        return (
                          <Arbeitszeile
                            key={o.id}
                            name={name}
                            gewaehlt={gewaehlt.includes(o.id)}
                            onWahl={
                              s
                                ? (an) => setGewaehlt((alt) => (an ? [...alt, o.id] : alt.filter((x) => x !== o.id)))
                                : undefined
                            }
                            onOeffnen={() => setOffenId(o.id)}
                            schritt={
                              s
                                ? { text: s.text, onClick: () => schrittEinzeln(o), laeuft: busyId === o.id || sammelLaeuft }
                                : undefined
                            }
                            // Nach links wischen: derselbe Schritt (F15, „erledigen“), mit derselben Rückfrage wo es eine gibt.
                            wischen={s && !(busyId === o.id || sammelLaeuft) ? [{ text: s.text, name: `${s.text}: ${name}`, onClick: () => schrittEinzeln(o) }] : undefined}
                          >
                            {inhalt(o)}
                          </Arbeitszeile>
                        );
                      })}
                    </ul>
                    <MehrAnzeigen
                      anzahl={Math.max(0, g.anzahl - Math.min(zeigen, g.zeilen.length))}
                      onClick={() => setJeGruppe((j) => ({ ...j, [g.titel]: zeigen + JE_GRUPPE }))}
                    />
                  </div>
                );
              })}
              {/*
                KEINE ABFRAGE-GRENZE HIER: „Laufend“ kommt aus dem Arbeitsstand,
                der alles noch nicht Abgeholte holt. „und N weitere“ zeigt nur
                mehr je Gruppe.
              */}
              {ausgewaehlteMitSchritt.length > 0 && <div className="sammel-platz" aria-hidden="true" />}
            </div>
          ) : (
            <div>
              {wartendeZeilen.length > 0 && (
                <div className="retouren-annahme">
                  <Abschnitt titel="Wartet auf Annahme" anzahl={wartendeZeilen.length} />
                  <ul>
                    {wartendeZeilen.slice(0, jeGruppe.annahme ?? JE_GRUPPE).map((o) => {
                      const name = mitMenge(o);
                      return (
                        <Arbeitszeile
                          key={o.id}
                          name={name}
                          onOeffnen={() => setOffenId(o.id)}
                          schritt={{ text: 'Annehmen …', onClick: () => annahmeOeffnen(o) }}
                          wischen={[{ text: 'Annehmen …', name: `Annehmen …: ${name}`, onClick: () => annahmeOeffnen(o) }]}
                        >
                          {inhalt(o)}
                        </Arbeitszeile>
                      );
                    })}
                  </ul>
                  <MehrAnzeigen
                    anzahl={Math.max(0, wartendeZeilen.length - (jeGruppe.annahme ?? JE_GRUPPE))}
                    onClick={() => setJeGruppe((j) => ({ ...j, annahme: (j.annahme ?? JE_GRUPPE) + JE_GRUPPE }))}
                  />
                </div>
              )}
              {tagesGruppen.map((g) => (
                <div key={g.titel}>
                  <Abschnitt titel={g.titel} anzahl={g.zeilen.length} />
                  <List>
                    {g.zeilen.map((o) => (
                      /*
                        WIE IM LAUFENDEN (D3-P7): Material, rechts die Menge,
                        darunter Person und Baustelle, dann woher es kam. Der
                        Stand „Erledigt“ und „Retoure“ steht nicht an jeder
                        Zeile: das sagt der Bereich darüber. Vorher standen die
                        Marken hinter dem Namen und kürzten ihn („Thermostatventil
                        Heimeier Ecli“).
                      */
                      <ListRow
                        key={o.id}
                        onOeffnen={() => setOffenId(o.id)}
                        ausgewaehlt={offenId === o.id}
                        title={o.materialName}
                        subtitle={
                          <>
                            {wer(o)}
                            {/* Erledigt ist eine Eilzustellung keine Warnung mehr, nur noch eine Angabe. */}
                            {(o.isUrgent || beschaffungText(o)) && (
                              <span className="block"><Angaben teile={[o.isUrgent && 'Eil', beschaffungText(o)]} /></span>
                            )}
                            {notiz(o)}
                          </>
                        }
                        wert={mengeText(o)}
                        pfeil
                      />
                    ))}
                  </List>
                </div>
              ))}

              <MehrAnzeigen
                anzahl={Math.max(0, rows.length - wartendeZeilen.length - limit)}
                onClick={() => setLimit((n) => n + 50)}
              />

              {!suchbegriff && (
                <Nachladen
                  geladen={orders.length}
                  grenze={holgrenze}
                  onMehr={() => setHolgrenze((g) => g + ANFORDERUNGEN_JE_SEITE)}
                  einheit="Anforderungen"
                  sucheImBrowser={false}
                />
              )}
            </div>
          )}
        </Card>
      )}

      {/*
        DIE SAMMELLEISTE HINTER DER LISTE (E72, 09.11.2026): über der Liste
        eingeschoben, rückte sie beim ersten Haken ab dem Tablet die Zeilen
        um 96 px nach unten. Hier klebt sie unten im Bild (lot-material.css,
        `.anf-seite > .sammelleiste`) und am Handy fest über der unteren
        Leiste wie bisher — die Liste bleibt, wo sie war.
      */}
      {tab === 'aktiv' && (
        <Sammelleiste
          anzahl={ausgewaehlteMitSchritt.length}
          aktion={{ text: 'Alle: nächster Schritt', onClick: sammelStarten, laeuft: sammelLaeuft }}
          onAufheben={() => setGewaehlt([])}
        />
      )}

      {/*
        DAS SEITENFENSTER EINER ANFORDERUNG: Angaben, Notiz, Verlauf und ALLE
        Aktionen — der nächste Schritt, „Nicht auf Lager“, jeder andere Status
        (damit lässt sich eine versehentlich abgeschlossene Anforderung
        zurückholen) und das Löschen. Bis zum Umbau lagen Status und Löschen
        im „⋯“ der Zeile. Jede Aktion schliesst das Fenster zuerst, damit ihre
        Rückfrage nicht hinter ihm steht.
      */}
      <BottomSheet
        open={!!offen}
        onClose={() => setOffenId(null)}
        label="Anforderung"
        auchBreit
        titel={offen?.materialName ?? 'Anforderung'}
      >
        {offen && (
          <div className="space-y-5">
            <dl className="angaben">
              <div className="angabe">
                <dt>Menge</dt>
                <dd>{mengeText(offen)}</dd>
              </div>
              <div className="angabe">
                <dt>{offen.transactionType === 'return' ? 'Zurückgebracht von' : 'Angefordert von'}</dt>
                <dd>{offen.userName || '—'}{toMillis(offen.createdAt) ? ` am\u00a0${tagKurz(wienerTag(toMillis(offen.createdAt))).replace(' ', '\u00a0')}` : ''}</dd>
              </div>
              {offen.erfasstVonName && offen.erfasstVon !== offen.userId && (
                <div className="angabe">
                  <dt>Erfasst von</dt>
                  <dd>{offen.erfasstVonName}</dd>
                </div>
              )}
              <div className="angabe">
                <dt>Baustelle</dt>
                <dd className="nr">{offen.projectNumber || 'ohne Baustelle'}</dd>
              </div>
              <div className="angabe">
                <dt>Stand</dt>
                <dd>
                  {offen.transactionType === 'return'
                    ? (wartetAufAnnahme(offen) ? <Warnung>wartet auf Annahme</Warnung> : <Marke>Retoure</Marke>)
                    : <StatusBadge status={offen.status} />}
                  {offen.isUrgent && <> <Warnung stufe="dringend">Eil</Warnung></>}
                </dd>
              </div>
              {offen.gebrauchtBis && (
                <div className="angabe">
                  <dt>Gebraucht bis</dt>
                  <dd>{tagKurz(offen.gebrauchtBis)}</dd>
                </div>
              )}
              {offen.condition && (
                <div className="angabe">
                  <dt>Zustand</dt>
                  <dd>{CONDITION_LABEL[offen.condition] ?? offen.condition}</dd>
                </div>
              )}
              {offen.beschaffung && (
                <div className="angabe">
                  <dt>Beschaffung</dt>
                  {/* Hier der ganze Name des Großhändlers: in der Zeile ist er am Handy gekürzt (D3-10). */}
                  <dd>{beschaffungText(offen)}</dd>
                </div>
              )}
              {lieferung(offen, true) && (
                <div className="angabe">
                  <dt>Liefertermin</dt>
                  <dd>{lieferung(offen, true)}</dd>
                </div>
              )}
              {freiAngabe(offen) && (
                <div className="angabe">
                  <dt>Im Lager</dt>
                  <dd>{freiAngabe(offen)}</dd>
                </div>
              )}
            </dl>

            {offen.note && (
              <div>
                <p className="section-label">Notiz</p>
                <p className="text-fliess text-ink">{offen.note}</p>
              </div>
            )}

            <LotVerlauf name="Verlauf der Anforderung" punkte={verlaufVon(offen, haendlerName(offen.supplierId))} />

            {/*
              DIE KNÖPFE DES FENSTERS (U4, Durchsicht 15.11.2026): der nächste
              Schritt gefüllt, höchstens ein zweiter daneben, alles Weitere im
              ⋯ — auch die freie Statuswahl (D11: eine versehentlich
              abgeschlossene Anforderung lässt sich so zurückholen) und das
              Löschen als Unumkehrbares. Vorher standen bis zu fünf Knöpfe,
              eine Reihe Statusknöpfe und „Löschen“ untereinander.
            */}
            {(() => {
              const s = schrittFuer(offen);
              const schritt = s ? (
                <Button loading={busyId === offen.id} onClick={() => { setOffenId(null); schrittEinzeln(offen); }}>{s.text}</Button>
              ) : null;
              const annehmen = wartetAufAnnahme(offen) ? (
                <Button onClick={() => annahmeOeffnen(offen)}>Annehmen …</Button>
              ) : null;
              const zurueckgeben = offen.transactionType !== 'return' && offen.status === 'Erledigt' ? () => {
                setOffenId(null);
                setRetoureVorbelegt({
                  materialId: offen.materialId || null,
                  materialName: offen.materialName,
                  menge: offen.quantity,
                  baustelle: offen.projectNumber ?? '',
                  userId: offen.userId,
                });
                setRetoureOffen(true);
              } : null;
              const teilweise = s?.art === 'auslager' && busyId !== offen.id ? () => { setOffenId(null); teilFragen(offen, null); } : null;
              const haupt = annehmen ?? schritt;
              const aufDieListe = darfNichtAufLager(offen) && busyId !== offen.id ? () => { setOffenId(null); void fragEinkauf(offen); } : null;
              /*
                Die zweite Stelle: der häufigere Nebenweg, sonst bleibt sie leer.
                Reicht das Freie nicht, ist das die Einkaufsliste (D3-C7) — ein
                Teil aus dem Lager bleibt im ⋯, und „Aus Lager“ bietet ihn an.
              */
              const listeZuerst = !!aufDieListe && s?.art === 'auslager' && reichtNicht(offen);
              const zweit = listeZuerst
                ? <Button variant="secondary" onClick={aufDieListe}>Auf die Einkaufsliste</Button>
                : teilweise
                ? <Button variant="secondary" onClick={teilweise}>Teilweise aus Lager …</Button>
                : zurueckgeben && !haupt ? <Button variant="secondary" onClick={zurueckgeben}>Zurückgeben …</Button>
                // Bestellt und geliefert wird im Reiter „Einkauf“ — vorher stand hier nur ein ⋯, und niemand sagte, wo es weitergeht.
                : !haupt && offen.beschaffung === 'einkauf' && !offen.geliefertAm
                  ? <Button variant="secondary" onClick={() => { setOffenId(null); setTab('einkauf'); }}>Zum Einkauf</Button> : null;
              const weitere = [
                ...(annehmen && schritt && s ? [{ label: s.text, onSelect: () => { setOffenId(null); schrittEinzeln(offen); } }] : []),
                ...(zurueckgeben && haupt ? [{ label: 'Zurückgeben …', onSelect: zurueckgeben }] : []),
                ...(listeZuerst && teilweise ? [{ label: 'Teilweise aus Lager …', onSelect: teilweise }] : []),
                ...(aufDieListe && !listeZuerst ? [{ label: 'Nicht auf Lager – auf die Einkaufsliste', onSelect: aufDieListe }] : []),
                ...(eiligMoeglich(offen) && busyId !== offen.id ? [{
                  label: offen.isUrgent ? 'Nicht mehr eilig' : 'Als eilig markieren',
                  onSelect: () => {
                    const o = offen;
                    setOffenId(null);
                    void (async () => {
                      try {
                        await anforderungEiligSetzen(o.id, !o.isUrgent);
                        toast.success(o.isUrgent ? 'Nicht mehr eilig' : 'Als eilig markiert');
                      } catch (err) {
                        toast.error(grundAus(err, 'Das ließ sich nicht ändern.'));
                      }
                    })();
                  },
                }] : []),
                ...(offen.transactionType !== 'return' && busyId !== offen.id
                  ? ORDER_STATUS_FLOW.filter((st) => st !== offen.status).map((st) => ({
                    label: `Auf „${st}“ setzen`,
                    onSelect: () => {
                      setOffenId(null);
                      if (st === 'Erledigt') setToComplete(offen);
                      else void setStatus(offen, st);
                    },
                  }))
                  : []),
                {
                  // Derselbe Name wie die Rückfrage danach (E72, 09.11.2026).
                  label: offen.transactionType === 'return' ? 'Retoure löschen …' : 'Anforderung löschen …',
                  danger: true,
                  onSelect: () => { setOffenId(null); setToDelete(offen); },
                },
              ];
              return <Fensteraktionen about={`Anforderung ${offen.materialName}`} haupt={haupt} zweit={zweit} weitere={weitere} />;
            })()}
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!einkaufFragen}
        title="Auf die Einkaufsliste?"
        confirmLabel="Auf die Liste"
        confirmTone="primary"
        message={
          einkaufFragen
            ? `„${einkaufFragen.o.materialName}“ (${mengeText(einkaufFragen.o)}) ist nicht im Lager und wird beim Großhändler bestellt.${
              einkaufFragen.o.beschaffung === 'lager' ? ' Die Zusage aus dem Lager fällt weg.' : ''}`
            : ''
        }
        onCancel={() => setEinkaufFragen(null)}
        onConfirm={async () => {
          const f = einkaufFragen;
          setEinkaufFragen(null);
          if (!f) return;
          try {
            // Schon aus dem Lager zugesagt: nur auf genau diesem Stand (und unverbucht) umstellen.
            const getan = f.o.beschaffung === 'lager'
              ? await aufEinkaufsliste(f.o.id, f.bei || null, f.o.status, 'lager')
              : await aufEinkaufsliste(f.o.id, f.bei || null, f.o.status);
            if (!getan) {
              veraltet();
              return;
            }
            void postenNeuLaden();
            fehlerWeg(f.o.id);
            toast.success('Auf der Einkaufsliste', { label: 'Zum Einkauf', onClick: () => setTab('einkauf') });
          } catch (err) {
            toast.error(grundAus(err, 'Das konnte nicht gespeichert werden.'));
          }
        }}
      >
        {einkaufFragen && (
          <SelectField
            id="einkauf-bei"
            label="Großhändler"
            value={einkaufFragen.bei}
            onChange={(e) => setEinkaufFragen({ ...einkaufFragen, bei: e.target.value })}
          >
            <option value="">— später zuordnen —</option>
            {grosshaendler.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </SelectField>
        )}
        {einkaufFragen && (
          <VorschlagGrund materialId={einkaufFragen.o.materialId} gewaehlt={einkaufFragen.bei} zeigen={grundZeigen} />
        )}
      </ConfirmDialog>

      {/*
        DIE ANNAHME IM LAGER (M7): erst sie schreibt „neu“ gut — mit der
        Menge, die wirklich ankam, und dem Zustand, den das Lager am Regal
        sieht. Kam nichts an, wird die Retoure gelöscht (nichts war gebucht).
      */}
      <ConfirmDialog
        open={!!annahme}
        title="Retoure annehmen?"
        confirmLabel="Annehmen"
        confirmTone="primary"
        message={annahme
          ? `${annahme.o.userName ?? 'Gemeldet'}: „${annahme.o.materialName}“ (${mengeText(annahme.o)})${annahme.o.projectNumber ? ` von ${annahme.o.projectNumber}` : ''}. `
            + 'Gutgeschrieben wird nur Neues. Kam nichts an, statt dessen die Retoure löschen.'
          : ''}
        gesperrt={!annahme || teilwahl(annahme.menge, annahme.o.quantity).art === 'fehler'}
        onCancel={() => setAnnahme(null)}
        onConfirm={async () => {
          const f = annahme;
          setAnnahme(null);
          if (!f) return;
          const w = teilwahl(f.menge, f.o.quantity);
          if (w.art === 'fehler') return;
          try {
            const ok = await retoureAnnehmen(f.o.id, w.art === 'teil' ? w.menge : undefined, f.zustand);
            if (!ok) {
              veraltet();
              return;
            }
            setLagerStand((n) => n + 1);
            toast.success(f.zustand === 'neu' ? 'Retoure angenommen — gutgeschrieben' : 'Retoure angenommen');
          } catch (err) {
            toast.error(grundAus(err, 'Die Retoure konnte nicht angenommen werden.'));
          }
        }}
      >
        {annahme && (
          <div className="space-y-3">
            <TeilmengeFeld
              id="annahme-menge"
              label="Angekommen"
              wert={annahme.menge}
              angefordert={annahme.o.quantity}
              rest="ist nicht angekommen und wird nicht gutgeschrieben"
              onChange={(menge) => setAnnahme({ ...annahme, menge })}
            />
            <SelectField
              id="annahme-zustand"
              label="Zustand"
              value={annahme.zustand}
              onChange={(e) => setAnnahme({ ...annahme, zustand: e.target.value as 'neu' | 'gebraucht' | 'defekt' })}
            >
              <option value="neu">Neu / originalverpackt — wird gutgeschrieben</option>
              <option value="gebraucht">Gebraucht — nur erfasst</option>
              <option value="defekt">Defekt — nur erfasst</option>
            </SelectField>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!teilAusLager}
        title="Teilweise aus dem Lager?"
        confirmLabel="Aus dem Lager"
        confirmTone="primary"
        message={
          teilAusLager
            ? `„${teilAusLager.o.materialName}“ (${mengeText(teilAusLager.o)}): was im Regal liegt, wird abholbereit — der Rest bleibt eine eigene Anforderung.`
            : ''
        }
        gesperrt={!teilAusLager || teilAusLager.menge.trim() === '' || teilwahl(teilAusLager.menge, teilAusLager.o.quantity).art === 'fehler'}
        onCancel={() => setTeilAusLager(null)}
        onConfirm={teilAusLagerBuchen}
      >
        {teilAusLager && (
          <div className="space-y-3">
            {teilAusLager.grund && <p className="text-fliess">{teilAusLager.grund}</p>}
            <TeilmengeFeld
              id="teil-aus-lager"
              label="Aus dem Lager"
              wert={teilAusLager.menge}
              angefordert={teilAusLager.o.quantity}
              rest={teilAusLager.rest === 'einkauf' ? 'geht auf die Einkaufsliste' : 'bleibt offen'}
              onChange={(menge) => setTeilAusLager({ ...teilAusLager, menge })}
            />
            <SelectField
              id="teil-rest"
              label="Der Rest"
              value={teilAusLager.rest}
              onChange={(e) => setTeilAusLager({ ...teilAusLager, rest: e.target.value as 'offen' | 'einkauf' })}
            >
              <option value="einkauf">auf die Einkaufsliste</option>
              <option value="offen">offen lassen</option>
            </SelectField>
            {teilAusLager.rest === 'einkauf' && (
              <SelectField
                id="teil-bei"
                label="Großhändler"
                value={teilAusLager.bei}
                onChange={(e) => setTeilAusLager({ ...teilAusLager, bei: e.target.value })}
              >
                <option value="">— später zuordnen —</option>
                {grosshaendler.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </SelectField>
            )}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!toComplete}
        title="Anforderung abschließen?"
        confirmLabel="Abschließen"
        confirmTone="primary"
        message={
          toComplete
            ? abschlussText(abholTeil(toComplete, abholMenge), herkunftFragen(toComplete) ? abholHerkunft : undefined)
            : ''
        }
        gesperrt={!!toComplete && toComplete.transactionType !== 'return' && (teilwahl(abholMenge, toComplete.quantity).art === 'fehler' || abholFrage.gesperrt)}
        onCancel={() => setToComplete(null)}
        onConfirm={async () => {
          if (toComplete) {
            /*
              Nur eine abweichende Wahl geht mit: ohne sie nimmt die Datenbank
              den Ort, an den geliefert wurde, sonst das Hauptlager — derselbe
              Aufruf wie vor den Lagerorten. Das Hauptlager ausdrücklich, wenn
              die Ware woanders hin geliefert war.
            */
            const vorgabe = toComplete.lagerortId ?? HAUPTLAGER;
            const ort = abholOrt === vorgabe
              ? null
              : abholOrt || lo.orte.find((o) => o.art === 'haupt')?.id || null;
            const teil = toComplete.transactionType === 'return' ? null : teilwahl(abholMenge, toComplete.quantity);
            const vomHaendler = herkunftFragen(toComplete) && abholHerkunft === 'haendler';
            await setStatus(toComplete, 'Erledigt', false, vomHaendler ? null : ort,
              teil?.art === 'teil' ? teil.menge : undefined, vomHaendler ? 'haendler' : undefined, abholFrage.mengeArtikel);
          }
          setToComplete(null);
        }}
      >
        {toComplete && herkunftFragen(toComplete) && (
          <SelectField
            id="abschluss-herkunft"
            label="Woher kam das Material?"
            value={abholHerkunft}
            onChange={(e) => setAbholHerkunft(e.target.value as 'lager' | 'haendler')}
          >
            <option value="lager">Aus dem Lager genommen — bucht vom Bestand ab</option>
            <option value="haendler">Beim Händler mitgenommen — der Bestand bleibt</option>
          </SelectField>
        )}
        {toComplete && toComplete.transactionType !== 'return' && !toComplete.processed && (
          <TeilmengeFeld
            id="abschluss-menge"
            label="Abgeholt"
            wert={abholMenge}
            angefordert={toComplete.quantity}
            rest="bleibt als eigene Anforderung im selben Stand liegen"
            onChange={setAbholMenge}
          />
        )}
        {toComplete && <AbholFrageFeld id="abschluss-artikelmenge" o={toComplete} stand={abholFrage} />}
        {toComplete && toComplete.transactionType !== 'return' && weitere.length > 0 && (
          <OrtWahl id="abholen-ort" label="Woher" alle={lo.orte} wahl={weitere} wert={abholOrt} onChange={setAbholOrt} />
        )}
      </ConfirmDialog>

      {/*
        ABHOLBEREIT TROTZ FEHLBESTAND (Runde 7, R7-M2). „Status von Hand“
        ging an der Lagerprüfung vorbei; jetzt prüft die Datenbank wie bei
        „Aus Lager“. Wer trotzdem will — etwa weil die Ware schon im Bus
        liegt —, sieht vorher die Zahlen und bestätigt in Rot: der Monteur
        bekommt die Meldung, und das Lager zeigt danach den Fehlbestand. Die
        Übersteuerung steht im Verlauf der Anforderung.
      */}
      <ConfirmDialog
        open={!!fehlbestand}
        title="Trotz Fehlbestand abholbereit?"
        confirmLabel="Trotzdem abholbereit"
        message={
          fehlbestand
            ? `Für „${fehlbestand.o.materialName}“ ist im Lager nicht genug frei. „Abholbereit“ meldet dem Monteur, dass er die Ware holen kann, und das Lager zeigt danach einen Fehlbestand. Die Übersteuerung steht im Verlauf der Anforderung. Sonst: „Nicht auf Lager“ setzt sie auf die Einkaufsliste.`
            : ''
        }
        onCancel={() => setFehlbestand(null)}
        onConfirm={async () => {
          const f = fehlbestand;
          setFehlbestand(null);
          if (f) await setStatus(f.o, 'Abholbereit', true);
        }}
      >
        {fehlbestand && (
          <dl className="angaben">
            {(
              [
                ['Im Regal', fehlbestand.stand.bestand],
                ['Schon zugesagt', fehlbestand.stand.zugesagt],
                ['Frei', Math.max(fehlbestand.stand.frei, 0)],
                ['Angefordert', fehlbestand.stand.angefordert],
              ] as const
            ).map(([wort, zahl]) => (
              <div className="angabe" key={wort}>
                <dt>{wort}</dt>
                <dd className="nr">{fmtMenge(zahl)} {fehlbestand.stand.einheit}</dd>
              </div>
            ))}
          </dl>
        )}
      </ConfirmDialog>

      {/*
        DIE RÜCKFRAGE DER SAMMELAKTION. Sie nennt jede Abholung mit demselben
        Satz wie die Rückfrage der Einzelaktion — nicht strenger, aber auch
        nicht lockerer: was vom Bestand abgezogen wird, steht da.
      */}
      <ConfirmDialog
        open={!!sammelFrage}
        title={
          sammelFrage && sammelFrage.length === 1
            ? '1 Anforderung weiterschalten?'
            : `${sammelFrage?.length ?? 0} Anforderungen weiterschalten?`
        }
        confirmLabel="Weiterschalten"
        confirmTone="primary"
        message={(() => {
          const ausLagerZahl = (sammelFrage ?? []).filter((o) => schrittFuer(o)?.art === 'auslager').length;
          return ausLagerZahl > 0
            ? `${ausLagerZahl === 1 ? '1 Anforderung wird' : `${ausLagerZahl} Anforderungen werden`} aus dem Lager abholbereit. Abgeholt und abgeschlossen werden:`
            : 'Abgeholt und abgeschlossen werden:';
        })()}
        onCancel={() => setSammelFrage(null)}
        onConfirm={async () => {
          const liste = sammelFrage;
          setSammelFrage(null);
          if (liste) await sammelAusfuehren(liste);
        }}
      >
        <ul className="space-y-2 text-fliess">
          {(sammelFrage ?? [])
            .filter((o) => schrittFuer(o)?.art === 'abholung')
            .map((o) => (
              <li key={o.id}>{abschlussText(o)}</li>
            ))}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!toDelete}
        title={toDelete?.transactionType === 'return' ? 'Retoure löschen?' : 'Anforderung löschen?'}
        message={toDelete ? loeschText(toDelete, loeschStand) : ''}
        gesperrt={loeschStand?.art !== 'moeglich'}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (toDelete && loeschStand?.art === 'moeglich') {
            const r = await anforderungLoeschen(toDelete.id, loeschStand.erwartet);
            if (r.art === 'abgewiesen') throw new Error(r.grund);
            if (r.art !== 'geloescht') {
              setToDelete(null);
              veraltet();
              return;
            }
            // Auch das Löschen nimmt einen offenen Posten weg.
            void postenNeuLaden();
            setGewaehlt((alt) => alt.filter((x) => x !== toDelete.id));
            const was = toDelete.transactionType === 'return' ? 'Retoure gelöscht' : 'Anforderung gelöscht';
            toast.success(r.gegenbuchung.length > 0 ? `${was} — der Bestand ist zurückgebucht` : was);
          }
          setToDelete(null);
        }}
      />

      <RetoureFenster
        offen={retoureOffen}
        onClose={() => {
          setRetoureOffen(false);
          setRetoureVorbelegt(null);
        }}
        vorbelegt={retoureVorbelegt}
        companyId={user.companyId}
        user={user}
        personen={belegschaft ?? []}
        personenFehler={belegschaftFehler}
      />
    </div>
  );
}
