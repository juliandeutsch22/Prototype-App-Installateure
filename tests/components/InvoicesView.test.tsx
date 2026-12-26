import { RechnungsAntwortUnklar } from '@/lib/rechnungsAntwort';
import { handlung } from './handlung';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { euro } from '@/lib/betrag';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { readdirSync, readFileSync } from 'node:fs';
import { ToastProvider } from '@/components/Toast';
import { invoiceCsvFilename } from '@/features/invoices/buchhaltungExport';
import { kundeWaehlen } from './kundenAuswahl';
import type { Invoice, Material, Project, TimeEntry, WorkSheet } from '@/types';
import InvoicesView from '@/features/invoices/InvoicesView';
import { bankgarantieSetzen, cancelInvoice, ruecklassFaelligStellen } from '@/lib/db/invoices';
import { updateCustomer } from '@/lib/db/customers';
import { zurueckhalten } from './zurueckhalten';
import { localDateStr } from '@/lib/time';
import { cent } from '@/lib/betrag';

/**
 * Die Rechnungsansicht — bis jetzt ohne eigenen Test, und dabei die Ansicht,
 * in der Geld entsteht.
 *
 * Die Rechenteile sind abgedeckt (`assemble`, `totals`, `invoiceNumbers`).
 * Was fehlte, ist die REIHENFOLGE: Nummer verbindlich ziehen, Belege sperren,
 * dann anlegen. Genau daran hängt, ob eine Nummer zweimal vergeben oder ein
 * Zeiteintrag zweimal verrechnet werden kann — und beides merkt man erst beim
 * Steuerberater.
 */

const PROJEKT: Project & { id: string } = {
  id: 'p1',
  companyId: 'perl',
  projectNumber: '2026-042',
  customerName: 'Familie Huber',
  // Mit PLZ und Ort: ohne sie entsteht seit Runde 3 (M9) keine Rechnung.
  address: 'Bergweg 3, 2700 Wiener Neustadt',
  status: 'Aktiv',
} as Project & { id: string };

const ZEIT: TimeEntry & { id: string } = {
  id: 'z1',
  companyId: 'perl',
  userId: 'u1',
  userName: 'Max',
  date: '2026-08-20',
  status: 'Anwesend',
  startTime: '08:00',
  endTime: '16:00',
  breakDuration: 0,
  projectNumber: '2026-042',
} as TimeEntry & { id: string };

const SCHEIN: WorkSheet & { id: string } = {
  id: 's1',
  companyId: 'perl',
  projectNumber: '2026-042',
  customerName: 'Familie Huber',
  datum: '2026-08-22',
  status: 'Unterschrieben',
  abrechnung: 'Regie',
  zeiten: [],
  material: [{ name: 'Eckventil 1/2 Zoll', menge: 2, einheit: 'Stk' }],
  erstelltVonUid: 'u1',
  erstelltVonName: 'Max',
} as WorkSheet & { id: string };

const KATALOG: Material[] = [
  {
    id: 'k1',
    companyId: 'perl',
    name: 'Eckventil 1/2 Zoll',
    stock: 20,
    unit: 'Stk',
    verkaufspreis: 8.5,
  },
];

let rechnungen: (Invoice & { id: string })[] = [];
/** Das Abonnement der Liste — eine Prüfung schickt darüber einen neuen Stand nach. */
let liveMeldung: ((rows: (Invoice & { id: string })[]) => void) | null = null;
/** Meldet, dass sich an irgendeiner Rechnung etwas getan hat (seit 11.10.2026). */
let liveGeaendert: (() => void) | undefined;
/** Was die Suche über ALLE Rechnungen auf dem Server findet. */
let suchTreffer: (Invoice & { id: string })[] = [];
let sucheWirft = false;
/** Die Liste der jüngsten Rechnungen scheitert (V10, „ohne Grundlage keine Zahl“). */
let listeWirft = false;
const suche = vi.fn();
let zeiten: (TimeEntry & { id: string })[] = [];
let scheine: (WorkSheet & { id: string })[] = [];
let katalog: Material[] = [];
let reservierteNummer = 'RE-2026-1099';
let reservierungWirft: Error | null = null;
/*
  GRENZE 30: Datum, Zahlungsziel und Skontofrist rechnet die Datenbank aus den
  Tagen (`app.rechnungsfristen`) und gibt sie zurück. `datenbankTag` weicht ab,
  wenn die Uhr des Geräts falsch geht.
*/
let datenbankTag: string | null = null;
function fristenDerDatenbank(inv: { zahlungszielTage?: number; skontoTage?: number | null; skontoProzent?: number | null }) {
  const tag = datenbankTag ?? localDateStr(new Date());
  const plus = (n: number) => new Date(Date.parse(`${tag}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const ziel = inv.zahlungszielTage ?? 0;
  return {
    invoiceDate: tag, dueDate: plus(ziel),
    ...(inv.skontoProzent ? { skontoBis: plus(Math.min(inv.skontoTage ?? 0, ziel)) } : {}),
  };
}
let ausstellungWartet: Promise<{ id: string; invoiceNumber: string }> | null = null;

const reserve = vi.fn();
const lege = vi.fn();
/** G-5: die Minuten je Zeitbuchung, die beim Ausstellen mitgehen. */
const zeitStandBeimAusstellen = vi.fn();
/** Die Nummern desselben Jahres vor dem Exportzeitraum (G8). */
let nummernVorDemZeitraum: string[] = [];
/** Stornieren und neu ausstellen in einem Zug (V6): was die Transaktion bekäme. */
const ersetze = vi.fn<(...a: unknown[]) => Promise<{ id: string; invoiceNumber: string }>>(async () => ({ id: 'neu', invoiceNumber: 'RE-2026-1099' }));
/** Die Klärung eines unterbrochenen Versuchs (G2); ohne Vorgabe: weiter kein Netz. */
const klaerung = vi.fn<(kennung: string) => Promise<unknown>>(async () => { throw new RechnungsAntwortUnklar(); });
const mahnung = vi.fn();
const zahlstandNeu = vi.fn<(id: string) => Promise<string>>(async () => 'Bezahlt');
/** Die gespeicherten Mahnungen einer Rechnung (seit 10.10.2026). */
const gespeicherteMahnungen = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
/** Beglichene Rechnungen mit offenen Mahnkosten (Paket 24, G-8) — ab Werk keine. */
const offeneMahnkosten = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
const zuruecknehmen = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
/** Rückgaben auf schon verrechnete Ware (G-10) — im Normalfall keine. */
const rueckgabenZu = vi.fn<(id?: string) => Promise<unknown[]>>(async () => []);
const korrekturenZu = vi.fn(async (id: string): Promise<unknown[]> => { void id; return []; });
/** Rechnet wie `rechnungskorrektur_ausstellen` — die Datenbank setzt Beträge und Nummer. */
const korrekturAusstellen = vi.fn(async (o: Record<string, unknown>) => {
  const netto = (o.positionen as { qty: number; unitPrice: number }[]).reduce((s, p) => s + p.qty * p.unitPrice, 0);
  return { id: 'k1', nummer: 'RE-2026-0100', grund: o.grund, netto: -netto, vat: -netto * 0.2, brutto: -netto * 1.2 } as Record<string, unknown>;
});
const korrekturAufheben = vi.fn(async (o: Record<string, unknown>) => { void o; return { id: 'k2', nummer: 'RE-2026-0101' }; });
const rueckgabeKlaeren = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
const rueckgabeOeffnen = vi.fn<(id: string) => Promise<void>>(async () => undefined);
const verzichten = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
const verzichtAufheben = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
const sammelAuswahl = vi.fn<(empfaenger: string, wort?: string) => Promise<unknown[]>>(async () => []);
const reihenfolge: string[] = [];

/*
  Zwei neue Abfragen, weil zwei Auswertungen nicht mehr über die zufällig
  geladene Liste rechnen: der Mahnlauf über die offenen Forderungen, der
  Export über seinen Zeitraum.
*/
let offene: (Invoice & { id: string })[] = [];
let imZeitraum: (Invoice & { id: string })[] = [];
/*
  DIE LISTEN TRAGEN NUR KÖPFE (L6): Positionen, Abdeckung und
  Leistungsnachweis kommen erst beim Öffnen über `listInvoicesByIds`. Der
  Doppelgänger nimmt sie deshalb heraus — sonst prüfte jede Prüfung des
  Fensters den alten Weg.
*/
function alsKopf<T extends Invoice & { id: string }>(r: T) {
  const kopf = { ...r } as Record<string, unknown>;
  for (const feld of ['positions', 'linkedEntries', 'linkedOrders', 'linkedWorkSheets', 'linkedWartungen', 'linkedRuestPositionen', 'leistungsnachweis']) {
    delete kopf[feld];
  }
  return kopf as unknown as T;
}
const listUnpaidInvoices = vi.fn(async () => offene.map(alsKopf));
/*
  DER FRISCHE STAND VOR DEM MAHNEN (seit 11.10.2026). Ohne eigenen Eintrag in
  `frisch` derselbe wie auf der Seite — eine Prüfung legt dort fest, was sich
  inzwischen in der Datenbank geändert hat.
*/
let frisch: Record<string, Invoice & { id: string }> = {};
const frischOderGezeigt = async (_c: string, ids: string[]) =>
  ids
    .map((id) => frisch[id] ?? [...rechnungen, ...offene].find((r) => r.id === id))
    .filter((r): r is Invoice & { id: string } => !!r);
const listInvoicesByIds = vi.fn(frischOderGezeigt);
/** Was auf dieser Baustelle schon verrechnet ist — Grundlage des Abzugs. */
let derBaustelle: (Invoice & { id: string })[] = [];
let baustellenAbfrageWirft = false;
const listInvoicesForProject = vi.fn(async () => {
  if (baustellenAbfrageWirft) throw new Error('offline');
  return derBaustelle;
});
const listInvoicesInRange = vi.fn<(a0: string, a1: string, a2: string) => Promise<(Invoice & { id: string })[]>>(
  async () => imZeitraum,
);
/** Ausgestellte Schlussrechnungen ohne Abzug ihrer Anzahlung (Testbericht 30.09.2026, K2). */
let ohneAbzug: { invoiceNumber: string; fehlend: string }[] = [];
/*
  Welche Scheine laut Abdeckung ALLER Rechnungen verrechnet sind (Prüflauf
  25.09.2026, P2-03) — die Quelle für „Zu verrechnen“.
*/
let aufRechnung: string[] = [];
/*
  „Nicht verrechnet“ kommt seit P3 (Durchsicht 15.11.2026) aus der Datenbank
  über alle Scheine (`scheine_unverrechnet`). Hier nachgebildet mit ihren
  Regeln: unterschrieben, nicht auf einer gültigen Rechnung (Abdeckung
  `aufRechnung` oder eine nicht stornierte Rechnung, die ihn trägt),
  älteste zuerst.
*/
const scheineUnverrechnet = vi.fn(async () => {
  const gueltig = [...rechnungen, ...offene].filter((r) => r.paymentStatus !== 'Storniert');
  const verrechnet = new Set([...aufRechnung, ...gueltig.flatMap((r) => r.linkedWorkSheets ?? [])]);
  return alleScheine
    .filter((x) => x.status === 'Unterschrieben' && !verrechnet.has(x.id))
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.id.localeCompare(b.id))
    .map((x) => ({ id: x.id, projectNumber: x.projectNumber, customerName: x.customerName, datum: x.datum, abrechnung: x.abrechnung }));
});

/*
  DIE GRENZE IM TEST KLEIN HALTEN.

  Die echte steht bei tausend. Tausend Zeilen zu rendern, nur um zu prüfen,
  DASS die Ansicht die Grenze weiterreicht, kostete auf dem Läufer über fünf
  Sekunden — der Test lief in die Zeitgrenze. Geprüft wird hier die
  Verdrahtung, nicht der Zahlenwert; der steht in
  `tests/unit/listengrenzen.test.ts`.
*/
vi.mock('@/lib/listengrenzen', () => ({
  KATALOG_GRENZE: 3,
  KUNDEN_GRENZE: 500,
  BAUSTELLEN_AUSWAHL_GRENZE: 500,
  abgeschnitten: (z: readonly unknown[], g: number) => z.length >= g,
  katalogAbgeschnitten: (z: readonly unknown[], g = 3) => z.length >= g,
  baustellenAuswahlAbgeschnitten: (z: readonly unknown[], g = 500) => z.length >= g,
}));

vi.mock('@/lib/db/invoices', async () => {
  const echt = await vi.importActual<typeof import('@/lib/invoiceNumbers')>('@/lib/invoiceNumbers');
  return {
    // Die reinen Nummernregeln sind echt — sie sind der Kern der Sache.
    nextInvoiceNumber: echt.nextInvoiceNumber,
    isInvoiceNumberTaken: echt.isInvoiceNumberTaken,
    highestInvoiceSeq: echt.highestInvoiceSeq,
    invoiceSeqOf: echt.invoiceSeqOf,
    /*
      Die OFFENEN Forderungen kommen jetzt eigens vom Server — der Mahnlauf
      lief vorher über die Arbeitsliste und sah damit ausgerechnet die
      ältesten Forderungen nicht.
    */
    listUnpaidInvoiceKoepfe: () => listUnpaidInvoices(),
    listInvoicesByIds: (c: string, ids: string[]) => listInvoicesByIds(c, ids),
    rechnungVersuchKlaeren: (kennung: string) => klaerung(kennung),
    rechnungErsetzen: (...a: unknown[]) => ersetze(...a),
    /*
      Und der Buchhaltungs-Export holt seinen Zeitraum selbst, statt die
      geladene Liste zu filtern. Der Doppelgänger gibt zurück, was der Test
      als „im Zeitraum vorhanden" hinterlegt hat.
    */
    listInvoicesInRange: (c: string, von: string, bis: string) =>
      listInvoicesInRange(c, von, bis),
    // Die Nummern des Jahres vor dem Zeitraum (G8).
    rechnungsnummernVorZeitraum: async () => nummernVorDemZeitraum,
    schlussrechnungenOhneAbzug: async () => ohneAbzug,
    // Welche Baustellen auf eine Sammelrechnung können (E-F5) — entschieden in der Datenbank.
    sammelrechnungAuswahl: (empfaenger: string, wort?: string) => sammelAuswahl(empfaenger, wort),
    subscribeRecentInvoiceKoepfe: (
      _c: string,
      _g: number,
      cb: (rows: (Invoice & { id: string })[]) => void,
      _fehler?: (e: Error) => void,
      geaendert?: () => void,
    ) => {
      liveMeldung = (rows) => cb(rows.map(alsKopf));
      liveGeaendert = geaendert;
      // V10: die Liste selbst kommt nicht (Prüfung „ohne Grundlage keine Zahl“).
      if (listeWirft) {
        _fehler?.(new Error('Die Rechnungen konnten nicht geladen werden.'));
        return () => undefined;
      }
      cb(rechnungen.map(alsKopf));
      return () => undefined;
    },
    /*
      NUMMER, SPERRE UND RECHNUNG IN EINEM AUFRUF (Prüflauf 25.09.2026,
      P2-04). Der Doppelgänger hält fest, was die Transaktion bekäme: den
      Nummernwunsch (`reserve`) und die Rechnung mit der Nummer, die die
      Datenbank vergibt (`lege`).
    */
    rechnungAusstellen: (
      c: string,
      inv: Invoice & { zahlungszielTage?: number; skontoTage?: number | null },
      nummer: { praefix?: string; desired?: number },
      zeitStand?: Record<string, number>,
    ) => {
      reihenfolge.push('ausstellen');
      reserve(c, nummer);
      zeitStandBeimAusstellen(zeitStand);
      if (reservierungWirft) return Promise.reject(reservierungWirft);
      lege(inv);
      return ausstellungWartet ?? Promise.resolve({ id: 'neu', invoiceNumber: reservierteNummer, ...fristenDerDatenbank(inv) });
    },
    /*
      Die Rechnungen EINER BAUSTELLE — für den Abzug auf der Schlussrechnung.
      Eigene Abfrage, weil eine bezahlte Anzahlung weder in den offenen Posten
      noch verlässlich unter den jüngsten Rechnungen steht.
    */
    listInvoicesForProject: () => listInvoicesForProject(),
    /*
      Seit L22 holt die Ansicht je Baustelle eine Zeile (`scheine_unverrechnet_baustellen`).
      Die nachgebildeten einzelnen Scheine sind Gruppen zu je einem (ohne `anzahl` = 1) —
      die Ansicht führt sie je Baustelle zusammen wie zwei Schreibweisen derselben Nummer.
    */
    scheineUnverrechnetJeBaustelle: () => scheineUnverrechnet(),
    sucheRechnungen: (c: string, b: string) => {
      suche(c, b);
      return sucheWirft ? Promise.reject(new Error('weg')) : Promise.resolve(suchTreffer);
    },
    RECHNUNG_TREFFER: 100,
    bankgarantieSetzen: vi.fn(async () => undefined),
    ruecklassFaelligStellen: vi.fn(async () => undefined),
    mahnungFesthalten: (...a: unknown[]) => {
      mahnFolge.push('vermerk');
      return mahnung(...a);
    },
    listMahnungenZurRechnung: (...a: unknown[]) => gespeicherteMahnungen(...a),
    mahnkostenOffen: (...a: unknown[]) => offeneMahnkosten(...a),
    mahnungZuruecknehmen: (...a: unknown[]) => zuruecknehmen(...a),
    rueckgabenNachRechnung: (id?: string) => rueckgabenZu(id),
    rueckgabeKlaeren: (...a: unknown[]) => rueckgabeKlaeren(...a),
    rueckgabeWiederOeffnen: (id: string) => rueckgabeOeffnen(id),
    listRechnungskorrekturen: (_c: string, id: string) => korrekturenZu(id),
    rechnungskorrekturAusstellen: (o: Record<string, unknown>) => korrekturAusstellen(o),
    rechnungskorrekturAufheben: (o: Record<string, unknown>) => korrekturAufheben(o),
    mahnkostenVerzichten: (...a: unknown[]) => verzichten(...a),
    mahnkostenVerzichtAufheben: (...a: unknown[]) => verzichtAufheben(...a),
    zahlstandNeuRechnen: (id: string) => zahlstandNeu(id),
    cancelInvoice: vi.fn(async () => undefined),
    reactivateInvoice: vi.fn(async () => undefined),
    deleteInvoice: vi.fn(async () => undefined),
  };
});

/*
  DIE ZAHLUNGSSCHICHT ALS DOPPELGÄNGER. Was sie in der Datenbank auslöst — der
  abgeleitete Zahlungsstand — ist dort geprüft (`tests/supabase/zahlungen`).
  Hier geht es um die Verdrahtung: kommt beim Speichern an, was im Formular
  steht, und zeigt die Zeile danach den richtigen Rest.
*/
let erfassteZahlungen: Array<Record<string, unknown>> = [];
const createZahlung = vi.fn(async (_c: string, z: Record<string, unknown>) => {
  erfassteZahlungen.push(z);
  return 'z-neu';
});
const listZahlungen = vi.fn(async () => bisherigeZahlungen);
let bisherigeZahlungen: Array<Record<string, unknown>> = [];
vi.mock('@/lib/db/zahlungen', () => ({
  listZahlungen: (...a: unknown[]) => listZahlungen(...(a as [])),
  createZahlung: (...a: unknown[]) => createZahlung(...(a as [string, Record<string, unknown>])),
  createZahlungMitSkonto: (...a: unknown[]) => createZahlungMitSkonto(...(a as [])),
  createZahlungAufgeteilt: (...a: unknown[]) => createZahlungAufgeteilt(...(a as [string, Record<string, unknown>, Record<string, number>])),
  deleteZahlung: vi.fn(async () => undefined),
  guthabenUmbuchen: (...a: unknown[]) => umbuchen(...a),
  // Die Kennzahl „Bezahlt im laufenden Monat“ (G27) liest die Eingänge des Monats.
  listZahlungenImZeitraum: (...a: unknown[]) => zahlungenImMonat(...(a as [])),
}));
/** Was die Kanzlei schon hat (Paket 24, G-9). */
let exportStand: { uebergaben: Record<string, unknown>[]; nachtraege: Record<string, unknown>[] } = { uebergaben: [], nachtraege: [] };
const exportStandLaden = vi.fn(async () => exportStand);
const zahlungsstapelMitTag = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null);
const exportUebergeben = vi.fn<(o: Record<string, unknown>) => Promise<void>>(async () => undefined);
const uebergabeZurueck = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
vi.mock('@/lib/db/exportUebergaben', () => ({
  exportStandLaden: () => exportStandLaden(),
  zahlungsstapelMitTag: (...a: unknown[]) => zahlungsstapelMitTag(...a),
  exportUebergeben: (o: Record<string, unknown>) => exportUebergeben(o),
  exportUebergabeZuruecknehmen: (...a: unknown[]) => uebergabeZurueck(...a),
}));
const zahlungenImMonat = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
/** Guthaben umbuchen (V7). */
const umbuchen = vi.fn<(...a: unknown[]) => Promise<string>>(async () => 'u1');
const createZahlungMitSkonto = vi.fn(async () => undefined);
const createZahlungAufgeteilt = vi.fn<(c: string, z: Record<string, unknown>, teile: Record<string, number>) => Promise<void>>(async () => undefined);

vi.mock('@/lib/db/projects', () => {
  const listActiveProjects = vi.fn(async (): Promise<Project[]> => [PROJEKT]);
  return {
    listActiveProjects,
    // Wie die Datenbank: genau die gefragten Nummern.
    listProjectsByNumbers: vi.fn(async (_c: string, nummern: readonly string[]) =>
      (await listActiveProjects()).filter((p) => nummern.includes(p.projectNumber))),
  };
});
let kunden: Array<{
  id?: string; name: string; email?: string; vatId?: string; address?: string;
  plz?: string; ort?: string; adressePruefen?: boolean; kundenart?: 'privat' | 'unternehmen' | null;
  zahlungszielTage?: number; skontoProzent?: number; skontoTage?: number; nachlassProzent?: number; nachlassBezeichnung?: string;
  zustellungAn?: string;
}> = [];
/*
  KUNDEN WIE AUS DEM STAMM: mit PLZ, Ort und Kundenart (Runde 3, M9/M10) —
  wie die Datenbank sie setzt (eine UID macht zum Unternehmen). Wo eine
  Prüfung das Fehlen braucht, setzt sie den Wert ausdrücklich.
*/
const mitStamm = (k: (typeof kunden)[number]) => ({
  plz: '2700', ort: 'Wiener Neustadt', kundenart: k.vatId ? 'unternehmen' : 'privat', ...k,
});
vi.mock('@/lib/db/customers', async () => ({
  ...(await import('./kundenAuswahl')).kundenAttrappe(() => kunden.map(mitStamm)),
  updateCustomer: vi.fn(async () => 0),
}));
/*
  Der Kontenrahmen. Leer ist der Regelfall: ohne hinterlegte Konten gibt es
  keinen Buchungsstapel, und die Ansicht muss trotzdem vollständig sein.
*/
let konten: Array<Record<string, unknown>> = [];
let beteiligte: { id: string; liegenschaftId: string; rolle: string; customerId: string }[] = [];
vi.mock('@/lib/db/liegenschaften', () => ({ listBeteiligte: vi.fn(async () => beteiligte) }));
vi.mock('@/lib/db/konten', () => ({ buchungskonten: vi.fn(async () => konten) }));
/** Der zentral gepflegte Basiszinssatz (seit 05.10.2026); ab Werk leer wie vor ihm. */
let zentraleSaetze: Array<{ ab: string; satz: number }> = [];
vi.mock('@/lib/db/basiszins', () => ({ listBasiszinssaetze: vi.fn(async () => zentraleSaetze) }));
/** Unverrechnete Stunden der Regiebaustellen (seit 23.10.2026). */
let offeneStd: { projectNumber: string; kunde: string; minuten: number; aeltester: string; juengster: string }[] = [];
const stundenAbfrage = vi.fn(async () => offeneStd);
vi.mock('@/lib/db/timeEntries', () => ({
  listEntriesForProjects: vi.fn(async () => zeiten),
  unverrechneteStunden: () => stundenAbfrage(),
}));
/*
  Die Scheine des ganzen Betriebs — für „Zu verrechnen“. Eigene
  Liste, nicht dieselbe wie die je Baustelle: hier geht es um Scheine, deren
  Baustelle gerade NICHT gewählt ist.
*/
let alleScheine: (WorkSheet & { id: string })[] = [];
vi.mock('@/lib/db/workSheets', () => ({
  listWorkSheetsForProject: vi.fn(async () => scheine),
}));
/*
  Der Katalog wie auf dem Server (19.10.2026): es kommen die Artikel, deren
  Namen genannt werden — derselbe Vergleich wie in der Ansicht.
*/
const katalogNachNamen = vi.fn(async (_c: string, namen: readonly string[]) => {
  const gesucht = new Set(namen.map((n) => n.trim().toLowerCase().replace(/\s+/g, ' ')));
  return katalog.filter((m) => gesucht.has(m.name.trim().toLowerCase().replace(/\s+/g, ' ')));
});
/** Was das Lager für die Baustelle ausgegeben hat (seit 23.10.2026). */
let ausgabenListe: import('@/features/invoices/ausgegebenesMaterial').Ausgabe[] = [];
const ausgabenAbfrage = vi.fn<(nr: string) => Promise<typeof ausgabenListe>>(async () => ausgabenListe);
vi.mock('@/lib/db/materialOrders', () => ({
  ausgegebenesMaterial: (nr: string) => ausgabenAbfrage(nr),
}));
/** Und die Artikel, auf die eine Zeile über ihre Kennung zeigt (seit 24.10.2026). */
const katalogNachIds = vi.fn(async (_c: string, ids: readonly string[]) =>
  katalog.filter((m) => ids.includes(m.id)));
vi.mock('@/lib/db/materials', () => ({
  katalogNachNamen: (...a: [string, readonly string[]]) => katalogNachNamen(...a),
  katalogNachIds: (...a: [string, readonly string[]]) => katalogNachIds(...a),
}));
/** Die Angebote der Baustelle — für die Pauschale (Launch-Check, K3). */
let angebote: Array<Record<string, unknown>> = [];
// Die Ansicht holt die angenommenen vollständig (A-4); die Attrappe filtert wie die Datenbank.
const angenommeneAbgefragt = vi.fn();
vi.mock('@/lib/db/quotes', () => ({
  listAngenommeneFuerProjekt: vi.fn(async (...a: unknown[]) => {
    angenommeneAbgefragt(...a);
    return angebote.filter((q) => q.status === 'Angenommen');
  }),
}));
/** Die Wartungen der Baustelle — für ihren vereinbarten Preis (Testbericht Runde 6, M9). */
let wartungenListe: Array<Record<string, unknown>> = [];
const wartungenAbfrage = vi.fn<(c: string, nr: string) => Promise<typeof wartungenListe>>(async () => wartungenListe);
vi.mock('@/lib/db/wartungen', () => ({
  wartungenDerBaustelle: (c: string, nr: string) => wartungenAbfrage(c, nr),
}));

// Das PDF wird beim Bestätigen dynamisch nachgeladen und hat mit der Frage
// dieses Tests nichts zu tun.
/*
  Das Mahnungs-PDF wird beim Erzeugen dynamisch nachgeladen. Der Ersatz gibt
  einen Blob heraus, damit der Weg bis zum Herunterladen durchläuft.
*/
/** Die Reihenfolge, in der beim Mahnen etwas geschieht. */
const mahnFolge: string[] = [];
const mahnFirma = vi.fn();
const mahnungPdf = vi.fn(async () => {
  mahnFolge.push('pdf');
  return new Blob(['%PDF'], { type: 'application/pdf' });
});
vi.mock('@/features/invoices/mahnungPdf', () => ({
  /*
    DER INHALT TRÄGT HIER DIE OPTIONEN WEITER: so sieht die Prüfung, was beim
    Beleg ankommt, und dass genau dieser Inhalt gespeichert wird. Gerechnet
    wird er in `mahnungPdf.test.ts`.
  */
  mahnungInhalt: (o: Record<string, unknown>) => ({ ...o, kosten: 7 }),
  mahnungPdfAusInhalt: (firma: unknown, inhalt: unknown) => {
    mahnFirma(firma);
    return mahnungPdf(...([inhalt] as unknown as []));
  },
  istMahnungInhalt: (i: unknown) => !!(i as { titel?: string } | null)?.titel,
  mahnungDateiname: () => 'Mahnung.pdf',
}));
// Derselbe Weg wie beim Handwerksschein — jsdom kennt weder das Teilen noch
// `URL.createObjectURL`.
const teilen = vi.fn(async () => 'geladen' as const);
vi.mock('@/features/worksheets/worksheetPdf', () => ({
  shareOrDownloadPdf: (...a: unknown[]) => teilen(...(a as [])),
  buildWorkSheetPdf: vi.fn(),
}));

/**
 * Die Firmendaten eines Belegs zum Zeitpunkt der Ausstellung (seit
 * 24.10.2026): mit Stand die „alte Bank“, ohne Stand die heutigen Daten.
 */
const belegFirma = vi.fn(async (firma: Record<string, unknown>, stand?: string | null) =>
  stand ? { ...firma, bankName: 'Alte Bank', iban: 'AT611904300234573201' } : firma);
vi.mock('@/lib/db/aussteller', () => ({
  belegFirma: (firma: Record<string, unknown>, stand?: string | null) => belegFirma(firma, stand),
}));

const pdfAusgabe = vi.fn();
vi.mock('@/features/invoices/pdf', () => ({
  downloadInvoicePdf: (...a: unknown[]) => pdfAusgabe(...a),
}));

const authWert = {
  user: { uid: 'gf', companyId: 'perl', name: 'Chefin', role: 'Buchhaltung' as const },
  company: {
    id: 'perl',
    name: 'Perl Installationen',
    rates: undefined,
    /*
      AB WERK AUS. Die meisten Prüfungen hier beschreiben den Alltag: eine
      Rechnung aus einer Baustelle. Der Betrieb, der Anzahlungen stellt, ist
      der Sonderfall und schaltet sie unten ausdrücklich ein.
    */
    rechnungsarten: false,
    // Ohne eigene UID ist keine Reverse-Charge-Rechnung vollständig — sie
    // gehört zu den Firmendaten und steht auf jeder Rechnung in der Fusszeile.
    vatId: 'ATU12345678',
    // Der Aussteller auf jeder Rechnung (§ 11 UStG) — ohne sie gibt es keine.
    addressLine: 'Hauptstraße 1 · 2700 Wiener Neustadt' as string | undefined,
  },
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

/** Der Mailversand (F16): welcher Beleg im Fenster steht — die Function selbst prüft `BelegMail.test.tsx`. */
const versandListe = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
vi.mock('@/lib/db/belegMail', () => ({
  BelegMailNichtEingerichtet: class extends Error {},
  belegMailStand: vi.fn(async () => ({ eingerichtet: true, absender: 'office@senklot.at' })),
  belegPerMail: vi.fn(),
  listBelegVersand: (...a: unknown[]) => versandListe(...a),
}));

/*
  „Zu verrechnen“ und „Zu mahnen“ beginnen zugeklappt (E98). Die
  Prüfungen ihres Inhalts setzen voraus, dass die Person sie aufgeklappt hat —
  gemerkt je Person auf dem Gerät, genau wie in der App. Wie sie zugeklappt
  beginnen, prüft „E98: zugeklappt“.
*/
function kartenAufgeklappt() {
  window.localStorage.setItem('senklot.rechnungen.offen.unverrechnet.gf', '1');
  window.localStorage.setItem('senklot.rechnungen.offen.mahnlauf.gf', '1');
}

function zeige(adresse = '/invoices') {
  return render(
    <MemoryRouter initialEntries={[adresse]}>
      <ToastProvider>
        <InvoicesView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/*
  DIE KLICKWEGE DER LINIE „LOT“. „Neue Rechnung“ steht im Seitenkopf und
  öffnet das Formular (vorher stand es immer offen); die Handlungen an einer
  Rechnung stehen im Seitenfenster, das die Zeile öffnet (vorher im ⋯ der
  Zeile). Gleich viele Schritte bis zur Handlung — die Prüfungen dahinter
  bleiben dieselben.
*/
async function neueRechnung() {
  await userEvent.click((await screen.findAllByRole('button', { name: 'Neue Rechnung' }))[0]);
}
async function rechnungOeffnen(nummer: string) {
  // Seit dem Design-Entwurf (Punkt 3) steht der Name vorn und die Nummer grau dahinter.
  await userEvent.click(await waitFor(() => handlung({ name: new RegExp(` ${nummer}$`) })));
  return screen.findByRole('dialog', { name: new RegExp(nummer) });
}

/** Baustelle wählen und die Positionen zusammenstellen lassen. */
/** Der Satz ist vorbelegt (K-2) — für einen anderen erst leeren. */
async function ruecklassSatz(satz: string) {
  const feld = screen.getByLabelText('Rücklass (%)');
  await userEvent.clear(feld);
  if (satz) await userEvent.type(feld, satz);
}

async function bisZurVorschau(art?: string) {
  zeige();
  await neueRechnung();
  const auswahl = await screen.findByRole("combobox", { name: /Baustelle/ });
  await userEvent.selectOptions(auswahl, '2026-042');
  if (art) {
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: /Art der Rechnung/ }),
      art,
    );
  }
  await userEvent.click(
    handlung({
      name: art === 'anzahlung' ? 'Anzahlung vorbereiten' : 'Positionen zusammenstellen',
    }),
  );
  return waitFor(() => handlung({ name: /Rechnung erstellen/ }));
}

// Kommt in der App beim ersten Zusammenstellen nach; hier vorab, damit die erste Prüfung nicht am Übersetzen des Bausteins misst.
beforeAll(async () => { await import('@/features/invoices/zusammenstellen'); }, 30_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 1, 9, 0, 0));
  katalogNachNamen.mockClear();
  katalogNachIds.mockClear();
  rechnungen = [];
  suchTreffer = [];
  sucheWirft = false;
  listeWirft = false;
  suche.mockReset();
  alleScheine = [];
  offene = [];
  imZeitraum = [];
  ohneAbzug = [];
  derBaustelle = [];
  baustellenAbfrageWirft = false;
  konten = [];
  exportStand = { uebergaben: [], nachtraege: [] };
  authWert.company.rechnungsarten = false;
  listInvoicesForProject.mockClear();
  listUnpaidInvoices.mockClear();
  frisch = {};
  // Auch die Vorgabe: eine Prüfung unten setzt sie dauerhaft um, sonst bekäme jede danach deren Rechnung.
  listInvoicesByIds.mockClear().mockImplementation(frischOderGezeigt);
  listInvoicesInRange.mockClear();
  scheineUnverrechnet.mockClear();
  aufRechnung = [];
  zeiten = [ZEIT];
  offeneStd = [];
  stundenAbfrage.mockClear();
  ausgabenListe = [];
  ausgabenAbfrage.mockClear();
  scheine = [];
  katalog = [];
  kunden = [];
  angebote = [];
  wartungenListe = [];
  wartungenAbfrage.mockClear();
  PROJEKT.billingMode = undefined;
  PROJEKT.customerId = undefined;
  PROJEKT.rechnungAn = undefined;
  PROJEKT.startDate = undefined;
  PROJEKT.endDate = undefined;
  reservierteNummer = 'RE-2026-1099';
  reservierungWirft = null;
  ausstellungWartet = null;
  datenbankTag = null;
  reihenfolge.length = 0;
  reserve.mockClear();
  lege.mockClear();
  nummernVorDemZeitraum = [];
  klaerung.mockReset().mockImplementation(async () => { throw new RechnungsAntwortUnklar(); });
  ersetze.mockClear();
  try { window.localStorage.clear(); } catch { /* ohne Speicher */ }
  pdfAusgabe.mockClear();
  belegFirma.mockClear();
  mahnFirma.mockClear();
  mahnung.mockClear();
  gespeicherteMahnungen.mockClear().mockImplementation(async () => []);
  offeneMahnkosten.mockClear().mockImplementation(async () => []);
  for (const f of [zuruecknehmen, verzichten, verzichtAufheben]) f.mockReset().mockResolvedValue(undefined);
  mahnungPdf.mockClear().mockImplementation(async () => {
    mahnFolge.push('pdf');
    return new Blob(['%PDF'], { type: 'application/pdf' });
  });
  teilen.mockClear();
  mahnFolge.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Rechnungen — der Weg von Zeiten zu einer Rechnung', () => {
  it('zieht die Nummer, sperrt die Belege und legt an — in EINEM Aufruf (Prüflauf 25.09.2026, P2-04)', async () => {
    /**
     * Die Reihenfolge WAR die Aussage: erst die Nummer, dann die Belege
     * sperren, dann anlegen. Ein Abbruch dazwischen liess eine verbrauchte
     * Nummer und gesperrte Stunden ohne Rechnung stehen, und zwei
     * gleichzeitige Abrechnungen verrechneten dieselben Stunden. Jetzt ist es
     * ein Aufruf und in der Datenbank eine Transaktion — die Belege gehen mit
     * der Rechnung hinein und werden dort gesperrt.
     */
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(reihenfolge).toEqual(['ausstellen']);
    expect(lege.mock.calls[0][0].linkedEntries).toEqual(['z1']);
  });

  /*
    GESAMTANALYSE 12.11.2026, A1: die Rechnung verknüpft auch den Schein ohne
    Material — sonst galt er danach für immer als „nicht verrechnet“. Einen
    Schein ohne Material, dessen Tag eine frühere Rechnung schon abgerechnet
    hat, nimmt sie nicht noch einmal: er zöge ihren Leistungszeitraum in
    einen abgerechneten zurück. Gegenprobe: vorher [], ohne die Regel beim
    Zusammenstellen ['s-alt', 's-neu'].
  */
  it('verknüpft den Schein ohne Material — einen schon abgerechneten nicht (A1)', async () => {
    const ohne = (id: string, datum: string) => ({ ...SCHEIN, id, datum, material: [], zeiten: [] });
    scheine = [ohne('s-alt', '2026-08-05'), ohne('s-neu', '2026-08-20')];
    derBaustelle = [{
      id: 'r-alt', invoiceNumber: 'RE-2026-0001', projectNumber: '2026-042', customerName: 'Baumeister Gruber',
      invoiceDate: '2026-08-12', leistungVon: '2026-08-01', leistungBis: '2026-08-10', art: 'einzel',
      totalBrutto: 600, paymentStatus: 'Offen', linkedEntries: ['z-alt'], linkedOrders: [], linkedWorkSheets: [],
    } as unknown as Invoice & { id: string }];
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].linkedWorkSheets).toEqual(['s-neu']);
    expect(lege.mock.calls[0][0].leistungVon).toBe('2026-08-20');
  });

  it('schreibt die Bestellnummer des Kunden in die Rechnung (05.10.2026)', async () => {
    const bestaetigen = await bisZurVorschau();
    await userEvent.type(screen.getByLabelText('Bestellnummer des Kunden'), ' 4500123456 ');
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].bestellnummer).toBe('4500123456');
  });

  it('belegt die Bestellnummer der letzten Rechnung derselben Baustelle vor', async () => {
    rechnungen = [
      { id: 'a1', invoiceNumber: 'RE-2026-1001', projectNumber: '2026-042', invoiceDate: '2026-07-01', bestellnummer: 'PO-ALT' },
      { id: 'a2', invoiceNumber: 'RE-2026-1002', projectNumber: '2026-042', invoiceDate: '2026-08-01', bestellnummer: 'PO-NEU' },
      { id: 'a3', invoiceNumber: 'RE-2026-1003', projectNumber: '2026-099', invoiceDate: '2026-08-20', bestellnummer: 'FREMD' },
    ] as Array<Invoice & { id: string }>;
    await bisZurVorschau();
    expect((screen.getByLabelText('Bestellnummer des Kunden') as HTMLInputElement).value).toBe('PO-NEU');
  });

  it('Gegenprobe: ohne Bestellnummer geht keine in die Rechnung', async () => {
    const bestaetigen = await bisZurVorschau();
    expect((screen.getByLabelText('Bestellnummer des Kunden') as HTMLInputElement).value).toBe('');
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].bestellnummer).toBeNull();
  });

  it('schreibt die RESERVIERTE Nummer in die Rechnung, nicht die vorgeschlagene', async () => {
    /**
     * Der Vorschlag im Feld stammt aus der Liste im Browser und ist veraltet,
     * sobald jemand parallel abrechnet. Verbindlich ist allein, was die
     * Transaktion zurückgibt.
     */
    rechnungen = [{ id: 'alt', invoiceNumber: 'RE-2026-1004' } as Invoice & { id: string }];
    reservierteNummer = 'RE-2026-1099';

    const bestaetigen = await bisZurVorschau();
    // Der Vorschlag waere 1005 — die Transaktion sagt 1099. Seit es eine
    // Rechnung gibt, steht die Nummer nur noch da (Launch-Check, K8).
    expect(screen.getByText('RE-2026-1005')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Rechnungsnummer/)).toBeNull();
    await userEvent.click(bestaetigen);

    await waitFor(() => expect(lege).toHaveBeenCalled());
    // Die Vorschlagsnummer geht gar nicht erst mit — die Nummer vergibt die
    // Transaktion, und auf den Beleg kommt, was sie zurückgibt.
    expect(lege.mock.calls[0][0].invoiceNumber).toBeUndefined();
    expect(reserve.mock.calls[0][1].praefix).toBe('RE');
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({ invoiceNumber: 'RE-2026-1099' });
  });

  it('zieht ohne Handeingabe KEINE Wunschnummer', async () => {
    // Sonst gaebe der Client vor, welche Nummer die Transaktion vergeben soll
    // — und die Monotonie haenge wieder am Browser.
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);

    await waitFor(() => expect(reserve).toHaveBeenCalled());
    expect(reserve.mock.calls[0][1].desired).toBeUndefined();
  });

  it('reicht bei der ALLERERSTEN Rechnung eine eigene Nummer als Wunsch weiter', async () => {
    // Der Umstieg: an den Kreis des bisherigen Programms anschliessen.
    // `rechnungen` ist hier leer — der Betrieb hat noch keine.
    const bestaetigen = await bisZurVorschau();
    const feld = screen.getByLabelText('Rechnungsnummer');
    await userEvent.clear(feld);
    await userEvent.type(feld, 'RE-2026-2000');
    await userEvent.click(bestaetigen);

    await waitFor(() => expect(reserve).toHaveBeenCalled());
    expect(reserve.mock.calls[0][1].desired).toBe(2000);
  });

  it('lässt die Nummer nicht mehr ändern, sobald es eine Rechnung gibt (Launch-Check, K8)', async () => {
    rechnungen = [{ id: 'alt', invoiceNumber: 'RE-2026-1001' } as Invoice & { id: string }];
    const bestaetigen = await bisZurVorschau();
    expect(screen.queryByLabelText(/Rechnungsnummer/)).toBeNull();
    expect(screen.getByText(/vergeben beim Erstellen/)).toHaveTextContent('Rechnungsnummer RE-2026-1002, vergeben beim Erstellen');
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(reserve).toHaveBeenCalled());
    expect(reserve.mock.calls[0][1].desired).toBeUndefined();
  });

  it('gibt die Auskunft der Nummernvergabe unveraendert weiter', async () => {
    /**
     * „Die Nummer RE-2026-1005 ist bereits vergeben. Die nächste freie ist
     * RE-2026-1006." — diese Auskunft ist mehr wert als ein Sammelsatz, denn
     * sie sagt, was stattdessen geht.
     */
    reservierungWirft = new Error(
      'Die Nummer RE-2026-1005 ist bereits vergeben. Die nächste freie ist RE-2026-1006.',
    );
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);

    expect(await screen.findByText(/bereits vergeben/)).toBeInTheDocument();
    expect(lege).not.toHaveBeenCalled();
  });

  it('legt ohne verrechenbare Belege gar nichts an', async () => {
    // Die Meldung nennt seither BEIDE Quellen: seit Material aus den
    // Handwerksscheinen mitkommt, wäre „keine Stunden" nur die halbe Auskunft.
    /*
      SEIT DEM TESTBERICHT RUNDE 6 (M9) steht dabei eine leere Vorschau mit
      „Position hinzufügen“ statt einer Fehlermeldung. Was gleich bleibt: ohne
      Position entsteht keine Rechnung — der Knopf ist gesperrt, und es wird
      keine Nummer gezogen.
    */
    zeiten = [];
    zeige();
    await neueRechnung();
    const auswahl = await screen.findByRole("combobox", { name: /Baustelle/ });
    await userEvent.selectOptions(auswahl, '2026-042');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));

    expect(await screen.findByText(/Keine offenen Stunden und kein offenes Material/)).toBeInTheDocument();
    expect(handlung({ name: 'Position hinzufügen' })).toBeInTheDocument();
    expect(handlung({ name: /Rechnung erstellen/ })).toBeDisabled();
    expect(screen.getByText(/Ohne Positionen gibt es keine Rechnung/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    expect(reserve).not.toHaveBeenCalled();
    expect(lege).not.toHaveBeenCalled();
  });
});

/**
 * Material aus dem Handwerksschein — und der Leistungszeitraum.
 *
 * Die Rechenregeln stehen in `tests/unit/materialAufRechnung.test.ts`. Hier
 * geht es um die Zusage, die der Betrieb ausdrücklich verlangt hat:
 * automatisch heisst VORBEREITET, nicht festgelegt. Was da steht, muss sich
 * ändern und entfernen lassen — sonst ist die Automatik eine Fessel.
 */
describe('Material und Leistungszeitraum in der Vorschau', () => {
  it('setzt Material aus dem unterschriebenen Schein als eigene Position', async () => {
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();

    const zeile = await screen.findByDisplayValue('Eckventil 1/2 Zoll');
    expect(zeile).toBeInTheDocument();
    // Mit Komma, wie man in Österreich schreibt (M15).
    expect(screen.getByDisplayValue('8,5')).toBeInTheDocument();
  });

  it('lässt seinen PREIS von Hand überschreiben', async () => {
    /*
      Ausdrücklich aus dem Betrieb: „für manche Materialien sind keine
      Standardpreise vorhanden." Das gilt nicht nur für die Lücke — auch ein
      gepflegter Katalogpreis stimmt nicht immer: ein Sonderrabatt vom
      Grosshandel, ein Kulanzpreis, ein Artikel, der teurer geworden ist,
      seit ihn jemand eingetragen hat.

      Der Katalog liefert einen VORSCHLAG. Was beim Kunden landet, entscheidet
      das Büro in dieser Zeile.
    */
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();
    await screen.findByDisplayValue('Eckventil 1/2 Zoll');

    const preis = screen.getByLabelText(/Einzelpreis Position 2/);
    await userEvent.clear(preis);
    await userEvent.type(preis, '12.5');

    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());

    const positionen = lege.mock.calls[0][0].positions as Array<{
      label: string;
      unitPrice: number;
      netto: number;
    }>;
    const material = positionen.find((x) => x.label === 'Eckventil 1/2 Zoll');
    // 2 Stück zu 12,50 € — nicht der Katalogpreis von 8,50 €.
    expect(material).toMatchObject({ unitPrice: 12.5, netto: 25 });
  });

  it('lässt auch die MENGE ändern', async () => {
    // Der Schein sagt, was mitgenommen wurde; verbaut wird gelegentlich
    // weniger, und der Rest fährt zurück ins Lager.
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();
    await screen.findByDisplayValue('Eckventil 1/2 Zoll');

    const menge = screen.getByLabelText(/Menge Position 2/);
    await userEvent.clear(menge);
    await userEvent.type(menge, '1');

    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const positionen = lege.mock.calls[0][0].positions as Array<{ label: string; netto: number }>;
    expect(positionen.find((x) => x.label === 'Eckventil 1/2 Zoll')).toMatchObject({ netto: 8.5 });
  });

  it('lässt sich entfernen — und die Summe zieht nach', async () => {
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();
    await screen.findByDisplayValue('Eckventil 1/2 Zoll');

    // Die Entfernen-Knöpfe stehen je Zeile; der letzte gehört dem Material.
    const knoepfe = screen.getAllByRole('button', { name: /entfernen/i });
    await userEvent.click(knoepfe[knoepfe.length - 1]);

    await waitFor(() =>
      expect(screen.queryByDisplayValue('Eckventil 1/2 Zoll')).not.toBeInTheDocument(),
    );
  });

  it('belegt den Leistungszeitraum vor und lässt ihn ändern', async () => {
    /*
      Vorbelegt aus den Belegen: Zeiteintrag am 20.08., Schein am 22.08. Der
      Zeitraum spannt beide — und bleibt trotzdem änderbar, weil eine
      Teilrechnung sich bewusst auf einen anderen beziehen kann.
    */
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();

    const von = await screen.findByLabelText('Leistung von');
    const bis = screen.getByLabelText('Leistung bis');
    expect(von).toHaveValue('2026-08-20');
    expect(bis).toHaveValue('2026-08-22');

    await userEvent.clear(von);
    await userEvent.type(von, '2026-08-01');
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({
      leistungVon: '2026-08-01',
      leistungBis: '2026-08-22',
      linkedWorkSheets: ['s1'],
    });
  });

  it('sperrt, wenn der Zeitraum leer ist (Testbericht Runde 6, M8)', async () => {
    // Ohne ihn ist die Rechnung nach § 11 UStG unvollständig. Bis zum
    // Testbericht Runde 6 stand nur ein Hinweis, und RE-2026-1511 ging ohne
    // Leistungszeitraum hinaus. Jetzt sperrt der Knopf — und die Datenbank.
    await bisZurVorschau();
    const von = await screen.findByLabelText('Leistung von');
    await userEvent.clear(von);
    expect(await screen.findByText(/Ohne Leistungszeitraum wird die Rechnung nicht erstellt/)).toBeInTheDocument();
    const knopf = handlung({ name: /Rechnung erstellen/ });
    expect(knopf).toBeDisabled();
    await userEvent.click(knopf);
    expect(lege).not.toHaveBeenCalled();
    // Gegenprobe: mit einem einzelnen Tag geht es wieder.
    fireEvent.change(von, { target: { value: '2026-08-20' } });
    fireEvent.change(screen.getByLabelText('Leistung bis'), { target: { value: '2026-08-20' } });
    expect(knopf).toBeEnabled();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ leistungVon: '2026-08-20', leistungBis: '2026-08-20' });
  });

  it('sperrt auch mit nur einem der beiden Tage', async () => {
    await bisZurVorschau();
    fireEvent.change(await screen.findByLabelText('Leistung bis'), { target: { value: '' } });
    expect(handlung({ name: /Rechnung erstellen/ })).toBeDisabled();
  });

  it('warnt, wenn der Zeitraum verdreht ist', async () => {
    /*
      Die Felder sind vorbelegt, aber änderbar; wer eines von Hand korrigiert,
      kann sie vertauschen. Auf der Rechnung stünde der Zeitraum dann
      rückwärts — und zurückzunehmen wäre das nur noch mit einem Storno.
    */
    await bisZurVorschau();
    const bis = await screen.findByLabelText('Leistung bis');
    fireEvent.change(bis, { target: { value: '2026-07-01' } });
    expect(await screen.findByText(/liegt vor „Leistung von“/)).toBeInTheDocument();
    // Seit M8 (Testbericht Runde 6) sperrt der verdrehte Zeitraum wie der fehlende.
    expect(handlung({ name: /Rechnung erstellen/ })).toBeDisabled();
  });

  it('warnt NICHT bei einem eintägigen Zeitraum', async () => {
    // Von und Bis am selben Tag ist der Normalfall eines Serviceeinsatzes,
    // keine Verdrehung. Eine Warnung, die dabei erscheint, wäre täglicher
    // Lärm auf der Maske, die das Geld schreibt.
    await bisZurVorschau();
    const von = await screen.findByLabelText('Leistung von');
    const bis = await screen.findByLabelText('Leistung bis');
    fireEvent.change(bis, { target: { value: (von as HTMLInputElement).value } });
    expect(screen.queryByText(/liegt vor „Leistung von“/)).not.toBeInTheDocument();
    expect(handlung({ name: /Rechnung erstellen/ })).toBeEnabled();
  });

  it('fragt den Katalog nach den Namen auf den Scheinen, nicht den ganzen Stamm (19.10.2026)', async () => {
    /*
      Bis hierher kamen die ersten tausend Artikel des Katalogs; ein Artikel
      dahinter (nach einem DATANORM-Import) fand seinen Preis nicht und kam
      mit 0,00 € auf die Rechnung. Jetzt fragt die Rechnung genau nach dem
      Material ihrer Scheine — der ganze Katalog ist der Suchraum.
    */
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();
    expect(await screen.findByDisplayValue('Eckventil 1/2 Zoll')).toBeInTheDocument();
    expect(katalogNachNamen).toHaveBeenCalledWith('perl', expect.arrayContaining(['Eckventil 1/2 Zoll']));
    expect(screen.queryByText(/Ohne Preis im Katalog/)).not.toBeInTheDocument();
  });

  it('findet den Preis über den Katalogartikel, auch wenn er inzwischen anders heisst (24.10.2026)', async () => {
    // Am Schein aus dem Lager gewählt, danach im Katalog umbenannt.
    scheine = [{ ...SCHEIN, material: [{ name: 'Eckventil 1/2"', menge: 2, einheit: 'Stk', materialId: 'k1' }] }];
    katalog = KATALOG;
    await bisZurVorschau();
    expect(await screen.findByDisplayValue('Eckventil 1/2"')).toBeInTheDocument();
    expect(katalogNachIds).toHaveBeenCalledWith('perl', expect.arrayContaining(['k1']));
    expect(screen.queryByText(/Ohne Preis im Katalog/)).not.toBeInTheDocument();
  });

  it('kommt der Katalog nicht, sagt es die Seite und setzt kein erfundenes Material an', async () => {
    scheine = [SCHEIN];
    katalog = KATALOG;
    katalogNachNamen.mockRejectedValueOnce(new Error('weg'));
    await bisZurVorschau();
    expect(await screen.findByText(/Der Materialkatalog/)).toBeInTheDocument();
    expect(await screen.findByText(/Ohne Preis im Katalog/)).toBeInTheDocument();
  });

  it('weist auf Material ohne Preis hin', async () => {
    // Eine erfundene Zahl auf einer Rechnung wäre schlimmer als eine
    // sichtbare Lücke.
    scheine = [SCHEIN];
    katalog = [];
    await bisZurVorschau();
    // Der Hinweis nennt den Artikel — die Zeile selbst steht seit G2 in einem Textfeld.
    // Seit U9 sagt der Satz, wie viele; welche, steht auf „Anzeigen“.
    const satz = await screen.findByText(/Ohne Preis im Katalog/);
    expect(satz).toHaveTextContent('1 Position');
    const zeile = satz.closest('.hinweiszeile') as HTMLElement;
    expect(within(zeile).getByText(/Eckventil 1\/2 Zoll/)).not.toBeVisible();
    await userEvent.click(within(zeile).getByRole('button', { name: 'Anzeigen' }));
    expect(within(zeile).getByText(/Eckventil 1\/2 Zoll/)).toBeVisible();
  });

  it('nimmt einen Schein NICHT, dessen Material schon auf einer Rechnung steht', async () => {
    /*
      DIE RECHNUNG STEHT NICHT UNTER DEN JÜNGSTEN (Prüflauf 25.09.2026,
      P2-03). Bisher kam „schon verrechnet" aus der geladenen Liste — den
      fünfzig jüngsten Rechnungen. Eine ältere, längst bezahlte Rechnung mit
      diesem Schein stand dort nicht, und sein Material kam ein zweites Mal.
      Maßgeblich sind jetzt ALLE Rechnungen der Baustelle.
    */
    scheine = [SCHEIN];
    katalog = KATALOG;
    rechnungen = [];
    derBaustelle = [
      {
        id: 'r1', invoiceNumber: 'RE-2025-1001', projectNumber: '2026-042',
        linkedWorkSheets: ['s1'], paymentStatus: 'Bezahlt',
      } as Invoice & { id: string },
    ];
    await bisZurVorschau();
    expect(screen.queryByDisplayValue('Eckventil 1/2 Zoll')).not.toBeInTheDocument();
  });

  it('stellt nichts zusammen, wenn die Rechnungen der Baustelle nicht kommen', async () => {
    // Eine Vorschau, die doppelt verrechnen könnte, ist schlechter als keine.
    scheine = [SCHEIN];
    katalog = KATALOG;
    baustellenAbfrageWirft = true;
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    expect(await screen.findByText(/bisherigen Rechnungen dieser Baustelle konnten nicht geladen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull();
  });
});

/**
 * „Leistung bis“ als Stichtag (23.10.2026).
 *
 * Eine Regiebaustelle über Wochen wird in Etappen verrechnet. Vorher nahm die
 * Rechnung jede offene Stunde bis heute, auch wenn „Leistung bis“ früher
 * stand — der Zeitraum auf der Rechnung deckte dann nicht, was sie enthielt.
 */
describe('Leistung bis als Stichtag', () => {
  const SPAETER: TimeEntry & { id: string } = { ...ZEIT, id: 'z2', date: '2026-09-10' };
  const SCHEIN_SPAETER: WorkSheet & { id: string } = {
    ...SCHEIN, id: 's2', datum: '2026-09-12',
    material: [{ name: 'Eckventil 1/2 Zoll', menge: 1, einheit: 'Stk' }],
  };

  async function vorschauMitSpaeterem() {
    zeiten = [ZEIT, SPAETER];
    scheine = [SCHEIN, SCHEIN_SPAETER];
    katalog = KATALOG;
    await bisZurVorschau();
    const bis = await screen.findByLabelText('Leistung bis');
    expect(bis).toHaveValue('2026-09-12');
    return bis;
  }

  it('bietet bei früherem „Leistung bis“ an, nur bis dahin zu verrechnen — Späteres bleibt offen', async () => {
    const bis = await vorschauMitSpaeterem();
    fireEvent.change(bis, { target: { value: '2026-08-31' } });
    expect(await screen.findByText(/2 Belege \(Stunden, Scheine oder Material\) in dieser Vorschau liegen nach dem 31\.08\.2026/)).toBeInTheDocument();

    await userEvent.click(handlung({ name: 'Bis 31.08.2026 neu zusammenstellen' }));
    await waitFor(() => expect(screen.queryByText(/in dieser Vorschau liegen nach/)).toBeNull());
    // Der gewählte Tag bleibt stehen, auch wenn der letzte Beleg davor liegt.
    expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-08-31');
    expect(screen.getByLabelText('Leistung von')).toHaveValue('2026-08-20');

    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const inv = lege.mock.calls[0][0];
    expect(inv.linkedEntries).toEqual(['z1']);
    expect(inv.linkedWorkSheets).toEqual(['s1']);
    expect(inv.leistungBis).toBe('2026-08-31');
    // 8 Stunden vom 20.08., das Material nur vom Schein des 22.08.
    expect(inv.positions.find((p: { unit: string }) => p.unit === 'h')?.qty).toBe(8);
    expect(inv.positions.find((p: { label: string }) => p.label === 'Eckventil 1/2 Zoll')?.qty).toBe(2);
  });

  it('meldet, wenn „Leistung bis“ danach wieder später steht, und nimmt das Offene dazu', async () => {
    const bis = await vorschauMitSpaeterem();
    fireEvent.change(bis, { target: { value: '2026-08-31' } });
    await userEvent.click(await waitFor(() => handlung({ name: 'Bis 31.08.2026 neu zusammenstellen' })));
    await waitFor(() => expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-08-31'));

    fireEvent.change(screen.getByLabelText('Leistung bis'), { target: { value: '2026-09-10' } });
    expect(await screen.findByText(/Bis zum 10\.09\.2026 ist noch ein Beleg \(Stunden, Scheine oder Material\) offen/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Bis 10.09.2026 neu zusammenstellen' }));
    await waitFor(() => expect(screen.queryByText(/noch ein Beleg/)).toBeNull());

    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].linkedEntries).toEqual(['z1', 'z2']);
    expect(lege.mock.calls[0][0].linkedWorkSheets).toEqual(['s1']);
  });

  it('meldet nichts, solange „Leistung bis“ zum Inhalt passt, und nimmt wie bisher alles Offene', async () => {
    await vorschauMitSpaeterem();
    expect(screen.queryByText(/Stunden, Scheine oder Material/)).toBeNull();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].linkedEntries).toEqual(['z1', 'z2']);
    expect(lege.mock.calls[0][0].linkedWorkSheets).toEqual(['s1', 's2']);
  });

  it('meldet auch nichts, wenn „Leistung bis“ nach dem letzten Beleg liegt', async () => {
    const bis = await vorschauMitSpaeterem();
    fireEvent.change(bis, { target: { value: '2026-09-30' } });
    expect(screen.queryByText(/Stunden, Scheine oder Material/)).toBeNull();
  });

  /*
    A5 (24.10.2026): der spätere Schein trägt auch die Zeit vom 20.08. — mit
    Stichtag 31.08. zählt diese Zeitzeile für diese Rechnung, statt dass die
    Buchung als „ohne unterschriebenen Schein“ dasteht.
  */
  it('gleicht mit Stichtag je Zeitzeile ab, nicht nach dem Datum des Scheins', async () => {
    zeiten = [ZEIT, SPAETER];
    scheine = [SCHEIN, {
      ...SCHEIN_SPAETER,
      zeiten: [
        { datum: '2026-08-20', mitarbeiter: 'Max', minuten: 480 },
        { datum: '2026-09-10', mitarbeiter: 'Max', minuten: 480 },
      ],
    }];
    alleScheine = scheine;
    katalog = KATALOG;
    await bisZurVorschau();
    fireEvent.change(await screen.findByLabelText('Leistung bis'), { target: { value: '2026-08-31' } });
    await userEvent.click(await waitFor(() => handlung({ name: 'Bis 31.08.2026 neu zusammenstellen' })));
    await waitFor(() => expect(screen.queryByText(/in dieser Vorschau liegen nach/)).toBeNull());
    // Beide Scheine zählen: der erste mit seinem Datum, der spätere mit der Zeitzeile vom 20.08.
    const zeile = (await screen.findByText(/2 noch nicht verrechnete Scheine bestätigen/)).closest('p')!;
    expect(zeile.querySelectorAll('strong')[0].textContent).toBe(zeile.querySelectorAll('strong')[1].textContent);
    expect(screen.queryByText(/Gebucht, aber ohne unterschriebenen Schein/)).toBeNull();
    // Gleich bleibt: das Material des späteren Scheins wartet auf die nächste Rechnung.
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].linkedWorkSheets).toEqual(['s1']);
  });

  it('bleibt bei Pauschale ohne Stichtag: kein Hinweis, die Belege gehen alle mit', async () => {
    PROJEKT.billingMode = 'Pauschal';
    const bis = await vorschauMitSpaeterem();
    fireEvent.change(bis, { target: { value: '2026-08-31' } });
    expect(screen.queryByText(/Stunden, Scheine oder Material/)).toBeNull();
    expect(screen.queryByRole('button', { name: /neu zusammenstellen/ })).toBeNull();
  });
});

/**
 * Bauleistung mit Übergang der Steuerschuld — § 19 Abs 1a UStG.
 *
 * Die reinen Regeln stehen in `tests/unit/reverseCharge.test.ts`, der Beleg in
 * `rechnungLeistungszeitraum`. Hier geht es um die Stelle, an der es schiefgeht:
 * eine Rechnung, die als Reverse Charge hinausgeht, ohne die UID des
 * Empfängers zu tragen. Der Übergang ist dann nicht belegt, der Empfänger
 * kann den Beleg nicht verwenden — und der Betrieb bekommt ihn zurück.
 */
describe('Reverse Charge in der Rechnungsmaske', () => {
  it('ist aus, solange niemand es anhakt', async () => {
    // Bei einem Betrieb, der überwiegend für Private arbeitet, bleibt der
    // Haken das ganze Jahr aus. Er darf sich nicht von selbst setzen.
    await bisZurVorschau();
    expect(screen.getByRole('switch', { name: /Bauleistung/ })).not.toBeChecked();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ reverseCharge: false, vatRate: 0.2 });
  });

  it('sperrt den Knopf, solange die UID des Kunden fehlt', async () => {
    /*
      Eine Warnung, die man wegklicken kann, führte zu genau der Rechnung, die
      später berichtigt werden muss. Hier gibt es nichts abzuwägen.
    */
    await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    expect(await waitFor(() => handlung({ name: /Rechnung erstellen/ }))).toBeDisabled();
    expect(screen.getByText(/nicht belegt/)).toBeInTheDocument();
  });

  it('gibt ihn frei, sobald sie dasteht — und schreibt sie in die Rechnung', async () => {
    await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU11112222');

    const knopf = await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({
      reverseCharge: true,
      customerVatId: 'ATU11112222',
      // Der geltende Satz, nicht der eingestellte: sonst stünde auf dem Beleg
      // eine Steuer über einen Betrag ohne.
      vatRate: 0,
      totalVat: 0,
    });
  });

  it('belegt die UID aus den Kundenstammdaten vor', async () => {
    // Abtippen vom Briefkopf ist die Stelle, an der die Ziffer verlorengeht.
    kunden = [{ name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    expect(screen.getByLabelText(/UID-Nummer des Kunden/)).toHaveValue('ATU55556666');
  });

  it('holt für die Vorbelegung genau die Kunden der Baustellen und Belege — nicht den Kundenstamm (Ladezeit, 19.10.2026)', async () => {
    // Bis hierher die ersten 500 Kunden des Betriebs; was dahinter lag, fand keine UID.
    const db = await import('@/lib/db/customers');
    vi.mocked(db.kundenNachNamen).mockClear();
    kunden = [{ name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();
    const gefragt = vi.mocked(db.kundenNachNamen).mock.calls.flatMap((c) => [...c[1]]);
    expect(gefragt).toContain('familie huber');
    expect('listCustomers' in db).toBe(false);
  });

  /*
    L-6 (Durchsicht 23.11.2026): beim Öffnen kamen alle laufenden Baustellen,
    für jede ihr Kunde und dazu jeder Kunde noch einmal über den Namen.
    Gegenprobe (gesehen): am Stand davor wird nach den laufenden gefragt und
    „Verknüpft GmbH“ über den Namen gesucht.
  */
  it('holt beim Öffnen nur, was die Rechnungen brauchen: verknüpfte Kunden über die Kennung, Baustellen nur für unverknüpfte (L-6)', async () => {
    const db = await import('@/lib/db/customers');
    const projekte = await import('@/lib/db/projects');
    for (const f of [db.kundenNachNamen, db.listCustomersByIds, projekte.listProjectsByNumbers, projekte.listActiveProjects]) vi.mocked(f).mockClear();
    kunden = [{ id: 'k7', name: 'Verknüpft GmbH' }, { id: 'k8', name: 'Alt & Söhne' }];
    const basis = {
      companyId: 'perl', dateIso: '2026-09-01', laborItems: [], materialItems: [], totalNetto: 100, vatRate: 20, totalVat: 20, totalBrutto: 120, paymentStatus: 'Offen',
    } as unknown as Invoice;
    rechnungen = [
      { ...basis, id: 'r7', invoiceNumber: '2026-0007', projectNumber: 'B-7', customerId: 'k7', customerName: 'Verknüpft GmbH' },
      { ...basis, id: 'r8', invoiceNumber: '2026-0008', projectNumber: 'B-8', customerId: undefined, customerName: 'Alt & Söhne' },
    ];
    zeige();
    await screen.findAllByText(/Verknüpft GmbH/);
    await waitFor(() => expect(db.kundenNachNamen).toHaveBeenCalled());
    expect(vi.mocked(db.kundenNachNamen).mock.calls.flatMap((c) => [...c[1]])).toEqual(['alt & söhne']);
    expect(vi.mocked(db.listCustomersByIds).mock.calls.flatMap((c) => [...c[1]])).toEqual(['k7']);
    expect(vi.mocked(projekte.listProjectsByNumbers).mock.calls.flatMap((c) => [...c[1]])).toEqual(['B-8']);
    // Das Auswahlfeld fragt selbst, erst wenn es dasteht — die Ansicht nicht mehr.
    expect(vi.mocked(projekte.listActiveProjects).mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('weist auf eine UID hin, die keine sein kann', async () => {
    await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU123');
    expect(await screen.findByText(/„ATU“ und acht Ziffern/)).toBeInTheDocument();
  });

  it('rechnet die Steuer aus der Vorschau heraus', async () => {
    // 8 Stunden Facharbeit — ohne Übergang mit 20 %, mit Übergang ohne.
    await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU11112222');
    expect(await screen.findByText('Übergang der Steuerschuld')).toBeInTheDocument();
    expect(screen.getByText('Rechnungsbetrag')).toBeInTheDocument();
  });
});

/**
 * Eine bestehende Rechnung erneut als PDF ausgeben.
 *
 * DIESER TEST ENTSTAND AUS EINER GEGENPROBE, DIE DURCHGING. Der Weg war
 * ungeprüft — und ausgerechnet hier fällt ein Fehler nicht auf: der zweite
 * Druck sieht aus wie ein PDF, nur ohne den Pflichthinweis und ohne die UID
 * des Empfängers. Damit wäre es ein anderer, ungültiger Beleg über dieselbe
 * Rechnungsnummer.
 */
describe('Erneute PDF-Ausgabe', () => {
  const RC_RECHNUNG = {
    id: 'r1',
    invoiceNumber: 'RE-2026-0007',
    projectNumber: '2026-042',
    customerName: 'Baumeister Gruber',
    invoiceDate: '2026-09-10',
    dueDate: '2026-09-24',
    positions: [{ label: 'Facharbeit', qty: 8, unit: 'h', unitPrice: 65, netto: 520 }],
    totalNetto: 520,
    totalVat: 0,
    totalBrutto: 520,
    vatRate: 0,
    reverseCharge: true,
    customerVatId: 'ATU11112222',
    leistungVon: '2026-09-01',
    leistungBis: '2026-09-05',
    paymentStatus: 'Offen',
  } as unknown as Invoice & { id: string };

  it('druckt mit den Firmendaten der Ausstellung, nicht mit den heutigen (24.10.2026)', async () => {
    rechnungen = [{ ...RC_RECHNUNG, ausstellerStand: 'st-1' } as typeof RC_RECHNUNG];
    zeige();
    await screen.findByText(/RE-2026-0007/);
    await rechnungOeffnen('RE-2026-0007');
    await userEvent.click(await waitFor(() => handlung({ name: 'PDF laden' })));
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(belegFirma.mock.calls[belegFirma.mock.calls.length - 1]?.[1]).toBe('st-1');
    expect(pdfAusgabe.mock.calls[0][0].company).toMatchObject({ bankName: 'Alte Bank' });
  });

  it('bleibt gleich: eine Rechnung ohne Stand druckt mit den heutigen Firmendaten', async () => {
    rechnungen = [RC_RECHNUNG];
    zeige();
    await screen.findByText(/RE-2026-0007/);
    await rechnungOeffnen('RE-2026-0007');
    await userEvent.click(await waitFor(() => handlung({ name: 'PDF laden' })));
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(pdfAusgabe.mock.calls[0][0].company.bankName).not.toBe('Alte Bank');
    expect(pdfAusgabe.mock.calls[0][0].company.name).toBe('Perl Installationen');
  });

  it('kommt der Stand nicht, entsteht kein PDF mit falschen Firmendaten', async () => {
    belegFirma.mockRejectedValueOnce(new Error('Die Firmendaten dieses Belegs konnten nicht geladen werden.'));
    rechnungen = [{ ...RC_RECHNUNG, ausstellerStand: 'st-1' } as typeof RC_RECHNUNG];
    zeige();
    await screen.findByText(/RE-2026-0007/);
    await rechnungOeffnen('RE-2026-0007');
    await userEvent.click(await waitFor(() => handlung({ name: 'PDF laden' })));
    expect(await screen.findByText(/Firmendaten dieses Belegs/)).toBeInTheDocument();
    expect(pdfAusgabe).not.toHaveBeenCalled();
  });

  it('nimmt Pflichthinweis, UID und Zeitraum aus dem DOKUMENT', async () => {
    rechnungen = [RC_RECHNUNG];
    zeige();
    // Der Zeilentitel ist eine zusammengesetzte Zeichenkette
    // („Nummer · Kunde"), deshalb der Ausdruck statt des genauen Texts.
    await screen.findByText(/RE-2026-0007/);

    await rechnungOeffnen('RE-2026-0007');
    await userEvent.click(await waitFor(() => handlung({ name: 'PDF laden' })));

    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({
      reverseCharge: true,
      customerVatId: 'ATU11112222',
      vatRate: 0,
    });
    // Und der Zeitraum aus dem Dokument, nicht neu abgeleitet: er stand so
    // beim Kunden, auch wenn seither Buchungen dazugekommen sind.
    expect(pdfAusgabe.mock.calls[0][0].assembled.leistung).toEqual({
      von: '2026-09-01',
      bis: '2026-09-05',
    });
  });
});

/**
 * Mahnwesen.
 *
 * WAS ES VORHER GAB: den Status „Überfällig". Er wurde beim Öffnen der
 * Ansicht gesetzt und angezeigt — mehr nicht. Der Betrieb sah, dass Geld
 * aussteht, und führte das Mahnen selbst im Kopf.
 */
describe('Eine überfällige Rechnung mahnen', () => {
  beforeEach(kartenAufgeklappt);
  const UEBERFAELLIG = {
    id: 'r1',
    invoiceNumber: 'RE-2026-0009',
    projectNumber: '2026-042',
    customerName: 'Baumeister Gruber',
    invoiceDate: '2026-08-01',
    dueDate: '2026-08-15',
    address: 'Bergweg 3',
    totalNetto: 1000,
    totalVat: 200,
    totalBrutto: 1200,
    vatRate: 0.2,
    paymentStatus: 'Offen',
  } as unknown as Invoice & { id: string };

  async function menue(nummer = 'RE-2026-0009') {
    // „Alle“: einige Fälle hier sind bezahlt und stehen nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    // `findAll`, weil eine mahnbare Rechnung seit dem Mahnlauf ZWEIMAL auf
    // dem Schirm steht: oben in der Mahnliste und unten im Bestand.
    await screen.findAllByText(new RegExp(nummer));
    await rechnungOeffnen(nummer);
  }

  it('bietet die Zahlungserinnerung an', async () => {
    rechnungen = [UEBERFAELLIG];
    await menue();
    expect(
      await waitFor(() => handlung({ name: 'Zahlungserinnerung erzeugen' })),
    ).toBeInTheDocument();
  });

  it('bietet sie NICHT an, solange das Zahlungsziel läuft', async () => {
    // Wer am letzten Tag zahlt, zahlt pünktlich. Ein Menüpunkt, der bei jedem
    // Klick erklärt, warum er nicht geht, ist eine Sackgasse mit Beschriftung.
    rechnungen = [{ ...UEBERFAELLIG, dueDate: '2026-12-31' }];
    await menue();
    expect(screen.queryByRole('button', { name: /erzeugen/ })).not.toBeInTheDocument();
  });

  it('bietet sie bei einer bezahlten Rechnung nicht an', async () => {
    rechnungen = [{ ...UEBERFAELLIG, paymentStatus: 'Bezahlt' }];
    await menue();
    expect(screen.queryByRole('button', { name: /erzeugen/ })).not.toBeInTheDocument();
  });

  it('geht nach der dritten Stufe nicht weiter', async () => {
    // Was dann folgt, entscheidet ein Mensch mit einem Anwalt oder einem
    // Inkassobüro.
    rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 3 }];
    await menue();
    expect(screen.queryByRole('button', { name: /erzeugen/ })).not.toBeInTheDocument();
  });

  describe('per Mail (F16, Nacharbeit)', () => {
    const gespeichert = (id: string, stufe: 1 | 2 | 3, datum: string) => ({
      id, companyId: 'perl', invoiceId: UEBERFAELLIG.id, stufe, datum, frist: '2026-09-15', spesen: 0,
      inhalt: { stufe, datum, frist: '2026-09-15', titel: 'x', offen: 1200 },
    });

    it('schickt die jüngste gespeicherte Mahnung — Fenster mit ihrer Stufe und ihrem Anhang', async () => {
      versandListe.mockClear();
      gespeicherteMahnungen.mockImplementation(async () => [gespeichert('m1', 1, '2026-08-20'), gespeichert('m2', 2, '2026-08-30')]);
      rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 2, gemahntAm: '2026-08-30', mahnfrist: '2026-09-15' }];
      await menue();
      await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung per Mail senden …' })));
      const fenster = await screen.findByRole('dialog', { name: 'Mahnung per Mail' });
      expect(within(fenster).getByText(/Anhang: Mahnung_RE-2026-0009\.pdf/)).toBeInTheDocument();
      expect((within(fenster).getByLabelText(/^Text/) as HTMLTextAreaElement).value).toContain(`Offen sind ${euro(1200)}`);
      await waitFor(() => expect(versandListe).toHaveBeenCalledWith('perl', 'mahnung', 'm2'));
    });

    it('Gegenprobe: ohne Mahnung, nach Bezahlung oder Storno kein Senden', async () => {
      for (const r of [
        UEBERFAELLIG,
        { ...UEBERFAELLIG, mahnstufe: 2, paymentStatus: 'Bezahlt', bezahltBetrag: 1200 },
        { ...UEBERFAELLIG, mahnstufe: 2, paymentStatus: 'Storniert' },
      ]) {
        cleanup();
        rechnungen = [r as Invoice & { id: string }];
        await menue();
        expect(screen.queryByRole('button', { name: /per Mail senden/ })).not.toBeInTheDocument();
      }
    });

    it('gleich nach dem Erzeugen: die Meldung bietet das Senden an — gemahnt ist mit dem Erzeugen, wie bisher', async () => {
      versandListe.mockClear();
      mahnung.mockResolvedValueOnce('m-neu');
      rechnungen = [UEBERFAELLIG];
      await menue();
      await userEvent.click(await waitFor(() => handlung({ name: 'Zahlungserinnerung erzeugen' })));
      await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
      await waitFor(() => expect(mahnung).toHaveBeenCalled());
      // Die Stufe setzt das Festhalten, nicht die Mail.
      expect(mahnung.mock.calls[mahnung.mock.calls.length - 1][1]).toMatchObject({ stufe: 1 });
      await userEvent.click(await waitFor(() => handlung({ name: 'Per Mail senden' })));
      const fenster = await screen.findByRole('dialog', { name: 'Zahlungserinnerung per Mail' });
      expect(within(fenster).getByText(/Anhang: Zahlungserinnerung_RE-2026-0009\.pdf/)).toBeInTheDocument();
      await waitFor(() => expect(versandListe).toHaveBeenCalledWith('perl', 'mahnung', 'm-neu'));
    });
  });

  it('nennt beim zweiten Mal die nächste Stufe', async () => {
    rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 1 }];
    await menue();
    expect(await waitFor(() => handlung({ name: 'Mahnung erzeugen' }))).toBeInTheDocument();
  });

  it('erzeugt den Beleg und hält die Mahnung danach fest', async () => {
    /*
      IN DIESER REIHENFOLGE. Scheitert das PDF, ist schlimmstenfalls nichts
      geschehen — umgekehrt stünde die Rechnung als gemahnt da, ohne dass je
      ein Schreiben entstanden wäre, und die nächste Stufe begänne bei zwei.
    */
    rechnungen = [UEBERFAELLIG];
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));

    await waitFor(() => expect(mahnung).toHaveBeenCalled());
    // DIE REIHENFOLGE ist die Zusicherung, nicht das blosse Geschehen.
    expect(mahnFolge).toEqual(['pdf', 'vermerk']);
    // Über denselben Weg wie der Handwerksschein — auf dem Tablet ein Teilen.
    expect(teilen).toHaveBeenCalled();
    expect(mahnung.mock.calls[0][1]).toMatchObject({ stufe: 1, spesen: 7 });
    // Gespeichert wird genau der Inhalt, aus dem das Schreiben gedruckt wurde (seit 10.10.2026).
    expect((mahnung.mock.calls[0][1] as { inhalt: unknown }).inhalt).toBe((mahnungPdf.mock.calls[0] as unknown[])[0]);
  });

  /*
    DURCHSICHT 09.11.2026: scheiterte das Mahnen, stand die Meldung hinter dem
    offenen Dialog auf der Seite. Der Dialog sah unverändert aus, und ein
    zweiter Klick erzeugte ein zweites Schreiben.
  */
  it('zeigt einen Fehler beim Mahnen im Dialog, nicht dahinter', async () => {
    rechnungen = [UEBERFAELLIG];
    mahnungPdf.mockRejectedValueOnce(new Error('Failed to fetch'));
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
    const dialog = handlung({ name: 'Mahnung erzeugen' }).closest('[role="dialog"]') as HTMLElement;
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /Die Mahnung konnte nicht erzeugt werden\. Keine Verbindung/,
    );
    expect(mahnung).not.toHaveBeenCalled();
  });

  /* Runde 3, M10: ohne Kundenart keine Mahnung — Zinsen und Spesen hängen an ihr. */
  it('mahnt nicht ohne Kundenart und zeigt den Weg in die Kundenakte', async () => {
    kunden = [{ id: 'k7', name: UEBERFAELLIG.customerName, kundenart: null }];
    rechnungen = [{ ...UEBERFAELLIG, customerVatId: undefined }];
    offene = rechnungen;
    await menue();
    // Schon im Mahnlauf steht, was das Mahnen aufhält.
    expect(await screen.findByText('Kundenart fehlt')).toBeInTheDocument();
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));
    expect(await screen.findByText(/ist keine Kundenart hinterlegt/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /in der Kundenakte festlegen/ })).toHaveAttribute('href', '/customers/k7');
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
    expect(mahnungPdf).not.toHaveBeenCalled();
    expect(mahnung).not.toHaveBeenCalled();
  });

  it('Gegenprobe: mit Kundenart steht im Mahnlauf kein Hinweis', async () => {
    kunden = [{ id: 'k7', name: UEBERFAELLIG.customerName, kundenart: 'privat' }];
    rechnungen = [{ ...UEBERFAELLIG, customerVatId: undefined }];
    offene = rechnungen;
    await menue();
    expect(await screen.findByText(/Tage überfällig/)).toBeInTheDocument();
    expect(screen.queryByText(/· Kundenart fehlt/)).toBeNull();
  });

  it('hält NICHTS fest, wenn der Beleg scheitert', async () => {
    /*
      Der Fall, für den die Reihenfolge da ist. Stünde der Vermerk zuerst,
      wäre die Rechnung als gemahnt vermerkt, ohne dass je ein Schreiben
      entstanden ist — und die nächste Stufe begänne bei zwei, für eine
      Mahnung, die der Kunde nie bekommen hat.
    */
    rechnungen = [UEBERFAELLIG];
    mahnungPdf.mockRejectedValueOnce(new Error('Invalid argument passed to jsPDF.text'));
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));

    expect(await screen.findByText(/konnte nicht erzeugt werden/)).toBeInTheDocument();
    expect(mahnung).not.toHaveBeenCalled();
  });

  it('schlägt eine Frist vor, die sich ändern lässt', async () => {
    // Eine Woche ist der Vorschlag, nicht die Regel: bei einem Stammkunden
    // vor dem Urlaub sind zwei angemessen.
    rechnungen = [UEBERFAELLIG];
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));

    const frist = await screen.findByLabelText('Neue Frist');
    expect(frist).toHaveValue('2026-09-08'); // heute + 7 (Systemzeit: 01.09.)
    await userEvent.clear(frist);
    await userEvent.type(frist, '2026-09-30');
    await userEvent.click(handlung({ name: 'Mahnung erzeugen' }));

    await waitFor(() => expect(mahnung).toHaveBeenCalled());
    expect(mahnung.mock.calls[0][1]).toMatchObject({ frist: '2026-09-30' });
  });

  it('ab der Mahnung stehen Verzugszinsen im Dialog und auf dem Beleg — dieselbe Zahl (B7)', async () => {
    // Verbraucher, 17 Tage seit dem Ziel: 1.200 € × 4 % × 17/365 = 2,24 €.
    rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 1 }];
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
    expect(await screen.findByText(/Verzugszinsen € 2,24/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Mahnung erzeugen' }));
    await waitFor(() => expect(mahnungPdf).toHaveBeenCalled());
    expect((mahnungPdf.mock.calls[0] as unknown[])[0]).toMatchObject({
      zinsen: { art: 'berechnet', satz: 4, tage: 17, betrag: 2.24 },
    });
  });

  it('sagt es, wenn an einen Unternehmer der Basiszinssatz fehlt — statt still ohne Zinsen', async () => {
    rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 1, customerVatId: 'ATU99999999' }];
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
    expect(await screen.findByText(/fehlt der\s+Basiszinssatz/)).toBeInTheDocument();
    expect(screen.queryByText(/stehen auf dem Beleg/)).not.toBeInTheDocument();
  });

  it('rechnet mit dem zentralen Basiszinssatz, wenn der Betrieb selbst keinen hat', async () => {
    zentraleSaetze = [{ ab: '2026-07-01', satz: 1.53 }];
    try {
      rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 1, customerVatId: 'ATU99999999' }];
      await menue();
      await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
      expect(await screen.findByText(/Verzugszinsen .* stehen auf dem/)).toBeInTheDocument();
      expect(screen.queryByText(/fehlt der\s+Basiszinssatz/)).not.toBeInTheDocument();
      await userEvent.click(handlung({ name: 'Mahnung erzeugen' }));
      await waitFor(() => expect(mahnungPdf).toHaveBeenCalled());
      expect((mahnungPdf.mock.calls[mahnungPdf.mock.calls.length - 1] as unknown[])[0]).toMatchObject({
        zinsen: { art: 'berechnet', satz: 10.73, grundlage: '§ 456 UGB' },
      });
    } finally {
      zentraleSaetze = [];
    }
  });

  it('die Zahlungserinnerung trägt keine Zinsen', async () => {
    rechnungen = [UEBERFAELLIG];
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));
    await screen.findByLabelText('Neue Frist');
    expect(screen.queryByText(/Verzugszinsen/)).not.toBeInTheDocument();
  });

  it('zeigt in der Liste, was schon gemahnt wurde', async () => {
    /*
      Ohne diese Angabe führt der Betrieb den Mahnstand weiterhin im Kopf —
      und genau das war der Zustand vorher. Zwei Erinnerungen an denselben
      Kunden in einer Woche sind peinlicher als gar keine.
    */
    rechnungen = [
      { ...UEBERFAELLIG, mahnstufe: 2, gemahntAm: '2026-08-30', mahnfrist: '2026-09-06' },
    ];
    zeige();
    expect(await screen.findByText(/^Mahnung/, { selector: '.rechnung-angabe' })).toBeInTheDocument();
    expect(screen.getByText(/Frist 06\.09\.2026/)).toBeInTheDocument();
  });

  it('lädt jede gespeicherte Mahnung erneut — gedruckt aus ihrem Inhalt (seit 10.10.2026)', async () => {
    const inhalt = { titel: 'Mahnung', stufe: 2, rechnung: { nummer: 'RE-2026-0009' }, offen: 1210 };
    gespeicherteMahnungen.mockImplementation(async () => [
      { id: 'm1', invoiceId: 'r1', stufe: 1, datum: '2026-08-20', frist: '2026-08-27', spesen: 0,
        inhalt: { ...inhalt, titel: 'Zahlungserinnerung', stufe: 1 } },
      { id: 'm2', invoiceId: 'r1', stufe: 2, datum: '2026-08-30', frist: '2026-09-06', spesen: 10, inhalt, ausstellerStand: 'st-1' },
    ]);
    rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 2, gemahntAm: '2026-08-30', mahnfrist: '2026-09-06' }];
    await menue();
    expect(gespeicherteMahnungen).toHaveBeenCalledWith('perl', 'r1');
    const zeile = await waitFor(() => handlung({ name: 'Mahnung vom 30.08.2026 als PDF laden' }));
    expect(handlung({ name: 'Zahlungserinnerung vom 20.08.2026 als PDF laden' })).toBeInTheDocument();
    await userEvent.click(zeile);
    await waitFor(() => expect(teilen).toHaveBeenCalled());
    expect((mahnungPdf.mock.calls[0] as unknown[])[0]).toBe(inhalt);
    // Mit den Firmendaten von damals (24.10.2026).
    expect(mahnFirma.mock.calls[mahnFirma.mock.calls.length - 1]?.[0]).toMatchObject({ bankName: 'Alte Bank' });
    expect(teilen.mock.calls[0]).toEqual([expect.any(Blob), 'Mahnung.pdf']);
    // Erneut laden mahnt nicht noch einmal.
    expect(mahnung).not.toHaveBeenCalled();
  });

  it('nennt bei jeder Mahnung, wer gemahnt hat — ältere ohne Person bleiben wie bisher (24.10.2026)', async () => {
    const inhalt = { titel: 'Mahnung', stufe: 2, rechnung: { nummer: 'RE-2026-0009' }, offen: 1210 };
    gespeicherteMahnungen.mockImplementation(async () => [
      { id: 'm1', invoiceId: 'r1', stufe: 1, datum: '2026-08-20', frist: '2026-08-27', spesen: 0,
        inhalt: { ...inhalt, titel: 'Zahlungserinnerung', stufe: 1 } },
      { id: 'm2', invoiceId: 'r1', stufe: 2, datum: '2026-08-30', frist: '2026-09-06', spesen: 10, inhalt,
        gemahntVon: 'u-buch', gemahntVonName: 'Bettina Buch' },
    ]);
    rechnungen = [{ ...UEBERFAELLIG, mahnstufe: 2, gemahntAm: '2026-08-30', mahnfrist: '2026-09-06' }];
    await menue();
    const neu = await waitFor(() => handlung({ name: 'Mahnung vom 30.08.2026 als PDF laden' }));
    expect(neu).toHaveTextContent('Frist bis 06.09.2026 · gemahnt von Bettina Buch');
    const alt = handlung({ name: 'Zahlungserinnerung vom 20.08.2026 als PDF laden' });
    expect(alt).toHaveTextContent('Frist bis 27.08.2026');
    expect(alt).not.toHaveTextContent('gemahnt von');
  });

  // Gefragt wird seit Paket 24 auch ohne Mahnstufe: eine zurückgenommene Mahnung steht nur in dieser Liste (G-7).
  it('Gegenprobe: eine nie gemahnte Rechnung zeigt keine Mahnungen', async () => {
    rechnungen = [UEBERFAELLIG];
    await menue();
    expect(await waitFor(() => handlung({ name: /erzeugen/ }))).toBeInTheDocument();
    await waitFor(() => expect(gespeicherteMahnungen).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region', { name: 'Mahnungen' })).not.toBeInTheDocument();
  });

  it('zeigt die Mahnung einer bezahlten Rechnung als Geschichte — ohne Frist, ohne Warnfarbe', async () => {
    // Prüflauf 24.09.2026, F14.
    rechnungen = [
      {
        ...UEBERFAELLIG, paymentStatus: 'Bezahlt', mahnstufe: 2, gemahntAm: '2026-08-30',
        mahnfrist: '2026-09-06',
      },
    ];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    const zeile = await screen.findByText(/Mahnung am 30\.08\.2026/);
    expect(zeile).not.toHaveClass('text-warning');
    expect(screen.queryByText(/Frist 06\.09\.2026/)).not.toBeInTheDocument();
  });
});

/**
 * DAS LÖSCHEN EINER RECHNUNG GIBT ES NICHT MEHR.
 *
 * Es stand im Zeilenmenü einer stornierten Rechnung, direkt unter „Storno
 * aufheben", und zwar OHNE Rückfrage — ein Fehlgriff im Menü, und der Beleg
 * war weg. Elf andere Löschwege der App fragen nach; ausgerechnet der für das
 * Finanzamt tat es nicht.
 *
 * Ersatzlos gestrichen statt mit einer Rückfrage versehen: § 132 BAO verlangt
 * sieben Jahre Aufbewahrung, und die gezogene Nummer hinterliesse eine Lücke
 * im Kreis, die der Buchhaltungs-Export danach zu Recht meldet — ohne dass
 * noch jemand wüsste, warum. Die Rules sagen dasselbe.
 */
describe('Eine stornierte Rechnung', () => {
  const STORNIERT = {
    id: 'rs',
    companyId: 'perl',
    invoiceNumber: 'RE-2026-0011',
    projectNumber: '2026-001',
    customerName: 'Familie Huber',
    invoiceDate: '2026-08-01',
    dueDate: '2026-08-15',
    totalNetto: 1000,
    totalVat: 200,
    totalBrutto: 1200,
    vatRate: 0.2,
    paymentStatus: 'Storniert',
    cancellationNote: 'Falsche Baustelle verrechnet',
  } as unknown as Invoice & { id: string };

  async function menueStorno() {
    rechnungen = [STORNIERT];
    // Ein Storno ohne Guthaben ist erledigt — er steht unter „Erledigt“.
    zeige('/invoices?ansicht=erledigt');
    await screen.findByText(/RE-2026-0011/);
    await rechnungOeffnen('RE-2026-0011');
  }

  it('bietet kein Löschen an', async () => {
    await menueStorno();
    expect(screen.queryByRole('button', { name: /löschen/i })).not.toBeInTheDocument();
  });

  it('lässt sich am Tag des Stornos wieder aufheben — nach Rückfrage', async () => {
    // Der Storno ist die Korrektur, nicht das Löschen — und ein Fehlgriff
    // lässt sich am selben Tag zurücknehmen. Die Uhr steht auf 01.09. 09:00.
    STORNIERT.cancelledAt = new Date(2026, 8, 1, 8, 0).getTime();
    await menueStorno();
    await userEvent.click(await waitFor(() => handlung({ name: 'Storno aufheben' })));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/nur heute, am Tag des Stornos/);
  });

  it('ab dem Folgetag nicht mehr — dann steht er in der Buchhaltung (Launch-Check, K9)', async () => {
    STORNIERT.cancelledAt = new Date(2026, 7, 31, 16, 0).getTime();
    await menueStorno();
    await waitFor(() => handlung({ name: /Zahlung erfassen/ }));
    expect(screen.queryByRole('button', { name: 'Storno aufheben' })).not.toBeInTheDocument();
  });
});

/**
 * DIE UID DES KUNDEN AUF EINER GANZ GEWÖHNLICHEN RECHNUNG.
 *
 * GEFUNDEN BEI EINER DURCHSICHT: Die App lud die UID aus dem Kundenstamm,
 * zeigte sie im Formular — und warf sie beim Speichern weg, sobald der
 * Reverse-Charge-Haken aus war (`customerVatId: reverseCharge ? … : ''`).
 *
 * Über 10.000 € brutto an ein Unternehmen ist sie Pflichtangabe nach
 * § 11 Abs 1 Z 2 UStG. Fehlt sie, trifft es nicht den Aussteller, sondern den
 * KUNDEN: ihm steht der Vorsteuerabzug erst zu, wenn sämtliche Merkmale
 * vorliegen. Bei 12.000 € sind das rund 2.000 €, die bei ihm hängenbleiben,
 * bis jemand berichtigt.
 */
describe('Die UID des Kunden ohne Reverse Charge', () => {
  it('wandert in die Rechnung, auch wenn der Haken aus ist', async () => {
    kunden = [{ name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();

    // Kein Haken — eine ganz gewöhnliche Rechnung mit 20 % Umsatzsteuer.
    expect(screen.getByRole('switch', { name: /Bauleistung/ })).not.toBeChecked();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({
      reverseCharge: false,
      customerVatId: 'ATU55556666',
    });
  });

  it('steht als Feld da, ohne dass jemand etwas anhaken muss', async () => {
    // Vorher tauchte es erst unter dem Reverse-Charge-Haken auf — also genau
    // dort, wo es bei einer gewöhnlichen Rechnung niemand sucht.
    kunden = [{ name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();
    expect(screen.getByLabelText(/UID-Nummer des Kunden/)).toHaveValue('ATU55556666');
  });

  it('sagt bei kleinen Beträgen, dass das Feld leer bleiben darf', async () => {
    /*
      Acht Stunden Facharbeit sind weit unter der Grenze. Eine Pflichtmeldung
      an dieser Stelle wäre Lärm — und Lärm nimmt der einen Meldung die
      Wirkung, auf die es ankommt.
    */
    await bisZurVorschau();
    expect(screen.getByText(/Bei Privatkunden bleibt das Feld leer/)).toBeInTheDocument();
    expect(screen.queryByText(/§ 11 Abs 1 Z 2 UStG/)).not.toBeInTheDocument();
  });
});

/**
 * Testbericht 30.09.2026, M10 — eine in der Rechnung korrigierte UID auf
 * Wunsch in den Kunden übernehmen; eine falsche hält die Rechnung auf.
 */
describe('Die korrigierte UID', () => {
  beforeEach(() => vi.mocked(updateCustomer).mockClear());

  it('lässt sich beim Kunden speichern — auf Wunsch', async () => {
    kunden = [{ id: 'k9', name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();
    const feld = screen.getByLabelText(/UID-Nummer des Kunden/);
    await userEvent.clear(feld);
    await userEvent.type(feld, 'atu 5555 7777');
    // Runde 3, M11: die Frage steht da und ist mit „ja“ vorbelegt.
    expect(screen.getByRole('switch', { name: /UID auch beim Kunden speichern\? \(dort steht ATU55556666\)/ })).toBeChecked();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ customerVatId: 'ATU55557777' });
    expect(vi.mocked(updateCustomer).mock.calls[0].slice(1)).toEqual([
      'k9', { vatId: 'ATU55557777', kundenart: 'unternehmen' },
    ]);
  });

  it('Gegenprobe: ohne Haken bleibt der Kunde, wie er ist', async () => {
    kunden = [{ id: 'k9', name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();
    const feld = screen.getByLabelText(/UID-Nummer des Kunden/);
    await userEvent.clear(feld);
    await userEvent.type(feld, 'ATU55557777');
    await userEvent.click(screen.getByRole('switch', { name: /UID auch beim Kunden speichern\?/ }));
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(updateCustomer).not.toHaveBeenCalled();
  });

  it('Gegenprobe: dieselbe UID bietet nichts an', async () => {
    kunden = [{ id: 'k9', name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();
    expect(screen.queryByRole('switch', { name: /UID auch beim Kunden speichern/ })).toBeNull();
  });

  it('eine UID in falscher Form sperrt das Erstellen', async () => {
    await bisZurVorschau();
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU123');
    expect(handlung({ name: /Rechnung erstellen/ })).toBeDisabled();
  });
});

/*
  RUNDE 3, M9 UND M10: Rechnung nur an einen vollständigen Empfänger — mit
  PLZ und Ort, ohne „Adresse prüfen“, mit Kundenart. Dieselben Regeln prüft
  die Datenbank (tests/supabase/rechnungEmpfaenger.test.ts).
*/
describe('Der Empfänger der Rechnung', () => {
  const knopf = () => handlung({ name: /Rechnung erstellen/ });

  it('„Adresse prüfen“ sperrt — mit dem Weg in die Kundenakte', async () => {
    kunden = [{ id: 'k5', name: 'Familie Huber', address: 'Alois-Köberl-Gasse 11', adressePruefen: true }];
    await bisZurVorschau();
    expect(screen.getByText(/als „Adresse prüfen“ markiert/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zur Kundenakte' })).toHaveAttribute('href', '/customers/k5');
    expect(knopf()).toBeDisabled();
  });

  it('ohne PLZ und Ort keine Rechnung', async () => {
    kunden = [{ id: 'k5', name: 'Familie Huber', address: 'Alois-Köberl-Gasse 11', plz: '', ort: '' }];
    await bisZurVorschau();
    expect(screen.getByText(/fehlen PLZ und Ort/)).toBeInTheDocument();
    expect(knopf()).toBeDisabled();
  });

  it('ohne Kundenart keine Rechnung — eine UID auf der Rechnung genügt', async () => {
    kunden = [{ id: 'k5', name: 'Familie Huber', kundenart: null }];
    await bisZurVorschau();
    expect(screen.getByText(/keine Kundenart hinterlegt/)).toBeInTheDocument();
    expect(knopf()).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU55556666');
    expect(screen.queryByText(/keine Kundenart hinterlegt/)).toBeNull();
  });

  it('ohne Kunden im Stamm: die Anschrift der Baustelle braucht PLZ und Ort', async () => {
    kunden = [];
    PROJEKT.address = 'Bergweg 3';
    try {
      await bisZurVorschau();
      expect(screen.getByText(/Rechnungsanschrift hat keine PLZ und keinen Ort/)).toBeInTheDocument();
      expect(knopf()).toBeDisabled();
    } finally {
      PROJEKT.address = 'Bergweg 3, 2700 Wiener Neustadt';
    }
  });

  it('Gegenprobe: vollständig, und es geht wie immer', async () => {
    kunden = [{ id: 'k5', name: 'Familie Huber', address: 'Bergweg 3, 2700 Wiener Neustadt' }];
    await bisZurVorschau();
    expect(screen.queryByText(/PLZ und Ort|Adresse prüfen|Kundenart/)).toBeNull();
    expect(knopf()).toBeEnabled();
  });
});

/* Runde 3, M8: § 14 UGB — Firmenbuchnummer und -gericht. */
describe('Firmenbuch in der Rechnungsmaske', () => {
  it('warnt bei einer GmbH ohne Firmenbuchgericht, sperrt aber nicht', async () => {
    const vorher = { ...authWert.company };
    Object.assign(authWert.company, { name: 'Perl Installationen GmbH', companyRegister: 'FN 123456a', firmenbuchgericht: '' });
    try {
      await bisZurVorschau();
      expect(screen.getByText(/In den Firmendaten fehlt Firmenbuchgericht/)).toBeInTheDocument();
      expect(handlung({ name: /Rechnung erstellen/ })).toBeEnabled();
    } finally {
      Object.assign(authWert.company, vorher);
    }
  });

  it('Gegenprobe: mit beidem keine Warnung, ohne Rechtsform auch nicht', async () => {
    const vorher = { ...authWert.company };
    Object.assign(authWert.company, { name: 'Perl Installationen GmbH', companyRegister: 'FN 123456a', firmenbuchgericht: 'Landesgericht Wiener Neustadt' });
    try {
      await bisZurVorschau();
      expect(screen.queryByText(/In den Firmendaten fehlt Firmenbuch/)).toBeNull();
    } finally {
      Object.assign(authWert.company, vorher);
    }
  });
});

describe('Über der 10.000-Euro-Grenze', () => {
  /**
   * 20 Tage à 8 Stunden Facharbeit: 160 h × 65 € = 10.400 € netto, mit 20 %
   * Umsatzsteuer 12.480 € brutto. Damit ist die Empfänger-UID Pflichtangabe.
   */
  const GROSSAUFTRAG = Array.from({ length: 20 }, (_, i) => ({
    ...ZEIT,
    id: `z-gross-${i}`,
    date: `2026-08-${String(i + 1).padStart(2, '0')}`,
  }));

  it('meldet die fehlende UID mit Bestimmung und Folge', async () => {
    zeiten = GROSSAUFTRAG;
    await bisZurVorschau();

    const meldung = await screen.findByRole('alert');
    expect(meldung.textContent).toContain('§ 11 Abs 1 Z 2 UStG');
    expect(meldung.textContent).toContain('Vorsteuerabzug');
  });

  it('schweigt, sobald die UID aus dem Kundenstamm dasteht', async () => {
    zeiten = GROSSAUFTRAG;
    kunden = [{ name: 'Familie Huber', vatId: 'ATU55556666' }];
    await bisZurVorschau();

    expect(screen.queryByText(/§ 11 Abs 1 Z 2 UStG/)).not.toBeInTheDocument();
  });

  it('sperrt die Rechnung NICHT — die App weiß nicht, wer Unternehmer ist', async () => {
    /*
      Eine Rechnung über 12.000 € an eine Privatperson ist vollkommen in
      Ordnung und braucht keine Empfänger-UID. Ob der Empfänger Unternehmer
      ist, steht in keinem Datenfeld. Deshalb wird gewarnt und nicht gesperrt
      — anders als bei Reverse Charge, wo die UID den Übergang der
      Steuerschuld belegt und ohne sie gar nichts geht.
    */
    zeiten = GROSSAUFTRAG;
    await bisZurVorschau();
    expect(handlung({ name: /Rechnung erstellen/ })).toBeEnabled();
  });
});

/**
 * Der Mahnlauf.
 *
 * Das Mahnen gab es schon — als Menüpunkt an der einzelnen Rechnung. Die
 * Stufen stimmten, die Belege stimmten, nur kam niemand dorthin: wer wissen
 * wollte, was zu mahnen ist, filterte auf „Überfällig", ging die Liste durch,
 * öffnete an jeder Zeile das Menü und prüfte im Kopf, ob die dritte Mahnung
 * schon draussen war.
 *
 * Genau daran bleibt Mahnwesen in kleinen Betrieben liegen — nicht am
 * Schreiben, sondern am Zusammenstellen, das sich immer verschieben lässt.
 */
describe('Der Mahnlauf', () => {
  beforeEach(kartenAufgeklappt);
  /*
    GESETZT WIRD `offene`, NICHT `rechnungen` — und das ist der Punkt der
    Änderung vom 08.09.2026. Der Lauf rechnete vorher über die geladene
    Arbeitsliste, und die schneidet nach Anlagedatum ab: damit sah er
    ausgerechnet die Forderungen NICHT, die am längsten offen sind.
  */
  const offen = (
    id: string,
    p: Partial<Invoice> = {},
  ): Invoice & { id: string } =>
    ({
      id,
      invoiceNumber: `RE-2026-${id}`,
      projectNumber: '2026-042',
      customerName: `Kunde ${id}`,
      invoiceDate: '2026-07-01',
      dueDate: '2026-08-01',
      totalNetto: 1000,
      totalVat: 200,
      totalBrutto: 1200,
      vatRate: 0.2,
      paymentStatus: 'Offen',
      ...p,
    }) as unknown as Invoice & { id: string };

  it('steht gar nicht da, wenn nichts offen ist', async () => {
    // Eine dauerhaft sichtbare leere Mahnliste wäre ein Vorwurf ohne Anlass.
    // Die bezahlte Rechnung steht in der Arbeitsliste, nicht bei den offenen.
    rechnungen = [offen('0001', { paymentStatus: 'Bezahlt' })];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    await screen.findByText(/RE-2026-0001/);
    expect(screen.queryByText(/^Zu mahnen/)).not.toBeInTheDocument();
  });

  it('zählt zusammen, was zu mahnen ist, und nennt die Summe', async () => {
    offene = [offen('0001'), offen('0002', { totalBrutto: 300 })];
    zeige();

    const karte = (await screen.findByRole('heading', { name: /^Zu mahnen \(2\)/ })).closest('section')!;
    // Trennzeichen raus: de-AT setzt hier je nach Umgebung Punkt oder ein
    // geschütztes Leerzeichen, und darum geht es hier nicht.
    expect(karte.textContent?.replace(/[\s\u00A0.]/g, '')).toContain('1500,00');
  });

  /*
    DIE REIHENFOLGE IST DIE AUSSAGE, und sie ist nicht die der Rechnungsliste
    darunter: eine Forderung vor der letzten Mahnung ist dringender als eine,
    die gerade erst die Frist überschritten hat.
  */
  it('stellt die weit fortgeschrittene Forderung nach oben', async () => {
    offene = [
      offen('0001', { dueDate: '2026-01-01' }),
      offen('0002', { mahnstufe: 2, dueDate: '2026-08-28' }),
    ];
    zeige();

    const karte = (await screen.findByText(/^Zu mahnen/)).closest('section')!;
    const zeilen = within(karte).getAllByText(/RE-2026-000/);
    expect(zeilen[0].textContent).toContain('RE-2026-0002');
  });

  it('mahnt aus der Liste heraus — mit der richtigen Stufe', async () => {
    offene = [offen('0001', { mahnstufe: 1 })];
    zeige();

    const karte = (await screen.findByText(/^Zu mahnen/)).closest('section')!;
    await userEvent.click(handlung({ name: 'Mahnen' }, karte));
    // Der bestehende Dialog, mit der zweiten Stufe im Titel.
    expect(await screen.findByText(/Mahnung — Kunde 0001/)).toBeInTheDocument();
  });

  /*
    NACH DER DRITTEN MAHNUNG HÖRT DIE APP AUF. Fielen diese Rechnungen
    stillschweigend aus dem Lauf, wären ausgerechnet die ältesten Forderungen
    die unsichtbarsten.
  */
  it('nennt die ausgereizten Forderungen, statt sie zu verschlucken', async () => {
    offene = [offen('0001', { mahnstufe: 3 })];
    zeige();

    expect(await screen.findByText(/braucht eine Entscheidung/)).toBeInTheDocument();
    expect(screen.getByText(/RE-2026-0001 \(Kunde 0001\)/)).toBeInTheDocument();
  });

  it('führt eine bezahlte dritte Mahnung nicht als offene Entscheidung', async () => {
    /*
      Seit der Lauf über `listUnpaidInvoices` geht, kann eine bezahlte
      Rechnung ihn gar nicht mehr erreichen — die Abfrage filtert sie am
      Server weg. Der Test prüft jetzt genau das: sie steht in der
      Arbeitsliste und trotzdem nirgends unter „braucht eine Entscheidung".
      Dass `mahnlauf()` sie auch für sich genommen aussortiert, hält der
      Rechen-Test in `tests/unit/mahnlauf.test.ts` fest.
    */
    rechnungen = [offen('0001', { mahnstufe: 3, paymentStatus: 'Bezahlt' })];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    await screen.findByText(/RE-2026-0001/);
    expect(screen.queryByText(/braucht eine Entscheidung/)).not.toBeInTheDocument();
  });

  /*
    DER FALL, DER VORHER DURCHFIEL. Eine Forderung von vor zwei Jahren steht
    längst nicht mehr in den fünfzig jüngsten Rechnungen — und war damit im
    Mahnlauf unsichtbar. Ausgerechnet die älteste.
  */
  it('sieht eine alte Forderung, die in der Arbeitsliste gar nicht mehr steht', async () => {
    rechnungen = [];
    offene = [offen('0001', { dueDate: '2024-03-01' })];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu mahnen \(1\)/ })).toBeInTheDocument();
  });

  /*
    AM STAND, DER GILT (11.10.2026). Die offenen Forderungen wurden einmal
    beim Öffnen geladen: nach einer Zahlungserinnerung stand die Rechnung im
    Mahnlauf weiter mit „Mahnen“, ein zweiter Klick hielt dieselbe Stufe noch
    einmal fest (am lokalen Stack nachgestellt). Gegenprobe je Fall: gegen
    den Stand davor rot.
  */
  async function ausDemLaufMahnen() {
    const karte = (await screen.findByRole('heading', { name: /^Zu mahnen \(1\)/ })).closest('section')!;
    await userEvent.click(handlung({ name: 'Mahnen' }, karte));
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
  }

  it('nach dem Mahnen steht die Rechnung nicht mehr zum Mahnen da', async () => {
    offene = [offen('0001')];
    // Was die Datenbank nach dem Festhalten liefert: Stufe 1, die Frist läuft.
    mahnung.mockImplementation(async () => {
      offene = [offen('0001', { mahnstufe: 1, gemahntAm: '2026-09-01', mahnfrist: '2026-09-15' })];
      return 'm1';
    });
    zeige();
    await ausDemLaufMahnen();
    await waitFor(() => expect(mahnung).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mahnen' })).not.toBeInTheDocument());
  });

  it('eine Änderung auf einem anderen Gerät nimmt die Rechnung aus dem Mahnlauf', async () => {
    offene = [offen('0001')];
    zeige();
    await screen.findByRole('heading', { name: /^Zu mahnen \(1\)/ });
    // Am Büro-PC wurde die Zahlung erfasst; die Live-Verbindung meldet es.
    offene = [];
    await act(async () => { liveGeaendert?.(); });
    await waitFor(() => expect(screen.queryByText(/^Zu mahnen/)).not.toBeInTheDocument());
  });

  it('fasst viele Meldungen zusammen: eine Nachladung, dazu eine danach', async () => {
    // Beim Öffnen stellt die Seite überfällige Rechnungen selbst um — jede Umstellung ist eine Meldung.
    offene = [offen('0001')];
    zeige();
    await screen.findByRole('heading', { name: /^Zu mahnen \(1\)/ });
    const vorher = listUnpaidInvoices.mock.calls.length;
    let freigeben: () => void = () => undefined;
    listUnpaidInvoices.mockImplementationOnce(() => new Promise((fertig) => { freigeben = () => fertig(offene); }));
    await act(async () => { for (let i = 0; i < 5; i += 1) liveGeaendert?.(); });
    expect(listUnpaidInvoices.mock.calls.length - vorher).toBe(1);
    await act(async () => { freigeben(); });
    await waitFor(() => expect(listUnpaidInvoices.mock.calls.length - vorher).toBe(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(listUnpaidInvoices.mock.calls.length - vorher).toBe(2);
  });

  it('mahnt eine inzwischen bezahlte Rechnung nicht — es entsteht kein Beleg', async () => {
    offene = [offen('0001')];
    frisch = { '0001': offen('0001', { paymentStatus: 'Bezahlt', bezahltBetrag: 1200 }) };
    zeige();
    await screen.findByRole('heading', { name: /^Zu mahnen \(1\)/ });
    offene = [];
    await ausDemLaufMahnen();
    expect(
      await screen.findByText('Die Rechnung hat sich inzwischen geändert: Die Rechnung ist bezahlt. Es wurde keine Mahnung erzeugt.'),
    ).toBeInTheDocument();
    expect(mahnungPdf).not.toHaveBeenCalled();
    expect(mahnung).not.toHaveBeenCalled();
    // Und der Mahnlauf hat den Stand nachgeholt.
    await waitFor(() => expect(screen.queryByText(/^Zu mahnen/)).not.toBeInTheDocument());
  });

  it('nach einer Teilzahlung steht der richtige Rest auf dem Beleg', async () => {
    offene = [offen('0001')];
    frisch = { '0001': offen('0001', { paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 }) };
    zeige();
    await ausDemLaufMahnen();
    await waitFor(() => expect(mahnung).toHaveBeenCalledTimes(1));
    // Gerechnet wird aus der frisch gelesenen Rechnung (der Inhalt ist hier ein Doppelgänger).
    const { inhalt } = mahnung.mock.calls[0][1] as { inhalt: { invoice: Invoice } };
    expect(inhalt.invoice).toMatchObject({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 });
  });
});

/**
 * Nicht verrechnete Leistung.
 *
 * DIE LETZTE OFFENE STELLE IM KREIS. Die Rechnung merkt sich seit jeher,
 * welche Scheine sie verbraucht hat — gelesen wurde das nur, um beim
 * Zusammenstellen nichts doppelt zu verrechnen. Die Umkehrung fehlte, und sie
 * ist die betrieblich wichtigere: das ist kein Buchhaltungsfehler, den man
 * später sieht, sondern Geld, das nie eingefordert wird.
 */
describe('Zu verrechnen', () => {
  beforeEach(kartenAufgeklappt);
  const schein = (
    id: string,
    datum: string,
    p: Partial<WorkSheet> = {},
  ): WorkSheet & { id: string } =>
    ({
      id,
      companyId: 'perl',
      projectNumber: '2026-042',
      customerName: 'Baumeister Gruber',
      datum,
      status: 'Unterschrieben',
      abrechnung: 'Regie',
      zeiten: [],
      material: [],
      erstelltVonUid: 'm1',
      erstelltVonName: 'Max',
      ...p,
    }) as WorkSheet & { id: string };

  it('meldet einen alten Schein ohne Rechnung', async () => {
    // „Heute" steht in dieser Datei auf dem 01.09.2026.
    alleScheine = [schein('s1', '2026-06-01')];
    zeige();

    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText(/92 Tage/)).toBeInTheDocument();
  });

  /*
    TESTBERICHT RUNDE 6, M2 — die Startseite zählt seit dem 25.10. ALLES
    Nicht-Verrechnete und führt hierher; hier standen nur die über vier
    Wochen, der vierte Schein war von nirgends zu sehen. Jetzt steht hier
    dieselbe Menge. Gemahnt wird weiter erst ab vier Wochen: nur diese Zeile
    trägt den Achtung-Zustand, ein Schein von vorgestern steht ruhig da.
  */
  it('zeigt auch frische Leistung — ruhig, ohne Achtung-Zustand (M2)', async () => {
    alleScheine = [schein('s1', '2026-08-30')];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText('alle jünger als 4 Wochen')).toBeInTheDocument();
    expect(screen.getByText('2 Tage')).not.toHaveClass('stand');
  });

  it('zählt alles und markiert, was über vier Wochen alt ist (M2)', async () => {
    // Zwei Baustellen: seit A2 (12.11.2026) steht eine Baustelle einmal da.
    alleScheine = [schein('s1', '2026-08-30'), schein('s2', '2026-07-15', { projectNumber: '2026-043', customerName: 'Familie Huber' })];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(2\)/ })).toBeInTheDocument();
    expect(screen.getByText('davon 1 über 4 Wochen')).toBeInTheDocument();
    expect(screen.getByText('48 Tage')).toHaveClass('stand-warn');
    expect(screen.getByText('2 Tage')).not.toHaveClass('stand');
  });

  it('schweigt, sobald eine Rechnung den Schein trägt', async () => {
    alleScheine = [schein('s1', '2026-06-01')];
    rechnungen = [
      {
        id: 'r1',
        invoiceNumber: 'RE-2026-0001',
        projectNumber: '2026-042',
        customerName: 'Baumeister Gruber',
        totalBrutto: 1200,
        paymentStatus: 'Bezahlt',
        linkedWorkSheets: ['s1'],
      } as unknown as Invoice & { id: string },
    ];
    zeige();
    await waitFor(() => expect(scheineUnverrechnet).toHaveBeenCalled());
    expect(screen.queryByText(/^Zu verrechnen/)).not.toBeInTheDocument();
  });

  /*
    PRÜFLAUF 25.09.2026, P2-03. Die Rechnung mit dem Schein ist älter als die
    fünfzig jüngsten und längst bezahlt — sie steht weder in der Liste noch
    in den offenen Forderungen. Bisher stand der Schein deshalb als „nicht
    verrechnet" da; die Abdeckung aller Rechnungen weiss es besser.
  */
  it('schweigt auch, wenn die Rechnung mit dem Schein alt und bezahlt ist', async () => {
    alleScheine = [schein('s1', '2026-06-01')];
    rechnungen = [];
    offene = [];
    aufRechnung = ['s1'];
    zeige();
    await waitFor(() => expect(scheineUnverrechnet).toHaveBeenCalled());
    expect(screen.queryByText(/^Zu verrechnen/)).not.toBeInTheDocument();
  });

  it('sagt es, wenn die Abdeckung nicht geladen werden konnte, statt falsch zu melden', async () => {
    alleScheine = [schein('s1', '2026-06-01')];
    scheineUnverrechnet.mockRejectedValueOnce(new Error('kein Netz'));
    zeige();
    expect(await screen.findByText(/schon verrechnet sind, konnte nicht geladen werden/)).toBeInTheDocument();
    expect(screen.queryByText(/^Zu verrechnen/)).not.toBeInTheDocument();
  });

  /*
    DER KERN, und er ist leicht zu übersehen: wer eine Rechnung STORNIERT,
    nimmt die Forderung zurück — die Leistung steht dann wieder offen.
    Zählte der Storno als Verrechnung, verschwände genau die Arbeit aus der
    Liste, die am ehesten vergessen wird.
  */
  it('holt den Schein einer stornierten Rechnung zurück', async () => {
    alleScheine = [schein('s1', '2026-06-01')];
    rechnungen = [
      {
        id: 'r1',
        invoiceNumber: 'RE-2026-0001',
        projectNumber: '2026-042',
        customerName: 'Baumeister Gruber',
        totalBrutto: 1200,
        paymentStatus: 'Storniert',
        linkedWorkSheets: ['s1'],
      } as unknown as Invoice & { id: string },
    ];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
  });

  it('führt Entwürfe gar nicht — sie sind noch keine Leistung', async () => {
    alleScheine = [schein('s1', '2026-06-01', { status: 'Entwurf' })];
    zeige();
    await waitFor(() => expect(scheineUnverrechnet).toHaveBeenCalled());
    expect(screen.queryByText(/^Zu verrechnen/)).not.toBeInTheDocument();
  });

  it('wählt die Baustelle aus, statt sie abtippen zu lassen', async () => {
    // Von Hand abzutippen war genau die Reibung, die dazu führt, dass es
    // liegen bleibt.
    alleScheine = [schein('s1', '2026-06-01')];
    zeige();
    await screen.findByText(/^Zu verrechnen/);

    await userEvent.click(handlung({ name: 'Baustelle wählen' }));
    const auswahl = await screen.findByRole<HTMLSelectElement>('combobox', { name: /Baustelle/ });
    expect(auswahl.value).toBe('2026-042');
  });

  /*
    L22 (Messung gegen den gewachsenen Bestand): die Datenbank fasst je
    Baustelle zusammen — der älteste Schein vertritt sie, `anzahl` zählt.
    Gegenprobe: zählt die Zeile die mitgelieferten Scheine statt `anzahl`,
    steht „Schein vom 01.06.2026“ da.
  */
  it('L22: zählt die Scheine einer Baustelle aus der Datenbank, nicht die mitgelieferten Vertreter', async () => {
    scheineUnverrechnet.mockImplementationOnce(async () => [
      { id: 's1', projectNumber: '2026-042', customerName: 'Baumeister Gruber', datum: '2026-06-01', abrechnung: 'Regie', anzahl: 3 },
    ] as never);
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText(/3 Scheine seit 01\.06\.2026/)).toBeInTheDocument();
  });
});

/**
 * Ausgegebenes Material ohne Schein (23.10.2026).
 *
 * Material kam nur über Scheine auf die Rechnung. Was das Lager für die
 * Baustelle ausgegeben hat und auf keinem Schein steht, schlägt die Vorschau
 * jetzt vor — übernommen wird nur auf Klick.
 */
describe('Ausgegebenes Material ohne Schein', () => {
  const ausgabe = (menge: number, teil: Partial<import('@/features/invoices/ausgegebenesMaterial').Ausgabe> = {}) => ({
    art: 'anforderung' as const, belegId: `a${menge}`, datum: '2026-08-21', materialId: 'k1',
    name: 'Eckventil 1/2 Zoll', einheit: 'Stk', menge, ...teil,
  });

  it('schlägt Ausgegebenes vor, abzüglich der Scheine, und übernimmt es zum Katalogpreis', async () => {
    scheine = [SCHEIN];
    katalog = KATALOG;
    ausgabenListe = [ausgabe(5), ausgabe(4, { art: 'ruestliste', belegId: 'r1' }), ausgabe(-1, { art: 'retoure', belegId: 'x' })];
    await bisZurVorschau();
    expect(ausgabenAbfrage).toHaveBeenCalledWith('2026-042');
    expect(screen.getByText('Ausgegeben, nicht auf einem Schein')).toBeInTheDocument();
    // 9 ausgegeben − 1 zurück − 2 auf dem Schein = 6.
    expect(screen.getByText(/ausgegeben 9\s?Stk, zurück 1, auf Scheinen 2\s· € 8,50 je Stk/)).toBeInTheDocument();
    expect(screen.getByText('6 Stk')).toBeInTheDocument();

    await userEvent.click(handlung({ name: 'Übernehmen' }));
    expect(screen.getByText('übernommen')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Übernehmen' })).toBeNull();

    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const pos = (lege.mock.calls[0][0].positions as Array<{ label: string; qty: number; unitPrice: number; materialId?: string }>)
      .filter((p) => p.label === 'Eckventil 1/2 Zoll');
    // Die Zeile vom Schein und die übernommene — getrennt, wie sie entstanden sind.
    expect(pos.map((p) => [p.qty, p.unitPrice, p.materialId ?? null])).toEqual([[2, 8.5, null], [6, 8.5, 'k1']]);
  });

  it('nimmt die Tage der Ausgaben in den Leistungszeitraum', async () => {
    ausgabenListe = [ausgabe(1, { datum: '2026-08-25' })];
    await bisZurVorschau();
    expect(screen.getByLabelText('Leistung von')).toHaveValue('2026-08-20');
    expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-08-25');
  });

  it('stellt auch ohne Stunden und Scheine eine Vorschau, wenn nur Material ausgegeben wurde', async () => {
    zeiten = [];
    katalog = KATALOG;
    ausgabenListe = [ausgabe(3)];
    await bisZurVorschau();
    expect(screen.getByText(/Ohne Positionen gibt es keine Rechnung/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Übernehmen' }));
    expect(screen.queryByText(/Ohne Positionen gibt es keine Rechnung/)).toBeNull();
  });

  it('der Stichtag lässt spätere Ausgaben für die nächste Rechnung', async () => {
    ausgabenListe = [ausgabe(2, { datum: '2026-09-12' })];
    await bisZurVorschau();
    const bis = screen.getByLabelText('Leistung bis');
    expect(bis).toHaveValue('2026-09-12');
    fireEvent.change(bis, { target: { value: '2026-08-31' } });
    await userEvent.click(await waitFor(() => handlung({ name: 'Bis 31.08.2026 neu zusammenstellen' })));
    await waitFor(() => expect(screen.queryByText('Ausgegeben, nicht auf einem Schein')).toBeNull());
    expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-08-31');
  });

  it('sagt es, wenn die Ausgaben nicht kommen — die Rechnung entsteht trotzdem', async () => {
    ausgabenAbfrage.mockRejectedValueOnce(new Error('kein Netz'));
    await bisZurVorschau();
    expect(screen.getByText(/ausgegeben hat, konnte nicht geladen werden/)).toBeInTheDocument();
  });

  it('Gleichbleiben: bei Pauschale wird nichts vorgeschlagen, und ohne Ausgaben steht nichts da', async () => {
    await bisZurVorschau();
    expect(screen.queryByText('Ausgegeben, nicht auf einem Schein')).toBeNull();
    expect(screen.queryByText(/konnte nicht geladen werden/)).toBeNull();
    cleanup();
    ausgabenAbfrage.mockClear();
    PROJEKT.billingMode = 'Pauschal';
    ausgabenListe = [ausgabe(5)];
    await bisZurVorschau();
    // Seit M2 gefragt — die Pauschale verknüpft es —, aber nicht vorgeschlagen.
    expect(ausgabenAbfrage).toHaveBeenCalled();
    expect(screen.queryByText('Ausgegeben, nicht auf einem Schein')).toBeNull();
  });

  /*
    M2 (16.11.2026): VERRECHNET IST, WAS DIE RECHNUNG TRÄGT. Bis dahin galt
    alles bis zum Leistungsende als abgerechnet, und die Rechnung hielt
    nichts fest (`linkedOrders` war immer leer). Jetzt verknüpft sie jede
    Ausgabe ihrer Vorschau — übernommen oder nicht.
  */
  it('M2: die Rechnung verknüpft jede Ausgabe ihrer Vorschau — auch die nicht übernommene', async () => {
    scheine = [SCHEIN];
    katalog = KATALOG;
    ausgabenListe = [ausgabe(5), ausgabe(4, { art: 'ruestliste', belegId: 'r1' }), ausgabe(-1, { art: 'retoure', belegId: 'x' })];
    await bisZurVorschau();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const inv = lege.mock.calls[0][0] as Invoice;
    expect([...(inv.linkedOrders ?? [])].sort()).toEqual(['a5', 'x']);
    expect(inv.linkedRuestPositionen).toEqual(['r1']);
  });

  it('M2: mit Stichtag bleibt die spätere Ausgabe unverknüpft — sie kommt auf die nächste Rechnung', async () => {
    zeiten = [];
    katalog = KATALOG;
    ausgabenListe = [ausgabe(1, { datum: '2026-08-21' }), ausgabe(2, { belegId: 'spaet', datum: '2026-09-12' })];
    await bisZurVorschau();
    fireEvent.change(screen.getByLabelText('Leistung bis'), { target: { value: '2026-08-31' } });
    await userEvent.click(await waitFor(() => handlung({ name: 'Bis 31.08.2026 neu zusammenstellen' })));
    await userEvent.click(await waitFor(() => handlung({ name: 'Übernehmen' })));
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).linkedOrders).toEqual(['a1']);
  });

  /*
    M7: eine Retoure nach der Rechnung, die die Ware schon enthielt. Bisher
    fiel sie still aus der Vorschau — der Kunde bekam keine Gutschrift.
  */
  it('M7: Zurückgegebenes, das schon verrechnet war, steht als Hinweis auf eine Gutschrift da', async () => {
    katalog = KATALOG;
    ausgabenListe = [ausgabe(-2, { art: 'retoure', belegId: 'x' })];
    await bisZurVorschau();
    expect(screen.getByText(/Zurückgegeben, aber schon verrechnet/)).toBeInTheDocument();
    expect(screen.getByText('€ 17,00')).toBeInTheDocument();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    // Mit dem Anlegen verknüpft (M2) — gesagt wird es beim Zusammenstellen.
    expect((lege.mock.calls[0][0] as Invoice).linkedOrders).toEqual(['x']);
  });

  it('Gleichbleiben (M7): ohne Retoure über das Offene hinaus kein Gutschrift-Hinweis', async () => {
    katalog = KATALOG;
    ausgabenListe = [ausgabe(5), ausgabe(-1, { art: 'retoure', belegId: 'x' })];
    await bisZurVorschau();
    expect(screen.queryByText(/Zurückgegeben, aber schon verrechnet/)).toBeNull();
  });

  it('M2: die Pauschale verknüpft das Ausgegebene, ihre Teilrechnung nicht', async () => {
    PROJEKT.billingMode = 'Pauschal';
    authWert.company.rechnungsarten = true;
    angebote = [{
      id: 'q1', quoteNumber: 'AN-2026-0003', status: 'Angenommen', quoteDate: '2026-08-01',
      positions: [{ label: 'Heizkörper tauschen', qty: 1, unit: 'Pauschale', unitPrice: 200, netto: 200 }],
      discount: null, subtotalNetto: 200, totalNetto: 200, totalVat: 40, totalBrutto: 240,
    } as unknown as typeof angebote[number]];
    ausgabenListe = [ausgabe(5), ausgabe(4, { art: 'ruestliste', belegId: 'r1' })];
    await bisZurVorschau('schluss');
    expect(screen.queryByText('Ausgegeben, nicht auf einem Schein')).toBeNull();
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).linkedOrders).toEqual(['a5']);
    expect((lege.mock.calls[0][0] as Invoice).linkedRuestPositionen).toEqual(['r1']);
  });

  it('M2: die Teilrechnung auf eine Pauschale verknüpft nichts — sie ist ein Teilbetrag', async () => {
    PROJEKT.billingMode = 'Pauschal';
    authWert.company.rechnungsarten = true;
    ausgabenListe = [ausgabe(5), ausgabe(4, { art: 'ruestliste', belegId: 'r1' })];
    await bisZurVorschau('teil');
    const preis = screen.getByLabelText('Einzelpreis Position 1');
    await userEvent.clear(preis);
    await userEvent.type(preis, '500');
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).linkedOrders ?? []).toEqual([]);
    expect((lege.mock.calls[0][0] as Invoice).linkedRuestPositionen ?? []).toEqual([]);
  });
});

/**
 * Hinweise zum Material der Scheine (24.10.2026): ein Schein im schon
 * abgerechneten Zeitraum, und Entwürfe, deren Material abgezogen ist.
 */
describe('Hinweise zum Material der Scheine', () => {
  it('sagt es, wenn ein Schein im abgerechneten Zeitraum liegt und sein Material dort schon steht', async () => {
    scheine = [SCHEIN];
    katalog = KATALOG;
    derBaustelle = [{
      id: 'r5', invoiceNumber: 'RE-2026-0005', projectNumber: '2026-042', paymentStatus: 'Offen', art: 'einzel',
      invoiceDate: '2026-09-01', leistungBis: '2026-08-31',
      positions: [{ label: 'Eckventil 1/2 Zoll', qty: 2, unit: 'Stk', unitPrice: 8.5, netto: 17 }],
    } as unknown as Invoice & { id: string }];
    await bisZurVorschau();
    // U9: der Satz steht da, was die Rechnung schon trägt, kommt auf „Anzeigen“.
    const satz = screen.getByText(/Der Schein vom 22\.08\.2026 liegt im Zeitraum, den RE-2026-0005 schon abgerechnet hat\./);
    const zeile = satz.closest('.hinweiszeile') as HTMLElement;
    await userEvent.click(within(zeile).getByRole('button', { name: 'Anzeigen' }));
    expect(within(zeile).getByText(/RE-2026-0005 trägt bereits Eckventil 1\/2 Zoll/)).toBeVisible();
  });

  it('sagt es, wenn ein Entwurf Material trägt, das vom Ausgegebenen abgezogen ist', async () => {
    scheine = [SCHEIN, { ...SCHEIN, id: 's9', datum: '2026-08-23', status: 'Entwurf', material: [{ name: 'Eckventil 1/2 Zoll', menge: 3, einheit: 'Stk' }] }];
    katalog = KATALOG;
    ausgabenListe = [{ art: 'anforderung', belegId: 'a1', datum: '2026-08-21', materialId: 'k1', name: 'Eckventil 1/2 Zoll', einheit: 'Stk', menge: 6 }];
    await bisZurVorschau();
    // U9: der Satz steht da, was das für das Material heißt, kommt auf „Anzeigen“.
    const zeile = screen.getByText(/Der Schein vom 23\.08\.2026 ist noch Entwurf\./).closest('.hinweiszeile') as HTMLElement;
    await userEvent.click(within(zeile).getByRole('button', { name: 'Anzeigen' }));
    expect(within(zeile).getByText(/Sein Material \(Eckventil 1\/2 Zoll\) ist vom Ausgegebenen/)).toBeVisible();
    // 6 ausgegeben − 2 auf dem Schein − 3 auf dem Entwurf = 1.
    expect(screen.getByText(/ausgegeben 6\sStk, auf Scheinen 5/)).toBeInTheDocument();
  });

  it('Gleichbleiben: ohne früheren Zeitraum und ohne Entwürfe steht keiner der beiden Hinweise da', async () => {
    scheine = [SCHEIN];
    katalog = KATALOG;
    ausgabenListe = [{ art: 'anforderung', belegId: 'a1', datum: '2026-08-21', materialId: 'k1', name: 'Eckventil 1/2 Zoll', einheit: 'Stk', menge: 6 }];
    await bisZurVorschau();
    expect(screen.queryByText(/schon abgerechnet hat/)).toBeNull();
    expect(screen.queryByText(/ist noch Entwurf|sind noch Entwurf/)).toBeNull();
  });
});

/**
 * Unverrechnete Stunden der Regiebaustellen (23.10.2026).
 *
 * Eine Baustelle über Wochen hat nicht für jede Buchung einen Schein. Die
 * Rechnung nahm diese Stunden schon immer — aufgefallen sind sie nirgends,
 * wenn niemand eine Rechnung schrieb. Jetzt stehen sie neben den Scheinen.
 */
describe('Zu verrechnen — gebuchte Stunden', () => {
  beforeEach(kartenAufgeklappt);
  const ALT = { projectNumber: '2026-042', kunde: 'Familie Huber', minuten: 2550, aeltester: '2026-07-01', juengster: '2026-08-20' };

  it('meldet eine Regiebaustelle mit alten, nicht verrechneten Stunden', async () => {
    // „Heute“ steht in dieser Datei auf dem 01.09.2026.
    offeneStd = [ALT];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText('Familie Huber')).toBeInTheDocument();
    // V11: die Angaben setzt `Angaben` — höchstens ein Punkt je Zeile, die dritte beginnt eine neue.
    const angaben = screen.getByText('Familie Huber').closest('li')!.querySelector('.zeile-meta')!;
    expect(angaben).toHaveTextContent(/^Baustelle \S+ · 42:30 Std gebucht\s+seit 01\.07\.2026 Regie$/);
    expect(screen.getByText(/62 Tage/)).toBeInTheDocument();
  });

  // Runde 6, M2: wie bei den Scheinen alle — jüngere ohne Achtung-Zustand.
  it('zeigt auch Stunden, deren ältester Tag jünger als vier Wochen ist — ruhig (M2)', async () => {
    offeneStd = [{ ...ALT, aeltester: '2026-08-10' }];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText('22 Tage')).not.toHaveClass('stand');
    expect(screen.getByText('alle jünger als 4 Wochen')).toBeInTheDocument();
  });

  it('stellt Scheine und Stunden in eine Liste, älteste zuerst', async () => {
    alleScheine = [{
      id: 's9', companyId: 'perl', projectNumber: '2026-050', customerName: 'Baumeister Gruber',
      datum: '2026-06-01', status: 'Unterschrieben', abrechnung: 'Regie', zeiten: [], material: [],
      erstelltVonUid: 'm1', erstelltVonName: 'Max',
    } as unknown as WorkSheet & { id: string }];
    offeneStd = [ALT];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(2\)/ })).toBeInTheDocument();
    const namen = screen.getAllByText(/^(Baumeister Gruber|Familie Huber)$/).map((e) => e.textContent);
    expect(namen).toEqual(['Baumeister Gruber', 'Familie Huber']);
  });

  /*
    GESAMTANALYSE 12.11.2026, A2: Schein und Stunden derselben Baustelle
    standen als zwei Zeilen da, mit demselben Knopf, und die Zahl im Titel
    zählte dieselbe Arbeit doppelt. Gegenprobe: mit dem Stand davor „(2)“.
  */
  it('führt Schein und Stunden derselben Baustelle als eine Zeile (A2)', async () => {
    alleScheine = [{
      id: 's9', companyId: 'perl', projectNumber: '2026-042', customerName: 'Familie Huber',
      datum: '2026-08-20', status: 'Unterschrieben', abrechnung: 'Regie', zeiten: [], material: [],
      erstelltVonUid: 'm1', erstelltVonName: 'Max',
    } as unknown as WorkSheet & { id: string }];
    offeneStd = [ALT];
    zeige();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Baustelle wählen' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Baustelle wählen' }).closest('li')!.querySelector('.zeile-meta'))
      .toHaveTextContent(/^Baustelle \S+ · Schein vom 20\.08\.2026 42:30 Std gebucht seit 01\.07\.2026 · Regie$/);
    // Gemessen am ältesten Beleg: die Stunden seit 01.07.
    expect(screen.getByText('62 Tage')).toHaveClass('stand-warn');
  });

  it('wählt die Baustelle der Stunden aus', async () => {
    offeneStd = [ALT];
    zeige();
    await screen.findByText(/^Zu verrechnen/);
    await userEvent.click(handlung({ name: 'Baustelle wählen' }));
    const auswahl = await screen.findByRole<HTMLSelectElement>('combobox', { name: /Baustelle/ });
    expect(auswahl.value).toBe('2026-042');
  });

  it('sagt es, wenn die Stunden nicht kommen — die Scheine bleiben', async () => {
    stundenAbfrage.mockRejectedValueOnce(new Error('kein Netz'));
    alleScheine = [{
      id: 's9', companyId: 'perl', projectNumber: '2026-050', customerName: 'Baumeister Gruber',
      datum: '2026-06-01', status: 'Unterschrieben', abrechnung: 'Regie', zeiten: [], material: [],
      erstelltVonUid: 'm1', erstelltVonName: 'Max',
    } as unknown as WorkSheet & { id: string }];
    zeige();
    expect(await screen.findByText(/unverrechneten Stunden konnten nicht geladen werden/)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
  });

  it('holt die Stunden nach dem Anlegen einer Rechnung neu', async () => {
    const bestaetigen = await bisZurVorschau();
    const vorher = stundenAbfrage.mock.calls.length;
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    await waitFor(() => expect(stundenAbfrage.mock.calls.length).toBeGreaterThan(vorher));
  });

  /*
    Integration Welle 2: die unverrechneten Scheine kommen seit P3 aus der
    Datenbank. Nach dem Anlegen einer Rechnung muss die Antwort neu her, sonst
    steht die gerade verrechnete Baustelle bis zum Neuladen unter „Nicht
    verrechnete Leistung“. Gegenprobe: mit der Abfrage nur beim Öffnen rot.
  */
  it('holt die unverrechneten Scheine nach dem Anlegen einer Rechnung neu', async () => {
    const bestaetigen = await bisZurVorschau();
    const vorher = scheineUnverrechnet.mock.calls.length;
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    await waitFor(() => expect(scheineUnverrechnet.mock.calls.length).toBeGreaterThan(vorher));
  });

  it('öffnet über die Adresse „Neue Rechnung“ mit der Baustelle', async () => {
    zeige('/invoices?neu=2026-042');
    const auswahl = await screen.findByRole<HTMLSelectElement>('combobox', { name: /Baustelle/ });
    await waitFor(() => expect(auswahl.value).toBe('2026-042'));
    expect(handlung({ name: 'Positionen zusammenstellen' })).toBeEnabled();
  });

  /* „Anzahlung stellen“ am angenommenen Angebot (A-12, Paket 18). Gegenprobe: ohne die Art in der Adresse steht „Rechnung (ganze Leistung)“. */
  it('wählt die Anzahlung vor, wenn die Adresse sie nennt — nur mit Rechnungsarten', async () => {
    const vorher = authWert.company;
    (authWert as { company: unknown }).company = { ...(vorher as object), rechnungsarten: true };
    try {
      const { unmount } = zeige('/invoices?neu=2026-042&art=anzahlung');
      expect(await screen.findByRole('combobox', { name: 'Art der Rechnung' })).toHaveValue('anzahlung');
      await waitFor(() => expect(screen.getByRole<HTMLSelectElement>('combobox', { name: /Baustelle/ }).value).toBe('2026-042'));
      expect(handlung({ name: 'Anzahlung vorbereiten' })).toBeInTheDocument();
      unmount();
      // Bleibt gleich: ohne die Angabe ist es die gewöhnliche Rechnung.
      zeige('/invoices?neu=2026-042');
      expect(await screen.findByRole('combobox', { name: 'Art der Rechnung' })).toHaveValue('einzel');
    } finally {
      (authWert as { company: unknown }).company = vorher;
    }
    document.body.innerHTML = '';
    // Arbeitet der Betrieb nicht mit Rechnungsarten, zählt die Angabe nicht.
    zeige('/invoices?neu=2026-042&art=anzahlung');
    expect(await waitFor(() => handlung({ name: 'Positionen zusammenstellen' }))).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Art der Rechnung' })).toBeNull();
  });

  /*
    DIE KARTEN ERSCHEINEN ALS GANZES (Analyse 10.10.2026): solange die
    Stunden fehlen, schiebt sich „Zu verrechnen“ nicht
    nachträglich über die Liste.
  */
  it('zeigt Liste und Karten erst, wenn auch die Stunden da sind', async () => {
    const h = zurueckhalten<typeof offeneStd>();
    stundenAbfrage.mockImplementationOnce(h.antwort);
    rechnungen = [{
      id: 'r1', invoiceNumber: 'RE-2026-0001', projectNumber: '2026-042', customerName: 'Familie Huber',
      invoiceDate: '2026-08-01', dueDate: '2026-08-15', totalBrutto: 120, paymentStatus: 'Offen',
    } as unknown as Invoice & { id: string }];
    zeige();
    await waitFor(() => expect(h.gefragt).toBe(true));
    await waitFor(() => expect(scheineUnverrechnet).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: / RE-2026-0001$/ })).toBeNull();
    await act(async () => h.liefern([ALT]));
    expect(await waitFor(() => handlung({ name: / RE-2026-0001$/ }))).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
  });

  it('fragt für die Projektleitung (nur lesen) gar nicht erst', async () => {
    (authWert.user as { role: string }).role = 'Projektleiter';
    try {
      offeneStd = [ALT];
      zeige('/invoices?neu=2026-042');
      await waitFor(() => expect(scheineUnverrechnet).not.toHaveBeenCalled());
      await screen.findAllByRole('heading', { name: /Rechnungen/ });
      expect(stundenAbfrage).not.toHaveBeenCalled();
      expect(screen.queryByText(/^Zu verrechnen/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Positionen zusammenstellen' })).toBeNull();
    } finally {
      (authWert.user as { role: string }).role = 'Buchhaltung';
    }
  });
});

/**
 * Der Buchhaltungs-Export.
 *
 * ER RECHNETE ÜBER DIE GELADENE ARBEITSLISTE. Die reicht voreingestellt
 * fünfzig Rechnungen zurück; ein Export für einen älteren Monat lieferte
 * damit eine LEERE Datei — und zwar eine, die wie ein erfolgreicher Export
 * aussah: „0 Rechnungen", keine Lücken, Knopf grau.
 *
 * Schlimmer war die Lückenprüfung im Nummernkreis: sie meldete Lücken, die
 * keine sind, weil die fehlenden Nummern schlicht nicht geladen waren. Ein
 * Befund, den es nicht gibt, kostet in einer Kanzlei einen halben Tag.
 */
/*
  DER LAUFENDE MONAT, AUSDRÜCKLICH GEWÄHLT: bis zum 15. steht der Vormonat in
  den Feldern (D3-C5), und die Prüfungen laufen am 1. September.
*/
const zusammenstellen = async () => {
  await userEvent.click(await waitFor(() => handlung({ name: 'Dieser Monat' })));
  await userEvent.click(handlung({ name: 'Zeitraum zusammenstellen' }));
};

// Der Baustein der Dateien kommt sonst beim ersten Zusammenstellen dazu — unter Last länger, als die Prüfung wartet.
beforeAll(() => import('@/features/invoices/exportDateien'));

describe('Der Buchhaltungs-Export', () => {
  const journal = (nr: string, datum: string): Invoice & { id: string } =>
    ({
      id: nr,
      invoiceNumber: `RE-2026-${nr}`,
      projectNumber: '2026-042',
      customerName: 'Baumeister Gruber',
      invoiceDate: datum,
      dueDate: datum,
      totalNetto: 1000,
      totalVat: 200,
      totalBrutto: 1200,
      vatRate: 0.2,
      paymentStatus: 'Bezahlt',
    }) as unknown as Invoice & { id: string };

  /*
    DER BUCHUNGSSTAPEL STEHT NEBEN DEM JOURNAL.

    Das Journal BESCHREIBT Rechnungen, der Stapel BUCHT sie. Der Unterschied
    ist die ganze Gefahr: eine falsch kontierte Zeile importiert sich
    fehlerfrei und fällt frühestens beim Jahresabschluss auf. Deshalb gibt es
    ihn nur, wenn der Betrieb seinen Kontenrahmen hinterlegt hat — und
    deshalb gibt es ihn GAR NICHT, solange daran etwas fehlt.
  */
  const KONTEN = [
    { zweck: 'debitoren', konto: '2000' },
    { zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
  ];

  it('bietet ohne hinterlegten Kontenrahmen keinen Buchungsstapel an', async () => {
    // Das Journal bleibt davon unberührt: ein Betrieb ohne Kontenrahmen soll
    // es weiter bekommen, als wäre nichts gewesen.
    konten = [];
    imZeitraum = [journal('0001', '2026-09-01')];
    zeige();
    await zusammenstellen();

    expect(await waitFor(() => handlung({ name: 'Rechnungsausgangsbuch laden' }))).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Buchungsstapel/ })).toBeNull();
  });

  /*
    PRÜFLAUF 25.09.2026, P2-14: ein Monat, in dem nur eine frühere Rechnung
    storniert wurde, hat eine Gegenzeile — und damit etwas herunterzuladen.
  */
  it('lässt einen Zeitraum mit nur einem Storno herunterladen und sagt es', async () => {
    konten = [];
    imZeitraum = [
      {
        ...journal('0001', '2026-08-20'),
        paymentStatus: 'Storniert',
        cancelledAt: new Date(2026, 8, 1, 8, 0).getTime(),
      },
    ];
    zeige();
    await zusammenstellen();
    expect(await screen.findByText(/Storniert wurde in dieser Zeit eine frühere Rechnung/)).toBeInTheDocument();
    expect(handlung({ name: 'Rechnungsausgangsbuch laden' })).toBeEnabled();
  });

  it('holt für das Ausgangsbuch die Kunden seiner Rechnungen, bevor es dasteht (Ladezeit, 19.10.2026)', async () => {
    // Die UID einer Rechnung, die sie nicht selbst trägt, kommt über den Namen —
    // auch für eine Baustelle, die nicht mehr läuft.
    const db = await import('@/lib/db/customers');
    vi.mocked(db.kundenNachNamen).mockClear();
    konten = [];
    imZeitraum = [{ ...journal('0001', '2026-09-01'), customerName: 'Bäckerei Süd' }];
    zeige();
    await zusammenstellen();
    await waitFor(() => handlung({ name: 'Rechnungsausgangsbuch laden' }));
    expect(db.kundenNachNamen).toHaveBeenCalledWith('perl', ['Bäckerei Süd']);
  });

  it('bietet ihn an, sobald die Konten stehen', async () => {
    konten = KONTEN;
    imZeitraum = [journal('0001', '2026-09-01')];
    zeige();
    await zusammenstellen();
    expect(await waitFor(() => handlung({ name: /Buchungsstapel für BMD/ }))).toBeEnabled();
  });

  it('sperrt ihn und sagt, WELCHES Konto fehlt', async () => {
    /*
      Ein Stapel mit Lücken importiert sich fehlerfrei und bucht einen zu
      niedrigen Umsatz — niemand sucht danach, weil der Import ja geklappt
      hat. Ein gesperrter Knopf mit Klartext ist die einzige richtige Antwort.
    */
    konten = [{ zweck: 'debitoren', konto: '2000' }];
    imZeitraum = [journal('0001', '2026-09-01')];
    zeige();
    await zusammenstellen();

    expect(await waitFor(() => handlung({ name: /Buchungsstapel für BMD/ }))).toBeDisabled();
    expect(screen.getByText(/Erlöskonto für 20 % Umsatzsteuer/)).toBeInTheDocument();
  });

  /*
    RUNDE 3, M5: Der Knopf für Zahlungen und Skonto steht immer da — vorher
    nur mit Bank- oder Skontokonto, und der Pilotbetrieb fand ihn nie.
  */
  it('bietet „Zahlungen und Skonto für BMD“ auch ohne Bankkonto an und sagt, was fehlt', async () => {
    konten = KONTEN.filter((k) => k.zweck !== 'bank' && k.zweck !== 'skonto');
    imZeitraum = [journal('0001', '2026-09-01')];
    zahlungenImMonat.mockResolvedValue([
      { id: 'z1', invoiceId: imZeitraum[0].id, datum: '2026-09-10', betrag: 120, art: 'Überweisung' },
    ]);
    try {
      zeige();
      await zusammenstellen();
      expect(await waitFor(() => handlung({ name: 'Zahlungen und Skonto für BMD laden' }))).toBeDisabled();
      expect(screen.getByText(/Für den Zahlungsstapel fehlt:/).closest('p')).toHaveTextContent(/Bankkonto/);
      // Was die Kanzlei zum Format wissen muss, steht in der Hilfe der Seite, nicht mehr offen auf dem Blatt.
      expect(screen.queryByText(/Beide Stapel sind vorgebaut/)).toBeNull();
      await userEvent.click(handlung({ name: /Was bedeutet die BMD-Stapel/ }));
      expect(screen.getByText(/Beide Stapel sind vorgebaut/)).toBeInTheDocument();
    } finally {
      zahlungenImMonat.mockResolvedValue([]);
    }
  });

  /*
    DURCHSICHT 23.11.2026, G-4: eine Barzahlung ging bisher still auf die
    Bank. Jetzt sperrt das fehlende Kassakonto den Zahlungsstapel, und die
    Meldung sagt, welches Konto in den Einstellungen fehlt — mit dem Weg
    dorthin. Gegenprobe: vorher war der Knopf frei und die Datei buchte
    „Bank an Debitoren“.
  */
  it('sperrt den Zahlungsstapel bei einer Barzahlung ohne Kassakonto und nennt das Konto samt Weg in die Einstellungen', async () => {
    konten = [...KONTEN, { zweck: 'bank', konto: '2800' }];
    imZeitraum = [journal('0001', '2026-09-01')];
    zahlungenImMonat.mockResolvedValue([
      { id: 'z1', invoiceId: imZeitraum[0].id, datum: '2026-09-10', betrag: 120, art: 'Bar' },
    ]);
    try {
      zeige();
      await zusammenstellen();
      expect(await waitFor(() => handlung({ name: 'Zahlungen und Skonto für BMD laden' }))).toBeDisabled();
      const satz = screen.getByText(/Für den Zahlungsstapel fehlt:/).closest('p')!;
      expect(satz).toHaveTextContent(/Kassakonto \(für Barzahlungen/);
      expect(satz).toHaveTextContent(/in den Einstellungen/);
      expect(within(satz).getByRole('link', { name: 'Kontenrahmen' })).toHaveAttribute('href', '/settings/konten');
    } finally {
      zahlungenImMonat.mockResolvedValue([]);
    }
  });

  it('Gegenprobe: mit Kassakonto ist der Zahlungsstapel frei', async () => {
    konten = [...KONTEN, { zweck: 'bank', konto: '2800' }, { zweck: 'kassa', konto: '2700' }];
    imZeitraum = [journal('0001', '2026-09-01')];
    zahlungenImMonat.mockResolvedValue([
      { id: 'z1', invoiceId: imZeitraum[0].id, datum: '2026-09-10', betrag: 120, art: 'Bar' },
    ]);
    try {
      zeige();
      await zusammenstellen();
      expect(await waitFor(() => handlung({ name: 'Zahlungen und Skonto für BMD laden' }))).toBeEnabled();
      expect(screen.queryByText(/Für den Zahlungsstapel fehlt:/)).toBeNull();
    } finally {
      zahlungenImMonat.mockResolvedValue([]);
    }
  });

  it('nennt vor dem Export ausgestellte Schlussrechnungen ohne Abzug (K2)', async () => {
    imZeitraum = [journal('0001', '2026-09-01')];
    ohneAbzug = [{ invoiceNumber: 'RE-2026-1502', fehlend: 'RE-2026-1501' }];
    zeige();
    await zusammenstellen();
    expect(await screen.findByText(/Schlussrechnung ohne Abzug der Anzahlung/)).toBeInTheDocument();
    expect(screen.getByText(/RE-2026-1502 \(nicht abgezogen: RE-2026-1501\)/)).toBeInTheDocument();
  });

  it('ohne solche Fälle keine Meldung (Gegenprobe)', async () => {
    imZeitraum = [journal('0001', '2026-09-01')];
    zeige();
    await zusammenstellen();
    await screen.findByText('Rechnung', { selector: 'dt' });
    expect(screen.queryByText(/Schlussrechnung ohne Abzug/)).toBeNull();
  });

  /*
    DURCHSICHT 09.11.2026: der Stapel buchte eine abgezogene TEILRECHNUNG wie
    eine Anzahlung vom Anzahlungskonto in den Erlös um. Die Art der
    abgezogenen Rechnung holt die Ansicht jetzt mit dem Zeitraum.
  */
  describe('Buchungsstapel einer Schlussrechnung mit Abzug', () => {
    const MIT_ANZAHLUNGSKONTO = [...KONTEN, { zweck: 'anzahlung', konto: '3500', steuercode: 'M20' }];
    const vorher = (id: string, art: 'teil' | 'anzahlung') =>
      ({ ...journal('0901', '2026-06-01'), id, art, totalNetto: 500, totalVat: 100, totalBrutto: 600 }) as Invoice & { id: string };
    const schluss = (abgezogen: string) =>
      ({
        ...journal('0950', '2026-09-03'),
        art: 'schluss',
        totalNetto: 500, totalVat: 100, totalBrutto: 600,
        gesamtNetto: 1000, gesamtVat: 200, gesamtBrutto: 1200,
        vorrechnungen: [{
          invoiceId: abgezogen, invoiceNumber: 'RE-2026-0901', invoiceDate: '2026-06-01',
          netto: 500, vat: 100, brutto: 600,
        }],
      }) as unknown as Invoice & { id: string };

    async function stapel(): Promise<string> {
      const erzeugt = vi.fn<(b: Blob) => string>(() => 'blob:stapel');
      const vorherErzeugen = URL.createObjectURL;
      const vorherFreigeben = URL.revokeObjectURL;
      URL.createObjectURL = erzeugt as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = vi.fn();
      // Der Klick auf den Download-Link wäre in jsdom ein Seitenwechsel.
      const klick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      try {
        zeige();
        await zusammenstellen();
        const knopf = await waitFor(() => handlung({ name: /Buchungsstapel für BMD/ }));
        await waitFor(() => expect(knopf).toBeEnabled());
        await userEvent.click(knopf);
        await waitFor(() => expect(erzeugt).toHaveBeenCalled());
        // jsdom kennt `Blob.text()` nicht — gelesen wird wie im Browser über den FileReader.
        return await new Promise<string>((fertig) => {
          const leser = new FileReader();
          leser.onload = () => fertig(String(leser.result));
          leser.readAsText(erzeugt.mock.calls[0][0]);
        });
      } finally {
        URL.createObjectURL = vorherErzeugen;
        URL.revokeObjectURL = vorherFreigeben;
        klick.mockRestore();
      }
    }

    it('bucht für eine abgezogene Teilrechnung aus einem früheren Monat nichts vom Anzahlungskonto um', async () => {
      konten = MIT_ANZAHLUNGSKONTO;
      frisch = { t1: vorher('t1', 'teil') };
      imZeitraum = [schluss('t1')];
      const csv = await stapel();
      expect(listInvoicesByIds).toHaveBeenCalledWith('perl', ['t1']);
      expect(csv).toContain('RE-2026-0950');
      expect(csv).not.toContain('verrechnet');
      expect(csv).not.toContain('3500');
    });

    it('Gegenprobe: eine abgezogene Anzahlung wird weiter umgebucht', async () => {
      konten = MIT_ANZAHLUNGSKONTO;
      frisch = { a1: vorher('a1', 'anzahlung') };
      imZeitraum = [schluss('a1')];
      const csv = await stapel();
      expect(csv).toContain('3500;4000;03.09.2026;RE-2026-0950;Anzahlung RE-2026-0901 verrechnet;500,00;;');
    });

    it('kommt die abgezogene Rechnung nicht, gibt es keinen Stapel — die Rechnung wird genannt', async () => {
      konten = MIT_ANZAHLUNGSKONTO;
      listInvoicesByIds.mockRejectedValueOnce(new Error('offline'));
      imZeitraum = [schluss('t1')];
      zeige();
      await zusammenstellen();
      // Das Journal steht trotzdem.
      expect(await waitFor(() => handlung({ name: 'Rechnungsausgangsbuch laden' }))).toBeEnabled();
      expect(handlung({ name: /Buchungsstapel für BMD/ })).toBeDisabled();
      expect(screen.getByText(/Von der abgezogenen Rechnung RE-2026-0901 ist nicht bekannt/)).toBeInTheDocument();
    });
  });

  /*
    WIE DER BETRIEB SEINE BÜCHER FÜHRT (G-13 mit K-1 d). Bis dahin buchte jeder
    Export nach vereinbarten Entgelten; bei einer Einnahmen-Ausgaben-Rechnung
    steht der Erlös damit im falschen Monat. Gegenprobe: ohne die Änderung
    fehlen die Einnahmen, und der Buchungsstapel ist frei.
  */
  describe('Art der Buchhaltung', () => {
    const ALLE_KONTEN = [
      ...KONTEN, { zweck: 'bank', konto: '2800' }, { zweck: 'kassa', konto: '2700' }, { zweck: 'skonto', konto: '4400', steuercode: 'M20' },
      { zweck: 'anzahlung', konto: '3500', steuercode: 'M20' }, { zweck: 'mahnkosten', konto: '4880' },
    ];
    const fuehrt = (buchhaltung?: { ab: number; art: 'soll' | 'ist' | 'einnahmen' }[]) => {
      (authWert.company as { rates?: unknown }).rates = buchhaltung ? { buchhaltung } : undefined;
    };
    const vorherigeSaetze = (authWert.company as { rates?: unknown }).rates;
    beforeEach(() => {
      konten = ALLE_KONTEN;
      imZeitraum = [
        journal('0001', '2026-09-01'),
        { ...journal('0002', '2026-08-20'), paymentStatus: 'Storniert', cancelledAt: new Date(2026, 8, 1, 8, 0).getTime() },
      ];
      zahlungenImMonat.mockResolvedValue([
        { id: 'z1', invoiceId: '0001', datum: '2026-09-10', betrag: 1176, art: 'Überweisung' },
        { id: 'z2', invoiceId: '0001', datum: '2026-09-10', betrag: 24, art: 'Skonto' },
      ]);
    });
    afterEach(() => {
      zahlungenImMonat.mockResolvedValue([]);
      (authWert.company as { rates?: unknown }).rates = vorherigeSaetze;
    });

    /** Lädt jede angebotene Datei einmal und gibt ihren Text zurück, nach dem Namen des Knopfs. */
    async function dateien(): Promise<Record<string, string>> {
      const erzeugt = vi.fn<(b: Blob) => string>(() => 'blob:datei');
      const vorher = [URL.createObjectURL, URL.revokeObjectURL] as const;
      URL.createObjectURL = erzeugt as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = vi.fn();
      const klick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const texte: Record<string, string> = {};
      try {
        await waitFor(() => handlung({ name: 'Rechnungsausgangsbuch laden' }));
        for (const knopf of screen.getAllByRole('button', { name: /(Rechnungsausgangsbuch|BMD|Zahlungstag) laden$/ })) {
          if ((knopf as HTMLButtonElement).disabled) continue;
          erzeugt.mockClear();
          await userEvent.click(knopf);
          await waitFor(() => expect(erzeugt).toHaveBeenCalled());
          texte[knopf.getAttribute('aria-label') ?? knopf.textContent!] = await new Promise<string>((fertig) => {
            const leser = new FileReader();
            leser.onload = () => fertig(String(leser.result));
            leser.readAsText(erzeugt.mock.calls[0][0]);
          });
        }
      } finally {
        [URL.createObjectURL, URL.revokeObjectURL] = vorher;
        klick.mockRestore();
      }
      return texte;
    }

    // BLEIBT GLEICH: ohne Einstellung, mit „Soll“ und mit „Ist“ sind es dieselben drei Dateien, Zeichen für Zeichen.
    it.each([
      ['ohne Einstellung', undefined], ['Sollbesteuerung', [{ ab: 2020, art: 'soll' as const }]], ['Istbesteuerung', [{ ab: 2020, art: 'ist' as const }]],
    ])('%s: die drei Dateien wie bisher', async (_name, stufen) => {
      fuehrt(stufen);
      zeige();
      await zusammenstellen();
      const d = await dateien();
      expect(Object.keys(d)).toEqual(['Rechnungsausgangsbuch laden', 'Buchungsstapel für BMD laden', 'Zahlungen und Skonto für BMD laden']);
      expect(d['Rechnungsausgangsbuch laden']).toMatchInlineSnapshot(`
        "Rechnungsnummer;Rechnungsdatum;Leistung von;Leistung bis;Fälligkeitsdatum;Kunde;UID-Nummer;Baustelle;Netto;USt-Satz %;USt-Betrag;Reverse Charge;Brutto;Zahlungsstatus;Bezahlt;Offener Rest;Storniert;Stornogrund;Rechnungsart;Skonto;Bestellnummer;Rücklass (€);Rücklass fällig am;Rücklass abgelöst am;Mahnspesen und Zinsen bezahlt
        RE-2026-0001;01.09.2026;;;01.09.2026;Baumeister Gruber;;2026-042;1000,00;20,00;200,00;nein;1200,00;Bezahlt;0,00;1200,00;nein;;einzel;;;;;;
        RE-2026-0002;01.09.2026;;;;Baumeister Gruber;;2026-042;-1000,00;20,00;-200,00;nein;-1200,00;Storniert;;;Gegenbuchung;;einzel;;;;;;

        Summe (Storni als Gegenbuchung im Stornozeitraum);;;;;;;;0,00;;;;0,00;;;;;;;;;;;;"
      `);
      expect(d['Buchungsstapel für BMD laden']).toMatchInlineSnapshot(`
        "Sollkonto;Habenkonto;Belegdatum;Belegnummer;Buchungstext;Betrag;Steuercode;Kundennummer
        2000;4000;01.09.2026;RE-2026-0001;Baumeister Gruber / 2026-042;1200,00;M20;2000
        4000;2000;01.09.2026;RE-2026-0002;Storno RE-2026-0002;1200,00;M20;2000
        "
      `);
      expect(d['Zahlungen und Skonto für BMD laden']).toMatchInlineSnapshot(`
        "Sollkonto;Habenkonto;Belegdatum;Belegnummer;Buchungstext;Betrag;Steuercode;Kundennummer
        2800;2000;10.09.2026;RE-2026-0001;Zahlung RE-2026-0001 Baumeister Gruber;1176,00;;2000
        4400;2000;10.09.2026;RE-2026-0001;Skonto RE-2026-0001 Baumeister Gruber;24,00;M20;2000
        "
      `);
      expect(screen.queryByText(/Wechsel der Buchhaltung/)).toBeNull();
      expect(screen.queryByText(/Istversteuerer/) !== null).toBe(stufen?.[0].art === 'ist');
    });

    it('Einnahmen-Ausgaben-Rechnung: Einnahmen nach Zahlungstag statt Buchungsstapel, mit dem Grund', async () => {
      fuehrt([{ ab: 2020, art: 'einnahmen' }]);
      zeige();
      await zusammenstellen();
      const d = await dateien();
      expect(Object.keys(d)).toEqual(['Rechnungsausgangsbuch laden', 'Einnahmen nach Zahlungstag laden', 'Einnahmenstapel für BMD laden']);
      expect(d['Einnahmen nach Zahlungstag laden']).toContain('10.09.2026;RE-2026-0001;Baumeister Gruber;Überweisung;1176,00;980,00;196,00;20,00;');
      expect(d['Einnahmen nach Zahlungstag laden']).not.toContain('Skonto');
      expect(d['Einnahmenstapel für BMD laden']).toContain('2800;4000;10.09.2026;RE-2026-0001;Zahlung RE-2026-0001 Baumeister Gruber;1176,00;M20;');
      expect(handlung({ name: 'Buchungsstapel für BMD laden' })).toBeDisabled();
      expect(screen.getByText(/entstehen Erlös und Umsatzsteuer mit der Zahlung\./)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Zahlungen und Skonto für BMD laden' })).toBeNull();
      expect(screen.getByText(/^Eingenommen im Zeitraum: €\s1.176,00, davon €\s196,00 Umsatzsteuer\.$/)).toBeInTheDocument();
    });

    it('ohne Kontenrahmen gibt es die Liste, aber keinen Stapel', async () => {
      konten = [];
      fuehrt([{ ab: 2020, art: 'einnahmen' }]);
      zeige();
      await zusammenstellen();
      expect(Object.keys(await dateien())).toEqual(['Rechnungsausgangsbuch laden', 'Einnahmen nach Zahlungstag laden']);
      expect(screen.queryByRole('button', { name: /BMD/ })).toBeNull();
    });

    it('fehlt ein Konto, ist der Einnahmenstapel gesperrt und nennt es; die Liste geht', async () => {
      konten = ALLE_KONTEN.filter((k) => k.zweck !== 'bank');
      fuehrt([{ ab: 2020, art: 'einnahmen' }]);
      zeige();
      await zusammenstellen();
      expect(await waitFor(() => handlung({ name: 'Einnahmenstapel für BMD laden' }))).toBeDisabled();
      expect(screen.getByText(/Für den Einnahmenstapel fehlt:/).closest('p')).toHaveTextContent(/Bankkonto/);
      expect(handlung({ name: 'Einnahmen nach Zahlungstag laden' })).toBeEnabled();
    });

    it('nach dem Wechsel: eine Rechnung von davor wird genannt und steht in keiner Summe', async () => {
      fuehrt([{ ab: 2026, art: 'einnahmen' }]);
      imZeitraum = [journal('0001', '2026-09-01'), journal('0900', '2025-12-10')];
      zahlungenImMonat.mockResolvedValue([
        { id: 'z1', invoiceId: '0001', datum: '2026-09-10', betrag: 120, art: 'Überweisung' },
        { id: 'z2', invoiceId: '0900', datum: '2026-09-11', betrag: 600, art: 'Überweisung' },
      ]);
      zeige();
      await zusammenstellen();
      expect((await screen.findByText(/Rechnungen von vor dem Wechsel der Buchhaltung:/)).closest('p')).toHaveTextContent('RE-2026-0900');
      const d = await dateien();
      expect(d['Einnahmenstapel für BMD laden']).not.toContain('0900');
      expect(d['Einnahmen nach Zahlungstag laden']).toContain('bucht die Kanzlei');
      expect(screen.getByText(/^Eingenommen im Zeitraum: €\s120,00,/)).toBeInTheDocument();
    });

    it('reicht der Zeitraum über den Wechsel, gibt es nur das Ausgangsbuch', async () => {
      fuehrt([{ ab: 2027, art: 'einnahmen' }]);
      zeige();
      await waitFor(() => handlung({ name: 'Zeitraum zusammenstellen' }));
      await userEvent.clear(screen.getByLabelText('Bis'));
      await userEvent.type(screen.getByLabelText('Bis'), '2027-01-31');
      await userEvent.click(handlung({ name: 'Zeitraum zusammenstellen' }));
      expect(await screen.findByText(/Der Zeitraum reicht über einen Wechsel der Buchhaltung\./)).toBeInTheDocument();
      expect(Object.keys(await dateien())).toEqual(['Rechnungsausgangsbuch laden']);
    });

    it('kommen die Zahlungen nicht, steht das da — und nicht „keine Einnahmen“', async () => {
      fuehrt([{ ab: 2020, art: 'einnahmen' }]);
      zahlungenImMonat.mockRejectedValue(new Error('offline'));
      zeige();
      await zusammenstellen();
      expect(await screen.findByText(/konnten nicht geladen werden, die Einnahmen fehlen deshalb/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Einnahmen/ })).toBeNull();
    });
  });

  it('rechnet nicht über die Liste, sondern holt den Zeitraum', async () => {
    // Die Arbeitsliste ist LEER — und das Journal trotzdem vollständig.
    rechnungen = [];
    imZeitraum = [journal('0001', '2026-09-01'), journal('0002', '2026-09-02')];
    zeige();

    await zusammenstellen();
    const zahl = await screen.findByText('Rechnungen', { selector: 'dt' });
    expect(zahl.parentElement).toHaveTextContent('Rechnungen2');
    expect(listInvoicesInRange).toHaveBeenCalled();
  });

  /*
    NULL IST EINE AUSSAGE, KEINE PANNE — aber nur, wenn dabeisteht, dass
    wirklich nachgesehen wurde. Genau daran fehlte es: eine leere Ausgabe sah
    aus wie ein leerer Monat.
  */
  it('sagt bei null Rechnungen, dass im ganzen Bestand nachgesehen wurde', async () => {
    imZeitraum = [];
    zeige();
    await zusammenstellen();
    expect(await screen.findByText(/im gesamten Bestand/)).toBeInTheDocument();
  });

  it('zeigt vor dem Zusammenstellen gar keine Zahl', async () => {
    // Sonst stünde dort eine Auskunft über einen Zeitraum, den niemand
    // abgefragt hat — die gefährlichste Anzeige von allen.
    imZeitraum = [journal('0001', '2026-09-01')];
    zeige();
    await waitFor(() => handlung({ name: 'Zeitraum zusammenstellen' }));
    expect(screen.queryByLabelText('Summen des Zeitraums')).not.toBeInTheDocument();
  });

  it('verwirft das Ergebnis, sobald der Zeitraum geändert wird', async () => {
    imZeitraum = [journal('0001', '2026-09-01')];
    const nutzer = userEvent.setup();
    zeige();
    await zusammenstellen();
    await screen.findByText('Rechnung', { selector: 'dt' });

    await nutzer.clear(screen.getByLabelText('Von'));
    await waitFor(() => expect(screen.queryByText('Rechnung', { selector: 'dt' })).not.toBeInTheDocument());
  });

  it('verwirft eine verspätete Exportantwort nach einem Zeitraumwechsel', async () => {
    let fertig!: (v: (Invoice & { id: string })[]) => void;
    listInvoicesInRange.mockImplementationOnce(() => new Promise((r) => { fertig = r; }));
    zeige();
    await zusammenstellen();
    fireEvent.change(screen.getByLabelText('Von'), { target: { value: '2026-09-15' } });
    await act(async () => { fertig([journal('0001', '2026-09-01')]); });
    expect(screen.queryByRole('button', { name: 'Rechnungsausgangsbuch laden' })).not.toBeInTheDocument();
    expect(screen.queryByText(/im gesamten Bestand/)).not.toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Zeitraum zusammenstellen' }));
    await screen.findByText(/im gesamten Bestand/);
  });

  it('sagt es, wenn der Zeitraum nicht geladen werden konnte', async () => {
    // Ohne ihn wäre das Journal unvollständig — und ein unvollständiges
    // Journal, das wie ein vollständiges aussieht, ist der ganze Fehler.
    listInvoicesInRange.mockRejectedValueOnce(new Error('offline'));
    zeige();
    await zusammenstellen();
    expect(await screen.findByText(/Journal unvollständig/)).toBeInTheDocument();
  });
});

/**
 * Was verrechnet wird, gegen das, was der Kunde unterschrieben hat.
 *
 * Die Rechnung nimmt alle unverrechneten Stunden der Baustelle; der Kunde hat
 * einen Schein über die Zeit BEI IHM in der Hand — ohne Anfahrt, ohne
 * Vorbereitung in der Werkstatt. Beides darf auseinandergehen, und zwar zu
 * Recht. Nur sagte es niemandem, wenn die Rechnung deutlich darüber liegt,
 * und die Reklamation kommt erst, wenn sie schon draussen ist.
 */
describe('Rechnung gegen Schein', () => {
  /*
    Seit P3 nimmt der Abgleich die Scheine DER BAUSTELLE (wie die Vorschau
    sie lädt), nicht die 60 jüngsten des Betriebs — deshalb steht der Schein
    hier in beiden Listen.
  */
  const mitZeiten = (minuten: number[]): WorkSheet & { id: string } =>
    ({
      id: 'sa1',
      companyId: 'perl',
      projectNumber: '2026-042',
      customerName: 'Baumeister Gruber',
      datum: '2026-08-20',
      status: 'Unterschrieben',
      abrechnung: 'Regie',
      zeiten: minuten.map((m) => ({ datum: '2026-08-20', mitarbeiter: 'Max', minuten: m })),
      material: [],
      erstelltVonUid: 'm1',
      erstelltVonName: 'Max',
    }) as WorkSheet & { id: string };

  it('stellt bestätigte und verrechnete Stunden nebeneinander', async () => {
    // Der Zeiteintrag ergibt 8 h; der Schein bestätigt 7 h — knapp darunter,
    // also kein Befund, aber die Zahl gehört trotzdem vor Augen.
    alleScheine = scheine = [mitZeiten([420])];
    await bisZurVorschau();

    expect(screen.getByText(/Ein noch nicht verrechneter Schein bestätigt/)).toBeInTheDocument();
    expect(screen.getByText(/07:00/)).toBeInTheDocument();
    expect(screen.getByText(/08:00/)).toBeInTheDocument();
  });

  /*
    DER FALL, UM DEN ES GEHT: doppelt so viel verrechnet wie unterschrieben.
    Das kann stimmen — Vorfertigung zählt auf die Baustelle —, aber der Kunde
    wird danach fragen, und besser jetzt als nach dem Versand.
  */
  it('warnt, wenn deutlich mehr verrechnet wird als bestätigt', async () => {
    alleScheine = scheine = [mitZeiten([240])];
    await bisZurVorschau();

    expect(
      screen.getByText(/mehr, als der Kunde unterschrieben hat/),
    ).toBeInTheDocument();
  });

  /*
    TESTBERICHT RUNDE 5, G11: bei Pauschale und Einheitspreis kommen die
    Stunden nicht auf die Rechnung — der Abgleich „verrechnet werden …“
    stand trotzdem da, direkt über „werden nicht einzeln verrechnet“.
  */
  it('vergleicht bei Pauschale und Einheitspreis keine Stunden — die werden dort nicht verrechnet', async () => {
    for (const art of ['Pauschal', 'Einheitspreis'] as const) {
      PROJEKT.billingMode = art;
      angebote = [{
        id: 'q1', quoteNumber: 'AN-2026-0003', status: 'Angenommen', quoteDate: '2026-08-01',
        positions: [{ label: 'Heizkörper tauschen', qty: 1, unit: 'Pauschale', unitPrice: 200, netto: 200 }],
        discount: null, subtotalNetto: 200, totalNetto: 200, totalVat: 40, totalBrutto: 240,
      }];
      alleScheine = scheine = [mitZeiten([240])];
      await bisZurVorschau();
      expect(screen.getByText(/werden nicht einzeln verrechnet/)).toBeInTheDocument();
      expect(screen.queryByText(/mehr, als der Kunde unterschrieben hat/)).toBeNull();
      expect(screen.queryByText(/verrechnet werden/)).toBeNull();
      expect(screen.queryByText(/Gebucht, aber ohne unterschriebenen Schein/)).toBeNull();
      cleanup();
    }
  });

  /*
    DIE GEGENRICHTUNG, gefunden beim Probelauf: der Kunde hat sechzehn Stunden
    unterschrieben, gebucht sind erst acht. Die Rechnung ginge mit der Hälfte
    hinaus — und der Abgleich stand bisher in Grau darüber.
  */
  it('warnt, wenn deutlich weniger verrechnet wird als auf offenen Scheinen steht', async () => {
    alleScheine = scheine = [mitZeiten([960])];
    await bisZurVorschau();

    expect(
      screen.getByText(/weniger, als auf noch nicht verrechneten Scheinen unterschrieben ist/),
    ).toBeInTheDocument();
  });

  /*
    JE PERSON, TAG UND SATZ — Prüflauf 24.09.2026, F5. Die Summe stimmt
    (8 h bestätigt, 8 h verrechnet), aber die acht Stunden auf dem Schein
    sind Manfreds vom 21., und verrechnet werden Max' vom 20.
  */
  it('nennt unterschriebene Stunden, die trotz gleicher Summe fehlen', async () => {
    alleScheine = scheine = [
      {
        ...mitZeiten([]),
        datum: '2026-08-21',
        zeiten: [{ datum: '2026-08-21', mitarbeiter: 'Manfred Monteur', minuten: 480 }],
      },
    ];
    await bisZurVorschau();

    expect(screen.getByText(/aber nicht jede unterschriebene Stunde steht darauf/)).toBeInTheDocument();
    expect(screen.getByText(/21\.08\. Manfred Monteur, Facharbeiter: unterschrieben/)).toBeInTheDocument();
    expect(screen.queryByText(/mehr, als der Kunde unterschrieben hat/)).not.toBeInTheDocument();
  });

  it('schweigt, wenn der Schein schon auf einer Rechnung steht', async () => {
    // Folgerechnung: die sechzehn Stunden sind verrechnet, der Schein steht
    // auf der ersten Rechnung. Sonst schlüge jede zweite Rechnung Alarm.
    alleScheine = scheine = [mitZeiten([960])];
    offene = derBaustelle = [
      {
        id: 'r0', companyId: 'perl', invoiceNumber: 'RE-2026-0001', projectNumber: '2026-042',
        customerName: 'Baumeister Gruber', paymentStatus: 'Offen', linkedWorkSheets: ['sa1'],
        totalNetto: 100, totalVat: 20, totalBrutto: 120, invoiceDate: '2026-08-25',
        dueDate: '2026-09-08',
      } as unknown as Invoice & { id: string },
    ];
    await bisZurVorschau();

    expect(screen.queryByText(/weniger, als auf noch nicht verrechneten/)).not.toBeInTheDocument();
    /*
      Testbericht 30.09.2026, H2: der verrechnete Schein zählt auch für die
      Richtung „bestätigt“ nicht mehr — vorher stand hier „Ein Schein
      bestätigt 16:00, verrechnet werden 08:00“. Die acht gebuchten Stunden
      haben keinen offenen Schein, und genau das steht jetzt da.
    */
    expect(screen.queryByText(/Schein bestätigt|Scheine bestätigen/)).not.toBeInTheDocument();
    expect(screen.getByText(/Gebucht, aber ohne unterschriebenen Schein/)).toBeInTheDocument();
    expect(screen.getByText(/20\.08\. Max, Facharbeiter/)).toBeInTheDocument();
  });

  /*
    OHNE SCHEIN GIBT ES NICHTS ZU VERGLEICHEN. „Sie verrechnen 8 Stunden,
    bestätigt sind 0" stünde sonst bei jeder Baustelle ohne Schein da.
  */
  it('sagt gar nichts, wenn es keinen unterschriebenen Schein gibt', async () => {
    alleScheine = scheine = [];
    await bisZurVorschau();

    // Beide Wortformen: bei null Scheinen hiesse es „0 Scheine bestätigen",
    // und ein Test nur auf „bestätigt" ginge daran vorbei.
    expect(
      screen.queryByText(/Schein bestätigt|Scheine bestätigen/),
    ).not.toBeInTheDocument();
  });

  it('kappt die Rechnung nicht auf die Scheinstunden', async () => {
    // Die Warnung ist ein Hinweis, keine Grenze: geleistete Arbeit zu
    // verschenken wäre der teurere Fehler.
    alleScheine = scheine = [mitZeiten([240])];
    const bestaetigen = await bisZurVorschau();
    expect(bestaetigen).toBeInTheDocument();
    // 8 h stehen weiterhin in der Vorschau, nicht 4 h.
    expect(screen.getByText(/08:00/)).toBeInTheDocument();
  });
});

/**
 * Scheitert die Forderungsabfrage, darf keine Karte so tun, als wüsste sie es.
 *
 * `listUnpaidInvoices` trägt ZWEI Karten, und beide sagten bei einem
 * Fehlschlag etwas Falsches statt gar nichts:
 *
 *   Mahnlauf              rechnete über eine leere Liste und verschwand — das
 *                         sieht aus wie „nichts zu mahnen", ist aber „ich
 *                         weiss es nicht". Der Unterschied sind offene
 *                         Forderungen, die niemand anmahnt.
 *
 *   Nicht verrechnete     sucht Scheine, die auf KEINER Rechnung stehen.
 *   Leistung              Fehlen die offenen Forderungen, erscheinen Scheine
 *                         als unverrechnet, die längst auf einer offenen
 *                         Rechnung stehen — eine falsche Anschuldigung.
 */
describe('Wenn die offenen Forderungen nicht kommen', () => {
  const alt = (tage: number) =>
    new Date(Date.now() - tage * 86_400_000).toISOString().slice(0, 10);

  it('sagt es, statt zu schweigen', async () => {
    listUnpaidInvoices.mockRejectedValueOnce(new Error('kein Netz'));
    zeige();
    expect(
      await screen.findByText(/offenen Forderungen konnten nicht geladen werden/),
    ).toBeInTheDocument();
  });

  /*
    UND ZIEHT BEIDE KARTEN EIN. Eine Karte, die auf unvollständiger Grundlage
    rechnet, ist schlimmer als keine — sie wird geglaubt.
  */
  /*
    SEIT P3 HÄNGT „NICHT VERRECHNETE LEISTUNG“ NICHT MEHR AN DEN FORDERUNGEN:
    die Datenbank sagt über alle Rechnungen, welche Scheine offen sind
    (`scheine_unverrechnet`). Fehlen die offenen Forderungen, ist die Liste
    trotzdem richtig — sie bleibt stehen; nur der Mahnlauf geht.
  */
  it('P3: die unverrechnete Leistung bleibt richtig, auch wenn die Forderungen fehlen', async () => {
    // Ein alter Schein, der bei geglückter Abfrage als unverrechnet gälte.
    alleScheine = [
      {
        id: 'alt', companyId: 'perl', projectNumber: '2026-042',
        customerName: 'Baumeister Gruber', datum: alt(90), status: 'Unterschrieben',
        abrechnung: 'Regie', zeiten: [], material: [],
        erstelltVonUid: 'm1', erstelltVonName: 'Max',
      } as WorkSheet & { id: string },
    ];
    listUnpaidInvoices.mockRejectedValueOnce(new Error('kein Netz'));
    zeige();

    await screen.findByText(/offenen Forderungen konnten nicht geladen werden/);
    expect(await screen.findByRole('heading', { name: /^Zu verrechnen \(1\)/ })).toBeInTheDocument();
  });

  it('zeigt beide Karten wieder, sobald die Abfrage durchgeht', async () => {
    alleScheine = [
      {
        id: 'alt', companyId: 'perl', projectNumber: '2026-042',
        customerName: 'Baumeister Gruber', datum: alt(90), status: 'Unterschrieben',
        abrechnung: 'Regie', zeiten: [], material: [],
        erstelltVonUid: 'm1', erstelltVonName: 'Max',
      } as WorkSheet & { id: string },
    ];
    zeige();

    expect(await screen.findByText(/^Zu verrechnen/)).toBeInTheDocument();
    expect(
      screen.queryByText(/offenen Forderungen konnten nicht geladen werden/),
    ).not.toBeInTheDocument();
  });
});

/*
  OHNE GRUNDLAGE KEINE ZAHL (V10, 13.11.2026; Auftrag 9.6 und 11.5). Kamen
  weder die Liste noch die offenen Forderungen, stand im Seitenkopf „Offen
  € 0,00“ und „Überfällig € 0,00“ — das liest sich wie „alles bezahlt“.
*/
describe('V10: Kennzahlen nach einem Ladefehler', () => {
  it('zeigt „nicht geladen“ statt einer Null, wenn Liste und Forderungen fehlen', async () => {
    listeWirft = true;
    listUnpaidInvoices.mockRejectedValueOnce(new Error('kein Netz'));
    zeige();
    await screen.findByText('Die Rechnungen konnten nicht geladen werden.');
    await waitFor(() => expect(screen.getAllByText('nicht geladen').length).toBeGreaterThanOrEqual(2));
    const offen = screen.getByText('Offen gesamt', { selector: '.lage-name' }).closest('li')!;
    expect(within(offen).getByText('nicht geladen')).toBeInTheDocument();
    expect(offen.textContent).not.toMatch(/0,00/);
    const ueber = screen.getByText('Überfällig', { selector: '.lage-name' }).closest('li')!;
    expect(ueber.textContent).not.toMatch(/0,00/);
  });

  // Gegenprobe: fehlt nur die Liste, rechnet der Stand aus den offenen Forderungen — eine echte Zahl.
  it('Gegenprobe: mit geladenen Forderungen bleibt die Zahl', async () => {
    listeWirft = true;
    offene = [{
      id: 'o1', companyId: 'perl', invoiceNumber: 'RE-2026-0001', projectNumber: '2026-042', customerName: 'Familie Huber',
      invoiceDate: '2026-08-20', dueDate: '2026-09-20', totalNetto: 100, totalVat: 20, totalBrutto: 120, paymentStatus: 'Offen',
    } as unknown as Invoice & { id: string }];
    zeige();
    await screen.findByText('Die Rechnungen konnten nicht geladen werden.');
    const offen = (await screen.findByText('Offen gesamt', { selector: '.lage-name' })).closest('li')!;
    await waitFor(() => expect(offen.textContent).toMatch(/120,00/));
    expect(within(offen).queryByText('nicht geladen')).toBeNull();
  });

  it('bietet „Erneut laden“ für die offenen Forderungen — gelingt es, verschwindet der Hinweis', async () => {
    listUnpaidInvoices.mockRejectedValueOnce(new Error('kein Netz'));
    zeige();
    const knopf = await waitFor(() => handlung({ name: 'Erneut laden' }));
    await userEvent.click(knopf);
    await waitFor(() => expect(screen.queryByText(/offenen Forderungen konnten nicht geladen werden/)).toBeNull());
  });
});

/**
 * Zahlungseingänge (Stufe 10.1).
 *
 * WAS ES VORHER GAB: einen Haken. Jemand stellte „Bezahlt" ein, und damit war
 * die Rechnung erledigt — ohne Datum, ohne Betrag, ohne Teilzahlung. Der
 * Mahnlauf rechnete danach weiter mit dem Bruttobetrag, und wer 400 von
 * 1.000 € überwiesen hatte, wurde über 1.000 € gemahnt.
 */
describe('Zahlungen erfassen', () => {
  const offeneRechnung = (p: Partial<Invoice> = {}): Invoice & { id: string } =>
    ({
      id: 'r-zahl',
      companyId: 'perl',
      invoiceNumber: 'RE-2026-0042',
      projectNumber: '2026-042',
      customerName: 'Familie Huber',
      invoiceDate: '2026-07-01',
      dueDate: '2026-07-15',
      totalNetto: 1000,
      totalVat: 200,
      totalBrutto: 1200,
      vatRate: 0.2,
      paymentStatus: 'Offen',
      ...p,
    }) as unknown as Invoice & { id: string };

  beforeEach(() => {
    erfassteZahlungen = [];
    bisherigeZahlungen = [];
  });

  it('schreibt Datum, Betrag und Art so, wie sie im Formular stehen', async () => {
    rechnungen = [offeneRechnung()];
    zeige();
    await screen.findByText(/RE-2026-0042/);

    await rechnungOeffnen('RE-2026-0042');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));

    /*
      DER OFFENE REST STEHT VORAUSGEFÜLLT DA. Er ist in den allermeisten
      Fällen der richtige Betrag; die Teilzahlung ist die Ausnahme und
      überschreibt ihn.
    */
    const betrag = await screen.findByLabelText(/^Betrag/);
    // D3-6: Komma und zwei Stellen wie jedes Betragsfeld, ohne Tausenderpunkt.
    expect((betrag as HTMLInputElement).value).toBe('1200,00');

    await userEvent.clear(betrag);
    await userEvent.type(betrag, '400');
    await userEvent.click(handlung({ name: 'Zahlung eintragen' }));

    await waitFor(() => expect(createZahlung).toHaveBeenCalled());
    expect(erfassteZahlungen[0]).toMatchObject({
      invoiceId: 'r-zahl',
      betrag: 400,
      art: 'Überweisung',
    });
    // Runde 3, G14 Gegenprobe: nach einem Eingang bleibt der Dialog für die nächste Zahlung offen.
    expect(await screen.findByText('Zahlung erfasst')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Betrag/)).toBeInTheDocument();
  });

  /*
    A11, V2 (Durchsicht 15.11.2026): nichts stieß das Abschließen an — auch
    nicht die bezahlte Schlussrechnung. Jetzt trägt die Meldung den Weg.
  */
  it('ist die Rechnung damit bezahlt, bietet die Meldung der Geschäftsführung „Baustelle abschließen“ an', async () => {
    // Abschließen darf die Führung — die Buchhaltung bekommt die Meldung wie bisher (siehe oben).
    const rolle = authWert.user.role;
    (authWert.user as { role: string }).role = 'Geschäftsführung';
    rechnungen = [offeneRechnung()];
    listZahlungen.mockImplementation(async () => [
      ...bisherigeZahlungen,
      ...erfassteZahlungen.map((z, i) => ({ id: `z${i}`, ...z })),
    ] as never);
    zeige();
    await screen.findByText(/RE-2026-0042/);
    await rechnungOeffnen('RE-2026-0042');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung eintragen' })));
    expect(await screen.findByText('Zahlung erfasst — RE-2026-0042 ist bezahlt')).toBeInTheDocument();
    expect(handlung({ name: 'Baustelle abschließen' })).toBeInTheDocument();
    listZahlungen.mockImplementation(async () => bisherigeZahlungen);
    (authWert.user as { role: string }).role = rolle;
  });

  it('sagt bei Bar und Karte, dass der Beleg aus der Registrierkasse kommt', async () => {
    rechnungen = [offeneRechnung()];
    zeige();
    await screen.findByText(/RE-2026-0042/);
    await rechnungOeffnen('RE-2026-0042');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
    const art = await screen.findByLabelText('Art');
    const satz = /Beleg für Bar- und Kartenzahlungen erteilt die Registrierkasse/;

    // Eine Überweisung ist kein Barumsatz: dort stünde der Satz nur im Weg.
    expect(screen.queryByText(satz)).not.toBeInTheDocument();
    await userEvent.selectOptions(art, 'Bar');
    expect(screen.getByText(satz)).toBeInTheDocument();
    await userEvent.selectOptions(art, 'Karte');
    expect(screen.getByText(satz)).toBeInTheDocument();
    await userEvent.selectOptions(art, 'Sonstiges');
    expect(screen.queryByText(satz)).not.toBeInTheDocument();
  });

  it('gleicht in der Frist den Rest als Skonto aus — nur mit Haken (B7)', async () => {
    // Zugesagt 2 % bis 08.09. (Systemzeit 01.09.): 1.176 € überwiesen, 24 € Skonto.
    rechnungen = [offeneRechnung({ skontoProzent: 2, skontoBis: '2026-09-08' })];
    createZahlungMitSkonto.mockClear();
    createZahlung.mockClear();
    zeige();
    await screen.findByText(/RE-2026-0042/);
    await rechnungOeffnen('RE-2026-0042');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
    expect(await screen.findByText(/Zugesagt: 2 %\s+Skonto \(€ 24,00\)/)).toBeInTheDocument();

    const betrag = await screen.findByLabelText(/^Betrag/);
    // Der volle Betrag lässt nichts auszugleichen.
    expect(screen.queryByLabelText(/als Skonto ausgleichen/)).not.toBeInTheDocument();
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '1176');
    await userEvent.click(await screen.findByLabelText('Den Rest von € 24,00 als Skonto ausgleichen'));
    await userEvent.click(handlung({ name: 'Zahlung eintragen' }));

    await waitFor(() => expect(createZahlungMitSkonto).toHaveBeenCalled());
    expect(createZahlungMitSkonto.mock.calls[0]).toEqual([
      'perl', expect.objectContaining({ betrag: 1176, art: 'Überweisung' }), 24,
    ]);
    expect(createZahlung).not.toHaveBeenCalled();
  });

  it('ohne Haken bleibt es eine gewöhnliche Teilzahlung', async () => {
    rechnungen = [offeneRechnung({ skontoProzent: 2, skontoBis: '2026-09-08' })];
    createZahlungMitSkonto.mockClear();
    createZahlung.mockClear();
    zeige();
    await screen.findByText(/RE-2026-0042/);
    await rechnungOeffnen('RE-2026-0042');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
    const betrag = await screen.findByLabelText(/^Betrag/);
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '1176');
    await screen.findByLabelText(/als Skonto ausgleichen/);
    await userEvent.click(handlung({ name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalled());
    expect(createZahlungMitSkonto).not.toHaveBeenCalled();
  });

  it('rechnet den Kopf nach einer Teilzahlung neu (Launch-Check, M14)', async () => {
    // Vorher stand nach 400 € weiter „offen € 1 200,00" über der Liste.
    rechnungen = [offeneRechnung()];
    listZahlungen.mockImplementation(async () =>
      erfassteZahlungen.map((z, i) => ({ id: `z${i}`, ...z })));
    zeige();
    await screen.findByText(/RE-2026-0042/);
    await rechnungOeffnen('RE-2026-0042');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
    const dialog = await screen.findByRole('dialog');
    // D3-T7: solange nichts eingegangen ist, steht der Betrag einmal da — dass nichts da ist, sagt der Satz unten.
    const stand = within(dialog).getByLabelText('Stand der Rechnung');
    expect(stand).toHaveTextContent(/^Rechnungsbetrag€ 1\s200,00$/);
    expect(within(dialog).getByText('Auf diese Rechnung ist noch nichts eingegangen.')).toBeInTheDocument();

    const betrag = await screen.findByLabelText(/^Betrag/);
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '400');
    await userEvent.click(handlung({ name: 'Zahlung eintragen' }));

    await waitFor(() => expect(stand).toHaveTextContent(/€ 1\s200,00Offen€ 800,00$/));
    listZahlungen.mockImplementation(async () => bisherigeZahlungen);
  });

  /*
    DIE ZEILE SAGT, WAS SCHON DA IST. Ohne diese Angabe müsste jemand die
    Rechnung öffnen, um zu sehen, warum der Mahnlauf einen anderen Betrag
    fordert als die Liste zeigt.
  */
  it('zeigt bei einer Teilzahlung, was bezahlt und was offen ist', async () => {
    rechnungen = [offeneRechnung({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 })];
    zeige();
    // Planlinie B2: bezahlt gegen den Betrag als Maßlinie, der Rest an der Marke.
    const linie = await screen.findByRole('img', { name: /^€\s400,00 bezahlt von €\s1\s200,00, €\s800,00 offen/ });
    expect(linie).toHaveClass('masslinie', 'masslinie-schmal');
    expect(within(linie).getByText(/400,00 bezahlt$/)).toBeInTheDocument();
    expect(within(linie).getByText(/800,00 offen$/)).toBeInTheDocument();
    // Seit 04.11.2026 beim Betrag, zu dem sie gehört — nicht im Text der Zeile.
    expect(linie.closest('.zeile-zahlen')).toHaveTextContent(/1\s200,00$/);
    expect(linie.closest('.zeile-meta')).toBeNull();
  });

  /*
    DIE RECHNUNGSZEILE MIT LUFT (Auftrag 04.11.2026: „bei Rechnungen ist
    alles sehr crowded, eng, viel Text“): gestapelt, jede Angabe in ihrer
    eigenen Zeile, Zustand und Betrag im Stand der Zeile.
  */
  it('die Zeile ist gestapelt: Angaben je in einer Zeile, Zustand und Betrag für sich', async () => {
    rechnungen = [offeneRechnung({ mahnstufe: 1, gemahntAm: '2026-07-20', mahnfrist: '2026-07-27' })];
    zeige();
    const zeile = (await screen.findByText(/RE-2026-0042/)).closest('li')!;
    expect(zeile).toHaveClass('zeile-gestapelt');
    const angaben = [...zeile.querySelectorAll('.zeile-meta .rechnung-angabe')].map((a) => a.textContent);
    expect(angaben).toHaveLength(2);
    expect(angaben[0]).toMatch(/^\d{2}\.\d{2}\.\d{4} · fällig \d{2}\.\d{2}\.\d{4}$/);
    expect(angaben[1]).toMatch(/^Zahlungserinnerung, Frist 27\.07\.2026$/);
    const stand = zeile.querySelector('.zeile-stand') as HTMLElement;
    expect(stand.querySelector('.zeile-zustand')).not.toBeNull();
    expect(stand.querySelector('.zeile-zahlen-betrag')).toHaveTextContent(/1\s200,00/);
    expect(stand.querySelector('.masslinie')).toBeNull();
    expect(zeile.querySelector('.zeile-aktionen .zeile-pfeil')).not.toBeNull();
  });

  it('Gegenprobe: vor dem Zahlungsziel bleibt die Maßlinie ohne Achtung und ohne „überfällig“', async () => {
    rechnungen = [offeneRechnung({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400, dueDate: '2099-12-31' })];
    zeige();
    const linie = await screen.findByRole('img', { name: /800,00 offen$/ });
    expect(linie).not.toHaveClass('masslinie-achtung');
    expect(linie.closest('li')).not.toHaveTextContent(/überfällig/);
  });

  /*
    GEMELDET: „nach einer Teilzahlung lässt sich nicht mehr mahnen". Mahnen
    ging — man sah nur nicht mehr, dass man sollte: das Abzeichen sagte
    „Teilbezahlt", und der Rest stand unter „Offen" statt „Überfällig".
  */
  it('führt eine angezahlte Rechnung nach Ablauf des Ziels als überfällig', async () => {
    rechnungen = [offeneRechnung({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400, dueDate: '2026-07-15' })];
    zeige();
    const linie = await screen.findByRole('img', { name: /€\s800,00 offen, überfällig$/ });
    expect(linie).toHaveClass('masslinie-achtung');
    // D3-P3: „Überfällig“ ist der Zustand der Zeile (V11: der eine), nicht grauer Text; dass ein Teil bezahlt ist, sagt die Maßlinie.
    const zeile = linie.closest('li')!;
    expect(within(zeile.querySelector('.zeile-zustand') as HTMLElement).getByText('Überfällig')).toBeInTheDocument();
    expect(zeile.querySelector('.zeile-zustand')).not.toHaveTextContent('Teilbezahlt');
    expect(zeile.querySelector('.zeile-meta')).not.toHaveTextContent(/überfällig/i);

    const kachel = screen.getAllByText('Überfällig').find((e) => e.classList.contains('lage-name'))!.parentElement!;
    expect(kachel).toHaveTextContent('€ 800,00');

    // Auch der Filter „Überfällig" zeigt sie.
    await userEvent.selectOptions(document.getElementById('invfilter')!, 'Überfällig');
    expect(screen.getByText(/RE-2026-0042/)).toBeInTheDocument();
    // Und die Zahlungserinnerung steht im Menü.
    await rechnungOeffnen('RE-2026-0042');
    expect(await waitFor(() => handlung({ name: /Zahlungserinnerung erzeugen/ }))).toBeInTheDocument();
  });

  /*
    Die Startseite verlinkt ihre Kachel „Überfällig" mit `?status=`. Ohne
    den Filter landete man in der vollen Liste und suchte selbst.
  */
  it('übernimmt den Filter aus der Adresse, mit der die Startseite hierher verlinkt', async () => {
    rechnungen = [
      offeneRechnung({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 }),
      offeneRechnung({ id: 'r-frisch', invoiceNumber: 'RE-2026-0043', dueDate: '2099-01-15' }),
    ];
    zeige('/invoices?status=%C3%9Cberf%C3%A4llig');
    expect(await screen.findByText(/RE-2026-0042/)).toBeInTheDocument();
    expect(screen.queryByText(/RE-2026-0043/)).toBeNull();
    expect((document.getElementById('invfilter') as HTMLSelectElement).value).toBe('Überfällig');
  });

  it('zeigt bei einem unbekannten Filter in der Adresse alle', async () => {
    rechnungen = [
      offeneRechnung({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 }),
      offeneRechnung({ id: 'r-frisch', invoiceNumber: 'RE-2026-0043', dueDate: '2099-01-15' }),
    ];
    zeige('/invoices?status=kaputt');
    expect(await screen.findByText(/RE-2026-0043/)).toBeInTheDocument();
    expect(screen.getByText(/RE-2026-0042/)).toBeInTheDocument();
    expect((document.getElementById('invfilter') as HTMLSelectElement).value).toBe('alle');
  });

  it('sagt nichts von überfällig, solange das Ziel noch läuft', async () => {
    rechnungen = [offeneRechnung({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400, dueDate: '2099-01-15' })];
    zeige();
    expect(await screen.findByText(/800,00 offen/)).not.toHaveTextContent(/überfällig/);
    const kachel = screen.getAllByText('Überfällig').find((e) => e.classList.contains('lage-name'))!.parentElement!;
    expect(kachel).toHaveTextContent('€ 0,00');
  });

  /*
    EINE STORNIERTE RECHNUNG MIT ZAHLUNG IST EIN GUTHABEN. Sie als „nichts
    offen" zu zeigen wäre richtig und würde trotzdem das Wesentliche
    verschweigen: der Betrieb schuldet dem Kunden Geld.
  */
  it('nennt das Guthaben nach einem Storno beim Namen', async () => {
    rechnungen = [offeneRechnung({ paymentStatus: 'Storniert', bezahltBetrag: 1200 })];
    zeige();
    expect(await screen.findByText(/Guthaben des Kunden/)).toBeInTheDocument();
  });

  /*
    DER HAKEN IST WEG, und das gehört geprüft: bliebe der Menüpunkt stehen,
    wäre er eine Sackgasse — die Datenbank weist den Schreibversuch ab.
  */
  it('bietet „Auf Bezahlt setzen“ nicht mehr an', async () => {
    rechnungen = [offeneRechnung()];
    zeige();
    await screen.findByText(/RE-2026-0042/);
    await rechnungOeffnen('RE-2026-0042');
    expect(screen.queryByRole('button', { name: /Auf „Bezahlt“ setzen/ })).toBeNull();
    expect(await waitFor(() => handlung({ name: 'Zahlung erfassen' }))).toBeInTheDocument();
  });
});

describe('Ohne Anzahlungen bleibt die Maske, wie sie war', () => {
  it('zeigt gar keine Auswahl der Rechnungsart', async () => {
    /*
      DER NORMALFALL, und er ist der häufigste: ein Betrieb, der schlicht
      Rechnungen stellt. Für ihn darf Stufe 10.2 nicht einmal sichtbar sein.
    */
    zeige();
    await neueRechnung();
    await screen.findByRole('combobox', { name: /Baustelle/ });
    expect(screen.queryByRole('combobox', { name: /Art der Rechnung/ })).toBeNull();
  });

  it('legt trotzdem eine Einzelrechnung an', async () => {
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).art).toBe('einzel');
  });
});

describe('Anzahlung, Teilrechnung, Schlussrechnung', () => {
  // Dieser Betrieb hat die Arten in den Einstellungen eingeschaltet.
  beforeEach(() => {
    authWert.company.rechnungsarten = true;
  });

  /** Eine bezahlte Anzahlung über 1.200 € brutto auf derselben Baustelle. */
  const ANZAHLUNG: Invoice & { id: string } = {
    id: 'a1',
    companyId: 'perl',
    invoiceNumber: 'RE-2026-1001',
    projectNumber: '2026-042',
    customerName: 'Familie Huber',
    invoiceDate: '2026-05-02',
    dueDate: '2026-05-16',
    art: 'anzahlung',
    totalNetto: 1000,
    totalVat: 200,
    totalBrutto: 1200,
    paymentStatus: 'Bezahlt',
  } as Invoice & { id: string };

  it('stellt eine Anzahlung ohne Stunden und ohne Belege zusammen', async () => {
    /*
      Eine Anzahlung ist Geld auf eine Leistung, die erst kommt. Nähme sie
      Stunden mit, wären die als verrechnet gesperrt, fielen aus der
      Schlussrechnung heraus — und der Abzug zöge sie ein zweites Mal ab.
    */
    const bestaetigen = await bisZurVorschau('anzahlung');
    expect(screen.getByDisplayValue('Anzahlung gemäß Vereinbarung')).toBeTruthy();
    expect(screen.queryByDisplayValue(/Facharbeiterstunden/)).toBeNull();

    /*
      Der Betrag steht auf null und ist zu setzen — über null Euro gibt es
      seit dem Prüflauf 25.09.2026 (P2-10) keine Rechnung.
    */
    expect(bestaetigen).toBeDisabled();
    const preis = screen.getByLabelText('Einzelpreis Position 1');
    await userEvent.clear(preis);
    await userEvent.type(preis, '1000');
    await waitFor(() => expect(bestaetigen).toBeEnabled());

    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const inv = lege.mock.calls[0][0] as Invoice;
    expect(inv.art).toBe('anzahlung');
    // Gesperrt wird nichts: die Liste, die mit der Rechnung zum Sperren geht, ist leer.
    expect(inv.linkedEntries).toEqual([]);
  });

  /*
    Testbericht 30.09.2026, M20: die Anzahlung als Anteil vom angenommenen
    Angebot, mit dem geplanten Zeitraum der Baustelle.
  */
  it('rechnet 30 % vom angenommenen Angebot und nimmt den geplanten Zeitraum', async () => {
    angebote = [{
      id: 'q7', quoteNumber: 'AN-2026-0012', status: 'Angenommen', quoteDate: '2026-09-01',
      positions: [], discount: null, subtotalNetto: 8183, totalNetto: 8183, totalVat: 1636.6, totalBrutto: 9819.6,
    }];
    PROJEKT.startDate = '2026-10-05';
    PROJEKT.endDate = '2026-10-23';
    const bestaetigen = await bisZurVorschau('anzahlung');
    expect(screen.getByDisplayValue('Anzahlung 30 % auf Angebot AN-2026-0012 vom 01.09.2026')).toBeInTheDocument();
    expect(screen.getByLabelText('Leistung voraussichtlich von')).toHaveValue('2026-10-05');
    expect(screen.getByLabelText('Leistung voraussichtlich bis')).toHaveValue('2026-10-23');

    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const inv = lege.mock.calls[0][0] as Invoice;
    // 30 % von 8.183,00 € netto — die Zahl aus dem Arbeitsauftrag.
    expect(inv.totalNetto).toBe(2454.9);
    expect(inv).toMatchObject({ leistungVon: '2026-10-05', leistungBis: '2026-10-23' });
  });

  it('nimmt einen anderen Anteil', async () => {
    angebote = [{
      id: 'q7', quoteNumber: 'AN-2026-0012', status: 'Angenommen', quoteDate: '2026-09-01',
      positions: [], discount: null, subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
    }];
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Art der Rechnung/ }), 'anzahlung');
    const feld = screen.getByLabelText('Anteil vom angenommenen Angebot (%)');
    await userEvent.clear(feld);
    await userEvent.type(feld, '50');
    await userEvent.click(handlung({ name: 'Anzahlung vorbereiten' }));
    expect(await screen.findByDisplayValue('Anzahlung 50 % auf Angebot AN-2026-0012 vom 01.09.2026')).toBeInTheDocument();
  });

  it('Gegenprobe: ohne angenommenes Angebot bleibt die Null, und es wird gesagt', async () => {
    angebote = [{
      id: 'q8', quoteNumber: 'AN-2026-0013', status: 'Versendet', quoteDate: '2026-09-01',
      positions: [], discount: null, subtotalNetto: 1000, totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
    }];
    PROJEKT.startDate = '2026-10-05';
    await bisZurVorschau('anzahlung');
    expect(screen.getByDisplayValue('Anzahlung gemäß Vereinbarung')).toBeInTheDocument();
    expect(screen.getByText(/kein angenommenes Angebot/)).toBeInTheDocument();
    // Nur ein Beginn ist kein Zeitraum — erfunden wird keiner.
    expect(screen.getByLabelText('Leistung voraussichtlich von')).toHaveValue('');
  });

  it('verlangt für die Anzahlung keinen Leistungszeitraum', async () => {
    // Die Leistung ist noch nicht erbracht — ein Datum wäre erfunden.
    await bisZurVorschau('anzahlung');
    expect(screen.queryByText(/Ohne Leistungszeitraum/)).toBeNull();
  });

  // Testbericht 30.09.2026, G16 — bei einer Anzahlung gibt es nichts nachzuweisen.
  it('bietet bei der Anzahlung keinen gesetzten Haken „Leistungsnachweis anhängen“ an (G16)', async () => {
    const bestaetigen = await bisZurVorschau('anzahlung');
    expect(screen.queryByRole('switch', { name: 'Leistungsnachweis anhängen' })).toBeNull();

    const preis = screen.getByLabelText('Einzelpreis Position 1');
    await userEvent.clear(preis);
    await userEvent.type(preis, '1000');
    await waitFor(() => expect(bestaetigen).toBeEnabled());
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    // Und auf dem Beleg steht keiner: es gibt keine Buchung, die er nachweisen könnte.
    const opts = pdfAusgabe.mock.calls[0][0] as { appendDetail?: boolean; assembled: { entries: unknown[] } };
    expect(opts.appendDetail && opts.assembled.entries.length > 0).toBeFalsy();
  });

  it('Gegenprobe: bei der Einzelrechnung steht der Haken da und ist gesetzt (G16)', async () => {
    await bisZurVorschau();
    expect(screen.getByRole('switch', { name: 'Leistungsnachweis anhängen' })).toBeChecked();
  });

  it('bietet die Anzahlung der Baustelle zum Abzug an und rechnet den Rest aus', async () => {
    derBaustelle = [ANZAHLUNG];
    await bisZurVorschau('schluss');

    // Bei der Schlussrechnung ist der Abzug gesetzt, ohne dass jemand klickt (K2).
    const haken = await screen.findByRole('checkbox', { name: /RE-2026-1001/ });
    expect(haken).toBeChecked();

    /*
      DIE STEUERFALLE: ohne Abzug stünde die Steuer der Anzahlung ein zweites
      Mal auf einem Beleg desselben Betriebs — und er schuldete sie zweimal
      (§ 11 Abs 12 UStG).
    */
    expect(screen.getByText(/Gesamtleistung brutto/)).toBeTruthy();
    expect(screen.getByText(/Restforderung brutto/)).toBeTruthy();
  });

  it('schreibt Forderung und Gesamtleistung getrennt in die Rechnung', async () => {
    /*
      Acht Stunden Facharbeit zu 65 € sind 520 € netto, 104 € USt, 624 €
      brutto. Die Anzahlung über 240 € brutto geht davon ab.
    */
    derBaustelle = [{ ...ANZAHLUNG, totalNetto: 200, totalVat: 40, totalBrutto: 240 }];
    const bestaetigen = await bisZurVorschau('schluss');
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001/ })).toBeChecked();
    await userEvent.click(bestaetigen);

    await waitFor(() => expect(lege).toHaveBeenCalled());
    const inv = lege.mock.calls[0][0] as Invoice;
    expect(inv.art).toBe('schluss');
    /*
      DIE FORDERUNG IST DER REST, die Gesamtleistung steht daneben. An
      `total*` hängen offene Posten, Mahnlauf und Zahlungsstand: stünde dort
      die volle Leistung, mahnte der Betrieb 624 € ein, von denen 240 €
      längst bezahlt sind.
    */
    expect(inv.totalNetto).toBe(320);
    expect(inv.totalVat).toBe(64);
    expect(inv.totalBrutto).toBe(384);
    expect(inv.gesamtNetto).toBe(520);
    expect(inv.gesamtVat).toBe(104);
    expect(inv.gesamtBrutto).toBe(624);
    expect(inv.vorrechnungen).toEqual([
      {
        invoiceId: 'a1',
        invoiceNumber: 'RE-2026-1001',
        invoiceDate: '2026-05-02',
        netto: 200,
        vat: 40,
        brutto: 240,
      },
    ]);
  });

  /*
    PRÜFLAUF 25.09.2026, P2-08. Eine Schlussrechnung mit Übergang der
    Steuerschuld zog die Anzahlung MIT Umsatzsteuer samt Steuer ab — die
    Restforderung war um die Steuer zu niedrig. Solche Anzahlungen werden
    nicht mehr angeboten, sondern benannt.
  */
  it('bietet bei Reverse Charge keine Anzahlung mit USt zum Abzug an', async () => {
    derBaustelle = [ANZAHLUNG];
    const bestaetigen = await bisZurVorschau('schluss');
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU11112222');

    expect(screen.queryByRole('checkbox', { name: /RE-2026-1001/ })).toBeNull();
    expect(screen.getByText(/Nicht abziehbar, weil mit Umsatzsteuer/)).toHaveTextContent('RE-2026-1001');

    await waitFor(() => expect(bestaetigen).toBeEnabled());
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).vorrechnungen).toBeUndefined();
  });

  /*
    DURCHSICHT 23.11.2026, G-14: eine Anzahlung mit anderem Steuersatz wird
    wie eine mit anderer Steuerbehandlung benannt statt angeboten — und ist
    keine Pflicht; sonst verlangte die eine Stelle den Abzug, die andere
    verböte ihn.
  */
  it('bietet eine Anzahlung mit anderem Steuersatz nicht an, sondern nennt sie — die Schlussrechnung geht ohne sie', async () => {
    derBaustelle = [{ ...ANZAHLUNG, vatRate: 0, totalVat: 0, totalBrutto: 1000 }];
    const bestaetigen = await bisZurVorschau('schluss');
    expect(await screen.findByText(/Nicht abziehbar, weil mit anderem Steuersatz/)).toHaveTextContent('RE-2026-1001 (0 %)');
    expect(screen.queryByRole('checkbox', { name: /RE-2026-1001/ })).toBeNull();
    await waitFor(() => expect(bestaetigen).toBeEnabled());
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).vorrechnungen).toBeUndefined();
  });

  it('bleibt gleich: eine Anzahlung ohne gespeicherten Satz zählt mit dem Satz des Betriebs und wird abgezogen', async () => {
    derBaustelle = [{ ...ANZAHLUNG, vatRate: undefined }];
    await bisZurVorschau('schluss');
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001/ })).toBeChecked();
    expect(screen.queryByText(/anderem Steuersatz/)).toBeNull();
  });

  it('eine schon gewählte Anzahlung fällt heraus, wenn danach Reverse Charge angehakt wird', async () => {
    derBaustelle = [ANZAHLUNG];
    await bisZurVorschau('schluss');
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001/ })).toBeChecked();
    expect(screen.getByText(/Restforderung brutto/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    expect(screen.queryByText(/Restforderung brutto/)).toBeNull();
  });

  /*
    TESTBERICHT 30.09.2026, K2: RE-2026-1502 ging ohne die Anzahlung hinaus,
    weil das Häkchen nicht gesetzt war. Bei der Schlussrechnung ist der Abzug
    jetzt Pflicht — vorausgewählt und nicht abwählbar.
  */
  it('bei der Schlussrechnung ist die Anzahlung abgezogen und lässt sich nicht abwählen', async () => {
    // Kleiner als die Leistung im Test (624 € brutto) — sonst wäre es eine Gutschrift.
    derBaustelle = [{ ...ANZAHLUNG, totalNetto: 200, totalVat: 40, totalBrutto: 240 }];
    const bestaetigen = await bisZurVorschau('schluss');
    const haken = await screen.findByRole('checkbox', { name: /RE-2026-1001.*wird abgezogen/ });
    expect(haken).toBeChecked();
    expect(haken).toBeDisabled();
    await userEvent.click(haken);
    expect(haken).toBeChecked();

    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).vorrechnungen?.map((v) => v.invoiceId)).toEqual(['a1']);
  });

  it('bei der Teilrechnung bleibt der Abzug eine Wahl (Gegenprobe)', async () => {
    derBaustelle = [ANZAHLUNG];
    await bisZurVorschau('teil');
    const haken = await screen.findByRole('checkbox', { name: /RE-2026-1001/ });
    expect(haken).not.toBeChecked();
    expect(haken).toBeEnabled();
  });

  it('eine Reverse-Charge-Anzahlung passt zu einer Reverse-Charge-Schlussrechnung', async () => {
    derBaustelle = [{ ...ANZAHLUNG, reverseCharge: true, totalVat: 0, totalBrutto: 1000 }];
    await bisZurVorschau('schluss');
    // Ohne Haken passt sie nicht …
    expect(screen.queryByRole('checkbox', { name: /RE-2026-1001/ })).toBeNull();
    // … mit Haken schon.
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001/ })).toBeInTheDocument();
  });

  /*
    DURCHSICHT 09.11.2026: „Rechnung (ganze Leistung)“ auf einer Baustelle mit
    offener Anzahlung zog nichts ab und sagte nichts — die Steuer der
    Anzahlung stand ein zweites Mal auf einem Beleg.
  */
  it('warnt bei der Rechnung über die ganze Leistung vor der nicht abgezogenen Anzahlung', async () => {
    derBaustelle = [ANZAHLUNG];
    const bestaetigen = await bisZurVorschau();
    expect(await screen.findByText(/Auf dieser Baustelle ist die Anzahlung RE-2026-1001 noch nicht abgezogen\./))
      .toBeInTheDocument();
    // Eine Warnung, keine Sperre.
    expect(bestaetigen).toBeEnabled();
  });

  it('„Als Schlussrechnung stellen“ stellt die Art um — dort ist die Anzahlung abgezogen', async () => {
    derBaustelle = [{ ...ANZAHLUNG, totalNetto: 200, totalVat: 40, totalBrutto: 240 }];
    await bisZurVorschau();
    await userEvent.click(await waitFor(() => handlung({ name: 'Als Schlussrechnung stellen' })));
    expect(screen.getByRole('combobox', { name: /Art der Rechnung/ })).toHaveValue('schluss');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001.*wird abgezogen/ })).toBeChecked();
    expect(screen.queryByText(/noch nicht abgezogen/)).toBeNull();
  });

  it('nennt auch eine nicht abgezogene Teilrechnung', async () => {
    derBaustelle = [{ ...ANZAHLUNG, id: 't1', invoiceNumber: 'RE-2026-1002', art: 'teil' }, ANZAHLUNG];
    await bisZurVorschau();
    expect(await screen.findByText(
      /sind die Teilrechnung RE-2026-1002 und die Anzahlung RE-2026-1001 noch nicht abgezogen/,
    )).toBeInTheDocument();
  });

  it('Gegenprobe: ohne offene Anzahlung und bei der Schlussrechnung steht kein Hinweis', async () => {
    derBaustelle = [];
    await bisZurVorschau();
    expect(screen.queryByText(/noch nicht abgezogen/)).toBeNull();
    cleanup();
    derBaustelle = [{ ...ANZAHLUNG, totalNetto: 200, totalVat: 40, totalBrutto: 240 }];
    await bisZurVorschau('schluss');
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001/ })).toBeChecked();
    expect(screen.queryByText(/noch nicht abgezogen/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Als Schlussrechnung stellen' })).toBeNull();
  });

  it('Gegenprobe: eine freiwillig abziehbare Einzelrechnung ist keine offene Anzahlung', async () => {
    derBaustelle = [{ ...ANZAHLUNG, art: 'einzel' }];
    await bisZurVorschau();
    expect(screen.queryByText(/noch nicht abgezogen/)).toBeNull();
  });

  it('lässt Art und Abzug beim erneuten Drucken nicht verschwinden', async () => {
    /*
      Der zweite Druck muss denselben Beleg ergeben wie der erste. Bekäme das
      PDF die Forderung statt der Gesamtleistung, zöge es ein zweites Mal ab —
      und über derselben Nummer stünde ein anderer Betrag.
    */
    rechnungen = [
      {
        id: 's1',
        companyId: 'perl',
        invoiceNumber: 'RE-2026-1050',
        projectNumber: '2026-042',
        customerName: 'Familie Huber',
        invoiceDate: '2026-09-01',
        dueDate: '2026-09-15',
        art: 'schluss',
        totalNetto: 2000, totalVat: 400, totalBrutto: 2400,
        gesamtNetto: 3000, gesamtVat: 600, gesamtBrutto: 3600,
        vorrechnungen: [
          { invoiceId: 'a1', invoiceNumber: 'RE-2026-1001', invoiceDate: '2026-05-02', netto: 1000, vat: 200, brutto: 1200 },
        ],
        positions: [{ label: 'Facharbeiterstunden', qty: 40, unit: 'h', unitPrice: 75, netto: 3000 }],
        paymentStatus: 'Offen',
      } as Invoice & { id: string },
    ];
    zeige();
    await screen.findByText(/RE-2026-1050/);
    await rechnungOeffnen('RE-2026-1050');
    await userEvent.click(await waitFor(() => handlung({ name: 'PDF laden' })));

    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    const opts = pdfAusgabe.mock.calls[0][0] as {
      art: string;
      vorrechnungen: unknown[];
      assembled: { totalBrutto: number };
    };
    expect(opts.art).toBe('schluss');
    expect(opts.vorrechnungen).toHaveLength(1);
    // Die VOLLE Leistung — den Rest rechnet das PDF selbst.
    expect(opts.assembled.totalBrutto).toBe(3600);
  });

  it('lässt keine Rechnung anlegen, die ins Minus liefe', async () => {
    /*
      Das wäre eine negative Rechnung: Zahlungsstand, offene Posten und Mahnlauf
      rechnen alle mit einer Forderung, die man begleichen kann. Auf null
      gekappt verschwände der Betrag, den der Betrieb zurückschuldet.
    */
    derBaustelle = [{ ...ANZAHLUNG, totalNetto: 10000, totalVat: 2000, totalBrutto: 12000 }];
    const bestaetigen = await bisZurVorschau('schluss');
    await userEvent.click(await screen.findByRole('checkbox', { name: /RE-2026-1001/ }));

    const meldung = screen.getByText(/Die Abzüge übersteigen die Gesamtleistung um/).closest('[role="alert"]') as HTMLElement;
    expect(meldung).toBeTruthy();
    expect((bestaetigen as HTMLButtonElement).disabled).toBe(true);

    /*
      DER WEG STATT „KANN DIE APP NICHT“ (G-10, Paket 24), seit es sie gibt
      über die Rechnungskorrektur. Gegenprobe: vorher führten vier Schritte
      über Storno und Neuausstellung.
    */
    expect(meldung).toHaveTextContent('Zuerst eine abgezogene Rechnung mit einer Rechnungskorrektur mindern');
    expect(screen.queryByText(/kann diese App noch nicht/)).toBeNull();
    await userEvent.click(within(meldung).getByRole('button', { name: 'Anzeigen' }));
    const schritte = within(meldung).getAllByRole('listitem').map((l) => l.textContent);
    expect(schritte).toHaveLength(3);
    expect(schritte[0]).toContain('Rechnungskorrektur ausstellen');
    expect(schritte[1]).toContain('Guthaben daran zurückzahlen');
    // Der Sprung öffnet die Anzahlungsrechnung — die begonnene Schlussrechnung bleibt darunter stehen.
    await userEvent.click(screen.getByRole('button', { name: 'RE-2026-1001 öffnen' }));
    const fenster = await screen.findByRole('dialog', { name: /RE-2026-1001/ });
    await userEvent.click(within(fenster).getAllByRole('button', { name: /schließen/i })[0]);
    expect(screen.getByText(/Die Abzüge übersteigen die Gesamtleistung um/)).toBeInTheDocument();
  });

  /*
    DURCHSICHT 23.11.2026, G-3: der Haftrücklass rechnet von der ganzen
    Leistung, und die Deckungsrücklässe der Teilrechnungen werden fällig.
  */
  it('der Haftrücklass rechnet samt den Teilrechnungen, danach werden deren Deckungsrücklässe angeboten', async () => {
    vi.mocked(ruecklassFaelligStellen).mockClear();
    const teil = {
      ...ANZAHLUNG, art: 'teil' as const, linkedEntries: ['z9'], totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
      paymentStatus: 'Teilbezahlt' as const, bezahltBetrag: 1140,
      ruecklassArt: 'deckung' as const, ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2027-06-30',
    };
    derBaustelle = [teil];
    const knopf = await bisZurVorschau('schluss');
    await userEvent.click(screen.getByLabelText('Haftrücklass einbehalten'));
    // Vorgabe ohne Einstellung: 2 % vom Brutto (K-2).
    expect(screen.getByLabelText('Rücklass (%)')).toHaveValue('2');
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const r = lege.mock.calls[0][0] as Invoice;
    expect(r.ruecklassGrundlage).toBe(cent(1200 + r.totalBrutto));
    expect(r.ruecklassBetrag).toBe(cent((r.ruecklassGrundlage ?? 0) * 0.02));
    expect(r.ruecklassBasis).toBe('brutto');
    const dialog = within(await screen.findByRole('dialog', { name: 'Deckungsrücklässe fällig stellen?' }));
    expect(dialog.getByText(/RE-2026-1001: €\s60,00, bisher fällig am 30\.06\.2027/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Fällig stellen' }));
    await waitFor(() => expect(ruecklassFaelligStellen).toHaveBeenCalledWith([teil.id], '2026-09-15'));
  });

  it('die Vorschau nennt die Grundlage; ohne offenen Deckungsrücklass kommt keine Frage', async () => {
    derBaustelle = [{ ...ANZAHLUNG, art: 'teil', linkedEntries: ['z9'], totalNetto: 1000, totalVat: 200, totalBrutto: 1200 }];
    const knopf = await bisZurVorschau('schluss');
    await userEvent.click(screen.getByLabelText('Haftrücklass einbehalten'));
    const zahlung = screen.getByRole('region', { name: 'Zahlung' });
    expect(within(zahlung).getByText('Rücklass').nextElementSibling?.textContent).toMatch(/^Haftrücklass 2 % von €\s[\d.\s]+,\d\d brutto \(ganze Leistung samt Teilrechnungen\): €/);
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(screen.queryByRole('dialog', { name: /Deckungsrückl/ })).toBeNull();
  });

  it('bietet keine Rechnung an, die Belege verbraucht hat', async () => {
    // Ihre Stunden sind gesperrt und stehen in dieser Rechnung gar nicht mehr
    // — ein Abzug zöge sie ein zweites Mal ab.
    derBaustelle = [{ ...ANZAHLUNG, art: 'teil', linkedEntries: ['z9'] }];
    await bisZurVorschau('schluss');
    expect(await screen.findByText(/keine Anzahlung, die nicht schon abgezogen wäre/)).toBeTruthy();
  });

  it('fällt auf die Einzelrechnung zurück, wenn der Betrieb die Arten abdreht', async () => {
    /*
      Die Einstellung kann sich ändern, während jemand eine Rechnung
      vorbereitet — sie kommt aus den Betriebsdaten und nicht aus dieser
      Maske. Bliebe die Auswahl dann im Zustand stehen, entstünde ein Beleg
      über eine Einstellung, die es nicht mehr gibt. Deshalb ist die Art
      ABGELEITET und nicht bloss ausgeblendet.
    */
    const { rerender } = zeige();
    await neueRechnung();
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: /Baustelle/ }),
      '2026-042',
    );
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: /Art der Rechnung/ }),
      'anzahlung',
    );

    authWert.company.rechnungsarten = false;
    rerender(
      <MemoryRouter>
        <ToastProvider>
          <InvoicesView />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByRole('combobox', { name: /Art der Rechnung/ })).toBeNull();
    // Der Knopf heisst wieder wie bei einer gewöhnlichen Rechnung.
    expect(handlung({ name: 'Positionen zusammenstellen' })).toBeTruthy();
  });

  it('meldet es, wenn die bisherigen Rechnungen nicht geladen werden konnten', async () => {
    /*
      Stillschweigen wäre hier das Teuerste: eine Schlussrechnung ohne ihre
      Anzahlungen sieht vollständig aus und weist dieselbe Steuer zweimal aus.
    */
    /*
      Seit dem Prüflauf 25.09.2026 (P2-03) entsteht dann gar keine Vorschau:
      dieselbe Abfrage sagt auch, welches Material schon verrechnet ist.
      Gemeldet wird es weiterhin — nur eben vor dem Zusammenstellen.
    */
    baustellenAbfrageWirft = true;
    authWert.company.rechnungsarten = true;
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Art der Rechnung/ }), 'schluss');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    expect(await screen.findByText(/konnten nicht geladen werden/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull();
  });
});

describe('Rechnungen suchen — über alle, nicht nur die geladenen', () => {
  const rechnung = (id: string, nummer: string, kunde: string) =>
    ({
      id, invoiceNumber: nummer, projectNumber: '2025-007', customerName: kunde,
      invoiceDate: '2025-03-10', dueDate: '2025-03-24', positions: [], totalNetto: 100, totalVat: 20,
      totalBrutto: 120, vatRate: 0.2, paymentStatus: 'Bezahlt',
    }) as unknown as Invoice & { id: string };

  it('steht immer da und findet auch eine Rechnung, die nicht geladen ist', async () => {
    rechnungen = [rechnung('neu', 'RE-2026-1010', 'Familie Maier')];
    suchTreffer = [rechnung('alt', 'RE-2025-1001', 'Familie Huber')];
    zeige();
    await userEvent.type(await screen.findByLabelText('Suche'), 'Huber');
    expect(await waitFor(() => handlung({ name: 'Familie Huber RE-2025-1001' }))).toBeInTheDocument();
    expect(suche).toHaveBeenLastCalledWith('perl', 'Huber');
    expect(screen.queryByRole('button', { name: 'Familie Maier RE-2026-1010' })).not.toBeInTheDocument();
  });

  /*
    Paket 29, L2: geholt werden die Kunden der gezeigten Rechnungen; eine über
    die Suche geöffnete gehörte nicht dazu. Gegenprobe (gesehen): am Stand davor
    steht im Fenster „Beim Kunden ist keine Adresse hinterlegt“.
  */
  describe('eine ältere, bezahlte Rechnung per Mail', () => {
    const alt = { ...rechnung('alt', 'RE-2025-1001', 'Familie Huber'), customerId: 'k-huber' };
    const oeffnen = async () => {
      rechnungen = [rechnung('neu', 'RE-2026-1010', 'Familie Maier')];
      suchTreffer = [alt];
      // Der Beleg kommt beim Öffnen einzeln, auch wenn die Rechnung in keiner geladenen Liste steht.
      listInvoicesByIds.mockResolvedValueOnce([alt]);
      zeige('/invoices?suche=RE-2025-1001');
      await rechnungOeffnen('RE-2025-1001');
      await userEvent.click(await waitFor(() => handlung({ name: 'Per Mail senden …' })));
    };

    it('das Fenster belegt die Adresse des Kunden vor', async () => {
      kunden = [{ id: 'k-huber', name: 'Familie Huber', email: 'huber@example.at' }];
      await oeffnen();
      const fenster = within(await screen.findByRole('dialog', { name: /per Mail/ }));
      expect(fenster.getByLabelText(/^An/)).toHaveValue('huber@example.at');
      expect(fenster.queryByText(/keine Adresse hinterlegt/)).toBeNull();
    });

    it('gleich geblieben: hat der Kunde keine Adresse, steht das da', async () => {
      kunden = [{ id: 'k-huber', name: 'Familie Huber' }];
      await oeffnen();
      expect(within(await screen.findByRole('dialog', { name: /per Mail/ })).getByText(/Beim Kunden ist keine Adresse hinterlegt/)).toBeInTheDocument();
    });

    it('lässt sich der Kunde nicht laden, öffnet sich kein Fenster mit falscher Auskunft', async () => {
      const db = await import('@/lib/db/customers');
      kunden = [];
      const wieBisher = vi.mocked(db.listCustomersByIds).getMockImplementation()!;
      vi.mocked(db.listCustomersByIds).mockRejectedValue(new Error('Kunde nicht erreichbar'));
      try {
        await oeffnen();
        expect(await screen.findByText('Kunde nicht erreichbar')).toBeInTheDocument();
        expect(screen.queryByRole('dialog', { name: /per Mail/ })).toBeNull();
      } finally {
        vi.mocked(db.listCustomersByIds).mockImplementation(wieBisher);
      }
    });
  });

  it('nimmt den Suchbegriff aus der Adresse — so verlinkt die Kundenakte', async () => {
    suchTreffer = [rechnung('alt', 'RE-2025-1001', 'Familie Huber')];
    zeige('/invoices?suche=RE-2025-1001');
    expect(await screen.findByLabelText('Suche')).toHaveValue('RE-2025-1001');
    expect(await waitFor(() => handlung({ name: 'Familie Huber RE-2025-1001' }))).toBeInTheDocument();
  });

  /*
    „SUCHEN ODER SPRINGEN“ AUF DER OFFENEN SEITE (C3, E91): wer in den
    Rechnungen steht und eine andere Nummer sucht, bekam die alte Suche
    weiter angezeigt — der Begriff kam nur beim ersten Aufbau aus der Adresse.
  */
  it('übernimmt eine neue Nummer aus der Adresse auch auf der offenen Seite und öffnet die Rechnung', async () => {
    suchTreffer = [rechnung('alt', 'RE-2025-1001', 'Familie Huber'), rechnung('b', 'RE-2025-1002', 'Gasthof Post')];
    let springen: (ziel: string) => void = () => undefined;
    function Springer() {
      springen = useNavigate();
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/invoices?suche=RE-2025-1001']}>
        <ToastProvider>
          <Springer />
          <InvoicesView />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByLabelText('Suche')).toHaveValue('RE-2025-1001');
    act(() => springen('/invoices?suche=RE-2025-1002&oeffnen=b'));
    await waitFor(() => expect(screen.getByLabelText('Suche')).toHaveValue('RE-2025-1002'));
    await waitFor(() => expect(suche).toHaveBeenLastCalledWith('perl', 'RE-2025-1002'));
    expect(await screen.findByRole('dialog', { name: /^Rechnung RE-2025-1002/ })).toBeInTheDocument();
  });

  it('sagt, wenn die Suche nicht erreichbar ist — und sucht im Geladenen', async () => {
    sucheWirft = true;
    rechnungen = [rechnung('neu', 'RE-2026-1010', 'Familie Maier')];
    zeige();
    await userEvent.type(await screen.findByLabelText('Suche'), 'Maier');
    expect(await screen.findByText(/Suche über alle Rechnungen ist gerade nicht erreichbar/)).toBeInTheDocument();
    expect(handlung({ name: 'Familie Maier RE-2026-1010' })).toBeInTheDocument();
  });
});


/**
 * LAUNCH-CHECK 25.09.2026, K3: eine Pauschalbaustelle (Angebot 275 € netto)
 * bekam eine Stundenrechnung über 6 h × 65 €. Das Angebot ist die Rechnung.
 */
describe('Pauschalbaustelle', () => {
  const ANGEBOT = {
    id: 'q1', quoteNumber: 'AN-2026-0003', status: 'Angenommen', quoteDate: '2026-08-01',
    positions: [
      { label: 'Heizkörper tauschen', qty: 1, unit: 'Pauschale', unitPrice: 200, netto: 200 },
      { label: 'Arbeitszeit', qty: 1, unit: 'h', unitPrice: 75, netto: 75 },
    ],
    discount: null, subtotalNetto: 275, totalNetto: 275, totalVat: 55, totalBrutto: 330,
  };

  it('übernimmt das angenommene Angebot statt der Stunden', async () => {
    PROJEKT.billingMode = 'Pauschal';
    angebote = [ANGEBOT];
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();
    expect(screen.getByDisplayValue('Heizkörper tauschen')).toBeInTheDocument();
    expect(screen.getByText(/Positionen kommen aus dem Angebot AN-2026-0003 \(€ 275,00 netto\)/)).toBeInTheDocument();
    // Weder die gebuchten 8 Stunden noch das Material des Scheins als eigene Zeile.
    expect(screen.queryByDisplayValue('Eckventil 1/2 Zoll')).toBeNull();
    expect(screen.queryByDisplayValue(/Facharbeiter/)).toBeNull();
  });

  it.each(['Pauschal', 'Einheitspreis'] as const)('%s schon verrechnet: der Hinweis nennt nur Wege, die es gibt', async (art) => {
    PROJEKT.billingMode = art;
    angebote = [ANGEBOT];
    derBaustelle = [{ id: 'r1', invoiceNumber: 'RE-2026-1002', projectNumber: '2026-042', paymentStatus: 'Offen' } as Invoice & { id: string }];
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    const satz = await screen.findByText(/ist mit RE-2026-1002 bereits verrechnet/);
    expect(satz).toHaveTextContent('wer die Baustelle in der Akte auf „Regie“ stellt — oder RE-2026-1002 stornieren und neu ausstellen.');
    expect(satz).not.toHaveTextContent('nach Vereinbarung');
  });

  it('bietet die Pauschale nicht ein zweites Mal an', async () => {
    PROJEKT.billingMode = 'Pauschal';
    angebote = [ANGEBOT];
    derBaustelle = [{ id: 'r1', invoiceNumber: 'RE-2026-1002', projectNumber: '2026-042', paymentStatus: 'Offen' } as Invoice & { id: string }];
    zeige();
    await neueRechnung();
    const auswahl = await screen.findByRole('combobox', { name: /Baustelle/ });
    await userEvent.selectOptions(auswahl, '2026-042');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    expect(await screen.findByText(/Pauschale ist mit RE-2026-1002 bereits verrechnet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull();
  });

  it('ohne angenommenes Angebot steht eine Null da, die ausgefüllt werden will', async () => {
    PROJEKT.billingMode = 'Pauschal';
    await bisZurVorschau();
    expect(screen.getByDisplayValue('Pauschale gemäß Vereinbarung')).toBeInTheDocument();
    expect(screen.getByText(/ohne angenommenes Angebot/)).toBeInTheDocument();
  });

  /*
    TESTBERICHT 30.09.2026, M16 — Einheitspreis nach Aufmaß: Positionen und
    Preise aus dem Angebot, die Mengen nach Aufmaß.
  */
  it('Einheitspreis: Positionen und Preise aus dem Angebot, Mengen nach Aufmaß', async () => {
    PROJEKT.billingMode = 'Einheitspreis';
    angebote = [ANGEBOT];
    scheine = [SCHEIN];
    katalog = KATALOG;
    await bisZurVorschau();
    expect(screen.getByDisplayValue('Heizkörper tauschen')).toBeInTheDocument();
    expect(screen.getByText(/Einheitspreisbaustelle: Positionen und Einheitspreise kommen aus dem Angebot AN-2026-0003/)).toBeInTheDocument();
    expect(screen.getByText(/Mengen bitte nach Aufmaß eintragen/)).toBeInTheDocument();
    // Die Stunden und das Material des Scheins stehen nicht als eigene Zeile da.
    expect(screen.queryByDisplayValue('Eckventil 1/2 Zoll')).toBeNull();
    expect(screen.queryByText(/Pauschalbaustelle/)).toBeNull();
  });

  /*
    TESTBERICHT 30.09.2026, M18 — Titel, Text und Positionsrabatt des
    Angebots gehen in die Rechnung mit: angezeigt, nachgerechnet, gespeichert.
  */
  it('übernimmt Titel, Text und Positionsrabatt aus dem Angebot (M18)', async () => {
    PROJEKT.billingMode = 'Pauschal';
    angebote = [{
      ...ANGEBOT,
      positions: [
        { art: 'titel', label: 'Bad', qty: 0, unit: '', unitPrice: 0, netto: 0 },
        { label: 'Waschtisch', qty: 2, unit: 'Stk', unitPrice: 100, netto: 180, rabattProzent: 10 },
        { art: 'text', label: 'Fliesen bauseits', qty: 0, unit: '', unitPrice: 0, netto: 0 },
      ],
      subtotalNetto: 180, totalNetto: 180, totalVat: 36, totalBrutto: 216,
    }];
    await bisZurVorschau();
    expect(screen.getByLabelText('Titel 1')).toHaveValue('Bad');
    expect(screen.getByLabelText('Text 3')).toHaveValue('Fliesen bauseits');
    expect(screen.getByText(/abzüglich 10 % Rabatt \(aus dem Angebot\)/)).toBeInTheDocument();
    // Titel und Text haben keine Menge und keinen Preis.
    expect(screen.queryByLabelText('Menge Position 1')).toBeNull();

    // Die Menge ändern: der Rabatt rechnet mit — 3 × 100 € abzüglich 10 %.
    const menge = screen.getByLabelText('Menge Position 2');
    await userEvent.clear(menge);
    await userEvent.type(menge, '3');
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const r = lege.mock.calls[0][0] as { positions: Array<Record<string, unknown>>; totalNetto: number };
    expect(r.positions.map((x) => [x.art ?? 'position', x.netto])).toEqual([['titel', 0], ['position', 270], ['text', 0]]);
    expect(r.positions[1].rabattProzent).toBe(10);
    expect(r.totalNetto).toBe(270);
  });

  it('eine Regiebaustelle rechnet weiter die Stunden', async () => {
    PROJEKT.billingMode = 'Regie';
    angebote = [ANGEBOT];
    await bisZurVorschau();
    expect(screen.getByDisplayValue(/Facharbeiterstunden/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Heizkörper tauschen')).toBeNull();
    expect(screen.queryByText(/Pauschalbaustelle/)).toBeNull();
  });
});


/**
 * LAUNCH-CHECK 25.09.2026, M1: nur der Firmenname war Pflicht, und
 * RE-2026-1500 ging ohne Anschrift des Ausstellers hinaus.
 */
describe('Der Aussteller auf der Rechnung', () => {
  afterEach(() => {
    authWert.company.addressLine = 'Hauptstraße 1 · 2700 Wiener Neustadt';
  });

  it('ohne Anschrift des Betriebs keine Rechnung', async () => {
    authWert.company.addressLine = undefined;
    const bestaetigen = await bisZurVorschau();
    expect(screen.getByText(/Anschrift des Betriebs fehlt/)).toBeInTheDocument();
    // Die Buchhaltung darf die Firmendaten nicht ändern — sie bekommt den Weg gesagt.
    expect(screen.getByText(/Die Geschäftsführung trägt sie in den Firmendaten ein/)).toBeInTheDocument();
    expect(bestaetigen).toBeDisabled();
  });

  it('mit Anschrift geht es wie immer', async () => {
    const bestaetigen = await bisZurVorschau();
    expect(screen.queryByText(/Anschrift des Betriebs fehlt/)).toBeNull();
    expect(bestaetigen).toBeEnabled();
  });
});

/**
 * LAUNCH-CHECK 25.09.2026, M13: die Kennzahl „Bezahlt" zählte die 200 € auf
 * der stornierten RE-2026-1500 mit — Geld, das dem Kunden als Guthaben
 * zurückgehört.
 */
describe('Die Kennzahl „Bezahlt“', () => {
  it('zählt kein Guthaben — weder auf einem Storno noch als Überzahlung', async () => {
    rechnungen = [
      { id: 's', invoiceNumber: 'RE-2026-1500', projectNumber: '2026-042', customerName: 'Max', paymentStatus: 'Storniert', totalBrutto: 504, bezahltBetrag: 200 },
      { id: 'b', invoiceNumber: 'RE-2026-1501', projectNumber: '2026-042', customerName: 'Max', paymentStatus: 'Überzahlt', totalBrutto: 100, bezahltBetrag: 130 },
    ] as unknown as (Invoice & { id: string })[];
    // Seit G27 zählt die Kachel die Eingänge des laufenden Monats.
    const heute = new Date().toISOString().slice(0, 10);
    zahlungenImMonat.mockResolvedValue([
      { id: 'z1', invoiceId: 's', datum: heute, betrag: 200, art: 'Überweisung' },
      { id: 'z2', invoiceId: 'b', datum: heute, betrag: 130, art: 'Überweisung' },
    ]);
    zeige();
    const kachel = (await screen.findByText('Bezahlt im Monat', { selector: 'p, span, div, dt' })).parentElement!;
    // Die 200 € auf den Storno sind Guthaben des Kunden und zählen nicht.
    await waitFor(() => expect(kachel).toHaveTextContent('€ 130,00'));
    expect(kachel).not.toHaveTextContent('€ 330,00');
    zahlungenImMonat.mockResolvedValue([]);
  });
});

/*
  PRÜFLAUF 25.09.2026, P2-01 und P2-09. Steuersatz und Rabatt galten nicht
  für eine NEU zusammengestellte Vorschau: nach „Bauleistung“ angehakt und
  neu zusammengestellt stand 20 % USt im Betrag einer Reverse-Charge-
  Rechnung; ein eingetragener Rabatt wurde gespeichert, aber nicht
  abgezogen. Und der Rabatt aus dem Angebot einer Pauschalbaustelle ging bei
  der ersten Änderung einer Position verloren.
*/
describe('Rechnungen — neu zusammengestellt, Satz und Rabatt bleiben', () => {
  it('rechnet nach dem Neuaufbau mit Reverse Charge ohne USt', async () => {
    await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU11112222');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    const uid = (await screen.findByLabelText(/UID-Nummer des Kunden/)) as HTMLInputElement;
    if (!uid.value) await userEvent.type(uid, 'ATU11112222');
    const knopf = await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const r = lege.mock.calls[0][0] as Invoice;
    expect(r.reverseCharge).toBe(true);
    expect(r.totalVat).toBe(0);
    expect(r.totalBrutto).toBe(r.totalNetto);
  });

  it('zieht einen vorher eingetragenen Rabatt nach dem Neuaufbau auch ab', async () => {
    await bisZurVorschau();
    await userEvent.type(screen.getByLabelText('Rabatt %'), '10');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    const knopf = await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const r = lege.mock.calls[0][0] as Invoice;
    expect(r.discount).toEqual(expect.objectContaining({ mode: 'percent', value: 10 }));
    expect(r.discountAmount).toBeGreaterThan(0);
    expect(r.totalNetto).toBeCloseTo((r.subtotalNetto ?? 0) - (r.discountAmount ?? 0), 2);
  });

  it('behält bei der Pauschale den Rabatt aus dem Angebot, auch nach einer Änderung', async () => {
    PROJEKT.billingMode = 'Pauschal';
    angebote = [
      {
        id: 'q1', quoteNumber: 'AN-2026-0003', status: 'Angenommen', quoteDate: '2026-08-01',
        positions: [
          { label: 'Heizkörper tauschen', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 },
        ],
        discount: { mode: 'percent', value: 10, label: 'Stammkunde' },
        subtotalNetto: 1000, discountAmount: 100, totalNetto: 900, totalVat: 180, totalBrutto: 1080,
      },
    ];
    await bisZurVorschau();
    expect(screen.getByLabelText('Rabatt %')).toHaveValue('10');
    // Eine Position ändern — der Rabatt muss bleiben.
    const menge = screen.getByLabelText(/Menge Position 1/);
    await userEvent.clear(menge);
    await userEvent.type(menge, '1');
    const knopf = await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const r = lege.mock.calls[0][0] as Invoice;
    expect(r.discount).toEqual(expect.objectContaining({ mode: 'percent', value: 10 }));
    expect(r.totalNetto).toBe(900);
  });
});

describe('Filter mit Namen (Prüflauf 25.09.2026, P4-07)', () => {
  it('nennt die Auswahl „Rechnungen nach Status filtern“ — ohne Namen hieß sie für die Vorlesehilfe nur „Auswahl“', async () => {
    rechnungen = [{ id: 'alt', invoiceNumber: 'RE-2026-1004', customerName: 'Familie Huber', status: 'Offen' } as unknown as Invoice & { id: string }];
    zeige();
    expect(await screen.findByRole('combobox', { name: 'Rechnungen nach Status filtern' })).toBeInTheDocument();
  });

  it('Gegenprobe: ohne eine einzige Rechnung gibt es noch nichts zu filtern', async () => {
    zeige();
    expect(await screen.findByRole('heading', { level: 2, name: 'Deine erste Rechnung.' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Rechnungen nach Status filtern' })).toBeNull();
    expect(screen.queryByLabelText('Suche')).toBeNull();
  });
});

describe('„Positionen zusammenstellen“ bricht nicht um (Prüflauf 25.09.2026, P4-18)', () => {
  it('hält die Beschriftung in einer Zeile; das Formular steht einspaltig', async () => {
    /*
      Bei 834 px stand „zusammenstell|en" auf drei Zeilen, mit Auswahl der
      Rechnungsart war der Knopf 49 px schmal und lief aus der Karte. jsdom
      rechnet kein Layout; im Browser nachgemessen (390/834/1440, mit und
      ohne Rechnungsart). Geprüft wird, was das Umbrechen verhindert.

      Seit der Linie „Lot“ stehen Auswahl und Knopf nicht mehr in einer Reihe
      nebeneinander, sondern untereinander im einspaltigen Formular
      (`rechnung-formular`, seit D3-B19 so breit wie das Blatt) — der Knopf
      hat die Breite für sich.
    */
    zeige();
    await neueRechnung();
    const knopf = await waitFor(() => handlung({ name: 'Positionen zusammenstellen' }));
    expect(knopf.className).toMatch(/\bwhitespace-nowrap\b/);
    expect(knopf.className).toMatch(/\bshrink-0\b/);
    const formular = knopf.closest('.rechnung-formular') as HTMLElement | null;
    expect(formular).not.toBeNull();
    expect(within(formular!).getByRole('combobox', { name: /Baustelle/ })).toBeInTheDocument();
  });
});

/*
  PRÜFLAUF 25.09.2026, P2-04 und P2-10. Nummer, Sperre und Rechnung gehen in
  EINEM Aufruf; scheitert er, ist nichts angelegt und nichts gesperrt — und
  die Ansicht sagt, woran es lag. Ohne Positionen oder über null Euro gibt es
  keine Rechnung: vorher liess sich die letzte Zeile entfernen und eine
  Rechnung über nichts anlegen.
*/
describe('Rechnungen — ganz oder gar nicht', () => {
  it('gibt den Grund weiter, wenn ein Beleg inzwischen verrechnet ist', async () => {
    reservierungWirft = new Error(
      'Ein Teil der Belege ist inzwischen verrechnet oder gehört nicht zu diesem Betrieb — die Rechnung ist nicht angelegt und nichts ist gesperrt. Bitte die Positionen neu zusammenstellen.',
    );
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);

    expect(await screen.findByText(/inzwischen verrechnet/)).toBeInTheDocument();
    expect(lege).not.toHaveBeenCalled();
    expect(pdfAusgabe).not.toHaveBeenCalled();
  });

  it('legt ohne Positionen keine Rechnung an', async () => {
    const bestaetigen = await bisZurVorschau();
    expect(bestaetigen).toBeEnabled();
    // Alle Zeilen entfernen — bis nichts mehr dasteht.
    for (let i = 0; i < 10; i += 1) {
      const weg = screen.queryByRole('button', { name: 'Position 1 entfernen' });
      if (!weg) break;
      await userEvent.click(weg);
    }
    expect(screen.queryByRole('button', { name: 'Position 1 entfernen' })).toBeNull();
    expect(bestaetigen).toBeDisabled();
    expect(screen.getByText(/Ohne Positionen gibt es keine Rechnung/)).toBeInTheDocument();
    await userEvent.click(bestaetigen);
    expect(reserve).not.toHaveBeenCalled();
  });

  it('legt keine Rechnung über null Euro an', async () => {
    const bestaetigen = await bisZurVorschau();
    const preis = screen.getByLabelText('Einzelpreis Position 1');
    await userEvent.clear(preis);
    await userEvent.type(preis, '0');
    expect(bestaetigen).toBeDisabled();
    expect(screen.getByText(/über null Euro wird nicht angelegt/)).toBeInTheDocument();
  });
});

/*
  PRÜFLAUF 25.09.2026, P2-02. Rechnung und Mahnung gingen an die Anschrift
  der BAUSTELLE. Richtig ist die des Kunden aus dem Stamm — wie beim Angebot —,
  und die Baustelle als „Ort der Leistung" daneben.
*/
describe('Die Rechnung geht an den Kunden, nicht an die Baustelle', () => {
  const KUNDE = { id: 'k1', name: 'Familie Huber', address: 'Kundenweg 1, 2700 Wiener Neustadt' };

  it('schreibt die Anschrift des Kunden als Empfänger und die Baustelle als Ort der Leistung', async () => {
    kunden = [KUNDE];
    PROJEKT.customerId = 'k1';
    await userEvent.click(await bisZurVorschau());
    await waitFor(() => expect(lege).toHaveBeenCalled());

    expect(lege.mock.calls[0][0]).toMatchObject({
      address: 'Kundenweg 1, 2700 Wiener Neustadt',
      leistungsort: 'Bergweg 3, 2700 Wiener Neustadt',
    });
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({
      project: { address: 'Kundenweg 1, 2700 Wiener Neustadt' },
      leistungsort: 'Bergweg 3, 2700 Wiener Neustadt',
    });
  });

  it('findet den Kunden auch über den Namen — aber nur, wenn er eindeutig ist', async () => {
    kunden = [KUNDE];
    await userEvent.click(await bisZurVorschau());
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].address).toBe('Kundenweg 1, 2700 Wiener Neustadt');
  });

  it('bei zwei Kunden gleichen Namens bleibt es bei der Baustelle', async () => {
    kunden = [KUNDE, { id: 'k2', name: 'Familie Huber', address: 'Ganz woanders 9' }];
    await userEvent.click(await bisZurVorschau());
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].address).toBe('Bergweg 3, 2700 Wiener Neustadt');
    expect(lege.mock.calls[0][0].leistungsort).toBeUndefined();
  });

  it('ohne Kunden im Stamm bleibt es, wie es war', async () => {
    kunden = [];
    await userEvent.click(await bisZurVorschau());
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].address).toBe('Bergweg 3, 2700 Wiener Neustadt');
    expect(lege.mock.calls[0][0].leistungsort).toBeUndefined();
  });

  it('die Mahnung geht an die Anschrift des Kunden', async () => {
    kunden = [KUNDE];
    rechnungen = [
      {
        id: 'r1', invoiceNumber: 'RE-2026-0009', projectNumber: '2026-042',
        customerName: 'Familie Huber', invoiceDate: '2026-08-01', dueDate: '2026-08-15',
        address: 'Bergweg 3', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
        vatRate: 0.2, paymentStatus: 'Offen',
      } as unknown as Invoice & { id: string },
    ];
    zeige();
    await screen.findAllByText(/RE-2026-0009/);
    await rechnungOeffnen('RE-2026-0009');
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));

    await waitFor(() => expect(mahnungPdf).toHaveBeenCalled());
    expect((mahnungPdf.mock.calls[0] as unknown[])[0]).toMatchObject({
      adresse: 'Kundenweg 1, 2700 Wiener Neustadt',
    });
  });

  it('der Nachdruck bleibt beim gespeicherten Beleg', async () => {
    kunden = [KUNDE];
    rechnungen = [
      {
        id: 'alt', invoiceNumber: 'RE-2026-0005', projectNumber: '2026-042',
        customerName: 'Familie Huber', invoiceDate: '2026-07-01', dueDate: '2026-07-15',
        address: 'Bergweg 3', totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2,
        paymentStatus: 'Bezahlt', bezahltBetrag: 120,
        positions: [{ label: 'Arbeit', qty: 1, unit: 'h', unitPrice: 100, netto: 100 }],
      } as unknown as Invoice & { id: string },
    ];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    await rechnungOeffnen('RE-2026-0005');
    await userEvent.click(await waitFor(() => handlung({ name: 'PDF laden' })));
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({ project: { address: 'Bergweg 3' } });
    expect((pdfAusgabe.mock.calls[0][0] as { leistungsort?: string }).leistungsort).toBeUndefined();
  });
});

/*
  PRÜFLAUF 25.09.2026, P2-12. „Offen" und „Überfällig" rechneten nur über die
  fünfzig jüngsten Rechnungen — die älteste Forderung fiel als erste heraus.
  Jetzt über alle unbezahlten; „Bezahlt" sagt dazu, worüber es gerechnet ist.
*/
describe('Die Kennzahlen „Offen“ und „Überfällig“', () => {
  const kachel = (name: string) =>
    screen.getAllByText(name).find((e) => e.classList.contains('lage-name'))!.parentElement!;

  /*
    Bis zum 09.11.2026 stand die alte Forderung in der Kachel und NICHT in
    der Liste — der Test hielt genau das fest („die in der Liste gar nicht
    mehr steht“). Seither bilden „offen“ und „Überfällig“ ihre Liste aus
    allen unbezahlten; Kachel und Liste zählen dasselbe.
  */
  it('zählen auch eine alte Forderung außerhalb der jüngsten fünfzig — und die Liste zeigt sie', async () => {
    rechnungen = [];
    offene = [
      {
        id: 'alt', invoiceNumber: 'RE-2024-1001', projectNumber: '2024-001', customerName: 'Max',
        invoiceDate: '2024-03-01', dueDate: '2024-03-15', totalNetto: 1000, totalVat: 200,
        totalBrutto: 1200, paymentStatus: 'Überfällig',
      },
      {
        id: 'frisch', invoiceNumber: 'RE-2026-1001', projectNumber: '2026-001', customerName: 'Moritz',
        invoiceDate: '2026-08-30', dueDate: '2099-01-01', totalNetto: 100, totalVat: 20,
        totalBrutto: 120, paymentStatus: 'Offen',
      },
    ] as unknown as (Invoice & { id: string })[];
    zeige();
    await waitFor(() => expect(kachel('Überfällig')).toHaveTextContent(/€ 1\s200,00/));
    // V11: „Offen gesamt“ ist alles Unbezahlte, das Überfällige eingeschlossen — wie Reiter und Liste.
    expect(kachel('Offen gesamt')).toHaveTextContent(/€ 1\s320,00.*€ 120,00 noch nicht fällig.*2 Rechnungen/);
    // Der Arbeitsstand (die Startseite verlinkt ihn als „/invoices“) zeigt beide.
    expect(await waitFor(() => handlung({ name: / RE-2024-1001$/ }))).toBeInTheDocument();
    expect(handlung({ name: / RE-2026-1001$/ })).toBeInTheDocument();
  });

  /*
    DURCHSICHT 09.11.2026: die Kachel „Überfällig“ der Startseite verlinkt
    `/invoices?status=Überfällig`. Die Liste filterte nur die fünfzig
    jüngsten (`subscribeRecentInvoices`) und blieb leer, obwohl die Summe
    eine überfällige Rechnung zählte.
  */
  it('„Überfällig“ zeigt die alte überfällige Rechnung, die nicht unter den jüngsten fünfzig ist', async () => {
    rechnungen = Array.from({ length: 50 }, (_, n) => ({
      id: `j${n}`, invoiceNumber: `RE-2026-${String(2000 + n)}`, projectNumber: '2026-001', customerName: 'Jung',
      invoiceDate: '2026-08-30', dueDate: '2026-09-14', totalNetto: 100, totalVat: 20,
      totalBrutto: 120, paymentStatus: 'Bezahlt', bezahltBetrag: 120,
    })) as unknown as (Invoice & { id: string })[];
    offene = [{
      id: 'alt', invoiceNumber: 'RE-2024-1001', projectNumber: '2024-001', customerName: 'Altkunde',
      invoiceDate: '2024-03-01', dueDate: '2024-03-15', totalNetto: 1000, totalVat: 200,
      totalBrutto: 1200, paymentStatus: 'Überfällig',
    }] as unknown as (Invoice & { id: string })[];
    zeige('/invoices?status=%C3%9Cberf%C3%A4llig');
    expect(await waitFor(() => handlung({ name: /^Altkunde.* RE-2024-1001$/ }))).toBeInTheDocument();
    expect(screen.queryByText('Keine Rechnung in dieser Auswahl.')).toBeNull();
    // Nur die überfällige — die bezahlten jüngeren stehen nicht in dieser Auswahl.
    expect(screen.queryByRole('button', { name: / RE-2026-2000$/ })).toBeNull();
  });

  it('der jüngere Stand gewinnt auch in der Liste: eine eben bezahlte steht nicht mehr unter „Überfällig“', async () => {
    const r = {
      id: 'r', invoiceNumber: 'RE-2026-1004', projectNumber: '2026-001', customerName: 'Max',
      invoiceDate: '2026-06-01', dueDate: '2026-06-15', totalNetto: 100, totalVat: 20,
      totalBrutto: 120, paymentStatus: 'Überfällig',
    } as unknown as Invoice & { id: string };
    offene = [r];
    rechnungen = [{ ...r, paymentStatus: 'Bezahlt', bezahltBetrag: 120 }];
    zeige('/invoices?status=%C3%9Cberf%C3%A4llig');
    expect(await screen.findByText('Keine Rechnung in dieser Auswahl.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: / RE-2026-1004$/ })).toBeNull();
  });

  it('Gleichbleiben: „Alle“ zeigt weiter nur die geladenen jüngsten', async () => {
    rechnungen = [{
      id: 'b', invoiceNumber: 'RE-2026-1003', projectNumber: '2026-001', customerName: 'Max',
      invoiceDate: '2026-08-30', paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100,
    }] as unknown as (Invoice & { id: string })[];
    offene = [{
      id: 'alt', invoiceNumber: 'RE-2024-1001', projectNumber: '2024-001', customerName: 'Altkunde',
      invoiceDate: '2024-03-01', dueDate: '2024-03-15', totalNetto: 1000, totalVat: 200,
      totalBrutto: 1200, paymentStatus: 'Überfällig',
    }] as unknown as (Invoice & { id: string })[];
    zeige('/invoices?ansicht=alle');
    await waitFor(() => expect(kachel('Überfällig')).toHaveTextContent(/€ 1\s200,00/));
    expect(await waitFor(() => handlung({ name: / RE-2026-1003$/ }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: / RE-2024-1001$/ })).toBeNull();
  });

  it('der jüngere Stand aus der Liste gewinnt — eine eben erfasste Zahlung zählt sofort', async () => {
    const r = {
      id: 'r', invoiceNumber: 'RE-2026-1002', projectNumber: '2026-001', customerName: 'Max',
      invoiceDate: '2026-08-30', dueDate: '2099-01-01', totalNetto: 100, totalVat: 20,
      totalBrutto: 120, paymentStatus: 'Offen',
    } as unknown as Invoice & { id: string };
    offene = [r];
    rechnungen = [{ ...r, paymentStatus: 'Bezahlt', bezahltBetrag: 120 }];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    await screen.findByText(/RE-2026-1002/);
    expect(kachel('Offen gesamt')).toHaveTextContent('€ 0,00');
  });

  it('„Bezahlt“ sagt, worüber es gerechnet ist', async () => {
    rechnungen = [
      { id: 'b', invoiceNumber: 'RE-2026-1003', projectNumber: '2026-001', customerName: 'Max',
        paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 },
    ] as unknown as (Invoice & { id: string })[];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    await screen.findByText(/RE-2026-1003/);
    // Seit G27: der laufende Monat, mit seinem ersten Tag.
    const erster = new Date();
    const tt = `01.${String(erster.getMonth() + 1).padStart(2, '0')}.${erster.getFullYear()}`;
    await waitFor(() => expect(kachel('Bezahlt im Monat')).toHaveTextContent(`seit ${tt}`));
  });

  it('steht im Seitenkopf (E24) — was „Bezahlt im Monat“ meint, steht in der Hilfe', async () => {
    zeige('/invoices?ansicht=alle');
    await waitFor(() => expect(kachel('Bezahlt im Monat')).toHaveTextContent(/seit \d\d\.\d\d\.\d{4}/));
    expect(kachel('Offen gesamt').closest('.plankopf')).not.toBeNull();
    expect(kachel('Bezahlt im Monat').closest('.plankopf')).not.toBeNull();
    // Die Erklärung ist kein Zusatz mehr — sie ändert sich nicht und gehört nicht dauerhaft auf die Seite.
    expect(screen.queryByText(/Zahlungseingänge seit/)).toBeNull();
  });
});

/*
  PRÜFLAUF 25.09.2026, P2-20. Die Erklärung zur Liste behauptete, „Bezahlt"
  trage jemand von Hand ein, eine stornierte Rechnung lasse sich löschen und
  ein Storno jederzeit aufheben.
*/
describe('Die Erklärung zur Rechnungsliste', () => {
  it('sagt, was gilt', async () => {
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: /Was bedeutet Offene Rechnungen/ })));
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/ergeben sich aus den erfassten Zahlungen/);
    expect(text).toMatch(/Gelöscht wird keine Rechnung/);
    expect(text).toMatch(/nur am Tag des Stornos/);
    expect(text).not.toMatch(/von Hand ein/);
    expect(text).not.toMatch(/Gelöscht werden kann nur eine bereits stornierte/);
  });
});

/*
  AM SCHREIBTISCH DIESELBE ZEILE (Linie „Lot“). Bis zum Umbau stand die Liste
  hier als Tabelle (Designlinie „Fassung 3", Schritt 6), mit eigenem ⋯ je
  Zeile. Jetzt ist die ganze Zeile antippbar und öffnet das Seitenfenster mit
  den Handlungen — auf jeder Breite gleich. Geprüft wird weiter, was die
  Tabelle zugesagt hatte: dieselben Angaben, dieselben Handlungen, und nur
  EINE Darstellung, nicht zwei übereinander.
*/
describe('Rechnungsliste am Schreibtisch', () => {
  // Dieselbe Rechnung wie unter „Zahlungen erfassen".
  const offeneRechnung = (p: Partial<Invoice> = {}): Invoice & { id: string } =>
    ({
      id: 'r-zahl',
      companyId: 'perl',
      invoiceNumber: 'RE-2026-0042',
      projectNumber: '2026-042',
      customerName: 'Familie Huber',
      invoiceDate: '2026-07-01',
      dueDate: '2026-07-15',
      totalNetto: 1000,
      totalVat: 200,
      totalBrutto: 1200,
      vatRate: 0.2,
      paymentStatus: 'Offen',
      ...p,
    }) as unknown as Invoice & { id: string };
  const vorher = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({
      matches: q.includes('min-width: 1200px'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = vorher;
  });

  it('steht als Zeile mit Betrag und Stand und öffnet dieselben Handlungen', async () => {
    rechnungen = [offeneRechnung({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400, dueDate: '2026-07-15' })];
    zeige();
    const knopf = await waitFor(() => handlung({ name: / RE-2026-0042$/ }));
    const zeile = knopf.closest('li') as HTMLElement;
    expect(within(zeile).getByText(/800,00 offen/)).toBeInTheDocument();
    expect(within(zeile).getByText(/400,00 bezahlt/)).toBeInTheDocument();
    expect(within(zeile).getByText('Überfällig')).toBeInTheDocument();
    // Nur eine Darstellung: keine Tabelle daneben, die Zeile genau einmal.
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('button', { name: / RE-2026-0042$/ })).toHaveLength(1);

    const fenster = await rechnungOeffnen('RE-2026-0042');
    expect(handlung({ name: /Zahlungserinnerung erzeugen/ }, fenster)).toBeInTheDocument();
  });
});

/**
 * 0 % ohne Reverse Charge — der Grund der Befreiung steht auf der Rechnung
 * (§ 11 Abs 1 Z 3 lit e UStG, offene Punkte A2).
 */
describe('Rechnung ohne Umsatzsteuer', () => {
  const firma = authWert.company as typeof authWert.company & { steuerbefreiungVorgabe?: string };

  afterEach(() => {
    firma.steuerbefreiungVorgabe = undefined;
  });

  async function mitNullProzent() {
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.selectOptions(screen.getByLabelText('USt-Satz'), '0');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    return waitFor(() => handlung({ name: /Rechnung erstellen/ }));
  }

  it('verlangt den Grund — und schreibt ihn in Rechnung und PDF', async () => {
    const knopf = await mitNullProzent();
    expect(knopf).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Grund der Steuerbefreiung/), 'Kleinunternehmer, § 6 Abs 1 Z 27 UStG');
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({
      vatRate: 0, reverseCharge: false, steuerbefreiung: 'Kleinunternehmer, § 6 Abs 1 Z 27 UStG',
    });
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({ steuerbefreiung: 'Kleinunternehmer, § 6 Abs 1 Z 27 UStG' });
  });

  it('schlägt den Grund aus den Einstellungen vor', async () => {
    firma.steuerbefreiungVorgabe = 'Kleinunternehmer, § 6 Abs 1 Z 27 UStG';
    const knopf = await mitNullProzent();
    expect(screen.getByLabelText(/Grund der Steuerbefreiung/)).toHaveValue('Kleinunternehmer, § 6 Abs 1 Z 27 UStG');
    expect(knopf).toBeEnabled();
  });

  it('Gegenprobe: mit 20 % gibt es das Feld nicht, und nichts wird mitgeschrieben', async () => {
    const knopf = await bisZurVorschau();
    expect(screen.queryByLabelText(/Grund der Steuerbefreiung/)).not.toBeInTheDocument();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].steuerbefreiung).toBeUndefined();
  });

  it('Gegenprobe: bei Reverse Charge steht der Pflichtsatz, nicht der Grund', async () => {
    await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
    expect(screen.queryByLabelText(/Grund der Steuerbefreiung/)).not.toBeInTheDocument();
  });
});

/** Skonto aus den Einstellungen kommt auf Rechnung und PDF (offene Punkte B7). */
describe('Skonto beim Anlegen', () => {
  const firma = authWert.company as unknown as { rates?: Record<string, unknown> };
  afterEach(() => {
    firma.rates = undefined;
  });

  it('sagt zu, was eingestellt ist — Frist ab heute, höchstens bis zum Zahlungsziel', async () => {
    // Systemzeit 01.09.2026; Zahlungsziel 14 Tage, Skonto 3 % in 10 Tagen → bis 11.09.
    firma.rates = { fach: 65, helper: 45, nightSurcharge: 0.5, emergencySurcharge: 1, vatRate: 0.2, dueDays: 14,
      skontoProzent: 3, skontoTage: 10 };
    const knopf = await bisZurVorschau();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ skontoProzent: 3, skontoTage: 10, zahlungszielTage: 14 });
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({ skonto: { skontoProzent: 3, skontoBis: '2026-09-11' } });
  });

  it('Gegenprobe: ohne Einstellung sagt die Rechnung nichts zu', async () => {
    const knopf = await bisZurVorschau();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ skontoProzent: null, skontoTage: null });
  });

  // Grenze 30: das Datum kommt aus der Antwort der Datenbank, nicht vom Gerät.
  it('ein Gerät mit falscher Uhr stellt aus — PDF und Hinweis nennen den Tag der Datenbank', async () => {
    firma.rates = { fach: 65, helper: 45, nightSurcharge: 0.5, emergencySurcharge: 1, vatRate: 0.2, dueDays: 14,
      skontoProzent: 3, skontoTage: 10 };
    datenbankTag = '2026-10-05';
    await userEvent.click(await bisZurVorschau());
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    const geschickt = lege.mock.calls[0][0];
    for (const feld of ['invoiceDate', 'dueDate', 'skontoBis']) expect(geschickt).not.toHaveProperty(feld);
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({
      invoiceDate: '2026-10-05', dueDate: '2026-10-19', skonto: { skontoBis: '2026-10-15' },
    });
    expect(await screen.findByText(/trägt das Datum 05\.10\.2026\. Das Datum dieses Geräts \(01\.09\.2026\) stimmt nicht/)).toBeInTheDocument();
  });

  it('kommt der Tag des Geräts auf den Beleg (Ende der Leistung), geht er zur Prüfung mit', async () => {
    const knopf = await bisZurVorschau();
    fireEvent.change(screen.getByLabelText(/Leistung bis/), { target: { value: '2026-09-01' } });
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].invoiceDate).toBe('2026-09-01');
  });
});

/** Haft- und Deckungsrücklass beim Anlegen (Stand-Datei 11.1, Punkt 5). */
describe('Rücklass beim Anlegen', () => {
  const firma = authWert.company as unknown as { rates?: Record<string, unknown> };
  afterEach(() => {
    firma.rates = undefined;
  });

  it('behält einen Haftrücklass ein — Fälligkeit nach drei Jahren vorgeschlagen, Betrag von der ganzen Leistung', async () => {
    const knopf = await bisZurVorschau();
    await userEvent.click(screen.getByLabelText('Haftrücklass einbehalten'));
    // Leistung bis 20.08.2026 — drei Jahre Gewährleistung und 30 Tage für die Freigabe (K-2).
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2029-09-19');
    await ruecklassSatz('5');
    // Einbehalten und Zahlbetrag stehen seit G1 (15.11.2026) unter den Summen, in „Zahlung“.
    const zahlung = screen.getByRole('region', { name: 'Zahlung' });
    expect(within(zahlung).getByText('Rücklass').nextElementSibling?.textContent).toMatch(/^Haftrücklass 5 %: €/);
    expect(within(zahlung).getByText('Zahlbetrag')).toBeInTheDocument();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const r = lege.mock.calls[0][0] as { totalBrutto: number; ruecklassBetrag: number };
    expect(lege.mock.calls[0][0]).toMatchObject({ ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBis: '2029-09-19' });
    expect(r.ruecklassBetrag).toBe(Math.round(r.totalBrutto * 5) / 100);
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({
      ruecklass: { art: 'haft', prozent: 5, betrag: r.ruecklassBetrag, bis: '2029-09-19' },
    });
  });

  it('mit Rücklass auch Skonto — seit 10.10.2026 auf den Zahlbetrag', async () => {
    firma.rates = { fach: 65, helper: 45, nightSurcharge: 0.5, emergencySurcharge: 1, vatRate: 0.2, dueDays: 14,
      skontoProzent: 3, skontoTage: 10 };
    const knopf = await bisZurVorschau();
    await userEvent.click(screen.getByLabelText('Haftrücklass einbehalten'));
    await ruecklassSatz('3');
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ ruecklassArt: 'haft', skontoProzent: 3 });
    expect(lege.mock.calls[0][0].skontoTage).toBe(10);
    // Die Frist rechnet seit K-2 ab dem Ende der Leistung: kein Tag dieses Geräts auf dem Beleg, also geht keiner mit.
    expect(lege.mock.calls[0][0].invoiceDate).toBeUndefined();
    expect(lege.mock.calls[0][0].ruecklassBis).toBe('2029-09-19');
  });

  it('ohne Satz wird nicht ausgestellt — und es steht da, warum', async () => {
    const knopf = await bisZurVorschau();
    await userEvent.click(screen.getByLabelText('Haftrücklass einbehalten'));
    await ruecklassSatz('');
    await userEvent.click(knopf);
    expect(await screen.findByText(/Für den Rücklass fehlen Prozentsatz oder eine Fälligkeit/)).toBeInTheDocument();
    expect(lege).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ohne Haken kein Rücklass', async () => {
    const knopf = await bisZurVorschau();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ ruecklassArt: null, ruecklassProzent: null, ruecklassBetrag: null, ruecklassBis: null });
  });
});

/**
 * Laden ohne falsche Zwischenwerte (Analyse 10.10.2026): „Offen“ stand als
 * € 0,00, dann als Teilsumme, dann richtig da; Mahnlauf und Karten schoben
 * sich nachträglich über die Liste.
 */
describe('Solange die offenen Forderungen laden', () => {
  const kachel = (name: string) =>
    screen.getAllByText(name).find((e) => e.classList.contains('lage-name'))!.parentElement!;

  it('stehen Platzhalter statt „€ 0,00“, und die Liste erscheint erst mit ihnen', async () => {
    const offene = zurueckhalten<(Invoice & { id: string })[]>();
    listUnpaidInvoices.mockImplementationOnce(offene.antwort);
    rechnungen = [{
      id: 'j', invoiceNumber: 'RE-2026-1200', projectNumber: '2026-001', customerName: 'Max',
      invoiceDate: '2026-08-20', dueDate: '2099-01-01', totalNetto: 100, totalVat: 20, totalBrutto: 120,
      paymentStatus: 'Offen',
    }] as unknown as (Invoice & { id: string })[];
    zeige();
    await waitFor(() => expect(offene.gefragt).toBe(true));
    expect(within(kachel('Offen gesamt')).getAllByRole('status')[0]).toHaveTextContent('wird geladen');
    expect(kachel('Offen gesamt')).not.toHaveTextContent('€ 0,00');
    expect(kachel('Überfällig')).not.toHaveTextContent('€ 0,00');
    expect(screen.queryByText(/RE-2026-1200/)).not.toBeInTheDocument();

    await act(async () => offene.liefern([{
      id: 'alt', invoiceNumber: 'RE-2024-1001', projectNumber: '2024-001', customerName: 'Moritz',
      invoiceDate: '2024-03-01', dueDate: '2024-03-15', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
      paymentStatus: 'Überfällig',
    }] as unknown as (Invoice & { id: string })[]));
    // Erst jetzt, und gleich mit der vollen Summe.
    expect(await screen.findByText(/RE-2026-1200/)).toBeInTheDocument();
    expect(kachel('Offen gesamt')).toHaveTextContent(/€ 1\s320,00/);
    expect(kachel('Überfällig')).toHaveTextContent(/€ 1\s200,00/);
  });

  it('Gegenprobe: scheitert die Abfrage, erscheint die Seite trotzdem — mit dem Hinweis', async () => {
    listUnpaidInvoices.mockRejectedValueOnce(new Error('kein Netz'));
    zeige();
    expect(await screen.findByText(/Die offenen Forderungen konnten nicht geladen werden/)).toBeInTheDocument();
    expect(within(kachel('Offen gesamt')).queryByRole('status')).not.toBeInTheDocument();
  });
});

/** Ein offener Rücklass in der Liste: offen, nicht überfällig, solange er nicht fällig ist. */
describe('Rücklass in der Liste', () => {
  const kachel = (name: string) =>
    screen.getAllByText(name).find((e) => e.classList.contains('lage-name'))!.parentElement!;
  // 1.200 € brutto, Zahlungsziel vorbei, 60 € Haftrücklass.
  const mitRuecklass = (p: Partial<Invoice>): Invoice & { id: string } => ({
    id: 'rl', invoiceNumber: 'RE-2026-1100', projectNumber: '2026-001', customerName: 'Bauträger Nord',
    invoiceDate: '2026-07-01', dueDate: '2026-07-15', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
    paymentStatus: 'Teilbezahlt', bezahltBetrag: 1140,
    ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-07-01',
    ...p,
  }) as Invoice & { id: string };

  it('ist nur der Rücklass offen, steht er unter „Offen“, nicht unter „Überfällig“', async () => {
    rechnungen = [mitRuecklass({})];
    zeige();
    await screen.findByText(/RE-2026-1100/);
    expect(kachel('Offen gesamt')).toHaveTextContent('€ 60,00');
    expect(kachel('Offen gesamt')).not.toHaveTextContent('überfällig');
    expect(kachel('Überfällig')).toHaveTextContent('€ 0,00');
  });

  it('Gegenprobe: nach seiner Fälligkeit ist er überfällig', async () => {
    rechnungen = [mitRuecklass({ ruecklassBis: '2026-08-01' })];
    zeige();
    await screen.findByText(/RE-2026-1100/);
    expect(kachel('Überfällig')).toHaveTextContent('€ 60,00');
    expect(kachel('Offen gesamt')).toHaveTextContent('alles überfällig');
  });

  it('eine Rechnung, die ganz Rücklass ist, zählt nicht als überfällig — eine ohne schon', async () => {
    // Schlussrechnung, deren Rest ganz einbehalten wird.
    rechnungen = [
      mitRuecklass({ paymentStatus: 'Offen', bezahltBetrag: 0, totalBrutto: 60, totalNetto: 50, totalVat: 10 }),
      mitRuecklass({ id: 'ohne', invoiceNumber: 'RE-2026-1101', paymentStatus: 'Offen', bezahltBetrag: 0, totalBrutto: 1200,
        ruecklassArt: null, ruecklassProzent: null, ruecklassBetrag: null, ruecklassBis: null }),
    ];
    zeige();
    await screen.findByText(/RE-2026-1101/);
    expect(kachel('Überfällig')).toHaveTextContent(/€ 1.200,00/);
    expect(kachel('Offen gesamt')).toHaveTextContent(/€ 1.260,00/);
  });

  /*
    ABLÖSE DURCH BANKGARANTIE (10.10.2026): an der Rechnung erfasst, ohne die
    ausgestellte Rechnung zu ändern.
  */
  it('der offene Rücklass lässt sich durch eine Bankgarantie ablösen', async () => {
    vi.mocked(bankgarantieSetzen).mockClear();
    rechnungen = [mitRuecklass({})];
    zeige();
    await screen.findByText(/RE-2026-1100/);
    await rechnungOeffnen('RE-2026-1100');
    await userEvent.click(await waitFor(() => handlung({ name: 'Rücklass durch Bankgarantie ablösen …' })));
    const dialog = within(await screen.findByRole('dialog', { name: /Bankgarantie — RE-2026-1100/ }));
    await userEvent.clear(dialog.getByLabelText('Abgelöst am'));
    await userEvent.type(dialog.getByLabelText('Abgelöst am'), '2026-10-01');
    await userEvent.type(dialog.getByLabelText('Bank'), 'Raiffeisen');
    await userEvent.type(dialog.getByLabelText('Garantienummer'), 'G-77');
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(bankgarantieSetzen).toHaveBeenCalledWith('rl', {
      am: '2026-10-01', bank: 'Raiffeisen', nummer: 'G-77', bis: '2029-07-01',
    }));
  });

  /*
    DECKUNGSRÜCKLASS FÄLLIG STELLEN (G-3): später an der Teilrechnung selbst,
    und wieder zurück. Nicht am Haftrücklass, nicht nach einer Bankgarantie.
  */
  it('der offene Deckungsrücklass lässt sich fällig stellen und zurücknehmen', async () => {
    vi.mocked(ruecklassFaelligStellen).mockClear();
    rechnungen = [mitRuecklass({ art: 'teil', ruecklassArt: 'deckung' })];
    zeige();
    await screen.findByText(/RE-2026-1100/);
    await rechnungOeffnen('RE-2026-1100');
    await userEvent.click(await waitFor(() => handlung({ name: 'Deckungsrücklass fällig stellen …' })));
    const dialog = within(await screen.findByRole('dialog', { name: 'Deckungsrücklass fällig stellen' }));
    expect(dialog.getByText(/laut Rechnung RE-2026-1100 fällig am 01\.07\.2029/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Fällig stellen' }));
    await waitFor(() => expect(ruecklassFaelligStellen).toHaveBeenCalledWith(['rl'], '2026-09-01'));
  });

  it('ein gestellter Tag lässt sich leeren — dann gilt wieder der auf der Rechnung', async () => {
    vi.mocked(ruecklassFaelligStellen).mockClear();
    rechnungen = [mitRuecklass({ art: 'teil', ruecklassArt: 'deckung', ruecklassFaelligGestellt: '2026-08-20' })];
    zeige();
    await screen.findByText(/RE-2026-1100/);
    await rechnungOeffnen('RE-2026-1100');
    await userEvent.click(await waitFor(() => handlung({ name: 'Fälligkeit des Deckungsrücklasses ändern …' })));
    const dialog = within(await screen.findByRole('dialog', { name: 'Deckungsrücklass fällig stellen' }));
    await userEvent.clear(dialog.getByLabelText('Fällig am'));
    await userEvent.click(dialog.getByRole('button', { name: 'Zurücknehmen' }));
    await waitFor(() => expect(ruecklassFaelligStellen).toHaveBeenCalledWith(['rl'], null));
  });

  it('am Haftrücklass und nach einer Bankgarantie gibt es das Fälligstellen nicht', async () => {
    rechnungen = [
      mitRuecklass({}),
      mitRuecklass({ id: 'g', invoiceNumber: 'RE-2026-1102', art: 'teil', ruecklassArt: 'deckung', ruecklassGarantieAm: '2026-08-15' }),
    ];
    zeige();
    await screen.findByText(/RE-2026-1100/);
    for (const nr of ['RE-2026-1100', 'RE-2026-1102']) {
      await rechnungOeffnen(nr);
      await waitFor(() => handlung({ name: /Bankgarantie/ }));
      expect(screen.queryByRole('button', { name: /Deckungsrücklass/ })).toBeNull();
      expect(screen.queryByRole('menuitem', { name: /Deckungsrücklass/ })).toBeNull();
      const fenster = await screen.findByRole('dialog', { name: new RegExp(nr) });
      await userEvent.click(within(fenster).getAllByRole('button', { name: /schließen/i })[0]);
    }
  });

  it('Gegenprobe: ohne Rücklass gibt es die Handlung nicht', async () => {
    rechnungen = [mitRuecklass({ ruecklassArt: null, ruecklassProzent: null, ruecklassBetrag: null, ruecklassBis: null })];
    zeige();
    await screen.findByText(/RE-2026-1100/);
    await rechnungOeffnen('RE-2026-1100');
    await waitFor(() => handlung({ name: /Zahlung erfassen/ }));
    expect(screen.queryByRole('button', { name: /Bankgarantie/ })).toBeNull();
  });
});

/*
  TESTBERICHT 30.09.2026, H4 und H5 — in der Maske. Die Regeln selbst stehen
  in der Datenbank (tests/supabase/geldUndBelege.test.ts); hier geht es
  darum, dass die Maske nicht mehr anbietet, was die Datenbank verbietet.
*/
describe('Storno und Zahlungsstand', () => {
  const OFFEN: Invoice & { id: string } = {
    id: 'h1',
    companyId: 'perl',
    invoiceNumber: 'RE-2026-0031',
    projectNumber: '2026-042',
    customerName: 'Familie Huber',
    invoiceDate: '2026-08-20',
    dueDate: '2026-10-14',
    positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
    totalNetto: 1000,
    totalVat: 200,
    totalBrutto: 1200,
    vatRate: 0.2,
    paymentStatus: 'Offen',
  } as unknown as Invoice & { id: string };

  async function menue() {
    rechnungen = [OFFEN];
    zeige();
    await screen.findAllByText(/RE-2026-0031/);
    await rechnungOeffnen('RE-2026-0031');
  }

  it('bietet keinen Status von Hand mehr an (H5)', async () => {
    await menue();
    expect(await waitFor(() => handlung({ name: 'Stornieren' }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Überfällig/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Auf „Offen/ })).toBeNull();
  });

  it('storniert nicht ohne Grund — und sagt es im Dialog (H4)', async () => {
    vi.mocked(cancelInvoice).mockClear();
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren' })));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(handlung({ name: 'Stornieren' }, dialog));
    expect(await within(dialog).findByText(/Bitte einen Grund angeben/)).toBeInTheDocument();
    expect(cancelInvoice).not.toHaveBeenCalled();
  });

  it('mit Grund geht der Storno hinaus (Gegenprobe)', async () => {
    vi.mocked(cancelInvoice).mockClear();
    await menue();
    await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren' })));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Grund/), 'Falscher Kunde');
    await userEvent.click(handlung({ name: 'Stornieren' }, dialog));
    await waitFor(() => expect(cancelInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'h1' }), 'Falscher Kunde',
    ));
  });
});

/*
  TESTBERICHT 30.09.2026, PAKET 5a — Rechnungsdetail (M19), Stornorechnung als
  eigene Zeile (G28), Zahlung auf eine erledigte Rechnung (G15).
*/
describe('Paket 5a — die Rechnungsliste', () => {
  it('öffnet die Rechnung in der App, ohne PDF (M19)', async () => {
    rechnungen = [
      { id: 'd', invoiceNumber: 'RE-2026-1600', projectNumber: '2026-001', customerName: 'Familie Huber',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Offen', totalNetto: 100, totalVat: 20,
        totalBrutto: 120, positions: [{ label: 'Facharbeiterstunden', qty: 2, unit: 'h', unitPrice: 50, netto: 100 }] },
    ] as unknown as (Invoice & { id: string })[];
    zeige();
    const knopf = (await screen.findAllByRole('button', { name: /RE-2026-1600/ }))
      .find((b) => !b.getAttribute('aria-label')?.startsWith('Weitere Aktionen'))!;
    await userEvent.click(knopf);
    expect(await screen.findByText('Facharbeiterstunden')).toBeInTheDocument();
    expect(screen.getByText('Brutto')).toBeInTheDocument();
    expect(handlung({ name: 'PDF laden' })).toBeInTheDocument();
  });

  it('zeigt die Stornorechnung als eigene Zeile, verknüpft mit der stornierten (G28)', async () => {
    rechnungen = [
      { id: 's', invoiceNumber: 'RE-2026-1500', projectNumber: '2026-042', customerName: 'Max',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Storniert', totalBrutto: 504,
        stornoNummer: 'RE-2026-1510', stornoAm: Date.UTC(2026, 8, 20, 10) },
    ] as unknown as (Invoice & { id: string })[];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    expect((await screen.findAllByText(/RE-2026-1510/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/zu RE-2026-1500/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Stornorechnung').length).toBeGreaterThan(0);
  });

  /*
    TESTBERICHT RUNDE 6, G27 — bei der stornierten RE-2026-1509 stand weiter
    „E-Rechnung (ebInterface) …“. Nach dem Storno gibt es nur noch die
    E-Rechnung der Stornorechnung; an einer gültigen Rechnung bleibt sie.
  */
  it('E-Rechnung (ebInterface): an der gültigen Rechnung — nach dem Storno nur noch für die Stornorechnung (G27)', async () => {
    rechnungen = [
      { id: 's', invoiceNumber: 'RE-2026-1500', projectNumber: '2026-042', customerName: 'Max',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Storniert', totalBrutto: 504,
        stornoNummer: 'RE-2026-1510', stornoAm: Date.UTC(2026, 8, 20, 10) },
      { id: 'g', invoiceNumber: 'RE-2026-1501', projectNumber: '2026-042', customerName: 'Max',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Offen', totalBrutto: 504 },
    ] as unknown as (Invoice & { id: string })[];
    zeige('/invoices?ansicht=alle');
    const gueltig = await rechnungOeffnen('RE-2026-1501');
    expect(handlung({ name: 'E-Rechnung (ebInterface) …' }, gueltig)).toBeInTheDocument();
    cleanup();
    zeige('/invoices?ansicht=alle');
    const fenster = await rechnungOeffnen('RE-2026-1500');
    expect(within(fenster).queryByRole('button', { name: 'E-Rechnung (ebInterface) …' })).toBeNull();
    await userEvent.click(handlung({ name: 'Stornorechnung als E-Rechnung …' }, fenster));
    expect(await screen.findByRole('dialog', { name: 'E-Rechnung — Stornorechnung RE-2026-1510' })).toBeInTheDocument();
  });

  /*
    TESTBERICHT 30.09.2026, M21 — „200 € zurückzuzahlen“ bei RE-2026-1500
    liess sich nicht als Rückzahlung buchen.
  */
  it('bucht das Guthaben als Rückzahlung — vorgewählt und eingesetzt', async () => {
    createZahlung.mockClear();
    erfassteZahlungen = [];
    rechnungen = [
      { id: 's', invoiceNumber: 'RE-2026-1500', projectNumber: '2026-042', customerName: 'Max',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Storniert', totalBrutto: 504,
        bezahltBetrag: 200 },
    ] as unknown as (Invoice & { id: string })[];
    bisherigeZahlungen = [{ id: 'z1', invoiceId: 's', datum: '2026-09-10', betrag: 200, art: 'Überweisung' }];
    zeige();
    await rechnungOeffnen('RE-2026-1500');
    await userEvent.click(await waitFor(() => handlung({ name: 'Guthaben zurückzahlen …' })));
    expect(await screen.findByLabelText('Richtung')).toHaveValue('rueckzahlung');
    // D3-6: Komma und zwei Stellen, wie jedes Betragsfeld.
    expect(screen.getByLabelText(/^Zurückgezahlt/)).toHaveValue('200,00');
    expect(screen.queryByText(/Eine Zahlung hierauf wird zum Guthaben/)).toBeNull();
    await userEvent.click(handlung({ name: 'Rückzahlung buchen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalled());
    expect(erfassteZahlungen[0]).toMatchObject({ invoiceId: 's', betrag: -200, hinweis: 'Rückzahlung des Guthabens' });
    // Runde 3, G14: danach schliesst der Dialog, und die Meldung sagt, was gebucht ist.
    await waitFor(() => expect(screen.queryByLabelText('Richtung')).toBeNull());
    expect(await screen.findByText('Rückzahlung über € 200,00 gebucht')).toBeInTheDocument();
  });

  it('Gegenprobe: mehr als das Guthaben geht nicht zurück', async () => {
    createZahlung.mockClear();
    rechnungen = [
      { id: 's', invoiceNumber: 'RE-2026-1500', projectNumber: '2026-042', customerName: 'Max',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Storniert', totalBrutto: 504,
        bezahltBetrag: 200 },
    ] as unknown as (Invoice & { id: string })[];
    bisherigeZahlungen = [{ id: 'z1', invoiceId: 's', datum: '2026-09-10', betrag: 200, art: 'Überweisung' }];
    zeige();
    await rechnungOeffnen('RE-2026-1500');
    await userEvent.click(await waitFor(() => handlung({ name: 'Guthaben zurückzahlen …' })));
    const feld = await screen.findByLabelText(/^Zurückgezahlt/);
    await userEvent.clear(feld);
    await userEvent.type(feld, '250');
    await userEvent.click(handlung({ name: 'Rückzahlung buchen' }));
    expect(await screen.findByText(/höchstens € 200,00/)).toBeInTheDocument();
    expect(createZahlung).not.toHaveBeenCalled();
  });

  /*
    DURCHSICHT 09.11.2026: zahlte der Kunde die Mahnung samt Spesen und
    Zinsen, wurde das Mehr zum Guthaben, und der Dialog schlug die Rückzahlung
    vor. Jetzt teilt er auf: der Rest auf die Rechnung, das Mehr bis zur
    Mahnforderung als Mahnspesen und Zinsen.
  */
  describe('Mahnspesen und Zinsen nach einer Mahnung', () => {
    const gemahnt = {
      id: 'g', companyId: 'perl', invoiceNumber: 'RE-2026-1600', projectNumber: '2026-042', customerName: 'Max',
      invoiceDate: '2026-07-01', dueDate: '2026-07-15', paymentStatus: 'Überfällig', totalBrutto: 1200,
      bezahltBetrag: 0, mahnstufe: 2, gemahntAm: '2026-08-20', mahnfrist: '2026-08-27', mahnspesen: 10,
    } as unknown as Invoice & { id: string };
    const mahnungMit = (inhalt: Record<string, unknown>) => gespeicherteMahnungen.mockImplementation(async () => [
      { id: 'm2', invoiceId: 'g', stufe: 2, datum: '2026-08-20', frist: '2026-08-27', spesen: 10,
        inhalt: { titel: 'Mahnung', stufe: 2, rechnung: { nummer: 'RE-2026-1600' }, offen: 1213.16, kosten: 10, zeilen: [], ...inhalt } },
    ]);
    async function dialog() {
      zeige();
      await rechnungOeffnen('RE-2026-1600');
      await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
      return screen.findByRole('dialog', { name: /Zahlungen — RE-2026-1600/ });
    }
    beforeEach(() => {
      createZahlung.mockClear();
      createZahlungAufgeteilt.mockClear();
      erfassteZahlungen = [];
      bisherigeZahlungen = [];
      rechnungen = [gemahnt];
    });

    it('teilt den Eingang auf: Rest auf die Rechnung, Spesen und Zinsen getrennt — kein Guthaben', async () => {
      mahnungMit({ zinsen: 3.16 });
      const d = await dialog();
      const betrag = within(d).getByLabelText(/^Betrag/);
      await userEvent.clear(betrag);
      await userEvent.type(betrag, '1213,16');
      expect(await within(d).findByLabelText(/^Davon Mahnspesen und Zinsen/)).toHaveValue('13,16');
      expect(within(d).getByText(/Die letzte Mahnung forderte € 13,16 an Mahnspesen und Zinsen/)).toBeInTheDocument();
      await userEvent.click(handlung({ name: 'Zahlung eintragen' }, d));
      await waitFor(() => expect(createZahlungAufgeteilt).toHaveBeenCalled());
      expect(createZahlungAufgeteilt.mock.calls[0]).toEqual([
        'perl', expect.objectContaining({ invoiceId: 'g', betrag: 1200, art: 'Überweisung' }), { mahnkosten: 13.16 },
      ]);
      expect(createZahlung).not.toHaveBeenCalled();
      expect(screen.queryByText(/mehr als offen — als Guthaben/)).toBeNull();
    });

    it('was über die Mahnforderung hinausgeht, bleibt eine Frage nach dem Guthaben', async () => {
      mahnungMit({ zinsen: 3.16 });
      const d = await dialog();
      const betrag = within(d).getByLabelText(/^Betrag/);
      await userEvent.clear(betrag);
      await userEvent.type(betrag, '1300');
      expect(await within(d).findByLabelText(/^Davon Mahnspesen und Zinsen/)).toHaveValue('13,16');
      await userEvent.click(handlung({ name: 'Zahlung eintragen' }, d));
      expect(await within(d).findByText(/Das sind € 86,84 mehr als offen/)).toBeInTheDocument();
      expect(createZahlungAufgeteilt).not.toHaveBeenCalled();
    });

    it('weist mehr Mahnspesen ab, als die Mahnung noch fordert', async () => {
      mahnungMit({ zinsen: 3.16 });
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'g', datum: '2026-08-25', betrag: 10, art: 'Mahnkosten' }];
      const d = await dialog();
      const betrag = within(d).getByLabelText(/^Betrag/);
      await userEvent.clear(betrag);
      await userEvent.type(betrag, '1213,16');
      const anteil = await within(d).findByLabelText(/^Davon Mahnspesen und Zinsen/);
      // Offen sind nur noch 3,16 €.
      expect(anteil).toHaveValue('3,16');
      await userEvent.clear(anteil);
      await userEvent.type(anteil, '13,16');
      await userEvent.click(handlung({ name: 'Zahlung eintragen' }, d));
      expect(await within(d).findByText(/höchstens € 3,16 verbuchen/)).toBeInTheDocument();
      expect(createZahlungAufgeteilt).not.toHaveBeenCalled();
      // Die schon bezahlten Mahnkosten zählen nicht auf die Rechnung und stehen als solche da.
      expect(within(d).getByText(/·\sMahnspesen und Zinsen/)).toBeInTheDocument();
      expect(within(d).getByLabelText('Stand der Rechnung')).toHaveTextContent(/^Rechnungsbetrag€ 1\D?200,00$/);
    });

    // Durchsicht G-4: der Geldweg bar mitbezahlter Mahnkosten steht in der Liste, Überweisung wie bisher ohne Zusatz.
    it('nennt in der Liste, wenn Mahnspesen und Zinsen bar kamen', async () => {
      mahnungMit({ zinsen: 3.16 });
      bisherigeZahlungen = [
        { id: 'z1', invoiceId: 'g', datum: '2026-08-25', betrag: 10, art: 'Mahnkosten', geldweg: 'Bar' },
        { id: 'z2', invoiceId: 'g', datum: '2026-08-26', betrag: 1, art: 'Mahnkosten' },
      ];
      const d = await dialog();
      expect(await within(d).findByText(/·\sMahnspesen und Zinsen, bar/)).toBeInTheDocument();
      expect(within(d).getAllByText(/·\sMahnspesen und Zinsen/)).toHaveLength(2);
    });

    it('ältere Mahnung: die Zinsen aus der Zeile des Zahlenblocks', async () => {
      mahnungMit({ zeilen: [['Mahnspesen', '10,00 €'], ['Verzugszinsen 4 % p. a., 35 Tage', '3,16 €']] });
      const d = await dialog();
      const betrag = within(d).getByLabelText(/^Betrag/);
      await userEvent.clear(betrag);
      await userEvent.type(betrag, '1213,16');
      expect(await within(d).findByLabelText(/^Davon Mahnspesen und Zinsen/)).toHaveValue('13,16');
    });

    it('Gleichbleiben: eine Teilzahlung ohne Mehr geht wie bisher ganz auf die Rechnung', async () => {
      mahnungMit({ zinsen: 3.16 });
      const d = await dialog();
      const betrag = within(d).getByLabelText(/^Betrag/);
      await userEvent.clear(betrag);
      await userEvent.type(betrag, '400');
      await userEvent.click(handlung({ name: 'Zahlung eintragen' }, d));
      await waitFor(() => expect(createZahlung).toHaveBeenCalled());
      expect(erfassteZahlungen[0]).toMatchObject({ invoiceId: 'g', betrag: 400, art: 'Überweisung' });
      expect(createZahlungAufgeteilt).not.toHaveBeenCalled();
    });

    it('eine stornierte Rechnung bietet keine Mahnspesen an — die Zahlung wird Guthaben', async () => {
      mahnungMit({ zinsen: 3.16 });
      rechnungen = [{ ...gemahnt, paymentStatus: 'Storniert', cancellationNote: 'Falscher Kunde', bezahltBetrag: 100 } as Invoice & { id: string }];
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'g', datum: '2026-08-25', betrag: 100, art: 'Überweisung' }];
      zeige();
      await rechnungOeffnen('RE-2026-1600');
      await userEvent.click(await waitFor(() => handlung({ name: 'Guthaben zurückzahlen …' })));
      const d = await screen.findByRole('dialog', { name: /Zahlungen — RE-2026-1600/ });
      await userEvent.selectOptions(await within(d).findByLabelText('Richtung'), 'eingang');
      await userEvent.type(within(d).getByLabelText(/^Betrag/), '50');
      await waitFor(() => expect(gespeicherteMahnungen).toHaveBeenCalled());
      expect(within(d).queryByLabelText(/^Davon Mahnspesen und Zinsen/)).toBeNull();
      expect(within(d).getByText('Diese Rechnung ist storniert. Eine Zahlung hierauf wird zum Guthaben des Kunden.')).toBeInTheDocument();
    });

    it('Gleichbleiben: ohne Mahnung kein Feld für Mahnspesen, und der Dialog fragt keine Mahnungen ab', async () => {
      rechnungen = [{ ...gemahnt, mahnstufe: 0, mahnspesen: 0 } as Invoice & { id: string }];
      const d = await dialog();
      await within(d).findByLabelText(/^Betrag/);
      await waitFor(() => expect(listZahlungen).toHaveBeenCalled());
      expect(within(d).queryByLabelText(/^Davon Mahnspesen und Zinsen/)).toBeNull();
      // Die eine Abfrage kommt aus dem Fenster der Rechnung (Paket 24, G-7), nicht aus dem Zahlungsdialog.
      expect(gespeicherteMahnungen).toHaveBeenCalledTimes(1);
    });
  });

  it('sagt bei einer bezahlten Rechnung, dass eine weitere Zahlung Guthaben wird (G15)', async () => {
    rechnungen = [
      { id: 'b', invoiceNumber: 'RE-2026-1003', projectNumber: '2026-001', customerName: 'Max',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 },
    ] as unknown as (Invoice & { id: string })[];
    // Seit Runde 6 (G22) rechnet der Hinweis mit den Eingängen im Dialog — sie gehören dazu.
    bisherigeZahlungen = [{ id: 'z1', invoiceId: 'b', datum: '2026-09-02', betrag: 100, art: 'Überweisung' }];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    await rechnungOeffnen('RE-2026-1003');
    await userEvent.click(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' })));
    expect(await screen.findByText(/schon bezahlt\. Eine weitere Zahlung wird zum Guthaben/)).toBeInTheDocument();
  });

  // Testbericht 30.09.2026, G15 — auch bei einer stornierten Rechnung steht da, was passiert.
  it('sagt bei einer stornierten Rechnung, dass eine Zahlung zum Guthaben wird (G15)', async () => {
    bisherigeZahlungen = [];
    rechnungen = [
      { id: 'x', invoiceNumber: 'RE-2026-1004', projectNumber: '2026-001', customerName: 'Max',
        invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Storniert', totalBrutto: 100 },
    ] as unknown as (Invoice & { id: string })[];
    // Erledigtes steht seit der Linie „Lot“ unter „Alle“, nicht im Arbeitsstand.
    zeige('/invoices?ansicht=alle');
    await rechnungOeffnen('RE-2026-1004');
    // Schon der Menüpunkt sagt es …
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen (wird Guthaben) …' })));
    // … und der Dialog noch einmal, bevor eingetragen wird.
    expect(await screen.findByText(
      'Diese Rechnung ist storniert. Eine Zahlung hierauf wird zum Guthaben des Kunden.',
    )).toBeInTheDocument();
    expect(screen.queryByText(/schon bezahlt/)).toBeNull();
    expect(handlung({ name: 'Zahlung eintragen' })).toBeInTheDocument();
  });
});

/*
  RUNDE 3, SELBST PRÜFEN — „Rechnungen seiner Baustellen lesen“ (M38). Die
  Projektleitung kommt nur mit der Freigabe her; die Datenbank zeigt ihr nur
  die Rechnungen ihrer Baustellen (tests/supabase/freigabenLagerProjektleitung).
  Die Seite bietet ihr deshalb nur, was sie darf: lesen.
*/
describe('Die Projektleitung liest nur', () => {
  const offeneRechnung = {
    id: 'pl1', invoiceNumber: 'RE-2026-0042', projectNumber: '2026-042', customerName: 'Familie Huber',
    invoiceDate: '2026-08-01', dueDate: '2026-08-15', address: 'Bergweg 3, 2700 Wiener Neustadt',
    totalNetto: 100, totalVat: 20, totalBrutto: 120, paymentStatus: 'Offen',
    positions: [{ label: 'Facharbeiterstunden', qty: 1, unit: 'h', unitPrice: 100, netto: 100 }],
  } as unknown as Invoice & { id: string };

  beforeEach(() => {
    (authWert.user as { role: string }).role = 'Projektleiter';
  });
  afterEach(() => {
    (authWert.user as { role: string }).role = 'Buchhaltung';
  });

  it('sieht die Liste mit Ansicht und PDF — ohne Anlegen, Zahlung, Mahnen, Storno und Export', async () => {
    rechnungen = [offeneRechnung];
    offene = [offeneRechnung];
    zeige();
    expect(await screen.findByText('Die Rechnungen deiner Baustellen — zum Lesen')).toBeInTheDocument();
    // „Ansehen“ ist das Seitenfenster selbst; darin nur „PDF laden“ — keine Handlung, die schreibt.
    const fenster = await rechnungOeffnen('RE-2026-0042');
    const knoepfe = within(fenster).getAllByRole('button').map((e) => e.getAttribute('aria-label') ?? e.textContent);
    expect(knoepfe).toEqual(['Schließen', 'PDF laden']);
    expect(screen.queryByRole('button', { name: 'Neue Rechnung' })).toBeNull();
    expect(screen.queryByText('Neue Rechnung aus Baustelle')).toBeNull();
    expect(screen.queryByText('Buchhaltungs-Export')).toBeNull();
    expect(screen.queryByText(/^Zu mahnen/)).toBeNull();
    // Was sie nicht lesen darf, wird gar nicht erst gefragt.
    expect(scheineUnverrechnet).not.toHaveBeenCalled();
  });

  it('Gegenprobe: die Buchhaltung bekommt alles', async () => {
    (authWert.user as { role: string }).role = 'Buchhaltung';
    rechnungen = [offeneRechnung];
    offene = [offeneRechnung];
    zeige();
    await neueRechnung();
    expect(await screen.findByText('Neue Rechnung aus Baustelle')).toBeInTheDocument();
    expect(await screen.findByText(/^Zu mahnen/)).toBeInTheDocument();
    const fenster = await rechnungOeffnen('RE-2026-0042');
    expect(handlung({ name: 'Zahlung erfassen' }, fenster)).toBeInTheDocument();
    expect(handlung({ name: 'Stornieren' }, fenster)).toBeInTheDocument();
  });
});

/*
  DIE LINIE „LOT“ (Protokoll E6/E8). Was neu ist und was es zusagt:
  Arbeitsstand als Standard und nach Dringlichkeit gruppiert, „Alle“ einen
  Tipp entfernt, Gruppen höchstens zwanzig Zeilen, antippbare Kennzahlen,
  „Neue Rechnung“ im Seitenkopf, die Handlungen im Seitenfenster der Zeile.
  Jede Prüfung hier wäre gegen den Stand vor dem Umbau rot.
*/
describe('Linie „Lot“ — die Rechnungsliste', () => {
  const rechnung = (nr: string, p: Partial<Invoice> = {}): Invoice & { id: string } =>
    ({
      id: `id-${nr}`, companyId: 'perl', invoiceNumber: `RE-2026-${nr}`, projectNumber: '2026-042',
      customerName: `Kunde ${nr}`, invoiceDate: '2026-08-20', dueDate: '2099-01-01', totalNetto: 100,
      totalVat: 20, totalBrutto: 120, vatRate: 0.2, paymentStatus: 'Offen', ...p,
    }) as unknown as Invoice & { id: string };

  function Adresse() {
    const ort = useLocation();
    return <output data-testid="adresse">{ort.search}</output>;
  }
  function zeigeMitAdresse(adresse = '/invoices') {
    return render(
      <MemoryRouter initialEntries={[adresse]}>
        <ToastProvider>
          <InvoicesView />
          <Adresse />
        </ToastProvider>
      </MemoryRouter>,
    );
  }

  it('zeigt zuerst den Arbeitsstand — überfällig vor offen, Bezahltes nicht', async () => {
    rechnungen = [
      rechnung('0043'),
      rechnung('0042', { dueDate: '2026-07-15' }),
      rechnung('0044', { paymentStatus: 'Bezahlt', bezahltBetrag: 120 }),
    ];
    zeige();
    await waitFor(() => handlung({ name: / RE-2026-0042$/ }));
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['1 Überfällig', '1 Offen']);
    const reihenfolge = screen.getAllByRole('button', { name: / RE-2026-004\d$/ }).map((b) => b.textContent);
    expect(reihenfolge).toEqual(['Kunde 0042 RE-2026-0042', 'Kunde 0043 RE-2026-0043']);
    expect(screen.queryByRole('button', { name: / RE-2026-0044$/ })).toBeNull();
    expect(handlung({ name: 'Offen' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('„Alle“ zeigt auch das Erledigte — und steht danach in der Adresse', async () => {
    rechnungen = [rechnung('0043'), rechnung('0044', { paymentStatus: 'Bezahlt', bezahltBetrag: 120 })];
    zeigeMitAdresse();
    await waitFor(() => handlung({ name: / RE-2026-0043$/ }));
    await userEvent.click(handlung({ name: 'Alle' }));
    expect(await waitFor(() => handlung({ name: / RE-2026-0044$/ }))).toBeInTheDocument();
    expect(screen.getByTestId('adresse')).toHaveTextContent('ansicht=alle');
  });

  it('Gegenprobe: „Erledigt“ zeigt nur das Erledigte', async () => {
    rechnungen = [rechnung('0043'), rechnung('0044', { paymentStatus: 'Bezahlt', bezahltBetrag: 120 })];
    zeige('/invoices?ansicht=erledigt');
    expect(await waitFor(() => handlung({ name: / RE-2026-0044$/ }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: / RE-2026-0043$/ })).toBeNull();
  });

  it('bricht eine Gruppe nach zwanzig Zeilen ab und sagt, wie viele noch kommen', async () => {
    rechnungen = Array.from({ length: 23 }, (_, i) => rechnung(String(1000 + i)));
    zeige();
    await screen.findAllByRole('button', { name: / RE-2026-1\d{3}$/ });
    expect(screen.getAllByRole('button', { name: / RE-2026-1\d{3}$/ })).toHaveLength(20);
    await userEvent.click(handlung({ name: 'und 3 weitere anzeigen' }));
    expect(screen.getAllByRole('button', { name: / RE-2026-1\d{3}$/ })).toHaveLength(23);
  });

  it('die Kennzahlen führen in die passende Ansicht', async () => {
    zeige();
    const link = (await screen.findAllByText('Überfällig')).find((e) => e.classList.contains('lage-name'))!.closest('a');
    expect(link).toHaveAttribute('href', `/invoices?status=${encodeURIComponent('Überfällig')}`);
    const offen = screen.getByText('Offen gesamt', { selector: '.lage-name' }).closest('a');
    expect(offen).toHaveAttribute('href', '/invoices?ansicht=offen');
  });

  it('die Suche stellt auf „Alle“ und kehrt danach in den Arbeitsstand zurück', async () => {
    rechnungen = [rechnung('0043')];
    zeige();
    const feld = await screen.findByLabelText('Suche');
    await userEvent.type(feld, 'Kunde');
    expect(handlung({ name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.clear(feld);
    expect(handlung({ name: 'Offen' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('„Neue Rechnung“ öffnet das Formular, „Schließen“ nimmt es wieder weg', async () => {
    zeige();
    (await screen.findAllByRole('button', { name: 'Neue Rechnung' }))[0];
    expect(screen.queryByRole('combobox', { name: /Baustelle/ })).toBeNull();
    await neueRechnung();
    expect(await screen.findByRole('combobox', { name: /Baustelle/ })).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Schließen' }));
    expect(screen.queryByRole('combobox', { name: /Baustelle/ })).toBeNull();
  });

  it('eine Handlung schliesst das Seitenfenster und gibt den Fokus dem Dialog', async () => {
    rechnungen = [rechnung('0042')];
    zeige();
    await rechnungOeffnen('RE-2026-0042');
    await userEvent.click(handlung({ name: 'Zahlung erfassen' }));
    const dialog = await screen.findByRole('dialog', { name: /Zahlungen — RE-2026-0042/ });
    expect(screen.queryByRole('dialog', { name: /^Rechnung RE-2026-0042/ })).toBeNull();
    // Nicht auf der Zeile hinter dem Dialog — dorthin gäbe das Fenster ihn sonst zurück.
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
  });

  it('das Seitenfenster zeigt den Stand von jetzt — nach einem Storno die Handlungen des Stornos', async () => {
    rechnungen = [rechnung('0042')];
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0042');
    expect(handlung({ name: 'Stornieren' }, fenster)).toBeInTheDocument();
    act(() => liveMeldung?.([rechnung('0042', { paymentStatus: 'Storniert', cancellationNote: 'Falscher Kunde' })]));
    expect(within(fenster).queryByRole('button', { name: 'Stornieren' })).toBeNull();
    expect(handlung({ name: 'Stornorechnung ausstellen …' }, fenster)).toBeInTheDocument();
  });

  /*
    DURCHSICHT 09.11.2026: der Dialog versprach „das Datum des Stornos“; die
    Stornorechnung trägt aber den Tag ihrer Ausstellung (`stornoBelegTag`).
  */
  it('der Dialog „Stornorechnung ausstellen?“ nennt das heutige Datum, nicht das des Stornos', async () => {
    rechnungen = [rechnung('0042')];
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0042');
    act(() => liveMeldung?.([rechnung('0042', { paymentStatus: 'Storniert', cancellationNote: 'Falscher Kunde' })]));
    await userEvent.click(handlung({ name: 'Stornorechnung ausstellen …' }, fenster));
    const dialog = await screen.findByRole('dialog', { name: 'Stornorechnung ausstellen?' });
    expect(within(dialog).getByText(
      'Sie bekommt die nächste Nummer aus dem Rechnungskreis und das heutige Datum. Danach lässt sich der Storno von RE-2026-0042 nicht mehr aufheben.',
    )).toBeInTheDocument();
    expect(within(dialog).queryByText(/Datum des Stornos/)).toBeNull();
  });

  it('die Zeile im Mahnlauf öffnet die Rechnung, auch wenn sie in der Liste nicht steht', async () => {
    kartenAufgeklappt();
    rechnungen = [];
    offene = [rechnung('0001', { dueDate: '2024-03-01', customerName: 'Altkunde' })];
    zeige();
    const karte = (await screen.findByText(/^Zu mahnen/)).closest('section')!;
    await userEvent.click(handlung({ name: /^Altkunde/ }, karte));
    expect(await screen.findByRole('dialog', { name: /RE-2026-0001/ })).toBeInTheDocument();
  });
});

/*
  KEINE HALBTRANSPARENTEN FLÄCHEN, KEINE GESTRICHELTEN LINIEN, nur zwei
  Schriftstärken (Linie „Lot“, Leitfaden „Gestaltung“). In der
  Rechnungsansicht standen `ring-brand/30`, `border-line/60` und
  `ring-warning/30`; dieser Abgleich hält fest, dass keine zurückkommt.
*/
describe('Linie „Lot“ — deckende Farben in den Rechnungsansichten', () => {
  const VERBOTEN = /\b(?:bg|border|ring|text|divide|outline|from|to|via)-[a-z-]+\/\d{1,3}\b|\bfont-(?:medium|bold)\b|\bborder-(?:dashed|dotted)\b/;
  const dateien = readdirSync('src/features/invoices').filter((n) => n.endsWith('.tsx'));

  it('Gegenprobe: das Muster erkennt die alten Klassen', () => {
    expect('focus:ring-brand/30').toMatch(VERBOTEN);
    expect('border-b border-line/60').toMatch(VERBOTEN);
    expect('font-medium').toMatch(VERBOTEN);
  });

  it.each(dateien)('%s', (datei) => {
    const quelle = readFileSync(`src/features/invoices/${datei}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(quelle).not.toMatch(VERBOTEN);
  });
});

/*
  TESTBERICHT RUNDE 6, PAKET 2 — Abrechnungsstand, Schlussrechnung, Zahlungen.
  Jede Prüfung mit dem Fall aus dem Bericht; was gleich bleiben muss, prüft
  eine eigene.
*/
describe('Runde 6, Paket 2', () => {
  const inv = (id: string, nr: string, teil: Partial<Invoice> = {}) =>
    ({
      id, companyId: 'perl', invoiceNumber: nr, projectNumber: '2026-042', customerName: 'Familie Huber',
      invoiceDate: '2026-08-25', dueDate: '2026-09-08', paymentStatus: 'Offen', art: 'einzel',
      totalNetto: 100, totalVat: 20, totalBrutto: 120, ...teil,
    }) as unknown as Invoice & { id: string };

  describe('Zahlungsdialog (G22, G26)', () => {
    beforeEach(() => {
      createZahlung.mockClear();
      erfassteZahlungen = [];
    });

    it('„schon bezahlt“ verschwindet, sobald die Zahlung gelöscht ist (G22)', async () => {
      rechnungen = [inv('b', 'RE-2026-1003', { paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 })];
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'b', datum: '2026-08-30', betrag: 100, art: 'Überweisung' }];
      zeige('/invoices?ansicht=alle');
      await rechnungOeffnen('RE-2026-1003');
      await userEvent.click(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' })));
      expect(await screen.findByText(/schon bezahlt\. Eine weitere Zahlung wird zum Guthaben/)).toBeInTheDocument();
      await userEvent.click(handlung({ name: /^Zahlung vom .* löschen$/ }));
      bisherigeZahlungen = [];
      await userEvent.click(handlung({ name: 'Ja, löschen' }));
      expect(await screen.findByText('Auf diese Rechnung ist noch nichts eingegangen.')).toBeInTheDocument();
      expect(screen.queryByText(/schon bezahlt/)).toBeNull();
    });

    /* Durchsicht 09.11.2026: ein Fehler beim Löschen ging ohne Meldung unter. */
    it('nennt den Grund, wenn das Löschen einer Zahlung scheitert — die Zahlung bleibt stehen', async () => {
      const db = await import('@/lib/db/zahlungen');
      vi.mocked(db.deleteZahlung).mockRejectedValueOnce(new Error('Failed to fetch'));
      rechnungen = [inv('b', 'RE-2026-1003', { paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 })];
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'b', datum: '2026-08-30', betrag: 100, art: 'Überweisung' }];
      zeige('/invoices?ansicht=alle');
      await rechnungOeffnen('RE-2026-1003');
      await userEvent.click(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' })));
      await userEvent.click(await waitFor(() => handlung({ name: /^Zahlung vom .* löschen$/ })));
      await userEvent.click(handlung({ name: 'Ja, löschen' }));
      expect(await screen.findByText(/Die Zahlung konnte nicht gelöscht werden\. Keine Verbindung/)).toBeInTheDocument();
      expect(screen.queryByText('Zahlung gelöscht')).toBeNull();
      // Die Rückfrage steht noch: ein zweiter Versuch ist ein Klick.
      expect(handlung({ name: 'Ja, löschen' })).toBeInTheDocument();
    });

    it('Gleichbleiben: gelingt das Löschen, meldet es das und zeigt keinen Fehler', async () => {
      const db = await import('@/lib/db/zahlungen');
      vi.mocked(db.deleteZahlung).mockClear();
      rechnungen = [inv('b', 'RE-2026-1003', { paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 })];
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'b', datum: '2026-08-30', betrag: 100, art: 'Überweisung' }];
      zeige('/invoices?ansicht=alle');
      await rechnungOeffnen('RE-2026-1003');
      await userEvent.click(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' })));
      await userEvent.click(await waitFor(() => handlung({ name: /^Zahlung vom .* löschen$/ })));
      bisherigeZahlungen = [];
      await userEvent.click(handlung({ name: 'Ja, löschen' }));
      expect(await screen.findByText('Zahlung gelöscht')).toBeInTheDocument();
      expect(db.deleteZahlung).toHaveBeenCalledWith('z1');
      expect(screen.queryByText(/nicht gelöscht werden/)).toBeNull();
    });

    /* G-9: Gegenprobe — ohne die Nachfrage gibt es kein Feld, und die Löschung ginge ohne Grund hinaus. */
    it('liegt die Zahlung schon bei der Kanzlei, verlangt das Löschen einen Grund', async () => {
      const db = await import('@/lib/db/zahlungen');
      vi.mocked(db.deleteZahlung).mockClear();
      zahlungsstapelMitTag.mockResolvedValueOnce({ id: 'u1', art: 'zahlungen', uebergebenAm: Date.UTC(2026, 8, 1, 8) });
      rechnungen = [inv('b', 'RE-2026-1003', { paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 })];
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'b', datum: '2026-08-30', betrag: 100, art: 'Überweisung' }];
      zeige('/invoices?ansicht=alle');
      await rechnungOeffnen('RE-2026-1003');
      await userEvent.click(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' })));
      await userEvent.click(await waitFor(() => handlung({ name: /^Zahlung vom .* löschen$/ })));
      expect(await screen.findByText(/seit 01\.09\.2026 bei der Kanzlei/)).toBeInTheDocument();
      expect(zahlungsstapelMitTag).toHaveBeenLastCalledWith('perl', '2026-08-30');
      expect(handlung({ name: 'Ja, löschen' })).toBeDisabled();
      await userEvent.type(document.getElementById('zahlung-loeschgrund')!, 'Doppelt erfasst');
      await userEvent.click(handlung({ name: 'Ja, löschen' }));
      await waitFor(() => expect(db.deleteZahlung).toHaveBeenCalledWith('z1', 'Doppelt erfasst'));
    });

    it('lässt sich nicht laden, ob sie dort liegt: das Feld steht da, gesperrt wird nichts', async () => {
      zahlungsstapelMitTag.mockRejectedValueOnce(new Error('offline'));
      rechnungen = [inv('b', 'RE-2026-1003', { paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 })];
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'b', datum: '2026-08-30', betrag: 100, art: 'Überweisung' }];
      zeige('/invoices?ansicht=alle');
      await rechnungOeffnen('RE-2026-1003');
      await userEvent.click(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' })));
      await userEvent.click(await waitFor(() => handlung({ name: /^Zahlung vom .* löschen$/ })));
      expect(await screen.findByText(/ließ sich nicht laden/)).toBeInTheDocument();
      expect(handlung({ name: 'Ja, löschen' })).toBeEnabled();
    });

    it('fragt nach, bevor mehr als offen gebucht wird, und bucht dann als Guthaben (G26)', async () => {
      rechnungen = [inv('o', 'RE-2026-1005', { totalBrutto: 100 })];
      bisherigeZahlungen = [];
      zeige();
      await rechnungOeffnen('RE-2026-1005');
      await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
      const betrag = await screen.findByLabelText(/^Betrag/);
      await userEvent.clear(betrag);
      await userEvent.type(betrag, '150');
      await userEvent.click(handlung({ name: 'Zahlung eintragen' }));
      expect(await screen.findByText(/Das sind € 50,00 mehr als offen — als Guthaben des Kunden buchen\?/)).toBeInTheDocument();
      expect(createZahlung).not.toHaveBeenCalled();
      await userEvent.click(handlung({ name: 'Als Guthaben buchen' }));
      await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
      expect(erfassteZahlungen[0]).toMatchObject({ invoiceId: 'o', betrag: 150 });
    });

    it('Gleichbleiben: der offene Betrag und eine Zahlung auf eine bezahlte Rechnung gehen ohne Rückfrage', async () => {
      rechnungen = [inv('o', 'RE-2026-1005', { totalBrutto: 100 })];
      bisherigeZahlungen = [];
      zeige();
      await rechnungOeffnen('RE-2026-1005');
      await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
      expect(await screen.findByLabelText(/^Betrag/)).toHaveValue('100,00');
      await userEvent.click(handlung({ name: 'Zahlung eintragen' }));
      await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
      expect(screen.queryByText(/mehr als offen/)).toBeNull();
      cleanup();

      // Schon bezahlt: der Hinweis oben sagt es — keine zweite Rückfrage.
      rechnungen = [inv('b', 'RE-2026-1003', { paymentStatus: 'Bezahlt', totalBrutto: 100, bezahltBetrag: 100 })];
      bisherigeZahlungen = [{ id: 'z1', invoiceId: 'b', datum: '2026-08-30', betrag: 100, art: 'Überweisung' }];
      zeige('/invoices?ansicht=alle');
      await rechnungOeffnen('RE-2026-1003');
      await userEvent.click(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' })));
      await screen.findByText(/schon bezahlt/);
      const betrag = screen.getByLabelText(/^Betrag/);
      await userEvent.clear(betrag);
      await userEvent.type(betrag, '20');
      await userEvent.click(handlung({ name: 'Zahlung eintragen' }));
      await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(2));
      expect(screen.queryByText(/mehr als offen/)).toBeNull();
    });
  });

  describe('Storno (G27, M7)', () => {
    async function stornoOeffnen(nr: string) {
      const fenster = await rechnungOeffnen(nr);
      await userEvent.click(handlung({ name: 'Stornieren' }, fenster));
      // Zieht eine Schlussrechnung sie ab, heißt der Dialog „Stornieren nicht möglich“ (R7-G2).
      return screen.findByRole('dialog', { name: /^(Rechnung stornieren\?|Stornieren nicht möglich)$/ });
    }

    it('die Anzahlung gibt nichts frei — der Text sagt es (G27)', async () => {
      rechnungen = [inv('a', 'RE-2026-1508', { art: 'anzahlung' })];
      zeige();
      const dialog = await stornoOeffnen('RE-2026-1508');
      expect(within(dialog).getByText(/Eine Anzahlung verrechnet keine Stunden und kein Material — freigegeben wird deshalb nichts\./)).toBeInTheDocument();
      expect(within(dialog).queryByText(/Zeiteinträge werden wieder freigegeben/)).toBeNull();
      await waitFor(() => expect(listInvoicesForProject).toHaveBeenCalled());
    });

    it('warnt, wenn die Schlussrechnung die Anzahlung abzieht (M7)', async () => {
      const anz = inv('a', 'RE-2026-1508', { art: 'anzahlung' });
      rechnungen = [anz];
      derBaustelle = [anz, inv('s', 'RE-2026-1510', { art: 'schluss', vorrechnungen: [{ invoiceId: 'a' } as never] })];
      zeige();
      const dialog = await stornoOeffnen('RE-2026-1508');
      expect(await within(dialog).findByText(/Die Schlussrechnung RE-2026-1510 zieht RE-2026-1508 ab/)).toBeInTheDocument();
    });

    it('warnt, wenn eine spätere Schlussrechnung nach der Teilrechnung abrechnet (M7)', async () => {
      const teil = inv('t', 'RE-2026-1509', { art: 'teil', invoiceDate: '2026-08-21', linkedEntries: ['z1'] });
      rechnungen = [teil];
      derBaustelle = [teil, inv('s', 'RE-2026-1510', { art: 'schluss', invoiceDate: '2026-08-28' })];
      zeige();
      const dialog = await stornoOeffnen('RE-2026-1509');
      expect(await within(dialog).findByText(/Die Schlussrechnung RE-2026-1510 rechnet nur ab, was nach dieser Teilrechnung kam/)).toBeInTheDocument();
      // Sie verknüpft nur Zeiteinträge — der Satz nennt nur die (R7-G2).
      expect(within(dialog).getByText(/die verknüpften Zeiteinträge werden wieder freigegeben/)).toBeInTheDocument();
    });

    /*
      TESTBERICHT RUNDE 7, R7-G2: „Stornieren“ blieb aktiv, obwohl die
      Schlussrechnung die Teilrechnung abzieht — erst die Datenbank wies ab.
    */
    it('sperrt den Storno einer abgezogenen Teilrechnung und nennt den Grund (R7-G2)', async () => {
      const teil = inv('t', 'RE-2026-1511', { art: 'teil', linkedEntries: [], linkedWorkSheets: [] });
      rechnungen = [teil];
      derBaustelle = [teil, inv('s', 'RE-2026-1516', { art: 'schluss', vorrechnungen: [{ invoiceId: 't' } as never] })];
      zeige();
      const dialog = await stornoOeffnen('RE-2026-1511');
      expect(await within(dialog).findByText(/Die Schlussrechnung RE-2026-1516 zieht RE-2026-1511 ab/)).toBeInTheDocument();
      expect(within(dialog).getByRole('heading', { name: 'Stornieren nicht möglich' })).toBeInTheDocument();
      expect(handlung({ name: 'Stornieren' }, dialog)).toBeDisabled();
      expect(within(dialog).queryByLabelText(/^Grund/)).toBeNull();
      expect(within(dialog).queryByText(/werden wieder freigegeben/)).toBeNull();
    });

    it('Gegenprobe: ohne Abzug bleibt der Storno möglich, eine Pauschal-Teilrechnung gibt nichts frei (R7-G2)', async () => {
      const teil = inv('t', 'RE-2026-1511', { art: 'teil', linkedEntries: [], linkedWorkSheets: [] });
      rechnungen = [teil];
      derBaustelle = [teil];
      zeige();
      const dialog = await stornoOeffnen('RE-2026-1511');
      await waitFor(() => expect(handlung({ name: 'Stornieren' }, dialog)).toBeEnabled());
      expect(within(dialog).getByText('RE-2026-1511 wird storniert. Sie verknüpft keine Zeiteinträge und keine Scheine — freigegeben wird deshalb nichts.')).toBeInTheDocument();
      expect(within(dialog).getByLabelText(/^Grund/)).toBeInTheDocument();
    });

    /*
      G-3: mit der Schlussrechnung fällig gestellte Deckungsrücklässe blieben
      nach ihrem Storno fällig und wurden gemahnt, ohne dass es jemand sah.
    */
    const deckung = (rest: Partial<Invoice>) => inv('t', 'RE-2026-1509', {
      art: 'teil', totalBrutto: 1200, paymentStatus: 'Teilbezahlt', bezahltBetrag: 1140,
      ruecklassArt: 'deckung', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2027-06-30',
      ruecklassFaelligGestellt: '2026-09-15', ...rest,
    });
    it('Storno der Schlussrechnung nennt die fällig gestellten Deckungsrücklässe und ändert sie nicht selbst (G-3)', async () => {
      vi.mocked(ruecklassFaelligStellen).mockClear();
      const s = inv('s', 'RE-2026-1510', { art: 'schluss', invoiceDate: '2026-08-28' });
      rechnungen = [s];
      derBaustelle = [s, deckung({}), { ...deckung({ ruecklassFaelligGestellt: null }), id: 't2', invoiceNumber: 'RE-2026-1507' }];
      zeige();
      const dialog = await stornoOeffnen('RE-2026-1510');
      expect(await within(dialog).findByText(
        /Fällig gestellt ist der Deckungsrücklass von RE-2026-1509 \(€\s60,00, fällig 15\.09\.2026\)\. .*„Fälligkeit des Deckungsrücklasses ändern“/)).toBeInTheDocument();
      await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'Falsche Menge');
      await userEvent.click(handlung({ name: 'Stornieren' }, dialog));
      await waitFor(() => expect(cancelInvoice).toHaveBeenCalledWith(expect.objectContaining({ id: 's' }), 'Falsche Menge'));
      expect(ruecklassFaelligStellen).not.toHaveBeenCalled();
    });

    it('beim Neuausstellen bleiben sie fällig — die neue Schlussrechnung tritt an ihre Stelle (G-3)', async () => {
      const s = inv('s', 'RE-2026-1510', { art: 'schluss', invoiceDate: '2026-08-28' });
      rechnungen = [s];
      derBaustelle = [s, deckung({})];
      zeige();
      const fenster = await rechnungOeffnen('RE-2026-1510');
      await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren und neu ausstellen …' }, fenster)));
      const dialog = await screen.findByRole('dialog', { name: /Stornieren und neu ausstellen/ });
      expect(await within(dialog).findByText(/^Bleibt fällig, .*RE-2026-1509 \(€\s60,00, fällig 15\.09\.2026\)/)).toBeInTheDocument();
    });

    it('Gleichbleiben: ohne fällig gestellten Rücklass sagt der Storno der Schlussrechnung nichts dazu; lässt es sich nicht prüfen, sagt er das', async () => {
      const s = inv('s', 'RE-2026-1510', { art: 'schluss', invoiceDate: '2026-08-28' });
      rechnungen = [s];
      derBaustelle = [s, deckung({ ruecklassFaelligGestellt: null })];
      const { unmount } = zeige();
      let dialog = await stornoOeffnen('RE-2026-1510');
      await waitFor(() => expect(handlung({ name: 'Stornieren' }, dialog)).toBeEnabled());
      expect(within(dialog).queryByText(/Deckungsrückl/)).toBeNull();
      unmount();
      baustellenAbfrageWirft = true;
      zeige();
      dialog = await stornoOeffnen('RE-2026-1510');
      expect(await within(dialog).findByText(/Deckungsrücklässe fällig gestellt sind, ließ sich nicht prüfen/)).toBeInTheDocument();
      expect(handlung({ name: 'Stornieren' }, dialog)).toBeEnabled();
    });

    it('Gleichbleiben: ohne Schlussrechnung keine Warnung, die Rechnung gibt ihre Belege frei', async () => {
      const teil = inv('t', 'RE-2026-1509', { art: 'teil', linkedEntries: ['z1'], linkedWorkSheets: ['s1'] });
      rechnungen = [teil];
      derBaustelle = [teil];
      zeige();
      const dialog = await stornoOeffnen('RE-2026-1509');
      await waitFor(() => expect(listInvoicesForProject).toHaveBeenCalled());
      expect(within(dialog).getByText(/RE-2026-1509 wird storniert; die verknüpften Zeiteinträge.* werden wieder freigegeben\./)).toBeInTheDocument();
      expect(within(dialog).queryByText(/Schlussrechnung/)).toBeNull();
    });
  });

  describe('Schlussrechnung (M7, Hinweis 8)', () => {
    beforeEach(() => {
      authWert.company.rechnungsarten = true;
    });

    it('stellt keine zweite Schlussrechnung zusammen und nennt die erste (M7)', async () => {
      derBaustelle = [inv('s', 'RE-2026-1510', { art: 'schluss' })];
      zeige();
      await neueRechnung();
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
      await userEvent.selectOptions(screen.getByRole('combobox', { name: /Art der Rechnung/ }), 'schluss');
      await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
      expect(await screen.findByText(/Für diese Baustelle gibt es schon die Schlussrechnung RE-2026-1510\. Eine zweite gibt es nicht/)).toBeInTheDocument();
      // Ein Hinweis, kein Fehler (Testbericht Runde 7, R7-G2).
      expect(screen.getByText('Nichts zusammengestellt')).toBeInTheDocument();
      expect(screen.queryByText('Das hat nicht geklappt')).toBeNull();
      expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull();
    });

    /*
      DURCHSICHT 09.11.2026: nach der Schlussrechnung ließ sich noch eine
      Anzahlung (und auf Pauschale eine Teilrechnung) stellen, die niemand
      mehr abzog — ihre Umsatzsteuer stand zweimal auf Belegen.
    */
    it.each([
      ['anzahlung', 'Anzahlung vorbereiten', 'Anzahlungsrechnung'],
      ['teil', 'Positionen zusammenstellen', 'Teilrechnung'],
    ])('stellt nach der Schlussrechnung keine %s zusammen und nennt den Ausweg', async (art, knopf, wort) => {
      derBaustelle = [inv('s', 'RE-2026-1510', { art: 'schluss' })];
      zeige();
      await neueRechnung();
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
      await userEvent.selectOptions(screen.getByRole('combobox', { name: /Art der Rechnung/ }), art);
      await userEvent.click(handlung({ name: knopf }));
      expect(await screen.findByText(new RegExp(
        `Für diese Baustelle gibt es schon die Schlussrechnung RE-2026-1510\\. Eine ${wort} danach zöge niemand mehr ab`,
      ))).toBeInTheDocument();
      expect(screen.getByText(/bitte als „Rechnung“ zusammenstellen — oder RE-2026-1510 stornieren/)).toBeInTheDocument();
      expect(screen.getByText('Nichts zusammengestellt')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull();
    });

    it('Erhaltung: vor der Schlussrechnung und nach ihrem Storno gehen Anzahlung und Teilrechnung weiter', async () => {
      expect(await bisZurVorschau('anzahlung')).toBeInTheDocument();
      cleanup();
      expect(await bisZurVorschau('teil')).toBeInTheDocument();
      cleanup();
      derBaustelle = [inv('s', 'RE-2026-1510', { art: 'schluss', paymentStatus: 'Storniert' })];
      expect(await bisZurVorschau('anzahlung')).toBeInTheDocument();
      cleanup();
      expect(await bisZurVorschau('teil')).toBeInTheDocument();
    });

    it('ohne die Rechnungen der Baustelle entsteht keine Anzahlung', async () => {
      baustellenAbfrageWirft = true;
      zeige();
      await neueRechnung();
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
      await userEvent.selectOptions(screen.getByRole('combobox', { name: /Art der Rechnung/ }), 'anzahlung');
      await userEvent.click(handlung({ name: 'Anzahlung vorbereiten' }));
      expect(await screen.findByText(/nicht ausschließen, dass die Schlussrechnung schon gestellt ist/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull();
    });

    it('Gleichbleiben: als Rechnung geht es, und nach einer stornierten Schlussrechnung auch als Schlussrechnung', async () => {
      derBaustelle = [inv('s', 'RE-2026-1510', { art: 'schluss' })];
      expect(await bisZurVorschau('einzel')).toBeInTheDocument();
      cleanup();
      derBaustelle = [inv('s', 'RE-2026-1510', { art: 'schluss', paymentStatus: 'Storniert' })];
      expect(await bisZurVorschau('schluss')).toBeInTheDocument();
    });

    it('nennt die Teilrechnung, die ihre Stunden schon verrechnet hat — als Textzeile, ohne Abzug (Hinweis 8)', async () => {
      derBaustelle = [inv('t', 'RE-2026-1509', {
        art: 'teil', invoiceDate: '2026-08-21', leistungBis: '2026-08-19', linkedEntries: ['z0'],
      })];
      const erstellen = await bisZurVorschau('schluss');
      const text = 'Bereits mit Teilrechnung RE-2026-1509 vom 21.08.2026 (Leistung bis 19.08.2026) verrechnet und hier nicht enthalten.';
      expect(screen.getByLabelText('Text 1')).toHaveValue(text);
      // Kein Abzug: die Teilrechnung hat Belege verbraucht.
      expect(screen.queryByText(/abzüglich RE-2026-1509/)).toBeNull();
      await userEvent.click(erstellen);
      await waitFor(() => expect(lege).toHaveBeenCalled());
      const positionen = lege.mock.calls[0][0].positions as Array<{ label: string; art?: string }>;
      expect(positionen[0]).toMatchObject({ label: text, art: 'text' });
    });

    it('Gleichbleiben: ohne Teilrechnung und bei der Rechnung keine Textzeile', async () => {
      await bisZurVorschau('schluss');
      expect(screen.queryByLabelText('Text 1')).toBeNull();
      cleanup();
      derBaustelle = [inv('t', 'RE-2026-1509', { art: 'teil', linkedEntries: ['z0'] })];
      await bisZurVorschau('einzel');
      expect(screen.queryByLabelText('Text 1')).toBeNull();
    });

    it('der Hinweis bei der Anzahlung verspricht nicht mehr „die ganze Leistung“ (Hinweis 8)', async () => {
      zeige();
      await neueRechnung();
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Art der Rechnung/ }), 'anzahlung');
      expect(screen.getByText(/führt später die Leistung an, die noch auf keiner Rechnung steht/)).toBeInTheDocument();
      expect(screen.queryByText(/führt später die ganze Leistung an/)).toBeNull();
    });
  });

  describe('Abgleich mit den Scheinen (G16, G17)', () => {
    const offenerSchein = {
      ...SCHEIN, id: 'so', datum: '2026-08-20', material: [],
      zeiten: [{ datum: '2026-08-20', mitarbeiter: 'Max', minuten: 480 }],
    } as WorkSheet & { id: string };

    it('die Anzahlung zeigt keinen Abgleich — sie verrechnet keine Stunden (G17)', async () => {
      authWert.company.rechnungsarten = true;
      alleScheine = scheine = [offenerSchein];
      await bisZurVorschau('anzahlung');
      expect(screen.queryByText(/noch nicht verrechneter Schein bestätigt/)).toBeNull();
      expect(screen.queryByText(/Gebucht, aber ohne unterschriebenen Schein/)).toBeNull();
    });

    it('Gleichbleiben: bei der Rechnung steht der Abgleich weiter da', async () => {
      alleScheine = scheine = [offenerSchein];
      await bisZurVorschau();
      expect(screen.getByText(/Ein noch nicht verrechneter Schein bestätigt/)).toBeInTheDocument();
    });

    it('nennt bei Lehrlingsstunden ohne Schein das Lehrjahr, nicht „Facharbeiter“ (G16)', async () => {
      zeiten = [{ ...ZEIT, id: 'zl', userName: 'Test Lehrling', satz: 'lj2' } as TimeEntry & { id: string }];
      alleScheine = scheine = [{ ...offenerSchein, zeiten: [{ datum: '2026-08-21', mitarbeiter: 'Max', minuten: 60 }] }];
      await bisZurVorschau();
      expect(screen.getByText(/20\.08\. Test Lehrling, Lehrling, 2\. Lehrjahr:/)).toBeInTheDocument();
      expect(screen.queryByText(/Test Lehrling, Facharbeiter/)).toBeNull();
    });
  });

  describe('Material zwischen Teil- und Schlussrechnung (M4)', () => {
    const ausgabe = { art: 'ruestliste' as const, belegId: 'r1', datum: '2026-08-21', materialId: 'k1',
      name: 'Eckventil 1/2 Zoll', einheit: 'Stk', menge: 6 };

    it('mit Stichtag: was ein späterer Schein trägt, wird nicht vorgeschlagen — mit Tag und Menge', async () => {
      katalog = KATALOG;
      ausgabenListe = [ausgabe];
      scheine = [{ ...SCHEIN, id: 's28', datum: '2026-08-28', material: [{ name: 'Eckventil 1/2 Zoll', menge: 5, einheit: 'Stk' }] }];
      await bisZurVorschau();
      const bis = screen.getByLabelText('Leistung bis');
      fireEvent.change(bis, { target: { value: '2026-08-25' } });
      await userEvent.click(await waitFor(() => handlung({ name: 'Bis 25.08.2026 neu zusammenstellen' })));
      expect(await screen.findByText(/Nicht vorgeschlagen, weil es ein späterer Schein dieser Baustelle trägt/)).toBeInTheDocument();
      expect(screen.getByText(/Eckventil 1\/2 Zoll 5 Stk \(Schein vom 28\.08\.2026: 5 Stk\)/)).toBeInTheDocument();
      // 6 ausgegeben, 5 kommen mit dem Schein vom 28.08. — vorgeschlagen 1, nicht 6.
      expect(screen.getByText(/ausgegeben 6\sStk, auf späteren Scheinen 5/)).toBeInTheDocument();
      expect(screen.getByText('1 Stk')).toBeInTheDocument();
    });

    it('warnt, wenn eine frühere Rechnung das Material des Scheins schon ohne Schein trägt — gleich welcher Zeitraum', async () => {
      scheine = [SCHEIN];
      katalog = KATALOG;
      derBaustelle = [inv('t', 'RE-2026-0005', {
        art: 'teil', invoiceDate: '2026-08-15', leistungBis: '2026-08-14', linkedEntries: ['z0'],
        positions: [{ label: 'Eckventil 1/2 Zoll', qty: 6, unit: 'Stk', unitPrice: 8.5, netto: 51, materialId: 'k1' }],
      })];
      await bisZurVorschau();
      // U9: der Satz nennt Schein und Rechnung, die Mengen kommen auf „Anzeigen“.
      const zeile = screen.getByText(/Material vom Schein vom 22\.08\.2026 steht womöglich schon auf RE-2026-0005\./).closest('.hinweiszeile') as HTMLElement;
      await userEvent.click(within(zeile).getByRole('button', { name: 'Anzeigen' }));
      expect(within(zeile).getByText(/Er bringt Eckventil 1\/2 Zoll 2 Stk — RE-2026-0005 trägt davon schon 6 Stk ohne Schein/)).toBeVisible();
      // Der Schein liegt nach ihrem Zeitraum — der Hinweis von T-21 greift dort nicht.
      expect(screen.queryByText(/schon abgerechnet hat/)).toBeNull();
    });

    it('Gleichbleiben: trägt die frühere Rechnung das Material mit ihrem eigenen Schein, keine Warnung', async () => {
      scheine = [SCHEIN, { ...SCHEIN, id: 'alt', datum: '2026-08-10' }];
      katalog = KATALOG;
      derBaustelle = [inv('t', 'RE-2026-0005', {
        art: 'teil', invoiceDate: '2026-08-15', leistungBis: '2026-08-14', linkedWorkSheets: ['alt'],
        positions: [{ label: 'Eckventil 1/2 Zoll', qty: 2, unit: 'Stk', unitPrice: 8.5, netto: 17 }],
      })];
      await bisZurVorschau();
      expect(screen.queryByText(/ohne Schein \(aus dem Lager/)).toBeNull();
      expect(screen.queryByText(/steht womöglich schon auf/)).toBeNull();
    });
  });

  it('zählt die Stornorechnung in der Überschrift eigens (Hinweis 5)', async () => {
    rechnungen = [
      inv('s', 'RE-2026-1500', { paymentStatus: 'Storniert', stornoNummer: 'RE-2026-1510', stornoAm: Date.UTC(2026, 7, 20, 10) }),
      inv('g', 'RE-2026-1501'),
    ];
    zeige('/invoices?ansicht=alle');
    expect(await screen.findByRole('heading', { name: 'Alle Rechnungen (2, dazu 1 Stornorechnung)' })).toBeInTheDocument();
    cleanup();
    rechnungen = [inv('g', 'RE-2026-1501')];
    zeige('/invoices?ansicht=alle');
    expect(await screen.findByRole('heading', { name: 'Alle Rechnungen (1)' })).toBeInTheDocument();
  });
});

/**
 * Testbericht Runde 6, Paket 3 — Leistungszeitraum, Wartungspreis, Spalten
 * und die Anschrift für die E-Rechnung. Jede Regel mit Gegenprobe; was gleich
 * bleiben muss, prüft eine eigene Zeile.
 */
describe('Runde 6: Leistungszeitraum bei Pauschale und Einheitspreis (M8)', () => {
  const ANGEBOT = {
    id: 'q8', quoteNumber: 'AN-2026-0195', status: 'Angenommen', quoteDate: '2026-07-20',
    positions: [{ label: 'Badsanierung pauschal', qty: 1, unit: 'Pauschale', unitPrice: 3000, netto: 3000 }],
    discount: null, subtotalNetto: 3000, totalNetto: 3000, totalVat: 600, totalBrutto: 3600,
  };

  it('belegt ohne Buchung Beginn und Ende der Baustelle vor', async () => {
    PROJEKT.billingMode = 'Pauschal';
    PROJEKT.startDate = '2026-08-03';
    PROJEKT.endDate = '2026-08-14';
    zeiten = [];
    angebote = [ANGEBOT];
    const knopf = await bisZurVorschau();
    expect(screen.getByLabelText('Leistung von')).toHaveValue('2026-08-03');
    expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-08-14');
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ leistungVon: '2026-08-03', leistungBis: '2026-08-14' });
  });

  it('endet höchstens heute, wenn das geplante Ende noch kommt', async () => {
    // Heute ist im Test der 01.09.2026.
    PROJEKT.billingMode = 'Einheitspreis';
    PROJEKT.startDate = '2026-08-03';
    PROJEKT.endDate = '2026-11-30';
    zeiten = [];
    angebote = [ANGEBOT];
    await bisZurVorschau();
    expect(screen.getByLabelText('Leistung von')).toHaveValue('2026-08-03');
    expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-09-01');
  });

  it('Gleichbleiben: die Belege gehen vor, wie bei Regie', async () => {
    PROJEKT.billingMode = 'Pauschal';
    PROJEKT.startDate = '2026-08-03';
    PROJEKT.endDate = '2026-08-31';
    angebote = [ANGEBOT];
    // ZEIT liegt am 20.08.
    await bisZurVorschau();
    expect(screen.getByLabelText('Leistung von')).toHaveValue('2026-08-20');
    expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-08-20');
  });

  it('Gegenprobe: ohne Belege und ohne Beginn und Ende bleibt es leer — und gesperrt', async () => {
    PROJEKT.billingMode = 'Pauschal';
    zeiten = [];
    angebote = [ANGEBOT];
    const knopf = await bisZurVorschau();
    expect(screen.getByLabelText('Leistung von')).toHaveValue('');
    expect(knopf).toBeDisabled();
    expect(screen.getByText(/Leistung von und bis fehlen/)).toBeInTheDocument();
  });

  it('Gleichbleiben: die Anzahlung geht auch ohne Zeitraum', async () => {
    authWert.company.rechnungsarten = true;
    angebote = [ANGEBOT];
    const knopf = await bisZurVorschau('anzahlung');
    expect(screen.getByLabelText('Leistung voraussichtlich von')).toHaveValue('');
    expect(screen.queryByText(/Ohne Leistungszeitraum wird die Rechnung nicht erstellt/)).toBeNull();
    expect(knopf).toBeEnabled();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ art: 'anzahlung', leistungVon: '', leistungBis: '' });
  });
});

describe('Runde 6: der Preis der Wartung (M9)', () => {
  const WARTUNG = {
    id: 'w1', companyId: 'perl', customerId: 'k1', customerName: 'Familie Huber', anlage: 'Gaskessel Heizraum',
    intervallMonate: 12, faelligAm: '2027-08-25', aktiv: true, preis: 180, ausgefuehrtAm: '2026-08-25',
  };

  it('schlägt die Wartung zum vereinbarten Preis vor — auch ganz ohne Buchung', async () => {
    zeiten = [];
    wartungenListe = [WARTUNG];
    const knopf = await bisZurVorschau();
    expect(wartungenAbfrage).toHaveBeenCalledWith('perl', '2026-042');
    expect(screen.getByText(/Keine offenen Stunden und kein offenes Material/)).toBeInTheDocument();
    expect(screen.getByText('Aus der Wartung')).toBeInTheDocument();
    expect(screen.getByText('Wartung Gaskessel Heizraum laut Vereinbarung')).toBeInTheDocument();
    expect(knopf).toBeDisabled();

    await userEvent.click(handlung({ name: 'Übernehmen' }));
    expect(screen.getByDisplayValue('Wartung Gaskessel Heizraum laut Vereinbarung')).toBeInTheDocument();
    // Der Tag der Ausführung ist der Leistungstag.
    expect(screen.getByLabelText('Leistung von')).toHaveValue('2026-08-25');
    expect(screen.getByLabelText('Leistung bis')).toHaveValue('2026-08-25');
    expect(knopf).toBeEnabled();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({
      positions: [{ label: 'Wartung Gaskessel Heizraum laut Vereinbarung', qty: 1, unit: 'Pauschale', unitPrice: 180, netto: 180 }],
      totalNetto: 180,
      leistungVon: '2026-08-25',
      leistungBis: '2026-08-25',
    });
  });

  it('setzt sie nicht von selbst neben die gebuchten Stunden', async () => {
    // Ob neben der Pauschale noch Stunden verrechnet werden, steht im Vertrag.
    wartungenListe = [WARTUNG];
    await bisZurVorschau();
    expect(screen.getByText('Wartung Gaskessel Heizraum laut Vereinbarung')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Wartung Gaskessel Heizraum laut Vereinbarung')).toBeNull();
    // Mit Belegen gibt es keinen Hinweis „nichts offen“.
    expect(screen.queryByText(/Keine offenen Stunden/)).toBeNull();
  });

  it('nennt die Rechnung, auf der die Wartung schon steht, statt sie noch einmal anzubieten', async () => {
    zeiten = [];
    wartungenListe = [WARTUNG];
    derBaustelle = [{
      id: 'alt', invoiceNumber: 'RE-2026-1600', projectNumber: '2026-042', customerName: 'Familie Huber',
      invoiceDate: '2026-08-26', dueDate: '2026-09-09', vatRate: 0.2, totalNetto: 180, totalVat: 36, totalBrutto: 216,
      paymentStatus: 'Offen', art: 'einzel',
      positions: [{ label: 'Wartung Gaskessel Heizraum laut Vereinbarung', qty: 1, unit: 'Pauschale', unitPrice: 180, netto: 180 }],
    } as unknown as Invoice & { id: string }];
    await bisZurVorschau();
    expect(screen.getByText('auf RE-2026-1600')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Übernehmen' })).toBeNull();
  });

  /*
    M01e/W04: die übernommene Zeile trägt die Kennung der Wartung bis zum
    Anlegen — umformuliert oder nicht. Wird sie entfernt, geht die Kennung
    mit ihr; die Zeile selbst kommt ohne Kennung auf die Rechnung.
  */
  it('übernommen und umformuliert: die Rechnung trägt die Kennung der Wartung (M01e)', async () => {
    zeiten = [];
    wartungenListe = [WARTUNG];
    const knopf = await bisZurVorschau();
    await userEvent.click(handlung({ name: 'Übernehmen' }));
    expect(screen.getByText('übernommen')).toBeInTheDocument();
    const zeile = screen.getByDisplayValue('Wartung Gaskessel Heizraum laut Vereinbarung');
    await userEvent.clear(zeile);
    await userEvent.type(zeile, 'Kesselservice laut Vertrag');
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const r = lege.mock.calls[0][0];
    expect(r.linkedWartungen).toEqual(['w1']);
    expect(r.positions).toEqual([{ label: 'Kesselservice laut Vertrag', qty: 1, unit: 'Pauschale', unitPrice: 180, netto: 180 }]);
  });

  it('übernommen und wieder entfernt: die Kennung geht nicht mit (M01e)', async () => {
    wartungenListe = [WARTUNG];
    const knopf = await bisZurVorschau();
    const vorher = screen.getAllByRole('button', { name: /^Position \d+ entfernen$/ }).length;
    await userEvent.click(handlung({ name: 'Übernehmen' }));
    await userEvent.click(handlung({ name: `Position ${vorher + 1} entfernen` }));
    expect(screen.queryByDisplayValue('Wartung Gaskessel Heizraum laut Vereinbarung')).toBeNull();
    // Der Vorschlag ist wieder zu haben.
    expect(handlung({ name: 'Übernehmen' })).toBeInTheDocument();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].linkedWartungen).toEqual([]);
  });

  it('erkennt die verrechnete Wartung an der Kennung, auch nach dem Umbenennen der Anlage (M01e)', async () => {
    zeiten = [];
    wartungenListe = [{ ...WARTUNG, anlage: 'Gasbrennwertgerät Keller' }];
    derBaustelle = [{
      id: 'alt', invoiceNumber: 'RE-2026-1601', projectNumber: '2026-042', customerName: 'Familie Huber',
      invoiceDate: '2026-08-26', dueDate: '2026-09-09', vatRate: 0.2, totalNetto: 180, totalVat: 36, totalBrutto: 216,
      paymentStatus: 'Offen', art: 'einzel', linkedWartungen: ['w1'],
      positions: [{ label: 'Wartung Gaskessel Heizraum laut Vereinbarung', qty: 1, unit: 'Pauschale', unitPrice: 180, netto: 180 }],
    } as unknown as Invoice & { id: string }];
    await bisZurVorschau();
    expect(screen.getByText('Wartung Gasbrennwertgerät Keller laut Vereinbarung')).toBeInTheDocument();
    expect(screen.getByText('auf RE-2026-1601')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Übernehmen' })).toBeNull();
  });

  it('Gegenprobe: ohne Preis gibt es keinen Vorschlag', async () => {
    zeiten = [];
    wartungenListe = [{ ...WARTUNG, preis: null }];
    await bisZurVorschau();
    expect(screen.queryByText('Aus der Wartung')).toBeNull();
  });

  it('kommen die Wartungen nicht, entsteht die Vorschau trotzdem — mit Hinweis', async () => {
    wartungenAbfrage.mockImplementationOnce(async () => { throw new Error('weg'); });
    await bisZurVorschau();
    expect(screen.getByText(/Die Wartungen dieser Baustelle/)).toBeInTheDocument();
    expect(handlung({ name: /Rechnung erstellen/ })).toBeEnabled();
  });
});

describe('Runde 6: Spalten der Vorschau (G2)', () => {
  it('Köpfe brechen nicht um, und Menge und EP stehen rechts wie ihre Köpfe', async () => {
    await bisZurVorschau();
    const kopf = (name: string) => screen.getByRole('columnheader', { name });
    for (const name of ['Position', 'Menge', 'Einheit', 'EP', 'Netto']) {
      expect(kopf(name).closest('table')!.className).toBe('rechnung-positionen');
    }
    // Umbruch und Kante stehen im Stil; gemessen wird im Browser (`rechnungStellen.spec.ts`).
    const stil = readFileSync('src/styles/lot-rechnungen.css', 'utf8');
    expect(stil).toMatch(/\.rechnung-positionen th \{[^}]*white-space: nowrap/);
    expect(stil).toMatch(/\.pos-menge, \.rechnung-positionen \.pos-preis \{ text-align: right/);
    expect(kopf('Menge').className).toBe('r');
    expect(kopf('EP').className).toBe('r');
    expect(screen.getByLabelText('Menge Position 1').closest('td')!.className).toBe('pos-menge');
    expect(screen.getByLabelText('Einzelpreis Position 1').closest('td')!.className).toBe('pos-preis');
  });

  it('lange Bezeichnungen stehen in einem Textfeld, das umbricht — ohne Zeilenwechsel im Text', async () => {
    await bisZurVorschau();
    const feld = screen.getByLabelText('Bezeichnung Position 1');
    expect(feld.tagName).toBe('TEXTAREA');
    await userEvent.clear(feld);
    await userEvent.type(feld, 'Facharbeiterstunden (Notdienst +100 %,{Enter} Nachtarbeit)');
    expect(feld).toHaveValue('Facharbeiterstunden (Notdienst +100 %, Nachtarbeit)');
    fireEvent.change(feld, { target: { value: 'Zeile eins\nZeile zwei' } });
    expect(feld).toHaveValue('Zeile eins Zeile zwei');
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0].positions[0].label).toBe('Zeile eins Zeile zwei');
  });
});

describe('Runde 6: Anschrift für die E-Rechnung (M6)', () => {
  it('warnt beim Erstellen, wenn die Anschrift sich nicht zerlegen lässt — und erstellt trotzdem', async () => {
    kunden = [{ id: 'k82', name: 'Familie Huber', address: 'Bürgergasse 7, 82 Gleisdorf', plz: '82', ort: 'Gleisdorf' }];
    const knopf = await bisZurVorschau();
    const warnung = screen.getByText(/lässt sich nicht in Straße, Postleitzahl und Ort/);
    expect(warnung.textContent).toContain('„Bürgergasse 7, 82 Gleisdorf“');
    expect(warnung.textContent).toContain('E-Rechnung');
    expect(within(warnung).getByRole('link', { name: 'Zur Kundenakte' })).toHaveAttribute('href', '/customers/k82');
    // Eine Warnung, keine Sperre: das PDF ist mit dieser Anschrift vollständig.
    expect(knopf).toBeEnabled();
  });

  it('Gegenprobe: eine zerlegbare Anschrift löst keine Warnung aus', async () => {
    kunden = [{ id: 'k1', name: 'Familie Huber', address: 'Bürgergasse 7, 8200 Gleisdorf', plz: '8200', ort: 'Gleisdorf' }];
    await bisZurVorschau();
    expect(screen.queryByText(/lässt sich nicht in Straße, Postleitzahl und Ort/)).toBeNull();
  });
});


describe('Premium: Ausstellen und PDF sind getrennte Ergebnisse', () => {
  it('PDF-Fehler nach bestätigtem Schreiben bietet nur PDF-Wiederholung an', async () => {
    pdfAusgabe.mockImplementationOnce(() => { throw new Error('PDF kaputt'); });
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    expect(await screen.findByText(/Die Rechnung ist gespeichert. Nur die PDF-Ausgabe/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rechnung erstellen & PDF' })).toBeNull();
    expect(lege).toHaveBeenCalledOnce();
    await userEvent.click(handlung({ name: 'PDF erneut laden' }));
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalledTimes(2));
    expect(lege).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenCalledOnce();
    expect(screen.queryByText(/Nur die PDF-Ausgabe ist fehlgeschlagen/)).toBeNull();
  });
  it('unterbrochene Antwort behauptet keinen Rollback und sperrt erneutes Ausstellen, bis geklärt ist', async () => {
    reservierungWirft = new RechnungsAntwortUnklar();
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    expect(await screen.findByText('Die Erstellung ist noch nicht bestätigt.')).toBeInTheDocument();
    expect(bestaetigen).toBeDisabled();
    expect(handlung({ name: 'Jetzt prüfen' })).toBeEnabled();
    await userEvent.click(bestaetigen);
    expect(reserve).toHaveBeenCalledOnce();
    expect(pdfAusgabe).not.toHaveBeenCalled();
    expect(screen.queryByText(/Es ist nichts angelegt und nichts gesperrt/)).toBeNull();
  });
});

/*
  DURCHSICHT 15.11.2026, G2: nach einer unterbrochenen Antwort blieb das
  Erstellen für jede weitere Vorschau gesperrt, bis die Seite neu geladen
  wurde — und dabei gingen die Angaben verloren. Jetzt trägt jeder Versuch
  eine Kennung, und die Ansicht klärt mit ihr von selbst, ob die Rechnung
  entstanden ist. Gegenprobe: vor der Änderung schickt die Ansicht keine
  Kennung, klärt nichts, und der Knopf bleibt gesperrt.
*/
describe('Unterbrochene Antwort: die Ansicht klärt den Versuch selbst (G2)', () => {
  it('schickt eine Kennung mit und klärt mit genau dieser', async () => {
    reservierungWirft = new RechnungsAntwortUnklar();
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    await screen.findByText('Die Erstellung ist noch nicht bestätigt.');
    const kennung = reserve.mock.calls[0][1].versuch as string;
    expect(kennung).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(klaerung).toHaveBeenCalledWith(kennung));
  });

  it('nicht entstanden: das Erstellen ist wieder frei, die Angaben stehen noch — ein neuer Versuch mit neuer Kennung', async () => {
    reservierungWirft = new RechnungsAntwortUnklar();
    klaerung.mockImplementation(async () => { throw new RechnungsAntwortUnklar(); });
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    await screen.findByText('Die Erstellung ist noch nicht bestätigt.');
    const erste = reserve.mock.calls[0][1].versuch as string;

    // Das Netz ist zurück: die Klärung sagt „nicht entstanden“.
    klaerung.mockImplementation(async () => ({ entstanden: false }));
    reservierungWirft = null;
    await userEvent.click(handlung({ name: 'Jetzt prüfen' }));
    expect(await screen.findByText(/es ist keine Rechnung entstanden/)).toBeInTheDocument();
    expect(screen.queryByText('Die Erstellung ist noch nicht bestätigt.')).toBeNull();

    const wieder = handlung({ name: /Rechnung erstellen/ });
    expect(wieder).toBeEnabled();
    await userEvent.click(wieder);
    await waitFor(() => expect(reserve).toHaveBeenCalledTimes(2));
    expect(reserve.mock.calls[1][1].versuch).not.toBe(erste);
    expect(lege).toHaveBeenCalledOnce();
  });

  it('entstanden: die Vorschau schließt wie nach dem Ausstellen, das PDF kommt aus dem gespeicherten Beleg', async () => {
    reservierungWirft = new RechnungsAntwortUnklar();
    klaerung.mockImplementation(async () => ({
      entstanden: true, id: 'neu', invoiceNumber: 'RE-2026-1099', invoiceDate: '2026-09-01',
    }));
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    expect(await screen.findByText('Rechnung RE-2026-1099 wurde erstellt.')).toBeInTheDocument();
    expect(screen.getByText(/unterbrochene Erstellung ist geklärt/)).toBeInTheDocument();
    expect(handlung({ name: 'PDF laden' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull());
    expect(screen.queryByText('Die Erstellung ist noch nicht bestätigt.')).toBeNull();
    // Kein zweiter Schreibaufruf: entstanden ist entstanden.
    expect(reserve).toHaveBeenCalledOnce();
  });

  it('überlebt das Neuladen: der offene Versuch wird danach weiter geklärt, nicht vergessen', async () => {
    reservierungWirft = new RechnungsAntwortUnklar();
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(bestaetigen);
    await screen.findByText('Die Erstellung ist noch nicht bestätigt.');
    const kennung = reserve.mock.calls[0][1].versuch as string;
    cleanup();
    klaerung.mockClear();

    zeige();
    expect(await screen.findByText('Die Erstellung ist noch nicht bestätigt.')).toBeInTheDocument();
    await waitFor(() => expect(klaerung).toHaveBeenCalledWith(kennung));
  });
});


it('Rechnung: während ausstehender Bestätigung sind Eingaben und Verwerfen gesperrt', async () => {
  let fertig: ((v: { id: string; invoiceNumber: string }) => void) | undefined;
  ausstellungWartet = new Promise((r) => { fertig = r; });
  const bestaetigen = await bisZurVorschau();
  await userEvent.click(bestaetigen);
  const gruppe = screen.getByRole('group', { name: 'Rechnung erstellen' });
  expect(within(gruppe).getByLabelText('Leistung bis')).toBeDisabled();
  expect(handlung({ name: 'Verwerfen' }, gruppe)).toBeDisabled();
  expect(handlung({ name: 'Schließen' }, gruppe)).toBeDisabled();
  expect(reserve).toHaveBeenCalledOnce();
  fertig?.({ id: 'neu', invoiceNumber: reservierteNummer });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Rechnung erstellen & PDF' })).toBeNull());
  expect(pdfAusgabe).toHaveBeenCalledOnce();
});

/*
  DURCHSICHT 15.11.2026, G1: „Konditionen für diese Rechnung anpassen“
  versprach „nur für diese Rechnung“ — und hielt Stundensatz, Zahlungsziel,
  Skonto und USt-Satz still für jede weitere Rechnung bis zum Neuladen fest.
  Der Beleg ist danach eingefroren; eine falsche Kondition geht nur noch über
  Storno weg. Gegenprobe: vor der Änderung trägt die zweite Rechnung 58 €/h,
  30 Tage, 3 % Skonto und 10 % USt der ersten, und die Felder stehen nach
  Schließen, Verwerfen und Baustellenwechsel weiter auf den Werten davor.
*/
describe('Konditionen gelten nur für die Rechnung, die gerade entsteht (G1)', () => {
  const firma = authWert.company as unknown as { rates?: Record<string, unknown> };
  beforeEach(() => {
    firma.rates = { fach: 68, helper: 45, nightSurcharge: 0.5, emergencySurcharge: 1, vatRate: 0.2, dueDays: 14 };
  });
  afterEach(() => {
    firma.rates = undefined;
  });

  const feld = (label: string) => screen.getByLabelText(label) as HTMLInputElement | HTMLSelectElement;
  function konditionen() {
    return {
      fach: feld('Facharbeiter €/h').value,
      ziel: feld('Zahlungsziel (Tage)').value,
      skonto: feld('Skonto %').value,
      frist: feld('Skontofrist (Tage)').value,
      ust: feld('USt-Satz').value,
    };
  }
  async function abweichendSetzen() {
    fireEvent.change(feld('Facharbeiter €/h'), { target: { value: '58' } });
    fireEvent.change(feld('Zahlungsziel (Tage)'), { target: { value: '30' } });
    fireEvent.change(feld('Skonto %'), { target: { value: '3' } });
    fireEvent.change(feld('Skontofrist (Tage)'), { target: { value: '10' } });
    await userEvent.selectOptions(feld('USt-Satz'), '0.1');
  }
  async function baustelle(nr: string) {
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), nr);
  }
  async function zusammenstellen() {
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    return waitFor(() => handlung({ name: /Rechnung erstellen/ }));
  }
  const BETRIEB = { fach: '68', ziel: '14', skonto: '', frist: '', ust: '0.2' };

  it('die nächste Rechnung beginnt wieder mit den Sätzen des Betriebs', async () => {
    zeige();
    await neueRechnung();
    await baustelle('2026-042');
    expect(konditionen()).toEqual(BETRIEB);
    await abweichendSetzen();
    await userEvent.click(await zusammenstellen());
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(1));
    // Bleibt gleich: für DIESE Rechnung gelten die angepassten Konditionen.
    const erste = lege.mock.calls[0][0] as Invoice;
    expect(erste).toMatchObject({ zahlungszielTage: 30, vatRate: 0.1, skontoProzent: 3, skontoTage: 10 });
    expect(erste.positions?.some((p) => p.unitPrice === 58)).toBe(true);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull());

    expect(konditionen()).toEqual(BETRIEB);
    await baustelle('2026-042');
    await userEvent.click(await zusammenstellen());
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(2));
    const zweite = lege.mock.calls[1][0] as Invoice;
    expect(zweite).toMatchObject({ zahlungszielTage: 14, vatRate: 0.2, skontoProzent: null, skontoTage: null });
    expect(zweite.positions?.some((p) => p.unitPrice === 68)).toBe(true);
    expect(zweite.positions?.some((p) => p.unitPrice === 58)).toBe(false);
  });

  it('Schließen des Formulars verwirft die angepassten Konditionen', async () => {
    zeige();
    await neueRechnung();
    await baustelle('2026-042');
    await abweichendSetzen();
    await userEvent.click(handlung({ name: 'Schließen' }));
    await neueRechnung();
    expect(konditionen()).toEqual(BETRIEB);
  });

  it('Verwerfen der Vorschau verwirft sie ebenso', async () => {
    zeige();
    await neueRechnung();
    await baustelle('2026-042');
    await abweichendSetzen();
    await zusammenstellen();
    await userEvent.click(handlung({ name: 'Verwerfen' }));
    expect(konditionen()).toEqual(BETRIEB);
  });

  it('eine andere Baustelle ist eine andere Rechnung — die erste Wahl behält, was vorher eingetragen war', async () => {
    const projekte = await import('@/lib/db/projects');
    const ZWEITE = { ...PROJEKT, id: 'p2', projectNumber: '2026-043', customerName: 'Baumeister Gruber' };
    vi.mocked(projekte.listActiveProjects).mockImplementation(async () => [PROJEKT, ZWEITE]);
    try {
      zeige();
      await neueRechnung();
      // Erst die Konditionen, dann die Baustelle: das ist noch dieselbe Rechnung.
      await screen.findByRole('option', { name: /2026-043/ });
      await abweichendSetzen();
      await baustelle('2026-042');
      expect(konditionen()).toEqual({ fach: '58', ziel: '30', skonto: '3', frist: '10', ust: '0.1' });
      await baustelle('2026-043');
      expect(konditionen()).toEqual(BETRIEB);
    } finally {
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => [PROJEKT]);
    }
  });

  it('die Vorschau nennt Zahlungsziel, Skonto, Rücklass und Zahlbetrag unter den Summen', async () => {
    firma.rates = { ...firma.rates, skontoProzent: 2, skontoTage: 7 };
    await bisZurVorschau();
    const zahlung = screen.getByRole('region', { name: 'Zahlung' });
    // 8 h × 68 € = 544,00 netto, 108,80 USt, 652,80 brutto; 2 % Skonto = 13,06 €.
    expect(within(zahlung).getByText('Zahlungsziel').nextElementSibling?.textContent).toBe('14 Tage, bis 15.09.2026');
    expect(within(zahlung).getByText('Skonto').nextElementSibling?.textContent).toMatch(/^2 % bei Zahlung bis 08\.09\.2026: €\s13,06$/);
    expect(within(zahlung).getByText('Rücklass').nextElementSibling?.textContent).toBe('keiner');
    const zahlbetrag = within(zahlung).getByText('Zahlbetrag').nextElementSibling?.textContent ?? '';
    expect(zahlbetrag).toMatch(/^€\s652,80/);
    expect(zahlbetrag).toMatch(/mit Skonto €\s639,74$/);
    // Gegenprobe zur Markierung: mit den Sätzen des Betriebs weicht nichts ab.
    expect(within(zahlung).queryByText(/Abweichend vom Betrieb/)).toBeNull();

    // Der Rücklass mindert den Zahlbetrag; der Skonto gilt auf den Zahlbetrag.
    await userEvent.click(screen.getByLabelText('Haftrücklass einbehalten'));
    await ruecklassSatz('5');
    expect(within(zahlung).getByText('Rücklass').nextElementSibling?.textContent)
      .toMatch(/^Haftrücklass 5 %: €\s32,64, fällig am 19\.09\.2029$/);
    expect(within(zahlung).getByText('Zahlbetrag').nextElementSibling?.textContent)
      .toMatch(/^€\s620,16.*mit Skonto €\s607,76$/);
  });

  it('weichen die Konditionen vom Betrieb ab, steht es dort — als Text', async () => {
    zeige();
    await neueRechnung();
    await baustelle('2026-042');
    await abweichendSetzen();
    await zusammenstellen();
    const zahlung = screen.getByRole('region', { name: 'Zahlung' });
    expect(within(zahlung).getByText('Zahlungsziel').nextElementSibling?.textContent).toBe('30 Tage, bis 01.10.2026');
    // 8 h × 58 € = 464,00 netto, 10 % USt 46,40, brutto 510,40; 3 % Skonto = 15,31 €.
    expect(within(zahlung).getByText('Skonto').nextElementSibling?.textContent).toMatch(/^3 % bei Zahlung bis 11\.09\.2026: €\s15,31$/);
    expect(within(zahlung).getByText('Zahlbetrag').nextElementSibling?.textContent).toMatch(/^€\s510,40.*mit Skonto €\s495,09$/);
    const abweichung = within(zahlung).getByText(/Abweichend vom Betrieb/).closest('p');
    expect(abweichung?.textContent).toMatch(/Facharbeiter €\s58,00\/h \(Betrieb €\s68,00\/h\)/);
    expect(abweichung?.textContent).toContain('Zahlungsziel 30 Tage (Betrieb 14 Tage)');
    expect(abweichung?.textContent).toContain('Skonto 3 % in 10 Tagen (Betrieb keines)');
    expect(abweichung?.textContent).toContain('USt 10 % (Betrieb 20 %)');
    expect(abweichung?.textContent).not.toContain('Helfer');
  });

  /*
    G-11 (Durchsicht 23.11.2026): Zahlungsziel, Skonto und Nachlass des
    Kunden sind die Vorgabe. Gegenprobe: ohne `kundenVorgabe` gelten 14 Tage,
    kein Skonto und der volle Betrag — die ersten drei Fälle sind dann rot.
  */
  describe('die Vorgabe des Kunden (G-11)', () => {
    const HUBER = {
      id: 'k1', name: 'Familie Huber', address: 'Bergweg 3, 2700 Wiener Neustadt',
      zahlungszielTage: 30, skontoProzent: 3, skontoTage: 10, nachlassProzent: 5, nachlassBezeichnung: 'Stammkunde',
    };
    const GRUBER = { id: 'k2', name: 'Baumeister Gruber', address: 'Hauptplatz 1, 2700 Wiener Neustadt' };
    const mitBaustellen = async (projekte: Partial<Project>[], lauf: () => Promise<void>) => {
      const db = await import('@/lib/db/projects');
      vi.mocked(db.listActiveProjects).mockImplementation(async () => projekte.map((p) => ({ ...PROJEKT, ...p })));
      try { await lauf(); } finally { vi.mocked(db.listActiveProjects).mockImplementation(async () => [PROJEKT]); }
    };
    const wert = (zeile: string) =>
      within(screen.getByRole('region', { name: 'Zahlung' })).getByText(zeile).nextElementSibling?.textContent ?? '';

    it('kommt auf die Rechnung, und die Vorschau sagt, woher sie kommt', async () => {
      kunden = [HUBER];
      const bestaetigen = await bisZurVorschau();
      expect(wert('Zahlungsziel')).toBe('30 Tage, bis 01.10.2026 — laut Kunde');
      expect(wert('Skonto')).toMatch(/^3 % bei Zahlung bis 11\.09\.2026: €\s18,60 — laut Kunde$/);
      expect(screen.getByLabelText('Rabatt %')).toHaveValue('5');
      expect(screen.getByLabelText('Rabatt — Bezeichnung')).toHaveValue('Stammkunde');
      // Vereinbart ist keine Abweichung.
      expect(screen.queryByText(/Abweichend/)).toBeNull();
      await userEvent.click(bestaetigen);
      await waitFor(() => expect(lege).toHaveBeenCalledOnce());
      // 8 h × 68 € = 544,00; 5 % Nachlass = 27,20 → 516,80 netto, 620,16 brutto.
      expect(lege.mock.calls[0][0]).toMatchObject({
        zahlungszielTage: 30, skontoProzent: 3, skontoTage: 10,
        discount: { mode: 'percent', value: 5, label: 'Stammkunde' }, totalNetto: 516.8, totalBrutto: 620.16,
      });
    });

    /*
      Nachtrag: Der Kunde war beim Klick noch nicht da (langsames Netz), und
      Nachlass und UID fehlten still. Gegenprobe: ohne das Nachholen ist das
      Rabattfeld leer bzw. steht kein Hinweis da.
    */
    it('kommt auch an, wenn der Kunde beim Zusammenstellen noch nicht geladen ist', async () => {
      kunden = [{ ...HUBER, vatId: 'ATU55556666' }];
      const db = await import('@/lib/db/customers');
      const echt = vi.mocked(db.kundenNachNamen).getMockImplementation()!;
      // Der erste Abruf (beim Öffnen der Seite) hängt; geholt wird beim Klick.
      vi.mocked(db.kundenNachNamen).mockImplementationOnce(() => new Promise(() => undefined));
      try {
        await bisZurVorschau();
        expect(screen.getByLabelText('Rabatt %')).toHaveValue('5');
        expect(wert('Zahlungsziel')).toBe('30 Tage, bis 01.10.2026 — laut Kunde');
        expect(screen.getByLabelText(/UID-Nummer des Kunden/)).toHaveValue('ATU55556666');
        expect(screen.queryByText(/Angaben des Kunden konnten nicht/)).toBeNull();
      } finally { vi.mocked(db.kundenNachNamen).mockImplementation(echt); }
    });

    it('sagt es, wenn der Kunde nicht zu laden ist — noch einmal zusammenstellen holt ihn nach', async () => {
      kunden = [HUBER];
      const db = await import('@/lib/db/customers');
      const echt = vi.mocked(db.kundenNachNamen).getMockImplementation()!;
      vi.mocked(db.kundenNachNamen).mockImplementation(async () => { throw new Error('offline'); });
      try {
        await bisZurVorschau();
        expect(screen.getByText('Die Angaben des Kunden konnten nicht geladen werden.')).toBeInTheDocument();
        expect(screen.getByLabelText('Rabatt %')).toHaveValue('');
        vi.mocked(db.kundenNachNamen).mockImplementation(echt);
        await zusammenstellen();
        await waitFor(() => expect(screen.getByLabelText('Rabatt %')).toHaveValue('5'));
        expect(screen.queryByText('Die Angaben des Kunden konnten nicht geladen werden.')).toBeNull();
      } finally { vi.mocked(db.kundenNachNamen).mockImplementation(echt); }
    });

    it('ein Skonto von 0 % heißt: dieser Kunde bekommt keinen, auch wenn der Betrieb einen zusagt', async () => {
      firma.rates = { ...firma.rates, skontoProzent: 2, skontoTage: 7 };
      kunden = [{ id: 'k1', name: 'Familie Huber', skontoProzent: 0 }];
      await bisZurVorschau();
      expect(wert('Skonto')).toBe('keines — laut Kunde');
      expect(wert('Zahlungsziel')).toBe('14 Tage, bis 15.09.2026');
    });

    it('was von der Vorgabe des Kunden abweicht, steht dort — gemessen am Kunden', async () => {
      kunden = [HUBER];
      await bisZurVorschau();
      fireEvent.change(feld('Zahlungsziel (Tage)'), { target: { value: '14' } });
      expect(wert('Zahlungsziel')).toBe('14 Tage, bis 15.09.2026');
      expect(screen.getByText('Abweichend von der Vorgabe').closest('p')?.textContent).toContain('Zahlungsziel 14 Tage (Kunde 30 Tage)');
    });

    it('der Wechsel der Baustelle setzt auf den Kunden bzw. den Betrieb zurück (G-2)', async () => {
      kunden = [HUBER, GRUBER];
      await mitBaustellen([{}, { id: 'p2', projectNumber: '2026-043', customerName: 'Baumeister Gruber' }], async () => {
        zeige();
        await neueRechnung();
        await screen.findByRole('option', { name: /2026-043/ });
        await baustelle('2026-042');
        expect(konditionen()).toEqual({ ...BETRIEB, ziel: '30', skonto: '3', frist: '10' });
        await zusammenstellen();
        await baustelle('2026-043');
        expect(konditionen()).toEqual(BETRIEB);
        await zusammenstellen();
        expect(screen.getByLabelText('Rabatt %')).toHaveValue('');
        await baustelle('2026-042');
        expect(konditionen()).toMatchObject({ ziel: '30' });
      });
    });

    it('neu zusammenstellen überschreibt nichts, was von Hand geändert wurde', async () => {
      kunden = [HUBER];
      await bisZurVorschau();
      fireEvent.change(feld('Zahlungsziel (Tage)'), { target: { value: '21' } });
      await userEvent.clear(screen.getByLabelText('Rabatt %'));
      await zusammenstellen();
      expect(konditionen().ziel).toBe('21');
      expect(screen.getByLabelText('Rabatt %')).toHaveValue('');
    });

    it('eine Anzahlung trägt den vereinbarten Betrag — der Nachlass geht nicht ab', async () => {
      (firma as { rechnungsarten?: boolean }).rechnungsarten = true;
      kunden = [HUBER];
      zeige();
      await neueRechnung();
      await baustelle('2026-042');
      await zusammenstellen();
      expect(screen.getByLabelText('Rabatt %')).toHaveValue('5');
      await userEvent.selectOptions(screen.getByRole('combobox', { name: /Art der Rechnung/ }), 'anzahlung');
      await userEvent.click(handlung({ name: 'Anzahlung vorbereiten' }));
      await waitFor(() => expect(screen.getByLabelText('Rabatt %')).toHaveValue(''));
      expect(konditionen().ziel).toBe('30');
      delete (firma as { rechnungsarten?: boolean }).rechnungsarten;
    });

    it('bleibt gleich: ein Kunde ohne Angaben rechnet wie der Betrieb', async () => {
      kunden = [{ id: 'k1', name: 'Familie Huber' }];
      await bisZurVorschau();
      expect(wert('Zahlungsziel')).toBe('14 Tage, bis 15.09.2026');
      expect(wert('Skonto')).toBe('keines');
      expect(screen.getByLabelText('Rabatt %')).toHaveValue('');
      expect(screen.queryByText(/laut Kunde|Abweichend/)).toBeNull();
    });
  });
});

/*
  DURCHSICHT 15.11.2026, G6: der Leistungsnachweis gehört zum Beleg. Beim
  Ausstellen gehen dieselben Zeilen an die Rechnung, die das PDF druckt —
  Nachdruck und Belegarchiv drucken sie danach von dort. Gegenprobe: ohne
  die Änderung trägt die Rechnung keinen Nachweis.
*/
describe('Leistungsnachweis wird mit der Rechnung festgehalten (G6)', () => {
  it('mit Haken: Rechnung und PDF tragen dieselben Zeilen', async () => {
    const bestaetigen = await bisZurVorschau();
    expect(screen.getByRole('switch', { name: 'Leistungsnachweis anhängen' })).toBeChecked();
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    const nachweis = lege.mock.calls[0][0].leistungsnachweis;
    expect(nachweis).toEqual([
      { uid: 'u1', datum: '2026-08-20', mitarbeiter: 'Max', typ: 'Fachkraft', taetigkeit: '', minuten: 480 },
    ]);
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalledOnce());
    expect(pdfAusgabe.mock.calls[0][0].leistungsnachweis).toEqual(nachweis);
  });

  it('ohne Haken: kein Nachweis an der Rechnung', async () => {
    const bestaetigen = await bisZurVorschau();
    await userEvent.click(screen.getByRole('switch', { name: 'Leistungsnachweis anhängen' }));
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect(lege.mock.calls[0][0].leistungsnachweis).toBeNull();
  });
});

/*
  DURCHSICHT 15.11.2026, G8: „Bezahlt im Monat“ zählte eine Zahlung auf eine
  ältere stornierte Rechnung mit, die nicht in der geladenen Liste steht —
  die Menge „storniert“ kam nur aus der Liste. Gegenprobe: vor der Änderung
  steht die Kachel bei € 900,00.
*/
describe('Bezahlt im Monat: stornierte Rechnungen außerhalb der Liste (G8)', () => {
  afterEach(() => {
    zahlungenImMonat.mockResolvedValue([]);
    frisch = {};
  });

  it('holt den Stand der Rechnungen, die die Liste nicht kennt, und zählt Storniertes nicht', async () => {
    rechnungen = [{ id: 'jung', invoiceNumber: 'RE-2026-1050', paymentStatus: 'Bezahlt', totalBrutto: 600 } as Invoice & { id: string }];
    frisch = { alt: { id: 'alt', invoiceNumber: 'RE-2026-1001', paymentStatus: 'Storniert', totalBrutto: 300 } as Invoice & { id: string } };
    zahlungenImMonat.mockResolvedValue([
      { invoiceId: 'jung', datum: '2026-09-01', betrag: 600, art: 'Überweisung' },
      { invoiceId: 'alt', datum: '2026-09-01', betrag: 300, art: 'Überweisung' },
    ]);
    zeige();
    const kachel = (await screen.findByText('Bezahlt im Monat', { selector: 'p, span, div, dt' })).parentElement!;
    await waitFor(() => expect(kachel.textContent).toContain('600,00'));
    expect(kachel.textContent).not.toContain('900,00');
    expect(listInvoicesByIds).toHaveBeenCalledWith('perl', ['alt']);
  });
});

/*
  DURCHSICHT 15.11.2026, V6/F4: „Stornieren und neu ausstellen“ in einem Zug.
  Vorher hieß die häufigste Korrektur: stornieren, Baustelle neu wählen,
  alles neu zusammenstellen — eigene Zeilen, Rabatt und Texte waren weg.
  Gegenprobe: vor der Änderung gibt es die Aktion nicht.
*/
describe('Stornieren und neu ausstellen (V6/F4)', () => {
  const ALT = {
    id: 'alt1', companyId: 'perl', invoiceNumber: 'RE-2026-0040', projectNumber: '2026-042', customerName: 'Familie Huber',
    address: 'Bergweg 3, 2700 Wiener Neustadt', invoiceDate: '2026-08-20', dueDate: '2026-09-03',
    leistungVon: '2026-08-18', leistungBis: '2026-08-20',
    positions: [
      { label: 'Facharbeiterstunden', qty: 8, unit: 'h', unitPrice: 70, netto: 560 },
      { label: 'Eigene Zeile: Anfahrt pauschal', qty: 1, unit: 'Pauschale', unitPrice: 40, netto: 40 },
    ],
    subtotalNetto: 600, discount: { mode: 'percent', value: 5, label: 'Treuerabatt' }, discountAmount: 30,
    totalNetto: 570, totalVat: 114, totalBrutto: 684, vatRate: 0.2, paymentStatus: 'Offen',
    bestellnummer: 'B-4711', linkedEntries: ['z1'], linkedWorkSheets: ['s1'], linkedWartungen: ['w1'],
    leistungsnachweis: [{ uid: 'u1', datum: '2026-08-20', mitarbeiter: 'Max', typ: 'Fachkraft', taetigkeit: 'Bad', minuten: 480 }],
  } as unknown as Invoice & { id: string };

  async function vorbereiten(grund = 'Falscher Stundensatz') {
    rechnungen = [ALT];
    zeige();
    await screen.findAllByText(/RE-2026-0040/);
    await rechnungOeffnen('RE-2026-0040');
    await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren und neu ausstellen …' })));
    const dialog = await screen.findByRole('dialog', { name: /Stornieren und neu ausstellen/ });
    if (grund) await userEvent.type(within(dialog).getByLabelText(/Grund/), grund);
    await userEvent.click(handlung({ name: 'Neue Rechnung vorbereiten' }, dialog));
    return dialog;
  }

  it('belegt die neue Rechnung mit allem aus der alten vor — storniert ist noch nichts', async () => {
    vi.mocked(cancelInvoice).mockClear();
    await vorbereiten();
    expect(await screen.findByText('Ersetzt RE-2026-0040.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Eigene Zeile: Anfahrt pauschal')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Treuerabatt')).toBeInTheDocument();
    expect(screen.getByDisplayValue('B-4711')).toBeInTheDocument();
    expect(cancelInvoice).not.toHaveBeenCalled();
    expect(ersetze).not.toHaveBeenCalled();
  });

  it('beim Erstellen: alte stornieren und neue ausstellen in EINEM Aufruf, mit Belegen und Nachweis der alten', async () => {
    vi.mocked(cancelInvoice).mockClear();
    await vorbereiten();
    await screen.findByText('Ersetzt RE-2026-0040.');
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(ersetze).toHaveBeenCalledOnce());
    const [, alt, neu] = ersetze.mock.calls[0] as [string, { id: string; grund: string }, Record<string, unknown>];
    expect(alt).toEqual({ id: 'alt1', grund: 'Falscher Stundensatz' });
    expect((neu.positions as { label: string }[]).map((p) => p.label)).toEqual([
      'Facharbeiterstunden', 'Eigene Zeile: Anfahrt pauschal',
    ]);
    expect(neu).toMatchObject({
      linkedEntries: ['z1'], linkedWorkSheets: ['s1'], linkedWartungen: ['w1'], bestellnummer: 'B-4711',
      leistungVon: '2026-08-18', leistungBis: '2026-08-20',
      discount: { mode: 'percent', value: 5, label: 'Treuerabatt' },
      leistungsnachweis: ALT.leistungsnachweis,
    });
    // Kein getrennter Storno und kein gewöhnliches Ausstellen daneben.
    expect(cancelInvoice).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('ohne Grund kein Ersatz', async () => {
    const dialog = await vorbereiten('');
    expect(await within(dialog).findByText(/Bitte einen Grund angeben/)).toBeInTheDocument();
    expect(screen.queryByText('Ersetzt RE-2026-0040.')).toBeNull();
  });

  it('war auf die alte gezahlt: bietet an, das Guthaben gleich auf die neue umzubuchen (V7)', async () => {
    umbuchen.mockClear();
    rechnungen = [{ ...ALT, bezahltBetrag: 300 } as Invoice & { id: string }];
    zeige();
    await screen.findAllByText(/RE-2026-0040/);
    await rechnungOeffnen('RE-2026-0040');
    await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren und neu ausstellen …' })));
    const dialog = await screen.findByRole('dialog', { name: /Stornieren und neu ausstellen/ });
    await userEvent.type(within(dialog).getByLabelText(/Grund/), 'Preis');
    await userEvent.click(handlung({ name: 'Neue Rechnung vorbereiten' }, dialog));
    await screen.findByText('Ersetzt RE-2026-0040.');
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await userEvent.click(await waitFor(() => handlung({ name: 'Auf RE-2026-1099 umbuchen' })));
    await waitFor(() => expect(umbuchen).toHaveBeenCalledWith('alt1', 'neu', 300, expect.any(String)));
  });

  /*
    G-3: die Frage nach den Deckungsrücklässen geht direkt nach dem Ausstellen
    auf. Was die Seite daneben meldet — PDF nachholen, Guthaben umbuchen —,
    muss danach noch dastehen und gehen.
  */
  it('Frage nach den Deckungsrücklässen, PDF und Umbuchung stehen einander nicht im Weg (G-3)', async () => {
    umbuchen.mockClear();
    authWert.company.rechnungsarten = true;
    const alt = { ...ALT, art: 'schluss', bezahltBetrag: 300 } as Invoice & { id: string };
    rechnungen = [alt];
    derBaustelle = [alt, {
      ...ALT, id: 't', invoiceNumber: 'RE-2026-0039', art: 'teil', linkedEntries: ['z9'], linkedWorkSheets: [], linkedWartungen: [],
      totalNetto: 1000, totalVat: 200, totalBrutto: 1200, paymentStatus: 'Teilbezahlt', bezahltBetrag: 1140,
      ruecklassArt: 'deckung', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2027-06-30',
    } as Invoice & { id: string }];
    // Das Fälligkeitsdatum nennt die Datenbank mit.
    ersetze.mockResolvedValueOnce({ id: 'neu', invoiceNumber: 'RE-2026-1099', invoiceDate: '2026-09-01', dueDate: '2026-09-15' } as never);
    pdfAusgabe.mockImplementationOnce(() => { throw new Error('PDF kaputt'); });
    zeige();
    await rechnungOeffnen('RE-2026-0040');
    await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren und neu ausstellen …' })));
    const frage = await screen.findByRole('dialog', { name: /Stornieren und neu ausstellen/ });
    await userEvent.type(within(frage).getByLabelText(/Grund/), 'Preis');
    await userEvent.click(handlung({ name: 'Neue Rechnung vorbereiten' }, frage));
    await screen.findByText('Ersetzt RE-2026-0040.');
    await userEvent.click(await waitFor(() => handlung({ name: /Rechnung erstellen/ })));

    const dialog = await screen.findByRole('dialog', { name: 'Deckungsrücklässe fällig stellen?' });
    expect(screen.getByText(/RE-2026-1099 erstellt — RE-2026-0040 ist storniert/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Deckungsrücklässe/ })).toBeNull());
    await userEvent.click(handlung({ name: 'PDF erneut laden' }));
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalledTimes(2));
    await userEvent.click(handlung({ name: 'Auf RE-2026-1099 umbuchen' }));
    await waitFor(() => expect(umbuchen).toHaveBeenCalledWith('alt1', 'neu', 300, expect.any(String)));
  });

  // Bleibt gleich: verworfen, ist die neue Rechnung kein Ersatz mehr — die alte bleibt.
  it('Verwerfen beendet den Ersatz', async () => {
    await vorbereiten();
    await screen.findByText('Ersetzt RE-2026-0040.');
    await userEvent.click(handlung({ name: 'Verwerfen' }));
    expect(screen.queryByText('Ersetzt RE-2026-0040.')).toBeNull();
    expect(ersetze).not.toHaveBeenCalled();
  });
});

/*
  DURCHSICHT 15.11.2026, V7: ein Guthaben mit einer neuen Rechnung
  verrechnen — die Zusage der Stornorechnung. Vorher ging es nur über
  Rückzahlung hier und Eingang dort, von Hand. Gegenprobe: vor der Änderung
  gibt es den Abschnitt nicht.
*/
describe('Guthaben umbuchen (V7)', () => {
  const STORNIERT = {
    id: 's', invoiceNumber: 'RE-2026-1500', projectNumber: '2026-042', customerName: 'Max',
    invoiceDate: '2026-09-01', dueDate: '2026-09-15', paymentStatus: 'Storniert', totalBrutto: 504, bezahltBetrag: 200,
  } as unknown as Invoice & { id: string };
  const OFFENE = {
    id: 'o', invoiceNumber: 'RE-2026-1510', projectNumber: '2026-042', customerName: 'Max',
    invoiceDate: '2026-09-02', dueDate: '2026-09-16', paymentStatus: 'Offen', totalBrutto: 450, bezahltBetrag: 0,
  } as unknown as Invoice & { id: string };
  beforeEach(() => {
    umbuchen.mockClear();
    bisherigeZahlungen = [{ id: 'z1', invoiceId: 's', datum: '2026-09-10', betrag: 200, art: 'Überweisung' }];
  });
  afterEach(() => {
    bisherigeZahlungen = [];
    offene = [];
  });

  it('bucht das Guthaben auf eine offene Rechnung desselben Kunden um — ein Vorgang', async () => {
    rechnungen = [STORNIERT, OFFENE];
    offene = [OFFENE];
    zeige();
    await rechnungOeffnen('RE-2026-1500');
    await userEvent.click(await waitFor(() => handlung({ name: 'Guthaben zurückzahlen …' })));
    await userEvent.selectOptions(await screen.findByLabelText('Auf Rechnung'), 'o');
    expect(screen.getByLabelText('Betrag')).toHaveValue('200,00');
    await userEvent.click(handlung({ name: 'Guthaben umbuchen' }));
    await waitFor(() => expect(umbuchen).toHaveBeenCalledWith('s', 'o', 200, expect.any(String)));
    expect(createZahlung).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ betrag: -200 }));
  });

  it('V1: nach einer verlorenen Antwort trägt der zweite Klick dieselbe Kennung — die nächste Umbuchung eine neue', async () => {
    rechnungen = [STORNIERT, OFFENE];
    offene = [OFFENE];
    zeige();
    await rechnungOeffnen('RE-2026-1500');
    await userEvent.click(await waitFor(() => handlung({ name: 'Guthaben zurückzahlen …' })));
    const umbuchenKlick = async () => {
      await userEvent.selectOptions(await screen.findByLabelText('Auf Rechnung'), 'o');
      await userEvent.clear(screen.getByLabelText('Betrag'));
      await userEvent.type(screen.getByLabelText('Betrag'), '50');
      await userEvent.click(handlung({ name: 'Guthaben umbuchen' }));
    };
    umbuchen.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await umbuchenKlick();
    expect(await screen.findByText(/Keine Verbindung zum Server/)).toBeInTheDocument();
    await userEvent.click(handlung({ name: 'Guthaben umbuchen' }));
    await waitFor(() => expect(screen.getByLabelText('Auf Rechnung')).toHaveValue(''));
    await umbuchenKlick();
    await waitFor(() => expect(umbuchen).toHaveBeenCalledTimes(3));
    const [erste, zweite, dritte] = umbuchen.mock.calls.map((a) => a[3]);
    expect(erste).toEqual(expect.any(String));
    expect(zweite).toBe(erste);
    expect(dritte).not.toBe(erste);
  });

  it('ohne offene Rechnung des Kunden: sagt es, statt eine fremde anzubieten', async () => {
    const fremd = { ...OFFENE, id: 'f', invoiceNumber: 'RE-2026-1511', customerName: 'Anderer Kunde' } as Invoice & { id: string };
    rechnungen = [STORNIERT, fremd];
    offene = [fremd];
    zeige();
    await rechnungOeffnen('RE-2026-1500');
    await userEvent.click(await waitFor(() => handlung({ name: 'Guthaben zurückzahlen …' })));
    expect(await screen.findByText(/hat keine offene Rechnung/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Auf Rechnung')).toBeNull();
  });
});

/*
  L6 (Durchsicht 15.11.2026): die Liste trägt nur Köpfe. Positionen,
  Abdeckung und Leistungsnachweis kommen beim Öffnen einer Rechnung — vorher
  kamen sie für jede Rechnung der Liste und jede offene mit.
*/
describe('Rechnungen: der Beleg kommt beim Öffnen', () => {
  const MIT_POSITIONEN = {
    id: 'b1', companyId: 'perl', invoiceNumber: 'RE-2026-0444', projectNumber: 'PR-2026-0001', customerName: 'Familie Berger',
    invoiceDate: '2026-09-01', dueDate: '2099-01-01',
    positions: [{ label: 'Facharbeit Heizraum', qty: 8, unit: 'h', unitPrice: 65, netto: 520 }],
    linkedEntries: ['z1'],
    totalNetto: 520, totalVat: 104, totalBrutto: 624, vatRate: 20, paymentStatus: 'Offen',
  } as unknown as Invoice & { id: string };

  it('holt die Rechnung beim Öffnen; bis dahin „Leistungen werden geladen“ und keine Handlung', async () => {
    rechnungen = [MIT_POSITIONEN];
    let freigeben: () => void = () => undefined;
    listInvoicesByIds.mockImplementationOnce((_c: string, ids: string[]) =>
      new Promise((fertig) => { freigeben = () => fertig(ids.map(() => MIT_POSITIONEN)); }));
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0444');
    expect(listInvoicesByIds).toHaveBeenCalledWith('perl', ['b1']);
    expect(within(fenster).getByText('Leistungen werden geladen …')).toBeInTheDocument();
    expect(within(fenster).queryByText('Facharbeit Heizraum')).toBeNull();
    expect(within(fenster).queryByRole('button', { name: 'PDF laden' })).toBeNull();
    await act(async () => freigeben());
    expect(await within(fenster).findByText('Facharbeit Heizraum')).toBeInTheDocument();
    expect(handlung({ name: 'PDF laden' }, fenster)).toBeInTheDocument();
  });

  it('das PDF entsteht aus der ganzen Rechnung — Gegenprobe: in der Liste stehen keine Positionen', async () => {
    rechnungen = [MIT_POSITIONEN];
    zeige();
    await rechnungOeffnen('RE-2026-0444');
    await userEvent.click(await waitFor(() => handlung({ name: 'PDF laden' })));
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect(pdfAusgabe.mock.calls[0][0].assembled.positions).toEqual(MIT_POSITIONEN.positions);
    expect(alsKopf(MIT_POSITIONEN).positions).toBeUndefined();
  });

  it('der Kopf bleibt der von jetzt: eine Zahlung während das Fenster offen ist, zeigt den neuen Stand samt Leistungen', async () => {
    rechnungen = [MIT_POSITIONEN];
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0444');
    await within(fenster).findByText('Facharbeit Heizraum');
    act(() => liveMeldung?.([{ ...MIT_POSITIONEN, paymentStatus: 'Bezahlt', bezahltBetrag: 624 } as typeof MIT_POSITIONEN]));
    // Die Handlung folgt dem neuen Stand — „Weitere Zahlung“ statt „Zahlung erfassen“.
    expect(await waitFor(() => handlung({ name: 'Weitere Zahlung erfassen …' }, fenster))).toBeInTheDocument();
    expect(within(fenster).getByText('Facharbeit Heizraum')).toBeInTheDocument();
  });

  it('kommt die Rechnung nicht, steht das da — mit „Erneut versuchen“, und dann geht es', async () => {
    rechnungen = [MIT_POSITIONEN];
    listInvoicesByIds.mockRejectedValueOnce(new Error('offline'));
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0444');
    expect(await within(fenster).findByText(/Die Leistungen konnten nicht geladen werden/)).toBeInTheDocument();
    expect(within(fenster).queryByRole('button', { name: 'PDF laden' })).toBeNull();
    await userEvent.click(handlung({ name: 'Erneut versuchen' }, fenster));
    expect(await within(fenster).findByText('Facharbeit Heizraum')).toBeInTheDocument();
  });
});

/*
  E98 (18.11.2026): „Nicht verrechnet und Mahnlauf sollten einklappbar bzw.
  standardmäßig eingeklappt sein — die nehmen extrem viel Platz weg.“
  Zugeklappt bleibt je Karte die Zeile mit dem Wichtigsten; aufgeklappt wird
  sie je Person gemerkt; ein Weg mit `?zeige=…` öffnet genau seine Karte.

  Gegenprobe: auf dem Stand vor E98 sind beide Karten offen, ohne Knopf im
  Titel — jede Prüfung hier ist rot.
*/
describe('E98: Zu verrechnen und Zu mahnen beginnen zugeklappt', () => {
  const offen = (id: string, p: Partial<Invoice> = {}): Invoice & { id: string } =>
    ({
      id, invoiceNumber: `RE-2026-${id}`, projectNumber: '2026-042', customerName: `Kunde ${id}`,
      invoiceDate: '2026-07-01', dueDate: '2026-08-01', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
      vatRate: 0.2, paymentStatus: 'Offen', ...p,
    }) as unknown as Invoice & { id: string };
  const schein = (id: string, datum: string): WorkSheet & { id: string } =>
    ({
      id, companyId: 'perl', projectNumber: '2026-042', customerName: 'Baumeister Gruber', datum,
      status: 'Unterschrieben', abrechnung: 'Regie', zeiten: [], material: [], erstelltVonUid: 'm1', erstelltVonName: 'Max',
    }) as WorkSheet & { id: string };
  const knopf = (name: RegExp) => screen.findByRole('button', { name });

  it('zugeklappt: der Titel ist ein Knopf, die Zeile mit dem Wichtigsten steht, die Zeilen nicht', async () => {
    offene = [offen('0001'), offen('0002', { totalBrutto: 300 })];
    alleScheine = [schein('s1', '2026-06-01')];
    zeige();
    const mahnlauf = await knopf(/^Zu mahnen \(2\)/);
    const leistung = await knopf(/^Zu verrechnen \(1\)/);
    expect(mahnlauf).toHaveAttribute('aria-expanded', 'false');
    expect(leistung).toHaveAttribute('aria-expanded', 'false');
    // Was offen ist und wie alt, steht auch zugeklappt da.
    const karte = mahnlauf.closest('section')!;
    expect(karte.textContent?.replace(/[\s\u00A0.]/g, '')).toContain('1500,00');
    expect(screen.getByText('davon 1 über 4 Wochen')).toBeInTheDocument();
    // Die Zeilen und ihre Knöpfe nicht.
    expect(screen.queryByRole('button', { name: 'Mahnen' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Baustelle wählen' })).not.toBeInTheDocument();
    // Der Knopf sagt, was er auf- und zuklappt.
    expect(document.getElementById(mahnlauf.getAttribute('aria-controls')!)).toBe(karte.querySelector('.karte-buendig'));
  });

  it('aufgeklappt: die Zeilen stehen da, und das bleibt so beim nächsten Öffnen', async () => {
    offene = [offen('0001')];
    alleScheine = [schein('s1', '2026-06-01')];
    const { unmount } = zeige();
    await userEvent.click(await knopf(/^Zu mahnen \(1\)/));
    expect(await screen.findByRole('button', { name: 'Mahnen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Zu mahnen \(1\)/ })).toHaveAttribute('aria-expanded', 'true');
    // Die andere Karte bleibt, wie sie war.
    expect(screen.getByRole('button', { name: /^Zu verrechnen/ })).toHaveAttribute('aria-expanded', 'false');
    unmount();
    zeige();
    expect(await knopf(/^Zu mahnen \(1\)/)).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('button', { name: 'Mahnen' })).toBeInTheDocument();
    // Wieder zu — und auch das bleibt.
    await userEvent.click(screen.getByRole('button', { name: /^Zu mahnen \(1\)/ }));
    expect(screen.queryByRole('button', { name: 'Mahnen' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('senklot.rechnungen.offen.mahnlauf.gf')).toBeNull();
  });

  it('eine Forderung nach der dritten Mahnung bleibt auch zugeklappt sichtbar', async () => {
    offene = [offen('0001', { mahnstufe: 3 })];
    zeige();
    expect(await knopf(/^Zu mahnen/)).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(/1 Forderung braucht eine Entscheidung/)).toBeInTheDocument();
    expect(screen.getByText(/Heute ist nichts zu mahnen\./)).toBeInTheDocument();
  });

  it('der Weg von der Startseite (`?zeige=unverrechnet`) öffnet genau diese Karte', async () => {
    offene = [offen('0001')];
    alleScheine = [schein('s1', '2026-06-01')];
    zeige('/invoices?zeige=unverrechnet');
    expect(await knopf(/^Zu verrechnen/)).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('button', { name: 'Baustelle wählen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Zu mahnen/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('gleich geblieben: eine Karte ohne `klappe` hat keinen Knopf im Titel', async () => {
    offene = [offen('0001')];
    zeige();
    await knopf(/^Zu mahnen/);
    // Die Rechnungsliste selbst bleibt eine gewöhnliche Karte.
    expect(document.querySelectorAll('.karte-klappe-knopf')).toHaveLength(1);
  });
});

/*
  V11 (E101): DIE RECHNUNGEN BEGINNEN MIT DER ENTSCHEIDUNG. Der nächste
  Schritt steht an der Zeile, Überfälliges vor dem übrigen Offenen. „Offen
  gesamt“ meint seit der zweiten Runde überall dasselbe: alles Unbezahlte.
  Gegenprobe: auf dem Stand davor gibt es an der Zeile keinen Knopf, „Offen“
  meinte nur, was noch im Ziel ist, und „Zu verrechnen“ steht vor dem Mahnlauf.
*/
describe('V11: Überfälliges zuerst, „Mahnen“ an der Zeile', () => {
  const offen = (id: string, p: Partial<Invoice> = {}): Invoice & { id: string } =>
    ({
      id, invoiceNumber: `RE-2026-${id}`, projectNumber: '2026-042', customerName: `Kunde ${id}`,
      invoiceDate: '2026-07-01', dueDate: '2026-08-01', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
      vatRate: 0.2, paymentStatus: 'Offen', ...p,
    }) as unknown as Invoice & { id: string };
  const kachel = (name: string) =>
    screen.getAllByText(name).find((e) => e.classList.contains('lage-name'))!.parentElement!;

  it('die überfällige Zeile sagt, seit wann, und öffnet mit „Mahnen“ denselben Dialog wie der Mahnlauf', async () => {
    offene = [offen('0001'), offen('0002', { dueDate: '2099-12-31' })];
    zeige();
    const mahnen = await screen.findByRole('button', { name: 'Mahnen (RE-2026-0001)' });
    // „Heute“ steht in dieser Datei auf dem 01.09.2026.
    expect(mahnen.closest('li')).toHaveTextContent(/Überfällig\s*seit 31 Tagen/);
    // Gegenprobe in derselben Liste: was noch im Ziel ist, wird nicht gemahnt.
    expect(screen.queryByRole('button', { name: 'Mahnen (RE-2026-0002)' })).not.toBeInTheDocument();
    await userEvent.click(mahnen);
    expect(await screen.findByRole('dialog', { name: /Zahlungserinnerung/ })).toBeInTheDocument();
  });

  it('wer nur liest, bekommt keinen Knopf an der Zeile', async () => {
    (authWert.user as { role: string }).role = 'Projektleiter';
    try {
      rechnungen = [offen('0001')];
      offene = [offen('0001')];
      zeige();
      expect(await screen.findByText('Kunde 0001')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Mahnen/ })).not.toBeInTheDocument();
    } finally {
      (authWert.user as { role: string }).role = 'Buchhaltung';
    }
  });

  it('das Fenster misst eine Teilzahlung am Betrag — ohne Zahlung steht keine Messlatte da', async () => {
    rechnungen = [offen('0003', { paymentStatus: 'Teilbezahlt', bezahltBetrag: 300 }), offen('0004')];
    offene = rechnungen;
    zeige();
    const teil = await rechnungOeffnen('RE-2026-0003');
    expect(within(teil).getByRole('img', { name: /^€\s300,00 bezahlt von €\s1\s200,00$/ })).toBeInTheDocument();
    await userEvent.click(within(teil).getByRole('button', { name: 'Schließen' }));
    const ohne = await rechnungOeffnen('RE-2026-0004');
    expect(within(ohne).queryByRole('img', { name: /bezahlt von/ })).toBeNull();
  });

  it('die Kennzahlen: erst alles Offene, daran gemessen das Überfällige — mit derselben Zahl wie Liste und „Zu mahnen“', async () => {
    offene = [offen('0001'), offen('0002', { totalBrutto: 300, dueDate: '2099-12-31' })];
    zeige();
    await waitFor(() => expect(kachel('Offen gesamt')).toHaveTextContent(/€ 1\s500,00.*€ 300,00 noch nicht fällig.*2 Rechnungen/));
    expect(kachel('Offen gesamt').querySelector('.messlatte')).toHaveAttribute('data-stufe', 'rot');
    expect(kachel('Überfällig')).toHaveTextContent(/€ 1\s200,00.*1 Rechnung$/);
    expect([...document.querySelectorAll('.lage-name')].map((e) => e.textContent).slice(0, 2)).toEqual(['Offen gesamt', 'Überfällig']);
    expect(screen.getByRole('heading', { name: 'Offene Rechnungen (2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zu mahnen (1)' })).toBeInTheDocument();
  });

  it('eine alte „Bezahlt“ ohne erfassten Betrag zählt nicht als offen — sie steht auch nicht in der Liste', async () => {
    // Gegenprobe: vorher zählte die Kennzahl ihren rechnerischen Rest mit, der Reiter „Offen“ zeigte sie nicht.
    rechnungen = [offen('0001'), offen('0009', { paymentStatus: 'Bezahlt' })];
    zeige();
    await waitFor(() => expect(kachel('Offen gesamt')).toHaveTextContent(/€ 1\s200,00.*1 Rechnung$/));
    expect(kachel('Überfällig')).toHaveTextContent(/€ 1\s200,00/);
    expect(screen.queryByRole('button', { name: / RE-2026-0009$/ })).toBeNull();
  });

  it('ist nichts überfällig, steht „Offen gesamt“ ohne Messlatte da', async () => {
    offene = [offen('0002', { totalBrutto: 300, dueDate: '2099-12-31' })];
    zeige();
    await waitFor(() => expect(kachel('Offen gesamt')).toHaveTextContent('300,00'));
    expect(kachel('Offen gesamt')).not.toHaveTextContent(/fällig/);
    expect(document.querySelector('.lage-punkt .messlatte')).toBeNull();
  });

  /*
    EIN ZUSTAND, EINE DARSTELLUNG. Gegenprobe: vorher trug die eine Zeile
    „Überfällig“, die andere „Offen“ und daneben „überfällig“ — je nachdem,
    ob der gespeicherte Stand schon nachgezogen war.
  */
  it('Überfälliges sieht gleich aus, ob gespeichert „Überfällig“, „Offen“ oder „Teilbezahlt“ steht', async () => {
    rechnungen = [offen('0001', { paymentStatus: 'Überfällig' }), offen('0002'), offen('0003', { paymentStatus: 'Teilbezahlt', bezahltBetrag: 300 })];
    offene = rechnungen;
    zeige();
    await waitFor(() => handlung({ name: / RE-2026-0001$/ }));
    const stand = (nr: string) => handlung({ name: new RegExp(` ${nr}$`) }).closest('li')!.querySelector('.rechnung-status')!;
    const erste = stand('RE-2026-0001');
    expect(erste).toHaveTextContent(/^Überfällig\s*seit 31 Tagen$/);
    for (const nr of ['RE-2026-0002', 'RE-2026-0003']) expect(stand(nr).innerHTML).toBe(erste.innerHTML);
    // Die Teilzahlung bleibt eine eigene Auskunft: an der Zeile, als Maßlinie.
    expect(screen.getByRole('img', { name: /^€\s300,00 bezahlt von/ })).toBeInTheDocument();
  });

  it('„Zu mahnen“ steht vor „Zu verrechnen“', async () => {
    offene = [offen('0001')];
    alleScheine = [{
      id: 's1', companyId: 'perl', projectNumber: '2026-042', customerName: 'Baumeister Gruber', datum: '2026-06-01',
      status: 'Unterschrieben', abrechnung: 'Regie', zeiten: [], material: [], erstelltVonUid: 'm1', erstelltVonName: 'Max',
    } as unknown as WorkSheet & { id: string }];
    zeige();
    await screen.findByRole('button', { name: /^Zu verrechnen/ });
    expect([...document.querySelectorAll('.rechnungen-arbeit > .karte')].map((k) => k.id)).toEqual(['mahnlauf', 'nicht-verrechnet']);
  });
});

/*
  DURCHSICHT 23.11.2026, G-2 und N-G-5: Rabatt, „Bauleistung“, Rücklass,
  Steuerbefreiung, Art und „Leistungsnachweis anhängen“ blieben beim Wechsel
  der Baustelle, beim Verwerfen und nach dem Ausstellen stehen — die nächste
  Rechnung trug still die Angaben der vorigen. Gleich bleibt: die erste Wahl
  der Baustelle setzt nichts zurück, und neu zusammenstellen derselben
  Baustelle behält, was eingetragen ist.
*/
describe('Die Angaben einer Rechnung gelten nur für diese (G-2, N-G-5)', () => {
  const firma = authWert.company as typeof authWert.company & { steuerbefreiungVorgabe?: string };
  afterEach(() => {
    firma.steuerbefreiungVorgabe = undefined;
  });

  async function angabenSetzen() {
    await userEvent.type(screen.getByLabelText('Rabatt %'), '10');
    await userEvent.click(screen.getByLabelText('Haftrücklass einbehalten'));
    await ruecklassSatz('5');
    await userEvent.click(screen.getByRole('switch', { name: 'Leistungsnachweis anhängen' }));
    await userEvent.click(screen.getByRole('switch', { name: /Bauleistung/ }));
  }
  async function zusammenstellenUndAnlegen() {
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    const knopf = await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    return lege.mock.calls[lege.mock.calls.length - 1][0] as Invoice;
  }
  function ohneAngabenDerVorigen(r: Invoice) {
    expect(r.discount ?? null).toBeNull();
    expect(r.reverseCharge).toBe(false);
    expect(r.totalVat).toBeGreaterThan(0);
    expect(r.ruecklassArt ?? null).toBeNull();
    expect(r.leistungsnachweis?.length ?? 0).toBeGreaterThan(0);
  }

  it('eine andere Baustelle: Rabatt, Bauleistung, Rücklass und Haken des Nachweises sind zurückgesetzt', async () => {
    const projekte = await import('@/lib/db/projects');
    const ZWEITE = { ...PROJEKT, id: 'p2', projectNumber: '2026-043', customerName: 'Familie Gruber' };
    vi.mocked(projekte.listActiveProjects).mockImplementation(async () => [PROJEKT, ZWEITE]);
    try {
      await bisZurVorschau();
      await angabenSetzen();
      await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-043');
      expect(screen.queryByLabelText('Rücklass (%)')).toBeNull();
      // Zurück zur ersten ist wieder ein Wechsel — die Zeiten der Attrappe gehören zu ihr.
      await userEvent.selectOptions(screen.getByRole('combobox', { name: /Baustelle/ }), '2026-042');
      ohneAngabenDerVorigen(await zusammenstellenUndAnlegen());
    } finally {
      vi.mocked(projekte.listActiveProjects).mockImplementation(async () => [PROJEKT]);
    }
  });

  it('Verwerfen: die nächste Vorschau beginnt ohne die Angaben der verworfenen', async () => {
    await bisZurVorschau();
    await angabenSetzen();
    await userEvent.click(handlung({ name: 'Verwerfen' }));
    ohneAngabenDerVorigen(await zusammenstellenUndAnlegen());
  });

  it('die Steuerbefreiung kehrt zur Vorgabe des Betriebs zurück — beim Verwerfen und nach dem Ausstellen', async () => {
    firma.steuerbefreiungVorgabe = 'Kleinunternehmer, § 6 Abs 1 Z 27 UStG';
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.selectOptions(screen.getByLabelText('USt-Satz'), '0');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    const feld = await screen.findByLabelText(/Grund der Steuerbefreiung/);
    await userEvent.clear(feld);
    await userEvent.type(feld, 'Ausfuhr');
    await userEvent.click(handlung({ name: 'Verwerfen' }));
    await userEvent.selectOptions(screen.getByLabelText('USt-Satz'), '0');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    expect(await screen.findByLabelText(/Grund der Steuerbefreiung/)).toHaveValue('Kleinunternehmer, § 6 Abs 1 Z 27 UStG');

    // Nach dem Ausstellen ebenso (N-G-5).
    const nochmal = await screen.findByLabelText(/Grund der Steuerbefreiung/);
    await userEvent.clear(nochmal);
    await userEvent.type(nochmal, 'Ausfuhr');
    await userEvent.click(screen.getByRole('switch', { name: 'Leistungsnachweis anhängen' }));
    const knopf = await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(1));
    expect(lege.mock.calls[0][0]).toMatchObject({ steuerbefreiung: 'Ausfuhr' });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Rechnung erstellen/ })).toBeNull());
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.selectOptions(screen.getByLabelText('USt-Satz'), '0');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    expect(await screen.findByLabelText(/Grund der Steuerbefreiung/)).toHaveValue('Kleinunternehmer, § 6 Abs 1 Z 27 UStG');
    expect(screen.getByRole('switch', { name: 'Leistungsnachweis anhängen' })).toBeChecked();
  });

  it('bleibt gleich: neu zusammenstellen derselben Baustelle behält Rabatt, Bauleistung, Rücklass und den Haken', async () => {
    await bisZurVorschau();
    await angabenSetzen();
    await userEvent.type(screen.getByLabelText(/UID-Nummer des Kunden/), 'ATU11112222');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    expect(screen.getByLabelText('Rabatt %')).toHaveValue('10');
    expect(screen.getByRole('switch', { name: /Bauleistung/ })).toBeChecked();
    expect(screen.getByLabelText('Haftrücklass einbehalten')).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Leistungsnachweis anhängen' })).not.toBeChecked();
  });
});

/*
  DURCHSICHT 23.11.2026, D3-6: der Zahlungsdialog belegte den Betrag als
  „22104.6“ vor. Jetzt wie jedes Betragsfeld mit Komma und zwei Stellen,
  ohne Tausenderpunkt — „22.104“ läse das Feld beim Kürzen als „nicht
  eindeutig“. Gleich bleibt: der Wert und dass das Feld Komma und Punkt liest.
*/
describe('Zahlungsdialog: Betrag mit Komma und zwei Stellen (D3-6)', () => {
  const offen = {
    id: 'g', companyId: 'perl', invoiceNumber: 'RE-2026-1010', projectNumber: '2026-042', customerName: 'Familie Huber',
    invoiceDate: '2026-08-25', dueDate: '2026-09-08', paymentStatus: 'Offen', art: 'einzel',
    totalNetto: 18420.5, totalVat: 3684.1, totalBrutto: 22104.6,
  } as unknown as Invoice & { id: string };
  beforeEach(() => {
    createZahlung.mockClear();
    erfassteZahlungen = [];
    bisherigeZahlungen = [];
  });

  it('belegt „22104,60“ vor — ohne Tausenderpunkt — und bucht den Wert', async () => {
    rechnungen = [offen];
    zeige();
    await rechnungOeffnen('RE-2026-1010');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
    const feld = await screen.findByLabelText(/^Betrag/);
    expect(feld).toHaveValue('22104,60');
    await userEvent.click(handlung({ name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
    expect(erfassteZahlungen[0]).toMatchObject({ invoiceId: 'g', betrag: 22104.6 });
  });

  it('bleibt gleich: das Feld liest auch den Punkt', async () => {
    rechnungen = [offen];
    zeige();
    await rechnungOeffnen('RE-2026-1010');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlung erfassen' })));
    const feld = await screen.findByLabelText(/^Betrag/);
    await userEvent.clear(feld);
    await userEvent.type(feld, '1000.50');
    await userEvent.click(handlung({ name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
    expect(erfassteZahlungen[0]).toMatchObject({ invoiceId: 'g', betrag: 1000.5 });
  });
});

/*
  DURCHSICHT 23.11.2026, N-G-4: die Positionen nehmen nicht mehr
  Nachkommastellen an, als die Spalten speichern (Menge drei, Preis vier).
  Vorher stand 0,3333 × 68,00 = 22,66 € auf dem Beleg und 0,333 in der Zeile.
*/
describe('Menge und Preis auf die Stellen der Spalten (N-G-4)', () => {
  it('0,3333 als Menge: gemeldet, und die Rechnung geht so nicht hinaus', async () => {
    const knopf = await bisZurVorschau();
    const menge = screen.getByLabelText('Menge Position 1');
    // Ersetzen statt löschen und tippen: ein geleertes Feld springt auf „0“ zurück.
    fireEvent.change(menge, { target: { value: '0,3333' } });
    fireEvent.blur(menge);
    expect(await screen.findByText(/höchstens 3 möglich/)).toBeInTheDocument();
    await userEvent.click(knopf);
    expect(await screen.findByText(/Menge Position 1: .*höchstens 3/)).toBeInTheDocument();
    expect(lege).not.toHaveBeenCalled();
  });

  it('ein Preis mit fünf Stellen ebenso', async () => {
    const knopf = await bisZurVorschau();
    const preis = screen.getByLabelText('Einzelpreis Position 1');
    // Ersetzen statt löschen und tippen: ein geleertes Feld springt auf „0“ zurück.
    fireEvent.change(preis, { target: { value: '68,12345' } });
    await userEvent.click(knopf);
    expect(await screen.findByText(/Einzelpreis Position 1: .*höchstens 4/)).toBeInTheDocument();
    expect(lege).not.toHaveBeenCalled();
  });

  it('bleibt gleich: drei bzw. vier Stellen gehen durch, die Zeile rechnet damit', async () => {
    const knopf = await bisZurVorschau();
    const menge = screen.getByLabelText('Menge Position 1');
    // Ersetzen statt löschen und tippen: ein geleertes Feld springt auf „0“ zurück.
    fireEvent.change(menge, { target: { value: '0,333' } });
    const preis = screen.getByLabelText('Einzelpreis Position 1');
    // Ersetzen statt löschen und tippen: ein geleertes Feld springt auf „0“ zurück.
    fireEvent.change(preis, { target: { value: '68,0001' } });
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const zeile = (lege.mock.calls[0][0] as Invoice).positions?.[0];
    expect(zeile).toMatchObject({ qty: 0.333, unitPrice: 68.0001, netto: 22.64 });
  });
});

/*
  DURCHSICHT 23.11.2026, G-5: beim Ausstellen gehen die Minuten je
  Zeitbuchung mit, wie die Vorschau sie sah — die Datenbank vergleicht sie
  und weist eine inzwischen geänderte Buchung ab.
*/
describe('Stand der Zeitbuchungen beim Ausstellen (G-5)', () => {
  it('schickt die Minuten je verknüpfter Buchung aus der Vorschau mit', async () => {
    zeitStandBeimAusstellen.mockClear();
    const knopf = await bisZurVorschau();
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(zeitStandBeimAusstellen).toHaveBeenCalledWith({ z1: 480 });
    expect((lege.mock.calls[0][0] as Invoice).linkedEntries).toEqual(['z1']);
  });
});

/*
  PAKET 15 DER DURCHSICHT VOM 23.11.2026 — „Rechnung stellen“. Die Beträge,
  Sperren und der Beleg bleiben, wie sie waren; was hier geprüft wird, ist
  der Weg dorthin.
*/
describe('Rechnung stellen (Paket 15)', () => {
  const feld = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

  it('D3-13: solange das Formular offen ist, bietet der Kopf keine zweite „Neue Rechnung“ an — danach wieder', async () => {
    // Mit einer Rechnung in der Liste: sonst böte auch der Leerzustand den Knopf an.
    rechnungen = [{ id: 'alt', invoiceNumber: 'RE-2026-1001', customerName: 'Familie Huber', paymentStatus: 'Offen', totalBrutto: 120, invoiceDate: '2026-08-25', dueDate: '2026-09-08' } as Invoice & { id: string }];
    zeige();
    await screen.findByText('RE-2026-1001');
    expect(screen.getAllByRole('button', { name: 'Neue Rechnung' })).toHaveLength(1);
    await neueRechnung();
    expect(screen.queryAllByRole('button', { name: 'Neue Rechnung' })).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(screen.getAllByRole('button', { name: 'Neue Rechnung' })).toHaveLength(1);
  });

  it('D3-13: eine gefüllte Hauptaktion — „Positionen zusammenstellen“ ist es nur, bis die Vorschau steht', async () => {
    zeige();
    await neueRechnung();
    const gefuellt = () => within(screen.getByRole('group', { name: 'Rechnung erstellen' }))
      .getAllByRole('button').filter((b) => /\bbg-brand\b/.test(b.className)).map((b) => b.textContent);
    expect(gefuellt()).toEqual(['Positionen zusammenstellen']);
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    expect(gefuellt()).toEqual(['Rechnung erstellen & PDF']);
  });

  it('D3-C11: Enter im Preis der letzten Zeile legt die nächste an und steht in ihrer Bezeichnung', async () => {
    await bisZurVorschau();
    await userEvent.type(feld('Einzelpreis Position 1'), '{Enter}');
    expect(await screen.findByLabelText('Bezeichnung Position 2')).toHaveFocus();
    // Die neue ist noch leer: Enter legt keine zweite leere dazu.
    await userEvent.type(feld('Einzelpreis Position 2'), '{Enter}');
    expect(screen.queryByLabelText('Bezeichnung Position 3')).toBeNull();
    // Und nur in der letzten: in der ersten tut Enter nichts.
    await userEvent.type(feld('Menge Position 1'), '{Enter}');
    expect(screen.queryByLabelText('Bezeichnung Position 3')).toBeNull();
  });

  it('gleich geblieben: Enter in der Bezeichnung legt nichts an und fügt keinen Zeilenwechsel ein', async () => {
    await bisZurVorschau();
    const vorher = feld('Bezeichnung Position 1').value;
    await userEvent.type(feld('Bezeichnung Position 1'), '{Enter}');
    expect(feld('Bezeichnung Position 1').value).toBe(vorher);
    expect(screen.queryByLabelText('Bezeichnung Position 2')).toBeNull();
  });

  it('eine leer gebliebene letzte Zeile kommt nicht auf den Beleg; eine mit Text ohne Preis schon', async () => {
    const bestaetigen = await bisZurVorschau();
    await userEvent.type(feld('Einzelpreis Position 1'), '{Enter}');
    await userEvent.type(await screen.findByLabelText('Bezeichnung Position 2'), 'Kulanz');
    await userEvent.type(feld('Menge Position 2'), '{Enter}');
    await screen.findByLabelText('Bezeichnung Position 3');
    await userEvent.click(bestaetigen);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const positionen = lege.mock.calls[0][0].positions as Array<{ label: string; netto: number }>;
    expect(positionen.map((p) => p.label)).toEqual([expect.stringMatching(/^Facharbeiterstunden/), 'Kulanz']);
    expect((pdfAusgabe.mock.calls[0][0] as { assembled: { positions: unknown[] } }).assembled.positions).toHaveLength(2);
  });

  it('D3-C11: Strg+Enter im Formular drückt „Rechnung erstellen“ — genau einmal', async () => {
    await bisZurVorschau();
    await userEvent.type(feld('Menge Position 1'), '{Control>}{Enter}{/Control}');
    await waitFor(() => expect(lege).toHaveBeenCalledTimes(1));
  });

  it('D3-C11: gesperrt bleibt gesperrt, und außerhalb des Formulars tut Strg+Enter nichts', async () => {
    await bisZurVorschau();
    // Außerhalb: die Suche der Rechnungsliste.
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    fireEvent.change(screen.getByLabelText('Leistung bis'), { target: { value: '' } });
    expect(handlung({ name: /Rechnung erstellen/ })).toBeDisabled();
    await userEvent.type(feld('Menge Position 1'), '{Control>}{Enter}{/Control}');
    expect(lege).not.toHaveBeenCalled();
  });

  it('D3-1: über gestapelten Feldern steht ihr Name — dieselbe Reihenfolge beim Tabben', async () => {
    await bisZurVorschau();
    const zeile = feld('Menge Position 1').closest('tr')!;
    expect([...zeile.querySelectorAll('[data-spalte]')].map((z) => z.getAttribute('data-spalte'))).toEqual(['Menge', 'Einheit', 'EP']);
    feld('Bezeichnung Position 1').focus();
    const folge: string[] = [];
    for (let i = 0; i < 4; i += 1) { await userEvent.tab(); folge.push(document.activeElement!.getAttribute('aria-label')!); }
    expect(folge).toEqual(['Menge Position 1', 'Einheit Position 1', 'Einzelpreis Position 1', 'Position 1 entfernen']);
  });

  it('gleich geblieben: ein Preis von null trägt seine eigene Markierung, ein gesetzter nicht', async () => {
    await bisZurVorschau();
    expect(feld('Einzelpreis Position 1').className).toMatch(/\bposition-preis\b(?!-fehlt)/);
    await userEvent.clear(feld('Einzelpreis Position 1'));
    await userEvent.type(feld('Einzelpreis Position 1'), '0');
    expect(feld('Einzelpreis Position 1').className).toMatch(/\bposition-preis-fehlt\b/);
  });
});

describe('Zahlungsdialog (Paket 15)', () => {
  const RECHNUNG = {
    id: 'g', companyId: 'perl', invoiceNumber: 'RE-2026-0077', projectNumber: '2026-042', customerName: 'Familie Huber',
    invoiceDate: '2026-08-01', dueDate: '2026-08-15', totalNetto: 1000, totalBrutto: 1200, paymentStatus: 'Offen',
  } as unknown as Invoice & { id: string };
  const oeffnen = async (mehr: Partial<Invoice> = {}) => {
    createZahlung.mockClear();
    createZahlungAufgeteilt.mockClear();
    rechnungen = [{ ...RECHNUNG, ...mehr }];
    zeige();
    await rechnungOeffnen('RE-2026-0077');
    await userEvent.click(await waitFor(() => handlung({ name: /Zahlung erfassen/ })));
    return screen.findByRole('dialog', { name: 'Zahlungen — RE-2026-0077' });
  };
  const eingang = (betrag: number, mehr: Record<string, unknown> = {}) => ({
    id: `z${betrag}`, invoiceId: 'g', datum: '2026-08-20', betrag, art: 'Überweisung', ...mehr,
  });
  afterEach(() => { bisherigeZahlungen = []; });

  it('D3-C11: Enter im Betrag trägt die Zahlung ein — einmal, auch wenn die Taste gehalten wird', async () => {
    const d = await oeffnen();
    const betrag = within(d).getByLabelText(/^Betrag/);
    fireEvent.keyDown(betrag, { key: 'Enter', repeat: true });
    expect(createZahlung).not.toHaveBeenCalled();
    await userEvent.type(betrag, '{Enter}');
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
    expect(createZahlung.mock.calls[0][1]).toMatchObject({ betrag: 1200, invoiceId: 'g', art: 'Überweisung' });
  });

  const versuche = () => createZahlung.mock.calls.map((a) => (a[1] as { versuch?: string[] }).versuch);

  it('G1: ging die Antwort verloren, schickt der zweite Klick dieselbe Kennung — die nächste Zahlung eine neue', async () => {
    const d = await oeffnen();
    createZahlung.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    expect(await within(d).findByText(/Keine Verbindung zum Server/)).toBeInTheDocument();
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(within(d).getByLabelText(/^Betrag/)).toHaveValue(''));
    // Eine zweite echte Zahlung gleicher Höhe am selben Tag.
    await userEvent.type(within(d).getByLabelText(/^Betrag/), '1200');
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(3));
    const [erster, zweiter, dritter] = versuche();
    expect(erster).toHaveLength(3);
    expect(zweiter).toEqual(erster);
    expect(dritter!.some((k) => erster!.includes(k))).toBe(false);
  });

  it('G1: ist gebucht, aber die Liste lädt nicht, bleibt die Kennung für den nächsten Klick', async () => {
    const d = await oeffnen();
    await within(d).findByText(/noch nichts eingegangen/);
    listZahlungen.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    expect(await within(d).findByText(/Keine Verbindung zum Server/)).toBeInTheDocument();
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(2));
    expect(versuche()[0]).toHaveLength(3);
    expect(versuche()[1]).toEqual(versuche()[0]);
  });

  it('G1: kam der vorige Versuch mit anderem Betrag an, steht er in der Liste — erst der nächste Klick bucht neu', async () => {
    const d = await oeffnen();
    createZahlung.mockRejectedValueOnce(Object.assign(new Error('Die vorige Eingabe ist doch angekommen: € 700,00'), { code: 'SL409' }));
    bisherigeZahlungen = [eingang(700)];
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    expect(await within(d).findByText(/doch angekommen: € 700,00/)).toBeInTheDocument();
    expect(await within(d).findByText('€ 700,00')).toBeInTheDocument();
    const betrag = within(d).getByLabelText(/^Betrag/);
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '500');
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(2));
    expect(versuche()[1]![0]).not.toBe(versuche()[0]![0]);
  });

  it('V2: der offene Haftrücklass folgt den Eingängen im Fenster, nicht dem Stand beim Öffnen', async () => {
    const d = await oeffnen({ ruecklassArt: 'haft', ruecklassProzent: 5, ruecklassBetrag: 60, ruecklassBis: '2029-08-01' });
    const satz = () => within(d).queryByText(/^Davon Haftrücklass/);
    // Gleich geblieben: solange nichts eingegangen ist, steht der ganze Rücklass da.
    expect(satz()).toHaveTextContent('Davon Haftrücklass € 60,00, fällig am 01.08.2029.');
    const betrag = within(d).getByLabelText(/^Betrag/);
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '1170');
    bisherigeZahlungen = [eingang(1170)];
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(satz()).toHaveTextContent('Davon Haftrücklass € 30,00'));
  });

  it('die Rückfrage „mehr als offen“ beantwortet kein zweites Enter', async () => {
    const d = await oeffnen();
    const betrag = within(d).getByLabelText(/^Betrag/);
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '1300{Enter}');
    expect(await within(d).findByText(/als Guthaben des Kunden buchen\?/)).toBeInTheDocument();
    await userEvent.type(betrag, '{Enter}');
    expect(createZahlung).not.toHaveBeenCalled();
    await userEvent.click(within(d).getByRole('button', { name: 'Als Guthaben buchen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
  });

  it('gleich geblieben: ein Minus von Hand ist eine Rücklastschrift, das Feld behält die Zifferntastatur', async () => {
    const d = await oeffnen();
    const betrag = within(d).getByLabelText(/^Betrag/);
    expect(betrag).toHaveAttribute('inputmode', 'decimal');
    await userEvent.clear(betrag);
    await userEvent.type(betrag, '-50');
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
    expect(createZahlung.mock.calls[0][1]).toMatchObject({ betrag: -50 });
  });

  it('Rücklastschrift ohne Minustaste: der Schalter setzt die letzte Zahlung mit Minus ein — und nimmt sie zurück', async () => {
    bisherigeZahlungen = [eingang(400, { datum: '2026-08-10' }), eingang(300), eingang(24, { id: 's', art: 'Skonto', datum: '2026-08-25' })];
    const d = await oeffnen({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 724 });
    const schalter = await within(d).findByRole('switch', { name: /Rücklastschrift/ });
    const betrag = within(d).getByLabelText(/^Betrag/);
    expect(betrag).toHaveValue('476,00');
    await userEvent.click(schalter);
    expect(betrag).toHaveValue('-300,00');
    await userEvent.click(schalter);
    expect(betrag).toHaveValue('476,00');
    await userEvent.click(schalter);
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
    expect(createZahlung.mock.calls[0][1]).toMatchObject({ betrag: -300 });
  });

  it('G5: nach einer Rücklastschrift sagt das Fenster, dass der Skonto noch abgezogen ist — gebucht wird dafür nichts', async () => {
    const satz = (d: HTMLElement) => within(d).queryByText(/Der Skonto von € 24,00 bleibt abgezogen/);
    const skonto = eingang(24, { id: 's', art: 'Skonto' });
    bisherigeZahlungen = [eingang(1176), skonto];
    // Die Liste zeigt nur Offenes; der Skonto kam nach ihrem Laden dazu — im Fenster gelten die Einträge.
    const d = await oeffnen({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 1176 });
    const schalter = await within(d).findByRole('switch', { name: /Rücklastschrift/ });
    // Gleich geblieben: bezahlt mit Skonto, nichts zurückgeholt — kein Satz.
    expect(satz(d)).toBeNull();
    await userEvent.click(schalter);
    expect(satz(d)).toBeInTheDocument();
    bisherigeZahlungen = [eingang(1176), skonto, eingang(-1176, { id: 'r' })];
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlung).toHaveBeenCalledTimes(1));
    expect(createZahlung.mock.calls[0][1]).toMatchObject({ betrag: -1176 });
    await waitFor(() => expect(within(d).getByText('Offen').parentElement).toHaveTextContent(/1\s176,00/));
    expect(satz(d)).toBeInTheDocument();
  });

  it('… samt dem Anteil, der dabei auf Mahnspesen und Zinsen ging', async () => {
    bisherigeZahlungen = [eingang(1000), eingang(13.16, { id: 'm', art: 'Mahnkosten' })];
    const d = await oeffnen({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 1000, mahnkostenBetrag: 13.16, mahnstufe: 2, gemahntAm: '2026-08-18' });
    await userEvent.click(await within(d).findByRole('switch', { name: /Rücklastschrift/ }));
    expect(within(d).getByLabelText(/^Betrag/)).toHaveValue('-1013,16');
    const anteil = within(d).getByLabelText(/^Davon Mahnspesen/);
    expect(anteil).toHaveValue('-13,16');
    // Mit Minus die volle Tastatur: die Ziffern des iPhones haben keines.
    expect(anteil).toHaveAttribute('inputmode', 'text');
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlungAufgeteilt).toHaveBeenCalledTimes(1));
    expect(createZahlungAufgeteilt.mock.calls[0][1]).toMatchObject({ betrag: -1000 });
    expect(createZahlungAufgeteilt.mock.calls[0][2]).toEqual({ mahnkosten: -13.16 });
  });

  it('ohne Eingang über die Bank gibt es nichts zurückzuholen — kein Schalter', async () => {
    bisherigeZahlungen = [eingang(400, { art: 'Bar' })];
    const d = await oeffnen({ paymentStatus: 'Teilbezahlt', bezahltBetrag: 400 });
    expect(await within(d).findByText(/·\sBar/)).toBeInTheDocument();
    expect(within(d).queryByRole('switch', { name: /Rücklastschrift/ })).toBeNull();
  });

  it('Enter im Betrag der Umbuchung trägt nicht die Zahlung darüber ein', async () => {
    bisherigeZahlungen = [eingang(1500)];
    rechnungen = [
      { ...RECHNUNG, paymentStatus: 'Überzahlt', bezahltBetrag: 1500 },
      { ...RECHNUNG, id: 'h', invoiceNumber: 'RE-2026-0078' },
    ];
    createZahlung.mockClear();
    zeige();
    await rechnungOeffnen('RE-2026-0077');
    await userEvent.click(await waitFor(() => handlung({ name: 'Guthaben zurückzahlen …' })));
    const d = await screen.findByRole('dialog', { name: 'Zahlungen — RE-2026-0077' });
    await userEvent.selectOptions(await within(d).findByLabelText('Auf Rechnung'), 'h');
    await userEvent.type(within(d).getByLabelText('Betrag'), '{Enter}');
    expect(createZahlung).not.toHaveBeenCalled();
  });
});

describe('Buchhaltungs-Export: Zeitraum und Dateien (Paket 15, D3-C5/D3-P5)', () => {
  it('die Segmente füllen Von und Bis; eigene Tage wählen keines', async () => {
    zeige();
    const an = () => screen.queryAllByRole('button', { pressed: true }).map((b) => b.textContent)
      .filter((t) => ['Vormonat', 'Dieser Monat', 'Quartal'].includes(t ?? ''));
    const tage = () => [screen.getByLabelText('Von'), screen.getByLabelText('Bis')].map((f) => (f as HTMLInputElement).value);
    await waitFor(() => handlung({ name: 'Zeitraum zusammenstellen' }));
    // Systemzeit 01.09.: der Vormonat ist vorgewählt.
    expect(an()).toEqual(['Vormonat']);
    expect(tage()).toEqual(['2026-08-01', '2026-08-31']);
    await userEvent.click(handlung({ name: 'Quartal' }));
    expect(tage()).toEqual(['2026-07-01', '2026-09-30']);
    await userEvent.click(handlung({ name: 'Dieser Monat' }));
    expect(tage()).toEqual(['2026-09-01', '2026-09-30']);
    fireEvent.change(screen.getByLabelText('Bis'), { target: { value: '2026-09-15' } });
    expect(an()).toEqual([]);
    expect(tage()).toEqual(['2026-09-01', '2026-09-15']);
  });

  it('ein Segment verwirft die Zusammenstellung eines anderen Zeitraums', async () => {
    imZeitraum = [];
    zeige();
    await zusammenstellen();
    await screen.findByLabelText('Summen des Zeitraums');
    await userEvent.click(handlung({ name: 'Vormonat' }));
    expect(screen.queryByLabelText('Summen des Zeitraums')).toBeNull();
  });

  it('drei Kennwerte in fester Reihenfolge, die Datei mit ihrem Namen', async () => {
    imZeitraum = [];
    zeige();
    await zusammenstellen();
    const summen = await screen.findByLabelText('Summen des Zeitraums');
    expect([...summen.querySelectorAll('div')].map((d) => d.textContent)).toEqual(['Rechnungen0', `Netto${euro(0)}`, `Brutto${euro(0)}`]);
    const zeile = handlung({ name: 'Rechnungsausgangsbuch laden' }).closest('li')!;
    expect(zeile).toHaveTextContent(invoiceCsvFilename('2026-09-01', '2026-09-30'));
  });

  // Der Baustein der Dateien kommt erst mit dem Zeitraum (`exportDateien.ts`).
  it('kommt der Baustein der Dateien nicht an, steht die Meldung da — und keine leere Zusammenstellung', async () => {
    imZeitraum = [];
    vi.doMock('@/features/invoices/exportDateien', () => { throw new Error('Failed to fetch dynamically imported module'); });
    try {
      zeige();
      await zusammenstellen();
      expect(await screen.findByText(/Der Zeitraum konnte nicht geladen werden/)).toBeInTheDocument();
      expect(screen.queryByLabelText('Summen des Zeitraums')).toBeNull();
    } finally {
      vi.doUnmock('@/features/invoices/exportDateien');
    }
    await userEvent.click(handlung({ name: 'Zeitraum zusammenstellen' }));
    expect(await screen.findByLabelText('Summen des Zeitraums')).toBeInTheDocument();
  });
});

/*
  EINE MAHNUNG ZURÜCKNEHMEN (Paket 24, G-7) und OFFENE MAHNKOSTEN (G-8).
  Gegenprobe: ohne die Änderung gibt es weder „Zurücknehmen …“ noch den
  Abschnitt, den Filter und die Zeile „Mahnkosten offen“.
*/
describe('Mahnung zurücknehmen (G-7)', () => {
  const inhalt = (stufe: number, kosten = 0) => ({
    titel: 'x', stufe, rechnung: { nummer: 'RE-2026-0077' }, offen: 1200, kosten, zinsen: 0, forderung: kosten, zeilen: [],
  });
  const erste = { id: 'm1', invoiceId: 'r7', stufe: 1, datum: '2026-08-10', frist: '2026-08-17', spesen: 5, inhalt: inhalt(1, 5), angelegtAm: 1 };
  const zweite = { id: 'm2', invoiceId: 'r7', stufe: 2, datum: '2026-08-20', frist: '2026-08-27', spesen: 10, inhalt: inhalt(2, 15), angelegtAm: 2 };
  const zurueck = { ...zweite, zurueckgenommenAm: Date.UTC(2026, 7, 21, 10), zurueckgenommenGrund: 'Zahlung war schon da', zurueckgenommenVonName: 'Bettina Buch' };
  const gemahnt = {
    id: 'r7', companyId: 'perl', invoiceNumber: 'RE-2026-0077', projectNumber: '2026-042', customerName: 'Familie Huber',
    invoiceDate: '2026-07-01', dueDate: '2026-07-15', totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2,
    paymentStatus: 'Offen', mahnstufe: 2, gemahntAm: '2026-08-20', mahnfrist: '2026-08-27', mahnspesen: 10,
  } as unknown as Invoice & { id: string };

  it('nur die jüngste, mit Grund — ohne Grund bleibt der Dialog offen und nichts geschieht', async () => {
    gespeicherteMahnungen.mockImplementation(async () => [erste, zweite]);
    rechnungen = [gemahnt];
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0077');
    const knoepfe = await within(fenster).findAllByRole('button', { name: 'Zurücknehmen …' });
    expect(knoepfe).toHaveLength(1);
    expect(knoepfe[0].closest('li')).toHaveTextContent('Mahnung vom 20.08.2026');
    await userEvent.click(knoepfe[0]);

    const dialog = await screen.findByRole('dialog', { name: 'Mahnung zurücknehmen?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Zurücknehmen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bitte einen Grund angeben');
    expect(zuruecknehmen).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'Zahlung war schon da');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Zurücknehmen' }));
    await waitFor(() => expect(zuruecknehmen).toHaveBeenCalledWith('m2', 'Zahlung war schon da'));
    expect(await screen.findByText('Mahnung zurückgenommen')).toBeInTheDocument();
  });

  it('danach steht das Schreiben als zurückgenommen da und bleibt ladbar — auch ohne Mahnstufe', async () => {
    gespeicherteMahnungen.mockImplementation(async () => [{ ...erste, zurueckgenommenAm: Date.UTC(2026, 7, 21, 10), zurueckgenommenGrund: 'Falsche Rechnung', zurueckgenommenVonName: 'Bettina Buch' }]);
    rechnungen = [{ ...gemahnt, mahnstufe: 0, gemahntAm: undefined, mahnfrist: undefined, mahnspesen: undefined }];
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0077');
    const zeile = await within(fenster).findByRole('button', { name: 'Zahlungserinnerung vom 10.08.2026 als PDF laden' });
    expect(zeile).toHaveTextContent('Zurückgenommen am 21.08.2026 von Bettina Buch: Falsche Rechnung');
    expect(within(fenster).queryByRole('button', { name: 'Zurücknehmen …' })).toBeNull();
    expect(handlung({ name: 'Zahlungserinnerung erzeugen' })).toBeInTheDocument();
  });

  it('per Mail geht die jüngste gültige, nicht die zurückgenommene', async () => {
    gespeicherteMahnungen.mockImplementation(async () => [erste, zurueck]);
    rechnungen = [{ ...gemahnt, mahnstufe: 1, gemahntAm: '2026-08-10', mahnfrist: '2026-08-17' }];
    versandListe.mockClear();
    zeige();
    await rechnungOeffnen('RE-2026-0077');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlungserinnerung per Mail senden …' })));
    await waitFor(() => expect(versandListe).toHaveBeenCalledWith('perl', 'mahnung', 'm1'));
  });

  it('das nächste Schreiben fordert die zurückgenommenen Kosten nicht mit', async () => {
    kunden = [{ id: 'k1', companyId: 'perl', name: 'Familie Huber', kundenart: 'privat' }] as unknown as typeof kunden;
    gespeicherteMahnungen.mockImplementation(async () => [erste, zurueck]);
    rechnungen = [{ ...gemahnt, mahnstufe: 1, gemahntAm: '2026-08-10', mahnfrist: '2026-08-17' }];
    zeige();
    await rechnungOeffnen('RE-2026-0077');
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
    // Nur die 5 € der gültigen Erinnerung kommen aus früheren Schreiben.
    expect(await screen.findByText(/davon € 5,00 aus früheren Schreiben/)).toBeInTheDocument();
  });

  it('nicht nach einem Storno', async () => {
    gespeicherteMahnungen.mockImplementation(async () => [erste, zweite]);
    rechnungen = [{ ...gemahnt, paymentStatus: 'Storniert', cancellationNote: 'x' }];
    zeige('/invoices?ansicht=alle');
    const fenster = await rechnungOeffnen('RE-2026-0077');
    await within(fenster).findByRole('button', { name: /Mahnung vom 20\.08\.2026/ });
    expect(within(fenster).queryByRole('button', { name: 'Zurücknehmen …' })).toBeNull();
  });
});

/*
  RÜCKGABE NACH DER RECHNUNG (Paket 24, G-10 Teil 1).
  Gegenprobe: ohne die Änderung gibt es weder den Abschnitt noch den Vermerk.
*/
describe('Rückgabe nach der Rechnung (G-10)', () => {
  const rechnung = {
    id: 'r9', companyId: 'perl', invoiceNumber: 'RE-2026-0099', projectNumber: '2026-042', customerName: 'Familie Huber',
    invoiceDate: '2026-07-01', dueDate: '2026-07-15', totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2,
    paymentStatus: 'Offen',
  } as unknown as Invoice & { id: string };
  const offen = {
    id: 'o1', rechnungId: 'r9', rechnungNummer: 'RE-2026-0099', kunde: 'Familie Huber', artikel: 'Muffe', einheit: 'Stk',
    menge: 2, netto: 24, am: Date.UTC(2026, 7, 21, 10),
  };
  const geklaert = {
    ...offen, netto: undefined, geklaertAm: Date.UTC(2026, 7, 24, 10), geklaertVonName: 'Bettina Buch', vermerk: 'zurückgezahlt',
  };
  beforeEach(() => {
    rechnungen = [rechnung];
    rueckgabenZu.mockReset().mockResolvedValue([]);
    rueckgabeKlaeren.mockClear();
    rueckgabeOeffnen.mockClear();
  });
  afterEach(() => { rueckgabenZu.mockReset().mockResolvedValue([]); });
  const abschnitt = (fenster: HTMLElement) => within(fenster).findByRole('region', { name: 'Rückgaben nach der Rechnung' });

  it('steht an der Rechnung und lässt sich nur mit Angabe als geklärt vermerken', async () => {
    rueckgabenZu.mockResolvedValue([offen]);
    zeige();
    const teil = await abschnitt(await rechnungOeffnen('RE-2026-0099'));
    expect(rueckgabenZu).toHaveBeenCalledWith('r9');
    expect(teil).toHaveTextContent(/2 Stk Muffe/);
    expect(teil).toHaveTextContent(/zurück am 21\.08\.2026/);
    expect(teil).toHaveTextContent(/24,00 netto/);
    await userEvent.click(within(teil).getByRole('button', { name: 'Als geklärt vermerken …' }));

    const dialog = await screen.findByRole('dialog', { name: 'Rückgabe geklärt?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Als geklärt vermerken' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bitte angeben, wie es geklärt wurde');
    expect(rueckgabeKlaeren).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/^Wie geklärt/), 'zurückgezahlt');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Als geklärt vermerken' }));
    await waitFor(() => expect(rueckgabeKlaeren).toHaveBeenCalledWith('o1', 'zurückgezahlt'));
    expect(await screen.findByText('Rückgabe als geklärt vermerkt')).toBeInTheDocument();
  });

  it('geklärt: mit Tag, Namen und Vermerk — und wieder zu öffnen', async () => {
    rueckgabenZu.mockResolvedValue([geklaert]);
    zeige();
    const teil = await abschnitt(await rechnungOeffnen('RE-2026-0099'));
    expect(teil).toHaveTextContent('Geklärt am 24.08.2026 von Bettina Buch: zurückgezahlt');
    await userEvent.click(within(teil).getByRole('button', { name: 'Wieder öffnen …' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rückgabe wieder öffnen?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Wieder öffnen' }));
    await waitFor(() => expect(rueckgabeOeffnen).toHaveBeenCalledWith('o1'));
  });

  /* Der Supporteinblick sieht dasselbe wie der Betrieb, handelt aber nicht. Gegenprobe: ohne `!einblick` am Aufruf stehen beide Knöpfe da. */
  it('im Supporteinblick: beide Rückgaben sichtbar, aber ohne Knöpfe', async () => {
    rueckgabenZu.mockResolvedValue([offen, { ...geklaert, id: 'o2', artikel: 'Bogen' }]);
    Object.assign(authWert, { einblick: { stufe: 'lesen' } });
    try {
      zeige();
      const teil = await abschnitt(await rechnungOeffnen('RE-2026-0099'));
      expect(teil).toHaveTextContent(/2 Stk Muffe/);
      expect(teil).toHaveTextContent('Geklärt am 24.08.2026 von Bettina Buch: zurückgezahlt');
      expect(within(teil).queryAllByRole('button')).toEqual([]);
    } finally { delete (authWert as { einblick?: unknown }).einblick; }
  });

  it('gleich bleibt: ohne Rückgabe kein Abschnitt, und die Projektleitung wird nicht gefragt', async () => {
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0099');
    await waitFor(() => expect(rueckgabenZu).toHaveBeenCalled());
    expect(within(fenster).queryByRole('region', { name: 'Rückgaben nach der Rechnung' })).toBeNull();
    cleanup();
    rueckgabenZu.mockClear();
    (authWert.user as { role: string }).role = 'Projektleiter';
    try {
      zeige();
      await rechnungOeffnen('RE-2026-0099');
      expect(rueckgabenZu).not.toHaveBeenCalled();
    } finally {
      (authWert.user as { role: string }).role = 'Buchhaltung';
    }
  });
});

/*
  RECHNUNGSKORREKTUR (Paket 24, G-10 Teil 2 mit K-10).
  Gegenprobe: ohne die Änderung gibt es weder den Menüpunkt noch den Abschnitt.
*/
describe('Rechnungskorrektur (G-10)', () => {
  const rechnung = {
    id: 'r9', companyId: 'perl', invoiceNumber: 'RE-2026-0099', projectNumber: '2026-042', customerName: 'Familie Huber',
    invoiceDate: '2026-07-01', dueDate: '2026-07-15', vatRate: 0.2, paymentStatus: 'Offen',
    positions: [
      { art: 'titel', label: 'Bad', qty: 0, unit: '', unitPrice: 0, netto: 0 },
      { label: 'Thermostatventil', qty: 5, unit: 'Stk', unitPrice: 100, netto: 450, rabattProzent: 10 },
      { label: 'Montage', qty: 11, unit: 'Std', unitPrice: 50, netto: 550 },
    ],
    subtotalNetto: 1000, discount: { mode: 'percent', value: 10 }, discountAmount: 100, totalNetto: 900, totalVat: 180, totalBrutto: 1080,
  } as unknown as Invoice & { id: string };
  const beleg = {
    id: 'k1', companyId: 'perl', invoiceId: 'r9', nummer: 'RE-2026-0100', datum: '2026-08-20', grund: 'Zwei Ventile zurück',
    positionen: [{ label: 'Thermostatventil', qty: -2, unit: 'Stk', unitPrice: 81, netto: -162 }],
    vatRate: 0.2, netto: -162, vat: -32.4, brutto: -194.4, erstelltAm: Date.UTC(2026, 7, 20, 10),
  };
  const gemindert = {
    ...rechnung, korrekturNetto: 162, korrekturVat: 32.4, korrekturBrutto: 194.4, korrekturNummern: 'RE-2026-0100', bezahltBetrag: 194.4,
  } as unknown as Invoice & { id: string };
  beforeEach(() => {
    rechnungen = [rechnung];
    korrekturenZu.mockReset().mockResolvedValue([]);
    korrekturAusstellen.mockClear();
    korrekturAufheben.mockClear();
    rueckgabenZu.mockReset().mockResolvedValue([]);
  });
  afterEach(() => { rueckgabenZu.mockReset().mockResolvedValue([]); korrekturenZu.mockReset().mockResolvedValue([]); });

  const oeffnen = async () => {
    zeige();
    await rechnungOeffnen('RE-2026-0099');
    await userEvent.click(await waitFor(() => handlung({ name: 'Rechnungskorrektur ausstellen …' })));
    return screen.findByRole('dialog', { name: 'Rechnungskorrektur zu RE-2026-0099' });
  };
  const setzen = async (feld: HTMLElement, wert: string) => { await userEvent.clear(feld); await userEvent.type(feld, wert); };

  it('eine Position der Rechnung mindern: Preis nach Positions- und Rechnungsrabatt, mit Wirkung vor dem Ausstellen', async () => {
    const dialog = await oeffnen();
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Was wird gemindert/), within(dialog).getByRole('option', { name: /^Thermostatventil/ }));
    // 100 € − 10 % der Position − 10 % der Rechnung.
    expect(within(dialog).getByLabelText(/^Einzelpreis/)).toHaveValue('81,00');
    await setzen(within(dialog).getByLabelText(/^Menge/), '2');
    const wirkung = within(dialog).getByLabelText('Wirkung der Korrektur');
    expect(wirkung).toHaveTextContent(/Minderung€\s194,40davon USt €\s32,40/);
    expect(wirkung).toHaveTextContent(/Danach offen€\s885,60/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ausstellen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bitte einen Grund angeben');
    expect(korrekturAusstellen).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'Zwei Ventile zurück');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ausstellen' }));
    await waitFor(() => expect(korrekturAusstellen).toHaveBeenCalledWith(expect.objectContaining({
      rechnungId: 'r9', grund: 'Zwei Ventile zurück', retouren: [], versuch: expect.any(String),
      positionen: [{ label: 'Thermostatventil', qty: 2, unit: 'Stk', unitPrice: 81 }],
    })));
    expect(await screen.findByText('Rechnungskorrektur RE-2026-0100 ausgestellt')).toBeInTheDocument();
  });

  it('nicht mehr, als verrechnet ist; ein Nachlass braucht seine Bezeichnung', async () => {
    const dialog = await oeffnen();
    await setzen(within(dialog).getByLabelText(/^Einzelpreis/), '900,01');
    expect(await within(dialog).findByText(/Verrechnet sind noch €\s900,00 netto/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ausstellen' })).toBeDisabled();
    await setzen(within(dialog).getByLabelText(/^Einzelpreis/), '50');
    await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'Verzögerung');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ausstellen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bitte angeben, was gemindert wird');
    expect(korrekturAusstellen).not.toHaveBeenCalled();
  });

  it('kam die vorige Eingabe doch an, steht das da statt einer Erfolgsmeldung', async () => {
    korrekturAusstellen.mockResolvedValueOnce({ id: 'k1', nummer: 'RE-2026-0100', grund: 'früher', netto: -30, vat: -6, brutto: -36 });
    const dialog = await oeffnen();
    await userEvent.type(within(dialog).getByLabelText(/^Bezeichnung/), 'Nachlass');
    await setzen(within(dialog).getByLabelText(/^Einzelpreis/), '50');
    await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'Verzögerung');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ausstellen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Die vorige Eingabe ist doch angekommen: RE-2026-0100 über €\s36,00/);
  });

  it('steht an der Rechnung mit Nummer, Grund und Betrag; gemindert ist nicht bezahlt', async () => {
    rechnungen = [gemindert];
    korrekturenZu.mockResolvedValue([beleg]);
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0099');
    const teil = await within(fenster).findByRole('region', { name: 'Rechnungskorrekturen' });
    await waitFor(() => expect(teil).toHaveTextContent(/RE-2026-0100 vom 20\.08\.2026/));
    expect(teil).toHaveTextContent('Zwei Ventile zurück');
    expect(teil).toHaveTextContent(/−€\s194,40/);
    expect(within(teil).getByRole('button', { name: 'RE-2026-0100 als PDF laden' })).toBeInTheDocument();
    expect(within(teil).getByRole('button', { name: 'RE-2026-0100 als E-Rechnung' })).toBeInTheDocument();
    expect(fenster).toHaveTextContent(/Gemindert\s*−€\s194,40/);
    expect(fenster).toHaveTextContent(/€\s885,60/);
    expect(fenster).not.toHaveTextContent(/Bezahlt\s*€\s194,40/);
  });

  it('aufheben: mit Grund und eigenem Beleg; eine aufgehobene lässt sich nicht noch einmal aufheben', async () => {
    rechnungen = [gemindert];
    korrekturenZu.mockResolvedValue([beleg]);
    zeige();
    await userEvent.click(await within(await rechnungOeffnen('RE-2026-0099')).findByRole('button', { name: 'RE-2026-0100 aufheben' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rechnungskorrektur aufheben?' });
    expect(dialog).toHaveTextContent(/steigt damit wieder um €\s194,40/);
    await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'doch eingebaut');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aufheben' }));
    await waitFor(() => expect(korrekturAufheben).toHaveBeenCalledWith(expect.objectContaining({ korrekturId: 'k1', grund: 'doch eingebaut' })));
    cleanup();
    korrekturenZu.mockResolvedValue([beleg, { ...beleg, id: 'k2', nummer: 'RE-2026-0101', datum: '2026-08-21', hebtAuf: 'k1', grund: 'doch eingebaut', netto: 162, vat: 32.4, brutto: 194.4 }]);
    rechnungen = [{ ...gemindert, korrekturNetto: 0, korrekturVat: 0, korrekturBrutto: 0, bezahltBetrag: 0, korrekturNummern: 'RE-2026-0100, RE-2026-0101' }];
    zeige();
    const teil = await within(await rechnungOeffnen('RE-2026-0099')).findByRole('region', { name: 'Rechnungskorrekturen' });
    await waitFor(() => expect(teil).toHaveTextContent('Aufgehoben am 21.08.2026 mit RE-2026-0101'));
    expect(teil).toHaveTextContent('hebt RE-2026-0100 auf');
    expect(within(teil).queryByRole('button', { name: /aufheben$/ })).toBeNull();
  });

  it('eine offene Rückgabe führt mit Menge und Preis in die Korrektur und ist damit geklärt', async () => {
    rueckgabenZu.mockResolvedValue([{
      id: 'o1', rechnungId: 'r9', rechnungNummer: 'RE-2026-0099', kunde: 'Familie Huber', artikel: 'Thermostatventil', einheit: 'Stk',
      // Der Betrag der Rechnungszeile, ohne den Nachlass auf die ganze Rechnung.
      menge: 2, netto: 180, am: Date.UTC(2026, 7, 21, 10),
    }]);
    zeige();
    const teil = await within(await rechnungOeffnen('RE-2026-0099')).findByRole('region', { name: 'Rückgaben nach der Rechnung' });
    await userEvent.click(within(teil).getByRole('button', { name: 'Rechnungskorrektur ausstellen …' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rechnungskorrektur zu RE-2026-0099' });
    expect(within(dialog).getByLabelText(/^Bezeichnung/)).toHaveValue('Rückgabe Thermostatventil');
    expect(within(dialog).getByLabelText(/^Menge/)).toHaveValue('2');
    expect(within(dialog).getByLabelText(/^Einzelpreis/)).toHaveValue('81,00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ausstellen' }));
    await waitFor(() => expect(korrekturAusstellen).toHaveBeenCalledWith(expect.objectContaining({ grund: 'Rückgabe von Material', retouren: ['o1'] })));
  });

  it('stornieren und neu ausstellen erst nach dem Aufheben der Korrektur', async () => {
    rechnungen = [gemindert];
    zeige();
    await rechnungOeffnen('RE-2026-0099');
    await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren' })));
    const dialog = await screen.findByRole('dialog', { name: 'Stornieren nicht möglich' });
    expect(dialog).toHaveTextContent('Sie zuerst an der Rechnung aufheben');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
  });

  it('die Anzahlung, die eine Schlussrechnung abzieht, wird dort korrigiert', async () => {
    rechnungen = [{ ...rechnung, art: 'anzahlung' }, {
      ...rechnung, id: 'r10', invoiceNumber: 'RE-2026-0110', art: 'schluss',
      vorrechnungen: [{ invoiceId: 'r9', invoiceNumber: 'RE-2026-0099', invoiceDate: '2026-07-01', netto: 900, vat: 180, brutto: 1080 }],
    } as unknown as Invoice & { id: string }];
    listInvoicesForProject.mockImplementationOnce(async () => rechnungen as never);
    zeige();
    await rechnungOeffnen('RE-2026-0099');
    await userEvent.click(await waitFor(() => handlung({ name: 'Rechnungskorrektur ausstellen …' })));
    const dialog = await screen.findByRole('dialog', { name: 'Korrektur hier nicht möglich' });
    expect(dialog).toHaveTextContent('gehört deshalb auf eine Korrektur zu RE-2026-0110');
    expect(within(dialog).getByRole('button', { name: 'Ausstellen' })).toBeDisabled();
  });

  it('im Supporteinblick sichtbar, aber ohne Ausstellen und Aufheben', async () => {
    rechnungen = [gemindert];
    korrekturenZu.mockResolvedValue([beleg]);
    Object.assign(authWert, { einblick: { stufe: 'lesen' } });
    try {
      zeige();
      const fenster = await rechnungOeffnen('RE-2026-0099');
      const teil = await within(fenster).findByRole('region', { name: 'Rechnungskorrekturen' });
      await waitFor(() => expect(teil).toHaveTextContent('RE-2026-0100'));
      expect(within(teil).queryByRole('button', { name: /aufheben$/ })).toBeNull();
      expect(screen.queryByText('Rechnungskorrektur ausstellen …')).toBeNull();
    } finally { delete (authWert as { einblick?: unknown }).einblick; }
  });

  it('gleich bleibt: ohne Korrektur kein Abschnitt, keine Zeile „Gemindert“ und keine Abfrage', async () => {
    zeige();
    const fenster = await rechnungOeffnen('RE-2026-0099');
    expect(within(fenster).queryByRole('region', { name: 'Rechnungskorrekturen' })).toBeNull();
    expect(fenster).not.toHaveTextContent('Gemindert');
    expect(korrekturenZu).not.toHaveBeenCalled();
  });
});

describe('Offene Mahnkosten (G-8)', () => {
  beforeEach(kartenAufgeklappt);
  const bezahlt = {
    id: 'r8', companyId: 'perl', invoiceNumber: 'RE-2026-0088', projectNumber: '2026-042', customerName: 'Baumeister Gruber',
    invoiceDate: '2026-07-01', dueDate: '2026-07-15', totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2,
    paymentStatus: 'Bezahlt', bezahltBetrag: 1200, mahnstufe: 2, gemahntAm: '2026-08-20', mahnfrist: '2026-08-27', mahnspesen: 10,
  } as unknown as Invoice & { id: string };
  const mahnung2 = { id: 'm2', invoiceId: 'r8', stufe: 2, datum: '2026-08-20', frist: '2026-08-27', spesen: 10, angelegtAm: Date.UTC(2026, 7, 20),
    inhalt: { titel: 'Mahnung', stufe: 2, rechnung: { nummer: 'RE-2026-0088' }, offen: 1213.16, kosten: 10, zinsen: 3.16, zeilen: [] } };
  const offen = () => offeneMahnkosten.mockImplementation(async () => [{ rechnung: bezahlt, gefordert: 13.16, offen: 13.16 }]);
  beforeEach(() => {
    bisherigeZahlungen = [{ id: 'z1', invoiceId: 'r8', datum: '2026-08-25', betrag: 1200, art: 'Überweisung' }] as typeof bisherigeZahlungen;
    gespeicherteMahnungen.mockImplementation(async () => [mahnung2]);
  });

  it('stehen in einem eigenen Abschnitt, auch wenn die Rechnung nicht geladen ist — Mahnlauf und Kennzahlen zählen sie nicht', async () => {
    const zuMahnen = { ...bezahlt, id: 'o1', invoiceNumber: 'RE-2026-0100', customerName: 'Familie Huber', paymentStatus: 'Offen', bezahltBetrag: 0, mahnstufe: 0, gemahntAm: undefined, mahnfrist: undefined, totalBrutto: 300 } as unknown as Invoice & { id: string };
    offene = [zuMahnen];
    offen();
    zeige();
    const karte = (await screen.findByRole('heading', { name: /^Zu mahnen \(1\)/ })).closest('section')!;
    const kopf = within(karte).getByRole('heading', { name: /Rechnung bezahlt, Mahnkosten offen/ });
    expect(kopf).toBeInTheDocument();
    expect(within(karte).getByText('RE-2026-0088')).toBeInTheDocument();
    expect(karte).toHaveTextContent(/€\s13,16/);
    expect(karte.querySelector('.rechnungen-summe')).toHaveTextContent(/€\s300,00 offen/);
    // „Mahnen“ nur an der offenen, nicht an der bezahlten.
    expect(within(karte).getAllByRole('button', { name: 'Mahnen' })).toHaveLength(1);
  });

  it('„Zahlung eintragen“ schlägt genau die Mahnkosten vor und verbucht sie als solche', async () => {
    offen();
    createZahlungAufgeteilt.mockClear();
    zeige();
    await screen.findByRole('heading', { name: /Rechnung bezahlt, Mahnkosten offen/ });
    await userEvent.click(screen.getByRole('button', { name: 'Zahlung eintragen' }));
    const d = await screen.findByRole('dialog', { name: /Zahlungen — RE-2026-0088/ });
    expect(within(d).getByLabelText(/^Betrag/)).toHaveValue('13,16');
    expect(await within(d).findByLabelText(/^Davon Mahnspesen und Zinsen/)).toHaveValue('13,16');
    await userEvent.click(within(d).getByRole('button', { name: 'Zahlung eintragen' }));
    await waitFor(() => expect(createZahlungAufgeteilt).toHaveBeenCalled());
    expect(createZahlungAufgeteilt.mock.calls[0].slice(1)).toEqual([expect.objectContaining({ invoiceId: 'r8', betrag: 0 }), { mahnkosten: 13.16 }]);
  });

  it('„Verzichten“ verlangt einen Grund und bucht nichts', async () => {
    offen();
    createZahlung.mockClear();
    zeige();
    await screen.findByRole('heading', { name: /Rechnung bezahlt, Mahnkosten offen/ });
    await userEvent.click(screen.getByRole('button', { name: 'Verzichten …' }));
    const d = await screen.findByRole('dialog', { name: 'Auf Mahnkosten verzichten?' });
    await userEvent.type(within(d).getByLabelText(/^Grund/), 'Stammkunde');
    await userEvent.click(within(d).getByRole('button', { name: 'Verzichten' }));
    await waitFor(() => expect(verzichten).toHaveBeenCalledWith('r8', 'Stammkunde'));
    expect(createZahlung).not.toHaveBeenCalled();
  });

  it('der Filter „Mahnkosten offen“ zeigt genau sie, über alle Rechnungen', async () => {
    rechnungen = [{ ...bezahlt, id: 'r9', invoiceNumber: 'RE-2026-0089', mahnstufe: 0 } as Invoice & { id: string }];
    offen();
    zeige('/invoices?ansicht=alle');
    await screen.findByText(/RE-2026-0089/);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Rechnungen nach Status filtern' }), 'Mahnkosten offen');
    await waitFor(() => expect(screen.queryByText(/RE-2026-0089/)).toBeNull());
    expect(await screen.findByText(/Mahnkosten offen:/)).toHaveTextContent(/€\s13,16/);
  });

  it('das Fenster nennt sie — nach dem Verzicht den Grund, und er lässt sich aufheben', async () => {
    rechnungen = [bezahlt];
    zeige('/invoices?ansicht=alle');
    let fenster = await rechnungOeffnen('RE-2026-0088');
    expect(await within(fenster).findByText('Mahnkosten offen')).toBeInTheDocument();
    expect(handlung({ name: 'Auf Mahnkosten verzichten …' })).toBeInTheDocument();
    cleanup();

    rechnungen = [{ ...bezahlt, mahnkostenVerzichtAm: Date.UTC(2026, 7, 28, 10), mahnkostenVerzichtGrund: 'Stammkunde' }];
    zeige('/invoices?ansicht=alle');
    fenster = await rechnungOeffnen('RE-2026-0088');
    expect(await within(fenster).findByText('am 28.08.2026: Stammkunde')).toBeInTheDocument();
    expect(within(fenster).queryByText('Mahnkosten offen')).toBeNull();
    await userEvent.click(await waitFor(() => handlung({ name: 'Verzicht auf Mahnkosten aufheben …' })));
    const d = await screen.findByRole('dialog', { name: 'Verzicht aufheben?' });
    await userEvent.click(within(d).getByRole('button', { name: 'Verzicht aufheben' }));
    await waitFor(() => expect(verzichtAufheben).toHaveBeenCalledWith('r8'));
  });

  it('lassen sie sich nicht laden, sagt es eine Zeile', async () => {
    offeneMahnkosten.mockImplementation(async () => { throw new Error('weg'); });
    zeige();
    expect(await screen.findByText('Offene Mahnkosten konnten nicht geladen werden.')).toBeInTheDocument();
  });

  it('gleich bleibt: ohne offene Mahnkosten keine Karte und kein Abschnitt', async () => {
    rechnungen = [{ ...bezahlt, mahnkostenBetrag: 13.16 }];
    zeige('/invoices?ansicht=alle');
    await screen.findByText(/RE-2026-0088/);
    expect(screen.queryByText(/^Zu mahnen/)).toBeNull();
    expect(screen.queryByText(/Mahnkosten offen:/)).toBeNull();
  });
});

/* Grenze 29: eine ältere Schlussrechnung mit Rest null steht „Offen“ und ließ sich nicht schließen. */
describe('Zahlstand neu rechnen (Grenze 29)', () => {
  const schluss = {
    id: 'r9', invoiceNumber: 'RE-2026-0090', projectNumber: '2026-042', customerName: 'Familie Huber', art: 'schluss',
    invoiceDate: '2026-07-01', dueDate: '2099-01-01', totalNetto: 0, totalVat: 0, totalBrutto: 0, vatRate: 0.2,
    gesamtNetto: 1000, gesamtVat: 200, gesamtBrutto: 1200, paymentStatus: 'Offen', bezahltBetrag: 0,
  } as Invoice & { id: string };

  it('steht nur an der offenen Rechnung ohne Rest und rechnet genau diese nach', async () => {
    rechnungen = [schluss];
    zeige('/invoices?ansicht=alle');
    await rechnungOeffnen('RE-2026-0090');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlstand neu rechnen' })));
    expect(await screen.findByText('Rechnung RE-2026-0090: Zahlstand „Bezahlt“')).toBeInTheDocument();
    expect(zahlstandNeu).toHaveBeenCalledWith('r9');
  });

  it.each([
    ['mit offenem Rest', { totalNetto: 100, totalVat: 20, totalBrutto: 120 }],
    ['schon bezahlt', { paymentStatus: 'Bezahlt' }],
    ['storniert', { paymentStatus: 'Storniert' }],
  ])('bleibt gleich: %s gibt es den Handgriff nicht', async (_fall, mehr) => {
    rechnungen = [{ ...schluss, ...mehr } as Invoice & { id: string }];
    zeige('/invoices?ansicht=alle');
    await rechnungOeffnen('RE-2026-0090');
    await waitFor(() => handlung({ name: /PDF/ }));
    expect(screen.queryByRole('menuitem', { name: 'Zahlstand neu rechnen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zahlstand neu rechnen' })).toBeNull();
  });
});

/*
  WAS DIE KANZLEI SCHON HAT (Paket 24, G-9) und DIE ANZAHLUNG, DIE MIT DER
  ZAHLUNG BUCHT (K-1 c). Gegenprobe: ohne die Änderung gibt es weder Vermerk
  noch Nachträge, und die Gegenbuchung steht im zweiten Zeitraum noch einmal.
*/
describe('Export: Übergabe an die Kanzlei (G-9)', () => {
  const re = (id: string, teil: Partial<Invoice> = {}) => ({
    id, companyId: 'perl', invoiceNumber: `RE-2026-${id}`, projectNumber: '2026-042', customerName: 'Familie Huber',
    invoiceDate: '2026-08-10', dueDate: '2026-08-24', totalNetto: 1000, totalVat: 200, totalBrutto: 1200, vatRate: 0.2,
    paymentStatus: 'Offen', ...teil,
  }) as unknown as Invoice & { id: string };
  const storniert = (teil: Partial<Invoice> = {}) =>
    re('0901', { paymentStatus: 'Storniert', cancelledAt: Date.UTC(2026, 7, 20, 9), ...teil });
  const vermerk = (teil: Record<string, unknown> = {}) => ({
    id: 'u1', companyId: 'perl', art: 'ausgangsbuch', von: '2026-08-01', bis: '2026-08-31', stornoOhneBeleg: [],
    uebergebenAm: Date.UTC(2026, 8, 1, 6), uebergebenVonName: 'Bettina Buch', ...teil,
  });
  const vormonat = async () => {
    zeige();
    await userEvent.click(await waitFor(() => handlung({ name: 'Vormonat' })));
    await userEvent.click(handlung({ name: 'Zeitraum zusammenstellen' }));
    await screen.findByLabelText('Summen des Zeitraums');
  };
  const KONTEN = [
    { zweck: 'debitoren', konto: '2000' }, { zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
  ];
  beforeEach(() => { exportUebergeben.mockClear(); uebergabeZurueck.mockClear(); listInvoicesByIds.mockClear(); });

  it('vermerkt die gewählten Dateien mit dem, was darin stand', async () => {
    konten = KONTEN;
    imZeitraum = [re('0900'), storniert()];
    await vormonat();
    await userEvent.click(handlung({ name: 'Als übergeben vermerken …' }));
    const dialog = await screen.findByRole('dialog', { name: 'Als übergeben vermerken?' });
    // Nichts geladen, also nichts vorgewählt — und ohne Wahl kein Vermerk.
    expect(within(dialog).getByRole('button', { name: 'Vermerken' })).toBeDisabled();
    await userEvent.click(within(dialog).getByLabelText('Rechnungsausgangsbuch'));
    exportStand = { uebergaben: [vermerk()], nachtraege: [] };
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vermerken' }));
    await waitFor(() => expect(exportUebergeben).toHaveBeenCalledWith(expect.objectContaining({
      dateien: { ausgangsbuch: ['0901'] }, von: '2026-08-01', bis: '2026-08-31',
    })));
    // Danach steht es an der Datei und in der Liste.
    expect(await screen.findByText('Schon übergeben am 01.09.2026 (01.08.2026 bis 31.08.2026).')).toBeInTheDocument();
    expect(screen.getByText('01.08.2026 bis 31.08.2026, übergeben am 01.09.2026 von Bettina Buch')).toBeInTheDocument();
  });

  it('ein laufender Zeitraum lässt sich nicht vermerken', async () => {
    imZeitraum = [re('0900', { invoiceDate: '2026-09-01' })];
    zeige();
    await zusammenstellen();
    expect(await waitFor(() => handlung({ name: 'Als übergeben vermerken …' }))).toBeDisabled();
    expect(screen.getByText('Der Zeitraum läuft noch.')).toBeInTheDocument();
  });

  it('nimmt einen Vermerk zurück — nur mit Grund', async () => {
    imZeitraum = [re('0900')];
    exportStand = { uebergaben: [vermerk()], nachtraege: [] };
    await vormonat();
    await userEvent.click(handlung({ name: /^Vermerk Rechnungsausgangsbuch vom 01\.09\.2026 zurücknehmen/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Vermerk zurücknehmen?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Zurücknehmen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bitte einen Grund angeben');
    expect(uebergabeZurueck).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'Falscher Monat');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Zurücknehmen' }));
    await waitFor(() => expect(uebergabeZurueck).toHaveBeenCalledWith('u1', 'Falscher Monat'));
  });

  it('eine schon übergebene Gegenbuchung wird genannt, nicht noch einmal gebucht', async () => {
    imZeitraum = [storniert({ invoiceDate: '2026-07-10', cancelledAt: Date.UTC(2026, 6, 30, 9), stornoNummer: 'RE-2026-0950', stornoAm: Date.UTC(2026, 7, 5, 9) })];
    exportStand = { uebergaben: [vermerk({ von: '2026-07-01', bis: '2026-07-31', stornoOhneBeleg: ['0901'] })], nachtraege: [] };
    await vormonat();
    expect(screen.getByText(/Storno schon übergeben:/).closest('p')).toHaveTextContent('RE-2026-0950 zu RE-2026-0901');
    expect(handlung({ name: 'Rechnungsausgangsbuch laden' })).toBeDisabled();
  });

  it('zeigt Nachträge mit der Nummer ihrer Rechnung', async () => {
    imZeitraum = [];
    exportStand = {
      uebergaben: [vermerk({ art: 'zahlungen', von: '2026-07-01', bis: '2026-07-31', uebergebenAm: Date.UTC(2026, 7, 3) })],
      nachtraege: [{
        id: 'n1', companyId: 'perl', invoiceId: '0900', vorgang: 'geloescht', alt: { datum: '2026-07-12', betrag: 300, art: 'Überweisung' },
        neu: null, grund: 'Doppelt erfasst', erfasstAm: Date.UTC(2026, 7, 20),
      }],
    };
    listInvoicesByIds.mockResolvedValue([re('0900')]);
    await vormonat();
    expect(await screen.findByText('RE-2026-0900: Zahlung gelöscht')).toBeInTheDocument();
    expect(screen.getByText(/300,00.*vom 12\.07\.2026, Überweisung — Grund: Doppelt erfasst/)).toBeInTheDocument();
    expect(handlung({ name: 'Nachträge laden' })).toBeEnabled();
  });

  it('lässt sich nicht laden, was übergeben ist, gibt es keinen Export', async () => {
    exportStandLaden.mockRejectedValueOnce(new Error('offline'));
    imZeitraum = [re('0900')];
    zeige();
    await zusammenstellen();
    expect(await screen.findByText(/Der Zeitraum konnte nicht geladen werden/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Summen des Zeitraums')).toBeNull();
  });

  it('nennt Anzahlungsrechnungen ab 2027, die nichts buchen, und den Weg der Kanzlei (K-1 c)', async () => {
    konten = KONTEN;
    imZeitraum = [re('0900', { art: 'anzahlung', invoiceDate: '2027-01-10' })];
    zeige();
    await waitFor(() => handlung({ name: 'Zeitraum zusammenstellen' }));
    fireEvent.change(screen.getByLabelText('Bis'), { target: { value: '2027-01-31' } });
    fireEvent.change(screen.getByLabelText('Von'), { target: { value: '2027-01-01' } });
    await userEvent.click(handlung({ name: 'Zeitraum zusammenstellen' }));
    const satz = (await screen.findByText(/Anzahlungsrechnung ohne Buchung:/)).closest('p')!;
    expect(satz).toHaveTextContent('RE-2026-0900');
    await userEvent.click(within(satz.closest<HTMLElement>('.hinweiszeile')!).getByRole('button', { name: /Anzeigen/ }));
    expect(satz.closest('.hinweiszeile')).toHaveTextContent(/auf „erhaltene Anzahlungen“ — die Rechnungsnummer steht im Verwendungszweck/);
    expect(handlung({ name: /Buchungsstapel für BMD/ })).toBeDisabled();
    expect(handlung({ name: 'Rechnungsausgangsbuch laden' })).toBeEnabled();
  });
});

/*
  RECHNUNGSEMPFÄNGER UND ZUSTELLUNG (E-B9, 26.12.2026). Der Mieter bestellt,
  der Vermieter zahlt, die Hausverwaltung bekommt die Post. Gegenprobe: vorher
  ging jede Rechnung an den Kunden der Baustelle — Empfänger, UID, Nachlass,
  „p. A.“ und der gesperrte Abzug fehlten.
*/
describe('Rechnungsempfänger und Zustellung (E-B9)', () => {
  const MIETER = { id: 'k1', name: 'Familie Huber', address: 'Bergweg 3, 2700 Wiener Neustadt' };
  const VERMIETER = {
    id: 'v', name: 'Vermieter GmbH', address: 'Ring 1, 1010 Wien', vatId: 'ATU55556666', zahlungszielTage: 30,
    nachlassProzent: 10, nachlassBezeichnung: 'Rahmenvertrag', zustellungAn: 'hv',
  };
  const HV = { id: 'hv', name: 'Muster Hausverwaltung', address: 'Platz 2, 8010 Graz' };
  const an = () => screen.findByRole('group', { name: 'Rechnung geht an' });
  const zustellen = () => screen.findByRole('group', { name: 'Zustellen an (p. A.)' });

  beforeEach(() => {
    kunden = [MIETER, VERMIETER, HV];
    PROJEKT.customerId = 'k1';
  });

  it('nimmt Empfänger, Konditionen, UID und Zustellung aus Baustelle und Kundenstamm', async () => {
    PROJEKT.rechnungAn = 'v';
    const knopf = await bisZurVorschau();
    expect(await an()).toHaveTextContent('Vermieter GmbH');
    expect(await an()).toHaveTextContent('Leistung für Familie Huber');
    await waitFor(async () => expect(await zustellen()).toHaveTextContent('Muster Hausverwaltung'));
    expect(screen.getByLabelText(/UID-Nummer des Kunden/)).toHaveValue('ATU55556666');
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);

    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({
      customerId: 'v', customerName: 'Vermieter GmbH', address: 'Ring 1, 1010 Wien', customerVatId: 'ATU55556666',
      leistungsort: 'Bergweg 3, 2700 Wiener Neustadt',
      zustellungCustomerId: 'hv', zustellungName: 'Muster Hausverwaltung', zustellungAnschrift: 'Platz 2, 8010 Graz',
      // 520 € abzüglich 10 % Rahmenvertrag des Vermieters.
      totalNetto: 468, zahlungszielTage: 30,
    });
    // Dasselbe steht auf dem Beleg.
    expect(pdfAusgabe.mock.calls[0][0]).toMatchObject({ zustellung: { name: 'Muster Hausverwaltung', anschrift: 'Platz 2, 8010 Graz' } });
  });

  it('bleibt gleich: ohne Abweichung geht sie an den Kunden der Baustelle, ohne Zustellung', async () => {
    const knopf = await bisZurVorschau();
    expect(await an()).toHaveTextContent('Familie Huber');
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    const inv = lege.mock.calls[0][0] as Invoice;
    expect(inv).toMatchObject({ customerId: 'k1', customerName: 'Familie Huber', totalNetto: 520 });
    expect(inv.zustellungName).toBeUndefined();
  });

  it('lässt sich für diese eine Rechnung ändern und zurücknehmen — UID, Nachlass und Zustellung ziehen mit', async () => {
    const nutzer = userEvent.setup();
    const knopf = await bisZurVorschau();
    await nutzer.click(await screen.findByRole('button', { name: 'Rechnung geht an: ändern' }));
    await kundeWaehlen(nutzer, 'Vermieter GmbH', 'Rechnung geht an');
    await waitFor(() => expect(screen.getByLabelText(/UID-Nummer des Kunden/)).toHaveValue('ATU55556666'));
    await waitFor(async () => expect(await zustellen()).toHaveTextContent('Muster Hausverwaltung'));

    await nutzer.click(await screen.findByRole('button', { name: 'Rechnung geht an: An den Kunden' }));
    expect(screen.getByLabelText(/UID-Nummer des Kunden/)).toHaveValue('');
    expect(await zustellen()).toHaveTextContent('an die Anschrift des Empfängers');
    await waitFor(() => expect(knopf).toBeEnabled());
    await nutzer.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ customerId: 'k1', customerName: 'Familie Huber', totalNetto: 520 });
  });

  it('die Zustellung lässt sich für diese Rechnung weglassen', async () => {
    PROJEKT.rechnungAn = 'v';
    const knopf = await bisZurVorschau();
    await userEvent.click(await screen.findByRole('button', { name: 'Zustellen an (p. A.): An den Empfänger' }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect((lege.mock.calls[0][0] as Invoice).zustellungName).toBeUndefined();
  });

  it('eine unvollständige Zustellanschrift sperrt — mit dem Weg in deren Akte', async () => {
    PROJEKT.rechnungAn = 'v';
    kunden = [MIETER, VERMIETER, { ...HV, plz: '', ort: '' }];
    const knopf = await bisZurVorschau();
    expect(await screen.findByText(/Zustellanschrift von Muster Hausverwaltung ist unvollständig/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zur Kundenakte' })).toHaveAttribute('href', '/customers/hv');
    expect(knopf).toBeDisabled();
  });

  it('eine Anzahlung an den Mieter lässt sich beim Vermieter nicht abziehen — das sperrt und sagt, warum', async () => {
    PROJEKT.rechnungAn = 'v';
    derBaustelle = [{
      id: 'a1', invoiceNumber: 'RE-2026-1001', projectNumber: '2026-042', customerId: 'k1', customerName: 'Familie Huber',
      invoiceDate: '2026-05-02', art: 'anzahlung', totalNetto: 200, totalVat: 40, totalBrutto: 240, vatRate: 0.2, paymentStatus: 'Bezahlt',
    } as unknown as Invoice & { id: string }];
    authWert.company.rechnungsarten = true;
    const knopf = await bisZurVorschau('schluss');
    expect(await screen.findByText(/an einen anderen Empfänger ausgestellt: RE-2026-1001 \(Familie Huber\)/)).toBeInTheDocument();
    expect(knopf).toBeDisabled();
    // Gegenprobe: an denselben Empfänger geht der Abzug.
    await userEvent.click(await screen.findByRole('button', { name: 'Rechnung geht an: An den Kunden' }));
    expect(await screen.findByRole('checkbox', { name: /RE-2026-1001/ })).toBeChecked();
    await waitFor(() => expect(knopf).toBeEnabled());
  });

  it('die Mahnung geht über die Stelle, die heute die Post bekommt', async () => {
    kunden = [MIETER, VERMIETER, HV, { id: 'alt', name: 'Alte Verwaltung', address: 'Gasse 9, 4020 Linz' }];
    rechnungen = [{
      id: 'r1', invoiceNumber: 'RE-2026-0009', projectNumber: '2026-042', customerId: 'v', customerName: 'Vermieter GmbH',
      invoiceDate: '2026-08-01', dueDate: '2026-08-15', address: 'Ring 1, 1010 Wien', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
      vatRate: 0.2, paymentStatus: 'Offen', zustellungCustomerId: 'alt', zustellungName: 'Alte Verwaltung', zustellungAnschrift: 'Gasse 9, 4020 Linz',
    } as unknown as Invoice & { id: string }];
    zeige();
    await screen.findAllByText(/RE-2026-0009/);
    await rechnungOeffnen('RE-2026-0009');
    await userEvent.click(await waitFor(() => handlung({ name: /erzeugen/ })));
    expect(await screen.findByText(/geht p\. A\. Muster Hausverwaltung/)).toBeInTheDocument();
    await userEvent.click(await waitFor(() => handlung({ name: 'Mahnung erzeugen' })));
    await waitFor(() => expect(mahnungPdf).toHaveBeenCalled());
    expect((mahnungPdf.mock.calls[0] as unknown[])[0]).toMatchObject({ zustellung: { name: 'Muster Hausverwaltung', anschrift: 'Platz 2, 8010 Graz' } });
  });

  // Fund der Gegenlesung: der Vertrag mit der Verwaltung ist zu Ende, gemahnt wurde trotzdem über sie.
  it('steht beim Kunden keine Zustellung mehr, geht die Mahnung an ihn selbst', async () => {
    kunden = [MIETER, { ...VERMIETER, zustellungAn: undefined }, HV];
    rechnungen = [{
      id: 'r1', invoiceNumber: 'RE-2026-0009', projectNumber: '2026-042', customerId: 'v', customerName: 'Vermieter GmbH',
      invoiceDate: '2026-08-01', dueDate: '2026-08-15', address: 'Ring 1, 1010 Wien', totalNetto: 1000, totalVat: 200, totalBrutto: 1200,
      vatRate: 0.2, paymentStatus: 'Offen', zustellungCustomerId: 'hv', zustellungName: 'Muster Hausverwaltung', zustellungAnschrift: 'Platz 2, 8010 Graz',
    } as unknown as Invoice & { id: string }];
    zeige();
    await screen.findAllByText(/RE-2026-0009/);
    await rechnungOeffnen('RE-2026-0009');
    await userEvent.click(await waitFor(() => handlung({ name: 'Zahlungserinnerung erzeugen' })));
    const knopf = await waitFor(() => handlung({ name: 'Mahnung erzeugen' }));
    expect(screen.queryByText(/geht p\. A\./)).toBeNull();
    mahnungPdf.mockClear();
    await userEvent.click(knopf);
    await waitFor(() => expect(mahnungPdf).toHaveBeenCalled());
    expect((mahnungPdf.mock.calls[0] as unknown[])[0]).toMatchObject({ zustellung: null });
  });

  // Fund der Gegenlesung: Ziel und Nachlass des falschen Empfängers blieben auf der Ersatzrechnung stehen.
  it('beim Ersetzen mit anderem Empfänger ziehen Zahlungsziel und Nachlass mit', async () => {
    const nutzer = userEvent.setup();
    kunden = [{ ...MIETER, nachlassProzent: 5, nachlassBezeichnung: 'Stammkunde' }, VERMIETER, HV];
    rechnungen = [{
      id: 'alt1', companyId: 'perl', invoiceNumber: 'RE-2026-0040', projectNumber: '2026-042', customerId: 'k1', customerName: 'Familie Huber',
      address: 'Bergweg 3, 2700 Wiener Neustadt', invoiceDate: '2026-08-20', dueDate: '2026-09-03', leistungVon: '2026-08-18', leistungBis: '2026-08-20',
      positions: [{ label: 'Facharbeiterstunden', qty: 10, unit: 'h', unitPrice: 100, netto: 1000 }],
      subtotalNetto: 1000, discount: { mode: 'percent', value: 5, label: 'Stammkunde' }, discountAmount: 50,
      totalNetto: 950, totalVat: 190, totalBrutto: 1140, vatRate: 0.2, paymentStatus: 'Offen', linkedEntries: [],
    } as unknown as Invoice & { id: string }];
    zeige();
    await screen.findAllByText(/RE-2026-0040/);
    await rechnungOeffnen('RE-2026-0040');
    await nutzer.click(await waitFor(() => handlung({ name: 'Stornieren und neu ausstellen …' })));
    const dialog = await screen.findByRole('dialog', { name: /Stornieren und neu ausstellen/ });
    await nutzer.type(within(dialog).getByLabelText(/Grund/), 'Falscher Empfänger');
    await nutzer.click(handlung({ name: 'Neue Rechnung vorbereiten' }, dialog));
    await screen.findByText('Ersetzt RE-2026-0040.');
    await nutzer.click(await screen.findByRole('button', { name: 'Rechnung geht an: ändern' }));
    await kundeWaehlen(nutzer, 'Vermieter GmbH', 'Rechnung geht an');
    await waitFor(async () => expect(await zustellen()).toHaveTextContent('Muster Hausverwaltung'));
    ersetze.mockClear();
    const knopf = handlung({ name: /Rechnung erstellen/ });
    await waitFor(() => expect(knopf).toBeEnabled());
    await nutzer.click(knopf);
    await waitFor(() => expect(ersetze).toHaveBeenCalledOnce());
    expect((ersetze.mock.calls[0] as unknown[])[2]).toMatchObject({
      customerId: 'v', zahlungszielTage: 30, discount: { value: 10, label: 'Rahmenvertrag' }, totalNetto: 900, zustellungCustomerId: 'hv',
    });
  });

  it('eine Baustelle ohne verknüpften Kunden nennt den Weg, statt am Server zu scheitern', async () => {
    PROJEKT.rechnungAn = 'v';
    PROJEKT.customerId = undefined;
    const knopf = await bisZurVorschau();
    await waitFor(() => expect(knopf).toBeEnabled());
    // Über den Namen gefunden: seine Kennung geht mit.
    await userEvent.click(await screen.findByRole('button', { name: 'Rechnung geht an: An den Kunden' }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalled());
    expect(lege.mock.calls[0][0]).toMatchObject({ customerId: 'k1', customerName: 'Familie Huber' });
  });

  it('… und sperrt, wo es ihn im Stamm nicht gibt', async () => {
    PROJEKT.rechnungAn = 'v';
    PROJEKT.customerId = undefined;
    kunden = [VERMIETER, HV];
    const knopf = await bisZurVorschau();
    await userEvent.click(await screen.findByRole('button', { name: 'Rechnung geht an: An den Kunden' }));
    expect(await screen.findByText(/Diese Baustelle ist mit keinem Kunden verknüpft/)).toBeInTheDocument();
    expect(knopf).toBeDisabled();
  });

  describe('mit einer Liegenschaft', () => {
    beforeEach(() => {
      PROJEKT.liegenschaftId = 'l1';
      (authWert.company as { modules?: Record<string, boolean> }).modules = { 'kunden.liegenschaften': true };
      beteiligte = [{ id: 'b1', liegenschaftId: 'l1', rolle: 'rechnungsempfaenger', customerId: 'v' }];
    });
    afterEach(() => { delete (authWert.company as { modules?: Record<string, boolean> }).modules; });

    it('schlägt ihren Rechnungsempfänger vor — übernommen wird er erst auf den Klick', async () => {
      const knopf = await bisZurVorschau();
      expect(await screen.findByText(/An der Liegenschaft steht Vermieter GmbH als Rechnungsempfänger/)).toBeInTheDocument();
      expect(await an()).toHaveTextContent('Familie Huber');
      await userEvent.click(screen.getByRole('button', { name: 'Rechnung an Vermieter GmbH' }));
      expect(await an()).toHaveTextContent('Vermieter GmbH');
      expect(screen.queryByText(/An der Liegenschaft steht/)).toBeNull();
      await waitFor(() => expect(knopf).toBeEnabled());
      await userEvent.click(knopf);
      await waitFor(() => expect(lege).toHaveBeenCalled());
      expect(lege.mock.calls[0][0]).toMatchObject({ customerId: 'v' });
    });

    it('bleibt gleich: ist er schon der Kunde, steht nichts da', async () => {
      beteiligte = [{ id: 'b1', liegenschaftId: 'l1', rolle: 'rechnungsempfaenger', customerId: 'k1' }];
      await bisZurVorschau();
      expect(screen.queryByText(/An der Liegenschaft steht/)).toBeNull();
    });
  });
});

/*
  SAMMELRECHNUNG (E-F5, 26.12.2026): mehrere Baustellen desselben Empfängers
  auf einer Rechnung. Gegenprobe: vorher gab es weder die Auswahl noch Blöcke
  je Baustelle; `baustellen` ging an keine Rechnung. Was gleich bleiben muss —
  jede Rechnung über EINE Baustelle —, prüfen die Fälle darüber unverändert.
*/
describe('Sammelrechnung über mehrere Baustellen (E-F5)', () => {
  const ZWEITE = { ...PROJEKT, id: 'p2', projectNumber: '2026-043', customerId: 'k2', customerName: 'Familie Gruber', bezeichnung: 'Top 7', address: 'Bergweg 5, 2700 Wiener Neustadt', rechnungAn: 'hv' };
  const zurWahl = (mehr: Record<string, unknown> = {}) => ({
    id: 'p2', projectNumber: '2026-043', customerName: 'Familie Gruber', bezeichnung: 'Top 7', address: 'Bergweg 5', offen: true,
    scheine: 0, stunden: 1, material: 0, wartungen: 0, pauschale: false, zuletzt: '2026-08-25', ...mehr,
  });
  let zweite: typeof ZWEITE;
  let wieBisher: () => Promise<Project[]>;

  beforeEach(async () => {
    zweite = { ...ZWEITE };
    const projekte = await import('@/lib/db/projects');
    wieBisher = vi.mocked(projekte.listActiveProjects).getMockImplementation() as () => Promise<Project[]>;
    vi.mocked(projekte.listActiveProjects).mockImplementation(async () => [PROJEKT, zweite] as never);
    PROJEKT.customerId = 'k1';
    PROJEKT.rechnungAn = 'hv';
    kunden = [
      { id: 'k1', name: 'Familie Huber', address: 'Bergweg 3, 2700 Wiener Neustadt' },
      { id: 'hv', name: 'Muster Hausverwaltung', address: 'Platz 2, 8010 Graz', vatId: 'ATU55556666' },
    ];
    zeiten = [ZEIT, { ...ZEIT, id: 'z2', projectNumber: '2026-043', date: '2026-08-25', endTime: '12:00' }];
    sammelAuswahl.mockReset().mockResolvedValue([zurWahl()]);
  });
  afterEach(async () => {
    vi.mocked((await import('@/lib/db/projects')).listActiveProjects).mockImplementation(wieBisher as never);
  });

  async function auswahlOeffnen() {
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(await screen.findByRole('button', { name: 'Weitere Baustellen auf dieselbe Rechnung' }));
    return screen.findByRole('dialog', { name: 'Weitere Baustellen' });
  }
  async function sammelVorschau() {
    const dialog = await auswahlOeffnen();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /2026-043/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Übernehmen (1)' }));
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    await screen.findByLabelText('Baustelle 2026-043: Bezeichnung');
    return handlung({ name: /Rechnung erstellen/ });
  }
  const angelegt = () => lege.mock.calls[0][0] as Invoice;

  it('stellt beide zusammen und legt EINE Rechnung an — je Baustelle Zeitraum, Netto und Belege', async () => {
    const knopf = await sammelVorschau();
    expect(sammelAuswahl).toHaveBeenCalledWith('hv', undefined);
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());

    const inv = angelegt();
    expect(inv).toMatchObject({
      projectNumber: '2026-042', customerId: 'hv', art: 'einzel', totalNetto: 780, totalVat: 156, totalBrutto: 936,
      leistungVon: '2026-08-20', leistungBis: '2026-08-25', linkedEntries: ['z1', 'z2'],
      baustellen: [
        { projectNumber: '2026-042', netto: 520, nachlass: 0, leistungVon: '2026-08-20', leistungBis: '2026-08-20', nachAufwand: true, belege: { time_entry: ['z1'] } },
        { projectNumber: '2026-043', netto: 260, nachlass: 0, leistungVon: '2026-08-25', leistungBis: '2026-08-25', nachAufwand: true, belege: { time_entry: ['z2'] } },
      ],
    });
    // Je Baustelle ihre Zeile, dann ihre Positionen; der Kunde steht dabei, weil die Verwaltung die Rechnung bekommt.
    expect(inv.positions!.map((p) => p.art ?? 'position')).toEqual(['baustelle', 'position', 'baustelle', 'position']);
    expect(inv.positions![2].label).toBe('Baustelle 2026-043 · Familie Gruber · Top 7 · Bergweg 5, 2700 Wiener Neustadt');
    // Der Ort steht bei jeder Baustelle — einer für alle wäre falsch.
    expect(inv.leistungsort).toBeUndefined();
    await waitFor(() => expect(pdfAusgabe).toHaveBeenCalled());
    expect((pdfAusgabe.mock.calls[0][0] as { baustellen: unknown[] }).baustellen).toHaveLength(2);
  });

  it('eine Baustelle allein bleibt die Rechnung, die sie war: ohne `baustellen`, ohne Baustellenzeile', async () => {
    const knopf = await bisZurVorschau();
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect('baustellen' in angelegt()).toBe(false);
    expect(angelegt().positions!.every((p) => p.art !== 'baustelle')).toBe(true);
    expect(angelegt().leistungsort).toBe('Bergweg 3, 2700 Wiener Neustadt');
  });

  it('der Nachlass des Kunden gilt für die Arbeit nach Aufwand, die Pauschale behält den ihres Angebots', async () => {
    kunden[1] = { ...kunden[1], nachlassProzent: 10, nachlassBezeichnung: 'Rahmenvertrag' };
    zweite.billingMode = 'Pauschal';
    zweite.startDate = '2026-08-01';
    zweite.endDate = '2026-08-28';
    angebote = [{
      id: 'a1', projectId: 'p2', quoteNumber: 'AN-2026-0007', status: 'Angenommen', totalNetto: 1000, subtotalNetto: 1000,
      positions: [{ label: 'Therme tauschen', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
    }];
    const knopf = await sammelVorschau();
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect(angelegt()).toMatchObject({
      subtotalNetto: 1520, discountAmount: 52, discount: { mode: 'amount', value: 52, label: 'Rahmenvertrag' }, totalNetto: 1468,
      baustellen: [
        { projectNumber: '2026-042', netto: 468, nachlass: 52, rabatt: { mode: 'percent', value: 10 } },
        { projectNumber: '2026-043', netto: 1000, nachlass: 0, nachAufwand: false },
      ],
    });
  });

  it('sperrt, solange auf eine Baustelle nichts entfällt — und nimmt eine Position in genau diese auf', async () => {
    zeiten = [ZEIT];
    const knopf = await sammelVorschau();
    expect(await screen.findByText('Für die Baustelle 2026-043 fehlt der Leistungszeitraum.')).toBeInTheDocument();
    expect(knopf).toBeDisabled();
    for (const feld of ['von', 'bis']) {
      fireEvent.change(document.getElementById(`leistung-${feld}-2026-043`)!, { target: { value: '2026-08-27' } });
    }
    expect(await screen.findByText('Auf die Baustelle 2026-043 entfällt noch kein Betrag.')).toBeInTheDocument();
    // In die ERSTE Baustelle, damit „ans Ende der Rechnung“ auffiele.
    await userEvent.click(screen.getByRole('button', { name: 'Anfahrt zur Baustelle 2026-042 hinzufügen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Anfahrt zur Baustelle 2026-043 hinzufügen' }));
    const preise = screen.getAllByLabelText(/^Einzelpreis/);
    for (const feld of preise.slice(1)) { await userEvent.clear(feld); await userEvent.type(feld, '50'); }
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect(angelegt().positions!.map((p) => (p.art === 'baustelle' ? 'B' : p.label === 'Anfahrt' ? 'A' : 'S')).join('')).toBe('BSABA');
    expect(angelegt().baustellen!.map((b) => b.netto)).toEqual([570, 50]);
  });

  it('Enter im Preis der letzten Zeile EINER Baustelle legt dort die nächste an und steht darin', async () => {
    await sammelVorschau();
    await userEvent.type(screen.getAllByLabelText(/^Einzelpreis/)[0], '{Enter}');
    await waitFor(() => expect(screen.getAllByLabelText(/^Bezeichnung Position/)).toHaveLength(3));
    expect(document.activeElement).toBe(screen.getAllByLabelText(/^Bezeichnung Position/)[1]);
    expect(document.activeElement).toHaveValue('');
    // Die der zweiten Baustelle steht dahinter; ein Enter in deren Datum legt nichts an.
    fireEvent.keyDown(document.getElementById('leistung-von-2026-043')!, { key: 'Enter' });
    expect(screen.getAllByLabelText(/^Bezeichnung Position/)).toHaveLength(3);
  });

  it('eine Korrektur nennt die Baustelle, deren Betrag sich mindert — und endet an ihrem Netto', async () => {
    rechnungen = [{
      id: 's9', companyId: 'perl', invoiceNumber: 'RE-2026-0099', projectNumber: '2026-042', weitereBaustellen: '2026-043', customerName: 'Muster Hausverwaltung',
      customerId: 'hv', invoiceDate: '2026-07-01', dueDate: '2026-07-15', vatRate: 0.2, paymentStatus: 'Offen', art: 'einzel',
      positions: [
        { art: 'baustelle', label: 'Baustelle 2026-042', qty: 0, unit: '', unitPrice: 0, netto: 0, projectNumber: '2026-042' },
        { label: 'Montage', qty: 10, unit: 'Std', unitPrice: 50, netto: 500, projectNumber: '2026-042' },
        { art: 'baustelle', label: 'Baustelle 2026-043', qty: 0, unit: '', unitPrice: 0, netto: 0, projectNumber: '2026-043' },
        { label: 'Ventil', qty: 2, unit: 'Stk', unitPrice: 100, netto: 200, projectNumber: '2026-043' },
      ],
      // Nur die erste trägt einen Nachlass.
      baustellen: [
        { projectNumber: '2026-042', netto: 400, nachlass: 100, leistungVon: '2026-06-01', leistungBis: '2026-06-02' },
        { projectNumber: '2026-043', netto: 200, nachlass: 0, leistungVon: '2026-06-01', leistungBis: '2026-06-02' },
      ],
      subtotalNetto: 700, discount: { mode: 'amount', value: 100 }, discountAmount: 100, totalNetto: 600, totalVat: 120, totalBrutto: 720,
    } as unknown as Invoice & { id: string }];
    korrekturAusstellen.mockClear();
    zeige();
    await rechnungOeffnen('RE-2026-0099');
    await userEvent.click(await waitFor(() => handlung({ name: 'Rechnungskorrektur ausstellen …' })));
    const dialog = await screen.findByRole('dialog', { name: 'Rechnungskorrektur zu RE-2026-0099' });
    const was = within(dialog).getByLabelText(/^Was wird gemindert/);
    // 50 € − 20 % der eigenen Baustelle; das Ventil der anderen bleibt bei 100 €.
    await userEvent.selectOptions(was, within(dialog).getByRole('option', { name: /^Montage/ }));
    expect(within(dialog).getByLabelText(/^Einzelpreis/)).toHaveValue('40,00');
    await userEvent.selectOptions(was, within(dialog).getByRole('option', { name: /^Ventil/ }));
    expect(within(dialog).getByLabelText(/^Einzelpreis/)).toHaveValue('100,00');
    await userEvent.selectOptions(was, '');
    await userEvent.type(within(dialog).getByLabelText(/^Bezeichnung/), 'Nachlass');
    await userEvent.type(within(dialog).getByLabelText(/^Einzelpreis/), '250');
    await userEvent.type(within(dialog).getByLabelText(/^Grund/), 'Verzögerung');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ausstellen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bitte die Baustelle wählen');
    await userEvent.selectOptions(within(dialog).getByLabelText('Baustelle'), '2026-043');
    expect(await within(dialog).findByText(/Baustelle 2026-043 sind noch €\s200,00 netto verrechnet/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ausstellen' })).toBeDisabled();
    await userEvent.selectOptions(within(dialog).getByLabelText('Baustelle'), '2026-042');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ausstellen' }));
    await waitFor(() => expect(korrekturAusstellen).toHaveBeenCalledWith(expect.objectContaining({
      positionen: [{ label: 'Nachlass', qty: 1, unit: 'Pauschale', unitPrice: 250, projectNumber: '2026-042' }],
    })));
  });

  it('eine Baustelle lässt sich wieder herunternehmen: es bleibt eine gewöhnliche Rechnung mit allem, was geändert ist', async () => {
    const knopf = await sammelVorschau();
    const preis = screen.getAllByLabelText(/^Einzelpreis/)[0];
    await userEvent.clear(preis);
    await userEvent.type(preis, '70');
    await userEvent.click(screen.getByRole('button', { name: 'Baustelle 2026-043 von der Rechnung nehmen' }));
    expect(screen.queryByLabelText(/^Baustelle 2026-04\d: Bezeichnung/)).toBeNull();
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect('baustellen' in angelegt()).toBe(false);
    expect(angelegt()).toMatchObject({ totalNetto: 560, linkedEntries: ['z1'], leistungVon: '2026-08-20', leistungBis: '2026-08-20' });
  });

  it('was nicht dazu kann, steht gesperrt mit seinem Grund', async () => {
    sammelAuswahl.mockResolvedValue([
      zurWahl({ anzahlung: 'RE-2026-0800' }),
      zurWahl({ id: 'p3', projectNumber: '2026-044', verrechnet: 'RE-2026-0801' }),
      zurWahl({ id: 'p1', projectNumber: '2026-042' }),
    ]);
    const dialog = await auswahlOeffnen();
    expect(within(dialog).getByRole('checkbox', { name: /2026-043.*RE-2026-0800 ist noch nicht abgezogen/ })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: /2026-044.*schon verrechnet mit RE-2026-0801/ })).toBeDisabled();
    // Die Baustelle der Rechnung steht schon darauf.
    expect(within(dialog).queryByRole('checkbox', { name: /2026-042/ })).toBeNull();
  });

  it('trägt eine Baustelle doch eine offene Anzahlung, entsteht keine Vorschau — der Hinweis nennt sie', async () => {
    derBaustelle = [{
      id: 'a1', invoiceNumber: 'RE-2026-0800', projectNumber: '2026-043', customerId: 'hv', art: 'anzahlung', invoiceDate: '2026-08-01',
      totalNetto: 100, totalVat: 20, totalBrutto: 120, vatRate: 0.2, paymentStatus: 'Bezahlt',
    } as unknown as Invoice & { id: string }];
    const dialog = await auswahlOeffnen();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /2026-043/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Übernehmen (1)' }));
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    expect(await screen.findByText(/Baustelle 2026-043: RE-2026-0800 ist noch nicht abgezogen/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Baustelle 2026-043: Bezeichnung')).toBeNull();
  });

  it('ein anderer Empfänger sperrt: die weiteren Baustellen gehören zum bisherigen', async () => {
    const knopf = await sammelVorschau();
    await userEvent.click(await screen.findByRole('button', { name: 'Rechnung geht an: An den Kunden' }));
    expect(await screen.findByText(/gehören zu einem anderen Empfänger/)).toBeInTheDocument();
    expect(knopf).toBeDisabled();
  });

  it('beim Stornieren und neu Ausstellen kommt sie wieder, wie sie war — samt Belegen je Baustelle', async () => {
    rechnungen = [{
      id: 'alt1', companyId: 'perl', invoiceNumber: 'RE-2026-0040', projectNumber: '2026-042', weitereBaustellen: '2026-043',
      customerId: 'hv', customerName: 'Muster Hausverwaltung', address: 'Platz 2, 8010 Graz', invoiceDate: '2026-08-28', dueDate: '2026-09-11',
      leistungVon: '2026-08-20', leistungBis: '2026-08-25', art: 'einzel',
      positions: [
        { label: 'Baustelle 2026-042', qty: 0, unit: '', unitPrice: 0, netto: 0, art: 'baustelle', projectNumber: '2026-042' },
        { label: 'Facharbeiterstunden', qty: 8, unit: 'h', unitPrice: 65, netto: 520, projectNumber: '2026-042' },
        { label: 'Baustelle 2026-043', qty: 0, unit: '', unitPrice: 0, netto: 0, art: 'baustelle', projectNumber: '2026-043' },
        { label: 'Facharbeiterstunden', qty: 4, unit: 'h', unitPrice: 65, netto: 260, projectNumber: '2026-043' },
      ],
      baustellen: [
        { projectId: 'p1', projectNumber: '2026-042', netto: 468, nachlass: 52, leistungVon: '2026-08-20', leistungBis: '2026-08-20', nachAufwand: true, rabatt: { mode: 'percent', value: 10 }, belege: { time_entry: ['z1'] } },
        { projectId: 'p2', projectNumber: '2026-043', netto: 234, nachlass: 26, leistungVon: '2026-08-25', leistungBis: '2026-08-25', nachAufwand: true, rabatt: { mode: 'percent', value: 10 }, belege: { time_entry: ['z2'], wartung: ['w1'] } },
      ],
      subtotalNetto: 780, discount: { mode: 'amount', value: 78 }, discountAmount: 78, totalNetto: 702, totalVat: 140.4, totalBrutto: 842.4,
      vatRate: 0.2, paymentStatus: 'Offen', linkedEntries: ['z1', 'z2'], linkedWartungen: ['w1'],
    } as unknown as Invoice & { id: string }];
    zeige();
    await screen.findAllByText(/RE-2026-0040/);
    await rechnungOeffnen('RE-2026-0040');
    await userEvent.click(await waitFor(() => handlung({ name: 'Stornieren und neu ausstellen …' })));
    const dialog = await screen.findByRole('dialog', { name: /Stornieren und neu ausstellen/ });
    await userEvent.type(within(dialog).getByLabelText(/Grund/), 'Falsche Bezeichnung');
    await userEvent.click(handlung({ name: 'Neue Rechnung vorbereiten' }, dialog));
    await screen.findByLabelText('Baustelle 2026-043: Bezeichnung');
    // Dazunehmen wäre eine neue Rechnung; wegnehmen geht.
    expect(screen.queryByRole('button', { name: 'Auswahl ändern' })).toBeNull();
    const knopf = handlung({ name: /Rechnung erstellen/ });
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(ersetze).toHaveBeenCalledOnce());
    expect((ersetze.mock.calls[0] as unknown[])[2]).toMatchObject({
      totalNetto: 702, discountAmount: 78, linkedEntries: ['z1', 'z2'], linkedWartungen: ['w1'],
      baustellen: [
        { projectNumber: '2026-042', netto: 468, belege: { time_entry: ['z1'] }, rabatt: { mode: 'percent', value: 10 } },
        { projectNumber: '2026-043', netto: 234, belege: { time_entry: ['z2'], wartung: ['w1'] } },
      ],
    });
  });

  /** Drei Baustellen in der Vorschau, die zweite mit einem Beleg, der über den Stichtag hinausgeht. */
  async function dreiInDerVorschau() {
    const dritte = { ...ZWEITE, id: 'p3', projectNumber: '2026-044', bezeichnung: 'Top 8' };
    vi.mocked((await import('@/lib/db/projects')).listActiveProjects).mockImplementation(async () => [PROJEKT, zweite, dritte] as never);
    zeiten = [
      ZEIT, { ...ZEIT, id: 'z2a', projectNumber: '2026-043', date: '2026-08-20', endTime: '12:00' },
      { ...ZEIT, id: 'z2', projectNumber: '2026-043', date: '2026-08-25', endTime: '12:00' }, { ...ZEIT, id: 'z3', projectNumber: '2026-044', date: '2026-08-26', endTime: '12:00' },
    ];
    sammelAuswahl.mockResolvedValue([zurWahl(), zurWahl({ id: 'p3', projectNumber: '2026-044', bezeichnung: 'Top 8' })]);
    const dialog = await auswahlOeffnen();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Alle 2 offenen wählen' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Übernehmen (2)' }));
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    await screen.findByLabelText('Baustelle 2026-044: Bezeichnung');
  }
  /** Der nächste Abruf der Stunden wartet, bis die Prüfung ihn freigibt. */
  async function stundenAnhalten(): Promise<() => void> {
    let weiter = () => {};
    const warten = new Promise<void>((r) => { weiter = r; });
    vi.mocked((await import('@/lib/db/timeEntries')).listEntriesForProjects).mockImplementationOnce(async () => { await warten; return zeiten as never; });
    return () => weiter();
  }

  it('scheitert das neue Zusammenstellen, behält die stehende Vorschau ihre Belege', async () => {
    // Vorher ging sie ohne jeden Beleg hinaus: die Stunden blieben offen und ließen sich noch einmal verrechnen.
    const knopf = await sammelVorschau();
    await waitFor(() => expect(knopf).toBeEnabled());
    vi.mocked((await import('@/lib/db/timeEntries')).listEntriesForProjects).mockRejectedValueOnce(new Error('Netz'));
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    await screen.findByText(/Die Positionen konnten nicht geladen werden/);
    await userEvent.click(handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect(angelegt().baustellen!.map((b) => b.belege)).toEqual([{ time_entry: ['z1'] }, { time_entry: ['z2'] }]);
  });

  it('während zusammengestellt wird, lässt sich keine Baustelle herausnehmen — danach schon', async () => {
    await dreiInDerVorschau();
    fireEvent.change(document.getElementById('leistung-bis-2026-043')!, { target: { value: '2026-08-21' } });
    const neu = await screen.findByRole('button', { name: /^Bis .* neu zusammenstellen/ });
    const weiter = await stundenAnhalten();
    await userEvent.click(neu);
    for (const nr of ['2026-043', '2026-044']) {
      expect(screen.getByRole('button', { name: `Baustelle ${nr} von der Rechnung nehmen` })).toBeDisabled();
      expect(screen.getByRole('button', { name: `Baustelle ${nr} weglassen` })).toBeDisabled();
    }
    weiter();
    const weg = screen.getByRole('button', { name: 'Baustelle 2026-044 von der Rechnung nehmen' });
    await waitFor(() => expect(weg).toBeEnabled());
    await userEvent.click(weg);
    const knopf = handlung({ name: /Rechnung erstellen/ });
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect(angelegt().baustellen!.map((b) => [b.projectNumber, b.belege])).toEqual([['2026-042', { time_entry: ['z1'] }], ['2026-043', { time_entry: ['z2a'] }]]);
  });

  it('wer die Baustelle wechselt, während zusammengestellt wird, bekommt keine Vorschau der vorigen', async () => {
    // Auch bei der gewöhnlichen Rechnung: sonst stünden die Stunden der einen auf der Rechnung der anderen.
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    const weiter = await stundenAnhalten();
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-043');
    weiter();
    await new Promise((r) => { setTimeout(r, 200); });
    expect(screen.queryAllByLabelText(/^Einzelpreis/)).toHaveLength(0);
    // Und die neue lässt sich gleich zusammenstellen.
    await userEvent.click(handlung({ name: 'Positionen zusammenstellen' }));
    const knopf = await waitFor(() => handlung({ name: /Rechnung erstellen/ }));
    await waitFor(() => expect(knopf).toBeEnabled());
    await userEvent.click(knopf);
    await waitFor(() => expect(lege).toHaveBeenCalledOnce());
    expect(angelegt()).toMatchObject({ projectNumber: '2026-043', linkedEntries: ['z2'], totalNetto: 260 });
  });

  it('bleibt gleich: kommen die Stammdaten der Baustelle erst danach, läuft das Zusammenstellen weiter', async () => {
    let da = () => {};
    const stammdaten = new Promise<void>((r) => { da = r; });
    vi.mocked((await import('@/lib/db/projects')).listActiveProjects).mockImplementation(async () => { await stammdaten; return [PROJEKT, zweite] as never; });
    zeige('/invoices?neu=2026-042');
    const weiter = await stundenAnhalten();
    await userEvent.click(await waitFor(() => handlung({ name: 'Positionen zusammenstellen' })));
    da();
    await screen.findByRole('option', { name: /2026-043/ });
    weiter();
    expect((await screen.findAllByLabelText(/^Einzelpreis/)).length).toBeGreaterThan(0);
  });

  it('wechselt der Empfänger, während die Auswahl lädt, öffnet sich nicht die Liste des vorigen', async () => {
    const fremd = { ...ZWEITE, id: 'p9', projectNumber: '2026-099', customerId: 'k9', customerName: 'Herr Neu', rechnungAn: undefined };
    kunden.push({ id: 'k9', name: 'Herr Neu', address: 'Weg 9, 8010 Graz' });
    vi.mocked((await import('@/lib/db/projects')).listActiveProjects).mockImplementation(async () => [PROJEKT, zweite, fremd] as never);
    let weiter = () => {};
    const warten = new Promise<void>((r) => { weiter = r; });
    sammelAuswahl.mockImplementationOnce(async () => { await warten; return [zurWahl()]; });
    zeige();
    await neueRechnung();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-042');
    await userEvent.click(await screen.findByRole('button', { name: 'Weitere Baustellen auf dieselbe Rechnung' }));
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /Baustelle/ }), '2026-099');
    weiter();
    const knopf = await screen.findByRole('button', { name: 'Weitere Baustellen auf dieselbe Rechnung' });
    await waitFor(() => expect(knopf).toBeEnabled());
    expect(screen.queryByRole('dialog', { name: 'Weitere Baustellen' })).toBeNull();
    await userEvent.click(knopf);
    await screen.findByRole('dialog', { name: 'Weitere Baustellen' });
    expect(sammelAuswahl).toHaveBeenLastCalledWith('k9', undefined);
  });

  it('„Übernehmen“ ohne Änderung lässt die Vorschau, wie sie ist', async () => {
    await sammelVorschau();
    fireEvent.change(screen.getByLabelText('Baustelle 2026-043: Bezeichnung'), { target: { value: 'Top 7, Bad' } });
    await userEvent.click(screen.getByRole('button', { name: 'Auswahl ändern' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Weitere Baustellen' })).getByRole('button', { name: 'Übernehmen (1)' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Weitere Baustellen' })).toBeNull());
    expect(screen.getByLabelText('Baustelle 2026-043: Bezeichnung')).toHaveValue('Top 7, Bad');
  });
});
