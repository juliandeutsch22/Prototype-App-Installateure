import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import {
  beiAenderung,
  anmelden as anmeldenNaht,
  abmelden as abmeldenNaht,
  sitzungBeendetGrund,
  passwortZuruecksetzen,
  passwortHilfeAnfragen,
  istPlattformAdmin,
  profilSchnell,
  profilVomServer,
  firmaSchnell,
  profilMerken,
  InactiveUserError,
  zweiterFaktorBedarf,
  type ZweiterFaktorBedarf,
  type Angemeldet,
} from '@/lib/auth/sitzung';
import { ZWEI_FAKTOR_ROLLEN } from '@/lib/auth/kern';
import { AUFRUF_ABGEWIESEN } from '@/lib/abweisung';
import { benutzerSpurenLoeschen } from '@/lib/speicher';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';
import { einsatzVorrat, einsatzVorratLoeschen } from '@/lib/einsatzVorratLaden';
import { istAussendienst } from '@/lib/permissions';
import { getCompany } from '@/lib/db/company';
import { applyBranding } from '@/lib/tenant';
import { mitFrist, mitFristOder } from '@/lib/frist';
import type { CurrentUser, Company } from '@/types';
import { offeneFreigaben, zugriffMelden, type OffeneFreigabe } from '@/lib/db/support';
import { ausgangsfachKonto } from '@/lib/db/pg/ohneEmpfang';
import { einblickNurLesend, grundAus } from '@/lib/fehlerGrund';

/**
 * Wie lange der Start auf das Netz wartet, bevor er den Zwischenspeicher
 * nimmt.
 *
 * Acht Sekunden sind lang genug für ein schlechtes Mobilfunknetz und kurz
 * genug, dass niemand glaubt, die App sei kaputt. Vorher gab es hier gar
 * keine Grenze: eine Datenbankabfrage läuft nicht in eine Zeitgrenze, sie
 * warten. Auf der iOS-Startbildschirm-App, die nach dem Aufwecken auf einer
 * toten Verbindung sitzt, hiess das „lädt gar nicht" — unbegrenzt.
 */
const START_FRIST_MS = 8000;
/*
  DAS PROFIL VOM SERVER beim Start ohne gemerkten Stand (erste Anmeldung auf
  diesem Gerät): ohne Frist stand „Anmeldung wird geprüft …“ auf einer toten
  Verbindung beliebig lange (01.11.2026). 30 s lassen dem Netz und einer
  Wiederholung über eine frische Verbindung Zeit (`lib/netzFrist.ts`);
  danach kommt die Meldung, die zum Erneut-Versuchen auffordert.
*/
const PROFIL_FRIST_MS = 30_000;

/**
 * Die zuletzt bekannte Firma je Anmeldung.
 *
 * WOFÜR: Profil und Firmendaten liefen bisher NACHEINANDER — erst das Profil,
 * dann mit der darin gefundenen Kennung die Firma. Zwei Netzrunden, bevor das
 * erste Pixel erscheint. Wer sich schon einmal angemeldet hat, dessen Firma
 * kennen wir aber bereits; damit laufen beide Abfragen gleichzeitig.
 *
 * Das ist reine Beschleunigung, keine Quelle der Wahrheit: stimmt der Wert
 * nicht mit dem Profil überein, wird die richtige Firma nachgeladen.
 */
const FIRMA_MERKER = 'senklot.letzteFirma';

/**
 * Welcher Einblick gerade läuft — nur die Kennung der Freigabe.
 *
 * Mehr braucht es nicht, und mehr soll auch nicht dastehen: beim
 * Wiederherstellen wird ohnehin gefragt, ob die Freigabe noch gilt. Ein
 * gemerkter Betriebsname wäre eine zweite Wahrheit, die nach einem Widerruf
 * weiterbehäuptet.
 */
const EINBLICK_MERKER = 'senklot.einblick';

function gemerkteFirma(uid: string): string | null {
  try {
    return localStorage.getItem(`${FIRMA_MERKER}.${uid}`);
  } catch {
    // Privates Fenster oder blockierte Website-Daten: dann eben ohne.
    return null;
  }
}

function firmaMerken(uid: string, companyId: string): void {
  try {
    localStorage.setItem(`${FIRMA_MERKER}.${uid}`, companyId);
  } catch {
    /* nicht schlimm */
  }
}

