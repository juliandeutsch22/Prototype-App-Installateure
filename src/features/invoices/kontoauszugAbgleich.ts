import type { Invoice, Nummernschema } from '@/types';
import { cent, euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { offenerRuecklass, zahlstand } from './zahlstand';
import { skontoZumAusgleich, zugesagterSkonto } from './skonto';
import { mahnkostenVorschlag } from './mahnung';
import type { BankBuchung } from './kontoauszugLesen';

/**
 * DIE EINGÄNGE DES KONTOAUSZUGS DEN RECHNUNGEN ZUORDNEN (F13) — als
 * Vorschlag. Verbucht wird erst, was jemand bestätigt.
 *
 * WORAN ZUGEORDNET WIRD, in dieser Reihenfolge:
 *   1. die Rechnungsnummer im Verwendungszweck — sie steht auf jedem Beleg
 *      („Verwendungszweck: RE-2026-1001 / B-2026-0007“), auch mit Leerzeichen
 *      statt Bindestrich oder ohne Vorsatz;
 *   2. ohne Nummer: Betrag und Name des Kunden — nur als „bitte prüfen“;
 *   3. sonst bleibt der Eingang nicht zugeordnet und sichtbar.
 *
 * HOLT DIE BANK EINEN EINGANG ZURÜCK (E-B15), gehört die Abbuchung zu der
 * Zahlung, die sie aufhebt: über Nummer und Betrag, sonst über Betrag und
 * Name. Vorgewählt wird sie nie — die Banken kennzeichnen Rückbuchungen
 * verschieden, und danach ist die Rechnung wieder offen (`rueckbuchung`).
 *
 * WIE AUFGETEILT WIRD — mit denselben Regeln wie der Zahlungsdialog, damit
 * hier nichts angeboten wird, was die Datenbank abweist:
 *   - genau der offene Betrag, oder der Zahlbetrag ohne Rücklass;
 *   - weniger, aber innerhalb der Skontofrist und der Rest nicht mehr als der
 *     zugesagte Skonto: Zahlung und Skonto (`skontoZumAusgleich`);
 *   - weniger sonst: Teilzahlung, der Rest bleibt offen;
 *   - mehr: zuerst die Rechnung, dann bis zur offenen Mahnforderung
 *     Mahnspesen und Zinsen (`mahnkostenVorschlag`); was dann noch bleibt,
 *     wäre Guthaben — das wird nicht vorgewählt.
 *   - mehrere Nummern in einem Zweck (Sammelüberweisung): passt die Summe,
 *     wird jede Rechnung voll ausgeglichen; sonst „bitte prüfen“.
 *
 * DIE EINGÄNGE GREIFEN INEINANDER: zwei Teilzahlungen auf dieselbe Rechnung
 * in derselben Datei sehen den Rest nach der ersten. Gerechnet wird in der
 * Reihenfolge der Buchungstage auf einer Abschrift der Rechnungen.
 */

/** Eine Rechnung mit dem, was der Abgleich zusätzlich wissen muss. */
export type AbgleichRechnung = Pick<Invoice,
  | 'invoiceNumber' | 'customerName' | 'zustellungName' | 'invoiceDate' | 'totalBrutto' | 'bezahltBetrag'
  | 'paymentStatus' | 'skontoProzent' | 'skontoBis' | 'skontoBetrag' | 'ruecklassBetrag' | 'mahnkostenBetrag'
  | 'mahnstufe' | 'mahnspesen' | 'stornoNummer' | 'korrekturBrutto'> & {
  id: string;
  /** Was die letzte Mahnung an Spesen und Zinsen fordert (`letzteMahnforderung`) — 0 ohne Mahnung. */
  mahnforderung?: number;
};

/** Ein schon erfasster Eingang — um einen doppelt erfassten zu erkennen. */
export interface ErfassterEingang {
  invoiceId: string;
  datum: string;
  betrag: number;
}

/**
 * Eine Zahlung über die Bank, die eine Rückbuchung aufheben kann — auch von
 * vor dem Zeitraum der Datei (`kontoauszug_fruehere`).
 */
export interface FruehereZahlung {
  rechnungId: string;
  datum: string;
  art: string;
  betrag: number;
  /** Was die Bank als EINE Bewegung sah: Rechnung samt Mahnspesen, eine Sammelüberweisung. */
  gruppe: string;
  /** Der Betrag der ganzen Gruppe. */
  summe: number;
}

/** Ein Teil der Zuordnung: was auf eine Rechnung geht. */
export interface Teil {
  rechnungId: string;
  /** Auf die Rechnung (Überweisung). */
  betrag: number;
  /** Ausgeglichener Rest als Skonto — kein Geld, nur Ausgleich. */
  skonto: number;
  /** Mahnspesen und Verzugszinsen der letzten Mahnung — bei einer Rücklastschrift, was davon zurückgeht. */
  mahnkosten: number;
  /** Bei einer Abbuchung: was vom Guthaben des Kunden auf dieser Rechnung zurückgezahlt wird, bei einer Rücklastschrift: was von der Zahlung auf die Rechnung zurückgeht. */
  rueckzahlung?: number;
}

/**
 * - `passt`: eindeutig über die Rechnungsnummer — vorgewählt;
 * - `pruefen`: ein Vorschlag, der einen Blick braucht — nicht vorgewählt;
 * - `offen`: nichts gefunden — von Hand zuordnen oder liegen lassen;
 * - `erledigt`: schon verbucht (dieselbe Bewegung) oder schon von Hand erfasst;
 * - `fremd`: eine Abbuchung ohne Bezug zu einem Guthaben — Lieferant, Lohn,
 *   Gebühr. Senklot führt keine Eingangsrechnungen; sie wird nur gezählt.
 */
export type Stufe = 'passt' | 'pruefen' | 'offen' | 'erledigt' | 'fremd';

export interface Vorschlag {
  buchung: BankBuchung;
  /** Prüfsumme der Bewegung (`kontoauszugKennung`). */
  kennung: string;
  stufe: Stufe;
  teile: Teil[];
  /** Ein Satz: warum so zugeordnet. */
  grund: string;
  /** Was zusätzlich zu wissen ist (Rest bleibt offen, würde Guthaben …). */
  hinweise: string[];
  /** Eine Abbuchung, mit der die Bank eine erfasste Zahlung zurückholt — keine Rückzahlung eines Guthabens. */
  rueckbuchung?: true;
}

/** Was von einer Bewegung keiner Rechnung zugeordnet ist. */
export function nichtZugeordnet(buchung: Pick<BankBuchung, 'betrag' | 'ausgang'>, teile: Teil[]): number {
  const zugeordnet = buchung.ausgang
    ? teile.reduce((s, t) => s + (t.rueckzahlung ?? 0) + t.mahnkosten, 0)
    : teile.reduce((s, t) => s + t.betrag + t.mahnkosten, 0);
  return cent(buchung.betrag - zugeordnet);
}

/**
 * Prüft eine Zuordnung, wie die Datenbank sie prüfen wird — `null`, wenn sie
 * so hinaus darf. Bei einer Abbuchung nur Rückzahlungen, je Rechnung nicht
 * mehr als ihr Guthaben (wenn `rechnungen` gegeben ist); holt die Bank eine
 * Zahlung zurück (`rueckbuchung`), nicht mehr, als darauf eingegangen ist.
 */
export function zuordnungFehler(
  buchung: Pick<BankBuchung, 'betrag' | 'ausgang'>, teile: Teil[], rechnungen?: AbgleichRechnung[], rueckbuchung = false,
): string | null {
  if (teile.length === 0) return 'Keine Rechnung gewählt.';
  const ids = new Set<string>();
  for (const t of teile) {
    if (!t.rechnungId) return 'Bitte zu jedem Teil eine Rechnung wählen.';
    if (ids.has(t.rechnungId)) return 'Jede Rechnung nur einmal je Bewegung.';
    ids.add(t.rechnungId);
    const rueck = t.rueckzahlung ?? 0;
    if (t.betrag < 0 || t.skonto < 0 || t.mahnkosten < 0 || rueck < 0) return 'Beträge sind nicht negativ.';
    if (buchung.ausgang && rueckbuchung) {
      if (t.betrag > 0 || t.skonto > 0) return 'Eine Rücklastschrift ist kein Eingang auf die Rechnung.';
      if (!(rueck > 0 || t.mahnkosten > 0)) return 'Ein Teil ohne Betrag verbucht nichts.';
      const r = rechnungen?.find((x) => x.id === t.rechnungId);
      if (r && (rueck > geldAuf(r) || t.mahnkosten > (r.mahnkostenBetrag ?? 0))) {
        return `Auf ${r.invoiceNumber} sind ${euro(geldAuf(r))}${(r.mahnkostenBetrag ?? 0) > 0 ? ` und ${euro(r.mahnkostenBetrag!)} Mahnspesen und Zinsen` : ''} eingegangen — mehr kann die Bank nicht zurückholen.`;
      }
    } else if (buchung.ausgang) {
      if (t.betrag > 0 || t.skonto > 0 || t.mahnkosten > 0) return 'Eine Abbuchung ist eine Rückzahlung — kein Eingang auf die Rechnung.';
      if (!(rueck > 0)) return 'Ein Teil ohne Betrag verbucht nichts.';
      const r = rechnungen?.find((x) => x.id === t.rechnungId);
      if (r && rueck > zahlstand(r).guthaben) {
        return `Auf ${r.invoiceNumber} stehen ${euro(zahlstand(r).guthaben)} Guthaben — mehr lässt sich nicht zurückzahlen.`;
      }
    } else {
      if (rueck > 0) return 'Eine Rückzahlung gehört zu einer Abbuchung.';
      if (!(t.betrag > 0 || t.skonto > 0 || t.mahnkosten > 0)) return 'Ein Teil ohne Betrag verbucht nichts.';
    }
  }
  if (nichtZugeordnet(buchung, teile) < 0) {
    return `Zugeordnet ist mehr als ${buchung.ausgang ? 'abgebucht' : 'eingegangen'} (${euro(buchung.betrag)}).`;
  }
  return null;
}

/** Was als Geld auf die Rechnung kam — ohne Skonto und Rechnungskorrektur, die sie nur mindern. */
export function geldAuf(r: Pick<AbgleichRechnung, 'bezahltBetrag' | 'skontoBetrag' | 'korrekturBrutto'>): number {
  return Math.max(cent((r.bezahltBetrag ?? 0) - (r.skontoBetrag ?? 0) - (r.korrekturBrutto ?? 0)), 0);
}

// ---------------------------------------------------------------------------
// Die Rechnungsnummer im Text finden
// ---------------------------------------------------------------------------

const TRENNER = '[\\s\\-_/.:]*';

function regexSicher(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Buchstaben- und Zifferngruppen einer Nummer: „RE-2026-1001“ → RE, 2026, 1001. */
function gruppen(nummer: string): string[] {
  return nummer.toUpperCase().match(/[A-Z]+|\d+/g) ?? [];
}

/**
 * Ist eine zusammenhängende Ziffernfolge JJJJMMTT ein gültiger Kalendertag?
 * Banksoftware schreibt Datum und Uhrzeit gern als Referenz in den Zweck
 * („20261112-004711“) — das sieht aus wie Jahr und laufende Nummer ohne
 * Trenner (Durchsicht 23.11.2026, G-1).
 */
function istDatum(achtZiffern: string): boolean {
  const j = Number(achtZiffern.slice(0, 4));
  const m = Number(achtZiffern.slice(4, 6));
  const t = Number(achtZiffern.slice(6, 8));
  if (m < 1 || m > 12 || t < 1) return false;
  return t <= new Date(Date.UTC(j, m, 0)).getUTCDate();
}

/**
 * Steht das Muster irgendwo im Text so, dass es zählt? Bei einem Treffer aus
 * reinen Ziffern zählt eine zusammenhängende achtstellige Folge nicht, die
 * ein gültiges Datum ist. Nur ohne Trenner: „2026-1112“ steht so am Beleg
 * eines Betriebs ohne Vorsatz und bleibt ein Treffer (Vorgabe G-1).
 */
function zaehlt(muster: string, text: string, nurZiffern: boolean): boolean {
  for (const m of text.matchAll(new RegExp(muster, 'g'))) {
    const fund = m[0].replace(/^[^A-Z0-9]/, '');
    if (nurZiffern && /^\d{8}$/.test(fund) && istDatum(fund)) continue;
    return true;
  }
  return false;
}

/**
 * Wie sicher die Nummer im Text steht: 2 = ganz (mit Vorsatz), 1 = nur Jahr
 * und laufende Nummer, 0 = gar nicht. Zwischen den Gruppen darf stehen, was
 * Banken und Kunden daraus machen: Leerzeichen, Bindestrich, Schrägstrich,
 * Punkt oder nichts. Davor kein Buchstabe oder Ziffer, danach keine Ziffer —
 * „RE-2026-10012“ ist nicht „RE-2026-1001“. Ohne Lookbehind: die App läuft
 * auch auf älteren iPhones (`vite.config.ts`, safari14). Ein Datum als
 * achtstellige Folge ohne Trenner ist keine Nummer ohne Vorsatz (G-1).
 */
export function nummerImText(nummer: string, text: string): 0 | 1 | 2 {
  const g = gruppen(nummer);
  if (g.length === 0) return 0;
  const t = text.toUpperCase();
  const ganz = `(?:^|[^A-Z0-9])${g.map(regexSicher).join(TRENNER)}(?![0-9])`;
  if (zaehlt(ganz, t, g.every((x) => /^\d/.test(x)))) return 2;
  // Ohne Vorsatz: nur, wenn mindestens Jahr und Nummer bleiben.
  const ziffern = g.slice(g.findIndex((x) => /^\d/.test(x)));
  /*
    EINE NUMMER OHNE JAHR (G-12, „RE-1043“) hat nur eine Zifferngruppe. Vier
    Stellen reichen für einen schwachen Hinweis — vorgewählt wird er wie jede
    Nummer ohne Vorsatz nur, wenn der Betrag passt. Eine Jahreszahl steht zu
    oft im Verwendungszweck und ist keiner.
  */
  const eine = ziffern.length === 1 && ziffern[0].length >= 4 && !/^20\d\d$/.test(ziffern[0]);
  if ((ziffern.length >= 2 || eine) && ziffern.length < g.length) {
    const kurz = `(?:^|[^A-Z0-9])${ziffern.map(regexSicher).join(TRENNER)}(?![0-9])`;
    if (zaehlt(kurz, t, true)) return 1;
  }
  return 0;
}

/**
 * Hat der Treffer die Nummer OHNE Buchstaben-Vorsatz gefunden — Stufe 1, oder
 * Stufe 2 bei einem Betrieb, dessen Nummern keinen Vorsatz tragen? Jahr und
 * vierstellige Zahl sind auch Angebots-, Baustellen- und Auftragsnummern
 * („AN-2026-1112“); ein solcher Treffer allein wählt nichts vor (G-1).
 */
function ohneVorsatz(nummer: string, stufe: 0 | 1 | 2): boolean {
  return stufe === 1 || (stufe === 2 && !/[A-Z]/i.test(nummer));
}

/**
 * Kandidaten für Rechnungsnummern im Text, die nicht unter den offenen
 * Rechnungen sind — damit der Abgleich auch eine schon bezahlte oder
 * stornierte Rechnung erkennt, auf die jemand (noch einmal) zahlt.
 * Jahr und laufende Nummer, mit dem Vorsatz des Betriebs davor und ohne.
 * Zählt oder zählte der Betrieb durchlaufend (G-12), auch die Nummer ohne Jahr
 * — mit Vorsatz; ohne einen nur nach „Rechnung“, „RG“ oder „RNr“, sonst wäre
 * jede vierstellige Zahl ein Kandidat.
 */
export function nummernImText(text: string, praefix: string, schemata?: readonly Nummernschema[]): string[] {
  const t = text.toUpperCase();
  const funde = new Set<string>();
  for (const m of t.matchAll(/(?:^|[^0-9])(20\d{2})[\s\-_/.]*(\d{3,6})(?![0-9])/g)) {
    funde.add(praefix ? `${praefix}-${m[1]}-${m[2]}` : `${m[1]}-${m[2]}`);
    funde.add(`${m[1]}-${m[2]}`);
  }
  if (schemata?.some((s) => s.durchlaufend)) {
    const davor = praefix
      ? gruppen(praefix).map(regexSicher).join(TRENNER)
      : '(?:RECHNUNG(?:SNUMMER|SNR)?|RG|RE|RNR|NR)';
    for (const m of t.matchAll(new RegExp(`(?:^|[^A-Z0-9])${davor}${TRENNER}(\\d{4,7})(?![0-9])`, 'g'))) {
      funde.add(praefix ? `${praefix}-${m[1]}` : m[1]);
    }
  }
  return [...funde];
}

// ---------------------------------------------------------------------------
// Der Name des Kunden
// ---------------------------------------------------------------------------

const FUELLWOERTER = new Set([
  'gmbh', 'gesmbh', 'mbh', 'kg', 'og', 'ag', 'eu', 'ges', 'co', 'und', 'der', 'die', 'das', 'fam', 'familie',
  'herr', 'frau', 'dr', 'mag', 'ing', 'dipl', 'di', 'bsc', 'msc', 'mba', 'prof', 'von', 'van', 'bau', 'haus',
]);

function namensteile(s: string | undefined): string[] {
  return (s ?? '').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !FUELLWOERTER.has(w));
}

/** Steht der Kunde im Auftraggeber oder im Text? Mindestens ein kennzeichnender Namensteil. */
export function namePasstZu(kunde: string, b: Pick<BankBuchung, 'name' | 'zweck'>): boolean {
  const teile = namensteile(kunde);
  if (teile.length === 0) return false;
  const bei = new Set(namensteile(`${b.name ?? ''} ${b.zweck}`));
  return teile.some((t) => bei.has(t));
}

/** Der Kunde der Rechnung — oder die Hausverwaltung, über die sie ihm zugestellt wurde: oft überweist sie (E-B9). */
function zahlerPasstZu(r: Pick<AbgleichRechnung, 'customerName' | 'zustellungName'>, b: Pick<BankBuchung, 'name' | 'zweck'>): boolean {
  return namePasstZu(r.customerName, b) || namePasstZu(r.zustellungName ?? '', b);
}

// ---------------------------------------------------------------------------
// Der Vorschlag
// ---------------------------------------------------------------------------

/** Eine Rechnung mit dem, was der Abgleich bis hierher schon verteilt hat. */
type Stand = AbgleichRechnung;

/**
 * Wie ein Eingang auf EINE Rechnung passt. `betragPasst`: der Betrag selbst
 * bestätigt die Rechnung — Rest, Zahlbetrag ohne Rücklass, mit Skonto oder
 * Rest samt Mahnkosten. Eine Teilzahlung und Mahnkosten auf eine schon
 * bezahlte Rechnung bestätigen nichts (G-1).
 */
function aufEine(r: Stand, b: BankBuchung): {
  stufe: 'passt' | 'pruefen'; teil: Teil; grund: string; hinweise: string[]; betragPasst: boolean;
} {
  const leerTeil = (betrag: number, skonto = 0, mahnkosten = 0): Teil => ({ rechnungId: r.id, betrag, skonto, mahnkosten });
  const { rest } = zahlstand(r);
  const mahnOffen = r.paymentStatus === 'Storniert' ? 0 : Math.max(cent((r.mahnforderung ?? 0) - (r.mahnkostenBetrag ?? 0)), 0);
  const nr = r.invoiceNumber;

  if (r.paymentStatus === 'Storniert') {
    return {
      stufe: 'pruefen', teil: leerTeil(b.betrag),
      grund: `${nr} ist storniert — der Eingang würde Guthaben des Kunden.`, hinweise: [], betragPasst: false,
    };
  }
  if (!(rest > 0)) {
    if (mahnOffen > 0 && b.betrag <= mahnOffen) {
      return {
        stufe: 'passt', teil: leerTeil(0, 0, b.betrag), grund: `Mahnspesen und Zinsen zu ${nr} (die Rechnung ist bezahlt).`,
        hinweise: [], betragPasst: false,
      };
    }
    return {
      stufe: 'pruefen', teil: leerTeil(b.betrag),
      grund: `${nr} ist schon bezahlt — der Eingang würde Guthaben des Kunden.`, hinweise: [], betragPasst: false,
    };
  }
  if (cent(b.betrag) === rest) {
    return { stufe: 'passt', teil: leerTeil(b.betrag), grund: `Gleicht ${nr} aus.`, hinweise: [], betragPasst: true };
  }
  const ruecklass = offenerRuecklass(r);
  if (ruecklass > 0 && cent(b.betrag) === cent(rest - ruecklass)) {
    return {
      stufe: 'passt', teil: leerTeil(b.betrag), grund: `Zahlbetrag von ${nr} ohne Rücklass.`,
      hinweise: [`Der Rücklass von ${euro(ruecklass)} bleibt offen.`], betragPasst: true,
    };
  }
  if (b.betrag < rest) {
    const skonto = skontoZumAusgleich(r, b.buchungstag, b.betrag);
    if (skonto) {
      return {
        stufe: 'passt', teil: leerTeil(b.betrag, skonto),
        grund: `${nr} mit Skonto ${euro(skonto)} ausgeglichen.`,
        hinweise: ruecklass > 0 && cent(rest - b.betrag - skonto) > 0 ? [`Der Rücklass von ${euro(ruecklass)} bleibt offen.`] : [],
        betragPasst: true,
      };
    }
    const hinweise = [`Teilzahlung — offen bleiben ${euro(cent(rest - b.betrag))}.`];
    // Fast der Skonto, aber nach der Frist: sagen, statt still Teilzahlung zu buchen.
    if (r.skontoProzent && r.skontoBis && b.buchungstag > r.skontoBis
        && cent(rest - b.betrag) <= cent(zugesagterSkonto(r) - (r.skontoBetrag ?? 0))) {
      hinweise.push(`Skonto wäre bis ${datumAT(r.skontoBis)} möglich gewesen — gezahlt am ${datumAT(b.buchungstag)}.`);
    }
    return { stufe: 'passt', teil: leerTeil(b.betrag), grund: `Teilzahlung auf ${nr}.`, hinweise, betragPasst: false };
  }
  // Mehr als offen: zuerst die Rechnung, dann Mahnkosten, der Rest wäre Guthaben.
  const mahnkosten = mahnkostenVorschlag(b.betrag, rest, mahnOffen);
  const ueber = cent(b.betrag - rest - mahnkosten);
  if (mahnkosten > 0 && !(ueber > 0)) {
    return {
      stufe: 'passt', teil: leerTeil(rest, 0, mahnkosten),
      grund: `${nr} samt Mahnspesen und Zinsen ${euro(mahnkosten)}.`, hinweise: [], betragPasst: true,
    };
  }
  return {
    stufe: 'pruefen', teil: leerTeil(cent(b.betrag - mahnkosten), 0, mahnkosten),
    grund: `${euro(ueber)} mehr als auf ${nr} offen${mahnkosten > 0 ? ' samt Mahnkosten' : ''} — würde Guthaben des Kunden.`,
    hinweise: [], betragPasst: false,
  };
}

/** Wie viel ein Teil an einer Rechnung bewegt — für den Stand der nächsten Eingänge. */
function anrechnen(stand: Map<string, Stand>, { teile, rueckbuchung }: Pick<Vorschlag, 'teile' | 'rueckbuchung'>): void {
  for (const t of teile) {
    const r = stand.get(t.rechnungId);
    if (!r) continue;
    stand.set(r.id, {
      ...r,
      bezahltBetrag: cent((r.bezahltBetrag ?? 0) + t.betrag + t.skonto - (t.rueckzahlung ?? 0)),
      skontoBetrag: cent((r.skontoBetrag ?? 0) + t.skonto),
      mahnkostenBetrag: cent((r.mahnkostenBetrag ?? 0) + (rueckbuchung ? -t.mahnkosten : t.mahnkosten)),
    });
  }
}

/**
 * Die Vorschläge für alle Eingänge.
 *
 * @param rechnungen offene Rechnungen und die, deren Nummer im Text steht
 * @param erfasst die schon erfassten Eingänge im Zeitraum (doppelte erkennen)
 * @param verbucht Kennungen, die schon verbucht sind (dieselbe Bewegung) — mit dem Rest, der dabei ohne Rechnung blieb
 * @param fruehere Zahlungen, zu denen eine Rückbuchung gehören kann
 */
export function abgleichen(
  eingaenge: { buchung: BankBuchung; kennung: string }[],
  rechnungen: AbgleichRechnung[],
  erfasst: ErfassterEingang[] = [],
  verbucht: ReadonlyMap<string, { rest?: number }> = new Map(),
  fruehere: readonly FruehereZahlung[] = [],
): Vorschlag[] {
  const stand = new Map(rechnungen.map((r) => [r.id, { ...r }]));
  const reihenfolge = eingaenge
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => a.buchung.buchungstag.localeCompare(b.buchung.buchungstag) || a.i - b.i);
  const ergebnis = new Array<Vorschlag>(eingaenge.length);
  // Zahlung und Rückbuchung können in derselben Datei stehen: was hier vorgeschlagen wird, zählt für die nächsten mit.
  const zahlungen = [...fruehere];

  for (const { buchung: b, kennung, i } of reihenfolge) {
    const fertig = (v: Omit<Vorschlag, 'buchung' | 'kennung'>) => {
      ergebnis[i] = { buchung: b, kennung, ...v };
      if (v.stufe === 'erledigt') return;
      anrechnen(stand, v);
      const vz = b.ausgang ? -1 : 1;
      const summe = cent(vz * v.teile.reduce((s, t) => s + t.betrag + (t.rueckzahlung ?? 0) + t.mahnkosten, 0));
      for (const t of v.teile) {
        const zeile = (art: string, betrag: number) => betrag > 0
          && zahlungen.push({ rechnungId: t.rechnungId, datum: b.buchungstag, art, betrag: vz * betrag, gruppe: kennung, summe });
        zeile('Überweisung', cent(t.betrag + (t.rueckzahlung ?? 0)));
        zeile('Mahnkosten', t.mahnkosten);
      }
    };

    const schon = verbucht.get(kennung);
    if (schon) {
      /*
        DER REST BLEIBT SICHTBAR (Dezember 2026, G6): von 1.000 € nur 600 €
        zugeordnet, und die übrigen 400 € standen nirgends mehr. Verbucht wird
        die Bewegung nicht noch einmal; den Rest erfasst man an der Rechnung.
        Steht dort schon ein Eingang über genau den Rest vom selben Tag, ist
        nichts mehr zu tun.
      */
      const rest = schon.rest ?? 0;
      const vonHand = erfasst.some((z) => z.datum === b.buchungstag && cent(z.betrag) === cent(b.ausgang ? -rest : rest));
      fertig({
        stufe: 'erledigt', teile: [],
        grund: rest > 0 && !vonHand
          ? `Verbucht sind ${euro(cent(b.betrag - rest))}; ${euro(rest)} sind keiner Rechnung zugeordnet — bei Bedarf an der Rechnung von Hand erfassen.`
          : 'Diese Bewegung ist schon verbucht.',
        hinweise: [],
      });
      continue;
    }

    if (b.ausgang) {
      const zurueck = rueckbuchung(b, stand, zahlungen, erfasst);
      if (b.rueckbuchung === 'sicher') {
        fertig(zurueck);
        continue;
      }
      /*
        OHNE KENNZEICHEN DER BANK GEHT DAS GUTHABEN VOR: deckt es die
        Abbuchung, hat der Betrieb es zurückgezahlt. Deckt es sie nicht, ist
        sie aber genau so hoch wie eine Zahlung auf die genannte Rechnung,
        war es vermutlich die Bank. Deutet der Text selbst auf eine
        Rückbuchung, geht die erfasste Zahlung vor.
      */
      const guthaben = abbuchung(b, [...stand.values()], erfasst);
      const deckt = guthaben.stufe === 'erledigt' || (guthaben.teile.length > 0 && nichtZugeordnet(b, guthaben.teile) === 0);
      const gefunden = zurueck.teile.length > 0 || zurueck.stufe === 'erledigt';
      if (b.rueckbuchung) fertig(gefunden || guthaben.stufe === 'fremd' || guthaben.stufe === 'offen' ? zurueck : guthaben);
      else fertig(!deckt && zurueck.teile.length > 0 ? zurueck : guthaben);
      continue;
    }
    if (b.rueckbuchung === 'sicher') {
      fertig(rueckbuchung(b, stand, zahlungen, erfasst));
      continue;
    }

    const text = `${b.zweck} ${b.name ?? ''}`;
    const alle = [...stand.values()];
    let trefferStufe: 0 | 1 | 2 = 2;
    let treffer = alle.filter((r) => nummerImText(r.invoiceNumber, text) === 2);
    if (treffer.length === 0) {
      trefferStufe = 1;
      treffer = alle.filter((r) => nummerImText(r.invoiceNumber, text) === 1);
    }
    treffer.sort((x, y) => x.invoiceDate.localeCompare(y.invoiceDate) || x.invoiceNumber.localeCompare(y.invoiceNumber));

    // Schon von Hand erfasst? Gleiche Rechnung, gleicher Tag, gleicher Betrag.
    const doppelt = treffer.find((r) => erfasst.some((z) =>
      z.invoiceId === r.id && z.datum === b.buchungstag && cent(z.betrag) === cent(b.betrag)));
    if (doppelt) {
      fertig({
        stufe: 'erledigt', teile: [],
        grund: `Auf ${doppelt.invoiceNumber} ist am ${datumAT(b.buchungstag)} schon ein Eingang über ${euro(b.betrag)} erfasst.`,
        hinweise: [],
      });
      continue;
    }

    // Ohne Nummer: Betrag (offen, ohne Rücklass oder mit Skonto) und Name.
    const passend = alle.filter((r) => {
      if (r.paymentStatus === 'Storniert') return false;
      const { rest } = zahlstand(r);
      if (!(rest > 0)) return false;
      return cent(b.betrag) === rest
        || cent(b.betrag) === cent(rest - offenerRuecklass(r))
        || (b.betrag < rest && skontoZumAusgleich(r, b.buchungstag, b.betrag) !== null);
    });
    const mitName = passend.filter((r) => zahlerPasstZu(r, b));
    const einer = mitName.length === 1 ? mitName[0] : passend.length === 1 ? passend[0] : null;

    if (treffer.length === 1) {
      const a = aufEine(treffer[0], b);
      /*
        EIN TREFFER OHNE BUCHSTABEN-VORSATZ WÄHLT NUR VOR, WENN DER BETRAG
        PASST (Durchsicht 23.11.2026, G-1). „2026-1112“ kann auch ein Angebot,
        eine Baustelle oder die Auftragsnummer einer Hausverwaltung sein —
        sonst landete das Geld vorgewählt auf der Rechnung eines fremden
        Kunden. Passt der Betrag nicht, gehen Betrag und Name vor; was dann
        bleibt, ist „bitte prüfen“.
      */
      if (ohneVorsatz(treffer[0].invoiceNumber, trefferStufe) && !a.betragPasst) {
        if (einer && einer.id !== treffer[0].id) {
          const e = aufEine(einer, b);
          fertig({
            stufe: 'pruefen', teile: [e.teil],
            grund: `${mitName.length === 1 ? 'Betrag und Name passen' : 'Der Betrag passt'} zu ${einer.invoiceNumber} (${einer.customerName}); „${treffer[0].invoiceNumber.replace(/^[A-Z]+[-\s]*/i, '')}“ im Zweck passt im Betrag nicht.`,
            hinweise: e.hinweise,
          });
          continue;
        }
        const zweifel = 'Die Nummer steht ohne Vorsatz im Zweck und der Betrag bestätigt sie nicht — bitte prüfen, ob die Rechnung gemeint ist.';
        // Als Grund steht, WESHALB zu prüfen ist — er allein steht an der Zeile (D3-T11). „Teilzahlung auf …“ wäre keiner;
        // storniert, schon bezahlt oder zu viel gezahlt wiegt schwerer als der fehlende Vorsatz.
        fertig(a.stufe === 'passt'
          ? { stufe: 'pruefen', teile: [a.teil], grund: zweifel, hinweise: [a.grund, ...a.hinweise] }
          : { stufe: 'pruefen', teile: [a.teil], grund: a.grund, hinweise: [...a.hinweise, zweifel] });
        continue;
      }
      fertig({ stufe: a.stufe, teile: [a.teil], grund: a.grund, hinweise: a.hinweise });
      continue;
    }

    if (treffer.length > 1) {
      fertig(sammel(treffer, b));
      continue;
    }

    if (einer) {
      const a = aufEine(einer, b);
      fertig({
        stufe: 'pruefen', teile: [a.teil],
        grund: `Ohne Rechnungsnummer im Zweck — ${mitName.length === 1 ? 'Betrag und Name passen' : 'nur der Betrag passt'} zu ${einer.invoiceNumber} (${einer.customerName}).`,
        hinweise: a.hinweise,
      });
      continue;
    }
    fertig({
      stufe: 'offen', teile: [],
      grund: passend.length > 1
        ? `Ohne Rechnungsnummer im Zweck; der Betrag passt zu ${passend.length} offenen Rechnungen.`
        : 'Keine Rechnungsnummer im Zweck und keine offene Rechnung über diesen Betrag.',
      hinweise: [],
    });
  }
  return ergebnis;
}

