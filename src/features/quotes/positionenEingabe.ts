import { cent, positionNetto, rabattAnteil, titelSummen, type InvoicePosition, type PositionsArt } from '@/features/invoices/totals';
import type { Quote } from '@/types';
import { leseZahl, preisAlsText, zahlAlsText, zahlOder } from '@/lib/zahl';

/*
  DIE POSITIONEN EINES ANGEBOTS ALS EINGABE (Paket 18 aus `QuotesView`
  herausgelöst): was im Formular getippt steht, was davon gespeichert wird
  und was als Stundenbudget in die Baustelle wandert.
*/

/**
 * Zahl aus einem Eingabefeld — über die zentrale Lesung (M15). „7.500,50“
 * ergab hier vorher 0; was sich nicht eindeutig lesen lässt, meldet das
 * Feld, und angelegt wird erst, wenn alles lesbar ist.
 */
export function num(v: string): number {
  return zahlOder(v, 0);
}

export interface ZeilenEingabe {
  /** Position, Titel oder Text (M18). Titel und Text tragen nur die Bezeichnung. */
  art: Exclude<PositionsArt, 'baustelle'>;
  label: string;
  qty: string;
  unit: string;
  unitPrice: string;
  /** Rabatt auf diese Position in Prozent, leer = keiner (M18). */
  rabatt: string;
  /** Aus dem Katalog übernommen — der Artikel. */
  materialId?: string | null;
  /** Zählt diese Zeile als Facharbeiterstunde ins Budget? */
  istArbeitszeit: boolean;
  /**
   * Hat jemand den Haken selbst gesetzt oder entfernt? Solange nicht, folgt
   * er der Einheit — siehe `istStundenEinheit`.
   */
  hakenVonHand?: boolean;
}

/*
  DER HAKEN FOLGT DER EINHEIT, BIS JEMAND IHN ANFASST.

  Jede neue Position begann mit „h" und angehaktem „Zählt als Arbeitszeit".
  Wer die Einheit auf „Stk" änderte, behielt den Haken — und die Armatur
  zählte als Stunde. Im Probelauf: 16 Stunden Montage plus eine Armatur
  ergaben ein Budget von 17 h; zwanzig Rohrschellen wären zwanzig Stunden
  gewesen. Die Ampel der Baustelle misst danach gegen ein Budget, das es nie
  gab, und bleibt grün, während der Auftrag reisst.

  Wer den Haken von Hand setzt oder entfernt, behält ihn: die
  Anfahrtspauschale in „h" ist genau der Fall, für den es ihn gibt.
*/
export function istStundenEinheit(einheit: string): boolean {
  return /^(h|std\.?|stunden?)$/i.test(einheit.trim());
}

/*
  HELFERSTUNDEN SIND KEIN BUDGET DER AMPEL (Prüflauf 25.09.2026, P2-22). Die
  Budget-Ampel der Baustelle misst die FACHARBEITERzeit (`calcBudgetState`
  bekommt `fachMin`); eine Zeile „Helferstunden, 10 h" zählte trotzdem von
  selbst ins Budget, und die Ampel blieb um genau diese Stunden zu lange
  grün. Der Haken folgt deshalb auch der Bezeichnung — wer ihn von Hand
  setzt, behält ihn.
*/
export function zaehltAlsArbeitszeit(einheit: string, bezeichnung: string): boolean {
  return istStundenEinheit(einheit) && !/helfer/i.test(bezeichnung);
}

/*
  NUR STUNDEN SIND ARBEITSZEIT (Runde 6, G24). Der Haken nahm die Menge als
  Stunden, egal welche Einheit dastand: „1 Pauschale“ mit Haken ergab 1 h
  Budget. Deshalb gibt es den Haken nur bei einer Stunden-Einheit, und was
  ein Entwurf von früher bei einer anderen Einheit noch angehakt trägt,
  zählt nicht. Eine Pauschale bringt kein Budget — die Stunden dazu stehen
  als eigene Position in h oder als Budget an der Baustelle.
*/
function zaehltWirklich(z: Pick<ZeilenEingabe, 'istArbeitszeit' | 'unit'>): boolean {
  return z.istArbeitszeit && istStundenEinheit(z.unit);
}

/*
  EINE NEUE ZEILE BEGINNT OHNE EINHEIT UND OHNE HAKEN (Launch-Check
  25.09.2026, M7). Mit „h" vorbelegt zählte „1 Heizkörper", bei dem niemand
  die Einheit anfasste, als Stunde ins Budget (4,5 statt 3,5 h). Wer „h"
  einträgt, bekommt den Haken wie bisher von selbst.
*/
export const LEERE_ZEILE: ZeilenEingabe = {
  art: 'position',
  label: '',
  qty: '',
  unit: '',
  unitPrice: '',
  rabatt: '',
  istArbeitszeit: false,
};

/** Ein Titel oder ein Text: nur die Bezeichnung (M18). */
export const ohnePreis = (art: 'titel' | 'text'): ZeilenEingabe => ({ ...LEERE_ZEILE, art });

/**
 * Was an einer Zeile nicht stimmt, bevor gespeichert wird: eine unlesbare
 * Zahl (M15) oder ein Rabatt, der keiner ist. `null`, wenn alles passt.
 */
