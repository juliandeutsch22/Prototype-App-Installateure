/**
 * Schreiben ohne Empfang — das, was Firestore geschenkt hat und Postgres nicht.
 *
 * FIRESTORE nahm einen Schreibvorgang offline in einen lokalen Zwischenspeicher,
 * sendete ihn selbsttätig nach und meldete eine späte Ablehnung. Genau darauf
 * steht diese App: der Monteur bucht seine Zeit im Keller, im Rohbau, in der
 * Tiefgarage. SUPABASE tut davon nichts — ohne Netz scheitert der Aufruf.
 *
 * Diese Datei baut die fehlende Eigenschaft nach. Sie ist bewusst frei von
 * Supabase- und Browser-Bezügen: das Lager und der Sender werden hineingereicht.
 * Dadurch lässt sich jede Regel hier gegen einen erfundenen Server prüfen, und
 * derselbe Code trägt später im Browser wie im Test.
 *
 * Die vier Eigenschaften, auf die es ankommt, und warum:
 *
 *   1. DIE KENNUNG KOMMT VOM GERÄT. Nur wenn der Monteur die Kennung seiner
 *      Zeile schon kennt, bevor der Server sie bestätigt hat, darf derselbe
 *      Vorgang zweimal ankommen, ohne zweimal zu landen. Ohne das gibt es kein
 *      gefahrloses Nachsenden — nur Raten.
 *
 *   2. „VORGEMERKT" WIRD ERST GESAGT, WENN ES STIMMT. Schlägt schon das Ablegen
 *      im Lager fehl, ist der Vorgang verloren; dann muss ein Fehler kommen und
 *      keine Beruhigung. Eine falsche Bestätigung ist schlimmer als eine
 *      ehrliche Fehlermeldung.
 *
 *   3. EINE ABLEHNUNG ERREICHT DEN MONTEUR, AUCH MINUTEN SPÄTER. Der Server
 *      kann einen vorgemerkten Vorgang am Ende verweigern — eine Regel, die
 *      nicht greift, ein inzwischen gesperrtes Konto. Solche Vorgänge sind
 *      endgültig verloren. Sie zu verschlucken hiesse, dass der Monteur eine
 *      Bestätigung bekommt und nie erfährt, dass seine Buchung fehlt.
 *
 *   4. DIE REIHENFOLGE BLEIBT. „Anlegen" und das spätere „Ändern" derselben
 *      Zeile dürfen sich nicht überholen. Deshalb hält das Nachsenden beim
 *      ersten Vorgang an, der nicht durchgeht, statt den Rest vorzuziehen.
 */

/** Wie heute: bestätigt oder vorgemerkt. */
export type WriteOutcome = 'confirmed' | 'queued';

/**
 * Was ein Vorgang tut.
 *
 * `anlegen` und `aendern` schreiben eine Zeile einer Tabelle. Die drei
 * übrigen gibt es seit E49 (05.11.2026) für den Handwerksschein, der im
 * Keller gespeichert und unterschrieben wird:
 *
 *   `aufruf` — eine Datenbankfunktion, aber nur eine aus der festen Liste im
 *   Sender (`AUFRUFE_OHNE_EMPFANG`): Funktionen, die beim zweiten Mal
 *   dasselbe tun und nichts vom Stand des Servers zum Zeitpunkt des Sendens
 *   abhängig machen.
 *
 *   `hochladen` und `entfernen` — eine Datei im Speicher, ebenfalls nur in
 *   den dort genannten Eimern. Hochgeladen wird unter dem Inhalts-Hash als
 *   Namen; ein zweites Hochladen schreibt dieselbe Datei an dieselbe Stelle.
 */
export type Schreibart = 'anlegen' | 'aendern' | 'aufruf' | 'hochladen' | 'entfernen';

