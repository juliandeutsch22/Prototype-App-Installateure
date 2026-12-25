/**
 * Die Anmeldung auf Supabase Auth.
 *
 * DREI UNTERSCHIEDE ZU FIREBASE, und alle drei haben Folgen:
 *
 * 1. ES GIBT KEINEN ZWISCHENSPEICHER. Das Firestore-SDK legt jedes gelesene
 *    Dokument von selbst ab, und der Start las daraus, bevor er das Netz
 *    fragte. Supabase tut das nicht. Ohne Ersatz stünde der Monteur im Keller
 *    bei jedem Start vor einem Ladebalken — genau die Sekunden, die dieses
 *    Projekt einmal mühsam weggeräumt hat. Deshalb führt diese Datei einen
 *    eigenen, kleinen Zwischenspeicher.
 *
 * 2. DIE SITZUNGSDAUER WIRD NICHT BEIM ANMELDEN GEWÄHLT, sondern am Speicher.
 *    `browserLocalPersistence` gibt es nicht; stattdessen entscheidet ein
 *    Adapter, ob die Sitzung im `localStorage` oder im `sessionStorage`
 *    landet. Siehe `sitzungsSpeicher` in `lib/supabase.ts`.
 *
 * 3. DAS PROFIL STEHT IN EINER TABELLE MIT ZEILENSCHUTZ. Ein Konto ohne Zeile
 *    in der Belegschaft bekommt keine Fehlermeldung, sondern eine leere
 *    Antwort — anders als unter Firestore, wo die fehlende Zeile einen
 *    abgewiesenen Zugriff ergab. Für den globalen Administrator ist das der
 *    ruhigere Weg.
 */
import { AuthUnknownError, isAuthRetryableFetchError, isAuthSessionMissingError } from '@supabase/supabase-js';
import type { Company, CurrentUser, Role } from '@/types';
import { supabaseClient, merkenSetzen, pruefClient, clientMitToken } from '@/lib/supabase';
import { AnmeldeFehler, InactiveUserError, type AnmeldeAblehnung, type Angemeldet } from '../kern';
import { anmeldeAdresse, istBenutzerkonto, KEIN_MAILKONTO } from '@shared/benutzername';
import { ruecksprungAdresse } from '@shared/plattform';

/** Wo der eigene Zwischenspeicher liegt. */
const SPEICHER = 'senklot.sitzung';

interface Gemerkt {
  profil: CurrentUser;
  firma: Company | null;
}

function lesen(uid: string): Gemerkt | null {
  try {
    const roh = localStorage.getItem(`${SPEICHER}.${uid}`);
    return roh ? (JSON.parse(roh) as Gemerkt) : null;
  } catch {
    // Privates Fenster oder blockierte Website-Daten: dann eben ohne.
    return null;
  }
}

export function beiAenderung(ruf: (wer: Angemeldet | null) => void): () => void {
  const c = supabaseClient();
  /*
    `onAuthStateChange` meldet sich beim Anhängen SOFORT mit dem aktuellen
    Stand — auch mit `null`, wenn noch keine Sitzung wiederhergestellt ist.
    Genau wie `onAuthStateChanged` bei Firebase; die Ansicht braucht also
    keinen zweiten Weg für „beim Start schon angemeldet".
  */
  const { data } = c.auth.onAuthStateChange((_ereignis, sitzung) => {
    const nutzer = sitzung?.user;
    ruf(nutzer ? { uid: nutzer.id, email: nutzer.email ?? '', sitzung: sitzung.access_token } : null);
  });
  return () => data.subscription.unsubscribe();
}

export async function anmelden(
  email: string, passwort: string, merken: boolean,
): Promise<void> {
  /*
    DIE ENTSCHEIDUNG FÄLLT VOR DEM ANMELDEN, nicht danach: der Adapter muss
    schon wissen, wohin die Sitzung geschrieben wird, wenn sie entsteht.
  */
  merkenSetzen(merken);
  // Ein Benutzername wird hier zur Kunstadresse — siehe `shared/benutzername.ts`.
  const { error } = await supabaseClient().auth.signInWithPassword({
    email: anmeldeAdresse(email), password: passwort,
  });
  if (error) throw new AnmeldeFehler(anmeldeAblehnung(error), error.message);
}

