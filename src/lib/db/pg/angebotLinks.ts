/**
 * Annahme-Links der Angebote (M02a, A06) — auf Postgres.
 *
 * Alles läuft über Funktionen der Datenbank: geschrieben wird die Tabelle
 * von niemandem direkt (`angebot_links` hat keine Schreibregel), und den
 * Zustand eines Links rechnet sie aus derselben Quelle, die dem Kunden
 * antwortet (`app.angebot_link_zustand`). So kann das Büro nicht „offen“
 * sehen, während der Kunde „nicht mehr gültig“ liest.
 */
import type { Abrechnungsart } from '@/types';
import { derClient } from './kern';
import { zeileAlsObjekt } from './felder';

/**
 * Der Zustand eines Links:
 * - `offen` — der Kunde kann annehmen oder ablehnen,
 * - `angenommen`, `abgelehnt` — der Kunde hat entschieden,
 * - `widerrufen` — von der Führung oder durch einen neuen Link,
 * - `abgelaufen` — nach dem letzten Gültigkeitstag,
 * - `gegenstandslos` — das Angebot ist nicht mehr versendet (intern
 *   angenommen, abgelehnt, ersetzt) oder eine andere Fassung angenommen,
 * - `geaendert` — das Angebot wurde nach dem Erzeugen geändert,
 * - `neuere_fassung` — nach dem Link entstand eine weitere Fassung (A4),
 * - `zurueckgenommen` — angenommen, dann vom Betrieb zurückgenommen (N-A-1),
 * - `vertrag_widerrufen` — der Kunde hat über „Vertrag widerrufen“ widerrufen (§ 13a FAGG).
 */
export type AngebotLinkZustand =
  | 'offen' | 'angenommen' | 'abgelehnt' | 'widerrufen' | 'abgelaufen' | 'gegenstandslos' | 'geaendert' | 'neuere_fassung'
  | 'zurueckgenommen' | 'vertrag_widerrufen';

/** Ist eine (Eingangs-)Bestätigung beim Mailserver angekommen? Aus dem Protokoll des Belegversands. */
export interface MailStand {
  zustand: 'laeuft' | 'versendet' | 'gescheitert';
  am?: string | null;
  fehler?: string | null;
}

export interface AngebotLink {
  id: string;
  quoteId: string;
  abrechnung: Abrechnungsart;
  /** Der Vorsatz der Baustellennummer; leer heißt „ohne Vorsatz“. */
  praefix: string;
  /** Letzter gültiger Tag (Wien), `JJJJ-MM-TT`. */
  gueltigBis: string;
  /** Prüfsumme des Stands, den der Kunde sieht (SHA-256, hex). */
  schnappschussHash: string;
  erzeugtAm: number;
  erzeugtVonName?: string;
  widerrufenAm?: number;
  widerrufenVonName?: string;
  angenommenAm?: number;
  angenommenName?: string;
  /** PNG als Data-URL. */
  angenommenUnterschrift?: string;
  abgelehntAm?: number;
  abgelehntName?: string;
  abgelehntGrund?: string;
  zuerstGeoeffnetAm?: number;
  zuletztGeoeffnetAm?: number;
  geoeffnetAnzahl: number;
  /** Wann die Führung per Push davon erfuhr (genau einmal je Entscheidung). */
  gemeldetAm?: number;
  /** Wann jemand aus der Führung das angenommene Angebot geöffnet hat — bis dahin steht es auf der Startseite. */
  gesehenAm?: number;
  zustand: AngebotLinkZustand;
  /** Die Fassung, die nach dem Link entstand und ihn überholt (A4) — sonst leer. */
  neuereFassung?: string | null;
  /**
   * Die Baustelle eines anderen Kunden, der das Angebot zugeordnet ist
   * (Durchsicht 23.11.2026, A-3) — dann gilt der Link nicht mehr, und die
   * Akte sagt warum. Sonst leer.
   */
  fremdeBaustelle?: { nummer: string; kunde: string } | null;
  /** 1 = vor den Rechtstexten (zeigt sich wie bisher), 2 = mit `recht` im Schnappschuss (K-4). */
  fassung?: number;
  /** Galt der Kunde beim Erzeugen als Verbraucher? */
  verbraucher?: boolean;
  /** Beruht die Belehrung im Link noch auf dem Muster bis 30.09.2026? Der Link behält sie (Prüfsumme). */
  belehrungVeraltet?: boolean | null;
  mitAgb?: boolean;
  angenommenEmail?: string | null;
  rechtstexteGelesen?: boolean | null;
  /** Verlangen nach § 10 FAGG — leer: kein Verbraucher oder alter Weg. */
  vorzeitigVerlangt?: boolean | null;
  /** Letzter Tag der Rücktrittsfrist (`JJJJ-MM-TT`), bei Verbrauchern. */
  fristEnde?: string | null;
  /** Bis wann der Kunde noch über die Seite widerrufen kann. */
  widerrufBis?: string | null;
  zurueckgenommenAm?: string | null;
  vertragWiderrufenAm?: number;
  widerrufName?: string | null;
  widerrufEmail?: string | null;
  bestaetigung?: MailStand | null;
  widerrufBestaetigung?: MailStand | null;
}

