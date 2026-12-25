import type { Invoice, Material, Quote, TimeEntry } from '@/types';
import { aufStellen, cent } from '@/lib/betrag';
import { normName } from '@/features/invoices/materialPositionen';
import { calcWorkMin, normProjectNumber } from '@/lib/time';
import { KEINE_MATERIALKOSTEN, type Materialkosten } from './materialkosten';
import type { Stand } from '@/components/Badge';
import { istLehrlingssatz, kostensaetzeAm, kostensatz, satzklasse, type KostenAenderung, type Satzklasse, type Stufensaetze } from '@/lib/einstufung';

/**
 * Nachkalkulation: hat die Baustelle Geld verdient?
 *
 * Die Budget-Ampel vergleicht Stunden gegen Stundenbudget. Sie sagt, ob mehr
 * gearbeitet wurde als geplant — nicht, ob dabei etwas übrig geblieben ist.
 * Das ist ein Unterschied: eine Baustelle kann im Stundenbudget bleiben und
 * trotzdem Verlust machen, wenn der Preis zu niedrig kalkuliert war.
 *
 * DIE ENTSCHEIDENDE UNTERSCHEIDUNG: `rates.fach` ist der VERRECHNUNGSSATZ,
 * also der Erlös. Was die Stunde den Betrieb KOSTET — Lohn, Lohnnebenkosten,
 * anteilige Gemeinkosten — ist eine andere Zahl und liegt darunter. Wer beide
 * verwechselt, bekommt eine Marge von null und hält sie für ein Ergebnis.
 *
 * MATERIAL ZÄHLT SEIT DEM 07.09.2026 MIT — soweit ein Einkaufspreis
 * hinterlegt ist. Es fehlte vorher ganz, und bei einem Installateur ist es
 * schnell die Hälfte der Rechnungssumme: der ausgewiesene Deckungsbeitrag war
 * damit systematisch zu hoch, und zwar in der teuersten Richtung — eine
 * Baustelle sah tragfähig aus, die es nicht war.
 *
 * Artikel OHNE hinterlegten Einkaufspreis werden nicht geschätzt, sondern
 * beim Namen genannt (`materialLuecken`). Ein zu hoher Deckungsbeitrag, der
 * SAGT, dass ihm etwas fehlt, ist besser als ein falscher, der schweigt.
 *
 * WAS AUCH JETZT NICHT DRIN IST: Gemeinkosten, soweit sie nicht schon im
 * Stundenkostensatz stecken. Das Ergebnis bleibt ein DECKUNGSBEITRAG, kein
 * Gewinn — ihn als Gewinn auszuweisen wäre eine Zahl, die zu gut aussieht und
 * auf der jemand Entscheidungen trifft.
 */

/** Stunden sind keine Ware — eine Anfahrt „1 h" hat keinen Einkaufspreis. */
function istStundenEinheit(einheit: string | undefined): boolean {
  return /^(h|std\.?|stunden?)$/i.test((einheit ?? '').trim());
}

/**
 * Eine Pauschale ist eine Leistung, keine Ware (Testbericht Runde 5, M3):
 * „Badsanierung, 1 pauschal“ hat keinen Einkaufspreis — ihre Arbeit steht
 * schon in den Personalkosten aus den Buchungen. „PA“ zählt nicht dazu: es
 * heißt ebenso oft „Paar“.
 */
function istPauschalEinheit(einheit: string | undefined): boolean {
  return /^(pauschal|pauschale|pausch\.?|psch\.?|pschl\.?)$/i.test((einheit ?? '').trim());
}

export interface KostenSaetze {
  /** Kosten je Facharbeiterstunde — NICHT der Verrechnungssatz. */
  fach: number;
  /** Kosten je Helferstunde. */
  helper: number;
  /** Kosten je Stufe (4.1); leer: Obermonteur wie Facharbeiter, Lehrling wie Helfer. */
  stufen?: Stufensaetze;
  /** Spätere Sätze mit ihrem ersten Tag (G-15). */
  aenderungen?: readonly KostenAenderung[];
}

