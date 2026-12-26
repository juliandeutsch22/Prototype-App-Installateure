import { stornoNummerImExport, stornoNurHinweis, stornoTagImExport } from './exportUebergabe';
import { stornoBelegTag } from './stornoBelegTag';
import type { Customer, Invoice, Nummernschema, Rechnungskorrektur } from '@/types';
import { zahlstand } from './zahlstand';
import { csvZelle as cell } from '@/lib/csvZelle';
import { cent } from '@/lib/betrag';
import { nummernTeile } from '@/lib/praefixe';
import { alleBaustellen } from './sammelrechnung';

/**
 * Rechnungsausgangsbuch für den Steuerberater.
 *
 * WOZU. Bis hierher bekam der Steuerberater PDFs und tippte jede Rechnung ab.
 * Das kostet Geld, dauert, und jede Abtipperei ist eine Gelegenheit für einen
 * Zahlendreher — ausgerechnet bei den Zahlen, die in die Umsatzsteuervoranmeldung
 * gehen.
 *
 * WARUM EIN DOKUMENTIERTES CSV UND KEIN BMD- ODER DATEV-FORMAT. Beide haben
 * feste Spaltenlayouts mit Konten- und Steuerschlüsseln, die sich nach dem
 * Kontenplan der Kanzlei richten — welche Erlöskonten dieser Betrieb bebucht,
 * weiß nur der Steuerberater. Ein geratenes Format wäre schlimmer als keins:
 * es sieht importierbar aus und bucht auf die falschen Konten. Dieses CSV
 * enthält alle Felder, die BMD, RZL und DATEV für einen Import brauchen; die
 * Zuordnung zu Konten macht die Kanzlei einmal beim Einrichten.
 *
 * WAS BESONDERS WICHTIG IST:
 *
 *  - STORNIERTE RECHNUNGEN GEHEN MIT. Sie wegzulassen wäre der naheliegende
 *    Fehler: eine stornierte Rechnung ist kein Nichts, sondern ein Vorgang,
 *    der im Journal stehen muss. Ein Nummernkreis mit Lücken ist für jede
 *    Prüfung ein Befund.
 *  - DER STORNO STEHT IN SEINEM EIGENEN ZEITRAUM (Prüflauf 25.09.2026,
 *    P2-14). Die Rechnung bleibt mit ihrem Betrag in ihrem Monat stehen; der
 *    Storno kommt als eigene Gegenzeile mit negativem Betrag in den Monat, in
 *    dem storniert wurde. Vorher fiel die Rechnung beim nächsten Export des
 *    Ursprungsmonats aus der Summe — eines Monats, dessen Umsatzsteuer längst
 *    gemeldet war.
 *  - DIE LÜCKENPRÜFUNG läuft mit und meldet fehlende Nummern, statt sie
 *    stillschweigend zu übergehen.
 *  - DIE UID-NUMMER kommt aus den Kundenstammdaten. Für Rechnungen an
 *    Unternehmen im EU-Ausland ist sie Pflichtangabe — vor den
 *    Kundenstammdaten gab es sie im System schlicht nicht.
 */

function num(n: number | undefined): string {
  return (n ?? 0).toFixed(2).replace('.', ',');
}

function prozent(anteil: number | undefined): string {
  return ((anteil ?? 0) * 100).toFixed(2).replace('.', ',');
}

function fmtDate(iso: string | undefined): string {
  if (!iso) return '';
  return new Date(`${iso}T00:00:00`).toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}


function row(values: unknown[]): string {
  return values.map(cell).join(';');
}

