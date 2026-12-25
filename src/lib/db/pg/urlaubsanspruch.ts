/**
 * Anpassungen des Urlaubsanspruchs und Hinweise vor der Verjährung — auf Postgres.
 *
 * Geschrieben wird nur über die beiden Datenbankfunktionen: sie prüfen die
 * Rolle und setzen den Namen dessen, der anpasst, aus der Tabelle. Gelesen
 * wird direkt; der Zeilenschutz zeigt der Person die eigenen, dem Büro und
 * den Entscheidenden alle.
 */
import type { UrlaubHinweis, UrlaubsanspruchAnpassung } from '@/types';
import { abfragen, derClient } from './kern';

/**
 * Die geltenden Anpassungen — einer Person oder, ohne `uid`, aller, die der
 * Aufrufer lesen darf. Entfernte zählen nicht und kommen nicht mit.
 */
export function listAnpassungen(companyId: string, uid?: string) {
  return abfragen<UrlaubsanspruchAnpassung>('urlaubsanspruch_anpassungen', companyId, {
    wo: [
      { art: 'leer', feld: 'entferntAm' },
      ...(uid ? [{ art: 'gleich' as const, feld: 'userId', wert: uid }] : []),
    ],
    sortiere: { feld: 'urlaubsjahr' },
    grenze: 1000,
  });
}

export async function anspruchAnpassen(daten: {
  userId: string;
  urlaubsjahr: number;
  tage: number;
  grund: string;
}): Promise<string> {
  const { data, error } = await derClient().rpc('urlaubsanspruch_anpassen', {
    p_user: daten.userId,
    p_urlaubsjahr: daten.urlaubsjahr,
    p_tage: daten.tage,
    p_grund: daten.grund,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function anpassungEntfernen(id: string, grund: string): Promise<void> {
  const { error } = await derClient().rpc('urlaubsanspruch_anpassung_entfernen', {
    p_id: id,
    p_grund: grund,
  });
  if (error) throw new Error(error.message);
}

/**
 * Die geltenden Hinweise vor der Verjährung (Z-12) — einer Person oder, ohne
 * `uid`, aller, die der Aufrufer lesen darf. Der jüngste zuerst.
 */
export function listUrlaubHinweise(companyId: string, uid?: string) {
  return abfragen<UrlaubHinweis>('urlaub_hinweise', companyId, {
    wo: [
      { art: 'leer', feld: 'entferntAm' },
      ...(uid ? [{ art: 'gleich' as const, feld: 'userId', wert: uid }] : []),
    ],
    sortiere: { feld: 'am', absteigend: true },
    grenze: 5000,
  });
}

/** Die Person hat ihre Hinweise gelesen; der Zeitpunkt wird festgehalten. */
export async function urlaubHinweiseGelesen(ids: string[]): Promise<void> {
  const { error } = await derClient().rpc('urlaub_hinweise_gelesen', { p_ids: ids });
  if (error) throw new Error(error.message);
}

/** Ein Hinweis außerhalb der App (Brief, E-Mail). Antwort: war er rechtzeitig? */
export async function urlaubHinweisNachtragen(d: {
  id: string; userId: string; urlaubsjahr: number; erteiltAm: string; vermerk?: string;
}): Promise<boolean> {
  const { data, error } = await derClient().rpc('urlaub_hinweis_nachtragen', {
    p_id: d.id, p_user: d.userId, p_urlaubsjahr: d.urlaubsjahr, p_erteilt_am: d.erteiltAm, p_vermerk: d.vermerk ?? null,
  });
  if (error) throw new Error(error.message);
  return data as boolean;
}

export async function urlaubHinweisEntfernen(id: string, grund: string): Promise<void> {
  const { error } = await derClient().rpc('urlaub_hinweis_entfernen', { p_id: id, p_grund: grund });
  if (error) throw new Error(error.message);
}

/** Was beim Umstellen geschieht — `p_nur_pruefen` fragt es vorher, ohne etwas zu ändern. */
export type UmstellungsFolge = 'bleibt' | 'von_anfang' | 'zurueckgenommen' | 'umgestellt';

/** Das Urlaubsjahr des Betriebs umstellen (Z-11): Arbeitsjahr je Person oder fester Tag. */
export async function urlaubsjahrUmstellen(d: {
  art: 'fest' | 'arbeitsjahr'; tag?: string | null;
  grundlage?: string | null; vereinbartAm?: string | null; nurPruefen?: boolean;
}): Promise<UmstellungsFolge> {
  const { data, error } = await derClient().rpc('urlaubsjahr_umstellen', {
    p_art: d.art, p_tag: d.tag ?? null, p_grundlage: d.grundlage ?? null, p_vereinbart_am: d.vereinbartAm || null,
    p_nur_pruefen: d.nurPruefen === true,
  });
  if (error) throw new Error(error.message);
  return (data as { folge: UmstellungsFolge }).folge;
}
