import type { Zeile, Abschnitt } from './abschnitte';
import { abschnitt, mitInhalt } from './abschnitte';
import type { Kennzahl } from './Kennzahlen';
import type { StartDaten, StartRolle } from './laden';
import {
  abholbereitAlt,
  abholbereitEigen,
  bestelltUeberfaellig,
  budgetNahe,
  BUDGET_AB_PROZENT,
  eilanforderungen,
  ueberLinkAngenommen,
  ueberLinkAngenommenThema,
  offeneWiderrufe,
  offeneWiderrufeThema,
  angeboteNachfassen,
  angeboteNachfassenThema,
  offeneEingaenge,
  eingaengeZeile,
  endeUeberschritten,
  istAbholbereitAlt,
  istLieferungUeberfaellig,
  lieferungenHeute,
  lueckenMonat,
  mahnungenFaellig,
  offeneAnforderungen,
  materialFehlt,
  ohneEinsatz,
  ohneProjektleitung,
  scheineZeile,
  stundenZeile,
  ohneBuchungZeile,
  verbrauchOffenAbschnitt,
  vorgezaehlteFahrzeuge,
  scheinOhneZeit,
  stundenOhneBuchung,
  basiszinsFehlt,
  rechnungGesperrt,
  tageOhneBuchung,
  tageZwischen,
  tagKurz,
  ueberfaelligNichtMahnbar,
  ruecklassWirdFaellig,
  garantieEndet,
  garantienBald,
  rueckgabeNachRechnung,
  unbesetzteEinsaetze,
  eingeteilteFehlen,
  neueScheineAbschnitt,
  unterMindestmenge,
  urlaubsantraege,
  urlaubVerjaehrtBald,
  freistellungsantraege,
  urlaubZuEntscheiden,
  sonderurlaubZuBestaetigen,
  korrekturantraege,
  korrekturThema,
  wartungenOhneBaustelle,
  wartungenEingeplant,
  zahlungenHeute,
  jugendschutzEigen,
  ungeleseneNachrichten,
  nachrichtenZeile,
  meldungenZeile,
  seitText,
  notzugangDetail,
} from './regeln';
import { anzahl, themenAbschnitte, type Thema } from './themen';
import { ZIEL } from './ziele';
import { fehlenText } from '@/features/assignments/besetzung';
import { AUFFAELLIG_AB_TAGEN } from '@/features/worksheets/unverrechnet';
import { ruecklassFaelligAm } from '@/features/invoices/zahlstand';
import { euro } from '@/lib/betrag';
import { fmtDauer, getISOWeek, tageWort, tageWortDativ } from '@/lib/time';
import { datumAT } from '@/lib/datum';
import { baustellenTitel } from '@/lib/baustellenTitel';

/**
 * AUS DEN DATEN WIRD DIE SEITE — je Rolle Handlungsbedarf, Heute und
 * Kennzahlen (Skizzen 01–06). Ohne Oberfläche, damit sich prüfen lässt, was
 * bei wem steht.
 */

export interface Umfeld {
  rolle: StartRolle;
  heute: string;
  jetzt: number;
  /** Ob die Rolle eine Zielseite sehen darf — Rolle UND eingeschaltetes Modul. */
  darf: (ziel: string) => boolean;
  /** Entscheidet diese Person über Urlaub? */
  urlaubEntscheiden: boolean;
  /** Bestätigt diese Person Sonderurlaub (Büro, Spitze)? Seit A15 auch ohne das Modul Urlaub. */
  freistellungBestaetigen?: boolean;
  /** Wohin die Anträge auf Sonderurlaub führen — ohne das Modul Urlaub auf die eigene Seite (A15). */
  sonderurlaubZiel?: string;
  /** Die eigene Kennung — damit die eigene Person nicht in zwei Abschnitten steht. */
  ich?: string;
  /**
   * Die selbst gewählten Kennzahlen (E68), in ihrer Folge. Fehlt die Angabe,
   * gilt die Vorgabe der Rolle — die Startseite von vorher.
   */
  kennzahlen?: string[];
  /** Die ausgeblendeten Themen unter „Braucht dich heute“ (E68). */
  aus?: ReadonlySet<string>;
}

export type HeuteArt =
  | { art: 'liste'; zusatz: string; zeilen: Zeile[]; verweis: { to: string; text: string } }
  | { art: 'leitung' }
  | null;

export interface Startseite {
  abschnitte: Abschnitt[];
  /**
   * Was selbst ausgeblendet ist und trotzdem ansteht (E68) — nicht still
   * weg: die Seite sagt, wie viel, und zeigt es auf Wunsch.
   */
  ausgeblendet: Abschnitt[];
  zaehlwort?: string;
  kennzahlen: Kennzahl[];
  heute: HeuteArt;
}

const MONATE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** Nur, was die Rolle sehen darf — eine Zeile auf eine gesperrte Seite wäre eine Sackgasse. */
/**
 * WEN EINE SAMMELZEILE BETRIFFT (Testbericht Runde 6, G10): „2 Baustellen
 * über dem Endtermin · Max Musterkunde“ nannte nur die erste — die Zeile las
 * sich, als beträfe sie nur einen Kunden. Jetzt stehen bis zu zwei Namen da,
 * darüber hinaus „und N weitere“; derselbe Name zweimal steht einmal (zwei
 * Baustellen eines Kunden). Die ganze Liste zeigt die Fachseite.
 */
export function aufzaehlen(namen: string[]): string {
  const eindeutig = [...new Set(namen.map((n) => n.trim()).filter(Boolean))];
  if (eindeutig.length <= 2) return eindeutig.join(', ');
  return `${eindeutig.slice(0, 2).join(', ')} und ${eindeutig.length - 2} weitere`;
}

function erlaubt(a: Abschnitt | null, u: Umfeld): Abschnitt | null {
  if (!a) return null;
  const ziel = a.zeilen[0]?.to ?? (a.weiter && 'to' in a.weiter ? a.weiter.to : undefined);
  return !ziel || u.darf(ziel) ? a : null;
}

export function startseite(d: StartDaten, u: Umfeld): Startseite {
  const seite = (() => {
    switch (u.rolle) {
      case 'monteur':
        return monteur(d, u);
      case 'verwaltung':
        return verwaltung(d, u);
      case 'buchhaltung':
        return buchhaltung(d, u);
      case 'projektleitung':
        return projektleitung(d, u);
      default:
        return leitung(d, u);
    }
  })();
  /*
    DIE EIGENE WAHL (E68). Ohne sie bleibt die Seite genau, wie die Rolle sie
    baut. Mit ihr stehen die gewählten Kennzahlen in ihrer Folge — nur, was
    die Rolle sehen darf und was geladen ist (`alleKennzahlen`).
  */
  if (!u.kennzahlen) return seite;
  const alle = alleKennzahlen(d, u);
  const kennzahlen = u.kennzahlen
    .map((k) => alle.find((x) => x.key === k))
    .filter((k): k is Kennzahl => !!k);
  return { ...seite, kennzahlen };
}

/**
 * Ausgeblendete Abschnitte heraus — sie kommen in `ausgeblendet`, nicht weg.
 * Die Leitung trennt eine Ebene tiefer, bei den Themen (`leitung`).
 */
