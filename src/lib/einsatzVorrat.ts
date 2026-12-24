/**
 * DIE EIGENEN EINSÄTZE VON HEUTE UND VOM NÄCHSTEN ARBEITSTAG — am Gerät, für
 * die Arbeit ohne Netz (Durchsicht 23.11.2026, P-8; Maßnahmen aus K-6).
 *
 * WARUM. Wer die App im Keller neu öffnete, sah weder seinen Einsatz noch
 * Adresse und Nummer des Kunden, und ein Schein ließ sich nicht beginnen: die
 * Baustelle kam nur vom Server.
 *
 * WAS HIER LIEGT, IST ABGEZÄHLT (`Gemerkt`): Baustellennummer, Kunde samt
 * Kennung, Adresse, Ansprechpartner mit Telefon, Abrechnungsart, Notiz und
 * Rüstliste, dazu Uhrzeit und Helfer des eigenen Einsatzes. KEINE Preise,
 * keine Kundenhistorie, keine fremden Einsätze, keine Namen von Kollegen.
 * Jedes Feld wird einzeln übernommen — ein neues Feld an der Baustelle kommt
 * so nie von selbst mit. Die Kundenkennung steht nicht in der Liste von K-6;
 * ohne sie käme ein ohne Netz begonnener Schein ohne Bezug zum Kunden an.
 *
 * WIE LANGE. Beim Start geht, was älter als heute ist; beim Abmelden, beim
 * Wechsel des Kontos und mit dem Ende der Rolle Monteur geht alles
 * (`AuthContext`, `einsatzVorratLaden`). Jedes Laden mit Netz ersetzt den
 * ganzen Bestand, also liegt nie mehr als ein Konto darin.
 *
 * NICHT EIGENS VERSCHLÜSSELT: ein Schlüssel im selben Browser schützte nicht
 * mehr als das Gerät selbst, und ohne ihn ginge es nach dem Neuladen ohne
 * Netz nicht. Es gilt die Verschlüsselung des Geräts — deshalb steht die
 * Bildschirmsperre im Handbuch.
 *
 * WAS OHNE INDEXEDDB PASSIERT (privates Fenster) oder wenn hier etwas
 * scheitert: nichts. Die App verhält sich dann wie vor dem Vorrat.
 */
import type { Assignment, EinsatzMaterial, Project, Role, RuestPosition } from '@/types';
import type { WithId } from '@/lib/db/core';
import { meinNaechsterArbeitstag } from '@/lib/db/assignments';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { listEinsatzMaterialForDate } from '@/lib/db/einsatzMaterial';
import { meineAbwesenheit } from '@/lib/db/vacations';
import { ganztagsWeg } from '@/features/assignments/besetzung';
import { uhrzeit } from '@/features/assignments/aktuellerEinsatz';
import { istAussendienst } from '@/lib/permissions';
import { speicherNutzer } from '@/lib/liveSpeicher';
import { istNetzfehler } from '@/lib/sync/netzfehler';
import { tagKurz } from '@/lib/datum';
import { localDateStr, todayStr } from '@/lib/time';
import { VORRAT_DATENBANK } from './einsatzVorratLaden';

interface Wer {
  uid: string;
  companyId: string;
  role: Role;
}

/** Ein Einsatz, wie er am Gerät liegt — nur diese Felder (K-6). */
interface Gemerkt {
  nummer: string;
  kunde: string;
  kundeId?: string;
  adresse?: string;
  kontakt?: string;
  telefon?: string;
  abrechnung?: Project['billingMode'];
  notiz?: string;
  von?: string;
  bis?: string;
  helfer: boolean;
  ruestliste: Pick<RuestPosition, 'id' | 'name' | 'menge' | 'einheit' | 'angefordert'>[];
  /** Was schon im Bus ist — nur die Positionen, nicht wer sie eingeladen hat. */
  eingeladen: string[];
}

interface Eintrag {
  /** `uid@betrieb|tag` — je Konto, Betrieb und Tag einer. */
  schluessel: string;
  wer: string;
  tag: string;
  /** Wann der Stand vom Server kam. */
  stand: number;
  einsaetze: Gemerkt[];
}

/**
 * Ein gemerkter Tag in den Formen der App: Startseite, Einsatzplan und Schein
 * zeichnen ihn mit demselben Code wie den frischen.
 */