/** Ein vorgemerkter Schreibvorgang. */
export interface Vormerkung {
  /** Kennung der VORMERKUNG — fortlaufend, bestimmt die Reihenfolge. */
  folge: number;
  /** Kennung der ZEILE. Sie macht das Nachsenden wiederholbar. */
  zeile: string;
  tabelle: string;
  art: Schreibart;
  daten: Record<string, unknown>;
  /** Nur bei unklarem Ausgang hochgezählt, nie bei fehlendem Netz. */
  versuche: number;
  angelegt: number;
  /**
   * WEM DIE VORMERKUNG GEHÖRT — die Kennung des angemeldeten Kontos beim
   * Vormerken (Prüflauf 25.09.2026, P1-05).
   *
   * Ohne sie sendete das Fach mit JEDER Sitzung nach, die gerade besteht:
   * mit der des Kollegen, der sich auf dem Baustellen-Tablet danach anmeldet,
   * oder ganz ohne. Der Server weist das mit 42501 ab, und die Buchung galt
   * als endgültig verloren. Ältere Vormerkungen tragen sie nicht; sie gehen
   * mit der nächsten bestehenden Sitzung hinaus, wie bisher.
   */
  uid?: string;
}

export type Sendeergebnis =
  /** Der Server hat bestätigt. */
  | { art: 'ok' }
  /**
   * Der Server hat verweigert — Zeilenschutz, Beschränkung, gesperrtes Konto.
   * Endgültig: ein zweiter Versuch ändert daran nichts.
   */
  | { art: 'abgelehnt'; grund: string }
  /** Nichts ist angekommen. Kein Grund, irgendetwas aufzugeben. */
  | { art: 'kein-netz' }
  /**
   * Der Dienst antwortet nicht (Störung, Wartung, Überlast, Verbindung zur
   * Datenbank weg). Wie fehlendes Netz: liegen lassen, nicht zählen, ohne
   * Obergrenze wieder versuchen (Z4) — eine Störung macht keine einwandfreie
   * Buchung falsch.
   */
  | { art: 'stoerung'; grund: string }
  /**
   * Der Server hat geantwortet, aber unbrauchbar (Serverfehler,
   * Zeitüberschreitung). Ob der Vorgang angekommen ist, weiss niemand — und
   * genau deshalb ist Eigenschaft 1 die Bedingung für einen zweiten Versuch.
   */
  | { art: 'unklar'; grund: string };

/**
 * Was der Sender braucht — ohne die Folge.
 *
 * Der Server braucht die lokale Reihenfolge nicht; sie wird vor dem Senden
 * durch das gemeinsame Lager und dessen Sperre eingehalten.
 */
export type Sendung = Omit<Vormerkung, 'folge'>;

export type Sender = (v: Sendung) => Promise<Sendeergebnis>;

/** Das dauerhafte Lager. Im Browser IndexedDB, im Test eine Karte. */
export interface Lager {
  alle(): Promise<Vormerkung[]>;
  exklusiv?<T>(tun: () => Promise<T>): Promise<T>;
  /**
   * Legt ab und gibt die vergebene Folge zurück.
   *
   * DAS LAGER VERGIBT SIE, NICHT DER AUFRUFER. Zwei offene Tabs, die beide
   * erst die höchste Nummer lesen und dann schreiben, vergeben zweimal
   * dieselbe — und dann überholt beim Nachsenden das „Ändern" sein „Anlegen".
   * IndexedDB kann das selbst, also soll es das auch tun.
   */
  ablegen(v: Omit<Vormerkung, 'folge'>): Promise<number>;
  entfernen(folge: number): Promise<void>;
  ersetzen(v: Vormerkung): Promise<void>;
}

