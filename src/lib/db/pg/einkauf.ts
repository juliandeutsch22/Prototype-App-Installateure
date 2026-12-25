/**
 * Lager und Einkauf — was aus dem Regal kommt und was beim Grosshändler
 * bestellt wird.
 *
 * Die Anforderung des Monteurs bleibt dabei EINE Zeile mit ihrem Status; hier
 * kommt nur hinzu, woher das Material kommt. „Abholbereit" bleibt der
 * Moment, in dem der Monteur seine Meldung bekommt.
 */
import type { EinkaufPosten, Material, MaterialOrder } from '@/types';
import { abfragen, anlegen, aendern, derClient, type WithId } from './kern';
import { eigeneAenderung } from '../eigeneAenderung';
import { mitNummern, nummernTreffer, type MitNummer } from './nummernSuche';
import { katalogSuchenOhneAusgelaufene } from './materials';

const ANFORDERUNGEN = 'material_orders';

/** Ein Grosshändler, so weit die Einkaufsliste ihn braucht. */
export interface Grosshaendler {
  companyId: string;
  name: string;
  customerNumber?: string | null;
  contactLine?: string | null;
  /** Wohin Bestellungen gehen — meist der Vertreter. */
  bestellEmail?: string | null;
  active: boolean;
}

/** Wie viele Grosshändler ein Betrieb führt — eine Handvoll, nicht tausend. */
const GROSSHAENDLER_GRENZE = 200;

export function listGrosshaendler(companyId: string): Promise<WithId<Grosshaendler>[]> {
  return abfragen<Grosshaendler>('suppliers', companyId, {
    sortiere: { feld: 'name' },
    grenze: GROSSHAENDLER_GRENZE,
  });
}

export type GrosshaendlerDaten = Pick<Grosshaendler, 'name' | 'customerNumber' | 'contactLine' | 'bestellEmail'>;

export async function grosshaendlerSpeichern(
  companyId: string,
  id: string | null,
  daten: GrosshaendlerDaten,
  /** Nur beim Anlegen: je geöffnetem Formular eine (siehe `anlegen`). */
  kennung?: string,
): Promise<string> {
  // Leere Felder als NULL: „keine Kundennummer" ist nicht die Kundennummer „".
  const sauber: Record<string, unknown> = {
    name: daten.name.trim(),
    customerNumber: daten.customerNumber?.trim() || null,
    contactLine: daten.contactLine?.trim() || null,
    bestellEmail: daten.bestellEmail?.trim() || null,
  };
  if (id) {
    await aendern('suppliers', id, sauber);
    return id;
  }
  return anlegen('suppliers', companyId, { ...sauber, active: true }, undefined, kennung);
}

/**
 * Der Stand, auf dem eine Zeile noch stehen muss, damit eine Aktion sie
 * ändert (Runde 7, R7-M3). Die Bedingung steht in der Abfrage selbst, nicht
 * davor in der Ansicht — zwei Personen am selben Stand sähen sonst beide
 * „noch nicht bestellt“, und der veraltete Tab überschriebe den neuen.
 */
interface Erwartet {
  /** Noch nicht beim Großhändler bestellt. */
  nurUnbestellt?: boolean;
  /** `null`: noch nicht entschieden, ob Lager oder Einkauf. */
  beschaffung?: 'lager' | 'einkauf' | null;
  status?: MaterialOrder['status'];
  /** Noch keinem Großhändler zugeordnet. */
  ohneGrosshaendler?: boolean;
  /** Noch nicht abgeholt und verbucht — der Bestand ist noch nicht abgezogen. */
  nurUnverbucht?: boolean;
}

/**
 * Mehrere Anforderungen auf einmal ändern — nur die, die noch auf dem
 * erwarteten Stand stehen. Zurück kommen die Kennungen der geänderten
 * Zeilen: weniger als gewünscht heißt, jemand anderes war schneller.
 */
