/**
 * Rechnungen — auf Postgres.
 *
 * Der Bereich mit den härtesten Regeln, und zwar nicht aus Vorsicht: § 132
 * BAO verlangt sieben Jahre Aufbewahrung, § 11 UStG schreibt vor, was auf
 * einer Rechnung zu stehen hat. Eine ausgestellte Rechnung wird nicht
 * geändert und nicht gelöscht — sie wird storniert.
 *
 * AUS EINEM DOKUMENT WERDEN DREI TABELLEN: Kopf, Positionen und die
 * Abdeckung (welche Belege diese Rechnung verbraucht hat). Zusammen
 * geschrieben werden sie von `public.rechnung_anlegen`; eine Rechnung ohne
 * Positionen wäre eine Rechnung über nichts, mit einer verbrauchten Nummer,
 * die sich auch nicht mehr wegräumen lässt.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Invoice, InvoiceDiscount, KorrekturPosition, Mahnung, MahnungInhalt, RechnungsKopf, Rechnungskorrektur, WorkSheet,
} from '@/types';
import { RECHNUNGEN_JE_KUNDE } from '@/lib/listengrenzen';
import { abfragen, aendern, derClient, kanalHalten, NACHFASSEN_MS, rpcAlle, type WithId } from './kern';
import { objektAlsZeile, zeileAlsObjekt } from './felder';
import { KOPF_SPALTEN } from './rechnungSpalten';
import { ABDECKUNGSARTEN, anteilDerBaustelle, belegeNachArt, gleicheBaustelle } from '@/lib/sammelTeil';
import { PRAEFIX_VORGABE } from '@/lib/praefixe';
import { RechnungsAntwortUnklar } from '@/lib/rechnungsAntwort';
import { standHeute } from '@shared/forderungen';
import { todayStr } from '@/lib/time';

const RECHNUNGEN = 'invoices';
const POSITIONEN = 'invoice_lines';
const ABDECKUNG = 'invoice_coverage';

type Position = NonNullable<Invoice['positions']>[number];

/** Der Kopf, so wie er in der Datenbank steht. */
type KopfZeile = Omit<
  Invoice,
  'positions' | 'discount' | 'linkedEntries' | 'linkedOrders' | 'linkedWorkSheets' | 'linkedWartungen'
  | 'linkedRuestPositionen'
> & {
  discountMode?: InvoiceDiscount['mode'];
  discountValue?: number;
  discountLabel?: string;
};

interface Abdeckungszeile {
  invoiceId: string;
  art: string;
  zielId: string;
  /** Nur auf einer Sammelrechnung: zu welcher Baustelle der Beleg gehört. */
  projectNumber?: string | null;
}

/**
 * Köpfe, Positionen und Abdeckung zu ganzen Rechnungen zusammenfügen.
 *
 * ZWEI ABFRAGEN FÜR BELIEBIG VIELE RECHNUNGEN. Ein Journal über ein Quartal
 * holt sonst je Rechnung zwei — und der Buchhaltungs-Export läuft über
 * Hunderte.
 */
/**
 * „ÜBERFÄLLIG“ ENTSTEHT BEIM LESEN (E-B7, N-G-6), hier für jede Rechnung, die
 * in die App kommt — Listen, Akten, Suche, Kontoauszug, Exporte und Archiv.
 * Gespeichert steht oft noch „Offen“; darauf verlässt sich keine Stelle
 * dahinter. `rechnungLesestellen.test.ts` hält jede Abfrage hierauf fest.
 */
export function mitStandHeute<T extends Parameters<typeof standHeute>[0]>(kopf: T): T {
  return { ...kopf, paymentStatus: standHeute(kopf, todayStr()) };
}

/** Der Kopf als Rechnung, ohne Positionen und Abdeckung. */
function kopfAlsRechnung(k: WithId<KopfZeile>): WithId<RechnungsKopf> {
  const { discountMode, discountValue, discountLabel, ...rest } = mitStandHeute(k);
  const kopf = rest as WithId<RechnungsKopf>;
  /*
    Drei Spalten, ein Feld. Ein Rabatt ist entweder ein Anteil oder ein
    fester Betrag — beides zusammen gibt es bewusst nicht. Fehlt der Modus,
    gab es keinen Rabatt; ein leeres Objekt sähe aus wie einer über null.
  */
  if (discountMode) {
    const rabatt: InvoiceDiscount = { mode: discountMode, value: discountValue ?? 0 };
    if (discountLabel) rabatt.label = discountLabel;
    kopf.discount = rabatt;
  }
  return kopf;
}

async function zusammensetzen(
  koepfe: WithId<KopfZeile>[],
  companyId: string,
  client?: SupabaseClient,
): Promise<WithId<Invoice>[]> {
  if (koepfe.length === 0) return [];
  const kennungen = koepfe.map((k) => k.id);

  const [zeilen, abdeckung] = await Promise.all([
    abfragen<Position & { invoiceId: string; position: number }>(
      POSITIONEN,
      companyId,
      {
        wo: [{ art: 'in', feld: 'invoiceId', werte: kennungen }],
        sortiere: { feld: 'position' },
      },
      client,
    ),
    abfragen<Abdeckungszeile>(
      ABDECKUNG,
      companyId,
      { wo: [{ art: 'in', feld: 'invoiceId', werte: kennungen }] },
      client,
    ),
  ]);

  const nachRechnung = new Map<string, Position[]>();
  for (const z of zeilen) {
    const liste = nachRechnung.get(z.invoiceId) ?? [];
    // Nur die Felder einer Position — `id`, `companyId`, `invoiceId` und
    // `position` sind Buchhaltung der Datenbank und gehören nicht auf den Beleg.
    const pos: Position = { label: z.label, qty: z.qty, unit: z.unit, unitPrice: z.unitPrice, netto: z.netto };
    // Nur, was von der gewöhnlichen Position abweicht (M18).
    if (z.art && z.art !== 'position') pos.art = z.art;
    if (z.rabattProzent != null) pos.rabattProzent = Number(z.rabattProzent);
    if (z.materialId) pos.materialId = z.materialId;
    if (z.projectNumber) pos.projectNumber = z.projectNumber;
    liste.push(pos);
    nachRechnung.set(z.invoiceId, liste);
  }

  const belege = new Map<string, Map<string, string[]>>();
  // Auf einer Sammelrechnung weiß jeder Beleg seine Baustelle (E-F5).
  const jeBaustelle = new Map<string, Record<string, string[]>>();
  for (const a of abdeckung) {
    const proRechnung = belege.get(a.invoiceId) ?? new Map<string, string[]>();
    proRechnung.set(a.art, [...(proRechnung.get(a.art) ?? []), a.zielId]);
    belege.set(a.invoiceId, proRechnung);
    if (!a.projectNumber) continue;
    const schluessel = `${a.invoiceId}|${a.projectNumber}`;
    const teil = jeBaustelle.get(schluessel) ?? {};
    (teil[a.art] ??= []).push(a.zielId);
    jeBaustelle.set(schluessel, teil);
  }

  return koepfe.map((k) => {
    const rechnung: WithId<Invoice> = { ...kopfAlsRechnung(k), positions: nachRechnung.get(k.id) ?? [] };
    const proRechnung = belege.get(k.id);
    for (const [art, feld] of ABDECKUNGSARTEN) {
      const liste = proRechnung?.get(art);
      // Eine Wartung mit zwei Baustellen steht dort zweimal und zählt hier einmal.
      if (liste && liste.length > 0) rechnung[feld] = [...new Set(liste)];
    }
    if (rechnung.baustellen) {
      rechnung.baustellen = rechnung.baustellen.map((b) => ({ ...b, belege: jeBaustelle.get(`${k.id}|${b.projectNumber}`) ?? {} }));
    }
    return rechnung;
  });
}

/**
 * Nur die UNBEZAHLTEN Rechnungen — für die Summen auf der Startseite und für
 * den Mahnlauf.
 *
 * Ohne Zeitgrenze und von Natur aus klein: offene Forderungen sind der
 * Ausnahmezustand, nicht der Bestand. Der Mahnlauf lief früher über die
 * Arbeitsliste, und die schneidet nach Anlagedatum ab — damit sah er
 * ausgerechnet die Forderungen NICHT, die am längsten offen sind.
 */
export async function listUnpaidInvoices(companyId: string) {
  return zusammensetzen(await unbezahlteKoepfe(companyId), companyId);
}

function unbezahlteKoepfe(companyId: string) {
  return abfragen<KopfZeile>(RECHNUNGEN, companyId, {
    /*
      „Teilbezahlt" GEHÖRT HIERHER. Eine Rechnung, auf die 400 von 1.000 €
      gekommen sind, ist unbezahlt — nur eben nicht ganz. Ohne sie fehlten
      dem Mahnlauf und den Summen der Startseite ausgerechnet die Fälle, bei
      denen schon einmal jemand nachgefragt hat.
    */
    wo: [{ art: 'in', feld: 'paymentStatus', werte: ['Offen', 'Überfällig', 'Teilbezahlt'] }],
    spalten: KOPF_SPALTEN,
  });
}

