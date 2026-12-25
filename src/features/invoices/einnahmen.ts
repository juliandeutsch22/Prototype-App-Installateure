/**
 * Einnahmen nach Zahlungstag — für Betriebe mit Einnahmen-Ausgaben-Rechnung
 * (Durchsicht 23.11.2026, G-13 mit K-1 d).
 *
 * Dort entstehen Erlös und Umsatzsteuer mit der Zahlung, nicht mit der
 * Rechnung (§ 17 UStG). Aus denselben Zahlungen wie der Zahlungsstapel wird
 * deshalb je Eingang ein Erlös mit seinem Steueranteil — als Liste für jede
 * Kanzlei und als Stapel für BMD (`buildBmdEinnahmenCsv`).
 */
import type { BuchhaltungsStufe, Buchhaltungsart, Invoice, Zahlungseingang, Zahlungsweg } from '@/types';
import { cent } from '@/lib/betrag';
import { csvZelle } from '@/lib/csvZelle';
import { datumAT } from '@/lib/datum';
import { buchhaltungsartIm, jahrVon } from './exportUebergabe';
import { stornoBelegTag } from './stornoBelegTag';

type Zahlung = Pick<Zahlungseingang, 'invoiceId' | 'datum' | 'betrag' | 'art' | 'hinweis' | 'umbuchung' | 'geldweg'>;
type Rechnung = Invoice & { id: string };

/**
 * RECHNUNGEN VON VOR DEM WECHSEL. Ihr Erlös steht schon in den Büchern (bei
 * der doppelten Buchhaltung mit der Rechnung) oder noch nicht (bei der
 * Einnahmen-Ausgaben-Rechnung). Was davon übrig ist, regelt die Kanzlei im
 * Übergang (§ 4 Abs 10 EStG, § 17 UStG); ein Stapel, der sie mitbucht,
 * versteuerte sie zweimal oder gar nicht.
 */
export const vorDemWechsel = (stufen: readonly BuchhaltungsStufe[] | undefined, art: Buchhaltungsart, inv: Pick<Invoice, 'invoiceDate'>): boolean =>
  (buchhaltungsartIm(stufen, jahrVon(inv.invoiceDate)) === 'einnahmen') !== (art === 'einnahmen');

/** Zahlungen auf solche Rechnungen; von einer Umbuchung beide Hälften, sobald eine der Rechnungen davor liegt. */
export function zahlungenVorDemWechsel<Z extends Zahlung>(
  zahlungen: readonly Z[], rechnungen: readonly Rechnung[], stufen: readonly BuchhaltungsStufe[] | undefined, art: Buchhaltungsart,
): ReadonlySet<Z> {
  const davor = new Set(rechnungen.filter((r) => vorDemWechsel(stufen, art, r)).map((r) => r.id));
  const umbuchungen = new Set(zahlungen.filter((z) => z.umbuchung && davor.has(z.invoiceId)).map((z) => z.umbuchung));
  return new Set(zahlungen.filter((z) => davor.has(z.invoiceId) || (z.umbuchung && umbuchungen.has(z.umbuchung))));
}

/**
 * Die Rechnungen von vor dem Wechsel, die dieser Zeitraum berührt: bezahlt,
 * storniert, berichtigt oder von einer Schlussrechnung abgezogen.
 */
export function beruehrtVorDemWechsel(
  zeilen: readonly Rechnung[], zahlungen: { zahlungen: readonly Zahlung[]; rechnungen: readonly Rechnung[] } | null,
  stufen: readonly BuchhaltungsStufe[] | undefined, art: Buchhaltungsart, von: string, bis: string,
  abgezogene: (id: string) => Pick<Invoice, 'invoiceDate'> | undefined,
): string[] {
  const drin = (tag: string | null | undefined) => tag != null && tag >= von && tag <= bis;
  const treffer = new Set<string>();
  for (const i of zeilen) {
    if (vorDemWechsel(stufen, art, i)
      && ((i.paymentStatus === 'Storniert' && drin(stornoBelegTag(i))) || i.korrekturen?.some((k) => drin(k.datum)))) {
      treffer.add(i.invoiceNumber);
    }
    for (const v of drin(i.invoiceDate) ? (i.vorrechnungen ?? []) : []) {
      const a = abgezogene(v.invoiceId);
      if (a && vorDemWechsel(stufen, art, a)) treffer.add(v.invoiceNumber);
    }
  }
  const nachId = new Map((zahlungen?.rechnungen ?? []).map((r) => [r.id, r]));
  for (const z of zahlungen?.zahlungen ?? []) {
    const r = nachId.get(z.invoiceId);
    if (r && z.art !== 'Rechnungskorrektur' && drin(z.datum) && vorDemWechsel(stufen, art, r)) treffer.add(r.invoiceNumber);
  }
  return [...treffer].sort((a, b) => a.localeCompare(b, 'de'));
}

