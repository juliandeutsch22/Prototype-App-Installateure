/**
 * Zeiterfassung — auf Postgres.
 *
 * Reine Zugriffe. Die Doppelbuchungsprüfung steht eine Ebene höher, in
 * `db/timeEntries.ts`: sie ist eine Regel des Betriebs und keine Eigenschaft
 * der Datenbank, und eine Regel in zwei Fassungen läuft auseinander.
 */
import type { TimeEntry } from '@/types';
import { abfragen, abonnieren, anlegenMitKennung, aendern as kernAendern, loeschen as kernLoeschen, derClient, kanalHalten, SEITE, type WithId } from './kern';
import { objektAlsZeile } from './felder';

import {
  aendernOhneEmpfang as fachAendern, anlegenOhneEmpfang as fachAnlegen,
} from './ohneEmpfang';

const ZEITEN = 'time_entries';

export function listOwnEntriesSince(companyId: string, uid: string, from: string) {
  return abfragen<TimeEntry>(ZEITEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'ab', feld: 'date', wert: from },
    ],
  });
}

/** Die eigenen Einträge eines Zeitraums, beide Grenzen eingeschlossen. */
export function listOwnEntriesInRange(companyId: string, uid: string, from: string, to: string) {
  return abfragen<TimeEntry>(ZEITEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'ab', feld: 'date', wert: from },
      { art: 'bis', feld: 'date', wert: to },
    ],
  });
}

export function subscribeOwnEntriesInRange(
  companyId: string,
  uid: string,
  from: string,
  to: string,
  cb: (rows: WithId<TimeEntry>[]) => void,
  onError: (e: Error) => void,
) {
  return abonnieren<TimeEntry>(ZEITEN, companyId, cb, onError, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'ab', feld: 'date', wert: from },
      { art: 'bis', feld: 'date', wert: to },
    ],
  });
}

/**
 * WAS DIE MITARBEITERÜBERSICHT VON EINER BUCHUNG LIEST (N-L-3, Durchsicht
 * 23.11.2026): Streifen, Fenster der Person, Tagesnachweis, Lohn-Datei,
 * Stundennachweis, Arbeitszeitgrenzen, Baustellenliste und die Maske zum
 * Berichtigen. Die ganze Zeile brachte bei jeder Buchung auch mit, was dort
 * niemand liest (`MONAT_UNGELESEN`).
 *
 * Kommt ein Feld in einer dieser Stellen dazu, muss es HIER stehen — sonst
 * fehlt es still. `tests/unit/monatsBuchungen.test.ts` hält beides fest: jedes
 * Feld der Buchung steht in genau einer der beiden Listen, und keines der
 * ungelesenen kommt in den lesenden Dateien vor.
 */
export const MONAT_SPALTEN = [
  'id', 'company_id', 'user_id', 'user_name', 'date', 'status', 'start_time', 'end_time',
  'break_duration', 'travel_time', 'wegzeit_zaehlt', 'hours', 'is_night_work', 'nacht_abgewaehlt', 'is_emergency',
  'customer_name', 'project_number', 'helper_name', 'vehicle_plate', 'comment',
  'is_helper', 'satz', 'ins_budget', 'is_billed', 'invoice_number', 'angelegt_von',
  'unterricht_min', 'wegzeit_min', 'vacation_id', 'krankmeldung_id', 'freistellung_id', 'zeitfeld_fassung',
  // Liest keine Ansicht, sondern der Abgleich der Live-Liste (`kern.ts`).
  'updated_at',
].join(',');

/** Diese Felder holt die Monatsliste nicht: Anlage, Vermerk der letzten Änderung und die nur beim Schreiben belegten Zeitfelder. */
export const MONAT_UNGELESEN = ['source', 'createdAt', 'lastEditedBy', 'lastEditedByUid', 'zeitfelder'] as const;

export function subscribeEntriesInRange(
  companyId: string,
  from: string,
  to: string,
  cb: (rows: WithId<TimeEntry>[]) => void,
  onError: (e: Error) => void,
) {
  return abonnieren<TimeEntry>(ZEITEN, companyId, cb, onError, {
    spalten: MONAT_SPALTEN,
    wo: [
      { art: 'ab', feld: 'date', wert: from },
      { art: 'bis', feld: 'date', wert: to },
    ],
  });
}

