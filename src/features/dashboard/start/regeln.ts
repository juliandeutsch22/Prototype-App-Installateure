import type { AppUser, EinkaufPosten, Freistellung, Invoice, MaterialOrder, Project, Vacation } from '@/types';
import { ART_NAME } from '@shared/freistellungGrund';
import { lehrzeitEnde } from '@/lib/einstufung';
import { canEditTime, darfUrlaubEntscheiden, isTopLevel } from '@/lib/permissions';
import type { Zeitkorrektur } from '@/lib/db/zeitkorrekturen';
import { istBenutzerkonto } from '@shared/benutzername';
import type { OffenerNachtrag } from '@/features/worksheets/zeitNachtrag';
import { grenzText, type Grenzfall } from '@/features/accounting/arbeitszeitGrenzen';
import { ruecklaesseBald, RUECKLASS_VORLAUF_TAGE, type ForderungsStand } from '@shared/forderungen';
import { mahnbar, offenerRuecklass, ruecklassFaelligAm } from '@/features/invoices/zahlstand';
import { beurteile } from '@/features/maintenance/wartungsplan';
import { euro } from '@/lib/betrag';
import { datumAT, tagVorlesen } from '@/lib/datum';
import { menge } from '@/lib/menge';
import { fmtDauer, fmtStunden, tageWort, tageWortDativ } from '@/lib/time';
import { baustellenTitel } from '@/lib/baustellenTitel';
import type { BaldVerjaehrt } from '@/features/vacations/urlaubHinweise';
import { abschnitt, JE_ABSCHNITT, type Abschnitt, type Zeile } from './abschnitte';
import { istAbholbereitAlt, istLieferungHeute, istLieferungUeberfaellig } from '@/features/orders/anforderungStand';
import { BUDGET_AB_PROZENT, endeVorbei, ohneProjektleiter, type BudgetZeile } from '@/features/projects/baustellenLage';

export { BUDGET_AB_PROZENT, type BudgetZeile };
export { ohneEinsatzListe, OHNE_EINSATZ_TAGE } from '@/features/projects/baustellenLage';

export { istAbholbereitAlt, istLieferungUeberfaellig };
import { ZIEL } from './ziele';
import type { AngeboteOffenStand, OffenerWiderruf, UeberLinkAngenommen } from '@/lib/db/angebotLinks';
import type { RueckgabeNachRechnung } from '@/lib/db/invoices';
import type { WartungErledigtVorschlag, WartungenStand } from '@/lib/db/wartungen';
import type { VerbrauchOffenStand } from '@/lib/db/workSheets';
import type { Zaehlliste } from '@/lib/db/inventur';
import type { NotzugangMeldung } from '@/lib/db/support';
import type { OffeneEingaenge } from './laden';

/**
 * WAS AUF DER STARTSEITE STEHT — je Abschnitt eine reine Funktion
 * (Nachtest 01.10.2026, Paket B, Skizzen `docs/design/startseite-skizzen`).
 *
 * Eingabe sind die geladenen Daten, Ausgabe die Zeilen. Sortiert wird nach
 * Dringlichkeit: Überfälliges vor Heutigem vor dieser Woche; innerhalb eines
 * Abschnitts das Älteste zuerst. Rot nur für Überfälliges.
 */

const TAG_MS = 86_400_000;

/** '2026-09-24' → '24.09.' */
export function tagKurz(iso: string): string {
  return datumAT(iso).slice(0, 6);
}

/** Millisekunden → '24.09.' in Wiener Zeit. */
function tagKurzMs(ms: number): string {
  return tagKurz(iso(ms));
}

/** Ganze Tage zwischen zwei ISO-Tagen (b − a). */
export function tageZwischen(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / TAG_MS);
}

function iso(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date(ms));
}

/** „4 Stk Kugelhahn“ — Zahl und Einheit, kein Malzeichen (D3-B4). Ältere Anforderungen kennen keine Einheit. */
const mengeText = (o: Pick<MaterialOrder, 'quantity' | 'materialName' | 'einheit'>) =>
  `${menge(o.quantity, o.einheit)} ${o.materialName}`;

/**
 * „Erna (Krank), Max abwesend“ — der Grund in Klammern wie in der Planung
 * (`fehlenText`). Klein angehängt stand da „Max urlaub“.
 */
const fehlendeText = (fehlen: { name: string; grund: string | null }[]) =>
  fehlen.map((f) => (f.grund ? `${f.name} (${f.grund})` : `${f.name} abwesend`)).join(', ');

const nurEchte = (o: MaterialOrder) => o.transactionType !== 'return';

// ─────────────────────────────────────────────────────────────── Monteur ──

/** Tage ohne Buchung — das Älteste zuerst; „laut Plan“, wenn eingeteilt war. */
export function tageOhneBuchung(tage: string[], planNachTag: Map<string, string> = new Map()): Abschnitt | null {
  const zeilen: Zeile[] = [...tage].sort().map((t) => ({
    key: `tag-${t}`,
    titel: tagVorlesen(t),
    detail: planNachTag.get(t) ? `laut Plan ${planNachTag.get(t)}` : undefined,
    schritt: 'Nachtragen',
    to: ZIEL.zeitTag(t),
  }));
  return abschnitt('tage', 'Tage ohne Buchung', zeilen, ZIEL.zeitFehlend);
}

/**
 * DIE EIGENEN ÜBERSCHREITUNGEN EINES JUGENDLICHEN (Runde 3, M2) — laufender
 * und letzter Monat, das Jüngste zuerst. Leise: zu tun hat der Lehrling
 * nichts, er soll es aber wissen und dem Büro sagen können, wenn eine Zeit
 * nicht stimmt. Das Büro sieht dieselben Fälle in der Mitarbeiterübersicht.
 */
export function jugendschutzEigen(faelle: Grenzfall[]): Abschnitt | null {
  const zeilen: Zeile[] = [...faelle]
    .filter((f) => f.jugendlich)
    .sort((a, b) => b.bezug.localeCompare(a.bezug))
    .map((f) => {
      const { titel, gesetz } = grenzText(f);
      return {
        key: `kjbg-${f.art}-${f.bezug}`,
        titel,
        detail: gesetz,
        status: { text: 'über der Grenze', ton: 'leise' },
        to: ZIEL.zeit,
      };
    });
  return abschnitt('jugendschutz', 'Grenzen für Jugendliche', zeilen, ZIEL.zeit);
}

export function scheinOhneZeit(nachtraege: OffenerNachtrag[]): Abschnitt | null {
  const zeilen: Zeile[] = [...nachtraege]
    .sort((a, b) => a.schein.datum.localeCompare(b.schein.datum))
    .map((n) => ({
      key: `nachtrag-${n.schein.id}`,
      titel: n.schein.customerName || `Baustelle ${n.schein.projectNumber}`,
      detail: `Schein vom ${datumAT(n.schein.datum)}`,
      schritt: 'Zeit buchen',
      to: ZIEL.zeit,
    }));
  return abschnitt('nachtrag', 'Schein wartet auf Zeitbuchung', zeilen, ZIEL.zeit);
}

/**
 * VERBRAUCH AM SCHEIN OFFEN (M-6): Lagerartikel auf dem eigenen Schein, die
 * niemand ausgegeben hat — das Fenster des Scheins fragt, woher sie kamen.
 * Die ältesten zuerst; die Zahl gilt über alle, die Zeilen sind die ersten.
 */
export function verbrauchOffenAbschnitt(stand: VerbrauchOffenStand | undefined): Abschnitt | null {
  if (!stand || stand.anzahl === 0) return null;
  return {
    key: 'verbrauch',
    titel: 'Verbrauch am Schein offen',
    anzahl: stand.anzahl,
    zeilen: stand.seite.slice(0, JE_ABSCHNITT).map((s) => ({
      key: `verbrauch-${s.id}`,
      titel: s.kunde || `Baustelle ${s.baustelle}`,
      detail: `Schein vom ${datumAT(s.datum)}`,
      schritt: 'Klären',
      to: ZIEL.schein(s.id),
    })),
    weiter: stand.anzahl > JE_ABSCHNITT ? { to: ZIEL.scheine('verbrauch-offen') } : undefined,
  };
}

export function abholbereitEigen(orders: MaterialOrder[]): Abschnitt | null {
  const zeilen: Zeile[] = orders
    .filter((o) => nurEchte(o) && o.status === 'Abholbereit')
    .sort((a, b) => (a.abholbereitSeit ?? 0) - (b.abholbereitSeit ?? 0))
    .map((o) => {
      /*
        NUR DER ZEITSTEMPEL DER DATENBANK (Runde 6, Hinweis 7). Ohne ihn stand
        hier die letzte Änderung — bei einer frisch angelegten Anforderung der
        Tag des Anforderns, und „seit 28.09.“ las sich wie „abholbereit seit“.
      */
      const seit = o.abholbereitSeit;
      return {
        key: `abh-${o.id}`,
        titel: mengeText(o),
        detail: ['Lager', o.projectNumber].filter(Boolean).join(' · '),
        status: { text: seit ? `seit ${tagKurzMs(seit)}` : 'abholbereit', ton: 'ok' },
        to: ZIEL.meineAbholbereit,
      };
    });
  return abschnitt('abholbereit', 'Material abholbereit', zeilen, ZIEL.meineAbholbereit);
}

