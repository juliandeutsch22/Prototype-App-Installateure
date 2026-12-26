import { stornoNummerImExport, stornoTagImExport } from './exportUebergabe';
import type { Invoice, RechnungsArt, Vorrechnung, Zahlungseingang, Zahlungsweg } from '@/types';
import { cent } from '@/lib/betrag';
import { korrekturenImZeitraum } from './buchhaltungExport';
import type { Einnahme } from './einnahmen';
import { baustellenKurz } from './sammelrechnung';
import { csvZelle as cell } from '@/lib/csvZelle';

/**
 * Buchungsstapel für BMD NTCS.
 *
 * WAS DIESE DATEI VOM RECHNUNGSAUSGANGSBUCH UNTERSCHEIDET. Das Journal
 * (`buchhaltungExport.ts`) ist eine LISTE: es beschreibt Rechnungen und
 * überlässt der Kanzlei, was sie damit bucht. Diese Datei hier ist eine
 * BUCHUNG — sie sagt, welches Konto im Soll und welches im Haben steht.
 * Damit ist sie um Größenordnungen nützlicher und um Größenordnungen
 * gefährlicher: eine falsch kontierte Zeile fällt frühestens beim
 * Jahresabschluss auf.
 *
 * DESHALB RÄT SIE NICHT. Jedes Konto kommt aus dem Kontenrahmen des Betriebs
 * (`buchungskonten`), den Administrator, Geschäftsführung oder Buchhaltung in
 * den Einstellungen pflegen. Fehlt auch nur eines, das für den Zeitraum
 * gebraucht wird, entsteht KEINE Datei — es kommt eine Liste dessen heraus,
 * was fehlt. Eine Datei mit Lücken sähe importierbar aus.
 *
 * GEBUCHT WIRD BRUTTO MIT STEUERCODE, wie BMD es erwartet: eine Zeile je
 * Vorgang, der Steuerbetrag ergibt sich aus dem Code. Zwei Zeilen mit Netto
 * und Steuer getrennt wären dasselbe Ergebnis mit doppeltem Abstimmaufwand.
 */

/*
  `anzahlung` trägt seit 09.11.2026 einen Steuersatz wie das Erlöskonto, und
  `anzahlung_rc` ist das Anzahlungskonto für Bauleistungen mit Übergang der
  Steuerschuld — siehe `anzahlungskonto` in `buildBmdCsv`. `mahnkosten` nimmt
  bezahlte Mahnspesen und Verzugszinsen auf (Zahlungsstapel).

  `kassa`, `karte` und `zahlung_sonstige` (seit 30.11.2026, Durchsicht G-4,
  Kanzleirecherche K-1 a) sind die Geldkonten der übrigen Zahlungsarten:
  Bargeld liegt in der Kassa, eine Kartenzahlung ist bis zur Auszahlung des
  Anbieters eine Forderung gegen ihn, Scheck und Gegenverrechnung sind auch
  kein Bankgeld. Siehe `GELDKONTO` in `buildBmdZahlungenCsv`.
*/
export type Kontozweck =
  | 'erloes' | 'reverse_charge' | 'anzahlung' | 'anzahlung_rc' | 'debitoren' | 'bank' | 'skonto' | 'mahnkosten'
  | 'kassa' | 'karte' | 'zahlung_sonstige';

export interface Buchungskonto {
  zweck: Kontozweck;
  /**
   * Beim Erlös- und beim Anzahlungskonto: der Steuersatz als Anteil
   * (0.2 = 20 %). Ein Anzahlungskonto ohne Satz stammt aus der Zeit vor der
   * Trennung nach Steuersätzen (bis 09.11.2026) und gilt für 20 %.
   */
  ustSatz?: number | null;
  konto: string;
  steuercode?: string | null;
}

export interface BmdZeile {
  soll: string;
  haben: string;
  /** TT.MM.JJJJ — so, wie BMD es liest. */
  belegdatum: string;
  belegnummer: string;
  buchungstext: string;
  betrag: number;
  steuercode: string;
  /**
   * Die Kunden- bzw. Debitorennummer aus dem Kundenstamm (Testbericht
   * 30.09.2026, H7 vorgebaut) — leer, wo keine hinterlegt ist.
   */
  debitor?: string;
}

/** Die Debitorennummer einer Rechnung — aus dem Kundenstamm, von der Ansicht gereicht. */
export type DebitorVon = (inv: Invoice) => string | null | undefined;

/** Was der Stapel von einer abgezogenen Rechnung wissen muss: Art und Steuerbehandlung. */
export type Abgezogene = { art?: RechnungsArt } & Pick<Invoice, 'reverseCharge' | 'vatRate'>
  & Partial<Pick<Invoice, 'invoiceDate' | 'totalBrutto' | 'bezahltBetrag'>>;

/**
 * Art und Steuerbehandlung einer abgezogenen Rechnung, nach ihrer Kennung —
 * von der Ansicht gereicht, weil die Anzahlung meist Monate vor der
 * Schlussrechnung liegt und damit nicht im Zeitraum. `undefined` heißt:
 * nicht bekannt. Die Steuerbehandlung gehört dazu, seit jede ihr eigenes
 * Anzahlungskonto hat (09.11.2026): umgebucht wird von dem Konto, auf das
 * die Anzahlung gebucht wurde.
 */
export type AbgezogeneVon = (invoiceId: string) => Abgezogene | undefined;

export interface BmdErgebnis {
  /** Leer, solange etwas fehlt. */
  csv: string;
  zeilen: BmdZeile[];
  /**
   * Was im Kontenrahmen fehlt — in Worten, nicht als Schlüssel. Genau diese
   * Sätze stehen in der Ansicht.
   */
  fehlend: string[];
}