const KOPF = [
  'Rechnungsnummer',
  'Rechnungsdatum',
  /*
    Der Leistungszeitraum gehört auch in das Journal, nicht nur auf den Beleg.
    Er entscheidet über die PERIODE, in die der Umsatz fällt — und das ist
    genau die Frage, die der Steuerberater an dieser Datei stellt. Ein
    Rechnungsdatum vom 2. Jänner über eine Leistung vom Dezember gehört in die
    Dezemberumsatzsteuer.
  */
  'Leistung von',
  'Leistung bis',
  'Fälligkeitsdatum',
  'Kunde',
  'UID-Nummer',
  'Baustelle',
  'Netto',
  'USt-Satz %',
  'USt-Betrag',
  /*
    Reverse Charge gehört als EIGENE Spalte ins Journal, nicht als Null im
    Steuersatz. Beides ergibt 0,00 € und bedeutet etwas anderes: „0 %" ist ein
    Steuersatz, der Übergang der Steuerschuld ist ein anderer Umsatz, den der
    Steuerberater getrennt erklären muss (Kennzahl 021 der UVA). Wer die
    beiden Fälle über eine Null zusammenlegt, kann sie im Nachhinein nicht
    mehr trennen.
  */
  'Reverse Charge',
  'Brutto',
  'Zahlungsstatus',
  /*
    DER ZAHLUNGSSTAND GEHÖRT INS JOURNAL, nicht nur in die App.

    Die Kanzlei führt die offenen Posten mit — das ist der halbe Grund, aus
    dem sie diese Datei bekommt. Ohne diese beiden Spalten steht dort zu jeder
    Rechnung der volle Betrag als Forderung, auch wenn die Hälfte längst da
    ist, und der Abgleich mit dem Bankkonto beginnt wieder beim Abtippen.

    ZWEI SPALTEN UND NICHT EINE: „bezahlt" und „offen" sind zwei Aussagen. Aus
    einer liesse sich die andere zwar rechnen, aber nur, wenn man weiss, ob
    storniert wurde — und bei einer stornierten Rechnung mit Zahlung ist der
    offene Rest null UND der bezahlte Betrag positiv. Genau dieser Fall ist
    es, den ein Steuerberater sehen muss: dort liegt ein Guthaben.
  */
  'Bezahlt',
  'Offener Rest',
  'Storniert',
  'Stornogrund',
  /*
    DIE RECHNUNGSART STEHT AM ENDE, und das ist Absicht: eine Kanzlei ordnet
    die Spalten dieser Datei einmal beim Einrichten ihren Feldern zu. Eine
    neue Spalte in der Mitte verschiebt jede Zuordnung danach — ein Fehler,
    der beim ersten Import nach dem nächsten Deploy aufschlägt und wie ein
    Zahlendreher aussieht.

    Gebraucht wird sie, weil die Beträge allein nicht sagen, WAS der Beleg
    ist. „Netto" einer Schlussrechnung ist das Restentgelt nach Abzug der
    Anzahlungen — steuerlich richtig, aber nur erklärbar, wenn danebensteht,
    dass abgezogen wurde.
  */
  'Rechnungsart',
  /*
    SKONTO ALS EIGENE SPALTE, am Ende (B7). „Bezahlt" ist Geld, das gekommen
    ist; der Skonto gleicht den Rest aus, ist aber keines. Die Kanzlei
    braucht ihn getrennt — die Umsatzsteuer darauf wird berichtigt.
  */
  'Skonto',
  /*
    BESTELLNUMMER UND RÜCKLASS, am Ende (Runde 3, G24) — aus demselben Grund
    wie Art und Skonto. Der Rücklass steht als Betrag und mit Fälligkeit: er
    ist Teil der Forderung, aber erst später fällig, und die Kanzlei führt
    ihn getrennt.
  */
  'Bestellnummer',
  'Rücklass (€)',
  'Rücklass fällig am',
  /*
    DER TAG DER ABLÖSE DURCH BANKGARANTIE, wieder am Ende (A3 der Durchsicht
    vom 24.10.2026: bisher nannte das Buch nur den vereinbarten Tag). Ab ihm
    ist der Rücklass fällig — für die offenen Posten der Kanzlei zählt er.
    „Rücklass fällig am“ bleibt der vereinbarte Tag, wie auf der Rechnung:
    eine Spalte, die je nach Garantie etwas anderes meint, liest niemand
    richtig. Leer, solange nicht abgelöst; eine zurückgenommene Ablöse ist
    wieder leer. Ein Deckungsrücklass, den die Schlussrechnung abgelöst hat
    (G-3), steht mit dem Tag da, auf den er fällig gestellt ist.
  */
  'Rücklass abgelöst am',
  /*
    BEZAHLTE MAHNSPESEN UND ZINSEN, wieder am Ende (Durchsicht 09.11.2026).
    Sie stehen nicht unter „Bezahlt“ — sie begleichen die Mahnung, nicht die
    Rechnung — und sind ein eigener Ertrag ohne Umsatzsteuer.
  */
  'Mahnspesen und Zinsen bezahlt',
];