// ───────────────────────────────────────────────────────────── Verwaltung ──

/** Eil zuerst, dann die älteste — wie die Liste unter Anforderungen. */
export function eilZuerst(a: MaterialOrder, b: MaterialOrder): number {
  return Number(!!b.isUrgent) - Number(!!a.isUrgent) || (a.createdAt ?? 0) - (b.createdAt ?? 0);
}

export function offeneAnforderungen(orders: MaterialOrder[], heute: string): Abschnitt | null {
  const zeilen: Zeile[] = orders
    .filter((o) => nurEchte(o) && o.status === 'Offen')
    .sort(eilZuerst)
    .map((o) => ({
      key: `offen-${o.id}`,
      titel: mengeText(o),
      detail: [o.userName, o.projectNumber].filter(Boolean).join(' · '),
      status: o.isUrgent
        ? { text: 'Eil', ton: 'warn' }
        : { text: o.createdAt && iso(o.createdAt) === heute ? 'heute' : o.createdAt ? `seit ${tagKurzMs(o.createdAt)}` : 'offen', ton: 'leise' },
      schritt: 'Bearbeiten',
      to: ZIEL.anforderungen('offen'),
    }));
  return abschnitt('anf-offen', 'Offene Anforderungen', zeilen, ZIEL.anforderungen('offen'));
}

export function bestelltUeberfaellig(orders: MaterialOrder[], heute: string): Abschnitt | null {
  const zeilen: Zeile[] = orders
    .filter((o) => nurEchte(o) && istLieferungUeberfaellig(o, heute))
    .sort((a, b) => (a.liefertermin ?? '').localeCompare(b.liefertermin ?? ''))
    .map((o) => ({
      key: `best-${o.id}`,
      titel: mengeText(o),
      detail: [o.projectNumber, `Liefertermin ${tagKurz(o.liefertermin!)}`].filter(Boolean).join(' · '),
      status: { text: tageWort(tageZwischen(o.liefertermin!, heute)), ton: 'fehl' },
      schritt: 'Nachfragen',
      to: ZIEL.anforderungen('bestellt-ueberfaellig'),
    }));
  return abschnitt('anf-bestellt', 'Bestellt und überfällig', zeilen, ZIEL.anforderungen('bestellt-ueberfaellig'));
}

export function abholbereitAlt(orders: MaterialOrder[], jetzt: number): Abschnitt | null {
  const zeilen: Zeile[] = orders
    .filter((o) => nurEchte(o) && istAbholbereitAlt(o, jetzt))
    .sort((a, b) => (a.abholbereitSeit ?? 0) - (b.abholbereitSeit ?? 0))
    .map((o) => ({
      key: `alt-${o.id}`,
      titel: mengeText(o),
      detail: [o.userName, o.projectNumber].filter(Boolean).join(' · '),
      status: { text: `seit ${tagKurzMs(o.abholbereitSeit!)}`, ton: 'warn' },
      schritt: 'Erinnern',
      to: ZIEL.anforderungen('abholbereit-alt'),
    }));
  return abschnitt('anf-alt', 'Seit über 3 Tagen abholbereit', zeilen, ZIEL.anforderungen('abholbereit-alt'));
}

export interface KnapperArtikel {
  id: string;
  name: string;
  unit?: string;
  frei: number;
  mindestmenge?: number | null;
}

/**
 * Die knappen Lagerartikel der Startseite (Durchsicht 15.11.2026, Budget B3):
 * die Zahl über alle und nur die, die gezeigt werden — die dringendsten
 * (nach dem Freien) und der erste nach dem Namen für den Wochenhinweis.
 * Vorher kam jeder knappe Artikel (gewachsener Bestand: 192), um drei zu
 * zeigen.
 */
export interface KnappStand {
  anzahl: number;
  /** Die dringendsten, nach dem Freien und dem Namen — höchstens ein Abschnitt voll. */
  zeilen: KnapperArtikel[];
  /** Der erste nach dem Namen (wie bisher im Wochenhinweis). */
  ersterNachName: string | null;
}

export function unterMindestmenge(stand: KnappStand): Abschnitt | null {
  if (stand.anzahl === 0) return null;
  const zeilen: Zeile[] = [...stand.zeilen]
    .sort((a, b) => a.frei - b.frei || a.name.localeCompare(b.name, 'de'))
    .slice(0, JE_ABSCHNITT)
    .map((m) => ({
      key: `knapp-${m.id}`,
      titel: m.name,
      detail: [
        /*
          Unter null ist mehr zugesagt als da ist (Reservierungen über dem
          Bestand). „-1 Stk frei“ stand so auf der Startseite (Runde 3, G3);
          gemeint ist, dass eines fehlt.
        */
        m.frei < 0
          ? `${fmtStunden(-m.frei)}${m.unit ? ` ${m.unit}` : ''} fehlt`
          : `${fmtStunden(m.frei)}${m.unit ? ` ${m.unit}` : ''} frei`,
        m.mindestmenge != null ? `Mindestmenge ${fmtStunden(m.mindestmenge)}` : '',
      ].filter(Boolean).join(' · '),
      status: m.frei <= 0 ? { text: 'leer', ton: 'fehl' } : { text: 'knapp', ton: 'warn' },
      to: ZIEL.lagerKnapp,
    }));
  // Wie `abschnitt`: die Zahl über alle, „und N weitere →“ auf die gefilterte Lagerliste.
  return {
    key: 'knapp',
    titel: 'Unter Mindestmenge',
    anzahl: stand.anzahl,
    zeilen,
    weiter: stand.anzahl > zeilen.length ? { to: ZIEL.lagerKnapp } : undefined,
  };
}

/** Vom Fahrer vorgezählte Fahrzeuge (E-B11): das Lager prüft und bucht — die älteste Abgabe zuerst. */
export function vorgezaehlteFahrzeuge(listen: readonly Zaehlliste[]): Abschnitt | null {
  return abschnitt('zaehlung', 'Vorgezählte Fahrzeuge', [...listen]
    .sort((a, b) => (a.vorgezaehltAm ?? 0) - (b.vorgezaehltAm ?? 0))
    .map((l) => ({
      key: `zaehlung-${l.id}`,
      titel: l.ortName,
      detail: `${l.gezaehlt} von ${l.artikel} gezählt`,
      status: { text: `seit ${tagKurzMs(l.vorgezaehltAm!)}`, ton: 'leise' },
      schritt: 'Prüfen und buchen',
      to: ZIEL.zaehlliste(l.id),
    })), ZIEL.inventur);
}

/** Bestellt, heute erwartet — Anforderungen und eigene Posten des Büros. */
export function lieferungenHeute(
  orders: MaterialOrder[],
  posten: EinkaufPosten[],
  heute: string,
): Zeile[] {
  const zeilen: Zeile[] = [];
  for (const o of orders) {
    if (!nurEchte(o) || !istLieferungHeute(o, heute)) continue;
    zeilen.push({
      key: `lief-a-${o.id}`,
      titel: mengeText(o),
      detail: [o.userName, o.projectNumber].filter(Boolean).join(' · '),
      status: { text: 'heute', ton: 'info' },
      to: ZIEL.anforderungen('lieferung-heute'),
    });
  }
  for (const p of posten) {
    if (!p.bestelltAm || p.geliefertAm || p.liefertermin !== heute) continue;
    zeilen.push({
      key: `lief-p-${p.id}`,
      titel: `${menge(p.menge, p.einheit)} ${p.materialName}`,
      detail: 'fürs Lager',
      status: { text: 'heute', ton: 'info' },
      /*
        Material fürs Lager ist keine Anforderung: der Filter „Lieferung
        heute“ unter „Laufend“ fände es nicht. Es steht im Reiter „Einkauf“
        unter „Bestellt — noch nicht da“.
      */
      to: ZIEL.einkauf,
    });
  }
  return zeilen;
}

// ──────────────────────────────────────────────────────────── Buchhaltung ──

export function mahnungenFaellig(mahnungen: ForderungsStand['mahnungen']): Abschnitt | null {
  const zeilen: Zeile[] = mahnungen.zeilen.map((z) => ({
    key: `mahn-${z.rechnung.id}`,
    titel: z.rechnung.customerName,
    detail: `${z.rechnung.invoiceNumber} · ${z.stufe}. Mahnung`,
    status: { text: tageWort(z.tageUeberfaellig), ton: 'fehl' },
    schritt: 'Mahnen',
    to: ZIEL.rechnung(z.rechnung.invoiceNumber),
  }));
  return abschnittMitZahl('mahnung', 'Mahnungen fällig', zeilen, mahnungen.anzahl, ZIEL.rechnungenSicht('mahnung-faellig'));
}

/**
 * Überfällig, aber (noch) nicht zu mahnen — sonst stünde dieselbe Rechnung
 * zweimal da. Ausgewählt und geordnet nach den Regeln in
 * `shared/forderungen.ts` (`forderungsStand`); hier nur die Zeilen.
 */