/**
 * Die Firma schon laden, während das Profil noch unterwegs ist.
 *
 * Gibt `null` zurück, wenn sie noch nicht bekannt ist (erste Anmeldung auf
 * diesem Gerät) oder die Abfrage scheitert — dann wird sie danach regulär
 * geholt. Ein Fehler hier darf den Start nicht aufhalten: es ist ein
 * Vorgriff, keine Voraussetzung.
 */
function gemerktesFirmenDokument(uid: string): Promise<Company | null> {
  const id = gemerkteFirma(uid);
  if (!id) return Promise.resolve(null);
  return mitFristOder(getCompany(id), () => firmaSchnell(id), START_FRIST_MS).catch(
    () => null,
  );
}

interface AuthState {
  user: CurrentUser | null;
  company: Company | null;
  loading: boolean;
  error: string | null;
  /** `remember: false` meldet beim Schließen des Browsers ab (Gemeinschaftsgerät). */
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  /** Ohne Angabe nur dieses Gerät; `ueberall` beendet die Anmeldung auf jedem Gerät sofort. */
  signOut: (ueberall?: boolean) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  /** Benutzernamen-Konto: die Bitte um ein neues Passwort an die Leitung (V14). */
  passwortHilfe: (benutzername: string) => Promise<void>;
  /** Lädt die Mandanten-Stammdaten neu — nach dem Speichern in den Einstellungen. */
  reloadCompany: () => Promise<void>;
  /**
   * Ein globaler Administrator — angemeldet, aber in KEINEM Betrieb.
   *
   * Er hat kein `users`-Dokument und damit weder `companyId` noch Rolle;
   * `user` bleibt hier `null`, und jede Ansicht der App, die auf `user`
   * prüft, bleibt ihm folglich verschlossen. Er sieht genau eine Seite, und
   * die kann nur eines: Betriebe anlegen. Warum das so gebaut ist, steht in
   * `shared/plattform.ts`.
   */
  plattformAdmin: boolean;
  /**
   * Die Anmeldung des Plattformkontos — in dessen Seitenleiste steht, wer
   * angemeldet ist (E48). Leer für jedes andere Konto.
   */
  plattformEmail?: string;
  /**
   * In welchen Betrieb ein Supportzugang GERADE hineinsieht — und mit
   * welcher Stufe.
   *
   * SOLANGE DAS GESETZT IST, IST `user` NICHT NULL: das Plattformkonto
   * bekommt für die Dauer ein zusammengesetztes Profil mit dem Betrieb der
   * Freigabe und der Rolle Administrator. Damit läuft die ECHTE App —
   * dieselben Ansichten, dieselben Wege, dieselbe Datenschicht.
   *
   * WARUM NICHT EINE ZWEITE, EIGENE OBERFLÄCHE. Es gab eine: vier Listen
   * ohne Details. Sie beantwortete die Frage nicht, mit der ein Betrieb
   * anruft, und sie wäre jeder Änderung an der App hinterhergelaufen. Die
   * Grenze steht ohnehin nicht in der Oberfläche, sondern im Zeilenschutz
   * und in den Riegeln der Datenbank.
   */
  einblick: OffeneFreigabe | null;
  einblickStarten: (f: OffeneFreigabe) => void;
  einblickBeenden: () => void;
  /**
   * Was nach dem Passwort noch fehlt (Runde 3, H1). Solange es nicht
   * `keiner` ist, bleiben `user` und `plattformAdmin` leer — die App zeigt
   * nur die Seite für den zweiten Faktor.
   */
  zweiterFaktor: ZweiterFaktorBedarf;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

/**
 * DENSELBEN STAND NICHT ALS NEUES OBJEKT SETZEN (Testbericht 30.09.2026, H9).
 *
 * Profil und Firma kommen erst aus dem Zwischenspeicher, dann vom Server —
 * meist mit demselben Inhalt. Als neues Objekt gesetzt, lief jede Ansicht, die
 * an ihnen hängt, noch einmal los: Listen luden neu, Formulare setzten sich
 * zurück. Gleicher Inhalt behält jetzt das alte Objekt.
 */
function stabil<T>(neu: T) {
  return (alt: T): T =>
    alt !== null && neu !== null && JSON.stringify(alt) === JSON.stringify(neu) ? alt : neu;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [plattformAdmin, setPlattformAdmin] = useState(false);
  const [zweiterFaktor, setZweiterFaktor] = useState<ZweiterFaktorBedarf>('keiner');
  const [einblick, setEinblick] = useState<OffeneFreigabe | null>(null);
  const [einblickFirma, setEinblickFirma] = useState<Company | null>(null);
  /*
    Die Kennung des Plattformkontos. Sie steht sonst nirgends: `user` bleibt
    für dieses Konto `null`, und während eines Einblicks braucht das
    zusammengesetzte Profil sie — alles, was dabei entsteht, soll sie tragen.
  */
  const [plattformKonto, setPlattformKonto] = useState<{ uid: string; email: string } | null>(null);
  const [loading, setLoading] = useState(true);
  /**
   * Für wen gerade ein Stand angezeigt wird. Meldet sich die Anmeldung für
   * DENSELBEN noch einmal — beim Start mehrmals, bei jeder Token-Erneuerung,
   * beim Zurückkehren in den Tab —, wird still nachgezogen statt neu geladen.
   */
  const geladenFuer = useRef<string | null>(null);
  /*
    DIESELBE SITZUNG ZWEIMAL ZUGLEICH (Ladezeit, 19.10.2026). Beim Start meldet
    Supabase dieselbe Sitzung zweimal kurz hintereinander (`INITIAL_SESSION`,
    dann `SIGNED_IN` beim Wiederherstellen). Beide Läufe fragten Zweitfaktor,
    Profil und Firma — doppelt und um die Wette. Läuft für dieselbe Sitzung
    schon einer, brächte der zweite nichts Neues. Ein neues Token (Erneuerung,
    bestätigter zweiter Faktor) und jede spätere Meldung laufen wie bisher.
  */
  const laeuftFuer = useRef<string | null>(null);

  // Damit eine abgewiesene Änderung im Einblick als solche benannt wird und
  // nicht als fehlendes Recht (siehe `lib/fehlerGrund.ts`).
  useEffect(() => {
    einblickNurLesend(!!einblick && einblick.stufe !== 'mitarbeiten');
  }, [einblick]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const verarbeiten = async (wer: Angemeldet | null) => {
      // Vormerkungen ohne Empfang gehören dem, der gerade angemeldet ist
      // (Prüflauf 25.09.2026, P1-05) — siehe `ohneEmpfang.ts`.
      ausgangsfachKonto(wer?.uid ?? null);
      setError(null);
      if (!wer) {
        geladenFuer.current = null;
        setUser(null);
        setCompany(null);
        setPlattformAdmin(false);
        setZweiterFaktor('keiner');
        setLoading(false);
        return;
      }

      /*
        DER ZWEITE FAKTOR VOR ALLEM ANDEREN (Runde 3, H1). Fehlt er, liefert
        die Datenbank diesem Konto keine Zeile — auch nicht das eigene
        Profil. Ohne diese Weiche stünde hier „Kein Benutzerprofil“ oder
        „deaktiviert“, und beides wäre falsch. Meist ohne Netz entschieden
        (siehe `zweiterFaktorBedarf`).
      */
      /*
        PROFIL UND FIRMA SCHON UNTERWEGS, WÄHREND DER ZWEITE FAKTOR GEFRAGT
        WIRD (Ladezeit, 19.10.2026). Für Leitung und Buchhaltung ohne Faktor
        kostet die Frage einen Weg durchs Netz, und beides wartete dahinter.
        Gelesen wird es erst nach den Weichen unten; fehlt der Faktor, wird es
        verworfen — die Datenbank hat dann ohnehin nichts herausgegeben. Für
        das Plattformkonto wird gar nicht erst gelesen (siehe unten); die
        Marke steht im Token und kostet kein Netz.
      */
      const plattformMarke = await istPlattformAdmin();
      const serverStand = () => Promise.all([profilVomServer(wer.uid, wer.email), gemerktesFirmenDokument(wer.uid)]);
      const vomServer = plattformMarke ? null : serverStand();
      // Verworfen darf es scheitern, ohne als unbehandelter Fehler aufzufallen.
      vomServer?.catch(() => undefined);
      const bedarf = await zweiterFaktorBedarf().catch((): ZweiterFaktorBedarf => 'keiner');
      if (bedarf !== 'keiner') {
        geladenFuer.current = null;
        setUser(null);
        setCompany(null);
        setPlattformAdmin(false);
        setPlattformKonto(null);
        setEinblick(null);
        setZweiterFaktor(bedarf);
        setLoading(false);
        return;
      }
      setZweiterFaktor('keiner');
      /*
        DERSELBE NUTZER NOCH EINMAL: STILL NACHZIEHEN (Testbericht 30.09.2026,
        H9). Hier stand für jede Meldung `setLoading(true)` — und `RequireAuth`
        zeigt dann nur den Ladebalken. Die ganze Seite wurde abgebaut und neu
        aufgebaut: getippter Text war weg, ein Klick in diesem Moment traf
        nichts („Genehmigen" erst beim zweiten Mal). Der Nutzer ist derselbe;
        es gibt nichts, worauf er warten müsste.
      */
      const nachziehen = geladenFuer.current === wer.uid;
      if (!nachziehen) {
        setPlattformAdmin(false);
        setPlattformKonto(null);
        setEinblick(null);
        setEinblickFirma(null);
        // Während das Profil geladen wird, "loading" halten, damit der
        // Auth-Guard nicht fälschlich auf /login zurückspringt.
        setLoading(true);
      }

      /**
       * DER GLOBALE ADMINISTRATOR WIRD GEPRÜFT, BEVOR IRGENDETWAS GELESEN
       * WIRD — und das ist keine Beschleunigung, sondern der Kern.
       *
       * Er hat absichtlich keine Zeile in der Belegschaft: er gehört zu
       * keinem Betrieb. Wer zuerst sein Profil holt, bekommt für ihn nichts
       * zurück und landet im Zweig „kein Profil gefunden" — auf dem
       * Anmeldebildschirm stand dort einmal „Das liegt meist am Empfang".
       * Eine Meldung, die auf ein Netzproblem zeigt, wo keines ist.
       *
       * Gefragt wird das bereits vorliegende Token, nicht die Datenbank: die
       * Marke setzt der Trigger `platform_admins_anspruch`. Das kostet keine
       * Netzrunde, und für alle anderen ändert sich nichts ausser einem
       * aufgelösten Promise.
       *
       * Das ist eine ANZEIGEFRAGE, keine Sicherheitsgrenze: die steht im
       * Zeilenschutz und in der Edge Function, die den Betrieb anlegt. Eine
       * gefälschte Marke brächte hier nur eine Seite zum Vorschein, auf der
       * jeder Knopf serverseitig abgewiesen würde.
       */
      if (plattformMarke) {
        setPlattformAdmin(true);
        setPlattformKonto({ uid: wer.uid, email: wer.email });
        /*
          EINEN LAUFENDEN EINBLICK WIEDERHERSTELLEN.

          Ohne das überlebt er kein Neuladen: wer einen Link öffnet, den
          Zurück-Knopf drückt oder die Seite aktualisiert, steht wieder auf
          der Plattformseite. Beim ersten Versuch fiel das auf, weil JEDE
          Ansicht leer blieb — die App war gar nicht mehr die App.

          GEPRÜFT WIRD DABEI NEU, ob die Freigabe überhaupt noch gilt: gelesen
          wird aus `support_freigaben_offen`, nicht aus dem Merker. Ein
          widerrufener Zugang käme sonst durch einen Tastendruck zurück.

          `sessionStorage` und nicht `localStorage`: ein Supportfall endet
          mit dem Fenster, nicht mit dem Kalender.
        */
        try {
          const gemerkt = sessionStorage.getItem(EINBLICK_MERKER);
          if (gemerkt) {
            const offen = await offeneFreigaben();
            const wieder = offen.find((f) => f.id === gemerkt);
            if (wieder) {
              /*
                NEU BEGINNEN, WENN ER NICHT MEHR GILT. Es gilt der zuletzt
                begonnene Einblick (offene Punkte B3); war in einem anderen
                Fenster inzwischen ein anderer Betrieb offen, ist dieser hier
                zu — und jede Ansicht bliebe leer, ohne zu sagen warum. Nur
                dann ein neuer Eintrag: dieser Weg läuft bei jeder
                Token-Erneuerung, und stündlich „Betrieb" wäre Rauschen im
                Protokoll des Betriebs.
              */
              let comp = await getCompany(wieder.company_id);
              if (!comp) {
                await zugriffMelden(wieder.company_id, wieder.id, 'Betrieb');
                comp = await getCompany(wieder.company_id);
              }
              setEinblickFirma(stabil(comp));
              if (comp) applyBranding(comp);
              setEinblick(stabil<OffeneFreigabe | null>(wieder));
            } else {
              sessionStorage.removeItem(EINBLICK_MERKER);
            }
          }
        } catch {
          /* Privates Fenster oder abgelehnte Abfrage: dann eben ohne. */
        }
        setUser(null);
        setCompany(null);
        geladenFuer.current = wer.uid;
        setLoading(false);
        return;
      }

      /**
       * ERST ZEIGEN, WAS DA IST — DANN NACHZIEHEN.
       *
       * Der Zwischenspeicher antwortet in Millisekunden, das Netz im Keller
       * in Sekunden. Wer sich gestern angemeldet hat, ist damit sofort drin;
       * der aktuelle Stand kommt still hinterher. Erst bei der ALLERERSTEN
       * Anmeldung auf einem Gerät gibt es nichts zu zeigen, und nur dann
       * wartet man noch.
       */
      // Beim stillen Nachziehen steht schon alles da — der Zwischenspeicher
      // brächte nichts Neues, und ein Fehler danach unterbräche niemanden.
      let sofortDa = nachziehen;
      try {
        const schnell = nachziehen ? null : await profilSchnell(wer.uid, wer.email);
        if (schnell) {
          setUser(stabil<CurrentUser | null>(schnell));
          const firma = await firmaSchnell(schnell.companyId).catch(() => null);
          if (firma) {
            setCompany(stabil<Company | null>(firma));
            applyBranding(firma);
          }
          setLoading(false);
          sofortDa = true;
        }
      } catch (e) {
        if (e instanceof InactiveUserError) {
          setError('Dieses Konto ist deaktiviert. Bitte an die Verwaltung wenden.');
          await abmeldenNaht();
          setUser(null);
          setCompany(null);
          setLoading(false);
          return;
        }
      }

      try {
        /**
         * Beide Abfragen GLEICHZEITIG, wenn die Firma schon bekannt ist.
         *
         * Vorher liefen sie nacheinander: zwei volle Netzrunden, bevor
         * irgendetwas erschien. Auf dem Telefon im Keller ist das der
         * Unterschied zwischen „kurz" und „lange".
         */
        const [profile, firmaVorab] = await mitFrist(vomServer ?? serverStand(), PROFIL_FRIST_MS);

        if (!profile) {
          /*
            Hier landet nur noch, wessen users-Dokument zwar LESBAR ist, aber
            keine companyId oder Rolle trägt. Der globale Administrator kommt
            nicht mehr hierher — er ist oben schon abgebogen, bevor überhaupt
            gelesen wurde.
          */
          setError(
            'Kein Benutzerprofil für dieses Konto gefunden. Bitte an die Verwaltung wenden.',
          );
          await abmeldenNaht();
          setUser(null);
          setCompany(null);
        } else {
          setUser(stabil<CurrentUser | null>(profile));
          geladenFuer.current = profile.uid;
          firmaMerken(profile.uid, profile.companyId);
          // Der vorab geladene Stand zählt nur, wenn er zum Profil passt —
          // sonst hätte ein Firmenwechsel die falschen Stammdaten gezeigt.
          const comp =
            firmaVorab && firmaVorab.id === profile.companyId
              ? firmaVorab
              : await mitFristOder(
                  getCompany(profile.companyId),
                  () => firmaSchnell(profile.companyId),
                  START_FRIST_MS,
                );
          setCompany(stabil<Company | null>(comp));
          if (comp) applyBranding(comp);
          /*
            FÜR DEN NÄCHSTEN START ABLEGEN. Unter Firestore erledigt das der
            Zwischenspeicher des SDK von selbst; unter Postgres gibt es keinen,
            und ohne diese Zeile begänne jeder Start wieder mit einem
            Ladebalken — genau die Sekunden, die hier einmal mühsam
            weggeräumt wurden.
          */
          profilMerken(profile, comp);
        }
      } catch (e) {
        if (e instanceof InactiveUserError) {
          setError('Dieses Konto ist deaktiviert. Bitte an die Verwaltung wenden.');
          await abmeldenNaht();
          setUser(null);
          setCompany(null);
        } else if (!sofortDa) {
          /**
           * Hierher führt vor allem ein Fall: erste Anmeldung auf diesem
           * Gerät, und das Netz antwortet nicht. Dann liegt auch nichts im
           * Zwischenspeicher, auf das man ausweichen könnte.
           *
           * `sofortDa` ist der Grund, warum diese Meldung fast nie mehr
           * erscheint: wer schon einmal angemeldet war, ARBEITET bereits,
           * während dieser Versuch noch läuft. Ihn dann mit einer Fehlertafel
           * zu unterbrechen wäre falsch — er hat ja alles, was er braucht.
           *
           * Die Firebase-Meldung wäre hier englisch und technisch („Failed
           * to get document because the client is offline"). Sie sagt dem
           * Monteur im Keller nichts — was er wissen muss, ist: es liegt am
           * Empfang, und Nachladen hilft.
           */
          setError(
            'Die Anmeldedaten konnten nicht geladen werden. Das liegt meist am Empfang — bitte erneut versuchen.',
          );
        }
      } finally {
        setLoading(false);
      }
    };
    const unsub = beiAenderung(async (wer) => {
      const sitzung = wer?.sitzung ?? null;
      if (sitzung && laeuftFuer.current === sitzung) return;
      laeuftFuer.current = sitzung;
      try {
        await verarbeiten(wer);
      } finally {
        if (laeuftFuer.current === sitzung) laeuftFuer.current = null;
      }
    });
    return unsub;
  }, []);

