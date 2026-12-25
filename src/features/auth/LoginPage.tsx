import { useState, useEffect, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { InputField } from '@/components/Field';
import Button from '@/components/Button';
import { anmeldeAdresse, istBenutzerkonto, KEIN_MAILKONTO } from '@shared/benutzername';
import Hinweiszeile from '@/components/Hinweiszeile';
import { ablehnungsText } from './anmeldeAblehnung';
import Schalter from '@/components/Schalter';
import AnmeldeHuelle from './AnmeldeHuelle';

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
  /**
   * Die Antwort auf „Link anfordern“ als eigener Zustand der Seite (D4-C7).
   * Vorher stand sie als Zeile unter dem Passwortfeld der Anmeldung — wer
   * gerade um einen Link gebeten hatte, sah wieder die Maske, an der er
   * gescheitert war, und die Auskunft dazwischen. Der Titel ist für
   * vorhandene und fehlende Konten derselbe.
   */
  const [antwort, setAntwort] = useState<{ titel: string; text: string } | null>(null);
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
          setAntwort({ titel: 'Bitte gesendet', text: BITTE_AN_LEITUNG });
        } catch {
          setError(`Die Bitte ließ sich nicht senden — bitte die Verbindung prüfen und erneut versuchen. ${KEIN_MAILKONTO}`);
        } finally {
          setSubmitting(false);
        }
        return;
      }
      try {
        await resetPassword(email);
        setAntwort({ titel: 'Postfach prüfen', text: RUECKSETZ_HINWEIS });
      } catch {
        /*
          Bewusst dieselbe Meldung wie im Erfolgsfall: sonst ließe sich hier
          durchprobieren, welche Adressen im System existieren. Das gilt auch,
          wenn der Mailversand nicht rechtzeitig antwortet (Frist in
          `lib/netzFrist.ts`) — der Satz sagt deshalb, was zu tun ist, wenn
          nichts kommt.
        */
        setAntwort({ titel: 'Postfach prüfen', text: RUECKSETZ_HINWEIS });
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

  function wechseln(zuruecksetzen: boolean) {
    setResetMode(zuruecksetzen);
    setAntwort(null);
    setError(null);
  }

  if (antwort) {
    return (
      <AnmeldeHuelle titel={antwort.titel}>
        <p role="status" className="text-fliess text-ink">{antwort.text}</p>
        <div className="fuss-aktionen">
          <Button onClick={() => wechseln(false)}>Zurück zur Anmeldung</Button>
        </div>
      </AnmeldeHuelle>
    );
  }

  return (
    <AnmeldeHuelle
      titel={resetMode ? 'Passwort zurücksetzen' : 'Anmelden'}
      text={resetMode
        ? 'E-Mail-Adresse eingeben — du bekommst einen Link zugeschickt. '
          + 'Mit Benutzername geht eine Bitte an die Leitung deines Betriebs; sie gibt dir ein neues Passwort.'
        : undefined}
    >
      <form onSubmit={handleSubmit}>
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
        </div>

        <div className="fuss-aktionen">
          <Button type="submit" variant="primary" loading={submitting}>
            {resetMode ? 'Link anfordern' : 'Anmelden'}
          </Button>
        </div>
        <button type="button" onClick={() => wechseln(!resetMode)} className="anmelde-nebenweg">
          {resetMode ? 'Zurück zur Anmeldung' : 'Passwort vergessen?'}
        </button>
      </form>
    </AnmeldeHuelle>
  );
}