/**
 * Die Antwort des Anmeldedienstes, eingeordnet — siehe `AnmeldeAblehnung`.
 *
 * NUR WAS SICHER NICHT AM KONTO HÄNGT, BEKOMMT EINEN EIGENEN SATZ. Jede
 * andere Ablehnung des Dienstes (4xx: falsches Passwort, unbekannte Adresse,
 * gesperrtes Konto, unbestätigte Adresse …) bleibt `zugangsdaten` — auch
 * eine, die erst eine künftige Fassung des Dienstes kennt.
 */
export function anmeldeAblehnung(error: unknown): AnmeldeAblehnung {
  // Kein Netz und Stillstand (`netzFrist`) mit Status 0, Serverfehler (5xx) mit Status: auth-js meldet beides so.
  if (isAuthRetryableFetchError(error)) return error.status ? 'dienst' : 'netz';
  const { status, code } = (error ?? {}) as { status?: number; code?: string };
  if (status === 429 || code === 'over_request_rate_limit') return 'zuViele';
  if (typeof status === 'number' && status >= 500) return 'dienst';
  // Eine Antwort, die gar nicht vom Dienst stammt (etwa die Anmeldeseite eines Gäste-WLANs).
  if (error instanceof AuthUnknownError) return 'dienst';
  return 'zugangsdaten';
}

/**
 * Abmelden — dieses Gerät, oder ausdrücklich jedes.
 *
 * NUR DIESES GERÄT IST DER REGELFALL (Testbericht Runde 6, 8.4; 27.10.2026).
 * supabase-js meldet ohne Angabe ÜBERALL ab: wer sich am geteilten
 * Baustellen-Tablet abmeldete, beendete nebenbei die Anmeldung auf seinem
 * Telefon. „Auf allen Geräten abmelden“ ist ein eigener Knopf in „Mein
 * Konto“ — für das verlorene Telefon. Beendet wird die Sitzung in beiden
 * Fällen beim Anmeldedienst, und die Datenbank nimmt ihr Token ab dann nicht
 * mehr an (`app.sitzung_lebt`).
 *
 * ÜBERALL HEISST AUCH: KEINE MELDUNGEN MEHR (K2, Durchsicht 15.11.2026). Der
 * Anmeldedienst kennt die Push-Anmeldungen nicht; ohne diesen Schritt zeigte
 * das verlorene Telefon weiter Nachrichten am Sperrbildschirm. Er läuft
 * VOR dem Abmelden, solange die eigene Sitzung noch gilt — danach nähme die
 * Datenbank nichts mehr an. Scheitert er, wird nicht abgemeldet: lieber ein
 * „bitte erneut versuchen“ als eine Abmeldung, die das Wichtigste auslässt.
 */
export async function abmelden(ueberall = false): Promise<void> {
  if (ueberall) {
    const { error: geraete } = await supabaseClient().rpc('push_geraete_abmelden');
    if (geraete) throw new Error(geraete.message);
  }
  const { error } = await supabaseClient().auth.signOut({ scope: ueberall ? 'global' : 'local' });
  if (error) throw new Error(error.message);
}

/**
 * Ist die Anmeldung dieses Geräts anderswo beendet worden?
 *
 * Ein Abmelden auf allen Geräten beendet die Sitzung sofort; dieses Gerät
 * merkt es aber erst, wenn sein Token erneuert wird — bis zu einer Stunde.
 * Bis dahin lieferte die Datenbank ihm leere Listen. Gefragt wird deshalb
 * beim Anmeldedienst, sobald die App wieder in den Vordergrund kommt; ist
 * die Sitzung fort, meldet sich dieses Gerät selbst ab. Ohne Netz oder bei
 * jeder anderen Antwort bleibt alles, wie es ist — ein Monteur im Keller wird
 * nicht abgemeldet, weil der Empfang fehlt.
 */
export async function sitzungAnderswoBeendet(): Promise<boolean> {
  return (await sitzungBeendetGrund()) !== null;
}