/** Mehrere Nummern in einem Zweck — eine Sammelüberweisung. */
function sammel(treffer: Stand[], b: BankBuchung): Omit<Vorschlag, 'buchung' | 'kennung'> {
  const offen = treffer.filter((r) => r.paymentStatus !== 'Storniert' && zahlstand(r).rest > 0);
  const nummern = treffer.map((r) => r.invoiceNumber).join(', ');
  const summe = cent(offen.reduce((s, r) => s + zahlstand(r).rest, 0));
  if (offen.length > 0 && cent(b.betrag) === summe) {
    return {
      stufe: 'passt',
      teile: offen.map((r) => ({ rechnungId: r.id, betrag: zahlstand(r).rest, skonto: 0, mahnkosten: 0 })),
      grund: `Sammelüberweisung — gleicht ${offen.map((r) => r.invoiceNumber).join(', ')} aus.`,
      hinweise: offen.length < treffer.length ? ['Nicht mehr offene Rechnungen im Zweck sind übergangen.'] : [],
    };
  }
  // Jede mit dem Skonto, den sie an diesem Tag zulässt — passt die Summe dann?
  const mitSkonto = offen.map((r) => {
    const rest = zahlstand(r).rest;
    const frei = r.skontoProzent && r.skontoBis && b.buchungstag <= r.skontoBis
      ? Math.max(cent(zugesagterSkonto(r) - (r.skontoBetrag ?? 0)), 0) : 0;
    return { r, rest, skonto: Math.min(frei, rest) };
  });
  if (offen.length > 0 && mitSkonto.some((x) => x.skonto > 0)
      && cent(b.betrag) === cent(mitSkonto.reduce((s, x) => s + x.rest - x.skonto, 0))) {
    return {
      stufe: 'passt',
      teile: mitSkonto.map((x) => ({ rechnungId: x.r.id, betrag: cent(x.rest - x.skonto), skonto: x.skonto, mahnkosten: 0 })),
      grund: `Sammelüberweisung mit Skonto — gleicht ${offen.map((r) => r.invoiceNumber).join(', ')} aus.`,
      hinweise: [],
    };
  }
  // Sonst der Reihe nach, älteste zuerst — als Vorschlag zum Prüfen.
  let bleibt = b.betrag;
  const teile: Teil[] = [];
  for (const r of offen) {
    if (!(bleibt > 0)) break;
    const anteil = Math.min(zahlstand(r).rest, bleibt);
    teile.push({ rechnungId: r.id, betrag: cent(anteil), skonto: 0, mahnkosten: 0 });
    bleibt = cent(bleibt - anteil);
  }
  return {
    stufe: teile.length > 0 ? 'pruefen' : 'offen',
    teile,
    grund: `Mehrere Rechnungen im Zweck (${nummern}); der Betrag passt nicht zu ihrer Summe von ${euro(summe)}.`,
    hinweise: bleibt > 0 ? [`${euro(bleibt)} bleiben ohne Zuordnung.`] : [],
  };
}

