import { useEffect, useRef, useState } from 'react';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { canAccess, zusatzrechte } from '@/app/navigation';
import {
  listCustomersByIds,
  listProjectsForCustomer,
  zaehleProjekteDesKunden,
  listUnlinkedProjectsByName,
  assignProjectToCustomer,
} from '@/lib/db/customers';
import { listQuotesForCustomer } from '@/lib/db/quotes';
import { listInvoiceKoepfeForCustomer, zaehleRechnungenDesKunden } from '@/lib/db/invoices';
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
import type { Auftragseingang, Customer, Project, Quote, RechnungsKopf, Wartung } from '@/types';
import type { WithId } from '@/lib/db/core';
import Nachladen from '@/components/Nachladen';
import Card from '@/components/Card';
import AktenBereiche, { AktenAngaben, AktenAngabe, AktenVerweis } from '@/components/AktenBereiche';
import AktenKopf from '@/components/AktenKopf';
import LeerMitSchritt from './LeerMitSchritt';
import { naechsterSchritt, neuFuerMenue } from './neuFuer';
import AktenHandgriffe from './AktenHandgriffe';
import AktenTerminVorschau, { type AktenTerminStand } from '@/components/AktenTerminVorschau';
import Hinweiszeile from '@/components/Hinweiszeile';
import Angaben, { Nummer } from '@/components/Angaben';
import Button from '@/components/Button';
import { Warnung, Zustand } from '@/components/Badge';
import { Stempel } from '@/components/Planlinie';
import PageHeader from '@/components/PageHeader';
import { STAND as ANGEBOT_STAND } from '@/features/quotes/stand';
import StatusBadge from '@/components/StatusBadge';
import { AdresseLink, TelefonLink, MailLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import { baustelleInAuswahl } from '@/lib/baustellenTitel';
import { grundAus } from '@/lib/fehlerGrund';
import { RECHNUNGEN_JE_KUNDE } from '@/lib/listengrenzen';
import { menge } from '@/lib/menge';
import { datumAT } from '@/lib/datum';
import { euro } from '@/lib/betrag';
import Datenauskunft from '@/features/recht/Datenauskunft';
import { zeigtAuskunft } from '@/features/recht/auskunftDatei';
import { konditionenTexte } from '@/lib/kundenKonditionen';
import KundeBearbeiten from './KundeFormular';
import UidVies from './UidVies';
import AkteRechnungFenster from '@/features/invoices/AkteRechnungFenster';
import { zahlstand, zahlstandWort } from '@/features/invoices/zahlstand';
import { nochLeer } from '@/features/quotes/statusFrage';
import { AktenBelegZeile } from '@/features/projects/AkteUeberblick';
import Icon from '@/components/Icon';
import KundeOffen, { offeneBelege, type Teil } from './KundeOffen';
import KundenZusammenfuehren from './KundenZusammenfuehren';
import useUidVies from './useUidVies';
import { useKunde } from './useKundenFuer';
import { rechnungFuer } from './rechnungFuer';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import KundenLiegenschaften from '@/features/liegenschaften/KundenLiegenschaften';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import { baustellenKurz } from '@/features/invoices/sammelrechnung';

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
  const [rechnungen, setRechnungen] = useState<Teil<WithId<RechnungsKopf>[]>>(LAEDT);
  /** Wie viele es insgesamt sind — nur an der Grenze gefragt; darunter ist es die Länge der Liste. */
  const [rechnungenGesamt, setRechnungenGesamt] = useState<number | null>(null);
  /** Alle Rechnungen zeigen — sonst die jüngsten fünf; die Akte soll lesbar bleiben. */
  const [alleRechnungen, setAlleRechnungen] = useState(false);
  /** Die Rechnung im Fenster der Akte — als Kennung: nach dem Neuladen zeigt es den frischen Stand. */
  const [offeneRechnung, setOffeneRechnung] = useState<string | null>(null);
  const [wartungen, setWartungen] = useState<Teil<WithId<Wartung>[]>>(() => ausGemerkt(gemerkt, 'wartungen'));
  /** Seine Auftragseingänge (M02b), der jüngste zuerst. */
  const [eingaenge, setEingaenge] = useState<Teil<Auftragseingang[]>>(() => ausGemerkt(gemerkt, 'eingaenge'));
  const [zuordnenLaeuft, setZuordnenLaeuft] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);

  // Lesen zeigt den gespeicherten Stand; „Bearbeiten“ öffnet dasselbe Fenster wie das ⋯ der Kundenliste.
  const [bearbeitet, setBearbeitet] = useState(false);
  /** Der Stundennachweis über alle Baustellen des Kunden (F12). */
  const [nachweisOffen, setNachweisOffen] = useState(false);
  /** Mit einem doppelt angelegten Kunden zusammenführen (F9). */
  const [zusammenfuehrenOffen, setZusammenfuehrenOffen] = useState(false);
  const [terminStand, setTerminStand] = useState<AktenTerminStand>({ termine: null, fehler: false });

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
    setRechnungenGesamt(null);
    listInvoiceKoepfeForCustomer(companyId, id)
      .then((r) => {
        if (weg) return;
        setRechnungen({ zustand: 'bereit', daten: r });
        // Ohne die Zahl bleibt der Satz unter der Liste — er sagt, dass ältere fehlen.
        if (r.length >= RECHNUNGEN_JE_KUNDE) zaehleRechnungenDesKunden(id).then((n) => !weg && setRechnungenGesamt(n)).catch(() => undefined);
      })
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

  const neuFuer = user && !einblick ? neuFuerMenue(user.role, company?.modules, { kunde: k.id }, navigate, zusatzrechte(user, company)) : [];
  const { haupt, rest } = naechsterSchritt(neuFuer);
  const vies = (uidGeaendert: boolean) => <UidVies stand={uidPruefungStand} kunde={k} uidGeaendert={uidGeaendert} darfPruefen={!einblick} />;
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
                    <Angaben teile={[<Nummer>{p.projectNumber}</Nummer>, p.address ?? 'ohne Adresse']} />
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
        <LeerMitSchritt schritte={rest} schritt="Neue Wartung">Keine Wartungsvereinbarung.</LeerMitSchritt>
      ) : (
        <ul className="divide-y divide-line">
          {wartungen.daten.map((w) => {
            const u = beurteile(w, heute);
            return (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 text-fliess text-ink">
                  {w.anlage}
                  <span className="block text-meta text-ink-muted">
                    <Angaben teile={[<Nummer>{`alle ${w.intervallMonate} Monate`}</Nummer>, `Termin ${fmtDatum(w.faelligAm)}`]} />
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
                  {u.stand === 'ruht' ? 'Ruht' : u.text}
                </Zustand>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  ) : null;
  const rechnungKarte = rechnungenAn && darfRechnungen ? (
    <Card title="Rechnungen" id="k-rechnungen" className="kunde-belege" anzahl={zahlVon(rechnungen, RECHNUNGEN_JE_KUNDE) ?? rechnungenGesamt ?? undefined}>
      {/* Seit A10 hängen die Rechnungen nicht mehr an den geladenen Baustellen. */}
      {rechnungen.zustand === 'laedt' ? (
        <SkeletonList rows={1} />
      ) : rechnungen.zustand === 'fehler' ? (
        <TeilFehler was="die Rechnungen" onRetry={() => setVersuch((v) => v + 1)} />
      ) : rechnungen.daten.length === 0 ? (
        <EmptyState>Noch keine Rechnung.</EmptyState>
      ) : (
        <>
        {/* Dieselbe Belegzeile wie in Übersicht und Baustellenakte (E99, D2-A7) — die Art steht schon im Kartentitel. */}
        <ul className="akten-belege">
          {(alleRechnungen ? rechnungen.daten : rechnungen.daten.slice(0, RECHNUNGEN_KURZ)).map((r) => (
            <AktenBelegZeile key={r.id} datum={r.invoiceDate} nummer={r.invoiceNumber} zusatz={<Angaben teile={[<Nummer>{baustellenKurz(r)}</Nummer>, rechnungFuer(r, k.id)]} />}
              betrag={r.totalBrutto} einheit="brutto" onOeffnen={() => setOffeneRechnung(r.id)} offen={offeneRechnung === r.id}
              stand={<>
                <StatusBadge status={zahlstandWort(r, todayStr())} />
                {/* Angezahlt: wie viel noch fehlt — „Überfällig“ sagt es nicht. */}
                {zahlstand(r).bezahlt > 0 && zahlstand(r).rest > 0 && <span className="block">{euro(zahlstand(r).rest)} offen</span>}
              </>} />
          ))}
        </ul>
        {rechnungen.daten.length > RECHNUNGEN_KURZ && (
          <Button variant="ghost" className="mt-2" onClick={() => setAlleRechnungen((a) => !a)}>
            {alleRechnungen ? 'Nur die jüngsten zeigen' : rechnungen.daten.length < RECHNUNGEN_JE_KUNDE ? `Alle ${rechnungen.daten.length} zeigen` : 'Mehr zeigen'}
          </Button>
        )}
        {alleRechnungen && rechnungen.daten.length >= RECHNUNGEN_JE_KUNDE && (
          <p className="mt-2 text-meta text-ink-muted">Die jüngsten {RECHNUNGEN_JE_KUNDE} und alle offenen{rechnungenGesamt !== null && ` von insgesamt ${menge(rechnungenGesamt)}`} — ältere findet die Suche in den Rechnungen.</p>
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
        <LeerMitSchritt schritte={rest} schritt="Neuer Eingang">Noch kein Eingang.</LeerMitSchritt>
      ) : (
        <>
          <ul className="akten-belege">
            {eingaenge.daten.map((e) => {
              const z = zustandVon(e);
              return (
                <li key={e.id}>
                  <Link to={`/eingaenge/${e.id}`} className="akten-belegzeile">
                    <span className="akten-zeile-inhalt">
                      <strong className="truncate">{e.anliegen.trim().split('\n')[0] || kundeText(e)}</strong>{' '}
                      <span><Stempel>{e.nummer}</Stempel><span className="angaben-abstand"> </span>{wannText(e.eingegangenAm)}</span>
                    </span>
                    <span className="akten-belegstand"><Zustand stand={z.stand}>{z.text}</Zustand></span>
                    <span className="akten-belegbetrag" />
                    <Icon name="weiter" size={16} className="zeile-pfeil akten-belegpfeil" />
                  </Link>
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
    <Card title="Angebote" id="k-angebote" className="kunde-belege" anzahl={zahlVon(angebote, ANGEBOTE_HOECHSTENS)}>
      {angebote.zustand === 'laedt' ? (
        <SkeletonList rows={1} />
      ) : angebote.zustand === 'fehler' ? (
        <TeilFehler was="die Angebote" onRetry={() => setVersuch((v) => v + 1)} />
      ) : angebote.daten.length === 0 ? (
        <LeerMitSchritt schritte={rest} schritt="Neues Angebot">Noch kein Angebot.</LeerMitSchritt>
      ) : (
        <>
          <ul className="akten-belege">
            {angebote.daten.map((q) => (
              <AktenBelegZeile key={q.id} datum={q.quoteDate} nummer={q.quoteNumber} to={`/quotes/${q.id}`}
                betrag={nochLeer(q) ? null : q.totalNetto} einheit="netto" stand={<Zustand stand={ANGEBOT_STAND[q.status]}>{q.status}</Zustand>} />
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
            label: baustelleInAuswahl({ ...b, customerName: null, bezeichnung: [b.bezeichnung?.trim(), b.address].filter(Boolean).join(', ') }, true),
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

  // Unterwegs ist der Anruf der nächste Schritt; er steht gefüllt unter dem Titel, daneben kein zweiter gefüllter Knopf.
  const anrufZuerst = amHandy && !!k.contactPhone?.trim();
  const bearbeiten = { label: 'Bearbeiten', onSelect: () => setBearbeitet(true) };

  return (
    <div className="akten-seite akte-kunde">
      <AktenKopf title={k.name} zurueck="/customers" zurueckText="Zur Kundenliste" hilfeZu="Kundenakte"
        /* Die Kundennummer als Stempel neben dem Namen (Planlinie B10); der Zustand bleibt in der Zeile darunter. */
        stempel={k.kundennummer ? `Nr. ${k.kundennummer}` : undefined}
        meta={<span className="akten-identitaet">
          <Zustand stand={k.active === false ? 'storniert' : 'gut'}>{k.active === false ? 'Inaktiv' : 'Aktiv'}</Zustand></span>}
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
        {/* Zahl und Weg in einer Zeile (D2-T9): Titel, Satz und Verweis sagten dreimal „Wartungen“. */}
        {wartungAn && <Card title="Wartungen" className="akten-kontext-zeile" anzahl={wartungen.zustand === 'bereit' ? wartungen.daten.length : null}
          action={<AktenVerweis bereich="wartung">Öffnen<span className="sr-only">: Wartungen</span></AktenVerweis>}>
          {wartungen.zustand === 'fehler' ? <TeilFehler was="die Wartungen" onRetry={() => setVersuch((v) => v + 1)} /> : null}
        </Card>}
      </>} bereiche={[
        { id: 'uebersicht', titel: 'Übersicht', inhalt: <div className="akten-spalte">
          <KundeOffen kundeId={k.id} rechnungen={rechnungKarte && rechnungen} angebote={angebotKarte && angebote} wartungen={wartungAn ? wartungen : null}
            eingaenge={eingangKarte && eingaenge} eingaengeWeg={`/eingaenge?suche=${encodeURIComponent(k.name)}`}
            onRechnung={setOffeneRechnung} offen={offeneRechnung} onErneut={() => setVersuch((v) => v + 1)} />
          <Card title="Aktive Baustellen" action={<AktenVerweis bereich="baustellen">Alle Baustellen</AktenVerweis>}>
            {baustellen.zustand === 'laedt' ? <SkeletonList rows={2} /> : baustellen.zustand === 'fehler'
              ? <TeilFehler was="die Baustellen" onRetry={() => setVersuch((v) => v + 1)} />
              : baustellen.daten.filter((p) => p.status !== 'Abgeschlossen').length === 0 ? <EmptyState>Keine aktive Baustelle.</EmptyState>
              : <BaustellenZeilen daten={baustellen.daten.filter((p) => p.status !== 'Abgeschlossen').slice(0, 3)} sichtbar={baustellenSichtbar} />}
          </Card>
          {terminKarte && <AktenTerminVorschau stand={terminStand} bereich="wartung" />}
          {(rechnungKarte || angebotKarte) && <Card title="Jüngste Belege" className="kunde-belege" action={<AktenVerweis bereich="belege">Alle Belege</AktenVerweis>}>
            <BelegeVorschau kundeId={k.id} rechnungen={rechnungenAn && darfRechnungen ? rechnungen : null} angebote={angeboteAn && darfAngebote ? angebote : null} onRechnung={setOffeneRechnung} offen={offeneRechnung} />
          </Card>}
        </div> },
        { id: 'baustellen', titel: 'Baustellen', sprungziele: ['k-baustellen', ...(eingangKarte ? ['k-eingaenge'] : []), ...(liegenschaftKarte ? ['k-liegenschaften'] : [])],
          inhalt: eingangKarte || liegenschaftKarte ? <div className="akten-spalte">{baustellenKarte}{eingangKarte}{liegenschaftKarte}</div> : baustellenKarte },
        ...((rechnungKarte || angebotKarte) ? [{ id: 'belege', titel: 'Belege', sprungziele: ['k-rechnungen', 'k-angebote'], inhalt:
          <div className="akten-spalte">{rechnungKarte}{angebotKarte}</div> }] : []),
        ...((wartungKarte || termineSichtbar) ? [{ id: 'wartung', titel: wartungKarte && termineSichtbar ? 'Termine und Wartungen' : wartungKarte ? 'Wartungen' : 'Termine', sprungziele: ['k-wartungen', 'k-termine'], inhalt:
          <div className="akten-spalte">{terminKarte || (termineSichtbar && <Card title="Termine"><SkeletonList rows={2} /></Card>)}{wartungKarte}</div> }] : []),
        { id: 'daten', titel: 'Stammdaten', sprungziele: ['k-daten', 'k-auskunft'], inhalt: <div className="akten-spalte">{stammdaten}
          {!bearbeitet && (k.vatId?.trim() || k.kundenart === 'unternehmen') && <Card>{vies(false)}</Card>}{auskunft}</div> },
      ]} />
      {darfAendern && companyId && <KundeBearbeiten companyId={companyId} kunde={k} offen={bearbeitet}
        onSchliessen={() => setBearbeitet(false)}
        onStand={(neu) => setKunde({ zustand: 'bereit', daten: neu })}
        // Neu laden: der Name ist der Schlüssel, unter dem Angebote und namensgleiche Baustellen gesucht werden.
        onGespeichert={() => setVersuch((v) => v + 1)}
        uidPruefung={(geaendert) => (bearbeitet ? vies(geaendert) : null)} />}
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
function BelegeVorschau({ kundeId, rechnungen, angebote, onRechnung, offen: imFenster }: {
  kundeId: string;
  rechnungen: Teil<WithId<RechnungsKopf>[]> | null;
  angebote: Teil<WithId<Quote>[]> | null;
  /** Eine Rechnung öffnet sich im Fenster der Akte, ein Angebot in seiner eigenen Akte. */
  onRechnung: (id: string) => void;
  /** Die Rechnung, deren Fenster offen ist. */
  offen: string | null;
}) {
  // Was noch offen ist, steht schon oben (`KundeOffen`) — zweimal dieselbe Zeile auf einer Seite sagt nichts dazu.
  const { rechnungen: re, angebote: an } = offeneBelege(kundeId, rechnungen, angebote);
  const offen = new Set([...re.map((r) => `r-${r.id}`), ...an.map((q) => `a-${q.id}`)]);
  const zeilen: { key: string; nummer: string; datum: string; art: string; betrag: number | null; einheit: 'brutto' | 'netto'; stand: React.ReactNode; to?: string; oeffnen?: () => void }[] = [
    ...(rechnungen?.zustand === 'bereit' ? rechnungen.daten.map((r) => ({ key: `r-${r.id}`, nummer: r.invoiceNumber, datum: r.invoiceDate ?? '',
      art: ['Rechnung', rechnungFuer(r, kundeId)].filter(Boolean).join(' '), betrag: r.totalBrutto, einheit: 'brutto' as const, stand: <StatusBadge status={zahlstandWort(r, todayStr())} />, oeffnen: () => onRechnung(r.id) })) : []),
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
      stand={z.stand} betrag={z.betrag} einheit={z.einheit} to={z.to} onOeffnen={z.oeffnen} offen={z.key === `r-${imFenster}`} />)}</ul></>;
}

/** Die Stammdaten für alle, die sie nicht ändern dürfen. */
function StammdatenLesen({ k }: { k: Customer }) {
  const [zustellung] = useKunde(k.companyId, k.zustellungAn ?? '');
  return <><AktenAngaben>
    <AktenAngabe wort="Kundenart">{k.kundenart === 'unternehmen' ? 'Unternehmen' : k.kundenart === 'privat' ? 'Privatperson' : <Warnung>Kundenart prüfen</Warnung>}</AktenAngabe>
    <AktenAngabe wort="UID-Nummer">{k.vatId}</AktenAngabe>
    {k.zustellungAn && <AktenAngabe wort="Rechnungen gehen p. A. an" breit>
      <Link to={`/customers/${k.zustellungAn}`} className="link inline-flex min-h-touch items-center">{zustellung?.name ?? 'einen anderen Kunden'}</Link>
    </AktenAngabe>}
    {k.lieferantennummer && <AktenAngabe wort="Unsere Lieferantennummer">{k.lieferantennummer}</AktenAngabe>}
    {konditionenTexte(k).length > 0 && <AktenAngabe wort="Konditionen">{konditionenTexte(k).join(', ')}</AktenAngabe>}
  </AktenAngaben></>;
}
