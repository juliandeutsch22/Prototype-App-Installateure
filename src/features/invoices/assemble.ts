import type { Material, Invoice, InvoiceDiscount, InvoiceRates, TimeEntry, WorkSheet } from '@/types';
import { calcWorkMin } from '@/lib/time';
import { aufStellen } from '@/lib/betrag';
import { NACHTZEIT_VORGABE, nachtArbeitMin, type Nachtzeit } from '@/lib/lohnregeln';
import { calcTotals, cent, positionNetto, zeilenNetto, type InvoicePosition } from './totals';
import { leistungszeitraum, materialPositionen } from './materialPositionen';
import { istSammel, sammelRabatt } from './sammelrechnung';
import {
  SATZKLASSEN, istLehrlingssatz, satzklasse, verrechnungssatz, type Satzklasse,
} from '@/lib/einstufung';

export type { InvoicePosition } from './totals';

/**
 * Ausgangswerte, solange ein Betrieb seine Sätze noch nicht gepflegt hat.
 * Die tatsächlichen Werte stehen in companies/{id}.rates und werden in den
 * Einstellungen von der Geschäftsführung festgelegt.
 */
export const INVOICE_DEFAULTS: InvoiceRates = {
  fach: 65,
  helper: 45,
  nightSurcharge: 0.5, // +50 %
  emergencySurcharge: 1, // +100 %
  vatRate: 0.2,
  dueDays: 14,
};

export const RUECKLASS_NAME: Record<NonNullable<Invoice['ruecklassArt']>, string> = {
  haft: 'Haftrücklass',
  deckung: 'Deckungsrücklass',
};

/**
 * WAS OHNE EINSTELLUNG VORGESCHLAGEN WIRD (K-2): die Sätze, die die ÖNORM
 * B 2110 nach den Kommentierungen vorsieht, vom Brutto. Ein Vorschlag, keine
 * Regel — was gilt, bestimmt der Vertrag; je Betrieb und je Rechnung änderbar.
 */
export const RUECKLASS_VORGABE = { haft: 2, deckung: 5, basis: 'brutto' } as const;

/**
 * DER STAND DER ZEITBUCHUNGEN, WIE DIE VORSCHAU SIE SAH (Durchsicht
 * 23.11.2026, G-5): Minuten je Buchungskennung, mit derselben Rechnung wie
 * die Positionen (`calcWorkMin`). Die Datenbank vergleicht sie beim
 * Ausstellen und weist ab, was inzwischen geändert wurde — sonst verrechnete
 * die Rechnung die alte Dauer und sperrte die neue.
 */
export function zeitbuchungenMinuten(
  ids: readonly string[], entries: readonly TimeEntry[],
): Record<string, number> {
  const gesucht = new Set(ids);
  const stand: Record<string, number> = {};
  for (const e of entries) if (gesucht.has(e.id)) stand[e.id] = calcWorkMin(e);
  return stand;
}

export interface AssembledInvoice {
  positions: InvoicePosition[];
  /** Summe der Positionen vor Rabatt. */
  subtotalNetto: number;
  discount?: InvoiceDiscount | null;
  discountAmount: number;
  totalNetto: number;
  totalVat: number;
  totalBrutto: number;
  linkedEntries: string[];
  /**
   * Abgeholte Anforderungen und Retouren, die diese Rechnung als ausgegeben
   * gesehen hat (M2) — gesetzt von der Vorschau, nicht hier: das Material
   * des Lagers kennt erst sie.
   */
  linkedOrders: string[];
  /** Eingeladene Rüstlistenpositionen, ebenso (M2). Fehlt es, sind es keine. */
  linkedRuestPositionen?: string[];
  /**
   * Die Scheine, die diese Rechnung abrechnet — mit und ohne Material (seit
   * 12.11.2026); die Rechnung merkt sie sich, ein Storno gibt sie frei.
   */
  linkedWorkSheets: string[];
  /**
   * Vorschlag für den Leistungszeitraum, aus den Belegen abgeleitet.
   *
   * `null` heisst: es gibt keinen datierten Beleg. Dann bleibt das Feld leer
   * und will ausgefüllt werden — eine erfundene Angabe wäre gegenüber dem
   * Finanzamt falsch.
   */
  leistung: { von: string; bis: string } | null;
  /** Materialzeilen ohne Preis im Katalog — die Ansicht weist darauf hin. */
  materialOhnePreis: string[];
  entries: TimeEntry[]; // für optionalen Leistungsnachweis
  /**
   * Die Tätigkeit aus dem Schein je Buchung (Testbericht 30.09.2026, G17):
   * gleicher Tag, gleiche Person. Der Leistungsnachweis nimmt sie, wo die
   * Buchung selbst keine Notiz trägt — vorher stand die Spalte leer.
   */
  taetigkeiten?: Record<string, string>;
}