// ---------------------------------------------------------------------------
// Abbuchungen: Rückzahlungen an Kunden
// ---------------------------------------------------------------------------

/**
 * EINE ABBUCHUNG IST NUR DANN EINE RECHNUNGSBEWEGUNG, WENN SIE EIN GUTHABEN
 * ZURÜCKZAHLT — nach einer Überzahlung oder einem Storno (`zahlstand().guthaben`,
 * gebucht wie im Zahlungsdialog als negativer Eingang). Zugeordnet wird wie
 * beim Eingang: über die Nummer der Rechnung oder ihrer Stornorechnung im
 * Zweck (vorgewählt), sonst über Betrag und Name (bitte prüfen). Alles andere
 * — Lieferanten, Löhne, Gebühren — betrifft keine Rechnung des Betriebs und
 * wird nur gezählt (`fremd`).
 */
function abbuchung(b: BankBuchung, alle: Stand[], erfasst: ErfassterEingang[]): Omit<Vorschlag, 'buchung' | 'kennung'> {
  const text = `${b.zweck} ${b.name ?? ''}`;
  const stufeIn = (r: Stand) => Math.max(nummerImText(r.invoiceNumber, text), r.stornoNummer ? nummerImText(r.stornoNummer, text) : 0);
  // Wie beim Eingang: ein Treffer ohne Buchstaben-Vorsatz wählt nur vor, wenn der Betrag passt (G-1).
  const ohneVorsatzIn = (r: Stand) => {
    const s = nummerImText(r.invoiceNumber, text);
    const sn = r.stornoNummer ? nummerImText(r.stornoNummer, text) : 0;
    return sn > s ? ohneVorsatz(r.stornoNummer ?? '', sn) : ohneVorsatz(r.invoiceNumber, s);
  };
  let treffer = alle.filter((r) => stufeIn(r) === 2);
  if (treffer.length === 0) treffer = alle.filter((r) => stufeIn(r) === 1);
  treffer.sort((x, y) => x.invoiceDate.localeCompare(y.invoiceDate) || x.invoiceNumber.localeCompare(y.invoiceNumber));
  const teil = (r: Stand, rueckzahlung: number): Teil => ({ rechnungId: r.id, betrag: 0, skonto: 0, mahnkosten: 0, rueckzahlung });

  const doppelt = treffer.find((r) => erfasst.some((z) =>
    z.invoiceId === r.id && z.datum === b.buchungstag && cent(z.betrag) === cent(-b.betrag)));
  if (doppelt) {
    return {
      stufe: 'erledigt', teile: [],
      grund: `Auf ${doppelt.invoiceNumber} ist am ${datumAT(b.buchungstag)} schon eine Rückzahlung über ${euro(b.betrag)} erfasst.`,
      hinweise: [],
    };
  }

  const mitGuthaben = treffer.filter((r) => zahlstand(r).guthaben > 0);
  if (treffer.length > 0 && mitGuthaben.length === 0) {
    return {
      stufe: 'offen', teile: [],
      grund: `${treffer.map((r) => r.invoiceNumber).join(', ')} im Zweck, aber ohne Guthaben — keine Rückzahlung zu buchen.`,
      hinweise: [],
    };
  }
  if (mitGuthaben.length === 1) {
    const r = mitGuthaben[0];
    const g = zahlstand(r).guthaben;
    if (cent(b.betrag) === g) {
      return { stufe: 'passt', teile: [teil(r, b.betrag)], grund: `Zahlt das Guthaben auf ${r.invoiceNumber} zurück.`, hinweise: [] };
    }
    if (b.betrag < g) {
      return {
        stufe: ohneVorsatzIn(r) ? 'pruefen' : 'passt',
        teile: [teil(r, b.betrag)], grund: `Teil des Guthabens auf ${r.invoiceNumber} zurückgezahlt.`,
        hinweise: [`Guthaben bleibt ${euro(cent(g - b.betrag))}.`],
      };
    }
    return {
      stufe: 'pruefen', teile: [teil(r, g)],
      grund: `Mehr abgebucht, als auf ${r.invoiceNumber} an Guthaben steht (${euro(g)}).`,
      hinweise: [`${euro(cent(b.betrag - g))} bleiben ohne Zuordnung.`],
    };
  }
  if (mitGuthaben.length > 1) {
    const summe = cent(mitGuthaben.reduce((s, r) => s + zahlstand(r).guthaben, 0));
    if (cent(b.betrag) === summe) {
      return {
        stufe: 'passt', teile: mitGuthaben.map((r) => teil(r, zahlstand(r).guthaben)),
        grund: `Zahlt die Guthaben auf ${mitGuthaben.map((r) => r.invoiceNumber).join(', ')} zurück.`, hinweise: [],
      };
    }
    let bleibt = b.betrag;
    const teile: Teil[] = [];
    for (const r of mitGuthaben) {
      if (!(bleibt > 0)) break;
      const anteil = Math.min(zahlstand(r).guthaben, bleibt);
      teile.push(teil(r, cent(anteil)));
      bleibt = cent(bleibt - anteil);
    }
    return {
      stufe: 'pruefen', teile,
      grund: `Mehrere Rechnungen mit Guthaben im Zweck; der Betrag passt nicht zu ihrer Summe von ${euro(summe)}.`,
      hinweise: bleibt > 0 ? [`${euro(bleibt)} bleiben ohne Zuordnung.`] : [],
    };
  }

  // Ohne Nummer: ein Guthaben über genau diesen Betrag, am besten beim Kunden dieses Namens.
  const passend = alle.filter((r) => zahlstand(r).guthaben > 0 && cent(zahlstand(r).guthaben) === cent(b.betrag));
  const mitName = passend.filter((r) => zahlerPasstZu(r, b));
  const einer = mitName.length === 1 ? mitName[0] : passend.length === 1 ? passend[0] : null;
  if (einer) {
    return {
      stufe: 'pruefen', teile: [teil(einer, b.betrag)],
      grund: `Ohne Rechnungsnummer im Zweck — ${mitName.length === 1 ? 'Betrag und Name passen' : 'nur der Betrag passt'} zum Guthaben auf ${einer.invoiceNumber} (${einer.customerName}).`,
      hinweise: [],
    };
  }
  return {
    stufe: 'fremd', teile: [],
    grund: passend.length > 1
      ? `Der Betrag passt zu ${passend.length} Guthaben — ohne Rechnungsnummer nicht eindeutig.`
      : 'Keine Rückzahlung eines Guthabens erkennbar — betrifft keine Rechnung (etwa Lieferant, Lohn, Gebühr).',
    hinweise: [],
  };
}

