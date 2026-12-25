/**
 * Die Brücke zwischen der Datenschicht und dem Ausgangsfach.
 *
 * WAS HIER FEHLTE — und es ist die Bedingung, unter der dieser ganze Umzug
 * beschlossen wurde: „der Schreibweg ohne Empfang wird zuerst gebaut und
 * bewiesen." Gebaut wurde er (`lib/sync/ausgangsfach.ts`), bewiesen auch
 * (`tests/supabase/durchstich0.test.ts`, gegen die echte Datenbank). Nur
 * ANGESCHLOSSEN war er an keiner einzigen Stelle.
 *
 * Solange das so war, sagte die App dem Monteur im Keller:
 *
 *   „Änderung übernommen — ohne Verbindung gespeichert, wird automatisch
 *    gesendet."
 *
 * Unter Firestore stimmte dieser Satz: das SDK legte den Vorgang lokal ab und
 * sendete ihn nach. Unter Postgres stimmte davon nichts. Der Aufruf scheiterte,
 * die Buchung war weg, und auf dem Bildschirm stand eine Zusage, die niemand
 * hielt. Eine falsche Bestätigung ist schlimmer als eine ehrliche
 * Fehlermeldung — und eine verlorene Arbeitsstunde merkt man erst am
 * Monatsende, wenn niemand mehr weiss, welcher Tag es war.
 *
 * WARUM NICHT JEDER SCHREIBVORGANG: nachsenden lässt sich nur, was ohne den
 * Server entschieden werden kann. Eine Datenbankfunktion, die Lagerstände
 * verrechnet oder eine Rechnungsnummer zieht, kann das nicht — sie braucht
 * den Stand von jetzt. Das ist keine Einschränkung dieser Datei, sondern die
 * Natur der Sache.
 *
 * SEIT E49 (05.11.2026) AUCH DER HANDWERKSSCHEIN. `schein_speichern` führt
 * zwar über mehrere Tabellen, hängt aber an nichts, was sich zwischen
 * Vormerken und Senden ändert: es schreibt den Entwurf unter der Kennung vom
 * Gerät so hin, wie er im Keller stand, und ein zweites Mal dasselbe.
 * `schein_unterschreiben` friert ihn ein; ein zweites Zustellen erkennt der
 * Sender. Dazu die Fotos im Speicher, unter ihrem Inhalts-Hash. Welche
 * Aufrufe und Eimer das sind, steht einzeln im Sender
 * (`AUFRUFE_OHNE_EMPFANG`, `EIMER_OHNE_EMPFANG`) — damit niemand die Liste
 * stillschweigend erweitert.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  schreiben, gehoert, type Auftrag, type Bericht, type Lager, type Vormerkung, type WriteOutcome,
} from '@/lib/sync/ausgangsfach';
import { lagerImBrowser, lagerVerfuegbar } from '@/lib/sync/lagerIndexedDB';
import { supabaseSender } from '@/lib/sync/supabaseSender';
import { nachsenden, FACH_GELEERT, beiVormerkungGesichert, zurueckholen } from '@/lib/sync/ausgangsfach';
import { zeitEntwurfAus, zeitEntwurfMerken } from '@/lib/zeitEntwuerfe';
import { scheinSichern } from '@/lib/scheinSicherung';
import { klaerfaelleHochladen } from './scheinKlaerfach';
import { SCHEIN_TABELLE } from '@/features/worksheets/vorgemerkt';
import { derClient } from './kern';
import { objektAlsZeile } from './felder';
import { eigeneAenderung } from '../eigeneAenderung';

/**
 * Das Lager wird EINMAL geöffnet und gemerkt.
 *
 * Zwei Verbindungen auf dieselbe IndexedDB-Datenbank sind nicht falsch, aber
 * jede kostet beim Öffnen — und der erste Schreibvorgang nach dem Start ist
 * genau der, bei dem der Monteur schon wartet.
 */
let gemerktesLager: Lager | null = null;

function lager(): Lager | null {
  // Ein eingereichtes Lager gilt, ohne nachzufragen: in der Prüfung gibt es
  // kein IndexedDB, und `lagerVerfuegbar()` würde es vor der Benutzung wieder
  // wegwerfen.
  if (gemerktesLager) return gemerktesLager;
  if (!lagerVerfuegbar()) return null;
  gemerktesLager = lagerImBrowser();
  return gemerktesLager;
}

