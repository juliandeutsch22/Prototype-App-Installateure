import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import KnopfLink from '@/components/KnopfLink';
import { einsaetzeDerBaustelle } from '@/lib/db/assignments';
import type { Assignment } from '@/types';
import { akteHauptaktion } from './akteHauptaktion';
import { AktenBelegZeile, EinsaetzeListe, EinsaetzeVorschau, MaterialVorschau, RechnungenVorschau } from './AkteUeberblick';
import AkteRechnungFenster from '@/features/invoices/AkteRechnungFenster';
import { STAND as ANGEBOT_STAND } from '@/features/quotes/stand';
import { baustelleMaterialstand, type Materialstand } from '@/lib/db/projects';
import { listInvoiceKoepfeForProject } from '@/lib/db/invoices';
import type { RechnungsKopf } from '@/types';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import BaustelleAbschliessen from './BaustelleAbschliessen';
import { useAuth } from '@/app/AuthContext';
import { useUngespeichertWarnung } from '@/lib/ungespeichert';
import BetriebsurlaubHinweis from './BetriebsurlaubHinweis';
import { baustelleUmnummern, listProjectsByIds, updateProject } from '@/lib/db/projects';
import { BAUSTELLE_GRUPPEN, BAUSTELLE_NAMEN, adresseVomKunden, aenderungAus, alsEntwurf, gleich, stammdatenFehler, type BaustellenEntwurf } from './baustellenEntwurf';
import BaustelleLoeschen from './BaustelleLoeschen';
import TeamFelder, { OhneLeitungHinweis } from './TeamFelder';
import { bewegungReduziert } from '@/lib/bewegung';
import { abgeglichenSpeichern, uebernommen, type StandFrage } from '@/lib/standabgleich';
import StandRueckfrage from '@/components/StandRueckfrage';
import BaustellenPlaene from './BaustellenPlaene';
import BaustellenScheine, { SCHEINE_JE_SEITE, ScheinZeilen, type AktenScheineStand } from './BaustellenScheine';
import { listUsers } from '@/lib/db/users';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { Wert } from '@/components/Wert';
import { ANGEBOTE_JE_BAUSTELLE, listAngenommeneFuerProjekt, listQuotesForProject } from '@/lib/db/quotes';
import { getEingangZu } from '@/lib/db/auftragseingaenge';
import { angeboteDerBaustelle, pauschalAngebot } from '@/features/invoices/pauschale';
import { ABRECHNUNGSARTEN, abrechnungKurz } from '@/lib/abrechnung';
import { euro } from '@/lib/betrag';
import { canAccess, zusatzrechte } from '@/app/navigation';
import LiegenschaftAuswahl from '@/features/liegenschaften/LiegenschaftAuswahl';
import { liegenschaftZeile } from '@/features/liegenschaften/liegenschaftText';
import { canEditTime, canInvoice, canWriteWorkSheet, isGF } from '@/lib/permissions';
import StundennachweisDialog from '@/features/accounting/StundennachweisDialog';
import { useModul } from '@/lib/useModule';
import BaustelleNachrichten from '@/features/nachrichten/BaustelleNachrichten';
import { EINGANG_DRINGLICHKEITEN, type Project, type AppUser, type BaustellenDokument, type Quote } from '@/types';
import { DRINGLICHKEIT_TEXT } from '@/features/auftragseingang/eingangText';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Speicherleiste from '@/components/Speicherleiste';
import Hinweiszeile from '@/components/Hinweiszeile';
import AktenBereiche, { AktenAngaben, AktenAngabe, AktenVerweis } from '@/components/AktenBereiche';
import AktenKopf from '@/components/AktenKopf';
import { List } from '@/components/ListRow';
import AktenBearbeiten from '@/components/AktenBearbeiten';
import AktenTerminVorschau, { type AktenTerminStand } from '@/components/AktenTerminVorschau';
import TermineKarte from '@/features/termine/TermineKarte';
import Button from '@/components/Button';
import { Zustand } from '@/components/Badge';
import { endeVorbei } from './baustellenLage';
import Metric, { MetricRow } from '@/components/Metric';
import { Masslinie, MasslinieZeile } from '@/components/Planlinie';
import PageHeader from '@/components/PageHeader';
import ConfirmDialog from '@/components/ConfirmDialog';
import KundenAuswahl, { AndererKunde } from '@/components/KundenAuswahl';
import { useKunde } from '@/features/customers/useKundenFuer';
import { InputField, SelectField, TextareaField, FormGrid } from '@/components/Field';
import AdresseFeld from '@/components/AdresseFeld';
import { baustellenTitel } from '@/lib/baustellenTitel';
import { AdresseLink, TelefonLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, SkeletonList, TeilFehler } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT, tagLang } from '@/lib/datum';
import { todayStr } from '@/lib/time';
import ZahlFeld from '@/components/ZahlFeld';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import { auftragsumfangZeigen } from './auftragsumfang';
import VereinbarterUmfang from './VereinbarterUmfang';
import { umfangAusAngeboten, useLeistungsumfang } from './leistungsumfang';
import { abschlussReif, baustellenWeg } from './baustellenWeg';
import { Weg } from '@/components/Lotwege';
import { nochLeer } from '@/features/quotes/statusFrage';
import AkteSprung, { materialLeer } from './AkteSprung';
import { useAmHandy } from '@/lib/breiten';

/**
 * Die Akte einer Baustelle — und die Stelle, an der sie bearbeitet wird.
 *
 * WAS VORHER WAR. Die Baustelle hatte keine eigene Seite. Bearbeitet wurde
 * sie in einem Formular über der Liste, und ihre Stundenauswertung klappte
 * IN der Listenzeile auf — dieselbe Konstruktion, die bei den Kunden schon
 * einmal aufgelöst wurde: eine Ansicht in der Verkleidung einer Zeile. Wer
 * eine Baustelle ändern wollte, sprang nach oben, tippte, und suchte sie
 * danach in der Liste wieder.
 *
 * WARUM DIE KENNUNG IN DER ADRESSE STEHT UND NICHT DIE NUMMER. Die
 * Projektnummer ist der Geschäftsschlüssel, aber sie ist änderbar. Wird ein
 * Zahlendreher korrigiert, führte ein Lesezeichen auf die Akte ins Leere.
 */

/* Erst beim Öffnen der Akte geladen, nicht mit der Liste mitgeliefert. */
const BaustellenUebersicht = lazy(() => import('./BaustellenUebersicht'));
const AkteScheinFenster = lazy(() => import('@/features/worksheets/AkteScheinFenster'));

/** Ein Teil der Akte lädt für sich — ein Fehler nimmt nicht die ganze Seite. */
type Teil<T> = { zustand: 'laedt' } | { zustand: 'fehler' } | { zustand: 'bereit'; daten: T };

const LAEDT = { zustand: 'laedt' } as const;
/** Wie viele Einsatztage je Richtung die Akte liest — die Planung zeigt den Rest. */
const EINSAETZE_JE_RICHTUNG = 20;

const fmtDatum = (iso?: string) =>
  datumAT(iso);

