import type { BaustellenAbschnitt, BaustellenListe, OhneEinsatzZeitraum, StartseiteBaustellen, StartseiteBudget } from '@/lib/db/projects';
import type { BaustellenStunden } from '@/lib/db/timeEntries';
import type { Project } from '@/types';
import { BUDGET_AB_PROZENT, budgetStand, endeVorbei, ohneProjektleiter } from '@/features/projects/baustellenLage';

/*
  WIE DIE DATENBANK ANTWORTET (`startseite_baustellen`, `startseite_budget`),
  aus Baustellen der Prüfung gerechnet — mit den Regeln der App. Dass die
  Datenbank dieselben Baustellen in derselben Reihenfolge nennt, prüft
  `tests/supabase/grosseBetriebe.test.ts` mit 520.
*/
const mitId = (p: Project) => ({ ...p, id: p.id ?? p.projectNumber }) as Project & { id: string };
const abschnitt = (alle: Project[], je: number): BaustellenAbschnitt => ({ anzahl: alle.length, zeilen: alle.slice(0, je).map(mitId) });

export function baustellenStand(projekte: Project[], heute: string, je = 3): StartseiteBaustellen {
  return {
    aktiv: projekte.filter((p) => p.status === 'Aktiv').length,
    ende: abschnitt(projekte.filter((p) => endeVorbei(p, heute)).sort((a, b) => a.endDate!.localeCompare(b.endDate!)), je),
    ohneLeitung: abschnitt(projekte.filter(ohneProjektleiter).sort((a, b) => a.projectNumber.localeCompare(b.projectNumber)), je),
  };
}

export function budgetAntwort(projekte: Project[], stunden: Pick<BaustellenStunden, 'projectNumber' | 'art' | 'minuten'>[], je = 3): StartseiteBudget {
  const nahe = budgetStand(projekte.filter((p) => (p.estimatedHours ?? 0) > 0), stunden)
    .filter((b) => b.pct >= BUDGET_AB_PROZENT).sort((a, b) => b.pct - a.pct);
  const ueber = nahe.filter((b) => b.pct > 100).length;
  return {
    ueber,
    nah: nahe.length - ueber,
    zeilen: nahe.slice(0, je).map((b) => {
      const p = projekte.find((x) => x.projectNumber === b.projectNumber)!;
      return { projectNumber: b.projectNumber, customerName: p.customerName ?? '', bezeichnung: p.bezeichnung, estimatedHours: b.estimatedHours, minuten: b.usedMin, pct: b.pct };
    }),
  };
}

/** „Noch einzuplanen“ (`baustellen_ohne_einsatz_zeitraum`): aktiv, kein Einsatz im Zeitraum, nach Kunde. */
export function ohneEinsatzAntwort(
  projekte: Project[], einsaetze: readonly { projectNumber: string; date: string }[],
  von: string, bis: string, suche: string, anzahl: number,
): OhneEinsatzZeitraum {
  const mit = new Set(einsaetze.filter((e) => e.date >= von && e.date <= bis).map((e) => e.projectNumber));
  const offen = projekte.filter((p) => p.status === 'Aktiv' && !mit.has(p.projectNumber))
    .sort((a, b) => (a.customerName ?? '').localeCompare(b.customerName ?? '', 'de') || a.projectNumber.localeCompare(b.projectNumber));
  const woerter = suche.toLowerCase().split(/\s+/).filter(Boolean);
  const treffer = offen.filter((p) => woerter.every((w) => [p.customerName, p.projectNumber, p.bezeichnung].join(' ').toLowerCase().includes(w)));
  return { gesamt: offen.length, treffer: treffer.length, zeilen: treffer.slice(0, anzahl).map(mitId) };
}

/** Die Baustellenliste (`baustellen_liste`) mit `status: 'alle'`: je Status die Zahl aller Treffer und die ersten `anzahl`. */
export function baustellenListeAntwort(projekte: Project[], f: { begriff?: string; anzahl: Record<string, number> }): BaustellenListe {
  const q = (f.begriff ?? '').trim().toLowerCase();
  const treffer = projekte
    .filter((p) => !q || [p.customerName, p.bezeichnung, p.projectNumber, p.address].some((t) => t?.toLowerCase().includes(q)))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || b.projectNumber.localeCompare(a.projectNumber));
  const status = [...new Set(treffer.map((p) => p.status || 'Ohne Status'))];
  const aktiv = projekte.filter((p) => p.status === 'Aktiv').length;
  return {
    gruppen: status.map((st) => {
      const z = treffer.filter((p) => (p.status || 'Ohne Status') === st);
      return { status: st, anzahl: z.length, zeilen: z.slice(0, f.anzahl[st] ?? 20).map(mitId) };
    }),
    aktiv, ende: 0, gesamt: projekte.length, neuesteNummern: [],
  };
}