/**
 * Nur die URLAUBSTAGE eines Zeitraums — für den Resturlaub.
 *
 * WARUM EINE EIGENE ABFRAGE UND NICHT DER JAHRESBESTAND. Der Anspruch dieses
 * Jahres hängt am Rest des Vorjahres, und der am Jahr davor; gerechnet werden
 * muss also der ganze Verlauf seit dem Startdatum. Den kompletten
 * Zeitbestand mehrerer Jahre dafür zu laden wäre um ein Vielfaches mehr, als
 * die Frage braucht — bei zehn Monteuren sind das Zehntausende Buchungen
 * gegenüber ein paar Hundert Urlaubstagen.
 *
 * Gefiltert wird deshalb SERVERSEITIG auf den Status. Die Alternative — alles
 * holen und im Browser filtern — ist genau die Sorte Abfrage, die dieser
 * Anwendung schon einmal die Ladezeit gekostet hat.
 */
export function listUrlaubstage(companyId: string, from: string, to: string) {
  return abfragen<TimeEntry>(ZEITEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'status', wert: 'Urlaub' },
      { art: 'ab', feld: 'date', wert: from },
      { art: 'bis', feld: 'date', wert: to },
    ],
    sortiere: { feld: 'date' },
  });
}

/** Ein Urlaubstag, wie die Mitarbeiterübersicht ihn liest: Person und Tag. */
export type Urlaubstag = WithId<Pick<TimeEntry, 'companyId' | 'userId' | 'date' | 'status'>>;

/**
 * DIE URLAUBSTAGE JE PERSON, live — für Resturlaub und „Urlaub im Jahr“ der
 * Mitarbeiterübersicht (L5, `urlaubstage_je_person`).
 *
 * Vorher hielt die Seite jede Urlaubsbuchung seit dem frühesten Saldo-Start
 * als ganze Zeile live (`subscribeUrlaubstage`): bei 50 Personen und zehn
 * Jahren 9.795 Zeilen, 8,2 MB in zwanzig Seiten — gelesen wurden Person und
 * Tag. Jetzt eine Zeile je Person mit der Liste der Tage (127 KB). Neu
 * gezählt wird, wenn sich eine Urlaubsbuchung ändert — gebündelt, höchstens
 * einmal je Sekunde; ein Löschen meldet keinen Status und zählt deshalb immer.
 */
export function beobachteUrlaubstage(
  companyId: string,
  von: string,
  bis: string,
  cb: (tage: Urlaubstag[]) => void,
  onError: (e: Error) => void,
): () => void {
  let weg = false;
  let lauf = 0;
  let geplant: ReturnType<typeof setTimeout> | undefined;
  const holen = async () => {
    const meiner = ++lauf;
    try {
      const personen: Array<{ user_id: string; tage: string[] | null }> = [];
      for (let ab = 0; ; ab += SEITE) {
        const { data, error } = await derClient().rpc('urlaubstage_je_person', { p_von: von, p_bis: bis }).range(ab, ab + SEITE - 1);
        if (error) throw new Error(error.message);
        const teil = (data ?? []) as Array<{ user_id: string; tage: string[] | null }>;
        personen.push(...teil);
        if (teil.length < SEITE) break;
      }
      // Eine ältere Antwort darf eine neuere nicht überschreiben.
      if (weg || meiner !== lauf) return;
      cb(personen.flatMap((p) => (p.tage ?? []).map((date, i): Urlaubstag => ({
        id: `urlaub:${p.user_id}:${date}:${i}`, companyId, userId: p.user_id, date, status: 'Urlaub',
      }))));
    } catch (e) {
      if (!weg && meiner === lauf) onError(e instanceof Error ? e : new Error(String(e)));
    }
  };
  const bald = () => {
    if (geplant) return;
    geplant = setTimeout(() => {
      geplant = undefined;
      void holen();
    }, 1000);
  };
  void holen();
  const stopp = kanalHalten({
    tabelle: ZEITEN,
    filter: `company_id=eq.${companyId}`,
    beiAenderung: (n) => {
      if (n.eventType === 'DELETE' || n.new?.status === 'Urlaub' || n.old?.status === 'Urlaub') bald();
    },
    beiBereit: bald,
    beiEigener: bald,
    client: derClient(),
  });
  return () => {
    weg = true;
    if (geplant) clearTimeout(geplant);
    stopp();
  };
}

