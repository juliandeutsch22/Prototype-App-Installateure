/**
 * Die Rüstliste eines Einsatzes — auf Postgres.
 *
 * AUS EINEM DOKUMENT WERDEN ZWEI TABELLEN. In Firestore lag die ganze Liste
 * in einem Dokument, die Positionen als Array darin. Hier ist eine Position
 * eine Zeile: sortierbar, einzeln änderbar, nicht auf eine Dokumentgrösse
 * angewiesen. Der Preis ist, dass Kopf und Positionen zusammengehalten
 * werden müssen — beim Schreiben durch `public.ruestliste_speichern`, beim
 * Lesen durch `zusammensetzen` weiter unten.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EinsatzMaterial, RuestPosition } from '@/types';
import { abfragen, derClient, kanalHalten, NACHFASSEN_MS, type WithId } from './kern';
import { paarGeaendertAus, type ListenZeile } from '../paarFassung';

const KOPF = 'einsatz_material';
const POSITIONEN = 'einsatz_material_positionen';

/** Die Kopfzeile, so wie sie in der Datenbank steht — ohne die Positionen. */
type KopfZeile = Omit<EinsatzMaterial, 'positionen'>;

/** Eine Positionszeile, so wie sie in der Datenbank steht. */
interface PositionsZeile extends RuestPosition {
  einsatzMaterialId: string;
  position: number;
}

/**
 * Kopfzeilen und ihre Positionen zu ganzen Rüstlisten zusammenfügen.
 *
 * ZWEI ABFRAGEN, NICHT EINE JE KOPF. Ein Tag hat eine Handvoll Baustellen;
 * je Baustelle nachzuschlagen wären fünf Abfragen statt zwei, und auf einem
 * Mobilfunknetz im Keller zählt jede einzelne.
 *
 * Die Reihenfolge kommt aus der Spalte `position` und nicht aus der
 * Rückgabereihenfolge der Datenbank: ohne `order by` darf Postgres liefern,
 * wie es ihm passt, und die Liste im Bus stünde jeden Tag anders.
 */
async function zusammensetzen(
  koepfe: WithId<KopfZeile>[],
  companyId: string,
  client?: SupabaseClient,
): Promise<WithId<EinsatzMaterial>[]> {
  if (koepfe.length === 0) return [];

  const [zeilen, angefordert] = await Promise.all([
    abfragen<PositionsZeile>(
      POSITIONEN,
      companyId,
      {
        wo: [{ art: 'in', feld: 'einsatzMaterialId', werte: koepfe.map((k) => k.id) }],
        sortiere: { feld: 'position' },
      },
      client,
    ),
    angefordertJePosition(koepfe.map((k) => k.id), client),
  ]);

  const nachKopf = new Map<string, RuestPosition[]>();
  for (const z of zeilen) {
    const liste = nachKopf.get(z.einsatzMaterialId) ?? [];
    /*
      Nur die Felder, die eine Rüstposition ausmachen. `companyId`,
      `einsatzMaterialId` und `position` sind Buchhaltung der Datenbank; sie
      mitzuführen hiesse, dass sie beim nächsten Speichern wieder mitkämen
      und dort nichts zu suchen hätten.
    */
    const pos: RuestPosition = { id: z.id, name: z.name, menge: z.menge };
    if (z.materialId != null) pos.materialId = z.materialId;
    if (z.einheit != null) pos.einheit = z.einheit;
    const dazu = angefordert.get(`${z.einsatzMaterialId}|${z.id}`);
    if (dazu) pos.angefordert = dazu;
    liste.push(pos);
    nachKopf.set(z.einsatzMaterialId, liste);
  }

  return koepfe.map((k) => ({ ...k, positionen: nachKopf.get(k.id) ?? [] }));
}

/**
 * Was die verknüpften Anforderungen je Position bringen (Runde 6, M5) —
 * über eine Funktion der Datenbank, weil der Monteur von den Anforderungen
 * nur die eigenen liest. Schlüssel: „Liste|Position“.
 */
async function angefordertJePosition(listen: string[], client?: SupabaseClient): Promise<Map<string, number>> {
  const { data, error } = await derClient(client).rpc('ruest_angefordert', { p_listen: listen });
  if (error) throw new Error(error.message);
  const m = new Map<string, number>();
  for (const z of (data ?? []) as { einsatz_material_id: string; position_id: string; menge: number }[]) {
    m.set(`${z.einsatz_material_id}|${z.position_id}`, Number(z.menge) || 0);
  }
  return m;
}