function trennen(alle: Abschnitt[], u: Umfeld): Pick<Startseite, 'abschnitte' | 'ausgeblendet'> {
  if (!u.aus?.size) return { abschnitte: alle, ausgeblendet: [] };
  return {
    abschnitte: alle.filter((a) => !u.aus!.has(a.key)),
    ausgeblendet: alle.filter((a) => u.aus!.has(a.key)),
  };
}

/** Jede Kennzahl, die die Person sehen darf und deren Daten da sind — die Auswahl trifft `startseite`. */
function alleKennzahlen(d: StartDaten, u: Umfeld): Kennzahl[] {
  return [
    ...eigeneKennzahlen(d, u),
    ...lagerKennzahlen(d, u),
    ...geldKennzahlen(d, u, true),
    ...baustellenKennzahlen(d, u, true),
  ];
}

// ─────────────────────────────────────────────────────────────── Monteur ──

function monteur(d: StartDaten, u: Umfeld): Startseite {
  const abschnitte = mitInhalt([
    erlaubt(tageOhneBuchung(d.fehlendeTage ?? [], d.planNachTag), u),
    erlaubt(scheinOhneZeit(d.nachtraege ?? []), u),
    erlaubt(verbrauchOffenAbschnitt(d.verbrauchOffen), u),
    erlaubt(abholbereitEigen(d.eigeneOrders ?? []), u),
    // Nur, wer als Genehmiger eingetragen ist.
    urlaubAbschnitt(d, u),
    u.urlaubEntscheiden ? erlaubt(urlaubVerjaehrtBald(d.baldVerjaehrt ?? []), u) : null,
    // M10/B09: die eigenen ungelesenen Nachrichten — eine Zeile, leise.
    erlaubt(ungeleseneNachrichten(d.ungeleseneNachrichten), u),
    // Zuletzt und leise: ein Hinweis für Jugendliche, keine Aufgabe (Runde 3, M2).
    erlaubt(jugendschutzEigen(d.eigeneGrenzfaelle ?? []), u),
  ]);
  return { ...trennen(abschnitte, u), kennzahlen: eigeneKennzahlen(d, u), heute: null };
}

/** Saldo und Resturlaub — beim Monteur die Vorgabe, für jede Rolle mit Zeitkonto wählbar (E68). */
function eigeneKennzahlen(d: StartDaten, u: Umfeld): Kennzahl[] {
  const kennzahlen: Kennzahl[] = [];
  if (d.saldo?.hasConfig) {
    kennzahlen.push({
      key: 'saldo',
      label: 'Saldo',
      wert: `${d.saldo.saldoH > 0 ? '+' : ''}${fmtDauer(Math.round(d.saldo.saldoH * 60))}`,
      zusatz: d.saldo.daysWithoutEntry > 0 ? `${tageWort(d.saldo.daysWithoutEntry)} ohne Buchung` : 'seit Eintritt',
      to: ZIEL.zeit,
    });
  }
  if (d.resturlaub && u.darf('/vacations')) {
    kennzahlen.push({
      key: 'urlaub',
      label: 'Resturlaub',
      wert: tageWort(d.resturlaub.rest),
      zusatz: `von ${tageWortDativ(d.resturlaub.anspruch)}`,
      to: '/vacations',
    });
  }
  return kennzahlen;
}

/** Die eigenen Tage ohne Buchung, für Rollen, die ein Zeitkonto führen, aber nicht draußen sind. */
/*
  DIE GRENZEN FÜR JUGENDLICHE AUF JEDER STARTSEITE (A8, 24.10.2026). Bisher
  nur beim Monteur — ein Lehrling im Büro (Verwaltung, Buchhaltung) sah
  seine Überschreitungen nicht. Ob jemand jugendlich ist, sagt das
  Geburtsdatum; ohne Fälle steht nichts da. Zuletzt und leise, wie beim
  Monteur: zu tun hat die Person nichts.
*/
function eigenerJugendschutz(d: StartDaten, u: Umfeld): Abschnitt | null {
  return erlaubt(jugendschutzEigen(d.eigeneGrenzfaelle ?? []), u);
}

function eigeneTage(d: StartDaten, u: Umfeld): Abschnitt | null {
  const a = tageOhneBuchung(d.fehlendeTage ?? [], d.planNachTag);
  return a ? erlaubt({ ...a, titel: 'Deine Tage ohne Buchung' }, u) : null;
}

/*
  DIE URLAUBSANTRÄGE FÜR JEDEN, DER ÜBER URLAUB ENTSCHEIDET — auch für die
  unter Einstellungen › Personal eingetragenen Genehmiger aus Projektleitung,
  Verwaltung oder Mitarbeitern. Bis hierher wurden ihre Anträge geladen und
  nirgends gezeigt. Der eigene Antrag fehlt, solange jemand anderer
  entscheidet (Vier Augen).
*/
function urlaubAbschnitt(d: StartDaten, u: Umfeld): Abschnitt | null {
  return u.urlaubEntscheiden ? erlaubt(urlaubsantraege(urlaubZuEntscheiden(d.antraege ?? [], u.ich, d.entscheidenAndere)), u) : null;
}

/** Offene Lieferungen von heute — führen sie alle zu Anforderungen, auf den Filter, sonst in den Einkauf. */
function lieferungsZiel(zeilen: Zeile[]): { to: string; text: string } {
  return zeilen.some((z) => z.to === ZIEL.einkauf)
    ? { to: ZIEL.einkauf, text: 'Einkauf' }
    : { to: ZIEL.anforderungen('lieferung-heute'), text: 'Anforderungen' };
}

// ──────────────────────────────────────────────────────────── Verwaltung ──

function verwaltung(d: StartDaten, u: Umfeld): Startseite {
  const orders = d.orders ?? [];
  const abschnitte = mitInhalt([
    eigeneTage(d, u),
    // Der Auftragseingang (M02b) vor dem Lager: die Verwaltung nimmt das Telefon ab.
    erlaubt(offeneEingaenge(d.offeneEingaenge), u),
    // V9: der unterschriebene Schein kommt im Büro an.
    erlaubt(neueScheineAbschnitt(d.neueScheine), u),
    erlaubt(offeneAnforderungen(orders, u.heute), u),
    erlaubt(bestelltUeberfaellig(orders, u.heute), u),
    erlaubt(abholbereitAlt(orders, u.jetzt), u),
    d.knapp ? erlaubt(unterMindestmenge(d.knapp), u) : null,
    erlaubt(vorgezaehlteFahrzeuge(d.vorgezaehlt ?? []), u),
    urlaubAbschnitt(d, u),
    u.urlaubEntscheiden ? erlaubt(urlaubVerjaehrtBald(d.baldVerjaehrt ?? []), u) : null,
    erlaubt(ungeleseneNachrichten(d.ungeleseneNachrichten), u),
    eigenerJugendschutz(d, u),
  ]);
  const lieferungen = u.darf(ZIEL.anforderungen('lieferung-heute'))
    ? lieferungenHeute(orders, d.lagerPosten ?? [], u.heute)
    : [];
  /*
    Material fürs Lager führt in den Einkauf (es ist keine Anforderung) —
    dort stehen auch die bestellten Anforderungen. Ohne es bleibt der Weg
    wie bisher auf den Filter „Lieferung heute“.
  */
  return {
    ...trennen(abschnitte, u),
    kennzahlen: lagerKennzahlen(d, u),
    heute: lieferungen.length
      ? {
        art: 'liste',
        zusatz: anzahl(lieferungen.length, 'Lieferung', 'Lieferungen'),
        zeilen: lieferungen,
        verweis: lieferungsZiel(lieferungen),
      }
      : null,
  };
}

