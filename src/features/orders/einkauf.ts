import type { Company, EinkaufPosten, Material, MaterialOrder } from '@/types';
import type { WithId } from '@/lib/db/core';
import { menge as fmtMenge } from '@/lib/menge';
import { todayStr } from '@/lib/time';
import { datumAT, tagKurz } from '@/lib/datum';
import { einheitNorm, einheitWeichtAb } from '@/lib/einheit';

/**
 * Die Einkaufsliste — was nicht im Lager liegt, gesammelt je Grosshändler.
 *
 * GEWÜNSCHT: der Lagerist hakt ab, was da ist; was fehlt, landet auf einer
 * Liste, die das Büro mit einem Klick als PDF oder E-Mail an den Vertreter
 * schickt.
 *
 * WARUM ZUSAMMENGEFASST WIRD. Drei Monteure fordern je zwei Eckventile an —
 * beim Grosshändler ist das EINE Zeile über sechs Stück, nicht drei. Die
 * Baustellen stehen als Kommission daneben, damit die Lieferung sich wieder
 * zuordnen lässt. Geliefert wird dagegen je Anforderung: jede hat ihren
 * Monteur, der eine Meldung bekommt.
 *
 * DAZU DIE EIGENEN POSTEN des Büros (etwa fürs Lager). Sie stehen in
 * derselben Zeile wie gleiche Artikel aus Anforderungen — beim Grosshändler
 * ist es eine Bestellung —, mit „Lager" als Kommission.
 */

/** Die Kommission, unter der eigene Posten auf der Bestellung stehen. */
export const LAGER_KOMMISSION = 'Lager';

/** Eine Zeile der Bestellung beim Grosshändler. */
export interface EinkaufsZeile {
  /** Katalogartikel oder — ohne Katalog — der Name, klein geschrieben. */
  schluessel: string;
  bezeichnung: string;
  artikelnummer?: string;
  einheit?: string;
  menge: number;
  /** Die Baustellen, für die bestellt wird — ohne Doppelte, sortiert. */
  kommissionen: string[];
  /** Die Anforderungen dahinter — für „bestellt" und „geliefert". */
  anforderungen: string[];
  /** Die eigenen Posten dahinter. */
  posten: string[];
  /**
   * Die Anmerkungen der eigenen Posten (Runde 6, G21) — Liefertermin,
   * Lieferadresse, Kommission. Sie sind für den Großhändler geschrieben und
   * gehen deshalb mit auf PDF und E-Mail. Die Notiz einer Anforderung nicht:
   * sie ist für den Monteur („Für den Einsatz am …“).
   */
  anmerkungen: string[];
  /**
   * Stornierte Bestellungen dieser Zeile (M4) — „storniert TT.MM.JJJJ: Grund“.
   * Nur für die Liste, nicht für PDF und E-Mail: der Grund ist fürs Büro.
   */
  stornos?: string[];
  /** Der früheste Tag, bis zu dem es jemand braucht (D1-C3) — für den Liefertermin, nicht für PDF und E-Mail. */
  gebrauchtBis?: string;
}

/** Bestellt und noch nicht da — eine Anforderung oder ein eigener Posten. */
export interface Unterwegs {
  id: string;
  art: 'anforderung' | 'lager';
  bezeichnung: string;
  menge: number;
  einheit?: string;
  /** Wer wartet — der Monteur, oder beim eigenen Posten, wer ihn anlegte. */
  wer?: string;
  /** Die Baustelle der Anforderung; beim eigenen Posten „Lager". */
  kommission?: string;
  notiz?: string;
  bestelltAm?: number | null;
  /** Der Beleg, mit dem bestellt wurde (M-9). */
  bestellungId?: string | null;
  /** Bis wann die Baustelle es braucht ('YYYY-MM-DD'), falls der Monteur es angab. */
  gebrauchtBis?: string;
  /** Erwarteter Liefertermin ('YYYY-MM-DD'), falls eingetragen. */
  liefertermin?: string | null;
  /**
   * Nur beim eigenen Posten, dessen Einheit von der seines Artikels abweicht
   * (M-4: ein Altposten „2 Pkg“ am Artikel in Stk; N-M-1: ein freier Posten
   * mit dem Namen eines Artikels): die Einheit des Artikels. „Geliefert“
   * fragt dann die Menge in dieser Einheit — die Zahl des Postens ist keine
   * Menge des Artikels.
   */
  artikelEinheit?: string;
  /** Dazu die Verpackungseinheit des Artikels — für den Vorschlag, wie viel das ist. */
  artikelPackung?: number | null;
}

