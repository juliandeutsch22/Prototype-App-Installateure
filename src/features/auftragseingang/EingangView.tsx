import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { postenNeuLaden } from '@/app/offenePosten';
import { canAccess, zusatzrechte } from '@/app/navigation';
import {
  eingangAblehnen,
  eingangAendern,
  eingangKundeAnlegen,
  eingangLoeschen,
  eingangTerminSetzen,
  eingangWiederOeffnen,
  eingangZuAngebot,
  eingangZuBaustelle,
  getEingang,
} from '@/lib/db/auftragseingaenge';
import { listProjectsByIds } from '@/lib/db/projects';
import { getQuote } from '@/lib/db/quotes';
import { getTermin } from '@/lib/db/termine';
import { listUsers } from '@/lib/db/users';
import { darfAngeboteSchreiben, darfEingangErfassen, darfEingangUmwandeln, darfKundenPflegen, darfTermineSchreiben } from '@/lib/permissions';
import { praefixeVon } from '@/lib/praefixe';
import { useModul } from '@/lib/useModule';
import { todayStr } from '@/lib/time';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import type { Abrechnungsart, AppUser, Auftragseingang, Customer, Termin } from '@/types';
import type { WithId } from '@/lib/db/core';
import PageHeader from '@/components/PageHeader';
import Card from '@/components/Card';
import Aktenspalten from '@/components/Aktenspalten';
import Angaben from '@/components/Angaben';
import { AdresseLink, MailLink, TelefonLink } from '@/components/Kontakt';
import Icon from '@/components/Icon';
import LotZeichnung, { type LotMotiv } from '@/components/LotZeichnung';
import Button from '@/components/Button';
import KnopfLink from '@/components/KnopfLink';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import RowMenu, { type RowMenuItem } from '@/components/RowMenu';
import Hinweiszeile from '@/components/Hinweiszeile';
import { TextareaField } from '@/components/Field';
import { LotVerlauf, type LotPunkt } from '@/components/LotBausteine';
import { Zustand } from '@/components/Badge';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, SkeletonList, TeilFehler } from '@/components/States';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import AbrechnungWahl from '@/features/quotes/AbrechnungWahl';
import TerminFormular from '@/features/termine/TerminFormular';
import { terminKopf, terminZeit } from '@/features/termine/terminText';
import { ZIEL } from '@/features/dashboard/start/ziele';
import EingangFormular from './EingangFormular';
import { liegenschaftZeile } from '@/features/liegenschaften/liegenschaftText';
import { gleichnamigeKunden, rueckfrageText } from '@/features/customers/gleichnamig';
import {
  DRINGLICHKEIT_TEXT,
  QUELLE_TEXT,
  besichtigungNotiz,
  kundeText,
  wannText,
  zustandVon,
} from './eingangText';

type Teil<T> = { zustand: 'laedt' } | { zustand: 'fehler' } | { zustand: 'bereit'; daten: T };
/** Das Innere eines Wegs: Zeichnung, Handlung und ein Satz — der Knopf selbst heißt nur nach der Handlung, der Satz ist seine Beschreibung. */
function WegInhalt({ motiv, name, unter }: { motiv: LotMotiv; name: string; unter: string }) {
  return (
    <>
      <span className="eingang-weg-bild"><LotZeichnung motiv={motiv} art="hinweis" /></span>
      <span className="eingang-weg-text">
        <span className="eingang-weg-name">{name}</span>
        <span id={`eingang-weg-${motiv}`} className="eingang-weg-unter">{unter}</span>
      </span>
      <Icon name="weiter" size={16} className="zeile-pfeil" />
    </>
  );
}

const LAEDT = { zustand: 'laedt' } as const;

/** Wohin der Eingang führte — Baustelle oder Angebot, mit Nummer, soweit lesbar. */
interface Ziel {
  art: 'baustelle' | 'angebot';
  id: string;
  /** `null`: das Ziel gibt es, aber diese Rolle liest es nicht (Angebote: nur Führung und Buchhaltung). */
  nummer: string | null;
  /**
   * Das Angebot ist verworfen und liegt im Papierkorb (Befund 09.11.2026) —
   * dann lässt sich der Eingang wieder öffnen. Nur erkennbar, wer Angebote
   * liest; für die übrigen bleibt es „ein Angebot“.
   */
  imPapierkorb: boolean;
}

