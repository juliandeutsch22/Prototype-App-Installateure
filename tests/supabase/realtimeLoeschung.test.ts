/**
 * Löschereignisse über die Betriebsgrenze (Verdacht S-4, Durchsicht 23.11.2026).
 *
 * DER VERDACHT. Zehn Tabellen stehen in der Veröffentlichung `supabase_realtime`
 * und tragen `REPLICA IDENTITY FULL`. Für eine gelöschte Zeile gibt es keine
 * Zeile mehr, an der der Zeilenschutz prüfen könnte, wer sie sehen darf. Die
 * Vermutung aus der Durchsicht: Supabase liefert das Löschereignis (mit dem
 * Primärschlüssel) dann an JEDEN Abonnenten der Tabelle — auch an ein Konto
 * eines anderen Betriebs, wenn es ohne Filter abonniert.
 *
 * WARUM AM ECHTEN STAPEL. Ob ein Ereignis die Betriebsgrenze überschreitet,
 * entscheidet der Realtime-Server, nicht unser Code; ein nachgebauter Kanal
 * prüfte nur unsere Annahme über ihn.
 *
 * Jede Negativprüfung hat ihre Positivprobe am selben Kanal (siehe
 * `abonnements.test.ts`, „bleibtDraussen“): ein totes Abonnement meldet auch
 * nichts. Deshalb hört hier neben dem fremden Konto immer ein Konto des
 * löschenden Betriebs mit — kommt bei ihm nichts an, war die Prüfung nichts wert.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { admin, betriebAnlegen, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';

const BETRIEB = 'rtl-a';
const FREMD = 'rtl-b';

let eigen: Konto;
let fremd: Konto;
const kanaele: { konto: Konto; kanal: RealtimeChannel }[] = [];

const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  eigen = await konto(BETRIEB, 'Geschäftsführung', 'eigen');
  fremd = await konto(FREMD, 'Geschäftsführung', 'fremd');
}, 120_000);

afterAll(async () => {
  for (const { konto: k, kanal } of kanaele) await k.client.removeChannel(kanal);
});

interface Ereignis { eventType: string; old: Record<string, unknown> }

/**
 * Hört auf Löschungen einer Tabelle — mit oder ohne Filter — und sammelt sie.
 *
 * `abgewiesen`: die Datenbank hat das Abo nicht angenommen. Realtime meldet
 * dafür KEIN `CHANNEL_ERROR`: zuerst kommt `SUBSCRIBED` (der Kanal steht),
 * danach eine Systemmeldung der Erweiterung `postgres_changes` — „ok“, wenn
 * das Abo angenommen ist, „error“, wenn nicht (am Stapel gesehen). Gewartet
 * wird deshalb auf diese Systemmeldung.
 */
async function hoeren(
  k: Konto, tabelle: string, filter?: string,
): Promise<Ereignis[] & { abgewiesen?: boolean }> {
  const gesammelt: Ereignis[] & { abgewiesen?: boolean } = [];
  let antwort: 'ok' | 'error' | null = null;
  const kanal = k.client
    .channel(`rtl-${tabelle}-${k.betrieb}-${filter ? 'f' : 'o'}-${crypto.randomUUID().slice(0, 6)}`)
    .on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: tabelle, ...(filter ? { filter } : {}) },
      (n) => gesammelt.push(n as unknown as Ereignis),
    )
    .on('system', {}, (m: { status?: string; extension?: string }) => {
      if (m?.extension !== 'postgres_changes') return;
      antwort = m.status === 'ok' ? 'ok' : 'error';
    })
    .subscribe();
  kanaele.push({ konto: k, kanal });
  for (let i = 0; i < 150 && antwort === null; i += 1) await warte(100);
  expect(antwort, `Keine Antwort der Datenbank auf das Abo auf ${tabelle}`).not.toBeNull();
  gesammelt.abgewiesen = antwort === 'error';
  return gesammelt;
}

async function aufEreignis(liste: Ereignis[], id: string, ms = 15_000): Promise<boolean> {
  for (let i = 0; i < ms / 100; i += 1) {
    if (liste.some((e) => e.old?.id === id)) return true;
    await warte(100);
  }
  return false;
}

/**
 * Wartet, bis der Kanal wirklich zustellt: Probelöschungen, bis eine ankommt.
 *
 * `SUBSCRIBED` heißt nicht, dass die Datenbank schon meldet, und eine feste
 * Wartezeit reicht nicht: Am 26.12.2026 lief dem Realtime-Dienst des Stapels
 * unter Last die Abfrage in sein Zeitlimit (`PoolingReplicationError`). Er
 * setzte neu auf, und die Löschung aus den Sekunden davor war verloren — die
 * Prüfung wurde rot, ohne dass es an der Betriebsgrenze lag.
 */
async function zustellungAbwarten(liste: Ereignis[]): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    const { data, error } = await admin.from('materials').insert({ company_id: BETRIEB, name: 'Anlaufprobe' }).select('id').single();
    expect(error).toBeNull();
    const id = (data as { id: string }).id;
    expect((await admin.from('materials').delete().eq('id', id)).error).toBeNull();
    if (await aufEreignis(liste, id, 3000)) return;
  }
  throw new Error('Realtime stellt nach 60 s noch keine Löschung zu — der Dienst steht, nicht die Betriebsgrenze.');
}

