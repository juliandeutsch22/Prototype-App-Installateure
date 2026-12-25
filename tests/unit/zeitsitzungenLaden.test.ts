// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Zeitsitzung } from '@/lib/zeitsitzung';
const antworten: { data: Zeitsitzung[] | null; error: { message: string } | null; count: number | null }[] = [];
const vorgemerkt = vi.fn(async (): Promise<unknown[]> => []);
const senden = vi.fn(async (a: unknown): Promise<string> => { void a; return 'confirmed'; });
const ablegen = vi.fn(async (a: unknown) => { void a; });
vi.mock('@/lib/db/pg/ohneEmpfang', () => ({ wartendeVorgaenge: () => vorgemerkt(), vorgangOhneEmpfang: (a: unknown) => senden(a), vormerken: (a: unknown) => ablegen(a) }));
vi.mock('@/lib/db/pg/kern', () => ({ derClient: () => {
  const abfrage = { select: () => abfrage, eq: () => abfrage, neq: () => abfrage, order: () => abfrage, limit: () => abfrage, gt: () => abfrage,
    then: (f: (a: unknown) => unknown) => Promise.resolve(antworten.shift()).then(f) };
  return { from: () => abfrage };
} }));
import { timerMerken, timerSenden, zeitsitzungenLaden } from '@/lib/db/zeitsitzungen';
import { timerEntwurfMerken, timerSchritteLesen, timerSchrittMerken } from '@/lib/zeitsitzungSpeicher';
const sitzung = (i: number): Zeitsitzung => ({ id: String(i).padStart(6,'0'), company_id: 'c', user_id: 'u', stand: 'beendet', revision: 2,
  segmente: [], aktualisiert_am: '2026-11-08T07:00:00Z', erinnert_am: null, abgeschlossen: false });
beforeEach(() => { antworten.length = 0; localStorage.clear(); vorgemerkt.mockReset().mockResolvedValue([]); ablegen.mockClear(); senden.mockClear(); });
describe('Alle offenen Zeitsitzungen, auch ohne Verbindung', () => {
  it('liest über das Seitenlimit des Servers hinaus, ohne offene Abschnitte zu verlieren', async () => {
    const alle = Array.from({ length: 501 }, (_, i) => sitzung(i));
    antworten.push({ data: alle.slice(0,500), error: null, count: 501 }, { data: alle.slice(500), error: null, count: 1 });
    expect(await zeitsitzungenLaden('c','u')).toHaveLength(501);
  });
  it('ein Netzabbruch zeigt den letzten vollständigen Stand samt vorgemerkt weitergeführtem Timer', async () => {
    const alt = { ...sitzung(1), stand: 'laeuft' as const, revision: 1, segmente: [{ id: 'seg', art: 'arbeit' as const, von: '2026-11-08T07:00:00Z', baustelle: '' }] };
    timerMerken('c','u',[alt]);
    antworten.push({ data: null, error: { message: 'TypeError: Failed to fetch' }, count: null });
    vorgemerkt.mockResolvedValue([{ uid: 'u', daten: { funktion: 'zeit_timer_befehl', parameter: { p_id: alt.id, p_befehl: 'cmd', p_revision: 1, p_art: 'stop', p_zeit: '2026-11-08T09:00:00Z', p_baustelle: '' } } }]);
    const geladen = await zeitsitzungenLaden('c','u');
    expect(geladen[0].stand).toBe('beendet'); expect(geladen[0].segmente[0].bis).toBe('2026-11-08T09:00:00Z');
  });
  it('ein Rechtefehler wird nicht als „offline“ mit einem alten Stand verdeckt', async () => {
    timerMerken('c','u',[sitzung(1)]);
    antworten.push({ data: null, error: { message: 'Zugriff verweigert' }, count: null });
    await expect(zeitsitzungenLaden('c','u')).rejects.toThrow('Zugriff verweigert');
  });
  /*
    EIN GEBUCHTER ZEITRAUM IST GANZ VORGEMERKT (E73): wartet die Buchung von
    Arbeit, Pause, Arbeit im Ausgangsfach, stehen beide Arbeitsabschnitte als
    vorgemerkt da — sonst böte die Liste den zweiten noch einmal zum Buchen an.
    Gegenprobe: mit der Markierung nur des ersten Abschnitts rot.
  */
  it('ein vorgemerkter Zeitraum markiert alle seine Arbeitsabschnitte', async () => {
    const s = { ...sitzung(1), segmente: [
      { id: 'a', art: 'arbeit' as const, von: '2026-11-08T06:00:00Z', bis: '2026-11-08T11:00:00Z', baustelle: 'B-1' },
      { id: 'p', art: 'pause' as const, von: '2026-11-08T11:00:00Z', bis: '2026-11-08T11:30:00Z', baustelle: 'B-1' },
      { id: 'b', art: 'arbeit' as const, von: '2026-11-08T11:30:00Z', bis: '2026-11-08T15:00:00Z', baustelle: 'B-1' },
      { id: 'c', art: 'arbeit' as const, von: '2026-11-08T15:00:00Z', bis: '2026-11-08T16:00:00Z', baustelle: 'B-2' },
    ] };
    timerEntwurfMerken({ kennung: 'k1', art: 'buchen', companyId: 'c', uid: 'u', segment: 0, bis: 2, basis: s, eintrag: {}, angelegtAm: 1 });
    antworten.push({ data: [s], error: null, count: 1 });
    vorgemerkt.mockResolvedValue([{ uid: 'u', daten: { funktion: 'zeit_timer_zeitraum_buchen', parameter: {}, timer: { uid: 'u', companyId: 'c', kennung: 'k1' } } }]);
    const [geladen] = await zeitsitzungenLaden('c','u');
    expect(geladen.segmente.map((v) => !!v.vorgemerkt)).toEqual([true, false, true, false]);
  });
});