export interface Nachkalkulation {
  projectNumber: string;
  customerName: string;
  /** Geleistete Facharbeiterstunden, Obermonteure eingeschlossen. */
  fachStunden: number;
  /** Geleistete Helferstunden. */
  helferStunden: number;
  /** Geleistete Lehrlingsstunden, alle Lehrjahre (seit 30.09.2026, 4.1). */
  lehrlingStunden: number;
  /** Personalkosten aus den geleisteten Stunden. */
  personalkosten: number;
  /**
   * Die Personalkosten nach Facharbeit, Helfer und Lehrling — für das
   * Seitenfenster der Nachkalkulation (Auftrag 04.11.2026). Gerundet auf
   * Cent; die Summe ist `personalkosten` (bis auf die Rundung je Posten).
   */
  personalJe: { fach: number; helfer: number; lehrling: number };
  /** Materialkosten aus Scheinen und Lager (bzw. dem Angebot) — 0, wenn keine bekannt. */
  materialkosten: number;
  /**
   * Woher das Material kommt: von den unterschriebenen Scheinen, aus dem,
   * was das Lager darüber hinaus bzw. ohne Schein ausgegeben hat
   * (Befund 09.11.2026), oder — kennen beide keines — aus dem angenommenen
   * Angebot (M9). `null`: weder noch.
   */
  materialQuelle: 'Scheine' | 'Scheine und Lager' | 'Lager' | 'Angebot' | null;
  /**
   * Artikel ohne hinterlegten Einkaufspreis.
   *
   * Steht in der Ansicht: solange hier etwas steht, ist der Deckungsbeitrag
   * zu hoch, und zwar um einen Betrag, den niemand kennt.
   */
  materialLuecken: string[];
  /** Erlös netto — aus Rechnungen, sonst aus dem Angebot. */
  erloes: number;
  /** Woher der Erlös stammt: verrechnet oder erst kalkuliert. */
  erloesQuelle: 'Rechnungen' | 'Angebot' | 'unbekannt';
  /** Gewährter Skonto, netto — schon vom Erlös abgezogen (G8). */
  skontoNetto: number;
  /** Was Rechnungskorrekturen gemindert haben, netto — schon vom Erlös abgezogen (G-10). */
  korrekturNetto: number;
  /** Wie viele gültige (nicht stornierte) Rechnungen den Erlös tragen. */
  rechnungen: number;
  /** Erlös minus Personal- und Materialkosten. VOR Gemeinkosten. */
  deckungsbeitrag: number;
  /** Anteil am Erlös, oder null wenn kein Erlös bekannt ist. */
  margeProzent: number | null;
}

/**
 * Rechnet eine Baustelle durch.
 *
 * Der Erlös kommt bevorzugt aus den RECHNUNGEN: was tatsächlich verrechnet
 * wurde, ist die belastbare Zahl. Erst wenn noch nicht abgerechnet ist, tritt
 * das Angebot an seine Stelle — dann steht in der Ansicht aber auch, dass es
 * eine Erwartung ist und kein Ergebnis.
 *
 * Stornierte Rechnungen zählen nicht: sie sind kein Erlös.
 */