/**
 * Dieselben unbezahlten Rechnungen, nur die Köpfe — für die Startseite
 * (Nachweis mit dreifachem Bestand, 19.10.2026). Ihre Hinweise und der
 * Mahnlauf lesen Beträge, Fristen und Mahnstand, nie Positionen oder
 * Abdeckung; die kamen bis hierher mit — eine Anfrage später und bei 300
 * offenen Rechnungen rund 40 KB, auf dem Weg, an dem die Seite steht.
 */
export async function listUnpaidInvoiceKoepfe(companyId: string): Promise<WithId<RechnungsKopf>[]> {
  return (await unbezahlteKoepfe(companyId)).map(kopfAlsRechnung);
}

/**
 * Die jüngsten Rechnungen, live, mit ausdrücklicher Obergrenze — nur die
 * KÖPFE (L6), für die Liste der Rechnungsverwaltung und die Leseliste der
 * Projektleitung. Positionen, Abdeckung und Leistungsnachweis holt erst, wer
 * eine Rechnung öffnet (`listInvoicesByIds`). Bis 17.11.2026 kamen sie für
 * jede Rechnung der Liste mit, bei jedem Besuch und jeder Live-Meldung
 * (`subscribeRecentInvoices`, entfernt: nichts nutzte es mehr).
 *
 * EIGENES ABONNEMENT STATT `abonnieren`: beobachtet wird der Kopf, und bei
 * jeder Meldung wird die Liste neu geholt.
 *
 * `geaendert` meldet, dass sich an IRGENDEINER Rechnung des Betriebs etwas
 * getan hat — auch an einer, die zu alt für diese Liste ist — und nach
 * einem Wiederaufbau, weil in der Pause etwas geschehen sein kann. Nicht
 * beim ersten Aufbau: da lädt die Ansicht ohnehin. Damit hält die Ansicht
 * ihre offenen Forderungen aktuell (seit 11.10.2026).
 */
export function subscribeRecentInvoiceKoepfe(
  companyId: string,
  max: number,
  cb: (rows: WithId<RechnungsKopf>[]) => void,
  onError: (e: Error) => void,
  client?: SupabaseClient,
  geaendert?: () => void,
): () => void {
  return jungeRechnungenHalten(
    companyId,
    async (c) => (await abfragen<KopfZeile>(RECHNUNGEN, companyId, {
      sortiere: { feld: 'createdAt', absteigend: true },
      grenze: max,
      spalten: KOPF_SPALTEN,
    }, c)).map(kopfAlsRechnung),
    cb, onError, client, geaendert,
  );
}

function jungeRechnungenHalten<R>(
  companyId: string,
  laden: (c: SupabaseClient) => Promise<R[]>,
  cb: (rows: R[]) => void,
  onError: (e: Error) => void,
  client?: SupabaseClient,
  geaendert?: () => void,
): () => void {
  const c = derClient(client);
  let gestoppt = false;
  let schonBereit = false;
  let laeuft: Promise<void> | null = null;
  let nochmal = false;
  let nachfassen: ReturnType<typeof setTimeout> | undefined;

  const holen = (): Promise<R[]> => laden(c);

  // Meldungen werden zusammengefasst, nicht gestapelt: liefen zwei
  // Nachladungen nebeneinander, könnte die ältere als letzte zurückkommen
  // und die Ansicht auf einen überholten Stand zurückwerfen.
  const anstossen = (): void => {
    if (laeuft) { nochmal = true; return; }
    laeuft = holen()
      .then((zeilen) => { if (!gestoppt) cb(zeilen); })
      .catch((e: unknown) => { if (!gestoppt) onError(e as Error); })
      .finally(() => {
        laeuft = null;
        if (nochmal && !gestoppt) { nochmal = false; anstossen(); }
      });
  };

  // Wiederaufbau wie überall — siehe `kanalHalten`. Ein Abriss war hier
  // vorher sofort ein roter Kasten mitten in der Rechnungsansicht.
  const stoppKanal = kanalHalten({
    tabelle: RECHNUNGEN,
    filter: `company_id=eq.${companyId}`,
    beiAenderung: () => {
      anstossen();
      geaendert?.();
    },
    beiEigener: () => {
      anstossen();
      geaendert?.();
    },
    beiBereit: () => {
      anstossen();
      if (schonBereit) geaendert?.();
      schonBereit = true;
      nachfassen = setTimeout(anstossen, NACHFASSEN_MS);
    },
    client: c,
  });

  return () => {
    gestoppt = true;
    if (nachfassen) clearTimeout(nachfassen);
    stoppKanal();
  };
}

/**
 * Die Rechnungen EINES ZEITRAUMS — nach RECHNUNGSdatum, nicht nach Anlagedatum.
 *
 * Eine im Jänner nachgetragene Dezember-Rechnung gehört ins Dezember-Journal;
 * danach fragt der Steuerberater.
 *
 * KEINE Obergrenze. Der Zeitraum IST die Grenze, und ein Export, der
 * stillschweigend bei tausend Rechnungen aufhört, wäre genau der Fehler, den
 * diese Funktion behebt: die Lückenprüfung im Nummernkreis meldete sonst
 * Lücken, die keine sind.
 */
/** Was das Belegarchiv von einer gemahnten Rechnung festhält. */
export type GemahnteRechnung = Pick<
  Invoice,
  'id' | 'invoiceNumber' | 'customerName' | 'projectNumber' | 'weitereBaustellen' | 'totalBrutto' | 'paymentStatus' | 'mahnstufe' | 'gemahntAm' | 'mahnfrist' | 'mahnspesen'
>;

/** Woraus sich der Zahlstand zum Tag des Exports ergibt (`standHeute`). */
const STAND_SPALTEN = 'payment_status,due_date,bezahlt_betrag,korrektur_brutto,ruecklass_betrag,ruecklass_bis,ruecklass_garantie_am,ruecklass_faellig_gestellt';

/**
 * Die Rechnungen, deren LETZTE Mahnung in einen Zeitraum fällt — nur der
 * Kopf, ohne Grenze. Nach dem Tag der Mahnung, nicht der Rechnung: eine
 * Rechnung vom Dezember, im Januar gemahnt, gehört mit der Mahnung ins neue
 * Jahr.
 */
export async function listGemahntInRange(companyId: string, von: string, bis: string) {
  const zeilen = await abfragen<GemahnteRechnung & Pick<Invoice, 'dueDate'>>(RECHNUNGEN, companyId, {
    spalten: `id,invoice_number,customer_name,project_number,weitere_baustellen,total_brutto,mahnstufe,gemahnt_am,mahnfrist,mahnspesen,${STAND_SPALTEN}`,
    wo: [
      { art: 'ab', feld: 'gemahntAm', wert: von },
      { art: 'bis', feld: 'gemahntAm', wert: bis },
    ],
    sortiere: { feld: 'gemahntAm' },
  });
  return zeilen.map(mitStandHeute);
}

/** Was die Startseite von einer Rechnung mit Bankgarantie braucht. */
export type GarantieRechnung = Pick<
  Invoice,
  'invoiceNumber' | 'customerName' | 'paymentStatus' | 'ruecklassGarantieAm' | 'ruecklassGarantieBank' | 'ruecklassGarantieNr' | 'ruecklassGarantieBis'
>;

/**
 * Rechnungen, deren Bankgarantie in einem Zeitraum endet — nur der Kopf.
 * Eigene Abfrage, weil eine abgelöste Rechnung meist bezahlt ist und in den
 * offenen Posten der Startseite nicht mehr steht.
 */
export function listGarantienEndenIn(companyId: string, von: string, bis: string) {
  return abfragen<GarantieRechnung>(RECHNUNGEN, companyId, {
    spalten: 'id,invoice_number,customer_name,payment_status,ruecklass_garantie_am,ruecklass_garantie_bank,ruecklass_garantie_nr,ruecklass_garantie_bis',
    wo: [
      { art: 'ab', feld: 'ruecklassGarantieBis', wert: von },
      { art: 'bis', feld: 'ruecklassGarantieBis', wert: bis },
    ],
    sortiere: { feld: 'ruecklassGarantieBis' },
  });
}

