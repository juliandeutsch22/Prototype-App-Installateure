import type { AssembledInvoice } from './assemble';
import { assembleInvoice, offeneBelegDaten } from './assemble';
import { anzahlungVorschau } from './anzahlung';
import { ausgabenVerknuepfung, materialAbgleich, type Ausgabe, type MaterialVorschlag } from './ausgegebenesMaterial';
import { leistungszeitraum, verrechneteScheine } from './materialPositionen';
import { einheitspreisVorschau, leistungNachAngebot, pauschalAngebot, pauschaleVerrechnetMit, pauschalVorschau } from './pauschale';
import {
  nachgetrageneScheine, offeneEntwuerfe, schonOhneScheinVerrechnet, type NachgetragenerSchein, type OffenerEntwurf, type SchonOhneSchein,
} from './scheinHinweise';
import { abziehbar, gueltigeSchlussrechnung, nachSchlussrechnungText, pflichtAbzug } from './vorrechnungen';
import { wartungsVorschlaege, type WartungVorschlag } from './wartungPosition';
import { inAbgerechnetemZeitraum, mitErsatz } from '@/features/worksheets/unverrechnet';
import { istAn } from '@/lib/module';
import { nachtzeitVon } from '@/lib/lohnregeln';
import { todayStr } from '@/lib/time';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import type { WithId } from '@/lib/db/core';
import { listInvoicesForProject } from '@/lib/db/invoices';
import { ausgegebenesMaterial } from '@/lib/db/materialOrders';
import { katalogNachIds, katalogNachNamen } from '@/lib/db/materials';
import { listAngenommeneFuerProjekt } from '@/lib/db/quotes';
import { listEntriesForProjects } from '@/lib/db/timeEntries';
import { wartungenDerBaustelle } from '@/lib/db/wartungen';
import { listWorkSheetsForProject } from '@/lib/db/workSheets';
import { belegeNachArt } from '@/lib/sammelTeil';
import type { Company, InvoiceRates, Project, RechnungsArt, TimeEntry, WorkSheet } from '@/types';

/**
 * WAS DIE VORSCHAU ÜBER EINE BAUSTELLE WEISS — Hinweise und Vorschläge neben
 * den Positionen. Auf einer Sammelrechnung (E-F5) gibt es ihn je Baustelle.
 */
export interface VorschauStand {
  projectNumber: string;
  /** Stammt die Vorschau aus der Pauschale? `null`: nein; `''`: ja, aber ohne angenommenes Angebot; sonst Nummer und Betrag des Angebots. */
  pauschalAus: string | null;
  /** Einheitspreis-Baustelle (M16) — dann gilt der Hinweis zum Aufmaß. */
  nachAufmass: boolean;
  /** Die Anzahlung entstand ohne angenommenes Angebot — Betrag von Hand. */
  anzahlungOhneAngebot: boolean;
  /**
   * Mit welchem Stichtag sie entstand (`null` = ohne) und die Tage aller
   * offenen Belege — für den Hinweis, wenn „Leistung bis“ nicht mehr zu dem
   * passt, was die Vorschau enthält.
   */
  stichtag: string | null;
  belegDaten: string[];
  /** Ausgegebenes Material ohne Schein (23.10.2026), nur bei Regie — und was davon schon als Position dasteht. */
  vorschlaege: MaterialVorschlag[];
  uebernommen: string[];
  /** Zurückgegeben, aber schon verrechnet (M7) — der Kunde braucht eine Gutschrift. */
  gutschriften: MaterialVorschlag[];
  /** Die Abfrage des ausgegebenen Materials kam nicht. */
  ausgabenFehler: boolean;
  /** Der vereinbarte Preis der Wartung (Testbericht Runde 6, M9), übernommen auf Klick. */
  wartungVorschlaege: WartungVorschlag[];
  /** Die Vorschau steht, obwohl es nichts Offenes gibt — die Zeile sagt es. */
  ohneBelege: string | null;
  /** Ein Schein im schon abgerechneten Zeitraum, und Entwürfe, deren Material abgezogen ist (24.10.2026). */
  nachgetragen: NachgetragenerSchein[];
  entwuerfe: OffenerEntwurf[];
  /** Material zwischen Teil- und Schlussrechnung (Testbericht Runde 6, M4). */
  spaeterGetragen: MaterialVorschlag[];
  schonOhneSchein: SchonOhneSchein[];
  /** Die Scheine der Baustelle und welche davon noch offen sind — für den Abgleich der Stunden (P3). */
  scheine: WithId<WorkSheet>[];
  offeneScheine: Set<string>;
  /** Was die Vorschau dieser Baustelle verbraucht: die Buchungen und je Art die Belege. */
  entries: TimeEntry[];
  taetigkeiten?: Record<string, string>;
  belege: Record<string, string[]>;
  materialOhnePreis: string[];
}