  const signIn = useCallback(async (email: string, password: string, remember = true) => {
    setError(null);
    // Auf einem geteilten Baustellen-Tablet soll die Sitzung mit dem Browser
    // enden — deshalb ist die Dauer wählbar und nicht fest. WIE das erreicht
    // wird, unterscheidet sich je Anmeldung und steht in der Naht.
    await anmeldenNaht(email, password, remember);
  }, []);

  /*
    DAS GERÄT MELDET SICH MIT AB (Prüflauf 25.09.2026, P1-18). Vorher blieb
    seine Push-Marke beim abgemeldeten Konto stehen: auf dem geteilten
    Baustellen-Tablet bekam der Kollege, der sich danach anmeldete, die
    Meldungen des Vorgängers — Abwesenheiten eingeschlossen. Scheitert das
    Abmelden der Marke (kein Netz, kein Push auf diesem Gerät), hält das die
    Abmeldung nicht auf; nach vier Sekunden geht es ohne weiter.
  */
  const signOut = useCallback(async (ueberall = false) => {
    if (user) {
      // Nachgeladen: Firebase Messaging gehört nicht in den Start der App.
      const abmeldenPush = import('@/lib/push').then(({ disablePush }) => disablePush(user.uid));
      await Promise.race([
        abmeldenPush.catch(() => undefined),
        new Promise((weiter) => setTimeout(weiter, 4000)),
      ]);
    }
    await abmeldenNaht(ueberall);
    /*
      WAS DEM NUTZER GEHÖRT, GEHT MIT (Testbericht 30.09.2026, M9): Profil
      und Firma im Zwischenspeicher, die zuletzt gewählte Firma, der
      Warenkorb, ein laufender Einblick — auch die früherer Nutzer dieses
      Geräts. Das Ausgangsfach bleibt: siehe `lib/speicher.ts`.
    */
    benutzerSpurenLoeschen();
  }, [user]);