function lagerKennzahlen(d: StartDaten, u: Umfeld): Kennzahl[] {
  const out: Kennzahl[] = [];
  if (d.orders && u.darf(ZIEL.anforderungen('offen'))) {
    const offen = d.orders.filter((o) => o.transactionType !== 'return' && o.status === 'Offen');
    const eil = offen.filter((o) => o.isUrgent).length;
    out.push({
      key: 'anf',
      // Kurz, damit es am Telefon in die halbe Breite passt.
      label: 'Anforderungen',
      wert: offen.length,
      zusatz: eil ? `offen, davon ${eil} Eil` : 'offen',
      to: ZIEL.anforderungen('offen'),
      leer: offen.length === 0,
    });
  }
  if (d.knapp && u.darf(ZIEL.lagerKnapp)) {
    out.push({
      key: 'knapp',
      label: 'Knappe Artikel',
      wert: d.knapp.anzahl,
      zusatz: 'unter Mindestmenge',
      to: ZIEL.lagerKnapp,
      leer: d.knapp.anzahl === 0,
    });
  }
  return out;
}

// ─────────────────────────────────────────────────────────── Buchhaltung ──

/**
 * „Nicht verrechnet“ bei der Buchhaltung: ein Abschnitt mit höchstens zwei
 * Sammelzeilen, Scheine und Regiestunden (E22). Jede Zeile nur, wenn ihr
 * Ziel erlaubt ist — die Scheinliste und die Rechnungen sind verschiedene
 * Rechte.
 */
function nichtVerrechnet(d: StartDaten, u: Umfeld): Abschnitt | null {
  const zeilen = [
    d.unverrechnet ? scheineZeile(d.unverrechnet) : null,
    d.offeneStunden ? stundenZeile(d.offeneStunden, AUFFAELLIG_AB_TAGEN) : null,
    d.ohneBuchung ? ohneBuchungZeile(d.ohneBuchung) : null,
  ].filter((z): z is Zeile => !!z && (!z.to || u.darf(z.to)));
  return abschnitt('verrechnen', 'Nicht verrechnet', zeilen, ZIEL.scheine('nicht-verrechnet'));
}

function buchhaltung(d: StartDaten, u: Umfeld): Startseite {
  const abschnitte = mitInhalt([
    // Zuerst: solange die Firmendaten jede Rechnung sperren, geht hier nichts.
    erlaubt(rechnungGesperrt(d.firmaSperrt), u),
    eigeneTage(d, u),
    d.forderungen ? erlaubt(mahnungenFaellig(d.forderungen.mahnungen), u) : null,
    d.forderungen ? erlaubt(ueberfaelligNichtMahnbar(d.forderungen.ueberfaelligNichtMahnbar, u.heute), u) : null,
    d.forderungen ? erlaubt(ruecklassWirdFaellig(d.forderungen.ruecklassBald), u) : null,
    d.garantien ? erlaubt(garantieEndet(d.garantien, u.heute), u) : null,
    erlaubt(rueckgabeNachRechnung(d.rueckgaben ?? []), u),
    nichtVerrechnet(d, u),
    // K-4: ein Widerruf über den Link — die Buchhaltung rechnet nichts ab, was nicht mehr gilt.
    erlaubt(offeneWiderrufe(d.offeneWiderrufe ?? []), u),
    /*
      DIE EIGENE PERSON NUR EINMAL (Analyse 03.10.2026, Paket 1): ihre Tage
      stehen schon oben unter „Deine Tage ohne Buchung“. Bei der Leitung
      genauso (Thema „ohne eigene Buchung“, siehe `leitung`).
    */
    erlaubt(stundenOhneBuchung((d.team ?? []).filter((t) => t.uid !== u.ich)), u),
    erlaubt(basiszinsFehlt(d.basiszinsFehltAb), u),
    urlaubAbschnitt(d, u),
    u.urlaubEntscheiden ? erlaubt(urlaubVerjaehrtBald(d.baldVerjaehrt ?? []), u) : null,
    // Unbezahlten Urlaub entscheidet die Buchhaltung nicht — er steht hier nicht.
    u.freistellungBestaetigen
      ? erlaubt(freistellungsantraege(sonderurlaubZuBestaetigen(d.freistellungen ?? [], u.ich, d.entscheidenAndere), false, u.sonderurlaubZiel), u)
      : null,
    // Korrekturanträge (M06c): geladen nur fürs Büro und mit eingeschaltetem Schalter.
    erlaubt(korrekturantraege(d.korrekturen ?? []), u),
    // Der Auftragseingang (M02b): die Buchhaltung nimmt die Mail der Hausverwaltung an.
    erlaubt(offeneEingaenge(d.offeneEingaenge), u),
    erlaubt(ungeleseneNachrichten(d.ungeleseneNachrichten), u),
    eigenerJugendschutz(d, u),
  ]);
  const zahlungen = zahlungenHeute(d.zahlungenHeute ?? []);
  return {
    ...trennen(abschnitte, u),
    kennzahlen: geldKennzahlen(d, u, true),
    heute: zahlungen.length && u.darf(ZIEL.rechnungen)
      ? {
        art: 'liste',
        zusatz: anzahl(zahlungen.length, 'Zahlungseingang', 'Zahlungseingänge'),
        zeilen: zahlungen,
        verweis: { to: ZIEL.rechnungenSicht('bezahlt-heute'), text: 'Rechnungen' },
      }
      : null,
  };
}

/** Offen, Überfällig, Nicht verrechnet — und für die Buchhaltung „Bezahlt im Monat“. */
function geldKennzahlen(d: StartDaten, u: Umfeld, mitBezahlt: boolean): Kennzahl[] {
  const out: Kennzahl[] = [];
  if (d.forderungen && u.darf(ZIEL.rechnungen)) {
    // Gezählt mit den Regeln in `shared/forderungen.ts` (Edge Function `startseite-forderungen`).
    const k = d.forderungen.kennzahlen;
    const aussen = k.offenSumme + k.faelligSumme;
    out.push({
      key: 'offen',
      label: 'Offen',
      wert: euro(k.offenSumme),
      // Nur wo daneben Überfälliges steht: ohne das Wort läse sich „Offen“ als Summe, und der Anteil darunter ginge nicht auf.
      zusatz: `${anzahl(k.offenAnzahl, 'Rechnung', 'Rechnungen')}${k.ueberAnzahl && k.offenAnzahl ? ', noch nicht fällig' : ''}`,
      to: ZIEL.rechnungen,
      leer: k.offenAnzahl === 0,
    });
    out.push({
      key: 'ueberfaellig',
      label: 'Überfällig',
      wert: euro(k.faelligSumme),
      /*
        „Offen“ zählt, was noch nicht fällig ist (`shared/forderungen.ts`) —
        die Grenze der Messlatte sind deshalb beide zusammen. Der Anteil steht
        im Text, die Latte zeichnet ihn nur; ist alles überfällig, sagt sie nichts.
      */
      zusatz: k.ueberAnzahl
        ? `${anzahl(k.ueberAnzahl, 'Rechnung', 'Rechnungen')}${k.offenSumme > 0 ? `, ${Math.round((k.faelligSumme / aussen) * 100)} % der Außenstände` : ''}`
        : 'keine Rechnung',
      latte: k.offenSumme > 0 ? { ist: k.faelligSumme, soll: aussen } : undefined,
      to: ZIEL.rechnungenUeberfaellig,
      ton: k.ueberAnzahl ? 'danger' : undefined,
      leer: k.ueberAnzahl === 0,
    });
  }
  if (mitBezahlt && d.bezahltImMonat && u.darf(ZIEL.rechnungen)) {
    out.push({
      key: 'bezahlt',
      label: `Bezahlt im ${MONATE[Number(u.heute.slice(5, 7)) - 1]}`,
      wert: euro(d.bezahltImMonat.summe),
      zusatz: anzahl(d.bezahltImMonat.anzahl, 'Rechnung', 'Rechnungen'),
      to: ZIEL.rechnungenSicht('bezahlt-monat'),
    });
  }
  return out;
}