/**
 * AB WANN EINE ANZAHLUNG ERST MIT DER ZAHLUNG BUCHT (Kanzleirecherche, K-1 c).
 *
 * Die Umsatzsteuer einer Anzahlung entsteht mit ihrer Vereinnahmung, nicht mit
 * der Rechnung (§ 19 Abs 2 Z 1 lit a UStG). Deshalb bucht die
 * Anzahlungsrechnung im Rechnungsstapel nichts mehr; ihre Zahlung bucht im
 * Zahlungsstapel an das Anzahlungskonto, mit dessen Steuercode.
 *
 * ES ZÄHLT DAS DATUM DER ANZAHLUNGSRECHNUNG, nicht das der Zahlung. Eine
 * ältere steht bei der Kanzlei schon als Forderung, ihre Steuer ist gemeldet;
 * ihre Zahlung gleicht weiter diese Forderung aus. So bucht jede Anzahlung von
 * Anfang bis Ende nach einer Regel, und ein schon übergebener Zeitraum sieht
 * beim zweiten Zusammenstellen gleich aus. Der 1. Jänner, damit die Umstellung
 * auf ein Wirtschaftsjahr fällt und kein Monat beide Regeln mischt.
 */
export const ANZAHLUNG_BUCHT_MIT_ZAHLUNG_AB = '2027-01-01';

const buchtMitZahlung = (r: Pick<Abgezogene, 'art' | 'invoiceDate'>): boolean =>
  r.art === 'anzahlung' && r.invoiceDate != null && r.invoiceDate >= ANZAHLUNG_BUCHT_MIT_ZAHLUNG_AB;

export interface BmdRechnungen extends BmdErgebnis {
  /** Anzahlungsrechnungen des Zeitraums, die hier nichts buchen — erst ihre Zahlung (K-1 c). */
  anzahlungenOhneBuchung: string[];
  /** Verrechnete Anzahlungen, die noch nicht voll bezahlt sind: ihre Steuer käme erst mit der Zahlung. */
  verrechnetUnbezahlt: string[];
}

/*
  DIE SPALTENNAMEN SIND UNGEPRÜFT (offene Punkte C4). Es gab keine
  Importdefinition, gegen die sie hätten geprüft werden können; BMD liest
  eine CSV über eine Definition, die in der Kanzlei angelegt wird. Vor dem
  ersten Import eine Beispieldatei mit der Kanzlei abgleichen — ändert sie
  einen Namen, dann hier, und `tests/unit/bmdExport.test.ts` zieht mit.
*/
const KOPF = [
  'Sollkonto', 'Habenkonto', 'Belegdatum', 'Belegnummer', 'Buchungstext', 'Betrag', 'Steuercode',
];

/*
  DIE KUNDENNUMMER STEHT AM ENDE — IN JEDER ZEILE (Runde 3, M5). Eine Kanzlei
  ordnet die Spalten einmal zu; eine neue Spalte in der Mitte verschöbe jede
  Zuordnung danach. Bis zum 06.10. kam die Spalte nur, wenn wenigstens ein
  Kunde eine Nummer hatte — der Pilotbetrieb sah sie deshalb nie, obwohl das
  Handbuch sie beschrieb. Jetzt steht sie immer da: die Kundennummer, sonst
  das Sammelkonto der Debitoren. Ob BMD sie als Personenkonto liest, klärt der
  Importtest mit der Kanzlei; bis dahin ist der Stapel vorgebaut.
*/
const KUNDENNUMMER = 'Kundennummer';

function alsCsv(zeilen: BmdZeile[]): string {
  const csv = [
    [...KOPF, KUNDENNUMMER].join(';'),
    ...zeilen.map((z) =>
      [
        z.soll, z.haben, z.belegdatum, z.belegnummer, z.buchungstext, betrag(z.betrag), z.steuercode,
        z.debitor ?? '',
      ]
        .map(cell)
        .join(';'),
    ),
  ].join('\r\n');
  return `${csv}\r\n`;
}

/** Beträge mit Komma — BMD liest in deutscher Schreibweise. */
const betrag = (n: number) => n.toFixed(2).replace('.', ',');

function datum(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split('-');
  return `${t}.${m}.${j}`;
}

/** Steuersätze werden auf vier Nachkommastellen verglichen, nicht auf Gleitkomma. */
const satzSchluessel = (s: number | null | undefined) => (s ?? 0).toFixed(4);

const prozent = (s: number) => `${(s * 100).toFixed(2).replace(/[.,]?0+$/, '')} %`;

/**
 * Das Anzahlungskonto einer Anzahlung — gewählt wie das Erlöskonto, nach
 * ihrer Steuerbehandlung (Durchsicht 09.11.2026).
 *
 * Bis dahin ging jede Anzahlung auf das eine Anzahlungskonto mit dessen
 * Steuercode. Eine Anzahlung mit Übergang der Steuerschuld oder mit 0 %
 * bekam so 20 % Umsatzsteuer, die niemand schuldet, und die Umbuchung bei
 * der Schlussrechnung zog vom Konto mehr ab, als darauf stand.
 */