/** Ein Betrag, der im Zeitraum als Einnahme zählt — negativ, wo er zurückging. */
export interface Einnahme {
  rechnung: Rechnung;
  datum: string;
  /** Was geschah: ein Zahlungseingang oder eine Rückzahlung, Mahnkosten, oder die Hälfte einer Umbuchung zwischen zwei Steuersätzen. */
  vorgang: 'zahlung' | 'mahnkosten' | 'umbuchung';
  weg: Zahlungsweg | 'Umbuchung';
  brutto: number;
  netto: number;
  steuer: number;
  /** `null`: ohne Steuersatz — Mahnkosten, oder die Rechnung trägt keinen. */
  satz: number | null;
  /** Kennung der Umbuchung: ihre zweite Hälfte trägt dieselbe. */
  umbuchung?: string;
  hinweis: string;
  /** Die Rechnung stammt aus der Zeit vor dem Wechsel: steht in der Liste, bucht im Stapel aber nicht. */
  davor: boolean;
}

const steuerSatz = (r: Invoice): number | null => (r.reverseCharge ? 0 : (r.vatRate ?? null));

/** Gleich versteuert: dann hat sich mit der Umbuchung keine Einnahme geändert. */
const gleicheSteuer = (a: Invoice, b: Invoice) =>
  !!a.reverseCharge === !!b.reverseCharge && cent((steuerSatz(a) ?? -1) * 100) === cent((steuerSatz(b) ?? -1) * 100);

/**
 * Die Einnahmen eines Zeitraums, nach Tag.
 *
 * SKONTO UND RECHNUNGSKORREKTUR STEHEN NICHT DA: es ist weniger geflossen, und
 * das ist schon die ganze Wirkung. Auch eine Umbuchung zwischen zwei gleich
 * versteuerten Rechnungen ändert nichts. Bei verschiedener Steuer wandert der
 * Erlös von der einen zur anderen, mit zwei Zeilen, die sich aufheben.
 */
export function einnahmenIm(
  zahlungen: readonly Zahlung[], rechnungen: readonly Rechnung[], von: string, bis: string,
  stufen: readonly BuchhaltungsStufe[] | undefined,
): { einnahmen: Einnahme[]; ohneRechnung: number } {
  const nachId = new Map(rechnungen.map((r) => [r.id, r]));
  const davor = zahlungenVorDemWechsel(zahlungen, rechnungen, stufen, 'einnahmen');
  const einnahmen: Einnahme[] = [];
  let ohneRechnung = 0;
  const imZeitraum = zahlungen.filter((z) => z.datum >= von && z.datum <= bis).sort((a, b) => a.datum.localeCompare(b.datum));
  for (const z of imZeitraum) {
    if (z.art === 'Skonto' || z.art === 'Rechnungskorrektur') continue;
    const rechnung = nachId.get(z.invoiceId);
    if (!rechnung) {
      ohneRechnung += 1;
      continue;
    }
    const mahnkosten = z.art === 'Mahnkosten';
    let zusatz = '';
    if (z.art === 'Umbuchung') {
      const andere = imZeitraum.find((x) => x !== z && x.umbuchung && x.umbuchung === z.umbuchung);
      const partner = andere && nachId.get(andere.invoiceId);
      if (!partner) {
        ohneRechnung += 1;
        continue;
      }
      if (gleicheSteuer(rechnung, partner)) continue;
      zusatz = `Guthaben umgebucht ${z.betrag < 0 ? 'auf' : 'von'} ${partner.invoiceNumber}, andere Umsatzsteuer`;
    }
    const satz = mahnkosten ? null : steuerSatz(rechnung);
    const steuer = satz ? cent(z.betrag - z.betrag / (1 + satz)) : 0;
    einnahmen.push({
      rechnung,
      datum: z.datum,
      vorgang: mahnkosten ? 'mahnkosten' : z.art === 'Umbuchung' ? 'umbuchung' : 'zahlung',
      // Ohne Geldweg (Altbestand, Kontoauszug) kam es über die Bank — wie im Zahlungsstapel.
      weg: z.art === 'Mahnkosten' ? (z.geldweg ?? 'Überweisung') : z.art,
      brutto: cent(z.betrag),
      netto: cent(z.betrag - steuer),
      steuer,
      satz,
      umbuchung: z.umbuchung ?? undefined,
      hinweis: [
        zusatz,
        mahnkosten ? 'Mahnspesen und Zinsen, ohne Umsatzsteuer' : z.betrag < 0 && !zusatz ? 'Rückzahlung' : '',
        !mahnkosten && rechnung.reverseCharge ? 'Übergang der Steuerschuld (§ 19 Abs 1a UStG)' : '',
        !mahnkosten && satz == null ? 'Rechnung ohne Steuersatz, bitte prüfen' : '',
        davor.has(z) ? 'Rechnung von vor dem Wechsel der Buchhaltung, bucht die Kanzlei' : '',
        z.art === 'Umbuchung' ? '' : (z.hinweis ?? ''),
      ].filter(Boolean).join('; '),
      davor: davor.has(z),
    });
  }
  return { einnahmen, ohneRechnung };
}