/** Was je Grosshändler auf der Liste steht. */
export interface EinkaufsGruppe {
  /** `null`: noch keinem Grosshändler zugeordnet. */
  supplierId: string | null;
  zuBestellen: EinkaufsZeile[];
  /** Bestellt, aber noch nicht eingetroffen — je Anforderung bzw. Posten. */
  unterwegs: Unterwegs[];
}

/**
 * Gehört diese Anforderung auf die Einkaufsliste?
 *
 * Eine verbuchte Zeile nicht (M-14): sie ist abgeholt, der Bestand schon
 * abgezogen. Wer sie zurücksetzte und auf die Liste schickte, bestellte
 * doppelt, und „Geliefert“ wie „Stornieren“ überspringen sie — sie hinge
 * unter „Bestellt — noch nicht da“.
 */
export function aufEinkaufsliste(o: MaterialOrder): boolean {
  return (
    o.transactionType !== 'return' &&
    o.beschaffung === 'einkauf' &&
    !o.geliefertAm &&
    !o.processed &&
    o.status !== 'Erledigt'
  );
}

/** Der Schlüssel, unter dem `app.katalogeintrag` einen Namen sucht: klein, ohne Rand. */
export function namensSchluessel(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Katalogartikel nach Kennung; frei getippte nach Name UND Einheit (M-10):
 * seit die Einheit einer freien Zeile mit auf die Bestellung geht, würden
 * „2 Rolle Hanf“ und „30 m Hanf“ sonst zu „32 Rolle“ zusammengezählt.
 */
function schluesselVon(o: { materialId?: string | null; materialName: string }, einheit?: string | null): string {
  return o.materialId || `name:${o.materialName.trim().toLowerCase()}|${einheitNorm(einheit) ?? ''}`;
}

/**
 * Die offenen Einkäufe, nach Grosshändler — die ohne Grosshändler zuletzt.
 *
 * `katalog` liefert Artikelnummer und Einheit; fehlt ein Artikel darin (freie
 * Anforderung ohne Katalogeintrag), steht nur der Name da.
 *
 * `posten`: die offenen eigenen Posten des Büros.
 *
 * `nummern`: die Nummer des Großhändlers je `materialId|supplierId`
 * (Lieferantenartikel, M03a). BESTELLT WIRD MIT SEINER NUMMER: ist einem
 * Artikel ein zweiter Großhändler als „derselbe Artikel“ zugeordnet, führt
 * der ihn unter seiner eigenen Nummer — die des Stammartikels gehört dem
 * ersten. Ohne Eintrag steht wie bisher die Artikelnummer des Stamms.
 *
 * `nachNamen`: die Einheit des Artikels zu einem frei getippten Namen
 * (`namensSchluessel`), wenn genau ein Artikel so heißt — so bucht
 * „Geliefert“ einen freien Posten (`app.katalogeintrag`, N-M-1).
 */
export function einkaufsliste(
  anforderungen: WithId<MaterialOrder>[],
  katalog: Map<string, Pick<Material, 'articleNumber' | 'unit' | 'verpackungseinheit'>>,
  posten: WithId<EinkaufPosten>[] = [],
  nummern: ReadonlyMap<string, string> = new Map(),
  nachNamen: ReadonlyMap<string, Pick<Material, 'unit' | 'verpackungseinheit'>> = new Map(),
): EinkaufsGruppe[] {
  const gruppen = new Map<string | null, EinkaufsGruppe>();
  const gruppe = (id: string | null) => {
    let g = gruppen.get(id);
    if (!g) {
      g = { supplierId: id, zuBestellen: [], unterwegs: [] };
      gruppen.set(id, g);
    }
    return g;
  };

  const zeile = (
    g: EinkaufsGruppe,
    o: { materialId?: string | null; materialName: string },
    einheit?: string | null,
  ): EinkaufsZeile => {
    const schluessel = schluesselVon(o, einheit);
    let z = g.zuBestellen.find((x) => x.schluessel === schluessel);
    if (!z) {
      const k = o.materialId ? katalog.get(o.materialId) : undefined;
      const beimHaendler = o.materialId && g.supplierId ? nummern.get(`${o.materialId}|${g.supplierId}`) : undefined;
      z = {
        schluessel,
        bezeichnung: o.materialName.trim(),
        artikelnummer: beimHaendler || k?.articleNumber || undefined,
        einheit: k?.unit || einheit || undefined,
        menge: 0,
        kommissionen: [],
        anforderungen: [],
        posten: [],
        anmerkungen: [],
      };
      g.zuBestellen.push(z);
    }
    return z;
  };
  const stornoMerken = (z: EinkaufsZeile, x: { bestellungStorniertAm?: number | null; bestellungStornoGrund?: string | null }) => {
    if (!x.bestellungStorniertAm) return;
    const text = `storniert ${datumAT(new Date(x.bestellungStorniertAm).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' }))}${
      x.bestellungStornoGrund ? `: ${x.bestellungStornoGrund}` : ''}`;
    z.stornos = [...new Set([...(z.stornos ?? []), text])];
  };
  const dazu = (z: EinkaufsZeile, menge: number, kommission?: string) => {
    z.menge = Math.round((z.menge + (Number(menge) || 0)) * 1000) / 1000;
    if (kommission && !z.kommissionen.includes(kommission)) z.kommissionen.push(kommission);
  };

  for (const o of anforderungen) {
    if (!aufEinkaufsliste(o)) continue;
    const g = gruppe(o.supplierId ?? null);
    if (o.bestelltAm) {
      g.unterwegs.push({
        id: o.id,
        art: 'anforderung',
        bezeichnung: o.materialName,
        menge: Number(o.quantity) || 0,
        // M-10: wie auf der Bestellung — mit Katalogartikel dessen Einheit, sonst die getippte.
        einheit: (o.materialId ? katalog.get(o.materialId)?.unit : undefined) || o.einheit || undefined,
        wer: o.userName,
        kommission: o.projectNumber,
        gebrauchtBis: o.gebrauchtBis ?? undefined,
        bestelltAm: o.bestelltAm,
        ...(o.bestellungId ? { bestellungId: o.bestellungId } : {}),
        liefertermin: o.liefertermin ?? null,
      });
      continue;
    }
    // M-10: die Einheit einer frei getippten Anforderung geht mit auf die Bestellung.
    const z = zeile(g, o, o.einheit);
    dazu(z, o.quantity, o.projectNumber);
    z.anforderungen.push(o.id);
    if (o.gebrauchtBis && !(z.gebrauchtBis && z.gebrauchtBis <= o.gebrauchtBis)) z.gebrauchtBis = o.gebrauchtBis;
    stornoMerken(z, o);
  }

  for (const p of posten) {
    if (p.geliefertAm) continue;
    const g = gruppe(p.supplierId ?? null);
    if (p.bestelltAm) {
      const artikel = p.materialId ? katalog.get(p.materialId) : nachNamen.get(namensSchluessel(p.materialName));
      g.unterwegs.push({
        id: p.id,
        art: 'lager',
        bezeichnung: p.materialName,
        menge: Number(p.menge) || 0,
        einheit: p.einheit ?? undefined,
        ...(artikel?.unit && einheitWeichtAb(p.einheit, artikel.unit)
          ? { artikelEinheit: artikel.unit, artikelPackung: artikel.verpackungseinheit ?? null } : {}),
        wer: p.angelegtVonName ?? undefined,
        kommission: LAGER_KOMMISSION,
        notiz: p.notiz ?? undefined,
        bestelltAm: p.bestelltAm,
        ...(p.bestellungId ? { bestellungId: p.bestellungId } : {}),
        liefertermin: p.liefertermin ?? null,
      });
      continue;
    }
    const z = zeile(g, p, p.einheit);
    dazu(z, p.menge, LAGER_KOMMISSION);
    z.posten.push(p.id);
    stornoMerken(z, p);
    const anmerkung = p.notiz?.trim();
    if (anmerkung && !z.anmerkungen.includes(anmerkung)) z.anmerkungen.push(anmerkung);
  }

  for (const g of gruppen.values()) {
    g.zuBestellen.sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, 'de'));
    for (const z of g.zuBestellen) z.kommissionen.sort();
  }
  return [...gruppen.values()].sort((a, b) =>
    a.supplierId === null ? 1 : b.supplierId === null ? -1 : 0,
  );
}