async function schreiben(
  ids: string[],
  werte: Record<string, unknown>,
  erwartet: Erwartet = {},
): Promise<string[]> {
  if (ids.length === 0) return [];
  let q = derClient().from(ANFORDERUNGEN).update(werte).in('id', ids);
  if (erwartet.nurUnbestellt) q = q.is('bestellt_am', null);
  if (erwartet.beschaffung === null) q = q.is('beschaffung', null);
  else if (erwartet.beschaffung) q = q.eq('beschaffung', erwartet.beschaffung);
  if (erwartet.status) q = q.eq('status', erwartet.status);
  if (erwartet.ohneGrosshaendler) q = q.is('supplier_id', null);
  if (erwartet.nurUnverbucht) q = q.eq('processed', false);
  const { data, error } = await q.select('id');
  if (error) throw new Error(error.message);
  eigeneAenderung(ANFORDERUNGEN);
  return ((data ?? []) as { id: string }[]).map((z) => String(z.id));
}

/**
 * Liegt im Regal: gleich abholbereit.
 *
 * Der Statuswechsel ist es, der dem Monteur die Meldung schickt — dieselbe
 * wie bisher, wenn jemand „Abholbereit" wählte. Nur solange noch nicht
 * entschieden ist, woher das Material kommt (und, wenn genannt, auf dem
 * Stand `status`). `false`: inzwischen hat jemand anderes entschieden.
 */
export async function ausLager(orderId: string, status?: MaterialOrder['status']): Promise<boolean> {
  const geaendert = await schreiben(
    [orderId],
    { beschaffung: 'lager', status: 'Abholbereit' },
    { beschaffung: null, status },
  );
  return geaendert.length > 0;
}

/**
 * TEILWEISE AUS DEM LAGER (M5, 16.11.2026): `menge` wird abholbereit, der
 * Rest bleibt offen oder geht auf die Einkaufsliste (beim Großhändler
 * `supplierId`). Eine Zeile wird dazu geteilt (`anforderung_aus_lager`).
 * Reicht das Freie nicht, meldet die Datenbank es mit Zahlen. `false`:
 * inzwischen hat jemand anderes entschieden.
 */
export async function ausLagerTeil(
  orderId: string,
  status: MaterialOrder['status'],
  menge: number,
  rest: 'offen' | 'einkauf',
  supplierId: string | null,
  /** Die angeforderte Menge, wie die Ansicht sie zeigt — steht dort inzwischen eine andere, wird nichts gebucht. */
  erwartet: number,
): Promise<boolean> {
  const { data, error } = await derClient().rpc('anforderung_aus_lager', {
    p_id: orderId, p_status: status, p_menge: menge, p_rest: rest, p_supplier: supplierId, p_erwartet: erwartet,
  });
  if (error) throw new Error(error.message);
  return (data as { ergebnis?: string } | null)?.ergebnis === 'geaendert';
}

/**
 * Nicht im Lager: auf die Einkaufsliste, beim gewählten Grosshändler —
 * dieselbe Bedingung wie „Aus Lager“.
 *
 * `von: 'lager'`: schon aus dem Lager zugesagt, aber das Regal gibt es doch
 * nicht her. Die Zusage fällt mit dem Wechsel auf „einkauf“ weg
 * (`lager_zugesagt` zählt sie nicht mehr).
 *
 * Immer nur, solange nichts abgeholt und verbucht ist (M-14): eine
 * zurückgesetzte, schon abgeholte Zeile würde sonst ein zweites Mal
 * bestellt, und „Geliefert“ wie „Stornieren“ übersprängen sie danach.
 */
export async function aufEinkaufsliste(
  orderId: string,
  supplierId: string | null,
  status?: MaterialOrder['status'],
  von: 'lager' | null = null,
): Promise<boolean> {
  const geaendert = await schreiben(
    [orderId],
    { beschaffung: 'einkauf', supplier_id: supplierId, status: 'In Bearbeitung' },
    { beschaffung: von, status, nurUnverbucht: true },
  );
  return geaendert.length > 0;
}

/**
 * Zurück von der Liste — nur solange nicht bestellt.
 *
 * Was schon beim Grosshändler liegt, kommt; es wieder zu „Offen" zu machen,
 * hiesse, eine Lieferung zu erwarten, von der die App nichts mehr weiss.
 */
export async function vonEinkaufslisteNehmen(orderId: string): Promise<boolean> {
  const geaendert = await schreiben(
    [orderId],
    { beschaffung: null, supplier_id: null, status: 'Offen' },
    { nurUnbestellt: true, beschaffung: 'einkauf' },
  );
  return geaendert.length > 0;
}

