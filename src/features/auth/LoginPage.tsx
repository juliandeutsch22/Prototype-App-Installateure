import { useState, useEffect, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { InputField } from '@/components/Field';
import ProduktMarke from '@/components/ProduktMarke';
import LotZeichnung from '@/components/LotZeichnung';
import RechtLinks from '@/components/RechtLinks';
import Button from '@/components/Button';
import { anmeldeAdresse, istBenutzerkonto, KEIN_MAILKONTO } from '@shared/benutzername';
import Hinweiszeile from '@/components/Hinweiszeile';
import { ablehnungsText } from './anmeldeAblehnung';
import Schalter from '@/components/Schalter';

/**
 * Anmeldung. Die Produktmarke über dem Formular auf hellem Papier (V10) —
 * die Marke trägt der Kopf, nicht die Eingabefelder.
 *
 * HIER STEHT DAS PRODUKT UND NICHT DER BETRIEB. Vor der Anmeldung ist der
 * Mandant unbekannt: das Branding aus `companies/{id}` gibt es erst danach.
 * Bis hierher sprang deshalb eine Vorgabe ein — und die trug das Logo des
 * ersten Kunden. Ein zweiter Betrieb hätte sich unter fremdem Zeichen
 * angemeldet. Jetzt steht dort Senklot, und der Betrieb erscheint ab der
 * ersten Seite nach der Anmeldung (siehe `BrandLogo` in `Layout`).
 */
/**
 * Nach „Link anfordern“ — gleich, ob es das Konto gibt, ob die Mail
 * hinausging oder der Versand nicht antwortete. Der zweite Satz ist der Weg,
 * wenn nichts kommt: ein Startpasswort vom Büro braucht keine Mail.
 */
export const RUECKSETZ_HINWEIS =
  'Wenn zu dieser Adresse ein Konto besteht, ist eine E-Mail zum Zurücksetzen unterwegs. Kommt in einigen Minuten nichts (auch im Spam-Ordner nachsehen), kann das Büro ein neues Startpasswort vergeben.';

/**
 * Nach „Passwort vergessen“ mit Benutzername (V14, Durchsicht 15.11.2026) —
 * gleich, ob es den Namen gibt. Der erste Satz sagt, warum kein Link kommt;
 * der zweite, wohin die Bitte gegangen ist und was jetzt geschieht.
 */
export const BITTE_AN_LEITUNG =
  'Für eine Anmeldung mit Benutzername gibt es keinen Link per E-Mail. Deine Bitte um ein neues Passwort ist '
  + 'an die Leitung deines Betriebs gegangen: gibt es diesen Benutzernamen, sieht die Geschäftsführung oder '
  + 'Administration sie auf ihrer Startseite und gibt dir ein neues Startpasswort.';

export default function LoginPage() {
  const { signIn, user, error: authError, resetPassword, passwortHilfe } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resetMode, setResetMode] = useState(false);

  /**
   * DER KREISEL AUF DEM KNOPF BRAUCHT EIN ENDE, DAS NICHT „VERSCHWINDEN" HEISST.
   *
   * Bei einer geglückten Anmeldung endete er dadurch, dass diese Seite
   * verschwindet — `user` ist gesetzt, der Verweis unten führt ins Dashboard.
   * Für den Weg, der NICHT ins Dashboard führt, war nie eines vorgesehen:
   * scheitert das Laden des Profils, steht die Meldung darüber, und der Knopf
   * dreht sich weiter. Ein zweiter Versuch sieht dann aus wie der erste, und
   * niemand weiss, ob die App noch arbeitet oder längst aufgegeben hat.
   *
   * Zu sehen war das auf dem allerersten Bild dieses Fehlers: die rote Meldung
   * und darunter der laufende Kreisel. Es ist ein eigener Mangel, kein
   * Nebeneffekt — er trifft jede gescheiterte Anmeldung, nicht nur die des
   * globalen Administrators.
   */
  useEffect(() => {
    if (authError) setSubmitting(false);
  }, [authError]);

  /*
    DIE STARTSEITE SCHON HOLEN, während jemand tippt (Analyse 09.10.2026,
    Maßnahme 8): nach dem Anmelden steht sie dann ohne Nachladepause da.
    Scheitert es (kein Netz), lädt sie wie bisher beim Öffnen.
  */
  useEffect(() => {
    void import('@/features/dashboard/DashboardView').catch(() => undefined);
  }, []);

  // Bereits angemeldet -> direkt ins Dashboard (der Auth-Guard übernimmt die
  // Navigation; kein manuelles navigate() mit Timing-Risiko nötig).
  if (user) return <Navigate to="/" replace />;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);

    if (resetMode) {
      /*
        EIN BENUTZERNAME BEKOMMT KEINEN LINK — und das wird gesagt, nicht
        verschwiegen. Die übliche Antwort („wenn es ein Konto gibt, ist eine
        Mail unterwegs") wäre hier eine Lüge: es gibt kein Postfach. Verraten
        wird dabei nichts; die Auskunft folgt aus der Schreibweise, nicht
        daraus, ob es den Namen gibt.
      */
      if (istBenutzerkonto(anmeldeAdresse(email))) {
        /*
          DIE BITTE GEHT AN DIE LEITUNG (V14). Vorher stand hier nur, dass das
          Büro ein neues Passwort vergibt — erfahren hat das Büro davon nur
          durch einen Anruf. Die Antwort ist dieselbe, ob es den Namen gibt
          oder nicht; nur ein Weg, der gar nicht ankam (kein Netz), wird
          gesagt — er verrät nichts über das Konto.
        */
        try {
          await passwortHilfe(email);
          setNotice(BITTE_AN_LEITUNG);
          setResetMode(false);
        } catch {
          setError(`Die Bitte ließ sich nicht senden — bitte die Verbindung prüfen und erneut versuchen. ${KEIN_MAILKONTO}`);
        } finally {
          setSubmitting(false);
        }
        return;
      }
      try {
        await resetPassword(email);
        setNotice(RUECKSETZ_HINWEIS);
        setResetMode(false);
      } catch {
        /*
          Bewusst dieselbe Meldung wie im Erfolgsfall: sonst ließe sich hier
          durchprobieren, welche Adressen im System existieren. Das gilt auch,
          wenn der Mailversand nicht rechtzeitig antwortet (Frist in
          `lib/netzFrist.ts`) — der Satz sagt deshalb, was zu tun ist, wenn
          nichts kommt.
        */
        setNotice(RUECKSETZ_HINWEIS);
        setResetMode(false);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    try {
      await signIn(email, password, remember);
    } catch (e) {
      setError(ablehnungsText(e));
      setSubmitting(false);
    }
  }

  return (
    <div className="anmelde-seite hauptflaeche">
      {/*
        DIE BÜHNE AM SCHREIBTISCH (29.10.2026): links eine ruhige Fläche mit
        Marke und der technischen Zeichnung der Linie, rechts das Formular wie
        bisher. Vorher stand die schmale Karte allein auf einer großen weißen
        Fläche. Am Handy und Tablet bleibt es bei der Karte — dort zählt, dass
        das Formular ohne Umweg oben steht, auf demselben Raster (V11).
      */}
      <aside className="anmelde-buehne">
        <div>
          <ProduktMarke hoehe={40} className="text-accent-deep" />
          <p className="anmelde-buehne-ort">Mitarbeiter-Portal</p>
        </div>
        <LotZeichnung motiv="bau" art="buehne" />
        <div>
          <p className="anmelde-buehne-satz font-titel text-3xl font-normal">Vom Anruf bis zur Rechnung.</p>
          <p className="anmelde-buehne-fuss">Alles im Lot, auf der Baustelle und im Büro.</p>
        </div>
      </aside>
      <div className="anmelde-spalte">
        {/* Linie „Lot“: eine Fläche mit Rand, ohne Schatten. */}
        <div className="anmelde-karte">
          {/*
            V10 (13.11.2026): KEIN DUNKLES BAND MEHR ÜBER DEM FORMULAR. Vor der
            Anmeldung gibt es keine App-Navigation, also auch keine dunkle
            Trägerfläche, zu der das Band gehörte. Die Marke steht auf dem
            hellen Blatt wie auf der Bühne daneben; am Schreibtisch trägt sie
            die Bühne, hier entfällt sie dann (`.anmelde-markenband`).
          */}
          <div className="anmelde-markenband px-6 pt-6">
            <ProduktMarke hoehe={32} />
            <p className="mt-1 text-meta text-ink-muted">Mitarbeiter-Portal</p>
          </div>

          <form onSubmit={handleSubmit} className="px-6 py-6">
            {/* Serifentitel wie jeder Seitentitel der App (V10), regulär. */}
            <h1 className="mb-1 font-titel text-2xl font-normal text-ink-deep">
              {resetMode ? 'Passwort zurücksetzen' : 'Anmelden'}
            </h1>
            <p className="mb-4 text-meta text-ink-muted">
              {resetMode
                ? 'E-Mail-Adresse eingeben — du bekommst einen Link zugeschickt. '
                  + 'Mit Benutzername geht eine Bitte an die Leitung deines Betriebs; sie gibt dir ein neues Passwort.'
                : 'Mit den Zugangsdaten deines Betriebs anmelden.'}
            </p>

            <div className="flex flex-col gap-4">
              {/*
                KEIN `type="email"` MEHR, auch nicht beim Zurücksetzen: der
                Browser wiese einen Benutzernamen ohne `@` sonst schon vor dem
                Absenden ab — und der Hinweis, dass es dafür keinen Link gibt,
                käme nie an. `inputMode` behält die Tastatur mit dem `@`.
              */}
              <InputField
                id="email"
                label={resetMode ? 'E-Mail' : 'E-Mail oder Benutzername'}
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={resetMode ? 'name@firma.at' : 'name@firma.at oder benutzername'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                pflicht
              />

              {!resetMode && (
                <>
                  <InputField
                    id="password"
                    label="Passwort"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    pflicht
                  />
                  <Schalter
                    id="remember"
                    label="Angemeldet bleiben"
                    an={remember}
                    onChange={(wert) => setRemember(wert)}
                  />
                </>
              )}

              {(error || authError) && (
                <Hinweiszeile stufe="fehl" role="alert">
                  <p>{error ?? authError}</p>
                </Hinweiszeile>
              )}
              {notice && (
                <Hinweiszeile role="status">
                  <p>{notice}</p>
                </Hinweiszeile>
              )}

              <Button
                type="submit"
                variant="primary"
                loading={submitting}
                className="w-full justify-center"
              >
                {resetMode ? 'Link anfordern' : 'Anmelden'}
              </Button>
            </div>

            <p className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  setResetMode(!resetMode);
                  setError(null);
                  setNotice(null);
                }}
                className="min-h-touch text-meta text-ink-muted underline underline-offset-2 hover:text-accent-deep"
              >
                {resetMode ? 'Zurück zur Anmeldung' : 'Passwort vergessen?'}
              </button>
            </p>
          </form>
        </div>
        {/* Vor der Anmeldung erreichbar — das Impressum verlangt es (§ 5 ECG). */}
        <RechtLinks className="text-xs text-ink-muted" />
      </div>
    </div>
  );
}
