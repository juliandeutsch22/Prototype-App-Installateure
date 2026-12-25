/**
 * Handwerksscheine — auf Postgres.
 *
 * AUS EINEM DOKUMENT WERDEN VIER TABELLEN. Zeiten, Material und Fotos lagen
 * in Firestore als Arrays im Schein; hier sind es eigene Zeilen. Beim Lesen
 * setzt `zusammensetzen` sie wieder zum Schein zusammen, beim Schreiben hält
 * `public.schein_speichern` sie zusammen — ein Kopf ohne seine Stunden wäre
 * ein halber Beleg, und wenn genau dann unterschrieben wird, ist er
 * eingefroren.
 *
 * Die Zeilen sind KOPIEN, keine Verweise: was der Kunde unterschrieben hat,
 * muss lesbar bleiben, auch wenn die zugehörige Zeitbuchung später korrigiert
 * oder der Mitarbeiter gelöscht wird. Deshalb steht dort der Name und keine
 * Kennung (siehe den Kopf von `…_vorgaenge.sql`).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  WorkSheet, WorkSheetFoto, WorkSheetMaterial, WorkSheetUnterschrift, WorkSheetZeit,
} from '@/types';
import { abfragen, aendern, derClient, rpcAlle, zaehlen, type Bedingung, type WithId } from './kern';
import { ohneZeitpunktUeberFrist } from '@/lib/papierkorb';
import { objektAlsZeile, zeileAlsObjekt } from './felder';
import { vorgangOhneEmpfang, wartendeVorgaenge } from './ohneEmpfang';
import {
  SCHEIN_TABELLE, vorgemerkteScheine, type VorgemerkterSchein,
} from '@/features/worksheets/vorgemerkt';

const SCHEINE = 'work_sheets';
/** Der Eimer der Scheinfotos — derselbe wie in `scheinFotos.ts`. */
const FOTO_EIMER = 'scheinfotos';
const ZEITEN = 'work_sheet_hours';
const MATERIAL = 'work_sheet_material';
const FOTOS = 'work_sheet_photos';

/** Der Kopf, so wie er in der Datenbank steht: ohne die drei Listen. */
type KopfZeile = Omit<WorkSheet, 'zeiten' | 'material' | 'fotos' | 'unterschriften'> & {
  unterschriftMonteur?: WorkSheetUnterschrift | null;
  unterschriftKunde?: WorkSheetUnterschrift | null;
  /** Nur in Listen (`LISTENKOPF`): Name und Gerätezeit, ohne das Bild. */
  unterschriftMonteurName?: string;
  unterschriftMonteurZeit?: number;
  unterschriftKundeName?: string;
  unterschriftKundeZeit?: number;
};

/**
 * DIE SPALTEN EINES SCHEINS IN LISTEN — alle außer den Unterschriftsbildern.
 *
 * Ein unterschriebener Schein trägt zwei PNG-Bilder; hundert Scheine der
 * Liste waren so mehrere Megabyte bei jedem Besuch von Startseite,
 * Rechnungen und Scheinliste (Analyse 09.10.2026). Listen zeigen von einer
 * Unterschrift nur, wer unterschrieben hat. Das Bild braucht allein das PDF;
 * es holt den ganzen Schein (`getWorkSheet`).
 *
 * Die Liste ist ausgeschrieben, weil PostgREST keine Spalte ausnehmen kann.
 * Damit eine neue Spalte nicht still aus allen Listen fehlt, vergleicht
 * `scheinListen.test.ts` sie mit der Tabelle.
 */
export const LISTENSPALTEN = [
  'id', 'company_id', 'project_number', 'project_id', 'customer_id', 'customer_name', 'address',
  'datum', 'status', 'abrechnung', 'notizen', 'erstellt_von_uid', 'erstellt_von_name',
  'inhalt_hash', 'unterschrieben_am', 'storno_grund', 'storniert_von_name', 'verworfen_von_name',
  'created_at', 'updated_at', 'aussteller_stand', 'verworfen_am', 'ersetzt',
  // K-7 (29.11.2026): Prüfsumme vom Gerät und „erneut gesendet“ — nur beim unverändert erneut gesendeten Schein.
  'geraet_pruefsumme', 'erneut_gesendet',
] as const;
const LISTENKOPF = [
  ...LISTENSPALTEN,
  'unterschrift_monteur_name:unterschrift_monteur->>name',
  'unterschrift_monteur_zeit:unterschrift_monteur->geraetZeit',
  'unterschrift_kunde_name:unterschrift_kunde->>name',
  'unterschrift_kunde_zeit:unterschrift_kunde->geraetZeit',
].join(',');

/** Eine Unterschrift aus der Liste: Name und Zeit, ohne Bild — oder die ganze. */
function unterschrift(
  ganz: WorkSheetUnterschrift | null | undefined,
  name: string | undefined,
  zeit: number | undefined,
): WorkSheetUnterschrift | undefined {
  if (ganz) return ganz;
  if (name === undefined && zeit === undefined) return undefined;
  return { name: name ?? '', geraetZeit: Number(zeit ?? 0) };
}

interface MitSchein {
  workSheetId: string;
  position?: number;
}

/**
 * Die Positionszeilen dreier Tabellen holen und den Scheinen zuordnen.
 *
 * DREI ABFRAGEN FÜR BELIEBIG VIELE SCHEINE, nicht drei je Schein. Eine
 * Prüfliste über ein Quartal holt sonst hundertfünfzigmal drei Abfragen — auf
 * dem Mobilfunknetz einer Baustelle ist das der Unterschied zwischen einer
 * Sekunde und einer Minute.
 */