/**
 * Wie oft ein unklarer Ausgang wiederholt wird, bevor er als Ablehnung gilt.
 *
 * Seit Z4 nur noch für Antworten, die niemand einordnen kann: fehlendes Netz
 * und eine Störung des Dienstes (`stoerung`) zählen nicht und werden ohne
 * Obergrenze wiederholt; was aufgegeben wird, sichert `beiVormerkungGesichert`.
 *
 * Ohne Obergrenze bliebe eine vergiftete Zeile für immer vorn in der
 * Warteschlange liegen und hielte alles dahinter auf — der Monteur sähe nie
 * wieder eine seiner Buchungen ankommen und erführe auch nicht, warum.
 */
export const VERSUCHE_GRENZE = 5;

export type Melder = (fehler: {
  zeile: string;
  tabelle: string;
  grund: string;
  /** Was aufgegeben wurde — in der Reihenfolge des Fachs (Z4). */
  vorgaenge?: readonly Sendung[];
  /** Liegt das Aufgegebene als Entwurf bereit (`beiVormerkungGesichert`)? */
  gesichert?: boolean;
  /**
   * Ließ es sich nicht sichern und bleibt deshalb im Fach (P-1)? Dann ist
   * nichts verloren; es wird beim nächsten Lauf wieder versucht.
   */
  behalten?: boolean;
}) => void;

let melder: Melder | null = null;

/** Einmal beim Start setzen. `null` meldet ab. */
export function beiVormerkungFehlgeschlagen(cb: Melder | null): void {
  melder = cb;
}

/**
 * WAS AUFGEGEBEN WIRD, GEHT NICHT VERLOREN (Z4, Durchsicht 15.11.2026).
 *
 * Bisher räumte das Fach einen abgelehnten Vorgang weg, und die Meldung sagte
 * nur, DASS etwas fehlt — ohne Tag, ohne Grund, die Eingabe war weg. Die
 * Sicherung bekommt vor dem Wegräumen die Vorgänge selbst und legt sie als
 * Entwurf ab (für Zeitbuchungen `lib/zeitEntwuerfe.ts`, für Handwerksscheine
 * `lib/scheinSicherung.ts`, angemeldet von der Datenschicht). Sie sagt
 * zurück, ob das gelang — die Meldung richtet sich danach.
 *
 * ERST SICHERN, DANN RÄUMEN (Durchsicht 23.11.2026, P-1). Die Sicherung des
 * Scheins schreibt in IndexedDB — asynchron, und sie kann am Speicherplatz
 * scheitern. Deshalb wird gesichert, BEVOR das Fach räumt, und auf das Ende
 * gewartet. `'behalten'` heißt: die Sicherung ist gescheitert, der Vorgang
 * bleibt im Fach (sonst ginge er genau dann verloren, wenn das Gerät voll
 * ist). `endgueltig` ist wahr, wenn der Server abgelehnt hat — nicht bei
 * einem Fehler auf dem Gerät, nach dem der Vorgang womöglich noch im Fach
 * liegt.
 */
export type Sicherung = (
  vorgaenge: readonly Sendung[],
  grund: string,
  endgueltig: boolean,
) => boolean | 'behalten' | Promise<boolean | 'behalten'>;
let sicherung: Sicherung | null = null;

/** Einmal beim Start setzen. `null` meldet ab. */
export function beiVormerkungGesichert(cb: Sicherung | null): void {
  sicherung = cb;
}

async function sichern(
  vorgaenge: readonly Sendung[],
  grund: string,
  endgueltig: boolean,
): Promise<boolean | 'behalten'> {
  if (vorgaenge.length === 0 || !sicherung) return false;
  try {
    return await sicherung(vorgaenge, grund, endgueltig);
  } catch {
    // Eine Sicherung, die selbst scheitert, darf die Meldung nicht verhindern.
    return false;
  }
}

function meldungRufen(fehler: Parameters<Melder>[0]): void {
  try {
    melder?.(fehler);
  } catch {
    // Ein Fehler in der Meldung darf den Nachsendelauf nicht mitreissen.
  }
}

/**
 * Melden, was auf dem Gerät gescheitert ist (nicht vom Server abgelehnt):
 * der Vorgang wurde nicht geräumt, gesichert wird nur, was die Sicherung
 * dann noch annimmt (die Zeitbuchung wie bisher).
 */
