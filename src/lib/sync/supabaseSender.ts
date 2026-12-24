import { timerAuftragErgebnis } from '@/lib/zeitsitzungSpeicher';
/**
 * Der Sender: aus einer Vormerkung wird ein Aufruf an Supabase.
 *
 * Die ganze Klugheit steckt in der EINORDNUNG der Fehler. Das Ausgangsfach
 * trifft seine Entscheidungen — wegwerfen, wiederholen, liegen lassen —
 * ausschliesslich anhand dieser vier Fälle, und eine falsche Einordnung ist
 * teuer in beide Richtungen:
 *
 *   Eine Ablehnung als „kein Netz" zu lesen hiesse, für immer eine Zeile
 *   nachzusenden, die der Server nie annehmen wird.
 *
 *   Fehlendes Netz als Ablehnung zu lesen hiesse, dem Monteur eine Buchung
 *   für verloren zu erklären, die in Wahrheit nur wartet.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Sendeergebnis, Sender, Sendung } from './ausgangsfach';
import { istNetzfehler } from './netzfehler';
import { eigeneAenderung } from '@/lib/db/eigeneAenderung';

/**
 * PostgREST-Codes, die eine endgültige Ablehnung bedeuten.
 *
 * `42501` ist die abgewiesene Zeilenschutz-Regel, `23xxx` sind die
 * Beschränkungen der Tabelle (Fremdschlüssel, Prüfbedingung, Eindeutigkeit).
 * Alle drei ändern sich nicht dadurch, dass man es nochmal versucht.
 */
function istEndgueltig(code: string | undefined): boolean {
  if (!code) return false;
  return (
    code === '42501' ||
    code.startsWith('23') ||
    code.startsWith('22') ||
    /*
      DIE ANFRAGE PASST NICHT ZUM SCHEMA — auch das ändert kein zweiter
      Versuch. `PGRST1xx` sind Anfragefehler, `PGRST2xx` Schemafehler
      („Spalte gibt es nicht", PGRST204); 42703 und 42P01 sagen dasselbe aus
      der Datenbank selbst. Bis zum 23.09.2026 landeten sie unter „unklar":
      die Maske meldete „gespeichert, wird gesendet", das Fach versuchte es
      fünfmal und gab dann still auf. So ging jede Fremdbuchung der
      Buchhaltung verloren (siehe `bearbeitungsvermerk.ts`).

      NICHT dabei: `PGRST0xx` (Verbindung zur Datenbank, Schemacache lädt
      noch) und `PGRST3xx` (abgelaufene Anmeldung) — die heilen sich.
    */
    /^PGRST[12]\d\d$/.test(code) ||
    code === '42703' ||
    code === '42P01'
  );
}

/**
 * DIE ANTWORT EINES GESTÖRTEN DIENSTES (Z4, Durchsicht 15.11.2026).
 *
 * Der Server hat geantwortet — aber nur, dass er gerade nicht kann: keine
 * Verbindung zur Datenbank oder Schemacache lädt (`PGRST000`–`003`),
 * Verbindungsabbruch (`08…`), Überlast (`53…`), Herunterfahren oder
 * Zeitüberschreitung der Abfrage (`57…`), Konflikt gleichzeitiger
 * Schreibvorgänge (`40001`, `40P01`), nur lesbar während eines Wechsels
 * (`25006`) — oder ganz ohne Code ein Fehler des Vorbaus (5xx, 408, 429).
 * Nichts davon sagt etwas über die Buchung selbst. Bis Z4 stand das unter
 * „unklar“ und wurde nach fünf Läufen verworfen: fünf Minuten Störung, und
 * jede in dieser Zeit vorgemerkte Buchung war weg.
 */
function istStoerung(code: string | undefined, status: number | undefined): boolean {
  if (!code) return status !== undefined && (status >= 500 || status === 408 || status === 429);
  return (
    /^PGRST00\d$/.test(code) ||
    code.startsWith('08') ||
    code.startsWith('53') ||
    code.startsWith('57') ||
    code === '40001' ||
    code === '40P01' ||
    code === '25006'
  );
}