export function listEntriesInRange(companyId: string, from: string, to: string) {
  return abfragen<TimeEntry>(ZEITEN, companyId, {
    // Dieselben Buchungen für die Arbeitszeitgrenzen derselben Seite — auch von dort öffnet sich die Maske.
    spalten: MONAT_SPALTEN,
    wo: [
      { art: 'ab', feld: 'date', wert: from },
      { art: 'bis', feld: 'date', wert: to },
    ],
  });
}

/** Was der Vorlauf für den Durchschnitt liefert — Einträge, wie `grenzfaelle` sie liest. */
export type VorlaufEintrag = Pick<TimeEntry, 'userId' | 'date' | 'status' | 'startTime' | 'endTime' | 'breakDuration' | 'hours'>;

/**
 * DER VORLAUF FÜR DEN DURCHSCHNITT DER 17 WOCHEN (Arbeitszeitgrenzen), je
 * Person und Tag verdichtet, eine Zeile je Person (Ladezeit, 19.10.2026).
 *
 * Bis hierher kam jede Buchung der 16 Wochen vor dem Monat — beim dreifachen
 * Testbestand 42.000 Zeilen, 1,5 MB. Der Durchschnitt braucht davon je Tag
 * nur die Arbeitsminuten und ob der Tag ganztags gutgeschrieben ist
 * (`arbeitszeit_vorlauf`, gerechnet wie `calcWorkMin`). Daraus werden hier
 * Einträge, die `grenzfaelle` genauso zählt: die Minuten als Stunden einer
 * „Anwesend“-Buchung, ein ganztags gutgeschriebener Tag als Urlaubstag.
 * Berufsschultage kommen weiter einzeln — für Jugendliche zählt jeder
 * Eintrag mit dem Tagessoll. Die Minuten sind ganz, weil die App Uhrzeiten
 * ohne Sekunden und Pausen in ganzen Minuten schreibt; nur so ergeben die
 * Stunden über `calcWorkMin` wieder genau sie.
 */
export async function arbeitszeitVorlauf(companyId: string, from: string, to: string, seite = SEITE): Promise<VorlaufEintrag[]> {
  type Zeile = { user_id: string; tage: string[]; minuten: Array<number | string | null>; ganztags: Array<boolean | null> };
  const personen: Zeile[] = [];
  const schule = abfragen<VorlaufEintrag>(ZEITEN, companyId, {
    wo: [
      { art: 'ab', feld: 'date', wert: from },
      { art: 'bis', feld: 'date', wert: to },
      { art: 'gleich', feld: 'status', wert: 'Berufsschule' },
    ],
    spalten: 'id,user_id,date,status,start_time,end_time,break_duration,hours',
  });
  for (let ab = 0; ; ab += seite) {
    const { data, error } = await derClient().rpc('arbeitszeit_vorlauf', { p_von: from, p_bis: to }).range(ab, ab + seite - 1);
    if (error) throw new Error(error.message);
    const teil = (data ?? []) as Zeile[];
    personen.push(...teil);
    if (teil.length < seite) break;
  }
  const eintraege: VorlaufEintrag[] = [];
  for (const p of personen) {
    (p.tage ?? []).forEach((date, i) => {
      const minuten = p.minuten?.[i] == null ? 0 : Number(p.minuten[i]);
      if (minuten > 0) eintraege.push({ userId: p.user_id, date, status: 'Anwesend', hours: minuten / 60 });
      if (p.ganztags?.[i]) eintraege.push({ userId: p.user_id, date, status: 'Urlaub' });
    });
  }
  return [...eintraege, ...(await schule)];
}

/**
 * Eine Buchung auf weitere Baustellen aufteilen — in einer Transaktion
 * (`public.zeit_aufteilen`): die Buchung wird gekürzt, die Teile schliessen
 * lückenlos an. Liefert die Kennungen der neuen Buchungen.
 */
export async function zeitAufteilen(id: string, teile: { projectNumber: string; minuten: number }[]): Promise<string[]> {
  const { data, error } = await derClient().rpc('zeit_aufteilen', {
    p_id: id,
    p_teile: teile.map((t) => ({ project_number: t.projectNumber, minuten: t.minuten })),
  });
  if (error) throw new Error(error.message);
  return ((data as { neu?: string[] } | null)?.neu) ?? [];
}