async function melden(zeile: string, tabelle: string, grund: string, vorgaenge: readonly Sendung[] = []): Promise<void> {
  const ergebnis = await sichern(vorgaenge, grund, false);
  meldungRufen({ zeile, tabelle, grund, vorgaenge, gesichert: ergebnis === true });
}

/**
 * Wem die Meldung „ließ sich nicht sichern, bleibt im Fach“ schon gesagt
 * wurde — einmal je Zeile und Sitzung. Der Vorgang wird jede Minute wieder
 * versucht; die Meldung jede Minute wäre Lärm.
 */
const behaltenGemeldet = new Set<string>();

/**
 * Das Ereignis nach jedem Nachsendelauf (E49). Ansichten, die Wartendes
 * zeigen — die Scheinliste, die Fotos im Schein —, sehen daran nach, was
 * inzwischen angekommen ist.
 */
export const FACH_GELEERT = 'senklot:ausgangsfach';

/** Meldungstext für einen vorgemerkten Schreibvorgang. */
export function vorgemerktMeldung(was: string): string {
  return `${was} — ohne Verbindung gespeichert, wird automatisch gesendet.`;
}

export interface Auftrag {
  tabelle: string;
  art: Schreibart;
  /** Die vom Gerät vergebene Kennung der Zeile. */
  zeile: string;
  daten: Record<string, unknown>;
  /** Das angemeldete Konto — siehe `Vormerkung.uid`. */
  uid?: string;
}

/**
 * Darf diese Vormerkung mit der Sitzung von `uid` hinaus?
 *
 * Die eigenen ja, die ohne Kennung (aus der Zeit davor) auch — fremde nicht.
 */
export function gehoert(v: Pick<Vormerkung, 'uid'>, uid: string): boolean {
  return !v.uid || v.uid === uid;
}

/** Meldet der Browser gar keine Verbindung? */
function offline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Schreibt, und merkt vor, wenn nicht anders möglich.
 *
 * Wirft nur dann, wenn der Vorgang WIRKLICH verloren ist: der Server hat ihn
 * abgelehnt, oder er liess sich nicht einmal vormerken.
 */
export async function schreiben(
  auftrag: Auftrag,
  lager: Lager,
  sender: Sender,
  istOffline: () => boolean = offline,
): Promise<WriteOutcome> {
  const v: Omit<Vormerkung, 'folge'> = {
    zeile: auftrag.zeile,
    tabelle: auftrag.tabelle,
    art: auftrag.art,
    daten: auftrag.daten,
    versuche: 0,
    angelegt: Date.now(),
    ...(auftrag.uid ? { uid: auftrag.uid } : {}),
  };

  // Erst dauerhaft ablegen: auch eine ausbleibende Antwort darf beim Schließen
  // der App keine Buchung mitnehmen. Die Folge bestimmt auch zwischen Tabs die Reihenfolge.
  const folge = await lager.ablegen(v);
  if (istOffline()) return 'queued';
  return begrenzt((maske) => mitSperre(lager, async () => {
    const wartendes = (await lager.alle())
      .filter((x) => !auftrag.uid || gehoert(x, auftrag.uid))
      .sort((a, b) => a.folge - b.folge);
    if (!wartendes.some((x) => x.folge === folge)) return 'queued';
    if (wartendes[0]?.folge !== folge) return 'queued';
    const ergebnis = await sender(v);
    if (ergebnis.art === 'abgelehnt') {
      /*
        WARTET DIE MASKE NOCH, gehört die Ablehnung ihr: sie hält die Eingabe
        noch und zeigt den Grund. Hat sie schon „vorgemerkt“ gesagt (nach
        vier Sekunden), ist niemand mehr da, der die Eingabe hält — dann wie
        im Nachsendelauf: erst sichern, dann räumen (P-1).
      */
      if (maske.wartet) {
        maske.uebernommen = true;
        await lager.entfernen(folge);
        throw new Error(ergebnis.grund);
      }
      await aufgeben({ ...v, folge }, lager, ergebnis.grund, new Set());
      return 'queued';
    }
    if (ergebnis.art === 'ok') await lager.entfernen(folge);
    return ergebnis.art === 'ok' ? 'confirmed' : 'queued';
  }), v);
}