/**
 * EINE EINDEUTIGE ANTWORT DER DATENBANK (Z4): eine Regel hat abgelehnt —
 * `P0001` (Ausnahme ohne eigenen Code), `P0002` (gibt es nicht), `55000`
 * (der Zustand lässt es nicht zu, z. B. „freie Zeitfelder ausgeschaltet“),
 * Klasse `42` (Rechte, Schema). Ein zweiter Versuch ändert daran nichts; als
 * „unklar“ meldete die Maske online „ohne Verbindung gespeichert“, und der
 * Vorgang blockierte fünf Läufe lang alles dahinter.
 */
function istRegel(code: string | undefined): boolean {
  if (!code) return false;
  return code === 'P0001' || code === 'P0002' || code === '55000' || code.startsWith('42');
}

/** Netzfehler erkennen: `netzfehler.ts` — auch die Maske des Scheins fragt dort. */

/** Ein Fehler der Datenbank (Tabelle oder Funktion) in einen der vier Fälle. */
function einordnen(
  error: { code?: string; message?: string },
  status: number | undefined,
): Sendeergebnis {
  if (istNetzfehler(error, status)) return { art: 'kein-netz' };
  /*
    OHNE GÜLTIGE ANMELDUNG IST NICHTS ANGEKOMMEN (Prüflauf 25.09.2026,
    P1-05). PostgREST antwortet einem Aufruf ohne Sitzung mit 401 — auch
    dann, wenn der Code 42501 lautet, der sonst eine endgültige Ablehnung
    ist. Endgültig ist daran nichts: mit der Sitzung ihres Besitzers geht
    die Vormerkung durch. Also wie fehlendes Netz: liegen lassen, nicht
    zählen, später wieder.
  */
  if (status === 401) return { art: 'kein-netz' };
  if (istEndgueltig(error.code) || istRegel(error.code)) {
    return { art: 'abgelehnt', grund: error.message || `Abgelehnt (${error.code})` };
  }
  if (istStoerung(error.code, status)) {
    return { art: 'stoerung', grund: error.message || `Störung (${error.code || status})` };
  }
  return { art: 'unklar', grund: error.message || `Fehler (${error.code})` };
}

/**
 * Ein Fehler des Dateispeichers in einen der vier Fälle (E49).
 *
 * Der Speicher spricht anders als PostgREST: keinen Datenbankcode, sondern
 * einen HTTP-Stand. Ohne Stand ist nichts angekommen; eine abgelaufene
 * Anmeldung („jwt“) heilt sich mit der nächsten Sitzung. Alles Übrige — eine
 * Speicherregel greift, die Datei ist zu groß, die Anfrage passt nicht —
 * ändert kein zweiter Versuch.
 *
 * SERVERFEHLER, ZEITÜBERSCHREITUNG UND DROSSELUNG SIND EINE STÖRUNG, wie bei
 * der Datenbank (Z4). Bis Dezember 2026 galten sie als „unklar“: nach fünf
 * Läufen, rund fünf Minuten, war das Foto weg, und der unterschriebene Schein
 * verwies samt Prüfsumme auf eine Datei, die es nie gab. Der Speicher schickt
 * den genauen Stand oft nur im Inhalt mit (`statusCode`), die Antwort selbst
 * trägt dann 400 — deshalb zählen beide.
 */
function speicherEinordnen(fehler: { message?: string; status?: number; statusCode?: string }): Sendeergebnis {
  const status = fehler.status ?? (Number(fehler.statusCode) || undefined);
  const m = (fehler.message ?? '').toLowerCase();
  if (!status) {
    return istNetzfehler({ message: fehler.message })
      ? { art: 'kein-netz' }
      : { art: 'unklar', grund: fehler.message || 'Der Speicher hat nicht geantwortet.' };
  }
  if (status === 401 || m.includes('jwt')) return { art: 'kein-netz' };
  if ([status, Number(fehler.statusCode)].some((s) => istStoerung(undefined, s))) {
    return { art: 'stoerung', grund: fehler.message || `Speicherfehler (${status})` };
  }
  return { art: 'abgelehnt', grund: fehler.message || `Vom Speicher abgelehnt (${status})` };
}

