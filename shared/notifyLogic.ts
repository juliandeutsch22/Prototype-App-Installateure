/**
 * Die Entscheidungen hinter den Push-Benachrichtigungen — ohne Firebase.
 *
 * Getrennt aus demselben Grund wie `extractLogic.ts`: was in `notify.ts`
 * steht, läuft serverseitig und in Ereignis-Triggern. Ein Fehler dort ist
 * unsichtbar — niemand bekommt eine Meldung, und niemand merkt, dass eine
 * gefehlt hat. Genau die Regeln, an denen das hängt (wer bekommt was, wann
 * gilt ein Übergang, wann ist ein Gerät wirklich tot), stehen deshalb hier
 * und sind einzeln prüfbar.
 */
import { terminArtName } from './kalenderIcs';

/** Rollen, die von jeder neuen Materialanforderung erfahren. */
export const EMPFAENGER_NEUE_ANFORDERUNG = ['Verwaltung', 'Geschäftsführung', 'Administrator'];

export interface OrderDoc {
  companyId?: string;
  materialName?: string;
  quantity?: number;
  projectNumber?: string;
  userId?: string;
  userName?: string;
  status?: string;
  transactionType?: string;
  isUrgent?: boolean;
  /** Wann das Lager die Bestellung beim Händler zuletzt storniert hat (M4/M11). */
  storniertAm?: string;
  stornoGrund?: string;
}

export type MeldungsArt =
  | 'notifyNewOrder'
  | 'notifyOrderReady'
  | 'notifyUrgentDelivery'
  | 'notifyAbwesenheit'
  | 'notifyAngebot'
  | 'notifyZeiterfassung'
  | 'notifyNachrichten'
  | 'notifyEinsaetze'
  | 'notifyNotfall'
  /** Ohne Schalter: dass jemand von außen in den Betrieb sieht, soll niemand abwählen (S-4). */
  | 'immer';

/**
 * Eine Postgres-Zeile als `OrderDoc`.
 *
 * WARUM DIESE SECHS ZEILEN HIER STEHEN und nicht in der Edge Function: sie
 * sind eine ENTSCHEIDUNG, keine Mechanik. Verwechselt man `is_urgent` mit
 * `isUrgent`, ist `istEilRelevant` immer falsch — und die Projektleitung
 * erfährt nie von einer Eilzustellung. Das fällt niemandem auf: es kommt ja
 * keine Fehlermeldung, es kommt nur nichts. Genau dafür ist diese Datei da,
 * und deshalb wird auch das hier einzeln geprüft.
 */
export function orderAusZeile(zeile: Record<string, unknown> | undefined): OrderDoc | undefined {
  if (!zeile) return undefined;
  return {
    companyId: zeile.company_id as string | undefined,
    materialName: zeile.material_name as string | undefined,
    quantity: zeile.quantity === undefined || zeile.quantity === null
      ? undefined
      : Number(zeile.quantity),
    projectNumber: zeile.project_number as string | undefined,
    userId: zeile.user_id as string | undefined,
    userName: zeile.user_name as string | undefined,
    status: zeile.status as string | undefined,
    transactionType: zeile.transaction_type as string | undefined,
    isUrgent: zeile.is_urgent === true,
    storniertAm: (zeile.bestellung_storniert_am as string | null | undefined) ?? undefined,
    stornoGrund: (zeile.bestellung_storno_grund as string | null | undefined) ?? undefined,
  };
}

/**
 * Die Nutzlast einer Meldung.
 *
 * Die Indexsignatur ist kein Beiwerk: FCM nimmt als `data` ausschliesslich
 * eine Abbildung String -> String entgegen. Steht hier je ein Feld mit einer
 * Zahl oder einem Objekt, faellt das nicht beim Uebersetzen auf, sondern
 * beim Versand — also erst in der Produktion.
 */
export interface Meldung {
  title: string;
  body: string;
  link: string;
  /** Gleiche Kennung = die neue Meldung ersetzt die alte im Sperrbildschirm. */
  tag: string;
  [feld: string]: string;
}

/**
 * Ist das überhaupt eine Anforderung, für die gemeldet wird?
 *
 * Retouren laufen durch dieselbe Sammlung, sind aber Rückgaben — dafür muss
 * niemand laufen.
 */
export function istMeldepflichtigeAnforderung(order?: OrderDoc): boolean {
  if (!order?.companyId) return false;
  return order.transactionType !== 'return';
}

/**
 * Wer erfährt von einer neuen Anforderung?
 *
 * Deaktivierte Konten fallen heraus — sie sollen keine Meldungen mehr
 * bekommen, auch wenn ihr Gerät noch registriert ist. Und wer selbst
 * angefordert hat, braucht die eigene Meldung nicht.
 */
export function empfaengerNeueAnforderung(
  users: { uid?: string; active?: boolean }[],
  besteller?: string,
): string[] {
  return users
    .filter((u) => u.uid && u.active !== false)
    .map((u) => u.uid as string)
    .filter((uid) => uid !== besteller);
}

