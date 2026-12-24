/**
 * Angebote — auf Postgres.
 *
 * Die Kette im Betrieb beginnt bei Anfrage → Angebot → Auftrag. Ein
 * angenommenes Angebot legt die Baustelle an und bringt sein Stundenbudget
 * mit; erst damit bedeutet die Budget-Ampel etwas, statt gegen eine von Hand
 * abgetippte Zahl zu messen, der niemand traut.
 *
 * Kopf und Positionen liegen in zwei Tabellen und werden von
 * `public.angebot_speichern` zusammen geschrieben.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Quote, InvoiceDiscount, Abrechnungsart } from '@/types';
import { abfragen, derClient, loeschen, zaehlen, type Bedingung, type WithId } from './kern';
import { objektAlsZeile } from './felder';
import { PRAEFIX_VORGABE } from '@/lib/praefixe';

const ANGEBOTE = 'quotes';
const POSITIONEN = 'quote_lines';

type Position = Quote['positions'][number];

type KopfZeile = Omit<Quote, 'positions' | 'discount'> & {
  discountMode?: InvoiceDiscount['mode'];
  discountValue?: number;
  discountLabel?: string;
};

/** Köpfe und Positionen zu ganzen Angeboten zusammenfügen. */
async function zusammensetzen(
  koepfe: WithId<KopfZeile>[],
  companyId: string,
  client?: SupabaseClient,
): Promise<WithId<Quote>[]> {
  if (koepfe.length === 0) return [];

  const zeilen = await abfragen<Position & { quoteId: string; position: number }>(
    POSITIONEN,
    companyId,
    {
      wo: [{ art: 'in', feld: 'quoteId', werte: koepfe.map((k) => k.id) }],
      sortiere: { feld: 'position' },
    },
    client,
  );

  const nachAngebot = new Map<string, Position[]>();
  for (const z of zeilen) {
    const liste = nachAngebot.get(z.quoteId) ?? [];
    const pos: Position = { label: z.label, qty: z.qty, unit: z.unit, unitPrice: z.unitPrice, netto: z.netto };
    // NULL heisst „unbekannt" und bleibt weg — nicht als `false` durchreichen.
    if (typeof z.istArbeitszeit === 'boolean') pos.istArbeitszeit = z.istArbeitszeit;
    // Nur, was von der gewöhnlichen Position abweicht (M18) — ältere Zeilen
    // kommen so zurück, wie sie immer zurückkamen.
    if (z.art && z.art !== 'position') pos.art = z.art;
    if (z.rabattProzent != null) pos.rabattProzent = Number(z.rabattProzent);
    if (z.materialId) pos.materialId = z.materialId;
    liste.push(pos);
    nachAngebot.set(z.quoteId, liste);
  }

  return koepfe.map((k) => {
    const { discountMode, discountValue, discountLabel, ...rest } = k;
    const angebot: WithId<Quote> = {
      ...(rest as unknown as WithId<Quote>),
      positions: nachAngebot.get(k.id) ?? [],
    };
    // Drei Spalten, ein Feld — wie bei der Rechnung. Ohne Modus gab es keinen
    // Rabatt; ein leeres Objekt sähe aus wie einer über null.
    if (discountMode) {
      const rabatt: InvoiceDiscount = { mode: discountMode, value: discountValue ?? 0 };
      if (discountLabel) rabatt.label = discountLabel;
      angebot.discount = rabatt;
    }
    return angebot;
  });
}

/**
 * NICHT IM PAPIERKORB (M01d). Ein verworfener Entwurf steht in keiner Liste,
 * keiner Suche, keinem Zähler und keinem Verweis — nur im Papierkorb und auf
 * seiner eigenen Seite (`getQuote`). Gefiltert wird hier, auf dem Server,
 * und nicht in den Ansichten: sonst nähmen verworfene Angebote den Platz der
 * Obergrenze ein, und die Liste endete still vor dem hundertsten offenen.
 */