/**
 * DIE AUFRUFE, DIE OHNE EMPFANG VORGEMERKT WERDEN DÜRFEN (E49) — einzeln
 * aufgezählt, damit die Liste nicht still wächst.
 *
 * Nachsenden lässt sich nur, was beim zweiten Mal dasselbe tut und nichts
 * vom Stand des Servers zum Zeitpunkt des Sendens abhängig macht (siehe den
 * Kopf von `ohneEmpfang.ts`):
 *
 *   `schein_speichern` legt den Entwurf unter der Kennung vom Gerät an oder
 *   schreibt ihn; Zeiten, Material und Fotos ersetzt es jeweils als ganze
 *   Liste. Zweimal gesendet steht danach dasselbe da.
 *
 *   `schein_unterschreiben` friert den Schein ein. Ein zweites Mal weist die
 *   Datenbank ab, weil er schon eingefroren ist — trägt er GENAU DIESE
 *   Unterschriften, ist das aber die erste Zustellung, deren Antwort im
 *   Funkloch verloren ging (`schonUnterschrieben`).
 *
 *   `nachricht_senden` (M10/B09) legt die Nachricht unter der Kennung vom
 *   Gerät an. Ein zweites Mal mit demselben Inhalt meldet die Datenbank
 *   „angekommen“; nur ein anderer Inhalt unter derselben Kennung ist ein
 *   Konflikt.
 *
 * Eine Funktion, die einen Lagerstand verrechnet oder eine Nummer zieht,
 * gehört nicht hierher.
 */
export const AUFRUFE_OHNE_EMPFANG = [
  'schein_speichern', 'schein_unterschreiben', 'zeit_timer_befehl', 'zeit_timer_buchen', 'zeit_timer_zeitraum_buchen', 'zeit_timer_abschnitt_verwerfen',
  'nachricht_senden',
] as const;
/**
 * Die Eimer, in die ohne Empfang hochgeladen werden darf — Scheinfotos unter
 * ihrem Inhalts-Hash, Anhänge einer Nachricht unter deren Kennung (M10/B09).
 */
export const EIMER_OHNE_EMPFANG = ['scheinfotos', 'nachrichten', 'nachrichten-privat'] as const;

interface Unterschrift { name?: string; geraetZeit?: number }

/**
 * Trägt der Schein schon genau diese Unterschriften? Dann ist ein
 * abgewiesenes zweites Unterschreiben in Wahrheit angekommen.
 *
 * Verglichen werden Name und Gerätezeit beider Unterschriften: die Zeit ist
 * die des Augenblicks vor dem Kunden, auf die Millisekunde, und kommt in
 * keiner zweiten Unterschrift wieder. Das Bild bleibt dabei auf dem Server —
 * es wiegt rund 70 KB.
 *
 * `null` heißt: nicht feststellbar (kein Netz, Serverfehler). Dann wird
 * nichts verworfen, sondern später wieder gefragt.
 */
async function schonUnterschrieben(
  client: SupabaseClient,
  id: string,
  monteur: Unterschrift,
  kunde: Unterschrift,
  signal: AbortSignal,
): Promise<boolean | null> {
  const { data, error } = await client
    .from('work_sheets')
    .select(
      'status, monteur_name:unterschrift_monteur->>name, monteur_zeit:unterschrift_monteur->geraetZeit, ' +
        'kunde_name:unterschrift_kunde->>name, kunde_zeit:unterschrift_kunde->geraetZeit',
    )
    .eq('id', id)
    .abortSignal(signal)
    .maybeSingle();
  if (error) return null;
  const s = data as unknown as {
    status: string; monteur_name: string | null; monteur_zeit: number | null;
    kunde_name: string | null; kunde_zeit: number | null;
  } | null;
  return (
    !!s &&
    s.status === 'Unterschrieben' &&
    s.monteur_name === monteur.name &&
    Number(s.monteur_zeit) === monteur.geraetZeit &&
    s.kunde_name === kunde.name &&
    Number(s.kunde_zeit) === kunde.geraetZeit
  );
}

