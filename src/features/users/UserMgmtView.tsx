import { useEffect, useMemo, useState, type FormEvent } from 'react';
import NeuFormular from '@/components/NeuFormular';
import { useAmHandy } from '@/lib/breiten';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { useAuth } from '@/app/AuthContext';
import { listUsers } from '@/lib/db/users';
import { provisionUser } from '@/lib/auth/provisionUser';
import { ROLES, type AppUser, type Role } from '@/types';
import { canManageAdmins } from '@/lib/permissions';
import Fensteraktionen from '@/components/Fensteraktionen';
import Card from '@/components/Card';
import Abschnitt from '@/components/Abschnitt';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import { Zustand } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import { List, ListRow } from '@/components/ListRow';
import { InputField, SelectField, CheckboxField, FormGrid, Pflichthinweis } from '@/components/Field';
import InfoHint from '@/components/InfoHint';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import { Listenleiste, MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import { anlegeFehler } from './anlegeFehler';
import TagessollFelder from './TagessollFelder';
import EinstufungFelder from './EinstufungFelder';
import {
  WEEKDAYS, leererEntwurf, alsProfil, aliquoterAnspruch, zahlOderVorgabe, entwurfFehler,
  tagessollNachTagen, jugendschutzHinweise,
  type BenutzerEntwurf, type Eintrittsart,
} from './benutzerEntwurf';
import ConfirmDialog from '@/components/ConfirmDialog';
import { DEFAULT_VACATION_DAYS } from '@/lib/db/benutzerVorgaben';
import { tageZahl, todayStr, urlaubsjahrBeginn } from '@/lib/time';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { zahlAlsText } from '@/lib/zahl';
import { benutzernameFehler, kontoAnzeige, kunstadresse, mailAdresseFehler } from '@shared/benutzername';
import ZahlFeld from '@/components/ZahlFeld';
import { akteVorbereiten } from '@/lib/akteVorbereiten';


/** Benutzerverwaltung (GF/Admin): anlegen, Stammdaten und Rollen pflegen. */
export default function UserMgmtView() {
  const { user, company, einblick } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  /*
    DIE BELEGSCHAFT, GEMERKT (L8, 17.11.2026) — derselbe Stand, den die
    Baustellen sich merken: zurück aus einer Akte steht die Liste sofort da
    (Suche und Auswahl stehen schon in der Adresse), frisch geholt wird im
    Hintergrund.
  */
  const { anfang: gemerkt, merken } = useGemerkt<{ users: AppUser[] }>(user ? schluessel('belegschaft', user) : null);
  const [users, setUsersZustand] = useState<AppUser[]>(() => gemerkt?.users ?? []);
  const setUsers = (liste: AppUser[]) => {
    setUsersZustand(liste);
    merken({ users: liste });
  };
  const [loading, setLoading] = useState(() => gemerkt?.users === undefined);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<BenutzerEntwurf>(leererEntwurf);
  const [saving, setSaving] = useState(false);
  /*
    DAS GEBURTSDATUM GLEICH BEI DER ANLAGE (A7, 24.10.2026). Bisher kam es
    erst in der Akte — bis dahin stand ein jugendlicher Lehrling ohne die
    Grenzen des KJBG da. Bei Lehrlingen Pflicht, sonst freiwillig: auch ein
    Helfer kann unter 18 sein.
  */
  const [geburtsdatum, setGeburtsdatumFeld] = useState('');
  const [jugendschutz, setJugendschutz] = useState<string[] | null>(null);
  /*
    LISTE ZUERST — gemessen: am Telefon begann die Benutzerliste bei 932 px.
    Das ist der kürzeste Weg der vier Ansichten und trotzdem eineinhalb
    Bildschirme; angelegt wird ein Benutzer ein paarmal im Jahr, nachgesehen
    wird er dauernd. Dasselbe Muster wie in `WartungenView`.
  */
  const [formOffen, setFormOffen] = useState(false);
  // U2: am Handy steht das Anlegeformular im Blatt, nicht über der Liste.
  const amHandy = useAmHandy();
  const [showDetails, setShowDetails] = useState(false);
  /*
    TRITT DIE PERSON EIN, ODER IST SIE SCHON DA?

    Zwei verschiedene Sachverhalte, die bis zum 20.09.2026 dieselben drei
    Felder bekamen — und deren Vorbelegung nur für einen der beiden stimmte.
    `bestand` ist die Vorgabe: es ist der Fall beim Einrichten, und es ist
    genau das Verhalten von vorher.
  */
  const [eintritt, setEintritt] = useState<Eintrittsart>('bestand');
  /*
    SUCHE UND FILTER STEHEN IN DER ADRESSE (Linie „Lot“, Regeln für viele
    Daten): wer aus einer Akte zurückkommt oder ein Lesezeichen setzt, findet
    die Liste so, wie er sie verlassen hat. Ohne Angabe gilt wie bisher
    „Aktive“.
  */
  const [adresse, setAdresse] = useSearchParams();
  const suche = adresse.get('suche') ?? '';
  const statusRoh = adresse.get('status');
  const status: 'aktiv' | 'inaktiv' | 'alle' =
    statusRoh === 'inaktiv' || statusRoh === 'alle' ? statusRoh : 'aktiv';
  const setzeAdresse = (name: string, wert: string, vorgabe: string) =>
    setAdresse(
      (alt) => {
        const neu = new URLSearchParams(alt);
        if (wert === vorgabe) neu.delete(name);
        else neu.set(name, wert);
        return neu;
      },
      { replace: true },
    );
  const setSuche = (q: string) => setzeAdresse('suche', q, '');
  const setStatus = (s: typeof status) => setzeAdresse('status', s, 'aktiv');
  /** Rollen, deren Gruppe ganz gezeigt wird — sonst nach 20 Zeilen „und N weitere“. */
  const [ganz, setGanz] = useState<string[]>([]);
  /**
   * Der aliquote Vorschlag für einen Neueintritt.
   *
   * Als Funktion und nicht als abgeleiteter Wert: er wird an drei Stellen
   * gebraucht (beim Umschalten, beim Ändern des Eintrittsdatums und beim
   * Ändern des Jahresanspruchs), und an allen dreien mit FRISCHEN Werten —
   * der Zustand von React ist im selben Durchlauf noch der alte.
   */
  const aliquotArt = company?.urlaubEintrittAliquot === 'zwoelftel' ? 'zwoelftel' : 'taggenau';
  const vorschlag = (datum: string, jahresTage: string) =>
    aliquoterAnspruch(
      zahlOderVorgabe(jahresTage, DEFAULT_VACATION_DAYS),
      datum,
      // Mit dem Arbeitsjahr beginnt das erste Urlaubsjahr am Eintritt: der volle Anspruch.
      urlaubsjahrBeginn(company, { eintritt: datum }),
      aliquotArt,
    );

  /** Initialpasswort, falls die Willkommens-Mail nicht zugestellt werden konnte. */
  const [handoverPassword, setHandoverPassword] = useState<
    { name: string; pw: string; benutzername?: string; uid?: string } | null
  >(null);
  /*
    WOMIT SICH DIE PERSON ANMELDET. Neben dem Entwurf und nicht darin: die
    Akte kennt nur das fertige Konto, und `gleich()` soll dort nichts
    vergleichen, was sich nicht ändern lässt.
  */
  const [anmeldung, setAnmeldung] = useState<'email' | 'benutzername'>('email');
  const [benutzername, setBenutzername] = useState('');
  /** Ein freier Benutzername, wenn sich Adresse oder Name nicht vergeben ließen (S-8). */
  const [vorschlagName, setVorschlagName] = useState<string | null>(null);

  async function reload() {
    if (!user) return;
    setUsers(await listUsers(user.companyId));
  }
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(reload);

  useEffect(() => {
    if (!user) return;
    listUsers(user.companyId)
      .then(setUsers)
      .catch((e) => setError(grundAus(e, 'Die Benutzer konnten nicht geladen werden.')))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `setUsers` merkt nur mit; geladen wird je Benutzer einmal
  }, [user]);

  const sorted = useMemo(
    () => [...users].sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [users],
  );

  /**
   * Suche, Statusfilter und Gruppierung nach Rolle.
   *
   * Fuenfundzwanzig Namen in einer Liste sind keine Uebersicht: wer die
   * Buchhaltung sucht, liest zwanzig Monteure. Nach Rolle gruppiert steht
   * jeder dort, wo man ihn vermutet, und deaktivierte Konten lassen sich
   * ausblenden, statt zwischen den aktiven zu stehen.
   */
  const gefiltert = useMemo(() => {
    const q = suche.trim().toLowerCase();
    return sorted.filter(
      (u) =>
        (!q || u.name.toLowerCase().includes(q)
          || kontoAnzeige(u.email).toLowerCase().includes(q)) &&
        (status === 'alle' ||
          (status === 'aktiv' ? u.active !== false : u.active === false)),
    );
  }, [sorted, suche, status]);

  const gruppen = useMemo(
    () =>
      ROLES.map((r) => ({ rolle: r, leute: gefiltert.filter((u) => u.role === r) })).filter(
        (g) => g.leute.length > 0,
      ),
    [gefiltert],
  );
  const inaktiv = useMemo(() => users.filter((u) => u.active === false).length, [users]);

  function toggleWorkday(d: number) {
    setForm((f) => ({
      ...f,
      workDays: f.workDays.includes(d)
        ? f.workDays.filter((x) => x !== d)
        : [...f.workDays, d].sort(),
      tagessoll: tagessollNachTagen(f, d),
    }));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void anlegen(false);
  }

  /** `bestaetigt`: die Rückfrage zum Jugendschutz ist beantwortet — wie in der Akte. */
  async function anlegen(bestaetigt: boolean) {
    if (!user) return;
    setSaving(true);
    setError(null);
    setVorschlagName(null);
    /*
      Die Umrechnung steht in `benutzerEntwurf.ts` und nicht hier. Die Akte
      schreibt dieselben Felder; zwei Auslegungen von „leer" wären zwei
      verschiedene Wochenstunden für denselben Menschen.
    */
    const profile = alsProfil(form);
    /*
      BEIM UMSTIEG IST DER RESTURLAUB PFLICHT (Testbericht 30.09.2026, M4).
      Leer hiess „voller Jahresanspruch" — beim Umstieg mitten im Jahr fast
      nie richtig, und niemand merkte es, bis ein Antrag durchging, der nicht
      hätte durchgehen dürfen.
    */
    if (eintritt === 'bestand' && form.initialVacationDays.trim() === '') {
      setError('Bitte den Resturlaub beim Umstieg angeben — auch 0 oder der volle Jahresanspruch ist eine Angabe.');
      setSaving(false);
      return;
    }
    // Bei einem Neueintritt sind Eintritt und Saldo-Start derselbe Tag (M6).
    profile.eintritt = eintritt === 'neu' ? form.appStartDate || null : form.eintritt || null;
    const falsch = entwurfFehler({ ...form, eintritt: profile.eintritt ?? '' });
    if (falsch) {
      setError(falsch);
      setSaving(false);
      return;
    }
    const heute = todayStr();
    if (form.einstufung === 'lehrling' && !geburtsdatum) {
      setError('Bei einem Lehrling ist das Geburtsdatum Pflicht — für die Grenzen des Jugendschutzes (KJBG).');
      setSaving(false);
      return;
    }
    if (geburtsdatum && (geburtsdatum > heute || geburtsdatum < '1900-01-01')) {
      setError('Das Geburtsdatum liegt in der Zukunft oder ist unvollständig.');
      setSaving(false);
      return;
    }
    const hinweise = bestaetigt ? [] : jugendschutzHinweise(form, geburtsdatum || null, heute);
    if (hinweise.length > 0) {
      setJugendschutz(hinweise);
      setSaving(false);
      return;
    }
    if (anmeldung === 'email') {
      const mailFalsch = mailAdresseFehler(form.email);
      if (mailFalsch) {
        setError(mailFalsch);
        setSaving(false);
        return;
      }
    }
    if (anmeldung === 'benutzername') {
      // Dieselbe Prüfung wie in der Edge Function — hier nur früher gesagt.
      const warum = benutzernameFehler(benutzername);
      if (warum) {
        setError(warum);
        setSaving(false);
        return;
      }
      profile.email = kunstadresse(benutzername);
    }
    try {
      /*
        DIESES FORMULAR LEGT NUR NOCH AN. Geändert wird in der Akte
        (`/user-mgmt/:uid`) — dort, wo die Person auch steht, und mit
        offenen Zeitkonto-Feldern statt eines zweiten Aufklappens.
      */
      const res = await provisionUser(user.companyId, profile, geburtsdatum || null);
      // Weiter geht es in der Akte (D4-C3); wer in der Liste bleibt, legt gleich die nächste Person an.
      const zurAkte = { label: 'Akte öffnen', onClick: () => navigate(`/user-mgmt/${res.uid}`) };
      if (res.mailSent) {
        toast.success(`${form.name} angelegt — Passwort-Mail versendet`, zurAkte);
      } else {
        toast.success(`${form.name} angelegt`, zurAkte);
        setHandoverPassword({
          name: form.name,
          pw: res.tempPassword,
          uid: res.startpasswortNoetig ? res.uid : undefined,
          benutzername: res.benutzerkonto ? kontoAnzeige(profile.email) : undefined,
        });
      }
      setForm(leererEntwurf());
      setGeburtsdatumFeld('');
      setAnmeldung('email');
      setBenutzername('');
      setEintritt('bestand');
      setShowDetails(false);
      setFormOffen(false);
      await reload();
    } catch (err) {
      setError(anlegeFehler(err, false));
      setVorschlagName((err as { vorschlag?: string }).vorschlag ?? null);
    } finally {
      setSaving(false);
    }
  }

  if (!user) return null;

  /** Formular zu, Entwurf weg — derselbe Weg für „Abbrechen“ und das Schließen des Blatts. */
  function formSchliessen() {
    setFormOffen(false);
    setForm(leererEntwurf());
    setAnmeldung('email');
    setBenutzername('');
    setVorschlagName(null);
  }

  return (
    // Abstände der Designlinie „Fassung 3": 12 px am Telefon, 20 px am Schreibtisch.
    <div className="space-y-3 lg:space-y-5">
      <PageHeader
        ort="Team"
        title="Benutzerverwaltung"
        subtitle="Benutzer anlegen, Rollen und Zeitkonten pflegen"
        /*
          DIE HILFE STEHT AUCH OHNE FORMULAR (Testbericht Runde 6, G5). Bis
          dahin kamen alle Erklärungen dieser Seite aus den „i“ des Formulars
          „Benutzer anlegen“ — in der Liste gab es keine, und das Zeichen
          fehlte als einziges unter den Hauptseiten.
        */
        hilfe={
          <>
            Die Liste zeigt die Belegschaft nach Rolle, zuerst die aktiven Konten; „Deaktivierte“
            zählt die gesperrten. Gesucht wird nach Name, E-Mail oder Benutzername. Eine Zeile öffnet
            die Akte der Person mit Profil, Arbeitszeit und Urlaub sowie Zugang und Rechten; dort wird
            auch bearbeitet. Gelöscht wird kein Konto: wer ausscheidet, wird deaktiviert, damit Zeiten
            und Scheine bleiben; was keiner Aufbewahrung unterliegt, entfernt die Löschung unter
            „Datenschutz“ in der Akte. „Benutzer anlegen“ fragt, ob die Person neu eintritt oder schon
            im Betrieb ist — davon hängt der Resturlaub ab. Die Rolle Administrator vergibt nur ein
            Administrator.
          </>
        }
        action={
          // Der Support legt niemanden an: `mitarbeiter-anlegen` verlangt ein eigenes Profil im
          // Betrieb und wies ihn erst nach dem ganzen Formular ab.
          formOffen || einblick ? undefined : (
            // „Benutzer anlegen“ wie der Knopf am Ende des Formulars: dieselbe
            // Handlung heisst an beiden Stellen gleich (Linie „Lot“).
            <Button onClick={() => setFormOffen(true)}>Benutzer anlegen</Button>
          )
        }
      />

      {/*
        KEINE KENNZAHLEN „BENUTZER / AKTIV / AUSSENDIENST“ MEHR (Analyse
        03.10.2026, Paket 1). Die Liste darunter zeigt dieselben Leute nach
        Rolle gruppiert, der Filter die Deaktivierten.
      */}

      {handoverPassword && (
        <Hinweiszeile stufe="warn" role="alert">
          <p className="font-semibold text-ink-deep">
            {handoverPassword.uid ? `Profil für ${handoverPassword.name} wiederhergestellt` : handoverPassword.benutzername
              ? `Zugangsdaten für ${handoverPassword.name}`
              : 'Willkommens-Mail konnte nicht gesendet werden'}
          </p>
          {handoverPassword.uid ? (
            <p className="mt-1">Das frühere Anfangspasswort ist nicht mehr verfügbar. {handoverPassword.benutzername
              ? 'Bitte in der Mitarbeiterakte ein neues Startpasswort vergeben.'
              : 'Die Passwort-Mail konnte nicht gesendet werden. Bitte den Versand in der Mitarbeiterakte erneut versuchen.'} <Link className="underline" to={`/user-mgmt/${handoverPassword.uid}`}>Zur Mitarbeiterakte</Link>.</p>
          ) : <p className="mt-1">
            Bitte {handoverPassword.name} dieses Startpasswort persönlich weitergeben. Es wird
            nur jetzt angezeigt
            {handoverPassword.benutzername
              ? ' — beim ersten Anmelden vergibt die Person ein eigenes:'
              : ':'}
          </p>}
          {handoverPassword.benutzername && (
            <p className="mt-2 text-fliess text-ink">
              Benutzername:{' '}
              <span className="select-all font-semibold">{handoverPassword.benutzername}</span>
            </p>
          )}
          {!handoverPassword.uid && <p data-testid="startpasswort" className="mt-2 select-all text-lg font-semibold text-ink-deep">{handoverPassword.pw}</p>}
          <Button variant="ghost" className="mt-2" onClick={() => setHandoverPassword(null)}>
            Verstanden
          </Button>
        </Hinweiszeile>
      )}

      {/*
        DER FEHLER STEHT AUSSERHALB DES FORMULARS, und das ist eine Korrektur.

        `error` trägt ZWEI Dinge: das gescheiterte Laden der Liste (Zeile 55)
        und das gescheiterte Anlegen. Angezeigt wurde er nur INNEN — solange
        das Formular immer offen stand, fiel das nicht auf. Mit dem
        zugeklappten Formular wäre ein Ladefehler unsichtbar geworden: die
        Liste bliebe leer und niemand erführe, warum.

        Gefunden hat das `UserMgmtView.test.tsx`, nicht das Nachdenken.

        Bei offenem Formular steht er dagegen dort, über den Knöpfen: am Handy
        ist es ein Blatt, und die Meldung lag dahinter (24.12.2026).
      */}
      {error && !formOffen && <ErrorState message={error} />}

      {/*
        „BENUTZER ANLEGEN“ AM HANDY ALS BLATT VON UNTEN (U2, Durchsicht
        15.11.2026): vorher klappte das Formular über der Liste auf, und die
        Belegschaft rutschte eine Bildschirmhöhe nach unten. Ab dem Tablet
        steht es wie bisher als Blatt über der Liste.
      */}
      {(formOffen || amHandy) && (
      <NeuFormular titel="Neuen Benutzer anlegen" offen={formOffen} onSchliessen={formSchliessen}>
        {/* Formular der Linie: einspaltig geführt, höchstens 560 px (Regel 9). */}
        <form onSubmit={submit} className="formular space-y-4">
          <FormGrid>
            <InputField id="uname" label="Name" value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} required pflicht />
            <SelectField id="uanmeldung" label="Anmeldung mit" value={anmeldung}
              onChange={(e) => setAnmeldung(e.target.value as 'email' | 'benutzername')}>
              <option value="email">E-Mail-Adresse</option>
              <option value="benutzername">Benutzername</option>
            </SelectField>
            {anmeldung === 'email' ? (
              <InputField id="uemail" label="E-Mail" type="email" value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required pflicht />
            ) : (
              <div className="flex flex-col gap-1">
                {/*
                  KLEIN GESCHRIEBEN BEIM TIPPEN, nicht erst beim Speichern:
                  was hier steht, ist genau das, was der Monteur später
                  eintippt — und das soll er so auch weitergesagt bekommen.
                */}
                <InputField id="ubenutzername" label="Benutzername" value={benutzername}
                  autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  placeholder="z. B. manfred.huber"
                  onChange={(e) => setBenutzername(e.target.value.toLowerCase().trim())}
                  required pflicht />
                <p className="flex flex-wrap items-center text-meta text-ink-muted">
                  Ohne E-Mail: das Startpasswort gibst du persönlich weiter.
                  <InfoHint about="Benutzername">
                    Erlaubt sind Kleinbuchstaben a–z, Ziffern, Punkt, Bindestrich und
                    Unterstrich, 3 bis 40 Zeichen — also „ue“ statt „ü“. Der Name gilt über
                    alle Betriebe in Senklot; ist er schon vergeben, einfach einen anderen
                    wählen. Ein vergessenes Passwort lässt sich nicht per Mail zurücksetzen:
                    Geschäftsführung oder Administrator vergeben in der Benutzerakte ein
                    neues Startpasswort. Auf eine E-Mail-Adresse umstellen lässt sich das Konto
                    später in der Akte.
                  </InfoHint>
                </p>
              </div>
            )}
            <SelectField id="urole" label="Rolle" value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {/* Die Rolle Administrator vergibt nur ein Administrator.
                  Sonst koennte sich eine Geschaeftsfuehrung selbst zum
                  Superuser machen. Dieselbe Grenze steht im Trigger
                  `users_adminrolle` — hier wird sie nur sichtbar gemacht. */}
              {ROLES.filter((r) => r !== 'Administrator' || canManageAdmins(user.role)).map(
                (r) => <option key={r} value={r}>{r}</option>,
              )}
            </SelectField>
            <SelectField id="uactive" label="Status" value={form.active ? 'aktiv' : 'inaktiv'}
              onChange={(e) => setForm({ ...form, active: e.target.value === 'aktiv' })}>
              <option value="aktiv">Aktiv</option>
              <option value="inaktiv">Deaktiviert</option>
            </SelectField>
          </FormGrid>

          {/* Die Einstufung bestimmt den Satz der Stunden, nicht die Rechte (4.1). */}
          <EinstufungFelder
            form={form}
            setForm={setForm}
            idPrefix="u"
            // Beim Neueintritt ist der Saldo-Start der Eintritt (M6).
            eintritt={eintritt === 'neu' ? form.appStartDate : form.eintritt}
          />
          <FormGrid>
            <InputField
              id="ugeburtsdatum" type="date"
              label="Geburtsdatum"
              hint="für den Jugendschutz"
              value={geburtsdatum} onChange={(e) => setGeburtsdatumFeld(e.target.value)}
              pflicht={form.einstufung === 'lehrling'}
            />
          </FormGrid>

          {/* Zeitkonto-Details sind vorbelegt — für den Normalfall reicht oben. */}
          {/*
            DIE WAHL STEHT AUSSERHALB DES AUFKLAPPERS, und das ist der Punkt.

            Die Zeitkonto-Felder sind eingeklappt — wer sie nie öffnet, bekam
            bisher stillschweigend die Vorbelegung. Für einen Bestandsmitarbeiter
            ist das richtig; für einen Neueintritt bedeutete es den VOLLEN
            Jahresanspruch ab Tag eins. Wer am 1. Oktober anfängt, hatte damit
            25 Tage statt rund sechs, und es fiel erst auf, wenn er Urlaub
            einreicht, den er nicht hat. Die Frage muss deshalb gestellt
            werden, bevor jemand entscheidet, ob er aufklappt.
          */}
          <fieldset>
            <legend className="section-label mb-1">Was für ein Zugang ist das?</legend>
            <div className="flex flex-col gap-2">
              <label className="flex min-h-touch items-start gap-3 py-1">
                <input
                  type="radio"
                  name="eintritt"
                  id="eintritt-bestand"
                  className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
                  checked={eintritt === 'bestand'}
                  onChange={() => {
                    setEintritt('bestand');
                    // Zurück auf die Vorbelegung: „nicht angegeben" heisst beim
                    // Umstieg voller Jahresanspruch, und das ist hier richtig.
                    setForm((f) => ({ ...f, initialVacationDays: '', initialOvertime: '0' }));
                  }}
                />
                <span className="text-fliess">
                  <strong className="text-ink">Arbeitet schon im Betrieb</strong>
                  <span className="mt-1 block text-ink-muted">
                    Der Umstieg auf Senklot. Resturlaub und Überstundensaldo bringt die Person
                    mit — die App kann beides nicht wissen und fragt danach.
                  </span>
                </span>
              </label>
              <label className="flex min-h-touch items-start gap-3 py-1">
                <input
                  type="radio"
                  name="eintritt"
                  id="eintritt-neu"
                  className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
                  checked={eintritt === 'neu'}
                  onChange={() => {
                    setEintritt('neu');
                    setForm((f) => ({
                      ...f,
                      initialOvertime: '0',
                      initialVacationDays: zahlAlsText(
                        vorschlag(f.appStartDate, f.yearlyVacationDays).tage,
                      ),
                    }));
                  }}
                />
                <span className="text-fliess">
                  <strong className="text-ink">Tritt neu ein</strong>
                  <span className="mt-1 block text-ink-muted">
                    Bringt nichts mit. Für das angebrochene erste Urlaubsjahr schlägt die App
                    den aliquoten Anspruch vor.
                  </span>
                </span>
              </label>
            </div>

            {eintritt === 'neu' && (
              <p className="mt-3 rounded-sm border border-line bg-surface px-3 py-2 text-meta text-ink-muted">
                Vorschlag für {datumAT(form.appStartDate) || 'das Eintrittsdatum'}:{' '}
                <strong className="text-ink">
                  {tageZahl(vorschlag(form.appStartDate, form.yearlyVacationDays).tage)}
                </strong>{' '}
                Tage —{' '}
                {aliquotArt === 'zwoelftel' ? (
                  <>
                    je begonnenem Monat ein Zwölftel:{' '}
                    {tageZahl(zahlOderVorgabe(form.yearlyVacationDays, DEFAULT_VACATION_DAYS))} Tage
                    Jahresanspruch × {vorschlag(form.appStartDate, form.yearlyVacationDays).monate} ÷ 12
                    (§ 2 Abs 4 Z 1 UrlG).{' '}
                  </>
                ) : (
                  <>
                    taggenau: {tageZahl(zahlOderVorgabe(form.yearlyVacationDays, DEFAULT_VACATION_DAYS))}{' '}
                    Tage Jahresanspruch × {vorschlag(form.appStartDate, form.yearlyVacationDays).restTage}{' '}
                    Kalendertage ab dem Eintritt ÷ {vorschlag(form.appStartDate, form.yearlyVacationDays).jahresTage}{' '}
                    Tage des Urlaubsjahres.{' '}
                  </>
                )}
                <strong className="text-ink">Änderbar:</strong> gilt im Betrieb eine andere Regel,
                etwa laut Kollektivvertrag, hier die Zahl anpassen.
              </p>
            )}
            {eintritt === 'bestand' && (
              <div className="mt-3 max-w-xs">
                <ZahlFeld
                  id="uvacinit"
                  label="Resturlaub beim Umstieg (Tage)"
                  pflicht
                  required
                  value={form.initialVacationDays}
                  onChange={(t) => setForm({ ...form, initialVacationDays: t })}
                />
              </div>
            )}
          </fieldset>

          {/*
            WIE „WEITERE ANGABEN“, ABER ALS KNOPF: die Felder verschwinden
            beim Zuklappen aus dem Formular. In einem zugeklappten <details>
            blieben sie darin, und ein ungültiges verstecktes Feld hielte das
            Absenden still an.
          */}
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
            className="weiteres-knopf"
          >
            {showDetails ? 'Zeitkonto-Einstellungen ausblenden' : 'Zeitkonto-Einstellungen anzeigen'}
          </button>

          {showDetails && (
            <div className="space-y-4 border-t border-line pt-4">
              <FormGrid>
                <ZahlFeld id="uhours" label="Wochenstunden"
                  value={form.weeklyTargetHours}
                  disabled={Object.keys(form.tagessoll).length > 0}
                  onChange={(t) => setForm({ ...form, weeklyTargetHours: t })} />
                <ZahlFeld id="uvac" label="Urlaubstage pro Jahr"
                  value={form.yearlyVacationDays}
                  onChange={(jahresTage) => {
                    setForm((f) => ({
                      ...f,
                      yearlyVacationDays: jahresTage,
                      // Der Vorschlag hängt am Jahresanspruch — ihn stehen zu
                      // lassen hiesse, eine Zahl aus einer alten Rechnung zu
                      // zeigen.
                      ...(eintritt === 'neu'
                        ? { initialVacationDays: zahlAlsText(vorschlag(f.appStartDate, jahresTage).tage) }
                        : {}),
                    }));
                  }} />
                {/*
                  EINTRITT UND SALDO-START GETRENNT (Testbericht 30.09.2026,
                  M6). Beim Umstieg ist der Eintritt oft Jahre her; ohne eigenes
                  Feld stand danach nur noch der Tag des Umstiegs in der Akte.
                */}
                {eintritt === 'bestand' && (
                  <InputField
                    id="ueintritt"
                    label="Eintrittsdatum"
                    hint="im Betrieb seit"
                    type="date"
                    value={form.eintritt}
                    max={form.appStartDate || undefined}
                    onChange={(e) => setForm({ ...form, eintritt: e.target.value })}
                  />
                )}
                <InputField
                  id="ustart"
                  label={eintritt === 'neu' ? 'Eintrittsdatum' : 'Saldo-Startdatum'}
                  hint={eintritt === 'neu' ? undefined : 'ab hier rechnet das Zeitkonto'}
                  type="date"
                  value={form.appStartDate}
                  onChange={(e) => {
                    const datum = e.target.value;
                    setForm((f) => ({
                      ...f,
                      appStartDate: datum,
                      ...(eintritt === 'neu'
                        ? { initialVacationDays: zahlAlsText(vorschlag(datum, f.yearlyVacationDays).tage) }
                        : {}),
                    }));
                  }} />
                {/*
                  KEIN STARTSALDO BEIM NEUEINTRITT. Wer eintritt, bringt keine
                  Überstunden mit — ein Feld, in das nur eine 0 gehört, ist
                  eine Gelegenheit für einen Tippfehler und sonst nichts.
                */}
                {eintritt === 'bestand' && (
                  <ZahlFeld id="uinit" label="Start-Saldo (Stunden)" negativ
                    value={form.initialOvertime}
                    onChange={(t) => setForm({ ...form, initialOvertime: t })} />
                )}
                {/*
                  ZWEI NACHKOMMASTELLEN, NICHT HALBE TAGE. Hier stand
                  `step="0.5"` — und der eigene Vorschlag der App verstösst
                  dagegen: 25 × 4/12 sind 8,33 Tage. Solange der Aufklapper zu
                  ist, steht das Feld nicht im Formular und der Browser prüft
                  es nicht; wer ihn öffnete, bekam eine Maske, die den von ihr
                  selbst vorgeschlagenen Wert abwies.
                */}
                {/* Beim Umstieg steht der Resturlaub oben als Pflichtfeld (M4). */}
                {eintritt === 'neu' && (
                  <ZahlFeld
                    id="uvacinit"
                    label="Urlaub im ersten Jahr (Tage)"
                    value={form.initialVacationDays}
                    onChange={(t) => setForm({ ...form, initialVacationDays: t })} />
                )}
              </FormGrid>
              {/* Zwei Urlaubsfelder nebeneinander brauchen einen Satz dazu —
                  „pro Jahr" und „beim Umstieg" sehen sonst aus wie dasselbe. */}
              {/*
                Der Satz steht für sich: die Erklärung dahinter wandert in
                „Hilfe zu dieser Seite“, und ein „Warum …“ ohne Antwort daneben
                wäre eine Frage ins Leere.
              */}
              <div className="flex flex-wrap items-center gap-2 text-meta text-ink-muted">
                <span>Urlaubstage pro Jahr gelten laut Vertrag; der Resturlaub nur im Startjahr.</span>
                <InfoHint about="Resturlaub beim Umstieg">
                  <p>
                    <strong>Urlaubstage pro Jahr</strong> ist der Anspruch laut Vertrag. Danach
                    rechnet die App in jedem vollen Jahr.
                  </p>
                  <p className="mt-2">
                    <strong>Resturlaub beim Umstieg</strong> gilt nur für das Jahr, in dem der
                    Saldo startet. Wer im September umsteigt und schon 18 von 25 Tagen genommen
                    hat, trägt hier <span>7</span> ein — sonst zeigt die App
                    weiterhin 25, weil die Tage davor in keiner Buchung stehen.
                  </p>
                  <p className="mt-2">
                    War der Anspruch am Startdatum unangetastet, den vollen Jahresanspruch
                    eintragen. Beim Umstieg ist das Feld Pflicht: leer hieß früher „voller
                    Anspruch", und das stimmte selten.
                  </p>
                </InfoHint>
              </div>

              <fieldset>
                <legend className="mb-1 text-meta font-normal text-ink">Arbeitstage</legend>
                <div className="flex flex-wrap gap-x-4">
                  {WEEKDAYS.map((d) => (
                    <CheckboxField
                      key={d.value}
                      id={`wd-${d.value}`}
                      label={d.label}
                      checked={form.workDays.includes(d.value)}
                      onChange={() => toggleWorkday(d.value)}
                    />
                  ))}
                </div>
                <p className="mt-1 text-meta text-ink-muted">
                  Bestimmt das Tagessoll: Wochenstunden geteilt durch Arbeitstage.
                </p>
                <TagessollFelder form={form} setForm={setForm} />
              </fieldset>
            </div>
          )}

          {error && <ErrorState message={error} />}
          {/*
            DER AUSWEG, WENN ADRESSE ODER NAME NICHT GEHEN (S-8): beides gilt
            über alle Betriebe, weil der Anmeldedienst es einmal führt. Der
            Knopf belegt nur vor — angelegt wird erst mit „Benutzer anlegen“.
          */}
          {vorschlagName && (
            <Button type="button" variant="secondary" onClick={() => {
              setAnmeldung('benutzername');
              setBenutzername(vorschlagName);
              setVorschlagName(null);
              setError(null);
            }}>
              {anmeldung === 'email' ? `Stattdessen mit Benutzername „${vorschlagName}“` : `„${vorschlagName}“ verwenden`}
            </Button>
          )}
          <Pflichthinweis />
          {/*
            AM HANDY KLEBT DER FUSS AM BLATT (D1-B3): das Formular ist mehrere
            Bildschirme lang, „Benutzer anlegen“ lag beim Öffnen weit unter dem
            Rand. „Abbrechen“ links, die Hauptaktion rechts — in jeder Breite.
          */}
          <Fensteraktionen
            fest
            about="Neuen Benutzer anlegen"
            zweit={<Button type="button" variant="ghost" onClick={formSchliessen}>Abbrechen</Button>}
            haupt={<Button type="submit" loading={saving}>Benutzer anlegen</Button>}
          />
        </form>
      </NeuFormular>
      )}

      {/* Die Zahl erst mit der Liste — vorher stand „Benutzer (0)“ (Analyse 10.10.2026). */}
      <Card title="Benutzer" anzahl={loading ? undefined : gefiltert.length} buendig gliedert>
        {/*
          SUCHE UND FILTER ÜBER DER LISTE (Linie „Lot“): jede Liste hat eine
          Suche, der Filter steht als Segmente statt als Auswahlliste — drei
          Möglichkeiten sieht man lieber, als sie aufzuklappen.
        */}
        <Listenleiste
          reiter={
            <Segmente
              name="Benutzer nach Status filtern"
              werte={[
                { wert: 'aktiv', text: 'Aktive' },
                /* „Deaktiviert“ wie im Statusfeld der Akte (Runde 3, G5) — für
                   dieselbe Sache standen zwei Wörter auf dem Bildschirm. Die
                   Zahl stand schon vor der Listenleiste da und bleibt. */
                { wert: 'inaktiv', text: 'Deaktivierte', anzahl: inaktiv },
                { wert: 'alle', text: 'Alle' },
              ]}
              wert={status}
              onChange={setStatus}
            />
          }
          suche={{ id: 'usrsuche', wert: suche, onChange: setSuche, platzhalter: 'Name, E-Mail oder Benutzername' }}
        />
        {loading ? (
          <div className="p-4">
            <SkeletonList rows={4} />
          </div>
        ) : users.length === 0 && error ? (
          /* Nicht geladen ist nicht „noch keine“: der Fehler oben sagt, was los ist. */
          null
        ) : users.length === 0 ? (
          <EmptyState>
            Noch keine Benutzer. Lege oben den ersten Mitarbeiter an — Name,
            E-Mail und Rolle genügen.
          </EmptyState>
        ) : gefiltert.length === 0 ? (
          <EmptyState zeichnung={suche ? 'suche' : undefined} titel={suche ? 'Keine passenden Benutzer.' : undefined} action={suche ? <Button variant="secondary" onClick={() => setSuche('')}>Suche zurücksetzen</Button> : undefined}>
            {suche ? `Gesucht wurde „${suche.trim()}“ in Name, E-Mail und Benutzername.` : 'Kein Benutzer in dieser Auswahl.'}
          </EmptyState>
        ) : (
          <div>
            {gruppen.map((g) => {
              // Gruppen höchstens 20 Zeilen, dann „und N weitere anzeigen“ (Regel 4).
              const gezeigt = ganz.includes(g.rolle) ? g.leute : g.leute.slice(0, 20);
              return (
                <div key={g.rolle}>
                  <Abschnitt titel={g.rolle} anzahl={g.leute.length} />
                  <List>
                    {gezeigt.map((u) => (
                      /*
                        DIE GANZE ZEILE FÜHRT IN DIE AKTE (Linie „Lot“, Regel 3).
                        Bis zum Umbau stand dafür ein eigener Link „Akte“ am
                        Zeilenende. Passwort-Mail, Sperren und Bearbeiten
                        stehen in der Akte — auch für einen Administrator, den
                        die aufrufende Rolle nicht ändern darf: ANSEHEN darf
                        sie ihn, und die Akte sagt dort, warum nichts zu
                        ändern ist.
                      */
                      <ListRow
                        key={u.uid}
                        to={`/user-mgmt/${u.uid}`}
                        // Berührt: Baustein und Person vorab — aus dieser Zeile, ohne Anfrage (L12).
                        vorbereiten={user ? () => akteVorbereiten(`/user-mgmt/${u.uid}`, { schluessel: schluessel('benutzerakte', user, u.uid), daten: { person: u } }) : undefined}
                        pfeil
                        title={
                          <span className="flex flex-wrap items-center gap-2">
                            {u.name}
                            {/* Die Rolle steht bereits in der Gruppenueberschrift —
                                sie an jeder Zeile zu wiederholen ist Laerm. */}
                            {/* Deaktiviert mit dem Zeichen „storniert“ (Planlinie B3): gilt nicht mehr, das Wort daneben. */}
                            {u.active === false && <Zustand stand="storniert">Deaktiviert</Zustand>}
                          </span>
                        }
                        subtitle={kontoAnzeige(u.email)}
                      />
                    ))}
                  </List>
                  <MehrAnzeigen
                    anzahl={g.leute.length - gezeigt.length}
                    onClick={() => setGanz((x) => [...x, g.rolle])}
                  />
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={!!jugendschutz}
        title={`${form.name || 'Die Person'} ist unter 18`}
        confirmLabel="Trotzdem anlegen"
        confirmTone="primary"
        message="Für Jugendliche gelten engere Grenzen der Arbeitszeit (KJBG). Angelegt wird trotzdem; Buchungen über der Grenze zeigt die Mitarbeiterübersicht als Verstoß."
        onCancel={() => setJugendschutz(null)}
        onConfirm={async () => {
          setJugendschutz(null);
          await anlegen(true);
        }}
      >
        <ul className="space-y-1 text-fliess text-ink">
          {(jugendschutz ?? []).map((h) => <li key={h}>{h}</li>)}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