const NICHT_VERWORFEN: Bedingung = { art: 'ungleich', feld: 'status', wert: 'Verworfen' };

/** Die jüngsten Angebote, mit Obergrenze — eine Arbeitsliste, kein Archiv. */
export async function listRecentQuotes(companyId: string, max = 100) {
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [NICHT_VERWORFEN],
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * OFFEN HEISST ENTWURF ODER VERSENDET — gefragt bei der Datenbank, nicht im
 * Geladenen (Durchsicht 15.11.2026, A6). „Offen“ filterte vorher nur die
 * hundert zuletzt angelegten: ein versendetes Angebot vom Jänner, auf das der
 * Kunde nie antwortete, stand nach hundert jüngeren weder unter „Bindefrist
 * abgelaufen“ noch sonst irgendwo.
 *
 * Die älteste Bindefrist zuerst: was am längsten wartet, steht oben — und
 * nachgeladen wird von dort weiter.
 */
const OFFEN: Bedingung = { art: 'in', feld: 'status', werte: ['Entwurf', 'Versendet'] };

export async function listOffeneQuotes(companyId: string, max = 100) {
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [OFFEN],
    sortiere: { feld: 'validUntil' },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Die Fassungen rund um geladene Angebote — ihre Vorgänger und ihre neuen
 * Fassungen (eine Stufe, wie `fassungsHinweis` sie liest). „Offen“ lädt nur
 * Offenes; ob daneben schon eine Fassung angenommen ist (G15), sagt erst
 * diese Abfrage.
 */
export async function listFassungsNachbarn(companyId: string, ids: string[], vorgaengerIds: string[]) {
  const [vorher, nachher] = await Promise.all([
    vorgaengerIds.length
      ? abfragen<KopfZeile>(ANGEBOTE, companyId, { wo: [{ art: 'in', feld: 'id', werte: [...new Set(vorgaengerIds)] }, NICHT_VERWORFEN] })
      : Promise.resolve([]),
    ids.length
      ? abfragen<KopfZeile>(ANGEBOTE, companyId, { wo: [{ art: 'in', feld: 'vorgaengerId', werte: [...new Set(ids)] }, NICHT_VERWORFEN] })
      : Promise.resolve([]),
  ]);
  return zusammensetzen([...new Map([...vorher, ...nachher].map((k) => [k.id, k])).values()], companyId);
}

/** Wie viele offen sind — dieselbe Bedingung wie die Liste, damit Zahl und Liste nie auseinanderlaufen. */
export function zaehleOffeneQuotes(companyId: string): Promise<number> {
  return zaehlen(ANGEBOTE, companyId, { wo: [OFFEN] });
}

/** Wie viele es überhaupt gibt (ohne Papierkorb) — für „noch keines“ gegenüber „keines offen“. */
export function zaehleQuotes(companyId: string): Promise<number> {
  return zaehlen(ANGEBOTE, companyId, { wo: [NICHT_VERWORFEN] });
}

/** Wie viele Treffer die Suche zeigt — wer mehr braucht, sucht genauer. */
export const ANGEBOT_TREFFER = 100;

/**
 * Angebote suchen — ÜBER ALLE, auf dem Server (17 I). Die Liste lädt die
 * jüngsten; ein älteres Angebot fand die Suche darin nicht, und nichts
 * unterschied das von „gibt es nicht“. Dieselben Felder wie die Suche im
 * Geladenen: Nummer, Kunde, Ort, Baustelle.
 */
export async function sucheAngebote(
  companyId: string,
  begriff: string,
  max = ANGEBOT_TREFFER,
): Promise<WithId<Quote>[]> {
  if (!begriff.trim()) return [];
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [NICHT_VERWORFEN],
    suche: { spalten: ['quote_number', 'customer_name', 'address', 'project_number'], begriff },
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/** Ein Treffer im Suchfenster: nur der Kopf. */
export interface AngebotsTreffer {
  id: string;
  quoteNumber: string;
  customerName: string;
  projectNumber?: string | null;
  quoteDate: string;
  status: Quote['status'];
}

/**
 * ANGEBOTE NACH NUMMER, FÜR „SUCHEN ODER SPRINGEN“ (C3, E91) — aus
 * demselben Grund wie bei den Rechnungen nur nach der Nummer, und ohne die
 * verworfenen: die stehen im Papierkorb, nicht unter „Angebote“.
 */
export async function angeboteNachNummer(
  companyId: string,
  begriff: string,
  max: number,
): Promise<AngebotsTreffer[]> {
  if (!begriff.trim()) return [];
  return abfragen<AngebotsTreffer>(ANGEBOTE, companyId, {
    wo: [NICHT_VERWORFEN],
    suche: { spalten: ['quote_number'], begriff },
    spalten: 'id,quote_number,customer_name,project_number,quote_date,status',
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

/**
 * Die Angebote eines Zeitraums nach Angebotsdatum, OHNE GRENZE — für das
 * Belegarchiv. Eine Obergrenze ließe dort still Angebote weg; die Liste
 * holt `abfragen` seitenweise.
 */
export async function listQuotesInRange(companyId: string, von: string, bis: string) {
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [
      { art: 'ab', feld: 'quoteDate', wert: von },
      { art: 'bis', feld: 'quoteDate', wert: bis },
      // Ein verworfener Entwurf ist kein Beleg (M01d) — wie ein Entwurf nicht im Archiv.
      NICHT_VERWORFEN,
    ],
    sortiere: { feld: 'quoteDate' },
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Die Angebote EINES Kunden, die jüngsten zuerst.
 *
 * OHNE REIHENFOLGE kam, was die Datenbank gerade lieferte: in der Akte stand
 * das Angebot von gestern zwischen denen von vor drei Jahren, und bei mehr
 * als `max` fehlten beliebige — nicht die ältesten.
 */
export async function listQuotesForCustomer(companyId: string, customerId: string, max = 100) {
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [{ art: 'gleich', feld: 'customerId', wert: customerId }, NICHT_VERWORFEN],
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/** EIN Angebot — für seine eigene Seite. `null`, wenn es das nicht (mehr) gibt. */
export async function getQuote(companyId: string, id: string): Promise<WithId<Quote> | null> {
  // Eine Kennung, die keine uuid ist (altes Lesezeichen, Tippfehler in der
  // Adresse), ist „gibt es nicht" — nicht ein Datenbankfehler.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [{ art: 'gleich', feld: 'id', wert: id }],
    grenze: 1,
  });
  return (await zusammensetzen(koepfe, companyId))[0] ?? null;
}

/** Die neuen Fassungen eines Angebots (M17) — wer es überarbeitet hat. */
export async function listFassungen(companyId: string, vorgaengerId: string) {
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [{ art: 'gleich', feld: 'vorgaengerId', wert: vorgaengerId }, NICHT_VERWORFEN],
    // In der Reihenfolge ihres Entstehens (A-4) — vorher die mit der kleinsten Kennung, fachlich beliebig.
    sortiere: { feld: 'createdAt' },
    grenze: 20,
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Die Angebote, aus denen eine Baustelle entstanden ist.
 *
 * ÜBER DIE KENNUNG, NICHT DIE NUMMER. Die Baustellennummer lässt sich in der
 * Akte ändern; `project_number` am Angebot bliebe dann stehen, `project_id`
 * zeigt weiter auf dieselbe Baustelle.
 */
export async function listQuotesForProject(companyId: string, projectId: string) {
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [{ art: 'gleich', feld: 'projectId', wert: projectId }, NICHT_VERWORFEN],
    /*
      DIE JÜNGSTEN ZUERST (Durchsicht 23.11.2026, A-4). Vorher kamen die 20
      mit der kleinsten Kennung — fest, aber fachlich beliebig. Für die
      Liste in der Akte; was Rechnung und Pauschalhinweis brauchen, holt
      `listAngenommeneFuerProjekt` vollständig.
    */
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: ANGEBOTE_JE_BAUSTELLE,
  });
  return zusammensetzen(koepfe, companyId);
}

/** So viele Angebote zeigt die Akte einer Baustelle; ältere findet die Suche in den Angeboten. */
export const ANGEBOTE_JE_BAUSTELLE = 20;

/**
 * DIE ANGENOMMENEN ANGEBOTE EINER BAUSTELLE, VOLLSTÄNDIG (Durchsicht
 * 23.11.2026, A-4): Hauptauftrag und alle Nachträge. Pauschalrechnung,
 * Anzahlung und der Pauschalhinweis der Akte rechnen damit. Vorher lasen sie
 * höchstens 20 Angebote je Baustelle, Fassungen und Abgelehnte mitgezählt —
 * an einer Jahresbaustelle mit vielen Nachträgen fehlte ein angenommener
 * still in der Rechnung. Ohne Grenze: `abfragen` blättert selbst, und eine
 * Baustelle hat so viele angenommene, wie sie Aufträge hat.
 */
export async function listAngenommeneFuerProjekt(companyId: string, projectId: string) {
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [{ art: 'gleich', feld: 'projectId', wert: projectId }, { art: 'gleich', feld: 'status', wert: 'Angenommen' }],
    sortiere: { feld: 'angenommenAm' },
  });
  return zusammensetzen(koepfe, companyId);
}

/**
 * Die Angebote MEHRERER Baustellen in einem Zug, über die Kennung wie
 * `listQuotesForProject` — für die Nachkalkulation. Ohne die Grenze von 20
 * je Baustelle: die liesse sich über viele Baustellen nicht stückeln, ohne
 * die Auswahl zu verändern; so viele Angebote hat eine Baustelle nicht.
 */
export async function listQuotesForProjects(companyId: string, projectIds: readonly string[]) {
  const ids = [...new Set(projectIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const koepfe = await abfragen<KopfZeile>(ANGEBOTE, companyId, {
    wo: [{ art: 'in', feld: 'projectId', werte: ids }, NICHT_VERWORFEN],
  });
  return zusammensetzen(koepfe, companyId);
}

export type NewQuote = Omit<Quote, 'id' | 'companyId' | 'createdAt' | 'projectId'>;

/**
 * Was beim Ändern mitgeschickt wird. Die Baustelle eines Nachtrags (A3)
 * lässt sich ausdrücklich lösen (`null`); weggelassen bleibt sie.
 *
 * `stand` ist das `updatedAt`, auf dem die Eingabe beruht (Dezember 2026,
 * G3): hat inzwischen jemand anderer gespeichert, lehnt die Datenbank mit
 * `SL409` ab. Ohne ihn — ein bloßer Statuswechsel — wird nicht verglichen.
 */
export type AngebotAenderung = Partial<Omit<NewQuote, 'projectNumber'>> & { projectNumber?: string | null; stand?: number };

/** Der Aufruf der Datenbankfunktion — eine Stelle für Anlegen und Ändern. */
async function speichern(id: string | null, daten: AngebotAenderung, neu = false): Promise<string> {
  const { positions, discount, stand, ...kopf } = daten;
  const zeile: Record<string, unknown> = objektAlsZeile(ANGEBOTE, kopf);
  /*
    Der Rabatt geht nur mit, wenn er auch mitgeschickt wurde. `discount: null`
    heisst ausdrücklich „kein Rabatt" und räumt die drei Spalten; fehlt das
    Feld ganz, bleiben sie stehen — ein Teilschreiben darf keinen Rabatt
    löschen, von dem es gar nichts wusste.
  */
  if (discount !== undefined) {
    zeile.discount_mode = discount?.mode ?? null;
    zeile.discount_value = discount?.value ?? null;
    zeile.discount_label = discount?.label ?? null;
  }

  const { data, error } = await derClient().rpc('angebot_speichern', {
    p_id: id,
    p_kopf: zeile,
    p_positionen: positions ? positions.map((p) => objektAlsZeile(POSITIONEN, p)) : null,
    ...(stand ? { p_stand: new Date(stand).toISOString() } : {}),
    ...(neu ? { p_neu: true } : {}),
  });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return String(data);
}

/**
 * Mit `kennung` trifft ein zweiter Versuch das Angebot des ersten (Prüfung
 * 24.12.2026) — es sei denn, jemand hat es inzwischen geändert oder
 * versendet: dann `SL409`, und nichts wird überschrieben.
 */
export function createQuote(companyId: string, q: NewQuote, kennung?: string): Promise<string> {
  void companyId;
  return speichern(kennung ?? null, q, !!kennung);
}

export async function updateQuote(id: string, data: AngebotAenderung): Promise<void> {
  await speichern(id, data);
}

/**
 * Endgültig löschen — aus dem Papierkorb (M01d).
 *
 * Seit M01d hält die Datenbank die Grenze selbst
 * (`quotes_loeschen_nur_entwurf`): nur ein Entwurf oder ein verworfenes
 * Angebot, nur der eigene Betrieb. Ein versendetes, angenommenes,
 * abgelehntes oder ersetztes Angebot trifft das Löschen nicht; `loeschen`
 * meldet das, statt still „gelöscht“ zu sagen.
 */
export function deleteQuote(id: string): Promise<void> {
  return loeschen(ANGEBOTE, id);
}

/** Was der Papierkorb von einem Angebot zeigt — ohne Positionen. */
export type AngebotImPapierkorb = Pick<
  Quote,
  'quoteNumber' | 'customerName' | 'address' | 'projectNumber' | 'quoteDate' | 'totalBrutto'
  | 'verworfenAm' | 'verworfenVonName' | 'status'
>;

const PAPIERKORB_SPALTEN = [
  'id', 'quote_number', 'customer_name', 'address', 'project_number', 'quote_date', 'total_brutto',
  'verworfen_am', 'verworfen_von_name', 'status',
].join(',');

const VERWORFEN: Bedingung = { art: 'gleich', feld: 'status', wert: 'Verworfen' };

/** Die verworfenen Angebote, die jüngsten zuerst — seitenweise (`max`). */
export function listVerworfeneAngebote(companyId: string, max = 50) {
  return abfragen<AngebotImPapierkorb>(ANGEBOTE, companyId, {
    spalten: PAPIERKORB_SPALTEN,
    wo: [VERWORFEN],
    sortiere: { feld: 'verworfenAm', absteigend: true, leerZuerst: false },
    grenze: max,
  });
}

/**
 * Wie viele Angebote im Papierkorb liegen — mit `bis` (ISO-Zeitpunkt) nur die
 * bis dahin verworfenen. Gezählt, nicht geholt: die Zahl stimmt auch, wenn
 * die Liste noch nicht alles geladen hat.
 */
export function zaehleVerworfeneAngebote(companyId: string, bis?: string): Promise<number> {
  return zaehlen(ANGEBOTE, companyId, {
    wo: bis ? [VERWORFEN, { art: 'bis', feld: 'verworfenAm', wert: bis }] : [VERWORFEN],
  });
}

/**
 * Alle bis `bis` verworfenen Angebote endgültig löschen — „Abgelaufene
 * endgültig löschen“ der Spitze. Eine Anweisung: die Grenze (nur verworfene,
 * nur der eigene Betrieb) zieht die Datenbank. Zurück kommt, wie viele es
 * waren.
 */
export async function deleteAbgelaufeneAngebote(companyId: string, bis: string): Promise<number> {
  const { error, count } = await derClient()
    .from(ANGEBOTE)
    .delete({ count: 'exact' })
    .eq('company_id', companyId)
    .eq('status', 'Verworfen')
    .lte('verworfen_am', bis);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Angebotsnummer verbindlich ziehen.
 *
 * Dieselbe Überlegung wie bei den Rechnungsnummern: würde die Nummer aus der
 * geladenen Liste abgeleitet, bekämen zwei Personen, die gleichzeitig
 * kalkulieren, dieselbe. Bei Rechnungen ist das ein Fall für den
 * Steuerberater, bei Angeboten ein peinlicher Doppler beim Kunden —
 * vermeidbar ist beides mit demselben Handgriff.
 *
 * Ein eigener Zähler, getrennt von den Rechnungen: zwei Nummernkreise, und
 * ein gemeinsamer Zähler machte beide löchrig. Zum Jahreswechsel beginnt er
 * neu bei 1 — das Jahr steht in der Nummer.
 */
export async function reserveQuoteNumber(companyId: string, praefix?: string): Promise<string> {
  void companyId;
  // Das Jahr vom Server, die Nummer aus der Datenbank (G10) — nicht von der Uhr des Geräts.
  const { data, error } = await derClient().rpc('naechste_belegnummer', {
    p_art: 'quotes',
    p_praefix: praefix ?? PRAEFIX_VORGABE.angebot,
  });
  if (error) throw new Error(error.message);
  return String(data);
}

/**
 * Die gesperrte Angebotszeile liefert den aktuellen Auftrag und sein Budget.
 *
 * MIT ZIEL (A3, F6): `baustelleId` hängt das Angebot als Nachtrag an diese
 * Baustelle (ihr Budget wächst), `null` legt ausdrücklich eine neue an —
 * auch wenn das Angebot vorher einer zugeordnet war.
 */
export async function acceptQuote(
  id: string, praefix: string, abrechnung: Abrechnungsart, baustelleId: string | null = null,
): Promise<string> {
  const { data, error } = await derClient().rpc('angebot_annehmen_mit_ziel', {
    p_angebot: id, p_praefix: praefix, p_abrechnung: abrechnung, p_baustelle: baustelleId,
  });
  if (error) throw new Error(error.message);
  if (typeof data !== 'string' || !data) throw new Error('Die Baustelle konnte nicht angelegt werden.');
  return data;
}

/** Was die Rücknahme einer Annahme mit Angebot und Baustelle getan hat (A1, F7). */
export interface AnnahmeRuecknahme {
  /** Wieder „Versendet“ (war schon versendet) oder „Entwurf“. */
  status: 'Versendet' | 'Entwurf';
  /** Die Baustelle der Annahme — gelöscht, abgeschlossen, (schon vorher) abgeschlossen, oder ein Nachtrag wurde von ihr gelöst (A3). */
  baustelle: string | null;
  baustelleId: string | null;
  ergebnis: 'geloescht' | 'abgeschlossen' | 'war_abgeschlossen' | 'nachtrag_entfernt' | 'keine';
  /** Fassungen, die die Annahme ersetzt hatte und die jetzt wieder offen sind. */
  wiederOffen: string[];
}

/**
 * Eine Annahme zurücknehmen — Fehlklick oder Rücktritt des Kunden
 * (`angebot_annahme_zuruecknehmen`). Die Datenbank entscheidet, ob die
 * Baustelle gelöscht (nichts hängt daran) oder abgeschlossen wird.
 */
export async function annahmeZuruecknehmen(id: string, grund: string): Promise<AnnahmeRuecknahme> {
  const { data, error } = await derClient().rpc('angebot_annahme_zuruecknehmen', { p_angebot: id, p_grund: grund });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Record<string, unknown>;
  return {
    status: d.status === 'Entwurf' ? 'Entwurf' : 'Versendet',
    baustelle: typeof d.baustelle === 'string' ? d.baustelle : null,
    baustelleId: typeof d.baustelle_id === 'string' ? d.baustelle_id : null,
    ergebnis: (['geloescht', 'abgeschlossen', 'war_abgeschlossen', 'nachtrag_entfernt'] as const).find((e) => e === d.ergebnis) ?? 'keine',
    wiederOffen: Array.isArray(d.wieder_offen) ? d.wieder_offen.map(String) : [],
  };
}
