import { useEffect, useRef, useState } from 'react';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { canAccess } from '@/app/navigation';
import { annahmeZuruecknehmen, getQuote, listFassungen, updateQuote } from '@/lib/db/quotes';
import { baustelleVerwendung, listProjectsByIds } from '@/lib/db/projects';
import { nachtragFolge, ruecknahmeFolge } from '@/features/projects/baustelleVerwendung';
import { TextareaField } from '@/components/Field';
import { listCustomersByIds } from '@/lib/db/customers';
import { belegFirma } from '@/lib/db/aussteller';
import { canInvoice, darfAngeboteSchreiben, isGF } from '@/lib/permissions';
import { praefixeVon } from '@/lib/praefixe';
import { todayStr } from '@/lib/time';
import { useAmHandy } from '@/lib/breiten';
import type { Abrechnungsart, Customer, Quote } from '@/types';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Aktenspalten from '@/components/Aktenspalten';
import Button from '@/components/Button';
import KnopfLink from '@/components/KnopfLink';
import PageHeader from '@/components/PageHeader';
import ConfirmDialog from '@/components/ConfirmDialog';
import RowMenu from '@/components/RowMenu';
import Metric, { MetricRow } from '@/components/Metric';
import { LotVerlauf, Sprungleiste, type LotPunkt } from '@/components/LotBausteine';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import { Zustand } from '@/components/Badge';
import { useToast, type MeldungAktion } from '@/components/Toast';
import { EmptyState, ErrorState, SkeletonList, TeilFehler } from '@/components/States';
import { angebotAnnehmen, annahmeMeldung } from './angebotAnnehmen';
import { naechsterSchritt } from '@/features/projects/naechsterSchritt';
import { fassungsHinweis } from './fassungen';
import { angebotPdfBlob, downloadAngebotPdf } from './angebotPdf';
import BelegMailDialog from '@/features/belegMail/BelegMailDialog';
import { STAND, standWort } from './stand';
import { verwerfenFrage, VERWORFEN_MELDUNG, WIEDERHERGESTELLT_MELDUNG } from './verwerfen';
import { datumAufHeute, hatPosition, leerNichtAnnehmen, nochLeer, statusFrage, type StatusFrage } from './statusFrage';
import Hinweiszeile from '@/components/Hinweiszeile';
import AnnahmeZiel from './AnnahmeZiel';
import { zielBereit, zielVorgabe, type AnnahmeZielWert } from './annahmeZiel';
import PositionenTabelle from './PositionenTabelle';
import { AnnahmeLinkAbschnitt, AnnahmeLinkDialog } from './AnnahmeLink';
import {
  angebotLinkGesehen, angebotLinkWiderrufen, bestaetigungErneut, listAngebotLinks, type AngebotLink,
} from '@/lib/db/angebotLinks';
import { zeitpunkt } from './annahmeLink';
import { useModul } from '@/lib/useModule';
import { liegenschaftZeile } from '@/features/liegenschaften/liegenschaftText';
import { getEingangZu } from '@/lib/db/auftragseingaenge';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT, datumAusMs } from '@/lib/datum';
import { verworfenText } from '@/features/papierkorb/papierkorbText';
import { euro } from '@/lib/betrag';
import { menge } from '@/lib/menge';
import { ZIEL } from '@/features/dashboard/start/ziele';
import Angaben from '@/components/Angaben';
import OhneUmbruch from '@/components/OhneUmbruch';
import { TelefonLink } from '@/components/Kontakt';
import { DRINGLICHKEIT_TEXT } from '@/features/auftragseingang/eingangText';
import Schalter from '@/components/Schalter';

/**
 * Ein Angebot auf seiner eigenen Seite.
 *
 * GEMELDET: „ein erstelltes Angebot kann man nicht als PDF herunterladen oder
 * überhaupt ansehen im Nachhinein". Die Liste zeigte Nummer, Kunde und
 * Bruttobetrag — Positionen und Anmerkungen gab es nach dem Anlegen nirgends
 * mehr zu sehen, und dem Kunden liess sich nichts schicken.
 *
 * Eine Seite und nicht ein Aufklappen in der Liste: sie hat eine Adresse, auf
 * die die Kundenakte und die Baustelle verlinken können.
 */

const fmtDatum = (iso?: string) =>
  datumAT(iso);

type Teil<T> = { zustand: 'laedt' } | { zustand: 'fehler' } | { zustand: 'bereit'; daten: T };
const LAEDT = { zustand: 'laedt' } as const;

/** Die Schritte, die je nach Stand zur Hauptaktion werden. */
type Schritt = 'bearbeiten' | 'versenden' | 'annehmen' | 'mail' | 'neueFassung';

/** Was der Kunde vom Angebot liest, samt Stand — daran sieht der Mailversand, ob sich etwas geändert hat (G2). */
const belegInhalt = (q: Quote) => JSON.stringify([
  q.status, q.quoteNumber, q.customerId, q.customerName, q.address, q.quoteDate, q.validUntil, q.positions,
  q.discount, q.discountAmount, q.subtotalNetto, q.totalNetto, q.totalVat, q.totalBrutto, q.vatRate, q.notes, q.bedingungen,
]);
const GEAENDERT = 'Das Angebot wurde inzwischen geändert oder versendet. Mit diesem Klick ging nichts hinaus; Betreff und Text sind neu ausgefüllt — bitte prüfen und dann senden.';