/**
 * Rechnet die Summen einer bearbeiteten Rechnung neu.
 *
 * Positionen sind seit der flexiblen Rechnung veraenderlich: Mengen und
 * Preise lassen sich anpassen, eigene Zeilen hinzufuegen. Diese Funktion ist
 * die EINE Stelle, an der aus Positionen und Rabatt die Summen entstehen —
 * damit Vorschau, gespeicherte Rechnung und PDF nicht auseinanderlaufen.
 */
export function recalc(
  base: AssembledInvoice,
  positions: InvoicePosition[],
  vatRate: number,
  discount?: InvoiceDiscount | null,
): AssembledInvoice {
  const gerundet = positions.map((p) => ({ ...p, netto: zeilenNetto(p) }));
  // Auf einer Sammelrechnung gilt der Rabatt je Baustelle (E-F5); der Beleg trägt ihre Summe.
  const rabatt = istSammel(gerundet) ? sammelRabatt(gerundet, discount) : discount;
  return { ...base, positions: gerundet, discount: rabatt ?? null, ...calcTotals(gerundet, vatRate, rabatt) };
}

/**
 * Vergleichsschlüssel für Projektnummern.
 *
 * Historisch stehen Nummern mal als `2024-001`, mal als `PR-2024-001` in den
 * Daten. Ohne Angleichung des Präfixes finden ein Zeiteintrag und sein Projekt
 * nicht zusammen — die Stunden fielen dann stillschweigend aus der Rechnung
 * und der Umsatz wäre verloren, ohne dass es jemandem auffällt.
 */
export function norm(n?: string) {
  return (n ?? '')
    .trim()
    .toLowerCase()
    .replace(/^pr-/, '');
}

/**
 * Ein Abrechnungstopf: gleicher Satz, gleiche Zuschläge.
 *
 * DER SATZ KOMMT SEIT DEM 30.09.2026 AUS DER EINSTUFUNG (Testbericht 4.1):
 * Obermonteur und Lehrjahre haben eigene Töpfe. Der Helfer-Haken an der
 * Buchung geht weiter vor — siehe `satzklasse`.
 */
interface Bucket {
  satz: Satzklasse;
  night: boolean;
  emergency: boolean;
  minutes: number;
}

function bucketKey(satz: Satzklasse, e: TimeEntry, nacht: boolean): string {
  return `${satz}|${nacht ? 'n' : '-'}|${e.isEmergency ? 'e' : '-'}`;
}

const STUNDEN_NAME: Record<Satzklasse, string> = {
  facharbeiter: 'Facharbeiterstunden',
  obermonteur: 'Obermonteurstunden',
  helfer: 'Helferstunden',
  lj1: 'Lehrlingsstunden (1. Lehrjahr)',
  lj2: 'Lehrlingsstunden (2. Lehrjahr)',
  lj3: 'Lehrlingsstunden (3. Lehrjahr)',
  lj4: 'Lehrlingsstunden (4. Lehrjahr)',
};

