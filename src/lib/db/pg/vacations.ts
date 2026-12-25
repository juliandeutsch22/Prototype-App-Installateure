/**
 * Urlaubsanträge — auf Postgres.
 *
 * Wer entscheiden darf, steht nicht hier, sondern in der Datenbank
 * (`app.urlaub_entscheidung_geschuetzt`): über den eigenen Urlaub entscheidet
 * niemand selbst. Entschieden wird weiterhin serverseitig, aus demselben
 * Grund wie bisher — Zeiteinträge tragen Kranken- und Urlaubstage und damit
 * Gesundheitsdaten nach Art. 9 DSGVO, die der Genehmigende nicht zu sehen
 * bekommen soll.
 */
import type { Vacation } from '@/types';
import { datumKurz } from '@/lib/datum';
import { reichtUeberJahr, type UebertragRegel } from '@/lib/time';
import { abfragen, aendern, anlegen, derClient, einfuegenFallsNeu, loeschen } from './kern';

const URLAUB = 'vacations';

/**
 * Die eigenen Anträge, jüngste zuerst.
 *
 * Begrenzt, weil es eine Liste zum Lesen ist. Gerechnet wird NIE daraus —
 * dafür gibt es `listZaehlendeVacations`.
 */
export function listOwnVacations(companyId: string, uid: string, max = 60) {
  return abfragen<Vacation>(URLAUB, companyId, {
    wo: [{ art: 'gleich', feld: 'userId', wert: uid }],
    sortiere: { feld: 'von', absteigend: true },
    grenze: max,
  });
}

/**
 * WAS VOM URLAUB EINER PERSON ZÄHLT: jeder genehmigte und jeder offene Antrag,
 * ohne Obergrenze (Z-16, Durchsicht 23.11.2026).
 *
 * Der Resturlaub hängt über den Übertrag am ganzen Verlauf seit dem
 * Saldo-Start. Gerechnet wurde er aus der Liste „Meine Anträge“ mit fester
 * Grenze — und abgeschnitten fehlte ausgerechnet das Älteste, also das, woraus
 * der Übertrag kommt: der Rest wurde still zu hoch. Die Liste zeigt weiter nur
 * die jüngsten; gerechnet wird aus dieser Abfrage. Sie blättert selbst und
 * holt nur, was Rechnung und Überschneidung brauchen.
 *
 * `max` nur, wo nichts gerechnet wird: „Mein Einsatzplan“ zeigt den Urlaub des
 * gewählten Tages und die kommenden.
 */
export function listZaehlendeVacations(companyId: string, uid: string, max?: number) {
  return abfragen<Vacation>(URLAUB, companyId, {
    spalten: 'id,company_id,user_id,von,bis,tage,status,art,krank_tage,entschieden_von_name',
    wo: [
      { art: 'gleich', feld: 'userId', wert: uid },
      { art: 'in', feld: 'status', werte: ['Genehmigt', 'Beantragt'] },
    ],
    sortiere: { feld: 'von', absteigend: true },
    ...(max === undefined ? {} : { grenze: max }),
  });
}

/**
 * DIE GEBUCHTEN TAGE AN DIE GENEHMIGTEN URLAUBE EINER PERSON HÄNGEN, wo einer
 * über den Beginn eines Urlaubsjahres reicht (Prüfung 24.12.2026).
 *
 * Am Antrag steht nur die Summe. Welche Tage beim Genehmigen übersprungen
 * wurden, weil dort schon etwas gebucht war, steht im Zeitkonto — und das
 * darf, wer entscheidet, nicht lesen. Die Datenbank gibt deshalb nur die
 * Summe je Abschnitt heraus (`urlaub_teile`). Gefragt wird nur, wenn es einen
 * solchen Urlaub gibt; ein Fehler geht hinaus wie bei den übrigen Angaben,
 * aus denen der Resturlaub entsteht.
 */