/** Was beim Erzeugen zurückkommt — der Schlüssel im Klartext, das einzige Mal. */
export interface NeuerAngebotLink {
  id: string;
  schluessel: string;
  gueltigBis: string;
}

/**
 * Die Links eines Angebots, der jüngste zuerst. Ein lesender Aufruf
 * (`stable`) — er steht in `LESENDE_FUNKTIONEN` und endet bei Stillstand.
 */
export async function listAngebotLinks(angebotId: string): Promise<AngebotLink[]> {
  const { data, error } = await derClient().rpc('angebot_links_stand', { p_angebot: angebotId });
  if (error) throw new Error(error.message);
  const zeilen = data as Record<string, unknown>[] | null;
  return (zeilen ?? []).map((z) => {
    const l = zeileAlsObjekt<AngebotLink>('angebot_links', z);
    return { ...l, geoeffnetAnzahl: Number(l.geoeffnetAnzahl ?? 0) };
  });
}

/**
 * Einen Link erzeugen. Ein Entwurf ist danach versendet, ein offener
 * älterer Link widerrufen. Ohne Gültigkeit gilt der Link bis zur Bindefrist
 * des Angebots (höchstens ein Jahr), liegt sie zurück 30 Tage.
 */
export async function angebotLinkErzeugen(
  angebotId: string,
  o: { abrechnung: Abrechnungsart; praefix: string; gueltigBis?: string | null },
): Promise<NeuerAngebotLink> {
  const { data, error } = await derClient().rpc('angebot_link_erzeugen', {
    p_angebot: angebotId,
    p_abrechnung: o.abrechnung,
    p_praefix: o.praefix,
    p_gueltig_bis: o.gueltigBis || null,
  });
  if (error) throw new Error(error.message);
  const d = data as { id: string; schluessel: string; gueltig_bis: string } | null;
  if (!d?.schluessel) throw new Error('Der Link konnte nicht erzeugt werden.');
  return { id: d.id, schluessel: d.schluessel, gueltigBis: d.gueltig_bis };
}

/** Einen offenen Link widerrufen; ein schon widerrufener bleibt es. */
export async function angebotLinkWiderrufen(linkId: string): Promise<void> {
  const { error } = await derClient().rpc('angebot_link_widerrufen', { p_link: linkId });
  if (error) throw new Error(error.message);
}

/** Ein über den Link angenommenes Angebot, das die Führung noch nicht geöffnet hat (höchstens 7 Tage). */
export interface UeberLinkAngenommen {
  link: string;
  angebot: string;
  nummer: string;
  kunde: string;
  baustelle?: string;
  baustelleId?: string;
  /** Millisekunden. */
  angenommenAm: number;
  name?: string;
}

/** Für die Startseite der Führung — ein lesender Aufruf (`stable`, `LESENDE_FUNKTIONEN`). */
export async function listUeberLinkAngenommen(): Promise<UeberLinkAngenommen[]> {
  const { data, error } = await derClient().rpc('angebot_links_neu_angenommen');
  if (error) throw new Error(error.message);
  return ((data as Record<string, unknown>[] | null) ?? []).map((z) => ({
    link: String(z.link),
    angebot: String(z.angebot),
    nummer: String(z.nummer ?? ''),
    kunde: String(z.kunde ?? ''),
    ...(typeof z.baustelle === 'string' && z.baustelle ? { baustelle: z.baustelle } : {}),
    ...(typeof z.baustelle_id === 'string' ? { baustelleId: z.baustelle_id } : {}),
    angenommenAm: Date.parse(String(z.angenommen_am)),
    ...(typeof z.name === 'string' ? { name: z.name } : {}),
  }));
}

/** Die Führung hat das angenommene Angebot geöffnet — der Hinweis auf der Startseite geht. */
export async function angebotLinkGesehen(linkId: string): Promise<void> {
  const { error } = await derClient().rpc('angebot_link_gesehen', { p_link: linkId });
  if (error) throw new Error(error.message);
}

/** Ein Widerruf über den Link, dessen Annahme noch steht — für die Startseite. */
export interface OffenerWiderruf {
  link: string;
  angebot: string;
  nummer: string;
  kunde: string;
  baustelle?: string;
  baustelleId?: string;
  /** Millisekunden. */
  widerrufenAm: number;
  name?: string;
}

/** Lesend (`stable`, `LESENDE_FUNKTIONEN`): bis die Führung die Annahme zurücknimmt. */
export async function listOffeneWiderrufe(): Promise<OffenerWiderruf[]> {
  const { data, error } = await derClient().rpc('angebot_widerrufe_offen');
  if (error) throw new Error(error.message);
  return ((data as Record<string, unknown>[] | null) ?? []).map((z) => ({
    link: String(z.link),
    angebot: String(z.angebot),
    nummer: String(z.nummer ?? ''),
    kunde: String(z.kunde ?? ''),
    ...(typeof z.baustelle === 'string' && z.baustelle ? { baustelle: z.baustelle } : {}),
    ...(typeof z.baustelle_id === 'string' ? { baustelleId: z.baustelle_id } : {}),
    widerrufenAm: Date.parse(String(z.widerrufen_am)),
    ...(typeof z.name === 'string' ? { name: z.name } : {}),
  }));
}

