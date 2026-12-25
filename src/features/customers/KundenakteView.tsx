import { useEffect, useRef, useState } from 'react';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { useUngespeichertWarnung } from '@/lib/ungespeichert';
import { canAccess, zusatzrechte } from '@/app/navigation';
import {
  listCustomersByIds,
  listProjectsForCustomer,
  zaehleProjekteDesKunden,
  listUnlinkedProjectsByName,
  assignProjectToCustomer,
  updateCustomer,
  type NewCustomer,
} from '@/lib/db/customers';
import { listQuotesForCustomer } from '@/lib/db/quotes';
import { listInvoicesForCustomer } from '@/lib/db/invoices';
import { listWartungenForCustomer } from '@/lib/db/wartungen';
import { listEingaengeDesKunden } from '@/lib/db/auftragseingaenge';
import { kundeText, zustandVon, wannText } from '@/features/auftragseingang/eingangText';
import { useModul } from '@/lib/useModule';
import { canEditTime, canInvoice, darfKundenPflegen, darfTermineSchreiben, isGF } from '@/lib/permissions';
import StundennachweisDialog from '@/features/accounting/StundennachweisDialog';
import TermineKarte from '@/features/termine/TermineKarte';
import { beurteile } from '@/features/maintenance/wartungsplan';
import { todayStr } from '@/lib/time';
import { useAmHandy } from '@/lib/breiten';
import type { Auftragseingang, Customer, Invoice, Project, Quote, Wartung } from '@/types';
import type { WithId } from '@/lib/db/core';
import Nachladen from '@/components/Nachladen';
import Card from '@/components/Card';
import Speicherleiste from '@/components/Speicherleiste';
import AktenBereiche, { AktenAngaben, AktenAngabe, AktenVerweis } from '@/components/AktenBereiche';
import AktenBearbeiten from '@/components/AktenBearbeiten';
import AktenKopf from '@/components/AktenKopf';
import { naechsterSchritt, neuFuerMenue } from './neuFuer';
import AktenHandgriffe from './AktenHandgriffe';
import AktenTerminVorschau, { type AktenTerminStand } from '@/components/AktenTerminVorschau';
import Hinweiszeile from '@/components/Hinweiszeile';
import { InputField, FormGrid } from '@/components/Field';
import Button from '@/components/Button';
import { Warnung, Zustand } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import { Hinweislinie } from '@/components/Planlinie';
import { STAND as ANGEBOT_STAND } from '@/features/quotes/stand';
import StatusBadge from '@/components/StatusBadge';
import { AdresseLink, TelefonLink, MailLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT } from '@/lib/datum';
import { euro } from '@/lib/betrag';
import Datenauskunft from '@/features/recht/Datenauskunft';
import { zeigtAuskunft } from '@/features/recht/auskunftDatei';
import AdressteileFelder from '@/components/AdressteileFelder';
import { adresseZeile, angabenZuPruefen, mailFehler } from '@/lib/adresse';
import ConfirmDialog from '@/components/ConfirmDialog';
import KundenartUidFelder from '@/components/KundenartUidFelder';
import { uidNormalisieren, uidSperrt } from '@/lib/uid';
import { konditionenFehler, konditionenTexte } from '@/lib/kundenKonditionen';
import { KUNDE_GRUPPEN, KUNDE_NAMEN, kundeAenderung, kundeAlsEntwurf } from './kundenEntwurf';
import { abgeglichenSpeichern, uebernommen, type StandFrage } from '@/lib/standabgleich';
import StandRueckfrage from '@/components/StandRueckfrage';
import KonditionenFelder from './KonditionenFelder';
import UidVies from './UidVies';
import AkteRechnungFenster from '@/features/invoices/AkteRechnungFenster';
import { zahlstand, zahlstandWort } from '@/features/invoices/zahlstand';
import { nochLeer } from '@/features/quotes/statusFrage';
import { AktenBelegZeile } from '@/features/projects/AkteUeberblick';
import Icon from '@/components/Icon';
import KundeOffen, { offeneBelege, type Teil } from './KundeOffen';
import KundenZusammenfuehren from './KundenZusammenfuehren';
import useUidVies from './useUidVies';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import KundenLiegenschaften from '@/features/liegenschaften/KundenLiegenschaften';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import Schalter from '@/components/Schalter';

/**
 * Die Akte eines Kunden — alles, was der Betrieb über ihn weiss.
 *
 * AUS DEM BETRIEB GEMELDET: „Man kann Kunden zwar eine Mail, Notiz, UID und
 * weiteres hinzufügen, diese Daten scheinen jedoch nirgendwo auf."
 *
 * Das stimmte. Das Formular nahm sieben Felder entgegen, die Liste zeigte
 * drei davon. E-Mail, UID-Nummer und Notiz wurden erfasst und danach nie
 * wieder gezeigt — der Betrieb pflegte Daten in ein Loch. Am teuersten war
 * die UID: sie gehört auf jede Rechnung an ein Unternehmen, und wer sie
 * nachsehen wollte, musste in die Bearbeitungsmaske.
 *
 * WARUM EINE EIGENE SEITE und nicht wieder ein Aufklappen in der Liste. Die
 * Historie hing bisher IN der Nebenzeile einer Listenzeile — ein Absatz, in
 * dem Blöcke stehen sollten, mit `span` gebaut, weil ein `p` keine `div`
 * verträgt. Um Stammdaten und Wartungen erweitert wäre daraus vollends eine
 * Ansicht in der Verkleidung einer Zeile. Und eine Seite hat eine Adresse:
 * von der Baustelle oder der Rechnung lässt sich später darauf verlinken,
 * auf ein Aufklappen nicht.
 */

const fmtDatum = (iso?: string) =>
  datumAT(iso) || '—';

/** Wie viele Rechnungen die Akte zuerst zeigt. */
const RECHNUNGEN_KURZ = 5;

/** So viele Eingänge zeigt die Akte — die jüngsten; alle stehen im Auftragseingang. */
const EINGAENGE_HOECHSTENS = 20;

/** So viele Angebote zeigt die Akte — die jüngsten; ältere findet die Suche der Angebotsliste. */
const ANGEBOTE_HOECHSTENS = 100;
/** Baustellen je Seite (A12) — wer mehr hat, lädt nach; die Zahl im Titel ist die gezählte. */
const BAUSTELLEN_JE_SEITE = 100;

/** Die Zahl im Kartenkopf — nur, wenn sie stimmt: geladen, nicht leer und nicht an der Grenze abgeschnitten. */
const zahlVon = (t: Teil<unknown[]>, grenze = Infinity) =>
  t.zustand === 'bereit' && t.daten.length > 0 && t.daten.length < grenze ? t.daten.length : undefined;

const LAEDT = { zustand: 'laedt' } as const;

/**
 * WAS DIE AKTE SICH MERKT (L8, 17.11.2026): Kopf und Bereiche, die beim
 * nächsten Besuch sofort dastehen und im Hintergrund frisch geholt werden.
 * Die Rechnungen nicht — dort wird mit Geld gehandelt, aus einem alten Stand
 * träfe es eine inzwischen bezahlte Rechnung (Regel aus Stand 16.3). Den Kopf
 * legt auch das Berühren der Zeile in der Kundenliste hier ab (L12).
 */
export interface KundenakteStand {
  kunde: WithId<Customer> | null;
  baustellen: WithId<Project>[];
  baustellenZahl: number | null;
  namensgleich: WithId<Project>[];
  angebote: WithId<Quote>[];
  wartungen: WithId<Wartung>[];
  eingaenge: Auftragseingang[];
}