async function aufrufSenden(client: SupabaseClient, v: Sendung, signal: AbortSignal): Promise<Sendeergebnis> {
  const { funktion, parameter } = v.daten as { funktion?: string; parameter?: Record<string, unknown> };
  if (!funktion || !parameter || !(AUFRUFE_OHNE_EMPFANG as readonly string[]).includes(funktion)) {
    return { art: 'abgelehnt', grund: `Der Aufruf „${funktion ?? '?'}“ wird nicht nachgesendet.` };
  }
  const aufruf = standMerken(client.rpc(funktion, parameter).abortSignal(signal));
  const { data, error, status } = await aufruf.baustein;
  const timerAbschluss = funktion === 'zeit_timer_buchen' || funktion === 'zeit_timer_zeitraum_buchen' || funktion === 'zeit_timer_abschnitt_verwerfen';
  if (!error) {
    const zweifel = keineEchteBestaetigung(aufruf.stand());
    if (zweifel) return zweifel;
    if (timerAbschluss) timerAuftragErgebnis(v.uid, v.daten.timer, data);
    return { art: 'ok' };
  }
  const ergebnis = await anmeldungBedenken(client, einordnen(error, status), error.code, signal);
  if (timerAbschluss && (ergebnis.art === 'abgelehnt' || ergebnis.art === 'unklar')) timerAuftragErgebnis(v.uid, v.daten.timer, null, ergebnis.grund);
  if (funktion === 'schein_unterschreiben' && ergebnis.art === 'abgelehnt') {
    const schon = await schonUnterschrieben(
      client,
      String(parameter.p_id),
      parameter.p_monteur as Unterschrift,
      parameter.p_kunde as Unterschrift,
      signal,
    );
    if (schon === true) return { art: 'ok' };
    if (schon === null) return { art: 'unklar', grund: ergebnis.grund };
  }
  return ergebnis;
}

/**
 * Weist der Speicher ab (403), sagt er nicht, ob die Datei oder die Anmeldung
 * schuld ist: eine Sitzung ohne den zweiten Faktor scheitert mit demselben
 * Satz wie ein fremder Pfad, eine abgelaufene mit „"exp" claim …“. Deshalb
 * dieselbe Nachfrage wie nach 42501 — das Foto wird beim Aufnehmen
 * vorgemerkt und liegt vor dem Schein, traf also als erstes auf die Regel.
 */
function speicherAbweisung(fehler: { status?: number; statusCode?: string }): string | undefined {
  return fehler.status === 403 || fehler.statusCode === '403' ? '42501' : undefined;
}

const SCHEINFOTOS = 'scheinfotos';

/**
 * EIN ABGEWIESENES FOTO IST NICHT IMMER EIN VERLUST (Paket 26, S-7).
 *
 * Am unterschriebenen Schein wird keine Datei mehr ersetzt, und angenommen
 * nur, was er verzeichnet. Ein Nachzügler aus dem Fach trifft darauf in zwei
 * Fällen, in denen nichts fehlt — gemeldet würde trotzdem „nicht übernommen“:
 *   - Das Bild ist schon da, nur die Antwort ging verloren. Der Dateiname ist
 *     der Prüfwert des Inhalts (`fotoHochladen`), also ist es dasselbe Bild.
 *   - Es wurde vor der Unterschrift aus dem Schein genommen: niemand will es
 *     mehr.
 * Im Zweifel (keine Antwort, Entwurf, kein Schein) bleibt es bei der Meldung.
 */
async function fotoErledigt(
  client: SupabaseClient,
  eimer: ReturnType<typeof eimerMitSignal>,
  pfad: string,
  signal: AbortSignal,
): Promise<boolean> {
  const ab = pfad.lastIndexOf('/');
  const ordner = pfad.slice(0, ab);
  const name = pfad.slice(ab + 1);
  const { data: liste } = await eimer.list(ordner, { search: name });
  if (liste?.some((o) => o.name === name)) return true;
  const { data: schein } = await client.from('work_sheets').select('status, work_sheet_photos(pfad)')
    .eq('id', ordner.slice(ordner.lastIndexOf('/') + 1)).abortSignal(signal).maybeSingle();
  const s = schein as { status: string; work_sheet_photos: { pfad: string }[] } | null;
  return !!s && s.status !== 'Entwurf' && !s.work_sheet_photos.some((f) => f.pfad === pfad);
}