/**
 * Eine gearbeitete Zeit zwischen bestehende Buchungen anderer Baustellen
 * einfügen — in einer Transaktion (`public.zeit_einfuegen`): die anderen
 * werden gekürzt oder geteilt, die neue angelegt. Liefert ihre Kennung.
 *
 * Mit `aenderungVon` (A11, 24.10.2026) ist es die Änderung dieser Buchung:
 * sie bekommt die neuen Werte, statt dass eine neue entsteht.
 */
export async function zeitEinfuegen(
  entry: Omit<TimeEntry, 'id' | 'companyId'>,
  aenderungVon?: string,
): Promise<string> {
  const { data, error } = await derClient().rpc('zeit_einfuegen', {
    p_neu: objektAlsZeile(ZEITEN, entry as unknown as Record<string, unknown>),
    ...(aenderungVon ? { p_id: aenderungVon } : {}),
  });
  if (error) throw new Error(error.message);
  return (data as { neu: string }).neu;
}

/**
 * Einträge zu bestimmten Baustellen — für das Projekt-Radar.
 *
 * EINE Abfrage statt einer je Baustelle: Firestore brauchte je Baustelle eine
 * eigene `in`-Abfrage, weil zwei `in` in einer Abfrage nicht erlaubt waren.
 *
 * Gesucht wird weiterhin nach mehreren Schreibweisen — ein führendes „PR-"
 * stammt aus Altbeständen. Eine Abfrage nur auf die blanke Nummer übersähe
 * solche Einträge stillschweigend, und eine zu niedrige Ist-Zeit zeigt eine
 * grüne Ampel auf einer gerissenen Baustelle.
 */
export async function listEntriesForProjects(
  companyId: string,
  projectNumbers: string[],
): Promise<WithId<TimeEntry>[]> {
  const formen = new Set<string>();
  for (const roh of projectNumbers) {
    const blank = (roh ?? '').trim().replace(/^PR-/i, '');
    if (!blank) continue;
    formen.add(roh.trim());
    formen.add(blank);
    formen.add(`PR-${blank}`);
  }
  if (formen.size === 0) return [];
  return abfragen<TimeEntry>(ZEITEN, companyId, {
    wo: [{ art: 'in', feld: 'projectNumber', werte: [...formen] }],
  });
}

/**
 * Die Buchungen auf diesen Baustellen in einem Zeitraum — für den
 * Stundennachweis der Baustelle oder des Kunden (F12).
 *
 * IN TEILEN ZU 50 NUMMERN: ein Kunde kann Hunderte Baustellen haben, und
 * jede Nummer steht in drei Schreibweisen in der Abfrage. Als eine Liste
 * würde die Adresse zu lang (dieselbe Grenze wie A10, ab etwa 220 Kennungen).
 */
export async function listEntriesForProjectsInRange(
  companyId: string,
  projectNumbers: string[],
  von: string,
  bis: string,
): Promise<WithId<TimeEntry>[]> {
  const nummern = [...new Set(projectNumbers.map((n) => (n ?? '').trim()).filter(Boolean))];
  const ergebnis: WithId<TimeEntry>[] = [];
  for (let i = 0; i < nummern.length; i += 50) {
    const formen = new Set<string>();
    for (const roh of nummern.slice(i, i + 50)) {
      const blank = roh.replace(/^PR-/i, '');
      formen.add(roh);
      formen.add(blank);
      formen.add(`PR-${blank}`);
    }
    ergebnis.push(...(await abfragen<TimeEntry>(ZEITEN, companyId, {
      wo: [
        { art: 'in', feld: 'projectNumber', werte: [...formen] },
        { art: 'ab', feld: 'date', wert: von },
        { art: 'bis', feld: 'date', wert: bis },
      ],
      sortiere: { feld: 'date' },
    })));
  }
  return ergebnis;
}

/** Was eine Person auf einer Baustelle gearbeitet hat — eine Art, eine Summe. */
export interface BaustellenStunden {
  /** Die Nummer ohne „PR-“, wie `normProjectNumber`. */
  projectNumber: string;
  userId: string | null;
  userName: string;
  /** Fach zählt ins Budget, Helfer daneben, Lehrling außerhalb (`budgetArt`). */
  art: 'fach' | 'helfer' | 'lehrling';
  minuten: number;
  /** Der letzte Tag mit Arbeitszeit. */
  zuletzt: string;
  /**
   * Davon gebucht von einem Lehrling, dessen Stunden ins Budget zählen
   * (Runde 6, G18) — nur bei „fach“, sonst 0. Die Akte nennt sie, statt sie
   * als „Fachzeit“ auszugeben.
   */
  lehrlingImBudget?: number;
}

