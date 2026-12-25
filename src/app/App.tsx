import { Suspense, lazy, useEffect, useState } from 'react';
import MarkenBand from '@/components/MarkenBand';
import EinblickProtokoll from '@/components/EinblickProtokoll';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './AuthContext';
import { beiPasswortRuecksetzung, passwortRuecksetzungErledigt, startpasswortOffen } from '@/lib/auth/sitzung';
import { istBenutzerkonto } from '@shared/benutzername';
import { RequireAuth, RequireRole, RequireModul, RequireNav } from './guards';
import { KONTOAUSZUG_ROLLEN } from './navigation';
import { SeitenHilfeProvider } from '@/components/SeitenHilfe';
import ErrorBoundary from './ErrorBoundary';
import Unterreiter from '@/components/Unterreiter';
import Layout from './Layout';
import { LoadingState, SeitenPlatzhalter } from '@/components/States';
import { SCHEIN_ROLLEN } from '@/lib/permissions';
import { ANNAHME_PFAD } from '@/features/quotes/annahmePfad';

/**
 * Jede Ansicht ist ein eigenes Paket.
 *
 * WARUM. Vorher lag die ganze App in EINER Datei von 1,05 MB. Der Monteur
 * lud die Rechnungsansicht, die Nachkalkulation und die Benutzerverwaltung
 * mit, bevor er seine Zeit buchen konnte. Am Schreibtisch faellt das nicht
 * auf; auf dem Telefon kostet es zweimal — einmal die Uebertragung ueber
 * Mobilfunk, und dann noch einmal das Auswerten von einem Megabyte
 * JavaScript, was auf einem aelteren Geraet fuer sich genommen ein bis zwei
 * Sekunden dauert.
 *
 * Anmeldung, Layout und Waechter bleiben fest eingebunden: sie werden IMMER
 * gebraucht, und ein Nachladen ausgerechnet der Anmeldeseite waere ein
 * zusaetzlicher Schritt genau dort, wo noch gar nichts zu sehen ist.
 *
 * DER PREIS: das erste Oeffnen einer Ansicht kostet eine kurze Nachladepause,
 * und ohne Netz ist eine noch nie geoeffnete Ansicht nicht erreichbar. Gegen
 * das Zweite arbeitet der Service Worker, der die Pakete nach dem ersten
 * Besuch vorhaelt.
 */