/**
 * Will dieser Nutzer diese Meldung?
 *
 * Wer nichts eingestellt hat, bekommt sie. Nichts zu verpassen ist der
 * hilfreichere Ausgangszustand; Abschalten bleibt ein bewusster Schritt.
 * Nur ein ausdrückliches `false` zählt als Nein — ein fehlendes Feld nicht.
 */
export function willMeldung(
  prefs: Record<string, unknown> | undefined,
  art: MeldungsArt,
): boolean {
  if (!prefs) return false; // kein Dokument -> auch kein registriertes Gerät
  return art === 'immer' || prefs[art] !== false;
}

/**
 * Nur der ÜBERGANG auf „Abholbereit" zählt.
 *
 * Ohne diese Prüfung löste jede spätere Änderung an einer bereits
 * abholbereiten Anforderung dieselbe Meldung erneut aus — der Monteur bekäme
 * sie ein zweites und drittes Mal und liefe womöglich noch einmal los.
 */
export function istUebergangAufAbholbereit(before?: OrderDoc, after?: OrderDoc): boolean {
  if (!after?.userId) return false;
  if (after.status !== 'Abholbereit') return false;
  return before?.status !== after.status;
}

/** Eilzustellung nur mit Baustelle — ohne sie gibt es keine Projektleitung. */
export function istEilRelevant(order?: OrderDoc): boolean {
  return !!order?.isUrgent && !!order.projectNumber && !!order.companyId;
}

/**
 * Eine Anforderung wird NACHTRÄGLICH eilig (17 F, 12.10.2026).
 *
 * Nur der Übergang zählt, wie beim Abholbereit: eine schon eilige
 * Anforderung, die noch einmal gespeichert wird, meldet nichts. Und nur,
 * was beim Anlegen auch gemeldet würde — mit Baustelle, keine Retoure.
 */
export function istUebergangAufEil(before?: OrderDoc, after?: OrderDoc): boolean {
  if (before?.isUrgent) return false;
  return istEilRelevant(after) && istMeldepflichtigeAnforderung(after);
}

/**
 * Das Lager hat die Bestellung beim Händler storniert (M11).
 *
 * Nur der neue Zeitpunkt zählt: dieselbe Zeile, die später aus anderem
 * Grund gespeichert wird, trägt den alten Storno weiter und darf nicht noch
 * einmal melden. Eine Retoure wird nie bestellt; ohne Besteller gibt es
 * niemanden, der wartet.
 */
export function istBestellungStorniert(before?: OrderDoc, after?: OrderDoc): boolean {
  if (!after?.userId || !after.storniertAm) return false;
  if (after.transactionType === 'return') return false;
  return before?.storniertAm !== after.storniertAm;
}

function menge(order: OrderDoc): string {
  return `${order.quantity ?? 1}× ${order.materialName ?? 'Material'}`;
}

export function textNeueAnforderung(order: OrderDoc): Meldung {
  return {
    title: 'Neue Materialanforderung',
    body: `${menge(order)}${order.userName ? ` — ${order.userName}` : ''}${
      order.projectNumber ? ` (${order.projectNumber})` : ''
    }`,
    link: '/material/anforderungen',
    // Alle offenen Anforderungen teilen sich eine Kennung: bei fünf Meldungen
    // kurz hintereinander bleibt eine im Sperrbildschirm stehen statt fünf.
    tag: 'material-neu',
  };
}

export function textEilAngefordert(order: OrderDoc, id: string): Meldung {
  return {
    title: 'Eilzustellung angefordert',
    body: `${menge(order)} für ${order.projectNumber}${
      order.userName ? ` — ${order.userName}` : ''
    }`,
    link: '/material/anforderungen',
    // Eigene Kennung je Anforderung: eine Eilmeldung darf nicht von der
    // Sammelmeldung für gewöhnliche Anforderungen verdrängt werden.
    tag: `eil-neu-${id}`,
  };
}

export function textAbholbereit(order: OrderDoc, id: string): Meldung {
  return {
    title: 'Material abholbereit',
    body: `${menge(order)} liegt bereit${order.projectNumber ? ` (${order.projectNumber})` : ''}`,
    link: '/material/anfordern',
    tag: `material-bereit-${id}`,
  };
}

/**
 * Die Ware kommt nicht wie bestellt. Der Grund steht in der Meldung, weil
 * der Monteur danach plant (anderer Händler, später, Ersatzartikel) — ohne
 * ihn müsste er im Lager nachfragen. Dieselbe Seite wie beim Abholbereit:
 * dort sieht er den Stand seiner Anforderung.
 */
export function textBestellungStorniert(order: OrderDoc, id: string): Meldung {
  const grund = order.stornoGrund?.trim();
  return {
    title: 'Bestellung storniert',
    body: `${menge(order)}${order.projectNumber ? ` (${order.projectNumber})` : ''}${
      grund ? ` — ${grund}` : ''} · wird neu beschafft`,
    link: '/material/anfordern',
    tag: `material-storno-${id}`,
  };
}

