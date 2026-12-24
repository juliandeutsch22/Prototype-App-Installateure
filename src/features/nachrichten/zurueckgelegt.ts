/**
 * EINE ABGELEHNTE, VORGEMERKTE NACHRICHT KOMMT ZURÜCK INS EINGABEFELD
 * (Durchsicht 23.11.2026, S-5).
 *
 * Lehnte der Server eine ohne Netz vorgemerkte Nachricht ab (das Gespräch
 * ist inzwischen geschlossen, das Konto aus der Runde genommen), war ihr Text
 * weg; die Meldung sagte nur „bitte neu schreiben“. Das Gespräch hielt den
 * Text bisher nur im Zustand der Ansicht. Jetzt legt die Meldung
 * (`VerloreneBuchung`) ihn hier ab — ein kleiner Merker je Konto und Gespräch
 * —, und das Gespräch holt ihn beim Öffnen ins Eingabefeld. Kein Entwurf wie
 * beim Schein (P-1): nur der Text, einmal.
 *
 * Beim Abmelden geht der Merker mit (`lib/speicher.ts`): eine Nachricht
 * gehört ihrem Konto.
 */

export const NACHRICHT_MERKER = 'senklot.nachrichtZurueck.';
/** Ereignis, wenn ein Text zurückgelegt wurde — ein offenes Gespräch holt ihn sofort. */
export const NACHRICHT_ZURUECKGELEGT = 'senklot:nachrichtzurueck';

const schluessel = (uid: string, kanal: string) => `${NACHRICHT_MERKER}${uid}.${kanal}`;

/** Den Text eines abgelehnten Sendens zurücklegen. Mehrere hängen sich aneinander. */
export function nachrichtZuruecklegen(uid: string, kanal: string, text: string): boolean {
  if (!text.trim()) return false;
  try {
    const bisher = localStorage.getItem(schluessel(uid, kanal));
    localStorage.setItem(schluessel(uid, kanal), bisher ? `${bisher}\n\n${text}` : text);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(NACHRICHT_ZURUECKGELEGT));
    return true;
  } catch {
    return false;
  }
}

/**
 * Nur ansehen, der Merker bleibt: ein geschlossenes Gespräch hat kein
 * Eingabefeld, in das der Text könnte (Durchsicht Dezember 2026).
 */
export function liegendeNachricht(uid: string, kanal: string): string {
  try {
    return localStorage.getItem(schluessel(uid, kanal)) ?? '';
  } catch {
    return '';
  }
}

/** Den zurückgelegten Text holen — und den Merker dabei räumen. */
export function zurueckgelegteNachricht(uid: string, kanal: string): string | null {
  try {
    const text = localStorage.getItem(schluessel(uid, kanal));
    if (text !== null) localStorage.removeItem(schluessel(uid, kanal));
    return text;
  } catch {
    return null;
  }
}

/*
  DIE ANHÄNGE GEHEN MIT (S-5, Nachzug 29.11.2026). Bisher kam nur der Text
  zurück, die Meldung sagte „Anhänge bitte neu anhängen“ — ein Foto vom
  Schaden, das nur im Moment entstand, war damit weg. Jetzt liegt jeder
  Anhang hier, bis das Gespräch ihn ins Eingabefeld holt; „Senden“ schickt
  ihn dann wieder mit. Zwei Fälle:

    AUF DEM GERÄT — lehnte der Server schon das Hochladen ab, liegen die Bytes
    im abgelehnten Vorgang. Sie kommen hierher (IndexedDB: localStorage fasst
    keine Fotos).

    SCHON HOCHGELADEN — lehnte er erst die Nachricht ab (meist: das Gespräch
    ist inzwischen geschlossen), liegt die Datei im Speicher des Betriebs, auf
    dem Gerät nicht mehr. Wiederverwendbar ist sie: lesen darf sie ihr
    Hochlader, solange er in das Gespräch schreiben darf
    (`app.nachrichten_datei_schreibbar`) — also genau dann, wenn auch das
    Senden wieder ginge. Hier liegt der Verweis; das Gespräch holt die Datei,
    sobald es geht. GRENZE (Datenschutz): verwaiste Dateien räumt der
    Nachtlauf nach sieben Tagen (`nachrichten-aufraeumen`) — danach gibt es
    sie nicht mehr; das Gespräch sagt das.

  Beim Abmelden geht alles mit, wie der Text (`lib/speicher.ts`).
*/

export const ANHAENGE_DATENBANK = 'senklot-nachricht-anhaenge';
const ANHAENGE_SPEICHER = 'anhaenge';