async function dateiSenden(client: SupabaseClient, v: Sendung, signal: AbortSignal): Promise<Sendeergebnis> {
  const d = v.daten as { eimer?: string; pfad?: string; pfade?: string[]; inhalt?: ArrayBuffer; inhaltsart?: string };
  if (!d.eimer || !(EIMER_OHNE_EMPFANG as readonly string[]).includes(d.eimer)) {
    return { art: 'abgelehnt', grund: `In den Eimer „${d.eimer ?? '?'}“ wird nicht nachgesendet.` };
  }
  const eimer = eimerMitSignal(client, d.eimer, signal);
  if (v.art === 'hochladen') {
    if (!d.pfad || !d.inhalt) return { art: 'abgelehnt', grund: 'Die vorgemerkte Datei fehlt.' };
    const datei = new Blob([d.inhalt], { type: d.inhaltsart });
    // `upsert`: ein zweites Hochladen nach einem Abbruch schreibt dieselbe Datei an dieselbe Stelle.
    const { error } = await eimer.upload(d.pfad, datei, { contentType: d.inhaltsart, upsert: true });
    if (!error) return { art: 'ok' };
    const ergebnis = await anmeldungBedenken(client, speicherEinordnen(error), speicherAbweisung(error), signal);
    if (ergebnis.art === 'abgelehnt' && speicherAbweisung(error) && d.eimer === SCHEINFOTOS && await fotoErledigt(client, eimer, d.pfad, signal)) return { art: 'ok' };
    return ergebnis;
  }
  const { error } = await eimer.remove(d.pfade ?? []);
  if (!error) return { art: 'ok' };
  const ergebnis = await anmeldungBedenken(client, speicherEinordnen(error), speicherAbweisung(error), signal);
  /*
    EIN BILD, DAS SICH NICHT ENTFERNEN LÄSST, IST KEIN VERLUST. So hielt es
    die Maske schon vorher: der Monteur wollte es aus dem Schein haben, und
    dort ist es nicht mehr. Nur ohne Netz bleibt das Entfernen liegen.
  */
  return ergebnis.art === 'abgelehnt' ? { art: 'ok' } : ergebnis;
}

/*
 * EIN VORGANG, DER STILLSTEHT, HÄLT NICHT DAS GANZE FACH AUF (09.11.2026).
 *
 * Das Fach sendet der Reihe nach und unter einer Sperre — über alle Tabs.
 * Schreibzugriffe haben sonst keine Frist (`netzFrist.ts`): ein abgebrochener
 * Schreibvorgang ist womöglich schon geschehen. Blieb einer auf einer halb
 * toten Verbindung hängen, wartete das Fach, bis der Browser aufgab — am
 * Telefon Minuten oder nie —, und nichts dahinter ging mehr hinaus, auch
 * nicht aus einem anderen Tab.
 *
 * Hier darf abgebrochen werden, weil jeder Vorgang im Fach wiederholbar ist
 * (Kopf von `ausgangsfach.ts`, Eigenschaft 1): Anlegen mit `upsert` auf die
 * Kennung vom Gerät, Ändern auf dieselbe Zeile, nur die aufgezählten Aufrufe
 * (`AUFRUFE_OHNE_EMPFANG`), Hochladen mit `upsert` unter demselben Namen,
 * Entfernen. Der Abbruch ist echt — das Signal geht bis in `fetch` — und gilt
 * als fehlendes Netz: der Vorgang bleibt vorn liegen, wird nicht gezählt und
 * geht mit dem nächsten Lauf in derselben Reihenfolge wieder hinaus.
 *
 * Die Frist gilt dem ganzen Vorgang. Was hinausgeht, wächst mit dem Inhalt —
 * ein Foto im Keller braucht länger als eine Buchung —, deshalb kommt zur
 * Grundfrist die Zeit für den Inhalt bei 64 kbit/s dazu. Was langsamer ist,
 * kommt praktisch nicht an und blockierte nur die Warteschlange.
 */
export const SENDEFRIST_MS = 60_000;
const MINDESTDURCHSATZ_BYTE_JE_S = 8_000;

/** Wie lange ein Vorgang höchstens unterwegs sein darf. */
export function sendefrist(v: Sendung): number {
  const inhalt = (v.daten as { inhalt?: unknown }).inhalt;
  let umfang = 0;
  if (inhalt instanceof ArrayBuffer) umfang = inhalt.byteLength;
  else {
    try {
      umfang = JSON.stringify(v.daten)?.length ?? 0;
    } catch {
      umfang = 0;
    }
  }
  return SENDEFRIST_MS + Math.ceil((umfang / MINDESTDURCHSATZ_BYTE_JE_S) * 1000);
}