export function zeilenFehler(zeilen: ZeilenEingabe[]): string | null {
  for (const z of zeilen) {
    if (z.art !== 'position') continue;
    const f = leseZahl(z.qty).fehler ?? leseZahl(z.unitPrice).fehler ?? leseZahl(z.rabatt).fehler;
    if (f) return f;
    if (z.rabatt.trim() && rabattAnteil(num(z.rabatt)) === null) {
      return `Der Rabatt bei „${z.label.trim() || 'einer Position'}“ muss zwischen 0 und 100 % liegen.`;
    }
  }
  return null;
}

/** Trägt die Zeile schon etwas? — Enter legt hinter einer leeren keine zweite an, der Katalog ersetzt sie. */
export const istLeereZeile = (z: ZeilenEingabe): boolean =>
  !z.label.trim() && !z.qty.trim() && !z.unitPrice.trim() && z.art === 'position';

/** Was die eine Position kostet, so weit sie schon getippt ist. */
export const zeilenNetto = (z: ZeilenEingabe): number =>
  positionNetto(num(z.qty), cent(num(z.unitPrice)), rabattAnteil(num(z.rabatt)));

/** Eine Baustellenzeile gibt es nur auf der Sammelrechnung — ein Angebot gilt einer Baustelle. */
type Angebotsposition = Omit<InvoicePosition, 'art' | 'baustelle'> & { art?: ZeilenEingabe['art'] };

/** Die gespeicherten Positionen — Titel und Text zählen mit ihrer Bezeichnung, eine Position braucht eine Menge. */
export function positionenAus(zeilen: ZeilenEingabe[]): Angebotsposition[] {
  return zeilen
    .filter((z) => z.label.trim() && (z.art !== 'position' || num(z.qty) > 0))
    .map((z): Angebotsposition & { istArbeitszeit: boolean } => {
      if (z.art !== 'position') {
        return { art: z.art, label: z.label.trim(), qty: 0, unit: '', unitPrice: 0, netto: 0, istArbeitszeit: false };
      }
      const qty = num(z.qty);
      const unitPrice = cent(num(z.unitPrice));
      const rabattProzent = rabattAnteil(num(z.rabatt));
      return {
        label: z.label.trim(),
        qty,
        unit: z.unit,
        unitPrice,
        netto: positionNetto(qty, unitPrice, rabattProzent),
        ...(rabattProzent ? { rabattProzent } : {}),
        ...(z.materialId ? { materialId: z.materialId } : {}),
        // Gespeichert, damit ein wieder geöffneter Entwurf ihn nicht raten muss.
        istArbeitszeit: zaehltWirklich(z),
      };
    });
}

/**
 * Die kalkulierten Facharbeiterstunden — nur aus Zeilen, die tatsächlich
 * Arbeitszeit sind.
 *
 * Eine Anfahrtspauschale kann die Einheit „h" tragen und ist trotzdem keine
 * Arbeitszeit. Würde man einfach alle Stunden-Zeilen summieren, bekäme die
 * Baustelle ein zu hohes Budget und die Ampel bliebe grün, während der
 * Auftrag längst gerissen ist.
 *
 * NUR ZEILEN, DIE AUCH GESPEICHERT WERDEN (P2-22) — dieselbe Bedingung wie
 * bei `positionenAus`. Eine Zeile ohne Bezeichnung fällt beim Speichern weg;
 * ihre Stunden standen trotzdem im Budget.
 */
export const stundenAus = (zeilen: ZeilenEingabe[]): number =>
  zeilen
    .filter((z) => z.art === 'position' && zaehltWirklich(z) && z.label.trim() && num(z.qty) > 0)
    .reduce((s, z) => s + num(z.qty), 0);

/** Die Summe je Titel, an der Stelle der Eingabezeile (nicht der gespeicherten). */
export const titelSummenAus = (zeilen: ZeilenEingabe[]) => titelSummen(zeilen.map((z) => ({
  art: z.art,
  netto: z.art === 'position' && z.label.trim() && num(z.qty) > 0 ? zeilenNetto(z) : 0,
})));

/**
 * Die Positionen eines gespeicherten Angebots zum Bearbeiten.
 *
 * DER HAKEN „ARBEITSZEIT" STEHT ERST SEIT DEM 24.09. AN DER POSITION. Fehlt
 * er, wird er aus der Einheit abgeleitet (`geraten`) — und die Ansicht sagt
 * das, samt der Stundenzahl, die bisher gespeichert war. Sonst würde aus
 * einer Anfahrtspauschale in „h" beim Speichern still Budget.
 */
export function zeilenAus(q: Pick<Quote, 'positions'>): { zeilen: ZeilenEingabe[]; geraten: boolean } {
  return {
    geraten: q.positions.some((p) => p.istArbeitszeit === undefined),
    zeilen: q.positions.length
      ? q.positions.map((p) =>
          p.art === 'titel' || p.art === 'text'
            ? { ...ohnePreis(p.art), label: p.label }
            : {
                art: 'position' as const,
                label: p.label,
                qty: zahlAlsText(p.qty),
                unit: p.unit,
                unitPrice: preisAlsText(p.unitPrice),
                rabatt: p.rabattProzent != null ? zahlAlsText(p.rabattProzent) : '',
                materialId: p.materialId ?? null,
                istArbeitszeit: p.istArbeitszeit ?? zaehltAlsArbeitszeit(p.unit, p.label),
                hakenVonHand: p.istArbeitszeit !== undefined,
              })
      : [{ ...LEERE_ZEILE }],
  };
}
