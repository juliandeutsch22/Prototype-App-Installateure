/**
 * Die Taille der Datenschicht, auf Postgres.
 *
 * Gegenstück zu `src/lib/db/core.ts`. Kernregel unverändert: JEDE Abfrage ist
 * auf `companyId` eingeschränkt, JEDER Schreibvorgang setzt sie aus dem
 * Anmeldekontext und nie aus einer Eingabe. Dieselbe Prüfung erzwingt
 * zusätzlich der Zeilenschutz in der Datenbank — der Client ist die Bequem-
 * lichkeit, die Datenbank ist die Zusage.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { AKTUALISIEREN } from '@/lib/aktualisieren';
import { supabaseClient } from '@/lib/supabase';
import type { WithId } from '../core';
import { zeileAlsObjekt, objektAlsZeile } from './felder';
import { meldeVerbindung, vergissVerbindung } from '@/lib/liveVerbindung';
import { liveGeneration, liveLesen, liveMerken, speicherNutzer } from '@/lib/liveSpeicher';
import { beiEigenerAenderung, eigeneAenderung } from '../eigeneAenderung';
import type { LiveTabelle } from '../schreibt';

/*
  DIESELBE KENNUNG WIE AUF DER ANDEREN SEITE. Sie hier ein zweites Mal zu
  erklären hiesse, zwei Typen zu haben, die zufällig gleich aussehen — und
  eines Tages nicht mehr.
*/
export type { WithId };

/**
 * Wie lange nach dem Abonnieren noch einmal geholt wird.
 *
 * Gross genug, dass die Anlaufzeit des Meldewegs sicher darin liegt; klein
 * genug, dass eine Ansicht nicht spürbar hinterherhinkt.
 */
export const NACHFASSEN_MS = 1200;

/**
 * Wie lange Live-Meldungen gesammelt werden, bevor die Ansicht neu zeichnet.
 *
 * Ein DATANORM-Import legt zehntausende Artikel in einem Zug an; jede Zeile
 * ist eine eigene Meldung. Zeichnete die Ansicht nach jeder neu, stünde ein
 * offenes Lager minutenlang (Analyse 09.10.2026, Maßnahme 12). Eine einzelne
 * Änderung erscheint um diese Zeit später — nicht spürbar.
 */
export const BUENDELN_MS = 50;

/** Abstände, in denen eine Live-Liste ein gescheitertes Laden wiederholt (Z10). */
export const WIEDERHOLEN_MS = [2000, 5000, 15000, 30000, 60000];

/**
 * Der Client, mit dem diese Schicht arbeitet.
 *
 * Standardmässig der aus `lib/supabase.ts`. Er lässt sich ersetzen, und das
 * ist keine Hintertür für Tests, sondern die Naht, an der die App ihren
 * angemeldeten Client EINMAL hineinreicht, statt ihn durch hundertdreissig
 * Signaturen zu fädeln. Tests benutzen dieselbe Naht — nicht eine eigene.
 */
let eingereicht: SupabaseClient | null = null;

export function clientEinreichen(c: SupabaseClient | null): void {
  eingereicht = c;
}

export function derClient(c?: SupabaseClient): SupabaseClient {
  return c ?? eingereicht ?? supabaseClient();
}

/**
 * Die Bedingungen, die eine Abfrage tragen muss.
 *
 * Bewusst eine kurze, ausdrückliche Liste statt eines allgemeinen Baukastens.
 * Die alte Schicht reichte Firestore-Bedingungen durch; das ging, weil es
 * Firestore-Bedingungen waren. Hier wäre ein „alles geht"-Baukasten der
 * schnellste Weg zu einer Abfrage, die niemand mehr lesen kann — und zu einer,
 * die versehentlich ohne Grenze läuft.
 */
export type Bedingung =
  | { art: 'gleich'; feld: string; wert: unknown }
  | { art: 'ungleich'; feld: string; wert: unknown }
  | { art: 'in'; feld: string; werte: readonly unknown[] }
  | { art: 'ab'; feld: string; wert: unknown }
  | { art: 'bis'; feld: string; wert: unknown }
  /** Der Wert steht IN einem Feld, das eine Liste ist (Firestore: array-contains). */
  | { art: 'enthaelt'; feld: string; wert: unknown }
  /**
   * Das Feld ist leer (`is null`) — etwa „noch nicht geliefert". Eigene Art,
   * weil `gleich` mit `null` in PostgREST nichts findet: `= null` ist in SQL
   * nie wahr.
   */
  | { art: 'leer'; feld: string };

export interface Abfrage {
  wo?: readonly Bedingung[];
  /**
   * `leerZuerst`: wohin leere Werte kommen. Ohne Angabe wie in Postgres —
   * aufsteigend ans Ende, absteigend an den Anfang. Der Papierkorb (M01d)
   * sortiert die jüngsten zuerst und die Scheine ohne bekannten Zeitpunkt
   * ans Ende; sie sind die ältesten.
   */
  sortiere?: { feld: string; absteigend?: boolean; leerZuerst?: boolean };
  grenze?: number;
  /**
   * Eine fertige `or`-Bedingung — für die Suche über mehrere Spalten.
   *
   * WARUM SIE NICHT ALS `Bedingung` KOMMT. Die anderen Bedingungen sind
   * Paare aus Feld und Wert; diese ist eine ZEICHENKETTE mit eigener Syntax,
   * die `pg/suche.ts` baut und entschärft. Sie hier als etwas anderes
   * auszugeben, als sie ist, hiesse, die Entschärfung aus dem Blick zu
   * verlieren — und genau dort sitzt das Risiko.
   */
  oder?: string | null;
  /**
   * DIE SUCHE ÜBER DEN INDEX (Befund 1 zu L3, Durchsicht 15.11.2026): statt
   * `or(spalte.ilike.…)` die Funktion `suche_<tabelle>`, die die Treffer über
   * den Trigramm-Index findet und die Zeilen mit der Leseregel des Aufrufers
   * liefert. Mit Zeilenschutz wertet Postgres `ilike` nie über einen Index
   * aus — jede Suche lief als Durchlauf über die Tabelle aller Betriebe.
   * `begriff` sucht `%begriff%` in den Spalten (leer = keine Suche, alle
   * Zeilen wie ohne `oder`), `muster` fertige Muster in der ersten Spalte.
   * Alles andere (Bedingungen, Reihenfolge, Grenze, Zählung) wie gewohnt.
   */
  suche?: { spalten: string[]; begriff?: string; muster?: string[] };
  /**
   * Welche Spalten (PostgREST-`select`), ohne Angabe alle. Für Listen, die
   * schwere Spalten nicht brauchen — etwa die Unterschriftsbilder der
   * Scheine (Analyse 09.10.2026).
   */
  spalten?: string;
}

/**
 * Nur die Methoden, die diese Datei wirklich aufruft.
 *
 * Der Baukasten von supabase-js trägt drei Typparameter, die hier nichts
 * beitragen und `any` nach sich zögen. Ein eigener, kleiner Ausschnitt sagt
 * genau, worauf sich diese Schicht verlässt — und bricht, wenn sich daran
 * etwas ändert.
 */
interface Filterbar {
  eq(spalte: string, wert: unknown): Filterbar;
  neq(spalte: string, wert: unknown): Filterbar;
  in(spalte: string, werte: unknown[]): Filterbar;
  contains(spalte: string, werte: unknown[]): Filterbar;
  is(spalte: string, wert: null): Filterbar;
  gte(spalte: string, wert: unknown): Filterbar;
  lte(spalte: string, wert: unknown): Filterbar;
  order(spalte: string, wie: { ascending: boolean; nullsFirst?: boolean }): Filterbar;
  limit(anzahl: number): Filterbar;
  or(bedingung: string): Filterbar;
  range(von: number, bis: number): Filterbar;
}

