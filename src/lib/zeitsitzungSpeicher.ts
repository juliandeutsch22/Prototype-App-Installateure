import type { TimeEntry } from '@/types';
import type { TimerBefehl, Zeitsitzung } from './zeitsitzung';

export interface TimerEntwurf {
  kennung: string;
  art: 'buchen' | 'verwerfen';
  companyId: string;
  uid: string;
  segment: number;
  /** Letzter Arbeitsabschnitt des gebuchten Zeitraums (E73) — fehlt bei Entwürfen einer älteren Fassung: dann nur `segment`. */
  bis?: number;
  basis: Omit<Zeitsitzung, 'entwuerfe'>;
  eintrag?: Partial<TimeEntry>;
  grund?: string;
  fehler?: string;
  angelegtAm: number;
  /** Aus dem Ausgangsfach gelesen, nicht als Bestätigung gespeichert. */
  wartet?: boolean;
}
export const TIMER_STAND_PREFIX = 'senklot.timer.';
export const timerStandKey = (companyId: string, uid: string) => `${TIMER_STAND_PREFIX}${uid}@${companyId}`;
const entwurfPrefix = (companyId: string, uid: string) => `senklot.timerentwurf.${uid}@${companyId}.`;
const entwurfKey = (d: Pick<TimerEntwurf, 'companyId' | 'uid' | 'kennung'>) => entwurfPrefix(d.companyId, d.uid) + d.kennung;

export function timerStandLesen(companyId: string, uid: string): Zeitsitzung[] | null {
  try {
    const a: unknown = JSON.parse(localStorage.getItem(timerStandKey(companyId, uid)) ?? 'null');
    return Array.isArray(a) ? a.filter((s): s is Zeitsitzung => !!s && s.company_id === companyId && s.user_id === uid && Array.isArray(s.segmente)) : null;
  } catch { return null; }
}
export function timerStandMerken(companyId: string, uid: string, sitzungen: Zeitsitzung[]): boolean {
  try { localStorage.setItem(timerStandKey(companyId, uid), JSON.stringify(sitzungen.map((s) => { const basis = { ...s }; delete basis.entwuerfe; return basis; }))); return true; }
  catch { return false; }
}
/** Ein eigener Schlüssel je Versuch verhindert, dass zwei Tabs einander ihre Eingaben überschreiben. */
export function timerEntwurfMerken(d: TimerEntwurf): boolean {
  try { localStorage.setItem(entwurfKey(d), JSON.stringify(d)); return true; } catch { return false; }
}
export function timerEntwuerfeLesen(companyId: string, uid: string): TimerEntwurf[] {
  try {
    const a: TimerEntwurf[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(entwurfPrefix(companyId, uid))) continue;
      try {
        const d = JSON.parse(localStorage.getItem(k) ?? 'null') as TimerEntwurf | null;
        if (d?.companyId === companyId && d.uid === uid && typeof d.kennung === 'string' && d.basis?.id && Number.isInteger(d.segment) && d.segment >= 0) a.push(d);
      } catch { /* Ein beschädigter Entwurf darf die anderen nicht verdecken. */ }
    }
    return a.sort((x, y) => x.angelegtAm - y.angelegtAm || x.kennung.localeCompare(y.kennung));
  } catch { return []; }
}
export function timerEntwurfEntfernen(d: Pick<TimerEntwurf, 'companyId' | 'uid' | 'kennung'>): void {
  try { localStorage.removeItem(entwurfKey(d)); } catch { /* Ein gesperrter Speicher bleibt unverändert. */ }
}
/*
  DER SCHRITT, DER GERADE ANGEZEIGT WIRD. „Pause“ gilt auf dem Bildschirm
  sofort (C4), dauerhaft im Ausgangsfach liegt sie erst einige Millisekunden
  später — IndexedDB schreibt nicht im selben Augenblick. Lud die Seite genau
  dazwischen neu, war die Pause weg und die Uhr lief weiter. `localStorage`
  schreibt sofort; der Eintrag überbrückt nur diese Lücke.
*/
const schrittPrefix = (companyId: string, uid: string) => `senklot.timerschritt.${uid}@${companyId}.`;
export function timerSchrittMerken(companyId: string, uid: string, b: TimerBefehl): void {
  try { localStorage.setItem(schrittPrefix(companyId, uid) + b.p_befehl, JSON.stringify(b)); } catch { /* Ohne Speicher bleibt nur das Ausgangsfach. */ }
}
export function timerSchrittEntfernen(companyId: string, uid: string, befehl: string): void {
  try { localStorage.removeItem(schrittPrefix(companyId, uid) + befehl); } catch { /* Ein gesperrter Speicher bleibt unverändert. */ }
}
export function timerSchritteLesen(companyId: string, uid: string): TimerBefehl[] {
  try {
    const prefix = schrittPrefix(companyId, uid);
    const a: TimerBefehl[] = [];
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(prefix)) continue;
      try {
        const b = JSON.parse(localStorage.getItem(k) ?? 'null') as TimerBefehl | null;
        if (b?.p_id && b.p_befehl === k.slice(prefix.length)) a.push(b);
      } catch { /* Ein beschädigter Eintrag darf die anderen nicht verdecken. */ }
    }
    return a.sort((x, y) => x.p_zeit.localeCompare(y.p_zeit));
  } catch { return []; }
}
/** Nur eine tatsächliche Serverbestätigung entfernt den dazugehörigen Entwurf. */
export function timerAuftragErgebnis(uid: string | undefined, meta: unknown, daten: unknown, fehler?: string): void {
  const m = meta as { uid?: string; companyId?: string; kennung?: string } | undefined;
  if (!uid || m?.uid !== uid || !m.companyId || !m.kennung) return;
  const d = timerEntwuerfeLesen(m.companyId, uid).find((x) => x.kennung === m.kennung);
  if (!d) return;
  if (fehler) { timerEntwurfMerken({ ...d, fehler }); return; }
  const sitzungen = timerStandLesen(m.companyId, uid) ?? [];
  const s = sitzungen.find((x) => x.id === d.basis.id);
  const seg = s?.segmente[d.segment];
  if (s && seg) {
    if (d.art === 'buchen' && typeof daten === 'string') seg.buchung = daten;
    if (d.art === 'verwerfen') seg.verworfen_grund = d.grund;
    delete seg.vorgemerkt;
    s.abgeschlossen = s.segmente.every((x) => x.art === 'pause' || !!x.buchung || !!x.verworfen_grund);
    timerStandMerken(m.companyId, uid, sitzungen);
  }
  timerEntwurfEntfernen(d);
}