function anzahlungskontoWahl(konten: readonly Buchungskonto[], vermisst: (satz: string) => void) {
  const anzahlungRc = konten.find((k) => k.zweck === 'anzahlung_rc');
  const altesAnzahlungskonto = konten.find((k) => k.zweck === 'anzahlung' && k.ustSatz == null);
  const anzahlungen = new Map(
    konten.filter((k) => k.zweck === 'anzahlung' && k.ustSatz != null).map((k) => [satzSchluessel(k.ustSatz), k]),
  );
  /*
    DAS ANZAHLUNGSKONTO OHNE SATZ (Altbestand bis 09.11.2026) gilt für 20 %.
    Es war das eine Konto für alle Anzahlungen, im Vorschlag mit M20, und
    richtig nur für den Normalsatz; die Daten werden nicht umgeschrieben.
    Ein ausdrücklich für 20 % hinterlegtes Konto geht vor.
  */
  const NORMALSATZ = satzSchluessel(0.2);
  if (altesAnzahlungskonto && !anzahlungen.has(NORMALSATZ)) anzahlungen.set(NORMALSATZ, altesAnzahlungskonto);

  return function anzahlungskonto(r: Pick<Invoice, 'invoiceNumber'> & Abgezogene): Buchungskonto | undefined {
    if (r.reverseCharge) {
      if (!anzahlungRc) {
        vermisst('Konto für erhaltene Anzahlungen auf Bauleistungen mit Übergang der Steuerschuld (§ 19 Abs 1a UStG)');
      }
      return anzahlungRc;
    }
    if (r.vatRate == null) {
      vermisst(
        `Die Rechnung ${r.invoiceNumber} trägt keinen Steuersatz — ohne ihn ist kein Erlöskonto `
        + 'zuzuordnen. Bitte den Beleg prüfen.',
      );
      return undefined;
    }
    const k = anzahlungen.get(satzSchluessel(r.vatRate));
    if (!k) vermisst(`Konto für erhaltene Anzahlungen mit ${prozent(r.vatRate)} Umsatzsteuer`);
    return k;
  };
}

/** Das Erlöskonto einer Rechnung nach ihrer Steuerbehandlung — für den Buchungs- und den Einnahmenstapel. */
function erloeskontoWahl(konten: readonly Buchungskonto[], vermisst: (satz: string) => void) {
  const erloes = new Map(konten.filter((k) => k.zweck === 'erloes').map((k) => [satzSchluessel(k.ustSatz), k]));
  const rc = konten.find((k) => k.zweck === 'reverse_charge');
  /** Das Gegenkonto einer Rechnung — und `undefined`, wenn es nicht hinterlegt ist. */
  return function gegenkonto(i: Invoice): Buchungskonto | undefined {
    if (i.reverseCharge) {
      if (!rc) vermisst('Erlöskonto für Bauleistungen mit Übergang der Steuerschuld (§ 19 Abs 1a UStG)');
      return rc;
    }
    /*
      EIN FEHLENDER STEUERSATZ IST NICHT NULL PROZENT. Am Beleg ist `vatRate`
      erst seit einer späteren Fassung Pflicht; ein Altbestand kann ohne ihn
      dastehen. Ihn als 0 zu lesen hiesse, eine Rechnung mit 20 % auf das
      Erlöskonto für steuerfreie Umsätze zu buchen — richtig aussehend,
      falsch gebucht, und erst der Jahresabschluss merkt es. Lieber steht der
      Export still und nennt die Rechnung beim Namen.
    */
    if (i.vatRate == null) {
      vermisst(
        `Die Rechnung ${i.invoiceNumber} trägt keinen Steuersatz — ohne ihn ist kein Erlöskonto `
        + 'zuzuordnen. Bitte den Beleg prüfen.',
      );
      return undefined;
    }
    const k = erloes.get(satzSchluessel(i.vatRate));
    if (!k) vermisst(`Erlöskonto für ${prozent(i.vatRate)} Umsatzsteuer`);
    return k;
  };
}

/**
 * Baut den Buchungsstapel für einen Zeitraum.
 *
 * STORNIERTE RECHNUNGEN GEHEN MIT, UND ZWAR ZWEIMAL, wenn beides in den
 * Zeitraum fällt: die ursprüngliche Buchung, weil sie stattgefunden hat, und
 * die Stornobuchung mit vertauschten Konten am Stornotag. Eine stornierte
 * Rechnung wegzulassen hiesse, einen Vorgang zu unterschlagen, der einmal in
 * den Büchern stand.
 */