export function textEilAbholbereit(order: OrderDoc, id: string): Meldung {
  return {
    title: 'Eilzustellung abholbereit',
    body: `${menge(order)} für ${order.projectNumber} liegt bereit`,
    link: '/material/anforderungen',
    tag: `eil-bereit-${id}`,
  };
}

/**
 * Welche Tokens hat der Dienst als ENDGÜLTIG ungültig gemeldet?
 *
 * Nur diese beiden Codes bedeuten „dieses Gerät gibt es nicht mehr" (App
 * deinstalliert, Browserdaten gelöscht). Alles andere — Zeitüberschreitung,
 * Kontingent, interner Fehler — ist vorübergehend. Würde man dabei aufräumen,
 * meldete eine halbe Stunde Störung beim Anbieter sämtliche Geräte des
 * Betriebs ab, und niemand bekäme je wieder eine Meldung, ohne zu wissen
 * warum.
 */
const ENDGUELTIG = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);
// Bewusst NICHT in der Liste: `messaging/invalid-argument`. Der Code kommt
// zwar bei einem kaputten Token vor, aber ebenso bei einer fehlerhaften
// Nachricht — und die betrifft dann ALLE Empfänger auf einmal. Ein Tippfehler
// im Meldungstext würde damit sämtliche Geräte des Betriebs abmelden. Im
// Zweifel lieber ein totes Token in der Liste behalten als ein lebendes
// verlieren: das eine kostet einen fehlgeschlagenen Versand, das andere die
// Erreichbarkeit eines Menschen.

export function toteTokens(
  tokens: string[],
  responses: { error?: { code?: string } }[],
): string[] {
  const tot: string[] = [];
  responses.forEach((r, i) => {
    const code = r.error?.code;
    if (code && ENDGUELTIG.has(code) && tokens[i]) tot.push(tokens[i]);
  });
  return [...new Set(tot)];
}

/**
 * Welche Ablehnungen sind KEIN totes Gerät (E69)? Eine fehlerhafte Meldung,
 * ein abgelehnter Zugang, ein Kontingent: das betrifft nicht ein Gerät,
 * sondern den Versand. `push-melden` antwortet dann mit einem Fehler, damit
 * die Wache es zählt und die Geschäftsführung unter „Kommen die Meldungen
 * an?“ den Grund sieht — vorher stand dort „alles zugestellt“, während
 * Google jede Meldung abwies.
 */
export function abgelehnteCodes(responses: { error?: { code?: string } }[]): string[] {
  const codes: string[] = [];
  for (const r of responses) {
    if (!r.error) continue;
    const code = r.error.code ?? 'unbekannt';
    if (!ENDGUELTIG.has(code)) codes.push(code);
  }
  return [...new Set(codes)];
}

/* ------------------------------------------------------------------ */
/* Abwesenheiten: Antrag, Entscheidung, Krankmeldung                   */
/* ------------------------------------------------------------------ */

/** Ein Urlaubs-/ZA-Antrag oder eine Krankmeldung, so weit die Meldung sie braucht. */
export interface AbwesenheitDoc {
  companyId?: string;
  userId?: string;
  userName?: string;
  von?: string;
  bis?: string;
  art?: string;
  status?: string;
  zaVon?: string | null;
  zaBis?: string | null;
  zaStunden?: number | null;
  /**
   * Ein Arztbesuch (Anlass der Dienstverhinderung, E35). Der Anlass selbst
   * geht nie mit; nur diese Angabe, damit die Meldung nicht „Sonderurlaub“ sagt.
   */
  arztbesuch?: boolean;
  /** Das Büro hat den Sonderurlaub für die Person eingetragen (Z-9) — sie hat ihn nicht beantragt. */
  vomBuero?: boolean;
  /** Uhrzeit des Termins — beim Arztbesuch steht sie in der Meldung. */
  zeitVon?: string | null;
  zeitBis?: string | null;
}

/** Eine Postgres-Zeile (`vacations` oder `krankmeldungen`) als `AbwesenheitDoc`. */
export function abwesenheitAusZeile(zeile: Record<string, unknown> | undefined): AbwesenheitDoc | undefined {
  if (!zeile) return undefined;
  return {
    companyId: zeile.company_id as string | undefined,
    userId: zeile.user_id as string | undefined,
    userName: zeile.user_name as string | undefined,
    von: zeile.von as string | undefined,
    bis: zeile.bis as string | undefined,
    art: (zeile.art as string | undefined) ?? undefined,
    status: zeile.status as string | undefined,
    zaVon: (zeile.za_von as string | null | undefined) ?? null,
    zaBis: (zeile.za_bis as string | null | undefined) ?? null,
    zaStunden: zeile.za_stunden === undefined || zeile.za_stunden === null ? null : Number(zeile.za_stunden),
    arztbesuch: zeile.arztbesuch === true,
    vomBuero: zeile.vom_buero === true,
    zeitVon: (zeile.zeit_von as string | null | undefined) ?? null,
    zeitBis: (zeile.zeit_bis as string | null | undefined) ?? null,
  };
}