export default function BaustellenakteView() {
  const { id } = useParams<{ id: string }>();
  const { user, company, einblick } = useAuth();
  const toast = useToast();
  const amHandy = useAmHandy();
  const navigate = useNavigate();
  const scheineAn = useModul('scheine');
  const einsatzAn = useModul('einsatzplanung');
  const liegenschaftenAn = useModul('kunden.liegenschaften');
  // Der Thread der Baustelle (M10/B09) — nicht im Einblick des Supports.
  const nachrichtenAn = useModul('nachrichten') && !einblick;
  /*
    Angebote tragen Preise und sind Büro und Leitung vorbehalten (Zeilenschutz
    `quotes_lesen`). Wer sie nicht sehen darf, bekommt auch keinen Verweis —
    und die Abfrage wird gar nicht erst gestellt.
  */
  const angeboteSichtbar = user ? canAccess(user.role, '/quotes', company?.modules) : false;
  const [angebote, setAngebote] = useState<WithId<Quote>[]>([]);
  /*
    DIE ANGENOMMENEN VOLLSTÄNDIG (Durchsicht 23.11.2026, A-4): Hauptangebot,
    Herkunft und Pauschalhinweis brauchen alle — in der Liste der Karte
    (die jüngsten zuerst) fiele gerade das älteste, das Hauptangebot, zuerst
    heraus.
  */
  const [angenommene, setAngenommene] = useState<WithId<Quote>[]>([]);
  // Für die Karte „Angebote“ (E99): lädt, geladen oder nicht geladen — nie dasselbe wie „keines“.
  const [angeboteStand, setAngeboteStand] = useState<'laedt' | 'bereit' | 'fehler'>('laedt');
  // Die Rechnung, deren Fenster offen ist (E99) — wie in der Kundenakte.
  const [offeneRechnung, setOffeneRechnung] = useState<string | null>(null);
  /** Der Schein, der im Fenster steht (D2-B9). */
  const [offenerSchein, setOffenerSchein] = useState<string | null>(null);
  /** Der Auftragseingang, aus dem die Baustelle entstand (M02b) — nur mit der Unterfähigkeit. */
  const eingaengeSichtbar = user ? canAccess(user.role, '/eingaenge', company?.modules) : false;
  const [ausEingang, setAusEingang] = useState<{ id: string; nummer: string } | null>(null);

  /*
    DER KOPF, GEMERKT (L12, 17.11.2026): beim zweiten Besuch und nach dem
    Berühren der Zeile in der Baustellenliste steht die Baustelle sofort da;
    frisch geholt wird im Hintergrund. Ist der neue Stand gleich, bleibt der
    alte (ein offener Entwurf wird nicht neu gesetzt).
  */
  const { anfang: akteGemerkt, merken: akteMerken } = useGemerkt<{ baustelle: WithId<Project> | null }>(
    user && id ? schluessel('baustellenakte', user, id) : null,
  );
  const vorab = useRef(akteGemerkt !== undefined && 'baustelle' in akteGemerkt);
  const [baustelle, setBaustelle] = useState<Teil<WithId<Project> | null>>(() =>
    akteGemerkt && 'baustelle' in akteGemerkt ? { zustand: 'bereit', daten: akteGemerkt.baustelle ?? null } : LAEDT);
  /*
    DIE BELEGSCHAFT, gemerkt für den nächsten Besuch (Stufe 3) — derselbe
    Schlüssel wie Baustellenliste und „Tag planen“. Bis sie da ist (oder ihr
    Fehler), stehen Team und Leitung als Platzhalter: vorher standen dort
    anderthalb Sekunden lang die internen Kennungen („ea9573da-…“,
    Messung 11.10.2026).
  */
  const { anfang: belegschaftGemerkt, merken: belegschaftMerken } = useGemerkt<{ users: AppUser[] }>(
    user ? schluessel('belegschaft', user) : null,
  );
  const [users, setUsers] = useState<AppUser[]>(() => belegschaftGemerkt?.users ?? []);
  const [namenDa, setNamenDa] = useState(() => belegschaftGemerkt?.users !== undefined);
  /** Ein Nebenladevorgang ist ausgefallen — die Stammdaten stehen trotzdem. */
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);

  const [entwurf, setEntwurf] = useState<BaustellenEntwurf | null>(null);
  const [speichert, setSpeichert] = useState(false);
  /** Alles, oder nur Team und Leitung (D2-C3) — ein Entwurf, ein Speichern. Beim Hinausfahren bleibt der Ausschnitt stehen. */
  const [bearbeitet, setBearbeitet] = useState(false);
  const [nurTeam, setNurTeam] = useState(false);
  const bearbeiten = (team: boolean) => { setNurTeam(team); setBearbeitet(true); };
  /** Löschen aus der Akte (D2-B7). */
  const [loeschen, setLoeschen] = useState(false);
  /** Der Stundennachweis für den Kunden (F12) — offen oder nicht. */
  const [nachweisOffen, setNachweisOffen] = useState(false);
  const [terminStand, setTerminStand] = useState<AktenTerminStand>({ termine: null, fehler: false });
  const [plaeneStand, setPlaeneStand] = useState<WithId<BaustellenDokument>[] | null | 'fehler'>(null);
  const [scheinStand, setScheinStand] = useState<AktenScheineStand>({ scheine: null, verrechnet: new Set(), fehler: false });
  const [speicherFehler, setSpeicherFehler] = useState<string | null>(null);
  /** Jemand hat dieselbe Angabe geändert, während hier bearbeitet wurde (E-F14). */
  const [standFrage, setStandFrage] = useState<StandFrage<BaustellenEntwurf> | null>(null);
  /** Die eigene Eingabe auf dem neuen Stand — der Wechsel des Stands darf sie nicht verwerfen. */
  const aufNeuemStand = useRef<BaustellenEntwurf | null>(null);
  /** Eine geänderte Nummer wird erst nach Rückfrage gespeichert. */
  const [nummerFragen, setNummerFragen] = useState<{ alt: string; neu: string } | null>(null);
  /*
    GEFÜHRT ABSCHLIESSEN (A11, F1, V2) — aus dem „⋯“, als Hauptaktion nach
    bezahlter Schlussrechnung, und über `?abschliessen=1` aus den Meldungen
    nach der Zahlung und nach „Wartung erledigt“.
  */
  const [abschliessen, setAbschliessen] = useState(false);
  const [adresse, setAdresse] = useSearchParams();
  useEffect(() => {
    if (adresse.get('abschliessen') !== '1') return;
    setAbschliessen(true);
    const rest = new URLSearchParams(adresse);
    rest.delete('abschliessen');
    setAdresse(rest, { replace: true });
  }, [adresse, setAdresse]);

  const companyId = user?.companyId;
  const darfAendern = user ? isGF(user.role) : false;
  // E-B9: wer Kunden nicht öffnen darf (Monteur), braucht den Rechnungsempfänger nicht.
  const darfKunden = !!user && canAccess(user.role, '/customers', company?.modules);
  const [rechnungsempfaenger] = useKunde(companyId, (darfKunden && baustelle.zustand === 'bereit' && baustelle.daten?.rechnungAn) || '');

  useEffect(() => {
    if (!companyId || !id) return;
    let weg = false;
    if (vorab.current) vorab.current = false;
    else setBaustelle(LAEDT);
    void (async () => {
      try {
        const treffer = await listProjectsByIds(companyId, [id]);
        if (weg) return;
        const neu = treffer[0] ?? null;
        setBaustelle((alt) => (alt.zustand === 'bereit' && JSON.stringify(alt.daten) === JSON.stringify(neu) ? alt : { zustand: 'bereit', daten: neu }));
        akteMerken({ baustelle: neu });
      } catch {
        if (!weg) setBaustelle({ zustand: 'fehler' });
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, id, versuch, akteMerken]);

  /*
    DIE BELEGSCHAFT BRAUCHEN AUCH DIE, DIE NUR LESEN.

    Erst hatte ich sie nur für die Auswahlfelder geladen — und damit stand im
    Team der Nur-Lesen-Ansicht `u1, u2` statt „Anton Meier, Berta Klein". An
    der Baustelle steht, WER dort arbeitet; eine Kennung beantwortet das
    nicht. Gefunden hat das die Prüfung, nicht der Kopf.

    Den Kundenstamm lädt die Akte nicht mehr (Ladezeit, 19.10.2026): die
    Auswahl sucht auf dem Server, und der Kundenname steht ohnehin auf der
    Baustelle.
  */
  useEffect(() => {
    if (!companyId) return;
    let weg = false;
    void (async () => {
      try {
        const u = await listUsers(companyId);
        if (weg) return;
        setUsers(u);
        belegschaftMerken({ users: u });
      } catch {
        // Ohne Hinweis bliebe das Team einfach leer, und es sähe aus, als
        // hätte der Betrieb keine Monteure.
        if (!weg) setNebenFehler('Die Belegschaft');
      } finally {
        if (!weg) setNamenDa(true);
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, darfAendern, belegschaftMerken]);

  const daten = baustelle.zustand === 'bereit' ? baustelle.daten : null;

  /*
    DIE EINSÄTZE DER BAUSTELLE (E83): ob dort schon jemand eingeteilt war
    oder kommt — davon hängt die Hauptaktion ab (`akteHauptaktion`). Nach der
    Nummer gesucht, wie die Planung sie führt; neu geholt, wenn sie sich
    ändert. `null` heißt: noch nicht da oder nicht geladen.
  */
  const nummerFuerEinsaetze = einsatzAn ? daten?.projectNumber : undefined;
  const [einsatzStand, setEinsatzStand] = useState<{
    nummer: string; kommend: WithId<Assignment>[]; vorher: WithId<Assignment>[];
  } | 'fehler' | null>(null);
  useEffect(() => {
    if (!companyId || !nummerFuerEinsaetze) return;
    let weg = false;
    einsaetzeDerBaustelle(companyId, nummerFuerEinsaetze, todayStr(), EINSAETZE_JE_RICHTUNG)
      .then((r) => { if (!weg) setEinsatzStand({ nummer: nummerFuerEinsaetze, ...r }); })
      .catch(() => { if (!weg) setEinsatzStand('fehler'); });
    return () => { weg = true; };
  }, [companyId, nummerFuerEinsaetze, versuch]);

  /*
    MATERIAL UND RECHNUNGEN IN DER ÜBERSICHT (B1, E84) — mit den Rechten der
    Seiten, zu denen sie führen: Material nur, wer die Anforderungen sieht,
    Rechnungen nur, wer die Rechnungen sieht. Wer nicht darf, lädt nichts.
  */
  const materialSichtbar = !!user && canAccess(user.role, '/anforderungen', company?.modules);
  const rechnungenSichtbar = !!user && canAccess(user.role, '/invoices', company?.modules, zusatzrechte(user, company));
  const nummerFuerMaterial = materialSichtbar ? daten?.projectNumber : undefined;
  const nummerFuerRechnungen = rechnungenSichtbar ? daten?.projectNumber : undefined;
  const [materialStand, setMaterialStand] = useState<{ nummer: string; stand: Materialstand | null } | 'fehler' | null>(null);
  const [rechnungStand, setRechnungStand] = useState<{ nummer: string; rechnungen: WithId<RechnungsKopf>[] } | 'fehler' | null>(null);
  useEffect(() => {
    if (!companyId || !nummerFuerMaterial) return;
    let weg = false;
    baustelleMaterialstand(companyId, nummerFuerMaterial)
      .then((stand) => { if (!weg) setMaterialStand({ nummer: nummerFuerMaterial, stand }); })
      .catch(() => { if (!weg) setMaterialStand('fehler'); });
    return () => { weg = true; };
  }, [companyId, nummerFuerMaterial, versuch]);
  useEffect(() => {
    if (!companyId || !nummerFuerRechnungen) return;
    let weg = false;
    listInvoiceKoepfeForProject(companyId, nummerFuerRechnungen)
      .then((rechnungen) => { if (!weg) setRechnungStand({ nummer: nummerFuerRechnungen, rechnungen }); })
      .catch(() => { if (!weg) setRechnungStand('fehler'); });
    return () => { weg = true; };
  }, [companyId, nummerFuerRechnungen, versuch]);

  /*
    DAS ANGEBOT, AUS DEM DIE BAUSTELLE ENTSTAND. Gemeldet: in der Beschreibung
    stand nur „Aus Angebot AN-…", und das Angebot war von hier aus nicht zu
    erreichen. Gesucht wird über die Kennung der Baustelle, nicht ihre Nummer —
    die lässt sich oben in der Akte ändern.
  */
  const baustellenId = daten?.id;
  useEffect(() => {
    if (!companyId || !baustellenId || !angeboteSichtbar) return;
    let weg = false;
    setAngeboteStand('laedt');
    void (async () => {
      try {
        const [q, a] = await Promise.all([
          listQuotesForProject(companyId, baustellenId),
          listAngenommeneFuerProjekt(companyId, baustellenId),
        ]);
        if (!weg) { setAngebote(q); setAngenommene(a); setAngeboteStand('bereit'); }
      } catch {
        // In der Karte „Angebote“ (E99); oben nicht noch einmal.
        if (!weg) setAngeboteStand('fehler');
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, baustellenId, angeboteSichtbar]);

  // Nur für Rollen ohne Angebote eine eigene Anfrage; die anderen haben die Positionen oben schon geladen.
  const angeboteAn = useModul('angebote');
  const vereinbart = useLeistungsumfang(baustellenId ? [baustellenId] : [], angeboteSichtbar || !angeboteAn);

  /*
    DER EINGANG, AUS DEM DIE BAUSTELLE ENTSTAND (M02b): „Aus Eingang EG-…“
    neben dem Angebot. Scheitert das Laden, fehlt nur der Verweis — wie beim
    Angebot steht es dann oben als Teilfehler.
  */
  useEffect(() => {
    if (!companyId || !baustellenId || !eingaengeSichtbar) {
      setAusEingang(null);
      return;
    }
    let weg = false;
    /*
      AUCH ÜBER DAS ANGEBOT (A8): entstand die Baustelle aus „Eingang →
      Angebot → Annahme“, hängt der Eingang am Angebot, nicht an ihr — vorher
      waren das zwei Sprünge. Gefragt wird das Angebot, das die Baustelle
      angelegt hat (kein Nachtrag).
    */
    const hauptangebot = angenommene.find((q) => !q.nachtrag);
    getEingangZu(companyId, { projectId: baustellenId })
      .then(async (e) => e ?? (hauptangebot ? getEingangZu(companyId, { quoteId: hauptangebot.id }) : null))
      .then((e) => { if (!weg) setAusEingang(e); })
      .catch(() => { if (!weg) setNebenFehler('Der Eingang zu dieser Baustelle'); });
    return () => {
      weg = true;
    };
  }, [companyId, baustellenId, eingaengeSichtbar, angenommene]);

  /*
    Der Entwurf folgt der geladenen Baustelle — aber NUR, wenn diese sich
    wirklich geändert hat. Liefe er bei jedem Durchlauf mit, überschriebe
    jedes erneute Zeichnen die halb getippte Eingabe.
  */
  useEffect(() => {
    setEntwurf(daten ? aufNeuemStand.current ?? alsEntwurf(daten) : null);
    aufNeuemStand.current = null;
  }, [daten]);

  const geaendert = entwurf !== null && daten !== null && !gleich(entwurf, alsEntwurf(daten));
  // Wer mit ungespeicherten Änderungen weggeht, wird gefragt (Testbericht 30.09.2026, M1).
  const warnung = useUngespeichertWarnung(geaendert);

  const namen = useMemo(() => new Map(users.map((u) => [u.uid, u.name])), [users]);

  async function stammdatenSpeichern(nummerBestaetigt = false): Promise<void> {
    if (!companyId || !id || !entwurf || !daten) return;
    if (!entwurf.projectNumber.trim()) {
      setSpeicherFehler('Ohne Projektnummer geht es nicht — daran hängen Zeitbuchungen und Scheine.');
      return;
    }
    if (!entwurf.customerId && !entwurf.customerName.trim()) {
      setSpeicherFehler('Ohne Kunden geht es nicht — die Rechnung weiß sonst nicht, an wen.');
      return;
    }
    const falsch = stammdatenFehler(entwurf);
    if (falsch) {
      setSpeicherFehler(falsch);
      return;
    }
    const neueNummer = entwurf.projectNumber.trim();
    if (neueNummer !== daten.projectNumber && !nummerBestaetigt) {
      setNummerFragen({ alt: daten.projectNumber, neu: neueNummer });
      return;
    }
    setSpeichert(true);
    setSpeicherFehler(null);
    const laden = async () => (await listProjectsByIds(companyId, [id]))[0] ?? null;
    let nummerNeu = false;
    let nummerFehler: string | null = null;
    try {
      const { ueberholt: neu } = await abgeglichenSpeichern({
        daten,
        entwurf: { ...entwurf, projectNumber: neueNummer },
        alsEntwurf,
        gruppen: BAUSTELLE_GRUPPEN,
        laden,
        schreiben: async (eingabe, grundlage) => {
          let stand = grundlage.updatedAt;
          /*
            DIE NUMMER GEHT EIGENE WEGE. An ihr hängen Buchungen, Scheine und
            Einsätze als Text; `baustelle_umnummern` zieht sie in einem Schritt
            nach oder lehnt mit Grund ab. Über `updateProject` gewechselt, blieben
            sie auf der alten Nummer stehen — genau so war es bis zum 23.09.
          */
          if (eingabe.projectNumber !== grundlage.projectNumber) {
            try {
              stand = await baustelleUmnummern(id, eingabe.projectNumber, stand);
            } catch (e) {
              // Ein überholter Stand ist kein Grund gegen die Nummer: der Abgleich versucht es noch einmal.
              if ((e as { code?: string }).code !== 'SL409') nummerFehler = grundAus(e, 'Die Nummer konnte nicht geändert werden.');
              throw e;
            }
            nummerNeu = true;
          }
          await updateProject(id, aenderungAus(eingabe, alsEntwurf(grundlage), liegenschaftenAn), stand);
        },
      });
      if (neu) {
        aufNeuemStand.current = neu.entwurf;
        setBaustelle({ zustand: 'bereit', daten: neu.daten });
        setStandFrage(neu.frage);
        return;
      }
      setBearbeitet(false);
      toast.success(nummerNeu ? `Baustelle gespeichert — jetzt ${neueNummer}` : 'Baustelle gespeichert');
      setVersuch((v) => v + 1);
    } catch {
      setSpeicherFehler(
        nummerFehler ?? (nummerNeu
          ? `Die Nummer ist auf ${neueNummer} geändert, die übrigen Angaben aber nicht gespeichert.`
          : 'Die Baustelle konnte nicht gespeichert werden.'),
      );
      // Die Nummer steht bereits neu — die Akte muss sie zeigen.
      if (nummerNeu) setVersuch((v) => v + 1);
    } finally {
      setSpeichert(false);
    }
  }

  const verwerfen = () => {
    if (daten) setEntwurf(alsEntwurf(daten));
    setSpeicherFehler(null);
    setStandFrage(null);
  };

  if (baustelle.zustand === 'laedt') {
    return (
      <div className="space-y-6">
        <PageHeader title="Baustelle" />
        <Card><SkeletonList rows={4} /></Card>
      </div>
    );
  }

  if (baustelle.zustand === 'fehler') {
    return (
      <div className="space-y-6">
        <PageHeader title="Baustelle" />
        <Card>
          <ErrorState
            message="Die Baustelle konnte nicht geladen werden."
            onRetry={() => setVersuch((v) => v + 1)}
          />
        </Card>
      </div>
    );
  }

  const b = baustelle.daten;
  if (!b) {
    return (
      <div className="space-y-6">
        <PageHeader title="Baustelle" />
        <Card>
          {/*
            „Nicht gefunden" ist etwas anderes als „nicht geladen". Wer einem
            alten Lesezeichen folgt, soll das erfahren und nicht auf einen
            Ladefehler schliessen.
          */}
          <EmptyState
            action={<Link to="/admin-projects" className="link-weiter">Zur Baustellenliste</Link>}
          >
            Diese Baustelle gibt es nicht (mehr).
          </EmptyState>
        </Card>
      </div>
    );
  }

  const rechnungLage = rechnungStand === 'fehler' ? 'fehler' as const
    : rechnungStand && rechnungStand.nummer === b.projectNumber ? rechnungStand.rechnungen : null;
  const darfRechnen = !!user && canInvoice(user.role) && canAccess(user.role, '/invoices', company?.modules);
  /*
    DIE HANDWERKSSCHEINE DER BAUSTELLE (09.10.2026): nur mit dem Modul und für
    die, die die Scheinliste sehen dürfen — dieselbe Regel wie der Menüpunkt.
  */
  const scheineSichtbar = !!user && scheineAn && canAccess(user.role, '/worksheets', company?.modules);
  // Die Verrechnung kennt die Akte nur für Rollen, die sie sehen dürfen — genau die, die abrechnen.
  const offeneScheine = darfRechnen && scheinStand.scheine
    ? scheinStand.scheine.filter((s) => s.status === 'Unterschrieben' && !scheinStand.verrechnet.has(s.id)).length
    : null;
  /*
    DER WEG DES AUFTRAGS (V11) steht nur, wenn alles da ist, was er aussagt;
    bis dahin hält er seinen Platz frei, damit die Karte nicht springt. Kam
    ein Teil nicht, fehlt er — die Karten darunter sagen, was fehlt.
  */
  const wegBereit = Array.isArray(rechnungLage) && (!angeboteSichtbar || angeboteStand === 'bereit')
    && (!scheineSichtbar || (scheinStand.scheine !== null && !scheinStand.fehler));
  const wegLaedt = rechnungenSichtbar && !wegBereit && rechnungLage !== 'fehler' && angeboteStand !== 'fehler' && !scheinStand.fehler;
  /*
    ERST DER WEG, DANN STUNDEN UND ZEIT, DANN DER REST (V11, zweite Runde):
    wer die Akte öffnet, will wissen, wo der Auftrag steht und ob es sich
    ausgeht. Umfang, Herkunft und Verlauf ändern sich selten und stehen
    darunter — am Handy im Blatt „Angaben“, unter den Bereichen.
  */
  const lage = <>
      {wegBereit && <div className="akten-weg"><Weg name="Weg des Auftrags" schritte={baustellenWeg({
        baustelle: b, angenommen: angenommene, rechnungen: rechnungLage, offeneScheine, heute: todayStr(),
        rechnungenZiel: `/invoices?suche=${encodeURIComponent(b.projectNumber)}`,
      })} /></div>}
      {wegLaedt && <div className="akten-weg" aria-hidden="true" />}
      {user && <Suspense fallback={<p className="text-fliess text-ink-muted">Stunden werden geladen …</p>}>
        <BaustellenUebersicht companyId={user.companyId} projekt={b} kompakt />
      </Suspense>}
      <Leistungszeitraum beginn={b.startDate} ende={b.endDate} heute={todayStr()} laeuft={endeVorbei(b, todayStr())} />
  </>;
  const einzelheiten = <>
      <AktenAngaben>
        <AktenAngabe wort="Auftragsumfang" breit><span className="whitespace-pre-line">{auftragsumfangZeigen(b.description, ausEingang?.nummer ?? null) || 'nicht hinterlegt'}</span></AktenAngabe>
        {/*
          Abrechnung, Beginn und Ende stehen seit der Planlinie im Schriftfeld
          des Aktenkopfs, das Stundenbudget seit E99 nur in seiner Maßlinie
          darunter (vorher hier noch einmal als Angabe).
        */}
        {/* A8: aus dem Eingang — direkt oder über das Angebot. */}
        {b.dringlichkeit && b.dringlichkeit !== 'normal' && <AktenAngabe wort="Dringlichkeit">{DRINGLICHKEIT_TEXT[b.dringlichkeit]}</AktenAngabe>}
        {b.wunschtermin && <AktenAngabe wort="Wunschtermin">{fmtDatum(b.wunschtermin)}</AktenAngabe>}
        {/* Die Herkunft wie in der Angebotsakte (E99): eine Angabe, kein loser Verweis unter der Maßlinie. */}
        {ausEingang && <AktenAngabe wort="Herkunft"><Link to={`/eingaenge/${ausEingang.id}`} className="link inline-flex min-h-touch items-center">Aus Eingang {ausEingang.nummer}</Link></AktenAngabe>}
      </AktenAngaben>
      {/* A-10: die Positionen ohne Preise. Wer die Angebote liest, hat sie schon und bekommt den Verweis dazu. */}
      <VereinbarterUmfang umfang={angeboteSichtbar ? umfangAusAngeboten(angenommene) : vereinbart.umfang} mitVerweis={angeboteSichtbar} />
      {(b.billingMode === 'Pauschal' || b.billingMode === 'Einheitspreis') &&
        <PauschalHinweis angebote={angenommene} sichtbar={angeboteSichtbar} art={b.billingMode} baustelleId={darfAendern ? b.id : undefined} />}
      {/*
        KEIN „VERLAUF DER BAUSTELLE“ MEHR (E99, Auftrag: „welche Informationen
        … haben wirklich Mehrwert und was könnte man weglassen“). Er zeigte
        Angebot mit Datum und Stand, Beginn, heute mit dem Stand und das
        geplante Ende samt „überschritten“ — alles steht schon im Schriftfeld,
        in der Karte „Angebote“ und im Leistungszeitraum.
      */}
      {/* Wer was wann an der Baustelle geändert hat (M01b) — neben ihrem Verlauf, ebenso auf Klick. */}
      {companyId && verlaufSichtbar(user?.role, 'baustelle', !!einblick) &&
        <ObjektVerlauf companyId={companyId} objektart="baustelle" objektId={b.id} stil="akte" name={(u) => namen.get(u)} />}
  </>;
  const auftrag = (
    <Card title="Auftrag" id="b-ueberblick">
      {lage}
      {!amHandy && einzelheiten}
    </Card>
  );
  /*
    DIE ANGEBOTE DER BAUSTELLE ALS BELEGE (E99). Vorher standen sie als lose
    Verweise unter der Maßlinie, am Handy je einer pro Zeile mit großen
    Lücken, und sahen anders aus als die Rechnungen darunter. Jetzt dieselbe
    Zeile wie in der Kundenakte (Datum, Nummer, Stand, Betrag netto, Pfeil);
    „Nachtrag anlegen“ ist der nächste Schritt im Kopf der Karte wie
    „Schein schreiben“ bei den Scheinen (A3, F6: ein Nachtrag bleibt
    beim Auftrag). Lädt das Angebot nicht, sagt es die Karte — der Knopf
    bleibt, wie vorher der Verweis.
  */
  const angeboteKarte = angeboteSichtbar ? (
    <Card title="Angebote" id="b-angebote"
      action={darfAendern && b.status !== 'Abgeschlossen'
        ? <KnopfLink to={`/quotes?baustelle=${b.id}`} variant="secondary" groesse="klein">Nachtrag anlegen</KnopfLink> : undefined}>
      {angeboteStand === 'fehler' ? <TeilFehler was="Das Angebot zu dieser Baustelle" />
        : angeboteStand === 'laedt' ? <SkeletonList rows={1} />
        : angebote.length === 0 ? <EmptyState>Zu dieser Baustelle gibt es kein Angebot.</EmptyState>
        : <ul className="akten-belege">{angebote.map((q) => <AktenBelegZeile key={q.id} art={q.nachtrag ? 'Nachtrag' : 'Angebot'}
          datum={q.quoteDate} nummer={q.quoteNumber} stand={q.status ? <Zustand stand={ANGEBOT_STAND[q.status]}>{q.status}</Zustand> : null}
          betrag={nochLeer(q) ? null : q.totalNetto} einheit="netto" to={`/quotes/${q.id}`} />)}</ul>}
      {/* Wie in der Kundenakte (A12): an der Grenze sagt die Karte, wo die älteren stehen (A-4). */}
      {angeboteStand === 'bereit' && angebote.length >= ANGEBOTE_JE_BAUSTELLE && (
        <p className="mt-2 text-meta text-ink-muted">Die jüngsten {ANGEBOTE_JE_BAUSTELLE} — ältere findet die Suche in den Angeboten.</p>
      )}
    </Card>
  ) : null;
  const kundeOrt = <Card title="Kunde und Ort" id="b-daten">
    <AktenAngaben>
      <AktenAngabe wort="Kunde" breit>{b.customerId
        /* Der Name als Verweis wie in der Angebotsakte (E99); „· Zur Kundenakte“ dahinter sagte nur noch einmal, wohin er führt. */
        ? <Link to={`/customers/${b.customerId}`} className="link inline-flex min-h-touch items-center">{b.customerName}</Link>
        : <span className="text-warning">Kein Kunde verknüpft — bisher nur als Text: „{b.customerName}".</span>}</AktenAngabe>
      {darfKunden && b.rechnungAn && <AktenAngabe wort="Rechnung geht an" breit>
        {rechnungsempfaenger
          ? <Link to={`/customers/${b.rechnungAn}`} className="link inline-flex min-h-touch items-center">{rechnungsempfaenger.name}</Link>
          : 'einen anderen Kunden'}
      </AktenAngabe>}
      <AktenAngabe wort="Ansprechpartner vor Ort">{b.contactName}</AktenAngabe>
      <AktenAngabe wort="Baustellenadresse" breit>{b.address?.trim() ? <AdresseLink adresse={b.address} /> : null}</AktenAngabe>
      <AktenAngabe wort="Telefon vor Ort" breit>{b.contactPhone?.trim() ? <TelefonLink nummer={b.contactPhone} name={b.contactName} /> : null}</AktenAngabe>
      {b.bezeichnung?.trim() && <AktenAngabe wort="Bezeichnung">{b.bezeichnung}</AktenAngabe>}
      {/* M02c: Liegenschaft und Top — als Text für jeden, als Weg zur Akte für wer sie öffnen darf. */}
      {liegenschaftenAn && b.liegenschaftId && <AktenAngabe wort="Liegenschaft" breit>
        {user && canAccess(user.role, '/liegenschaften', company?.modules)
          ? <Link to={`/liegenschaften/${b.liegenschaftId}`} className="link inline-flex min-h-touch items-center">{liegenschaftZeile(b)}</Link>
          : liegenschaftZeile(b)}
      </AktenAngabe>}
    </AktenAngaben>
  </Card>;
  const team = <Card title="Team und Leitung" id="b-team"
    action={darfAendern && entwurf ? <button type="button" className="link-weiter akten-verweis" onClick={() => bearbeiten(true)}>Ändern</button> : undefined}>
    <AktenAngaben>
      <AktenAngabe wort="Team" breit>{namenDa ? (b.assignedEmployees ?? []).map((u) => namen.get(u) ?? u).join(', ') || 'kein Team'
        : <Wert bereit={false} muster="Monteur Muster, Monteur Muster">{null}</Wert>}</AktenAngabe>
      <AktenAngabe wort="Projektleitung" breit>{namenDa ? (b.projectManagers?.length
        ? b.projectManagers.map((u) => namen.get(u) ?? u).join(', ') : <span className="text-warning">keine Projektleitung</span>)
        : <Wert bereit={false} muster="Paul Projektleiter">{null}</Wert>}</AktenAngabe>
    </AktenAngaben>
    {namenDa && !b.projectManagers?.length && <OhneLeitungHinweis />}
  </Card>;
  const plaene = user ? (
    <Card title="Pläne und Dokumente" id="b-plaene">
      <BaustellenPlaene
        companyId={user.companyId}
        projectId={b.id}
        darfAendern={darfAendern}
        meinName={user.name}
        personen={users.map((u) => u.name)}
        onStand={setPlaeneStand}
      />
    </Card>
  ) : null;
  const scheineKarte = user && scheineSichtbar ? (
    <Card
      title="Handwerksscheine"
      id="b-scheine"
      buendig
      // Wie „Termin anlegen“ bei den Terminen: der nächste Schritt im Kopf der
      // Karte — als Zweitknopf, nicht als Text (E72, R1).
      action={
        <KnopfLink
          to={`/worksheet?projekt=${encodeURIComponent(b.projectNumber)}`}
          variant="secondary"
          groesse="klein"
        >
          Schein schreiben
        </KnopfLink>
      }
    >
      <BaustellenScheine
        companyId={user.companyId}
        projectNumber={b.projectNumber}
        verrechnungSehen={canInvoice(user.role)}
        onStand={setScheinStand}
        runde={versuch}
        offen={offenerSchein}
        onOeffnen={setOffenerSchein}
      />
    </Card>
  ) : null;
  // Termine gehören zur Einsatzplanung: ohne das Modul gibt es sie nicht.
  const termineKarte = einsatzAn ? (
    <div id="b-termine">
      <TermineKarte titel="Termine" onStand={setTerminStand} vorgabe={{ bezug: 'baustelle', projectNumber: b.projectNumber }} />
    </div>
  ) : null;

  const einsaetzeBekannt = einsatzStand && einsatzStand !== 'fehler' && einsatzStand.nummer === b.projectNumber ? einsatzStand : null;
  // Für die Blöcke: `null` lädt, 'fehler' kam nicht — nie dasselbe wie „keiner“.
  const einsatzLage = einsatzStand === 'fehler' ? 'fehler' as const : einsaetzeBekannt;
  const materialLage = materialStand === 'fehler' ? 'fehler' as const
    : materialStand && materialStand.nummer === b.projectNumber ? materialStand.stand ?? 'fehler' as const : null;
  const darfPlanen = !!user && einsatzAn && canAccess(user.role, '/assignments', company?.modules);
  const darfSchein = scheineSichtbar && !!user && canWriteWorkSheet(user.role);
  const hauptaktion = akteHauptaktion({
    darfPlanen,
    darfRechnen,
    darfSchein,
    hatEinsatz: einsaetzeBekannt ? einsaetzeBekannt.kommend.length + einsaetzeBekannt.vorher.length > 0 : null,
    offeneScheine,
    abgeschlossen: b.status === 'Abgeschlossen',
    abschlussReif: darfAendern && rechnungLage !== null && rechnungLage !== 'fehler' && abschlussReif(rechnungLage),
  });
  const sprung = amHandy && (
    <AkteSprung
      scheine={scheineSichtbar ? scheinStand : undefined}
      offeneScheine={offeneScheine}
      scheineJeSeite={SCHEINE_JE_SEITE}
      plaene={plaeneStand}
      planung={einsatzAn ? { einsaetze: einsatzLage, termine: terminStand } : undefined}
      material={materialSichtbar ? materialLage : undefined}
      angebote={angeboteSichtbar ? (angeboteStand === 'laedt' ? null : angeboteStand === 'fehler' ? 'fehler' : angebote) : undefined}
      angeboteGrenze={ANGEBOTE_JE_BAUSTELLE}
      rechnungen={rechnungenSichtbar ? rechnungLage : undefined}
      namen={(uid) => namen.get(uid)}
      wege={{
        schein: darfSchein ? `/worksheet?projekt=${encodeURIComponent(b.projectNumber)}` : undefined,
        plan: darfAendern,
        // Mit Tag und Baustelle, wie die Hauptaktion „Einsatz planen“ — eine Listenzeile kann beides nicht mitgeben.
        einsatz: darfPlanen ? () => navigate('/assignments/tag', { state: { datum: todayStr(), projectNumber: b.projectNumber } }) : undefined,
        angebot: darfAendern && b.status !== 'Abgeschlossen' ? `/quotes?baustelle=${b.id}` : undefined,
        rechnung: darfRechnen ? `/invoices?neu=${encodeURIComponent(b.projectNumber)}` : undefined,
        anforderungen: `/anforderungen?suche=${encodeURIComponent(b.projectNumber)}`,
      }}
    />
  );
  /*
    DIE ECKDATEN ZWEIMAL GEBAUT, EINMAL GEZEIGT (D1, E86). Ab dem Tablet
    stehen sie im Schriftfeld des Kopfs; am Handy schoben ihre vier Kästchen
    die Reiter unter den ersten Bildschirm. Dort stehen sie als Blatt
    „Angaben“ in der Übersicht, unter Weg und Bereichen — Zeilen, links die Bezeichnung, rechts
    der Wert —, und der Stand rückt als Wort neben die Nummer.
  */
  const eckdaten = (
    <MetricRow label="Eckdaten der Baustelle">
      <Metric
        label="Abrechnung"
        value={b.billingMode ? abrechnungKurz(b.billingMode).wert : 'offen'}
        hint={b.billingMode ? abrechnungKurz(b.billingMode).zusatz : 'nicht festgelegt'}
      />
      <Metric label="Beginn" value={fmtDatum(b.startDate) || '—'} hint={wochentag(b.startDate)} />
      <Metric
        label="Ende geplant"
        // Leer: der Schritt statt des Strichs (D2-T10); die Zelle bleibt, sonst spränge der Kopf.
        value={fmtDatum(b.endDate) || (darfAendern ? <span className="text-accent-deep">festlegen</span> : '—')}
        onOeffnen={!b.endDate && darfAendern ? () => bearbeiten(false) : undefined}
        tone={endeVorbei(b, todayStr()) ? 'warning' : 'default'}
        hint={endeVorbei(b, todayStr()) ? 'überschritten' : b.endDate === todayStr() ? 'heute' : wochentag(b.endDate)}
      />
      <Metric label="Stand" value={b.status} nurBreit />
    </MetricRow>
  );
  return (
    <div className="akten-seite">
      {warnung}
      <AktenKopf zurueck="/admin-projects" zurueckText="Zur Baustellenliste" hilfeZu="Baustellenakte"
        /*
          DER AKTENKOPF ALS PLANKOPF (E30): die Nummer als Stempel neben dem
          Titel, darunter die Anschrift; Abrechnung, Beginn, Ende und Stand im
          Schriftfeld — vorher standen sie verstreut in Kopfzeile und Karte.
        */
        stempel={b.projectNumber}
        meta={b.address?.trim() ? <span className="akten-identitaet">{b.address}</span> : undefined}
        stand={eckdaten}
        standWort={b.status}
        title={baustellenTitel(b)}
        /*
          SELTENE HANDGRIFFE IM ⋯ (ein Menü für alle):
          - „Abschließen“ (A11), solange es nicht ohnehin die Hauptaktion ist;
          - der Stundennachweis für den Kunden (F12) — nur für die, die fremde
            Zeiten lesen; im Supportzugang sind Zeitbuchungen verschlossen.
        */
        ueber={`Baustelle ${b.projectNumber}`}
        weitere={[
          ...(darfAendern && b.status !== 'Abgeschlossen' && hauptaktion !== 'abschliessen'
            ? [{ label: 'Abschließen', onSelect: () => setAbschliessen(true) }] : []),
          ...(user && canEditTime(user.role) && !einblick
            ? [{ label: 'Stundennachweis', onSelect: () => setNachweisOffen(true) }] : []),
          // Mit derselben Prüfung wie in der Liste: hängt etwas daran, führt sie zum Abschließen.
          ...(darfAendern ? [{ label: 'Löschen', danger: true, onSelect: () => setLoeschen(true) }] : []),
        ]}
        kontakt={<><TelefonLink nummer={b.contactPhone} name={b.contactName} /><a className="link-weiter akten-verweis" href="#baustelle-kontext">Adresse und Kontakt</a></>}
        /*
          EINE HAUPTAKTION, SIE FOLGT DEM STAND (E83); „Schein schreiben“ bleibt
          in der Karte der Scheine. „Bearbeiten“ ist der Nebenweg (U1): ab dem
          Tablet als Zweitknopf daneben, am Handy im ⋯. Ohne Hauptaktion wird
          „Bearbeiten“ selbst die Hauptaktion.
        */
        action={hauptaktion === 'planen' ? <KnopfLink to="/assignments/tag" state={{ datum: todayStr(), projectNumber: b.projectNumber }}>Einsatz planen</KnopfLink>
          : hauptaktion === 'rechnung' ? <KnopfLink to={`/invoices?neu=${encodeURIComponent(b.projectNumber)}`}>Rechnung stellen</KnopfLink>
          : hauptaktion === 'schein' ? <KnopfLink to={`/worksheet?projekt=${encodeURIComponent(b.projectNumber)}`}>Schein schreiben</KnopfLink>
          : hauptaktion === 'abschliessen' ? <Button onClick={() => setAbschliessen(true)}>Abschließen</Button>
          : darfAendern ? <Button onClick={() => bearbeiten(false)}>Bearbeiten</Button>
          : null}
        zweit={hauptaktion && darfAendern ? { label: 'Bearbeiten', onSelect: () => bearbeiten(false) } : null}
      />

      {nebenFehler && <TeilFehler was={nebenFehler} />}

      <AktenBereiche kennung="baustelle" kontext={<>{kundeOrt}{team}</>} bereiche={[
        { id: 'uebersicht', titel: 'Übersicht', sprungziele: ['b-ueberblick', 'b-daten', 'b-angebote', 'b-material', 'b-rechnungen'], inhalt:
          <div className="akten-spalte">
            {auftrag}
            {sprung}
            <Card title="Angaben" buendig className="akten-angaben-handy">
              <div className="schriftfeld schriftfeld-blatt">{eckdaten}</div>
              {amHandy && <div className="akte-einzelheiten">{einzelheiten}</div>}
            </Card>
            {/* Am Handy steht ein leerer Bereich schon als Zeile oben, was in einem Reiter liegt, einen Tipp weiter dort. */}
            {!(amHandy && angeboteStand !== 'fehler' && angebote.length === 0) && angeboteKarte}
            {!amHandy && nachrichtenAn && <BaustelleNachrichten projektId={b.id} />}
            {!amHandy && einsatzAn && <EinsaetzeVorschau lage={einsatzLage} namen={(uid) => namen.get(uid)} />}
            {!amHandy && einsatzAn && <AktenTerminVorschau stand={terminStand} bereich="planung" />}
            {materialSichtbar && !(amHandy && (materialLage === null || (materialLage !== 'fehler' && materialLeer(materialLage)))) && <MaterialVorschau stand={materialLage} projectNumber={b.projectNumber} />}
            {rechnungenSichtbar && !(amHandy && (rechnungLage === null || (rechnungLage !== 'fehler' && rechnungLage.every((r) => r.paymentStatus === 'Storniert')))) && <RechnungenVorschau rechnungen={rechnungLage} projectNumber={b.projectNumber} onOeffnen={setOffeneRechnung} />}
            {/* Am Handy zuletzt (D2-I10): Material und Rechnungen stehen dort nur, wenn es welche gibt. */}
            {amHandy && nachrichtenAn && <BaustelleNachrichten projektId={b.id} />}
            {!amHandy && scheineSichtbar && <Card title="Jüngste Handwerksscheine" action={<AktenVerweis bereich="dokumente">Alle Scheine</AktenVerweis>}>
              {scheinStand.fehler ? <TeilFehler was="die Handwerksscheine" /> : scheinStand.scheine === null ? <SkeletonList rows={2} />
                : scheinStand.scheine.length === 0 ? <EmptyState>Zu dieser Baustelle gibt es noch keinen Handwerksschein.</EmptyState>
                : <List><ScheinZeilen scheine={scheinStand.scheine.slice(0, 3)} verrechnet={user && canInvoice(user.role) ? scheinStand.verrechnet : new Set()} offen={offenerSchein} onOeffnen={setOffenerSchein} /></List>}
            </Card>}
          </div> },
        ...(scheineKarte ? [{ id: 'dokumente', titel: 'Scheine', sprungziele: ['b-scheine'], inhalt: scheineKarte }] : []),
        { id: 'planung', titel: 'Termine', sprungziele: ['b-termine', 'b-einsaetze', 'b-team'], inhalt:
          termineKarte ? <div className="akten-spalte">{termineKarte}<EinsaetzeListe lage={einsatzLage} namen={(uid) => namen.get(uid)} grenze={EINSAETZE_JE_RICHTUNG} /></div>
            : <Card title="Termine"><p className="text-meta text-ink-muted">Die Einsatzplanung ist für diesen Betrieb nicht aktiviert.</p></Card> },
        { id: 'plaene', titel: 'Pläne', sprungziele: ['b-plaene'], inhalt: plaene },
      ]} />
      {darfAendern && entwurf && <AktenBearbeiten offen={bearbeitet} titel={nurTeam ? 'Team und Leitung ändern' : 'Baustelle bearbeiten'}
        geaendert={geaendert} speichert={speichert} onSchliessen={() => setBearbeitet(false)} onVerwerfen={verwerfen}>
        <StammdatenFormular nurTeam={nurTeam} liegenschaftenAn={liegenschaftenAn} entwurf={entwurf} setEntwurf={setEntwurf} users={users} namenDa={namenDa}
          geaendert={geaendert} speichert={speichert} fehler={speicherFehler} onSpeichern={() => void stammdatenSpeichern()}
          rueckfrage={<StandRueckfrage frage={standFrage} namen={BAUSTELLE_NAMEN} onEntscheiden={(ja) => {
            if (ja && standFrage) setEntwurf(uebernommen(entwurf, standFrage));
            setStandFrage(null);
          }} />}
          gesperrt={!!standFrage} onVerwerfen={verwerfen} angebote={angenommene} angeboteSichtbar={angeboteSichtbar} />
      </AktenBearbeiten>}

      {nachweisOffen && (
        <StundennachweisDialog
          offen
          onClose={() => setNachweisOffen(false)}
          nummern={[b.projectNumber]}
          bezug={['Baustelle:', `${b.projectNumber}${b.bezeichnung?.trim() ? ` · ${b.bezeichnung.trim()}` : ''}`]}
          angaben={[['Kunde:', b.customerName ?? ''], ['Anschrift:', b.address ?? '']]}
          dateiBezug={b.projectNumber}
        />
      )}
      {companyId && rechnungenSichtbar && (
        <AkteRechnungFenster
          inv={offeneRechnung && Array.isArray(rechnungLage) ? rechnungLage.find((r) => r.id === offeneRechnung) ?? null : null}
          companyId={companyId}
          company={company}
          onClose={() => setOffeneRechnung(null)}
        />
      )}
      {scheineSichtbar && <Suspense fallback={null}>
        <AkteScheinFenster schein={scheinStand.scheine?.find((s) => s.id === offenerSchein) ?? null}
          onClose={() => setOffenerSchein(null)} onNeuLaden={() => setVersuch((v) => v + 1)} />
      </Suspense>}
      <BaustelleAbschliessen
        projekt={abschliessen ? b : null}
        onClose={() => setAbschliessen(false)}
        onAbgeschlossen={() => setVersuch((v) => v + 1)}
      />
      <BaustelleLoeschen projekt={loeschen ? b : null} onClose={() => setLoeschen(false)}
        onAbschliessen={() => setAbschliessen(true)} onGeloescht={() => navigate('/admin-projects', { replace: true })} />

      <ConfirmDialog
        open={!!nummerFragen}
        title="Projektnummer ändern?"
        confirmLabel="Nummer ändern"
        confirmTone="primary"
        message={
          nummerFragen
            ? `Aus ${nummerFragen.alt} wird ${nummerFragen.neu}. Zeitbuchungen, Einsätze, Rüstlisten, Schein-Entwürfe, Anforderungen und Angebote wandern mit. Steht die Nummer schon auf einer Rechnung oder einem unterschriebenen Schein, bleibt sie.`
            : ''
        }
        onCancel={() => setNummerFragen(null)}
        onConfirm={() => {
          setNummerFragen(null);
          void stammdatenSpeichern(true);
        }}
      />

    </div>
  );
}

/** Der Wochentag zu einem Tag ('YYYY-MM-DD'), für den Zusatz im Schriftfeld. */
function wochentag(iso?: string | null): string | undefined {
  return iso ? tagLang(iso).split(', ')[0] : undefined;
}

/** Tage von a bis b, beide als 'YYYY-MM-DD'. */
function tageZwischen(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * DER LEISTUNGSZEITRAUM ALS MASSLINIE (Planlinie B2): Beginn bis geplantes
 * Ende, die Strecke bis heute. Liegt heute hinter dem Ende, läuft der
 * Überhang rot über die Marke — dieselbe Regel wie „Ende überschritten“
 * (`laeuft` = `endeVorbei`): eine abgeschlossene oder pausierte Baustelle
 * zählt nicht weiter, vorher wuchs ihr Überhang Tag für Tag.
 * Ohne beide Daten keine Linie.
 *
 * DIE DATEN STEHEN EINMAL (E99): Beginn und Ende stehen im Schriftfeld des
 * Kopfs; die Linie sagt, wie weit es ist („Tag 16 von 29“) und wann sie
 * endet. Vorher stand das Ende zweimal an derselben Linie
 * („03.08. bis 31.08.2026 · 29 Tage“ und „geplantes Ende 31.08.“).
 */
function Leistungszeitraum({ beginn, ende, heute, laeuft }: { beginn?: string | null; ende?: string | null; heute: string; laeuft: boolean }) {
  if (!beginn || !ende || ende < beginn) return null;
  const gesamt = tageZwischen(beginn, ende) + 1;
  const bisHeute = heute < beginn ? 0 : tageZwischen(beginn, heute) + 1;
  const ueber = laeuft ? Math.max(0, tageZwischen(ende, heute)) : 0;
  const kurz = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
  const tage = (n: number) => `${n} ${n === 1 ? 'Tag' : 'Tage'}`;
  const istText = heute < beginn ? `beginnt ${kurz(beginn)} · ${tage(gesamt)}`
    : bisHeute <= gesamt ? `Tag ${bisHeute} von ${gesamt}`
    : `${tage(gesamt)} geplant`;
  return (
    <MasslinieZeile name="Leistungszeitraum">
      <Masslinie
        ist={Math.min(bisHeute, gesamt + ueber)}
        soll={gesamt}
        istText={istText}
        sollText={ende === heute ? 'Ende heute' : `Ende ${kurz(ende)}`}
        ueberText={`+${tage(ueber)}`}
        name={`Leistungszeitraum ${fmtDatum(beginn)} bis ${fmtDatum(ende)}, ${gesamt} Tage${ueber > 0 ? `, Ende seit ${ueber} ${ueber === 1 ? 'Tag' : 'Tagen'} überschritten` : ''}`}
      />
    </MasslinieZeile>
  );
}

/**
 * Im Bearbeitungsfenster bleiben alle Felder offen. Die Orientierung kommt
 * aus den Überschriften; zusätzliche Aufklappzustände würden Felder verstecken.
 */
function Gruppe({ name, children }: { name: string; children: React.ReactNode }) {
  return <section className="akten-editor-gruppe" id={gruppenId(name)}><h3>{name}</h3>{children}</section>;
}
const gruppenId = (name: string) => `b-gruppe-${name.toLowerCase().replace(/ /g, '-')}`;

/**
 * DIE ABSCHNITTE DES LANGEN FORMULARS (D2-I13) — zwanzig Felder am Stück; am
 * Handy lag „Mannschaft“ vier Bildschirme tief. Gerollt wird im Fenster, ohne
 * die Adresse zu ändern: ein Anker schlösse die Akte dahinter an einen Reiter.
 */
function EditorSprung({ ziele }: { ziele: string[] }) {
  return (
    <nav className="editor-sprung" aria-label="Abschnitte">
      {ziele.map((z) => (
        <button key={z} type="button" className="sprung-link"
          onClick={() => document.getElementById(gruppenId(z))?.scrollIntoView({ block: 'start', behavior: bewegungReduziert() ? 'auto' : 'smooth' })}>
          {z}
        </button>
      ))}
    </nav>
  );
}

interface FormularProps {
  /** Liegenschaft und Top anbieten (M02c, Unterfähigkeit `kunden.liegenschaften`). */
  liegenschaftenAn: boolean;
  entwurf: BaustellenEntwurf;
  setEntwurf: (e: BaustellenEntwurf) => void;
  users: AppUser[];
  /** Nur der Abschnitt „Mannschaft“ — aus der Karte „Team und Leitung“. */
  nurTeam: boolean;
  namenDa: boolean;
  geaendert: boolean;
  speichert: boolean;
  fehler: string | null;
  onSpeichern: () => void;
  onVerwerfen: () => void;
  /** „Inzwischen geändert — übernehmen?“; bis zur Entscheidung ist das Speichern gesperrt (E-F14). */
  rueckfrage: ReactNode;
  gesperrt: boolean;
  /** Für den Hinweis, woher der Pauschalpreis kommt (M14) — die angenommenen, vollständig (A-4). */
  angebote: Quote[];
  angeboteSichtbar: boolean;
}

/**
 * Dieselben Stammdaten, bearbeitbar.
 *
 * DIE ANRUF- UND KARTENVERWEISE BLEIBEN — und stehen jetzt oben. Ein
 * Eingabefeld allein nähme der Akte genau das, wofür die Projektleitung sie
 * aufmacht: die Adresse antippen und hinfahren. Sie folgen dem, was gerade
 * im Feld steht.
 */
function StammdatenFormular({
  nurTeam, liegenschaftenAn, entwurf, setEntwurf, users, namenDa,
  geaendert, speichert, fehler, onSpeichern, onVerwerfen, rueckfrage, gesperrt, angebote, angeboteSichtbar,
}: FormularProps) {
  const setze = <F extends keyof BaustellenEntwurf>(feld: F, wert: BaustellenEntwurf[F]) =>
    setEntwurf({ ...entwurf, [feld]: wert });
  const companyId = useAuth().user?.companyId;
  /** Der Kunde der Baustelle — einzeln geholt, nicht der ganze Kundenstamm (Ladezeit, 19.10.2026). */
  const [kunde, setKunde] = useKunde(companyId, entwurf.customerId);
  const pauschal = entwurf.billingMode === 'Pauschal' || entwurf.billingMode === 'Einheitspreis';
  // A11: „Abgeschlossen“ steht nur zur Wahl, wenn sie es ist — zum Wiederöffnen.
  const istAbgeschlossen = entwurf.status === 'Abgeschlossen';

  const mannschaft = (
    <Gruppe name="Mannschaft">
      <TeamFelder idPrefix="akte" users={users} namenDa={namenDa} team={entwurf.assignedEmployees} leitung={entwurf.projectManagers}
        onTeam={(w) => setze('assignedEmployees', w)} onLeitung={(w) => setze('projectManagers', w)} />
    </Gruppe>
  );

  return (
    <>
      {nurTeam ? mannschaft : <div className="min-w-0">
        <EditorSprung ziele={['Kunde und Ort', 'Auftrag', 'Zeitraum', 'Mannschaft']} />
        {/* Anrufen und hinfahren, ohne erst aufzuklappen. */}
        <div className="akte-griffe">
          <AdresseLink adresse={entwurf.address} variante="knopf" />
          <TelefonLink nummer={entwurf.contactPhone} name={entwurf.contactName} variante="knopf" />
        </div>

        <Gruppe name="Kunde und Ort">
          {/*
            Kunde AUSWÄHLEN statt tippen: zwei Schreibweisen ergäben zwei Kunden,
            beide unvollständig. Der Name wandert als Kopie mit, weil die
            Baustellenlisten ihn zeigen, ohne den Kundenstamm zu laden.
          */}
          {companyId && (
            <KundenAuswahl
              companyId={companyId}
              id="b-kunde"
              pflicht
              value={entwurf.customerId}
              kunde={kunde}
              onChange={(id, gewaehlt) => {
                const vorher = kunde?.address;
                setKunde(gewaehlt);
                setEntwurf({
                  ...entwurf,
                  customerId: id,
                  customerName: gewaehlt?.name ?? entwurf.customerName,
                  // Der Kunde selbst ist kein abweichender Empfänger (E-B9).
                  rechnungAn: entwurf.rechnungAn === id ? '' : entwurf.rechnungAn,
                  // G5: die Anschrift des Kunden als Vorschlag — nur in ein leeres
                  // Feld oder statt des unveränderten Vorschlags des vorigen Kunden.
                  address: !entwurf.address || entwurf.address === vorher ? adresseVomKunden(gewaehlt) : entwurf.address,
                });
              }}
            />
          )}
          {companyId && (
            <AndererKunde art="rechnung" companyId={companyId} id="b-rechnung" label="Rechnung geht an" leer="den Kunden"
              zurueck="An den Kunden" nicht={entwurf.customerId} value={entwurf.rechnungAn} onChange={(id) => setze('rechnungAn', id)} />
          )}
          {liegenschaftenAn && companyId && (
            <LiegenschaftAuswahl
              companyId={companyId}
              idPrefix="b-liegenschaft"
              liegenschaftId={entwurf.liegenschaftId}
              topId={entwurf.topId}
              onChange={(w) => setEntwurf({ ...entwurf, liegenschaftId: w.liegenschaftId, topId: w.topId })}
            />
          )}
          <InputField
            id="b-bezeichnung" label="Bezeichnung (freiwillig)" placeholder="z. B. Bad 2. OG"
            maxLength={120} value={entwurf.bezeichnung}
            onChange={(e) => setze('bezeichnung', e.target.value)}
          />
          {/* Ausdrücklich die BAUSTELLENadresse: die Rechnungsadresse steht beim
              Kunden, und eine Hausverwaltung hat zwanzig Baustellen. */}
          <AdresseFeld
            id="b-adresse" label="Baustellenadresse" value={entwurf.address}
            vorschlag={kunde?.address}
            onChange={(t) => setze('address', t)}
          />
          {/* Der Monteur braucht vor Ort vor allem eine Telefonnummer. */}
          <FormGrid>
            <InputField
              id="b-ansprech" label="Ansprechpartner vor Ort" tastatur="person" value={entwurf.contactName}
              onChange={(e) => setze('contactName', e.target.value)}
            />
            <InputField
              id="b-telefon" label="Telefon vor Ort" type="tel" value={entwurf.contactPhone}
              onChange={(e) => setze('contactPhone', e.target.value)}
            />
            {/* A8: wie eilig und wann gewünscht — aus dem Eingang, hier änderbar. */}
            <SelectField
              id="b-dringlich" label="Dringlichkeit" value={entwurf.dringlichkeit}
              onChange={(e) => setze('dringlichkeit', e.target.value as BaustellenEntwurf['dringlichkeit'])}
            >
              <option value="">nicht angegeben</option>
              {EINGANG_DRINGLICHKEITEN.map((d) => <option key={d} value={d}>{DRINGLICHKEIT_TEXT[d]}</option>)}
            </SelectField>
            <InputField
              id="b-wunsch" label="Wunschtermin" type="date" value={entwurf.wunschtermin}
              onChange={(e) => setze('wunschtermin', e.target.value)}
            />
          </FormGrid>
        </Gruppe>
        {!entwurf.customerId && entwurf.customerName && (
          <div className="akte-hinweis">
            <p className="text-meta text-warning">
              Bisher als Text hinterlegt: „{entwurf.customerName}". Bitte den passenden Kunden
              wählen — oder in der{' '}
              <Link to="/customers" className="link-hinweis-weiter">Kundenverwaltung</Link>{' '}
              anlegen.
            </p>
          </div>
        )}

        <Gruppe name="Auftrag">
          <FormGrid>
            <InputField
              id="b-nummer" label="Projektnummer" pflicht value={entwurf.projectNumber}
              onChange={(e) => setze('projectNumber', e.target.value)}
            />
            <SelectField
              id="b-status" label="Status" value={entwurf.status}
              onChange={(e) => setze('status', e.target.value as Project['status'])}
            >
              <option>Aktiv</option>
              <option>Pausiert</option>
              {/* A11: abgeschlossen wird geführt (⋯ → Abschließen); hier nur, um wieder zu öffnen. */}
              {istAbgeschlossen && <option>Abgeschlossen</option>}
            </SelectField>
            {/*
              DIE ABRECHNUNGSART WAR NIRGENDS ÄNDERBAR. Der Handwerksschein liest
              sie (auf einer Regiebaustelle sind die bestätigten Stunden die
              Rechnungsgrundlage, auf einer Pauschalbaustelle belegt derselbe
              Schein nur, DASS gearbeitet wurde) — geschrieben wurde sie aber nur
              beim Umwandeln eines Angebots.
            */}
            <SelectField
              id="b-abrechnung" label="Abrechnung" value={entwurf.billingMode}
              onChange={(e) => setze('billingMode', e.target.value as BaustellenEntwurf['billingMode'])}
            >
              <option value="">— nicht festgelegt (gilt als Regie) —</option>
              {ABRECHNUNGSARTEN.map((a) => (
                <option key={a.wert} value={a.wert}>{a.text}</option>
              ))}
            </SelectField>
            <ZahlFeld
              id="b-budget" label="Stundenbudget (kalkuliert)"
              placeholder="z. B. 40" value={entwurf.estimatedHours}
              onChange={(t) => setze('estimatedHours', t)}
            />
          </FormGrid>
          <TextareaField
            id="b-beschreibung" label="Beschreibung / Auftragsumfang"
            value={entwurf.description}
            onChange={(e) => setze('description', e.target.value)}
          />
        </Gruppe>
        {pauschal && (
          <div className="akte-hinweis">
            <PauschalHinweis
              angebote={angebote}
              sichtbar={angeboteSichtbar}
              art={entwurf.billingMode as 'Pauschal' | 'Einheitspreis'}
            />
          </div>
        )}

        <Gruppe name="Zeitraum">
          <FormGrid>
            <InputField
              id="b-beginn" label="Beginn" type="date" value={entwurf.startDate}
              onChange={(e) => setze('startDate', e.target.value)}
            />
            <InputField
              id="b-ende" label="Ende (geplant)" type="date" value={entwurf.endDate}
              onChange={(e) => setze('endDate', e.target.value)}
            />
          </FormGrid>
        </Gruppe>
        <div className="akte-hinweis">
          <BetriebsurlaubHinweis companyId={companyId} von={entwurf.startDate} bis={entwurf.endDate} />
        </div>

        {mannschaft}
      </div>}

      {fehler && <p role="alert" className="mt-4 text-meta text-danger">{fehler}</p>}

      {/*
        DER BALKEN ERSCHEINT ERST BEI EINER ÄNDERUNG — als Aktionsleiste, wie
        am Buchungsformular: am Telefon klebt sie ÜBER der Reiterleiste, am
        Schreibtisch steht sie rechtsbündig unter den Daten. So ist
        „Speichern" nach einer Änderung zu erreichen, ohne ans Ende zu rollen.
      */}
      {rueckfrage}
      <Speicherleiste geaendert={geaendert} speichert={speichert} speichernGesperrt={gesperrt} onVerwerfen={onVerwerfen} onSpeichern={onSpeichern} />
    </>
  );
}

/**
 * WOHER DER PREIS EINER PAUSCHALBAUSTELLE KOMMT (Testbericht 30.09.2026, M14).
 *
 * Die Akte hat bewusst KEIN Preisfeld: eine Baustelle liest jeder im Betrieb,
 * auch der Monteur — ein Preis dort wäre für alle lesbar, während Angebote
 * Büro und Leitung vorbehalten sind. Der Preis steht im angenommenen Angebot;
 * ohne Angebot trägt ihn die Rechnung ein. Das sagt dieser Hinweis, statt die
 * Frage offen zu lassen.
 */
function PauschalHinweis({
  angebote,
  sichtbar,
  art,
  baustelleId,
}: {
  angebote: Quote[];
  sichtbar: boolean;
  art: 'Pauschal' | 'Einheitspreis';
  /** Wer Angebote anlegen darf, bekommt den Weg zum Angebot für diese Baustelle (A3). */
  baustelleId?: string;
}) {
  const angebot = sichtbar ? pauschalAngebot(angebote) : null;
  // A3: mit Nachträgen tragen mehrere Angebote die Baustelle — die Rechnung nimmt alle.
  const mehrere = sichtbar && angeboteDerBaustelle(angebote).length > 1;
  const text =
    art === 'Einheitspreis'
      ? angebot
        ? mehrere
          ? `Die Einheitspreise kommen aus den angenommenen Angeboten ${angebot.quoteNumber}. Die Rechnung übernimmt deren Positionen; die Mengen trägt man nach Aufmaß ein.`
          : `Die Einheitspreise kommen aus dem angenommenen Angebot ${angebot.quoteNumber}. Die Rechnung übernimmt dessen Positionen; die Mengen trägt man nach Aufmaß ein.`
        : sichtbar
          ? 'Einheitspreis ohne angenommenes Angebot: die Preise stehen noch nirgends. Die Rechnung setzt eine leere Zeile an — dort Positionen, Mengen nach Aufmaß und Preise eintragen. Oder ein Angebot zu dieser Baustelle anlegen und annehmen.'
          : 'Die Einheitspreise legt das angenommene Angebot fest; die Mengen kommen aus dem Aufmaß.'
      : angebot
        ? mehrere
          ? `Den Pauschalpreis legen die angenommenen Angebote ${angebot.quoteNumber} fest (${euro(angebot.totalNetto)} netto zusammen). Die Rechnung übernimmt deren Positionen.`
          : `Den Pauschalpreis legt das angenommene Angebot ${angebot.quoteNumber} fest (${euro(angebot.totalNetto)} netto). Die Rechnung übernimmt dessen Positionen.`
        : sichtbar
          ? 'Pauschal ohne angenommenes Angebot: der vereinbarte Preis steht noch nirgends. Die Rechnung setzt eine Zeile „Pauschale gemäß Vereinbarung“ mit € 0,00 an — dort den Betrag eintragen. Oder ein Angebot zu dieser Baustelle anlegen und annehmen, dann übernimmt die Rechnung dessen Positionen.'
          : 'Den Pauschalpreis legt das angenommene Angebot fest; ohne Angebot trägt ihn das Büro in der Rechnung ein.';
  return (
    <Hinweiszeile stufe={sichtbar && !angebot ? 'warn' : undefined}>
      <p>
        {text}
        {sichtbar && !angebot && baustelleId && (
          <>
            {' '}
            <Link to={`/quotes?baustelle=${baustelleId}`} className="link-hinweis-weiter">Angebot zu dieser Baustelle anlegen</Link>
          </>
        )}
      </p>
    </Hinweiszeile>
  );
}