/** Gemerkt heißt: bereit — mit diesem Stand. */
function ausGemerkt<T>(stand: Partial<KundenakteStand> | undefined, teil: keyof KundenakteStand): Teil<T> {
  return stand && teil in stand ? { zustand: 'bereit', daten: stand[teil] as T } : LAEDT;
}

export default function KundenakteView() {
  const { id } = useParams<{ id: string }>();
  const { user, company, einblick } = useAuth();
  const amHandy = useAmHandy();
  const navigate = useNavigate();
  const toast = useToast();
  const wartungAn = useModul('wartung');
  const angeboteAn = useModul('angebote');
  const rechnungenAn = useModul('rechnungen');
  const einsatzAn = useModul('einsatzplanung');

  const { anfang: gemerkt, merken } = useGemerkt<KundenakteStand>(user && id ? speicherSchluessel('kundenakte', user, id) : null);
  /** Was gemerkt dastand: der erste Lauf seines Ladens zeigt keinen Platzhalter. */
  const vorab = useRef(new Set(Object.keys(gemerkt ?? {})));
  const [kunde, setKunde] = useState<Teil<WithId<Customer> | null>>(() => ausGemerkt(gemerkt, 'kunde'));
  const [baustellen, setBaustellen] = useState<Teil<WithId<Project>[]>>(() => ausGemerkt(gemerkt, 'baustellen'));
  const [baustellenGrenze, setBaustellenGrenze] = useState(BAUSTELLEN_JE_SEITE);
  const [baustellenZahl, setBaustellenZahl] = useState<number | null>(() => gemerkt?.baustellenZahl ?? null);
  const [namensgleich, setNamensgleich] = useState<WithId<Project>[]>(() => gemerkt?.namensgleich ?? []);
  const [angebote, setAngebote] = useState<Teil<WithId<Quote>[]>>(() => ausGemerkt(gemerkt, 'angebote'));
  const [rechnungen, setRechnungen] = useState<Teil<WithId<Invoice>[]>>(LAEDT);
  /** Alle Rechnungen zeigen — sonst die jüngsten fünf; die Akte soll lesbar bleiben. */
  const [alleRechnungen, setAlleRechnungen] = useState(false);
  /** Die Rechnung im Fenster der Akte — als Kennung: nach dem Neuladen zeigt es den frischen Stand. */
  const [offeneRechnung, setOffeneRechnung] = useState<string | null>(null);
  const [wartungen, setWartungen] = useState<Teil<WithId<Wartung>[]>>(() => ausGemerkt(gemerkt, 'wartungen'));
  /** Seine Auftragseingänge (M02b), der jüngste zuerst. */
  const [eingaenge, setEingaenge] = useState<Teil<Auftragseingang[]>>(() => ausGemerkt(gemerkt, 'eingaenge'));
  const [zuordnenLaeuft, setZuordnenLaeuft] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);

  // Lesen zeigt den gespeicherten Stand. Erst „Bearbeiten“ öffnet den
  // vollständigen Entwurf; die bisherigen Speicherregeln bleiben dieselben.
  const [entwurf, setEntwurf] = useState<NewCustomer | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [bearbeitet, setBearbeitet] = useState(false);
  /** Der Stundennachweis über alle Baustellen des Kunden (F12). */
  const [nachweisOffen, setNachweisOffen] = useState(false);
  /** Mit einem doppelt angelegten Kunden zusammenführen (F9). */
  const [zusammenfuehrenOffen, setZusammenfuehrenOffen] = useState(false);
  const [terminStand, setTerminStand] = useState<AktenTerminStand>({ termine: null, fehler: false });
  const [speicherFehler, setSpeicherFehler] = useState<string | null>(null);
  /** Jemand hat dieselbe Angabe geändert, während hier bearbeitet wurde (E-F14). */
  const [standFrage, setStandFrage] = useState<StandFrage<NewCustomer> | null>(null);
  /** Die eigene Eingabe auf dem neuen Stand — der Wechsel des Stands darf sie nicht verwerfen. */
  const aufNeuemStand = useRef<NewCustomer | null>(null);
  /** Runde 6, M6: was an PLZ oder E-Mail nicht stimmt — die Rückfrage „Trotzdem speichern“. */
  const [angabenFrage, setAngabenFrage] = useState<string[] | null>(null);

  const companyId = user?.companyId;
  const darfAendern = user ? darfKundenPflegen(user) : false;
  // Eine Baustelle zuordnen ändert die BAUSTELLE — das bleibt bei der Leitung.
  const darfBaustellenZuordnen = user ? isGF(user.role) : false;
  /** Rechnungen liest nur, wer sie auch stellt — so steht es im Zeilenschutz. */
  const darfRechnungen = user ? canInvoice(user.role) : false;
  /*
    ANGEBOTE UND BAUSTELLEN NUR FÜR DIE, DIE SIE AUCH ÖFFNEN DÜRFEN — dieselbe
    Frage wie in `AngebotView`. Die Verwaltung liest per Zeilenschutz keine
    Angebote: die Karte zeigte ihr „Noch kein Angebot.", obwohl es welche
    gab. Und ein Link auf die Baustellenliste führte Verwaltung und
    Buchhaltung auf „Kein Zugriff" (Prüflauf 25.09.2026, P4-03).
  */
  const darfAngebote = user ? canAccess(user.role, '/quotes', company?.modules, zusatzrechte(user, company)) : false;
  const baustellenSichtbar = user ? canAccess(user.role, '/admin-projects', company?.modules) : false;
  // Der Auftragseingang (M02b): Rolle und Unterfähigkeit, dieselbe Frage wie die Navigation.
  const eingaengeSichtbar = user ? canAccess(user.role, '/eingaenge', company?.modules) : false;
  // Die Liegenschaften des Kunden (M02c): wer die Liste öffnen darf, sieht sie auch hier — Rolle und Unterfähigkeit.
  const liegenschaftenSichtbar = user ? canAccess(user.role, '/liegenschaften', company?.modules) : false;
  const heute = todayStr();

  useEffect(() => {
    if (!companyId || !id) return;
    let weg = false;
    if (!vorab.current.delete('kunde')) setKunde(LAEDT);
    void (async () => {
      try {
        const treffer = await listCustomersByIds(companyId, [id]);
        if (weg) return;
        const neu = treffer[0] ?? null;
        // Unverändert bleibt es derselbe Stand — ein offener Entwurf wird nicht neu gesetzt.
        setKunde((alt) => (alt.zustand === 'bereit' && JSON.stringify(alt.daten) === JSON.stringify(neu) ? alt : { zustand: 'bereit', daten: neu }));
        merken({ kunde: neu });
      } catch {
        if (!weg) setKunde({ zustand: 'fehler' });
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, id, versuch, merken]);

  /* Die Eingänge laden für sich — wie die übrigen Bereiche. */
  useEffect(() => {
    if (!companyId || !id || !eingaengeSichtbar) return;
    let weg = false;
    if (!vorab.current.delete('eingaenge')) setEingaenge(LAEDT);
    listEingaengeDesKunden(companyId, id, EINGAENGE_HOECHSTENS)
      .then((l) => {
        if (weg) return;
        setEingaenge({ zustand: 'bereit', daten: l });
        merken({ eingaenge: l });
      })
      .catch(() => !weg && setEingaenge({ zustand: 'fehler' }));
    return () => {
      weg = true;
    };
  }, [companyId, id, eingaengeSichtbar, versuch, merken]);

  /*
    Die drei Bereiche laden GETRENNT. Ein Ausfall bei den Angeboten darf die
    Stammdaten nicht mitreissen — die sind der Grund, warum jemand die Seite
    öffnet.
  */
  const kundeDaten = kunde.zustand === 'bereit' ? kunde.daten : null;
  const kundeName = kundeDaten?.name;
  const uidPruefungStand = useUidVies(kundeDaten);

  /*
    Der Entwurf folgt dem geladenen Kunden — aber NUR, wenn dieser sich
    wirklich geändert hat. Liefe er bei jedem Durchlauf mit, überschriebe
    jedes erneute Zeichnen die halb getippte Eingabe.
  */
  useEffect(() => {
    setEntwurf(kundeDaten ? aufNeuemStand.current ?? kundeAlsEntwurf(kundeDaten) : null);
    aufNeuemStand.current = null;
  }, [kundeDaten]);

  const geaendert =
    entwurf !== null && kundeDaten !== null && !gleich(entwurf, kundeAlsEntwurf(kundeDaten));
  // Wer mit ungespeicherten Änderungen weggeht, wird gefragt (Testbericht 30.09.2026, M1).
  const warnung = useUngespeichertWarnung(geaendert);

  async function stammdatenSpeichern(angabenBestaetigt = false): Promise<void> {
    if (!companyId || !id || !entwurf || !kundeDaten) return;
    if (!entwurf.name.trim()) {
      setSpeicherFehler('Ohne Namen geht es nicht — daran hängen Baustellen und Rechnungen.');
      return;
    }
    // Eine falsch geschriebene UID hält auf — nur wenn sie geändert wurde (M10).
    const uidFalsch = uidSperrt(entwurf.vatId, kundeDaten?.vatId);
    if (uidFalsch) {
      setSpeicherFehler(uidFalsch);
      return;
    }
    const konditionenFalsch = konditionenFehler(entwurf);
    if (konditionenFalsch) {
      setSpeicherFehler(konditionenFalsch);
      return;
    }
    // PLZ und E-Mail mit Rückfrage (Runde 6, M6) — nur, was sich geändert hat.
    if (!angabenBestaetigt) {
      const funde = angabenZuPruefen(entwurf, kundeDaten ?? undefined);
      if (funde.length > 0) {
        setAngabenFrage(funde);
        return;
      }
    }
    setSpeichert(true);
    setSpeicherFehler(null);
    try {
      const { ergebnis: nachgezogen = 0, ueberholt } = await abgeglichenSpeichern({
        daten: kundeDaten,
        entwurf,
        alsEntwurf: kundeAlsEntwurf,
        gruppen: KUNDE_GRUPPEN,
        laden: async () => (await listCustomersByIds(companyId, [id]))[0],
        schreiben: (eingabe, grundlage) =>
          updateCustomer(companyId, id, kundeAenderung(eingabe, kundeAlsEntwurf(grundlage)), grundlage.updatedAt),
      });
      if (ueberholt) {
        aufNeuemStand.current = ueberholt.entwurf;
        setKunde({ zustand: 'bereit', daten: ueberholt.daten });
        setStandFrage(ueberholt.frage);
        return;
      }
      /*
        WIE VIELE BAUSTELLEN MITGEWANDERT SIND, WIRD GESAGT. Der Kundenname
        steht als Kopie auf jeder Baustelle; ein Umbenennen zieht sie nach.
        Das lautlos zu tun hiesse, eine Änderung an fremden Datensätzen zu
        verschweigen — dieselbe Meldung gab schon die Kundenliste.
      */
      setBearbeitet(false);
      toast.success(
        nachgezogen > 0
          ? `Gespeichert, ${nachgezogen} ${nachgezogen === 1 ? 'Baustelle' : 'Baustellen'} nachgezogen`
          : 'Gespeichert',
      );
      // Neu laden: der Name ist der Schlüssel, unter dem Angebote und
      // namensgleiche Baustellen gesucht werden.
      setVersuch((v) => v + 1);
    } catch (err) {
      setSpeicherFehler(grundAus(err, 'Der Kunde konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  useEffect(() => {
    if (!companyId || !id || !kundeName) return;
    let weg = false;
    void (async () => {
      try {
        const [zugeordnet, offen, zahl] = await Promise.all([
          listProjectsForCustomer(companyId, id, baustellenGrenze),
          listUnlinkedProjectsByName(companyId, kundeName),
          // Scheitert nur das Zählen, steht die Zahl der geladenen.
          zaehleProjekteDesKunden(companyId, id).catch(() => null),
        ]);
        if (weg) return;
        setBaustellen({ zustand: 'bereit', daten: zugeordnet });
        setBaustellenZahl(zahl);
        setNamensgleich(offen);
        if (baustellenGrenze === BAUSTELLEN_JE_SEITE) merken({ baustellen: zugeordnet, baustellenZahl: zahl, namensgleich: offen });
      } catch {
        if (!weg) setBaustellen({ zustand: 'fehler' });
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, id, kundeName, versuch, baustellenGrenze, merken]);

  /*
    DIE ANGEBOTE HINGEN AM NAMEN UND MUSSTEN AN DER KENNUNG HÄNGEN.

    Hier stand `listQuotesForCustomer(companyId, kundeName)`. Die Abfrage
    filtert aber auf `customerId` — und `quotes.customer_id` ist eine `uuid`.
    Unter Postgres scheitert sie damit an jedem Kunden, und die Akte meldete
    „die Angebote konnte nicht geladen werden"; unter Firestore kam einfach
    nichts zurück, was wie „noch kein Angebot" aussah. Der Abschnitt hat also
    nie funktioniert, und der Umzug hat aus einer stillen Leere eine sichtbare
    Meldung gemacht — genau der Grund, aus dem eine verschluckte Antwort
    schlimmer ist als ein Fehler.

    Angebote tragen die Kennung (`QuotesView` setzt sie beim Anlegen aus dem
    gewählten Kunden), also wird danach gesucht.
  */
  useEffect(() => {
    if (!companyId || !id || !angeboteAn || !darfAngebote) return;
    let weg = false;
    listQuotesForCustomer(companyId, id, ANGEBOTE_HOECHSTENS)
      .then((q) => {
        if (weg) return;
        setAngebote({ zustand: 'bereit', daten: q });
        merken({ angebote: q });
      })
      .catch(() => !weg && setAngebote({ zustand: 'fehler' }));
    return () => {
      weg = true;
    };
  }, [companyId, id, angeboteAn, darfAngebote, versuch, merken]);

  /*
    DIE RECHNUNGEN DES KUNDEN — über die Kundenkennung und seine Baustellen,
    gesucht in der Datenbank (A10, `rechnungen_des_kunden`). Vorher gingen die
    Kennungen aller Baustellen als Liste in die Adresse; ab gut 220
    Baustellen lehnte das Gateway ab, und die Karte zeigte dauerhaft „konnte
    nicht geladen werden“. Sie wartet deshalb auch nicht mehr auf die
    Baustellen.
  */
  useEffect(() => {
    if (!companyId || !id || !rechnungenAn || !darfRechnungen) return;
    let weg = false;
    setRechnungen(LAEDT);
    listInvoicesForCustomer(companyId, id)
      .then((r) => !weg && setRechnungen({ zustand: 'bereit', daten: r }))
      .catch(() => !weg && setRechnungen({ zustand: 'fehler' }));
    return () => {
      weg = true;
    };
  }, [companyId, id, rechnungenAn, darfRechnungen, versuch]);

  useEffect(() => {
    if (!companyId || !id || !wartungAn) return;
    let weg = false;
    listWartungenForCustomer(companyId, id)
      .then((w) => {
        if (weg) return;
        setWartungen({ zustand: 'bereit', daten: w });
        merken({ wartungen: w });
      })
      .catch(() => !weg && setWartungen({ zustand: 'fehler' }));
    return () => {
      weg = true;
    };
  }, [companyId, id, wartungAn, versuch, merken]);

  if (!user) return null;

  const verwerfen = () => {
    if (kundeDaten) setEntwurf(kundeAlsEntwurf(kundeDaten));
    setSpeicherFehler(null);
    setStandFrage(null);
  };

  if (kunde.zustand === 'laedt') {
    return (
      <div className="space-y-6">
        <PageHeader title="Kundenakte" />
        <Card>
          <SkeletonList rows={3} />
        </Card>
      </div>
    );
  }

  if (kunde.zustand === 'fehler') {
    return (
      <div className="space-y-6">
        <PageHeader title="Kundenakte" />
        <ErrorState
          message="Der Kunde konnte nicht geladen werden."
          onRetry={() => setVersuch((v) => v + 1)}
        />
      </div>
    );
  }

  const k = kunde.daten;
  if (!k) {
    return (
      <div className="space-y-6">
        <PageHeader title="Kundenakte" />
        <Card>
          {/*
            „Nicht gefunden" ist etwas anderes als „nicht geladen". Wer einem
            alten Lesezeichen folgt, soll das erfahren und nicht auf einen
            Ladefehler schliessen.
          */}
          <EmptyState action={<Link to="/customers" className="link-weiter">Zur Kundenliste</Link>}>
            Diesen Kunden gibt es nicht (mehr).
          </EmptyState>
        </Card>
      </div>
    );
  }

  const vies = <UidVies stand={uidPruefungStand} kunde={k} uidGeaendert={!!entwurf && uidNormalisieren(entwurf.vatId) !== uidNormalisieren(k.vatId)} darfPruefen={!einblick} />;
  const stammdaten = <Card title="Kundendaten" id="k-daten">
    <StammdatenLesen k={k} />
    {/* Wer was wann an den Kundendaten geändert hat (M01b) — auf Klick. */}
    {companyId && verlaufSichtbar(user.role, 'kunde', !!einblick) && <ObjektVerlauf companyId={companyId} objektart="kunde" objektId={k.id} />}
  </Card>;
  const baustellenKarte = (
    <Card id="k-baustellen" title="Baustellen" anzahl={baustellen.zustand === 'bereit' ? baustellenZahl ?? baustellen.daten.length : null}>
      {baustellen.zustand === 'laedt' ? (
        <SkeletonList rows={2} />
      ) : baustellen.zustand === 'fehler' ? (
        <TeilFehler was="die Baustellen" onRetry={() => setVersuch((v) => v + 1)} />
      ) : baustellen.daten.length === 0 ? (
        <EmptyState>Noch keine Baustelle zugeordnet.</EmptyState>
      ) : (
        <>
          <BaustellenZeilen daten={baustellen.daten.slice().sort((a, b) => b.projectNumber.localeCompare(a.projectNumber))} sichtbar={baustellenSichtbar} />
          {/* A12: vorher endete die Liste still bei 300 — jetzt sagt sie es und lädt nach. */}
          <Nachladen
            geladen={baustellen.daten.length}
            grenze={baustellenGrenze}
            gesamt={baustellenZahl ?? undefined}
            einheit="Baustellen"
            onMehr={() => setBaustellenGrenze((g) => g + BAUSTELLEN_JE_SEITE)}
            sucheImBrowser={false}
          />
        </>
      )}

      {/*
        Baustellen, die den Namen tragen, aber auf keinen Kunden zeigen.
        Sie nur anzuzeigen wäre halb — der Knopf stellt die Verbindung her.
      */}
      {namensgleich.length > 0 && (
        <div className="mt-4">
          <Hinweiszeile stufe="warn">
            <p>
              <strong>{namensgleich.length}</strong>{' '}
              {namensgleich.length === 1
                ? 'Baustelle trägt diesen Namen, ist'
                : 'Baustellen tragen diesen Namen, sind'}{' '}
              aber keinem Kunden zugeordnet.
            </p>
            <ul className="mt-2 space-y-2">
              {namensgleich.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="truncate text-fliess text-ink">
                    {p.projectNumber} · {p.address ?? 'ohne Adresse'}
                  </span>
                  {darfBaustellenZuordnen && (
                    <Button
                      variant="secondary"
                      loading={zuordnenLaeuft === p.id}
                      onClick={async () => {
                        setZuordnenLaeuft(p.id);
                        try {
                          await assignProjectToCustomer(p.id, k.id, k.name);
                          toast.success('Baustelle zugeordnet');
                          setVersuch((v) => v + 1);
                        } catch (err) {
                          toast.error(grundAus(err, 'Die Zuordnung ist fehlgeschlagen.'));
                        } finally {
                          setZuordnenLaeuft(null);
                        }
                      }}
                    >
                      Zuordnen
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Hinweiszeile>
        </div>
      )}

      {darfBaustellenZuordnen &&
        baustellen.zustand === 'bereit' &&
        baustellen.daten.length === 0 &&
        namensgleich.length === 0 && (
          <p className="mt-2 text-meta text-ink-muted">
            Gesucht wurde nach exakt „{k.name}". Bei abweichender Schreibweise hilft
            „Bestehende Baustellen übernehmen“ in der Kundenliste.
          </p>
        )}
    </Card>
  );
  const wartungKarte = wartungAn ? (
    <Card title="Wartungen" id="k-wartungen" anzahl={zahlVon(wartungen)}>
      {wartungen.zustand === 'laedt' ? (
        <SkeletonList rows={1} />
      ) : wartungen.zustand === 'fehler' ? (
        <TeilFehler was="die Wartungen" onRetry={() => setVersuch((v) => v + 1)} />
      ) : wartungen.daten.length === 0 ? (
        <EmptyState>Keine Wartungsvereinbarung.</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {wartungen.daten.map((w) => {
            const u = beurteile(w, heute);
            return (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 text-fliess text-ink">
                  {w.anlage}
                  <span className="block text-meta text-ink-muted">
                    alle {w.intervallMonate} Monate · Termin {fmtDatum(w.faelligAm)}
                  </span>
                </span>
                <Zustand
                  stand={
                    u.stand === 'überfällig'
                      ? 'schlecht'
                      : u.stand === 'fällig'
                        ? 'achtung'
                        : u.stand === 'später'
                          ? 'geplant'
                          : u.stand === 'ruht'
                            ? 'storniert'
                            : 'offen'
                  }
                >
                  {u.stand === 'ruht' ? 'ruht' : u.text}
                </Zustand>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  ) : null;
  const rechnungKarte = rechnungenAn && darfRechnungen ? (
    <Card title="Rechnungen" id="k-rechnungen" anzahl={zahlVon(rechnungen)}>
      {/* Seit A10 hängen die Rechnungen nicht mehr an den geladenen Baustellen. */}
      {rechnungen.zustand === 'laedt' ? (
        <SkeletonList rows={1} />
      ) : rechnungen.zustand === 'fehler' ? (
        <TeilFehler was="die Rechnungen" onRetry={() => setVersuch((v) => v + 1)} />
      ) : rechnungen.daten.length === 0 ? (
        <EmptyState>Noch keine Rechnung.</EmptyState>
      ) : (
        <>
        <ul className="divide-y divide-line">
          {(alleRechnungen ? rechnungen.daten : rechnungen.daten.slice(0, RECHNUNGEN_KURZ)).map((r) => (
            <li key={r.id}>
              {/* Die ganze Zeile öffnet die Rechnung im Fenster der Akte (Auftrag 03.11.2026). */}
              <button
                type="button"
                className="flex min-h-touch w-full flex-wrap items-center justify-between gap-2 py-2 text-left"
                onClick={() => setOffeneRechnung(r.id)}
              >
              <span className="min-w-0 text-fliess">
                <span className="link">{r.invoiceNumber}</span>
                {/* Leerzeichen im Text (Runde 3, G4): sonst las sich
                    „RE-2026-150706.10.2026“ beim Kopieren und Vorlesen. */}
                {' '}
                <span className="ml-1 whitespace-nowrap text-meta text-ink-muted">
                  {fmtDatum(r.invoiceDate)} · <span className="nr">{r.projectNumber}</span>
                  {/* Angezahlt: wie viel noch fehlt — „Überfällig“ sagt es nicht. */}
                  {zahlstand(r).bezahlt > 0 && zahlstand(r).rest > 0 && <span className="ml-3">{euro(zahlstand(r).rest)} offen</span>}
                </span>
              </span>
              <span className="kunde-beleg-stand">
                <StatusBadge status={zahlstandWort(r, todayStr())} /> <span className="kunde-beleg-betrag">{euro(r.totalBrutto)} brutto</span>
              </span>
              </button>
            </li>
          ))}
        </ul>
        {rechnungen.daten.length > RECHNUNGEN_KURZ && (
          <Button variant="ghost" className="mt-2" onClick={() => setAlleRechnungen((a) => !a)}>
            {alleRechnungen ? 'Nur die jüngsten zeigen' : `Alle ${rechnungen.daten.length} zeigen`}
          </Button>
        )}
        </>
      )}
    </Card>
  ) : null;
  /*
    SEINE AUFTRAGSEINGÄNGE (M02b) — bei den Baustellen, denn daraus werden
    sie. Die jüngsten; wer alle sucht, findet sie im Auftragseingang über
    den Namen.
  */
  const eingangKarte = eingaengeSichtbar ? (
    <Card id="k-eingaenge" title="Auftragseingänge"
      action={<Link to={`/eingaenge?suche=${encodeURIComponent(k.name)}`} className="link-weiter">Im Auftragseingang</Link>}>
      {eingaenge.zustand === 'laedt' ? (
        <SkeletonList rows={1} />
      ) : eingaenge.zustand === 'fehler' ? (
        <TeilFehler was="die Eingänge" onRetry={() => setVersuch((v) => v + 1)} />
      ) : eingaenge.daten.length === 0 ? (
        <EmptyState>Noch kein Eingang.</EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {eingaenge.daten.map((e) => {
              const z = zustandVon(e);
              return (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                  <Link to={`/eingaenge/${e.id}`} className="link inline-flex min-h-touch min-w-0 items-center text-fliess">
                    <span className="truncate">{e.nummer} · {e.anliegen.trim().split('\n')[0] || kundeText(e)}</span>
                  </Link>
                  <span className="flex items-center gap-2 text-meta text-ink-muted">
                    {wannText(e.eingegangenAm)} <Zustand stand={z.stand}>{z.text}</Zustand>
                  </span>
                </li>
              );
            })}
          </ul>
          {eingaenge.daten.length >= EINGAENGE_HOECHSTENS && (
            <p className="mt-2 text-meta text-ink-muted">Die jüngsten {EINGAENGE_HOECHSTENS} — ältere im Auftragseingang.</p>
          )}
        </>
      )}
    </Card>
  ) : null;
  /* SEINE LIEGENSCHAFTEN (M02c) — bei den Baustellen: dort arbeitet der Betrieb für ihn. */
  const liegenschaftKarte = liegenschaftenSichtbar && companyId
    ? <KundenLiegenschaften companyId={companyId} customerId={k.id} />
    : null;
  const angebotKarte = angeboteAn && darfAngebote ? (
    <Card title="Angebote" id="k-angebote" anzahl={zahlVon(angebote, ANGEBOTE_HOECHSTENS)}>
      {angebote.zustand === 'laedt' ? (
        <SkeletonList rows={1} />
      ) : angebote.zustand === 'fehler' ? (
        <TeilFehler was="die Angebote" onRetry={() => setVersuch((v) => v + 1)} />
      ) : angebote.daten.length === 0 ? (
        <EmptyState>Noch kein Angebot.</EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {angebote.daten.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <Link
                  to={`/quotes/${q.id}`}
                  className="link inline-flex min-h-touch min-w-0 items-center text-fliess"
                >
                  <span className="truncate">{q.quoteNumber}</span>
                </Link>
                <span className="kunde-beleg-stand">
                  <Zustand stand={ANGEBOT_STAND[q.status]}>{q.status}</Zustand> <span className="kunde-beleg-betrag">{nochLeer(q) ? 'noch ohne Positionen' : `${euro(q.totalNetto)} netto`}</span>
                </span>
              </li>
            ))}
          </ul>
          {/* Die Grenze sagen, statt still bei hundert aufzuhören — wie bei den Eingängen. */}
          {angebote.daten.length >= ANGEBOTE_HOECHSTENS && (
            <p className="mt-2 text-meta text-ink-muted">Die jüngsten {ANGEBOTE_HOECHSTENS} — ältere findet die Suche in den Angeboten.</p>
          )}
        </>
      )}
    </Card>
  ) : null;
  /*
    TERMINE BEIM KUNDEN UND AUF SEINEN BAUSTELLEN (Plan 10.4) — hier legt
    die Verwaltung die Besichtigung an, bevor es eine Baustelle gibt. Nur
    für Leitung und Verwaltung: die Buchhaltung liest Termine nicht, die
    Karte zeigte ihr sonst „Keine Termine". Gewartet wird auf die
    Baustellen, damit deren Termine nicht einen Augenblick fehlen.
  */
  const termineSichtbar = einsatzAn && darfTermineSchreiben(user.role);
  const terminKarte = termineSichtbar && baustellen.zustand !== 'laedt' ? (
    <div id="k-termine">
      <TermineKarte
        titel="Termine"
        onStand={setTerminStand}
        vorgabe={{
          bezug: 'kunde',
          customerId: k.id,
          baustellen: (baustellen.zustand === 'bereit' ? baustellen.daten : []).map((b) => ({
            projectNumber: b.projectNumber,
            // Mit der Kurzbezeichnung (C3, E91): zwei Baustellen an derselben Adresse unterschied sonst nur die Nummer.
            label: [b.projectNumber, b.bezeichnung?.trim(), b.address].filter(Boolean).join(' · '),
          })),
        }}
      />
    </div>
  ) : null;
  const auskunft = zeigtAuskunft(user?.role, !!einblick) ? (
    <div id="k-auskunft">
      <Datenauskunft
        art="kunde"
        id={k.id}
        // Ging der Kunde ganz, gibt es diese Akte nicht mehr.
        onGeloescht={(ganz) => (ganz ? navigate('/customers') : setVersuch((v) => v + 1))}
      />
    </div>
  ) : null;

  const neuFuer = user && !einblick ? neuFuerMenue(user.role, company?.modules, { kunde: k.id }, navigate, zusatzrechte(user, company)) : [];
  const { haupt, rest } = naechsterSchritt(neuFuer);
  // Unterwegs ist der Anruf der nächste Schritt; er steht gefüllt unter dem Titel, daneben kein zweiter gefüllter Knopf.
  const anrufZuerst = amHandy && !!k.contactPhone?.trim();
  const bearbeiten = { label: 'Bearbeiten', onSelect: () => setBearbeitet(true) };

  return (
    <div className="akten-seite akte-kunde">
      {warnung}
      <AktenKopf title={k.name} zurueck="/customers" zurueckText="Zur Kundenliste"
        /* Die Kundennummer als Stempel neben dem Namen (Planlinie B10); der Zustand bleibt in der Zeile darunter. */
        stempel={k.kundennummer ? `Nr. ${k.kundennummer}` : undefined}
        meta={<span className="akten-identitaet">
          <Zustand stand={k.active === false ? 'storniert' : 'gut'}>{k.active === false ? 'inaktiv' : 'aktiv'}</Zustand></span>}
        kontakt={<AktenHandgriffe telefon={k.contactPhone} name={k.contactName} email={k.email} adresse={k.address} />}
        // Ohne nächsten Schritt (nur pflegen, nichts anlegen) bleibt „Bearbeiten“ die Hauptaktion — wie an der Baustellenakte.
        action={!anrufZuerst && (haupt ? <Button onClick={haupt.onSelect}>{haupt.label}</Button>
          : darfAendern && <Button onClick={bearbeiten.onSelect}>Bearbeiten</Button>)}
        zweit={darfAendern && (haupt || anrufZuerst) ? bearbeiten : null}
        /*
          EIN ⋯ FÜR SELTENES: „Neu für diesen Kunden“ (V3) — Neues beginnt hier,
          nicht in der Liste mit einer zweiten Kundensuche —, dazu der
          Stundennachweis über die Baustellen des Kunden (F12), erst wenn sie
          geladen sind und nur für die, die fremde Zeiten lesen.
        */
        ueber={`Kunde ${k.name}`}
        weitere={[
          ...(anrufZuerst ? neuFuer : rest),
          // Ansprechpartner, Notiz und Wartungen stehen am Handy unter der Akte — hier der Sprung dorthin.
          ...(amHandy ? [{ label: 'Kontaktdaten', href: '#kunde-kontext', onSelect: () => undefined }] : []),
          ...(user && canEditTime(user.role) && !einblick && baustellen.zustand === 'bereit' && baustellen.daten.length > 0
            ? [{ label: 'Stundennachweis', onSelect: () => setNachweisOffen(true) }] : []),
          // F9: eine Dublette mit Belegen — wer Kunden pflegt, führt sie hier zusammen.
          ...(darfAendern && !einblick
            ? [{ label: 'Mit anderem Kunden zusammenführen …', onSelect: () => setZusammenfuehrenOffen(true) }] : []),
        ]} />
      {zusammenfuehrenOffen && companyId && (
        <KundenZusammenfuehren
          companyId={companyId}
          kunde={k}
          onSchliessen={() => setZusammenfuehrenOffen(false)}
          onFertig={(bleibt, name) => {
            setZusammenfuehrenOffen(false);
            toast.success(`Kunden zusammengeführt: ${name}`);
            // Blieb der Kunde dieser Akte, lädt sie neu; sonst gibt es diese Akte nicht mehr.
            if (bleibt === k.id) setVersuch((n) => n + 1);
            else navigate(`/customers/${bleibt}`);
          }}
        />
      )}
      {nachweisOffen && baustellen.zustand === 'bereit' && (
        <StundennachweisDialog
          offen
          onClose={() => setNachweisOffen(false)}
          nummern={baustellen.daten.map((p) => p.projectNumber)}
          bezug={['Kunde:', k.name]}
          angaben={[['Anschrift:', k.address ?? '']]}
          dateiBezug={k.name}
        />
      )}
      <AktenBereiche kennung="kunde" kontext={<>
        <Card title="Kontakt"><AktenAngaben>
          <AktenAngabe wort="Ansprechpartner">{k.contactName}</AktenAngabe>
          <AktenAngabe wort="Telefon">{k.contactPhone?.trim() ? <TelefonLink nummer={k.contactPhone} name={k.contactName} /> : null}</AktenAngabe>
          <AktenAngabe wort="E-Mail">{k.email?.trim() ? <MailLink adresse={k.email} /> : null}</AktenAngabe>
        </AktenAngaben></Card>
        {/* Eine Beschriftung für eine Angabe (Runde 6, G19): darunter stand noch einmal „Rechnungsadresse“. */}
        <Card title="Rechnungsanschrift">{k.address?.trim() ? <p><AdresseLink adresse={k.address} /></p>
          : <p className="text-meta text-ink-muted">nicht hinterlegt</p>}</Card>
        {k.notes?.trim() && <Card title="Notiz"><p className="akten-notiz whitespace-pre-line">{k.notes}</p></Card>}
        {wartungAn && <Card title="Wartungen" action={<AktenVerweis bereich="wartung">Wartungen öffnen</AktenVerweis>}>
          {wartungen.zustand === 'laedt' ? <SkeletonList rows={1} /> : wartungen.zustand === 'fehler' ? <TeilFehler was="die Wartungen" onRetry={() => setVersuch((v) => v + 1)} />
            : <p className="text-meta text-ink-muted">{wartungen.daten.length} {wartungen.daten.length === 1 ? 'Wartungsvereinbarung' : 'Wartungsvereinbarungen'}</p>}
        </Card>}
      </>} bereiche={[
        { id: 'uebersicht', titel: 'Übersicht', inhalt: <div className="akten-spalte">
          <KundeOffen rechnungen={rechnungKarte && rechnungen} angebote={angebotKarte && angebote} wartungen={wartungAn ? wartungen : null}
            eingaenge={eingangKarte && eingaenge} eingaengeWeg={`/eingaenge?suche=${encodeURIComponent(k.name)}`}
            onRechnung={setOffeneRechnung} onErneut={() => setVersuch((v) => v + 1)} />
          <Card title="Aktive Baustellen" action={<AktenVerweis bereich="baustellen">Alle Baustellen</AktenVerweis>}>
            {baustellen.zustand === 'laedt' ? <SkeletonList rows={2} /> : baustellen.zustand === 'fehler'
              ? <TeilFehler was="die Baustellen" onRetry={() => setVersuch((v) => v + 1)} />
              : baustellen.daten.filter((p) => p.status !== 'Abgeschlossen').length === 0 ? <EmptyState>Keine aktive Baustelle.</EmptyState>
              : <BaustellenZeilen daten={baustellen.daten.filter((p) => p.status !== 'Abgeschlossen').slice(0, 3)} sichtbar={baustellenSichtbar} />}
          </Card>
          {terminKarte && <AktenTerminVorschau stand={terminStand} bereich="wartung" />}
          {(rechnungKarte || angebotKarte) && <Card title="Jüngste Belege" className="kunde-belege" action={<AktenVerweis bereich="belege">Alle Belege</AktenVerweis>}>
            <BelegeVorschau rechnungen={rechnungenAn && darfRechnungen ? rechnungen : null} angebote={angeboteAn && darfAngebote ? angebote : null} onRechnung={setOffeneRechnung} />
          </Card>}
        </div> },
        { id: 'baustellen', titel: 'Baustellen', sprungziele: ['k-baustellen', ...(eingangKarte ? ['k-eingaenge'] : []), ...(liegenschaftKarte ? ['k-liegenschaften'] : [])],
          inhalt: eingangKarte || liegenschaftKarte ? <div className="akten-spalte">{baustellenKarte}{eingangKarte}{liegenschaftKarte}</div> : baustellenKarte },
        ...((rechnungKarte || angebotKarte) ? [{ id: 'belege', titel: 'Belege', sprungziele: ['k-rechnungen', 'k-angebote'], inhalt:
          <div className="akten-spalte">{rechnungKarte}{angebotKarte}</div> }] : []),
        ...((wartungKarte || termineSichtbar) ? [{ id: 'wartung', titel: wartungKarte && termineSichtbar ? 'Termine und Wartungen' : wartungKarte ? 'Wartungen' : 'Termine', sprungziele: ['k-wartungen', 'k-termine'], inhalt:
          <div className="akten-spalte">{terminKarte || (termineSichtbar && <Card title="Termine"><SkeletonList rows={2} /></Card>)}{wartungKarte}</div> }] : []),
        { id: 'daten', titel: 'Stammdaten', sprungziele: ['k-daten', 'k-auskunft'], inhalt: <div className="akten-spalte">{stammdaten}
          {!bearbeitet && (k.vatId?.trim() || k.kundenart === 'unternehmen') && <Card>{vies}</Card>}{auskunft}</div> },
      ]} />
      {darfAendern && entwurf && <AktenBearbeiten offen={bearbeitet} titel="Kunde bearbeiten" geaendert={geaendert} speichert={speichert}
        onSchliessen={() => setBearbeitet(false)} onVerwerfen={verwerfen}>
        <StammdatenFormular entwurf={entwurf} setEntwurf={setEntwurf} geaendert={geaendert} speichert={speichert} fehler={speicherFehler}
          onSpeichern={() => void stammdatenSpeichern()} onVerwerfen={verwerfen} uidPruefung={bearbeitet ? vies : null}
          rueckfrage={<StandRueckfrage frage={standFrage} namen={KUNDE_NAMEN} onEntscheiden={(ja) => {
            if (ja && standFrage) setEntwurf(uebernommen(entwurf, standFrage));
            setStandFrage(null);
          }} />} gesperrt={!!standFrage} />
      </AktenBearbeiten>}
      <ConfirmDialog
        open={angabenFrage !== null}
        title="Angaben prüfen — trotzdem speichern?"
        message="Die Prüfung ist grob — wer es besser weiß, speichert trotzdem. Bis die Angaben berichtigt sind, steht der Kunde unter „Anschrift prüfen“."
        confirmLabel="Trotzdem speichern"
        confirmTone="primary"
        onCancel={() => setAngabenFrage(null)}
        onConfirm={async () => {
          setAngabenFrage(null);
          await stammdatenSpeichern(true);
        }}
      >
        <ul className="space-y-1 text-fliess text-ink">
          {(angabenFrage ?? []).map((f) => <li key={f}>{f}</li>)}
        </ul>
      </ConfirmDialog>
      {companyId && (
        <AkteRechnungFenster
          inv={offeneRechnung && rechnungen.zustand === 'bereit' ? rechnungen.daten.find((r) => r.id === offeneRechnung) ?? null : null}
          companyId={companyId}
          company={company}
          onClose={() => setOffeneRechnung(null)}
        />
      )}
    </div>
  );
}

function BaustellenZeilen({ daten, sichtbar }: { daten: WithId<Project>[]; sichtbar: boolean }) {
  return <ul className="akten-baustellen">{daten.map((p) => {
    const inhalt = <><span className="akten-zeile-nummer nr">{p.projectNumber}</span>
      <span className="akten-zeile-inhalt"><strong>{p.bezeichnung || p.address || 'ohne Adresse'}</strong>
        {p.bezeichnung && <span>{p.address || 'ohne Adresse'}</span>}</span>
      <StatusBadge status={p.status} />{sichtbar && <Icon name="weiter" size={16} className="zeile-pfeil" />}</>;
    return <li key={p.id}>{sichtbar ? <Link to={`/admin-projects/${p.id}`} className="akten-baustellenzeile min-h-touch">{inhalt}</Link>
      : <div className="akten-baustellenzeile min-h-touch">{inhalt}</div>}</li>;
  })}</ul>;
}

/** Beide Vorschauen lesen die bereits geladenen Bestände; Netto und Brutto bleiben ausdrücklich getrennt. */
function BelegeVorschau({ rechnungen, angebote, onRechnung }: {
  rechnungen: Teil<WithId<Invoice>[]> | null;
  angebote: Teil<WithId<Quote>[]> | null;
  /** Eine Rechnung öffnet sich im Fenster der Akte, ein Angebot in seiner eigenen Akte. */
  onRechnung: (id: string) => void;
}) {
  // Was noch offen ist, steht schon oben (`KundeOffen`) — zweimal dieselbe Zeile auf einer Seite sagt nichts dazu.
  const { rechnungen: re, angebote: an } = offeneBelege(rechnungen, angebote);
  const offen = new Set([...re.map((r) => `r-${r.id}`), ...an.map((q) => `a-${q.id}`)]);
  const zeilen: { key: string; nummer: string; datum: string; art: string; betrag: number | null; einheit: 'brutto' | 'netto'; stand: React.ReactNode; to?: string; oeffnen?: () => void }[] = [
    ...(rechnungen?.zustand === 'bereit' ? rechnungen.daten.map((r) => ({ key: `r-${r.id}`, nummer: r.invoiceNumber, datum: r.invoiceDate ?? '',
      art: 'Rechnung', betrag: r.totalBrutto, einheit: 'brutto' as const, stand: <StatusBadge status={zahlstandWort(r, todayStr())} />, oeffnen: () => onRechnung(r.id) })) : []),
    ...(angebote?.zustand === 'bereit' ? angebote.daten.map((q) => ({ key: `a-${q.id}`, nummer: q.quoteNumber, datum: q.quoteDate ?? '',
      art: 'Angebot', betrag: nochLeer(q) ? null : q.totalNetto, einheit: 'netto' as const, stand: <Zustand stand={ANGEBOT_STAND[q.status]}>{q.status}</Zustand>, to: `/quotes/${q.id}` })) : []),
  ].filter((z) => !offen.has(z.key)).sort((a, b) => b.datum.localeCompare(a.datum)).slice(0, 3);
  const laedt = rechnungen?.zustand === 'laedt' || angebote?.zustand === 'laedt';
  const fehler = rechnungen?.zustand === 'fehler' || angebote?.zustand === 'fehler';
  return <>{laedt && <SkeletonList rows={1} />}
    {rechnungen?.zustand === 'fehler' && <TeilFehler was="die Rechnungen" />}
    {angebote?.zustand === 'fehler' && <TeilFehler was="die Angebote" />}
    {!laedt && !fehler && zeilen.length === 0 && <EmptyState>{offen.size > 0 ? 'Keine erledigten Belege.' : 'Noch keine Belege.'}</EmptyState>}
    {/* Dieselbe Zeile wie in der Baustellenakte (E99), mit dem Pfeil am Ende. */}
    <ul className="akten-belege">{zeilen.map((z) => <AktenBelegZeile key={z.key} art={z.art} datum={z.datum} nummer={z.nummer}
      stand={z.stand} betrag={z.betrag} einheit={z.einheit} to={z.to} onOeffnen={z.oeffnen} />)}</ul></>;
}

/**
 * Hat sich wirklich etwas geändert?
 *
 * Feldweise und nicht über `JSON.stringify`: die Reihenfolge der Schlüssel
 * wäre dort Teil des Vergleichs, und ein Entwurf aus einer anderen Quelle
 * gälte als geändert, obwohl er dasselbe sagt. Der Speichern-Balken erschiene
 * dann, ohne dass jemand etwas getan hat.
 */
function gleich(a: NewCustomer, b: NewCustomer): boolean {
  return (Object.keys(a) as (keyof NewCustomer)[]).every((f) => a[f] === b[f]);
}

/** Im Bearbeitungsfenster sind die Gruppen ohne weiteren Klick offen. */
function Gruppe({ name, children }: { name: string; children: React.ReactNode }) {
  return <section className="akten-editor-gruppe"><h3>{name}</h3>{children}</section>;
}

/** Die Stammdaten für alle, die sie nicht ändern dürfen. */
function StammdatenLesen({ k }: { k: Customer }) {
  return <><AktenAngaben>
    <AktenAngabe wort="Kundenart">{k.kundenart === 'unternehmen' ? 'Unternehmen' : k.kundenart === 'privat' ? 'Privatperson' : <Warnung>Kundenart prüfen</Warnung>}</AktenAngabe>
    <AktenAngabe wort="UID-Nummer">{k.vatId}</AktenAngabe>
    {k.lieferantennummer && <AktenAngabe wort="Unsere Lieferantennummer">{k.lieferantennummer}</AktenAngabe>}
    {konditionenTexte(k).length > 0 && <AktenAngabe wort="Konditionen">{konditionenTexte(k).join(', ')}</AktenAngabe>}
  </AktenAngaben></>;
}

interface FormularProps {
  entwurf: NewCustomer;
  setEntwurf: (e: NewCustomer) => void;
  geaendert: boolean;
  speichert: boolean;
  fehler: string | null;
  onSpeichern: () => void;
  onVerwerfen: () => void;
  /** „Inzwischen geändert — übernehmen?“; bis zur Entscheidung ist das Speichern gesperrt (E-F14). */
  rueckfrage: React.ReactNode;
  gesperrt: boolean;
  uidPruefung?: React.ReactNode;
}

/**
 * Dieselben Stammdaten, bearbeitbar.
 *
 * DIE ANRUF- UND KARTENVERWEISE BLEIBEN — und stehen jetzt oben. Ein
 * Eingabefeld allein nähme der Akte genau das, wofür das Büro sie aufmacht:
 * die Nummer antippen und anrufen. Sie folgen dem, was gerade im Feld steht —
 * wer eine Nummer korrigiert, kann sie sofort wählen, ohne vorher zu
 * speichern.
 */
function StammdatenFormular({
  entwurf, setEntwurf, geaendert, speichert, fehler, onSpeichern, onVerwerfen, rueckfrage, gesperrt, uidPruefung,
}: FormularProps) {
  const setze = (feld: keyof NewCustomer, wert: string | boolean) =>
    setEntwurf({ ...entwurf, [feld]: wert });

  return (
    <>
      <div className="min-w-0">
        <div className="akte-griffe">
          <AdresseLink adresse={entwurf.address} variante="knopf" />
          <TelefonLink nummer={entwurf.contactPhone} name={entwurf.contactName} variante="knopf" />
          <MailLink adresse={entwurf.email} variante="knopf" />
        </div>
        <Gruppe name="Name und Anschrift">
          <InputField
            id="k-name" label="Name" pflicht value={entwurf.name}
            onChange={(e) => setze('name', e.target.value)}
          />
          <AdressteileFelder
            idPrefix="k-adresse"
            titel="Rechnungsanschrift"
            wert={entwurf}
            onChange={(teile) =>
              setEntwurf({ ...entwurf, ...teile, land: teile.land ?? 'AT', address: adresseZeile({ ...entwurf, ...teile }) })
            }
          />
          <InputField
            id="k-nummer" label="Kundennummer (freiwillig)" value={entwurf.kundennummer ?? ''}
            onChange={(e) => setze('kundennummer', e.target.value)}
          />
          <InputField
            id="k-lieferant" label="Unsere Lieferantennummer bei diesem Kunden (freiwillig)"
            placeholder="für die E-Rechnung, z. B. 50012345"
            value={entwurf.lieferantennummer ?? ''}
            onChange={(e) => setze('lieferantennummer', e.target.value)}
          />
        </Gruppe>
        <Gruppe name="Kontakt">
          <InputField
            id="k-ansprech" label="Ansprechpartner" value={entwurf.contactName ?? ''}
            onChange={(e) => setze('contactName', e.target.value)}
          />
          <FormGrid>
            <InputField
              id="k-telefon" label="Telefon" type="tel" value={entwurf.contactPhone ?? ''}
              onChange={(e) => setze('contactPhone', e.target.value)}
            />
            <InputField
              id="k-mail" label="E-Mail" type="email" value={entwurf.email ?? ''}
              aria-invalid={mailFehler(entwurf.email) ? true : undefined}
              onChange={(e) => setze('email', e.target.value)}
            />
          </FormGrid>
          {/* Die Warnung am Feld als Hinweislinie (Planlinie B8). */}
          {mailFehler(entwurf.email) && <Hinweislinie stufe="fehl">{mailFehler(entwurf.email)}</Hinweislinie>}
        </Gruppe>
        <Gruppe name="Kundenart und UID">
          <KundenartUidFelder
            idPrefix="k"
            kundenart={entwurf.kundenart}
            vatId={entwurf.vatId}
            onChange={({ kundenart, vatId }) => setEntwurf({ ...entwurf, kundenart: kundenart || null, vatId })}
          />
        </Gruppe>
        <Gruppe name="Zahlungsziel, Skonto, Nachlass">
          <KonditionenFelder idPrefix="k-kond" wert={entwurf} onChange={(neu) => setEntwurf({ ...entwurf, ...neu })} />
        </Gruppe>
      </div>

      {/* Notiz und Zustand stehen offen: sie sind kurz, und die Notiz ist das,
          was man vor dem Anruf wissen muss. */}
      <div className="flex flex-col gap-4 border-t border-line pt-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="k-notiz" className="text-meta font-normal text-ink">Notiz</label>
          <textarea
            id="k-notiz"
            rows={3}
            className="min-h-touch rounded border border-line bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-placeholder focus:border-brand-fixed"
            value={entwurf.notes ?? ''}
            onChange={(e) => setze('notes', e.target.value)}
          />
        </div>

        {/*
          DER ZUSTAND IST EIN KÄSTCHEN UND KEIN LÖSCHEN. Ein Kunde mit
          Baustellen und Rechnungen verschwindet nicht; er wird stillgelegt.
        */}
        <Schalter
          id="k-aktiv"
          label="Aktiv — erscheint in den Auswahlfeldern"
          an={entwurf.active !== false}
          onChange={(wert) => setze('active', wert)}
        />

      </div>
      {uidPruefung}
      {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}

        {/*
          DER BALKEN ERSCHEINT ERST BEI EINER ÄNDERUNG — als Aktionsleiste, wie
          am Buchungsformular: am Telefon klebt sie ÜBER der Reiterleiste, am
          Schreibtisch steht sie rechtsbündig unter dem Formular. So ist
          „Speichern" nach einer Änderung zu erreichen, ohne ans Ende zu rollen.
        */}
        {rueckfrage}
        <Speicherleiste geaendert={geaendert} speichert={speichert} speichernGesperrt={gesperrt} onVerwerfen={onVerwerfen} onSpeichern={onSpeichern} />
    </>
  );
}