  /*
    ANDERSWO ABGEMELDET (Testbericht Runde 6, 8.4; 27.10.2026). Wählt jemand
    auf einem anderen Gerät „Auf allen Geräten abmelden“, nimmt die Datenbank
    das Token dieses Geräts sofort nicht mehr an — die App merkte es aber erst
    beim Erneuern des Tokens und zeigte bis dahin leere Listen. Kommt sie
    wieder in den Vordergrund, fragt sie nach (höchstens einmal je Minute);
    ist die Anmeldung fort, steht wieder die Anmeldemaske da, mit dem Grund.
  */
  const angemeldet = !!user || plattformAdmin;
  /*
    SOFORT UND MIT DEM RICHTIGEN GRUND (S-6, Durchsicht 23.11.2026). Bis
    hierher fragte die App nur beim Zurückkommen in den Vordergrund — im
    Büro, wo die App den ganzen Tag im sichtbaren Fenster steht, also kaum:
    nach einem Rollenwechsel waren die Listen leer und jedes Speichern
    meldete ein fehlendes Recht, ohne Erklärung. Jetzt auch jede Minute,
    solange das Fenster sichtbar ist, und gleich nach einem von der
    Datenbank abgewiesenen Aufruf (`abweisung.ts`, höchstens alle 30 s).
    Abgemeldet wird nur, wenn der Anmeldedienst es bestätigt — ein
    abgewiesener Aufruf ist meist eine gewöhnliche fachliche Abweisung, und
    ohne Netz bleibt man angemeldet.
  */
  useEffect(() => {
    if (!angemeldet) return undefined;
    let zuletzt = 0;
    let zuletztAbgewiesen = 0;
    const fragen = () => {
      zuletzt = Date.now();
      // In ein Versprechen gehüllt: eine Prüfung, die die Anmeldung nachbaut, kennt die Frage womöglich nicht.
      void Promise.resolve()
        .then(() => sitzungBeendetGrund())
        .then((grund) => {
          if (!grund) return;
          benutzerSpurenLoeschen();
          setError(grund === 'deaktiviert'
            ? 'Dieses Konto ist deaktiviert. Die Anmeldung wurde beendet.'
            : 'Diese Anmeldung wurde auf einem anderen Gerät beendet — oder deine Rolle wurde geändert. Bitte neu anmelden.');
        })
        .catch(() => undefined);
    };
    const nachsehen = () => {
      if (document.visibilityState !== 'visible' || Date.now() - zuletzt < 60_000) return;
      fragen();
    };
    const nachAbweisung = () => {
      if (Date.now() - zuletztAbgewiesen < 30_000) return;
      zuletztAbgewiesen = Date.now();
      fragen();
    };
    const takt = window.setInterval(nachsehen, 60_000);
    document.addEventListener('visibilitychange', nachsehen);
    window.addEventListener('focus', nachsehen);
    window.addEventListener(AUFRUF_ABGEWIESEN, nachAbweisung);
    return () => {
      window.clearInterval(takt);
      document.removeEventListener('visibilitychange', nachsehen);
      window.removeEventListener('focus', nachsehen);
      window.removeEventListener(AUFRUF_ABGEWIESEN, nachAbweisung);
    };
  }, [angemeldet]);