export async function mitGebuchtenTeilen<T extends Vacation>(
  urlaube: T[], uid: string, regel: UebertragRegel,
): Promise<T[]> {
  const betrifft = (v: Vacation) =>
    v.status === 'Genehmigt' && v.art !== 'Zeitausgleich' && reichtUeberJahr(v, regel);
  if (!urlaube.some(betrifft)) return urlaube;
  const { data, error } = await derClient().rpc('urlaub_teile', { p_user: uid });
  if (error) throw new Error(error.message);
  const je = new Map<string, Array<{ von: string; tage: number }>>();
  for (const z of (data ?? []) as { vacation_id: string; von: string; tage: number | string }[]) {
    je.set(z.vacation_id, [...(je.get(z.vacation_id) ?? []), { von: z.von, tage: Number(z.tage) }]);
  }
  return urlaube.map((v) => (betrifft(v) && je.has(v.id) ? { ...v, gebucht: je.get(v.id) } : v));
}

/**
 * Ein Antrag — für den Tag im Zeitkonto, der zu ihm gehört. `null`, wenn es
 * ihn nicht (mehr) gibt oder er nicht gelesen werden darf.
 */
export async function getVacation(companyId: string, id: string) {
  const treffer = await abfragen<Vacation>(URLAUB, companyId, {
    wo: [{ art: 'gleich', feld: 'id', wert: id }],
    grenze: 1,
  });
  return treffer[0] ?? null;
}

/**
 * Die offenen Anträge des Betriebs — die Arbeitsliste der Genehmigenden, der
 * früheste Urlaub zuerst.
 *
 * ALLE (Verdacht Z-8, Durchsicht 23.11.2026). Vorher höchstens hundert, ohne
 * Reihenfolge und ohne Hinweis: darüber fehlten beliebige Anträge, und die
 * Karte sagte trotzdem „Offene Anträge (100)“. Es ist eine Liste zum
 * Abarbeiten; wer wartet, muss darin stehen.
 */
export function listOpenVacations(companyId: string) {
  return abfragen<Vacation>(URLAUB, companyId, {
    wo: [{ art: 'gleich', feld: 'status', wert: 'Beantragt' }],
    sortiere: { feld: 'von' },
  });
}

/**
 * Genehmigter Urlaub, der in einen Zeitraum hineinreicht — für die Planung.
 *
 * HIER VERSCHWINDET EIN NACHFILTER. Firestore konnte Bereichsfilter nur auf
 * EINEM Feld führen; die zweite Bedingung (`von <= bis des Zeitraums`) lief
 * deshalb im Browser — NACH der Obergrenze. Damit konnte die Grenze Zeilen
 * wegschneiden, die der Nachfilter ohnehin verworfen hätte, und die Liste
 * war kürzer als nötig, ohne dass es jemandem auffiel.
 *
 * Postgres nimmt beide Bedingungen. Die Grenze greift jetzt auf die richtige
 * Menge.
 *
 * Beide Seiten überlappen einschliesslich: ein Urlaub, der VOR dem Zeitraum
 * beginnt und in ihn hineinragt, muss gefunden werden — sonst fehlte im
 * Kalender genau der längere Urlaub, der am ehesten stört.
 */
export function listApprovedVacationsInRange(
  companyId: string,
  vonIso: string,
  bisIso: string,
  max = 200,
) {
  return abfragen<Vacation>(URLAUB, companyId, {
    wo: [
      { art: 'gleich', feld: 'status', wert: 'Genehmigt' },
      { art: 'ab', feld: 'bis', wert: vonIso },
      { art: 'bis', feld: 'von', wert: bisIso },
    ],
    sortiere: { feld: 'bis' },
    grenze: max,
  });
}

/**
 * Genehmigter Urlaub und Zeitausgleich, der noch nicht vorbei ist — die
 * Arbeitsliste „Genehmigt, noch nicht vorbei“ der Entscheidenden (Z1).
 * Ohne Betriebsurlaub: der wird nicht für eine Person geändert. Früheste
 * zuerst, seitenweise über `max`.
 */
export function listGenehmigtNochNichtVorbei(companyId: string, heute: string, max = 100) {
  return abfragen<Vacation>(URLAUB, companyId, {
    wo: [
      { art: 'gleich', feld: 'status', wert: 'Genehmigt' },
      { art: 'ab', feld: 'bis', wert: heute },
      { art: 'leer', feld: 'betriebsurlaubId' },
    ],
    sortiere: { feld: 'von' },
    grenze: max,
  });
}

/** Was eine Kürzung zurückmeldet. */
export interface UrlaubsKuerzung {
  entfernt: number;
  /** Wie viele Anträge danach bestehen (mehr als einer: geteilt). */
  teile: number;
  antraege: string[];
}