export function buildBmdCsv(
  invoices: Invoice[],
  konten: Buchungskonto[],
  von: string,
  bis: string,
  debitorVon?: DebitorVon,
  abgezogeneVon?: AbgezogeneVon,
  /** Rechnungen, deren Gegenbuchung die Kanzlei im Buchungsstapel schon hat (G-9). */
  schonUebergeben?: ReadonlySet<string>,
): BmdRechnungen {
  const debitoren = konten.find((k) => k.zweck === 'debitoren');
  const fehlend: string[] = [];
  const vermisst = (satz: string) => {
    if (!fehlend.includes(satz)) fehlend.push(satz);
  };

  const gegenkonto = erloeskontoWahl(konten, vermisst);

  const anzahlungskonto = anzahlungskontoWahl(konten, vermisst);

  const korrekturen = korrekturenImZeitraum(invoices, von, bis);
  const mitKorrektur = new Set(korrekturen.map(({ i }) => i));
  const alleImZeitraum = invoices
    .filter((i) => {
      if (i.invoiceDate >= von && i.invoiceDate <= bis) return true;
      if (mitKorrektur.has(i)) return true;
      // Runde 3, M7: dasselbe Belegdatum wie Liste, PDF, Archiv und Ausgangsbuch.
      const t = stornoTagImExport(i, schonUebergeben);
      return t != null && t >= von && t <= bis;
    })
    .sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber, 'de'));
  /*
    EINE ANZAHLUNGSRECHNUNG AB 2027 BUCHT HIER NICHTS (K-1 c), auch ihr Storno
    nicht: was darauf eingegangen ist, geht als Rückzahlung oder Umbuchung
    zurück. Sie braucht hier deshalb auch kein Konto.
  */
  const imZeitraum = alleImZeitraum.filter((i) => !buchtMitZahlung(i));

  if (imZeitraum.length > 0 && !debitoren) {
    vermisst('Sammelkonto für Forderungen aus Lieferungen und Leistungen (Debitoren)');
  }

  const zeilen: BmdZeile[] = [];
  const verrechnetUnbezahlt: string[] = [];

  /*
    WIE DIE ANZAHLUNG IN DEN ERLÖS WANDERT — so, wie sie gebucht wurde
    (offene Punkte A1, Prüflauf P2-06), und von DEM Konto, auf das sie
    gebucht wurde (seit 09.11.2026 eines je Steuerbehandlung).

    Trägt das Anzahlungskonto einen Steuercode, hat BMD die Umsatzsteuer der
    Anzahlung schon beim Buchen der Anzahlungsrechnung abgespalten: auf dem
    Konto steht das NETTO. Die Umbuchung schiebt dann genau das hinüber —
    netto und ohne Steuercode. Bisher ging sie brutto mit dem Steuercode des
    Erlöskontos, und BMD rechnete die Steuer der Anzahlung ein zweites Mal
    heraus: in der Voranmeldung stand sie doppelt.

    Ohne Steuercode am Anzahlungskonto steht dort das Brutto, und die Steuer
    ist noch nicht gebucht; dann entsteht sie beim Umbuchen, wie bisher.
  */
  const umbuchung = (
    v: { netto: number; brutto: number },
    konto: Buchungskonto,
    erloesCode: string | null | undefined,
  ) =>
    konto.steuercode
      ? { betrag: v.netto, steuercode: '' }
      : { betrag: v.brutto, steuercode: erloesCode ?? '' };

  /*
    UMGEBUCHT WIRD NUR, WAS AUF DEM ANZAHLUNGSKONTO STEHT. Eine Teilrechnung
    oder eine freiwillig abgezogene Einzelrechnung hat schon beim eigenen
    Buchen Debitoren an Erlös gebucht; holte die Schlussrechnung auch sie vom
    Anzahlungskonto, stünde ihr Erlös samt Steuer zweimal in den Büchern und
    das Anzahlungskonto ins Minus.

    Die Art steht nicht auf dem Abzug (der ist eine Kopie der Beträge),
    sondern an der abgezogenen Rechnung. Liegt sie im Zeitraum, kommt sie aus
    der Liste, sonst von der Ansicht. Altbestand ohne Art ist `einzel`, wie
    die Datenbank ihn vorbelegt. Ist die Rechnung gar nicht bekannt, entsteht
    keine Datei: raten hieße, entweder Erlös doppelt oder gar nicht zu buchen.
  */
  const nachId = new Map(invoices.map((i) => [i.id, i]));
  /** Das Anzahlungskonto, von dem umzubuchen ist — `undefined`, wenn nichts umzubuchen ist oder es fehlt. */
  function umzubuchenVon(v: Vorrechnung): Buchungskonto | undefined {
    const abgezogen = nachId.get(v.invoiceId) ?? abgezogeneVon?.(v.invoiceId);
    if (!abgezogen) {
      vermisst(
        `Von der abgezogenen Rechnung ${v.invoiceNumber} ist nicht bekannt, ob sie eine Anzahlung war — `
        + 'ohne das lässt sich nicht entscheiden, ob sie vom Anzahlungskonto umzubuchen ist. '
        + 'Bitte den Zeitraum erneut zusammenstellen',
      );
      return undefined;
    }
    if ((abgezogen.art ?? 'einzel') !== 'anzahlung') return undefined;
    if (buchtMitZahlung(abgezogen) && abgezogen.totalBrutto != null
      && cent(abgezogen.bezahltBetrag ?? 0) < cent(abgezogen.totalBrutto) && !verrechnetUnbezahlt.includes(v.invoiceNumber)) {
      verrechnetUnbezahlt.push(v.invoiceNumber);
    }
    return anzahlungskonto({ ...abgezogen, invoiceNumber: v.invoiceNumber });
  }

  for (const i of imZeitraum) {
    const gegen = gegenkonto(i);
    const storniert = i.paymentStatus === 'Storniert';
    const text = `${i.customerName}${i.projectNumber ? ` / ${baustellenKurz(i)}` : ''}`;

    /*
      DIE ANZAHLUNGSRECHNUNG BUCHT KEINEN ERLÖS. Was der Kunde vorab zahlt,
      ist eine Verbindlichkeit, solange die Leistung aussteht — erst die
      Schlussrechnung macht daraus Umsatz. Die Umsatzsteuer schuldet der
      Betrieb trotzdem schon; darum trägt auch diese Zeile den Steuercode.
    */
    const habenKonto = i.art === 'anzahlung' ? anzahlungskonto(i) : gegen;

    if (i.invoiceDate >= von && i.invoiceDate <= bis && debitoren && habenKonto) {
      zeilen.push({
        soll: debitoren.konto,
        haben: habenKonto.konto,
        belegdatum: datum(i.invoiceDate),
        belegnummer: i.invoiceNumber,
        buchungstext: text,
        betrag: i.totalBrutto ?? 0,
        steuercode: habenKonto.steuercode ?? '',
      });

      /*
        DIE SCHLUSSRECHNUNG HOLT DIE ANZAHLUNG AUS DER VERBINDLICHKEIT IN DEN
        ERLÖS. Ohne diese Zeile bliebe das Anzahlungskonto für immer stehen
        und der Umsatz wäre um die Anzahlung zu niedrig — die Rechnung selbst
        bucht ja nur die RESTforderung.
      */
      for (const v of i.vorrechnungen ?? []) {
        const anzahlung = umzubuchenVon(v);
        if (!anzahlung || !gegen) continue;
        zeilen.push({
          soll: anzahlung.konto,
          haben: gegen.konto,
          belegdatum: datum(i.invoiceDate),
          belegnummer: i.invoiceNumber,
          buchungstext: `Anzahlung ${v.invoiceNumber} verrechnet`,
          ...umbuchung(v, anzahlung, gegen.steuercode),
        });
      }
    }

    /*
      DIE RECHNUNGSKORREKTUR (G-10): wie die Rechnung, mit vertauschten Konten
      und demselben Steuercode, an ihrem eigenen Tag — so berichtigt BMD die
      Umsatzsteuer in dem Monat, in dem sich das Entgelt geändert hat (§ 16
      Abs 1 UStG). Ihre Aufhebung bucht wieder wie die Rechnung.
    */
    for (const k of korrekturen.filter((x) => x.i === i).map((x) => x.k)) {
      if (!debitoren || !habenKonto) continue;
      const mindert = k.brutto < 0;
      zeilen.push({
        soll: mindert ? habenKonto.konto : debitoren.konto,
        haben: mindert ? debitoren.konto : habenKonto.konto,
        belegdatum: datum(k.datum),
        belegnummer: k.nummer,
        buchungstext: `${mindert ? 'Rechnungskorrektur' : 'Aufhebung Rechnungskorrektur'} ${k.nummer} zu ${i.invoiceNumber} — ${k.grund}`,
        betrag: Math.abs(k.brutto),
        steuercode: habenKonto.steuercode ?? '',
      });
    }

    /*
      Die Stornobuchung ist die ursprüngliche mit vertauschten Konten, am
      Belegtag des Stornos (`stornoBelegTag`, Runde 3 M7). Ein negativer Betrag auf der ursprünglichen Seite wäre
      dasselbe Ergebnis — aber keine Buchhaltung kennzeichnet einen Storno so,
      und eine Kanzlei, die ihn übersieht, korrigiert ihn nie.
    */
    const stornoTag = storniert ? stornoTagImExport(i, schonUebergeben) : null;
    const stornoNummer = stornoNummerImExport(i, schonUebergeben);
    if (stornoTag != null && debitoren && habenKonto) {
      const tag = stornoTag;
      if (tag >= von && tag <= bis) {
        zeilen.push({
          soll: habenKonto.konto,
          haben: debitoren.konto,
          belegdatum: datum(tag),
          // Mit Stornorechnung (B7) ist sie der Beleg der Stornobuchung.
          belegnummer: stornoNummer ?? i.invoiceNumber,
          buchungstext: `${stornoNummer ? `Stornorechnung ${stornoNummer} zu` : 'Storno'} ${i.invoiceNumber}${i.cancellationNote ? ` — ${i.cancellationNote}` : ''}`,
          betrag: i.totalBrutto ?? 0,
          steuercode: habenKonto.steuercode ?? '',
        });

        /*
          UND DIE UMBUCHUNG DER ANZAHLUNG GEHT MIT ZURÜCK (Prüflauf
          25.09.2026, P2-05). Die Schlussrechnung hatte die Anzahlung aus der
          Verbindlichkeit in den Erlös geholt; ihr Storno buchte bisher nur
          die Restforderung zurück. Der Erlös blieb um die Anzahlung zu hoch
          und das Anzahlungskonto um sie zu niedrig — obwohl die Anzahlung
          nach dem Storno wieder offen auf die Leistung steht. Dieselbe Zeile
          wie beim Verrechnen, mit vertauschten Konten, am Stornotag.
        */
        for (const v of i.vorrechnungen ?? []) {
          const anzahlung = umzubuchenVon(v);
          if (!anzahlung || !gegen) continue;
          zeilen.push({
            soll: gegen.konto,
            haben: anzahlung.konto,
            belegdatum: datum(tag),
            belegnummer: stornoNummer ?? i.invoiceNumber,
            buchungstext: `Storno: Anzahlung ${v.invoiceNumber} verrechnet`,
            ...umbuchung(v, anzahlung, gegen.steuercode),
          });
        }
      }
    }
  }

  /*
    ALLES ODER NICHTS. Fehlt ein Konto, entsteht keine Datei — auch dann
    nicht, wenn neunzig Prozent der Zeilen stünden. Ein Stapel, dem die
    Zeilen eines Steuersatzes fehlen, importiert sich fehlerfrei und bucht
    einen zu niedrigen Umsatz.
  */
  const anzahlungenOhneBuchung = alleImZeitraum
    .filter((i) => buchtMitZahlung(i) && i.invoiceDate >= von && i.invoiceDate <= bis)
    .map((i) => i.invoiceNumber);
  if (fehlend.length > 0) return { csv: '', zeilen: [], fehlend, anzahlungenOhneBuchung, verrechnetUnbezahlt };

  // Kundennummer, sonst das Sammelkonto der Debitoren (Runde 3, M5).
  const nummer = new Map(imZeitraum.map((i) => [i.invoiceNumber, debitorVon?.(i)?.trim() || '']));
  for (const z of zeilen) {
    const r = imZeitraum.find((i) => i.invoiceNumber === z.belegnummer || i.stornoNummer === z.belegnummer
      || i.korrekturen?.some((k) => k.nummer === z.belegnummer));
    z.debitor = (r ? nummer.get(r.invoiceNumber) : '') || debitoren?.konto || '';
  }

  return { csv: alsCsv(zeilen), zeilen, fehlend, anzahlungenOhneBuchung, verrechnetUnbezahlt };
}