export interface Belegschaftsmitglied {
  uid: string;
  role?: string;
  active?: boolean;
  /** Darf über Urlaub entscheiden — dieselbe Regel wie `app.darf_urlaub_entscheiden`. */
  entscheidet?: boolean;
  /** Buchhaltung, Geschäftsführung, Administration. */
  buero?: boolean;
}

/**
 * Wer von einem neuen Antrag erfährt: wer entscheidet — ausser dem
 * Antragsteller selbst (eine Geschäftsführerin, die Urlaub beantragt,
 * braucht keine Meldung über ihren eigenen Antrag).
 */
export function empfaengerAntrag(leute: Belegschaftsmitglied[], antragsteller?: string): string[] {
  return leute
    .filter((u) => u.active !== false && u.entscheidet && u.uid !== antragsteller)
    .map((u) => u.uid);
}

/**
 * Wer von einer Krankmeldung erfährt: das Büro — ohne den, der krank ist.
 *
 * Nicht die Projektleitung: ein Krankenstand ist ein Gesundheitsdatum, und
 * sie sieht im Wochenplan ohnehin „abwesend".
 */
export function empfaengerKrankmeldung(leute: Belegschaftsmitglied[], person?: string): string[] {
  return leute
    .filter((u) => u.active !== false && u.buero && u.uid !== person)
    .map((u) => u.uid);
}

