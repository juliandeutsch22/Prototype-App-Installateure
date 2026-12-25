/**
 * Die Bestellung beim Großhändler als Beleg (M-9, `20261230070000`).
 *
 * „Bestellt“ legt ihn an — Nummer, festgehaltener Stand, und die Zeilen der
 * Einkaufsliste hängen daran. Geliefert, storniert und umterminiert wird
 * weiter je Zeile (`pg/einkauf.ts`).
 */
import type { EinkaufsZeile } from '@/features/orders/einkauf';
import { abfragen, derClient } from './kern';

export type Lieferort = 'lager' | 'baustelle' | 'abholung';

export interface NeueBestellung {
  /** Je geöffnetem Fenster eine: nach verlorener Antwort kommt der Beleg von vorhin, kein zweiter. */
  vorgang: string;
  supplierId: string;
  zeilen: readonly EinkaufsZeile[];
  lieferort: Lieferort;
  lieferortText?: string;
  /** JJJJ-MM-TT — steht auf der Bestellung. */
  wunschtermin?: string;
  /** JJJJ-MM-TT — den Termin hat der Großhändler schon genannt; er steht an den Zeilen. */
  liefertermin?: string;
}

/**
 * `veraltet`: inzwischen hat jemand eine der Zeilen bestellt oder geändert —
 * es ist nichts geschehen. `ohneBeleg`: die Datenbank kennt Bestellungen noch
 * nicht (die App kann kurz vor ihr draußen sein); dann wird wie bisher markiert.
 */
export type BestellErgebnis = { art: 'bestellt'; id: string; nummer: string } | { art: 'veraltet' } | { art: 'ohneBeleg' };

export async function bestellungAnlegen(b: NeueBestellung): Promise<BestellErgebnis> {
  const { data, error } = await derClient().rpc('bestellung_anlegen', {
    p_vorgang: b.vorgang,
    p_supplier: b.supplierId,
    p_zeilen: b.zeilen.map((z) => ({
      artikelnummer: z.artikelnummer ?? null,
      bezeichnung: z.bezeichnung,
      // Zusammengezählt in der App: 0,1 + 0,2 soll der Datenbank 0,3 heißen, sonst gilt die Liste als überholt.
      menge: Math.round(z.menge * 1000) / 1000,
      einheit: z.einheit ?? null,
      kommissionen: z.kommissionen,
      anmerkung: z.anmerkungen.join('; ') || null,
      anforderungen: z.anforderungen,
      posten: z.posten,
    })),
    p_lieferort: b.lieferort,
    p_lieferort_text: b.lieferortText?.trim() || null,
    p_wunschtermin: b.wunschtermin || null,
    p_liefertermin: b.liefertermin || null,
  });
  if (error?.code === 'PGRST202') return { art: 'ohneBeleg' };
  if (error) throw new Error(error.message);
  const d = data as { ergebnis: 'bestellt' | 'veraltet'; id?: string; nummer?: string };
  return d.ergebnis === 'bestellt' ? { art: 'bestellt', id: d.id!, nummer: d.nummer! } : { art: 'veraltet' };
}

/** Der Liefertermin der ganzen Bestellung — am Beleg und an jeder Zeile, die noch kommt. */
export async function bestellungTerminSetzen(id: string, termin: string | null): Promise<void> {
  const { error } = await derClient().rpc('bestellung_termin_setzen', { p_bestellung: id, p_termin: termin || null });
  if (error) throw new Error(error.message);
}

export interface BestellungKurz {
  id: string;
  nummer: string;
  lieferant: string;
  /** Millisekunden. */
  bestelltAm: number;
  besteller: string | null;
  bestaetigterTermin: string | null;
  positionen: number;
  /** Positionen, von denen noch etwas kommt. */
  offen: number;
  /** Ganz stornierte Positionen. */
  storniert: number;
}