export const leererStand = (projectNumber: string): VorschauStand => ({
  projectNumber, pauschalAus: null, nachAufmass: false, anzahlungOhneAngebot: false, stichtag: null, belegDaten: [],
  vorschlaege: [], uebernommen: [], gutschriften: [], ausgabenFehler: false, wartungVorschlaege: [], ohneBelege: null,
  nachgetragen: [], entwuerfe: [], spaeterGetragen: [], schonOhneSchein: [], scheine: [], offeneScheine: new Set(),
  entries: [], belege: {}, materialOhnePreis: [],
});

export interface Zusammenstellung {
  companyId: string;
  company: Company | null;
  projectNumber: string;
  baustelle: WithId<Project> | undefined;
  art: RechnungsArt;
  rates: InvoiceRates;
  satz: number;
  anzahlungProzent: number | null;
  /** Nur Belege bis zu diesem Tag (Stichtag, nur bei Regie). */
  bis?: string;
  /** Eine von mehreren Baustellen einer Sammelrechnung. */
  sammel?: boolean;
  /** Ein Nebenladevorgang ist ausgefallen — die Vorschau entsteht trotzdem. */
  melde: (was: string) => void;
}

export type Zusammengestellt =
  | { vorschau: AssembledInvoice; stand: VorschauStand }
  /** Es ging nichts schief, es gibt nur nichts zusammenzustellen (R7-G2). */
  | { hinweis: string }
  | { fehler: string };

/** Die Vorschau EINER Baustelle: geladen, zusammengestellt, mit ihren Hinweisen — noch nichts geschrieben. */
export async function baustelleZusammenstellen(eingabe: Zusammenstellung): Promise<Zusammengestellt> {
  const ergebnis = await zusammenstellen(eingabe);
  if ('stand' in ergebnis) {
    const { vorschau, stand } = ergebnis;
    Object.assign(stand, {
      entries: vorschau.entries, taetigkeiten: vorschau.taetigkeiten, belege: belegeNachArt(vorschau), materialOhnePreis: vorschau.materialOhnePreis,
    } satisfies Partial<VorschauStand>);
  }
  return ergebnis;
}