/**
 * Einen genehmigten Urlaub kürzen (Z1) — früher zurück, später weg, einzelne
 * Tage streichen. Entschieden und geprüft wird in der Datenbank
 * (`urlaub_kuerzen`): sie ändert fremde Zeiteinträge, und das darf der
 * Aufrufer nicht selbst.
 */
export async function kuerzen(daten: {
  vacationId: string;
  von: string;
  bis: string;
  streichen: string[];
  grund: string;
  name?: string;
}): Promise<UrlaubsKuerzung> {
  const { data, error } = await derClient().rpc('urlaub_kuerzen', {
    p_antrag: daten.vacationId,
    p_von: daten.von,
    p_bis: daten.bis,
    p_streichen: daten.streichen,
    p_grund: daten.grund,
    p_name: daten.name ?? null,
  });
  if (error) throw new Error(error.message);
  return data as UrlaubsKuerzung;
}

export type NewVacation = Omit<Vacation, 'id' | 'companyId' | 'createdAt'>;

/**
 * Mit `kennung` wird aus einem zweiten Versuch kein zweiter Antrag (Prüfung
 * 24.12.2026). Zeitraum und Umfang sind nach dem Einreichen fest
 * (`urlaub_antrag_fest`); steht der erste Versuch schon da, wird er deshalb
 * nicht geändert, sondern erkannt. Steht inzwischen ein anderer Zeitraum im
 * Formular, sagt der Fehler, was schon eingereicht ist — zurückziehen oder
 * dazu beantragen entscheidet der Mensch.
 */
export async function createVacation(companyId: string, v: NewVacation, kennung?: string): Promise<string> {
  if (!kennung) return anlegen(URLAUB, companyId, v);
  if (await einfuegenFallsNeu(URLAUB, companyId, v, kennung)) return kennung;
  const da = await getVacation(companyId, kennung);
  if (!da) throw new Error('Der Antrag konnte nicht eingereicht werden — bitte die Seite neu laden.');
  const umfang = (x: NewVacation) => [x.von, x.bis, x.art ?? 'Urlaub', x.zaVon?.slice(0, 5) ?? '', x.zaBis?.slice(0, 5) ?? ''].join('|');
  if (umfang(da) !== umfang(v)) {
    const tage = da.von === da.bis ? datumKurz(da.von) : `${datumKurz(da.von)} – ${datumKurz(da.bis)}`;
    throw Object.assign(
      new Error(`Der Antrag vom ${tage} (${da.art ?? 'Urlaub'}) ist vom ersten Versuch schon eingereicht. Er steht unter „Meine Anträge“ und lässt sich dort zurückziehen.`),
      { code: 'SL409' },
    );
  }
  if ((da.notiz ?? '') !== (v.notiz ?? '')) await aendern(URLAUB, kennung, { notiz: v.notiz });
  return kennung;
}

/**
 * Einen noch nicht entschiedenen Antrag zurückziehen.
 *
 * Dass „noch nicht entschieden" wirklich gilt, hält die Richtlinie fest
 * (`vacations_loeschen`): gelöscht werden darf nur der eigene Antrag im
 * Status „Beantragt". Der Client prüft es nicht — er könnte es auch nicht
 * verbindlich.
 */
export function deleteVacation(id: string) {
  return loeschen(URLAUB, id);
}

/** Was die Entscheidung zurückmeldet — Zahlen, keine fremden Buchungen. */
export interface UrlaubsEntscheidung {
  status: string;
  angelegt: number;
  uebersprungen: number;
  entfernt: number;
}

/**
 * Über einen Urlaubsantrag entscheiden.
 *
 * WARUM DAS NICHT DIE ANSICHT TUT, obwohl sie es könnte: die Genehmigung muss
 * fremde Zeiteinträge LESEN (um bereits gebuchte Tage nicht zu überschreiben)
 * und fremde Zeiteinträge SCHREIBEN. Beides darf ein Genehmigender nicht —
 * Zeiteinträge tragen Kranken- und Urlaubstage und damit Gesundheitsdaten
 * nach Art. 9 DSGVO.
 *
 * Die Datenbankfunktion darf es, der Aufrufer nicht. Zurück kommen nur
 * Zahlen; zu sehen bekommt er nichts, was er nicht ohnehin sehen dürfte.
 *
 * Bis zum Umzug war das eine Cloud Function. Der Unterschied ist nicht der
 * Ort, sondern die Klammer: Statuswechsel und Zeitkonto gehen jetzt in EINER
 * Transaktion hinaus.
 */