function anwenden(bauer: Filterbar, abfrage: Abfrage, tabelle: string): Filterbar {
  let b = bauer;
  for (const bed of abfrage.wo ?? []) {
    const spalte = alsSpalteSicher(bed.feld);
    if (bed.art === 'gleich') b = b.eq(spalte, bed.wert);
    else if (bed.art === 'ungleich') b = b.neq(spalte, bed.wert);
    else if (bed.art === 'in') b = b.in(spalte, bed.werte as unknown[]);
    else if (bed.art === 'ab') b = b.gte(spalte, bed.wert);
    else if (bed.art === 'bis') b = b.lte(spalte, bed.wert);
    else if (bed.art === 'leer') b = b.is(spalte, null);
    else b = b.contains(spalte, [bed.wert]);
  }
  // VOR dem Sortieren und der Grenze: `or` ist ein Filter wie die anderen,
  // und PostgREST erwartet Filter vor der Reihenfolge.
  if (abfrage.oder) b = b.or(abfrage.oder);
  if (abfrage.sortiere) {
    b = b.order(alsSpalteSicher(abfrage.sortiere.feld), {
      ascending: !abfrage.sortiere.absteigend,
      // Nur wenn gefragt: ohne Angabe bleibt der Aufruf derselbe wie bisher.
      ...(abfrage.sortiere.leerZuerst === undefined ? {} : { nullsFirst: abfrage.sortiere.leerZuerst }),
    });
  }
  if (abfrage.grenze !== undefined) b = b.limit(abfrage.grenze);

  /*
    EIN EINDEUTIGER ZWEITSCHLÜSSEL — auch wenn gar nicht sortiert wurde.

    Ohne ihn ist die Reihenfolge bei gleichen Sortierwerten offen, und beim
    BLÄTTERN heisst offen: eine Zeile kann auf zwei Seiten stehen und eine
    andere auf keiner. Das fällt nicht als Fehler auf, sondern als eine Liste,
    in der ein Eintrag doppelt steht und ein anderer fehlt — und niemand
    sucht danach, weil beides für sich richtig aussieht.

    Wo schon sortiert wird, entscheidet er nur den Gleichstand; wo nicht,
    macht er aus einer beliebigen Reihenfolge eine feste. Verloren geht dabei
    nichts: eine beliebige Reihenfolge hat keine Bedeutung, die man behalten
    könnte.
  */
  for (const spalte of zweitschluessel(tabelle)) {
    b = b.order(spalte, { ascending: true });
  }
  return b;
}

/**
 * Die Spalten, die eine Zeile eindeutig machen.
 *
 * FAST IMMER `id` — und die Ausnahme hat mich eingeholt. `monthly_stats` ist
 * seit Stufe 7 eine SICHT und hat keine Kennung; sie wird über `abfragen`
 * gelesen wie jede Tabelle, und ein `order by id` darauf ist schlicht ein
 * Fehler. Gefunden hat das nicht der Kopf, sondern der Prüflauf.
 *
 * Die anderen vier Beziehungen ohne Kennung (`system_laeufe`, `user_prefs`,
 * `number_counters`, `betriebsanlagen`) kommen hier nicht vor, weil sie
 * unmittelbar gelesen werden. `zeilengrenze.test.ts` hält die Liste gegen das
 * echte Schema — eine sechste kann damit nicht still auflaufen.
 */
function zweitschluessel(tabelle: string): string[] {
  // Betrieb, Benutzer und Monat sind in der Sicht zusammen eindeutig; der
  // Betrieb steht ohnehin schon in der Bedingung.
  if (tabelle === 'monthly_stats') return ['user_id', 'monat'];
  // Bestand je weiterem Ort (M04a): eine Zeile je Ort und Artikel. Ein
  // Außenlager kann mehr Artikel tragen als eine Seite — gelesen wird
  // deshalb seitenweise, und dafür braucht es diesen Schlüssel.
  if (tabelle === 'lagerbestaende') return ['lagerort_id', 'material_id'];
  return ['id'];
}

/**
 * Die Spalten einer Suche über `suche_<tabelle>` — mit allem, wonach sortiert wird.
 *
 * PostgREST sortiert das Ergebnis einer FUNKTION nur nach Spalten, die es auch
 * ausgibt: `select=id&order=created_at` scheitert mit „column … does not
 * exist“, bei einer Tabelle nicht. So brach die Suche nach Angebotsnummer ab
 * (Integration Welle 3, `sucheNummern.test.ts`). Die zusätzlichen Spalten
 * stehen danach in der Zeile — ein Feld mehr, das niemand liest.
 */
export function spaltenFuerSuche(abfrage: Pick<Abfrage, 'spalten' | 'sortiere'>, tabelle: string): string | undefined {
  const spalten = abfrage.spalten;
  if (!spalten || spalten.trim() === '*') return spalten;
  const da = new Set(spalten.split(',').map((t) => t.trim()));
  const noetig = [
    ...(abfrage.sortiere ? [alsSpalteSicher(abfrage.sortiere.feld)] : []),
    ...zweitschluessel(tabelle),
  ].filter((t) => !da.has(t));
  return noetig.length ? `${spalten},${[...new Set(noetig)].join(',')}` : spalten;
}

/** Feldnamen kommen aus dem Quelltext, nie aus Eingaben — trotzdem geprüft. */
function alsSpalteSicher(feld: string): string {
  const spalte = feld.replace(/[A-Z]/g, (z) => `_${z.toLowerCase()}`);
  if (!/^[a-z][a-z0-9_]*$/.test(spalte)) {
    throw new Error(`Unbrauchbarer Feldname: ${feld}`);
  }
  return spalte;
}

/**
 * Wie lang die Werteliste einer `in`-Abfrage werden darf.
 *
 * DIE GRENZE IST NICHT WEG, SIE HAT DIE FORM GEWECHSELT. Firestore liess
 * höchstens 30 Werte je `in` zu; die umgestellten Module haben die
 * Blockbildung darum weggelassen, mit dem Vermerk „hier gibt es diese Grenze
 * nicht". Für Postgres stimmt das — nur steht zwischen der App und Postgres
 * PostgREST, und dort steht die Werteliste in der ADRESSE. Das Gateway weist
 * eine zu lange Adresse mit `414 URI too long` ab.
 *
 * GEMESSEN, NICHT GESCHÄTZT: die Annahme bricht zwischen 8135 und 8145
 * Zeichen Werteliste ab (eingegrenzt gegen den örtlichen Stapel, siehe
 * `tests/supabase/inGrenze.test.ts`). Bei Kennungen sind das gut 220 Stück —
 * erreichbar, sobald jemand einen Monat Scheine oder die Kunden zu 300
 * Baustellen lädt.
 *
 * 4000 ist die Hälfte davon. Der Abstand ist Absicht: die gehostete Anlage
 * muss nicht dieselbe Grenze haben wie die örtliche, und ein Block von rund
 * hundert Kennungen kostet keine spürbare Zeit.
 */
const LISTE_HOECHSTENS = 4000;

/** So lang wird der Wert in der Adresse, grob nach oben geschätzt. */
function adressLaenge(wert: unknown): number {
  // `+3` für das Komma und die Anführungszeichen, die PostgREST um
  // Zeichenketten setzt.
  return encodeURIComponent(String(wert)).length + 3;
}

/** Die `in`-Bedingung, die gestückelt werden muss — oder keine. */
type InBedingung = Extract<Bedingung, { art: 'in' }>;

function zuLangeListe(abfrage: Abfrage): { bed: InBedingung; laenge: number } | null {
  for (const bed of abfrage.wo ?? []) {
    if (bed.art !== 'in') continue;
    const laenge = bed.werte.reduce<number>((summe, w) => summe + adressLaenge(w), 0);
    if (laenge > LISTE_HOECHSTENS) return { bed, laenge };
  }
  return null;
}

/** Die Werte in Blöcke schneiden, die je unter der Grenze bleiben. */
function bloecke(werte: readonly unknown[]): unknown[][] {
  const raus: unknown[][] = [];
  let laufend: unknown[] = [];
  let laenge = 0;
  for (const w of werte) {
    const l = adressLaenge(w);
    if (laufend.length > 0 && laenge + l > LISTE_HOECHSTENS) {
      raus.push(laufend);
      laufend = [];
      laenge = 0;
    }
    laufend.push(w);
    laenge += l;
  }
  if (laufend.length > 0) raus.push(laufend);
  return raus;
}

/**
 * Wie viele Zeilen je Anfrage geholt werden.
 *
 * DIE ZWEITE STILLE GRENZE, und sie wiegt schwerer als die erste. PostgREST
 * gibt höchstens `db-max-rows` Zeilen zurück — im Projekt 1000 — und zwar
 * OHNE Fehler und ohne Hinweis. Gemessen: 1500 Zeilen in der Tabelle, 1000
 * kommen an, der Rest fehlt einfach.
 *
 * Das ist genau die Narbe, die Stufe 7 zu entfernen glaubte. `listengrenzen.ts`
 * ist gelöscht, die Nachladeknöpfe sind weg — die Grenze war aber nie im Code,
 * sie sass eine Ebene tiefer. Für einen Betrieb mit zehn Monteuren erreicht
 * `time_entries` die tausend in etwa vier Monaten; danach zeigte jede
 * Jahresauswertung zu wenig, und nichts daran sähe falsch aus.
 *
 * 500 UND NICHT 1000: die Seitengrösse muss UNTER der Serverobergrenze
 * liegen. Wer 1000 anfordert und 1000 bekommt, weiss nicht, ob das die
 * Antwort war oder die Deckelung; wer 500 anfordert und 500 bekommt, weiss
 * es. Dass 500 wirklich unter der Grenze liegt, ist gemessen und nicht
 * angenommen — siehe `tests/supabase/zeilengrenze.test.ts`.
 */