/** Einen Grosshändler zuordnen — für Zeilen, die noch keinen haben. Zurück: wie viele. */
export async function grosshaendlerZuordnen(orderIds: string[], supplierId: string): Promise<number> {
  return (await schreiben(orderIds, { supplier_id: supplierId }, { ohneGrosshaendler: true })).length;
}

/**
 * Die Liste ist hinaus: diese Zeilen sind bestellt. Zurück kommen die
 * Kennungen, die DIESER Aufruf bestellt hat — nur an ihnen darf danach der
 * Liefertermin stehen, nicht an denen, die jemand anderes bestellt hat.
 */
export function alsBestelltMarkieren(orderIds: string[]): Promise<string[]> {
  return schreiben(
    orderIds,
    { bestellt_am: new Date().toISOString() },
    { nurUnbestellt: true, beschaffung: 'einkauf' },
  );
}

/**
 * Die Ware ist da: Bestand hinein, Anforderung abholbereit.
 *
 * Als EIN Aufruf (`einkauf_geliefert`): zweimal gedrückt bucht nicht zweimal
 * ein, und Bestand und Status laufen nie auseinander.
 *
 * `mengen` (M-4, N-M-1): je eigenem Posten, dessen Einheit von der seines
 * Artikels abweicht, die gekommene Menge in der Einheit des Artikels. Nur
 * mitgeschickt, wenn es solche gibt — sonst bleibt der Aufruf, wie er war.
 */