/** „Anmerkung: …“ zu einer Zeile — leer, wenn es keine gibt. Dieselbe Form in Text, PDF und Liste. */
export function anmerkungText(z: Pick<EinkaufsZeile, 'anmerkungen'>, davor = ''): string {
  return z.anmerkungen.length ? `${davor}Anmerkung: ${z.anmerkungen.join('; ')}` : '';
}

/** Die Bestellung als Text — für die E-Mail und zum Kopieren. */
export function bestellText(o: {
  company: Pick<Company, 'name' | 'addressLine' | 'contactLine'>;
  kundennummer?: string | null;
  zeilen: EinkaufsZeile[];
  datum: string;
  besteller?: string;
  /** Der Beleg (M-9): Nummer, Lieferort und Wunschtermin, wie sie auch auf dem PDF stehen. */
  nummer?: string;
  lieferort?: string;
  wunschtermin?: string;
}): string {
  const kunde = o.kundennummer ? ` (Kundennummer ${o.kundennummer})` : '';
  const kopf = [
    'Sehr geehrte Damen und Herren,',
    '',
    o.nummer ? `unsere Bestellung ${o.nummer} vom ${o.datum}${kunde}:` : `wir bestellen am ${o.datum}${kunde}:`,
    '',
  ];
  const zeilen = o.zeilen.map((z) => {
    const menge = `${fmtMenge(z.menge)}${z.einheit ? ` ${z.einheit}` : ''}`;
    const nr = z.artikelnummer ? `Art.-Nr. ${z.artikelnummer} – ` : '';
    const kommission = z.kommissionen.length ? ` (Kommission ${z.kommissionen.join(', ')})` : '';
    return `- ${menge} × ${nr}${z.bezeichnung}${kommission}${anmerkungText(z, ' – ')}`;
  });
  const angaben = [
    o.lieferort ? `Lieferort: ${o.lieferort}` : '',
    o.wunschtermin ? `Gewünschter Liefertermin: ${o.wunschtermin}` : '',
  ].filter(Boolean);
  const fuss = [
    ...(angaben.length ? ['', ...angaben] : []),
    '',
    'Bitte um kurze Bestätigung mit Liefertermin.',
    '',
    'Mit freundlichen Grüßen',
    o.besteller?.trim() || '',
    o.company.name,
    o.company.addressLine ?? '',
    o.company.contactLine ?? '',
  ].filter((z, i, alle) => z !== '' || alle[i - 1] !== '');
  return [...kopf, ...zeilen, ...fuss].join('\n').trim();
}