/*
  DAS GELDKONTO JE ZAHLUNGSART (Durchsicht G-4, Kanzleirecherche K-1 a).
  Bargeld liegt in der Kassa, nicht auf der Bank; eine Kartenzahlung ist bis
  zur Auszahlung des Anbieters eine Forderung gegen ihn (Verrechnungskonto —
  die Spesen und die Weiterbuchung bucht die Kanzlei aus der Abrechnung des
  Anbieters, die Senklot nicht kennt); Scheck und Gegenverrechnung gehen auf
  ein eigenes Verrechnungskonto, weil kein Konto des Einheitskontenrahmens für
  beide zugleich passt. Die Sätze stehen wörtlich in der Meldung „Für den
  Zahlungsstapel fehlt“ — sie nennen das Feld im Kontenrahmen.
*/
const GELDKONTO: Record<Zahlungsweg, { zweck: Kontozweck; fehlt: string }> = {
  Überweisung: { zweck: 'bank', fehlt: 'Bankkonto (für Überweisungen und überwiesene Rückzahlungen)' },
  Bar: { zweck: 'kassa', fehlt: 'Kassakonto (für Barzahlungen und Rückzahlungen in bar)' },
  Karte: { zweck: 'karte', fehlt: 'Verrechnungskonto für Kartenzahlungen (Bankomat- und Kreditkarte)' },
  Sonstiges: {
    zweck: 'zahlung_sonstige',
    fehlt: 'Verrechnungskonto für sonstige Zahlungseingänge (Zahlungsart „Sonstiges“: Scheck, Gegenverrechnung)',
  },
};

