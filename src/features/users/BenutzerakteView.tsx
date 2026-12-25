import { useEffect, useMemo, useRef, useState } from 'react';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { useUngespeichertWarnung } from '@/lib/ungespeichert';
import { getUserByUid, updateUserProfile } from '@/lib/db/users';
import { generatePassword, resendPasswordReset } from '@/lib/auth/provisionUser';
import { passwortVergeben } from '@/lib/auth/sitzung';
import { istBenutzerkonto, kontoAnzeige } from '@shared/benutzername';
import { canManageAdmins, einplanbar, fuehrtZeitkonto, isTopLevel } from '@/lib/permissions';
import { ROLES, type AppUser, type Role } from '@/types';
import Card from '@/components/Card';
import Speicherleiste from '@/components/Speicherleiste';
import AktenBereiche, { AktenAngaben } from '@/components/AktenBereiche';
import AktenBearbeiten from '@/components/AktenBearbeiten';
import Hinweiszeile from '@/components/Hinweiszeile';
import Button from '@/components/Button';
import NachrichtSchreiben from '@/features/nachrichten/NachrichtSchreiben';
import { useGespraechOeffnen } from '@/features/nachrichten/useGespraechOeffnen';
import { useModul } from '@/lib/useModule';
import { Marke, Zustand } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import AktenKopf from '@/components/AktenKopf';
import { canAccess } from '@/app/navigation';
import ConfirmDialog from '@/components/ConfirmDialog';
import InfoHint from '@/components/InfoHint';
import { InputField, SelectField, FormGrid } from '@/components/Field';
import { MailLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import {
  aliquoterAnspruch, alsAenderung, alsEntwurf, austrittFehler, entwurfFehler, gleich, jugendschutzHinweise, mitBueroFreigaben, mitLagerFreigaben,
  mitRechnungsFreigabe, mitZeitkontoWahl,
  urlaubsfeldName, zahlOderNull, zahlOderVorgabe,
  type BenutzerEntwurf,
} from './benutzerEntwurf';
import EinstufungFelder from './EinstufungFelder';
import GeburtsdatumZeile from './GeburtsdatumZeile';
import NochZuTun from './NochZuTun';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT } from '@/lib/datum';
import { dezemberHalbtage, fmtStunden, tageZahl, todayStr, uebertragsRegel, urlaubsanspruchIm, urlaubsjahrBeginn, urlaubsJahrVon } from '@/lib/time';
import { istArbeitsjahr } from '@/lib/urlaubsregeln';
import Angaben, { Nummer } from '@/components/Angaben';
import { einstufungText, lehrzeitEnde } from '@/lib/einstufung';
import Datenauskunft from '@/features/recht/Datenauskunft';
import { zeigtAuskunft } from '@/features/recht/auskunftDatei';
import ZahlFeld from '@/components/ZahlFeld';
import KontoUmstellen from './KontoUmstellen';
import ZweiterFaktorZuruecksetzen from './ZweiterFaktorZuruecksetzen';
import PasswortBitte from './PasswortBitte';
import ArbeitszeitVerlaufKarte from './ArbeitszeitVerlaufKarte';
import AustrittFolgen from './AustrittFolgen';
import AustrittsblattKnopf from './AustrittsblattKnopf';
import FruehereDienste from './FruehereDienste';
import { leseZahl, zahlAlsText } from '@/lib/zahl';
import UrlaubHinweiseKarte from './UrlaubHinweiseKarte';
import UrlaubsanspruchKarte from './UrlaubsanspruchKarte';
import UrlaubUmrechnen from './UrlaubUmrechnen';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import Schalter from '@/components/Schalter';

/**
 * Die Akte eines Benutzers — und die Stelle, an der sie bearbeitet wird.
 *
 * WAS VORHER WAR. Wer ein Zeitkonto korrigieren wollte, klickte in der Liste
 * auf „Bearbeiten", wurde nach ganz oben in das Anlege-Formular gescrollt und
 * musste dort erst noch „Zeitkonto-Einstellungen anzeigen" aufklappen —
 * genau die Felder, deretwegen er gekommen war. Danach stand er wieder in
 * einer Liste von fünfundzwanzig Namen.
 *
 * WARUM DIE ZEITKONTO-FELDER HIER NICHT AUFGEKLAPPT WERDEN. Im Anlege-
 * Formular sind sie zu Recht eingeklappt: beim Anlegen sind sie vorbelegt und
 * stimmen meistens. In der Akte sind sie der Grund, warum jemand die Seite
 * öffnet.
 */

/** Ein Teil der Akte lädt für sich. */
type Teil<T> = { zustand: 'laedt' } | { zustand: 'fehler' } | { zustand: 'bereit'; daten: T };

const LAEDT = { zustand: 'laedt' } as const;

const fmtDatum = (iso?: string | null) =>
  datumAT(iso);

