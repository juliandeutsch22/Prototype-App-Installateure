import type { Invoice, InvoiceDiscount, KorrekturPosition, LeistungsnachweisZeile, RechnungsKopf, SammelTeil } from '@/types';
import { cent } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import type { SammelBaustelle } from '@/lib/db/invoices';
import { gleicheBaustelle } from '@/lib/sammelTeil';
import { discountLabel, type InvoicePosition } from './totals';

/**
 * SAMMELRECHNUNG: MEHRERE BAUSTELLEN AUF EINER RECHNUNG (E-F5, I-G8, M13).
 *
 * Die Vorschau bleibt EINE Liste von Positionen. Der Block einer Baustelle
 * beginnt mit ihrer Zeile (`art: 'baustelle'`), und an dieser Zeile hängt, was
 * nur für sie gilt: Zeitraum und Rabatt. So gelten Summen, Ändern und
 * Entfernen wie auf jeder Rechnung, und kein zweiter Stand kann abweichen.
 */
export interface BaustelleAngabe {
  projectNumber: string;
  von: string;
  bis: string;
  /** Nach Aufwand: der Rabatt der Rechnung gilt. Sonst nur `rabatt`, der Rabatt ihres Angebots. */
  nachAufwand: boolean;
  rabatt?: InvoiceDiscount | null;
}

/** So viele fasst eine Rechnung — dieselbe Grenze wie `app.sammelrechnung_teile`. */
export const MAX_BAUSTELLEN = 200;

type Zeile = Pick<InvoicePosition, 'art' | 'netto' | 'baustelle'>;

export const istSammel = (positionen: readonly Pick<InvoicePosition, 'art'>[]): boolean =>
  positionen[0]?.art === 'baustelle';

export interface Block<Z> {
  angabe: BaustelleAngabe;
  /** Die Stelle ihrer Zeile und die erste nach dem Block. */
  ab: number;
  ende: number;
  zeilen: Z[];
  summe: number;
}

export function bloecke<Z extends Zeile>(positionen: readonly Z[]): Block<Z>[] {
  const liste: Block<Z>[] = [];
  positionen.forEach((z, i) => {
    if (z.baustelle) {
      liste.push({ angabe: z.baustelle, ab: i, ende: i + 1, zeilen: [], summe: 0 });
      return;
    }
    const block = liste[liste.length - 1];
    if (!block) return;
    block.zeilen.push(z);
    block.ende = i + 1;
    if ((z.art ?? 'position') === 'position') block.summe = cent(block.summe + (z.netto || 0));
  });
  return liste;
}

const anteil = (summe: number, r: InvoiceDiscount): number =>
  Math.min(r.mode === 'percent' ? cent(summe * (Math.min(r.value, 100) / 100)) : cent(r.value), Math.max(summe, 0));

/**
 * Der Nachlass je Baustelle. Der Rabatt der Rechnung gilt für das, was nach
 * Aufwand entsteht (wie der Nachlass des Kunden, G-11); eine Pauschale trägt
 * den ihres Angebots. Ein fester Betrag verteilt sich nach den Summen, gerundet
 * am fortlaufenden Anteil: so geht er auf den Cent auf, ohne dass eine kleine
 * letzte Baustelle den Rest aller Rundungen trägt und ins Minus gerät.
 */
export function nachlassJe(liste: readonly Block<Zeile>[], rabatt?: InvoiceDiscount | null): { betrag: number; rabatt: InvoiceDiscount | null }[] {
  const offen = liste.filter((b) => b.angabe.nachAufwand && b.summe > 0);
  const gesamt = cent(offen.reduce((s, b) => s + b.summe, 0));
  const fest = rabatt?.mode === 'amount' ? anteil(gesamt, rabatt) : 0;
  let bisher = 0;
  let verteilt = 0;
  return liste.map((b) => {
    const gilt = b.angabe.nachAufwand ? rabatt : b.angabe.rabatt;
    if (!gilt || !(gilt.value > 0) || b.summe <= 0) return { betrag: 0, rabatt: null };
    if (!b.angabe.nachAufwand || gilt.mode === 'percent') return { betrag: anteil(b.summe, gilt), rabatt: gilt };
    bisher = cent(bisher + b.summe);
    const betrag = cent(cent((fest * bisher) / gesamt) - verteilt);
    verteilt = cent(verteilt + betrag);
    return { betrag, rabatt: { ...gilt, value: betrag } };
  });
}