export async function entscheiden(daten: {
  vacationId: string;
  entscheidung: 'Genehmigt' | 'Abgelehnt' | 'Storniert';
  grund?: string;
  entscheiderName?: string;
}): Promise<UrlaubsEntscheidung> {
  const { data, error } = await derClient().rpc('urlaub_entscheiden', {
    p_antrag: daten.vacationId,
    p_entscheidung: daten.entscheidung,
    p_grund: daten.grund ?? '',
    p_entscheider_name: daten.entscheiderName ?? null,
  });
  if (error) throw new Error(error.message);
  return data as UrlaubsEntscheidung;
}

/** Eine Abwesenheit, wie der Wochenplan sie zeigt. */
export interface Abwesenheit {
  userId: string;
  von: string;
  bis: string;
  /**
   * „Urlaub", „ZA" oder „Krank" — nur für den, der den Grund sehen darf
   * (die Datenbank entscheidet). Sonst `null`: „abwesend".
   */
  grund: string | null;
  /** Stundenweise: „13:00–17:00". Sonst `null`: ganztags. */
  zeiten: string | null;
}

/** Wie weit `meine_abwesenheit` auf einmal antwortet — darüber ein Fehler (P-2). */
const EIGENE_TAGE_JE_ABFRAGE = 400;

/**
 * DIE EIGENE ABWESENHEIT — unabhängig von „Wochenplan für alle“, mit Grund
 * und über den ganzen gezeigten Zeitraum (Durchsicht 23.11.2026, P-2).
 *
 * „Mein Einsatzplan“ fragte dafür `wochenplan_abwesend`: ohne den Schalter
 * bekam der Monteur nichts, und über 62 Tage eine leere Menge — die Liste
 * zeigte dann Einsätze an genehmigten Urlaubstagen. `meine_abwesenheit`
 * antwortet bis 400 Tage; ein längerer Zeitraum wird in Stücken gefragt,
 * damit auch ein Einsatz in 14 Monaten seine Abwesenheit sieht.
 */
export async function meineAbwesenheit(vonIso: string, bisIso: string): Promise<Abwesenheit[]> {
  const tag = (iso: string, plus: number) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + plus);
    return d.toISOString().slice(0, 10);
  };
  const raus: Abwesenheit[] = [];
  for (let von = vonIso; von <= bisIso; von = tag(von, EIGENE_TAGE_JE_ABFRAGE + 1)) {
    const bis = tag(von, EIGENE_TAGE_JE_ABFRAGE) < bisIso ? tag(von, EIGENE_TAGE_JE_ABFRAGE) : bisIso;
    const { data, error } = await derClient().rpc('meine_abwesenheit', { p_von: von, p_bis: bis });
    if (error) throw new Error(error.message);
    for (const z of (data ?? []) as { user_id: string; von: string; bis: string; grund: string | null; zeiten: string | null }[]) {
      raus.push({ userId: z.user_id, von: z.von, bis: z.bis, grund: z.grund ?? null, zeiten: z.zeiten ?? null });
    }
  }
  return raus;
}

/**
 * Wer in diesem Zeitraum abwesend ist — für den Wochenplan.
 *
 * ÜBER EINE EIGENE FUNKTION, nicht über die Urlaubstabelle. Deren Zeilen
 * darf ein Monteur für andere nicht lesen, und das bleibt so; die Funktion
 * gibt nur heraus, wer von wann bis wann fehlt — und den Grund nur dem, der
 * ihn sehen darf. Ohne den Schalter „Wochenplan für alle" bekommt ein
 * Monteur eine leere Antwort.
 */
export async function listAbwesendInRange(vonIso: string, bisIso: string): Promise<Abwesenheit[]> {
  const { data, error } = await derClient().rpc('wochenplan_abwesend', {
    p_von: vonIso,
    p_bis: bisIso,
  });
  if (error) throw new Error(error.message);
  return ((data ?? []) as {
    user_id: string; von: string; bis: string; grund: string | null; zeiten: string | null;
  }[]).map((z) => ({
    userId: z.user_id,
    von: z.von,
    bis: z.bis,
    grund: z.grund ?? null,
    zeiten: z.zeiten ?? null,
  }));
}