type AnhangKern = Omit<ZurueckgelegterAnhang, 'schluessel' | 'uid' | 'kanal' | 'abgelegtAm'>;

/** Ein Anhang einer abgelehnten Nachricht — mit Bytes oder als Verweis auf die hochgeladene Datei. */
export interface ZurueckgelegterAnhang {
  schluessel: string;
  uid: string;
  kanal: string;
  /** Die Kennung der abgelehnten Nachricht — unter ihr liegt eine hochgeladene Datei. */
  nachricht: string;
  id: string;
  name: string;
  /** Lag er noch auf dem Gerät: die Bytes, wie sie hochgeladen werden sollten (schon verkleinert, L4). */
  inhalt?: ArrayBuffer;
  inhaltsart?: string;
  vorschau?: { id: string; inhalt: ArrayBuffer; inhaltsart: string };
  /** Schon hochgeladen: wo er liegt. Ohne Angabe (Vorgänge von vor dem 30.11.2026) folgt der Ort aus Gespräch und Kennung. */
  hochgeladen?: { eimer?: string; pfad?: string; vorschauPfad?: string };
  abgelegtAm: number;
}

type Roh = { art?: string; zeile?: string; daten: Record<string, unknown> };

/**
 * Welche Anhänge die abgelehnten Vorgänge einer Nachricht tragen — und wie
 * viele sich nicht zurückholen lassen (ein Hochladen ohne Bytes und ohne
 * Eintrag in der Nachricht; kommt praktisch nicht vor, wird aber nicht
 * verschwiegen).
 */
export function anhaengeAusVorgaengen(vorgaenge: readonly Roh[]): { anhaenge: AnhangKern[]; verloren: number } {
  const aufruf = vorgaenge.find((v) => v.art === 'aufruf' && v.daten.funktion === 'nachricht_senden');
  const nachricht = aufruf?.zeile ?? vorgaenge.find((v) => v.zeile)?.zeile ?? '';
  const parameter = (aufruf?.daten.parameter ?? {}) as { p_anhaenge?: { id?: string; name?: string; vorschau?: string }[] };
  const orte = new Map(((aufruf?.daten.anhaenge ?? []) as { id?: string; eimer?: string; pfad?: string; vorschauPfad?: string }[])
    .filter((a) => a.id).map((a) => [a.id as string, a]));

  type Bytes = { inhalt: ArrayBuffer; inhaltsart: string; name?: string; vorschauVon?: string };
  const bytes = new Map<string, Bytes>();
  const ohneBytes = new Set<string>();
  for (const v of vorgaenge) {
    if (v.art !== 'hochladen') continue;
    const d = v.daten as { pfad?: string; inhalt?: unknown; inhaltsart?: string; name?: string; vorschauVon?: string };
    const id = typeof d.pfad === 'string' ? d.pfad.split('/').pop() ?? '' : '';
    if (!id) continue;
    // Nicht `instanceof`: aus IndexedDB oder einem anderen Fenster kommt ein ArrayBuffer eines anderen Realms.
    if (Object.prototype.toString.call(d.inhalt) === '[object ArrayBuffer]') {
      bytes.set(id, { inhalt: d.inhalt as ArrayBuffer, inhaltsart: d.inhaltsart || 'application/octet-stream', name: d.name, vorschauVon: d.vorschauVon });
    } else if (!d.vorschauVon) {
      ohneBytes.add(id);
    }
  }
  const vorschauFuer = (id: string, vorschauId?: string) => {
    const vid = vorschauId ?? [...bytes.entries()].find(([, b]) => b.vorschauVon === id)?.[0];
    const b = vid ? bytes.get(vid) : undefined;
    return b && vid ? { id: vid, inhalt: b.inhalt, inhaltsart: b.inhaltsart } : undefined;
  };

  const anhaenge: AnhangKern[] = [];
  const erledigt = new Set<string>();
  for (const a of parameter.p_anhaenge ?? []) {
    if (!a.id) continue;
    erledigt.add(a.id);
    const b = bytes.get(a.id);
    const name = a.name ?? b?.name ?? 'Anhang';
    if (b) {
      const vorschau = vorschauFuer(a.id, a.vorschau);
      anhaenge.push({ nachricht, id: a.id, name, inhalt: b.inhalt, inhaltsart: b.inhaltsart, ...(vorschau ? { vorschau } : {}) });
    } else {
      const ort = orte.get(a.id);
      anhaenge.push({
        nachricht, id: a.id, name,
        hochgeladen: {
          ...(ort?.eimer ? { eimer: ort.eimer } : {}),
          ...(ort?.pfad ? { pfad: ort.pfad } : {}),
          ...(ort?.vorschauPfad ? { vorschauPfad: ort.vorschauPfad } : {}),
        },
      });
    }
  }
  // Ohne Aufruf in den Vorgängen (sollte nicht sein): wenigstens, was an Bytes da ist.
  for (const [id, b] of bytes) {
    if (erledigt.has(id) || b.vorschauVon) continue;
    erledigt.add(id);
    const vorschau = vorschauFuer(id);
    anhaenge.push({ nachricht, id, name: b.name ?? 'Anhang', inhalt: b.inhalt, inhaltsart: b.inhaltsart, ...(vorschau ? { vorschau } : {}) });
  }
  const verloren = [...ohneBytes].filter((id) => !erledigt.has(id)).length;
  return { anhaenge, verloren };
}