async function zusammensetzen(
  koepfe: WithId<KopfZeile>[],
  companyId: string,
  client?: SupabaseClient,
): Promise<WithId<WorkSheet>[]> {
  if (koepfe.length === 0) return [];
  const kennungen = koepfe.map((k) => k.id);

  const teile = async <T>(tabelle: string, sortiert: boolean) =>
    abfragen<T & MitSchein>(
      tabelle,
      companyId,
      {
        wo: [{ art: 'in', feld: 'workSheetId', werte: kennungen }],
        ...(sortiert ? { sortiere: { feld: 'position' } } : {}),
      },
      client,
    );

  const [zeiten, material, fotos] = await Promise.all([
    teile<WorkSheetZeit>(ZEITEN, true),
    teile<WorkSheetMaterial>(MATERIAL, true),
    /*
      AUCH DIE FOTOS HABEN EINE REIHENFOLGE, und sie gehört zum Beleg: die
      Prüfsumme schreibt sie in dieser Folge. Käme die Liste einmal anders
      sortiert zurück, ergäbe derselbe Schein eine andere Prüfsumme.
    */
    teile<WorkSheetFoto>(FOTOS, true),
  ]);

  /*
    Nur die Felder, die der Schein kennt. `id`, `companyId`, `workSheetId` und
    `position` sind Buchhaltung der Datenbank; kämen sie mit, gingen sie beim
    nächsten Speichern wieder mit hinaus und stünden in der Prüfsumme, die
    den unterschriebenen Inhalt absichert.
  */
  const ordnen = <T>(zeilen: (T & MitSchein)[], felder: readonly (keyof T)[]) => {
    const nach = new Map<string, T[]>();
    for (const z of zeilen) {
      const rein: Record<string, unknown> = {};
      for (const f of felder) {
        const w = (z as unknown as Record<string, unknown>)[f as string];
        if (w !== null && w !== undefined) rein[f as string] = w;
      }
      const liste = nach.get(z.workSheetId) ?? [];
      liste.push(rein as T);
      nach.set(z.workSheetId, liste);
    }
    return nach;
  };

  const nachZeiten = ordnen<WorkSheetZeit>(zeiten, [
    'datum', 'mitarbeiter', 'von', 'bis', 'pauseMin', 'minuten', 'taetigkeit', 'helfer',
  ]);
  const nachMaterial = ordnen<WorkSheetMaterial>(material, ['name', 'menge', 'einheit', 'materialId']);
  const nachFotos = ordnen<WorkSheetFoto>(fotos, ['pfad', 'hash', 'bytes', 'geraetZeit']);

  return koepfe.map((k) => {
    const {
      unterschriftMonteur: monteurGanz, unterschriftKunde: kundeGanz,
      unterschriftMonteurName, unterschriftMonteurZeit, unterschriftKundeName, unterschriftKundeZeit,
      ...rest
    } = k;
    const unterschriftMonteur = unterschrift(monteurGanz, unterschriftMonteurName, unterschriftMonteurZeit);
    const unterschriftKunde = unterschrift(kundeGanz, unterschriftKundeName, unterschriftKundeZeit);
    const schein: WithId<WorkSheet> = {
      ...(rest as unknown as WithId<WorkSheet>),
      zeiten: nachZeiten.get(k.id) ?? [],
      material: nachMaterial.get(k.id) ?? [],
    };
    const bilder = nachFotos.get(k.id);
    if (bilder && bilder.length > 0) schein.fotos = bilder;
    /*
      Zwei Spalten, ein Feld. Die App kennt `unterschriften.monteur` und
      `unterschriften.kunde`; in der Datenbank sind es zwei Spalten, weil ein
      Beleg mit genau zwei Unterschriften kein Anlass für eine weitere Tabelle
      ist. Fehlen beide, fehlt das Feld — ein leeres Objekt sähe aus wie ein
      unterschriebener Schein ohne Unterschrift.
    */
    if (unterschriftMonteur || unterschriftKunde) {
      schein.unterschriften = {};
      if (unterschriftMonteur) schein.unterschriften.monteur = unterschriftMonteur;
      if (unterschriftKunde) schein.unterschriften.kunde = unterschriftKunde;
    }
    return schein;
  });
}