// ──────────────────────────────────────────────────────── Projektleitung ──

function titelVon(d: StartDaten) {
  const nach = new Map((d.projekte ?? []).map((p) => [p.projectNumber, baustellenTitel(p)]));
  return (nr: string) => nach.get(nr) ?? `Baustelle ${nr}`;
}

function projektleitung(d: StartDaten, u: Umfeld): Startseite {
  const abschnitte = mitInhalt([
    eigeneTage(d, u),
    // Der Auftragseingang (M02b): was die Projektleitung zur Baustelle oder zum Angebot macht.
    erlaubt(offeneEingaenge(d.offeneEingaenge), u),
    erlaubt(unbesetzteEinsaetze(u.heute, d.heuteBetrieb ?? []), u),
    // V1: wer heute (teilweise) oder morgen fehlt.
    erlaubt(eingeteilteFehlen(u.heute, d.eingeteiltFehlen ?? [], d.termineFehlen ?? []), u),
    // V9: der unterschriebene Schein kommt im Büro an.
    erlaubt(neueScheineAbschnitt(d.neueScheine), u),
    // M04b: Einsätze der nächsten sieben Tage, deren Material niemand deckt.
    erlaubt(materialFehlt(d.materialFehlt ?? [], titelVon(d)), u),
    erlaubt(budgetNahe(d.budget ?? []), u),
    erlaubt(ohneEinsatz(d.ohneEinsatz ?? [], titelVon(d)), u),
    d.wartungen ? erlaubt(wartungenOhneBaustelle(d.wartungen.ohne, u.heute), u) : null,
    // A9: eingeplante Wartungen bleiben stehen, bis jemand „Erledigt“ einträgt.
    erlaubt(wartungenEingeplant(d.wartungen?.eingeplant ?? { anzahl: 0, ueberfaellig: 0, zeilen: [] }, d.wartungVorschlaege ?? [], u.heute), u),
    erlaubt(eilanforderungen(d.orders ?? []), u),
    // K-4: vom Kunden widerrufen — bis die Annahme zurückgenommen ist.
    erlaubt(offeneWiderrufe(d.offeneWiderrufe ?? []), u),
    // Über den Annahme-Link angenommen (M02a): bis jemand aus der Führung das Angebot öffnet.
    erlaubt(ueberLinkAngenommen(d.ueberLinkAngenommen ?? []), u),
    // A-16: Bindefristen und liegen gebliebene Entwürfe.
    erlaubt(angeboteNachfassen(d.angeboteOffen, u.heute), u),
    erlaubt(endeUeberschritten(d.projekte ?? [], u.heute), u),
    erlaubt(ohneProjektleitung(d.projekte ?? []), u),
    urlaubAbschnitt(d, u),
    u.urlaubEntscheiden ? erlaubt(urlaubVerjaehrtBald(d.baldVerjaehrt ?? []), u) : null,
    erlaubt(ungeleseneNachrichten(d.ungeleseneNachrichten), u),
    eigenerJugendschutz(d, u),
  ]);
  return { ...trennen(abschnitte, u), kennzahlen: baustellenKennzahlen(d, u, true), heute: leitungHeute(d, u) };
}

function leitungHeute(d: StartDaten, u: Umfeld): HeuteArt {
  if (!u.darf(ZIEL.tag(u.heute))) return null;
  const da = (d.heuteBetrieb ?? []).some((b) => !b.unbesetzt);
  // Kamen die Abwesenheiten nicht, sagt die Karte es — auch an einem Tag ohne Einsatz (P-5).
  return da || (d.abwesendHeute ?? []).length || d.abwesenheitUnklar ? { art: 'leitung' } : null;
}

function baustellenKennzahlen(d: StartDaten, u: Umfeld, mitAuslastung: boolean): Kennzahl[] {
  const out: Kennzahl[] = [];
  if (d.projekte && u.darf(ZIEL.baustellen('aktiv'))) {
    const aktiv = d.projekte.filter((p) => p.status === 'Aktiv').length;
    const amLimit = (d.budget ?? []).filter((b) => b.pct >= BUDGET_AB_PROZENT).length;
    out.push({
      key: 'baustellen',
      label: 'Aktive Baustellen',
      wert: aktiv,
      // Ohne Budgetstand kein Satz dazu: „alle im Budget“ wäre eine Entwarnung ohne Grundlage (Runde 5, M1).
      zusatz: !d.budget ? undefined : amLimit ? `${amLimit} am Budgetlimit` : 'alle im Budget',
      to: ZIEL.baustellen('aktiv'),
    });
  }
  if (mitAuslastung && d.auslastung != null && u.darf(ZIEL.woche)) {
    out.push({
      key: 'auslastung',
      label: `Auslastung KW ${getISOWeek(new Date(`${u.heute}T12:00:00`)).week}`,
      wert: `${d.auslastung} %`,
      zusatz: 'der Personentage verplant',
      to: ZIEL.woche,
    });
  }
  return out;
}

// ─────────────────────────────────────── Geschäftsführung, Administrator ──

