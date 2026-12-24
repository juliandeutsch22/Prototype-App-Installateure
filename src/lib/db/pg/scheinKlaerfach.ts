/**
 * DAS KLÄRFACH NICHT ANGEKOMMENER SCHEINE (K-6, Kanzlei-Recherche
 * 29.11.2026; `20261130054000_klaerfach_und_erneut_senden.sql`).
 *
 * Ein Schein, den der Server als Schein abgelehnt hat, liegt zuerst gesichert
 * auf dem Gerät (`lib/scheinSicherung.ts`). Sobald Verbindung da ist, geht er
 * ins Klärfach des Betriebs — dort sehen ihn die Buchhaltung und die Führung,
 * und wer ihn gemeldet hat, auch auf einem anderen Gerät. ERST NACH DER
 * BESTÄTIGUNG DES SERVERS geht die Kopie vom Gerät (erst sichern, dann
 * räumen). Gelöscht wird im Klärfach nie, nur abgelegt.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Vormerkung } from '@/lib/sync/ausgangsfach';
import {
  ausKlaerfall, gesicherteScheine, gesichertEntfernen, erneutSendbar, type GesicherterSchein,
} from '@/lib/scheinSicherung';
import { derClient } from './kern';

export interface Klaerfall {
  id: string;
  scheinId: string;
  gemeldetVon: string | null;
  gemeldetVonName: string | null;
  baustelle: string | null;
  kundeName: string | null;
  datum: string | null;
  grund: string;
  vorgaenge: Vormerkung[];
  geraetPruefsumme: string | null;
  gemeldetAm: number;
}

/** Einen gesicherten Schein ins Klärfach legen (oder den offenen Fall ergänzen). */
export async function klaerfallMelden(g: GesicherterSchein, client?: SupabaseClient): Promise<string> {
  const plan = erneutSendbar(g);
  const erster = Math.min(...g.vorgaenge.map((v) => v.angelegt).filter((n) => Number.isFinite(n)));
  const { data, error } = await derClient(client).rpc('schein_klaerfall_melden', {
    p_schein: g.kennung,
    p_vorgaenge: g.vorgaenge,
    p_grund: g.grund,
    p_geraet_pruefsumme: plan.ja ? plan.pruefsumme : null,
    p_erster_versuch: Number.isFinite(erster) ? new Date(erster).toISOString() : null,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

/** Die offenen Fälle, die diese Anmeldung lesen darf — die eigenen, im Büro alle des Betriebs. */
export async function offeneKlaerfaelle(client?: SupabaseClient): Promise<Klaerfall[]> {
  const { data, error } = await derClient(client)
    .from('schein_klaerfaelle')
    .select(SPALTEN)
    .is('erledigt_am', null)
    .order('gemeldet_am', { ascending: false })
    // Ein Fall ist eine Ausnahme; zweihundert offene wären ein anderes Problem — die Liste sagt es dann.
    .limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(alsKlaerfall);
}

const SPALTEN = 'id, schein_id, gemeldet_von, gemeldet_von_name, baustelle, kunde_name, datum, grund, vorgaenge, geraet_pruefsumme, gemeldet_am';

function alsKlaerfall(z: Record<string, unknown>): Klaerfall {
  return {
    id: String(z.id),
    scheinId: String(z.schein_id),
    gemeldetVon: (z.gemeldet_von as string | null) ?? null,
    gemeldetVonName: (z.gemeldet_von_name as string | null) ?? null,
    baustelle: (z.baustelle as string | null) ?? null,
    kundeName: (z.kunde_name as string | null) ?? null,
    datum: (z.datum as string | null) ?? null,
    grund: String(z.grund ?? ''),
    vorgaenge: (z.vorgaenge as Vormerkung[]) ?? [],
    geraetPruefsumme: (z.geraet_pruefsumme as string | null) ?? null,
    gemeldetAm: Date.parse(String(z.gemeldet_am)),
  };
}

/**
 * Der eigene offene Fall eines Scheins im Klärfach — für „Entwurf wieder
 * aufnehmen“, wenn die Kopie vom Gerät schon dorthin gegangen ist (oder der
 * Schein auf einem anderen Gerät entstand). Ohne Netz oder ohne Fall: keiner.
 *
 * Seit `20261224011000_klaerfach_je_person.sql` kann es für einen Schein
 * mehrere geben (Handy und Tablet mit verschiedenen Unterschriften): der
 * neueste, auf den `passt` zutrifft.
 */
export async function eigenerKlaerfall(
  uid: string, kennung: string, passt: (g: GesicherterSchein) => boolean = () => true, client?: SupabaseClient,
): Promise<GesicherterSchein | undefined> {
  try {
    const { data, error } = await derClient(client)
      .from('schein_klaerfaelle')
      .select(SPALTEN)
      .eq('schein_id', kennung)
      .eq('gemeldet_von', uid)
      .is('erledigt_am', null)
      .order('gemeldet_am', { ascending: false });
    if (error) return undefined;
    return ((data ?? []) as Record<string, unknown>[]).map((z) => ausKlaerfall(alsKlaerfall(z))).find(passt);
  } catch {
    return undefined;
  }
}

/** Einen Fall ablegen — er bleibt, mit Zeitpunkt, Name und wie er erledigt wurde. */
export async function klaerfallErledigen(
  id: string,
  wie: 'erneut_gesendet' | 'wieder_aufgenommen' | 'abgelegt',
  client?: SupabaseClient,
): Promise<void> {
  const { error } = await derClient(client).rpc('schein_klaerfall_erledigen', { p_id: id, p_wie: wie });
  if (error) throw new Error(error.message);
}

let laufend: Promise<number> | null = null;

/** Wartet ab, was gerade ins Klärfach hochgeht — wer danach nachsieht, findet den Fall. */
export async function klaerfachRuht(): Promise<void> {
  await laufend?.catch(() => undefined);
}

/**
 * Was dieses Konto auf dem Gerät gesichert hat, ins Klärfach — und erst nach
 * der Bestätigung vom Gerät nehmen. Scheitert es (kein Netz, alte Datenbank),
 * bleibt die Kopie, und der nächste Lauf versucht es wieder. Ein Lauf zur Zeit.
 */
export function klaerfaelleHochladen(uid: string | null, client?: SupabaseClient): Promise<number> {
  if (!uid) return Promise.resolve(0);
  if (laufend) return laufend;
  laufend = (async () => {
    let n = 0;
    /*
      Kam während des Hochladens etwas zur Kopie dazu, geht sie gleich noch
      einmal hinauf: wer das Neue gesichert hat, bekam auf seinen Anstoß nur
      diesen laufenden Lauf zurück. Der Server ergänzt denselben Fall.
    */
    for (let nochmal = true; nochmal;) {
      nochmal = false;
      for (const g of await gesicherteScheine(uid).catch(() => [] as GesicherterSchein[])) {
        // Nur die eigenen: ohne Konto (Vorgänge von vor P1-05) meldet niemand für einen anderen.
        if (g.uid !== uid || g.klaerfallId) continue;
        try {
          await klaerfallMelden(g, client);
          if (await gesichertEntfernen(g)) n += 1;
          else nochmal = true;
        } catch {
          // Bleibt auf dem Gerät — nichts geht verloren.
        }
      }
    }
    return n;
  })();
  return laufend.finally(() => { laufend = null; });
}