const sperren = new WeakMap<Lager, Promise<unknown>>();
function mitSperre<T>(lager: Lager, tun: () => Promise<T>): Promise<T> {
  if (lager.exklusiv) return lager.exklusiv(tun);
  const vorher = sperren.get(lager) ?? Promise.resolve();
  const jetzt = vorher.catch(() => undefined).then(tun);
  sperren.set(lager, jetzt);
  return jetzt;
}

/** Wartet die Maske noch auf die Antwort — oder hat sie schon „vorgemerkt“ gesagt? */
interface Maske {
  wartet: boolean;
  /** Die Ablehnung geht an die Maske; die Frist darf sie nicht mehr übertönen. */
  uebernommen: boolean;
}

/** Die Sperre bleibt bis zur Antwort bestehen, auch wenn die Maske schon weitergeht. */
function begrenzt(lauf: (maske: Maske) => Promise<WriteOutcome>, v: Sendung): Promise<WriteOutcome> {
  return new Promise((resolve, reject) => {
    const maske: Maske = { wartet: true, uebernommen: false };
    const timer = setTimeout(() => {
      if (maske.uebernommen) return;
      maske.wartet = false;
      resolve('queued');
    }, 4000);
    lauf(maske).then(resolve, (e: unknown) => {
      if (maske.wartet) reject(e);
      else void melden(v.zeile, v.tabelle, e instanceof Error ? e.message : String(e), [v]);
    }).finally(() => clearTimeout(timer));
  });
}

export interface Bericht {
  gesendet: number;
  abgelehnt: number;
  /** Liegt noch etwas im Fach? */
  offen: number;
}

/**
 * Sendet nach, was im Fach liegt — in der Reihenfolge, in der es hineinkam.
 *
 * Hält beim ersten Vorgang an, der nicht durchgeht. Das ist Absicht: wer bei
 * fehlendem Netz weitermacht, schickt nur Fehlschläge hinterher, und wer eine
 * unklare Antwort überspringt, dreht die Reihenfolge um.
 */
export async function nachsenden(
  lager: Lager,
  sender: Sender,
  /**
   * Das Konto der Sitzung, mit der gesendet wird (Prüflauf 25.09.2026,
   * P1-05). `null` heisst: keine Sitzung — dann geht NICHTS hinaus, alles
   * bleibt liegen. Weggelassen wird nicht gefiltert; so rufen es die
   * Prüfungen der reinen Reihenfolge.
   */
  fuer?: string | null,
): Promise<Bericht> {
  return mitSperre(lager, async () => {
    if (fuer === null) return { gesendet: 0, abgelehnt: 0, offen: (await lager.alle()).length };
    const warteschlange = (await lager.alle())
      .filter((v) => fuer === undefined || gehoert(v, fuer))
      .sort((a, b) => a.folge - b.folge);
    let gesendet = 0;
    let abgelehnt = 0;

    /**
     * Was beim Aufgeben mit weggeräumt wurde.
     *
     * Die Schleife läuft über einen ABZUG der Warteschlange; eine Ablehnung
     * entfernt aber auch Nachfolger, die in diesem Abzug noch stehen. Ohne
     * diese Merkliste würde eine gerade verworfene Zeile gleich darauf doch
     * gesendet — und der Monteur bekäme eine Buchung, von der er eben die
     * Meldung erhalten hat, dass sie verloren ist.
     */
    const verworfen = new Set<number>();

    for (const v of warteschlange) {
      if (verworfen.has(v.folge)) continue;
      const ergebnis = await sender(v);

      if (ergebnis.art === 'ok') {
        await lager.entfernen(v.folge);
        gesendet += 1;
        continue;
      }

      // Fehlendes Netz und eine Störung des Dienstes zählen nicht und geben nichts auf (Z4).
      if (ergebnis.art === 'kein-netz' || ergebnis.art === 'stoerung') break;

      if (ergebnis.art === 'unklar') {
        const versucht = { ...v, versuche: v.versuche + 1 };
        if (versucht.versuche < VERSUCHE_GRENZE) {
          await lager.ersetzen(versucht);
          break;
        }
        abgelehnt += await aufgeben(v, lager, `${ergebnis.grund} (nach ${VERSUCHE_GRENZE} Versuchen)`, verworfen);
        continue;
      }

      abgelehnt += await aufgeben(v, lager, ergebnis.grund, verworfen);
    }

    const offen = (await lager.alle()).length;
    return { gesendet, abgelehnt, offen };
  });
}