/**
 * Wie `sitzungAnderswoBeendet` — und WARUM (S-6, Durchsicht 23.11.2026):
 * `deaktiviert`, wenn das Konto deaktiviert wurde, sonst `beendet` (anderes
 * Gerät oder geänderte Rolle; beides beendet die Sitzungen). `null`: die
 * Sitzung lebt, oder es ist nichts festzustellen (kein Netz).
 *
 * Gefragt wird mit dem Token, das die Sitzung eben noch trug
 * (`clientMitToken`): supabase-js räumt eine beendete Sitzung schon in
 * `getUser` weg, danach ginge die Frage ohne Anmeldung hinaus. Bisher stand
 * immer „auf einem anderen Gerät beendet“ da — beim Rollenwechsel und beim
 * Deaktivieren der falsche Grund.
 */
export async function sitzungBeendetGrund(): Promise<'deaktiviert' | 'beendet' | null> {
  const c = supabaseClient();
  const { data } = await c.auth.getSession();
  if (!data.session) return null;
  // Gemerkt, bevor `getUser` die beendete Sitzung örtlich wegräumt (siehe unten).
  const token = data.session.access_token;
  const { error } = await c.auth.getUser();
  if (!error) return null;
  /*
    Eine beendete Sitzung meldet supabase-js als „Auth session missing“
    (der Dienst antwortet `session_not_found`); ein gelöschtes Konto als
    `user_not_found`. Alles andere — kein Netz, Zeitüberschreitung — ist
    keine Auskunft über die Sitzung.
  */
  if (!isAuthSessionMissingError(error) && error.code !== 'user_not_found') return null;
  let grund: 'deaktiviert' | 'beendet' = 'beendet';
  try {
    const { data: zustand } = await clientMitToken(token).rpc('mein_zustand');
    const z = zustand as { vorhanden?: boolean; aktiv?: boolean } | null;
    if (z?.vorhanden && z.aktiv === false) grund = 'deaktiviert';
  } catch {
    // Ohne Antwort bleibt es beim allgemeinen Grund — er stimmt in jedem Fall.
  }
  await c.auth.signOut({ scope: 'local' }).catch(() => undefined);
  return grund;
}

/**
 * „Passwort vergessen“ mit Benutzername: eine Bitte an die Leitung des
 * Betriebs (V14, Durchsicht 15.11.2026). Ohne Anmeldung; die Datenbank
 * antwortet immer gleich (`passwort_hilfe_anfragen`) — ob es den Namen gibt,
 * erfährt hier niemand. Scheitert nur der Weg (kein Netz), kommt ein Fehler.
 */
export async function passwortHilfeAnfragen(eingabe: string): Promise<void> {
  const { error } = await supabaseClient().rpc('passwort_hilfe_anfragen', { p_anmeldung: anmeldeAdresse(eingabe) });
  if (error) throw new Error(error.message);
}

export async function passwortZuruecksetzen(email: string): Promise<void> {
  /*
    HIER UND NICHT ERST IN DER ANSICHT. Der Anmeldedienst nimmt die Anfrage
    für eine Kunstadresse ohne Fehler an und schickt die Mail ins Leere —
    jede Stelle, die diesen Weg geht, stünde danach mit „versendet" da.
  */
  const adresse = anmeldeAdresse(email);
  if (istBenutzerkonto(adresse)) throw new Error(KEIN_MAILKONTO);
  /*
    DER LINK FÜHRT DORTHIN ZURÜCK, WO DIE APP GERADE LÄUFT — nicht auf die
    „Site URL" des Anmeldedienstes, die im Pilotbetrieb auf `localhost` stand
    (Testbericht 30.09.2026, K1).
  */
  const ziel = ruecksprungAdresse(null, typeof window === 'undefined' ? null : window.location.origin);
  const { error } = await supabaseClient().auth.resetPasswordForEmail(
    adresse, ziel ? { redirectTo: ziel } : undefined,
  );
  if (error) throw new Error(error.message);
}

/**
 * Ein neues Passwort für das gerade angemeldete Konto.
 *
 * DAS FEHLTE BIS ZUM 20.09.2026 GANZ, und es war der teuerste Fehler dieses
 * Bestands. Der Rücksetzlink meldete den Empfänger an — und damit war er
 * drin, ohne je ein Passwort zu kennen. Beim nächsten Start stand er vor der
 * Maske und hatte nichts einzutippen. Für den ersten Administrator eines
 * neuen Betriebs hiess das: ein einziger Besuch, dann ausgesperrt.
 *
 * `updateUser` braucht KEINE Bestätigung des alten Passworts. Nach einem
 * Rücksetzlink ist das richtig — wer über ihn kommt, kennt das alte nicht.
 * Beim gewöhnlichen Ändern prüft `aktuell` es vorher (siehe unten).
 */