export const einnahmenSumme = (e: readonly Einnahme[]) => ({
  brutto: cent(e.reduce((s, x) => s + x.brutto, 0)),
  netto: cent(e.reduce((s, x) => s + x.netto, 0)),
  steuer: cent(e.reduce((s, x) => s + x.steuer, 0)),
});

const zahl = (n: number) => n.toFixed(2).replace('.', ',');

const KOPF = ['Datum', 'Rechnung', 'Kunde', 'Zahlungsart', 'Brutto', 'Netto', 'Steuer', 'USt-Satz %', 'Hinweis'];

/**
 * Die Liste „Einnahmen nach Zahlungstag“, mit einer Summe je Steuersatz — so
 * braucht sie die Voranmeldung. Rechnungen von vor dem Wechsel stehen in den
 * Zeilen, aber in keiner Summe: ihre Steuer ist vielleicht schon gemeldet.
 */
export function buildEinnahmenCsv(einnahmen: readonly Einnahme[]): string {
  const satzText = (s: number | null) => (s == null ? '' : zahl(s * 100));
  const zeile = (felder: readonly string[]) => felder.map(csvZelle).join(';');
  const zeilen = einnahmen.map((e) => zeile([
    datumAT(e.datum), e.rechnung.invoiceNumber, e.rechnung.customerName, e.weg,
    zahl(e.brutto), zahl(e.netto), zahl(e.steuer), satzText(e.satz), e.hinweis,
  ]));
  const gruppe = (e: Einnahme) => (e.vorgang === 'mahnkosten' ? 'Mahnspesen und Zinsen'
    : e.rechnung.reverseCharge ? 'Übergang der Steuerschuld' : e.satz == null ? 'ohne Steuersatz' : `${satzText(e.satz)} %`);
  const gilt = einnahmen.filter((e) => !e.davor);
  const davor = einnahmen.filter((e) => e.davor);
  const gruppen = [...new Set(gilt.map(gruppe))].sort((a, b) => b.localeCompare(a, 'de', { numeric: true }));
  const summe = (text: string, e: readonly Einnahme[]) => {
    const s = einnahmenSumme(e);
    return zeile([text, '', '', '', zahl(s.brutto), zahl(s.netto), zahl(s.steuer), '', '']);
  };
  return `${[
    zeile(KOPF), ...zeilen, zeile(KOPF.map(() => '')),
    ...gruppen.map((g) => summe(`Summe ${g}`, gilt.filter((e) => gruppe(e) === g))),
    summe('Summe', gilt),
    ...(davor.length > 0 ? [summe('Nicht in der Summe: Rechnungen von vor dem Wechsel der Buchhaltung', davor)] : []),
  ].join('\r\n')}\r\n`;
}

export const einnahmenFilename = (von: string, bis: string) => `Einnahmen_${von}_bis_${bis}.csv`;