/** '2026-10-27' -> '27.10.' — kurz, weil der Sperrbildschirm kurz ist. */
function kurzTag(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.` : '';
}

function zeitraumKurz(a: AbwesenheitDoc): string {
  if (!a.von) return '';
  return !a.bis || a.bis === a.von ? kurzTag(a.von) : `${kurzTag(a.von)}–${kurzTag(a.bis)}`;
}

function istZa(a: AbwesenheitDoc): boolean {
  return a.art === 'Zeitausgleich';
}

/** „27.10., 13:00–17:00 (4 Std.)" für ZA, sonst der Zeitraum. */
function umfangKurz(a: AbwesenheitDoc): string {
  const teile = [zeitraumKurz(a)];
  if (istZa(a) && a.zaVon && a.zaBis) teile.push(`${a.zaVon.slice(0, 5)}–${a.zaBis.slice(0, 5)}`);
  const text = teile.filter(Boolean).join(', ');
  const std = istZa(a) && a.zaStunden ? ` (${String(a.zaStunden).replace('.', ',')} Std.)` : '';
  return text + std;
}

export function textAntrag(a: AbwesenheitDoc, id: string): Meldung {
  return {
    title: istZa(a) ? 'Neuer Antrag auf Zeitausgleich' : 'Neuer Urlaubsantrag',
    body: `${a.userName ?? 'Ein Mitarbeiter'}: ${umfangKurz(a)}`,
    link: '/vacations',
    tag: `antrag-${id}`,
  };
}

export function textEntscheidung(a: AbwesenheitDoc, id: string): Meldung {
  const was = istZa(a) ? 'Zeitausgleich' : 'Urlaub';
  const wie = a.status === 'Genehmigt' ? 'genehmigt' : a.status === 'Abgelehnt' ? 'abgelehnt' : 'zurückgenommen';
  return {
    title: `${was} ${wie}`,
    body: umfangKurz(a),
    // Genau dieser Antrag (Z9): die Urlaubsseite öffnet ihn mit Verlauf und Grund — vorher nur die Seite.
    link: `/vacations?antrag=${encodeURIComponent(id)}`,
    // Dieselbe Kennung wie der Antrag: die Entscheidung ersetzt ihn.
    tag: `antrag-${id}`,
  };
}

/**
 * Vor der Verjährung (Z-12): was aus welchem Jahr noch offen ist und bis
 * wann. Eine Meldung je Person, auch bei zwei Jahrgängen. Den vollen
 * Wortlaut zeigt die Startseite, dort bestätigt die Person ihn.
 */
export function textUrlaubHinweis(hinweise: unknown): Meldung | null {
  const zeilen = (Array.isArray(hinweise) ? hinweise : []).flatMap((h) => {
    const { urlaubsjahr, tage, verjaehrt_am: am, verjaehrt } = (h ?? {}) as Record<string, unknown>;
    if (typeof urlaubsjahr !== 'number' || typeof am !== 'string') return [];
    const n = Number(tage);
    return [`${String(n).replace('.', ',')} ${n === 1 ? 'Tag' : 'Tage'} aus ${urlaubsjahr}${verjaehrt === false ? '' : `, verjährt nach dem ${kurzTag(am)}${am.slice(0, 4)}`}`];
  });
  return zeilen.length === 0 ? null : {
    title: 'Offener Urlaub aus früheren Jahren',
    body: `${zeilen.join('; ')}. Bitte den Verbrauch vereinbaren.`,
    link: '/',
    tag: 'urlaub-hinweis',
  };
}

/**
 * Ein genehmigter Urlaub wurde gekürzt (Z1): was bleibt und warum. Ein Tag
 * mitten im Urlaub teilt ihn — dann stehen alle Teile da. Der Sprung führt
 * genau zu diesem Antrag.
 */
export function textKuerzung(
  a: AbwesenheitDoc,
  id: string,
  aenderung?: { nachher?: { von?: string; bis?: string }[]; grund?: string } | null,
): Meldung {
  const was = istZa(a) ? 'Zeitausgleich' : 'Urlaub';
  const teile = (aenderung?.nachher?.length ? aenderung.nachher : [{ von: a.von, bis: a.bis }])
    .map((t) => zeitraumKurz({ von: t.von, bis: t.bis }))
    .filter(Boolean);
  const grund = aenderung?.grund?.trim();
  return {
    title: `${was} gekürzt`,
    body: `Bleibt: ${teile.join(' und ')}${grund ? ` — ${grund}` : ''}`,
    link: `/vacations?antrag=${encodeURIComponent(id)}`,
    tag: `antrag-${id}`,
  };
}

/* ------------------------------------------------------------------ */
/* Sonderurlaub (Plan 10.3)                                            */
/* ------------------------------------------------------------------ */

const FREISTELLUNG_NAME: Record<string, string> = {
  dienstverhinderung: 'Sonderurlaub',
  pflegefreistellung: 'Pflegefreistellung',
  unbezahlt: 'unbezahlten Urlaub',
};

/**
 * Wer von einem neuen Sonderurlaub erfährt: wer ihn bestätigen darf —
 * Büro, Geschäftsführung, Administration; beim unbezahlten Urlaub nur
 * Geschäftsführung und Administration. Nie die Person selbst.
 */
export function empfaengerFreistellung(leute: Belegschaftsmitglied[], a: AbwesenheitDoc): string[] {
  const spitze = (u: Belegschaftsmitglied) => u.role === 'Geschäftsführung' || u.role === 'Administrator';
  return leute
    .filter((u) => u.active !== false && u.uid !== a.userId && (a.art === 'unbezahlt' ? spitze(u) : u.buero))
    .map((u) => u.uid);
}

/** „03.11., 09:00–10:30" — Tag und Uhrzeit eines stundenweisen Antrags. */
function terminKurz(a: AbwesenheitDoc): string {
  const zeit = a.zeitVon && a.zeitBis ? `, ${a.zeitVon.slice(0, 5)}–${a.zeitBis.slice(0, 5)}` : '';
  return zeitraumKurz(a) + zeit;
}

/**
 * Der Anlass steht NIE in der Meldung — er verrät Familien- und
 * Gesundheitsdaten. Einzige Ausnahme ist die Art „Arztbesuch“ (E35): wie die
 * Krankmeldung heißt sie, was sie ist, ohne Anmerkung; sonst stünde
 * „Sonderurlaub“ da, und das Büro suchte den falschen Antrag.
 */
export function textFreistellungAntrag(a: AbwesenheitDoc, id: string): Meldung {
  if (a.arztbesuch) {
    return {
      title: 'Arztbesuch zu bestätigen',
      body: `${a.userName ?? 'Ein Mitarbeiter'}: ${terminKurz(a)}`,
      link: '/vacations',
      tag: `freistellung-${id}`,
    };
  }
  return {
    title: `Neuer Antrag auf ${FREISTELLUNG_NAME[a.art ?? ''] ?? 'Sonderurlaub'}`,
    body: `${a.userName ?? 'Ein Mitarbeiter'}: ${zeitraumKurz(a)}`,
    link: '/vacations',
    tag: `freistellung-${id}`,
  };
}

export function textFreistellungEntscheidung(a: AbwesenheitDoc, id: string): Meldung {
  const was = a.arztbesuch ? 'Arztbesuch'
    : a.art === 'unbezahlt' ? 'Unbezahlter Urlaub' : a.art === 'pflegefreistellung' ? 'Pflegefreistellung' : 'Sonderurlaub';
  const wie = a.status === 'Bestätigt' ? (a.vomBuero ? 'eingetragen' : 'bestätigt') : a.status === 'Abgelehnt' ? 'abgelehnt' : 'zurückgenommen';
  return {
    title: `${was} ${wie}`,
    body: a.arztbesuch ? terminKurz(a) : zeitraumKurz(a),
    link: '/vacations',
    tag: `freistellung-${id}`,
  };
}

/**
 * Die Krankmeldung ans Büro. Der Titel sagt nur „Krankmeldung" — keine
 * Anmerkung, nichts, was auf einem fremden Sperrbildschirm mehr verriete.
 *
 * `geaendert` (Z-4, Durchsicht 23.11.2026): die Person hat den Zeitraum
 * einer Meldung selbst geändert. Bisher erfuhr das Büro davon nichts. Der
 * Titel sagt es, der Rumpf nennt den neuen Zeitraum; dasselbe Kennzeichen
 * der Meldung — sie ersetzt auf dem Gerät die vorige.
 */
export function textKrankmeldung(a: AbwesenheitDoc, id: string, geaendert = false): Meldung {
  return {
    title: geaendert ? 'Krankmeldung geändert' : 'Krankmeldung',
    body: `${a.userName ?? 'Ein Mitarbeiter'}: ${zeitraumKurz(a)}`,
    link: '/vacations',
    tag: `krank-${id}`,
  };
}

/* ------------------------------------------------------------------ */
/* Angebote: Antwort des Kunden über den Annahme-Link (M02a)           */
/* ------------------------------------------------------------------ */

/** Wer ein Angebot annehmen darf (`app.ist_fuehrung`) — dieselben erfahren die Antwort des Kunden. */
export const EMPFAENGER_ANGEBOT_LINK = ['Projektleiter', 'Geschäftsführung', 'Administrator'];

/** Die Führung, aktive Konten. Der Kunde selbst hat kein Konto — ausschließen muss man niemanden. */
export function empfaengerAngebotLink(leute: Belegschaftsmitglied[]): string[] {
  return leute
    .filter((u) => u.active !== false && EMPFAENGER_ANGEBOT_LINK.includes(u.role ?? ''))
    .map((u) => u.uid);
}

export interface AngebotLinkEntscheidung {
  /** Kennung des Angebots — für den Weg dorthin. */
  angebot: string;
  nummer: string;
  /** `widerrufen`: der Kunde hat über „Vertrag widerrufen“ widerrufen (§ 13a FAGG, K-4). */
  entscheidung: 'angenommen' | 'abgelehnt' | 'widerrufen';
  /** Der Name, den der Kunde angegeben hat. */
  name?: string;
}

/**
 * „Angebot AN-2026-0042 angenommen“ — von wem, über den Link. KEIN Betrag,
 * KEINE Unterschrift, KEIN Grund einer Ablehnung: der Sperrbildschirm ist
 * öffentlich, und keine andere Meldung der App nennt Beträge oder Notizen.
 * Dieselbe Kennung für Annahme und Ablehnung desselben Links; ein Widerruf
 * bekommt eine eigene.
 */
export function textAngebotLink(e: AngebotLinkEntscheidung, linkId: string): Meldung {
  return {
    title: `Angebot ${e.nummer} ${e.entscheidung}`,
    body: `${e.name?.trim() ? `von ${e.name.trim()} ` : ''}über den Annahme-Link`,
    link: `/quotes/${e.angebot}`,
    // Ein Widerruf ersetzt die Meldung der Annahme nicht still — er ist eine eigene.
    tag: `angebot-link-${linkId}${e.entscheidung === 'widerrufen' ? '-widerruf' : ''}`,
  };
}

/* ------------------------------------------------------------------ */
/* Nachrichten: Baustellen-Threads, Direktnachrichten, Runden (M10/B09) */
/* ------------------------------------------------------------------ */

/** Was `push_nachricht` über eine neue Nachricht herausgibt — den Text nur, wenn ein Empfänger die Vorschau will. */
export interface NachrichtEreignis {
  nachricht: string;
  kanal: string;
  art: 'baustelle' | 'direkt' | 'runde';
  /** Name der Runde (bei einer Runde). */
  runde?: string | null;
  /** Nummer der Baustelle (beim Thread einer Baustelle). */
  baustelle?: string | null;
  /** Wer geschrieben hat. */
  von: string;
  anhang?: boolean;
  /** Die ersten 80 Zeichen — nur da, wenn wenigstens ein Empfänger die Vorschau eingeschaltet hat. */
  text?: string | null;
  empfaenger: { uid: string; vorschau?: boolean; erwaehnt?: boolean }[];
}

/**
 * Wer welche Meldung bekommt — gruppiert nach Vorschau und Erwähnung, denn
 * beides ändert den Text.
 *
 * DIE VORSCHAU IST EINE WAHL DES EMPFÄNGERS, Vorgabe aus: der
 * Sperrbildschirm ist öffentlich, und den Text hat jemand anderes
 * geschrieben. Wer sie nicht gewählt hat, bekommt nur, DASS jemand
 * geschrieben hat. Den Absender schließt schon die Datenbank aus; hier fällt
 * er zur Sicherheit noch einmal heraus.
 */
export function empfaengerNachricht(
  e: NachrichtEreignis,
  absender?: string,
): { uids: string[]; vorschau: boolean; erwaehnt: boolean }[] {
  const gruppen = new Map<string, { uids: string[]; vorschau: boolean; erwaehnt: boolean }>();
  for (const r of e.empfaenger ?? []) {
    if (!r.uid || r.uid === absender) continue;
    const vorschau = r.vorschau === true && typeof e.text === 'string';
    const erwaehnt = r.erwaehnt === true && e.art !== 'direkt';
    const schluessel = `${vorschau}-${erwaehnt}`;
    const g = gruppen.get(schluessel) ?? { uids: [], vorschau, erwaehnt };
    g.uids.push(r.uid);
    gruppen.set(schluessel, g);
  }
  return [...gruppen.values()];
}

/** Das Gespräch, wie es im Titel steht: der Absender, die Runde, die Baustelle. */
function nachrichtTitel(e: NachrichtEreignis): string {
  if (e.art === 'direkt') return e.von;
  if (e.art === 'runde') return e.runde?.trim() || 'Runde';
  return e.baustelle?.trim() ? `Baustelle ${e.baustelle.trim()}` : 'Baustelle';
}

/**
 * „Neue Nachricht“ — ohne Inhalt, außer der Empfänger hat die Vorschau
 * gewählt; dann die ersten 80 Zeichen. Eine Erwähnung sagt das. Dieselbe
 * Kennung je Gespräch: die neue Meldung ersetzt die vorige im
 * Sperrbildschirm, statt dass sich zwanzig stapeln.
 */
export function textNachricht(e: NachrichtEreignis, mitVorschau: boolean, erwaehnt = false): Meldung {
  const vorschau = mitVorschau && typeof e.text === 'string' && e.text.trim() ? e.text.trim() : null;
  const inhalt = vorschau ?? (e.anhang ? 'Anhang' : null);
  let body: string;
  if (e.art === 'direkt') {
    body = mitVorschau && inhalt ? inhalt : 'Neue Nachricht';
  } else if (erwaehnt) {
    body = mitVorschau && inhalt ? `${e.von} hat dich erwähnt: ${inhalt}` : `${e.von} hat dich erwähnt`;
  } else {
    body = mitVorschau && inhalt ? `${e.von}: ${inhalt}` : `Neue Nachricht von ${e.von}`;
  }
  return {
    title: nachrichtTitel(e),
    body,
    link: `/nachrichten/${e.kanal}`,
    tag: `nachricht-${e.kanal}`,
  };
}


/** Ein Einsatz im Plan der Person, wie `push_einsatz` ihn herausgibt (E85). */
export interface EinsatzImPlan {
  nr: string;
  kunde: string;
  /** 'HH:MM' oder leer: der ganze Tag. */
  von?: string | null;
  /** K-6: der Ort der Baustelle ohne Straße (`app.ort_aus_adresse`). Ältere Antworten tragen ihn nicht. */
  ort?: string | null;
}

/** Ein Termin im Plan der Person (V8): Art, Ort oder Baustelle, Uhrzeit. */
export interface TerminImPlan {
  art: string;
  /** Ortsname, sonst Kunde, sonst Baustellennummer — so nur mit Kundennamen gezeigt. */
  wo: string;
  von?: string | null;
  /** K-6: Baustellennummer und Ort ohne Straße, aus der Anschrift — nie `termine.ort_name`, das ist der Kundenname. */
  nr?: string | null;
  ort?: string | null;
}

/** Ein Tag nach morgen, der noch in die Meldung gehört (P-7). */
export interface WeitererPlantag {
  /** 'JJJJ-MM-TT' */
  datum: string;
  einsaetze: EinsatzImPlan[];
  termine: TerminImPlan[];
}

export interface EinsatzEreignis {
  uid: string;
  heute: EinsatzImPlan[];
  morgen: EinsatzImPlan[];
  /** Seit V8 (15.11.2026): die Termine, an denen die Person teilnimmt. Ältere Antworten tragen sie nicht. */
  termine_heute?: TerminImPlan[];
  termine_morgen?: TerminImPlan[];
  /** P-7: der heutige Tag in Wien, 'JJJJ-MM-TT'. Ältere Antworten tragen weder ihn noch `weitere`. */
  stand?: string;
  /** P-7: die Tage nach morgen bis zum nächsten Arbeitstag — die mit Einträgen und der Arbeitstag selbst. */
  weitere?: WeitererPlantag[];
  /**
   * K-6 (29.11.2026): die Einstellung des Betriebs „Kundennamen in
   * Push-Meldungen zeigen“. Nur `true` zeigt den Namen — fehlt sie (ältere
   * Datenbank), bleibt er weg: die Voreinstellung schützt.
   */
  kundenname?: boolean;
}

const WOCHENTAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

/**
 * „Montag“ — ab einer Woche Abstand (nach dem Betriebsurlaub) mit Datum,
 * sonst wäre offen, welcher Montag gemeint ist. In UTC gerechnet: es ist ein
 * Kalendertag, keine Uhrzeit.
 */
function plantagName(datum: string, stand?: string): string {
  const tag = Date.parse(`${datum}T00:00:00Z`);
  const name = WOCHENTAGE[new Date(tag).getUTCDay()];
  const abstand = stand ? (tag - Date.parse(`${stand}T00:00:00Z`)) / 86_400_000 : 0;
  return abstand >= 7 ? `${name}, ${kurzTag(datum)}` : name;
}

/**
 * DIE MELDUNG BEI GEÄNDERTEM PLAN (B6, E85): wie der Plan für heute und
 * morgen JETZT aussieht — nicht, was sich geändert hat. Eine Liste der
 * Änderungen wäre nach dem dritten Umplanen falsch; der Stand stimmt immer.
 * Eine Kennung je Person: die neue Meldung ersetzt die vorige.
 *
 * SEIT V8 MIT DEN TERMINEN: ein Termin ist für den Monteur ein Planeintrag
 * wie ein Einsatz („Besichtigung 08:00 Huber“). Ein Tag ohne beides heißt
 * „kein Einsatz“ wie bisher.
 *
 * SEIT K-6 OHNE KUNDENNAMEN (Kanzlei-Recherche 29.11.2026): die Meldung
 * steht auf dem gesperrten Bildschirm, für jeden lesbar. Vorgabe ist darum
 * „07:00 2026-014 in Graz“ — Uhrzeit, Baustellennummer, Ort ohne Straße, wie
 * die Notfall-Meldung (Grenze 28). Den Namen zeigt sie nur, wenn der Betrieb
 * „Kundennamen in Push-Meldungen zeigen“ einschaltet (Art. 25 DSGVO:
 * datenschutzfreundliche Voreinstellung).
 *
 * SEIT P-7 BIS ZUM NÄCHSTEN ARBEITSTAG: am Freitag steht auch der Montag da.
 * „Morgen“ bleibt immer stehen — wird am Freitag der Notdienst am Samstag
 * abgesagt, muss „Morgen: kein Einsatz“ da sein, sonst fährt jemand hin.
 */
export function textEinsatzplan(e: EinsatzEreignis): Meldung {
  const mitName = e.kundenname === true;
  const ortTeil = (ort?: string | null) => (ort ? `in ${ort}` : null);
  const tag = (einsaetze: EinsatzImPlan[], termine: TerminImPlan[] = []) => {
    const teile = [
      ...einsaetze.map((x) => (mitName
        ? `${x.von ? `${x.von} ` : ''}${x.kunde || x.nr}`
        : [x.von, x.nr, ortTeil(x.ort)].filter(Boolean).join(' '))),
      ...termine.map((t) => (mitName
        ? [terminArtName(t.art), t.von, t.wo].filter(Boolean).join(' ')
        : [terminArtName(t.art), t.von, t.nr, ortTeil(t.ort)].filter(Boolean).join(' '))),
    ];
    return teile.length === 0 ? 'kein Einsatz' : teile.join(', ');
  };
  return {
    title: 'Dein Einsatzplan hat sich geändert',
    body: [
      `Heute: ${tag(e.heute, e.termine_heute)}`,
      `Morgen: ${tag(e.morgen, e.termine_morgen)}`,
      ...(e.weitere ?? []).map((w) => `${plantagName(w.datum, e.stand)}: ${tag(w.einsaetze, w.termine)}`),
    ].join(' · '),
    link: '/my-schedule',
    tag: `einsatzplan-${e.uid}`,
  };
}

/** Was `push_notfall` für die Meldung eines Notfalls herausgibt (V8). */
export interface NotfallEreignis {
  nummer: string;
  ort: string | null;
  empfaenger: string[];
}

/**
 * NOTFALL IM AUFTRAGSEINGANG (V8): an die Führung, sofort. Im Sperrbildschirm
 * Nummer und Ort — nicht Name und Anliegen des Kunden; die stehen in der App.
 * Eine Kennung je Eingang: ein zweiter Anstoß ersetzt die Meldung.
 */
export function textNotfall(e: NotfallEreignis): Meldung {
  return {
    title: 'Notfall im Auftragseingang',
    body: e.ort ? `${e.nummer} · ${e.ort}` : e.nummer,
    link: '/eingaenge',
    tag: `notfall-${e.nummer}`,
  };
}

/** Ein geöffneter Notzugang — was `push_notzugang` liefert. */
export interface NotzugangEreignis {
  freigabe: string;
  bis: string;
  empfaenger: string[];
}

/**
 * DER SUPPORT HAT EINEN NOTZUGANG GEÖFFNET (S-4). Ohne den Grund (E-F17): er
 * ist Freitext und stünde am Sperrbildschirm; in der App steht er.
 */
export function textNotzugang(e: NotzugangEreignis): Meldung {
  const bis = new Date(e.bis).toLocaleString('de-AT', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna',
  });
  return {
    title: 'Senklot-Support: Notzugang geöffnet',
    body: `Der Support kann bis ${bis} in deinem Betrieb mitlesen.`,
    link: '/settings/support',
    tag: `notzugang-${e.freigabe}`,
  };
}