export function ueberfaelligNichtMahnbar(
  ueber: ForderungsStand['ueberfaelligNichtMahnbar'],
  heute: string,
): Abschnitt | null {
  const zeilen: Zeile[] = ueber.zeilen.map(({ rechnung: r, ausgereizt }) => {
    const m = mahnbar(r, heute);
    return {
      key: `ueber-${r.id}`,
      titel: r.customerName,
      detail: ausgereizt
        ? `${r.invoiceNumber} · 3. Mahnung heraus — Inkasso prüfen`
        : `${r.invoiceNumber} · ${euro(m.rest)}`,
      status: { text: m.faellig ? tageWort(tageZwischen(m.faellig, heute)) : 'überfällig', ton: 'fehl' as const },
      to: ZIEL.rechnung(r.invoiceNumber),
    };
  });
  return abschnittMitZahl('ueberfaellig', 'Überfällig, noch nicht mahnbar', zeilen, ueber.anzahl, ZIEL.rechnungenUeberfaellig);
}

export { RUECKLASS_VORLAUF_TAGE, ruecklaesseBald };

/**
 * DER RÜCKLASS, BEVOR ER FÄLLIG WIRD (seit 05.10.2026). Ohne Erinnerung
 * merkt ihn niemand an, und drei Prozent jeder Baustelle bleiben beim Kunden
 * liegen. Ab der Fälligkeit steht er unter „überfällig“ und im Mahnlauf —
 * hier nur davor, damit dieselbe Rechnung nicht zweimal dasteht.
 */
export function ruecklassWirdFaellig(bald: ForderungsStand['ruecklassBald']): Abschnitt | null {
  const zeilen: Zeile[] = bald.zeilen.map((r) => ({
    key: `ruecklass-${r.id}`,
    titel: r.customerName,
    detail: `${r.invoiceNumber} · ${r.ruecklassArt === 'deckung' ? 'Deckungsrücklass' : 'Haftrücklass'} ${euro(offenerRuecklass(r))}`,
    status: { text: `fällig ${tagKurz(ruecklassFaelligAm(r)!)}`, ton: 'warn' },
    to: ZIEL.rechnung(r.invoiceNumber),
  }));
  return abschnittMitZahl('ruecklass', 'Rücklass wird fällig', zeilen, bald.anzahl, ZIEL.rechnungen);
}

/** So viele Tage vor dem Ende einer Bankgarantie erinnert die Startseite. */
export const GARANTIE_VORLAUF_TAGE = 30;
/** So viele Tage nach dem Ende steht noch „Urkunde zurückfordern“. */
export const GARANTIE_NACHLAUF_TAGE = 30;

