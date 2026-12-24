import type { KrankmeldungErgebnis } from '@/lib/db/abwesenheiten';

/** Datums- und Ergebnistexte der Abwesenheiten — von mehreren Ansichten geteilt. */

export function fmtTag(iso: string): string {
  if (!iso) return '—';
  return new Date(`${iso}T00:00:00`).toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/** Ein ISO-Tag n Tage verschoben (Mittag in UTC — kein Sprung an der Zeitumstellung). */
function tagVerschoben(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * DAS ENDE EINER EIGENEN KRANKMELDUNG (Durchsicht 23.11.2026, Z-4): selbst
 * ändern darf die Person nur Tage ab „heute − 14“ — dieselbe Grenze wie die
 * Datenbank (`krank_rueckwirkend_pruefen`). `grenze` ist der früheste Tag,
 * `fruehestesEnde` das früheste Ende, auf das sie kürzen kann (der Tag davor),
 * `zuAlt` eine Meldung, deren Ende sie gar nicht mehr selbst ändern kann.
 */
export function eigenesEnde(heute: string, k: { von: string; bis: string }): { grenze: string; fruehestesEnde: string; zuAlt: boolean } {
  const grenze = tagVerschoben(heute, -14);
  const vortag = tagVerschoben(grenze, -1);
  return {
    grenze,
    fruehestesEnde: k.von > vortag ? k.von : vortag,
    zuAlt: tagVerschoben(k.bis, 1) < grenze,
  };
}

export function zeitraumText(von: string, bis: string): string {
  return von === bis ? fmtTag(von) : `${fmtTag(von)} – ${fmtTag(bis)}`;
}

/** Was eine gespeicherte Meldung im Zeitkonto bewirkt hat, in einem Satz. */
export function ergebnisText(e: KrankmeldungErgebnis): string {
  const teile: string[] = [];
  if (e.angelegt) teile.push(`${e.angelegt} ${e.angelegt === 1 ? 'Tag' : 'Tage'} eingetragen`);
  if (e.entfernt) teile.push(`${e.entfernt} ${e.entfernt === 1 ? 'Tag' : 'Tage'} entfernt`);
  if (e.uebersprungen) {
    teile.push(`${e.uebersprungen} übersprungen (dort war schon gebucht)`);
  }
  return teile.length ? teile.join(', ') : 'nichts im Zeitkonto geändert';
}

/**
 * Urlaubstage als Text — „1 Tag", „6,5 Tage", „−2 Tage".
 *
 * Der Anspruch eines Neueintritts ist anteilig und damit oft keine ganze
 * Zahl; mehr als zwei Nachkommastellen sagen aber niemandem etwas.
 */
export function tageText(n: number): string {
  const zahl = new Intl.NumberFormat('de-AT', { maximumFractionDigits: 2 }).format(n);
  return `${zahl.replace('-', '−')} ${Math.abs(n) === 1 ? 'Tag' : 'Tage'}`;
}