const MAHNKOSTEN_FEHLT = 'Konto für bezahlte Mahnspesen und Verzugszinsen (Ertrag)';

/**
 * Zahlungen, Rückzahlungen und Skonto als EIGENER Stapel (Testbericht
 * 30.09.2026, H7 vorgebaut).
 *
 * GETRENNT VOM RECHNUNGSSTAPEL, weil viele Kanzleien die Bank selbst aus dem
 * Kontoauszug buchen; wer beides importiert, bucht jede Zahlung doppelt.
 * Deshalb ein eigener Knopf und eine eigene Datei, die der Betrieb nur auf
 * Wunsch der Kanzlei weitergibt.
 *
 * - Eingang: Geldkonto an Debitoren. Das Geldkonto folgt der Zahlungsart
 *   (seit 30.11.2026, G-4): Überweisung → Bank, Bar → Kassa, Karte →
 *   Verrechnungskonto Kartenzahlungen, Sonstiges → Verrechnungskonto
 *   sonstige Zahlungseingänge.
 * - Rückzahlung (negativer Betrag): Debitoren an das Geldkonto, mit dem
 *   Betrag ohne Vorzeichen — wie die Stornobuchung mit vertauschten Konten.
 * - Skonto: Erlösschmälerung an Debitoren, mit dem Steuercode des
 *   Erlöskontos der Rechnung; so berichtigt BMD die Umsatzsteuer im Satz
 *   der Rechnung.
 * - Mahnspesen und Verzugszinsen (Eingang „Mahnkosten“, seit 09.11.2026):
 *   Geldkonto an das Konto dafür, ohne Debitoren — sie sind keine Forderung
 *   aus der Rechnung, sondern ein eigener Ertrag, und tragen keine
 *   Umsatzsteuer (Schadenersatz, kein Entgelt). Zurückgebucht mit
 *   vertauschten Konten. Das Geldkonto folgt `geldweg`; ohne ihn (Altbestand,
 *   Kontoauszug) die Bank.
 * - Umbuchung eines Guthabens (V7, 15.11.2026): EINE Zeile Debitoren an
 *   Debitoren, Beleg die Zielrechnung, der Text nennt beide Rechnungen. Es
 *   hat sich kein Geld bewegt — zwei Bankzeilen buchten eine Rückzahlung und
 *   einen Eingang, die es nie gab. Die negative Hälfte schreibt keine Zeile.
 *
 * - Zahlung auf eine Anzahlungsrechnung ab 2027 (K-1 c): Geldkonto an das
 *   Anzahlungskonto ihrer Steuerbehandlung, mit dessen Steuercode — die Steuer
 *   entsteht mit der Zahlung. Rückzahlung umgekehrt. Bei einer Umbuchung steht
 *   ihr Anzahlungskonto an der Stelle der Debitoren.
 *
 * - Rechnungskorrektur (G-10): keine Zeile. Sie ist ein Beleg, kein Geld,
 *   und steht im Rechnungsstapel.
 *
 * Wie beim Rechnungsstapel: fehlt ein Konto, entsteht keine Datei — auch das
 * Geldkonto einer Zahlungsart, die im Zeitraum vorkommt. Die Bank springt
 * nicht ein: genau das war der Fehler (G-4).
 */