export interface RechnungsExport {
  csv: string;
  anzahl: number;
  summeNetto: number;
  summeBrutto: number;
  /** Fehlende Nummern im Kreis — leer ist gut. */
  luecken: string[];
  /** Storni dieses Zeitraums als Gegenzeile — auch von Rechnungen aus früheren. */
  gegenbuchungen: number;
  /**
   * Storni im Zeitraum ohne ausgestellte Stornorechnung (Runde 3, M7). Ihre
   * Gegenbuchung steht am Tag des Stornos; wird die Stornorechnung später
   * ausgestellt, trägt sie deren Datum — dann in einem anderen Zeitraum.
   */
  ohneStornorechnung: string[];
  /** Stornorechnungen des Zeitraums, deren Gegenbuchung schon übergeben ist und hier fehlt (G-9). */
  stornoSchonUebergeben: string[];
  /** Rechnungskorrekturen dieses Zeitraums, Aufhebungen eingeschlossen (G-10). */
  korrekturen: number;
}

/**
 * Baut das Journal für einen Zeitraum.
 *
 * Sortiert nach Rechnungsnummer, nicht nach Datum: der Steuerberater prüft
 * den Nummernkreis, und der ist die eigentliche Ordnung eines
 * Rechnungsausgangsbuchs.
 */
