/**
 * Baustellen — auf Postgres.
 *
 * Zwei Firestore-Eigenheiten sind beim Umzug weggefallen, beide unten
 * benannt.
 */
import type { Project } from '@/types';
import { PRAEFIX_VORGABE } from '@/lib/praefixe';
import { BAUSTELLEN_AUSWAHL_GRENZE } from '@/lib/listengrenzen';
import { abfragen, abonnieren, anlegen, aendern, derClient, kanalHalten, loeschen, type WithId } from './kern';
import { zeileAlsObjekt } from './felder';
import { rufMitStand, standAus } from './rufMitStand';

const BAUSTELLEN = 'projects';

/**
 * Laufende Baustellen für ein Auswahlfeld, höchstens `max`
 * (`baustellen_auswahl`): zuerst die zugeteilten und geleiteten, dann die in
 * den letzten 90 Tagen gebuchten oder eingeteilten, dann die jüngsten — für
 * `fuer`, sonst für das eigene Konto. Den Betrieb bestimmt die Datenbank.
 *
 * ALS GET, wie die Funktionen der Startseite und der Planung unten:
 * postgrest-js wiederholt nach einem Aussetzer nur GET. Vorher waren es
 * Tabellenabfragen; als POST hieße es schon nach einem einzigen verlorenen
 * Aufruf „konnte nicht geladen werden“.
 */
export async function listActiveProjects(
  _companyId: string, max = BAUSTELLEN_AUSWAHL_GRENZE, fuer?: string,
): Promise<WithId<Project>[]> {
  const { data, error } = await derClient().rpc(
    'baustellen_auswahl',
    // Ohne Person weggelassen: in der Adresse stünde sonst der Text „null“.
    { p_anzahl: max, ...(fuer ? { p_fuer: fuer } : {}) },
    { get: true },
  );
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((z) => zeileAlsObjekt<WithId<Project>>(BAUSTELLEN, z));
}

/**
 * Bestimmte Baustellen, nach Nummer.
 *
 * Die Blockbildung steht hier nicht mehr, sondern in `kern.ts`: Postgres
 * kennt die 30-Werte-Grenze von Firestore nicht, PostgREST hat dafür eine
 * Längengrenze für die Adresse — und keine Stelle hier, an der jemand die
 * Blockgrösse vergisst.
 */
export async function listProjectsByNumbers(companyId: string, numbers: string[]) {
  const eindeutig = [...new Set(numbers.filter(Boolean))];
  if (eindeutig.length === 0) return [];
  return abfragen<Project>(BAUSTELLEN, companyId, {
    wo: [{ art: 'in', feld: 'projectNumber', werte: eindeutig }],
  });
}

/**
 * Bestimmte Baustellen, nach Id.
 *
 * WARUM NICHT ÜBER DIE NUMMER. Die Projektnummer ist der Geschäftsschlüssel
 * und steht überall in der Oberfläche — aber sie ist ÄNDERBAR. Wird ein
 * Zahlendreher korrigiert, führt jeder Link auf die Akte ins Leere, der über
 * die Nummer gebaut war; die Kennung überlebt das. Eindeutig ist die Nummer
 * zwar (`projects_nummer_je_betrieb`), das macht sie aber nicht stabil.
 *
 * Die Blockbildung steht in `kern.ts`, nicht hier — siehe
 * `listProjectsByNumbers`.
 */
export async function listProjectsByIds(companyId: string, ids: string[]) {
  const eindeutig = [...new Set(ids.filter(Boolean))];
  if (eindeutig.length === 0) return [];
  return abfragen<Project>(BAUSTELLEN, companyId, {
    wo: [{ art: 'in', feld: 'id', werte: eindeutig }],
  });
}