/*
  FEST EINGEBUNDEN, wie oben gesagt (seit 10.10.2026 auch so umgesetzt —
  vorher wurde sie doch nachgeladen, ein zusätzlicher Weg durchs Netz vor
  dem ersten Bild für jeden, der nicht angemeldet ist).
*/
import LoginPage from '@/features/auth/LoginPage';
import { ansicht, nebenbei, vollstaendig } from '@/lib/ansichten';
import { inDerselbenGruppe } from '@/features/settings/gruppen';
// Ausserhalb der Anmeldung: das Impressum muss jeder lesen können, auch ohne Konto.
const ImpressumView = lazy(() => import('@/features/recht/ImpressumView'));
const DatenschutzView = lazy(() => import('@/features/recht/DatenschutzView'));
const AngebotAnnahmeSeite = lazy(() => import('@/features/angebotAnnahme/AngebotAnnahmeSeite'));
/*
  PASSWORTVERGABE UND ZWEITER FAKTOR ERST BEI BEDARF (V11). Bis dahin waren
  beide fest eingebunden; der gemeinsame Baustein war an seiner Grenze, und
  fast niemand braucht sie beim Start. Dass sie nachgeladen werden, darf aber
  niemanden aufhalten: mit Frist und Neuladen wie jede Ansicht
  (`vollstaendig`), und die offene Vergabe nach einem Link übersteht das
  Neuladen (`beiPasswortRuecksetzung`).
*/
const PasswortAendern = lazy(() => vollstaendig(import('@/features/auth/PasswortAendern')));
const ZweiFaktorTor = lazy(() => vollstaendig(import('@/features/auth/ZweiFaktorTor')));
const PlattformView = lazy(() => import('@/features/plattform/PlattformView'));
/*
  DIE ERINNERUNG AN GESICHERTE SCHEINE KOMMT NACH DEM START (K-6, 30.11.2026).
  Sie zeichnet nichts und meldet sich frühestens am siebten Tag; beim Start
  braucht sie niemand. Fest eingebunden lag sie im gemeinsamen Baustein, und
  der Leistungswächter stand über der Grenze. `nebenbei`: lädt sie nicht,
  läuft die App ohne sie — sie steht außerhalb jeder Fehlergrenze.
*/
const SicherungErinnerung = lazy(() => nebenbei(() => import('@/components/SicherungErinnerung')));
const MusterView = lazy(() => import('@/features/muster/MusterView'));
const UnbekannteSeite = lazy(() => vollstaendig(import('./UnbekannteSeite')));
const DashboardView = ansicht('/', () => import('@/features/dashboard/DashboardView'));
const TimeView = ansicht('/time', () => import('@/features/time/TimeView'));
const OrderView = ansicht('/material', () => import('@/features/orders/OrderView'));
const AdminOrdersView = ansicht('/anforderungen', () => import('@/features/orders/AdminOrdersView'));
const StockView = ansicht('/lager', () => import('@/features/orders/StockView'));
const ZaehllisteView = ansicht('/lager', () => import('@/features/orders/ZaehllisteView'));
const AdminProjectsView = ansicht('/admin-projects', () => import('@/features/projects/AdminProjectsView'));
const BaustellenakteView = ansicht('/admin-projects', () => import('@/features/projects/BaustellenakteView'));
const CustomersView = ansicht('/customers', () => import('@/features/customers/CustomersView'));
const KundenakteView = ansicht('/customers', () => import('@/features/customers/KundenakteView'));
const WartungenView = ansicht('/wartungen', () => import('@/features/maintenance/WartungenView'));
const QuotesView = ansicht('/quotes', () => import('@/features/quotes/QuotesView'));
const AngebotView = ansicht('/quotes', () => import('@/features/quotes/AngebotView'));
const EingaengeView = ansicht('/eingaenge', () => import('@/features/auftragseingang/EingaengeView'));
const EingangView = ansicht('/eingaenge', () => import('@/features/auftragseingang/EingangView'));
const LiegenschaftenView = ansicht('/liegenschaften', () => import('@/features/liegenschaften/LiegenschaftenView'));
const LiegenschaftView = ansicht('/liegenschaften', () => import('@/features/liegenschaften/LiegenschaftView'));
const NachrichtenView = ansicht('/nachrichten', () => import('@/features/nachrichten/NachrichtenView'));
const NachkalkulationView = ansicht('/costing', () => import('@/features/costing/NachkalkulationView'));
const WorkSheetView = ansicht('/worksheets', () => import('@/features/worksheets/WorkSheetView'));
const VacationsView = ansicht('/vacations', () => import('@/features/vacations/VacationsView'));
const SonderurlaubView = ansicht('/sonderurlaub', () => import('@/features/vacations/SonderurlaubView'));
const ModulesView = ansicht('/settings', () => import('@/features/modules/ModulesView'));
const SicherungView = ansicht('/settings', () => import('@/features/settings/SicherungView'));
const WorkSheetsListView = ansicht('/worksheets', () => import('@/features/worksheets/WorkSheetsListView'));
const MyProjectsView = ansicht('/my-projects', () => import('@/features/projects/MyProjectsView'));
const AssignmentsView = ansicht('/assignments', () => import('@/features/assignments/AssignmentsView'));
const MyScheduleView = ansicht('/my-schedule', () => import('@/features/assignments/MyScheduleView'));
const WochenplanView = ansicht(['/assignments', '/my-schedule'], () => import('@/features/assignments/WochenplanView'));
const RechnungenSeite = ansicht('/invoices', () => import('@/features/invoices/RechnungenSeite'));
const KontoauszugView = ansicht('/invoices', () => import('@/features/invoices/KontoauszugView'));
const AccountingView = ansicht('/accounting', () => import('@/features/accounting/AccountingView'));
const UserMgmtView = ansicht('/user-mgmt', () => import('@/features/users/UserMgmtView'));
const BenutzerakteView = ansicht('/user-mgmt', () => import('@/features/users/BenutzerakteView'));
const SettingsView = ansicht('/settings', () => import('@/features/settings/SettingsView'));
const KontenrahmenView = ansicht('/settings', () => import('@/features/settings/KontenrahmenView'));
const SupportzugangView = ansicht('/settings', () => import('@/features/settings/SupportzugangView'));
const FirmendatenView = ansicht('/settings', () => import('@/features/settings/FirmendatenView'));
const NotificationSettings = ansicht('/settings', () => import('@/features/settings/NotificationSettings'));
const EinstellungenUebersicht = ansicht('/settings', () => import('@/features/settings/EinstellungenUebersicht'));
const PapierkorbView = ansicht('/settings', () => import('@/features/papierkorb/PapierkorbView'));
const NachrichtenEinstellungen = ansicht('/settings', () => import('@/features/nachrichten/NachrichtenEinstellungen'));
const FahrzeugeView = ansicht('/settings', () => import('@/features/settings/FahrzeugeView'));
const ZeitfelderView = ansicht('/settings', () => import('@/features/settings/ZeitfelderView'));