/** Die jüngsten Scheine, mit Obergrenze — eine Arbeitsliste, kein Archiv. */
export async function listRecentWorkSheets(companyId: string, max = 100) {
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Dieselben Scheine wie `listRecentWorkSheets`, nur der Kopf, den „nicht
 * verrechnet“ auf der Startseite zeigt (Ladezeit, 19.10.2026). Stunden,
 * Material und Fotos waren drei Abfragen mehr, bevor gefragt werden konnte,
 * was davon schon auf einer Rechnung steht. Gleiche Sortierung und Grenze:
 * sonst gälten auf der Startseite andere Scheine als unter Rechnungen.
 */
export function listRecentWorkSheetKoepfe(companyId: string, max = 100) {
  return abfragen<Pick<WorkSheet, 'projectNumber' | 'customerName' | 'datum' | 'status'>>(SCHEINE, companyId, {
    spalten: 'id,project_number,customer_name,datum,status',
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

/**
 * Die EIGENEN Scheine ab einem Tag — für die offenen Zeit-Nachtragungen.
 *
 * Eng gefasst, und zwar aus Gewicht: ein unterschriebener Schein trägt zwei
 * Unterschriftsbilder als PNG, nachgemessen rund 70 KB je Stück. Geholt wird
 * deshalb nur der Kopf (`LISTENKOPF`, ohne Bilder) und nur ab dem Tag.
 *
 * OHNE FESTE ZAHL (Durchsicht 15.11.2026, P6). Bis dahin endete die Abfrage
 * bei 20 Scheinen, absteigend nach Datum: ein Kundendiensttechniker mit vier
 * Scheinen am Tag hatte sie nach fünf Arbeitstagen beisammen, und ein Schein
 * von vor sechs Tagen ohne Buchung stand in keiner Erinnerung mehr — die
 * Stunde blieb unverrechnet. Die Menge begrenzt jetzt allein das Fenster
 * der Aufrufer (`NACHTRAG_TAGE`); gelesen wird seitenweise wie überall.
 */
export async function listOwnWorkSheetsSince(
  companyId: string,
  uid: string,
  abDatum: string,
  max?: number,
) {
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [
      { art: 'gleich', feld: 'erstelltVonUid', wert: uid },
      { art: 'ab', feld: 'datum', wert: abDatum },
    ],
    sortiere: { feld: 'datum', absteigend: true },
    ...(max !== undefined ? { grenze: max } : {}),
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Die Scheine EINER Baustelle — neueste zuerst.
 *
 * OHNE GRENZE, wenn keine verlangt ist (offene Punkte C3). Rechnung und
 * Nachkalkulation lesen hier ALLE Scheine der Baustelle; vorher hörte die
 * Abfrage bei hundert auf, und der hunderterste Schein fehlte still — sein
 * Material auf der Rechnung, seine Stunden im Abgleich. Die Suche übergibt
 * ihre eigene Grenze und sagt, wenn sie erreicht ist.
 *
 * IN JEDER SCHREIBWEISE der Nummer, wie `listInvoicesForProject` und
 * `listEntriesForProjects`: mit und ohne das „PR-" aus Altbeständen. Fände
 * diese Abfrage einen Schein nicht, den jene auf einer Rechnung sehen, wäre
 * der Abgleich schief.
 */
export async function listWorkSheetsForProject(
  companyId: string,
  projectNumber: string,
  max?: number,
) {
  const blank = (projectNumber ?? '').trim().replace(/^PR-/i, '');
  if (!blank) return [];
  const formen = [...new Set([projectNumber.trim(), blank, `PR-${blank}`])];
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [{ art: 'in', feld: 'projectNumber', werte: formen }],
    sortiere: { feld: 'datum', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}


/**
 * Alle Schreibweisen mehrerer Baustellennummern (mit und ohne „PR-“ aus
 * Altbeständen) — für die Abfrage über viele Baustellen in einem Zug.
 */
function formenAller(projectNumbers: readonly string[]): string[] {
  const formen = new Set<string>();
  for (const roh of projectNumbers) {
    const blank = (roh ?? '').trim().replace(/^PR-/i, '');
    if (!blank) continue;
    formen.add(roh.trim());
    formen.add(blank);
    formen.add(`PR-${blank}`);
  }
  return [...formen];
}

/**
 * Die Scheine MEHRERER Baustellen in einem Zug — für die Nachkalkulation
 * (Auftrag 04.11.2026: „lädt im Vergleich zu den anderen sehr langsam“).
 * Je Baustelle einzeln waren es bei 25 Baustellen hundert Abfragen (Kopf,
 * Zeiten, Material, Fotos); so sind es vier. Ohne Grenze wie
 * `listWorkSheetsForProject`: es zählt jeder Schein. Die Zuordnung zur
 * Baustelle macht der Aufrufer über `normProjectNumber`.
 */
export async function listWorkSheetsForProjects(companyId: string, projectNumbers: readonly string[]) {
  const formen = formenAller(projectNumbers);
  if (formen.length === 0) return [];
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [{ art: 'in', feld: 'projectNumber', werte: formen }],
    sortiere: { feld: 'datum', absteigend: true },
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Alle Scheine eines Zeitraums — für die Suche über den geladenen Bestand
 * hinaus.
 *
 * Ohne Status-Filter: gesucht wird auch der Entwurf, den jemand vor Monaten
 * liegen liess, und der stornierte Beleg, zu dem gerade eine Rückfrage kommt.
 * Wer sucht, weiss nicht, in welchem Zustand der Schein ist — sonst müsste er
 * nicht suchen.
 */
export async function listWorkSheetsInRange(
  companyId: string,
  von: string,
  bis: string,
  max = 150,
) {
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [
      { art: 'ab', feld: 'datum', wert: von },
      { art: 'bis', feld: 'datum', wert: bis },
    ],
    sortiere: { feld: 'datum', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Die Belege unter den Scheinen eines Zeitraums — unterschrieben oder danach
 * storniert —, OHNE GRENZE und ohne Unterschriftsbilder: für das
 * Belegarchiv, das die ganzen Scheine danach blockweise holt
 * (`getWorkSheetsVoll`). Entwürfe und verworfene Scheine waren nie ein
 * Beleg beim Kunden.
 */
export async function listBelegScheineInRange(companyId: string, von: string, bis: string) {
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [
      { art: 'in', feld: 'status', werte: ['Unterschrieben', 'Storniert'] },
      { art: 'ab', feld: 'datum', wert: von },
      { art: 'bis', feld: 'datum', wert: bis },
    ],
    sortiere: { feld: 'datum' },
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Bestimmte Scheine wie in der Liste — ohne Unterschriftsbilder (P3: die
 * unverrechneten über alle, deren Kennungen `scheine_unverrechnet` liefert).
 * Lange Kennungslisten stückelt `abfragen` selbst.
 */
export async function listWorkSheetsByIds(companyId: string, ids: readonly string[]): Promise<WithId<WorkSheet>[]> {
  if (ids.length === 0) return [];
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [{ art: 'in', feld: 'id', werte: ids }],
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Ganze Scheine samt Unterschriftsbildern, mehrere auf einmal — für das
 * Belegarchiv. Die Aufrufer geben kleine Blöcke (rund 25 Scheine): zwei
 * Bilder je Schein sind rund 140 KB, und mehr auf einmal hielte der Browser
 * nur unnötig im Speicher.
 */
export async function getWorkSheetsVoll(companyId: string, ids: string[]): Promise<WithId<WorkSheet>[]> {
  if (ids.length === 0) return [];
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    wo: [{ art: 'in', feld: 'id', werte: ids }],
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Scheine nach Kundenname oder Notiz — über den ganzen Bestand, auch mitten
 * im Wort.
 *
 * Unter Firestore ging das nicht (keine Volltextsuche), deshalb wurde danach
 * nur im geladenen Bestand gesucht, und ein Schein vom März blieb unauffindbar.
 * Seit dem Umzug stehen `customer_name` und `notizen` als Spalten am Schein;
 * gesucht wird wie bei den Kunden (`ilike`). Ohne Status-Filter, aus
 * demselben Grund wie beim Zeitraum.
 */
export async function searchWorkSheets(companyId: string, begriff: string, max = 150) {
  if (!begriff.trim()) return [];
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    suche: { spalten: ['customer_name', 'notizen'], begriff },
    sortiere: { feld: 'datum', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * EINEN Schein holen — für das Weiterbearbeiten eines Entwurfs.
 *
 * WAS HIER ANDERS IST ALS UNTER FIRESTORE. Dort WARF der Aufruf, wenn es den
 * Schein nicht gab: die Regel las `resource.data.companyId`, und bei einem
 * fehlenden Dokument war `resource` null. Ein fehlender und ein fremder
 * Schein sahen von aussen gleich aus — beide als abgewiesener Zugriff.
 *
 * Der Zeilenschutz antwortet anders: eine Zeile, die man nicht sehen darf,
 * ist einfach nicht in der Ergebnismenge. Beide Fälle kommen deshalb als
 * `undefined` zurück statt als Fehler. Für den Aufrufer ändert sich nichts —
 * er musste beide Ausgänge schon immer gleich behandeln —, und die Antwort
 * ist jetzt die ehrlichere: „ich zeige dir das nicht" statt eines Fehlers,
 * der wie eine Störung aussieht.
 */
export async function getWorkSheet(id: string): Promise<WithId<WorkSheet> | undefined> {
  const c = derClient();
  const { data, error } = await c.from(SCHEINE).select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return undefined;
  const kopf = zeileAlsObjekt<WithId<KopfZeile>>(SCHEINE, data as Record<string, unknown>);
  const [schein] = await zusammensetzen([kopf], kopf.companyId);
  return schein;
}

export type NewWorkSheet = Omit<WorkSheet, 'id' | 'companyId' | 'createdAt'>;

/**
 * Eine Positionsliste für die Datenbank übersetzen — oder `null` durchreichen.
 *
 * `null` heisst dort UNBERÜHRT LASSEN und nicht „leeren": die Fotoliste wird
 * nach jedem Upload einzeln geschrieben, ohne dass der Entwurf gespeichert
 * wäre, und eine leere Liste wäre dort das Gegenteil dessen, was gemeint ist.
 */
function alsZeilen<T>(tabelle: string, liste: T[] | undefined): Record<string, unknown>[] | null {
  if (!liste) return null;
  return liste.map((z) => objektAlsZeile(tabelle, z as Record<string, unknown>));
}

/** Der Aufruf der Datenbankfunktion — eine Stelle für Anlegen und Ändern. */
async function speichern(
  id: string,
  inhalt: Partial<NewWorkSheet>,
  client?: SupabaseClient,
): Promise<string> {
  const { zeiten, material, fotos, unterschriften: _weg, status: _zustand, ...kopf } = inhalt;
  void _weg;
  /*
    `status` geht NICHT mit. Die Ansicht schickt „Entwurf" bei jedem Speichern
    mit; die Datenbankfunktion setzt ihn beim Anlegen selbst und rührt ihn
    beim Ändern nicht an. Ein Zustandswechsel läuft ausschliesslich über
    `signWorkSheet`, `cancelWorkSheet` und die beiden Entwurfswege — nur dort
    beurteilt ihn der Trigger.
  */
  void _zustand;

  /*
    ÜBER DAS AUSGANGSFACH (E49, 05.11.2026). Bis hierher ein direkter Aufruf:
    im Keller ohne Empfang ließ sich der Schein nicht sichern (Prüflauf
    25.09.2026, P1-14). Jetzt wird er vorgemerkt, wenn kein Netz da ist, und
    geht in der Reihenfolge hinaus, in der er entstand — mit seinen Fotos
    davor und der Unterschrift danach. Mit Netz ändert sich nichts.
  */
  await vorgangOhneEmpfang(
    {
      tabelle: SCHEIN_TABELLE,
      art: 'aufruf',
      zeile: id,
      daten: {
        funktion: 'schein_speichern',
        parameter: {
          p_id: id,
          p_kopf: Object.keys(kopf).length > 0 ? objektAlsZeile(SCHEINE, kopf) : null,
          p_zeiten: alsZeilen(ZEITEN, zeiten),
          p_material: alsZeilen(MATERIAL, material),
          p_fotos: alsZeilen(FOTOS, fotos),
        },
      },
    },
    client,
  );
  return id;
}

/**
 * Anlegen — mit einer Kennung VOM GERÄT.
 *
 * Deshalb trägt `work_sheets.id` keinen Standardwert: ein Schein entsteht im
 * Keller und geht ohne Empfang in die Warteschlange. Nur wenn die Kennung
 * feststeht, bevor der Server sie bestätigt, darf derselbe Vorgang zweimal
 * ankommen, ohne zweimal zu landen.
 */
export function createWorkSheet(companyId: string, s: NewWorkSheet): Promise<string> {
  void companyId;
  return speichern(crypto.randomUUID(), s);
}

/** Ein neu unterschriebener Schein, wie `scheine_neu` ihn gibt (V9). */
export interface NeuerSchein {
  id: string;
  projectNumber: string;
  customerName: string;
  datum: string;
  unterschriebenAm: string;
  erstelltVonName: string;
}

/**
 * Die seit dem letzten Ansehen unterschriebenen Scheine des Betriebs, ohne
 * die eigenen — neueste zuerst (V9, `scheine_neu`). Beim ersten Mal die der
 * letzten sieben Tage.
 */
export async function scheineNeu(): Promise<NeuerSchein[]> {
  const { data, error } = await derClient().rpc('scheine_neu');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string; project_number: string; customer_name: string; datum: string; unterschrieben_am: string; erstellt_von_name: string }[])
    .map((z) => ({
      id: z.id, projectNumber: z.project_number, customerName: z.customer_name, datum: z.datum,
      unterschriebenAm: z.unterschrieben_am, erstelltVonName: z.erstellt_von_name,
    }));
}

/** „Gesehen“: die neuen Scheine gelten bis jetzt als angesehen (V9, `scheine_gesehen`). */
export async function scheineGesehen(): Promise<void> {
  const { error } = await derClient().rpc('scheine_gesehen');
  if (error) throw new Error(error.message);
}

/** Eine Person auf einem Schein, zu der die Buchung fehlt oder woanders steht. */
export interface FehlendeZeile {
  /** Der Name, wie er auf dem Schein steht. */
  name: string;
  /** Summe der Scheinminuten dieser Person auf diesem Schein. */
  minuten: number;
  /**
   * `keine` — an diesem Tag gar keine Anwesenheit gebucht. Die Stunden
   * fehlen vollständig: nicht verrechenbar, nicht aufgezeichnet.
   *
   * `andereBaustelle` — es gibt eine Buchung an diesem Tag, aber auf eine
   * andere Baustelle. Die Arbeitszeit ist damit aufgezeichnet; falsch ist
   * nur die Zuordnung, und die entscheidet, wem die Stunde verrechnet wird.
   */
  art: 'keine' | 'andereBaustelle';
  /** Bei `andereBaustelle`: worauf stattdessen gebucht wurde. */
  gebuchtAuf?: string[];
}

/** Ein unterschriebener Schein mit Stunden ohne Buchung — nur, was die Zeile zeigt. */
export interface ScheinOhneBuchung {
  id: string;
  projectNumber: string;
  customerName: string;
  datum: string;
  /** Tage seit dem Leistungsdatum. */
  tage: number;
  zeilen: FehlendeZeile[];
}

/** „Stunden ohne Buchung“ über ALLE Scheine: der Stand und eine Seite, älteste zuerst. */
export interface OhneBuchungStand {
  /** Wie viele Scheine insgesamt — nicht nur auf dieser Seite. */
  anzahl: number;
  /** Nur die Minuten der Art `keine` — das ist die Zeit, die nirgends steht. */
  minuten: number;
  /** Unterschriebene Scheine mit Zeit, die für die Prüfung noch zu jung sind (H2). */
  zuJung: number;
  seite: ScheinOhneBuchung[];
}

/**
 * Unterschriebene Scheine, deren Stunden in der Zeiterfassung fehlen
 * (`scheine_ohne_buchung`, P-9). `heute` gibt die App mit, damit Browser und
 * Datenbank nie an verschiedenen Tagen stehen. Mit `anzahl` 0 kommen nur die
 * Zahlen — für die Startseite.
 */
export async function scheineOhneBuchung(heute: string, ab: number, anzahl: number): Promise<OhneBuchungStand> {
  const { data, error } = await derClient().rpc('scheine_ohne_buchung', { p_heute: heute, p_ab: ab, p_anzahl: anzahl });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as {
    anzahl?: number; minuten?: number; zu_jung?: number;
    seite?: {
      id: string; project_number: string; customer_name: string; datum: string; tage: number;
      zeilen: { name: string; minuten: number; art: FehlendeZeile['art']; gebucht_auf: string[] | null }[];
    }[];
  };
  return {
    anzahl: Number(d.anzahl ?? 0),
    minuten: Number(d.minuten ?? 0),
    zuJung: Number(d.zu_jung ?? 0),
    seite: (d.seite ?? []).map((z) => ({
      id: z.id, projectNumber: z.project_number, customerName: z.customer_name, datum: z.datum, tage: z.tage,
      zeilen: z.zeilen.map(({ gebucht_auf, ...rest }) => ({ ...rest, ...(gebucht_auf ? { gebuchtAuf: gebucht_auf } : {}) })),
    })),
  };
}

/** Wie ein Schein verrechnet ist — für den Storno (P4, `schein_verrechnung`). */
export interface ScheinVerrechnung {
  verrechnet: boolean;
  /** `rechnung`: steht auf einer gültigen Rechnung (auch über einen Vorgänger); `abgerechnet`: Pauschale oder abgerechneter Zeitraum. */
  grund: 'rechnung' | 'abgerechnet' | null;
  /** Nur wer Rechnungen lesen darf, bekommt die Nummern; sonst `null`. */
  rechnungen: { nummer: string; zahlung: string }[] | null;
}

export async function scheinVerrechnung(id: string): Promise<ScheinVerrechnung> {
  const { data, error } = await derClient().rpc('schein_verrechnung', { p_id: id });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Partial<ScheinVerrechnung>;
  return { verrechnet: !!d.verrechnet, grund: d.grund ?? null, rechnungen: d.rechnungen ?? null };
}

/** Ändern — nur im Entwurf. Danach lehnt der Trigger ab. */
export async function updateWorkSheetDraft(
  id: string,
  data: Partial<NewWorkSheet>,
): Promise<void> {
  await speichern(id, data);
}

/**
 * NUR die Fotoliste am Entwurf festschreiben.
 *
 * Ein Bild liegt nach dem Upload im Storage; ohne diesen Schritt entstünde
 * der Verweis darauf erst, wenn der Monteur den Entwurf speichert. Wer
 * fotografiert und dann das Fenster schliesst, hinterliesse eine Datei, auf
 * die nichts zeigt — dauerhaft bezahlt und ein Bild aus einer fremden
 * Wohnung ohne Beleg, der seine Aufbewahrung rechtfertigt.
 *
 * Kopf, Zeiten und Material bleiben unberührt: was der Monteur gerade tippt,
 * gehört ihm, bis er speichert.
 */
export async function fotosAmEntwurf(id: string, fotos: WorkSheetFoto[]): Promise<void> {
  await speichern(id, { fotos });
}

/**
 * Unterschreiben und einfrieren — in EINEM Schreibvorgang, wie das Speichern
 * über das Ausgangsfach (E49). Die Gerätezeit in den Unterschriften ist der
 * Augenblick vor dem Kunden; `unterschriebenAm` setzt der Server beim
 * Eintreffen.
 */
export async function signWorkSheet(
  id: string,
  monteur: WorkSheetUnterschrift,
  kunde: WorkSheetUnterschrift,
  /**
   * K-7: die Prüfsumme des unterschriebenen Inhalts vom Gerät. Sie liegt NEBEN
   * den Parametern (`daten.geraetPruefsumme`), nicht darin: das gewöhnliche
   * Unterschreiben bleibt, wie es war — auch gegen eine Datenbank von vorher.
   * Gebraucht wird sie erst, wenn der Schein nicht ankommt und unverändert
   * erneut gesendet wird.
   */
  geraetPruefsumme?: string,
): Promise<void> {
  await vorgangOhneEmpfang({
    tabelle: SCHEIN_TABELLE,
    art: 'aufruf',
    zeile: id,
    daten: {
      funktion: 'schein_unterschreiben',
      parameter: { p_id: id, p_monteur: monteur, p_kunde: kunde },
      ...(geraetPruefsumme ? { geraetPruefsumme } : {}),
    },
  });
}

/**
 * Was von diesem Schein noch im Gerät wartet (E49) — oder `undefined`, wenn
 * alles angekommen ist. Die Maske fragt das nach dem Speichern und
 * Unterschreiben: „gespeichert“ oder „wird gesendet, sobald Netz da ist“.
 */
export async function scheinWartet(id: string): Promise<VorgemerkterSchein | undefined> {
  return vorgemerkteScheine(await wartendeVorgaenge()).find((s) => s.id === id);
}

/** Alle Scheine, die auf diesem Gerät noch auf Verbindung warten — neueste zuerst. */
export async function wartendeScheine(): Promise<VorgemerkterSchein[]> {
  return vorgemerkteScheine(await wartendeVorgaenge());
}

/**
 * Stornieren.
 *
 * Der einzige Weg, einen unterschriebenen Schein aus dem Verkehr zu ziehen.
 * Er bleibt bestehen und sichtbar — ein spurlos verschwundener Beleg wäre
 * schlimmer als ein falscher. Dass nur die Führung darf und dass ein Grund
 * dabeisteht, hält der Trigger fest, nicht diese Zeile.
 */
export function cancelWorkSheet(id: string, grund: string, vonName: string): Promise<void> {
  return aendern(SCHEINE, id, {
    status: 'Storniert',
    stornoGrund: grund,
    storniertVonName: vonName,
  });
}

/**
 * Einen Entwurf aufgeben.
 *
 * Gekennzeichnet, nicht gelöscht: es gibt für Scheine überhaupt keine
 * Löschrichtlinie, und das soll so bleiben. Der Preis einer Löschbedingung,
 * die „nur Entwürfe" meint und sich um ein Feld vertut, wäre ein spurlos
 * verschwundener Kundenbeleg.
 */
export function discardWorkSheetDraft(id: string, vonName: string): Promise<void> {
  return aendern(SCHEINE, id, { status: 'Verworfen', verworfenVonName: vonName });
}

/**
 * Einen Entwurf oder verworfenen Entwurf LÖSCHEN — samt seinen Fotos
 * (Auftrag 04.11.2026). Ein unterschriebener oder stornierter Schein lässt
 * sich nicht löschen; das hält die Datenbank (`work_sheets_loeschen`).
 *
 * ERST DIE DATEIEN, DANN DIE ZEILE. Andersherum bliebe ein Foto aus einer
 * fremden Wohnung im Speicher liegen, wenn das Netz zwischen beiden Schritten
 * reisst — ohne Schein, der es je wieder findet. So bleibt im schlimmsten Fall
 * ein Entwurf ohne seine Fotos, den ein zweiter Versuch löscht. Gelöscht wird
 * alles im Ordner des Scheins, auch ein Bild, das hochgeladen, aber nie am
 * Entwurf gespeichert wurde.
 *
 * VORHER DIE FRAGE, OB ES DARF (`schein_loeschbar`): die Fotos eines
 * Entwurfs darf der ganze Betrieb entfernen, den Schein nur, wer ihn
 * bearbeiten darf. Ohne die Frage räumte ein Versuch ohne Recht erst die
 * Fotos weg und scheiterte dann an der Zeile.
 *
 * Trifft das Löschen trotzdem keine Zeile (zwischen Frage und Löschen
 * unterschrieben), sagt es das, statt still „gelöscht“ zu melden.
 */
export async function deleteWorkSheetDraft(
  companyId: string,
  id: string,
  fotoPfade: readonly string[],
): Promise<void> {
  const nein = 'Der Schein ließ sich nicht löschen — er ist kein Entwurf mehr, oder das Löschen steht dir nicht zu.';
  const { data: darf, error: frageFehler } = await derClient().rpc('schein_loeschbar', { p_id: id });
  if (frageFehler) throw new Error(frageFehler.message);
  if (darf !== true) throw new Error(nein);
  const eimer = derClient().storage.from(FOTO_EIMER);
  const ordner = `scheine/${companyId}/${id}`;
  const { data: imOrdner, error: listenFehler } = await eimer.list(ordner, { limit: 1000 });
  if (listenFehler) throw new Error(listenFehler.message);
  const pfade = [...new Set([...fotoPfade, ...(imOrdner ?? []).map((f) => `${ordner}/${f.name}`)])];
  if (pfade.length > 0) {
    const { error } = await eimer.remove(pfade);
    if (error) throw new Error(error.message);
  }
  const { data, error } = await derClient()
    .from(SCHEINE)
    .delete()
    .eq('company_id', companyId)
    .eq('id', id)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error(nein);
}

const VERWORFEN: Bedingung = { art: 'gleich', feld: 'status', wert: 'Verworfen' };

/**
 * Die verworfenen Entwürfe für den Papierkorb (M01d), die jüngsten zuerst —
 * seitenweise (`max`). Mit Zeiten, Material und Fotos: die Rückfrage vor dem
 * endgültigen Löschen nennt sie, und das Löschen braucht die Fotopfade.
 * Scheine ohne bekannten Zeitpunkt (vor dem 06.11.2026 verworfen) stehen am
 * Ende — sie sind die ältesten.
 */
export async function listVerworfeneScheine(companyId: string, max = 50) {
  const koepfe = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [VERWORFEN],
    sortiere: { feld: 'verworfenAm', absteigend: true, leerZuerst: false },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Die verworfenen Entwürfe, die bis `bis` (ISO-Zeitpunkt) verworfen wurden —
 * für „Abgelaufene endgültig löschen“. Die ohne Zeitpunkt zählen ab der
 * Einführung des Papierkorbs (`PAPIERKORB_SEIT`); liegt die vor `bis`, kommen
 * sie mit. Seitenweise: wer löscht, holt danach die nächsten.
 */
export async function listAbgelaufeneScheine(companyId: string, bis: string, max = 50) {
  const mitZeit = await abfragen<KopfZeile>(SCHEINE, companyId, {
    spalten: LISTENKOPF,
    wo: [VERWORFEN, { art: 'bis', feld: 'verworfenAm', wert: bis }],
    sortiere: { feld: 'verworfenAm' },
    grenze: max,
  });
  const ohneZeit = mitZeit.length < max && ohneZeitpunktUeberFrist(Date.parse(bis))
    ? await abfragen<KopfZeile>(SCHEINE, companyId, {
      spalten: LISTENKOPF,
      wo: [VERWORFEN, { art: 'leer', feld: 'verworfenAm' }],
      sortiere: { feld: 'createdAt' },
      grenze: max - mitZeit.length,
    })
    : [];
  return zusammensetzen([...mitZeit, ...ohneZeit], companyId);
}

/**
 * Wie viele verworfene Entwürfe im Papierkorb liegen — mit `bis` nur die, die
 * bis dahin verworfen wurden (die ohne Zeitpunkt ab der Einführung, wie
 * `listAbgelaufeneScheine`). Gezählt, nicht geholt.
 */
export async function zaehleVerworfeneScheine(companyId: string, bis?: string): Promise<number> {
  if (!bis) return zaehlen(SCHEINE, companyId, { wo: [VERWORFEN] });
  const [mitZeit, ohneZeit] = await Promise.all([
    zaehlen(SCHEINE, companyId, { wo: [VERWORFEN, { art: 'bis', feld: 'verworfenAm', wert: bis }] }),
    ohneZeitpunktUeberFrist(Date.parse(bis))
      ? zaehlen(SCHEINE, companyId, { wo: [VERWORFEN, { art: 'leer', feld: 'verworfenAm' }] })
      : Promise.resolve(0),
  ]);
  return mitZeit + ohneZeit;
}

/**
 * Einen verworfenen Entwurf zurückholen — der einzige Rückweg im Schein.
 *
 * Er muss es geben: „Verwerfen" ist der Knopf für den Fehlgriff, und ein
 * Knopf gegen Fehlgriffe, dessen eigener Fehlgriff das Getippte kostet, hätte
 * den Fehler nur verschoben.
 */
export function restoreWorkSheetDraft(id: string): Promise<void> {
  return aendern(SCHEINE, id, { status: 'Entwurf' });
}

/** Eine Zeile, die die Vorausfüllung auf den Schein legt. */
export interface ScheinZeit {
  datum: string;
  mitarbeiter: string;
  von?: string;
  bis?: string;
  pauseMin?: number;
  minuten: number;
  taetigkeit?: string;
  helfer?: boolean;
}

/**
 * Die Stunden der ganzen Mannschaft für einen Schein — serverseitig.
 *
 * Bis zum Umzug war das eine Cloud Function; der Grund für beides ist
 * derselbe und hat nichts mit dem Ort zu tun: der Kunde unterschreibt für
 * alle, die dort waren, ein Monteur darf die Zeiteinträge seiner Kollegen
 * aber nicht lesen (Kranken- und Urlaubstage sind Gesundheitsdaten nach
 * Art. 9 DSGVO). Zurück kommt nur, was auf dem Beleg steht.
 */
export async function vorbereiten(
  projectNumber: string, datum: string,
): Promise<{ zeiten: ScheinZeit[]; gebuchtAm: number[]; aufSchein: ScheinZeit[] }> {
  const { data, error } = await derClient().rpc('schein_vorbereiten', {
    p_baustelle: projectNumber,
    p_datum: datum,
  });
  if (error) throw new Error(error.message);
  /*
    SEIT P5 (Durchsicht 15.11.2026): `zeiten` nur, was noch auf keinem
    unterschriebenen Schein steht; `aufSchein` das übrige; `gebuchtAm` je
    Zeile von `zeiten`, wann die Buchung zuletzt geändert wurde. Fehlen die
    beiden (älterer Stand der Datenbank), gilt: nichts schon auf einem Schein.
  */
  const d = data as { zeiten: ScheinZeit[]; gebucht_am?: number[]; auf_schein?: ScheinZeit[] };
  return { zeiten: d.zeiten ?? [], gebuchtAm: d.gebucht_am ?? [], aufSchein: d.auf_schein ?? [] };
}

/** Was der Schein über das Ausgegebene hinaus trägt (M3) — siehe `schein_verbrauch_vorschlag`. */
export interface VerbrauchStand {
  entschieden: boolean;
  /** Nach der Entscheidung: was abgebucht wurde. */
  gebucht: Array<{ materialId: string; name: string; einheit: string; ort: string; menge: number }>;
  /** Vor der Entscheidung: je Lagerartikel, was nicht über eine Ausgabe kam. */
  zeilen: Array<{ materialId: string; name: string; einheit: string; aufSchein: number; vorschlag: number }>;
  /** Die Fahrzeuge, aus denen gebucht werden darf. */
  orte: Array<{ id: string; name: string }>;
  /**
   * Nach der Entscheidung (Grenze 37): `null`, sie lässt sich zurücknehmen;
   * sonst, warum nicht. `undefined`: die Datenbank kennt das Zurücknehmen
   * noch nicht — dann bietet die App es nicht an.
   */
  gesperrt?: string | null;
}

/**
 * VERBRAUCH AM SCHEIN (M3/F10, 16.11.2026): was der unterschriebene Schein
 * trägt, ohne dass es für die Baustelle ausgegeben wurde — zum Abbuchen aus
 * Hauptlager oder Fahrzeug. `null`: nicht unterschrieben, oder der Aufrufer
 * bucht diesen Schein nicht (nur Ersteller, Lager, Führung).
 */
export async function scheinVerbrauchVorschlag(scheinId: string): Promise<VerbrauchStand | null> {
  const { data, error } = await derClient().rpc('schein_verbrauch_vorschlag', { p_schein: scheinId });
  if (error) throw new Error(error.message);
  if (!data) return null;
  const d = data as Record<string, unknown>;
  const liste = (x: unknown) => (Array.isArray(x) ? (x as Array<Record<string, unknown>>) : []);
  return {
    entschieden: d.entschieden === true,
    gebucht: liste(d.gebucht).map((z) => ({
      materialId: String(z.material_id), name: String(z.name), einheit: String(z.einheit ?? 'Stk'),
      ort: String(z.ort ?? ''), menge: Number(z.menge) || 0,
    })),
    zeilen: liste(d.zeilen).map((z) => ({
      materialId: String(z.material_id), name: String(z.name), einheit: String(z.einheit ?? 'Stk'),
      aufSchein: Number(z.auf_schein) || 0, vorschlag: Number(z.vorschlag) || 0,
    })),
    orte: liste(d.orte).map((o) => ({ id: String(o.id), name: String(o.name) })),
    gesperrt: d.gesperrt === undefined ? undefined : (d.gesperrt as string | null),
  };
}

/** Ein unterschriebener Schein, dessen Verbrauch noch niemand entschieden hat (M-6). */
export interface VerbrauchOffenSchein {
  id: string;
  kunde: string;
  baustelle: string;
  datum: string;
  ersteller: string;
  artikel: Array<{ name: string; einheit: string; menge: number }>;
}

/** Wie viele Scheine offen sind, und die geholten davon — die ältesten zuerst. */
export interface VerbrauchOffenStand { anzahl: number; seite: VerbrauchOffenSchein[] }

/** Dem Ersteller seine eigenen, dem Lager und der Leitung alle (`schein_verbrauch_offen`). */
export async function scheinVerbrauchOffen(ab: number, anzahl: number): Promise<VerbrauchOffenStand> {
  const { data, error } = await derClient().rpc('schein_verbrauch_offen', { p_ab: ab, p_anzahl: anzahl });
  if (error) throw new Error(error.message);
  const d = data as { anzahl: number; seite: VerbrauchOffenSchein[] };
  return {
    anzahl: Number(d.anzahl) || 0,
    seite: d.seite.map((s) => ({ ...s, artikel: s.artikel.map((a) => ({ ...a, menge: Number(a.menge) })) })),
  };
}

/** Die Entscheidung zurücknehmen und das Gebuchte zurückbuchen; `false`: das hat schon jemand getan. */
export async function scheinVerbrauchZuruecknehmen(scheinId: string): Promise<boolean> {
  const { data, error } = await derClient().rpc('schein_verbrauch_zuruecknehmen', { p_schein: scheinId });
  if (error) throw new Error(error.message);
  return (data as { ergebnis?: string } | null)?.ergebnis === 'zurueck';
}

/**
 * Den Verbrauch buchen — oder bewusst nicht (leere Liste). Einmal je Schein;
 * `false`: inzwischen hat jemand anderes entschieden.
 */
export async function scheinVerbrauchBuchen(
  scheinId: string,
  zeilen: Array<{ materialId: string; menge: number; ortId: string | null }>,
): Promise<boolean> {
  const { data, error } = await derClient().rpc('schein_verbrauch_buchen', {
    p_schein: scheinId,
    p_zeilen: zeilen.map((z) => ({ material_id: z.materialId, menge: z.menge, ort_id: z.ortId })),
  });
  if (error) throw new Error(error.message);
  return (data as { ergebnis?: string } | null)?.ergebnis === 'gebucht';
}

/**
 * DIE EINKAUFSPREISE BEIM UNTERSCHREIBEN (M8): je Schein und Artikel der
 * festgehaltene Preis (gewichtet über die Zeilen). Schlüssel
 * `scheinId|materialId`. Nur für wer Einkaufspreise sieht — sonst leer, und
 * die Nachkalkulation rechnet wie bisher mit dem Stamm.
 */
export async function scheinEinkaufspreise(scheinIds: readonly string[]): Promise<Map<string, number>> {
  const raus = new Map<string, number>();
  const ids = [...new Set(scheinIds.filter(Boolean))];
  if (ids.length === 0) return raus;
  // Seitenweise (L-1): eine Zeile je Materialzeile aller Scheine einer Nachkalkulation — über 1.000 fiel der Rest still auf den Stammpreis zurück.
  type Zeile = { work_sheet_id: string; material_id: string; menge: number; einkaufspreis: number };
  const zeilen = await rpcAlle<Zeile>('schein_einkaufspreise', { p_scheine: ids });
  const summe = new Map<string, { menge: number; betrag: number }>();
  for (const z of zeilen) {
    const k = `${z.work_sheet_id}|${z.material_id}`;
    const s = summe.get(k) ?? { menge: 0, betrag: 0 };
    s.menge += Number(z.menge) || 0;
    s.betrag += (Number(z.menge) || 0) * (Number(z.einkaufspreis) || 0);
    summe.set(k, s);
  }
  for (const [k, s] of summe) if (s.menge > 0) raus.set(k, s.betrag / s.menge);
  return raus;
}