/*
  EINE AUFGEGEBENE ZEITBUCHUNG WIRD ZUM ENTWURF (Z4). Hier angemeldet, in der
  Datenschicht, nicht in einer Ansicht: die Sicherung muss auch greifen, wenn
  gerade keine Seite mit Zeiten offen ist.

  EIN AUFGEGEBENER HANDWERKSSCHEIN WIRD GESICHERT (P-1, Durchsicht
  23.11.2026) — samt Unterschriften, in IndexedDB, bevor das Fach räumt.
  Nur nach einer Ablehnung des Servers (`endgueltig`): nach einem Fehler auf
  dem Gerät liegt der Vorgang womöglich noch im Fach, und eine Sicherung
  daneben stünde später als „nicht angekommen“ da, obwohl er ankam.
*/
beiVormerkungGesichert((vorgaenge, grund, endgueltig) => {
  const tabelle = vorgaenge[0]?.tabelle;
  if (tabelle === SCHEIN_TABELLE) {
    if (!endgueltig) return false;
    /*
      K-6: gleich danach ins Klärfach des Betriebs — erst nach dessen
      Bestätigung geht die Kopie vom Gerät (`klaerfaelleHochladen`).
    */
    return scheinSichern(vorgaenge, grund).then((r) => {
      if (r === true) void klaerfaelleHochladen(vorgaenge[0]?.uid ?? angemeldetesKonto).catch(() => undefined);
      return r;
    });
  }
  if (tabelle !== 'time_entries') return false;
  const e = zeitEntwurfAus(vorgaenge, grund, 'abgelehnt');
  return !!e && zeitEntwurfMerken(e);
});

/**
 * Eine wartende Zeitbuchung aus dem Fach holen — sie wird zum Entwurf (Z4).
 * `false`: es war nichts mehr da (inzwischen angekommen) oder kein Fach.
 */
export async function zeitbuchungZurueckholen(zeile: string): Promise<boolean> {
  const fach = lager();
  if (!fach) return false;
  const geholt = await zurueckholen(fach, 'time_entries', zeile);
  const e = zeitEntwurfAus(geholt, 'Nicht gesendet — vom Gerät zurückgeholt', 'zurueckgeholt');
  if (!e) return false;
  if (!zeitEntwurfMerken(e)) {
    // Ohne Ablage auf dem Gerät kein Zurückholen: dann wartet sie weiter im Fach, statt zu verschwinden.
    for (const v of geholt) {
      const { folge, ...rest } = v;
      void folge;
      await fach.ablegen(rest);
    }
    throw new Error('Auf diesem Gerät lässt sich kein Entwurf ablegen — die Buchung wartet weiter.');
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(FACH_GELEERT));
  return true;
}

/** Nur für Prüfungen: ein eigenes Lager unterschieben. */
export function lagerEinreichen(eigenes: Lager | null): void {
  gemerktesLager = eigenes;
}

/*
  WER GERADE ANGEMELDET IST (Prüflauf 25.09.2026, P1-05) — gesetzt von der
  Anmeldung, sobald sie ein Konto kennt.

  Nicht allein aus der Sitzung des Clients gelesen: die Zugangsmarke läuft
  nach einer Stunde ab, und ohne Netz lässt sie sich nicht erneuern — dann
  meldet `getSession` keine Sitzung, obwohl der Monteur ganz normal
  angemeldet ist und im Keller weiterbucht. Genau diese Vormerkungen
  bekämen sonst keinen Besitzer.
*/
let angemeldetesKonto: string | null = null;

export function ausgangsfachKonto(uid: string | null): void {
  angemeldetesKonto = uid;
}