  /*
    DIE ZWEI-FAKTOR-PFLICHT MITTEN IN DER SITZUNG (K6, Durchsicht 15.11.2026).
    Schaltet die Geschäftsführung sie ein, gilt sie in der Datenbank sofort —
    der Bedarf wurde hier aber nur bei einem Anmeldeereignis gefragt. Bis das
    Token erneuert wurde (bis zu einer Stunde), arbeitete die Buchhalterin in
    einer leeren App, in der jedes Speichern abgewiesen wurde, ohne ein Wort
    warum. Jetzt fragt die App nach — für die drei Rollen der Pflicht, solange
    die Sitzung keinen zweiten Faktor trägt: beim Zurückkommen in den
    Vordergrund und jede Minute, solange sie sichtbar ist. Wer ihn schon hat,
    kostet das kein Netz (`zweiterFaktorBedarf` entscheidet das aus der
    Sitzung). Fehlt er jetzt, steht sofort die Einrichtung da; danach geht es
    wie nach einer Anmeldung weiter.
  */
  const pflichtRolle = !!user && ZWEI_FAKTOR_ROLLEN.includes(user.role);
  useEffect(() => {
    if (!pflichtRolle) return undefined;
    let vorbei = false;
    let zuletzt = 0;
    const nachsehen = (immer: boolean) => {
      if (document.visibilityState !== 'visible') return;
      if (!immer && Date.now() - zuletzt < 30_000) return;
      zuletzt = Date.now();
      void zweiterFaktorBedarf()
        .then((bedarf) => {
          if (vorbei || bedarf === 'keiner') return;
          geladenFuer.current = null;
          setUser(null);
          setCompany(null);
          setZweiterFaktor(bedarf);
        })
        .catch(() => undefined);
    };
    const beiRueckkehr = () => nachsehen(false);
    const takt = window.setInterval(() => nachsehen(true), 60_000);
    document.addEventListener('visibilitychange', beiRueckkehr);
    window.addEventListener('focus', beiRueckkehr);
    return () => {
      vorbei = true;
      window.clearInterval(takt);
      document.removeEventListener('visibilitychange', beiRueckkehr);
      window.removeEventListener('focus', beiRueckkehr);
    };
  }, [pflichtRolle]);

