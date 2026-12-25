import { useEffect, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { getPrefs, savePrefs, PREFS_DEFAULTS } from '@/lib/db/prefs';
import { getPushState, enablePush, disablePush, pushProbe, type PushState, type ProbeErgebnis } from '@/lib/push';
import { nurMeinKonto, zusatzrechte } from '@/app/navigation';
import { canProcessOrders, isGF, isMitarbeiter, isTopLevel } from '@/lib/permissions';
import Card from '@/components/Card';
import Button from '@/components/Button';
import PageHeader from '@/components/PageHeader';
import Schalter from '@/components/Schalter';
import InfoHint from '@/components/InfoHint';
import { List, ListRow } from '@/components/ListRow';
import { useToast } from '@/components/Toast';
import { ErrorState, TeilFehler } from '@/components/States';
import PushStatus from './PushStatus';
import PasswortAendern from '@/features/auth/PasswortAendern';
import ZweiFaktorKarte from './ZweiFaktorKarte';
import { istBenutzerkonto } from '@shared/benutzername';
import { grundAus } from '@/lib/fehlerGrund';
import { useModul } from '@/lib/useModule';
import MeineNachrichten from '@/features/nachrichten/MeineNachrichten';
import { useDarstellung, type Darstellung } from '@/lib/darstellung';

/** Was der Zustand für den Nutzer bedeutet — in seinen Worten, nicht in Fehlercodes. */
const PUSH_TEXT: Record<PushState, { text: string; ton: 'ok' | 'hinweis' | 'aus' }> = {
  bereit: { text: 'Dieses Gerät ist angemeldet und bekommt Meldungen.', ton: 'ok' },
  aus: { text: 'Dieses Gerät bekommt noch keine Meldungen.', ton: 'aus' },
  blockiert: {
    text:
      'Benachrichtigungen wurden für diese Seite abgelehnt. Das lässt sich nur in den ' +
      'Browsereinstellungen wieder erlauben — in der Adresszeile auf das Schloss tippen.',
    ton: 'hinweis',
  },
  'nicht-unterstuetzt': {
    text: 'Dieser Browser kann keine Push-Benachrichtigungen anzeigen.',
    ton: 'hinweis',
  },
  'ios-installation-noetig': {
    text:
      'Auf dem iPhone gibt es Benachrichtigungen nur, wenn die App zum Home-Bildschirm ' +
      'hinzugefügt wurde: in Safari auf „Teilen“ und dann „Zum Home-Bildschirm“.',
    ton: 'hinweis',
  },
  'nicht-konfiguriert': {
    text: 'Für diesen Betrieb ist der Push-Dienst noch nicht eingerichtet.',
    ton: 'hinweis',
  },
};

/** Wie die Probemeldung ausging (E69). Abgelehnt nennt Googles Code. */
const PROBE_TEXT: Record<'gesendet' | 'neu-angemeldet' | 'nicht-angemeldet', string> = {
  gesendet:
    'Google hat die Probemeldung angenommen — sie sollte gleich erscheinen. Kommt keine, hält das ' +
    'Telefon sie zurück: Mitteilungen für Senklot, Fokus oder „Nicht stören“ in seinen Einstellungen.',
  'neu-angemeldet':
    'Das Gerät war bei Google nicht mehr angemeldet und ist jetzt neu angemeldet. Die Probemeldung ist unterwegs.',
  'nicht-angemeldet': 'Das Gerät ließ sich nicht anmelden. Bitte „Auf diesem Gerät einschalten“ noch einmal versuchen.',
};

/**
 * Persönliche Benachrichtigungen. Jeder stellt für sich ein, was er bekommen
 * will — die Geschäftsführung entscheidet über Sätze, nicht über das Telefon
 * ihrer Monteure.
 *
 * Bewusst zwei getrennte Ebenen: WAS jemand bekommen will (gilt für ihn
 * überall) und OB dieses Gerät Meldungen anzeigt (gilt nur hier). Wer das
 * Telefon wechselt, verliert sonst unbemerkt seine Meldungen.
 */
export default function NotificationSettings() {
  const { user, company, einblick, reloadCompany, signOut } = useAuth();
  const toast = useToast();
  const [newOrder, setNewOrder] = useState(PREFS_DEFAULTS.notifyNewOrder ?? true);
  const [orderReady, setOrderReady] = useState(PREFS_DEFAULTS.notifyOrderReady ?? true);
  const [urgent, setUrgent] = useState(PREFS_DEFAULTS.notifyUrgentDelivery ?? true);
  const [abwesenheit, setAbwesenheit] = useState(PREFS_DEFAULTS.notifyAbwesenheit ?? true);
  const [timer, setTimer] = useState(true);
  const [angebot, setAngebot] = useState(PREFS_DEFAULTS.notifyAngebot ?? true);
  const [nachrichten, setNachrichten] = useState(PREFS_DEFAULTS.notifyNachrichten ?? true);
  const [vorschau, setVorschau] = useState(PREFS_DEFAULTS.nachrichtVorschau ?? false);
  const [einsaetze, setEinsaetze] = useState(PREFS_DEFAULTS.notifyEinsaetze ?? true);
  const [notfall, setNotfall] = useState(PREFS_DEFAULTS.notifyNotfall ?? true);
  const [push, setPush] = useState<PushState>('aus');
  const [busy, setBusy] = useState(false);
  const [probeBusy, setProbeBusy] = useState(false);
  /** Was die letzte Probemeldung ergab — bleibt stehen, bis die nächste läuft. */
  const [probe, setProbe] = useState<ProbeErgebnis | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Ein Nebenladevorgang ist ausgefallen — die Seite steht trotzdem. */
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  // Selten gebraucht — das Formular bleibt zu, bis es jemand öffnet.
  const [passwortOffen, setPasswortOffen] = useState(false);
  const [ueberallBusy, setUeberallBusy] = useState(false);

  // Wer Anforderungen bearbeitet, ist der Empfänger der Eingangsmeldung;
  // wer selbst anfordert, der der Abholmeldung. Beides zu zeigen, wenn nur
  // eines zutrifft, wäre Ballast.
  const zeigeNeueAnforderung = user ? canProcessOrders(user.role) || isGF(user.role) : false;
  const zeigeAbholbereit = user ? isMitarbeiter(user.role) : false;
  // Eilzustellungen betreffen, wer eine Baustelle verantwortet — also die
  // Projektleitung und die Geschaeftsfuehrung.
  const zeigeEil = user ? isGF(user.role) : false;
  // Die Antwort eines Kunden über den Annahme-Link (M02a) geht an die, die Angebote annehmen dürfen.
  const onlineAnnahme = useModul('angebote.online_annahme');
  const zeigeAngebot = user ? isGF(user.role) && onlineAnnahme : false;
  // Nachrichten (M10/B09): jeder, solange das Modul an ist.
  const zeigeNachrichten = useModul('nachrichten');
  /*
    Einsatzplan (E85): wer selbst eingeplant wird — seit V8 auch, wer an
    Terminen teilnimmt: Termine gehören zum Plan, und Teilnehmer kann jede
    Rolle sein.
  */
  const einsatzplanung = useModul('einsatzplanung');
  const zeigeEinsaetze = user ? einsatzplanung : false;
  // Notfall im Auftragseingang (V8): an die Führung, solange der Auftragseingang an ist.
  const eingangAn = useModul('baustellen.auftragseingang');
  const zeigeNotfall = user ? isGF(user.role) && eingangAn : false;

  useEffect(() => {
    if (!user) return;
    getPrefs(user.uid)
      .then((p) => {
        if (!p) return;
        setNewOrder(p.notifyNewOrder ?? true);
        setOrderReady(p.notifyOrderReady ?? true);
        setUrgent(p.notifyUrgentDelivery ?? true);
        setAbwesenheit(p.notifyAbwesenheit ?? true);
        setAngebot(p.notifyAngebot ?? true);
        setTimer(p.notifyZeiterfassung ?? true);
        setNachrichten(p.notifyNachrichten ?? true);
        setVorschau(p.nachrichtVorschau ?? false);
        setEinsaetze(p.notifyEinsaetze ?? true);
        setNotfall(p.notifyNotfall ?? true);
      })
      // Stumm gescheitert saehen die Schalter aus wie „steht auf Standard",
      // und wer sie danach umlegt, ueberschreibt seine eigene Einstellung mit
      // dem Standard.
      .catch(() => setNebenFehler('Deine Einstellungen'));
    getPushState(user.uid).then(setPush).catch(() => setNebenFehler('Der Zustand der Meldungen'));
  }, [user]);

  /*
    EINE Änderung, ALLE Schalter: gespeichert wird immer die ganze Auswahl,
    damit ein Schalter nie den Stand eines anderen überschreibt.
  */
  async function speichern(aenderung: Partial<{
    notifyNewOrder: boolean;
    notifyOrderReady: boolean;
    notifyUrgentDelivery: boolean;
    notifyAbwesenheit: boolean;
    notifyAngebot: boolean;
    notifyZeiterfassung: boolean;
    notifyNachrichten: boolean;
    nachrichtVorschau: boolean;
    notifyEinsaetze: boolean;
    notifyNotfall: boolean;
  }>) {
    if (!user) return;
    const vorher = {
      notifyNewOrder: newOrder,
      notifyOrderReady: orderReady,
      notifyUrgentDelivery: urgent,
      notifyAbwesenheit: abwesenheit,
      notifyAngebot: angebot,
      notifyZeiterfassung: timer,
      notifyNachrichten: nachrichten,
      nachrichtVorschau: vorschau,
      notifyEinsaetze: einsaetze,
      notifyNotfall: notfall,
    };
    const next = { ...vorher, ...aenderung };
    const setzen = (w: typeof vorher) => {
      setNewOrder(w.notifyNewOrder);
      setOrderReady(w.notifyOrderReady);
      setUrgent(w.notifyUrgentDelivery);
      setAbwesenheit(w.notifyAbwesenheit);
      setAngebot(w.notifyAngebot);
      setTimer(w.notifyZeiterfassung);
      setNachrichten(w.notifyNachrichten);
      setVorschau(w.nachrichtVorschau);
      setEinsaetze(w.notifyEinsaetze);
      setNotfall(w.notifyNotfall);
    };
    setzen(next);
    try {
      await savePrefs(user.companyId, user.uid, next);
    } catch (err) {
      /*
        DER SCHALTER ZEIGT, WAS GILT (U6). Er springt beim Tippen sofort um;
        scheitert das Speichern, steht er wieder, wo er war — sonst zeigte er
        „an“ für eine Meldung, die nie kommt.
      */
      setzen(vorher);
      setError(grundAus(err, 'Die Einstellung konnte nicht gespeichert werden.'));
    }
  }

  async function geraetAnmelden() {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      const token = await enablePush(user.companyId, user.uid);
      const state = await getPushState(user.uid);
      setPush(state);
      if (token) toast.success('Dieses Gerät bekommt jetzt Meldungen');
      else if (state === 'blockiert') setError(PUSH_TEXT.blockiert.text);
      else setError('Das Gerät konnte nicht angemeldet werden.');
    } catch (err) {
      setError(grundAus(err, 'Das Gerät konnte nicht angemeldet werden.'));
    } finally {
      setBusy(false);
    }
  }

  async function geraetAbmelden() {
    if (!user) return;
    setBusy(true);
    try {
      await disablePush(user.uid, true);
      setProbe(null);
      setPush(await getPushState(user.uid));
      toast.success('Dieses Gerät bekommt keine Meldungen mehr');
    } finally {
      setBusy(false);
    }
  }

  async function probeSenden() {
    if (!user) return;
    setProbeBusy(true);
    setProbe(null);
    setError(null);
    try {
      const ergebnis = await pushProbe(user.companyId, user.uid);
      setProbe(ergebnis);
      setPush(await getPushState(user.uid));
    } catch (err) {
      setError(grundAus(err, 'Die Probemeldung konnte nicht verschickt werden.'));
    } finally {
      setProbeBusy(false);
    }
  }

  async function ueberallAbmelden() {
    setUeberallBusy(true);
    try {
      await signOut(true);
    } catch (e) {
      toast.error(grundAus(e, 'Das Abmelden auf allen Geräten hat nicht geklappt.'));
      setUeberallBusy(false);
    }
  }

  if (!user) return null;
  const zustand = PUSH_TEXT[push];

  return (
    <div className="space-y-6">
      <PageHeader
        // Wer unter „Einstellungen“ nur sein Konto hat, kennt den Bereich nicht — im Menü steht dort „Mein Konto“ (D1-B14).
        ort={nurMeinKonto(user.role, company?.modules, zusatzrechte(user, company)) ? undefined : 'Einstellungen'}
        title="Mein Konto"
        subtitle="Benachrichtigungen, Anmeldung und Passwort"
      />

      {nebenFehler && <TeilFehler was={nebenFehler} />}

      {/*
        ERST DAS GERÄT, DANN DIE AUSWAHL, DANN DAS PASSWORT (Analyse
        03.10.2026, Paket 2). Wer hierherkommt, will meistens die Meldungen
        auf dem Telefon einschalten — das Passwort braucht man zweimal im
        Jahr. Es steht weiter auf der einzigen Unterseite, die jede Rolle
        sieht, aber hinter einem Knopf. Am Schreibtisch stehen Meldungen und
        Konto nebeneinander (V11): acht breite Blätter mit je einem Knopf
        waren vor allem Weg.
      */}
      <div className="konto-gruppen">
        <div className="space-y-6">
          <Card
            title="Dieses Gerät"
            hint="Jedes Gerät meldet sich einzeln an — Telefon und Rechner getrennt. Das ist Absicht: so entscheidest du, wo dich eine Meldung erreicht."
          >
            <p
              className={
                zustand.ton === 'ok'
                  ? 'font-normal text-success'
                  : zustand.ton === 'hinweis'
                    ? 'text-warning'
                    : 'text-ink-muted'
              }
            >
              {zustand.text}
            </p>

            {(push === 'aus' || push === 'bereit') && (
              <div className="fuss-aktionen mt-4">
                {push === 'bereit' ? (
                  <>
                    <Button variant="ghost" loading={busy} disabled={probeBusy} onClick={() => void geraetAbmelden()}>
                      Auf diesem Gerät abschalten
                    </Button>
                    <Button variant="secondary" loading={probeBusy} disabled={busy} onClick={() => void probeSenden()}>
                      Probemeldung senden
                    </Button>
                  </>
                ) : (
                  <Button loading={busy} onClick={() => void geraetAnmelden()}>
                    Auf diesem Gerät einschalten
                  </Button>
                )}
              </div>
            )}

            {probe && (probe.art === 'gesendet' || probe.art === 'neu-angemeldet') && (
              <p role="status" className="mt-3 text-meta text-ink-muted">{PROBE_TEXT[probe.art]}</p>
            )}
            {probe && (probe.art === 'abgelehnt' || probe.art === 'nicht-angemeldet') && (
              <div className="mt-3">
                <ErrorState message={probe.art === 'abgelehnt' ? `Google hat die Probemeldung abgelehnt (${probe.code}).` : PROBE_TEXT['nicht-angemeldet']} />
              </div>
            )}

            {error && (
              <div className="mt-3">
                <ErrorState message={error} />
              </div>
            )}

            {/*
              NUR FÜR DIE FÜHRUNG, aus demselben Grund wie die Lauf-Warnung auf der
              Startseite: ein Monteur kann an einem gestörten Versand nichts ändern,
              und „drei Meldungen kamen nicht durch" wäre für ihn eine Beunruhigung
              ohne Handlungsmöglichkeit.
            */}
            {isGF(user.role) && <PushStatus />}
          </Card>

          <Card
            title="Wovon möchtest du erfahren?"
            hint="Die Auswahl gilt für dich auf allen Geräten und wird sofort gespeichert."
          >
            {/* Schalter, keine Kästchen (U6, E3): jede Zeile gilt beim Tippen, es gibt nichts zu speichern. */}
            <div className="formular">
              {zeigeNeueAnforderung && (
                <Schalter id="n-new-order" label="Eine neue Materialanforderung geht ein" an={newOrder} onChange={(an) => void speichern({ notifyNewOrder: an })} />
              )}
              {/* M11: der Storno ist derselbe Stand SEINER Anforderung — keine eigene Einstellung. */}
              {zeigeAbholbereit && (
                <Schalter
                  id="n-order-ready"
                  label="Mein angefordertes Material ist abholbereit"
                  an={orderReady}
                  onChange={(an) => void speichern({ notifyOrderReady: an })}
                  zusatz={<InfoHint about="Abholbereit">
                    Auch wenn das Lager die Bestellung beim Großhändler storniert — mit Grund. Es wird dann
                    neu beschafft.
                  </InfoHint>}
                />
              )}
              {zeigeEil && (
                <Schalter
                  id="n-urgent"
                  label="Eilzustellung für meine Baustellen"
                  an={urgent}
                  onChange={(an) => void speichern({ notifyUrgentDelivery: an })}
                  zusatz={<InfoHint about="Eilzustellungen">
                    Zwei Meldungen je Anforderung: sobald sie eingeht, und noch einmal, sobald das
                    Material abholbereit ist.
                  </InfoHint>}
                />
              )}
              {/*
                FÜR JEDE ROLLE: jeder kann Urlaub oder Zeitausgleich beantragen
                und bekommt die Entscheidung gemeldet.
              */}
              <Schalter
                  id="n-abwesenheit"
                  label="Urlaub, Zeitausgleich und Krankmeldungen"
                  an={abwesenheit}
                  onChange={(an) => void speichern({ notifyAbwesenheit: an })}
                  zusatz={<InfoHint about="Abwesenheiten">
                  Du erfährst, wenn über deinen Antrag entschieden ist. Wer Urlaub genehmigt, bekommt
                  neue Anträge gemeldet; Buchhaltung und Geschäftsführung zusätzlich Krankmeldungen.
                </InfoHint>}
                />
              <Schalter id="n-timer" label="Zeiterfassung: Timer und Korrekturanträge" an={timer} onChange={(an) => void speichern({ notifyZeiterfassung: an })} />
              {zeigeEinsaetze && (
                <Schalter
                  id="n-einsaetze"
                  label="Geänderter Einsatzplan bis zum nächsten Arbeitstag"
                  an={einsaetze}
                  onChange={(an) => void speichern({ notifyEinsaetze: an })}
                  zusatz={<InfoHint about="Einsatzplan">
                    Plant das Büro dich um, oder ändert sich ein Termin, an dem du teilnimmst, kommt eine
                    Meldung mit deinem Plan, wie er jetzt ist – für heute, morgen und die Tage bis zu
                    deinem nächsten Arbeitstag, am Freitag also auch für Montag. Mehrere Änderungen kurz
                    hintereinander kommen als eine Meldung; spätere Tage stehen im Plan und melden sich
                    nicht.
                  </InfoHint>}
                />
              )}
              {zeigeNotfall && (
                <Schalter
                  id="n-notfall"
                  label="Notfall im Auftragseingang"
                  an={notfall}
                  onChange={(an) => void speichern({ notifyNotfall: an })}
                  zusatz={<InfoHint about="Notfälle">
                    Wird ein Eingang als Notfall erfasst, kommt sofort eine Meldung mit Nummer und Ort —
                    nicht an den, der ihn erfasst hat.
                  </InfoHint>}
                />
              )}
              {zeigeAngebot && (
                <Schalter
                  id="n-angebot"
                  label="Antwort eines Kunden über den Annahme-Link"
                  an={angebot}
                  onChange={(an) => void speichern({ notifyAngebot: an })}
                  zusatz={<InfoHint about="Annahme-Link">
                    Du erfährst, wenn ein Kunde ein Angebot über den Link annimmt oder ablehnt — mit
                    Angebotsnummer und Namen, ohne Betrag.
                  </InfoHint>}
                />
              )}
              {zeigeNachrichten && (
                <>
                  <Schalter
                  id="n-nachrichten"
                  label="Neue Nachrichten"
                  an={nachrichten}
                  onChange={(an) => void speichern({ notifyNachrichten: an })}
                  zusatz={<InfoHint about="Nachrichten">
                      Aus deinen Gesprächen und aus den Baustellen, denen du folgst. Ein stumm
                      geschaltetes Gespräch meldet sich nur, wenn dich jemand erwähnt.
                    </InfoHint>}
                />
                  <Schalter
                  id="n-vorschau"
                  label="Text der Nachricht im Sperrbildschirm zeigen"
                  an={vorschau} gesperrt={!nachrichten}
                  onChange={(an) => void speichern({ nachrichtVorschau: an })}
                  zusatz={<InfoHint about="Vorschau">
                      Aus heißt: die Meldung sagt nur, wer geschrieben hat. An heißt: die ersten 80
                      Zeichen stehen im Sperrbildschirm — sichtbar für jeden, der dein Telefon sieht,
                      und auf dem Weg über den Push-Dienst des Browsers.
                    </InfoHint>}
                />
                </>
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <DarstellungKarte />

          {/*
            Nicht im Einblick des Supports: dort ist das Konto das Plattformkonto,
            und dessen zweiter Faktor gehört auf die Plattformseite.
          */}
          {!einblick && (
            <ZweiFaktorKarte
              betrieb={isTopLevel(user.role) ? user.companyId : undefined}
              onBetriebGeaendert={reloadCompany}
            />
          )}

          {passwortOffen && <PasswortAendern benutzerkonto={istBenutzerkonto(user?.email)} />}

          {/*
            EIN BLATT, EINE ZEILE JE AKTION (D4-I9): „Passwort“, „Auf allen
            Geräten“ und „Meine Nachrichten“ waren drei Blätter mit je einem
            Knopf. Offen ersetzt das Formular seine Zeile.

            AUF ALLEN GERÄTEN ABMELDEN (Testbericht Runde 6, 8.4; 27.10.2026):
            für das verlorene Telefon. „Abmelden“ im Menü meldet nur dieses Gerät
            ab. Nicht im Einblick des Supports — dort ist das Konto das
            Plattformkonto, und das meldet sich auf seiner eigenen Seite ab.
          */}
          {!(passwortOffen && einblick) && (
            <Card title="Konto" buendig>
              <List>
                {!passwortOffen && (
                  <ListRow title="Passwort">
                    <Button variant="secondary" aria-label="Passwort ändern" onClick={() => setPasswortOffen(true)}>
                      Ändern
                    </Button>
                  </ListRow>
                )}
                {!einblick && (
                  <ListRow title="Auf allen Geräten" subtitle="Etwa wenn ein Telefon verloren ging">
                    <InfoHint about="Auf allen Geräten abmelden">
                      „Abmelden“ im Menü meldet nur dieses Gerät ab. Hier endet die Anmeldung auf jedem Gerät sofort, auch
                      hier, und kein Gerät zeigt mehr Meldungen — etwa wenn ein Telefon verloren ging. Danach meldest du dich
                      neu an; auf deinen Geräten kommen die Meldungen mit der nächsten Anmeldung zurück.
                    </InfoHint>
                    <Button variant="secondary" loading={ueberallBusy} aria-label="Auf allen Geräten abmelden" onClick={() => void ueberallAbmelden()}>
                      Abmelden
                    </Button>
                  </ListRow>
                )}
                {!einblick && <MeineNachrichten />}
              </List>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

const DARSTELLUNGEN: { wert: Darstellung; label: string; zusatz: string }[] = [
  { wert: 'hell', label: 'Hell', zusatz: 'Gut lesbar draußen und in der Sonne' },
  { wert: 'dunkel', label: 'Dunkel', zusatz: 'Ruhiger am Abend und in dunklen Räumen' },
  { wert: 'system', label: 'System', zusatz: 'Folgt der Einstellung dieses Geräts' },
];

/*
  DARSTELLUNG (V10, 13.11.2026; der Titel seit Paket 20 ohne „und Bewegung“,
  D1-T18: zur Bewegung gibt es hier nichts zu wählen): Hell, Dunkel oder wie das
  Gerät. Die Wahl gilt für dieses Gerät auf jeder Seite; der Schalter in der
  Navigation bleibt der schnelle Weg zwischen Hell und Dunkel. Bewegung folgt
  „Bewegung reduzieren“ des Geräts — dann wechseln Zustände ohne räumliche
  Bewegung.
*/
function DarstellungKarte() {
  const [darstellung, setDarstellung] = useDarstellung();
  return (
    <Card
      title="Darstellung"
      hint="Gilt für dieses Gerät. „System“ folgt der hellen oder dunklen Einstellung des Geräts, auch wenn sie sich während der Arbeit ändert. Bewegungen folgen „Bewegung reduzieren“ in den Einstellungen des Geräts."
    >
      <fieldset className="wahl-gruppe">
        <legend className="sr-only">Darstellung</legend>
        {DARSTELLUNGEN.map((d) => (
          <label key={d.wert} className="wahl-option">
            <input
              type="radio"
              name="darstellung"
              value={d.wert}
              checked={darstellung === d.wert}
              onChange={() => setDarstellung(d.wert)}
            />
            <span className="wahl-text">
              <span className="wahl-name">{d.label}</span>
              <span className="wahl-zusatz">{d.zusatz}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Card>
  );
}