export async function passwortSetzen(neu: string, aktuell?: string): Promise<void> {
  /*
    WER SEIN PASSWORT NUR ÄNDERT, KENNT DAS ALTE (Launch-Check 25.09.2026,
    K7). Ohne diese Frage genügte ein entsperrtes Telefon im Bus, um den
    Besitzer auszusperren. Nach einem Rücksetzlink oder Startpasswort fragt
    die Maske nicht — dort gibt es kein altes, das man kennen könnte.
  */
  let adresse: string | undefined;
  if (aktuell !== undefined) {
    const { data } = await supabaseClient().auth.getSession();
    adresse = data.session?.user?.email;
    if (!adresse) throw new Error('Nicht angemeldet.');
    const pruefer = pruefClient();
    const { error } = await pruefer.auth.signInWithPassword({ email: adresse, password: aktuell });
    if (error) {
      throw new Error(
        /invalid login credentials/i.test(error.message)
          ? 'Das aktuelle Passwort stimmt nicht.'
          : error.message,
      );
    }
    // Nur DIESE Prüfsitzung beenden — `global` meldete auch dieses Gerät ab.
    await pruefer.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
  // Mit dem eigenen Passwort ist das Startpasswort des Büros erledigt.
  const aendern = () =>
    supabaseClient().auth.updateUser({ password: neu, data: { startpasswort: false } });
  let { error } = await aendern();
  /*
    EINE SITZUNG, DIE ÄLTER ALS EIN TAG IST, DARF DAS PASSWORT NICHT MEHR
    ÄNDERN (`secure_password_change`, offene Punkte B5). Der Dienst verlangte
    dann einen Einmalcode per Mail — den ein Benutzernamen-Konto nie bekommt.
    Wer das aktuelle Passwort eben richtig eingegeben hat, meldet sich
    stattdessen damit frisch an; erst dann wird geändert. Die Prüfung oben
    bleibt davor: ein falsches Passwort berührt die laufende Sitzung nie.
  */
  if (error && erneutAnmelden(error)) {
    if (adresse === undefined || aktuell === undefined) {
      throw new Error(
        'Die Anmeldung liegt über einen Tag zurück. Bitte abmelden und neu anmelden — danach lässt sich das Passwort setzen.',
      );
    }
    const frisch = await supabaseClient().auth.signInWithPassword({ email: adresse, password: aktuell });
    if (frisch.error) throw new Error(frisch.error.message);
    ({ error } = await aendern());
  }
  // Der Dienst sagt beides nur auf Englisch, und der Mensch kann beides selbst beheben.
  if (error?.code === 'same_password') throw new Error('Das neue Passwort ist dasselbe wie das bisherige — bitte ein anderes wählen.');
  if (error?.code === 'weak_password') throw new Error('Dieses Passwort ist zu leicht zu erraten — bitte ein längeres wählen.');
  if (error) throw new Error(error.message);
}

/** Verlangt der Dienst vor dem Ändern eine frische Anmeldung? */
function erneutAnmelden(fehler: { message: string; code?: string }): boolean {
  return fehler.code === 'reauthentication_needed' || /requires reauthentication/i.test(fehler.message);
}

/**
 * Ist die laufende Sitzung mit einem STARTPASSWORT des Büros entstanden?
 *
 * Gesetzt von `mitarbeiter-anlegen` und `passwort-vergeben`, gelöscht von
 * `passwortSetzen`. Gelesen aus der Sitzung im Speicher — keine Netzrunde.
 * Keine Sicherheitsgrenze: wer die Marke umgeht, behält eben das Passwort,
 * das das Büro kennt. Das ist seine Sache, und die Marke ist nur der Anstoss.
 */
export async function startpasswortOffen(): Promise<boolean> {
  const { data } = await supabaseClient().auth.getSession();
  return data.session?.user?.user_metadata?.startpasswort === true;
}

/**
 * Das Büro vergibt einem Benutzernamen-Konto ein neues Startpasswort.
 * Über die Edge Function — der Browser hat den Dienstschlüssel nicht.
 */
export async function passwortVergeben(uid: string, passwort: string): Promise<void> {
  const { error } = await supabaseClient().functions.invoke('passwort-vergeben', {
    body: { uid, passwort },
  });
  if (error) {
    const rumpf = await (error as { context?: Response }).context?.json?.()
      .catch(() => undefined);
    throw new Error(rumpf?.error ?? error.message);
  }
}

/** Wohin ein Konto umgestellt wird — und womit es sich danach anmeldet. */
export type KontoZiel =
  | { nach: 'mail'; email: string }
  | { nach: 'benutzername'; benutzername: string; grund: string };

/**
 * Ein Konto zwischen E-Mail und Benutzername umstellen (02.10.2026).
 * Über die Edge Function `konto-umstellen`; das Startpasswort kommt nur beim
 * Weg auf den Benutzernamen zurück, und nur dieses eine Mal.
 */
export async function kontoUmstellen(
  uid: string, ziel: KontoZiel,
): Promise<{ anmeldung: string; startpasswort?: string }> {
  const { data, error } = await supabaseClient().functions.invoke('konto-umstellen', {
    body: { uid, ...ziel },
  });
  if (error) {
    const rumpf = await (error as { context?: Response }).context?.json?.()
      .catch(() => undefined);
    throw new Error(rumpf?.error ?? error.message);
  }
  const antwort = data as { anmeldung?: string; startpasswort?: string } | null;
  return { anmeldung: String(antwort?.anmeldung ?? ''), startpasswort: antwort?.startpasswort };
}

/**
 * Meldet sich, wenn eine Sitzung aus einem RÜCKSETZLINK entstanden ist.
 *
 * WARUM ALS EIGENER WEG und nicht über `beiAenderung`: dort zählt nur, WER
 * angemeldet ist. Hier zählt, WIE — und das steht ausschliesslich im
 * Ereignisnamen. `supabase-js` liest den Verweis beim Start aus der Adresse,
 * legt die Sitzung an und meldet einmal `PASSWORD_RECOVERY`; danach ist der
 * Unterschied zu einer gewöhnlichen Anmeldung nicht mehr feststellbar.
 *
 * DESHALB MUSS DER AUFRUFER FRÜH HORCHEN. Wer sich erst nach dem Start
 * anhängt, verpasst das Ereignis — und der Empfänger landet wieder auf der
 * Startseite, ohne je nach einem Passwort gefragt worden zu sein.
 */
export function beiPasswortRuecksetzung(ruf: () => void): () => void {
  const { data } = supabaseClient().auth.onAuthStateChange((ereignis, sitzung) => {
    const uid = sitzung?.user.id;
    if (ereignis === 'PASSWORD_RECOVERY') {
      if (uid) linkMerker((s) => s.setItem(LINK_OFFEN, uid));
      ruf();
    } else if (ereignis === 'INITIAL_SESSION' && uid && linkMerker((s) => s.getItem(LINK_OFFEN)) === uid) {
      ruf();
    }
  });
  return () => data.subscription.unsubscribe();
}

/*
  DIE OFFENE VERGABE ÜBERLEBT EIN NEULADEN (24.12.2026). Das Ereignis kommt nur
  einmal. Lud die Seite vor der Vergabe neu — von Hand oder weil ein Baustein
  nach einer Auslieferung fehlte —, war die Person angemeldet, ohne je ein
  Passwort zu kennen. Gemerkt wird, WER noch vergeben muss, und nur in diesem
  Tab: eine andere Person fragt danach niemand.
*/
const LINK_OFFEN = 'senklot.passwortLink';
function linkMerker<T>(tun: (s: Storage) => T): T | null {
  try {
    return tun(window.sessionStorage);
  } catch {
    // Privates Fenster oder voller Speicher: dann gilt es wie früher nur bis zum Neuladen.
    return null;
  }
}

/** Das Passwort ist vergeben — ab jetzt fragt nach dem Neuladen niemand mehr. */
export function passwortRuecksetzungErledigt(): void {
  linkMerker((s) => s.removeItem(LINK_OFFEN));
}

/**
 * Trägt das vorliegende Token den Plattform-Anspruch?
 *
 * Gelesen wird die Sitzung, die ohnehin im Speicher liegt — keine Netzrunde.
 * Das ist eine ANZEIGEFRAGE und keine Sicherheitsgrenze: die steht in den
 * Zeilenregeln und in der Edge Function, die den Betrieb anlegt. Ein
 * gefälschter Anspruch brächte hier nur eine Seite zum Vorschein, auf der
 * jeder Knopf serverseitig abgewiesen würde.
 */
export async function istPlattformAdmin(): Promise<boolean> {
  const { data } = await supabaseClient().auth.getSession();
  return data.session?.user?.app_metadata?.plattform_admin === true;
}

/**
 * Ein Konto anlegen — über die Edge Function, nicht aus dem Browser.
 *
 * VORHER STAND HIER `auth.signUp`, und es hat nicht funktioniert. Der Aufruf
 * verlangt im Projekt den Schalter „Allow new users to sign up", und der ist
 * aus. Zu Recht: `signUp` spricht mit dem ÖFFENTLICHEN Schlüssel, der im
 * ausgelieferten JavaScript steht. Eingeschaltet könnte sich jeder, der ihn
 * dort abliest, selbst ein Konto anlegen.
 *
 * Also nicht den Schalter umlegen, sondern die Stelle verlegen: anlegen darf
 * jetzt `mitarbeiter-anlegen` mit dem Dienstschlüssel, und diese Function
 * fragt die Belegschaftstabelle, ob der Aufrufer das darf.
 *
 * DIE SITZUNG DER VERWALTUNG BLEIBT UNBERÜHRT — der Grund, aus dem hier
 * früher ein Einweg-Client stand, ist damit ganz weggefallen: die Function
 * legt das Konto an, ohne irgendjemanden anzumelden.
 */
export async function kontoAnlegen(email: string, passwort: string, vorgang?: string): Promise<string> {
  return (await kontoAnlage(email, passwort, vorgang)).uid;
}

export async function kontoAnlage(email: string, passwort: string, vorgang?: string, name?: string): Promise<{ uid: string; startpasswortNoetig: boolean }> {
  const { data, error } = await supabaseClient().functions.invoke('mitarbeiter-anlegen', {
    body: { email, passwort, vorgang, name },
  });
  /*
    DIE MELDUNG DER FUNCTION DURCHREICHEN, nicht den nackten Status — wie bei
    `betrieb-anlegen`. Sonst stünde „Edge Function returned a non-2xx status
    code" über einer vergebenen Adresse, und `anlegeFehler` hätte nichts, was
    es übersetzen könnte.
  */
  if (error) {
    const rumpf = await (error as { context?: Response }).context?.json?.()
      .catch(() => undefined);
    // `vorschlag`: ein freier Benutzername, wenn Adresse oder Name nicht gehen (S-8).
    throw Object.assign(new Error(rumpf?.error ?? error.message), { vorschlag: rumpf?.vorschlag });
  }
  const uid = (data as { uid?: unknown } | null)?.uid;
  if (typeof uid !== 'string' || !uid) throw new Error('Das Konto wurde nicht angelegt.');
  return { uid, startpasswortNoetig: data.startpasswort_unbekannt === true };
}

function profilAus(
  zeile: Record<string, unknown> | null, uid: string, email: string,
): CurrentUser | null {
  if (!zeile) return null;
  const companyId = zeile.company_id as string | undefined;
  const role = zeile.role as Role | undefined;
  if (!companyId || !role) return null;
  if (zeile.active === false) throw new InactiveUserError();
  return {
    uid,
    email: (zeile.email as string) ?? email,
    name: (zeile.name as string) ?? email,
    role,
    companyId,
    docId: uid,
    kundenPflegen: zeile.kunden_pflegen === true,
    angeboteSchreiben: zeile.angebote_schreiben === true,
    katalogEinspielen: zeile.katalog_einspielen === true,
    einkaufSehen: zeile.einkauf_sehen === true,
    rechnungenLesen: zeile.rechnungen_lesen === true,
    fuehrtZeitkonto: zeile.fuehrt_zeitkonto === true,
    eintritt: (zeile.eintritt as string | null) ?? null,
    austritt: (zeile.austritt as string | null) ?? null,
    appStartDate: (zeile.app_start_date as string | null) ?? null,
    // Die Maske bietet „Berufsschule“ nur Lehrlingen an (4.1).
    einstufung: (zeile.einstufung as CurrentUser['einstufung']) ?? null,
  };
}

/**
 * Das Profil aus dem eigenen Zwischenspeicher — ohne Netz, in Millisekunden.
 *
 * Ein veraltetes Profil ist dabei ungefährlich: die harte Grenze steht
 * serverseitig, und ein deaktiviertes Konto wird auch hier abgewiesen, weil
 * der Merker `active` mitgeschrieben wird.
 */
export function profilSchnell(uid: string, email: string): Promise<CurrentUser | null> {
  const gemerkt = lesen(uid);
  if (!gemerkt) return Promise.resolve(null);
  /*
    Die Adresse aus der Anmeldung schlägt die gemerkte: hat jemand sie
    geändert, stünde sonst bis zum nächsten Netzabruf die alte in der
    Kopfzeile. Alles andere kommt aus dem Zwischenspeicher.
  */
  return Promise.resolve({ ...gemerkt.profil, email: gemerkt.profil.email || email });
}

export async function profilVomServer(
  uid: string, email: string,
): Promise<CurrentUser | null> {
  const c = supabaseClient();
  const { data, error } = await c.from('users').select('*').eq('id', uid).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return profilAus(data as Record<string, unknown>, uid, email);

  /*
    KEINE ZEILE — UND DAS HEISST ZWEIERLEI.

    Gemessen, nicht vermutet: wird jemand MITTEN IN DER SITZUNG deaktiviert,
    filtert der Zeilenschutz seine eigene Zeile weg. Die Abfrage gelingt und
    liefert nichts — genau wie bei einem Konto, das gar kein Profil hat (dem
    globalen Administrator). `active: false` ist dabei nirgends zu sehen.

    Ohne diese Rückfrage stünde vor dem gerade Ausgeschiedenen „Kein
    Benutzerprofil für dieses Konto gefunden". Nicht falsch, und trotzdem die
    schlechtere Auskunft: er soll lesen, dass sein Zugang beendet wurde, und
    nicht raten, ob etwas kaputt ist.

    `public.mein_zustand()` sieht an der Zeilenregel vorbei und gibt zwei
    Wahrheitswerte über den AUFRUFER zurück — sonst nichts.
  */
  const { data: zustand } = await c.rpc('mein_zustand');
  const z = zustand as { vorhanden?: boolean; aktiv?: boolean } | null;
  if (z?.vorhanden && z.aktiv === false) throw new InactiveUserError();
  return null;
}

export function firmaSchnell(companyId: string): Promise<Company | null> {
  /*
    Die Firma liegt beim Profil, nicht unter eigenem Schlüssel: gesucht wird
    sie ohnehin nur zu der Anmeldung, zu der sie gehört, und zwei Einträge
    könnten auseinanderlaufen.
  */
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const schluessel = localStorage.key(i);
      if (!schluessel?.startsWith(`${SPEICHER}.`)) continue;
      const gemerkt = JSON.parse(localStorage.getItem(schluessel) ?? 'null') as Gemerkt | null;
      if (gemerkt?.firma?.id === companyId) return Promise.resolve(gemerkt.firma);
    }
  } catch {
    /* ohne Zwischenspeicher eben ohne */
  }
  return Promise.resolve(null);
}

/**
 * Profil und Firma für den nächsten Start ablegen.
 *
 * Unter Firestore tut das der SDK-Zwischenspeicher von selbst; hier muss es
 * jemand tun, sonst beginnt jeder Start wieder mit einem Ladebalken.
 */
export function profilMerken(profil: CurrentUser, firma: Company | null): void {
  try {
    localStorage.setItem(
      `${SPEICHER}.${profil.uid}`,
      JSON.stringify({ profil, firma } satisfies Gemerkt),
    );
  } catch {
    /* nicht schlimm — dann eben beim nächsten Mal wieder vom Netz */
  }
}
