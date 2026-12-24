import { istAn } from '@/lib/module';
import { RechnungsAntwortUnklar } from '@/lib/rechnungsAntwort';
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { nachtzeitVon } from '@/lib/lohnregeln';
import {
  subscribeRecentInvoiceKoepfe,
  listInvoicesInRange,
  listUnpaidInvoiceKoepfe,
  nextInvoiceNumber,
  isInvoiceNumberTaken,
  invoiceSeqOf,
  rechnungAusstellen,
  listInvoicesForProject,
  updateInvoiceStatus,
  cancelInvoice,
  reactivateInvoice,
  stornorechnungAusstellen,
  schlussrechnungenOhneAbzug,
  type SchlussOhneAbzug,
  mahnungFesthalten,
  listMahnungenZurRechnung,
  sucheRechnungen,
  scheineUnverrechnetJeBaustelle,
  type UnverrechneteBaustelle,
  RECHNUNG_TREFFER,
  listInvoicesByIds,
  rechnungVersuchKlaeren,
  rechnungsnummernVorZeitraum,
  rechnungErsetzen,
} from '@/lib/db/invoices';
import { offenenVersuchLesen, offenenVersuchMerken, offenenVersuchVergessen, type OffenerVersuch } from './offenerVersuch';
import { leistungsnachweisZeilen } from './leistungsnachweis';
import {
  listZahlungen, listZahlungenImZeitraum, createZahlung, createZahlungAufgeteilt, createZahlungMitSkonto, deleteZahlung,
  guthabenUmbuchen,
} from '@/lib/db/zahlungen';
import { istUeberfaellig, mahnbar, offenerRuecklass, ruecklassFaelligAm, zahlstand } from './zahlstand';
import { haftruecklassBisVorschlag, RUECKLASS_NAME, ruecklassArtFuer, ruecklassBetrag } from './ruecklass';
import { skontoZumAusgleich, zugesagterSkonto } from './skonto';
import { betriebsKonditionen, konditionenAbweichungen, zahlungsbedingungen } from './konditionen';
import { listActiveProjects, listProjectsByNumbers } from '@/lib/db/projects';
import { kundenNachNamen, updateCustomer } from '@/lib/db/customers';
import { useKundenFuer } from '@/features/customers/useKundenFuer';
import { buildInvoiceCsv, invoiceCsvFilename } from './buchhaltungExport';
import { buildBmdCsv, bmdCsvFilename, buildBmdZahlungenCsv, bmdZahlungenFilename, type Abgezogene } from './bmdExport';
import { buchungskonten, type Buchungskonto } from '@/lib/db/konten';
import { downloadCsv } from '@/features/accounting/export';
import { listEntriesForProjects, unverrechneteStunden, type OffeneStunden } from '@/lib/db/timeEntries';
import { listWorkSheetsForProject } from '@/lib/db/workSheets';
import { katalogNachIds, katalogNachNamen } from '@/lib/db/materials';
import { belegFirma } from '@/lib/db/aussteller';
import { leistungszeitraum, verrechneteScheine } from './materialPositionen';
import { alsPosition, ausgabenVerknuepfung, materialAbgleich, type Ausgabe, type MaterialVorschlag } from './ausgegebenesMaterial';
import {
  nachgetrageneScheine, offeneEntwuerfe, schonOhneScheinVerrechnet,
  type NachgetragenerSchein, type OffenerEntwurf, type SchonOhneSchein,
} from './scheinHinweise';
import { satzName } from '@/lib/einstufung';
import { ausgegebenesMaterial } from '@/lib/db/materialOrders';
import {
  darfMahnen,
  naechsteStufe,
  TEXTE,
  FRIST_TAGE,
  verzugszinsen,
  zinssatzText,
  mahnforderungRechnen,
  mahnkosten,
  type Mahnstufe,
} from './mahnung';
import { postenNeuLaden } from '@/app/offenePosten';
import { mahnlauf } from './mahnlauf';
import {
  unverrechnetZeilen,
  mitErsatz,
  unverrechneteStundenZeilen,
  inAbgerechnetemZeitraum,
  nichtVerrechnetJeBaustelle,
  auffaellige,
  AUFFAELLIG_AB_TAGEN,
} from '@/features/worksheets/unverrechnet';
import { geltenderSatz, pruefeReverseCharge } from './reverseCharge';
import { istUnternehmerKunde, uidFehler, uidNormalisieren } from '@/lib/uid';
import { pruefeEmpfaengerUid } from './empfaengerUid';
import {
  assembleInvoice, offeneBelegDaten, recalc, stichtagAbweichung, zeitbuchungenMinuten, INVOICE_DEFAULTS,
  type AssembledInvoice,
} from './assemble';
import {
  abziehbar, alsVorrechnung, gueltigeSchlussrechnung, leistungAusVorrechnungen, mitAbzug, nachSchlussrechnungText, nachSteuer, pflichtAbzug,
  schlussNachStorno, stornoText, teilrechnungenText,
} from './vorrechnungen';
import { scheinAbgleich } from './scheinAbgleich';
import { einheitspreisVorschau, leistungNachAngebot, pauschalAngebot, pauschaleVerrechnetMit, pauschalVorschau } from './pauschale';
import {
  ohneWartungskennung, wartungAlsVorschauzeile, wartungenDerPositionen, wartungsKennung, wartungsVorschlaege,
  type WartungVorschlag,
} from './wartungPosition';
import { anschriftZerlegen } from './ebinterface';
import { wartungenDerBaustelle } from '@/lib/db/wartungen';
import { ANZAHLUNG_PROZENT_VORGABE, anteilFehler, anzahlungVorschau } from './anzahlung';
import { listAngenommeneFuerProjekt } from '@/lib/db/quotes';
import { listBasiszinssaetze, type ZentralerBasiszinssatz } from '@/lib/db/basiszins';
import { discountLabel, istPreiszeile, positionsRabattText, type InvoicePosition } from './totals';
import { todayStr, localDateStr, fmtDauer, tageWort } from '@/lib/time';
import type { WithId } from '@/lib/db/core';
import type { Invoice, LeistungsnachweisZeile, Mahnung, Project, RechnungsArt, RechnungsKopf, TimeEntry, WorkSheet, Zahlungseingang } from '@/types';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Metric, { MetricRow } from '@/components/Metric';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import WachsendesTextfeld from '@/components/WachsendesTextfeld';
import StatusBadge from '@/components/StatusBadge';
import { Marke, Warnung } from '@/components/Badge';
import RechnungDetail, { type MahnungZeile, type RechnungAktion } from './RechnungDetail';
import { mitBeleg } from './mitBeleg';
/*
  Die E-Rechnung bleibt fest eingebunden: sie teilt sich `ebinterface.ts` mit
  dieser Ansicht. Nachgeladen bände ihr Baustein den der Ansicht ein und
  holte beim Öffnen 131,2 KB — gespart wäre nichts (gemessen).
*/
import EbInterfaceDialog from './EbInterfaceDialog';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import { mahnungPdfBlob, mahnungPdfLaden, rechnungPdfBlob, rechnungPdfLaden } from './belegeLaden';
/*
  SELTEN GEÖFFNETE FENSTER KOMMEN ERST BEIM ERSTEN ÖFFNEN (Nacharbeit
  15.11.2026). Die Rechnungsansicht lag mit 134,4 KB knapp unter der Grenze
  des Leistungswächters (135 KB je Ansicht, L11). Mail und Bankgarantie
  braucht man selten; sie laden beim ersten Öffnen nach und bleiben danach
  geladen (Schließen mit Bewegung wie bisher). Gemessen: 129,3 KB.
*/
const BelegMailDialog = lazy(() => import('@/features/belegMail/BelegMailDialog'));
const BankgarantieDialog = lazy(() => import('./BankgarantieDialog'));
import {
  anzahlText,
  BEREICHE,
  FILTERSTATI,
  GekuerzteListe,
  imArbeitsstand,
  rechnungsGruppen,
  RechnungsGruppe,
  type RechnungsFilter,
} from './RechnungsListe';
import ZahlFeld, { ZahlWertFeld, ZahlZelle } from '@/components/ZahlFeld';
import { leseZahl, preisAlsText, unlesbareZahlIn, zahlAlsText, zahlOder } from '@/lib/zahl';
import { letzteMahnforderung, mahnkostenVorschlag } from './mahnung';
import PageHeader from '@/components/PageHeader';
import RechnungenMenue from './RechnungenMenue';
import { Masslinie } from '@/components/Planlinie';
import { praefixeVon } from '@/lib/praefixe';
import { darfKundenPflegen, isGF, isTopLevel } from '@/lib/permissions';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import Hinweiszeile from '@/components/Hinweiszeile';
import { Listenleiste, Segmente, WeitereAngaben } from '@/components/LotBausteine';
import { InputField, SelectField, CheckboxField, FormGrid } from '@/components/Field';
import BaustellenSelect from '@/components/BaustellenSelect';
import InfoHint from '@/components/InfoHint';
import { useToast } from '@/components/Toast';
import { useAdressSuche } from '@/lib/useAdressSuche';
import { ErrorState, EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT } from '@/lib/datum';
import { cent, euro } from '@/lib/betrag';
import { fmtMenge } from '@/lib/belegLayout';
import { ibanFehler } from '@shared/iban';
import { stornoBelegTag } from './stornoBelegTag';
import { empfaengerFehler, kundenartFehlt } from './empfaenger';
import { firmenbuchFehlt } from '@/lib/firmenbuch';
import { firmaSperrtRechnung } from './firmaSperre';
import Adressfilter from '@/components/Adressfilter';
import { RECHNUNGS_SICHTEN, bekannt, type RechnungsSicht } from '@/features/dashboard/start/ziele';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import Schalter from '@/components/Schalter';
import { arbeitOffenLesen, arbeitOffenMerken, zeigeAusAdresse, type ArbeitsKarte } from './arbeitKlappe';

/** Rechnungen: aus Baustelle erzeugen, Zahlung verfolgen, stornieren. */
/** Wie viele Rechnungen die Liste zunaechst zeigt. */
const RECHNUNGEN_JE_SEITE = 50;

/** Was eine Sicht aus der Adresse zeigt (Startseite, Nachtest 01.10.2026). */
const SICHT_TITEL: Record<RechnungsSicht, string> = {
  'mahnung-faellig': 'Mahnung fällig',
  'bezahlt-heute': 'Heute bezahlt',
  'bezahlt-monat': 'Im laufenden Monat bezahlt',
};

/** Die Überschrift der Liste je Ansicht. */
const LISTEN_TITEL: Record<string, string> = {
  offen: 'Offene Rechnungen',
  erledigt: 'Erledigte Rechnungen',
  alle: 'Alle Rechnungen',
};

/** „A“, „A und B“, „A, B und C“ — `Intl.ListFormat` steht nicht in der Zielfassung ES2020. */
function aufzaehlung(teile: string[]): string {
  return teile.length < 2 ? teile.join('') : `${teile.slice(0, -1).join(', ')} und ${teile[teile.length - 1]}`;
}

export default function InvoicesView() {
  const { user, company, einblick } = useAuth();
  const navigate = useNavigate();
  /*
    DIE PROJEKTLEITUNG LIEST NUR (Freigabe „Rechnungen seiner Baustellen
    lesen“, M38; Runde 3, Selbst prüfen). Sie kommt nur mit der Freigabe
    hierher, und die Datenbank zeigt ihr nur die Rechnungen ihrer Baustellen.
    Anlegen, Zahlung, Mahnen, Storno und Export standen trotzdem da und
    scheiterten erst beim Schreiben; „nicht verrechnete Leistung“ hätte ohne
    Zugriff auf die Abdeckung jeden Schein als offen gemeldet. Deshalb sieht
    sie die Liste, die Kennzahlen ihrer Rechnungen, Ansicht und PDF — sonst
    nichts.
  */
  const nurLesen = user?.role === 'Projektleiter';
  // Die Vorsätze des Betriebs — `RE-` stand hier bisher fest im Code.
  const vorsaetze = praefixeVon(company);
  const toast = useToast();
  const [invoices, setInvoices] = useState<WithId<RechnungsKopf>[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /*
    EIN HINWEIS IST KEIN FEHLER (Testbericht Runde 7, R7-G2): „Die Pauschale
    ist schon verrechnet“ oder „es gibt schon die Schlussrechnung“ standen
    unter „Das hat nicht geklappt“ — dabei ging nichts schief, es gibt nur
    nichts zusammenzustellen.
  */
  const [hinweis, setHinweis] = useState<string | null>(null);
  /** Ein Nebenladevorgang ist ausgefallen — die Rechnungsliste steht trotzdem. */
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  /**
   * Der zentral gepflegte Basiszinssatz (seit 05.10.2026). Kommt er nicht,
   * rechnet die Mahnung mit dem eigenen Verlauf des Betriebs wie bisher.
   */
  const [zentralerBasiszins, setZentralerBasiszins] = useState<ZentralerBasiszinssatz[]>([]);
  useEffect(() => {
    let weg = false;
    listBasiszinssaetze().then((l) => { if (!weg) setZentralerBasiszins(l); }, () => undefined);
    return () => { weg = true; };
  }, []);
  /**
   * Stammt die Vorschau aus der Pauschale? `null`: nein; `''`: ja, aber ohne
   * angenommenes Angebot; sonst Nummer und Betrag des Angebots.
   */
  const [pauschalAus, setPauschalAus] = useState<string | null>(null);
  /** Stammt die Vorschau aus einer Einheitspreis-Baustelle (M16)? Dann gilt der Hinweis zum Aufmaß. */
  const [nachAufmass, setNachAufmass] = useState(false);
  /** Anteil vom angenommenen Angebot für eine Anzahlung (M20). */
  const [anzahlungProzent, setAnzahlungProzent] = useState<number | null>(ANZAHLUNG_PROZENT_VORGABE);
  /** Die letzte Anzahlung entstand ohne angenommenes Angebot — Betrag von Hand. */
  const [anzahlungOhneAngebot, setAnzahlungOhneAngebot] = useState(false);
  /*
    DIE UNVERRECHNETEN SCHEINE DES BETRIEBS (P3) — über alle, je Baustelle
    der älteste mit der Zahl (L22): die Karte zeigt eine Zeile je Baustelle,
    mehr braucht sie nicht. Einmal geladen, nicht abonniert: die Antwort
    ändert sich im Takt von Tagen, nicht von Sekunden. `null`: noch nicht da.
  */
  const [unverrechnetDB, setUnverrechnetDB] = useState<UnverrechneteBaustelle[] | null>(null);
  const [abdeckungFehler, setAbdeckungFehler] = useState(false);
  /*
    DIE SCHEINE DER BAUSTELLE IN DER VORSCHAU, für den Abgleich der Stunden
    (`scheinAbgleich`) — samt der Frage, welche davon noch offen sind. Vorher
    nahm der Abgleich die 60 jüngsten Scheine des Betriebs; ein älterer
    offener Schein der Baustelle fehlte darin (P3).
  */
  const [vorschauScheine, setVorschauScheine] = useState<{
    projectNumber: string; scheine: WithId<WorkSheet>[]; offen: Set<string>;
  } | null>(null);
  /*
    UNVERRECHNETE STUNDEN DER REGIEBAUSTELLEN (23.10.2026) — die zweite
    Hälfte von „nicht verrechnet“: gebuchte Zeit ohne Schein fiel bisher
    nirgends auf. `null`: noch nicht da. Neu geholt nach jeder angelegten oder
    stornierten Rechnung (`stundenStand`), denn genau die ändern die Antwort.
  */
  const [offeneStunden, setOffeneStunden] = useState<OffeneStunden[] | null>(null);
  const [stundenFehler, setStundenFehler] = useState(false);
  const [stundenStand, setStundenStand] = useState(0);
  /*
    DIE OFFENEN FORDERUNGEN, EIGENS GEHOLT — nicht aus der Liste darüber.

    Der Mahnlauf und die unverrechnete Leistung liefen bisher über die
    Arbeitsliste, und die schneidet nach Anlagedatum ab. Damit sahen sie
    ausgerechnet die Forderungen NICHT, die am längsten offen sind: die
    ältesten fallen als erste heraus. Eine Mahnliste, die die älteste
    Forderung übersieht, ist schlimmer als keine.
  */
  const [offeneRechnungen, setOffeneRechnungen] = useState<WithId<RechnungsKopf>[]>([]);
  /** Kamen die offenen Forderungen nicht? Dann darf keine Karte so tun, als wüsste sie Bescheid. */
  const [forderungenFehler, setForderungenFehler] = useState(false);
  /*
    Kam die Liste der jüngsten Rechnungen nicht? Eigens, weil `error` auch
    Fehler des Formulars trägt — die sagen nichts über die Grundlage der
    Kennzahlen (V10, 13.11.2026).
  */
  const [listeFehler, setListeFehler] = useState(false);
  /*
    SIND DIE GRUNDLAGEN DA? (Analyse 10.10.2026) Bis hierher rechneten
    Kennzahlen und Karten aus leeren Listen, solange diese noch luden:
    „€ 0,00 offen“, dann eine Teilsumme, dann die richtige; und Mahnlauf und
    „nicht verrechnete Leistung“ schoben sich nachträglich über die Liste.
    Jede Abfrage meldet hier, dass sie fertig ist — mit Antwort ODER Fehler.
  */
  const [offeneGeladen, setOffeneGeladen] = useState(false);
  const [scheineFertig, setScheineFertig] = useState(false);
  /*
    DER MAHNLAUF FOLGT DEM BESTAND (11.10.2026). Die offenen Forderungen
    wurden einmal beim Öffnen geladen und nie wieder. Nach einer
    Zahlungserinnerung stand die Rechnung im Mahnlauf weiter mit „Mahnen“,
    und ein zweiter Klick hielt dieselbe Stufe noch einmal fest (gemessen am
    lokalen Stack); eine inzwischen bezahlte Rechnung blieb dort ebenso
    stehen. Jetzt lädt die Liste nach, sobald sich an einer Rechnung etwas
    tut — hier oder auf einem anderen Gerät.

    ZUSAMMENGEFASST, NICHT GESTAPELT: beim Öffnen stellt die Seite selbst
    überfällige Rechnungen um, und jede Umstellung ist eine Meldung. Es läuft
    höchstens eine Nachladung, dazu eine danach für alles, was währenddessen
    kam. Es gilt die zuletzt GESTARTETE Abfrage, die geantwortet hat — käme
    das erste Laden nach einer Nachladung zurück, stünde sonst der ältere
    Stand da. Scheitert eine, bleibt der letzte Stand; vor jedem Beleg liest
    `mahnen` die Rechnung ohnehin frisch.
  */
  const offeneAbruf = useRef({ gestartet: 0, angewandt: 0, laeuft: false, nochmal: false });
  const offeneAnwenden = useCallback((nr: number, rows: WithId<RechnungsKopf>[]) => {
    if (nr <= offeneAbruf.current.angewandt) return;
    offeneAbruf.current.angewandt = nr;
    setOffeneRechnungen(rows);
    setForderungenFehler(false);
  }, []);
  const offeneNeuLaden = useCallback(() => {
    if (!user) return;
    const a = offeneAbruf.current;
    if (a.laeuft) {
      a.nochmal = true;
      return;
    }
    a.laeuft = true;
    void (async () => {
      do {
        a.nochmal = false;
        const nr = ++a.gestartet;
        try {
          offeneAnwenden(nr, await listUnpaidInvoiceKoepfe(user.companyId));
        } catch {
          // Bleibt der letzte Stand (siehe oben).
        }
      } while (a.nochmal);
      a.laeuft = false;
    })();
  }, [user, offeneAnwenden]);
  /*
    Der Export holt seinen Zeitraum SELBST. Vorher filterte er die geladene
    Liste nach Datum — ein Export für einen älteren Monat lieferte damit eine
    leere Datei, die wie ein Erfolg aussah.
  */
  const [exportZeilen, setExportZeilen] = useState<WithId<Invoice>[] | null>(null);
  /** Die Nummern des Jahres vor dem Zeitraum — für die Lückenprüfung an seiner Grenze (G8). */
  const [exportVorher, setExportVorher] = useState<string[]>([]);
  /**
   * Zahlungen des Zeitraums samt ihren Rechnungen — für den eigenen
   * Zahlungsstapel (Testbericht 30.09.2026, H7 vorgebaut). `null`: nicht
   * geladen; der Rechnungsstapel hängt nicht davon ab.
   */
  const [exportZahlungen, setExportZahlungen] = useState<{
    zahlungen: Zahlungseingang[];
    rechnungen: WithId<Invoice>[];
  } | null>(null);
  /** Schlussrechnungen ohne Abzug ihrer Anzahlung — geholt mit dem Zeitraum (K2). */
  const [ohneAbzug, setOhneAbzug] = useState<SchlussOhneAbzug[]>([]);
  /**
   * Art und Steuerbehandlung jeder abgezogenen Rechnung, die NICHT im
   * Zeitraum liegt — für den Buchungsstapel: nur eine Anzahlung wird
   * umgebucht, und zwar von dem Anzahlungskonto ihrer Steuerbehandlung.
   */
  const [exportVorArten, setExportVorArten] = useState<ReadonlyMap<string, Abgezogene>>(new Map());
  /*
    Der Kontenrahmen des Betriebs — ohne ihn gibt es keinen Buchungsstapel.
    Er wird einmal geladen und nicht abonniert: er ändert sich einmal beim
    Einrichten und danach so gut wie nie.
  */
  const [konten, setKonten] = useState<Buchungskonto[]>([]);
  const [exportLaeuft, setExportLaeuft] = useState(false);
  const exportAnfrage = useRef(0);
  const [exportFehler, setExportFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ausstellungLaeuft = useRef(false);
  /*
    DER VERSUCH, DESSEN ANTWORT NICHT ANKAM (G2). Solange er nicht geklärt
    ist, entsteht aus dieser Ansicht keine Rechnung — die Klärung läuft von
    selbst (sofort, bei wiederkehrendem Netz, alle 15 Sekunden) und überlebt
    das Neuladen (`offenerVersuch.ts`).
  */
  const [offenerVersuch, setOffenerVersuch] = useState<OffenerVersuch | null>(null);
  const erstellungUnklar = offenerVersuch !== null;
  const [klaerungLaeuft, setKlaerungLaeuft] = useState(false);
  const klaerungAktiv = useRef(false);
  const [pdfNachholen, setPdfNachholen] = useState<{ nummer: string; erneut: () => Promise<void>; geklaert?: boolean } | null>(null);
  const [pdfLaedt, setPdfLaedt] = useState(false);
  const [toCancel, setToCancel] = useState<WithId<Invoice> | null>(null);
  /*
    STORNIEREN UND NEU AUSSTELLEN (V6/F4). `ersetzenFrage` ist die Rückfrage
    nach dem Grund; `ersatz` die Rechnung, die die neue ersetzt — bis zum
    Ausstellen ist nichts storniert, `rechnung_ersetzen` tut beides in einem
    Zug. `ersatzNachweis` ist ihr festgehaltener Leistungsnachweis (G6).
  */
  const [ersetzenFrage, setErsetzenFrage] = useState<WithId<Invoice> | null>(null);
  const [ersetzenGrund, setErsetzenGrund] = useState('');
  const [ersatz, setErsatz] = useState<{ alt: WithId<Invoice>; grund: string } | null>(null);
  const [ersatzNachweis, setErsatzNachweis] = useState<LeistungsnachweisZeile[] | null>(null);
  /** Welcher Storno gerade aufgehoben werden soll — erst nach der Rückfrage. */
  const [aufheben, setAufheben] = useState<WithId<Invoice> | null>(null);
  /** Zu welchem Storno die Stornorechnung erst ausgestellt werden soll — nach der Rückfrage. */
  const [stornoBeleg, setStornoBeleg] = useState<WithId<Invoice> | null>(null);
  const [cancelNote, setCancelNote] = useState('');
  /*
    WAS DER STORNO AN EINER SCHLUSSRECHNUNG BERÜHRT (Testbericht Runde 6, M7).
    Der Dialog nannte nur die Zeiteinträge — dass eine spätere
    Schlussrechnung die Teilrechnung berücksichtigt oder die Anzahlung
    abzieht, stand nirgends. Geholt mit den Rechnungen der Baustelle, nicht
    aus der Liste: die Schlussrechnung kann älter sein als die geladenen.
  */
  const [stornoFolge, setStornoFolge] = useState<
    { fuer: string; folge: ReturnType<typeof schlussNachStorno<WithId<Invoice>>> } | { fuer: string; fehler: true } | null
  >(null);
  useEffect(() => {
    if (!toCancel || !user || (toCancel.art !== 'anzahlung' && toCancel.art !== 'teil')) {
      setStornoFolge(null);
      return;
    }
    let weg = false;
    const fuer = toCancel.id;
    setStornoFolge(null);
    listInvoicesForProject(user.companyId, toCancel.projectNumber)
      .then((r) => { if (!weg) setStornoFolge({ fuer, folge: schlussNachStorno(toCancel, r) }); })
      .catch(() => { if (!weg) setStornoFolge({ fuer, fehler: true }); });
    return () => { weg = true; };
  }, [toCancel, user]);
  /** Eine Schlussrechnung zieht die Rechnung ab — dann gibt es keinen Storno. */
  const stornoAbgezogen = !!toCancel && stornoFolge?.fuer === toCancel.id && 'folge' in stornoFolge && !!stornoFolge.folge?.abgezogen;
  /** Die Rechnungen der Baustelle sind noch unterwegs (nur Anzahlung und Teilrechnung werden geprüft). */
  const stornoPrueftNoch = !!toCancel && (toCancel.art === 'anzahlung' || toCancel.art === 'teil') && stornoFolge?.fuer !== toCancel.id;
  /*
    DER FILTER STEHT IN DER ADRESSE (Linie „Lot“, Regel 5) — so lässt sich
    eine Ansicht als Lesezeichen ablegen, und die Startseite verlinkt ihre
    Kachel „Überfällig" mit `?status=` hierher. Ohne das landete man in der
    vollen Liste und musste die Rechnungen, deren Summe man eben gesehen hat,
    selbst suchen. Nur bekannte Werte: ein Tippfehler in der Adresse filtert
    nicht auf „nichts", sondern zeigt die Standardansicht.

    STANDARD IST DER ARBEITSSTAND (Regel 4): was noch Geld bringt oder
    zurückgeht. Kommt ein Suchbegriff aus der Adresse — so verlinkt die
    Kundenakte eine bestimmte Rechnung —, gilt „Alle“: die gesuchte Rechnung
    ist oft längst bezahlt.
  */
  const [suchparameter, setSuchparameter] = useSearchParams();
  const sicht = bekannt(RECHNUNGS_SICHTEN, suchparameter.get('sicht'));
  const filter: RechnungsFilter = (() => {
    const status = suchparameter.get('status');
    if (status && (FILTERSTATI as readonly string[]).includes(status)) return status as RechnungsFilter;
    const ansicht = suchparameter.get('ansicht');
    if (BEREICHE.some((b) => b.wert === ansicht)) return ansicht as RechnungsFilter;
    return suchparameter.get('suche') ? 'alle' : 'offen';
  })();
  const filterSetzen = (f: RechnungsFilter) =>
    setSuchparameter(
      (alt) => {
        const neu = new URLSearchParams(alt);
        neu.delete('status');
        neu.delete('ansicht');
        neu.set((FILTERSTATI as readonly string[]).includes(f) ? 'status' : 'ansicht', f);
        return neu;
      },
      { replace: true },
    );
  /**
   * Die Ansicht vor dem Suchen, wenn die Suche sie auf „Alle“ gestellt hat.
   * Die Suche geht über alle Rechnungen; aus „Offen“ heraus fände sie eine
   * bezahlte nicht, und wer eine Nummer sucht, hielte sie für verschwunden.
   * Ist der Suchbegriff wieder leer, kehrt die Liste in den Arbeitsstand
   * zurück — wer zwischendurch selbst eine Ansicht wählt, behält seine.
   */
  const vorDerSuche = useRef<RechnungsFilter | null>(null);
  /*
    DER ZAHLUNGSDIALOG. Er hängt an EINER Rechnung und lädt deren Eingänge
    beim Öffnen — nicht beim Laden der Liste. Dreihundert Rechnungen mal ihre
    Zahlungen wären dreihundert Abfragen für eine Ansicht, die in den meisten
    Fällen niemand aufklappt.
  */
  const [zahlungFuer, setZahlungFuer] = useState<(Invoice & { id: string }) | null>(null);
  /** Rücklass durch Bankgarantie ablösen (seit 10.10.2026). */
  const [garantieFuer, setGarantieFuer] = useState<(Invoice & { id: string }) | null>(null);
  // Die E-Rechnung (ebInterface) — zur Rechnung oder zu ihrer Stornorechnung.
  const [eRechnungFuer, setERechnungFuer] = useState<{ inv: WithId<Invoice>; storno: boolean } | null>(null);
  // Einmal geöffnet, bleiben die nachgeladenen Fenster stehen — ihr Schließen läuft wie bisher.
  const garantieGeladen = useEinmal(!!garantieFuer);
  /** Die Rechnung, die gerade per Mail hinausgeht (F16). */
  const [mailFuer, setMailFuer] = useState<WithId<Invoice> | null>(null);
  /** Die gespeicherte Mahnung, die gerade per Mail hinausgeht — mit ihrer Rechnung (F16, Nacharbeit). */
  const [mahnMail, setMahnMail] = useState<{ inv: WithId<Invoice>; m: Mahnung } | null>(null);
  const [zahlungen, setZahlungen] = useState<WithId<Zahlungseingang>[] | null>(null);
  const [zDatum, setZDatum] = useState(todayStr());
  const [zBetrag, setZBetrag] = useState('');
  const [zArt, setZArt] = useState<Zahlungseingang['art']>('Überweisung');
  const [zSkonto, setZSkonto] = useState(false);
  const [zHinweis, setZHinweis] = useState('');
  /**
   * Eingang vom Kunden oder Rückzahlung an ihn (Testbericht 30.09.2026, M21).
   * Die Rückzahlung wird positiv eingetragen und negativ gebucht.
   */
  const [zRichtung, setZRichtung] = useState<'eingang' | 'rueckzahlung'>('eingang');
  const [zLoeschen, setZLoeschen] = useState<string | null>(null);
  /** Guthaben umbuchen (V7): die Zielrechnung und der Betrag. */
  const [umbuchungZiel, setUmbuchungZiel] = useState('');
  const [umbuchungBetrag, setUmbuchungBetrag] = useState('');
  const [umbuchungLaeuft, setUmbuchungLaeuft] = useState(false);
  /** Nach „Stornieren und neu ausstellen“: das Guthaben der alten gleich auf die neue umbuchen (V6 + V7). */
  const [umbuchungAngebot, setUmbuchungAngebot] = useState<{
    vonId: string; vonNummer: string; aufId: string; aufNummer: string; betrag: number;
  } | null>(null);
  const [zFehler, setZFehler] = useState<string | null>(null);
  /*
    MEHR ALS OFFEN — ERST NACH RÜCKFRAGE (Testbericht Runde 6, G26). 3.700 €
    auf eine Rechnung über 3.600 € wurden still gebucht, erst danach stand
    „Guthaben € 100,00“ da; ein Tippfehler (37.000) wäre genauso Guthaben
    geworden. Gemerkt wird der Betrag, für den die Rückfrage gilt: wer ihn
    danach ändert, wird neu gefragt.
  */
  const [zUeberschuss, setZUeberschuss] = useState<{ betrag: string; mehr: number } | null>(null);
  /*
    MAHNSPESEN UND ZINSEN (Durchsicht 09.11.2026). Zahlte der Kunde die
    Mahnung samt Spesen und Zinsen, wurde das Mehr zum Guthaben, und der
    Dialog schlug die Rückzahlung vor. Jetzt teilt er auf: der Rest auf die
    Rechnung, was darüber geht, bis zu dem, was die letzte Mahnung an Spesen
    und Zinsen gefordert hat, als eigener Eingang „Mahnkosten“. `null` beim
    Anteil heißt: der Vorschlag gilt.
  */
  const [zMahnforderung, setZMahnforderung] = useState(0);
  const [zMahnTeil, setZMahnTeil] = useState<string | null>(null);
  /*
    DIE SUCHE KANN AUS DER ADRESSE KOMMEN — die Kundenakte verlinkt eine
    Rechnung hierher, mit ihrer Nummer als Suchbegriff.
  */
  const [rechnungSuche, setRechnungSuche] = useState(() => suchparameter.get('suche') ?? '');
  /*
    „Nicht verrechnete Leistung“ und „Mahnlauf“ beginnen zugeklappt (E98,
    `arbeitKlappe.ts`); ein Weg von außen mit `?zeige=…` öffnet genau seine
    Karte — wer auf der Startseite „Baustellen mit Stunden nicht verrechnet“
    antippt, will die Liste sehen, nicht ihren Titel.
  */
  const zeige = zeigeAusAdresse(suchparameter.get('zeige'));
  const klappeUid = user?.uid ?? '';
  const [arbeitOffen, setArbeitOffen] = useState<Record<ArbeitsKarte, boolean>>(() => ({
    unverrechnet: zeige === 'unverrechnet' || arbeitOffenLesen('unverrechnet', klappeUid),
    mahnlauf: zeige === 'mahnlauf' || arbeitOffenLesen('mahnlauf', klappeUid),
  }));
  const arbeitUmschalten = (karte: ArbeitsKarte) => setArbeitOffen((alt) => {
    arbeitOffenMerken(karte, klappeUid, !alt[karte]);
    return { ...alt, [karte]: !alt[karte] };
  });
  // Auch auf der offenen Seite: „Suchen oder springen“ führt von hier hierher (E91).
  useAdressSuche(setRechnungSuche);
  function sucheAendern(text: string) {
    const vorher = rechnungSuche.trim();
    if (!vorher && text.trim() && filter === 'offen') {
      vorDerSuche.current = filter;
      filterSetzen('alle');
    } else if (vorher && !text.trim() && vorDerSuche.current) {
      filterSetzen(vorDerSuche.current);
      vorDerSuche.current = null;
    }
    setRechnungSuche(text);
  }
  /**
   * Die Treffer der Suche über ALLE Rechnungen — `null`, solange keine läuft
   * oder die Antwort noch aussteht.
   */
  const [treffer, setTreffer] = useState<{ begriff: string; zeilen: WithId<Invoice>[] } | null>(null);
  const [suchFehler, setSuchFehler] = useState(false);
  /** Anfangs sichtbare Rechnungen; der Rest kommt auf Wunsch. */

  // Entwurf
  const [projectNumber, setProjectNumber] = useState('');
  /*
    DIE ART WIRD VOR DEM ZUSAMMENSTELLEN GEWÄHLT, nicht danach.

    Sie entscheidet, WORAUS die Vorschau entsteht: eine Anzahlung kommt nicht
    aus Zeiteinträgen, es gibt noch keine. Nachträglich umzustellen hiesse,
    die Positionen unter der Hand auszutauschen.
  */
  const [artWahl, setArtWahl] = useState<RechnungsArt>('einzel');
  /** Rechnungen dieser Baustelle, die sich noch abziehen lassen. */
  const [abzugsfaehig, setAbzugsfaehig] = useState<WithId<Invoice>[]>([]);
  const [gewaehlteAbzuege, setGewaehlteAbzuege] = useState<string[]>([]);
  /*
    Scheitert die Abfrage, wird sie NICHT verschwiegen: eine Schlussrechnung
    ohne ihre Anzahlungen weist dieselbe Steuer zweimal aus (§ 11 Abs 12
    UStG), und der Betrieb schuldet sie zweimal, bis er berichtigt.
  */
  const [abzugFehler, setAbzugFehler] = useState(false);
  const [preview, setPreview] = useState<AssembledInvoice | null>(null);
  /**
   * Der Leistungszeitraum, wie er auf die Rechnung kommt.
   *
   * Vorbelegt aus den Belegen, aber ÄNDERBAR — eine Teilrechnung oder eine
   * später gebuchte Nacharbeit soll den Zeitraum nicht verschieben, den der
   * Betrieb dem Kunden gegenüber nennen will.
   */
  const [leistungVon, setLeistungVon] = useState('');
  const [leistungBis, setLeistungBis] = useState('');
  /*
    Mit welchem Stichtag die Vorschau entstand (`null` = ohne) und die Tage
    aller offenen Belege der Baustelle — für den Hinweis, wenn „Leistung bis“
    nicht mehr zu dem passt, was die Vorschau enthält.
  */
  const [stichtag, setStichtag] = useState<string | null>(null);
  const [belegDaten, setBelegDaten] = useState<string[]>([]);
  /*
    AUSGEGEBENES MATERIAL OHNE SCHEIN (23.10.2026) — Vorschläge zur
    Vorschau, nur bei Regie. `uebernommen`: welche schon als Position
    dastehen. `ausgabenFehler`: die Abfrage kam nicht.
  */
  const [vorschlaege, setVorschlaege] = useState<MaterialVorschlag[]>([]);
  const [uebernommen, setUebernommen] = useState<string[]>([]);
  /** Zurückgegeben, aber schon verrechnet (M7) — der Kunde braucht eine Gutschrift. */
  const [gutschriften, setGutschriften] = useState<MaterialVorschlag[]>([]);
  /*
    DER VEREINBARTE PREIS DER WARTUNG (Testbericht Runde 6, M9) — Vorschläge
    wie beim Material, übernommen auf Klick. `ohneBelege`: die Vorschau steht,
    obwohl es nichts Offenes gibt; die Zeile sagt es, statt einer Fehlermeldung
    ohne Vorschau.
  */
  const [wartungVorschlaege, setWartungVorschlaege] = useState<WartungVorschlag[]>([]);
  const [ohneBelege, setOhneBelege] = useState<string | null>(null);
  const [ausgabenFehler, setAusgabenFehler] = useState(false);
  /*
    Zwei Hinweise zum Material der Scheine (24.10.2026): ein Schein im schon
    abgerechneten Zeitraum, und Entwürfe, deren Material abgezogen ist.
  */
  const [nachgetragen, setNachgetragen] = useState<NachgetragenerSchein[]>([]);
  const [entwuerfe, setEntwuerfe] = useState<OffenerEntwurf[]>([]);
  /*
    Material zwischen Teil- und Schlussrechnung (Testbericht Runde 6, M4):
    was spätere Scheine tragen und deshalb nicht vorgeschlagen ist, und
    Scheine dieser Rechnung, deren Material eine frühere schon ohne Schein trägt.
  */
  const [spaeterGetragen, setSpaeterGetragen] = useState<MaterialVorschlag[]>([]);
  const [schonOhneSchein, setSchonOhneSchein] = useState<SchonOhneSchein[]>([]);
  /**
   * Bauleistung mit Übergang der Steuerschuld (§ 19 Abs 1a UStG).
   *
   * BEWUSST JE RECHNUNG und nicht am Kunden hinterlegt: ob der Übergang gilt,
   * hängt an der LEISTUNG, nicht am Empfänger. Derselbe Baumeister kann ein
   * Werkzeug kaufen (20 %) und eine Installation beauftragen (Reverse Charge).
   * Ein Haken am Kundenstamm hätte die Entscheidung stillschweigend
   * vorweggenommen.
   */
  /** Welche Rechnung gerade gemahnt wird — samt vorgeschlagener Frist. */
  const [mahnFuer, setMahnFuer] = useState<WithId<Invoice> | null>(null);
  /*
    DIE GRUNDLAGE DES MAHNDIALOGS (G3): die Eingänge und die früheren
    Mahnungen der Rechnung — mit ihnen rechnet der Dialog dieselben Zinsen und
    Mahnkosten wie das Schreiben.
  */
  const [mahnGrundlage, setMahnGrundlage] = useState<{
    fuer: string; zahlungen: Zahlungseingang[]; frueher: Mahnung[];
  } | null>(null);
  const [mahnFrist, setMahnFrist] = useState('');
  const [reverseCharge, setReverseCharge] = useState(false);
  const [kundenUid, setKundenUid] = useState('');
  /** Die Bestellnummer des Kunden (seit 05.10.2026) — optional, gedruckt. */
  const [bestellnummer, setBestellnummer] = useState('');
  /** Haft- oder Deckungsrücklass (seit 05.10.2026) — die Art folgt der Rechnungsart. */
  const [ruecklassAn, setRuecklassAn] = useState(false);
  const [ruecklassProzent, setRuecklassProzent] = useState<number | null>(null);
  const [ruecklassBis, setRuecklassBis] = useState('');
  /**
   * Eine in der Rechnung korrigierte UID auch in den Kundenstamm schreiben
   * (M10). Vorbelegt mit „ja“ (Runde 3, M11): die korrigierte UID landete
   * sonst nicht beim Kunden, und die nächste Rechnung sperrte wieder.
   */
  const [uidInKunden, setUidInKunden] = useState(true);
  /** Grund der Steuerbefreiung — nur bei 0 % ohne Reverse Charge (A2). */
  const [steuerbefreiung, setSteuerbefreiung] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  /**
   * Der zuletzt EINGESETZTE Vorschlag. Nur daran ist erkennbar, ob jemand die
   * Nummer wirklich von Hand gesetzt hat. Ein beim Bestätigen frisch
   * berechneter Vorschlag taugt dafür nicht: rechnet jemand parallel ab,
   * wandert der Vorschlag weiter, und der unveränderte Wert im Feld sähe
   * plötzlich wie eine Wunschnummer aus — die dann als vergeben abgelehnt
   * würde.
   */
  const [suggestedNumber, setSuggestedNumber] = useState('');
  /**
   * Die Rechnung, deren Detailansicht offen ist (M19) — aus der Liste nur
   * ihr Kopf (L6).
   */
  const [detailFuer, setDetailFuer] = useState<WithId<RechnungsKopf> | null>(null);
  /**
   * DER BELEG DER OFFENEN RECHNUNG (L6, Durchsicht 15.11.2026): Positionen,
   * Abdeckung und festgehaltener Leistungsnachweis, geholt beim Öffnen.
   * Vorher kamen sie für jede Rechnung der Liste und jede offene mit — bei
   * 300 offenen Rechnungen 2,4 MB in vierzehn Anfragen, bei jedem Besuch
   * und jeder Live-Meldung. Sie ändern sich nach dem Ausstellen nicht
   * (`invoice_lines` und `invoice_coverage` lassen kein Ändern zu); der Kopf
   * kommt weiter aus der Liste, mit dem Stand von jetzt.
   */
  const [beleg, setBeleg] = useState<{ fuer: string; inv: WithId<Invoice> | null; fehler: boolean } | null>(null);
  const [belegVersuch, setBelegVersuch] = useState(0);
  const belegId = detailFuer?.id ?? null;
  useEffect(() => {
    if (!user || !belegId) {
      setBeleg(null);
      return;
    }
    let weg = false;
    setBeleg(null);
    listInvoicesByIds(user.companyId, [belegId])
      .then(([inv]) => { if (!weg) setBeleg({ fuer: belegId, inv: inv ?? null, fehler: !inv }); })
      .catch(() => { if (!weg) setBeleg({ fuer: belegId, inv: null, fehler: true }); });
    return () => { weg = true; };
  }, [user, belegId, belegVersuch]);
  /** Die gespeicherten Mahnungen der offenen Rechnung — für „erneut laden“. */
  const [detailMahnungen, setDetailMahnungen] = useState<{ fuer: string; liste: WithId<Mahnung>[] } | null>(null);
  /**
   * Ist „Neue Rechnung“ offen? Die Seite zeigt zuerst den Arbeitsstand
   * (Linie „Lot“); das Formular kommt über die Hauptaktion im Seitenkopf
   * oder über „Baustelle wählen“ an einer nicht verrechneten Leistung.
   */
  const [erstellen, setErstellen] = useState(false);
  const erstellenRef = useRef<HTMLDivElement>(null);
  /** Zählt jedes Öffnen — auch ein zweites bei schon offenem Formular soll dorthin führen. */
  const [erstellenSprung, setErstellenSprung] = useState(0);
  const erstellenOeffnen = () => {
    setErstellen(true);
    setErstellenSprung((n) => n + 1);
  };
  // Startwert sind die Sätze des Betriebs aus den Einstellungen; für den
  // Einzelfall lassen sie sich hier noch abweichend setzen.
  const [rates, setRates] = useState({ ...INVOICE_DEFAULTS });
  /*
    NUR FÜR DIESE RECHNUNG HEISST: DANACH WIEDER DIE DES BETRIEBS (Durchsicht
    15.11.2026, G1). Vorher blieben angepasste Sätze bis zum Neuladen stehen
    und galten still für jede weitere Rechnung. Die Rechnung, die gerade
    entsteht, endet mit dem Ausstellen, dem Verwerfen der Vorschau, dem
    Schließen des Formulars oder dem Wechsel zu einer anderen Baustelle.
  */
  const betriebSaetze = useMemo(() => betriebsKonditionen(company?.rates), [company]);
  const konditionenZuruecksetzen = () => setRates(betriebSaetze);
  /*
    ALLES, WAS ZUR RECHNUNG GEHÖRT, DIE GERADE ENTSTEHT (Durchsicht
    23.11.2026, G-2 und N-G-5): Sätze, Rabatt, „Bauleistung“, UID,
    Bestellnummer, Rücklass, Art, Abzüge, Steuerbefreiung und
    „Leistungsnachweis anhängen“. Vorher setzten Baustellenwechsel und
    Verwerfen nur die Sätze zurück — „Bauleistung“, Rücklass und Rabatt des
    Bauträgers landeten still auf der Rechnung des Privatkunden. Die
    Steuerbefreiung kehrt zur Vorgabe des Betriebs zurück, nicht zu leer: ein
    Kleinunternehmer braucht sie auf jeder Rechnung.
  */
  const rechnungsangabenZuruecksetzen = () => {
    konditionenZuruecksetzen();
    setDiscount({ mode: 'percent', value: '', label: '' });
    setReverseCharge(false);
    setKundenUid('');
    setUidInKunden(false);
    setBestellnummer('');
    setRuecklassAn(false);
    setRuecklassProzent(null);
    setRuecklassBis('');
    setArtWahl('einzel');
    setAbzugsfaehig([]);
    setGewaehlteAbzuege([]);
    setSteuerbefreiung(company?.steuerbefreiungVorgabe ?? '');
    setAppendDetail(true);
    ersatzBeenden();
  };
  /** Eine andere Baustelle ist eine andere Rechnung; die erste Wahl gehört noch zu dieser. */
  const baustelleWaehlen = (nr: string) => {
    if (projectNumber && nr !== projectNumber) rechnungsangabenZuruecksetzen();
    setProjectNumber(nr);
  };
  /** Verwerfen beendet die Rechnung, die gerade entsteht — angelegt ist bis dahin nichts. */
  const vorschauVerwerfen = () => {
    setPreview(null);
    rechnungsangabenZuruecksetzen();
  };
  /** Die neue Rechnung ersetzt keine mehr — die alte bleibt, wie sie ist (V6). */
  const ersatzBeenden = () => {
    setErsatz(null);
    setErsatzNachweis(null);
  };
  /** Schliessen verwirft eine offene Vorschau — wie „Verwerfen“; angelegt ist bis dahin nichts. */
  const erstellenSchliessen = () => {
    setErstellen(false);
    vorschauVerwerfen();
    setError(null);
    setHinweis(null);
  };
  /*
    DAS FORMULAR KOMMT INS BILD, der Fokus auf die Baustelle. Am Handy steht
    die Hauptaktion unten im Daumenbereich; ohne den Sprung ginge das
    Formular oben auf, und nichts sähe danach aus.
  */
  useEffect(() => {
    if (!erstellenSprung) return;
    const ziel = erstellenRef.current;
    ziel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    ziel?.querySelector<HTMLSelectElement>('#invproj')?.focus({ preventScroll: true });
  }, [erstellenSprung]);
  const [appendDetail, setAppendDetail] = useState(true);
  /**
   * Rabatt als Formularzustand: `value` bleibt Text, damit ein halb getipptes
   * „1" nicht sofort als 1 % durchschlaegt und das Feld beim Weitertippen
   * springt.
   */
  const [discount, setDiscount] = useState<{
    mode: 'percent' | 'amount';
    value: string;
    label: string;
  }>({ mode: 'percent', value: '', label: '' });
  /**
   * Wie weit die Liste zurueckreicht.
   *
   * Die Rechnungsliste ist eine Arbeitsliste: gearbeitet wird an dem, was
   * zuletzt entstanden ist. Ohne Grenze abonnierte sie jede jemals
   * geschriebene Rechnung — nach zehn Jahren die vollstaendige
   * Rechnungshistorie, bei jedem Aufruf, um die letzten zwanzig zu zeigen.
   * Wer weiter zurueck muss, laedt nach.
   */
  const [grenze, setGrenze] = useState(RECHNUNGEN_JE_SEITE);
  /*
    DIE KUNDEN DER ANSICHT (Ladezeit, 19.10.2026): die der laufenden
    Baustellen (nach Kennung) und der Belege, die ihren Kunden nur beim Namen
    kennen — für die UID-Vorbelegung, die Anschrift, den Mahnlauf und den
    Export. Bis hierher die ersten 500 Kunden des Betriebs; was dahinter lag,
    fehlte still.
  */
  const [kunden, setKunden] = useKundenFuer(
    user?.companyId,
    projects.map((p) => p.customerId),
    [
      ...projects.filter((p) => !p.customerId).map((p) => p.customerName),
      ...invoices.map((i) => i.customerName),
      ...offeneRechnungen.map((i) => i.customerName),
    ],
    () => setNebenFehler('Die Kunden'),
  );
  /**
   * Der Kunde zu einer Baustelle — über die Verknüpfung, sonst über den
   * Namen, aber nur, wenn der Name eindeutig ist. Zwei „Familie Huber" im
   * Stamm, und die Rechnung ginge an die Anschrift der falschen.
   */
  function kundeZu(customerId: string | undefined, name: string | undefined) {
    const verknuepft = customerId ? kunden.find((k) => k.id === customerId) : undefined;
    if (verknuepft) return verknuepft;
    const gesucht = (name ?? '').trim().toLowerCase();
    if (!gesucht) return undefined;
    const treffer = kunden.filter((k) => k.name.trim().toLowerCase() === gesucht);
    return treffer.length === 1 ? treffer[0] : undefined;
  }
  const [exportVon, setExportVon] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [exportBis, setExportBis] = useState(() => {
    const d = new Date();
    const letzter = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return `${letzter.getFullYear()}-${String(letzter.getMonth() + 1).padStart(2, '0')}-${String(letzter.getDate()).padStart(2, '0')}`;
  });

  useEffect(() => {
    if (company?.rates) setRates(betriebsKonditionen(company.rates));
    setSteuerbefreiung(company?.steuerbefreiungVorgabe ?? '');
  }, [company]);

  useEffect(() => {
    if (!user) return;
    // Nur laufende Baustellen: abgerechnet wird, was laeuft oder gerade
    // fertig wurde. Vorher stand der gesamte Bestand im Auswahlfeld — nach
    // Jahren eine Liste, in der man die aktuelle Baustelle suchen muss.
    // Schlaegt eines davon fehl, bleibt das Auswahlfeld leer — und „keine
    // Baustellen" sieht dann genauso aus wie „nicht geladen". Der Hinweis
    // unterscheidet die beiden.
    listActiveProjects(user.companyId)
      .then(setProjects)
      .catch(() => setNebenFehler('Die Baustellen'));
    /*
      Der Kontenrahmen entscheidet, ob es den Buchungsstapel überhaupt gibt.
      Scheitert er, bleibt die Liste leer — dann wird der Knopf nicht
      angeboten, statt einen Stapel ohne Konten zu versprechen.
    */
    buchungskonten(user.companyId).then(setKonten).catch(() => setNebenFehler('Der Kontenrahmen'));
    const unsub = subscribeRecentInvoiceKoepfe(
      user.companyId,
      grenze,
      (rows) => {
        setInvoices(rows);
        setListeFehler(false);
        setLoading(false);
      },
      (e) => {
        setError(e.message);
        setListeFehler(true);
        setLoading(false);
      },
      offeneNeuLaden,
    );
    return unsub;
  }, [user, grenze, offeneNeuLaden]);

  // Mahnwesen: offene Rechnungen mit überschrittener Frist automatisch auf
  // "Überfällig" setzen. Ohne das blieb der Status ungenutzt und der Betrieb
  // sah nie, welche Rechnung angemahnt gehört.
  useEffect(() => {
    // Den Status stellt, wer schreiben darf — beim Lesen liefe es nur ins Leere.
    if (nurLesen) return;
    const today = todayStr();
    invoices
      // Über `istUeberfaellig`: ein Rücklass, der noch nicht fällig ist, ist kein Verzug.
      .filter((i) => i.paymentStatus === 'Offen' && istUeberfaellig(i, today))
      // Hier ist Stille richtig: die Umstellung ist eine Nebenleistung, sie
      // laeuft bei jedem Laden erneut und heilt sich damit selbst. Ein Hinweis
      // je Rechnung waere Laerm ohne Handlungsmoeglichkeit.
      .forEach((i) => void updateInvoiceStatus(i.id, 'Überfällig').catch(() => undefined));
  }, [invoices, nurLesen]);

  /*
    NUR FÜRS BÜRO. Der Monteur kommt hier gar nicht her; die Abfrage lädt die
    letzten Scheine des ganzen Betriebs und hat auf einem Gerät im Keller
    nichts verloren.
  */
  useEffect(() => {
    if (!user) return;
    let weg = false;
    /*
      SECHZIG, NICHT ZWEIHUNDERT — und die Zahl hat einen gemessenen Grund.

      Ein unterschriebener Schein trägt zwei Unterschriftsbilder als PNG im
      Dokument. Gemessen an einem Telefon mit dreifacher Punktdichte sind das
      rund 35 KB je Bild, also 70 KB je Schein: zweihundert Scheine wären
      vierzehn Megabyte, jedes Mal, wenn jemand die Rechnungen öffnet. Auf
      einer Baustelle mit halbem Balken sind das Minuten.

      Sechzig unterschriebene Scheine decken bei einem Fünf-Mann-Betrieb rund
      zwei Monate ab. Gemeldet wird ohnehin erst ab vier Wochen — was älter
      ist als dieses Fenster, ist längst gemeldet worden.
    */
    /*
      DIESE ABFRAGE DARF NICHT STILL SCHEITERN, und bis hierher tat sie es.

      Sie trägt ZWEI Karten, und beide sagen bei einem Fehlschlag etwas
      Falsches statt gar nichts:

        Mahnlauf                 rechnet über eine leere Liste, die Karte
                                 verschwindet — und das sieht aus wie
                                 „nichts zu mahnen". Es ist aber „ich weiss
                                 es nicht", und der Unterschied sind offene
                                 Forderungen, die niemand anmahnt.

        Nicht verrechnete        sucht Scheine, die auf KEINER Rechnung
        Leistung                 stehen. Fehlen die offenen Forderungen,
                                 erscheinen Scheine als unverrechnet, die
                                 längst auf einer offenen Rechnung stehen —
                                 eine falsche Anschuldigung, der jemand
                                 nachgeht.

      Der Kommentar weiter unten rechtfertigt das Schweigen mit
      „Zusatzangabe". Für die SCHEINE stimmt das; für die Forderungen nicht.
    */
    const nr = ++offeneAbruf.current.gestartet;
    listUnpaidInvoiceKoepfe(user.companyId)
      .then((rows) => {
        if (!weg) offeneAnwenden(nr, rows);
      })
      .catch(() => {
        if (!weg) setForderungenFehler(true);
      })
      .finally(() => {
        if (!weg) setOffeneGeladen(true);
      });
    return () => {
      weg = true;
    };
  }, [user, nurLesen, offeneAnwenden]);

  /*
    DIE UNVERRECHNETEN SCHEINE ÜBER ALLE (P3), je Baustelle zusammengefasst
    (L22, `scheine_unverrechnet_baustellen`): bis zur Messung gegen den
    gewachsenen Bestand kam jeder Schein einzeln, in 20 Seiten nacheinander —
    gut 8 s, bevor die Seite stand. Vorher die 60 jüngsten, dazu die
    Abdeckung — ein älterer Schein fiel heraus, bevor er „über 4 Wochen“ alt
    werden konnte. Kommt die Antwort nicht, bleibt die Karte weg und eine
    Zeile sagt warum: eine leere Liste hieße „alles verrechnet“. Ohne Zugriff auf die Verrechnung (nur lesen)
    wird nicht gefragt.

    NEU GEHOLT WIE DIE STUNDEN (`stundenStand`): nach jeder angelegten oder
    stornierten Rechnung. Vorher kam die Antwort nur beim Öffnen der Seite —
    die gerade verrechnete Baustelle stand weiter unter „Nicht verrechnete
    Leistung“, bis jemand neu lud (Integration Welle 2, Browserweg
    `rechnungStellen`). Bis die neue Antwort da ist, bleibt die alte stehen.
  */
  useEffect(() => {
    if (!user || nurLesen) return;
    let weg = false;
    scheineUnverrechnetJeBaustelle()
      .then((rows) => {
        if (weg) return;
        setUnverrechnetDB(rows);
        setAbdeckungFehler(false);
      })
      .catch(() => {
        if (!weg) setAbdeckungFehler(true);
      })
      .finally(() => {
        if (!weg) setScheineFertig(true);
      });
    return () => {
      weg = true;
    };
  }, [user, nurLesen, stundenStand]);

  useEffect(() => {
    if (!user || nurLesen) return;
    let weg = false;
    unverrechneteStunden()
      .then((rows) => {
        if (weg) return;
        setOffeneStunden(rows);
        setStundenFehler(false);
      })
      // Wie die Abdeckung der Scheine: kommt die Antwort nicht, sagt es eine Zeile.
      .catch(() => {
        if (!weg) setStundenFehler(true);
      });
    return () => {
      weg = true;
    };
  }, [user, nurLesen, stundenStand]);

  /*
    „RECHNUNG ERSTELLEN“ VON DER STARTSEITE (23.10.2026): `?neu=<Baustelle>`
    öffnet das Formular mit dieser Baustelle. Danach verschwindet der
    Parameter, sonst öffnete jedes Neuladen das Formular wieder.
  */
  useEffect(() => {
    const neu = suchparameter.get('neu');
    // Auch ohne Baustelle (`?neu`, F15: „Neue Rechnung“ aus „Suchen oder springen“) — dann wählt man sie im Formular.
    if (neu === null || nurLesen) return;
    if (neu) baustelleWaehlen(neu);
    setPreview(null);
    erstellenOeffnen();
    setSuchparameter((alt) => {
      const rest = new URLSearchParams(alt);
      rest.delete('neu');
      return rest;
    }, { replace: true });
    // Nur beim Ankommen über die Adresse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suchparameter]);

  const sorted = useMemo(
    () => [...invoices].sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber)),
    [invoices],
  );
  /*
    GESUCHT WIRD ÜBER ALLE RECHNUNGEN, auf dem Server. Bis die Antwort da ist
    (und falls sie ausbleibt), filtert die Liste das bereits Geladene — so
    steht beim Tippen sofort etwas da.
  */
  const suchbegriff = rechnungSuche.trim();
  /*
    DER ERSTE BESUCH: `invoices` ist die geladene Grundliste, unabhängig von
    Suche und Reiter — leer heißt, es gibt noch keine Rechnung. Dann gibt es
    nichts zu filtern; Reiter und Suche kommen mit der ersten Rechnung.
  */
  const ohneRechnungen = !loading && !error && !suchbegriff && invoices.length === 0;
  useEffect(() => {
    if (!user || !suchbegriff) {
      setSuchFehler(false);
      return;
    }
    let weg = false;
    const zeit = setTimeout(() => {
      sucheRechnungen(user.companyId, suchbegriff)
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
    // `invoices` als Auslöser: nach einer Zahlung oder einem Storno zeigen
    // die Treffer den neuen Stand, nicht den vom Tippen.
  }, [user, suchbegriff, invoices]);

  const serverTreffer = useMemo(
    () =>
      treffer && suchbegriff && treffer.begriff === suchbegriff
        ? [...treffer.zeilen].sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber))
        : null,
    [treffer, suchbegriff],
  );

  /*
    AUS DER KUNDENAKTE ZUM BEARBEITEN (Auftrag 03.11.2026). Die Akte zeigt die
    Rechnung im eigenen Fenster; für Zahlung, Mahnung und Storno führt sie
    hierher — die Nummer als Suche, die Kennung als `oeffnen`. Sobald die
    Rechnung geladen ist, steht ihr Fenster offen, einmal; danach ist der
    Parameter weg, damit Schließen nicht wieder öffnet.
  */
  const oeffnenId = suchparameter.get('oeffnen');
  useEffect(() => {
    if (!oeffnenId) return;
    const inv = [...(serverTreffer ?? []), ...invoices, ...offeneRechnungen].find((i) => i.id === oeffnenId);
    if (!inv) return;
    setDetailFuer(inv);
    setSuchparameter((alt) => {
      const neu = new URLSearchParams(alt);
      neu.delete('oeffnen');
      return neu;
    }, { replace: true });
  }, [oeffnenId, serverTreffer, invoices, offeneRechnungen, setSuchparameter]);

  /*
    „OFFEN“ UND „ÜBERFÄLLIG“ AUS ALLEN UNBEZAHLTEN (Durchsicht 09.11.2026).
    Die Kacheln der Startseite zählen über alle unbezahlten Rechnungen und
    verlinken hierher; die Liste filterte aber nur die fünfzig jüngsten. Eine
    überfällige Rechnung von vor zwei Jahren stand in der Summe und nicht in
    der Liste darunter. `offeneRechnungen` hat sie alle schon; der jüngere
    Stand kommt aus `invoices` (eine eben erfasste Zahlung zählt sofort).
  */
  const mitOffenen = useMemo(() => {
    const alle = new Map(offeneRechnungen.map((i) => [i.id, i]));
    for (const i of invoices) alle.set(i.id, i);
    return [...alle.values()].sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber));
  }, [invoices, offeneRechnungen]);

  const visible = useMemo(() => {
    const heute = todayStr();
    const q = suchbegriff.toLowerCase();
    const basis = filter === 'offen' || filter === 'Überfällig' ? mitOffenen : sorted;
    const grund = !q
      ? basis
      : serverTreffer ??
        basis.filter((i) =>
          [i.invoiceNumber, i.customerName, i.projectNumber].some((v) =>
            v?.toLowerCase().includes(q),
          ),
        );
    if (filter === 'alle') return grund;
    return grund.filter((i) =>
      filter === 'offen'
        ? imArbeitsstand(i)
        : filter === 'erledigt'
          ? !imArbeitsstand(i)
          // „Überfällig" zeigt auch die angezahlten, deren Ziel vorbei ist.
          : filter === 'Überfällig'
            ? istUeberfaellig(i, heute)
            : i.paymentStatus === filter,
    );
  }, [sorted, mitOffenen, filter, suchbegriff, serverTreffer]);
  /*
    DIE KENNZAHLEN RECHNEN MIT DEM REST, nicht mit dem Rechnungsbetrag.

    „Offen" beantwortet die Frage, wie viel Geld noch kommen muss. Solange
    dort Bruttobeträge standen, war die Zahl bei jeder Teilzahlung zu hoch —
    und zwar genau um das, was schon da war. „Teilbezahlt" zählt deshalb mit
    seinem Rest unter „Offen" (bzw. „Überfällig", wenn die Frist abgelaufen
    ist); eine eigene vierte Kachel wäre eine Unterscheidung ohne Folge.

    „Bezahlt" ist dagegen die Summe des tatsächlich EINGEGANGENEN Geldes über
    alle Rechnungen — auch die Teilzahlung auf eine noch offene. Sie als Summe
    der vollständig bezahlten Rechnungen zu führen hiesse, das Geld erst zu
    zählen, wenn der letzte Cent da ist.
  */
  /*
    „OFFEN" UND „ÜBERFÄLLIG" ÜBER ALLE UNBEZAHLTEN, nicht über die fünfzig
    jüngsten (Prüflauf 25.09.2026, P2-12). Die älteste offene Forderung ist
    ausgerechnet die, die aus der Arbeitsliste zuerst herausfällt — die
    Kennzahl war damit genau um das Geld zu niedrig, dem man am längsten
    nachläuft. Grundlage sind die offenen Forderungen vom Server; eine
    Rechnung, die die Arbeitsliste auch kennt, zählt mit ihrem Stand von
    dort, weil der live nachgezogen wird (eine eben erfasste Zahlung).

    „BEZAHLT" hat keine solche Quelle — eine Summe über alle Zahlungen des
    Betriebs gibt es nicht. Die Zahl bleibt, sagt aber dazu, worüber sie
    gerechnet ist.
  */
  /*
    „BEZAHLT IM LAUFENDEN MONAT“ (Testbericht 30.09.2026, G27). Die alte Zahl
    summierte die Zahlungen auf die zuletzt geladenen Rechnungen — welcher
    Zeitraum, blieb offen, und die Zahl änderte sich mit „Ältere laden“.
    Jetzt: die Zahlungseingänge vom Monatsersten bis heute, nach
    Wertstellung, ohne Skonto (das ist kein Geld), Rückzahlungen abgezogen.
    Neu geholt, sobald sich an den Rechnungen etwas bewegt.
  */
  const [bezahltImMonat, setBezahltImMonat] = useState<number | null>(null);
  /** Kam die Antwort (oder ihr Fehler)? Vorher steht ein Platzhalter, nicht die Ersatzzahl. */
  const [bezahltGeladen, setBezahltGeladen] = useState(false);
  const monatsErster = `${todayStr().slice(0, 7)}-01`;
  useEffect(() => {
    // Zahlungseingänge liest die Projektleitung nicht; die Kennzahl käme als Null.
    if (!user || nurLesen) return;
    let weg = false;
    listZahlungenImZeitraum(user.companyId, monatsErster, todayStr())
      .then(async (z) => {
        /*
          Zahlungen auf eine stornierte Rechnung sind Guthaben des Kunden, keine
          beglichene Forderung (Launch-Check, M13) — sie zählen hier nicht.
          DER STAND JEDER RECHNUNG, auf die etwas einging (Durchsicht
          15.11.2026, G8) — nicht nur der geladenen: eine ältere stornierte
          Rechnung außerhalb der Liste zählte sonst als bezahlt. Nachgeholt
          wird nur, was die Liste nicht kennt; dieselbe Grundlage wie die
          Sicht „Im laufenden Monat bezahlt“.
        */
        const bekannt = new Map(invoices.map((i) => [i.id, i.paymentStatus]));
        const fehlen = [...new Set(z.map((x) => x.invoiceId).filter((id) => !bekannt.has(id)))];
        const nachgeholt = fehlen.length ? await listInvoicesByIds(user.companyId, fehlen) : [];
        if (weg) return;
        for (const i of nachgeholt) bekannt.set(i.id, i.paymentStatus);
        const storniert = new Set([...bekannt].filter(([, stand]) => stand === 'Storniert').map(([id]) => id));
        const summe = z
          // Eine Umbuchung (V7) ist kein Geld, das kam — sie verschiebt ein Guthaben.
          .filter((x) => x.art !== 'Skonto' && x.art !== 'Umbuchung' && !storniert.has(x.invoiceId))
          .reduce((s, x) => s + (Number(x.betrag) || 0), 0);
        setBezahltImMonat(cent(summe));
        setBezahltGeladen(true);
      })
      .catch(() => {
        if (!weg) {
          setBezahltImMonat(null);
          setBezahltGeladen(true);
        }
      });
    return () => { weg = true; };
  }, [user, nurLesen, monatsErster, invoices]);

  /*
    DIE LISTE UND IHRE KARTEN ERSCHEINEN ZUSAMMEN, wenn alles da ist, woraus
    sie rechnen: die jüngsten und die offenen Rechnungen, fürs Büro dazu die
    Scheine samt Abdeckung und die unverrechneten Stunden. Bis dahin ein
    Platzhalter an ihrer Stelle.
  */
  const zahlenBereit = !loading && offeneGeladen;
  /** Weder die jüngsten Rechnungen noch die offenen Forderungen kamen: Offen und Überfällig hätten keine Grundlage. */
  const forderungenOhneGrundlage = zahlenBereit && forderungenFehler && listeFehler;
  const stundenFertig = offeneStunden !== null || stundenFehler;
  const basisBereit = zahlenBereit && (nurLesen || (scheineFertig && stundenFertig));

  const stats = useMemo(() => {
    let offen = 0;
    let ueberfaellig = 0;
    let bezahlt = 0;
    const heute = todayStr();
    const unbezahlt = new Map(offeneRechnungen.map((i) => [i.id, i]));
    for (const i of invoices) unbezahlt.set(i.id, i);
    for (const i of unbezahlt.values()) {
      const stand = zahlstand(i);
      // Nach dem ZIEL, nicht nach dem Stand — siehe `istUeberfaellig`. Ein
      // Rücklass, der noch nicht fällig ist, zählt als offen, nicht als überfällig.
      if (istUeberfaellig(i, heute)) {
        const faellig = mahnbar(i, heute).rest;
        ueberfaellig += faellig;
        offen += stand.rest - faellig;
      } else if (i.paymentStatus !== 'Storniert') offen += stand.rest;
    }
    for (const i of invoices) {
      const stand = zahlstand(i);
      /*
        OHNE GUTHABEN (Launch-Check, M13). Die 200 € auf der stornierten
        RE-2026-1500 standen unter „Bezahlt" — sie gehören dem Kunden zurück.
        Dasselbe gilt für den Überschuss einer überzahlten Rechnung. Gezählt
        wird, was eine Forderung beglichen hat.
      */
      bezahlt += stand.bezahlt - stand.guthaben;
    }
    return { offen: cent(offen), ueberfaellig: cent(ueberfaellig), bezahlt: cent(bezahlt) };
  }, [invoices, offeneRechnungen]);

  /**
   * Den Zahlungsdialog öffnen.
   *
   * DER RESTBETRAG STEHT VORAUSGEFÜLLT DA, weil er in den allermeisten Fällen
   * der richtige ist: der Kunde überweist, was auf der Rechnung steht.
   * Änderbar bleibt er trotzdem — sonst wäre die Teilzahlung, wegen der es
   * diesen Dialog gibt, die mühsamste Eingabe darin.
   */
  const zahlungOeffnen = async (inv: Invoice & { id: string }) => {
    setZahlungFuer(inv);
    setZahlungen(null);
    setZFehler(null);
    setZLoeschen(null);
    setZUeberschuss(null);
    setZDatum(todayStr());
    setZArt('Überweisung');
    setZHinweis('');
    setZSkonto(false);
    setZMahnforderung(0);
    setZMahnTeil(null);
    const { rest, guthaben } = zahlstand(inv);
    setUmbuchungZiel('');
    setUmbuchungBetrag('');
    /*
      EIN GUTHABEN WILL ZURÜCK (M21). Steht eines offen, ist die Rückzahlung
      vorgewählt und der Betrag eingesetzt — das war der Fall aus dem Bericht:
      200 € auf der stornierten RE-2026-1500, und kein Weg, sie zu buchen.
    */
    if (guthaben > 0) {
      setZRichtung('rueckzahlung');
      // Wie jedes Betragsfeld: Komma, zwei Stellen, kein Tausenderpunkt (D3-6).
      setZBetrag(preisAlsText(cent(guthaben)));
      setZHinweis('Rückzahlung des Guthabens');
    } else {
      setZRichtung('eingang');
      /*
        MIT RÜCKLASS DER ZAHLBETRAG (seit 05.10.2026): der Kunde überweist,
        was die Rechnung ohne Rücklass fordert. Ist nur noch der Rücklass
        offen, ist er der Betrag.
      */
      const ruecklass = offenerRuecklass(inv);
      const vorschlag = ruecklass > 0 && rest > ruecklass ? cent(rest - ruecklass) : rest;
      /*
        KOMMA UND ZWEI STELLEN, OHNE TAUSENDERPUNKT (Durchsicht 23.11.2026,
        D3-6): vorher stand „22104.6“ im Feld. Ein Tausenderpunkt wäre die
        Falle bei der Teilzahlung — aus „22.104,60“ wird beim Kürzen
        „22.104“, und das liest das Feld als „nicht eindeutig“.
      */
      setZBetrag(vorschlag > 0 ? preisAlsText(cent(vorschlag)) : '');
    }
    try {
      setZahlungen(await listZahlungen(inv.companyId, inv.id));
    } catch {
      /*
        HIER IST STILLE FALSCH. Eine leere Liste sähe aus wie „keine Zahlung
        erfasst" — und genau darauf würde jemand eine zweite Mahnung stützen.
      */
      setZFehler('Die bisherigen Zahlungen konnten nicht geladen werden.');
      return;
    }
    // Nach einer Mahnung: was sie an Spesen und Zinsen gefordert hat.
    if ((inv.mahnstufe ?? 0) > 0) {
      try {
        setZMahnforderung(letzteMahnforderung(await listMahnungenZurRechnung(inv.companyId, inv.id), inv));
      } catch {
        setZFehler('Die Mahnungen konnten nicht geladen werden — Mahnspesen und Zinsen lassen sich gerade nicht getrennt verbuchen.');
      }
    }
  };

  /*
    DER KOPF DES DIALOGS RECHNET MIT DEN EINGÄNGEN, DIE ER ZEIGT (Launch-
    Check, M14). Er las den Stand der Rechnung vom Öffnen: nach einer
    Teilzahlung über 200 € stand darüber weiter „offen € 504,00". Solange die
    Liste noch lädt, gilt der Stand der Rechnung.
  */
  const zahlungsStand = zahlungFuer
    ? zahlungen
      ? {
          ...zahlungFuer,
          // Mahnkosten begleichen die Mahnung, nicht die Rechnung (09.11.2026).
          bezahltBetrag: cent(zahlungen.filter((z) => z.art !== 'Mahnkosten').reduce((s, z) => s + z.betrag, 0)),
        }
      : zahlungFuer
    : null;
  const mahnkostenBezahlt = zahlungen
    ? cent(zahlungen.filter((z) => z.art === 'Mahnkosten').reduce((s, z) => s + z.betrag, 0))
    : zahlungFuer?.mahnkostenBetrag ?? 0;
  // Eine stornierte Rechnung fordert nichts mehr, auch keine Mahnkosten (`app.mahnkosten_passt`).
  const mahnkostenOffen = zahlungFuer?.paymentStatus === 'Storniert'
    ? 0
    : Math.max(cent(zMahnforderung - mahnkostenBezahlt), 0);
  const zMahnFeld = !!zahlungFuer && zRichtung === 'eingang' && (mahnkostenOffen > 0 || mahnkostenBezahlt > 0);
  const zMahnVorschlag = zahlungsStand
    ? mahnkostenVorschlag(zahlOder(zBetrag, NaN, { negativ: true }), zahlstand(zahlungsStand).rest, mahnkostenOffen)
    : 0;
  const zMahnText = zMahnTeil ?? (zMahnVorschlag > 0 ? zahlAlsText(zMahnVorschlag) : '');

  /*
    DER SKONTO WIRD ANGEBOTEN, NICHT GEBUCHT. Passt die Zahlung zur Zusage —
    in der Frist, und der Rest nicht mehr als der Skonto —, steht ein Haken
    da; gesetzt wird er bewusst. Die Skonto-Summe kommt aus derselben Liste
    wie der Kopf.
  */
  const zGuthaben = zahlungsStand ? zahlstand(zahlungsStand).guthaben : 0;
  const skontoAngebot = zahlungsStand && zArt !== 'Skonto' && zRichtung === 'eingang'
    ? skontoZumAusgleich(
      {
        ...zahlungsStand,
        skontoBetrag: zahlungen
          ? cent(zahlungen.filter((z) => z.art === 'Skonto').reduce((s, z) => s + z.betrag, 0))
          : zahlungsStand.skontoBetrag,
      },
      zDatum,
      zahlOder(zBetrag, NaN, { negativ: true }),
    )
    : null;

  const zahlungSpeichern = async () => {
    if (!zahlungFuer || !user) return;
    const rueck = zRichtung === 'rueckzahlung';
    const gelesen = leseZahl(zBetrag, { negativ: !rueck });
    if (gelesen.fehler) {
      setZFehler(gelesen.fehler);
      return;
    }
    const eingetragen = gelesen.wert ?? 0;
    if (!Number.isFinite(eingetragen) || eingetragen === 0) {
      setZFehler(rueck ? 'Eine Rückzahlung über null ist keine.' : 'Ein Betrag von null ist kein Zahlungseingang.');
      return;
    }
    /*
      DER ANTEIL FÜR MAHNSPESEN UND ZINSEN — bei einem Eingang höchstens, was
      von der letzten Mahnung noch offen ist; bei einer Rücklastschrift
      höchstens, was darauf eingegangen ist. Die Datenbank prüft dasselbe
      (`app.mahnkosten_passt`, `app.zahlung_nicht_unter_null`).
    */
    let mahnTeil = 0;
    if (!rueck && zMahnFeld && zMahnText.trim() !== '') {
      const m = leseZahl(zMahnText, { negativ: true });
      if (m.fehler || m.wert == null || !Number.isFinite(m.wert)) {
        setZFehler(m.fehler ?? 'Der Anteil für Mahnspesen und Zinsen ist keine Zahl.');
        return;
      }
      mahnTeil = cent(m.wert);
      const zuViel = eingetragen > 0
        ? mahnTeil < 0 || mahnTeil > Math.min(eingetragen, mahnkostenOffen)
        : mahnTeil > 0 || mahnTeil < Math.max(eingetragen, -mahnkostenBezahlt);
      if (zuViel) {
        setZFehler(eingetragen > 0
          ? `Als Mahnspesen und Zinsen lassen sich höchstens ${euro(Math.min(eingetragen, mahnkostenOffen))} verbuchen — so viel ist von der letzten Mahnung noch offen.`
          : `Zurückgebucht werden können höchstens ${euro(Math.min(-eingetragen, mahnkostenBezahlt))} an Mahnspesen und Zinsen — so viel ist darauf eingegangen.`);
        return;
      }
    }
    const aufRechnung = cent(eingetragen - mahnTeil);
    /*
      ZURÜCK GEHT HÖCHSTENS DAS GUTHABEN (M21). Danach ist es erledigt; mehr
      zurückzuzahlen hiesse, eine neue Forderung des Kunden zu erfinden. Wer
      eine Rücklastschrift buchen will, trägt sie als Eingang mit Minus ein.
    */
    if (rueck && cent(eingetragen) > cent(zGuthaben)) {
      setZFehler(`Zurückzuzahlen sind höchstens ${euro(zGuthaben)} — das Guthaben des Kunden.`);
      return;
    }
    /*
      Nur wo noch etwas offen ist. Ist die Rechnung schon bezahlt oder
      storniert, sagt es der Hinweis oben im Dialog bereits — dort ist jede
      Zahlung Guthaben, und das weiß, wer sie einträgt.
    */
    const offen = zahlungsStand ? zahlstand(zahlungsStand).rest : 0;
    const mehr = cent(aufRechnung - offen);
    if (!rueck && offen > 0 && mehr > 0 && zUeberschuss?.betrag !== zBetrag) {
      setZUeberschuss({ betrag: zBetrag, mehr });
      return;
    }
    setZUeberschuss(null);
    const betrag = rueck ? -eingetragen : aufRechnung;
    const zahlung = {
      invoiceId: zahlungFuer.id,
      datum: zDatum,
      betrag: cent(betrag),
      art: zArt,
      hinweis: zHinweis.trim() || undefined,
      erfasstVon: user.uid,
      erfasstVonName: user.name,
    };
    if (mahnTeil !== 0) {
      await createZahlungAufgeteilt(zahlungFuer.companyId, zahlung, {
        mahnkosten: mahnTeil, ...(zSkonto && skontoAngebot ? { skonto: skontoAngebot } : {}),
      });
    } else if (zSkonto && skontoAngebot) {
      await createZahlungMitSkonto(zahlungFuer.companyId, zahlung, skontoAngebot);
    } else {
      await createZahlung(zahlungFuer.companyId, zahlung);
    }
    const neueZahlungen = await listZahlungen(zahlungFuer.companyId, zahlungFuer.id);
    setZahlungen(neueZahlungen);
    setZBetrag('');
    setZHinweis('');
    setZSkonto(false);
    setZMahnTeil(null);
    setZFehler(null);
    setZRichtung('eingang');
    /*
      NACH DER RÜCKZAHLUNG SCHLIESST DER DIALOG (Runde 3, G14). Er blieb offen
      und sah aus wie vorher — man wusste nicht, ob gebucht war. Eine
      Rückzahlung erledigt das Guthaben; danach gibt es hier nichts mehr zu
      tun. Nach einem Eingang bleibt er offen: die nächste Teilzahlung oder der
      Skonto folgt oft gleich, und die Liste darüber zeigt den neuen Stand.
    */
    if (rueck) {
      setZahlungFuer(null);
      toast.success(`Rückzahlung über ${euro(eingetragen)} gebucht`);
      return;
    }
    /*
      DER ANSTOSS ZUM ABSCHLIESSEN (A11, V2): ist mit dieser Zahlung die
      Schluss- oder Einzelrechnung bezahlt und die Baustelle noch offen,
      trägt die Meldung den Weg dorthin — der geführte Abschluss zeigt, was
      noch offen ist. Nur für die, die abschließen dürfen.
    */
    const bezahltJetzt = cent(neueZahlungen.filter((z) => z.art !== 'Mahnkosten').reduce((s, z) => s + z.betrag, 0));
    const schluss = (zahlungFuer.art ?? 'einzel') === 'einzel' || zahlungFuer.art === 'schluss';
    if (schluss && zahlungFuer.projectNumber && isGF(user.role)
      && zahlstand({ ...zahlungFuer, bezahltBetrag: bezahltJetzt }).rest <= 0) {
      const [baustelle] = await listProjectsByNumbers(zahlungFuer.companyId, [zahlungFuer.projectNumber]).catch(() => []);
      if (baustelle && baustelle.status !== 'Abgeschlossen') {
        toast.success(`Zahlung erfasst — ${zahlungFuer.invoiceNumber} ist bezahlt`, {
          label: 'Baustelle abschließen',
          onClick: () => navigate(`/admin-projects/${baustelle.id}?abschliessen=1`),
        });
        return;
      }
    }
    toast.success('Zahlung erfasst');
  };

  const numberTaken = invoiceNumber !== '' && isInvoiceNumberTaken(invoices, invoiceNumber);
  /** Noch keine einzige Rechnung — nur dann darf die Nummer an den alten Kreis anschliessen. */
  const ersteRechnung = !loading && invoices.length === 0;

  /**
   * Rechnet jemand parallel ab, ist der angezeigte Vorschlag im selben Moment
   * überholt. Solange das Feld unangetastet ist, zieht es einfach nach —
   * sonst stünde dort eine rote Meldung „bereits vergeben" über einer Nummer,
   * die der Nutzer nie selbst gewählt hat, und der Knopf bliebe gesperrt.
   */
  useEffect(() => {
    if (!preview || !suggestedNumber) return;
    if (invoiceNumber.trim() !== suggestedNumber) return; // von Hand gesetzt
    const aktuell = nextInvoiceNumber(invoices, vorsaetze.rechnung);
    if (aktuell !== suggestedNumber) {
      setSuggestedNumber(aktuell);
      setInvoiceNumber(aktuell);
    }
  }, [invoices, preview, suggestedNumber, invoiceNumber, vorsaetze.rechnung]);

  /** Der Rabatt in der Form, in der er gespeichert und gedruckt wird. */
  /**
   * Der Steuersatz, der tatsächlich gilt.
   *
   * EINE Stelle, an der aus „Reverse Charge" die Null wird. Stünde die
   * Entscheidung an drei Stellen — Vorschau, gespeicherte Rechnung, PDF —,
   * liefen sie irgendwann auseinander, und der Kunde bekäme einen Beleg mit
   * Steuer über einen Betrag ohne.
   */
  const satz = geltenderSatz(reverseCharge, rates.vatRate);

  /**
   * Ist die Rechnung als Reverse Charge vollständig?
   *
   * Sie SPERRT den Knopf. Anders als bei den Markenfarben ist hier nichts
   * abzuwägen: eine Rechnung ohne die UID des Empfängers belegt den Übergang
   * der Steuerschuld nicht, und der Empfänger kann sie nicht verwenden. Eine
   * Warnung, die man wegklicken kann, führte zu genau der Rechnung, die
   * später berichtigt werden muss.
   */
  const rcPruefung = pruefeReverseCharge(reverseCharge, kundenUid, company?.vatId);
  const uidFormFehler = uidFehler(kundenUid);
  const kundeDerVorschau = (() => {
    const p = projects.find((x) => x.projectNumber === projectNumber);
    return p ? kundeZu(p.customerId, p.customerName) : undefined;
  })();
  const uidWeichtAb =
    !!kundeDerVorschau && !!uidNormalisieren(kundenUid) && !uidFormFehler
    && uidNormalisieren(kundenUid) !== uidNormalisieren(kundeDerVorschau.vatId);
  /*
    DER EMPFÄNGER MUSS VOLLSTÄNDIG SEIN (Runde 3, M9, M10): PLZ und Ort, kein
    „Adresse prüfen“, eine Kundenart. Dieselben Regeln prüft die Datenbank;
    hier stehen sie vor dem Klick, mit dem Weg in die Kundenakte.
  */
  const empfaengerBefund = (() => {
    const p = projects.find((x) => x.projectNumber === projectNumber);
    if (!p) return null;
    const anschrift = kundeDerVorschau?.address?.trim() || p.address || '';
    return empfaengerFehler(kundeDerVorschau, anschrift, kundenUid);
  })();
  /*
    OHNE STEUER UND OHNE ÜBERGANG: der Grund gehört auf den Beleg (§ 11 Abs 1
    Z 3 lit e UStG, offene Punkte A2). Er sperrt den Knopf wie die fehlende
    UID bei Reverse Charge — die Datenbank weist ihn ohnehin ab.
  */
  const brauchtBefreiung = satz === 0 && !reverseCharge;
  const befreiungFehlt = brauchtBefreiung && !steuerbefreiung.trim();
  /*
    Die BETRAGSABHÄNGIGE Pflicht — eine andere Bestimmung als der Übergang der
    Steuerschuld, mit einer anderen Folge: sie kostet den KUNDEN den
    Vorsteuerabzug, nicht den Betrieb seine Steuer.
  */
  const uidPruefung = pruefeEmpfaengerUid({
    bruttoBetrag: preview?.totalBrutto ?? 0,
    reverseCharge,
    uid: kundenUid,
  });

  const rabatt = useMemo(() => {
    const v = zahlOder(discount.value, 0);
    if (!Number.isFinite(v) || v <= 0) return null;
    return { mode: discount.mode, value: v, label: discount.label.trim() || undefined };
  }, [discount]);

  /**
   * Positionen und Rabatt wirken sofort auf die Summen.
   *
   * Wer eine Menge aendert und erst nach dem Speichern sieht, was das kostet,
   * rechnet im Kopf mit — und irrt sich.
   */
  useEffect(() => {
    // Nur an Rabatt und Steuersatz gehaengt; die Positionen rechnen ihre
    // eigenen Aenderungen bereits in setPos mit.
    setPreview((p) => (p ? recalc(p, p.positions, satz, rabatt) : p));
  }, [rabatt, satz]);

  /** Eine Position aendern; die Summen ziehen sofort nach. */
  function setPos(i: number, patch: Partial<InvoicePosition>) {
    setPreview((p) => {
      if (!p) return p;
      const next = p.positions.map((x, k) => (k === i ? { ...x, ...patch } : x));
      return recalc(p, next, satz, rabatt);
    });
  }

  function entfernePos(i: number) {
    setPreview((p) =>
      p ? recalc(p, p.positions.filter((_, k) => k !== i), satz, rabatt) : p,
    );
  }

  /** Einen Vorschlag aus dem ausgegebenen Material als Position übernehmen. */
  function vorschlagUebernehmen(v: MaterialVorschlag) {
    setPreview((p) => (p ? recalc(p, [...p.positions, alsPosition(v)], satz, rabatt) : p));
    setUebernommen((u) => [...u, v.schluessel]);
  }

  /**
   * Die Wartung zum vereinbarten Preis übernehmen. Hat die Rechnung noch
   * keinen Zeitraum, ist der Tag der Ausführung der Leistungstag — wie bei
   * Regie der Tag der Buchung.
   *
   * Die Zeile trägt die Kennung der Wartung (M01e): sie geht mit der Zeile
   * auf die Rechnung und mit ihr wieder weg, wenn jemand sie entfernt.
   */
  function wartungUebernehmen(v: WartungVorschlag) {
    setPreview((p) => (p ? recalc(p, [...p.positions, wartungAlsVorschauzeile(v)], satz, rabatt) : p));
    if (v.am && !leistungVon && !leistungBis) {
      setLeistungVon(v.am);
      setLeistungBis(v.am);
    }
  }

  /** Eigene Zeile anlegen — leer oder als vorbereitete Pauschale. */
  function neuePos(label = '', qty = 1, unit = 'Stk') {
    setPreview((p) =>
      p
        ? recalc(
            p,
            [...p.positions, { label, qty, unit, unitPrice: 0, netto: 0 }],
            satz,
            rabatt,
          )
        : p,
    );
  }

  /**
   * Positionen zusammenstellen und zur Kontrolle anzeigen — noch nichts schreiben.
   *
   * `bis`: nur Belege bis zu diesem Tag (Stichtag, nur bei Regie).
   */
  async function buildPreview(bis?: string) {
    if (!user || !projectNumber) return;
    // Neu zusammengestellt ist eine neue Rechnung, kein Ersatz (V6).
    ersatzBeenden();
    setBusy(true);
    setError(null);
    setHinweis(null);
    setPauschalAus(null);
    setNachAufmass(false);
    setStichtag(null);
    setBelegDaten([]);
    setVorschlaege([]);
    setGutschriften([]);
    setUebernommen([]);
    setWartungVorschlaege([]);
    setOhneBelege(null);
    setAusgabenFehler(false);
    setNachgetragen([]);
    setEntwuerfe([]);
    setSpaeterGetragen([]);
    setSchonOhneSchein([]);
    try {
      /*
        EINE ANZAHLUNG KOMMT NICHT AUS DEN ZEITEINTRÄGEN — es gibt noch keine.

        Sie ist Geld auf eine Leistung, die erst kommt; sie verbraucht deshalb
        auch keine Belege. Genau daran hängt später der Abzug: nur eine
        Rechnung, die nichts verbraucht hat, darf die Schlussrechnung kürzen.
        Stünden hier Stunden drin, wären sie als verrechnet markiert, fielen
        aus der Schlussrechnung heraus — und der Abzug zöge sie ein zweites
        Mal ab.

        Der Betrag steht auf null und ist in der Positionszeile zu setzen. Die
        Null ist dort rot: sie sieht aus wie ein Preis, ist aber eine fehlende
        Entscheidung.
      */
      if (art === 'anzahlung') {
        /*
          ALS ANTEIL VOM ANGEBOT (Testbericht 30.09.2026, M20): mit einem
          angenommenen Angebot steht der Betrag schon da, und der
          voraussichtliche Zeitraum kommt aus Beginn und Ende der Baustelle.
          Ohne Angebot bleibt es bei der Null — siehe `anzahlung.ts`.
        */
        const baustelle = projects.find((x) => x.projectNumber === projectNumber);
        /*
          NACH DER SCHLUSSRECHNUNG KEINE ANZAHLUNG MEHR (Durchsicht
          09.11.2026). Die Schlussrechnung ist schon gestellt und zieht ab,
          was vor ihr kam; eine Anzahlung danach zöge niemand mehr ab, und
          ihre Steuer stünde zweimal auf Belegen (§ 11 Abs 12 UStG). Kommt
          die Abfrage nicht, entsteht keine Vorschau — wie bei den übrigen
          Arten. Die Datenbank weist den Fall ebenso ab.
        */
        const [angebote, derBaustelle] = await Promise.all([
          // Nur die angenommenen, aber alle (A-4): sie tragen den Betrag der Anzahlung.
          baustelle?.id ? listAngenommeneFuerProjekt(user.companyId, baustelle.id) : Promise.resolve([]),
          listInvoicesForProject(user.companyId, projectNumber).catch(() => null),
        ]);
        if (!derBaustelle) {
          setPreview(null);
          setError(
            'Die bisherigen Rechnungen dieser Baustelle konnten nicht geladen werden. Ohne sie lässt '
              + 'sich nicht ausschließen, dass die Schlussrechnung schon gestellt ist — bitte noch '
              + 'einmal vorbereiten.',
          );
          return;
        }
        const schlussDavor = gueltigeSchlussrechnung(derBaustelle, projectNumber);
        if (schlussDavor) {
          setPreview(null);
          setHinweis(nachSchlussrechnungText('anzahlung', schlussDavor.invoiceNumber));
          return;
        }
        const angebot = pauschalAngebot(angebote);
        setAnzahlungOhneAngebot(!angebot);
        await vorschauUebernehmen(
          anzahlungVorschau({ angebot, prozent: anzahlungProzent, baustelle, vatRate: satz }),
        );
        return;
      }
      /**
       * Nur die Eintraege DIESER Baustelle.
       *
       * Vorher wurde jeder Zeiteintrag des Betriebs geladen, um eine einzige
       * Baustelle abzurechnen — bei zwanzig Monteuren und drei Jahren rund
       * 15.000 Dokumente fuer eine Rechnung ueber vielleicht vierzig
       * Stunden. `listEntriesForProjects` sucht ausserdem nach mehreren
       * Schreibweisen der Baustellennummer und findet damit auch Buchungen
       * mit fuehrendem „PR-" aus Altbestaenden — dieselbe Angleichung, die
       * `assembleInvoice` beim Filtern ohnehin vornimmt. Am Ergebnis der
       * Rechnung aendert sich also nichts, nur an der Menge.
       */
      /*
        Scheine und Katalog laufen NEBEN den Zeiteintraegen, nicht davor.

        Sie liefern das Material. Schlaegt eines davon fehl, soll die Rechnung
        trotzdem entstehen — mit den Stunden allein und einem Hinweis, statt
        gar nicht. Ein Betrieb, der abrechnen will, wartet sonst auf eine
        Abfrage, die mit seinen Stunden nichts zu tun hat.
      */
      /*
        WAS SCHON VERRECHNET IST, KOMMT AUS ALLEN RECHNUNGEN DER BAUSTELLE
        (Prüflauf 25.09.2026, P2-03) — nicht aus den fünfzig jüngsten, die
        die Liste gerade zeigt. Stand ein Schein auf einer älteren Rechnung,
        kam sein Material sonst ein zweites Mal auf die Rechnung. Kommt die
        Abfrage nicht, entsteht keine Vorschau: eine, die doppelt verrechnen
        könnte, ist schlechter als keine.
      */
      const baustelle = projects.find((x) => x.projectNumber === projectNumber);
      const nachAngebot =
        baustelle?.billingMode === 'Pauschal' || baustelle?.billingMode === 'Einheitspreis';
      const [entries, scheine, derBaustelle, ausgabenAlle, wartungen] = await Promise.all([
        istAn(company?.modules, 'zeiterfassung') ? listEntriesForProjects(user.companyId, [projectNumber]) : Promise.resolve([]),
        listWorkSheetsForProject(user.companyId, projectNumber).catch(() => {
          setNebenFehler('Die Handwerksscheine');
          return [];
        }),
        listInvoicesForProject(user.companyId, projectNumber).catch(() => null),
        /*
          Was das Lager ausgegeben hat. Vorgeschlagen wird es nur bei Regie;
          Pauschale und Einheitspreis rechnen nach dem Angebot ab — ihre
          Schlussrechnung verknüpft es aber (M2), sonst stünde es nach einem
          Wechsel auf Regie noch einmal im Vorschlag. Kommt es nicht, entsteht
          die Rechnung trotzdem; eine Zeile sagt, was dabei gilt.
        */
        ausgegebenesMaterial(projectNumber).catch(() => {
          setAusgabenFehler(true);
          return [] as Ausgabe[];
        }),
        /*
          Die Wartungen dieser Baustelle — für ihren vereinbarten Preis (M9).
          Kommen sie nicht, entsteht die Rechnung trotzdem; die Zeile oben
          sagt, was fehlt.
        */
        wartungenDerBaustelle(user.companyId, projectNumber).catch(() => {
          setNebenFehler('Die Wartungen dieser Baustelle');
          return [];
        }),
      ]);
      /*
        PREISE NUR FÜR DAS MATERIAL AUF DEN SCHEINEN (19.10.2026) — aus dem
        ganzen Katalog, nicht aus den ersten tausend Artikeln. Vorher fand
        ein Artikel hinter dieser Grenze (nach einem DATANORM-Import) seinen
        Preis nicht und kam mit 0,00 € auf die Rechnung. Dazu die Artikel,
        auf die eine Zeile über ihre Kennung zeigt (seit 24.10.2026): über sie
        kommt der Preis auch nach einer Umbenennung.
      */
      const katalog = await Promise.all([
        katalogNachNamen(
          user.companyId,
          [
            ...scheine.flatMap((s) => (s.material ?? []).map((z) => z.name ?? '')),
            ...ausgabenAlle.map((a) => a.name),
          ],
        ),
        katalogNachIds(
          user.companyId,
          [
            ...scheine.flatMap((s) => (s.material ?? []).flatMap((z) => (z.materialId ? [z.materialId] : []))),
            ...ausgabenAlle.flatMap((a) => (a.materialId ? [a.materialId] : [])),
          ],
        ),
      ])
        .then(([nachName, nachId]) => [...new Map([...nachName, ...nachId].map((m) => [m.id, m])).values()])
        .catch(() => {
          setNebenFehler('Der Materialkatalog');
          return [];
        });
      if (!derBaustelle) {
        setPreview(null);
        setError(
          'Die bisherigen Rechnungen dieser Baustelle konnten nicht geladen werden. Ohne sie lässt '
            + 'sich nicht ausschließen, dass Material ein zweites Mal verrechnet wird — bitte noch '
            + 'einmal zusammenstellen.',
        );
        return;
      }
      /*
        EINE BAUSTELLE HAT EINE SCHLUSSRECHNUNG (Testbericht Runde 6, M7).
        Nach RE-2026-1510 stellte „Neue Rechnung“ wieder eine Schlussrechnung
        über dieselbe Baustelle zusammen. Was nach der Schlussrechnung noch
        geleistet wird, geht als „Rechnung“; soll die Schlussrechnung selbst
        anders aussehen, wird sie storniert und neu ausgestellt. Die
        Datenbank weist eine zweite gültige ebenso ab.
      */
      /*
        Ebenso keine Teilrechnung danach (Durchsicht 09.11.2026): auf eine
        Pauschale wäre sie ein Teilbetrag, den die Schlussrechnung nicht
        mehr abzieht; nach Regie ist das, was nach der Endabrechnung kommt,
        eine „Rechnung“.
      */
      const schonSchluss = art === 'schluss' || art === 'teil' ? gueltigeSchlussrechnung(derBaustelle, projectNumber) : null;
      if (schonSchluss) {
        setPreview(null);
        setHinweis(
          art === 'schluss'
            ? `Für diese Baustelle gibt es schon die Schlussrechnung ${schonSchluss.invoiceNumber}. Eine zweite gibt es `
              + 'nicht: Was danach noch geleistet wurde, bitte als „Rechnung“ zusammenstellen — oder '
              + `${schonSchluss.invoiceNumber} stornieren und die Schlussrechnung neu ausstellen.`
            : nachSchlussrechnungText('teil', schonSchluss.invoiceNumber),
        );
        return;
      }
      // Was auf einer bestehenden Rechnung steht, kommt nicht noch einmal.
      // Ein STORNIERTER Beleg zaehlt dabei nicht — sein Material ist wieder
      // offen.
      /*
        Dazu die Scheine ohne Material, deren Tag eine gültige Rechnung schon
        abgerechnet hat (A1, 12.11.2026): bis dahin verknüpfte die Rechnung
        sie nicht. Ohne diese Regel kämen sie auf die nächste Rechnung und
        zögen deren Leistungszeitraum in einen schon abgerechneten zurück.
      */
      // Dazu die Ersatzscheine verrechneter Scheine (P4): sie erben die Verrechnung.
      const bereitsVerrechnet = mitErsatz(scheine, [
        ...verrechneteScheine(derBaustelle),
        ...inAbgerechnetemZeitraum(scheine, derBaustelle),
      ]);
      const ausWartung = wartungsVorschlaege(wartungen, derBaustelle, projectNumber);
      /*
        DER STICHTAG GILT NUR BEI REGIE. Pauschale und Einheitspreis rechnen
        nach dem Angebot ab; ihre Schlussrechnung verknüpft alle offenen
        Belege, damit danach nichts als „nicht verrechnet“ übrig bleibt.
      */
      const assembled = assembleInvoice(projectNumber, entries, rates, {
        scheine,
        katalog,
        bereitsVerrechnet,
      }, nachtzeitVon(company), nachAngebot ? undefined : bis);
      /*
        PAUSCHALBAUSTELLE: das Angebot ist die Rechnung, nicht die Stunden
        (Launch-Check, K3 — siehe `pauschale.ts`). Auch ohne eine einzige
        gebuchte Stunde: eine Pauschale lässt sich verrechnen, bevor der
        Monteur fertig gebucht hat.
      */
      if (nachAngebot) {
        const einheitspreis = baustelle.billingMode === 'Einheitspreis';
        const angebote = baustelle.id
          // Alle angenommenen (A-4): vorher höchstens 20 Angebote, ein Nachtrag konnte still fehlen.
          ? await listAngenommeneFuerProjekt(user.companyId, baustelle.id)
          : [];
        const schon = art === 'teil' ? null : pauschaleVerrechnetMit(derBaustelle, projectNumber);
        if (schon) {
          setPreview(null);
          setHinweis(
            einheitspreis
              ? `Einheitspreisbaustelle: die Leistung ist mit ${schon} bereits verrechnet. Ein weiteres Aufmaß geht als eigene Rechnung nach Vereinbarung — oder wer die Baustelle in der Akte auf „Regie“ stellt.`
              : `Pauschalbaustelle: die Pauschale ist mit ${schon} bereits verrechnet. Stunden und Material danach sind darin enthalten. Mehrarbeit außerhalb des Angebots verrechnet, wer die Baustelle in der Akte auf „Regie“ stellt — oder als eigene Rechnung nach Vereinbarung.`,
          );
          return;
        }
        const angebot = pauschalAngebot(angebote);
        setPauschalAus(angebot ? `${angebot.quoteNumber} (${euro(angebot.totalNetto)} netto)` : '');
        setNachAufmass(einheitspreis);
        const vorschau = einheitspreis
          ? einheitspreisVorschau(art, assembled, angebot, satz)
          : pauschalVorschau(art, assembled, angebot, satz);
        /*
          BEGINN UND ENDE DER BAUSTELLE, wenn die Belege keinen Zeitraum
          hergeben (Testbericht Runde 6, M8) — siehe `leistungNachAngebot`.
        */
        vorschau.leistung = leistungNachAngebot(vorschau.leistung, baustelle, todayStr());
        /*
          M2: die Pauschale enthält das ausgegebene Material — die Rechnung
          über sie verknüpft es, wie ihre Stunden und Scheine. Die
          Teilrechnung ist ein Teilbetrag und verbraucht nichts.
        */
        if (art !== 'teil') Object.assign(vorschau, ausgabenVerknuepfung(ausgabenAlle));
        await vorschauUebernehmen(vorschau);
        setWartungVorschlaege(ausWartung);
        return;
      }
      /*
        AUSGEGEBENES MATERIAL GEGEN DIE SCHEINE. Abgezogen wird, was auf den
        Scheinen dieser Rechnung steht — und auf Entwürfen, die noch
        unterschrieben werden: ihr Material kommt mit dem Schein. Die Tage
        der Ausgaben gehören in den Leistungszeitraum, denn diese Rechnung
        rechnet sie ab (verknüpft je Ausgabe, M2).
      */
      const ausgaben = bis ? ausgabenAlle.filter((a) => a.datum <= bis) : ausgabenAlle;
      /*
        VERRECHNET IST, WAS DIESE RECHNUNG SIEHT (M2): jede Ausgabe bis zum
        Stichtag, übernommen oder nicht. Was danach ausgegeben wird — auch am
        selben Tag, auch eine spät abgehakte Rüstliste —, bleibt offen.
      */
      Object.assign(assembled, ausgabenVerknuepfung(ausgaben));
      /*
        MIT STICHTAG ZÄHLEN AUCH DIE SPÄTEREN SCHEINE (Testbericht Runde 6,
        M4): was sie über das danach Ausgegebene hinaus tragen, kommt mit
        ihnen auf die nächste Rechnung und wird hier nicht vorgeschlagen.
      */
      const { vorschlaege: vorschlag, spaeterGetragen: spaeterAbgezogen, zurueckVerrechnet } = materialAbgleich(
        ausgaben,
        scheine.filter((s) =>
          ((s.status === 'Unterschrieben' && !bereitsVerrechnet.has(s.id)) || s.status === 'Entwurf')
          && (!bis || s.datum <= bis)),
        katalog,
        bis
          ? {
              ausgaben: ausgabenAlle.filter((a) => a.datum > bis),
              scheine: scheine.filter((s) =>
                s.status === 'Unterschrieben' && !bereitsVerrechnet.has(s.id) && s.datum > bis),
            }
          : undefined,
      );
      if (ausgaben.length > 0) {
        assembled.leistung = leistungszeitraum([
          assembled.leistung?.von, assembled.leistung?.bis, ...ausgaben.map((a) => a.datum),
        ]);
      }
      /*
        NICHTS OFFEN IST KEIN FEHLER (Testbericht Runde 6, M9). Vorher stand
        hier eine Fehlermeldung und keine Vorschau — eine Wartung zum
        Pauschalpreis oder eine vereinbarte Leistung ohne Buchung liess sich
        so gar nicht verrechnen. Jetzt steht die leere Vorschau mit „Position
        hinzufügen“ da. Eine leere Rechnung entsteht trotzdem nie: ohne
        Position oder bei null Euro bleibt der Knopf gesperrt, und die
        Datenbank weist beides ab (`rechnung_anlegen`).
      */
      const nichtsOffen = assembled.positions.length === 0 && vorschlag.length === 0;
      await vorschauUebernehmen(assembled);
      setOhneBelege(
        nichtsOffen
          ? bis
            ? `Bis zum ${datumAT(bis)} gibt es keine offenen Stunden und kein offenes Material für diese Baustelle.`
            : 'Keine offenen Stunden und kein offenes Material für diese Baustelle.'
          : null,
      );
      setWartungVorschlaege(ausWartung);
      setVorschlaege(vorschlag);
      setGutschriften(zurueckVerrechnet);
      setSpaeterGetragen(spaeterAbgezogen);
      setVorschauScheine({
        projectNumber,
        scheine,
        offen: new Set(scheine.filter((s) => s.status === 'Unterschrieben' && !bereitsVerrechnet.has(s.id)).map((s) => s.id)),
      });
      const scheineDerRechnung = scheine.filter((s) => assembled.linkedWorkSheets.includes(s.id));
      const nachgetrageneHier = nachgetrageneScheine(scheineDerRechnung, derBaustelle);
      setNachgetragen(nachgetrageneHier);
      setSchonOhneSchein(schonOhneScheinVerrechnet(scheineDerRechnung, derBaustelle, scheine, nachgetrageneHier));
      setEntwuerfe(offeneEntwuerfe(scheine, ausgaben, bis));
      setBelegDaten([
        ...offeneBelegDaten(projectNumber, entries, scheine, bereitsVerrechnet),
        ...ausgabenAlle.map((a) => a.datum),
      ]);
      if (bis) {
        setStichtag(bis);
        /*
          Der gewählte Tag bleibt „Leistung bis“, auch wenn der letzte Beleg
          davor liegt: der Betrieb hat diesen Zeitraum abgerechnet.
        */
        setLeistungBis(bis);
      }
    } catch {
      setError('Die Positionen konnten nicht geladen werden.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Der gemeinsame Schluss jeder Vorschau — gleich, woraus sie entstanden ist.
   *
   * Hier wird auch geholt, was sich abziehen lässt. Das gehört NEBEN die
   * Positionen und nicht in die Rechnungsliste der Ansicht: abgezogen wird
   * eine Anzahlung, die der Kunde längst bezahlt hat. Sie steht damit weder in
   * den offenen Posten noch verlässlich unter den jüngsten Rechnungen.
   */
  async function vorschauUebernehmen(assembled: AssembledInvoice) {
    /*
      STEUERSATZ UND RABATT GELTEN AUCH FÜR EINE NEU ZUSAMMENGESTELLTE
      VORSCHAU. `assembleInvoice` rechnet mit dem Satz des Betriebs; war
      „Bauleistung“ (Reverse Charge) schon angehakt oder ein Rabatt
      eingetragen, stand danach USt im Betrag bzw. der Rabatt nur im Formular
      — gespeichert wurde eine Rechnung, die dem Formular widersprach
      (Prüflauf 25.09.2026, P2-01).

      Bringt die Vorschau ihren eigenen Rabatt mit (die Pauschale aus dem
      Angebot), steht er ab jetzt auch im Rabattfeld. Vorher ging er bei der
      ersten Änderung einer Position verloren (P2-09).
    */
    const eigenerRabatt = assembled.discount;
    if (eigenerRabatt) {
      setDiscount({
        mode: eigenerRabatt.mode,
        // Ein Textfeld mit zentraler Lesung (M15): mit Komma, wie man schreibt.
        value: zahlAlsText(eigenerRabatt.value),
        label: eigenerRabatt.label ?? '',
      });
    }
    setPreview(recalc(assembled, assembled.positions, satz, eigenerRabatt ?? rabatt));
    setLeistungVon(assembled.leistung?.von ?? '');
    setLeistungBis(assembled.leistung?.bis ?? '');
    setGewaehlteAbzuege([]);
    if (!user) return;
    try {
      const derBaustelle = await listInvoicesForProject(user.companyId, projectNumber);
      const abziehbare = abziehbar(derBaustelle, projectNumber);
      setAbzugsfaehig(abziehbare);
      /*
        DIE SCHLUSSRECHNUNG NENNT DIE TEILRECHNUNGEN, die sie nicht abzieht
        (Testbericht Runde 6, Hinweis 8) — als Textzeile vorn, siehe
        `teilrechnungenText`.
      */
      const teilText = art === 'schluss' ? teilrechnungenText(derBaustelle, projectNumber) : null;
      if (teilText) {
        setPreview((p) => (p
          ? recalc(p, [{ label: teilText, qty: 0, unit: '', unitPrice: 0, netto: 0, art: 'text' }, ...p.positions], satz, eigenerRabatt ?? rabatt)
          : p));
      }
      /*
        OHNE ZEITRAUM AUS DEN SCHEINEN: der aus der Anzahlung (N3). Sie trägt
        „Leistung geplant von–bis“; eine Schlussrechnung mit leerem Feld
        müsste das Büro sonst von Hand abschreiben.
      */
      if (!assembled.leistung) {
        const ausAnzahlung = leistungAusVorrechnungen(abziehbare);
        if (ausAnzahlung) {
          setLeistungVon((v) => v || ausAnzahlung.von);
          setLeistungBis((b) => b || ausAnzahlung.bis);
        }
      }
      setAbzugFehler(false);
    } catch {
      setAbzugsfaehig([]);
      setAbzugFehler(true);
    }
    /*
      Die UID aus den Kundenstammdaten vorbelegen — über den Namen, wie es
      der Buchhaltungs-Export auch tut. Bei verknüpften Baustellen ist er
      aus den Stammdaten kopiert und damit verlässlich gleich geschrieben.
      Findet sich nichts, bleibt das Feld leer und will ausgefüllt werden.
    */
    const baustelle = projects.find((x) => x.projectNumber === projectNumber);
    const treffer = kundeZu(baustelle?.customerId, baustelle?.customerName);
    setKundenUid(treffer?.vatId?.trim() ?? '');
    setUidInKunden(true);
    /*
      DIE BESTELLNUMMER DER LETZTEN RECHNUNG DIESER BAUSTELLE vorbelegen.
      Anzahlung, Teil- und Schlussrechnung gehen auf dieselbe Bestellung;
      sie viermal abzutippen wäre viermal die Gelegenheit für einen Zahlendreher.
    */
    const letzte = invoices
      .filter((r) => r.projectNumber === projectNumber && r.bestellnummer?.trim())
      .sort((x, y) => (y.invoiceDate ?? '').localeCompare(x.invoiceDate ?? ''))[0];
    setBestellnummer(letzte?.bestellnummer?.trim() ?? '');
    const vorschlag = nextInvoiceNumber(invoices, vorsaetze.rechnung);
    setSuggestedNumber(vorschlag);
    setInvoiceNumber(vorschlag);
  }

  /** Die Vorschau schließen und alles für die nächste Rechnung zurücksetzen. */
  function nachDemAusstellen() {
    setPreview(null);
    setProjectNumber('');
    // Die nächste Rechnung beginnt mit den Sätzen und Vorgaben des Betriebs (G1, G-2).
    rechnungsangabenZuruecksetzen();
    setStundenStand((n) => n + 1);
  }

  /**
   * „Stornieren und neu ausstellen“ vorbereiten (V6/F4): die neue Rechnung
   * mit allem aus der alten vorbelegen — Positionen samt eigener Zeilen und
   * Texte, Rabatt, Art und Abzüge, Zeitraum, Konditionen, Empfänger-UID,
   * Bestellnummer, Rücklass, die verrechneten Belege und den Leistungs-
   * nachweis. Storniert wird erst beim Ausstellen, zusammen mit der neuen
   * (`rechnung_ersetzen`); bis dahin gilt die alte unverändert.
   */
  async function ersetzenVorbereiten(alt: WithId<Invoice>, grund: string) {
    if (!user) return;
    setError(null);
    setHinweis(null);
    erstellenOeffnen();
    setProjectNumber(alt.projectNumber);
    setArtWahl(alt.art ?? 'einzel');
    const tage = (von: string, bis?: string | null) =>
      bis ? Math.max(Math.round((Date.parse(`${bis}T00:00:00Z`) - Date.parse(`${von}T00:00:00Z`)) / 86_400_000), 0) : 0;
    setRates({
      ...betriebSaetze,
      vatRate: alt.reverseCharge ? betriebSaetze.vatRate : (alt.vatRate ?? betriebSaetze.vatRate),
      dueDays: tage(alt.invoiceDate, alt.dueDate),
      skontoProzent: alt.skontoProzent ?? 0,
      skontoTage: alt.skontoProzent ? tage(alt.invoiceDate, alt.skontoBis) : 0,
    });
    setReverseCharge(!!alt.reverseCharge);
    setSteuerbefreiung(alt.steuerbefreiung ?? company?.steuerbefreiungVorgabe ?? '');
    setDiscount(alt.discount
      ? { mode: alt.discount.mode, value: zahlAlsText(alt.discount.value), label: alt.discount.label ?? '' }
      : { mode: 'percent', value: '', label: '' });
    setKundenUid(alt.customerVatId ?? '');
    setUidInKunden(false);
    setBestellnummer(alt.bestellnummer ?? '');
    setRuecklassAn(!!alt.ruecklassArt);
    setRuecklassProzent(alt.ruecklassProzent ?? null);
    setRuecklassBis(alt.ruecklassBis ?? '');
    setLeistungVon(alt.leistungVon ?? '');
    setLeistungBis(alt.leistungBis ?? '');
    setAppendDetail(!!alt.leistungsnachweis?.length || (alt.linkedEntries?.length ?? 0) > 0);
    const satzDerAlten = geltenderSatz(!!alt.reverseCharge, alt.vatRate ?? betriebSaetze.vatRate);
    const zeitraum = alt.leistungVon && alt.leistungBis ? { von: alt.leistungVon, bis: alt.leistungBis } : null;
    /*
      DIE ZEITBUCHUNGEN FÜR DEN LEISTUNGSNACHWEIS — nur wenn die alte keinen
      festgehaltenen trägt (vor G6). Mit festgehaltenem gilt der, wie er
      hinausging.
    */
    let eintraege: WithId<TimeEntry>[] = [];
    if (!alt.leistungsnachweis && (alt.linkedEntries?.length ?? 0) > 0) {
      try {
        const ids = new Set(alt.linkedEntries);
        eintraege = (await listEntriesForProjects(user.companyId, [alt.projectNumber])).filter((e) => ids.has(e.id));
      } catch {
        eintraege = [];
      }
    }
    setErsatzNachweis(alt.leistungsnachweis ?? null);
    setPreview(recalc({
      positions: alt.positions ?? [],
      subtotalNetto: alt.subtotalNetto ?? alt.totalNetto,
      discount: alt.discount ?? null,
      discountAmount: alt.discountAmount ?? 0,
      totalNetto: alt.gesamtNetto ?? alt.totalNetto,
      totalVat: alt.gesamtVat ?? alt.totalVat,
      totalBrutto: alt.gesamtBrutto ?? alt.totalBrutto,
      linkedEntries: alt.linkedEntries ?? [],
      linkedOrders: alt.linkedOrders ?? [],
      linkedWorkSheets: alt.linkedWorkSheets ?? [],
      leistung: zeitraum,
      materialOhnePreis: [],
      entries: eintraege,
    }, alt.positions ?? [], satzDerAlten, alt.discount ?? null));
    setErsatz({ alt, grund });
    /*
      DIE ABZÜGE DER ALTEN — die Anzahlungen, die sie abzog, sind nach ihrem
      Storno wieder abziehbar. Bis dahin gilt sie hier schon als storniert,
      sonst stünden ihre Abzüge als „schon abgezogen“ da.
    */
    try {
      const derBaustelle = await listInvoicesForProject(user.companyId, alt.projectNumber);
      const ohneAlte = derBaustelle.map((r) => (r.id === alt.id ? { ...r, paymentStatus: 'Storniert' as const } : r));
      setAbzugsfaehig(abziehbar(ohneAlte, alt.projectNumber));
      setGewaehlteAbzuege((alt.vorrechnungen ?? []).map((v) => v.invoiceId));
      setAbzugFehler(false);
    } catch {
      setAbzugsfaehig([]);
      setAbzugFehler(true);
    }
    const vorschlag = nextInvoiceNumber(invoices, vorsaetze.rechnung);
    setSuggestedNumber(vorschlag);
    setInvoiceNumber(vorschlag);
  }

  /*
    NACH DEM NEULADEN: ein Versuch, dessen Antwort nicht ankam, ist nicht
    vergessen (G2). Die Klärung unten übernimmt ihn.
  */
  useEffect(() => {
    if (!user) return;
    const gemerkt = offenenVersuchLesen(user.companyId, user.uid);
    if (gemerkt) setOffenerVersuch(gemerkt);
  }, [user?.companyId, user?.uid]); // eslint-disable-line react-hooks/exhaustive-deps -- nur beim Wechsel des Kontos

  /**
   * Klären, ob die Rechnung des offenen Versuchs entstanden ist (G2).
   *
   * Die Antwort der Datenbank ist endgültig (`rechnung_versuch_klaeren`):
   * „entstanden“ schließt die Vorschau wie ein gelungenes Ausstellen und
   * bietet das PDF aus dem gespeicherten Beleg an; „nicht entstanden“ gibt
   * das Erstellen wieder frei, die Angaben stehen noch da. Ohne Netz bleibt
   * es offen — ohne Meldung, der nächste Anlauf kommt von selbst.
   */
  async function versuchKlaeren(v: OffenerVersuch, vonHand = false) {
    if (!user || klaerungAktiv.current) return;
    klaerungAktiv.current = true;
    setKlaerungLaeuft(true);
    try {
      const ergebnis = await rechnungVersuchKlaeren(v.kennung);
      offenenVersuchVergessen(user.companyId, user.uid);
      setOffenerVersuch(null);
      if (ergebnis.entstanden) {
        /*
          Die Vorschau dieses Versuchs schließt wie nach dem Ausstellen. Steht
          inzwischen eine andere Baustelle in der Vorschau, bleibt sie — ihre
          Angaben gehören nicht zu dieser Rechnung.
        */
        if (projectNumber === v.baustelle) nachDemAusstellen();
        else setStundenStand((n) => n + 1);
        offeneNeuLaden();
        toast.success(`Rechnung ${ergebnis.invoiceNumber} ist entstanden`);
        const firma = company;
        setPdfNachholen({
          nummer: ergebnis.invoiceNumber,
          geklaert: true,
          erneut: async () => {
            const [inv] = await listInvoicesByIds(user.companyId, [ergebnis.id]);
            if (!inv || !firma) throw new Error('Die Rechnung ist nicht lesbar.');
            await rechnungPdfLaden(firma, inv);
          },
        });
      } else {
        setHinweis('Die unterbrochene Erstellung ist geklärt: es ist keine Rechnung entstanden. Du kannst sie jetzt erstellen.');
      }
    } catch (e) {
      // Weiter unklar: ohne Meldung, außer jemand hat ausdrücklich gefragt.
      if (!(e instanceof RechnungsAntwortUnklar)) setError(grundAus(e, 'Die Erstellung ließ sich nicht klären.'));
      else if (vonHand) toast.error('Noch keine Verbindung — die Klärung läuft weiter, sobald das Netz zurück ist.');
    } finally {
      klaerungAktiv.current = false;
      setKlaerungLaeuft(false);
    }
  }

  /*
    SELBSTTÄTIG: gleich, bei wiederkehrendem Netz und alle 15 Sekunden. Über
    die Referenz die jeweils neueste Fassung — sonst klärte der Takt mit dem
    Stand der Vorschau von vor einer Minute.
  */
  const klaerenNeueste = useRef(versuchKlaeren);
  klaerenNeueste.current = versuchKlaeren;
  useEffect(() => {
    if (!offenerVersuch) return;
    const v = offenerVersuch;
    const anstossen = () => { void klaerenNeueste.current(v); };
    anstossen();
    window.addEventListener('online', anstossen);
    const takt = window.setInterval(anstossen, 15_000);
    return () => {
      window.removeEventListener('online', anstossen);
      window.clearInterval(takt);
    };
  }, [offenerVersuch?.kennung]); // eslint-disable-line react-hooks/exhaustive-deps -- die Kennung trägt den Versuch

  async function confirmInvoice() {
    if (erstellungUnklar || ausstellungLaeuft.current || !user || !company || !preview || !summen || !invoiceNumber || numberTaken || leer) return;
    // Eine UID in falscher Form kommt nicht auf den Beleg (M10); die
    // Datenbank weist sie ebenso ab.
    const uidFalsch = uidFehler(kundenUid);
    if (uidFalsch) {
      setError(uidFalsch);
      return;
    }
    if (zeitraumFehlt || zeitraumVerdreht) {
      setError(zeitraumFehlt
        ? 'Ohne Leistungszeitraum wird die Rechnung nicht erstellt — bitte „Leistung von“ und „Leistung bis“ eintragen.'
        : '„Leistung bis“ liegt vor „Leistung von“ — bitte den Zeitraum berichtigen.');
      return;
    }
    // Runde 3, M9/M10 und H3: dieselben Sperren wie am Knopf, falls er doch erreicht wird.
    if (empfaengerBefund) {
      setError(empfaengerBefund.text);
      return;
    }
    const iban = ibanFehler(company.iban);
    if (iban) {
      setError(`Die IBAN in den Firmendaten ist ungültig: ${iban}`);
      return;
    }
    // Eine Menge oder ein Preis, der sich nicht lesen lässt, steht nicht still
    // als letzte lesbare Zahl auf der Rechnung (M15).
    const unlesbar = unlesbareZahlIn(document);
    if (unlesbar) {
      setError(unlesbar);
      return;
    }
    /*
      EINE NEGATIVE SCHLUSSRECHNUNG IST EINE GUTSCHRIFT, und die gibt es hier
      noch nicht: Zahlungsstand, offene Posten und Mahnlauf rechnen alle mit
      einer Forderung, die man begleichen kann. Abgewiesen statt auf null
      gekappt — gekappt verschwände der Betrag, den der Betrieb dem Kunden
      zurückschuldet, lautlos und zu seinen Gunsten. Die Datenbank weist es
      ebenso ab; hier steht der Grund, bevor die Nummer verbraucht ist.
    */
    if (summen.gutschrift) {
      setError(
        'Die abgezogenen Rechnungen übersteigen die Gesamtleistung. Das wäre eine Gutschrift, '
          + 'und die kann diese App noch nicht — bitte im Büro von Hand klären.',
      );
      return;
    }
    // Ein angehakter Rücklass ohne Satz oder Fälligkeit ginge sonst still verloren.
    if (ruecklassAn && ruecklassArt && (!ruecklass || !ruecklass.bis || ruecklass.bis <= todayStr())) {
      setError('Für den Rücklass fehlen Prozentsatz oder eine Fälligkeit nach dem heutigen Tag.');
      return;
    }
    ausstellungLaeuft.current = true;
    setBusy(true);
    setError(null);
    setHinweis(null);
    let versuchDiesesAusstellens: OffenerVersuch | null = null;
    try {
      const project = projects.find((p) => p.projectNumber === projectNumber);
      const invoiceDate = todayStr();
      /*
        DIESELBE RECHNUNG WIE DIE ZEILE „ZAHLUNG“ DER VORSCHAU (G1): was dort
        stand, kommt so auf den Beleg. Mit Rücklass gilt der Skonto auf den
        Zahlbetrag (seit 10.10.2026, `zugesagterSkonto`).
      */
      const bedingungen = zahlungsbedingungen({
        konditionen: rates,
        rechnungsdatum: invoiceDate,
        art,
        forderungBrutto: summen.totalBrutto,
        ruecklassBetrag: ruecklass?.betrag ?? null,
      });
      const dueDate = bedingungen.zahlungsziel;
      const skonto = bedingungen.skonto;

      /**
       * Nummer JETZT verbindlich ziehen, nicht schon beim Aufbau der Vorschau.
       *
       * Der Vorschlag im Feld stammt aus der Liste im Browser und kann
       * veraltet sein, sobald jemand parallel abrechnet. Erst hier entscheidet
       * eine Transaktion, und erst hier ist die Nummer verbraucht — bräche der
       * Nutzer vorher ab, entstünde sonst eine Lücke im Nummernkreis.
       *
       * Weicht die Eingabe vom Vorschlag ab, hat jemand bewusst eine Nummer
       * gesetzt; die geht mit als Wunsch in die Transaktion.
       *
       * NUMMER, SPERRE UND RECHNUNG IN EINEM AUFRUF (Prüflauf 25.09.2026,
       * P2-04). Vorher waren es drei: Nummer ziehen, Zeiteinträge sperren,
       * anlegen. Ein Abbruch dazwischen hinterliess eine verbrauchte Nummer
       * und gesperrte Stunden ohne Rechnung, und zwei gleichzeitige
       * Abrechnungen verrechneten dieselben Stunden. Jetzt geht alles ganz
       * durch oder gar nicht — und ein Beleg, der inzwischen auf einer
       * anderen Rechnung steht, bricht das Anlegen ab.
       */
      const typedSeq = invoiceSeqOf(invoiceNumber);
      const vonHand = ersteRechnung && invoiceNumber.trim() !== suggestedNumber && typedSeq != null;
      /*
        AN DEN KUNDEN, NICHT AN DIE BAUSTELLE (Prüflauf 25.09.2026, P2-02).
        Als Empfänger stand die Anschrift der Baustelle — die Hausverwaltung
        bekam ihre Rechnung an die Mietwohnung. Jetzt die Anschrift aus dem
        Kundenstamm, wie beim Angebot, und die Baustelle als „Ort der
        Leistung" daneben. Ohne Kunden im Stamm bleibt es, wie es war.
      */
      const kunde = kundeZu(project?.customerId, project?.customerName);
      const uidNeu = uidNormalisieren(kundenUid);
      const uidUebernehmen =
        uidInKunden && !!kunde && !!uidNeu && uidNeu !== uidNormalisieren(kunde.vatId);
      const anschrift = kunde?.address?.trim() || project?.address || '';
      const baustellenOrt = project?.address?.trim();
      const leistungsort =
        baustellenOrt && baustellenOrt !== anschrift.trim() ? baustellenOrt : undefined;
      /*
        JEDER VERSUCH TRÄGT EINE KENNUNG (G2). Bricht die Antwort ab, klärt
        die Ansicht mit ihr, ob die Rechnung entstanden ist — statt das
        Erstellen bis zum Neuladen zu sperren.
      */
      versuchDiesesAusstellens = { kennung: crypto.randomUUID(), baustelle: projectNumber };
      /*
        DER LEISTUNGSNACHWEIS GEHÖRT ZUM BELEG (G6). Gerechnet einmal, hier:
        dieselben Zeilen kommen auf das PDF und an die Rechnung — Nachdruck
        und Belegarchiv drucken sie danach von dort, auch wenn sich eine
        Buchung später ändert. Ohne Haken oder ohne Buchungen: keiner.
      */
      // Beim Ersatz der festgehaltene Nachweis der alten Rechnung (V6), sonst aus den Buchungen.
      const nachweis = appendDetail ? (ersatz && ersatzNachweis ? ersatzNachweis : leistungsnachweisZeilen(preview)) : [];
      const leistungsnachweis = nachweis.length > 0 ? nachweis : null;
      const neueRechnung = {
        projectNumber,
        customerName: project?.customerName ?? '–',
        address: anschrift,
        leistungsort,
        invoiceDate,
        dueDate,
        // Die Kennung der Wartung gehört in die Abdeckung, nicht auf die Zeile.
        positions: ohneWartungskennung(preview.positions),
        vatRate: satz,
        reverseCharge,
        // Leerstring statt undefined: ein fehlendes Feld und ein leeres sind
        // beim Lesen dasselbe — und „nicht angegeben" ist eine Aussage.
        /*
          IMMER MITGESCHRIEBEN, nicht nur bei Reverse Charge. Vorher wurde die
          UID aus dem Kundenstamm geladen, im Formular angezeigt — und beim
          Speichern weggeworfen, sobald der Haken aus war. Über 10.000 € brutto
          ist sie Pflichtangabe (§ 11 Abs 1 Z 2 UStG); darunter schadet sie
          nicht und hilft dem Empfänger beim Zuordnen.
        */
        customerVatId: uidNormalisieren(kundenUid),
        steuerbefreiung: brauchtBefreiung ? steuerbefreiung.trim() : undefined,
        bestellnummer: bestellnummer.trim() || null,
        ruecklassArt: ruecklass?.art ?? null,
        ruecklassProzent: ruecklass?.prozent ?? null,
        ruecklassBetrag: ruecklass?.betrag ?? null,
        ruecklassBis: ruecklass?.bis || null,
        subtotalNetto: preview.subtotalNetto,
        // null statt undefined: „kein Rabatt" soll als bewusster Wert in der
        // Zeile stehen, nicht als fehlendes Feld.
        discount: rabatt,
        discountAmount: preview.discountAmount,
        /*
          DIE FORDERUNG IST DER REST, nicht die volle Leistung. Daran hängen
          offene Posten, Mahnlauf und Zahlungsstand: sie dürfen nicht
          einfordern, was der Kunde auf die Anzahlung längst bezahlt hat.

          Die volle Leistung steht getrennt daneben — sie gehört auf den
          Beleg und in keine Summe der offenen Forderungen. Ohne Abzug bleibt
          sie leer: sie wäre dieselbe Zahl, und die Datenbank weist eine
          zweite Wahrheit über denselben Betrag ab.
        */
        totalNetto: summen.totalNetto,
        totalVat: summen.totalVat,
        totalBrutto: summen.totalBrutto,
        art,
        vorrechnungen: abzuege.length > 0 ? abzuege : undefined,
        gesamtNetto: abzuege.length > 0 ? summen.gesamtNetto : undefined,
        gesamtVat: abzuege.length > 0 ? summen.gesamtVat : undefined,
        gesamtBrutto: abzuege.length > 0 ? summen.gesamtBrutto : undefined,
        skontoProzent: skonto?.skontoProzent ?? null,
        skontoBis: skonto?.skontoBis ?? null,
        paymentStatus: 'Offen',
        // Leerstring statt undefined: ein leeres Feld sagt ehrlich
        // „nicht angegeben".
        leistungVon,
        leistungBis,
        linkedEntries: preview.linkedEntries,
        linkedOrders: preview.linkedOrders,
        linkedRuestPositionen: preview.linkedRuestPositionen,
        // Die Scheine, deren Material eingeflossen ist. Sie sind damit
        // verbraucht — bis diese Rechnung storniert wird.
        linkedWorkSheets: preview.linkedWorkSheets,
        // Die Wartungen, deren Zeile noch in der Vorschau steht (M01e) — beim Ersatz die der alten (V6).
        linkedWartungen: ersatz ? (ersatz.alt.linkedWartungen ?? []) : wartungenDerPositionen(preview.positions),
        leistungsnachweis,
      } satisfies Parameters<typeof rechnungAusstellen>[1];
      /*
        STORNIEREN UND NEU AUSSTELLEN IN EINEM ZUG (V6): scheitert das
        Ausstellen, bleibt auch der Storno aus — die alte gilt weiter.
      */
      const { id: neueId, invoiceNumber: reserved } = ersatz
        ? await rechnungErsetzen(user.companyId, { id: ersatz.alt.id, grund: ersatz.grund }, neueRechnung, {
            praefix: vorsaetze.rechnung,
            versuch: versuchDiesesAusstellens.kennung,
          })
        : await rechnungAusstellen(user.companyId, neueRechnung, {
            praefix: vorsaetze.rechnung,
            desired: vonHand ? typedSeq : undefined,
            versuch: versuchDiesesAusstellens.kennung,
          },
          /*
            G-5: die Minuten je Zeitbuchung, wie diese Vorschau sie sah. Hat
            jemand eine Buchung inzwischen geändert, weist die Datenbank ab,
            statt die alte Dauer zu verrechnen und die neue zu sperren. Beim
            Ersatz (oben) nicht nötig: die Buchungen der alten Rechnung sind
            bis zu ihrem Storno gesperrt.
          */
          zeitbuchungenMinuten(preview.linkedEntries, preview.entries));
      const ersetzt = ersatz?.alt;

      // Ab jetzt steht die Rechnung. PDF-Ausgabe ist ein unabhängiger Folgeschritt.
      const pdfErzeugen = async () => {
        // jsPDF erst hier nachladen — es wiegt mehrere hundert Kilobyte und
        // gehoert nicht ins Paket, das jeder Monteur beim Anmelden zieht.
        const { downloadInvoicePdf } = await import('./pdf');
        downloadInvoicePdf({
          company,
          project: {
            customerName: project?.customerName ?? '–',
            address: anschrift,
            projectNumber,
          },
          leistungsort,
          invoiceNumber: reserved,
          invoiceDate,
          dueDate,
          // Der GEÄNDERTE Zeitraum, nicht der abgeleitete: auf dem Beleg steht,
          // was im Feld steht.
          assembled: {
            ...preview,
            leistung: leistungVon && leistungBis ? { von: leistungVon, bis: leistungBis } : null,
          },
          appendDetail,
          leistungsnachweis,
          vatRate: satz,
          reverseCharge,
          // `assembled` trägt die volle Leistung; den Rest rechnet das PDF
          // daraus selbst — so können Beleg und Datensatz nicht auseinanderlaufen.
          art,
          vorrechnungen: abzuege,
          /*
            IMMER MITGESCHRIEBEN, nicht nur bei Reverse Charge. Vorher wurde die
            UID aus dem Kundenstamm geladen, im Formular angezeigt — und beim
            Speichern weggeworfen, sobald der Haken aus war. Über 10.000 € brutto
            ist sie Pflichtangabe (§ 11 Abs 1 Z 2 UStG); darunter schadet sie
            nicht und hilft dem Empfänger beim Zuordnen.
          */
          customerVatId: uidNormalisieren(kundenUid),
          steuerbefreiung: brauchtBefreiung ? steuerbefreiung.trim() : undefined,
          bestellnummer: bestellnummer.trim() || undefined,
          ruecklass: ruecklass ? { art: ruecklass.art, prozent: ruecklass.prozent, betrag: ruecklass.betrag, bis: ruecklass.bis } : null,
          skonto,
        });
      };
      try { await pdfErzeugen(); }
      catch { setPdfNachholen({ nummer: reserved, erneut: pdfErzeugen }); }

      nachDemAusstellen();
      toast.success(ersetzt
        ? `Rechnung ${reserved} erstellt — ${ersetzt.invoiceNumber} ist storniert`
        : `Rechnung ${reserved} erstellt`);
      /*
        WAR AUF DIE ALTE SCHON GEZAHLT, ist das jetzt ein Guthaben — die
        Stornorechnung sagt „verrechnen“. Angeboten wird, es gleich auf die
        neue umzubuchen (V7); entschieden wird bewusst.
      */
      const schonBezahlt = ersetzt ? cent(ersetzt.bezahltBetrag ?? 0) : 0;
      if (ersetzt && schonBezahlt > 0) {
        setUmbuchungAngebot({
          vonId: ersetzt.id, vonNummer: ersetzt.invoiceNumber, aufId: neueId, aufNummer: reserved,
          betrag: cent(Math.min(schonBezahlt, summen.totalBrutto)),
        });
      }
      /*
        DIE KORRIGIERTE UID IN DEN KUNDEN (Testbericht 30.09.2026, M10) — nur
        auf Wunsch und erst, wenn die Rechnung steht. Schlägt es fehl, ist die
        Rechnung trotzdem richtig; gesagt wird es dennoch.
      */
      if (uidUebernehmen && kunde) {
        try {
          await updateCustomer(user.companyId, kunde.id, { vatId: uidNeu, kundenart: 'unternehmen' });
          setKunden((alle) =>
            alle.map((k) => (k.id === kunde.id ? { ...k, vatId: uidNeu, kundenart: 'unternehmen' } : k)),
          );
          toast.success(`UID ${uidNeu} beim Kunden ${kunde.name} gespeichert`);
        } catch (err) {
          toast.error(grundAus(err, 'Die UID konnte nicht beim Kunden gespeichert werden.'));
        }
      }
    } catch (e) {
      if (e instanceof RechnungsAntwortUnklar && versuchDiesesAusstellens) {
        offenenVersuchMerken(user.companyId, user.uid, versuchDiesesAusstellens);
        setOffenerVersuch(versuchDiesesAusstellens);
      }
      /*
        Die Datenbank sagt genau, woran es lag — welche Nummer belegt ist
        und welche frei wäre, oder dass ein Beleg inzwischen verrechnet ist.
        Diese Auskunft ist mehr wert als ein Sammelsatz. Eine unterbrochene
        Antwort allein beweist dagegen keinen Rollback der Transaktion.
      */
      setError(e instanceof RechnungsAntwortUnklar ? null :
        grundAus(
          e,
          'Die Erstellung konnte nicht bestätigt werden. Bitte zuerst die Rechnungsliste prüfen, bevor erneut erstellt wird.',
        ),
      );
    } finally {
      ausstellungLaeuft.current = false;
      setBusy(false);
    }
  }

  /* Die Grundlage des Mahndialogs, sobald er für eine Rechnung aufgeht (G3). */
  const mahnFuerId = mahnFuer?.id;
  useEffect(() => {
    if (!user || !mahnFuerId) {
      setMahnGrundlage(null);
      return;
    }
    let weg = false;
    Promise.all([listZahlungen(user.companyId, mahnFuerId), listMahnungenZurRechnung(user.companyId, mahnFuerId)])
      .then(([zahlungenDerRechnung, frueher]) => {
        if (!weg) setMahnGrundlage({ fuer: mahnFuerId, zahlungen: zahlungenDerRechnung, frueher });
      })
      // Ohne Grundlage zeigt der Dialog die Zinsen wie bisher; das Schreiben lädt selbst und bricht sonst ab.
      .catch(() => { if (!weg) setMahnGrundlage(null); });
    return () => { weg = true; };
  }, [user?.companyId, mahnFuerId]); // eslint-disable-line react-hooks/exhaustive-deps -- die Kennung trägt die Rechnung

  /** Der Kunde einer Rechnung im Stamm — über die Baustelle, sonst über den Namen. */
  function kundeDerRechnung(inv: Invoice) {
    return kundeZu(projects.find((p) => p.projectNumber === inv.projectNumber)?.customerId, inv.customerName);
  }

  /**
   * Die Verzugszinsen einer Mahnung — einmal gerechnet für Dialog und Beleg,
   * damit beide dieselbe Zahl tragen. Unternehmer ist, wer eine UID hat: auf
   * der Rechnung oder im Kundenstamm.
   */
  function istUnternehmer(inv: Invoice) {
    return istUnternehmerKunde(kundeDerRechnung(inv), inv.customerVatId);
  }

  function zinsenFuer(inv: Invoice, stufe: Mahnstufe, datum: string, zahlungen?: Zahlungseingang[]) {
    return verzugszinsen({
      /*
        JEDER TAG AUF DEN BETRAG, DER AN IHM OFFEN WAR (G3): mit den Eingängen
        auf die Rechnung (ohne Mahnkosten — sie begleichen die Mahnung).
      */
      zahlungen: zahlungen?.filter((z) => z.art !== 'Mahnkosten').map((z) => ({ datum: z.datum, betrag: z.betrag })),
      stufe,
      // Ohne einen Rücklass, der noch nicht fällig ist (seit 05.10.2026).
      rest: mahnbar(inv, datum).rest,
      faellig: mahnbar(inv, datum).faellig,
      bis: datum,
      unternehmer: istUnternehmer(inv),
      basiszinssatz: company?.rates?.basiszinssatz,
      basiszinssatzAb: company?.rates?.basiszinssatzAb,
      basiszinssaetze: company?.rates?.basiszinssaetze,
      zentral: zentralerBasiszins,
    });
  }

  /**
   * Eine Mahnung erzeugen und festhalten.
   *
   * IN DIESER REIHENFOLGE: erst der Beleg, dann der Vermerk. Scheitert das
   * PDF, ist schlimmstenfalls nichts geschehen — umgekehrt stünde die
   * Rechnung als gemahnt da, ohne dass je ein Schreiben entstanden wäre, und
   * die nächste Stufe begänne bei zwei.
   */
  async function mahnen(gezeigt: WithId<Invoice>, frist: string) {
    if (!company || !user) return;
    const stufe = naechsteStufe(gezeigt);
    if (!stufe) return;
    /*
      OHNE KUNDENART KEINE MAHNUNG (Runde 3, M10): Zinsen und Mahnspesen
      hängen an ihr. Die Datenbank weist die Mahnstufe ebenso ab; hier steht
      es, bevor ein Beleg entsteht.
    */
    const kundeVorher = kundeDerRechnung(gezeigt);
    if (kundenartFehlt(kundeVorher, gezeigt.customerVatId)) {
      setError(`Für ${kundeVorher!.name} ist keine Kundenart hinterlegt (Privatperson oder Unternehmen) — bitte vor dem Mahnen in der Kundenakte festlegen.`);
      return;
    }
    setBusy(true);
    setError(null);
    setHinweis(null);
    try {
      const heute = todayStr();
      /*
        VOR DEM BELEG DER STAND, DER GILT (11.10.2026). Was die Seite zeigt,
        kann alt sein: eine Zahlung, ein Storno oder eine Mahnung von einem
        anderen Gerät, seit sie geladen hat. Der Beleg geht hinaus, BEVOR die
        Datenbank ihn festhält — sie weist eine überholte Mahnung zwar ab,
        aber dann hätte man das Schreiben schon in der Hand. Darum hier
        geprüft und gerechnet an der frisch gelesenen Rechnung; nach einer
        Teilzahlung steht so auch der richtige Rest auf dem Beleg. Ohne Netz
        entsteht kein Beleg mehr, den danach niemand festhalten kann.
      */
      /*
        Dazu die Eingänge und die früheren Mahnungen (G3): das Schreiben
        fordert die Mahnkosten der ganzen Rechnung und nennt, was davon
        schon bezahlt ist — gerechnet wie die Verbuchung.
      */
      const [[inv], zahlungenDerRechnung, frueher] = await Promise.all([
        listInvoicesByIds(user.companyId, [gezeigt.id]),
        listZahlungen(user.companyId, gezeigt.id),
        listMahnungenZurRechnung(user.companyId, gezeigt.id),
      ]);
      const pruefung = inv ? darfMahnen(inv, heute) : { moeglich: false, grund: 'Die Rechnung ist nicht mehr da.' };
      if (!inv || !pruefung.moeglich || naechsteStufe(inv) !== stufe) {
        const grund = pruefung.moeglich ? `Sie ist schon mit Stufe ${inv!.mahnstufe} gemahnt.` : pruefung.grund;
        setError(`Die Rechnung hat sich inzwischen geändert: ${grund} Es wurde keine Mahnung erzeugt.`);
        setMahnFuer(null);
        offeneNeuLaden();
        return;
      }
      const unternehmer = istUnternehmer(inv);
      const { mahnungInhalt, mahnungPdfAusInhalt, mahnungDateiname } = await import('./mahnungPdf');
      /*
        DIE MAHNUNG GEHT AN DIE ANSCHRIFT DES KUNDEN (P2-02) — heute, aus dem
        Stamm. Ältere Rechnungen tragen als Anschrift die der Baustelle; ein
        umgezogener Kunde bekäme sonst die Mahnung an die alte. Ohne Kunden
        im Stamm bleibt die Anschrift der Rechnung.
      */
      const kunde = kundeDerRechnung(inv);
      /*
        DER INHALT WIRD EINMAL GERECHNET und so gedruckt wie gespeichert —
        Archiv und erneutes Laden zeigen danach genau dieses Schreiben.
      */
      const inhalt = mahnungInhalt({
        company,
        invoice: inv,
        stufe,
        datum: heute,
        frist,
        adresse: kunde?.address?.trim() || inv.address,
        kundenUid: inv.customerVatId,
        zinsen: zinsenFuer(inv, stufe, heute, zahlungenDerRechnung),
        unternehmer,
        frueher,
        mahnkostenBezahlt: cent(zahlungenDerRechnung.filter((z) => z.art === 'Mahnkosten').reduce((s, z) => s + z.betrag, 0)),
      });
      const blob = await mahnungPdfAusInhalt(company, inhalt);
      /*
        DERSELBE WEG WIE BEIM HANDWERKSSCHEIN, nicht ein zweiter.

        `shareOrDownloadPdf` bietet auf dem Tablet zuerst das TEILEN an — und
        genau so geht eine Mahnung im Betrieb hinaus: als Anhang einer Mail
        vom Gerät, an dem man gerade sitzt. Ein selbst geschriebener Download
        hätte das nicht gekonnt, und zwei Wege zum selben Ziel laufen
        auseinander.
      */
      const { shareOrDownloadPdf } = await import('@/features/worksheets/worksheetPdf');
      await shareOrDownloadPdf(blob, mahnungDateiname(inv, stufe));

      // Festgehalten wird, was die Mahnung an Kosten verlangt — Spesen oder Pauschale.
      const mahnungId = await mahnungFesthalten(inv.id, {
        stufe, gemahntAm: heute, frist, spesen: inhalt.kosten, inhalt,
      });
      // Das Abzeichen im Menü zählt mit: diese Rechnung ist bis zum Ablauf
      // der neuen Frist keine fällige Mahnung mehr. Ebenso der Mahnlauf.
      void postenNeuLaden();
      offeneNeuLaden();
      /*
        PER MAIL GLEICH DANACH (F16, Nacharbeit): Stufe und `gemahnt_am` hat
        das Festhalten eben gesetzt — genau wie bisher. Die Mail schickt
        dieses gespeicherte Schreiben, sie mahnt nicht ein zweites Mal.
      */
      const erzeugt: Mahnung = {
        id: mahnungId, companyId: inv.companyId, invoiceId: inv.id, stufe, datum: heute, frist, spesen: inhalt.kosten, inhalt,
      };
      toast.success(`${TEXTE[stufe].titel} erzeugt`, einblick ? undefined : {
        label: 'Per Mail senden',
        onClick: () => setMahnMail({ inv, m: erzeugt }),
      });
      setMahnFuer(null);
    } catch (err) {
      /*
        DER FEHLER GEHÖRT IN DEN DIALOG (Durchsicht 09.11.2026). `mahnen`
        läuft nur aus dem Mahndialog, und der bleibt bei einem Fehler offen;
        die Meldung stand bisher dahinter auf der Seite, der Dialog sah
        unverändert aus — und ein zweiter Klick erzeugte ein zweites
        Schreiben. `ConfirmDialog` zeigt, was hier geworfen wird.
      */
      throw new Error(grundAus(err, 'Die Mahnung konnte nicht erzeugt werden.'));
    } finally {
      setBusy(false);
    }
  }

  /*
    DIE MAHNUNGEN DER OFFENEN RECHNUNG — nur, wenn sie gemahnt ist. Neu
    geholt, sobald eine weitere Stufe dazukommt (`gemahntAm`, `mahnstufe`):
    sonst fehlte die gerade erzeugte Mahnung in der Liste.
  */
  const detailId = detailFuer?.id;
  const detailStand = detailId
    ? [...invoices, ...offeneRechnungen].find((i) => i.id === detailId) ?? detailFuer
    : null;
  const detailMahnKey = detailStand?.mahnstufe ? `${detailId}|${detailStand.mahnstufe}|${detailStand.gemahntAm ?? ''}` : null;
  useEffect(() => {
    if (!user || !detailId || !detailMahnKey) {
      setDetailMahnungen(null);
      return;
    }
    let weg = false;
    listMahnungenZurRechnung(user.companyId, detailId)
      .then((liste) => { if (!weg) setDetailMahnungen({ fuer: detailId, liste }); })
      // Ohne Liste bleibt die Zeile „Gemahnt“ — die Rechnung selbst ist lesbar.
      .catch(() => { if (!weg) setDetailMahnungen(null); });
    return () => { weg = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- detailMahnKey trägt Rechnung und Stand
  }, [user?.companyId, detailMahnKey]);

  /**
   * Die jüngste Mahnung der Rechnung per Mail (F16, Nacharbeit) — frisch
   * gelesen: nur sie lässt die Datenbank hinaus, eine ältere Stufe nach einer
   * neueren nähme die Mahnung zurück.
   */
  async function mahnungMailOeffnen(inv: WithId<Invoice>) {
    if (!user) return;
    try {
      const liste = await listMahnungenZurRechnung(user.companyId, inv.id);
      const juengste = [...liste].sort((x, y) => y.stufe - x.stufe || y.datum.localeCompare(x.datum)
        || (y.angelegtAm ?? 0) - (x.angelegtAm ?? 0))[0];
      if (!juengste) {
        toast.error(`Zu ${inv.invoiceNumber} ist keine Mahnung gespeichert.`);
        return;
      }
      setMahnMail({ inv, m: juengste });
    } catch (err) {
      toast.error(grundAus(err, 'Die Mahnungen der Rechnung ließen sich nicht laden.'));
    }
  }

  /** Eine gespeicherte Mahnung erneut als PDF — genau das Schreiben von damals. */
  async function mahnungErneutLaden(id: string) {
    if (!company) return;
    const m = detailMahnungen?.liste.find((x) => x.id === id);
    if (!m) return;
    try {
      await mahnungPdfLaden(company, m);
    } catch (err) {
      toast.error(grundAus(err, 'Die Mahnung konnte nicht geladen werden.'));
    }
  }

  /**
   * Die Stornorechnung als PDF — beim ersten Mal wird sie ausgestellt, danach
   * nur neu gedruckt. Wirft, damit der Dialog beim Fehler offen bleibt.
   */
  /** Der Tag der Stornorechnung, TT.MM.JJJJ — `stornoAm` ist ein Zeitpunkt. */
  function stornoDatum(inv: Invoice): string {
    // Runde 3, M7: dieselbe Quelle wie Ausgangsbuch, BMD-Stapel und Archiv.
    const t = stornoBelegTag(inv);
    return t ? datumAT(t) : '—';
  }

  async function stornorechnungDrucken(inv: WithId<Invoice>) {
    if (!company || !user) return;
    const nummer = inv.stornoNummer ?? (await stornorechnungAusstellen(inv, vorsaetze.rechnung));
    /*
      BEIM ERSTEN DRUCK DER FRISCHE STAND (G8): Tag und bezahlter Betrag, wie
      die Datenbank sie eben festgehalten hat — so ist der erste Druck
      derselbe Beleg wie jeder Nachdruck.
    */
    const beleg = inv.stornoNummer
      ? inv
      : ((await listInvoicesByIds(user.companyId, [inv.id]))[0] ?? inv);
    const { buildStornoPdf, stornoDateiname } = await import('./stornoPdf');
    // Beim ersten Druck wird sie eben ausgestellt — mit den heutigen Daten,
    // die die Datenbank gerade festgehalten hat. Danach gilt ihr Stand.
    const firma = inv.stornoNummer ? await belegFirma(company, inv.stornoAusstellerStand) : company;
    const blob = await buildStornoPdf({ company: firma, invoice: beleg, nummer });
    const { shareOrDownloadPdf } = await import('@/features/worksheets/worksheetPdf');
    await shareOrDownloadPdf(blob, stornoDateiname(nummer));
    if (!inv.stornoNummer) toast.success(`Stornorechnung ${nummer} ausgestellt`);
  }

  /** Eine bereits erstellte Rechnung erneut als PDF ausgeben. */
  async function redownload(inv: WithId<Invoice>) {
    if (!company) return;
    try {
      await rechnungPdfLaden(company, inv);
    } catch (err) {
      toast.error(grundAus(err, 'Das PDF konnte nicht erzeugt werden.'));
      return;
    }
    toast.success('PDF erneut erzeugt');
  }

  /**
   * Der Mahnlauf: was heute zu mahnen ist, dringlichstes zuerst.
   *
   * Gerechnet aus denselben Rechnungen, die die Liste unten zeigt — keine
   * zweite Abfrage. Der Lauf ist eine Sicht auf den Bestand, kein eigener
   * Datenstand, der auseinanderlaufen könnte.
   */
  const lauf = useMemo(
    () => mahnlauf(offeneRechnungen, todayStr(), company?.rates, istUnternehmer),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- istUnternehmer liest Kunden und Baustellen
    [offeneRechnungen, company?.rates, kunden, projects],
  );

  /*
    SICHTEN AUS DER ADRESSE (Startseite, Nachtest 01.10.2026): „Mahnung
    fällig“ zeigt genau die Rechnungen des Mahnlaufs, „bezahlt heute“ und
    „bezahlt im Monat“ die mit einem Zahlungseingang in diesem Zeitraum —
    über ALLE Rechnungen, nicht nur die zuletzt geladenen.
  */
  const [zahlSicht, setZahlSicht] = useState<{ sicht: RechnungsSicht; zeilen: WithId<Invoice>[] } | null>(null);
  useEffect(() => {
    if (!user || (sicht !== 'bezahlt-heute' && sicht !== 'bezahlt-monat')) {
      setZahlSicht(null);
      return;
    }
    let weg = false;
    const heute = todayStr();
    const von = sicht === 'bezahlt-heute' ? heute : `${heute.slice(0, 7)}-01`;
    void (async () => {
      try {
        // Skonto und Umbuchung (V7) sind kein Geld, das kam.
        const zahlungen = (await listZahlungenImZeitraum(user.companyId, von, heute))
          .filter((z) => z.art !== 'Skonto' && z.art !== 'Umbuchung');
        const ids = [...new Set(zahlungen.map((z) => z.invoiceId))];
        const zeilen = ids.length ? await listInvoicesByIds(user.companyId, ids) : [];
        if (!weg) {
          setZahlSicht({
            sicht,
            zeilen: zeilen
              .filter((i) => i.paymentStatus !== 'Storniert')
              .sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber)),
          });
        }
      } catch {
        if (!weg) setZahlSicht({ sicht, zeilen: [] });
      }
    })();
    return () => {
      weg = true;
    };
  }, [user, sicht, invoices]);
  const liste = useMemo(() => {
    if (sicht === 'mahnung-faellig') return lauf.zeilen.map((z) => z.rechnung as WithId<Invoice>);
    if (sicht === 'bezahlt-heute' || sicht === 'bezahlt-monat') {
      return zahlSicht?.sicht === sicht ? zahlSicht.zeilen : [];
    }
    return visible;
  }, [sicht, lauf, zahlSicht, visible]);

  /**
   * Unterschriebene Leistung, für die nie eine Rechnung geschrieben wurde.
   *
   * DIE LETZTE OFFENE STELLE IM KREIS. Die Rechnung merkt sich seit jeher,
   * welche Scheine sie verbraucht hat; gelesen wurde das nur, um beim
   * Zusammenstellen nichts doppelt zu verrechnen. Die Umkehrung fehlte — und
   * sie ist die betrieblich wichtigere: das ist kein Buchhaltungsfehler, den
   * man später sieht, sondern Geld, das nie eingefordert wird.
   */
  const offeneLeistung = useMemo(
    () => unverrechnetZeilen(unverrechnetDB ?? [], todayStr()),
    [unverrechnetDB],
  );

  /*
    SCHEINE UND STUNDEN IN EINER LISTE, älteste zuerst. Die Scheine nur, wenn
    ihre Grundlagen da sind (offene Forderungen, Abdeckung) — sonst stünden
    längst verrechnete als offen da. Die Stunden hängen an keiner der beiden:
    ob eine Buchung verrechnet ist, steht an der Buchung selbst.
  */
  /*
    ALLES, NICHT NUR DAS ÜBER VIER WOCHEN (Testbericht Runde 6, M2). Die
    Startseite zählt seit dem 25.10. alles Nicht-Verrechnete und führt
    hierher — hier standen aber nur die alten, und die übrigen waren von
    nirgends zu sehen. Jetzt steht hier dieselbe Menge; was über vier Wochen
    alt ist, trägt den Achtung-Zustand wie auf der Startseite.
  */
  /*
    EINE ZEILE JE BAUSTELLE (A2, 12.11.2026): Schein und Stunden derselben
    Baustelle standen als zwei Zeilen da, mit demselben Knopf, und der Titel
    zählte dieselbe Arbeit doppelt. Verrechnet wird eine Baustelle — sie
    steht einmal da, mit allem, was offen ist (`nichtVerrechnetJeBaustelle`).
  */
  const nichtVerrechnet = useMemo(() => {
    // Die Liste kommt seit P3 fertig aus der Datenbank; offene Forderungen braucht sie nicht mehr.
    const scheine = !abdeckungFehler && unverrechnetDB !== null ? offeneLeistung : [];
    const stunden = istAn(company?.modules, 'zeiterfassung') && offeneStunden
      ? unverrechneteStundenZeilen(offeneStunden, todayStr())
      : [];
    return nichtVerrechnetJeBaustelle(scheine, stunden);
  }, [abdeckungFehler, unverrechnetDB, offeneLeistung, offeneStunden, company?.modules]);

  const zeigtUnverrechnet = !nurLesen && nichtVerrechnet.length > 0;
  const zeigtMahnlauf = !nurLesen && !forderungenFehler && (lauf.zeilen.length > 0 || lauf.ausgereizt.length > 0);
  /*
    Ein Weg von außen (`?zeige=…`) landet bei seiner Karte, nicht oben über
    der Liste — einmal, sobald sie da ist; danach rollt die Seite nicht mehr
    von selbst.
  */
  const gezeigt = useRef(false);
  const zeigeDa = zeige === 'unverrechnet' ? zeigtUnverrechnet : zeige === 'mahnlauf' ? zeigtMahnlauf : false;
  useEffect(() => {
    if (!zeige || !zeigeDa || gezeigt.current) return;
    gezeigt.current = true;
    document.getElementById(zeige === 'unverrechnet' ? 'nicht-verrechnet' : 'mahnlauf')?.scrollIntoView({ block: 'start' });
  }, [zeige, zeigeDa]);

  /**
   * Stellt dieser Betrieb überhaupt Anzahlungen und Teilrechnungen?
   *
   * Ist der Haken aus, gibt es die Auswahl nicht — und damit auch keine
   * andere Art als die Einzelrechnung. ABGELEITET und nicht bloss
   * ausgeblendet: dreht jemand die Einstellung ab, während hier eine
   * Schlussrechnung vorbereitet wird, entstünde sonst ein Beleg über eine
   * Einstellung, die es nicht mehr gibt.
   */
  const artWaehlbar = !!company?.rechnungsarten;
  const art: RechnungsArt = artWaehlbar ? artWahl : 'einzel';

  /**
   * Die gewählten Abzüge als Kopie, wie sie auf dem Beleg stehen.
   *
   * Aus `abzugsfaehig` und nicht aus der Rechnungsliste der Ansicht: nur die
   * Baustellenabfrage kennt auch die längst bezahlte Anzahlung.
   */
  /*
    NUR WAS DIESELBE STEUERBEHANDLUNG TRÄGT (Prüflauf 25.09.2026, P2-08).
    Eine Anzahlung mit USt lässt sich nicht von einer Reverse-Charge-
    Schlussrechnung abziehen und umgekehrt — sie wird darunter benannt statt
    angeboten. Ein schon gesetzter Haken fällt mit heraus, wenn jemand
    „Bauleistung" danach umstellt.
  */
  const steuer = useMemo(
    () => nachSteuer(abzugsfaehig, reverseCharge, { dieser: satz, ohneAngabe: betriebSaetze.vatRate }),
    [abzugsfaehig, reverseCharge, satz, betriebSaetze],
  );
  /*
    BEI DER SCHLUSSRECHNUNG KEIN HÄKCHEN, SONDERN PFLICHT (Testbericht
    30.09.2026, K2). Anzahlungen und Teilrechnungen werden abgezogen, ohne
    dass jemand daran denken muss, und lassen sich nicht abwählen — die
    Datenbank wiese die Rechnung sonst ab.
  */
  const pflicht = useMemo(
    () => (art === 'schluss' ? steuer.passend.filter(pflichtAbzug).map((r) => r.id) : []),
    [art, steuer],
  );
  const abzuege = useMemo(
    () =>
      steuer.passend
        .filter((r) => gewaehlteAbzuege.includes(r.id) || pflicht.includes(r.id))
        .map(alsVorrechnung),
    [steuer, gewaehlteAbzuege, pflicht],
  );

  /**
   * Was diese Rechnung fordert — die volle Leistung minus die Abzüge.
   *
   * EINE STELLE, DREI VERWENDUNGEN: Vorschau, gespeicherte Rechnung und PDF.
   * Rechnete jede für sich, stünde auf dem Beleg irgendwann eine andere Zahl
   * als in den offenen Posten.
   */
  const summen = useMemo(
    () => (preview ? mitAbzug(preview, abzuege) : null),
    [preview, abzuege],
  );

  /**
   * Der Rücklass dieser Rechnung — oder keiner. Grundlage ist die ganze
   * Leistung, einbehalten wird höchstens, was die Rechnung noch fordert.
   */
  const ruecklassArt = ruecklassArtFuer(art);
  const ruecklass = useMemo(() => {
    if (!ruecklassAn || !ruecklassArt || !summen || !(ruecklassProzent && ruecklassProzent > 0)) return null;
    return {
      art: ruecklassArt,
      prozent: ruecklassProzent,
      betrag: ruecklassBetrag({
        grundlageBrutto: summen.gesamtBrutto,
        prozent: ruecklassProzent,
        forderungBrutto: summen.totalBrutto,
      }),
      bis: ruecklassBis,
    };
  }, [ruecklassAn, ruecklassArt, summen, ruecklassProzent, ruecklassBis]);

  /*
    WAS NACH DEM AUSSTELLEN EINGEFROREN IST, STEHT VORHER DA (G1): Zahlungsziel,
    Skonto, Rücklass und Zahlbetrag unter den Summen — aus derselben Rechnung,
    mit der `confirmInvoice` sie schreibt. Zahlungsziel und Skonto standen
    bisher nur im zugeklappten Abschnitt „Konditionen“, als Eingabe.
  */
  const zahlungsAngaben = useMemo(
    () => (summen
      ? zahlungsbedingungen({
          konditionen: rates,
          rechnungsdatum: todayStr(),
          art,
          forderungBrutto: summen.totalBrutto,
          ruecklassBetrag: ruecklass?.betrag ?? null,
        })
      : null),
    [summen, rates, art, ruecklass],
  );
  const konditionenAbweichend = useMemo(() => konditionenAbweichungen(rates, betriebSaetze), [rates, betriebSaetze]);

  /*
    OHNE POSITIONEN ODER ÜBER NULL EURO GIBT ES KEINE RECHNUNG (Prüflauf
    25.09.2026, P2-10). Wer die letzte Zeile entfernte, legte eine Rechnung
    über nichts an — mit einer verbrauchten Nummer, die sich nicht mehr
    wegräumen lässt. Gemessen wird die volle Leistung, nicht der Rest: eine
    Schlussrechnung, deren Anzahlung alles gedeckt hat, bleibt ein Beleg. Die
    Datenbank (`rechnung_anlegen`) weist beides ebenso ab.
  */
  const leer = !!preview && (preview.positions.length === 0 || preview.totalNetto <= 0);

  /*
    OHNE LEISTUNGSZEITRAUM KEINE RECHNUNG (Testbericht Runde 6, M8). Bis
    hierher stand nur ein Hinweis, und RE-2026-1511 ging ohne Tag und Zeitraum
    der Leistung hinaus (§ 11 UStG). Verdreht ist er ebenso gesperrt — eine
    geschriebene Rechnung geht nur noch über einen Storno weg. Die Anzahlung
    ist ausgenommen: ihre Leistung steht noch aus. Die Datenbank sperrt
    dasselbe (`app.leistungszeitraum_pflicht`).
  */
  const zeitraumFehlt = !!preview && art !== 'anzahlung' && (!leistungVon || !leistungBis);
  const zeitraumVerdreht = !!leistungVon && !!leistungBis && leistungBis < leistungVon;

  /*
    TAUGT DIE ANSCHRIFT FÜR DIE E-RECHNUNG? (Testbericht Runde 6, M6) Mit
    derselben Zerlegung wie die E-Rechnung selbst (`anschriftZerlegen`) — nicht
    mit einer zweiten Regel. Eine Warnung, keine Sperre: das PDF ist mit
    dieser Anschrift vollständig, nur die E-Rechnung würde abgewiesen. Gesagt
    wird es jetzt, weil die Anschrift danach festgehalten ist.
  */
  const eRechnungAnschrift = (() => {
    if (!preview || empfaengerBefund) return null;
    const p = projects.find((x) => x.projectNumber === projectNumber);
    const anschrift = kundeDerVorschau?.address?.trim() || p?.address || '';
    return anschrift && !anschriftZerlegen(anschrift) ? anschrift : null;
  })();

  /** Abgezogen wird nur, wo es etwas abzuziehen gibt. */
  const zieheAb = art === 'teil' || art === 'schluss';

  /*
    DIE GANZE LEISTUNG NEBEN EINER OFFENEN ANZAHLUNG (Durchsicht 09.11.2026).
    „Rechnung (ganze Leistung)“ ist die Vorgabe und zieht nichts ab. Steht auf
    der Baustelle noch eine Anzahlung oder Teilrechnung, die keine Rechnung
    abgezogen hat, weist der Betrieb deren Steuer ein zweites Mal aus (§ 11
    Abs 12 UStG) — gemerkt hätte es erst die Kanzlei. Eine Warnung, keine
    Sperre: wer die Anzahlung bewusst anders berichtigt, soll nicht festsitzen.

    Noch einmal durch `abziehbar` mit der GEWÄHLTEN Baustelle: bis die
    Abfrage zur neuen Vorschau zurück ist, steht hier noch die Liste der
    vorigen — deren Anzahlung gehört nicht auf diese Rechnung.
  */
  const nichtAbgezogen = art === 'einzel' && !abzugFehler
    ? abziehbar(abzugsfaehig, projectNumber).filter(pflichtAbzug)
    : [];

  /** Wie die Auswahl der Art: neu zusammenstellen, weil die Art bestimmt, woraus die Positionen entstehen. */
  function alsSchlussrechnung() {
    setArtWahl('schluss');
    setPreview(null);
    setGewaehlteAbzuege([]);
    setError(null);
    setHinweis(null);
    const auswahl = document.getElementById('inv-art');
    auswahl?.scrollIntoView?.({ block: 'center' });
    auswahl?.focus();
  }

  /*
    Der Abgleich hängt an der Vorschau, nicht an der Liste: verglichen wird,
    was DIESE Rechnung nehmen würde, gegen die Scheine derselben Baustelle.

    NICHT BEI DER ANZAHLUNG (Testbericht Runde 6, G17): sie verrechnet keine
    Stunden. „Ein noch nicht verrechneter Schein bestätigt 08:00 Std,
    verrechnet werden 00:00 Std … Meist ist die Zeit noch nicht gebucht“
    stand dort, obwohl die Zeit gebucht war — sie kommt mit der nächsten
    Rechnung.
  */
  const abgleich = useMemo(
    () =>
      preview && art !== 'anzahlung'
        ? scheinAbgleich(
            projectNumber,
            preview.entries,
            vorschauScheine?.projectNumber === projectNumber ? vorschauScheine.scheine : [],
            vorschauScheine?.projectNumber === projectNumber ? vorschauScheine.offen : new Set<string>(),
            // Mit Stichtag zählt jede Zeitzeile nach ihrem Tag; Späteres kommt auf die nächste.
            stichtag ?? undefined,
          )
        : {
            verrechnetMin: 0, bestaetigtMin: 0, scheine: 0, mehrMin: 0, auffaellig: false,
            wenigerMin: 0, zuWenig: false, fehlend: [], ohneSchein: [],
          },
    [preview, art, projectNumber, vorschauScheine, stichtag],
  );

  /*
    Passt „Leistung bis“ noch zu dem, was die Vorschau enthält? Nur bei
    Regie gefüllt (`belegDaten`); beim verdrehten Zeitraum meldet das schon
    der Hinweis darüber.
  */
  const stichtagFolge =
    preview && leistungBis && !(leistungVon && leistungBis < leistungVon)
      ? stichtagAbweichung(belegDaten, stichtag, leistungBis)
      : { zuViel: 0, fehlt: 0 };

  if (!user) return null;

  /**
   * Den Zeitraum für den Buchhaltungs-Export vom Server holen.
   *
   * Ein eigener Schritt, kein Nebenprodukt der Liste. Ändert jemand den
   * Zeitraum, wird das vorige Ergebnis weggeräumt: eine Zusammenstellung, die
   * zu einem anderen Zeitraum gehört als der, der im Feld steht, ist die
   * gefährlichste Anzeige von allen.
   */
  async function exportHolen() {
    if (!user) return;
    const anfrage = ++exportAnfrage.current;
    setExportLaeuft(true);
    setExportZeilen(null);
    setExportZahlungen(null);
    setExportFehler(null);
    try {
      /*
        ÜBER ALLE ZEITRÄUME, nicht nur über den gewählten: die Anzahlung liegt
        typischerweise Monate vor der Schlussrechnung.
      */
      const [zeilen, fehlAbzug, vorher] = await Promise.all([
        listInvoicesInRange(user.companyId, exportVon, exportBis),
        schlussrechnungenOhneAbzug(),
        rechnungsnummernVorZeitraum(user.companyId, exportVon),
      ]);
      /*
        DIE KUNDEN DIESER RECHNUNGEN, bevor das Ausgangsbuch steht: die UID
        einer Rechnung, die sie nicht selbst trägt, kommt über den Namen aus
        dem Kundenstamm (`buildInvoiceCsv`) — ohne sie stünde die Spalte leer.
      */
      const [kundenDerZeilen, vorArten] = await Promise.all([
        kundenNachNamen(user.companyId, zeilen.map((r) => r.customerName)),
        artenDerAbgezogenen(zeilen),
      ]);
      if (anfrage !== exportAnfrage.current) return;
      setKunden((alt) => [...new Map([...alt, ...kundenDerZeilen].map((k) => [k.id, k])).values()]);
      setExportVorArten(vorArten);
      setExportVorher(vorher);
      setExportZeilen(zeilen);
      setOhneAbzug(fehlAbzug);
      /*
        DIE ZAHLUNGEN LAUFEN NEBENHER. Schlägt ihr Laden fehl, fehlt nur der
        Zahlungsstapel — Journal und Rechnungsstapel stehen trotzdem.
      */
      try {
        const zahl = await listZahlungenImZeitraum(user.companyId, exportVon, exportBis);
        const bekannt = new Set(zeilen.map((r) => r.id));
        const fehlen = [...new Set(zahl.map((z) => z.invoiceId).filter((id) => !bekannt.has(id)))];
        const weitere = fehlen.length > 0
          ? await Promise.resolve().then(() => listInvoicesByIds(user.companyId, fehlen))
          : [];
        if (anfrage !== exportAnfrage.current) return;
        setExportZahlungen({ zahlungen: zahl, rechnungen: [...zeilen, ...weitere] });
      } catch {
        if (anfrage !== exportAnfrage.current) return;
        setExportZahlungen(null);
      }
    } catch {
      if (anfrage !== exportAnfrage.current) return;
      setExportZeilen(null);
      setExportFehler(
        'Der Zeitraum konnte nicht geladen werden. Ohne ihn wäre das Journal unvollständig — ' +
          'bitte erneut versuchen.',
      );
    } finally {
      if (anfrage === exportAnfrage.current) setExportLaeuft(false);
    }
  }

  /**
   * Art und Steuerbehandlung der abgezogenen Rechnungen, die nicht selbst im
   * Zeitraum liegen (Durchsicht 09.11.2026, Steuerbehandlung seit 09.11.2026). Der Buchungsstapel bucht nur eine Anzahlung vom
   * Anzahlungskonto in den Erlös um; eine Teilrechnung hat ihren Erlös schon
   * selbst gebucht. Die Anzahlung liegt meist Monate früher, deshalb eigens
   * geholt.
   *
   * SCHLÄGT DAS FEHL, BLEIBT DIE ZUORDNUNG LEER und der Stapel nennt die
   * Rechnungen, statt zu raten — das Journal braucht die Art nicht und steht
   * trotzdem.
   */
  async function artenDerAbgezogenen(zeilen: WithId<Invoice>[]): Promise<Map<string, Abgezogene>> {
    if (!user) return new Map();
    const imZeitraum = new Set(zeilen.map((r) => r.id));
    const fehlen = [...new Set(zeilen.flatMap((r) => r.vorrechnungen?.map((v) => v.invoiceId) ?? []))]
      .filter((id) => !imZeitraum.has(id));
    if (fehlen.length === 0) return new Map();
    try {
      const geholt = await listInvoicesByIds(user.companyId, fehlen);
      // Altbestand ohne Art ist `einzel` — so belegt die Datenbank die Spalte vor.
      return new Map(geholt.map((r) => [
        r.id, { art: r.art ?? 'einzel', reverseCharge: r.reverseCharge, vatRate: r.vatRate },
      ]));
    } catch {
      return new Map();
    }
  }

  /** Den Mahndialog für eine Rechnung öffnen — mit der vorgeschlagenen Frist. */
  const mahnenOeffnen = (inv: WithId<Invoice>) => {
    const frist = new Date();
    frist.setDate(frist.getDate() + FRIST_TAGE);
    setMahnFrist(localDateStr(frist));
    setMahnFuer(inv);
  };

  /*
    WAS UNTER DER ZEILE KLEIN STEHT — Mahnstand, Teilzahlung, Guthaben,
    Storno — gibt es genau einmal, hier. Seit der Linie „Lot“ steht die
    Rechnung auf jeder Breite als Zeile; die Tabelle am Schreibtisch trug
    dieselben Angaben in Spalten, nur ohne antippbare Zeile.
  */
  const rechnungNotizen = (inv: (typeof visible)[number]) => {
    const stand = zahlstand(inv);
    const teilbezahlt = stand.guthaben <= 0 && stand.bezahlt > 0 && stand.rest > 0;
    return (
      <>
        {/*
          JEDE ANGABE BLEIBT AM STÜCK. Auf 375 px brach die Zeile mitten im
          Datum — „fällig 2026-" in der einen Zeile, „08-01" in der nächsten.
          Die Zeile darf weiter umbrechen, aber nur ZWISCHEN den Angaben.

          „ÜBERFÄLLIG“ STEHT AM FÄLLIGKEITSDATUM (04.11.2026). Das Abzeichen
          sagt „Teilbezahlt" — dass der Rest schon fällig war, sagt es nicht.
          Vorher stand das Wort unter der Maßlinie und lief in deren
          Beschriftung.
        */}
        <span className="rechnung-angabe">
          <span className="whitespace-nowrap">{datumAT(inv.invoiceDate)}</span> ·{' '}
          <span className="whitespace-nowrap">fällig {datumAT(inv.dueDate)}</span>
          {teilbezahlt && istUeberfaellig(inv, todayStr()) && (
            <> · <span className="whitespace-nowrap text-warning">überfällig</span></>
          )}
        </span>
        {/*
          WAS SCHON GEMAHNT WURDE, gehört in die Zeile.

          Ohne diese Angabe führt der Betrieb den Mahnstand
          weiterhin im Kopf — und genau das war der Zustand
          vorher. Zwei Erinnerungen an denselben Kunden in einer
          Woche sind peinlicher als gar keine.
        */}
        {/*
          IST SIE ERLEDIGT, IST DIE MAHNUNG GESCHICHTE. Sie bleibt
          stehen — man soll sehen, dass es eine gab —, aber ohne
          Frist und nicht in Warnfarbe: eine bezahlte Rechnung mit
          „Frist 08.10." in Gelb sah aus, als sei noch etwas zu tun
          (Prüflauf 24.09.2026, F14).
        */}
        {!!inv.mahnstufe &&
          (['Bezahlt', 'Überzahlt', 'Storniert'].includes(inv.paymentStatus) ? (
            <span className="rechnung-angabe">
              {TEXTE[inv.mahnstufe as 1 | 2 | 3].titel} am {datumAT(inv.gemahntAm)}
            </span>
          ) : (
            <span className="rechnung-angabe text-warning">
              <span className="whitespace-nowrap">{TEXTE[inv.mahnstufe as 1 | 2 | 3].titel} am {datumAT(inv.gemahntAm)}</span>
              {inv.mahnfrist && <> · <span className="whitespace-nowrap">Frist {datumAT(inv.mahnfrist)}</span></>}
              {inv.mahnspesen ? <> · <span className="whitespace-nowrap">{euro(inv.mahnspesen)} Spesen</span></> : null}
            </span>
          ))}
        {/*
          WAS SCHON DA IST, STEHT IN DER ZEILE — aber nur, wenn es
          etwas zu sagen gibt. Bei einer unbezahlten Rechnung wäre
          „0 € bezahlt" eine Zeile ohne Inhalt, und bei einer ganz
          bezahlten sagt das Abzeichen schon alles. Übrig bleiben
          die beiden Fälle, die man sonst übersieht: die
          Teilzahlung (als Maßlinie am Betrag, `rechnungBetrag`) und das
          Guthaben nach einem Storno.
        */}
        {stand.guthaben > 0 && (
          <span className="rechnung-angabe text-warning">
            Guthaben des Kunden: {euro(stand.guthaben)} — zurückzuzahlen
          </span>
        )}
        {inv.cancellationNote && (
          <span className="rechnung-angabe">
            Storno: {inv.cancellationNote}
          </span>
        )}
        {inv.stornoNummer && (
          <span className="rechnung-angabe">
            Stornorechnung {inv.stornoNummer}
          </span>
        )}
      </>
    );
  };

  /*
    DER BETRAG DER ZEILE — bei einer Teilzahlung mit der Maßlinie davor
    (Planlinie B2): bezahlt gegen den Betrag, der Rest an der Marke. Bis zum
    04.11.2026 stand die Linie im Text der Zeile, eine Zeile unter dem
    Mahnstand; jetzt steht sie beim Betrag, zu dem sie gehört.
  */
  const rechnungBetrag = (inv: (typeof visible)[number], betrag = inv.totalBrutto) => {
    const stand = zahlstand(inv);
    const teilbezahlt = betrag === inv.totalBrutto && stand.guthaben <= 0 && stand.bezahlt > 0 && stand.rest > 0;
    const ueber = teilbezahlt && istUeberfaellig(inv, todayStr());
    return (
      <span className="zeile-zahlen">
        {teilbezahlt && (
          <span className="zeile-zahlen-linie">
            <Masslinie
              schmal
              ist={stand.bezahlt}
              soll={stand.bezahlt + stand.rest}
              istText={`${euro(stand.bezahlt)} bezahlt`}
              sollText={`${euro(stand.rest)} offen`}
              name={`${euro(stand.bezahlt)} bezahlt von ${euro(stand.bezahlt + stand.rest)}, ${euro(stand.rest)} offen${ueber ? ', überfällig' : ''}`}
              achtung={ueber}
            />
          </span>
        )}
        <span className="zeile-zahlen-betrag">{euro(betrag)}</span>
      </span>
    );
  };
  /**
   * Eine Handlung aus dem Seitenfenster heraus, die einen Dialog öffnet.
   *
   * ERST SCHLIESST DAS FENSTER, DANN KOMMT DER DIALOG. Das Fenster gibt beim
   * Schliessen den Fokus an die Zeile zurück, aus der es geöffnet wurde. Gingen
   * beide im selben Zug, landete der Fokus damit HINTER dem eben geöffneten
   * Dialog auf der Zeile — die Tastatur stünde in einer Seite, die man nicht
   * bedienen soll. Einen Schritt später holt sich der Dialog den Fokus selbst.
   */
  const ausDemFenster = (oeffnen: () => void) => () => {
    setDetailFuer(null);
    queueMicrotask(oeffnen);
  };

  /*
    DIE HANDLUNGEN AN EINER RECHNUNG — bis zur Linie „Lot“ im ⋯ der Zeile,
    jetzt im Seitenfenster, das die Zeile öffnet (Regel 3). Dieselben
    Einträge, dieselben Bedingungen, dieselben Beschriftungen; „Ansehen“ ist
    das Fenster selbst, „PDF erneut laden“ sein Knopf „PDF laden“.
  */
  const rechnungAktionen = (inv: WithId<Invoice>): RechnungAktion[] => {
    const pdf: RechnungAktion = { label: 'PDF laden', onSelect: () => void redownload(inv) };
    /*
      DIE E-RECHNUNG (ebInterface 6.1) neben dem PDF: derselbe Beleg als Datei
      für den Bund, Länder, Gemeinden und Unternehmen, die sie verlangen. Nach
      einem Storno nur noch die der Stornorechnung (Testbericht Runde 6, G27):
      eine E-Rechnung über eine stornierte Forderung jetzt noch einzureichen,
      hieße, eine Forderung zu stellen, die es nicht mehr gibt. Das PDF bleibt
      als Nachdruck des Belegs.
    */
    const eRechnung: RechnungAktion[] = [
      ...(inv.paymentStatus !== 'Storniert'
        ? [{ label: 'E-Rechnung (ebInterface) …', onSelect: ausDemFenster(() => setERechnungFuer({ inv, storno: false })) }]
        : []),
      ...(inv.stornoNummer
        ? [{ label: 'Stornorechnung als E-Rechnung …', onSelect: ausDemFenster(() => setERechnungFuer({ inv, storno: true })) }]
        : []),
    ];
    // Beim Lesen bleiben Ansicht und PDF — alles andere schreibt (siehe `nurLesen`).
    // Die E-Rechnung verschickt, wer verrechnet; die Projektleitung liest nur.
    if (nurLesen) return [pdf];
    const stand = zahlstand(inv);
    return [
      /*
        ZAHLUNG ERFASSEN STATT „AUF BEZAHLT SETZEN".

        Der Haken war eine Behauptung ohne Beleg: kein Datum, kein Betrag,
        keine Teilzahlung. „Bezahlt" ergibt sich jetzt aus den Eingängen, und
        die Datenbank weist einen Schreibversuch von Hand ab.

        Er steht AUCH bei einer stornierten Rechnung, und das ist kein
        Versehen: nach einem Storno kommt manchmal noch Geld an, und irgendwo
        muss es hin. Es wird dort zum Guthaben des Kunden.

        DIE BESCHRIFTUNG SAGT, WAS PASSIERT (Testbericht 30.09.2026, G15): bei
        einer bezahlten oder stornierten Rechnung wird aus einer weiteren
        Zahlung Guthaben des Kunden. Der Dialog sagt es noch einmal, bevor
        eingetragen wird. Gefüllt ist der Knopf nur, wo Geld fällig ist oder
        zurückgeht — dort ist er der nächste Schritt.
      */
      {
        label: stand.guthaben > 0
          ? 'Guthaben zurückzahlen …'
          : inv.paymentStatus === 'Storniert'
            ? 'Zahlung erfassen (wird Guthaben) …'
            : inv.paymentStatus === 'Bezahlt' || inv.paymentStatus === 'Überzahlt'
              ? 'Weitere Zahlung erfassen …'
              : 'Zahlung erfassen',
        onSelect: ausDemFenster(() => void zahlungOeffnen(inv)),
        haupt: imArbeitsstand(inv),
      },
      /*
        MAHNEN ist die seltenere Handlung — die meisten Rechnungen werden
        bezahlt. Der Knopf erscheint nur, wenn gemahnt werden DARF: ein
        Eintrag, der bei jedem Klick erklärt, warum er nicht geht, ist eine
        Sackgasse mit Beschriftung.
      */
      ...(darfMahnen(inv, todayStr()).moeglich
        ? [{ label: `${TEXTE[naechsteStufe(inv)!].titel} erzeugen`, onSelect: ausDemFenster(() => mahnenOeffnen(inv)) }]
        : []),
      /*
        DIE LETZTE MAHNUNG PER MAIL (F16, Nacharbeit) — für eine gemahnte,
        noch offene Rechnung. Gemahnt ist sie schon mit dem Erzeugen; die
        Mail schickt das gespeicherte Schreiben. Nicht im Supporteinblick.
      */
      ...((inv.mahnstufe ?? 0) > 0 && inv.paymentStatus !== 'Storniert' && stand.rest > 0 && !einblick
        ? [{
            label: `${TEXTE[Math.min(inv.mahnstufe ?? 1, 3) as 1 | 2 | 3].titel} per Mail senden …`,
            onSelect: ausDemFenster(() => void mahnungMailOeffnen(inv)),
          }]
        : []),
      /*
        DIE BANKGARANTIE (seit 10.10.2026): nur, wo ein Rücklass offen ist —
        oder schon abgelöst wurde, dann zum Ändern oder Zurücknehmen.
      */
      ...(inv.ruecklassArt && inv.paymentStatus !== 'Storniert' && (offenerRuecklass(inv) > 0 || inv.ruecklassGarantieAm)
        ? [{
            label: inv.ruecklassGarantieAm ? 'Bankgarantie ändern …' : 'Rücklass durch Bankgarantie ablösen …',
            onSelect: ausDemFenster(() => setGarantieFuer(inv)),
          }]
        : []),
      pdf,
      /*
        PER MAIL (F16) neben dem PDF: derselbe Beleg, gleich beim Kunden. Nicht
        nach einem Storno (eine stornierte Forderung geht nicht mehr hinaus)
        und nicht im Supporteinblick (die Mail ist eine Erklärung des Betriebs).
      */
      ...(inv.paymentStatus !== 'Storniert' && !einblick
        ? [{ label: 'Per Mail senden …', onSelect: ausDemFenster(() => setMailFuer(inv)) }]
        : []),
      ...eRechnung,
      ...(inv.paymentStatus !== 'Storniert'
        ? [
            /*
              KEIN STATUS VON HAND (Testbericht 30.09.2026, H5). Der Stand
              ergibt sich aus Zahlungsziel und Eingängen; die Datenbank lässt
              nichts anderes mehr zu. Die Korrektur ist der Storno.
            */
            /*
              DIE HÄUFIGSTE KORREKTUR IN EINEM ZUG (V6/F4): falscher Preis,
              falsche Anschrift. Die neue Rechnung kommt mit allem aus dieser
              vorbelegt; storniert wird erst, wenn sie ausgestellt wird.
            */
            {
              label: 'Stornieren und neu ausstellen …',
              onSelect: ausDemFenster(() => {
                setErsetzenFrage(inv);
                setErsetzenGrund('');
              }),
            },
            {
              label: 'Stornieren',
              danger: true,
              onSelect: ausDemFenster(() => {
                setToCancel(inv);
                setCancelNote('');
              }),
            },
          ]
        : [
            /*
              DIE STORNORECHNUNG (B7): der Beleg für den Kunden. Beim ersten
              Mal mit Rückfrage — sie bekommt eine Nummer aus dem
              Rechnungskreis, und danach bleibt der Storno.
            */
            inv.stornoNummer
              ? {
                  label: 'Stornorechnung (PDF)',
                  onSelect: () =>
                    void stornorechnungDrucken(inv).catch((err: unknown) =>
                      toast.error(grundAus(err, 'Die Stornorechnung konnte nicht erstellt werden.')),
                    ),
                }
              : { label: 'Stornorechnung ausstellen …', onSelect: ausDemFenster(() => setStornoBeleg(inv)) },
            /*
              NUR AM TAG DES STORNOS (Launch-Check, K9): für den Fehlgriff,
              nicht für später. Ab dem Folgetag steht der Storno im
              Buchungsstapel der Kanzlei — dann ist der Weg eine neue
              Rechnung. Die Datenbank zieht dieselbe Grenze.

              „Rechnung löschen" stand hier früher ohne Rückfrage und ist
              ersatzlos gestrichen: § 132 BAO verlangt sieben Jahre
              Aufbewahrung; auch die Datenbank lässt kein Löschen zu.
            */
            ...(!inv.stornoNummer && inv.cancelledAt && localDateStr(new Date(inv.cancelledAt)) === todayStr()
              ? [{ label: 'Storno aufheben', onSelect: ausDemFenster(() => setAufheben(inv)) }]
              : []),
          ]),
    ];
  };

  /** Die Zeile einer Rechnung — und, falls es sie gibt, die ihrer Stornorechnung direkt darunter. */
  const rechnungZeile = (inv: WithId<Invoice>) => (
    <Fragment key={inv.id}>
      {/*
        GESTAPELT (Auftrag 04.11.2026: „bei Rechnungen ist alles sehr
        crowded, eng, viel Text“): Zustand und Betrag stehen am Handy und
        Tablet unter dem Text statt daneben, am Schreibtisch rechts in
        Spalten; jede Angabe in ihrer eigenen Zeile, mit Luft darüber und
        darunter.
      */}
      <ListRow
        gestapelt
        title={inv.customerName}
        nummer={inv.invoiceNumber}
        wert={rechnungBetrag(inv)}
        zustand={<StatusBadge status={inv.paymentStatus} />}
        onOeffnen={() => setDetailFuer(inv)}
        ausgewaehlt={detailFuer?.id === inv.id}
        pfeil
        subtitle={rechnungNotizen(inv)}
      />
      {/*
        DIE STORNORECHNUNG ALS EIGENE ZEILE (Testbericht 30.09.2026, G28). Im
        Ausgangsbuch ist sie ein eigener Beleg; sie folgt der stornierten
        Rechnung direkt — so bleibt sichtbar, wozu sie gehört. Sie öffnet
        deren Seitenfenster; dort steht „Stornorechnung (PDF)“.
      */}
      {inv.stornoNummer && (
        <ListRow
          gestapelt
          title={inv.customerName}
          nummer={inv.stornoNummer}
          wert={rechnungBetrag(inv, -inv.totalBrutto)}
          zustand={<Marke>Stornorechnung</Marke>}
          subtitle={`${stornoDatum(inv)} · zu ${inv.invoiceNumber}`}
          onOeffnen={() => setDetailFuer(inv)}
          ausgewaehlt={detailFuer?.id === inv.id}
          pfeil
        />
      )}
    </Fragment>
  );
  return (
    // Abstände der Designlinie „Fassung 3": 12 px am Telefon, 20 px am Schreibtisch.
    <div className="space-y-3 lg:space-y-5">
      {/*
        DER SEITENKOPF DER LINIE „LOT“ (Regel 2): EINE Hauptaktion. „Neue
        Rechnung“ öffnet das Formular — bis zum Umbau stand es immer offen
        zwischen Mahnlauf und Liste, auch an den Tagen, an denen nur Zahlungen
        hereinkommen. Am Handy steht der Knopf im Daumenbereich.
      */}
      <PageHeader
        ort="Geld"
        title="Rechnungen"
        subtitle={nurLesen
          ? 'Die Rechnungen Ihrer Baustellen — zum Lesen'
          : 'Aus Baustellen erzeugen, Zahlung verfolgen, stornieren'}
        hilfe={nurLesen
          ? 'Eine Zeile antippen öffnet die Rechnung mit Positionen, Summen und Zahlstand. „Bezahlt im Monat“ zählt die Zahlungseingänge seit dem Monatsersten, ohne Skonto.'
          : 'Eine Zeile antippen öffnet die Rechnung — dort stehen Zahlung erfassen, Mahnen, PDF und Storno. „Bezahlt im Monat“ zählt die Zahlungseingänge seit dem Monatsersten, ohne Skonto.'}
        action={nurLesen ? undefined : <Button onClick={erstellenOeffnen}>Neue Rechnung</Button>}
        /*
          DER KONTOAUSZUG (F13) im ⋯ der Seite: eine seltene Seitenaktion (einmal
          je Auszug), nicht die Hauptaktion. Die Projektleitung liest nur.
        */
        mehr={nurLesen ? undefined : <RechnungenMenue />}
        /*
          DIE KENNZAHLEN SIND ANTIPPBAR (Linie „Lot“, Regel 4): eine Zahl, hinter
          der Arbeit steht, ohne Weg dorthin, lässt einen suchen. Sie setzen den
          Filter der Liste darunter — in der Adresse, wie die Startseite auch.
          Sie stehen im Seitenkopf (E24).
        */
        stand={
          <MetricRow>
            {/* Kamen die offenen Forderungen nicht, sagen es die beiden Zahlen dazu —
                sonst stünde eine zu kleine Summe da, die niemand als solche erkennt. */}
            {/*
              OHNE GRUNDLAGE KEINE ZAHL (V10, 13.11.2026; Auftrag 9.6/11.5). Kamen
              weder die jüngsten Rechnungen noch die offenen Forderungen, rechnete
              der Stand über zwei leere Listen und zeigte „€ 0,00“ — eine Zahl,
              die wie „alles bezahlt“ aussieht. Dann steht „nicht geladen“ als
              Wort; der Weg zum erneuten Laden steht in der Zeile darunter.
            */}
            {forderungenOhneGrundlage ? (
              <>
                <Metric label="Offen" value="nicht geladen" tone="warning" />
                <Metric label="Überfällig" value="nicht geladen" tone="warning" />
              </>
            ) : (
              <>
                <Metric label="Offen" value={euro(stats.offen)} to="/invoices?ansicht=offen" bereit={zahlenBereit}
                  hint={forderungenFehler ? 'nur die jüngsten — offene Forderungen nicht geladen' : undefined} />
                <Metric label="Überfällig" tone={stats.ueberfaellig > 0 ? 'danger' : 'default'} bereit={zahlenBereit}
                  value={euro(stats.ueberfaellig)} to={`/invoices?status=${encodeURIComponent('Überfällig')}`}
                  hint={forderungenFehler ? 'nur die jüngsten — offene Forderungen nicht geladen' : undefined} />
              </>
            )}
            {bezahltImMonat === null && (nurLesen || bezahltGeladen) && listeFehler ? (
              // Die Ersatzzahl rechnet über die geladenen Rechnungen — kamen die nicht, hätte sie keine Grundlage.
              <Metric label="Bezahlt" value="nicht geladen" tone="warning" />
            ) : bezahltImMonat !== null || (!nurLesen && !bezahltGeladen) ? (
              // „im laufenden Monat“ wurde am Telefon gekürzt (U10); seit wann, sagt der Zusatz, „ohne Skonto“ die Hilfe.
              <Metric label="Bezahlt im Monat" tone="success" value={euro(bezahltImMonat ?? 0)} to="/invoices?sicht=bezahlt-monat"
                bereit={bezahltGeladen} zusatzMuster="seit 00.00.0000"
                hint={`seit ${datumAT(monatsErster)}`} />
            ) : (
              <Metric label="Bezahlt" tone="success" value={euro(stats.bezahlt)} to="/invoices?status=Bezahlt" bereit={!loading}
                hint={`auf die ${invoices.length} zuletzt geladenen Rechnungen`} />
            )}
          </MetricRow>
        }
      />

      {nebenFehler && <TeilFehler was={nebenFehler} />}

      {/*
        Fehler, die nicht zum Formular gehören — die Liste kam nicht, eine
        Mahnung scheiterte. Bis zum Umbau standen sie in der Karte „Neue
        Rechnung“, die immer offen war; jetzt ist sie meist zu, und eine
        Meldung darin sähe niemand.
      */}
      {error && !erstellen && <ErrorState message={error} />}


      {/*
        DER MAHNLAUF.

        Das Mahnen gab es schon — als Menüpunkt an der einzelnen Rechnung. Die
        Stufen stimmten, die Belege stimmten, nur kam niemand dorthin: wer
        wissen wollte, was zu mahnen ist, filterte auf „Überfällig", ging die
        Liste durch, öffnete an jeder Zeile das Menü und prüfte im Kopf, ob
        die dritte Mahnung schon draussen war.

        Genau daran bleibt Mahnwesen in kleinen Betrieben liegen — nicht am
        Schreiben, sondern am Zusammenstellen, das sich immer verschieben
        lässt. Diese Karte nimmt das Zusammenstellen ab. Verschickt wird
        weiterhin einzeln und bewusst: hinter jeder Forderung steht ein Kunde,
        den der Chef vielleicht gerade am Telefon hatte.

        Die Karte erscheint nur, wenn es etwas zu tun gibt. Eine dauerhaft
        sichtbare leere Mahnliste wäre ein Vorwurf ohne Anlass.
      */}
      {/*
        UNVERRECHNETE LEISTUNG.

        Der Weg vom Einsatz zum Geld war durchgehend gebaut — Zeit buchen,
        Schein unterschreiben, Rechnung daraus zusammenstellen —, aber niemand
        konnte sagen, WAS davon noch nicht durch ist. Das ist kein
        Buchhaltungsfehler, den man später sieht: es ist Geld, das schlicht
        nie eingefordert wird, und im Handwerk der klassische Weg, wie ein gut
        ausgelasteter Betrieb trotzdem knapp bei Kasse ist.

        Seit Runde 6 (M2) steht hier ALLES Nicht-Verrechnete — dieselbe Menge,
        die die Startseite zählt und hierher verlinkt. Gemahnt wird trotzdem
        erst ab vier Wochen: nur diese Zeilen tragen den Achtung-Zustand; ein
        Schein von vorgestern steht ruhig da, denn zwischen Einsatz und
        Rechnung liegt regelmäßig ein Monatsabschluss.
      */}
      {/*
        EINE ZEILE STATT ZWEIER LÜGEN.

        Kamen die offenen Forderungen nicht, dürfen Mahnlauf und
        „nicht verrechnete Leistung" nicht so tun, als hätten sie gerechnet:
        der eine verschwände als „nichts zu mahnen", die andere meldete
        Scheine, die längst auf einer offenen Rechnung stehen.

        Die Zeile steht über beiden Karten, nicht in ihnen — sie betrifft die
        Grundlage, nicht das Ergebnis.
      */}
      {basisBereit && (<>
      {!nurLesen && forderungenFehler && (
        <Hinweiszeile stufe="warn" role="status" einzelheiten={<p>
          Mahnlauf und „nicht verrechnete Leistung“ sind deshalb unvollständig — was hier fehlt,
          heißt nicht, dass es nichts zu tun gibt.
        </p>}>
          <p>
            <strong>Die offenen Forderungen konnten nicht geladen werden.</strong>{' '}
            {/* Dieselbe Nachladung, die nach jeder Änderung an einer Rechnung läuft — gelingt sie, verschwindet die Zeile. */}
            <button type="button" onClick={offeneNeuLaden} className="link-hinweis min-h-touch">
              Erneut laden
            </button>
          </p>
        </Hinweiszeile>
      )}

      {!forderungenFehler && abdeckungFehler && (
        <Hinweiszeile stufe="warn" role="status" einzelheiten={<p>„Nicht verrechnete Leistung“ wird deshalb nicht angezeigt. Bitte die Seite neu laden.</p>}>
          <p>
            <strong>Welche Handwerksscheine schon verrechnet sind, konnte nicht geladen werden.</strong>
          </p>
        </Hinweiszeile>
      )}

      {!nurLesen && stundenFehler && (
        <Hinweiszeile stufe="warn" role="status">
          <p>
            <strong>Die unverrechneten Stunden konnten nicht geladen werden.</strong>{' '}
            „Nicht verrechnete Leistung“ zeigt deshalb nur die Handwerksscheine. Bitte die Seite neu laden.
          </p>
        </Hinweiszeile>
      )}

      {/*
        NEBENEINANDER AM SCHREIBTISCH (E98): zwei zugeklappte Karten über die
        ganze Breite untereinander waren zwei Streifen mit je einer Zeile.
        Nur wenn beide da sind — eine allein bleibt so breit wie die Liste.
      */}
      {(zeigtUnverrechnet || zeigtMahnlauf) && <div className={zeigtUnverrechnet && zeigtMahnlauf ? 'rechnungen-arbeit rechnungen-arbeit-zwei' : 'rechnungen-arbeit'}>
      {zeigtUnverrechnet && (
        <Card
          id="nicht-verrechnet"
          title={`Nicht verrechnete Leistung (${nichtVerrechnet.length})`}
          hint={
            'Baustellen mit unterschriebenen Handwerksscheinen, die auf keiner gültigen Rechnung ' +
            'stehen, oder mit gebuchten, noch nicht verrechneten Stunden (Regie) — je Baustelle ' +
            'eine Zeile, älteste zuerst; was älter als ' +
            `${AUFFAELLIG_AB_TAGEN} Tage ist, trägt den Achtung-Zustand. Gemessen wird am ältesten ` +
            'offenen Beleg. Die Startseite zählt Scheine und Baustellen mit Stunden getrennt, ' +
            'weil sie zu verschiedenen Seiten führen. Pauschale und Einheitspreis rechnen nach dem ' +
            'Angebot ab; ihre Stunden stehen hier nicht. Wird eine Rechnung storniert, tauchen ' +
            'ihre Scheine und Stunden hier wieder auf: der Storno nimmt die Forderung zurück, also ' +
            'steht die Leistung wieder offen.'
          }
          buendig
          klappe={{
            offen: arbeitOffen.unverrechnet,
            onUmschalten: () => arbeitUmschalten('unverrechnet'),
            kurz: (() => {
              const alt = auffaellige(nichtVerrechnet).length;
              return (
                <p className={arbeitOffen.unverrechnet ? 'rechnungen-summe' : 'rechnungen-summe rechnungen-summe-allein'}>
                  {alt > 0 ? `davon ${alt} über 4 Wochen` : 'alle jünger als 4 Wochen'}
                </p>
              );
            })(),
          }}
        >
          <GekuerzteListe
            eintraege={nichtVerrechnet}
            zeile={(baustelle) => {
              const nummer = baustelle.projectNumber;
              const scheine = baustelle.scheine;
              // Gezählt aus der Datenbank (L22): je Gruppe steht nur der älteste Schein hier.
              const scheinText = baustelle.anzahlScheine === 0
                ? null
                : baustelle.anzahlScheine === 1
                  ? `Schein vom ${datumAT(scheine[0].datum)}`
                  : `${baustelle.anzahlScheine} Scheine seit ${datumAT(baustelle.aeltesterSchein ?? scheine[0].datum)}`;
              const stundenText = baustelle.stunden
                ? `${fmtDauer(baustelle.stunden.minuten)} gebucht seit ${datumAT(baustelle.stunden.aeltester)}`
                : null;
              // Stunden stehen hier nur für Regie (siehe oben); sonst gilt die Abrechnung des Scheins.
              const abrechnung = scheine[0]?.abrechnung ?? 'Regie';
              return (
                <ListRow
                  key={`baustelle-${nummer}`}
                  title={
                    <>
                      <span>{baustelle.kunde || `Baustelle ${nummer}`}</span>
                      {baustelle.tage >= AUFFAELLIG_AB_TAGEN ? (
                        <Warnung stufe={baustelle.tage >= 90 ? 'dringend' : 'achtung'}>{tageWort(baustelle.tage)}</Warnung>
                      ) : (
                        <span className="text-meta text-ink-muted">{tageWort(baustelle.tage)}</span>
                      )}
                    </>
                  }
                  subtitle={
                    <span>
                      Baustelle <span className="nr">{nummer}</span>
                      {[scheinText, stundenText, abrechnung].filter(Boolean).map((t) => ` · ${t}`).join('')}
                    </span>
                  }
                >
                  {/*
                    Der Weg zur Rechnung ist die Baustelle: aus ihr wird
                    zusammengestellt, nicht aus dem einzelnen Schein. Der Knopf
                    öffnet deshalb „Neue Rechnung“ mit dieser Baustelle — von
                    Hand abzutippen war genau die Reibung, die dazu führt, dass
                    es liegen bleibt.
                  */}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      baustelleWaehlen(nummer);
                      setPreview(null);
                      erstellenOeffnen();
                    }}
                  >
                    Baustelle wählen
                  </Button>
                </ListRow>
              );
            }}
          />
        </Card>
      )}

      {zeigtMahnlauf && (
        <Card
          id="mahnlauf"
          title={`Mahnlauf (${lauf.zeilen.length})`}
          hint={
            'Was heute gemahnt werden kann — die weit fortgeschrittenen Forderungen oben, denn ' +
            'eine Rechnung vor der letzten Mahnung ist dringender als eine, die gerade erst die ' +
            'Frist überschritten hat. Verschickt wird einzeln: jede Mahnung erzeugt ihren Beleg ' +
            'und wird an der Rechnung festgehalten. Ab der ersten Mahnung nach der Erinnerung ' +
            'stehen Verzugszinsen und Spesen je Kundenart auf dem Beleg; an Unternehmer nur mit ' +
            'dem Basiszinssatz des laufenden Halbjahres — fehlt er, sagt es der Dialog.'
          }
          buendig
          klappe={{
            offen: arbeitOffen.mahnlauf,
            onUmschalten: () => arbeitUmschalten('mahnlauf'),
            /*
              Zugeklappt bleibt stehen, was zählt: wie viel offen ist — und
              dass Forderungen nach der dritten Mahnung eine Entscheidung
              brauchen. Die dürfen nicht unsichtbar werden (siehe unten).
            */
            kurz: (
              <p className={arbeitOffen.mahnlauf ? 'rechnungen-summe' : 'rechnungen-summe rechnungen-summe-allein'}>
                {lauf.zeilen.length > 0 ? (
                  <>
                    <strong>{euro(lauf.summeOffen)}</strong> offen
                    {lauf.summeSpesen > 0 ? ` · ${euro(lauf.summeSpesen)} Mahnspesen` : ''}
                  </>
                ) : 'Heute ist nichts zu mahnen.'}
                {!arbeitOffen.mahnlauf && lauf.ausgereizt.length > 0 && (
                  <>
                    {' · '}
                    <Warnung stufe="achtung">
                      {lauf.ausgereizt.length}{' '}
                      {lauf.ausgereizt.length === 1 ? 'Forderung braucht' : 'Forderungen brauchen'} eine Entscheidung
                    </Warnung>
                  </>
                )}
              </p>
            ),
          }}
        >
          {lauf.zeilen.length > 0 && (
            <>
              <GekuerzteListe
                eintraege={lauf.zeilen}
                zeile={(z) => (
                  <ListRow
                    key={z.rechnung.id}
                    title={
                      <>
                        {/* Das Leerzeichen trennt Name und Stufe: im Knopf der
                            antippbaren Zeile greift der Abstand der Titelzeile nicht. */}
                        <span>{z.rechnung.customerName}</span>{' '}
                        {/* Die dritte Mahnung ist die letzte, die die App
                            schreibt — danach braucht es eine Entscheidung. */}
                        <Warnung stufe={z.stufe === 3 ? 'dringend' : 'achtung'}>
                          {TEXTE[z.stufe].titel}
                        </Warnung>
                      </>
                    }
                    subtitle={
                      <span>
                        {z.rechnung.invoiceNumber} · {euro(z.offen)}
                        {/* Teilzahlungen sichtbar machen: „600 von 1.000" sagt,
                            warum hier eine andere Zahl steht als in der Liste. */}
                        {z.offen !== z.rechnung.totalBrutto
                          ? ` von ${euro(z.rechnung.totalBrutto)}`
                          : ''}{' '}
                        · {z.tageUeberfaellig} Tage überfällig
                        {z.spesen > 0 ? ` · ${euro(z.spesen)} Spesen` : ''}
                        {/* Runde 3, M10: schon im Lauf sichtbar, was das Mahnen aufhält. */}
                        {kundenartFehlt(kundeDerRechnung(z.rechnung), z.rechnung.customerVatId)
                          ? ' · Kundenart fehlt'
                          : ''}
                      </span>
                    }
                    /* Die Zeile öffnet die Rechnung wie in der Liste — wer mahnt, will oft vorher sehen, was drauf steht. */
                    onOeffnen={() => setDetailFuer(z.rechnung as WithId<Invoice>)}
                  >
                    <Button variant="secondary" onClick={() => mahnenOeffnen(z.rechnung as WithId<Invoice>)}>
                      Mahnen
                    </Button>
                  </ListRow>
                )}
              />
            </>
          )}

          {/*
            NACH DER DRITTEN MAHNUNG HÖRT DIE APP AUF. Was folgt — Anwalt,
            Inkasso oder abschreiben — entscheidet ein Mensch. Fielen diese
            Rechnungen stillschweigend aus dem Lauf, wären ausgerechnet die
            ältesten Forderungen die unsichtbarsten.
          */}
          {lauf.ausgereizt.length > 0 && (
            <div className="rechnungen-fuss">
              <Hinweiszeile stufe="warn">
                <p>
                  <strong>
                    {lauf.ausgereizt.length}{' '}
                    {lauf.ausgereizt.length === 1 ? 'Forderung' : 'Forderungen'} braucht eine
                    Entscheidung:
                  </strong>{' '}
                  {lauf.ausgereizt.map((i) => `${i.invoiceNumber} (${i.customerName})`).join(', ')}. Die
                  dritte Mahnung ist verschickt — was jetzt folgt, entscheidet der Betrieb.
                </p>
              </Hinweiszeile>
            </div>
          )}
        </Card>
      )}
      </div>}
      </>)}

      {/*
        NEUE RECHNUNG — auf Abruf über den Seitenkopf (Linie „Lot“, Regeln 2
        und 9). Bewusst NICHT im Seitenfenster: die Positionen sind eine
        Tabelle mit sechs Spalten, die in 440 px nur noch seitwärts rollte —
        und hier entsteht das Geld. Das Formular steht deshalb auf der Seite,
        die Felder einspaltig (`formular`), die Tabelle in voller Breite.
        Nach dem Anlegen bleibt es offen: die Schlussrechnung folgt der
        Anzahlung oft gleich.
      */}
      {offenerVersuch && <Hinweiszeile stufe="warn" role="status">
        <p><b>Die Erstellung ist noch nicht bestätigt.</b></p>
        <p>
          Die Antwort auf die Erstellung{offenerVersuch.baustelle ? ` für Baustelle ${offenerVersuch.baustelle}` : ''} ist
          nicht angekommen. Senklot klärt von selbst, ob die Rechnung entstanden ist, sobald die Verbindung
          steht. Deine Angaben bleiben erhalten; erstellt wird erst danach, damit keine zweite Rechnung entsteht.
        </p>
        <Button variant="secondary" loading={klaerungLaeuft} onClick={() => { void versuchKlaeren(offenerVersuch, true); }}>
          Jetzt prüfen
        </Button>
      </Hinweiszeile>}
      {pdfNachholen && <Hinweiszeile stufe={pdfNachholen.geklaert ? undefined : 'warn'} role="status">
        <p><b>Rechnung {pdfNachholen.nummer} wurde erstellt.</b></p>
        <p>{pdfNachholen.geklaert
          ? 'Die unterbrochene Erstellung ist geklärt: die Rechnung ist gespeichert. Es wird keine neue Rechnung benötigt.'
          : 'Die Rechnung ist gespeichert. Nur die PDF-Ausgabe ist fehlgeschlagen. Es wird keine neue Rechnung benötigt.'}</p>
        {(() => {
          const laden = async () => {
            if (pdfLaedt) return;
            setPdfLaedt(true);
            try { await pdfNachholen.erneut(); setPdfNachholen(null); toast.success(pdfNachholen.geklaert ? 'PDF erzeugt' : 'PDF erneut erzeugt'); }
            catch { toast.error('Die PDF-Ausgabe ist weiterhin nicht möglich. Die Rechnung bleibt gespeichert.'); }
            finally { setPdfLaedt(false); }
          };
          // Nach der Klärung (G2) gab es noch kein PDF — „erneut“ wäre falsch.
          return pdfNachholen.geklaert
            ? <Button variant="secondary" loading={pdfLaedt} onClick={laden}>PDF laden</Button>
            : <Button variant="secondary" loading={pdfLaedt} onClick={laden}>PDF erneut laden</Button>;
        })()}
      </Hinweiszeile>}

      {umbuchungAngebot && <Hinweiszeile role="status">
        <p><b>Auf {umbuchungAngebot.vonNummer} sind {euro(umbuchungAngebot.betrag)} schon bezahlt.</b></p>
        <p>
          Nach dem Storno ist das ein Guthaben des Kunden. Umgebucht auf {umbuchungAngebot.aufNummer} gilt es dort als
          bezahlt — im Zahlungsstapel steht eine Umbuchung, keine Bankbewegung.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={umbuchungLaeuft} onClick={async () => {
            if (umbuchungLaeuft) return;
            const a = umbuchungAngebot;
            setUmbuchungLaeuft(true);
            try {
              await guthabenUmbuchen(a.vonId, a.aufId, a.betrag);
              setUmbuchungAngebot(null);
              toast.success(`Guthaben auf ${a.aufNummer} umgebucht`);
              offeneNeuLaden();
              void postenNeuLaden();
            } catch (e) {
              toast.error(grundAus(e, 'Das Guthaben konnte nicht umgebucht werden.'));
            } finally {
              setUmbuchungLaeuft(false);
            }
          }}>Auf {umbuchungAngebot.aufNummer} umbuchen</Button>
          <Button variant="ghost" onClick={() => setUmbuchungAngebot(null)}>Später</Button>
        </div>
      </Hinweiszeile>}

      {!nurLesen && erstellen && (
      <div ref={erstellenRef}>
      <fieldset disabled={busy && ausstellungLaeuft.current} aria-label="Rechnung erstellen" className="m-0 min-w-0 space-y-3 border-0 p-0 lg:space-y-5">
      <Card
        title="Neue Rechnung aus Baustelle"
        hint="Zusammengestellt wird, was auf dieser Baustelle als „Anwesend“ gebucht und noch NICHT verrechnet ist — dazu das ausgegebene Material. Eine Position kann deshalb nie zweimal auf eine Rechnung geraten. Gesperrt werden die Belege aber erst beim Anlegen, nicht schon beim Zusammenstellen: bis dahin lässt sich alles gefahrlos ansehen und wieder verwerfen."
        // Das ✕ wie in jedem Fensterkopf (E74, E76): die Karte steht hier an der Stelle eines Fensters.
        action={<IconButton label="Schließen" onClick={erstellenSchliessen}><Icon name="schliessen" size={22} /></IconButton>}
      >
        <div className="formular space-y-4">
          {ersatz && (
            <Hinweiszeile>
              <p><b>Ersetzt {ersatz.alt.invoiceNumber}.</b></p>
              <p>
                Beim Erstellen wird {ersatz.alt.invoiceNumber} storniert (Grund: {ersatz.grund}) und diese Rechnung im
                selben Zug ausgestellt. Geht dabei etwas schief, bleibt {ersatz.alt.invoiceNumber} unverändert. Die
                Stornorechnung dazu stellst du danach an {ersatz.alt.invoiceNumber} aus, wenn sie schon beim Kunden war.
              </p>
            </Hinweiszeile>
          )}
          <BaustellenSelect
            id="invproj"
            companyId={user.companyId}
            value={projectNumber}
            onChange={(nr, p) => {
              /*
                DIE AUSWAHL MELDET DIE BAUSTELLE ZURÜCK, sobald ihre Stammdaten
                da sind. Beim Ersatz (V6) ist das die vorbelegte Baustelle —
                kein Wechsel, die vorbelegte Vorschau bleibt.
              */
              const rueckmeldung = !!ersatz && nr === ersatz.alt.projectNumber;
              if (!rueckmeldung) {
                baustelleWaehlen(nr);
                setPreview(null);
                setError(null);
                setHinweis(null);
              }
              // Abgerechnet wird typischerweise NACH dem Abschluss der
              // Baustelle. Sie muss deshalb auch dann auffindbar sein, wenn
              // sie nicht mehr laeuft — und ihre Stammdaten mit ihr.
              if (p) setProjects((alt) => (alt.some((x) => x.projectNumber === p.projectNumber) ? alt : [...alt, p]));
            }}
          />
          {/*
            DIE ART STEHT VOR DEM ZUSAMMENSTELLEN, nicht danach: sie
            entscheidet, woraus die Positionen entstehen. Eine Anzahlung kommt
            nicht aus Zeiteinträgen — es gibt noch keine.
          */}
          {artWaehlbar && (
            <SelectField
              id="inv-art"
              label="Art der Rechnung"
              value={art}
              onChange={(e) => {
                setArtWahl(e.target.value as RechnungsArt);
                setPreview(null);
                setGewaehlteAbzuege([]);
                setError(null);
                setHinweis(null);
              }}
            >
              <option value="einzel">Rechnung (ganze Leistung)</option>
              <option value="anzahlung">Anzahlung (Leistung kommt noch)</option>
              <option value="teil">Teilrechnung (Bauabschnitt)</option>
              <option value="schluss">Schlussrechnung (zieht Anzahlungen ab)</option>
            </SelectField>
          )}
          {art === 'anzahlung' && (
            <div>
              <ZahlWertFeld
                id="anzahlung-prozent"
                label="Anteil vom angenommenen Angebot (%)"
                wert={anzahlungProzent}
                leerAls={null}
                onWert={(n) => setAnzahlungProzent(n)}
              />
              {anteilFehler(anzahlungProzent) && (
                <p className="mt-1 text-meta text-danger">{anteilFehler(anzahlungProzent)}</p>
              )}
              {/* Offen stehen lassen: hinter einem „i“ läge der Hinweis zwei Klicks weiter als vorher. */}
              <div className="mt-3">
                <Hinweiszeile>
                  <p>
                    {/*
                      „DIE GANZE LEISTUNG“ STIMMTE NICHT IMMER (Testbericht Runde 6,
                      Hinweis 8): nach einer Teilrechnung mit „Leistung bis“ führt die
                      Schlussrechnung nur an, was danach kam — die Teilrechnung hat ihre
                      Stunden und Scheine schon verrechnet.
                    */}
                    Eine Anzahlung verrechnet noch keine Leistung: sie nimmt keine Stunden und kein
                    Material auf und sperrt deshalb auch keine Belege. Die Schlussrechnung führt später
                    die Leistung an, die noch auf keiner Rechnung steht — was eine Teilrechnung schon mit
                    Stunden und Scheinen verrechnet hat, steht dort nicht noch einmal —, und zieht diese
                    Anzahlung samt Umsatzsteuer wieder ab.
                  </p>
                </Hinweiszeile>
              </div>
            </div>
          )}

          {/*
            DIE KONDITIONEN SIND DIE SELTENE AUSNAHME (Regel 9): zugeklappt,
            wie vorher — jetzt mit demselben Baustein wie jedes Formular.
          */}
          <WeitereAngaben titel="Konditionen für diese Rechnung anpassen">
            <p className="text-meta text-ink-muted">
              Nur für diese Rechnung{' '}
              <InfoHint about="die Konditionen dieser Rechnung">
                Die Änderung gilt nur für diese Rechnung. Stundensätze und Zuschläge wirken beim
                (erneuten) Zusammenstellen; Zahlungsziel, Skonto und Umsatzsteuer stehen gleich unter
                den Summen der Vorschau, samt Hinweis, wo sie vom Betrieb abweichen. Nach dem
                Ausstellen, beim Verwerfen, Schließen oder Wechsel der Baustelle gelten wieder die
                Sätze des Betriebs aus den Einstellungen.
              </InfoHint>
            </p>
            <FormGrid>
              <ZahlWertFeld id="r-fach" label="Facharbeiter €/h"
                wert={rates.fach}
                onWert={(n) => setRates({ ...rates, fach: n ?? 0 })} />
              <ZahlWertFeld id="r-helper" label="Helfer €/h"
                wert={rates.helper}
                onWert={(n) => setRates({ ...rates, helper: n ?? 0 })} />
              <InputField id="r-night" label="Nachtzuschlag %" type="number" min="0" step="5"
                value={String(Math.round(rates.nightSurcharge * 100))}
                onChange={(e) =>
                  setRates({ ...rates, nightSurcharge: (Number(e.target.value) || 0) / 100 })
                } />
              <InputField id="r-emergency" label="Notdienstzuschlag %" type="number" min="0" step="5"
                value={String(Math.round(rates.emergencySurcharge * 100))}
                onChange={(e) =>
                  setRates({ ...rates, emergencySurcharge: (Number(e.target.value) || 0) / 100 })
                } />
              <InputField id="r-due" label="Zahlungsziel (Tage)" type="number" min="0"
                value={String(rates.dueDays)}
                onChange={(e) => setRates({ ...rates, dueDays: Number(e.target.value) || 0 })} />
              <ZahlWertFeld id="r-skonto" label="Skonto %"
                placeholder="leer = keines"
                wert={rates.skontoProzent || null}
                onWert={(n) => setRates({ ...rates, skontoProzent: n || undefined })} />
              <InputField id="r-skonto-tage" label="Skontofrist (Tage)" type="number" min="0"
                placeholder="leer = keines"
                value={rates.skontoTage ? String(rates.skontoTage) : ''}
                onChange={(e) => setRates({ ...rates, skontoTage: Number(e.target.value) || undefined })} />
              {/*
                „0 % (Reverse Charge)" STAND HIER UND WAR EINE FALLE.

                Die Auswahl setzte nur den Satz auf null. Weder der
                Pflichthinweis nach § 11 Abs 1a UStG noch die UID des
                Empfängers kamen dabei auf den Beleg — die Rechnung sah aus
                wie Reverse Charge und war keine. Und sie hätte gegolten: als
                Vorgabe für JEDE Rechnung des Betriebs, auch die an
                Privatkunden.

                Der Übergang der Steuerschuld hängt an der einzelnen Leistung,
                nicht am Betrieb. Er wird deshalb je Rechnung angehakt, unten
                in der Vorschau. Die Null bleibt als Satz wählbar — es gibt
                echte Nullfälle wie die Ausfuhrlieferung —, aber ohne die
                Beschriftung, die etwas anderes verspricht.
              */}
              <SelectField id="r-vat" label="USt-Satz" value={String(rates.vatRate)}
                onChange={(e) => setRates({ ...rates, vatRate: Number(e.target.value) })}>
                <option value="0.2">20 %</option>
                <option value="0.13">13 %</option>
                <option value="0.1">10 %</option>
                <option value="0">0 %</option>
              </SelectField>
            </FormGrid>
          </WeitereAngaben>

          {/* Die Beschriftung bricht nicht um: bei 834 px stand
              „zusammenstell|en" auf drei Zeilen (Prüflauf 25.09.2026,
              P4-18). Einspaltig hat der Knopf jetzt die volle Breite des
              Formulars für sich. */}
          <div>
            <Button
              onClick={() => buildPreview()}
              loading={busy && !preview}
              disabled={!projectNumber}
              className="shrink-0 whitespace-nowrap"
            >
              {art === 'anzahlung' ? 'Anzahlung vorbereiten' : 'Positionen zusammenstellen'}
            </Button>
          </div>

          {error && <ErrorState message={error} />}
          {hinweis && (
            <Hinweiszeile stufe="warn" role="status">
              <p><b>Nichts zusammengestellt</b></p>
              <p className="mt-0.5">{hinweis}</p>
            </Hinweiszeile>
          )}
        </div>
      </Card>
      {/* Vorschau vor dem Erzeugen: danach sind die Belege gesperrt und eine
          Korrektur ginge nur noch über Storno. */}
      {preview && (
        <Card
          title="Vorschau"
          hint={
            'Hier ist noch nichts geschrieben. Positionen lassen sich ändern, löschen und ' +
            'ergänzen — auch das vorbereitete Material — denn eine Rechnung ist selten genau ' +
            'das, was Zeiterfassung und Scheine hergeben. Verbindlich wird alles erst mit ' +
            '„Rechnung anlegen“: dann zieht sie ihre Nummer, die Belege werden gesperrt, und ' +
            'beides ist nur noch über einen Storno rückgängig zu machen. Bei Regie ist „Leistung ' +
            'bis“ zugleich der Stichtag: wer ihn früher setzt, kann bis dahin neu zusammenstellen — ' +
            'spätere Stunden und Scheine bleiben für die nächste Rechnung offen. Darunter steht, was ' +
            'das Lager für die Baustelle ausgegeben hat und auf keinem Schein steht; „Übernehmen“ ' +
            'setzt es zum Katalogpreis ein. Was diese Vorschau zeigt, gilt mit dem Anlegen als ' +
            'abgerechnet, übernommen oder nicht; was danach ausgegeben wird — auch am selben Tag ' +
            'oder als spät abgehakte Rüstliste —, kommt auf die nächste Rechnung. Ohne Leistungszeitraum entsteht ' +
            'keine Rechnung (außer der Anzahlung); bei Pauschale und Einheitspreis ist er aus den ' +
            'Belegen vorbelegt, sonst aus Beginn und Ende der Baustelle (höchstens bis heute). Ist ' +
            'die Baustelle aus einer Wartung mit Preis entstanden, steht die Wartung „laut ' +
            'Vereinbarung“ zum Übernehmen da.'
          }
        >
          {/*
            DER LEISTUNGSZEITRAUM STEHT VOR DEN POSITIONEN.

            Er ist Pflichtangabe nach § 11 Abs 1 Z 4 UStG und fehlte auf jeder
            bisher geschriebenen Rechnung. Vorbelegt aus den Belegen, aber
            änderbar: eine Teilrechnung oder eine später gebuchte Nacharbeit
            soll den Zeitraum nicht verschieben, den der Betrieb dem Kunden
            gegenüber nennen will.
          */}
          <div className="formular mb-4">
            <FormGrid>
            <InputField
              id="leistung-von"
              label={art === 'anzahlung' ? 'Leistung voraussichtlich von' : 'Leistung von'}
              type="date"
              value={leistungVon}
              onChange={(e) => setLeistungVon(e.target.value)}
            />
            <InputField
              id="leistung-bis"
              label={art === 'anzahlung' ? 'Leistung voraussichtlich bis' : 'Leistung bis'}
              type="date"
              value={leistungBis}
              onChange={(e) => setLeistungBis(e.target.value)}
            />
            </FormGrid>
          </div>
          {/*
            BEI EINER ANZAHLUNG IST DER LEERE ZEITRAUM KEIN MANGEL, sondern
            die Wahrheit: die Leistung ist noch nicht erbracht. Die Warnung
            stünde hier gegen den Beleg — und wer sie befolgt, trägt ein
            Datum ein, das es nicht gibt.
          */}
          {zeitraumFehlt && (
            <div className="mb-3">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                § 11 UStG verlangt Tag oder Zeitraum der Leistung, sonst wackelt beim Kunden der
                Vorsteuerabzug. Für einen einzelnen Tag beide Felder gleich setzen.
              </p>}>
                <p>Ohne Leistungszeitraum wird die Rechnung nicht erstellt.</p>
              </Hinweiszeile>
            </div>
          )}
          {/*
            VERDREHT IST NICHT DASSELBE WIE FEHLEND.

            Die Felder sind vorbelegt, aber änderbar — und wer eines der
            beiden von Hand korrigiert, kann sie vertauschen. Auf der Rechnung
            stünde dann „30.09.2026 – 01.09.2026". Anders als bei einem
            Tippfehler in einer Maske ist das hier nicht zurückzunehmen: eine
            geschriebene Rechnung geht nur noch über einen Storno weg, und
            zwischendurch ist sie beim Kunden und im Journal.

            Seit dem Testbericht Runde 6 (M8) sperrt der fehlende Zeitraum den
            Knopf — der verdrehte deshalb ebenso: zwei verschiedene Maßstäbe
            in derselben Maske wären für niemanden nachvollziehbar.
          */}
          {zeitraumVerdreht && (
            <div className="mb-3">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                So stünde der Zeitraum verdreht auf der Rechnung, und zurückzunehmen wäre das nur noch
                mit einem Storno.
              </p>}>
                <p>„Leistung bis“ liegt vor „Leistung von“ — erst berichtigen, dann erstellen.</p>
              </Hinweiszeile>
            </div>
          )}
          {/*
            „LEISTUNG BIS“ IST DER STICHTAG (23.10.2026). Eine Baustelle über
            Wochen hat nicht für jede Buchung einen Schein; verrechnet wird in
            Etappen. Wer den Tag ändert, bekommt hier das passende neue
            Zusammenstellen angeboten — nicht stillschweigend, weil es eigene
            Änderungen an den Positionen ersetzt. Ohne Klick bleibt es bei der
            Meldung, wie beim verdrehten Zeitraum darüber.
          */}
          {(stichtagFolge.zuViel > 0 || stichtagFolge.fehlt > 0) && (
            <div className="mb-3">
              <Hinweiszeile stufe="warn">
                <p>
                  {stichtagFolge.zuViel > 0
                    ? `${stichtagFolge.zuViel === 1 ? 'Ein Beleg' : `${stichtagFolge.zuViel} Belege`} (Stunden, Scheine oder Material) in dieser Vorschau ${stichtagFolge.zuViel === 1 ? 'liegt' : 'liegen'} nach dem ${datumAT(leistungBis)}.`
                    : `Bis zum ${datumAT(leistungBis)} ${stichtagFolge.fehlt === 1 ? 'ist noch ein Beleg' : `sind noch ${stichtagFolge.fehlt} Belege`} (Stunden, Scheine oder Material) offen, die diese Vorschau nicht enthält.`}{' '}
                  Neu zusammengestellt kommt genau das bis zu diesem Tag auf die Rechnung, Späteres
                  bleibt für die nächste offen. Eigene Änderungen an den Positionen gehen dabei
                  verloren.
                </p>
                <div className="mt-2">
                  <Button variant="secondary" loading={busy} onClick={() => buildPreview(leistungBis)}>
                    Bis {datumAT(leistungBis)} neu zusammenstellen
                  </Button>
                </div>
              </Hinweiszeile>
            </div>
          )}
          {/*
            WAS DER KUNDE UNTERSCHRIEBEN HAT, NEBEN DEM, WAS VERRECHNET WIRD.

            Die Rechnung nimmt alle unverrechneten Stunden der Baustelle; der
            Kunde hat einen Schein über die Zeit BEI IHM in der Hand — ohne
            Anfahrt, ohne Vorbereitung in der Werkstatt. Beides darf
            auseinandergehen, und zwar zu Recht. Nur sagte es niemandem, wenn
            die Rechnung deutlich darüber liegt, und die Reklamation kommt
            erst, wenn sie schon draussen ist.

            GEKAPPT WIRD NICHTS. Die Zahl steht da, entschieden wird im Büro.

            NUR BEI REGIE (Testbericht Runde 5, G11). Bei Pauschale und
            Einheitspreis kommen die Stunden nicht als Zeilen auf die
            Rechnung — „verrechnet werden 27:55 Std … mehr, als der Kunde
            unterschrieben hat“ stand dort über „werden nicht einzeln
            verrechnet“. Ob mehr gearbeitet wurde, zeigt die Nachkalkulation.
          */}
          {pauschalAus === null && (abgleich.scheine > 0 || abgleich.ohneSchein.length > 0) && (
            <div className="mb-3">
              <Hinweiszeile
                offenWeil="Abgleich Scheine gegen Buchungen vor dem Erstellen: die Zahlen je Person und Tag sind die Auskunft selbst (U9)"
                stufe={
                  abgleich.auffaellig || abgleich.zuWenig || abgleich.fehlend.length > 0 ||
                  abgleich.ohneSchein.length > 0
                    ? 'warn'
                    : undefined
                }
              >
                <p>
                  {abgleich.scheine > 0 && (
                  <>
                  {abgleich.scheine === 1
                    ? 'Ein noch nicht verrechneter Schein bestätigt'
                    : `${abgleich.scheine} noch nicht verrechnete Scheine bestätigen`}{' '}
                  <strong>{fmtDauer(abgleich.bestaetigtMin)}</strong>, verrechnet werden{' '}
                  <strong>{fmtDauer(abgleich.verrechnetMin)}</strong>
                  {abgleich.auffaellig ? (
                    <>
                      {' '}
                      — <strong>{fmtDauer(abgleich.mehrMin)} mehr, als der Kunde unterschrieben hat.</strong>{' '}
                      Das kann stimmen: Vorfertigung in der Werkstatt und der Weg zum Großhändler
                      zählen auf die Baustelle, stehen aber auf keinem Schein. Nur wird der Kunde
                      danach fragen — besser jetzt als nach dem Versand.
                    </>
                  ) : abgleich.zuWenig ? (
                    <>
                      {' '}
                      — <strong>{fmtDauer(abgleich.wenigerMin)} weniger, als auf noch nicht verrechneten
                      Scheinen unterschrieben ist.</strong>{' '}
                      Meist ist die Zeit noch nicht gebucht: der Nachtrag steht beim Monteur in der
                      Zeiterfassung offen. Gebucht kommt sie auf die nächste Rechnung dieser Baustelle —
                      dann bekommt der Kunde für einen Einsatz zwei.
                    </>
                  ) : abgleich.fehlend.length > 0 ? (
                    ' — aber nicht jede unterschriebene Stunde steht darauf:'
                  ) : (
                    '.'
                  )}
                  {/*
                    JE PERSON, TAG UND SATZ. Die Summe oben kann stimmen und trotzdem
                    einen Verlust verdecken: fehlen die Facharbeiterstunden vom 24.,
                    während Helferstunden vom 21. gebucht sind, ist sie gleich —
                    und der Kunde hat für die einen unterschrieben, nicht für die
                    anderen (Prüflauf 24.09.2026).
                  */}
                  {abgleich.fehlend.length > 0 && (
                    <span className="mt-1 block">
                      {abgleich.fehlend.map((f) => (
                        <span key={`${f.datum}|${f.name}|${f.helfer}`} className="block">
                          {f.datum.slice(8, 10)}.{f.datum.slice(5, 7)}. · {f.name} ·{' '}
                          {satzName(f.satz)}: unterschrieben{' '}
                          <strong>{fmtDauer(f.bestaetigtMin)}</strong>, verrechnet{' '}
                          <strong>{fmtDauer(f.verrechnetMin)}</strong>
                          {f.andererSatzMin > 0 &&
                            ` (als ${f.helfer ? 'Facharbeiter' : 'Helfer'} ${fmtDauer(f.andererSatzMin)})`}
                        </span>
                      ))}
                      <span className="mt-1 block">
                        Meist ist die Zeit noch nicht oder zum anderen Satz gebucht. Nachbuchen oder
                        berichtigen, dann die Positionen neu zusammenstellen.
                      </span>
                    </span>
                  )}
                  </>
                  )}
                  {/*
                    GEBUCHT, ABER OHNE UNTERSCHRIEBENEN SCHEIN (Testbericht
                    30.09.2026, H2) — je Person, Tag und Satz. Verrechnet
                    werden darf das; der Kunde hat es nur nirgends bestätigt.
                  */}
                  {abgleich.ohneSchein.length > 0 && (
                    <span className={`block ${abgleich.scheine > 0 ? 'mt-2' : ''}`}>
                      Gebucht, aber ohne unterschriebenen Schein:
                      {abgleich.ohneSchein.map((o) => (
                        <span key={`${o.datum}|${o.name}|${o.helfer}`} className="block">
                          {o.datum.slice(8, 10)}.{o.datum.slice(5, 7)}. · {o.name} ·{' '}
                          {/* Die Einstufung der Buchung, beim Lehrling mit Lehrjahr (G16). */}
                          {satzName(o.satz)}: <strong>{fmtDauer(o.verrechnetMin)}</strong>
                        </span>
                      ))}
                    </span>
                  )}
                </p>
              </Hinweiszeile>
            </div>
          )}
          {pauschalAus !== null && (
            <div className="mb-3">
              <Hinweiszeile>
                <p>
                  {nachAufmass
                    ? art === 'teil'
                      ? `Einheitspreisbaustelle: die Mengen des bisherigen Aufmaßes bitte eintragen${pauschalAus ? ` — Positionen und Preise aus dem Angebot ${pauschalAus}` : ''}. Die Schlussrechnung zieht diese Teilrechnung ab.`
                      : pauschalAus
                        ? `Einheitspreisbaustelle: Positionen und Einheitspreise kommen aus dem Angebot ${pauschalAus}. Die Mengen bitte nach Aufmaß eintragen — vorbelegt sind die des Angebots. Stunden und Material der Scheine werden nicht einzeln verrechnet.`
                        : 'Einheitspreisbaustelle ohne angenommenes Angebot: Positionen, Mengen nach Aufmaß und Einheitspreise bitte eintragen. Stunden und Material der Scheine werden nicht einzeln verrechnet.'
                    : art === 'teil'
                    ? 'Pauschalbaustelle: den Teilbetrag legt die Vereinbarung fest — die Schlussrechnung zieht ihn ab.'
                    : pauschalAus
                      ? `Pauschalbaustelle: die Positionen kommen aus dem Angebot ${pauschalAus}. Stunden und Material der Scheine sind darin enthalten und werden nicht einzeln verrechnet.`
                      : 'Pauschalbaustelle ohne angenommenes Angebot: den vereinbarten Betrag bitte in der Zeile eintragen. Stunden und Material der Scheine sind darin enthalten.'}
                </p>
              </Hinweiszeile>
            </div>
          )}
          {art === 'anzahlung' && anzahlungOhneAngebot && (
            <div className="mb-3">
              <Hinweiszeile>
                <p>
                  Zu dieser Baustelle gibt es kein angenommenes Angebot: den vereinbarten Betrag
                  bitte in der Zeile eintragen.
                </p>
              </Hinweiszeile>
            </div>
          )}
          {/*
            EIN SCHEIN IM SCHON ABGERECHNETEN ZEITRAUM (24.10.2026), dessen
            Material jene Rechnung schon trägt — etwa aus dem Lager
            übernommen. Abgezogen wird nichts: ob es zweimal hingehört, weiß
            nur, wer die Baustelle kennt.
          */}
          {nachgetragen.map((n) => (
            <div key={n.scheinId} className="mb-3">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                {n.rechnung} trägt bereits {n.artikel.join(', ')}. Bitte prüfen, ob es hier ein zweites Mal
                hingehört — sonst die Zeile anpassen oder entfernen.
              </p>}>
                <p>Der Schein vom {datumAT(n.datum)} liegt im Zeitraum, den {n.rechnung} schon abgerechnet hat.</p>
              </Hinweiszeile>
            </div>
          ))}
          {/*
            MATERIAL, DAS EINE FRÜHERE RECHNUNG SCHON OHNE SCHEIN TRÄGT
            (Testbericht Runde 6, M4) — gleich welcher Zeitraum. Der Fall aus
            dem Bericht: Teilrechnung mit 6 Pressfittings aus dem Lager, der
            Schein vom 22.10. in der Schlussrechnung brachte 5 noch einmal.
          */}
          {schonOhneSchein.map((n) => (
            <div key={`${n.scheinId}|${n.rechnung}`} className="mb-3">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                Er bringt {n.artikel.map((a) => `${a.name} ${fmtMenge(a.aufSchein)} ${a.einheit}`.trim()).join(', ')} —{' '}
                {n.rechnung} trägt davon schon{' '}
                {n.artikel.map((a) => `${fmtMenge(a.aufRechnung)} ${a.einheit}`.trim()).join(', ')} ohne Schein
                (aus dem Lager übernommen oder von Hand eingesetzt). Bitte prüfen, ob es hier ein zweites Mal
                hingehört — sonst die Zeile anpassen oder entfernen.
              </p>}>
                <p>Material vom Schein vom {datumAT(n.datum)} steht womöglich schon auf {n.rechnung}.</p>
              </Hinweiszeile>
            </div>
          ))}
          {preview.materialOhnePreis.length > 0 && (
            <div className="mb-3">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                {preview.materialOhnePreis.join(', ')}. Preis hier eintragen oder die Zeile entfernen —
                im Lager gepflegt, kommt er beim nächsten Mal von selbst.
              </p>}>
                <p>Ohne Preis im Katalog und deshalb mit 0,00 € eingesetzt: {preview.materialOhnePreis.length === 1 ? '1 Position' : `${preview.materialOhnePreis.length} Positionen`}.</p>
              </Hinweiszeile>
            </div>
          )}
          {/* Positionen sind bearbeitbar, nicht nur ansehbar.
              Eine Rechnung ist selten genau das, was die Zeiterfassung
              hergibt: eine Anfahrt kommt dazu, eine Stunde wird dem Kunden
              erlassen, ein Pauschalposten ersetzt drei Zeilen. Wer das nicht
              hier tun kann, tut es danach von Hand in Word — und dann stimmt
              die Rechnung im System nicht mehr mit der ueberein, die der
              Kunde bekommen hat. */}
          {/* `relative`: sonst entkommt die unsichtbare Spaltenbeschriftung
              („Entfernen“, absolut gesetzt) dem Rollbereich, und die ganze
              Seite liess sich am Handy um 216 px seitwärts schieben.
              Die Beträge stehen `whitespace-nowrap`: am Handy war die
              Spalte „Netto“ 24 px schmal, „€ 1 404,00“ brach Zeichen für
              Zeichen, und jede Zeile wurde 200 px hoch. */}
          {ohneBelege && (
            <div className="mb-3">
              <Hinweiszeile>
                <p>
                  {ohneBelege} Was verrechnet werden soll — etwa eine vereinbarte Pauschale —, mit
                  „Position hinzufügen“ eintragen.
                </p>
              </Hinweiszeile>
            </div>
          )}
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[34rem] text-fliess">
              <thead>
                {/*
                  KOPF UND FELD BÜNDIG (Testbericht Runde 6, G2): „Menge“ und
                  „EP“ stehen rechts, also stehen ihre Felder rechts in der
                  Zelle — vorher links, und „EP“ hing rund 70 px neben seinem
                  Feld. Kein Kopf bricht um.
                */}
                <tr className="border-b border-line text-left text-ink-muted">
                  <th className="whitespace-nowrap py-1 pr-3 font-normal">Position</th>
                  <th className="whitespace-nowrap py-1 pr-3 text-right font-normal">Menge</th>
                  <th className="whitespace-nowrap py-1 pr-3 font-normal">Einheit</th>
                  <th className="whitespace-nowrap py-1 pr-3 text-right font-normal">EP</th>
                  <th className="whitespace-nowrap py-1 pr-3 text-right font-normal">Netto</th>
                  <th className="py-1 text-right font-normal">
                    <span className="sr-only">Entfernen</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {preview.positions.map((p, i) => !istPreiszeile(p) ? (
                  /*
                    TITEL UND TEXT AUS DEM ANGEBOT (M18): nur die Bezeichnung,
                    keine Menge und kein Preis — sie zählen nie zur Summe.
                  */
                  <tr key={i} className="border-b border-line align-top">
                    <td colSpan={5} className="py-2 pr-3">
                      <WachsendesTextfeld
                        aria-label={`${p.art === 'titel' ? 'Titel' : 'Text'} ${i + 1}`}
                        className={p.art === 'titel' ? 'position-titel' : 'position-textzeile'}
                        value={p.label}
                        onWert={(label) => setPos(i, { label })}
                      />
                    </td>
                    <td className="py-2 text-right">
                      <IconButton
                        label={`${p.art === 'titel' ? 'Titel' : 'Text'} ${i + 1} entfernen`}
                        tone="danger"
                        onClick={() => entfernePos(i)}
                      >
                        <Icon name="papierkorb" size={22} />
                      </IconButton>
                    </td>
                  </tr>
                ) : (
                  /*
                    LANGE BEZEICHNUNGEN BRECHEN UM (G2): ein Textfeld, das mit
                    dem Inhalt wächst, statt „…Nachtc“ abzuschneiden. Die Zeile
                    steht oben bündig, damit Menge und Preis neben dem Anfang
                    der Bezeichnung bleiben.
                  */
                  <tr key={i} className="border-b border-line align-top">
                    <td className="py-2 pr-3">
                      <WachsendesTextfeld
                        aria-label={`Bezeichnung Position ${i + 1}`}
                        className="position-bezeichnung"
                        value={p.label}
                        onWert={(label) => setPos(i, { label })}
                      />
                      {positionsRabattText(p.rabattProzent) && (
                        <span className="mt-1 block text-meta text-ink-muted">{positionsRabattText(p.rabattProzent)} (aus dem Angebot)</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right">
                      {/* Über die zentrale Zahlenlesung (M15): „7.500,50“ ist keine 0 mehr. */}
                      {/* Drei bzw. vier Nachkommastellen — so viele speichern die Spalten (N-G-4). */}
                      <ZahlZelle
                        aria-label={`Menge Position ${i + 1}`}
                        className="position-menge"
                        stellen={3}
                        wert={p.qty}
                        onWert={(n) => setPos(i, { qty: n })}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        aria-label={`Einheit Position ${i + 1}`}
                        className="position-einheit"
                        value={p.unit}
                        // Vorbelegt: beim Hineintippen ersetzen statt anhängen (Testbericht 30.09.2026, G2).
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setPos(i, { unit: e.target.value })}
                      />
                    </td>
                    <td className="py-2 pr-3 text-right">
                      <ZahlZelle
                        aria-label={`Einzelpreis Position ${i + 1}`}
                        /*
                          EINE NULL FÄLLT AUF, statt sich als Zahl zu tarnen.

                          Der Hinweis über der Tabelle nennt die betroffenen
                          Artikel — in einer Rechnung mit zwanzig Zeilen ist
                          das trotzdem eine Suche. Ein Preis von 0,00 € sieht
                          aus wie ein Preis; nur die Farbe sagt, dass hier
                          noch eine Entscheidung fehlt.
                        */
                        className={p.unitPrice === 0 ? 'position-preis-fehlt' : 'position-preis'}
                        stellen={4}
                        wert={p.unitPrice}
                        onWert={(n) => setPos(i, { unitPrice: n })}
                      />
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right font-normal">
                      <span className="position-betrag">{euro(p.netto)}</span>
                    </td>
                    <td className="py-2 text-right">
                      <IconButton
                        label={`Position ${i + 1} entfernen`}
                        tone="danger"
                        onClick={() => entfernePos(i)}
                      >
                        <Icon name="papierkorb" size={22} />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4} className="pt-2 pr-3 text-right">
                    {preview.discountAmount > 0 ? 'Zwischensumme' : 'Netto'}
                  </td>
                  <td className="whitespace-nowrap pt-2 pr-3 text-right">{euro(preview.subtotalNetto)}</td>
                  <td />
                </tr>
                {preview.discountAmount > 0 && preview.discount && (
                  <>
                    <tr className="text-danger">
                      <td colSpan={4} className="pr-3 text-right">{discountLabel(preview.discount)}</td>
                      <td className="whitespace-nowrap pr-3 text-right">−{euro(preview.discountAmount)}</td>
                      <td />
                    </tr>
                    <tr>
                      <td colSpan={4} className="pr-3 text-right">Netto</td>
                      <td className="whitespace-nowrap pr-3 text-right">{euro(preview.totalNetto)}</td>
                      <td />
                    </tr>
                  </>
                )}
                <tr>
                  <td colSpan={4} className="pr-3 text-right">
                    {reverseCharge ? 'Umsatzsteuer' : `USt. ${Math.round(satz * 100)} %`}
                  </td>
                  <td className="whitespace-nowrap pr-3 text-right">
                    {reverseCharge ? 'Übergang der Steuerschuld' : euro(preview.totalVat)}
                  </td>
                  <td />
                </tr>
                <tr className={abzuege.length > 0 ? '' : 'font-semibold'}>
                  <td colSpan={4} className="pr-3 text-right">
                    {/* Wo abgezogen wird, ist diese Zeile nicht der
                        Rechnungsbetrag, sondern die volle Leistung. */}
                    {abzuege.length > 0
                      ? 'Gesamtleistung brutto'
                      : reverseCharge
                        ? 'Rechnungsbetrag'
                        : 'Brutto'}
                  </td>
                  <td className="whitespace-nowrap pr-3 text-right">{euro(preview.totalBrutto)}</td>
                  <td />
                </tr>
                {abzuege.map((v) => (
                  <tr key={v.invoiceId} className="text-danger">
                    <td colSpan={4} className="pr-3 text-right">
                      abzüglich {v.invoiceNumber} vom {datumAT(v.invoiceDate)} (netto {euro(v.netto)} +
                      USt {euro(v.vat)})
                    </td>
                    <td className="whitespace-nowrap pr-3 text-right">−{euro(v.brutto)}</td>
                    <td />
                  </tr>
                ))}
                {abzuege.length > 0 && summen && (
                  <tr className="font-semibold">
                    <td colSpan={4} className="pr-3 text-right">Restforderung brutto</td>
                    <td className="whitespace-nowrap pr-3 text-right">{euro(summen.totalBrutto)}</td>
                    <td />
                  </tr>
                )}
              </tfoot>
            </table>
          </div>

          {/*
            DIE ZAHLUNG, WIE SIE AUF DEN BELEG KOMMT (Durchsicht 15.11.2026, G1).
            Fest unter den Summen, nicht zugeklappt: nach dem Ausstellen ist
            all das eingefroren. Eine Abweichung vom Betrieb steht als Text mit
            Zeichen da — keine Farbfläche (V10).
          */}
          {zahlungsAngaben && (
            <section className="rechnung-abschnitt mt-4" aria-label="Zahlung">
              <span className="section-label">Zahlung</span>
              <dl className="divide-y divide-line text-fliess">
                <div className="rechnung-detail-zeile">
                  <dt className="shrink-0 text-ink-muted">Zahlungsziel</dt>
                  <dd className="text-right text-ink">
                    {`${rates.dueDays} ${rates.dueDays === 1 ? 'Tag' : 'Tage'}, bis ${datumAT(zahlungsAngaben.zahlungsziel)}`}
                  </dd>
                </div>
                <div className="rechnung-detail-zeile">
                  <dt className="shrink-0 text-ink-muted">Skonto</dt>
                  <dd className="text-right text-ink">
                    {zahlungsAngaben.skonto
                      ? `${zahlungsAngaben.skonto.skontoProzent.toLocaleString('de-AT', { maximumFractionDigits: 2 })} % bei Zahlung bis ${datumAT(zahlungsAngaben.skonto.skontoBis)}: ${euro(zahlungsAngaben.skonto.betrag)}`
                      : zahlungsAngaben.skontoNichtFuerArt
                        ? 'keines — Skonto gibt es nur auf Rechnung und Schlussrechnung'
                        : 'keines'}
                  </dd>
                </div>
                {ruecklassArt && (
                  <div className="rechnung-detail-zeile">
                    <dt className="shrink-0 text-ink-muted">Rücklass</dt>
                    <dd className="text-right text-ink">
                      {ruecklass
                        ? `${RUECKLASS_NAME[ruecklass.art]} ${ruecklass.prozent.toLocaleString('de-AT', { maximumFractionDigits: 2 })} %: ${euro(ruecklass.betrag)}, ${ruecklass.bis ? `fällig am ${datumAT(ruecklass.bis)}` : 'Fälligkeit fehlt'}`
                        : 'keiner'}
                    </dd>
                  </div>
                )}
                <div className="rechnung-detail-zeile">
                  <dt className="shrink-0 text-ink-muted">Zahlbetrag</dt>
                  <dd className="rechnung-detail-betrag">
                    <span>{euro(zahlungsAngaben.zahlbetrag)}</span>
                    {zahlungsAngaben.zahlbetragMitSkonto != null && (
                      <span className="rechnung-detail-zusatz">mit Skonto {euro(zahlungsAngaben.zahlbetragMitSkonto)}</span>
                    )}
                  </dd>
                </div>
              </dl>
              {konditionenAbweichend.length > 0 && (
                <p className="text-fliess text-ink">
                  <Warnung>Abweichend vom Betrieb</Warnung>{' '}
                  {konditionenAbweichend.join(' · ')}
                </p>
              )}
            </section>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => neuePos()}>
              Position hinzufügen
            </Button>
            <Button variant="ghost" onClick={() => neuePos('Anfahrt', 1, 'Pauschale')}>
              Anfahrt
            </Button>
          </div>

          {/*
            AUS DER WARTUNG (Testbericht Runde 6, M9): der vereinbarte Preis je
            Wartung als Vorschlag. Übernommen wird auf Klick — ob daneben noch
            Stunden oder Material verrechnet werden, steht im Vertrag, nicht
            hier. Steht die Wartung schon auf einer gültigen Rechnung dieser
            Baustelle, sagt es der Vorschlag. „übernommen“ liest die Zeilen
            der Vorschau (M01e): wer die Zeile entfernt, kann sie wieder
            übernehmen, statt dass der Vorschlag gesperrt bliebe.
          */}
          {wartungVorschlaege.length > 0 && (
            <div className="mt-4 border-t border-line pt-4">
              <div className="mb-2">
                <span className="section-label">Aus der Wartung</span>
              </div>
              <List>
                {wartungVorschlaege.map((v) => (
                  <ListRow
                    key={v.schluessel}
                    title={v.label}
                    subtitle={[
                      'Preis je Wartung laut Vereinbarung',
                      v.am ? `gewartet am ${datumAT(v.am)}` : 'noch nicht als erledigt eingetragen',
                    ].join(' · ')}
                    wert={euro(v.preis)}
                  >
                    {v.schonAuf ? (
                      <span className="text-meta text-ink-muted">auf {v.schonAuf}</span>
                    ) : preview.positions.some((p) => p.wartungId === wartungsKennung(v)) ? (
                      <span className="text-meta text-ink-muted">übernommen</span>
                    ) : (
                      <Button variant="secondary" onClick={() => wartungUebernehmen(v)}>
                        Übernehmen
                      </Button>
                    )}
                  </ListRow>
                ))}
              </List>
            </div>
          )}

          {/*
            AUSGEGEBEN, NICHT AUF EINEM SCHEIN (23.10.2026). Was das Lager
            für die Baustelle ausgegeben hat — abgeholt, eingeladen, minus
            Retouren und minus dem, was die Scheine schon tragen. Nur ein
            Vorschlag: übernommen wird auf Klick, zum Katalogpreis, und die
            Zeile bleibt änderbar. Was die Vorschau zeigt, verknüpft die
            Rechnung (M2) — übernommen oder nicht; so kommt nichts zweimal,
            und später Ausgegebenes fällt nicht heraus.
          */}
          {/*
            ENTWÜRFE, DEREN MATERIAL ABGEZOGEN IST (24.10.2026). Es kommt mit
            dem Schein — wird der Entwurf nach dieser Rechnung verworfen,
            fehlt es. Gesagt wird es jetzt, solange es sich noch ändern lässt.
          */}
          {entwuerfe.length > 0 && (
            <div className="mt-4">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                {entwuerfe.length === 1 ? 'Sein' : 'Ihr'} Material
                ({[...new Set(entwuerfe.flatMap((e) => e.artikel))].join(', ')}) ist vom Ausgegebenen
                abgezogen, weil es mit dem Schein kommt. Vor der Rechnung unterschreiben oder verwerfen —
                wird ein Entwurf danach verworfen, fehlt sein Material.
              </p>}>
                <p>
                  {entwuerfe.length === 1
                    ? `Der Schein vom ${datumAT(entwuerfe[0].datum)} ist noch Entwurf.`
                    : `${entwuerfe.length} Scheine dieser Baustelle sind noch Entwurf (${entwuerfe.map((e) => datumAT(e.datum)).join(', ')}).`}
                </p>
              </Hinweiszeile>
            </div>
          )}
          {ausgabenFehler && (
            <div className="mt-4">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                Diese Rechnung verknüpft deshalb kein Material — es bleibt offen und steht im Vorschlag
                der nächsten. Wer es auf dieser haben will, stellt neu zusammen.
              </p>}>
                <p>Was das Lager für diese Baustelle ausgegeben hat, konnte nicht geladen werden.</p>
              </Hinweiszeile>
            </div>
          )}
          {/*
            SPÄTERE SCHEINE TRAGEN AUSGEGEBENES (Testbericht Runde 6, M4): es
            kommt mit ihnen auf die nächste Rechnung und ist hier abgezogen —
            mit Tag und Menge, damit es nachvollziehbar bleibt.
          */}
          {spaeterGetragen.length > 0 && (
            <div className="mt-4">
              <Hinweiszeile>
                <p>
                  Nicht vorgeschlagen, weil es ein späterer Schein dieser Baustelle trägt und mit ihm auf die
                  nächste Rechnung kommt:{' '}
                  {spaeterGetragen.map((v) =>
                    `${v.name} ${fmtMenge(v.spaeterAbgezogen ?? 0)} ${v.einheit} (Schein vom ${(v.spaetereScheine ?? [])
                      .map((x) => `${datumAT(x.datum)}: ${fmtMenge(x.menge)} ${v.einheit}`).join(', ')})`).join('; ')}.
                </p>
              </Hinweiszeile>
            </div>
          )}
          {vorschlaege.length > 0 && (
            <div className="mt-4 border-t border-line pt-4">
              <div className="mb-2">
                <span className="section-label">Ausgegeben, nicht auf einem Schein</span>
              </div>
              <List>
                {vorschlaege.map((v) => {
                  const schon = uebernommen.includes(v.schluessel);
                  return (
                    <ListRow
                      key={v.schluessel}
                      title={v.name}
                      subtitle={[
                        `ausgegeben ${fmtMenge(v.ausgegeben)} ${v.einheit}`,
                        v.zurueck > 0 ? `zurück ${fmtMenge(v.zurueck)}` : '',
                        v.aufScheinen > 0 ? `auf Scheinen ${fmtMenge(v.aufScheinen)}` : '',
                        v.spaeterAbgezogen ? `auf späteren Scheinen ${fmtMenge(v.spaeterAbgezogen)}` : '',
                        v.preis > 0 ? `${euro(v.preis)} je ${v.einheit}` : 'kein Preis im Katalog',
                      ].filter(Boolean).join(' · ')}
                      wert={`${fmtMenge(v.offen)} ${v.einheit}`}
                    >
                      {schon ? (
                        <span className="text-meta text-ink-muted">übernommen</span>
                      ) : (
                        <Button variant="secondary" onClick={() => vorschlagUebernehmen(v)}>
                          Übernehmen
                        </Button>
                      )}
                    </ListRow>
                  );
                })}
              </List>
            </div>
          )}

          {/*
            ZURÜCK, ABER SCHON VERRECHNET (M7, 16.11.2026): eine Retoure nach
            der Rechnung, die die Ware enthielt. Bisher fiel sie aus der
            Vorschau (nur Offenes über null) — der Kunde bekam keine Gutschrift,
            und niemand erfuhr davon. Eine Position mit Minusmenge kennt die
            Rechnung nicht (Menge und Preis sind nie negativ); die Gutschrift
            stellt das Büro aus. Mit dem Anlegen verknüpft diese Rechnung die
            Retoure (M2) — gesagt wird es hier, beim Zusammenstellen.
          */}
          {gutschriften.length > 0 && (
            <div className="mt-4 border-t border-line pt-4">
              <Hinweiszeile stufe="warn" einzelheiten={<p>
                Der Kunde hat diese Ware bezahlt und bekommt eine Gutschrift — oder sie wird mit ihm auf
                dieser Rechnung vereinbart (etwa als Nachlass). Nach dem Anlegen steht der Hinweis nicht
                mehr da.
              </p>}>
                <p>Zurückgegeben, aber schon verrechnet.</p>
              </Hinweiszeile>
              <List>
                {gutschriften.map((v) => (
                  <ListRow
                    key={v.schluessel}
                    title={v.name}
                    subtitle={[
                      `zurück ${fmtMenge(v.zurueck)} ${v.einheit}`,
                      v.preis > 0 ? `${euro(v.preis)} je ${v.einheit}` : 'kein Preis im Katalog',
                    ].join(' · ')}
                    wert={`${fmtMenge(v.offen)} ${v.einheit}${v.preis > 0 ? ` · ${euro(v.offen * v.preis)}` : ''}`}
                  />
                ))}
              </List>
            </div>
          )}

          {/*
            DER ABZUG DER VORRECHNUNGEN — § 11 Abs 12 UStG.

            Wer eine Steuer ausweist, schuldet sie. Steht die Steuer der
            Anzahlung ein zweites Mal auf der Schlussrechnung, schuldet der
            Betrieb sie zweimal, bis er berichtigt. Deshalb steht die Auswahl
            NEBEN den Positionen und nicht in einem Untermenü.

            Angeboten wird nur, was keine Belege verbraucht hat: eine
            Teilrechnung über einen abgeschlossenen Bauabschnitt hat ihre
            Stunden mitgenommen, sie stehen in dieser Rechnung gar nicht mehr
            — ein Abzug zöge sie ein zweites Mal ab.
          */}
          {zieheAb && (
            <div className="mt-4 border-t border-line pt-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="section-label">Bereits verrechnet — abziehen</span>
                <InfoHint about="der Abzug der Vorrechnungen">
                  Eine Anzahlung ist samt ihrer Umsatzsteuer schon in Rechnung gestellt. Steht sie
                  hier nicht mit Abzug, weist der Betrieb dieselbe Steuer zweimal aus und schuldet
                  sie zweimal (§ 11 Abs 12 UStG). Angeboten wird nur, was keine Stunden und kein
                  Material verbraucht hat.
                </InfoHint>
              </div>
              {abzugFehler ? (
                <p className="text-meta text-danger" role="alert">
                  Die bisherigen Rechnungen dieser Baustelle konnten nicht geladen werden. Eine
                  Schlussrechnung ohne ihre Anzahlungen wäre steuerlich falsch — bitte noch einmal
                  zusammenstellen.
                </p>
              ) : steuer.passend.length === 0 ? (
                <p className="text-meta text-ink-muted">
                  Auf dieser Baustelle gibt es nichts abzuziehen: keine Anzahlung, die nicht schon
                  abgezogen wäre.
                </p>
              ) : (
                <div className="space-y-2">
                  {steuer.passend.map((r) => (
                    <CheckboxField
                      key={r.id}
                      id={`abzug-${r.id}`}
                      label={`${r.invoiceNumber} vom ${datumAT(r.invoiceDate)} — ${euro(r.totalBrutto)} brutto (davon ${euro(r.totalVat)} USt)${pflicht.includes(r.id) ? ' — wird abgezogen' : ''}`}
                      checked={gewaehlteAbzuege.includes(r.id) || pflicht.includes(r.id)}
                      disabled={pflicht.includes(r.id)}
                      onChange={(e) =>
                        setGewaehlteAbzuege((alt) =>
                          e.target.checked ? [...alt, r.id] : alt.filter((x) => x !== r.id),
                        )
                      }
                    />
                  ))}
                </div>
              )}
              {!abzugFehler && steuer.andere.length > 0 && (
                <p className="mt-3 text-meta text-warning" role="status">
                  Nicht abziehbar, weil {reverseCharge ? 'mit Umsatzsteuer' : 'mit Übergang der Steuerschuld'}{' '}
                  ausgestellt: {steuer.andere.map((r) => r.invoiceNumber).join(', ')}. Anzahlung und
                  Schlussrechnung brauchen dieselbe Steuerbehandlung — sonst stimmt die abgezogene
                  Umsatzsteuer nicht. Das gehört mit der Kanzlei berichtigt.
                </p>
              )}
              {!abzugFehler && steuer.andererSatz.length > 0 && (
                <p className="mt-3 text-meta text-warning" role="status">
                  Nicht abziehbar, weil mit anderem Steuersatz ausgestellt:{' '}
                  {steuer.andererSatz
                    .map((r) => `${r.invoiceNumber} (${Math.round((r.vatRate ?? betriebSaetze.vatRate) * 100)} %)`)
                    .join(', ')}
                  ; diese Rechnung {Math.round(satz * 100)} %. Anzahlung und Schlussrechnung brauchen denselben
                  Steuersatz — sonst stimmt die abgezogene Umsatzsteuer nicht. Das gehört mit der Kanzlei
                  berichtigt.
                </p>
              )}
              {summen?.gutschrift && (
                <p className="mt-3 text-meta font-normal text-danger" role="alert">
                  Die Abzüge übersteigen die Gesamtleistung um {euro(-summen.totalBrutto)}. Das
                  wäre eine Gutschrift, und die kann diese App noch nicht — sie lässt sich hier
                  nicht anlegen.
                </p>
              )}
            </div>
          )}

          <div className="formular mt-4 space-y-4 border-t border-line pt-4">
            {/*
              LÜCKENLOS (Launch-Check, K8). RE-2026-1500 statt 1002 ging vorher
              ohne Warnung durch, und die 498 Nummern dazwischen fehlen für
              immer. Eine eigene Nummer gibt es nur bei der allerersten
              Rechnung — der Umstieg aus dem bisherigen Programm. Dieselbe
              Grenze zieht die Datenbank (`naechste_nummer`).
            */}
            {ersteRechnung ? (
              <div className="flex flex-wrap items-end gap-x-2">
                <div className="min-w-0 flex-1">
                  <InputField id="invnum" label="Rechnungsnummer" value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)} />
                </div>
                <InfoHint about="die erste Rechnungsnummer">
                  Die erste Rechnung in Senklot kann an den Nummernkreis des bisherigen Programms
                  anschließen: war dort die letzte 1499, hier 1500 eintragen. Danach vergibt die App
                  die Nummern lückenlos, und eine eigene Nummer geht nicht mehr.
                </InfoHint>
              </div>
            ) : (
              <p className="text-meta text-ink-muted">
                Rechnungsnummer <strong className="text-ink">{invoiceNumber}</strong> — die App
                vergibt sie beim Erstellen, lückenlos.
              </p>
            )}
            {numberTaken && (
              <p className="text-meta font-normal text-danger" role="alert">
                Diese Rechnungsnummer ist bereits vergeben.
              </p>
            )}
            {/*
              BEI EINER ANZAHLUNG GIBT ES NICHTS NACHZUWEISEN (G16): die Leistung
              ist noch nicht erbracht, das PDF liess den Nachweis ohnehin weg —
              der Haken stand trotzdem gesetzt da.
            */}
            {art !== 'anzahlung' && (
              <Schalter id="invdetail" label="Leistungsnachweis anhängen"
                an={appendDetail} onChange={(wert) => setAppendDetail(wert)} />
            )}
            {/* Die ZAHL bleibt stehen — sie gehört zu dem, was der Knopf gleich
                tut. Der allgemeine Teil („Material wird nicht verrechnet")
                steht im „i" der Karte. */}
            {/*
              BAULEISTUNG MIT ÜBERGANG DER STEUERSCHULD — § 19 Abs 1a UStG.

              Steht hier unten und nicht oben bei den Sätzen: es ist eine
              Entscheidung über DIESE Rechnung, keine Einstellung des Betriebs.
              Ob der Übergang gilt, hängt an der Leistung und am Empfänger —
              derselbe Baumeister kann ein Werkzeug kaufen (20 %) und eine
              Installation beauftragen (Reverse Charge).

              Bei einem Betrieb, der überwiegend für Private arbeitet, bleibt
              der Haken das ganze Jahr aus. Genau deshalb ist er ein Haken und
              keine Vorgabe: eine ungenutzte Steuerfunktion, die sich
              versehentlich einschaltet, kostet mehr als sie nützt.
            */}
            {/* Linien statt Kästen (Regel 1): Haken und UID sind Felder des Formulars wie die anderen. */}
            <div>
              <Schalter
                id="rc"
                label="Bauleistung — Steuerschuld geht auf den Empfänger über (§ 19 Abs 1a UStG)"
                an={reverseCharge}
                onChange={(wert) => setReverseCharge(wert)}
              />
              <p className="rechnungen-hinweis">
                Nur bei Bauleistungen an einen anderen Bauunternehmer — also als Subunternehmer.
                Bei Privatkunden gilt der Übergang nicht.
              </p>
              {reverseCharge && !rcPruefung.vollstaendig && (
                <p className="mt-1 text-meta text-warning" role="alert">
                  Ohne {rcPruefung.fehlt.join(' und ')} ist der Übergang der Steuerschuld nicht
                  belegt — die Rechnung lässt sich so nicht anlegen.
                </p>
              )}
              {reverseCharge && (
                <p className="rechnungen-hinweis">
                  Auf der Rechnung steht dann keine Umsatzsteuer, dafür der vorgeschriebene
                  Hinweis und beide UID-Nummern.
                </p>
              )}
            </div>

            {/*
              DIE UID DES KUNDEN STEHT AUSSERHALB DES REVERSE-CHARGE-BLOCKS,
              und das ist der Kern dieser Änderung.

              Sie stand vorher DARIN und wurde beim Speichern weggeworfen,
              sobald der Haken aus war. Über 10.000 € brutto ist sie aber auch
              auf einer ganz gewöhnlichen Rechnung Pflichtangabe — und ihr
              Fehlen kostet den KUNDEN den Vorsteuerabzug, nicht den Betrieb
              seine Steuer. Sie gehört zum Empfänger, nicht zur Steuerschuld.

              Vorausgefüllt aus dem Kundenstamm, wenn dort eine hinterlegt ist.
            */}
            <div>
              <InputField
                id="rc-uid"
                label="UID-Nummer des Kunden"
                placeholder="z. B. ATU…"
                value={kundenUid}
                onChange={(e) => setKundenUid(e.target.value)}
                pflicht={uidPruefung.pflicht}
              />
              {uidFormFehler && (
                <p className="mt-1 text-meta text-danger" role="alert">
                  {uidFormFehler}
                </p>
              )}
              {uidWeichtAb && kundeDerVorschau && (
                <Schalter
                  id="uid-in-kunden"
                  label={
                    kundeDerVorschau.vatId?.trim()
                      ? `UID auch beim Kunden speichern? (dort steht ${kundeDerVorschau.vatId.trim()})`
                      : 'UID auch beim Kunden speichern?'
                  }
                  an={uidInKunden}
                  onChange={(wert) => setUidInKunden(wert)}
                />
              )}
              {uidPruefung.text && (
                <p className="mt-1 text-meta text-warning" role="alert">
                  {uidPruefung.text}
                </p>
              )}
              {!uidPruefung.pflicht && !kundenUid.trim() && (
                <p className="mt-1 text-meta text-ink-muted">
                  Bei Privatkunden bleibt das Feld leer. Pflicht wird es über 10.000 € brutto
                  und bei Bauleistungen mit Übergang der Steuerschuld.
                </p>
              )}
            </div>

            {brauchtBefreiung && (
              <div>
                <InputField
                  id="steuerbefreiung"
                  label="Grund der Steuerbefreiung"
                  placeholder="z. B. Kleinunternehmer, § 6 Abs 1 Z 27 UStG"
                  value={steuerbefreiung}
                  onChange={(e) => setSteuerbefreiung(e.target.value)}
                  pflicht
                />
                <p className="mt-1 text-meta text-ink-muted">
                  Ohne Umsatzsteuer steht auf der Rechnung, warum — Pflicht nach § 11 UStG.
                </p>
              </div>
            )}

            {/*
              RABATT, BESTELLNUMMER UND RÜCKLASS BLEIBEN OFFEN STEHEN, obwohl
              Regel 9 Seltenes unter „Weitere Angaben“ legt. Das Formular selbst
              ist seit der Linie „Lot“ schon einen Klick weiter („Neue
              Rechnung“); zugeklappt lägen diese Felder zwei Klicks weiter als
              vorher — mehr, als der Umbau einem Element zumuten darf.
            */}
            <div className="rechnung-abschnitt">
              {/* Rabatt auf das Netto, nicht auf das Brutto: die Umsatzsteuer
                  bemisst sich am tatsaechlich vereinbarten Entgelt. */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="section-label">Rabatt</span>
                <InfoHint about="der Rabatt">
                  Der Rabatt geht auf das NETTO, nicht auf das Brutto — die Umsatzsteuer bemisst
                  sich am tatsächlich vereinbarten Entgelt. Die Bezeichnung steht auf der
                  Rechnung; bleibt sie leer, erscheint dort nur „Rabatt“.
                </InfoHint>
              </div>
              <InputField
                id="disc-label"
                label="Rabatt — Bezeichnung"
                placeholder="z. B. Stammkundenrabatt"
                value={discount.label}
                onChange={(e) => setDiscount({ ...discount, label: e.target.value })}
              />
              <FormGrid>
                <SelectField
                  id="disc-mode"
                  label="Art"
                  value={discount.mode}
                  onChange={(e) =>
                    setDiscount({ ...discount, mode: e.target.value as 'percent' | 'amount' })
                  }
                >
                  <option value="percent">Prozent</option>
                  <option value="amount">Betrag (€)</option>
                </SelectField>
                <ZahlFeld
                  id="disc-value"
                  label={discount.mode === 'percent' ? 'Rabatt %' : 'Rabatt €'}
                  value={discount.value}
                  onChange={(text) => setDiscount({ ...discount, value: text })}
                />
              </FormGrid>
              <InputField
                id="bestellnummer"
                label="Bestellnummer des Kunden"
                placeholder="optional"
                maxLength={60}
                value={bestellnummer}
                onChange={(e) => setBestellnummer(e.target.value)}
              />              {ruecklassArt && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Schalter
                      id="ruecklass-an"
                      label={`${RUECKLASS_NAME[ruecklassArt]} einbehalten`}
                      an={ruecklassAn}
                      onChange={(wert) => {
                        setRuecklassAn(wert);
                        if (wert && !ruecklassBis && ruecklassArt === 'haft') {
                          setRuecklassBis(haftruecklassBisVorschlag(todayStr()));
                        }
                      }}
                    />
                    <InfoHint about="der Rücklass">
                      Der Kunde behält einen Teil des Betrags ein: der Haftrücklass bis zum Ende der
                      Gewährleistung (vorgeschlagen sind drei Jahre), der Deckungsrücklass einer
                      Teilrechnung, bis abgerechnet ist. Die Umsatzsteuer steht voll auf der Rechnung.
                      Der Mahnlauf übergeht den Rücklass bis zur Fälligkeit; 30 Tage davor erinnert die
                      Startseite daran. Ein Skonto gilt auf den Zahlbetrag, also ohne den Rücklass.
                      Löst eine Bankgarantie den Rücklass ab, wird er an diesem Tag fällig (an der
                      Rechnung unter „Bankgarantie“).
                    </InfoHint>
                  </div>
                  {ruecklassAn && (
                    <FormGrid>
                      <ZahlWertFeld
                        id="ruecklass-prozent"
                        label="Rücklass (%)"
                        wert={ruecklassProzent}
                        leerAls={null}
                        onWert={setRuecklassProzent}
                      />
                      <InputField
                        id="ruecklass-bis"
                        label="Fällig am"
                        type="date"
                        value={ruecklassBis}
                        onChange={(e) => setRuecklassBis(e.target.value)}
                      />
                    </FormGrid>
                  )}
                  {/* Betrag und Zahlbetrag stehen seit G1 (15.11.2026) unter den Summen, in „Zahlung“. */}
                </div>
              )}
            </div>

            <p className="text-meta text-ink-muted">
              {preview.linkedEntries.length}{' '}
              {preview.linkedEntries.length === 1 ? 'Zeiteintrag wird' : 'Zeiteinträge werden'} als
              verrechnet gesperrt.
            </p>
            {/*
              DER AUSSTELLER GEHÖRT AUF DIE RECHNUNG (Launch-Check, M1): Name
              und Anschrift des leistenden Unternehmers nach § 11 UStG. Nur der
              Name war Pflicht, und RE-2026-1500 ging ohne Anschrift hinaus.
              Die UID fehlt einem Kleinunternehmer zu Recht — sie wird deshalb
              nur angemahnt, nicht erzwungen.
            */}
            {!company?.addressLine?.trim() && (
              <Hinweiszeile stufe="fehl" role="alert">
                <p>
                    Die Anschrift des Betriebs fehlt — sie muss auf jeder Rechnung stehen (§ 11 UStG).{' '}
                    {user && isTopLevel(user.role) ? (
                      <Link to="/settings/firma" className="link-hinweis-weiter">
                        In den Firmendaten eintragen
                      </Link>
                    ) : (
                      'Die Geschäftsführung trägt sie in den Firmendaten ein.'
                    )}
                </p>
              </Hinweiszeile>
            )}
            {/*
              OHNE IBAN NENNT DIE RECHNUNG KEIN KONTO (Testbericht 30.09.2026,
              M19). Das PDF liess die Zeile still weg; bezahlt wird dann per
              Rückfrage oder gar nicht. Eine Warnung, keine Sperre — manche
              Betriebe kassieren bar.
            */}
            {company?.addressLine?.trim() && !company?.iban?.trim() && (
              <p className="text-meta text-warning">
                In den Firmendaten ist keine IBAN hinterlegt — die Rechnung nennt dann kein Konto für
                die Überweisung.
                {user && isTopLevel(user.role) && (
                  <>
                    {' '}
                    <Link to="/settings/firma" className="link-hinweis-weiter">
                      Firmendaten
                    </Link>
                  </>
                )}
              </p>
            )}
            {/*
              EINE UNGÜLTIGE IBAN SPERRT (Runde 3, H3). Anders als eine fehlende:
              die nennt kein Konto, eine falsche schickt das Geld ins Leere.
              Die Datenbank weist die Rechnung ebenso ab.
            */}
            {ibanFehler(company?.iban) && (
              <p className="text-meta text-danger" role="alert">
                Die IBAN in den Firmendaten ist ungültig: {ibanFehler(company?.iban)} Eine Rechnung lässt sich
                erst erstellen, wenn sie berichtigt ist.
                {user && isTopLevel(user.role) ? (
                  <>
                    {' '}
                    <Link to="/settings/firma" className="link-hinweis-weiter">
                      Zu den Firmendaten
                    </Link>
                  </>
                ) : ' Das macht die Geschäftsführung unter Einstellungen › Firmendaten.'}
              </p>
            )}
            {empfaengerBefund && (
              <p className="text-meta text-danger" role="alert">
                {empfaengerBefund.text}
                {empfaengerBefund.kundeId && (
                  <>
                    {' '}
                    <Link to={`/customers/${empfaengerBefund.kundeId}`} className="link-hinweis-weiter">
                      Zur Kundenakte
                    </Link>
                  </>
                )}
              </p>
            )}
            {/*
              FIRMENBUCH (Runde 3, M8): wer im Firmenbuch steht, nennt auf der
              Rechnung Nummer und Gericht (§ 14 UGB). Eine Warnung, keine
              Sperre — die Rechtsform steht nur im Namen, und ein Name kann
              täuschen.
            */}
            {firmenbuchFehlt(company).length > 0 && (
              <p className="text-meta text-warning">
                In den Firmendaten fehlt {firmenbuchFehlt(company).join(' und ')} — bei einer GmbH, KG, OG oder
                einem eingetragenen Unternehmen gehört beides in den Fuß jeder Rechnung (§ 14 UGB).
                {user && isTopLevel(user.role) && (
                  <>
                    {' '}
                    <Link to="/settings/firma" className="link-hinweis-weiter">
                      Firmendaten
                    </Link>
                  </>
                )}
              </p>
            )}
            {company?.addressLine?.trim() && !company?.vatId?.trim() && (
              <p className="text-meta text-warning">
                Keine UID-Nummer des Betriebs hinterlegt. Ohne sie ist eine Rechnung über 400 € brutto
                unvollständig — außer der Betrieb ist Kleinunternehmer.
                {user && isTopLevel(user.role) && (
                  <>
                    {' '}
                    <Link to="/settings/firma" className="link-hinweis-weiter">
                      Firmendaten
                    </Link>
                  </>
                )}
              </p>
            )}
            {(zeitraumFehlt || zeitraumVerdreht) && (
              <p className="text-meta text-warning" role="alert">
                {zeitraumFehlt
                  ? 'Leistung von und bis fehlen — ohne sie wird die Rechnung nicht erstellt (oben bei der Vorschau eintragen).'
                  : 'Der Leistungszeitraum ist verdreht — bitte oben bei der Vorschau berichtigen.'}
              </p>
            )}
            {eRechnungAnschrift && (
              <p className="text-meta text-warning">
                Die Anschrift „{eRechnungAnschrift}“ lässt sich nicht in Straße, Postleitzahl und Ort
                zerlegen — eine E-Rechnung zu dieser Rechnung würde abgewiesen. Die Anschrift wird mit der
                Rechnung festgehalten; wer eine E-Rechnung braucht, berichtigt sie vorher in der Kundenakte.
                {kundeDerVorschau?.id && (
                  <>
                    {' '}
                    <Link to={`/customers/${kundeDerVorschau.id}`} className="link-hinweis-weiter">
                      Zur Kundenakte
                    </Link>
                  </>
                )}
              </p>
            )}
            {leer && (
              <p className="text-meta text-warning" role="alert">
                {preview.positions.length === 0
                  ? 'Ohne Positionen gibt es keine Rechnung — bitte eine Position hinzufügen.'
                  : 'Eine Rechnung über null Euro wird nicht angelegt — bitte die Preise eintragen.'}
              </p>
            )}
            {nichtAbgezogen.length > 0 && (
              <Hinweiszeile stufe="warn" role="status">
                <p>
                  <strong>
                    Auf dieser Baustelle {nichtAbgezogen.length === 1 ? 'ist' : 'sind'}{' '}
                    {aufzaehlung(nichtAbgezogen.map(
                      (r) => `${r.art === 'teil' ? 'die Teilrechnung' : 'die Anzahlung'} ${r.invoiceNumber}`,
                    ))}{' '}
                    noch nicht abgezogen.
                  </strong>{' '}
                  Eine Rechnung über die ganze Leistung weist deren Umsatzsteuer ein zweites Mal aus
                  (§ 11 Abs 12 UStG); abgezogen wird auf der Schlussrechnung.
                  {artWaehlbar
                    ? ' Danach die Positionen neu zusammenstellen.'
                    : ' Schlussrechnungen gibt es, sobald in den Einstellungen „Wir stellen Anzahlungs-, Teil- und Schlussrechnungen“ eingeschaltet ist.'}
                </p>
                {artWaehlbar && (
                  <Button variant="secondary" onClick={alsSchlussrechnung}>
                    Als Schlussrechnung stellen
                  </Button>
                )}
              </Hinweiszeile>
            )}
            {/* Die Fusszeile des Formulars (`fuss-aktionen`): verwerfen links, anlegen rechts. */}
            <div className="fuss-aktionen">
              <Button variant="ghost" onClick={vorschauVerwerfen}>
                Verwerfen
              </Button>
              <Button
                onClick={confirmInvoice}
                loading={busy}
                disabled={
                  erstellungUnklar || numberTaken || !invoiceNumber || !rcPruefung.vollstaendig || befreiungFehlt
                  || !!uidFormFehler
                  || !!summen?.gutschrift
                  || leer
                  || zeitraumFehlt
                  || zeitraumVerdreht
                  || firmaSperrtRechnung(company).length > 0
                  || !!empfaengerBefund
                }
              >
                Rechnung erstellen &amp; PDF
              </Button>
            </div>
          </div>
        </Card>
      )}
      </fieldset>
      </div>
      )}

      {basisBereit ? (
      <Card
        id="rechnungsliste"
        title={`${sicht ? SICHT_TITEL[sicht] : LISTEN_TITEL[filter] ?? `Rechnungen: ${filter}`} (${anzahlText(liste)})`}
        /*
          DER TEXT SAGT, WAS GILT (Prüflauf 25.09.2026, P2-20). Hier stand,
          „Bezahlt" trage jemand von Hand ein, eine stornierte Rechnung lasse
          sich löschen und ein Storno jederzeit aufheben — keines der drei
          stimmt seit den Zahlungseingängen, § 132 BAO und dem Launch-Check.
        */
        hint={
          'Zuerst steht, was noch offen ist: überfällig, Guthaben zum Zurückzahlen, ' +
          'dann nach Fälligkeit; „Erledigt“ und „Alle“ zeigen den Rest, die Auswahl daneben ' +
          'einen einzelnen Stand. Eine Zeile öffnet die Rechnung mit allen Handlungen. ' +
          'Der Status „Überfällig“ wird beim Öffnen dieser Ansicht automatisch gesetzt, ' +
          'sobald das Zahlungsziel überschritten ist. „Teilbezahlt“ und „Bezahlt“ ergeben ' +
          'sich aus den erfassten Zahlungen („Zahlung erfassen“ in der Rechnung). ' +
          'Gelöscht wird keine Rechnung — sie bleibt sieben Jahre in den Büchern. Die ' +
          'Korrektur ist der Storno: er behält die Rechnungsnummer (sie darf in der Reihe ' +
          'nicht fehlen) und gibt die verrechneten Stunden und Materialien wieder frei, sodass ' +
          'sie auf eine neue Rechnung können. Aufheben lässt er sich nur am Tag des Stornos. ' +
          'Die Liste zeigt die jüngsten Rechnungen; die Suche nach Nummer, Kunde oder ' +
          'Baustelle geht über alle.'
        }
        buendig
      >
        {/* Bündig: Auswahl und Suche gepolstert oben, darunter die Zeilen von
            Kante zu Kante. Eine Sicht aus der Adresse ist schon die Auswahl —
            dort steht statt der Suche, was gefiltert ist. */}
        {sicht ? (
          <div className="p-4">
            <Adressfilter text={SICHT_TITEL[sicht]} parameter={['sicht']} />
          </div>
        ) : ohneRechnungen ? null : (
        <>
          <Listenleiste
            reiter={
              /*
                DIE ANSICHT ALS SEGMENTE (Linie „Lot“, Regel 4): Arbeitsstand als
                Standard, „Erledigt“ und „Alle“ einen Tipp entfernt. Ohne Zahl:
                offene Rechnungen sind Bestand, ihre Summe steht im Stand (7.7).
              */
              <Segmente
                name="Rechnungen zeigen"
                werte={BEREICHE}
                wert={filter as (typeof BEREICHE)[number]['wert']}
                onChange={(w) => {
                  vorDerSuche.current = null;
                  filterSetzen(w);
                }}
              />
            }
            suche={{ id: 'invsuche', wert: rechnungSuche, onChange: sucheAendern, platzhalter: 'Nummer, Kunde oder Baustelle' }}
            /* Die Auswahl nach einem einzelnen Stand neben der Suche — mit
               sieben Werten passten Segmente am Handy nicht in eine Zeile. */
            zusatz={
              <SelectField id="invfilter" label="" aria-label="Rechnungen nach Status filtern"
                value={(FILTERSTATI as readonly string[]).includes(filter) ? filter : 'alle'}
                onChange={(e) => {
                  vorDerSuche.current = null;
                  filterSetzen(e.target.value === 'alle' ? 'alle' : (e.target.value as RechnungsFilter));
                }}>
                <option value="alle">Jeder Stand</option>
                {FILTERSTATI.map((st) => <option key={st} value={st}>{st}</option>)}
              </SelectField>
            }
          />
          {suchbegriff && suchFehler && (
            <p className="px-4 pb-3 text-meta text-warning">
              Die Suche über alle Rechnungen ist gerade nicht erreichbar — gezeigt werden Treffer unter
              den geladenen.
            </p>
          )}
          {serverTreffer && serverTreffer.length >= RECHNUNG_TREFFER && (
            <p className="px-4 pb-3 text-meta text-ink-muted">
              Die {RECHNUNG_TREFFER} jüngsten Treffer — für ältere genauer suchen.
            </p>
          )}
        </>
        )}
        {loading ? (
          <div className="px-4 pb-4">
            <SkeletonList rows={4} />
          </div>
        ) : liste.length === 0 && error && invoices.length === 0 && !suchbegriff ? (
          /* Nicht geladen ist nicht „noch keine“: der Fehler oben sagt, was los ist. */
          null
        ) : liste.length === 0 ? (
          <EmptyState
            zeichnung={
              suchbegriff
                ? serverTreffer || suchFehler ? 'suche' : undefined
                : invoices.length === 0 ? 'beleg' : undefined
            }
            titel={
              suchbegriff
                ? serverTreffer || suchFehler ? 'Keine passenden Rechnungen.' : undefined
                : invoices.length === 0 ? (nurLesen ? 'Noch keine Rechnungen.' : 'Deine erste Rechnung.') : undefined
            }
            aktionImDaumen={!suchbegriff}
            action={
              suchbegriff
                ? serverTreffer || suchFehler ? <Button variant="secondary" onClick={() => sucheAendern('')}>Suche zurücksetzen</Button> : undefined
                : invoices.length === 0 && !nurLesen
                  ? <Button onClick={erstellenOeffnen}>Neue Rechnung</Button>
                  : undefined
            }
          >
            {suchbegriff
              ? !serverTreffer && !suchFehler
                ? 'Suche in allen Rechnungen …'
                : `Gesucht wurde „${suchbegriff}“ in Nummer, Kunde und Baustelle.`
              : invoices.length === 0
                ? 'Rechnungen entstehen aus Baustellen, Scheinen und Angeboten — hier stehen sie danach mit ihrem Zahlungsstand.'
                : filter === 'offen' && !sicht
                  ? 'Keine offene Rechnung — alles bezahlt.'
                  : 'Keine Rechnung in dieser Auswahl.'}
          </EmptyState>
        ) : (
          /*
            GRUPPEN NACH DRINGLICHKEIT im Arbeitsstand, sonst eine Liste nach
            Nummer (siehe `rechnungsGruppen`). Höchstens zwanzig Zeilen je
            Gruppe, dann „und N weitere anzeigen“ — die Gruppe bricht ab, die
            Zahl sagt, wie viele noch kommen.
          */
          rechnungsGruppen(liste, filter === 'offen' && !sicht, todayStr()).map((g) => (
            <RechnungsGruppe
              key={`${sicht ?? filter}-${g.schluessel}`}
              titel={g.titel}
              rechnungen={g.rechnungen}
              zeile={rechnungZeile}
            />
          ))
        )}
        {/*
          Nachladen heisst hier: die ABFRAGE ausweiten, nicht nur mehr vom
          Geladenen zeigen. Vorher gab es an dieser Stelle schon einen Knopf,
          der aber nur einen Ausschnitt der ohnehin vollstaendig geladenen
          Liste freigab — die Datenmenge war dieselbe. Jetzt steuert er, wie
          weit die Liste ueberhaupt zurueckreicht.

          Der Hinweis daneben ist wichtig: Filter laufen im Browser und damit
          nur ueber das Geladene. Ohne diesen Satz sucht jemand eine alte
          Rechnung, findet nichts und schliesst daraus, es gebe sie nicht.
        */}
        {!suchbegriff && invoices.length >= grenze && (
          <div className="rechnungen-nachladen">
            <Button variant="secondary" onClick={() => setGrenze((n) => n + RECHNUNGEN_JE_SEITE)}>
              Ältere Rechnungen laden
            </Button>
            <span className="text-meta text-ink-muted">{grenze} jüngste geladen</span>
          </div>
        )}
      </Card>
      ) : (
        <SkeletonList rows={6} />
      )}
      {/*
        Buchhaltungs-Export.

        AM ENDE DER SEITE, nicht mehr am Anfang (Prüflauf 24.09.2026, D12):
        er wird einmal im Monat gebraucht, Liste und „Neue Rechnung" täglich.

        Bisher bekam der Steuerberater PDFs und tippte jede Rechnung ab —
        Kosten, Zeit, und jede Abtipperei eine Gelegenheit fuer einen
        Zahlendreher, ausgerechnet bei den Zahlen fuer die
        Umsatzsteuervoranmeldung.
      */}
      {!nurLesen && basisBereit && (
      <Card
        title="Buchhaltungs-Export"
        hint={
          'Rechnungsausgangsbuch als CSV — Nummer, Datum, Kunde, UID, Netto, USt, Brutto. ' +
          'Ausgegeben wird jede Rechnung, deren RECHNUNGSDATUM im Zeitraum liegt, nicht das ' +
          'Zahldatum. Eine stornierte Rechnung bleibt mit ihrem Betrag in ihrem Zeitraum stehen ' +
          '— sonst fehlte eine Nummer in der Reihe —, und der Storno kommt als eigene ' +
          'Gegenzeile mit negativem Betrag in den Zeitraum, in dem storniert wurde. So ändert ' +
          'ein späterer Storno die Summe eines schon gemeldeten Monats nicht. Die UID ' +
          'kommt aus dem Kundenstamm; fehlt sie dort, bleibt die Spalte leer. ' +
          'Das ist eine LISTE, keine Buchung — sie beschreibt die Rechnungen und überlässt der ' +
          'Kanzlei, worauf sie bucht. Wer den Kontenrahmen in den Einstellungen hinterlegt, ' +
          'bekommt darunter zusätzlich den fertigen Buchungsstapel für BMD.'
        }
      >
        <FormGrid>
          <InputField
            id="expvon"
            label="Von"
            type="date"
            value={exportVon}
            onChange={(e) => {
              ++exportAnfrage.current;
              setExportLaeuft(false);
              setExportFehler(null);
              setExportVon(e.target.value);
              // Eine Zusammenstellung, die zu einem anderen Zeitraum gehört als der
              // im Feld, ist die gefährlichste Anzeige von allen.
              setExportZeilen(null);
              setExportZahlungen(null);
            }}
          />
          <InputField
            id="expbis"
            label="Bis"
            type="date"
            value={exportBis}
            onChange={(e) => {
              ++exportAnfrage.current;
              setExportLaeuft(false);
              setExportFehler(null);
              setExportBis(e.target.value);
              // Eine Zusammenstellung, die zu einem anderen Zeitraum gehört als der
              // im Feld, ist die gefährlichste Anzeige von allen.
              setExportZeilen(null);
              setExportZahlungen(null);
            }}
          />
        </FormGrid>
        {/*
          DER ZEITRAUM WIRD GEHOLT, NICHT GEFILTERT.

          Vorher stand hier `buildInvoiceCsv(invoices, …)` — die geladene
          Arbeitsliste, nach Datum gefiltert. Die reicht voreingestellt fünfzig
          Rechnungen zurück. Ein Export für einen älteren Monat lieferte damit
          eine LEERE Datei, und zwar eine, die wie ein erfolgreicher Export
          aussah: „0 Rechnungen", keine Lücken, Knopf grau.

          Schlimmer war die Lückenprüfung: sie meldete Lücken, die keine sind,
          weil die fehlenden Nummern schlicht nicht geladen waren. Ein Befund,
          den es nicht gibt, kostet in einer Kanzlei einen halben Tag.

          Deshalb ist der Export jetzt ein bewusster Schritt: Zeitraum wählen,
          holen, ansehen, herunterladen. Das Nachladen dauert einen Moment —
          und ein Moment ist billiger als ein falsches Journal.
        */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            loading={exportLaeuft}
            disabled={!exportVon || !exportBis || exportVon > exportBis}
            onClick={() => void exportHolen()}
          >
            Zeitraum zusammenstellen
          </Button>
          {exportVon > exportBis && (
            <span className="text-meta text-warning">„Von“ liegt nach „Bis“.</span>
          )}
        </div>
        {exportFehler && <div className="mt-3"><ErrorState message={exportFehler} /></div>}
        {exportZeilen !== null && (() => {
          const e = buildInvoiceCsv(exportZeilen, kunden, exportVon, exportBis, exportVorher);
          return (
            <>
              <p className="mt-3 text-fliess text-ink">
                {e.anzahl} {e.anzahl === 1 ? 'Rechnung' : 'Rechnungen'} · Netto{' '}
                {euro(e.summeNetto)} · Brutto {euro(e.summeBrutto)}
              </p>
              {/*
                NULL RECHNUNGEN IST EINE AUSSAGE, keine Panne — aber nur, wenn
                dabeisteht, dass wirklich nachgesehen wurde. Genau daran fehlte
                es vorher: eine leere Ausgabe sah aus wie ein leerer Monat.
              */}
              {e.anzahl === 0 && (
                <p className="mt-1 text-meta text-ink-muted">
                  In diesem Zeitraum wurde keine Rechnung geschrieben. Nachgesehen wurde im
                  gesamten Bestand, nicht nur in der Liste unten.
                  {e.gegenbuchungen > 0 &&
                    ` Storniert wurde in dieser Zeit ${e.gegenbuchungen === 1 ? 'eine frühere Rechnung' : `${e.gegenbuchungen} frühere Rechnungen`} — ${e.gegenbuchungen === 1 ? 'sie steht' : 'sie stehen'} als Gegenzeile im Ausgangsbuch.`}
                </p>
              )}
              {/*
                Eine Luecke im Nummernkreis ist bei jeder Pruefung ein Befund:
                entweder fehlt eine Rechnung, oder sie wurde geloescht statt
                storniert. Das gehoert geklaert, BEVOR der Export in die
                Kanzlei geht — nicht danach.
              */}
              {ohneAbzug.length > 0 && (
                <div className="mt-3">
                  <Hinweiszeile stufe="warn" einzelheiten={<p>
                    Die Umsatzsteuer der Anzahlung steht damit zweimal auf den Belegen. Berichtigt wird
                    über Storno und eine neue Schlussrechnung — am besten vor der Übergabe an die Kanzlei.
                  </p>}>
                    <p>
                      <strong>Schlussrechnung ohne Abzug der Anzahlung:</strong>{' '}
                      {ohneAbzug.map((o) => `${o.invoiceNumber} (nicht abgezogen: ${o.fehlend})`).join('; ')}.
                    </p>
                  </Hinweiszeile>
                </div>
              )}
              {e.luecken.length > 0 && (
                <div className="mt-3">
                  <Hinweiszeile stufe="warn">
                    <p>
                      <strong>Lücke im Nummernkreis:</strong> {e.luecken.join(', ')}. Entweder fehlt
                      eine Rechnung, oder sie wurde gelöscht statt storniert. Das sollte vor der
                      Übergabe an die Kanzlei geklärt sein.
                    </p>
                  </Hinweiszeile>
                </div>
              )}
              {e.ohneStornorechnung.length > 0 && (
                <div className="mt-3">
                  <Hinweiszeile stufe="warn" einzelheiten={<p>
                    Die Gegenbuchung steht am Tag des Stornos. Wird die Stornorechnung später ausgestellt,
                    trägt sie das Datum ihrer Ausstellung — bitte vor der Übergabe an die Kanzlei ausstellen.
                  </p>}>
                    <p>
                      <strong>Storno ohne Stornorechnung:</strong> {e.ohneStornorechnung.join(', ')}.
                    </p>
                  </Hinweiszeile>
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  disabled={e.anzahl === 0 && e.gegenbuchungen === 0}
                  onClick={() => {
                    downloadCsv(e.csv, invoiceCsvFilename(exportVon, exportBis));
                    toast.success('Rechnungsausgangsbuch erzeugt');
                  }}
                >
                  Als CSV herunterladen
                </Button>
                {/*
                  DER BUCHUNGSSTAPEL STEHT NEBEN DEM JOURNAL, nicht an seiner
                  Stelle. Beide beantworten verschiedene Fragen, und ein
                  Betrieb ohne hinterlegten Kontenrahmen soll das Journal
                  weiter bekommen, als wäre nichts gewesen.
                */}
                {konten.length > 0 && (() => {
                  const debitorVon = (inv: Invoice) => kundeDerRechnung(inv)?.kundennummer;
                  const b = buildBmdCsv(
                    exportZeilen, konten, exportVon, exportBis, debitorVon, (id) => exportVorArten.get(id),
                  );
                  /*
                    DER ZAHLUNGSSTAPEL HAT IMMER SEINEN KNOPF (Runde 3, M5).
                    Bis zum 06.10. erschien er nur mit Bank- oder Skontokonto
                    im Kontenrahmen — der Pilotbetrieb fand ihn deshalb nicht,
                    obwohl das Handbuch ihn beschrieb. Jetzt steht er da und
                    sagt, was fehlt. Dass er nur auf Wunsch der Kanzlei
                    weitergeht (sonst bucht sie Zahlungen doppelt), steht im „i“.
                  */
                  const zs = exportZahlungen
                    ? buildBmdZahlungenCsv(
                      exportZahlungen.zahlungen, exportZahlungen.rechnungen, konten, exportVon, exportBis, debitorVon,
                    )
                    : null;
                  return (
                    <>
                      <Button
                        variant="secondary"
                        /* `fehlend` ist heute schon an den leeren Zeilen ablesbar —
                           die Bedingung steht trotzdem da, weil sie die Absicht
                           benennt und nicht auf eine Zusicherung von anderswo baut. */
                        disabled={b.fehlend.length > 0 || b.zeilen.length === 0}
                        onClick={() => {
                          downloadCsv(b.csv, bmdCsvFilename(exportVon, exportBis));
                          toast.success(`Buchungsstapel erzeugt — ${b.zeilen.length} Zeilen`);
                        }}
                      >
                        Buchungsstapel für BMD
                      </Button>
                      <InfoHint about="der Buchungsstapel">
                        Soll- und Habenkonto je Vorgang, brutto mit Steuercode — so, wie BMD es
                        einliest. Anzahlungen gehen auf das Konto der erhaltenen Anzahlungen ihrer
                        Steuerbehandlung und werden mit der Schlussrechnung in den Erlös umgebucht; ein Storno kommt
                        als Gegenbuchung am Stornotag. <strong>Der erste Stapel gehört vor dem
                        Import von deiner Kanzlei geprüft</strong> — die Konten stehen in den
                        Einstellungen und stammen von dort, nicht aus dieser App.
                      </InfoHint>
                      {zs && (
                        <>
                          <Button
                            variant="secondary"
                            disabled={zs.fehlend.length > 0 || zs.zeilen.length === 0}
                            onClick={() => {
                              downloadCsv(zs.csv, bmdZahlungenFilename(exportVon, exportBis));
                              toast.success(`Zahlungsstapel erzeugt — ${zs.zeilen.length} Zeilen`);
                            }}
                          >
                            Zahlungen und Skonto für BMD
                          </Button>
                          <InfoHint about="der Zahlungsstapel">
                            Zahlungseingänge (Geldkonto an Debitoren — Bank, Kassa oder Verrechnungskonto,
                            je nach Zahlungsart), Rückzahlungen (Debitoren an das Geldkonto) und
                            gewährte Skonti (Erlösschmälerung an Debitoren, mit dem Steuercode der
                            Rechnung) im gewählten Zeitraum, als eigene Datei. <strong>Nur weitergeben,
                            wenn die Kanzlei die Zahlungen nicht selbst aus dem Kontoauszug bucht</strong> —
                            sonst stehen sie doppelt in den Büchern.
                          </InfoHint>
                          {zs.fehlend.length === 0 && zs.zeilen.length === 0 && (
                            <span className="basis-full text-meta text-ink-muted">Im Zeitraum gibt es keine Zahlungen.</span>
                          )}
                        </>
                      )}
                      <p className="basis-full text-meta text-ink-muted">
                        Beide BMD-Stapel sind vorgebaut: Das endgültige Format legt die Kanzlei nach ihrem
                        Importtest fest. Die letzte Spalte trägt die Kundennummer, ohne sie das
                        Sammelkonto der Debitoren.
                      </p>
                      {zs && zs.fehlend.length > 0 && (
                        <div className="mt-2 basis-full">
                          <Hinweiszeile stufe="warn">
                            <p>
                              <strong>Für den Zahlungsstapel fehlt:</strong> {zs.fehlend.join('; ')}.
                              {/*
                                WO DAS KONTO HINGEHÖRT (Durchsicht G-4): seit Bar, Karte und
                                „Sonstiges“ ihr eigenes Geldkonto brauchen, trifft die Sperre
                                auch Betriebe, die bisher einen Stapel bekamen. Der Satz sagt,
                                wo es einzutragen ist — der Link nur für die, die es dürfen.
                              */}
                              {' '}Einzutragen in den Einstellungen
                              {user && (isTopLevel(user.role) || user.role === 'Buchhaltung') ? (
                                <>
                                  {' '}unter{' '}
                                  <Link to="/settings/konten" className="link-hinweis-weiter">Kontenrahmen</Link>
                                </>
                              ) : ' unter „Kontenrahmen“'}
                              ; bis dahin entsteht keine Datei.
                            </p>
                          </Hinweiszeile>
                        </div>
                      )}
                      {b.fehlend.length > 0 && (
                        <div className="mt-2 basis-full">
                          <Hinweiszeile stufe="warn">
                            <p>
                              <strong>Im Kontenrahmen fehlt:</strong> {b.fehlend.join('; ')}. Bis
                              dahin gibt es keinen Buchungsstapel — einer mit Lücken importiert
                              sich fehlerfrei und bucht einen zu niedrigen Umsatz.
                            </p>
                          </Hinweiszeile>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </>
          );
        })()}
      </Card>
      )}

      <ConfirmDialog
        open={!!aufheben}
        title="Storno aufheben?"
        message={
          aufheben
            ? `${aufheben.invoiceNumber} gilt danach wieder, und ihre Stunden und ihr Material sind wieder verrechnet. Das geht nur heute, am Tag des Stornos.`
            : ''
        }
        confirmLabel="Storno aufheben"
        confirmTone="primary"
        onCancel={() => setAufheben(null)}
        onConfirm={async () => {
          const inv = aufheben;
          setAufheben(null);
          if (!inv) return;
          try {
            await reactivateInvoice(inv);
            toast.success('Storno aufgehoben');
          } catch (err) {
            toast.error(grundAus(err, 'Der Storno konnte nicht aufgehoben werden.'));
          }
        }}
      />

      <ConfirmDialog
        open={!!stornoBeleg}
        title="Stornorechnung ausstellen?"
        message={
          stornoBeleg
            ? `Sie bekommt die nächste Nummer aus dem Rechnungskreis und das heutige Datum. Danach lässt sich der Storno von ${stornoBeleg.invoiceNumber} nicht mehr aufheben.`
            : ''
        }
        confirmLabel="Ausstellen"
        confirmTone="primary"
        onCancel={() => setStornoBeleg(null)}
        onConfirm={async () => {
          if (!stornoBeleg) return;
          await stornorechnungDrucken(stornoBeleg);
          setStornoBeleg(null);
        }}
      />

      <ConfirmDialog
        open={!!toCancel}
        title={stornoAbgezogen ? 'Stornieren nicht möglich' : 'Rechnung stornieren?'}
        message={toCancel && !stornoAbgezogen ? stornoText(toCancel) : ''}
        confirmLabel="Stornieren"
        /*
          GESPERRT, SOLANGE EINE SCHLUSSRECHNUNG SIE ABZIEHT (Testbericht
          Runde 7, R7-G2): der Knopf war aktiv, erst die Datenbank wies ab.
          Bis die Rechnungen der Baustelle da sind, ebenso — sonst ginge der
          Klick schneller als die Prüfung.
        */
        gesperrt={stornoAbgezogen || stornoPrueftNoch}
        onCancel={() => setToCancel(null)}
        onConfirm={async () => {
          if (toCancel) {
            /*
              OHNE GRUND KEIN STORNO (Testbericht 30.09.2026, H4). Hier stand
              ein Ersatztext, „Storno ohne Angabe" — er beantwortet bei einer
              Prüfung nicht, warum der Umsatz fehlt. Die Datenbank verlangt
              den Grund ebenso; der Dialog bleibt mit der Meldung offen.
            */
            if (!cancelNote.trim()) {
              throw new Error('Bitte einen Grund angeben — er steht in der Liste, im Ausgangsbuch und im Buchungsstapel.');
            }
            await cancelInvoice(toCancel, cancelNote.trim());
            toast.success('Rechnung storniert');
            // Der Storno gibt die Stunden wieder frei.
            setStundenStand((n) => n + 1);
          }
          setToCancel(null);
        }}
      >
        {toCancel && stornoFolge?.fuer === toCancel.id && ('fehler' in stornoFolge || stornoFolge.folge) && (
          <div className="mb-3">
            <Hinweiszeile stufe="warn">
              <p>
                {'fehler' in stornoFolge
                  ? 'Ob eine Schlussrechnung dieser Baustelle diese Rechnung abzieht oder berücksichtigt, ließ sich nicht prüfen. Bitte vor dem Storno die Rechnungen der Baustelle ansehen.'
                  : stornoFolge.folge?.abgezogen
                    ? `Die Schlussrechnung ${stornoFolge.folge.schluss.invoiceNumber} zieht ${toCancel.invoiceNumber} ab. Solange der Abzug gilt, lässt sich ${toCancel.invoiceNumber} nicht stornieren — sonst fehlte der Betrag in der Forderung. Zuerst ${stornoFolge.folge.schluss.invoiceNumber} stornieren, dann diese, und die Schlussrechnung neu ausstellen.`
                    : stornoFolge.folge
                      ? `Die Schlussrechnung ${stornoFolge.folge.schluss.invoiceNumber} rechnet nur ab, was nach dieser Teilrechnung kam. Nach dem Storno sind deren Stunden und Scheine wieder offen und gehen auf eine eigene Rechnung — eine zweite Schlussrechnung gibt es nicht. Material, das hier aus dem Lager übernommen wurde, gilt durch den Zeitraum von ${stornoFolge.folge.schluss.invoiceNumber} als abgerechnet und wird nicht mehr vorgeschlagen. Soll alles auf eine Schlussrechnung, zuerst ${stornoFolge.folge.schluss.invoiceNumber} stornieren.`
                      : ''}
              </p>
            </Hinweiszeile>
          </div>
        )}
        {!stornoAbgezogen && (
          <InputField id="cancelnote" label="Grund (erscheint in der Liste)" required pflicht value={cancelNote}
            onChange={(e) => setCancelNote(e.target.value)} placeholder="z. B. Falscher Kunde" />
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!ersetzenFrage}
        title="Stornieren und neu ausstellen?"
        message={ersetzenFrage
          ? `Die neue Rechnung kommt mit allem aus ${ersetzenFrage.invoiceNumber} vorbelegt — Positionen, Rabatt, Zeitraum und Konditionen lassen sich davor ändern. ${ersetzenFrage.invoiceNumber} wird erst storniert, wenn die neue ausgestellt wird.`
          : ''}
        confirmLabel="Neue Rechnung vorbereiten"
        onCancel={() => setErsetzenFrage(null)}
        onConfirm={async () => {
          if (!ersetzenFrage) return;
          // Ohne Grund kein Storno (H4) — auch nicht in einem Zug.
          if (!ersetzenGrund.trim()) {
            throw new Error('Bitte einen Grund angeben — er steht in der Liste, im Ausgangsbuch und im Buchungsstapel.');
          }
          const alt = ersetzenFrage;
          setErsetzenFrage(null);
          await ersetzenVorbereiten(alt, ersetzenGrund.trim());
        }}
      >
        <InputField id="ersetzengrund" label="Grund des Stornos (erscheint in der Liste)" required pflicht value={ersetzenGrund}
          onChange={(e) => setErsetzenGrund(e.target.value)} placeholder="z. B. Falscher Stundensatz" />
      </ConfirmDialog>

      {/*
        ZAHLUNGSEINGÄNGE — ERFASSEN UND NACHSEHEN IN EINEM FENSTER.

        Getrennt wäre es zwei Wege für eine Frage: wer eine Zahlung einträgt,
        will im selben Moment sehen, was schon da war — sonst bucht er die
        Überweisung vom Dienstag ein zweites Mal ein.
      */}
      {/*
        DAS SEITENFENSTER ZEIGT DEN STAND VON JETZT, nicht den vom Antippen:
        nach einer Zahlung oder einem Storno stünden sonst die alten
        Handlungen da. Gesucht wird in allem, was die Seite gerade kennt.
      */}
      {(() => {
        const kopf = detailFuer
          ? [...invoices, ...(serverTreffer ?? []), ...(zahlSicht?.zeilen ?? []), ...offeneRechnungen]
            .find((i) => i.id === detailFuer.id) ?? detailFuer
          : null;
        /*
          Der Kopf von jetzt über dem Beleg vom Öffnen: Positionen, Abdeckung
          und Nachweis aus `beleg`, alles andere (Zahlstand, Mahnstufe, Storno)
          aus der Liste. Erst mit dem Beleg gibt es Handlungen — PDF, E-Rechnung,
          Stornorechnung und Ersatz brauchen ihn, und keine darf mit einer
          Rechnung über nichts arbeiten.
        */
        const geladen = kopf && beleg?.fuer === kopf.id ? beleg : null;
        const inv: WithId<Invoice> | null = kopf
          ? geladen?.inv ? mitBeleg(kopf, geladen.inv) : (kopf as WithId<Invoice>)
          : null;
        return (
          <RechnungDetail
            inv={inv}
            belegLaedt={!!kopf && !geladen}
            belegFehler={!!geladen?.fehler}
            onBelegErneut={() => setBelegVersuch((n) => n + 1)}
            onClose={() => setDetailFuer(null)}
            aktionen={inv && geladen?.inv ? rechnungAktionen(inv) : []}
            mahnungen={inv && detailMahnungen?.fuer === inv.id
              ? detailMahnungen.liste.map((m): MahnungZeile => ({
                  id: m.id, titel: TEXTE[m.stufe as Mahnstufe]?.titel ?? 'Mahnung', datum: m.datum, frist: m.frist,
                  von: m.gemahntVonName,
                }))
              : []}
            onMahnungLaden={(id) => void mahnungErneutLaden(id)}
            verlauf={inv && user && verlaufSichtbar(user.role, 'rechnung', !!einblick)
              ? <ObjektVerlauf companyId={user.companyId} objektart="rechnung" objektId={inv.id} />
              : null}
          />
        );
      })()}
      <Suspense fallback={null}>
      {garantieGeladen && <BankgarantieDialog inv={garantieFuer} onClose={() => setGarantieFuer(null)} />}
      <EbInterfaceDialog
        inv={eRechnungFuer?.inv ?? null}
        storno={eRechnungFuer?.storno ?? false}
        company={company}
        darfKundenPflegen={!!user && darfKundenPflegen(user)}
        onClose={() => setERechnungFuer(null)}
      />
      {mailFuer && company && (
        <BelegMailDialog
          key={mailFuer.id}
          open
          art="rechnung"
          belegId={mailFuer.id}
          kundenEmail={kundeZu((mailFuer as WithId<Invoice> & { customerId?: string }).customerId, mailFuer.customerName)?.email || undefined}
          werte={{
            nummer: mailFuer.invoiceNumber,
            kunde: mailFuer.customerName,
            // Was der Kunde zahlen soll: die Forderung dieses Belegs (bei Schlussrechnung nach Abzug).
            betrag: euro(mailFuer.totalBrutto),
            faellig: datumAT(mailFuer.dueDate),
            baustelle: mailFuer.projectNumber,
          }}
          pdfErzeugen={() => rechnungPdfBlob(company, mailFuer)}
          pdfLaden={() => void redownload(mailFuer)}
          onClose={() => setMailFuer(null)}
        />
      )}
      {mahnMail && company && (
        <BelegMailDialog
          key={mahnMail.m.id}
          open
          art="mahnung"
          belegId={mahnMail.m.id}
          kundenEmail={kundeZu((mahnMail.inv as WithId<Invoice> & { customerId?: string }).customerId, mahnMail.inv.customerName)?.email || undefined}
          werte={{
            nummer: mahnMail.inv.invoiceNumber,
            kunde: mahnMail.inv.customerName,
            titel: TEXTE[mahnMail.m.inhalt.stufe].titel,
            mahnstufe: mahnMail.m.inhalt.stufe,
            // Was das Schreiben als offen nennt — der Stand am Mahntag, wie im PDF.
            offen: euro(mahnMail.m.inhalt.offen),
            frist: datumAT(mahnMail.m.frist),
          }}
          pdfErzeugen={() => mahnungPdfBlob(company, mahnMail.m)}
          pdfLaden={() => void mahnungPdfLaden(company, mahnMail.m).catch((err) => toast.error(grundAus(err, 'Die Mahnung konnte nicht geladen werden.')))}
          onClose={() => setMahnMail(null)}
        />
      )}
      </Suspense>
      <ConfirmDialog
        open={!!zahlungFuer}
        title={zahlungFuer ? `Zahlungen — ${zahlungFuer.invoiceNumber}` : 'Zahlungen'}
        message={
          zahlungFuer
            ? `${zahlungFuer.customerName} · Rechnungsbetrag ${euro(zahlungFuer.totalBrutto)}`
              + (zahlstand(zahlungsStand!).guthaben > 0
                ? ` · Guthaben ${euro(zahlstand(zahlungsStand!).guthaben)}`
                : ` · offen ${euro(zahlstand(zahlungsStand!).rest)}`)
            : ''
        }
        confirmLabel={zRichtung === 'rueckzahlung'
          ? 'Rückzahlung buchen'
          : zUeberschuss?.betrag === zBetrag ? 'Als Guthaben buchen' : 'Zahlung eintragen'}
        confirmTone="primary"
        onCancel={() => setZahlungFuer(null)}
        onConfirm={zahlungSpeichern}
      >
        {/*
          „SCHON BEZAHLT“ AUS DEM STAND IM DIALOG (Testbericht Runde 6, G22),
          nicht aus dem vom Öffnen: nach dem Löschen von Skonto und Zahlung
          stand der Satz weiter über „offen € 2.729,94“.
        */}
        {zahlungFuer && zahlungsStand && zRichtung === 'eingang' && (zahlungFuer.paymentStatus === 'Storniert'
          || zahlstand(zahlungsStand).rest <= 0) && (
          <div className="mb-3">
            <Hinweiszeile stufe="warn">
              <p>
                {zahlungFuer.paymentStatus === 'Storniert'
                  ? 'Diese Rechnung ist storniert. Eine Zahlung hierauf wird zum Guthaben des Kunden.'
                  : mahnkostenOffen > 0
                    ? `Diese Rechnung ist schon bezahlt. Eine weitere Zahlung gilt bis ${euro(mahnkostenOffen)} als Mahnspesen und Zinsen der letzten Mahnung, darüber als Guthaben des Kunden.`
                    : 'Diese Rechnung ist schon bezahlt. Eine weitere Zahlung wird zum Guthaben des Kunden.'}
              </p>
            </Hinweiszeile>
          </div>
        )}
        {(zGuthaben > 0 || zRichtung === 'rueckzahlung') && (
          <div className="mb-3">
            <SelectField
              id="z-richtung"
              label="Richtung"
              value={zRichtung}
              onChange={(e) => {
                const neu = e.target.value as 'eingang' | 'rueckzahlung';
                setZRichtung(neu);
                setZSkonto(false);
                setZFehler(null);
                if (neu === 'rueckzahlung') setZBetrag(preisAlsText(cent(zGuthaben)));
              }}
            >
              <option value="eingang">Zahlungseingang vom Kunden</option>
              <option value="rueckzahlung">Rückzahlung an den Kunden (Zahlungsausgang)</option>
            </SelectField>
          </div>
        )}
        <FormGrid cols={2}>
          <InputField
            id="z-datum"
            label="Datum"
            type="date"
            value={zDatum}
            onChange={(e) => setZDatum(e.target.value)}
            required
            pflicht
          />
          <ZahlFeld
            id="z-betrag"
            label={zRichtung === 'rueckzahlung' ? 'Zurückgezahlt (€)' : 'Betrag (€)'}
            negativ={zRichtung === 'eingang'}
            value={zBetrag}
            onChange={(text) => setZBetrag(text)}
            required
            pflicht
          />
          <SelectField
            id="z-art"
            label="Art"
            value={zArt}
            onChange={(e) => setZArt(e.target.value as Zahlungseingang['art'])}
          >
            {(['Überweisung', 'Bar', 'Karte', 'Sonstiges'] as const).map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </SelectField>
          <InputField
            id="z-hinweis"
            label="Hinweis"
            value={zHinweis}
            onChange={(e) => setZHinweis(e.target.value)}
            placeholder="z. B. Kontoauszug 14"
          />
        </FormGrid>
        {/*
          SENKLOT IST KEINE REGISTRIERKASSE. Bar und Karte sind Barumsätze
          (§ 131b BAO); den Beleg dafür erteilt die Kasse des Betriebs. Ohne
          den Satz läge der Schluss nahe, mit dem Eintrag hier sei die
          Belegerteilungspflicht erfüllt.
        */}
        {zRichtung === 'eingang' && (zArt === 'Bar' || zArt === 'Karte') && (
          <p className="mt-2 text-meta text-ink-muted">
            Den Beleg für Bar- und Kartenzahlungen erteilt die Registrierkasse des Betriebs.
            Senklot vermerkt nur die Zahlung.
          </p>
        )}
        {zahlungFuer && zRichtung === 'eingang' && offenerRuecklass(zahlungFuer) > 0 && (
          <p className="mt-2 text-meta text-ink-muted">
            Davon {zahlungFuer.ruecklassArt === 'deckung' ? 'Deckungsrücklass' : 'Haftrücklass'}{' '}
            {euro(offenerRuecklass(zahlungFuer))}, fällig am {datumAT(ruecklassFaelligAm(zahlungFuer) ?? '')}.
          </p>
        )}
        {zahlungFuer?.skontoProzent && zahlungFuer.skontoBis && (
          <p className="mt-2 text-meta text-ink-muted">
            Zugesagt: {zahlungFuer.skontoProzent.toLocaleString('de-AT', { maximumFractionDigits: 2 })} %
            Skonto ({euro(zugesagterSkonto(zahlungFuer))}) bei Zahlung bis {datumAT(zahlungFuer.skontoBis)}.
          </p>
        )}
        {skontoAngebot != null && (
          <div className="mt-2">
            <Schalter
              id="z-skonto"
              label={`Den Rest von ${euro(skontoAngebot)} als Skonto ausgleichen`}
              an={zSkonto}
              onChange={(wert) => setZSkonto(wert)}
            />
          </div>
        )}
        {zMahnFeld && (
          <div className="mt-3">
            <ZahlFeld
              id="z-mahnkosten"
              label="Davon Mahnspesen und Zinsen (€)"
              negativ
              value={zMahnText}
              onChange={(text) => setZMahnTeil(text)}
            />
            <p className="mt-1 text-meta text-ink-muted">
              Die letzte Mahnung forderte {euro(zMahnforderung)} an Mahnspesen und Zinsen
              {mahnkostenBezahlt > 0 ? `, davon sind ${euro(mahnkostenBezahlt)} eingegangen` : ''}.
              Dieser Anteil zählt nicht auf die Rechnung, sondern als eigener Ertrag.
            </p>
          </div>
        )}
        <InfoHint about="der Betrag">
          Vorausgefüllt steht der offene Rest, weil er fast immer stimmt. Bei einer Teilzahlung
          wird er überschrieben. Ein Guthaben des Kunden wird als Rückzahlung gebucht; ein
          negativer Eingang ist eine Rücklastschrift. Nach einer Mahnung teilt der Dialog auf:
          der Rest auf die Rechnung, was darüber hinausgeht bis zu dem, was die letzte Mahnung an
          Mahnspesen und Zinsen gefordert hat, als „Mahnspesen und Zinsen“ — erst was dann noch
          bleibt, ist ein Guthaben.
        </InfoHint>

        {zUeberschuss && zUeberschuss.betrag === zBetrag && zRichtung === 'eingang' && (
          <div className="mt-3">
            <Hinweiszeile stufe="warn" role="alert">
              <p>
                Das sind {euro(zUeberschuss.mehr)} mehr als offen — als Guthaben des Kunden buchen? Sonst den
                Betrag berichtigen.
              </p>
            </Hinweiszeile>
          </div>
        )}
        {zFehler && <p className="mt-3 text-meta text-danger">{zFehler}</p>}

        {/*
          GUTHABEN MIT EINER NEUEN RECHNUNG VERRECHNEN (V7) — die Zusage der
          Stornorechnung. Ein Vorgang statt Rückzahlung hier und Eingang dort;
          im Zahlungsstapel eine Umbuchung, keine zwei Bankzeilen.
        */}
        {zahlungsStand && zahlungen && zahlstand(zahlungsStand).guthaben > 0 && (() => {
          const guthaben = zahlstand(zahlungsStand).guthaben;
          const kunde = zahlungsStand.customerName.trim().toLowerCase();
          const ziele = [...new Map([...offeneRechnungen, ...invoices].map((r) => [r.id, r])).values()]
            .filter((r) => r.id !== zahlungsStand.id && r.paymentStatus !== 'Storniert'
              && r.customerName.trim().toLowerCase() === kunde && zahlstand(r).rest > 0)
            .sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber));
          return (
            <div className="mt-4">
              <p className="section-label">Mit einer offenen Rechnung verrechnen</p>
              {ziele.length === 0 ? (
                <p className="text-meta text-ink-muted">
                  {zahlungsStand.customerName} hat keine offene Rechnung. Das Guthaben von {euro(guthaben)} lässt sich
                  zurückzahlen oder später mit der nächsten Rechnung verrechnen.
                </p>
              ) : (
                <div className="space-y-3">
                  <SelectField
                    id="umbuchung-ziel"
                    label="Auf Rechnung"
                    value={umbuchungZiel}
                    onChange={(e) => {
                      setUmbuchungZiel(e.target.value);
                      const ziel = ziele.find((r) => r.id === e.target.value);
                      setUmbuchungBetrag(ziel ? preisAlsText(cent(Math.min(guthaben, zahlstand(ziel).rest))) : '');
                    }}
                  >
                    <option value="">Rechnung wählen …</option>
                    {ziele.map((r) => (
                      <option key={r.id} value={r.id}>{`${r.invoiceNumber} · offen ${euro(zahlstand(r).rest)}`}</option>
                    ))}
                  </SelectField>
                  <InputField
                    id="umbuchung-betrag"
                    label="Betrag"
                    inputMode="decimal"
                    value={umbuchungBetrag}
                    onChange={(e) => setUmbuchungBetrag(e.target.value)}
                  />
                  <Button
                    variant="secondary"
                    loading={umbuchungLaeuft}
                    disabled={!umbuchungZiel || !(zahlOder(umbuchungBetrag, 0) > 0)}
                    onClick={async () => {
                      if (umbuchungLaeuft) return;
                      const ziel = ziele.find((r) => r.id === umbuchungZiel);
                      if (!ziel) return;
                      setUmbuchungLaeuft(true);
                      setZFehler(null);
                      try {
                        await guthabenUmbuchen(zahlungsStand.id, ziel.id, cent(zahlOder(umbuchungBetrag, 0)));
                      } catch (e) {
                        setZFehler(grundAus(e, 'Das Guthaben konnte nicht umgebucht werden.'));
                        setUmbuchungLaeuft(false);
                        return;
                      }
                      setUmbuchungLaeuft(false);
                      setUmbuchungZiel('');
                      setUmbuchungBetrag('');
                      toast.success(`Guthaben auf ${ziel.invoiceNumber} umgebucht`);
                      offeneNeuLaden();
                      void postenNeuLaden();
                      try {
                        setZahlungen(await listZahlungen(zahlungsStand.companyId, zahlungsStand.id));
                      } catch {
                        setZFehler('Umgebucht — die Liste konnte aber nicht neu geladen werden.');
                      }
                    }}
                  >
                    Guthaben umbuchen
                  </Button>
                </div>
              )}
            </div>
          );
        })()}

        <div className="mt-4">
          <p className="section-label">Bisher eingegangen</p>
          {zahlungen === null ? (
            <p className="text-fliess text-ink-muted">Wird geladen …</p>
          ) : zahlungen.length === 0 ? (
            <p className="text-fliess text-ink-muted">Auf diese Rechnung ist noch nichts eingegangen.</p>
          ) : (
            <List>
              {zahlungen.map((z) => (
                <ListRow
                  key={z.id}
                  title={<span>{z.betrag < 0 ? `Rückzahlung ${euro(-z.betrag)}` : euro(z.betrag)}</span>}
                  subtitle={
                    <span>
                      {/* Der Geldweg bar, mit Karte oder „Sonstiges“ mitbezahlter Mahnkosten (G-4) — Überweisung ohne Zusatz, wie bisher. */}
                      {datumAT(z.datum)} · {z.art === 'Mahnkosten'
                        ? `Mahnspesen und Zinsen${z.geldweg === 'Bar' ? ', bar' : z.geldweg === 'Karte' ? ', mit Karte' : z.geldweg === 'Sonstiges' ? ', „Sonstiges“' : ''}`
                        : z.art}
                      {z.art === 'Umbuchung' ? ' (Löschen nimmt beide Seiten zurück)' : ''}
                      {z.hinweis ? ` · ${z.hinweis}` : ''}
                      {z.erfasstVonName ? ` · erfasst von ${z.erfasstVonName}` : ''}
                    </span>
                  }
                >
                  {/*
                    ZWEI SCHRITTE STATT EINES NESTED DIALOGS. Ein Fenster im
                    Fenster ist auf dem Telefon nicht zu bedienen; eine
                    Rückfrage braucht es trotzdem, denn hier verschwindet
                    Geld aus der Buchhaltung.
                  */}
                  {zLoeschen === z.id ? (
                    <>
                      <Button
                        variant="danger"
                        onClick={async () => {
                          setZFehler(null);
                          try {
                            await deleteZahlung(z.id);
                          } catch (e) {
                            // Ohne Meldung stand die Zeile einfach weiter da (Durchsicht 09.11.2026).
                            setZFehler(grundAus(e, 'Die Zahlung konnte nicht gelöscht werden.'));
                            return;
                          }
                          setZLoeschen(null);
                          toast.success('Zahlung gelöscht');
                          /*
                            GELÖSCHT IST GELÖSCHT, auch wenn das Neuladen danach
                            scheitert: dann fällt die Zeile hier heraus, statt als
                            Zahlung stehen zu bleiben, die es nicht mehr gibt.
                          */
                          setZahlungen((alt) => alt?.filter((x) => x.id !== z.id) ?? alt);
                          if (zahlungFuer) {
                            try {
                              setZahlungen(await listZahlungen(zahlungFuer.companyId, zahlungFuer.id));
                            } catch {
                              setZFehler('Die Zahlung ist gelöscht, die Liste konnte aber nicht neu geladen werden.');
                            }
                          }
                        }}
                      >
                        Ja, löschen
                      </Button>
                      <Button variant="secondary" onClick={() => setZLoeschen(null)}>
                        Abbrechen
                      </Button>
                    </>
                  ) : (
                    <LoeschenKnopf label={`Zahlung vom ${datumAT(z.datum)} löschen`} onClick={() => setZLoeschen(z.id)} />
                  )}
                </ListRow>
              ))}
            </List>
          )}
        </div>
      </ConfirmDialog>

      {/*
        DIE MAHNUNG MIT ÄNDERBARER FRIST.

        Eine Woche ist der Vorschlag, nicht die Regel: bei einem Stammkunden
        vor dem Urlaub sind zwei angemessen, bei der dritten Stufe vielleicht
        drei Tage. Wer die Frist nicht setzen kann, schreibt sie danach von
        Hand ins Begleitmail — und dann steht auf dem Beleg etwas anderes als
        im Text.

        NICHT ROT: eine Zahlungserinnerung ist ein normaler Arbeitsschritt und
        kein Löschen. Wer sich an Rot dafür gewöhnt, übersieht es beim Storno.
      */}
      <ConfirmDialog
        open={!!mahnFuer}
        title={
          mahnFuer && naechsteStufe(mahnFuer)
            ? `${TEXTE[naechsteStufe(mahnFuer)!].titel} — ${mahnFuer.customerName}`
            : 'Mahnen'
        }
        message={
          mahnFuer
            ? `${mahnFuer.invoiceNumber} über ${euro(mahnFuer.totalBrutto)}, fällig war ` +
              `${datumAT(mahnFuer.dueDate)}. Der Beleg wird als PDF erzeugt und heruntergeladen; ` +
              'versendet wird er von dir.'
            : undefined
        }
        confirmLabel="Erzeugen"
        confirmTone="primary"
        onCancel={() => setMahnFuer(null)}
        onConfirm={async () => {
          if (mahnFuer) await mahnen(mahnFuer, mahnFrist);
        }}
      >
        {mahnFuer && kundenartFehlt(kundeDerRechnung(mahnFuer), mahnFuer.customerVatId) && (
          <p className="mb-3 text-meta text-danger" role="alert">
            Für {kundeDerRechnung(mahnFuer)!.name} ist keine Kundenart hinterlegt. Sie entscheidet über
            Verzugszinsen und Mahnspesen — bitte zuerst{' '}
            <Link to={`/customers/${kundeDerRechnung(mahnFuer)!.id}`} className="link-hinweis-weiter">
              in der Kundenakte festlegen
            </Link>
            .
          </p>
        )}
        <InputField
          id="mahnfrist"
          label="Neue Frist"
          type="date"
          value={mahnFrist}
          onChange={(e) => setMahnFrist(e.target.value)}
        />
        {mahnFuer && naechsteStufe(mahnFuer) && (() => {
          const grundlage = mahnGrundlage?.fuer === mahnFuer.id ? mahnGrundlage : null;
          const stufe = naechsteStufe(mahnFuer)!;
          const z = zinsenFuer(mahnFuer, stufe, todayStr(), grundlage?.zahlungen);
          /*
            DIE MAHNKOSTEN WIE AUF DEM SCHREIBEN (G3): frühere Schreiben, diese
            Stufe, Zinsen — und was davon schon bezahlt ist.
          */
          const k = mahnkosten(stufe, company?.rates, istUnternehmer(mahnFuer));
          const mk = grundlage ? mahnforderungRechnen({
            kosten: k.spesen + k.pauschale,
            frueher: grundlage.frueher,
            zinsen: z.art === 'berechnet' ? z.betrag : 0,
            bezahlt: grundlage.zahlungen.filter((x) => x.art === 'Mahnkosten').reduce((s, x) => s + x.betrag, 0),
          }) : null;
          const kostenZeile = mk && (mk.kostenFrueher > 0 || mk.bezahlt > 0) && (
            <p className="mt-3 text-meta text-ink-muted">
              Mahnkosten bis heute {euro(mk.forderung)}
              {mk.kostenFrueher > 0 ? `, davon ${euro(mk.kostenFrueher)} aus früheren Schreiben` : ''}
              {mk.bezahlt > 0 ? `; bezahlt sind ${euro(mk.bezahlt)}` : ''} — das Schreiben fordert
              noch {euro(mk.offen)}.
            </p>
          );
          if (z.art === 'berechnet') {
            return (
              <>
                <p className="mt-3 text-meta text-ink-muted">
                  Verzugszinsen {euro(z.betrag)} ({zinssatzText(z, datumAT)}, {z.tage} Tage
                  {z.ab ? ` ab ${datumAT(z.ab)}` : ''}, {z.grundlage}) stehen auf dem
                  Beleg.{z.ab ? ' Für die Zeit davor ist kein Basiszinssatz eingetragen.' : ''}
                </p>
                {kostenZeile}
              </>
            );
          }
          if (z.art === 'fehlt') {
            // Kein stiller Wegfall: wer mahnt, soll wissen, dass die Zinsen fehlen und warum.
            return (
              <p className="mt-3 text-meta text-warning">
                Der Kunde ist Unternehmer — für Verzugszinsen unter Unternehmern fehlt der
                Basiszinssatz des laufenden Halbjahres (Einstellungen → Rechnungsvorgaben, für die Leitung unter Sätze und Kosten). Die Mahnung
                geht ohne Zinsen hinaus.
              </p>
            );
          }
          return kostenZeile || null;
        })()}
      </ConfirmDialog>
    </div>
  );
}

/** Wird `wahr`, sobald die Bedingung einmal galt, und bleibt es. */
function useEinmal(bedingung: boolean): boolean {
  const [war, setWar] = useState(bedingung);
  if (bedingung && !war) setWar(true);
  return war || bedingung;
}