export async function bestellungenListe(anzahl: number, suche = ''): Promise<{ gesamt: number; zeilen: BestellungKurz[] }> {
  const { data, error } = await derClient().rpc('bestellungen_liste', { p_anzahl: anzahl, p_suche: suche.trim() || null });
  if (error?.code === 'PGRST202') return { gesamt: 0, zeilen: [] };
  if (error) throw new Error(error.message);
  const d = data as { gesamt: number; zeilen: Array<Record<string, unknown>> };
  return {
    gesamt: Number(d.gesamt),
    zeilen: d.zeilen.map((z) => ({
      id: String(z.id), nummer: String(z.nummer), lieferant: String(z.lieferant),
      bestelltAm: new Date(String(z.bestellt_am)).getTime(),
      besteller: (z.besteller as string | null) ?? null,
      bestaetigterTermin: (z.bestaetigter_termin as string | null) ?? null,
      positionen: Number(z.positionen), offen: Number(z.offen), storniert: Number(z.storniert),
    })),
  };
}

export interface BestellungZeile {
  id: string;
  position: number;
  artikelnummer: string | null;
  bezeichnung: string;
  menge: number;
  einheit: string | null;
  kommissionen: string[];
  anmerkung: string | null;
  storniert: number;
  stornoGrund: string | null;
  geliefert: number;
  offen: number;
}

export interface Bestellung {
  id: string;
  nummer: string;
  supplierId: string | null;
  lieferantName: string;
  lieferantKundennummer: string | null;
  lieferantKontakt: string | null;
  lieferantEmail: string | null;
  lieferort: Lieferort;
  lieferortText: string | null;
  wunschtermin: string | null;
  bestaetigterTermin: string | null;
  /** Millisekunden. */
  bestelltAm: number;
  bestellerName: string | null;
  ausstellerStand: string | null;
  zeilen: BestellungZeile[];
}

export async function bestellungLaden(id: string): Promise<Bestellung> {
  const { data, error } = await derClient().rpc('bestellung_laden', { p_bestellung: id });
  if (error) throw new Error(error.message);
  const b = data as Record<string, unknown> & { zeilen: Array<Record<string, unknown>> };
  const text = (w: unknown) => (w == null ? null : String(w));
  return {
    id: String(b.id), nummer: String(b.nummer), supplierId: text(b.supplier_id),
    lieferantName: String(b.lieferant_name), lieferantKundennummer: text(b.lieferant_kundennummer),
    lieferantKontakt: text(b.lieferant_kontakt), lieferantEmail: text(b.lieferant_email),
    lieferort: b.lieferort as Lieferort, lieferortText: text(b.lieferort_text),
    wunschtermin: text(b.wunschtermin), bestaetigterTermin: text(b.bestaetigter_termin),
    bestelltAm: new Date(String(b.bestellt_am)).getTime(), bestellerName: text(b.besteller_name),
    ausstellerStand: text(b.aussteller_stand),
    zeilen: b.zeilen.map((z) => ({
      id: String(z.id), position: Number(z.position), artikelnummer: text(z.artikelnummer), bezeichnung: String(z.bezeichnung),
      menge: Number(z.menge), einheit: text(z.einheit), kommissionen: (z.kommissionen as string[] | null) ?? [],
      anmerkung: text(z.anmerkung), storniert: Number(z.storniert), stornoGrund: text(z.storno_grund),
      geliefert: Number(z.geliefert), offen: Number(z.offen),
    })),
  };
}

/** Nummer und Datum zu den Bestellungen, die an offenen Zeilen hängen. */
export async function bestellNummern(companyId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const eindeutig = [...new Set(ids)];
  if (eindeutig.length === 0) return new Map();
  const zeilen = await abfragen<{ id: string; nummer: string }>('bestellungen', companyId, {
    wo: [{ art: 'in', feld: 'id', werte: eindeutig }], grenze: eindeutig.length, spalten: 'id, nummer',
  });
  return new Map(zeilen.map((z) => [z.id, z.nummer]));
}

/**
 * Wohin zuletzt ins Lager geliefert wurde — der Vorschlag für das nächste
 * Mal. Das Lager muss nicht an der Firmenanschrift liegen.
 */
export async function letzteLageranschrift(companyId: string): Promise<string | null> {
  const [letzte] = await abfragen<{ id: string; lieferortText?: string | null }>('bestellungen', companyId, {
    wo: [{ art: 'gleich', feld: 'lieferort', wert: 'lager' }],
    sortiere: { feld: 'bestelltAm', absteigend: true }, grenze: 1, spalten: 'id, lieferort_text',
  });
  return letzte?.lieferortText ?? null;
}