export async function listInvoicesInRange(companyId: string, von: string, bis: string) {
  /*
    DAZU DIE RECHNUNGEN, DIE IN DIESEM ZEITRAUM STORNIERT WURDEN — auch wenn
    sie selbst aus einem früheren stammen (Prüflauf 25.09.2026, P2-14). Der
    Storno gehört als Gegenbuchung in den Zeitraum, in dem er geschah; ohne
    diese zweite Abfrage stand er in keinem Export. Gesucht wird einen Tag
    weiter, weil der Stornotag in Ortszeit zählt und die Spalte in UTC
    steht — die Exporte schneiden danach genau auf den Tag zu.
  */
  /*
    UND NACH DEM TAG DER STORNORECHNUNG (Runde 3, M7): ihr Belegdatum ist der
    Tag ihrer Ausstellung (`stornoBelegTag`), und der kann nach dem Storno
    liegen.
  */
  const [nachDatum, nachStorno, nachStornorechnung, korrekturen] = await Promise.all([
    abfragen<KopfZeile>(RECHNUNGEN, companyId, {
      wo: [
        { art: 'ab', feld: 'invoiceDate', wert: von },
        { art: 'bis', feld: 'invoiceDate', wert: bis },
      ],
      sortiere: { feld: 'invoiceDate' },
    }),
    abfragen<KopfZeile>(RECHNUNGEN, companyId, {
      wo: [
        { art: 'ab', feld: 'cancelledAt', wert: tagVerschoben(von, -1) },
        { art: 'bis', feld: 'cancelledAt', wert: tagVerschoben(bis, 1) },
      ],
    }),
    abfragen<KopfZeile>(RECHNUNGEN, companyId, {
      wo: [
        { art: 'ab', feld: 'stornoAm', wert: tagVerschoben(von, -1) },
        { art: 'bis', feld: 'stornoAm', wert: tagVerschoben(bis, 1) },
      ],
    }),
    // Und die Korrekturen des Zeitraums, gleich wann ihre Rechnung geschrieben wurde (G-10).
    abfragen<Rechnungskorrektur>(KORREKTUREN, companyId, {
      wo: [
        { art: 'ab', feld: 'datum', wert: von },
        { art: 'bis', feld: 'datum', wert: bis },
      ],
      sortiere: { feld: 'datum' },
    }),
  ]);
  const schon = new Set(nachDatum.map((k) => k.id));
  const dazu = [...nachStorno, ...nachStornorechnung].filter((k) => {
    if (schon.has(k.id)) return false;
    schon.add(k.id);
    return true;
  });
  for (const k of dazu) schon.add(k.id);
  const korrigiert = await listInvoicesByIds(companyId, korrekturen.map((k) => k.invoiceId).filter((id) => !schon.has(id)));
  const alle = [...(await zusammensetzen([...nachDatum, ...dazu], companyId)), ...korrigiert];
  if (korrekturen.length === 0) return alle;
  // Was eine Aufhebung aufhebt, nennt ihr Beleg mit Nummer und Datum — auch aus einem früheren Zeitraum.
  const aufgehoben = korrekturen.flatMap((k) => (k.hebtAuf && !korrekturen.some((x) => x.id === k.hebtAuf) ? [k.hebtAuf] : []));
  const fruehere = aufgehoben.length > 0
    ? await abfragen<Rechnungskorrektur>(KORREKTUREN, companyId, { wo: [{ art: 'in', feld: 'id', werte: aufgehoben }] })
    : [];
  return alle.map((i) => {
    const eigene = [...fruehere, ...korrekturen].filter((k) => k.invoiceId === i.id);
    return eigene.length > 0 ? { ...i, korrekturen: eigene } : i;
  });
}

/**
 * Die Rechnungs- und Stornonummern desselben Jahres VOR einem Zeitraum —
 * für die Lückenprüfung an der Grenze zweier Exporte (Durchsicht 15.11.2026,
 * G8). Nur die Nummern und was es braucht, um eine Stornorechnung ihrem Tag
 * zuzuordnen; das Jahr hat so viele Rechnungen, wie es hat. Zählt der Betrieb
 * durchlaufend (G-12), endet der Kreis nicht mit dem Jahr: dann kommt das
 * Vorjahr dazu, sonst bliebe eine Lücke am Jahreswechsel unbemerkt.
 */
export async function rechnungsnummernVorZeitraum(companyId: string, von: string, durchlaufend = false): Promise<string[]> {
  const jahrBeginn = `${Number(von.slice(0, 4)) - (durchlaufend ? 1 : 0)}-01-01`;
  if (von <= jahrBeginn) return [];
  const vortag = tagVerschoben(von, -1);
  const [rechnungen, stornos, korrekturen] = await Promise.all([
    abfragen<{ invoiceNumber: string }>(RECHNUNGEN, companyId, {
      wo: [
        { art: 'ab', feld: 'invoiceDate', wert: jahrBeginn },
        { art: 'bis', feld: 'invoiceDate', wert: vortag },
      ],
      spalten: 'id,invoice_number',
    }),
    abfragen<Pick<Invoice, 'stornoNummer' | 'stornoAm' | 'cancelledAt'>>(RECHNUNGEN, companyId, {
      wo: [
        { art: 'ab', feld: 'stornoAm', wert: tagVerschoben(jahrBeginn, -1) },
        { art: 'bis', feld: 'stornoAm', wert: tagVerschoben(von, 1) },
      ],
      spalten: 'id,storno_nummer,storno_am,cancelled_at',
    }),
    abfragen<Pick<Rechnungskorrektur, 'nummer'>>(KORREKTUREN, companyId, {
      wo: [
        { art: 'ab', feld: 'datum', wert: jahrBeginn },
        { art: 'bis', feld: 'datum', wert: vortag },
      ],
      spalten: 'id,nummer',
    }),
  ]);
  // Der Tag der Stornorechnung zählt in Wien (`stornoBelegTag`), die Spalte steht in UTC.
  const tagIn = (ms: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date(ms));
  return [
    ...rechnungen.map((r) => r.invoiceNumber),
    ...stornos
      .filter((r) => r.stornoNummer && r.stornoAm != null && tagIn(r.stornoAm) >= jahrBeginn && tagIn(r.stornoAm) < von)
      .map((r) => r.stornoNummer!),
    ...korrekturen.map((k) => k.nummer),
  ];
}

/**
 * Bestimmte Rechnungen, nach Kennung — für den Zahlungsstapel (Testbericht
 * 30.09.2026, H7 vorgebaut): eine Zahlung im Zeitraum gehört oft zu einer
 * Rechnung aus einem früheren.
 */
export async function listInvoicesByIds(companyId: string, ids: string[]) {
  const eindeutig = [...new Set(ids.filter(Boolean))];
  if (eindeutig.length === 0) return [];
  const koepfe = await abfragen<KopfZeile>(RECHNUNGEN, companyId, {
    wo: [{ art: 'in', feld: 'id', werte: eindeutig }],
  });
  return zusammensetzen(koepfe, companyId);
}