export default function BenutzerakteView() {
  const { uid } = useParams<{ uid: string }>();
  const { user, einblick, company } = useAuth();
  const direktAn = useModul('nachrichten.direktnachrichten');
  // Ohne Modul Urlaub entscheidet das Büro Anträge unter „Sonderurlaub“.
  const urlaubsweg = useModul('urlaub') ? '/vacations' : '/sonderurlaub';
  const toast = useToast();

  /*
    GEMERKT (L8, 17.11.2026): beim zweiten Besuch — oder nach dem Berühren
    der Zeile in der Benutzerliste (L12) — steht die Person sofort da;
    frisch geholt wird im Hintergrund. Ändert sich nichts, bleibt der Stand
    derselbe (ein offener Entwurf wird nicht neu gesetzt).
  */
  const { anfang: gemerkt, merken } = useGemerkt<{ person: AppUser | null }>(user && uid ? schluessel('benutzerakte', user, uid) : null);
  const vorab = useRef(gemerkt !== undefined && 'person' in gemerkt);
  const [person, setPerson] = useState<Teil<AppUser | null>>(() =>
    gemerkt && 'person' in gemerkt ? { zustand: 'bereit', daten: gemerkt.person ?? null } : LAEDT);
  const [entwurf, setEntwurf] = useState<BenutzerEntwurf | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [bearbeitet, setBearbeitet] = useState(false);
  const [speicherFehler, setSpeicherFehler] = useState<string | null>(null);
  const [umschalten, setUmschalten] = useState(false);
  /** Der letzte Arbeitstag, den das Deaktivieren mitschreibt (E87); leer heisst: nicht bekannt. */
  const [austrittWahl, setAustrittWahl] = useState('');
  /* Der Wiedereintritt beginnt neu (Z2): neuer Tag, neue Startwerte. */
  const [wiederTag, setWiederTag] = useState('');
  const [wiederSaldo, setWiederSaldo] = useState('0');
  const [wiederUrlaub, setWiederUrlaub] = useState('');
  const [neuesPasswortFragen, setNeuesPasswortFragen] = useState(false);
  const [vergibt, setVergibt] = useState(false);
  /** Nur für diesen Augenblick sichtbar — nirgends gespeichert. */
  const [vergeben, setVergeben] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  /*
    DAS GEBURTSDATUM DER PERSON — gemeldet von ihrer Karte (Runde 3, M2).
    Ist sie unter 18, fragt die Akte vor dem Speichern nach, wenn das
    Tagessoll über 8 oder das Wochensoll über 40 Stunden liegt.
  */
  const [geburtsdatumDerPerson, setGeburtsdatumDerPerson] = useState<string | null>(null);
  const [jugendschutz, setJugendschutz] = useState<string[] | null>(null);

  /** Zählt mit jeder Anpassung des Anspruchs: der offene Urlaub darunter rechnet neu. */
  const [anspruchStand, setAnspruchStand] = useState(0);
  /** Ab wann neue Arbeitstage gelten, deren Urlaub umzurechnen ist (Z-10) — hier, weil die Karte beim Neuladen verschwindet. */
  const [umrechnen, setUmrechnen] = useState<string | null>(null);
  const eintritt = person.zustand === 'bereit' ? person.daten?.eintritt : null;
  const urlaubsregel = useMemo(() => uebertragsRegel(company, { eintritt }), [company, eintritt]);

  const companyId = user?.companyId;

  useEffect(() => {
    if (!companyId || !uid) return;
    let weg = false;
    if (vorab.current) vorab.current = false;
    else setPerson(LAEDT);
    void (async () => {
      try {
        const gefunden = await getUserByUid(companyId, uid);
        if (weg) return;
        setPerson((alt) => (alt.zustand === 'bereit' && JSON.stringify(alt.daten) === JSON.stringify(gefunden)
          ? alt
          : { zustand: 'bereit', daten: gefunden }));
        merken({ person: gefunden });
      } catch {
        if (!weg) setPerson({ zustand: 'fehler' });
      }
    })();
    return () => {
      weg = true;
    };
  }, [companyId, uid, versuch, merken]);

  const daten = person.zustand === 'bereit' ? person.daten : null;

  /*
    Der Entwurf folgt der geladenen Person — aber NUR, wenn diese sich wirklich
    geändert hat. Sonst überschriebe jedes erneute Zeichnen die halb getippte
    Eingabe.
  */
  useEffect(() => {
    setEntwurf(daten ? alsEntwurf(daten) : null);
  }, [daten]);

  const geaendert = entwurf !== null && daten !== null && !gleich(entwurf, alsEntwurf(daten));
  // Wer mit ungespeicherten Änderungen weggeht, wird gefragt (Testbericht 30.09.2026, M1).
  const warnung = useUngespeichertWarnung(geaendert);
  // Der Weg ins Gespräch auch als Eintrag im ⋯ (U1) — der Hook steht vor jedem frühen Ausstieg.
  const gespraech = useGespraechOeffnen(uid ?? '');

  /*
    EIN ADMINISTRATOR LÄSST SICH NUR VON EINEM ADMINISTRATOR ANFASSEN.
    Sonst könnte die Geschäftsführung den letzten Superuser deaktivieren und
    sich selbst aussperren. Dieselbe Grenze zieht die Liste, und dieselbe
    steht im Zeilenschutz — hier wird sie nur sichtbar gemacht.
  */
  const darfAendern =
    !!user && !!daten && (daten.role !== 'Administrator' || canManageAdmins(user.role));

  /** `bestaetigt`: die Rückfrage zum Jugendschutz ist beantwortet. */
  async function speichern(bestaetigt = false): Promise<void> {
    if (!uid || !entwurf || !daten) return;
    if (!entwurf.name.trim()) {
      setSpeicherFehler('Ohne Namen geht es nicht — er steht auf jeder Buchung und jedem Schein.');
      return;
    }
    const falsch = entwurfFehler(entwurf);
    if (falsch) {
      setSpeicherFehler(falsch);
      return;
    }
    const hinweise = bestaetigt ? [] : jugendschutzHinweise(entwurf, geburtsdatumDerPerson, todayStr());
    if (hinweise.length > 0) {
      setJugendschutz(hinweise);
      return;
    }
    setSpeichert(true);
    setSpeicherFehler(null);
    try {
      /*
        ARBEITSZEIT UND URLAUBSANSPRUCH GEHEN NICHT MIT (Durchsicht 15.11.2026,
        Z3): sie ändern sich nur ab einem Tag, über „Arbeitszeit ändern“. Mit
        der Akte geschrieben, wären sie für jeden Tag seit dem Saldo-Start neu
        gerechnet worden — die Datenbank machte daraus nun „ab heute“, aber
        ohne dass es jemand gewählt hätte.
      */
      const { weeklyTargetHours, yearlyVacationDays, workDays, tagessoll, ...ohneArbeitszeit } = alsAenderung(entwurf, daten);
      void weeklyTargetHours; void yearlyVacationDays; void workDays; void tagessoll;
      await updateUserProfile(uid, ohneArbeitszeit);
      setBearbeitet(false);
      toast.success(`${entwurf.name} aktualisiert`);
      setVersuch((v) => v + 1);
    } catch (e) {
      // Der Grund der Datenbank (N-Z-4: Betriebsurlaub im abgeschlossenen Monat) — sonst speichert man vergeblich noch einmal.
      setSpeicherFehler(grundAus(e, 'Die Änderungen konnten nicht gespeichert werden.', {
        doppelt: `Die Personalnummer ${entwurf.personalnummer.trim()} hat schon jemand anderer im Betrieb.`,
      }));
    } finally {
      setSpeichert(false);
    }
  }

  async function startpasswortVergeben(): Promise<void> {
    if (!uid) return;
    setVergibt(true);
    const pw = generatePassword();
    try {
      await passwortVergeben(uid, pw);
      setVergeben(pw);
    } catch (e) {
      toast.error(grundAus(e, 'Das Passwort konnte nicht vergeben werden.'));
    } finally {
      setVergibt(false);
    }
  }



  if (person.zustand === 'laedt') {
    return (
      <div className="space-y-6">
        <PageHeader title="Benutzer" />
        <Card><SkeletonList rows={4} /></Card>
      </div>
    );
  }

  if (person.zustand === 'fehler') {
    return (
      <div className="space-y-6">
        <PageHeader title="Benutzer" />
        <Card>
          <ErrorState
            message="Der Benutzer konnte nicht geladen werden."
            onRetry={() => setVersuch((v) => v + 1)}
          />
        </Card>
      </div>
    );
  }

  const p = person.daten;
  // Wie die Datenbank (`users_austritt_nach_eintritt`): nicht vor Eintritt oder Saldo-Start.
  const austrittUngueltig = p ? austrittFehler(austrittWahl, p.eintritt, p.appStartDate) : null;
  /*
    WIEDEREINTRITT (Durchsicht 15.11.2026, Z2): wer schon ausgetreten ist,
    beginnt neu. Vorher entfernte „Aktivieren“ nur den Austritt — die Lücke
    zählte dann als Soll (Austritt 30.6., Rückkehr 1.10.: rund 65 Tage Minus)
    samt vollem Urlaubsanspruch der Lücke.
  */
  const wiedereintritt = !!p && p.active === false && !!p.austritt && p.austritt < todayStr();
  const urlaubsjahrAb = urlaubsjahrBeginn(company, p);
  /** Mit dem Arbeitsjahr je Person beginnt das neue Urlaubsjahr am Tag der Rückkehr. */
  const urlaubsjahrDanach = urlaubsjahrBeginn(company, { eintritt: wiederTag });
  const wiederImSelbenJahr = wiedereintritt && !!p?.austritt && !!wiederTag
    && urlaubsJahrVon(p.austritt, urlaubsjahrDanach) === urlaubsJahrVon(wiederTag, urlaubsjahrDanach);
  const wiederUrlaubFehlt = wiederImSelbenJahr && !wiederUrlaub.trim();
  /** Der Rest des Urlaubsjahres, wie bei einer Neuanlage. */
  const wiederVorschlag = wiedereintritt && p && /^\d{4}-\d{2}-\d{2}$/.test(wiederTag)
    ? aliquoterAnspruch(urlaubsanspruchIm(p, urlaubsJahrVon(wiederTag, urlaubsjahrDanach)), wiederTag, urlaubsjahrDanach,
      company?.urlaubEintrittAliquot === 'zwoelftel' ? 'zwoelftel' : 'taggenau').tage
    : null;
  const wiederFehler = !wiedereintritt || !p?.austritt ? null
    : !wiederTag || wiederTag <= p.austritt ? `Der Wiedereintritt liegt nach dem Austritt am ${datumAT(p.austritt)}.`
      : leseZahl(wiederSaldo, { negativ: true }).fehler ? `Start-Saldo: ${leseZahl(wiederSaldo, { negativ: true }).fehler}`
        : leseZahl(wiederUrlaub, { negativ: true }).fehler ? `Urlaub: ${leseZahl(wiederUrlaub, { negativ: true }).fehler}`
          /*
            IM SELBEN URLAUBSJAHR IST DIE ANGABE PFLICHT (Z-5): leer hieße der
            volle Jahresanspruch ein zweites Mal, für das Jahr, dessen
            Anspruch schon mit dem Austritt abgerechnet ist.
          */
          : wiederUrlaubFehlt ? '' : null;
  if (!p || !user) {
    return (
      <div className="space-y-6">
        <PageHeader title="Benutzer" />
        <Card>
          {/*
            „Gibt es nicht" ist etwas anderes als „nicht geladen". Wer einem
            alten Lesezeichen folgt, soll das erfahren.
          */}
          <EmptyState
            action={<Link to="/user-mgmt" className="link-weiter">Zur Benutzerliste</Link>}
          >
            Diesen Benutzer gibt es nicht (mehr).
          </EmptyState>
        </Card>
      </div>
    );
  }

  const eigenesKonto = p.uid === user.uid;

  // Wer die Akte ändern darf, pflegt auch das Geburtsdatum; im Support nie.
  const mitGeburtsdatum = darfAendern && !einblick;
  const stammdaten = <Card title="Beschäftigung" id="akte-stammdaten"
    hint={mitGeburtsdatum ? 'Das Geburtsdatum dient nur den Schutzregeln für Jugendliche unter 18 (KJBG): Die Mitarbeiterübersicht prüft damit Tages- und Wochenarbeitszeit, Ruhezeit, Nachtruhe und Wochenfreizeit. Sehen können es die Person selbst sowie Büro und Leitung. Bei einer Löschung nach DSGVO wird es entfernt.' : undefined}>
    <StammdatenLesen p={p} teil="profil" />
    {mitGeburtsdatum && (
      <div id="akte-geburtsdatum" className="sprung-ziel">
        <GeburtsdatumZeile companyId={user.companyId} uid={p.uid} onStand={setGeburtsdatumDerPerson} />
      </div>
    )}
    {!darfAendern && <p className="text-meta text-ink-muted">Ein Administrator lässt sich nur von einem Administrator ändern.</p>}
    {/* Wer was wann an den Stammdaten geändert hat (M01b) — Lohnstammdaten, nur für die Spitze; auf Klick. */}
    {companyId && verlaufSichtbar(user.role, 'benutzer', !!einblick) && <ObjektVerlauf companyId={companyId} objektart="benutzer" objektId={p.uid} />}
  </Card>;
  const zugang = darfAendern ? (
    <Card title="Zugang" id="akte-zugang" className="sprung-ziel">
      {/*
        HIER STANDEN SIE IN EINEM ZEILENMENÜ. Passwort-Mail und Sperren
        sind selten und im Fall des Sperrens folgenreich — in der Liste
        gehören sie nicht unter den Daumen, der gerade durchwischt. In der
        Akte ist man bei genau dieser Person und hat es so gemeint.
      */}
      <div className="flex flex-wrap items-center gap-3">
        {/*
          EIN BENUTZERNAME HAT KEIN POSTFACH. Der Knopf für die Mail wäre
          hier ein Versprechen ohne Empfänger — an seiner Stelle vergibt
          das Büro ein neues Startpasswort. Das eigene nicht: das steht
          unter „Mein Konto", mit zweiter Eingabe.
        */}
        {istBenutzerkonto(p.email) ? (
          eigenesKonto ? (
            <span className="text-meta text-ink-muted">
              Das eigene Passwort unter „Mein Konto“ ändern.
            </span>
          ) : (
            <Button
              variant="secondary"
              loading={vergibt}
              onClick={() => setNeuesPasswortFragen(true)}
            >
              Neues Startpasswort vergeben
            </Button>
          )
        ) : (
          <Button
            variant="secondary"
            onClick={async () => {
              try {
                await resendPasswordReset(p.email);
                toast.success(`Passwort-Mail an ${p.email} gesendet`);
              } catch (err) {
                toast.error(grundAus(err, 'Die Passwort-Mail konnte nicht gesendet werden.'));
              }
            }}
          >
            Passwort-Mail senden
          </Button>
        )}
        {eigenesKonto ? (
          // Wer sich selbst sperrt oder aus der Leitung nimmt, ist ausgesperrt —
          // und niemand sonst muss den Fehler beheben können.
          <span className="text-meta text-ink-muted">
            Das eigene Konto lässt sich nicht sperren, und die eigene Rolle ändert eine zweite Leitung.
          </span>
        ) : (
          <Button
            variant={p.active === false ? 'secondary' : 'ghost'}
            onClick={() => {
              setAustrittWahl(p.austritt ?? todayStr());
              setWiederTag(todayStr());
              setWiederSaldo('0');
              setWiederUrlaub('');
              setUmschalten(true);
            }}
          >
            {p.active === false ? 'Konto aktivieren' : 'Konto deaktivieren'}
          </Button>
        )}
      </div>
      {/* V14: eine Bitte aus der Anmeldemaske — nur die Spitze vergibt Passwörter, im Einblick nicht. */}
      {isTopLevel(user.role) && !einblick && companyId && (
        <PasswortBitte companyId={companyId} uid={p.uid} name={p.name} stand={vergeben} />
      )}
      {vergeben && (
        <div className="mt-4">
          <Hinweiszeile stufe="warn" role="alert">
            <p><b>Neues Startpasswort für {p.name}</b></p>
            <p className="mt-1">
              Bitte persönlich weitergeben — es wird nur jetzt angezeigt. Beim nächsten
              Anmelden vergibt {p.name} ein eigenes.
            </p>
            <p className="mt-2 text-fliess text-ink">
              Benutzername:{' '}
              <span className="select-all font-semibold">{kontoAnzeige(p.email)}</span>
            </p>
            <p data-testid="startpasswort" className="mt-2 select-all text-lg font-semibold text-ink-deep">{vergeben}</p>
            <Button variant="ghost" className="mt-2" onClick={() => setVergeben(null)}>
              Verstanden
            </Button>
          </Hinweiszeile>
        </div>
      )}
      <KontoUmstellen
        person={p}
        eigenesKonto={eigenesKonto}
        onUmgestellt={(startpasswort) => {
          // Zuerst das Passwort: die Akte lädt gleich neu, das hier bleibt stehen.
          if (startpasswort) setVergeben(startpasswort);
          setVersuch((v) => v + 1);
        }}
      />
      {/* K7: nur die Spitze des Betriebs, nicht im Einblick des Supports (der setzt über den Notzugang zurück). */}
      {isTopLevel(user.role) && !einblick && (
        <ZweiterFaktorZuruecksetzen
          person={p}
          eigenesKonto={eigenesKonto}
          onZurueckgesetzt={() => setVersuch((v) => v + 1)}
        />
      )}
      {/*
        DEAKTIVIEREN IST NICHT LÖSCHEN. Hier stand „Gelöscht wird ein Benutzer
        nie“ — und dieselbe Seite bietet unter „Datenschutz“ die Löschung nach
        DSGVO an (UI-Prüfung 05.10.2026). Beides stimmt jetzt zusammen.
      */}
      <p className="mt-3 text-meta text-ink-muted">
        Deaktivieren sperrt die Anmeldung und nimmt die Person aus den
        Auswahllisten. Löschen nach DSGVO geht erst danach, unter
        „Datenschutz“; Buchungen und Scheine bleiben dabei, solange sie
        aufbewahrt werden müssen.
      </p>
    </Card>
  ) : null;

  /*
    NUR MIT ZEITKONTO: ohne Zeitkonto führt Senklot keinen Resturlaub, und
    eine Anpassung hätte nichts, woran sie wirkt.
  */
  const anspruch = fuehrtZeitkonto(p) ? (
    <div id="akte-urlaub" className="sprung-ziel">
      <UrlaubsanspruchKarte person={p} jahresbeginn={urlaubsjahrAb} company={einblick ? null : company} onGeaendert={() => setAnspruchStand((n) => n + 1)} />
    </div>
  ) : null;
  // Nicht im Einblick des Supports: die Hinweise bleiben ihm verschlossen, und ohne sie sagte die Karte Falsches.
  const urlaubHinweise = fuehrtZeitkonto(p) && p.active !== false && !einblick ? (
    <UrlaubHinweiseKarte key={anspruchStand} person={p} regel={urlaubsregel} halbeTage={dezemberHalbtage(company)} eintrittFehlt={istArbeitsjahr(company) && !p.eintritt} />
  ) : null;

  // Ohne Zeitkonto weiß Senklot weder Stunden noch Urlaub; im Einblick fehlen die Hinweise zum Urlaub (wie oben).
  const blattMoeglich = fuehrtZeitkonto(p) && !einblick && canAccess(user.role, '/accounting', company?.modules);

  const auskunft = zeigtAuskunft(user?.role, !!einblick) ? (
    <div id="akte-datenschutz" className="sprung-ziel">
      <Datenauskunft
        art="mitarbeiter"
        id={p.uid}
        aktiv={p.active !== false}
        onGeloescht={() => setVersuch((v) => v + 1)}
      />
    </div>
  ) : null;

  // Das Direktgespräch mit dieser Person (M10/B09) — mit aktiven Konten, nicht mit sich selbst, nicht im Einblick.
  const schreiben = direktAn && !einblick && p.active !== false && p.uid !== user.uid;

  return (
    // Abstände der Designlinie „Fassung 3": 12 px am Telefon, 20 px am Schreibtisch.
    <div className="akten-seite">
      {warnung}
      <AktenKopf zurueck="/user-mgmt" zurueckText="Zur Benutzerliste" hilfeZu="Benutzerakte" title={p.name}
        meta={<span className="akten-identitaet"><Marke>{p.role}</Marke>
          {p.active === false && <Zustand stand="storniert">Deaktiviert</Zustand>}</span>}
        /*
          EINE HAUPTAKTION (U1): „Bearbeiten“, wer ändern darf; sonst das
          Gespräch. „Nachricht schreiben“ neben „Bearbeiten“ ist der Nebenweg —
          ab dem Tablet Zweitknopf, am Handy im ⋯. Vorher standen beide am
          Handy als Balken über die ganze Breite.
        */
        action={darfAendern ? <Button onClick={() => setBearbeitet(true)}>Bearbeiten</Button>
          : schreiben ? <NachrichtSchreiben an={p.uid} variant="primary" />
          : null}
        zweit={darfAendern && schreiben ? { label: 'Nachricht schreiben', onSelect: gespraech.oeffnen } : null} />
      <AktenBereiche kennung="benutzer" kontext={<>
        <Card title="Anmeldekonto"><StammdatenLesen p={p} teil="konto" /></Card>
        <Card title="Rolle und Freigaben"><StammdatenLesen p={p} teil="rechte" /></Card>
        {canAccess(user.role, '/accounting', company?.modules) && <Card title="Mitarbeiterübersicht">
          <Link to="/accounting" className="link-weiter akten-verweis">Mitarbeiterübersicht öffnen</Link>
        </Card>}
      </>} bereiche={[
        { id: 'profil', titel: 'Profil', sprungziele: ['akte-stammdaten', 'akte-geburtsdatum'], inhalt:
          <div className="akten-spalte">
            {darfAendern && !einblick && (
              <NochZuTun person={p} zeitkonto={fuehrtZeitkonto(p)}
                einteilbar={einplanbar(p, company) && canAccess(user.role, '/assignments', company?.modules)} />
            )}
            {stammdaten}
            {p.austritt && canAccess(user.role, '/accounting', company?.modules) && (
              <Card title="Nach dem Austritt" id="akte-austritt"
                hint={blattMoeglich ? 'Das Austrittsblatt ist für die Lohnverrechnung: Zeitkonto, genommener Urlaub, offene Tage aus Vorjahren und was noch gebucht oder beantragt ist. Den anteiligen Anspruch des laufenden Jahres und die Urlaubsersatzleistung rechnet es nicht.' : undefined}>
                <AustrittFolgen uid={p.uid} tag={p.austritt} beenden urlaubsweg={urlaubsweg} />
                {blattMoeglich && company && (
                  <div className="mt-4"><AustrittsblattKnopf person={{ ...p, austritt: p.austritt }} company={company} /></div>
                )}
              </Card>
            )}
          </div> },
        { id: 'arbeitszeit', titel: 'Arbeitszeit und Urlaub', sprungziele: ['akte-zeitkonto', 'akte-urlaub'], inhalt:
          /*
            JEDER WERT EINMAL (D4-T8, Paket 19): Wochenstunden, Arbeitstage und
            Urlaubstage stehen nur im Blatt „ab einem Tag“ — dort sind sie die
            geltende Angabe, und dort ändern sie sich. Bis dahin standen sie
            zusätzlich im Profil und in den Einstellungen des Zeitkontos.
          */
          <div className="akten-spalte">
            <ArbeitszeitVerlaufKarte person={p} jahresbeginn={urlaubsjahrAb}
              darfAendern={darfAendern} onGeaendert={() => setVersuch((v) => v + 1)}
              // Im Einblick des Supports nicht: Urlaube, Anpassungen und Hinweise sind ihm verschlossen, der Vorschlag rechnete ohne sie.
              onUmrechnen={einblick ? undefined : setUmrechnen} geburtsdatum={geburtsdatumDerPerson} />
            <Card title="Zeitkonto-Einstellungen" id="akte-zeitkonto"
              hint="Hier stehen die Einstellungen und Startwerte des Zeitkontos. Die aktuellen Salden und Buchungen stehen in der Mitarbeiterübersicht.">
              <StammdatenLesen p={p} teil="zeitkonto" /></Card>
            {!!p.fruehereDienste?.length && (
              <FruehereDienste person={p} company={blattMoeglich ? company : null} darfAendern={darfAendern && !einblick} onGeaendert={() => setVersuch((v) => v + 1)} />
            )}
            {anspruch}{urlaubHinweise}</div> },
        ...((zugang || auskunft) ? [{ id: 'zugang', titel: zugang ? 'Zugang und Rechte' : 'Datenschutz', sprungziele: ['akte-zugang', 'akte-datenschutz'], inhalt:
          <div className="akten-spalte">{zugang}{auskunft}</div> }] : []),
      ]} />
      {darfAendern && umrechnen && (
        <UrlaubUmrechnen person={p} ab={umrechnen} regel={urlaubsregel} halbeTage={dezemberHalbtage(company)}
          onSchliessen={() => setUmrechnen(null)} onUebernommen={() => { setUmrechnen(null); setVersuch((v) => v + 1); }} />
      )}
      {darfAendern && entwurf && <AktenBearbeiten offen={bearbeitet} titel="Benutzer bearbeiten" geaendert={geaendert} speichert={speichert}
        onSchliessen={() => setBearbeitet(false)} onVerwerfen={() => { setEntwurf(alsEntwurf(p)); setSpeicherFehler(null); }}>
        <StammdatenFormular
          entwurf={entwurf}
          setEntwurf={setEntwurf}
          rollen={ROLES.filter((r) => r !== 'Administrator' || p.role === r || (canManageAdmins(user.role) && !einblick))}
          eigenesKonto={eigenesKonto}
          adminrolleFest={!!einblick && p.role === 'Administrator'}
          geaendert={geaendert}
          speichert={speichert}
          fehler={speicherFehler}
          onSpeichern={() => void speichern()}
          eintritt={entwurf.eintritt}
          onVerwerfen={() => setEntwurf(alsEntwurf(p))}
          gespeichert={p}
        />
      </AktenBearbeiten>}

      <ConfirmDialog
        open={!!jugendschutz}
        title={`${p.name} ist unter 18`}
        confirmLabel="Trotzdem speichern"
        confirmTone="primary"
        message="Für Jugendliche gelten engere Grenzen der Arbeitszeit (KJBG). Gespeichert wird trotzdem; Buchungen über der Grenze zeigt die Mitarbeiterübersicht als Verstoß."
        onCancel={() => setJugendschutz(null)}
        onConfirm={async () => {
          setJugendschutz(null);
          await speichern(true);
        }}
      >
        <ul className="space-y-1 text-fliess text-ink">
          {(jugendschutz ?? []).map((h) => <li key={h}>{h}</li>)}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog
        open={neuesPasswortFragen}
        title="Neues Startpasswort vergeben?"
        confirmLabel="Vergeben"
        message={`Das bisherige Passwort von ${p.name} gilt danach nicht mehr. Jedes Gerät, auf dem ${p.name} angemeldet ist, wird abgemeldet und zeigt keine Meldungen mehr — angemeldet wird mit dem neuen Startpasswort.`}
        onCancel={() => setNeuesPasswortFragen(false)}
        onConfirm={() => {
          setNeuesPasswortFragen(false);
          void startpasswortVergeben();
        }}
      />

      <ConfirmDialog
        open={umschalten}
        title={p.active === false ? 'Benutzer aktivieren?' : 'Benutzer deaktivieren?'}
        confirmLabel={p.active === false ? 'Aktivieren' : 'Deaktivieren'}
        confirmTone={p.active === false ? 'primary' : 'danger'}
        message={
          p.active === false
            ? wiedereintritt
              // Das frühere Dienstverhältnis hält die Datenbank fest (`app.dienstverhaeltnis_fuehren`, Z-5).
              ? `${p.name} ist am ${datumAT(p.austritt!)} ausgetreten. Der Wiedereintritt beginnt neu: ein zweites Dienstverhältnis mit eigenem Zeitkonto und eigenem Urlaub — die Zeit dazwischen zählt nicht als Soll. Das bisherige bleibt mit seinen Monaten, Stundennachweisen und Lohn-Dateien, wie es ist.`
              : `${p.name} kann sich danach wieder anmelden.${p.austritt ? ` Das Austrittsdatum (${datumAT(p.austritt)}) liegt noch vor uns und wird entfernt — das Zeitkonto rechnet ohne Unterbrechung weiter.` : ''}`
            : `${p.name} kann sich danach nicht mehr anmelden und bekommt auf keinem Gerät mehr Meldungen. Alle bisherigen Zeiteinträge bleiben erhalten.`
        }
        gesperrt={p.active !== false ? !!austrittUngueltig : wiederFehler !== null}
        onCancel={() => setUmschalten(false)}
        onConfirm={async () => {
          const naechster = p.active === false;
          /*
            MIT DEM AUSTRITT (E87): Soll und Saldo rechnen bis zu diesem Tag,
            danach lässt sich nicht buchen und nicht einplanen. Beim
            Aktivieren fällt er weg — sonst endete das Zeitkonto weiter am
            alten Tag.
          */
          await updateUserProfile(
            p.uid,
            !naechster ? { active: false, austritt: austrittWahl || null }
              // Neu beginnen: Eintritt und Saldo-Start am Tag der Rückkehr, Startwerte wie bei einer Anlage.
              : wiedereintritt ? {
                active: true, austritt: null, eintritt: wiederTag, appStartDate: wiederTag,
                initialOvertime: zahlOderVorgabe(wiederSaldo, 0), initialVacationDays: zahlOderNull(wiederUrlaub),
              }
                : { active: true, austritt: null },
          );
          setUmschalten(false);
          setVersuch((v) => v + 1);
          toast.success(naechster ? 'Benutzer aktiviert' : 'Benutzer deaktiviert');
        }}
      >
        {p.active !== false && (
          <div className="mt-3">
            <InputField
              id="b-austritt-deaktivieren"
              label="Letzter Arbeitstag"
              type="date"
              value={austrittWahl}
              min={p.eintritt ?? p.appStartDate ?? undefined}
              onChange={(e) => setAustrittWahl(e.target.value)}
              aria-describedby="b-austritt-deaktivieren-hinweis"
            />
            {austrittUngueltig
              ? <p id="b-austritt-deaktivieren-hinweis" role="alert" className="mt-1 text-meta text-danger">{austrittUngueltig}</p>
              : <p id="b-austritt-deaktivieren-hinweis" className="mt-1 text-meta text-ink-muted">Bis zu diesem Tag rechnen Soll und Saldo. Leer lassen, wenn er noch nicht feststeht.</p>}
            {/* Austritt in einem Zug (Z2): was danach noch offen ist, bevor deaktiviert wird. */}
            {austrittWahl && !austrittUngueltig && (
              <div className="mt-3"><AustrittFolgen uid={p.uid} tag={austrittWahl} urlaubsweg={urlaubsweg} /></div>
            )}
          </div>
        )}
        {wiedereintritt && (
          <div className="mt-3 flex flex-col gap-3">
            <InputField
              id="b-wiedereintritt" label="Wiedereintritt (erster Arbeitstag)" type="date" pflicht
              value={wiederTag} onChange={(e) => setWiederTag(e.target.value)}
            />
            <ZahlFeld id="b-wieder-saldo" label="Start-Saldo (Stunden)" negativ value={wiederSaldo} onChange={setWiederSaldo} />
            <InputField
              id="b-wieder-urlaub" label="Urlaub im ersten Jahr" tastatur="vorzeichen"
              pflicht={wiederImSelbenJahr} placeholder={wiederImSelbenJahr ? undefined : 'leer = voller Anspruch'}
              value={wiederUrlaub} onChange={(e) => setWiederUrlaub(e.target.value)}
            />
            {wiederUrlaubFehlt && (
              <p className="text-meta text-ink-muted">Für dieses Urlaubsjahr gab es schon einen Anspruch — deshalb bitte angeben, wie viele Tage neu dazukommen.</p>
            )}
            {wiederVorschlag !== null && !wiederUrlaub.trim() && (
              <Button variant="ghost" onClick={() => setWiederUrlaub(zahlAlsText(wiederVorschlag))}>
                Anteilig bis zum Ende des Urlaubsjahres: {tageZahl(wiederVorschlag)} Tage übernehmen
              </Button>
            )}
            {wiederFehler && wiederTag && <p role="alert" className="text-meta text-danger">{wiederFehler}</p>}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** Die Stammdaten für alle, die sie nicht ändern dürfen. */
function StammdatenLesen({ p, teil }: { p: AppUser; teil: 'profil' | 'zeitkonto' | 'rechte' | 'konto' }) {
  return <AktenAngaben>
    {teil === 'konto' && <>
      {istBenutzerkonto(p.email) ? (
        <Angabe wort="Benutzername">{kontoAnzeige(p.email)}</Angabe>
      ) : (
        <Angabe wort="E-Mail"><MailLink adresse={p.email} /></Angabe>
      )}
    </>}
    {teil === 'profil' && <>
      <Angabe wort="Einstufung">
        {p.einstufung ? (
          <span>
            <Angaben teile={[
              einstufungText(p, todayStr()),
              p.einstufung === 'lehrling' && p.stundenInsBudget === false && 'Stunden nicht im Projekt-Budget',
            ]} />
          </span>
        ) : (
          <span className="text-ink-muted">nicht festgelegt — zählt wie Facharbeiter</span>
        )}
      </Angabe>
      {p.einstufung === 'lehrling' && p.lehrbeginn && p.lehrzeitMonate && <>
        <Angabe wort="Lehrbeginn">{fmtDatum(p.lehrbeginn)}</Angabe>
        <Angabe wort="Lehrzeit bis">{fmtDatum(lehrzeitEnde(p.lehrbeginn, p.lehrzeitMonate))}</Angabe>
      </>}
      {p.personalnummer && <Angabe wort="Personalnummer"><Nummer>{p.personalnummer}</Nummer></Angabe>}
      <Angabe wort="Eintrittsdatum">{fmtDatum(p.eintritt ?? p.appStartDate)}</Angabe>
      {p.austritt && <Angabe wort="Austrittsdatum">{fmtDatum(p.austritt)}</Angabe>}
    </>}
    {teil === 'rechte' && <>
      <Angabe wort="Rolle">{p.role}</Angabe>
      {mitBueroFreigaben(p.role) && (
        <>
          <Angabe wort="Kunden pflegen">{p.kundenPflegen ? 'ja' : 'nein'}</Angabe>
          <Angabe wort="Angebote schreiben">{p.angeboteSchreiben ? 'ja' : 'nein'}</Angabe>
        </>
      )}
      {mitLagerFreigaben(p.role) && (
        <>
          <Angabe wort="Katalog einspielen">{p.katalogEinspielen ? 'ja' : 'nein'}</Angabe>
          <Angabe wort="Einkaufspreise sehen">{p.einkaufSehen || p.katalogEinspielen ? 'ja' : 'nein'}</Angabe>
        </>
      )}
      {mitRechnungsFreigabe(p.role) && (
        <Angabe wort="Rechnungen lesen">{p.rechnungenLesen ? 'ja' : 'nein'}</Angabe>
      )}
      {mitZeitkontoWahl(p.role) && (
        <Angabe wort="Zeitkonto">{p.fuehrtZeitkonto ? 'ja' : 'nein'}</Angabe>
      )}
      <Angabe wort="Zustand">
        {p.active === false
          ? <Zustand stand="storniert">Deaktiviert</Zustand>
          : <Zustand stand="gut">Aktiv</Zustand>}
      </Angabe>
    </>}
    {teil === 'zeitkonto' && <>
      <Angabe wort="Zeitkonto">{fuehrtZeitkonto(p) ? 'wird geführt' : 'kein Zeitkonto'}</Angabe>
      <Angabe wort="Saldo-Startdatum">{fmtDatum(p.appStartDate)}</Angabe>
      <Angabe wort="Start-Saldo (Stunden)">
        {p.initialOvertime != null ? <Nummer>{fmtStunden(p.initialOvertime)}</Nummer> : null}
      </Angabe>
      <Angabe wort={urlaubsfeldName(p)}>
        {p.initialVacationDays != null ? (
          <Nummer>{tageZahl(p.initialVacationDays)}</Nummer>
        ) : (
          // Nicht „0": leer heisst hier voller Jahresanspruch, und der
          // Unterschied entscheidet über jeden Urlaubsantrag.
          <span className="text-ink-muted">nicht angegeben — voller Jahresanspruch</span>
        )}
      </Angabe>
    </>}
  </AktenAngaben>;
}

interface FormularProps {
  entwurf: BenutzerEntwurf;
  /** Für den Hinweis bei einem Lehrbeginn vor dem Eintritt (Runde 3, G18). */
  eintritt: string;
  setEntwurf: (e: BenutzerEntwurf) => void;
  rollen: readonly Role[];
  eigenesKonto: boolean;
  /** Im Einblick des Supports: die Rolle Administrator gibt und nimmt er nicht (`app.adminrolle_geschuetzt`). */
  adminrolleFest: boolean;
  geaendert: boolean;
  speichert: boolean;
  fehler: string | null;
  onSpeichern: () => void;
  onVerwerfen: () => void;
  /** Der gespeicherte Stand — für den Hinweis bei einer Umstufung (Runde 3, M13). */
  gespeichert: AppUser;
}

/** Dieselben Stammdaten, bearbeitbar. */
function StammdatenFormular({
  entwurf, setEntwurf, rollen, eigenesKonto, adminrolleFest,
  geaendert, speichert, fehler, onSpeichern, onVerwerfen, gespeichert, eintritt,
}: FormularProps) {
  const setze = <F extends keyof BenutzerEntwurf>(feld: F, wert: BenutzerEntwurf[F]) =>
    setEntwurf({ ...entwurf, [feld]: wert });
  const adminrolleGrund = adminrolleFest ? 'Die Rolle Administrator vergibt und entzieht nur ein Administrator des Betriebs.' : undefined;

  return (
    <div className="formular flex flex-col gap-4">
      <FormGrid>
        <InputField
          id="b-name" label="Name" pflicht value={entwurf.name}
          onChange={(e) => setze('name', e.target.value)}
        />
        {/*
          DIE E-MAIL IST DAS ANMELDEKONTO. Sie hier zu ändern hiesse, ein
          zweites Konto anzulegen und das erste stehen zu lassen — sie steht
          deshalb nur da.
        */}
        {istBenutzerkonto(entwurf.email) ? (
          <InputField
            id="b-mail" label="Benutzername" value={kontoAnzeige(entwurf.email)} disabled
            title="Der Benutzername ist das Anmeldekonto und kann hier nicht geändert werden."
            onChange={() => undefined}
          />
        ) : (
          <InputField
            id="b-mail" label="E-Mail" type="email" value={entwurf.email} disabled
            title="Die E-Mail-Adresse ist das Anmeldekonto und kann hier nicht geändert werden."
            onChange={() => undefined}
          />
        )}
        {/*
          DIE EIGENE ROLLE ÄNDERT EINE ZWEITE LEITUNG — wie beim Status: wer
          sich selbst aus der Leitung nimmt, kann es nicht mehr zurückstellen,
          und bei nur einer Leitung ist der Betrieb draussen. Die Datenbank
          zieht dieselbe Grenze (`app.eigene_rolle_geschuetzt`).
        */}
        <SelectField
          id="b-rolle" label="Rolle" value={entwurf.role}
          disabled={eigenesKonto || adminrolleFest}
          title={eigenesKonto ? 'Die eigene Rolle ändert eine zweite Leitung.' : adminrolleGrund}
          onChange={(e) => setze('role', e.target.value as Role)}
        >
          {rollen.map((r) => <option key={r} value={r}>{r}</option>)}
        </SelectField>
        <SelectField
          id="b-status" label="Status" value={entwurf.active ? 'aktiv' : 'inaktiv'}
          disabled={eigenesKonto}
          title={eigenesKonto ? 'Das eigene Konto lässt sich nicht deaktivieren.' : undefined}
          onChange={(e) => setze('active', e.target.value === 'aktiv')}
        >
          <option value="aktiv">Aktiv</option>
          <option value="inaktiv">Deaktiviert</option>
        </SelectField>
        <InputField
          id="b-personalnummer" label="Personalnummer" value={entwurf.personalnummer} maxLength={20}
          placeholder="wie im Lohnprogramm" autoComplete="off"
          onChange={(e) => setze('personalnummer', e.target.value)}
        />
      </FormGrid>

      <EinstufungFelder form={entwurf} setForm={setEntwurf} idPrefix="b" gespeichert={gespeichert} eintritt={eintritt} />

      {/*
        NUR DORT, WO DER HAKEN ETWAS BEDEUTET. Die Leitung pflegt Kunden
        ohnehin, Monteure nie (siehe `darfKundenPflegen`) — ein Haken, der bei
        ihnen nichts bewirkt, wäre eine Einstellung, die lügt.
      */}
      {mitBueroFreigaben(entwurf.role) && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <Schalter
              id="b-kunden"
              label="Darf Kunden anlegen und ändern"
              an={entwurf.kundenPflegen}
              onChange={(wert) => setze('kundenPflegen', wert)}
            />
          </div>
          <InfoHint about="Kunden anlegen und ändern">
            Kunden anlegen, bearbeiten, löschen und aus einer Datei übernehmen. Baustellen einem
            Kunden zuordnen bleibt bei der Leitung, die Kunden ohnehin pflegen darf.
          </InfoHint>
        </div>
      )}
      {mitBueroFreigaben(entwurf.role) && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <Schalter
              id="b-angebote"
              label="Darf Angebote schreiben und versenden"
              an={entwurf.angeboteSchreiben}
              onChange={(wert) => setze('angeboteSchreiben', wert)}
            />
          </div>
          <InfoHint about="Angebote schreiben und versenden">
            Angebote lesen, schreiben, überarbeiten, versenden, als abgelehnt markieren und verwerfen, auch aus dem
            Auftragseingang. Annehmen, eine Annahme zurücknehmen, der Annahme-Link und das endgültige
            Löschen bleiben bei der Leitung, die Angebote ohnehin schreibt.
          </InfoHint>
        </div>
      )}
      {/*
        FREIGABEN STATT NEUER ROLLEN (Testbericht 30.09.2026, M37, M38). Der
        Lagerist ist Verwaltung; die Projektleitung liest auf Wunsch die
        Rechnungen ihrer Baustellen. Die Grenze zieht die Datenbank.
      */}
      {mitLagerFreigaben(entwurf.role) && (
        <div className="space-y-1">
          <Schalter
            id="b-katalog"
            label="Darf den Katalog einspielen (DATANORM, mit Einkaufspreisen)"
            an={entwurf.katalogEinspielen}
            onChange={(wert) => setze('katalogEinspielen', wert)}
          />
          <Schalter
            id="b-einkauf"
            label="Darf Einkaufspreise sehen"
            an={entwurf.einkaufSehen || entwurf.katalogEinspielen}
            gesperrt={entwurf.katalogEinspielen}
            onChange={(wert) => setze('einkaufSehen', wert)}
          />
        </div>
      )}
      {mitRechnungsFreigabe(entwurf.role) && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <Schalter
              id="b-rechnungen"
              label="Darf die Rechnungen seiner Baustellen lesen"
              an={entwurf.rechnungenLesen}
              onChange={(wert) => setze('rechnungenLesen', wert)}
            />
          </div>
          <InfoHint about="Rechnungen lesen">
            Nur die Rechnungen der Baustellen, in deren Leitung die Person steht — lesen, nicht
            anlegen oder ändern.
          </InfoHint>
        </div>
      )}

      {/*
        DIE ZEITKONTO-FELDER STEHEN OFFEN. Im Anlege-Formular sind sie zu Recht
        eingeklappt — dort stimmen die Vorgaben meistens. Hier sind sie der
        Grund, warum jemand die Akte öffnet.
      */}
      <div className="space-y-4 border-t border-line pt-4">
        <p className="teil-titel">Zeitkonto</p>
        {/*
          Nur Geschäftsführung und Administration wählen: der angestellte
          Geschäftsführer hat ein Soll, der Inhaber meist nicht. Für alle
          anderen legt die Rolle es fest (siehe `fuehrtZeitkonto`).
        */}
        {mitZeitkontoWahl(entwurf.role) && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <Schalter
                id="b-zeitkonto"
                label="Führt ein Zeitkonto"
                an={entwurf.fuehrtZeitkonto}
                onChange={(wert) => setze('fuehrtZeitkonto', wert)}
              />
            </div>
            <InfoHint about="Zeitkonto">
              Mit Zeitkonto gibt es ein Soll und einen Saldo, die Person steht in der
              Mitarbeiterübersicht, und die Startseite meldet Tage ohne Buchung. Ohne Zeitkonto
              kann sie trotzdem Zeit buchen.
            </InfoHint>
          </div>
        )}
        <FormGrid>
          <InputField
            id="b-eintritt" label="Eintrittsdatum" hint="im Betrieb seit" type="date"
            value={entwurf.eintritt}
            max={entwurf.appStartDate || undefined}
            onChange={(e) => setze('eintritt', e.target.value)}
          />
          <InputField
            id="b-start" label="Saldo-Startdatum" hint="ab hier rechnet das Zeitkonto" type="date"
            value={entwurf.appStartDate}
            onChange={(e) => setze('appStartDate', e.target.value)}
          />
          {/*
            DER AUSTRITT (E87) — auch schon während der Kündigungsfrist: bis
            zu ihm rechnet das Soll, danach lässt sich nicht buchen und nicht
            einplanen. Das Konto bleibt aktiv, bis es jemand deaktiviert.
          */}
          <InputField
            id="b-austritt" label="Austrittsdatum" hint="letzter Arbeitstag" type="date"
            value={entwurf.austritt}
            min={entwurf.appStartDate || entwurf.eintritt || undefined}
            onChange={(e) => setze('austritt', e.target.value)}
          />
          <ZahlFeld
            id="b-saldo" label="Start-Saldo (Stunden)" negativ
            value={entwurf.initialOvertime}
            onChange={(t) => setze('initialOvertime', t)}
          />
          {/* Zwei Nachkommastellen wie in der Anlage: der aliquote Anspruch
              eines Neueintritts ist selten ein halber Tag. */}
          <ZahlFeld
            id="b-resturlaub"
            label={`${urlaubsfeldName(entwurf)} (Tage)`}
            placeholder="leer = voller Anspruch"
            value={entwurf.initialVacationDays}
            onChange={(t) => setze('initialVacationDays', t)}
          />
        </FormGrid>

        {/* Zwei Urlaubsfelder nebeneinander brauchen einen Satz dazu — „pro
            Jahr" und „beim Umstieg" sehen sonst aus wie dasselbe. */}
        {/*
          Der Satz steht für sich: die Erklärung dahinter wandert in „Hilfe zu
          dieser Seite“, und ein „Warum …“ ohne Antwort daneben wäre eine
          Frage ins Leere.
        */}
        <div className="flex flex-wrap items-center gap-2 text-meta text-ink-muted">
          <span>Urlaubstage pro Jahr gelten laut Vertrag; der Resturlaub nur im Startjahr.</span>
          <InfoHint about="Resturlaub beim Umstieg">
            <p>
              <strong>Urlaubstage pro Jahr</strong> ist der Anspruch laut Vertrag. Danach rechnet
              die App in jedem vollen Jahr.
            </p>
            <p className="mt-2">
              <strong>{urlaubsfeldName(entwurf)}</strong> gilt nur für das Jahr, in dem der Saldo
              startet. Wer im September umsteigt und schon 18 von 25 Tagen genommen hat, trägt
              hier <span>7</span> ein — sonst zeigt die App weiterhin 25, weil
              die Tage davor in keiner Buchung stehen.
            </p>
            <p className="mt-2">
              Leer lassen, wenn der Anspruch am Startdatum unangetastet war.
            </p>
          </InfoHint>
        </div>

        {/*
          Wochenstunden, Arbeitstage, Tagessoll und Urlaubstage ändern sich ab
          einem Tag (Z3) — nicht hier, sondern im Bereich „Arbeitszeit und Urlaub“.
        */}
        <p className="text-meta text-ink-muted">
          Wochenstunden, Arbeitstage, Tagessoll und Urlaubstage pro Jahr ändern sich ab einem Tag:
          im Bereich „Arbeitszeit und Urlaub“ über „Arbeitszeit ändern“ bzw. „Urlaubsanspruch ändern“.
        </p>
      </div>

      {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}

      {/*
        DER BALKEN ERSCHEINT ERST BEI EINER ÄNDERUNG — als Aktionsleiste
        (Designlinie „Fassung 3"), wie am Buchungsformular: am Telefon klebt
        sie ÜBER der Reiterleiste statt darauf, am Schreibtisch steht sie
        rechtsbündig unter dem Formular. So ist „Speichern" nach einer
        Änderung weit oben im Formular zu erreichen, ohne ans Ende zu rollen.
      */}
      <Speicherleiste geaendert={geaendert} speichert={speichert} onVerwerfen={onVerwerfen} onSpeichern={onSpeichern} />
    </div>
  );
}

/**
 * Eine Angabe der Stammdaten.
 *
 * LEER HEISST „NICHT HINTERLEGT", und das steht auch da — sonst sähe eine
 * Akte ohne Startdatum genauso aus wie eine, in der das Feld gar nicht
 * vorgesehen ist.
 */
function Angabe({ wort, children }: { wort: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{wort}</dt>
      <dd>
        {children || <span className="text-ink-muted">nicht hinterlegt</span>}
      </dd>
    </div>
  );
}