// ---------------------------------------------------------------------------
// Rückbuchungen: die Bank nimmt eine frühere Buchung zurück
// ---------------------------------------------------------------------------

/**
 * WELCHE ZAHLUNG NIMMT DIE BANK ZURÜCK? (E-B15) Bei einer Abbuchung ein
 * erfasster Eingang (Rücklastschrift, Rückruf), bei einer Gutschrift eine
 * erfasste Rückzahlung, die beim Kunden nicht ankam.
 *
 * Verlangt wird immer der Betrag: die Bank bucht eine Zahlung als Ganzes
 * zurück — auch mit dem Anteil für Mahnspesen und auch eine Sammelüberweisung.
 * Nur wo die Rechnungsnummer dabeisteht und die Datei die Rückbuchung nennt,
 * darf mehr abgebucht sein: manche Bank schlägt ihre Spesen gleich auf.
 *
 * Eindeutig muss nur die Rechnung sein. Zahlt jemand jeden Monat dieselbe Rate
 * auf dieselbe Rechnung, ist es für sie gleichgültig, welche zurückkam.
 */
function rueckbuchung(
  b: BankBuchung, stand: ReadonlyMap<string, Stand>, zahlungen: readonly FruehereZahlung[], erfasst: ErfassterEingang[],
): Omit<Vorschlag, 'buchung' | 'kennung'> {
  const text = `${b.zweck} ${b.name ?? ''}`;
  const zurueck = b.ausgang ? { rueckbuchung: true as const } : {};
  const nummern = (rs: Stand[]) => rs.map((r) => r.invoiceNumber).join(', ');

  const gruppen = new Map<string, FruehereZahlung[]>();
  for (const z of zahlungen) {
    if (z.betrag > 0 !== !!b.ausgang || z.datum > b.buchungstag || !stand.has(z.rechnungId)) continue;
    gruppen.set(z.gruppe, [...(gruppen.get(z.gruppe) ?? []), z]);
  }
  const alsKandidat = (zeilen: FruehereZahlung[]) => {
    const teile = new Map<string, Teil>();
    for (const z of zeilen) {
      const t = teile.get(z.rechnungId) ?? { rechnungId: z.rechnungId, betrag: 0, skonto: 0, mahnkosten: 0, ...(b.ausgang ? { rueckzahlung: 0 } : {}) };
      const wert = Math.abs(z.betrag);
      if (z.art === 'Mahnkosten') t.mahnkosten = cent(t.mahnkosten + wert);
      else if (b.ausgang) t.rueckzahlung = cent((t.rueckzahlung ?? 0) + wert);
      else t.betrag = cent(t.betrag + wert);
      teile.set(z.rechnungId, t);
    }
    return {
      datum: zeilen[0].datum, teile: [...teile.values()], rechnungen: [...teile.keys()].map((id) => stand.get(id)!),
      summe: cent(zeilen.reduce((s, z) => s + Math.abs(z.betrag), 0)),
    };
  };
  const kandidaten = [...gruppen.values()].flatMap((zeilen) => {
    const ganz = alsKandidat(zeilen);
    // Fehlen Teile der Bewegung (Rechnungen, die hier nicht geladen sind), zählt nur die einzelne Zeile.
    const vollstaendig = ganz.summe === cent(Math.abs(zeilen[0].summe));
    return [...(vollstaendig ? [ganz] : []), ...(zeilen.length > 1 || !vollstaendig ? zeilen.map((z) => alsKandidat([z])) : [])];
  }).sort((x, y) => y.datum.localeCompare(x.datum));

  const stufeIn = (r: Stand) => Math.max(nummerImText(r.invoiceNumber, text), r.stornoNummer ? nummerImText(r.stornoNummer, text) : 0);
  const genannt = (stufe: number) => kandidaten.filter((k) => k.rechnungen.some((r) => stufeIn(r) === stufe));
  const mitNummer = genannt(2).length > 0 ? genannt(2) : genannt(1);
  const genau = (ks: typeof kandidaten) => ks.filter((k) => k.summe === cent(b.betrag));

  let woran = 'Rechnungsnummer und Betrag passen';
  let passend = genau(mitNummer);
  if (passend.length === 0 && b.rueckbuchung) {
    const kleiner = mitNummer.filter((k) => k.summe < b.betrag);
    if (kleiner.length > 0) {
      woran = 'Die Rechnungsnummer passt, abgebucht ist mehr';
      passend = kleiner.slice(0, 1);
    } else if (mitNummer.length === 0) {
      const mitName = genau(kandidaten).filter((k) => k.rechnungen.some((r) => zahlerPasstZu(r, b)));
      woran = mitName.length > 0 ? 'Betrag und Name passen' : 'Nur der Betrag passt';
      passend = mitName.length > 0 ? mitName : genau(kandidaten);
    }
  }

  const schluessel = (k: (typeof kandidaten)[number]) => k.rechnungen.map((r) => r.id).sort().join();
  if (passend.length === 0 || new Set(passend.map(schluessel)).size > 1) {
    const grund = passend.length > 0
      ? `Rückbuchung der Bank; der Betrag passt zu Zahlungen auf ${new Set(passend.map(schluessel)).size} Rechnungen.`
      : b.ausgang ? 'Rückbuchung der Bank, aber keine erfasste Zahlung, zu der sie passt.'
        : 'Die Bank hat eine Abbuchung zurückgenommen — keine erfasste Rückzahlung an einen Kunden, betrifft keine Rechnung.';
    return { stufe: passend.length > 0 || b.ausgang ? 'offen' : 'fremd', teile: [], grund, hinweise: [], ...zurueck };
  }

  const moeglich = passend.find((k) => !b.ausgang
    || k.teile.every((t, i) => (t.rueckzahlung ?? 0) <= geldAuf(k.rechnungen[i]) && t.mahnkosten <= (k.rechnungen[i].mahnkostenBetrag ?? 0)));
  const k = moeglich ?? passend[0];
  const wort = b.ausgang ? 'Rücklastschrift' : 'Rückbuchung';
  // Schon von Hand erfasst? Je Rechnung derselbe Tag und derselbe Betrag in dieselbe Richtung.
  const schonErfasst = k.teile.every((t) => {
    const wert = cent(t.betrag + (t.rueckzahlung ?? 0) + t.mahnkosten);
    const amTag = erfasst.filter((z) => z.invoiceId === t.rechnungId && z.datum === b.buchungstag && (z.betrag < 0) === !!b.ausgang);
    return amTag.some((z) => cent(Math.abs(z.betrag)) === wert) || cent(amTag.reduce((s, z) => s + Math.abs(z.betrag), 0)) === wert;
  });
  if (schonErfasst) {
    return {
      stufe: 'erledigt', teile: [], hinweise: [],
      grund: `Auf ${nummern(k.rechnungen)} ist am ${datumAT(b.buchungstag)} schon eine ${wort} über ${euro(k.summe)} erfasst.`,
    };
  }
  if (!moeglich) {
    return {
      stufe: 'offen', teile: [], hinweise: [], ...zurueck,
      grund: `Die Zahlung vom ${datumAT(k.datum)} auf ${nummern(k.rechnungen)} ist schon zurückgebucht.`,
    };
  }
  const skonto = cent(k.rechnungen.reduce((s, r) => s + (r.skontoBetrag ?? 0), 0));
  return {
    stufe: 'pruefen', teile: k.teile, ...zurueck,
    grund: b.ausgang
      ? `${woran} zur Zahlung vom ${datumAT(k.datum)} auf ${nummern(k.rechnungen)}: ${b.rueckbuchung ? 'die Bank hat sie zurückgeholt' : 'vermutlich eine Rücklastschrift, Guthaben gibt es keines dafür'}.`
      : `${woran} zur Rückzahlung vom ${datumAT(k.datum)} auf ${nummern(k.rechnungen)}: sie kam zurück und ist wieder Guthaben des Kunden.`,
    hinweise: [
      ...(b.betrag > k.summe ? [`${euro(cent(b.betrag - k.summe))} bleiben ohne Zuordnung, etwa Spesen der Bank.`] : []),
      ...(b.ausgang && skonto > 0 ? [`Der Skonto von ${euro(skonto)} bleibt abgezogen, bis sein Eintrag im Zahlungsdialog der Rechnung gelöscht wird.`] : []),
    ],
  };
}