/** Alle Nachlässe zusammen, wie sie unter den Summen stehen — als fester Betrag, denn die Prozente gelten je Baustelle. */
export function sammelRabatt(positionen: readonly Zeile[], rabatt?: InvoiceDiscount | null): InvoiceDiscount | null {
  const je = nachlassJe(bloecke(positionen), rabatt).filter((n) => n.betrag > 0);
  if (je.length === 0) return null;
  const namen = [...new Set(je.map((n) => n.rabatt?.label?.trim() || ''))];
  return {
    mode: 'amount',
    value: cent(je.reduce((s, n) => s + n.betrag, 0)),
    ...(namen.length === 1 && namen[0] ? { label: namen[0] } : {}),
  };
}

/** Was je Baustelle an die Datenbank geht — die Netto prüft sie selbst nach. */
export function teileAus(positionen: readonly Zeile[], rabatt?: InvoiceDiscount | null): SammelTeil[] {
  const liste = bloecke(positionen);
  const je = nachlassJe(liste, rabatt);
  return liste.map(({ angabe, summe }, i) => ({
    projectNumber: angabe.projectNumber,
    netto: cent(summe - je[i].betrag),
    nachlass: je[i].betrag,
    leistungVon: angabe.von,
    leistungBis: angabe.bis,
    nachAufwand: angabe.nachAufwand,
    rabatt: je[i].rabatt,
  }));
}

/** Der früheste und der späteste Tag aller Baustellen — der Zeitraum der ganzen Rechnung. */
export function gesamtzeitraum(positionen: readonly Zeile[]): { von: string; bis: string } {
  const liste = bloecke(positionen);
  const von = liste.map((b) => b.angabe.von);
  const bis = liste.map((b) => b.angabe.bis);
  // Fehlt einer, fehlt er der Rechnung: die Sperre dafür nennt die Baustelle.
  return von.some((t) => !t) || bis.some((t) => !t)
    ? { von: '', bis: '' }
    : { von: von.sort()[0] ?? '', bis: bis.sort()[bis.length - 1] ?? '' };
}

/** Warum die Sammelrechnung so noch nicht hinausgeht — dieselben Regeln wie `app.sammelrechnung_teile`. */
export function sammelFehler(positionen: readonly Zeile[], rabatt?: InvoiceDiscount | null): string | null {
  const teile = teileAus(positionen, rabatt);
  if (teile.length < 2) return 'Eine Sammelrechnung braucht mindestens zwei Baustellen.';
  if (teile.length > MAX_BAUSTELLEN) return `Eine Sammelrechnung fasst höchstens ${MAX_BAUSTELLEN} Baustellen zusammen.`;
  const ohneTag = teile.find((t) => !t.leistungVon || !t.leistungBis);
  if (ohneTag) return `Für die Baustelle ${ohneTag.projectNumber} fehlt der Leistungszeitraum.`;
  const verdreht = teile.find((t) => t.leistungBis < t.leistungVon);
  if (verdreht) return `Bei der Baustelle ${verdreht.projectNumber} liegt „Leistung bis“ vor „Leistung von“.`;
  const leer = teile.find((t) => t.netto <= 0);
  if (leer) return `Auf die Baustelle ${leer.projectNumber} entfällt noch kein Betrag.`;
  return null;
}

/** Eine Zeile dazu: ans Ende ihrer Baustelle, sonst ans Ende der Rechnung. */
export function zeileDazu(positionen: readonly InvoicePosition[], zeile: InvoicePosition, projectNumber?: string): InvoicePosition[] {
  const ende = bloecke(positionen).find((b) => b.angabe.projectNumber === projectNumber)?.ende ?? positionen.length;
  return [...positionen.slice(0, ende), zeile, ...positionen.slice(ende)];
}

/** Die Belege eines Blocks: was das Zusammenstellen fand, und die Wartungen, deren Zeile noch dasteht. */
export function belegeDesBlocks(belege: Record<string, string[]> | undefined, zeilen: readonly InvoicePosition[]): Record<string, string[]> {
  const wartung = [...new Set(zeilen.flatMap((z) => (z.wartungId ? [z.wartungId] : [])))];
  return { ...belege, ...(wartung.length > 0 ? { wartung } : {}) };
}

/*
  „STORNIEREN UND NEU AUSSTELLEN“ (V6) FÜR EINE SAMMELRECHNUNG: aus dem
  ausgestellten Beleg wird wieder die Vorschau, aus der er entstand.
*/