/** Beschriftung der Position, damit der Kunde den Aufschlag nachvollziehen kann. */
function positionLabel(b: Bucket, rates: InvoiceRates): string {
  const base = STUNDEN_NAME[b.satz];
  const extras: string[] = [];
  if (b.emergency) extras.push(`Notdienst +${Math.round(rates.emergencySurcharge * 100)} %`);
  if (b.night) extras.push(`Nachtarbeit +${Math.round(rates.nightSurcharge * 100)} %`);
  return extras.length ? `${base} (${extras.join(', ')})` : base;
}

/** Eine Buchung, die auf die nächste Rechnung dieser Baustelle gehört. */
function offenerEintrag(e: TimeEntry, pn: string): boolean {
  return e.status === 'Anwesend' && norm(e.projectNumber) === pn && !e.isBilled;
}

/**
 * Die Tage aller offenen Belege der Baustelle — ohne Stichtag.
 *
 * Damit sieht die Vorschau, ob „Leistung bis“ zu dem passt, was sie
 * enthält: dieselbe Auswahl wie in `assembleInvoice`, nur ohne Grenze.
 */
export function offeneBelegDaten(
  projectNumber: string,
  timeEntries: TimeEntry[],
  scheine: WorkSheet[],
  bereitsVerrechnet: ReadonlySet<string> = new Set(),
): string[] {
  const pn = norm(projectNumber);
  return [
    ...timeEntries.filter((e) => offenerEintrag(e, pn)).map((e) => e.date),
    ...scheine
      .filter((s) => s.status === 'Unterschrieben' && !(s.id && bereitsVerrechnet.has(s.id)))
      .map((s) => s.datum),
  ].filter((d): d is string => !!d);
}

/**
 * Wie weit die Vorschau vom gewählten „Leistung bis“ abweicht.
 *
 * `zuViel`: Belege in der Vorschau, die nach dem gewählten Tag liegen.
 * `fehlt`: offene Belege bis zum gewählten Tag, die ein früherer Stichtag
 * draussen gelassen hat. Beides behebt ein neues Zusammenstellen.
 */
export function stichtagAbweichung(
  daten: string[],
  /** Der Stichtag, mit dem die Vorschau entstand; `null` = ohne. */
  verwendet: string | null,
  gewaehlt: string,
): { zuViel: number; fehlt: number } {
  let zuViel = 0;
  let fehlt = 0;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(gewaehlt)) return { zuViel, fehlt };
  for (const d of daten) {
    const enthalten = verwendet === null || d <= verwendet;
    if (enthalten && d > gewaehlt) zuViel += 1;
    if (!enthalten && d <= gewaehlt) fehlt += 1;
  }
  return { zuViel, fehlt };
}

/**
 * Stellt die Rechnungspositionen für ein Projekt zusammen.
 *
 * ZWEI QUELLEN, und die zweite kam spät dazu: Zeiteinträge und das Material
 * aus den unterschriebenen Handwerksscheinen. Bis dahin verrechnete diese App
 * ausschließlich Stunden — bei einem Installateur schnell die Hälfte der
 * Rechnungssumme, die das Büro von Hand nachtippen musste.
 *
 * Die Materialquelle ist der SCHEIN, nicht die Anforderung: was angefordert
 * wurde, ist nicht, was verbaut wurde, und die Anforderung hat der Kunde nie
 * gesehen. Näheres in `materialPositionen.ts`.
 *
 * BEIDES BLEIBT ÄNDERBAR. Die Positionen dieser Vorschau lassen sich in der
 * Ansicht bearbeiten und entfernen, eigene Zeilen kommen dazu. Automatisch
 * heisst hier „vorbereitet", nicht „festgelegt" — der Betrieb entscheidet, was
 * beim Kunden landet.
 *
 * Zuschläge für Nachtarbeit und Notdienst sind Anteile des Stundensatzes und
 * ADDIEREN sich: ein Notdiensteinsatz in der Nacht kostet den Grundsatz plus
 * beide Zuschläge. Jede Kombination wird als eigene Position ausgewiesen,
 * damit die Rechnung nachvollziehbar bleibt.
 */