export function buildInvoiceCsv(
  invoices: Invoice[],
  kunden: Customer[],
  von: string,
  bis: string,
  /**
   * Die Nummern desselben Jahres VOR dem Zeitraum (Rechnungen und
   * Stornorechnungen, G8). Ohne sie sah die Prüfung keine Lücke an der
   * Grenze zweier Exportzeiträume.
   */
  nummernVorher: string[] = [],
  /** Das Nummernschema des Betriebs (G-12) — ohne es zählt jedes Jahr für sich. */
  schemata?: readonly Nummernschema[],
  /** Rechnungen, deren Gegenbuchung die Kanzlei im Ausgangsbuch schon hat (G-9). */
  schonUebergeben?: ReadonlySet<string>,
): RechnungsExport {
  const imZeitraum = invoices
    .filter((i) => i.invoiceDate >= von && i.invoiceDate <= bis)
    .sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber, 'de'));
  /*
    DIE STORNI DIESES ZEITRAUMS — nach dem Tag des Stornos, gleich wann die
    Rechnung geschrieben wurde. Ohne Stornodatum (Altbestand) weiss niemand,
    in welchen Zeitraum er gehört; eine solche Rechnung zählt wie bisher gar
    nicht in die Summe.
  */
  const drin = (tag: string | null) => tag != null && tag >= von && tag <= bis;
  // Runde 3, M7: dasselbe Belegdatum wie Liste, PDF, Archiv und BMD-Stapel.
  const storniertIm = (i: Invoice) => i.paymentStatus === 'Storniert' && drin(stornoBelegTag(i));
  // Nur die BUCHUNG kann schon bei der Kanzlei liegen (G-9); die Nummer der Stornorechnung zählt weiter an ihrem Tag.
  const gegenbuchungIm = (i: Invoice) => i.paymentStatus === 'Storniert' && drin(stornoTagImExport(i, schonUebergeben));
  const korrekturen = korrekturenImZeitraum(invoices, von, bis);
  const eintraege: { i: Invoice; storno: boolean; k?: Rechnungskorrektur }[] = [
    ...imZeitraum.map((i) => ({ i, storno: false })),
    ...korrekturen.map(({ i, k }) => ({ i, storno: false, k })),
    ...invoices.filter(gegenbuchungIm).map((i) => ({ i, storno: true })),
  ];
  eintraege.sort(
    (a, b) =>
      a.i.invoiceNumber.localeCompare(b.i.invoiceNumber, 'de') || Number(a.storno) - Number(b.storno)
      || (a.k?.nummer ?? '').localeCompare(b.k?.nummer ?? '', 'de'),
  );

  // Die UID hängt am Kunden, die Rechnung trägt nur seinen Namen. Der
  // Abgleich läuft deshalb über den Namen — bei verknüpften Baustellen ist er
  // aus den Stammdaten kopiert und damit verlässlich gleich geschrieben.
  const uidNachName = new Map(
    kunden.filter((k) => k.vatId?.trim()).map((k) => [k.name.trim().toLowerCase(), k.vatId!.trim()]),
  );

  const zeilen = [row(KOPF)];
  let summeNetto = 0;
  let summeBrutto = 0;

  for (const { i, storno, k } of eintraege) {
    const storniert = i.paymentStatus === 'Storniert';
    const uid =
      i.customerVatId?.trim() || uidNachName.get(i.customerName.trim().toLowerCase()) || '';
    if (k) {
      /*
        DIE RECHNUNGSKORREKTUR MIT IHREM EIGENEN BELEG (G-10), in dem Monat,
        in dem sie ausgestellt ist: dorthin gehört die Berichtigung der
        Umsatzsteuer (§ 16 Abs 1 UStG). Die Zeile der Rechnung bleibt, wie sie
        war. In denselben Spalten wie die Gegenbuchung eines Stornos — die
        Kanzlei hat sie einmal zugeordnet, eine neue käme dort nicht an.
      */
      zeilen.push(
        row([
          k.nummer,
          fmtDate(k.datum),
          i.leistungVon ? fmtDate(i.leistungVon) : '',
          i.leistungBis ? fmtDate(i.leistungBis) : '',
          '',
          i.customerName,
          uid,
          alleBaustellen(i),
          num(k.netto),
          prozent(i.reverseCharge ? i.vatRate : k.vatRate),
          num(k.vat),
          i.reverseCharge ? 'ja' : 'nein',
          num(k.brutto),
          'Rechnungskorrektur',
          '',
          '',
          'nein',
          `${k.hebtAuf ? 'Aufhebung einer Korrektur' : 'Korrektur'} zu ${i.invoiceNumber} — ${k.grund}`,
          i.art ?? 'einzel',
          '',
          i.bestellnummer ?? '',
          '',
          '',
          '',
          '',
        ]),
      );
      summeNetto += k.netto;
      summeBrutto += k.brutto;
      continue;
    }
    if (storno) {
      const stornoNummer = stornoNummerImExport(i, schonUebergeben);
      /*
        DIE GEGENZEILE: dieselbe Rechnung mit negativem Betrag, datiert auf
        den Tag des Stornos. Zahlungsstand und offener Rest gehören zur
        Rechnung, nicht zum Storno, und bleiben hier leer.
      */
      zeilen.push(
        row([
          // Mit Stornorechnung (B7) ist sie der Beleg dieser Zeile; der Grund nennt die Rechnung.
          stornoNummer ?? i.invoiceNumber,
          fmtDate(stornoTagImExport(i, schonUebergeben)!),
          i.leistungVon ? fmtDate(i.leistungVon) : '',
          i.leistungBis ? fmtDate(i.leistungBis) : '',
          '',
          i.customerName,
          uid,
          alleBaustellen(i),
          num(-(i.totalNetto ?? 0)),
          prozent(i.vatRate),
          num(-(i.totalVat ?? 0)),
          i.reverseCharge ? 'ja' : 'nein',
          num(-(i.totalBrutto ?? 0)),
          'Storniert',
          '',
          '',
          'Gegenbuchung',
          stornoNummer
            ? `Stornorechnung zu ${i.invoiceNumber}${i.cancellationNote ? ` — ${i.cancellationNote}` : ''}`
            : (i.cancellationNote ?? ''),
          i.art ?? 'einzel',
          '',
          i.bestellnummer ?? '',
          '',
          '',
          '',
          '',
        ]),
      );
      summeNetto -= i.totalNetto ?? 0;
      summeBrutto -= i.totalBrutto ?? 0;
      continue;
    }
    zeilen.push(
      row([
        i.invoiceNumber,
        fmtDate(i.invoiceDate),
        i.leistungVon ? fmtDate(i.leistungVon) : '',
        i.leistungBis ? fmtDate(i.leistungBis) : '',
        fmtDate(i.dueDate),
        i.customerName,
        // Die auf der RECHNUNG festgehaltene UID hat Vorrang: sie stand auf
        // dem Beleg, den der Kunde bekommen hat. Die Stammdaten koennen sich
        // seither geaendert haben.
        uid,
        alleBaustellen(i),
        num(i.totalNetto),
        prozent(i.vatRate),
        num(i.totalVat),
        i.reverseCharge ? 'ja' : 'nein',
        num(i.totalBrutto),
        i.paymentStatus,
        num(zahlstand(i).bezahlt - (i.skontoBetrag ?? 0)),
        num(zahlstand(i).rest),
        storniert ? 'ja' : 'nein',
        i.cancellationNote ?? '',
        // Altbestand trägt keine Art — er ist durchwegs eine Einzelrechnung.
        i.art ?? 'einzel',
        i.skontoBetrag ? num(i.skontoBetrag) : '',
        i.bestellnummer ?? '',
        i.ruecklassBetrag ? num(i.ruecklassBetrag) : '',
        i.ruecklassBis ? fmtDate(i.ruecklassBis) : '',
        i.ruecklassGarantieAm ?? i.ruecklassFaelligGestellt ? fmtDate((i.ruecklassGarantieAm ?? i.ruecklassFaelligGestellt)!) : '',
        i.mahnkostenBetrag ? num(i.mahnkostenBetrag) : '',
      ]),
    );
    /**
     * Die Rechnung zählt in IHREM Zeitraum, auch wenn sie später storniert
     * wurde — der Storno zieht sie in seinem Zeitraum wieder ab. So ändert
     * ein späterer Storno die Summe eines schon gemeldeten Monats nicht.
     * Nur ein Storno ohne Datum (Altbestand) nimmt sie wie bisher gleich
     * heraus: für ihn gibt es keinen anderen Zeitraum.
     */
    if (!storniert || stornoBelegTag(i) != null) {
      summeNetto += i.totalNetto ?? 0;
      summeBrutto += i.totalBrutto ?? 0;
    }
  }

  /*
    Summenzeile, damit sich der Export gegen die Voranmeldung abgleichen lässt.

    DIE SUMMEN STEHEN UNTER IHREN SPALTEN, und das war bis zum 19.09.2026
    nicht so: die Nettosumme sass unter „UID-Nummer", die Bruttosumme unter
    „USt-Satz %". Wer die Datei in einer Tabellenkalkulation öffnet und die
    Spalte markiert, bekommt damit eine Summe, die nicht zu ihr gehört.
    Aufgefallen ist es beim Einfügen zweier neuer Spalten — die Zeile wurde
    von Hand mit leeren Feldern aufgefüllt, und eine solche Zählung stimmt
    genau bis zur nächsten Änderung.

    Deshalb jetzt über die Kopfzeile ausgerichtet: die Position kommt aus dem
    Namen, nicht aus abgezählten Strichen.
  */
  const summenzeile = KOPF.map((spalte) => {
    if (spalte === 'Rechnungsnummer') return 'Summe (Storni als Gegenbuchung im Stornozeitraum)';
    if (spalte === 'Netto') return num(summeNetto);
    if (spalte === 'Brutto') return num(summeBrutto);
    return '';
  });
  zeilen.push(row([]));
  zeilen.push(row(summenzeile));

  return {
    csv: zeilen.join('\n'),
    anzahl: imZeitraum.length,
    summeNetto: cent(summeNetto),
    summeBrutto: cent(summeBrutto),
    /*
      DIE STORNORECHNUNGEN DES ZEITRAUMS zählen zum Kreis (B7): ihre Nummer
      kommt aus ihm. Ohne sie stünde jede als Lücke da.
    */
    luecken: findeLuecken([
      ...imZeitraum,
      ...invoices
        .filter((i) => i.stornoNummer && storniertIm(i))
        .map((i) => ({ invoiceNumber: i.stornoNummer! })),
      ...korrekturen.map(({ k }) => ({ invoiceNumber: k.nummer })),
    ], nummernVorher, schemata),
    gegenbuchungen: eintraege.filter((e) => e.storno).length,
    ohneStornorechnung: eintraege.filter((e) => e.storno && !e.i.stornoNummer).map((e) => e.i.invoiceNumber),
    stornoSchonUebergeben: stornoNurHinweis(invoices, von, bis, schonUebergeben),
    korrekturen: korrekturen.length,
  };
}