/**
 * App-Wurzel: Auth-Provider + Routing. Jede geschützte Route liegt hinter
 * RequireAuth; rollenspezifische hinter RequireRole. Serverseitig setzt der
 * Zeilenschutz der Datenbank dieselben Grenzen durch.
 */
export default function App() {
  return (
    <AuthProvider>
      <AppInhalt />
    </AuthProvider>
  );
}

/**
 * DER GLOBALE ADMINISTRATOR KOMMT GAR NICHT ERST IN DIE APP.
 *
 * Er hat kein `users`-Dokument und damit weder Betrieb noch Rolle. Statt ihn
 * durch `RequireAuth` zu schicken — das ihn mangels `user` zur Anmeldung
 * zurückwürfe, wo er schon angemeldet ist — bekommt er seine eine Seite, ohne
 * Layout und ohne Navigation.
 *
 * Das ist die sichtbare Form der Zusage: dieses Konto legt Betriebe an und
 * sieht in keinen hinein. Die Grenze selbst steht nicht hier, sondern im
 * Zeilenschutz (jede Richtlinie verlangt einen Betrieb im Token, und er hat
 * keinen) und in der Edge Function, die den Betrieb anlegt.
 */
function AppInhalt() {
  const { plattformAdmin, loading, einblick, user, signOut, zweiterFaktor } = useAuth();
  /*
    Die Wiederherstellungscodes nach der Einrichtung. Sie stehen über allem,
    bis sie als notiert bestätigt sind: mit dem Bestätigen des Faktors lädt
    die App schon im Hintergrund, und ohne diesen Halt wären die Codes weg,
    bevor jemand sie lesen konnte.
  */
  const [neueCodes, setNeueCodes] = useState<string[] | null>(null);
  const ort = useLocation();
  const navigate = useNavigate();

  /*
    DIE PLATTFORMSEITE HAT IHRE EIGENE ADRESSE (Testbericht 30.09.2026, G21).
    Sie wird ohne Routen gezeigt; die Adresse blieb deshalb nach dem Anmelden
    auf /login und nach „Einblick beenden“ auf der letzten Unterseite des
    Betriebs stehen. Läuft ein Einblick, führt eine eigene Route von
    /plattform auf die Startseite.
  */
  useEffect(() => {
    if (!loading && plattformAdmin && !einblick && ort.pathname !== '/plattform' && ort.pathname !== '/_muster'
        && ort.pathname !== ANNAHME_PFAD) {
      navigate('/plattform', { replace: true });
    }
  }, [loading, plattformAdmin, einblick, ort.pathname, navigate]);

  /*
    WER ÜBER EINEN RÜCKSETZLINK KOMMT, WIRD ZUERST NACH EINEM PASSWORT
    GEFRAGT — vor der App, vor der Plattformseite, vor allem.

    Bis zum 20.09.2026 fehlte diese Seite ganz. Der Link meldete den
    Empfänger an und liess ihn stehen: drin, aber ohne je ein Passwort zu
    kennen. Beim nächsten Start hatte er nichts einzutippen. Für den ersten
    Administrator eines neuen Betriebs war das ein einziger Besuch und danach
    ausgesperrt; für jeden Mitarbeiter dasselbe, denn die Willkommensmail ist
    derselbe Link.

    DAS HORCHEN MUSS BEIM ERSTEN AUFBAU STEHEN. `supabase-js` liest den
    Verweis aus der Adresse, sobald der Client entsteht, und meldet
    `PASSWORD_RECOVERY` genau einmal. Wer sich später anhängt, verpasst es.
  */
  const [passwortFaellig, setPasswortFaellig] = useState<false | 'link' | 'start'>(false);
  useEffect(() => beiPasswortRuecksetzung(() => setPasswortFaellig('link')), []);

  /*
    DASSELBE NACH EINEM STARTPASSWORT DES BÜROS. Wer mit dem Passwort
    hereinkommt, das die Geschäftsführung vergeben hat, vergibt zuerst ein
    eigenes — sonst bliebe ein Passwort in Gebrauch, das jemand anderes
    kennt. Die Marke setzen `mitarbeiter-anlegen` und `passwort-vergeben`.
  */
  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let weg = false;
    void startpasswortOffen().then((offen) => {
      if (offen && !weg) setPasswortFaellig((f) => f || 'start');
    });
    return () => {
      weg = true;
    };
  }, [uid]);

  /*
    DIE SEITE DES ANNAHME-LINKS (M02a) GEHÖRT DEM KUNDEN — vor allem anderen,
    gleich, wer in diesem Browser gerade angemeldet ist. Ein Büro, das seinen
    eigenen Link ausprobiert, soll dieselbe Seite sehen wie der Kunde, nicht
    seine offene Zwei-Faktor-Abfrage oder die Plattformseite.
  */
  if (ort.pathname === ANNAHME_PFAD) {
    return (
      <ErrorBoundary ohneMelden>
        <Suspense fallback={<LoadingState label="Wird geladen …" />}>
          <AngebotAnnahmeSeite />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (neueCodes || (!loading && zweiterFaktor !== 'keiner')) {
    return (
      <ErrorBoundary ohneMelden>
        {/* Auch beim Warten ein Ausgang: der Knopf der Seite selbst kommt erst mit ihr. */}
        <Suspense fallback={(
          <div className="p-6">
            <LoadingState label="Wird geladen …" />
            <button type="button" className="link inline-flex min-h-touch items-center text-meta" onClick={() => void signOut()}>Abmelden</button>
          </div>
        )}>
          <ZweiFaktorTor
            bedarf={zweiterFaktor}
            codes={neueCodes}
            onCodes={setNeueCodes}
            onCodesFertig={() => setNeueCodes(null)}
            onAbmelden={() => void signOut()}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (passwortFaellig) {
    return (
      // Derselbe Rahmen wie die Zwei-Faktor-Seite davor: Raster und Blatt gehören zur App (V11).
      <div className="hauptflaeche recht-flaeche"><main className="inhalt konto-tor"><div className="space-y-6">
        <MarkenBand />
        <header className="space-y-1">
          <h1 className="font-titel text-2xl font-normal text-ink-deep">Willkommen</h1>
          <p className="text-meta text-ink-muted">
            {passwortFaellig === 'start'
              ? 'Du bist mit einem Startpasswort angemeldet. Vergib zuerst ein eigenes — danach geht es weiter.'
              : 'Vergib zuerst ein Passwort. Danach geht es weiter.'}
          </p>
        </header>
        <ErrorBoundary ohneMelden>
          <Suspense fallback={<LoadingState label="Wird geladen …" />}>
            <PasswortAendern
              erstmalig
              nachStartpasswort={passwortFaellig === 'start'}
              benutzerkonto={istBenutzerkonto(user?.email)}
              onFertig={() => { passwortRuecksetzungErledigt(); setPasswortFaellig(false); }}
            />
          </Suspense>
        </ErrorBoundary>
        {/*
          EIN AUSGANG. Wer auf einem gemeinsamen Gerät mit dem falschen Konto
          hereinkommt — der Kollege hatte sich nicht abgemeldet, oder der Link
          war für jemand anderen —, stand hier fest: nur das Passwortformular,
          kein Weg hinaus (Prüflauf L3). Abmelden verlangt kein Passwort.
        */}
        <div className="text-meta text-ink-muted">
          <p>Nicht dein Konto?</p>
          <button
            type="button"
            className="link inline-flex min-h-touch items-center"
            onClick={() => {
              void signOut().finally(() => setPasswortFaellig(false));
            }}
          >
            Abmelden
          </button>
        </div>
      </div></main></div>
    );
  }

  /*
    DAS PLATTFORMKONTO SIEHT SEINE EINE SEITE — SOLANGE ES NICHT IN EINEM
    BETRIEB IST.

    Läuft ein Einblick, fällt es durch auf den gewöhnlichen Weg und bekommt
    die ECHTE App: dieselben Ansichten, dieselben Reiter, dieselbe
    Datenschicht. Sein Profil setzt `AuthContext` dafür zusammen; was davon
    wirklich geht, entscheidet die Datenbank.

    Bis zum 21.09.2026 stand hier eine zweite, eigene Oberfläche mit vier
    Listen ohne Details. Sie beantwortete die Frage nicht, mit der ein Betrieb
    anruft — und wäre jeder Änderung an der App hinterhergelaufen.
  */
  /*
    Die Musterseite der Linie „Lot“ auch für den globalen Admin: er hat keine
    Hülle mit Navigation, die Seite steht deshalb für sich (Protokoll 4.2).
  */
  if (!loading && plattformAdmin && !einblick && ort.pathname === '/_muster') {
    return (
      <Suspense fallback={<LoadingState label="Wird geladen …" />}>
        <SeitenHilfeProvider>
          <main className="inhalt">
            <MusterView />
          </main>
        </SeitenHilfeProvider>
      </Suspense>
    );
  }

  if (!loading && plattformAdmin && !einblick) {
    return (
      <Suspense fallback={<LoadingState label="Wird geladen …" />}>
        <PlattformView />
      </Suspense>
    );
  }

  return (
    <>
      <Routes>
        <Route
          path="/login"
          element={
            <ErrorBoundary ohneMelden>
              <Suspense fallback={<LoadingState label="Anmeldung wird geladen …" />}>
                <LoginPage />
              </Suspense>
            </ErrorBoundary>
          }
        />
        <Route
          path="/impressum"
          element={
            <ErrorBoundary ohneMelden>
              <Suspense fallback={<LoadingState label="Wird geladen …" />}>
                <ImpressumView />
              </Suspense>
            </ErrorBoundary>
          }
        />
        <Route
          path="/datenschutz"
          element={
            <ErrorBoundary ohneMelden>
              <Suspense fallback={<LoadingState label="Wird geladen …" />}>
                <DatenschutzView />
              </Suspense>
            </ErrorBoundary>
          }
        />
        <Route
          path="/*"
          element={
            <RequireAuth>
              {/* K-6: nicht angekommene Scheine nur auf diesem Gerät — Erinnerung und Aufräumen nach Frist. */}
              <Suspense fallback={null}>
                <SicherungErinnerung />
              </Suspense>
              <Layout>
                {/* Fehlergrenze INNERHALB des Layouts: schlägt eine Ansicht
                    fehl, bleibt die Navigation bedienbar — und ein Tipp auf
                    einen anderen Menüpunkt beginnt dort ohne die Tafel. */}
                <ErrorBoundary zuruecksetzenBei={ort.pathname}>
                  {/*
                    Die Wartegrenze liegt ebenfalls INNERHALB des Layouts.
                    Läge sie außen, verschwände beim Wechsel zwischen zwei
                    Ansichten kurz die ganze Navigation — die Leiste am
                    unteren Rand eingeschlossen. Sie soll stehen bleiben,
                    während der Inhalt nachlädt.
                  */}
                  <Suspense fallback={<SeitenPlatzhalter />}>
                    <EinblickProtokoll>
                      <AppRoutes />
                    </EinblickProtokoll>
                  </Suspense>
                </ErrorBoundary>
              </Layout>
            </RequireAuth>
          }
        />
      </Routes>
    </>
  );
}

/**
 * Wer wohin darf, steht NUR in `navigation.ts`.
 *
 * Hier stand es früher ein zweites Mal, als `RequireRole` je Route — und die
 * beiden Listen waren bereits auseinandergelaufen: die Projektleitung sah
 * fünf Reiter, die sie nicht betreten konnte. `RequireNav` liest Rolle UND
 * Modul aus demselben Eintrag, aus dem auch der Reiter gebaut wird. Damit
 * kann diese Sorte Sackgasse nicht mehr entstehen.
 */
function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<RequireNav path="/"><DashboardView /></RequireNav>} />
      {/* Musterseite der Linie „Lot“ — Werkzeug für die Abnahme, kein Menüpunkt. */}
      <Route path="/_muster" element={<RequireRole roles={['Administrator']}><MusterView /></RequireRole>} />

      {/* Außendienst */}
      {/* Die Zeiterfassung steht JEDER Rolle offen (auch der Buchhaltung:
          Krankenstand und Urlaub) — wie Legacy:1954, das den Tab ungeprüft
          setzt. */}
      <Route path="/time" element={<RequireNav path="/time"><TimeView /></RequireNav>} />
      {/*
        Drei eigene Bereiche statt eines Reiters mit Unterreitern — drei
        Tätigkeiten von drei verschiedenen Leuten. Die Rollen stehen in
        navigation.ts, `RequireNav` liest sie von dort.
      */}
      <Route path="/material" element={<RequireNav path="/material"><OrderView /></RequireNav>} />
      <Route
        path="/anforderungen"
        element={<RequireNav path="/anforderungen"><AdminOrdersView /></RequireNav>}
      />
      <Route path="/lager" element={<RequireNav path="/lager"><StockView /></RequireNav>} />
      {/* F14: eine Zählliste — wer das Lager sieht, sieht auch sie (`path="/lager"`). */}
      <Route path="/lager/inventur/:id" element={<RequireNav path="/lager"><ZaehllisteView /></RequireNav>} />
      {/*
        Die Unterreiter-Adressen bleiben als Weiterleitung bestehen: sie
        stehen in Lesezeichen und in den Meldungen, die schon verschickt
        wurden. Eine tote Adresse dort wäre ein Fehler ohne Not.
      */}
      <Route path="/material/anfordern" element={<Navigate to="/material" replace />} />
      <Route path="/material/anforderungen" element={<Navigate to="/anforderungen" replace />} />
      <Route path="/material/lager" element={<Navigate to="/lager" replace />} />
      {/* Strikt nur reine Mitarbeiter (Legacy:1980) — GF/Admin nutzen die
          Verwaltungssicht. */}
      <Route
        path="/my-schedule/*"
        element={
          <RequireNav path="/my-schedule">
            <Unterreiter
              basis="/my-schedule"
              // Die beiden Seiten sind seit V11 schon die Reiter des Bereichs „Planung“ — zweimal dieselbe Leiste hieße zwei Wege.
              ohneLeiste
              elemente={{
                mein: <MyScheduleView />,
                team: <WochenplanView nurLesen />,
              }}
            />
          </RequireNav>
        }
      />
      {/*
        Urlaub beantragen darf jede Rolle — auch Buchhaltung und Verwaltung
        nehmen Urlaub. Wer entscheiden darf, entscheidet die Ansicht selbst
        anhand der Rolle; die harte Grenze steht in der Datenbank.
      */}
      <Route path="/vacations" element={<RequireNav path="/vacations"><VacationsView /></RequireNav>} />
      <Route path="/sonderurlaub" element={<RequireNav path="/sonderurlaub"><SonderurlaubView /></RequireNav>} />
      <Route
        path="/my-projects"
        element={<RequireNav path="/my-projects"><MyProjectsView /></RequireNav>}
      />
      <Route
        path="/worksheets"
        element={<RequireNav path="/worksheets"><WorkSheetsListView /></RequireNav>}
      />
      {/*
        Der EINZELNE Schein hat bewusst keinen Reiter: er wird immer aus der
        Liste oder aus dem Einsatzplan heraus geöffnet, zu einem bestimmten
        Tag. Deshalb steht die Rollenprüfung hier ausnahmsweise ausgeschrieben
        — erstellen darf ihn, wer rausfährt.
      */}
      <Route
        path="/worksheet"
        element={
          <RequireModul id="scheine">
            {/*
              Die Rollen stehen in `permissions.ts`, nicht hier ausgeschrieben:
              die Liste der Scheine sehen auch Buchhaltung und Verwaltung, ihre
              Knöpfe hierher („Neuer Schein", „Weiterbearbeiten") aber nur,
              wer nach derselben Liste schreiben darf (`canWriteWorkSheet`).
              Zwei getrennte Aufzaehlungen laufen auseinander, und dann
              fuehrt ein Knopf auf eine gesperrte Seite — so geschehen mit
              „Neuer Schein" (Prüflauf 25.09.2026, P4-04).
            */}
            <RequireRole roles={SCHEIN_ROLLEN}>
              <WorkSheetView />
            </RequireRole>
          </RequireModul>
        }
      />

      {/* Verwaltung */}
      <Route path="/costing" element={<RequireNav path="/costing"><NachkalkulationView /></RequireNav>} />
      <Route path="/quotes" element={<RequireNav path="/quotes"><QuotesView /></RequireNav>} />
      {/* Ein Angebot — dieselbe Prüfung wie die Liste, aus demselben Grund wie bei den Akten. */}
      <Route
        path="/quotes/:id"
        element={
          <RequireNav path="/quotes">
            <AngebotView />
          </RequireNav>
        }
      />
      {/* Der Auftragseingang (M02b) — Liste und ein Eingang, mit derselben Prüfung (Rolle und Unterfähigkeit). */}
      <Route path="/eingaenge" element={<RequireNav path="/eingaenge"><EingaengeView /></RequireNav>} />
      <Route
        path="/eingaenge/:id"
        element={
          <RequireNav path="/eingaenge">
            <EingangView />
          </RequireNav>
        }
      />
      {/* Die Nachrichten (M10/B09) — Posteingang und Gespräch unter derselben Prüfung (Rolle und Modul). */}
      <Route path="/nachrichten" element={<RequireNav path="/nachrichten"><NachrichtenView /></RequireNav>} />
      <Route
        path="/nachrichten/:kanal"
        element={
          <RequireNav path="/nachrichten">
            <NachrichtenView />
          </RequireNav>
        }
      />
      {/* Die Liegenschaften (M02c) — Liste und Akte, mit derselben Prüfung (Rolle und Unterfähigkeit). */}
      <Route path="/liegenschaften" element={<RequireNav path="/liegenschaften"><LiegenschaftenView /></RequireNav>} />
      <Route
        path="/liegenschaften/:id"
        element={
          <RequireNav path="/liegenschaften">
            <LiegenschaftView />
          </RequireNav>
        }
      />
      <Route path="/customers" element={<RequireNav path="/customers"><CustomersView /></RequireNav>} />
      {/*
        Die Akte eines Kunden. Sie hängt an derselben Prüfung wie die Liste
        (`path="/customers"`): wer die Liste sehen darf, darf auch die Akte —
        eine eigene Rollenangabe hier wäre eine zweite Wahrheit über dieselbe
        Frage und liefe irgendwann auseinander.
      */}
      <Route
        path="/customers/:id"
        element={
          <RequireNav path="/customers">
            <KundenakteView />
          </RequireNav>
        }
      />
      <Route path="/wartungen" element={<RequireNav path="/wartungen"><WartungenView /></RequireNav>} />
      <Route
        path="/admin-projects"
        element={<RequireNav path="/admin-projects"><AdminProjectsView /></RequireNav>}
      />
      {/*
        Die Akte einer Baustelle. Sie hängt an derselben Prüfung wie die Liste
        (`path="/admin-projects"`): wer die Liste sehen darf, darf auch die
        Akte — eine eigene Rollenangabe hier wäre eine zweite Wahrheit über
        dieselbe Frage und liefe irgendwann auseinander.
      */}
      <Route
        path="/admin-projects/:id"
        element={
          <RequireNav path="/admin-projects">
            <BaustellenakteView />
          </RequireNav>
        }
      />
      {/*
        Einsatzplanung unter EINEM Reiter, zwei Unterseiten: die Woche (mit
        dem Monat, `?ansicht=monat`) beantwortet „wer ist frei", „Tag" traegt
        den einzelnen Tag ein. Der alte Pfad `/assignments` fuehrt weiterhin
        hierher — `Unterreiter` leitet auf die erste Unterseite weiter, damit
        bestehende Verweise (z. B. „Zur Einsatzplanung" auf der Startseite)
        nicht ins Leere gehen. Seit Runde 4 ohne Reiterleiste: der Umschalter
        „Woche | Monat | Tag" steht in der Steuerung der Seite.
      */}
      <Route
        path="/assignments/*"
        element={
          <RequireNav path="/assignments">
            <Unterreiter
              basis="/assignments"
              ohneLeiste
              elemente={{
                tag: <AssignmentsView />,
                woche: <WochenplanView />,
              }}
            />
          </RequireNav>
        }
      />
      <Route path="/user-mgmt" element={<RequireNav path="/user-mgmt"><UserMgmtView /></RequireNav>} />
      {/*
        Die Akte eines Benutzers, unter dem Pfad der Liste: wer die Liste
        sehen darf, darf auch die Akte. Eine eigene Rollenangabe hier wäre
        eine zweite Wahrheit über dieselbe Frage.
      */}
      <Route
        path="/user-mgmt/:uid"
        element={
          <RequireNav path="/user-mgmt">
            <BenutzerakteView />
          </RequireNav>
        }
      />
      {/*
        Einstellungen unter EINEM Reiter: die eigenen Meldungen (jede Rolle),
        die Sätze des Betriebs (Geschäftsführung) und die Module (allein der
        Administrator, Trigger `companies_einstellungen`). Der Reiter
        steht allen offen, weil die Meldungen jedem gehören — was enger ist,
        steht als Rollenliste bei der Unterseite.

        Die Module tragen bewusst KEIN Modul: wäre die Modulverwaltung selbst
        abschaltbar, könnte man sich aussperren und nie wieder hineinkommen.
      */}
      <Route
        path="/settings/*"
        element={
          <RequireNav path="/settings">
            <Unterreiter
              basis="/settings"
              nachbarn={inDerselbenGruppe}
              elemente={{
                uebersicht: <EinstellungenUebersicht />,
                meldungen: <NotificationSettings />,
                firma: <FirmendatenView />,
                saetze: <SettingsView teil="saetze" />,
                rechnung: <SettingsView teil="rechnung" />,
                nummern: <SettingsView teil="nummern" />,
                personal: <SettingsView teil="personal" />,
                konten: <KontenrahmenView />,
                support: <SupportzugangView />,
                module: <ModulesView />,
                sicherung: <SicherungView />,
                papierkorb: <PapierkorbView />,
                fahrzeuge: <FahrzeugeView />,
                zeitfelder: <ZeitfelderView />,
                nachrichten: <NachrichtenEinstellungen />,
              }}
            />
          </RequireNav>
        }
      />

      {/* Buchhaltung */}
      <Route path="/invoices" element={<RequireNav path="/invoices"><RechnungenSeite /></RequireNav>} />
      {/*
        DER KONTOAUSZUG (F13) unter derselben Prüfung wie die Rechnungen —
        dazu nur, wer Zahlungen erfasst: die Projektleitung liest Rechnungen,
        verbucht aber nichts (die Datenbank weist sie ebenso ab).
      */}
      <Route
        path="/invoices/kontoauszug"
        element={
          <RequireNav path="/invoices">
            <RequireRole roles={KONTOAUSZUG_ROLLEN}>
              <KontoauszugView />
            </RequireRole>
          </RequireNav>
        }
      />
      <Route
        path="/accounting"
        element={<RequireNav path="/accounting"><AccountingView /></RequireNav>}
      />

      {/*
        Die alten Adressen bleiben erreichbar.
        WARUM DAS NICHT VERZICHTBAR IST: In bereits zugestellten
        Push-Meldungen stehen /admin-orders und /order. Wer eine alte Meldung
        antippt, landete sonst kommentarlos auf der Startseite — und suchte
        dann die Anforderung, die ihn eigentlich hergerufen hatte. Dasselbe
        gilt für Lesezeichen im Büro.
      */}
      <Route path="/order" element={<Navigate to="/material" replace />} />
      <Route path="/admin-orders" element={<Navigate to="/anforderungen" replace />} />
      <Route path="/stock" element={<Navigate to="/lager" replace />} />
      <Route path="/notifications" element={<Navigate to="/settings/meldungen" replace />} />
      <Route path="/modules" element={<Navigate to="/settings/module" replace />} />

      {/* Gleich, wie der Betrieb hereinkam: im Einblick steht die Adresse der Plattform noch da, ein Zeiger auf die Hülle ebenso. */}
      <Route path="/plattform" element={<Navigate to="/" replace />} />
      <Route path="/index.html" element={<Navigate to="/" replace />} />
      <Route path="*" element={<UnbekannteSeite />} />
    </Routes>
  );
}