  const resetPassword = useCallback((email: string) => passwortZuruecksetzen(email), []);
  const passwortHilfe = useCallback((benutzername: string) => passwortHilfeAnfragen(benutzername), []);

  // Die Stammdaten liegen bewusst nicht auf einem Live-Abo: sie ändern sich
  // selten, und ein Abo auf `companies` hinge an jeder Sitzung. Nach dem
  // Speichern in den Einstellungen wird stattdessen gezielt nachgeladen.
  const reloadCompany = useCallback(async () => {
    if (!user) return;
    const comp = await getCompany(user.companyId);
    setCompany(comp);
    if (comp) applyBranding(comp);
  }, [user]);

  /*
    EINEN EINBLICK BEGINNEN — UND IHN ZUERST MELDEN.

    Das Protokoll entsteht VOR dem ersten gelesenen Datensatz: scheitert die
    Meldung, beginnt der Einblick gar nicht. Ein Zugang, der sich nicht
    protokollieren lässt, ist genau der Generalschlüssel, den dieser Bau
    vermeiden soll.
  */
  const einblickStarten = useCallback((f: OffeneFreigabe) => {
    void (async () => {
      try {
        await zugriffMelden(f.company_id, f.id, 'Betrieb');
        const comp = await getCompany(f.company_id);
        setEinblickFirma(comp);
        if (comp) applyBranding(comp);
        setEinblick(f);
        try {
          sessionStorage.setItem(EINBLICK_MERKER, f.id);
        } catch {
          /* Ohne Merker überlebt der Einblick kein Neuladen — mehr nicht. */
        }
      } catch (e) {
        setError(grundAus(e, 'Der Einblick ließ sich nicht beginnen.'));
      }
    })();
  }, []);

