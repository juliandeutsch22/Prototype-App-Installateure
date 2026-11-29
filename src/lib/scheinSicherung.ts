/**
 * HANDWERKSSCHEINE, DIE NICHT ANGEKOMMEN SIND — gesichert auf dem Gerät
 * (Durchsicht 23.11.2026, P-1).
 *
 * Lehnte der Server einen vorgemerkten Schein endgültig ab — der Entwurf war
 * inzwischen im Büro verworfen, der Kunde zusammengeführt, die Rolle
 * gewechselt —, räumte das Ausgangsfach alle Vorgänge des Scheins weg:
 * Zeiten, Material, Notiz und BEIDE UNTERSCHRIFTEN. Die Unterschrift des
 * Kunden gibt es nur einmal. Die Meldung „bitte unter Handwerksscheine
 * nachsehen“ verschwand mit dem Schließen der App, und dort stand nichts.
 *
 * Jetzt werden die aufgegebenen Vorgänge hier abgelegt, BEVOR das Fach sie
 * räumt (`Sicherung` in `sync/ausgangsfach.ts`): die rohen Vorgänge, wie sie
 * im Fach lagen, samt Grund und Zeitpunkt. Daraus setzt die Scheinliste den
 * Abschnitt „Nicht angekommen“ zusammen (ansehen, als PDF ausgeben, „Entwurf
 * wieder aufnehmen“ unter der alten Kennung).
 *
 * WARUM DIE ROHEN VORGÄNGE. `vorgemerkteScheine` setzt Kopf, Zeiten,
 * Material und Fotos zusammen, von den Unterschriften aber nur
 * `unterschrieben = true` (Prüfbericht 3, 3.2). Die Bilder stehen nur im
 * Vorgang `schein_unterschreiben` — darauf stützt sich `unterschriftenAus`.
 * Auch ein einzelnes Unterschreiben ohne Kopf (späte Ablehnung,
 * `begrenzt`) lässt sich so sichern.
 *
 * WARUM IndexedDB. Zwei Unterschriftsbilder sind zu groß für `localStorage`
 * — und genau dort, wo die Vorgänge schon lagen (das Fach ist IndexedDB),
 * soll auch ihre Sicherung liegen. Eine eigene Datenbank neben dem Fach: die
 * Fassung des Fachs bleibt unberührt.
 *
 * DIESELBE SCHUTZREGEL WIE DAS FACH: je Konto (Schlüssel und Lesen nach
 * `uid`), beim Abmelden fragt die App nach (`Layout`). Wie lange ein
 * gesicherter Schein liegen darf, fragt K-6 die Kanzlei; bis dahin bleibt er,
 * bis der Monteur ihn wieder aufnimmt oder vom Gerät löscht.
 */
import type { Sendung, Vormerkung } from '@/lib/sync/ausgangsfach';
import { SCHEIN_TABELLE, vorgemerkteScheine, type VorgemerkterSchein } from '@/features/worksheets/vorgemerkt';
import type { WorkSheet, WorkSheetUnterschrift } from '@/types';
import type { WithId } from '@/lib/db/core';

export interface GesicherterSchein {
  /** `uid|kennung` — je Konto und Schein genau ein Eintrag. */
  schluessel: string;
  /** Die Kennung des Scheins, wie im Fach (vom Gerät vergeben). */
  kennung: string;
  /** Wem er gehört. Leer nur bei Vorgängen aus der Zeit vor P1-05. */
  uid: string;
  /** Der Grund des Servers — oder des Fachs nach fünf unklaren Antworten. */
  grund: string;
  gesichertAm: number;
  /** Die Vorgänge, wie sie im Fach lagen — in ihrer Reihenfolge. */
  vorgaenge: Vormerkung[];
}

/** Ereignis, wenn sich die gesicherten Scheine ändern — Liste und Abmelden sehen nach. */
export const SCHEIN_GESICHERT = 'senklot:scheingesichert';

const DATENBANK = 'installateur-scheinsicherung';
const SPEICHER = 'scheine';
const FASSUNG = 1;