export async function geliefert(
  orderIds: string[], ortId?: string, lieferschein?: string, mengen?: Readonly<Record<string, number>>,
): Promise<number> {
  if (orderIds.length === 0) return 0;
  // Der Zielort (M04a) nur, wenn einer gewählt ist — ins Hauptlager der Aufruf wie bisher.
  const { data, error } = await derClient().rpc('einkauf_geliefert', {
    p_ids: orderIds,
    ...(ortId ? { p_ort: ortId } : {}),
    ...(lieferschein?.trim() ? { p_lieferschein: lieferschein.trim() } : {}),
    ...(mengen && Object.keys(mengen).length > 0 ? { p_mengen: mengen } : {}),
  });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/**
 * TEILLIEFERUNG (M4, 16.11.2026): `menge` einer bestellten Zeile ist da —
 * der Teil wird gebucht, der Rest bleibt bestellt (`einkauf_teillieferung`).
 * Mit der ganzen Menge wie „Geliefert“. `false`: inzwischen schon geliefert,
 * nicht mehr bestellt — oder die Zeile steht nicht mehr auf `erwartet`.
 *
 * `erwartet` (Prüfung 24.12.2026): die bestellte Menge, wie die Ansicht sie
 * zeigt. Eine Teilbuchung ändert nur die Menge der Zeile; ohne diesen
 * Vergleich buchte ein zweiter Versuch nach verlorener Antwort noch einmal.
 *
 * `mengeArtikel` (M-4, N-M-1): bei einem Posten, dessen Einheit von der
 * seines Artikels abweicht, was davon in der Einheit des Artikels in den
 * Bestand geht; `menge` teilt dann den Posten in seiner eigenen Einheit.
 */
export async function teillieferung(
  id: string, menge: number, erwartet: number, lieferschein?: string, ortId?: string, mengeArtikel?: number,
): Promise<boolean> {
  const { data, error } = await derClient().rpc('einkauf_teillieferung', {
    p_id: id,
    p_menge: menge,
    p_erwartet: erwartet,
    ...(lieferschein?.trim() ? { p_lieferschein: lieferschein.trim() } : {}),
    ...(ortId ? { p_ort: ortId } : {}),
    ...(mengeArtikel != null ? { p_menge_artikel: mengeArtikel } : {}),
  });
  if (error) throw new Error(error.message);
  return (data as { ergebnis?: string } | null)?.ergebnis === 'geliefert';
}

/**
 * BESTELLUNG STORNIEREN (M4): bestellte, noch nicht gelieferte Zeilen mit
 * Grund zurück auf „zu bestellen“ (`einkauf_stornieren`). Zurück: wie viele
 * es traf.
 */
export async function bestellungStornieren(ids: string[], grund: string): Promise<number> {
  if (ids.length === 0) return 0;
  const { data, error } = await derClient().rpc('einkauf_stornieren', { p_ids: ids, p_grund: grund });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/** Artikelnummer und Einheit der Artikel auf der Liste. */
export async function katalogFuer(
  companyId: string,
  materialIds: string[],
): Promise<Map<string, Pick<Material, 'articleNumber' | 'unit' | 'verpackungseinheit'>>> {
  const ids = [...new Set(materialIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const zeilen = await abfragen<Material>('materials', companyId, {
    wo: [{ art: 'in', feld: 'id', werte: ids }],
    grenze: ids.length,
  });
  return new Map(zeilen.map((m) => [m.id, {
    articleNumber: m.articleNumber, unit: m.unit, verpackungseinheit: m.verpackungseinheit ?? null,
  }]));
}

/**
 * Bei welchem Grosshändler ein Artikel auf die Einkaufsliste kommt — als
 * VORSCHLAG.
 *
 * Seit M03a (E03) der günstigste VERGLEICHBARE Lieferant; gibt es keinen
 * (nur ein Lieferant, nicht verifiziert, andere Einheit, veralteter Stand,
 * fehlender Rabattsatz), wie bisher der mit dem jüngsten gültigen Preis: der
 * Katalog, der zuletzt eingespielt wurde. Gewählt wird trotzdem vom
 * Menschen — ein Vorschlag, keine Vorgabe.
 *
 * Über `lieferant_vorschlag`, nicht über die Preisliste selbst: die liest nur,
 * wer Einkaufspreise sehen darf (Testbericht Runde 6, 8.4). Die Einkaufsliste
 * führt auch die Verwaltung ohne diese Freigabe — sie bekommt den
 * Großhändler, keinen Preis. Der Tag ist der in Wien, wie bisher.
 */
export async function lieferantVorschlag(
  _companyId: string,
  materialId: string,
): Promise<string | null> {
  if (!materialId) return null;
  const { data, error } = await derClient().rpc('lieferant_vorschlag', { p_material: materialId });
  if (error) throw new Error(error.message);
  return (data as string | null) ?? null;
}

/** Warum dieser Großhändler vorgeschlagen wird (E03). */
export interface VorschlagGrund {
  supplierId: string;
  /** `guenstigster`: günstigster vergleichbarer Einkaufspreis; `juengster`: zuletzt eingespielter Preis. */
  grund: 'guenstigster' | 'juengster';
  einkaufspreis: number | null;
  /** Gültig ab des Preises (JJJJ-MM-TT). */
  stand: string | null;
}

/**
 * DER GRUND DES VORSCHLAGS (M03a, E03) — „günstigster“ mit Preis oder
 * „zuletzt eingespielt“. Er verrät Einkaufspreise und kommt deshalb nur für
 * die, die sie sehen dürfen (`lieferant_vorschlag_grund` prüft das selbst);
 * die Ansicht fragt nur in diesen Rollen.
 */
export async function lieferantVorschlagGrund(materialId: string): Promise<VorschlagGrund | null> {
  if (!materialId) return null;
  const { data, error } = await derClient().rpc('lieferant_vorschlag_grund', { p_material: materialId });
  if (error) throw new Error(error.message);
  const d = data as { supplier_id: string; grund: VorschlagGrund['grund']; einkaufspreis: number | null; stand: string | null } | null;
  if (!d) return null;
  return {
    supplierId: d.supplier_id,
    grund: d.grund,
    einkaufspreis: d.einkaufspreis == null ? null : Number(d.einkaufspreis),
    stand: d.stand,
  };
}

// ---------------------------------------------------------------------------
// Eigene Posten — Material, das das Büro selbst auf die Liste setzt
// ---------------------------------------------------------------------------

const POSTEN = 'einkauf_posten';

/**
 * Wie viele offene eigene Posten ein Betrieb hat — eine Einkaufsliste, kein
 * Archiv. Gelieferte fallen heraus, und mehr als ein paar Dutzend offene
 * sind schon viel.
 */
const POSTEN_GRENZE = 500;

/** Die offenen eigenen Posten — was noch nicht geliefert ist. */
export function listLagerPosten(companyId: string): Promise<WithId<EinkaufPosten>[]> {
  return abfragen<EinkaufPosten>(POSTEN, companyId, {
    wo: [{ art: 'leer', feld: 'geliefertAm' }],
    sortiere: { feld: 'createdAt' },
    grenze: POSTEN_GRENZE,
  });
}

/**
 * WAS VON DIESEM ARTIKEL NOCH KOMMT (M12): offene Zeilen der Einkaufsliste —
 * Anforderungen und eigene Posten, noch nicht geliefert. Der Wareneingang im
 * Lager bietet die bestellten davon an und erledigt sie mit; dazu die in den
 * letzten Tagen schon als geliefert gebuchten, damit niemand eine Lieferung
 * ein zweites Mal einbucht.
 *
 * Die Grenze ist großzügig: offene Bestellungen eines Artikels sind eine
 * Handvoll, nicht hundert.
 */
const JE_ARTIKEL_GRENZE = 100;
/** Wie weit „schon geliefert“ zurückreicht — eine Lieferung, die man noch auspackt. */
export const GELIEFERT_ZURUECK_TAGE = 14;

export async function lieferungenFuerArtikel(
  companyId: string,
  materialId: string,
  jetzt = Date.now(),
): Promise<{
  anforderungen: WithId<MaterialOrder>[];
  posten: WithId<EinkaufPosten>[];
  geliefert: Array<WithId<MaterialOrder> | WithId<EinkaufPosten>>;
}> {
  const seit = new Date(jetzt - GELIEFERT_ZURUECK_TAGE * 86_400_000).toISOString();
  const [anforderungen, posten, angeliefert, postenGeliefert] = await Promise.all([
    abfragen<MaterialOrder>(ANFORDERUNGEN, companyId, {
      wo: [
        { art: 'gleich', feld: 'materialId', wert: materialId },
        { art: 'gleich', feld: 'beschaffung', wert: 'einkauf' },
        { art: 'gleich', feld: 'transactionType', wert: 'order' },
        { art: 'gleich', feld: 'processed', wert: false },
        { art: 'leer', feld: 'geliefertAm' },
      ],
      sortiere: { feld: 'createdAt' },
      grenze: JE_ARTIKEL_GRENZE,
    }),
    abfragen<EinkaufPosten>(POSTEN, companyId, {
      wo: [
        { art: 'gleich', feld: 'materialId', wert: materialId },
        { art: 'leer', feld: 'geliefertAm' },
      ],
      sortiere: { feld: 'createdAt' },
      grenze: JE_ARTIKEL_GRENZE,
    }),
    abfragen<MaterialOrder>(ANFORDERUNGEN, companyId, {
      wo: [
        { art: 'gleich', feld: 'materialId', wert: materialId },
        { art: 'gleich', feld: 'beschaffung', wert: 'einkauf' },
        { art: 'ab', feld: 'geliefertAm', wert: seit },
      ],
      sortiere: { feld: 'geliefertAm', absteigend: true },
      grenze: JE_ARTIKEL_GRENZE,
    }),
    abfragen<EinkaufPosten>(POSTEN, companyId, {
      wo: [
        { art: 'gleich', feld: 'materialId', wert: materialId },
        { art: 'ab', feld: 'geliefertAm', wert: seit },
      ],
      sortiere: { feld: 'geliefertAm', absteigend: true },
      grenze: JE_ARTIKEL_GRENZE,
    }),
  ]);
  return { anforderungen, posten, geliefert: [...angeliefert, ...postenGeliefert] };
}

export type NeuerLagerPosten = Pick<
  EinkaufPosten,
  'materialId' | 'materialName' | 'menge' | 'einheit' | 'supplierId' | 'notiz'
> & { angelegtVonUid: string; angelegtVonName: string };

/** `kennung`: eine je geöffnetem Formular (siehe `anlegen`). */
export function lagerPostenAnlegen(companyId: string, p: NeuerLagerPosten, kennung?: string): Promise<string> {
  return anlegen(POSTEN, companyId, {
    materialId: p.materialId || null,
    materialName: p.materialName.trim(),
    menge: p.menge,
    einheit: p.einheit?.trim() || null,
    supplierId: p.supplierId || null,
    notiz: p.notiz?.trim() || null,
    angelegtVonUid: p.angelegtVonUid,
    angelegtVonName: p.angelegtVonName,
  }, undefined, kennung);
}

/**
 * Posten ändern — wie bei den Anforderungen nur auf dem erwarteten Stand,
 * damit zwei Personen am selben Stand nicht beide „noch nicht bestellt"
 * sehen. Zurück: die Kennungen der geänderten Posten.
 */
async function postenSchreiben(
  ids: string[],
  werte: Record<string, unknown>,
  erwartet: Pick<Erwartet, 'nurUnbestellt' | 'ohneGrosshaendler'> = {},
): Promise<string[]> {
  if (ids.length === 0) return [];
  let q = derClient().from(POSTEN).update(werte).in('id', ids);
  if (erwartet.nurUnbestellt) q = q.is('bestellt_am', null);
  if (erwartet.ohneGrosshaendler) q = q.is('supplier_id', null);
  const { data, error } = await q.select('id');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string }[]).map((z) => String(z.id));
}

/**
 * Von der Liste nehmen — nur, solange nicht bestellt. Zurück: wie viele.
 *
 * Was schon beim Grosshändler liegt, kommt; den Posten zu löschen hiesse,
 * eine Lieferung zu erwarten, von der die App nichts mehr weiss.
 */
export async function lagerPostenLoeschen(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const { data, error } = await derClient().from(POSTEN).delete().in('id', ids).is('bestellt_am', null).select('id');
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}

export async function lagerPostenZuordnen(ids: string[], supplierId: string): Promise<number> {
  return (await postenSchreiben(ids, { supplier_id: supplierId }, { ohneGrosshaendler: true })).length;
}

/** Bestellt — zurück die Kennungen, die DIESER Aufruf bestellt hat. */
export function lagerPostenBestellt(ids: string[]): Promise<string[]> {
  return postenSchreiben(ids, { bestellt_am: new Date().toISOString() }, { nurUnbestellt: true });
}

/**
 * Der erwartete Liefertermin (Nachtest 01.10.2026, Paket B) — für
 * Anforderungen und eigene Posten zugleich. `null` nimmt ihn zurück.
 *
 * Nur an BESTELLTEN Zeilen: die Datenbank weist einen Termin an einer noch
 * nicht bestellten Zeile ab (`…_liefertermin_bestellt`); die Bedingung steht
 * deshalb auch in der Abfrage, damit eine inzwischen zurückgenommene Zeile
 * nicht den ganzen Aufruf scheitern lässt.
 */
export async function lieferterminSetzen(
  anforderungen: string[],
  posten: string[],
  datum: string | null,
): Promise<void> {
  const wert = { liefertermin: datum || null };
  if (anforderungen.length > 0) {
    const { error } = await derClient().from(ANFORDERUNGEN).update(wert)
      .in('id', anforderungen).not('bestellt_am', 'is', null);
    if (error) throw new Error(error.message);
    eigeneAenderung(ANFORDERUNGEN);
  }
  if (posten.length > 0) {
    const { error } = await derClient().from(POSTEN).update(wert)
      .in('id', posten).not('bestellt_am', 'is', null);
    if (error) throw new Error(error.message);
  }
}

/** Wie viele Artikel die Suche zeigt — genug zum Wählen, nicht der Katalog. */
const ARTIKEL_TREFFER = 20;

/**
 * Artikel im Katalog suchen — auf dem Server, nach Name und Artikelnummer.
 *
 * Nicht über das Katalog-Abo der Anforderungen: nach einem Datanorm-Import
 * liegen dort zehntausende Artikel, und die Einkaufsliste braucht zwanzig
 * passende, nicht alle. Ausgelaufene bleiben draussen — der Grosshändler
 * führt sie nicht mehr.
 */
export async function artikelSuchen(
  companyId: string,
  begriff: string,
): Promise<MitNummer<WithId<Material>>[]> {
  void companyId;
  if (!begriff.trim()) return [];
  // M03a: auch über die Nummer eines Großhändlers und die EAN (`nummernSuche.ts`).
  const nummern = await nummernTreffer(begriff, ARTIKEL_TREFFER);
  // Über `katalog_suchen` (L3): mit Zeilenschutz nimmt nur die Datenbankfunktion den Index.
  const zeilen = await katalogSuchenOhneAusgelaufene(begriff, ARTIKEL_TREFFER, [...nummern.keys()]);
  return mitNummern(zeilen, nummern);
}