export function rechneBaustelle(
  projectNumber: string,
  customerName: string,
  entries: TimeEntry[],
  invoices: Invoice[],
  quote: Quote | undefined,
  kosten: KostenSaetze,
  /*
    Vorbelegt, damit jeder Aufrufer, der noch kein Material kennt, dieselbe
    Rechnung bekommt wie vorher — nur eben mit einer Null, die als Null
    gemeint ist. Die Ansicht reicht die echten Werte durch.
  */
  material: Materialkosten = KEINE_MATERIALKOSTEN,
  // Für die Einkaufspreise der Angebotszeilen (Runde 3, M12).
  katalog: Material[] = [],
): Nachkalkulation {
  const pn = normProjectNumber(projectNumber);

  /*
    JE SATZ, NICHT NUR FACHARBEITER UND HELFER (seit 30.09.2026, 4.1). Die
    Stunde eines Lehrlings im 1. Lehrjahr kostet den Betrieb etwas anderes
    als die eines Obermonteurs; der Satz kommt aus der Buchung.

    UND JE ZEITRAUM (G-15): jede Stunde kostet, was an ihrem Tag galt. Vorher
    rechnete eine Lohnerhöhung auch jede Stunde davor teurer — eine längst
    abgeschlossene Baustelle bekam im Nachhinein einen anderen
    Deckungsbeitrag. Mit einem einzigen Satz ist es eine Gruppe wie bisher.
  */
  const minJeSatz = new Map<Parameters<typeof kostensatz>[1], Map<Satzklasse, number>>();
  for (const e of entries) {
    if (e.status !== 'Anwesend') continue;
    if (normProjectNumber(e.projectNumber ?? '') !== pn) continue;
    const min = calcWorkMin(e);
    if (min <= 0) continue;
    const k = satzklasse(e);
    const satz = kostensaetzeAm(kosten, e.date);
    const minJe = minJeSatz.get(satz) ?? new Map<Satzklasse, number>();
    minJeSatz.set(satz, minJe);
    minJe.set(k, (minJe.get(k) ?? 0) + min);
  }

  // Stunden auf zwei Stellen — nach derselben Regel wie Geld (G7); Minuten durch 60 treffen nie einen halben Hundertstel.
  const stunden = (min: number) => aufStellen(min / 60, 2);
  let fachMin = 0;
  let helferMin = 0;
  let lehrlingMin = 0;
  let kostenSumme = 0;
  const je = { fach: 0, helfer: 0, lehrling: 0 };
  for (const [satz, minJe] of minJeSatz) {
    for (const [k, min] of minJe) {
      const posten = stunden(min) * kostensatz(k, satz);
      if (k === 'helfer') {
        helferMin += min;
        je.helfer += posten;
      } else if (istLehrlingssatz(k)) {
        lehrlingMin += min;
        je.lehrling += posten;
      } else {
        fachMin += min;
        je.fach += posten;
      }
      kostenSumme += posten;
    }
  }
  const fachStunden = stunden(fachMin);
  const helferStunden = stunden(helferMin);
  const lehrlingStunden = stunden(lehrlingMin);
  const personalkosten = cent(kostenSumme);

  const eigene = invoices.filter(
    (i) => normProjectNumber(i.projectNumber) === pn && i.paymentStatus !== 'Storniert',
  );
  /*
    ANZAHLUNG UND SCHLUSSRECHNUNG WERDEN SCHLICHT ADDIERT — und das ist kein
    Versehen, sondern der Grund, warum `total_netto` seit Stufe 10.2 die
    RESTFORDERUNG ist und nicht die Gesamtleistung.

    Eine Anzahlung über 1.000 € und eine Schlussrechnung über 3.000 €
    Gesamtleistung ergeben zusammen 3.000 €: die Schlussrechnung trägt in
    `totalNetto` nur die 2.000 €, die sie noch fordert. Stünde dort die volle
    Leistung, zählte diese Summe 4.000 € — die Baustelle sähe um ein Drittel
    einträglicher aus, als sie ist, und zwar in der teuersten Richtung.

    `gesamtNetto` wird hier deshalb bewusst NICHT gelesen. Es steht auf dem
    Beleg und gehört in keine Summe.

    WAS DIESE ZAHL MITTEN IM PROJEKT TROTZDEM NICHT SAGT: eine Anzahlung ist
    verrechnet, aber noch nicht verdient. Solange die Baustelle läuft, steht
    ihr Betrag hier als Erlös, während die Kosten dafür erst entstehen — der
    Deckungsbeitrag sieht dann besser aus, als er ist. Am Ende stimmt er; bis
    dahin ist er eine Momentaufnahme und keine Bilanz. Das war schon bei
    Teilrechnungen so und ist mit der Anzahlung deutlicher geworden.
  */
  let erloes = 0;
  let erloesQuelle: Nachkalkulation['erloesQuelle'] = 'unbekannt';
  /*
    GEWÄHRTER SKONTO IST KEIN ERLÖS (Durchsicht 15.11.2026, G8). Er mindert
    das Entgelt: 10.000 € netto mit 3 % Skonto bezahlt sind 9.700 € verdient,
    nicht 10.000 — vorher war der Deckungsbeitrag um den Skonto zu hoch. Der
    Skonto steht brutto an der Rechnung (`skontoBetrag`, aus den Eingängen);
    netto ist sein Anteil im Verhältnis von Netto zu Brutto derselben
    Rechnung — so stimmt es auch bei Reverse Charge und 0 %.
  */
  let skontoNetto = 0;
  let korrekturNetto = 0;
  if (eigene.length > 0) {
    skontoNetto = cent(eigene.reduce((s, i) => {
      const skonto = i.skontoBetrag ?? 0;
      const brutto = i.totalBrutto ?? 0;
      return skonto > 0 && brutto > 0 ? s + cent(skonto * (i.totalNetto ?? 0) / brutto) : s;
    }, 0));
    // Was eine Rechnungskorrektur gemindert hat, ist nicht verdient (G-10).
    korrekturNetto = cent(eigene.reduce((s, i) => s + (i.korrekturNetto ?? 0), 0));
    erloes = cent(eigene.reduce((s, i) => s + (i.totalNetto ?? 0), 0) - skontoNetto - korrekturNetto);
    erloesQuelle = 'Rechnungen';
  } else if (quote && quote.status === 'Angenommen') {
    erloes = quote.totalNetto;
    erloesQuelle = 'Angebot';
  }

  /*
    MATERIAL AUS DEM ANGEBOT, DAS AUF KEINEM SCHEIN STEHT (Launch-Check
    25.09.2026, M9). Einkaufspreise kennt die Rechnung sonst nur aus den
    Scheinen. Ist dort gar kein Material erfasst, das angenommene Angebot aber
    verkauft einen Heizkörper um 250 €, stand der Deckungsbeitrag bei 100 % —
    ohne ein Wort. Sobald ein Schein Material trägt, gilt der Schein: sonst
    wäre derselbe Heizkörper doppelt gezählt.

    MIT DEM ARTIKEL AUS DEM KATALOG (Runde 3, M12): PR-2026-0193 meldete den
    Pressfitting als „ohne Einkaufspreis", obwohl der Artikel 2,10 € EK hat.
    Die Angebotszeile kennt ihren Artikel (`materialId`); gilt sein
    Einkaufspreis, zählt Menge × EK als Materialkosten. Ohne Artikel hilft der
    Name wie bei den Scheinen. Nur was dann noch keinen Preis hat, ist eine
    Lücke.
  */
  const ekNachId = new Map<string, number>();
  const ekNachName = new Map<string, number>();
  for (const m of katalog) {
    if (typeof m.einkaufspreis === 'number' && m.einkaufspreis > 0) {
      if (m.id) ekNachId.set(m.id, m.einkaufspreis);
      ekNachName.set(normName(m.name), m.einkaufspreis);
    }
  }
  let angebotKosten = 0;
  const ausAngebot: string[] = [];
  // Auch Lagerausgaben sind verbautes Material: dann gilt das Angebot nicht, sonst zählte es doppelt.
  const ausLager = material.ausLager ?? 0;
  if (quote && quote.status === 'Angenommen' && material.scheine === 0 && ausLager === 0) {
    for (const p of quote.positions ?? []) {
      // Titel und Textzeilen sind kein Material (M18).
      if ((p.art ?? 'position') !== 'position') continue;
      // Der Rabatt eines Nachtrags steht als Zeile mit negativem Betrag da (A3) — kein Material.
      if (p.netto < 0) continue;
      if (p.istArbeitszeit ?? false) continue;
      if (istStundenEinheit(p.unit)) continue;
      const ek = (p.materialId ? ekNachId.get(p.materialId) : undefined) ?? ekNachName.get(normName(p.label));
      // Eine Pauschale ohne Katalogartikel und ohne Preis ist eine Leistung, keine Lücke.
      if (ek === undefined && !p.materialId && istPauschalEinheit(p.unit)) continue;
      if (ek === undefined) ausAngebot.push(`${p.label} (aus dem Angebot)`);
      else angebotKosten += (p.qty ?? 0) * ek;
    }
  }
  const materialSumme = cent(material.kosten + angebotKosten);

  const deckungsbeitrag = cent(erloes - personalkosten - materialSumme);

  const ausDemAngebot = angebotKosten > 0 || ausAngebot.length > 0;
  return {
    projectNumber,
    customerName,
    fachStunden,
    helferStunden,
    lehrlingStunden,
    personalkosten,
    personalJe: { fach: cent(je.fach), helfer: cent(je.helfer), lehrling: cent(je.lehrling) },
    materialkosten: materialSumme,
    materialQuelle: material.scheine > 0
      ? (ausLager > 0 ? 'Scheine und Lager' : 'Scheine')
      : ausLager > 0 ? 'Lager' : ausDemAngebot ? 'Angebot' : null,
    materialLuecken: [...material.ohnePreis, ...ausAngebot],
    erloes,
    erloesQuelle,
    skontoNetto,
    korrekturNetto,
    rechnungen: eigene.length,
    deckungsbeitrag,
    // Ohne bekannten Erlös gibt es keine Marge — nicht null Prozent, sondern
    // keine Aussage. Eine Null hier läse sich wie „nichts verdient".
    margeProzent: erloes > 0 ? Math.round((deckungsbeitrag / erloes) * 1000) / 10 : null,
  };
}

/**
 * Ampel für den Deckungsbeitrag.
 *
 * GIBT EINEN ZUSTAND ZURÜCK, KEINE FARBE. Vorher standen hier die Tonnamen
 * der alten Pille; wer sie las, sah „danger" und nicht „hier wird Geld
 * verloren". Der Zustand sagt die Sache, die Anzeige entscheidet über die
 * Form.
 */
export function margenTon(k: Nachkalkulation): Stand {
  if (k.erloesQuelle === 'unbekannt') return 'ruht';
  if (k.deckungsbeitrag < 0) return 'schlecht';
  /*
    Unter zwanzig Prozent bleibt nach Gemeinkosten erfahrungsgemäß nichts
    übrig — das ist eine Warnung wert, auch wenn die Zahl formal positiv ist.

    Ebenso, wenn Material ohne Einkaufspreis mitgelaufen ist: dann ist der
    Deckungsbeitrag um einen unbekannten Betrag zu hoch, und Grün wäre eine
    Zusage, die die Zahlen nicht decken.
  */
  if (k.materialLuecken.length > 0) return 'achtung';
  if ((k.margeProzent ?? 0) < 20) return 'achtung';
  return 'gut';
}