/**
 * Gibt einen Vorgang auf — und mit ihm alles, was auf derselben Zeile
 * dahinter wartet.
 *
 * WARUM DIE NACHFOLGER MIT. Wird das „Anlegen" abgelehnt, muss das „Ändern"
 * derselben Zeile zwangsläufig auch scheitern. Beide einzeln zu melden wäre
 * zwei Meldungen für einen Fehler; das zweite stillschweigend liegen zu lassen
 * wäre eine Warteschlange, die nie leer wird.
 */
async function aufgeben(
  v: Vormerkung,
  lager: Lager,
  grund: string,
  verworfen: Set<number>,
): Promise<number> {
  const betroffen = (await lager.alle())
    .filter((x) => x.zeile === v.zeile && x.tabelle === v.tabelle && x.folge >= v.folge)
    .sort((a, b) => a.folge - b.folge);
  // Erst sichern, dann räumen (P-1) — siehe `Sicherung`.
  const gesichert = await sichern(betroffen, grund, true);
  if (gesichert === 'behalten') {
    // Nichts geräumt; in diesem Lauf aber auch nicht noch einmal gesendet.
    for (const x of betroffen) verworfen.add(x.folge);
    if (!behaltenGemeldet.has(`${v.tabelle}:${v.zeile}`)) {
      behaltenGemeldet.add(`${v.tabelle}:${v.zeile}`);
      meldungRufen({ zeile: v.zeile, tabelle: v.tabelle, grund, vorgaenge: betroffen, gesichert: false, behalten: true });
    }
    return 0;
  }
  for (const x of betroffen) {
    await lager.entfernen(x.folge);
    verworfen.add(x.folge);
  }
  meldungRufen({ zeile: v.zeile, tabelle: v.tabelle, grund, vorgaenge: betroffen, gesichert });
  return betroffen.length;
}

/**
 * Eine wartende Vormerkung aus dem Fach holen — samt allem, was auf
 * derselben Zeile dahinter wartet (Z4).
 *
 * Der Ausweg zum Wiederholen ohne Obergrenze: hängt eine Buchung in einer
 * langen Störung und hält alles dahinter auf, nimmt der Monteur sie heraus
 * (sie wird zum Entwurf) — statt dass das Fach sie still verwirft. Unter
 * der Sperre: läuft gerade ein Senden, wartet das Zurückholen, und war die
 * Buchung inzwischen angekommen, kommt nichts zurück.
 */
export function zurueckholen(lager: Lager, tabelle: string, zeile: string): Promise<Vormerkung[]> {
  return mitSperre(lager, async () => {
    const betroffen = (await lager.alle())
      .filter((x) => x.zeile === zeile && x.tabelle === tabelle)
      .sort((a, b) => a.folge - b.folge);
    for (const x of betroffen) await lager.entfernen(x.folge);
    return betroffen;
  });
}