/**
 * Der Eimer, dessen Zugriffe das Signal tragen.
 *
 * `upload` und `remove` nehmen keines entgegen (storage-js 2.116). Jeder
 * Eimer aus `storage.from` ist aber ein eigenes Objekt mit eigenem `fetch` —
 * dem des Clients, also mit Anmeldung —, und das bekommt hier das Signal
 * mit. Ob es in der echten Bibliothek ankommt, prüft
 * `tests/unit/ausgangsfachFrist.test.ts`; ändert eine neue Fassung das
 * Innere, wird diese Prüfung rot.
 */
function eimerMitSignal(client: SupabaseClient, name: string, signal: AbortSignal) {
  const eimer = client.storage.from(name);
  const zugang = eimer as unknown as { fetch?: typeof fetch };
  const basis = zugang.fetch;
  if (basis) zugang.fetch = (eingabe, init) => basis(eingabe, { ...init, signal });
  return eimer;
}

/**
 * DER STAND, DEN DER SERVER WIRKLICH GESCHICKT HAT (Durchsicht 23.11.2026,
 * N-P-1).
 *
 * postgrest-js macht aus einer 404-Antwort OHNE Inhalt „204, kein Fehler“
 * (eine Umgehung für einen alten Fehler der Bibliothek), aus einer 404 mit
 * einer leeren Liste „200“. Der Sender meldete dann `ok`, und das Fach räumte
 * den Vorgang weg — ohne jede Meldung. PostgREST selbst antwortet nie so:
 * eine fehlende Funktion oder Tabelle kommt mit Inhalt und Code (PGRST2xx).
 * Eine solche Antwort stammt von einem Vorbau vor dem Server und sagt nichts
 * darüber, ob der Vorgang angekommen ist. Deshalb merkt sich der Sender den
 * Stand der echten Antwort — über das `fetch` des Bausteins, wie
 * `eimerMitSignal` — und nimmt nur einen 2xx-Stand als Bestätigung.
 * `tests/unit/ausgangsfachLeereAntwort.test.ts` prüft das gegen die echte
 * Bibliothek; ändert eine neue Fassung das Innere, wird die Prüfung rot.
 */
function standMerken<B>(baustein: B): { baustein: B; stand: () => number | undefined } {
  let stand: number | undefined;
  const zugang = baustein as unknown as { fetch?: typeof fetch };
  const basis = zugang.fetch;
  if (basis) {
    zugang.fetch = async (eingabe, init) => {
      const antwort = await basis(eingabe, init);
      stand = antwort.status;
      return antwort;
    };
  }
  return { baustein, stand: () => stand };
}

/** Kam die Antwort ohne Fehler, aber nicht mit 2xx vom Server selbst? */
function keineEchteBestaetigung(stand: number | undefined): Sendeergebnis | null {
  if (stand === undefined || (stand >= 200 && stand < 300)) return null;
  return { art: 'unklar', grund: `Eine Antwort ohne Inhalt (Stand ${stand}) — nicht vom Server, ob der Vorgang ankam, ist offen.` };
}

/**
 * IST DIESE SITZUNG ÜBERHAUPT ANGEMELDET? (Durchsicht 23.11.2026, N-P-3).
 *
 * 42501 heißt sonst „endgültig abgelehnt“. Mit einer Sitzung nur mit Passwort
 * (aal1) bei eingerichtetem zweitem Faktor — die Anmeldung steht noch vor der
 * Code-Eingabe, der Nachsender läuft schon —, mit einer anderswo beendeten
 * Sitzung oder einem inzwischen deaktivierten Konto weist der Server JEDEN
 * Vorgang so ab. Das sagt nichts über den Vorgang: er ist einwandfrei und
 * geht durch, sobald die Anmeldung gilt. Nach einer Abweisung mit 42501 fragt
 * der Sender deshalb einmal nach (`angemeldet_pruefen`); nur ein klares
 * „nein“ lässt den Vorgang liegen — auch eines der Schnittstelle selbst (401):
 * dann ist die Anmeldung abgelaufen, und schon die Frage kommt nicht durch. Kennt die Datenbank die Frage noch nicht
 * (ältere Fassung) oder bleibt die Antwort aus, bleibt es bei der Ablehnung
 * wie bisher.
 */