/** Ein ISO-Tag, um `n` Tage verschoben. */
export function tageVerschoben(isoTag: string, n: number): string {
  const d = new Date(`${isoTag}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Was die Startseite von einer Rechnung mit Bankgarantie liest. */
export type GarantieZeile = Pick<
  Invoice,
  'invoiceNumber' | 'customerName' | 'paymentStatus' | 'ruecklassGarantieAm' | 'ruecklassGarantieBank' | 'ruecklassGarantieNr' | 'ruecklassGarantieBis'
> & { id: string };

/**
 * Die Bankgarantien, die in 30 Tagen enden oder vor höchstens 30 Tagen
 * geendet haben — das Älteste zuerst. Nur abgelöste (mit Tag der Ablöse),
 * nicht stornierte Rechnungen.
 */
export function garantienBald(garantien: GarantieZeile[], heute: string): GarantieZeile[] {
  const von = tageVerschoben(heute, -GARANTIE_NACHLAUF_TAGE);
  const bis = tageVerschoben(heute, GARANTIE_VORLAUF_TAGE);
  return garantien
    .filter((g) => g.paymentStatus !== 'Storniert' && !!g.ruecklassGarantieAm && !!g.ruecklassGarantieBis)
    .filter((g) => g.ruecklassGarantieBis! >= von && g.ruecklassGarantieBis! <= bis)
    .sort((a, b) => a.ruecklassGarantieBis!.localeCompare(b.ruecklassGarantieBis!));
}

/**
 * DIE BANKGARANTIE, BEVOR UND NACHDEM SIE ENDET (seit 10.10.2026). Endet sie,
 * gehört die Urkunde zurück — sonst verrechnet die Bank weiter ihre
 * Avalprovision, und eine Garantie, die niemand zurückfordert, bleibt in
 * den Büchern des Kunden stehen.
 */
export function garantieEndet(garantien: GarantieZeile[], heute: string): Abschnitt | null {
  const zeilen: Zeile[] = garantienBald(garantien, heute).map((g) => {
    const bis = g.ruecklassGarantieBis!;
    const vorbei = bis < heute;
    return {
      key: `garantie-${g.id}`,
      titel: g.customerName,
      detail: [g.invoiceNumber, 'Bankgarantie', g.ruecklassGarantieBank, g.ruecklassGarantieNr].filter(Boolean).join(' · '),
      status: vorbei
        ? { text: `seit ${tagKurz(bis)} — Urkunde zurückfordern`, ton: 'warn' }
        : { text: `endet ${tagKurz(bis)}`, ton: 'warn' },
      to: ZIEL.rechnung(g.invoiceNumber),
    };
  });
  return abschnitt('garantie', 'Bankgarantie endet', zeilen, ZIEL.rechnungen);
}

/**
 * SCHON VERRECHNET UND ZURÜCKGEGEBEN (G-10, Paket 24): der Kunde hat für die
 * Ware eine Rechnung, das Lager hat sie wieder. Bis jemand vermerkt, wie es
 * geklärt wurde — bis dahin sagte es nur die Vorschau der nächsten Rechnung,
 * und nach der Schlussrechnung gibt es keine.
 */
export function rueckgabeNachRechnung(rueckgaben: RueckgabeNachRechnung[]): Abschnitt | null {
  const zeilen: Zeile[] = rueckgaben.map((r) => ({
    key: `rueckgabe-${r.id}`,
    titel: r.kunde,
    detail: `${r.rechnungNummer} · ${menge(r.menge, r.einheit)} ${r.artikel}`,
    status: { text: `zurück ${tagKurzMs(r.am)}`, ton: 'warn' },
    schritt: 'Gutschrift klären',
    to: ZIEL.rechnungOeffnen(r.rechnungNummer, r.rechnungId),
  }));
  return abschnitt('rueckgabe', 'Rückgabe nach Rechnung', zeilen, ZIEL.rechnungen);
}

/*
  NUR DIE ZAHL (L22, Messung gegen den gewachsenen Bestand): die Zeile nennt,
  wie viele Scheine offen sind und wie viele davon über vier Wochen. Bis
  dahin kam dafür jeder unverrechnete Schein in den Browser — bei 9.888
  Scheinen 20 Anfragen nacheinander und gut 8 s, bevor die Startseite stand.
  Die Datenbank zählt jetzt selbst (`scheine_unverrechnet_stand`).
*/
export interface UnverrechneteScheine {
  anzahl: number;
  /** Davon älter als `AUFFAELLIG_AB_TAGEN` (vier Wochen). */
  alt: number;
}

/**
 * ALLE NICHT VERRECHNETEN SCHEINE ALS EINE ZEILE (25.10.2026, E22).
 *
 * Vorher stand unter „Zu erledigen“ nur, was über vier Wochen alt ist — und
 * die Gesamtzahl als Kennzahl im Stand. Nicht verrechnet ist aber Arbeit,
 * kein Stand: jetzt steht hier alles, als EINE Zeile, damit die Liste nicht
 * mit jedem Einsatz wächst. Ist etwas über vier Wochen alt, trägt die Zeile
 * den Achtung-Punkt mit der Zahl; sonst steht sie ruhig. Die einzelnen
 * Scheine zeigt die Liste dahinter, älteste zuerst.
 */
export function scheineZeile({ anzahl, alt }: UnverrechneteScheine): Zeile | null {
  if (anzahl === 0) return null;
  return {
    key: 'scheine',
    titel: `${anzahl} ${anzahl === 1 ? 'Schein' : 'Scheine'} nicht verrechnet`,
    ...(alt ? { status: { text: `${alt} über 4 Wochen`, ton: 'warn' as const } } : { detail: 'alle jünger als 4 Wochen' }),
    schritt: 'Verrechnen',
    to: ZIEL.scheine('nicht-verrechnet'),
  };
}

/** Eine Regiebaustelle mit unverrechneten Stunden (23.10.2026). */
export interface OffeneStundenZeile {
  stunden: { projectNumber: string; kunde: string; minuten: number; aeltester: string };
  tage: number;
}

/**
 * DIE REGIEBAUSTELLEN MIT NICHT VERRECHNETEN STUNDEN ALS EINE ZEILE
 * (25.10.2026, E22) — wie bei den Scheinen alle, nicht nur die alten. Bei
 * einer Baustelle führt die Zeile direkt zu „Neue Rechnung“ mit ihr und nennt
 * Kunde, Stunden und den ältesten Tag; bei mehreren zu den Rechnungen.
 */
export function stundenZeile(alle: OffeneStundenZeile[], altAb: number): Zeile | null {
  if (alle.length === 0) return null;
  const alt = alle.filter((z) => z.tage >= altAb).length;
  const eine = alle.length === 1 ? alle[0].stunden : null;
  return {
    key: 'stunden',
    titel: `${alle.length} ${alle.length === 1 ? 'Baustelle' : 'Baustellen'} mit Stunden nicht verrechnet`,
    detail: eine
      // Std:Min wie überall bei Dauern (Runde 6, G11) — „42,5 Std“ stand nur auf der Startseite.
      ? `${eine.kunde || eine.projectNumber} · ${fmtDauer(eine.minuten)} seit ${datumAT(eine.aeltester)}`
      : alt ? undefined : 'alle jünger als 4 Wochen',
    status: alt ? { text: eine ? 'über 4 Wochen' : `${alt} über 4 Wochen`, ton: 'warn' } : undefined,
    schritt: 'Verrechnen',
    to: eine ? ZIEL.rechnungFuer(eine.projectNumber) : ZIEL.rechnungenUnverrechnet,
  };
}

/**
 * SCHEINE MIT STUNDEN OHNE BUCHUNG (P-9) — über alle unterschriebenen
 * Scheine ab zwei Tagen. Die Stunde steht beim Kunden unterschrieben und in
 * keiner Zeiterfassung; verrechnet wird sie nie. Wer es auf der Startseite
 * nicht sieht, müsste die Scheinliste von sich aus durchsehen.
 */
export function ohneBuchungZeile({ anzahl, minuten }: { anzahl: number; minuten: number }): Zeile | null {
  if (anzahl === 0) return null;
  return {
    key: 'ohne-buchung',
    titel: `${anzahl} ${anzahl === 1 ? 'Schein' : 'Scheine'} mit Stunden ohne Buchung`,
    // Ohne Minuten hängt nur die Baustelle falsch — aufgezeichnet ist die Zeit dann.
    detail: minuten > 0 ? `${fmtDauer(minuten)} in keiner Zeiterfassung` : 'auf einer anderen Baustelle gebucht',
    schritt: 'Prüfen',
    to: ZIEL.scheine('ohne-buchung'),
  };
}

export interface TeamLuecke {
  uid: string;
  name: string;
  fehlendeTage: number;
  /** Der älteste fehlende Tag — für den Monat der Mitarbeiterübersicht. */
  aeltesterTag?: string;
  zuletztGebucht?: string;
}

/** Der Monat (JJJJ-MM) mit dem ältesten fehlenden Tag im Team. */
export function lueckenMonat(team: TeamLuecke[]): string | undefined {
  return team.map((t) => t.aeltesterTag).filter((t): t is string => !!t).sort()[0]?.slice(0, 7);
}

export function stundenOhneBuchung(team: TeamLuecke[]): Abschnitt | null {
  const ziel = ZIEL.luecken(lueckenMonat(team));
  const zeilen: Zeile[] = team
    .filter((t) => t.fehlendeTage > 0)
    .sort((a, b) => b.fehlendeTage - a.fehlendeTage || a.name.localeCompare(b.name, 'de'))
    .map((t) => ({
      key: `luecke-${t.uid}`,
      titel: t.name,
      detail: t.zuletztGebucht ? `zuletzt gebucht ${datumAT(t.zuletztGebucht)}` : 'in den letzten Wochen nichts gebucht',
      status: { text: tageWort(t.fehlendeTage), ton: 'warn' },
      to: ZIEL.luecken(t.aeltesterTag?.slice(0, 7)),
    }));
  // „Stunden ohne Buchung“ heißt in der Scheinliste etwas anderes (Stunden
  // auf Scheinen, die nicht gebucht sind). Hier sind es Personen mit Tagen
  // ohne Buchung (Analyse 03.10.2026, Paket 1).
  return abschnitt('luecken', 'Personen mit Tagen ohne Buchung', zeilen, ziel);
}

/**
 * Der Basiszinssatz des laufenden Halbjahres fehlt — die Buchhaltung pflegt
 * ihn unter „Rechnungsvorgaben“ (Analyse 03.10.2026, Paket 2). Ohne ihn
 * rechnet keine Mahnung die gesetzlichen Verzugszinsen richtig.
 */
/**
 * DIE RECHNUNGSSPERRE FÜR DIE BUCHHALTUNG (Restpunkt aus Runde 5, M2): sie
 * schreibt die Rechnungen, ergänzen kann die Firmendaten nur die
 * Geschäftsführung. Ohne diese Zeile merkte sie die Sperre erst am Knopf.
 * Der Weg führt zu den Rechnungen, wo die Sperre samt Grund steht.
 */
export function rechnungGesperrt(sperrt: string[] | undefined): Abschnitt | null {
  if (!sperrt || sperrt.length === 0) return null;
  return abschnitt('firma', 'Keine Rechnung möglich', [{
    key: 'firma',
    titel: 'Firmendaten unvollständig',
    detail: `fehlt: ${sperrt.join(', ')} — die Geschäftsführung ergänzt sie in den Firmendaten`,
    status: { text: 'gesperrt', ton: 'fehl' },
    to: ZIEL.rechnungen,
  }]);
}

export function basiszinsFehlt(ab: string | null | undefined): Abschnitt | null {
  if (!ab) return null;
  const tag = datumAT(ab);
  return abschnitt('basiszins', 'Basiszinssatz', [{
    key: 'basiszins',
    titel: `Basiszinssatz ab ${tag} fehlt`,
    detail: 'Einstellungen · Rechnungsvorgaben',
    status: { text: `seit ${tag}`, ton: 'fehl' },
    schritt: 'Eintragen',
    to: ZIEL.einstellungen('rechnung'),
  }]);
}

export function urlaubsantraege(antraege: Vacation[]): Abschnitt | null {
  const zeilen: Zeile[] = antraege
    .filter((v) => v.status === 'Beantragt')
    .sort((a, b) => a.von.localeCompare(b.von))
    .map((v) => ({
      key: `urlaub-${v.id}`,
      titel: v.userName,
      detail: `${v.von === v.bis ? datumAT(v.von) : `${tagKurz(v.von)}–${datumAT(v.bis)}`} · ${tageWort(v.tage)}`,
      schritt: 'Entscheiden',
      to: ZIEL.urlaubsantraege,
    }));
  return abschnitt('urlaub', 'Urlaubsanträge', zeilen, ZIEL.urlaubsantraege);
}

/** URLAUB, DER BALD VERJÄHRT (Z-12): wer entscheidet, soll ihn noch unterbringen — und sehen, wer den Hinweis nicht gelesen hat. */
export function urlaubVerjaehrtBald(liste: readonly BaldVerjaehrt[]): Abschnitt | null {
  const zeilen: Zeile[] = liste.map((b) => ({
    key: `verjaehrt-${b.id}`,
    titel: b.name,
    detail: `${tageWort(b.offen)} aus ${b.urlaubsjahr}${b.gelesen ? '' : ' · Hinweis nicht gelesen'}`,
    status: { text: `bis ${datumAT(b.verjaehrtAm)}`, ton: 'leise' },
    to: ZIEL.urlaubVerjaehrt,
  }));
  return abschnitt('urlaub-verjaehrt', 'Urlaub, der bald verjährt', zeilen, ZIEL.urlaubVerjaehrt);
}

/**
 * OFFENER SONDERURLAUB (Plan 10.3) — für Büro und Spitze. Die Art steht da,
 * der Anlass nicht: die Startseite ist kein Ort für Familiendaten. Den
 * unbezahlten Urlaub sieht nur, wer darüber entscheidet.
 */
export function freistellungsantraege(
  antraege: Freistellung[],
  mitUnbezahlt: boolean,
  /** Ohne das Modul Urlaub die eigene Seite (A15, 24.10.2026). */
  ziel: string = ZIEL.urlaubsantraege,
): Abschnitt | null {
  const zeilen: Zeile[] = antraege
    .filter((f) => f.status === 'Beantragt' && (mitUnbezahlt || f.art !== 'unbezahlt'))
    .sort((a, b) => a.von.localeCompare(b.von))
    .map((f) => ({
      key: `freistellung-${f.id}`,
      titel: f.userName,
      detail: `${f.von === f.bis ? datumAT(f.von) : `${tagKurz(f.von)}–${datumAT(f.bis)}`} · ${ART_NAME[f.art]}`,
      schritt: f.art === 'unbezahlt' ? 'Entscheiden' : 'Bestätigen',
      to: ziel,
    }));
  return abschnitt('sonderurlaub', 'Sonderurlaub', zeilen, ziel);
}

/** Ob außer mir noch jemand über einen Antrag dieser Art entscheiden darf. */
export interface AndereEntscheiden {
  urlaub: boolean;
  /** Unbezahlter Urlaub: Geschäftsführung und Administration. */
  unbezahlt: boolean;
  /** Der übrige Sonderurlaub: Büro und Spitze. */
  sonderurlaub: boolean;
}

/**
 * ÜBER DEN EIGENEN ANTRAG ENTSCHEIDET JEMAND ANDERER (Vier Augen) — dieselbe
 * Regel wie die Datenbank (`app.entscheidet_jemand_anderer`, beim
 * Sonderurlaub `freistellung_entscheiden`) und wie Urlaubsseite und
 * Menüzähler. Nur wer im Betrieb allein entscheiden darf, entscheidet auch
 * über sich selbst.
 */
export function andereEntscheiden(
  belegschaft: Pick<AppUser, 'uid' | 'role' | 'active'>[],
  ich: string,
  genehmiger: string[] | undefined,
): AndereEntscheiden {
  const andere = belegschaft.filter((p) => p.uid !== ich && p.active !== false);
  return {
    urlaub: andere.some((p) => darfUrlaubEntscheiden(p.role, p.uid, genehmiger)),
    unbezahlt: andere.some((p) => isTopLevel(p.role)),
    sonderurlaub: andere.some((p) => canEditTime(p.role)),
  };
}

/*
  DER EIGENE ANTRAG STEHT NICHT UNTER „ENTSCHEIDEN“, solange jemand anderer
  über ihn entscheidet: die Person könnte es gar nicht (die Datenbank weist
  es ab), und die Zeile bliebe stehen, bis der andere entschieden hat. Ist
  unbekannt, wer sonst entscheidet (Belegschaft nicht geladen), bleibt er
  stehen — wie auf der Urlaubsseite.
*/
export function urlaubZuEntscheiden(antraege: Vacation[], ich: string | undefined, andere: AndereEntscheiden | undefined): Vacation[] {
  return antraege.filter((v) => !(andere?.urlaub && v.userId === ich));
}

export function sonderurlaubZuBestaetigen(
  antraege: Freistellung[],
  ich: string | undefined,
  andere: AndereEntscheiden | undefined,
): Freistellung[] {
  return antraege.filter((f) => !(f.userId === ich && (f.art === 'unbezahlt' ? andere?.unbezahlt : andere?.sonderurlaub)));
}

/** Wessen Buchung ein Korrekturantrag betrifft — der Name stand beim Antrag in der Buchung. */
function korrekturPerson(a: Zeitkorrektur): string {
  return String(a.vorher.user_name ?? '').trim() || 'Korrekturantrag';
}

/** Worum es geht: eine Buchung berichtigen, eine fehlende nachtragen oder eine löschen (Z-6). */
function korrekturBetrifft(a: Zeitkorrektur, tag: string): string {
  if (a.art === 'nachtrag') return `Nachtrag für ${tag}`;
  return a.art === 'loeschen' ? `Buchung vom ${tag} löschen` : `Buchung vom ${tag}`;
}

/** Offene Korrekturanträge, der älteste zuerst — wer am längsten wartet, zuerst. */
export function offeneKorrekturen(antraege: Zeitkorrektur[]): Zeitkorrektur[] {
  return antraege.filter((a) => a.stand === 'offen').sort((a, b) => a.angelegtAm - b.angelegtAm);
}

/**
 * OFFENE KORREKTURANTRÄGE (M06c) — fürs Büro, das sie prüft. Bis hierher
 * standen sie nur in der Karte der Zeiterfassung und in der Push-Meldung;
 * wer die Meldung verpasste, erfuhr nichts. Der Wunsch selbst steht nicht
 * da: er ist Freitext und kann Persönliches enthalten — wie beim
 * Sonderurlaub der Anlass. Jede Zeile öffnet den Antrag wie die Meldung.
 */
export function korrekturantraege(antraege: Zeitkorrektur[]): Abschnitt | null {
  const zeilen: Zeile[] = offeneKorrekturen(antraege).map((a) => ({
    key: `korrektur-${a.id}`,
    titel: korrekturPerson(a),
    detail: `${korrekturBetrifft(a, datumAT(a.datum))} · angefragt ${tagKurzMs(a.angelegtAm)}`,
    schritt: 'Prüfen',
    to: ZIEL.zeitKorrektur(a.id),
  }));
  return abschnitt('korrektur', 'Korrekturanträge', zeilen, ZIEL.zeit);
}

/** Für die Leitung: eine Zeile, der älteste Antrag vorn. */
export function korrekturThema(antraege: Zeitkorrektur[]): { titel: string; detail: string; to: string } | null {
  const offen = offeneKorrekturen(antraege);
  if (offen.length === 0) return null;
  const erster = offen[0];
  return {
    titel: `${offen.length} ${offen.length === 1 ? 'Korrekturantrag' : 'Korrekturanträge'}`,
    detail: `ältester: ${korrekturPerson(erster)}, ${korrekturBetrifft(erster, tagKurz(erster.datum))}`,
    to: offen.length === 1 ? ZIEL.zeitKorrektur(erster.id) : ZIEL.zeit,
  };
}

export interface ZahlungHeute {
  id: string;
  betrag: number;
  art: string;
  rechnung?: Pick<Invoice, 'invoiceNumber' | 'customerName' | 'paymentStatus'> | null;
}

export function zahlungenHeute(zahlungen: ZahlungHeute[]): Zeile[] {
  return zahlungen
    // Skonto und Rechnungskorrektur sind kein Geld, das kam.
    .filter((z) => z.art !== 'Skonto' && z.art !== 'Rechnungskorrektur')
    .map((z) => {
      const bezahlt = z.rechnung?.paymentStatus === 'Bezahlt' || z.rechnung?.paymentStatus === 'Überzahlt';
      return {
        key: `zahlung-${z.id}`,
        titel: z.rechnung?.customerName ?? 'Zahlung',
        detail: z.rechnung?.invoiceNumber,
        status: { text: `${euro(z.betrag)} · ${z.betrag < 0 ? 'Rückzahlung' : bezahlt ? 'bezahlt' : 'teilweise'}`, ton: bezahlt ? 'ok' : 'warn' },
        to: z.rechnung ? ZIEL.rechnung(z.rechnung.invoiceNumber) : ZIEL.rechnungenSicht('bezahlt-heute'),
      };
    });
}

// ───────────────────────────────────────────────────────── Projektleitung ──

export function budgetNahe(alle: BudgetZeile[]): Abschnitt | null {
  const zeilen: Zeile[] = alle
    .filter((b) => b.pct >= BUDGET_AB_PROZENT)
    .sort((a, b) => b.pct - a.pct)
    .map((b) => ({
      key: `budget-${b.projectNumber}`,
      titel: b.titel,
      /*
        STD:MIN WIE IN DER MITARBEITERÜBERSICHT (Testbericht Runde 6, G11):
        „25,0 von 12 Std“ war die einzige Stelle, an der Stunden als
        Dezimalzahl standen; daneben stand „27:55 Std von 30:00 Std“.
      */
      detail: `${b.projectNumber} · ${fmtDauer(b.usedMin)} von ${fmtDauer(b.estimatedHours * 60)}`,
      status: { text: `${b.pct} %`, ton: 'warn' },
      to: ZIEL.baustelle(b.projectNumber),
    }));
  return abschnitt('budget', 'Baustellen über oder nahe Budget', zeilen, ZIEL.baustellen('budget'));
}

export interface TagesBaustelle {
  projectNumber: string;
  customerName: string;
  namen: string[];
  fehlen: { name: string; grund: string | null }[];
  unbesetzt: boolean;
}

/** Eine Person im Tagesplan; ohne `von` und `bis` gilt der ganze Tag (`einsatzZeit`). */
export interface PlanPerson {
  uid: string;
  name: string;
  einsaetze: { id: string; projectNumber: string; customerName: string; von: string | null; bis: string | null }[];
}

export function unbesetzteEinsaetze(heute: string, tag: TagesBaustelle[]): Abschnitt | null {
  const zeilen: Zeile[] = tag
    .filter((b) => b.unbesetzt)
    .map((b) => ({
      key: `unbesetzt-${b.projectNumber}`,
      titel: `${b.customerName} · ${b.projectNumber}`,
      detail: fehlendeText(b.fehlen),
      status: { text: 'heute', ton: 'warn' },
      schritt: 'Besetzen',
      to: ZIEL.tag(heute, 'unbesetzt'),
    }));
  return abschnitt('unbesetzt', 'Unbesetzte Einsätze', zeilen, ZIEL.tag(heute, 'unbesetzt'));
}

/** Ein Einsatz, bei dem Eingeteilte ganztags fehlen — heute oder morgen (V1). */
export interface FehlenZeile extends TagesBaustelle {
  datum: string;
}

/** Ein Termin heute oder morgen, bei dem Teilnehmer fehlen (P-6). */
export interface TerminFehltZeile {
  id: string;
  datum: string;
  /** „Besichtigung · 08:00–10:00“ */
  kopf: string;
  /** Wo: Kunde und Baustelle, wie in der Terminliste. */
  ort: string;
  fehlen: { name: string; grund: string | null }[];
  /** Von den Teilnehmern ist keiner da. */
  unbesetzt: boolean;
}

/**
 * „EINGETEILTE FEHLEN“ (Durchsicht 15.11.2026, V1). „Unbesetzt“ meldete nur
 * heute und nur, wenn ALLE weg waren. Fällt der Facharbeiter aus und der
 * Lehrling bleibt allein, oder betrifft es morgen, stand nichts da — die
 * planende Rolle erfuhr es erst beim Öffnen der Woche. Hier: heute, wo
 * jemand fehlt (das ganz Unbesetzte von heute steht schon oben), und morgen
 * jeder Einsatz mit Fehlenden. Den Grund nur, wo er sichtbar ist
 * (Datenschutz: die Projektleitung sieht „abwesend“).
 */
export function eingeteilteFehlen(heute: string, liste: FehlenZeile[], termine: TerminFehltZeile[] = []): Abschnitt | null {
  const zeilen: Zeile[] = [...liste.map((b): Zeile => ({
    key: `fehlen-${b.datum}-${b.projectNumber}`,
    titel: `${b.customerName} · ${b.projectNumber}`,
    detail: `${fehlendeText(b.fehlen)}${b.unbesetzt ? ' — niemand da' : ''}`,
    status: { text: b.datum === heute ? 'heute' : 'morgen', ton: b.unbesetzt ? 'warn' : 'leise' },
    schritt: 'Umplanen',
    to: ZIEL.tag(b.datum, b.unbesetzt ? 'unbesetzt' : undefined),
  })), ...termine.map((t): Zeile => ({
    key: `fehlen-termin-${t.id}`,
    titel: `${t.kopf} · ${t.ort}`,
    detail: `${fehlendeText(t.fehlen)}${t.unbesetzt ? ' — niemand da' : ''}`,
    status: { text: t.datum === heute ? 'heute' : 'morgen', ton: t.unbesetzt ? 'warn' : 'leise' },
    schritt: 'Umplanen',
    to: ZIEL.tag(t.datum),
  }))];
  return abschnitt('fehlen', 'Eingeteilte fehlen', zeilen, ZIEL.tag(liste[0]?.datum ?? termine[0]?.datum ?? heute));
}

/**
 * EINSATZ MIT FEHLENDEM MATERIAL in den nächsten sieben Tagen (M04b, E13) —
 * dieselbe Rechnung wie Woche, Tag und Formular (`materialDeckung.ts`).
 */
export interface MaterialFehltZeile {
  datum: string;
  projectNumber: string;
  /** Der Text der Rechnung, etwa „Material fehlt: 2 Positionen“. */
  text: string;
}

export function materialFehlt(liste: MaterialFehltZeile[], titelVon: (nr: string) => string): Abschnitt | null {
  const zeilen: Zeile[] = [...liste]
    .sort((a, b) => a.datum.localeCompare(b.datum) || titelVon(a.projectNumber).localeCompare(titelVon(b.projectNumber), 'de'))
    .map((x) => ({
      key: `material-${x.datum}-${x.projectNumber}`,
      titel: titelVon(x.projectNumber),
      detail: `${tagKurz(x.datum)} · ${x.text}`,
      schritt: 'Prüfen',
      // In die Tagesplanung: dort steht die Rüstliste mit ihren Zuständen.
      to: ZIEL.tag(x.datum),
    }));
  return abschnitt('material', 'Material fehlt', zeilen, ZIEL.woche);
}

export function ohneEinsatz(
  liste: { projectNumber: string; zuletzt?: string }[],
  titelVon: (nr: string) => string,
): Abschnitt | null {
  const zeilen: Zeile[] = [...liste]
    // Am längsten nicht mehr dort zuerst; nie eingeplante ganz oben.
    .sort((a, b) => (a.zuletzt ?? '').localeCompare(b.zuletzt ?? ''))
    .map((x) => ({
      key: `ohne-${x.projectNumber}`,
      titel: titelVon(x.projectNumber),
      detail: x.projectNumber,
      status: { text: x.zuletzt ? `zuletzt ${tagKurz(x.zuletzt)}` : 'nie eingeplant', ton: 'leise' },
      to: ZIEL.baustelle(x.projectNumber),
    }));
  return abschnitt('ohne-einsatz', 'Ohne Einsatz in den nächsten 14 Tagen', zeilen, ZIEL.baustellen('ohne-einsatz'));
}

/**
 * EINGEPLANTE WARTUNGEN, BIS SIE ERLEDIGT SIND (Durchsicht 15.11.2026, A9).
 *
 * Mit „Baustelle anlegen“ verschwand eine Wartung von der Startseite — die
 * Zeile darunter zeigt nur Wartungen OHNE Baustelle. Danach stieß nichts mehr
 * „Erledigt“ an, und der Termin fürs nächste Jahr entstand nie.
 *
 * Jetzt bleibt sie stehen: mit Vorschlag (unterschriebener Schein oder
 * abgeschlossene Baustelle) als Sprung in den Dialog „Erledigt“, den Tag
 * vorbelegt; ohne Vorschlag, solange sie fällig ist, mit dem Weg zur
 * Baustelle. Vorschläge zuerst — dort ist ein Handgriff fällig.
 */
export function wartungenEingeplant(
  eingeplant: WartungenStand['eingeplant'],
  vorschlaege: WartungErledigtVorschlag[],
  heute: string,
): Abschnitt | null {
  const vorschlagZeilen: Zeile[] = vorschlaege.map((v) => ({
    key: `wartung-erledigt-${v.wartungId}`,
    titel: `${v.anlage} ${v.kunde}`.trim(),
    detail: v.grund === 'schein'
      ? `Schein vom ${datumAT(v.am)} auf ${v.baustelle} unterschrieben`
      : `Baustelle ${v.baustelle} abgeschlossen`,
    status: { text: `erledigt am ${tagKurz(v.am)}?`, ton: 'warn' as const },
    schritt: 'Eintragen',
    to: ZIEL.wartungErledigt(v.wartungId, v.am),
  }));
  // Die Datenbank gibt nur fällige mit offener Baustelle und ohne Vorschlag, nach dem Fälligkeitstag.
  const offen: Zeile[] = eingeplant.zeilen
    .map((w) => ({ w, b: beurteile(w, heute) }))
    .map(({ w, b }) => ({
      key: `wartung-eingeplant-${w.id}`,
      titel: `${w.anlage} ${w.customerName}`.trim(),
      detail: `eingeplant auf ${w.offeneBaustelle}, fällig ${datumAT(w.faelligAm)}`,
      status: b.stand === 'überfällig' ? { text: 'überfällig', ton: 'fehl' as const } : { text: 'eingeplant', ton: 'leise' as const },
      to: ZIEL.baustelle(w.offeneBaustelle!),
    }));
  return abschnittMitZahl('wartung-eingeplant', 'Eingeplante Wartungen', [...vorschlagZeilen, ...offen], vorschlaege.length + eingeplant.anzahl, ZIEL.wartungen);
}

/** Fällige Wartungen ohne offene Baustelle — überfällige zuerst. */
export function wartungenOhneBaustelle(ohne: WartungenStand['ohne'], heute: string): Abschnitt | null {
  const zeilen: Zeile[] = ohne.zeilen
    .map((w) => ({ w, b: beurteile(w, heute) }))
    .map(({ w, b }) => {
      const tage = tageZwischen(heute, w.faelligAm);
      return {
        key: `wartung-${w.id}`,
        titel: `${w.anlage} ${w.customerName}`.trim(),
        detail: `fällig ${datumAT(w.faelligAm)}`,
        status: b.stand === 'überfällig'
          ? { text: 'überfällig', ton: 'fehl' as const }
          : { text: tage <= 7 ? 'diese Woche' : `in ${tageWortDativ(tage)}`, ton: tage <= 7 ? ('warn' as const) : ('leise' as const) },
        schritt: 'Einplanen',
        to: ZIEL.wartungenOhneBaustelle,
      };
    });
  return abschnittMitZahl('wartung', 'Fällige Wartungen ohne Baustelle', zeilen, ohne.anzahl, ZIEL.wartungenOhneBaustelle);
}

/**
 * Wie `abschnitt`, wenn die Datenbank nur die ersten Zeilen gibt und die Zahl
 * über alle dazu: höchstens ein Abschnitt voll, „und N weitere →“ auf die
 * gefilterte Seite.
 */
function abschnittMitZahl(key: string, titel: string, alle: Zeile[], anzahl: number, weiterTo: string): Abschnitt | null {
  if (anzahl === 0) return null;
  const zeilen = alle.slice(0, JE_ABSCHNITT);
  return { key, titel, anzahl, zeilen, weiter: anzahl > zeilen.length ? { to: weiterTo } : undefined };
}

export function eilanforderungen(orders: MaterialOrder[]): Abschnitt | null {
  const zeilen: Zeile[] = orders
    .filter((o) => nurEchte(o) && o.isUrgent && (o.status === 'Offen' || o.status === 'In Bearbeitung'))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    .map((o) => ({
      key: `eil-${o.id}`,
      titel: mengeText(o),
      detail: [o.userName, o.projectNumber].filter(Boolean).join(' · '),
      status: { text: o.status === 'Offen' ? 'offen' : 'in Bearbeitung', ton: 'warn' },
      schritt: 'Bearbeiten',
      to: ZIEL.anforderungen('eil'),
    }));
  return abschnitt('eil', 'Eilanforderungen', zeilen, ZIEL.anforderungen('eil'));
}

export function ohneProjektleitung(projekte: Project[]): Abschnitt | null {
  const zeilen: Zeile[] = projekte
    .filter(ohneProjektleiter)
    .sort((a, b) => a.projectNumber.localeCompare(b.projectNumber))
    .map((p) => ({
      key: `ohnepl-${p.id}`,
      titel: baustellenTitel(p),
      detail: p.projectNumber,
      schritt: 'Zuteilen',
      to: ZIEL.baustelle(p.projectNumber),
    }));
  return abschnitt('ohne-leitung', 'Baustellen ohne Projektleiter', zeilen, ZIEL.baustellen('ohne-leitung'));
}

export function endeUeberschritten(projekte: Project[], heute: string): Abschnitt | null {
  const zeilen: Zeile[] = projekte
    .filter((p) => endeVorbei(p, heute))
    .sort((a, b) => (a.endDate ?? '').localeCompare(b.endDate ?? ''))
    .map((p) => ({
      key: `ende-${p.id}`,
      titel: baustellenTitel(p),
      detail: `${p.projectNumber} · Ende ${datumAT(p.endDate!)}`,
      status: { text: `seit ${tageWortDativ(tageZwischen(p.endDate!, heute))}`, ton: 'fehl' },
      to: ZIEL.baustelle(p.projectNumber),
    }));
  return abschnitt('ende', 'Ende überschritten', zeilen, ZIEL.baustellen('ende-ueberschritten'));
}

// ─────────────────────────────────────────────────────────── Personen ──

/** So lange vor dem Ende der Lehrzeit erinnert die Startseite der Leitung. */
export const LEHRZEIT_VORLAUF_TAGE = 30;

export interface LehrzeitEndeZeile {
  uid: string;
  name: string;
  /** Der letzte Tag der Lehrzeit (ISO). */
  ende: string;
}

/**
 * LEHRLINGE, DEREN LEHRZEIT ENDET ODER SCHON GEENDET HAT — solange sie noch
 * als Lehrling eingestuft sind.
 *
 * Die App stuft nicht selbst um: ob die Lehrabschlussprüfung bestanden ist
 * und was danach gilt (Facharbeiter, Helfer, Austritt), weiß nur der Betrieb.
 * Bis jemand die Einstufung ändert, zählt die Person im letzten Lehrjahr —
 * mit dessen Satz. Darum erinnert die Leitung ab 30 Tage vorher, und die
 * Zeile bleibt, bis die Einstufung geändert ist.
 */
export function lehrzeitEnden(personen: AppUser[], heute: string): LehrzeitEndeZeile[] {
  return personen
    .filter((p) => p.active !== false && p.einstufung === 'lehrling' && p.lehrbeginn && p.lehrzeitMonate)
    .map((p) => ({ uid: p.uid, name: p.name, ende: lehrzeitEnde(p.lehrbeginn!, p.lehrzeitMonate!) }))
    .filter((z) => tageZwischen(heute, z.ende) <= LEHRZEIT_VORLAUF_TAGE)
    .sort((a, b) => a.ende.localeCompare(b.ende));
}

/**
 * NUR EIN LEITUNGSKONTO, UND DAS OHNE E-MAIL — der Betrieb kann sich dann
 * selbst nicht mehr helfen, wenn dessen Passwort vergessen ist: „Passwort
 * vergessen“ braucht eine Adresse, und ein Startpasswort setzt nur eine
 * zweite Leitung. Dann bleibt nur der Notzugang über den Senklot-Support.
 *
 * Leitung heißt hier wie auf der Plattform: Administrator oder
 * Geschäftsführung, aktiv. Zwei Leitungskonten ohne E-Mail helfen einander
 * und lösen die Zeile nicht aus.
 */
/** Eine offene Bitte um ein neues Passwort, mit Namen (V14). */
export interface PasswortBitte {
  uid: string;
  name: string;
  /** Millisekunden. */
  seit: number;
}

/**
 * DIE OFFENEN BITTEN UM EIN NEUES PASSWORT, MIT NAMEN (V14, Durchsicht
 * 15.11.2026). Wer nicht mehr in der Belegschaft steht (oder inzwischen
 * deaktiviert ist), fällt heraus — für ihn vergibt niemand ein Passwort.
 */
export function passwortBitten(
  anfragen: { userId: string; angefragtAm: number }[], personen: AppUser[],
): PasswortBitte[] {
  const wer = new Map(personen.filter((p) => p.active !== false).map((p) => [p.uid, p.name]));
  return anfragen
    .filter((a) => wer.has(a.userId))
    .map((a) => ({ uid: a.userId, name: wer.get(a.userId)!, seit: a.angefragtAm }))
    .sort((a, b) => a.seit - b.seit);
}

/** „seit 10:12“ von heute, sonst „seit 14.11.“ — in Wiener Zeit. */
export function seitText(ms: number, heute: string): string {
  const tag = new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
  return tag === heute
    ? `seit ${new Date(ms).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna' })}`
    : `seit ${tagKurzMs(ms)}`;
}

/** „Rechnung prüfen · bis 24.12., 21:30“, danach „beendet am 24.12., 3 Zugriffe“ (S-4). */
export function notzugangDetail(n: NotzugangMeldung): string {
  const uhr = new Date(n.bis).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna' });
  return n.offen
    ? `${n.grund} · bis ${tagKurzMs(n.bis)}, ${uhr}`
    : `${n.grund} · beendet am ${tagKurzMs(n.bis)}, ${n.zugriffe === 1 ? '1 Zugriff' : `${n.zugriffe} Zugriffe`}`;
}

export function einzigeLeitungOhneMail(personen: AppUser[]): boolean {
  const leitung = personen.filter(
    (p) => p.active !== false && (p.role === 'Administrator' || p.role === 'Geschäftsführung'),
  );
  return leitung.length === 1 && istBenutzerkonto(leitung[0].email);
}

// ─────────────────────────────────────────────── Angebote über den Link ──

/*
  ÜBER DEN ANNAHME-LINK ANGENOMMEN (M02a): der Kunde hat angenommen, die
  Baustelle ist angelegt — die Führung soll es sehen, bevor sie zufällig
  darüber stolpert. Die Liste kommt schon gefiltert vom Server: noch von
  niemandem aus der Führung geöffnet, höchstens sieben Tage alt.
*/
function linkDetail(a: UeberLinkAngenommen): string {
  return [
    `${a.name ? `von ${a.name} ` : ''}am ${tagKurzMs(a.angenommenAm)}`,
    a.baustelle ? `Baustelle ${a.baustelle}` : '',
  ].filter(Boolean).join(' · ');
}

/** Für die Projektleitung: eine Zeile je Angebot, zur Angebotsseite. */
export function ueberLinkAngenommen(liste: UeberLinkAngenommen[]): Abschnitt | null {
  const zeilen: Zeile[] = [...liste]
    .sort((a, b) => b.angenommenAm - a.angenommenAm)
    .map((a) => ({
      key: `link-${a.link}`,
      titel: `${a.nummer} · ${a.kunde}`,
      detail: linkDetail(a),
      schritt: 'Ansehen',
      to: ZIEL.angebot(a.angebot),
    }));
  return abschnitt('ueber-link', 'Über Link angenommen', zeilen, ZIEL.angebote);
}

/**
 * Für Geschäftsführung und Administration: ein Thema — „Über Link
 * angenommen: N Angebote (seit …)“. Eines führt direkt zum Angebot, mehrere
 * zur Angebotsliste.
 */
export function ueberLinkAngenommenThema(liste: UeberLinkAngenommen[]): { ziel: string; titel: string; detail: string } | null {
  if (liste.length === 0) return null;
  const aeltestes = Math.min(...liste.map((a) => a.angenommenAm));
  const kunden = [...new Set(liste.map((a) => a.kunde.trim()).filter(Boolean))];
  return {
    ziel: liste.length === 1 ? ZIEL.angebot(liste[0].angebot) : ZIEL.angebote,
    titel: `Über Link angenommen: ${liste.length} ${liste.length === 1 ? 'Angebot' : 'Angebote'}`,
    detail: liste.length === 1
      ? `${liste[0].nummer} · ${linkDetail(liste[0])}`
      : `seit ${tagKurzMs(aeltestes)} · ${kunden.length <= 2 ? kunden.join(', ') : `${kunden.slice(0, 2).join(', ')} und ${kunden.length - 2} weitere`}`,
  };
}

/*
  VOM KUNDEN WIDERRUFEN (§ 13a FAGG, K-4): der Kunde hat über „Vertrag
  widerrufen“ widerrufen, das Angebot ist noch „Angenommen“ und die Baustelle
  steht. Die Zeile bleibt, bis die Führung die Annahme zurücknimmt — dann
  liefert der Server sie nicht mehr. Wer früher arbeitet, bekommt nichts
  bezahlt; deshalb „warn“ und unter „Heute“.
*/
function widerrufDetail(w: OffenerWiderruf): string {
  return [
    `${w.name ? `von ${w.name} ` : ''}am ${tagKurzMs(w.widerrufenAm)}`,
    w.baustelle ? `Baustelle ${w.baustelle} steht noch` : '',
  ].filter(Boolean).join(' · ');
}

export function offeneWiderrufe(liste: OffenerWiderruf[]): Abschnitt | null {
  const zeilen: Zeile[] = [...liste]
    .sort((a, b) => b.widerrufenAm - a.widerrufenAm)
    .map((w) => ({
      key: `widerruf-${w.link}`,
      titel: `${w.nummer} · ${w.kunde}`,
      detail: widerrufDetail(w),
      schritt: 'Annahme zurücknehmen',
      to: ZIEL.angebot(w.angebot),
    }));
  return abschnitt('widerrufe', 'Vom Kunden widerrufen', zeilen, ZIEL.angebote);
}

/** Für Geschäftsführung und Administration: ein Thema unter „Heute“. */
export function offeneWiderrufeThema(liste: OffenerWiderruf[]): { ziel: string; titel: string; detail: string } | null {
  if (liste.length === 0) return null;
  return {
    ziel: liste.length === 1 ? ZIEL.angebot(liste[0].angebot) : ZIEL.angebote,
    titel: `Vom Kunden widerrufen: ${liste.length} ${liste.length === 1 ? 'Angebot' : 'Angebote'}`,
    detail: liste.length === 1
      ? `${liste[0].nummer} · ${widerrufDetail(liste[0])}`
      : liste.map((w) => w.nummer).slice(0, 3).join(', ') + (liste.length > 3 ? ` und ${liste.length - 3} weitere` : ''),
  };
}

// ──────────────────────────────────────────────────────── Auftragseingang ──

/*
  OFFENE EINGÄNGE (M02b): wie viele, und wie viele davon dringend oder ein
  Notfall. Ein Notfall ist rot, dringend Bernstein, sonst leise — ein
  normaler Eingang eilt nicht, er soll nur nicht vergessen werden. Eine
  Zeile, nicht eine je Eingang: wer sie öffnet, sieht die Liste, nach
  Dringlichkeit sortiert.
*/
export function eingaengeZeile(z: OffeneEingaenge): Zeile | null {
  if (z.offen === 0) return null;
  /*
    DIE ZAHL STEHT AM ZUSTAND SELBST (V11): „dringend, davon 1 dringend“ sagte
    dasselbe zweimal. Bei einem einzigen Eingang genügt das Wort.
  */
  const wie = (n: number, eines: string, mehrere: string) => (z.offen === 1 ? eines : `${n} ${n === 1 ? eines : mehrere}`);
  return {
    key: 'eingaenge',
    titel: `${z.offen} ${z.offen === 1 ? 'offener Eingang' : 'offene Eingänge'}`,
    detail: z.notfall && z.dringend ? wie(z.dringend, 'dringend', 'dringend') : z.notfall || z.dringend ? undefined : 'keiner dringend',
    status: z.notfall
      ? { text: wie(z.notfall, 'Notfall', 'Notfälle'), ton: 'fehl' }
      : z.dringend
        ? { text: wie(z.dringend, 'dringend', 'dringend'), ton: 'warn' }
        : undefined,
    schritt: 'Ansehen',
    to: ZIEL.eingaenge,
  };
}

/**
 * NEU EINGEGANGENE SCHEINE ALS EINE ZEILE (V9) — leise: ein Schein ist
 * Information, keine Frist. Sie führt in die Scheinliste unter „neu
 * eingegangen“; dort angesehen, verschwindet sie.
 */
export function neueScheineAbschnitt(liste: { customerName: string; erstelltVonName: string }[] | undefined): Abschnitt | null {
  if (!liste || liste.length === 0) return null;
  const erster = liste[0];
  return abschnitt('scheine-neu', 'Neu eingegangen', [{
    key: 'scheine-neu',
    titel: `${liste.length} ${liste.length === 1 ? 'Schein' : 'Scheine'} neu unterschrieben`,
    detail: `zuletzt ${erster.customerName}${erster.erstelltVonName ? ` · von ${erster.erstelltVonName}` : ''}`,
    schritt: 'Ansehen',
    to: ZIEL.scheine('neu-eingegangen'),
  }], ZIEL.scheine('neu-eingegangen'));
}

/** Für Verwaltung, Buchhaltung und Projektleitung: ein Abschnitt mit dieser einen Zeile. */
export function offeneEingaenge(z: OffeneEingaenge | undefined): Abschnitt | null {
  const zeile = z ? eingaengeZeile(z) : null;
  return zeile ? abschnitt('eingaenge', 'Auftragseingang', [zeile], ZIEL.eingaenge) : null;
}

/*
  NACHRICHTEN (M10/B09): die eigene Zahl ungelesener Nachrichten, als eine
  Zeile — leise, eine Nachricht ist keine Frist. Wer sie öffnet, sieht den
  Posteingang mit den Gesprächen, in denen etwas Neues steht.
*/
export function nachrichtenZeile(ungelesen: number | undefined): Zeile | null {
  if (!ungelesen || ungelesen < 1) return null;
  return {
    key: 'nachrichten',
    titel: `${ungelesen} ${ungelesen === 1 ? 'ungelesene Nachricht' : 'ungelesene Nachrichten'}`,
    schritt: 'Lesen',
    to: ZIEL.nachrichten,
  };
}

export function ungeleseneNachrichten(ungelesen: number | undefined): Abschnitt | null {
  const zeile = nachrichtenZeile(ungelesen);
  return zeile ? abschnitt('nachrichten', 'Nachrichten', [zeile], ZIEL.nachrichten) : null;
}

/*
  GEMELDETE NACHRICHTEN (D5): für die Geschäftsführung — jemand hat ihr eine
  Nachricht weitergegeben, und die verdient eine Antwort. Bernstein, keine
  Frist: rot ist Überfälligem vorbehalten.
*/
export function meldungenZeile(offen: number | undefined): Zeile | null {
  if (!offen || offen < 1) return null;
  return {
    key: 'nachricht-meldungen',
    titel: `${offen} ${offen === 1 ? 'gemeldete Nachricht' : 'gemeldete Nachrichten'}`,
    detail: 'an die Geschäftsführung weitergegeben',
    schritt: 'Ansehen',
    to: ZIEL.einstellungen('nachrichten'),
  };
}

/*
  ANGEBOTE NACHFASSEN (A-16): was die Bindefrist hinter sich hat, was sie in
  den nächsten sieben Tagen erreicht, und Entwürfe, die seit über einer Woche
  liegen — etwa aus einem Eingang, der damit schon als übernommen gilt. Je
  Gruppe EINE Zeile mit der Zahl über alle und den ältesten drei; ein
  einzelnes Angebot öffnet sich gleich, mehrere führen zu ihrer Gruppe in
  der Liste. Kein Angebot steht in zwei Gruppen.
*/
const wenige = (namen: string[], von: number) => namen.join(', ') + (von > namen.length ? ` und ${von - namen.length} weitere` : '');

function angebotsZeilen(s: AngeboteOffenStand | undefined, heute: string): { menge: number; kurz: string; zeile: Zeile }[] {
  if (!s) return [];
  const teile = [
    {
      key: 'angebote-abgelaufen', gruppe: s.abgelaufen, liste: 'nachfassen' as const, schritt: 'Nachfassen',
      titel: (n: number) => (n === 1 ? '1 Angebot abgelaufen' : `${n} Angebote abgelaufen`),
      kurz: (n: number) => `${n} abgelaufen`,
      status: (seit: string) => `seit ${tageWortDativ(tageZwischen(seit, heute))}`,
    },
    {
      key: 'angebote-bald', gruppe: s.bald, liste: 'wartet' as const, schritt: 'Nachfassen',
      titel: (n: number) => (n === 1 ? '1 Angebot läuft bald ab' : `${n} Angebote laufen bald ab`),
      kurz: (n: number) => (n === 1 ? '1 läuft bald ab' : `${n} laufen bald ab`),
      status: (seit: string) => (seit === heute ? 'nur noch heute' : `bis ${tagKurz(seit)}`),
    },
    {
      key: 'angebote-entwurf', gruppe: s.entwurf, liste: 'arbeit' as const, schritt: 'Fertigstellen',
      titel: (n: number) => (n === 1 ? '1 Entwurf liegt seit über 7 Tagen' : `${n} Entwürfe liegen seit über 7 Tagen`),
      kurz: (n: number) => (n === 1 ? '1 alter Entwurf' : `${n} alte Entwürfe`),
      status: (seit: string) => `seit ${tageWortDativ(tageZwischen(seit, heute))}`,
    },
  ];
  return teile.filter((t) => t.gruppe.anzahl > 0 && t.gruppe.zeilen.length > 0).map(({ key, gruppe: g, liste, schritt, titel, kurz, status }) => ({
    menge: g.anzahl,
    kurz: kurz(g.anzahl),
    zeile: {
      key,
      titel: titel(g.anzahl),
      detail: g.anzahl === 1 ? `${g.zeilen[0].nummer} · ${g.zeilen[0].kunde}` : wenige(g.zeilen.map((z) => z.kunde), g.anzahl),
      // Der Zustand des ältesten — bei mehreren ist er der dringendste.
      status: { text: status(g.zeilen[0].seit), ton: 'warn' as const },
      schritt,
      to: g.anzahl === 1 ? ZIEL.angebot(g.zeilen[0].id) : ZIEL.angeboteGruppe(liste),
    },
  }));
}

/** Für die Projektleitung: eine Zeile je Gruppe. */
export function angeboteNachfassen(s: AngeboteOffenStand | undefined, heute: string): Abschnitt | null {
  return abschnitt('angebote', 'Angebote nachfassen', angebotsZeilen(s, heute).map((g) => g.zeile), ZIEL.angebote);
}

/**
 * Für Geschäftsführung und Administration: EIN Thema. Betrifft es nur eine
 * Gruppe, sagt die Zeile das Genaue; sonst stehen die Zahlen da, und sie
 * führt zur Liste der offenen.
 */
export function angeboteNachfassenThema(s: AngeboteOffenStand | undefined, heute: string): Zeile | null {
  const gruppen = angebotsZeilen(s, heute);
  if (gruppen.length === 0) return null;
  if (gruppen.length === 1) return { ...gruppen[0].zeile, key: 'angebote' };
  return {
    key: 'angebote',
    titel: `${gruppen.reduce((n, g) => n + g.menge, 0)} Angebote nachfassen`,
    detail: gruppen.map((g) => g.kurz).join(', '),
    schritt: 'Ansehen',
    to: ZIEL.angebote,
  };
}