/**
 * Wie lang ein `mailto:` sein darf, bevor Mailprogramme ihn abschneiden.
 *
 * Eine feste Grenze gibt es nicht; die knappsten Mailprogramme (Outlook unter
 * Windows, manche Android-Mailer) schneiden um 2000 Zeichen ab — OHNE
 * Hinweis, und die Bestellung käme mit fehlenden Zeilen beim Vertreter an.
 * Darüber geht der Text deshalb nicht in die Mail, sondern der Hinweis, das
 * PDF anzuhängen. Gemessen ist das nicht; die Grenze liegt bewusst darunter.
 */
export const MAILTO_GRENZE = 1800;

/** Der Link, der das Mailprogramm mit Empfänger, Betreff und Text öffnet. */
export function bestellMail(o: {
  an: string;
  betreff: string;
  text: string;
}): { href: string; gekuerzt: boolean } {
  const baue = (text: string) =>
    // Das „@" bleibt lesbar: manche Mailprogramme lösen `%40` nicht auf.
    `mailto:${encodeURIComponent(o.an.trim()).replace('%40', '@')}?subject=${encodeURIComponent(o.betreff)}&body=${encodeURIComponent(text)}`;
  const voll = baue(o.text);
  if (voll.length <= MAILTO_GRENZE) return { href: voll, gekuerzt: false };
  return {
    href: baue(
      'Sehr geehrte Damen und Herren,\n\nunsere Bestellung finden Sie im Anhang (PDF).\n\nMit freundlichen Grüßen',
    ),
    gekuerzt: true,
  };
}

/** „gebraucht bis Fr 27.12.“ — aus dem Korb des Monteurs (D1-C3). */
export function gebrauchtBisText(tag?: string | null): string {
  return tag ? `gebraucht bis ${tagKurz(tag)}` : '';
}

/** „Liefertermin 03.10.2026“, überschritten mit dem Hinweis dazu. */
export function lieferterminText(termin?: string | null, heute = todayStr()): string {
  if (!termin) return '';
  return termin < heute ? `Liefertermin ${datumAT(termin)} überschritten` : `Liefertermin ${datumAT(termin)}`;
}

/**
 * TRAF DIE AKTION WENIGER ALS GEWOLLT? (Runde 7, R7-M3) Die Datenschicht
 * ändert nur Zeilen, die noch auf dem erwarteten Stand stehen, und sagt, wie
 * viele es waren. Der Rest hat inzwischen jemand anderes erledigt — dafür
 * gibt es keinen Erfolg zu melden, sondern diesen Satz. `undefined`: alles traf.
 */