export const SEITE = 500;

/**
 * Eine Datenbankfunktion mit Zeilenmenge GANZ holen — seitenweise zu `SEITE`,
 * bis eine Seite nicht voll ist (L-1, Durchsicht 23.11.2026).
 *
 * Dieselbe stille Grenze wie oben gilt auch für `rpc`: die Nachkalkulation
 * verlor so Materialkosten, sobald 25 Baustellen mehr als 1.000 Ausgabezeilen
 * hatten. Wie hoch die Grenze im gehosteten Projekt ist, steht in
 * `DEPLOYMENT.md` — verlassen darf sich der Code auf keinen Wert, darum
 * blättert er.
 *
 * DIE FUNKTION MUSS EINDEUTIG ORDNEN (bis zu einer Kennung je Zeile), sonst
 * kommen Zeilen an der Seitengrenze doppelt oder gar nicht. Zwischen zwei
 * Seiten kann sich der Bestand ändern; wer eine Kennung hat, entdoppelt
 * darüber (`ausgegebenesMaterial`). Ob ein Aufruf blättern muss, hält
 * `tests/unit/funktionsgrenzen.test.ts` fest.
 */
export async function rpcAlle<T>(
  name: string,
  argumente: Record<string, unknown> = {},
  client?: SupabaseClient,
  /** Nur diese Spalten — ohne Angabe alle, wie bei `abfragen`. */
  spalten?: string,
): Promise<T[]> {
  const c = derClient(client);
  const alle: T[] = [];
  for (let von = 0; ; von += SEITE) {
    const aufruf = c.rpc(name, argumente);
    const { data, error } = await (spalten ? aufruf.select(spalten) : aufruf).range(von, von + SEITE - 1);
    if (error) throw new Error(error.message);
    const teil = (data ?? []) as T[];
    alle.push(...teil);
    if (teil.length < SEITE) return alle;
  }
}

/**
 * Wie viele Zeilen eines Mandanten zu einer Bedingung passen — gezählt, nicht
 * geholt.
 *
 * DIESELBEN BEDINGUNGEN WIE `abfragen`, über dasselbe `anwenden`: eine Zahl
 * am Reiter, die anders filterte als die Liste dahinter, wiche irgendwann
 * still von ihr ab. Sortierung und Grenze gelten fürs Zählen nicht.
 */