async function nichtAngemeldet(client: SupabaseClient, signal: AbortSignal): Promise<boolean> {
  try {
    const { data, error, status } = await client.rpc('angemeldet_pruefen').abortSignal(signal);
    return error ? status === 401 : data === false;
  } catch {
    return false;
  }
}

/** Eine Abweisung mit 42501 ohne gültige Anmeldung bleibt liegen — sonst bleibt das Ergebnis. */
async function anmeldungBedenken(
  client: SupabaseClient,
  ergebnis: Sendeergebnis,
  code: string | undefined,
  signal: AbortSignal,
): Promise<Sendeergebnis> {
  if (ergebnis.art !== 'abgelehnt' || code !== '42501') return ergebnis;
  return (await nichtAngemeldet(client, signal)) ? { art: 'kein-netz' } : ergebnis;
}

export function supabaseSender(client: SupabaseClient): Sender {
  return async (v: Sendung): Promise<Sendeergebnis> => {
    const steuer = new AbortController();
    const uhr = setTimeout(() => steuer.abort(), sendefrist(v));
    try {
      const ergebnis = await senden(client, v, steuer.signal);
      // Abgebrochen ist nichts Endgültiges, wie auch immer Bibliothek und Browser es nennen.
      return ergebnis.art !== 'ok' && steuer.signal.aborted ? { art: 'kein-netz' } : ergebnis;
    } finally {
      clearTimeout(uhr);
    }
  };
}

async function senden(client: SupabaseClient, v: Sendung, signal: AbortSignal): Promise<Sendeergebnis> {
  try {
    // Während der Tabsperre kann das Konto gewechselt worden sein. Fremde
    // Vormerkungen bleiben dann liegen, statt durch RLS endgültig zu scheitern.
    if (v.uid) {
      const { data } = await client.auth.getSession();
      if (data.session?.user.id !== v.uid) return { art: 'kein-netz' };
    }
    if (v.art === 'aufruf') return await aufrufSenden(client, v, signal);
    if (v.art === 'hochladen' || v.art === 'entfernen') return await dateiSenden(client, v, signal);
    const schreiben = standMerken(
      v.art === 'anlegen'
        ? // Wiederholte Anlagen dürfen spätere Änderungen nicht überschreiben.
          client
            .from(v.tabelle)
            .upsert({ ...v.daten, id: v.zeile }, { onConflict: 'id', ignoreDuplicates: true })
            .abortSignal(signal)
        : // Mit Trefferzahl — siehe unten.
          client.from(v.tabelle).update(v.daten, { count: 'exact' }).eq('id', v.zeile).abortSignal(signal),
    );
    const { error, status, count } = await schreiben.baustein;
    if (!error) {
      // Ohne 2xx vom Server selbst ist nichts bestätigt (N-P-1).
      const zweifel = keineEchteBestaetigung(schreiben.stand());
      if (zweifel) return zweifel;
    }

    /*
      EIN „ÄNDERN" OHNE TREFFER IST KEINE BESTÄTIGUNG (Prüflauf 25.09.2026,
      P1-22). Der Zeilenschutz antwortet auf eine Zeile, die man nicht
      ändern darf — oder die es nicht gibt —, nicht mit einem Fehler,
      sondern mit null getroffenen Zeilen. Das Fach räumte die Vormerkung
      dann als „gesendet" weg, und die Änderung war still verloren. Wie
      `kern.aendern`: null heisst abgelehnt, und das wird gemeldet.
    */
    if (!error && v.art === 'aendern' && count === 0) {
      return {
        art: 'abgelehnt',
        grund: `Kein Datensatz in ${v.tabelle} geändert — es gibt ihn nicht, oder er darf nicht geändert werden.`,
      };
    }
    if (!error) {
      // Angekommen: die Live-Listen der Tabelle gleichen ab, ohne auf den Kanal zu warten (E99).
      eigeneAenderung(v.tabelle);
      return { art: 'ok' };
    }
    return await anmeldungBedenken(client, einordnen(error, status), error.code, signal);
  } catch (e) {
    // Wirft der Client selbst, ist praktisch immer das Netz schuld.
    const f = e as { code?: string; message?: string };
    return istNetzfehler(f) ? { art: 'kein-netz' } : { art: 'unklar', grund: String(f.message ?? e) };
  }
}