/**
 * Die Stunden der Baustellen — Summen, keine Buchungen.
 *
 * ÜBER EINE EIGENE FUNKTION (Testbericht Runde 5, M1): die Projektleitung
 * liest von den Buchungen nur die eigenen und rechnete damit ihr Budget
 * schön. `baustellen_stunden` gibt ihr die Summen aller, ohne Zeitkonto und
 * Abwesenheiten. Wer sie nicht bekommen darf, bekommt einen Fehler.
 *
 * SEITENWEISE, wie `abfragen`: PostgREST deckelt auch die Antwort einer
 * Funktion still bei 1000 Zeilen, und eine Zeile je Baustelle, Person und Art
 * erreicht das bei vielen Baustellen auf der Startseite. Die Funktion sortiert
 * fest, damit keine Zeile zwischen zwei Seiten verloren geht.
 */
export async function stundenDerBaustellen(projectNumbers: string[], seite = SEITE): Promise<BaustellenStunden[]> {
  const nummern = projectNumbers.filter((n) => (n ?? '').trim().replace(/^PR-/i, ''));
  if (nummern.length === 0) return [];
  type Zeile = {
    projekt: string; user_id: string | null; user_name: string | null;
    art: BaustellenStunden['art']; minuten: number; zuletzt: string;
    lehrling_minuten?: number | null;
  };
  const alle: Zeile[] = [];
  for (let von = 0; ; von += seite) {
    const { data, error } = await derClient()
      .rpc('baustellen_stunden', { p_nummern: nummern })
      .range(von, von + seite - 1);
    if (error) throw new Error(error.message);
    const teil = (data ?? []) as Zeile[];
    alle.push(...teil);
    if (teil.length < seite) break;
  }
  return alle.map((z) => ({
    projectNumber: z.projekt,
    userId: z.user_id,
    userName: z.user_name ?? '',
    art: z.art,
    minuten: Number(z.minuten) || 0,
    zuletzt: z.zuletzt,
    lehrlingImBudget: Number(z.lehrling_minuten) || 0,
  }));
}

/** Unverrechnete Stunden einer Regiebaustelle — Summe und Zeitraum. */
export interface OffeneStunden {
  /** Die Nummer, wie sie an der Baustelle steht. */
  projectNumber: string;
  kunde: string;
  minuten: number;
  /** Der älteste Tag mit unverrechneter Arbeitszeit. */
  aeltester: string;
  juengster: string;
}

/**
 * Die noch nicht verrechneten Stunden aller Regiebaustellen (23.10.2026).
 *
 * Gerechnet in der Datenbank (`unverrechnete_stunden`): eine Zeile je
 * Baustelle statt aller offenen Buchungen im Browser. Wer keine Rechnungen
 * schreibt, bekommt einen Fehler, keine leere Liste.
 */
export async function unverrechneteStunden(seite = SEITE): Promise<OffeneStunden[]> {
  type Zeile = { projekt: string; kunde: string | null; minuten: number; aeltester: string; juengster: string };
  const alle: Zeile[] = [];
  for (let von = 0; ; von += seite) {
    const { data, error } = await derClient()
      .rpc('unverrechnete_stunden')
      .range(von, von + seite - 1);
    if (error) throw new Error(error.message);
    const teil = (data ?? []) as Zeile[];
    alle.push(...teil);
    if (teil.length < seite) break;
  }
  return alle.map((z) => ({
    projectNumber: z.projekt,
    kunde: z.kunde ?? '',
    minuten: Number(z.minuten) || 0,
    aeltester: z.aeltester,
    juengster: z.juengster,
  }));
}

export type NewTimeEntry = Omit<TimeEntry, 'id' | 'companyId' | 'createdAt'>;

export async function eintraegeAmTag(
  companyId: string,
  uid: string,
  date: string,
  exceptId?: string,
): Promise<WithId<TimeEntry>[]> {
  const rows = await abfragen<TimeEntry>(ZEITEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'gleich', feld: 'date', wert: date },
    ],
  });
  return rows.filter((r) => r.id !== exceptId);
}

/**
 * Die Buchungen vom Vortag bis zum Folgetag (A11, 24.10.2026) — für das
 * Einfügen über Mitternacht: eine Nachtschicht vom Vortag reicht in den
 * Morgen, eine Nachtzeit in den Folgetag.
 */