export function listRecentProjects(companyId: string, max: number) {
  return abfragen<Project>(BAUSTELLEN, companyId, {
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

/** Baustellen, denen ein Mitarbeiter zugeordnet ist. */
export function listProjectsForEmployee(companyId: string, uid: string) {
  return abfragen<Project>(BAUSTELLEN, companyId, {
    wo: [{ art: 'enthaelt', feld: 'assignedEmployees', wert: uid }],
  });
}

export function subscribeRecentProjects(
  companyId: string,
  max: number,
  cb: (rows: WithId<Project>[]) => void,
  onError: (e: Error) => void,
) {
  return abonnieren<Project>(BAUSTELLEN, companyId, cb, onError, {
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

/**
 * Reserviert eine Baustellennummer — als VORSCHLAG, nicht als Zwang.
 *
 * WARUM ES DAS VORHER NICHT GAB: die Baustellennummer war ein Pflichtfeld,
 * das ein Mensch tippt. Automatisch entstand sie an genau einer Stelle, beim
 * Annehmen eines Angebots. Damit hätte ein einstellbarer Vorsatz für
 * Baustellen nichts bewirkt — es gäbe niemanden, der ihn anwendet.
 *
 * ÜBERSCHREIBBAR BLEIBT SIE. Manche Betriebe führen die Nummer des
 * Bauträgers oder des Architekten; ein Pflichtschema nähme ihnen das weg. Der
 * Zähler läuft dabei trotzdem weiter — sonst schlüge er beim nächsten Mal
 * dieselbe Nummer wieder vor.
 */
export async function reserveProjectNumber(
  companyId: string,
  opts: { seedFrom: number; praefix?: string },
): Promise<string> {
  void companyId;
  /*
    DAS JAHR VOM SERVER (Durchsicht 15.11.2026, G10): die Datenbank baut die
    ganze Nummer. Vorher kam das Jahr von der Uhr des Geräts — eine falsche
    ergab „B-2020-0001“. `seedFrom` liest die Datenbank längst selbst
    (`app.hoechste_lfd`); es bleibt nur im Aufruf.
  */
  void opts.seedFrom;
  const { data, error } = await derClient().rpc('naechste_belegnummer', {
    p_art: 'projects',
    p_praefix: opts.praefix ?? PRAEFIX_VORGABE.baustelle,
  });
  if (error) throw new Error(error.message);
  return String(data);
}

export type NewProject = Omit<Project, 'id' | 'companyId' | 'createdAt' | 'updatedAt'>;

/**
 * EIN LEERES DATUM IST KEIN DATUM.
 *
 * DER FEHLER, DEN DAS BEHEBT — und er war schon im Betrieb, nicht neu. Ein
 * Datumsfeld, das niemand ausfüllt, liefert `''`. Postgres nimmt das für eine
 * `date`-Spalte nicht an („invalid input syntax for type date"), und die Maske
 * meldete „Die Baustelle konnte nicht gespeichert werden." Eine Baustelle OHNE
 * Beginn und Ende — der Normalfall bei einem kurzfristigen Auftrag — liess
 * sich damit gar nicht anlegen.
 *
 * Gefunden hat das der Durchklick im echten Browser. Die Ansichtstests konnten
 * es nicht finden: dort ist die Datenschicht ersetzt, und eine Nachbildung
 * nimmt jede Zeichenkette an.
 *
 * WARUM HIER UND NICHT IN DER MASKE. Beide Masken — Anlegen in der Liste,
 * Ändern in der Akte — gehen hier durch. In der Maske behoben wäre es zweimal
 * dieselbe Regel, und die dritte Maske hätte den Fehler wieder. Und der Grund
 * ist ein Postgres-Grund: Firestore nahm `''` klaglos an.
 *
 * Die App-Typen sagen ohnehin `startDate?: string` — „nicht angegeben" heisst
 * dort `undefined`, nie die leere Zeichenkette.
 */
const DATUMSFELDER = ['startDate', 'endDate'] as const;

/** `kennung`: eine je geöffnetem Formular (siehe `anlegen`) — ein zweiter Versuch legt nichts Zweites an. */
export function createProject(companyId: string, p: NewProject, kennung?: string) {
  const rein = { ...p };
  // Weglassen: `anlegen` überspringt `undefined`, die Spalte bleibt leer.
  for (const feld of DATUMSFELDER) if (rein[feld] === '') delete rein[feld];
  return anlegen(BAUSTELLEN, companyId, rein, undefined, kennung);
}

/**
 * Was beim Ändern einer Baustelle mitgeschickt wird.
 *
 * ABRECHNUNGSART UND STUNDENBUDGET LASSEN SICH AUSDRÜCKLICH LEEREN (`null`).
 * Gelesen heißen sie leer „nicht festgelegt“ bzw. „kein Budget“ und sind
 * dann `undefined` — beim Ändern heißt `undefined` aber „nicht
 * mitgeschickt“ und lässt die Spalte stehen (`objektAlsZeile`). So meldete
 * die Akte „Baustelle gespeichert“, und das geleerte Budget stand weiter in
 * der Datenbank. `null` trägt die Absicht „leeren“ bis in die Zeile; wer ein
 * Feld weglässt, ändert es weiterhin nicht.
 */
export type ProjektAenderung = Omit<Partial<Project>, 'billingMode' | 'estimatedHours'> & {
  billingMode?: Project['billingMode'] | null;
  estimatedHours?: number | null;
};

/** `stand`: das `updatedAt`, auf dem die Eingabe beruht — ist es überholt, `SL409` (siehe `aendern`). */
export function updateProject(id: string, data: ProjektAenderung, stand?: number) {
  /*
    BEIM ÄNDERN REICHT WEGLASSEN NICHT. Wer ein eingetragenes Datum wieder
    LEERT, will es los sein — ein weggelassenes Feld bliebe in der Datenbank
    stehen, und die Baustelle behielte ein Enddatum, das gerade gelöscht
    wurde. Deshalb `null`: das heisst „diese Spalte leeren".
  */
  const rein: Record<string, unknown> = { ...data };
  for (const feld of DATUMSFELDER) if (rein[feld] === '') rein[feld] = null;
  return aendern(BAUSTELLEN, id, rein as Partial<Project>, undefined, stand);
}

/**
 * Die Nummer einer Baustelle ändern — mit allem, was an ihr hängt.
 *
 * Buchungen, Einsätze, Rüstlisten, Schein-Entwürfe, Anforderungen, Angebote
 * und Wartungen tragen die Nummer als Text; ein einfaches `update` der
 * Baustelle liesse sie auf der alten stehen. Die Datenbankfunktion zieht
 * alles in EINEM Schritt nach — oder lehnt mit Grund ab, sobald die Nummer
 * auf einer Rechnung oder einem unterschriebenen Schein steht. Zurück kommt
 * der Stand danach.
 */
export async function baustelleUmnummern(id: string, neu: string, stand?: number): Promise<number | undefined> {
  const ergebnis = await rufMitStand(stand, (mit) => derClient().rpc('baustelle_umnummern', { p_projekt: id, p_neu: neu, ...mit }));
  return standAus((ergebnis as { stand?: string } | null)?.stand);
}

export function deleteProject(id: string) {
  return loeschen(BAUSTELLEN, id);
}

/**
 * Baustellen suchen — serverseitig, mit Treffern in der Wortmitte.
 *
 * Dieselbe Narbe wie bei den Kunden: unter Firestore lud die Ansicht die
 * jüngsten paar hundert und filterte im Browser. Eine Baustelle aus dem
 * Vorjahr war damit unauffindbar, ohne dass irgendwo stand, warum.
 */
export function searchProjects(
  companyId: string, begriff: string, max = 300,
): Promise<WithId<Project>[]> {
  return abfragen<Project>(BAUSTELLEN, companyId, {
    suche: { spalten: ['project_number', 'customer_name', 'bezeichnung', 'address'], begriff },
    sortiere: { feld: 'projectNumber', absteigend: true },
    grenze: max,
  });
}

/** Was die Akte über das Material einer Baustelle zeigt (E84) — gezählt in der Datenbank. */
export interface Materialstand {
  angefordert: number;
  abholbereit: number;
  abgeholt: number;
  zurueck: number;
  zuletzt: string | null;
  scheineMitMaterial: number;
  positionen: number;
}

/**
 * Der Materialstand einer Baustelle (`baustelle_materialstand`). `null`, wenn
 * die Rolle die Anforderungen anderer nicht lesen darf — die Funktion gibt
 * dann nichts zurück, und „nichts“ ist nicht „null Anforderungen“.
 */
export async function baustelleMaterialstand(companyId: string, projectNumber: string): Promise<Materialstand | null> {
  type Zeile = { angefordert: number; abholbereit: number; abgeholt: number; zurueck: number; zuletzt: string | null; scheine_mit_material: number; positionen: number };
  const { data, error } = await derClient().rpc('baustelle_materialstand', { p_company: companyId, p_projekt: projectNumber });
  if (error) throw new Error(error.message);
  const z = ((data ?? []) as Zeile[])[0];
  if (!z) return null;
  return {
    angefordert: Number(z.angefordert) || 0,
    abholbereit: Number(z.abholbereit) || 0,
    abgeholt: Number(z.abgeholt) || 0,
    zurueck: Number(z.zurueck) || 0,
    zuletzt: z.zuletzt,
    scheineMitMaterial: Number(z.scheine_mit_material) || 0,
    positionen: Number(z.positionen) || 0,
  };
}

/**
 * Was an einer Baustelle hängt (`baustelle_verwendung`) — dieselbe Zählung,
 * mit der die Rücknahme einer Annahme zwischen Löschen und Abschließen
 * entscheidet (A1). Der Löschdialog nennt damit den wahren Grund und den Weg.
 */
export interface BaustellenVerwendung {
  zeitbuchungen: number;
  einsaetze: number;
  scheine: number;
  rechnungen: number;
  anforderungen: number;
  ruestlisten: number;
  dokumente: number;
  /** Gehen beim Löschen mit (`on delete cascade`). */
  termine: number;
  /** Nachrichten im Thread der Baustelle — gehen beim Löschen mit. */
  nachrichten: number;
  angebote: { id: string; nummer: string; status: string }[];
}

export async function baustelleVerwendung(id: string): Promise<BaustellenVerwendung> {
  const { data, error } = await derClient().rpc('baustelle_verwendung', { p_projekt: id });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Record<string, unknown>;
  const n = (k: string) => Number(d[k]) || 0;
  return {
    zeitbuchungen: n('zeitbuchungen'),
    einsaetze: n('einsaetze'),
    scheine: n('scheine'),
    rechnungen: n('rechnungen'),
    anforderungen: n('anforderungen'),
    ruestlisten: n('ruestlisten'),
    dokumente: n('dokumente'),
    termine: n('termine'),
    nachrichten: n('nachrichten'),
    angebote: (Array.isArray(d.angebote) ? d.angebote : []).map((a: Record<string, unknown>) => ({
      id: String(a.id), nummer: String(a.nummer ?? ''), status: String(a.status ?? ''),
    })),
  };
}

/**
 * Die laufenden Baustellen EINES Kunden, die jüngsten zuerst — für die
 * Suche nach einer Baustelle (A3: Nachtrag), bevor jemand tippt. Mit Grenze:
 * mehr findet die Suche.
 */
export function listLaufendeDesKunden(companyId: string, customerId: string, max: number) {
  return abfragen<Project>(BAUSTELLEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'customerId', wert: customerId },
      { art: 'in', feld: 'status', werte: ['Aktiv', 'Pausiert'] },
    ],
    sortiere: { feld: 'createdAt', absteigend: true },
    grenze: max,
  });
}

/**
 * Was vor dem Abschließen einer Baustelle offen ist (A11, F1) — je Art
 * gezählt in der Datenbank (`baustelle_abschluss_lage`). Rechnungsangaben
 * sind `null`, wenn die Rolle die Rechnungen dieser Baustelle nicht liest:
 * „nicht einsehbar“ ist nicht „nichts offen“.
 */
export interface AbschlussLage {
  status: Project['status'];
  kommendeEinsaetze: number;
  /** `JJJJ-MM-TT` */
  naechsterEinsatz: string | null;
  scheinEntwuerfe: number;
  offeneAnforderungen: number;
  unverrechneteScheine: number | null;
  unverrechneteMinuten: number | null;
  unverrechnetesMaterial: number | null;
  offeneRechnungen: number | null;
  /**
   * Pauschal- oder Einheitspreisbaustelle mit Schlussrechnung (E-B2,
   * Durchsicht 23.11.2026): was NACH der jüngsten Schlussrechnung dazukam —
   * unterschriebene Scheine und Arbeitszeit. Rechnerisch steckt es in der
   * Pauschale (darum nicht unter „nicht verrechnet“); war es Zusatzarbeit,
   * ist der Abschluss die letzte Stelle, an der es auffällt. Sonst `null`.
   * Material (Zahl der Ausgaben) nur für Buchhaltung und Spitze, sonst `null`.
   */
  nachSchlussrechnung: { scheine: number; minuten: number; material: number | null } | null;
  /** Termine der Baustelle ab heute (P-12) — sie halten nichts auf. */
  kommendeTermine: number;
  /** `JJJJ-MM-TT` */
  naechsterTermin: string | null;
  /**
   * Angebote dieser Baustelle, die noch offen sind (A-6): eine Annahme öffnet
   * die abgeschlossene Baustelle wieder. `eines`, wenn es genau eines ist.
   * `null`, wenn die Rolle Angebote nicht liest.
   */
  offeneAngebote: { entwuerfe: number; versendet: number; linkOffen: number; eines: { id: string; nummer: string } | null } | null;
}

function lageLesen(d: Record<string, unknown>): AbschlussLage {
  const n = (k: string) => Number(d[k]) || 0;
  const vielleicht = (k: string) => (d[k] === null || d[k] === undefined ? null : Number(d[k]) || 0);
  return {
    status: d.status as Project['status'],
    kommendeEinsaetze: n('kommende_einsaetze'),
    naechsterEinsatz: typeof d.naechster_einsatz === 'string' ? d.naechster_einsatz : null,
    scheinEntwuerfe: n('schein_entwuerfe'),
    offeneAnforderungen: n('offene_anforderungen'),
    unverrechneteScheine: vielleicht('unverrechnete_scheine'),
    unverrechneteMinuten: vielleicht('unverrechnete_minuten'),
    unverrechnetesMaterial: vielleicht('unverrechnetes_material'),
    offeneRechnungen: vielleicht('offene_rechnungen'),
    nachSchlussrechnung: nachSchluss(d.nach_schlussrechnung),
    kommendeTermine: n('kommende_termine'),
    naechsterTermin: typeof d.naechster_termin === 'string' ? d.naechster_termin : null,
    offeneAngebote: angeboteOffen(d.offene_angebote),
  };
}

/** Fehlt der Schlüssel (ältere Datenbank) oder ist er leer, gibt es nichts zu nennen. */
function nachSchluss(w: unknown): AbschlussLage['nachSchlussrechnung'] {
  if (!w || typeof w !== 'object') return null;
  const z = w as { scheine?: unknown; minuten?: unknown; material?: unknown };
  return { scheine: Number(z.scheine) || 0, minuten: Number(z.minuten) || 0, material: z.material == null ? null : Number(z.material) || 0 };
}

/** Wie `nachSchluss`: eine ältere Datenbank kennt den Schlüssel nicht. */
function angeboteOffen(w: unknown): AbschlussLage['offeneAngebote'] {
  if (!w || typeof w !== 'object') return null;
  const z = w as { entwuerfe?: unknown; versendet?: unknown; link_offen?: unknown; eines?: { id: string; nummer: string } | null };
  return { entwuerfe: Number(z.entwuerfe) || 0, versendet: Number(z.versendet) || 0, linkOffen: Number(z.link_offen) || 0, eines: z.eines ?? null };
}

export async function baustelleAbschlussLage(id: string): Promise<AbschlussLage> {
  const { data, error } = await derClient().rpc('baustelle_abschluss_lage', { p_projekt: id });
  if (error) throw new Error(error.message);
  return lageLesen((data ?? {}) as Record<string, unknown>);
}

/** Abschließen — kommende Einsätze halten es auf (die Datenbank sagt, welche). */
export async function baustelleAbschliessen(id: string): Promise<AbschlussLage> {
  const { data, error } = await derClient().rpc('baustelle_abschliessen', { p_projekt: id });
  if (error) throw new Error(error.message);
  return lageLesen((data ?? {}) as Record<string, unknown>);
}

/** Eine Zeile des vereinbarten Umfangs (A-10) — ohne Preis, die Datenbank gibt keinen heraus. */
export interface UmfangZeile {
  art: 'position' | 'titel';
  label: string;
  menge: number;
  einheit: string;
  arbeitszeit: boolean;
  materialId?: string | null;
}

/** Ein angenommenes Angebot der Baustelle, gelesen wie die Pläne: auch vom eingeteilten Monteur. */
export interface Leistungsumfang {
  projekt: string;
  angebot: string;
  nummer: string;
  nachtrag: boolean;
  positionen: UmfangZeile[];
}

/** Der vereinbarte Umfang mehrerer Baustellen in EINER Anfrage (`baustelle_leistungsumfang`). */
export async function listLeistungsumfang(projektIds: string[]): Promise<Leistungsumfang[]> {
  const { data, error } = await derClient().rpc('baustelle_leistungsumfang', { p_projekte: projektIds });
  // Die App ist schon neu, die Datenbank noch nicht: dann gibt es ihn einfach noch nicht.
  if (error?.code === 'PGRST202') return [];
  if (error) throw new Error(error.message);
  return (data ?? []) as Leistungsumfang[];
}

/** Die Baustellenliste aus der Datenbank (`baustellen_liste`): je Statusgruppe Zahl und gezeigte Seite. */
export interface BaustellenListe {
  /** `teil` nur bei „Aktiv“ und nur, wenn geteilt gefragt wurde und der Budgetstand sichtbar ist. */
  gruppen: { status: string; teil?: 'braucht' | 'plan'; anzahl: number; zeilen: WithId<Project>[] }[];
  aktiv: number;
  ende: number;
  gesamt: number;
  /** Die Nummern der 300 jüngsten — für den Vorschlag der nächsten Nummer. */
  neuesteNummern: string[];
}

/**
 * NUR, WAS DIE LISTE ZEIGT (Durchsicht 15.11.2026, Budget B3): vorher die
 * jüngsten 300 als Live-Liste und alle laufenden (zusammen 720 Zeilen), um im
 * Browser zu filtern, zu suchen, zu gruppieren und zu zählen. Die Datenbank
 * tut das nach denselben Regeln über alle und gibt je Gruppe die ersten
 * `anzahl[Status]`, neueste zuerst.
 */
export async function baustellenListe(f: {
  heute: string;
  status: 'offen' | 'archiv' | 'alle';
  filter?: string | null;
  nummern?: readonly string[] | null;
  meine?: boolean;
  begriff?: string;
  /** Je Gruppe, wie viele Zeilen: der Status, geteilt `Aktiv:braucht` und `Aktiv:plan`. */
  anzahl: Record<string, number>;
  /** Die aktiven teilen in das, was jemanden braucht (Budget ab so viel Prozent), und den Rest — über alle, nicht nur die Seite. */
  teilenAb?: number;
}): Promise<BaustellenListe> {
  const { data, error } = await derClient().rpc('baustellen_liste', {
    p_heute: f.heute,
    p_status: f.status,
    p_filter: f.filter || null,
    p_nummern: f.nummern ? [...f.nummern] : null,
    p_meine: !!f.meine,
    p_begriff: f.begriff ?? '',
    p_anzahl: f.anzahl,
    ...(f.teilenAb != null ? { p_teilen_ab: f.teilenAb } : {}),
  });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { gruppen?: { status: string; teil?: 'braucht' | 'plan' | null; anzahl: number; zeilen: Record<string, unknown>[] }[]; aktiv?: number; ende?: number; gesamt?: number; neueste_nummern?: string[] };
  return {
    gruppen: (d.gruppen ?? []).map((g) => ({
      status: g.status,
      ...(g.teil ? { teil: g.teil } : {}),
      anzahl: Number(g.anzahl),
      zeilen: (g.zeilen ?? []).map((z) => zeileAlsObjekt<WithId<Project>>(BAUSTELLEN, z)),
    })),
    aktiv: Number(d.aktiv ?? 0),
    ende: Number(d.ende ?? 0),
    gesamt: Number(d.gesamt ?? 0),
    neuesteNummern: d.neueste_nummern ?? [],
  };
}

/** Budgetstand über alle aktiven Baustellen mit Budget (`baustellen_budget_lage`) — nur für die Leitung. */
export async function baustellenBudgetLage(abProzent: number): Promise<{ ueber: number; nah: number; nummern: string[] }> {
  const { data, error } = await derClient().rpc('baustellen_budget_lage', { p_ab: abProzent });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { ueber?: number; nah?: number; nummern?: string[] };
  return { ueber: Number(d.ueber ?? 0), nah: Number(d.nah ?? 0), nummern: d.nummern ?? [] };
}

/** Zahl über alle, dazu die ersten Zeilen. */
export interface BaustellenAbschnitt { anzahl: number; zeilen: WithId<Project>[] }

/** Die Baustellenzahlen der Startseite (`startseite_baustellen`). */
export interface StartseiteBaustellen {
  aktiv: number;
  /** Endtermin vorbei, der früheste zuerst. */
  ende: BaustellenAbschnitt;
  /** Ohne Projektleiter, nach Nummer. */
  ohneLeitung: BaustellenAbschnitt;
}

/**
 * WAS DIE STARTSEITE VON DEN BAUSTELLEN ZEIGT: drei Zahlen und je Abschnitt
 * die ersten `je` (P-3, Durchsicht 23.11.2026). Vorher kamen dafür die
 * laufenden Baustellen selbst, höchstens 500 — bei 520 stand „Aktive
 * Baustellen 500“, und im Abschnitt fehlten beliebige.
 */
export async function startseiteBaustellen(heute: string, je: number): Promise<StartseiteBaustellen> {
  const { data, error } = await derClient().rpc('startseite_baustellen', { p_heute: heute, p_je: je }, { get: true });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Record<string, unknown>;
  const teil = (w: unknown): BaustellenAbschnitt => {
    const t = (w ?? {}) as { anzahl?: number; zeilen?: Record<string, unknown>[] };
    return { anzahl: Number(t.anzahl ?? 0), zeilen: (t.zeilen ?? []).map((z) => zeileAlsObjekt<WithId<Project>>(BAUSTELLEN, z)) };
  };
  return { aktiv: Number(d.aktiv ?? 0), ende: teil(d.ende), ohneLeitung: teil(d.ohne_leitung) };
}

export interface StartseiteBudget {
  ueber: number;
  nah: number;
  zeilen: (Pick<Project, 'projectNumber' | 'customerName' | 'bezeichnung'> & { estimatedHours: number; minuten: number; pct: number })[];
}

/**
 * „Am Budgetlimit“ der Startseite — aktive und pausierte (`startseite_budget`,
 * E-F18). Nur für die Leitung des Betriebs; für andere ein Fehler.
 */
export async function startseiteBudget(abProzent: number, je: number): Promise<StartseiteBudget> {
  const { data, error } = await derClient().rpc('startseite_budget', { p_ab: abProzent, p_je: je });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { ueber?: number; nah?: number; zeilen?: Record<string, unknown>[] };
  return {
    ueber: Number(d.ueber ?? 0),
    nah: Number(d.nah ?? 0),
    zeilen: (d.zeilen ?? []).map((z) => ({
      projectNumber: String(z.project_number),
      customerName: String(z.customer_name ?? ''),
      bezeichnung: (z.bezeichnung as string | null) ?? undefined,
      estimatedHours: Number(z.estimated_hours),
      minuten: Number(z.minuten),
      pct: Number(z.pct),
    })),
  };
}

/**
 * „NOCH EINZUPLANEN“ (`baustellen_ohne_einsatz_zeitraum`): aktive Baustellen
 * ohne Einsatz im Zeitraum, nach Kunde. `gesamt` zählt alle, `treffer` was zur
 * Suche passt, `zeilen` sind die ersten `anzahl`.
 */
export interface OhneEinsatzZeitraum {
  gesamt: number;
  treffer: number;
  zeilen: Pick<WithId<Project>, 'id' | 'projectNumber' | 'customerName' | 'bezeichnung' | 'status'>[];
}

export async function baustellenOhneEinsatzImZeitraum(
  von: string, bis: string, suche: string, anzahl: number,
): Promise<OhneEinsatzZeitraum> {
  const { data, error } = await derClient().rpc('baustellen_ohne_einsatz_zeitraum', {
    p_von: von, p_bis: bis, p_suche: suche, p_anzahl: anzahl,
  }, { get: true });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { gesamt?: number; treffer?: number; zeilen?: Record<string, unknown>[] };
  return {
    gesamt: Number(d.gesamt ?? 0),
    treffer: Number(d.treffer ?? 0),
    zeilen: (d.zeilen ?? []).map((z) => zeileAlsObjekt<WithId<Project>>(BAUSTELLEN, z)),
  };
}

/** Meldet Änderungen an den Baustellen — gebündelt, auch nach jedem Wiederaufbau des Kanals. */
export function baustellenBeobachten(companyId: string, beiAenderung: () => void): () => void {
  let geplant: ReturnType<typeof setTimeout> | undefined;
  const bald = () => {
    if (geplant) return;
    geplant = setTimeout(() => {
      geplant = undefined;
      beiAenderung();
    }, 1000);
  };
  const stopp = kanalHalten({ tabelle: BAUSTELLEN, filter: `company_id=eq.${companyId}`, beiAenderung: bald, beiBereit: bald, beiEigener: bald, client: derClient() });
  return () => {
    if (geplant) clearTimeout(geplant);
    stopp();
  };
}