/** Eine Gruppe offener Angebote zum Nachfassen: die Zahl über alle, die Zeilen nur die ältesten. */
export interface AngebotsGruppe {
  anzahl: number;
  /** `seit`: Ende der Bindefrist, beim Entwurf der Tag, an dem er angelegt wurde. */
  zeilen: { id: string; nummer: string; kunde: string; seit: string }[];
}

/** Offene Angebote zum Nachfassen (`angebote_offen_stand`, A-16) — kein Angebot steht in zwei Gruppen. */
export interface AngeboteOffenStand {
  /** Versendet, die Bindefrist ist vorbei. */
  abgelaufen: AngebotsGruppe;
  /** Versendet, die Bindefrist endet heute oder in den nächsten sieben Tagen. */
  bald: AngebotsGruppe;
  /** Entwurf, vor mehr als sieben Tagen angelegt. */
  entwurf: AngebotsGruppe;
}

/**
 * Steht hier und nicht bei den Angeboten, weil die Startseite diese Datei
 * ohnehin lädt: der ganze Zugriff auf Angebote käme sonst mit jedem Öffnen mit.
 */
export async function angeboteOffenStand(heute: string, anzahl: number): Promise<AngeboteOffenStand | undefined> {
  const { data, error } = await derClient().rpc('angebote_offen_stand', { p_heute: heute, p_anzahl: anzahl });
  // Die App ist schon neu, die Datenbank noch nicht: dann gibt es das Thema einfach noch nicht.
  if (error?.code === 'PGRST202') return undefined;
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Partial<AngeboteOffenStand>;
  const leer: AngebotsGruppe = { anzahl: 0, zeilen: [] };
  return { abgelaufen: d.abgelaufen ?? leer, bald: d.bald ?? leer, entwurf: d.entwurf ?? leer };
}

/** Für die Planung: die Rücktrittsfrist eines Verbrauchers, der ohne Verlangen nach § 10 annahm (oder widerrief). */
export interface Ruecktrittsfrist {
  angebot: string;
  angenommenAm: string;
  fristEnde: string;
  fruehesterBeginn: string;
  verlangt: boolean;
  widerrufenAm?: string | null;
}

export async function baustelleRuecktrittsfrist(baustelle: string): Promise<Ruecktrittsfrist[]> {
  const { data, error } = await derClient().rpc('baustelle_ruecktrittsfrist', { p_baustelle: baustelle });
  if (error) throw new Error(error.message);
  return ((data as Record<string, unknown>[] | null) ?? []).map((z) => ({
    angebot: String(z.angebot ?? ''),
    angenommenAm: String(z.angenommen_am ?? ''),
    fristEnde: String(z.frist_ende ?? ''),
    fruehesterBeginn: String(z.fruehester_beginn ?? ''),
    verlangt: z.verlangt === true,
    widerrufenAm: typeof z.widerrufen_am === 'string' ? z.widerrufen_am : null,
  }));
}

/**
 * Eine gescheiterte (Eingangs-)Bestätigung noch einmal senden — über die
 * Edge Function `angebot-annahme`, mit der Anmeldung der Person (die
 * Datenbank prüft, dass sie zur Führung gehört).
 */
export async function bestaetigungErneut(linkId: string, art: 'annahme' | 'widerruf'): Promise<void> {
  const { error } = await derClient().functions.invoke('angebot-annahme', {
    body: { aktion: 'bestaetigung_erneut', link: linkId, art },
  });
  if (error) {
    const rumpf = await (error as { context?: Response }).context?.json?.().catch(() => undefined) as { grund?: string } | undefined;
    throw new Error(rumpf?.grund ?? error.message);
  }
}

/** Die Geschäftsbedingungen als PDF hochladen (nur die Spitze) — Base64 ohne Kopf. */
export async function annahmeAgbSpeichern(name: string, inhaltBase64: string): Promise<{ sha256: string; name: string; bytes: number }> {
  const { data, error } = await derClient().rpc('annahme_agb_speichern', { p_name: name, p_inhalt: inhaltBase64 });
  if (error) throw new Error(error.message);
  return data as { sha256: string; name: string; bytes: number };
}

/** Eine AGB-Datei des Betriebs lesen (lesend). */
export async function annahmeAgbDatei(sha256: string): Promise<{ name: string; bytes: number; inhalt: string }> {
  const { data, error } = await derClient().rpc('annahme_agb_datei', { p_sha256: sha256 });
  if (error) throw new Error(error.message);
  return data as { name: string; bytes: number; inhalt: string };
}

/** Name und Größe einer AGB-Datei — ohne den Inhalt (die Spalte ist für Konten nicht lesbar). */
export async function annahmeAgbKopf(sha256: string): Promise<{ name: string; bytes: number } | null> {
  const { data, error } = await derClient().from('annahme_agb_dateien').select('name, bytes').eq('sha256', sha256).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { name: String(data.name), bytes: Number(data.bytes) } : null;
}