/** Eine gewählte Baustelle, von der hier nur die Nummer zählt — auf der alten Rechnung ist nichts „offen“. */
export const LEERE_BAUSTELLE: SammelBaustelle = {
  id: '', projectNumber: '', customerName: '', offen: false, scheine: 0, stunden: 0, material: 0, wartungen: 0, pauschale: false,
};

/** Die Positionen der alten Rechnung; an den Zeilen der Baustellen hängen wieder Zeitraum und Rabatt. */
export function positionenDerAlten(alt: Pick<Invoice, 'positions' | 'baustellen'>): InvoicePosition[] {
  const teile = alt.baustellen;
  if (!teile) return alt.positions ?? [];
  let nr = -1;
  return (alt.positions ?? []).map(({ projectNumber: _von, ...zeile }) => {
    void _von;
    if (zeile.art !== 'baustelle') return zeile;
    nr += 1;
    const t = teile[nr];
    return t ? {
      ...zeile,
      baustelle: {
        projectNumber: t.projectNumber, von: t.leistungVon, bis: t.leistungBis, nachAufwand: !!t.nachAufwand, rabatt: t.nachAufwand ? null : t.rabatt ?? null,
      },
    } : zeile;
  });
}

/** Der Rabatt, wie er im Feld stand: Prozente einmal, ein fester Betrag aus seinen Anteilen zusammengezählt. */
export function rabattDerAlten(alt: Pick<Invoice, 'discount' | 'baustellen'>): InvoiceDiscount | null {
  if (!alt.baustellen) return alt.discount ?? null;
  const je = alt.baustellen.flatMap((t) => (t.nachAufwand && t.rabatt ? [t.rabatt] : []));
  if (je.length === 0 || je[0].mode === 'percent') return je[0] ?? null;
  return { ...je[0], value: cent(je.reduce((s, x) => s + x.value, 0)) };
}

/** Der festgehaltene Leistungsnachweis für die Baustellen, die auf der Rechnung bleiben. */
export function nachweisOhneEntfernte(zeilen: readonly LeistungsnachweisZeile[], nummern: readonly string[]): LeistungsnachweisZeile[] {
  return zeilen
    .filter((z) => !z.baustelle || nummern.some((n) => gleicheBaustelle(n, z.baustelle)))
    // Bleibt eine einzige, ist es wieder eine gewöhnliche Rechnung: ihre Nummer steht im Kopf.
    .map(({ baustelle, ...z }) => (baustelle && nummern.length > 1 ? { ...z, baustelle } : z));
}

const zeitraumText = (von: string, bis: string) =>
  (von === bis ? `Leistung am ${datumAT(von)}` : `Leistung ${datumAT(von)} – ${datumAT(bis)}`);

/** Was am Ende einer Baustelle auf dem Beleg steht. */
export interface TeilAufBeleg {
  nummer: string;
  /** Der Nachlass mit seinem Namen — leer ohne. */
  nachlass: { text: string; betrag: number } | null;
  netto: number;
}

/**
 * Die Positionen, wie der Beleg sie zeigt: die Zeile einer Baustelle nennt
 * ihren Zeitraum und weiß, was unter dem Block steht. EINE Stelle für PDF,
 * Leseansicht und E-Rechnung. Eine gewöhnliche Rechnung bleibt, wie sie ist.
 */
export function belegPositionen<P extends { label: string; art?: InvoicePosition['art'] }>(
  positionen: readonly P[], teile: readonly SammelTeil[] | null | undefined,
): (P & { teil?: TeilAufBeleg })[] {
  let nr = -1;
  return positionen.map((zeile) => {
    if (zeile.art !== 'baustelle') return zeile;
    nr += 1;
    const t = teile?.[nr];
    if (!t) return zeile;
    return {
      ...zeile,
      label: `${zeile.label}\n${zeitraumText(t.leistungVon, t.leistungBis)}`,
      teil: {
        nummer: t.projectNumber,
        nachlass: t.nachlass > 0 ? { text: `abzüglich ${t.rabatt ? discountLabel(t.rabatt) : 'Rabatt'}`, betrag: t.nachlass } : null,
        netto: t.netto,
      },
    };
  });
}

/** „Baustelle 2026-042“ im Kopf des Belegs, bei mehreren ihre Zahl — die Nummern stehen über den Positionen. */
export const baustellenKopf = (projectNumber: string, teile: readonly SammelTeil[] | null | undefined): [string, string] =>
  (teile?.length ? ['Baustellen', `${teile.length}, siehe unten`] : ['Baustelle', projectNumber]);