function anhaengeVerfuegbar(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function anhaengeOeffnen(): Promise<IDBDatabase> {
  return new Promise((gelingt, scheitert) => {
    const anfrage = indexedDB.open(ANHAENGE_DATENBANK, 1);
    anfrage.onupgradeneeded = () => {
      if (!anfrage.result.objectStoreNames.contains(ANHAENGE_SPEICHER)) {
        anfrage.result.createObjectStore(ANHAENGE_SPEICHER, { keyPath: 'schluessel' });
      }
    };
    anfrage.onsuccess = () => gelingt(anfrage.result);
    anfrage.onerror = () => scheitert(anfrage.error ?? new Error('IndexedDB nicht erreichbar'));
  });
}

async function imSpeicher<T>(art: IDBTransactionMode, tun: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await anhaengeOeffnen();
  try {
    const tx = db.transaction(ANHAENGE_SPEICHER, art);
    const fertig = new Promise<void>((gelingt, scheitert) => {
      // Erst `oncomplete` heißt „liegt auf der Platte“.
      tx.oncomplete = () => gelingt();
      tx.onerror = () => scheitert(tx.error ?? new Error('IndexedDB-Transaktion gescheitert'));
      tx.onabort = () => scheitert(tx.error ?? new Error('IndexedDB-Transaktion abgebrochen'));
    });
    const anfrage = tun(tx.objectStore(ANHAENGE_SPEICHER));
    await fertig;
    return anfrage ? anfrage.result : undefined;
  } finally {
    db.close();
  }
}

/** Die Anhänge einer abgelehnten Nachricht zurücklegen. Wirft, wenn das Gerät sie nicht halten kann. */
export async function anhaengeZuruecklegen(uid: string, kanal: string, anhaenge: readonly AnhangKern[]): Promise<void> {
  if (anhaenge.length === 0) return;
  if (!anhaengeVerfuegbar()) throw new Error('Dieses Gerät kann keine Anhänge zwischenspeichern.');
  const jetzt = Date.now();
  await imSpeicher('readwrite', (s) => {
    for (const a of anhaenge) s.put({ ...a, uid, kanal, schluessel: `${uid}|${kanal}|${a.nachricht}|${a.id}`, abgelegtAm: jetzt });
  });
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NACHRICHT_ZURUECKGELEGT));
}

/** Was für dieses Gespräch zurückliegt — in der Reihenfolge, in der es abgelegt wurde. */
export async function zurueckgelegteAnhaenge(uid: string, kanal: string): Promise<ZurueckgelegterAnhang[]> {
  if (!anhaengeVerfuegbar()) return [];
  const alle = (await imSpeicher('readonly', (s) => s.getAll() as IDBRequest<ZurueckgelegterAnhang[]>)) ?? [];
  return alle.filter((a) => a.uid === uid && a.kanal === kanal).sort((a, b) => a.abgelegtAm - b.abgelegtAm);
}

/** Ein Anhang ist im Eingabefeld angekommen (oder wurde bewusst verworfen) — der Merker geht. */
export async function anhangZurueckgenommen(schluessel: string): Promise<void> {
  if (!anhaengeVerfuegbar()) return;
  await imSpeicher('readwrite', (s) => { s.delete(schluessel); });
}

/** Beim Abmelden: alles weg — Anhänge gehören ihrem Konto. */
export function zurueckgelegteAnhaengeLoeschen(): void {
  try {
    if (anhaengeVerfuegbar()) indexedDB.deleteDatabase(ANHAENGE_DATENBANK);
  } catch {
    /* die Abmeldung hängt nicht daran */
  }
}