/** Alle Rüstlisten EINES TAGES. */
export async function listEinsatzMaterialForDate(
  companyId: string,
  date: string,
  client?: SupabaseClient,
): Promise<WithId<EinsatzMaterial>[]> {
  const koepfe = await abfragen<KopfZeile>(
    KOPF,
    companyId,
    { wo: [{ art: 'gleich', feld: 'date', wert: date }] },
    client,
  );
  return zusammensetzen(koepfe, companyId, client);
}

/**
 * Dasselbe, live — für die Planung, die auch die Einteilung live hält.
 *
 * EIGENES ABONNEMENT STATT `abonnieren`, und zwar aus einem Grund: eine
 * Rüstliste besteht aus zwei Tabellen, der allgemeine Weg meldet aber
 * einzelne Zeilen einer einzigen. Hier wird deshalb der KOPF beobachtet und
 * bei jeder Meldung der ganze Tag neu geholt.
 *
 * DAS TRÄGT NUR, WEIL JEDES SCHREIBEN DEN KOPF BERÜHRT. `ruestliste_speichern`
 * legt ihn an, ändert ihn oder löscht ihn — auch dann, wenn sich nur eine
 * Position geändert hat, denn zum Schluss räumt es `geladen` auf.
 * `laden_umschalten` schreibt ohnehin nur am Kopf. Gäbe es einen Weg, eine
 * Position ohne den Kopf zu ändern, bliebe diese Ansicht stumm; deshalb ist
 * genau das geprüft (`tests/supabase/modulEinsatz.test.ts`).
 *
 * Nachgefasst wird wie überall einmal: `SUBSCRIBED` sagt, dass der Kanal
 * steht, nicht dass die Datenbank schon meldet.
 */
export function subscribeEinsatzMaterialForDate(
  companyId: string,
  date: string,
  cb: (rows: WithId<EinsatzMaterial>[]) => void,
  onError: (e: Error) => void,
  client?: SupabaseClient,
): () => void {
  const c = derClient(client);
  let gestoppt = false;
  let laeuft: Promise<void> | null = null;
  let nochmal = false;
  let nachfassen: ReturnType<typeof setTimeout> | undefined;

  /*
    Meldungen werden zusammengefasst, nicht gestapelt. Ein Speichern löst
    mehrere Änderungen am Kopf aus; liefen die Nachladungen nebeneinander,
    könnte die ältere als letzte zurückkommen und die Ansicht auf einen
    überholten Stand zurückwerfen.
  */
  const anstossen = (): void => {
    if (laeuft) {
      nochmal = true;
      return;
    }
    laeuft = listEinsatzMaterialForDate(companyId, date, c)
      .then((zeilen) => {
        if (!gestoppt) cb(zeilen);
      })
      .catch((e: unknown) => {
        if (!gestoppt) onError(e as Error);
      })
      .finally(() => {
        laeuft = null;
        if (nochmal && !gestoppt) {
          nochmal = false;
          anstossen();
        }
      });
  };

  // Wiederaufbau wie überall — siehe `kanalHalten`.
  const stoppKanal = kanalHalten({
    tabelle: KOPF,
    filter: `company_id=eq.${companyId}`,
    beiAenderung: () => anstossen(),
    beiEigener: () => anstossen(),
    beiBereit: () => {
      anstossen();
      nachfassen = setTimeout(anstossen, NACHFASSEN_MS);
    },
    client: c,
  });

  return () => {
    gestoppt = true;
    if (nachfassen) clearTimeout(nachfassen);
    stoppKanal();
  };
}

/** Die Rüstliste eines einzelnen Einsatzes — oder null, wenn keine geplant ist. */
export async function getEinsatzMaterial(
  companyId: string,
  date: string,
  projectNumber: string,
  client?: SupabaseClient,
): Promise<WithId<EinsatzMaterial> | null> {
  const tag = await listEinsatzMaterialForDate(companyId, date, client);
  return tag.find((r) => r.projectNumber === projectNumber) ?? null;
}

/**
 * Die Liste speichern (Planung).
 *
 * EIN AUFRUF, WEIL ES EIN VORGANG IST. Kopf und Positionen gehören zusammen;
 * getrennt geschrieben stünde nach einem Abbruch ein Kopf ohne Positionen da
 * — eine Rüstliste, die es nicht gibt und die trotzdem angezeigt wird.
 *
 * DIE KENNUNG JEDER POSITION GEHT MIT und wird übernommen. An ihr hängt die
 * Abhakliste `geladen`. Vergäbe die Datenbank eigene Kennungen, verlöre jedes
 * Speichern der Planung sämtliche Haken der Monteure.
 *
 * Die Reihenfolge der Liste wird als `position` mitgeschickt — im Dokument
 * war sie der Platz im Array, in einer Tabelle muss sie eine Spalte sein.
 *
 * Eine Liste ohne Positionen wird GELÖSCHT, nicht leer gespeichert. Sonst
 * bliebe für jeden je geplanten Einsatz ein leerer Kopf liegen, und die
 * Startseite müsste zwischen „keine Liste" und „leere Liste" unterscheiden,
 * ohne dass der Unterschied jemandem etwas sagt.
 */