export async function eintraegeUmDenTag(
  companyId: string,
  uid: string,
  date: string,
  exceptId?: string,
): Promise<WithId<TimeEntry>[]> {
  const tag = (n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const rows = await abfragen<TimeEntry>(ZEITEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'ab', feld: 'date', wert: tag(-1) },
      { art: 'bis', feld: 'date', wert: tag(1) },
    ],
  });
  return rows.filter((r) => r.id !== exceptId);
}

/**
 * Legt an — mit einer Kennung VOM GERÄT.
 *
 * Das ist der Unterschied zur Firestore-Fassung und der Grund, warum die
 * Zeitbuchung ohne Empfang überhaupt tragen kann: nur wenn die Kennung schon
 * feststeht, bevor der Server sie bestätigt, darf derselbe Vorgang zweimal
 * ankommen, ohne zweimal zu landen (siehe `lib/sync/ausgangsfach.ts`).
 */
export function anlegen(companyId: string, entry: NewTimeEntry) {
  return anlegenMitKennung(ZEITEN, companyId, crypto.randomUUID(), entry);
}

export function aendern(id: string, data: Partial<TimeEntry>) {
  return kernAendern(ZEITEN, id, data);
}

/**
 * Dasselbe, aber mit dem Ausgangsfach dahinter — für den Monteur im Keller.
 *
 * Getrennt von `anlegen`/`aendern`, weil nicht jeder Aufrufer ein Vormerken
 * will: das Büro sitzt am Schreibtisch, und eine Zeile, die dort „vorgemerkt"
 * meldet, verwirrt mehr, als sie hilft.
 */
export function anlegenOhneEmpfang(companyId: string, entry: NewTimeEntry) {
  return fachAnlegen(ZEITEN, companyId, entry as unknown as Record<string, unknown>);
}

export function aendernOhneEmpfang(id: string, data: Partial<TimeEntry>) {
  return fachAendern(ZEITEN, id, data as Record<string, unknown>);
}

export function loeschen(id: string) {
  return kernLoeschen(ZEITEN, id);
}

/**
 * Nur wer an welchem Tag gebucht hat — für „Tage ohne Buchung“ auf der
 * Startseite. Bis 19.10.2026 jede Buchung der fünf Wochen mit Person und Tag
 * (2.040 Zeilen im Testbestand, mit der Belegschaft mehr); jetzt jeder Tag
 * je Person einmal, aus der Datenbank (`buchungstage`). Gelesen wird, was
 * `time_entries_lesen` erlaubt. Seitenweise, weil auch die Antwort einer
 * Funktion bei 1.000 Zeilen endet.
 */
export async function buchungstage(from: string, to: string, seite = SEITE): Promise<{ userId: string; date: string }[]> {
  /*
    JE PERSON EINE ZEILE MIT IHREN TAGEN (`buchungstage_je_person`, Nachweis
    mit dreifachem Bestand, 19.10.2026): bei 75 Leuten eine Anfrage statt
    vier Seiten hintereinander.
  */
  const alle: { user_id: string; tage: string[] }[] = [];
  for (let von = 0; ; von += seite) {
    const { data, error } = await derClient().rpc('buchungstage_je_person', { p_von: from, p_bis: to }).range(von, von + seite - 1);
    if (error) throw new Error(error.message);
    const teil = (data ?? []) as { user_id: string; tage: string[] }[];
    alle.push(...teil);
    if (teil.length < seite) break;
  }
  return alle.flatMap((z) => (z.tage ?? []).map((date) => ({ userId: z.user_id, date })));
}

/**
 * DIE BAUSTELLE DER LETZTEN EIGENEN BUCHUNG (E83) — das „zuletzt benutzt“,
 * wenn das Gerät selbst nichts weiß (neues Telefon, privates Fenster). Eine
 * Zeile, über den Index nach Person und Tag.
 */
export async function letzteEigeneBaustelle(companyId: string, uid: string): Promise<string | null> {
  const [z] = await abfragen<TimeEntry>(ZEITEN, companyId, {
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'ungleich', feld: 'projectNumber', wert: '' },
    ],
    sortiere: { feld: 'date', absteigend: true },
    grenze: 1,
    spalten: 'id,project_number,date',
  });
  return z?.projectNumber || null;
}