/**
 * Die Rechnungskorrekturen eines Zeitraums, jede mit ihrer Rechnung (G-10) —
 * nach dem Tag der Korrektur, gleich wann die Rechnung geschrieben wurde.
 * Eine Stelle für Ausgangsbuch, Buchungsstapel und Belegarchiv.
 */
export function korrekturenImZeitraum<T extends Invoice>(
  invoices: readonly T[], von: string, bis: string,
): { i: T; k: Rechnungskorrektur }[] {
  return invoices.flatMap((i) => (i.korrekturen ?? []).filter((k) => k.datum >= von && k.datum <= bis).map((k) => ({ i, k })));
}

/**
 * Fehlende Nummern im Kreis.
 *
 * Ein lückenhafter Nummernkreis ist bei jeder Prüfung ein Befund — entweder
 * fehlt eine Rechnung, oder sie wurde gelöscht statt storniert. Beides gehört
 * geklärt, BEVOR der Export in die Kanzlei geht. Die Prüfung läuft nur
 * innerhalb eines Kreises: je Jahr, oder über die Jahre hinweg, wenn der
 * Betrieb durchlaufend zählt (G-12).
 */
export function findeLuecken(
  invoices: Pick<Invoice, 'invoiceNumber'>[], nummernVorher: string[] = [], schemata?: readonly Nummernschema[],
): string[] {
  /*
    VORSATZ UND JAHR AUS DER NUMMER SELBST. Hier stand „RE-" fest und das
    Jahr als zweites Stück zwischen Bindestrichen — bei einem Betrieb ohne
    Vorsatz („2026-1001") wäre das die laufende Nummer gewesen.
  */
  const nachJahr = new Map<string, { vorsatz: string; nummern: number[]; anker?: number }>();
  for (const i of invoices) {
    const m = nummernTeile(i.invoiceNumber, schemata);
    if (!m) continue;
    const kreis = m.jahr ?? '';
    const eintrag = nachJahr.get(kreis) ?? { vorsatz: m.vorsatz, nummern: [] };
    eintrag.nummern.push(m.lfd);
    nachJahr.set(kreis, eintrag);
  }

  /*
    DIE GRENZE ZUM VORIGEN ZEITRAUM (Durchsicht 15.11.2026, G8). Geprüft
    wurde nur zwischen kleinster und größter Nummer DES Zeitraums: endete der
    September mit …1049 und begann der Oktober mit …1051, meldete keiner der
    beiden Exporte die 1050. Jetzt zählt die höchste Nummer desselben Jahres
    vor dem Zeitraum als Anfang — gemeldet wird, was zwischen ihr und dem
    Zeitraum fehlt; ältere Lücken hat der Export ihres Zeitraums gemeldet.
  */
  for (const n of nummernVorher) {
    const m = nummernTeile(n, schemata);
    const eintrag = m ? nachJahr.get(m.jahr ?? '') : undefined;
    if (!m || !eintrag) continue;
    const { lfd } = m;
    const kleinste = Math.min(...eintrag.nummern);
    if (lfd >= kleinste) continue;
    if (eintrag.anker === undefined || lfd > eintrag.anker) eintrag.anker = lfd;
  }
  for (const eintrag of nachJahr.values()) {
    if (eintrag.anker !== undefined) eintrag.nummern.push(eintrag.anker);
  }

  const fehlend: string[] = [];
  for (const [jahr, { vorsatz, nummern }] of nachJahr) {
    const sortiert = [...new Set(nummern)].sort((a, b) => a - b);
    const da = new Set(sortiert);
    const name = (n: number) => `${vorsatz}${jahr && `${jahr}-`}${String(n).padStart(4, '0')}`;
    /*
      ALS BEREICH, NICHT ALS LISTE (Launch-Check, M15): 498 Nummern einzeln
      aufgezählt sind keine Auskunft mehr, „RE-2026-1002 bis RE-2026-1499"
      schon. Ab drei fehlenden am Stück wird zusammengefasst.
    */
    let n = sortiert[0];
    while (n < sortiert[sortiert.length - 1]) {
      if (da.has(n)) {
        n += 1;
        continue;
      }
      let bis = n;
      while (!da.has(bis + 1) && bis + 1 < sortiert[sortiert.length - 1]) bis += 1;
      if (bis - n >= 2) fehlend.push(`${name(n)} bis ${name(bis)} (${bis - n + 1} Nummern)`);
      else for (let k = n; k <= bis; k++) fehlend.push(name(k));
      n = bis + 1;
    }
  }
  return fehlend;
}

export function invoiceCsvFilename(von: string, bis: string): string {
  return `Rechnungsausgangsbuch_${von}_bis_${bis}.csv`;
}