export async function saveEinsatzMaterial(
  companyId: string,
  date: string,
  projectNumber: string,
  positionen: RuestPosition[],
  uids: string[],
  updatedBy: string,
  client?: SupabaseClient,
  /**
   * Auf welcher Liste die Eingabe beruht (P1): weicht die gespeicherte ab,
   * wird nichts geschrieben und `PaarGeaendert` geworfen. Ohne Angabe wird
   * nicht geprüft — wie bisher.
   */
  grundlage?: ListenZeile[],
): Promise<void> {
  /*
    Der Betrieb steht im Anmeldekontext, die Datenbankfunktion holt ihn sich
    dort (`app.arbeitsbetrieb()` — beim Support der Betrieb des Einblicks).
    Der Parameter bleibt trotzdem in der Signatur: sie ist der Vertrag mit
    den Ansichten (`tests/unit/datenschichtVertrag.test.ts`), und ihn zu
    ändern wäre eine Änderung an jeder Aufrufstelle für nichts.
  */
  void companyId;

  const { error } = await derClient(client).rpc('ruestliste_speichern', {
    p_datum: date,
    p_baustelle: projectNumber,
    p_positionen: positionen.map((p, i) => ({
      id: p.id,
      position: i,
      material_id: p.materialId ?? null,
      name: p.name,
      menge: p.menge,
      einheit: p.einheit ?? null,
      // M5: die Anforderung über die Fehlmenge entsteht im selben Zug.
      ...(p.anfordern && p.anfordern.menge > 0
        ? {
            anfordern: {
              menge: p.anfordern.menge,
              user_id: p.anfordern.userId,
              user_name: p.anfordern.userName,
              note: p.anfordern.note,
              schon: p.anfordern.schon,
            },
          }
        : {}),
    })),
    p_uids: uids,
    p_von: updatedBy,
    ...(grundlage ? { p_grundlage: { liste: grundlage } } : {}),
  });
  if (error) throw paarGeaendertAus(error) ?? new Error(error.message);
}

/**
 * Eine Position ab- oder wieder aufhaken — das darf der Monteur.
 *
 * Geschrieben wird AUSSCHLIESSLICH an `geladen`. Das ist keine Stilfrage:
 * der Trigger `app.ruestliste_geschuetzt` lässt dem eingeteilten Monteur
 * genau dieses eine Feld und sonst nichts.
 *
 * Die Zeit kommt aus der Datenbank, nicht mehr vom Gerät. In Firestore war
 * ein Serverzeitstempel in einer verschachtelten Karte nicht zu haben; hier
 * schon, und „eingeladen von Max, 06:12" stimmt damit auch, wenn die Uhr des
 * Telefons falsch geht.
 */
export async function ladenUmschalten(
  companyId: string,
  date: string,
  projectNumber: string,
  positionId: string,
  an: boolean,
  vonName: string,
  client?: SupabaseClient,
  /** Der Quellort beim Abhaken (M04a): ein Fahrzeuglager; leer = Hauptlager, der Aufruf wie bisher. */
  ortId?: string | null,
): Promise<number> {
  /*
    Der Betrieb steht im Anmeldekontext, die Datenbankfunktion holt ihn sich
    dort (`app.arbeitsbetrieb()` — beim Support der Betrieb des Einblicks).
    Der Parameter bleibt trotzdem in der Signatur: sie ist der Vertrag mit
    den Ansichten (`tests/unit/datenschichtVertrag.test.ts`), und ihn zu
    ändern wäre eine Änderung an jeder Aufrufstelle für nichts.
  */
  void companyId;

  const { data, error } = await derClient(client).rpc('laden_umschalten', {
    p_datum: date,
    p_baustelle: projectNumber,
    p_position: positionId,
    p_an: an,
    p_von: vonName,
    ...(ortId ? { p_ort: ortId } : {}),
  });
  if (error) throw new Error(error.message);
  // Die gebuchte Menge — für „1 Stk abgebucht“ (Runde 3, G15).
  return Number(data ?? 0) || 0;
}