  const einblickBeenden = useCallback(() => {
    setEinblick(null);
    setEinblickFirma(null);
    try {
      sessionStorage.removeItem(EINBLICK_MERKER);
    } catch {
      /* siehe oben */
    }
  }, []);

  /*
    DAS ZUSAMMENGESETZTE PROFIL EINER SUPPORTSITZUNG.

    Es steht NUR hier und nur, solange ein Einblick läuft. Die Kennung bleibt
    die des Plattformkontos — alles, was dabei entsteht, trägt sie, und genau
    das soll es. Die Rolle ist Administrator, damit die Navigation zeigt, was
    ein Administrator sieht; was davon wirklich geht, entscheidet die
    Datenbank und nicht diese Zeile. Bei der Stufe „ansehen" weist sie jede
    Änderung ab.
  */
  const supportProfil: CurrentUser | null = einblick
    ? {
        uid: plattformKonto?.uid ?? '',
        email: plattformKonto?.email ?? '',
        name: 'Senklot Support',
        role: 'Administrator',
        companyId: einblick.company_id,
        docId: plattformKonto?.uid ?? '',
      }
    : null;

  /*
    DER ZWISCHENSPEICHER GEHÖRT DEM, DER ANGEMELDET IST (Stufe 3,
    `lib/zwischenspeicher.ts`). Wechselt Benutzer oder Betrieb, geht alles
    andere weg. Als Layout-Effekt: der läuft vor den Effekten der Seiten, in
    denen der neue Benutzer abonniert.
  */
  const wirksam = supportProfil ?? user;
  useLayoutEffect(() => {
    zwischenspeicherFuer(wirksam?.uid ?? null, wirksam?.companyId ?? null);
  }, [wirksam?.uid, wirksam?.companyId]);