describe('Realtime: Löschereignisse bleiben im Betrieb', () => {
  it('ein fremdes Konto bekommt die Löschung eines Artikels weder ohne Filter noch mit fremdem Filter', async () => {
    const eigenGefiltert = await hoeren(eigen, 'materials', `company_id=eq.${BETRIEB}`);
    expect(eigenGefiltert.abgewiesen, 'Das Abo der App (eigener Betrieb) wurde abgewiesen').toBe(false);
    const fremdOhne = await hoeren(fremd, 'materials');
    const fremdMitFremdemFilter = await hoeren(fremd, 'materials', `company_id=eq.${BETRIEB}`);
    const fremdGefiltert = await hoeren(fremd, 'materials', `company_id=eq.${FREMD}`);
    expect(fremdGefiltert.abgewiesen, 'Das Abo des fremden Betriebs auf sich selbst wurde abgewiesen').toBe(false);
    await zustellungAbwarten(eigenGefiltert);

    const { data, error } = await admin
      .from('materials')
      .insert({ company_id: BETRIEB, name: 'Löschprobe Kupferrohr' })
      .select('id')
      .single();
    expect(error).toBeNull();
    const id = (data as { id: string }).id;
    await warte(1000);
    const { error: weg } = await admin.from('materials').delete().eq('id', id);
    expect(weg).toBeNull();

    // Positivprobe: der Betrieb selbst hört die Löschung über das Abo der App.
    expect(await aufEreignis(eigenGefiltert, id), 'Der eigene Betrieb hat die Löschung nicht gehört — Prüfung ohne Aussage').toBe(true);

    await warte(3000);
    expect(fremdOhne.map((e) => e.old?.id), 'Löschung kam ohne Filter beim fremden Betrieb an').not.toContain(id);
    expect(fremdMitFremdemFilter.map((e) => e.old?.id), 'Löschung kam mit dem Filter auf den fremden Betrieb an').not.toContain(id);
    expect(fremdGefiltert.map((e) => e.old?.id)).not.toContain(id);
  }, 120_000);

  /*
    DIE TÜR, NICHT NUR DAS ERGEBNIS. Dass oben nichts ankommt, könnte auch an
    der Zeit liegen. Hier steht die Ursache: ein Abo auf eine Tabelle des
    Betriebs, das nicht auf den eigenen Betrieb (oder das eigene Konto)
    gefiltert ist, nimmt die Datenbank gar nicht erst an.
  */
  it('weist ein Abo ohne Filter und eines mit fremdem Filter ab — das Abo auf das eigene Konto nicht', async () => {
    expect((await hoeren(fremd, 'time_entries')).abgewiesen).toBe(true);
    expect((await hoeren(fremd, 'invoices', `company_id=eq.${BETRIEB}`)).abgewiesen).toBe(true);
    expect((await hoeren(fremd, 'user_prefs', `user_id=eq.${eigen.uid}`)).abgewiesen).toBe(true);
    expect((await hoeren(fremd, 'user_prefs', `user_id=eq.${fremd.uid}`)).abgewiesen).toBe(false);
    expect((await hoeren(eigen, 'invoices', `company_id=eq.${BETRIEB}`)).abgewiesen).toBe(false);
  }, 60_000);

  /*
    BLEIBT GLEICH: DER SUPPORTZUGANG HÖRT DEN BETRIEB, DEN ER GERADE EINSIEHT.
    Ein Plattformkonto hat keinen Betrieb im Token; im Einblick liest es den
    Betrieb der laufenden Freigabe (`app.supportbetrieb()`), und so hört es
    auch. Ohne laufenden Einblick und für einen anderen Betrieb nicht.
  */
  it('nimmt im Supportzugang das Abo auf den eingesehenen Betrieb an, ohne Einblick nicht', async () => {
    const plattform = await plattformkonto('rtl-support');
    expect((await hoeren(plattform, 'materials', `company_id=eq.${BETRIEB}`)).abgewiesen).toBe(true);

    await admin.from('support_freigaben').delete().eq('company_id', BETRIEB);
    const { data, error } = await eigen.client.from('support_freigaben').insert({
      company_id: BETRIEB, gewaehrt_von: eigen.uid, grund: 'Echtzeit im Einblick prüfen', stufe: 'ansehen',
      gilt_bis: new Date(Date.now() + 3_600_000).toISOString(),
    }).select('id').single();
    expect(error).toBeNull();
    await einblickBeginnen(plattform, BETRIEB, (data as { id: string }).id);

    expect((await hoeren(plattform, 'materials', `company_id=eq.${BETRIEB}`)).abgewiesen).toBe(false);
    expect((await hoeren(plattform, 'materials', `company_id=eq.${FREMD}`)).abgewiesen).toBe(true);
    expect((await hoeren(plattform, 'materials')).abgewiesen).toBe(true);
    // Zurücknehmen: eine offene Freigabe stünde sonst in den Prüfungen danach (`supportzugang.test.ts`).
    await admin.from('support_freigaben').update({ widerrufen_am: new Date().toISOString() }).eq('id', (data as { id: string }).id);
  }, 60_000);
});