/** Die geminderten Positionen, bei einer Sammelrechnung jede mit ihrer Baustelle. */
export const korrekturPositionen = (positionen: readonly KorrekturPosition[]): KorrekturPosition[] =>
  positionen.map((p) => (p.projectNumber ? { ...p, label: `${p.label}\nBaustelle ${p.projectNumber}` } : p));

/** Alle Baustellennummern der Rechnung: „2026-042, 2026-043“. */
export function alleBaustellen(inv: Pick<Invoice, 'projectNumber' | 'weitereBaustellen'>): string {
  return [inv.projectNumber, inv.weitereBaustellen].filter(Boolean).join(', ');
}

/** Dieselben, wo nur für eine Platz ist: „2026-042 und 3 weitere“. */
export function baustellenKurz(inv: Pick<Invoice, 'projectNumber' | 'weitereBaustellen'>): string {
  const weitere = inv.weitereBaustellen ? inv.weitereBaustellen.split(', ').length : 0;
  return weitere === 0 ? inv.projectNumber : weitere === 1 ? alleBaustellen(inv) : `${inv.projectNumber} und ${weitere} weitere`;
}

/**
 * WAS VON EINER SAMMELRECHNUNG AUF DIESE BAUSTELLE ENTFÄLLT, in Beträgen
 * (`projectNumber` sagt, auf welche). Gefordert und bezahlt wird die Rechnung
 * als eine; ihre Akte zeigt den Anteil nach dem Netto. Eine Korrektur zählt
 * dort, wo sie gemindert hat, und ein Eingang nach dem, was danach geschuldet
 * ist — ganz bezahlt heißt auch hier: nichts offen.
 */
export function anteilInDerAkte<T extends RechnungsKopf>(r: T): T {
  const teil = r.baustellen?.find((b) => gleicheBaustelle(b.projectNumber, r.projectNumber));
  const netto = r.baustellen?.reduce((s, b) => s + b.netto, 0) ?? 0;
  if (!teil || netto <= 0) return r;
  const je = r.korrekturBaustellen ?? {};
  const gemindertNetto = Object.values(je).reduce((s, n) => s + n, 0);
  const gemindert = r.korrekturBrutto ?? 0;
  const eigenGemindert = gemindertNetto > 0 ? cent((gemindert * (je[teil.projectNumber] ?? 0)) / gemindertNetto) : 0;
  const totalBrutto = cent((r.totalBrutto * teil.netto) / netto);
  const schuld = cent(r.totalBrutto - gemindert);
  const eigeneSchuld = cent(totalBrutto - eigenGemindert);
  return {
    ...r,
    totalBrutto,
    korrekturBrutto: eigenGemindert,
    // `bezahltBetrag` trägt die Korrekturen mit (`zahlstand`).
    ...(r.bezahltBetrag == null ? {} : {
      bezahltBetrag: cent(eigenGemindert + (schuld > 0 ? ((r.bezahltBetrag - gemindert) * eigeneSchuld) / schuld : 0)),
    }),
    ...(r.ruecklassBetrag ? { ruecklassBetrag: cent((r.ruecklassBetrag * teil.netto) / netto) } : {}),
  };
}

/** Dieselben Angaben, mit denen die Datenschicht eine Sammelrechnung auf eine Baustelle zuschneidet. */
/**
 * AUS DEM ANTEIL WIEDER DIE GANZE RECHNUNG — das Gegenstück zu
 * `anteilDerBaustelle`. Die Akte einer Baustelle trägt nur deren Teil; ihr
 * Fenster zeigt und druckt aber den Beleg, den der Kunde hat. Ohne das stand
 * auf dem PDF das Netto der einen Baustelle neben dem Brutto aller.
 */
export function ganzeRechnung<T extends RechnungsKopf>(r: T): T {
  const teile = r.baustellen;
  if (!teile?.length) return r;
  const je = r.korrekturBaustellen;
  return {
    ...r,
    projectNumber: teile[0].projectNumber,
    projectId: teile[0].projectId,
    leistungVon: teile.map((b) => b.leistungVon).sort()[0],
    leistungBis: teile.map((b) => b.leistungBis).sort()[teile.length - 1],
    totalNetto: cent(teile.reduce((s, b) => s + b.netto, 0)),
    ...(je ? { korrekturNetto: cent(Object.values(je).reduce((s, n) => s + n, 0)) } : {}),
  };
}

export { anteilDerBaustelle, gleicheBaustelle } from '@/lib/sammelTeil';