function leitung(d: StartDaten, u: Umfeld): Startseite {
  const h = u.heute;
  const themen: (Thema | null | false)[] = [];
  const orders = d.orders ?? [];
  const lagerHier = !d.hatVerwaltung;
  const wenn = (ziel: string, t: Omit<Thema, 'to'>): Thema | null => (u.darf(ziel) ? { ...t, to: ziel } : null);

  /*
    ÜBER DEN ANNAHME-LINK ANGENOMMEN (M02a): unter „Heute“ — die Baustelle
    ist schon da und will eingeplant werden.
  */
  /*
    NACHRICHTEN (M10/B09): gemeldete Nachrichten unter „Heute“ — jemand hat
    sie der Führung weitergegeben; die eigenen ungelesenen ebenso, leise.
  */
  for (const z of [meldungenZeile(d.meldungenOffen), nachrichtenZeile(d.ungeleseneNachrichten)]) {
    if (z?.to) themen.push(wenn(z.to, { key: z.key, wann: 'heute', titel: z.titel, detail: z.detail, schritt: z.schritt }));
  }

  const widerrufe = offeneWiderrufeThema(d.offeneWiderrufe ?? []);
  if (widerrufe) {
    themen.push(wenn(widerrufe.ziel, {
      key: 'widerrufe', wann: 'heute',
      titel: widerrufe.titel,
      detail: widerrufe.detail,
      schritt: 'Annahme zurücknehmen',
    }));
  }

  const ueberLink = ueberLinkAngenommenThema(d.ueberLinkAngenommen ?? []);
  if (ueberLink) {
    themen.push(wenn(ueberLink.ziel, {
      key: 'ueber-link', wann: 'heute',
      titel: ueberLink.titel,
      detail: ueberLink.detail,
      schritt: 'Ansehen',
    }));
  }

  // A-16: „Diese Woche“ — nachfassen bringt Aufträge, verfällt aber nicht heute.
  const nachfassen = angeboteNachfassenThema(d.angeboteOffen, h);
  if (nachfassen?.to) themen.push(wenn(nachfassen.to, { ...nachfassen, wann: 'woche' }));

  /*
    OFFENE EINGÄNGE (M02b): ein Notfall oder ein dringender gehört zu
    „Heute“, sonst „Diese Woche“ — sie sollen nicht liegen bleiben.
  */
  const eingang = d.offeneEingaenge ? eingaengeZeile(d.offeneEingaenge) : null;
  if (eingang?.to) {
    themen.push(wenn(eingang.to, {
      key: eingang.key,
      wann: d.offeneEingaenge!.notfall + d.offeneEingaenge!.dringend > 0 ? 'heute' : 'woche',
      titel: eingang.titel,
      detail: eingang.detail,
      status: eingang.status,
      schritt: eingang.schritt,
    }));
  }

  // ── Überfällig
  /*
    SPERREN DIE FIRMENDATEN JEDE RECHNUNG, steht das ganz vorn unter
    „Dringend“ und in Rot (Testbericht Runde 5, M2) — vorher stand es leise
    unter „Diese Woche“, oft hinter „und N weitere“. Fehlt nur, was warnt
    (Firmenbuch, eine IBAN überhaupt), bleibt es dort.
  */
  const firmaFehlt = d.firmaFehlt ?? [];
  const firmaSperrt = (d.firmaSperrt ?? []).length > 0;
  if (firmaFehlt.length && firmaSperrt) {
    themen.push(wenn(ZIEL.einstellungen('firma'), {
      key: 'firma', wann: 'ueberfaellig',
      titel: 'Keine Rechnung möglich: Firmendaten unvollständig',
      detail: `fehlt: ${firmaFehlt.join(', ')}`,
      status: { text: 'gesperrt', ton: 'fehl' },
      schritt: 'Ergänzen',
    }));
  }
  const eigene = d.fehlendeTage ?? [];
  if (eigene.length) {
    themen.push(wenn(ZIEL.zeitFehlend, {
      key: 'eigene-tage', wann: 'ueberfaellig',
      titel: `${anzahl(eigene.length, 'Tag', 'Tage')} ohne eigene Buchung`,
      detail: `ältester ${tagKurz([...eigene].sort()[0])}`,
      schritt: 'Nachtragen',
    }));
  }
  if (d.forderungen) {
    const k = d.forderungen.kennzahlen;
    if (k.ueberAnzahl && k.aeltesteFaellig) {
      // Ab der Fälligkeit dessen, was zu mahnen ist — bei einem Rücklass seine.
      const mahnungen = d.forderungen.mahnungen.anzahl;
      themen.push(wenn(ZIEL.rechnungenUeberfaellig, {
        key: 'rechnungen', wann: 'ueberfaellig',
        titel: `${anzahl(k.ueberAnzahl, 'Rechnung', 'Rechnungen')} überfällig`,
        detail: [euro(k.faelligSumme), mahnungen ? anzahl(mahnungen, 'Mahnung fällig', 'Mahnungen fällig') : '']
          .filter(Boolean).join(' · '),
        status: { text: tageWort(tageZwischen(k.aeltesteFaellig, h)), ton: 'fehl' },
        schritt: mahnungen ? 'Mahnen' : undefined,
      }));
    }
    // Rücklässe, die in den nächsten 30 Tagen fällig werden (seit 05.10.2026).
    const bald = d.forderungen.ruecklassBald;
    if (bald.anzahl && bald.zeilen[0]) {
      themen.push(wenn(ZIEL.rechnungen, {
        key: 'ruecklass', wann: 'woche',
        titel: `${anzahl(bald.anzahl, 'Rücklass wird', 'Rücklässe werden')} fällig`,
        detail: euro(bald.summe),
        status: { text: `ab ${tagKurz(ruecklassFaelligAm(bald.zeilen[0])!)}`, ton: 'warn' },
      }));
    }
  }
  if (d.garantien) {
    // Bankgarantien, die bald enden oder geendet haben (seit 10.10.2026).
    const g = garantienBald(d.garantien, h);
    if (g.length) {
      const vorbei = g.filter((x) => x.ruecklassGarantieBis! < h).length;
      themen.push(wenn(ZIEL.rechnungen, {
        key: 'garantie', wann: 'woche',
        titel: `${anzahl(g.length, 'Bankgarantie endet', 'Bankgarantien enden')}`,
        detail: vorbei ? `${anzahl(vorbei, 'Urkunde', 'Urkunden')} zurückfordern` : `${g[0].customerName} · ${g[0].invoiceNumber}`,
        status: { text: g[0].ruecklassGarantieBis! < h ? `seit ${tagKurz(g[0].ruecklassGarantieBis!)}` : `ab ${tagKurz(g[0].ruecklassGarantieBis!)}`, ton: 'warn' },
      }));
    }
  }
  // Schon verrechnete Ware, die zurückkam (G-10) — bei einer führt die Zeile gleich zur Rechnung.
  const rueck = rueckgabeNachRechnung(d.rueckgaben ?? []);
  if (rueck) {
    themen.push(wenn(rueck.anzahl === 1 ? rueck.zeilen[0].to! : ZIEL.rechnungen, {
      key: 'rueckgabe', wann: 'woche',
      titel: `${anzahl(rueck.anzahl, 'Rückgabe', 'Rückgaben')} nach Rechnung`,
      detail: `${rueck.zeilen[0].detail} — Gutschrift klären`,
      status: rueck.zeilen[0].status,
    }));
  }
  if (d.basiszinsFehltAb) {
    // Seit Paket 2 (03.10.2026) ein Reiter für Buchhaltung und Leitung.
    themen.push(wenn(ZIEL.einstellungen('rechnung'), {
      key: 'basiszins', wann: 'ueberfaellig',
      titel: `Basiszinssatz ab ${tagKurz(d.basiszinsFehltAb)} fehlt`,
      detail: 'Einstellungen · Rechnungsvorgaben',
      status: { text: `seit ${tagKurz(d.basiszinsFehltAb)}`, ton: 'fehl' },
      schritt: 'Eintragen',
    }));
  }
  /*
    Ohne Baustelle: die Zahlen zählt die Datenbank, die Zeilen kommen nach dem
    Fälligkeitstag — die überfälligen also zuerst, die erste ist die älteste.
  */
  const wOhne = d.wartungen?.ohne;
  const wUeberErste = wOhne && wOhne.ueberfaellig > 0 ? wOhne.zeilen[0] : undefined;
  if (wOhne && wUeberErste) {
    themen.push(wenn(ZIEL.wartungenOhneBaustelle, {
      key: 'wartung-ueber', wann: 'ueberfaellig',
      titel: `${anzahl(wOhne.ueberfaellig, 'Wartung', 'Wartungen')} ohne Baustelle`,
      detail: `${wUeberErste.customerName}, fällig ${tagKurz(wUeberErste.faelligAm)}`,
      status: { text: tageWort(tageZwischen(wUeberErste.faelligAm, h)), ton: 'fehl' },
      schritt: 'Einplanen',
    }));
  }
  // A9: eingeplante Wartungen, die erledigt aussehen — ein Handgriff, sonst entsteht der nächste Termin nie.
  const vorschlaege = d.wartungVorschlaege ?? [];
  if (vorschlaege.length) {
    const v = vorschlaege[0];
    themen.push(wenn(vorschlaege.length === 1 ? ZIEL.wartungErledigt(v.wartungId, v.am) : ZIEL.wartungen, {
      key: 'wartung-erledigt', wann: 'heute',
      titel: vorschlaege.length === 1 ? `Wartung ${v.anlage} erledigt?` : `${anzahl(vorschlaege.length, 'Wartung', 'Wartungen')} erledigt?`,
      detail: v.grund === 'schein' ? `${v.kunde}, Schein vom ${tagKurz(v.am)}` : `${v.kunde}, Baustelle abgeschlossen`,
      schritt: 'Eintragen',
    }));
  }
  // Am längsten überzogen zuerst — sie nennt die Zeile vorne.
  const ende = (d.projekte ?? [])
    .filter((p) => p.status === 'Aktiv' && p.endDate && p.endDate < h)
    .sort((a, b) => a.endDate!.localeCompare(b.endDate!));
  if (ende.length) {
    themen.push(wenn(ZIEL.baustellen('ende-ueberschritten'), {
      key: 'ende', wann: 'ueberfaellig',
      titel: `${anzahl(ende.length, 'Baustelle', 'Baustellen')} über dem Endtermin`,
      detail: aufzaehlen(ende.map(baustellenTitel)),
      status: { text: 'Ende überschritten', ton: 'fehl' },
    }));
  }
  if (lagerHier) {
    const spaet = orders.filter((o) => o.transactionType !== 'return' && istLieferungUeberfaellig(o, h));
    if (spaet.length) {
      themen.push(wenn(ZIEL.anforderungen('bestellt-ueberfaellig'), {
        key: 'lieferung-spaet', wann: 'ueberfaellig',
        titel: `${anzahl(spaet.length, 'Bestellung', 'Bestellungen')} überfällig`,
        detail: `${spaet[0].materialName}, Liefertermin ${tagKurz(spaet[0].liefertermin!)}`,
        status: { text: tageWort(tageZwischen(spaet[0].liefertermin!, h)), ton: 'fehl' },
        schritt: 'Nachfragen',
      }));
    }
  }

  // ── Heute
  const unbesetzt = (d.heuteBetrieb ?? []).filter((b) => b.unbesetzt);
  if (unbesetzt.length) {
    themen.push(wenn(ZIEL.tag(h, 'unbesetzt'), {
      key: 'unbesetzt', wann: 'heute',
      titel: `${anzahl(unbesetzt.length, 'Einsatz', 'Einsätze')} unbesetzt`,
      detail: `${unbesetzt[0].customerName} · ${fehlenText(unbesetzt[0].fehlen)}`,
      status: { text: 'heute', ton: 'warn' },
      schritt: 'Besetzen',
    }));
  }
  // V1: Eingeteilte fehlen — heute teilweise, morgen überhaupt.
  const einsaetzeFehlen = d.eingeteiltFehlen ?? [];
  const termineFehlen = d.termineFehlen ?? [];
  const fehlen = [...einsaetzeFehlen, ...termineFehlen.map((t) => ({ ...t, customerName: t.kopf }))];
  if (fehlen.length) {
    const erste = fehlen[0];
    themen.push(wenn(ZIEL.tag(erste.datum), {
      key: 'fehlen', wann: fehlen.some((f) => f.datum === h) ? 'heute' : 'woche',
      titel: `${[
        einsaetzeFehlen.length ? anzahl(einsaetzeFehlen.length, 'Einsatz', 'Einsätze') : null,
        termineFehlen.length ? anzahl(termineFehlen.length, 'Termin', 'Termine') : null,
      ].filter(Boolean).join(' und ')}: Eingeteilte fehlen`,
      // Ob heute oder morgen, sagt der Stand davor — hier stand es ein zweites Mal (D4-T21).
      detail: `${erste.customerName} · ${erste.fehlen.map((f) => f.name).join(', ')}`,
      status: { text: erste.datum === h ? 'heute' : 'morgen', ton: fehlen.some((f) => f.unbesetzt) ? 'warn' : 'leise' },
      schritt: 'Umplanen',
    }));
  }
  const eil = orders.filter((o) => o.transactionType !== 'return' && o.isUrgent && (o.status === 'Offen' || o.status === 'In Bearbeitung'));
  if (eil.length) {
    themen.push(wenn(ZIEL.anforderungen('eil'), {
      key: 'eil', wann: 'heute',
      titel: `${anzahl(eil.length, 'Eilanforderung', 'Eilanforderungen')} offen`,
      detail: [eil[0].projectNumber, eil[0].userName].filter(Boolean).join(' · '),
      status: { text: 'heute', ton: 'warn' },
      schritt: 'Bearbeiten',
    }));
  }
  // Der eigene Antrag nicht, solange jemand anderer entscheidet (Vier Augen).
  const antraege = u.urlaubEntscheiden
    ? urlaubZuEntscheiden(d.antraege ?? [], u.ich, d.entscheidenAndere).filter((v) => v.status === 'Beantragt')
    : [];
  if (antraege.length) {
    const erster = [...antraege].sort((a, b) => a.von.localeCompare(b.von))[0];
    themen.push(wenn(ZIEL.urlaubsantraege, {
      key: 'urlaub', wann: 'heute',
      titel: anzahl(antraege.length, 'Urlaubsantrag', 'Urlaubsanträge'),
      detail: `frühester: ${erster.userName}, ${tagKurz(erster.von)}`,
      schritt: 'Entscheiden',
    }));
  }
  const bald = u.urlaubEntscheiden ? d.baldVerjaehrt ?? [] : [];
  if (bald.length) {
    const ungelesen = bald.filter((b) => !b.gelesen).length;
    themen.push(wenn(ZIEL.urlaubVerjaehrt, {
      key: 'urlaub-verjaehrt', wann: 'woche',
      titel: `Urlaub von ${anzahl(new Set(bald.map((b) => b.name)).size, 'Person', 'Personen')} verjährt bald`,
      detail: `${aufzaehlen(bald.map((b) => b.name))}, ab ${datumAT(bald[0].verjaehrtAm)}${ungelesen ? ` · ${ungelesen === 1 ? 'ein Hinweis' : `${ungelesen} Hinweise`} nicht gelesen` : ''}`,
      schritt: 'Ansehen',
    }));
  }
  const frei = u.freistellungBestaetigen
    ? sonderurlaubZuBestaetigen(d.freistellungen ?? [], u.ich, d.entscheidenAndere).filter((f) => f.status === 'Beantragt')
    : [];
  if (frei.length) {
    const erster = [...frei].sort((a, b) => a.von.localeCompare(b.von))[0];
    themen.push(wenn(u.sonderurlaubZiel ?? ZIEL.urlaubsantraege, {
      key: 'sonderurlaub', wann: 'heute',
      titel: anzahl(frei.length, 'Antrag auf Sonderurlaub', 'Anträge auf Sonderurlaub'),
      detail: `frühester: ${erster.userName}, ${tagKurz(erster.von)}`,
      schritt: 'Bestätigen',
    }));
  }
  // Korrekturanträge (M06c) wie der Sonderurlaub: jemand wartet auf das Büro.
  const korrektur = korrekturThema(d.korrekturen ?? []);
  if (korrektur) {
    themen.push(wenn(korrektur.to, {
      key: 'korrektur', wann: 'heute',
      titel: korrektur.titel,
      detail: korrektur.detail,
      schritt: 'Prüfen',
    }));
  }
  if (lagerHier) {
    const lief = lieferungenHeute(orders, d.lagerPosten ?? [], h);
    if (lief.length) {
      // Mit Material fürs Lager in den Einkauf — der Filter „Lieferung heute“ zeigt nur Anforderungen.
      themen.push(wenn(lieferungsZiel(lief).to, {
        key: 'lieferung-heute', wann: 'heute',
        titel: `${anzahl(lief.length, 'Lieferung', 'Lieferungen')} erwartet`,
        detail: lief[0].titel,
        status: { text: 'heute', ton: 'info' },
      }));
    }
  }

  /*
    MATERIAL FEHLT (M04b, E13): heute, wenn ein Einsatz von heute betroffen
    ist, sonst diese Woche — in die Tagesplanung des ersten Tages.
  */
  const fehlt = [...(d.materialFehlt ?? [])].sort((a, b) => a.datum.localeCompare(b.datum));
  if (fehlt.length) {
    const titel = titelVon(d);
    themen.push(wenn(fehlt.length === 1 ? ZIEL.tag(fehlt[0].datum) : ZIEL.woche, {
      key: 'material-fehlt', wann: fehlt[0].datum === h ? 'heute' : 'woche',
      titel: `Material fehlt für ${anzahl(fehlt.length, 'Einsatz', 'Einsätze')}`,
      detail: `${titel(fehlt[0].projectNumber)}, ${tagKurz(fehlt[0].datum)}`,
      schritt: 'Prüfen',
    }));
  }

  // ── Diese Woche
  const budget = (d.budget ?? []).filter((b) => b.pct >= BUDGET_AB_PROZENT);
  if (budget.length) {
    const ueber = budget.filter((b) => b.pct > 100).length;
    themen.push(wenn(ZIEL.baustellen('budget'), {
      key: 'budget', wann: 'woche',
      titel: `${anzahl(budget.length, 'Baustelle', 'Baustellen')} am Budgetlimit`,
      detail: [ueber ? `${ueber} über Budget` : '', budget.length - ueber ? `${budget.length - ueber} ab 90 %` : ''].filter(Boolean).join(', '),
      schritt: 'Prüfen',
    }));
  }
  /*
    NICHT VERRECHNET (E22): alle Scheine und alle Regiestunden, je als ein
    Thema — mit Achtung-Punkt, sobald etwas über vier Wochen alt ist, sonst
    ruhig. Die Zahl stand bis dahin zusätzlich im Stand; sie ist Arbeit.
  */
  for (const z of [
    d.unverrechnet ? scheineZeile(d.unverrechnet) : null,
    d.offeneStunden ? stundenZeile(d.offeneStunden, AUFFAELLIG_AB_TAGEN) : null,
    d.ohneBuchung ? ohneBuchungZeile(d.ohneBuchung) : null,
  ]) {
    if (z?.to) themen.push(wenn(z.to, { key: z.key, wann: 'woche', titel: z.titel, detail: z.detail, status: z.status, schritt: z.schritt }));
  }
  if ((d.ohneEinsatz ?? []).length) {
    themen.push(wenn(ZIEL.baustellen('ohne-einsatz'), {
      key: 'ohne-einsatz', wann: 'woche',
      titel: `${anzahl(d.ohneEinsatz!.length, 'Baustelle', 'Baustellen')} ohne Einsatz`,
      detail: 'in den nächsten 14 Tagen',
      schritt: 'Einplanen',
    }));
  }
  // Die eigenen Tage stehen schon im Thema „ohne eigene Buchung“ (Paket 1).
  const luecken = (d.team ?? []).filter((t) => t.fehlendeTage > 0 && t.uid !== u.ich);
  if (luecken.length) {
    themen.push(wenn(ZIEL.luecken(lueckenMonat(luecken)), {
      key: 'luecken', wann: 'woche',
      titel: `${anzahl(luecken.length, 'Person', 'Personen')} mit Tagen ohne Buchung`,
      detail: [...luecken].sort((a, b) => b.fehlendeTage - a.fehlendeTage).slice(0, 2).map((t) => `${t.name} (${t.fehlendeTage})`).join(', '),
      schritt: 'Nachfragen',
    }));
  }
  const wBald = wOhne ? wOhne.anzahl - wOhne.ueberfaellig : 0;
  if (wBald > 0) {
    themen.push(wenn(ZIEL.wartungenOhneBaustelle, {
      key: 'wartung-bald', wann: 'woche',
      titel: `${anzahl(wBald, 'Wartung', 'Wartungen')} demnächst fällig`,
      detail: 'noch ohne Baustelle',
      schritt: 'Einplanen',
    }));
  }
  const ohneLeitung = (d.projekte ?? []).filter((p) => p.status === 'Aktiv' && !(p.projectManagers?.length));
  if (ohneLeitung.length) {
    themen.push(wenn(ZIEL.baustellen('ohne-leitung'), {
      key: 'ohne-leitung', wann: 'woche',
      titel: `${anzahl(ohneLeitung.length, 'Baustelle', 'Baustellen')} ohne Projektleiter`,
      detail: baustellenTitel(ohneLeitung[0]),
      schritt: 'Zuteilen',
    }));
  }
  if (lagerHier) {
    const offen = orders.filter((o) => o.transactionType !== 'return' && o.status === 'Offen');
    if (offen.length) {
      themen.push(wenn(ZIEL.anforderungen('offen'), {
        key: 'anf-offen', wann: 'woche',
        titel: `${anzahl(offen.length, 'Anforderung', 'Anforderungen')} offen`,
        detail: 'Lager',
        schritt: 'Bearbeiten',
      }));
    }
    const alt = orders.filter((o) => o.transactionType !== 'return' && istAbholbereitAlt(o, u.jetzt));
    if (alt.length) {
      themen.push(wenn(ZIEL.anforderungen('abholbereit-alt'), {
        key: 'abholbereit', wann: 'woche',
        titel: `${anzahl(alt.length, 'Anforderung', 'Anforderungen')} seit über 3 Tagen abholbereit`,
        detail: alt[0].userName ?? '',
        schritt: 'Erinnern',
      }));
    }
    if (d.knapp && d.knapp.anzahl > 0) {
      themen.push(wenn(ZIEL.lagerKnapp, {
        key: 'knapp', wann: 'woche',
        titel: `${anzahl(d.knapp.anzahl, 'Artikel', 'Artikel')} unter Mindestmenge`,
        detail: d.knapp.ersterNachName ?? '',
        schritt: 'Nachbestellen',
      }));
    }
    if (d.vorgezaehlt?.length) {
      themen.push(wenn(ZIEL.inventur, {
        key: 'zaehlung', wann: 'woche',
        titel: `${anzahl(d.vorgezaehlt.length, 'Fahrzeug', 'Fahrzeuge')} vorgezählt`,
        detail: d.vorgezaehlt[0].ortName,
        schritt: 'Prüfen und buchen',
      }));
    }
  }
  if (d.kontenFehlen) {
    themen.push(wenn(ZIEL.einstellungen('konten'), {
      key: 'konten', wann: 'woche',
      titel: 'Kontenrahmen nicht eingerichtet',
      detail: 'Einstellungen · Konten',
      schritt: 'Einrichten',
    }));
  }
  const lehrzeit = d.lehrzeitEnden ?? [];
  if (lehrzeit.length) {
    const erste = lehrzeit[0];
    const vorbei = erste.ende < h;
    themen.push(wenn(lehrzeit.length === 1 ? ZIEL.benutzer(erste.uid) : ZIEL.benutzerverwaltung, {
      key: 'lehrzeit', wann: vorbei ? 'ueberfaellig' : 'woche',
      titel: lehrzeit.length === 1
        ? `Lehrzeit von ${erste.name} ${vorbei ? 'endete' : 'endet'} am ${tagKurz(erste.ende)}`
        : `${anzahl(lehrzeit.length, 'Lehrzeit endet', 'Lehrzeiten enden')}`,
      detail: lehrzeit.length === 1
        ? 'Einstufung ändern, sobald die Prüfung abgelegt ist'
        : lehrzeit.map((z) => `${z.name} ${tagKurz(z.ende)}`).join(', '),
      schritt: 'Ändern',
    }));
  }
  /*
    DER SUPPORT WAR DA, OHNE GEFRAGT ZU HABEN (S-4). Solange der Notzugang
    offen ist, steht ohnehin das Band über der App; die Zeile bleibt darüber
    hinaus, bis jemand aus der Leitung sie auf der Seite zur Kenntnis nimmt.
    Nicht abwählbar — deshalb fehlt sie in `THEMEN` (einrichtung.ts).
  */
  const notzugaenge = d.notzugaenge ?? [];
  if (notzugaenge.length) {
    const n = notzugaenge.find((x) => x.offen) ?? notzugaenge[0];
    themen.push(wenn(ZIEL.einstellungen('support'), {
      key: 'notzugang', wann: 'heute',
      titel: n.offen ? 'Der Senklot-Support hat einen Notzugang geöffnet'
        : anzahl(notzugaenge.length, 'Notzugang des Senklot-Supports', 'Notzugänge des Senklot-Supports'),
      detail: notzugangDetail(n),
      schritt: 'Ansehen',
    }));
  }
  /*
    PASSWORT VERGESSEN, MIT BENUTZERNAME (V14): jemand kann sich nicht
    anmelden und wartet. Unter „Heute“ und gelb — erledigt ist es mit einem
    neuen Startpasswort in der Akte (oder dort verworfen).
  */
  const bitten = d.passwortBitten ?? [];
  if (bitten.length) {
    const erste = bitten[0];
    themen.push(wenn(bitten.length === 1 ? ZIEL.benutzer(erste.uid) : ZIEL.benutzerverwaltung, {
      key: 'passwort-anfragen', wann: 'heute',
      titel: bitten.length === 1
        ? `${erste.name} bittet um ein neues Passwort`
        : `${bitten.length} bitten um ein neues Passwort`,
      detail: bitten.length === 1
        ? `${seitText(erste.seit, h)} · in der Akte ein Startpasswort vergeben`
        : aufzaehlen(bitten.map((b) => b.name)),
      schritt: 'Vergeben',
    }));
  }
  if (d.einzigeLeitungOhneMail) {
    themen.push(wenn(ZIEL.benutzerverwaltung, {
      key: 'leitung-mail', wann: 'woche',
      titel: 'Nur ein Leitungskonto, ohne E-Mail',
      detail: 'Passwort vergessen geht dann nur über den Support — zweites anlegen oder auf E-Mail umstellen',
      schritt: 'Konto anlegen',
    }));
  }
  /*
    EINMAL GEMELDET (Runde 7, 6.1): beim Update wurde der abgewählte Haken
    „Im Firmenbuch eingetragen“ bei einer GmbH, AG, KG … zurückgesetzt. Die
    Zeile bleibt, bis die Geschäftsführung es in den Firmendaten zur
    Kenntnis nimmt.
  */
  if (d.firmenbuchKorrigiertAm) {
    themen.push(wenn(ZIEL.einstellungen('firma'), {
      key: 'firmenbuch-haken', wann: 'woche',
      titel: '„Im Firmenbuch eingetragen“ wieder gesetzt',
      detail: 'war abgewählt — bei dieser Rechtsform ist der Betrieb immer eingetragen',
      schritt: 'Ansehen',
    }));
  }
  /*
    DER PAPIERKORB (M01d): nur mit Frist und nur, wenn etwas darüber liegt.
    Leise — es eilt nicht, gelöscht wird ohnehin nur auf Knopfdruck.
  */
  const papierkorb = d.papierkorbUeberFrist;
  if (papierkorb && papierkorb.anzahl > 0) {
    themen.push(wenn(ZIEL.einstellungen('papierkorb'), {
      key: 'papierkorb', wann: 'woche',
      titel: `${anzahl(papierkorb.anzahl, 'Entwurf liegt', 'Entwürfe liegen')} länger als ${papierkorb.tage} Tage im Papierkorb`,
      detail: 'Einstellungen · Papierkorb',
      schritt: 'Leeren',
    }));
  }
  if (firmaFehlt.length && !firmaSperrt) {
    themen.push(wenn(ZIEL.einstellungen('firma'), {
      key: 'firma', wann: 'woche',
      titel: 'Firmendaten für Rechnungen unvollständig',
      detail: `fehlt: ${firmaFehlt.join(', ')}`,
      schritt: 'Ergänzen',
    }));
  }

  // Auch die Leitung kann unter 18 sein (etwa ein Administrator in der Lehre) — ein leises Thema.
  const jugend = (d.eigeneGrenzfaelle ?? []).filter((f) => f.jugendlich);
  if (jugend.length) {
    themen.push(wenn(ZIEL.zeit, {
      key: 'jugendschutz', wann: 'woche',
      titel: `${anzahl(jugend.length, 'Überschreitung', 'Überschreitungen')} der Grenzen für Jugendliche`,
      detail: 'eigene Zeiten, laufender und letzter Monat',
      status: { text: 'über der Grenze', ton: 'leise' },
    }));
  }

  // Ausgeblendete Themen (E68) in eigene Abschnitte — nach derselben Dringlichkeit, auf Wunsch sichtbar.
  const aus = (t: Thema | null | false) => !!t && !!u.aus?.has(t.key);
  const abschnitte = themenAbschnitte(themen.filter((t) => !aus(t)));
  const ausgeblendet = themenAbschnitte(themen.filter(aus));
  const kennzahlen = [...geldKennzahlen(d, u, false), ...baustellenKennzahlen(d, u, false)];
  return { abschnitte, ausgeblendet, zaehlwort: abschnitte.reduce((s, a) => s + a.anzahl, 0) === 1 ? 'Thema' : 'Themen', kennzahlen, heute: leitungHeute(d, u) };
}