/** '2026-09-01' und −1 → '2026-08-31'. Gerechnet in UTC, damit keine Zeitumstellung dazwischenfunkt. */
function tagVerschoben(iso: string, tage: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`) + tage * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Alle Rechnungen EINER BAUSTELLE — ohne Zeitgrenze und ohne Statusfilter.
 *
 * Gebraucht für den Abzug auf der Schlussrechnung: abgezogen wird eine
 * Anzahlung, die der Kunde längst BEZAHLT hat. Sie steht damit weder in den
 * offenen Posten noch verlässlich in der Liste der jüngsten Rechnungen — bei
 * einer Baustelle über vier Monate liegen Dutzende andere dazwischen. Ohne
 * diese Abfrage stünde die eine Rechnung, um die es geht, nicht zur Auswahl.
 *
 * Nach mehreren SCHREIBWEISEN gesucht, wie bei den Zeiteinträgen: Altbestände
 * schreiben die Nummer mal mit, mal ohne „PR-".
 */
export async function listInvoicesForProject(
  companyId: string,
  projectNumber: string,
): Promise<WithId<Invoice>[]> {
  return listInvoicesForProjects(companyId, [projectNumber]);
}

/**
 * Dieselben Rechnungen EINER BAUSTELLE, nur die Köpfe — für ihre Akte (L-3,
 * 25.12.2026). Vorschau, Weg und „bereit zum Abschluss“ lesen Art, Beträge
 * und Stand; die Positionen holt das Fenster beim Öffnen. ALLE Köpfe, ohne
 * Grenze: `abschlussReif` urteilt über jede Rechnung der Baustelle.
 */
export async function listInvoiceKoepfeForProject(
  companyId: string,
  projectNumber: string,
): Promise<WithId<RechnungsKopf>[]> {
  return jeGefragteBaustelle((await koepfeDerBaustellen(companyId, [projectNumber], KOPF_SPALTEN)).map(kopfAlsRechnung), [projectNumber]);
}

/**
 * Die Köpfe aller Rechnungen dieser Baustellen — auch der Sammelrechnungen,
 * auf denen eine von ihnen weiter hinten steht (E-F5): im Kopf der Rechnung
 * steht nur die erste.
 */
async function koepfeDerBaustellen(companyId: string, projectNumbers: readonly string[], spalten?: string): Promise<WithId<KopfZeile>[]> {
  const formen = formenAller(projectNumbers);
  if (formen.length === 0) return [];
  const [eigene, sammel] = await Promise.all([
    abfragen<KopfZeile>(RECHNUNGEN, companyId, {
      wo: [{ art: 'in', feld: 'projectNumber', werte: formen }],
      ...(spalten ? { spalten } : {}),
    }),
    rpcAlle<Record<string, unknown>>('sammelrechnungen_der_baustellen', { p_nummern: formen }, undefined, spalten),
  ]);
  const da = new Set(eigene.map((k) => k.id));
  return [
    ...eigene,
    ...sammel
      .filter((z) => z.company_id === companyId && !da.has(z.id as string))
      .map((z) => zeileAlsObjekt<WithId<KopfZeile>>(RECHNUNGEN, z)),
  ];
}

/** Eine Baustelle, deren Rechnungen an denselben Empfänger gehen — mit dem, was auf ihr offen ist. */
export interface SammelBaustelle {
  id: string;
  projectNumber: string;
  customerName: string;
  bezeichnung?: string | null;
  address?: string | null;
  /** Ist etwas zu verrechnen? Die übrigen kommen nur auf eine Suche hin. */
  offen: boolean;
  scheine: number;
  stunden: number;
  material: number;
  wartungen: number;
  /** Die Pauschale oder der Einheitspreis ist noch nicht verrechnet. */
  pauschale: boolean;
  zuletzt?: string | null;
  /** Nummern offener Anzahlungen und Teilrechnungen — dann braucht sie ihre eigene Schlussrechnung. */
  anzahlung?: string | null;
  /** Womit ihre Pauschale schon verrechnet ist. */
  verrechnet?: string | null;
}

/** Welche Baustellen auf eine Sammelrechnung an diesen Empfänger können (E-F5) — `sammelrechnung_auswahl`. */
export async function sammelrechnungAuswahl(empfaenger: string, suche?: string): Promise<SammelBaustelle[]> {
  const { data, error } = await derClient().rpc('sammelrechnung_auswahl', { p_empfaenger: empfaenger, p_suche: suche?.trim() || null });
  if (error) throw new Error(error.message);
  return (data ?? []) as SammelBaustelle[];
}

/** Jede Sammelrechnung einmal je gefragter Baustelle, auf deren Teil zugeschnitten; alle anderen, wie sie sind. */
function jeGefragteBaustelle<T extends RechnungsKopf>(rechnungen: T[], gefragt: readonly string[]): T[] {
  return rechnungen.flatMap((r) => (r.baustellen
    ? r.baustellen
      .filter((b) => gefragt.some((n) => gleicheBaustelle(n, b.projectNumber)))
      .map((b) => anteilDerBaustelle(r, b.projectNumber))
    : [r]));
}

/**
 * Alle Schreibweisen mehrerer Baustellennummern (mit und ohne „PR-“ aus
 * Altbeständen) — für die Abfrage über viele Baustellen in einem Zug.
 */
function formenAller(projectNumbers: readonly string[]): string[] {
  const formen = new Set<string>();
  for (const roh of projectNumbers) {
    const blank = (roh ?? '').trim().replace(/^PR-/i, '');
    if (!blank) continue;
    formen.add(roh.trim());
    formen.add(blank);
    formen.add(`PR-${blank}`);
  }
  return [...formen];
}

/**
 * Die Rechnungen MEHRERER Baustellen in einem Zug — für die Nachkalkulation,
 * wie `listWorkSheetsForProjects`: drei Abfragen statt drei je Baustelle.
 * Ohne Zeitgrenze und ohne Statusfilter wie `listInvoicesForProject`. Eine
 * Sammelrechnung kommt je gefragter Baustelle einmal, mit deren Anteil.
 */
export async function listInvoicesForProjects(
  companyId: string,
  projectNumbers: readonly string[],
): Promise<WithId<Invoice>[]> {
  return jeGefragteBaustelle(await zusammensetzen(await koepfeDerBaustellen(companyId, projectNumbers), companyId), projectNumbers);
}

/**
 * Welche dieser Handwerksscheine VERRECHNET sind: auf einer GÜLTIGEN Rechnung
 * stehen — über ALLE Rechnungen, nicht nur die geladenen —, in einer schon
 * verrechneten Pauschale stecken (Befund 09.11.2026) oder, ohne Material, an
 * einem Tag liegen, den eine gültige Rechnung schon abgerechnet hat (A1,
 * 12.11.2026).
 *
 * Gebraucht für „nicht verrechnete Leistung" (Prüflauf 25.09.2026, P2-03)
 * und die Rechnung einer Baustelle. Ein Storno zählt nicht: er gibt seine
 * Scheine frei.
 *
 * DIE REGELN STEHEN IN DER DATENBANK (Durchsicht 15.11.2026, P3):
 * `scheine_verrechnet` fragt denselben Kern wie `scheine_unverrechnet`, aus
 * dem Startseite, Rechnungen und Scheinliste ihre Liste über ALLE Scheine
 * holen. Vorher standen sie hier in vier Abfragen — und die Listen sahen nur
 * die 60 jüngsten Scheine. Eine Quelle, damit Baustellenakte und Liste nie
 * verschiedene Antworten geben.
 */
export async function scheineAufRechnung(
  companyId: string,
  scheinIds: string[],
): Promise<string[]> {
  void companyId;
  const ids = [...new Set(scheinIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const { data, error } = await derClient().rpc('scheine_verrechnet', { p_ids: ids });
  if (error) throw new Error(error.message);
  return ((data ?? []) as (string | { scheine_verrechnet: string })[])
    .map((z) => (typeof z === 'string' ? z : z.scheine_verrechnet));
}

/** Ein unterschriebener Schein, der auf keiner Rechnung steht — nur der Kopf. */
export interface UnverrechneterSchein {
  id: string;
  projectNumber: string;
  customerName: string;
  datum: string;
  abrechnung: WorkSheet['abrechnung'];
}

type UnverrechnetZeile = { id: string; project_number: string; customer_name: string; datum: string; abrechnung: WorkSheet['abrechnung'] };

const alsUnverrechnet = (z: UnverrechnetZeile): UnverrechneterSchein => ({
  id: z.id, projectNumber: z.project_number, customerName: z.customer_name, datum: z.datum, abrechnung: z.abrechnung,
});

/*
  „NICHT VERRECHNET“ SO KNAPP, WIE DIE ANSICHT ES BRAUCHT (L22, Messung gegen
  den gewachsenen Bestand). Bis hierher holte jede Ansicht ALLE unverrechneten
  Scheine — in Seiten zu 500, eine nach der anderen, und jede Seite rechnete
  den Kern neu. Bei 9.888 Scheinen waren das 20 Anfragen und gut 8 s, bevor
  Startseite und Rechnungen standen. Jetzt fragt jede Ansicht, was sie zeigt:
  die Startseite die Zahl, Rechnungen je Baustelle eine Zeile, die
  Scheinliste eine Seite. Die Regeln stehen weiter in EINEM Kern
  (`app.scheine_verrechnet_kern`).
*/

/** Zahl der unverrechneten Scheine, davon bis `altBis` (einschließlich), und der älteste Tag. */
export interface UnverrechnetStand {
  anzahl: number;
  alt: number;
  aeltester: string | null;
}

/** Der Stand über ALLE unterschriebenen Scheine (`scheine_unverrechnet_stand`) — eine Zeile. */
export async function scheineUnverrechnetStand(altBis: string): Promise<UnverrechnetStand> {
  const { data, error } = await derClient().rpc('scheine_unverrechnet_stand', { p_alt_bis: altBis });
  if (error) throw new Error(error.message);
  const z = ((data ?? []) as { anzahl: number; alt: number; aeltester: string | null }[])[0];
  return { anzahl: Number(z?.anzahl ?? 0), alt: Number(z?.alt ?? 0), aeltester: z?.aeltester ?? null };
}

/** Eine Baustelle mit unverrechneten Scheinen: ihr ältester Schein vertritt sie, dazu ihre Zahl. */
export interface UnverrechneteBaustelle extends UnverrechneterSchein {
  anzahl: number;
}

/**
 * Je Baustelle eine Zeile (`scheine_unverrechnet_baustellen`) — in EINER
 * Antwort, auch über 1.000 Baustellen: die Datenbank gibt sie als einen Wert.
 */
export async function scheineUnverrechnetJeBaustelle(): Promise<UnverrechneteBaustelle[]> {
  const { data, error } = await derClient().rpc('scheine_unverrechnet_baustellen');
  if (error) throw new Error(error.message);
  return ((data ?? []) as (UnverrechnetZeile & { anzahl: number })[])
    .map((z) => ({ ...alsUnverrechnet(z), anzahl: Number(z.anzahl) || 0 }));
}

/**
 * Eine Seite der unverrechneten Scheine, älteste zuerst (`scheine_unverrechnet`)
 * — für die Scheinliste, die blättert, statt alles zu holen.
 */
export async function scheineUnverrechnetSeite(ab: number, anzahl: number): Promise<UnverrechneterSchein[]> {
  const { data, error } = await derClient().rpc('scheine_unverrechnet').range(ab, ab + anzahl - 1);
  if (error) throw new Error(error.message);
  return ((data ?? []) as UnverrechnetZeile[]).map(alsUnverrechnet);
}

/** Wie viele Treffer die Suche zeigt — wer mehr braucht, sucht genauer. */
export const RECHNUNG_TREFFER = 100;

/**
 * Rechnungen suchen — ÜBER ALLE, auf dem Server.
 *
 * Die Liste lädt nur die jüngsten; die Suche lief bisher im Browser über
 * genau diese. Wer eine Rechnung aus dem Vorjahr suchte, fand sie nicht und
 * musste erst „Ältere laden" drücken — ohne zu wissen, wie oft. Gesucht wird
 * nach Nummer, Kunde und Baustelle, auch mitten im Wort, jüngste zuerst.
 */
export async function sucheRechnungen(
  companyId: string,
  begriff: string,
  max = RECHNUNG_TREFFER,
): Promise<WithId<Invoice>[]> {
  // Auch nach der Nummer einer Stornorechnung: sie steht an der stornierten Rechnung.
  if (!begriff.trim()) return [];
  const koepfe = await abfragen<KopfZeile>(RECHNUNGEN, companyId, {
    suche: { spalten: ['invoice_number', 'storno_nummer', 'korrektur_nummern', 'customer_name', 'project_number', 'weitere_baustellen'], begriff },
    sortiere: { feld: 'invoiceDate', absteigend: true },
    grenze: max,
  });
  return zusammensetzen(koepfe, companyId);
}

/** Ein Treffer im Suchfenster: nur der Kopf, ohne Positionen. */
export interface RechnungsTreffer {
  id: string;
  invoiceNumber: string;
  stornoNummer?: string | null;
  korrekturNummern?: string | null;
  customerName: string;
  projectNumber: string;
  weitereBaustellen?: string | null;
  invoiceDate: string;
}

/**
 * RECHNUNGEN NACH NUMMER, FÜR „SUCHEN ODER SPRINGEN“ (C3, E91).
 *
 * Nur die Nummer und die Stornonummer: nach dem Kunden sucht das Fenster
 * schon unter „Kunden“ — sonst stünde zu „Huber“ jede seiner Rechnungen
 * darunter. Nur die Köpfe: fünf Treffer brauchen keine Positionen.
 */
export async function rechnungenNachNummer(
  companyId: string,
  begriff: string,
  max: number,
): Promise<RechnungsTreffer[]> {
  if (!begriff.trim()) return [];
  return abfragen<RechnungsTreffer>(RECHNUNGEN, companyId, {
    suche: { spalten: ['invoice_number', 'storno_nummer', 'korrektur_nummern'], begriff },
    spalten: 'id,invoice_number,storno_nummer,korrektur_nummern,customer_name,project_number,weitere_baustellen,invoice_date',
    sortiere: { feld: 'invoiceDate', absteigend: true },
    grenze: max,
  });
}



const KENNUNG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Die Rechnungen EINES KUNDEN, nur die Köpfe — für die Kundenakte (L-3,
 * 25.12.2026). Bis dahin kam jede Rechnung ganz, mit Positionen, Abdeckung
 * und Leistungsnachweis, um Nummer, Betrag und Stand zu zeigen; die ganze
 * holt das Fenster beim Öffnen (`listInvoicesByIds`).
 *
 * NICHT NUR ÜBER DIE KUNDENKENNUNG: die App schreibt auf eine Rechnung den
 * Namen, nicht die Kennung — ihr Kunde ergibt sich aus der Baustelle. Gesucht
 * wird deshalb über beides: die Kennung, wo sie steht, und die Baustellen
 * des Kunden. Nach dem Namen gerade NICHT: ein umbenannter Kunde behält auf
 * seinen alten Rechnungen den alten Namen, und zwei Kunden gleichen Namens
 * sähen die Rechnungen des anderen.
 */
export async function listInvoiceKoepfeForCustomer(
  companyId: string,
  customerId: string,
): Promise<WithId<RechnungsKopf>[]> {
  /*
    IN DER DATENBANK, NICHT ÜBER EINE LISTE IN DER ADRESSE (A10). Vorher
    standen die Kennungen aller Baustellen des Kunden in einer
    `or`-Zeichenkette; ab gut 220 Baustellen lehnte das Gateway die Adresse
    ab, und die Akte zeigte dauerhaft „konnte nicht geladen werden“.
    `rechnungen_des_kunden` läuft mit den Rechten des Aufrufers — derselbe
    Zeilenschutz wie bisher.
  */
  if (!KENNUNG.test(customerId)) return [];
  const { data, error } = await derClient().rpc('rechnungen_des_kunden', { p_kunde: customerId, p_grenze: RECHNUNGEN_JE_KUNDE })
    .select(KOPF_SPALTEN);
  if (error) throw new Error(error.message);
  const zeilen = (data ?? []) as unknown as Record<string, unknown>[];
  /*
    AN DER GRENZE KOMMEN ALLE OFFENEN DAZU (D2-C4): sonst fehlte eine
    unbezahlte Rechnung aus dem Vorjahr still in „Offen“ und in der Summe.
    Unter der Grenze sind sie schon dabei — dann keine zweite Anfrage.
  */
  if (zeilen.length >= RECHNUNGEN_JE_KUNDE) {
    const da = new Set(zeilen.map((z) => z.id));
    zeilen.push(...(await rpcAlle<Record<string, unknown>>('rechnungen_des_kunden_offen', { p_kunde: customerId }, undefined, KOPF_SPALTEN)).filter((z) => !da.has(z.id)));
  }
  return zeilen
    .filter((z) => z.company_id === companyId)
    .map((z) => kopfAlsRechnung(zeileAlsObjekt<KopfZeile>(RECHNUNGEN, z)));
}

/**
 * Wie viele Rechnungen der Kunde insgesamt hat — nur an der Grenze gefragt.
 * Aus der Liste geht es nicht: ihr `limit` deckelt auch eine Zählung.
 */
export async function zaehleRechnungenDesKunden(customerId: string): Promise<number> {
  const { data, error } = await derClient().rpc('rechnungen_des_kunden_zahl', { p_kunde: customerId });
  if (error) throw new Error(error.message);
  return Number(data);
}

export type NewInvoice = Omit<Invoice, 'id' | 'companyId' | 'createdAt'>;

/**
 * Eine Rechnung, wie die Ansicht sie zum Ausstellen gibt: ohne Nummer und
 * ohne Tage. Datum, Zahlungsziel und Skontofrist rechnet die Datenbank aus der
 * Vereinbarung in Tagen (Grenze 30) — ein Gerät mit falscher Uhr stellt so
 * trotzdem richtig aus. Feste Tage nehmen Übernahme und Prüfungen; ein
 * mitgeschicktes `invoiceDate` muss sonst der heutige Tag sein.
 */
export type Rechnungsentwurf = Omit<NewInvoice, 'invoiceNumber' | 'invoiceDate' | 'dueDate'> & {
  invoiceDate?: string;
  dueDate?: string;
  zahlungszielTage?: number;
  skontoTage?: number | null;
};

/** Was die Datenbank zu einer ausgestellten Rechnung sagt — diese Tage gehören auf den Beleg. */
export interface Ausgestellt {
  id: string;
  invoiceNumber: string;
  invoiceDate?: string;
  dueDate?: string;
  skontoBis?: string;
  bereits?: boolean;
}

/**
 * Ein leeres Datumsfeld ist NICHT angegeben, nicht „der 1. Jänner".
 *
 * In der App heisst „nicht angegeben" ein Leerstring — so gibt es ein
 * `<input type="date">` ein leeres Feld heraus, und so steht es im Zustand
 * der Ansicht. Eine Datumsspalte kennt dafür nur NULL; `""` weist Postgres
 * mit „invalid input syntax for type date" ab.
 *
 * WAS OHNE DIESE UMSETZUNG PASSIERTE: eine Rechnung ohne Leistungszeitraum
 * liess sich gar nicht anlegen — und sie scheiterte an der SCHLECHTESTEN
 * Stelle, nämlich nachdem die Nummer verbindlich gezogen und die Belege
 * gesperrt waren. Zurück blieben eine verbrauchte Nummer und Zeiteinträge,
 * die auf eine Rechnung verwiesen, die es nicht gibt. Aufgefallen ist es an
 * der Anzahlung, die nie einen Leistungszeitraum hat; zu treffen war es aber
 * schon vorher — das Feld ist änderbar, und der fehlende Zeitraum wird nur
 * gemeldet, nicht erzwungen.
 */
function leerAlsNull(wert: string | undefined): string | null | undefined {
  return wert === '' ? null : wert;
}

/**
 * Kopf, Positionen und Belege in der Form, die `rechnung_anlegen` erwartet.
 *
 * EINE STELLE FÜR BEIDE WEGE — das Anlegen mit fester Nummer und das
 * Ausstellen mit gezogener. Zwei Fassungen desselben Umbaus liefen beim
 * nächsten neuen Feld auseinander, und eine Rechnung verlöre es still.
 */
function anlegeDaten(
  inv: Rechnungsentwurf,
  zeitStand?: Record<string, number>,
) {
  const {
    positions, discount, linkedEntries, linkedOrders, linkedWorkSheets, linkedWartungen, linkedRuestPositionen,
    zahlungszielTage, skontoTage, ...roh
  } = inv;
  const kopf = {
    ...roh,
    /*
      M2: jede Rechnung dieser Fassung hält ihr Material je Ausgabe fest —
      auch eine ohne Material, denn sie deckt dann keines über ihr
      Leistungsende. Hier und nicht in der Maske, damit kein Weg zum
      Anlegen es vergisst.
    */
    materialJeAusgabe: true,
    leistungVon: leerAlsNull(roh.leistungVon),
    leistungBis: leerAlsNull(roh.leistungBis),
  };

  // Eine Sammelrechnung nennt ihre Belege je Baustelle (`baustellen[].belege`), nie daneben.
  const belege = roh.baustellen ? {} : belegeNachArt({ linkedEntries, linkedOrders, linkedWorkSheets, linkedWartungen, linkedRuestPositionen });

  return {
    p_kopf: {
      ...objektAlsZeile(RECHNUNGEN, kopf),
      // Ein Rabatt ist ein Objekt in der App und drei Spalten in der
      // Datenbank. `null` heisst ausdrücklich „kein Rabatt".
      discount_mode: discount?.mode ?? null,
      discount_value: discount?.value ?? null,
      discount_label: discount?.label ?? null,
      // Grenze 30: Tage statt Daten — keine Spalten, die Datenbank rechnet daraus (`app.rechnungsfristen`).
      ...(zahlungszielTage != null ? { zahlungsziel_tage: zahlungszielTage, skonto_tage: skontoTage ?? null } : {}),
      /*
        G-5: die Minuten je Zeitbuchung, wie die Vorschau sie sah — ein
        eigener Schlüssel im Kopf, nie in `p_belege` (dort liest die
        Datenbank jeden Schlüssel als Liste von Belegen; eine ältere
        Datenbank übergeht ihn hier, statt abzubrechen).
      */
      ...(zeitStand && Object.keys(zeitStand).length > 0 ? { zeitbuchungen_minuten: zeitStand } : {}),
    },
    p_positionen: (positions ?? []).map((p) => objektAlsZeile(POSITIONEN, p)),
    p_belege: belege,
  };
}

/*
  `createInvoice` (eine Rechnung mit frei gewählter Nummer über
  `rechnung_anlegen`) gibt es seit der Durchsicht vom 23.11.2026 (N-G-1)
  nicht mehr: die Datenbank nimmt eine Nummer nur noch aus
  `rechnung_ausstellen` an. Die App hatte den Weg nie benutzt; Prüfungen
  stellen über `tests/supabase/rechnungFuerPruefung.ts` aus.
*/

/**
 * Eine Rechnung AUSSTELLEN: Nummer ziehen, Belege sperren, anlegen — in EINER
 * Transaktion (`public.rechnung_ausstellen`).
 *
 * WARUM NICHT MEHR DREI AUFRUFE (Prüflauf 25.09.2026, P2-04). Vorher zog die
 * Ansicht die Nummer, sperrte danach die Zeiteinträge und legte zuletzt die
 * Rechnung an. Brach es dazwischen ab, blieben eine verbrauchte Nummer — eine
 * Lücke im Kreis — und gesperrte Stunden ohne Rechnung zurück; und das
 * Sperren fragte nicht, ob die Stunde noch frei war, sodass zwei
 * gleichzeitige Abrechnungen dieselben Stunden verrechneten. Jetzt geht alles
 * ganz durch oder gar nicht, und ein bereits verrechneter Beleg bricht ab.
 *
 * `desired` ist die eigene Nummer beim Umstieg — die Datenbank nimmt sie nur
 * bei der allerersten Rechnung an (K8).
 *
 * DATUM UND JAHR BESTIMMT DIE DATENBANK (Durchsicht 15.11.2026, G5). Das
 * Jahr der Nummer folgt dem Rechnungsdatum, und das muss der heutige Tag in
 * Wien sein; ein Gerät mit falscher Uhr bekommt eine Absage statt einer
 * „RE-2020-…“. `datumAusdruecklich` lässt ein anderes Datum zu — nur für
 * Übernahmen und Prüfungen, die Oberfläche setzt es nie.
 */
export async function rechnungAusstellen(
  companyId: string,
  inv: Rechnungsentwurf,
  nummer: { praefix?: string; desired?: number; datumAusdruecklich?: boolean; versuch?: string },
  /** G-5: Minuten je Zeitbuchung aus der Vorschau (`zeitbuchungenMinuten`) — die Datenbank vergleicht sie. */
  zeitStand?: Record<string, number>,
): Promise<Ausgestellt> {
  void companyId;
  return ausstellenAufruf('rechnung_ausstellen', {
    ...anlegeDaten(inv, zeitStand),
    p_praefix: nummer.praefix ?? PRAEFIX_VORGABE.rechnung,
    p_wunsch: nummer.desired ?? null,
    ...(nummer.datumAusdruecklich ? { p_datum_ausdruecklich: true } : {}),
    // Die Kennung dieses Versuchs (G2) — damit lässt sich eine unterbrochene Antwort klären.
    ...(nummer.versuch ? { p_versuch: nummer.versuch } : {}),
  });
}

/**
 * Der Aufruf, der eine Rechnung entstehen lässt — mit der Unterscheidung
 * zwischen bestätigter Ablehnung und unklarer Antwort. EINE Stelle für das
 * Ausstellen und das Ersetzen (V6): zwei Fassungen liefen beim nächsten
 * Fehlerbild auseinander.
 */
async function ausstellenAufruf(
  funktion: 'rechnung_ausstellen' | 'rechnung_ersetzen',
  args: Record<string, unknown>,
): Promise<Ausgestellt> {
  const { data, error } = await derClient().rpc(funktion, args)
    .then((antwort) => antwort, () => { throw new RechnungsAntwortUnklar(); });
  if (error) {
    // SQL-Ablehnung bzw. abgewiesene Authentifizierung vor dem RPC-Aufruf.
    if (/^[0-9A-Z]{5}$/.test(error.code ?? '') || error.code === 'PGRST301' || error.code === 'PGRST302') {
      throw new Error(error.message);
    }
    throw new RechnungsAntwortUnklar();
  }
  if (!data || typeof data.id !== 'string' || !data.id.trim()
      || typeof data.invoice_number !== 'string' || !data.invoice_number.trim()) {
    throw new RechnungsAntwortUnklar();
  }
  const r = data as {
    id: string; invoice_number: string; invoice_date?: string; due_date?: string | null; skonto_bis?: string | null; bereits?: boolean;
  };
  return {
    id: String(r.id),
    invoiceNumber: String(r.invoice_number),
    ...(typeof r.invoice_date === 'string' ? { invoiceDate: r.invoice_date } : {}),
    ...(typeof r.due_date === 'string' ? { dueDate: r.due_date } : {}),
    ...(typeof r.skonto_bis === 'string' ? { skontoBis: r.skonto_bis } : {}),
    ...(r.bereits === true ? { bereits: true } : {}),
  };
}

/**
 * Eine Rechnung durch eine neue ersetzen: die alte stornieren und die neue
 * ausstellen — in EINER Transaktion (Durchsicht 15.11.2026, V6/F4,
 * `public.rechnung_ersetzen`). Scheitert das Ausstellen, ist auch der Storno
 * nicht geschehen. Unklare Antworten wie beim Ausstellen; die Kennung des
 * Versuchs klärt sie (G2).
 */
export async function rechnungErsetzen(
  companyId: string,
  alt: { id: string; grund: string },
  inv: Rechnungsentwurf,
  nummer: { praefix?: string; versuch?: string },
): Promise<Ausgestellt> {
  void companyId;
  return ausstellenAufruf('rechnung_ersetzen', {
    p_alt: alt.id,
    p_grund: alt.grund,
    ...anlegeDaten(inv),
    p_praefix: nummer.praefix ?? PRAEFIX_VORGABE.rechnung,
    ...(nummer.versuch ? { p_versuch: nummer.versuch } : {}),
  });
}

/** Was die Klärung eines Erstellungsversuchs ergibt (G2). */
export type VersuchGeklaert =
  | { entstanden: true; id: string; invoiceNumber: string; invoiceDate: string }
  | { entstanden: false };

/**
 * Nach einer unterbrochenen Antwort klären, ob die Rechnung dieses Versuchs
 * entstanden ist (Durchsicht 15.11.2026, G2).
 *
 * DIE ANTWORT IST ENDGÜLTIG. Lautet sie „nicht entstanden“, hält die
 * Datenbank den Versuch fest und weist ihn ab, falls der ursprüngliche
 * Aufruf doch noch ankommt. Läuft er gerade noch, wartet die Klärung auf
 * ihn. Ohne Netz bleibt es unklar — dann wirft sie wie das Ausstellen
 * `RechnungsAntwortUnklar`, und die Ansicht versucht es später wieder.
 */
export async function rechnungVersuchKlaeren(versuch: string): Promise<VersuchGeklaert> {
  const { data, error } = await derClient().rpc('rechnung_versuch_klaeren', { p_versuch: versuch })
    .then((antwort) => antwort, () => { throw new RechnungsAntwortUnklar(); });
  if (error) {
    if (/^[0-9A-Z]{5}$/.test(error.code ?? '') || error.code === 'PGRST301' || error.code === 'PGRST302') {
      throw new Error(error.message);
    }
    throw new RechnungsAntwortUnklar();
  }
  const r = data as { entstanden?: unknown; id?: unknown; invoice_number?: unknown; invoice_date?: unknown } | null;
  if (r?.entstanden === false) return { entstanden: false };
  if (r?.entstanden === true && typeof r.id === 'string' && typeof r.invoice_number === 'string') {
    return { entstanden: true, id: r.id, invoiceNumber: r.invoice_number, invoiceDate: String(r.invoice_date ?? '') };
  }
  // Eine Antwort, die nichts sagt, ist keine Klärung.
  throw new RechnungsAntwortUnklar();
}

/** Die Ablöse eines Rücklasses durch Bankgarantie — oder `null`, um sie zurückzunehmen. */
export interface Bankgarantie {
  am: string;
  bank: string | null;
  nummer: string | null;
  bis: string | null;
}

export function bankgarantieSetzen(id: string, g: Bankgarantie | null): Promise<void> {
  return aendern(RECHNUNGEN, id, {
    ruecklassGarantieAm: g?.am ?? null,
    ruecklassGarantieBank: g?.bank?.trim() || null,
    ruecklassGarantieNr: g?.nummer?.trim() || null,
    ruecklassGarantieBis: g?.bis || null,
  });
}

/** Deckungsrücklässe auf einen früheren Tag fällig stellen — alle oder keinen; `null` nimmt es zurück (G-3). */
export async function ruecklassFaelligStellen(ids: string[], tag: string | null): Promise<void> {
  const { error } = await derClient().rpc('ruecklass_faellig_stellen', { p_rechnungen: ids, p_tag: tag });
  if (error) throw new Error(error.message);
}

/**
 * Storniert eine Rechnung und gibt die verknüpften Belege wieder frei — in
 * EINEM Vorgang.
 *
 * Welche Belege betroffen sind, holt sich die Datenbankfunktion aus der
 * Abdeckung und nicht aus dem übergebenen Objekt: eine unvollständige Liste
 * hinterliesse genau den halben Zustand, den die Klammer verhindern soll.
 */
export async function cancelInvoice(inv: WithId<Invoice>, note: string): Promise<void> {
  const { error } = await derClient().rpc('rechnung_stornieren', {
    p_id: inv.id,
    p_grund: note,
  });
  if (error) throw new Error(error.message);
}

/**
 * Hebt einen Storno wieder auf. Ein Fehlstorno war sonst nur durch Löschen
 * und vollständiges Neuerstellen zu heilen — inklusive neuer Nummer, also
 * einer Lücke im Kreis.
 */
export async function reactivateInvoice(inv: WithId<Invoice>): Promise<void> {
  const { error } = await derClient().rpc('rechnung_storno_aufheben', { p_id: inv.id });
  if (error) throw new Error(error.message);
}

/**
 * Die Stornorechnung ausstellen — oder, war sie es schon, ihre Nummer holen.
 *
 * Die Nummer kommt aus dem Rechnungskreis und aus dem Jahr des Stornos; die
 * Datenbank vergibt sie (`stornorechnung_ausstellen`). Danach lässt sich der
 * Storno nicht mehr aufheben.
 */
export async function stornorechnungAusstellen(
  inv: WithId<Invoice>,
  praefix: string,
): Promise<string> {
  const { data, error } = await derClient().rpc('stornorechnung_ausstellen', {
    p_id: inv.id,
    p_praefix: praefix,
  });
  if (error) throw new Error(error.message);
  return String((data as { storno_nummer: string }).storno_nummer);
}

const KORREKTUREN = 'rechnungskorrekturen';

/** Die Korrekturen EINER Rechnung, älteste zuerst — auch aufgehobene samt ihrer Aufhebung. */
export function listRechnungskorrekturen(companyId: string, invoiceId: string) {
  return abfragen<Rechnungskorrektur>(KORREKTUREN, companyId, {
    wo: [{ art: 'gleich', feld: 'invoiceId', wert: invoiceId }],
    sortiere: { feld: 'erstelltAm' },
  });
}

/**
 * Eine Rechnungskorrektur ausstellen (G-10). Beträge, Steuer und Nummer setzt
 * die Datenbank. `versuch` ist die Kennung dieses Versuchs vom Gerät: nach
 * einer verlorenen Antwort entsteht mit derselben kein zweiter Beleg.
 */
export async function rechnungskorrekturAusstellen(o: {
  rechnungId: string;
  grund: string;
  positionen: readonly Pick<KorrekturPosition, 'label' | 'qty' | 'unit' | 'unitPrice' | 'projectNumber'>[];
  praefix: string;
  versuch: string;
  /** Rückgaben nach der Rechnung, die damit geklärt sind. */
  retouren?: readonly string[];
}): Promise<Rechnungskorrektur> {
  const { data, error } = await derClient().rpc('rechnungskorrektur_ausstellen', {
    p_rechnung: o.rechnungId,
    p_grund: o.grund,
    p_positionen: o.positionen.map(({ label, qty, unit, unitPrice, projectNumber }) => ({ label, qty, unit, unitPrice, ...(projectNumber ? { projectNumber } : {}) })),
    p_praefix: o.praefix,
    p_versuch: o.versuch,
    p_retouren: o.retouren ?? [],
  });
  if (error) throw new Error(error.message);
  return zeileAlsObjekt<Rechnungskorrektur>(KORREKTUREN, data as Record<string, unknown>);
}

/** Eine falsch ausgestellte Korrektur aufheben — mit einem eigenen Beleg; die Rechnung steht danach wie davor. */
export async function rechnungskorrekturAufheben(o: {
  korrekturId: string; grund: string; praefix: string; versuch: string;
}): Promise<Rechnungskorrektur> {
  const { data, error } = await derClient().rpc('rechnungskorrektur_aufheben', {
    p_korrektur: o.korrekturId, p_grund: o.grund, p_praefix: o.praefix, p_versuch: o.versuch,
  });
  if (error) throw new Error(error.message);
  return zeileAlsObjekt<Rechnungskorrektur>(KORREKTUREN, data as Record<string, unknown>);
}

/** Eine gültige Schlussrechnung, neben der eine nicht abgezogene Vorrechnung steht. */
export interface SchlussOhneAbzug {
  invoiceNumber: string;
  /** Die Nummern der Anzahlungs- bzw. Teilrechnungen, die fehlen. */
  fehlend: string;
}

/**
 * Schlussrechnungen, die ihre Anzahlung nicht abgezogen haben (Testbericht
 * 30.09.2026, K2).
 *
 * Neue lässt die Datenbank nicht mehr zu; ausgestellte bleiben, wie sie
 * hinausgingen. Diese Liste macht sie vor dem Export sichtbar — berichtigt
 * wird über Storno und eine neue Schlussrechnung.
 */
export async function schlussrechnungenOhneAbzug(): Promise<SchlussOhneAbzug[]> {
  const { data, error } = await derClient().rpc('schlussrechnungen_ohne_abzug');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { invoice_number: string; fehlend: string }[]).map((z) => ({
    invoiceNumber: z.invoice_number,
    fehlend: z.fehlend,
  }));
}

/**
 * Eine Mahnung festhalten — das Schreiben samt Mahnstand der Rechnung, in
 * einem Zug (`public.mahnung_festhalten`).
 *
 * Geschrieben wird NACH dem Erzeugen des Belegs, nicht davor. Scheitert das
 * PDF, ist schlimmstenfalls nichts geschehen — umgekehrt stünde die Rechnung
 * als gemahnt da, ohne dass je ein Schreiben entstanden wäre, und die
 * nächste Stufe begänne bei zwei.
 *
 * „Überfällig“ schreibt die Datenbank dabei nur aus „Offen“ — für ältere
 * App-Fassungen; gelesen wird der Stand aus Fälligkeit und Rest
 * (`mitStandHeute`).
 */
export async function mahnungFesthalten(
  id: string,
  daten: {
    stufe: number; gemahntAm: string; frist: string; spesen: number; inhalt: MahnungInhalt;
    /** Ein anderer Mahntag als heute — nur für Übernahmen und Prüfungen (G5). */
    datumAusdruecklich?: boolean;
  },
): Promise<string> {
  const { data, error } = await derClient().rpc('mahnung_festhalten', {
    p_invoice: id,
    p_stufe: daten.stufe,
    p_datum: daten.gemahntAm,
    p_frist: daten.frist,
    p_spesen: daten.spesen,
    p_inhalt: daten.inhalt,
    ...(daten.datumAusdruecklich ? { p_datum_ausdruecklich: true } : {}),
  });
  if (error) throw new Error(error.message);
  return data as string;
}

/** Die jüngste Mahnung zurücknehmen (G-7) — Stufe, Tag, Frist und Spesen setzt die Datenbank auf den Stand davor. */
export async function mahnungZuruecknehmen(mahnungId: string, grund: string): Promise<void> {
  const { error } = await derClient().rpc('mahnung_zuruecknehmen', { p_mahnung: mahnungId, p_grund: grund });
  if (error) throw new Error(error.message);
}

/** Eine beglichene Rechnung, auf der nur noch Mahnspesen und Zinsen offen sind (G-8). */
export interface MahnkostenOffen {
  rechnung: WithId<RechnungsKopf>;
  /** Was die letzte gültige Mahnung gefordert hat. */
  gefordert: number;
  offen: number;
}

/**
 * Beglichene Rechnungen mit offenen Mahnkosten, älteste Mahnung zuerst —
 * über alle, nicht nur die geladenen: gerade die älteren sieht sonst niemand.
 */
export async function mahnkostenOffen(companyId: string): Promise<MahnkostenOffen[]> {
  // Blättert: was niemand einträgt oder erlässt, sammelt sich über die Jahre an.
  const geholt = await rpcAlle<{ invoice_id: string; gefordert: number | string; offen: number | string }>('mahnkosten_offen');
  const zeilen = [...new Map(geholt.map((z) => [z.invoice_id, z])).values()];
  if (zeilen.length === 0) return [];
  const koepfe = await abfragen<KopfZeile>(RECHNUNGEN, companyId, {
    wo: [{ art: 'in', feld: 'id', werte: zeilen.map((z) => z.invoice_id) }],
    spalten: KOPF_SPALTEN,
  });
  const nachId = new Map(koepfe.map((k) => [k.id, kopfAlsRechnung(k)]));
  return zeilen.flatMap((z) => {
    const rechnung = nachId.get(z.invoice_id);
    return rechnung ? [{ rechnung, gefordert: Number(z.gefordert), offen: Number(z.offen) }] : [];
  });
}

/** Eine Rückgabe auf Ware, die der Kunde schon verrechnet bekam (G-10). */
export interface RueckgabeNachRechnung {
  id: string;
  rechnungId: string;
  rechnungNummer: string;
  kunde: string;
  artikel: string;
  einheit: string;
  /** Was zu viel verrechnet ist — höchstens die zurückgegebene Menge. */
  menge: number;
  /** Dieser Teil zum Preis der Rechnung; bei einer geklärten nicht mehr gerechnet. */
  netto?: number;
  /** Wann das Lager sie angenommen hat. */
  am: number;
  geklaertAm?: number;
  geklaertVonName?: string;
  vermerk?: string;
  /** Die Baustelle der Rückgabe — auf einer Sammelrechnung mindert die Korrektur genau sie. */
  projectNumber?: string;
}

/** Offen über alle Baustellen — oder mit Rechnung alles zu ihr, auch das Geklärte. */
export async function rueckgabenNachRechnung(rechnungId?: string): Promise<RueckgabeNachRechnung[]> {
  const zeilen = await rpcAlle<{
    retoure_id: string; invoice_id: string; invoice_number: string; customer_name: string; artikel: string; einheit: string | null;
    menge: number | string; netto: number | string | null; am: string;
    geklaert_am: string | null; geklaert_von_name: string | null; vermerk: string | null; project_number: string | null;
  }>('rueckgaben_nach_rechnung', { p_invoice: rechnungId ?? null });
  return zeilen.map((z) => ({
    id: z.retoure_id, rechnungId: z.invoice_id, rechnungNummer: z.invoice_number, kunde: z.customer_name,
    artikel: z.artikel, einheit: z.einheit || 'Stk', menge: Number(z.menge), am: Date.parse(z.am),
    ...(z.netto != null ? { netto: Number(z.netto) } : {}),
    ...(z.geklaert_am ? { geklaertAm: Date.parse(z.geklaert_am) } : {}),
    ...(z.geklaert_von_name ? { geklaertVonName: z.geklaert_von_name } : {}),
    ...(z.vermerk ? { vermerk: z.vermerk } : {}),
    ...(z.project_number ? { projectNumber: z.project_number } : {}),
  }));
}

/** Vermerken, wie die Rückgabe mit dem Kunden geklärt wurde — sie verschwindet damit von der Startseite. */
export async function rueckgabeKlaeren(id: string, vermerk: string): Promise<void> {
  const { error } = await derClient().rpc('rueckgabe_klaeren', { p_retoure: id, p_vermerk: vermerk });
  if (error) throw new Error(error.message);
}

export async function rueckgabeWiederOeffnen(id: string): Promise<void> {
  const { error } = await derClient().rpc('rueckgabe_wieder_oeffnen', { p_retoure: id });
  if (error) throw new Error(error.message);
}

/** Auf die offenen Mahnkosten einer beglichenen Rechnung verzichten — Vermerk mit Grund, kein Eingang (G-8). */
export async function mahnkostenVerzichten(rechnungId: string, grund: string): Promise<void> {
  const { error } = await derClient().rpc('mahnkosten_verzichten', { p_invoice: rechnungId, p_grund: grund });
  if (error) throw new Error(error.message);
}

export async function mahnkostenVerzichtAufheben(rechnungId: string): Promise<void> {
  const { error } = await derClient().rpc('mahnkosten_verzicht_aufheben', { p_invoice: rechnungId });
  if (error) throw new Error(error.message);
}

/**
 * Den Zahlstand EINER Rechnung neu rechnen (Grenze 29) — für ältere
 * Schlussrechnungen mit Rest null, die „Offen“ stehen. Gibt den neuen Stand zurück.
 */
export async function zahlstandNeuRechnen(rechnungId: string): Promise<Invoice['paymentStatus']> {
  const { data, error } = await derClient().rpc('zahlstand_neu_rechnen', { p_invoice: rechnungId });
  if (error) throw new Error(error.message);
  return data as Invoice['paymentStatus'];
}

const MAHNUNGEN = 'mahnungen';

/** ALLE Mahnungen eines Zeitraums, nach ihrem Tag — für das Belegarchiv, ohne Grenze; auch zurückgenommene, dort gekennzeichnet. */
export function listMahnungenInRange(companyId: string, von: string, bis: string) {
  return abfragen<Mahnung>(MAHNUNGEN, companyId, {
    wo: [
      { art: 'ab', feld: 'datum', wert: von },
      { art: 'bis', feld: 'datum', wert: bis },
    ],
    sortiere: { feld: 'datum' },
  });
}

/** ALLE Mahnungen einer Rechnung, älteste zuerst, auch zurückgenommene — gerechnet wird nur mit `gueltigeMahnungen`. */
export async function listMahnungenZurRechnung(companyId: string, invoiceId: string) {
  return (await listMahnungenZuRechnungen(companyId, [invoiceId])).get(invoiceId) ?? [];
}

/**
 * Dasselbe für viele Rechnungen in EINER Abfrage, je Rechnung geordnet: der
 * Kontoauszug braucht es für jede gemahnte offene, und eine Abfrage je
 * Rechnung waren im Messbestand 66 auf einmal (Verdacht G-3, Paket 29).
 */
export async function listMahnungenZuRechnungen(companyId: string, invoiceIds: string[]) {
  const je = new Map<string, WithId<Mahnung>[]>();
  if (invoiceIds.length === 0) return je;
  const alle = await abfragen<Mahnung>(MAHNUNGEN, companyId, {
    wo: [{ art: 'in', feld: 'invoiceId', werte: invoiceIds }],
    sortiere: { feld: 'datum' },
  });
  for (const m of alle.sort((x, y) => x.datum.localeCompare(y.datum) || (x.angelegtAm ?? 0) - (y.angelegtAm ?? 0))) {
    const liste = je.get(m.invoiceId);
    if (liste) liste.push(m); else je.set(m.invoiceId, [m]);
  }
  return je;
}