export interface GemerkterTag {
  tag: string;
  /** „Stand von 06:42 — ohne Verbindung“ */
  text: string;
  einsaetze: WithId<Assignment>[];
  projekte: WithId<Project>[];
  listen: Pick<EinsatzMaterial, 'projectNumber' | 'positionen' | 'geladen' | 'uids'>[];
}

const SPEICHER = 'tage';
const FASSUNG = 1;

const werVon = (w: { uid: string; companyId: string }) => `${w.uid}@${w.companyId}`;

function verfuegbar(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function oeffnen(): Promise<IDBDatabase> {
  return new Promise((gelingt, scheitert) => {
    const anfrage = indexedDB.open(VORRAT_DATENBANK, FASSUNG);
    anfrage.onupgradeneeded = () => {
      anfrage.result.createObjectStore(SPEICHER, { keyPath: 'schluessel' });
    };
    anfrage.onsuccess = () => gelingt(anfrage.result);
    anfrage.onerror = () => scheitert(anfrage.error ?? new Error('IndexedDB nicht erreichbar'));
  });
}

/** Eine Transaktion — und danach ist die Datenbank wieder zu, sonst wartete das Löschen beim Abmelden darauf. */
async function mitSpeicher<T>(art: IDBTransactionMode, tun: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await oeffnen();
  try {
    return await new Promise<T | undefined>((gelingt, scheitert) => {
      const tx = db.transaction(SPEICHER, art);
      const anfrage = tun(tx.objectStore(SPEICHER));
      tx.oncomplete = () => gelingt(anfrage ? anfrage.result : undefined);
      tx.onerror = tx.onabort = () => scheitert(tx.error ?? new Error('IndexedDB-Transaktion gescheitert'));
    });
  } finally {
    db.close();
  }
}

const alle = async () => (await mitSpeicher('readonly', (s) => s.getAll() as IDBRequest<Eintrag[]>)) ?? [];

let lauf = 0;

/**
 * Nach dem Laden mit Netz: heute und den nächsten Arbeitstag ablegen.
 *
 * `kommend` sind die eigenen Einsätze ab heute, die die Seite gerade geholt
 * hat; Baustellen und Rüstlisten holt der Vorrat selbst, im Hintergrund.
 * Scheitert dabei etwas, bleibt der vorige Stand liegen.
 */
export async function einsaetzeMerken(
  wer: Wer,
  kommend: readonly Assignment[],
  mitMaterial: boolean,
): Promise<void> {
  if (!istAussendienst(wer.role) || !verfuegbar()) return;
  const meiner = ++lauf;
  const stand = Date.now();
  const heute = todayStr();
  try {
    // Fehlt die Rechnung oder scheitert sie, bleibt es bei heute.
    const naechster = await meinNaechsterArbeitstag().catch(() => null);
    const tage = naechster && naechster > heute ? [heute, naechster] : [heute];
    const eigene = kommend.filter((a) => a.userId === wer.uid && tage.includes(a.date));
    const abwesend = eigene.length > 0 ? await meineAbwesenheit(heute, tage[tage.length - 1]).catch(() => []) : [];
    const [projekte, ...listen] = await Promise.all([
      listProjectsByNumbers(wer.companyId, eigene.map((a) => a.projectNumber)),
      ...tage.map((t) => (mitMaterial && eigene.some((a) => a.date === t)
        ? listEinsatzMaterialForDate(wer.companyId, t).catch(() => []) : [])),
    ]);

    const eintraege = tage.map((tag, i): Eintrag => ({
      schluessel: `${werVon(wer)}|${tag}`,
      wer: werVon(wer),
      tag,
      stand,
      // Wer ganztags weg ist, hat an dem Tag keinen Einsatz (M33) — wie auf der Startseite.
      einsaetze: ganztagsWeg(abwesend, wer.uid, tag) ? [] : eigene.filter((a) => a.date === tag).map((a) => {
        const p = projekte.find((x) => x.projectNumber === a.projectNumber);
        const liste = listen[i].find((l) => l.projectNumber === a.projectNumber);
        return {
          nummer: a.projectNumber,
          kunde: p?.customerName ?? `Baustelle ${a.projectNumber}`,
          kundeId: p?.customerId,
          adresse: p?.address,
          kontakt: p?.contactName,
          telefon: p?.contactPhone,
          abrechnung: p?.billingMode,
          notiz: a.comment,
          von: a.zeitVon ?? undefined,
          bis: a.zeitBis ?? undefined,
          helfer: !!a.asHelper,
          ruestliste: (liste?.positionen ?? []).map(({ id, name, menge, einheit, angefordert }) => ({ id, name, menge, einheit, angefordert })),
          eingeladen: Object.keys(liste?.geladen ?? {}),
        };
      }),
    }));

    /*
      INZWISCHEN ABGEMELDET ODER EIN ANDERER ANGEMELDET? Dann ist der Vorrat
      schon gelöscht und darf nicht wieder entstehen. Unmittelbar vor dem
      Öffnen gefragt: ein Löschen danach wartet auf diese Transaktion.
    */
    if (meiner !== lauf || speicherNutzer() !== werVon(wer)) return;
    await mitSpeicher('readwrite', (s) => {
      s.clear();
      for (const e of eintraege) s.put(e);
    });
  } catch {
    /* Netz weg oder Speicher voll: der vorige Stand gilt weiter, gesagt wird er mit seiner Uhrzeit. */
  }
}

/** Beim Start: was älter als heute ist oder einem anderen Konto gehört, geht. */
export async function vorratAufraeumen(wer: { uid: string; companyId: string }): Promise<void> {
  if (!verfuegbar()) return;
  try {
    const heute = todayStr();
    const weg = (await alle()).filter((e) => e.tag < heute || e.wer !== werVon(wer));
    if (weg.length > 0) await mitSpeicher('readwrite', (s) => { for (const e of weg) s.delete(e.schluessel); });
  } catch {
    /* beim nächsten Start noch einmal; gelesen wird Altes ohnehin nicht */
  }
}

/**
 * Die gemerkten Tage dieses Kontos ab heute — NUR, wenn hinter `fehler`
 * fehlendes Netz steht. Mit Netz zählt allein der frische Stand: eine
 * Abweisung oder ein Fehler des Servers darf nicht wie „ohne Verbindung“
 * aussehen. Leer, wenn nichts da ist.
 */
export async function gemerkteTage(wer: Wer, fehler: unknown): Promise<GemerkterTag[]> {
  const grund = { message: fehler instanceof Error ? fehler.message : String(fehler ?? '') };
  if (!istAussendienst(wer.role) || !verfuegbar() || !istNetzfehler(grund)) return [];
  try {
    const heute = todayStr();
    return (await alle())
      .filter((e) => e.wer === werVon(wer) && e.tag >= heute)
      .sort((a, b) => a.tag.localeCompare(b.tag))
      .map((e) => inFormenDerApp(e, wer));
  } catch {
    return [];
  }
}

function inFormenDerApp({ tag, stand, einsaetze }: Eintrag, wer: Wer): GemerkterTag {
  const wann = new Date(stand);
  const vom = localDateStr(wann);
  return {
    tag,
    // Der Stand von gestern Abend trägt seinen Tag: „06:42“ allein hieße heute.
    text: `Stand von ${vom === todayStr() ? '' : `${tagKurz(vom)}, `}${uhrzeit(wann)} — ohne Verbindung`,
    einsaetze: einsaetze.map((e, i) => ({
      id: `${tag}-${i}`,
      companyId: wer.companyId,
      userId: wer.uid,
      date: tag,
      projectNumber: e.nummer,
      comment: e.notiz,
      zeitVon: e.von,
      zeitBis: e.bis,
      asHelper: e.helfer,
    } as WithId<Assignment>)),
    // Ohne Kennung der Baustelle, wie beim Entwurf ohne Server (E49): die Datenbank löst sie aus der Nummer auf.
    projekte: einsaetze.map((e) => ({
      id: '',
      companyId: wer.companyId,
      projectNumber: e.nummer,
      customerId: e.kundeId,
      customerName: e.kunde,
      address: e.adresse,
      contactName: e.kontakt,
      contactPhone: e.telefon,
      billingMode: e.abrechnung,
      status: 'Aktiv',
    } as WithId<Project>)),
    listen: einsaetze.filter((e) => e.ruestliste.length > 0).map((e) => ({
      projectNumber: e.nummer,
      uids: [wer.uid],
      positionen: e.ruestliste,
      geladen: Object.fromEntries(e.eingeladen.map((id) => [id, { von: '', am: 0 }])),
    })),
  };
}