/** Das Konto der Sitzung, mit der der Client gerade senden würde — oder null. */
async function sitzungsKonto(c: SupabaseClient): Promise<string | null> {
  try {
    const { data } = await c.auth.getSession();
    return data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Wem eine neue Vormerkung gehört. */
async function besitzer(c: SupabaseClient): Promise<string | undefined> {
  return angemeldetesKonto ?? (await sitzungsKonto(c)) ?? undefined;
}

/**
 * Ohne IndexedDB gibt es kein Vormerken — und dann auch kein Versprechen.
 *
 * Privates Fenster, gesperrter Speicher, ein sehr alter Browser: dann wird
 * geschrieben wie bisher, und ein Fehlschlag ist ein Fehlschlag. Das ist die
 * ehrliche Fassung; „wird nachgesendet" zu melden, wo nichts gelagert werden
 * kann, wäre dieselbe Lüge in neuen Kleidern.
 */
function ohneLager<T>(tun: () => Promise<T>): Promise<T> {
  return tun();
}

/**
 * Anlegen mit einer Kennung VOM GERÄT — bestätigt oder vorgemerkt.
 *
 * Die Kennung steht fest, bevor der Server sie bestätigt hat. Nur deshalb
 * darf derselbe Vorgang zweimal ankommen, ohne zweimal zu landen: der Sender
 * schreibt mit `upsert` auf ebendiese Kennung.
 */
export async function anlegenOhneEmpfang(
  tabelle: string,
  companyId: string,
  daten: Record<string, unknown>,
  client?: SupabaseClient,
  /** Steht die Kennung schon vorher fest (Zeile im Warenkorb), ist ein zweiter Anlauf dieselbe Zeile. */
  id: string = crypto.randomUUID(),
): Promise<{ id: string; stand: WriteOutcome }> {
  const zeile = { ...objektAlsZeile(tabelle, daten), company_id: companyId };
  const fach = lager();

  if (!fach) {
    await ohneLager(async () => {
      const c = derClient(client);
      // Wie der Sender: ein zweites Anlegen überschreibt nicht, was inzwischen daran geändert wurde.
      const { error } = await c.from(tabelle).upsert({ ...zeile, id }, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      eigeneAenderung(tabelle);
    });
    return { id, stand: 'confirmed' };
  }

  const c = derClient(client);
  const auftrag: Auftrag = { tabelle, art: 'anlegen', zeile: id, daten: zeile, uid: await besitzer(c) };
  const stand = await schreiben(auftrag, fach, supabaseSender(c));
  return { id, stand };
}

/** Ändern — bestätigt oder vorgemerkt. */
export async function aendernOhneEmpfang(
  tabelle: string,
  id: string,
  daten: Record<string, unknown>,
  client?: SupabaseClient,
): Promise<WriteOutcome> {
  const zeile = objektAlsZeile(tabelle, daten);
  const fach = lager();

  if (!fach) {
    await ohneLager(async () => {
      const c = derClient(client);
      const { error, count } = await c.from(tabelle).update(zeile, { count: 'exact' }).eq('id', id);
      if (error) throw new Error(error.message);
      if (count === 0) throw new Error('Kein Datensatz geändert — er fehlt oder darf nicht geändert werden.');
      eigeneAenderung(tabelle);
    });
    return 'confirmed';
  }

  const c = derClient(client);
  const auftrag: Auftrag = { tabelle, art: 'aendern', zeile: id, daten: zeile, uid: await besitzer(c) };
  return schreiben(auftrag, fach, supabaseSender(c));
}

/**
 * Einen Aufruf, ein Hochladen oder ein Entfernen schreiben — bestätigt oder
 * vorgemerkt (E49). Wirft nur, wenn der Vorgang WIRKLICH nicht angekommen
 * ist: abgelehnt, oder ohne Fach nicht durchgegangen.
 */
export async function vorgangOhneEmpfang(
  auftrag: Omit<Auftrag, 'uid'>,
  client?: SupabaseClient,
): Promise<WriteOutcome> {
  const c = derClient(client);
  const fach = lager();

  if (!fach) {
    const ergebnis = await supabaseSender(c)({ ...auftrag, versuche: 0, angelegt: Date.now() });
    if (ergebnis.art === 'ok') return 'confirmed';
    throw new Error(
      ergebnis.art === 'kein-netz'
        ? 'Keine Verbindung zum Server — bitte noch einmal versuchen, sobald wieder Netz da ist.'
        : ergebnis.grund,
    );
  }

  const stand = await schreiben({ ...auftrag, uid: await besitzer(c) }, fach, supabaseSender(c));
  /*
    GLEICH WEITERSENDEN, WAS NOCH LIEGT. Vorgemerkt heißt hier auch: ein
    früherer Vorgang desselben Scheins war noch unterwegs (langsames Netz),
    und dieser wartet hinter ihm. Ohne den Anstoß ginge er erst mit dem
    nächsten Zeitgeber hinaus, bis zu einer Minute später.
  */
  if (stand === 'queued') void nachsendenJetzt(client).catch(() => undefined);
  return stand;
}

/**
 * Nur ins Fach legen und das Senden anstoßen, ohne auf den Server zu warten —
 * für einen Vorgang, den schon ein früherer Seitenaufruf zugesagt hat. Lehnt
 * der Server ab, meldet es das Fach wie bei jeder Vormerkung.
 */
export async function vormerken(auftrag: Omit<Auftrag, 'uid'>, client?: SupabaseClient): Promise<void> {
  const fach = lager();
  if (!fach) { await vorgangOhneEmpfang(auftrag, client); return; }
  await fach.ablegen({ ...auftrag, uid: await besitzer(derClient(client)), versuche: 0, angelegt: Date.now() });
  void nachsendenJetzt(client).catch(() => undefined);
}

/** Was auf diesem Gerät für das angemeldete Konto noch wartet — für Anzeigen, nicht für Entscheidungen. */
export async function wartendeVorgaenge(client?: SupabaseClient): Promise<Vormerkung[]> {
  const fach = lager();
  if (!fach) return [];
  const uid = angemeldetesKonto ?? (await sitzungsKonto(derClient(client)));
  const alle = await fach.alle();
  return uid ? alle.filter((v) => gehoert(v, uid)) : alle.filter((v) => !v.uid);
}

/** Der gerade laufende Nachsendelauf, falls einer läuft. */
let laufend: Promise<Bericht> | null = null;
/** Während eines Laufs kam ein weiterer Anstoß. */
let nochmal = false;

/**
 * Was noch im Fach liegt, jetzt nachsenden.
 *
 * Gibt zurück, wie viele Vorgänge durchgingen — der Aufrufer entscheidet, ob
 * er das zeigt. Ohne Lager gibt es nichts nachzusenden, und das ist kein
 * Fehler.
 */
export async function nachsendenJetzt(client?: SupabaseClient): Promise<Bericht> {
  /*
    EIN LAUF ZUR ZEIT. Zeitgeber, `online` und die Rückkehr zur App können
    zusammenfallen; zwei Läufe über dasselbe Fach schickten dieselbe
    Vormerkung doppelt und räumten sie doppelt weg.
  */
  if (laufend) {
    /*
      DER ANSTOSS GEHT NICHT VERLOREN (E90, C4). Ein Lauf, der im Funkloch
      begann, scheitert manchmal erst, wenn das Netz schon wieder da ist —
      das `online` dazwischen fand ihn noch unterwegs. Ohne Nachlauf lag
      der Vorgang dann bis zum nächsten Zeitgeber im Gerät, eine Minute.
    */
    nochmal = true;
    return laufend;
  }
  laufend = (async () => {
    let bericht: Bericht;
    do {
      nochmal = false;
      try {
        bericht = await einLauf(client);
      } finally {
        if (typeof window !== 'undefined') window.dispatchEvent(new Event(FACH_GELEERT));
      }
      // Nur wenn noch etwas liegt: ein leeres Fach braucht keinen zweiten Blick.
    } while (nochmal && bericht.offen > 0);
    return bericht;
  })();
  try {
    return await laufend;
  } finally {
    laufend = null;
  }
}


async function einLauf(client?: SupabaseClient): Promise<Bericht> {
  const fach = lager();
  if (!fach) return { gesendet: 0, abgelehnt: 0, offen: 0 };
  const c = derClient(client);
  /*
    NUR MIT EINER GÜLTIGEN SITZUNG, und nur deren eigene Vormerkungen
    (Prüflauf 25.09.2026, P1-05). Ohne Sitzung ging der Aufruf als „anon"
    hinaus, mit der eines Kollegen unter dessen Namen — beide lehnt der
    Zeilenschutz ab, und das Fach warf die Buchung als endgültig verloren
    weg. Jetzt bleibt sie liegen, bis ihr Besitzer wieder angemeldet ist.
  */
  const konto = await sitzungsKonto(c);
  const bericht = await nachsenden(fach, supabaseSender(c), konto);
  /*
    K-6: was noch gesichert auf dem Gerät liegt (abgelehnt, als kein Netz da
    war), geht mit derselben Sitzung ins Klärfach.
  */
  void klaerfaelleHochladen(konto, client).catch(() => undefined);
  return bericht;
}

/**
 * Wie viele Vorgänge warten? Für die Anzeige, nicht für Entscheidungen.
 *
 * Mit einem Konto: nur die, die mit dessen Sitzung hinausgehen — seine
 * eigenen und die ohne Besitzer. Für die Warnung beim Abmelden.
 */
export async function offeneVormerkungen(uid?: string): Promise<number> {
  const fach = lager();
  if (!fach) return 0;
  const alle = await fach.alle();
  return uid ? alle.filter((v) => gehoert(v, uid)).length : alle.length;
}
