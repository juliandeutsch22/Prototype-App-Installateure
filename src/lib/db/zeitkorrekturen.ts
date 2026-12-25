import type { TimeEntry } from '@/types';
import { abfragen, derClient } from './pg/kern';
import { objektAlsZeile, zeileAlsObjekt } from './pg/felder';
export interface Zeitkorrektur {
  id: string; companyId: string; userId: string; eintragId: string; datum: string;
  stand: 'offen' | 'umgesetzt' | 'abgelehnt' | 'zurueckgezogen'; wunsch: string; vorher: Record<string, unknown>;
  /** Was beantragt ist (Z-6); Anträge von vorher sind Änderungen. */
  art?: 'aendern' | 'nachtrag' | 'loeschen';
  /** Beim Nachtrag die gewünschte Buchung, wie die Datenbank sie führt. */
  entwurf?: Record<string, unknown>;
  entscheidung?: string; entschiedenVon?: string; angelegtAm: number; entschiedenAm?: number;
}
export function zeitkorrekturenLaden(companyId: string, offen: boolean) {
  return abfragen<Zeitkorrektur>('zeitkorrekturen', companyId, { ...(offen ? { wo: [{ art: 'gleich' as const, feld: 'stand', wert: 'offen' }] } : {}), sortiere: { feld: 'angelegtAm', absteigend: true } });
}
export async function zeitkorrekturBeantragen(eintragId: string, wunsch: string, id: string, loeschen = false) {
  const { error } = await derClient().rpc('zeit_korrektur_beantragen', { p_id: id, p_eintrag: eintragId, p_wunsch: wunsch,
    ...(loeschen ? { p_art: 'loeschen' } : {}) });
  if (error) throw new Error(error.message);
}
/** Eine vergessene Zeit im abgeschlossenen Monat (Z-6). `buchungId` wird die Kennung der Buchung — nochmal gesendet bleibt es ein Antrag. */
export async function zeitNachtragBeantragen(id: string, buchungId: string, eintrag: Partial<TimeEntry>, wunsch: string) {
  const { error } = await derClient().rpc('zeit_nachtrag_beantragen', { p_id: id, p_buchung: buchungId,
    p_eintrag: objektAlsZeile('time_entries', eintrag), p_wunsch: wunsch });
  if (error) throw new Error(error.message);
}
/** Die gewünschte Buchung eines Nachtrags für die Maske. */
export function nachtragWerte(a: Zeitkorrektur): Partial<TimeEntry> {
  return zeileAlsObjekt<TimeEntry>('time_entries', a.entwurf ?? {});
}
export async function zeitkorrekturEntscheiden(id: string, stand: string, grund: string, eintrag?: Partial<TimeEntry> | 'loeschen', geaendertAm?: string) {
  const { error } = await derClient().rpc('zeit_korrektur_entscheiden', { p_id: id, p_stand: stand, p_grund: grund,
    p_geaendert_am: geaendertAm ?? null,
    p_eintrag: eintrag === 'loeschen' ? { loeschen: true } : eintrag ? objektAlsZeile('time_entries', eintrag) : null });
  if (error) throw new Error(error.message);
}
export type KorrekturBuchung = TimeEntry & { korrekturStand: string };
export async function korrekturBuchungLaden(id: string): Promise<KorrekturBuchung | null> {
  const { data, error } = await derClient().from('time_entries').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { ...zeileAlsObjekt<TimeEntry>('time_entries', data), korrekturStand: String(data.updated_at) } : null;
}

export async function zeitkorrekturLaden(companyId: string, id: string): Promise<Zeitkorrektur | null> {
  const zeilen = await abfragen<Zeitkorrektur>('zeitkorrekturen', companyId, { wo: [{ art: 'gleich', feld: 'id', wert: id }], grenze: 1 });
  return zeilen[0] ?? null;
}