export async function zaehlen(
  tabelle: string,
  companyId: string,
  abfrage: Pick<Abfrage, 'wo' | 'oder'> = {},
  client?: SupabaseClient,
): Promise<number> {
  const bauer = anwenden(
    derClient(client).from(tabelle).select('id', { count: 'exact', head: true })
      .eq('company_id', companyId) as unknown as Filterbar,
    { wo: abfrage.wo, oder: abfrage.oder },
    tabelle,
  );
  const { error, count } = await (bauer as unknown as PromiseLike<{
    error: { message: string } | null;
    count?: number | null;
  }>);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Die Argumente für `suche_<tabelle>` — oder `null`, wenn nichts gesucht
 * wird (leerer Begriff, keine Muster): dann gilt die Tabelle selbst, wie
 * bisher ohne `oder`.
 */
export function mitSuche(abfrage: Abfrage): { p_spalten: string[]; p_begriff: string | null; p_muster: string[] | null } | null {
  const s = abfrage.suche;
  if (!s) return null;
  if (s.muster) return s.muster.length > 0 ? { p_spalten: s.spalten, p_begriff: null, p_muster: s.muster } : null;
  const begriff = (s.begriff ?? '').trim();
  return begriff ? { p_spalten: s.spalten, p_begriff: begriff, p_muster: null } : null;
}

/** Abfrage innerhalb eines Mandanten. */
export async function abfragen<T>(
  tabelle: string,
  companyId: string,
  abfrage: Abfrage = {},
  client?: SupabaseClient,
): Promise<WithId<T>[]> {
  const lang = zuLangeListe(abfrage);
  if (lang) {
    /*
      MIT GRENZE WÄRE DIE STÜCKELUNG EINE STILLE LÜGE. Jeder Block brächte
      seine eigenen `grenze` Zeilen mit, und zusammengelegt stünde eine andere
      Auswahl da als die, die gefragt war. Das nachträglich in der App zu
      sortieren hiesse, die Sortierregeln von Postgres nachzubauen — für
      Umlaute gehen die beiden auseinander.

      Heute ruft niemand so; deshalb bricht es laut ab, statt etwas
      Unauffälliges zurückzugeben. Wer die Verbindung braucht, erfährt es
      sofort und nicht über eine Liste, die fast stimmt.
    */
    if (abfrage.grenze !== undefined) {
      throw new Error(
        `Abfrage auf ${tabelle}: eine Werteliste von ${lang.laenge} Zeichen zusammen mit einer `
          + 'Grenze lässt sich nicht stückeln, ohne die Auswahl zu verändern.',
      );
    }
    const teile = await Promise.all(
      bloecke(lang.bed.werte).map((block) =>
        abfragen<T>(
          tabelle,
          companyId,
          {
            ...abfrage,
            wo: (abfrage.wo ?? []).map((b) =>
              b === lang.bed ? { ...lang.bed, werte: block } : b,
            ),
          },
          client,
        ),
      ),
    );
    return teile.flat();
  }

  const c = derClient(client);
  const gesamt: Record<string, unknown>[] = [];

  const suche = mitSuche(abfrage);
  const sucheSpalten = suche ? spaltenFuerSuche(abfrage, tabelle) : undefined;
  /** Eine Seite holen; auf Wunsch mit der Gesamtzahl der passenden Zeilen. */
  const seite = async (von: number, anzahl: number, zaehlen: boolean) => {
    const quelle = suche
      ? c.rpc(`suche_${tabelle}`, suche, zaehlen ? { count: 'exact' } : undefined).select(sucheSpalten ?? '*')
      : zaehlen
        ? c.from(tabelle).select(abfrage.spalten ?? '*', { count: 'exact' })
        : c.from(tabelle).select(abfrage.spalten ?? '*');
    const bauer = anwenden(
      quelle.eq('company_id', companyId) as unknown as Filterbar,
      // `grenze` wird HIER nicht mitgegeben: sie steckt schon in `anzahl`,
      // und ein `limit` neben einem `range` liefert deren Schnittmenge —
      // also beim zweiten Durchgang nichts mehr.
      { ...abfrage, grenze: undefined },
      tabelle,
    ).range(von, von + anzahl - 1);

    const { data, error, count } = await (bauer as unknown as PromiseLike<{
      data: Record<string, unknown>[] | null;
      error: { message: string } | null;
      count?: number | null;
    }>);
    if (error) throw new Error(error.message);
    return { zeilen: data ?? [], gesamtzahl: typeof count === 'number' ? count : null };
  };

  /*
    WIE VIELE ZEILEN EINE SEITE HOLEN DARF. Mit `grenze` nie mehr als noch
    fehlen — sonst käme aus einer Abfrage mit `grenze: 10` eine Seite mit
    500 Zeilen, von denen 490 weggeworfen würden.
  */
  const rest = (von: number) => (abfrage.grenze === undefined ? SEITE : Math.min(SEITE, abfrage.grenze - von));

  /*
    DIE ERSTE SEITE NENNT, WIE VIELE ES SIND, und die übrigen Seiten kommen
    gleichzeitig statt nacheinander (Analyse 09.10.2026, Maßnahme 5): ein
    Jahr Buchungen sind sechzehn Seiten, nacheinander sechzehn Wege durchs
    Netz. Gezählt wird nur, wo mehr als eine Seite möglich ist.
  */
  const erste = rest(0);
  if (erste <= 0) return [];
  const start = await seite(0, erste, abfrage.grenze === undefined || abfrage.grenze > SEITE);
  gesamt.push(...start.zeilen);

  /*
    EINE NICHT VOLLE SEITE IST DIE LETZTE. Genau dafür liegt `SEITE` unter
    der Serverobergrenze: käme die Deckelung ins Spiel, wäre eine volle
    Seite nicht mehr von einer gedeckelten zu unterscheiden, und das
    Blättern hörte an derselben Stelle auf wie vorher.
  */
  let weiterAb = start.zeilen.length < erste ? null : SEITE;

  if (weiterAb !== null && start.gesamtzahl !== null) {
    // Jede Seite fragt so viel wie bisher; nur gleichzeitig.
    const bereiche: [number, number][] = [];
    for (let von = SEITE; von < start.gesamtzahl && rest(von) > 0; von += SEITE) bereiche.push([von, rest(von)]);
    const teile = await Promise.all(bereiche.map(([von, n]) => seite(von, n, false)));
    for (const t of teile) gesamt.push(...t.zeilen);
    /*
      Ist die letzte dieser Seiten voll — etwa weil zwischen Zählen und
      Holen etwas dazukam —, geht es wie bisher nacheinander weiter, bis eine
      Seite nicht voll ist. Sonst ist hier Schluss.
    */
    const letzte = bereiche.length - 1;
    weiterAb = letzte < 0
      ? SEITE
      : teile[letzte].zeilen.length < bereiche[letzte][1] ? null : bereiche[letzte][0] + SEITE;
  }

  for (let von = weiterAb ?? 0; weiterAb !== null; von += SEITE) {
    const n = rest(von);
    if (n <= 0) break;
    const t = await seite(von, n, false);
    gesamt.push(...t.zeilen);
    if (t.zeilen.length < n) break;
  }

  return gesamt.map((z) => zeileAlsObjekt<WithId<T>>(tabelle, z));
}

/**
 * Fügt eine Zeile mit einer Kennung vom Gerät ein — `false`, wenn es sie
 * schon gibt: dann kam ein früherer Versuch an, nur seine Antwort nicht.
 * Allein für Tabellen, deren Zeilen danach nicht mehr frei änderbar sind;
 * sonst `anlegen` mit `kennung`.
 */
export async function einfuegenFallsNeu(
  tabelle: string,
  companyId: string,
  daten: Record<string, unknown>,
  kennung: string,
  client?: SupabaseClient,
): Promise<boolean> {
  /*
    Nicht `anlegenMitKennung`: dessen Überschreiben setzt auch den Betrieb,
    und den lässt etwa der Auftragseingang nicht ändern (Rechte je Spalte).
  */
  const { data, error } = await derClient(client).from(tabelle)
    .upsert({ ...objektAlsZeile(tabelle, daten), company_id: companyId, id: kennung }, { onConflict: 'id', ignoreDuplicates: true })
    .select('id');
  if (error) throw new Error(error.message);
  if (data.length > 0) eigeneAenderung(tabelle);
  return data.length > 0;
}

/**
 * Schreibt ein neues Dokument; companyId kommt aus dem Anmeldekontext.
 *
 * MIT `kennung` LEGT EIN ZWEITER VERSUCH NICHTS ZWEITES AN (Prüfung
 * 24.12.2026): kam nur die Antwort nicht an, steht die Zeile schon da. Dann
 * wird sie geändert — das Formular kann inzwischen anders ausgefüllt sein.
 * Die Kennung gehört deshalb zu EINEM geöffneten Formular; nach dem Anlegen
 * oder Verwerfen braucht es eine neue, sonst überschriebe der nächste
 * Eintrag den vorigen.
 */
export async function anlegen(
  tabelle: string,
  companyId: string,
  daten: Record<string, unknown>,
  client?: SupabaseClient,
  kennung?: string,
): Promise<string> {
  if (kennung) {
    if (!(await einfuegenFallsNeu(tabelle, companyId, daten, kennung, client))) await aendern(tabelle, kennung, daten, client);
    return kennung;
  }
  const c = derClient(client);
  const zeile = { ...objektAlsZeile(tabelle, daten), company_id: companyId };
  const { data, error } = await c.from(tabelle).insert(zeile).select('id').single();
  if (error) throw new Error(error.message);
  eigeneAenderung(tabelle);
  return String((data as { id: string }).id);
}

/**
 * Legt an ODER überschreibt — mit einer Kennung vom Gerät.
 *
 * Der Weg für alles, was ohne Empfang entstehen darf: nur wenn die Kennung
 * schon feststeht, bevor der Server sie bestätigt, kann derselbe Vorgang
 * zweimal ankommen, ohne zweimal zu landen (siehe `lib/sync/ausgangsfach.ts`).
 */
export async function anlegenMitKennung(
  tabelle: string,
  companyId: string,
  id: string,
  daten: Record<string, unknown>,
  client?: SupabaseClient,
): Promise<string> {
  const c = derClient(client);
  const zeile = { ...objektAlsZeile(tabelle, daten), company_id: companyId, id };
  const { error } = await c.from(tabelle).upsert(zeile, { onConflict: 'id' });
  if (error) throw new Error(error.message);
  eigeneAenderung(tabelle);
  return id;
}

/**
 * EIN SCHREIBVORGANG, DER NICHTS TRIFFT, IST EIN FEHLER — KEIN ERFOLG.
 *
 * Das ist der Unterschied, der beim Umzug am leichtesten durchrutscht.
 * Firestore WARF, wenn ein Dokument fehlte oder die Regeln es verwehrten. Der
 * Zeilenschutz antwortet anders: eine Zeile, die man nicht ändern darf, ist
 * für die Anweisung schlicht nicht da. PostgREST meldet dann keinen Fehler,
 * sondern null geänderte Zeilen — und der Aufrufer sieht einen geglückten
 * Schreibvorgang.
 *
 * Was das draussen heisst: die Verwaltung ändert die Wochenstunden eines
 * Mitarbeiters, bekommt „gespeichert" und sieht beim nächsten Laden den alten
 * Wert. Oder ein Antrag wird „zurückgezogen" und steht am nächsten Tag wieder
 * da. Kein Fehler, keine Meldung, kein Hinweis.
 *
 * `count: 'exact'` zählt die Zeilen, die die ANWEISUNG bewegt hat — nicht die,
 * die der Aufrufer danach lesen dürfte. Damit lässt sich „nichts getroffen"
 * von „erledigt" unterscheiden, und der Aufrufer bekommt dieselbe Auskunft
 * wie vorher.
 */
function pruefeTreffer(tabelle: string, anzahl: number | null): void {
  if (anzahl === 0) {
    throw new Error(
      `Kein Datensatz in ${tabelle} geändert — es gibt ihn nicht, oder er gehört nicht zu diesem Betrieb.`,
    );
  }
}

/**
 * Aktualisiert; companyId wird NICHT verändert.
 *
 * `stand`: das `updatedAt`, auf dem die Eingabe beruht (E-F14). Steht in der
 * Datenbank ein anderes, wird nichts geschrieben und `SL409` gemeldet. Auf
 * Millisekunden verglichen, genauer führt die App Zeitpunkte nicht.
 */
export async function aendern(
  tabelle: string,
  id: string,
  daten: Record<string, unknown>,
  client?: SupabaseClient,
  stand?: number,
): Promise<void> {
  const c = derClient(client);
  const { companyId: _weg, ...rest } = daten;
  void _weg;
  const zeile = objektAlsZeile(tabelle, rest);
  /*
    NICHTS ZU SCHREIBEN IST KEIN FEHLSCHLAG. Ein Aufruf, in dem jedes Feld
    `undefined` war, will nichts ändern — dann darf er auch nicht daran
    scheitern, dass er nichts getroffen hat. Firestore hat einen leeren
    Schreibvorgang ebenso stillschweigend hingenommen.
  */
  if (Object.keys(zeile).length === 0) return;
  let aenderung = c
    .from(tabelle)
    .update(zeile, { count: 'exact' })
    .eq('id', id);
  if (stand) aenderung = aenderung.gte('updated_at', new Date(stand).toISOString()).lt('updated_at', new Date(stand + 1).toISOString());
  const { error, count } = await aenderung;
  if (error) throw new Error(error.message);
  // Ob überholt, gelöscht oder nicht erlaubt, klärt das neuerliche Laden (`lib/standabgleich.ts`).
  if (stand && count === 0) throw Object.assign(new Error('Inzwischen anderswo geändert.'), { code: 'SL409' });
  pruefeTreffer(tabelle, count);
  eigeneAenderung(tabelle);
}

/** Löscht. Die Mandantenprüfung erzwingt der Zeilenschutz. */
export async function loeschen(
  tabelle: string,
  id: string,
  client?: SupabaseClient,
): Promise<void> {
  const c = derClient(client);
  const { error, count } = await c.from(tabelle).delete({ count: 'exact' }).eq('id', id);
  if (error) throw new Error(error.message);
  pruefeTreffer(tabelle, count);
  eigeneAenderung(tabelle);
}

/**
 * Ein Kanal, der sich selbst wieder aufbaut — und selbst Bescheid gibt.
 *
 * EIN ABGERISSENER KANAL IST KEIN FEHLER, SONDERN DER NORMALFALL. Das
 * Live-Abonnement hängt an einer WebSocket-Verbindung. Schickt das Telefon
 * die App in den Hintergrund — Anruf, Bildschirmsperre, ein Blick in die
 * Karten-App —, schliesst das Betriebssystem sie. Am Schreibtisch reicht ein
 * Wechsel in einen anderen Browser-Tab: der Browser drosselt die Zeitgeber,
 * der Herzschlag der Verbindung bleibt aus, und der Server legt auf.
 *
 * WARUM DAS HIER STEHT UND NICHT VIERMAL. Es gab diesen Wiederaufbau genau
 * einmal, in `abonnieren`. Die drei anderen Abonnements der App — die
 * Einstellungen, die Rechnungen, die Rüstliste — meldeten einen Abriss
 * SOFORT als Fehler. Ein kurzer Blick in einen anderen Tab, und in der
 * Rechnungsansicht stand ein roter Kasten. Ein Wiederaufbau, den drei von
 * vier Wegen nicht haben, ist keiner.
 *
 * DREI ENTSCHEIDUNGEN, und die erste ist die, die gefehlt hat:
 *
 *   1. IM HINTERGRUND WIRD NICHT GEZÄHLT. Liegt der Tab im Hintergrund, ist
 *      ein geschlossener Kanal zu erwarten und ein Wiederaufbau zwecklos —
 *      der Browser drosselt ihn ohnehin. Ohne diese Zeile lief die Leiter
 *      der Wartezeiten ungesehen ab, und der Nutzer fand beim Zurückkommen
 *      eine Meldung vor über etwas, das in seiner Abwesenheit geschah und
 *      längst behoben war.
 *   2. WIEDERAUFBAU MIT WACHSENDEM ABSTAND. Gemeldet wird erst, wenn auch
 *      die letzte Stufe nicht greift; dann steht wirklich etwas an.
 *   3. GEMELDET WIRD AN `liveVerbindung`, NICHT AN DIE ANSICHT. Alle
 *      Abonnements hängen an derselben Verbindung; es ist ein Zustand der
 *      App und keiner dieser Liste. Und er lässt sich dort wieder
 *      ZURÜCKNEHMEN — was über `onError` nie ging.
 */
const ABSTAENDE_MS = [1000, 2000, 4000, 8000, 15000];

interface KanalAuftrag {
  tabelle: LiveTabelle;
  /** PostgREST-Filter für den Kanal, z. B. `company_id=eq.perl`. */
  filter: string;
  beiAenderung: (n: {
    eventType: string;
    new: Record<string, unknown>;
    old: Record<string, unknown>;
  }) => void;
  /** Läuft nach jedem geglückten Aufbau — auch nach einem Wiederaufbau. */
  beiBereit: () => void;
  /** Nach eigenem Schreiben in dieser Tabelle, auch wenn der Kanal gerade nichts meldet (E99, L-7). */
  beiEigener: () => void;
  client: SupabaseClient;
}

export function kanalHalten(a: KanalAuftrag): () => void {
  /*
    DER SCHLÜSSEL IST JE ABONNEMENT EINDEUTIG, nicht je Tabelle: dieselbe
    Tabelle kann in zwei Ansichten gleichzeitig abonniert sein, und wenn
    beide denselben Schlüssel benutzten, räumte das Abmelden der einen den
    Vorbehalt der anderen weg.
  */
  const schluessel = `${a.tabelle}-${Math.random().toString(36).slice(2)}`;
  let versuch = 0;
  /*
    EIN WIEDERAUFBAU IST SCHON EINGEPLANT — ALSO NICHT NOCH EINER.

    GEMESSEN, NICHT VERMUTET, und es war der eigentliche Grund für die
    Meldung aus dem Betrieb. Ein sterbender Kanal ruft seinen Rückruf nicht
    EINMAL, sondern mehrfach in einem Atemzug — `CHANNEL_ERROR`, dann
    `CLOSED`, und vor allem: `removeChannel` selbst meldet noch einmal
    `CLOSED`, und zwar SYNCHRON aus dem Rückruf heraus, der es gerade
    aufgerufen hat. Ohne diese Sperre lief die Behandlung also in sich
    selbst, fünf Ebenen tief, und die unterste meldete den Vorbehalt.

    Nachgemessen im echten Browser mit gekapptem Socket: der Hinweis stand
    nach ZWEI ZEHNTELSEKUNDEN da statt nach dreissig Sekunden — und zwar
    schon vor diesem Umbau. „Kurz den Tab gewechselt, sofort die Meldung"
    ist genau das.
  */
  let wartet = false;
  let beendet = false;
  let neuAufbau: ReturnType<typeof setTimeout> | undefined;
  let kanal: ReturnType<SupabaseClient['channel']> | null = null;

  /*
    OHNE `document` GILT „SICHTBAR". Im Prüflauf und auf dem Server gibt es
    keinen Tab, der in den Hintergrund rutschen könnte; „unsichtbar"
    anzunehmen hiesse, den Wiederaufbau dort stillzulegen.
  */
  const sichtbar = () =>
    typeof document === 'undefined' || document.visibilityState === 'visible';

  /*
    JEDER AUFBAU BEKOMMT EINEN EIGENEN NAMEN (Nachtest 01.10.2026, N1).

    `removeChannel` trägt einen Kanal erst aus, wenn das Abmelden beim
    Server durch ist — also später. `channel(name)` gibt bis dahin den
    ALTEN Kanal gleichen Namens zurück, schon abonniert, und das folgende
    `.on(…)` wirft: „cannot add postgres_changes callbacks … after
    subscribe()“. So geschah es bei jeder Rückkehr in den Tab und jedem
    „wieder online“; die Ansicht hatte danach keinen Live-Kanal mehr und
    zeigte still einen veralteten Stand. Mit einer laufenden Nummer im Namen
    ist jeder Aufbau ein neuer Kanal.
  */
  let aufbau = 0;
  let abweisungen = 0;
  const anmelden = () => {
    if (beendet) return;
    aufbau += 1;
    const meinAufbau = aufbau;
    kanal = a.client
      .channel(`${a.tabelle}-${schluessel}-${aufbau}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: a.tabelle, filter: a.filter },
        (n) => {
          // Eine Meldung kam an: das Abo trägt, frühere Abweisungen zählen nicht mehr.
          abweisungen = 0;
          a.beiAenderung(n as unknown as {
            eventType: string;
            new: Record<string, unknown>;
            old: Record<string, unknown>;
          });
        },
      )
      /*
        EIN ABGEWIESENES ABO IST EINE STÖRUNG, KEIN „VERBUNDEN“ (Verdacht S-4,
        Durchsicht 23.11.2026). Realtime meldet zuerst `SUBSCRIBED` — das
        heißt nur, dass der Kanal steht — und schickt danach eine
        Systemmeldung, wenn die Datenbank das Abo selbst nicht annimmt (seit
        `20261130000000` etwa eines, das nicht auf den eigenen Betrieb
        gefiltert ist). Ohne diese Zeile hielte die Ansicht einen Kanal für
        live, über den nie etwas kommt: ein stiller Fehlschlag. So läuft die
        Abweisung durch denselben Wiederaufbau wie ein Abriss und endet,
        wenn sie bleibt, im Vorbehalt von `liveVerbindung`.

        EIGENE ZÄHLUNG: jeder neue Anlauf meldet wieder `SUBSCRIBED`, und das
        setzt `versuch` zurück. Ohne `abweisungen` liefe eine bleibende
        Abweisung jede Sekunde neu an und käme nie beim Vorbehalt an.
      */
      .on('system', {}, (m: { status?: string; extension?: string }) => {
        if (beendet || meinAufbau !== aufbau) return;
        if (m?.status !== 'error' || m?.extension !== 'postgres_changes') return;
        abweisungen += 1;
        versuch = Math.min(abweisungen - 1, ABSTAENDE_MS.length);
        beiStatus('CHANNEL_ERROR');
      })
      .subscribe((status) => beiStatus(status));
  };

  const beiStatus = (status: string) => {
    if (beendet) return;

    if (status === 'SUBSCRIBED') {
      versuch = 0;
      wartet = false;
      meldeVerbindung(schluessel, true);
      a.beiBereit();
      return;
    }

    /*
      `CLOSED` kommt auch beim eigenen Abmelden — dann steht `beendet`
      schon, und wir sind oben heraus. Bleibt der Fall, in dem die
      Verbindung von aussen wegbricht.
    */
    if (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT' && status !== 'CLOSED') return;

    /*
      IM HINTERGRUND: NICHTS TUN, NICHTS ZÄHLEN, NICHTS MELDEN. Der
      Wiederaufbau beginnt bei `wiederDa` — und der läuft, sobald jemand
      wieder hinsieht.
    */
    if (!sichtbar()) return;

    // Der zweite Ruf desselben sterbenden Kanals ist keine zweite
    // Störung — siehe `wartet` oben.
    if (wartet) return;

    if (versuch >= ABSTAENDE_MS.length) {
      meldeVerbindung(schluessel, false);
      return;
    }
    /*
      DIE SPERRE ZUERST, DANN DAS AUFRÄUMEN — und diese Reihenfolge ist
      das ganze Kunststück.

      `removeChannel` meldet den Kanal ab, und das ruft DIESEN Rückruf
      synchron noch einmal auf, mit `CLOSED`. Stünde `wartet = true`
      dahinter, liefe der Rückruf in sich selbst: fünf Ebenen tief, und
      die unterste meldete den Vorbehalt — alles im selben Atemzug. Die
      Leiter von dreissig Sekunden wäre nach zwei Zehntelsekunden abgelaufen.

      Im echten Browser nachgemessen, und es ist die Ursache der Meldung
      aus dem Betrieb: „kurz den Tab gewechselt, sofort die Meldung".
    */
    const wartezeit = ABSTAENDE_MS[versuch];
    versuch += 1;
    wartet = true;
    if (kanal) void a.client.removeChannel(kanal);
    kanal = null;
    neuAufbau = setTimeout(() => { wartet = false; anmelden(); }, wartezeit);
  };

  /*
    ZURÜCK AUS DEM HINTERGRUND: sofort, nicht erst nach dem Abstand.

    Ohne das läge zwischen „App wieder da" und „Daten wieder aktuell" die
    gerade laufende Wartezeit — und der Monteur sähe seinen eben gebuchten
    Eintrag bis zu fünfzehn Sekunden lang nicht.
  */
  const wiederDa = () => {
    if (beendet) return;
    if (!sichtbar()) return;
    versuch = 0;
    abweisungen = 0;
    wartet = false;
    if (neuAufbau) { clearTimeout(neuAufbau); neuAufbau = undefined; }
    if (kanal) { void a.client.removeChannel(kanal); kanal = null; }
    anmelden();
  };

  const horcht = typeof document !== 'undefined' && typeof window !== 'undefined';
  if (horcht) {
    document.addEventListener('visibilitychange', wiederDa);
    window.addEventListener('online', wiederDa);
    // „Jetzt aktualisieren“ (F15, Ziehen von oben): wie zurück aus dem Hintergrund.
    window.addEventListener(AKTUALISIEREN, wiederDa);
  }

  anmelden();
  const stoppEigen = beiEigenerAenderung(a.tabelle, a.beiEigener);

  return () => {
    beendet = true;
    stoppEigen();
    if (neuAufbau) clearTimeout(neuAufbau);
    if (horcht) {
      document.removeEventListener('visibilitychange', wiederDa);
      window.removeEventListener('online', wiederDa);
      window.removeEventListener(AKTUALISIEREN, wiederDa);
    }
    vergissVerbindung(schluessel);
    if (kanal) void a.client.removeChannel(kanal);
  };
}

/**
 * Live-Listen OHNE Zwischenspeicher (Stufe 3).
 *
 * Wo eine Ansicht AUS DER LISTE SELBST SCHREIBT, darf sie keinen alten Stand
 * sehen. An den Rechnungen hängen Mahnen, Zahlung und Storno; ein zehn
 * Minuten alter Stand böte sie für eine inzwischen bezahlte oder stornierte
 * Rechnung an. Gewonnen wäre dort ohnehin nichts: die Seite wartet auf ihre
 * offenen Posten.
 */
const OHNE_ZWISCHENSPEICHER = new Set(['invoices']);

/**
 * Live-Abonnement innerhalb eines Mandanten.
 *
 * VIER ENTSCHEIDUNGEN, JEDE AUS EINEM FEHLSCHLAG GELERNT.
 *
 * 1. ERST ABONNIEREN, DANN HOLEN. Firestore lieferte den ersten Bestand aus
 *    demselben Abo; hier sind das zwei Vorgänge. Wer zuerst holt und dann
 *    abonniert, verliert alles, was dazwischen passiert — lautlos.
 *
 * 2. WAS WÄHREND DES HOLENS HEREINKOMMT, WIRD GEPUFFERT. Zwischen dem Abzug,
 *    den die Abfrage zurückbringt, und dem Augenblick, in dem das Abonnement
 *    als bereit gilt, liegt eine kurze Zeit. Ohne Puffer fiele sie hinein.
 *
 * 3. EINMAL WIRD NACHGEFASST. Das ist der unangenehme Teil: `SUBSCRIBED`
 *    sagt, dass der KANAL steht — nicht, dass das Abonnement serverseitig
 *    schon hört. Zwischen beidem liegen je nach Auslastung einige hundert
 *    Millisekunden, und was in dieser Zeit geschrieben wird, meldet niemand.
 *    Beobachtbar ist dieser Zustand von aussen nicht. Also wird nach einer
 *    kurzen Frist ein zweites Mal geholt und der Bestand abgeglichen; eine
 *    Abfrage mehr je Abonnement ist der Preis dafür, dass keine Zeile fehlt.
 *
 *    Ohne dieses Nachfassen flatterten die Prüfungen dieser Datei — und ein
 *    Flattern im Test heisst draussen: die Liste des Monteurs ist manchmal
 *    unvollständig, ohne dass es jemand merkt.
 *
 * 4. EIN ABGERISSENER KANAL WIRD NEU AUFGEBAUT, NICHT GEMELDET. Das erledigt
 *    `kanalHalten` darüber, mitsamt der Begründung. `onError` ist hier
 *    seither NUR noch für ein gescheitertes LADEN da — dafür hat die Ansicht
 *    keine Daten, und das gehört dorthin, wo die Daten stehen sollten. Ein
 *    Verbindungsabriss dagegen lässt die Daten stehen; er ist ein Vorbehalt
 *    und steht in `liveVerbindung`.
 *
 * Gefiltert wird im Kanal nur nach dem Betrieb. Alles Weitere (Zeitraum,
 * Person) prüft der Client an der eingehenden Zeile: Supabase kann nur EINEN
 * Filter je Kanal, und ein zweiter Kanal je Bedingung wäre teurer als die
 * paar Meldungen, die hier zu viel ankommen.
 */
export function abonnieren<T>(
  tabelle: LiveTabelle,
  companyId: string,
  cb: (zeilen: WithId<T>[]) => void,
  onError: (e: Error) => void,
  abfrage: Abfrage = {},
  client?: SupabaseClient,
): () => void {
  const c = derClient(client);
  const bestand = new Map<string, WithId<T>>();
  // Unter diesem Schlüssel merkt sich die Liste ihren letzten Bestand für den nächsten Besuch (Stufe 3).
  const speicherSchluessel = `${tabelle}|${companyId}|${JSON.stringify(abfrage)}`;
  // Nur mit einem Eigentümer: solange niemand angemeldet ist, gehört der Stand keinem.
  const zwischenspeichern = !OHNE_ZWISCHENSPEICHER.has(tabelle) && speicherNutzer() !== null;
  const generationBeimStart = liveGeneration();
  let bereit = false;
  let nachfassen: ReturnType<typeof setTimeout> | undefined;
  const puffer: Array<{ typ: string; neu?: Record<string, unknown>; alt?: Record<string, unknown> }> = [];

  const passt = (z: WithId<T>): boolean => {
    const w = z as unknown as Record<string, unknown>;
    for (const bed of abfrage.wo ?? []) {
      const wert = w[bed.feld];
      if (bed.art === 'leer') {
        if (wert !== null && wert !== undefined) return false;
        continue;
      }
      if (bed.art === 'gleich' && wert !== bed.wert) return false;
      if (bed.art === 'ungleich' && wert === bed.wert) return false;
      if (bed.art === 'in' && !bed.werte.includes(wert)) return false;
      if (bed.art === 'ab' && (wert as never) < (bed.wert as never)) return false;
      if (bed.art === 'bis' && (wert as never) > (bed.wert as never)) return false;
      if (bed.art === 'enthaelt' && !(Array.isArray(wert) && wert.includes(bed.wert))) return false;
    }
    return true;
  };

  const melden = () => {
    let zeilen = [...bestand.values()];
    if (abfrage.sortiere) {
      const f = abfrage.sortiere.feld;
      const richtung = abfrage.sortiere.absteigend ? -1 : 1;
      zeilen = zeilen.sort((x, y) => {
        const a = (x as unknown as Record<string, never>)[f];
        const b = (y as unknown as Record<string, never>)[f];
        return a === b ? 0 : (a < b ? -1 : 1) * richtung;
      });
    }
    if (abfrage.grenze !== undefined) zeilen = zeilen.slice(0, abfrage.grenze);
    if (zwischenspeichern) liveMerken(speicherSchluessel, zeilen, generationBeimStart);
    cb(zeilen);
  };

  const anwendenAenderung = (n: { typ: string; neu?: Record<string, unknown>; alt?: Record<string, unknown> }) => {
    if (n.typ === 'DELETE') {
      const id = String((n.alt ?? {}).id ?? '');
      if (id) bestand.delete(id);
      return;
    }
    const zeile = zeileAlsObjekt<WithId<T>>(tabelle, n.neu ?? {});
    const id = String((zeile as unknown as { id: string }).id ?? '');
    if (!id) return;
    if (passt(zeile)) bestand.set(id, zeile);
    else bestand.delete(id);
  };

  /**
   * Holt den Bestand und gleicht ab, was währenddessen hereinkam.
   *
   * Ersetzt den Bestand vollständig, statt nur hinzuzufügen: eine Zeile, die
   * inzwischen gelöscht wurde oder nicht mehr zur Abfrage passt, muss auch
   * verschwinden. Ein reines Zusammenlegen liesse sie stehen.
   */
  const laden = async (): Promise<void> => {
    geladenSeitdem = true;
    bereit = false;
    try {
      const zeilen = await abfragen<T>(tabelle, companyId, abfrage, c);
      bestand.clear();
      for (const z of zeilen) bestand.set((z as unknown as { id: string }).id, z);
      for (const n of puffer) anwendenAenderung(n);
      puffer.length = 0;
      bereit = true;
      bestandGilt = true;
      gelungen();
      melden();
    } catch (e) {
      // Ohne Bestand NICHT bereit: eine einzelne Meldung stünde sonst da, als wäre sie die ganze Liste. Sie wartet im Puffer.
      onError(e as Error);
      nachFehler = true;
      erneutVersuchen();
    }
  };

  /*
    OHNE NETZ BLEIBT DER LETZTE STAND STEHEN (Z10, 17.11.2026).

    Nachgestellt: die Liste stand, das Nachfassen nach dem Aufbau des Kanals
    fiel ins Funkloch — und kam als Ladefehler bei der Ansicht an, die ihre
    Liste daraufhin durch „Das hat nicht geklappt — Failed to fetch“
    ersetzte. Kam das Netz zurück und hatte sich nichts geändert, gab es kein
    neues Bild, und der Fehler blieb stehen.

    Jetzt, für alle Live-Listen: ein gescheiterter ABGLEICH meldet nichts —
    der Bestand gilt weiter; dass die Verbindung fehlt, sagt `liveVerbindung`.
    Gescheitertes wird mit wachsendem Abstand wiederholt, auch wenn der Kanal
    nie abriss (nur die Abfragen kamen nicht durch). Gelingt es nach einem
    Fehler, gibt es ein Bild, auch ohne Änderung — damit eine Ansicht, die
    einen Ladefehler zeigte, ihn zurücknehmen kann.
  */
  let wiederholung: ReturnType<typeof setTimeout> | undefined;
  let fehlversuche = 0;
  /** Ein Fehler steht (gemeldet oder still) — der nächste Erfolg zeichnet in jedem Fall. */
  let nachFehler = false;
  const erneutVersuchen = () => {
    if (abgemeldet || wiederholung) return;
    const ms = WIEDERHOLEN_MS[Math.min(fehlversuche, WIEDERHOLEN_MS.length - 1)];
    fehlversuche += 1;
    wiederholung = setTimeout(() => {
      wiederholung = undefined;
      if (!abgemeldet) void abgleichen();
    }, ms);
  };
  const gelungen = () => {
    fehlversuche = 0;
    if (wiederholung) clearTimeout(wiederholung);
    wiederholung = undefined;
    const warFehler = nachFehler;
    nachFehler = false;
    return warFehler;
  };

  /**
   * DAS NACHFASSEN ALS ABGLEICH (Ladezeit, 19.10.2026).
   *
   * Bis hierher holte das Nachfassen den ganzen Bestand ein zweites Mal — in
   * der Mitarbeiterübersicht 12.000 Buchungen, im Lager jeden Artikel
   * doppelt. Gesucht ist aber nur, was sich in der Lücke zwischen dem ersten
   * Holen und dem Moment geändert hat, in dem der Server zu hören beginnt
   * (Punkt 3 oben). Dafür reichen Kennung und Änderungszeit jeder Zeile:
   *
   *   - eine Kennung, die nicht mehr kommt, ist gelöscht oder passt nicht
   *     mehr zur Abfrage — sie fällt weg;
   *   - eine neue Kennung oder eine andere Änderungszeit wird ganz geholt,
   *     mit derselben Abfrage, eingeschränkt auf diese Kennungen.
   *
   * Die Änderungszeit setzt der Auslöser `app.updated_at_setzen` bei jedem
   * Schreiben; ihn haben alle Tabellen mit Live-Listen (assignments,
   * material_orders, materials, projects, time_entries). Verglichen wird auf
   * die Millisekunde, so wie die App Zeitpunkte führt: zwei Änderungen
   * derselben Zeile, deren Transaktionen in derselben Millisekunde begannen,
   * sähen gleich aus — draußen kommt das nicht vor.
   *
   * Ohne gültigen Bestand (das erste Holen scheiterte) wird ganz geladen.
   */
  const einAbgleich = async (): Promise<void> => {
    if (abgemeldet) return;
    if (!bestandGilt) return laden();
    geladenSeitdem = true;
    bereit = false;
    try {
      const staende = await abfragen<{ updatedAt?: unknown }>(tabelle, companyId, { ...abfrage, spalten: 'id,updated_at' }, c);
      const da = new Set<string>();
      const holen: string[] = [];
      let geaendert = false;
      for (const z of staende) {
        da.add(z.id);
        const alt = bestand.get(z.id) as unknown as { updatedAt?: unknown } | undefined;
        if (!alt || alt.updatedAt !== z.updatedAt) holen.push(z.id);
      }
      for (const id of [...bestand.keys()]) {
        if (!da.has(id)) { bestand.delete(id); geaendert = true; }
      }
      if (holen.length) {
        // Ohne Grenze und Reihenfolge: gefragt sind genau diese Kennungen; ordnen tut `melden`.
        const zeilen = await abfragen<T>(tabelle, companyId, {
          ...abfrage,
          grenze: undefined,
          sortiere: undefined,
          wo: [...(abfrage.wo ?? []), { art: 'in', feld: 'id', werte: holen }],
        }, c);
        const geholt = new Set<string>();
        for (const z of zeilen) {
          const id = (z as unknown as { id: string }).id;
          bestand.set(id, z);
          geholt.add(id);
        }
        // Zwischen den beiden Abfragen gelöscht oder aus der Abfrage gefallen.
        for (const id of holen) if (!geholt.has(id)) bestand.delete(id);
        geaendert = true;
      }
      if (puffer.length) geaendert = true;
      for (const n of puffer) anwendenAenderung(n);
      puffer.length = 0;
      bereit = true;
      // Nichts geändert: kein neues Bild — die Seiten zeichneten sonst umsonst. Außer nach einem Fehler (Z10).
      if (gelungen() || geaendert) melden();
    } catch {
      // Der Bestand gilt weiter (Z10): keinen Fehler melden, später noch einmal.
      // Was währenddessen hereinkam, gleich anwenden: bliebe es liegen, überschriebe es nach dem nächsten Holen Neueres.
      if (puffer.length) {
        for (const n of puffer) anwendenAenderung(n);
        puffer.length = 0;
        baldMelden();
      }
      bereit = true;
      nachFehler = true;
      erneutVersuchen();
    }
  };

  /*
    IMMER NUR EIN ABGLEICH (Verdacht L-1, Durchsicht 23.11.2026).

    Auslöser gibt es vier: das Nachfassen, die Wiederholung nach einem
    Fehler, den Wiederaufbau des Kanals und das eigene Schreiben. Liefen zwei
    zugleich, warf der spätere eine Zeile wieder hinaus: er hatte die
    Kennungen geholt, der andere war fertig, der Kanal meldete eine neue
    Zeile — und die stand nicht in seiner Liste. Sie fehlte bis zum nächsten
    Abgleich.

    Jetzt läuft einer nach dem anderen. Wer dazukommt, während einer läuft,
    bekommt genau EINEN danach, egal wie viele warten: er sieht alles, was
    bis zu seinem Beginn geschrieben war.
  */
  let laeuft: Promise<void> | null = null;
  let danach: Promise<void> | null = null;
  const abgleichen = (): Promise<void> => {
    if (laeuft) {
      danach ??= laeuft.then(() => { danach = null; return abgleichen(); });
      return danach;
    }
    laeuft = einAbgleich().finally(() => { laeuft = null; });
    return laeuft;
  };

  /*
    DAS ERSTE BILD SOFORT (Analyse 09.10.2026, Maßnahme 6). Bis der Kanal
    steht, vergehen je nach Netz einige hundert Millisekunden bis Sekunden;
    so lange stand die Liste leer. Jetzt wird gleich zu Beginn geholt und
    gezeigt — nur zum Anzeigen: was oben unter 1. bis 3. steht, gilt
    unverändert, das Laden nach `SUBSCRIBED` und das Nachfassen folgen wie
    bisher.

    Ein Fehler hier bleibt still — gemeldet wird, wie bisher, was nach dem
    Aufbau des Kanals scheitert.
  */
  let kanalBereit = false;
  let abgemeldet = false;
  /*
    DAS ERSTE BILD ZÄHLT ALS LADEN NACH `SUBSCRIBED` (Mengengerüst,
    18.10.2026). Gemessen holte jede Live-Liste ihren Bestand dreimal kurz
    hintereinander — erstes Bild, Laden nach dem Aufbau, Nachfassen —, bei
    den grossen Listen (Artikel, Einsätze) das Doppelte der Datenmenge von
    vorher. Das Laden nach dem Aufbau bringt nichts, was das Nachfassen nicht
    ohnehin bringt: erst dieses ist sicher nach dem Moment geholt, in dem der
    Server hört (Punkt 3 oben). Beim ersten Aufbau wird deshalb nicht noch
    einmal geholt: das erste Bild gilt — ob es schon da ist oder noch kommt —,
    und was bis dahin hereinkommt, wartet im Puffer und wird danach
    angewandt, genau wie nach `laden`. Nur wenn es scheiterte, wird wie
    bisher gleich geladen.

    Das erste Bild selbst bleibt, auch mit gemerktem Stand: ohne Kanal —
    etwa wo ein Netz Websockets sperrt — ist es die einzige frische Abfrage.
    Beim Wiederaufbau nach einem Abriss wird wie bisher gleich geladen; ein
    erstes Bild, das erst danach ankommt, ist älter und gilt nicht mehr.
  */
  let geladenSeitdem = false;
  /** Der Bestand stammt aus einem vollständigen Holen — erst dann reicht ein Abgleich. */
  let bestandGilt = false;

  /*
    NOCH FRÜHER: DER LETZTE STAND (Laden ohne Springen, Stufe 3). War die
    Liste vor kurzem schon offen, steht ihr Bestand von damals sofort da —
    statt Platzhaltern, bis die erste Antwort kommt. Was seither geschah,
    bringen das erste Bild und das Laden nach `SUBSCRIBED` wie bisher; sie
    ersetzen ihn. Als Mikroaufgabe, nicht im Aufruf selbst: wer abonniert,
    hat die Abmeldung sonst noch nicht in der Hand, wenn schon gemeldet wird.
  */
  const gemerkt = zwischenspeichern ? liveLesen<WithId<T>>(speicherSchluessel) : undefined;
  if (gemerkt) {
    queueMicrotask(() => {
      if (!abgemeldet) cb([...gemerkt]);
    });
  }

  /** Wie lange das erste Bild unterwegs war — so lange hätte das Laden nach dem Aufbau gedauert. */
  const erstesBildAb = Date.now();
  let erstesBildDauer = 0;
  /** `true`, wenn das erste Bild ankam; `false`, wenn es scheiterte. */
  const erstesBild: Promise<boolean> = abfragen<T>(tabelle, companyId, abfrage, c)
    .then((zeilen) => {
      erstesBildDauer = Date.now() - erstesBildAb;
      if (abgemeldet || geladenSeitdem) return true;
      bestand.clear();
      for (const z of zeilen) bestand.set((z as unknown as { id: string }).id, z);
      bestandGilt = true;
      // Steht der Kanal schon, gilt es als Laden: was seither hereinkam, gleich mit — nicht erst ein Bild ohne.
      if (kanalBereit) {
        for (const n of puffer) anwendenAenderung(n);
        puffer.length = 0;
        bereit = true;
      }
      melden();
      return true;
    })
    .catch(() => false);

  /** Viele Meldungen kurz hintereinander: einmal zeichnen, nicht je Meldung. */
  let meldenGeplant: ReturnType<typeof setTimeout> | undefined;
  const baldMelden = () => {
    if (meldenGeplant) return;
    meldenGeplant = setTimeout(() => {
      meldenGeplant = undefined;
      if (!abgemeldet) melden();
    }, BUENDELN_MS);
  };

  const stoppKanal = kanalHalten({
    tabelle,
    filter: `company_id=eq.${companyId}`,
    beiAenderung: (n) => {
      const aenderung = {
        typ: n.eventType as string,
        neu: n.new as Record<string, unknown>,
        alt: n.old as Record<string, unknown>,
      };
      if (!bereit) { puffer.push(aenderung); return; }
      anwendenAenderung(aenderung);
      baldMelden();
    },
    beiBereit: () => {
      const ersterAufbau = !kanalBereit;
      kanalBereit = true;
      const bereitUm = Date.now();
      if (ersterAufbau) {
        void erstesBild.then((angekommen) => {
          if (abgemeldet) return;
          if (!angekommen || geladenSeitdem) {
            if (!geladenSeitdem) void abgleichen().then(() => { nachfassen = setTimeout(() => { void abgleichen(); }, NACHFASSEN_MS); });
            return;
          }
          // Was seit dem Aufbau hereinkam, auf das erste Bild — wie nach `laden`.
          const warteten = puffer.length > 0;
          for (const n of puffer) anwendenAenderung(n);
          puffer.length = 0;
          bereit = true;
          if (warteten) melden();
          /*
            DAS NACHFASSEN ZUR SELBEN ZEIT WIE BISHER: Aufbau + Dauer eines
            Ladens + NACHFASSEN_MS. Gleich nach dem Aufbau angesetzt, käme es um
            diese Dauer früher — unter Last früher, als der Server zu hören
            beginnt (so in der Prüfung gegen die lokale Datenbank gesehen),
            und eine Meldung aus dieser Zeit holte niemand mehr nach.
          */
          const faellig = bereitUm + erstesBildDauer + NACHFASSEN_MS;
          nachfassen = setTimeout(() => { void abgleichen(); }, Math.max(0, faellig - Date.now()));
        });
        return;
      }
      // Nach einem Abriss genügt der Abgleich mit dem Bestand, der noch dasteht.
      void abgleichen().then(() => {
        // Das Nachfassen. Siehe Punkt 4 im Kopf dieser Funktion.
        nachfassen = setTimeout(() => { void abgleichen(); }, NACHFASSEN_MS);
      });
    },
    beiEigener: () => eigenPlanen(),
    client: c,
  });

  /*
    NACH EIGENEM SCHREIBEN GLEICH ABGLEICHEN (E99, `eigeneAenderung.ts`):
    ohne auf die Meldung des Kanals zu warten, die ausbleiben kann. Mehrere
    Schreibvorgänge kurz hintereinander gleichen einmal ab; läuft schon ein
    Abgleich, folgt einer danach (`abgleichen`) — sonst fehlte, was
    währenddessen geschrieben wurde. Steht noch kein Bestand (das erste Bild ist
    unterwegs), wird nach ihm abgeglichen: es könnte vor dem Schreiben
    geholt sein.
  */
  let eigenGeplant: ReturnType<typeof setTimeout> | undefined;
  const eigenAbgleichen = () => {
    // Nach dem ersten Bild, auch wenn es scheiterte: dann lädt der Abgleich ganz.
    void erstesBild.then(() => { if (!abgemeldet) void abgleichen(); });
  };
  const eigenPlanen = () => {
    if (abgemeldet || eigenGeplant) return;
    eigenGeplant = setTimeout(() => { eigenGeplant = undefined; eigenAbgleichen(); }, BUENDELN_MS);
  };

  return () => {
    abgemeldet = true;
    if (nachfassen) clearTimeout(nachfassen);
    if (meldenGeplant) clearTimeout(meldenGeplant);
    if (wiederholung) clearTimeout(wiederholung);
    if (eigenGeplant) clearTimeout(eigenGeplant);
    stoppKanal();
  };
}