export function assembleInvoice(
  projectNumber: string,
  timeEntries: Array<TimeEntry & { id: string }>,
  rates: InvoiceRates = INVOICE_DEFAULTS,
  material?: {
    scheine: Array<WorkSheet & { id: string }>;
    katalog: Material[];
    bereitsVerrechnet?: ReadonlySet<string>;
  },
  /** Die Nachtzeit des Betriebs (M35); ohne Angabe 22–6 Uhr. */
  nacht: Nachtzeit = NACHTZEIT_VORGABE,
  /**
   * Stichtag „Leistung bis“ (23.10.2026): nur Stunden und Scheine bis zu
   * diesem Tag. Ohne Angabe alles Offene, wie bisher.
   */
  bis?: string,
): AssembledInvoice {
  const pn = norm(projectNumber);

  /*
    DER STICHTAG LÄSST SPÄTERES OFFEN, statt es zu verschlucken. Eine
    Baustelle über Wochen wird in Etappen verrechnet; was nach dem Stichtag
    gebucht ist, bleibt unverknüpft und kommt auf die nächste Rechnung. Der
    Zeitraum auf der Rechnung stimmt damit mit dem überein, was sie enthält.
  */
  const imZeitraum = (datum?: string) => !bis || (!!datum && datum <= bis);
  const eligibleEntries = timeEntries.filter(
    (e) => offenerEintrag(e, pn) && imZeitraum(e.date),
  );
  /*
    DIE TÄTIGKEITEN DES STUNDENNACHWEISES kommen aus ALLEN Scheinen, je
    Zeitzeile nach ihrem Tag (A5, 24.10.2026): eine Buchung bis zum Stichtag
    findet ihre Tätigkeit auch auf einem Schein, der erst danach datiert ist.
    Das Material dagegen bleibt am Schein und kommt mit dessen Datum.
  */
  const alleScheine = material?.scheine ?? [];
  if (material && bis) {
    material = { ...material, scheine: material.scheine.filter((s) => imZeitraum(s.datum)) };
  }

  const buckets = new Map<string, Bucket>();
  for (const e of eligibleEntries) {
    const min = calcWorkMin(e);
    if (min <= 0) continue;
    /*
      STUNDENGENAU SEIT DEM 30.09.2026 (M35): nur die Minuten in der
      Nachtzeit gehen in die Position mit Nachtzuschlag, der Rest in die ohne.
      Vorher trug das Kennzeichen den ganzen Eintrag.
    */
    const nachtTeil = nachtArbeitMin(e, nacht);
    const satz = satzklasse(e);
    for (const [imNacht, minuten] of [[true, nachtTeil], [false, min - nachtTeil]] as const) {
      if (minuten <= 0) continue;
      const key = bucketKey(satz, e, imNacht);
      const cur = buckets.get(key) ?? {
        satz,
        night: imNacht,
        emergency: !!e.isEmergency,
        minutes: 0,
      };
      cur.minutes += minuten;
      buckets.set(key, cur);
    }
  }

  const positions: InvoicePosition[] = [];
  // Feste Reihenfolge: Facharbeiter, Obermonteur, Helfer, Lehrjahre; innerhalb
  // davon Grundleistung vor Zuschlagsarbeit.
  const ordered = [...buckets.values()].sort((a, b) => {
    if (a.satz !== b.satz) return SATZKLASSEN.indexOf(a.satz) - SATZKLASSEN.indexOf(b.satz);
    const rank = (x: Bucket) => (x.emergency ? 2 : 0) + (x.night ? 1 : 0);
    return rank(a) - rank(b);
  });

  for (const b of ordered) {
    // Nach derselben Regel wie Geld (G7); Minuten durch 60 treffen nie einen halben Hundertstel.
    const hours = aufStellen(b.minutes / 60, 2);
    if (hours <= 0) continue;
    const baseRate = verrechnungssatz(b.satz, rates);
    /*
      EIN LEHRJAHR ZUM SATZ 0 HEISST „NICHT VERRECHNET“ — viele Betriebe
      verrechnen das 1. und 2. Lehrjahr gar nicht. Dann steht keine Zeile mit
      null Euro auf der Rechnung; die Buchungen werden trotzdem mit ihr
      verknüpft und tauchen nicht als offen wieder auf.
    */
    if (baseRate === 0 && istLehrlingssatz(b.satz)) continue;
    const factor =
      1 +
      (b.night ? rates.nightSurcharge : 0) +
      (b.emergency ? rates.emergencySurcharge : 0);
    const unitPrice = cent(baseRate * factor);
    positions.push({
      label: positionLabel(b, rates),
      qty: hours,
      unit: 'h',
      unitPrice,
      netto: positionNetto(hours, unitPrice),
    });
  }

  /*
    Material NACH den Stunden.

    Der Kunde liest die Rechnung von oben: erst die Arbeit, für die er jemanden
    gerufen hat, dann das, was dabei verbaut wurde. Umgekehrt stünde eine
    Liste von Kleinteilen vor der Leistung.
  */
  const mat = material
    ? materialPositionen(material.scheine, material.katalog, material.bereitsVerrechnet)
    : { positionen: [], herkunft: { scheine: [], ohnePreis: [] } };
  positions.push(...mat.positionen);

  /*
    Der Leistungszeitraum spannt sich über BEIDE Quellen.

    Ein Schein kann einen Tag betreffen, an dem keine Stunden gebucht sind —
    etwa wenn nur geliefert und verbaut wurde. Nähme man nur die Zeiteinträge,
    fiele dieser Tag aus dem Zeitraum, den die Rechnung behauptet.
  */
  /*
    SEIT DEM 30.09.2026 (Testbericht G16) ZÄHLEN ALLE UNTERSCHRIEBENEN,
    NOCH NICHT VERRECHNETEN SCHEINE DER BAUSTELLE — nicht nur die mit
    Material. Ein Schein über reine Arbeitszeit ohne Buchung (etwa bei einer
    Pauschale) liess den Zeitraum sonst leer, und die Rechnung war nach § 11
    UStG unvollständig.
  */
  /*
    DIE RECHNUNG VERKNÜPFT JEDEN SCHEIN, DEN SIE ABRECHNET (Gesamtanalyse
    12.11.2026, A1) — dieselben, deren Tag in ihren Zeitraum eingeht. Bis
    dahin nur die mit Material: ein Schein über reine Arbeitszeit stand nach
    der Rechnung weiter als „nicht verrechnet“ da, obwohl seine Stunden über
    die Buchungen darauf standen. Später Unterschriebenes mit einem Tag nach
    dem Stichtag bleibt offen (siehe oben).
  */
  const verbraucht = new Set(mat.herkunft.scheine);
  const abgerechnet = material?.scheine
    .filter((s) => verbraucht.has(s.id)
      || (s.status === 'Unterschrieben' && !material.bereitsVerrechnet?.has(s.id))) ?? [];
  const leistung = leistungszeitraum([
    ...eligibleEntries.map((e) => e.date),
    ...abgerechnet.map((s) => s.datum),
  ]);

  const taetigkeiten: Record<string, string> = {};
  for (const e of eligibleEntries) {
    const name = (e.userName ?? '').trim().toLowerCase();
    if (!name) continue;
    for (const schein of alleScheine) {
      const z = (schein.zeiten ?? []).find(
        (x) => x.datum === e.date && x.mitarbeiter?.trim().toLowerCase() === name && x.taetigkeit?.trim(),
      );
      if (z?.taetigkeit) {
        taetigkeiten[e.id] = z.taetigkeit.trim();
        break;
      }
    }
  }

  return {
    taetigkeiten,
    positions,
    discount: null,
    ...calcTotals(positions, rates.vatRate),
    linkedEntries: eligibleEntries.map((e) => e.id),
    linkedOrders: [],
    linkedRuestPositionen: [],
    linkedWorkSheets: abgerechnet.map((s) => s.id),
    leistung,
    materialOhnePreis: mat.herkunft.ohnePreis,
    entries: eligibleEntries,
  };
}