/**
 * EIN EINGANG AUF SEINER SEITE (M02b) — mit Adresse, damit Baustelle, Angebot
 * und Kunde darauf verweisen können.
 *
 * OFFEN FRAGT DIE SEITE „WAS SOLL DARAUS WERDEN?“ (V11, 24.12.2026) und legt
 * die Wege nebeneinander: Baustelle, Angebot, Besichtigung, darunter das
 * Ablehnen. Vorher stand die Baustelle als gefüllter Knopf im Kopf und der
 * Rest im „⋯“ — das sah nach einer Vorgabe aus, wo eine Wahl ist. Sonst ist
 * der nächste Schritt die Hauptaktion: abgelehnt „Wieder öffnen“, übernommen
 * der Weg zur Baustelle bzw. zum Angebot. Was seltener ist — Kunde anlegen,
 * bearbeiten, löschen — liegt im „⋯“ des Seitenkopfs. Was die Rolle nicht
 * darf, steht nicht da; die Grenze ziehen die Funktionen der Datenbank.
 */
export default function EingangView() {
  const { id } = useParams<{ id: string }>();
  const { user, company, einblick } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const angeboteAn = useModul('angebote');
  const einsatzAn = useModul('einsatzplanung');
  const liegenschaftenAn = useModul('kunden.liegenschaften');

  const [eingang, setEingang] = useState<Teil<Auftragseingang | null>>(LAEDT);
  const [ziel, setZiel] = useState<Teil<Ziel | null>>(LAEDT);
  const [termin, setTermin] = useState<Termin | null>(null);
  const [versuch, setVersuch] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [frage, setFrage] = useState<'baustelle' | 'angebot' | 'ablehnen' | 'loeschen' | null>(null);
  /** Gleichnamige Kunden vor einem Weg, der aus dem neuen Kunden einen Kunden macht — und welcher Weg es war. */
  const [dublette, setDublette] = useState<{ aktion: 'kunde' | 'baustelle' | 'angebot'; gleiche: WithId<Customer>[] } | null>(null);
  const [abrechnung, setAbrechnung] = useState<Abrechnungsart>('Regie');
  const [grund, setGrund] = useState('');
  /** Das Fenster „Eingang bearbeiten“ — es lebt je Öffnen (`nr`) und zeigt so immer den gespeicherten Stand. */
  const [bearbeiten, setBearbeiten] = useState({ nr: 0, offen: false });
  const [besichtigung, setBesichtigung] = useState(false);
  const [personen, setPersonen] = useState<AppUser[]>([]);

  const companyId = user?.companyId;

  useEffect(() => {
    if (!companyId || !id) return;
    let weg = false;
    setEingang(LAEDT);
    getEingang(companyId, id)
      .then((e) => { if (!weg) setEingang({ zustand: 'bereit', daten: e }); })
      .catch(() => { if (!weg) setEingang({ zustand: 'fehler' }); });
    return () => { weg = true; };
  }, [companyId, id, versuch]);

  /*
    WOHIN ER FÜHRTE, LÄDT FÜR SICH: scheitert es, fehlt nur der Verweis; der
    Eingang bleibt lesbar. Ein Angebot liest nur, wer Angebote liest — für
    die Verwaltung steht dann „Angebot“ ohne Nummer.
  */
  const e = eingang.zustand === 'bereit' ? eingang.daten : null;
  const projectId = e?.projectId ?? null;
  const quoteId = e?.quoteId ?? null;
  const terminId = e?.terminId ?? null;
  useEffect(() => {
    if (!companyId || eingang.zustand !== 'bereit') return;
    let weg = false;
    setZiel(LAEDT);
    void (async () => {
      try {
        let z: Ziel | null = null;
        if (projectId) {
          const [p] = await listProjectsByIds(companyId, [projectId]);
          z = { art: 'baustelle', id: projectId, nummer: p?.projectNumber ?? null, imPapierkorb: false };
        } else if (quoteId) {
          const q = await getQuote(companyId, quoteId).catch(() => null);
          z = { art: 'angebot', id: quoteId, nummer: q?.quoteNumber ?? null, imPapierkorb: q?.status === 'Verworfen' };
        }
        const t = terminId ? await getTermin(companyId, terminId).catch(() => null) : null;
        if (!weg) {
          setZiel({ zustand: 'bereit', daten: z });
          setTermin(t);
        }
      } catch {
        if (!weg) setZiel({ zustand: 'fehler' });
      }
    })();
    return () => { weg = true; };
  }, [companyId, eingang.zustand, projectId, quoteId, terminId]);

  // Die Belegschaft erst, wenn jemand eine Besichtigung vereinbart (Teilnehmer).
  useEffect(() => {
    if (!besichtigung || !companyId) return;
    let weg = false;
    listUsers(companyId).then((l) => { if (!weg) setPersonen(l); }).catch(() => undefined);
    return () => { weg = true; };
  }, [besichtigung, companyId]);

  if (!user || !companyId) return null;
  const zurueck = { to: '/eingaenge', text: 'Zum Auftragseingang' };

  if (eingang.zustand === 'laedt') {
    return (
      <div className="space-y-6">
        <PageHeader title="Eingang" zurueck={zurueck} />
        <SkeletonList rows={4} />
      </div>
    );
  }
  if (eingang.zustand === 'fehler') {
    return (
      <div className="space-y-6">
        <PageHeader title="Eingang" zurueck={zurueck} />
        <ErrorState message="Der Eingang konnte nicht geladen werden." onRetry={() => setVersuch((v) => v + 1)} />
      </div>
    );
  }
  if (!e) {
    return (
      <div className="space-y-6">
        <PageHeader title="Eingang" zurueck={zurueck} />
        <Card>
          <EmptyState titel="Nicht gefunden">Diesen Eingang gibt es nicht (mehr).</EmptyState>
        </Card>
      </div>
    );
  }

  // Im Supporteinblick nur lesen: die Datenbank lässt ihn hier nichts schreiben.
  const buero = darfEingangErfassen(user.role) && !einblick;
  const fuehrung = darfEingangUmwandeln(user.role) && !einblick;
  const offen = e.stand === 'offen';
  // A-13: ein Angebot legt an, wer Angebote schreibt — die Baustelle bleibt bei der Führung.
  const angebotWeg = offen && angeboteAn && darfAngeboteSchreiben(user) && !einblick;
  const neuerKunde = !e.customerId && !!e.neukundeName;
  const ohneKunde = !e.customerId && !e.neukundeName;
  const kundePflegen = darfKundenPflegen(user);
  // Aus den Angaben zum neuen Kunden wird beim Übernehmen ein Kunde — ohne „Kunden pflegen“ wiese die Datenbank ab.
  const kundeFehlt = neuerKunde && !kundePflegen;
  const zielDa = ziel.zustand === 'bereit' ? ziel.daten : null;
  const zielWeg = e.stand === 'uebernommen' && !e.projectId && !e.quoteId;
  // Wie ein gelöschtes Angebot: aus dem Papierkorb heraus lässt sich der Eingang wieder öffnen (Befund 09.11.2026).
  const imPapierkorb = e.stand === 'uebernommen' && !e.projectId && zielDa?.art === 'angebot' && zielDa.imPapierkorb;
  const besichtigungMoeglich = offen && buero && einsatzAn && darfTermineSchreiben(user.role) && !e.terminId;
  /*
    A12: Ablehnen und Löschen nehmen eine kommende Besichtigung mit — vorher
    stand sie weiter im Plan der eingeteilten Person. Die Rückfrage sagt es.
  */
  const besichtigungGehtMit = termin && termin.datum >= todayStr()
    ? ` Die Besichtigung am ${datumAT(termin.datum)} wird aus dem Einsatzplan genommen.`
    : '';
  const z = zustandVon(e);

  const neuLaden = () => setVersuch((v) => v + 1);
  const bearbeitenOeffnen = () => setBearbeiten((b) => ({ nr: b.nr + 1, offen: true }));

  async function schritt(lauf: () => Promise<void>) {
    setBusy(true);
    setFehler(null);
    try {
      await lauf();
    } catch (err) {
      setFehler(grundAus(err, 'Das ging gerade nicht.'));
    } finally {
      setBusy(false);
    }
  }

  const kundeAnlegen = () => schritt(async () => {
    await eingangKundeAnlegen(e.id);
    toast.success(`Kunde ${e.neukundeName ?? ''} angelegt`.trim());
    neuLaden();
  });

  /** Der Weg selbst — ohne Rückfrage, oder nachdem sie beantwortet ist. */
  function weiter(aktion: 'kunde' | 'baustelle' | 'angebot') {
    if (aktion === 'kunde') void kundeAnlegen();
    else {
      if (aktion === 'baustelle') setAbrechnung('Regie');
      setFrage(aktion);
    }
  }

  /*
    GLEICHER NAME — DIESELBE RÜCKFRAGE WIE IN DER KUNDENLISTE (M11). Jeder
    Weg, der aus den Angaben zum neuen Kunden einen Kunden macht („Kunde
    anlegen“, Baustelle, Angebot), fragt vorher den Server, ob es den Namen
    schon gibt. Dann: einen der vorhandenen übernehmen — der Eingang zeigt
    danach auf ihn, die Angaben zum neuen Kunden sind leer — oder trotzdem
    anlegen.
  */
  const mitPruefung = (aktion: 'kunde' | 'baustelle' | 'angebot') => schritt(async () => {
    if (!neuerKunde || !e.neukundeName) {
      weiter(aktion);
      return;
    }
    const gleiche = await gleichnamigeKunden(companyId, e.neukundeName);
    if (gleiche.length === 0) weiter(aktion);
    else setDublette({ aktion, gleiche });
  });

  /** Statt einen zweiten anzulegen: den vorhandenen Kunden übernehmen (über den gewöhnlichen Ändern-Weg). */
  const eingangId = e.id;
  const eingangNummer = e.nummer;
  const firmaId = companyId;
  async function uebernehmen(k: WithId<Customer>, aktion: 'kunde' | 'baustelle' | 'angebot') {
    await eingangAendern(eingangId, {
      customerId: k.id,
      neukundeName: null, neukundeStrasse: null, neukundePlz: null, neukundeOrt: null,
      neukundeTelefon: null, neukundeEmail: null,
    });
    setDublette(null);
    toast.success(`Der Eingang ${eingangNummer} gehört jetzt zu ${k.name}`);
    const frisch = await getEingang(firmaId, eingangId);
    setEingang({ zustand: 'bereit', daten: frisch });
    if (aktion !== 'kunde') weiter(aktion);
  }

  // Die Wege aus dem offenen Eingang — nur, was Rolle und Module erlauben.
  const besichtigen = besichtigungMoeglich && !!e.customerId;
  const wege = (offen && fuehrung) || angebotWeg || besichtigen;
  const ablehnen = () => { setGrund(''); setFrage('ablehnen'); };

  const menue: RowMenuItem[] = [];
  if (offen && buero && neuerKunde && kundePflegen) menue.push({ label: 'Kunde anlegen', onSelect: () => void mitPruefung('kunde') });
  if (offen && fuehrung) menue.push({ label: 'Bearbeiten', onSelect: () => bearbeitenOeffnen() });
  // Ohne einen Weg daneben (etwa die Buchhaltung) bleibt das Ablehnen im Menü.
  if (offen && buero && !wege) menue.push({ label: 'Ablehnen', onSelect: ablehnen });
  if ((offen || e.stand === 'abgelehnt') && fuehrung) menue.push({ label: 'Löschen', danger: true, onSelect: () => setFrage('loeschen') });

  const hauptaktion = (() => {
    if (offen && fuehrung) return undefined;
    if (offen && buero) return <Button onClick={() => bearbeitenOeffnen()}>Bearbeiten</Button>;
    if ((e.stand === 'abgelehnt' || zielWeg || imPapierkorb) && buero) {
      return (
        <Button loading={busy} onClick={() => void schritt(async () => {
          await eingangWiederOeffnen(e.id);
          void postenNeuLaden();
          toast.success(`Eingang ${e.nummer} ist wieder offen`);
          neuLaden();
        })}
        >
          Wieder öffnen
        </Button>
      );
    }
    if (zielDa?.art === 'baustelle' && canAccess(user.role, '/admin-projects', company?.modules)) {
      return <KnopfLink to={`/admin-projects/${zielDa.id}`}>Zur Baustelle</KnopfLink>;
    }
    if (zielDa?.art === 'angebot' && zielDa.nummer && canAccess(user.role, '/quotes', company?.modules, zusatzrechte(user, company))) {
      return <KnopfLink to={`/quotes/${zielDa.id}`}>Zum Angebot</KnopfLink>;
    }
    return undefined;
  })();

  /* Wohin er führte — in Worten, mit Weg, soweit die Rolle ihn gehen darf. */
  const zielText = (() => {
    if (ziel.zustand !== 'bereit' || !zielDa) return null;
    if (zielDa.art === 'baustelle') {
      const nr = zielDa.nummer ?? 'Baustelle';
      return canAccess(user.role, '/admin-projects', company?.modules)
        ? <Link to={`/admin-projects/${zielDa.id}`} className="link -my-3 py-3">Baustelle {nr}</Link>
        : <>Baustelle {nr}</>;
    }
    return zielDa.nummer && canAccess(user.role, '/quotes', company?.modules, zusatzrechte(user, company))
      ? <Link to={`/quotes/${zielDa.id}`} className="link -my-3 py-3">Angebot {zielDa.nummer}</Link>
      : <>ein Angebot</>;
  })();

  const punkte: LotPunkt[] = [
    { titel: 'Eingegangen', zeit: wannText(e.eingegangenAm), text: `${QUELLE_TEXT[e.quelle]}${e.erfasstVonName ? ` · erfasst von ${e.erfasstVonName}` : ''}` },
    ...(termin || e.terminId
      ? [{
          titel: 'Besichtigung',
          zeit: termin ? `${datumAT(termin.datum)}${terminZeit(termin) ? `, ${terminZeit(termin)}` : ''}` : undefined,
          text: termin
            ? (canAccess(user.role, '/assignments', company?.modules)
              ? <Link to={ZIEL.tag(termin.datum)} className="link -my-3 py-3">{terminKopf(termin)}</Link>
              : terminKopf(termin))
            : 'vereinbart — die Einzelheiten sieht, wer plant',
        }]
      : []),
    e.stand === 'offen'
      // Worauf ein offener Eingang wartet, steht in der Hilfe — es ist bei jedem dasselbe (D2-T18).
      ? { titel: 'Offen', text: ohneKunde ? 'Ohne Kunden — bitte einen wählen, bevor er übernommen wird.' : undefined, jetzt: true }
      : e.stand === 'abgelehnt'
        ? {
            titel: 'Abgelehnt',
            zeit: e.abgelehntAm ? wannText(e.abgelehntAm) : undefined,
            text: `${e.abgelehntGrund ?? ''}${e.abgelehntVonName ? ` — ${e.abgelehntVonName}` : ''}`,
            jetzt: true,
          }
        : {
            titel: 'Übernommen',
            zeit: e.uebernommenAm ? wannText(e.uebernommenAm) : undefined,
            text: zielWeg
              ? 'Baustelle bzw. Angebot gibt es nicht mehr — der Eingang lässt sich wieder öffnen.'
              : imPapierkorb
                ? <>{zielText} liegt im Papierkorb — der Eingang lässt sich wieder öffnen.</>
                : <>{zielText ?? '…'}{e.uebernommenVonName ? ` · ${e.uebernommenVonName}` : ''}</>,
            jetzt: true,
          },
  ];

  const stand = (
    <Card title="Stand" id="eingang-stand">
      <LotVerlauf name="Stand des Eingangs" punkte={punkte} />
      {/* Wer was wann geändert hat (M01b) — auf Klick. */}
      {verlaufSichtbar(user.role, 'eingang', !!einblick) && (
        <ObjektVerlauf companyId={companyId} objektart="eingang" objektId={e.id} />
      )}
    </Card>
  );

  const neukundeAnschrift = [e.neukundeStrasse?.trim(), [e.neukundePlz?.trim(), e.neukundeOrt?.trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const angaben = (
    <Card title="Angaben" id="eingang-angaben">
      <dl className="beleg-angaben grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <Angabe wort="Kunde">
          {e.customerId && canAccess(user.role, '/customers', company?.modules) ? (
            <Link to={`/customers/${e.customerId}`} className="link inline-flex min-h-touch items-center">{kundeText(e)}</Link>
          ) : neuerKunde ? `${e.neukundeName} (neuer Kunde)` : ohneKunde ? null : kundeText(e)}
        </Angabe>
        {neuerKunde && (
          <Angabe wort="Anschrift und Kontakt des neuen Kunden">
            {(neukundeAnschrift || e.neukundeTelefon?.trim() || e.neukundeEmail?.trim()) && (
              <Angaben
                teile={[
                  neukundeAnschrift && <AdresseLink adresse={neukundeAnschrift} />,
                  e.neukundeTelefon?.trim() && <TelefonLink nummer={e.neukundeTelefon} name={e.neukundeName} />,
                  e.neukundeEmail?.trim() && <MailLink adresse={e.neukundeEmail} />,
                ]}
              />
            )}
          </Angabe>
        )}
        <Angabe wort="Ort des Einsatzes">{e.ort?.trim() ? <AdresseLink adresse={e.ort} /> : null}</Angabe>
        {/* M02c: Liegenschaft und Top — als Weg zur Akte, wer sie öffnen darf. */}
        {liegenschaftenAn && e.liegenschaftId && (
          <Angabe wort="Liegenschaft">
            {canAccess(user.role, '/liegenschaften', company?.modules)
              ? <Link to={`/liegenschaften/${e.liegenschaftId}`} className="link inline-flex min-h-touch items-center">{liegenschaftZeile(e)}</Link>
              : liegenschaftZeile(e)}
          </Angabe>
        )}
        <Angabe wort="Ansprechpartner vor Ort">
          {(e.ansprechpartnerName?.trim() || e.ansprechpartnerTelefon?.trim()) && (
            <Angaben teile={[e.ansprechpartnerName?.trim(), e.ansprechpartnerTelefon?.trim() && <TelefonLink nummer={e.ansprechpartnerTelefon} name={e.ansprechpartnerName} />]} />
          )}
        </Angabe>
        <Angabe wort="Quelle">{QUELLE_TEXT[e.quelle]}</Angabe>
        {/* Freiwillig und meist leer — dann steht sie nicht da (D2-T10). */}
        {e.auftraggeberNummer?.trim() && <Angabe wort="Nummer des Auftraggebers">{e.auftraggeberNummer}</Angabe>}
        <Angabe wort="Dringlichkeit">{DRINGLICHKEIT_TEXT[e.dringlichkeit]}</Angabe>
        <Angabe wort="Wunschtermin">{e.wunschtermin ? datumAT(e.wunschtermin) : null}</Angabe>
      </dl>
    </Card>
  );

  const entscheiden = wege && (
    <Card title="Was soll daraus werden?" id="eingang-wege">
      <div className="eingang-wege">
        {offen && fuehrung && (
          <button type="button" className="eingang-weg" disabled={busy} onClick={() => void mitPruefung('baustelle')} aria-label="Baustelle anlegen" aria-describedby="eingang-weg-bau">
            <WegInhalt motiv="bau" name="Baustelle anlegen" unter="Der Auftrag ist klar" />
          </button>
        )}
        {angebotWeg && (
          <button type="button" className="eingang-weg" disabled={busy || kundeFehlt} onClick={() => void mitPruefung('angebot')} aria-label="Angebot anlegen" aria-describedby="eingang-weg-beleg">
            <WegInhalt motiv="beleg" name="Angebot anlegen" unter="Zuerst einen Preis nennen" />
          </button>
        )}
        {besichtigen && (
          <button type="button" className="eingang-weg" disabled={busy} onClick={() => setBesichtigung(true)} aria-label="Besichtigung vereinbaren" aria-describedby="eingang-weg-plan">
            <WegInhalt motiv="plan" name="Besichtigung vereinbaren" unter="Zuerst vor Ort ansehen" />
          </button>
        )}
      </div>
      {angebotWeg && kundeFehlt && (
        <p className="text-meta text-ink-muted">
          Für ein Angebot zuerst unter „Bearbeiten“ einen vorhandenen Kunden wählen.
        </p>
      )}
      <p className="eingang-ablehnen">
        Passt nicht zu uns?
        <Button variant="ghost" groesse="klein" disabled={busy} onClick={ablehnen}>Ablehnen</Button>
      </p>
    </Card>
  );

  const anliegen = (
    <Card title="Anliegen" id="eingang-anliegen">
      <p className="whitespace-pre-line text-fliess text-ink">{e.anliegen}</p>
    </Card>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        zurueck={zurueck}
        title="Eingang"
        stempel={e.nummer}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{kundeText(e)}</span>
            <Zustand stand={z.stand}>{z.text}</Zustand>
          </span>
        }
        action={hauptaktion}
        hilfeZu="Eingang"
        hilfe={
          <>
            Ein offener Eingang wartet darauf, Baustelle oder Angebot zu werden — oder abgelehnt zu
            werden. Beides lässt sich nachsehen: der Stand zeigt, wann und durch wen, und führt zu
            dem, was daraus wurde. Ein abgelehnter lässt sich wieder öffnen.
          </>
        }
        mehr={menue.length > 0 ? <RowMenu about={`Eingang ${e.nummer}`} items={menue} /> : undefined}
      />

      {ziel.zustand === 'fehler' && <TeilFehler was="wohin der Eingang führte" onRetry={neuLaden} />}
      {fehler && <ErrorState message={fehler} />}
      {offen && neuerKunde && besichtigungMoeglich && (
        <Hinweiszeile>
          <p>
            Für eine Besichtigung braucht der Eingang einen Kunden.{' '}
            {kundePflegen ? (
              <Button variant="ghost" groesse="klein" loading={busy} onClick={() => void mitPruefung('kunde')}>
                Kunde anlegen
              </Button>
            ) : (
              'Anlegen darf ihn, wer Kunden pflegt — oder einen vorhandenen wählen.'
            )}
          </p>
        </Hinweiszeile>
      )}

      <Aktenspalten
        // Offen zählt, worum es geht (D2-C1); erledigt, was daraus wurde.
        telefon={offen ? [anliegen, entscheiden, angaben, stand] : [stand, anliegen, angaben]}
        links={[anliegen, entscheiden, angaben]}
        rechts={[stand]}
      />

      {bearbeiten.nr > 0 && (
        <EingangFormular
          key={bearbeiten.nr}
          offen={bearbeiten.offen}
          companyId={companyId}
          eingang={e}
          mitLiegenschaft={liegenschaftenAn}
          onGespeichert={() => { setBearbeiten({ ...bearbeiten, offen: false }); neuLaden(); }}
          onSchliessen={() => setBearbeiten({ ...bearbeiten, offen: false })}
        />
      )}

      <BottomSheet open={besichtigung} onClose={() => setBesichtigung(false)} label="Besichtigung vereinbaren" auchBreit titel="Besichtigung vereinbaren">
        {besichtigung && e.customerId && (
          <TerminFormular
            companyId={companyId}
            vorgabe={{ bezug: 'kunde', customerId: e.customerId, baustellen: [] }}
            personen={personen}
            heute={todayStr()}
            vorbelegt={{ art: 'Besichtigung', datum: e.wunschtermin ?? undefined, notiz: besichtigungNotiz(e) }}
            onGespeichert={(terminNeu) => {
              setBesichtigung(false);
              void schritt(async () => {
                // Der Eingang bleibt offen und zeigt den Termin.
                if (terminNeu) await eingangTerminSetzen(e.id, terminNeu);
                neuLaden();
              });
            }}
            onAbbrechen={() => setBesichtigung(false)}
          />
        )}
      </BottomSheet>

      <ConfirmDialog
        open={dublette !== null}
        title="Gleicher Name — trotzdem anlegen?"
        message={dublette ? rueckfrageText(e.neukundeName?.trim() ?? '', dublette.gleiche, 'sonst unten den vorhandenen für diesen Eingang übernehmen') : ''}
        confirmLabel="Trotzdem anlegen"
        confirmTone="primary"
        onCancel={() => setDublette(null)}
        onConfirm={() => {
          const aktion = dublette?.aktion;
          setDublette(null);
          if (aktion) weiter(aktion);
        }}
      >
        <ul className="flex flex-col gap-2">
          {(dublette?.gleiche ?? []).slice(0, 10).map((k) => (
            <li key={k.id}>
              <Button
                variant="secondary"
                onClick={() => void schritt(() => uebernehmen(k, dublette!.aktion))}
                aria-label={`${k.name} (${k.address?.trim() || 'ohne Adresse'}) übernehmen`}
              >
                {k.name} ({k.address?.trim() || 'ohne Adresse'}) übernehmen
              </Button>
            </li>
          ))}
        </ul>
      </ConfirmDialog>

      {/* Erst fragen, dann anlegen — wie beim Annehmen eines Angebots. */}
      <ConfirmDialog
        open={frage === 'baustelle'}
        title="Baustelle anlegen?"
        message={`Aus ${e.nummer} entsteht für ${kundeText(e)} eine Baustelle mit der nächsten Baustellennummer.${neuerKunde ? ` Dabei wird der Kunde „${e.neukundeName}“ angelegt.` : ''}`}
        confirmLabel="Baustelle anlegen"
        confirmTone="primary"
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          const r = await eingangZuBaustelle(e.id, praefixeVon(company).baustelle, abrechnung);
          // Die Zahl am Reiter „Eingang“ zählt die offenen; hier wird einer weniger.
          void postenNeuLaden();
          setFrage(null);
          toast.success(r.neu ? `Baustelle ${r.projectNumber} angelegt` : `Die Baustelle ${r.projectNumber} gab es schon`);
          navigate(`/admin-projects/${r.projectId}`);
        }}
      >
        {/*
          OHNE ANGEBOT GIBT ES KEINEN FESTPREIS UND KEINE EINHEITSPREISE —
          deshalb steht hier Regie vor; gewählt wird wie beim Annehmen.
        */}
        <AbrechnungWahl wert={abrechnung} onWert={setAbrechnung} />
      </ConfirmDialog>

      <ConfirmDialog
        open={frage === 'angebot'}
        title="Angebot anlegen?"
        message={`Aus ${e.nummer} entsteht für ${kundeText(e)} ein Angebotsentwurf mit dem Anliegen in den Anmerkungen.${neuerKunde ? ` Dabei wird der Kunde „${e.neukundeName}“ angelegt.` : ''}`}
        confirmLabel="Angebot anlegen"
        confirmTone="primary"
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          const r = await eingangZuAngebot(e.id);
          void postenNeuLaden();
          setFrage(null);
          toast.success(r.neu ? `Angebot ${r.quoteNumber} angelegt` : `Das Angebot ${r.quoteNumber} gab es schon`);
          /*
            INS FORMULAR, NICHT AUF DIE AKTE (A-12): der Entwurf trägt nur Kunde und
            Anliegen — jetzt kommen die Positionen. Gab es das Angebot schon und
            ist es kein Entwurf mehr, bleibt die Akte: geändert wird dort nichts.
            Sie liegt auch sonst im Verlauf davor: „Abbrechen“ und „Zurück“ führen
            sonst in den übernommenen Eingang statt auf das neue Angebot.
          */
          const entwurf = r.neu || (await getQuote(companyId, r.quoteId).catch(() => null))?.status === 'Entwurf';
          navigate(`/quotes/${r.quoteId}`);
          if (entwurf) navigate(`/quotes?bearbeiten=${r.quoteId}`);
        }}
      />

      <ConfirmDialog
        open={frage === 'ablehnen'}
        title="Eingang ablehnen?"
        message={`${e.nummer} steht danach unter „Abgelehnt“ und lässt sich wieder öffnen.${besichtigungGehtMit}`}
        confirmLabel="Ablehnen"
        confirmTone="primary"
        gesperrt={grund.trim().length < 3}
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          await eingangAblehnen(e.id, grund);
          void postenNeuLaden();
          setFrage(null);
          toast.success(`Eingang ${e.nummer} abgelehnt`);
          neuLaden();
        }}
      >
        <TextareaField id="eingang-ablehnen-grund" label="Grund" rows={3} maxLength={1000} value={grund} onChange={(ev) => setGrund(ev.target.value)} />
      </ConfirmDialog>

      <ConfirmDialog
        open={frage === 'loeschen'}
        title="Eingang löschen?"
        message={`${e.nummer} wird endgültig gelöscht. Ein Eingang ist kein Beleg — übernommene bleiben, weil sie belegen, woher Baustelle bzw. Angebot kamen.${besichtigungGehtMit}`}
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          await eingangLoeschen(e.id);
          void postenNeuLaden();
          setFrage(null);
          toast.success(`Eingang ${e.nummer} gelöscht`);
          navigate('/eingaenge');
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
        {children || <span className="text-ink-muted">nicht angegeben</span>}
      </dd>
    </div>
  );
}