export function buildBmdZahlungenCsv(
  zahlungen: Pick<Zahlungseingang, 'invoiceId' | 'datum' | 'betrag' | 'art' | 'hinweis' | 'umbuchung' | 'geldweg'>[],
  rechnungen: (Invoice & { id: string })[],
  konten: Buchungskonto[],
  von: string,
  bis: string,
  debitorVon?: DebitorVon,
): BmdErgebnis {
  const zweck = (z: Kontozweck) => konten.find((k) => k.zweck === z);
  const erloes = new Map(konten.filter((k) => k.zweck === 'erloes').map((k) => [satzSchluessel(k.ustSatz), k]));
  const skonto = zweck('skonto');
  const mahnkosten = zweck('mahnkosten');
  const debitoren = zweck('debitoren');
  const rc = zweck('reverse_charge');
  const nachId = new Map(rechnungen.map((r) => [r.id, r]));

  const fehlend: string[] = [];
  const vermisst = (satz: string) => {
    if (!fehlend.includes(satz)) fehlend.push(satz);
  };

  /** Das Geldkonto einer Zahlungsart — `undefined` und benannt, wenn es nicht hinterlegt ist. */
  function geldkonto(weg: Zahlungsweg): Buchungskonto | undefined {
    const g = GELDKONTO[weg];
    const k = zweck(g.zweck);
    if (!k) vermisst(g.fehlt);
    return k;
  }

  const anzahlungskonto = anzahlungskontoWahl(konten, vermisst);
  /** Woran eine Zahlung auf diese Rechnung bucht: an die Forderung — oder, wo es keine gibt, an die Anzahlung. */
  const kundenseite = (r: Invoice): Pick<Buchungskonto, 'konto' | 'steuercode'> | undefined =>
    buchtMitZahlung(r) ? anzahlungskonto(r) : debitoren && { konto: debitoren.konto };

  const imZeitraum = zahlungen
    .filter((z) => z.datum >= von && z.datum <= bis)
    .sort((a, b) => a.datum.localeCompare(b.datum));

  if (imZeitraum.length > 0 && !debitoren) {
    vermisst('Sammelkonto für Forderungen aus Lieferungen und Leistungen (Debitoren)');
  }

  const zeilen: BmdZeile[] = [];
  for (const z of imZeitraum) {
    // Kein Geld: die Rechnungskorrektur bucht mit ihrem Beleg im Rechnungsstapel (G-10).
    if (z.art === 'Rechnungskorrektur') continue;
    const r = nachId.get(z.invoiceId);
    if (!r) {
      vermisst('Eine Zahlung gehört zu einer Rechnung, die nicht geladen werden konnte — bitte erneut laden.');
      continue;
    }
    const text = `${r.customerName}${z.hinweis ? ` / ${z.hinweis}` : ''}`;
    // Kundennummer, sonst das Sammelkonto der Debitoren (Runde 3, M5).
    const debitor = debitorVon?.(r)?.trim() || debitoren?.konto || '';
    if (z.art === 'Umbuchung') {
      // Eine Zeile je Umbuchung, an der Zielrechnung; die Gegenhälfte nennt die Quelle.
      if (z.betrag < 0 || !debitoren) continue;
      const gegen = imZeitraum.find((x) => x.umbuchung && x.umbuchung === z.umbuchung && x.betrag < 0);
      const quelle = gegen ? nachId.get(gegen.invoiceId) : undefined;
      const vonKonto = quelle ? kundenseite(quelle) : { konto: debitoren.konto };
      const aufKonto = kundenseite(r);
      if (!vonKonto || !aufKonto) continue;
      const zeile = {
        belegdatum: datum(z.datum), belegnummer: r.invoiceNumber,
        buchungstext: `Umbuchung Guthaben ${quelle ? `${quelle.invoiceNumber} ` : ''}auf ${r.invoiceNumber} ${r.customerName}`,
        betrag: Math.abs(z.betrag), debitor,
      };
      const vonCode = vonKonto.steuercode ?? '';
      const aufCode = aufKonto.steuercode ?? '';
      if (vonKonto.konto === aufKonto.konto && vonCode === aufCode) {
        zeilen.push({ ...zeile, soll: vonKonto.konto, haben: aufKonto.konto, steuercode: '' });
      } else if (vonCode && aufCode) {
        // Zwei Anzahlungen mit verschiedener Steuer: eine Zeile trägt nur einen Code, also über die Debitoren.
        zeilen.push({ ...zeile, soll: vonKonto.konto, haben: debitoren.konto, steuercode: vonCode });
        zeilen.push({ ...zeile, soll: debitoren.konto, haben: aufKonto.konto, steuercode: aufCode });
      } else {
        zeilen.push({ ...zeile, soll: vonKonto.konto, haben: aufKonto.konto, steuercode: vonCode || aufCode });
      }
      continue;
    }
    if (z.art === 'Skonto') {
      if (!skonto) {
        vermisst('Konto für gewährte Skonti (Erlösschmälerung)');
        continue;
      }
      const code = r.reverseCharge ? rc?.steuercode : erloes.get(satzSchluessel(r.vatRate))?.steuercode;
      if (!debitoren) continue;
      zeilen.push({
        soll: skonto.konto, haben: debitoren.konto, belegdatum: datum(z.datum), belegnummer: r.invoiceNumber,
        buchungstext: `Skonto ${r.invoiceNumber} ${text}`, betrag: Math.abs(z.betrag), steuercode: code ?? '', debitor,
      });
      continue;
    }
    /*
      MAHNKOSTEN TRAGEN IHREN GELDWEG EIGENS (seit 30.11.2026): ihre Art ist
      schon „Mahnkosten“. Ohne ihn — Altbestand, Kontoauszug — kam das Geld
      über die Bank, und so bucht es der Stapel wie bisher.
    */
    const geld = geldkonto(z.art === 'Mahnkosten' ? (z.geldweg ?? 'Überweisung') : z.art);
    if (!geld) continue;
    if (z.art === 'Mahnkosten') {
      if (!mahnkosten) {
        vermisst(MAHNKOSTEN_FEHLT);
        continue;
      }
      const zurueck = z.betrag < 0;
      zeilen.push({
        soll: zurueck ? mahnkosten.konto : geld.konto,
        haben: zurueck ? geld.konto : mahnkosten.konto,
        belegdatum: datum(z.datum),
        belegnummer: r.invoiceNumber,
        buchungstext: `${zurueck ? 'Rückbuchung Mahnspesen und Zinsen' : 'Mahnspesen und Zinsen'} ${r.invoiceNumber} ${text}`,
        betrag: Math.abs(z.betrag),
        steuercode: mahnkosten.steuercode ?? '',
        debitor,
      });
      continue;
    }
    const kunde = kundenseite(r);
    if (!kunde) continue;
    const rueck = z.betrag < 0;
    zeilen.push({
      soll: rueck ? kunde.konto : geld.konto,
      haben: rueck ? geld.konto : kunde.konto,
      belegdatum: datum(z.datum),
      belegnummer: r.invoiceNumber,
      buchungstext: `${rueck ? 'Rückzahlung' : 'Zahlung'} ${r.invoiceNumber} ${text}`,
      betrag: Math.abs(z.betrag),
      steuercode: kunde.steuercode ?? '',
      debitor,
    });
  }

  if (fehlend.length > 0) return { csv: '', zeilen: [], fehlend };
  return { csv: alsCsv(zeilen), zeilen, fehlend };
}