/*
  DIE SEITE LÄDT NEU, WÄHREND DER SCHRITT NOCH ABGELEGT WIRD (25.12.2026).
  „Pause“ stand schon da, im Ausgangsfach lag sie noch nicht: nach dem
  Neuladen lief die Uhr weiter. Gefunden im Durchklick unter Last.
*/
describe('Ein angezeigter Schritt übersteht das Neuladen im selben Augenblick', () => {
  const laufend = { ...sitzung(1), stand: 'laeuft' as const, revision: 1, segmente: [{ id: 'seg', art: 'arbeit' as const, von: '2026-11-08T07:00:00Z', baustelle: '' }] };
  const pause = { p_id: laufend.id, p_befehl: 'cmd', p_revision: 1, p_art: 'pause' as const, p_zeit: '2026-11-08T09:00:00Z', p_baustelle: '' };
  const imFach = { uid: 'u', daten: { funktion: 'zeit_timer_befehl', parameter: pause } };

  it('steht er noch nicht im Fach, wird er vorgemerkt und gilt gleich', async () => {
    timerSchrittMerken('c', 'u', pause);
    ablegen.mockImplementationOnce(async () => { vorgemerkt.mockResolvedValue([imFach]); });
    antworten.push({ data: [laufend], error: null, count: 1 });
    expect((await zeitsitzungenLaden('c', 'u'))[0].stand).toBe('pause');
    expect(ablegen).toHaveBeenCalledWith({ art: 'aufruf', tabelle: 'zeitsitzungen', zeile: laufend.id, daten: { funktion: 'zeit_timer_befehl', parameter: pause } });
    expect(timerSchritteLesen('c', 'u')).toEqual([]);
  });
  it('liegt er schon im Fach, geht er nicht ein zweites Mal hinein', async () => {
    timerSchrittMerken('c', 'u', pause);
    vorgemerkt.mockResolvedValue([imFach]);
    antworten.push({ data: [laufend], error: null, count: 1 });
    expect((await zeitsitzungenLaden('c', 'u'))[0].stand).toBe('pause');
    expect(ablegen).not.toHaveBeenCalled();
    expect(timerSchritteLesen('c', 'u')).toEqual([]);
  });
  it('gehört er einer anderen Person am selben Gerät, bleibt er liegen', async () => {
    timerSchrittMerken('c', 'anders', pause);
    antworten.push({ data: [laufend], error: null, count: 1 });
    expect((await zeitsitzungenLaden('c', 'u'))[0].stand).toBe('laeuft');
    expect(ablegen).not.toHaveBeenCalled();
    expect(timerSchritteLesen('c', 'anders')).toEqual([pause]);
  });
  it('beim Senden ist er gemerkt, bevor irgendetwas wartet, und danach weg — auch nach einer Ablehnung', async () => {
    let fertig = (): void => undefined;
    senden.mockImplementationOnce(() => new Promise((ja) => { fertig = () => ja('confirmed'); }));
    const lauf = timerSenden(pause, 'c', 'u');
    expect(timerSchritteLesen('c', 'u')).toEqual([pause]);
    fertig(); await lauf;
    expect(timerSchritteLesen('c', 'u')).toEqual([]);
    senden.mockRejectedValueOnce(new Error('abgelehnt'));
    await expect(timerSenden(pause, 'c', 'u')).rejects.toThrow('abgelehnt');
    expect(timerSchritteLesen('c', 'u')).toEqual([]);
  });
  it('bleibt gleich: ohne offenen Schritt wird nichts vorgemerkt und das Fach nur einmal gelesen', async () => {
    antworten.push({ data: [laufend], error: null, count: 1 });
    expect((await zeitsitzungenLaden('c', 'u'))[0].stand).toBe('laeuft');
    expect(ablegen).not.toHaveBeenCalled();
    expect(vorgemerkt).toHaveBeenCalledTimes(1);
  });
});