export default function AngebotView() {
  const { id } = useParams<{ id: string }>();
  const { user, company, einblick } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  /*
    GEMERKT (L8, 17.11.2026): beim zweiten Besuch — oder nach dem Berühren
    der Zeile in der Angebotsliste (L12) — stehen Angebot und Kunde sofort
    da; frisch geholt wird im Hintergrund. Annehmen, Versenden und Verwerfen
    prüft die Datenbank am aktuellen Stand.
  */
  const { anfang: gemerkt, merken } = useGemerkt<{ angebot: WithId<Quote> | null; kunde: WithId<Customer> | null }>(
    user && id ? speicherSchluessel('angebotsakte', user, id) : null,
  );
  const vorab = useRef(new Set(Object.keys(gemerkt ?? {})));
  const [angebot, setAngebot] = useState<Teil<WithId<Quote> | null>>(() =>
    gemerkt && 'angebot' in gemerkt ? { zustand: 'bereit', daten: gemerkt.angebot ?? null } : LAEDT);
  const [kunde, setKunde] = useState<Teil<WithId<Customer> | null>>(() =>
    gemerkt && 'kunde' in gemerkt ? { zustand: 'bereit', daten: gemerkt.kunde ?? null } : LAEDT);
  const [versuch, setVersuch] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pdfLaeuft, setPdfLaeuft] = useState(false);
  const amHandy = useAmHandy();
  const [fehler, setFehler] = useState<string | null>(null);
  const [verwerfenFragen, setVerwerfenFragen] = useState(false);
  /** Ein Standwechsel, der erst nach der Rückfrage gilt (A5). */
  const [wechselFrage, setWechselFrage] = useState<{ q: WithId<Quote>; frage: StatusFrage } | null>(null);
  /** A12: beim Versand das Angebotsdatum auf heute setzen (vorgewählt, wenn es zurückliegt). */
  const [datumHeute, setDatumHeute] = useState(true);
  const [annehmenFragen, setAnnehmenFragen] = useState(false);
  /*
    DIE RÜCKNAHME EINER ANNAHME (A1, F7): Fehlklick oder Rücktritt des
    Kunden. Der Grund ist Pflicht; was mit der Baustelle geschieht, sagt die
    Rückfrage vorher — aus derselben Zählung, mit der die Datenbank
    entscheidet (`baustelle_verwendung`).
  */
  const [ruecknahme, setRuecknahme] = useState(false);
  const [ruecknahmeGrund, setRuecknahmeGrund] = useState('');
  const [ruecknahmeFolgeText, setRuecknahmeFolgeText] = useState<Teil<string> | null>(null);
  /** Die Abrechnung der Baustelle, die beim Annehmen entsteht (M16). */
  const [abrechnung, setAbrechnung] = useState<Abrechnungsart>('Pauschal');
  /** Neue Baustelle oder Nachtrag an eine bestehende (A3, F6). */
  const [ziel, setZiel] = useState<AnnahmeZielWert>({ art: 'neu', baustelleId: '', projekt: null });
  /** Die Fassungen rundherum (M17): woraus dieses Angebot entstand, was daraus wurde. */
  const [vorgaenger, setVorgaenger] = useState<WithId<Quote> | null>(null);
  const [fassungen, setFassungen] = useState<WithId<Quote>[]>([]);
  /** Die Annahme-Links (M02a), der jüngste zuerst — laden für sich wie die Fassungen. */
  const [links, setLinks] = useState<Teil<AngebotLink[]>>(LAEDT);
  const [linksVersuch, setLinksVersuch] = useState(0);
  const [linkDialog, setLinkDialog] = useState(false);
  /**
   * PER MAIL (F16): offen mit dem Annahme-Link, wenn er eben entstand (der
   * Schlüssel steht nur in diesem Moment im Klartext da). `nachLink`: der Link
   * hat den Entwurf schon versendet und das Datum geregelt.
   */
  const [mail, setMail] = useState<{ link?: string; nachLink?: boolean; geaendert?: number } | null>(null);
  /** A12 auch beim Mailversand: ein zurückliegendes Angebotsdatum auf heute (vorgewählt). */
  const [mailDatumHeute, setMailDatumHeute] = useState(true);
  const onlineAnnahme = useModul('angebote.online_annahme');
  const liegenschaftenAn = useModul('kunden.liegenschaften');

  const companyId = user?.companyId;
  const darfAendern = user ? darfAngeboteSchreiben(user) : false;
  /** Annehmen, Zurücknehmen und der Annahme-Link bleiben bei der Führung (A-13). */
  const fuehrung = user ? isGF(user.role) : false;
  const baustellenSichtbar = user ? canAccess(user.role, '/admin-projects', company?.modules) : false;
  /** Der Auftragseingang, aus dem das Angebot entstand (M02b) — nur mit der Unterfähigkeit. */
  const eingaengeSichtbar = user ? canAccess(user.role, '/eingaenge', company?.modules) : false;
  const [ausEingang, setAusEingang] = useState<{ id: string; nummer: string } | null>(null);

  /*
    LÄUFT DIE BAUSTELLE NOCH? Nur dann stehen an der angenommenen Akte die
    nächsten Schritte (A-12) — wer ein altes Angebot nachschlägt, soll keine
    abgeschlossene Baustelle einplanen. Scheitert die Abfrage, bleiben sie
    stehen: sie führen nur hin, entschieden wird dort.
  */
  const angenommeneBaustelle = angebot.zustand === 'bereit' && angebot.daten?.status === 'Angenommen' && baustellenSichtbar
    ? angebot.daten.projectId : undefined;
  const [baustelleLaeuft, setBaustelleLaeuft] = useState<{ id: string; laeuft: boolean } | null>(null);
  useEffect(() => {
    if (!companyId || !angenommeneBaustelle) return;
    let weg = false;
    const setzen = (laeuft: boolean) => { if (!weg) setBaustelleLaeuft({ id: angenommeneBaustelle, laeuft }); };
    listProjectsByIds(companyId, [angenommeneBaustelle]).then(([b]) => setzen(b?.status !== 'Abgeschlossen'), () => setzen(true));
    return () => {
      weg = true;
    };
  }, [companyId, angenommeneBaustelle, versuch]);

  useEffect(() => {
    if (!companyId || !id) return;
    let weg = false;
    if (!vorab.current.delete('angebot')) setAngebot(LAEDT);
    void (async () => {
      try {
        const q = await getQuote(companyId, id);
        if (weg) return;
        setAngebot((alt) => (alt.zustand === 'bereit' && JSON.stringify(alt.daten) === JSON.stringify(q) ? alt : { zustand: 'bereit', daten: q }));
        merken({ angebot: q });
      } catch {
        if (!weg) setAngebot({ zustand: 'fehler' });
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, id, versuch, merken]);

  /* Der Eingang lädt für sich (M02b): scheitert er, fehlt nur der Verweis. */
  useEffect(() => {
    if (!companyId || !id || !eingaengeSichtbar) {
      setAusEingang(null);
      return;
    }
    let weg = false;
    getEingangZu(companyId, { quoteId: id })
      .then((e) => { if (!weg) setAusEingang(e); })
      .catch(() => { if (!weg) setAusEingang(null); });
    return () => {
      weg = true;
    };
  }, [companyId, id, eingaengeSichtbar]);

  /*
    DIE FASSUNGEN LADEN FÜR SICH (M17). Scheitern sie, fehlt nur der Verweis;
    das Angebot selbst bleibt lesbar.
  */
  const vorgaengerId = angebot.zustand === 'bereit' ? angebot.daten?.vorgaengerId : undefined;
  useEffect(() => {
    if (!companyId || !id || angebot.zustand !== 'bereit') return;
    let weg = false;
    void (async () => {
      try {
        const [vor, nach] = await Promise.all([
          vorgaengerId ? getQuote(companyId, vorgaengerId) : Promise.resolve(null),
          listFassungen(companyId, id),
        ]);
        if (!weg) {
          setVorgaenger(vor);
          setFassungen(nach);
        }
      } catch {
        if (!weg) {
          setVorgaenger(null);
          setFassungen([]);
        }
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, id, vorgaengerId, angebot.zustand]);

  /*
    DIE ANNAHME-LINKS LADEN FÜR SICH (M02a). Scheitern sie, sagt ein
    Teilfehler das; das Angebot bleibt lesbar. Im Supporteinblick nicht: die
    Links tragen Name und Unterschrift des Kunden, und die bleiben dem
    Support verschlossen (wie das Journal).
  */
  useEffect(() => {
    if (!companyId || !id || angebot.zustand !== 'bereit' || einblick) return;
    let weg = false;
    setLinks(LAEDT);
    void (async () => {
      try {
        const l = await listAngebotLinks(id);
        if (!weg) setLinks({ zustand: 'bereit', daten: l });
      } catch {
        if (!weg) setLinks({ zustand: 'fehler' });
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, id, angebot.zustand, einblick, versuch, linksVersuch]);

  /*
    GESEHEN (M02a): öffnet jemand aus der Führung ein über den Link
    angenommenes Angebot, geht der Hinweis auf der Startseite. Scheitert das,
    bleibt er höchstens sieben Tage stehen — kein Grund, die Seite zu stören.
  */
  useEffect(() => {
    if (links.zustand !== 'bereit' || !fuehrung || einblick) return;
    for (const l of links.daten) {
      if (l.zustand === 'angenommen' && !l.gesehenAm) void angebotLinkGesehen(l.id).catch(() => undefined);
    }
  }, [links, fuehrung, einblick]);

  /*
    DER KUNDE LÄDT FÜR SICH — er liefert nur die Anschrift fürs PDF. Scheitert
    er, bleibt das Angebot lesbar; nur das PDF wartet, statt mit der falschen
    Anschrift (dem Ort der Leistung) hinauszugehen.
  */
  const kundenId = angebot.zustand === 'bereit' ? angebot.daten?.customerId : undefined;
  useEffect(() => {
    if (!companyId || angebot.zustand !== 'bereit') return;
    if (!kundenId) {
      setKunde({ zustand: 'bereit', daten: null });
      return;
    }
    let weg = false;
    if (!vorab.current.delete('kunde')) setKunde(LAEDT);
    void (async () => {
      try {
        const treffer = await listCustomersByIds(companyId, [kundenId]);
        if (weg) return;
        setKunde({ zustand: 'bereit', daten: treffer[0] ?? null });
        merken({ kunde: treffer[0] ?? null });
      } catch {
        if (!weg) setKunde({ zustand: 'fehler' });
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, kundenId, angebot.zustand, versuch, merken]);

  const ruecknahmeProjekt = ruecknahme && angebot.zustand === 'bereit' ? angebot.daten?.projectId ?? null : null;
  const ruecknahmeNummer = angebot.zustand === 'bereit' ? angebot.daten?.projectNumber ?? '' : '';
  const ruecknahmeNachtrag = angebot.zustand === 'bereit' && !!angebot.daten?.nachtrag;
  const ruecknahmeNachtragStunden = angebot.zustand === 'bereit' ? angebot.daten?.kalkulierteStunden ?? 0 : 0;
  useEffect(() => {
    if (!ruecknahme || !id) {
      setRuecknahmeFolgeText(null);
      return;
    }
    if (!ruecknahmeProjekt) {
      setRuecknahmeFolgeText({ zustand: 'bereit', daten: 'An diesem Angebot hängt keine Baustelle mehr.' });
      return;
    }
    /*
      EIN NACHTRAG (A3) wird nur von seiner Baustelle gelöst — sie gehört dem
      Hauptauftrag und bleibt. Was an ihr hängt, entscheidet hier nichts;
      sonst stünde „wird gelöscht“ da, wo die Datenbank nur die Stunden
      des Nachtrags abzieht.
    */
    if (ruecknahmeNachtrag) {
      setRuecknahmeFolgeText({ zustand: 'bereit', daten: nachtragFolge(ruecknahmeNummer, ruecknahmeNachtragStunden) });
      return;
    }
    let weg = false;
    setRuecknahmeFolgeText(LAEDT);
    baustelleVerwendung(ruecknahmeProjekt)
      .then((v) => { if (!weg) setRuecknahmeFolgeText({ zustand: 'bereit', daten: ruecknahmeFolge(v, id, ruecknahmeNummer) }); })
      .catch(() => { if (!weg) setRuecknahmeFolgeText({ zustand: 'fehler' }); });
    return () => {
      weg = true;
    };
  }, [ruecknahme, ruecknahmeProjekt, ruecknahmeNummer, ruecknahmeNachtrag, ruecknahmeNachtragStunden, id]);

  async function annahmeZurueck(q: WithId<Quote>) {
    const r = await annahmeZuruecknehmen(q.id, ruecknahmeGrund.trim());
    const baustelle = r.baustelle
      ? r.ergebnis === 'geloescht'
        ? ` Baustelle ${r.baustelle} gelöscht.`
        : r.ergebnis === 'abgeschlossen'
          ? ` Baustelle ${r.baustelle} abgeschlossen.`
          : r.ergebnis === 'nachtrag_entfernt'
            ? ` Nachtrag von Baustelle ${r.baustelle} gelöst.`
            : ''
      : '';
    toast.success(
      `Annahme zurückgenommen — ${q.quoteNumber} ist wieder ${r.status === 'Entwurf' ? 'ein Entwurf' : 'versendet'}.${baustelle}`,
      r.baustelleId && baustellenSichtbar
        ? { label: 'Zur Baustelle', onClick: () => navigate(`/admin-projects/${r.baustelleId}`) }
        : undefined,
    );
    setRuecknahme(false);
    setRuecknahmeGrund('');
    setVersuch((v) => v + 1);
  }

  async function status(q: WithId<Quote>, neu: Quote['status'], meldung: string, aktion?: MeldungAktion) {
    setBusy(true);
    setFehler(null);
    try {
      await updateQuote(q.id, { status: neu });
      toast.success(meldung, aktion);
      setVersuch((v) => v + 1);
    } catch (err) {
      setFehler(grundAus(err, 'Der Status konnte nicht gespeichert werden.'));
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
    setVersuch((v) => v + 1);
  }

  async function annehmen(q: WithId<Quote>) {
    if (!companyId) return;
    setBusy(true);
    setFehler(null);
    try {
      const r = await angebotAnnehmen(
        companyId, q, praefixeVon(company).baustelle, abrechnung, ziel.art === 'nachtrag' ? ziel.baustelleId : null,
      );
      // V4: die Meldung trägt den nächsten Schritt.
      toast.success(annahmeMeldung(r), user ? naechsterSchritt(user.role, company?.modules, r.projectNumber, navigate) : undefined);
      setVersuch((v) => v + 1);
    } catch (err) {
      setFehler(grundAus(err, 'Die Baustelle konnte nicht angelegt werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function pdf(q: WithId<Quote>) {
    if (!company || kunde.zustand !== 'bereit') return;
    setPdfLaeuft(true);
    setFehler(null);
    try {
      // Ein versendetes Angebot mit den Firmendaten seines Versands, ein Entwurf mit den heutigen.
      await downloadAngebotPdf({ company: await belegFirma(company, q.ausstellerStand), quote: q, kunde: kunde.daten });
    } catch {
      setFehler('Das PDF konnte nicht erzeugt werden.');
    } finally {
      setPdfLaeuft(false);
    }
  }

  if (!user) return null;

  /*
    DER WEG ZURÜCK STEHT IN DER ORTSZEILE (Linie „Lot“, Seitenkopf): klein
    über dem Titel, wo „wo bin ich“ steht — seit E31 wie in den Akten über
    `zurueck` des Seitenkopfs, mit derselben Tastfläche.
  */
  const zurueck = { to: '/quotes', text: 'Zu den Angeboten' };

  if (angebot.zustand === 'laedt') {
    return (
      <div className="space-y-6">
        <PageHeader title="Angebot" zurueck={zurueck} />
        <Card><SkeletonList rows={4} /></Card>
      </div>
    );
  }
  if (angebot.zustand === 'fehler') {
    return (
      <div className="space-y-6">
        <PageHeader title="Angebot" zurueck={zurueck} />
        <Card>
          <ErrorState
            message="Das Angebot konnte nicht geladen werden."
            onRetry={() => setVersuch((v) => v + 1)}
          />
        </Card>
      </div>
    );
  }
  const q = angebot.daten;
  if (!q) {
    return (
      <div className="space-y-6">
        <PageHeader title="Angebot" zurueck={zurueck} />
        <Card>
          <EmptyState action={<Link to="/quotes" className="link-weiter">Zur Angebotsliste</Link>}>
            Dieses Angebot gibt es nicht (mehr).
          </EmptyState>
        </Card>
      </div>
    );
  }

  const offen = q.status === 'Entwurf' || q.status === 'Versendet';
  /*
    DIE FASSUNGEN RUNDHERUM (Runde 6, G15): ist eine andere schon angenommen
    (Bestand von vor dem Stand „Ersetzt“), wird diese nicht angenommen; sonst
    sagt der Dialog, welche danach als ersetzt gelten.
  */
  const nachbarn = fassungsHinweis(q, [...(vorgaenger ? [vorgaenger] : []), ...fassungen]);
  const abgelaufen = offen && q.validUntil < todayStr();
  /* Ein neuer Annahme-Link: wo heute versendet oder angenommen werden kann (M02a). */
  const linkNeuMoeglich = offen && !nachbarn.angenommen;
  const linkMoeglich = linkNeuMoeglich && fuehrung && onlineAnnahme && !einblick;
  const linkListe = links.zustand === 'bereit' ? links.daten : [];
  /*
    K-4: DER KUNDE HAT ÜBER „VERTRAG WIDERRUFEN“ WIDERRUFEN. Das Angebot
    bleibt „Angenommen“ und die Baustelle steht — nichts wird still gelöscht;
    die Führung nimmt die Annahme zurück und sieht dabei, was mit der
    Baustelle geschieht.
  */
  const widerruf = q.status === 'Angenommen' ? linkListe.find((l) => l.zustand === 'vertrag_widerrufen') : undefined;
  const widerrufText = widerruf
    ? `Widerruf des Kunden über den Annahme-Link am ${widerruf.vertragWiderrufenAm ? zeitpunkt(widerruf.vertragWiderrufenAm) : ''}${widerruf.widerrufName ? ` (${widerruf.widerrufName})` : ''}`
    : '';
  /* Hat der Kunde einen Link schon geöffnet oder entschieden? Solange die Links nicht geladen sind: vorsichtshalber ja. */
  const linkGesehen = links.zustand !== 'bereit'
    || linkListe.some((l) => l.zuerstGeoeffnetAm || l.angenommenAm || l.abgelehntAm);
  /*
    IM PAPIERKORB (M01d): nur lesen. Der einzige Schritt ist das
    Wiederherstellen — außer, eine andere Fassung ist inzwischen angenommen;
    dann bleibt es dort (die Datenbank nähme es nicht zurück, G15).
  */
  const imPapierkorb = q.status === 'Verworfen';
  const zurueckholbar = imPapierkorb && darfAendern && !nachbarn.angenommen;

  /*
    DIE ZUSAMMENFASSUNG ZUERST (Linie „Lot“, Regel 6): was das Angebot wert
    ist, wie viel Arbeit darin steckt und bis wann es gilt — im Seitenkopf
    (E24), unter Kunde und Stand des Angebots. Die kalkulierte
    Arbeitszeit ist intern — sie steht nicht auf dem PDF, sie wird beim
    Annehmen zum Budget der Baustelle.
  */
  const kennzahlen = (
    <MetricRow>
      {/* Ohne Position ist nichts kalkuliert — „€ 0,00“ läse sich wie ein Preis (V11, zweite Runde). */}
      <Metric label="Brutto" value={nochLeer(q) ? '—' : euro(q.totalBrutto)} />
      <Metric label="Netto" value={nochLeer(q) ? '—' : euro(q.totalNetto)} />
      {/* Kurz (E76): „Kalkulierte Arbeitszeit“ passte am Handy und am Tablet nicht ins Feld und endete mit „…“. */}
      <Metric label="Kalk. Stunden" value={nochLeer(q) && !q.kalkulierteStunden ? '—' : menge(q.kalkulierteStunden, 'h')} />
      <Metric label="Gültig bis" value={fmtDatum(q.validUntil)} tone={abgelaufen ? 'warning' : 'default'} />
    </MetricRow>
  );

  /*
    DIE WEITEREN SCHRITTE STEHEN AM PUNKT, AN DEM DAS ANGEBOT GERADE STEHT
    (Entwurf der Linie: die Akte trägt sie im Verlauf). Was seltener
    ist — ablehnen, kopieren, löschen — liegt im „⋯“ des Seitenkopfs.
  */
  /*
    HÖCHSTENS ZWEI SCHRITTE ALS KNOPF, DER REST IM ⋯ (U1/U4, Durchsicht
    15.11.2026). Am Verlauf standen bis zu sechs gleichrangige Knöpfe
    untereinander; welcher der nächste ist, sagte keiner. Der nächste steht
    seit V11 als Hauptaktion im Seitenkopf, hier die zwei häufigsten danach
    (Entwurf: Bearbeiten, Als versendet markieren; versendet: Annahme-Link,
    Per Mail senden), alles Weitere im ⋯ am selben Punkt. Die Bedingungen je Schritt sind dieselben wie vorher.
  */
  const schrittListe: { art?: Schritt; label: string; onSelect: () => void; laeuft?: boolean; to?: string }[] = darfAendern && q.status !== 'Angenommen' ? [
    // Nur der Entwurf: was beim Kunden liegt, ändert sich nicht mehr.
    ...(q.status === 'Entwurf' ? [
      { art: 'bearbeiten' as const, label: 'Bearbeiten', to: `/quotes?bearbeiten=${q.id}`, onSelect: () => navigate(`/quotes?bearbeiten=${q.id}`) },
      { art: 'versenden' as const, label: 'Als versendet markieren', laeuft: busy, onSelect: () => { setDatumHeute(true); setWechselFrage({ q, frage: statusFrage(q, 'versenden') }); } },
    ] : []),
    ...(fuehrung && offen && !nachbarn.angenommen ? [
      { art: 'annehmen' as const, label: 'Annehmen → Baustelle', laeuft: busy, onSelect: () => { setAbrechnung('Pauschal'); setZiel(zielVorgabe(q)); setAnnehmenFragen(true); } },
    ] : []),
    /*
      DER ANNAHME-LINK (M02a) neben dem internen Annehmen: der Kunde nimmt
      selbst an. Nicht im Supporteinblick — der Link ist eine Erklärung des
      Betriebs an seinen Kunden (die Datenbank weist den Support ab).
    */
    ...(linkMoeglich && hatPosition(q) ? [{ label: 'Annahme-Link', onSelect: () => setLinkDialog(true) }] : []),
    /*
      PER MAIL (F16): das PDF gleich an den Kunden — ein Entwurf ist danach
      versendet. Nicht im Supporteinblick (die Datenbank weist ihn ab).
      Erst, wenn die Anschrift des Kunden da ist (vorher gesperrt).
    */
    ...(offen && hatPosition(q) && !einblick && kunde.zustand === 'bereit'
      ? [{ art: 'mail' as const, label: 'Per Mail senden', onSelect: () => { setMailDatumHeute(true); setMail({}); } }] : []),
    /*
      ÜBERARBEITEN, OHNE ZU ÄNDERN (M17). Was beim Kunden liegt, bleibt;
      die neue Fassung ist ein eigener Entwurf mit eigener Nummer.
    */
    ...(q.status === 'Versendet' || q.status === 'Abgelehnt'
      ? [{ art: 'neueFassung' as const, label: 'Neue Fassung', to: `/quotes?neueFassung=${q.id}`, onSelect: () => navigate(`/quotes?neueFassung=${q.id}`) }] : []),
  ] : [];
  /*
    DIE HAUPTAKTION FOLGT DEM STAND (V11, zweite Runde). Gefüllt stand oben in
    jedem Stand das PDF; was das Angebot weiterbringt, lag darunter
    im Verlauf. Es sind dieselben Schritte unter denselben Bedingungen: ohne
    Position „Bearbeiten“, dann senden, beim Kunden annehmen, nach der Frist
    und nach einer Ablehnung eine neue Fassung. Ist eine andere Fassung schon
    angenommen oder darf die Rolle nur lesen, bleibt das PDF die Hauptaktion.
  */
  const hauptArt: Schritt | null = nachbarn.angenommen && offen ? null
    : q.status === 'Entwurf' ? (!hatPosition(q) ? 'bearbeiten' : einblick || kunde.zustand === 'fehler' ? 'versenden' : 'mail')
      : q.status === 'Versendet' && !abgelaufen ? 'annehmen'
        : 'neueFassung';
  const hauptSchritt = schrittListe.find((s) => s.art === hauptArt);
  // Bis die Anschrift geladen ist, steht der Knopf gesperrt da — sonst wechselte er unter dem Finger.
  const mailKommt = darfAendern && hauptArt === 'mail' && kunde.zustand === 'laedt';
  const baustelleZiel = q.status === 'Angenommen' && q.projectId && baustellenSichtbar ? `/admin-projects/${q.projectId}` : undefined;
  const pdfIstHaupt = !hauptSchritt && !mailKommt && !baustelleZiel;
  // Was oben steht, steht im Verlauf nicht ein zweites Mal.
  const weitere = schrittListe.filter((s) => s !== hauptSchritt);
  const sichtbar = weitere.slice(0, 2);
  const imMenue = weitere.slice(2);
  const schritte = darfAendern && q.status !== 'Angenommen' ? (
    <span className="mt-2 flex flex-wrap items-center gap-2">
      {/* Ein Weg auf eine andere Seite bleibt ein Verweis (KnopfLink), ein Schritt hier ein Knopf. */}
      {sichtbar.map((sch) => sch.to
        ? <KnopfLink key={sch.label} to={sch.to} variant="secondary">{sch.label}</KnopfLink>
        : <Button key={sch.label} variant="secondary" loading={sch.laeuft} onClick={sch.onSelect}>{sch.label}</Button>)}
      {imMenue.length > 0 && <RowMenu about={`die nächsten Schritte am Angebot ${q.quoteNumber}`} items={imMenue.map(({ label, onSelect }) => ({ label, onSelect }))} />}
      {/* A5: ein leeres Angebot geht nicht hinaus — weder als versendet noch über den Link. */}
      {offen && !hatPosition(q) && (
        <span className="text-meta text-ink-muted">Noch ohne Position — versenden und verlinken geht erst mit einer.</span>
      )}
      {offen && nachbarn.angenommen && (
        <span className="text-meta text-ink-muted">
          Die Fassung {nachbarn.angenommen.quoteNumber} ist schon angenommen — diese wird nicht mehr angenommen.
        </span>
      )}
    </span>
  ) : null;

  /*
    DER VERLAUF ALS LOT (Regel 7) — nur aus dem, was geladen ist: das
    Angebotsdatum, der Status, die Fassungen davor und danach (M17). Seit
    12.10.2026 (17 G) hält die Datenbank fest, wann versendet, angenommen
    oder abgelehnt wurde; ältere Angebote haben dort kein Datum, und es wird
    keines geraten.

    Die Links darin fliessen im Text mit (Polster und Gegenrand für die
    Tastfläche): als eigener Block risse jeder die Zeile auf 44 px auf.
  */
  /*
    NACH „ANGENOMMEN“ GEHT ES WEITER (A-12): Leute einteilen, die Anzahlung
    stellen. Vorher endete die Akte mit der Baustellennummer, der nächste
    Schritt stand nur in der Meldung nach dem Annehmen. Zur Baustelle führt
    weiter die Hauptaktion oben („Baustelle öffnen“). Eine Anzahlung gibt es nur, wo der Betrieb
    mit Rechnungsarten arbeitet; im Formular der Rechnung ist sie vorgewählt.
  */
  const baustelleFertig = baustelleLaeuft?.id === q.projectId && !baustelleLaeuft?.laeuft;
  const stehtNochNichtFest = !!baustelleZiel && baustelleLaeuft?.id !== q.projectId;
  const nachAnnahme = baustelleZiel && q.projectNumber ? [
    ...(canAccess(user.role, '/assignments', company?.modules)
      ? [{ label: 'Einsatz planen', to: '/assignments/tag', state: { datum: todayStr(), projectNumber: q.projectNumber } }] : []),
    ...(company?.rechnungsarten && canInvoice(user.role) && canAccess(user.role, '/invoices', company?.modules)
      ? [{ label: 'Anzahlung stellen', to: ZIEL.anzahlungFuer(q.projectNumber), state: undefined }] : []),
  ] : [];
  const angenommenText = q.projectNumber ? (
    <>
      Baustelle <OhneUmbruch text={q.projectNumber} />
      {nachAnnahme.length > 0 && (
        // Bis der Stand da ist, halten die Schritte ihren Platz — der Verlauf darunter rückt nicht nach.
        <span className={`mt-2 flex min-h-touch flex-wrap items-center gap-2 ${stehtNochNichtFest ? 'invisible' : ''}`}>
          {baustelleFertig
            ? <span className="text-meta text-ink-muted">Die Baustelle ist abgeschlossen.</span>
            : nachAnnahme.map((s) => <KnopfLink key={s.label} to={s.to} state={s.state} variant="secondary">{s.label}</KnopfLink>)}
        </span>
      )}
    </>
  ) : undefined;
  const punkte: LotPunkt[] = [
    {
      titel: 'Angebot erstellt',
      zeit: fmtDatum(q.quoteDate),
      text: vorgaenger ? (
        <>
          als neue Fassung von{' '}
          <Link to={`/quotes/${vorgaenger.id}`} className="link -my-3 py-3">
            {vorgaenger.quoteNumber}
          </Link>
        </>
      ) : undefined,
    },
    // Versendet war es auch, wenn es danach angenommen oder abgelehnt wurde —
    // das steht dann als eigener Punkt davor, sofern sein Tag bekannt ist.
    ...(q.status !== 'Entwurf' && q.status !== 'Versendet' && q.versendetAm
      ? [{ titel: 'Versendet', zeit: datumAusMs(q.versendetAm) }]
      : []),
    // A1: die zurückgenommene Annahme bleibt im Verlauf stehen, mit ihrem Grund.
    ...(q.annahmeZurueckgenommenAm
      ? [{
          titel: 'Annahme zurückgenommen',
          zeit: datumAusMs(q.annahmeZurueckgenommenAm),
          text: q.annahmeZurueckgenommenGrund ? `Grund: ${q.annahmeZurueckgenommenGrund}` : undefined,
        }]
      : []),
    q.status === 'Entwurf'
      ? { titel: 'Entwurf', text: <>Noch nicht versendet.{schritte}</>, jetzt: true }
      : q.status === 'Versendet'
        ? {
            titel: 'Versendet',
            zeit: <Angaben teile={[q.versendetAm && `am ${datumAusMs(q.versendetAm)}`, `gültig bis ${fmtDatum(q.validUntil)}`]} />,
            text: <>{abgelaufen ? 'Die Bindefrist ist abgelaufen.' : 'Wartet auf die Antwort des Kunden.'}{schritte}</>,
            jetzt: true,
          }
        : q.status === 'Angenommen'
          ? {
              titel: 'Angenommen',
              zeit: q.angenommenAm ? datumAusMs(q.angenommenAm) : undefined,
              text: angenommenText,
            }
          : q.status === 'Ersetzt'
            ? { titel: 'Ersetzt', text: 'Eine andere Fassung dieses Angebots wurde angenommen.' }
            : imPapierkorb
              ? {
                  titel: 'Im Papierkorb',
                  zeit: q.verworfenAm ? datumAusMs(q.verworfenAm) : undefined,
                  text: (
                    <>
                      {nachbarn.angenommen
                        ? `Die Fassung ${nachbarn.angenommen.quoteNumber} ist inzwischen angenommen — dieses Angebot bleibt im Papierkorb.`
                        : 'Wiederhergestellt ist es wieder ein Entwurf.'}
                      {darfAendern && (
                        <>
                          {' '}
                          <Link to="/settings/papierkorb" className="link -my-3 py-3">Zum Papierkorb</Link>
                        </>
                      )}
                    </>
                  ),
                  jetzt: true,
                }
              : { titel: 'Abgelehnt', zeit: q.abgelehntAm ? datumAusMs(q.abgelehntAm) : undefined, text: schritte },
    ...fassungen.map((f) => ({
      titel: (
        <>
          Überarbeitet als{' '}
          <Link to={`/quotes/${f.id}`} className="link -my-3 py-3">
            {f.quoteNumber} ({f.status})
          </Link>
        </>
      ),
      zeit: fmtDatum(f.quoteDate),
    })),
  ];
  const verlauf = (
    <Card title="Verlauf" id="angebot-verlauf">
      <LotVerlauf name="Verlauf des Angebots" punkte={punkte} />
      {/* Unter dem Stand des Angebots: wer was wann daran geändert hat (M01b) — auf Klick. */}
      {companyId && verlaufSichtbar(user.role, 'angebot', !!einblick) && <ObjektVerlauf companyId={companyId} objektart="angebot" objektId={q.id} />}
    </Card>
  );

  const angaben = (
    <Card title="Angaben" id="angebot-angaben">
      <dl className="beleg-angaben grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <Angabe wort="Kunde">
          {q.customerId ? (
            <Link to={`/customers/${q.customerId}`} className="link inline-flex min-h-touch items-center">
              {q.customerName}
            </Link>
          ) : (
            q.customerName
          )}
        </Angabe>
        <Angabe wort="Ort der Leistung">{q.address}</Angabe>
        {/* M02c: Liegenschaft und Top — die Annahme gibt sie an die Baustelle weiter. */}
        {liegenschaftenAn && q.liegenschaftId && (
          <Angabe wort="Liegenschaft">
            {canAccess(user.role, '/liegenschaften', company?.modules) ? (
              <Link to={`/liegenschaften/${q.liegenschaftId}`} className="link inline-flex min-h-touch items-center">
                {liegenschaftZeile(q)}
              </Link>
            ) : liegenschaftZeile(q)}
          </Angabe>
        )}
        <Angabe wort="Angebotsdatum">{fmtDatum(q.quoteDate)}</Angabe>
        {/* A8: Arbeitsangaben aus dem Eingang — nicht auf dem Angebot beim Kunden, die Annahme gibt sie weiter. */}
        {(q.ansprechpartnerName || q.ansprechpartnerTelefon) && (
          <Angabe wort="Ansprechpartner vor Ort">
            <Angaben teile={[q.ansprechpartnerName, q.ansprechpartnerTelefon && <TelefonLink nummer={q.ansprechpartnerTelefon} name={q.ansprechpartnerName} />]} />
          </Angabe>
        )}
        {q.dringlichkeit && q.dringlichkeit !== 'normal' && (
          <Angabe wort="Dringlichkeit">{DRINGLICHKEIT_TEXT[q.dringlichkeit]}</Angabe>
        )}
        {q.wunschtermin && <Angabe wort="Wunschtermin">{fmtDatum(q.wunschtermin)}</Angabe>}
        {ausEingang && (
          <Angabe wort="Herkunft">
            <Link to={`/eingaenge/${ausEingang.id}`} className="link inline-flex min-h-touch items-center">
              Aus Eingang <OhneUmbruch text={ausEingang.nummer} />
            </Link>
          </Angabe>
        )}
        {/* A3: vor der Annahme die Baustelle, an die das Angebot als Nachtrag kommt. */}
        {/* Ohne Baustelle keine leere Zeile: vor der Annahme gibt es sie einfach noch nicht (D2-T10). */}
        {q.projectNumber && (
          <Angabe wort={q.status !== 'Angenommen' ? 'Nachtrag zu Baustelle' : q.nachtrag ? 'Baustelle (Nachtrag)' : 'Baustelle'}>
            {q.projectId && baustellenSichtbar ? (
              <Link to={`/admin-projects/${q.projectId}`} className="link inline-flex min-h-touch items-center">
                <OhneUmbruch text={q.projectNumber} />
              </Link>
            ) : (
              <OhneUmbruch text={q.projectNumber} />
            )}
          </Angabe>
        )}
      </dl>
    </Card>
  );
  /* Gezählt werden nur Positionen — Titel und Text tragen keine Nummer (M18). */
  const posAnzahl = q.positions.filter((p) => (p.art ?? 'position') === 'position').length;
  const positionen = (
    <Card title="Positionen" anzahl={posAnzahl} id="angebot-positionen">
      {nochLeer(q) && q.positions.length === 0 ? <EmptyState>Noch nichts kalkuliert.</EmptyState> : <PositionenTabelle q={q} />}
    </Card>
  );
  /*
    ANNAHME PER LINK (M02a): was aus dem Link wurde — nur, wenn es einen gab.
    Ein Ladefehler steht als Teilfehler oben; das Angebot bleibt lesbar.
  */
  const annahmeLink = linkListe.length > 0 ? (
    <AnnahmeLinkAbschnitt
      links={linkListe}
      darfAendern={fuehrung && !einblick}
      modulAn={onlineAnnahme}
      neuMoeglich={linkNeuMoeglich}
      onNeu={() => setLinkDialog(true)}
      onWiderrufen={async (l) => {
        await angebotLinkWiderrufen(l.id);
        toast.success('Annahme-Link widerrufen');
        setLinksVersuch((v) => v + 1);
      }}
      onBestaetigungErneut={fuehrung && !einblick ? async (l, art) => {
        await bestaetigungErneut(l.id, art);
        toast.success(art === 'widerruf' ? 'Eingangsbestätigung gesendet' : 'Bestätigung gesendet');
        setLinksVersuch((v) => v + 1);
      } : undefined}
    />
  ) : null;
  const anmerkungen = q.notes?.trim() ? (
    <Card title="Anmerkungen" id="angebot-anmerkungen">
      <p className="whitespace-pre-line text-fliess text-ink">{q.notes}</p>
    </Card>
  ) : null;
  // A-8: wie sie auf dem PDF stehen, nach den Anmerkungen.
  const bedingungen = q.bedingungen?.trim() ? (
    <Card title="Bedingungen" id="angebot-bedingungen">
      <p className="whitespace-pre-line text-fliess text-ink">{q.bedingungen}</p>
    </Card>
  ) : null;

  /*
    SELTENE AKTIONEN IM „⋯“ des Seitenkopfs (Regel 2) — dieselben wie bisher
    in der Karte „Weiter“, ein Tipp weiter. Verwerfen nur im Entwurf: alles
    Versendete bleibt nachvollziehbar. Im Papierkorb gibt es keine — dort
    ist nur zu lesen und wiederherzustellen.
  */
  // Am Handy trägt der Seitenkopf einen Knopf: ist das ein Schritt, steht das PDF zuoberst im Menü.
  const pdfImMenue = amHandy && !pdfIstHaupt && kunde.zustand === 'bereit';
  const mehr = !imPapierkorb && (darfAendern || pdfImMenue) ? (
    <RowMenu
      about={`Angebot ${q.quoteNumber}`}
      items={[
        ...(pdfImMenue ? [{ label: 'PDF laden', onSelect: () => void pdf(q) }] : []),
        ...(darfAendern ? [
        ...(offen
          ? [{ label: 'Als abgelehnt markieren', onSelect: () => setWechselFrage({ q, frage: statusFrage(q, 'ablehnen') }) }]
          : []),
        // A5: der Rückweg, solange der Kunde den Link nicht geöffnet hat (die Datenbank prüft dasselbe).
        // Ein offener Link ginge dabei zurück — das bleibt bei der Führung (A-13).
        ...(q.status === 'Versendet' && !linkGesehen && (fuehrung || !linkListe.some((l) => l.zustand === 'offen'))
          ? [{ label: 'Zurück in den Entwurf', onSelect: () => setWechselFrage({ q, frage: statusFrage(q, 'zurueckInEntwurf') }) }]
          : []),
        // A5: eine im Büro vermerkte Ablehnung lässt sich zurücknehmen — die des Kunden über den Link nicht.
        ...(q.status === 'Abgelehnt' && !linkListe.some((l) => l.abgelehntAm)
          ? [{ label: 'Ablehnung zurücknehmen', onSelect: () => setWechselFrage({ q, frage: statusFrage(q, 'ablehnungZurueck') }) }]
          : []),
        // A1: der Rückweg aus „Angenommen“ — nicht rot im Menü, die Rückfrage sagt, was geschieht.
        ...(q.status === 'Angenommen' && fuehrung
          ? [{ label: 'Annahme zurücknehmen', onSelect: () => { setRuecknahmeGrund(''); setRuecknahme(true); } }]
          : []),
        // F16: auch ein angenommenes Angebot geht auf Wunsch noch einmal als Kopie hinaus.
        ...(q.status === 'Angenommen' && !einblick && kunde.zustand === 'bereit'
          ? [{ label: 'Per Mail senden …', onSelect: () => setMail({}) }]
          : []),
        // Dasselbe ohne Verweis — etwa als Vorlage für einen ähnlichen Auftrag (M17).
        { label: 'Als Kopie anlegen', onSelect: () => navigate(`/quotes?kopie=${q.id}`) },
        // Nicht rot: es landet im Papierkorb und lässt sich zurückholen (M01d).
        ...(q.status === 'Entwurf'
          ? [{ label: 'Verwerfen', onSelect: () => setVerwerfenFragen(true) }]
          : []),
        ] : []),
      ]}
    />
  ) : undefined;

  const pdfKnopf = (
    <Button variant={pdfIstHaupt ? 'primary' : 'secondary'} onClick={() => void pdf(q)} loading={pdfLaeuft} disabled={kunde.zustand !== 'bereit'}>
      PDF laden
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        zurueck={zurueck}
        // Die Nummer als Nummernstempel neben dem Titel (Planlinie B10), wie in jeder Akte.
        title="Angebot"
        stempel={q.quoteNumber}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{q.customerName}</span>
            <Zustand stand={STAND[q.status]}>{standWort(q.status)}</Zustand>
            {/* „Abgelaufen“ kurz wie in der Liste: am Handy lief die Zeile sonst auf drei Zeilen (E72, D8); „Gültig bis“ steht darunter. */}
            {abgelaufen && <Zustand stand="achtung">Abgelaufen</Zustand>}
            {widerruf && <Zustand stand="achtung">Vom Kunden widerrufen</Zustand>}
          </span>
        }
        mehr={mehr}
        stand={kennzahlen}
        nebenAktion={!imPapierkorb && !pdfIstHaupt && !amHandy && pdfKnopf}
        action={
          imPapierkorb ? (
            // Die eine Hauptaktion im Papierkorb; ein PDF eines verworfenen Entwurfs braucht niemand.
            zurueckholbar ? (
              <Button loading={busy} onClick={() => void status(q, 'Entwurf', WIEDERHERGESTELLT_MELDUNG)}>
                Wiederherstellen
              </Button>
            ) : undefined
          ) : baustelleZiel ? (
            <KnopfLink to={baustelleZiel}>Baustelle öffnen</KnopfLink>
          ) : hauptSchritt?.to ? (
            <KnopfLink to={hauptSchritt.to}>{hauptSchritt.label}</KnopfLink>
          ) : hauptSchritt ? (
            <Button loading={hauptSchritt.laeuft} onClick={hauptSchritt.onSelect}>{hauptSchritt.label}</Button>
          ) : mailKommt ? (
            <Button disabled>Per Mail senden</Button>
          ) : pdfKnopf
        }
      />

      {imPapierkorb && (
        <Hinweiszeile>
          <p>
            <b>Im Papierkorb</b> — {verworfenText(q, Date.now())}. Nur zum Lesen: bearbeiten, versenden
            und annehmen lässt es sich erst wiederhergestellt.
          </p>
        </Hinweiszeile>
      )}

      {kunde.zustand === 'fehler' && (
        <TeilFehler
          was="die Anschrift des Kunden (für das PDF)"
          onRetry={() => setVersuch((v) => v + 1)}
        />
      )}
      {links.zustand === 'fehler' && (
        <TeilFehler was="die Annahme-Links" mehrzahl onRetry={() => setLinksVersuch((v) => v + 1)} />
      )}
      {fehler && <ErrorState message={fehler} />}

      {widerruf && (
        <Hinweiszeile
          stufe="warn"
          role="alert"
          einzelheiten={
            <p>
              Über „Vertrag widerrufen“ auf der Annahmeseite (§ 13a FAGG). Die Eingangsbestätigung steht unter „Annahme
              per Link“.{q.projectNumber ? ` Die Baustelle ${q.projectNumber} steht noch.` : ''}
            </p>
          }
        >
          <p>
            <b>Vom Kunden widerrufen</b> — {widerrufText.replace('Widerruf des Kunden über den Annahme-Link ', '')}. Bitte die
            Annahme zurücknehmen.
          </p>
          {fuehrung && !einblick && (
            <button
              type="button"
              className="link-hinweis min-h-touch"
              onClick={() => { setRuecknahmeGrund(widerrufText); setRuecknahme(true); }}
            >
              Annahme zurücknehmen …
            </button>
          )}
        </Hinweiszeile>
      )}

      {/*
        DIE SPRUNGLEISTE NUR AN HANDY UND TABLET, waagrecht mitlaufend: dort
        steht die Akte in einer Spalte, und nach vielen Positionen liegen die
        Anmerkungen weit unten. Am Schreibtisch stehen die Karten in zwei
        Spalten nebeneinander — eine Leiste daneben zeigte nur, was schon zu
        sehen ist. `contents` lässt sie im Fluss der Seite kleben.
      */}
      <div className="contents lg:hidden">
        <Sprungleiste
          ziele={[
            { id: 'angebot-verlauf', text: 'Verlauf' },
            ...(annahmeLink ? [{ id: 'angebot-annahmelink', text: 'Annahme per Link' }] : []),
            { id: 'angebot-angaben', text: 'Angaben' },
            { id: 'angebot-positionen', text: 'Positionen' },
            ...(anmerkungen ? [{ id: 'angebot-anmerkungen', text: 'Anmerkungen' }] : []),
            ...(bedingungen ? [{ id: 'angebot-bedingungen', text: 'Bedingungen' }] : []),
          ]}
        />
      </div>

      {/*
        DIE KARTEN DES ANGEBOTS — einmal angelegt, von `Aktenspalten` angeordnet:
        am Telefon zuerst Verlauf und Angaben (wo es steht, für wen), dann
        die Positionen; am Schreibtisch links, was angeboten wird, rechts der
        Verlauf mit dem nächsten Schritt und die Angaben.
      */}
      <Aktenspalten
        telefon={[verlauf, annahmeLink, angaben, positionen, anmerkungen, bedingungen]}
        links={[positionen, anmerkungen, bedingungen]}
        rechts={[verlauf, annahmeLink, angaben]}
      />

      {/* Der Link wird nur einmal gezeigt — die Seite lädt erst neu, wenn das Fenster zu ist. */}
      {linkDialog && (
        <AnnahmeLinkDialog
          open
          angebot={q}
          firma={company?.name ?? ''}
          kundenEmail={kunde.zustand === 'bereit' ? kunde.daten?.email : undefined}
          vorsatz={praefixeVon(company).baustelle}
          heute={todayStr()}
          ersetztOffenenLink={linkListe.some((l) => l.zustand === 'offen')}
          onClose={(erzeugt) => {
            setLinkDialog(false);
            if (erzeugt) setVersuch((v) => v + 1);
          }}
          // F16: gleich mit dem Link per Mail — neu geladen wird erst, wenn auch das Mailfenster zu ist.
          onMailSenden={kunde.zustand === 'bereit' ? async (adresse) => {
            // Der Link kann Datum und Bindefrist gesetzt haben: Mailtext und PDF nehmen den gespeicherten Stand (G2).
            const frisch = await getQuote(q.companyId, q.id).catch(() => null);
            if (frisch) setAngebot({ zustand: 'bereit', daten: frisch });
            setLinkDialog(false);
            setMail({ link: adresse, nachLink: true });
          } : undefined}
        />
      )}

      {mail && company && kunde.zustand === 'bereit' && (() => {
        const neuesDatum = !mail.nachLink && q.status === 'Entwurf' && mailDatumHeute ? datumAufHeute(q, todayStr()) : null;
        const gilt = neuesDatum ? { ...q, ...neuesDatum } : q;
        // Der beim Senden frisch gelesene Stand — auf ihm beruht ein vorab gesetztes Datum.
        let gelesen = q;
        return (
          <BelegMailDialog
            key={`${q.id}-${mail.geaendert ?? 0}`}
            open
            art="angebot"
            belegId={q.id}
            kundenEmail={kunde.daten?.email || undefined}
            werte={{
              nummer: q.quoteNumber,
              kunde: q.customerName,
              betrag: euro(q.totalBrutto),
              gueltig_bis: datumAT(gilt.validUntil),
              link: mail.link,
            }}
            pdfErzeugen={async () => {
              /*
                HINAUS GEHT, WAS GESPEICHERT IST (Dezember 2026, G2). Vorher
                druckte die Mail den Stand vom Öffnen der Seite; hatte
                inzwischen jemand Preise geändert, bekam der Kunde ein
                anderes Angebot als das, das er annimmt. Weicht es ab, geht
                nichts hinaus: das Fenster füllt sich neu, und der Mensch
                prüft Betrag und Text.
              */
              const frisch = await getQuote(q.companyId, q.id);
              if (!frisch) throw new Error('Dieses Angebot gibt es nicht mehr.');
              if (belegInhalt(frisch) !== belegInhalt(q)) {
                setAngebot({ zustand: 'bereit', daten: frisch });
                setMail({ ...mail, geaendert: (mail.geaendert ?? 0) + 1 });
                throw new Error(GEAENDERT);
              }
              gelesen = frisch;
              const quote = neuesDatum ? { ...frisch, ...neuesDatum } : frisch;
              // Ein Entwurf mit den heutigen Firmendaten — der Versand hält genau diese fest.
              return angebotPdfBlob({ company: await belegFirma(company, quote.ausstellerStand), quote, kunde: kunde.daten });
            }}
            // Scheitert das Senden, behält der Entwurf sein Datum (N-A-2).
            angebotsdatum={neuesDatum ? {
              datum: neuesDatum.quoteDate!,
              gueltigBis: neuesDatum.validUntil,
              vorher: async () => {
                await updateQuote(q.id, { ...neuesDatum, stand: gelesen.updatedAt });
                setAngebot({ zustand: 'bereit', daten: { ...gelesen, ...neuesDatum } });
              },
            } : undefined}
            pdfLaden={() => void pdf(gilt)}
            zusatz={<>
              {mail.geaendert && <Hinweiszeile stufe="warn" role="alert"><p>{GEAENDERT}</p></Hinweiszeile>}
              {!mail.nachLink && q.status === 'Entwurf' && q.quoteDate && datumAufHeute(q, todayStr()) && (
                <Schalter
                  id="angebot-mail-datum-heute"
                  label={<>Angebotsdatum auf heute setzen (statt {datumAT(q.quoteDate)}) — die Bindefrist rückt mit</>}
                  an={mailDatumHeute}
                  onChange={setMailDatumHeute}
                />
              )}
            </>}
            onClose={(gesendet) => {
              setMail(null);
              if (gesendet || mail.nachLink) {
                setVersuch((v) => v + 1);
                setLinksVersuch((v) => v + 1);
              }
            }}
          />
        );
      })()}

      {/* Erst fragen, dann anlegen (Launch-Check, M8) — wie in der Liste. */}
      <ConfirmDialog
        open={annehmenFragen}
        title="Angebot annehmen?"
        message={leerNichtAnnehmen(q) ?? (ziel.art === 'nachtrag'
          ? `${q.quoteNumber} wird angenommen und kommt als Nachtrag an die gewählte Baustelle.`
          : `${q.quoteNumber} wird angenommen, und für ${q.customerName} entsteht eine Baustelle mit der nächsten Baustellennummer.`)}
        confirmLabel="Annehmen"
        confirmTone="primary"
        gesperrt={!hatPosition(q) || !zielBereit(ziel)}
        onCancel={() => setAnnehmenFragen(false)}
        onConfirm={async () => {
          setAnnehmenFragen(false);
          await annehmen(q);
        }}
      >
        {nachbarn.ersetzt.length > 0 && (
          <p className="text-fliess text-ink">
            Damit gilt {nachbarn.ersetzt.map((x) => x.quoteNumber).join(', ')} als ersetzt und lässt sich nicht
            mehr annehmen.
          </p>
        )}
        {companyId && hatPosition(q) && (
          <AnnahmeZiel companyId={companyId} angebot={q} ziel={ziel} onZiel={setZiel} abrechnung={abrechnung} onAbrechnung={setAbrechnung} />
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

      {/* A1: Annahme zurücknehmen — Grund ist Pflicht, die Folge für die Baustelle steht davor. */}
      <ConfirmDialog
        open={ruecknahme}
        title="Annahme zurücknehmen?"
        message={`${q.quoteNumber} ist danach wieder ${q.versendetAm ? 'versendet' : 'ein Entwurf'} und lässt sich erneut annehmen oder ablehnen.`}
        confirmLabel="Annahme zurücknehmen"
        confirmTone="danger"
        gesperrt={ruecknahmeGrund.trim().length < 3}
        onCancel={() => setRuecknahme(false)}
        onConfirm={() => annahmeZurueck(q)}
      >
        <div className="space-y-3">
          <p className="text-fliess text-ink" role="status">
            {ruecknahmeFolgeText === null || ruecknahmeFolgeText.zustand === 'laedt'
              ? 'Wird nachgesehen, was an der Baustelle hängt …'
              : ruecknahmeFolgeText.zustand === 'fehler'
                ? `Was an der Baustelle ${q.projectNumber ?? ''} hängt, ließ sich gerade nicht nachsehen. Hängt nichts daran, wird sie gelöscht, sonst abgeschlossen.`
                : ruecknahmeFolgeText.daten}
          </p>
          {[...(vorgaenger ? [vorgaenger] : []), ...fassungen].some((f) => f.status === 'Ersetzt') && (
            <p className="text-fliess text-ink">
              Wieder offen sind dann auch{' '}
              {[...(vorgaenger ? [vorgaenger] : []), ...fassungen].filter((f) => f.status === 'Ersetzt').map((f) => f.quoteNumber).join(', ')}.
            </p>
          )}
          <TextareaField
            id="annahme-zurueck-grund"
            label="Grund"
            pflicht
            required
            rows={3}
            placeholder="z. B. Kunde ist zurückgetreten, falsche Fassung angenommen"
            value={ruecknahmeGrund}
            onChange={(e) => setRuecknahmeGrund(e.target.value)}
          />
        </div>
      </ConfirmDialog>

      {/* Verwerfen statt löschen (M01d): umkehrbar, deshalb nicht rot. */}
      <ConfirmDialog
        open={verwerfenFragen}
        title="Entwurf verwerfen?"
        message={verwerfenFrage(q, ausEingang)}
        confirmLabel="Verwerfen"
        confirmTone="primary"
        onCancel={() => setVerwerfenFragen(false)}
        onConfirm={async () => {
          setVerwerfenFragen(false);
          // Rückgängig (F15): derselbe Weg wie „Wiederherstellen“ im Papierkorb.
          await status(q, 'Verworfen', VERWORFEN_MELDUNG, {
            label: 'Rückgängig',
            onClick: () => void status(q, 'Entwurf', WIEDERHERGESTELLT_MELDUNG),
          });
        }}
      />
    </div>
  );
}

function Angabe({ wort, children }: { wort: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-meta text-ink-muted">{wort}</dt>
      <dd className="mt-0.5 text-fliess text-ink">
        {children || <span className="text-ink-muted">nicht hinterlegt</span>}
      </dd>
    </div>
  );
}