async function zusammenstellen({
  companyId, company, projectNumber, baustelle, art, rates, satz, anzahlungProzent, bis, sammel, melde,
}: Zusammenstellung): Promise<Zusammengestellt> {
  const stand = leererStand(projectNumber);
  /*
    EINE ANZAHLUNG KOMMT NICHT AUS DEN ZEITEINTRÄGEN — es gibt noch keine.

    Sie ist Geld auf eine Leistung, die erst kommt; sie verbraucht deshalb
    auch keine Belege. Genau daran hängt später der Abzug: nur eine
    Rechnung, die nichts verbraucht hat, darf die Schlussrechnung kürzen.
    Stünden hier Stunden drin, wären sie als verrechnet markiert, fielen
    aus der Schlussrechnung heraus — und der Abzug zöge sie ein zweites
    Mal ab.

    Der Betrag steht auf null und ist in der Positionszeile zu setzen. Die
    Null ist dort rot: sie sieht aus wie ein Preis, ist aber eine fehlende
    Entscheidung.
  */
  if (art === 'anzahlung') {
    /*
      ALS ANTEIL VOM ANGEBOT (Testbericht 30.09.2026, M20): mit einem
      angenommenen Angebot steht der Betrag schon da, und der
      voraussichtliche Zeitraum kommt aus Beginn und Ende der Baustelle.
      Ohne Angebot bleibt es bei der Null — siehe `anzahlung.ts`.
    */
    /*
      NACH DER SCHLUSSRECHNUNG KEINE ANZAHLUNG MEHR (Durchsicht
      09.11.2026). Die Schlussrechnung ist schon gestellt und zieht ab,
      was vor ihr kam; eine Anzahlung danach zöge niemand mehr ab, und
      ihre Steuer stünde zweimal auf Belegen (§ 11 Abs 12 UStG). Kommt
      die Abfrage nicht, entsteht keine Vorschau — wie bei den übrigen
      Arten. Die Datenbank weist den Fall ebenso ab.
    */
    const [angebote, derBaustelle] = await Promise.all([
      // Nur die angenommenen, aber alle (A-4): sie tragen den Betrag der Anzahlung.
      baustelle?.id ? listAngenommeneFuerProjekt(companyId, baustelle.id) : Promise.resolve([]),
      listInvoicesForProject(companyId, projectNumber).catch(() => null),
    ]);
    if (!derBaustelle) {
      return {
        fehler: 'Die bisherigen Rechnungen dieser Baustelle konnten nicht geladen werden. Ohne sie lässt '
          + 'sich nicht ausschließen, dass die Schlussrechnung schon gestellt ist — bitte noch '
          + 'einmal vorbereiten.',
      };
    }
    const schlussDavor = gueltigeSchlussrechnung(derBaustelle, projectNumber);
    if (schlussDavor) return { hinweis: nachSchlussrechnungText('anzahlung', schlussDavor.invoiceNumber) };
    const angebot = pauschalAngebot(angebote);
    stand.anzahlungOhneAngebot = !angebot;
    return { vorschau: anzahlungVorschau({ angebot, prozent: anzahlungProzent, baustelle, vatRate: satz }), stand };
  }
  /**
   * Nur die Eintraege DIESER Baustelle.
   *
   * Vorher wurde jeder Zeiteintrag des Betriebs geladen, um eine einzige
   * Baustelle abzurechnen — bei zwanzig Monteuren und drei Jahren rund
   * 15.000 Dokumente fuer eine Rechnung ueber vielleicht vierzig
   * Stunden. `listEntriesForProjects` sucht ausserdem nach mehreren
   * Schreibweisen der Baustellennummer und findet damit auch Buchungen
   * mit fuehrendem „PR-" aus Altbestaenden — dieselbe Angleichung, die
   * `assembleInvoice` beim Filtern ohnehin vornimmt. Am Ergebnis der
   * Rechnung aendert sich also nichts, nur an der Menge.
   */
  /*
    Scheine und Katalog laufen NEBEN den Zeiteintraegen, nicht davor.

    Sie liefern das Material. Schlaegt eines davon fehl, soll die Rechnung
    trotzdem entstehen — mit den Stunden allein und einem Hinweis, statt
    gar nicht. Ein Betrieb, der abrechnen will, wartet sonst auf eine
    Abfrage, die mit seinen Stunden nichts zu tun hat.
  */
  /*
    WAS SCHON VERRECHNET IST, KOMMT AUS ALLEN RECHNUNGEN DER BAUSTELLE
    (Prüflauf 25.09.2026, P2-03) — nicht aus den fünfzig jüngsten, die
    die Liste gerade zeigt. Stand ein Schein auf einer älteren Rechnung,
    kam sein Material sonst ein zweites Mal auf die Rechnung. Kommt die
    Abfrage nicht, entsteht keine Vorschau: eine, die doppelt verrechnen
    könnte, ist schlechter als keine.
  */
  const nachAngebot =
    baustelle?.billingMode === 'Pauschal' || baustelle?.billingMode === 'Einheitspreis';
  const [entries, scheine, derBaustelle, ausgabenAlle, wartungen] = await Promise.all([
    istAn(company?.modules, 'zeiterfassung') ? listEntriesForProjects(companyId, [projectNumber]) : Promise.resolve([]),
    listWorkSheetsForProject(companyId, projectNumber).catch(() => {
      melde('Die Handwerksscheine');
      return [];
    }),
    listInvoicesForProject(companyId, projectNumber).catch(() => null),
    /*
      Was das Lager ausgegeben hat. Vorgeschlagen wird es nur bei Regie;
      Pauschale und Einheitspreis rechnen nach dem Angebot ab — ihre
      Schlussrechnung verknüpft es aber (M2), sonst stünde es nach einem
      Wechsel auf Regie noch einmal im Vorschlag. Kommt es nicht, entsteht
      die Rechnung trotzdem; eine Zeile sagt, was dabei gilt.
    */
    ausgegebenesMaterial(projectNumber).catch(() => {
      stand.ausgabenFehler = true;
      return [] as Ausgabe[];
    }),
    /*
      Die Wartungen dieser Baustelle — für ihren vereinbarten Preis (M9).
      Kommen sie nicht, entsteht die Rechnung trotzdem; die Zeile oben
      sagt, was fehlt.
    */
    wartungenDerBaustelle(companyId, projectNumber).catch(() => {
      melde('Die Wartungen dieser Baustelle');
      return [];
    }),
  ]);
  /*
    PREISE NUR FÜR DAS MATERIAL AUF DEN SCHEINEN (19.10.2026) — aus dem
    ganzen Katalog, nicht aus den ersten tausend Artikeln. Vorher fand
    ein Artikel hinter dieser Grenze (nach einem DATANORM-Import) seinen
    Preis nicht und kam mit 0,00 € auf die Rechnung. Dazu die Artikel,
    auf die eine Zeile über ihre Kennung zeigt (seit 24.10.2026): über sie
    kommt der Preis auch nach einer Umbenennung.
  */
  const katalog = await Promise.all([
    katalogNachNamen(
      companyId,
      [
        ...scheine.flatMap((s) => (s.material ?? []).map((z) => z.name ?? '')),
        ...ausgabenAlle.map((a) => a.name),
      ],
    ),
    katalogNachIds(
      companyId,
      [
        ...scheine.flatMap((s) => (s.material ?? []).flatMap((z) => (z.materialId ? [z.materialId] : []))),
        ...ausgabenAlle.flatMap((a) => (a.materialId ? [a.materialId] : [])),
      ],
    ),
  ])
    .then(([nachName, nachId]) => [...new Map([...nachName, ...nachId].map((m) => [m.id, m])).values()])
    .catch(() => {
      melde('Der Materialkatalog');
      return [];
    });
  if (!derBaustelle) {
    return {
      fehler: 'Die bisherigen Rechnungen dieser Baustelle konnten nicht geladen werden. Ohne sie lässt '
        + 'sich nicht ausschließen, dass Material ein zweites Mal verrechnet wird — bitte noch '
        + 'einmal zusammenstellen.',
    };
  }
  /*
    AUF DER SAMMELRECHNUNG KEINE BAUSTELLE MIT OFFENER ANZAHLUNG (E-F5): sie
    zöge sie nicht ab, und die Umsatzsteuer stünde zweimal auf Belegen. Die
    Datenbank weist es ebenso ab (`app.sammelrechnung_teile`).
  */
  if (sammel) {
    const offen = abziehbar(derBaustelle, projectNumber).filter(pflichtAbzug);
    if (offen.length > 0) {
      return {
        hinweis: `${offen.map((r) => r.invoiceNumber).join(', ')} ist noch nicht abgezogen. Die Baustelle braucht deshalb ihre eigene `
          + 'Schlussrechnung (§ 11 Abs 1 Z 4 UStG).',
      };
    }
  }
  /*
    EINE BAUSTELLE HAT EINE SCHLUSSRECHNUNG (Testbericht Runde 6, M7).
    Nach RE-2026-1510 stellte „Neue Rechnung“ wieder eine Schlussrechnung
    über dieselbe Baustelle zusammen. Was nach der Schlussrechnung noch
    geleistet wird, geht als „Rechnung“; soll die Schlussrechnung selbst
    anders aussehen, wird sie storniert und neu ausgestellt. Die
    Datenbank weist eine zweite gültige ebenso ab.
  */
  /*
    Ebenso keine Teilrechnung danach (Durchsicht 09.11.2026): auf eine
    Pauschale wäre sie ein Teilbetrag, den die Schlussrechnung nicht
    mehr abzieht; nach Regie ist das, was nach der Endabrechnung kommt,
    eine „Rechnung“.
  */
  const schonSchluss = art === 'schluss' || art === 'teil' ? gueltigeSchlussrechnung(derBaustelle, projectNumber) : null;
  if (schonSchluss) {
    return {
      hinweis: art === 'schluss'
        ? `Für diese Baustelle gibt es schon die Schlussrechnung ${schonSchluss.invoiceNumber}. Eine zweite gibt es `
          + 'nicht: Was danach noch geleistet wurde, bitte als „Rechnung“ zusammenstellen — oder '
          + `${schonSchluss.invoiceNumber} stornieren und die Schlussrechnung neu ausstellen.`
        : nachSchlussrechnungText('teil', schonSchluss.invoiceNumber),
    };
  }
  // Was auf einer bestehenden Rechnung steht, kommt nicht noch einmal.
  // Ein STORNIERTER Beleg zaehlt dabei nicht — sein Material ist wieder
  // offen.
  /*
    Dazu die Scheine ohne Material, deren Tag eine gültige Rechnung schon
    abgerechnet hat (A1, 12.11.2026): bis dahin verknüpfte die Rechnung
    sie nicht. Ohne diese Regel kämen sie auf die nächste Rechnung und
    zögen deren Leistungszeitraum in einen schon abgerechneten zurück.
  */
  // Dazu die Ersatzscheine verrechneter Scheine (P4): sie erben die Verrechnung.
  const bereitsVerrechnet = mitErsatz(scheine, [
    ...verrechneteScheine(derBaustelle),
    ...inAbgerechnetemZeitraum(scheine, derBaustelle),
  ]);
  const ausWartung = wartungsVorschlaege(wartungen, derBaustelle, projectNumber);
  /*
    DER STICHTAG GILT NUR BEI REGIE. Pauschale und Einheitspreis rechnen
    nach dem Angebot ab; ihre Schlussrechnung verknüpft alle offenen
    Belege, damit danach nichts als „nicht verrechnet“ übrig bleibt.
  */
  const assembled = assembleInvoice(projectNumber, entries, rates, {
    scheine,
    katalog,
    bereitsVerrechnet,
  }, nachtzeitVon(company), nachAngebot ? undefined : bis);
  /*
    PAUSCHALBAUSTELLE: das Angebot ist die Rechnung, nicht die Stunden
    (Launch-Check, K3 — siehe `pauschale.ts`). Auch ohne eine einzige
    gebuchte Stunde: eine Pauschale lässt sich verrechnen, bevor der
    Monteur fertig gebucht hat.
  */
  if (nachAngebot) {
    const einheitspreis = baustelle.billingMode === 'Einheitspreis';
    const angebote = baustelle.id
      // Alle angenommenen (A-4): vorher höchstens 20 Angebote, ein Nachtrag konnte still fehlen.
      ? await listAngenommeneFuerProjekt(companyId, baustelle.id)
      : [];
    const schon = art === 'teil' ? null : pauschaleVerrechnetMit(derBaustelle, projectNumber);
    if (schon) {
      return {
        // Derselbe Weg, den die Datenbank beim Ausstellen nennt: „eigene Rechnung nach Vereinbarung“ gab es nicht (Dezember 2026).
        hinweis: (einheitspreis
          ? `Einheitspreisbaustelle: die Leistung ist mit ${schon} bereits verrechnet.`
          : `Pauschalbaustelle: die Pauschale ist mit ${schon} bereits verrechnet. Stunden und Material danach sind darin enthalten.`)
          + ` Mehrarbeit außerhalb des Angebots verrechnet, wer die Baustelle in der Akte auf „Regie“ stellt — oder ${schon} stornieren und neu ausstellen.`,
      };
    }
    const angebot = pauschalAngebot(angebote);
    stand.pauschalAus = angebot ? `${angebot.quoteNumber} (${euro(angebot.totalNetto)} netto)` : '';
    stand.nachAufmass = einheitspreis;
    const vorschau = einheitspreis
      ? einheitspreisVorschau(art, assembled, angebot, satz)
      : pauschalVorschau(art, assembled, angebot, satz);
    /*
      BEGINN UND ENDE DER BAUSTELLE, wenn die Belege keinen Zeitraum
      hergeben (Testbericht Runde 6, M8) — siehe `leistungNachAngebot`.
    */
    vorschau.leistung = leistungNachAngebot(vorschau.leistung, baustelle, todayStr());
    /*
      M2: die Pauschale enthält das ausgegebene Material — die Rechnung
      über sie verknüpft es, wie ihre Stunden und Scheine. Die
      Teilrechnung ist ein Teilbetrag und verbraucht nichts.
    */
    if (art !== 'teil') Object.assign(vorschau, ausgabenVerknuepfung(ausgabenAlle));
    stand.wartungVorschlaege = ausWartung;
    return { vorschau, stand };
  }
  /*
    AUSGEGEBENES MATERIAL GEGEN DIE SCHEINE. Abgezogen wird, was auf den
    Scheinen dieser Rechnung steht — und auf Entwürfen, die noch
    unterschrieben werden: ihr Material kommt mit dem Schein. Die Tage
    der Ausgaben gehören in den Leistungszeitraum, denn diese Rechnung
    rechnet sie ab (verknüpft je Ausgabe, M2).
  */
  const ausgaben = bis ? ausgabenAlle.filter((a) => a.datum <= bis) : ausgabenAlle;
  /*
    VERRECHNET IST, WAS DIESE RECHNUNG SIEHT (M2): jede Ausgabe bis zum
    Stichtag, übernommen oder nicht. Was danach ausgegeben wird — auch am
    selben Tag, auch eine spät abgehakte Rüstliste —, bleibt offen.
  */
  Object.assign(assembled, ausgabenVerknuepfung(ausgaben));
  /*
    MIT STICHTAG ZÄHLEN AUCH DIE SPÄTEREN SCHEINE (Testbericht Runde 6,
    M4): was sie über das danach Ausgegebene hinaus tragen, kommt mit
    ihnen auf die nächste Rechnung und wird hier nicht vorgeschlagen.
  */
  const { vorschlaege: vorschlag, spaeterGetragen: spaeterAbgezogen, zurueckVerrechnet } = materialAbgleich(
    ausgaben,
    scheine.filter((s) =>
      ((s.status === 'Unterschrieben' && !bereitsVerrechnet.has(s.id)) || s.status === 'Entwurf')
      && (!bis || s.datum <= bis)),
    katalog,
    bis
      ? {
          ausgaben: ausgabenAlle.filter((a) => a.datum > bis),
          scheine: scheine.filter((s) =>
            s.status === 'Unterschrieben' && !bereitsVerrechnet.has(s.id) && s.datum > bis),
        }
      : undefined,
  );
  if (ausgaben.length > 0) {
    assembled.leistung = leistungszeitraum([
      assembled.leistung?.von, assembled.leistung?.bis, ...ausgaben.map((a) => a.datum),
    ]);
  }
  /*
    NICHTS OFFEN IST KEIN FEHLER (Testbericht Runde 6, M9). Vorher stand
    hier eine Fehlermeldung und keine Vorschau — eine Wartung zum
    Pauschalpreis oder eine vereinbarte Leistung ohne Buchung liess sich
    so gar nicht verrechnen. Jetzt steht die leere Vorschau mit „Position
    hinzufügen“ da. Eine leere Rechnung entsteht trotzdem nie: ohne
    Position oder bei null Euro bleibt der Knopf gesperrt, und die
    Datenbank weist beides ab (`rechnung_anlegen`).
  */
  const nichtsOffen = assembled.positions.length === 0 && vorschlag.length === 0;
  stand.ohneBelege = nichtsOffen
    ? bis
      ? `Bis zum ${datumAT(bis)} gibt es keine offenen Stunden und kein offenes Material für diese Baustelle.`
      : 'Keine offenen Stunden und kein offenes Material für diese Baustelle.'
    : null;
  stand.wartungVorschlaege = ausWartung;
  stand.vorschlaege = vorschlag;
  stand.gutschriften = zurueckVerrechnet;
  stand.spaeterGetragen = spaeterAbgezogen;
  stand.scheine = scheine;
  stand.offeneScheine = new Set(scheine.filter((s) => s.status === 'Unterschrieben' && !bereitsVerrechnet.has(s.id)).map((s) => s.id));
  const scheineDerRechnung = scheine.filter((s) => assembled.linkedWorkSheets.includes(s.id));
  stand.nachgetragen = nachgetrageneScheine(scheineDerRechnung, derBaustelle);
  stand.schonOhneSchein = schonOhneScheinVerrechnet(scheineDerRechnung, derBaustelle, scheine, stand.nachgetragen);
  stand.entwuerfe = offeneEntwuerfe(scheine, ausgaben, bis);
  stand.belegDaten = [
    ...offeneBelegDaten(projectNumber, entries, scheine, bereitsVerrechnet),
    ...ausgabenAlle.map((a) => a.datum),
  ];
  stand.stichtag = bis ?? null;
  return { vorschau: assembled, stand };
}