/**
 * Der Einnahmenstapel (G-13, K-1 d) — statt Buchungs- und Zahlungsstapel, wenn
 * der Betrieb eine Einnahmen-Ausgaben-Rechnung führt.
 *
 * - Eingang: Geldkonto der Zahlungsart an das Erlöskonto der Rechnung, brutto
 *   mit dessen Steuercode. Auch eine Anzahlung ist mit ihrer Zahlung Erlös;
 *   die Schlussrechnung bucht dann nichts um. Rückzahlung umgekehrt.
 * - Mahnspesen und Zinsen: Geldkonto an das Konto dafür, ohne Umsatzsteuer.
 * - Umbuchung zwischen verschieden versteuerten Rechnungen: Erlös an Erlös.
 *   Tragen beide einen Steuercode, zwei Zeilen über das Verrechnungskonto für
 *   Gegenverrechnung — eine Zeile trägt nur einen Code.
 *
 * Skonto, Rechnungskorrektur und Umbuchungen gleicher Steuer schreiben nichts
 * (`einnahmenIm`). Rechnungen von vor dem Wechsel bucht die Kanzlei.
 */
export function buildBmdEinnahmenCsv(
  { einnahmen, ohneRechnung }: { einnahmen: readonly Einnahme[]; ohneRechnung: number }, konten: Buchungskonto[], debitorVon?: DebitorVon,
): BmdErgebnis {
  const fehlend: string[] = [];
  const vermisst = (satz: string) => {
    if (!fehlend.includes(satz)) fehlend.push(satz);
  };
  if (ohneRechnung > 0) vermisst('Eine Zahlung gehört zu einer Rechnung, die nicht geladen werden konnte — bitte erneut laden.');
  const konto = (zweck: Kontozweck, fehlt: string) => {
    const k = konten.find((x) => x.zweck === zweck);
    if (!k) vermisst(fehlt);
    return k;
  };
  const geldkonto = (weg: Zahlungsweg) => konto(GELDKONTO[weg].zweck, GELDKONTO[weg].fehlt);
  const erloeskonto = erloeskontoWahl(konten, vermisst);

  const zeilen: BmdZeile[] = [];
  for (const e of einnahmen) {
    if (e.davor) continue;
    const r = e.rechnung;
    const zurueck = e.brutto < 0;
    const basis = { belegdatum: datum(e.datum), belegnummer: r.invoiceNumber, betrag: Math.abs(e.brutto), debitor: debitorVon?.(r)?.trim() || '' };
    if (e.vorgang === 'umbuchung') {
      // Beide Hälften gemeinsam, an der, die das Guthaben bekommt.
      const quelle = zurueck ? undefined : einnahmen.find((x) => x !== e && x.umbuchung === e.umbuchung)?.rechnung;
      const auf = quelle && erloeskonto(r);
      const von = quelle && erloeskonto(quelle);
      if (!quelle || !auf || !von) continue;
      const buchungstext = `Umbuchung Guthaben ${quelle.invoiceNumber} auf ${r.invoiceNumber} ${r.customerName}`;
      if (von.steuercode && auf.steuercode) {
        const mitte = konto('zahlung_sonstige', GELDKONTO.Sonstiges.fehlt);
        if (!mitte) continue;
        zeilen.push({ ...basis, buchungstext, soll: von.konto, haben: mitte.konto, steuercode: von.steuercode });
        zeilen.push({ ...basis, buchungstext, soll: mitte.konto, haben: auf.konto, steuercode: auf.steuercode });
      } else {
        zeilen.push({ ...basis, buchungstext, soll: von.konto, haben: auf.konto, steuercode: von.steuercode || auf.steuercode || '' });
      }
      continue;
    }
    const mahnkosten = e.vorgang === 'mahnkosten';
    const geld = geldkonto(e.weg as Zahlungsweg);
    const ertrag = mahnkosten ? konto('mahnkosten', MAHNKOSTEN_FEHLT) : erloeskonto(r);
    if (!geld || !ertrag) continue;
    const vorgang = mahnkosten
      ? (zurueck ? 'Rückbuchung Mahnspesen und Zinsen' : 'Mahnspesen und Zinsen')
      : (zurueck ? 'Rückzahlung' : 'Zahlung');
    zeilen.push({
      ...basis,
      soll: zurueck ? ertrag.konto : geld.konto,
      haben: zurueck ? geld.konto : ertrag.konto,
      buchungstext: `${vorgang} ${r.invoiceNumber} ${r.customerName}`,
      steuercode: ertrag.steuercode ?? '',
    });
  }
  if (fehlend.length > 0) return { csv: '', zeilen: [], fehlend };
  return { csv: alsCsv(zeilen), zeilen, fehlend };
}

export const bmdEinnahmenFilename = (von: string, bis: string): string => `Einnahmenstapel_BMD_${von}_bis_${bis}.csv`;

export function bmdZahlungenFilename(von: string, bis: string): string {
  return `Zahlungsstapel_BMD_${von}_bis_${bis}.csv`;
}

export function bmdCsvFilename(von: string, bis: string): string {
  return `Buchungsstapel_BMD_${von}_bis_${bis}.csv`;
}