export function nichtAlleGetroffen(
  getroffen: number,
  gewollt: number,
  keiner: string,
  manche: (rest: number) => string,
): string | undefined {
  if (getroffen >= gewollt) return undefined;
  return getroffen === 0 ? `${keiner} — die Liste zeigt jetzt den neuen Stand.` : manche(gewollt - getroffen);
}

// ---------------------------------------------------------------------------
// Wareneingang im Lager erledigt die Bestellungen mit (M12)
// ---------------------------------------------------------------------------

/** Eine offene Bestellung des Artikels, wie der Wareneingang sie anbietet. */
export interface EingangsBestellung {
  id: string;
  art: 'anforderung' | 'lager';
  menge: number;
  einheit?: string;
  /** Der Monteur — beim eigenen Posten leer. */
  wer?: string;
  /** Baustelle der Anforderung; beim eigenen Posten „Lager“. */
  kommission?: string;
  supplierId?: string | null;
  bestelltAm?: number | null;
  /** Der Beleg, mit dem bestellt wurde (M-9). */
  bestellungId?: string | null;
}

/**
 * Was der Wareneingang anbietet: nur, was BESTELLT ist — was noch auf der
 * Liste steht, kann nicht ankommen. In dieser Reihenfolge erledigt die
 * Datenbank sie auch (`lager_eingang`, `p_bestellungen`): zuerst die
 * Anforderungen, denn dort wartet jemand, dann die eigenen Posten; jeweils
 * die zuerst bestellte zuerst.
 */
export function eingangsBestellungen(
  anforderungen: readonly WithId<MaterialOrder>[],
  posten: readonly WithId<EinkaufPosten>[],
): EingangsBestellung[] {
  const frueher = (a: EingangsBestellung, b: EingangsBestellung) =>
    (a.bestelltAm ?? 0) - (b.bestelltAm ?? 0) || a.id.localeCompare(b.id);
  const a = anforderungen
    .filter((o) => o.bestelltAm && !o.geliefertAm && !o.processed && o.transactionType !== 'return')
    .map((o): EingangsBestellung => ({
      id: o.id, art: 'anforderung', menge: Number(o.quantity) || 0, einheit: o.einheit ?? undefined,
      wer: o.userName || undefined, kommission: o.projectNumber || undefined,
      supplierId: o.supplierId ?? null, bestelltAm: o.bestelltAm,
      ...(o.bestellungId ? { bestellungId: o.bestellungId } : {}),
    }))
    .sort(frueher);
  const p = posten
    .filter((x) => x.bestelltAm && !x.geliefertAm)
    .map((x): EingangsBestellung => ({
      id: x.id, art: 'lager', menge: Number(x.menge) || 0, einheit: x.einheit ?? undefined,
      kommission: LAGER_KOMMISSION, supplierId: x.supplierId ?? null, bestelltAm: x.bestelltAm,
      ...(x.bestellungId ? { bestellungId: x.bestellungId } : {}),
    }))
    .sort(frueher);
  return [...a, ...p];
}

/** Wie sich eine eingehende Menge auf die gewählten Bestellungen verteilt. */
export interface EingangsVerteilung {
  /** Ganz geliefert. */
  ganz: EingangsBestellung[];
  /** Teilweise geliefert — die letzte, für die es nicht mehr reichte. */
  teil?: { bestellung: EingangsBestellung; menge: number };
  /** Gewählt, aber nichts mehr übrig: bleiben bestellt. */
  offen: EingangsBestellung[];
  /** Was über die Bestellungen hinaus kam — geht frei in den Bestand. */
  frei: number;
}

/**
 * Dieselbe Rechnung wie in `lager_eingang`: der Reihe nach, jede ganz, bis
 * die Menge nicht mehr reicht; die nächste wird zur Teillieferung, der Rest
 * frei. Hier nur, damit der Dialog vorher sagt, was geschieht.
 */
export function eingangVerteilen(menge: number, gewaehlt: readonly EingangsBestellung[]): EingangsVerteilung {
  const v: EingangsVerteilung = { ganz: [], offen: [], frei: 0 };
  let rest = Number.isFinite(menge) && menge > 0 ? menge : 0;
  for (const b of gewaehlt) {
    if (rest <= 0) { v.offen.push(b); continue; }
    if (rest >= b.menge) {
      v.ganz.push(b);
      rest = Math.round((rest - b.menge) * 1000) / 1000;
    } else {
      v.teil = { bestellung: b, menge: rest };
      rest = 0;
    }
  }
  v.frei = rest;
  return v;
}