function verfuegbar(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function oeffnen(): Promise<IDBDatabase> {
  return new Promise((gelingt, scheitert) => {
    const anfrage = indexedDB.open(DATENBANK, FASSUNG);
    anfrage.onupgradeneeded = () => {
      const db = anfrage.result;
      if (!db.objectStoreNames.contains(SPEICHER)) db.createObjectStore(SPEICHER, { keyPath: 'schluessel' });
    };
    anfrage.onsuccess = () => gelingt(anfrage.result);
    anfrage.onerror = () => scheitert(anfrage.error ?? new Error('IndexedDB nicht erreichbar'));
  });
}

function alsVersprechen<T>(anfrage: IDBRequest<T>): Promise<T> {
  return new Promise((gelingt, scheitert) => {
    anfrage.onsuccess = () => gelingt(anfrage.result);
    anfrage.onerror = () => scheitert(anfrage.error ?? new Error('IndexedDB-Vorgang gescheitert'));
  });
}

/** Erst `oncomplete` heißt „liegt auf der Platte“ — davor wäre „gesichert“ eine Behauptung. */
function abgeschlossen(tx: IDBTransaction): Promise<void> {
  return new Promise((gelingt, scheitert) => {
    tx.oncomplete = () => gelingt();
    tx.onerror = () => scheitert(tx.error ?? new Error('IndexedDB-Transaktion gescheitert'));
    tx.onabort = () => scheitert(tx.error ?? new Error('IndexedDB-Transaktion abgebrochen'));
  });
}

function melden(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SCHEIN_GESICHERT));
}

const schluesselFuer = (uid: string, kennung: string) => `${uid}|${kennung}`;

/**
 * Die aufgegebenen Vorgänge eines Scheins sichern.
 *
 * `true`: liegt auf dem Gerät. `false`: es gibt hier gar kein IndexedDB
 * (dann gibt es auch kein Fach — nur in Prüfungen ohne Browser). `'behalten'`:
 * das Ablegen ist gescheitert (voller Speicher) — das Fach behält den
 * Vorgang, statt ihn zu verlieren.
 *
 * Liegt für denselben Schein schon eine Sicherung, kommen die neuen Vorgänge
 * dazu: so bleibt der Inhalt eines früher aufgegebenen Speicherns erhalten,
 * wenn später nur noch das Unterschreiben scheitert.
 */
export async function scheinSichern(vorgaenge: readonly Sendung[], grund: string): Promise<boolean | 'behalten'> {
  const eigene = vorgaenge.filter((v) => v.tabelle === SCHEIN_TABELLE);
  const erster = eigene[0];
  if (!erster) return false;
  if (!verfuegbar()) return false;
  const uid = erster.uid ?? '';
  const kennung = erster.zeile;
  try {
    const db = await oeffnen();
    try {
      const tx = db.transaction(SPEICHER, 'readwrite');
      const speicher = tx.objectStore(SPEICHER);
      const fertig = abgeschlossen(tx);
      // Scheitert schon das Lesen, darf das Ende der Transaktion nicht unbeobachtet scheitern.
      fertig.catch(() => undefined);
      const bisher = await alsVersprechen(speicher.get(schluesselFuer(uid, kennung)) as IDBRequest<GesicherterSchein | undefined>);
      // Die Folge vergibt das Fach fortlaufend; ohne sie (nur in Prüfungen) zählt die Reihenfolge der Übergabe.
      const neu = eigene.map((v, i) => ({ ...v, folge: (v as Partial<Vormerkung>).folge ?? Date.now() + i }) as Vormerkung);
      const alle = [...(bisher?.vorgaenge ?? []), ...neu]
        .filter((v, i, liste) => liste.findIndex((x) => x.folge === v.folge) === i)
        .sort((a, b) => a.folge - b.folge);
      const eintrag: GesicherterSchein = {
        schluessel: schluesselFuer(uid, kennung), kennung, uid, grund, gesichertAm: Date.now(), vorgaenge: alle,
      };
      speicher.put(eintrag);
      await fertig;
    } finally {
      db.close();
    }
  } catch {
    return 'behalten';
  }
  melden();
  return true;
}

async function alleLesen(): Promise<GesicherterSchein[]> {
  if (!verfuegbar()) return [];
  const db = await oeffnen();
  try {
    const tx = db.transaction(SPEICHER, 'readonly');
    return await alsVersprechen(tx.objectStore(SPEICHER).getAll() as IDBRequest<GesicherterSchein[]>);
  } finally {
    db.close();
  }
}