  /*
    DIE EINSÄTZE AM GERÄT GEHÖREN GENAU EINEM MONTEUR (P-8). Hier laufen alle
    Fälle zusammen, in denen sie gehen müssen: niemand (mehr) angemeldet, ein
    anderes Konto oder ein anderer Betrieb, die Rolle ist nicht mehr Monteur —
    und beim Start, was älter als heute ist.
  */
  const monteurUid = wirksam && istAussendienst(wirksam.role) ? wirksam.uid : null;
  useEffect(() => {
    if (loading) return;
    if (!monteurUid || !wirksam) einsatzVorratLoeschen();
    else void einsatzVorrat().then((v) => v?.vorratAufraeumen({ uid: monteurUid, companyId: wirksam.companyId }));
    // Nach Konto, Betrieb und Rolle, nicht nach dem Objekt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, monteurUid, wirksam?.companyId]);

  return (
    <AuthContext.Provider
      value={{
        user: wirksam,
        company: einblick ? einblickFirma : company,
        loading,
        error,
        signIn,
        signOut,
        resetPassword,
        passwortHilfe,
        reloadCompany,
        plattformAdmin,
        plattformEmail: plattformAdmin ? plattformKonto?.email ?? '' : '',
        einblick,
        einblickStarten,
        einblickBeenden,
        zweiterFaktor,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth muss innerhalb von <AuthProvider> verwendet werden.');
  return ctx;
}