/** Gehört die Sicherung diesem Konto? Ohne Konto (Vorgänge von vor P1-05) gehört sie jedem — wie im Fach. */
const gehoertKonto = (g: GesicherterSchein, uid: string) => !g.uid || g.uid === uid;

/** Die gesicherten Scheine dieses Kontos — der zuletzt gesicherte zuerst. */
export async function gesicherteScheine(uid: string): Promise<GesicherterSchein[]> {
  return (await alleLesen()).filter((g) => gehoertKonto(g, uid)).sort((a, b) => b.gesichertAm - a.gesichertAm);
}

export async function gesicherterSchein(uid: string, kennung: string): Promise<GesicherterSchein | undefined> {
  return (await gesicherteScheine(uid)).find((g) => g.kennung === kennung);
}

/** Für die Nachfrage beim Abmelden. */
export async function gesichertAnzahl(uid: string): Promise<number> {
  return (await gesicherteScheine(uid)).length;
}

/** Vom Gerät nehmen — nach dem Wiederaufnehmen oder auf ausdrücklichen Wunsch. */
export async function gesichertEntfernen(g: Pick<GesicherterSchein, 'schluessel'>): Promise<void> {
  if (!verfuegbar()) return;
  const db = await oeffnen();
  try {
    const tx = db.transaction(SPEICHER, 'readwrite');
    tx.objectStore(SPEICHER).delete(g.schluessel);
    await abgeschlossen(tx);
  } finally {
    db.close();
  }
  melden();
}

/** Der Inhalt, wie ihn die Vorgänge tragen — Kopf, Zeiten, Material, Fotos. */
export function inhaltAus(g: GesicherterSchein): VorgemerkterSchein | undefined {
  return vorgemerkteScheine(g.vorgaenge).find((s) => s.id === g.kennung);
}

/** Die Unterschriften samt Bild — nur im Vorgang `schein_unterschreiben` (der letzte zählt). */
export function unterschriftenAus(g: GesicherterSchein): { monteur?: WorkSheetUnterschrift; kunde?: WorkSheetUnterschrift } {
  let u: { monteur?: WorkSheetUnterschrift; kunde?: WorkSheetUnterschrift } = {};
  for (const v of g.vorgaenge) {
    const { funktion, parameter } = v.daten as { funktion?: string; parameter?: Record<string, unknown> };
    if (v.art !== 'aufruf' || funktion !== 'schein_unterschreiben' || !parameter) continue;
    u = {
      monteur: parameter.p_monteur as WorkSheetUnterschrift | undefined,
      kunde: parameter.p_kunde as WorkSheetUnterschrift | undefined,
    };
  }
  return u;
}

/**
 * Der Schein, wie ihn das Gerät zuletzt kannte: der Stand vom Server (wo es
 * ihn gibt), darüber Kopf, Zeiten, Material und Fotos aus den gesicherten
 * Vorgängen, dazu die Unterschriften vor Ort. Ohne Kopf vom Gerät UND ohne
 * Server gibt es nichts zu drucken.
 */
export function alsSchein(g: GesicherterSchein, server?: WithId<WorkSheet>): WithId<WorkSheet> | undefined {
  const inhalt = inhaltAus(g);
  if (!server && !inhalt?.kopf) return undefined;
  const u = unterschriftenAus(g);
  const basis = (server ?? { id: g.kennung, zeiten: [], material: [] }) as WithId<WorkSheet>;
  return {
    ...basis,
    ...inhalt?.kopf,
    id: g.kennung,
    status: u.monteur || u.kunde ? 'Unterschrieben' : 'Entwurf',
    zeiten: inhalt?.zeiten ?? basis.zeiten ?? [],
    material: inhalt?.material ?? basis.material ?? [],
    ...(inhalt?.fotos ? { fotos: inhalt.fotos } : {}),
    unterschriften: u.monteur || u.kunde ? u : basis.unterschriften,
    // Eine Prüfsumme hat der Server für diesen Stand nie gerechnet.
    inhaltHash: undefined,
  } as WithId<WorkSheet>;
}
